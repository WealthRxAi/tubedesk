// Hosted service, end to end: a real server process and a mock Google. Sign-in, isolation between two customers,
// what the hosted API refuses, token encryption, file access, disconnecting and deleting.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cloud-'));
const YT = 'https://www.googleapis.com/auth/youtube.force-ssl', YTA = 'https://www.googleapis.com/auth/yt-analytics.readonly';
const USERS = {
  alice: { sub: 'g-alice', email: 'alice@example.com', name: 'Alice Baker', channel: 'UCalice000000000000000001', title: 'Slow Rise Kitchen' },
  bob: { sub: 'g-bob', email: 'bob@example.com', name: 'Bob Stone', channel: 'UCbob00000000000000000002', title: 'Bob Fixes Bikes' },
  nochan: { sub: 'g-nochan', email: 'nochan@example.com', name: 'No Channel', channel: null },
};
const revoked = [];
let mock, child, base, origin;

function startGoogle() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    let body = ''; req.on('data', d => body += d);
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      const who = (req.headers.authorization || '').replace('Bearer AT_', '');
      if (u.pathname === '/token') {
        if (form.grant_type === 'refresh_token') return json({ access_token: 'AT_' + form.refresh_token.replace('RT_', ''), expires_in: 3600 });
        const name = String(form.code || '').replace('CODE_', '').toLowerCase();
        if (name === 'noyt') return json({ access_token: 'AT_alice', refresh_token: 'RT_alice', expires_in: 3600, scope: 'openid https://www.googleapis.com/auth/userinfo.email' });
        if (!USERS[name]) return json({ error: 'invalid_grant' }, 400);
        return json({ access_token: 'AT_' + name, refresh_token: 'RT_' + name, expires_in: 3600, scope: `openid ${YT} ${YTA}` });
      }
      if (u.pathname === '/revoke') { revoked.push(form.token); return json({}); }
      if (u.pathname === '/userinfo') return USERS[who] ? json({ sub: USERS[who].sub, email: USERS[who].email, name: USERS[who].name, picture: 'https://example.com/p.jpg' }) : json({ error: 'invalid_token' }, 401);
      if (u.pathname === '/youtube/v3/channels' && u.searchParams.get('mine')) {
        const usr = USERS[who];
        return json({ items: usr?.channel ? [{ id: usr.channel, snippet: { title: usr.title, description: 'd', customUrl: '@' + who, publishedAt: '2020-01-01T00:00:00Z', thumbnails: { default: { url: 'https://example.com/t.jpg' } } }, statistics: { subscriberCount: '1200', viewCount: '90000', videoCount: '40' }, contentDetails: { relatedPlaylists: { uploads: 'UU' + usr.channel.slice(2) } } }] : [] });
      }
      if (u.pathname === '/youtube/v3/channels' && u.searchParams.get('id') === 'UCcomp000000000000000009') {
        return json({ items: [{ id: 'UCcomp000000000000000009', snippet: { title: 'A Competitor', description: '', publishedAt: '2019-01-01T00:00:00Z', thumbnails: {} }, statistics: { subscriberCount: '5', viewCount: '5', videoCount: '0' }, contentDetails: { relatedPlaylists: { uploads: 'UUcomp000000000000000009' } } }] });
      }
      json({ items: [] });
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

// A browser's cookie jar, enough for these tests.
function jar() {
  const store = {};
  const take = res => { for (const c of res.headers.getSetCookie?.() || []) { const [kv, ...attrs] = c.split('; '); const i = kv.indexOf('='); const name = kv.slice(0, i), val = kv.slice(i + 1); if (attrs.includes('Max-Age=0') || !val) delete store[name]; else store[name] = { val, attrs }; } };
  const header = () => Object.entries(store).map(([k, v]) => `${k}=${v.val}`).join('; ');
  const call = async (p, { method = 'GET', body, headers = {}, sameOrigin = true } = {}) => {
    const h = { cookie: header(), ...headers };
    if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json';
    if (method !== 'GET' && sameOrigin) h.origin = origin;
    const res = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'manual' });
    take(res);
    const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, location: res.headers.get('location'), res };
  };
  return { store, call };
}
async function signIn(name, j = jar(), { code } = {}) {
  const start = await j.call('/auth/google');
  assert.equal(start.status, 302);
  const state = new URL(start.location).searchParams.get('state');
  const back = await j.call(`/oauth/callback?code=${code || 'CODE_' + name}&state=${state}`);
  return { j, back, start };
}
const accountDb = id => new Database(path.join(dataDir, 'accounts', id, 'tubedesk.sqlite'), { readonly: true });

