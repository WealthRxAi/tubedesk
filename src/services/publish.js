// Publishing: upload videos to YouTube (owned channel OAuth) and Reels/images to Instagram (Graph API).
// Every publish is a job row in publish_jobs so an AI agent can fire-and-poll, or wait inline.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { db, getSetting, setSetting, today, DATA_DIR, registerSchema } from '../db.js';
import { getAccessToken, isAuthorized } from '../youtube/oauth.js';
import { logApi, quotaToday, ytWrite, YouTubeError } from '../youtube/client.js';
import * as ch from './channels.js';
import * as accounts from './accounts.js';
import { fetchRetry } from '../lib/http.js';
import { ffmpegPath } from './render.js';

const YT_UPLOAD = process.env.YT_UPLOAD_BASE || 'https://www.googleapis.com/upload/youtube/v3';
const IG_GRAPH = process.env.IG_GRAPH_BASE || 'https://graph.instagram.com/v21.0';
const IG_REFRESH = process.env.IG_GRAPH_BASE ? `${process.env.IG_GRAPH_BASE}/refresh_access_token` : 'https://graph.instagram.com/refresh_access_token';
export const YT_UPLOAD_UNITS = 1; // videos.insert: 1 unit in its own bucket of 100 uploads a day (Google, June 2026)
const PRIVACY = new Set(['private', 'unlisted', 'public']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png']);

registerSchema(`CREATE TABLE IF NOT EXISTS publish_jobs (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,            -- youtube | instagram
  status TEXT NOT NULL,              -- queued | running | done | failed
  file TEXT NOT NULL,
  title TEXT,
  params_json TEXT NOT NULL,
  remote_id TEXT,
  url TEXT,
  error TEXT,
  log TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
)`);

// ---------- jobs ----------
const running = new Map(); // id -> Promise
function rowToJob(r) {
  if (!r) return null;
  return { ...r, params: JSON.parse(r.params_json), params_json: undefined, log: r.log.split('\n').filter(Boolean) };
}
export function getJob(id) { return rowToJob(db.prepare('SELECT * FROM publish_jobs WHERE id = ?').get(id)); }
export function listJobs({ limit = 50, platform = null } = {}) {
  const rows = platform ? db.prepare('SELECT * FROM publish_jobs WHERE platform = ? ORDER BY created_at DESC LIMIT ?').all(platform, limit)
    : db.prepare('SELECT * FROM publish_jobs ORDER BY created_at DESC LIMIT ?').all(limit);
  return rows.map(rowToJob);
}
function update(id, patch) {
  const sets = Object.keys(patch).map(k => `${k} = @${k}`).join(', ');
  db.prepare(`UPDATE publish_jobs SET ${sets}, updated_at = datetime('now') WHERE id = @id`).run({ ...patch, id });
}
function logLine(id, line) {
  db.prepare("UPDATE publish_jobs SET log = log || ? || char(10), updated_at = datetime('now') WHERE id = ?").run(`${new Date().toISOString().slice(11, 19)} ${line}`, id);
}
export function createJob(platform, file, title, params) {
  const id = crypto.randomBytes(6).toString('hex');
  db.prepare('INSERT INTO publish_jobs(id, platform, status, file, title, params_json) VALUES (?, ?, ?, ?, ?, ?)').run(id, platform, 'queued', file, title || null, JSON.stringify(params));
  return id;
}
export async function runJob(id, fn) {
  update(id, { status: 'running' });
  const p = (async () => {
    try {
      const out = await fn(line => logLine(id, line));
      update(id, { status: 'done', remote_id: out.id, url: out.url, finished_at: new Date().toISOString() });
    } catch (e) {
      logLine(id, `error: ${e.message}`);
      update(id, { status: 'failed', error: e.message, finished_at: new Date().toISOString() });
    } finally { running.delete(id); }
  })();
  running.set(id, p);
  return p;
}
export const isActive = id => running.has(id);
/** At startup: jobs a previous run left queued/running can't finish any more. */
export function recoverJobs() {
  db.prepare("UPDATE publish_jobs SET status = 'failed', error = 'Interrupted by a restart — check the platform before publishing again.', finished_at = ? WHERE status IN ('queued', 'running')").run(new Date().toISOString());
}
/** Resolve when the job is finished (or timeoutMs elapses); returns the job either way. */
export async function waitForJob(id, timeoutMs = 10 * 60 * 1000) {
  const p = running.get(id);
  if (p) await Promise.race([p, new Promise(r => setTimeout(r, timeoutMs))]);
  return getJob(id);
}

// ---------- validation ----------
export function resolveFile(file, kinds) {
  if (!file || typeof file !== 'string') throw new Error('file is required: an absolute path on this machine.');
  // Public https URLs (e.g. a CDN) are passed through as-is: Instagram fetches them directly, no tunnel needed.
  if (/^https:\/\//i.test(file)) {
    let ext = '';
    try { ext = path.extname(new URL(file).pathname).toLowerCase(); } catch { throw new Error(`invalid URL: ${file}`); }
    if (!kinds.has(ext)) throw new Error(`unsupported file type ${ext || '(none)'}; expected one of ${[...kinds].join(', ')}`);
    return file;
  }
  const abs = path.resolve(file);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`file not found: ${abs}`);
  const ext = path.extname(abs).toLowerCase();
  if (!kinds.has(ext)) throw new Error(`unsupported file type ${ext || '(none)'}; expected one of ${[...kinds].join(', ')}`);
  return abs;
}
function mimeFor(abs) {
  const ext = path.extname(abs).toLowerCase();
  return { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' }[ext] || 'application/octet-stream';
}

// ---------- YouTube ----------
export function youtubeStatus() {
  const owned = ch.listChannels('owned').map(c => ({ id: c.id, title: c.title, handle: c.handle, authorized: isAuthorized(c.id) }));
  const q = quotaToday();
  return { channels: owned, ready: owned.some(c => c.authorized), quotaRemaining: q.remaining, uploadCostUnits: YT_UPLOAD_UNITS, uploadsToday: q.uploads.used, uploadLimit: q.uploads.limit, uploadsLeftToday: q.uploads.remaining };
}

/**
 * publishYouTube({ file, title, description, tags, privacy, publishAt, categoryId, madeForKids, language, thumbnail, playlistId, notifySubscribers, channelId })
 * Resumable upload (videos.insert, its own bucket of 100 a day) → optional thumbnails.set (50) → optional playlistItems.insert (50).
 */
export function validateYouTube(p = {}) {
  const file = resolveFile(p.file, VIDEO_EXT);
  const owned = ch.listChannels('owned');
  const channelId = p.channelId || owned.find(c => isAuthorized(c.id))?.id;
  if (!channelId) throw new Error('No authorized owned channel. Connect one with Google in Channels first.');
  if (!isAuthorized(channelId)) throw new Error(`Channel ${channelId} is not authorized for uploads; reconnect it with Google.`);
  const title = String(p.title || '').trim();
  if (!title) throw new Error('title is required.');
  if (title.length > 100) throw new Error('title must be 100 characters or fewer.');
  if (/[<>]/.test(title)) throw new Error('title cannot contain < or >.');
  const description = String(p.description || '');
  if (description.length > 5000) throw new Error('description must be 5,000 characters or fewer.');
  const privacy = p.privacy || (p.publishAt ? 'private' : 'private');
  if (!PRIVACY.has(privacy)) throw new Error("privacy must be 'private', 'unlisted' or 'public'.");
  let publishAt = null;
  if (p.publishAt) {
    const d = new Date(p.publishAt);
    if (Number.isNaN(d.getTime())) throw new Error('publishAt must be an ISO-8601 date-time.');
    if (d.getTime() < Date.now() + 60_000) throw new Error('publishAt must be in the future.');
    if (privacy !== 'private') throw new Error("scheduled videos must use privacy 'private' (YouTube makes them public at publishAt).");
    publishAt = d.toISOString();
  }
  const tags = Array.isArray(p.tags) ? p.tags.map(t => String(t).trim()).filter(Boolean) : (typeof p.tags === 'string' ? p.tags.split(',').map(t => t.trim()).filter(Boolean) : []);
  if (tags.join(',').length > 500) throw new Error('tags total length must be 500 characters or fewer.');
  const thumbnail = p.thumbnail ? resolveFile(p.thumbnail, IMAGE_EXT) : null;
  if (thumbnail && fs.statSync(thumbnail).size > 2 * 1024 * 1024) throw new Error('thumbnail must be 2 MB or smaller.');
  return {
    file, channelId, title, description, tags, privacy, publishAt, thumbnail,
    categoryId: p.categoryId ? String(p.categoryId) : undefined,
    madeForKids: !!p.madeForKids, language: p.language || undefined, playlistId: p.playlistId || undefined,
    notifySubscribers: p.notifySubscribers !== false, containsSyntheticMedia: p.containsSyntheticMedia === true,
  };
}

async function uploadResumable(v, log) {
  const size = fs.statSync(v.file).size;
  const mime = mimeFor(v.file);
  const q = quotaToday();
  if (q.uploads.remaining < 1) throw new YouTubeError(`YouTube allows ${q.uploads.limit} uploads a day through its API and today's are used (${q.uploads.used} of ${q.uploads.limit}). Resets at midnight Pacific.`, { status: 429, reason: 'quotaGuard' });
  const token = await getAccessToken(v.channelId);
  const body = {
    snippet: { title: v.title, description: v.description, tags: v.tags, categoryId: v.categoryId, defaultLanguage: v.language, defaultAudioLanguage: v.language },
    status: { privacyStatus: v.privacy, publishAt: v.publishAt || undefined, selfDeclaredMadeForKids: v.madeForKids, containsSyntheticMedia: v.containsSyntheticMedia || undefined },
  };
  const init = await fetch(`${YT_UPLOAD}/videos?uploadType=resumable&part=snippet,status&notifySubscribers=${v.notifySubscribers}`, {
    signal: AbortSignal.timeout(60_000), method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) }, body: JSON.stringify(body),
  });
  if (!init.ok) {
    const j = await init.json().catch(() => ({}));
    logApi({ api: 'data', endpoint: 'videos.insert', units: 0, cached: 0, ok: 0 });
    throw new YouTubeError(j?.error?.message || `upload init failed ${init.status}`, { status: init.status, reason: j?.error?.errors?.[0]?.reason, endpoint: 'videos.insert' });
  }
  const session = init.headers.get('location');
  if (!session) throw new Error('upload init returned no session URL');
  log(`upload session opened (${(size / 1048576).toFixed(1)} MB, ${mime})`);
  let offset = 0, attempt = 0, t0 = Date.now();
  while (true) {
    const headers = { Authorization: `Bearer ${await getAccessToken(v.channelId)}`, 'Content-Type': mime, 'Content-Length': String(size - offset) };
    if (offset) headers['Content-Range'] = `bytes ${offset}-${size - 1}/${size}`;
    // Generous per-attempt limit (≥ 50 KB/s) so a dead connection can't hang the job forever; the loop resumes.
    const res = await fetch(session, { method: 'PUT', headers, body: fs.createReadStream(v.file, { start: offset }), duplex: 'half', signal: AbortSignal.timeout(Math.ceil(Math.max(15 * 60_000, (size - offset) / 50))) }).catch(e => ({ ok: false, status: 0, netError: e }));
    if (res.ok) {
      const j = await res.json();
      logApi({ api: 'data', endpoint: 'videos.insert', units: YT_UPLOAD_UNITS, cached: 0, ms: Date.now() - t0 });
      log(`uploaded in ${((Date.now() - t0) / 1000).toFixed(1)}s → video ${j.id}`);
      return j;
    }
    if (++attempt > 5) {
      logApi({ api: 'data', endpoint: 'videos.insert', units: YT_UPLOAD_UNITS, cached: 0, ok: 0 });
      throw new Error(`upload failed after ${attempt} attempts (status ${res.status})`);
    }
    // Ask the session how much arrived, then resume from there.
    await new Promise(r => setTimeout(r, 1500 * attempt));
    const probe = await fetch(session, { signal: AbortSignal.timeout(60_000), method: 'PUT', headers: { Authorization: `Bearer ${await getAccessToken(v.channelId)}`, 'Content-Range': `bytes */${size}`, 'Content-Length': '0' } }).catch(() => null);
    if (probe && probe.ok) { const j = await probe.json(); logApi({ api: 'data', endpoint: 'videos.insert', units: YT_UPLOAD_UNITS, cached: 0, ms: Date.now() - t0 }); return j; }
    const range = probe?.headers.get('range');
    offset = range ? Number(range.split('-')[1]) + 1 : 0;
    log(`retry ${attempt}: resuming from byte ${offset} (status ${res.status})`);
  }
}

