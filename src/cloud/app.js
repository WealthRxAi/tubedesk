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
import { limitsOf, launchFree, planAdds } from './plans.js';
import { webhookRoute, createCheckout, createPortal, billingSummary, billingReady, lockInReadiness, checkoutBlock, cancelBeforeFirstCharge } from './billing.js';
import { purgeChannel } from './retention.js';
import { weeklySummary } from '../services/weekly.js';
import { zoneOf } from '../services/results.js';
import { connectorPublicRoutes, connectorAccountRoutes } from './connector.js';
import { installQuotaLedger, platformQuota } from './quota.js';
import { runHostedTool } from './tools.js';
import { uploadRoutes, installUploads } from './uploads.js';
import { requestDeadlines } from './timeouts.js';
import { hostedPublishOn } from './plans.js';
import { hostedApi } from './research-routes.js';
import { publicTools } from './public-tools.js';
import { track, trackOnce, touch, forgetAccount } from './events.js';
import { featuresOff, isOff, OFF_MESSAGE, hit } from './limits.js';
import { sendWelcome, sendTeamInvite, readUnsubscribeToken, setOptOut, optedOut, mailTo, setContactEmail, sendTestEmail, emailReady } from './email.js';
import { buildExport } from './export.js';
import * as native from './native.js';
import { notifyAccount, apnsReady } from './push.js';
import { withActor, changeHooks } from '../services/changelog.js';
import * as ops from './ops.js';
import { shellRoutes } from './shell.js';
import { askChannel, askOn, cleanQuestion, SUGGESTIONS } from './ask.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGES = path.join(__dirname, 'pages');
const SESSION_COOKIE = 'td_session', STATE_COOKIE = 'td_oauth', NEXT_COOKIE = 'td_next', ADD_COOKIE = 'td_add';
const REQUIRED_SCOPES = ['https://www.googleapis.com/auth/youtube.force-ssl', 'https://www.googleapis.com/auth/yt-analytics.readonly'];
const FILE_KINDS = new Set(['thumbs', 'clips', 'voiceovers', 'renders', 'made']);
const SUPPORT_EMAIL = () => (process.env.TUBEDESK_SUPPORT_EMAIL || 'support@gettubedesk.com').trim();
// A product API call that has not answered in this long gets a plain "took too long" instead of a hanging screen.
const API_TIMEOUT_MS = () => { const v = Number(process.env.TUBEDESK_API_TIMEOUT_MS); return Number.isFinite(v) && v > 0 ? v : 120_000; };
const page = (title, text) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | TubeDesk</title><link rel="stylesheet" href="/app.css"></head><body><main class="signin"><div class="brand">TubeDesk</div><h1>${title}</h1><p>${text}</p><p><a class="button quiet" href="/">Open TubeDesk</a></p></main></body></html>`;

const publicUrl = () => (getSetting('public_base_url', '') || '').replace(/\/$/, '');
const isHttps = () => publicUrl().startsWith('https://');
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function stripPaths(v) {
  if (Array.isArray(v)) return v.map(stripPaths);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) { if (typeof x === 'string' && x.includes(ACCOUNTS_DIR)) continue; out[k] = stripPaths(x); }
  return out;
}
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* a damaged cookie is ignored */ } }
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
  accountHooks.count = (key, n = 1) => { const id = currentAccount(); if (id) { control.usageAdd(id, key, n); if (key === 'shorts') track(id, 'shorts_cut', { videos: n }); } };
  // a fix applied to YouTube (a batch of edits or one video's edit) is a product event; the log entry holds no titles
  changeHooks.logged = row => { const id = currentAccount(); if (id && (row.kind === 'bulk_edit' || row.kind === 'video_edit')) track(id, 'fix_applied'); };
  accountHooks.aiAllow = () => {
    const a = control.getAccount(currentAccount() || '');
    if (!a) throw Object.assign(new Error('AI is not available outside an account.'), { status: 403 });
    const cap = limitsOf(a).aiPerMonth;
    if (control.usageGet(a.id, 'ai') >= cap) throw Object.assign(new Error(cap ? `This account has used the ${cap} AI requests its plan includes this month. They start again on the first of next month.` : 'TubeDesk\'s built-in AI comes with paid plans.'), { status: 402 });
  };
  installUploads();
  const app = express();
  app.use(requestDeadlines()); // first, so an upload is timed by its own rules before any other middleware runs
  app.disable('x-powered-by');
  // How many proxies sit in front (Railway: 1). With none, a caller could fake its address and dodge the per-address limits.
  const hops = process.env.TUBEDESK_TRUST_PROXY;
  app.set('trust proxy', hops === undefined || hops === '' || hops === '0' || hops === 'false' ? false : /^\d+$/.test(hops) ? Number(hops) : hops);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data:; media-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com");
    if (isHttps()) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  // Search: gettubedesk.com is the public site that should rank; the app's own addresses stay out of search results
  // so they do not compete with it. Crawlers may still fetch pages (that is how they see the noindex) and follow links.
  app.use((req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, follow'); next(); });
  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').setHeader('Cache-Control', 'public, max-age=3600');
    res.send('# app.gettubedesk.com is the signed-in app. The public site is https://gettubedesk.com\nUser-agent: *\nDisallow: /api/\nDisallow: /public/\nDisallow: /mcp\nAllow: /\n\nSitemap: https://gettubedesk.com/sitemap.xml\n');
  });
  // Is the service well? 200 { ok: true }, or 503 with the names of the checks that fail (ops.js). Nothing else is
  // said here: this address is public.
  app.get('/healthz', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (app.locals.shuttingDown) return res.status(503).json({ ok: false, failing: ['shutting_down'] });
    const h = ops.health();
    res.status(h.ok ? 200 : 503).json(h.ok ? { ok: true } : { ok: false, failing: h.failing });
  });
  // Is the founding-price lock-in switched on? Public, like /healthz: the names of any missing settings and the paid
  // date, never a key, price id or anything about an account. Lets a check confirm the Plan and billing card will show
  // without signing in.
  app.get('/api/launch', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(lockInReadiness());
  });
  app.use(webhookRoute()); // before the JSON parser: Stripe signs the exact bytes it sent

  app.use(express.json({ limit: process.env.TUBEDESK_JSON_LIMIT || '200kb' })); // no product request needs more; uploads are streamed, not JSON
  app.use(express.text({ type: 'text/csv', limit: '10mb' }));

  // who is asking
  app.use((req, res, next) => {
    const token = cookies(req)[SESSION_COOKIE];
    const info = token ? control.sessionInfo(token) : null;
    req.sessionToken = token || null;
    req.user = info?.user || null;       // the person
    req.account = info?.account || null; // the account they are working in (their own, or a team's)
    req.role = info?.role || null;       // owner | member
    if (req.account) touch(req.account.id); // at most one "active" event a day, for the owner's weekly active count
    if (info) ops.seen(info.user.id);
    next();
  });

  // Free tools anyone can use without signing in. They run with no account, so no account's data can be reached.
  app.use(publicTools({ limiter }));

  // AI apps talk to these directly, with tokens instead of cookies, so the same-origin rule below does not apply to them.
  app.use(connectorPublicRoutes({ limiter }));

  // One-click unsubscribe from product emails. The link in the email is all it takes: no sign-in, and mail apps may
  // POST to it (List-Unsubscribe-Post), so it sits before the same-origin rule. The token is signed by this server.
  const unsubscribe = (req, res) => {
    const id = readUnsubscribeToken(req.query.t);
    const ok = id ? setOptOut(id, true) : false;
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'POST') return ok ? res.json({ unsubscribed: true }) : res.status(400).json({ error: 'This unsubscribe link is not valid.' });
    res.status(ok ? 200 : 400).send(ok ? page('You are unsubscribed', 'TubeDesk will not send you product emails any more. Emails about your account itself, such as a team invitation, still arrive. You can turn product emails back on from the Account screen.')
      : page('This link did not work', 'This unsubscribe link is not valid any more. Sign in and turn product emails off from the Account screen.'));
  };
  const unsubLimit = limiter({ windowMs: 60_000, max: 30, keyOf: req => req.ip });
  app.get('/email/unsubscribe', unsubLimit, unsubscribe);
  app.post('/email/unsubscribe', unsubLimit, unsubscribe);

  // The iPhone app trades its one-time sign-in code for a session of its own (native.js). It reads no cookie, so the
  // same-origin rule below has nothing to protect here: the PKCE verifier is what proves the caller is the app.
  app.post('/auth/app/exchange', limiter({ windowMs: 60_000, max: 30, keyOf: req => req.ip }), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const accountId = native.redeemCode(req.body?.code, req.body?.verifier);
    const account = accountId && control.getAccount(accountId);
    if (!account) return res.status(400).json({ error: 'That sign-in did not work. Start again from the app.' });
    const session = control.createSession(account.id, req.headers['user-agent']);
    res.json({ session: session.token, maxAge: control.SESSION_DAYS * 86400 });
  });

  // Requests that change something must come from TubeDesk's own pages. Browsers attach Origin to every such request;
  // callers without one (scripts) must send a header that a cross-site page cannot add without permission.
  // The TubeDesk browser extension (extension/) calls only the /api/ext/ routes, from its own chrome-extension://
  // origin, with the creator's session cookie. A web page cannot send that Origin, so it cannot use this door. Those
  // routes only read, or save to the account's own boards and competitor list: none of them changes YouTube.
  const EXT_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
  const extIds = () => String(process.env.TUBEDESK_EXTENSION_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
  const fromExtension = req => {
    const m = EXT_ORIGIN.exec(req.headers.origin || '');
    if (!m || !/^\/api\/ext\//i.test(req.path)) return false;
    const ids = extIds();
    return !ids.length || ids.includes(req.headers.origin.slice('chrome-extension://'.length));
  };
  app.use((req, res, next) => {
    const site = req.headers['sec-fetch-site'];
    if (fromExtension(req)) return next();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      // another site may not make the browser call the API for a signed-in creator, even to read (it would spend their YouTube allowance)
      if (site === 'cross-site' && req.path.startsWith('/api/')) return res.status(403).json({ error: 'Cross-site request refused.' });
      return next();
    }
    const origin = req.headers.origin;
    const sameOrigin = origin ? origin === new URL(publicUrl()).origin : req.headers['x-requested-with'] === 'tubedesk';
    if (!sameOrigin || (site && !['same-origin', 'none'].includes(site))) return res.status(403).json({ error: 'Cross-site request refused.' });
    next();
  });

  // ---------- sign-in ----------
  const authLimit = limiter({ windowMs: 60_000, max: Number(process.env.TUBEDESK_AUTH_PER_MINUTE || 30), keyOf: req => req.ip });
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
    // a sign-in the iPhone app did not start (an older one left unfinished in Safari) must not end in the app
    if (req.query.app !== '1' && cookies(req)[native.APP_COOKIE] !== undefined) clearCookie(res, native.APP_COOKIE);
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

  // The iPhone app's sign-in sheet starts here (native.js): remember that this sign-in is for the app, then go on to
  // Google as usual. With add=<ticket>, the Google account's channels join the account that asked for the ticket.
  app.get('/auth/app/start', authLimit, (req, res) => {
    const challenge = String(req.query.challenge || '');
    const add = req.query.add ? native.readAddTicket(String(req.query.add)) : null;
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge) || (req.query.add && !add)) {
      return res.status(400).send(page('This sign-in link did not work', 'Close this window and start again from the TubeDesk app.'));
    }
    setCookie(res, native.APP_COOKIE, native.appCookieValue({ challenge, add: add?.account.id || null, user: add?.userId || null }), { maxAge: 600 });
    res.redirect('/auth/google?app=1');
  });

  // Connect channels up to the plan's limit; channels beyond it are left unconnected, never half-connected.
  // A YouTube channel belongs to ONE TubeDesk account at a time: a channel another account has connected is left
  // alone (ids.taken) until it is disconnected there. A teammate of that account is simply not given a second copy.
  // The plan's channel limit is checked first, so an account with no room is told about the limit.
  // (Also used when the iPhone app completes "Add another channel": POST /auth/app/add-complete.)
  const connectChannels = async (acct, personId, tokens, email) => {
    const limit = limitsOf(acct).channels;
    const have = new Set(runAs(acct.id, () => listChannels('owned')).map(c => c.id));
    const taken = [], elsewhere = new Set();
    const free = id => {
      const owner = control.channelOwner(id);
      if (!owner || owner === acct.id) return true;
      elsewhere.add(id);
      if (!control.isMember(owner, personId)) taken.push(id);
      return false;
    };
    let ids = [];
    try {
      ids = await runAs(acct.id, () => connectGoogleChannels(tokens, email, { allow: id => (have.has(id) ? free(id) : have.size < limit && free(id) && !!have.add(id)) }));
    } catch (e) { console.error('[signin] channel connect failed for', acct.id, e.message); ids = Object.assign([], { skipped: [], failed: true }); }
    let fresh = 0;
    const kept = [];
    for (const id of ids) {
      const r = control.linkChannel(acct.id, id);
      if (r === 'taken') { taken.push(id); elsewhere.add(id); runAs(acct.id, () => purgeChannel(id)); continue; } // another sign-in connected it a moment ago
      if (r === 'linked') fresh++;
      kept.push(id);
    }
    if (fresh) track(acct.id, 'channel_connected', { channels: fresh });
    return Object.assign(kept, { failed: !!ids.failed, skipped: (ids.skipped || []).filter(id => !elsewhere.has(id)), taken, viaTeam: elsewhere.size > taken.length });
  };
  // what to tell the person afterwards; a teammate whose channel lives in the team's account is told nothing
  const outcome = ids => (ids.taken.length ? 'taken' : ids.skipped.length ? 'limit' : ids.length || ids.viaTeam ? '' : 'none');
  app.get('/oauth/callback', authLimit, w(async (req, res) => {
    const { code, state, error } = req.query;
    const [cookieState, mac] = String(cookies(req)[STATE_COOKIE] || '').split('.');
    clearCookie(res, STATE_COOKIE);
    // a sign-in started in the iPhone app ends in the app (tubedesk://signin?…), never with a cookie in the sign-in sheet
    const forApp = native.readAppCookie(cookies(req)[native.APP_COOKIE]);
    if (cookies(req)[native.APP_COOKIE] !== undefined) clearCookie(res, native.APP_COOKIE);
    const stop = why => res.redirect(forApp ? native.appReturn({ signin: why }) : `/?signin=${why}`);
    if (error) return stop('cancelled');
    // the state must be the one this browser was given: a link from somewhere else cannot sign anyone in
    if (!code || !state || state !== cookieState || !verify(cookieState, mac)) return stop('expired');
    let tokens;
    try { tokens = await exchangeCode(String(code)); } catch (e) { console.error('[signin] code exchange failed:', e.message); return stop('failed'); }
    const granted = String(tokens.scope || '').split(/\s+/);
    if (!REQUIRED_SCOPES.every(s => granted.includes(s))) { await revoke(tokens.access_token); return stop('needs_youtube'); }
    const r = await fetch(process.env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15_000) });
    const who = await r.json().catch(() => ({}));
    if (!r.ok || !who.sub) return stop('failed');
    const connectInto = (acct, personId) => connectChannels(acct, personId, tokens, who.email || null);
    // "Add another channel" from the iPhone app: nothing is connected here. The Google tokens wait, sealed, under a
    // one-time code until the app that started this proves itself with its verifier and its own session
    // (POST /auth/app/add-complete), so a ticket sent to someone else as a link connects nothing.
    if (forApp?.add) {
      const acct = control.getAccount(forApp.add);
      if (!acct || !(forApp.user === acct.id || control.isMember(acct.id, forApp.user))) { await revoke(tokens.refresh_token || tokens.access_token); return stop('expired'); }
      const pending = native.issuePendingAdd({ accountId: acct.id, userId: forApp.user, challenge: forApp.challenge, tokens, email: who.email || null });
      for (const t of pending.stale) revoke(t.refresh_token || t.access_token);
      return res.redirect(native.appReturn({ code: pending.code, mode: 'add' }));
    }
    const [addAccount, addMac] = String(cookies(req)[ADD_COOKIE] || '').split('.');
    clearCookie(res, ADD_COOKIE);
    if (addAccount && req.account?.id === addAccount && verify(`add:${addAccount}:${cookieState}`, addMac)) {
      // adding a channel to the account already signed in: the session and the account stay as they are
      const ids = await connectInto(req.account, req.user.id);
      if (!ids.length) await revoke(tokens.refresh_token || tokens.access_token); // nothing was connected, so nothing of this sign-in is kept
      return res.redirect(`/?channels=${ids.failed ? 'failed' : outcome(ids) || 'added'}`);
    }
    // the kill switch for new sign-ups: people who already have an account still get in
    if (isOff('signup') && !control.accountBySub(who.sub)) { await revoke(tokens.refresh_token || tokens.access_token); return stop('closed'); }
    const { account, created } = control.findOrCreateAccount(who);
    if (created) { trackOnce(account.id, 'signed_up'); sendWelcome(account).catch(() => {}); }
    if (who.email && who.email_verified === true) control.acceptInvites(account.id, who.email);
    const ids = await connectInto(account, account.id);
    if (forApp) {
      // the app trades this code, with its PKCE verifier, for its own session (POST /auth/app/exchange)
      const back = { code: native.issueCode(account.id, forApp.challenge), welcome: created && !ids.failed ? 'new' : 'back' };
      const ch = ids.failed ? 'failed' : outcome(ids);
      return res.redirect(native.appReturn(ch ? { ...back, channels: ch } : back));
    }
    const session = control.createSession(account.id, req.headers['user-agent']);
    setCookie(res, SESSION_COOKIE, session.token, { maxAge: control.SESSION_DAYS * 86400 });
    const [nextB64, nextMac] = String(cookies(req)[NEXT_COOKIE] || '').split('.');
    clearCookie(res, NEXT_COOKIE);
    if (nextB64) {
      const next = Buffer.from(nextB64, 'base64url').toString('utf8');
      if (next.startsWith('/oauth/authorize?') && verify('next:' + next, nextMac)) return res.redirect(next);
    }
    res.redirect(`/?welcome=${created && !ids.failed ? 'new' : 'back'}${ids.failed ? '&channels=failed' : outcome(ids) ? `&channels=${outcome(ids)}` : ''}`);
  }));

  app.post('/auth/signout', (req, res) => {
    native.forgetSessionDevices(req.sessionToken); // a phone signed out here gets no more notices
    control.destroySession(req.sessionToken);
    clearCookie(res, SESSION_COOKIE);
    res.json({ signedOut: true });
  });

  // ---------- the account ----------
  const requireAccount = (req, res, next) => (req.account ? next() : res.status(401).json({ error: 'Sign in to continue.', signIn: '/auth/google' }));
  const requireOwner = (req, res, next) => (req.role === 'owner' ? next() : res.status(403).json({ error: 'Only the account owner can do this.' }));
  const apiLimit = limiter({ windowMs: 60_000, max: Number(process.env.TUBEDESK_API_PER_MINUTE || 300), keyOf: req => req.account?.id || req.ip });

  // ---------- the iPhone app (native.js) ----------
  // "Add another channel" inside the app: a ten-minute ticket its sign-in sheet carries through Google.
  app.post('/auth/app/add-ticket', requireAccount, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ start: `/auth/app/start?add=${encodeURIComponent(native.addTicket(req.account.id, req.user.id))}` });
  });
  // The app finishes "Add another channel": the one-time code from the sign-in sheet, the app's PKCE verifier and the
  // app's own session together. Only then are the waiting Google tokens used; otherwise they are revoked.
  app.post('/auth/app/add-complete', requireAccount, apiLimit, w(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    for (const t of native.prunePendingAdds()) revoke(t.refresh_token || t.access_token);
    const p = native.redeemPendingAdd(req.body?.code, req.body?.verifier);
    const drop = () => (p.tokens ? revoke(p.tokens.refresh_token || p.tokens.access_token) : null);
    if (!p.ok) { await drop(); return res.status(400).json({ error: 'That did not work. Start adding the channel again from the app.' }); }
    const acct = control.getAccount(p.accountId);
    const mayUse = acct && acct.id === req.account.id && p.userId === req.user.id && (p.userId === acct.id || control.isMember(acct.id, p.userId));
    if (!mayUse) { await drop(); return res.status(403).json({ error: 'That channel was being added to a different account.' }); }
    const ids = await connectChannels(acct, p.userId, p.tokens, p.email);
    if (!ids.length) await drop(); // nothing was connected, so nothing of that sign-in is kept
    res.json({ channels: ids.failed ? 'failed' : outcome(ids) || 'added' });
  }));
  // The phone's Apple push token, for "weekly summary ready" and "your fix worked". Tied to this session.
  app.post('/api/app/push/devices', requireAccount, apiLimit, (req, res) => {
    const ok = native.registerDevice({ token: req.body?.token, accountId: req.account.id, userId: req.user.id, sessionToken: req.sessionToken, environment: req.body?.environment });
    if (!ok) return res.status(400).json({ error: 'That is not a push token from the TubeDesk app.' });
    res.json({ registered: true, sending: apnsReady() });
  });
  app.delete('/api/app/push/devices', requireAccount, apiLimit, (req, res) => res.json({ removed: native.removeDevice(req.body?.token, req.user.id) }));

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
      features: { postToYouTube: hostedPublishOn(), off: featuresOff() },
      timeZone: runAs(req.account.id, () => zoneOf()), // days and times in the app are the creator's own
      launchFree: launchFree(Date.now(), req.account), support: SUPPORT_EMAIL(), emails: { product: !optedOut(req.user.id), to: mailTo(req.account), needsAddress: !mailTo(req.account) }, ...(ops.isAdmin(req.user) ? { admin: true } : {}),
      channels: channels.map(c => ({ id: c.id, title: c.title, handle: c.handle, thumbnail: c.thumbnail, authorized: c.authorized, subscribers: c.subscriber_count })),
    });
  });

  // Everything the home screen needs in one call: the channel, its report, the top fixes and idea material.
  app.get('/api/app/home', requireAccount, apiLimit, w(async (req, res) => {
    const args = req.query.channel ? { channelId: String(req.query.channel) } : {};
    const home = await runHostedTool(req.account.id, 'start', args, { base: publicUrl(), web: true });
    const shared = platformQuota();
    if (home.connected && !home.stillLoading) trackOnce(req.account.id, 'first_report_seen');
    // when the last refresh from YouTube failed, the stored numbers still answer, marked with the day they are from
    const stale = home.channel?.id ? runAs(req.account.id, () => ops.staleOf(home.channel.id)) : null;
    res.json({ ...home, howToUse: undefined, connector: `${publicUrl()}/mcp`, sharedAllowanceLeft: !shared.exhausted && shared.remaining > 0, ...(stale || {}) });
  }));


  // "This week" for one of the account's own channels (the weekly email is built from the same function).
  app.get('/api/app/weekly', requireAccount, apiLimit, w(async (req, res) => {
    const owned = runAs(req.account.id, () => listChannels('owned'));
    if (!owned.length) return res.status(404).json({ error: 'No YouTube channel is connected to this account yet.' });
    const id = (owned.find(c => c.id === String(req.query.channel || '')) || owned[0]).id;
    res.json(await runAs(req.account.id, () => weeklySummary(id)));
  }));

  // Ask TubeDesk: a chat with one of the account's own channels, answered by TubeDesk's own AI inside TubeDesk
  // (ask.js). No outside AI app sees the channel, and an answer only points to screens; it changes nothing.
  const askState = account => ({ on: askOn() && !isOff('ask'), used: control.usageGet(account.id, 'ai'), cap: limitsOf(account).aiPerMonth, suggestions: SUGGESTIONS });
  app.get('/api/app/ask', requireAccount, apiLimit, (req, res) => res.json(askState(req.account)));
  app.post('/api/app/ask', requireAccount, apiLimit, w(async (req, res) => {
    if (isOff('ask')) return res.status(503).json({ error: OFF_MESSAGE });
    if (!askOn()) return res.status(503).json({ error: 'Ask TubeDesk is not switched on yet. Your report and fixes still work as usual.' });
    if (!cleanQuestion(req.body?.question)) return res.status(400).json({ error: 'Type a question about your channel first.' });
    const owned = runAs(req.account.id, () => listChannels('owned'));
    if (!owned.length) return res.status(404).json({ error: 'No YouTube channel is connected to this account yet.' });
    const id = (owned.find(c => c.id === String(req.body?.channel || '')) || owned[0]).id;
    try { hit(req.account.id, 'ask'); } catch (e) { if (e.retryAfter) res.setHeader('Retry-After', e.retryAfter); return res.status(429).json({ error: e.message }); }
    let reply;
    try { reply = await runAs(req.account.id, () => askChannel({ channelId: id, question: req.body.question, history: req.body.history })); }
    catch (e) {
      if (e.status) throw e; // plan budget (402) and plain refusals pass through with their own message
      console.error('[ask]', e.message);
      return res.status(503).json({ error: 'TubeDesk\'s AI could not answer just now. Try again in a minute.' });
    }
    res.json({ ...reply, ...askState(req.account) });
  }));

  // ---------- the owner of the service ----------
  // Counts only (no customer data), and only for the people named in TUBEDESK_ADMIN_EMAILS. Everyone else, signed in
  // or not, gets the same 404 as for an address that does not exist.
  app.get('/api/admin/status', apiLimit, (req, res, next) => {
    if (!req.user || !ops.isAdmin(req.user)) return next('route');
    res.setHeader('Cache-Control', 'no-store');
    res.json(ops.adminStatus());
  });
  // "Send a test email to me": proves sending works end to end and returns Resend's message id. Only to the owner's
  // own address (the one their account emails go to, else the sign-in address); never to an address from the request.
  app.post('/api/admin/email-test', apiLimit, w(async (req, res, next) => {
    if (!req.user || !ops.isAdmin(req.user)) return next('route');
    res.setHeader('Cache-Control', 'no-store');
    if (!emailReady()) return res.status(409).json({ error: 'Email is not set up on this server: TUBEDESK_RESEND_API_KEY is missing.' });
    const to = (req.account && mailTo(req.account)) || req.user.email;
    const r = await sendTestEmail(to, { name: req.user.name });
    if (r.sent) return res.json({ sent: true, id: r.id, to });
    res.status(502).json({ error: r.skipped ? `Not sent: ${r.skipped}.` : `Resend did not accept it (${r.failed}). The server log has the details.`, to });
  }));
  // "Send a test notification to my phone": proves Apple push works end to end once the APNs key is set. Only to the
  // owner's own signed-in iPhones.
  app.post('/api/admin/push-test', apiLimit, w(async (req, res, next) => {
    if (!req.user || !ops.isAdmin(req.user)) return next('route');
    res.setHeader('Cache-Control', 'no-store');
    if (!apnsReady()) return res.status(409).json({ error: 'Notifications are not set up on this server: TUBEDESK_APNS_KEY, TUBEDESK_APNS_KEY_ID and TUBEDESK_APNS_TEAM_ID are missing.' });
    const r = await notifyAccount(req.account.id, { title: 'TubeDesk notifications work', body: 'This is the test notification you asked for.', url: '/' });
    if (!r.sent && !r.failed) return res.status(404).json({ error: 'No signed-in iPhone has turned on TubeDesk notifications for this account yet.' });
    res.json(r);
  }));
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
  // Free launch mode: nothing is for sale, so checkout says so plainly instead of opening a payment page.
  // The one exception: a founding member may lock in Creator now, with no charge until paid plans open.
  const notInLaunch = (req, res, next) => { const why = checkoutBlock(req.account, { plan: req.body?.plan, startNow: req.body?.startNow === true }); return why ? res.status(409).json({ error: why, launchFree: true }) : next(); };
  app.post('/api/billing/checkout', requireAccount, requireOwner, notInLaunch, needBilling, apiLimit, w(async (req, res) => res.json(await createCheckout(req.account, req.body || {}))));
  app.post('/api/billing/cancel-before-start', requireAccount, requireOwner, needBilling, apiLimit, w(async (req, res) => res.json(await cancelBeforeFirstCharge(req.account))));
  app.post('/api/billing/portal', requireAccount, requireOwner, needBilling, apiLimit, w(async (req, res) => res.json(await createPortal(req.account))));

  // ---------- team seats ----------
  app.get('/api/team', requireAccount, (req, res) => res.json({ role: req.role, seats: limitsOf(req.account).seats, owner: { email: req.account.email, name: req.account.name }, members: control.listMembers(req.account.id), workspaces: control.workspaces(req.user.id) }));
  app.post('/api/team/invite', requireAccount, requireOwner, apiLimit, (req, res) => {
    const l = limitsOf(req.account);
    const members = control.listMembers(req.account.id);
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (email && email === String(req.account.email || '').toLowerCase()) return res.status(400).json({ error: 'That is your own address.' });
    if (!members.some(m => m.email === email) && 1 + members.length >= l.seats) {
      return res.status(402).json({ error: l.seats <= 1 ? 'Team seats come with the Agency plan.' : `The ${l.planName} plan includes ${l.seats} seats, and they are all in use.`, upgrade: '/?upgrade=1', ...(l.seats <= 1 ? { needs: 'agency', adds: planAdds('agency', req.account) } : {}) });
    }
    try {
      const invited = control.inviteMember(req.account.id, email);
      if (!members.some(m => m.email === invited)) sendTeamInvite(req.account, invited).catch(() => {}); // an account email: sent once, when the invitation is new
      res.json({ invited, members: control.listMembers(req.account.id) });
    }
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
    await (await import('./billing.js')).cancelSubscription(req.account); // stops here, with a plain message, if Stripe cannot be reached
    const tokens = runAs(id, () => listChannels('owned').map(c => getTokens(c.id)).filter(Boolean));
    await Promise.all([...new Set(tokens.map(t => t.refresh_token || t.access_token))].map(revoke));
    control.deleteAccount(id);
    forgetAccount(id); // its events keep only their name and date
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

  // Download my data: everything stored for the account, without secrets (export.js). Owner only, a few times an hour.
  const exportLimit = limiter({ windowMs: 3600_000, max: Number(process.env.TUBEDESK_EXPORTS_PER_HOUR || 4), keyOf: req => req.account.id });
  app.get('/api/account/export', requireAccount, requireOwner, exportLimit, w(async (req, res) => {
    const out = await buildExport(req.account);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', out.type);
    res.setHeader('Content-Disposition', `attachment; filename="${out.name}"`);
    res.on('close', out.cleanup);
    fs.createReadStream(out.file).on('error', () => { out.cleanup(); res.destroy(); }).pipe(res);
  }));
  // Product emails on or off for the signed-in person (the same switch the unsubscribe link flips).
  app.put('/api/account/emails', requireAccount, apiLimit, (req, res) => {
    if (typeof req.body?.product !== 'boolean') return res.status(400).json({ error: 'Send {"product": true} or {"product": false}.' });
    setOptOut(req.user.id, !req.body.product);
    res.json({ emails: { product: !optedOut(req.user.id) } });
  });

  // Where account emails go, for an account whose sign-in address cannot get mail (a YouTube Brand Account) or
  // whose owner prefers another inbox. An empty value goes back to the sign-in address.
  app.put('/api/account/contact-email', requireAccount, requireOwner, apiLimit, (req, res) => {
    const was = mailTo(req.account);
    const set = setContactEmail(req.account.id, req.body?.email);
    if (set === false) return res.status(400).json({ error: 'That does not look like an email address that can get mail. Use the inbox you read.' });
    const to = mailTo(req.account);
    if (!was && to && Date.now() - Date.parse(req.account.created_at) < 7 * 86400_000) sendWelcome(req.account).catch(() => {}); // the welcome they missed, once
    res.json({ emails: { product: !optedOut(req.user.id), to, needsAddress: !to } });
  });

  // Uploads cost disk and server time: the kill switch and a per-account hourly ceiling come before any byte is read.
  app.put('/api/uploads', requireAccount, (req, res, next) => {
    if (isOff('uploads')) { res.setHeader('Connection', 'close'); return res.status(503).json({ error: OFF_MESSAGE, feature: 'uploads' }); }
    try { hit(req.account.id, 'uploads'); } catch (e) { res.setHeader('Retry-After', e.retryAfter); res.setHeader('Connection', 'close'); return res.status(429).json({ error: e.message }); }
    next();
  });
  app.use(uploadRoutes({ requireAccount, limit: apiLimit }));

  // ---------- the product API, inside the account ----------
  app.use('/api', requireAccount, apiLimit, w(async (req, res, next) => {
    try { req.body = await hostedRules(req.account, req.method, req.path, req.body); }
    catch (e) {
      if (e.retryAfter) res.setHeader('Retry-After', e.retryAfter);
      return res.status(e.status || 500).json({ error: e.message, ...(e.upgrade ? { upgrade: e.upgrade, needs: e.needs, ...(e.adds ? { adds: e.adds } : {}) } : {}), ...(e.feature ? { feature: e.feature } : {}) });
    }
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
    // a call that does not answer in time gets a plain message; whatever the route sends afterwards has nowhere to go
    const timer = setTimeout(() => {
      if (res.headersSent) return;
      res.status(504).json({ error: 'That took too long, so TubeDesk stopped waiting. It may still finish in the background: look again in a minute before trying a second time.' });
      for (const m of ['json', 'send', 'end', 'status', 'setHeader', 'sendStatus', 'type', 'set']) res[m] = () => res;
    }, API_TIMEOUT_MS());
    res.on('close', () => clearTimeout(timer));
    // who is making any change this request leads to, for the Recent changes screen
    const actor = req.role === 'owner' ? 'you' : `teammate:${req.user.email || req.user.name || 'member'}`;
    // no answer to a customer carries a path on the server: such fields are dropped on the way out
    const sendJson = res.json.bind(res);
    res.json = body => sendJson(body && typeof body === 'object' && JSON.stringify(body).includes(ACCOUNTS_DIR) ? stripPaths(body) : body);
    withAccount(req.account.id, () => withActor(actor, () => hostedApi(req, res, next)));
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
  const shell = shellRoutes(PAGES); // the installable web app: service worker and the version mark on pages
  app.get('/sw.js', shell.serviceWorker);
  app.use(express.static(PAGES, { index: false, extensions: ['html'] }));
  app.get('/', shell.mark, (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.sendFile(path.join(PAGES, req.account ? 'app.html' : 'signin.html')); });
  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, _next) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error('[cloud]', req.method, req.path, err);
    if (res.headersSent) return;
    const plain = err.type === 'entity.too.large' ? 'That request is larger than TubeDesk accepts.' : err.type === 'entity.parse.failed' ? 'That request could not be read.' : null;
    res.status(status).json({ error: plain || (status >= 500 ? 'Something went wrong on our side.' : err.message) });
  });
  return app;
}
