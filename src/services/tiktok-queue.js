// TikTok cross-posting: every video TubeDesk publishes to YouTube or Instagram is queued for TikTok too.
//
// Two ways an item leaves the queue:
//  1. API: the brand has a TikTok account connected through TubeDesk's own TikTok app and TikTok has audited the
//     app (tt_audited = 1) -> TubeDesk posts it publicly itself (publishTikTok).
//  2. Browser: otherwise the item waits for the browser poster, a scheduled Claude task that uploads it through
//     TikTok Studio in the brand's signed-in Chrome and then marks it done here. Unaudited API posts can only be
//     private ("Only me"), so the browser route is what makes posts public until the audit passes.
//
// Settings: tt_crosspost (on/off), tt_crosspost_since (only publishes finished after this ISO time are queued),
// tt_browser_map ("brand=TikTokHandle@chromeDeviceId, ..."; brand = Instagram username or YouTube channel id/handle).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { db, getSetting, setSetting, registerSchema } from '../db.js';

registerSchema(`CREATE TABLE IF NOT EXISTS tiktok_queue (
  id TEXT PRIMARY KEY,
  source_job TEXT UNIQUE,            -- publish_jobs.id it came from (null for manual items)
  source_platform TEXT,              -- youtube | instagram | manual
  brand TEXT,                        -- Instagram username or YouTube channel id
  file TEXT NOT NULL,
  caption TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | posting | done | failed | skipped
  via TEXT,                          -- browser | api
  url TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  posted_at TEXT
)`);

const MAX_CAPTION = 2200;
const STATUSES = new Set(['pending', 'posting', 'done', 'failed', 'skipped']);

export const enabled = () => getSetting('tt_crosspost', '1') === '1';

/** "kreogrid.ai=KreoGridAi@888df425-..., UCxxx=Handle@device" -> { brand: { handle, deviceId } } */
export function browserMap() {
  const out = {};
  for (const part of String(getSetting('tt_browser_map', '') || '').split(',')) {
    const m = part.trim().match(/^([^=]+)=@?([^@\s]+)(?:@(\S+))?$/);
    if (m) out[m[1].trim().toLowerCase()] = { handle: m[2], deviceId: m[3] || null };
  }
  return out;
}
const target = brand => (brand ? browserMap()[String(brand).toLowerCase().replace(/^@/, '')] : null) || null;

