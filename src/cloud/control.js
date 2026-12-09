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
  plan_status TEXT NOT NULL DEFAULT 'active',   -- active | trialing | past_due | canceled (as Stripe reports it)
  plan_interval TEXT,                           -- month | year
  plan_quantity INTEGER NOT NULL DEFAULT 1,     -- Managed: number of channels paid for
  plan_renews_at INTEGER,                       -- end of the paid period (ms)
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  grace_until INTEGER,                          -- after a failed payment, the paid plan works until this time (ms)
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT,
  billing_event_at INTEGER NOT NULL DEFAULT 0,  -- time of the newest Stripe event applied, so late events cannot undo newer ones
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,          -- sha256 of the cookie value; the value itself is never stored
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,       -- the account this session is working in
  user_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,  -- the person's own account (who they are)
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
-- Team seats: people an account owner has invited to work in the account. A person joins by signing in with Google
-- using the invited email address.
CREATE TABLE IF NOT EXISTS account_members (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email TEXT NOT NULL,                          -- lower case
  member_account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE, -- set once they have signed in
  invited_at TEXT NOT NULL,
  joined_at TEXT,
  PRIMARY KEY (account_id, email)
);
CREATE INDEX IF NOT EXISTS idx_members_member ON account_members(member_account_id);
CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TEXT NOT NULL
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
  granted_by TEXT,                      -- the person who approved (their own account id)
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
  granted_by TEXT,                      -- the person who approved; removing them from a team ends the connection
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_grants_account ON oauth_grants(account_id);
CREATE INDEX IF NOT EXISTS idx_grants_prev ON oauth_grants(prev_refresh_hash);
-- YouTube API units used by all accounts together, per Pacific day (Google's quota is per project, not per customer).
CREATE TABLE IF NOT EXISTS usage (
  account_id TEXT NOT NULL,
  period TEXT NOT NULL,           -- YYYY-MM (UTC)
  key TEXT NOT NULL,              -- shorts | ai | thumbnails
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, period, key)
);
CREATE TABLE IF NOT EXISTS quota_ledger (
  day TEXT PRIMARY KEY,
  units INTEGER NOT NULL DEFAULT 0,
  exhausted INTEGER NOT NULL DEFAULT 0
);
-- Units the platform itself spends (the shared research index, the free public channel check), per Pacific day and
-- purpose. These are also counted in quota_ledger, and never in any account's own ledger.
CREATE TABLE IF NOT EXISTS platform_budget (
  day TEXT NOT NULL, bucket TEXT NOT NULL, units INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, bucket)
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
export function accountBySub(sub) { return sub ? control.prepare('SELECT * FROM accounts WHERE google_sub = ?').get(String(sub)) || null : null; }
export function getAccount(id) { return control.prepare('SELECT * FROM accounts WHERE id = ?').get(id) || null; }
export function listAccounts() { return control.prepare('SELECT * FROM accounts ORDER BY created_at').all(); }
export function publicAccount(a) { return a && { id: a.id, email: a.email, name: a.name, picture: a.picture, plan: a.plan, createdAt: a.created_at }; }

export function createSession(accountId, userAgent = '') {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  control.prepare('INSERT INTO sessions (token_hash, account_id, user_account_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha(token), accountId, accountId, now(), expires, String(userAgent).slice(0, 200));
  return { token, expires };
}
/**
 * Who a session cookie belongs to: { user, account, role } or null. `user` is the person's own account; `account` is
 * the one they are working in (their own, or a team's while they are still a member of it).
 */
export function sessionInfo(token) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const s = control.prepare('SELECT account_id, user_account_id, expires_at FROM sessions WHERE token_hash = ?').get(sha(token));
  if (!s) return null;
  if (Date.parse(s.expires_at) < Date.now()) { control.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)); return null; }
  const user = getAccount(s.user_account_id);
  if (!user) return null;
  if (s.account_id === s.user_account_id) return { user, account: user, role: 'owner' };
  const account = getAccount(s.account_id);
  if (account && isMember(account.id, user.id)) return { user, account, role: 'member' };
  // removed from the team (or the team is gone): fall back to their own account at once
  control.prepare('UPDATE sessions SET account_id = user_account_id WHERE token_hash = ?').run(sha(token));
  return { user, account: user, role: 'owner' };
}
export function sessionAccount(token) { return sessionInfo(token)?.account || null; }
/** Point a session at one of the accounts the person may work in. */
export function switchSession(token, userId, accountId) {
  if (accountId !== userId && !isMember(accountId, userId)) return false;
  return control.prepare('UPDATE sessions SET account_id = ? WHERE token_hash = ? AND user_account_id = ?').run(accountId, sha(token), userId).changes > 0;
}

