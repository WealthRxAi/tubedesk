// A customer's own video files, uploaded so TubeDesk can cut Shorts and thumbnail frames from them. The browser sends
// the bytes; the server chooses the file name and the folder (always inside the account's own folder), checks that it
// really is a video, and remembers which of the customer's uploads it belongs to. No request ever names a server file:
// routes that need the file ask sourceFor(videoId).
import { looksLikeVideo } from '../lib/safe-media.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import express from 'express';
import { db, dataDir, registerSchema, withAccount, holdAccount, accountHooks } from '../db.js';
import { limitsOf, assertPlan } from './plans.js';
import { ApiError, upgradeUrl } from './guard.js';

registerSchema(`
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL,
  channel_id TEXT,
  name TEXT,
  file TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  duration REAL,
  width INTEGER, height INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_uploads_video ON uploads(video_id);
`);

export const KEEP_DAYS = 14;                     // an uploaded source file is deleted this long after it arrived
const TYPES = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv']);
const MB = 1024 * 1024;
const dir = () => { const d = path.join(dataDir(), 'uploads'); fs.mkdirSync(d, { recursive: true }); return d; };
const pub = r => r && ({ id: r.id, videoId: r.video_id, name: r.name, bytes: r.bytes, duration: r.duration, width: r.width, height: r.height, uploadedAt: r.created_at, deletedAfterDays: KEEP_DAYS });

/** The uploaded source file for one of the account's videos, or null. Runs inside the account. */
export function sourceFor(videoId) {
  const r = db.prepare('SELECT file FROM uploads WHERE video_id = ? ORDER BY created_at DESC LIMIT 1').get(String(videoId));
  if (!r) return null;
  const file = path.join(dir(), path.basename(r.file)); // rebuilt from the base name: a stored row can never point outside the folder
  return fs.existsSync(file) ? file : null;
}
export const list = () => db.prepare('SELECT * FROM uploads ORDER BY created_at DESC').all().map(pub);
export const storedBytes = () => db.prepare('SELECT COALESCE(SUM(bytes), 0) b FROM uploads').get().b;
export function remove(id) {
  const r = db.prepare('SELECT * FROM uploads WHERE id = ?').get(String(id));
  if (!r) return false;
  fs.rmSync(path.join(dir(), path.basename(r.file)), { force: true });
  db.prepare('DELETE FROM uploads WHERE id = ?').run(r.id);
  // the spoken words made from the file go with it, unless a newer upload of the same video is still here
  if (!db.prepare('SELECT 1 FROM uploads WHERE video_id = ?').get(r.video_id)) { try { db.prepare('DELETE FROM transcripts WHERE video_id = ?').run(r.video_id); } catch { /* never transcribed */ } }
  return true;
}
/** Delete uploads past their keep time, and any file in the folder no row points to. Returns how many files went. */
export function sweep({ now = Date.now() } = {}) {
  let n = 0;
  const cutoff = new Date(now - KEEP_DAYS * 86400_000).toISOString().slice(0, 19).replace('T', ' ');
  for (const r of db.prepare('SELECT id FROM uploads WHERE created_at < ?').all(cutoff)) if (remove(r.id)) n++;
  const known = new Set(db.prepare('SELECT file FROM uploads').all().map(r => path.basename(r.file)));
  for (const f of fs.readdirSync(dir())) {
    const p = path.join(dir(), f);
    if (known.has(f) || now - fs.statSync(p).mtimeMs < 3600_000) continue; // an hour's grace for an upload still arriving
    fs.rmSync(p, { force: true }); n++;
  }
  return n;
}

