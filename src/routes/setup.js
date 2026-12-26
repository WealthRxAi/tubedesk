// Setup, configuration and remote-access routes, plus the guard that limits what remote AI apps may do through the
// local API. Mounted on the /api router before every other route.
import { Router } from 'express';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSetting, dataDir } from '../db.js';
import { ytGet } from '../youtube/client.js';
import { authUrl } from '../youtube/oauth.js';
import * as ch from '../services/channels.js';
import * as comp from '../services/competitors.js';
import * as ai from '../services/ai.js';
import * as pub from '../services/publish.js';
import * as social from '../services/social.js';
import * as voice from '../services/voice.js';
import * as notifier from '../services/notify.js';
import * as transcribe from '../services/transcribe.js';
import * as ren from '../services/render.js';
import * as cfg from '../services/settings-schema.js';
import * as remote from '../services/remote.js';
import * as accounts from '../services/accounts.js';
import * as aiClients from '../services/ai-clients.js';
import { setSetting } from '../db.js';
import { TOOLS, createToolRunner } from '../../mcp/tools.js';
import { openapi } from '../services/openapi.js';
import * as health from '../services/health.js';
import * as backup from '../services/backup.js';
import * as jobs from '../services/jobs.js';
import * as updater from '../services/updater.js';

export const setup = Router();
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const isRemote = req => req.headers['x-tubedesk-origin'] === 'remote';

// ---------- guard for calls arriving from remote AI apps (through the public listener) ----------
const MEDIA_EXT = /\.(mp4|mov|m4v|webm|mp3|wav|m4a|aac|jpg|jpeg|png|webp|gif|srt|vtt|json)$/i;
const outputRoots = () => [dataDir(), os.tmpdir(), ...['Movies', 'Desktop', 'Documents', 'Downloads', 'Pictures', 'Music'].map(d => path.join(os.homedir(), d))].map(p => path.resolve(p) + path.sep);
export function remoteGuard(req, res, next) {
  if (!isRemote(req)) return next();
  // Express matches routes case-insensitively and ignores a trailing slash, so compare a normalised path.
  const p = ('/' + req.path.toLowerCase().split('/').filter(Boolean).join('/'));
  // Raw settings writes (any key, including program paths) and remote-access management stay on the Mac.
  if (p === '/settings' && req.method !== 'GET') return res.status(403).json({ error: 'Remote apps change settings with update_settings (PUT /api/config).' });
  if (p.startsWith('/remote/') && !(req.method === 'GET' && p === '/remote/status')) return res.status(403).json({ error: 'Remote access can only be managed on the Mac running TubeDesk.' });
  // Where alerts go (and the alert log, which once carried approval codes) decides who can approve new apps: Mac only.
  // Which Instagram/TikTok account each brand posts to: remote apps may add accounts (and link a brand's first one),
  // but removing, disconnecting or changing the default happens on the Mac.
  if ((p.startsWith('/social-accounts/') && (req.method === 'DELETE' || p.endsWith('/default'))) || p === '/social/tiktok/disconnect') return res.status(403).json({ error: 'Removing accounts or changing the default account can only be done on the Mac running TubeDesk (Settings → Social accounts).' });
  // Backups, restores and updates replace the program or its data: Mac only.
  if ((p.startsWith('/backups') || p.startsWith('/update') || p.startsWith('/jobs')) && req.method !== 'GET') return res.status(403).json({ error: 'Backups, updates and scheduled jobs are managed on the Mac.' });
  if (p === '/plugin/download' || p.startsWith('/admin') || p.startsWith('/system') || p === '/notify/log' || p === '/notify/setup' || (p.startsWith('/ai-clients') && req.method !== 'GET')) return res.status(403).json({ error: 'Only available on the Mac.' });
  // Files a remote app asks TubeDesk to write must be media in the user's media folders or TubeDesk's data folder.
  const out = req.body && typeof req.body === 'object' ? req.body.output : undefined;
  if (out !== undefined && out !== null && out !== '') {
    const abs = path.resolve(String(out));
    if (!MEDIA_EXT.test(abs) || !outputRoots().some(r => abs.startsWith(r))) return res.status(403).json({ error: `Remote apps can only write media files under ~/Movies, ~/Desktop, ~/Documents, ~/Downloads, ~/Pictures, ~/Music or TubeDesk's data folder (got ${abs}).` });
  }
  next();
}
setup.use(remoteGuard);