// ---------- team seats ----------
const normEmail = e => String(e || '').trim().toLowerCase();
export function isMember(accountId, memberAccountId) {
  return !!control.prepare('SELECT 1 FROM account_members WHERE account_id = ? AND member_account_id = ?').get(accountId, memberAccountId);
}
export function listMembers(accountId) {
  return control.prepare('SELECT email, member_account_id, invited_at, joined_at FROM account_members WHERE account_id = ? ORDER BY invited_at').all(accountId)
    .map(m => ({ email: m.email, joined: !!m.joined_at, invitedAt: m.invited_at, joinedAt: m.joined_at }));
}
export function inviteMember(accountId, email) {
  const e = normEmail(e2s(email));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || e.length > 200) throw Object.assign(new Error('That is not a valid email address.'), { status: 400 });
  control.prepare('INSERT OR IGNORE INTO account_members (account_id, email, invited_at) VALUES (?, ?, ?)').run(accountId, e, now());
  return e;
}
function e2s(v) { return typeof v === 'string' ? v : ''; }
/** Remove a seat. Their sessions leave the account at once and any AI app they connected to it is cut off. */
export function removeMember(accountId, email) {
  const e = normEmail(email);
  const m = control.prepare('SELECT member_account_id FROM account_members WHERE account_id = ? AND email = ?').get(accountId, e);
  if (!m) return 0;
  control.prepare('DELETE FROM account_members WHERE account_id = ? AND email = ?').run(accountId, e);
  if (m.member_account_id) {
    control.prepare('UPDATE sessions SET account_id = user_account_id WHERE account_id = ? AND user_account_id = ?').run(accountId, m.member_account_id);
    control.prepare('UPDATE oauth_grants SET revoked_at = COALESCE(revoked_at, ?) WHERE account_id = ? AND granted_by = ?').run(now(), accountId, m.member_account_id);
  }
  return 1;
}
/** After sign-in: accept any invitations sent to this (Google-verified) email address. */
export function acceptInvites(userAccountId, email) {
  const e = normEmail(email);
  if (!e) return 0;
  return control.prepare('UPDATE account_members SET member_account_id = ?, joined_at = COALESCE(joined_at, ?) WHERE email = ? AND account_id != ? AND (member_account_id IS NULL OR member_account_id = ?)')
    .run(userAccountId, now(), e, userAccountId, userAccountId).changes;
}
/** The accounts a person may work in: their own first, then teams. */
export function workspaces(userAccountId) {
  const own = getAccount(userAccountId);
  const teams = control.prepare('SELECT a.* FROM account_members m JOIN accounts a ON a.id = m.account_id WHERE m.member_account_id = ? ORDER BY m.joined_at').all(userAccountId);
  return [{ id: own.id, name: own.name || own.email, role: 'owner' }, ...teams.map(t => ({ id: t.id, name: t.name || t.email, role: 'member' }))];
}

// ---------- billing state ----------
export function accountByCustomer(customerId) { return customerId ? control.prepare('SELECT * FROM accounts WHERE stripe_customer_id = ?').get(String(customerId)) || null : null; }
export function setCustomer(accountId, customerId) { control.prepare('UPDATE accounts SET stripe_customer_id = ? WHERE id = ? AND (stripe_customer_id IS NULL OR stripe_customer_id = ?)').run(customerId, accountId, customerId); }
/** Apply billing fields from a Stripe event, unless a newer event was already applied. Returns true when applied. */
export function applyBilling(accountId, eventAt, fields) {
  const a = getAccount(accountId);
  if (!a || eventAt < a.billing_event_at) return false;
  const allowed = ['plan', 'plan_status', 'plan_interval', 'plan_quantity', 'plan_renews_at', 'cancel_at_period_end', 'grace_until', 'stripe_subscription_id'];
  const keys = Object.keys(fields).filter(k => allowed.includes(k));
  if (!keys.length) return false;
  control.prepare(`UPDATE accounts SET ${keys.map(k => `${k} = ?`).join(', ')}, billing_event_at = ? WHERE id = ?`).run(...keys.map(k => fields[k]), eventAt, accountId);
  return true;
}
/** Record a Stripe event id. False when it was already handled (Stripe retries and can deliver twice). */
export function firstTimeSeeing(eventId, type) {
  return control.prepare('INSERT OR IGNORE INTO stripe_events (id, type, received_at) VALUES (?, ?, ?)').run(String(eventId), String(type), now()).changes === 1;
}
export function forgetEvent(eventId) { control.prepare('DELETE FROM stripe_events WHERE id = ?').run(String(eventId)); }

export function destroySession(token) { if (token) control.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)); }
export function pruneSessions() { return control.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now()).changes; }

/** The account a YouTube channel is connected to, or null. A channel belongs to one account at a time. */
export function channelOwner(channelId) {
  return control.prepare('SELECT account_id FROM account_channels WHERE channel_id = ? ORDER BY connected_at LIMIT 1').get(String(channelId))?.account_id || null;
}
/**
 * Connect a channel to an account. Returns 'linked' (new), 'already' (it was this account's) or 'taken' (another
 * account has it: nothing is written). Checked and written in one statement, so two sign-ins cannot both win.
 */
