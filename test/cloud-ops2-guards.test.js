// The kill switch (TUBEDESK_OFF), the product API timeout and the per-IP limits on sign-in and on the OAuth
// endpoints AI apps use, against the real hosted server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { boot, signIn } from './hosted-harness.mjs';

const OFF = 'This feature is switched off for maintenance.';
let s, alice, CH;
const ctl = fn => { const c = new Database(path.join(s.dataDir, 'control.sqlite')); try { return fn(c); } finally { c.close(); } };
async function req(cookie, p, { method = 'GET', body, headers = {}, rawBody } = {}) {
  const res = await fetch(s.base + p, { method, redirect: 'manual', headers: { cookie, origin: s.base, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

before(async () => {
  s = await boot(7950 + Math.floor(Math.random() * 600), { TUBEDESK_OFF: 'shorts,uploads,connector,signup,thumbnails,tests', TUBEDESK_API_TIMEOUT_MS: '1' });
});
after(() => s?.stop());

test('sign-ups switched off: a new person is turned away plainly, an existing account still gets in', async () => {
  assert.equal((await fetch(s.base + '/api/me', { headers: { cookie: s.cookie } })).status, 401, 'the sign-in at start-up created no account');
  assert.equal(ctl(c => c.prepare('SELECT COUNT(*) n FROM accounts').get().n), 0);
  const turned = await signIn(s.base, 'alice');
  assert.equal(turned.location, '/?signin=closed');
  assert.match(await (await fetch(s.base + '/signin.js')).text(), /New sign-ups are paused for maintenance/);
  // someone who joined before the switch
  ctl(c => c.prepare('INSERT INTO accounts (id, google_sub, email, name, created_at) VALUES (?, ?, ?, ?, ?)').run('a' + crypto.randomBytes(12).toString('hex'), 'g-alice', 'alice@example.com', 'Alice Baker', new Date().toISOString()));
  alice = await signIn(s.base, 'alice');
  assert.match(alice.location, /welcome=back/);
  const me = await alice.call('/api/me');
  CH = me.channels[0].id;
  assert.deepEqual(me.features.off, ['shorts', 'uploads', 'connector', 'signup', 'thumbnails', 'tests'], 'the screens are told what is off');
  const app = await (await fetch(s.base + '/app.js')).text();
  assert.match(app, /switched off for maintenance\. What you already have is still here\./);
});

test('each switched-off feature answers 503 with the maintenance message, in the web API', async () => {
  for (const [method, p, body] of [['POST', '/api/shorts/make/anyvideo', {}], ['POST', '/api/shorts/clip/1/schedule', {}], ['POST', '/api/media/thumbnails', { videoId: 'x' }], ['POST', '/api/packaging/thumbnail/set', { setId: 'x', n: 0 }], ['POST', '/api/packaging/ab-plan', { channelId: CH, variants: [] }]]) {
    const r = await req(alice.cookie, p, { method, body });
    assert.equal(r.status, 503, `${method} ${p} → ${r.status} ${r.text.slice(0, 120)}`);
    assert.equal(r.json.error, OFF);
  }
  const up = await req(alice.cookie, '/api/uploads?videoId=x&name=a.mp4', { method: 'PUT', rawBody: 'x', headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(up.status, 503); assert.equal(up.json.error, OFF);
  // what already exists can still be seen and removed
  assert.notEqual((await req(alice.cookie, '/api/uploads')).status, 503);
  assert.notEqual((await req(alice.cookie, `/api/shorts/${CH}`)).status, 503);
  assert.notEqual((await req(alice.cookie, '/api/uploads/nothing', { method: 'DELETE' })).status, 503);
  // a feature that is not switched off is not touched
  const preview = await req(alice.cookie, '/api/bulk/preview', { method: 'POST', body: { channelId: CH, ops: [{ field: 'tags', action: 'add', value: 't' }] } });
  assert.equal(preview.status, 200, preview.text.slice(0, 200));
});

test('the connector switched off: AI apps get 503 with the message', async () => {
  const sha = v => crypto.createHash('sha256').update(v).digest('hex');
  const acct = ctl(c => c.prepare('SELECT id FROM accounts').get().id);
  ctl(c => c.prepare('INSERT INTO oauth_grants (id, client_id, account_id, access_hash, access_expires, refresh_hash, refresh_expires, created_at, granted_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('g_test', 'c_test', acct, sha('tda_guardtest'), Date.now() + 3600_000, sha('tdr_guardtest'), Date.now() + 3600_000, new Date().toISOString(), acct));
  const r = await fetch(s.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tda_guardtest' }, body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list' }) });
  assert.equal(r.status, 503);
  const j = await r.json();
  assert.equal(j.error.message, OFF); assert.equal(j.id, 5);
  assert.equal((await fetch(s.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401, 'still nothing without a token');
});

test('a product API call that takes too long gets a plain answer instead of hanging', async () => {
  // this server waits 1 ms; reading comments goes out to YouTube, which always takes longer
  const r = await req(alice.cookie, `/api/comments?channel=${CH}&owner=${CH}`);
  assert.equal(r.status, 504);
  assert.match(r.json.error, /took too long, so TubeDesk stopped waiting/);
  assert.equal((await req(alice.cookie, '/api/me')).status, 200, 'the server carries on');
  await new Promise(res => setTimeout(res, 300)); // the slow call finishing afterwards must not crash anything
  assert.equal((await fetch(s.base + '/healthz')).status, 200);
});

test('per-IP limits: registering AI apps, the token endpoint and starting a sign-in all answer 429 with Retry-After', async () => {
  const flood = async (max, fire) => { const seen = []; for (let i = 0; i < max + 2; i++) { const r = await fire(i); seen.push(r.status); if (r.status === 429) return { seen, last: r }; } return { seen, last: null }; };
  const reg = await flood(20, () => fetch(s.base + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'App', redirect_uris: ['https://app.example.com/cb'] }) }));
  assert.equal(reg.seen.filter(x => x === 201).length, 20); assert.equal(reg.seen.at(-1), 429);
  assert.ok(Number(reg.last.headers.get('retry-after')) > 60, 'registrations are counted by the hour');
  assert.match((await reg.last.json()).error, /Too many requests/);

  const tok = await flood(60, () => fetch(s.base + '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=nope&client_id=c_x' }));
  assert.equal(tok.seen.filter(x => x === 400).length, 60); assert.equal(tok.seen.at(-1), 429);
  assert.ok(Number(tok.last.headers.get('retry-after')) >= 1);

  const rev = await flood(60, () => fetch(s.base + '/oauth/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=nope' }));
  assert.equal(rev.seen.at(-1), 429);

  const start = await flood(30, () => fetch(s.base + '/auth/google', { redirect: 'manual' }));
  assert.equal(start.seen.at(-1), 429, 'sign-in starts are limited per address');
  assert.ok(start.seen.filter(x => x === 302).length >= 20 && start.seen.length <= 31);
  assert.ok(Number(start.last.headers.get('retry-after')) >= 1);
});
