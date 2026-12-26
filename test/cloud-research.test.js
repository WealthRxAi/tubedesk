// The shared research index (public YouTube data on the platform's own budget, read by every account) and the free
// public tools (/check, /title-checker), against a real hosted server. The crawl job runs in this process on the same
// data folder, as the scheduler would run it inside the server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { boot } from './hosted-harness.mjs';
import { startMock, calls, GONE } from './mock-youtube.js';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-research-'));
const mock = await startMock(0);
const KEY = 'platform-research-key'; // this process's crawl is told apart from the server's calls by its key
Object.assign(process.env, { TUBEDESK_CLOUD: '1', TUBEDESK_DATA_DIR: DATA, TUBEDESK_SECRET_KEY: crypto.randomBytes(32).toString('hex'), TUBEDESK_YT_API_KEY: KEY,
  TUBEDESK_GOOGLE_CLIENT_ID: 'c', TUBEDESK_GOOGLE_CLIENT_SECRET: 's', TUBEDESK_PUBLIC_URL: 'http://127.0.0.1:1', YT_API_BASE: `http://127.0.0.1:${mock.port}/youtube/v3`, TUBEDESK_RETRY_BASE_MS: '5',
  TUBEDESK_RESEARCH: '1', TUBEDESK_RESEARCH_QUOTA: '700', TUBEDESK_RESEARCH_SEARCHES: '50' });
const control = await import('../src/cloud/control.js');
const { JOBS } = await import('../src/cloud/scheduler.js');
const research = await import('../src/cloud/research.js');
const { platformBudget, platformQuota } = await import('../src/cloud/quota.js');
const { allowed } = await import('../src/cloud/policy.js');
const { quotaDay } = await import('../src/youtube/client.js');

const DAY = 86400_000;
let s;
before(async () => { s = await boot(7300 + Math.floor(Math.random() * 1500), { TUBEDESK_DATA_DIR: DATA, TUBEDESK_RESEARCH: '1', TUBEDESK_PUBLIC_CHECK_QUOTA: '9', TUBEDESK_PUBLIC_CHECK_PER_HOUR: '8' }); });
after(() => { s?.stop(); mock.server.close(); research.closeResearch(); control.closeControl(); });
const raw = (p, headers = {}) => fetch(s.base + p, { headers, redirect: 'manual' });
const mine = () => calls.filter(c => c.q.key === KEY);
const sql = (file, q, ...a) => { const d = new Database(file, { readonly: true }); try { return d.prepare(q).all(...a); } finally { d.close(); } };
const RDB = path.join(DATA, 'research.sqlite');

test('research routes need a session, are on the allowlist, and say "soon" while the index is empty', async () => {
  assert.equal((await raw('/api/research/outliers')).status, 401);
  assert.equal(allowed('GET', '/research/outliers'), true); assert.equal(allowed('GET', '/research/niches'), true); assert.equal(allowed('GET', '/research/formulas'), true);
  assert.equal(allowed('POST', '/index/crawl'), false, 'an account still cannot start a crawl');
  const r = await s.call('/api/research/outliers?q=medicaid');
  assert.equal(r.on, true); assert.equal(r.ready, false); assert.match(r.message, /switched on soon/); assert.equal(r.results, undefined);
  assert.equal((await raw('/api/research/crawl', { cookie: s.cookie })).status, 404);
});

