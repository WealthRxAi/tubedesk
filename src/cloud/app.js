// The hosted TubeDesk web server. Signs people in with Google, ties every request to the signed-in account, and lets
// that request reach only that account's database and folder. See policy.js for which API routes are answered.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSetting, runAs, withAccount, holdAccount, ACCOUNTS_DIR, accountHooks, currentAccount } from '../db.js';
import { assertKey, sign, verify } from '../lib/secretbox.js';
import { api } from '../routes/api.js';
import { exchangeCode, redirectUri, scopes, getTokens } from '../youtube/oauth.js';
import { connectGoogleChannels } from '../youtube/connect.js';
import { listChannels, getChannel } from '../services/channels.js';
import * as control from './control.js';
import { hostedRules } from './guard.js';
import { limitsOf } from './plans.js';
import { webhookRoute, createCheckout, createPortal, billingSummary, billingReady } from './billing.js';
import { purgeChannel } from './retention.js';
import { connectorPublicRoutes, connectorAccountRoutes } from './connector.js';
import { installQuotaLedger, platformQuota } from './quota.js';
import { runHostedTool } from './tools.js';
import { uploadRoutes, installUploads } from './uploads.js';
import { hostedPublishOn } from './plans.js';
import * as ops from './ops.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGES = path.join(__dirname, 'pages');
const SESSION_COOKIE = 'td_session', STATE_COOKIE = 'td_oauth', NEXT_COOKIE = 'td_next', ADD_COOKIE = 'td_add';
const REQUIRED_SCOPES = ['https://www.googleapis.com/auth/youtube.force-ssl', 'https://www.googleapis.com/auth/yt-analytics.readonly'];
const FILE_KINDS = new Set(['thumbs', 'clips', 'voiceovers', 'renders', 'made']);

