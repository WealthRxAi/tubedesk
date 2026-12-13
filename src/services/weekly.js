// "This week" for one of the account's own channels: what TubeDesk changed on YouTube, how subscribers and views
// moved, and one suggested next step. Built from stored data only (no YouTube calls), so the web app and the weekly
// email can both use it. Call it inside the account (runAs / withAccount), like every other service.
import { db } from '../db.js';
import { getChannel } from './channels.js';
import { channelHealth } from './packaging.js';
import { bulkBatches } from './workflow.js';

const DAY = 86400000;
// The same plain wording the home screen uses for its fixes (cloud/tools.js), kept here so a service does not import the cloud layer.
const STEPS = {
  'title too long': ['Titles get cut off on phones', 'Shorten these titles to 70 characters or fewer.'],
  'title too short': ['Titles are too short to say what the video is', 'Lengthen these titles so the topic is clear.'],
  'file name as title': ['Videos still carry a working file name as their title', 'Give these videos a real title that says what they are about.'],
  'few tags': ['Videos have fewer than five tags', 'Add tags that match what people search for.'],
  'thin description': ['Descriptions are too thin', 'Write at least a short paragraph with the key phrases in the first two lines.'],
  'no chapters': ['Long videos have no chapters', 'Add timestamped chapters to the description.'],
  'no language': ['Videos have no language set', 'Set the video language in YouTube Studio.'],
};
const utc = s => Date.parse(String(s).replace(' ', 'T') + 'Z');

export function weeklySummary(channelId, { now = Date.now() } = {}) {
  const ch = getChannel(channelId);
  if (!ch || ch.kind !== 'owned') throw Object.assign(new Error('The weekly summary is for your own connected channel.'), { status: 404 });
  const since = now - 7 * DAY;
  const from = new Date(since).toISOString().slice(0, 10), to = new Date(now).toISOString().slice(0, 10);

  // what TubeDesk changed on YouTube this week (applied edits, and edits put back)
  const batches = bulkBatches(channelId, 200).filter(b => b.applied_at && b.status !== 'preview' && utc(b.applied_at) >= since);
  const changes = batches.map(b => {
    const fields = [...new Set((b.ops || []).map(o => o.field).filter(Boolean))];
    const n = b.n || 0, vids = `${n} video${n === 1 ? '' : 's'}`;
    return {
      batchId: b.id, at: String(b.applied_at).replace(' ', 'T') + 'Z', videos: n, fields, undo: !!b.undo_of, status: b.status,
      text: b.undo_of ? `Put ${vids} back the way ${n === 1 ? 'it was' : 'they were'}` : `Changed ${fields.join(', ') || 'details'} on ${vids}${b.status === 'undone' ? ' (later undone)' : b.status === 'partial' ? ' (some did not go through)' : ''}`,
    };
  });
  const videosChanged = changes.filter(c => !c.undo && c.status !== 'undone').reduce((a, c) => a + c.videos, 0);

  // subscribers and views, from the daily readings
  const snaps = db.prepare("SELECT day, views, subs FROM snapshots WHERE entity_type = 'channel' AND entity_id = ? AND day >= ? AND day <= ? ORDER BY day").all(channelId, new Date(since - DAY).toISOString().slice(0, 10), to);
  const first = snaps[0], last = snaps[snaps.length - 1];
  const span = snaps.length > 1 ? Math.round((Date.parse(last.day) - Date.parse(first.day)) / DAY) : 0;
  const growth = span >= 1
    ? { available: true, from: first.day, to: last.day, days: span, subscribers: last.subs - first.subs, views: last.views - first.views, subscribersNow: last.subs, viewsNow: last.views, note: 'From TubeDesk\'s saved daily readings. YouTube rounds public subscriber counts, so small moves may not show.' }
    : { available: false, subscribersNow: ch.subscriber_count, viewsNow: ch.view_count, note: 'TubeDesk saves one reading a day. The change shows here once it has two days.' };
  const uploads = db.prepare('SELECT COUNT(*) AS n FROM videos WHERE channel_id = ? AND published_at >= ?').get(channelId, new Date(since).toISOString()).n;

  // one next step: the fix that affects the most videos
  const health = channelHealth(channelId);
  const top = Object.entries(health.summary || {}).sort((a, b) => b[1] - a[1])[0];
  const nextStep = top
    ? { key: top[0], problem: (STEPS[top[0]] || [top[0]])[0], action: (STEPS[top[0]] || [])[1] || null, videosAffected: top[1], of: health.total, link: '#/growth', text: `${(STEPS[top[0]] || [top[0]])[0]}: ${top[1]} of ${health.total} videos. ${(STEPS[top[0]] || [])[1] || ''}`.trim() }
    : { key: null, problem: null, action: null, videosAffected: 0, of: health.total, link: '#/next', text: health.total ? 'Nothing needs fixing right now. Research your next video.' : 'TubeDesk is still reading this channel. Check back in a few minutes.' };

  return {
    channel: { id: ch.id, title: ch.title }, week: { from, to },
    changes, videosChanged, growth, uploadsThisWeek: uploads, nextStep,
    generatedAt: new Date(now).toISOString(),
  };
}
