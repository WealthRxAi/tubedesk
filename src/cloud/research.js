// The shared research index of the hosted service: public YouTube video and channel data, fetched with the platform
// key on the platform's own daily budget, kept in its own database (<data>/research.sqlite). It belongs to no account,
// and no account's data ever goes into it. Accounts only read it.
//
// YouTube's rules shape it (see youtube-policy-notes.md in the sprint folder):
//  - only public API data is stored, and every row is refreshed or deleted within 30 days (MAX_AGE_DAYS);
//  - nothing calculated is stored: "x times this channel's usual views" is worked out when a row is read
//    (the index_videos view) and always shown as TubeDesk's own calculation;
//  - thumbnails are never downloaded: only YouTube's own image address is kept, for the browser to load.
// The whole thing is off unless TUBEDESK_RESEARCH=1.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db.js';
import { parseDuration, isShort, quotaDay } from '../youtube/client.js';
import { searchIndex, niches as nicheRows, titleFormulas } from '../services/research.js';
import { platformGet, platformCanSpend, platformBudget } from './quota.js';

export const researchOn = () => process.env.TUBEDESK_RESEARCH === '1';
export const researchFile = () => path.join(DATA_DIR, 'research.sqlite');
const DAY = 86400_000;
export const MAX_AGE_DAYS = 29;      // a row older than this is deleted (YouTube allows 30 calendar days)
export const REFRESH_DAYS = 20;      // a row older than this is fetched again when the budget allows
const UPLOADS_EVERY_DAYS = 14;
const SEARCH_HARD_CAP = 5;           // search.list costs 100 units: never more than this many a day, whatever the env says
export const searchCap = () => Math.max(0, Math.min(SEARCH_HARD_CAP, Math.floor(Number(process.env.TUBEDESK_RESEARCH_SEARCHES ?? 2)) || 0));

