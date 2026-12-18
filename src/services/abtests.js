// A/B tests on the creator's own videos: 2 or 3 titles (or thumbnails TubeDesk made) take turns, one per Pacific day,
// and the one that earns more wins. Variant A is always what the video has now.
//   - at most one switch a day, made by the hourly job (tick); with the final change that is at most 2 YouTube
//     updates a day per test
//   - each day's result comes from YouTube Analytics (views for that video on that day) once the day is final, which
//     takes YouTube about two more days; click-through is added when YouTube's reach report has that day
//   - a winner needs MIN_DAYS full days per variant, the test's minimum views per variant and a clear lead
//   - Stop at any time puts the original back. A title edited outside TubeDesk is never overwritten: the test stops.
//   - every change is written to metadata_history like any other edit
import fs from 'node:fs';
import path from 'node:path';
import { db, registerSchema, dataDir } from '../db.js';
import { ytGet, ytWrite, quotaToday, quotaHooks } from '../youtube/client.js';
import { analyticsQuery } from '../youtube/analytics.js';
import { isAuthorized } from '../youtube/oauth.js';
import { getChannel, getVideo } from './channels.js';
import { setThumbnail } from './packaging.js';
import { getSet } from './thumbs.js';

registerSchema(`
CREATE TABLE IF NOT EXISTS ab_tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'title',      -- title | thumbnail
  variants_json TEXT NOT NULL,             -- [{ label, title }] or [{ label, file }]; the first is the original
  status TEXT NOT NULL DEFAULT 'running',  -- running | done (winner kept) | ended (no clear winner) | stopped
  current INTEGER NOT NULL DEFAULT 0,      -- the variant that is on YouTube now
  min_views INTEGER NOT NULL,
  winner INTEGER,
  metric TEXT,
  note TEXT,
  started_day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ab_tests_channel ON ab_tests(channel_id, status);
CREATE TABLE IF NOT EXISTS ab_test_days (
  test_id INTEGER NOT NULL,
  video_id TEXT NOT NULL,
  day TEXT NOT NULL,                       -- Pacific day, as YouTube Analytics counts days
  variant INTEGER NOT NULL,
  counted INTEGER NOT NULL DEFAULT 1,      -- 0 when the variant was not up for the whole day
  views INTEGER,                           -- null until YouTube's number for the day is final
  impressions INTEGER,
  ctr REAL,
  updates INTEGER NOT NULL DEFAULT 0,      -- YouTube updates this test made that day
  skipped TEXT,
  PRIMARY KEY (test_id, day)
);
`);

export const RULES = { minDays: 2, lead: 0.10, maxDays: 21, lagDays: 3, defaultMinViews: 100, perChannel: 3, switchByHour: 3, updateUnits: 51 };
const TITLE_MAX = 100, DAY = 86400_000;
const err = (m, status = 400) => Object.assign(new Error(m), { status });
const LABELS = ['A', 'B', 'C'];

const ptParts = ms => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
export const ptDay = ms => { const p = ptParts(ms); return `${p.year}-${p.month}-${p.day}`; };
const ptHour = ms => Number(ptParts(ms).hour);
export const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);

const row = id => db.prepare('SELECT * FROM ab_tests WHERE id = ?').get(id);
const dayRows = id => db.prepare('SELECT * FROM ab_test_days WHERE test_id = ? ORDER BY day').all(id);
function recordChange(videoId, field, from, to) { db.prepare('INSERT INTO metadata_history (video_id, field, old_value, new_value) VALUES (?, ?, ?, ?)').run(videoId, field, from, to); }
function bump(testId, videoId, day, variant) {
  db.prepare(`INSERT INTO ab_test_days (test_id, video_id, day, variant, updates) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT(test_id, day) DO UPDATE SET updates = updates + 1`).run(testId, videoId, day, variant);
}

/** Can this account spend `units` of YouTube quota right now? (The same two ledgers every YouTube call is held to.) */
function allowanceLeft(units) {
  try { quotaHooks.check?.(units); } catch { return false; }
  const q = quotaToday();
  return !q.exhausted && q.remaining >= units;
}
const isQuota = e => e?.status === 429 || e?.reason === 'quotaGuard' || /quota/i.test(e?.reason || '');

