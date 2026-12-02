// The hosted TubeDesk web server. Signs people in with Google, ties every request to the signed-in account, and lets
// that request reach only that account's database and folder. See policy.js for which API routes are answered.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSetting, runAs, withAccount, holdAccount, ACCOUNTS_DIR } from '../db.js';
import { assertKey, sign, verify } from '../lib/secretbox.js';
import { api } from '../routes/api.js';
import { exchangeCode, redirectUri, scopes, getTokens } from '../youtube/oauth.js';
import { connectGoogleChannels } from '../youtube/connect.js';
import { listChannels, getChannel } from '../services/channels.js';
import * as control from './control.js';
import { allowed, carriesPath } from './policy.js';
import { purgeChannel } from './retention.js';
import { connectorPublicRoutes, connectorAccountRoutes } from './connector.js';
import { installQuotaLedger } from './quota.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAGES = path.join(__dirname, 'pages');
const SESSION_COOKIE = 'td_session', STATE_COOKIE = 'td_oauth', NEXT_COOKIE = 'td_next';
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
  app.get('/healthz', (req, res) => res.json({ ok: true }));

  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: 'text/csv', limit: '10mb' }));

  // who is asking
  app.use((req, res, next) => {
    const token = cookies(req)[SESSION_COOKIE];
    req.sessionToken = token || null;
    req.account = token ? control.sessionAccount(token) : null;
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
    const { account, created } = control.findOrCreateAccount(who);
    let ids = [];
    try {
      ids = await runAs(account.id, () => connectGoogleChannels(tokens, who.email || null));
    } catch (e) {
      console.error('[signin] channel connect failed for', account.id, e.message);
    }
    for (const id of ids) control.linkChannel(account.id, id);
    const session = control.createSession(account.id, req.headers['user-agent']);
    setCookie(res, SESSION_COOKIE, session.token, { maxAge: control.SESSION_DAYS * 86400 });
    const [nextB64, nextMac] = String(cookies(req)[NEXT_COOKIE] || '').split('.');
    clearCookie(res, NEXT_COOKIE);
    if (nextB64) {
      const next = Buffer.from(nextB64, 'base64url').toString('utf8');
      if (next.startsWith('/oauth/authorize?') && verify('next:' + next, nextMac)) return res.redirect(next);
    }
    res.redirect(`/?welcome=${created ? 'new' : 'back'}${ids.length ? '' : '&channels=none'}`);
  }));

  app.post('/auth/signout', (req, res) => {
    control.destroySession(req.sessionToken);
    clearCookie(res, SESSION_COOKIE);
    res.json({ signedOut: true });
  });

  // ---------- the account ----------
  const requireAccount = (req, res, next) => (req.account ? next() : res.status(401).json({ error: 'Sign in to continue.', signIn: '/auth/google' }));
  const apiLimit = limiter({ windowMs: 60_000, max: Number(process.env.TUBEDESK_API_PER_MINUTE || 300), keyOf: req => req.account?.id || req.ip });

  app.use(connectorAccountRoutes({ requireAccount, listOwned: id => runAs(id, () => listChannels('owned')) }));

  app.get('/api/me', requireAccount, (req, res) => {
    const channels = runAs(req.account.id, () => listChannels('owned'));
    res.json({ account: control.publicAccount(req.account), channels: channels.map(c => ({ id: c.id, title: c.title, handle: c.handle, thumbnail: c.thumbnail, authorized: c.authorized, subscribers: c.subscriber_count })) });
  });

  // Delete everything: Google access is revoked, then the account's database, files, sessions and record are removed.
  app.delete('/api/account', requireAccount, w(async (req, res) => {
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
  app.post('/api/channels/:id/disconnect', requireAccount, apiLimit, dropChannel);
  app.delete('/api/channels/:id', requireAccount, apiLimit, dropChannel);

  // ---------- the product API, inside the account ----------
  app.use('/api', requireAccount, apiLimit, (req, res, next) => {
    if (!allowed(req.method, req.path)) return res.status(404).json({ error: 'Not available in hosted TubeDesk.' });
    const field = carriesPath(req.body);
    if (field) return res.status(400).json({ error: `"${field}" names a file on the server, which hosted TubeDesk does not accept.` });
    if (req.method === 'POST' && req.path.replace(/\/+$/, '') === '/channels') req.body = { ...req.body, kind: 'competitor' }; // owned channels come only from Google sign-in
    req.headers['x-tubedesk-origin'] = 'remote'; // also apply the rules TubeDesk already has for callers that are not on the owner's Mac
    const release = holdAccount(req.account.id);
    res.on('close', release);
    withAccount(req.account.id, () => api(req, res, next));
  });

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
  app.get('/', (req, res) => res.sendFile(path.join(PAGES, req.account ? 'home.html' : 'signin.html')));
  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, _next) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error('[cloud]', req.method, req.path, err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on our side.' : err.message });
  });
  return app;
}
