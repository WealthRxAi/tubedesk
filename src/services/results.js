// Did the fix work? For every day on which TubeDesk changed titles, descriptions or tags, compare the views of the
// changed videos in the days after with the same number of days before, and set that beside how the rest of the
// channel moved over the same days. All figures are the owner's own YouTube Analytics numbers. Nothing is claimed
// before a full week of numbers exists, or when the videos get too few views for a change to mean anything.
import { db, getSetting } from '../db.js';
import { analyticsQuery } from '../youtube/analytics.js';

const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const LAG_DAYS = 3;      // YouTube Analytics runs about three days behind
const MIN_DAYS = 7;      // no verdict before a full week after the change
const MAX_DAYS = 14;     // compare at most two weeks each side
const MIN_VIEWS = 30;    // below this, before and after together, the difference is noise
const NAMES = { title: 'title', description: 'description', tags: 'tags' };

/** The creator's time zone: the account's own setting when it names a real zone, else New York. */
export function zoneOf() {
  const z = getSetting('timezone', '');
  if (z) try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch { /* not a zone: fall back */ }
  return 'America/New_York';
}
/** The calendar day (YYYY-MM-DD) in `timeZone` of a time stored in UTC ("2026-12-16 06:30:00"). */
const dayIn = (at, timeZone) => new Date(String(at).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(at)) ? '' : 'Z')).toLocaleDateString('en-CA', { timeZone });

/**
 * Days on which fixes were applied and are still in place: [{ day, videoIds, fields: { title: n, ... } }], newest first.
 * A day is the creator's own calendar day, so a fix made at 1:30 AM in New York counts on that date, not the day before.
 */
export function fixDays(channelId, { timeZone = zoneOf() } = {}) {
  let rows = [];
  try { rows = db.prepare("SELECT id, changes_json, results_json, applied_at, undo_of FROM bulk_batches WHERE channel_id = ? AND status != 'preview' AND applied_at IS NOT NULL ORDER BY applied_at").all(channelId); } catch { return []; }
  const undone = new Set(rows.filter(r => r.undo_of).map(r => r.undo_of));
  const days = new Map();
  for (const r of rows) {
    if (r.undo_of || undone.has(r.id)) continue;
    let changes = [], results = [];
    try { changes = JSON.parse(r.changes_json || '[]'); results = JSON.parse(r.results_json || '[]'); } catch { continue; }
    const applied = new Map((Array.isArray(results) ? results : Object.values(results || {})).filter(x => x && Array.isArray(x.applied)).map(x => [x.videoId, x.applied]));
    const day = dayIn(r.applied_at, timeZone);
    for (const c of changes) {
      const fields = applied.get(c.videoId); if (!fields?.length) continue;
      const g = days.get(day) || days.set(day, { day, videos: new Map() }).get(day);
      const set = g.videos.get(c.videoId) || g.videos.set(c.videoId, new Set()).get(c.videoId);
      for (const f of fields) if (NAMES[f]) set.add(f);
    }
  }
  return [...days.values()].map(g => {
    const fields = {};
    for (const set of g.videos.values()) for (const f of set) fields[f] = (fields[f] || 0) + 1;
    return { day: g.day, videoIds: [...g.videos.keys()], fields };
  }).filter(g => g.videoIds.length).sort((a, b) => (a.day < b.day ? 1 : -1));
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pctText = v => `${Math.round(Math.abs(v) * 100)}%`;
/** "new titles on 9 videos and tags on 26" */
export function describeFields(fields) {
  const parts = Object.entries(fields).sort((a, b) => b[1] - a[1]).map(([f, n], i) => `${f === 'title' ? 'new titles' : f === 'tags' ? 'tags' : 'descriptions'} on ${i ? n : plural(n, 'video')}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || 'changes';
}

/**
 * The verdict in words. before/after: views of the changed videos; restBefore/restAfter: views of every other video
 * over the same days; days: length of each side.
 */
export function judge({ before, after, restBefore, restAfter, days }) {
  if (before + after < MIN_VIEWS) return { state: 'too-small', text: `The changed videos had ${before} views in the ${days} days before and ${after} in the ${days} days after. That is too few to tell whether the change made a difference.` };
  const own = before ? (after - before) / before : null;
  const rest = restBefore >= MIN_VIEWS ? (restAfter - restBefore) / restBefore : null;
  const moved = own === null ? `went from none to ${after} views` : Math.abs(own) < 0.05 ? `stayed level at about ${after} views` : `${own > 0 ? 'rose' : 'fell'} ${pctText(own)}, from ${before} views to ${after}`;
  const beside = rest === null ? '' : ` The rest of the channel ${Math.abs(rest) < 0.05 ? 'stayed level' : `${rest > 0 ? 'rose' : 'fell'} ${pctText(rest)}`} over the same days.`;
  // the fix gets the credit only for what the changed videos did beyond the rest of the channel
  const lift = own === null ? 1 : own - (rest ?? 0);
  const state = lift >= 0.15 ? 'worked' : lift <= -0.15 ? 'worse' : 'no-change';
  const verdict = state === 'worked' ? 'It worked.' : state === 'worse' ? 'It did not help.' : 'No clear difference.';
  return { state, own, rest, text: `${verdict} The changed videos ${moved} in the ${days} days after.${beside}` };
}

/** Results for every fix day on a channel. `query` is injectable for tests. */
export async function fixResults(channelId, { now = Date.now(), query = analyticsQuery, limit = 6 } = {}) {
  const lastDay = Date.parse(iso(now - LAG_DAYS * DAY));
  const out = [];
  for (const g of fixDays(channelId).slice(0, limit)) {
    const d = Date.parse(g.day);
    const have = Math.floor((lastDay - d) / DAY); // full days of numbers after the change day
    const base = { day: g.day, videos: g.videoIds.length, what: describeFields(g.fields) };
    if (have < MIN_DAYS) { out.push({ ...base, state: 'waiting', readyOn: iso(d + (MIN_DAYS + LAG_DAYS) * DAY), text: `Too early to say. YouTube needs a full week of numbers after a change; the result will be here on ${new Date(d + (MIN_DAYS + LAG_DAYS) * DAY).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}.` }); continue; }
    const days = Math.min(MAX_DAYS, have);
    const startDate = iso(d - days * DAY), endDate = iso(d + days * DAY);
    try {
      const sums = rows => { let b = 0, a = 0; for (const r of rows) { if (r.day < g.day) b += r.views || 0; else if (r.day > g.day) a += r.views || 0; } return [b, a]; };
      let before = 0, after = 0;
      for (let i = 0; i < g.videoIds.length; i += 150) {
        const r = await query(channelId, { startDate, endDate, metrics: 'views', dimensions: 'day', filters: `video==${g.videoIds.slice(i, i + 150).join(',')}`, sort: 'day', ttl: 6 * 3600 });
        const [b, a] = sums(r.rows); before += b; after += a;
      }
      const [allB, allA] = sums((await query(channelId, { startDate, endDate, metrics: 'views', dimensions: 'day', sort: 'day', ttl: 6 * 3600 })).rows);
      out.push({ ...base, days, before, after, ...judge({ before, after, restBefore: Math.max(0, allB - before), restAfter: Math.max(0, allA - after), days }) });
    } catch (e) {
      out.push({ ...base, state: 'unavailable', text: 'YouTube did not return the numbers for these videos just now.' });
    }
  }
  return out;
}
