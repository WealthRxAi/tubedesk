// Hosted features: title and thumbnail A/B tests (job driven by a fake clock), chapters from a transcript,
// translated titles through the bulk editor, the growth charts' data, and the connector tools for them.
// The real hosted server runs as a child; the hourly job is run here, in this process, on the same account data,
// so the test can hand it a clock.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { boot } from './hosted-harness.mjs';
import { calls, TITLE_OVERRIDES, LOCALIZATIONS, NO_LANGUAGE, ANALYTICS } from './mock-youtube.js';

const KEY = crypto.randomBytes(32).toString('hex');
let s, CH, VIDS, ACCOUNT, JOBS, ab, dbm, G;
const setPlan = plan => { const c = new Database(path.join(s.dataDir, 'control.sqlite')); c.prepare('UPDATE accounts SET plan = ?').run(plan); c.close(); };
const post = (p, body) => s.call(p, { method: 'POST', body });
const inAccount = fn => dbm.runAs(ACCOUNT, fn);
const puts = id => calls.filter(c => c.method === 'PUT' && c.path.endsWith('/videos') && c.body?.id === id);
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const earlyOn = day => Date.parse(day + 'T08:30:00Z'); // half past midnight Pacific in winter, half past one in summer
const liveTitle = (id, original) => TITLE_OVERRIDES[id] || original;

before(async () => {
  s = await boot(7200 + Math.floor(Math.random() * 1600), { TUBEDESK_SECRET_KEY: KEY, TUBEDESK_QUOTA_FREE: '100000', TUBEDESK_QUOTA_CREATOR: '100000', TUBEDESK_PLATFORM_QUOTA: '1000000' });
  for (let i = 0; i < 80; i++) { const me = await s.call('/api/me'); CH = me.channels?.[0]?.id; const v = CH && await s.call(`/api/channels/${CH}/videos?format=long&limit=12`); VIDS = v?.videos || []; if (VIDS.length >= 6) break; await new Promise(r => setTimeout(r, 250)); }
  ACCOUNT = fs.readdirSync(path.join(s.dataDir, 'accounts'))[0];
  // the same settings the server child got, so the job can run here against the same data and the same mock YouTube
  G = new URL((await fetch(s.base + '/auth/google', { redirect: 'manual' })).headers.get('location')).origin;
  Object.assign(process.env, { TUBEDESK_CLOUD: '1', TUBEDESK_CONNECTOR_YOUTUBE: '1', TUBEDESK_DATA_DIR: s.dataDir, TUBEDESK_SECRET_KEY: KEY, TUBEDESK_PUBLIC_URL: s.base, TUBEDESK_GOOGLE_CLIENT_ID: 'c', TUBEDESK_GOOGLE_CLIENT_SECRET: 's', TUBEDESK_YT_API_KEY: 'k',
    GOOGLE_TOKEN_URL: `${G}/token`, YT_API_BASE: `${G}/youtube/v3`, YT_ANALYTICS_BASE: `${G}/v2/reports`, YT_UPLOAD_BASE: `${G}/upload`, TUBEDESK_RETRY_BASE_MS: '5', TUBEDESK_ACCOUNT_QUOTA: '100000' });
  dbm = await import('../src/db.js');
  ({ JOBS } = await import('../src/cloud/scheduler.js'));
  ab = await import('../src/services/abtests.js');
});
after(() => s?.stop());

