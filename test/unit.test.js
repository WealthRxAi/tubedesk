import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-unit-'));

const { parseDuration, isShort } = await import('../src/youtube/client.js');
const { analyzeTitle, analyzeDescription, validateChapters } = await import('../src/services/packaging.js');
const { median, pct, fmtNum } = await import('../src/services/stats.js');
const { parseCsv, importStudioCsv, earningsScenario, toCsv } = await import('../src/services/misc.js');
const { titlePatterns, formatLabel, scoreOutliers } = await import('../src/services/discovery.js');
const { parseSrt } = await import('../src/services/coach.js');
const { parseJson } = await import('../src/services/ai.js');
const { termFrequencies, clusterQuestions, filterThreads, pickWinner } = await import('../src/services/comments.js');

test('ISO 8601 durations', () => {
  assert.equal(parseDuration('PT8M12S'), 492);
  assert.equal(parseDuration('PT1H2M3S'), 3723);
  assert.equal(parseDuration('PT48S'), 48);
  assert.equal(parseDuration('P1DT2H'), 93600);
  assert.equal(parseDuration(undefined), 0);
});
test('shorts detection', () => {
  assert.equal(isShort(48), true);
  assert.equal(isShort(180), true);
  assert.equal(isShort(181), false);
  assert.equal(isShort(600, 'Title #shorts'), true);
  assert.equal(isShort(0), false);
});
test('stats', () => {
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), 0);
  assert.equal(pct([10, 20, 30, 40], 25), 0.5);
});
test('title analyzer scores and keyword checks', () => {
  const a = analyzeTitle('7 Medicaid Rules That Quietly Cost Families $100K', { keyword: 'medicaid' });
  assert.ok(a.score >= 70, 'good title scores well');
  assert.ok(a.checks.find(c => c.name.includes('Target keyword')).pass);
  const b = analyzeTitle('OMG!!! YOU WON\'T BELIEVE THIS SHOCKING SECRET TRUTH EXPOSED NOW', {});
  assert.ok(b.score < 50, 'clickbait scores poorly');
  assert.ok(analyzeTitle('').score < 40);
});
test('description analyzer and chapters', () => {
  const d = analyzeDescription('Here is the payoff of this video, stated clearly in the first line so it shows above the fold.\n\n0:00 Intro\n1:00 Rule\n2:30 Example\nhttps://a.b #medicaid #parents ' + 'word '.repeat(200));
  assert.ok(d.checks.find(c => c.name.includes('Chapters')).pass);
  assert.equal(d.timestamps, 3);
  const v = validateChapters('0:00 Intro\n0:30 Rule\n1:00 Example');
  assert.equal(v.valid, true);
  const bad = validateChapters('0:10 Intro\n0:15 Rule');
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some(e => /0:00/.test(e)));
  assert.ok(bad.errors.some(e => /at least 3/.test(e)));
});
test('CSV parser handles quotes and CRLF; Studio import maps columns', () => {
  const rows = parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n1,2\n');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'he said "hi"'], ['1', '2']]);
  const csv = 'Content,Video title,Impressions,Impressions click-through rate (%),Average view duration,Views\nTotal,,1000,4.5,0:03:10,500\nabc12345678,My video,800,5.2,0:04:01,400\n';
  const r = importStudioCsv('UCx', csv, 'test');
  assert.equal(r.imported, 1);
  assert.equal(r.columnsFound.ctr, 'Impressions click-through rate (%)');
});
test('earnings scenario is a range, never a single assertion', () => {
  const e = earningsScenario({ views: 100000, niche: 'Finance & investing' });
  assert.ok(e.adRevenue.low < e.adRevenue.high);
  assert.ok(/not a measurement/.test(e.disclaimer));
});
test('toCsv escapes', () => { assert.equal(toCsv([{ a: 'x,y', b: 1 }]), 'a,b\n"x,y",1'); });
test('title patterns & format labels', () => {
  const p = titlePatterns(['7 Mistakes With Medicaid', 'How to Protect a House', 'Is a Trust Worth It?', 'Medicaid vs Medicare']);
  assert.equal(p.sample, 4);
  assert.ok(p.patterns.find(x => x.pattern.startsWith('Number list')).count === 1);
  assert.equal(formatLabel('7 Mistakes With Medicaid'), 'Listicle');
  assert.equal(formatLabel('How to protect a house'), 'How-to');
  assert.equal(formatLabel('Medicaid vs Medicare'), 'Comparison');
});
test('outlier scoring uses per-channel per-format medians', () => {
  const now = new Date().toISOString();
  const vids = [
    { id: 'a', channel_id: 'c1', is_short: false, view_count: 100, published_at: now }, { id: 'b', channel_id: 'c1', is_short: false, view_count: 100, published_at: now },
    { id: 'c', channel_id: 'c1', is_short: false, view_count: 1000, published_at: now }, { id: 'd', channel_id: 'c1', is_short: true, view_count: 5, published_at: now },
  ];
  const s = scoreOutliers(vids);
  assert.equal(s[0].id, 'c'); assert.equal(s[0].outlier_x, 10); assert.equal(s[0].sample, 3);
  assert.equal(s.find(v => v.id === 'd').outlier_x, 1);
});
test('SRT parsing', () => {
  const segs = parseSrt('1\n00:00:00,000 --> 00:00:04,000\nHello there\n\n2\n00:01:02,500 --> 00:01:05,000\n<i>World</i>\n');
  assert.equal(segs.length, 2); assert.equal(segs[1].start, 62.5); assert.equal(segs[1].text, 'World');
});
test('AI JSON extraction tolerates fences and prose', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('Sure! Here you go: {"titles":[{"title":"x"}]} hope it helps'), { titles: [{ title: 'x' }] });
  assert.throws(() => parseJson('nothing here'));
});
test('comment tools', () => {
  const threads = [
    { id: '1', author: 'A', authorChannelId: 'ca', text: 'Does Medicaid pay for assisted living?', likes: 5, isQuestion: true, ownerReplied: false, isOwner: false, mentionsOwner: false, replies: [] },
    { id: '2', author: 'B', authorChannelId: 'cb', text: 'Great video', likes: 1, isQuestion: false, ownerReplied: true, isOwner: false, mentionsOwner: false, replies: [] },
    { id: '3', author: 'A', authorChannelId: 'ca', text: 'What about medicaid lookback?', likes: 2, isQuestion: true, ownerReplied: false, isOwner: false, mentionsOwner: false, replies: [] },
  ];
  assert.equal(filterThreads(threads, { filter: 'unanswered' }).length, 2);
  assert.equal(filterThreads(threads, { filter: 'questions' }).length, 2);
  const tf = termFrequencies(threads.map(t => t.text));
  assert.equal(tf[0].term, 'medicaid');
  const cl = clusterQuestions(threads);
  assert.equal(cl[0].topic, 'medicaid'); assert.equal(cl[0].count, 2);
  const w = pickWinner(threads, { count: 1 });
  assert.equal(w.eligible, 2, 'unique commenters');
  assert.equal(w.winners.length, 1);
});

