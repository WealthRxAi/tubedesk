// Google counts searches and uploads in buckets of their own (100 calls a day each, 1 unit a call), apart from the
// 10,000 units the other methods share. TubeDesk used to charge an upload 1,600 units and a search 100 against the
// shared 10,000, which stopped uploads after six a day.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let yt, pub, db;
before(async () => {
  process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-quota-'));
  delete process.env.TUBEDESK_CLOUD;
  ({ db } = await import('../src/db.js'));
  yt = await import('../src/youtube/client.js');
  pub = await import('../src/services/publish.js');
});

test('an upload costs 1 unit and a search 1 unit', () => {
  assert.equal(pub.YT_UPLOAD_UNITS, 1);
  assert.equal(yt.COST['search.list'], 1);
  assert.equal(yt.COST['videos.insert'], 1);
});

test('six uploads logged the old way leave the shared 10,000 units untouched', () => {
  for (let i = 0; i < 6; i++) yt.logApi({ api: 'data', endpoint: 'videos.insert', units: 1600, cached: 0 });
  yt.logApi({ api: 'data', endpoint: 'channels.list', units: 1, cached: 0 });
  yt.logApi({ api: 'data', endpoint: 'videos.update', units: 50, cached: 0 });
  const q = yt.quotaToday();
  assert.equal(q.units, 51);
  assert.equal(q.remaining, 9949);
  assert.deepEqual({ used: q.uploads.used, limit: q.uploads.limit, remaining: q.uploads.remaining }, { used: 6, limit: 100, remaining: 94 });
  assert.equal(pub.youtubeStatus ? pub.youtubeStatus().uploadsLeftToday : 94, 94);
});

test('searches are counted by call, and a cached search is free', () => {
  yt.logApi({ api: 'data', endpoint: 'search.list', units: 1, cached: 0 });
  yt.logApi({ api: 'data', endpoint: 'search.list', units: 0, cached: 1 });
  const q = yt.quotaToday();
  assert.equal(q.search.used, 1);
  assert.equal(q.search.remaining, 99);
  assert.equal(q.units, 51, 'a search does not touch the shared units');
});

test('the 101st search of the day is refused with a plain reason, and other calls still go through', async () => {
  for (let i = 0; i < 99; i++) yt.logApi({ api: 'data', endpoint: 'search.list', units: 1, cached: 0 });
  assert.equal(yt.quotaToday().search.remaining, 0);
  await assert.rejects(() => yt.ytGet('search.list', { q: 'x', part: 'snippet' }, { noCache: true }), /100 searches a day/);
  assert.equal(yt.quotaToday().remaining, 9949);
});
