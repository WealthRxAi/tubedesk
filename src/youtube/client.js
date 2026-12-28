// YouTube Data API v3 client with transparent caching and a quota ledger.
// Every call is logged to api_log so the Settings page can show real quota use.
import crypto from 'node:crypto';
import { db, getSetting, setSetting, CLOUD } from '../db.js';
import { getAccessToken } from './oauth.js';
import { fetchRetry } from '../lib/http.js';
import { noteWrite } from '../services/changelog.js';

// YouTube's daily quota resets at midnight Pacific, so the ledger counts Pacific days (not UTC, not local).
const PT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ptParts = d => Object.fromEntries(PT.formatToParts(d).map(x => [x.type, x.value]));
export function quotaDay(d = new Date()) { const p = ptParts(d); return `${p.year}-${p.month}-${p.day}`; }
/** Milliseconds until the next Pacific midnight (when YouTube resets the quota) — computed, not searched. */
export function msUntilQuotaReset(now = new Date()) {
  const p = ptParts(now);
  const target = Date.UTC(+p.year, +p.month - 1, +p.day + 1, 0, 0); // next midnight as if UTC
  let t = target;
  for (let i = 0; i < 3; i++) { const q = ptParts(new Date(t)); t += target - Date.UTC(+q.year, +q.month - 1, +q.day, +q.hour, +q.minute); }
  return Math.max(0, t - now.getTime());
}
const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded']);
const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'backendError']);
const reasonOf = body => body?.error?.errors?.[0]?.reason || body?.error?.status || 'error';
// a 403 that is really "slow down" (not "no more quota today") is worth retrying
const retryable403 = async res => res.status === 403 && RATE_REASONS.has(reasonOf(await res.json().catch(() => ({}))));

const BASE = process.env.YT_API_BASE || 'https://www.googleapis.com/youtube/v3';
const SUGGEST_URL = process.env.YT_SUGGEST_URL || 'https://suggestqueries.google.com/complete/search';

// Since June 2026 Google counts searches and uploads in buckets of their own: 100 search.list calls and 100
// videos.insert calls a day, 1 unit each, apart from the 10,000 units every other method shares.
// https://developers.google.com/youtube/data/determine_quota_cost
export const BUCKET = { 'search.list': 'search', 'videos.insert': 'uploads' };
const BUCKET_LIMIT = { search: () => Number(getSetting('yt_search_limit', 100)), uploads: () => Number(getSetting('yt_upload_limit', 100)) };
const BUCKET_WORD = { search: 'searches', uploads: 'uploads' };
const exhaustedKey = endpoint => 'yt_quota_exhausted' + (!CLOUD && BUCKET[endpoint] ? '_' + BUCKET[endpoint] : '');
function markExhausted(endpoint) {
  setSetting(exhaustedKey(endpoint), quotaDay());
  if (CLOUD || !BUCKET[endpoint]) quotaHooks.exhausted?.(quotaDay());
}

// Published quota costs (units) for the endpoints this app uses.
// The hosted service shares one Google project between every account, so there a search still weighs 100 of the
// platform's units: that keeps all accounts together under Google's 100 searches a day.
export const COST = {
  'channels.list': 1,
  'videos.list': 1,
  'playlistItems.list': 1,
  'playlists.list': 1,
  'playlists.insert': 50,
  'playlistItems.insert': 50,
  'search.list': CLOUD ? 100 : 1,
  'videos.insert': 1,
  'commentThreads.list': 1,
  'comments.list': 1,
  'comments.insert': 50,
  'videos.update': 50,
  'captions.list': 50,
  'captions.download': 200,
  'videoCategories.list': 1,
  'i18nRegions.list': 1,
  'thumbnails.set': 50,
};

export class YouTubeError extends Error {
  constructor(message, { status, reason, endpoint } = {}) {
    super(message);
    this.name = 'YouTubeError';
    this.status = status;
    this.reason = reason;
    this.endpoint = endpoint;
  }
}

