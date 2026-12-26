// Is the service well, and what is it doing: the checks behind GET /healthz and the numbers on the owner's status
// screen. /healthz says only which checks fail, by name: no paths, no settings, no messages from the system.
import { funnel } from './events.js';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ACCOUNTS_DIR, getSetting, setSetting, db as accountDb } from '../db.js';
import * as control from './control.js';
import { effectivePlan, PLANS } from './plans.js';
import { platformQuota } from './quota.js';
import { adminEmails, backupsOff } from './config.js';
import { listLocalBackups, s3Config } from './backup.js';
import { emailSummary } from './email.js';

const db = control.control;
db.exec('CREATE TABLE IF NOT EXISTS ops_heartbeat (id INTEGER PRIMARY KEY CHECK (id = 1), at TEXT NOT NULL)');

const BOOTED = Number(process.env.TUBEDESK_TEST_BOOTED_AT) || Date.now();
const MAX_SILENCE_MS = 26 * 3600_000;
export const minFreeDisk = () => { const v = Number(process.env.TUBEDESK_MIN_FREE_DISK); return v > 0 && v < 1 ? v : 0.15; };
const onPath = name => (process.env.PATH || '').split(':').some(d => d && fs.existsSync(path.join(d, name)));
const sqlTime = s => { const t = String(s || '').replace(' ', 'T'); return Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(t) ? t : t + 'Z') || 0; };

export function diskSpace() {
  const s = fs.statfsSync(DATA_DIR);
  // the way `df` counts: free share = what can still be written / (what is used + what can still be written)
  const used = Math.max(0, (s.blocks - s.bfree) * s.bsize), free = s.bavail * s.bsize;
  return { totalBytes: used + free, freeBytes: free, usedBytes: used, freeShare: used + free ? free / (used + free) : 1 };
}

const CHECKS = {
  // the control database takes a write
  control_db: () => { db.prepare('INSERT INTO ops_heartbeat (id, at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at').run(new Date().toISOString()); return true; },
  // more than 15% of the data disk is free
  disk_space: () => diskSpace().freeShare >= minFreeDisk(),
  // the video tools are installed, when this server is set up to cut Shorts (TUBEDESK_MEDIA=1, as in the Docker image)
  ffmpeg: () => process.env.TUBEDESK_MEDIA !== '1' || (onPath('ffmpeg') && onPath('ffprobe')),
  // the speech-to-text program and its model are where the settings say
  whisper: () => { const bin = (process.env.TUBEDESK_WHISPER_PATH || '').trim(), model = (process.env.TUBEDESK_WHISPER_MODEL || '').trim(); return (!bin || fs.existsSync(bin)) && (!model || fs.existsSync(model)); },
  // scheduled work has run in the last 26 hours. A fresh install with no runs yet is healthy, and so is a server
  // that has only just come back up: it is given 26 hours to run its first job before this fails.
  scheduler: () => {
    const last = db.prepare('SELECT MAX(started_at) AS at FROM platform_runs').get()?.at;
    if (!last) return true;
    return Date.now() - Math.max(sqlTime(last), BOOTED) <= MAX_SILENCE_MS;
  },
};
let cached = null;
/** { ok, failing: [check names] }. Cached for a few seconds: /healthz is public and is asked often. */
export function health({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cached.at < 3000) return cached.value;
  const failing = [];
  for (const [name, check] of Object.entries(CHECKS)) { let ok = false; try { ok = !!check(); } catch { ok = false; } if (!ok) failing.push(name); }
  cached = { at: Date.now(), value: { ok: !failing.length, failing } };
  return cached.value;
}

// ---------- the owner ----------
export const isAdmin = user => { const e = String(user?.email || '').trim().toLowerCase(); return !!e && adminEmails().includes(e); };

// "Active" means the account was used, not only signed in to: stamped at most once an hour per account.
const seenAt = new Map();
export function seen(accountId) {
  const t = Date.now();
  if (t - (seenAt.get(accountId) || 0) < 3600_000) return;
  seenAt.set(accountId, t);
  if (seenAt.size > 50_000) seenAt.clear();
  try { db.prepare('UPDATE accounts SET last_seen_at = ? WHERE id = ?').run(new Date(t).toISOString(), accountId); } catch { /* a busy database must never fail a request */ }
}

function folderBytes(dir, depth = 0) {
  let n = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (depth < 6) n += folderBytes(p, depth + 1); } else if (e.isFile()) n += fs.statSync(p).size; } } catch { /* gone meanwhile */ }
  return n;
}
let sizes = null;
function dataSizes() {
  if (sizes && Date.now() - sizes.at < 60_000) return sizes.value;
  const value = { accountsBytes: folderBytes(ACCOUNTS_DIR) }; // walks every account folder: worked out at most once a minute
  sizes = { at: Date.now(), value };
  return value;
}