async function receive(req, account) {
  assertPlan(account, 'creator', 'Uploading a video to cut into Shorts', upgradeUrl());
  const limits = limitsOf(account);
  const videoId = String(req.query.videoId || '');
  const video = db.prepare('SELECT v.id, v.channel_id, v.is_short, c.kind FROM videos v JOIN channels c ON c.id = v.channel_id WHERE v.id = ?').get(videoId);
  if (!video || video.kind !== 'owned') throw new ApiError('Choose one of your own videos to upload the file for.', 404);
  if (video.is_short) throw new ApiError('This upload is already a Short.', 400);
  const ext = path.extname(String(req.query.name || '')).toLowerCase();
  if (!TYPES.has(ext)) throw new ApiError('Upload the video as an MP4, MOV, M4V, WebM or MKV file.', 415);
  const length = Number(req.headers['content-length']);
  if (!Number.isFinite(length) || length <= 0) throw new ApiError('The upload did not say how large it is.', 411);
  const maxBytes = limits.uploadMb * MB;
  if (length > maxBytes) throw new ApiError(`That file is ${(length / MB / 1024).toFixed(1)} GB. The ${limits.planName} plan takes files up to ${(limits.uploadMb / 1024).toFixed(0)} GB. Export a smaller copy (1080p is plenty for Shorts) and try again.`, 413);
  const replacing = db.prepare('SELECT COALESCE(SUM(bytes), 0) b FROM uploads WHERE video_id = ?').get(videoId).b;
  if (storedBytes() - replacing + length > limits.storageMb * MB) throw new ApiError(`Your uploaded files would pass the ${(limits.storageMb / 1024).toFixed(0)} GB the ${limits.planName} plan stores. Delete an earlier upload first; files are also removed by themselves after ${KEEP_DAYS} days.`, 413);

  const id = crypto.randomBytes(9).toString('hex');
  const final = path.join(dir(), id + ext), part = final + '.part';
  let seen = 0;
  const cap = new Transform({ transform(chunk, _e, cb) { seen += chunk.length; cb(seen > Math.min(length, maxBytes) ? new ApiError('The upload was larger than it said.', 413) : null, chunk); } });
  try {
    await pipeline(req, cap, fs.createWriteStream(part, { flags: 'wx', mode: 0o600 }));
    if (seen !== length) throw new ApiError('The upload was cut off. Try again.', 400);
    // the first bytes must be a real video container, and only then is a media program allowed to open the file
    const head = Buffer.alloc(16); const fd = fs.openSync(part, 'r'); try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
    if (!looksLikeVideo(head)) throw new ApiError('That file does not play as a video. Upload the original video file you published.', 415);
    const { probe } = await import('../services/render.js');
    let info; try { info = await probe(part, { strict: true }); } catch { info = null; }
    const v = info?.video || info?.streams?.find?.(s => s.codec_type === 'video');
    const duration = Number(info?.duration ?? info?.format?.duration);
    if (!v || !(duration >= 5)) throw new ApiError('That file does not play as a video. Upload the original video file you published.', 415);
    if (!info.audio) throw new ApiError('That video has no sound. Shorts are cut around what is said, so upload the version with its audio.', 415);
    if (duration > 4 * 3600) throw new ApiError('Videos longer than four hours are not supported.', 413);
    fs.renameSync(part, final);
    db.transaction(() => {
      for (const old of db.prepare('SELECT id FROM uploads WHERE video_id = ?').all(videoId)) remove(old.id); // one source file per video
      db.prepare('INSERT INTO uploads (id, video_id, channel_id, name, file, bytes, duration, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, videoId, video.channel_id, path.basename(String(req.query.name)).slice(0, 200), path.basename(final), seen, duration, Number(v.width) || null, Number(v.height) || null);
    })();
    db.prepare('DELETE FROM transcripts WHERE video_id = ?').run(videoId); // a new file is transcribed afresh
    return pub(db.prepare('SELECT * FROM uploads WHERE id = ?').get(id));
  } catch (e) {
    fs.rmSync(part, { force: true }); fs.rmSync(final, { force: true });
    throw e;
  }
}

/** Routes for the web app. Mounted before the JSON API so the file body is streamed to disk, never held in memory. */
export function uploadRoutes({ requireAccount, limit }) {
  const r = express.Router();
  const inAccount = fn => async (req, res) => {
    const release = holdAccount(req.account.id);
    try { res.json(await withAccount(req.account.id, () => fn(req))); }
    catch (e) {
      if (!res.headersSent) { if (e.status === 413 || e.status === 415 || e.status === 411) res.setHeader('Connection', 'close'); res.status(e.status && e.status < 600 ? e.status : 500).json({ error: e.status ? e.message : 'The upload could not be saved. Try again.', ...(e.upgrade ? { upgrade: e.upgrade, needs: e.needs, ...(e.adds ? { adds: e.adds } : {}) } : {}) }); }
      if (!e.status) console.error('[uploads]', e);
    } finally { release(); }
  };
  r.put('/api/uploads', requireAccount, limit, inAccount(req => receive(req, req.account)));
  r.get('/api/uploads', requireAccount, limit, inAccount(req => ({ uploads: list(), storedMb: Math.round(storedBytes() / MB), limits: (({ uploadMb, storageMb }) => ({ uploadMb, storageMb }))(limitsOf(req.account)), keptDays: KEEP_DAYS })));
  r.delete('/api/uploads/:id', requireAccount, limit, inAccount(req => ({ deleted: remove(req.params.id) })));
  return r;
}

/** Tell the rest of TubeDesk where a video's source file is: only ever the account's own upload. */
export function installUploads() { accountHooks.sourceFile = videoId => sourceFor(videoId); }