const publicUrl = () => (getSetting('public_base_url', '') || '').replace(/\/$/, '');
const isHttps = () => publicUrl().startsWith('https://');
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setCookie(res, name, value, { maxAge, path: p = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${p}`, 'HttpOnly', 'SameSite=Lax'];
  if (isHttps()) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  res.append('Set-Cookie', parts.join('; '));
}
const clearCookie = (res, name) => setCookie(res, name, '', { maxAge: 0 });

// A small fixed-window limiter: enough to stop a runaway script or a sign-in flood on one server.
function limiter({ windowMs, max, keyOf }) {
  const hits = new Map();
  setInterval(() => { const cut = Date.now() - windowMs; for (const [k, v] of hits) if (v.start < cut) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const key = keyOf(req); const now = Date.now();
    let h = hits.get(key);
    if (!h || now - h.start >= windowMs) { h = { start: now, n: 0 }; hits.set(key, h); }
    if (++h.n > max) { res.setHeader('Retry-After', Math.ceil((h.start + windowMs - now) / 1000)); return res.status(429).json({ error: 'Too many requests. Try again in a minute.' }); }
    next();
  };
}

async function revoke(token) {
  if (!token) return;
  try {
    await fetch(process.env.GOOGLE_REVOKE_URL || 'https://oauth2.googleapis.com/revoke', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000),
    });
  } catch { /* Google unreachable: the stored copy is deleted regardless */ }
}

export function createCloudApp() {
  assertKey();
  for (const k of ['google_client_id', 'google_client_secret', 'public_base_url']) {
    if (!getSetting(k)) throw new Error(`Hosted TubeDesk needs ${{ google_client_id: 'TUBEDESK_GOOGLE_CLIENT_ID', google_client_secret: 'TUBEDESK_GOOGLE_CLIENT_SECRET', public_base_url: 'TUBEDESK_PUBLIC_URL' }[k]} in the environment.`);
  }
  installQuotaLedger();
  // each account's daily YouTube budget comes from its plan
  accountHooks.quotaLimit = id => { const a = id && control.getAccount(id); return a ? limitsOf(a).quota : null; };
  // things a plan limits by count each month: videos cut into Shorts, and calls to TubeDesk's own AI when it has one
  accountHooks.count = (key, n = 1) => { const id = currentAccount(); if (id) control.usageAdd(id, key, n); };
  accountHooks.aiAllow = () => {
    const a = control.getAccount(currentAccount() || '');
    if (!a) throw Object.assign(new Error('AI is not available outside an account.'), { status: 403 });
    const cap = limitsOf(a).aiPerMonth;
    if (control.usageGet(a.id, 'ai') >= cap) throw Object.assign(new Error(cap ? `This account has used the ${cap} AI requests its plan includes this month. Your own AI app (ChatGPT or Claude) connected to TubeDesk has no such limit.` : 'TubeDesk\'s built-in AI comes with paid plans. Your own AI app (ChatGPT or Claude) connected to TubeDesk works on every plan.'), { status: 402 });
  };
  installUploads();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data:; media-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com");
    if (isHttps()) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  // Is the service well? 200 { ok: true }, or 503 with the names of the checks that fail (ops.js). Nothing else is
  // said here: this address is public.
  app.get('/healthz', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (app.locals.shuttingDown) return res.status(503).json({ ok: false, failing: ['shutting_down'] });
    const h = ops.health();
    res.status(h.ok ? 200 : 503).json(h.ok ? { ok: true } : { ok: false, failing: h.failing });
  });
  app.use(webhookRoute()); // before the JSON parser: Stripe signs the exact bytes it sent

  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: 'text/csv', limit: '10mb' }));

  // who is asking
  app.use((req, res, next) => {
    const token = cookies(req)[SESSION_COOKIE];
    const info = token ? control.sessionInfo(token) : null;
    req.sessionToken = token || null;
    req.user = info?.user || null;       // the person
    req.account = info?.account || null; // the account they are working in (their own, or a team's)
    req.role = info?.role || null;       // owner | member
    if (info) ops.seen(info.user.id);
    next();
  });

  // AI apps talk to these directly, with tokens instead of cookies, so the same-origin rule below does not apply to them.
  app.use(connectorPublicRoutes({ limiter }));

  // Requests that change something must come from TubeDesk's own pages. Browsers attach Origin to every such request;
  // callers without one (scripts) must send a header that a cross-site page cannot add without permission.
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    const sameOrigin = origin ? origin === new URL(publicUrl()).origin : req.headers['x-requested-with'] === 'tubedesk';
    if (!sameOrigin || (site && !['same-origin', 'none'].includes(site))) return res.status(403).json({ error: 'Cross-site request refused.' });
    next();
  });

  // ---------- sign-in ----------
  const authLimit = limiter({ windowMs: 60_000, max: 30, keyOf: req => req.ip });
  app.get('/auth/google', authLimit, (req, res) => {
    const state = crypto.randomBytes(18).toString('base64url');
    setCookie(res, STATE_COOKIE, `${state}.${sign(state)}`, { maxAge: 600 });
    // coming from an AI app's connection request: return there after sign-in (only to a path TubeDesk itself signed)
    const next = String(req.query.next || '');
    if (next.startsWith('/oauth/authorize?') && verify('next:' + next, req.query.sig)) setCookie(res, NEXT_COOKIE, `${Buffer.from(next).toString('base64url')}.${sign('next:' + next)}`, { maxAge: 600 });
    else clearCookie(res, NEXT_COOKIE);
    // "Add another channel": the channel(s) of the Google sign-in that follows join the account this person is working in
    if (req.query.add === '1' && req.account) setCookie(res, ADD_COOKIE, `${req.account.id}.${sign(`add:${req.account.id}:${state}`)}`, { maxAge: 600 });
    else clearCookie(res, ADD_COOKIE);
    const u = new URL(process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth');
    u.searchParams.set('client_id', getSetting('google_client_id'));
    u.searchParams.set('redirect_uri', redirectUri());
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('scope', scopes().join(' '));
    u.searchParams.set('access_type', 'offline');
    u.searchParams.set('prompt', 'consent');
    u.searchParams.set('include_granted_scopes', 'true');
    u.searchParams.set('state', state);
    res.redirect(u.toString());
  });

  app.get('/oauth/callback', authLimit, w(async (req, res) => {
    const { code, state, error } = req.query;
    const [cookieState, mac] = String(cookies(req)[STATE_COOKIE] || '').split('.');
    clearCookie(res, STATE_COOKIE);
    if (error) return res.redirect('/?signin=cancelled');
    // the state must be the one this browser was given: a link from somewhere else cannot sign anyone in
    if (!code || !state || state !== cookieState || !verify(cookieState, mac)) return res.redirect('/?signin=expired');
    let tokens;
    try { tokens = await exchangeCode(String(code)); } catch (e) { console.error('[signin] code exchange failed:', e.message); return res.redirect('/?signin=failed'); }
    const granted = String(tokens.scope || '').split(/\s+/);
    if (!REQUIRED_SCOPES.every(s => granted.includes(s))) { await revoke(tokens.access_token); return res.redirect('/?signin=needs_youtube'); }
    const r = await fetch(process.env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15_000) });
    const who = await r.json().catch(() => ({}));
    if (!r.ok || !who.sub) return res.redirect('/?signin=failed');
    // Connect channels up to the plan's limit; channels beyond it are left unconnected, never half-connected.
    const connectInto = async acct => {
      const limit = limitsOf(acct).channels;
      const have = new Set(runAs(acct.id, () => listChannels('owned')).map(c => c.id));
      let ids = [];
      try {
        ids = await runAs(acct.id, () => connectGoogleChannels(tokens, who.email || null, { allow: id => have.has(id) || (have.size < limit && !!have.add(id)) }));
      } catch (e) { console.error('[signin] channel connect failed for', acct.id, e.message); ids = Object.assign([], { skipped: [] }); }
      for (const id of ids) control.linkChannel(acct.id, id);
      return ids;
    };
    const [addAccount, addMac] = String(cookies(req)[ADD_COOKIE] || '').split('.');
    clearCookie(res, ADD_COOKIE);
    if (addAccount && req.account?.id === addAccount && verify(`add:${addAccount}:${cookieState}`, addMac)) {
      // adding a channel to the account already signed in: the session and the account stay as they are
      const ids = await connectInto(req.account);
      if (!ids.length) await revoke(tokens.refresh_token || tokens.access_token); // nothing was connected, so nothing of this sign-in is kept
      return res.redirect(`/?channels=${ids.skipped.length ? 'limit' : ids.length ? 'added' : 'none'}`);
    }
    const { account, created } = control.findOrCreateAccount(who);
    if (who.email && who.email_verified !== false) control.acceptInvites(account.id, who.email);
    const ids = await connectInto(account);
    const session = control.createSession(account.id, req.headers['user-agent']);
    setCookie(res, SESSION_COOKIE, session.token, { maxAge: control.SESSION_DAYS * 86400 });
    const [nextB64, nextMac] = String(cookies(req)[NEXT_COOKIE] || '').split('.');
    clearCookie(res, NEXT_COOKIE);
    if (nextB64) {
      const next = Buffer.from(nextB64, 'base64url').toString('utf8');
      if (next.startsWith('/oauth/authorize?') && verify('next:' + next, nextMac)) return res.redirect(next);
    }
    res.redirect(`/?welcome=${created ? 'new' : 'back'}${ids.skipped.length ? '&channels=limit' : ids.length ? '' : '&channels=none'}`);
  }));

  app.post('/auth/signout', (req, res) => {
    control.destroySession(req.sessionToken);
    clearCookie(res, SESSION_COOKIE);
    res.json({ signedOut: true });
  });

  // ---------- the account ----------
  const requireAccount = (req, res, next) => (req.account ? next() : res.status(401).json({ error: 'Sign in to continue.', signIn: '/auth/google' }));
  const requireOwner = (req, res, next) => (req.role === 'owner' ? next() : res.status(403).json({ error: 'Only the account owner can do this.' }));
  const apiLimit = limiter({ windowMs: 60_000, max: Number(process.env.TUBEDESK_API_PER_MINUTE || 300), keyOf: req => req.account?.id || req.ip });

  app.use(connectorAccountRoutes({ requireAccount, listOwned: id => runAs(id, () => listChannels('owned')) }));

  const usageOf = account => ({
    channels: runAs(account.id, () => listChannels('owned').length), competitors: runAs(account.id, () => listChannels('competitor').length),
    seats: 1 + control.listMembers(account.id).length,
  });
  app.get('/api/me', requireAccount, (req, res) => {
    const channels = runAs(req.account.id, () => listChannels('owned'));
    const l = limitsOf(req.account);
    res.json({
      account: { ...control.publicAccount(req.account), plan: l.plan, planName: l.planName }, role: req.role,
      user: { email: req.user.email, name: req.user.name }, workspaces: control.workspaces(req.user.id),
      limits: { channels: l.channels, seats: l.seats, competitors: l.competitors, uploadMb: l.uploadMb, shortsPerMonth: l.shortsPerMonth },
      usage: { shorts: control.usageGet(req.account.id, 'shorts') },
      features: { postToYouTube: hostedPublishOn() }, ...(ops.isAdmin(req.user) ? { admin: true } : {}),
      channels: channels.map(c => ({ id: c.id, title: c.title, handle: c.handle, thumbnail: c.thumbnail, authorized: c.authorized, subscribers: c.subscriber_count })),
    });
  });

  // Everything the home screen needs in one call: the channel, its report, the top fixes and idea material.
  app.get('/api/app/home', requireAccount, apiLimit, w(async (req, res) => {
    const args = req.query.channel ? { channelId: String(req.query.channel) } : {};
    const home = await runHostedTool(req.account.id, 'start', args, { base: publicUrl() });
    const shared = platformQuota();
    // when the last refresh from YouTube failed, the stored numbers still answer, marked with the day they are from
    const stale = home.channel?.id ? runAs(req.account.id, () => ops.staleOf(home.channel.id)) : null;
    res.json({ ...home, howToUse: undefined, connector: `${publicUrl()}/mcp`, sharedAllowanceLeft: !shared.exhausted && shared.remaining > 0, ...(stale || {}) });
  }));

  // ---------- the owner of the service ----------
  // Counts only (no customer data), and only for the people named in TUBEDESK_ADMIN_EMAILS. Everyone else, signed in
  // or not, gets the same 404 as for an address that does not exist.
  app.get('/api/admin/status', apiLimit, (req, res, next) => {
    if (!req.user || !ops.isAdmin(req.user)) return next('route');
    res.setHeader('Cache-Control', 'no-store');
    res.json(ops.adminStatus());
  });
  // "Back up now": the same job that runs every night.
  app.post('/api/admin/backup', apiLimit, w(async (req, res, next) => {
    if (!req.user || !ops.isAdmin(req.user)) return next('route');
    const { JOBS } = await import('./scheduler.js');
    const { backupsOff } = await import('./config.js');
    if (backupsOff() || !(process.env.TUBEDESK_BACKUP_KEY || '').trim()) return res.status(409).json({ error: 'Backups are switched off for this server.' });
    const r = await JOBS.backup();
    if (!r.file) return res.status(500).json({ error: 'The backup could not be made. The server log says why.' });
    res.json({ made: true, file: r.file, accounts: r.accounts, offsite: !!r.uploaded, offsiteProblem: r.failed ? 'The copy to your storage bucket did not work. The backup on the server is fine.' : null });
  }));
  app.all('/api/admin/*', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // ---------- billing ----------
  app.get('/api/billing', requireAccount, (req, res) => res.json(billingSummary(req.account, usageOf(req.account))));
  const needBilling = (req, res, next) => (billingReady() ? next() : res.status(503).json({ error: 'Paid plans are not open yet.' }));
  app.post('/api/billing/checkout', requireAccount, requireOwner, needBilling, apiLimit, w(async (req, res) => res.json(await createCheckout(req.account, req.body || {}))));
  app.post('/api/billing/portal', requireAccount, requireOwner, needBilling, apiLimit, w(async (req, res) => res.json(await createPortal(req.account))));

  // ---------- team seats ----------
  app.get('/api/team', requireAccount, (req, res) => res.json({ role: req.role, seats: limitsOf(req.account).seats, owner: { email: req.account.email, name: req.account.name }, members: control.listMembers(req.account.id), workspaces: control.workspaces(req.user.id) }));
  app.post('/api/team/invite', requireAccount, requireOwner, apiLimit, (req, res) => {
    const l = limitsOf(req.account);
    const members = control.listMembers(req.account.id);
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (email && email === String(req.account.email || '').toLowerCase()) return res.status(400).json({ error: 'That is your own address.' });
    if (!members.some(m => m.email === email) && 1 + members.length >= l.seats) {
      return res.status(402).json({ error: l.seats <= 1 ? 'Team seats come with the Agency plan.' : `The ${l.planName} plan includes ${l.seats} seats, and they are all in use.`, upgrade: '/?upgrade=1' });
    }
    try { res.json({ invited: control.inviteMember(req.account.id, email), members: control.listMembers(req.account.id) }); }
    catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  app.delete('/api/team/members/:email', requireAccount, requireOwner, (req, res) => (control.removeMember(req.account.id, req.params.email) ? res.json({ removed: true }) : res.status(404).json({ error: 'not found' })));
  app.post('/api/team/switch', requireAccount, (req, res) => {
    const target = String(req.body?.accountId || '');
    // seats beyond the plan (after a downgrade) cannot be used, but nobody is removed
    const acct = control.getAccount(target);
    if (acct && target !== req.user.id) {
      const order = control.listMembers(target).filter(m => m.joined).map(m => m.email);
      if (order.indexOf(String(req.user.email || '').toLowerCase()) + 2 > limitsOf(acct).seats) return res.status(402).json({ error: 'This team\'s plan no longer includes your seat. Ask the owner to upgrade.' });
    }
    control.switchSession(req.sessionToken, req.user.id, target) ? res.json({ switched: true, accountId: target }) : res.status(403).json({ error: 'You are not a member of that account.' });
  });

  // Delete everything: Google access is revoked, then the account's database, files, sessions and record are removed.
  app.delete('/api/account', requireAccount, requireOwner, w(async (req, res) => {
    if (req.body?.confirm !== 'delete my account') return res.status(400).json({ error: 'Send {"confirm":"delete my account"} to delete the account and all of its data.' });
    const id = req.account.id;
    const tokens = runAs(id, () => listChannels('owned').map(c => getTokens(c.id)).filter(Boolean));
    await Promise.all([...new Set(tokens.map(t => t.refresh_token || t.access_token))].map(revoke));
    control.deleteAccount(id);
    clearCookie(res, SESSION_COOKIE);
    res.json({ deleted: true });
  }));

  // Disconnecting or removing a channel deletes what TubeDesk stored about it.
  const dropChannel = w(async (req, res) => {
    const id = req.account.id, channelId = String(req.params.id);
    const found = runAs(id, () => { const c = getChannel(channelId); return c ? { kind: c.kind, tokens: getTokens(channelId) } : null; });
    if (!found) return res.status(404).json({ error: 'not found' });
    if (found.kind === 'owned') await revoke(found.tokens?.refresh_token || found.tokens?.access_token);
    const rows = runAs(id, () => purgeChannel(channelId));
    control.unlinkChannel(id, channelId);
    res.json({ removed: true, channel: channelId, rowsDeleted: rows });
  });
  app.post('/api/channels/:id/disconnect', requireAccount, requireOwner, apiLimit, dropChannel);
  app.delete('/api/channels/:id', requireAccount, requireOwner, apiLimit, dropChannel);

  app.use(uploadRoutes({ requireAccount, limit: apiLimit }));

  // ---------- the product API, inside the account ----------
  app.use('/api', requireAccount, apiLimit, w(async (req, res, next) => {
    try { req.body = await hostedRules(req.account, req.method, req.path, req.body); }
    catch (e) { return res.status(e.status || 500).json({ error: e.message, ...(e.upgrade ? { upgrade: e.upgrade, needs: e.needs } : {}) }); }
    req.headers['x-tubedesk-origin'] = 'remote'; // also apply the rules TubeDesk already has for callers that are not on the owner's Mac
    // "Refresh this channel": when YouTube is down or today's allowance is used up, answer from what is stored,
    // marked with the date it is from, instead of failing. A refresh that works clears the mark.
    const sync = req.method === 'POST' && /^\/channels\/([^/]+)\/sync\/?$/.exec(req.path);
    if (sync) {
      const channelId = decodeURIComponent(sync[1]), accountId = req.account.id;
      req.onApiError = (err, r) => {
        if (!ops.isOutage(err)) return false;
        const channel = getChannel(channelId);
        if (!channel) return false;
        ops.noteRefresh(channelId, err); r.locals.stale = true;
        r.json({ synced: 0, ...ops.staleOf(channelId), channel: { id: channel.id, title: channel.title, videos: channel.video_count } });
        return true;
      };
      res.on('finish', () => { if (res.statusCode === 200 && !res.locals.stale) { try { runAs(accountId, () => ops.noteRefresh(channelId, null)); } catch { /* the account was deleted meanwhile */ } } });
    }
    const release = holdAccount(req.account.id);
    res.on('close', release);
    withAccount(req.account.id, () => api(req, res, next));
  }));

  // Files TubeDesk made for this account (thumbnails, clips…): served only to the account they belong to.
  app.get('/data/:kind/*', requireAccount, (req, res) => {
    if (!FILE_KINDS.has(req.params.kind)) return res.sendStatus(404);
    const root = path.join(ACCOUNTS_DIR, req.account.id, req.params.kind);
    const file = path.resolve(root, req.params[0] || '');
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.sendStatus(404);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(file);
  });

  // ---------- pages ----------
  app.use(express.static(PAGES, { index: false, extensions: ['html'] }));
  app.get('/', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.sendFile(path.join(PAGES, req.account ? 'app.html' : 'signin.html')); });
  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, _next) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error('[cloud]', req.method, req.path, err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on our side.' : err.message });
  });
  return app;
}
