// Free tools anyone can use without signing in: a channel check (/check) and a title checker (/title-checker).
// They run with NO account: nothing here calls runAs or touches `db`, so no account database can be reached (hosted
// mode refuses database access outside an account). YouTube is read with the platform key through platformGet,
// which counts units in the platform ledger and in this tool's own small daily budget. Results are kept in memory
// for an hour and stored nowhere.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDuration, isShort } from '../youtube/client.js';
import { analyzeTitle } from '../services/packaging.js';
import { estChannelMonthly } from '../services/estimate.js';
import { platformGet, platformCanSpend } from './quota.js';

const PAGES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public-pages');
export const publicToolsOn = () => process.env.TUBEDESK_PUBLIC_TOOLS !== '0';
// Stricter than the app's policy: no inline styles, images only from this server and YouTube's own image hosts.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' https://yt3.ggpht.com https://yt3.googleusercontent.com https://i.ytimg.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const HOUR = 3600_000, CACHE_MAX = 500;
const cache = new Map(); // key → { at, report }
const err = (message, status) => Object.assign(new Error(message), { status });
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

/** A channel id or @handle from what the visitor pasted. No name search: that would cost 100 units. */
export function parseChannel(input) {
  const s = String(input || '').trim().slice(0, 200);
  if (/^UC[\w-]{22}$/.test(s)) return { id: s };
  if (/^@[\w.-]{2,40}$/.test(s)) return { handle: s };
  if (/youtube\.com|youtu\.be/i.test(s)) {
    let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return null; }
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'channel' && /^UC[\w-]{22}$/.test(parts[1] || '')) return { id: parts[1] };
    if (/^@[\w.-]{2,40}$/.test(decodeURIComponent(parts[0] || ''))) return { handle: decodeURIComponent(parts[0]) };
    return null;
  }
  if (/^[\w.-]{3,40}$/.test(s)) return { handle: '@' + s };
  return null;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** The report card, from public data only. Everything calculated says so. */
export function reportCard(channel, videos, now = Date.now()) {
  const st = channel.statistics || {};
  const vids = videos.filter(v => !(v.snippet?.liveBroadcastContent && v.snippet.liveBroadcastContent !== 'none')).map(v => {
    const dur = parseDuration(v.contentDetails?.duration);
    return { id: v.id, title: v.snippet?.title || '', description: v.snippet?.description || '', tags: v.snippet?.tags || [], published_at: v.snippet?.publishedAt, category_id: v.snippet?.categoryId,
      view_count: Number(v.statistics?.viewCount || 0), is_short: isShort(dur, v.snippet?.title, v.snippet?.description) };
  }).sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  const n = vids.length;
  const span = n >= 2 ? Math.max(1, (Date.parse(vids[0].published_at) - Date.parse(vids[n - 1].published_at)) / 86400_000) : 0;
  const perWeek = n >= 2 ? Math.round((n - 1) / span * 7 * 10) / 10 : null;
  const long = vids.filter(v => v.title.length > 70).length, short = vids.filter(v => v.title.length < 20).length;
  const thin = vids.filter(v => v.description.split(/\s+/).filter(Boolean).length < 100).length;
  const fewTags = vids.filter(v => v.tags.length < 5).length;
  const of = `of your last ${plural(n, 'upload', 'uploads')}`;
  const observations = n ? [
    long ? { topic: 'Titles', ok: false, text: `${long} ${of} ${long === 1 ? 'has a title' : 'have titles'} longer than 70 characters. Phones cut those off.` }
      : short ? { topic: 'Titles', ok: false, text: `${short} ${of} ${short === 1 ? 'has a title' : 'have titles'} under 20 characters. That is too short to say what the video is about.` }
      : { topic: 'Titles', ok: true, text: 'Your recent titles are a good length and fit on a phone screen.' },
    thin ? { topic: 'Descriptions', ok: false, text: `${thin} ${of} ${thin === 1 ? 'has a description' : 'have descriptions'} under 100 words. That gives YouTube little to understand the video by.` }
      : { topic: 'Descriptions', ok: true, text: 'Your recent descriptions have enough detail.' },
    fewTags ? { topic: 'Tags', ok: false, text: `${fewTags} ${of} ${fewTags === 1 ? 'has' : 'have'} fewer than five tags.` }
      : { topic: 'Tags', ok: true, text: 'Your recent uploads all have at least five tags.' },
  ] : [];
  const est = n ? estChannelMonthly({}, vids) : null;
  return {
    channel: { id: channel.id, title: channel.snippet?.title || '', handle: channel.snippet?.customUrl || null, url: `https://www.youtube.com/channel/${channel.id}`, thumbnail: channel.snippet?.thumbnails?.default?.url || null },
    subscribers: st.hiddenSubscriberCount ? null : Number(st.subscriberCount || 0),
    videos: Number(st.videoCount || 0),
    uploadsChecked: n,
    uploadsPerWeek: perWeek === null ? null : { value: perWeek, label: 'TubeDesk calculation from the dates of the recent uploads' },
    typicalViews: n ? { value: Math.round(median(vids.map(v => v.view_count))), label: `TubeDesk calculation: the middle view count of the last ${plural(n, 'upload', 'uploads')}` } : null,
    observations,
    earnings: est ? { low: Math.round(est.low), high: Math.round(est.high), per: 'month', label: 'TubeDesk estimate from public view counts and typical ad rates for this kind of channel. It is not a YouTube figure and not this channel\'s real earnings.' } : null,
    source: 'YouTube public data', fetchedAt: new Date(now).toISOString(),
    attribution: 'Channel and video data comes from YouTube (YouTube API Services). Calculations and estimates are TubeDesk\'s own.',
  };
}

