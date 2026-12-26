// Hosted features: look up any channel, earnings estimates, what competitors changed, the Partner Program forecast,
// the media kit and the weekly summary. Real hosted server with mock Google and YouTube; the pure maths is checked directly.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { boot } from './hosted-harness.mjs';
import { calls, TITLE_OVERRIDES } from './mock-youtube.js';

process.env.TUBEDESK_DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'td-feat-a-unit-')); // for the modules imported below; the server gets its own folder
const { parseChannelRef, uploadsPerWeek, VIDEO_ESTIMATE_LABEL } = await import('../src/services/lookup.js');
const { beforeAfter } = await import('../src/services/changes-seen.js');
const { projectYpp, rollingReach, sponsorRate } = await import('../src/services/monetization.js');
const { allowed } = await import('../src/cloud/policy.js');

const OWNED = 'UCowner00000000000000001', COMP = 'UCcomp000000000000000002', OTHER = 'UCcomp000000000000000003';
const DAY = 86400000;
const day = n => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
let s, accountDb, token;
const raw = (p, opt = {}) => fetch(s.base + p, { ...opt, headers: { cookie: s.cookie, origin: s.base, ...(opt.headers || {}) }, redirect: 'manual' });
const sql = fn => { const d = new Database(accountDb); try { return fn(d); } finally { d.close(); } };
const setPlan = plan => { const c = new Database(path.join(s.dataDir, 'control.sqlite')); c.prepare('UPDATE accounts SET plan = ?').run(plan); c.close(); };
const ytCalls = from => calls.slice(from).filter(c => c.path.startsWith('/youtube/v3/'));

/** An AI app connects to the account (register, consent, token) so tools can be called over MCP. */
async function connectAi() {
  const REDIRECT = 'https://chat.example.com/callback';
  const post = async (p, body, headers = {}) => { const r = await fetch(s.base + p, { method: 'POST', headers: { origin: s.base, ...headers }, body, redirect: 'manual' }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { r, j }; };
  const reg = await post('/oauth/register', JSON.stringify({ client_name: 'Chat Example', redirect_uris: [REDIRECT] }), { 'content-type': 'application/json' });
  const verifier = crypto.randomBytes(32).toString('base64url');
  const page = await (await raw('/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: reg.j.client_id, redirect_uri: REDIRECT, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'x' }))).text();
  const request = /name="request" value="([^"]+)"/.exec(page)[1];
  const done = await post('/oauth/authorize', new URLSearchParams({ request, decision: 'allow' }).toString(), { cookie: s.cookie, 'content-type': 'application/x-www-form-urlencoded' });
  const code = new URL(done.r.headers.get('location')).searchParams.get('code');
  const tok = await post('/oauth/token', new URLSearchParams({ grant_type: 'authorization_code', code, client_id: reg.j.client_id, redirect_uri: REDIRECT, code_verifier: verifier }).toString(), { 'content-type': 'application/x-www-form-urlencoded' });
  return tok.j.access_token;
}
let rpcId = 0;
async function tool(name, args = {}) {
  const r = await fetch(s.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }) });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j).slice(0, 300));
  const text = j.result.content[0].text;
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { isError: !!j.result.isError, data, text };
}

before(async () => {
  s = await boot(7400 + Math.floor(Math.random() * 1400));
  for (let i = 0; i < 80; i++) { const v = await s.call(`/api/channels/${OWNED}/videos?limit=1`); if (v?.total >= 20) break; await new Promise(r => setTimeout(r, 250)); }
  // let the first read of the channel finish, so the YouTube calls counted below are only the ones a test makes
  for (let n = -1, still = 0; still < 4;) { await new Promise(r => setTimeout(r, 300)); still = calls.length === n ? still + 1 : 0; n = calls.length; }
  accountDb = path.join(s.dataDir, 'accounts', fs.readdirSync(path.join(s.dataDir, 'accounts'))[0], 'tubedesk.sqlite');
  token = await connectAi();
  assert.ok(token, 'the AI app got a token');
});
after(() => s?.stop());