before(async () => {
  mock = await startGoogle();
  const g = `http://127.0.0.1:${mock.address().port}`;
  const port = 5200 + Math.floor(Math.random() * 300);
  base = origin = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/cloud/main.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TUBEDESK_CLOUD: '1', TUBEDESK_CONNECTOR_YOUTUBE: '1', PORT: String(port), TUBEDESK_BIND: '127.0.0.1', TUBEDESK_DATA_DIR: dataDir, TUBEDESK_NO_SCHEDULER: '1',
      TUBEDESK_SECRET_KEY: crypto.randomBytes(32).toString('hex'), TUBEDESK_PUBLIC_URL: base, TUBEDESK_GOOGLE_CLIENT_ID: 'client-id', TUBEDESK_GOOGLE_CLIENT_SECRET: 'client-secret', TUBEDESK_YT_API_KEY: 'platform-key',
      GOOGLE_TOKEN_URL: `${g}/token`, GOOGLE_AUTH_URL: `${g}/auth`, GOOGLE_USERINFO_URL: `${g}/userinfo`, GOOGLE_REVOKE_URL: `${g}/revoke`,
      YT_API_BASE: `${g}/youtube/v3`, YT_ANALYTICS_BASE: `${g}/v2/reports`, TUBEDESK_RETRY_BASE_MS: '5' },
  });
  let err = ''; child.stderr.on('data', d => err += d);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/healthz')).ok) return; } catch { /* starting */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('hosted server did not start: ' + err);
});
after(() => { child?.kill(); mock?.close(); });

let alice, bob, aliceId, bobId;

test('nobody signed in: the API refuses and the home page offers sign-in', async () => {
  const j = jar();
  assert.equal((await j.call('/api/me')).status, 401);
  assert.equal((await j.call('/api/channels')).status, 401);
  assert.equal((await j.call('/data/thumbs/x.jpg')).status, 401);
  const home = await j.call('/');
  assert.match(home.json, /Continue with Google/);
  assert.equal(home.res.headers.get('x-frame-options'), 'DENY');
});

