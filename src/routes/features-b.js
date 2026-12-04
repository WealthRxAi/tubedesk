// Routes for A/B tests on the creator's own videos and chapter suggestions from a stored transcript.
import { Router } from 'express';
import * as ab from '../services/abtests.js';
import * as transcribe from '../services/transcribe.js';
import { suggestChapters } from '../services/chapters.js';
import { getVideo } from '../services/channels.js';

export const featuresB = Router();
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- A/B tests ----------
featuresB.get('/tests', (req, res) => res.json({ tests: req.query.channelId ? ab.list(String(req.query.channelId)) : [], rules: ab.RULES }));
// Nothing starts without confirm: true. Without it the answer is the plan for the test, to show the creator first.
featuresB.post('/tests', w(async (req, res) => {
  const b = req.body || {};
  if (b.confirm !== true) return res.json({ preview: true, ...ab.preview(b).out, next: 'Nothing has started. Send the same request with confirm: true once the creator has agreed.' });
  res.json(await ab.start(b));
}));
featuresB.get('/tests/:id', (req, res) => res.json(ab.get(req.params.id)));
featuresB.post('/tests/:id/stop', w(async (req, res) => res.json(await ab.stop(req.params.id))));
featuresB.get('/tests/:id/thumb/:n', (req, res) => { const f = ab.thumbFile(req.params.id, req.params.n); if (!f) return res.status(404).end(); res.setHeader('Cache-Control', 'private, max-age=300'); res.sendFile(f); });

// ---------- chapters from the transcript (no AI) ----------
featuresB.post('/videos/:id/chapters/suggest', w(async (req, res) => {
  const v = getVideo(req.params.id);
  if (!v) return res.status(404).json({ error: 'That video is not in this account.' });
  let t = transcribe.cached(v.id);
  if (!t && transcribe.sourceFileFor(v.id)) t = await transcribe.transcriptFor(v.id, {});
  if (!t) return res.status(404).json({ error: 'TubeDesk has no transcript for this video yet. Upload the video file on the Shorts screen first.', needsUpload: true });
  const out = suggestChapters(t);
  if (!out.chapters.length) return res.status(422).json({ error: out.reason });
  res.json({ videoId: v.id, ...out, from: t.source === 'whisper' ? 'the video file you uploaded' : 'your YouTube captions' });
}));
