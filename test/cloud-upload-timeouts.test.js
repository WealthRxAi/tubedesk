// Large video uploads on ordinary connections: the hosted server used to cut any request whose body took longer
// than Node's default 300 s to arrive, which a file over ~15 MB does below 0.4 Mbit/s of upload. Here the general
// request deadline is shortened to 1.5 s so the same rule can be seen quickly: an upload that trickles in over
// longer than that must still arrive whole, a stalled upload and a slow ordinary request must still be closed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import Database from 'better-sqlite3';
import { boot } from './hosted-harness.mjs';

let s, VIDEO;
const sleep = ms => new Promise(r => setTimeout(r, ms));
before(async () => {
  s = await boot(7150 + Math.floor(Math.random() * 100), { TUBEDESK_REQUEST_TIMEOUT_MS: '1500', TUBEDESK_UPLOAD_STALL_MS: '1200' });
  for (let i = 0; i < 60; i++) { const me = await s.call('/api/me'); const ch = me.channels?.[0]?.id; const v = ch && await s.call(`/api/channels/${ch}/videos?format=long&limit=5`); VIDEO = v?.videos?.[0]?.id; if (VIDEO) break; await sleep(250); }
  const c = new Database(path.join(s.dataDir, 'control.sqlite')); c.prepare('UPDATE accounts SET plan = ?').run('creator'); c.close();
});
after(() => s?.stop());

/** Send `chunks` pieces of `size` bytes, `gapMs` apart; resolve with the status, or 'closed' if the server hung up. */
function slowRequest({ method, pathname, headers, chunks, size, gapMs, first = Buffer.alloc(0) }) {
  const u = new URL(s.base + pathname);
  const length = first.length + chunks * size;
  return new Promise(resolve => {
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: { cookie: s.cookie, origin: s.base, 'content-length': String(length), ...headers } }, res => {
      let body = ''; res.on('data', d => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    let done = false; const closed = () => { if (!done) { done = true; resolve({ status: 'closed' }); } };
    req.on('error', closed); req.on('close', () => setTimeout(closed, 50));
    (async () => {
      if (first.length) req.write(first);
      for (let i = 0; i < chunks; i++) { await sleep(gapMs); if (req.destroyed) return; req.write(Buffer.alloc(size, 0x20)); }
      req.end();
    })();
  });
}
// 16 bytes that pass the container check (an mp4 "ftyp" box); the rest is not a playable video, so a body that
// arrives whole is answered 415 "does not play as a video". A body cut off on the way never gets an answer.
const MP4_HEAD = Buffer.from('000000186674797069736f6d00000200', 'hex');

test('an upload that takes longer than the ordinary request deadline still arrives whole', async () => {
  assert.ok(VIDEO, 'the test channel has a long video');
  const t0 = Date.now();
  const r = await slowRequest({ method: 'PUT', pathname: `/api/uploads?videoId=${VIDEO}&name=big.mp4`, headers: { 'content-type': 'application/octet-stream' }, first: MP4_HEAD, chunks: 8, size: 64 * 1024, gapMs: 500 });
  assert.ok(Date.now() - t0 > 3500, 'the upload really took longer than the 1.5 s deadline');
  assert.equal(r.status, 415, `the server read the whole file and judged it (got ${r.status})`);
  assert.match(JSON.parse(r.body).error, /does not play as a video/);
});

test('an upload that stops sending is closed after the stall time', async () => {
  const t0 = Date.now();
  const r = await slowRequest({ method: 'PUT', pathname: `/api/uploads?videoId=${VIDEO}&name=stuck.mp4`, headers: { 'content-type': 'application/octet-stream' }, first: MP4_HEAD, chunks: 1, size: 1024, gapMs: 6000 });
  assert.equal(r.status, 'closed');
  assert.ok(Date.now() - t0 < 5000, 'closed well before the client would have sent more');
});

test('an ordinary request whose body trickles in is still closed at the request deadline', async () => {
  const t0 = Date.now();
  const r = await slowRequest({ method: 'POST', pathname: '/api/ideas', headers: { 'content-type': 'application/json' }, first: Buffer.from('{"x":"'), chunks: 10, size: 10, gapMs: 500 });
  assert.equal(r.status, 'closed');
  assert.ok(Date.now() - t0 < 4000, 'closed at about 1.5 s, not after the whole 5 s body');
});

test("the cause: Node's own request limit cuts a slow upload unless TubeDesk's timeouts replace it", async () => {
  const express = (await import('express')).default;
  const { applyServerTimeouts, requestDeadlines } = await import('../src/cloud/timeouts.js');
  const app = express();
  app.use(requestDeadlines());
  app.put('/api/uploads', (req, res) => { let n = 0; req.on('data', d => { n += d.length; }); req.on('end', () => res.json({ bytes: n })); });
  // Node's default is 300 s; scaled down here (with its check interval) so the same cut happens in about 1.5 s
  const send = async fix => {
    const server = http.createServer({ requestTimeout: 1500, headersTimeout: 1000, connectionsCheckingInterval: 200 }, app);
    if (fix) applyServerTimeouts(server);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const r = await new Promise(resolve => {
      const req = http.request({ port: server.address().port, path: '/api/uploads', method: 'PUT', headers: { 'content-length': String(6 * 65536) } }, res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); });
      req.on('error', () => resolve({ status: 'closed' }));
      (async () => { for (let i = 0; i < 6; i++) { await sleep(500); if (req.destroyed) return; req.write(Buffer.alloc(65536)); } req.end(); })();
    });
    server.close(); server.closeAllConnections();
    return r;
  };
  const before = await send(false);
  assert.notEqual(before.status, 200, 'without the fix Node gives up on the upload part-way');
  const afterFix = await send(true);
  assert.equal(afterFix.status, 200);
  assert.equal(JSON.parse(afterFix.body).bytes, 6 * 65536, 'every byte arrived');
});
