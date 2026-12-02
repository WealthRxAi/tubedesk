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

export function recordRun(job, fn) {
  const id = control.prepare('INSERT INTO platform_runs (job, started_at) VALUES (?, ?)').run(job, now()).lastInsertRowid;
  return r => control.prepare('UPDATE platform_runs SET finished_at = ?, accounts = ?, failed = ?, note = ? WHERE id = ?')
    .run(now(), r?.accounts ?? null, r?.failed ?? null, String(r?.note || '').slice(0, 500), id);
}
export function closeControl() { try { control.pragma('wal_checkpoint(TRUNCATE)'); control.close(); } catch { /* */ } }
