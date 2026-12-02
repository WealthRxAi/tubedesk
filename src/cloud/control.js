// The control database of the hosted service: who has an account and which browser sessions are signed in. It holds
// no YouTube data. Everything an account owns lives in that account's own database and folder (see db.js).
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, deleteAccountData, isAccountId } from '../db.js';

fs.mkdirSync(DATA_DIR, { recursive: true });
export const control = new Database(process.env.TUBEDESK_CONTROL_DB || path.join(DATA_DIR, 'control.sqlite'));
control.pragma('journal_mode = WAL');
control.pragma('foreign_keys = ON');
control.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,      -- Google's stable id for the person; the email can change
  email TEXT,
  name TEXT,
  picture TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,          -- sha256 of the cookie value; the value itself is never stored
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
CREATE TABLE IF NOT EXISTS account_channels (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  PRIMARY KEY (account_id, channel_id)
);
-- AI apps (ChatGPT, Claude…) that registered to connect, and what each account has allowed. Codes and tokens are
-- stored only as hashes: a copy of this database does not let anyone act as a customer.
CREATE TABLE IF NOT EXISTS oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,          -- JSON array, matched exactly
  created_at TEXT NOT NULL,
  created_ip TEXT
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,              -- PKCE S256
  expires_at INTEGER NOT NULL,
  used_grant TEXT                       -- set when exchanged; a second use revokes that grant
);
CREATE TABLE IF NOT EXISTS oauth_grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  access_hash TEXT NOT NULL UNIQUE,
  access_expires INTEGER NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  refresh_expires INTEGER NOT NULL,
  prev_refresh_hash TEXT,               -- the refresh token this one replaced: seeing it again means it leaked
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_grants_account ON oauth_grants(account_id);
CREATE INDEX IF NOT EXISTS idx_grants_prev ON oauth_grants(prev_refresh_hash);
-- YouTube API units used by all accounts together, per Pacific day (Google's quota is per project, not per customer).
CREATE TABLE IF NOT EXISTS quota_ledger (
  day TEXT PRIMARY KEY,
  units INTEGER NOT NULL DEFAULT 0,
  exhausted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS platform_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, accounts INTEGER, failed INTEGER, note TEXT
);
`);

const now = () => new Date().toISOString();
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
export const SESSION_DAYS = 30;

export function newAccountId() { return 'a' + crypto.randomBytes(12).toString('hex'); }

/** The account for a Google identity, created on first sign-in. Returns { account, created }. */
export function findOrCreateAccount({ sub, email, name, picture }) {
  if (!sub) throw new Error('Google did not return an account id.');
  const existing = control.prepare('SELECT * FROM accounts WHERE google_sub = ?').get(String(sub));
  if (existing) {
    control.prepare('UPDATE accounts SET email = ?, name = ?, picture = ?, last_seen_at = ? WHERE id = ?')
      .run(email || existing.email, name || existing.name, picture || existing.picture, now(), existing.id);
    return { account: getAccount(existing.id), created: false };
  }
  const id = newAccountId();
  control.prepare('INSERT INTO accounts (id, google_sub, email, name, picture, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(sub), email || null, name || null, picture || null, now(), now());
  return { account: getAccount(id), created: true };
}
export function getAccount(id) { return control.prepare('SELECT * FROM accounts WHERE id = ?').get(id) || null; }
export function listAccounts() { return control.prepare('SELECT * FROM accounts ORDER BY created_at').all(); }
export function publicAccount(a) { return a && { id: a.id, email: a.email, name: a.name, picture: a.picture, plan: a.plan, createdAt: a.created_at }; }

export function createSession(accountId, userAgent = '') {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  control.prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(sha(token), accountId, now(), expires, String(userAgent).slice(0, 200));
  return { token, expires };
}
/** The account a session cookie belongs to, or null (unknown, expired, or the account is gone). */
export function sessionAccount(token) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const s = control.prepare('SELECT account_id, expires_at FROM sessions WHERE token_hash = ?').get(sha(token));
  if (!s) return null;
  if (Date.parse(s.expires_at) < Date.now()) { control.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)); return null; }
  return getAccount(s.account_id);
}
export function destroySession(token) { if (token) control.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)); }
export function pruneSessions() { return control.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now()).changes; }

export function linkChannel(accountId, channelId) {
  control.prepare('INSERT OR IGNORE INTO account_channels (account_id, channel_id, connected_at) VALUES (?, ?, ?)').run(accountId, channelId, now());
}
export function unlinkChannel(accountId, channelId) {
  control.prepare('DELETE FROM account_channels WHERE account_id = ? AND channel_id = ?').run(accountId, channelId);
}
export function accountChannels(accountId) {
  return control.prepare('SELECT channel_id FROM account_channels WHERE account_id = ? ORDER BY connected_at').all(accountId).map(r => r.channel_id);
}

/** Delete an account for good: its sessions, its record, and its whole database and folder. */
export function deleteAccount(accountId) {
  if (!isAccountId(accountId)) throw new Error('Invalid account id.');
  control.prepare('DELETE FROM accounts WHERE id = ?').run(accountId); // sessions and channel links go with it
  deleteAccountData(accountId);
}

// ---------- AI app connections (OAuth 2.1 with PKCE) ----------
export const ACCESS_TTL = 3600_000, REFRESH_TTL = 60 * 86400_000, CODE_TTL = 5 * 60_000;
const rand = n => crypto.randomBytes(n).toString('base64url');

export function registerClient({ name, redirectUris, ip }) {
  const id = 'c_' + rand(16);
  control.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, created_at, created_ip) VALUES (?, ?, ?, ?, ?)').run(id, name, JSON.stringify(redirectUris), now(), ip || null);
  return getClient(id);
}
export function getClient(id) {
  const c = id ? control.prepare('SELECT * FROM oauth_clients WHERE id = ?').get(String(id)) : null;
  return c ? { id: c.id, name: c.name, redirectUris: JSON.parse(c.redirect_uris), createdAt: c.created_at } : null;
}
export function createCode({ clientId, accountId, redirectUri, challenge }) {
  const code = rand(32);
  control.prepare('INSERT INTO oauth_codes (code_hash, client_id, account_id, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha(code), clientId, accountId, redirectUri, challenge, Date.now() + CODE_TTL);
  return code;
}
function issue(clientId, accountId, { id = 'g_' + rand(12), prevRefreshHash = null } = {}) {
  const access = 'tda_' + rand(32), refresh = 'tdr_' + rand(32);
  const t = Date.now();
  control.prepare(`INSERT INTO oauth_grants (id, client_id, account_id, access_hash, access_expires, refresh_hash, refresh_expires, prev_refresh_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET access_hash = excluded.access_hash, access_expires = excluded.access_expires, refresh_hash = excluded.refresh_hash, refresh_expires = excluded.refresh_expires, prev_refresh_hash = excluded.prev_refresh_hash`)
    .run(id, clientId, accountId, sha(access), t + ACCESS_TTL, sha(refresh), t + REFRESH_TTL, prevRefreshHash, now());
  return { grantId: id, access_token: access, refresh_token: refresh, expires_in: ACCESS_TTL / 1000 };
}
/** Exchange an authorization code once. Returns tokens, or { error }. */
export const exchangeAuthCode = control.transaction(({ code, clientId, redirectUri, verifier }) => {
  const row = control.prepare('SELECT * FROM oauth_codes WHERE code_hash = ?').get(sha(code || ''));
  if (!row) return { error: 'invalid_grant' };
  if (row.used_grant) { revokeGrant(row.used_grant); return { error: 'invalid_grant' }; } // replayed code: whoever holds the tokens is cut off
  if (row.expires_at < Date.now() || row.client_id !== clientId || row.redirect_uri !== redirectUri) return { error: 'invalid_grant' };
  const s256 = crypto.createHash('sha256').update(String(verifier || '')).digest('base64url');
  if (!verifier || s256 !== row.challenge) return { error: 'invalid_grant' };
  const tokens = issue(row.client_id, row.account_id);
  control.prepare('UPDATE oauth_codes SET used_grant = ? WHERE code_hash = ?').run(tokens.grantId, row.code_hash);
  return tokens;
});
/** Trade a refresh token for a new pair. The old one stops working; using it again revokes the connection. */
export const refreshGrant = control.transaction(({ refreshToken, clientId }) => {
  const h = sha(refreshToken || '');
  const g = control.prepare('SELECT * FROM oauth_grants WHERE refresh_hash = ?').get(h);
  if (!g) {
    const stale = control.prepare('SELECT id FROM oauth_grants WHERE prev_refresh_hash = ?').get(h);
    if (stale) revokeGrant(stale.id);
    return { error: 'invalid_grant' };
  }
  if (g.revoked_at || g.refresh_expires < Date.now() || g.client_id !== clientId) return { error: 'invalid_grant' };
  return issue(g.client_id, g.account_id, { id: g.id, prevRefreshHash: h });
});
/** The account and connection an access token belongs to, or null. */
export function tokenAccount(accessToken) {
  if (!accessToken || typeof accessToken !== 'string' || accessToken.length > 200) return null;
  const g = control.prepare('SELECT * FROM oauth_grants WHERE access_hash = ?').get(sha(accessToken));
  if (!g || g.revoked_at || g.access_expires < Date.now()) return null;
  const account = getAccount(g.account_id);
  if (!account) return null;
  control.prepare('UPDATE oauth_grants SET last_used_at = ? WHERE id = ?').run(now(), g.id);
  return { account, grantId: g.id, clientId: g.client_id };
}
export function revokeGrant(id) { return control.prepare('UPDATE oauth_grants SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?').run(now(), id).changes; }
export function revokeToken(token) {
  const h = sha(token || '');
  const g = control.prepare('SELECT id FROM oauth_grants WHERE access_hash = ? OR refresh_hash = ?').get(h, h);
  return g ? revokeGrant(g.id) : 0;
}
export function listGrants(accountId) {
  return control.prepare(`SELECT g.id, g.created_at, g.last_used_at, c.name FROM oauth_grants g LEFT JOIN oauth_clients c ON c.id = g.client_id
    WHERE g.account_id = ? AND g.revoked_at IS NULL AND g.refresh_expires > ? ORDER BY g.created_at DESC`).all(accountId, Date.now())
    .map(r => ({ id: r.id, app: r.name || 'AI app', connectedAt: r.created_at, lastUsedAt: r.last_used_at }));
}
export function revokeAccountGrant(accountId, grantId) {
  return control.prepare('UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL').run(now(), grantId, accountId).changes;
}
export function pruneOauth() {
  const t = Date.now();
  control.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').run(t - 86400_000);
  control.prepare('DELETE FROM oauth_grants WHERE refresh_expires < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)').run(t, new Date(t - 30 * 86400_000).toISOString());
  // registrations nobody ever completed a connection with
  control.prepare("DELETE FROM oauth_clients WHERE created_at < ? AND id NOT IN (SELECT client_id FROM oauth_grants) AND id NOT IN (SELECT client_id FROM oauth_codes)").run(new Date(t - 7 * 86400_000).toISOString());
}

// ---------- platform-wide YouTube quota ----------
export function quotaUsed(day) { return control.prepare('SELECT units, exhausted FROM quota_ledger WHERE day = ?').get(day) || { units: 0, exhausted: 0 }; }
export function quotaAdd(day, units) {
  control.prepare('INSERT INTO quota_ledger (day, units) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET units = units + excluded.units').run(day, Math.max(0, Math.round(units)));
}
export function quotaMarkExhausted(day) {
  control.prepare('INSERT INTO quota_ledger (day, units, exhausted) VALUES (?, 0, 1) ON CONFLICT(day) DO UPDATE SET exhausted = 1').run(day);
}

export function recordRun(job, fn) {
  const id = control.prepare('INSERT INTO platform_runs (job, started_at) VALUES (?, ?)').run(job, now()).lastInsertRowid;
  return r => control.prepare('UPDATE platform_runs SET finished_at = ?, accounts = ?, failed = ?, note = ? WHERE id = ?')
    .run(now(), r?.accounts ?? null, r?.failed ?? null, String(r?.note || '').slice(0, 500), id);
}
export function closeControl() { try { control.pragma('wal_checkpoint(TRUNCATE)'); control.close(); } catch { /* */ } }