// ---------- health, jobs, backups, updates ----------
setup.get('/health', w(async (req, res) => res.json(await health.check({ deep: req.query.deep === '1' }))));
setup.post('/health/doctor', w(async (req, res) => res.json(await health.doctor())));
setup.get('/jobs', (req, res) => res.json({ jobs: jobs.status(), overdue: jobs.overdue() }));
setup.post('/jobs/:name/run', w(async (req, res) => {
  const p = jobs.runJob(String(req.params.name), 'manual');
  if (req.query.wait === '1') return res.json({ ok: true, result: await p });
  p.catch(() => {}); res.json({ started: req.params.name });
}));
setup.get('/backups', (req, res) => res.json({ backups: backup.list(), dir: backup.BACKUP_DIR }));
setup.post('/backups', w(async (req, res) => res.json(await backup.create({ force: true }))));
setup.post('/backups/restore', w(async (req, res) => {
  const r = backup.stageRestore(req.body?.file);
  res.json({ ...r, restarting: updater.supervised() });
  if (updater.supervised()) setTimeout(() => process.exit(0), 800);
}));
setup.get('/update', w(async (req, res) => res.json({ auto: updater.enabled(), supervised: updater.supervised(), last: JSON.parse(getSetting('update_last', 'null') || 'null'), status: req.query.check === '1' ? await updater.check() : updater.lastCheck() })));
setup.post('/update/apply', w(async (req, res) => res.json(await updater.apply())));

