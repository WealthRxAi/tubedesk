// Look up any YouTube channel from a link, @handle or channel id, without adding it to the account.
// Read-only: nothing is written to the channels table, so a lookup never uses up a tracked-competitor place.
// Costs 3 to 4 YouTube units (channel + its uploads list + their numbers) and never uses search.list (100 units).
import { db } from '../db.js';
import { ytGet, DEFAULT_TTL } from '../youtube/client.js';
import { channelFromResource, fetchVideosByIds, channelHistory } from './channels.js';
import { estChannelMonthly, estVideoRevenue } from './estimate.js';

export const VIDEO_ESTIMATE_LABEL = 'Estimate from views and niche, not YouTube data.';
export const CHANNEL_ESTIMATE_LABEL = 'TubeDesk estimate from recent views and niche, not YouTube data.';

export class LookupError extends Error { constructor(message, status = 400) { super(message); this.status = status; this.name = 'LookupError'; } }
const HELP = 'Paste a channel link (youtube.com/@name), an @handle, or a channel id that starts with UC.';

/** Work out what the person pasted. Returns { id } | { handle } | { user } | { videoId }, or throws a LookupError in plain words. */
export function parseChannelRef(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new LookupError(`Type or paste a channel first. ${HELP}`);
  if (s.length > 200) throw new LookupError(`That is too long to be a channel. ${HELP}`);
  if (/^UC[\w-]{22}$/.test(s)) return { id: s };
  if (/^@[\w.-]{3,30}$/.test(s)) return { handle: s };
  if (/^(https?:\/\/)?([\w-]+\.)*(youtube\.com|youtu\.be)(\/|$)/i.test(s)) {
    let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { throw new LookupError(`That link could not be read. ${HELP}`); }
    const parts = u.pathname.split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch { return p; } });
    if (/youtu\.be$/i.test(u.hostname) && /^[\w-]{11}$/.test(parts[0] || '')) return { videoId: parts[0] };
    if (parts[0] === 'channel' && /^UC[\w-]{22}$/.test(parts[1] || '')) return { id: parts[1] };
    if (/^@[\w.-]{3,30}$/.test(parts[0] || '')) return { handle: parts[0] };
    if (parts[0] === 'user' && /^[\w.-]{1,60}$/.test(parts[1] || '')) return { user: parts[1] };
    if (parts[0] === 'c' && /^[\w.-]{3,30}$/.test(parts[1] || '')) return { handle: '@' + parts[1], custom: true };
    if (parts[0] === 'watch' && /^[\w-]{11}$/.test(u.searchParams.get('v') || '')) return { videoId: u.searchParams.get('v') };
    if ((parts[0] === 'shorts' || parts[0] === 'live') && /^[\w-]{11}$/.test(parts[1] || '')) return { videoId: parts[1] };
    throw new LookupError(`That YouTube link does not point to a channel or a video. ${HELP}`);
  }
  if (/^https?:\/\//i.test(s) || /^[\w-]+(\.[\w-]+)+\//.test(s)) throw new LookupError(`That is not a YouTube link. ${HELP}`);
  if (/^[\w.-]{3,30}$/.test(s)) return { handle: '@' + s }; // a bare name is tried as a handle
  throw new LookupError(`That does not look like a channel. ${HELP}`);
}

/** The channel resource for a reference, using only 1-unit calls. */
async function resolveRef(ref, shown) {
  const part = 'snippet,statistics,contentDetails';
  const one = async params => (await ytGet('channels.list', { part, ...params }, { ttl: DEFAULT_TTL.channel })).items?.[0] || null;
  let item = null;
  if (ref.id) item = await one({ id: ref.id });
  else if (ref.handle) item = await one({ forHandle: ref.handle });
  else if (ref.user) item = await one({ forUsername: ref.user });
  else if (ref.videoId) {
    const v = await ytGet('videos.list', { part: 'snippet', id: ref.videoId }, { ttl: DEFAULT_TTL.videoStats });
    const cid = v.items?.[0]?.snippet?.channelId;
    if (!cid) throw new LookupError('That video was not found on YouTube. It may be private or deleted.', 404);
    item = await one({ id: cid });
  }
  if (!item) {
    throw new LookupError(ref.custom
      ? `No channel was found for "${shown}". Old youtube.com/c/ links do not always work. Open the channel on YouTube and paste its @handle instead.`
      : `No channel was found for "${shown}". Check the spelling, or open the channel on YouTube and paste its link.`, 404);
  }
  return item;
}