function captionFor(job) {
  const p = job.params || {};
  if (job.platform === 'instagram') return String(p.caption || job.title || '').slice(0, MAX_CAPTION);
  const desc = String(p.description || '').split('\n').filter(l => l.trim() && !/^https?:\/\//.test(l.trim())).slice(0, 3).join('\n');
  const tags = (Array.isArray(p.tags) ? p.tags : []).slice(0, 5).map(t => '#' + String(t).replace(/[^\p{L}\p{N}_]/gu, '')).filter(t => t.length > 1).join(' ');
  return [job.title, desc, tags].filter(Boolean).join('\n').slice(0, MAX_CAPTION);
}

/** A finished publish job -> queue row, or null when it isn't a single video (carousels, images, stories). */
function fromJob(job) {
  const p = job.params || {};
  if (job.platform === 'instagram') {
    if (p.kind && p.kind !== 'reel' && p.kind !== 'video') return null;
    const files = Array.isArray(p.files) && p.files.length ? p.files : [job.file];
    if (files.length !== 1 || (Array.isArray(p.videoFlags) && p.videoFlags[0] === false)) return null;
    return { file: files[0], brand: p.accountName || p.account || null };
  }
  if (job.platform === 'youtube') return { file: job.file, brand: p.channelId || null };
  return null;
}

/** Queue every finished YouTube/Instagram video publish not queued yet. The same file is only ever queued once. */
export function sweep() {
  if (!enabled()) return 0;
  let since = getSetting('tt_crosspost_since', '');
  if (!since) { since = new Date().toISOString(); setSetting('tt_crosspost_since', since); }
  const rows = db.prepare(`SELECT * FROM publish_jobs WHERE status = 'done' AND platform IN ('youtube','instagram')
    AND finished_at >= ? AND id NOT IN (SELECT source_job FROM tiktok_queue WHERE source_job IS NOT NULL) ORDER BY finished_at`).all(since);
  let added = 0;
  for (const r of rows) {
    const job = { ...r, params: JSON.parse(r.params_json || '{}') };
    const item = fromJob(job);
    if (!item || /^https:\/\//i.test(item.file)) continue;
    const dup = db.prepare('SELECT id FROM tiktok_queue WHERE file = ?').get(item.file);
    db.prepare('INSERT INTO tiktok_queue(id, source_job, source_platform, brand, file, caption, status, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(crypto.randomBytes(6).toString('hex'), r.id, r.platform, item.brand, item.file, captionFor(job), dup ? 'skipped' : 'pending', dup ? `same video already queued (${dup.id})` : null);
    if (!dup) added++;
  }
  return added;
}

function row(r) {
  if (!r) return null;
  const t = target(r.brand);
  return { ...r, tiktok_handle: t?.handle || null, chrome_device_id: t?.deviceId || null, file_exists: fs.existsSync(r.file), bytes: fs.existsSync(r.file) ? fs.statSync(r.file).size : null };
}
export const get = id => row(db.prepare('SELECT * FROM tiktok_queue WHERE id = ?').get(id));

export function list({ status = null, brand = null, limit = 50 } = {}) {
  sweep();
  const where = []; const args = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (brand) { where.push('lower(brand) = ?'); args.push(String(brand).toLowerCase()); }
  const sql = `SELECT * FROM tiktok_queue ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT ?`;
  return db.prepare(sql).all(...args, Math.min(500, Number(limit) || 50)).map(row);
}

/** Mark an item (browser poster). status: posting | done | failed | skipped | pending. */
export function mark(id, { status, url = null, error = null, via = 'browser' } = {}) {
  if (!STATUSES.has(status)) throw new Error(`status must be one of: ${[...STATUSES].join(', ')}`);
  const cur = db.prepare('SELECT * FROM tiktok_queue WHERE id = ?').get(id);
  if (!cur) throw Object.assign(new Error('no such queue item'), { status: 404 });
  db.prepare(`UPDATE tiktok_queue SET status = ?, url = COALESCE(?, url), error = ?, via = COALESCE(?, via),
    attempts = attempts + (CASE WHEN ? = 'posting' THEN 1 ELSE 0 END), posted_at = CASE WHEN ? = 'done' THEN datetime('now') ELSE posted_at END,
    updated_at = datetime('now') WHERE id = ?`).run(status, url, error, status === 'done' || status === 'posting' ? via : null, status, status, id);
  return get(id);
}

/** Add a video by hand (also used to record posts made outside the queue: pass status 'done'). */
export function add({ file, caption = '', brand = null, status = 'pending', url = null } = {}) {
  if (!file || !fs.existsSync(file)) throw new Error(`file not found: ${file}`);
  if (!STATUSES.has(status)) throw new Error('bad status');
  const id = crypto.randomBytes(6).toString('hex');
  db.prepare(`INSERT INTO tiktok_queue(id, source_platform, brand, file, caption, status, url, via, posted_at) VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, brand, file, String(caption).slice(0, MAX_CAPTION), status, url, status === 'done' ? 'browser' : null, status === 'done' ? new Date().toISOString() : null);
  return get(id);
}

/** API route: post pending items for brands whose TikTok account is connected to an audited TubeDesk app. */
export async function postViaApi() {
  if (!enabled() || getSetting('tt_audited', '0') !== '1') return 0;
  const accounts = await import('./accounts.js');
  const { publishTikTok } = await import('./publish.js');
  let n = 0;
  for (const it of list({ status: 'pending', limit: 20 })) {
    let acct = null;
    try { acct = accounts.resolve('tiktok', it.tiktok_handle || it.brand); } catch { /* not connected */ }
    if (!acct?.refresh_token && !acct?.token) continue;
    try {
      mark(it.id, { status: 'posting', via: 'api' });
      const job = publishTikTok({ file: it.file, title: it.caption, account: acct.account_id, privacy: 'PUBLIC_TO_EVERYONE', disclose: true });
      mark(it.id, { status: 'done', via: 'api', url: job.url || null, error: `publish job ${job.id}` });
      n++;
    } catch (e) { mark(it.id, { status: 'pending', error: e.message }); }
  }
  return n;
}

export function summary() {
  sweep();
  const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM tiktok_queue GROUP BY status').all().map(r => [r.status, r.n]));
  return { enabled: enabled(), since: getSetting('tt_crosspost_since', ''), browserMap: browserMap(), audited: getSetting('tt_audited', '0') === '1', counts };
}

// Keep the queue current and use the API route by itself once it's available.
const timer = setInterval(() => { try { sweep(); postViaApi().catch(() => {}); } catch { /* db closed during shutdown */ } }, 10 * 60_000);
timer.unref?.();