// ---------- TASK-101: look up any channel ----------
test('what a person pastes is understood, and anything else gets a plain message', () => {
  assert.deepEqual(parseChannelRef(' UCcomp000000000000000002 '), { id: COMP });
  assert.deepEqual(parseChannelRef('@CaregiverMoney'), { handle: '@CaregiverMoney' });
  assert.deepEqual(parseChannelRef('https://www.youtube.com/@CaregiverMoney/videos'), { handle: '@CaregiverMoney' });
  assert.deepEqual(parseChannelRef('youtube.com/channel/UCcomp000000000000000002?si=abc'), { id: COMP });
  assert.deepEqual(parseChannelRef('https://m.youtube.com/watch?v=abcdefghijk&t=3'), { videoId: 'abcdefghijk' });
  assert.deepEqual(parseChannelRef('https://youtu.be/abcdefghijk'), { videoId: 'abcdefghijk' });
  assert.deepEqual(parseChannelRef('https://www.youtube.com/user/OldName'), { user: 'OldName' });
  assert.deepEqual(parseChannelRef('CaregiverMoney'), { handle: '@CaregiverMoney' });
  for (const bad of ['', '   ', 'https://example.com/@someone', 'https://www.youtube.com/feed/trending', 'two words here', 'x'.repeat(300), 'notyoutube.com/@a', 'https://evil.com/youtube.com/@a']) {
    assert.throws(() => parseChannelRef(bad), e => e.status === 400 && /channel link|channel first/i.test(e.message) && !/[—–]/.test(e.message), JSON.stringify(bad));
  }
});

test('uploads per week counts the last eight weeks', () => {
  const now = Date.UTC(2026, 5, 1);
  const at = d => ({ published_at: new Date(now - d * DAY).toISOString() });
  assert.equal(uploadsPerWeek([], now), 0);
  assert.equal(uploadsPerWeek([at(1), at(8), at(15), at(22), at(100)], now), 0.5);
  assert.equal(uploadsPerWeek(Array.from({ length: 50 }, (_, i) => at(i * 0.5 + 0.5)), now), 14, 'a channel with 50 uploads in 25 days: counted over the days we can see');
});

test('lookup by @handle: public numbers, a labelled earnings range, one-unit calls only, nothing added to the account', async () => {
  const from = calls.length;
  const quotaBefore = (await s.call('/api/quota')).today.units;
  const r = await s.call('/api/lookup/channel?ref=' + encodeURIComponent('@CaregiverMoney'));
  assert.equal(r.channel.id, COMP);
  assert.equal(r.channel.title, 'Caregiver Money');
  assert.equal(r.channel.subscribers, 48000);
  assert.equal(r.channel.totalViews, 6200000);
  assert.equal(typeof r.uploadsPerWeek, 'number'); assert.ok(r.uploadsPerWeek > 0 && r.uploadsPerWeek < 3);
  assert.ok(r.recentUploads.length >= 5 && r.recentUploads.length <= 12);
  assert.ok(r.recentUploads.every(v => v.id && v.title && typeof v.views === 'number' && v.publishedAt));
  assert.ok(r.monthlyEarnings.low > 0 && r.monthlyEarnings.high > r.monthlyEarnings.low, 'a range, not one number');
  assert.match(r.monthlyEarnings.label, /TubeDesk estimate/); assert.match(r.monthlyEarnings.label, /not YouTube data/);
  // TASK-102: every recent upload carries an earnings range with the exact label
  for (const v of r.recentUploads) {
    assert.equal(v.earnings.label, 'Estimate from views and niche, not YouTube data.');
    assert.ok(v.earnings.high > v.earnings.low && v.earnings.low >= 0, 'a range');
    assert.equal(v.earnings.amount, undefined);
  }
  const made = ytCalls(from);
  assert.ok(made.some(c => c.path.endsWith('/channels') && c.q.forHandle === '@CaregiverMoney'), 'the handle is resolved with channels.list forHandle');
  assert.ok(!made.some(c => c.path.endsWith('/search')), 'search.list is never used');
  assert.ok(made.length <= 4, `at most four calls, made ${made.length}`);
  assert.ok((await s.call('/api/quota')).today.units - quotaBefore <= 4, 'three or four units, counted against the account');
  // read-only: no tracked channel was created, and growth says so plainly
  assert.equal((await s.call('/api/channels?kind=competitor')).length, 0);
  assert.equal(await s.call(`/api/channels/${COMP}`).then(x => x.error), 'not found');
  assert.equal(r.tracked, false);
  assert.equal(r.growth.available, false);
  assert.match(r.growth.note, /only kept for channels you track/);
});

