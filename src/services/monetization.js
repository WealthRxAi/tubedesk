// Two things a creator asks about money, both built only from numbers TubeDesk already holds for their own channel:
//  - when the channel reaches the YouTube Partner Program at its current pace (a projection, with its inputs shown)
//  - a media kit: the channel's real numbers on one printable page, with a labelled sponsor-rate estimate
import { db } from '../db.js';
import { analyticsQuery } from '../youtube/analytics.js';
import { getChannel, channelHistory, hydrateVideo } from './channels.js';
import { mean, median } from './stats.js';

export const YPP = { subscribers: 1000, watchHours: 4000, watchWindowDays: 365, shortsViews: 10_000_000, shortsWindowDays: 90 };
const DAY = 86400000;
const HORIZON_DAYS = 365 * 3;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const round1 = x => Math.round(x * 10) / 10;

/**
 * The day a rolling total (the sum of the last `window` days) first reaches `need`, if every coming day brings `pace`.
 * `series` is the daily values so far, oldest first. Old days drop out of the window as new ones come in.
 */
export function rollingReach(series, window, need, pace) {
  const s = series.slice(-window);
  while (s.length < window) s.unshift(0);
  let total = s.reduce((a, x) => a + x, 0);
  if (total >= need) return { met: true, days: 0, total, ceiling: Math.max(total, pace * window) };
  const ceiling = pace * window;
  for (let d = 1; d <= Math.min(HORIZON_DAYS, window); d++) {
    total += pace - s[d - 1];
    if (total >= need) return { met: false, days: d, total: series.slice(-window).reduce((a, x) => a + x, 0), ceiling };
  }
  return { met: false, days: null, total: series.slice(-window).reduce((a, x) => a + x, 0), ceiling };
}

/**
 * Pure projection. Inputs:
 *   subs, subsPerDay (null when unknown), dailyHours (long-form watch hours per day, oldest first, or null),
 *   shorts { last90, last28 } views (or null), now (ms).
 */
export function projectYpp({ subs, subsPerDay = null, dailyHours = null, shorts = null, now = Date.now() }) {
  const dateIn = days => (days === null || days === undefined ? null : iso(now + days * DAY));
  // subscribers
  const s = { now: subs, needed: YPP.subscribers, perDay: subsPerDay === null ? null : round1(subsPerDay), met: subs >= YPP.subscribers, days: null, date: null, reason: null };
  if (s.met) s.days = 0;
  else if (subsPerDay === null) s.reason = 'TubeDesk does not have enough history yet to see how fast subscribers are growing.';
  else if (subsPerDay <= 0) s.reason = 'Subscribers are not growing at the moment, so there is no date to project.';
  else { const d = Math.ceil((YPP.subscribers - subs) / subsPerDay); if (d > HORIZON_DAYS) s.reason = 'At this pace it is more than three years away.'; else s.days = d; }
  s.date = s.met ? null : dateIn(s.days);

  // watch hours in the last 12 months
  let w = null;
  if (dailyHours) {
    const pace = mean(dailyHours.slice(-28)) || 0;
    const r = rollingReach(dailyHours, YPP.watchWindowDays, YPP.watchHours, pace);
    w = { last12Months: Math.round(r.total), needed: YPP.watchHours, perDay: round1(pace), neededPerDay: round1(YPP.watchHours / YPP.watchWindowDays), met: r.met, days: r.days, date: r.met ? null : dateIn(r.days), reason: null };
    if (!r.met && r.days === null) w.reason = `At ${round1(pace)} hours a day the channel levels off near ${Math.round(r.ceiling).toLocaleString('en-US')} hours in 12 months. It takes about ${w.neededPerDay} hours a day to reach 4,000.`;
  }
  // Shorts views in the last 90 days
  let sh = null;
  if (shorts) {
    const last28 = Math.max(0, shorts.last28 || 0), last90 = Math.max(last28, shorts.last90 || 0);
    const pace = last28 / 28, older = (last90 - last28) / 62;
    const series = [...Array(62).fill(older), ...Array(28).fill(pace)];
    const r = rollingReach(series, YPP.shortsWindowDays, YPP.shortsViews, pace);
    sh = { last90Days: Math.round(last90), needed: YPP.shortsViews, perDay: Math.round(pace), neededPerDay: Math.ceil(YPP.shortsViews / YPP.shortsWindowDays), met: r.met, days: r.days, date: r.met ? null : dateIn(r.days), reason: null };
    if (!r.met && r.days === null) sh.reason = `At ${Math.round(pace).toLocaleString('en-US')} Shorts views a day the channel levels off near ${Math.round(r.ceiling).toLocaleString('en-US')} views in 90 days. It takes about ${sh.neededPerDay.toLocaleString('en-US')} a day to reach 10 million.`;
  }
  // a route is reached on the later of its two dates
  const route = part => {
    if (!part) return { known: false, met: false, days: null, date: null };
    const known = (s.met || s.days !== null) && (part.met || part.days !== null);
    const days = known ? Math.max(s.days || 0, part.days || 0) : null;
    return { known, met: s.met && part.met, days, date: known && days > 0 ? dateIn(days) : null };
  };
  const longForm = route(w), shortsRoute = route(sh);
  const options = [['longForm', longForm], ['shorts', shortsRoute]].filter(([, r]) => r.known).sort((a, b) => a[1].days - b[1].days);
  const best = options[0] || null;
  return {
    subscribers: s, watchHours: w, shortsViews: sh,
    routes: { longForm, shorts: shortsRoute },
    alreadyEligible: longForm.met || shortsRoute.met,
    eligibleOn: best && !best[1].met ? best[1].date : null,
    fastestRoute: best ? best[0] : null,
  };
}

