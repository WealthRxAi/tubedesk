// The record of every change TubeDesk makes on YouTube, so the creator can always see what was changed, by whom,
// and put it back where an undo exists. Every authenticated write to YouTube lands here: the low-level write call
// (youtube/client.js ytWrite, the thumbnail and upload calls) reports each one through noteWrite(), and the paths that
// change several things at once (a bulk batch, an autopilot swap) wrap their writes in changeScope() so the log shows
// one plain line with an undo reference instead of one line per API call.
// Summaries never hold titles, descriptions or comment text: only what kind of thing changed and on how many videos.
import { AsyncLocalStorage } from 'node:async_hooks';
import { db, registerSchema, CLOUD } from '../db.js';

registerSchema(`
CREATE TABLE IF NOT EXISTS change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,              -- you | teammate:<email> | ai:<app name> | autopilot
  kind TEXT NOT NULL,               -- bulk_edit | bulk_undo | video_edit | thumbnail | comment_reply | playlist | autopilot | autopilot_undo | visibility | upload
  video_id TEXT,                    -- set when the change touched exactly one video
  channel_id TEXT,
  summary TEXT NOT NULL,
  undo_ref TEXT,                    -- bulk:<batch id> | autopilot:<action id> when TubeDesk can put it back
  undone_at TEXT,
  yt_data INTEGER NOT NULL DEFAULT 0 -- 1 when the summary holds YouTube content, so the 30-day rule applies to it
);
CREATE INDEX IF NOT EXISTS idx_change_log_at ON change_log(at);
CREATE INDEX IF NOT EXISTS idx_change_log_undo ON change_log(undo_ref);
`);

const actorStore = new AsyncLocalStorage();
const scopeStore = new AsyncLocalStorage();
/** logged(row): called after each entry is written (the hosted service counts product events from it). */
export const changeHooks = { logged: null };

/** Run fn with every change it makes recorded as made by this actor. */
export function withActor(actor, fn) { return actorStore.run(String(actor || 'you').slice(0, 160), fn); }
/** Who is making changes right now. With no request behind the work (a scheduled job) the hosted service says autopilot. */
export const currentActor = () => actorStore.getStore() || (CLOUD ? 'autopilot' : 'you');

const plural = n => `${n} video${n === 1 ? '' : 's'}`;
export const listWords = a => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** What one write to YouTube was, in plain words, from the API call alone. */
function describe(endpoint, { json = null, params = {} } = {}) {
  if (endpoint === 'videos.update') {
    const parts = String(params.part || '').split(',');
    if (parts.includes('snippet')) return { kind: 'video_edit', videoId: json?.id || null, summary: `Title, description or tags changed on ${plural(1)}` };
    return { kind: 'visibility', videoId: json?.id || null, summary: `Visibility changed on ${plural(1)}` };
  }
  if (endpoint === 'thumbnails.set') return { kind: 'thumbnail', videoId: params.videoId || null, summary: `Thumbnail changed on ${plural(1)}` };
  if (endpoint === 'comments.insert') return { kind: 'comment_reply', videoId: null, summary: 'Reply posted to 1 comment' };
  if (endpoint === 'playlists.insert') return { kind: 'playlist', videoId: null, summary: 'Playlist created' };
  if (endpoint === 'playlistItems.insert') return { kind: 'playlist', videoId: json?.snippet?.resourceId?.videoId || null, summary: `Added ${plural(1)} to a playlist` };
  if (endpoint === 'videos.insert') return { kind: 'upload', videoId: json?.id || null, summary: `Posted ${plural(1)} to YouTube` };
  return { kind: String(endpoint).replace(/[^a-z.]/gi, '').slice(0, 40) || 'change', videoId: null, summary: 'Change made on YouTube' };
}

/** Write one entry. Returns its id. */
export function logChange({ kind, videoId = null, channelId = null, summary, undoRef = null, ytData = false, actor = null, at = null }) {
  const row = { at: at || new Date().toISOString(), actor: String(actor || currentActor()).slice(0, 160), kind: String(kind), video_id: videoId || null, channel_id: channelId || null, summary: String(summary).slice(0, 300), undo_ref: undoRef || null, yt_data: ytData ? 1 : 0 };
  row.id = Number(db.prepare('INSERT INTO change_log (at, actor, kind, video_id, channel_id, summary, undo_ref, yt_data) VALUES (@at, @actor, @kind, @video_id, @channel_id, @summary, @undo_ref, @yt_data)').run(row).lastInsertRowid);
  try { changeHooks.logged?.(row); } catch (e) { console.error('[change log] hook:', e.message); }
  return row.id;
}