test('revenue estimator: niche detection, video range, channel monthly', async () => {
  const est = await import('../src/services/estimate.js');
  assert.equal(est.nicheFor({ title: '1099 tax deductions explained', categoryId: '22' }), 'Finance & investing');
  assert.equal(est.nicheFor({ title: 'anything', isShort: true }), 'Shorts (any niche)');
  assert.equal(est.nicheFor({ title: 'random vlog', categoryId: '20' }), 'Gaming');
  const v = est.estVideoRevenue({ view_count: 100000, title: 'How the IRS audits you', category_id: '27' });
  assert.equal(v.niche, 'Finance & investing'); assert.equal(v.low, 800); assert.equal(v.high, 2500);
  const now = Date.now();
  const vids = [
    { view_count: 30000, published_at: new Date(now - 10 * 86400000).toISOString(), title: 'tax tips', category_id: '27', is_short: false },
    { view_count: 60000, published_at: new Date(now - 60 * 86400000).toISOString(), title: 'tax tips 2', category_id: '27', is_short: false },
  ];
  const m = est.estChannelMonthly({ view_count: 1e6, video_count: 100 }, vids);
  assert.ok(m.monthlyViews > 30000 && m.monthlyViews < 90000, `monthly views ${m.monthlyViews}`);
  assert.ok(m.low > 0 && m.high > m.low && m.yearlyHigh === Math.round(m.monthlyViews * 12 / 1000 * 25 * 100) / 100 && m.shortsShare === 0);
});

test('niche detection scores all hints instead of first match', async () => {
  const { nicheFor } = await import('../src/services/estimate.js');
  const titles = 'I time travelled to Ancient Egypt in 2400BC | I time travelled to the Battle of Hastings in 1066 | I visited Pompeii during its last 48 hours | I built an app for Ancient Rome | I time travelled to Victorian London';
  assert.equal(nicheFor({ categoryId: '22', title: titles }), 'Education & science');
  assert.equal(nicheFor({ categoryId: '28', title: 'Claude Code tutorial: build an app with AI' }), 'Technology / software');
  assert.equal(nicheFor({ categoryId: '24', title: 'my weekend' }), 'Entertainment / vlogs');
});
test('tag filter drops other creators and title fragments', async () => {
  const { filterTagCandidates, titleSeed } = await import('../src/services/packaging.js');
  const { kept, excluded } = filterTagCandidates([
    'lizzie borden house', 'lizzie borden house sam and colby', 'lizzie borden house ghost adventures',
    'is the lizzie borden house haunted we time traveled to find out today', 'Lizzie Borden House Haunted',
  ], { channelNames: ['Sam and Colby', 'Ghost Adventures', 'BuzzFeed Unsolved Network'] });
  assert.deepEqual(kept, ['lizzie borden house', 'lizzie borden house haunted']);
  assert.equal(excluded.length, 3);
  assert.ok(excluded.some(e => /sam and colby/.test(e.reason)));
  assert.equal(titleSeed('Is the Lizzie Borden House Haunted? We Time-Traveled to Find Out'), 'Is the Lizzie Borden House Haunted');
  assert.equal(titleSeed('Lizzie Borden House: 1892 vs Tonight'), 'Lizzie Borden House');
});
test('power words include horror vocabulary', () => {
  const a = analyzeTitle('Lizzie Borden House: 4 Terrifying Signs in 1 Night', { keyword: 'lizzie borden house' });
  assert.ok(a.checks.find(c => c.name.startsWith('Uses 1–2 emotional/power words')).pass);
});

