// The TubeDesk iPhone app's side of the server.
//
// Sign-in. Google refuses its sign-in page inside an app's web view, so the app opens it in the iPhone's own sign-in
// sheet (ASWebAuthenticationSession) at /auth/app/start, with a PKCE challenge. When Google sends the person back to
// /oauth/callback, the server does not set a cookie in that sheet: it sends the sheet to the app's own address with a
// one-time code (tubedesk://signin?code=…). The app trades the code and the secret only it holds (the PKCE verifier)
// at POST /auth/app/exchange for a session of its own, which it puts in its web view. Codes are stored only as
// hashes, live two minutes, and work once: a wrong verifier uses the code up too. No session token ever travels in
// an address.
//
// "Add another channel" from inside the app: the signed-in page asks for a ten-minute signed ticket
// (POST /auth/app/add-ticket), and the sign-in sheet carries it through Google and back. Nothing is connected in the
// sheet: the Google tokens wait, sealed, under a one-time code like the sign-in one, and the channel joins the account
// only when the app that started it sends that code, its PKCE verifier and its own session
// (POST /auth/app/add-complete). A ticket sent to someone else as a link therefore cannot pull their channel in.
//
// Notifications. The app registers its Apple push token for the account it is signed in to. Each token is tied to
// the session that registered it: signing out, or the session expiring, stops notices to that phone at once.
import crypto from 'node:crypto';
import { control } from './control.js';
import * as accounts from './control.js';
import { sign, verify, seal, open } from '../lib/secretbox.js';

control.exec(`
CREATE TABLE IF NOT EXISTS app_signin_codes (
  code_hash TEXT PRIMARY KEY,           -- sha256 of the code; the code itself is never stored
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,              -- PKCE S256 from the app
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS app_pending_adds (
  code_hash TEXT PRIMARY KEY,           -- sha256 of the one-time code
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,   -- the account the ticket was for
  user_id TEXT NOT NULL,                -- the person who asked for the ticket
  challenge TEXT NOT NULL,              -- PKCE S256 from the app
  tokens TEXT NOT NULL,                 -- the Google tokens of the sign-in, sealed (secretbox)
  email TEXT,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_devices (
  token TEXT PRIMARY KEY,               -- the Apple push token (hex)
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,   -- the account whose notices it gets
  user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,      -- the person signed in on that phone
  session_hash TEXT NOT NULL,           -- the session that registered it; notices stop when it ends
  environment TEXT NOT NULL DEFAULT 'production',                        -- production | sandbox (a build from Xcode)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_account ON push_devices(account_id);
CREATE TABLE IF NOT EXISTS push_sent (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                   -- weekly | fix_worked
  key TEXT NOT NULL,                    -- which one (weekly: "last"; a fix: channel and day)
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, kind, key)
);
`);

export const APP_SCHEME = 'tubedesk';
const CODE_TTL_MS = () => { const v = Number(process.env.TUBEDESK_APP_CODE_TTL_MS); return Number.isFinite(v) && v > 0 ? v : 120_000; };
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex'); // the same hash control.js keeps sessions under
const b64sha = v => crypto.createHash('sha256').update(String(v)).digest('base64url');
const PKCE = /^[A-Za-z0-9_-]{43}$/;           // a base64url SHA-256: what the app sends as its challenge
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;  // RFC 7636
const PUSH_TOKEN = /^[0-9a-f]{64,200}$/;

/** The app's own address for the end of a sign-in, e.g. tubedesk://signin?code=…, tubedesk://signin?signin=cancelled */
export const appReturn = params => `${APP_SCHEME}://signin?${new URLSearchParams(params)}`;

// ---------- the sign-in sheet's cookie: "this sign-in is for the app" ----------
export const APP_COOKIE = 'td_app';
/** What /auth/app/start puts in the sheet's cookie: the challenge, and for "add a channel" the account and person. */
export function appCookieValue({ challenge, add = null, user = null }) {
  const body = Buffer.from(JSON.stringify({ c: challenge, a: add, u: user })).toString('base64url');
  return `${body}.${sign('app:' + body)}`;
}
/** The app sign-in this sheet is part of, or null (a normal web sign-in, or a cookie that was changed). */
export function readAppCookie(value) {
  const [body, mac] = String(value || '').split('.');
  if (!body || !mac || !verify('app:' + body, mac)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return v && PKCE.test(v.c || '') ? { challenge: v.c, add: v.a || null, user: v.u || null } : null;
  } catch { return null; }
}

// ---------- "add a channel" tickets ----------
/** A ten-minute ticket that lets the next Google sign-in in the sheet add its channel to this account. */
export function addTicket(accountId, userId, { now = Date.now() } = {}) {
  const body = `${accountId}.${userId}.${now + 600_000}`;
  return `${body}.${sign('add-ticket:' + body)}`;
}
export function readAddTicket(ticket, { now = Date.now() } = {}) {
  const parts = String(ticket || '').split('.');
  if (parts.length !== 4) return null;
  const [accountId, userId, exp, mac] = parts;
  if (!verify(`add-ticket:${accountId}.${userId}.${exp}`, mac) || Number(exp) < now) return null;
  const account = accounts.getAccount(accountId);
  // the person must still be able to work in that account
  if (!account || !accounts.getAccount(userId) || (userId !== accountId && !accounts.isMember(accountId, userId))) return null;
  return { account, userId };
}

