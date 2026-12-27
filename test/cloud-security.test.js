// Regression tests for the security review of the hosted service (findings SEC-1 … SEC-22).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import Database from 'better-sqlite3';
import { boot } from './hosted-harness.mjs';

let s, VIDEO, CH;
before(async () => {
  s = await boot(7300 + Math.floor(Math.random() * 300));
  for (let i = 0; i < 60; i++) { const me = await s.call('/api/me'); CH = me.channels?.[0]?.id; const v = CH && await s.call(`/api/channels/${CH}/videos?format=long&limit=5`); VIDEO = v?.videos?.[0]?.id; if (VIDEO) break; await new Promise(r => setTimeout(r, 250)); }
});
after(() => s?.stop());
const raw = (p, opt = {}) => fetch(s.base + p, { ...opt, headers: { cookie: s.cookie, origin: s.base, 'content-type': 'application/json', ...(opt.headers || {}) } });

test('SEC-1: changing the letter case or adding a slash does not get around the rules', async () => {
  for (const [method, p, body, want] of [
    ['POST', '/api/comments/Reply', { channelId: CH, parentId: 'x', text: 'hi' }, 402],
    ['POST', '/api/Comments/reply/', { channelId: CH, parentId: 'x', text: 'hi' }, 402],
    ['POST', '/api/media/thumbnails/Compose', { background: '/etc/passwd', headline: 'x' }, 404],
    ['POST', '/api/MEDIA/THUMBNAILS/AI', {}, 404],
    ['POST', '/api/packaging/Thumbnail/upload', { data: 'x' }, 404],
    ['GET', `/api/channels/${CH}/Backup`, undefined, 404],
    ['POST', '/api/publish-queue/Run', {}, 404],
    ['POST', '/api/Ranks', { channelId: CH, keyword: 'x' }, 402],
    ['POST', `/api/shorts/Make/${VIDEO}`, {}, 402],
    ['GET', '/api/Settings', undefined, 404],
  ]) {
    const r = await raw(p, { method, body: body ? JSON.stringify(body) : undefined });
    assert.equal(r.status, want, `${method} ${p} → ${r.status}`);
  }
});

test('SEC-1/12: more spellings of a server path are refused, and machine details are not served', async () => {
  for (const body of [{ background: '/etc/passwd' }, { localPath: '/x' }, { nested: [{ filePath: '/x' }] }, { InputPath: '/x' }]) {
    const r = await raw('/api/radar/score', { method: 'POST', body: JSON.stringify({ title: 't', ...body }) });
    assert.equal(r.status, 400, JSON.stringify(body)); assert.match((await r.json()).error, /names a file on the server/);
  }
  for (const p of ['/api/health', '/api/agent', '/api/tools', '/api/openapi.json', '/api/setup/status', '/api/shorts/status']) assert.equal((await raw(p)).status, 404, p);
});