/** Counts for the owner's status screen. No customer names, emails or channel data. */
export function adminStatus() {
  const accounts = control.listAccounts();
  const weekAgo = Date.now() - 7 * 86400_000;
  const paid = {};
  // an account is paid when its own stored plan is a paid one; the free-launch upgrade everyone gets does not count
  for (const a of accounts) { const p = effectivePlan(a); if (p.id !== 'free' && a.plan && a.plan !== 'free' && a.plan === p.id) paid[p.id] = (paid[p.id] || 0) + 1; }
  const q = platformQuota();
  const disk = diskSpace();
  const runs = db.prepare(`SELECT r.job, r.started_at, r.finished_at, r.accounts, r.failed FROM platform_runs r
    JOIN (SELECT job, MAX(id) AS id FROM platform_runs GROUP BY job) x ON x.id = r.id ORDER BY r.started_at DESC`).all()
    .map(r => ({ job: r.job, startedAt: r.started_at, finishedAt: r.finished_at, accounts: r.accounts, failed: r.failed, ok: !!r.finished_at && !r.failed }));
  const backups = listLocalBackups(DATA_DIR);
  const h = health({ fresh: true });
  return {
    asOf: new Date().toISOString(),
    health: h,
    accounts: { total: accounts.length, activeLast7Days: accounts.filter(a => sqlTime(a.last_seen_at) >= weekAgo).length, newLast7Days: accounts.filter(a => sqlTime(a.created_at) >= weekAgo).length },
    paid: { total: Object.values(paid).reduce((s, n) => s + n, 0), byPlan: Object.entries(paid).map(([plan, count]) => ({ plan, name: PLANS[plan]?.name || plan, count })) },
    youtube: { day: q.day, unitsUsed: q.units, unitsLimit: q.limit, exhausted: q.exhausted },
    disk: { ...disk, freePercent: Math.round(disk.freeShare * 1000) / 10, ...dataSizes(), backupsBytes: backups.reduce((n, b) => n + b.bytes, 0) },
    backups: { on: !backupsOff() && !!(process.env.TUBEDESK_BACKUP_KEY || '').trim(), offsite: !!s3Config(), kept: backups.length, lastAt: backups[0]?.at || null, lastBytes: backups[0]?.bytes || null },
    jobs: runs,
    funnel: funnel({}), // sign-up to first report to paid, last 30 days, from TubeDesk's own event counts
    email: emailSummary(), // counts only: set up or not, sent/failed since start, accounts per kind of email
  };
}

// ---------- "these numbers are from <date>" ----------
// When a refresh from YouTube fails, the stored data keeps answering. The failure is noted in the account's own
// settings and removed by the next refresh that works; while it is there, answers carry { stale: true, asOf }.
const KEY = 'refresh_failed';
const readNotes = () => { try { return JSON.parse(getSetting(KEY, '{}')) || {}; } catch { return {}; } };
/** Is this error YouTube being unavailable (down, unreachable, or today's allowance used up), not a bad request? */
export function isOutage(err) {
  if (!err) return false;
  if (err.name === 'YouTubeError') return err.status >= 500 || err.reason === 'quotaGuard' || ['quotaExceeded', 'dailyLimitExceeded'].includes(err.reason);
  return err.name === 'TimeoutError' || err.name === 'AbortError' || (err instanceof TypeError && /fetch failed/i.test(err.message)) || !!err.cause?.code;
}
const reasonOf = err => (err?.reason === 'quotaGuard' || /quota|limit/i.test(err?.reason || '') ? 'allowance' : 'youtube');
/** Note that a refresh of a channel failed (err) or worked (null). Call inside the account. */
export function noteRefresh(channelId, err) {
  const notes = readNotes();
  if (err) notes[channelId] = { at: new Date().toISOString(), reason: reasonOf(err) };
  else if (notes[channelId]) delete notes[channelId];
  else return;
  setSetting(KEY, JSON.stringify(notes));
}
/** { stale: true, asOf, reason } while the channel's newest refresh has failed, else null. Call inside the account. */
export function staleOf(channelId) {
  const note = channelId && readNotes()[channelId];
  if (!note) return null;
  // what the stored numbers are from: the last time this channel's videos were read from YouTube
  const row = accountDb.prepare('SELECT MAX(fetched_at) AS at FROM videos WHERE channel_id = ?').get(channelId);
  const ch = accountDb.prepare('SELECT last_synced, added_at FROM channels WHERE id = ?').get(channelId);
  const asOf = sqlTime(row?.at) || sqlTime(ch?.last_synced) || sqlTime(ch?.added_at);
  if (sqlTime(row?.at) > Date.parse(note.at)) return null; // refreshed since, by some other path
  return { stale: true, asOf: asOf ? new Date(asOf).toISOString() : null, reason: note.reason };
}