// What the crawl starts from: YouTube's own "most popular" charts by category and country (1 unit for 50 videos).
export const CATEGORIES = { 1: 'Film & Animation', 2: 'Autos & Vehicles', 10: 'Music', 15: 'Pets & Animals', 17: 'Sports', 20: 'Gaming', 22: 'People & Blogs', 23: 'Comedy', 24: 'Entertainment', 25: 'News & Politics', 26: 'Howto & Style', 27: 'Education', 28: 'Science & Technology' };
const REGIONS = ['US', 'GB', 'CA', 'AU', 'IN'];
const TOPICS = ['for beginners', 'explained', 'how to start', 'tutorial', 'honest review', 'i tried', 'day in the life', 'on a budget', 'easy recipe', 'home workout', 'study tips', 'documentary', 'history of', 'ai tools', 'side hustle', 'diy project', 'travel guide', 'personal finance', 'gardening', 'home repair'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS videos (
  n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, channel_id TEXT NOT NULL, title TEXT NOT NULL, published_at TEXT,
  duration_sec INTEGER, is_short INTEGER NOT NULL DEFAULT 0, views INTEGER, likes INTEGER, comments INTEGER,
  category_id TEXT, thumbnail_url TEXT, fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rv_channel ON videos(channel_id);
CREATE INDEX IF NOT EXISTS idx_rv_fetched ON videos(fetched_at);
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY, title TEXT, subscribers INTEGER, view_count INTEGER, video_count INTEGER, published_at TEXT,
  fetched_at TEXT NOT NULL, uploads_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_rc_fetched ON channels(fetched_at);
CREATE VIRTUAL TABLE IF NOT EXISTS index_fts USING fts5(title, id UNINDEXED, tokenize = 'porter unicode61');
CREATE TABLE IF NOT EXISTS seeds (key TEXT PRIMARY KEY, kind TEXT NOT NULL, last_run TEXT, last_results INTEGER);
CREATE TABLE IF NOT EXISTS crawl_state (key TEXT PRIMARY KEY, value TEXT);
-- The shape the self-hosted scoring code reads. x and the channel average are calculated here, on every read, and
-- stored nowhere.
CREATE VIEW IF NOT EXISTS index_videos AS
  SELECT v.id, v.channel_id, c.title AS channel_title, c.subscribers AS channel_subs,
    CASE WHEN c.video_count > 0 THEN 1.0 * c.view_count / c.video_count ELSE 0 END AS channel_avg, c.published_at AS channel_published,
    v.title, v.published_at, v.duration_sec, v.is_short, v.views, v.likes, v.comments,
    CASE WHEN c.video_count > 0 AND c.view_count > 0 THEN v.views / (1.0 * c.view_count / c.video_count) END AS x,
    v.views / MAX(1.0, julianday('now') - julianday(v.published_at)) AS vpd,
    v.category_id, v.thumbnail_url, v.fetched_at, c.fetched_at AS channel_fetched_at
  FROM videos v JOIN channels c ON c.id = v.channel_id;
`;

let writer = null, reader = null;
function rw() {
  if (writer) return writer;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  writer = new Database(researchFile());
  writer.pragma('journal_mode = WAL');
  writer.exec(SCHEMA);
  const ins = writer.prepare('INSERT OR IGNORE INTO seeds (key, kind) VALUES (?, ?)');
  writer.transaction(() => {
    for (const r of REGIONS) { ins.run(`chart:${r}:`, 'chart'); for (const c of Object.keys(CATEGORIES)) ins.run(`chart:${r}:${c}`, 'chart'); }
    for (const t of TOPICS) ins.run(`topic:${t}`, 'topic');
  })();
  return writer;
}
/** The read-only connection the routes use. null while the index has never been built. */
function ro() {
  if (reader) return reader;
  try { reader = new Database(researchFile(), { readonly: true, fileMustExist: true }); reader.prepare('SELECT 1 FROM index_videos LIMIT 1').get(); }
  catch { try { reader?.close(); } catch { /* */ } reader = null; }
  return reader;
}
export function closeResearch() { for (const h of [writer, reader]) { try { h?.close(); } catch { /* */ } } writer = reader = null; }

const iso = ms => new Date(ms).toISOString();
const stop = e => e?.reason === 'quotaGuard' || /quota/i.test(e?.reason || '');

// Only an address on YouTube's own image host is kept; the image itself is never fetched or stored by TubeDesk.
const ytImage = u => (/^https:\/\/i\d*\.ytimg\.com\//.test(String(u || '')) ? u : null);

// ---------- writing (the crawl only) ----------
function storeVideos(items, now) {
  const d = rw();
  const old = d.prepare('SELECT n, title FROM videos WHERE id = ?');
  const ins = d.prepare('INSERT INTO videos (id, channel_id, title, published_at, duration_sec, is_short, views, likes, comments, category_id, thumbnail_url, fetched_at) VALUES (@id, @channel_id, @title, @published_at, @duration_sec, @is_short, @views, @likes, @comments, @category_id, @thumbnail_url, @fetched_at)');
  const upd = d.prepare('UPDATE videos SET channel_id = @channel_id, title = @title, published_at = @published_at, duration_sec = @duration_sec, is_short = @is_short, views = @views, likes = @likes, comments = @comments, category_id = @category_id, thumbnail_url = @thumbnail_url, fetched_at = @fetched_at WHERE id = @id');
  const ftsDel = d.prepare('DELETE FROM index_fts WHERE rowid = ?'), ftsIns = d.prepare('INSERT INTO index_fts (rowid, title, id) VALUES (?, ?, ?)');
  let added = 0; const seen = [];
  d.transaction(() => {
    for (const v of items || []) {
      const s = v.snippet || {};
      if (!v.id || !s.channelId || !s.title || (s.liveBroadcastContent && s.liveBroadcastContent !== 'none')) continue;
      const dur = parseDuration(v.contentDetails?.duration);
      const row = { id: v.id, channel_id: s.channelId, title: s.title, published_at: s.publishedAt || null, duration_sec: dur, is_short: isShort(dur, s.title, s.description) ? 1 : 0,
        views: Number(v.statistics?.viewCount || 0), likes: Number(v.statistics?.likeCount || 0), comments: Number(v.statistics?.commentCount || 0), category_id: s.categoryId || null,
        thumbnail_url: ytImage(s.thumbnails?.medium?.url || s.thumbnails?.high?.url || s.thumbnails?.default?.url), fetched_at: iso(now) };
      const had = old.get(v.id);
      if (had) { upd.run(row); if (had.title !== row.title) { ftsDel.run(had.n); ftsIns.run(had.n, row.title, row.id); } }
      else { const n = ins.run(row).lastInsertRowid; ftsIns.run(n, row.title, row.id); added++; }
      seen.push(v.id);
    }
  })();
  return { added, seen };
}
function dropVideos(where, ...args) {
  const d = rw();
  return d.transaction(() => {
    const rows = d.prepare(`SELECT n FROM videos WHERE ${where}`).all(...args);
    const a = d.prepare('DELETE FROM index_fts WHERE rowid = ?'), b = d.prepare('DELETE FROM videos WHERE n = ?');
    for (const r of rows) { a.run(r.n); b.run(r.n); }
    return rows.length;
  })();
}
function storeChannels(items, now) {
  const up = rw().prepare(`INSERT INTO channels (id, title, subscribers, view_count, video_count, published_at, fetched_at) VALUES (@id, @title, @subscribers, @view_count, @video_count, @published_at, @fetched_at)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, subscribers = excluded.subscribers, view_count = excluded.view_count, video_count = excluded.video_count, published_at = excluded.published_at, fetched_at = excluded.fetched_at`);
  const seen = [];
  rw().transaction(() => {
    for (const c of items || []) {
      if (!c.id) continue;
      const st = c.statistics || {};
      // a channel that hides its subscriber count is stored with none (it is never listed as a "small channel")
      up.run({ id: c.id, title: c.snippet?.title || '', subscribers: st.hiddenSubscriberCount ? null : Number(st.subscriberCount || 0), view_count: Number(st.viewCount || 0), video_count: Number(st.videoCount || 0), published_at: c.snippet?.publishedAt || null, fetched_at: iso(now) });
      seen.push(c.id);
    }
  })();
  return seen;
}

/**
 * Delete every row YouTube's 30-day rule no longer lets TubeDesk keep: anything not fetched again within MAX_AGE_DAYS.
 * Runs at the start and end of every crawl, and on its own when the crawl is switched off, so a stopped crawl
 * empties the index instead of leaving old data behind.
 */
export function prune({ now = Date.now() } = {}) {
  if (!fs.existsSync(researchFile())) return { videos: 0, channels: 0 };
  const d = rw(), cut = iso(now - MAX_AGE_DAYS * DAY);
  const videos = dropVideos('fetched_at < ?', cut);
  const channels = d.prepare('DELETE FROM channels WHERE fetched_at < ?').run(cut).changes
    + d.prepare('DELETE FROM channels WHERE id NOT IN (SELECT DISTINCT channel_id FROM videos)').run().changes;
  return { videos, channels };
}

const VIDEO_PARTS = 'snippet,statistics,contentDetails';
const get = (endpoint, params) => platformGet(endpoint, params, { bucket: 'research' });
const can = units => platformCanSpend('research', units);
const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const state = { get: k => rw().prepare('SELECT value FROM crawl_state WHERE key = ?').get(k)?.value ?? null, set: (k, v) => rw().prepare('INSERT INTO crawl_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v)) };

/** Channel rows for every video that has none, and for channels going stale (50 channels per unit). */
async function fillChannels(now, out) {
  const d = rw();
  const ids = d.prepare(`SELECT DISTINCT v.channel_id id FROM videos v LEFT JOIN channels c ON c.id = v.channel_id WHERE c.id IS NULL
    UNION SELECT id FROM channels WHERE fetched_at < ? LIMIT 5000`).all(iso(now - REFRESH_DAYS * DAY)).map(r => r.id);
  for (const group of chunks(ids, 50)) {
    if (!can(1)) return;
    const res = await get('channels.list', { part: 'snippet,statistics', id: group.join(','), maxResults: 50 });
    const seen = new Set(storeChannels(res.items, now));
    // a channel YouTube no longer returns is gone or private: its rows go now, not in 30 days
    for (const id of group) if (!seen.has(id)) { out.removed += dropVideos('channel_id = ?', id); d.prepare('DELETE FROM channels WHERE id = ?').run(id); }
    out.channels += seen.size;
  }
}

/**
 * One crawl pass inside today's research budget. Order: delete what is too old, refresh what is going stale,
 * read the charts, a few capped searches, then recent uploads of the smaller channels found.
 */
export async function crawl({ now = Date.now(), log = () => {} } = {}) {
  if (!researchOn()) return { skipped: 'off', pruned: prune({ now }) };
  const d = rw();
  const before = platformBudget('research').units;
  const out = { pruned: prune({ now }), refreshed: 0, removed: 0, added: 0, channels: 0, charts: 0, searches: 0, uploads: 0 };
  try {
    // 1. refresh rows going stale, oldest first, with at most 60% of the day's budget so discovery still happens.
    //    Whatever is not refreshed in time is deleted by prune().
    const refreshCap = Math.floor(platformBudget('research').limit * 0.6);
    for (;;) {
      if (platformBudget('research').units - before >= refreshCap || !can(1)) break;
      const ids = d.prepare('SELECT id FROM videos WHERE fetched_at < ? ORDER BY fetched_at LIMIT 50').all(iso(now - REFRESH_DAYS * DAY)).map(r => r.id);
      if (!ids.length) break;
      const res = await get('videos.list', { part: VIDEO_PARTS, id: ids.join(','), maxResults: 50 });
      const seen = new Set(storeVideos(res.items, now).seen);
      const gone = ids.filter(id => !seen.has(id)); // deleted, private or now live: removed straight away
      for (const g of chunks(gone, 50)) out.removed += dropVideos(`id IN (${g.map(() => '?').join(',')})`, ...g);
      out.refreshed += seen.size;
    }
    // 2. charts not read in the last 20 hours, least recently read first
    const charts = d.prepare("SELECT key FROM seeds WHERE kind = 'chart' AND (last_run IS NULL OR last_run < ?) ORDER BY last_run IS NOT NULL, last_run").all(iso(now - 20 * 3600_000));
    for (const { key } of charts) {
      if (!can(2)) break;
      const [, region, category] = key.split(':');
      let n = 0;
      try {
        const res = await get('videos.list', { part: VIDEO_PARTS, chart: 'mostPopular', regionCode: region, videoCategoryId: category || undefined, maxResults: 50 });
        const r = storeVideos(res.items, now); n = r.seen.length; out.added += r.added; out.charts++;
      } catch (e) { if (stop(e)) throw e; log(`[research] ${key}: ${e.message}`); } // some charts do not exist in some countries
      d.prepare('UPDATE seeds SET last_run = ?, last_results = ? WHERE key = ?').run(iso(now), n, key);
    }
    await fillChannels(now, out);
    // 3. searches: 100 units each, so a handful a day at most
    const dayKey = `searches:${quotaDay(new Date(now))}`;
    let searched = Number(state.get(dayKey) || 0);
    const topics = d.prepare("SELECT key FROM seeds WHERE kind = 'topic' ORDER BY last_run IS NOT NULL, last_run").all();
    for (const { key } of topics) {
      if (searched >= searchCap() || !can(102)) break;
      state.set(dayKey, ++searched); // counted before the call: a failed search still used its 100 units
      const sr = await get('search.list', { part: 'snippet', q: key.slice(6), type: 'video', order: 'viewCount', regionCode: 'US', publishedAfter: iso(now - 90 * DAY), maxResults: 50 });
      const ids = (sr.items || []).map(i => i.id?.videoId).filter(Boolean);
      let n = 0;
      if (ids.length) { const r = storeVideos((await get('videos.list', { part: VIDEO_PARTS, id: ids.join(','), maxResults: 50 })).items, now); n = r.seen.length; out.added += r.added; }
      d.prepare('UPDATE seeds SET last_run = ?, last_results = ? WHERE key = ?').run(iso(now), n, key);
      out.searches++;
    }
    await fillChannels(now, out);
    // 4. recent uploads of the smaller channels (2 units each): what the niche finder and the title formulas feed on
    const todo = d.prepare('SELECT id FROM channels WHERE subscribers IS NOT NULL AND (uploads_at IS NULL OR uploads_at < ?) ORDER BY uploads_at IS NOT NULL, subscribers LIMIT 2000').all(iso(now - UPLOADS_EVERY_DAYS * DAY));
    for (const { id } of todo) {
      if (!can(2)) break;
      d.prepare('UPDATE channels SET uploads_at = ? WHERE id = ?').run(iso(now), id);
      try {
        const pl = await get('playlistItems.list', { part: 'contentDetails', playlistId: 'UU' + id.slice(2), maxResults: 50 });
        const ids = (pl.items || []).map(i => i.contentDetails?.videoId).filter(Boolean);
        if (ids.length) out.added += storeVideos((await get('videos.list', { part: VIDEO_PARTS, id: ids.join(','), maxResults: 50 })).items, now).added;
        out.uploads++;
      } catch (e) { if (stop(e)) throw e; log(`[research] uploads of ${id}: ${e.message}`); }
    }
  } catch (e) {
    if (!stop(e)) { out.error = e.message; log(`[research] ${e.message}`); }
  }
  const after = prune({ now });
  out.pruned = { videos: out.pruned.videos + after.videos, channels: out.pruned.channels + after.channels };
  out.units = platformBudget('research').units - before;
  Object.assign(out, counts(d));
  state.set('last_run', JSON.stringify({ at: iso(now), ...out }));
  return out;
}

const counts = d => ({ videos: d.prepare('SELECT COUNT(*) n FROM videos').get().n, channelsHeld: d.prepare('SELECT COUNT(*) n FROM channels').get().n });

// ---------- reading (what accounts see) ----------
const ATTRIBUTION = 'Video and channel data comes from YouTube (YouTube API Services). Scores and multiples are TubeDesk\'s own calculations, not YouTube data.';
const CALC = 'TubeDesk calculation: a video\'s views divided by its channel\'s average views per video.';
const SOON = 'Research across YouTube is being switched on soon. Your own channel\'s research already works.';
const day = isoStr => (isoStr ? String(isoStr).slice(0, 10) : null);
const clamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; };
const times = x => `${x >= 10 ? Math.round(x) : Math.round(x * 10) / 10}x`;

export function researchStatus() {
  const d = researchOn() ? ro() : null;
  if (!d) return { on: researchOn(), ready: false, videos: 0, channels: 0, message: SOON };
  const s = d.prepare('SELECT COUNT(*) videos, COUNT(DISTINCT channel_id) channels, MIN(fetched_at) oldest, MAX(fetched_at) newest FROM index_videos').get();
  return { on: true, ready: s.videos > 0, videos: s.videos, channels: s.channels, fetched: { oldest: day(s.oldest), newest: day(s.newest) }, ...(s.videos ? {} : { message: SOON }) };
}
/** What every answer carries: where the data is from, when it was fetched, and whose the calculated numbers are. */
function envelope(extra) {
  const st = researchStatus();
  return { ...st, source: 'YouTube public data', attribution: ATTRIBUTION, calculation: CALC, ...(st.ready ? extra() : {}) };
}

export function outliers({ q = '', min = 3, limit = 30, format = 'all' } = {}) {
  q = String(q || '').slice(0, 80);
  return envelope(() => {
    const r = searchIndex({ q, minX: clamp(min, 1, 1000, 3), format: ['long', 'shorts'].includes(format) ? format : 'all', days: 365, limit: clamp(limit, 1, 100, 30) }, ro(), { thumbs: false });
    return { q, count: r.count, results: r.results.map(v => ({
      videoId: v.id, title: v.title, url: `https://www.youtube.com/watch?v=${v.id}`, thumbnail: v.thumbnail_url || null,
      channel: v.channel_title, channelId: v.channel_id, channelUrl: `https://www.youtube.com/channel/${v.channel_id}`,
      views: v.views, likes: v.likes, comments: v.comments, subscribers: v.channel_subs, publishedAt: v.published_at, short: v.is_short, category: CATEGORIES[v.category_id] || null,
      fetchedAt: day(v.fetched_at),
      score: { value: v.x, label: `${times(v.x)} this channel's usual views`, by: 'TubeDesk calculation' },
    })) };
  });
}

