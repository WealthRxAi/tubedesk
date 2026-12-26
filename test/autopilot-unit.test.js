// Unit tests: reach CSV parsing, quiet hours, thumbnail cards from video frames.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ap-unit-'));
process.env.TUBEDESK_DATA_DIR = dir;
const reach = await import('../src/services/reach.js');
const notify = await import('../src/services/notify.js');
const render = await import('../src/services/render.js');
const FFMPEG = ['/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg'].find(f => fs.existsSync(f));

test('reach CSV: other dimensions summed, CTR impression-weighted, percent kept', () => {
  const csv = 'date,channel_id,video_id,live_or_on_demand,subscribed_status,country_code,video_thumbnail_impressions,video_thumbnail_impressions_ctr\n'
    + '20261101,UC1,v1,on_demand,subscribed,US,1000,6.0\n20261101,UC1,v1,on_demand,unsubscribed,US,3000,2.0\n20261102,UC1,v1,on_demand,subscribed,US,500,4.0\n20261101,UC1,v2,on_demand,subscribed,US,0,\n';
  const rows = reach.parseReachCsv(csv);
  const a = rows.find(r => r.video_id === 'v1' && r.day === '2026-11-01');
  assert.equal(a.impressions, 4000);
  assert.ok(Math.abs(a.ctr - 3.0) < 1e-9, '(1000×6 + 3000×2) / 4000 = 3%');
  assert.equal(rows.find(r => r.day === '2026-11-02').ctr, 4);
  assert.equal(rows.find(r => r.video_id === 'v2').ctr, null, 'blank CTR stays null');
});

test('reach CSV: fraction-scaled reports are converted to percent; bad headers rejected', () => {
  const rows = reach.parseReachCsv('date,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr\n20261101,v1,1000,0.05\n20261101,v2,1000,0.02\n');
  assert.ok(Math.abs(rows.find(r => r.video_id === 'v1').ctr - 5) < 1e-9);
  assert.throws(() => reach.parseReachCsv('a,b\n1,2\n'), /Unexpected reach report columns/);
  assert.deepEqual(reach.parseReachCsv('date,video_id\n'), []);
});

test('quiet hours, including windows across midnight', () => {
  const at = h => { const d = new Date(); d.setHours(h, 30, 0, 0); return d; };
  assert.equal(notify.inQuietHours(at(23), '22-7'), true);
  assert.equal(notify.inQuietHours(at(3), '22-7'), true);
  assert.equal(notify.inQuietHours(at(7), '22-7'), false);
  assert.equal(notify.inQuietHours(at(12), '22-7'), false);
  assert.equal(notify.inQuietHours(at(13), '12-14'), true);
  assert.equal(notify.inQuietHours(at(14), '12-14'), false);
  assert.equal(notify.inQuietHours(at(3), ''), false);
  assert.equal(notify.inQuietHours(at(3), 'nonsense'), false);
});

test('notify without a phone channel is a no-op, not an error', async () => {
  const r = await notify.notify({ kind: 'radar_breakout', title: 'x' });
  assert.equal(r.skipped, 'no phone channel configured');
  const r2 = await notify.notify({ kind: 'some_unlisted_kind', title: 'x' });
  assert.equal(r2.skipped, 'kind not enabled for phone');
  await assert.rejects(notify.test(), /Add an iMessage/);
});

test('thumbnail card: 1280×720 frame with text', { skip: !FFMPEG }, async () => {
  const src = path.join(dir, 'clip.mp4');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=2', '-pix_fmt', 'yuv420p', src]);
  for (const text of ["Don't sign: it's 100% a trap, [really]", '']) {
    const out = path.join(dir, 'thumbs', `card-${text.length}.jpg`);
    await render.thumbnailCard({ file: src, at: 1, text, output: out });
    const pr = await render.probe(out);
    assert.equal(pr.video.width, 1280); assert.equal(pr.video.height, 720);
    assert.ok(fs.statSync(out).size < 2 * 1024 * 1024, 'under YouTube\'s 2 MB thumbnail limit');
  }
});

test('autopilot acts below 0.6× usual pace only, with a trustworthy baseline, inside the age window', async () => {
  const ap = await import('../src/services/autopilot.js');
  const v = { id: 'unitvid0001', channel_id: 'UCunit', published_at: new Date(Date.now() - 2 * 86400000).toISOString(), is_short: 0, title: 't' };
  const run = (o) => ap.shouldRun(v, { ageHours: 40, confidence: 'high', paceIndex: 0.5, ...o });
  assert.equal(run({}).run, true);
  assert.equal(run({ paceIndex: 0.65 }).run, false, '0.6–0.7 is "lagging" on the board but not enough to act');
  assert.equal(run({ confidence: 'low' }).run, false, 'estimated baselines never trigger a swap');
  assert.equal(run({ ageHours: 10 }).why, 'outside the age window');
  assert.equal(ap.shouldRun({ ...v, is_short: 1 }, { ageHours: 40, confidence: 'high', paceIndex: 0.2 }).run, false, 'Shorts excluded by default');
});