test('a change still counts as TubeDesk\'s own when YouTube reorders the tags or trims the text', async () => {
  const { sameOnYouTube } = await import('../src/services/workflow.js');
  assert.equal(sameOnYouTube('tags', ['b tag', 'a tag'], ['a tag', 'b tag']), true);
  assert.equal(sameOnYouTube('tags', ['a tag'], ['a tag', 'b tag']), false);
  assert.equal(sameOnYouTube('tags', [], undefined), true);
  assert.equal(sameOnYouTube('description', 'Line one\r\nLine two', 'Line one\nLine two\n'), true);
  assert.equal(sameOnYouTube('title', 'New title', 'Old title'), false);
});

test('tag suggestions are phrases people search for, not words chopped out of the title', async () => {
  const { titlePhrases } = await import('../src/services/packaging.js');
  assert.deepEqual(titlePhrases('The Cloud of Unknowing in 50 Seconds'), ['cloud of unknowing']);
  assert.deepEqual(titlePhrases('Why Christian Mysticism Uses Divine Darkness'), ['christian mysticism', 'divine darkness']);
  assert.deepEqual(titlePhrases('Ajna Is Not the Pineal Gland'), ['pineal gland', 'ajna']);
  assert.deepEqual(titlePhrases('TUM Short 31 FINAL'), []);
});

test('big counts roll up at the rounding boundary: 999,950 is 1.0M, never 1000.0K', () => {
  assert.equal(fmtNum(999_949), '999.9K');
  assert.equal(fmtNum(999_950), '1.0M');
  assert.equal(fmtNum(999_950_000), '1.0B');
  assert.equal(fmtNum(1_500), '1.5K');
});

test('search completions that drift off the channel\'s subject are dropped from tag suggestions', async () => {
  const { onTopic } = await import('../src/services/packaging.js');
  const vocab = new Set(['christian', 'mysticism', 'prayer', 'cloud', 'unknowing']);
  assert.equal(onTopic('cloud of unknowing gorillaz', ['cloud of unknowing'], vocab), false);
  assert.equal(onTopic('cloud of unknowing explained', ['cloud of unknowing'], vocab), true);
  assert.equal(onTopic('cloud of unknowing prayer', ['cloud of unknowing'], vocab), true);
  assert.equal(onTopic('cloud of unknowing', ['cloud of unknowing'], vocab), true);
});

test('tag suggestions read accents, links, filler and file-name titles properly', async () => {
  const { fold, isPlaceholderTitle, titlePhrases, filterTagCandidates, onTopic } = await import('../src/services/packaging.js');
  assert.equal(fold('Nirvāṇa and Ājñā https://youtu.be/abc Jhānas'), 'nirvana and ajna   jhanas');
  assert.deepEqual(filterTagCandidates(['Nirvāṇa', 'Yoga Sūtra', 'Teresa’s Seven Mansions']).kept, ['nirvana', 'yoga sutra', 'teresas seven mansions']);
  assert.deepEqual(titlePhrases('Nirvāṇa and Ultimate Self Are Not the Same'), ['ultimate self', 'nirvana']);
  assert.deepEqual(titlePhrases('Kundalini Wasn’t Just “Energy”'), ['kundalini', 'energy']);
  assert.deepEqual(titlePhrases('Four Jhānas, Then Four More?'), ['jhanas']);
  for (const t of ['TUM Short 31 FINAL', 'IMG_2041', 'episode 4 export v3.mp4', 'intro draft 2']) assert.equal(isPlaceholderTitle(t), true, t);
  for (const t of ['The Final 3 Minutes of Apollo 13', 'Ajna Is Not the Pineal Gland', 'My Final Draft']) assert.equal(isPlaceholderTitle(t), false, t);
  assert.equal(onTopic('just mean it', ['just mean ego', 'nafs'], new Set(['nafs', 'ego'])), false, 'shares only filler with the search');
});

