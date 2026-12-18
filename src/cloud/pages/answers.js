// The one sentence each screen opens with: the answer to the screen's question, from the account's own numbers.
// Pure logic, no page access, so every sentence is tested in Node. When a number is missing the sentence says what
// is missing or what to do; it never guesses.

const n = v => Math.round(Number(v) || 0).toLocaleString('en-US');
const clip = (t, max = 60) => (String(t).length > max ? `${String(t).slice(0, max - 1).trimEnd()}…` : String(t));
const lower = t => String(t).charAt(0).toLowerCase() + String(t).slice(1);
const plural = (k, word, many = `${word}s`) => `${n(k)} ${k === 1 ? word : many}`;
/** "March 3, 2027" for a calendar day ("2027-03-03"), never moved by a time zone. */
export const longDay = d => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const WEAKEST = { packaging: 'titles, descriptions and tags', consistency: 'how often you upload', hitRate: 'how many videos take off', engagement: 'likes and comments', growth: 'subscriber growth' };
/** A label from data written in lower case ("search term bringing you viewers"), in sentence case. */
export const sentenceCase = t => (t ? String(t).charAt(0).toUpperCase() + String(t).slice(1) : '');

/**
 * When A/B tests switch, in the creator's own words. The switch happens just after midnight Pacific (the day YouTube
 * Analytics counts by); this says that, plus the same moment on the creator's clock when their zone is not Pacific.
 */
export function pacificSwitch(timeZone, now = Date.now()) {
  const at = (ms, tz) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).replace(/\s/g, ' ');
  let t = Math.ceil(now / 3600000) * 3600000; // Pacific midnight always falls on a whole UTC hour
  for (let i = 0; i < 26 && at(t, 'America/Los_Angeles') !== '12:00 AM'; i++) t += 3600000;
  let mine = null;
  try { if (timeZone) mine = at(t, timeZone); } catch { /* not a zone: say Pacific only */ }
  return mine && mine !== '12:00 AM' ? `just after midnight Pacific time (${mine} your time)` : 'just after midnight Pacific time';
}

/** Channel report: why isn't my channel growing? (The score itself sits in the header above this screen.) */
export function answerReport(home) {
  const s = home?.report?.score, fix = (home?.fixes || [])[0];
  if (!s || typeof s.score !== 'number') return 'TubeDesk has not finished reading your channel yet. The report fills in by itself.';
  if (fix) {
    const where = fix.videosAffected === fix.of ? `all ${plural(fix.of, 'video')}` : `${n(fix.videosAffected)} of ${plural(fix.of, 'video')}`;
    return `The biggest thing holding your channel back: ${lower(fix.problem)} on ${where}. Fix that first.`;
  }
  const part = WEAKEST[s.weakest] && s.weakest !== 'packaging' ? WEAKEST[s.weakest] : null;
  return `Your titles, descriptions and tags are in order.${part ? ` The part to work on is ${part}.` : ''}`;
}

/** A/B tests: is a test running, and what did the last one find? */
export function answerTests({ tests = [], paid = true, videos = 1, rules = {} } = {}) {
  if (!paid && !tests.length) return 'Your plan does not include A/B tests. The Creator plan adds them, and the rest of this page shows how they work.';
  const running = tests.filter(t => t.status === 'running');
  if (running.length) {
    const t = running[0], what = t.kind === 'title' ? 'title' : 'thumbnail';
    const more = running.length > 1 ? ` ${plural(running.length - 1, 'other test is', 'other tests are')} running too.` : '';
    return `"${clip(t.videoTitle)}" is being tested now: ${what} ${t.showingNow} is showing today. There is no winner yet; each ${what} needs ${rules.minDays ? `${plural(rules.minDays, 'full day')} and ` : ''}${n(t.minViews)} views first.${more}`;
  }
  const last = tests[0];
  if (last?.status === 'done' && last.winner) return `Your last test found a winner: ${last.kind === 'title' ? 'title' : 'thumbnail'} ${last.winner} on "${clip(last.videoTitle)}", and it is the one on YouTube now.`;
  if (last) return `Your last test, on "${clip(last.videoTitle)}", ended with no clear winner, so the original ${last.kind === 'title' ? 'title' : 'thumbnail'} is back.`;
  if (!videos) return 'This channel has no videos to test yet. Once one is public, you can try a second title on it here.';
  return 'No test has run yet. Pick a video below and type a second title to try against the one it has now.';
}