const rangeOf = days => ({ startDate: iso(Date.now() - days * DAY), endDate: iso(Date.now()) });
const isShorts = row => /short/i.test(String(row.creatorContentType || ''));

export async function monetizationForecast(channelId) {
  const ch = getChannel(channelId);
  if (!ch || ch.kind !== 'owned') throw Object.assign(new Error('The forecast is for your own connected channel.'), { status: 404 });
  const missing = [];
  let subsPerDay = null, subsSource = null, dailyHours = null, hoursNote = null, shorts = null;

  if (ch.authorized) {
    try {
      const r = await analyticsQuery(channelId, { ...rangeOf(90), metrics: 'subscribersGained,subscribersLost', dimensions: 'day', sort: 'day' });
      const last = r.rows.slice(-28);
      if (last.length >= 7) { subsPerDay = last.reduce((a, x) => a + (x.subscribersGained || 0) - (x.subscribersLost || 0), 0) / last.length; subsSource = `YouTube Analytics, subscribers gained minus lost over the last ${last.length} days`; }
    } catch { /* falls back to saved readings below */ }
    try {
      const r = await analyticsQuery(channelId, { ...rangeOf(365), metrics: 'estimatedMinutesWatched,views', dimensions: 'day', sort: 'day' });
      let longShare = 1;
      try {
        const by = await analyticsQuery(channelId, { ...rangeOf(365), metrics: 'views,estimatedMinutesWatched', dimensions: 'creatorContentType' });
        const all = by.rows.reduce((a, x) => a + (x.estimatedMinutesWatched || 0), 0);
        if (all > 0) longShare = by.rows.filter(x => !isShorts(x)).reduce((a, x) => a + (x.estimatedMinutesWatched || 0), 0) / all;
        hoursNote = longShare < 1 ? `Shorts watch time (${Math.round((1 - longShare) * 100)}% of the total) is left out, because YouTube does not count it toward the 4,000 hours.` : 'All of the watch time is from long videos and live streams.';
      } catch { hoursNote = 'This includes Shorts watch time, which YouTube does not count toward the 4,000 hours, so the real figure may be lower.'; }
      dailyHours = r.rows.map(x => (x.estimatedMinutesWatched || 0) / 60 * longShare);
      if (!dailyHours.length) { dailyHours = null; missing.push('YouTube Analytics has no watch time for this channel yet.'); }
    } catch (e) { missing.push(`Watch hours could not be read from YouTube Analytics (${e.message}).`); }
    try {
      const [a, b] = await Promise.all([90, 28].map(d => analyticsQuery(channelId, { ...rangeOf(d), metrics: 'views,estimatedMinutesWatched', dimensions: 'creatorContentType' })));
      const views = r => r.rows.filter(isShorts).reduce((x, y) => x + (y.views || 0), 0);
      shorts = { last90: views(a), last28: views(b) };
    } catch { missing.push('Shorts views could not be read from YouTube Analytics.'); }
  } else {
    missing.push('Watch hours and Shorts views come from YouTube Analytics. Sign in with Google again to let TubeDesk read them.');
  }
  if (subsPerDay === null) {
    const hist = channelHistory(channelId, 90);
    const span = hist.length > 1 ? Math.round((Date.parse(hist.at(-1).day) - Date.parse(hist[0].day)) / DAY) : 0;
    if (span >= 7) { subsPerDay = (hist.at(-1).subs - hist[0].subs) / span; subsSource = `TubeDesk's saved daily readings over ${span} days (YouTube rounds public subscriber counts)`; }
    else missing.push(`TubeDesk has ${span} day${span === 1 ? '' : 's'} of subscriber readings for this channel and needs 7 to see a pace. It saves one a day.`);
  }
  const p = projectYpp({ subs: ch.subscriber_count, subsPerDay, dailyHours, shorts });
  return {
    channel: { id: ch.id, title: ch.title },
    projection: true,
    label: 'TubeDesk projection from your current pace. It is not a promise, and YouTube reviews every channel before it joins.',
    thresholds: { subscribers: YPP.subscribers, watchHours: YPP.watchHours, watchHoursWindow: '12 months', shortsViews: YPP.shortsViews, shortsViewsWindow: '90 days', rule: '1,000 subscribers, plus either 4,000 public watch hours in the last 12 months or 10 million public Shorts views in the last 90 days.' },
    ...p,
    inputs: { subscribersSource: subsSource, watchHoursSource: dailyHours ? 'YouTube Analytics, daily watch time for the last 12 months. Pace is the average of the last 28 days.' : null, watchHoursNote: hoursNote, shortsSource: shorts ? 'YouTube Analytics, Shorts views for the last 90 and 28 days. Pace is the last 28 days.' : null },
    missing,
    generatedAt: new Date().toISOString(),
  };
}

