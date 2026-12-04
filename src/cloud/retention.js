// What the privacy policy promises about stored YouTube data, as code. Every function here runs inside one account
// (runAs): it sees only that account's database and folder.
//   - disconnecting a channel deletes its stored data and tokens (at once, well inside the promised 7 days)
//   - a channel whose Google access was revoked is purged within 7 days
//   - YouTube data that has not been refreshed for 30 days is deleted
import fs from 'node:fs';
import path from 'node:path';
import { db, dataDir, getSetting } from '../db.js';
import { clearTokens, readTokens } from '../youtube/oauth.js';
import { sweep as sweepUploads } from './uploads.js';

export const STALE_DAYS = 30;
export const REVOKED_DAYS = 6; // purge on day 6 so a daily job never lands after day 7

const tables = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'index_fts%'").all().map(r => r.name);
const columns = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
// The change log holds no YouTube content (which video, what kind of change, when): it is the creator's record of what
// TubeDesk did, so it is not swept with a video's rows. It goes when its channel is disconnected, and any entry that
// does hold YouTube content (yt_data = 1) follows the 30-day rule in enforce().
const KEPT = new Set(['change_log']);
const chunks = (list, n = 400) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

/** Delete every stored row that belongs to these videos, in whichever tables hold them. */
function deleteVideoRows(videoIds) {
  if (!videoIds.length) return 0;
  let n = 0;
  for (const part of chunks(videoIds)) {
    const marks = part.map(() => '?').join(',');
    for (const t of tables()) {
      const cols = columns(t);
      if (t !== 'videos' && !KEPT.has(t) && cols.includes('video_id')) n += db.prepare(`DELETE FROM ${t} WHERE video_id IN (${marks})`).run(...part).changes;
    }
    n += db.prepare(`DELETE FROM snapshots WHERE entity_type = 'video' AND entity_id IN (${marks})`).run(...part).changes;
    n += db.prepare(`DELETE FROM videos WHERE id IN (${marks})`).run(...part).changes;
  }
  return n;
}

/**
 * Remove a channel's stored YouTube data: its videos and everything keyed to them, analytics, history, alerts, ideas.
 * keepConnection: keep the channel row and its Google tokens so the next sync can refill it (used for stale data).
 */
export function purgeChannel(channelId, { keepConnection = false } = {}) {
  const id = String(channelId);
  // the channel's uploaded source videos and the Shorts cut from them go with its rows
  for (const [t, cols, folder] of [['uploads', ['file'], 'uploads'], ['clips', ['file', 'cover'], 'clips']]) {
    try { for (const r of db.prepare(`SELECT ${cols.join(', ')} FROM ${t} WHERE channel_id = ?`).all(id)) for (const c of cols) if (r[c]) fs.rmSync(path.join(dataDir(), folder, path.basename(r[c])), { force: true }); }
    catch { /* feature never used in this account */ }
  }
  return db.transaction(() => {
    let rows = deleteVideoRows(db.prepare('SELECT id FROM videos WHERE channel_id = ?').all(id).map(r => r.id));
    for (const t of tables()) {
      if (t === 'channels' || KEPT.has(t)) continue;
      const cols = columns(t);
      for (const c of ['channel_id', 'owned_channel_id', 'competitor_channel_id', 'owner_channel_id']) {
        if (cols.includes(c)) rows += db.prepare(`DELETE FROM ${t} WHERE ${c} = ?`).run(id).changes;
      }
    }
    rows += db.prepare("DELETE FROM snapshots WHERE entity_type = 'channel' AND entity_id = ?").run(id).changes;
    rows += db.prepare("DELETE FROM settings WHERE key LIKE '%' || ? || '%'").run(id).changes;
    if (keepConnection) db.prepare('UPDATE channels SET last_synced = NULL WHERE id = ?').run(id);
    else { try { rows += db.prepare('DELETE FROM change_log WHERE channel_id = ?').run(id).changes; } catch { /* no change was ever made here */ }
      clearTokens(id); rows += db.prepare('DELETE FROM channels WHERE id = ?').run(id).changes; }
    return rows;
  })();
}

