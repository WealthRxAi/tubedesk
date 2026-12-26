// What tracked competitors changed on their videos (titles, and thumbnails when the stored image address changed),
// with the video's average daily views before and after each change. Everything comes from what TubeDesk already
// stored on its daily visits (metadata_history and snapshots): no YouTube calls are made here.
import { db } from '../db.js';

const DAY = 86400000;
const WINDOW_DAYS = 14;
const dayMs = d => Date.parse(d + 'T00:00:00Z');

/** Average daily views between the first and last reading in a list of { day, views } (needs two different days). */
export function dailyRate(points) {
  if (!points || points.length < 2) return null;
  const first = points[0], last = points[points.length - 1];
  const days = Math.round((dayMs(last.day) - dayMs(first.day)) / DAY);
  if (days < 1) return null;
  return Math.max(0, Math.round((last.views - first.views) / days));
}

/** Split a video's daily readings around the day a change was first seen: up to 14 days before, up to 14 days after. */
export function beforeAfter(snapshots, changeDay) {
  const t = dayMs(changeDay);
  const before = snapshots.filter(s => dayMs(s.day) < t && dayMs(s.day) >= t - WINDOW_DAYS * DAY);
  const after = snapshots.filter(s => dayMs(s.day) >= t && dayMs(s.day) <= t + WINDOW_DAYS * DAY);
  const b = dailyRate(before), a = dailyRate(after);
  return {
    before: b, after: a,
    daysBefore: before.length > 1 ? Math.round((dayMs(before.at(-1).day) - dayMs(before[0].day)) / DAY) : 0,
    daysAfter: after.length > 1 ? Math.round((dayMs(after.at(-1).day) - dayMs(after[0].day)) / DAY) : 0,
    changePct: b !== null && a !== null && b > 0 ? Math.round((a - b) / b * 100) : null,
    status: b !== null && a !== null ? 'measured' : 'not enough data yet',
  };
}

export function competitorChanges(ownedId, { days = 90, limit = 100 } = {}) {
  days = Math.max(1, Math.min(365, Number(days) || 90));
  limit = Math.max(1, Math.min(200, Number(limit) || 100));
  const rows = db.prepare(`SELECT m.id, m.video_id, m.field, m.old_value, m.new_value, m.observed_at, v.title AS video_title, v.thumbnail, v.published_at, v.view_count, v.is_short,
      c.id AS channel_id, c.title AS channel_title
    FROM metadata_history m JOIN videos v ON v.id = m.video_id JOIN channels c ON c.id = v.channel_id
    WHERE m.field IN ('title', 'thumbnail') AND m.observed_at >= datetime('now', ?)
      AND v.channel_id IN (SELECT competitor_channel_id FROM competitor_links WHERE owned_channel_id = ?)
    ORDER BY m.observed_at DESC, m.id DESC LIMIT ?`).all(`-${days} days`, ownedId, limit);
  const snaps = db.prepare("SELECT day, views FROM snapshots WHERE entity_type = 'video' AND entity_id = ? AND day >= ? AND day <= ? ORDER BY day");
  const tracked = db.prepare('SELECT COUNT(*) AS n FROM competitor_links WHERE owned_channel_id = ?').get(ownedId).n;
  const changes = rows.map(r => {
    const day = String(r.observed_at).slice(0, 10);
    const t = dayMs(day);
    const views = beforeAfter(snaps.all(r.video_id, new Date(t - WINDOW_DAYS * DAY).toISOString().slice(0, 10), new Date(t + WINDOW_DAYS * DAY).toISOString().slice(0, 10)), day);
    return {
      id: r.id, kind: r.field, seenOn: day,
      channel: { id: r.channel_id, title: r.channel_title },
      video: { id: r.video_id, title: r.video_title, thumbnail: r.thumbnail, publishedAt: r.published_at, views: r.view_count, short: !!r.is_short, url: `https://www.youtube.com/watch?v=${r.video_id}` },
      // for a title: the old and new words. For a thumbnail: the old and new image addresses.
      before: r.old_value, after: r.new_value,
      dailyViews: views,
    };
  });
  return {
    channelId: ownedId, days, competitorsTracked: tracked, changes,
    note: 'Average daily views are a TubeDesk calculation from one saved reading a day, up to 14 days each side of the day the change was first seen. Views usually slow down as a video gets older, so a rise after a change means more than a small fall. Thumbnail changes only show when YouTube gives the new image a new address, so some are missed.',
  };
}