test('the channel read turns numbers into plain sentences and one first step', async () => {
  const { readChannel } = await import('../src/cloud/pages/brief.js');
  const now = Date.parse('2026-12-14T00:00:00Z');
  const vid = (i, views, short = true, daysAgo = 3 + i) => ({ id: 'v' + i, title: 'Video ' + i, is_short: short, view_count: views, published_at: new Date(now - daysAgo * 86400000).toISOString() });
  const videos = [vid(1, 881), vid(2, 60), vid(3, 55), vid(4, 64), vid(5, 57), vid(6, 40), vid(7, 52)];
  const r = readChannel({ now, days: 28, videos,
    overview: { totals: { views: 73, averageViewPercentage: 27, averageViewDuration: 39 }, delta: { views: 0.28 } },
    traffic: { types: [{ insightTrafficSourceType: 'YT_SEARCH', views: 67 }, { insightTrafficSourceType: 'BROWSE', views: 6 }], searchTerms: [{ insightTrafficSourceDetail: 'nafs meaning' }] },
    health: { total: 7, summary: { 'file name as title': 2, 'few tags': 7 }, issues: [{ id: 'v1', view_count: 881, problems: ['file name as title', 'few tags'] }, { id: 'v2', view_count: 60, problems: ['file name as title'] }] } });
  assert.match(r.headline, /^Views are up 28% on the 28 days before: 73 in all, a few views a day\.$/);
  const by = Object.fromEntries(r.lines.map(l => [l.topic, l]));
  assert.match(by['How people find you'].text, /^92% of your views come from YouTube search\./);
  assert.match(by['How people find you'].text, /They typed: nafs meaning\./);
  assert.equal(by['Watching'].tone, 'bad');
  assert.match(by['What worked'].text, /"Video 1" has 881 views, 15 times your usual Short/);
  assert.equal(by['Rhythm'], undefined, 'uploaded three days ago');
  assert.equal(r.first.title, 'Give 2 videos real titles');
  assert.match(r.first.why, /941 views/);
  // nothing loaded yet: nothing claimed
  assert.deepEqual(readChannel({}), { headline: null, lines: [], first: null });
  // a quiet channel with nothing to fix is pointed at its next video, and told about the gap
  const quiet = readChannel({ now, videos: videos.map(v => ({ ...v, view_count: 50, published_at: new Date(now - 30 * 86400000).toISOString() })), health: { total: 7, summary: {}, issues: [] } });
  assert.equal(quiet.first.title, 'Publish your next video');
  assert.match(quiet.lines.find(l => l.topic === 'Rhythm').text, /30 days ago/);
});

test('did the fix work: verdicts are held back until the numbers can carry them', async () => {
  const { judge, describeFields, fixDays, fixResults } = await import('../src/services/results.js');
  const { db } = await import('../src/db.js');
  assert.equal(describeFields({ tags: 26, title: 9 }), 'tags on 26 videos and new titles on 9');
  assert.equal(judge({ before: 4, after: 9, restBefore: 500, restAfter: 500, days: 7 }).state, 'too-small');
  const up = judge({ before: 100, after: 180, restBefore: 1000, restAfter: 1050, days: 7 });
  assert.equal(up.state, 'worked'); assert.match(up.text, /^It worked\. The changed videos rose 80%, from 100 views to 180 in the 7 days after\. The rest of the channel rose 5% over the same days\.$/);
  assert.equal(judge({ before: 100, after: 180, restBefore: 1000, restAfter: 1800, days: 7 }).state, 'no-change', 'the whole channel rose the same');
  assert.equal(judge({ before: 200, after: 120, restBefore: 1000, restAfter: 1000, days: 14 }).state, 'worse');
  const CH = 'UCresults0000000000000001';
  const ins = db.prepare("INSERT INTO bulk_batches (channel_id, ops_json, changes_json, status, results_json, undo_of, applied_at) VALUES (?, '[]', ?, 'applied', ?, ?, ?)");
  const batch = (ids, fields, at, undoOf = null) => ins.run(CH, JSON.stringify(ids.map(videoId => ({ videoId, fields }))), JSON.stringify(ids.map(videoId => ({ videoId, applied: fields }))), undoOf, at).lastInsertRowid;
  batch(['a', 'b'], ['title', 'tags'], '2026-11-20 10:00:00'); batch(['c'], ['tags'], '2026-11-20 11:00:00');
  const gone = batch(['z'], ['description'], '2026-11-25 09:00:00'); batch(['z'], ['description'], '2026-11-25 09:05:00', gone); // undone: not counted
  batch(['d'], ['title'], '2026-12-10 09:00:00');
  const days = fixDays(CH);
  assert.deepEqual(days.map(d => [d.day, d.videoIds.length, d.fields]), [['2026-12-10', 1, { title: 1 }], ['2026-11-20', 3, { title: 2, tags: 3 }]]);
  const asked = [];
  const query = async (_c, p) => { asked.push(p); const rows = []; for (let t = Date.parse(p.startDate); t <= Date.parse(p.endDate); t += 86400000) { const day = new Date(t).toISOString().slice(0, 10); rows.push({ day, views: p.filters ? (day > '2026-11-20' ? 20 : 10) : 110 }); } return { rows }; };
  const res = await fixResults(CH, { now: Date.parse('2026-12-14T12:00:00Z'), query });
  assert.equal(res[0].state, 'waiting'); assert.match(res[0].text, /December 20/);
  assert.equal(res[1].state, 'worked'); assert.equal(res[1].days, 14); assert.equal(res[1].before, 140); assert.equal(res[1].after, 280);
  assert.equal(asked[0].filters, 'video==a,b,c');
  db.prepare('DELETE FROM bulk_batches WHERE channel_id = ?').run(CH);
});

