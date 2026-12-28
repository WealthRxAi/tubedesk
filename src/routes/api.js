import { Router } from 'express';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { db, getSetting, setSetting, allSettings, DATA_DIR, dataDir, CLOUD } from '../db.js';
import { quotaToday, quotaHistory, cacheClear, YouTubeError } from '../youtube/client.js';
import { authUrl, consumeState, exchangeCode, fetchEmail, saveTokens, clearTokens, isAuthorized } from '../youtube/oauth.js';
import { connectGoogleChannels } from '../youtube/connect.js';
import { ytGet } from '../youtube/client.js';
import * as ch from '../services/channels.js';
import * as an from '../services/analytics.js';
import * as disc from '../services/discovery.js';
import * as pack from '../services/packaging.js';
import * as com from '../services/comments.js';
import * as coach from '../services/coach.js';
import * as comp from '../services/competitors.js';
import * as misc from '../services/misc.js';
import * as ai from '../services/ai.js';
import * as scores from '../services/scores.js';
import * as stats from '../services/stats.js';
import * as estimate from '../services/estimate.js';
import * as exp from '../services/export.js';
import * as voice from '../services/voice.js';
import * as thumbs from '../services/thumbs.js';
import * as pub from '../services/publish.js';
import * as social from '../services/social.js';
import * as ren from '../services/render.js';
import * as radar from '../services/radar.js';
import * as notifier from '../services/notify.js';
import * as reach from '../services/reach.js';
import * as autopilot from '../services/autopilot.js';
import * as ideas from '../services/ideas.js';
import * as clips from '../services/clips.js';
import * as slots from '../services/slots.js';
import * as portfolio from '../services/portfolio.js';
import * as transcribe from '../services/transcribe.js';
import * as igwatch from '../services/igwatch.js';
import { runDailySnapshot } from '../jobs/scheduler.js';
import { setup } from './setup.js';
import { readFileSync } from 'node:fs';
const PKG_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
import { growth } from './growth.js';
import { desks } from './desks.js';
import { featuresA } from './features-a.js';
import { featuresB } from './features-b.js';
import * as accounts from '../services/accounts.js';
import * as igagent from '../services/igagent.js';

export const api = Router();
api.use(setup); // setup checklist, validated settings, tools/OpenAPI, remote access — and the guard for remote callers
api.use(desks); // agent map, knowledge base, sponsor desk, approval queue
api.use(featuresB); // A/B tests, chapter suggestions
api.use(growth); // outlier index, formulas, thumbnails, ranks, bulk edits, make-a-video, more platforms, phone
api.use(featuresA); // channel lookup, competitor changes, Partner Program forecast, media kit, weekly summary
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const SECRET_KEYS = ['yt_api_key', 'google_client_secret', 'anthropic_api_key', 'ig_access_token', 'notify_webhook_url', 'notify_ntfy_topic', 'tt_client_secret', 'tt_access_token', 'tt_refresh_token', 'elevenlabs_api_key', 'heygen_api_key', 'higgsfield_api_key', 'higgsfield_api_secret'];