// ---------- setup checklist ----------
setup.get('/setup', w(async (req, res) => {
  const owned = ch.listChannels('owned');
  const items = [];
  const add = (id, label, ok, detail, next = null, required = false) => items.push({ id, label, ok: !!ok, required, detail, next: ok ? null : next });
  add('youtube_api_key', 'YouTube Data API key', !!getSetting('yt_api_key'), getSetting('yt_api_key') ? 'set' : 'missing',
    'Create a free key: console.cloud.google.com → APIs & Services → enable "YouTube Data API v3" → Credentials → Create API key. Then update_settings {yt_api_key}.', true);
  add('google_oauth', 'Google sign-in app (analytics + uploads)', getSetting('google_client_id') && getSetting('google_client_secret'), getSetting('google_client_id') ? 'client set' : 'missing',
    'Google Cloud → Credentials → Create OAuth client ID (type "Web application", redirect URI http://localhost:4949/oauth/callback; add yourself as a test user on the consent screen). Then update_settings {google_client_id, google_client_secret}.');
  const a = await ai.status();
  add('ai', 'AI provider (ideas, titles, scoring)', a.ok, `${a.provider}: ${a.detail}`, 'Install Claude Code on the Mac (npm i -g @anthropic-ai/claude-code, sign in once) or update_settings {ai_provider:"anthropic", anthropic_api_key}.', true);
  add('owned_channel', 'Your channels', owned.length > 0, owned.map(c => c.title).join(', ') || 'none', 'add_channel {input:"@yourhandle", kind:"owned"} for each channel you own.', true);
  for (const c of owned) add(`connected_${c.id}`, `${c.title}: connected with Google`, c.authorized, c.authorized ? (c.oauth_email || 'connected') : 'not connected — no analytics, CTR or uploads', 'connect_account {service:"google"} and open the link on the Mac, signing in with the Google account that owns this channel.');
  const competitors = owned.reduce((n, c) => n + comp.listCompetitors(c.id).length, 0);
  add('competitors', 'Competitors tracked', competitors > 0, `${competitors}`, 'similar_channels {channelId} to find them, then add_channel {input, kind:"competitor"}.');
  const igs = accounts.list('instagram'), tts = accounts.list('tiktok');
  add('instagram', 'Instagram accounts (publishing + reels radar)', igs.length > 0, igs.map(a => '@' + (a.username || a.accountId) + (a.channelTitle ? ` → ${a.channelTitle}` : '')).join(', ') || 'none', 'connect_account {service:"instagram", channel:"<brand>"} for the steps; one account per brand.');
  const tt = social.tiktokStatus();
  add('tiktok', 'TikTok accounts (stats + publishing)', tts.length > 0, tts.map(a => '@' + (a.username || a.accountId) + (a.channelTitle ? ` → ${a.channelTitle}` : '')).join(', ') || (tt.configured ? 'app set, no account connected' : 'not set up'), 'connect_account {service:"tiktok", channel:"<brand>"} — one sign-in per brand account.');
  if (owned.length > 1) for (const c of owned) {
    const hasIg = igs.some(a => a.channelId === c.id), hasTt = tts.some(a => a.channelId === c.id);
    if ((igs.length && !hasIg) || (tts.length && !hasTt)) add(`brand_${c.id}`, `${c.title}: own Instagram/TikTok linked`, false, `${hasIg ? 'Instagram ✓' : 'no Instagram'} · ${hasTt ? 'TikTok ✓' : 'no TikTok'}`, `Connect this brand's accounts (connect_account with channel "${c.title}") or link existing ones (link_social_account).`);
  }
  const v = voice.status();
  add('voiceover', 'Voiceover (HeyGen / ElevenLabs)', v.configured, v.configured ? v.provider : 'no key', 'update_settings {heygen_api_key, heygen_voice_id} (or elevenlabs_api_key).');
  const n = notifier.channelsConfigured();
  add('notifications', 'Phone alerts', n.length > 0, n.join(', ') || 'none', 'Where alerts go also decides who can approve new AI apps, so it is set on the Mac: TubeDesk → Virality radar → Autopilot → Phone alerts (iMessage number, or a topic in the free ntfy app). Then test_notification.');
  const e = transcribe.engineStatus();
  add('transcription', 'Local transcription (Shorts, hook scoring)', !!e.whisper, e.whisper ? `whisper.cpp ${e.modelReady ? '+ model' : '(model downloads on first use)'}` : 'whisper.cpp not installed', 'On the Mac: brew install whisper-cpp');
  const r = ren.toolStatus();
  add('ffmpeg', 'ffmpeg (render, Shorts, thumbnails)', r.ready, r.ffmpeg || 'not found', 'On the Mac: brew install ffmpeg', true);
  const t = await remote.tunnelStatus();
  add('remote_access', 'Remote access for AI apps (ChatGPT, Claude web/phone…)', t.state === 'on', t.state === 'on' ? t.publicUrl : t.state, t.next);
  const tz = getSetting('timezone', '');
  add('timezone', 'Time zone', !!tz, tz || `not set (using ${Intl.DateTimeFormat().resolvedOptions().timeZone})`, `update_settings {timezone:"${Intl.DateTimeFormat().resolvedOptions().timeZone}"}`);
  const missing = items.filter(i => !i.ok);
  const next = missing.find(i => i.required) || missing[0] || null;
  res.json({ ready: !items.some(i => i.required && !i.ok), done: items.length - missing.length, total: items.length, next, items });
}));