// ---------- results ----------
/** Per-variant numbers from the days that count, and what decides. */
export function standings(test, days = dayRows(test.id)) {
  const variants = JSON.parse(test.variants_json);
  const counted = days.filter(d => d.counted && d.views !== null);
  // Click-through decides only when YouTube's reach report covers every counted day; otherwise views per day.
  const haveCtr = counted.length > 0 && counted.every(d => d.impressions > 0 && d.ctr !== null);
  const per = variants.map((v, i) => {
    const mine = counted.filter(d => d.variant === i);
    const views = mine.reduce((a, d) => a + d.views, 0);
    const impressions = mine.reduce((a, d) => a + (d.impressions || 0), 0);
    const clicks = mine.reduce((a, d) => a + (d.impressions || 0) * (d.ctr || 0) / 100, 0);
    return {
      label: v.label, ...(test.kind === 'title' ? { title: v.title } : { thumbnail: `/api/tests/${test.id}/thumb/${i}` }),
      days: mine.length, waitingDays: days.filter(d => d.variant === i && d.counted && d.views === null).length,
      views, viewsPerDay: mine.length ? Math.round(views / mine.length * 10) / 10 : null,
      impressions: impressions || null, clickThrough: impressions ? Math.round(clicks / impressions * 1000) / 10 : null,
      score: !mine.length ? null : haveCtr ? clicks / impressions : views / mine.length,
    };
  });
  return { metric: haveCtr ? 'click-through rate' : 'views per day', per };
}
function verdict(test, days) {
  const s = standings(test, days);
  const ready = s.per.every(p => p.days >= RULES.minDays && p.views >= test.min_views);
  if (!ready) return { ...s, winner: null, ready: false };
  const order = s.per.map((p, i) => [p.score, i]).sort((a, b) => b[0] - a[0]);
  const clear = order[0][0] > 0 && order[0][0] >= order[1][0] * (1 + RULES.lead);
  return { ...s, ready: true, winner: clear ? order[0][1] : null };
}

function view(test) {
  const days = dayRows(test.id);
  const s = standings(test, days);
  const variants = JSON.parse(test.variants_json);
  const video = getVideo(test.video_id);
  const last = days.at(-1);
  return {
    id: test.id, channelId: test.channel_id, videoId: test.video_id, videoTitle: test.kind === 'title' ? variants[0].title : video?.title || test.video_id,
    kind: test.kind, status: test.status, startedDay: test.started_day, startedAt: test.created_at ? `${String(test.created_at).replace(' ', 'T')}Z` : null, endedAt: test.ended_at, minViews: test.min_views,
    showingNow: variants[test.current]?.label, winner: test.winner === null ? null : variants[test.winner]?.label,
    decidedBy: test.metric || s.metric, note: test.note || null,
    variants: s.per.map(({ score, ...p }) => p),
    days: days.map(d => ({ day: d.day, variant: variants[d.variant]?.label, counted: !!d.counted, views: d.views, impressions: d.impressions, clickThrough: d.ctr, skipped: d.skipped || undefined })),
    skippedToday: last?.skipped || null,
  };
}