/** The daily pass for one account. Returns what it removed. */
export function enforce({ now = Date.now() } = {}) {
  const out = { revokedChannels: [], staleChannels: [], staleOwnedRefilled: [], staleVideos: 0, cacheRows: 0, indexRows: 0, files: 0 };
  const iso = ms => new Date(ms).toISOString();
  const staleBefore = iso(now - STALE_DAYS * 86400_000);
  const sqlStale = staleBefore.slice(0, 19).replace('T', ' '); // also matches SQLite's "YYYY-MM-DD HH:MM:SS" timestamps

  for (const ch of db.prepare('SELECT id, kind, oauth_json, added_at, last_synced FROM channels').all()) {
    const broken = getSetting(`oauth_broken_${ch.id}`, '');
    const tokens = readTokens(ch.oauth_json);
    const last = String(ch.last_synced || ch.added_at || '').replace(' ', 'T');
    const lastMs = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(last) ? last : last + 'Z') || 0;
    if (ch.kind === 'owned' && broken) {
      // Google says access was revoked or expired: gone within 7 days unless the owner signs in again first
      let at = 0; try { at = Date.parse(JSON.parse(broken).at); } catch { /* */ }
      if (at && now - at >= REVOKED_DAYS * 86400_000) { purgeChannel(ch.id); out.revokedChannels.push(ch.id); }
      continue;
    }
    if (ch.kind === 'owned' && !tokens?.refresh_token) {
      // disconnected without a purge (older data): same 7-day rule, counted from the last successful sync
      if (now - lastMs >= REVOKED_DAYS * 86400_000) { purgeChannel(ch.id); out.revokedChannels.push(ch.id); }
      continue;
    }
    if (now - lastMs >= STALE_DAYS * 86400_000) {
      if (ch.kind === 'owned') { purgeChannel(ch.id, { keepConnection: true }); out.staleOwnedRefilled.push(ch.id); }
      else { purgeChannel(ch.id); out.staleChannels.push(ch.id); }
    }
  }
  // videos not refreshed for 30 days (deeper than the sync window, or the channel stopped syncing)
  const old = db.prepare('SELECT id FROM videos WHERE COALESCE(fetched_at, \'\') < ? AND COALESCE(fetched_at, \'\') < ?').all(staleBefore, sqlStale).map(r => r.id);
  out.staleVideos = old.length; db.transaction(() => deleteVideoRows(old))();
  out.cacheRows = db.prepare('DELETE FROM api_cache WHERE expires_at < ?').run(now).changes;
  // research index, thumbnail fingerprints and rank checks older than 30 days
  for (const [t, col] of [['index_videos', 'updated_at'], ['thumb_index', 'hashed_at'], ['rank_history', 'checked_at'], ['ig_hashtag_cache', 'fetched_at']]) {
    try {
      if (t === 'index_videos') db.prepare(`DELETE FROM index_fts WHERE id IN (SELECT id FROM index_videos WHERE ${col} < ? AND ${col} < ?)`).run(staleBefore, sqlStale);
      out.indexRows += db.prepare(`DELETE FROM ${t} WHERE ${col} < ? AND ${col} < ?`).run(staleBefore, sqlStale).changes;
    } catch { /* table belongs to a feature this database never used */ }
  }
  try { out.indexRows += db.prepare('DELETE FROM change_log WHERE yt_data = 1 AND at < ?').run(staleBefore).changes; } catch { /* no change log yet */ }
  // downloaded YouTube thumbnails (not the customer's own uploads or made images, which sit in sub-folders)
  try {
    const dir = path.join(dataDir(), 'thumbs');
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!f.isFile()) continue;
      const p = path.join(dir, f.name);
      if (now - fs.statSync(p).mtimeMs >= STALE_DAYS * 86400_000) { fs.rmSync(p, { force: true }); out.files++; }
    }
  } catch { /* no thumbnails yet */ }
  // the customer's uploaded source videos (14 days) and the Shorts cut from them (30 days). Thumbnails the customer made are theirs and are kept.
  out.files += sweepUploads({ now });
  for (const [t, col] of [['clips', 'file'], ['clips', 'cover']]) {
    try {
      for (const r of db.prepare(`SELECT id, ${col} f FROM clips WHERE ${col} IS NOT NULL AND created_at < ? AND status NOT IN ('queued', 'scheduled')`).all(sqlStale)) {
        fs.rmSync(path.join(dataDir(), 'clips', path.basename(r.f)), { force: true }); out.files++;
        db.prepare(`UPDATE ${t} SET ${col} = NULL WHERE id = ?`).run(r.id);
      }
    } catch { /* no Shorts were ever cut here */ }
  }
  out.files += sweepFolder(path.join(dataDir(), 'clips'), () => new Set(db.prepare('SELECT file f FROM clips WHERE file IS NOT NULL UNION SELECT cover FROM clips WHERE cover IS NOT NULL').all().map(r => path.basename(r.f))), now);
  return out;
}
/** Remove files in a folder (and its sub-folders) that no stored row refers to any more. */
function sweepFolder(dir, keep, now) {
  let n = 0, known;
  try { known = keep(); } catch { return 0; } // the table does not exist: nothing was ever made here
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const f of entries) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { n += sweepFolder(p, () => known, now); continue; }
    if (!known.has(f.name) && now - fs.statSync(p).mtimeMs > 3600_000) { fs.rmSync(p, { force: true }); n++; }
  }
  return n;
}