export const DEFAULT_TTL = {
  channel: 6 * 3600,        // channel stats
  videoStats: 3 * 3600,     // video stats
  uploads: 3600,            // playlist items
  search: 24 * 3600,        // search.list is expensive: cache a full day
  trending: 3 * 3600,
  comments: 1800,
  categories: 7 * 24 * 3600,
};

function cacheKey(endpoint, params, scope) {
  const h = crypto.createHash('sha1').update(endpoint + JSON.stringify(params) + '|' + (scope || '')).digest('hex');
  return `yt:${endpoint}:${h}`;
}

export function cacheGet(key) {
  const row = db.prepare('SELECT value, expires_at FROM api_cache WHERE key = ?').get(key);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM api_cache WHERE key = ?').run(key);
    return null;
  }
  return JSON.parse(row.value);
}
export function cacheSet(key, value, ttlSec) {
  db.prepare('INSERT INTO api_cache(key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at')
    .run(key, JSON.stringify(value), Date.now() + ttlSec * 1000);
}
export function cacheClear(prefix = '') {
  if (!prefix) return db.prepare('DELETE FROM api_cache').run().changes;
  return db.prepare('DELETE FROM api_cache WHERE key LIKE ?').run(prefix + '%').changes;
}

// The hosted service shares one Google project between all accounts, so it installs these to keep a platform-wide
// count next to each account's own ledger. Self-hosted TubeDesk leaves them empty.
export const quotaHooks = { record: null, check: null, exhausted: null };

export function logApi({ api, endpoint, units, cached, ms, ok = 1 }) {
  if (api === 'data' && units > 0) quotaHooks.record?.(quotaDay(), units);
  db.prepare('INSERT INTO api_log(day, api, endpoint, units, cached, ms, ok) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(quotaDay(), api, endpoint, units, cached ? 1 : 0, ms || 0, ok ? 1 : 0);
}

export function quotaToday() {
  const day = quotaDay();
  // searches and uploads are counted by call in their own buckets (self-hosted); everything else by units
  const own = CLOUD ? ['videos.insert'] : Object.keys(BUCKET);
  const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN endpoint IN (${own.map(() => '?').join(',')}) THEN 0 ELSE units END),0) AS units, COUNT(*) AS calls, SUM(cached) AS cached FROM api_log WHERE day = ? AND api = 'data'`).get(...own, day);
  const bucket = name => {
    const endpoint = Object.keys(BUCKET).find(e => BUCKET[e] === name);
    const used = db.prepare("SELECT COUNT(*) AS n FROM api_log WHERE day = ? AND api = 'data' AND endpoint = ? AND cached = 0").get(day, endpoint).n;
    const limit = BUCKET_LIMIT[name](), out = getSetting('yt_quota_exhausted_' + name, '') === day;
    return { used, limit, remaining: out ? 0 : Math.max(0, limit - used), exhausted: out };
  };
  const limit = Number(getSetting('yt_quota_limit', 10000));
  const exhausted = getSetting('yt_quota_exhausted', '') === day; // Google said "no more today" (other apps on the same project count too)
  return { day, units: row.units, calls: row.calls, cached: row.cached || 0, limit, remaining: exhausted ? 0 : Math.max(0, limit - row.units), exhausted, search: bucket('search'), uploads: bucket('uploads'), resetsInMinutes: Math.round(msUntilQuotaReset() / 60000) };
}

export function quotaHistory(days = 14) {
  return db.prepare(`SELECT day, SUM(units) AS units, COUNT(*) AS calls, SUM(cached) AS cached
    FROM api_log WHERE api = 'data' GROUP BY day ORDER BY day DESC LIMIT ?`).all(days);
}

function assertQuota(units, { essential = false, endpoint = '' } = {}) {
  quotaHooks.check?.(units, { essential });
  const q = quotaToday();
  const name = CLOUD ? null : BUCKET[endpoint];
  if (name) {
    const b = q[name];
    if (b.remaining < 1) throw new YouTubeError(`YouTube allows ${b.limit} ${BUCKET_WORD[name]} a day through its API and today's are used (${b.used} of ${b.limit}). It resets at midnight Pacific (in about ${Math.ceil(q.resetsInMinutes / 60)} h).`, { status: 429, reason: 'quotaGuard' });
    return;
  }
  if (q.exhausted) throw new YouTubeError(`YouTube says today's API quota is used up. It resets at midnight Pacific (in about ${Math.ceil(q.resetsInMinutes / 60)} h); scheduled work picks up again then.`, { status: 429, reason: 'quotaGuard' });
  // the reserve is kept for essential calls (scheduled uploads, autopilot reverts), so research can't starve them
  const reserve = essential ? 0 : Number(getSetting('yt_quota_reserve', 500));
  if (q.units + units > q.limit - reserve) {
    throw new YouTubeError(CLOUD
      ? (q.units >= q.limit - reserve
        ? `This account has used today's YouTube data allowance (${q.units} of ${q.limit} units). It resets at midnight Pacific; everything already loaded still works.`
        : `This needs ${units} units of YouTube data and this account has ${q.limit - reserve - q.units} left today (${q.units} of ${q.limit} used). Smaller requests may still fit; the allowance resets at midnight Pacific, and everything already loaded still works.`)
      : `Daily YouTube API quota guard: ${q.units}/${q.limit} units used today; this call needs ${units}. Resets at midnight Pacific. Raise the limit in Settings if your project has a higher quota.`, { status: 429, reason: 'quotaGuard' });
  }
}

