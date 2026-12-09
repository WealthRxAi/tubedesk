// Product events, kept in TubeDesk's own control database: no outside tracker sees anything. An event is a name, a
// time and the account it happened in, plus at most a few counts. It never holds YouTube data, titles, emails or
// tokens: track() drops any prop that is not a small number, a true/false or a short code word.
// When an account is deleted its events keep only their name and date (the account id and props are removed).
import { control as cdb } from './control.js';

cdb.exec(`
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT,                -- NULL once the account is deleted
  name TEXT NOT NULL,
  at TEXT NOT NULL,
  props_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_name_at ON events(name, at);
CREATE INDEX IF NOT EXISTS idx_events_account ON events(account_id, name);
`);

/** The funnel, in order. `active` (at most one a day per account) only feeds the weekly active count. */
export const STEPS = ['signed_up', 'channel_connected', 'first_report_seen', 'fix_applied', 'shorts_cut', 'ai_app_connected', 'upgraded', 'cancelled', 'account_deleted'];
const NAMES = new Set([...STEPS, 'active']);
export const KEEP_MONTHS = 13;

const BAD_KEY = /title|email|mail|token|secret|name|text|desc|comment|url|handle|key/i;
/** Only counts, flags and short code words survive: nothing a person or a video could be recognised by. */
export function cleanProps(props) {
  const out = {};
  for (const [k, v] of Object.entries(props && typeof props === 'object' ? props : {})) {
    if (!/^[a-z][a-zA-Z0-9_]{0,23}$/.test(k) || BAD_KEY.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 100) / 100;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && /^[a-z][a-z0-9_]{0,23}$/.test(v)) out[k] = v;
    if (Object.keys(out).length >= 6) break;
  }
  return Object.keys(out).length ? out : null;
}

/** Record an event. Never throws: counting must not break what the customer is doing. */
export function track(accountId, name, props = null, { at = new Date().toISOString() } = {}) {
  try {
    if (!NAMES.has(name)) return false;
    const p = cleanProps(props);
    cdb.prepare('INSERT INTO events (account_id, name, at, props_json) VALUES (?, ?, ?, ?)').run(accountId || null, name, at, p ? JSON.stringify(p) : null);
    return true;
  } catch (e) { console.error('[events]', e.message); return false; }
}
export function hasEvent(accountId, name) {
  try { return !!cdb.prepare('SELECT 1 FROM events WHERE account_id = ? AND name = ? LIMIT 1').get(accountId, name); } catch { return false; }
}
/** Record an event the first time only (signed_up, first_report_seen). */
export function trackOnce(accountId, name, props = null) { return hasEvent(accountId, name) ? false : track(accountId, name, props); }

const seenToday = new Map(); // accountId -> day, so a busy account costs one lookup a day
/** Note that an account was used today (for weekly active accounts). */
export function touch(accountId, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (!accountId || seenToday.get(accountId) === day) return;
  if (seenToday.size > 50_000) seenToday.clear();
  seenToday.set(accountId, day);
  try {
    if (!cdb.prepare("SELECT 1 FROM events WHERE account_id = ? AND name = 'active' AND at >= ? LIMIT 1").get(accountId, day)) track(accountId, 'active', null, { at: new Date(now).toISOString() });
  } catch (e) { console.error('[events]', e.message); }
}

/** An account was deleted: its events keep only name and date, and the deletion itself is recorded with no account id. */
export function forgetAccount(accountId) {
  try {
    // one row per step it reached is kept (name and date only), so the funnel still counts it once per step
    cdb.prepare("DELETE FROM events WHERE account_id = ? AND (name = 'active' OR id NOT IN (SELECT MIN(id) FROM events WHERE account_id = ? GROUP BY name))").run(accountId, accountId);
    cdb.prepare('UPDATE events SET account_id = NULL, props_json = NULL WHERE account_id = ?').run(accountId);
    seenToday.delete(accountId);
    track(null, 'account_deleted');
  } catch (e) { console.error('[events]', e.message); }
}

/** Events older than 13 months are deleted (called by the daily retention job). */
export function pruneEvents(now = Date.now()) {
  const d = new Date(now); d.setUTCMonth(d.getUTCMonth() - KEEP_MONTHS);
  return cdb.prepare('DELETE FROM events WHERE at < ?').run(d.toISOString()).changes;
}

const weekStart = ms => { const d = new Date(ms); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d; }; // Monday, UTC
/**
 * For the owner's status page. Since a date (default 30 days ago):
 *   steps: [{ name, accounts, events }]  accounts = different accounts that reached the step (events of deleted
 *          accounts have no id, so each counts as one); events = how many times it happened
 *   weeklyActive: [{ week: 'YYYY-MM-DD' (Monday, UTC), accounts }]  accounts with any event that week
 *   activeLast7Days: accounts with any event in the last 7 days
 */
export function funnel({ since = null, now = Date.now() } = {}) {
  const from = new Date(since ? new Date(since).getTime() || now - 30 * 86400_000 : now - 30 * 86400_000).toISOString();
  const rows = cdb.prepare('SELECT name, COUNT(*) events, COUNT(DISTINCT account_id) known, SUM(account_id IS NULL) anon FROM events WHERE at >= ? GROUP BY name').all(from);
  const by = Object.fromEntries(rows.map(r => [r.name, r]));
  const steps = STEPS.map(name => ({ name, accounts: (by[name]?.known || 0) + (by[name]?.anon || 0), events: by[name]?.events || 0 }));
  const weeks = new Map();
  for (let w = weekStart(new Date(from).getTime()); w.getTime() <= now; w = new Date(w.getTime() + 7 * 86400_000)) weeks.set(w.toISOString().slice(0, 10), new Set());
  for (const r of cdb.prepare('SELECT DISTINCT account_id, substr(at, 1, 10) day FROM events WHERE at >= ? AND account_id IS NOT NULL').all(from)) {
    weeks.get(weekStart(Date.parse(r.day + 'T00:00:00Z')).toISOString().slice(0, 10))?.add(r.account_id);
  }
  const activeLast7Days = cdb.prepare('SELECT COUNT(DISTINCT account_id) n FROM events WHERE at >= ? AND account_id IS NOT NULL').get(new Date(now - 7 * 86400_000).toISOString()).n;
  return { since: from, steps, weeklyActive: [...weeks].map(([week, set]) => ({ week, accounts: set.size })), activeLast7Days };
}