/** Every brand: owned YouTube channel + its linked Instagram/TikTok accounts. */
setup.get('/brands', (req, res) => {
  const igs = accounts.list('instagram'), tts = accounts.list('tiktok');
  const brands = ch.listChannels('owned').map(c => {
    const ig = igs.find(a => a.channelId === c.id), tt = tts.find(a => a.channelId === c.id);
    const other = Object.fromEntries(['threads', 'facebook', 'linkedin'].map(p => { const a = accounts.list(p).find(x => x.channelId === c.id) || (ch.listChannels('owned').length === 1 ? accounts.list(p)[0] : null); return [p, a ? a.username || a.accountId : null]; }));
    return { channelId: c.id, title: c.title, handle: c.handle || null, connected: !!c.authorized, subscribers: c.subscriber_count ?? null,
      instagram: ig ? ig.username || ig.accountId : null, tiktok: tt ? tt.username || tt.accountId : null, ...other };
  });
  const unlinked = { instagram: igs.filter(a => !a.channelId).map(a => a.username || a.accountId), tiktok: tts.filter(a => !a.channelId).map(a => a.username || a.accountId) };
  // With a single brand, unlinked accounts are simply that brand's.
  if (brands.length === 1) { brands[0].instagram ||= unlinked.instagram[0] || null; brands[0].tiktok ||= unlinked.tiktok[0] || null; unlinked.instagram = []; unlinked.tiktok = []; }
  res.json({ brands, unlinked, defaults: { instagram: igs.find(a => a.isDefault)?.username || null, tiktok: tts.find(a => a.isDefault)?.username || null } });
});