/**
 * ytGet('videos.list', {part:'snippet', id:'...'}, {ttl, channelId})
 *  - endpoint is "resource.method"; GET requests use the resource path.
 *  - channelId: when set, the request is authorized with that owned channel's OAuth token
 *    (required for mine=true, analytics, and private data). Otherwise the API key is used.
 */
export async function ytGet(endpoint, params = {}, { ttl = 3600, channelId = null, noCache = false, essential = false } = {}) {
  const [resource] = endpoint.split('.');
  const units = COST[endpoint] ?? 1;
  const key = cacheKey(endpoint, params, channelId);
  if (!noCache) {
    const hit = cacheGet(key);
    if (hit) { logApi({ api: 'data', endpoint, units: 0, cached: 1 }); return hit; }
  }
  assertQuota(units, { essential, endpoint });
  const url = new URL(`${BASE}/${resource}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  const headers = { Accept: 'application/json' };
  if (channelId) {
    headers.Authorization = `Bearer ${await getAccessToken(channelId)}`;
  } else {
    const apiKey = getSetting('yt_api_key');
    if (!apiKey) throw new YouTubeError('No YouTube Data API key configured. Add one in Settings.', { status: 401, reason: 'noApiKey' });
    url.searchParams.set('key', apiKey);
  }
  const t0 = Date.now();
  const res = await fetchRetry(url, { headers }, { retryStatus: retryable403 });
  const ms = Date.now() - t0;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    logApi({ api: 'data', endpoint, units, cached: 0, ms, ok: 0 });
    const reason = reasonOf(body);
    if (QUOTA_REASONS.has(reason)) markExhausted(endpoint);
    throw new YouTubeError(body?.error?.message || `YouTube API error ${res.status}`, { status: res.status, reason, endpoint });
  }
  logApi({ api: 'data', endpoint, units, cached: 0, ms });
  if (ttl > 0) cacheSet(key, body, ttl);
  return body;
}

/** Authenticated write (POST/PUT) on behalf of an owned channel. Never cached. */
// Writes that are safe to repeat (setting the same metadata or thumbnail twice changes nothing).
const IDEMPOTENT_WRITES = new Set(['videos.update', 'thumbnails.set', 'playlists.update']);
export async function ytWrite(endpoint, { method = 'POST', params = {}, json = null, channelId, rawBody = null, contentType = null, essential = false }) {
  if (!channelId) throw new YouTubeError('Write operations need an owned, authorized channel.', { status: 401 });
  const [resource] = endpoint.split('.');
  const units = COST[endpoint] ?? 50;
  assertQuota(units, { essential, endpoint });
  const url = new URL(`${BASE}/${resource}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  const headers = { Authorization: `Bearer ${await getAccessToken(channelId)}`, Accept: 'application/json' };
  let body;
  if (rawBody) { headers['Content-Type'] = contentType || 'application/octet-stream'; body = rawBody; }
  else if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const t0 = Date.now();
  const res = await fetchRetry(url, { method, headers, body }, { timeoutMs: 90_000, idempotent: !CLOUD && IDEMPOTENT_WRITES.has(endpoint), retryStatus: retryable403 }); // hosted: a write is repeated only when it never left this server
  const ms = Date.now() - t0;
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    logApi({ api: 'data', endpoint, units, cached: 0, ms, ok: 0 });
    const reason = reasonOf(out);
    if (QUOTA_REASONS.has(reason)) markExhausted(endpoint);
    throw new YouTubeError(out?.error?.message || `YouTube API error ${res.status}`, { status: res.status, reason, endpoint });
  }
  logApi({ api: 'data', endpoint, units, cached: 0, ms });
  noteWrite(endpoint, { json, params, channelId }); // every change made on YouTube is shown to the creator (services/changelog.js)
  return out;
}

