// Instagram content agent — one self-running loop per Instagram account, from research to posting to learning.
//
//   research ─► strategy ─► script ─► fact check ─► voice + visuals ─► render ─► frame check ─► cover + caption ─► post
//        ▲                                                                                                        │
//        │   lessons (flops) ◄── lesson agent ◄─┐                                                                 │
//        └── hook bank (hits) ◄── hook agent ◄──┴── analytics agent (after N days, vs the account's usual) ◄──────┤
//                                                                                                                 │
//                                                         reply agent (every 30 minutes, in the account's voice) ◄┘
//
// Every connected Instagram account gets its own brand profile (niche, audience, voice, palette, accounts to watch),
// written once by the AI from the account's own posts and linked YouTube channel, and editable afterwards. No step
// waits for a person: a reel that fails the fact check or the frame check twice is held back (and the day skipped)
// rather than posted.
//
// Research sources, in order: the account's own winning reels (views from insights), tracked Instagram accounts
// (Business Discovery — only on tokens from Instagram API with Facebook Login), and YouTube Shorts outliers in the
// niche (the local outlier index first, one search when it is thin). Nobody else's words are copied: the AI is given
// titles/captions only to learn topics and hook shapes.
import fs from 'node:fs';
import path from 'node:path';
import { db, getSetting, DATA_DIR, registerSchema } from '../db.js';
import * as ai from './ai.js';
import * as accounts from './accounts.js';
import * as slots from './slots.js';
import { cleanScene, sceneText, trimScene, ICONS as DIAGRAM_ICONS } from './diagramreel.js';

const AGENT_DIR = () => path.join(DATA_DIR, 'igagent');
const DAY = 86400e3;
const err = (m, status = 400) => Object.assign(new Error(m), { status });

registerSchema(`
CREATE TABLE IF NOT EXISTS igagent_accounts (
  username TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  niche TEXT, audience TEXT, voice TEXT, style TEXT,
  keywords_json TEXT, watch_json TEXT, palette_json TEXT,
  post_time TEXT,
  replies INTEGER NOT NULL DEFAULT 1,
  replies_error TEXT,
  discovery_ok INTEGER, discovery_checked_at TEXT,
  bootstrapped_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS igagent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  day TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',   -- running | queued | posted | held | failed | cancelled
  stage TEXT,
  topic TEXT, hook TEXT, hook_id INTEGER,
  research_json TEXT, strategy_json TEXT, script_json TEXT, factcheck_json TEXT, framecheck_json TEXT,
  file TEXT, cover TEXT, caption TEXT,
  queue_id INTEGER, publish_at TEXT, media_id TEXT, permalink TEXT,
  views INTEGER, baseline REAL, x REAL, verdict TEXT, reviewed_at TEXT,
  log TEXT NOT NULL DEFAULT '', error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_igagent_runs ON igagent_runs(username, day);
CREATE TABLE IF NOT EXISTS igagent_hooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL, run_id INTEGER, topic TEXT, hook TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',       -- new | used
  used_run_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS igagent_lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL, run_id INTEGER, lesson TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS igagent_replies (
  comment_id TEXT PRIMARY KEY,
  username TEXT NOT NULL, media_id TEXT, author TEXT, text TEXT,
  reply TEXT, reply_id TEXT,
  status TEXT NOT NULL,                     -- replied | skipped | failed
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN fiction INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ } });
registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN voice_id TEXT'); } catch { /* already there */ } });
registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN format TEXT'); } catch { /* already there */ } }); // 'cards' (typographic scenes, default) | 'diagram' (animated workflow map)
registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN brand_mark TEXT'); } catch { /* already there */ } }); // vertical brand text on diagram reels (default @username)
registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN keyword_replies_json TEXT'); } catch { /* already there */ } }); // [{match, dm, reply, fallback}]: fixed replies for comments with a keyword (e.g. "STEPS")
registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN replies_only INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ } }); // keyword replies run even when the daily reel is off
registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN youtube_shorts INTEGER NOT NULL DEFAULT 1'); } catch { /* already there */ } }); // also post each reel as a YouTube Short on the linked channel
registerSchema(h => { try { h.exec('ALTER TABLE igagent_runs ADD COLUMN yt_queue_id INTEGER'); } catch { /* already there */ } });
registerSchema(h => { try { h.exec('ALTER TABLE igagent_accounts ADD COLUMN avatar_days TEXT'); } catch { /* already there */ } }); // weekdays (0=Sun…6=Sat, by publish day) whose reel opens with the HeyGen avatar speaking the hook
registerSchema(h => { try { h.exec('ALTER TABLE igagent_runs ADD COLUMN yt_url TEXT'); } catch { /* already there */ } });

// A run still marked running when TubeDesk starts was cut off by a restart: close it so the account is not blocked.
registerSchema(h => { h.prepare("UPDATE igagent_runs SET status = 'failed', error = 'Interrupted: TubeDesk restarted while this reel was being made.', updated_at = datetime('now') WHERE status = 'running'").run(); });

// ---------- dependencies (swapped in tests) ----------
const deps = {
  ask: (...a) => ai.ask(...a),
  aiProvider: () => ai.aiProvider(),
  ig: async (...a) => (await import('./publish.js')).ig(...a),
  speak: async o => (await import('./voice.js')).speak(o),
  image: async o => (await import('./thumbs.js')).hfImage(o),
  imageAvailable: () => !!(getSetting('higgsfield_api_key', '') && getSetting('higgsfield_api_secret', '')),
  render: async spec => { const ren = await import('./render.js'); const job = ren.render(spec); const done = await ren.waitForJob(job.id, 20 * 60e3); if (done.status !== 'done') throw err(`render failed: ${done.error || done.status}`, 500); return spec.output; },
  frame: async o => (await import('./render.js')).frame(o),
  diagram: async (spec, o) => { const ren = await import('./render.js'); return (await import('./diagramreel.js')).renderDiagram(spec, { ...o, ffmpeg: ren.ffmpegPath(), chrome: getSetting('chrome_path') || undefined }); },
  enqueue: async o => (await import('./clips.js')).enqueue(o),
  ytAuthorized: async ch => (await import('../youtube/oauth.js')).isAuthorized(ch),
  avatarClip: async ({ audio }) => { const r = await (await import('./avatar.js')).create({ audio, aspectRatio: '9:16', wait: true }); if (!r?.file || r.status !== 'completed') throw err(`avatar video ${r?.status || 'failed'}${r?.error ? ': ' + r.error : ''}`, 502); return r.file; },
  cutAudio: async ({ file, from = 0, to, output }) => { const ren = await import('./render.js'); const { execFileSync } = await import('node:child_process'); execFileSync(ren.ffmpegPath(), ['-y', '-loglevel', 'error', '-ss', String(from), '-to', String(to), '-i', file, '-c:a', 'libmp3lame', '-q:a', '2', output]); return output; },
  processQueue: async () => (await import('./clips.js')).processQueue(),
  syncOwn: async () => (await import('./igwatch.js')).syncMedia({ limit: 30 }),
  discover: async u => (await import('./social.js')).syncAccount(u),
  igOutliers: async o => (await import('./social.js')).igOutliers(o),
  ytIndex: async o => (await import('./research.js')).searchIndex(o),
  ytSearch: async (q, o) => (await import('./discovery.js')).searchOutliers(q, o),
  quotaLeft: async () => (await import('../youtube/client.js')).quotaToday().remaining,
  notify: async o => (await import('./notify.js')).notify(o).catch(() => null),
  now: () => Date.now(),
};
export function _setDeps(over) { Object.assign(deps, over); }

// ---------- settings ----------
export function settings() {
  return {
    enabled: getSetting('igagent_enabled', '1') === '1',
    postTime: getSetting('igagent_post_time', '19:00'),
    reviewDays: Number(getSetting('igagent_review_days', 3)),
    hitX: Number(getSetting('igagent_hit_x', 2)),
    flopX: Number(getSetting('igagent_flop_x', 0.5)),
    replies: getSetting('igagent_replies', '1') === '1',
    maxReplies: Number(getSetting('igagent_max_replies', 20)),
    replyDays: Number(getSetting('igagent_reply_days', 7)),
  };
}

// ---------- accounts ----------
const uname = r => String(r.username || r.account_id).toLowerCase();
/** One row per Instagram username (an account connected twice is used once: the brand-linked row, else the default). */
export function igAccounts() {
  const rows = accounts.rows('instagram').filter(r => r.token);
  rows.sort((a, b) => (b.channel_id ? 1 : 0) - (a.channel_id ? 1 : 0) || b.is_default - a.is_default || a.id - b.id);
  const seen = new Set(), out = [];
  for (const r of rows) { const u = uname(r); if (!seen.has(u)) { seen.add(u); out.push(r); } }
  return out;
}
const accountIds = username => accounts.rows('instagram').filter(r => uname(r) === username).map(r => r.account_id);
function rowFor(sel) {
  const s = String(sel || '').trim().replace(/^@/, '').toLowerCase();
  const all = igAccounts();
  const hit = all.find(r => uname(r) === s) || all.find(r => r.account_id === s) || all.find(r => r.channel_id && r.channel_id.toLowerCase() === s);
  if (hit) return hit;
  const r = accounts.resolve('instagram', sel); // brand title/@handle → linked account (throws with the list)
  if (!r) throw err(`No Instagram account for "${sel}".`);
  return all.find(x => uname(x) === uname(r)) || r;
}

const J = (t, d) => { try { return t ? JSON.parse(t) : d; } catch { return d; } };
const cfgRow = u => db.prepare('SELECT * FROM igagent_accounts WHERE username = ?').get(u);
function ensureCfg(username) {
  db.prepare('INSERT INTO igagent_accounts (username) VALUES (?) ON CONFLICT(username) DO NOTHING').run(username);
  return cfgRow(username);
}
const DOWS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const avatarDays = c => String(c?.avatar_days || '').split(',').filter(x => x !== '').map(Number).filter(n => n >= 0 && n <= 6).map(n => DOWS[n]);
const DEFAULT_PALETTE = { bg: '#101318', accent: '#c6ff3d', text: '#ffffff', muted: '#9aa3b2' };
const pubCfg = c => c && ({
  username: c.username, enabled: !!c.enabled, niche: c.niche, audience: c.audience, voice: c.voice, style: c.style,
  keywords: J(c.keywords_json, []), watch: J(c.watch_json, []), palette: { ...DEFAULT_PALETTE, ...J(c.palette_json, {}) },
  postTime: c.post_time || settings().postTime, postTimeIsDefault: !c.post_time, voiceId: c.voice_id || null, format: c.format === 'diagram' ? 'diagram' : 'cards', brandMark: c.brand_mark || null, replies: !!c.replies, repliesOnly: !!c.replies_only, keywordReplies: J(c.keyword_replies_json, []), fiction: !!c.fiction, repliesError: c.replies_error || null, youtubeShorts: c.youtube_shorts !== 0, avatarDays: avatarDays(c),
  instagramResearch: c.discovery_ok === null || c.discovery_ok === undefined ? 'not checked yet' : c.discovery_ok ? 'working' : 'not available on this login type (research uses your own winners + YouTube Shorts outliers)',
  bootstrappedAt: c.bootstrapped_at, updatedAt: c.updated_at,
});

/** Validate keyword reply rules: up to 10 of {match (one word), dm (private message, may hold a link), reply (short public reply), fallback (public reply when the DM can't be sent)}. */
export function cleanKeywordRules(list) {
  if (!Array.isArray(list)) throw err('keywordReplies must be a list of {match, dm, reply, fallback}.');
  return list.slice(0, 10).map(r => {
    const match = String(r?.match || '').trim().replace(/^#/, '');
    if (!/^[\p{L}\p{N}_-]{1,30}$/u.test(match)) throw err(`keywordReplies: "${match}" must be one word (letters, numbers, _ or -).`);
    const dm = String(r?.dm || '').trim().slice(0, 900), reply = String(r?.reply || '').trim().slice(0, 300), fallback = String(r?.fallback || '').trim().slice(0, 300);
    if (!dm && !reply && !fallback) throw err(`keywordReplies: "${match}" needs a dm, reply or fallback text.`);
    return { match, dm, reply, fallback };
  });
}
/** The first rule whose keyword appears in the comment as a whole word, any case ("Steps please!" matches STEPS). */
export function matchKeyword(rules, text) {
  const t = String(text || '');
  return (rules || []).find(r => r?.match && new RegExp(`(^|[^\\p{L}\\p{N}_])${r.match.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}($|[^\\p{L}\\p{N}_])`, 'iu').test(t)) || null;
}
const HEX = /^#[0-9a-f]{6}$/i;
/** Change an account's brand profile or switches. Unknown fields are ignored. */
export function configure(sel, body = {}) {
  const row = rowFor(sel); const u = uname(row); ensureCfg(u);
  const set = {}, b = body || {};
  if (b.enabled !== undefined) set.enabled = b.enabled ? 1 : 0;
  if (b.fiction !== undefined) set.fiction = b.fiction ? 1 : 0;
  if (b.replies !== undefined) { set.replies = b.replies ? 1 : 0; if (b.replies) set.replies_error = null; }
  for (const k of ['niche', 'audience', 'voice', 'style']) if (b[k] !== undefined) set[k] = String(b[k] || '').slice(0, 1200) || null;
  if (b.keywords !== undefined) set.keywords_json = JSON.stringify((Array.isArray(b.keywords) ? b.keywords : String(b.keywords).split(',')).map(s => String(s).trim()).filter(Boolean).slice(0, 12));
  if (b.watch !== undefined) { set.watch_json = JSON.stringify((Array.isArray(b.watch) ? b.watch : String(b.watch).split(',')).map(s => String(s).trim().replace(/^@/, '').toLowerCase()).filter(Boolean).slice(0, 15)); set.discovery_checked_at = null; }
  if (b.palette !== undefined) { const p = {}; for (const [k, v] of Object.entries(b.palette || {})) if (k in DEFAULT_PALETTE && HEX.test(String(v))) p[k] = String(v); set.palette_json = JSON.stringify(p); }
  if (b.voiceId !== undefined) set.voice_id = String(b.voiceId || '').trim().slice(0, 80) || null;
  if (b.format !== undefined) { if (b.format && !['cards', 'diagram'].includes(b.format)) throw err("format must be 'cards' or 'diagram'."); set.format = b.format || null; }
  if (b.repliesOnly !== undefined) set.replies_only = b.repliesOnly ? 1 : 0;
  if (b.youtubeShorts !== undefined) set.youtube_shorts = b.youtubeShorts ? 1 : 0;
  if (b.avatarDays !== undefined) {
    const list = (Array.isArray(b.avatarDays) ? b.avatarDays : String(b.avatarDays || '').split(',')).map(d => String(d).trim().toLowerCase().slice(0, 3)).filter(Boolean);
    const bad = list.filter(d => !DOWS.includes(d)); if (bad.length) throw err(`avatarDays: use mon, tue, wed, thu, fri, sat or sun (got ${bad.join(', ')}).`);
    set.avatar_days = [...new Set(list.map(d => DOWS.indexOf(d)))].sort().join(',') || null;
  }
  if (b.keywordReplies !== undefined) set.keyword_replies_json = JSON.stringify(cleanKeywordRules(b.keywordReplies));
  if (b.brandMark !== undefined) set.brand_mark = String(b.brandMark || '').trim().slice(0, 40) || null;
  if (b.postTime !== undefined) { if (b.postTime && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(b.postTime))) throw err('postTime must be HH:MM (24-hour, local time).'); set.post_time = b.postTime || null; }
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE igagent_accounts SET ${keys.map(k => `${k} = @${k}`).join(', ')}, updated_at = datetime('now') WHERE username = @u`).run({ ...set, u });
  return pubCfg(cfgRow(u));
}