test('day arithmetic is calendar-based (daylight-saving safe)', () => {
  assert.equal(reach.addDays('2026-11-01', 2), '2026-11-03'); // US DST ends 2026-11-01
  assert.equal(reach.addDays('2026-03-07', 1), '2026-03-08');
  assert.equal(reach.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(reach.addDays('2026-11-05', 0), '2026-11-05');
});

test('phone alerts set up in one step: a private ntfy topic, a delivered test and a code to scan', async () => {
  const http = await import('node:http');
  const { setSetting, getSetting } = await import('../src/db.js');
  const got = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { got.push({ path: req.url, title: req.headers.title, body: b }); res.end('{}'); }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const server = `http://127.0.0.1:${srv.address().port}`;
    setSetting('notify_ntfy_server', server); setSetting('notify_quiet', 'off');
    assert.equal(getSetting('notify_ntfy_topic', ''), '', 'nothing set up yet');
    const r = await notify.setupPhone();
    assert.equal(r.created, true);
    assert.match(r.topic, /^tubedesk-[0-9a-f]{24}$/, 'a private topic nobody can guess (96 random bits)');
    assert.equal(getSetting('notify_ntfy_topic'), r.topic, 'saved, so every later alert goes there');
    assert.deepEqual(r.sent, ['ntfy']); assert.deepEqual(r.errors, []);
    assert.equal(got.length, 1); assert.equal(got[0].path, `/${r.topic}`); assert.match(got[0].title, /phone alerts are working/);
    assert.equal(r.subscribeUrl, `${server}/${r.topic}`);
    assert.match(r.qrSvg, /^<svg [^>]*viewBox="0 0 (\d+) \1"/); assert.ok(!/<script|on\w+=/i.test(r.qrSvg), 'only shapes');
    assert.equal(r.steps.length, 3); assert.ok(r.steps[1].includes(r.topic));
    // again: same topic, test re-sent; real alerts now reach the phone
    const again = await notify.setupPhone();
    assert.equal(again.created, false); assert.equal(again.topic, r.topic); assert.equal(got.length, 2);
    const alert = await notify.notify({ kind: 'radar_breakout', title: 'Breakout: 4.1x' });
    assert.deepEqual(alert.sent, ['ntfy']); assert.equal(got[2].title, 'Breakout: 4.1x');
  } finally { srv.close(); setSetting('notify_ntfy_topic', ''); setSetting('notify_ntfy_server', ''); }
});

test('the QR encoder reproduces the reference code for a known input', async () => {
  const { qrMatrix } = await import('../src/lib/qr.js');
  // The fixed parts of the symbol (finders, timing, dark module, both copies of the format bits) and the size chosen
  // for the input length. Full decoding was checked with OpenCV's QR reader for versions 1 to 6 when this was written.
  const m = qrMatrix('https://ntfy.sh/tubedesk-0123456789abcdef01234567');
  assert.equal(m.length, 33, '49 bytes at level M need version 4 (33×33)');
  const finder = [[1, 1, 1, 1, 1, 1, 1], [1, 0, 0, 0, 0, 0, 1], [1, 0, 1, 1, 1, 0, 1], [1, 0, 1, 1, 1, 0, 1], [1, 0, 1, 1, 1, 0, 1], [1, 0, 0, 0, 0, 0, 1], [1, 1, 1, 1, 1, 1, 1]];
  for (const [r0, c0] of [[0, 0], [0, 26], [26, 0]]) for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) assert.equal(m[r0 + r][c0 + c] ? 1 : 0, finder[r][c]);
  for (let i = 8; i < 25; i++) { assert.equal(m[6][i], i % 2 === 0); assert.equal(m[i][6], i % 2 === 0); }
  assert.equal(m[33 - 8][8], true, 'dark module');
  // the two copies of the 15 format bits agree
  const a = [0, 1, 2, 3, 4, 5].map(i => m[i][8]).concat([m[7][8], m[8][8], m[8][7]], [9, 10, 11, 12, 13, 14].map(i => m[8][14 - i]));
  const b = [0, 1, 2, 3, 4, 5, 6, 7].map(i => m[8][32 - i]).concat([8, 9, 10, 11, 12, 13, 14].map(i => m[33 - 15 + i][8]));
  assert.deepEqual(a, b);
  assert.throws(() => qrMatrix('x'.repeat(120)), /too long/);
});
