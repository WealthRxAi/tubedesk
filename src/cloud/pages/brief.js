// The channel read: the dashboard's numbers turned into plain sentences and one thing to do first.
// Pure logic, no page access, so the same reading is tested in Node. Every sentence is built from the
// account's own YouTube numbers; when a number is missing the sentence is left out, never guessed.

const median = list => { const a = [...list].sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0; };
const n = v => Math.round(v).toLocaleString('en-US');
const pct = v => `${Math.round(v * 100)}%`;
const clip = (t, max = 60) => (String(t).length > max ? `${String(t).slice(0, max - 1).trimEnd()}…` : String(t));
const DAY = 86400000;

/** What each main traffic source says about how a channel is found, and what moves it. */
const SOURCE_READ = {
  YT_SEARCH: ['YouTube search', 'People find you by typing what they want, so the words in your titles decide who sees you.'],
  RELATED_VIDEO: ['suggestions next to other videos', 'YouTube is placing you beside other videos, so your thumbnail and title have to win the click against them.'],
  BROWSE: ['the Home feed', 'YouTube is showing you to people who did not search, so the thumbnail and the first seconds decide everything.'],
  SUBSCRIBER: ['the Home feed', 'YouTube is showing you to people who did not search, so the thumbnail and the first seconds decide everything.'],
  SHORTS: ['the Shorts feed', 'Viewers meet you mid-swipe, so the first second has to stop them.'],
  EXT_URL: ['other websites and apps', 'Most viewers arrive from outside YouTube, so YouTube itself is not yet recommending you.'],
  NO_LINK_OTHER: ['direct links', 'Most viewers arrive from a link, so YouTube itself is not yet recommending you.'],
  PLAYLIST: ['playlists', 'Viewers stay for a run of videos, so series and playlists are working for you.'],
  YT_CHANNEL: ['your channel page', 'People who land on your channel keep watching, so the channel page layout matters.'],
  NOTIFICATION: ['notifications', 'Your subscribers come when you upload, so a steady schedule pays.'],
};

/**
 * Read a channel. Any input may be missing (still loading, or analytics not granted).
 *   overview: /api/analytics/:id/overview   traffic: /api/analytics/:id/traffic
 *   videos:   list from /api/channels/:id/videos   health: /api/channels/:id/health
 *   best:     { title, views, x, short } from the server's own ranking (each video against the uploads around it),
 *             or null when it names none; leave undefined to rank here against the channel's median instead
 * Returns { headline, lines: [{ topic, text, tone, href }], first: { title, why, label, href } | null }.
 */