export function publishYouTube(params) {
  const v = validateYouTube(params);
  const id = createJob('youtube', v.file, v.title, { ...v, file: undefined, thumbnail: v.thumbnail || undefined });
  runJob(id, async log => {
    const vid = await uploadResumable(v, log);
    const videoId = vid.id;
    const { noteWrite } = await import('./changelog.js');
    noteWrite('videos.insert', { json: { id: videoId }, channelId: v.channelId });
    if (v.thumbnail) {
      try {
        const token = await getAccessToken(v.channelId);
        const r = await fetch(`${YT_UPLOAD}/thumbnails/set?videoId=${videoId}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeFor(v.thumbnail) }, body: fs.readFileSync(v.thumbnail), signal: AbortSignal.timeout(120_000) });
        logApi({ api: 'data', endpoint: 'thumbnails.set', units: 50, cached: 0, ok: r.ok ? 1 : 0 });
        if (!r.ok) { const j = await r.json().catch(() => ({})); log(`thumbnail not set: ${j?.error?.message || r.status} (custom thumbnails need a verified YouTube account)`); }
        else { log('thumbnail set'); noteWrite('thumbnails.set', { params: { videoId }, channelId: v.channelId }); }
      } catch (e) { log(`thumbnail not set: ${e.message}`); }
    }
    if (v.playlistId) {
      try { await ytWrite('playlistItems.insert', { params: { part: 'snippet' }, json: { snippet: { playlistId: v.playlistId, resourceId: { kind: 'youtube#video', videoId } } }, channelId: v.channelId }); log(`added to playlist ${v.playlistId}`); }
      catch (e) { log(`playlist add failed: ${e.message}`); }
    }
    try { await ch.syncVideos(v.channelId, { maxVideos: 5 }); } catch { /* local catalogue refresh is best-effort */ }
    const status = vid.status?.uploadStatus || 'uploaded';
    log(`done: ${v.privacy}${v.publishAt ? `, scheduled for ${v.publishAt}` : ''} (${status})`);
    return { id: videoId, url: `https://youtu.be/${videoId}` };
  });
  return getJob(id);
}

// ---------- Instagram ----------
export function instagramStatus() {
  const all = accounts.rows('instagram');
  const d = all.find(r => r.is_default) || all[0] || null;
  return { configured: !!(d && d.token), username: d?.username || null, userId: d?.account_id || null, tokenRefreshedAt: d?.token_refreshed_at || null, accounts: all.length, publicUrl: publicUrlMode() };
}
export async function ig(pathname, { method = 'GET', params = {}, token: explicitToken = null } = {}) {
  const token = explicitToken || accounts.current('instagram')?.token;
  if (!token) throw new Error('Instagram is not configured: add an account (Settings → Social accounts, or the add_instagram_account tool).');
  const u = new URL(`${IG_GRAPH}/${pathname}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  u.searchParams.set('access_token', token);
  const t0 = Date.now();
  const res = await fetchRetry(u, { method }, { timeoutMs: 90_000 });
  const j = await res.json().catch(() => ({}));
  logApi({ api: 'instagram', endpoint: `${method} ${pathname.replace(/^\d+/, ':id')}`, units: 0, cached: 0, ms: Date.now() - t0, ok: res.ok ? 1 : 0 });
  if (!res.ok || j.error) {
    const e = j.error || {};
    throw new Error(`Instagram API: ${e.message || res.status}${e.error_user_msg ? ` — ${e.error_user_msg}` : ''}${e.code ? ` (code ${e.code}${e.error_subcode ? '/' + e.error_subcode : ''})` : ''}`);
  }
  return j;
}
/** Delete a post/reel/story from the connected Instagram account that owns it (DELETE /{ig-media-id}). Irreversible. */
export async function deleteInstagramMedia(mediaId, { account = null } = {}) {
  if (!/^\d{5,}$/.test(String(mediaId || ''))) throw Object.assign(new Error('mediaId must be the numeric Instagram media id'), { status: 400 });
  const rows = account ? [accounts.resolve('instagram', account)].filter(Boolean) : accounts.rows('instagram');
  if (!rows.length) throw Object.assign(new Error('No Instagram account connected.'), { status: 400 });
  const errors = [];
  for (const r of rows) {
    if (!r.token) continue;
    try {
      const j = await ig(String(mediaId), { method: 'DELETE', token: r.token });
      try { db.prepare("UPDATE igagent_runs SET status = 'deleted', updated_at = datetime('now') WHERE media_id = ?").run(String(mediaId)); } catch { /* no Instagram agent runs yet */ }
      return { deleted: j.success !== false, mediaId: String(mediaId), account: r.username ? '@' + r.username : r.account_id };
    } catch (e) { errors.push(`${r.username || r.account_id}: ${e.message}`); }
  }
  throw Object.assign(new Error(`Instagram did not delete ${mediaId}: ${errors.join(' | ')}`), { status: 502 });
}
/**
 * An Instagram token pasted into Settings the old way (no account id yet): ask Instagram who it is and make it an
 * account, so upgrading from a single-account setup needs nothing. Returns the account row or null.
 */
export async function adoptLegacyInstagram() {
  const token = String(getSetting('ig_access_token', '') || '').trim();
  if (!token || getSetting('ig_user_id', '') || accounts.rows('instagram').length) return null;
  const me = await ig('me', { params: { fields: 'user_id,id,username' }, token });
  const accountId = String(me.user_id || me.id);
  accounts.upsert('instagram', { accountId, username: me.username || null, token, tokenRefreshedAt: getSetting('ig_token_refreshed_at', '') || null });
  return accounts.resolve('instagram', accountId);
}
export async function instagramTest() {
  await adoptLegacyInstagram();
  const me = await ig('me', { params: { fields: 'id,username,account_type,media_count' } });
  const cur = accounts.current('instagram');
  if (cur) accounts.upsert('instagram', { accountId: cur.account_id, username: me.username || null });
  return me;
}
/**
 * Add (or update) an Instagram professional account from an access token: asks Instagram who it is, stores it, and
 * optionally links it to one of your YouTube channels (the brand). The first account becomes the default.
 */
export async function addInstagramAccount({ token, channel = null, remote = false } = {}) {
  if (!token || String(token).trim().length < 20) throw Object.assign(new Error('token is required (Instagram API with Instagram Login → Generate token)'), { status: 400 });
  const me = await ig('me', { params: { fields: 'user_id,id,username,account_type,media_count' }, token: String(token).trim() });
  const accountId = String(me.user_id || me.id);
  accounts.upsert('instagram', { accountId, username: me.username || null, token: String(token).trim(), tokenRefreshedAt: new Date().toISOString() });
  let warning = null;
  if (channel) { try { accounts.link('instagram', accountId, channel, { onlyIfFree: remote }); } catch (e) { if (e.status !== 403) throw e; warning = e.message; } }
  return { ...(warning ? { warning } : {}), ...accounts.list('instagram').find(x => x.accountId === accountId), accountType: me.account_type || null, mediaCount: me.media_count ?? null };
}
/** Long-lived Instagram tokens last 60 days; refresh when older than 30 (the current account, or every account). */
export async function refreshInstagramToken({ force = false, all = false } = {}) {
  if (all) return accounts.eachAccount('instagram', () => refreshInstagramToken({ force }));
  const row = accounts.current('instagram');
  if (!row?.token) return { refreshed: false, reason: 'not configured' };
  const last = Date.parse(row.token_refreshed_at || 0) || 0;
  if (!force && Date.now() - last < 30 * 86400e3) return { refreshed: false, reason: 'fresh', account: row.username };
  const u = new URL(IG_REFRESH); u.searchParams.set('grant_type', 'ig_refresh_token'); u.searchParams.set('access_token', row.token);
  const res = await fetchRetry(u, {}, { timeoutMs: 60_000 }); const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) return { refreshed: false, reason: j?.error?.message || `status ${res.status}`, account: row.username };
  accounts.updateTokens('instagram', row, { token: j.access_token, tokenRefreshedAt: new Date().toISOString() });
  return { refreshed: true, account: row.username, expiresInDays: Math.round((j.expires_in || 0) / 86400) };
}

export function validateInstagram(p = {}) {
  const acct = accounts.resolve('instagram', p.account || null);
  if (!acct?.token) throw new Error(p.account ? `No Instagram account for "${p.account}" — add one (add_instagram_account) or link it to that channel.` : 'Instagram is not configured: add an account (Settings → Social accounts, or the add_instagram_account tool).');
  const kind = p.kind || (Array.isArray(p.files) ? 'carousel' : 'reel');
  if (!['reel', 'image', 'carousel', 'story'].includes(kind)) throw new Error("kind must be 'reel', 'image', 'carousel' or 'story'.");
  const ANY = new Set([...VIDEO_EXT, ...IMAGE_EXT]);
  const isVideo = f => VIDEO_EXT.has(path.extname(f).toLowerCase());
  let files;
  if (kind === 'carousel') {
    if (!Array.isArray(p.files) || p.files.length < 2 || p.files.length > 10) throw new Error('A carousel needs 2–10 files (images and/or videos) in files: [...].');
    files = p.files.map(f => resolveFile(f, ANY));
  } else files = [resolveFile(p.file, kind === 'reel' ? VIDEO_EXT : kind === 'image' ? IMAGE_EXT : ANY)];
  const file = files[0];
  if ((kind === 'reel' || (kind === 'story' && isVideo(file))) && !['.mp4', '.mov', '.m4v'].includes(path.extname(file).toLowerCase())) throw new Error('Reels and video Stories must be MP4 or MOV (H.264/AAC).');
  const caption = String(p.caption || '');
  if (caption.length > 2200) throw new Error('caption must be 2,200 characters or fewer.');
  if ((caption.match(/#/g) || []).length > 30) throw new Error('caption may contain at most 30 hashtags.');
  const cover = p.cover ? resolveFile(p.cover, IMAGE_EXT) : null;
  return { kind, file, files, videoFlags: files.map(isVideo), caption: kind === 'story' ? '' : caption, cover, shareToFeed: p.shareToFeed !== false, thumbOffsetMs: p.thumbOffsetMs ? Number(p.thumbOffsetMs) : undefined, locationId: p.locationId || undefined, collaborators: Array.isArray(p.collaborators) ? p.collaborators : undefined, account: acct.account_id, accountName: acct.username || acct.account_id };
}

/**
 * Re-encode a video into the format Instagram reliably accepts (H.264 High 4.1, yuv420p, 30 fps,
 * even dimensions ≤1080 wide, AAC 48 kHz stereo, faststart). Files from HeyGen, phones or other
 * editors often fail with "Instagram could not process the media: ERROR" without this.
 * Cached by path + mtime + size so a retry doesn't re-encode. Skipped when ffmpeg is missing
 * or when the Graph API is mocked (tests).
 */
const IG_READY_DIR = path.join(DATA_DIR, 'ig-ready');
async function igReady(file, log) {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg || process.env.IG_GRAPH_BASE) return file;
  const st = fs.statSync(file);
  const key = crypto.createHash('sha1').update(`${file}|${st.mtimeMs}|${st.size}`).digest('hex').slice(0, 16);
  fs.mkdirSync(IG_READY_DIR, { recursive: true });
  const out = path.join(IG_READY_DIR, `${key}.mp4`);
  if (fs.existsSync(out) && fs.statSync(out).size > 0) { log?.(`using Instagram-ready copy of ${path.basename(file)}`); return out; }
  const args = ['-y', '-loglevel', 'error', '-i', file,
    '-vf', "scale='min(1080,trunc(iw/2)*2)':-2,fps=30,format=yuv420p",
    '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-preset', 'medium', '-crf', '20', '-maxrate', '20M', '-bufsize', '40M',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out + '.part.mp4'];
  await new Promise((resolve, reject) => {
    const pr = spawn(ffmpeg, args); let err = '';
    pr.stderr.on('data', d => { err += d; });
    pr.on('error', reject);
    pr.on('close', code => code === 0 ? resolve() : reject(new Error(`could not prepare video for Instagram: ${err.trim().slice(-300) || 'ffmpeg exit ' + code}`)));
  });
  fs.renameSync(out + '.part.mp4', out);
  log?.(`converted ${path.basename(file)} to Instagram's format`);
  return out;
}

export function publishInstagram(params) {
  const v = validateInstagram(params);
  const row = accounts.resolve('instagram', v.account);
  const igUser = row.account_id;
  const id = createJob('instagram', v.file, v.caption.slice(0, 80), { ...v, file: undefined });
  accounts.withAccount('instagram', row, () => runJob(id, async log => {
    log(`account @${v.accountName}`);
    await refreshInstagramToken().then(r => { if (r.refreshed) log('access token refreshed'); }).catch(() => {});
    const files = [];
    for (const [i, f] of (v.files || [v.file]).entries()) files.push(v.videoFlags[i] ? await igReady(f, log) : f);
    const lease = await publicLease([...files, v.cover].filter(Boolean), log);
    const wait = async (cid, video) => {
      const deadline = Date.now() + 15 * 60 * 1000; let status = 'IN_PROGRESS', detail = '';
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, process.env.IG_GRAPH_BASE ? 30 : video ? 6000 : 2000));
        const s = await ig(cid, { params: { fields: 'status_code,status' } });
        status = s.status_code; detail = s.status || '';
        if (status === 'FINISHED') return;
        if (status === 'ERROR' || status === 'EXPIRED') throw new Error(`Instagram could not process the media: ${detail || status}`);
      }
      throw new Error('Instagram processing timed out after 15 minutes.');
    };
    try {
      const params = { caption: v.caption || undefined, location_id: v.locationId, collaborators: v.collaborators ? JSON.stringify(v.collaborators) : undefined };
      const media = (url, video) => video ? { media_type: 'VIDEO', video_url: url } : { image_url: url };
      if (v.kind === 'reel') Object.assign(params, { media_type: 'REELS', video_url: lease.urls[0], share_to_feed: v.shareToFeed, cover_url: v.cover ? lease.urls[files.length] : undefined, thumb_offset: v.thumbOffsetMs });
      else if (v.kind === 'story') Object.assign(params, { media_type: 'STORIES', ...(v.videoFlags[0] ? { video_url: lease.urls[0] } : { image_url: lease.urls[0] }) });
      else if (v.kind === 'carousel') {
        const children = [];
        for (let i = 0; i < files.length; i++) {
          const ch = await ig(`${igUser}/media`, { method: 'POST', params: { is_carousel_item: true, ...media(lease.urls[i], v.videoFlags[i]) } });
          await wait(ch.id, v.videoFlags[i]);
          children.push(ch.id);
        }
        log(`${children.length} carousel items uploaded`);
        Object.assign(params, { media_type: 'CAROUSEL', children: children.join(',') });
      } else Object.assign(params, { image_url: lease.urls[0] });
      const c = await ig(`${igUser}/media`, { method: 'POST', params });
      log(`container ${c.id} created; Instagram is fetching the ${v.kind}`);
      await wait(c.id, v.kind === 'reel' || v.videoFlags.some(Boolean));
      const pub = await ig(`${igUser}/media_publish`, { method: 'POST', params: { creation_id: c.id } });
      log(`published media ${pub.id}`);
      let url = null;
      try { url = (await ig(pub.id, { params: { fields: 'permalink' } })).permalink || null; } catch { /* permalink is optional */ }
      return { id: pub.id, url };
    } finally { lease.release(); }
  }));
  return getJob(id);
}

// ---------- public URLs for Instagram (it downloads the file from a public URL) ----------
// Mode 1: public_base_url points at this server through your own reverse proxy / tunnel.
// Mode 2: cloudflared is installed → a free Quick Tunnel is opened only while a publish runs (no account needed).
const leases = new Map(); // token -> { path, expires }
let tunnel = null; // { proc, url, refs, closeTimer }
export function publicUrlMode() {
  const base = getSetting('public_base_url') || '';
  if (base && !/localhost|127\.0\.0\.1/.test(base)) return { mode: 'public_base_url', base };
  const bin = getSetting('cloudflared_path') || 'cloudflared';
  return { mode: 'cloudflared', available: hasBinary(bin), bin };
}
function hasBinary(bin) {
  if (bin.includes('/')) return fs.existsSync(bin);
  return (process.env.PATH || '').split(':').some(d => d && fs.existsSync(path.join(d, bin)));
}
export function servePublic(token) {
  const l = leases.get(token);
  if (!l || l.expires < Date.now()) return null;
  return l.path;
}
async function openTunnel(log) {
  if (tunnel?.url) { tunnel.refs++; clearTimeout(tunnel.closeTimer); return tunnel.url; }
  const bin = getSetting('cloudflared_path') || 'cloudflared';
  if (!hasBinary(bin)) throw new Error("Instagram needs a public URL for the file. Install cloudflared (brew install cloudflared — free, no account) or set public_base_url in Settings to a reverse proxy that reaches this server.");
  const port = process.env.PORT || getSetting('port', 4949);
  const proc = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], { stdio: ['ignore', 'pipe', 'pipe'] });
  tunnel = { proc, url: null, refs: 1, closeTimer: null };
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('cloudflared did not report a tunnel URL within 40s')), 40_000);
    const onData = d => { const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/); if (m) { clearTimeout(timer); resolve(m[0]); } };
    proc.stdout.on('data', onData); proc.stderr.on('data', onData);
    proc.on('exit', code => { clearTimeout(timer); reject(new Error(`cloudflared exited with code ${code}`)); });
  }).catch(e => { try { proc.kill(); } catch {} tunnel = null; throw e; });
  tunnel.url = url;
  proc.on('exit', () => { if (tunnel?.proc === proc) tunnel = null; });
  log(`temporary public tunnel ${url} (closes 60s after the publish)`);
  // Give the edge a moment to route the new hostname.
  await new Promise(r => setTimeout(r, 2500));
  return url;
}
function releaseTunnel() {
  if (!tunnel) return;
  tunnel.refs = Math.max(0, tunnel.refs - 1);
  if (tunnel.refs === 0) {
    clearTimeout(tunnel.closeTimer);
    tunnel.closeTimer = setTimeout(() => { try { tunnel?.proc.kill(); } catch {} tunnel = null; }, 60_000);
  }
}
export async function publicLease(files, log) {
  const isUrl = f => /^https:\/\//i.test(f);
  if (files.some(isUrl)) { // remote files keep their own URL; only local ones need a lease
    const locals = files.filter(f => !isUrl(f));
    const inner = locals.length ? await publicLease(locals, log) : { urls: [], release: () => {} };
    let k = 0;
    return { urls: files.map(f => isUrl(f) ? f : inner.urls[k++]), release: inner.release };
  }
  const mode = publicUrlMode();
  const base = mode.mode === 'public_base_url' ? mode.base.replace(/\/$/, '') : await openTunnel(log);
  const tokens = files.map(f => { const t = crypto.randomBytes(18).toString('hex'); leases.set(t, { path: f, expires: Date.now() + 60 * 60 * 1000 }); return t; });
  const urls = tokens.map((t, i) => `${base}/public/media/${t}${path.extname(files[i]).toLowerCase()}`);
  const release = () => { tokens.forEach(t => leases.delete(t)); if (mode.mode !== 'public_base_url') releaseTunnel(); };
  // A fresh trycloudflare tunnel can take several seconds before its hostname resolves from the
  // public internet. If Instagram fetches before then, the container fails with
  // "Instagram could not process the media: ERROR". Wait until every URL answers from outside.
  if (mode.mode !== 'public_base_url' && !process.env.IG_GRAPH_BASE) {
    try { await waitReachable(urls, log); } catch (e) { release(); throw e; }
  }
  return { urls, release };
}

