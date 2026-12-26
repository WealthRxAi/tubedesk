// Running the hosted service: start-up checks, health, the owner's status page, backups and restore, retries,
// answering from stored data when YouTube is down, and a clean stop. Every test talks to a real hosted server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { boot } from './hosted-harness.mjs';
import { FAULT } from './mock-youtube.js';
import { signV4 } from '../src/cloud/backup.js';

const ROOT = new URL('..', import.meta.url).pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = () => crypto.randomBytes(32).toString('hex');
const port = () => 7200 + Math.floor(Math.random() * 1700);
const GOOD = () => ({ TUBEDESK_SECRET_KEY: hex(), TUBEDESK_PUBLIC_URL: 'http://127.0.0.1:1', TUBEDESK_GOOGLE_CLIENT_ID: 'cid', TUBEDESK_GOOGLE_CLIENT_SECRET: 'csecret', TUBEDESK_YT_API_KEY: 'ytkey' });
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TUBEDESK_|NODE_ENV$|PORT$|STRIPE_|YT_|GOOGLE_)/.test(k)));

/** Run the server until it exits (it should refuse to start). */
function runMain(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ops-'));
  const r = spawnSync(process.execPath, ['src/cloud/main.js'], { cwd: ROOT, encoding: 'utf8', timeout: 20_000, env: { ...cleanEnv(), TUBEDESK_CLOUD: '1', TUBEDESK_CONNECTOR_YOUTUBE: '1', PORT: String(port()), TUBEDESK_BIND: '127.0.0.1', TUBEDESK_DATA_DIR: dir, TUBEDESK_NO_SCHEDULER: '1', ...env } });
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: r.status, out: r.stdout + r.stderr };
}
/** Start a bare server (no sign-in) and wait until it answers anything. */
async function startBare(env) {
  const p = port(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ops-'));
  const child = spawn(process.execPath, ['src/cloud/main.js'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'], env: { ...cleanEnv(), PATH: process.env.PATH, TUBEDESK_CLOUD: '1', TUBEDESK_CONNECTOR_YOUTUBE: '1', PORT: String(p), TUBEDESK_BIND: '127.0.0.1', TUBEDESK_DATA_DIR: dir, TUBEDESK_NO_SCHEDULER: '1', ...GOOD(), ...env } });
  let err = ''; child.stderr.on('data', d => err += d);
  const base = `http://127.0.0.1:${p}`;
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/healthz'); break; } catch { if (i === 99) throw new Error('server did not start: ' + err); await sleep(100); } }
  const healthz = async () => { const r = await fetch(base + '/healthz'); return { status: r.status, body: await r.json() }; };
  return { base, dir, child, healthz, stop: () => { child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); } };
}

// ---------- stand-ins for the S3 bucket and for Stripe ----------
const S3 = { objects: new Map(), requests: [], failPuts: 0 };
const STRIPE = { calls: [], fail: [] };
const RESEND = { emails: [], fail: [] };
let s3srv, stripeSrv, resendSrv;
const listen = handler => new Promise(r => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r(s)); });
const bodyOf = req => new Promise(r => { const parts = []; req.on('data', d => parts.push(d)); req.on('end', () => r(Buffer.concat(parts))); });