test('did the fix work: fix days are the creator\'s own calendar days', async () => {
  const { fixDays, zoneOf } = await import('../src/services/results.js');
  const { db } = await import('../src/db.js');
  const CH = 'UCresults0000000000000002';
  const ins = db.prepare("INSERT INTO bulk_batches (channel_id, ops_json, changes_json, status, results_json, applied_at) VALUES (?, '[]', ?, 'applied', ?, ?)");
  const batch = (id, at) => ins.run(CH, JSON.stringify([{ videoId: id, fields: ['title'] }]), JSON.stringify([{ videoId: id, applied: ['title'] }]), at);
  batch('late', '2026-12-16 06:30:00'); // 1:30 AM on December 16 in New York
  batch('evening', '2026-12-15 04:00:00'); // 11 PM on December 14 in New York
  assert.equal(zoneOf(), 'America/New_York', 'no zone stored: New York');
  assert.deepEqual(fixDays(CH).map(d => [d.day, d.videoIds]), [['2026-12-16', ['late']], ['2026-12-14', ['evening']]]);
  assert.deepEqual(fixDays(CH, { timeZone: 'Asia/Tokyo' }).map(d => d.day), ['2026-12-16', '2026-12-15']);
  db.prepare("INSERT INTO settings(key, value) VALUES ('timezone', 'Europe/London') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  assert.equal(zoneOf(), 'Europe/London', 'the account\'s own zone wins');
  db.prepare("UPDATE settings SET value = 'Not/AZone' WHERE key = 'timezone'").run();
  assert.equal(zoneOf(), 'America/New_York', 'an unknown zone falls back');
  db.prepare("DELETE FROM settings WHERE key = 'timezone'").run();
  db.prepare('DELETE FROM bulk_batches WHERE channel_id = ?').run(CH);
});
test('dates in the app read as the creator\'s own days, whatever zone the browser is in', async () => {
  globalThis.document ??= { querySelector: () => null };
  const { when, state } = await import('../src/cloud/pages/ui.js');
  const was = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    assert.equal(when('2026-12-16'), 'Dec 16, 2026', 'a calendar day is not moved back a day west of London');
    state.me = { timeZone: 'America/New_York' };
    assert.equal(when('2026-12-16T06:30:00.000Z'), 'Dec 16, 2026', '1:30 AM in New York is still the 16th');
    state.me = { timeZone: 'Asia/Tokyo' };
    assert.equal(when('2026-12-15T20:00:00.000Z'), 'Dec 16, 2026');
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; state.me = null; }
});

test('A/B test switches are told in the creator\'s own time, and idea labels are in sentence case', async () => {
  const a = await import('../src/cloud/pages/answers.js');
  const night = Date.parse('2026-12-18T07:40:00Z'); // 11:40 PM in Los Angeles, 2:40 AM in New York
  assert.equal(a.pacificSwitch('America/New_York', night), 'just after midnight Pacific time (3:00 AM your time)');
  assert.equal(a.pacificSwitch('Asia/Kolkata', night), 'just after midnight Pacific time (1:30 PM your time)');
  assert.equal(a.pacificSwitch('America/Los_Angeles', night), 'just after midnight Pacific time', 'no second time when the creator is on Pacific time');
  assert.equal(a.pacificSwitch('Not/AZone', night), 'just after midnight Pacific time');
  assert.equal(a.pacificSwitch('America/New_York', Date.parse('2026-07-01T12:00:00Z')), 'just after midnight Pacific time (3:00 AM your time)', 'summer time on both sides');
  assert.equal(a.sentenceCase('search term bringing you viewers'), 'Search term bringing you viewers');
  assert.equal(a.sentenceCase(''), '');
});

test('a run of daily views is read as a trend, a best day and a strongest weekday', async () => {
  const { readTrend } = await import('../src/cloud/pages/brief.js');
  const days = Array.from({ length: 56 }, (_, i) => { const t = Date.parse('2026-10-12T00:00:00Z') + i * 86400000; const dow = new Date(t).getUTCDay(); return { day: new Date(t).toISOString().slice(0, 10), views: (i < 28 ? 100 : 150) * (dow === 0 ? 2 : 1) }; });
  assert.equal(readTrend(days), 'The last four weeks averaged 171 views a day, up 50% on the four weeks before. Your best day was November 15, with 300 views. Sundays are your strongest day, 75% above an average day.');
  assert.equal(readTrend(days.slice(0, 10)), '', 'too short to read');
  assert.equal(readTrend(days.map(d => ({ ...d, views: 0 }))), 'No views were recorded in this period.');
});