/** Shorts and thumbnails: are there Shorts, and what is the next step? */
export function answerShorts({ clips = [], videos = [], upload = null, video = null, paid = true, cutting = false } = {}) {
  const ready = clips.filter(c => c.status === 'ready').length, later = clips.filter(c => c.status === 'scheduled' || c.status === 'queued').length;
  const live = clips.filter(c => c.status === 'published').length, making = clips.filter(c => c.status === 'rendering').length;
  if (cutting || making) return 'TubeDesk is cutting your Shorts now. They appear below when they are ready, and you can leave this page meanwhile.';
  if (ready || later || live) {
    const parts = [ready ? `${plural(ready, 'Short')} ready to download` : null, later ? `${n(later)} scheduled` : null, live ? `${n(live)} on YouTube` : null].filter(Boolean);
    return `You have ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
  }
  if (!videos.length) return 'Shorts are cut from long videos, and this channel has none yet. Once you publish one longer than a minute, it shows up here.';
  if (!paid) return 'Your plan does not include cutting Shorts or making thumbnails. The Creator plan adds both.';
  if (upload) return `The file for "${clip(video?.title || 'your video')}" is uploaded. Press Cut 3 Shorts to make your first ones.`;
  return `No Shorts yet. Upload the original file of "${clip(video?.title || 'one of your videos')}" and TubeDesk cuts three upright Shorts from it, with captions.`;
}

/** Monetization forecast: when can this channel earn from ads? */
export function answerForecast(f) {
  if (!f) return '';
  if (f.alreadyEligible) return 'Your channel already has the numbers to earn from ads. If you have not applied yet, open YouTube Studio and choose Earn.';
  const route = f.fastestRoute === 'shorts' ? 'through Shorts views' : 'through watch hours';
  if (f.eligibleOn) return `At its current pace, your channel reaches the numbers to earn from ads around ${longDay(f.eligibleOn)}, ${route}.`;
  const s = f.subscribers, w = f.watchHours;
  const why = s && !s.met && s.reason ? s.reason : w && !w.met && w.reason ? w.reason : (f.missing || [])[0] || '';
  return `At its current pace, your channel does not reach the numbers to earn from ads yet.${why ? ` ${why}` : ''}`;
}

/** Media kit: what a sponsor will see. */
export function answerKit(k) {
  if (!k?.numbers) return '';
  const x = k.numbers, a = k.audience;
  const watched = a && a.views !== null && a.views !== undefined ? `, and ${n(a.views)} views in the ${a.period}` : '';
  return `Your page is ready for sponsors: ${plural(x.subscribers, 'subscriber')}, about ${n(x.averageViews)} views a video${watched}.`;
}

/** Look up a channel: the channel in one sentence. */
export function answerLookup(r) {
  const c = r?.channel; if (!c) return '';
  const e = r.monthlyEarnings, week = Number(r.uploadsPerWeek) || 0;
  const month = Math.round((week * 52) / 12), every = Math.round(week);
  const pace = week >= 1 ? `uploads about ${plural(every, 'video')} a week` : month >= 1 ? `uploads about ${plural(month, 'video')} a month` : week > 0 ? 'uploads now and then' : 'has not uploaded in the last 8 weeks';
  const money = v => `$${v < 10 ? Number(v).toFixed(2) : n(v)}`;
  const who = `${c.title || 'This channel'} has ${plural(c.subscribers, 'subscriber')}`;
  if (!e || e.low === null || e.low === undefined) return `${who} and ${pace}.`;
  return `${who}, ${pace}, and probably earns ${money(e.low)} to ${money(e.high)} a month from ads (an estimate).`;
}

/** Do it for me: what is waiting for the creator right now. `open` is the number of unanswered viewer questions. */
export function answerDo({ open = 0, shown = open } = {}) {
  if (open) return `${plural(open, 'viewer question')} on your recent videos ${open === 1 ? 'has' : 'have'} no reply yet.${open > shown ? ` The ${n(shown)} newest are below.` : ''}`;
  return 'Every question on your recent videos has a reply. Next, track where you rank in search, or fix titles and tags from the report.';
}

/** Recent changes: what TubeDesk changed, and whether the latest fix worked. */
export function answerChanges({ changes = [], results = [] } = {}) {
  const made = changes.filter(c => !/_undo$/.test(c.kind || '')), back = made.filter(c => c.undoneAt).length;
  if (!made.length) return 'TubeDesk has not changed anything on your channel yet. Every change you approve shows here, with a way to undo it.';
  const newest = made[0];
  const base = `TubeDesk has made ${plural(made.length, 'change')} on your channel${back ? `, and ${n(back)} ${back === 1 ? 'was' : 'were'} put back` : ''}. The newest: ${lower(newest.summary)}.`;
  const r = results.find(x => ['worked', 'worse', 'no-change'].includes(x.state));
  return r ? `${base} Your fixes on ${longDay(r.day)}: ${lower(r.text)}` : base;
}

/** What to make next: the strongest evidence from the channel itself. Signal texts read `"title" — detail`. */
export function answerNext(signals = []) {
  const quoted = s => String(s?.text || '').match(/^[“"](.+?)[”"]\s*—\s*(.*)$/) || [];
  const win = signals.find(s => /winner/i.test(s.type || ''));
  if (win) {
    const [, t, rest] = quoted(win), x = String(rest || '').match(/([\d.]+)×/)?.[1];
    if (t && x) return `Your strongest lead is "${clip(t)}": it got ${x} times your usual views. Another video on that subject is the place to start.`;
  }
  const term = signals.find(s => /search term/i.test(s.type || ''));
  if (term) {
    const [, t, rest] = quoted(term);
    if (t) return `People already find you by searching "${clip(t)}"${rest ? ` (${rest})` : ''}. A video that answers that search is the place to start.`;
  }
  const ask = signals.find(s => /question/i.test(s.type || ''));
  if (ask) {
    const [, t, rest] = quoted(ask), many = String(rest || '').match(/^(\d+) questions?/)?.[1];
    if (t) return `Your viewers are asking: "${clip(t, 90)}"${many ? ` (${plural(Number(many), 'question')} like it)` : ''}. That question is a ready subject for your next video.`;
  }
  const breakout = signals.find(s => /breakout/i.test(s.type || ''));
  if (breakout) {
    const [, t, rest] = quoted(breakout), m = String(rest || '').match(/^(.*?),\s*([\d.]+)× their usual views/);
    if (t && m) return `A channel you track just did well with "${clip(t)}": ${m[2]} times ${m[1]}'s usual views. Your own take on that subject is worth a look.`;
  }
  return 'TubeDesk has nothing from your channel to point to yet. Type a subject below to see what people search for around it.';
}