/** Google's public suggest endpoint (YouTube autocomplete). Free, no quota, no key. */
/**
 * Autocomplete suggestions come from an undocumented Google endpoint, not from YouTube API Services. YouTube's
 * Developer Policies (III.D.7, III.I.14) rule out undocumented APIs for an audited API client, so the hosted service
 * never calls it (TUBEDESK_SUGGEST=1 overrides, for a private deployment). The self-hosted install keeps it.
 */
export const suggestAllowed = () => process.env.TUBEDESK_CLOUD !== '1' || process.env.TUBEDESK_SUGGEST === '1';
export async function suggest(query, { country = 'US', lang = 'en' } = {}) {
  if (!suggestAllowed()) return Object.assign([], { failed: true, off: true });
  const key = cacheKey('suggest', { query, country, lang });
  const hit = cacheGet(key);
  if (hit) return hit;
  const url = new URL(SUGGEST_URL);
  url.searchParams.set('client', 'firefox');
  url.searchParams.set('ds', 'yt');
  url.searchParams.set('gl', country);
  url.searchParams.set('hl', lang);
  url.searchParams.set('q', query);
  const t0 = Date.now();
  try {
    const res = await fetchRetry(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, { retries: 2, timeoutMs: 10_000 });
    const text = await res.text();
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed?.[1]) ? parsed[1].map(x => Array.isArray(x) ? x[0] : x).filter(Boolean) : [];
    logApi({ api: 'suggest', endpoint: 'suggest', units: 0, cached: 0, ms: Date.now() - t0 });
    cacheSet(key, list, 24 * 3600);
    return list;
  } catch (e) {
    logApi({ api: 'suggest', endpoint: 'suggest', units: 0, cached: 0, ms: Date.now() - t0, ok: 0 });
    return Object.assign([], { failed: true }); // empty, and marked so callers can tell an outage from "nobody searches this"
  }
}

// ---------- helpers ----------
export function parseDuration(iso) {
  if (!iso) return 0;
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso);
  if (!m) return 0;
  const [, d, h, mi, s] = m.map(x => Number(x || 0));
  return d * 86400 + h * 3600 + mi * 60 + s;
}

export function isShort(durationSec, title = '', description = '') {
  // YouTube Shorts: vertical video up to 3 minutes. The API does not expose aspect ratio, so
  // the rule is: ≤ 180 s, or the #shorts marker in the title/description.
  if (/#shorts?\b/i.test(title) || /#shorts?\b/i.test(description)) return true;
  return durationSec > 0 && durationSec <= 180;
}

export function bestThumb(thumbs) {
  if (!thumbs) return null;
  return (thumbs.maxres || thumbs.standard || thumbs.high || thumbs.medium || thumbs.default)?.url || null;
}

export function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