test('every screen opens with one plain sentence that answers its question', async () => {
  const a = await import('../src/cloud/pages/answers.js');
  const fix = { problem: 'Descriptions are too thin', videosAffected: 24, of: 24 };
  assert.equal(a.answerReport({ report: { score: { score: 46, weakest: 'packaging' } }, fixes: [fix] }), 'The biggest thing holding your channel back: descriptions are too thin on all 24 videos. Fix that first.');
  assert.match(a.answerReport({ report: { score: { score: 46 } }, fixes: [{ ...fix, videosAffected: 3 }] }), /on 3 of 24 videos\./);
  assert.equal(a.answerReport({ report: { score: { score: 81, weakest: 'consistency' } }, fixes: [] }), 'Your titles, descriptions and tags are in order. The part to work on is how often you upload.');
  assert.match(a.answerReport({}), /not finished reading/);

  const run = { status: 'running', kind: 'title', videoTitle: 'Medicaid Pays This', showingNow: 'B', minViews: 100 };
  assert.equal(a.answerTests({ tests: [run], rules: { minDays: 2 } }), '"Medicaid Pays This" is being tested now: title B is showing today. There is no winner yet; each title needs 2 full days and 100 views first.');
  assert.match(a.answerTests({ tests: [{ ...run, status: 'done', winner: 'C' }] }), /found a winner: title C on "Medicaid Pays This"/);
  assert.match(a.answerTests({ tests: [{ ...run, status: 'ended' }] }), /no clear winner, so the original title is back/);
  assert.match(a.answerTests({ tests: [] }), /^No test has run yet/);
  assert.match(a.answerTests({ tests: [], paid: false }), /does not include A\/B tests/);
  assert.match(a.answerTests({ tests: [], videos: 0 }), /no videos to test yet/);

  assert.equal(a.answerShorts({ clips: [{ status: 'ready' }, { status: 'ready' }, { status: 'scheduled' }], videos: [{}] }), 'You have 2 Shorts ready to download and 1 scheduled.');
  assert.match(a.answerShorts({ clips: [{ status: 'rendering' }], videos: [{}] }), /cutting your Shorts now/);
  assert.match(a.answerShorts({ videos: [], clips: [] }), /none yet/);
  assert.match(a.answerShorts({ videos: [{}], video: { title: 'Power of Attorney' } }), /^No Shorts yet\. Upload the original file of "Power of Attorney"/);
  assert.match(a.answerShorts({ videos: [{}], upload: {}, video: { title: 'Power of Attorney' } }), /is uploaded\. Press Cut 3 Shorts/);

  assert.match(a.answerForecast({ alreadyEligible: true }), /already has the numbers/);
  assert.equal(a.answerForecast({ eligibleOn: '2027-03-03', fastestRoute: 'longForm' }), 'At its current pace, your channel reaches the numbers to earn from ads around March 3, 2027, through watch hours.');
  assert.equal(a.answerForecast({ subscribers: { met: false, reason: 'Subscribers are falling.' }, missing: [] }), 'At its current pace, your channel does not reach the numbers to earn from ads yet. Subscribers are falling.');

  assert.equal(a.answerKit({ numbers: { subscribers: 1240, averageViews: 2083 }, audience: { views: 52000, period: 'last 28 days' } }), 'Your page is ready for sponsors: 1,240 subscribers, about 2,083 views a video, and 52,000 views in the last 28 days.');
  assert.equal(a.answerKit({ numbers: { subscribers: 1, averageViews: 5 }, audience: null }), 'Your page is ready for sponsors: 1 subscriber, about 5 views a video.');

  assert.equal(a.answerLookup({ channel: { title: 'Ali Abdaal', subscribers: 5600000 }, uploadsPerWeek: 2, monthlyEarnings: { low: 12000, high: 48000 } }), 'Ali Abdaal has 5,600,000 subscribers, uploads about 2 videos a week, and probably earns $12,000 to $48,000 a month from ads (an estimate).');
  assert.match(a.answerLookup({ channel: { title: 'Slow', subscribers: 10 }, uploadsPerWeek: 0.8 }), /uploads about 3 videos a month\./);
  assert.equal(a.answerLookup({ channel: { title: 'Quiet', subscribers: 10 }, uploadsPerWeek: 0, monthlyEarnings: { low: null } }), 'Quiet has 10 subscribers and has not uploaded in the last 8 weeks.');
});

test('Do it for me and Recent changes open with what is waiting and what changed', async () => {
  const a = await import('../src/cloud/pages/answers.js');
  assert.equal(a.answerDo({ open: 3 }), '3 viewer questions on your recent videos have no reply yet.');
  assert.equal(a.answerDo({ open: 15, shown: 6 }), '15 viewer questions on your recent videos have no reply yet. The 6 newest are below.');
  assert.match(a.answerDo({ open: 1 }), /^1 viewer question on your recent videos has no reply yet\./);
  assert.match(a.answerDo({ open: 0 }), /^Every question on your recent videos has a reply\./);
  assert.match(a.answerChanges({ changes: [] }), /has not changed anything/);
  const changes = [{ kind: 'bulk', summary: 'Tags changed on 1 video' }, { kind: 'bulk', summary: 'Title changed', undoneAt: '2026-12-17T10:00:00Z' }, { kind: 'bulk_undo', summary: 'Put back' }];
  assert.equal(a.answerChanges({ changes }), 'TubeDesk has made 2 changes on your channel, and 1 was put back. The newest: tags changed on 1 video.');
  assert.equal(a.answerChanges({ changes: changes.slice(0, 1), results: [{ day: '2026-12-16', state: 'waiting', text: 'Too early.' }, { day: '2026-12-01', state: 'worked', text: 'It worked. The changed videos rose 80%.' }] }),
    'TubeDesk has made 1 change on your channel. The newest: tags changed on 1 video. Your fixes on December 1, 2026: it worked. The changed videos rose 80%.');
});