// ---------- one-time codes ----------
export function issueCode(accountId, challenge, { now = Date.now() } = {}) {
  const code = crypto.randomBytes(32).toString('base64url');
  control.prepare('DELETE FROM app_signin_codes WHERE expires_at < ?').run(now);
  control.prepare('INSERT INTO app_signin_codes (code_hash, account_id, challenge, expires_at) VALUES (?, ?, ?, ?)').run(sha(code), accountId, challenge, now + CODE_TTL_MS());
  return code;
}
/** The account a code and verifier sign in to, or null. Any attempt uses the code up, right or wrong. */
export function redeemCode(code, verifier, { now = Date.now() } = {}) {
  if (typeof code !== 'string' || code.length > 100 || typeof verifier !== 'string' || !VERIFIER.test(verifier)) return null;
  const row = control.prepare('UPDATE app_signin_codes SET used = 1 WHERE code_hash = ? AND used = 0 RETURNING account_id, challenge, expires_at').get(sha(code));
  if (!row || row.expires_at < now) return null;
  const a = Buffer.from(b64sha(verifier)), b = Buffer.from(row.challenge);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? row.account_id : null;
}

// ---------- "add a channel": waiting for the app ----------
const pkceMatches = (verifier, challenge) => {
  if (typeof verifier !== 'string' || !VERIFIER.test(verifier)) return false;
  const a = Buffer.from(b64sha(verifier)), b = Buffer.from(String(challenge));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const unseal = v => { try { return open(v); } catch { return null; } };
/** Google tokens of pending adds that ran out of time, removed; the caller revokes them. */
export function prunePendingAdds({ now = Date.now() } = {}) {
  return control.prepare('DELETE FROM app_pending_adds WHERE expires_at < ? RETURNING tokens').all(now).map(r => unseal(r.tokens)).filter(Boolean);
}
/** Keep a sign-in's Google tokens until the app proves itself. Returns the one-time code and any expired tokens to revoke. */
export function issuePendingAdd({ accountId, userId, challenge, tokens, email }, { now = Date.now() } = {}) {
  const stale = prunePendingAdds({ now });
  const code = crypto.randomBytes(32).toString('base64url');
  control.prepare('INSERT INTO app_pending_adds (code_hash, account_id, user_id, challenge, tokens, email, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sha(code), accountId, userId, challenge, seal(tokens), email || null, now + CODE_TTL_MS());
  return { code, stale };
}
/**
 * The pending add for a code and verifier: { ok: true, accountId, userId, tokens, email }, or { ok: false, tokens }
 * (tokens to revoke, when the code existed). Any attempt uses the code up, right or wrong.
 */
export function redeemPendingAdd(code, verifier, { now = Date.now() } = {}) {
  if (typeof code !== 'string' || code.length > 100) return { ok: false, tokens: null };
  const row = control.prepare('DELETE FROM app_pending_adds WHERE code_hash = ? RETURNING account_id, user_id, challenge, tokens, email, expires_at').get(sha(code));
  if (!row) return { ok: false, tokens: null };
  const tokens = unseal(row.tokens);
  if (row.expires_at < now || !pkceMatches(verifier, row.challenge)) return { ok: false, tokens };
  return { ok: true, accountId: row.account_id, userId: row.user_id, tokens, email: row.email };
}

// ---------- push devices ----------
export function registerDevice({ token, accountId, userId, sessionToken, environment }) {
  const t = String(token || '').toLowerCase();
  if (!PUSH_TOKEN.test(t)) return false;
  const env = environment === 'sandbox' ? 'sandbox' : 'production';
  const at = new Date().toISOString();
  control.prepare(`INSERT INTO push_devices (token, account_id, user_id, session_hash, environment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(token) DO UPDATE SET account_id = excluded.account_id, user_id = excluded.user_id, session_hash = excluded.session_hash, environment = excluded.environment, updated_at = excluded.updated_at`)
    .run(t, accountId, userId, sha(sessionToken), env, at, at);
  return true;
}
/** Removes a phone; only the person it belongs to can remove it. */
export function removeDevice(token, userId) {
  return control.prepare('DELETE FROM push_devices WHERE token = ? AND user_id = ?').run(String(token || '').toLowerCase(), userId).changes > 0;
}
/** Signing out on a phone: its notices stop, and its token is not kept. */
export function forgetSessionDevices(sessionToken) { if (sessionToken) control.prepare('DELETE FROM push_devices WHERE session_hash = ?').run(sha(sessionToken)); }
/** Tokens whose session has ended (expired, or removed by deleting the account's sessions) are not kept. */
export function pruneDevices() { return control.prepare('DELETE FROM push_devices WHERE session_hash NOT IN (SELECT token_hash FROM sessions)').run().changes; }
export function forgetDevice(token) { control.prepare('DELETE FROM push_devices WHERE token = ?').run(String(token || '').toLowerCase()); }
/** The phones that get an account's notices: only those whose session is still signed in. */
export function activeDevices(accountId, { now = Date.now() } = {}) {
  return control.prepare(`SELECT d.token, d.environment, d.user_id FROM push_devices d JOIN sessions s ON s.token_hash = d.session_hash
    WHERE d.account_id = ? AND s.expires_at > ? AND s.account_id = d.account_id`).all(accountId, new Date(now).toISOString());
}
export function accountsWithDevices({ now = Date.now() } = {}) {
  return control.prepare(`SELECT DISTINCT d.account_id AS id FROM push_devices d JOIN sessions s ON s.token_hash = d.session_hash
    WHERE s.expires_at > ? AND s.account_id = d.account_id`).all(new Date(now).toISOString()).map(r => r.id);
}
export const pushSentAt = (accountId, kind, key) => control.prepare('SELECT sent_at FROM push_sent WHERE account_id = ? AND kind = ? AND key = ?').get(accountId, kind, key)?.sent_at || null;
export function markPushSent(accountId, kind, key, at = Date.now()) {
  control.prepare('INSERT INTO push_sent (account_id, kind, key, sent_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, kind, key) DO UPDATE SET sent_at = excluded.sent_at').run(accountId, kind, key, at);
}
