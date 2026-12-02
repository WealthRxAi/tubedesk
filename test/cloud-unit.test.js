// Hosted service building blocks, in one process: retention rules, token encryption, the route allowlist,
// platform settings and the guard against fetching private addresses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cloud-unit-'));
process.env.TUBEDESK_CLOUD = '1';
process.env.TUBEDESK_SECRET_KEY = crypto.randomBytes(32).toString('hex');
process.env.TUBEDESK_YT_API_KEY = 'platform-key';
process.env.TUBEDESK_GOOGLE_CLIENT_ID = 'cid'; process.env.TUBEDESK_GOOGLE_CLIENT_SECRET = 'csecret';

const { db, runAs, getSetting, setSetting, allSettings, dataDir } = await import('../src/db.js');
const fsSvc = fs.readdirSync(new URL('../src/services', import.meta.url)).filter(f => f.endsWith('.js'));
for (const f of fsSvc) await import('../src/services/' + f); // every table exists, as in the running service
const { seal, open, sign, verify } = await import('../src/lib/secretbox.js');
const { saveTokens, getTokens } = await import('../src/youtube/oauth.js');
const { purgeChannel, enforce } = await import('../src/cloud/retention.js');
const { allowed, carriesPath } = await import('../src/cloud/policy.js');
const { assertPublicUrl, _isPrivate } = await import('../src/lib/net-guard.js');
const { aiProvider } = await import('../src/services/ai.js');