test('Competitor changes, Translate, Research and What to make next open with an answer from the data', async () => {
  const a = await import('../src/cloud/pages/answers.js');
  // What to make next: the channel's own winner first, then search terms, viewer questions, competitor breakouts
  const win = { type: 'your winner', text: '"Is a Trust Worth It?" — 5.1× your usual views' };
  const term = { type: 'search term bringing you viewers', text: '"medicaid for parents" — 5,000 views in 28 days' };
  const ask = { type: 'viewer question', text: '"Does Medicaid pay for assisted living?" — 4 questions about "medicaid", 36 likes' };
  const brk = { type: 'competitor breakout', text: '"Elder Law Basics" — Care Talk, 6.2× their usual views, 3 days old' };
  assert.equal(a.answerNext([term, win]), 'Your strongest lead is "Is a Trust Worth It?": it got 5.1 times your usual views. Another video on that subject is the place to start.');
  assert.equal(a.answerNext([ask, term]), 'People already find you by searching "medicaid for parents" (5,000 views in 28 days). A video that answers that search is the place to start.');
  assert.equal(a.answerNext([brk, ask]), 'Your viewers are asking: "Does Medicaid pay for assisted living?" (4 questions like it). That question is a ready subject for your next video.');
  assert.equal(a.answerNext([brk]), 'A channel you track just did well with "Elder Law Basics": 6.2 times Care Talk\'s usual views. Your own take on that subject is worth a look.');
  assert.match(a.answerNext([]), /^TubeDesk has nothing from your channel to point to yet\./);
  assert.match(a.answerNext([{ type: 'autocomplete suggestion', text: '"x"' }]), /nothing from your channel/, 'no claim from a signal it cannot read');
  // keyword research
  assert.equal(a.answerKeyword({ q: 'medicaid', band: 'high', autocomplete: ['medicaid', 'medicaid lookback', 'medicaid florida', 'medicaid nursing home'] }),
    'Lots of people search for "medicaid". Searches close to it: "medicaid lookback", "medicaid florida" and "medicaid nursing home".');
  assert.equal(a.answerKeyword({ q: 'zzq', band: null }), 'YouTube suggested nothing around "zzq". Try a shorter or more common phrase.');
  assert.equal(a.answerKeyword({ q: 'trust', band: 'low', questions: [{ keyword: 'what is a trust' }] }), 'Few people search for "trust" in exactly those words. People ask 1 question about it, listed below.');
  // competitor changes
  assert.match(a.answerCompetitorChanges({ competitorsTracked: 0, changes: [], days: 30 }), /not tracking any competitors yet/);
  assert.equal(a.answerCompetitorChanges({ competitorsTracked: 2, changes: [], days: 30 }), 'None of the 2 channels you track changed a title or thumbnail in the last 30 days.');
  const ch = (kind, title, d) => ({ kind, channel: { title: 'Care Talk' }, video: { title }, after: title, dailyViews: d });
  assert.equal(a.answerCompetitorChanges({ competitorsTracked: 1, days: 30, changes: [ch('title', 'New A', { status: 'waiting', before: 10, after: null })] }),
    'The channels you track changed 1 title in the last 30 days. It is too early to say whether any of them helped.');
  assert.equal(a.answerCompetitorChanges({ competitorsTracked: 3, days: 30, changes: [
    ch('title', 'New A', { status: 'measured', before: 100, after: 120, changePct: 20 }),
    ch('thumbnail', 'Video B', { status: 'measured', before: 400, after: 120, changePct: -70 }),
    ch('title', 'New C', { status: 'waiting', before: 5, after: null, changePct: null })] }),
  'The channels you track changed 2 titles and 1 thumbnail in the last 30 days. The biggest move: a new thumbnail on "Video B" (Care Talk), where daily views went down from 400 to 120.');
  // translate
  const vids = [{ id: 'n', title: 'Newest', view_count: 40 }, { id: 't', title: 'Top one', view_count: 12000 }, { id: 'o', title: 'Old', view_count: 900 }];
  assert.equal(a.mostWatched(vids).id, 't');
  assert.equal(a.answerTranslate({ videos: vids }), 'Start with "Top one": with 12,000 views, it is the most watched of your 3 recent videos. It is picked below.');
  assert.equal(a.answerTranslate({ videos: [{ id: 'n', title: 'Newest', view_count: 0 }] }), 'Start with your newest video, "Newest". Type its title in another language below and preview it.');
  assert.match(a.answerTranslate({ videos: [] }), /no videos to translate yet/);
  // research across YouTube
  assert.match(a.answerResearch({ out: { on: false, ready: false, message: 'Research across YouTube is being switched on soon.' } }), /switched on soon/);
  const out = { on: true, ready: true, results: [{ title: 'Small', channel: 'X', score: { value: 4, label: '4x this channel\'s usual views' } }, { title: 'Big one', channel: 'Care Talk', score: { value: 12, label: '12x this channel\'s usual views' } }] };
  assert.equal(a.answerResearch({ q: 'medicaid', out }), 'The biggest standout about "medicaid": "Big one" by Care Talk, with 12x this channel\'s usual views (a TubeDesk calculation). 2 standout videos are listed below.');
  assert.equal(a.answerResearch({ q: 'zzq', out: { on: true, ready: true, results: [] } }), 'No video about "zzq" stands out from its channel\'s usual views in the index yet. Try a broader word.');
});