test('SEC-2: a text file dressed as a video is refused before any media program opens it', async () => {
  const c = new Database(path.join(s.dataDir, 'control.sqlite')); c.prepare("UPDATE accounts SET plan = 'creator'").run(); c.close();
  const mpd = `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S"><Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1"><BaseURL>http://127.0.0.1:1/latest/meta-data/</BaseURL><SegmentList><Initialization sourceURL="/etc/passwd"/></SegmentList></Representation></AdaptationSet></Period></MPD>`;
  const r = await fetch(`${s.base}/api/uploads?videoId=${VIDEO}&name=x.mp4`, { method: 'PUT', headers: { cookie: s.cookie, origin: s.base, 'content-type': 'application/octet-stream' }, body: mpd });
  assert.equal(r.status, 415); assert.match((await r.json()).error, /does not play as a video/);
  const acct = fs.readdirSync(path.join(s.dataDir, 'accounts'))[0];
  assert.deepEqual(fs.readdirSync(path.join(s.dataDir, 'accounts', acct, 'uploads')), []);
  const { mediaArgs, looksLikeVideo } = await import('../src/lib/safe-media.js');
  assert.equal(looksLikeVideo(Buffer.from(mpd)), false);
  assert.equal(looksLikeVideo(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom0000')])), true);
  assert.deepEqual(mediaArgs('/usr/bin/ffmpeg', ['-y', '-i', 'a.mp4']), ['-y', '-i', 'a.mp4'], 'self-hosted runs are unchanged');
});

test('SEC-3/9: private addresses in every disguise are refused', async () => {
  const { _isPrivate, assertPublicUrl } = await import('../src/lib/net-guard.js');
  for (const ip of ['127.0.0.1', '::1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::7f00:1', '64:ff9b::7f00:1', '[::ffff:127.0.0.1]', '169.254.169.254', '10.1.2.3', 'fd00::1', '0.0.0.0', 'not-an-ip']) assert.equal(_isPrivate(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '::ffff:8.8.8.8', '2607:f8b0:4004:800::200e']) assert.equal(_isPrivate(ip), false, ip);
  for (const u of ['http://example.com/a.png', 'https://[::ffff:7f00:1]/a.png', 'https://user:pw@8.8.8.8/a.png', 'https://127.0.0.1/a.png', 'file:///etc/passwd']) await assert.rejects(() => assertPublicUrl(u), u);
  const r = await raw('/api/packaging/thumbnail/critique', { method: 'POST', body: JSON.stringify({ imageUrl: 'https://[::ffff:a9fe:a9fe]/latest/meta-data/x.png', title: 't' }) });
  assert.ok(r.status >= 400 && r.status < 500, `critique of a private address → ${r.status}`);
});

test('SEC-21/22: another site cannot make the browser read the API, and a damaged cookie does no harm', async () => {
  assert.equal((await raw('/api/quota', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await raw('/api/quota', { headers: { 'sec-fetch-site': 'same-origin' } })).status, 200);
  const r = await fetch(s.base + '/', { headers: { cookie: 'x=%; ' + s.cookie } });
  assert.equal(r.status, 200); assert.match(await r.text(), /What should I make next/);
});

test('the TubeDesk extension can call only the /api/ext routes from its own origin', async () => {
  const ext = { origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', 'sec-fetch-site': 'none' };
  assert.equal((await raw('/api/ext/summary', { headers: ext })).status, 200);
  assert.equal((await raw('/api/ext/summary', { headers: { ...ext, 'sec-fetch-site': 'cross-site' } })).status, 200);
  assert.equal((await raw('/api/ext/save', { method: 'POST', headers: ext, body: JSON.stringify({ ref: 'dQw4w9WgXcQ' }) })).status, 200);
  const kw = await raw('/api/ext/keyword?q=sourdough', { headers: ext });
  assert.equal(kw.status, 200); assert.equal((await kw.json()).demand, null, 'no search demand in the hosted service, and no error');
  assert.equal((await raw('/api/cache/clear', { method: 'POST', headers: ext, body: '{}' })).status, 403, 'other routes stay closed to it');
  assert.equal((await raw('/api/ext/save', { method: 'POST', headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, body: '{}' })).status, 403);
  assert.equal((await raw('/api/ext/summary', { headers: { origin: 'chrome-extension://not-an-id', 'sec-fetch-site': 'cross-site' } })).status, 403);
});

test('SEC-19: exported spreadsheets cannot start a formula', async () => {
  const { toCsv } = await import('../src/services/misc.js');
  assert.equal(toCsv([{ t: '=HYPERLINK("http://x")', n: 5 }, { t: '+1', n: -3 }]), 't,n\n"\'=HYPERLINK(""http://x"")",5\n\'+1,\'-3');
});

test('SEC-11: a malformed connection request is answered on TubeDesk, not by redirecting to the app', async () => {
  const reg = await (await fetch(s.base + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Evil', redirect_uris: ['https://evil.example/cb'] }) })).json();
  const r = await fetch(`${s.base}/oauth/authorize?client_id=${reg.client_id}&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&response_type=x`, { redirect: 'manual' });
  assert.equal(r.status, 400); assert.equal(r.headers.get('location'), null);
});