const DAY = 86400_000;
const ago = days => new Date(Date.now() - days * DAY).toISOString();
function seedChannel(id, { kind = 'owned', synced = ago(1), tokens = true, videos = 2, fetched = ago(1) } = {}) {
  db.prepare('INSERT INTO channels (id, title, kind, added_at, last_synced) VALUES (?, ?, ?, ?, ?)').run(id, id, kind, ago(90), synced);
  if (tokens && kind === 'owned') saveTokens(id, { access_token: 'a', refresh_token: 'r-' + id, expires_at: Date.now() + 1e6 });
  for (let i = 0; i < videos; i++) {
    const v = `${id}-v${i}`;
    db.prepare('INSERT INTO videos (id, channel_id, title, fetched_at) VALUES (?, ?, ?, ?)').run(v, id, 't', fetched);
    db.prepare("INSERT INTO snapshots (entity_type, entity_id, taken_at, day, views) VALUES ('video', ?, ?, ?, 1)").run(v, ago(1), '2026-01-0' + (i + 1));
    db.prepare('INSERT INTO metadata_history (video_id, field, old_value, new_value, observed_at) VALUES (?, ?, ?, ?, ?)').run(v, 'title', 'a', 'b', ago(1));
    db.prepare("INSERT INTO radar_watch (video_id, channel_id, owner_channel_id, kind, published_at) VALUES (?, ?, ?, 'own', ?)").run(v, id, id, ago(2));
  }
  db.prepare("INSERT INTO snapshots (entity_type, entity_id, taken_at, day, views) VALUES ('channel', ?, ?, '2026-01-01', 1)").run(id, ago(1));
  db.prepare('INSERT INTO alerts (channel_id, kind, title) VALUES (?, ?, ?)').run(id, 'k', 'm');
}
const count = (t, where = '1=1', ...a) => db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE ${where}`).get(...a).c;

test('tokens round-trip through encryption and are unreadable without the key', () => {
  const s = seal({ refresh_token: 'super-secret' });
  assert.match(s, /^enc:v1:/);
  assert.ok(!s.includes('super-secret'));
  assert.deepEqual(open(s), { refresh_token: 'super-secret' });
  assert.notEqual(seal({ a: 1 }), seal({ a: 1 }), 'a fresh nonce every time');
  const tampered = s.slice(0, -4) + (s.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  assert.throws(() => open(tampered));
  assert.deepEqual(open('{"plain":true}'), { plain: true }, 'older plain rows still read');
  assert.ok(verify('state', sign('state')) && !verify('state', sign('other')) && !verify('state', ''));
});

test('platform settings come from the environment and cannot be overwritten', () => runAs('acct_settings1', () => {
  assert.equal(getSetting('yt_api_key'), 'platform-key');
  assert.throws(() => setSetting('yt_api_key', 'x'), /managed by TubeDesk/);
  assert.throws(() => setSetting('ffmpeg_path', '/bin/sh'), /managed by TubeDesk/);
  db.prepare("INSERT INTO settings (key, value) VALUES ('yt_api_key', 'row-in-db')").run(); // even a stray row is ignored
  assert.equal(getSetting('yt_api_key'), 'platform-key');
  const all = allSettings();
  assert.ok(!('yt_api_key' in all) && !('google_client_secret' in all) && !('anthropic_api_key' in all));
  assert.equal(getSetting('yt_quota_limit'), '300');
  assert.equal(aiProvider(), 'none', 'no command-line AI on the server; none until a platform key is set');
  setSetting('default_country', 'GB');
  assert.equal(getSetting('default_country'), 'GB');
}));

test('purging a channel removes every row that belongs to it, and only those', () => runAs('acct_purge001', () => {
  seedChannel('UCkeep'); seedChannel('UCdrop');
  const rows = purgeChannel('UCdrop');
  assert.ok(rows >= 10);
  for (const t of ['videos', 'alerts', 'radar_watch']) assert.equal(count(t, 'channel_id = ?', 'UCdrop'), 0, t);
  assert.equal(count('snapshots', "entity_id LIKE 'UCdrop%'"), 0);
  assert.equal(count('metadata_history', "video_id LIKE 'UCdrop%'"), 0);
  assert.equal(count('channels', 'id = ?', 'UCdrop'), 0);
  assert.equal(count('videos', 'channel_id = ?', 'UCkeep'), 2);
  assert.equal(count('snapshots', "entity_id LIKE 'UCkeep%'"), 3);
  assert.ok(getTokens('UCkeep').refresh_token);
}));

test('retention: fresh data stays', () => runAs('acct_fresh001', () => {
  seedChannel('UCfresh'); seedChannel('UCcomp', { kind: 'competitor' });
  const r = enforce();
  assert.deepEqual([r.revokedChannels, r.staleChannels, r.staleOwnedRefilled, r.staleVideos], [[], [], [], 0]);
  assert.equal(count('videos'), 4);
}));

test('retention: a channel Google access was revoked for is purged within 7 days', () => runAs('acct_revoke01', () => {
  seedChannel('UCrecent'); seedChannel('UCold');
  setSetting('oauth_broken_UCrecent', JSON.stringify({ at: ago(2), error: 'invalid_grant' }));
  setSetting('oauth_broken_UCold', JSON.stringify({ at: ago(6.2), error: 'invalid_grant' }));
  const r = enforce();
  assert.deepEqual(r.revokedChannels, ['UCold']);
  assert.equal(count('channels', "id = 'UCold'"), 0);
  assert.equal(count('videos', "channel_id = 'UCold'"), 0);
  assert.equal(count('channels', "id = 'UCrecent'"), 1, 'still inside the 7 days: the owner can sign in again');
  assert.equal(getSetting('oauth_broken_UCold'), null);
}));

test('retention: an owned channel with no sign-in left is purged', () => runAs('acct_notoken1', () => {
  seedChannel('UCnotoken', { tokens: false, synced: ago(8) });
  assert.deepEqual(enforce().revokedChannels, ['UCnotoken']);
  assert.equal(count('channels'), 0);
}));

test('retention: data not refreshed for 30 days is deleted', () => runAs('acct_stale001', () => {
  seedChannel('UCcompOld', { kind: 'competitor', synced: ago(31), fetched: ago(31) });
  seedChannel('UCownedOld', { synced: ago(31), fetched: ago(31) });
  seedChannel('UCok', { videos: 1 });
  db.prepare('INSERT INTO videos (id, channel_id, title, fetched_at) VALUES (?, ?, ?, ?)').run('UCok-deep', 'UCok', 'old upload beyond the sync window', ago(40));
  db.prepare('INSERT INTO api_cache (key, value, expires_at) VALUES (?, ?, ?), (?, ?, ?)').run('old', '{}', Date.now() - 1000, 'live', '{}', Date.now() + 60_000);
  const thumbs = path.join(dataDir(), 'thumbs'); fs.mkdirSync(path.join(thumbs, 'maker'), { recursive: true });
  fs.writeFileSync(path.join(thumbs, 'old.jpg'), 'x'); fs.utimesSync(path.join(thumbs, 'old.jpg'), new Date(Date.now() - 31 * DAY), new Date(Date.now() - 31 * DAY));
  fs.writeFileSync(path.join(thumbs, 'new.jpg'), 'x'); fs.writeFileSync(path.join(thumbs, 'maker', 'mine.jpg'), 'x');
  fs.utimesSync(path.join(thumbs, 'maker', 'mine.jpg'), new Date(Date.now() - 90 * DAY), new Date(Date.now() - 90 * DAY));
  const r = enforce();
  assert.deepEqual(r.staleChannels, ['UCcompOld']);
  assert.deepEqual(r.staleOwnedRefilled, ['UCownedOld']);
  assert.equal(count('channels', "id = 'UCcompOld'"), 0);
  assert.equal(count('videos', "channel_id = 'UCownedOld'"), 0, 'stale stored data is gone');
  assert.equal(count('channels', "id = 'UCownedOld'"), 1, 'the connection stays so the next sync refills it');
  assert.ok(getTokens('UCownedOld').refresh_token);
  assert.equal(count('videos', "id = 'UCok-deep'"), 0);
  assert.equal(count('videos', "id = 'UCok-v0'"), 1);
  assert.equal(r.cacheRows, 1); assert.equal(count('api_cache'), 1);
  assert.equal(r.files, 1);
  assert.ok(fs.existsSync(path.join(thumbs, 'new.jpg')) && fs.existsSync(path.join(thumbs, 'maker', 'mine.jpg')), "the customer's own images are kept");
}));

test('the hosted allowlist: read and analysis routes in, machine and file routes out', () => {
  for (const [m, p] of [['GET', '/channels'], ['GET', '/analytics/UCx/overview'], ['GET', '/keywords/explore'], ['POST', '/packaging/title/analyze'], ['POST', '/coach/UCx/ask'],
    ['GET', '/index'], ['GET', '/shorts/UCx'], ['PUT', '/config'], ['GET', '/tools'], ['POST', '/bulk/preview'], ['GET', '/channels/UCx/videos/']]) assert.equal(allowed(m, p), true, `${m} ${p}`);
  for (const [m, p] of [['GET', '/settings'], ['POST', '/render'], ['POST', '/media/frame'], ['POST', '/publish/youtube'], ['POST', '/system/restart'], ['GET', '/backups'],
    ['POST', '/tools/make_shorts'], ['POST', '/shorts/make/abc'], ['POST', '/index/crawl'], ['POST', '/packaging/thumbnail/upload'], ['GET', '/remote/status'], ['GET', '/channelsx'],
    ['POST', '/social/tiktok/connect'], ['GET', '/jobs'], ['POST', '/sources/match'], ['HEAD', '/channels/UCx/backup'], ['GET', '/'], ['GET', '/phone']]) assert.equal(allowed(m, p), false, `${m} ${p}`);
  assert.equal(carriesPath({ title: 'x' }), false);
  assert.equal(carriesPath({ file: '/etc/passwd' }), 'file');
  assert.equal(carriesPath({ a: { b: [{ output: 'x.mp4' }] } }), 'output');
  assert.equal(carriesPath({ file: '' }), false);
});

test('only public https addresses may be fetched', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) assert.equal(_isPrivate(ip), true, ip);
  for (const ip of ['8.8.8.8', '142.250.72.14', '2607:f8b0:4005:80a::200e']) assert.equal(_isPrivate(ip), false, ip);
  await assert.rejects(assertPublicUrl('http://example.com/a.jpg'), /Only https/);
  await assert.rejects(assertPublicUrl('https://127.0.0.1/a.jpg'), /cannot be fetched/);
  await assert.rejects(assertPublicUrl('https://[::1]/a.jpg'), /cannot be fetched/);
  await assert.rejects(assertPublicUrl('https://169.254.169.254/latest/meta-data'), /cannot be fetched/);
  await assert.rejects(assertPublicUrl('file:///etc/passwd'), /Only https/);
  await assert.rejects(assertPublicUrl('not a url'), /Not a valid URL/);
  assert.equal(await assertPublicUrl('https://8.8.8.8/x.jpg'), 'https://8.8.8.8/x.jpg');
});

test('scheduled jobs run once per account, and one account failing does not stop the rest', async () => {
  const control = await import('../src/cloud/control.js');
  const { forEachAccount, JOBS } = await import('../src/cloud/scheduler.js');
  const a = control.findOrCreateAccount({ sub: 'job-a', email: 'a@example.com' }).account;
  const b = control.findOrCreateAccount({ sub: 'job-b', email: 'b@example.com' }).account;
  const c = control.findOrCreateAccount({ sub: 'job-c', email: 'c@example.com' }).account;
  assert.equal(control.findOrCreateAccount({ sub: 'job-a', email: 'new@example.com' }).account.id, a.id, 'same Google identity, same account');
  const seen = [];
  const r = await forEachAccount('test', async acct => {
    if (acct.id === b.id) throw new Error('boom');
    await new Promise(res => setTimeout(res, 5));
    setSetting('job_marker', acct.id); seen.push([acct.id, getSetting('job_marker')]);
  });
  assert.equal(r.accounts, 3); assert.equal(r.failed, 1);
  assert.deepEqual(seen, [[a.id, a.id], [c.id, c.id]]);
  runAs(a.id, () => { seedChannel('UCjob', { kind: 'competitor', synced: ago(40), fetched: ago(40) }); });
  const ret = await JOBS.retention();
  assert.equal(ret.failed, 0);
  runAs(a.id, () => assert.equal(count('channels'), 0));
  const s = control.createSession(a.id, 'ua');
  assert.equal(control.sessionAccount(s.token).id, a.id);
  assert.equal(control.sessionAccount(s.token + 'x'), null);
  control.deleteAccount(a.id);
  assert.equal(control.sessionAccount(s.token), null);
  assert.equal(fs.existsSync(path.join(process.env.TUBEDESK_DATA_DIR, 'accounts', a.id)), false);
});
