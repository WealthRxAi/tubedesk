import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ttq-'));
const { db, setSetting } = await import('../src/db.js');
await import('../src/services/publish.js'); // creates publish_jobs
const q = await import('../src/services/tiktok-queue.js');

const dir = process.env.TUBEDESK_DATA_DIR;
const reel = path.join(dir, 'reel.mp4'); fs.writeFileSync(reel, 'x');
const yt = path.join(dir, 'short.mp4'); fs.writeFileSync(yt, 'y');
const job = (id, platform, file, params, status = 'done') => db.prepare(`INSERT INTO publish_jobs(id, platform, status, file, title, params_json, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
  .run(id, platform, status, file, 'Title ' + id, JSON.stringify(params), new Date(Date.now() + 1000).toISOString());

test('queues finished single-video publishes once, skips carousels and failures', () => {
  setSetting('tt_crosspost_since', new Date(Date.now() - 60_000).toISOString());
  setSetting('tt_browser_map', 'kreogrid.ai=KreoGridAi@dev-1, UCabc=OtherHandle');
  job('j1', 'instagram', reel, { kind: 'reel', files: [reel], videoFlags: [true], caption: 'IG caption #a', accountName: 'kreogrid.ai' });
  job('j2', 'instagram', reel, { kind: 'carousel', files: [reel, yt], videoFlags: [true, true], caption: 'c', accountName: 'kreogrid.ai' });
  job('j3', 'youtube', yt, { channelId: 'UCabc', description: 'line one\nhttps://x.y\nline two', tags: ['shorts', 'faceless yt'] });
  job('j4', 'instagram', yt, { kind: 'reel', files: [yt], caption: 'same file as j3', accountName: 'kreogrid.ai' });
  job('j5', 'instagram', reel, { kind: 'reel', files: [reel], caption: 'x', accountName: 'kreogrid.ai' }, 'failed');
  const pending = q.list({ status: 'pending' });
  assert.equal(pending.length, 2);
  const ig = pending.find(p => p.source_job === 'j1');
  assert.equal(ig.caption, 'IG caption #a');
  assert.equal(ig.tiktok_handle, 'KreoGridAi');
  assert.equal(ig.chrome_device_id, 'dev-1');
  const y = pending.find(p => p.source_job === 'j3');
  assert.equal(y.caption, 'Title j3\nline one\nline two\n#shorts #facelessyt');
  assert.equal(y.tiktok_handle, 'OtherHandle');
  assert.equal(q.list({ status: 'skipped' }).length, 1); // j4 reuses j3's file
  assert.equal(q.list({ status: 'pending' }).length, 2); // second sweep adds nothing
});

test('mark moves an item through posting to done; bad status refused', () => {
  const it = q.list({ status: 'pending' })[0];
  assert.equal(q.mark(it.id, { status: 'posting' }).attempts, 1);
  const done = q.mark(it.id, { status: 'done', url: 'https://www.tiktok.com/@KreoGridAi' });
  assert.equal(done.status, 'done'); assert.equal(done.via, 'browser'); assert.ok(done.posted_at);
  assert.throws(() => q.mark(it.id, { status: 'nope' }));
});

test('manual add records a post made outside the queue; off switch stops queueing', () => {
  const m = q.add({ file: reel, caption: 'manual', brand: 'kreogrid.ai', status: 'done', url: 'u' });
  assert.equal(m.status, 'done');
  setSetting('tt_crosspost', '0');
  job('j6', 'instagram', path.join(dir, 'reel.mp4'), { kind: 'reel', files: [reel], accountName: 'kreogrid.ai' });
  assert.equal(q.sweep(), 0);
  assert.equal(q.summary().enabled, false);
});