export function readChannel({ overview = null, traffic = null, videos = null, health = null, results = null, best, days = 28, now = Date.now() } = {}) {
  const lines = [];
  let headline = null;

  // 1. Reach: how many views, and which way they are heading.
  const t = overview?.totals, d = overview?.delta;
  if (t && Number.isFinite(t.views)) {
    const perDay = t.views / days;
    const size = perDay < 10 ? 'a few views a day' : perDay < 100 ? `about ${n(perDay)} views a day` : `about ${n(perDay)} views a day`;
    if (!t.views) headline = `No views in the last ${days} days.`;
    else if (!Number.isFinite(d?.views)) headline = `${n(t.views)} views in the last ${days} days, ${size}.`;
    else if (d.views > 0.1) headline = `Views are up ${pct(d.views)} on the ${days} days before: ${n(t.views)} in all, ${size}.`;
    else if (d.views < -0.1) headline = `Views are down ${pct(-d.views)} on the ${days} days before: ${n(t.views)} in all, ${size}.`;
    else headline = `Views are level with the ${days} days before: ${n(t.views)} in all, ${size}.`;
    if (t.views && perDay < 10 && Number.isFinite(d?.views) && Math.abs(d.views) > 0.1) {
      lines.push({ topic: 'Reach', tone: 'plain', text: 'At this size a handful of views moves the percentage a lot, so read the direction, not the figure.' });
    }
  }

  // 2. Where viewers come from, and what that means for this channel.
  const types = (traffic?.types || []).filter(x => x.views > 0);
  const all = types.reduce((a, x) => a + x.views, 0);
  if (all > 0) {
    const top = [...types].sort((a, b) => b.views - a.views)[0], share = top.views / all;
    const read = SOURCE_READ[top.insightTrafficSourceType];
    if (read && share >= 0.4) {
      const terms = (traffic.searchTerms || []).map(x => x.insightTrafficSourceDetail).filter(Boolean).slice(0, 3);
      const found = top.insightTrafficSourceType === 'YT_SEARCH' && terms.length ? ` They typed: ${terms.join(', ')}.` : '';
      lines.push({ topic: 'How people find you', tone: 'plain', href: '#traffic', text: `${pct(share)} of your views come from ${read[0]}. ${read[1]}${found}` });
    } else {
      lines.push({ topic: 'How people find you', tone: 'plain', href: '#traffic', text: 'Your views are spread across several sources, with no single one above 40%. That is a healthy mix.' });
    }
  }

  // 3. Watching: do viewers stay.
  if (t && t.averageViewPercentage > 0 && t.views >= 20) {
    const p = t.averageViewPercentage, secs = t.averageViewDuration || 0;
    const time = secs ? `, about ${secs >= 60 ? `${Math.floor(secs / 60)} min ${Math.round(secs % 60)} s` : `${Math.round(secs)} seconds`}` : '';
    const shortsHeavy = videos?.length ? videos.filter(v => v.is_short).length / videos.length > 0.5 : false;
    const low = shortsHeavy ? 60 : 30, high = shortsHeavy ? 85 : 50;
    if (p < low) lines.push({ topic: 'Watching', tone: 'bad', text: `Viewers watch ${Math.round(p)}% of a video on average${time}. Most leave early. Open with the point of the video in the first sentence.` });
    else if (p >= high) lines.push({ topic: 'Watching', tone: 'good', text: `Viewers watch ${Math.round(p)}% of a video on average${time}. That is strong: people who click stay.` });
    else lines.push({ topic: 'Watching', tone: 'plain', text: `Viewers watch ${Math.round(p)}% of a video on average${time}. That is ordinary for ${shortsHeavy ? 'Shorts' : 'long videos'}.` });
  }

  // 4. What worked: the video furthest above this channel's usual result, among recent uploads.
  const list = (videos || []).filter(v => v.published_at && !v.is_live);
  let hit = null;
  if (best) hit = { v: { title: best.title, view_count: best.views }, x: best.x, kind: !!best.short };
  else if (best === undefined && list.length >= 6) {
    for (const kind of [true, false]) {
      const same = list.filter(v => !!v.is_short === kind);
      const usual = median(same.map(v => v.view_count || 0));
      if (same.length < 4 || usual < 5) continue;
      for (const v of same) { const x = (v.view_count || 0) / usual; if (x >= 3 && (!hit || x > hit.x)) hit = { v, x, kind }; }
    }
  }
  if (hit) lines.push({ topic: 'What worked', tone: 'good', href: '#/next', link: 'See ideas', text: `"${clip(hit.v.title)}"${Number.isFinite(hit.v.view_count) ? ` has ${n(hit.v.view_count)} views,` : ' did'} ${hit.x >= 10 ? Math.round(hit.x) : hit.x.toFixed(1)} times your usual ${hit.kind ? 'Short' : 'video'}. Your next upload should stay on that subject.` });

  // 5. Rhythm: when the last upload was.
  const last = list.map(v => Date.parse(v.published_at)).filter(Number.isFinite).sort((a, b) => b - a)[0];
  const gap = last ? Math.floor((now - last) / DAY) : null;
  if (gap !== null && gap >= 14) lines.push({ topic: 'Rhythm', tone: 'bad', text: `Your last upload was ${gap} days ago. Channels this size grow in steps with each upload, so a gap this long stalls growth.` });

  // 6. The last fix made through TubeDesk, and whether it worked.
  const fix = (results || [])[0];
  if (fix) lines.push({ topic: 'Your last fix', tone: fix.state === 'worked' ? 'good' : fix.state === 'worse' ? 'bad' : 'plain', href: '#/changes', link: 'See every fix', text: `${fix.what[0].toUpperCase()}${fix.what.slice(1)}. ${fix.text}` });

  // The one thing to do first: the highest-value open problem, in this order.
  const sum = health?.summary || {}, issues = health?.issues || [];
  const viewsOf = p => issues.filter(i => (i.problems || []).includes(p)).reduce((a, i) => a + (i.view_count || 0), 0);
  let first = null;
  // tags or descriptions: the one the Channel report lists first (most videos affected; ties keep the report's order)
  const meta = Object.entries(sum).sort((x, y) => y[1] - x[1]).map(([k]) => k).find(k => (k === 'few tags' || k === 'thin description') && health.total && sum[k] / health.total >= 0.3);
  if (sum['file name as title']) {
    first = { title: `Give ${sum['file name as title']} ${sum['file name as title'] === 1 ? 'video a real title' : 'videos real titles'}`, why: `They still carry a working file name, and together they have ${n(viewsOf('file name as title'))} views. Nobody searches for a file name.`, label: 'Fix the titles', href: '#/growth' };
  } else if (gap !== null && gap >= 14) {
    first = { title: 'Publish your next video', why: hit ? `It has been ${gap} days. "${clip(hit.v.title, 48)}" is your proof of what viewers want.` : `It has been ${gap} days since your last upload.`, label: 'See what to make', href: '#/next' };
  } else if (meta === 'few tags') {
    first = { title: `Add tags to ${sum['few tags']} videos`, why: all > 0 && types.some(x => x.insightTrafficSourceType === 'YT_SEARCH' && x.views / all >= 0.4) ? 'Most of your viewers arrive from search, and these videos give search almost nothing to match.' : 'These videos give YouTube search almost nothing to match.', label: 'Fix them', href: '#/growth' };
  } else if (meta === 'thin description') {
    first = { title: `Write real descriptions for ${sum['thin description']} videos`, why: 'The first two lines of a description show in search results. These videos leave them almost empty.', label: 'Fix them', href: '#/growth' };
  } else if (hit) {
    first = { title: 'Make the follow-up to your best video', why: `"${clip(hit.v.title, 48)}" did ${hit.x >= 10 ? Math.round(hit.x) : hit.x.toFixed(1)} times your usual. Viewers have told you what they want.`, label: 'Plan it', href: '#/next' };
  } else if (videos && health) {
    first = { title: 'Find your next topic', why: 'Nothing on the channel needs fixing right now, so the next gain comes from the next video.', label: 'See what to make', href: '#/next' };
  }

  return { headline, lines, first };
}

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
/**
 * One or two sentences on a run of daily views: which way the last four weeks went, the best day, and the
 * strongest weekday when one stands clear. daily: [{ day: 'YYYY-MM-DD', views }], oldest first.
 */