test('the crawl fills the shared index from charts on its own budget, never an account\'s, with searches capped at five', async () => {
  const account = control.listAccounts()[0];
  const before = { platform: platformQuota().units, account: (await s.call('/api/quota')).today.units };
  const r = await JOBS.research();
  assert.ok(r.videos > 20 && r.channelsHeld >= 2, JSON.stringify(r));
  assert.ok(r.units > 0 && r.units <= 700, `spent ${r.units}`);
  assert.equal(platformBudget('research').units, r.units);
  const cost = c => (c.path.endsWith('/search') ? 100 : 1);
  assert.equal(mine().reduce((n, c) => n + cost(c), 0), r.units, 'every call the crawl made was counted');
  assert.ok(platformQuota().units - before.platform >= r.units, 'counted in the platform ledger');
  assert.equal((await s.call('/api/quota')).today.units, before.account, 'no customer account was charged');
  assert.equal(mine().filter(c => c.path.endsWith('/search')).length, 5, 'TUBEDESK_RESEARCH_SEARCHES=50 is still held to 5 a day');
  assert.ok(mine().some(c => c.q.chart === 'mostPopular' && c.q.videoCategoryId === '27' && c.q.regionCode === 'GB'));
  assert.ok(mine().some(c => c.path.endsWith('/playlistItems')), 'uploads of the channels found are read');
  assert.ok(mine().every(c => !c.auth), 'only the platform key is used, never a customer\'s sign-in');
  // a second pass on the same day does not search again and stays inside the budget
  process.env.TUBEDESK_RESEARCH_QUOTA = '1400';
  await JOBS.research();
  assert.equal(mine().filter(c => c.path.endsWith('/search')).length, 5);
  assert.ok(platformBudget('research').units <= 1400);
  // it is its own database: public video and channel fields only, nothing calculated, nothing in the account's database
  assert.ok(fs.existsSync(RDB));
  assert.deepEqual(sql(RDB, "SELECT name FROM pragma_table_info('videos')").map(c => c.name).sort(), ['category_id', 'channel_id', 'comments', 'duration_sec', 'fetched_at', 'id', 'is_short', 'likes', 'n', 'published_at', 'thumbnail_url', 'title', 'views']);
  assert.deepEqual(sql(RDB, "SELECT name FROM pragma_table_info('channels')").map(c => c.name).sort(), ['fetched_at', 'id', 'published_at', 'subscribers', 'title', 'uploads_at', 'video_count', 'view_count']);
  assert.equal(sql(path.join(DATA, 'accounts', account.id, 'tubedesk.sqlite'), 'SELECT COUNT(*) n FROM index_videos')[0].n, 0);
  assert.equal(sql(path.join(DATA, 'control.sqlite'), "SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('videos', 'index_videos')")[0].n, 0);
  assert.ok(sql(path.join(DATA, 'control.sqlite'), "SELECT job FROM platform_runs WHERE job = 'research'").length >= 2);
});