export function niches({ q = '', maxSubs = 100000, limit = 20 } = {}) {
  q = String(q || '').slice(0, 80);
  return envelope(() => {
    const d = ro();
    const rows = nicheRows({ q, maxSubs: clamp(maxSubs, 100, 10_000_000, 100000), minVideos: 2, limit: clamp(limit, 1, 50, 20) }, d).filter(r => r.avgX >= 1);
    const fetched = d.prepare('SELECT fetched_at FROM channels WHERE id = ?');
    return { q, count: rows.length, results: rows.map(r => ({
      channelId: r.channelId, channel: r.channel, channelUrl: `https://www.youtube.com/channel/${r.channelId}`, subscribers: r.subscribers, videosSeen: r.videosSeen, topViews: r.topViews,
      sampleTitles: r.sampleTitles, fetchedAt: day(fetched.get(r.channelId)?.fetched_at),
      score: { value: r.avgX, label: `Recent videos average ${times(r.avgX)} this channel's usual views`, by: 'TubeDesk calculation' },
    })) };
  });
}

export function formulas({ q = '', limit = 15 } = {}) {
  q = String(q || '').slice(0, 80);
  return envelope(() => {
    const r = titleFormulas({ q, minX: 2, limit: clamp(limit, 1, 40, 15) }, ro(), { thumbs: false, library: false });
    return { q, sample: r.sample, count: r.formulas.length, results: r.formulas.map(f => ({
      formula: f.formula, uses: f.uses,
      examples: f.examples.filter((e, i, all) => all.findIndex(o => o.title.toLowerCase() === e.title.toLowerCase()) === i).map(e => ({ title: e.title, channel: e.channel, url: `https://www.youtube.com/watch?v=${e.id}` })),
      score: { value: f.medianX, label: `Used by ${f.uses} standout videos, typically ${times(f.medianX)} their channel's usual views`, by: 'TubeDesk calculation' },
    })) };
  });
}