test('the sign-in request asks Google only for the two YouTube permissions and basic profile', async () => {
  const { start } = await signIn('alice');
  const scope = new URL(start.location).searchParams.get('scope').split(' ');
  assert.deepEqual(scope.sort(), ['openid', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/userinfo.profile', YT, YTA].sort());
  assert.equal(new URL(start.location).searchParams.get('redirect_uri'), base + '/oauth/callback');
});

test('signing in creates the account, connects the channel and starts a session', async () => {
  const r = await signIn('alice'); alice = r.j;
  assert.equal(r.back.status, 302);
  assert.match(r.back.location, /welcome=/);
  const c = alice.store.td_session;
  assert.ok(c && c.attrs.includes('HttpOnly') && c.attrs.includes('SameSite=Lax'));
  const me = await alice.call('/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.account.email, 'alice@example.com');
  assert.equal(me.json.account.plan, 'free');
  assert.deepEqual(me.json.channels.map(x => [x.id, x.title, x.authorized]), [[USERS.alice.channel, 'Slow Rise Kitchen', true]]);
  aliceId = me.json.account.id;
});

test('Google tokens are encrypted in the account database', () => {
  const d = accountDb(aliceId);
  const stored = d.prepare('SELECT oauth_json FROM channels WHERE id = ?').get(USERS.alice.channel).oauth_json; d.close();
  assert.match(stored, /^enc:v1:/);
  assert.ok(!stored.includes('RT_alice') && !stored.includes('refresh_token'));
  const raw = fs.readFileSync(path.join(dataDir, 'accounts', aliceId, 'tubedesk.sqlite'));
  assert.equal(raw.includes('RT_alice'), false, 'refresh token must not appear anywhere in the file');
});

test('a second customer gets a separate account and cannot see the first one\'s data', async () => {
  bob = (await signIn('bob')).j;
  bobId = (await bob.call('/api/me')).json.account.id;
  assert.notEqual(bobId, aliceId);
  assert.deepEqual((await bob.call('/api/channels')).json.map(c => c.id), [USERS.bob.channel]);
  assert.deepEqual((await alice.call('/api/channels')).json.map(c => c.id), [USERS.alice.channel]);
  assert.equal((await bob.call(`/api/channels/${USERS.alice.channel}`)).status, 404);
  assert.equal((await bob.call(`/api/channels/${USERS.alice.channel}/videos`)).json.length ?? 0, 0);
});

test('signing in again returns the same account', async () => {
  const again = (await signIn('alice')).j;
  assert.equal((await again.call('/api/me')).json.account.id, aliceId);
});

test('a callback that does not match this browser\'s sign-in is refused', async () => {
  const j = jar();
  const noCookie = await j.call('/oauth/callback?code=CODE_alice&state=abc');
  assert.match(noCookie.location, /signin=expired/);
  const start = await j.call('/auth/google');
  const wrong = await j.call('/oauth/callback?code=CODE_alice&state=not-the-state');
  assert.match(wrong.location, /signin=expired/);
  assert.equal(j.store.td_session, undefined);
  assert.ok(start.location);
});

test('without the YouTube permissions there is no account session', async () => {
  const { j, back } = await signIn('alice', jar(), { code: 'CODE_noyt' });
  assert.match(back.location, /signin=needs_youtube/);
  assert.equal(j.store.td_session, undefined);
});

test('a Google account without a channel still signs in and is told so', async () => {
  const { j, back } = await signIn('nochan');
  assert.match(back.location, /channels=none/);
  assert.deepEqual((await j.call('/api/me')).json.channels, []);
});

test('machine-level and file routes are not available in the hosted service', async () => {
  for (const [method, p] of [['GET', '/api/settings'], ['PUT', '/api/settings'], ['POST', '/api/system/restart'], ['POST', '/api/render'], ['POST', '/api/media/probe'],
    ['POST', '/api/publish/youtube'], ['GET', '/api/backups'], ['POST', '/api/update/apply'], ['POST', '/api/remote/enable'], ['GET', '/api/oauth/url'],
    ['POST', '/api/tools/keyword_research'], ['POST', '/api/packaging/thumbnail/upload'], ['POST', '/api/media/thumbnails/ai'], ['POST', '/api/media/voiceover'], ['POST', '/api/make-video'], ['POST', '/api/index/crawl'], ['POST', '/api/notify/test'],
    ['POST', '/api/ai-clients/connect'], ['GET', '/api/plugin/download'], ['POST', `/api/channels/${USERS.alice.channel}/kind`]]) {
    const r = await alice.call(p, { method, body: method === 'GET' ? undefined : {} });
    assert.equal(r.status, 404, `${method} ${p} → ${r.status}`);
  }
});

test('requests that name a file on the server are refused', async () => {
  const r = await alice.call('/api/radar/score', { method: 'POST', body: { title: 'x', thumbnailPath: '/etc/passwd' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /names a file on the server/);
  const nested = await alice.call('/api/packaging/title/analyze', { method: 'POST', body: { title: 'x', options: { output: '/tmp/a.mp4' } } });
  assert.equal(nested.status, 400);
});

test('platform settings cannot be read or changed from an account', async () => {
  const put = await alice.call('/api/config', { method: 'PUT', body: { yt_api_key: 'stolen' } });
  assert.ok(put.status === 403 || put.status === 400, `status ${put.status}`);
  const local = await alice.call('/api/config', { method: 'PUT', body: { ffmpeg_path: '/bin/sh' } });
  assert.ok(local.status >= 400);
  const ok = await alice.call('/api/config', { method: 'PUT', body: { default_country: 'GB' } });
  assert.equal(ok.status, 200);
  const cfg = JSON.stringify((await alice.call('/api/config')).json);
  assert.ok(!cfg.includes('platform-key') && !cfg.includes('client-secret'));
  assert.equal((await bob.call('/api/config?group=youtube')).json.settings.find(s => s.key === 'default_country').value, 'US', 'one account\'s setting does not change another\'s');
});

test('status shows the account quota and no server paths', async () => {
  const s = (await alice.call('/api/status')).json;
  assert.equal(s.dataDir, null);
  assert.equal(s.quota.limit, 300);
  assert.equal(s.configured.apiKey, true);
  assert.ok(!JSON.stringify(s).includes('platform-key'), 'the platform key itself is never sent');
  assert.ok(!JSON.stringify(s).includes(dataDir));
});

test('channels added by hand are competitors, never owned', async () => {
  const r = await alice.call('/api/channels', { method: 'POST', body: { input: 'UCcomp000000000000000009', kind: 'owned' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.kind, 'competitor');
});

test('changes must come from TubeDesk\'s own pages', async () => {
  const noOrigin = await alice.call('/api/cache/clear', { method: 'POST', body: {}, sameOrigin: false });
  assert.equal(noOrigin.status, 403);
  const foreign = await alice.call('/api/cache/clear', { method: 'POST', body: {}, sameOrigin: false, headers: { origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
  const script = await alice.call('/api/cache/clear', { method: 'POST', body: {}, sameOrigin: false, headers: { 'x-requested-with': 'tubedesk' } });
  assert.equal(script.status, 200);
});

test('files are served only to the account that owns them', async () => {
  const dir = path.join(dataDir, 'accounts', aliceId, 'thumbs'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mine.jpg'), 'alice-image');
  assert.equal((await alice.call('/data/thumbs/mine.jpg')).json, 'alice-image');
  assert.equal((await bob.call('/data/thumbs/mine.jpg')).status, 404);
  for (const p of ['/data/thumbs/..%2F..%2F..%2Fcontrol.sqlite', '/data/thumbs/%2e%2e/tubedesk.sqlite', '/data/secrets/mine.jpg', `/data/thumbs/..%2F..%2F${bobId}%2Ftubedesk.sqlite`]) {
    assert.equal((await alice.call(p)).status, 404, p);
  }
});

test('disconnecting a channel revokes Google access and deletes what was stored', async () => {
  const before = revoked.length;
  const r = await bob.call(`/api/channels/${USERS.bob.channel}/disconnect`, { method: 'POST', body: {} });
  assert.equal(r.status, 200);
  assert.ok(revoked.slice(before).includes('RT_bob'));
  assert.deepEqual((await bob.call('/api/me')).json.channels, []);
  const d = accountDb(bobId);
  assert.equal(d.prepare('SELECT COUNT(*) c FROM channels').get().c, 0);
  assert.equal(d.prepare('SELECT COUNT(*) c FROM videos').get().c, 0); d.close();
  assert.equal((await alice.call('/api/me')).json.channels.length, 1, 'the other account is untouched');
});

test('signing out ends the session', async () => {
  const { j } = await signIn('nochan');
  assert.equal((await j.call('/api/me')).status, 200);
  const token = j.store.td_session.val;
  assert.equal((await j.call('/auth/signout', { method: 'POST', body: {} })).status, 200);
  assert.equal(j.store.td_session, undefined);
  const stale = await fetch(base + '/api/me', { headers: { cookie: `td_session=${token}` } });
  assert.equal(stale.status, 401);
});

test('deleting the account removes its data, its sessions and Google access', async () => {
  const refused = await alice.call('/api/account', { method: 'DELETE', body: {} });
  assert.equal(refused.status, 400);
  const token = alice.store.td_session.val;
  const before = revoked.length;
  const r = await alice.call('/api/account', { method: 'DELETE', body: { confirm: 'delete my account' } });
  assert.deepEqual(r.json, { deleted: true });
  assert.ok(revoked.slice(before).includes('RT_alice'));
  assert.equal(fs.existsSync(path.join(dataDir, 'accounts', aliceId)), false);
  assert.equal((await fetch(base + '/api/me', { headers: { cookie: `td_session=${token}` } })).status, 401);
  const c = new Database(path.join(dataDir, 'control.sqlite'), { readonly: true });
  assert.equal(c.prepare('SELECT COUNT(*) n FROM accounts WHERE id = ?').get(aliceId).n, 0);
  assert.equal(c.prepare('SELECT COUNT(*) n FROM sessions WHERE account_id = ?').get(aliceId).n, 0);
  assert.equal(c.prepare('SELECT COUNT(*) n FROM account_channels WHERE account_id = ?').get(aliceId).n, 0); c.close();
  const fresh = (await signIn('alice')).j;
  assert.notEqual((await fresh.call('/api/me')).json.account.id, aliceId, 'a later sign-in starts a new, empty account');
});