// ---------- starting ----------
function plan(n, startDay) {
  const rotation = Array.from({ length: n * RULES.minDays }, (_, i) => ({ day: addDays(startDay, i), variant: LABELS[i % n] }));
  return {
    schedule: rotation,
    earliestResult: addDays(startDay, n * RULES.minDays - 1 + RULES.lagDays),
    quotaUnitsPerDay: RULES.updateUnits,
    rules: `One title a day, switched just after midnight Pacific. A winner needs ${RULES.minDays} full days per variant (${n * RULES.minDays} days for ${n}), the minimum views for each, and a lead of ${RULES.lead * 100}% or more. YouTube takes about 2 days to finish counting a day, so the first result can come on ${addDays(startDay, n * RULES.minDays - 1 + RULES.lagDays)}. With no clear winner after ${RULES.maxDays} days the original is put back.`,
  };
}
/** Check a request to start a test and return what would run. Nothing is stored and nothing changes on YouTube. */
export function preview({ channelId, videoId, titles = [], thumbnails = [], minViews } = {}, { now = Date.now() } = {}) {
  const ch = getChannel(channelId);
  if (!ch || ch.kind !== 'owned') throw err('A/B tests run on your own channels.');
  if (!isAuthorized(channelId)) throw err('Sign in with Google again so TubeDesk can change this channel.');
  const video = getVideo(String(videoId || ''));
  if (!video || video.channel_id !== channelId) throw err('Pick one of your own videos.', 404);
  const kind = Array.isArray(thumbnails) && thumbnails.length ? 'thumbnail' : 'title';
  let variants;
  if (kind === 'title') {
    const extra = (Array.isArray(titles) ? titles : []).map(t => String(t ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (extra.length < 1 || extra.length > 2) throw err('Give one or two new titles to test against the current one.');
    for (const t of extra) {
      if (t.length > TITLE_MAX) throw err(`"${t.slice(0, 40)}…" is ${t.length} characters. YouTube titles can be up to ${TITLE_MAX}.`);
      if (/[<>]/.test(t)) throw err('YouTube does not accept < or > in titles.');
    }
    const all = [video.title, ...extra];
    if (new Set(all.map(t => t.toLowerCase())).size !== all.length) throw err('Each title must be different from the others and from the current title.');
    variants = all.map((title, i) => ({ label: LABELS[i], title }));
  } else {
    if (thumbnails.length > 2) throw err('Give one or two thumbnails to test against the current one.');
    const root = path.resolve(dataDir()) + path.sep;
    const files = thumbnails.map(t => {
      const f = getSet(String(t?.setId || ''))?.candidates?.[Number(t?.n)]?.file;
      if (!f || !path.resolve(f).startsWith(root) || !fs.existsSync(f)) throw err('Choose thumbnails TubeDesk made for you (setId and n).');
      return path.resolve(f);
    });
    if (new Set(files).size !== files.length) throw err('Choose two different thumbnails.');
    variants = [{ label: 'A', file: null }, ...files.map((file, i) => ({ label: LABELS[i + 1], file }))];
  }
  if (db.prepare("SELECT 1 FROM ab_tests WHERE video_id = ? AND status = 'running'").get(video.id)) throw err('This video already has a test running. Stop it first.', 409);
  if (db.prepare("SELECT COUNT(*) c FROM ab_tests WHERE channel_id = ? AND status = 'running'").get(channelId).c >= RULES.perChannel) throw err(`A channel can run ${RULES.perChannel} tests at a time. Stop one first.`, 409);
  const min = Math.max(10, Math.min(1_000_000, Math.round(Number(minViews) || RULES.defaultMinViews)));
  const startDay = ptDay(now);
  return {
    kind, video, variants, minViews: min, startDay,
    out: { kind, videoId: video.id, videoTitle: video.title, minViews: min, decidedBy: 'views per day, or click-through rate when YouTube reports it for every day',
      variants: variants.map(v => (kind === 'title' ? { label: v.label, title: v.title } : { label: v.label, thumbnail: v.file ? 'made by TubeDesk' : 'the current thumbnail' })), ...plan(variants.length, startDay) },
  };
}

/** Start a test. For thumbnails the current one is saved first so it can always be put back. */
export async function start(input, { now = Date.now() } = {}) {
  const p = preview(input, { now });
  let variants = p.variants;
  if (p.kind === 'thumbnail') {
    const live = await ytGet('videos.list', { part: 'snippet', id: p.video.id }, { ttl: 0, noCache: true, channelId: p.video.channel_id });
    const th = live.items?.[0]?.snippet?.thumbnails || {};
    const url = (th.maxres || th.standard || th.high || th.medium || th.default)?.url || p.video.thumbnail;
    const dir = path.join(dataDir(), 'thumbs', 'tests'); fs.mkdirSync(dir, { recursive: true });
    const stamp = Date.now().toString(36);
    let saved = null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'cache-control': 'no-cache' } });
      if (!res.ok) throw new Error(String(res.status));
      saved = path.join(dir, `${p.video.id}-${stamp}-a.jpg`); fs.writeFileSync(saved, Buffer.from(await res.arrayBuffer()));
    } catch { throw err('TubeDesk could not save the current thumbnail, so the test was not started. Try again in a minute.', 502); }
    // the test keeps its own copies, so deleting a thumbnail set later cannot break a running test
    variants = variants.map((v, i) => { if (!i) return { ...v, file: saved }; const copy = path.join(dir, `${p.video.id}-${stamp}-${v.label.toLowerCase()}${path.extname(v.file) || '.jpg'}`); fs.copyFileSync(v.file, copy); return { ...v, file: copy }; });
  }
  const id = db.prepare('INSERT INTO ab_tests (channel_id, video_id, kind, variants_json, min_views, started_day) VALUES (?, ?, ?, ?, ?, ?)')
    .run(p.video.channel_id, p.video.id, p.kind, JSON.stringify(variants), p.minViews, p.startDay).lastInsertRowid;
  // the start day belongs to A: it is what the video already shows
  db.prepare('INSERT INTO ab_test_days (test_id, video_id, day, variant) VALUES (?, ?, ?, 0)').run(id, p.video.id, p.startDay);
  return { ...view(row(id)), ...plan(variants.length, p.startDay) };
}