// ---------- status & settings ----------
api.get('/status', w(async (req, res) => {
  const s = allSettings();
  res.json({
    configured: { apiKey: !!getSetting('yt_api_key'), oauth: !!(getSetting('google_client_id') && getSetting('google_client_secret')) },
    ai: await ai.status(), quota: quotaToday(), channels: ch.listChannels().length,
    lastSnapshot: s.last_snapshot ? JSON.parse(s.last_snapshot) : null, version: PKG_VERSION, dataDir: CLOUD ? null : DATA_DIR,
  });
}));
api.get('/settings', (req, res) => {
  const s = allSettings();
  for (const k of SECRET_KEYS) if (s[k]) s[k] = '••••' + s[k].slice(-4);
  res.json(s);
});
api.put('/settings', (req, res) => {
  for (const [k, v] of Object.entries(req.body || {})) {
    if (SECRET_KEYS.includes(k) && String(v).startsWith('••••')) continue;
    setSetting(k, v);
  }
  res.json({ ok: true });
});
api.post('/settings/test-key', w(async (req, res) => {
  const r = await ytGet('videoCategories.list', { part: 'snippet', regionCode: 'US' }, { ttl: 0, noCache: true });
  res.json({ ok: true, categories: r.items?.length || 0 });
}));
api.get('/quota', (req, res) => res.json({ today: quotaToday(), history: quotaHistory(14), ai: ai.usage(30) }));
api.post('/cache/clear', (req, res) => res.json({ cleared: cacheClear(req.body?.prefix || '') }));
// Exit cleanly; the macOS LaunchAgent (KeepAlive) or any process manager relaunches with the current code. Local-only like every route.
// Read-only audit export: full catalogue + Analytics for the latest N complete days and the N before, saved under data/exports.
api.get('/export/audit/:id', w(async (req, res) => {
  const audit = await exp.channelAudit(req.params.id, { days: Number(req.query.days || 28), retentionLimit: Number(req.query.retention || 60) });
  const file = req.query.save === '0' ? null : exp.saveAudit(audit, req.query.filename || `${(audit.channel.handle || audit.channel.id).replace(/^@/, '')}-tubedesk-audit.json`);
  res.json({ file, audit });
}));
// ---------- publishing (YouTube uploads, Instagram Reels/images) — built for AI agents: POST, then poll or ?wait=1 ----------
api.get('/publish/status', (req, res) => res.json(pub.status()));
api.get('/publish/jobs', (req, res) => res.json(pub.listJobs({ limit: Number(req.query.limit || 50), platform: req.query.platform || null })));
api.get('/publish/jobs/:id', w(async (req, res) => {
  const job = req.query.wait === '1' ? await pub.waitForJob(req.params.id, Number(req.query.timeout || 600) * 1000) : pub.getJob(req.params.id);
  job ? res.json(job) : res.status(404).json({ error: 'job not found' });
}));
// "publishAt": "best" picks the channel's next best slot (format: "short" | "long" decides which history to use).
function resolveBest(body) {
  if (body?.publishAt !== 'best') return body;
  const channelId = body.channelId || ch.listChannels('owned').find(c => isAuthorized(c.id))?.id;
  if (!channelId) throw new Error('publishAt "best" needs a connected owned channel.');
  const slot = slots.bestSlots(channelId, { format: body.format || null, count: 1 })[0];
  if (!slot) throw new Error('No free slot found in the next 10 days.');
  const { format, ...rest } = body;
  return { ...rest, channelId, privacy: 'private', publishAt: slot.at, _slot: slot }; // YouTube flips it public at publishAt
}
api.post('/publish/youtube', w(async (req, res) => {
  let job;
  try { req.body = resolveBest(req.body || {}); job = pub.publishYouTube(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (req.query.wait === '1' || req.body?.wait === true) job = await pub.waitForJob(job.id, Number(req.query.timeout || 600) * 1000);
  if (req.body._slot) job = { ...job, slot: req.body._slot };
  res.status(job.status === 'failed' ? 502 : 200).json(job);
}));
api.post('/publish/tiktok', w(async (req, res) => {
  let job;
  try { job = pub.publishTikTok(req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (req.query.wait === '1' || req.body?.wait === true) job = await pub.waitForJob(job.id, Number(req.query.timeout || 900) * 1000);
  res.status(job.status === 'failed' ? 502 : 200).json(job);
}));

// ---------- social research: Instagram accounts/hashtags (Business Discovery), TikTok account ----------
api.get('/social/status', (req, res) => res.json(social.status()));
api.get('/social/ig/accounts', (req, res) => res.json(social.listAccounts()));
api.post('/social/ig/accounts', w(async (req, res) => { try { res.json(await social.trackAccount(req.body?.username, { note: req.body?.note })); } catch (e) { res.status(400).json({ error: e.message }); } }));
api.delete('/social/ig/accounts/:username', (req, res) => res.json({ removed: social.untrackAccount(req.params.username) }));
api.post('/social/ig/accounts/:username/sync', w(async (req, res) => res.json(await social.syncAccount(req.params.username))));
api.post('/social/ig/sync', w(async (req, res) => res.json(await social.syncAllAccounts())));
api.get('/social/ig/accounts/:username/media', (req, res) => res.json(social.igOutliers({ days: 3650, minX: 0, limit: Number(req.query.limit || 50), username: req.params.username })));
api.get('/social/ig/lookup', w(async (req, res) => { try { res.json(await social.igDiscover(req.query.username, { limit: Number(req.query.limit || 25) })); } catch (e) { res.status(400).json({ error: e.message }); } }));
api.get('/social/ig/outliers', (req, res) => res.json(social.igOutliers({ days: Number(req.query.days || 90), minX: Number(req.query.minX || 1.5), limit: Number(req.query.limit || 50), username: req.query.username || null, reelsOnly: req.query.reels === '1' })));
api.get('/social/ig/hashtag', w(async (req, res) => { try { res.json(await social.igHashtag(req.query.q, { kind: req.query.kind || 'top', limit: Number(req.query.limit || 50) })); } catch (e) { res.status(400).json({ error: e.message }); } }));
api.get('/social/tiktok/status', (req, res) => res.json(social.tiktokStatus()));
api.get('/social/tiktok/auth-url', (req, res) => { try { res.json(social.tiktokAuthUrl({ channel: req.query.channel || null })); } catch (e) { res.status(400).json({ error: e.message }); } });
// Calls from remote AI apps (through the public listener) carry this header; they may add a brand's first account, not re-point existing ones.
const fromRemote = req => req.headers['x-tubedesk-origin'] === 'remote';
api.post('/social/tiktok/connect', w(async (req, res) => { try { res.json(await social.tiktokConnect(req.body?.code, { channel: req.body?.channel || null, state: req.body?.state || null, remote: fromRemote(req) })); } catch (e) { res.status(400).json({ error: e.message }); } }));
api.post('/social/tiktok/disconnect', (req, res) => { try { const removed = accounts.remove('tiktok', req.body?.account || null); const left = accounts.list('tiktok'); res.json({ removed, connected: left.length > 0, accounts: left }); } catch (e) { res.status(400).json({ error: e.message }); } });
api.get('/social/tiktok/me', w(async (req, res) => res.json(await social.tiktokMe())));
api.post('/social/tiktok/sync', w(async (req, res) => res.json(req.body?.account ? await accounts.withAccount('tiktok', accounts.resolve('tiktok', req.body.account), () => social.tiktokSyncVideos({ max: Number(req.body?.max || 100) })) : await social.tiktokSyncVideos({ max: Number(req.body?.max || 100), all: true }))));
api.get('/social/tiktok/videos', (req, res) => { try { res.json(social.tiktokVideos({ limit: Number(req.query.limit || 50), account: req.query.account || null })); } catch (e) { res.status(400).json({ error: e.message }); } });

// ---------- Instagram + TikTok accounts (one per brand, each linked to a YouTube channel) ----------
api.get('/social-accounts', (req, res) => res.json(accounts.list(req.query.platform || null)));
api.post('/social-accounts/instagram', w(async (req, res) => { try { res.json(await pub.addInstagramAccount({ token: req.body?.token, channel: req.body?.channel || null, remote: fromRemote(req) })); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } }));
api.post('/social-accounts/:platform/:account/link', (req, res) => { try { res.json(accounts.link(req.params.platform, req.params.account, req.body?.channel || null, { onlyIfFree: fromRemote(req) })); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } });
api.post('/social-accounts/:platform/:account/default', (req, res) => { try { res.json(accounts.setDefault(req.params.platform, req.params.account)); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } });
api.delete('/social-accounts/:platform/:account', (req, res) => { try { res.json({ removed: accounts.remove(req.params.platform, req.params.account) }); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } });

// Instagram agent: research → strategy → script → fact check → reel → frame check → cover + caption → post, replies, learning loop
api.get('/igagent', (req, res) => res.json(igagent.status()));
api.get('/igagent/runs', (req, res) => res.json(igagent.runs({ account: req.query.account || null, limit: Math.min(200, Number(req.query.limit || 30)) })));
api.get('/igagent/runs/:id', (req, res) => { const r = igagent.run(Number(req.params.id)); r ? res.json(r) : res.status(404).json({ error: 'run not found' }); });
api.post('/igagent/runs/:id/caption', (req, res) => res.json(igagent.setCaption(req.params.id, (req.body || {}).caption)));
api.post('/igagent/runs/:id/cancel', (req, res) => res.json(igagent.cancel(req.params.id)));
api.post('/igagent/runs/:id/rerender', w(async (req, res) => res.json(await igagent.rerender(req.params.id, { edits: (req.body || {}).edits || [] }))));
api.put('/igagent/accounts/:account', (req, res) => res.json(igagent.configure(req.params.account, req.body || {})));
api.post('/igagent/accounts/:account/profile', w(async (req, res) => res.json(await igagent.refreshProfile(req.params.account))));
api.post('/igagent/run', w(async (req, res) => {
  const { account = null, wait = false, force = true, brief = null } = req.body || {};
  const p = account ? igagent.makeReel(account, { force, brief }) : igagent.daily();
  if (wait) return res.json(await p);
  p.catch(e => console.error('[igagent]', e.message));
  res.status(202).json({ started: true, account: account || 'all', next: 'GET /api/igagent/runs to follow it (each stage is logged)' });
}));
api.post('/igagent/review', w(async (req, res) => res.json(await igagent.review())));
api.post('/igagent/replies', w(async (req, res) => res.json(req.body?.account ? await igagent.replyFor(req.body.account) : await igagent.tick())));
api.get('/igagent/replies', (req, res) => res.json(igagent.replies({ account: req.query.account || null, limit: Math.min(500, Number(req.query.limit || 50)) })));

api.post('/publish/instagram', w(async (req, res) => {
  let job;
  await pub.adoptLegacyInstagram().catch(() => null);
  // Instagram has no scheduling API: a future publishAt (or "best") goes into TubeDesk's publish queue.
  if (req.body?.publishAt) {
    try {
      const v = pub.validateInstagram(req.body);
      const brand = accounts.resolve('instagram', v.account)?.channel_id || ch.listChannels('owned')[0]?.id || null;
      let at = req.body.publishAt, slot = null;
      if (at === 'best') { slot = brand ? slots.bestSlots(brand, { format: 'short', count: 1 })[0] : null; at = slot?.at || new Date(Date.now() + 3600e3).toISOString(); }
      if (Number.isNaN(Date.parse(at))) throw new Error('publishAt must be an ISO-8601 date-time or "best".');
      const { publishAt, wait, ...params } = req.body;
      return res.json({ queued: clips.enqueue({ platform: 'instagram', channelId: brand, params: { ...params, account: v.account }, runAt: at, publishAt: at }), slot });
    } catch (e) { return res.status(400).json({ error: e.message }); }
  }
  try { job = pub.publishInstagram(req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (req.query.wait === '1' || req.body?.wait === true) job = await pub.waitForJob(job.id, Number(req.query.timeout || 900) * 1000);
  res.status(job.status === 'failed' ? 502 : 200).json(job);
}));
api.post('/publish/instagram/test', w(async (req, res) => res.json(await pub.instagramTest())));
api.post('/publish/instagram/refresh-token', w(async (req, res) => { const all = await pub.refreshInstagramToken({ force: true, all: true }); res.json({ ...(all[0] || { refreshed: false, reason: 'not configured' }), accounts: all }); }));
// Machine-readable contract so any model can publish without reading the source.
api.get('/publish/schema', (req, res) => res.json(PUBLISH_SCHEMA));
/** Every registered /api route, read from the router itself, so the guide can never miss one. */
export function routeList() {
  const out = [];
  const walk = (stack, prefix = '') => {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) out.push(`${m.toUpperCase().padEnd(6)} /api${prefix}${l.route.path}`);
      else if (l.handle?.stack) walk(l.handle.stack, prefix);
    }
  };
  walk(api.stack);
  return [...new Set(out)];
}
api.get('/agent', (req, res) => res.type('text/plain').send(AGENT_GUIDE + `

ALL ROUTES (generated from the server — every one is callable with tubedesk_api or plain HTTP on this Mac)
${routeList().map(r => '  ' + r).join('\n')}
`));
// The Claude plugin (skills + this machine's MCP server), zipped on the fly for the Claude desktop app.
api.get('/plugin/download', (req, res) => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'plugin');
  if (!fs.existsSync(path.join(dir, '.claude-plugin', 'plugin.json'))) return res.status(404).json({ error: 'plugin folder missing — update TubeDesk' });
  for (const f of ['server.js', 'tools.js']) fs.copyFileSync(path.join(dir, '..', 'mcp', f), path.join(dir, 'mcp', f)); // always ship the current MCP server
  const zip = spawn('zip', ['-qr', '-', '.', '-x', '*.DS_Store'], { cwd: dir });
  res.setHeader('content-type', 'application/zip');
  res.setHeader('content-disposition', 'attachment; filename="tubedesk.plugin"');
  zip.stdout.pipe(res);
  zip.on('error', e => { if (!res.headersSent) res.status(500).json({ error: 'zip not available: ' + e.message }); else res.end(); });
});

// ---------- media pipeline (ffmpeg): render a JSON timeline, transcode presets, probe, speech segments, caption timing ----------
api.get('/render/status', (req, res) => res.json({ ...ren.toolStatus(), presets: ren.PRESETS, jobs: ren.listJobs(10) }));
api.get('/render/schema', (req, res) => res.json(ren.TIMELINE_SCHEMA));
api.get('/render/jobs', (req, res) => res.json(ren.listJobs(Number(req.query.limit || 50))));
api.get('/render/jobs/:id', w(async (req, res) => { const j = req.query.wait === '1' ? await ren.waitForJob(req.params.id, Number(req.query.timeout || 1200) * 1000) : ren.getJob(req.params.id); j ? res.json(j) : res.status(404).json({ error: 'job not found' }); }));
api.post('/render', w(async (req, res) => {
  let job; try { job = ren.render(req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (req.query.wait === '1' || req.body?.wait === true) job = await ren.waitForJob(job.id, Number(req.query.timeout || 1200) * 1000);
  res.status(job.status === 'failed' ? 502 : 200).json(job);
}));
api.post('/media/transcode', w(async (req, res) => {
  let job; try { job = ren.transcode(req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (req.query.wait === '1' || req.body?.wait === true) job = await ren.waitForJob(job.id, Number(req.query.timeout || 1200) * 1000);
  res.status(job.status === 'failed' ? 502 : 200).json(job);
}));
api.post('/media/probe', w(async (req, res) => res.json(await ren.probe(req.body?.file))));
api.post('/media/frame', w(async (req, res) => res.json(await ren.frame(req.body || {}))));
api.post('/media/segments', w(async (req, res) => res.json(await ren.speechSegments(req.body?.file, { noiseDb: req.body?.noiseDb, minPause: req.body?.minPause }))));

// ---- Voiceover (ElevenLabs) ----
api.get('/media/voiceover/status', w(async (req, res) => res.json(voice.status())));
api.get('/media/voiceover/voices', w(async (req, res) => res.json(voice.provider(req.query.provider) === 'heygen' ? await voice.heygenVoices() : await voice.listVoices())));
api.get('/media/voiceover/quota', w(async (req, res) => res.json(voice.provider(req.query.provider) === 'heygen' ? await voice.heygenQuota() : await voice.subscription())));
api.get('/media/voiceover', w(async (req, res) => res.json(voice.listVoiceovers(Number(req.query.limit || 50)))));
api.get('/media/voiceover/:id', w(async (req, res) => { const v = voice.getVoiceover(req.params.id); if (!v) return res.status(404).json({ error: 'not found' }); res.json(v); }));
api.post('/media/voiceover', w(async (req, res) => res.json(await voice.speak(req.body || {}))));
api.delete('/publish/instagram/media/:id', w(async (req, res) => { if (req.headers['x-tubedesk-origin'] === 'remote') return res.status(403).json({ error: 'Deleting posts is done on the Mac.' }); res.json(await pub.deleteInstagramMedia(req.params.id, { account: req.query.account || null })); }));
// HeyGen avatar videos (the owner's own avatar speaking a script, or lip-syncing to an audio file)
api.get('/media/avatar/looks', w(async (req, res) => res.json(await (await import('../services/avatar.js')).looks({ ownership: req.query.ownership || 'private', type: req.query.type || null }))));
api.get('/media/avatar', w(async (req, res) => res.json((await import('../services/avatar.js')).list(Number(req.query.limit || 20)))));
api.get('/media/avatar/:id', w(async (req, res) => { const av = await import('../services/avatar.js'); res.json(req.query.refresh === '1' || req.query.wait === '1' ? (req.query.wait === '1' ? await av.poll(req.params.id) : await av.refresh(req.params.id)) : av.get(req.params.id) || { error: 'not found' }); }));
api.post('/media/avatar', w(async (req, res) => res.json(await (await import('../services/avatar.js')).create({ ...(req.body || {}), wait: req.query.wait === '1' || req.body?.wait === true }))));
api.post('/media/voiceover/short', w(async (req, res) => {
  const out = await voice.shortFromScript(req.body || {});
  if (req.body?.render) { const job = ren.render(out.timeline); out.job = req.query.wait === '1' ? await ren.waitForJob(job.id) : job; }
  res.json(out);
}));

// ---- Thumbnail maker ----
api.get('/media/thumbnails/status', w(async (req, res) => res.json(thumbs.status())));
api.get('/media/thumbnails', w(async (req, res) => res.json(thumbs.listSets(Number(req.query.limit || 20)))));
api.get('/media/thumbnails/:id', w(async (req, res) => { const s = thumbs.getSet(req.params.id); if (!s) return res.status(404).json({ error: 'not found' }); res.json(s); }));
api.post('/media/thumbnails', w(async (req, res) => res.json(await thumbs.makeSet(req.body || {}))));
api.post('/media/thumbnails/compose', w(async (req, res) => res.json(await thumbs.compose(req.body || {}))));
api.post('/media/thumbnails/ai', w(async (req, res) => res.json(await thumbs.hfImage(req.body || {}))));
api.get('/media/thumbnails/:id/file/:n', w(async (req, res) => { const s = thumbs.getSet(req.params.id); const c = s?.candidates[Number(req.params.n)]; if (!c) return res.status(404).end(); res.sendFile(c.file); }));

api.post('/media/captions', w(async (req, res) => {
  const { file, script, srt, maxWords } = req.body || {};
  if (srt) return res.json({ groups: ren.parseSrtGroups(srt) });
  if (!Array.isArray(script)) return res.status(400).json({ error: 'script[] (one line per spoken sentence/pause) and file are required, or srt text.' });
  const segs = await ren.speechSegments(file, { noiseDb: req.body?.noiseDb, minPause: req.body?.minPause });
  const timed = ren.timeScript(script, segs.segments);
  res.json({ segments: segs.segments, lines: timed.lines, words: timed.words, groups: ren.groupWords(timed.words, { maxWords: maxWords || 4 }) });
}));

api.post('/system/restart', (req, res) => { res.json({ restarting: true }); setTimeout(() => process.exit(0), 300); });
api.post('/snapshot/run', w(async (req, res) => res.json(await runDailySnapshot({ log: () => {} }))));

// ---------- OAuth ----------
api.get('/oauth/url', (req, res) => res.json({ url: authUrl() }));

// ---------- channels ----------
api.get('/channels', (req, res) => res.json(ch.listChannels(req.query.kind || null)));
api.post('/channels', w(async (req, res) => {
  const c = await ch.addChannel(req.body.input, req.body.kind || 'owned');
  await ch.syncVideos(c.id, { maxVideos: Number(req.body.maxVideos || 200) });
  res.json(ch.getChannel(c.id));
}));
api.get('/channels/:id', (req, res) => { const c = ch.getChannel(req.params.id); c ? res.json(c) : res.status(404).json({ error: 'not found' }); });
api.delete('/channels/:id', (req, res) => res.json({ removed: ch.removeChannel(req.params.id) }));
api.post('/channels/:id/kind', (req, res) => res.json(ch.setKind(req.params.id, req.body.kind)));
api.post('/channels/:id/disconnect', (req, res) => { clearTokens(req.params.id); res.json(ch.getChannel(req.params.id)); });
api.post('/channels/:id/sync', w(async (req, res) => {
  await ch.refreshChannel(req.params.id, { force: true });
  res.json(await ch.syncVideos(req.params.id, { maxVideos: Number(req.body?.maxVideos || 500), force: !!req.body?.force }));
}));
api.get('/channels/:id/videos', (req, res) => res.json(ch.listVideos(req.params.id, { ...req.query, limit: Number(req.query.limit || 200), offset: Number(req.query.offset || 0) })));
api.get('/channels/:id/history', (req, res) => res.json(ch.channelHistory(req.params.id, Number(req.query.days || 90))));
api.get('/channels/:id/report-card', (req, res) => res.json(comp.reportCard(req.params.id)));
api.get('/channels/:id/forecast', (req, res) => res.json(comp.forecast(req.params.id, { days: Number(req.query.days || 90) })));
api.get('/channels/:id/health', (req, res) => res.json(pack.channelHealth(req.params.id)));
api.get('/channels/:id/segments', (req, res) => res.json(an.performanceSegments(req.params.id)));
api.get('/channels/:id/publish-slots', (req, res) => res.json(an.publishSlots(req.params.id)));
api.get('/channels/:id/backup', (req, res) => {
  res.setHeader('Content-Disposition', `attachment; filename="tubedesk-backup-${req.params.id}.json"`);
  res.json(misc.channelBackup(req.params.id));
});
api.get('/channels/:id/export/videos.csv', (req, res) => {
  const { videos } = ch.listVideos(req.params.id, { limit: 5000 });
  res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', `attachment; filename="videos-${req.params.id}.csv"`);
  res.send(misc.toCsv(videos.map(v => ({ id: v.id, title: v.title, published_at: v.published_at, format: v.is_short ? 'short' : 'long', duration_sec: v.duration_sec, views: v.view_count, likes: v.like_count, comments: v.comment_count, tags: v.tags.join('|'), url: 'https://youtu.be/' + v.id }))));
});
api.get('/channels/:id/playlists', w(async (req, res) => res.json(await misc.listPlaylists(req.params.id, { owned: req.query.owned === '1' }))));
api.post('/channels/:id/playlists', w(async (req, res) => res.json(await misc.createPlaylist(req.params.id, req.body))));
api.post('/channels/:id/playlists/:pid/items', w(async (req, res) => res.json(await misc.addToPlaylist(req.params.id, req.params.pid, req.body.videoId))));
api.get('/playlists/:pid/items', w(async (req, res) => res.json(await misc.playlistItems(req.params.pid, req.query.channelId || null))));

// ---------- videos ----------
api.get('/videos/:id', w(async (req, res) => {
  let v = ch.getVideo(req.params.id);
  if (!v) { const [f] = await ch.fetchVideosByIds([req.params.id]); if (!f) return res.status(404).json({ error: 'not found' }); v = f; }
  res.json({ ...v, history: ch.videoHistory(req.params.id, 365), metadataHistory: ch.metadataHistory(req.params.id), format: disc.formatLabel(v.title) });
}));
api.get('/videos/:id/checklist', (req, res) => res.json(pack.optimizationChecklist(req.params.id)));
api.get('/videos/:id/age-comparison', (req, res) => { const v = ch.getVideo(req.params.id); res.json(v ? an.uploadAgeComparison(v.channel_id, req.params.id) : null); });
api.get('/videos/:id/similar', w(async (req, res) => res.json(await disc.similarVideos(req.params.id, { country: req.query.country || getSetting('default_country', 'US') }))));
api.get('/videos/lookup/:id', w(async (req, res) => { const [v] = await ch.fetchVideosByIds([req.params.id]); res.json(v || null); }));

// ---------- owner analytics ----------
api.get('/analytics/:id/overview', w(async (req, res) => res.json(await an.overview(req.params.id, Number(req.query.days || 28)))));
api.get('/analytics/:id/fix-results', w(async (req, res) => res.json({ results: await (await import('../services/results.js')).fixResults(req.params.id) })));
api.get('/analytics/:id/revenue', w(async (req, res) => res.json(await an.revenue(req.params.id, Number(req.query.days || 28)))));
api.get('/analytics/:id/top', w(async (req, res) => res.json(await an.topVideos(req.params.id, Number(req.query.days || 28)))));
api.get('/analytics/:id/retention/:vid', w(async (req, res) => res.json(await an.retention(req.params.id, req.params.vid))));
api.get('/analytics/:id/traffic', w(async (req, res) => res.json(await an.trafficSources(req.params.id, Number(req.query.days || 28)))));
api.get('/analytics/:id/geo', w(async (req, res) => res.json(await an.geography(req.params.id, Number(req.query.days || 28)))));
api.get('/analytics/:id/demographics', w(async (req, res) => res.json(await an.demographics(req.params.id, Number(req.query.days || 28)))));
api.get('/analytics/:id/devices', w(async (req, res) => res.json(await an.devices(req.params.id, Number(req.query.days || 28)))));
api.get('/analytics/:id/subscribers', w(async (req, res) => res.json(await an.subscribers(req.params.id, Number(req.query.days || 90)))));
api.get('/analytics/:id/watch-hours', w(async (req, res) => res.json(await an.watchHours(req.params.id))));
api.get('/analytics/:id/content-types', w(async (req, res) => res.json(await an.contentTypeBreakdown(req.params.id, Number(req.query.days || 28)))));
api.post('/analytics/:id/studio-import', w(async (req, res) => res.json(misc.importStudioCsv(req.params.id, req.body.csv, req.body.period || ''))));
api.get('/analytics/:id/studio', (req, res) => res.json(misc.studioData(req.params.id)));

// ---------- discovery ----------
api.get('/keywords/explore', w(async (req, res) => res.json(await disc.keywordExplore(req.query.q, { country: req.query.country || getSetting('default_country', 'US'), deep: req.query.deep !== '0' }))));
api.get('/keywords/competition', w(async (req, res) => res.json(await disc.keywordCompetition(req.query.q, { country: req.query.country || getSetting('default_country', 'US') }))));
api.get('/keywords/rising', w(async (req, res) => res.json(await disc.risingSuggestions(req.query.q, { country: req.query.country || getSetting('default_country', 'US') }))));
api.get('/keywords/history', (req, res) => res.json(disc.keywordHistory(req.query.q, req.query.country || getSetting('default_country', 'US'))));
api.get('/outliers/local', (req, res) => {
  const ids = String(req.query.channels || '').split(',').filter(Boolean);
  res.json(disc.localOutliers(ids, { format: req.query.format || 'long', minX: Number(req.query.minX || 2), days: Number(req.query.days || 365) }));
});
api.get('/outliers/search', w(async (req, res) => res.json(await disc.searchOutliers(req.query.q, { country: req.query.country || getSetting('default_country', 'US'), publishedWithinDays: Number(req.query.days || 90), maxSubscribers: req.query.maxSubs ? Number(req.query.maxSubs) : null, format: req.query.format || 'all', order: req.query.order || 'viewCount' }))));
api.get('/trending', w(async (req, res) => res.json(await disc.trending({ country: req.query.country || getSetting('default_country', 'US'), categoryId: req.query.category || '' }))));
api.get('/categories', w(async (req, res) => res.json(await disc.categories(req.query.country || getSetting('default_country', 'US')))));
api.get('/channels/:id/similar-channels', w(async (req, res) => res.json(await disc.similarChannels(req.params.id, { country: req.query.country || getSetting('default_country', 'US'), limit: Number(req.query.limit || 25), queries: Number(req.query.queries || 3) }))));
api.get('/niche/channels', w(async (req, res) => res.json(await disc.nicheChannels(req.query.q, { country: req.query.country || getSetting('default_country', 'US') }))));
api.post('/titles/patterns', (req, res) => res.json(disc.titlePatterns(req.body.titles || [])));

// ---------- competitors & alerts ----------
api.get('/competitors/:owned', (req, res) => res.json(comp.listCompetitors(req.params.owned)));
api.post('/competitors/:owned', w(async (req, res) => res.json(await comp.addCompetitor(req.params.owned, req.body.input, req.body.note || ''))));
api.delete('/competitors/:owned/:cid', (req, res) => res.json({ removed: comp.removeCompetitor(req.params.owned, req.params.cid) }));
api.get('/competitors/:owned/compare', (req, res) => res.json(comp.compare(req.params.owned, Number(req.query.days || 30))));
api.get('/competitors/:owned/feed', (req, res) => res.json(comp.uploadFeed(req.params.owned, { days: Number(req.query.days || 14) })));
api.post('/competitors/:owned/refresh', w(async (req, res) => res.json(await comp.refreshAll(req.params.owned))));
api.get('/alerts/:owned', (req, res) => res.json(comp.listAlerts(req.params.owned, { unreadOnly: req.query.unread === '1' })));
api.post('/alerts/:owned/read-all', (req, res) => res.json({ updated: comp.markAllRead(req.params.owned) }));
api.post('/alerts/read/:id', (req, res) => res.json({ updated: comp.markRead(req.params.id) }));

// ---------- packaging ----------
api.post('/packaging/title/analyze', (req, res) => res.json(pack.analyzeTitle(req.body.title, { keyword: req.body.keyword || '' })));
api.post('/packaging/description/analyze', (req, res) => res.json(pack.analyzeDescription(req.body.description, { keyword: req.body.keyword || '' })));
api.post('/packaging/chapters/validate', (req, res) => res.json(pack.validateChapters(req.body.text)));
api.post('/packaging/tags', w(async (req, res) => res.json(await pack.suggestTags({ ...req.body, country: req.body.country || getSetting('default_country', 'US') }))));
api.post('/packaging/titles/generate', w(async (req, res) => res.json(await pack.generateTitles(req.body))));
api.post('/packaging/description/generate', w(async (req, res) => res.json(await pack.generateDescription(req.body))));
api.post('/packaging/thumbnail/critique', w(async (req, res) => res.json(await pack.critiqueThumbnail(req.body))));
api.post('/packaging/translate', w(async (req, res) => res.json(await pack.translateMetadata(req.body))));
api.post('/packaging/ab-plan', w(async (req, res) => res.json(await pack.abTestPlan(req.body))));
api.post('/packaging/hook', w(async (req, res) => res.json(await pack.hookReview(req.body))));
api.get('/packaging/staged/:channel', (req, res) => res.json(pack.listStaged(req.params.channel, req.query.status || 'staged')));
api.post('/packaging/staged', (req, res) => res.json(pack.stageEdit(req.body)));
api.delete('/packaging/staged/:id', (req, res) => res.json({ discarded: pack.discardStaged(req.params.id) }));
api.post('/packaging/apply/:channel/:video', w(async (req, res) => res.json(await pack.applyStaged(req.params.channel, req.params.video))));
// hosted: put back the thumbnail that was live before TubeDesk's last change (the guard fills in the saved image)
api.post('/packaging/thumbnail/restore', w(async (req, res) => {
  if (!CLOUD || !req.body.restore) return res.status(404).json({ error: 'Not available.' });
  const prev = req.body.imagePath;
  const out = await pack.setThumbnail(req.body.channelId, req.body.videoId, prev);
  try { fs.rmSync(prev, { force: true }); } catch { /* */ }
  res.json({ restored: true, ...out });
}));
api.post('/packaging/thumbnail/set', w(async (req, res) => {
  const { channelId, videoId, imagePath, imageUrl } = req.body;
  const file = imagePath || await pack.downloadImage(imageUrl);
  res.json(await pack.setThumbnail(channelId, videoId, file));
}));
api.post('/packaging/thumbnail/upload', w(async (req, res) => {
  // body: { dataUrl, name }
  const m = /^data:(image\/\w+);base64,(.+)$/.exec(req.body.dataUrl || '');
  if (!m) return res.status(400).json({ error: 'dataUrl required' });
  const dir = path.join(dataDir(), 'thumbs'); fs.mkdirSync(dir, { recursive: true });
  const ext = m[1] === 'image/png' ? '.png' : '.jpg';
  const file = path.join(dir, `${Date.now()}-${(req.body.name || 'thumb').replace(/[^\w.-]/g, '_')}${ext}`);
  fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
  res.json({ path: file, url: '/data/thumbs/' + path.basename(file) });
}));

// ---------- comments ----------
api.get('/comments', w(async (req, res) => {
  const threads = await com.fetchThreads({ videoId: req.query.video || null, channelId: req.query.channel || null, ownerChannelId: req.query.owner || req.query.channel || null, maxPages: Number(req.query.pages || 3), order: req.query.order || 'time', searchTerms: req.query.search || '' });
  const filtered = com.filterThreads(threads, { filter: req.query.filter || 'all', q: req.query.q || '' });
  res.json({ total: threads.length, shown: filtered.length, threads: filtered, terms: com.termFrequencies(threads.map(t => t.text)), questionClusters: com.clusterQuestions(threads) });
}));
api.post('/comments/ai-clusters', w(async (req, res) => res.json(await com.aiClusterQuestions(req.body.threads || [], req.body.channelContext || ''))));
api.post('/comments/reply-drafts', w(async (req, res) => res.json(await com.replyDrafts(req.body.thread, { channelContext: req.body.channelContext || '' }))));
api.post('/comments/reply', w(async (req, res) => res.json(await com.postReply(req.body.channelId, req.body.parentId, req.body.text))));

// ---------- change log: every change TubeDesk made on YouTube, newest first ----------
api.get('/changes', w(async (req, res) => res.json({ changes: (await import('../services/changelog.js')).listChanges({ limit: req.query.limit, channelId: req.query.channelId || null }) })));
api.post('/comments/giveaway', (req, res) => res.json(com.pickWinner(req.body.threads || [], req.body)));
api.get('/comments/templates', (req, res) => res.json(com.templates.list()));
api.post('/comments/templates', (req, res) => res.json({ id: com.templates.create(req.body.name, req.body.body) }));
api.put('/comments/templates/:id', (req, res) => res.json({ updated: com.templates.update(req.params.id, req.body.name, req.body.body) }));
api.delete('/comments/templates/:id', (req, res) => res.json({ removed: com.templates.remove(req.params.id) }));

// ---------- AI coach & production ----------
api.get('/coach/:id/context', (req, res) => res.json({ context: coach.channelContext(req.params.id) }));
api.post('/coach/:id/ask', w(async (req, res) => res.json(await coach.coach(req.params.id, req.body.question, { mode: req.body.mode || 'quick', extra: req.body.extra || '' }))));
api.post('/coach/:id/ideas', w(async (req, res) => res.json(await coach.dailyIdeas(req.params.id, req.body))));
api.post('/coach/idea-generator', w(async (req, res) => res.json(await coach.ideaGenerator(req.body))));
api.post('/coach/:id/audit', w(async (req, res) => res.json(await coach.audit(req.params.id))));
api.post('/coach/:id/weekly-plan', w(async (req, res) => res.json(await coach.weeklyPlan(req.params.id, req.body))));
api.post('/coach/:id/beginner', w(async (req, res) => res.json(await coach.beginnerNextSteps(req.params.id))));
api.post('/coach/validate-idea', w(async (req, res) => res.json(await coach.validateIdea(req.body))));
api.get('/coach/lessons', (req, res) => res.json(coach.LESSONS));
api.get('/transcript/:channel/:video', w(async (req, res) => res.json(await coach.ownedTranscript(req.params.channel, req.params.video))));
api.post('/transcript/parse', (req, res) => res.json({ segments: coach.parseSrt(req.body.srt || ''), text: coach.srtToText(req.body.srt || '') }));
api.post('/production/chapters', w(async (req, res) => res.json(await coach.chaptersFromTranscript(req.body))));
api.post('/production/clips', w(async (req, res) => res.json(await coach.clipMoments(req.body))));
api.post('/production/script', w(async (req, res) => res.json(await coach.scriptWriter(req.body))));
api.post('/production/repurpose', w(async (req, res) => res.json(await coach.repurpose(req.body))));
api.post('/production/score-script', w(async (req, res) => res.json(await coach.scoreScript(req.body))));
api.get('/safety-checklist', (req, res) => res.json(misc.SAFETY_CHECKLIST));

// ---------- boards, blueprints, saved, calculators ----------
api.get('/boards/:channel', (req, res) => res.json(misc.boards.list(req.params.channel)));
api.post('/boards/:channel', (req, res) => res.json({ id: misc.boards.create(req.params.channel, req.body.name) }));
api.delete('/boards/id/:id', (req, res) => res.json({ removed: misc.boards.remove(req.params.id) }));
api.get('/boards/id/:id/items', (req, res) => res.json(misc.boards.items(req.params.id)));
api.post('/boards/id/:id/items', (req, res) => res.json({ id: misc.boards.addItem(req.params.id, req.body.kind, req.body.ref, req.body.note || '') }));
api.put('/boards/items/:id', (req, res) => res.json({ updated: misc.boards.updateNote(req.params.id, req.body.note) }));
api.delete('/boards/items/:id', (req, res) => res.json({ removed: misc.boards.removeItem(req.params.id) }));
api.get('/blueprints/:channel', (req, res) => res.json(misc.blueprints.list(req.params.channel)));
api.post('/blueprints/:channel', (req, res) => res.json({ id: misc.blueprints.create(req.params.channel, req.body) }));
api.put('/blueprints/id/:id', (req, res) => res.json({ updated: misc.blueprints.update(req.params.id, req.body) }));
api.delete('/blueprints/id/:id', (req, res) => res.json({ removed: misc.blueprints.remove(req.params.id) }));
api.get('/saved/:channel', (req, res) => res.json(misc.saved.list(req.params.channel, req.query.kind || null)));
api.post('/saved/:channel', (req, res) => res.json({ id: misc.saved.create(req.params.channel, req.body.kind, req.body.title, req.body.body) }));
api.delete('/saved/id/:id', (req, res) => res.json({ removed: misc.saved.remove(req.params.id) }));
api.get('/calc/rpm-bands', (req, res) => res.json(misc.RPM_BANDS));
api.post('/calc/earnings', (req, res) => res.json(misc.earningsScenario(req.body)));
api.post('/calc/valuation', (req, res) => res.json(misc.valuationScenario(req.body)));
api.post('/export/csv', (req, res) => { res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', `attachment; filename="${(req.body.name || 'export').replace(/[^\w.-]/g, '_')}.csv"`); res.send(misc.toCsv(req.body.rows || [], req.body.columns || null)); });

// ---------- scores & demand index ----------
api.get('/scores/video/:id', (req, res) => { const s = scores.videoScore(req.params.id); s ? res.json(s) : res.status(404).json({ error: 'not synced' }); });
api.get('/scores/channel/:id', (req, res) => { const s = scores.channelScore(req.params.id); s ? res.json(s) : res.status(404).json({ error: 'not found' }); });
api.get('/scores/channel/:id/videos', (req, res) => res.json(scores.videoScoresForChannel(req.params.id)));
api.get('/keywords/demand', w(async (req, res) => res.json(await scores.demandIndex(req.query.q, { country: req.query.country || getSetting('default_country', 'US') }))));

// ---------- virality radar: pre-publish score, calibration against your own history, live breakout watch ----------
api.get('/radar/axes', (req, res) => res.json(radar.axesInfo()));
api.post('/radar/score', w(async (req, res) => res.json(await radar.scoreIdea(req.body || {}))));
api.get('/radar/video/:id', (req, res) => { const r = radar.scoreExisting(req.params.id); r ? res.json(r) : res.status(404).json({ error: 'video not synced' }); });
api.get('/radar/model/:channel', (req, res) => res.json({ current: radar.currentModel(req.params.channel), history: radar.listModels(req.params.channel) }));
api.post('/radar/calibrate/:channel', w(async (req, res) => {
  if (!ch.getChannel(req.params.channel)) return res.status(404).json({ error: 'unknown channel' });
  const b = req.body || {};
  let job = radar.startCalibration(req.params.channel, { useAI: b.ai !== false, ...(b.aiLimit !== undefined ? { aiLimit: Number(b.aiLimit) } : {}), ...(b.minAgeDays !== undefined ? { minAgeDays: Number(b.minAgeDays) } : {}) });
  if (req.query.wait === '1' || b.wait === true) job = await radar.waitJob(job.id, Number(req.query.timeout || 1800) * 1000);
  else job = radar.getJob(job.id);
  res.status(job.status === 'failed' ? 400 : 200).json(job);
}));
api.get('/radar/jobs/:id', w(async (req, res) => { const j = req.query.wait === '1' ? await radar.waitJob(req.params.id, Number(req.query.timeout || 600) * 1000) : radar.getJob(req.params.id); j ? res.json(j) : res.status(404).json({ error: 'job not found (jobs live in memory until restart; models persist)' }); }));
api.get('/radar/watch/:channel', (req, res) => res.json(radar.watchBoard(req.params.channel, { includeInactive: req.query.all !== '0' })));
api.post('/radar/watch/run', w(async (req, res) => res.json(await radar.watchTick())));
api.get('/radar/curve/:video', (req, res) => { const c = radar.watchCurve(req.params.video); c ? res.json(c) : res.status(404).json({ error: 'video is not on the radar watch' }); });
api.get('/radar/history/:channel', (req, res) => res.json(radar.history(req.params.channel, { limit: Number(req.query.limit || 100) })));
api.post('/radar/scores/:id/link', (req, res) => res.json({ updated: radar.linkScore(req.params.id, req.body?.videoId || null) }));

// ---------- phone alerts ----------
api.get('/notify/config', (req, res) => { const c = notifier.config(); res.json({ ...c, ntfyTopic: c.ntfyTopic ? '••••' + c.ntfyTopic.slice(-4) : '', webhookUrl: c.webhookUrl ? '••••' + c.webhookUrl.slice(-6) : '', channels: notifier.channelsConfigured(c), defaultKinds: notifier.DEFAULT_KINDS, quietNow: notifier.inQuietHours() }); });
api.post('/notify/test', w(async (req, res) => res.json(await notifier.test())));
api.post('/notify/setup', w(async (req, res) => res.json(await notifier.setupPhone())));
api.get('/notify/log', (req, res) => res.json(notifier.log(Number(req.query.limit || 50))));

// ---------- impressions + CTR (YouTube Reporting API reach reports) ----------
api.get('/reach/:channel', (req, res) => res.json(reach.channelSummary(req.params.channel, { days: Number(req.query.days || 28) })));
api.post('/reach/:channel/sync', w(async (req, res) => res.json(await reach.syncChannel(req.params.channel))));
api.get('/reach/video/:id', (req, res) => res.json(reach.videoReach(req.params.id) || { impressions: null, ctr: null }));

// ---------- radar autopilot ----------
api.get('/autopilot/:channel', (req, res) => res.json({ settings: autopilot.settings(), actions: autopilot.listActions(req.params.channel, Number(req.query.limit || 50)) }));
api.get('/autopilot/diagnose/:video', (req, res) => { const v = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.video); v ? res.json(autopilot.diagnose(v, { paceIndex: db.prepare('SELECT idx FROM radar_watch WHERE video_id = ?').get(v.id)?.idx ?? null })) : res.status(404).json({ error: 'video not synced' }); });
api.post('/autopilot/run/:video', w(async (req, res) => res.json(await autopilot.runForVideo(req.params.video, { force: req.body?.force !== false, paceIndex: db.prepare('SELECT idx FROM radar_watch WHERE video_id = ?').get(req.params.video)?.idx ?? null }))));
api.post('/autopilot/actions/:id/approve', w(async (req, res) => res.json(await autopilot.approve(Number(req.params.id)))));
api.post('/autopilot/actions/:id/revert', w(async (req, res) => res.json(await autopilot.revert(Number(req.params.id)))));
api.post('/autopilot/evaluate', w(async (req, res) => res.json(await autopilot.evaluatePending())));
api.get('/autopilot/assets/:video', (req, res) => res.json(autopilot.listAssets(req.params.video)));
api.post('/autopilot/assets', (req, res) => { try { res.json(autopilot.addAsset(req.body || {})); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } });
api.delete('/autopilot/assets/:id', (req, res) => res.json({ removed: autopilot.removeAsset(Number(req.params.id)) }));

// ---------- daily idea list ----------
api.get('/ideas/:channel', (req, res) => res.json(ideas.list(req.params.channel, { days: Number(req.query.days || 14), status: req.query.status || null })));
api.post('/ideas/:channel/run', w(async (req, res) => res.json(await ideas.runDaily(req.params.channel, { count: Number(req.body?.count || getSetting('ideas_count', 8)), notifyPhone: req.body?.notify !== false }))));
api.post('/ideas/item/:id/status', (req, res) => { try { res.json({ updated: ideas.setStatus(Number(req.params.id), req.body?.status) }); } catch (e) { res.status(400).json({ error: e.message }); } });

// ---------- Shorts from breakouts + publish queue + best slots ----------
api.get('/shorts/status', (req, res) => res.json({ engine: transcribe.engineStatus(), settings: clips.settings(), instagram: pub.instagramStatus().configured }));
api.get('/shorts/job/:video', (req, res) => res.json(clips.jobState(req.params.video) || { running: false, step: null, error: null, clips: null }));
api.get('/shorts/:channel', (req, res) => res.json(clips.listClips(req.params.channel, Number(req.query.limit || 60))));
api.post('/shorts/make/:video', w(async (req, res) => {
  const b = req.body || {};
  const moments = Array.isArray(b.moments) && b.moments.length ? b.moments : null; // chosen by the caller (an AI app that read the transcript)
  clips.preflight(req.params.video, { moments }); // fail fast with a clear message even when not waiting
  const p = clips.makeClips(req.params.video, { count: b.count ? Number(b.count) : undefined, autoPublish: b.autoPublish ?? null, force: b.force === true, moments });
  if (req.query.wait === '1' || b.wait === true) return res.json(await p);
  p.catch(() => {});
  res.json({ started: true });
}));
api.post('/shorts/clip/:id/schedule', (req, res) => res.json(clips.schedule([Number(req.params.id)])));
api.post('/shorts/clip/:id/publish-now', w(async (req, res) => res.json(await clips.publishNow(Number(req.params.id)))));
api.post('/shorts/clip/:id/cancel', w(async (req, res) => res.json(await clips.cancel(Number(req.params.id)))));
api.get('/publish-queue', (req, res) => res.json(clips.queue({ channelId: req.query.channel || null })));
api.post('/publish-queue/run', w(async (req, res) => res.json(await clips.processQueue())));
api.post('/publish-queue/:id/cancel', (req, res) => { try { res.json(clips.cancelQueueItem(Number(req.params.id), req.body?.reason || null)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } });
api.get('/slots/:channel', (req, res) => res.json({ next: slots.bestSlots(req.params.channel, { format: req.query.format || null, count: Number(req.query.count || 5) }), grid: slots.slotGrid(req.params.channel, { format: req.query.format || null }) }));
api.get('/transcripts/:video', (req, res) => { const t = transcribe.cached(req.params.video); t ? res.json(t) : res.status(404).json({ error: 'no transcript yet' }); });
api.post('/transcripts/:video', w(async (req, res) => { const t = await transcribe.transcriptFor(req.params.video, { allowCaptions: req.body?.captions === true }); t ? res.json(t) : res.status(404).json({ error: 'No source file and captions not allowed/available.' }); }));

// ---------- all channels ----------
api.get('/portfolio', w(async (req, res) => res.json(await portfolio.overview())));
api.post('/portfolio/weekly-summary', w(async (req, res) => res.json(await portfolio.weeklySummary({ send: req.body?.send !== false }))));

// ---------- Instagram reels ----------
api.post('/instagram/sync', w(async (req, res) => res.json(await igwatch.syncMedia({ limit: Number(req.body?.limit || 25), all: true }))));

// ---------- browser extension ----------
// Watch page: public stats for any video + outlier context from a cheap sample of that channel's recent uploads (≤ 3 units when uncached).
// Recent uploads of a channel (≤50, 1 quota unit for the playlist page + 1 for stats; cached 6h).
async function recentUploads(c, excludeId = null) {
  if (!c?.uploads_playlist) return [];
  const page = await ytGet('playlistItems.list', { part: 'contentDetails', playlistId: c.uploads_playlist, maxResults: 50 }, { ttl: 6 * 3600 });
  const ids = (page.items || []).map(i => i.contentDetails.videoId).filter(id => id !== excludeId).slice(0, 50);
  return ids.length ? ch.fetchVideosByIds(ids) : [];
}
function channelSummary(c, uploads) {
  const now = Date.now();
  const long = uploads.filter(v => !v.is_short), shorts = uploads.filter(v => v.is_short);
  const span = uploads.length > 1 ? Math.max(7, (new Date(uploads[0].published_at) - new Date(uploads[uploads.length - 1].published_at)) / 86400000) : 30;
  const medLong = stats.median(long.map(v => v.view_count)) || 0, medShort = stats.median(shorts.map(v => v.view_count)) || 0;
  const recent = uploads.map(v => {
    const age = Math.max(1, (now - new Date(v.published_at)) / 86400000);
    const med = v.is_short ? medShort : medLong;
    return { id: v.id, title: v.title, thumbnail: v.thumbnail, view_count: v.view_count, published_at: v.published_at, is_short: v.is_short, ageDays: Math.round(age), vpd: v.view_count / age, outlierX: med ? v.view_count / med : null, est: estimate.estVideoRevenue(v) };
  });
  return {
    uploadsPerWeek: Math.round(uploads.length / span * 7 * 10) / 10, medianLongViews: medLong, medianShortViews: medShort,
    avgViewsPerVideo: c.video_count ? Math.round(c.view_count / c.video_count) : null, viewsPerSub: c.subscriber_count ? c.view_count / c.subscriber_count : null,
    ageDays: c.published_at ? Math.round((now - new Date(c.published_at)) / 86400000) : null,
    monthly: estimate.estChannelMonthly(c, uploads), recent: recent.slice(0, 12), breakouts: recent.filter(r => r.outlierX >= 3).slice(0, 5),
  };
}
api.get('/ext/video/:id', w(async (req, res) => {
  const [v] = await ch.fetchVideosByIds([req.params.id]);
  if (!v) return res.status(404).json({ error: 'video not found' });
  const [c] = await ch.fetchChannelsByIds([v.channel_id]);
  const peers = await recentUploads(c, v.id);
  let baseline = null;
  if (peers.length) {
    const same = peers.filter(p => !!p.is_short === !!v.is_short);
    baseline = { sample: same.length, medianViews: stats.median(same.map(p => p.view_count)) || 0, medianVpd: stats.median(same.map(p => p.view_count / Math.max(1, (Date.now() - new Date(p.published_at)) / 86400000))) || 0 };
  }
  const ageMs = Date.now() - new Date(v.published_at), age = Math.max(1, ageMs / 86400000);
  const owned = ch.listChannels('owned').map(x => x.id);
  const tracked = db.prepare('SELECT 1 FROM channels WHERE id = ?').get(v.channel_id);
  const titleA = pack.analyzeTitle(v.title), descA = pack.analyzeDescription(v.description || '', { keyword: v.title.split(/[|:\-–(]/)[0].trim() });
  res.json({
    video: v, channel: c || null, ageDays: Math.round(age), ageHours: Math.max(1, Math.round(ageMs / 3600000)), vpd: v.view_count / age, vph: v.view_count / Math.max(1, ageMs / 3600000),
    outlierX: baseline?.medianViews ? v.view_count / baseline.medianViews : null, velocityX: baseline?.medianVpd ? (v.view_count / age) / baseline.medianVpd : null, baseline,
    subsRatio: c?.subscriber_count ? v.view_count / c.subscriber_count : null, engagement: v.view_count ? (v.like_count + v.comment_count) / v.view_count : 0,
    likeRate: v.view_count ? v.like_count / v.view_count : 0, commentRate: v.view_count ? v.comment_count / v.view_count : 0,
    est: estimate.estVideoRevenue(v), channelSummary: c ? channelSummary(c, peers.concat([v]).sort((a, b) => new Date(b.published_at) - new Date(a.published_at))) : null,
    titleScore: titleA.score, descScore: descA.score, seoScore: Math.round(titleA.score * 0.5 + descA.score * 0.3 + Math.min(100, (v.tags?.length || 0) * 8) * 0.2),
    format: disc.formatLabel(v.title), isOwned: owned.includes(v.channel_id), isTracked: !!tracked, ownedChannels: ch.listChannels('owned').map(x => ({ id: x.id, title: x.title })),
  });
}));
// Channel page: public stats, est. monthly revenue, upload cadence, recent uploads with outlier multipliers.
// YouTube Studio overlay: live scoring of the title/description/tags the user is typing on the video edit page.
api.post('/ext/studio', w(async (req, res) => {
  const { videoId = null, title = '', description = '', tags = [], keyword: kw = '' } = req.body || {};
  const t = String(title || '').trim();
  if (!t) return res.status(400).json({ error: 'title required' });
  const keyword = String(kw || '').trim() || pack.titleSeed(t);
  const owned = ch.listChannels('owned');
  const known = videoId ? db.prepare('SELECT channel_id, view_count, published_at, is_short FROM videos WHERE id = ?').get(videoId) : null;
  const channelId = known?.channel_id || owned[0]?.id || null;
  const titleA = pack.analyzeTitle(t, { keyword }), descA = pack.analyzeDescription(description, { keyword });
  const tagList = (Array.isArray(tags) ? tags : String(tags).split(',')).map(x => String(x).trim()).filter(Boolean);
  const tagChars = tagList.join(',').length;
  const tagChecks = [
    { name: '8–20 tags', pass: tagList.length >= 8 && tagList.length <= 20, detail: `${tagList.length} tags` },
    { name: 'Title keyword is a tag', pass: tagList.some(x => x.toLowerCase() === keyword.toLowerCase()), detail: keyword },
    { name: 'Under 500 characters total', pass: tagChars <= 500, detail: `${tagChars} chars` },
    { name: 'Has 2+ multi-word (long-tail) tags', pass: tagList.filter(x => x.includes(' ')).length >= 2, detail: `${tagList.filter(x => x.includes(' ')).length} long-tail` },
  ];
  const tagScore = Math.round(100 * tagChecks.filter(c => c.pass).length / tagChecks.length);
  let radarRes = null, demand = null;
  try { radarRes = await radar.scoreIdea({ channelId, variants: [{ title: t }], keyword, format: known?.is_short ? 'short' : 'long', ai: false, save: false }); } catch (e) { radarRes = { error: e.message }; }
  try { demand = await scores.demandIndex(keyword, { country: getSetting('default_country', 'US') }); } catch (e) { demand = { error: e.message }; }
  const r = radarRes?.variants?.[0] || null;
  res.json({
    videoId, channelId, keyword, isOwned: !!known,
    title: titleA, description: descA, tags: { score: tagScore, checks: tagChecks, list: tagList },
    seoScore: Math.round(titleA.score * 0.5 + descA.score * 0.3 + tagScore * 0.2),
    radar: r ? { score: r.score, axes: r.axes, prediction: r.prediction, advice: r.advice || [], notes: radarRes.notes || [] } : radarRes,
    demand: demand?.error ? demand : { index: demand.demandIndex, band: demand.band, components: demand.components, note: demand.note },
    suggestedTags: (await pack.suggestTags({ title: t, description, keyword, country: getSetting('default_country', 'US') }).catch(() => ({ tags: [] })))?.tags?.slice(0, 15) || [],
  });
}));
api.get('/ext/channel', w(async (req, res) => {
  const ref = String(req.query.ref || '').trim(); if (!ref) return res.status(400).json({ error: 'ref required' });
  const item = await ch.resolveChannel(ref);
  const c = ch.channelFromResource(item);
  const uploads = await recentUploads(c);
  const owned = ch.listChannels('owned').map(x => x.id);
  const tracked = db.prepare('SELECT 1 FROM channels WHERE id = ?').get(c.id);
  res.json({ channel: c, summary: channelSummary(c, uploads), isOwned: owned.includes(c.id), isTracked: !!tracked });
}));
// Batch chips for thumbnails on home/search/related/channel grids: 1 unit per 50 videos (+1 per 50 channels), cached.
api.get('/ext/videos', w(async (req, res) => {
  const ids = [...new Set(String(req.query.ids || '').split(',').map(s => s.trim()).filter(s => /^[\w-]{11}$/.test(s)))].slice(0, 50);
  if (!ids.length) return res.json({ videos: {} });
  const vids = await ch.fetchVideosByIds(ids);
  const chans = await ch.fetchChannelsByIds([...new Set(vids.map(v => v.channel_id))]);
  const byCh = Object.fromEntries(chans.map(c => [c.id, c]));
  const now = Date.now(), out = {};
  for (const v of vids) {
    const ageMs = now - new Date(v.published_at), age = Math.max(1, ageMs / 86400000), c = byCh[v.channel_id];
    const avg = c?.video_count ? c.view_count / c.video_count : null;
    out[v.id] = { views: v.view_count, likes: v.like_count, comments: v.comment_count, ageDays: Math.round(age), vpd: v.view_count / age, vph: v.view_count / Math.max(1, ageMs / 3600000), is_short: v.is_short, duration_sec: v.duration_sec,
      subs: c?.subscriber_count ?? null, vsChannelAvg: avg ? v.view_count / avg : null, est: estimate.estVideoRevenue(v) };
  }
  res.json({ videos: out });
}));
// Search page: demand index + cached competition if we already have it (never spends 100 units from the extension).
api.get('/ext/keyword', w(async (req, res) => {
  const q = String(req.query.q || '').trim(); if (!q) return res.json(null);
  const country = req.query.country || getSetting('default_country', 'US');
  // in TubeDesk Cloud search demand is off (it would need YouTube's undocumented suggest endpoint): say so, not fail
  const demand = await scores.demandIndex(q, { country }).catch(e => { if (e.status === 409) return null; throw e; });
  const hist = disc.keywordHistory(q, country);
  res.json({ demand, competition: hist.length ? hist[hist.length - 1] : null, openUrl: `/#/keywords?q=${encodeURIComponent(q)}&mode=compete` });
}));
api.get('/ext/summary', w(async (req, res) => {
  const owned = ch.listChannels('owned');
  const out = [];
  for (const c of owned) {
    const hist = ch.channelHistory(c.id, 2);
    const latest = db.prepare('SELECT id, title, view_count, published_at FROM videos WHERE channel_id = ? ORDER BY published_at DESC LIMIT 1').get(c.id);
    const unread = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE channel_id = ? AND read = 0').get(c.id).n;
    out.push({ id: c.id, title: c.title, thumbnail: c.thumbnail, subs: c.subscriber_count, views: c.view_count, subsDelta: hist.length > 1 ? hist[hist.length - 1].subs - hist[0].subs : null, latest, unreadAlerts: unread, score: scores.channelScore(c.id)?.score ?? null });
  }
  res.json({ channels: out, quota: quotaToday() });
}));
api.post('/ext/track', w(async (req, res) => {
  const owned = req.body.ownedId || ch.listChannels('owned')[0]?.id;
  if (!owned) return res.status(400).json({ error: 'Add an owned channel in TubeDesk first' });
  res.json(await comp.addCompetitor(owned, req.body.channelId));
}));
api.post('/ext/save', w(async (req, res) => {
  const owned = req.body.ownedId || ch.listChannels('owned')[0]?.id;
  if (!owned) return res.status(400).json({ error: 'Add an owned channel in TubeDesk first' });
  let boards = misc.boards.list(owned);
  if (!boards.length) { misc.boards.create(owned, 'Inspiration'); boards = misc.boards.list(owned); }
  const id = misc.boards.addItem(boards[0].id, 'video', req.body.ref, req.body.note || 'saved from YouTube');
  res.json({ id, board: boards[0].name });
}));

// ---------- error handler ----------
api.use((err, req, res, next) => {
  if (req.onApiError?.(err, res)) return; // hosted: a route may answer from stored data when YouTube is unavailable
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error('[api]', req.method, req.path, err);
  // the hosted service never sends internal error text (it can carry paths and program output) to a customer
  if (CLOUD && status >= 500 && !(status === 503 && err.status === 503)) return res.status(status).json({ error: 'Something went wrong on our side. Try again in a moment.' });
  res.status(status).json({ error: err.message, reason: err.reason || err.name, endpoint: err.endpoint });
});

// OAuth callback lives outside /api
export function oauthCallback() {
  const r = Router();
  r.get('/oauth/callback', w(async (req, res) => {
    const { code, state, error } = req.query;
    if (error) return res.status(400).send(`Google returned an error: ${error}`);
    if (!consumeState(state)) return res.status(400).send('OAuth state mismatch or expired; start again from Channels.');
    const tokens = await exchangeCode(code);
    const email = await fetchEmail(tokens.access_token);
    let ids;
    try { ids = await connectGoogleChannels(tokens, email); } catch (e) { return res.status(500).send(e.message); }
    res.redirect(`/#/channels?connected=${ids.join(',')}`);
  }));
  return r;
}

export { YouTubeError };


// ---------- agent-facing contract ----------
const PUBLISH_SCHEMA = {
  base: '/api/publish',
  youtube: {
    method: 'POST', path: '/api/publish/youtube', cost: '1,600 YouTube API units per upload (10,000/day free quota → 6 uploads/day)',
    body: {
      file: 'absolute path to an MP4/MOV on this machine (required)', title: 'string ≤100 chars (required)', description: 'string ≤5000',
      tags: 'array of strings (≤500 chars joined)', privacy: "'private' | 'unlisted' | 'public' (default private)",
      publishAt: 'ISO-8601 future time; requires privacy=private (YouTube flips it public then)', thumbnail: 'absolute path to JPG/PNG ≤2 MB (needs a verified YouTube account)',
      playlistId: 'optional', categoryId: 'optional YouTube category id (e.g. 27 Education, 22 People & Blogs)', language: "BCP-47 like 'en'",
      madeForKids: 'boolean (default false)', notifySubscribers: 'boolean (default true)', containsSyntheticMedia: 'boolean — set true for AI-generated/altered realistic content',
      channelId: 'optional; defaults to the first authorized owned channel', wait: 'boolean — block until the upload finishes (also ?wait=1)',
    },
    returns: 'job {id, status: queued|running|done|failed, url, remote_id, log[], error}',
  },
  instagram: {
    method: 'POST', path: '/api/publish/instagram', cost: 'free (Instagram Graph API, 100 posts per 24h limit)',
    body: {
      file: 'absolute path to an MP4/MOV (reel) or JPG/PNG (image) on this machine (required)', kind: "'reel' (default) | 'image'",
      caption: 'string ≤2200 chars, ≤30 hashtags', shareToFeed: 'boolean (default true)', cover: 'optional JPG/PNG for the reel cover', thumbOffsetMs: 'optional cover frame offset',
      collaborators: 'optional array of usernames', locationId: 'optional Facebook Page location id', wait: 'boolean — block until published (also ?wait=1)',
    },
    requirements: 'Instagram professional (Creator/Business) account; Settings → Instagram: account ID + long-lived access token. The file is served from a public URL only while the job runs (your public_base_url, or a free cloudflared quick tunnel).',
    returns: 'job {id, status, url (permalink), remote_id, log[], error}',
  },
  jobs: { list: 'GET /api/publish/jobs?platform=youtube|instagram', one: 'GET /api/publish/jobs/:id?wait=1&timeout=600', status: 'GET /api/publish/status' },
  render: { method: 'POST', path: '/api/render?wait=1', body: 'timeline JSON — GET /api/render/schema', returns: 'job {id, status, output (absolute MP4 path), log[]}', tools: 'POST /api/media/transcode {file, preset: short|youtube|square|contain} · POST /api/media/probe {file} · POST /api/media/segments {file} · POST /api/media/captions {file, script[]} · POST /api/media/frame {file, at} · POST /api/media/voiceover {text} (ElevenLabs, word timings) · POST /api/media/thumbnails {file, title, headlines[]}' },
  mcp: 'Model Context Protocol server: `node mcp/server.js` (stdio). Register with `claude mcp add tubedesk -- node /path/to/tubedesk/mcp/server.js`.',
};

const AGENT_GUIDE = `TubeDesk — agent guide (plain text)
Base URL: http://localhost:${process.env.PORT || 4949}  (local only; no auth needed from this machine)

SET TUBEDESK UP (an AI can do all of it; only Google/TikTok consent clicks are manual)
  GET  /api/setup                                 checklist: what's configured, what's missing, the exact next step
  GET  /api/config?group=youtube                  settings with meaning, type, allowed values (secrets masked)
  PUT  /api/config  {"yt_api_key":"…","timezone":"America/New_York"}   validated; unknown keys rejected
  GET  /api/setup/connect/google|tiktok|instagram  consent link or steps for an account
  POST /api/tools/<tool>  {…}                     every MCP tool over plain HTTP (GET /api/tools lists them; GET /api/openapi.json)

USE TUBEDESK FROM ANY AI (ChatGPT, Claude web/phone, Gemini, Grok, n8n)
  Remote access goes through Tailscale Funnel to a separate listener that only serves MCP/OAuth/tools behind tokens.
  MCP connector URL:  <public url>/mcp   (OAuth with an approval code sent to the owner's phone)
  OpenAPI (GPT Actions / function calling):  <public url>/openapi.json   (?for=gpt = 30 core tools), header Authorization: Bearer <API key>
  GET  /api/remote/status · POST /api/remote/enable · POST /api/remote/keys {"name":"…"}   (Mac only)

PUBLISH A VIDEO TO YOUTUBE
  POST /api/publish/youtube?wait=1
  {"file":"/abs/path/video.mp4","title":"…","description":"…","tags":["a","b"],"privacy":"public","thumbnail":"/abs/path/cover.jpg","containsSyntheticMedia":true}
  → {"id":"…","status":"done","url":"https://youtu.be/VIDEO_ID", "log":[…]}   (status "failed" + "error" on problems)
  Schedule instead of publishing now: "privacy":"private","publishAt":"2026-11-02T14:00:00Z"
  Google allows 100 uploads a day per project, apart from the 10,000 daily units. GET /api/publish/status shows uploadsLeftToday.

PUBLISH A REEL / IMAGE TO INSTAGRAM
  POST /api/publish/instagram?wait=1
  {"file":"/abs/path/reel.mp4","kind":"reel","caption":"… #tag","shareToFeed":true}
  → {"id":"…","status":"done","url":"https://www.instagram.com/reel/…"}
  Needs Settings → Instagram configured (account ID + token). Reels: MP4 H.264/AAC, 9:16, 3s–15min, ≤1 GB.

INSTAGRAM AGENT (runs by itself every day for every connected Instagram account)
  GET  /api/igagent                               every account: brand profile, latest reels + verdicts, hook bank, lessons, replies
  PUT  /api/igagent/accounts/@user  {"enabled":true,"postTime":"19:00","niche":"…","voice":"…","style":"…","keywords":[…],"watch":[…],"replies":true}
  POST /api/igagent/run  {"account":"@user","wait":false}   make a reel now (research → … → queued for its post time)
  POST /api/igagent/runs/:id/caption {caption}   change a queued or held reel's caption
  GET  /api/igagent/runs?account=@user           each run with its stage log, fact check, frame check, caption, post link, views vs usual
  POST /api/igagent/review · POST /api/igagent/replies

RENDER A VIDEO FROM A JSON TIMELINE (ffmpeg)
  POST /api/render?wait=1
  {"width":1080,"height":1920,"fps":30,"tracks":[
    {"type":"video","src":"/abs/talking-head.mp4","start":0,"w":1080,"h":1920,"focus":[0.5,0.35]},
    {"type":"image","src":"/abs/dashboard.png","start":3,"end":7,"y":0,"h":960,"zoom":{"from":1,"to":1.3},"focus":[0.6,0.3]},
    {"type":"text","text":"COMMENT DESK","start":19,"end":22,"y":520,"size":120,"color":"#FFD60A","fadeIn":0.1},
    {"type":"captions","script":["Sentence one.","Sentence two."],"audioFrom":0,"y":1180,"size":58},
    {"type":"tone","start":3,"kind":"thump"},
    {"type":"audio","src":"/abs/bed.mp3","volume":0.35,"duck":true,"loop":true}
  ],"loudness":-14,"output":"/abs/out.mp4"}
  → {"id":"…","status":"done","output":"/abs/out.mp4","log":[…]}
  Captions with "script" are auto-timed from the voice (pause detection): one line per spoken sentence/pause.
  Full track reference: GET /api/render/schema. Presets: POST /api/media/transcode {"file":"…","preset":"short"|"youtube"|"square"}.
  Inspect: POST /api/media/probe {"file"} · /api/media/segments {"file"} · /api/media/captions {"file","script":[…]} · /api/media/frame {"file","at":12.5}
  Then publish the output with /api/publish/youtube or /api/publish/instagram.

VIRALITY RADAR (score before you publish; watch after)
  POST /api/radar/score
  {"channelId":"UC…","variants":[{"title":"A"},{"title":"B","thumbnailPath":"/abs/in/data/thumbs/b.jpg"}],"hook":"first 30s of script","keyword":"topic","format":"long"}
  → variants ranked by score (0–100) with 8 axes, predicted multiplier vs the channel's local baseline, 80% range, P(≥2×), fixes.
  POST /api/radar/calibrate/:channelId?wait=1   backtest on the channel's history → calibrated weights + holdout accuracy
  POST /api/radar/watch/run                     hourly launch-curve check of new uploads (runs on its own every hour)
  GET  /api/radar/watch/:channelId              velocity index vs the usual launch curve, status, alerts
  GET  /api/radar/history/:channelId            scored ideas vs how they actually did

SHORTS, SLOTS, ALL CHANNELS
  POST /api/shorts/make/:videoId?wait=1          transcribe locally → pick moments → radar-score → cut 9:16 with captions → schedule
  GET  /api/transcripts/:videoId                 cached word-level transcript (local whisper.cpp, or captions)
  POST /api/transcripts/:videoId                 transcribe now from the linked source file
  GET  /api/shorts/status                       transcriber/ffmpeg/Instagram readiness and Shorts settings
  GET  /api/shorts/:channelId                    clips with status, radar score and their publish-queue items
  POST /api/shorts/clip/:id/schedule             schedule a reviewed clip into the next best Shorts slots
  POST /api/shorts/clip/:id/publish-now          publish now (retries failed uploads; a scheduled YouTube Short goes public)
  POST /api/shorts/clip/:id/cancel               cancel (an uploaded-but-scheduled YouTube Short is kept private)
  GET  /api/slots/:channelId?format=short        next best publish slots learned from your uploads
  POST /api/publish/youtube {"publishAt":"best"} schedule into the next best slot (Instagram: queued locally)
  GET  /api/portfolio                            every owned channel (+ Instagram) on one board

AUTOPILOT, IDEAS, CTR, PHONE
  GET  /api/ideas/:channelId                    today's (and recent) radar-scored video ideas with their evidence
  POST /api/ideas/:channelId/run                build today's list now
  GET  /api/autopilot/:channelId                autopilot settings + every title/thumbnail change it made or suggested
  POST /api/autopilot/run/:videoId              diagnose + generate + score + swap now (respects autopilot_mode)
  POST /api/autopilot/actions/:id/revert        put the original title/thumbnail back
  POST /api/autopilot/assets  {videoId, kind:"source"|"thumbnail", path}   link a video's source file (needed for Shorts) or add a thumbnail to its bank
  GET  /api/reach/:channelId                    impressions + CTR from the Reporting API (daily, ~2-day delay)
  POST /api/notify/test                         send a test alert to the configured phone channels
  POST /api/notify/setup                        one-step phone alerts: private ntfy topic + test + QR code (Mac only)

VOICEOVER (your HeyGen cloned voice, or ElevenLabs — keys in Settings → Voiceover) AND THUMBNAILS
  POST /api/media/voiceover {"text":"script…","provider":"heygen|elevenlabs (optional)","voiceId":"optional"}       → {"file":"/abs/vo.mp3","duration":12.4,"words":[{word,start,end}],"groups":[{text,start,end}]}
       drop "groups" into a captions track and "file" into an audio track — word-accurate captions, no pause detection needed.
  POST /api/media/voiceover/short?wait=1 {"text":"…","background":"/abs/clip.mp4","headline":"HOOK","render":true}
       → voiceover + a ready 9:16 timeline (+ the rendered MP4 when render:true)
  GET  /api/media/voiceover/voices · GET /api/media/voiceover/quota
  POST /api/media/thumbnails {"file":"/abs/video.mp4","title":"…","headlines":["FREE VIDIQ|AT HOME","I CLONED IT"],"styles":["bold","contrast"],"frames":3,"ai":{"prompt":"optional Higgsfield background"}}
       → candidates ranked 0–100 by the thumbnail critic (heuristic fallback) with file paths; publish the best with /api/publish/youtube "thumbnail" or POST /api/packaging/thumbnail/set {channelId, videoId, imagePath}.
  GET  /api/channels/:id/similar-channels      channels that rank for your best titles, scored by overlap × size fit (VidIQ "similar channels")

PUBLISH TO TIKTOK (connected account; unaudited apps post as private until TikTok approves the app)
  POST /api/publish/tiktok?wait=1   {"file":"/abs/path/short.mp4","title":"caption #tags","disclose":true}

INSTAGRAM & TIKTOK RESEARCH (official APIs)
  POST /api/social/ig/accounts {"username":"creator"}   track a professional IG account (profile + last 50 posts)
  GET  /api/social/ig/accounts · GET /api/social/ig/outliers?days=90&minX=1.5&reels=1   posts beating their own account's median
  GET  /api/social/ig/lookup?username=creator           one-off public profile + recent posts (not tracked)
  GET  /api/social/ig/hashtag?q=tag&kind=top|recent     hashtag top/recent media (30 unique tags per 7 days)
  GET  /api/social/tiktok/videos · POST /api/social/tiktok/sync   your TikTok videos with views/likes/shares and × vs median
  (TikTok has no official API for other people's videos; TubeDesk does not scrape.)

CHECK LATER
  GET /api/publish/jobs/:id        GET /api/render/jobs/:id        GET /api/publish/jobs        GET /api/publish/status

OTHER USEFUL READS
  GET /api/channels                              owned + competitor channels (owned ones have "authorized")
  GET /api/channels/:id/videos?limit=50          local catalogue with views/day and outlier ×
  GET /api/keywords/explore?q=…                  autocomplete tree + competition
  GET /api/keywords/demand?q=…                   demand index 0–100 (not search volume)
  GET /api/outliers/search?q=…&days=90           videos far above their channel median
  GET /api/export/audit/:channelId               full read-only audit JSON
  GET /api/publish/schema                        this contract as JSON
  GET /api/radar/axes                            what each radar axis measures and how the score is built

MCP (Claude Code, Cursor, any MCP client): node mcp/server.js  — tools: render_video, media_transcode, media_probe, speech_segments, caption_timing, extract_frame, render_job, publish_youtube, publish_instagram, publish_tiktok, ig_track_account, ig_lookup, ig_outliers, ig_hashtag, tiktok_videos, publish_job, publish_status, list_channels, channel_videos, keyword_research, outliers, radar_score, radar_watch, radar_calibrate, tubedesk_api (any GET/POST).
`;