test('starting a test needs the Creator plan, shows the plan first and checks the titles', async () => {
  assert.ok(VIDS.length >= 6, 'the test channel has long videos');
  const v = VIDS[0];
  let r = await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['B title'], confirm: true });
  assert.match(r.error, /Running A\/B tests needs the Creator plan/);
  assert.match((await post(`/api/videos/${v.id}/chapters/suggest`, {})).error, /Creator plan/);
  setPlan('creator');
  r = await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['Title B', 'Title C'] });
  assert.equal(r.preview, true);
  assert.deepEqual(r.variants.map(x => x.label), ['A', 'B', 'C']); assert.equal(r.variants[0].title, v.title);
  assert.equal(r.schedule.length, 6, '2 full days for each of 3 titles');
  assert.equal(r.minViews, 100); assert.match(r.rules, /2 full days/); assert.match(r.decidedBy, /views per day/);
  assert.deepEqual((await s.call(`/api/tests?channelId=${CH}`)).tests, [], 'a preview starts nothing');
  assert.equal(puts(v.id).length, 0);
  assert.match((await post('/api/tests', { channelId: CH, videoId: v.id, titles: [v.title], confirm: true })).error, /must be different/);
  assert.match((await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['a', 'b', 'c'], confirm: true })).error, /one or two new titles/);
  assert.match((await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['x'.repeat(101)], confirm: true })).error, /101 characters/);
  assert.match((await post('/api/tests', { channelId: CH, videoId: 'nope', titles: ['B'], confirm: true })).error, /your own videos/);
  assert.match((await post('/api/tests', { channelId: 'UCcomp000000000000000002', videoId: v.id, titles: ['B'], confirm: true })).error, /own channels/);
});

test('a full run rotates one title a day, reads each day from Analytics and keeps the winner; undo restores the original', async () => {
  const v = VIDS[0], B = 'The Medicaid Rule Nobody Explains', C = 'Medicaid: What It Pays For';
  const started = await post('/api/tests', { channelId: CH, videoId: v.id, titles: [B, C], minViews: 150, confirm: true });
  assert.equal(started.status, 'running'); assert.equal(started.showingNow, 'A');
  assert.match(started.startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, 'the start moment, so the app can show it as the creator\'s own day');
  assert.match((await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['Another'], confirm: true })).error, /already has a test running/);
  const day0 = started.startedDay, titleOn = { [day0]: v.title };
  ANALYTICS.videoDay = (id, day) => (id !== v.id ? 0 : titleOn[day] === B ? 300 : titleOn[day] === C ? 150 : 100);
  let t, d = 0;
  while (++d <= 12) {
    const day = addDays(day0, d), before = puts(v.id).length;
    await JOBS.abtests({ now: earlyOn(day) });
    const again = await JOBS.abtests({ now: earlyOn(day) + 3600_000 }); // the hourly job is safe to repeat
    assert.equal(again.failed, 0, again.errors.join());
    assert.ok(puts(v.id).length - before <= 1, `at most one switch on ${day}`);
    titleOn[day] = liveTitle(v.id, v.title);
    t = (await s.call(`/api/tests?channelId=${CH}`)).tests.find(x => x.id === started.id);
    if (t.status !== 'running') break;
  }
  assert.equal(t.status, 'done', JSON.stringify(t).slice(0, 400));
  assert.equal(d, 8, 'six days of rotation, then YouTube needs two more days to finish counting the last one');
  assert.equal(t.winner, 'B'); assert.equal(t.decidedBy, 'views per day'); assert.match(t.note, /B won with 300 views a day against 150 views a day for C/);
  assert.deepEqual(t.days.slice(0, 6).map(x => x.variant), ['A', 'B', 'C', 'A', 'B', 'C']);
  const byLabel = Object.fromEntries(t.variants.map(x => [x.label, x]));
  assert.equal(byLabel.A.viewsPerDay, 100); assert.equal(byLabel.B.viewsPerDay, 300); assert.equal(byLabel.C.viewsPerDay, 150);
  assert.ok(t.variants.every(x => x.days >= 2 && x.views >= 150));
  assert.equal(liveTitle(v.id, v.title), B, 'the winner is the title on YouTube');
  const hist = (await s.call(`/api/videos/${v.id}`)).metadataHistory.filter(h => h.field === 'title');
  assert.equal(hist.length, puts(v.id).length, 'every title change is in the video\'s history');
  assert.ok(hist.some(h => h.old_value === v.title && h.new_value === B));
  // a day later nothing more happens: the winner stays
  const n = puts(v.id).length;
  await JOBS.abtests({ now: earlyOn(addDays(day0, 9)) });
  assert.equal(puts(v.id).length, n);
  // undo a finished test
  const undone = await post(`/api/tests/${started.id}/stop`, {});
  assert.equal(undone.status, 'stopped'); assert.equal(undone.showingNow, 'A');
  assert.equal(liveTitle(v.id, v.title), v.title);
  assert.match((await post(`/api/tests/${started.id}/stop`, {})).error, /already ended/);
});