test('the first step names the same metadata problem the Channel report lists first', async () => {
  const { readChannel } = await import('../src/cloud/pages/brief.js');
  const now = Date.parse('2026-12-14T00:00:00Z');
  const videos = Array.from({ length: 4 }, (_, i) => ({ id: 'v' + i, title: 'Video ' + i, is_short: false, view_count: 50, published_at: new Date(now - (i + 2) * 86400000).toISOString() }));
  // a tie: the report keeps the summary's order, so descriptions come first
  const tie = readChannel({ now, videos, health: { total: 4, summary: { 'thin description': 4, 'few tags': 4 }, issues: [] } });
  assert.match(tie.first.title, /^Write real descriptions for 4 videos$/);
  // more videos lack tags: tags come first, as in the report
  const tags = readChannel({ now, videos, health: { total: 4, summary: { 'thin description': 2, 'few tags': 4 }, issues: [] } });
  assert.match(tags.first.title, /^Add tags to 4 videos$/);
});

test('the home read uses the server ranking of the best video when it is given one', async () => {
  const { readChannel } = await import('../src/cloud/pages/brief.js');
  const now = Date.parse('2026-12-14T00:00:00Z');
  const videos = Array.from({ length: 8 }, (_, i) => ({ id: 'v' + i, title: 'Video ' + i, is_short: true, view_count: i === 0 ? 900 : 50, published_at: new Date(now - (i + 2) * 86400000).toISOString() }));
  const given = readChannel({ now, videos, best: { title: 'Ajna Is Not the Pineal Gland', x: 14, views: 357, short: true } });
  assert.match(given.lines.find(l => l.topic === 'What worked').text, /^"Ajna Is Not the Pineal Gland" has 357 views, 14 times your usual Short/);
  assert.equal(readChannel({ now, videos, best: null }).lines.find(l => l.topic === 'What worked'), undefined, 'the server named none, so none is claimed');
  assert.match(readChannel({ now, videos }).lines.find(l => l.topic === 'What worked').text, /"Video 0"/, 'no server ranking: ranked against the channel median');
});

test('the week is read in a sentence', async () => {
  const { readWeek } = await import('../src/cloud/pages/brief.js');
  assert.equal(readWeek({ growth: { available: true, subscribers: 12, views: 3400, days: 7 }, uploadsThisWeek: 1, changes: [{}, {}] }), 'You gained 12 subscribers and added 3,400 views over the last 7 days. You uploaded 1 video and TubeDesk made 2 changes for you.');
  assert.equal(readWeek({ growth: { available: true, subscribers: 0, views: 0, days: 7 }, uploadsThisWeek: 0, changes: [] }), 'Subscribers and views did not move over the last 7 days. You did not upload. A week with no upload rarely grows a channel this size.');
  assert.equal(readWeek({ growth: { available: false }, uploadsThisWeek: 0, changes: [] }), 'You did not upload this week. Subscriber and view changes show here once TubeDesk has two days of readings.');
});

test('chart axes never repeat a label, even for tiny values', async () => {
  globalThis.document ??= { querySelector: () => null }; // the chart module reads the page on import; its maths does not need one
  const { ticks, tickLabels, short } = await import('../src/cloud/pages/screens/charts.js');
  for (const max of [0.004, 0.03, 0.12, 0.2, 0.45, 0.9, 1.2, 3, 9, 47, 1234, 98765]) {
    const labels = tickLabels(ticks(max));
    assert.equal(new Set(labels).size, labels.length, `ticks for ${max}: ${labels.join(', ')}`);
  }
  assert.deepEqual(tickLabels(ticks(0.2)), ['0', '0.05', '0.1', '0.15', '0.2']);
  assert.equal(short(0.03), '0.03', 'a small value is not rounded away to 0');
  assert.equal(short(1500), '1.5K');
  assert.deepEqual(tickLabels([0, 50, 100], v => `${v}%`), ['0%', '50%', '100%'], 'a chart\'s own format is kept when it reads clearly');
});
test('counts that come in whole numbers get whole-number axis steps', async () => {
  globalThis.document ??= { querySelector: () => null };
  const { wholeTicks } = await import('../src/cloud/pages/screens/charts.js');
  assert.deepEqual(wholeTicks(1), [0, 1]);
  assert.deepEqual(wholeTicks(2), [0, 1, 2]);
  assert.deepEqual(wholeTicks(9), [0, 5, 10]);
  assert.deepEqual(wholeTicks(0), [0, 1]);
});