setup.get('/setup/connect/:service', w(async (req, res) => {
  const s = req.params.service;
  const brand = req.query.channel ? ch.listChannels('owned').find(c => [c.id, String(c.title).toLowerCase(), String(c.handle || '').toLowerCase().replace(/^@/, '')].includes(String(req.query.channel).toLowerCase().replace(/^@/, ''))) : null;
  if (req.query.channel && !brand) return res.status(400).json({ error: `"${req.query.channel}" is not one of your channels` });
  if (s === 'google') {
    if (!getSetting('google_client_id')) return res.status(400).json({ error: 'Set google_client_id and google_client_secret first (setup_status explains how).' });
    return res.json({ service: s, url: authUrl(), openOn: 'the Mac running TubeDesk (the sign-in returns to http://localhost:4949)', next: 'Sign in with the Google account that owns the channel and allow access. TubeDesk links every channel on that account. Then call setup_status.' });
  }
  if (s === 'tiktok') {
    const st = social.tiktokStatus();
    if (!st.configured) return res.json({ service: s, steps: ['Create a free app at developers.tiktok.com (Login Kit + Content Posting API), redirect URI = a page you control (TubeDesk ships one in docs/).', 'update_settings {tt_client_key, tt_client_secret, tt_redirect_uri}', 'connect_account {service:"tiktok"} again for the sign-in link.'] });
    const { url } = social.tiktokAuthUrl({ channel: brand?.id || null });
    return res.json({ service: s, url, brand: brand?.title || null, next: `Open the link and sign in with ${brand ? `${brand.title}'s` : 'the'} TikTok account (use that brand's browser profile), approve, then copy the "code" from the page you land on and call tubedesk_api POST /api/social/tiktok/connect {code${brand ? `, channel:"${brand.id}"` : ''}}.` });
  }
  if (s === 'instagram') {
    return res.json({ service: s, brand: brand?.title || null, accounts: accounts.list('instagram'), steps: [
      `The Instagram account${brand ? ` for ${brand.title}` : ''} must be Professional (Creator or Business): Instagram app → Settings → Account type.`,
      'developers.facebook.com → your app (create one of type Business once) → Instagram → "API setup with Instagram login" → Add account → sign in to that Instagram account → Generate token (permissions: instagram_business_basic, instagram_business_content_publish, instagram_business_manage_insights). One app serves every brand: add each brand\'s account there.',
      `add_instagram_account {token:"<token>"${brand ? `, channel:"${brand.title}"` : ', channel:"<the brand\'s YouTube channel>"'}} — TubeDesk finds the account, links it to the brand and refreshes the token itself.`,
    ] });
  }
  res.status(400).json({ error: 'service must be google, tiktok or instagram' });
}));

// ---------- validated settings ----------
setup.get('/config', (req, res) => res.json({ groups: [...new Set(cfg.SCHEMA.map(s => s.group))], settings: cfg.describe(req.query.group || null) }));
setup.put('/config', w(async (req, res) => {
  const changed = cfg.apply(req.body || {}, { remote: isRemote(req) });
  const out = { changed };
  if (changed.some(c => c.key === 'yt_api_key') && getSetting('yt_api_key')) {
    try { await ytGet('videoCategories.list', { part: 'snippet', regionCode: 'US' }, { ttl: 0, noCache: true }); out.yt_api_key = 'works'; }
    catch (e) { out.yt_api_key = `saved, but YouTube rejected it: ${e.message}`; }
  }
  res.json(out);
}));

// ---------- tools over plain HTTP on the Mac (same tools as MCP) + OpenAPI ----------
const localRunner = req => createToolRunner(async (method, p, body) => {
  const port = Number(process.env.PORT || getSetting('port', 4949));
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(isRemote(req) ? { 'x-tubedesk-origin': 'remote' } : {}) } });
  const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = { raw: text }; }
  if (!r.ok) throw new Error(j?.error || `${method} ${p} → ${r.status}`);
  return j;
});
setup.get('/tools', (req, res) => res.json(TOOLS));
setup.post('/tools/:name', w(async (req, res) => {
  if (!TOOLS.some(t => t.name === req.params.name)) return res.status(404).json({ error: `unknown tool ${req.params.name}` });
  try { res.json(await localRunner(req)(req.params.name, req.body || {})); } catch (e) { res.status(400).json({ error: e.message }); }
}));
setup.get('/openapi.json', (req, res) => res.json(openapi({ base: `http://localhost:${Number(process.env.PORT || getSetting('port', 4949))}`, profile: req.query.for || 'all' })));

// ---------- remote access management (Mac only; the guard blocks remote callers) ----------
setup.get('/remote/status', w(async (req, res) => {
  const t = await remote.tunnelStatus();
  const base = t.publicUrl;
  const out = {
    tunnel: t, publicUrl: base, mcpUrl: base ? `${base}/mcp` : null, openapiUrl: base ? `${base}/openapi.json` : null, openapiGptUrl: base ? `${base}/openapi.json?for=gpt` : null,
    localMcp: `node ${path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'mcp', 'server.js')}`, publicPort: remote.remotePort(),
  };
  if (isRemote(req)) return res.json(out); // remote callers don't see who else is connected
  res.json({ ...out, ...remote.connections(), pending: remote.pendingRequests() });
}));
// ---------- AI apps on this Mac (Claude, Claude Code, Codex, Cursor, Gemini, Copilot, Windsurf, LM Studio) ----------
setup.get('/ai-clients', (req, res) => {
  const last = aiClients.lastResult();
  res.json({ auto: aiClients.autoConnectEnabled(), lastRun: last?.at || null, clients: aiClients.CLIENTS.map(c => ({ id: c.id, name: c.name, installed: !!c.detect(), ...(last?.results?.find(r => r.id === c.id) || {}) })), rule: aiClients.RULE });
});
setup.post('/ai-clients/connect', w(async (req, res) => res.json(await aiClients.connectAll({ force: true, remove: req.body?.remove === true, only: Array.isArray(req.body?.only) ? req.body.only : null }))));
setup.get('/remote/pending', (req, res) => res.json(remote.pendingRequests()));
setup.post('/remote/enable', w(async (req, res) => res.json(await remote.enableFunnel({ replace: req.body?.replace === true }))));
setup.post('/remote/auto', w(async (req, res) => res.json(await remote.autoEnable())));
setup.post('/remote/disable', w(async (req, res) => res.json(await remote.disableFunnel())));
setup.post('/remote/keys', (req, res) => res.json(remote.createApiKey(req.body?.name)));
setup.delete('/remote/keys/:id', (req, res) => res.json({ revoked: remote.revokeApiKey(req.params.id) }));
setup.post('/remote/clients/:id/revoke', (req, res) => res.json({ revoked: remote.revokeClient(req.params.id) }));
setup.post('/remote/requests/:id/:decision', (req, res) => {
  if (!['approve', 'deny'].includes(req.params.decision)) return res.status(400).json({ error: 'approve or deny' });
  try { res.json(remote.decideLocally(req.params.id, req.params.decision === 'approve')); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