const round1 = x => Math.round(x * 10) / 10;
/** Uploads per week over the last 8 weeks (or over the span we can see, for channels that upload more than 50 in that time). */
export function uploadsPerWeek(uploads, now = Date.now()) {
  const times = uploads.map(v => new Date(v.published_at).getTime()).filter(Number.isFinite).sort((a, b) => b - a);
  if (!times.length) return 0;
  const windowDays = 56;
  const inWindow = times.filter(t => now - t <= windowDays * 86400000).length;
  if (inWindow === times.length && times.length >= 50) {
    const span = Math.max(1, (now - times[times.length - 1]) / 86400000);
    return round1(times.length / span * 7);
  }
  return round1(inWindow / (windowDays / 7));
}

/** The earnings estimate for one video, as a labelled range. Works for any video with a view count. */
export function videoEstimate(v) {
  const e = estVideoRevenue(v);
  return { low: e.low, high: e.high, currency: 'USD', niche: e.niche, per1000Views: [e.rpmLow, e.rpmHigh], label: VIDEO_ESTIMATE_LABEL };
}

export async function lookupChannel(input) {
  const ref = parseChannelRef(input);
  const c = channelFromResource(await resolveRef(ref, String(input).trim().slice(0, 80)));
  let uploads = [];
  if (c.uploads_playlist && c.video_count > 0) {
    // a channel with its uploads hidden answers 404 here; the rest of the lookup still stands
    const page = await ytGet('playlistItems.list', { part: 'contentDetails', playlistId: c.uploads_playlist, maxResults: 50 }, { ttl: DEFAULT_TTL.uploads }).catch(e => { if (e.status === 404) return { items: [] }; throw e; });
    const ids = (page.items || []).map(i => i.contentDetails?.videoId).filter(Boolean);
    if (ids.length) uploads = (await fetchVideosByIds(ids)).filter(v => v.channel_id === c.id).sort((a, b) => new Date(b.published_at) - new Date(a.published_at));
  }
  const m = estChannelMonthly(c, uploads);
  const known = db.prepare('SELECT kind FROM channels WHERE id = ?').get(c.id);
  const history = known ? channelHistory(c.id, 90) : null;
  return {
    channel: {
      id: c.id, title: c.title, handle: c.handle, thumbnail: c.thumbnail, country: c.country, startedAt: c.published_at,
      subscribers: c.subscriber_count, totalViews: c.view_count, videos: c.video_count, url: `https://www.youtube.com/channel/${c.id}`,
    },
    uploadsPerWeek: uploadsPerWeek(uploads),
    monthlyEarnings: uploads.length
      ? { low: m.low, high: m.high, currency: 'USD', niche: m.niche, monthlyViews: m.monthlyViews, basedOnUploads: m.sample, label: CHANNEL_ESTIMATE_LABEL }
      : { low: null, high: null, currency: 'USD', label: CHANNEL_ESTIMATE_LABEL, missing: 'This channel has no public uploads to estimate from.' },
    recentUploads: uploads.slice(0, 12).map(v => ({
      id: v.id, title: v.title, thumbnail: v.thumbnail, views: v.view_count, publishedAt: v.published_at, short: !!v.is_short,
      url: `https://www.youtube.com/watch?v=${v.id}`, earnings: videoEstimate(v),
    })),
    tracked: known ? (known.kind === 'owned' ? 'yours' : 'competitor') : false,
    growth: history
      ? { available: history.length >= 2, days: history, note: history.length >= 2 ? `From the ${history.length} daily readings TubeDesk has saved for this channel.` : 'TubeDesk saves one reading a day for channels you track. Growth shows here after the second day.' }
      : { available: false, days: [], note: 'Growth history is only kept for channels you track. This lookup shows the channel as it is today and does not add it to your tracked channels.' },
    youtubeUnitsUsed: 'About 3 units of your daily YouTube allowance, and nothing if the same channel was looked up in the last few hours.',
  };
}