export function list(channelId, { limit = 30 } = {}) {
  return db.prepare('SELECT * FROM ab_tests WHERE channel_id = ? ORDER BY status = \'running\' DESC, id DESC LIMIT ?').all(channelId, limit).map(view);
}
export function get(id) { const t = row(Number(id)); if (!t) throw err('No such test.', 404); return view(t); }
export function thumbFile(id, n) {
  const t = row(Number(id)); if (!t || t.kind !== 'thumbnail') return null;
  const f = JSON.parse(t.variants_json)[Number(n)]?.file;
  return f && path.resolve(f).startsWith(path.resolve(dataDir()) + path.sep) && fs.existsSync(f) ? path.resolve(f) : null;
}

// ---------- changing YouTube ----------
/**
 * Put variant `to` on the video. Returns 'ok', 'quota' (today's allowance is used up: nothing changed) or 'drift'
 * (the title on YouTube is not the one this test put there: somebody edited it, so it is left alone).
 */
async function show(test, to, day, { essential = false } = {}) {
  const variants = JSON.parse(test.variants_json);
  if (to === test.current) return 'ok';
  if (!essential && !allowanceLeft(RULES.updateUnits)) return 'quota';
  try {
    if (test.kind === 'title') {
      const cur = await ytGet('videos.list', { part: 'snippet', id: test.video_id }, { ttl: 0, noCache: true, channelId: test.channel_id, essential });
      const sn = cur.items?.[0]?.snippet;
      if (!sn) throw err('The video is no longer on YouTube.', 404);
      if (sn.title !== variants[test.current].title) return 'drift';
      await ytWrite('videos.update', { method: 'PUT', params: { part: 'snippet' }, channelId: test.channel_id, essential,
        json: { id: test.video_id, snippet: { title: variants[to].title, description: sn.description || '', tags: sn.tags || [], categoryId: sn.categoryId, defaultLanguage: sn.defaultLanguage } } });
      recordChange(test.video_id, 'title', variants[test.current].title, variants[to].title);
      db.prepare('UPDATE videos SET title = ? WHERE id = ?').run(variants[to].title, test.video_id);
    } else {
      await setThumbnail(test.channel_id, test.video_id, variants[to].file); // writes its own history line
    }
  } catch (e) { if (isQuota(e)) return 'quota'; throw e; }
  db.prepare('UPDATE ab_tests SET current = ? WHERE id = ?').run(to, test.id);
  bump(test.id, test.video_id, day, to);
  test.current = to;
  return 'ok';
}
function finish(test, status, { winner = null, metric = null, note = null, now }) {
  db.prepare('UPDATE ab_tests SET status = ?, winner = ?, metric = ?, note = ?, ended_at = ? WHERE id = ?').run(status, winner, metric, note, new Date(now).toISOString(), test.id);
}

/** Stop a test and put the original back. Works at any time, on any plan. */
export async function stop(id, { now = Date.now(), reason = null } = {}) {
  const test = row(Number(id));
  if (!test) throw err('No such test.', 404);
  if (test.status !== 'running' && test.status !== 'done') throw err('This test has already ended and the original is in place.', 409);
  const what = test.kind === 'title' ? 'title' : 'thumbnail';
  const r = await show(test, 0, ptDay(now), { essential: true }); // putting things back may use the held-back allowance
  if (r === 'quota') throw err(`YouTube's allowance for today is used up, so the original ${what} could not be put back yet. Press Stop again after midnight Pacific.`, 429);
  finish(test, 'stopped', { now, winner: null, metric: test.metric, note: r === 'drift' ? `Stopped. The ${what} was changed outside TubeDesk, so it was left as it is.` : reason || `Stopped. The original ${what} is back on YouTube.` });
  return view(row(test.id));
}

// ---------- the hourly job ----------
async function collect(test, today) {
  const lastFinal = addDays(today, -RULES.lagDays);
  const waiting = db.prepare('SELECT day FROM ab_test_days WHERE test_id = ? AND views IS NULL AND day <= ? ORDER BY day').all(test.id, lastFinal);
  if (!waiting.length) return;
  const r = await analyticsQuery(test.channel_id, { startDate: waiting[0].day, endDate: waiting.at(-1).day, metrics: 'views', dimensions: 'day', filters: `video==${test.video_id}`, sort: 'day', ttl: 1800 });
  const views = Object.fromEntries(r.rows.map(x => [x.day, Number(x.views) || 0]));
  const reach = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'reach_daily'").get() ? db.prepare('SELECT impressions, ctr FROM reach_daily WHERE video_id = ? AND day = ?') : null;
  for (const { day } of waiting) {
    const rr = reach?.get(test.video_id, day);
    db.prepare('UPDATE ab_test_days SET views = ?, impressions = ?, ctr = ? WHERE test_id = ? AND day = ?').run(views[day] ?? 0, rr?.impressions ?? null, rr?.ctr ?? null, test.id, day);
  }
}

