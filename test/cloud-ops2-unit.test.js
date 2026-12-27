// Launch mode, product events, per-account ceilings, the kill switch, the change log, email and the data export:
// the building blocks, in one process with a mock Resend. The routes are tested against a real server in
// cloud-ops2.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ops2-unit-'));
process.env.TUBEDESK_CLOUD = '1';
process.env.TUBEDESK_SECRET_KEY = crypto.randomBytes(32).toString('hex');
process.env.TUBEDESK_YT_API_KEY = 'platform-key';
process.env.TUBEDESK_GOOGLE_CLIENT_ID = 'cid'; process.env.TUBEDESK_GOOGLE_CLIENT_SECRET = 'csecret';
process.env.TUBEDESK_PUBLIC_URL = 'https://tubedesk.test';
for (const k of ['TUBEDESK_LAUNCH_PLAN', 'TUBEDESK_OFF', 'TUBEDESK_RESEND_API_KEY', 'TUBEDESK_EMAIL_FROM']) delete process.env[k];

// a stand-in for Resend that keeps what it was sent
const mail = [];
let mailFails = 0; // the next n sends are refused, as Resend does before a domain is verified
const resend = await new Promise(r => {
  const s = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { if (mailFails > 0) { mailFails--; res.writeHead(403, { 'content-type': 'application/json' }); return res.end('{"message":"domain not verified"}'); } mail.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'em_' + mail.length })); }); });
  s.listen(0, '127.0.0.1', () => r(s));
});
process.env.RESEND_API_BASE = `http://127.0.0.1:${resend.address().port}`;
after(() => resend.close());

const { db, runAs } = await import('../src/db.js');
for (const f of fs.readdirSync(new URL('../src/services', import.meta.url)).filter(f => f.endsWith('.js'))) await import('../src/services/' + f);
const control = await import('../src/cloud/control.js');
const plans = await import('../src/cloud/plans.js');
const events = await import('../src/cloud/events.js');
const limits = await import('../src/cloud/limits.js');
const email = await import('../src/cloud/email.js');
const changelog = await import('../src/services/changelog.js');
const { purgeChannel, enforce } = await import('../src/cloud/retention.js');
const { collect } = await import('../src/cloud/export.js');
const { JOBS } = await import('../src/cloud/scheduler.js');