test('lookup by link and by id, and clear messages for bad input', async () => {
  assert.equal((await s.call('/api/lookup/channel?ref=' + encodeURIComponent('https://www.youtube.com/@ElderLawExplained/videos'))).channel.id, OTHER);
  assert.equal((await s.call(`/api/lookup/channel?ref=${OTHER}`)).channel.title, 'Elder Law Explained');
  const from = calls.length;
  for (const [ref, status, re] of [['', 400, /Type or paste a channel first/], ['https://example.com/x', 400, /not a YouTube link/], ['hello there friend', 400, /does not look like a channel/], ['@NobodyAtAllHere', 404, /No channel was found for "@NobodyAtAllHere"/]]) {
    const res = await raw('/api/lookup/channel?ref=' + encodeURIComponent(ref));
    assert.equal(res.status, status, ref);
    assert.match((await res.json()).error, re);
  }
  assert.ok(!ytCalls(from).some(c => c.path.endsWith('/search')), 'a handle that does not exist is not searched for');
  assert.equal((await fetch(s.base + '/api/lookup/channel?ref=@CaregiverMoney')).status, 401, 'signed out');
});

test('lookup is on every plan, does not count against tracked competitors, and shows growth only for tracked channels', async () => {
  assert.equal(allowed('GET', '/lookup/channel'), true);
  assert.equal(allowed('POST', '/lookup/channel'), true, 'the prefix is listed; no POST route exists, so it is a 404');
  assert.equal((await raw('/api/lookup/channel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
  const me = await s.call('/api/me');
  assert.equal(me.account.plan, 'free');
  // the free plan tracks 3 competitors; looking channels up any number of times uses none of them
  for (let i = 0; i < 4; i++) assert.equal((await s.call(`/api/lookup/channel?ref=${COMP}`)).channel.id, COMP);
  assert.equal((await s.call('/api/channels?kind=competitor')).length, 0);
  const own = await s.call(`/api/lookup/channel?ref=${OWNED}`);
  assert.equal(own.tracked, 'yours');
  // once tracked, the saved readings show
  const added = await s.call(`/api/competitors/${OWNED}`, { method: 'POST', body: { input: COMP } });
  assert.equal(added.id, COMP);
  sql(d => d.prepare("INSERT OR REPLACE INTO snapshots (entity_type, entity_id, taken_at, day, views, subs, videos) VALUES ('channel', ?, ?, ?, 6100000, 47500, 139)").run(COMP, day(5) + 'T00:00:00Z', day(5)));
  const tracked = await s.call(`/api/lookup/channel?ref=${COMP}`);
  assert.equal(tracked.tracked, 'competitor');
  assert.equal(tracked.growth.available, true);
  assert.ok(tracked.growth.days.length >= 2 && tracked.growth.days[0].subs === 47500);
});

test('connector: lookup_channel and video_details give labelled ranges', async () => {
  const names = (await (await fetch(s.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json()).result.tools;
  for (const n of ['lookup_channel', 'competitor_changes', 'monetization_forecast', 'media_kit', 'weekly_summary']) assert.equal(names.find(t => t.name === n)?.annotations.readOnlyHint, true, n);
  const l = await tool('lookup_channel', { input: '@ElderLawExplained' });
  assert.equal(l.isError, false, l.text);
  assert.equal(l.data.channel.id, OTHER);
  assert.ok(l.data.monthlyEarnings.high > l.data.monthlyEarnings.low);
  assert.equal(l.data.recentUploads[0].earnings.label, VIDEO_ESTIMATE_LABEL);
  assert.equal((await tool('lookup_channel', { input: 'https://www.youtube.com/@ElderLawExplained/videos' })).data.channel.id, OTHER, 'a pasted link works through the connector');
  const bad = await tool('lookup_channel', { input: 'https://example.com/nope' });
  assert.equal(bad.isError, true); assert.match(bad.text, /not a YouTube link/);
  // a video of the account's own channel, and one from a channel that is not in the account at all
  const mine = (await s.call(`/api/channels/${OWNED}/videos?limit=1`)).videos[0];
  for (const id of [mine.id, l.data.recentUploads[0].id]) {
    const v = await tool('video_details', { videoId: id });
    assert.equal(v.isError, false, v.text);
    assert.equal(v.data.earningsEstimate.label, 'Estimate from views and niche, not YouTube data.');
    assert.ok(v.data.earningsEstimate.high > v.data.earningsEstimate.low);
    assert.ok(v.data.earningsEstimate.niche);
    assert.equal(v.data.video.id, id);
  }
});

// ---------- TASK-103: what competitors changed ----------
test('daily views before and after a change come from the saved readings', () => {
  const pts = (...xs) => xs.map(([d, views]) => ({ day: d, views }));
  const r = beforeAfter(pts(['2026-05-01', 1000], ['2026-05-05', 1400], ['2026-05-10', 1900], ['2026-05-11', 2200], ['2026-05-14', 3100]), '2026-05-11');
  assert.equal(r.before, 100); assert.equal(r.after, 300); assert.equal(r.changePct, 200); assert.equal(r.status, 'measured');
  const thin = beforeAfter(pts(['2026-05-10', 1900], ['2026-05-11', 2200]), '2026-05-11');
  assert.equal(thin.before, null); assert.equal(thin.after, null); assert.equal(thin.status, 'not enough data yet');
  assert.equal(beforeAfter(pts(['2026-04-01', 5], ['2026-05-10', 1900], ['2026-05-11', 2200], ['2026-05-12', 2300]), '2026-05-11').before, null, 'readings older than 14 days are not used');
});

test('a competitor\'s title change shows with before and after views, and costs no YouTube calls', async () => {
  const empty = await s.call(`/api/competitors/${OWNED}/changes`);
  assert.deepEqual(empty.changes, []); assert.equal(empty.competitorsTracked, 1);
  const vids = (await s.call(`/api/channels/${COMP}/videos?limit=3`)).videos;
  const [a, b] = vids;
  // the competitor renames two videos; TubeDesk sees it on its next visit
  TITLE_OVERRIDES[a.id] = 'The Medicaid Rule Nobody Told You About'; TITLE_OVERRIDES[b.id] = 'A Second New Title';
  try {
    const refreshed = await s.call(`/api/competitors/${OWNED}/refresh`, { method: 'POST', body: {} });
    assert.equal(refreshed.refreshed, 1);
  } finally { delete TITLE_OVERRIDES[a.id]; delete TITLE_OVERRIDES[b.id]; }
  // video a: the change was seen 4 days ago and there are readings on both sides; video b: seen today, no history
  sql(d => {
    const snap = d.prepare("INSERT OR REPLACE INTO snapshots (entity_type, entity_id, taken_at, day, views, likes, comments) VALUES ('video', ?, ?, ?, ?, 0, 0)");
    [[10, 10000], [7, 10300], [5, 10500], [4, 10900], [2, 11700], [0, 12500]].forEach(([n, v]) => snap.run(a.id, day(n) + 'T00:00:00Z', day(n), v));
    assert.equal(d.prepare("UPDATE metadata_history SET observed_at = ? WHERE video_id = ? AND field = 'title'").run(day(4) + ' 09:00:00', a.id).changes, 1);
    d.prepare("INSERT INTO metadata_history (video_id, field, old_value, new_value) VALUES (?, 'thumbnail', 'https://i.ytimg.com/vi/x/old.jpg', 'https://i.ytimg.com/vi/x/new.jpg')").run(b.id);
    d.prepare("INSERT INTO metadata_history (video_id, field, old_value, new_value) VALUES (?, 'description', 'old', 'new')").run(b.id);
  });
  const from = calls.length;
  const r = await s.call(`/api/competitors/${OWNED}/changes`);
  assert.equal(ytCalls(from).length, 0, 'no YouTube calls');
  assert.equal(r.changes.length, 3, 'two titles and one thumbnail; descriptions are left out');
  assert.ok(r.changes.every(c => c.channel.title === 'Caregiver Money'));
  const ca = r.changes.find(c => c.video.id === a.id);
  assert.equal(ca.kind, 'title'); assert.equal(ca.before, a.title); assert.equal(ca.after, 'The Medicaid Rule Nobody Told You About');
  assert.equal(ca.seenOn, day(4));
  assert.deepEqual([ca.dailyViews.before, ca.dailyViews.after, ca.dailyViews.status], [100, 400, 'measured']);
  assert.equal(ca.dailyViews.changePct, 300);
  const cb = r.changes.find(c => c.video.id === b.id && c.kind === 'title');
  assert.equal(cb.dailyViews.status, 'not enough data yet'); assert.equal(cb.dailyViews.after, null);
  assert.ok(r.changes.some(c => c.kind === 'thumbnail' && c.after.endsWith('new.jpg')));
  assert.equal(r.changes.at(-1).video.id, a.id, 'newest first');
  assert.match(r.note, /TubeDesk calculation/);
  // changes on the account's own videos are not listed, and another channel id shows nothing
  sql(d => d.prepare("INSERT INTO metadata_history (video_id, field, old_value, new_value) SELECT id, 'title', 'x', 'y' FROM videos WHERE channel_id = ? LIMIT 1").run(OWNED));
  assert.equal((await s.call(`/api/competitors/${OWNED}/changes`)).changes.length, 3);
  assert.equal((await s.call(`/api/competitors/${OTHER}/changes`)).changes.length, 0);
  // the connector tool returns the same list
  const t = await tool('competitor_changes', { days: 30 });
  assert.equal(t.isError, false, t.text);
  assert.equal(t.data.changes.length, 3); assert.equal(t.data.days, 30);
  assert.equal(t.data.changes.find(c => c.video.id === a.id).dailyViews.before, 100);
});

// ---------- TASK-107a: Partner Program forecast ----------
test('projection maths: subscribers, a rolling 12 months of watch hours, and the Shorts route', () => {
  const now = Date.UTC(2026, 0, 1);
  const date = n => new Date(now + n * DAY).toISOString().slice(0, 10);
  // 400 subscribers gaining 5 a day: 120 days. 2 watch hours a day all year (730) now running at 20 a day.
  const hours = [...Array(337).fill(2), ...Array(28).fill(20)];
  const p = projectYpp({ subs: 400, subsPerDay: 5, dailyHours: hours, shorts: { last90: 90000, last28: 28000 }, now });
  assert.equal(p.subscribers.days, 120); assert.equal(p.subscribers.date, date(120));
  assert.equal(p.watchHours.last12Months, 1234); assert.equal(p.watchHours.perDay, 20);
  // each new day adds 20 and drops an old 2-hour day: 18 net, so (4000 - 1234) / 18 = 154 days
  assert.equal(p.watchHours.days, 154); assert.equal(p.watchHours.date, date(154));
  assert.equal(p.routes.longForm.date, date(154), 'the later of the two dates');
  assert.equal(p.shortsViews.days, null); assert.match(p.shortsViews.reason, /levels off near 90,000/);
  assert.equal(p.routes.shorts.known, false);
  assert.equal(p.eligibleOn, date(154)); assert.equal(p.fastestRoute, 'longForm'); assert.equal(p.alreadyEligible, false);
  // already there
  const done = projectYpp({ subs: 1500, subsPerDay: 3, dailyHours: Array(365).fill(12), shorts: null, now });
  assert.equal(done.alreadyEligible, true); assert.equal(done.eligibleOn, null); assert.equal(done.watchHours.met, true);
  // a pace that can never reach 4,000 hours says so, with the pace it takes
  const flat = projectYpp({ subs: 2000, subsPerDay: 1, dailyHours: Array(365).fill(5), now });
  assert.equal(flat.watchHours.date, null); assert.match(flat.watchHours.reason, /levels off near 1,825 hours/); assert.match(flat.watchHours.reason, /about 11 hours a day/);
  assert.equal(flat.eligibleOn, null);
  // subscribers not growing, or no history
  assert.match(projectYpp({ subs: 10, subsPerDay: 0, now }).subscribers.reason, /not growing/);
  assert.match(projectYpp({ subs: 10, subsPerDay: null, now }).subscribers.reason, /not have enough history/);
  assert.match(projectYpp({ subs: 10, subsPerDay: 0.1, now }).subscribers.reason, /more than three years/);
  // Shorts route: 150,000 views a day reaches 10 million in a rolling 90 days
  const sh = projectYpp({ subs: 5000, subsPerDay: 10, dailyHours: Array(365).fill(1), shorts: { last90: 4_200_000 + 62 * 20000, last28: 4_200_000 }, now });
  assert.equal(sh.shortsViews.perDay, 150000); assert.ok(sh.shortsViews.days > 0 && sh.shortsViews.days < 62);
  assert.equal(sh.fastestRoute, 'shorts'); assert.equal(sh.eligibleOn, sh.shortsViews.date);
  assert.deepEqual(rollingReach([1, 1, 1], 3, 10, 1).days, null);
  assert.equal(rollingReach([0, 0, 0], 3, 6, 3).days, 2);
});

test('the forecast for the connected channel shows its inputs and is labelled a projection', async () => {
  const f = await s.call(`/api/channels/${OWNED}/partner-forecast`);
  assert.equal(f.projection, true);
  assert.match(f.label, /TubeDesk projection/);
  assert.equal(f.thresholds.subscribers, 1000); assert.equal(f.thresholds.watchHours, 4000); assert.equal(f.thresholds.shortsViews, 10000000);
  assert.equal(f.subscribers.now, 1240); assert.equal(f.subscribers.met, true);
  assert.equal(f.subscribers.perDay, 13, 'gained minus lost, from YouTube Analytics');
  assert.match(f.inputs.subscribersSource, /YouTube Analytics/);
  assert.ok(f.watchHours.last12Months > 4000 && f.watchHours.met);
  assert.match(f.inputs.watchHoursNote, /Shorts watch time \(\d+% of the total\) is left out/);
  assert.ok(f.shortsViews.last90Days > 0 && f.shortsViews.met === false);
  assert.equal(f.alreadyEligible, true);
  assert.deepEqual(f.missing, []);
  // without YouTube Analytics access it says what is missing and falls back to saved subscriber readings
  const tokens = sql(d => { const t = d.prepare('SELECT oauth_json FROM channels WHERE id = ?').get(OWNED).oauth_json; d.prepare('UPDATE channels SET oauth_json = NULL, subscriber_count = 700 WHERE id = ?').run(OWNED); return t; });
  try {
    const g = await s.call(`/api/channels/${OWNED}/partner-forecast`);
    assert.equal(g.watchHours, null); assert.equal(g.alreadyEligible, false); assert.equal(g.eligibleOn, null);
    assert.ok(g.missing.some(m => /YouTube Analytics/.test(m)) && g.missing.some(m => /needs 7/.test(m)), g.missing.join(' | '));
    sql(d => d.prepare("INSERT OR REPLACE INTO snapshots (entity_type, entity_id, taken_at, day, views, subs, videos) VALUES ('channel', ?, ?, ?, 180000, 600, 24)").run(OWNED, day(10) + 'T00:00:00Z', day(10)));
    sql(d => d.prepare("UPDATE snapshots SET subs = 700 WHERE entity_type = 'channel' AND entity_id = ? AND day = ?").run(OWNED, day(0)));
    const h2 = await s.call(`/api/channels/${OWNED}/partner-forecast`);
    assert.equal(h2.subscribers.perDay, 10); assert.equal(h2.subscribers.days, 30);
    assert.equal(h2.subscribers.date, new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10));
    assert.match(h2.inputs.subscribersSource, /saved daily readings over 10 days/);
  } finally {
    sql(d => { d.prepare('UPDATE channels SET oauth_json = ?, subscriber_count = 1240 WHERE id = ?').run(tokens, OWNED); d.prepare("DELETE FROM snapshots WHERE entity_type = 'channel' AND entity_id = ? AND day = ?").run(OWNED, day(10)); d.prepare("UPDATE snapshots SET subs = 1240 WHERE entity_type = 'channel' AND entity_id = ? AND day = ?").run(OWNED, day(0)); });
  }
  assert.equal((await raw(`/api/channels/${COMP}/partner-forecast`)).status, 404, 'only for the account\'s own channel');
  const t = await tool('monetization_forecast');
  assert.equal(t.isError, false, t.text); assert.equal(t.data.projection, true); assert.equal(t.data.channel.id, OWNED);
});

// ---------- TASK-107b: media kit ----------
test('the media kit is built from the stored numbers, with a labelled sponsor range', async () => {
  assert.deepEqual(sponsorRate(10000), { low: 150, high: 350 });
  assert.equal(sponsorRate(0), null);
  const k = await s.call(`/api/channels/${OWNED}/media-kit`);
  assert.equal(k.channel.title, 'The Parent Plan');
  assert.equal(k.numbers.subscribers, 1240); assert.equal(k.numbers.totalViews, 184000);
  const long = (await s.call(`/api/channels/${OWNED}/videos?format=long&limit=10`)).videos;
  assert.equal(k.numbers.averageViews, Math.round(long.reduce((a, v) => a + v.view_count, 0) / long.length), 'the average of the last ten long videos');
  assert.equal(k.numbers.averageViewsBasis, 'the last 10 long videos');
  assert.ok(k.sponsorRate.low > 0 && k.sponsorRate.high > k.sponsorRate.low);
  assert.match(k.sponsorRate.label, /TubeDesk estimate/); assert.match(k.sponsorRate.label, /not a quote/);
  assert.equal(k.audience.source, 'YouTube Analytics'); assert.equal(k.audience.views, 52000);
  assert.equal(k.audience.countries[0].country, 'US'); assert.equal(k.audience.ages.length, 3);
  assert.equal(k.audience.genders[0].gender, 'female');
  assert.equal(k.topVideos.length, 3);
  assert.deepEqual(k.missing, []);
  assert.equal((await raw(`/api/channels/${COMP}/media-kit`)).status, 404);
  assert.equal((await tool('media_kit')).data.numbers.subscribers, 1240);
});

// ---------- TASK-107c: weekly summary ----------
test('this week: what TubeDesk changed, how the channel moved, and one next step', async () => {
  assert.equal((await fetch(s.base + '/api/app/weekly')).status, 401);
  const quiet = await s.call('/api/app/weekly');
  assert.equal(quiet.channel.id, OWNED);
  assert.deepEqual(quiet.changes, []); assert.equal(quiet.videosChanged, 0);
  assert.equal(quiet.growth.available, false); assert.match(quiet.growth.note, /two days/);
  const home = await s.call('/api/app/home');
  assert.equal(quiet.nextStep.key, home.fixes[0].key, 'the next step is the top fix');
  assert.equal(quiet.nextStep.problem, home.fixes[0].problem); assert.equal(quiet.nextStep.videosAffected, home.fixes[0].videosAffected);
  assert.equal(quiet.nextStep.link, '#/growth');
  // TubeDesk applies an edit (a paid action), and a reading from six days ago exists
  setPlan('creator');
  const vid = (await s.call(`/api/channels/${OWNED}/videos?limit=1`)).videos[0];
  const p = await s.call('/api/bulk/preview', { method: 'POST', body: { channelId: OWNED, videoIds: [vid.id], ops: [{ field: 'title', action: 'set', value: 'A Clearer Title For This Video' }] } });
  const applied = await s.call(`/api/bulk/${p.batchId}/apply`, { method: 'POST', body: {} });
  assert.equal(applied.applied, 1);
  await s.call('/api/bulk/preview', { method: 'POST', body: { channelId: OWNED, videoIds: [vid.id], ops: [{ field: 'title', action: 'set', value: 'Only Previewed' }] } });
  sql(d => {
    d.prepare("INSERT OR REPLACE INTO snapshots (entity_type, entity_id, taken_at, day, views, subs, videos) VALUES ('channel', ?, ?, ?, 181500, 1210, 24)").run(OWNED, day(6) + 'T00:00:00Z', day(6));
    d.prepare("INSERT OR REPLACE INTO snapshots (entity_type, entity_id, taken_at, day, views, subs, videos) VALUES ('channel', ?, ?, ?, 100, 1, 1)").run(OWNED, day(30) + 'T00:00:00Z', day(30));
    d.prepare("INSERT INTO bulk_batches (channel_id, ops_json, changes_json, status, applied_at) VALUES (?, '[{\"field\":\"tags\"}]', '[{},{}]', 'applied', ?)").run(OWNED, day(20) + ' 10:00:00');
  });
  const w = await s.call(`/api/app/weekly?channel=${OWNED}`);
  assert.equal(w.changes.length, 1, 'previews and older changes are left out');
  assert.equal(w.changes[0].text, 'Changed title on 1 video'); assert.equal(w.videosChanged, 1);
  assert.deepEqual([w.growth.available, w.growth.subscribers, w.growth.views, w.growth.days], [true, 30, 2500, 6]);
  assert.ok(w.nextStep.text.length > 10);
  // undone: both the change and the undo are listed, and it no longer counts as changed
  await s.call(`/api/bulk/${p.batchId}/undo`, { method: 'POST', body: {} });
  const u = await s.call('/api/app/weekly');
  assert.equal(u.changes.length, 2); assert.equal(u.videosChanged, 0);
  assert.ok(u.changes.some(c => c.undo && /Put 1 video back the way it was/.test(c.text)) && u.changes.some(c => /later undone/.test(c.text)));
  // an unknown channel falls back to the account's own; the connector tool gives the same summary
  assert.equal((await s.call('/api/app/weekly?channel=UCsomeoneelse0000000000')).channel.id, OWNED);
  const t = await tool('weekly_summary');
  assert.equal(t.isError, false, t.text); assert.equal(t.data.changes.length, 2); assert.equal(t.data.growth.subscribers, 30);
  setPlan('free');
});

// ---------- the screens ----------
test('the app knows the creator\'s time zone: New York unless the account set its own', async () => {
  assert.equal((await s.call('/api/me')).timeZone, 'America/New_York');
});

test('the new screens are served, linked from the More menu, and hold no inline script or raw HTML', async () => {
  const html = await (await raw('/')).text();
  for (const r of ['lookup', 'changes-seen', 'forecast', 'media-kit', 'week']) {
    assert.match(html, new RegExp(`href="#/${r}"`), `${r} is in the More menu`);
    const res = await fetch(`${s.base}/screens/${r}.js`);
    assert.equal(res.status, 200, r); assert.match(res.headers.get('content-type'), /javascript/);
    const src = await res.text();
    assert.match(src, /export default async function/);
    assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|[—–]/.test(src), `${r}: text only, and no long dashes in the copy`);
  }
  assert.match(await (await fetch(s.base + '/screens/lookup.js')).text(), /export const needsChannel = false/);
  assert.match(await (await fetch(s.base + '/screens/lookup.js')).text(), /Estimate from views and niche, not YouTube data\./);
  const app = await (await fetch(s.base + '/app.js')).text();
  assert.equal((app.match(/#\/changes-seen/g) || []).length, 1, 'one link from "What should I make next?"');
  assert.match(await (await fetch(s.base + '/app.css')).text(), /@media print/);
});

test('a brand-new account gets a guided start, and an empty channel is never told "no problems found"', async () => {
  const app = await (await fetch(s.base + '/app.js')).text();
  assert.match(app, /Your first read is on its way/);
  assert.match(app, /What TubeDesk is doing now/);
  assert.match(app, /There is nothing to grade until your first video is public/);
  assert.doesNotMatch(app, /Pick a question to start/);
  assert.match(await (await fetch(s.base + '/screens/charts.js')).text(), /has not shared with TubeDesk yet/);
});
