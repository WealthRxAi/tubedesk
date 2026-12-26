// Which notifications an account's phones are due, in words. No database or network here: push.js passes in what it
// knows, so the rules can be tested on their own.
const DAY = 86400000;
const clip = (s, n = 230) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * account: { created_at }; channels: [{ id, title, analytics }]; sentAt(kind, key): when that notice last went out
 * (ms) or null; fixResults(channelId): the channel's fix results (services/results.js).
 * Returns [{ kind, key, title, body, url }].
 */
export async function noticesFor({ account, channels, now = Date.now(), sentAt, fixResults }) {
  const out = [];
  if (!channels.length) return out;
  // the weekly summary: once the account is a week old, then every 7 days (an hour's slack for the daily run's timing)
  const last = sentAt('weekly', 'last');
  if (now - Date.parse(account.created_at) >= 7 * DAY && (!last || now - last >= 7 * DAY - 3600_000)) {
    const who = channels.length === 1 ? channels[0].title || 'your channel' : 'your channels';
    out.push({ kind: 'weekly', key: 'last', title: 'Your week on TubeDesk is ready', body: clip(`How ${who} did this week, and the next fix worth making.`), url: '/#/week' });
  }
  // "your fix worked": once for each day of fixes that beat the rest of the channel, if that day is recent
  for (const c of channels.filter(x => x.analytics)) {
    let results = [];
    try { results = await fixResults(c.id); } catch { continue; } // YouTube did not answer: try again tomorrow
    for (const r of results || []) {
      if (r.state !== 'worked' || !(now - Date.parse(r.day) <= 30 * DAY)) continue;
      const key = `${c.id}:${r.day}`;
      if (sentAt('fix_worked', key)) continue;
      out.push({ kind: 'fix_worked', key, title: c.title ? `Your fix worked on ${clip(c.title, 60)}` : 'Your fix worked', body: clip(String(r.text || '').replace(/^It worked\.\s*/, '')), url: '/#/changes' });
    }
  }
  return out;
}