/** One pass over one running test. Safe to run any number of times an hour. */
async function tickOne(test, now) {
  const today = ptDay(now);
  const variants = JSON.parse(test.variants_json);
  const what = test.kind;
  await collect(test, today).catch(e => { if (!isQuota(e)) console.error('[abtests] results', test.id, e.message); });

  const days = dayRows(test.id);
  const v = verdict(test, days);
  if (v.winner !== null) {
    const r = await show(test, v.winner, today);
    if (r === 'quota') { db.prepare('UPDATE ab_tests SET note = ? WHERE id = ?').run(`${variants[v.winner].label} won. It will be set when today's YouTube allowance resets.`, test.id); return 'waiting'; }
    if (r === 'drift') { finish(test, 'stopped', { now, note: `Stopped. The ${what} was changed outside TubeDesk, so it was left as it is.` }); return 'stopped'; }
    const w = v.per[v.winner], second = v.per.filter((_, i) => i !== v.winner).sort((a, b) => b.score - a.score)[0];
    const fmt = p => (v.metric === 'views per day' ? `${p.viewsPerDay} views a day` : `${p.clickThrough}% click-through`);
    finish(test, 'done', { now, winner: v.winner, metric: v.metric, note: `${w.label} won with ${fmt(w)} against ${fmt(second)} for ${second.label}. It is now the ${what} on YouTube.` });
    return 'done';
  }
  if (daysBetween(test.started_day, today) >= RULES.maxDays) {
    const r = await show(test, 0, today);
    if (r === 'quota') return 'waiting';
    finish(test, r === 'drift' ? 'stopped' : 'ended', { now, metric: v.metric, note: r === 'drift' ? `Stopped. The ${what} was changed outside TubeDesk, so it was left as it is.` : `No clear winner after ${RULES.maxDays} days${v.ready ? '' : ' (not enough views)'}. The original ${what} is back on YouTube.` });
    return 'ended';
  }

  const last = days.at(-1);
  if (last && last.day >= today) return 'running'; // today's turn is already settled: one switch a day at most
  // days the job did not run on (the server was down): the variant stayed up, so they are its days
  const insert = db.prepare('INSERT OR IGNORE INTO ab_test_days (test_id, video_id, day, variant, counted, skipped) VALUES (?, ?, ?, ?, ?, ?)');
  for (let d = addDays(last ? last.day : test.started_day, 1); d < today; d = addDays(d, 1)) insert.run(test.id, test.video_id, d, test.current, 1, null);
  const next = (test.current + 1) % variants.length;
  const before = test.current;
  const r = await show(test, next, today);
  if (r === 'drift') { finish(test, 'stopped', { now, note: `Stopped. The ${what} was changed outside TubeDesk, so it was left as it is.` }); return 'stopped'; }
  if (r === 'quota') {
    // the variant from yesterday stays up all day, so the day still counts for it
    insert.run(test.id, test.video_id, today, before, 1, `No switch on ${today}: today's YouTube allowance was used up.`);
    return 'skipped';
  }
  // a switch made late in the day leaves a mixed day, which is not counted for either variant
  db.prepare('UPDATE ab_test_days SET counted = ? WHERE test_id = ? AND day = ?').run(ptHour(now) < RULES.switchByHour ? 1 : 0, test.id, today);
  return 'switched';
}

/**
 * The job: every running test in this account moves on by at most one step. `paid: false` (the plan ended) stops
 * the tests and puts the originals back.
 */
export async function tick({ now = Date.now(), paid = true } = {}) {
  const out = { running: 0, switched: 0, done: 0, ended: 0, stopped: 0, skipped: 0, failed: 0 };
  for (const test of db.prepare("SELECT * FROM ab_tests WHERE status = 'running' ORDER BY id").all()) {
    try {
      if (!paid) { await stop(test.id, { now, reason: 'Stopped because the plan no longer includes A/B tests. The original is back on YouTube.' }); out.stopped++; continue; }
      if (!isAuthorized(test.channel_id)) continue; // the channel's Google access is gone; nothing can be changed until they sign in again
      const r = await tickOne(test, now);
      if (r in out) out[r]++; if (r === 'waiting') out.running++;
    } catch (e) { out.failed++; console.error('[abtests]', test.id, e.message); }
  }
  return out;
}