/** Called by the code that talks to YouTube after each write that succeeded. Never throws: the change already happened. */
export function noteWrite(endpoint, { json = null, params = {}, channelId = null } = {}) {
  try {
    const d = { ...describe(endpoint, { json, params }), channelId };
    const scope = scopeStore.getStore();
    if (scope) { scope.writes.push(d); return; }
    logChange(d);
  } catch (e) { console.error('[change log]', e.message); }
}

/**
 * Group the YouTube writes fn makes into one entry. meta: { kind, channelId, videoId, undoRef, actor, summary } where
 * summary is text or (writes) => text; fn receives the scope and may set scope.summary / scope.videoId as it learns
 * what happened. Nothing is logged when fn made no successful write. The entry is written even when fn throws part-way.
 */
export async function changeScope(meta, fn) {
  const scope = { ...meta, writes: [] };
  try { return await scopeStore.run(scope, () => fn(scope)); }
  finally {
    if (scope.writes.length) {
      try {
        const ids = [...new Set(scope.writes.map(w => w.videoId).filter(Boolean))];
        const summary = typeof scope.summary === 'function' ? scope.summary(scope.writes) : scope.summary;
        logChange({ kind: scope.kind || scope.writes[0].kind, videoId: scope.videoId || (ids.length === 1 ? ids[0] : null), channelId: scope.channelId || scope.writes[0].channelId, summary: summary || scope.writes[0].summary, undoRef: scope.undoRef || null, actor: scope.actor || null });
      } catch (e) { console.error('[change log]', e.message); }
    }
  }
}
/** "Title and tags changed on 3 videos" */
export const changedSummary = (fields, n, { undo = false } = {}) => (undo ? `Put back the earlier ${listWords(fields)} on ${plural(n)}` : `${cap(listWords(fields))} changed on ${plural(n)}`);

/** Mark the entries a real undo covered. */
export function markUndone(undoRef) {
  try { return db.prepare('UPDATE change_log SET undone_at = ? WHERE undo_ref = ? AND undone_at IS NULL').run(new Date().toISOString(), String(undoRef)).changes; }
  catch (e) { console.error('[change log]', e.message); return 0; }
}

const NO_UNDO = {
  comment_reply: 'A posted reply cannot be taken back from here. You can delete it on YouTube.',
  thumbnail: 'TubeDesk does not keep the thumbnail that was there before. Set it again in YouTube Studio.',
  playlist: 'Playlists are changed in YouTube Studio.',
  video_edit: 'This edit was sent on its own, not as a batch. Change it back in YouTube Studio.',
  visibility: 'Change who can see the video in YouTube Studio.',
  upload: 'A posted video can be removed in YouTube Studio.',
  bulk_undo: 'This entry is itself an undo.',
  autopilot_undo: 'This entry is itself an undo.',
};
function undoOf(r) {
  if (r.undone_at) return { available: false, done: true, reason: 'Already put back.' };
  const m = /^(bulk|autopilot):(\d+)$/.exec(r.undo_ref || '');
  if (m) return { available: true, method: 'POST', path: m[1] === 'bulk' ? `/api/bulk/${m[2]}/undo` : `/api/autopilot/actions/${m[2]}/revert` };
  return { available: false, reason: NO_UNDO[r.kind] || 'This cannot be undone here. Change it back in YouTube Studio.' };
}
/** The unified list, newest first. */
export function listChanges({ limit = 100, channelId = null } = {}) {
  const n = Math.max(1, Math.min(500, Math.floor(Number(limit)) || 100));
  const rows = channelId
    ? db.prepare('SELECT * FROM change_log WHERE channel_id = ? OR channel_id IS NULL ORDER BY at DESC, id DESC LIMIT ?').all(String(channelId), n)
    : db.prepare('SELECT * FROM change_log ORDER BY at DESC, id DESC LIMIT ?').all(n);
  const titleOf = db.prepare('SELECT title FROM videos WHERE id = ?');
  return rows.map(r => ({ id: r.id, at: r.at, actor: r.actor, kind: r.kind, videoId: r.video_id, videoTitle: r.video_id ? titleOf.get(r.video_id)?.title || null : null, channelId: r.channel_id, summary: r.summary, undoRef: r.undo_ref, undoneAt: r.undone_at, undo: undoOf(r) }));
}