// ---------- runs ----------
const getRun = id => db.prepare('SELECT * FROM igagent_runs WHERE id = ?').get(id);
const pubRun = r => r && ({
  id: r.id, account: '@' + r.username, day: r.day, status: r.status, stage: r.stage, topic: r.topic, hook: r.hook,
  strategy: J(r.strategy_json, null), script: J(r.script_json, null), factCheck: J(r.factcheck_json, null), frameCheck: J(r.framecheck_json, null),
  file: r.file, cover: r.cover, caption: r.caption, publishAt: r.publish_at, mediaId: r.media_id, permalink: r.permalink, youtubeUrl: r.yt_url || null,
  views: r.views, baseline: r.baseline, x: r.x, verdict: r.verdict, reviewedAt: r.reviewed_at,
  log: r.log ? r.log.trim().split('\n').slice(-40) : [], error: r.error, createdAt: r.created_at, updatedAt: r.updated_at,
});
export const run = id => pubRun(getRun(id));
export function runs({ account = null, limit = 30 } = {}) {
  const u = account ? uname(rowFor(account)) : null;
  return db.prepare(`SELECT * FROM igagent_runs ${u ? 'WHERE username = ?' : ''} ORDER BY id DESC LIMIT ?`).all(...(u ? [u, limit] : [limit])).map(pubRun);
}
function upd(id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE igagent_runs SET ${keys.map(k => `${k} = @${k}`).join(', ')}, updated_at = datetime('now') WHERE id = @id`).run({ ...fields, id });
}
function logTo(id) {
  return line => {
    const l = `${new Date(deps.now()).toISOString().slice(11, 19)} ${line}`;
    db.prepare("UPDATE igagent_runs SET log = log || ? || char(10), updated_at = datetime('now') WHERE id = ?").run(l, id);
  };
}
const localDay = (ms = deps.now()) => slots.localParts(ms).date;

// ---------- brand profile (written once, from the account's own posts) ----------
function ownCaptions(username, limit = 25) {
  const ids = accountIds(username); if (!ids.length) return [];
  return db.prepare(`SELECT caption, views, published_at FROM ig_media WHERE ig_user_id IN (${ids.map(() => '?').join(',')}) ORDER BY published_at DESC LIMIT ?`).all(...ids, limit);
}
export async function bootstrap(row, { force = false, log = () => {} } = {}) {
  const u = uname(row); let c = ensureCfg(u);
  if (c.bootstrapped_at && c.niche && !force) return pubCfg(c);
  const ch = row.channel_id ? db.prepare('SELECT title, handle, description FROM channels WHERE id = ?').get(row.channel_id) : null;
  const caps = ownCaptions(u, 25).map(m => `- ${String(m.published_at || '').slice(0, 10)}: ${String(m.caption || '').replace(/\s+/g, ' ').slice(0, 220)}${m.views != null ? ` (${m.views} views)` : ''}`);
  log('writing the brand profile');
  const out = await deps.ask('igagent_profile', `You are setting up an automated Instagram Reels channel for the account @${u}.
${ch ? `It belongs to the brand "${ch.title}"${ch.handle ? ` (${ch.handle})` : ''} on YouTube. Channel description: ${String(ch.description || '').slice(0, 800)}` : 'It is not linked to a YouTube channel.'}
Its recent posts (newest first):
${caps.join('\n') || '(no posts yet — infer from the username)'}

Write the account's brand profile for daily faceless reels. The newest posts show where the account is going now; older posts on a different subject are a past direction — leave them out of the profile.${ch ? ' The niche must fit the YouTube brand above.' : ''} Keep it to one clear niche. Return JSON:
{"niche": "one sentence: what the account is about",
 "audience": "one sentence: who watches and what they want",
 "voice": "one sentence: how the narration and replies sound (tone, vocabulary, what it never does)",
 "style": "one sentence: the visual look of each scene (illustration style, mood)",
 "keywords": ["5 short search phrases for this niche, 1–3 words each"],
 "watch": ["up to 10 real, currently active Instagram usernames of professional creators in this niche, without @"],
 "palette": {"bg": "#rrggbb dark background", "accent": "#rrggbb bright accent", "text": "#rrggbb", "muted": "#rrggbb"}}`, { json: true });
  configure(u, { niche: out.niche, audience: out.audience, voice: out.voice, style: out.style, keywords: out.keywords || [], watch: out.watch || [], palette: out.palette || {} });
  db.prepare("UPDATE igagent_accounts SET bootstrapped_at = datetime('now') WHERE username = ?").run(u);
  return pubCfg(cfgRow(u));
}

// ---------- 1. research ----------
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const clip = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** This account's own reels with views, and the usual (median) views — the baseline for every verdict. */
export function ownReels(username, { before = null } = {}) {
  const ids = accountIds(username); if (!ids.length) return { median: null, reels: [] };
  const rows = db.prepare(`SELECT id, caption, views, published_at FROM ig_media WHERE ig_user_id IN (${ids.map(() => '?').join(',')}) AND views IS NOT NULL AND (product_type = 'REELS' OR media_type = 'VIDEO') ${before ? 'AND published_at < ?' : ''} ORDER BY published_at DESC LIMIT 60`).all(...ids, ...(before ? [before] : []));
  const seen = new Set(), reels = rows.filter(r => !seen.has(r.id) && seen.add(r.id));
  return { median: median(reels.map(r => r.views)), reels };
}

export async function research(row, cfg, { log = () => {} } = {}) {
  const u = uname(row);
  const out = { own: [], ownMedian: null, instagram: [], youtube: [], notes: [] };
  // a. the account's own winners
  const own = ownReels(u);
  out.ownMedian = own.median;
  if (own.median) out.own = own.reels.map(r => ({ caption: clip(r.caption), views: r.views, x: +(r.views / own.median).toFixed(1) })).sort((a, b) => b.x - a.x).slice(0, 6);
  // b. tracked Instagram creators (Business Discovery). Checked at most weekly when the login type does not allow it.
  const watch = J(cfg.watch_json, []).slice(0, 10);
  const recheck = !cfg.discovery_checked_at || deps.now() - Date.parse(cfg.discovery_checked_at.replace(' ', 'T') + 'Z') > 7 * DAY;
  if (watch.length && (cfg.discovery_ok === 1 || recheck)) {
    let ok = 0;
    for (const w of watch) { try { await deps.discover(w); ok++; } catch { /* not professional / not available */ } }
    db.prepare("UPDATE igagent_accounts SET discovery_ok = ?, discovery_checked_at = datetime('now') WHERE username = ?").run(ok ? 1 : 0, u);
    cfg.discovery_ok = ok ? 1 : 0;
    log(ok ? `read ${ok} creator accounts` : 'Instagram did not return other creators for this login type');
  }
  if (cfg.discovery_ok) {
    const rows = await deps.igOutliers({ days: 45, minX: 1.5, limit: 40, reelsOnly: true });
    out.instagram = rows.filter(r => watch.includes(String(r.username).toLowerCase())).slice(0, 12).map(r => ({ account: '@' + r.username, caption: clip(r.caption), x: r.x }));
  } else out.notes.push('Instagram creator research is not available with this token type (needs Instagram API with Facebook Login).');
  // c. YouTube Shorts outliers in the niche: the free local index, then one search when it is thin
  const kws = J(cfg.keywords_json, []);
  const seen = new Set();
  for (const [format, minX] of [['shorts', 2], ['all', 3]]) { // Shorts first; long-form outliers when Shorts are thin
    if (out.youtube.length >= 10) break;
    for (const k of kws) {
      try { for (const v of (await deps.ytIndex({ q: k, minX, format, days: 365, limit: 8 })).results || []) if (!seen.has(v.id)) { seen.add(v.id); out.youtube.push({ title: clip(v.title, 120), x: v.x, views: v.views }); } }
      catch { /* index not built yet */ }
    }
  }
  if (out.youtube.length < 8 && kws.length) {
    const k = kws[Math.floor(deps.now() / DAY) % kws.length];
    try {
      if ((await deps.quotaLeft()) > 2500) {
        const r = await deps.ytSearch(k, { format: 'shorts', publishedWithinDays: 30, sample: 30 });
        for (const v of (r.results || []).slice(0, 12)) if (!seen.has(v.id)) { seen.add(v.id); out.youtube.push({ title: clip(v.title, 120), views: v.view_count, breakout: v.breakout_score }); }
      } else out.notes.push('YouTube quota is low today: skipped the Shorts search.');
    } catch (e) { out.notes.push(`YouTube search failed: ${e.message}`); }
  }
  out.youtube = out.youtube.slice(0, 20);
  log(`research: ${out.own.length} own winners, ${out.instagram.length} creator outliers, ${out.youtube.length} Shorts outliers`);
  return out;
}

// ---------- 2. strategy ----------
function profileText(cfg) {
  return `Account niche: ${cfg.niche}\nAudience: ${cfg.audience}\nVoice: ${cfg.voice}`;
}
export async function strategy(row, cfg, rs) {
  const u = uname(row);
  const recent = db.prepare("SELECT topic FROM igagent_runs WHERE username = ? AND topic IS NOT NULL ORDER BY id DESC LIMIT 20").all(u).map(r => r.topic);
  const hooks = db.prepare("SELECT id, topic, hook FROM igagent_hooks WHERE username = ? AND status = 'new' ORDER BY id DESC LIMIT 9").all(u);
  const lessons = db.prepare('SELECT lesson FROM igagent_lessons WHERE username = ? ORDER BY id DESC LIMIT 10').all(u).map(r => r.lesson);
  const list = (t, a, f) => a.length ? `${t}\n${a.map(f).join('\n')}` : `${t}\n(none yet)`;
  return deps.ask('igagent_strategy', `You are the strategy agent for the Instagram account @${u}. Pick TODAY's reel.
${profileText(cfg)}

${list(`This account's own best reels (x = views ÷ its usual ${rs.ownMedian ?? '?'} views):`, rs.own, r => `- ${r.x}x: ${r.caption}`)}
${list('Breakout reels from creators in the niche (x = engagement ÷ that creator\'s usual):', rs.instagram, r => `- ${r.x}x ${r.account}: ${r.caption}`)}
${list('Breakout YouTube Shorts in the niche:', rs.youtube, r => `- ${r.x ? r.x + 'x' : (r.views || '?') + ' views'}: ${r.title}`)}
${list('Hook bank — new hooks written for this account\'s past hits (id: topic → hook):', hooks, h => `- ${h.id}: ${h.topic} → ${h.hook}`)}
${list('Lessons from this account\'s flops (follow them):', lessons, l => `- ${l}`)}
${list('Topics already used (do not repeat):', recent, t => `- ${t}`)}

Choose one topic inside the account's niche that this audience will stop scrolling for — ignore research items outside the niche, even if they did well. Learn from the patterns (topics, hook shapes), never copy anyone's wording.${cfg.format === 'diagram' ? '\nThis account\'s reels are animated workflow diagrams (a chain of 5–7 connected steps the camera travels along): pick a topic that IS a system, workflow, pipeline or process with concrete steps someone could copy — not a news item or an opinion.' : ''}
If a hook-bank hook fits, you may re-run its topic with that hook (set useHookId). Return JSON:
{"topic": "the reel's subject in under 10 words", "angle": "the specific promise of the reel", "hookShape": "the hook pattern you use and which outlier it came from",
 "hook": "the first spoken sentence, under 14 words", "why": "one sentence", "useHookId": null}`, { json: true });
}

// ---------- 3. script ----------
export async function script(row, cfg, plan) {
  if (cfg.format === 'diagram') return scriptDiagram(row, cfg, plan);
  const out = await deps.ask('igagent_script', `You are the script agent for the Instagram account @${uname(row)}.
${profileText(cfg)}
Reel topic: ${plan.topic}
Angle: ${plan.angle}
Hook (first sentence, keep it or sharpen it): ${plan.hook}

Write a 30–45 second faceless reel, spoken by one narrator: 80–115 words in total, 5–8 scenes.
Rules: scene 1 is the hook and opens a question the rest answers; every following scene earns the next; the last scene lands the payoff and asks viewers one question to answer in the comments.
Plain spoken English, short sentences, no stage directions, no emojis, no hashtags. ${cfg.fiction ? 'This account tells invented stories: first-person story events are fine.' : 'Never present invented events as the account owner\'s real life — no made-up first-person anecdotes ("I typed…", "my friend…", "last night I…"): speak to the viewer ("you"), or describe what many people go through.'} Every factual claim must be true and checkable; if unsure, leave it out — no made-up statistics, quotes or studies.
Return JSON: {"scenes": [{"line": "exact narration for this scene", "onScreen": "2–5 words shown big on screen", "visual": "one-line description of the illustration for this scene, no text in it"}], "headline": "2–5 word cover text"}`, { json: true });
  return normalizeScript(out);
}
// Diagram reels: every scene is one step of a workflow map, with a panel that SHOWS what the line says.
export async function scriptDiagram(row, cfg, plan) {
  const out = await deps.ask('igagent_script', `You are the script agent for the Instagram account @${uname(row)}. This reel is an animated workflow DIAGRAM, not text on screen:
the camera travels along a chain of connected steps (nodes); as each scene is spoken its node lights up and a panel pops up above it showing the concrete thing being said.
${profileText(cfg)}
Reel topic: ${plan.topic}
Angle: ${plan.angle}
Hook (first sentence, keep it or sharpen it): ${plan.hook}

Structure, like a workflow canvas: the reel OPENS on the full map (every step and section visible at once) while scene 1 — the hook — is spoken; then the camera dives into each step in order, section by section, and ends zoomed out on the full map again.
Write a 30–45 second reel, spoken by one narrator: 80–115 words in total. Scene 1 is the hook over the full map: it has NO node and NO panel, and it opens a question the rest answers (e.g. "Here's the whole system…"). Then 5–7 step scenes, one node each, in the order the system runs, grouped into 2–3 sections (consecutive steps share a section, at most 3 steps per section). Every scene earns the next; the last scene lands the payoff and asks viewers one question to answer in the comments.
Plain spoken English, short sentences, no stage directions, no emojis, no hashtags. ${cfg.fiction ? 'This account tells invented stories: first-person story events are fine.' : 'Never present invented events as the account owner\'s real life — no made-up first-person anecdotes: speak to the viewer ("you"), or describe the system.'} Every factual claim (spoken or on screen) must be true and checkable; if unsure, leave it out — no made-up statistics, quotes or studies. Numbers in a panel must be real, or clearly an example (say "example" in the label).
The screen never repeats the narration. Panels show the thing itself: the list, the chat, the numbers, the notification, the before/after. Keep every on-screen text very short.
For each scene:
- line: exact narration
- node (step scenes only): {"title": "1–3 words, the step / tool / agent name", "sub": "2–5 words, what it does", "icon": one of ${DIAGRAM_ICONS.join(', ')}, "section": "1–3 words, the stage this step belongs to, e.g. Research, Make the video, Publish"}
- panel (step scenes only): pick the type that SHOWS the line best, and use at least 4 different types across the reel:
  {"type":"list","title":"≤4 words","icon":"…","items":[{"text":"≤6 words","tag":"≤2 words, optional"}]}  (2–5 items; set "hi": true on the one item that matters most)
  {"type":"steps","title":"≤4 words","items":[{"text":"≤7 words"}]}  (2–4 items)
  {"type":"stats","title":"≤4 words","items":[{"value":"e.g. 3x, 42, $2,000, 40%","label":"≤3 words"}]}  (1–4 items)
  {"type":"chat","messages":[{"from":"you|ai","text":"≤14 words"}]}  (1–3 messages)
  {"type":"phone","app":"≤2 words","title":"≤6 words","body":"≤14 words","button":"≤2 words"}
  {"type":"compare","left":{"title":"≤3 words, the wrong way","items":["≤4 words"]},"right":{"title":"≤3 words, the right way","items":["≤4 words"]}}  (2–3 items each)
  {"type":"quote","text":"≤14 words","by":"≤3 words, optional"}  (only for a real, checkable quote or the exact prompt to copy)
  {"type":"children","items":[{"label":"≤2 words","icon":"…"}]}  (2–4 sub-parts branching below the node)
  {"type":"none"}
Also write "title": the fixed headline at the top for the whole reel, two lines [accent line ≤4 words, white line ≤4 words], e.g. ["My free", "fact-check agent"].
Return JSON: {"title": ["…", "…"], "scenes": [{"line": "hook over the full map"}, {"line": "…", "node": {…}, "panel": {…}}, …], "headline": "2–5 word cover text"}`, { json: true });
  return normalizeScript(out);
}
export function normalizeScript(out) {
  const scenes = (Array.isArray(out?.scenes) ? out.scenes : []).map(s => ({ line: clip(s.line, 400), onScreen: clip(s.onScreen || s.on_screen || s.node?.title, 40), visual: clip(s.visual, 300), ...(s.node || s.panel ? cleanScene(s) : {}) })).filter(s => s.line);
  if (scenes.length < 3) throw err('The script agent returned fewer than 3 scenes.', 500);
  for (const s of scenes) if (!s.onScreen) s.onScreen = s.line.split(/\s+/).slice(0, 4).join(' ');
  const t = Array.isArray(out?.title) ? out.title.map(x => clip(x, 40)).filter(Boolean).slice(0, 2) : out?.title ? [clip(out.title, 40)] : null;
  return { scenes: scenes.slice(0, 10), headline: clip(out.headline || scenes[0].onScreen, 40), text: scenes.map(s => s.line).join(' '), ...(t?.length ? { title: t } : {}) };
}

// ---------- 4. fact check ----------
export async function factCheck(sc, { fiction = false, known = [] } = {}) {
  const out = await deps.ask('igagent_factcheck', `You are a strict fact checker for a short video script. Check every real-world factual claim (numbers, names, dates, how things work, cause and effect, what a product or law does).
Scenes (JSON): ${JSON.stringify(sc.scenes.map(s => ({ line: s.line, onScreen: s.onScreen, ...(s.node ? { screen: sceneText(s), node: s.node, panel: s.panel } : {}) })))}
${known.length ? `The account owner confirmed these facts about their own setup from their own logs — treat them as true, "fact" kind, verdict "true", and do not rewrite lines that rest on them:\n${known.map(k => `- ${k}`).join('\n')}\n` : ''}Give each claim a kind: "fact" (a statement about the real world), "story" (an event inside a clearly fictional or comedic skit) or "opinion" (advice, taste, a take). Only facts get "true", "false" or "unsure"; stories and opinions are always "true".
${fiction ? '' : 'The narrator is the account owner: any first-person event ("I did…", "my friend…", "our group chat…") is a "fact" about the owner\'s real life and is "unsure" unless it is plainly hypothetical — rewrite those lines to speak to the viewer instead.'}
Your own memory is out of date for anything that changes: for every claim about how a current app, AI tool, feature, command, setting, price, limit, law or rule works, verify it NOW with web search against the official docs or another current source (fetch the page) before calling it "true". A claim you could not confirm on a current source is "unsure". Put the source URL in the note.
If any fact is false or unsure, rewrite ONLY those lines so every fact is true (or drop the claim), and return the full scenes array (same number of scenes, same keys); otherwise scenes is null.
Return JSON: {"claims": [{"claim": "...", "kind": "fact|story|opinion", "verdict": "true|false|unsure", "note": "..."}], "ok": true|false, "scenes": null}`, { json: true, web: true });
  const claims = Array.isArray(out?.claims) ? out.claims : [];
  const bad = claims.filter(c => (c.kind || 'fact') === 'fact' && c.verdict && c.verdict !== 'true');
  return { ok: !bad.length, claims, bad, fixed: Array.isArray(out?.scenes) && out.scenes.length === sc.scenes.length ? normalizeScript({ scenes: out.scenes.map((s, i) => ({ ...sc.scenes[i], ...s })), headline: sc.headline, title: sc.title }) : null };
}

async function rewriteClaims(row, cfg, sc, bad) {
  const out = await deps.ask('igagent_script', `You wrote this reel script for @${uname(row)}. A fact checker flagged these claims as false or unverifiable:
${bad.map(c => `- ${c.claim} (${c.verdict}: ${c.note || ''})`).join('\n')}
Scenes (JSON): ${JSON.stringify(sc.scenes)}
Rewrite only the lines that carry those claims so every real-world claim is true, or drop the claim. Keep the hook, the number of scenes and the keys.
Return JSON: {"scenes": [...], "headline": "${sc.headline}"}`, { json: true });
  return normalizeScript({ ...out, title: out?.title || sc.title });
}

// ---------- 5. timing, visuals, timeline ----------
/** Start/end of each scene on the voice track: scene lines are mapped onto the spoken words by word count. */
export function sceneTimes(scenes, words, duration) {
  const counts = scenes.map(s => s.line.split(/\s+/).filter(Boolean).length);
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  const N = words.length;
  const out = []; let cum = 0;
  for (let i = 0; i < scenes.length; i++) {
    const a = Math.min(N - 1, Math.round(cum / total * N)); cum += counts[i];
    const b = Math.min(N - 1, Math.max(a, Math.round(cum / total * N) - 1));
    out.push({ start: i === 0 ? 0 : (N ? words[a].start : duration * (cum - counts[i]) / total), end: N ? words[b].end : duration * cum / total });
  }
  for (let i = 0; i < out.length - 1; i++) out[i].end = out[i + 1].start; // no gaps between scenes
  if (out.length) out[out.length - 1].end = duration;
  return out;
}
/** Break on-screen text into lines of at most maxChars, and a font size that fits the frame. */
export function wrapText(text, maxChars = 12) {
  const words = String(text || '').toUpperCase().replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = []; let cur = '';
  for (const w of words) { if (!cur) cur = w; else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w; else { lines.push(cur); cur = w; } }
  if (cur) lines.push(cur);
  const longest = Math.max(1, ...lines.map(l => l.length));
  return { lines: lines.slice(0, 4), size: Math.max(56, Math.min(128, Math.floor(900 / (longest * 0.8)))) }; // 0.8 em/char fits the widest bold fonts (Arial Black)
}
/** Caption chunks from the voice's word timings: ≤ 3 words and ≤ 16 characters, never across a sentence end. */
export function captionGroups(words = [], { maxWords = 3, maxChars = 16 } = {}) {
  const out = []; let cur = [];
  const flush = () => { if (cur.length) out.push({ text: cur.map(w => w.word).join(' '), start: cur[0].start, end: cur.at(-1).end }); cur = []; };
  for (const w of words) {
    const word = String(w.word || w.text || '').trim(); if (!word) continue;
    if (cur.length && (cur.length >= maxWords || [...cur.map(x => x.word), word].join(' ').length > maxChars)) flush();
    cur.push({ word, start: w.start, end: w.end });
    if (/[.!?…:;,]$/.test(word)) flush();
  }
  flush();
  out.forEach((g, i) => { g.end = out[i + 1] ? out[i + 1].start : g.end + 0.4; });
  return out;
}

export function buildTimeline({ scenes, times, images = [], palette = DEFAULT_PALETTE, handle = '', voice, groups, duration, output }) {
  const W = 1080, H = 1920, P = { ...DEFAULT_PALETTE, ...palette }, n = scenes.length, VO = 0.3;
  const total = +(duration + VO + 0.6).toFixed(2);
  const tracks = [];
  scenes.forEach((s, i) => {
    const t = times[i]; const start = i === 0 ? 0 : +(t.start + VO).toFixed(3); const end = i === n - 1 ? total : +(times[i + 1].start + VO).toFixed(3);
    if (images[i]) {
      tracks.push({ type: 'image', src: images[i], start, end, fit: 'cover', zoom: { from: 1, to: 1.08 } });
      tracks.push({ type: 'box', start, end, x: 0, y: 0, w: W, h: H, color: '#000000', opacity: 0.28 });
    }
    const { lines, size } = wrapText(s.onScreen);
    const blockH = lines.length * Math.round(size * 1.12);
    const top = images[i] ? 300 : 780 - Math.round(blockH / 2);
    tracks.push({ type: 'box', start, end, x: 70, y: top - 70, w: 140, h: 12, color: P.accent, opacity: 1 });
    tracks.push({ type: 'text', text: String(i + 1).padStart(2, '0'), start, end, x: 230, y: top - 92, size: 44, font: 'bold', color: P.accent, stroke: 0 });
    lines.forEach((l, li) => tracks.push({ type: 'text', text: l, start, end, y: top + li * Math.round(size * 1.12), size, font: 'bold', color: li === lines.length - 1 && lines.length > 1 ? P.accent : P.text, stroke: images[i] ? 6 : 0, fadeIn: 0.12 }));
    tracks.push({ type: 'box', start, end, x: 0, y: H - 14, w: Math.round(W * (i + 1) / n), h: 14, color: P.accent, opacity: 1 });
  });
  tracks.push({ type: 'box', start: 0, end: total, x: 60, y: 1222, w: W - 120, h: 150, color: P.text, opacity: 0.07 });
  if (handle) tracks.push({ type: 'text', text: '@' + handle, start: 0, end: total, y: H - 150, size: 38, font: 'regular', color: P.muted, stroke: 0 });
  tracks.push({ type: 'audio', src: voice, start: VO, volume: 1 });
  tracks.push({ type: 'captions', groups: groups.map(g => ({ text: g.text, start: +(g.start + VO).toFixed(3), end: +(g.end + VO).toFixed(3) })), y: 1262, size: 60, font: 'bold', stroke: 6 });
  return { width: W, height: H, fps: 30, duration: total, loudness: -14, background: P.bg, tracks, output };
}

/** The finished reel with the avatar clip laid full-screen over its opening (its own sound off: the reel already carries the same voice). */
export function avatarOverlay({ base, avatar, start = 0, length, output }) {
  return { width: 1080, height: 1920, fps: 30, loudness: -14, tracks: [{ type: 'video', src: base, start: 0 }, { type: 'video', src: avatar, start, duration: length, audio: false, fit: 'cover', focus: [0.5, 0.3] }], output };
}
/** Final mix for a diagram reel: the silent diagram video + voice + soft hits on each step. */
export function diagramTimeline({ silent, voice, spec, palette = DEFAULT_PALETTE, output, VO = 0.3 }) {
  const tracks = [{ type: 'video', src: silent, start: 0, audio: false }, { type: 'audio', src: voice, start: VO, volume: 1 }];
  spec.times.forEach((x, i) => {
    if (i) tracks.push({ type: 'tone', start: +x.start.toFixed(2), kind: 'thump', volume: 0.25 });
    tracks.push({ type: 'tone', start: +(i ? x.start + 0.35 : 0.05).toFixed(2), kind: 'click', volume: 0.2 });
  });
  tracks.push({ type: 'tone', start: +Math.max(0, spec.voiceEnd - 0.5).toFixed(2), kind: 'riser', volume: 0.25 });
  return { width: 1080, height: 1920, fps: 30, duration: spec.total, loudness: -14, background: palette.bg || DEFAULT_PALETTE.bg, tracks, output };
}
/** Everything the diagram page needs, with the voice offset applied. */
export function diagramSpec({ sc, times, words = [], groups = [], duration, palette, brand, VO = 0.3, tail = 2.6 }) {
  const sh = x => +(x + VO).toFixed(3);
  const intro = !sc.scenes[0]?.node && sc.scenes.slice(1).some(s => s.node); // scene 1 = the hook over the full map
  return {
    title: sc.title?.length ? sc.title : [sc.headline || '', ''], brand, palette, intro,
    scenes: sc.scenes.map((s, i) => (intro && i === 0 ? { node: null, panel: { type: 'none' } } : { node: s.node || { title: s.onScreen, sub: '', icon: 'spark' }, panel: s.panel || { type: 'none' } })),
    times: times.map((x, i) => ({ start: i === 0 ? 0 : sh(x.start), end: sh(x.end) })),
    words: words.map(w => ({ word: w.word, start: sh(w.start), end: sh(w.end) })),
    groups: groups.map(g => ({ text: g.text, start: sh(g.start), end: sh(g.end) })),
    voiceEnd: sh(duration), total: +(duration + VO + tail).toFixed(2),
  };
}

async function makeImages(sc, cfg, dir, log, only = null) {
  if (!deps.imageAvailable()) return [];
  const out = [];
  for (let i = 0; i < sc.scenes.length; i++) {
    if (only && !only.includes(i)) { out.push(sc.images?.[i] || null); continue; }
    try {
      const r = await deps.image({ prompt: `${sc.scenes[i].visual}. Style: ${cfg.style || 'clean editorial illustration'}`, suffix: 'vertical 9:16 illustration, no text, no letters, no watermark', aspect: '9:16', output: path.join(dir, `scene-${i + 1}-${Date.now()}.jpg`) });
      out.push(r?.file || null);
    } catch (e) { log(`illustration ${i + 1} unavailable (${e.message}) — using a typographic scene`); out.push(null); }
  }
  return out;
}

// ---------- 6. frame check ----------
export async function frameCheck(file, times, dir, tag = 'a', note = '') {
  const frames = [];
  for (let i = 0; i < times.length; i++) {
    const at = +((times[i].start + times[i].end) / 2 + 0.3).toFixed(2);
    frames.push((await deps.frame({ file, at, width: 540, output: path.join(dir, `check-${tag}-${i + 1}.jpg`) })).file);
  }
  const out = await deps.ask('igagent_framecheck', `These are ${frames.length} frames from a vertical Instagram reel, one per scene (image 1 = scene 1 …).
${note ? note + '\n' : ''}Check each frame for: text cut off at an edge, text overlapping other text, text hard to read against the background, misspelled words, an empty or broken frame, garbled letters or deformed hands/faces inside illustrations.
Return JSON: {"ok": true|false, "problems": [{"scene": 1, "severity": "major|minor", "issue": "...", "newOnScreen": "shorter on-screen text if the text is the problem, else null", "regenerateImage": true|false}]}`, { imagePaths: frames, json: true });
  const problems = (Array.isArray(out?.problems) ? out.problems : []).filter(p => p && Number.isInteger(Number(p.scene)));
  return { ok: !problems.some(p => p.severity === 'major'), problems, frames };
}

// ---------- 7. cover + caption ----------
export async function coverAndCaption(row, cfg, sc, frames) {
  const pick = frames.slice(0, 3);
  const out = await deps.ask('igagent_caption', `You are the packaging agent for the Instagram account @${uname(row)}.
${profileText(cfg)}
Reel narration: ${sc.text}
The images are candidate cover frames (image 1, 2, 3). Pick the one that makes someone stop scrolling and reads clearly as a small grid tile.
Write the caption: line 1 is a hook under 120 characters (not a copy of the narration's first line); then 2–3 short lines of value; then one question that invites a comment; then 3–5 relevant hashtags. No links, no emojis at the start of lines, under 900 characters.
Return JSON: {"cover": 1, "caption": "..."}`, { imagePaths: pick, json: true });
  let caption = String(out?.caption || '').trim();
  if (!caption) caption = `${sc.headline}\n\n${sc.scenes.at(-1).line}`;
  caption = caption.slice(0, 2200);
  const tags = caption.match(/#/g) || []; if (tags.length > 30) caption = caption.replace(/(#\S+\s*){30,}$/, '');
  const idx = Math.max(1, Math.min(pick.length, Number(out?.cover) || 1)) - 1;
  return { coverIndex: idx, caption };
}

// ---------- 8. publish time ----------
export function nextPublishAt(postTime, nowMs = deps.now()) {
  const [h, m] = String(postTime || '19:00').split(':').map(Number);
  const today = slots.localParts(nowMs).date;
  let at = slots.zonedInstant(today, h) + (m || 0) * 60e3;
  if (at < nowMs + 20 * 60e3) { const t = slots.localParts(nowMs + DAY).date; at = slots.zonedInstant(t, h) + (m || 0) * 60e3; }
  return new Date(at).toISOString();
}

// ---------- the daily reel ----------
/** Title/description for the YouTube copy of a reel: the spoken hook as the title (≤ 100 chars with #shorts), the caption as the description. */
export function ytShortParams({ file, channelId, hook, headline, caption, keywords = [] }) {
  let base = String(hook || headline || String(caption || '').split('\n')[0] || 'Short').replace(/\s+/g, ' ').trim();
  if (base.length > 88) base = base.slice(0, 87).replace(/\s+\S*$/, '') + '…';
  const title = `${base} #shorts`;
  const description = `${String(caption || '').trim()}\n\nVoiced by the creator's AI voice clone.`.trim().slice(0, 4900);
  const tags = ['shorts', ...keywords.map(k => String(k).trim()).filter(Boolean)].slice(0, 12);
  return { file, channelId, title, description, tags, privacy: 'private', containsSyntheticMedia: true };
}

export async function makeReel(sel, { force = false, brief = null } = {}) {
  const row = rowFor(sel); const u = uname(row);
  let cfg = ensureCfg(u);
  if (!force && !cfg.enabled) return { account: '@' + u, skipped: 'agent is off for this account' };
  if (deps.aiProvider() === 'none') throw err('The Instagram agent needs an AI provider (Settings → AI).');
  const waiting = db.prepare("SELECT id, publish_at FROM igagent_runs WHERE username = ? AND (status = 'running' OR (status = 'queued' AND publish_at > ?)) ORDER BY id DESC LIMIT 1").get(u, new Date(deps.now()).toISOString());
  if (waiting && !force) return { account: '@' + u, skipped: `reel #${waiting.id} is already ${waiting.publish_at ? `queued for ${waiting.publish_at}` : 'being made'}`, runId: waiting.id };
  const day = localDay();
  if (!force && db.prepare("SELECT 1 FROM igagent_runs WHERE username = ? AND day = ? AND status IN ('queued', 'posted')").get(u, day)) return { account: '@' + u, skipped: 'already made today' };
  const id = db.prepare('INSERT INTO igagent_runs (username, day, stage) VALUES (?, ?, ?)').run(u, day, 'starting').lastInsertRowid;
  const log = logTo(id);
  const dir = path.join(AGENT_DIR(), u, `run-${id}`); fs.mkdirSync(dir, { recursive: true });
  const stage = s => { upd(id, { stage: s }); log(s); };
  try {
    return await accounts.withAccount('instagram', row, async () => {
      stage('profile');
      await bootstrap(row, { log });
      cfg = cfgRow(u);
      // a brief = a hand-written script ({topic, hook, angle, script, facts}); it skips research, strategy and the script agent
      let plan;
      if (brief?.script) { plan = { topic: clip(brief.topic || brief.script.headline || 'hand-written reel', 120), angle: clip(brief.angle || '', 300), hook: clip(brief.hook || brief.script.scenes?.[0]?.line || '', 200), hookShape: 'hand-written brief', why: 'written by hand', useHookId: null }; log('brief: hand-written script'); }
      else {
        stage('research');
        const rs = await research(row, cfg, { log });
        upd(id, { research_json: JSON.stringify(rs) });
        stage('strategy');
        plan = await strategy(row, cfg, rs);
      }
      if (!plan?.topic) throw err('The strategy agent returned no topic.', 500);
      const hook = plan.useHookId ? db.prepare("SELECT * FROM igagent_hooks WHERE id = ? AND username = ? AND status = 'new'").get(Number(plan.useHookId), u) : null;
      if (hook) { plan.hook = hook.hook; db.prepare("UPDATE igagent_hooks SET status = 'used', used_run_id = ? WHERE id = ?").run(id, hook.id); }
      upd(id, { strategy_json: JSON.stringify(plan), topic: clip(plan.topic, 120), hook: clip(plan.hook, 200), hook_id: hook?.id || null });
      log(`topic: ${plan.topic}`);
      stage('script');
      let sc = brief?.script ? normalizeScript(brief.script) : await script(row, cfg, plan);
      const known = Array.isArray(brief?.facts) ? brief.facts.map(f => clip(f, 300)).filter(Boolean) : [];
      stage('fact check');
      let fc = await factCheck(sc, { fiction: !!cfg.fiction, known });
      if (!fc.ok && brief?.script) throw Object.assign(err(`Held: the fact check flagged a hand-written line (${fc.bad.map(c => `${c.claim} — ${c.note || c.verdict}`).join(' | ').slice(0, 300)}).`), { hold: true, fc });
      if (!fc.ok) {
        log(`fact check flagged ${fc.bad.length} claim(s): ${fc.bad.map(c => c.claim).join(' | ').slice(0, 300)}`);
        sc = fc.fixed || await rewriteClaims(row, cfg, sc, fc.bad);
        const fc2 = await factCheck(sc, { fiction: !!cfg.fiction, known });
        if (!fc2.ok) throw Object.assign(err(`Held: claims still unverified after a rewrite (${fc2.bad.map(c => c.claim).join(' | ').slice(0, 200)}).`), { hold: true, fc: fc2 });
        fc = { ...fc2, rewritten: true };
      }
      upd(id, { script_json: JSON.stringify(sc), factcheck_json: JSON.stringify({ ok: fc.ok, rewritten: !!fc.rewritten, claims: fc.claims }) });
      stage('voiceover');
      const vo = await deps.speak({ text: sc.text, ...(cfg.voice_id ? { voiceId: cfg.voice_id } : {}) });
      const duration = vo.duration || (vo.words?.length ? vo.words.at(-1).end : 30);
      const toks = sc.text.split(/\s+/).filter(Boolean); // captions keep the script's punctuation and casing
      if (vo.words?.length === toks.length) vo.words = vo.words.map((w, i) => ({ ...w, word: toks[i] }));
      const times = sceneTimes(sc.scenes, vo.words || [], duration);
      // avatar days: the HeyGen avatar speaks the hook (scene 1) full-screen, lip-synced to the same voice track
      let avatar = null;
      const pubDow = slots.localParts(Date.parse(nextPublishAt(cfg.post_time || settings().postTime))).dow;
      if (avatarDays(cfg).includes(DOWS[pubDow]) && vo.file && times[0]?.end > 0.5) {
        stage('avatar');
        try {
          const hookAudio = await deps.cutAudio({ file: vo.file, from: 0, to: +times[0].end.toFixed(2), output: path.join(dir, `hook-${id}.mp3`) });
          avatar = { file: await deps.avatarClip({ audio: hookAudio }), length: +times[0].end.toFixed(2) };
          log(`avatar hook ready (${avatar.length}s)`);
        } catch (e) { log(`avatar skipped: ${e.message}`); }
      }
      stage('visuals');
      const diagram = cfg.format === 'diagram' && sc.scenes.some(s => s.node);
      sc.images = diagram ? [] : await makeImages(sc, cfg, dir, log);
      const P = pubCfg(cfgRow(u)).palette;
      const output = path.join(dir, `reel-${id}.mp4`);
      const groups = vo.words?.length ? captionGroups(vo.words) : (vo.groups || []);
      const build = () => buildTimeline({ scenes: sc.scenes, times, images: sc.images, palette: P, handle: u, voice: vo.file, groups, duration, output });
      const renderBase = async () => {
        if (!diagram) return deps.render(build());
        const spec = diagramSpec({ sc, times, words: vo.words || [], groups, duration, palette: P, brand: cfg.brand_mark || '@' + u });
        const silent = path.join(dir, `diagram-${id}.mp4`);
        await deps.diagram(spec, { output: silent, log });
        return deps.render(diagramTimeline({ silent, voice: vo.file, spec, palette: P, output }));
      };
      const renderReel = async () => {
        await renderBase();
        if (!avatar) return output;
        const base = path.join(dir, `base-${id}.mp4`); fs.renameSync(output, base);
        return deps.render(avatarOverlay({ base, avatar: avatar.file, start: diagram ? 0.3 : 0, length: avatar.length, output }));
      };
      stage('render');
      await renderReel();
      stage('frame check');
      const fcNote = diagram && !sc.scenes[0]?.node ? 'Frame 1 is a deliberate zoomed-out overview of the whole workflow map: its small text is intended — only flag it if something is broken or overlapping.' : '';
      let fr = await frameCheck(output, times, dir, 'a', fcNote);
      if (fr.problems.length) {
        log(`frame check: ${fr.problems.map(p => `scene ${p.scene} ${p.severity}: ${p.issue}`).join(' | ').slice(0, 400)}`);
        const regen = []; let changed = false;
        for (const p of fr.problems) {
          const i = Number(p.scene) - 1, s = sc.scenes[i]; if (!s) continue;
          if (diagram) { if (p.severity === 'major' && s.node) { sc.scenes[i] = { ...s, ...trimScene(s) }; changed = true; } continue; }
          if (p.newOnScreen && clip(p.newOnScreen, 40) !== s.onScreen) { s.onScreen = clip(p.newOnScreen, 40); changed = true; }
          if (p.regenerateImage && sc.images[i]) regen.push(i);
        }
        if (regen.length) { sc.images = await makeImages(sc, cfg, dir, log, regen); changed = true; }
        if (!changed && !fr.ok) { // a major problem with no suggested fix: shorten that scene's text, the usual culprit
          for (const p of fr.problems.filter(p => p.severity === 'major')) { const s = sc.scenes[Number(p.scene) - 1]; if (s) { s.onScreen = s.onScreen.split(/\s+/).slice(0, 3).join(' '); changed = true; } }
        }
        if (changed) {
          stage('re-render');
          await renderReel();
          const fr2 = await frameCheck(output, times, dir, 'b', fcNote);
          if (!fr2.ok) throw Object.assign(err(`Held: the frame check still found problems after a fix (${fr2.problems.filter(p => p.severity === 'major').map(p => `scene ${p.scene}: ${p.issue}`).join(' | ').slice(0, 300)}).`), { hold: true, fr: fr2 });
          fr = { ...fr2, fixed: true };
        }
      }
      upd(id, { framecheck_json: JSON.stringify({ ok: fr.ok, fixed: !!fr.fixed, problems: fr.problems }), script_json: JSON.stringify(sc), file: output });
      stage('cover + caption');
      const cc = await coverAndCaption(row, cfg, sc, fr.frames);
      const ct = times[cc.coverIndex] || times[0];
      const cover = (await deps.frame({ file: output, at: +((ct.start + ct.end) / 2 + 0.3).toFixed(2), output: path.join(dir, `cover-${id}.jpg`) })).file;
      stage('schedule');
      const publishAt = nextPublishAt(cfg.post_time || settings().postTime);
      const q = await deps.enqueue({ platform: 'instagram', channelId: row.channel_id || null, publishAt, runAt: publishAt, params: { kind: 'reel', file: output, caption: cc.caption, cover, account: row.account_id } });
      upd(id, { status: 'queued', stage: 'queued', cover, caption: cc.caption, queue_id: q?.id ?? null, publish_at: publishAt });
      log(`queued for ${publishAt}`);
      // the same reel as a YouTube Short on the brand's channel, public at the same time (uploaded early as private + publishAt)
      if (cfg.youtube_shorts !== 0 && row.channel_id && await deps.ytAuthorized(row.channel_id)) {
        const yt = ytShortParams({ file: output, channelId: row.channel_id, hook: plan.hook, headline: sc.headline, caption: cc.caption, keywords: J(cfg.keywords_json, []) });
        const runAt = new Date(Date.parse(publishAt) - 90 * 60e3).toISOString();
        const yq = await deps.enqueue({ platform: 'youtube', channelId: row.channel_id, publishAt, runAt, params: yt });
        upd(id, { yt_queue_id: yq?.id ?? null });
        log(`YouTube Short queued for ${publishAt}: "${yt.title}"`);
      } else if (cfg.youtube_shorts !== 0 && row.channel_id) log('YouTube Short skipped: the linked channel is not signed in (Channels → Connect with Google)');
      return { account: '@' + u, ...pubRun(getRun(id)) };
    });
  } catch (e) {
    const held = !!e.hold;
    upd(id, { status: held ? 'held' : 'failed', error: e.message, ...(e.fc ? { factcheck_json: JSON.stringify({ ok: false, claims: e.fc.claims }) } : {}), ...(e.fr ? { framecheck_json: JSON.stringify({ ok: false, problems: e.fr.problems }) } : {}) });
    log(`${held ? 'held' : 'failed'}: ${e.message}`);
    deps.notify({ kind: 'igagent', title: `Instagram agent ${held ? 'held' : 'skipped'} today's reel for @${u}`, body: e.message.slice(0, 300) });
    return { account: '@' + u, ...pubRun(getRun(id)) };
  }
}

/** Render a queued or held reel again from its saved script and voice (e.g. after a renderer fix); it keeps its caption and posting slot. */
export async function rerender(id, { edits = [] } = {}) {
  const r = getRun(Number(id)); if (!r) throw err('run not found', 404);
  if (!['queued', 'held'].includes(r.status)) throw err(`run ${r.id} is ${r.status}; only a queued or held reel can be re-rendered.`);
  let sc = J(r.script_json, null); if (!sc?.scenes?.length) throw err('this run has no saved script.');
  const u = r.username, cfg = cfgRow(u), log = logTo(r.id);
  // optional corrections: [{ scene: 1-based number, line?, node?, panel? }] — a changed line gets a fresh voiceover
  for (const e of Array.isArray(edits) ? edits : []) {
    const k = Number(e.scene) - 1; if (!sc.scenes[k]) throw err(`scene ${e.scene} does not exist.`);
    sc.scenes[k] = { ...sc.scenes[k], ...(e.line ? { line: String(e.line) } : {}), ...(e.node ? { node: { ...sc.scenes[k].node, ...e.node } } : {}), ...(e.panel ? { panel: e.panel } : {}) };
  }
  if (edits.length) { sc = { ...normalizeScript(sc), images: sc.images || [] }; upd(r.id, { script_json: JSON.stringify(sc) }); log(`edited scene(s) ${edits.map(e => e.scene).join(', ')}`); }
  let v = db.prepare('SELECT file, duration, words_json FROM voiceovers WHERE text = ? ORDER BY created_at DESC LIMIT 1').get(sc.text);
  if (!v || !fs.existsSync(v.file)) { const vo = await deps.speak({ text: sc.text, ...(cfg.voice_id ? { voiceId: cfg.voice_id } : {}) }); v = { file: vo.file, duration: vo.duration, words_json: JSON.stringify(vo.words || []) }; log('new voiceover'); }
  let words = J(v.words_json, []); const toks = sc.text.split(/\s+/).filter(Boolean);
  if (words.length === toks.length) words = words.map((w, i) => ({ ...w, word: toks[i] }));
  const duration = v.duration || (words.length ? words.at(-1).end : 30);
  const times = sceneTimes(sc.scenes, words, duration);
  const P = pubCfg(cfg).palette, dir = path.join(AGENT_DIR(), u, `run-${r.id}`), output = r.file || path.join(dir, `reel-${r.id}.mp4`);
  const groups = words.length ? captionGroups(words) : [];
  const diagram = cfg.format === 'diagram' && sc.scenes.some(s => s.node);
  log('re-render');
  if (diagram) {
    const spec = diagramSpec({ sc, times, words, groups, duration, palette: P, brand: cfg.brand_mark || '@' + u });
    const silent = path.join(dir, `diagram-${r.id}.mp4`);
    await deps.diagram(spec, { output: silent, log });
    await deps.render(diagramTimeline({ silent, voice: v.file, spec, palette: P, output }));
  } else await deps.render(buildTimeline({ scenes: sc.scenes, times, images: sc.images || [], palette: P, handle: u, voice: v.file, groups, duration, output }));
  const note = diagram && !sc.scenes[0]?.node ? 'Frame 1 is a deliberate zoomed-out overview of the whole workflow map: its small text is intended — only flag it if something is broken or overlapping.' : '';
  const fr = await frameCheck(output, times, dir, 'r', note);
  if (fr.problems.length) log(`frame check: ${fr.problems.map(p => `scene ${p.scene} ${p.severity}: ${p.issue}`).join(' | ').slice(0, 400)}`);
  const row = rowFor(u);
  const cc = await coverAndCaption(row, cfg, sc, fr.frames);
  const ct = times[cc.coverIndex] || times[0];
  const cover = (await deps.frame({ file: output, at: +((ct.start + ct.end) / 2 + 0.3).toFixed(2), output: r.cover || path.join(dir, `cover-${r.id}.jpg`) })).file;
  upd(r.id, { framecheck_json: JSON.stringify({ ok: fr.ok, fixed: false, problems: fr.problems }), file: output, cover });
  log('re-rendered');
  return pubRun(getRun(r.id));
}

/** Take a queued reel back before it goes out (its publishing-queue entry is cancelled). */
/** Change the caption of a queued or held reel (and of its waiting publish job). */
export function setCaption(id, caption) {
  const r = getRun(Number(id)); if (!r) throw err('run not found', 404);
  const text = String(caption || '').trim();
  if (!text) throw err('caption is empty');
  if (text.length > 2200) throw err('Instagram captions are limited to 2,200 characters.');
  if (!['queued', 'held'].includes(r.status)) throw err(`run ${r.id} is ${r.status}; only a queued or held reel's caption can be changed.`);
  if (r.queue_id) {
    const q = db.prepare('SELECT status, params_json FROM publish_queue WHERE id = ?').get(r.queue_id);
    if (q && q.status !== 'waiting') throw err(`too late: the post is already ${q.status}.`);
    if (q) db.prepare('UPDATE publish_queue SET params_json = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(q.params_json || '{}'), caption: text }), r.queue_id);
  }
  upd(r.id, { caption: text });
  return pubRun(getRun(r.id));
}
export function cancel(id) {
  const r = getRun(Number(id)); if (!r) throw err('run not found', 404);
  if (r.status !== 'queued') throw err(`run ${r.id} is ${r.status}; only a queued reel can be cancelled.`);
  if (r.queue_id) db.prepare("UPDATE publish_queue SET status = 'cancelled', note = 'Cancelled by the Instagram agent' WHERE id = ? AND status = 'waiting'").run(r.queue_id);
  const q = r.queue_id ? db.prepare('SELECT status FROM publish_queue WHERE id = ?').get(r.queue_id) : null;
  if (q && q.status !== 'cancelled') throw err(`too late: the post is already ${q.status}.`);
  if (r.yt_queue_id) db.prepare("UPDATE publish_queue SET status = 'cancelled', note = 'Cancelled by the Instagram agent' WHERE id = ? AND status = 'waiting'").run(r.yt_queue_id);
  upd(r.id, { status: 'cancelled', stage: 'cancelled' });
  return pubRun(getRun(r.id));
}

// ---------- posted? (reads the publishing queue) ----------
export function settle() {
  const out = [];
  for (const r of db.prepare("SELECT * FROM igagent_runs WHERE status = 'queued' AND queue_id IS NOT NULL").all()) {
    const q = db.prepare('SELECT status, result_json, error, publish_at FROM publish_queue WHERE id = ?').get(r.queue_id);
    if (!q) continue;
    if (q.status === 'done') {
      const res = J(q.result_json, {});
      upd(r.id, { status: 'posted', stage: 'posted', media_id: res.id || null, permalink: res.url || null, publish_at: q.publish_at || r.publish_at });
      out.push({ run: r.id, posted: res.url || res.id });
    } else if (q.status === 'failed' || q.status === 'cancelled') {
      upd(r.id, { status: 'failed', stage: 'publish', error: q.error || `publish ${q.status}` });
      out.push({ run: r.id, failed: q.error });
    } else if (q.publish_at && q.publish_at !== r.publish_at) upd(r.id, { publish_at: q.publish_at }); // moved to another slot
  }
  for (const r of db.prepare("SELECT * FROM igagent_runs WHERE yt_queue_id IS NOT NULL AND yt_url IS NULL AND status IN ('queued', 'posted', 'failed')").all()) {
    const q = db.prepare('SELECT status, result_json, error FROM publish_queue WHERE id = ?').get(r.yt_queue_id);
    if (!q) continue;
    if (q.status === 'done') { const res = J(q.result_json, {}); const url = res.url || (res.id ? `https://youtu.be/${res.id}` : null); if (url) { upd(r.id, { yt_url: url }); logTo(r.id)(`YouTube Short uploaded: ${url}`); out.push({ run: r.id, youtube: url }); } }
    else if (q.status === 'failed' || q.status === 'cancelled') { upd(r.id, { yt_url: `failed: ${String(q.error || q.status).slice(0, 200)}` }); logTo(r.id)(`YouTube Short ${q.status}: ${q.error || ''}`); out.push({ run: r.id, youtubeFailed: q.error }); }
  }
  return out;
}

// ---------- analytics agent → hook agent / lesson agent ----------
export async function review({ log = () => {} } = {}) {
  settle();
  const s = settings();
  const cutoff = new Date(deps.now() - s.reviewDays * DAY).toISOString();
  const due = db.prepare("SELECT * FROM igagent_runs WHERE status = 'posted' AND reviewed_at IS NULL AND media_id IS NOT NULL AND publish_at <= ? ORDER BY id").all(cutoff);
  const out = [];
  const synced = new Set();
  for (const r of due) {
    const row = igAccounts().find(a => uname(a) === r.username);
    if (!row) continue;
    try {
      await accounts.withAccount('instagram', row, async () => {
        if (!synced.has(r.username)) { await deps.syncOwn().catch(e => log(`sync @${r.username}: ${e.message}`)); synced.add(r.username); }
        const m = db.prepare('SELECT views FROM ig_media WHERE id = ?').get(r.media_id);
        const base = ownReels(r.username, { before: r.publish_at });
        const others = base.reels.filter(x => x.id !== r.media_id);
        const baseline = median(others.map(x => x.views));
        if (m?.views == null || !baseline || others.length < 3) {
          upd(r.id, { reviewed_at: new Date(deps.now()).toISOString(), verdict: 'unknown', views: m?.views ?? null, baseline });
          out.push({ run: r.id, verdict: 'unknown', reason: m?.views == null ? 'no view count (insights permission?)' : 'not enough earlier reels for a baseline' });
          return;
        }
        const x = +(m.views / baseline).toFixed(2);
        const verdict = x >= s.hitX ? 'hit' : x <= s.flopX ? 'flop' : 'normal';
        upd(r.id, { views: m.views, baseline, x, verdict, reviewed_at: new Date(deps.now()).toISOString() });
        const cfg = cfgRow(r.username);
        const sc = J(r.script_json, { text: '' });
        if (verdict === 'hit') {
          const h = await deps.ask('igagent_hooks', `A reel on @${r.username} got ${x}x the account's usual views.
${profileText(cfg)}
Topic: ${r.topic}
Its hook: ${r.hook}
Narration: ${sc.text}
Write 3 NEW hooks for the same topic, each a different shape (e.g. question, bold claim, mistake, number, story), under 14 words, all true. Return JSON: {"hooks": ["...", "...", "..."]}`, { json: true });
          const hooks = (h?.hooks || []).map(x => clip(x, 200)).filter(Boolean).slice(0, 3);
          for (const k of hooks) db.prepare('INSERT INTO igagent_hooks (username, run_id, topic, hook) VALUES (?, ?, ?, ?)').run(r.username, r.id, r.topic, k);
          deps.notify({ kind: 'igagent', title: `Hit on @${r.username}: ${x}x usual views`, body: `${r.topic}\n${hooks.length} new hooks queued for testing.` });
          out.push({ run: r.id, verdict, x, hooks });
        } else if (verdict === 'flop') {
          const hits = db.prepare("SELECT topic, hook, x FROM igagent_runs WHERE username = ? AND verdict = 'hit' ORDER BY id DESC LIMIT 5").all(r.username);
          const l = await deps.ask('igagent_lesson', `A reel on @${r.username} got only ${x}x the account's usual views.
${profileText(cfg)}
Flop — topic: ${r.topic} · hook: ${r.hook}
Narration: ${sc.text}
Recent hits for comparison: ${hits.map(h => `${h.x}x "${h.topic}" (hook: ${h.hook})`).join(' | ') || 'none yet'}
Write ONE concrete lesson the strategy agent should follow from now on (one sentence, specific, e.g. "Question hooks beat list hooks for this audience"). Return JSON: {"lesson": "..."}`, { json: true });
          const lesson = clip(l?.lesson, 300);
          if (lesson) db.prepare('INSERT INTO igagent_lessons (username, run_id, lesson) VALUES (?, ?, ?)').run(r.username, r.id, lesson);
          out.push({ run: r.id, verdict, x, lesson });
        } else out.push({ run: r.id, verdict, x });
      });
    } catch (e) { out.push({ run: r.id, error: e.message }); }
  }
  if (out.length) log(`[igagent] reviewed ${out.length}`);
  return out;
}

// ---------- reply agent ----------
const PERMISSION = /code (10|200|190|3)\b|permission|not authorized|OAuthException|missing.*scope/i;
/**
 * Comments that carry a keyword (e.g. "STEPS") get a fixed answer: the dm text as a private reply to the comment
 * (links work there), then the short public reply. If Instagram refuses the DM, the public reply uses fallback
 * (which may carry the link as text). Returns the comments no rule matched.
 */
async function keywordReplies(row, u, rules, comments) {
  const counts = { replied: 0, failed: 0 }, rest = [];
  const save = db.prepare('INSERT OR IGNORE INTO igagent_replies (comment_id, username, media_id, author, text, reply, reply_id, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const b of comments) {
    const rule = matchKeyword(rules, b.text);
    if (!rule) { rest.push(b); continue; }
    let dmOk = false, dmErr = null;
    if (rule.dm) {
      try { await deps.ig(`${row.account_id}/messages`, { method: 'POST', params: { recipient: JSON.stringify({ comment_id: b.id }), message: JSON.stringify({ text: rule.dm }) } }); dmOk = true; }
      catch (e) { dmErr = e.message; }
    }
    const text = dmOk ? rule.reply : (rule.fallback || rule.reply || (!rule.dm ? '' : rule.dm.slice(0, 300)));
    let replyId = null, replyErr = null;
    if (text) {
      try { replyId = (await deps.ig(`${b.id}/replies`, { method: 'POST', params: { message: text } }))?.id || null; }
      catch (e) {
        replyErr = e.message;
        if (!dmOk && PERMISSION.test(e.message)) {
          db.prepare('UPDATE igagent_accounts SET replies_error = ? WHERE username = ?').run(e.message.slice(0, 300), u);
          return { counts, rest, error: e.message };
        }
      }
    }
    const ok = dmOk || !!replyId;
    const note = clip(`keyword:${rule.match}${dmOk ? ' dm sent' : rule.dm ? ` dm failed: ${dmErr}` : ''}${replyErr ? ` reply failed: ${replyErr}` : ''}`, 200);
    save.run(b.id, u, b.media, b.author, b.text, [dmOk ? `DM: ${rule.dm}` : '', replyId ? text : ''].filter(Boolean).join(' | ') || null, replyId, ok ? 'replied' : 'failed', note);
    if (ok) counts.replied++; else counts.failed++;
  }
  return { counts, rest };
}
export async function replyAccount(row, { log = () => {} } = {}) {
  const u = uname(row); const cfg = ensureCfg(u); const s = settings();
  const rules = J(cfg.keyword_replies_json, []);
  const aiReplies = !!cfg.enabled; // AI replies need the full agent profile; replies_only accounts answer keyword comments only
  if (!cfg.replies || !(cfg.enabled || (cfg.replies_only && rules.length))) return { account: '@' + u, skipped: 'replies off' };
  return accounts.withAccount('instagram', row, async () => {
    const since = deps.now() - s.replyDays * DAY;
    let media;
    try { media = (await deps.ig(`${row.account_id}/media`, { params: { fields: 'id,timestamp,comments_count,caption', limit: 20 } })).data || []; }
    catch (e) { return { account: '@' + u, error: e.message }; }
    media = media.filter(m => Date.parse(String(m.timestamp).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) >= since && m.comments_count > 0);
    const pending = [];
    for (const m of media) {
      let cs;
      try { cs = (await deps.ig(`${m.id}/comments`, { params: { fields: 'id,text,username,timestamp,replies{username}', limit: 50 } })).data || []; }
      catch (e) {
        if (PERMISSION.test(e.message)) { db.prepare('UPDATE igagent_accounts SET replies_error = ? WHERE username = ?').run(e.message.slice(0, 300), u); if (!cfg.replies_error) deps.notify({ kind: 'igagent', title: `Can't read comments on @${u}`, body: 'The Instagram token lacks the comments permission (instagram_business_manage_comments). Reconnect the account with it to turn on auto-replies.' }); return { account: '@' + u, error: e.message }; }
        continue;
      }
      for (const c of cs) {
        if (!c.id || String(c.username || '').toLowerCase() === u) continue;
        if ((c.replies?.data || []).some(r => String(r.username || '').toLowerCase() === u)) continue;
        if (db.prepare('SELECT 1 FROM igagent_replies WHERE comment_id = ?').get(c.id)) continue;
        pending.push({ id: c.id, media: m.id, post: clip(m.caption, 160), author: c.username, text: clip(c.text, 400) });
      }
    }
    if (cfg.replies_error) db.prepare('UPDATE igagent_accounts SET replies_error = NULL WHERE username = ?').run(u);
    const kw = await keywordReplies(row, u, rules, pending.slice(0, s.maxReplies));
    if (kw.error) return { account: '@' + u, ...kw.counts, error: kw.error };
    const batch = aiReplies ? kw.rest : [];
    if (!batch.length) {
      if (kw.counts.replied) log(`[igagent] @${u}: answered ${kw.counts.replied} keyword comment(s)`);
      return { account: '@' + u, replied: kw.counts.replied, skipped: 0, failed: kw.counts.failed };
    }
    const out = await deps.ask('igagent_replies', `You reply to comments on the Instagram account @${u} as the account itself.
${profileText(cfg)}
Comments (JSON): ${JSON.stringify(batch.map(b => ({ id: b.id, post: b.post, from: b.author, comment: b.text })))}
For each comment write a short, specific, human reply in the account's voice (under 200 characters; answer questions directly; thank praise briefly with substance, not "thanks!!"). No links, no hashtags, no promises, no prices, no personal, medical, legal or investment advice beyond general information.
Set reply to null (skip) for spam, bots, hate, harassment, giveaways/scams, or anything a reply would make worse.
Return JSON: {"replies": [{"id": "...", "reply": "..." or null, "reason": "why skipped, if skipped"}]}`, { json: true });
    const byId = Object.fromEntries((out?.replies || []).map(r => [String(r.id), r]));
    let replied = 0, skipped = 0, failed = 0;
    for (const b of batch) {
      const r = byId[b.id];
      const text = r?.reply ? clip(r.reply, 300) : '';
      if (!text) { db.prepare('INSERT OR IGNORE INTO igagent_replies (comment_id, username, media_id, author, text, status, note) VALUES (?, ?, ?, ?, ?, ?, ?)').run(b.id, u, b.media, b.author, b.text, 'skipped', clip(r?.reason || 'no reply', 200)); skipped++; continue; }
      try {
        const res = await deps.ig(`${b.id}/replies`, { method: 'POST', params: { message: text } });
        db.prepare('INSERT OR IGNORE INTO igagent_replies (comment_id, username, media_id, author, text, reply, reply_id, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(b.id, u, b.media, b.author, b.text, text, res?.id || null, 'replied');
        replied++;
      } catch (e) {
        if (PERMISSION.test(e.message)) { db.prepare('UPDATE igagent_accounts SET replies_error = ? WHERE username = ?').run(e.message.slice(0, 300), u); deps.notify({ kind: 'igagent', title: `Can't reply on @${u}`, body: 'The Instagram token lacks permission to reply to comments. Reconnect the account with instagram_business_manage_comments.' }); return { account: '@' + u, replied, error: e.message }; }
        db.prepare('INSERT OR IGNORE INTO igagent_replies (comment_id, username, media_id, author, text, reply, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(b.id, u, b.media, b.author, b.text, text, 'failed', clip(e.message, 200));
        failed++;
      }
    }
    replied += kw.counts.replied; failed += kw.counts.failed;
    if (replied) log(`[igagent] @${u}: replied to ${replied} comment(s)`);
    return { account: '@' + u, replied, skipped, failed };
  });
}
export const replyFor = sel => replyAccount(rowFor(sel));
export const refreshProfile = sel => bootstrap(rowFor(sel), { force: true });
export function replies({ account = null, limit = 50 } = {}) {
  const u = account ? uname(rowFor(account)) : null;
  return db.prepare(`SELECT * FROM igagent_replies ${u ? 'WHERE username = ?' : ''} ORDER BY created_at DESC LIMIT ?`).all(...(u ? [u, limit] : [limit]));
}

// ---------- whole-desk entry points (scheduler) ----------
let busy = null;
/** The daily pass: settle what was posted, review older reels (hooks + lessons), then make today's reel for every account. */
export function daily(opts = {}) {
  if (busy) return busy;
  busy = (async () => {
    const out = { reviewed: [], made: [] };
    if (!settings().enabled) return { skipped: 'Instagram agent is off (igagent_enabled)' };
    out.reviewed = await review(opts).catch(e => [{ error: e.message }]);
    for (const row of igAccounts()) {
      try { out.made.push(await makeReel(row.username || row.account_id)); }
      catch (e) { out.made.push({ account: '@' + uname(row), error: e.message }); }
    }
    return out;
  })().finally(() => { busy = null; });
  return busy;
}
export const isBusy = () => !!busy;
/** Every 30 minutes: settle posted reels and answer new comments on every account. */
export async function tick(opts = {}) {
  const out = { settled: settle(), replies: [] };
  if (!settings().enabled || !settings().replies) return out;
  for (const row of igAccounts()) { try { out.replies.push(await replyAccount(row, opts)); } catch (e) { out.replies.push({ account: '@' + uname(row), error: e.message }); } }
  return out;
}

/** One board: every account's profile, switches, latest reels, hook bank, lessons and reply counts. */
export function status() {
  const s = settings();
  const list = igAccounts().map(row => {
    const u = uname(row); const c = pubCfg(ensureCfg(u));
    const last = db.prepare('SELECT * FROM igagent_runs WHERE username = ? ORDER BY id DESC LIMIT 5').all(u).map(r => ({ id: r.id, day: r.day, status: r.status, stage: r.stage, topic: r.topic, publishAt: r.publish_at, permalink: r.permalink, x: r.x, verdict: r.verdict, error: r.error }));
    const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM igagent_replies WHERE username = ? AND created_at >= datetime('now', '-7 days') GROUP BY status").all(u).map(r => [r.status, r.n]));
    return {
      ...c, accountId: row.account_id, brand: row.channel_id ? db.prepare('SELECT title FROM channels WHERE id = ?').get(row.channel_id)?.title || null : null,
      postTime: c.postTime || s.postTime, reels: last,
      hookBank: db.prepare("SELECT id, topic, hook FROM igagent_hooks WHERE username = ? AND status = 'new' ORDER BY id DESC LIMIT 9").all(u),
      lessons: db.prepare('SELECT lesson, created_at FROM igagent_lessons WHERE username = ? ORDER BY id DESC LIMIT 10').all(u),
      replies7d: { replied: counts.replied || 0, skipped: counts.skipped || 0, failed: counts.failed || 0 },
    };
  });
  return { settings: s, visuals: `${deps.imageAvailable() ? 'AI illustrations (Higgsfield) + typography' : 'typographic scenes (add a Higgsfield API key for illustrated scenes)'}; accounts with format 'diagram' get animated workflow maps`, busy: isBusy(), accounts: list };
}
