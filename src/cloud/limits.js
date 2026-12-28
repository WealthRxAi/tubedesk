// Abuse and cost guards that are counted per account: how many uploads an hour, Shorts jobs a day and AI-app tool
// calls a minute one account may start. Counts live in the control database, so a restart does not reset them.
// Also the per-feature kill switch: TUBEDESK_OFF=shorts,uploads,connector,signup,thumbnails,tests turns a feature
// off for everyone without a deploy. `ask` switches off the Ask TubeDesk chat.
import { control as cdb } from './control.js';

cdb.exec(`
CREATE TABLE IF NOT EXISTS rate_counters (
  account_id TEXT NOT NULL,
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,   -- ms
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, key)
);
`);

const num = (name, fallback) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : fallback; };
const HOUR = 3600_000;
/** key → [window in ms, how many, what to tell the customer] */
export const ACCOUNT_LIMITS = {
  uploads: () => [HOUR, num('TUBEDESK_UPLOADS_PER_HOUR', 12), n => `You have started ${n} uploads in the last hour, which is the most TubeDesk takes from one account. Try again later.`],
  shorts_jobs: () => [24 * HOUR, num('TUBEDESK_SHORTS_JOBS_PER_DAY', 20), n => `You have started ${n} Shorts jobs in the last day, which is the most TubeDesk runs for one account. Try again tomorrow.`],
  ask: () => [HOUR, num('TUBEDESK_ASK_PER_HOUR', 40), n => `You have asked TubeDesk ${n} questions in the last hour, which is the most it answers for one account. Try again later.`],
  tool_calls: () => [60_000, num('TUBEDESK_TOOL_CALLS_PER_MINUTE', num('TUBEDESK_MCP_PER_MINUTE', 120)), () => 'Your AI app is calling TubeDesk too fast. Wait a minute and try again.'],
};

export class RateError extends Error {
  constructor(message, retryAfter) { super(message); this.status = 429; this.retryAfter = retryAfter; }
}
/**
 * Count `cost` uses of a limited thing for an account. Throws RateError (429, with the seconds to wait) when the
 * account is over its limit for the window; uses that are refused are not counted.
 */
export const hit = cdb.transaction((accountId, key, cost = 1, now = Date.now()) => {
  const [windowMs, max, say] = ACCOUNT_LIMITS[key]();
  let row = cdb.prepare('SELECT window_start, n FROM rate_counters WHERE account_id = ? AND key = ?').get(accountId, key);
  if (!row || now - row.window_start >= windowMs) row = { window_start: now, n: 0 };
  if (row.n + cost > max) throw new RateError(say(max), Math.max(1, Math.ceil((row.window_start + windowMs - now) / 1000)));
  cdb.prepare('INSERT INTO rate_counters (account_id, key, window_start, n) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, key) DO UPDATE SET window_start = excluded.window_start, n = excluded.n').run(accountId, key, row.window_start, row.n + cost);
  return row.n + cost;
});
export function forgetLimits(accountId) { cdb.prepare('DELETE FROM rate_counters WHERE account_id = ?').run(accountId); }
export function pruneLimits(now = Date.now()) { return cdb.prepare('DELETE FROM rate_counters WHERE window_start < ?').run(now - 2 * 24 * HOUR).changes; }

// ---------- kill switch ----------
export const FEATURES = ['shorts', 'uploads', 'connector', 'signup', 'thumbnails', 'tests', 'ask'];
export const OFF_MESSAGE = 'This feature is switched off for maintenance.';
/** The features switched off right now (read from the environment each time, so a restart with a new value is all it takes). */
export const featuresOff = () => [...new Set(String(process.env.TUBEDESK_OFF || '').toLowerCase().split(',').map(s => s.trim()).filter(f => FEATURES.includes(f)))];
export const isOff = feature => featuresOff().includes(feature);
export class OffError extends Error { constructor(feature) { super(OFF_MESSAGE); this.status = 503; this.feature = feature; } }
export function assertOn(feature) { if (isOff(feature)) throw new OffError(feature); }

/** Which switchable feature a product API request belongs to, or null. Reading what already exists is never switched off. */
export function featureOf(method, pathname) {
  const p = String(pathname).replace(/\/+$/, '') || '/';
  if (method !== 'POST' && method !== 'PUT') return null; // reading and deleting what exists keep working
  if (/^\/shorts\//.test(p)) return 'shorts';
  if (p === '/uploads') return 'uploads';
  if (/^\/media\/thumbnails(\/|$)/.test(p) || /^\/packaging\/thumbnail\//.test(p)) return 'thumbnails';
  if (/^\/tests(\/|$)/.test(p) || p === '/packaging/ab-plan') return 'tests';
  return null;
}