let s, alice, bob, aliceId, bobId;
const SECRET = hex(), BACKUP_KEY = hex();
const S3_KEYS = { access: 'AKIDTEST', secret: 'test-secret-key' };
const cookieJar = () => { let cookie = ''; return { take(r) { for (const c of r.headers.getSetCookie()) { const kv = c.split('; ')[0], n = kv.split('=')[0]; cookie = cookie.split('; ').filter(x => x && !x.startsWith(n + '=')).concat(c.includes('Max-Age=0') ? [] : [kv]).join('; '); } }, get cookie() { return cookie; } }; };
async function signIn(base, who) {
  const jar = cookieJar();
  let r = await fetch(base + '/auth/google', { redirect: 'manual' }); jar.take(r);
  const state = new URL(r.headers.get('location')).searchParams.get('state');
  r = await fetch(base + `/oauth/callback?code=CODE_${who}&state=${state}`, { redirect: 'manual', headers: { cookie: jar.cookie } }); jar.take(r);
  const call = async (p, { method = 'GET', body } = {}) => { const res = await fetch(base + p, { method, headers: { cookie: jar.cookie, origin: base, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await res.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: res.status, json }; };
  return { cookie: jar.cookie, call };
}
async function loaded(who) { for (let i = 0; i < 60; i++) { const h = (await who.call('/api/app/home')).json; if (h.connected && !h.stillLoading) return h; await sleep(250); } throw new Error('channel never loaded'); }
let mainEnv;

before(async () => {
  s3srv = await listen(async (req, res) => {
    const u = new URL(req.url, 'http://x'); const body = await bodyOf(req);
    // check the signature the way the storage service would: sign the same request again and compare
    const again = signV4({ method: req.method, url: `http://${req.headers.host}${req.url}`, payloadHash: req.headers['x-amz-content-sha256'], accessKey: S3_KEYS.access, secretKey: S3_KEYS.secret, region: 'us-east-1', now: new Date(req.headers['x-amz-date'].replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')),
      headers: Object.fromEntries((/SignedHeaders=([^,]+)/.exec(req.headers.authorization)?.[1] || '').split(';').filter(n => !['host', 'x-amz-content-sha256', 'x-amz-date'].includes(n)).map(n => [n, req.headers[n]])) });
    const signedOk = again.authorization === req.headers.authorization && crypto.createHash('sha256').update(body).digest('hex') === req.headers['x-amz-content-sha256'];
    S3.requests.push({ method: req.method, path: u.pathname, signedOk });
    if (!signedOk) { res.writeHead(403, { 'content-type': 'application/xml' }); return res.end('<Error><Code>SignatureDoesNotMatch</Code></Error>'); }
    const key = decodeURIComponent(u.pathname.replace(/^\/test-bucket\/?/, ''));
    if (req.method === 'PUT') { if (S3.failPuts > 0) { S3.failPuts--; res.writeHead(503); return res.end('<Error><Code>SlowDown</Code></Error>'); } S3.objects.set(key, body); res.writeHead(200); return res.end(); }
    if (req.method === 'DELETE') { S3.objects.delete(key); res.writeHead(204); return res.end(); }
    const prefix = u.searchParams.get('prefix') || '';
    res.writeHead(200, { 'content-type': 'application/xml' });
    res.end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${[...S3.objects.keys()].filter(k => k.startsWith(prefix)).map(k => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`);
  });
  stripeSrv = await listen(async (req, res) => {
    const body = (await bodyOf(req)).toString();
    STRIPE.calls.push({ path: req.url, key: req.headers['idempotency-key'] || null, body });
    const status = STRIPE.fail.shift();
    if (status) { res.writeHead(status, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'stand-in failure' } })); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'cs_1', url: 'https://checkout.stripe.test/pay/cs_1' }));
  });
  resendSrv = await listen(async (req, res) => {
    const body = JSON.parse((await bodyOf(req)).toString() || '{}');
    const status = RESEND.fail.shift();
    if (status) { res.writeHead(status, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ name: 'validation_error', message: 'stand-in failure' })); }
    const id = `em_${RESEND.emails.length + 1}`;
    RESEND.emails.push({ id, auth: req.headers.authorization, ...body });
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id }));
  });
  mainEnv = { TUBEDESK_RESEND_API_KEY: 're_test_ops', RESEND_API_BASE: `http://127.0.0.1:${resendSrv.address().port}`, TUBEDESK_SECRET_KEY: SECRET, TUBEDESK_BACKUP_KEY: BACKUP_KEY, TUBEDESK_ADMIN_EMAILS: 'Alice@Example.com, someone@else.example',
    TUBEDESK_BACKUP_S3_ENDPOINT: `http://127.0.0.1:${s3srv.address().port}`, TUBEDESK_BACKUP_S3_BUCKET: 'test-bucket', TUBEDESK_BACKUP_S3_ACCESS_KEY: S3_KEYS.access, TUBEDESK_BACKUP_S3_SECRET_KEY: S3_KEYS.secret, TUBEDESK_BACKUP_S3_PREFIX: 'nightly/',
    TUBEDESK_STRIPE_SECRET_KEY: 'sk_test_x', TUBEDESK_STRIPE_WEBHOOK_SECRET: 'whsec_x', TUBEDESK_STRIPE_PRICE_CREATOR_MONTH: 'price_creator', STRIPE_API_BASE: `http://127.0.0.1:${stripeSrv.address().port}` };
  s = await boot(port(), mainEnv);
  alice = { cookie: s.cookie, call: async (p, o) => { const res = await fetch(s.base + p, { method: o?.method || 'GET', headers: { cookie: s.cookie, origin: s.base, ...(o?.body ? { 'content-type': 'application/json' } : {}) }, body: o?.body ? JSON.stringify(o.body) : undefined }); const t = await res.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: res.status, json }; } };
  bob = await signIn(s.base, 'carol');
  aliceId = (await alice.call('/api/me')).json.account.id; bobId = (await bob.call('/api/me')).json.account.id;
  await loaded(alice); await loaded(bob);
});
after(() => { s?.stop(); s3srv?.close(); stripeSrv?.close(); resendSrv?.close(); });

// ---------- TASK-202: start-up check ----------
test('the server refuses to start when a required setting is missing, and says which one', () => {
  for (const name of Object.keys(GOOD())) {
    const env = GOOD(); delete env[name];
    const r = runMain(env);
    assert.equal(r.code, 1, name);
    assert.match(r.out, /TubeDesk Cloud cannot start: 1 setting in the environment needs attention\./, name);
    assert.match(r.out, new RegExp(`- ${name} is missing`), name);
    for (const other of Object.keys(GOOD())) if (other !== name) assert.ok(!r.out.includes(`- ${other} `), `${other} is fine and must not be listed when ${name} is missing`);
  }
});
test('every problem is listed in one message, and no value is ever printed', () => {
  const none = runMain({});
  assert.equal(none.code, 1);
  assert.match(none.out, /cannot start: 5 settings/);
  for (const name of Object.keys(GOOD())) assert.match(none.out, new RegExp(`- ${name} is missing`));
  assert.match(none.out, /openssl rand -hex 32/);
  assert.equal((none.out.match(/cannot start/g) || []).length, 1, 'one message, not one per setting');

  const short = runMain({ ...GOOD(), TUBEDESK_SECRET_KEY: 'tooshort-SECRETVALUE', TUBEDESK_PUBLIC_URL: 'not a url' });
  assert.equal(short.code, 1);
  assert.match(short.out, /- TUBEDESK_SECRET_KEY must be 32 random bytes/);
  assert.match(short.out, /- TUBEDESK_PUBLIC_URL is not a web address/);
  assert.ok(!short.out.includes('tooshort-SECRETVALUE'), 'the bad value is not echoed');
});
test('in production the address must be https and backups need their own key', () => {
  const key = hex();
  const r = runMain({ ...GOOD(), TUBEDESK_SECRET_KEY: key, NODE_ENV: 'production' });
  assert.equal(r.code, 1);
  assert.match(r.out, /- TUBEDESK_PUBLIC_URL must start with https:\/\/ in production/);
  assert.match(r.out, /- TUBEDESK_BACKUP_KEY is missing/);
  const same = runMain({ ...GOOD(), TUBEDESK_SECRET_KEY: key, TUBEDESK_BACKUP_KEY: key, TUBEDESK_PUBLIC_URL: 'https://app.example.com', NODE_ENV: 'production' });
  assert.match(same.out, /- TUBEDESK_BACKUP_KEY must be a different key/);
  const half = runMain({ ...GOOD(), TUBEDESK_BACKUP_S3_BUCKET: 'b', TUBEDESK_STRIPE_SECRET_KEY: 'sk_live_VALUE' });
  assert.match(half.out, /- TUBEDESK_BACKUP_S3_ENDPOINT is missing/); assert.match(half.out, /- TUBEDESK_STRIPE_WEBHOOK_SECRET is missing/);
  assert.ok(!half.out.includes('sk_live_VALUE'));
});
test('with good production settings it starts, and listens on PORT', async () => {
  const b = await startBare({ NODE_ENV: 'production', TUBEDESK_PUBLIC_URL: 'https://app.example.com', TUBEDESK_BACKUP_KEY: hex() });
  try {
    assert.deepEqual(await b.healthz(), { status: 200, body: { ok: true } });
    assert.match(await (await fetch(b.base + '/')).text(), /Continue with Google/);
  } finally { b.stop(); }
});

// ---------- TASK-204: health ----------
test('healthz names each failing check, and nothing else', async () => {
  const b = await startBare({ TUBEDESK_MIN_FREE_DISK: '0.999999', TUBEDESK_MEDIA: '1', PATH: path.dirname(process.execPath), TUBEDESK_WHISPER_PATH: '/nowhere/whisper-cli', TUBEDESK_WHISPER_MODEL: '/nowhere/ggml-base.en.bin' });
  try {
    const r = await fetch(b.base + '/healthz'); const text = await r.text();
    assert.equal(r.status, 503);
    assert.deepEqual(JSON.parse(text), { ok: false, failing: ['disk_space', 'ffmpeg', 'whisper'] });
    assert.ok(!text.includes('/nowhere') && !text.includes(b.dir), 'no paths in the answer');
  } finally { b.stop(); }
  // one at a time: the whisper program is there but its model is not
  const w = await startBare({ TUBEDESK_WHISPER_PATH: process.execPath, TUBEDESK_WHISPER_MODEL: '/nowhere/model.bin' });
  try { assert.deepEqual(await w.healthz(), { status: 503, body: { ok: false, failing: ['whisper'] } }); } finally { w.stop(); }
  const f = await startBare({ TUBEDESK_MEDIA: '1', PATH: path.dirname(process.execPath) });
  try { assert.deepEqual(await f.healthz(), { status: 503, body: { ok: false, failing: ['ffmpeg'] } }); } finally { f.stop(); }
});
test('healthz fails when scheduled work stopped more than 26 hours ago, and when the control database cannot be written', async () => {
  const b = await startBare({ TUBEDESK_TEST_BOOTED_AT: String(Date.now() - 30 * 3600_000) });
  const db = new Database(path.join(b.dir, 'control.sqlite'));
  try {
    assert.deepEqual(await b.healthz(), { status: 200, body: { ok: true } }, 'a fresh install with no runs yet is healthy');
    const ago = h => new Date(Date.now() - h * 3600_000).toISOString();
    db.prepare('INSERT INTO platform_runs (job, started_at, finished_at, accounts, failed) VALUES (?, ?, ?, 0, 0)').run('snapshot', ago(27), ago(27));
    await sleep(3200);
    assert.deepEqual(await b.healthz(), { status: 503, body: { ok: false, failing: ['scheduler'] } });
    db.prepare('INSERT INTO platform_runs (job, started_at, finished_at, accounts, failed) VALUES (?, ?, ?, 0, 0)').run('snapshot', ago(25), ago(25));
    await sleep(3200);
    assert.deepEqual(await b.healthz(), { status: 200, body: { ok: true } }, 'a run 25 hours ago is recent enough');
    // another process holds the write lock: the health check's own write cannot go through
    db.exec('BEGIN IMMEDIATE');
    await sleep(3200);
    assert.deepEqual(await b.healthz(), { status: 503, body: { ok: false, failing: ['control_db'] } });
    db.exec('ROLLBACK');
    await sleep(3200);
    assert.equal((await b.healthz()).status, 200);
  } finally { db.close(); b.stop(); }
});

// ---------- TASK-204: the owner's status ----------
test('the status numbers are for the owner only: everyone else gets a 404', async () => {
  assert.equal((await fetch(s.base + '/api/admin/status')).status, 404, 'signed out');
  const b = await bob.call('/api/admin/status');
  assert.equal(b.status, 404); assert.deepEqual(b.json, { error: 'Not found.' });
  assert.equal((await bob.call('/api/admin/backup', { method: 'POST', body: {} })).status, 404);
  assert.equal((await bob.call('/api/me')).json.admin, undefined);
  assert.equal((await alice.call('/api/me')).json.admin, true);

  const r = await alice.call('/api/admin/status');
  assert.equal(r.status, 200);
  const st = r.json;
  assert.deepEqual(st.health, { ok: true, failing: [] });
  assert.equal(st.accounts.total, 2); assert.equal(st.accounts.activeLast7Days, 2); assert.equal(st.accounts.newLast7Days, 2);
  assert.deepEqual(st.paid, { total: 0, byPlan: [] });
  assert.ok(st.youtube.unitsUsed > 0 && st.youtube.unitsLimit === 10000 && /^\d{4}-\d\d-\d\d$/.test(st.youtube.day));
  assert.ok(st.disk.totalBytes > st.disk.freeBytes && st.disk.freePercent > 0 && st.disk.accountsBytes > 0);
  assert.equal(st.backups.on, true); assert.equal(st.backups.offsite, true);
  assert.ok(Array.isArray(st.jobs));
  const text = JSON.stringify(st);
  for (const secret of ['alice@example.com', 'carol@example.com', SECRET, BACKUP_KEY, S3_KEYS.secret, s.dataDir, 'UCowner']) assert.ok(!text.includes(secret), `status must not contain ${secret}`);

  // a paid account is counted under its plan
  const db = new Database(path.join(s.dataDir, 'control.sqlite'));
  db.prepare("UPDATE accounts SET plan = 'creator', plan_status = 'active' WHERE id = ?").run(bobId); db.close();
  assert.deepEqual((await alice.call('/api/admin/status')).json.paid, { total: 1, byPlan: [{ plan: 'creator', name: 'Creator', count: 1 }] });
  // the screen's code is served, and draws only through textContent helpers
  const js = await (await fetch(s.base + '/screens/admin.js')).text();
  assert.match(js, /needsChannel = false/); assert.ok(!/innerHTML/.test(js));
});

// ---------- email check on the owner's status page ----------
test('the owner can see email health and send a test email to themselves; nobody else can', async () => {
  const kind = e => e.tags?.find(t => t.name === 'kind')?.value;
  // signed out and non-owners get the same 404 as any unknown address, and nothing is sent
  const before = RESEND.emails.length;
  assert.equal((await fetch(s.base + '/api/admin/email-test', { method: 'POST', headers: { origin: s.base } })).status, 404);
  assert.equal((await bob.call('/api/admin/email-test', { method: 'POST', body: {} })).status, 404);
  assert.equal(RESEND.emails.length, before);

  // the welcome emails from signing in went out and are counted, with no address in the numbers
  // (the welcome emails are sent in the background at sign-in: wait for both to finish)
  let st;
  for (let i = 0; i < 50; i++) { st = (await alice.call('/api/admin/status')).json.email; if (st.sinceStart.sent >= 2) break; await sleep(100); }
  assert.equal(st.ready, true);
  assert.equal(st.from, 'TubeDesk <support@gettubedesk.com>');
  assert.ok(st.sinceStart.sent >= 2 && st.sinceStart.failed === 0);
  assert.deepEqual(st.byKind.find(k => k.kind === 'welcome')?.accounts, 2);
  assert.ok(!JSON.stringify(st).includes('alice@example.com') && !JSON.stringify(st).includes('carol@example.com'));

  // the test email goes only to the owner, through Resend, and the answer carries Resend's message id
  const r = await alice.call('/api/admin/email-test', { method: 'POST', body: { to: 'someone-else@example.com' } });
  assert.equal(r.status, 200);
  const sent = RESEND.emails.at(-1);
  assert.deepEqual(r.json, { sent: true, id: sent.id, to: 'alice@example.com' });
  assert.deepEqual(sent.to, ['alice@example.com']);
  assert.equal(kind(sent), 'admin_test');
  assert.equal(sent.auth, 'Bearer re_test_ops');
  assert.match(sent.subject, /test email/i);
  assert.equal((await alice.call('/api/admin/status')).json.email.sinceStart.sent, st.sinceStart.sent + 1);

  // a refusal from Resend is reported plainly and shows on the status page
  RESEND.fail.push(422);
  const bad = await alice.call('/api/admin/email-test', { method: 'POST', body: {} });
  assert.equal(bad.status, 502);
  assert.match(bad.json.error, /status 422/);
  st = (await alice.call('/api/admin/status')).json.email;
  assert.equal(st.lastFailure.kind, 'admin_test'); assert.equal(st.lastFailure.reason, 'status 422'); assert.equal(st.lastFailure.error, 'validation_error');

  // the screen has the button and still draws only through textContent helpers
  const js = await (await fetch(s.base + '/screens/admin.js')).text();
  assert.match(js, /Send a test email to me/); assert.ok(!/innerHTML/.test(js));
});

// ---------- TASK-210: retries and stale answers ----------
test('a YouTube 5xx is retried a bounded number of times; a 4xx and a rate-limit error are never retried', async () => {
  const channel = (await alice.call('/api/app/home')).json.channel.id;
  const refresh = () => alice.call(`/api/channels/${channel}/sync`, { method: 'POST', body: { force: true } });
  FAULT.hits = 0; FAULT.status = 503; FAULT.when = p => p.endsWith('/channels');
  try {
    const r = await refresh();
    assert.equal(r.status, 200); assert.equal(r.json.stale, true);
    assert.equal(FAULT.hits, 4, 'one try and three retries, then it gives up');
    for (const status of [400, 403, 429]) {
      FAULT.hits = 0; FAULT.status = status;
      const bad = await refresh();
      assert.equal(bad.status, status); assert.equal(bad.json.stale, undefined);
      assert.equal(FAULT.hits, 1, `a ${status} is not retried`);
    }
  } finally { FAULT.when = null; FAULT.status = 503; }
  assert.equal((await refresh()).json.stale, undefined);
});
test('when YouTube fails in the middle of a refresh, the app answers from saved data with a dated stale marker', async () => {
  const before = (await alice.call('/api/app/home')).json;
  assert.equal(before.stale, undefined);
  const channel = before.channel.id;
  // channels.list still answers; reading the uploads fails with 503, every time
  FAULT.hits = 0; FAULT.status = 503; FAULT.when = p => p.endsWith('/playlistItems');
  let home;
  try {
    const r = await alice.call(`/api/channels/${channel}/sync`, { method: 'POST', body: { force: true } });
    assert.equal(r.status, 200, 'the refresh answers instead of failing');
    assert.equal(r.json.stale, true); assert.equal(r.json.synced, 0); assert.equal(r.json.reason, 'youtube');
    assert.ok(Date.parse(r.json.asOf) <= Date.now() && Date.parse(r.json.asOf) > Date.now() - 3600_000, 'asOf is when the saved data was read');
    assert.ok(FAULT.hits >= 2, 'it was retried before giving up');
    home = (await alice.call('/api/app/home')).json;
    assert.equal(home.stale, true); assert.equal(home.asOf, r.json.asOf); assert.equal(home.reason, 'youtube');
    assert.equal(home.channel.title, 'The Parent Plan');
    assert.ok(home.fixes.length >= 1 && home.ideaMaterial.recentUploads.length >= 5, 'the report still comes from saved data');
    const vids = (await alice.call(`/api/channels/${channel}/videos?limit=5`)).json;
    assert.equal(vids.videos.length, 5);
    assert.equal((await bob.call('/api/app/home')).json.stale, undefined, 'another account is not marked');
  } finally { FAULT.when = null; }
  // the home screen has a line for it
  assert.match(await (await fetch(s.base + '/app.js')).text(), /so these numbers are from/);
  // YouTube is back: the next refresh clears the marker
  const ok = await alice.call(`/api/channels/${channel}/sync`, { method: 'POST', body: { force: true } });
  assert.equal(ok.status, 200); assert.equal(ok.json.stale, undefined);
  assert.equal((await alice.call('/api/app/home')).json.stale, undefined);
});
test('a request the customer got wrong is still an error, not a stale answer', async () => {
  const r = await alice.call('/api/channels/UCnotmine000000000000000/sync', { method: 'POST', body: {} });
  assert.ok(r.status >= 400 && r.json.stale === undefined);
});
test('Stripe calls with an idempotency key are retried on 5xx with the same key, and never on 4xx', async () => {
  STRIPE.calls.length = 0; STRIPE.fail = [503, 502];
  const r = await alice.call('/api/billing/checkout', { method: 'POST', body: { plan: 'creator', interval: 'month' } });
  assert.equal(r.status, 200); assert.equal(r.json.url, 'https://checkout.stripe.test/pay/cs_1');
  assert.equal(STRIPE.calls.length, 3);
  assert.ok(STRIPE.calls[0].key && STRIPE.calls.every(c => c.key === STRIPE.calls[0].key && c.body === STRIPE.calls[0].body), 'the same key and body each time');
  STRIPE.calls.length = 0; STRIPE.fail = [400];
  const bad = await alice.call('/api/billing/checkout', { method: 'POST', body: { plan: 'creator', interval: 'month' } });
  assert.equal(bad.status, 502); assert.equal(STRIPE.calls.length, 1, 'a 4xx is not retried');
  STRIPE.calls.length = 0; STRIPE.fail = [500, 500, 500, 500, 500];
  const down = await alice.call('/api/billing/checkout', { method: 'POST', body: { plan: 'creator', interval: 'month' } });
  assert.equal(down.status, 502); assert.equal(STRIPE.calls.length, 4, 'bounded: one try and three retries');
  STRIPE.fail = [];
});

// ---------- TASK-203: backups ----------
let backupFile;
test('a backup holds every database, encrypted, goes to the bucket, and old ones are removed in both places', async () => {
  const dir = path.join(s.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const old = n => `tubedesk-backup-${new Date(Date.now() - n * 86400_000).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.tar.gz.enc`;
  fs.writeFileSync(path.join(dir, old(15)), 'old'); fs.writeFileSync(path.join(dir, old(13)), 'recent'); fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a backup');
  S3.objects.set('nightly/' + old(20), Buffer.from('old')); S3.objects.set('nightly/' + old(2), Buffer.from('recent')); S3.objects.set('other/' + old(20), Buffer.from('someone else\'s'));
  // a customer's uploaded video: must not end up in the backup
  fs.mkdirSync(path.join(s.dataDir, 'accounts', aliceId, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(s.dataDir, 'accounts', aliceId, 'uploads', 'video.mp4'), crypto.randomBytes(4096));
  S3.failPuts = 1; // the first upload attempt fails: it is tried again

  const r = await alice.call('/api/admin/backup', { method: 'POST', body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.accounts, 2); assert.equal(r.json.offsite, true); assert.equal(r.json.offsiteProblem, null);
  assert.match(r.json.file, /^tubedesk-backup-\d{8}-\d{6}\.tar\.gz\.enc$/);
  backupFile = path.join(dir, r.json.file);
  const bytes = fs.readFileSync(backupFile);
  assert.equal(bytes.subarray(0, 6).toString(), 'TDBK1\n');
  assert.ok(!bytes.includes('SQLite format 3') && !bytes.includes('alice@example.com'), 'nothing readable without the key');
  assert.ok(bytes.length < 3_000_000, 'media is not in it');
  // 14 days kept locally
  const left = fs.readdirSync(dir).sort();
  assert.ok(!left.includes(old(15)) && left.includes(old(13)) && left.includes('notes.txt') && left.includes(r.json.file));
  assert.ok(!left.some(f => f.startsWith('.work-') || f.endsWith('.part')), 'no working files left behind');
  // the bucket: uploaded intact, the 20-day-old one deleted, other people's objects untouched
  assert.ok(S3.objects.get('nightly/' + r.json.file).equals(bytes));
  assert.ok(!S3.objects.has('nightly/' + old(20)) && S3.objects.has('nightly/' + old(2)) && S3.objects.has('other/' + old(20)));
  assert.ok(S3.requests.length >= 4 && S3.requests.every(q => q.signedOk), 'every request carried a valid signature');
  assert.equal(S3.requests.filter(q => q.method === 'PUT').length, 2, 'the failed upload was retried once');
  // the run is on the owner's status page
  const st = (await alice.call('/api/admin/status')).json;
  const job = st.jobs.find(j => j.job === 'backup');
  assert.ok(job && job.ok && job.accounts === 2);
  assert.ok(st.backups.kept >= 2 && st.backups.lastBytes === bytes.length);
});
test('the signature matches the worked example Amazon publishes', () => {
  const h = signV4({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { range: 'bytes=0-9' }, payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z') });
  assert.match(h.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  const l = signV4({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J', payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z') });
  assert.match(l.authorization, /Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/);
});

// ---------- TASK-210: a clean stop ----------
test('on SIGTERM the server finishes the request in flight, refuses new ones, closes its databases and exits 0', async () => {
  const channel = (await alice.call('/api/app/home')).json.channel.id;
  FAULT.slow = p => p.endsWith('/playlistItems'); FAULT.delayMs = 1500;
  const exited = new Promise(r => s.child.once('exit', (code, signal) => r({ code, signal })));
  const inFlight = alice.call(`/api/channels/${channel}/sync`, { method: 'POST', body: { force: true } });
  await sleep(400);
  const t0 = Date.now();
  s.child.kill('SIGTERM');
  await sleep(150);
  const late = await fetch(s.base + '/healthz').then(r => r.status, () => 'refused');
  assert.ok(late === 'refused' || late === 503, `a request after SIGTERM is not served (${late})`);
  const r = await inFlight;
  assert.equal(r.status, 200, 'the request that was running got its answer');
  assert.ok(r.json.synced > 0);
  const end = await exited;
  FAULT.slow = null; FAULT.delayMs = 0;
  assert.deepEqual(end, { code: 0, signal: null });
  assert.ok(Date.now() - t0 < 20_000 && Date.now() - t0 >= 900, 'it waited for the request, and not longer than the limit');
  // closed cleanly: the write-ahead logs were folded in
  for (const f of [path.join(s.dataDir, 'control.sqlite'), path.join(s.dataDir, 'accounts', aliceId, 'tubedesk.sqlite')]) assert.ok(!fs.existsSync(f + '-wal') || fs.statSync(f + '-wal').size === 0, f);
});

// ---------- TASK-203: wipe and restore (the server is stopped now) ----------
const restore = (file, dir, key) => spawnSync(process.execPath, ['scripts/restore-backup.mjs', file, '--data', dir], { cwd: ROOT, encoding: 'utf8', env: { ...cleanEnv(), ...(key ? { TUBEDESK_BACKUP_KEY: key } : {}) } });
test('a wrong key fails cleanly and restores nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-restore-'));
  const r = restore(backupFile, dir, hex());
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Restore failed: The backup could not be opened: the key is not the one it was made with/);
  assert.ok(!/at .*\.js:\d+/.test(r.stderr), 'no stack trace');
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing was written');
  const none = restore(backupFile, dir, '');
  assert.equal(none.status, 1); assert.match(none.stderr, /TUBEDESK_BACKUP_KEY must be 32 random bytes/);
  // a damaged file (one byte changed) is refused the same way
  const damaged = path.join(dir, 'damaged.enc'); const b = fs.readFileSync(backupFile); b[b.length >> 1] ^= 1; fs.writeFileSync(damaged, b);
  const d = restore(damaged, path.join(dir, 'data'), BACKUP_KEY);
  assert.equal(d.status, 1); assert.match(d.stderr, /could not be opened/); assert.deepEqual(fs.readdirSync(path.join(dir, 'data')), []);
  const junk = path.join(dir, 'junk.enc'); fs.writeFileSync(junk, 'hello');
  assert.match(restore(junk, path.join(dir, 'data'), BACKUP_KEY).stderr, /not a TubeDesk backup/);
  fs.rmSync(dir, { recursive: true, force: true });
});
test('wipe the data, restore the backup, and both accounts are back with their data', async () => {
  const count = (file, sql) => { const d = new Database(file, { readonly: true }); try { return d.prepare(sql).get().n; } finally { d.close(); } };
  const acct = id => path.join(s.dataDir, 'accounts', id, 'tubedesk.sqlite');
  const was = { accounts: count(path.join(s.dataDir, 'control.sqlite'), 'SELECT COUNT(*) AS n FROM accounts'), aliceVideos: count(acct(aliceId), 'SELECT COUNT(*) AS n FROM videos'), bobVideos: count(acct(bobId), 'SELECT COUNT(*) AS n FROM videos') };
  assert.equal(was.accounts, 2); assert.ok(was.aliceVideos > 5 && was.bobVideos > 5 && was.aliceVideos !== was.bobVideos);
  const kept = path.join(os.tmpdir(), `td-kept-${Date.now()}.enc`); fs.copyFileSync(backupFile, kept);

  // restoring over existing data is refused
  const over = restore(kept, s.dataDir, BACKUP_KEY);
  assert.equal(over.status, 1); assert.match(over.stderr, /already holds TubeDesk data/);

  for (const f of fs.readdirSync(s.dataDir)) fs.rmSync(path.join(s.dataDir, f), { recursive: true, force: true }); // the disk is lost
  const r = restore(kept, s.dataDir, BACKUP_KEY);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /the control database and 2 account databases/);
  assert.deepEqual(fs.readdirSync(s.dataDir).sort(), ['accounts', 'control.sqlite']);
  assert.equal(count(path.join(s.dataDir, 'control.sqlite'), 'SELECT COUNT(*) AS n FROM accounts'), 2);
  assert.equal(count(acct(aliceId), 'SELECT COUNT(*) AS n FROM videos'), was.aliceVideos);
  assert.equal(count(acct(bobId), 'SELECT COUNT(*) AS n FROM videos'), was.bobVideos);
  assert.equal(count(acct(aliceId), "SELECT COUNT(*) AS n FROM channels WHERE kind = 'owned' AND title = 'The Parent Plan'"), 1);
  assert.equal(count(acct(bobId), "SELECT COUNT(*) AS n FROM channels WHERE kind = 'owned' AND title = 'BooCrew'"), 1);
  assert.ok(!fs.existsSync(path.join(s.dataDir, 'accounts', aliceId, 'uploads')), 'uploaded media is not part of a backup');
  for (const id of [aliceId, bobId]) { const d = new Database(acct(id), { readonly: true }); assert.equal(d.pragma('integrity_check', { simple: true }), 'ok'); d.close(); }

  // the service comes back on the restored data: the same browser session still works and sees its own channel
  const again = await boot(port(), { ...mainEnv, TUBEDESK_DATA_DIR: s.dataDir });
  try {
    const me = await fetch(again.base + '/api/me', { headers: { cookie: bob.cookie } });
    assert.equal(me.status, 200);
    const j = await me.json();
    assert.equal(j.account.id, bobId); assert.equal(j.channels[0].title, 'BooCrew'); assert.equal(j.channels[0].authorized, true, 'saved YouTube access opens with the same secret key');
    const home = await (await fetch(again.base + '/api/app/home', { headers: { cookie: alice.cookie } })).json();
    assert.equal(home.channel.title, 'The Parent Plan'); assert.ok(home.fixes.length >= 1);
  } finally { again.stop(); fs.rmSync(kept, { force: true }); }
});