export async function checkChannel(input) {
  const ref = parseChannel(input);
  if (!ref) throw err('Paste a link to a YouTube channel, or its @handle.', 400);
  const key = (ref.id || ref.handle).toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < HOUR) return { ...hit.report, cached: true };
  if (!platformCanSpend('public_check', 3)) throw err('The free checks for today are used up. Sign in free to check your own channel now, or come back tomorrow.', 429);
  const get = (endpoint, params) => platformGet(endpoint, params, { bucket: 'public_check' });
  const ch = (await get('channels.list', { part: 'snippet,statistics', ...(ref.id ? { id: ref.id } : { forHandle: ref.handle }) })).items?.[0];
  if (!ch) throw err('No YouTube channel was found for that. Check the link or @handle and try again.', 404);
  let videos = [];
  if (Number(ch.statistics?.videoCount || 0) > 0) {
    const ids = ((await get('playlistItems.list', { part: 'contentDetails', playlistId: 'UU' + ch.id.slice(2), maxResults: 15 }).catch(e => { if (e.status === 404) return { items: [] }; throw e; })).items || []).map(i => i.contentDetails?.videoId).filter(Boolean).slice(0, 15);
    const seen = new Set();
    if (ids.length) videos = ((await get('videos.list', { part: 'snippet,statistics,contentDetails', id: ids.join(','), maxResults: 50 })).items || []).filter(v => v.snippet?.channelId === ch.id && !seen.has(v.id) && seen.add(v.id));
  }
  const report = reportCard(ch, videos);
  for (const [k, v] of cache) if (Date.now() - v.at >= HOUR) cache.delete(k);
  while (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  const entry = { at: Date.now(), report };
  cache.set(key, entry); cache.set(ch.id.toLowerCase(), entry);
  if (ch.snippet?.customUrl) cache.set(ch.snippet.customUrl.toLowerCase(), entry);
  return report;
}

export function publicTools({ limiter }) {
  const r = express.Router();
  if (!publicToolsOn()) return r;
  const page = file => (req, res) => { res.setHeader('Content-Security-Policy', CSP); res.setHeader('Cache-Control', 'public, max-age=300'); res.sendFile(path.join(PAGES, file)); };
  r.get('/check', page('check.html'));
  r.get('/title-checker', page('title-checker.html'));
  r.get('/public/tools.js', page('tools.js'));
  r.get('/public/tools.css', page('tools.css'));
  const checkLimit = limiter({ windowMs: HOUR, max: Number(process.env.TUBEDESK_PUBLIC_CHECK_PER_HOUR || 10), keyOf: req => 'check:' + req.ip });
  const titleLimit = limiter({ windowMs: 60_000, max: Number(process.env.TUBEDESK_PUBLIC_TITLE_PER_MINUTE || 40), keyOf: req => 'title:' + req.ip });
  r.get('/public/check', checkLimit, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await checkChannel(req.query.channel)); }
    catch (e) {
      const status = [400, 404, 429].includes(e.status) ? e.status : e.reason === 'quotaGuard' ? 429 : 502;
      if (status === 502) console.error('[check]', e.message);
      res.status(status).json({ error: status === 502 ? 'YouTube could not be reached just now. Try again in a minute.' : e.reason === 'quotaGuard' ? 'The free checks for today are used up. Sign in free to check your own channel now, or come back tomorrow.' : e.message });
    }
  });
  r.get('/public/title', titleLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const title = String(req.query.title || '').trim().slice(0, 200);
    if (!title) return res.status(400).json({ error: 'Type a title to check.' });
    const a = analyzeTitle(title, { keyword: String(req.query.keyword || '').trim().slice(0, 60) });
    res.json({ title: a.title, score: a.score, checks: a.checks.map(c => ({ name: c.name, pass: c.pass, detail: c.detail })), label: 'TubeDesk checklist score. It is not a prediction of clicks and not a YouTube number.' });
  });
  return r;
}