test('outliers, niches and title formulas: every score is labelled as TubeDesk\'s calculation, with source and fetch date', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const o = await s.call('/api/research/outliers?min=3');
  assert.equal(o.on, true); assert.equal(o.ready, true); assert.ok(o.count > 0);
  assert.equal(o.source, 'YouTube public data'); assert.match(o.attribution, /YouTube API Services/); assert.match(o.attribution, /TubeDesk's own calculations, not YouTube data/);
  assert.equal(o.fetched.newest, today);
  for (const v of o.results) {
    assert.ok(v.score.value >= 3); assert.match(v.score.label, /^[\d.]+x this channel's usual views$/); assert.equal(v.score.by, 'TubeDesk calculation');
    assert.equal(v.url, `https://www.youtube.com/watch?v=${v.videoId}`); assert.equal(v.fetchedAt, today); assert.ok(v.views > 0 && v.channel);
    assert.ok(v.thumbnail === null || v.thumbnail.startsWith('https://'));
  }
  assert.deepEqual(o.results.map(v => v.score.value), [...o.results.map(v => v.score.value)].sort((a, b) => b - a), 'best first');
  // the multiple is the self-hosted formula: views divided by the channel's average views per video
  const top = o.results[0]; const ch = sql(RDB, 'SELECT view_count, video_count FROM channels WHERE id = ?', top.channelId)[0];
  assert.equal(top.score.value, Math.round(top.views / (ch.view_count / ch.video_count) * 10) / 10);
  const strict = await s.call('/api/research/outliers?min=6'); assert.ok(strict.count < o.count && strict.results.every(v => v.score.value >= 6));
  const topic = await s.call('/api/research/outliers?q=medicaid&min=1'); assert.ok(topic.count > 0 && topic.results.every(v => /medicaid/i.test(v.title)));
  assert.equal((await s.call('/api/research/outliers?q=zzzzqqq')).count, 0);
  const n = await s.call('/api/research/niches?maxSubs=100000');
  assert.ok(n.count >= 1 && n.results.every(x => x.subscribers <= 100000 && x.videosSeen >= 2 && /this channel's usual views/.test(x.score.label) && x.score.by === 'TubeDesk calculation' && x.fetchedAt === today && x.channelUrl.startsWith('https://www.youtube.com/channel/')));
  const f = await s.call('/api/research/formulas');
  assert.ok(f.count >= 1, JSON.stringify(f).slice(0, 300));
  assert.ok(f.results.every(x => /\[/.test(x.formula) && x.uses >= 2 && /^Used by \d+ standout videos/.test(x.score.label) && x.examples[0].url.startsWith('https://www.youtube.com/watch?v=')));
  const st = await s.call('/api/research/status'); assert.ok(st.videos > 0 && st.channels >= 2);
});

test('connector tools find_outliers, find_niches and title_formulas answer from the shared index', async () => {
  process.env.TUBEDESK_PUBLIC_URL = s.base;
  process.env.TUBEDESK_CONNECTOR_YOUTUBE = '1';
  const { runHostedTool, toolList } = await import('../src/cloud/tools.js');
  const names = toolList().map(t => t.name);
  for (const t of ['find_outliers', 'find_niches', 'title_formulas']) assert.ok(names.includes(t), t);
  const account = control.listAccounts()[0];
  const searches = calls.filter(c => c.path.endsWith('/search')).length;
  const o = await runHostedTool(account.id, 'find_outliers', { q: 'medicaid', min: 2 }, { base: s.base });
  assert.ok(o.count > 0 && o.results[0].score.by === 'TubeDesk calculation');
  assert.equal(calls.filter(c => c.path.endsWith('/search')).length, searches, 'no YouTube search when the index has the answer');
  const n = await runHostedTool(account.id, 'find_niches', {}, { base: s.base }); assert.ok(n.ready && n.results.length >= 1);
  const f = await runHostedTool(account.id, 'title_formulas', { limit: 5 }, { base: s.base }); assert.ok(f.ready && f.results.length >= 1 && f.results.length <= 5);
  await assert.rejects(runHostedTool(account.id, 'find_niches', { file: '/etc/passwd' }, { base: s.base }), /not an input/);
  delete process.env.TUBEDESK_CONNECTOR_YOUTUBE;
});

test('by default the hosted connector offers no YouTube data or actions to AI apps (Google sign-in policy)', async () => {
  delete process.env.TUBEDESK_CONNECTOR_YOUTUBE;
  const { runHostedTool, toolList, connectorYouTubeOn } = await import('../src/cloud/tools.js');
  assert.equal(connectorYouTubeOn(), false);
  const names = toolList().map(t => t.name).sort();
  assert.deepEqual(names, ['get_settings', 'score_description', 'score_title', 'start', 'update_settings']);
  const account = control.listAccounts()[0];
  const before = calls.length;
  for (const t of ['channel_videos', 'channel_analytics', 'find_outliers', 'apply_bulk_edit', 'reply_to_comment', 'lookup_channel', 'list_comments']) {
    await assert.rejects(runHostedTool(account.id, t, {}, { base: s.base }), /does not read or change YouTube data/, t);
  }
  const st = await runHostedTool(account.id, 'start', {}, { base: s.base });
  assert.equal(st.youtubeData, false);
  const sc = await runHostedTool(account.id, 'score_title', { title: 'How I grew my channel in 30 days' }, { base: s.base });
  assert.ok(sc && typeof sc === 'object');
  assert.equal(calls.length, before, 'no YouTube request was made');
});

test('the free channel check works signed out, spends at most 3 units from its own budget and touches no account', async () => {
  const accountsBefore = fs.readdirSync(path.join(DATA, 'accounts')).sort();
  const page = await raw('/check'); const html = await page.text();
  assert.equal(page.status, 200); assert.match(html, /Free channel check/);
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html) && !/\sstyle=/.test(html) && !/\son\w+=/.test(html), 'no inline script, style or handler');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/); assert.match(csp, /script-src 'self'/); assert.ok(!/unsafe/.test(csp));
  for (const p of ['/public/tools.js', '/public/tools.css']) assert.equal((await raw(p)).status, 200, p);
  const used = () => control.budgetUsed(quotaDay(), 'public_check');
  assert.equal(used(), 0);
  const res = await raw('/public/check?channel=' + encodeURIComponent('https://www.youtube.com/@CaregiverMoney'));
  const r = await res.json();
  assert.equal(res.status, 200, JSON.stringify(r));
  assert.equal(r.channel.title, 'Caregiver Money'); assert.equal(r.subscribers, 48000); assert.equal(r.uploadsChecked, 15);
  assert.ok(Math.abs(r.uploadsPerWeek.value - 0.8) < 0.11, 'one upload every 9 days'); assert.match(r.uploadsPerWeek.label, /TubeDesk calculation/);
  assert.ok(r.typicalViews.value > 10000); assert.match(r.typicalViews.label, /TubeDesk calculation/);
  assert.equal(r.observations.length, 3); assert.deepEqual(r.observations.map(o => o.topic), ['Titles', 'Descriptions', 'Tags']);
  assert.ok(r.earnings.high > r.earnings.low && r.earnings.low > 0); assert.match(r.earnings.label, /TubeDesk estimate/); assert.match(r.earnings.label, /not a YouTube figure/);
  assert.equal(r.source, 'YouTube public data'); assert.ok(Date.parse(r.fetchedAt) > Date.now() - 60_000); assert.match(r.attribution, /YouTube API Services/);
  assert.equal(used(), 3);
  // the same channel again within the hour, by handle or id, costs nothing
  assert.equal((await (await raw('/public/check?channel=@caregivermoney')).json()).cached, true);
  assert.equal((await (await raw('/public/check?channel=UCcomp000000000000000002')).json()).cached, true);
  assert.equal(used(), 3);
  assert.equal((await raw('/public/check?channel=' + encodeURIComponent('not a channel!!'))).status, 400);
  assert.equal((await raw('/public/check?channel=' + encodeURIComponent('https://www.youtube.com/watch?v=abc'))).status, 400);
  assert.equal((await raw('/public/check?channel=@nobodyhere')).status, 404);
  assert.equal(used(), 4);
  assert.equal((await raw('/public/check?channel=@ElderLawExplained')).status, 200);
  assert.equal(used(), 7);
  // the global daily cap (9 units here): the next new channel is refused before anything is spent
  const capped = await raw('/public/check?channel=@TheParentPlan');
  assert.equal(capped.status, 429); assert.match((await capped.json()).error, /free checks for today are used up/);
  assert.equal(used(), 7);
  // the per-address limit (8 an hour here): eight requests so far, the next is turned away whatever it asks for
  const tenth = await raw('/public/check?channel=@caregivermoney');
  assert.equal(tenth.status, 429); assert.ok(Number(tenth.headers.get('retry-after')) > 0);
  // nothing was stored, and no account was created or opened for it
  assert.deepEqual(fs.readdirSync(path.join(DATA, 'accounts')).sort(), accountsBefore);
  assert.ok(!fs.readdirSync(DATA).some(f => /check|public/i.test(f)));
});

test('the free title checker uses no YouTube units', async () => {
  const page = await raw('/title-checker'); assert.equal(page.status, 200); assert.match(await page.text(), /Free title checker/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  const n = calls.length, ledger = platformQuota().units;
  const r = await (await raw('/public/title?title=' + encodeURIComponent('7 Mistakes Families Make With Assisted Living'))).json();
  assert.ok(r.score > 0 && r.score <= 100 && r.checks.length >= 8 && r.checks.every(c => typeof c.pass === 'boolean' && c.name));
  assert.match(r.label, /TubeDesk checklist score/);
  assert.equal((await raw('/public/title?title=')).status, 400);
  assert.equal(calls.length, n); assert.equal(platformQuota().units, ledger);
});

test('with the switches off: no public pages, and research says "soon" and reads nothing', async () => {
  const off = await boot(7300 + Math.floor(Math.random() * 1500), { TUBEDESK_DATA_DIR: DATA, TUBEDESK_PUBLIC_TOOLS: '0', TUBEDESK_RESEARCH: '0' });
  try {
    for (const p of ['/check', '/title-checker', '/public/check?channel=@CaregiverMoney', '/public/title?title=x', '/public/tools.js']) assert.equal((await fetch(off.base + p)).status, 404, p);
    const r = await off.call('/api/research/outliers');
    assert.equal(r.on, false); assert.equal(r.ready, false); assert.equal(r.results, undefined); assert.match(r.message, /switched on soon/);
    assert.equal((await off.call('/api/research/niches')).on, false); assert.equal((await off.call('/api/research/formulas')).on, false);
  } finally { off.stop(); }
});

test('every row is refreshed or deleted within 30 days (fake clock), and a video YouTube removed goes at once', async () => {
  const T0 = Date.now();
  const rows = () => sql(RDB, 'SELECT id, fetched_at FROM videos');
  const all = rows(); assert.ok(all.length > 20);
  assert.deepEqual(research.prune({ now: T0 + 28 * DAY }), { videos: 0, channels: 0 }, 'day 28: nothing is too old yet');
  // day 21: rows are stale. The crawl can afford one refresh call (50 videos); one of those videos is gone from YouTube.
  const oldest = sql(RDB, 'SELECT id FROM videos ORDER BY fetched_at LIMIT 1')[0].id; GONE.add(oldest);
  process.env.TUBEDESK_RESEARCH_QUOTA = String(platformBudget('research').units + 1);
  const r = await research.crawl({ now: T0 + 21 * DAY });
  assert.equal(r.units, 1); assert.ok(r.refreshed > 0 && r.refreshed < all.length, JSON.stringify(r)); assert.equal(r.removed, 1);
  assert.equal(rows().some(v => v.id === oldest), false, 'removed on YouTube, removed here');
  const fresh = rows().filter(v => Date.parse(v.fetched_at) >= T0 + 21 * DAY - 1000).length;
  assert.equal(fresh, r.refreshed);
  // day 30: everything last fetched on day 0 is deleted; what was refreshed on day 21 stays
  const p = research.prune({ now: T0 + 30 * DAY });
  assert.ok(p.videos > 0);
  const left = rows();
  assert.equal(left.length, fresh);
  assert.ok(left.every(v => T0 + 30 * DAY - Date.parse(v.fetched_at) < 30 * DAY));
  assert.ok(sql(RDB, 'SELECT fetched_at FROM channels').every(c => T0 + 30 * DAY - Date.parse(c.fetched_at) < 30 * DAY));
  assert.equal(sql(RDB, 'SELECT COUNT(*) n FROM index_fts')[0].n, left.length, 'the search index holds no titles of deleted rows');
  // switched off, the job fetches nothing and still deletes: a stopped crawl leaves no old data behind
  process.env.TUBEDESK_RESEARCH = '0';
  const n = mine().length;
  const off = await JOBS.research();
  assert.equal(off.skipped, 'off'); assert.equal(mine().length, n);
  const later = await research.crawl({ now: T0 + 60 * DAY });
  assert.equal(later.skipped, 'off');
  assert.equal(rows().length, 0); assert.equal(sql(RDB, 'SELECT COUNT(*) n FROM channels')[0].n, 0);
  process.env.TUBEDESK_RESEARCH = '1';
});