test('Stop restores the original at any time, on any plan; a title edited outside TubeDesk is left alone', async () => {
  const v = VIDS[1], w = VIDS[2];
  ANALYTICS.videoDay = () => 50;
  const a = await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['Stop Me B'], confirm: true });
  const b = await post('/api/tests', { channelId: CH, videoId: w.id, titles: ['Drift B'], confirm: true });
  await JOBS.abtests({ now: earlyOn(addDays(a.startedDay, 1)) });
  assert.equal(liveTitle(v.id, v.title), 'Stop Me B'); assert.equal(liveTitle(w.id, w.title), 'Drift B');
  setPlan('free'); // a customer who downgrades can still put things back
  const stopped = await post(`/api/tests/${a.id}/stop`, {});
  setPlan('creator');
  assert.equal(stopped.status, 'stopped'); assert.match(stopped.note, /original title is back/);
  assert.equal(liveTitle(v.id, v.title), v.title);
  const hist = (await s.call(`/api/videos/${v.id}`)).metadataHistory.filter(h => h.field === 'title');
  assert.deepEqual(hist.map(h => h.new_value).sort(), ['Stop Me B', v.title].sort());
  // the owner renames the other video in YouTube Studio: the test stops and does not overwrite it
  TITLE_OVERRIDES[w.id] = 'Renamed in Studio';
  const n = puts(w.id).length;
  await JOBS.abtests({ now: earlyOn(addDays(a.startedDay, 2)) });
  const t = (await s.call(`/api/tests/${b.id}`));
  assert.equal(t.status, 'stopped'); assert.match(t.note, /changed outside TubeDesk/);
  assert.equal(puts(w.id).length, n); assert.equal(TITLE_OVERRIDES[w.id], 'Renamed in Studio');
});

test('when today\'s YouTube allowance is used up the day is skipped and the test says so; an ended plan puts originals back', async () => {
  const v = VIDS[3];
  ANALYTICS.videoDay = () => 5;
  const a = await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['Quota B'], confirm: true });
  const { quotaDay } = await import('../src/youtube/client.js');
  await inAccount(() => dbm.db.prepare("INSERT INTO api_log (day, api, endpoint, units, cached, ms, ok) VALUES (?, 'data', 'test.fill', 100000, 0, 0, 1)").run(quotaDay()));
  let r = await JOBS.abtests({ now: earlyOn(addDays(a.startedDay, 1)) });
  await inAccount(() => dbm.db.prepare("DELETE FROM api_log WHERE endpoint = 'test.fill'").run());
  assert.equal(r.failed, 0);
  let t = await s.call(`/api/tests/${a.id}`);
  assert.equal(t.status, 'running'); assert.equal(t.showingNow, 'A'); assert.equal(puts(v.id).length, 0);
  assert.match(t.skippedToday, /No switch on .*allowance was used up/);
  assert.deepEqual(t.days.map(x => x.variant), ['A', 'A'], 'the title that stayed up keeps the day');
  r = await JOBS.abtests({ now: earlyOn(addDays(a.startedDay, 2)) });
  assert.equal(liveTitle(v.id, v.title), 'Quota B');
  // a switch made late in the day leaves a mixed day that is not counted
  await JOBS.abtests({ now: earlyOn(addDays(a.startedDay, 3)) + 10 * 3600_000 });
  t = await s.call(`/api/tests/${a.id}`);
  assert.equal(t.days.at(-1).counted, false);
  // the plan ends: the job puts the original back
  setPlan('free');
  await JOBS.abtests({ now: earlyOn(addDays(a.startedDay, 4)) });
  setPlan('creator');
  t = await s.call(`/api/tests/${a.id}`);
  assert.equal(t.status, 'stopped'); assert.match(t.note, /plan no longer includes/);
  assert.equal(liveTitle(v.id, v.title), v.title);
  // no clear winner by the last day: the original goes back
  const b = await post('/api/tests', { channelId: CH, videoId: v.id, titles: ['Quota C'], confirm: true });
  await JOBS.abtests({ now: earlyOn(addDays(b.startedDay, 1)) });
  await JOBS.abtests({ now: earlyOn(addDays(b.startedDay, ab.RULES.maxDays)) });
  t = await s.call(`/api/tests/${b.id}`);
  assert.equal(t.status, 'ended'); assert.match(t.note, /No clear winner after 21 days/); assert.equal(liveTitle(v.id, v.title), v.title);
});

