// Hosted uploads, Shorts and thumbnails: the customer's file stays inside their account folder, plans and monthly
// limits apply, and nothing is posted to YouTube unless the server has that switched on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { boot } from './hosted-harness.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FFMPEG = ['/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg'].find(f => fs.existsSync(f));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-media-'));
const SRC = path.join(TMP, 'talk.mp4'), SILENT = path.join(TMP, 'silent.mp4'), MODEL = path.join(TMP, 'ggml-test.bin');
let s, CH, VIDEO, accountDir;
const setPlan = plan => { const c = new Database(path.join(s.dataDir, 'control.sqlite')); c.prepare('UPDATE accounts SET plan = ?').run(plan); c.close(); };
const put = (file, q, headers = {}) => fetch(`${s.base}/api/uploads?${new URLSearchParams(q)}`, { method: 'PUT', headers: { cookie: s.cookie, origin: s.base, 'content-type': 'application/octet-stream', ...headers }, body: fs.readFileSync(file) });

before(async () => {
  fs.writeFileSync(MODEL, 'x');
  if (FFMPEG) {
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=64', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=64', '-shortest', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-c:a', 'aac', SRC]);
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=8', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', SILENT]);
  }
  s = await boot(7000 + Math.floor(Math.random() * 150), { TUBEDESK_WHISPER_PATH: path.join(ROOT, 'test', 'fake-whisper.mjs'), TUBEDESK_WHISPER_MODEL: MODEL, TUBEDESK_SHORTS_CREATOR: '1' });
  for (let i = 0; i < 60; i++) { const me = await s.call('/api/me'); CH = me.channels?.[0]?.id; const v = CH && await s.call(`/api/channels/${CH}/videos?format=long&limit=5`); VIDEO = v?.videos?.[0]?.id; if (VIDEO) break; await new Promise(r => setTimeout(r, 250)); }
  accountDir = path.join(s.dataDir, 'accounts', fs.readdirSync(path.join(s.dataDir, 'accounts'))[0]);
});
after(() => { s?.stop(); fs.rmSync(TMP, { recursive: true, force: true }); });

test('uploads need a paid plan, a signed-in account and a real video', { skip: !FFMPEG }, async () => {
  assert.ok(VIDEO, 'the test channel has a long video');
  assert.equal((await fetch(`${s.base}/api/uploads?videoId=${VIDEO}&name=a.mp4`, { method: 'PUT', headers: { origin: s.base }, body: 'x' })).status, 401);
  let r = await put(SRC, { videoId: VIDEO, name: 'talk.mp4' });
  assert.equal(r.status, 402); assert.match((await r.json()).error, /Creator plan/);
  setPlan('creator');
  r = await put(SRC, { videoId: 'not-a-video', name: 'talk.mp4' }); assert.equal(r.status, 404);
  r = await put(SRC, { videoId: VIDEO, name: 'talk.exe' }); assert.equal(r.status, 415);
  fs.writeFileSync(path.join(TMP, 'fake.mp4'), 'this is not a video at all, just text '.repeat(50));
  r = await put(path.join(TMP, 'fake.mp4'), { videoId: VIDEO, name: 'fake.mp4' }); assert.equal(r.status, 415); assert.match((await r.json()).error, /does not play as a video/);
  r = await put(SILENT, { videoId: VIDEO, name: 'silent.mp4' }); assert.equal(r.status, 415); assert.match((await r.json()).error, /no sound/);
  assert.deepEqual(fs.readdirSync(path.join(accountDir, 'uploads')), [], 'refused files are not kept');
});

test('an upload is stored under a name the server chose, inside the account folder', { skip: !FFMPEG }, async () => {
  const r = await put(SRC, { videoId: VIDEO, name: '../../../etc/passwd.mp4' });
  assert.equal(r.status, 200);
  const up = await r.json();
  assert.equal(up.videoId, VIDEO); assert.equal(up.name, 'passwd.mp4'); assert.ok(up.duration > 60);
  const files = fs.readdirSync(path.join(accountDir, 'uploads'));
  assert.equal(files.length, 1); assert.match(files[0], /^[0-9a-f]{18}\.mp4$/);
  const listed = await s.call('/api/uploads');
  assert.equal(listed.uploads.length, 1); assert.ok(!JSON.stringify(listed).includes(accountDir), 'no server path in the answer');
  // a second upload for the same video replaces the first
  assert.equal((await put(SRC, { videoId: VIDEO, name: 'again.mp4' })).status, 200);
  assert.equal(fs.readdirSync(path.join(accountDir, 'uploads')).length, 1);
});

test('requests that name a server file are still refused', async () => {
  for (const [p, body] of [['/api/media/thumbnails', { file: '/etc/passwd', videoId: VIDEO }], ['/api/packaging/thumbnail/set', { imagePath: '/etc/passwd', videoId: VIDEO, channelId: CH }], ['/api/shorts/make/' + VIDEO, { source: '/etc/passwd' }]]) {
    const r = await s.call(p, { method: 'POST', body }); assert.match(r.error, /names a file on the server/, p);
  }
  assert.match((await s.call('/api/media/thumbnails/compose', { method: 'POST', body: { headline: 'x' } })).error, /Not available/);
  assert.match((await s.call('/api/packaging/thumbnail/set', { method: 'POST', body: { setId: 'nope', n: 0, videoId: VIDEO, channelId: CH } })).error, /Choose one of the thumbnails/);
});