async function waitReachable(urls, log, timeoutMs = 180_000) {
  // Ask public resolvers (not the Mac's own, which caches the early "not found" answer) until the
  // tunnel hostname resolves, then give the edge a few seconds more before Instagram fetches.
  const { Resolver } = await import('node:dns/promises');
  const resolver = new Resolver(); resolver.setServers(['1.1.1.1', '8.8.8.8']);
  const deadline = Date.now() + timeoutMs;
  for (const host of [...new Set(urls.map(u => new URL(u).hostname))]) {
    let ok = false, last = '';
    while (!ok && Date.now() < deadline) {
      try { ok = (await resolver.resolve4(host)).length > 0; } catch (e) { last = e.code || e.message; }
      if (!ok) await new Promise(r => setTimeout(r, 2000));
    }
    if (!ok) throw new Error(`public link for Instagram never became reachable (${last}); try again in a minute`);
  }
  await new Promise(r => setTimeout(r, 5000));
  log?.('public link reachable');
}
export function tunnelActive() { return !!tunnel?.url; }

/** Publish a video to TikTok as a job (see social.tiktokPublish). */
export function publishTikTok(params = {}) {
  const file = resolveFile(params.file, VIDEO_EXT);
  const title = String(params.title || '').slice(0, 2200);
  const row = accounts.resolve('tiktok', params.account || null);
  if (!row?.refresh_token && !row?.token) throw new Error(params.account ? `No TikTok account for "${params.account}" — connect one (connect_account service "tiktok").` : 'TikTok is not connected (connect_account service "tiktok").');
  const id = createJob('tiktok', file, title.slice(0, 80), { ...params, file: undefined, account: row.account_id });
  accounts.withAccount('tiktok', row, () => runJob(id, async log => {
    log(`account @${row.username || row.account_id}`);
    const { tiktokPublish } = await import('./social.js');
    const r = await tiktokPublish({ ...params, file, title, log });
    return { id: r.id, url: r.url };
  }));
  return getJob(id);
}

export function status() {
  const ttRows = accounts.rows('tiktok');
  const ttDefault = ttRows.find(r => r.is_default) || ttRows[0] || null;
  const tiktok = { configured: !!getSetting('tt_client_key'), connected: !!ttDefault?.refresh_token, username: ttDefault?.username || null, accounts: ttRows.length, audited: getSetting('tt_audited', '0') === '1' };
  return { youtube: youtubeStatus(), instagram: instagramStatus(), tiktok, jobs: listJobs({ limit: 10 }), day: today() };
}