const DAY = 86400_000;
let n = 0;
const account = (extra = {}) => { n++; const a = control.findOrCreateAccount({ sub: `ops2-${n}`, email: `person${n}@example.com`, name: `Person ${n}` }).account; if (Object.keys(extra).length) { control.control.prepare(`UPDATE accounts SET ${Object.keys(extra).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(extra), a.id); } return control.getAccount(a.id); };

test('free launch mode gives every account Creator, keeps higher paid plans, and keeps every limit', () => {
  const free = account(), agency = account({ plan: 'agency' }), lapsed = account({ plan: 'agency', plan_status: 'canceled' });
  assert.equal(plans.launchFree(), false);
  assert.equal(plans.effectivePlan(free).id, 'free');
  assert.throws(() => plans.assertPlan(free, 'creator', 'Applying edits', 'https://x/?upgrade=1'), { status: 402 });
  process.env.TUBEDESK_LAUNCH_PLAN = 'creator';
  try {
    assert.equal(plans.launchFree(), true);
    assert.equal(plans.effectivePlan(free).id, 'creator');
    assert.doesNotThrow(() => plans.assertPlan(free, 'creator', 'Applying edits', 'x'));
    assert.equal(plans.effectivePlan(agency).id, 'agency', 'a paying Agency account keeps its plan');
    assert.equal(plans.effectivePlan(lapsed).id, 'creator', 'a lapsed paid plan falls to the launch plan, not below it');
    const l = plans.limitsOf(free);
    assert.deepEqual([l.channels, l.seats, l.competitors, l.shortsPerMonth, l.quota], [5, 1, 15, 20, 1500], 'the Creator limits apply; nothing is unlimited');
    assert.throws(() => plans.assertPlan(free, 'agency', 'Team seats', 'x'), { status: 402 }, 'what Creator does not include is still not included');
  } finally { delete process.env.TUBEDESK_LAUNCH_PLAN; }
  process.env.TUBEDESK_LAUNCH_PLAN = 'agency'; // only "creator" is a launch plan
  try { assert.equal(plans.effectivePlan(free).id, 'free'); } finally { delete process.env.TUBEDESK_LAUNCH_PLAN; }
});

test('events hold a name, a time and counts, never titles, emails or tokens', () => {
  const a = account();
  assert.equal(events.track(a.id, 'fix_applied', { videos: 3, plan: 'creator', ok: true, title: 'My secret video', email: 'x@example.com', note: 'has spaces so it is dropped', token: 'tda_abc', who: 'alice@example.com', channelTitle: 'The Parent Plan', nested: { title: 'x' } }), true);
  const row = control.control.prepare("SELECT * FROM events WHERE account_id = ? AND name = 'fix_applied'").get(a.id);
  assert.deepEqual(JSON.parse(row.props_json), { videos: 3, plan: 'creator', ok: true });
  assert.ok(!/secret|example\.com|tda_|Parent/.test(JSON.stringify(row)));
  assert.equal(events.track(a.id, 'made_up_event', {}), false, 'only the known event names are recorded');
  assert.equal(events.trackOnce(a.id, 'signed_up'), true);
  assert.equal(events.trackOnce(a.id, 'signed_up'), false);
  assert.equal(control.control.prepare("SELECT COUNT(*) n FROM events WHERE account_id = ? AND name = 'signed_up'").get(a.id).n, 1);
  assert.equal(events.cleanProps({ title: 'x' }), null);
});

test('the funnel counts accounts per step and weekly active accounts', () => {
  control.control.prepare('DELETE FROM events').run();
  const now = Date.parse('2026-12-04T12:00:00Z'); // a Friday
  const [a, b, c] = [account(), account(), account()];
  const at = days => ({ at: new Date(now - days * DAY).toISOString() });
  for (const x of [a, b, c]) events.track(x.id, 'signed_up', null, at(10));
  for (const x of [a, b]) events.track(x.id, 'channel_connected', { channels: 1 }, at(10));
  events.track(a.id, 'first_report_seen', null, at(9));
  events.track(a.id, 'fix_applied', null, at(2)); events.track(a.id, 'fix_applied', null, at(1));
  events.track(b.id, 'active', null, at(1));
  events.track(c.id, 'signed_up', null, at(60)); // before the window
  const f = events.funnel({ since: new Date(now - 30 * DAY).toISOString(), now });
  const step = name => f.steps.find(s => s.name === name);
  assert.deepEqual(f.steps.map(s => s.name), events.STEPS);
  assert.deepEqual([step('signed_up').accounts, step('channel_connected').accounts, step('first_report_seen').accounts, step('fix_applied').accounts, step('fix_applied').events, step('upgraded').accounts], [3, 2, 1, 1, 2, 0]);
  assert.equal(f.activeLast7Days, 2);
  const thisWeek = f.weeklyActive.at(-1), lastWeek = f.weeklyActive.at(-2);
  assert.equal(thisWeek.week, '2026-11-30'); assert.equal(thisWeek.accounts, 2);
  assert.equal(lastWeek.week, '2026-11-23'); assert.equal(lastWeek.accounts, 3);
  assert.ok(!f.steps.some(s => s.name === 'active'), '"active" only feeds the weekly count');

  // a deleted account leaves the name and date of each step it reached, and nothing that points at it
  events.forgetAccount(a.id);
  const left = control.control.prepare('SELECT name, account_id, props_json FROM events WHERE account_id IS NULL ORDER BY name').all();
  assert.deepEqual(left.map(r => r.name), ['account_deleted', 'channel_connected', 'first_report_seen', 'fix_applied', 'signed_up']);
  assert.ok(left.every(r => r.account_id === null && r.props_json === null));
  assert.equal(control.control.prepare('SELECT COUNT(*) n FROM events WHERE account_id = ?').get(a.id).n, 0);
  const g = events.funnel({ since: new Date(now - 30 * DAY).toISOString(), now: Date.now() + DAY });
  assert.equal(g.steps.find(s => s.name === 'signed_up').accounts, 3, 'the funnel still counts it once per step');
  assert.equal(g.steps.find(s => s.name === 'account_deleted').accounts, 1);
});

test('events older than 13 months are deleted by the retention job', async () => {
  const a = account();
  const now = Date.now();
  events.track(a.id, 'shorts_cut', null, { at: new Date(now - 400 * DAY).toISOString() });
  events.track(a.id, 'shorts_cut', null, { at: new Date(now - 380 * DAY).toISOString() });
  const count = () => control.control.prepare("SELECT COUNT(*) n FROM events WHERE account_id = ? AND name = 'shorts_cut'").get(a.id).n;
  assert.equal(count(), 2);
  const r = await JOBS.retention();
  assert.equal(r.failed, 0);
  assert.equal(count(), 1, 'the event from 400 days ago is gone, the one from 380 days ago (under 13 months) stays');
});

test('per-account ceilings count in a window, say how long to wait, and start again', () => {
  const a = account(), b = account();
  process.env.TUBEDESK_SHORTS_JOBS_PER_DAY = '2';
  try {
    const t0 = Date.parse('2026-12-04T00:00:00Z');
    assert.equal(limits.hit(a.id, 'shorts_jobs', 1, t0), 1);
    assert.equal(limits.hit(a.id, 'shorts_jobs', 1, t0 + 1000), 2);
    assert.throws(() => limits.hit(a.id, 'shorts_jobs', 1, t0 + 3600_000), e => e.status === 429 && e.retryAfter === 23 * 3600 && /2 Shorts jobs/.test(e.message));
    assert.equal(limits.hit(b.id, 'shorts_jobs', 1, t0), 1, 'one account reaching its ceiling does not affect another');
    assert.equal(limits.hit(a.id, 'shorts_jobs', 1, t0 + 24 * 3600_000), 1, 'a new window starts a day after the first');
    assert.throws(() => limits.hit(b.id, 'shorts_jobs', 5, t0), { status: 429 }, 'a batch that would pass the ceiling is refused whole');
  } finally { delete process.env.TUBEDESK_SHORTS_JOBS_PER_DAY; }
});

test('the kill switch reads TUBEDESK_OFF and maps requests to features', () => {
  assert.deepEqual(limits.featuresOff(), []);
  process.env.TUBEDESK_OFF = ' Shorts, uploads ,nonsense,thumbnails,shorts';
  try {
    assert.deepEqual(limits.featuresOff(), ['shorts', 'uploads', 'thumbnails']);
    assert.throws(() => limits.assertOn('shorts'), e => e.status === 503 && e.message === 'This feature is switched off for maintenance.');
    assert.doesNotThrow(() => limits.assertOn('connector'));
  } finally { delete process.env.TUBEDESK_OFF; }
  for (const [m, p, f] of [['POST', '/shorts/make/abc', 'shorts'], ['POST', '/shorts/clip/1/schedule', 'shorts'], ['GET', '/shorts/UCx', null], ['DELETE', '/shorts/clip/1', null], ['PUT', '/uploads', 'uploads'],
    ['POST', '/media/thumbnails', 'thumbnails'], ['POST', '/packaging/thumbnail/set', 'thumbnails'], ['POST', '/packaging/ab-plan', 'tests'], ['POST', '/tests/1/start', 'tests'], ['POST', '/bulk/1/apply', null]]) {
    assert.equal(limits.featureOf(m, p), f, `${m} ${p}`);
  }
});

test('a YouTube channel is linked to one account at a time', () => {
  const a = account(), b = account();
  assert.equal(control.linkChannel(a.id, 'UCshared'), 'linked');
  assert.equal(control.linkChannel(a.id, 'UCshared'), 'already');
  assert.equal(control.linkChannel(b.id, 'UCshared'), 'taken');
  assert.equal(control.channelOwner('UCshared'), a.id);
  assert.deepEqual(control.accountChannels(b.id), []);
  control.unlinkChannel(a.id, 'UCshared');
  assert.equal(control.linkChannel(b.id, 'UCshared'), 'linked', 'free again once it is disconnected there');
});

test('the change log groups writes, names who made them, and marks what was put back', async () => {
  const a = account();
  await runAs(a.id, async () => {
    changelog.noteWrite('comments.insert', { json: { snippet: { parentId: 'Ugz1', textOriginal: 'Thanks for watching my secret reply' } }, channelId: 'UCa' });
    await changelog.withActor('teammate:bob@example.com', async () => {
      await changelog.changeScope({ kind: 'bulk_edit', channelId: 'UCa', undoRef: 'bulk:7', summary: w => changelog.changedSummary(['title', 'tags'], w.length) }, async () => {
        changelog.noteWrite('videos.update', { json: { id: 'vid1', snippet: { title: 'A private title' } }, params: { part: 'snippet' }, channelId: 'UCa' });
        changelog.noteWrite('videos.update', { json: { id: 'vid2', snippet: { title: 'Another private title' } }, params: { part: 'snippet' }, channelId: 'UCa' });
      });
    });
    await changelog.changeScope({ kind: 'bulk_edit', undoRef: 'bulk:8' }, async () => {}); // nothing was written: nothing is logged
    await changelog.withActor('ai:Claude', async () => changelog.noteWrite('thumbnails.set', { params: { videoId: 'vid3' }, channelId: 'UCa' }));
    let list = changelog.listChanges();
    assert.deepEqual(list.map(c => [c.kind, c.actor, c.videoId, c.summary]), [
      ['thumbnail', 'ai:Claude', 'vid3', 'Thumbnail changed on 1 video'],
      ['bulk_edit', 'teammate:bob@example.com', null, 'Title and tags changed on 2 videos'],
      ['comment_reply', 'autopilot', null, 'Reply posted to 1 comment'], // no request behind it: the hosted default
    ]);
    assert.ok(!/private|secret|Thanks/.test(JSON.stringify(list)), 'no titles or comment text in the log');
    assert.deepEqual(list[1].undo, { available: true, method: 'POST', path: '/api/bulk/7/undo' });
    assert.equal(list[0].undo.available, false); assert.match(list[0].undo.reason, /YouTube Studio/);
    assert.match(list[2].undo.reason, /delete it on YouTube/);
    assert.equal(changelog.markUndone('bulk:7'), 1);
    list = changelog.listChanges();
    assert.ok(list[1].undoneAt); assert.equal(list[1].undo.available, false);
    assert.equal(changelog.changedSummary(['title'], 1, { undo: true }), 'Put back the earlier title on 1 video');
  });
});

test('the change log survives the 30-day sweep unless an entry holds YouTube data, and goes when its channel is disconnected', async () => {
  const a = account();
  await runAs(a.id, async () => {
    const old = new Date(Date.now() - 45 * DAY).toISOString();
    db.prepare('INSERT INTO channels (id, title, kind, added_at, last_synced) VALUES (?, ?, ?, ?, ?)').run('UCkeep', 'Keep', 'owned', old, new Date().toISOString());
    db.prepare('INSERT INTO videos (id, channel_id, title, fetched_at) VALUES (?, ?, ?, ?)').run('oldvid', 'UCkeep', 't', old);
    changelog.logChange({ kind: 'bulk_edit', videoId: 'oldvid', channelId: 'UCkeep', summary: 'Title changed on 1 video', at: old });
    changelog.logChange({ kind: 'video_edit', videoId: 'oldvid', channelId: 'UCkeep', summary: 'Title changed to "A real title"', ytData: true, at: old });
    changelog.logChange({ kind: 'video_edit', videoId: 'oldvid', channelId: 'UCkeep', summary: 'Title changed to "A newer title"', ytData: true });
    const out = enforce();
    assert.equal(out.staleVideos, 1, 'the stale video itself is removed');
    assert.deepEqual(changelog.listChanges().map(c => c.summary), ['Title changed to "A newer title"', 'Title changed on 1 video']);
    purgeChannel('UCkeep', { keepConnection: true });
    assert.equal(changelog.listChanges().length, 2, 'refilling a stale channel keeps its log');
    purgeChannel('UCkeep');
    assert.equal(changelog.listChanges().length, 0, 'disconnecting the channel removes its log');
  });
});

test('email: no key means skipped and counted; with a key it goes to Resend', async () => {
  const before = email.emailStats();
  assert.equal(before.ready, false);
  assert.deepEqual(await email.sendEmail({ to: 'a@example.com', subject: 's', text: 't' }), { skipped: 'no email key' });
  const a = account();
  assert.deepEqual(await email.sendWelcome(a), { skipped: 'no email key' });
  assert.equal(email.emailStats().skipped, before.skipped + 2);
  assert.equal(mail.length, 0);
  assert.deepEqual(email.emailsSent(a.id), [], 'a skipped email is not marked as sent');

  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  const r = await email.sendWelcome(a);
  assert.equal(r.sent, true);
  const m = mail.at(-1);
  assert.equal(m.url, '/emails'); assert.equal(m.auth, 'Bearer re_test_key');
  assert.equal(m.body.from, 'TubeDesk <support@gettubedesk.com>');
  assert.deepEqual(m.body.to, [a.email]);
  const link = /https:\/\/tubedesk\.test\/email\/unsubscribe\?t=\S+/.exec(m.body.text)[0];
  assert.equal(m.body.headers['List-Unsubscribe'], `<${link}>`);
  assert.equal(m.body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  for (const part of [m.body.text, m.body.html]) { assert.match(part, /LLCreativity LLC, 11185 Egeria Dr, Odessa, Florida 33556/); assert.ok(!part.includes('—'), 'no em dashes'); }
  assert.match(m.body.html, /unsubscribe\?t=/);
  assert.deepEqual(await email.sendWelcome(a), { skipped: 'already sent' });
  assert.equal(mail.length, 1, 'never twice');

  // the link's token belongs to that account only, and cannot be made up
  const t = new URL(link).searchParams.get('t');
  assert.equal(email.readUnsubscribeToken(t), a.id);
  assert.equal(email.readUnsubscribeToken(t.replace(a.id, account().id)), null);
  assert.equal(email.readUnsubscribeToken('nonsense'), null);

  // a team invitation is an account email: no unsubscribe link, but still the postal address
  await email.sendTeamInvite(a, 'new.teammate@example.com');
  const inv = mail.at(-1).body;
  assert.deepEqual(inv.to, ['new.teammate@example.com']);
  assert.equal(inv.headers, undefined); assert.ok(!/unsubscribe/i.test(inv.text + inv.html));
  assert.match(inv.subject, /invited you/); assert.match(inv.text, /sign in with Google using this email address/);
  assert.match(inv.text, /LLCreativity LLC/);

  process.env.TUBEDESK_EMAIL_FROM = 'TubeDesk <team@example.org>';
  await email.sendEmail({ to: 'x@example.com', subject: 's', text: 't', kind: 'test' });
  assert.equal(mail.at(-1).body.from, 'TubeDesk <team@example.org>');
  delete process.env.TUBEDESK_EMAIL_FROM;
  assert.deepEqual(await email.sendEmail({ to: 'not-an-address', subject: 's', text: 't' }), { skipped: 'no valid address' });
});

test('the emails job: day-1 nudge, day-3 AI app, weekly from day 7, each once, none after unsubscribing', async () => {
  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  control.control.prepare('DELETE FROM accounts').run();
  const now = Date.parse('2026-12-04T15:00:00Z');
  const born = days => ({ created_at: new Date(now - days * DAY).toISOString() });
  const fresh = account(born(0.5)), day1 = account(born(1.2)), day1seen = account(born(1.2)), day3 = account(born(3.5)), day3connected = account(born(3.5)), week = account(born(7.2)), weekNoChannel = account(born(8)), gone = account(born(7.5));
  events.track(day1seen.id, 'first_report_seen');
  events.track(day3connected.id, 'ai_app_connected');
  control.linkChannel(week.id, 'UCweek'); control.linkChannel(gone.id, 'UCgone');
  email.setOptOut(gone.id, true);
  mail.length = 0;
  const kinds = () => mail.map(m => `${m.body.to[0]}:${m.body.tags[0].value}`).sort();
  let r = await JOBS.emails({ now });
  assert.equal(r.failed, 0); assert.equal(r.sent, 3);
  assert.deepEqual(kinds(), [`${day1.email}:day1`, `${day3.email}:day3`, `${week.email}:weekly`].sort());
  assert.match(mail.find(m => m.body.tags[0].value === 'day3').body.text, /#\/growth/);
  assert.match(mail.find(m => m.body.tags[0].value === 'weekly').body.subject, /week/i);
  for (const m of mail) { assert.ok(m.body.headers['List-Unsubscribe']); assert.match(m.body.text, /Odessa, Florida 33556/); assert.ok(!(m.body.text + m.body.html + m.body.subject).includes('—')); }
  void fresh; void weekNoChannel;

  r = await JOBS.emails({ now: now + 3600_000 });
  assert.equal(r.sent, 0, 'the same day again sends nothing twice');
  r = await JOBS.emails({ now: now + 2.5 * DAY }); // day1 is now on day 3.7, day3 on day 6, week on day 9.7
  assert.deepEqual(kinds().filter(k => k.startsWith(day1.email)), [`${day1.email}:day1`, `${day1.email}:day3`]);
  assert.equal(mail.filter(m => m.body.to[0] === week.email).length, 1, 'the weekly summary waits a full week');
  r = await JOBS.emails({ now: now + 7 * DAY });
  assert.equal(mail.filter(m => m.body.to[0] === week.email).length, 2, 'and then comes again');
  assert.equal(email.emailsSent(week.id).find(s => s.kind === 'weekly').n, 2);
  assert.equal(mail.filter(m => m.body.to[0] === gone.email).length, 0, 'nothing to someone who unsubscribed');
  assert.equal(mail.filter(m => m.body.to[0] === day1seen.email && m.body.tags[0].value === 'day1').length, 0);
  assert.equal(mail.filter(m => m.body.to[0] === day3connected.email && m.body.tags[0].value === 'day3').length, 0);
  // turning product emails back on works
  email.setOptOut(gone.id, false);
  await JOBS.emails({ now: now + 7 * DAY });
  assert.equal(mail.filter(m => m.body.to[0] === gone.email).length, 1);
  delete process.env.TUBEDESK_RESEND_API_KEY;
});

test('a send that fails is not marked as sent, so it goes out on the next run', async () => {
  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  const a = account();
  mail.length = 0; mailFails = 1;
  assert.ok((await email.sendWelcome(a)).failed, 'Resend refused it');
  assert.deepEqual(email.emailsSent(a.id), [], 'not marked as sent');
  assert.equal((await email.sendWelcome(a)).sent, true, 'the next try sends it');
  assert.deepEqual(email.emailsSent(a.id).map(r => r.kind), ['welcome']);
  assert.deepEqual(await email.sendWelcome(a), { skipped: 'already sent' });

  // a repeating email that fails keeps its last real send time
  const now = Date.now();
  await email.sendProductEmail(a, 'weekly', { subject: 's', lines: ['x'] }, { now: now - 8 * DAY, repeatAfterMs: 7 * DAY });
  const before = email.emailsSent(a.id).find(r => r.kind === 'weekly');
  mailFails = 1;
  assert.ok((await email.sendProductEmail(a, 'weekly', { subject: 's', lines: ['x'] }, { now, repeatAfterMs: 7 * DAY })).failed);
  assert.deepEqual(email.emailsSent(a.id).find(r => r.kind === 'weekly'), before);
  delete process.env.TUBEDESK_RESEND_API_KEY;
});

test('paid-plans notices marked before sending was set up are cleared once, so they go out', async () => {
  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  const now = Date.now();
  const stuck = account({ created_at: new Date(now - 10 * DAY).toISOString() });
  const later = account({ created_at: new Date(now - 10 * DAY).toISOString() });
  const put = (id, kind, at) => control.control.prepare('INSERT INTO email_sent (account_id, kind, sent_at) VALUES (?, ?, ?)').run(id, kind, at);
  put(stuck.id, 'paid_notice', '2026-12-13T15:05:00.000Z');
  put(stuck.id, 'welcome', '2026-12-08T15:05:00.000Z');
  put(later.id, 'paid_notice', '2026-12-16T15:05:00.000Z');
  assert.ok(email.releaseUndeliveredNotices() >= 1);
  assert.deepEqual(email.emailsSent(stuck.id).map(r => r.kind), ['welcome'], 'only the notice is cleared');
  assert.deepEqual(email.emailsSent(later.id).map(r => r.kind), ['paid_notice'], 'a notice sent after the fix stays');
  assert.equal(email.releaseUndeliveredNotices(), 0, 'it runs only once');
  delete process.env.TUBEDESK_RESEND_API_KEY;
});

test('a Brand Account address gets no mail until the owner gives an inbox, then everything goes there', async () => {
  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  const brand = account({ email: 'the-unseen-map-4142602437714318376@pages.plusgoogle.com' });
  assert.equal(email.isRelayAddress(brand.email), true);
  assert.equal(email.isRelayAddress('Someone@Gmail.com'), false);
  assert.equal(email.mailTo(brand), null, 'the Brand Account address cannot get mail');
  mail.length = 0;
  assert.deepEqual(await email.sendWelcome(brand), { skipped: 'no valid address' });
  assert.equal(mail.length, 0);
  assert.deepEqual(email.emailsSent(brand.id), [], 'not marked as sent, so it can still go out later');

  assert.equal(email.setContactEmail(brand.id, 'not an address'), false);
  assert.equal(email.setContactEmail(brand.id, 'x@pages.plusgoogle.com'), false, 'another relay address is refused');
  assert.equal(email.setContactEmail(brand.id, '  Owner@Example.com '), 'owner@example.com');
  assert.equal(email.mailTo(brand), 'owner@example.com');
  assert.equal((await email.sendWelcome(brand)).sent, true);
  assert.deepEqual(mail.at(-1).body.to, ['owner@example.com']);

  // an ordinary account keeps its sign-in address until the owner picks another inbox, and can go back
  const plain = account();
  assert.equal(email.mailTo(plain), plain.email);
  email.setContactEmail(plain.id, 'other@example.com');
  assert.equal(email.mailTo(plain), 'other@example.com');
  assert.equal(email.setContactEmail(plain.id, ''), null);
  assert.equal(email.mailTo(plain), plain.email);

  // the daily emails job skips a Brand Account with no inbox instead of sending into nowhere
  const now = Date.now();
  const stuck = account({ email: 'b-1@pages.plusgoogle.com', created_at: new Date(now - 1.5 * DAY).toISOString() });
  assert.equal(await email.lifecycleFor(stuck, { now }), null);
  delete process.env.TUBEDESK_RESEND_API_KEY;
});

test('the data export holds the account\'s rows and no secrets', async () => {
  const a = account();
  const { saveTokens } = await import('../src/youtube/oauth.js');
  await runAs(a.id, async () => {
    db.prepare('INSERT INTO channels (id, title, kind, added_at) VALUES (?, ?, ?, ?)').run('UCexp', 'Export Channel', 'owned', new Date().toISOString());
    saveTokens('UCexp', { access_token: 'ya29.SECRET-ACCESS', refresh_token: '1//SECRET-REFRESH', expires_at: Date.now() + 1e6 });
    db.prepare('INSERT INTO videos (id, channel_id, title, fetched_at) VALUES (?, ?, ?, ?)').run('expvid', 'UCexp', 'How to plan care', new Date().toISOString());
    db.prepare("INSERT INTO settings (key, value) VALUES ('notify_webhook_url', 'https://hooks.example.com/SECRET-HOOK'), ('some_api_key', 'SECRET-KEY-VALUE'), ('default_country', 'US')").run();
    const cols = db.prepare('PRAGMA table_info(social_accounts)').all();
    const vals = Object.fromEntries(cols.filter(c => c.notnull && c.dflt_value === null && !c.pk).map(c => [c.name, c.type === 'INTEGER' ? 1 : 'x']));
    Object.assign(vals, { token: 'SECRET-SOCIAL-TOKEN', refresh_token: 'SECRET-SOCIAL-REFRESH' });
    db.prepare(`INSERT INTO social_accounts (${Object.keys(vals).join(', ')}) VALUES (${Object.keys(vals).map(() => '?').join(', ')})`).run(...Object.values(vals));
    db.prepare("INSERT INTO autopilot_assets (video_id, kind, path) VALUES ('expvid', 'thumbnail', '/srv/tubedesk/data/accounts/x/thumbs/made/one.jpg')").run();
    changelog.logChange({ kind: 'bulk_edit', videoId: 'expvid', channelId: 'UCexp', summary: 'Title changed on 1 video', undoRef: 'bulk:1', actor: 'you' });
    fs.mkdirSync(path.join(process.env.TUBEDESK_DATA_DIR, 'accounts', a.id, 'uploads'), { recursive: true });
    fs.writeFileSync(path.join(process.env.TUBEDESK_DATA_DIR, 'accounts', a.id, 'uploads', 'abc123.mp4'), Buffer.alloc(2048));
  });
  control.linkChannel(a.id, 'UCexp');
  control.inviteMember(a.id, 'teammate@example.com');
  const files = collect(control.getAccount(a.id));
  const all = JSON.stringify(files);
  for (const s of ['SECRET', 'enc:v1:', 'ya29', process.env.TUBEDESK_SECRET_KEY, '/srv/tubedesk', a.google_sub]) assert.ok(!all.includes(s), `the export must not contain ${s.slice(0, 12)}`);
  assert.equal(files['account.json'].email, a.email); assert.equal(files['account.json'].google_sub, undefined);
  assert.deepEqual(files['team.json'].map(m => m.email), ['teammate@example.com']);
  assert.equal(files['channels.json'][0].id, 'UCexp'); assert.ok(files['channels.json'][0].connectedAt);
  assert.equal(files['tables/videos.json'][0].title, 'How to plan care');
  assert.equal(files['tables/channels.json'][0].oauth_json, '[removed]');
  assert.equal(files['tables/social_accounts.json'][0].token, '[removed]');
  assert.equal(files['tables/settings.json'].find(s => s.key === 'default_country').value, 'US');
  assert.equal(files['tables/settings.json'].find(s => s.key === 'some_api_key').value, '[removed]');
  assert.equal(files['tables/autopilot_assets.json'][0].path, 'one.jpg');
  assert.equal(files['change-log.json'][0].summary, 'Title changed on 1 video');
  assert.deepEqual(files['files.json'].map(f => [f.folder, f.name, f.bytes]), [['uploads', 'abc123.mp4', 2048]]);
  assert.match(files['README.txt'], /video and image files themselves are not included/);
  assert.equal(files['tables/api_cache.json'], undefined); assert.equal(files['tables/remote_tokens.json'], undefined);
});

test('upgrading and cancelling are recorded from Stripe events', async () => {
  process.env.TUBEDESK_STRIPE_PRICE_CREATOR_MONTH = 'price_creator_m'; process.env.TUBEDESK_STRIPE_PRICE_AGENCY_MONTH = 'price_agency_m';
  const { applyEvent } = await import('../src/cloud/billing.js');
  const a = account();
  const count = name => control.control.prepare('SELECT COUNT(*) n FROM events WHERE account_id = ? AND name = ?').get(a.id, name).n;
  const sub = (price, extra = {}) => ({ id: 'sub_1', customer: 'cus_ops2', status: 'active', metadata: { account_id: a.id }, items: { data: [{ price: { id: price }, quantity: 1 }] }, ...extra });
  let t = Math.floor(Date.now() / 1000);
  assert.equal(applyEvent({ type: 'customer.subscription.created', created: t++, data: { object: sub('price_creator_m') } }), 'plan creator active');
  assert.equal(count('upgraded'), 1);
  applyEvent({ type: 'customer.subscription.updated', created: t++, data: { object: sub('price_creator_m') } }); // a renewal is not an upgrade
  assert.equal(count('upgraded'), 1);
  applyEvent({ type: 'customer.subscription.updated', created: t++, data: { object: sub('price_agency_m') } });
  assert.equal(count('upgraded'), 2);
  assert.deepEqual(JSON.parse(control.control.prepare("SELECT props_json p FROM events WHERE account_id = ? AND name = 'upgraded' ORDER BY id DESC").get(a.id).p), { plan: 'agency', interval: 'month' });
  applyEvent({ type: 'customer.subscription.updated', created: t++, data: { object: sub('price_agency_m', { cancel_at_period_end: true }) } });
  assert.equal(count('cancelled'), 1, 'counted when they say they will cancel');
  assert.equal(applyEvent({ type: 'customer.subscription.deleted', created: t++, data: { object: sub('price_agency_m') } }), 'plan ended');
  assert.equal(count('cancelled'), 1, 'and not a second time when the plan actually ends');
  assert.equal(control.getAccount(a.id).plan, 'free');
});

test('a paid date ends free launch by itself; accounts made before it are founding members', () => {
  const early = account(); // created now, before the paid date set below
  process.env.TUBEDESK_LAUNCH_PLAN = 'creator';
  const paid = Date.now() + 30 * DAY;
  process.env.TUBEDESK_PAID_FROM = new Date(paid).toISOString();
  try {
    assert.equal(plans.launchFree(), true, 'still free before the paid date');
    assert.equal(plans.launchFree(paid + 1000), false, 'free launch ends on the paid date with no redeploy');
    assert.equal(plans.effectivePlan(early, paid + 1000).id, 'free', 'after the date an unpaid account is on Free');
    assert.equal(plans.foundingMember(early), true);
    assert.equal(plans.foundingMember({ created_at: new Date(paid + DAY).toISOString() }), false, 'joining after the date is not founding');
    assert.match(plans.launchNote(), /Paid plans open on .+ 20\d\d\. Creator will be \$9 a month\. As a founding member you keep it at \$6 a month/);
  } finally { delete process.env.TUBEDESK_LAUNCH_PLAN; delete process.env.TUBEDESK_PAID_FROM; }
  assert.equal(plans.foundingMember(early), false, 'no paid date: nobody is a founding member yet');
  assert.match(plans.launchNote(), /30 days' notice/);
});

test('the paid-plans notice goes once to every account (even unsubscribed), then a reminder 3 days before', async () => {
  const before = mail.length;
  const a = account();
  email.setOptOut(a.id, true);
  process.env.TUBEDESK_RESEND_API_KEY = 're_test';
  const paid = Date.now() + 30 * DAY;
  process.env.TUBEDESK_PAID_FROM = new Date(paid).toISOString();
  try {
    const first = await email.paidNoticeFor(a);
    assert.equal(first.kind, 'paid_notice'); assert.equal(first.sent, true);
    const sent = mail.at(-1).body;
    assert.match(sent.subject, /paid plans open on .+: your founding price/);
    assert.match(sent.text, /30 days' notice/); assert.match(sent.text, /\$6 a month/); assert.match(sent.text, /Nothing is deleted/);
    assert.ok(!/Unsubscribe/.test(sent.text), 'a service notice has no unsubscribe link');
    assert.equal(await email.paidNoticeFor(a), null, 'not sent twice');
    const late = await email.paidNoticeFor(a, { now: paid - 2 * DAY });
    assert.equal(late.kind, 'paid_reminder'); assert.match(mail.at(-1).body.subject, /3 days left/);
    assert.equal(await email.paidNoticeFor(a, { now: paid - DAY }), null, 'the reminder goes once');
    assert.equal(await email.paidNoticeFor(a, { now: paid + DAY }), null, 'nothing after the date');
    assert.equal(mail.length - before, 2);
  } finally { delete process.env.TUBEDESK_RESEND_API_KEY; delete process.env.TUBEDESK_PAID_FROM; }
});

test('checkout gives a founding member the founding coupon on Creator only', async () => {
  const { foundingDiscount } = await import('../src/cloud/billing.js');
  const a = account();
  process.env.TUBEDESK_PAID_FROM = new Date(Date.now() + 30 * DAY).toISOString();
  process.env.TUBEDESK_STRIPE_FOUNDING_COUPON = 'tubedesk_founding';
  try {
    assert.equal(foundingDiscount(a, 'creator'), 'tubedesk_founding');
    assert.equal(foundingDiscount(a, 'agency'), '', 'the founding price is for Creator');
    assert.equal(foundingDiscount({ created_at: new Date(Date.now() + 40 * DAY).toISOString() }, 'creator'), '', 'not for accounts made after the paid date');
    delete process.env.TUBEDESK_STRIPE_FOUNDING_COUPON;
    assert.equal(foundingDiscount(a, 'creator'), '', 'no coupon configured: nothing applied');
  } finally { delete process.env.TUBEDESK_PAID_FROM; delete process.env.TUBEDESK_STRIPE_FOUNDING_COUPON; }
});

test('emails greet a person by first name and a Brand Account or channel name plainly', async () => {
  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  const greet = async extra => { mail.length = 0; const a = account(extra); if (extra.email?.endsWith('plusgoogle.com')) email.setContactEmail(a.id, 'owner@example.com'); await email.sendWelcome(a); return mail.at(-1).body.text.split('\n')[0]; };
  assert.equal(await greet({ name: 'Maya Lopez' }), 'Hi Maya,');
  assert.equal(await greet({ name: 'The Unseen Map' }), 'Hi there,');
  assert.equal(await greet({ name: 'Unseen Map', email: 'unseen-map-1234@pages.plusgoogle.com' }), 'Hi there,');
  assert.equal(await greet({ name: '' }), 'Hi there,');
});

test('every email greeting, the paid notice and the owner test email included, uses a real first name or "Hi there,"', async () => {
  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  const welcome = async name => { mail.length = 0; await email.sendWelcome(account({ name })); return mail.at(-1).body.text.split('\n')[0]; };
  const testMail = async name => { mail.length = 0; await email.sendTestEmail('owner@example.com', { name }); return mail.at(-1).body.text.split('\n')[0]; };
  for (const send of [welcome, testMail]) {
    assert.equal(await send(''), 'Hi there,', 'empty name');
    assert.equal(await send('   '), 'Hi there,', 'blank name');
    assert.equal(await send(undefined), 'Hi there,', 'no name');
    assert.equal(await send('Maya'), 'Hi Maya,', 'one-word name');
    assert.equal(await send('  Maya   Lopez '), 'Hi Maya,', 'extra spaces');
    assert.equal(await send('The Unseen Map'), 'Hi there,', 'channel name starting with The');
    assert.equal(await send('THE UNSEEN MAP'), 'Hi there,', 'The in capitals');
    assert.equal(await send('The'), 'Hi there,', 'just The');
    assert.equal(await send('A Cozy Corner'), 'Hi there,', 'channel name starting with A');
    assert.equal(await send('@unseenmap'), 'Hi there,', 'a handle is not a first name');
    assert.equal(await send('2Minute Recipes'), 'Hi there,', 'a name starting with a digit is a channel');
    assert.equal(await send('José Ortiz'), 'Hi José,', 'accented first names are kept');
  }
  assert.equal(email.greeting({ name: 'Maya Lopez', email: 'x-1@pages.plusgoogle.com' }), 'Hi there,', 'a Brand Account relay address is never greeted by name');
});

test('a new paid plan alerts the admins; Managed also gets its welcome with the invite step, once', async () => {
  process.env.TUBEDESK_RESEND_API_KEY = 're_test_key';
  process.env.TUBEDESK_ADMIN_EMAILS = 'boss@example.com';
  try {
    const a = account();
    const start = mail.length;
    await email.onNewPaidPlan(a, { plan: 'agency' });
    let sent = mail.slice(start);
    assert.equal(sent.length, 1, 'Agency: only the admin alert');
    assert.deepEqual(sent[0].body.to, ['boss@example.com']);
    assert.match(sent[0].body.subject, /New TubeDesk sale: Agency/);
    const b = account();
    const s2 = mail.length;
    await email.onNewPaidPlan(b, { plan: 'managed', quantity: 2 });
    sent = mail.slice(s2);
    assert.equal(sent.length, 2, 'Managed: alert and welcome');
    const welcome = sent.find(m => m.body.to[0] === b.email);
    assert.match(welcome.body.subject, /Welcome to TubeDesk Managed/);
    assert.match(welcome.body.text, /invite salman@llcreativityllc\.com/);
    assert.match(welcome.body.text, /#\/team/);
    assert.match(sent.find(m => m.body.to[0] === 'boss@example.com').body.text, /2 channels/);
    const s3 = mail.length;
    await email.onNewPaidPlan(b, { plan: 'managed' });
    assert.equal(mail.slice(s3).filter(m => m.body.to[0] === b.email).length, 0, 'the welcome is sent once');
  } finally { delete process.env.TUBEDESK_ADMIN_EMAILS; }
});

test('hosted: YouTube autocomplete (an undocumented endpoint) is never called; keyword explore says so plainly', async () => {
  const { suggest, suggestAllowed } = await import('../src/youtube/client.js');
  const { keywordExplore } = await import('../src/services/discovery.js');
  assert.equal(process.env.TUBEDESK_CLOUD, '1');
  assert.equal(suggestAllowed(), false);
  const prev = process.env.YT_SUGGEST_URL;
  process.env.YT_SUGGEST_URL = 'http://127.0.0.1:9/never';
  try {
    const r = await suggest('sourdough');
    assert.equal(r.off, true); assert.equal(r.length, 0);
    const k = await keywordExplore('sourdough');
    assert.match(k.unavailable, /not available in TubeDesk Cloud/);
    assert.equal(k.total, 0);
  } finally { if (prev === undefined) delete process.env.YT_SUGGEST_URL; else process.env.YT_SUGGEST_URL = prev; }
});