test('Shorts are cut from the upload with no AI on the server, and are not posted', { skip: !FFMPEG }, async () => {
  const started = await s.call(`/api/shorts/make/${VIDEO}`, { method: 'POST', body: { count: 2, autoPublish: true } });
  assert.equal(started.started, true, JSON.stringify(started));
  let job;
  for (let i = 0; i < 240; i++) { job = await s.call(`/api/shorts/job/${VIDEO}`); if (!job.running && job.step) break; await new Promise(r => setTimeout(r, 500)); }
  assert.equal(job.error, null); assert.equal(job.step, 'done'); assert.equal(job.clips, 2);
  const clips = await s.call(`/api/shorts/${CH}`);
  assert.equal(clips.length, 2);
  for (const c of clips) {
    assert.equal(c.status, 'ready'); assert.equal(c.queue.length, 0, 'nothing was queued for posting');
    assert.ok(c.end - c.start >= 15 && c.end - c.start <= 58.5);
    const f = await fetch(s.base + c.url, { headers: { cookie: s.cookie } });
    assert.equal(f.status, 200); assert.match(f.headers.get('content-type'), /video\/mp4/);
    assert.equal((await fetch(s.base + c.url)).status, 401, 'a Short is served only to its account');
  }
  const post = await s.call(`/api/shorts/clip/${clips[0].id}/schedule`, { method: 'POST', body: {} });
  assert.match(post.error, /not switched on yet/);
  // the plan's monthly count (set to 1 for this test) is used up
  const again = await s.call(`/api/shorts/make/${VIDEO}`, { method: 'POST', body: { force: true } });
  assert.match(again.error, /this month/);
  assert.equal((await s.call('/api/me')).usage.shorts, 1);
});

test('thumbnails are made from frames of the upload and served only to the account', { skip: !FFMPEG }, async () => {
  const set = await s.call('/api/media/thumbnails', { method: 'POST', body: { videoId: VIDEO, headlines: ['Five year rule'], frames: 2 } });
  assert.ok(set.id, JSON.stringify(set).slice(0, 300)); assert.ok(set.candidates.length >= 2);
  const img = await fetch(`${s.base}/api/media/thumbnails/${set.id}/file/0`, { headers: { cookie: s.cookie } });
  assert.equal(img.status, 200); assert.match(img.headers.get('content-type'), /image\//);
  assert.equal((await fetch(`${s.base}/api/media/thumbnails/${set.id}/file/0`)).status, 401);
  // using one on YouTube keeps the image that was there, so the change can be put back once
  const none = await s.call('/api/packaging/thumbnail/restore', { method: 'POST', body: { channelId: CH, videoId: VIDEO } });
  assert.match(none.error, /no copy of the earlier thumbnail/);
  const used = await s.call('/api/packaging/thumbnail/set', { method: 'POST', body: { channelId: CH, videoId: VIDEO, setId: set.id, n: 0 } });
  assert.ok(!used.error, JSON.stringify(used));
  assert.equal(fs.readdirSync(path.join(accountDir, 'thumbs', 'previous')).length, 1);
  const back = await s.call('/api/packaging/thumbnail/restore', { method: 'POST', body: { channelId: CH, videoId: VIDEO } });
  assert.equal(back.restored, true, JSON.stringify(back));
  const changes = await s.call('/api/changes');
  assert.ok(JSON.stringify(changes).toLowerCase().includes('thumbnail'), 'thumbnail changes are in the change log');
});

test('a connected AI app can read the transcript and choose the moments', { skip: !FFMPEG }, async () => {
  const c = new Database(path.join(s.dataDir, 'control.sqlite')); c.prepare("DELETE FROM usage").run(); c.close();
  const t = await s.call(`/api/transcripts/${VIDEO}`, { method: 'POST', body: {} });
  assert.equal(t.source, 'whisper'); assert.ok(t.words.length > 100);
  const r = await s.call(`/api/shorts/make/${VIDEO}?wait=1`, { method: 'POST', body: { force: true, count: 1, moments: [{ start: 20, end: 42, title: 'The one exception nobody mentions', hookText: 'One exception' }] } });
  assert.equal(r.clips.length, 1, JSON.stringify(r).slice(0, 300));
  assert.equal(r.clips[0].title, 'The one exception nobody mentions');
  assert.ok(Math.abs(r.clips[0].start - 20) < 1 && Math.abs(r.clips[0].end - 42) < 1);
});

test('uploads on the Free plan stop; deleting an upload removes the file', { skip: !FFMPEG }, async () => {
  const { uploads } = await s.call('/api/uploads');
  assert.equal((await s.call(`/api/uploads/${uploads[0].id}`, { method: 'DELETE' })).deleted, true);
  assert.deepEqual(fs.readdirSync(path.join(accountDir, 'uploads')), []);
  { const c = new Database(path.join(s.dataDir, 'control.sqlite')); c.prepare('DELETE FROM usage').run(); c.close(); }
  assert.match((await s.call(`/api/shorts/make/${VIDEO}`, { method: 'POST', body: { force: true } })).error, /Upload the original video file/);
  setPlan('free');
  assert.match((await s.call(`/api/shorts/make/${VIDEO}`, { method: 'POST', body: {} })).error, /Creator plan/);
});
