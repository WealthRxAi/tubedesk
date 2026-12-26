// HeyGen avatar videos: the owner's own avatar (digital twin, studio or photo avatar) speaking a script in their
// cloned voice, or lip-syncing to an audio file TubeDesk already made (so captions and graphics timed to that audio
// stay in sync). Uses HeyGen's v3 API with the key in Settings → Voiceover. The finished MP4 is downloaded to
// data/avatar/, so render_video can composite it with anything else.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, getSetting, DATA_DIR, registerSchema } from '../db.js';
import { hg } from './voice.js';
import { fetchRetry } from '../lib/http.js';

const DIR = path.join(DATA_DIR, 'avatar');
const err = (m, status = 400) => Object.assign(new Error(m), { status });
registerSchema(`
CREATE TABLE IF NOT EXISTS avatar_videos (
  id TEXT PRIMARY KEY,                 -- HeyGen video_id
  avatar_id TEXT NOT NULL, voice_id TEXT, script TEXT, audio_file TEXT,
  aspect_ratio TEXT, background TEXT, status TEXT NOT NULL DEFAULT 'pending',
  file TEXT, video_url TEXT, duration REAL, error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
const deps = { hg, fetchBuf: async url => Buffer.from(await (await fetchRetry(url, {}, { timeoutMs: 300_000 })).arrayBuffer()), sleep: ms => new Promise(r => setTimeout(r, ms)) };
export function _setDeps(over) { Object.assign(deps, over); }

/** The owner's own avatar looks (digital twins, photo avatars), newest first. */
export async function looks({ ownership = 'private', type = null } = {}) {
  const out = []; let token = null;
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ ownership, limit: '50' }); if (type) q.set('avatar_type', type); if (token) q.set('token', token);
    const j = await deps.hg(`/v3/avatars/looks?${q}`);
    for (const l of (Array.isArray(j.data) ? j.data : j.data?.looks || [])) out.push({ id: l.id, name: l.name, type: l.avatar_type, defaultVoiceId: l.default_voice_id || null, engines: l.supported_api_engines || null, preview: l.preview_image_url || null, orientation: l.preferred_orientation || null, status: l.status || null });
    token = j.next_token; if (!j.has_more || !token) break;
  }
  return out;
}

/** Upload a local audio/image/video file to HeyGen as an asset → {assetId, url}. */
export async function uploadAsset(file) {
  if (!file || !fs.existsSync(file)) throw err(`file not found: ${file}`);
  const size = fs.statSync(file).size;
  if (size > 50 * 1024 * 1024) throw err('HeyGen assets are limited to 50 MB.');
  const ext = path.extname(file).toLowerCase();
  const type = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }[ext];
  if (!type) throw err('HeyGen takes mp3, wav, mp4, webm, png or jpeg assets.');
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(file)], { type }), path.basename(file));
  const j = await deps.hg('/v3/assets', { method: 'POST', body: form, headers: { 'content-type': undefined } });
  const d = j.data || j;
  return { assetId: d.asset_id, url: d.url, mime: d.mime_type, bytes: d.size_bytes };
}

function row(id) { const r = db.prepare('SELECT * FROM avatar_videos WHERE id = ?').get(id); return r || null; }
export const list = (limit = 20) => db.prepare('SELECT * FROM avatar_videos ORDER BY created_at DESC LIMIT ?').all(limit);
export const get = id => row(id);

/**
 * Make an avatar video. Give `script` (spoken in voiceId, default the TubeDesk HeyGen voice) or `audio` (absolute
 * path of an mp3/wav to lip-sync to). Defaults: the owner's avatar from Settings (heygen_avatar_id), 9:16, 1080p.
 * `background`: "#00b140"-style hex (handy for keying), or omit for the avatar's own background.
 * wait=true polls until HeyGen finishes and downloads the MP4 (several minutes).
 */
export async function create({ script = null, audio = null, avatarId = null, voiceId = null, aspectRatio = '9:16', resolution = '1080p', background = null, removeBackground = false, engine = null, speed = null, title = null, wait = true, timeoutMs = 20 * 60_000 } = {}) {
  const avatar = avatarId || getSetting('heygen_avatar_id', '');
  if (!avatar) throw err('No avatar: pass avatarId, or set heygen_avatar_id in Settings (avatar_video action "looks" lists yours).');
  if (!script && !audio) throw err('Give a script to speak or an audio file to lip-sync to.');
  const body = { type: 'avatar', avatar_id: avatar, aspect_ratio: aspectRatio, resolution, title: title || `TubeDesk ${new Date().toISOString().slice(0, 16)}` };
  if (audio) body.audio_asset_id = (await uploadAsset(audio)).assetId;
  else {
    body.script = String(script);
    const voice = voiceId || getSetting('heygen_voice_id', '');
    if (voice) body.voice_id = voice;
    if (speed) body.voice_settings = { speed: Number(speed) };
  }
  if (background) body.background = /^#?[0-9a-f]{6}$/i.test(background) ? { type: 'color', value: background.startsWith('#') ? background : '#' + background } : { type: 'image', url: background };
  if (removeBackground) body.remove_background = true;
  if (engine) body.engine = { type: engine };
  const j = await deps.hg('/v3/videos', { method: 'POST', body: JSON.stringify(body), headers: { 'Idempotency-Key': crypto.randomUUID() } });
  const d = j.data || j;
  const id = d.video_id || d.id;
  if (!id) throw err('HeyGen did not return a video id: ' + JSON.stringify(j).slice(0, 300), 502);
  db.prepare('INSERT OR REPLACE INTO avatar_videos (id, avatar_id, voice_id, script, audio_file, aspect_ratio, background, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, avatar, body.voice_id || null, script, audio, aspectRatio, background, d.status || 'pending');
  if (!wait) return row(id);
  return poll(id, { timeoutMs });
}

/** Check (and with download=true, fetch) one video. */
export async function refresh(id, { download = true } = {}) {
  const j = await deps.hg(`/v3/videos/${encodeURIComponent(id)}`);
  const d = j.data || j;
  const status = d.status || 'pending';
  let file = row(id)?.file || null;
  if (status === 'completed' && d.video_url && download && !(file && fs.existsSync(file))) {
    fs.mkdirSync(DIR, { recursive: true });
    file = path.join(DIR, `${id}.mp4`);
    fs.writeFileSync(file, await deps.fetchBuf(d.video_url));
  }
  db.prepare("UPDATE avatar_videos SET status = ?, video_url = ?, duration = ?, file = ?, error = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status, d.video_url || null, d.duration ?? null, file, status === 'failed' ? `${d.failure_code || ''} ${d.failure_message || ''}`.trim() : null, id);
  return row(id);
}
export async function poll(id, { timeoutMs = 20 * 60_000, every = 10_000 } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await refresh(id);
    if (r.status === 'completed' || r.status === 'failed') return r;
    if (Date.now() > until) return { ...r, note: 'still rendering on HeyGen — call again with action "get"' };
    await deps.sleep(every);
  }
}