// ---------- media kit ----------
export const SPONSOR_CPM = [15, 35]; // dollars for every 1,000 average views, the usual range quoted for one sponsored mention
const nice = x => { if (x <= 0) return 0; const step = x < 100 ? 5 : x < 1000 ? 10 : x < 10000 ? 50 : 500; return Math.max(step, Math.round(x / step) * step); };
export function sponsorRate(avgViews) {
  if (!avgViews || avgViews <= 0) return null;
  return { low: nice(avgViews / 1000 * SPONSOR_CPM[0]), high: nice(avgViews / 1000 * SPONSOR_CPM[1]) };
}
const AGE = { 'age13-17': '13 to 17', 'age18-24': '18 to 24', 'age25-34': '25 to 34', 'age35-44': '35 to 44', 'age45-54': '45 to 54', 'age55-64': '55 to 64', 'age65-': '65 and over' };

export async function mediaKit(channelId) {
  const ch = getChannel(channelId);
  if (!ch || ch.kind !== 'owned') throw Object.assign(new Error('The media kit is for your own connected channel.'), { status: 404 });
  const vids = db.prepare("SELECT * FROM videos WHERE channel_id = ? AND is_live = 0 AND (privacy_status IS NULL OR privacy_status = 'public') ORDER BY published_at DESC").all(channelId).map(hydrateVideo);
  const long = vids.filter(v => !v.is_short);
  const basis = (long.length >= 3 ? long : vids).slice(0, 10);
  const avgViews = basis.length ? Math.round(mean(basis.map(v => v.view_count))) : 0;
  const views = basis.reduce((a, v) => a + v.view_count, 0);
  const last90 = vids.filter(v => Date.now() - new Date(v.published_at) <= 90 * DAY).length;
  const missing = [];
  let audience = null;
  if (ch.authorized) {
    const soft = async fn => { try { return await fn(); } catch { return null; } };
    const [tot, demo, geo] = await Promise.all([
      soft(() => analyticsQuery(channelId, { ...rangeOf(28), metrics: 'views,estimatedMinutesWatched' })),
      soft(() => analyticsQuery(channelId, { ...rangeOf(28), metrics: 'viewerPercentage', dimensions: 'ageGroup,gender' })),
      soft(() => analyticsQuery(channelId, { ...rangeOf(28), metrics: 'views', dimensions: 'country', sort: '-views', maxResults: 10 })),
    ]);
    const ages = {}, genders = {};
    for (const r of demo?.rows || []) { ages[r.ageGroup] = (ages[r.ageGroup] || 0) + (r.viewerPercentage || 0); genders[r.gender] = (genders[r.gender] || 0) + (r.viewerPercentage || 0); }
    const pctTotal = Object.values(ages).reduce((a, x) => a + x, 0) || 1;
    const geoTotal = (geo?.rows || []).reduce((a, x) => a + (x.views || 0), 0) || 1;
    audience = {
      period: 'last 28 days', source: 'YouTube Analytics',
      views: tot?.rows?.[0]?.views ?? null, watchHours: tot?.rows?.[0] ? Math.round((tot.rows[0].estimatedMinutesWatched || 0) / 60) : null,
      ages: Object.entries(ages).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => ({ group: AGE[k] || k.replace(/^age/, ''), percent: Math.round(v / pctTotal * 100) })),
      genders: Object.entries(genders).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ gender: k, percent: Math.round(v / pctTotal * 100) })),
      countries: (geo?.rows || []).slice(0, 3).map(r => ({ country: r.country, percent: Math.round((r.views || 0) / geoTotal * 100) })),
    };
    if (audience.views === null && !audience.ages.length && !audience.countries.length) { audience = null; missing.push('YouTube Analytics did not return audience numbers for this channel.'); }
  } else missing.push('Audience details (age, country, monthly views) come from YouTube Analytics. Sign in with Google again to add them.');
  if (!basis.length) missing.push('TubeDesk has not read any public videos for this channel yet, so average views and the sponsor estimate are empty.');
  const rate = sponsorRate(avgViews);
  return {
    channel: { id: ch.id, title: ch.title, handle: ch.handle, thumbnail: ch.thumbnail, description: (ch.description || '').slice(0, 400), country: ch.country, url: `https://www.youtube.com/channel/${ch.id}` },
    numbers: {
      subscribers: ch.subscriber_count, totalViews: ch.view_count, videos: ch.video_count,
      averageViews: avgViews, medianViews: basis.length ? Math.round(median(basis.map(v => v.view_count))) : 0,
      averageViewsBasis: basis.length ? `the last ${basis.length} ${long.length >= 3 ? 'long videos' : 'videos'}` : null,
      uploadsPerMonth: round1(last90 / 3),
      engagementPercent: views ? round1(basis.reduce((a, v) => a + v.like_count + v.comment_count, 0) / views * 100) : null,
      source: 'YouTube public counts, as last read by TubeDesk', asOf: ch.last_synced ? String(ch.last_synced).replace(' ', 'T') + 'Z' : null,
    },
    audience,
    sponsorRate: rate
      ? { ...rate, currency: 'USD', per: 'one sponsored mention in a video', label: `TubeDesk estimate: your average views at $${SPONSOR_CPM[0]} to $${SPONSOR_CPM[1]} for every 1,000 views. It is a starting point, not a quote. Rates differ by topic and sponsor.` }
      : null,
    topVideos: [...basis].sort((a, b) => b.view_count - a.view_count).slice(0, 3).map(v => ({ id: v.id, title: v.title, views: v.view_count, publishedAt: v.published_at })),
    missing,
    generatedAt: new Date().toISOString(),
  };
}