export function readTrend(daily = []) {
  const d = daily.filter(x => x && x.day).map(x => ({ day: x.day, v: Number(x.views) || 0 }));
  if (d.length < 14) return '';
  const avg = list => list.reduce((a, x) => a + x.v, 0) / (list.length || 1);
  const out = [];
  const span = Math.min(28, Math.floor(d.length / 2)), last = d.slice(-span), prev = d.slice(-2 * span, -span);
  const a = avg(last), b = avg(prev), label = span === 28 ? 'four weeks' : `${span} days`;
  if (!a && !b) return 'No views were recorded in this period.';
  if (b > 0) { const ch = (a - b) / b; out.push(Math.abs(ch) < 0.05 ? `The last ${label} averaged ${n(a)} views a day, level with the ${label} before.` : `The last ${label} averaged ${n(a)} views a day, ${ch > 0 ? 'up' : 'down'} ${pct(Math.abs(ch))} on the ${label} before.`); }
  else out.push(`The last ${label} averaged ${n(a)} views a day, from none in the ${label} before.`);
  const best = d.reduce((m, x) => (x.v > m.v ? x : m), d[0]);
  if (best.v > 0) out.push(`Your best day was ${new Date(best.day + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}, with ${n(best.v)} ${best.v === 1 ? 'view' : 'views'}.`);
  if (d.length >= 28) {
    const by = Array.from({ length: 7 }, () => []);
    for (const x of d) by[new Date(x.day + 'T00:00:00Z').getUTCDay()].push(x);
    const means = by.map(avg), all = avg(d), top = means.indexOf(Math.max(...means));
    if (all >= 10 && means[top] >= all * 1.2) out.push(`${WEEKDAYS[top]} are your strongest day, ${pct(means[top] / all - 1)} above an average day.`);
  }
  return out.join(' ');
}

/** The week in one or two sentences, from the weekly summary (/api/app/weekly). */
export function readWeek(w) {
  if (!w) return '';
  const g = w.growth || {}, ups = Number(w.uploadsThisWeek) || 0, fixes = (w.changes || []).length;
  const made = ups ? `You uploaded ${ups} video${ups === 1 ? '' : 's'}` : 'You did not upload';
  const did = fixes ? ` and TubeDesk made ${fixes} change${fixes === 1 ? '' : 's'} for you` : '';
  if (!g.available) return `${made} this week${did}. Subscriber and view changes show here once TubeDesk has two days of readings.`;
  const subs = Number(g.subscribers) || 0, views = Number(g.views) || 0;
  const moved = !subs && !views ? 'Subscribers and views did not move' : `You ${subs >= 0 ? 'gained' : 'lost'} ${n(Math.abs(subs))} subscriber${Math.abs(subs) === 1 ? '' : 's'} and ${views >= 0 ? 'added' : 'lost'} ${n(Math.abs(views))} views`;
  const tail = !ups && subs <= 0 ? ' A week with no upload rarely grows a channel this size.' : '';
  return `${moved} over the last ${g.days} day${g.days === 1 ? '' : 's'}. ${made}${did}.${tail}`;
}