test('click-through decides when YouTube\'s reach report covers every counted day', async () => {
  await inAccount(() => {
    const test = { id: 999, kind: 'title', min_views: 10, variants_json: JSON.stringify([{ label: 'A', title: 'a' }, { label: 'B', title: 'b' }]) };
    const day = (d, variant, views, impressions, ctr) => ({ day: d, variant, counted: 1, views, impressions, ctr });
    const withCtr = ab.standings(test, [day('1', 0, 500, 10000, 5), day('2', 1, 400, 5000, 8), day('3', 0, 500, 10000, 5), day('4', 1, 400, 5000, 8)]);
    assert.equal(withCtr.metric, 'click-through rate');
    assert.ok(withCtr.per[1].score > withCtr.per[0].score, 'B gets fewer views from fewer impressions but more of them click');
    assert.equal(withCtr.per[1].clickThrough, 8);
    assert.equal(ab.standings(test, [day('1', 0, 500, 10000, 5), day('2', 1, 400, null, null)]).metric, 'views per day');
  });
});

test('thumbnail tests use only images TubeDesk made, keep a copy of the current one and put it back on Stop', async () => {
  const v = VIDS[4];
  const setId = 'set' + crypto.randomBytes(4).toString('hex');
  await inAccount(() => {
    const dir = path.join(dbm.dataDir(), 'thumbs', 'maker'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${setId}-0.jpg`); fs.writeFileSync(file, Buffer.from('made-by-tubedesk'));
    dbm.db.prepare('INSERT INTO thumbnail_sets (id, title, source, candidates_json) VALUES (?, ?, ?, ?)').run(setId, v.title, 'frames', JSON.stringify([{ file, headline: 'THE RULE' }, { file: '/etc/hosts', headline: 'outside' }]));
  });
  assert.match((await post('/api/tests', { channelId: CH, videoId: v.id, thumbnails: [{ file: '/etc/passwd' }], confirm: true })).error, /names a file on the server/);
  assert.match((await post('/api/tests', { channelId: CH, videoId: v.id, thumbnails: [{ setId, n: 1 }], confirm: true })).error, /thumbnails TubeDesk made/);
  assert.match((await post('/api/tests', { channelId: CH, videoId: v.id, thumbnails: [{ setId: 'nope', n: 0 }], confirm: true })).error, /thumbnails TubeDesk made/);
  const t = await post('/api/tests', { channelId: CH, videoId: v.id, thumbnails: [{ setId, n: 0 }], confirm: true });
  assert.equal(t.kind, 'thumbnail'); assert.equal(t.variants.length, 2);
  assert.ok(!JSON.stringify(t).includes(s.dataDir), 'no server path in the answer');
  const img = await fetch(s.base + t.variants[1].thumbnail, { headers: { cookie: s.cookie } });
  assert.equal(img.status, 200); assert.equal(await img.text(), 'made-by-tubedesk');
  assert.equal((await fetch(s.base + `/api/tests/${t.id}/thumb/7`, { headers: { cookie: s.cookie } })).status, 404);
  const sets = () => calls.filter(c => c.path.endsWith('/upload/thumbnails/set') && c.q.videoId === v.id).length;
  await JOBS.abtests({ now: earlyOn(addDays(t.startedDay, 1)) });
  assert.equal(sets(), 1);
  assert.equal((await s.call(`/api/tests/${t.id}`)).showingNow, 'B');
  // (the server child has no mock upload address, so Stop for a thumbnail runs here on the same data)
  const stopped = await inAccount(() => ab.stop(t.id));
  assert.equal(stopped.status, 'stopped'); assert.equal(sets(), 2);
  const hist = (await s.call(`/api/videos/${v.id}`)).metadataHistory.filter(h => h.field === 'thumbnail');
  assert.equal(hist.length, 2);
});

test('chapters are suggested from the stored transcript and follow YouTube\'s rules', async () => {
  const { suggestChapters } = await import('../src/services/chapters.js');
  const topics = [['medicaid', 'nursing', 'coverage', 'rules', 'income'], ['trust', 'estate', 'lawyer', 'house', 'deed'], ['veterans', 'benefit', 'pension', 'attendance', 'spouse'], ['insurance', 'premium', 'policy', 'claim', 'payout']];
  const words = []; let at = 0;
  for (const tp of topics) {
    for (let i = 0; i < 14; i++) { for (const w of ['So', 'the', tp[i % 5], tp[(i + 1) % 5], 'matters', 'for', tp[(i + 2) % 5] + '.']) { words.push({ text: w, start: +at.toFixed(2), end: +(at + 0.3).toFixed(2) }); at += 0.35; } at += 0.3; }
    at += 2.5; // a pause before the next subject
  }
  const plain = suggestChapters({ words, duration: at });
  assert.ok(plain.chapters.length >= 3 && plain.chapters[0].time === '0:00', JSON.stringify(plain));
  const out = suggestChapters({ words, duration: at }, { target: 4 });
  assert.equal(out.chapters.length, 4, JSON.stringify(out));
  assert.equal(out.chapters[0].time, '0:00');
  for (let i = 1; i < out.chapters.length; i++) assert.ok(out.chapters[i].seconds - out.chapters[i - 1].seconds >= 10);
  const starts = [0, 1, 2, 3].map(k => words[k * 14 * 7].start);
  for (const st of starts.slice(1)) assert.ok(out.chapters.some(c => Math.abs(c.seconds - st) <= 1), `a chapter starts where the subject changes (${st.toFixed(0)}s): ${out.text}`);
  assert.match(out.chapters[1].title, /^The (trust|veterans|insurance)/, 'named with the first words, minus the filler');
  assert.ok(out.chapters.every(c => c.title.split(' ').length <= 6 && !/[<>]/.test(c.title)));
  assert.deepEqual(suggestChapters({ words: words.slice(0, 40), duration: 20 }).chapters, []);
  assert.match(suggestChapters({ words: [] }).reason, /no words/);

  // the route: nothing without a transcript, chapters once one is stored
  const v = VIDS[5];
  const none = await fetch(`${s.base}/api/videos/${v.id}/chapters/suggest`, { method: 'POST', headers: { cookie: s.cookie, origin: s.base, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(none.status, 404); const nb = await none.json(); assert.equal(nb.needsUpload, true); assert.match(nb.error, /Upload the video file on the Shorts screen first/);
  assert.equal((await fetch(`${s.base}/api/videos/${v.id}/chapters/suggest`, { method: 'POST', headers: { origin: s.base } })).status, 401);
  await inAccount(() => dbm.db.prepare("INSERT INTO transcripts (video_id, source, file, words_json, text, duration) VALUES (?, 'whisper', NULL, ?, ?, ?)").run(v.id, JSON.stringify(words), words.map(w => w.text).join(' '), at));
  const got = await post(`/api/videos/${v.id}/chapters/suggest`, {});
  assert.equal(got.text, plain.text); assert.match(got.note, /first words spoken/); assert.equal(got.from, 'the video file you uploaded');
  assert.equal((await post('/api/packaging/chapters/validate', { text: got.text })).valid, true);
});

test('translated titles go through the bulk editor: preview, apply, drift check and undo', async () => {
  const v = VIDS[6] || VIDS[5];
  const op = { field: 'localizations', action: 'set', lang: 'es', title: 'Lo que Medicaid paga', description: 'Una guía breve.' };
  assert.match((await post('/api/bulk/preview', { channelId: CH, videoIds: [v.id], ops: [{ ...op, lang: 'not a language' }] })).error, /language code/);
  assert.match((await post('/api/bulk/preview', { channelId: CH, videoIds: [v.id], ops: [{ ...op, title: ' ' }] })).error, /needs a title/);
  assert.match((await post('/api/bulk/preview', { channelId: CH, videoIds: [v.id], ops: [{ ...op, lang: 'en' }] })).items[0].problems.join(), /video's own language/);
  const p = await post('/api/bulk/preview', { channelId: CH, videoIds: [v.id], ops: [op] });
  assert.equal(p.changes, 1); assert.deepEqual(p.items[0].fields, ['localizations']);
  assert.deepEqual(p.items[0].before, { localizations: { es: null } });
  assert.deepEqual(p.items[0].after, { localizations: { es: { title: op.title, description: op.description } } });
  assert.equal(LOCALIZATIONS[v.id], undefined, 'a preview changes nothing');
  LOCALIZATIONS[v.id] = { fr: { title: 'Ce que Medicaid paie', description: '' } }; // a translation added in Studio after the preview, in another language
  const applied = await post(`/api/bulk/${p.batchId}/apply`, {});
  assert.equal(applied.applied, 1, JSON.stringify(applied));
  const put = puts(v.id).at(-1);
  assert.equal(put.q.part, 'localizations', 'the title, description and tags are not resent');
  assert.deepEqual(LOCALIZATIONS[v.id], { fr: { title: 'Ce que Medicaid paie', description: '' }, es: { title: op.title, description: op.description } }, 'other languages are kept');
  const hist = (await s.call(`/api/videos/${v.id}`)).metadataHistory.filter(h => h.field === 'localizations');
  assert.equal(hist.length, 1); assert.match(hist[0].new_value, /Lo que Medicaid paga/);
  // edited on YouTube since: undo does not overwrite it
  LOCALIZATIONS[v.id].es = { title: 'Editado en Studio', description: '' };
  const blocked = await post(`/api/bulk/${p.batchId}/undo`, {});
  assert.equal(blocked.applied, 0); assert.match(blocked.results[0].skipped, /changed on YouTube since the preview \(localizations\)/);
  LOCALIZATIONS[v.id].es = { title: op.title, description: op.description };
  // replacing a translation shows the old one as "before"; undo puts the old one back
  const p2 = await post('/api/bulk/preview', { channelId: CH, videoIds: [v.id], ops: [{ ...op, title: 'Qué paga Medicaid' }] });
  assert.equal(p2.items[0].before.localizations.es.title, op.title);
  await post(`/api/bulk/${p2.batchId}/apply`, {});
  assert.equal(LOCALIZATIONS[v.id].es.title, 'Qué paga Medicaid');
  const undone = await post(`/api/bulk/${p2.batchId}/undo`, {});
  assert.equal(undone.applied, 1); assert.equal(LOCALIZATIONS[v.id].es.title, op.title);
  // remove takes a translation off
  const p3 = await post('/api/bulk/preview', { channelId: CH, videoIds: [v.id], ops: [{ field: 'localizations', action: 'remove', lang: 'es' }] });
  await post(`/api/bulk/${p3.batchId}/apply`, {});
  assert.deepEqual(Object.keys(LOCALIZATIONS[v.id]), ['fr']);

  // a video with no language set: the preview says a language will be set, and apply sets it with the translation
  const w = VIDS[7] || VIDS[4];
  NO_LANGUAGE.add(w.id);
  const q = await post('/api/bulk/preview', { channelId: CH, videoIds: [w.id], ops: [{ ...op, defaultLanguage: 'en' }] });
  assert.equal(q.items[0].setDefaultLanguage, 'en'); assert.match(q.items[0].notes[0], /no language set/);
  const r = await post(`/api/bulk/${q.batchId}/apply`, {});
  assert.equal(r.applied, 1, JSON.stringify(r));
  const put2 = puts(w.id).at(-1);
  assert.equal(put2.q.part, 'snippet,localizations'); assert.equal(put2.body.snippet.defaultLanguage, 'en'); assert.equal(put2.body.snippet.title, liveTitle(w.id, w.title));
  assert.ok(!NO_LANGUAGE.has(w.id)); assert.equal(LOCALIZATIONS[w.id].es.title, op.title);
  // free accounts can preview but not apply
  setPlan('free');
  const f = await post('/api/bulk/preview', { channelId: CH, videoIds: [w.id], ops: [{ ...op, lang: 'de', title: 'Was Medicaid zahlt' }] });
  assert.match((await post(`/api/bulk/${f.batchId}/apply`, {})).error, /Creator plan/);
  setPlan('creator');
});

test('the chart screen has its data: 90 days of views, watch time and subscribers, traffic sources, top videos and retention', async () => {
  const o = await s.call(`/api/analytics/${CH}/overview?days=90`);
  assert.equal(o.daily.length, 90);
  for (const k of ['day', 'views', 'estimatedMinutesWatched', 'subscribersGained', 'subscribersLost']) assert.ok(k in o.daily[0], k);
  const tr = await s.call(`/api/analytics/${CH}/traffic?days=90`);
  assert.ok(tr.types.length >= 3 && tr.types.every(t => t.insightTrafficSourceType && t.views >= 0));
  const top = await s.call(`/api/analytics/${CH}/top?days=90`);
  assert.ok(top.length >= 3 && top[0].video);
  const ret = await s.call(`/api/analytics/${CH}/retention/${top[0].video}`);
  assert.ok(ret.curve.length > 10 && 'audienceWatchRatio' in ret.curve[0]);
});

test('the new screens are served, linked from the menu and the growth screen, and contain no HTML injection', async () => {
  for (const name of ['tests', 'translate', 'charts']) {
    const r = await fetch(`${s.base}/screens/${name}.js`);
    assert.equal(r.status, 200, name); assert.match(r.headers.get('content-type'), /javascript/);
    const src = await r.text();
    assert.match(src, /export default async function/);
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(src), `${name} sets text, never HTML`);
    assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg|studio\.youtube\.com|support\.google\.com)/.test(src), `${name} loads nothing from other sites`);
    assert.ok(!src.includes('—'), `${name} has no em dashes`);
  }
  const html = await (await fetch(s.base + '/', { headers: { cookie: s.cookie } })).text();
  for (const href of ['#/tests', '#/translate', '#/charts']) assert.ok(html.includes(`href="${href}"`), href);
  const app = await (await fetch(s.base + '/app.js')).text();
  assert.match(app, /#\/charts/); assert.match(app, /Suggest chapters/); assert.match(app, /chapters\/suggest/);
  const charts = await (await fetch(s.base + '/screens/charts.js')).text();
  assert.match(charts, /role: 'img'/); assert.match(charts, /aria-label/); assert.match(charts, /Source: \$\{source\}/); assert.match(charts, /source: 'YouTube Analytics'/); assert.match(charts, /source: 'YouTube public data'/); assert.match(charts, /Show the numbers/);
});

// ---------- the connector (MCP) ----------
test('AI apps can start, list and stop a title test and prepare a translation, each change only after a yes', async () => {
  const REDIRECT = 'https://chat.example.com/callback';
  const j = async (p, { form, json, token, cookie } = {}) => {
    const res = await fetch(s.base + p, { method: 'POST', redirect: 'manual', headers: { ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie: s.cookie, origin: s.base } : {}) }, body: form ? new URLSearchParams(form).toString() : JSON.stringify(json ?? {}) });
    const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, location: res.headers.get('location') };
  };
  const client = (await j('/oauth/register', { json: { client_name: 'Chat Example', redirect_uris: [REDIRECT] } })).data.client_id;
  const verifier = crypto.randomBytes(32).toString('base64url'), challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const page = await (await fetch(s.base + '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'x' }), { headers: { cookie: s.cookie } })).text();
  const request = /name="request" value="([^"]+)"/.exec(page)[1];
  const done = await j('/oauth/authorize', { form: { request, decision: 'allow' }, cookie: true });
  const code = new URL(done.location).searchParams.get('code');
  const token = (await j('/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: client, redirect_uri: REDIRECT, code_verifier: verifier } })).data.access_token;
  assert.ok(token);
  let id = 0;
  const tool = async (name, args = {}) => { const r = await j('/mcp', { token, json: { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } } }); const text = r.data.result.content[0].text; let data; try { data = JSON.parse(text); } catch { data = text; } return { isError: !!r.data.result.isError, data, text }; };
  const listed = (await j('/mcp', { token, json: { jsonrpc: '2.0', id: ++id, method: 'tools/list' } })).data.result.tools;
  const byName = Object.fromEntries(listed.map(t => [t.name, t]));
  for (const n of ['start_title_test', 'list_title_tests', 'stop_title_test', 'preview_translations']) assert.ok(byName[n], n);
  assert.equal(byName.list_title_tests.annotations.readOnlyHint, true); assert.equal(byName.start_title_test.annotations.readOnlyHint, false);

  const start = await tool('start');
  assert.match(start.data.howToUse, /video_transcript/); assert.match(start.data.howToUse, /preview_bulk_edit then apply_bulk_edit/);

  const v = VIDS[1];
  const plan = await tool('start_title_test', { videoId: v.id, titles: ['From The AI App'] });
  assert.equal(plan.isError, false, plan.text); assert.equal(plan.data.preview, true); assert.equal(plan.data.schedule.length, 4);
  assert.equal((await tool('list_title_tests')).data.tests.filter(t => t.status === 'running').length, 0, 'without confirm nothing starts');
  const started = await tool('start_title_test', { videoId: v.id, titles: ['From The AI App'], confirm: true });
  assert.equal(started.data.status, 'running');
  const running = (await tool('list_title_tests')).data.tests.filter(t => t.status === 'running');
  assert.equal(running.length, 1); assert.equal(running[0].videoId, v.id); assert.equal(running[0].variants[1].title, 'From The AI App');
  await JOBS.abtests({ now: earlyOn(addDays(started.data.startedDay, 1)) });
  assert.equal(liveTitle(v.id, v.title), 'From The AI App');
  const stopped = await tool('stop_title_test', { testId: started.data.id });
  assert.equal(stopped.data.status, 'stopped'); assert.equal(liveTitle(v.id, v.title), v.title);
  assert.equal((await tool('stop_title_test', { testId: 424242 })).isError, true);
  setPlan('free');
  const refused = await tool('start_title_test', { videoId: v.id, titles: ['Nope'], confirm: true });
  assert.equal(refused.isError, true); assert.match(refused.text, /Creator plan/);
  setPlan('creator');

  const tr = await tool('preview_translations', { videoId: v.id, lang: 'pt-BR', title: 'O que o Medicaid paga', description: 'Guia curto.' });
  assert.equal(tr.isError, false, tr.text); assert.ok(tr.data.batchId); assert.equal(tr.data.items[0].after.localizations['pt-BR'].title, 'O que o Medicaid paga');
  assert.equal(LOCALIZATIONS[v.id], undefined);
  const ap = await tool('apply_bulk_edit', { batchId: tr.data.batchId });
  assert.equal(ap.data.applied, 1, ap.text); assert.equal(LOCALIZATIONS[v.id]['pt-BR'].description, 'Guia curto.');
  await tool('undo_bulk_edit', { batchId: tr.data.batchId });
  assert.deepEqual(LOCALIZATIONS[v.id], {});
  assert.equal((await tool('preview_translations', { lang: 'es', title: 'x' })).isError, true);
});