/** Keyword research inside What to make next: how much interest, and the searches next to it. */
export function answerKeyword({ q = '', band = null, autocomplete = [], questions = [] } = {}) {
  const near = autocomplete.filter(k => String(k).toLowerCase() !== String(q).toLowerCase()).slice(0, 3).map(k => `"${clip(k, 50)}"`);
  const list = near.length > 1 ? `${near.slice(0, -1).join(', ')} and ${near.at(-1)}` : near[0];
  const how = band === 'high' ? `Lots of people search for "${clip(q)}".` : band === 'medium' ? `A fair number of people search for "${clip(q)}".` : band ? `Few people search for "${clip(q)}" in exactly those words.` : '';
  if (!near.length && !questions.length) return `${how ? `${how} ` : ''}YouTube suggested nothing around "${clip(q)}". Try a shorter or more common phrase.`;
  return [how, list ? `Searches close to it: ${list}.` : `People ask ${plural(questions.length, 'question')} about it, listed below.`].filter(Boolean).join(' ');
}

/** Competitor changes: did a channel you track rewrite a title or swap a thumbnail, and did it help them? */
export function answerCompetitorChanges(r) {
  if (!r) return '';
  if (!r.competitorsTracked) return 'You are not tracking any competitors yet, so there are no changes to show.';
  const changes = r.changes || [], tracked = plural(r.competitorsTracked, 'channel');
  if (!changes.length) return `None of the ${tracked} you track changed a title or thumbnail in the last ${n(r.days)} days.`;
  const titles = changes.filter(c => c.kind === 'title').length, thumbs = changes.length - titles;
  const what = [titles ? plural(titles, 'title') : null, thumbs ? plural(thumbs, 'thumbnail') : null].filter(Boolean).join(' and ');
  const base = `The channels you track changed ${what} in the last ${n(r.days)} days.`;
  const measured = changes.filter(c => c.dailyViews?.status === 'measured' && typeof c.dailyViews.changePct === 'number');
  if (!measured.length) return `${base} It is too early to say whether any of them helped.`;
  const big = measured.reduce((a, c) => (Math.abs(c.dailyViews.changePct) > Math.abs(a.dailyViews.changePct) ? c : a));
  const d = big.dailyViews, up = d.changePct >= 0;
  return `${base} The biggest move: a new ${big.kind === 'title' ? 'title' : 'thumbnail'} on "${clip(big.video?.title || big.after || '')}" (${big.channel?.title || 'a tracked channel'}), where daily views went ${up ? 'up' : 'down'} from ${n(d.before)} to ${n(d.after)}.`;
}

/** The most watched video of a list (the first one when none has views), or null for an empty list. */
export const mostWatched = (videos = []) => (videos.length ? videos.reduce((a, v) => ((Number(v.view_count) || 0) > (Number(a.view_count) || 0) ? v : a)) : null);

/** Translate titles: which video to translate first, from the channel's own view counts. */
export function answerTranslate({ videos = [] } = {}) {
  if (!videos.length) return 'This channel has no videos to translate yet. Once one is public, you can add a title in another language here.';
  const top = mostWatched(videos);
  if (!(Number(top.view_count) > 0)) return `Start with your newest video, "${clip(videos[0].title)}". Type its title in another language below and preview it.`;
  return `Start with "${clip(top.title)}": with ${plural(top.view_count, 'view')}, it is the most watched of your ${plural(videos.length, 'recent video')}. It is picked below.`;
}

/** Research across YouTube: the clearest standout video for the topic, or why there is none. */
export function answerResearch({ q = '', out = null } = {}) {
  if (!out) return '';
  if (!out.on || !out.ready) return out.message || 'Research across YouTube is being switched on soon. Your own channel\'s research already works.';
  const list = out.results || [], about = q ? ` about "${clip(q)}"` : '';
  if (!list.length) return `No video${about} stands out from its channel's usual views in the index yet. Try a broader word.`;
  const top = list.reduce((a, v) => ((v.score?.value || 0) > (a.score?.value || 0) ? v : a));
  return `The biggest standout${about}: "${clip(top.title)}" by ${top.channel}, with ${top.score.label} (a TubeDesk calculation). ${plural(list.length, 'standout video')} ${list.length === 1 ? 'is' : 'are'} listed below.`;
}