export function linkChannel(accountId, channelId) {
  const added = control.prepare(`INSERT INTO account_channels (account_id, channel_id, connected_at)
    SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM account_channels WHERE channel_id = ?)`).run(accountId, channelId, now(), channelId).changes;
  if (added) return 'linked';
  return channelOwner(channelId) === accountId ? 'already' : 'taken';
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
  control.prepare('DELETE FROM usage WHERE account_id = ?').run(accountId);
  try { control.prepare('DELETE FROM rate_counters WHERE account_id = ?').run(accountId); } catch { /* limits.js not loaded in this process */ }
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
export function createCode({ clientId, accountId, redirectUri, challenge, grantedBy = null }) {
  const code = rand(32);
  control.prepare('INSERT INTO oauth_codes (code_hash, client_id, account_id, redirect_uri, challenge, expires_at, granted_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sha(code), clientId, accountId, redirectUri, challenge, Date.now() + CODE_TTL, grantedBy || accountId);
  return code;
}
function issue(clientId, accountId, { id = 'g_' + rand(12), prevRefreshHash = null, grantedBy = null } = {}) {
  const access = 'tda_' + rand(32), refresh = 'tdr_' + rand(32);
  const t = Date.now();
  control.prepare(`INSERT INTO oauth_grants (id, client_id, account_id, access_hash, access_expires, refresh_hash, refresh_expires, prev_refresh_hash, created_at, granted_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET access_hash = excluded.access_hash, access_expires = excluded.access_expires, refresh_hash = excluded.refresh_hash, refresh_expires = excluded.refresh_expires, prev_refresh_hash = excluded.prev_refresh_hash`)
    .run(id, clientId, accountId, sha(access), t + ACCESS_TTL, sha(refresh), t + REFRESH_TTL, prevRefreshHash, now(), grantedBy || accountId);
  return { grantId: id, accountId, clientId, access_token: access, refresh_token: refresh, expires_in: ACCESS_TTL / 1000 };
}
/** Exchange an authorization code once. Returns tokens, or { error }. */
export const exchangeAuthCode = control.transaction(({ code, clientId, redirectUri, verifier }) => {
  const row = control.prepare('SELECT * FROM oauth_codes WHERE code_hash = ?').get(sha(code || ''));
  if (!row) return { error: 'invalid_grant' };
  if (row.used_grant) { revokeGrant(row.used_grant); return { error: 'invalid_grant' }; } // replayed code: whoever holds the tokens is cut off
  if (row.expires_at < Date.now() || row.client_id !== clientId || row.redirect_uri !== redirectUri) return { error: 'invalid_grant' };
  const s256 = crypto.createHash('sha256').update(String(verifier || '')).digest('base64url');
  if (!verifier || s256 !== row.challenge) return { error: 'invalid_grant' };
  const tokens = issue(row.client_id, row.account_id, { grantedBy: row.granted_by });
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
  if (g.granted_by && g.granted_by !== g.account_id && !isMember(g.account_id, g.granted_by)) return null; // approved by someone no longer on the team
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

export function budgetUsed(day, bucket) { return control.prepare('SELECT units FROM platform_budget WHERE day = ? AND bucket = ?').get(day, bucket)?.units || 0; }
export function budgetAdd(day, bucket, units) {
  control.prepare('INSERT INTO platform_budget (day, bucket, units) VALUES (?, ?, ?) ON CONFLICT(day, bucket) DO UPDATE SET units = units + excluded.units').run(day, bucket, Math.max(0, Math.round(units)));
}

// What an account has used this calendar month of the things a plan limits by count (Shorts cut, AI calls).
export const usagePeriod = (now = Date.now()) => new Date(now).toISOString().slice(0, 7);
export function usageGet(accountId, key, period = usagePeriod()) {
  return control.prepare('SELECT n FROM usage WHERE account_id = ? AND period = ? AND key = ?').get(accountId, period, key)?.n || 0;
}
export function usageAdd(accountId, key, n = 1, period = usagePeriod()) {
  control.prepare('INSERT INTO usage (account_id, period, key, n) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, period, key) DO UPDATE SET n = n + excluded.n').run(accountId, period, key, Math.max(0, Math.round(n)));
  return usageGet(accountId, key, period);
}

export function recordRun(job, fn) {
  const id = control.prepare('INSERT INTO platform_runs (job, started_at) VALUES (?, ?)').run(job, now()).lastInsertRowid;
  return r => control.prepare('UPDATE platform_runs SET finished_at = ?, accounts = ?, failed = ?, note = ? WHERE id = ?')
    .run(now(), r?.accounts ?? null, r?.failed ?? null, String(r?.note || '').slice(0, 500), id);
}
export function closeControl() { try { control.pragma('wal_checkpoint(TRUNCATE)'); control.close(); } catch { /* */ } }
