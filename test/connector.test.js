// The hosted AI connector, end to end: an AI app registers, the customer approves it, the app gets tokens and calls
// tools over MCP. Real hosted server; mock Google and YouTube.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { startMock, calls } from './mock-youtube.js';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-connector-'));
const YT = 'https://www.googleapis.com/auth/youtube.force-ssl', YTA = 'https://www.googleapis.com/auth/yt-analytics.readonly';
const USERS = {
  alice: { sub: 'g-alice', email: 'alice@example.com', name: 'Alice Baker', channel: 'UCowner00000000000000001', title: 'The Parent Plan' },
  bob: { sub: 'g-bob', email: 'bob@example.com', name: 'Bob Stone', channel: 'UCboo0000000000000000004', title: 'BooCrew' },
};
const COMPETITOR = 'UCcomp000000000000000003';
const REDIRECT = 'https://chat.example.com/callback';
let yt, google, child, base;

// Google identity (token, userinfo, "my channel") in front of the shared YouTube data mock.
function startGoogle(ytPort) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const who = (req.headers.authorization || '').replace('Bearer AT_', '');
    const forward = () => { // everything else is YouTube data
      const p = http.request({ host: '127.0.0.1', port: ytPort, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      req.pipe(p);
    };
    if (u.pathname === '/youtube/v3/channels' && u.searchParams.get('mine')) {
      const usr = USERS[who]; if (!usr) return json({ items: [] });
      req.url = `/youtube/v3/channels?part=snippet,statistics,contentDetails&id=${usr.channel}`; return forward();
    }
    if (!['/token', '/userinfo', '/revoke'].includes(u.pathname)) return forward();
    let body = ''; req.on('data', d => body += d);
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      if (u.pathname === '/token') {
        if (form.grant_type === 'refresh_token') return json({ access_token: 'AT_' + form.refresh_token.replace('RT_', ''), expires_in: 3600 });
        const name = String(form.code || '').replace('CODE_', '');
        return USERS[name] ? json({ access_token: 'AT_' + name, refresh_token: 'RT_' + name, expires_in: 3600, scope: `openid ${YT} ${YTA}` }) : json({ error: 'invalid_grant' }, 400);
      }
      if (u.pathname === '/userinfo') return USERS[who] ? json({ sub: USERS[who].sub, email: USERS[who].email, name: USERS[who].name }) : json({ error: 'invalid_token' }, 401);
      json({});
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

function jar() {
  const store = {};
  const take = res => { for (const c of res.headers.getSetCookie?.() || []) { const [kv, ...attrs] = c.split('; '); const i = kv.indexOf('='); const name = kv.slice(0, i), val = kv.slice(i + 1); if (attrs.includes('Max-Age=0') || !val) delete store[name]; else store[name] = val; } };
  const call = async (p, { method = 'GET', body, form, headers = {} } = {}) => {
    const h = { cookie: Object.entries(store).map(([k, v]) => `${k}=${v}`).join('; '), ...headers };
    let payload;
    if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
    else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    if (method !== 'GET') h.origin = base;
    const res = await fetch(p.startsWith('http') ? p : base + p, { method, headers: h, body: payload, redirect: 'manual' });
    take(res);
    const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, text, location: res.headers.get('location'), res };
  };
  return { store, call };
}
async function signIn(name, j = jar()) {
  const start = await j.call('/auth/google');
  const state = new URL(start.location).searchParams.get('state');
  await j.call(`/oauth/callback?code=CODE_${name}&state=${state}`);
  return j;
}
const post = async (p, { json, form, token, headers = {} } = {}) => {
  const h = { ...headers };
  let body;
  if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); } else { h['content-type'] = 'application/json'; body = JSON.stringify(json ?? {}); }
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(base + p, { method: 'POST', headers: h, body });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, json: data, res };
};
let rpcId = 0;
const rpc = async (token, method, params) => (await post('/mcp', { token, json: { jsonrpc: '2.0', id: ++rpcId, method, params } }));
async function tool(token, name, args = {}) {
  const r = await rpc(token, 'tools/call', { name, arguments: args });
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
  const text = r.json.result.content[0].text;
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { isError: r.json.result.isError, data, text };
}
const pkce = () => { const verifier = crypto.randomBytes(32).toString('base64url'); return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }; };
async function register(name = 'Chat Example', redirect_uris = [REDIRECT]) { return post('/oauth/register', { json: { client_name: name, redirect_uris } }); }
const authorizeUrl = (clientId, challenge, extra = {}) => '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st8', ...extra });
/** The whole dance for a signed-in customer: consent page → allow → code → tokens. */
async function connect(j, clientId) {
  const { verifier, challenge } = pkce();
  const page = await j.call(authorizeUrl(clientId, challenge));
  assert.equal(page.status, 200, page.text.slice(0, 200));
  const request = /name="request" value="([^"]+)"/.exec(page.text)[1];
  const done = await j.call('/oauth/authorize', { method: 'POST', form: { request, decision: 'allow' } });
  const back = new URL(done.location);
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get('state'), 'st8');
  const code = back.searchParams.get('code');
  const tok = await post('/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier } });
  return { tok, code, verifier, page, request };
}

before(async () => {
  yt = await startMock(0);
  google = await startGoogle(yt.port);
  const g = `http://127.0.0.1:${google.address().port}`;
  const port = 5600 + Math.floor(Math.random() * 300);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/cloud/main.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TUBEDESK_CLOUD: '1', TUBEDESK_CONNECTOR_YOUTUBE: '1', PORT: String(port), TUBEDESK_BIND: '127.0.0.1', TUBEDESK_DATA_DIR: dataDir, TUBEDESK_NO_SCHEDULER: '1',
      TUBEDESK_SECRET_KEY: crypto.randomBytes(32).toString('hex'), TUBEDESK_PUBLIC_URL: base, TUBEDESK_GOOGLE_CLIENT_ID: 'client-id', TUBEDESK_GOOGLE_CLIENT_SECRET: 'client-secret', TUBEDESK_YT_API_KEY: 'platform-key',
      TUBEDESK_ACCOUNT_QUOTA: '260', TUBEDESK_QUOTA_CREATOR: '260', TUBEDESK_PLATFORM_QUOTA: '420', TUBEDESK_PLATFORM_QUOTA_RESERVE: '0', TUBEDESK_MCP_PER_MINUTE: '1000',
      GOOGLE_TOKEN_URL: `${g}/token`, GOOGLE_AUTH_URL: `${g}/auth`, GOOGLE_USERINFO_URL: `${g}/userinfo`, GOOGLE_REVOKE_URL: `${g}/revoke`,
      YT_API_BASE: `${g}/youtube/v3`, YT_ANALYTICS_BASE: `${g}/v2/reports`, YT_SUGGEST_URL: `${g}/complete/search`, TUBEDESK_RETRY_BASE_MS: '5' },
  });
  let err = ''; child.stderr.on('data', d => err += d);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/healthz')).ok) return; } catch { /* starting */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('hosted server did not start: ' + err);
});
after(() => { child?.kill(); google?.close(); yt?.server.close(); });

let alice, bob, clientId, aliceTok, bobTok;

test('an AI app can discover how to connect from the address alone', async () => {
  const pr = await (await fetch(base + '/.well-known/oauth-protected-resource')).json();
  assert.equal(pr.resource, base + '/mcp');
  assert.deepEqual(pr.authorization_servers, [base]);
  const as = await (await fetch(base + '/.well-known/oauth-authorization-server')).json();
  assert.equal(as.authorization_endpoint, base + '/oauth/authorize');
  assert.equal(as.token_endpoint, base + '/oauth/token');
  assert.equal(as.registration_endpoint, base + '/oauth/register');
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
  const anon = await post('/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  assert.equal(anon.status, 401);
  assert.match(anon.res.headers.get('www-authenticate'), /resource_metadata=".*\/\.well-known\/oauth-protected-resource"/);
  assert.equal((await post('/mcp', { token: 'tda_made_up', json: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status, 401);
});

test('registration takes https or localhost return addresses only, and hands out no secret', async () => {
  for (const bad of [['http://evil.example/cb'], ['javascript:alert(1)'], ['https://ok.example/cb', 'ftp://x/y'], [], ['https://user:pw@x.example/cb'], ['https://x.example/cb#frag']]) {
    assert.equal((await register('Bad', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await register('Local app', ['http://localhost:7777/cb'])).status, 201);
  const r = await register('<b>Chat</b> Example');
  assert.equal(r.status, 201);
  assert.equal(r.json.client_name, 'bChat/b Example');
  assert.equal(r.json.client_secret, undefined);
  assert.equal(r.json.token_endpoint_auth_method, 'none');
  clientId = r.json.client_id;
});

test('a signed-out customer is sent to sign in, then lands on the approval screen', async () => {
  const j = jar();
  const { challenge } = pkce();
  const first = await j.call(authorizeUrl(clientId, challenge));
  assert.equal(first.status, 302);
  assert.match(first.location, /^\/auth\/google\?next=/);
  const start = await j.call(first.location);
  const state = new URL(start.location).searchParams.get('state');
  const back = await j.call(`/oauth/callback?code=CODE_alice&state=${state}`);
  assert.match(back.location, /^\/oauth\/authorize\?/);
  const page = await j.call(back.location);
  assert.equal(page.status, 200);
  assert.match(page.text, /Let the app at chat.example.com use your TubeDesk account\?/); assert.match(page.text, /calls itself <strong>bChat\/b Example<\/strong>/);
  assert.match(page.text, /alice@example\.com/);
  assert.match(page.text, /chat\.example\.com/);
  assert.match(page.res.headers.get('content-security-policy'), /form-action 'self' https:\/\/chat\.example\.com/);
  alice = j;
  // a forged "next" cannot send the customer somewhere else after sign-in
  const forged = await jar().call('/auth/google?next=' + encodeURIComponent('/oauth/authorize?client_id=x') + '&sig=nope');
  assert.ok(!(forged.res.headers.getSetCookie() || []).some(c => c.startsWith('td_next=') && !c.includes('Max-Age=0')));
});

test('requests that are not valid never redirect to an unregistered address', async () => {
  const { challenge } = pkce();
  const wrong = await alice.call(authorizeUrl(clientId, challenge, { redirect_uri: 'https://attacker.example/cb' }));
  assert.equal(wrong.status, 400);
  assert.equal(wrong.location, null);
  assert.equal((await alice.call(authorizeUrl('c_unknown', challenge))).status, 400);
  const noPkce = await alice.call(authorizeUrl(clientId, challenge, { code_challenge_method: 'plain' }));
  assert.equal(noPkce.status, 400); assert.equal(noPkce.location, null);
  const implicit = await alice.call(authorizeUrl(clientId, challenge, { response_type: 'token' }));
  assert.equal(implicit.status, 400); assert.equal(implicit.location, null);
});

test('cancelling tells the app the customer said no', async () => {
  const { challenge } = pkce();
  const page = await alice.call(authorizeUrl(clientId, challenge));
  const request = /name="request" value="([^"]+)"/.exec(page.text)[1];
  const denied = await alice.call('/oauth/authorize', { method: 'POST', form: { request, decision: 'deny' } });
  const u = new URL(denied.location);
  assert.equal(u.searchParams.get('error'), 'access_denied');
  assert.equal(u.searchParams.get('code'), null);
});

test('one customer cannot approve with a screen that was shown to another', async () => {
  bob = await signIn('bob');
  const { challenge } = pkce();
  const page = await alice.call(authorizeUrl(clientId, challenge));
  const request = /name="request" value="([^"]+)"/.exec(page.text)[1];
  assert.equal((await bob.call('/oauth/authorize', { method: 'POST', form: { request, decision: 'allow' } })).status, 400);
  assert.equal((await bob.call('/oauth/authorize', { method: 'POST', form: { request: request.slice(0, -3) + 'abc', decision: 'allow' } })).status, 400);
  assert.equal((await jar().call('/oauth/authorize', { method: 'POST', form: { request, decision: 'allow' } })).status, 401);
});

test('the code works once, only with the right proof; replaying it cuts the connection', async () => {
  const { verifier, challenge } = pkce();
  const page = await alice.call(authorizeUrl(clientId, challenge));
  const request = /name="request" value="([^"]+)"/.exec(page.text)[1];
  const code = new URL((await alice.call('/oauth/authorize', { method: 'POST', form: { request, decision: 'allow' } })).location).searchParams.get('code');
  const args = { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT };
  assert.equal((await post('/oauth/token', { form: { ...args, code_verifier: 'wrong-verifier' } })).status, 400);
  assert.equal((await post('/oauth/token', { form: { ...args, code_verifier: verifier, redirect_uri: 'https://other.example/cb' } })).status, 400);
  assert.equal((await post('/oauth/token', { form: { ...args, code_verifier: verifier, client_id: 'c_other' } })).status, 400);
  const good = await post('/oauth/token', { form: { ...args, code_verifier: verifier } });
  assert.equal(good.status, 200);
  assert.equal(good.json.token_type, 'Bearer');
  assert.ok(good.json.access_token && good.json.refresh_token && good.json.expires_in === 3600);
  assert.equal((await rpc(good.json.access_token, 'ping')).status, 200);
  const replay = await post('/oauth/token', { form: { ...args, code_verifier: verifier } });
  assert.equal(replay.status, 400);
  assert.equal((await rpc(good.json.access_token, 'ping')).status, 401, 'tokens from a replayed code are revoked');
});

test('connecting gives each customer their own tokens', async () => {
  aliceTok = (await connect(alice, clientId)).tok.json;
  bobTok = (await connect(bob, clientId)).tok.json;
  assert.ok(aliceTok.access_token && bobTok.access_token && aliceTok.access_token !== bobTok.access_token);
  const init = await rpc(aliceTok.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.json.result.protocolVersion, '2025-06-18');
  assert.equal(init.json.result.serverInfo.name, 'tubedesk');
  assert.match(init.json.result.instructions, /Call "start" first/);
  assert.equal((await post('/mcp', { token: aliceTok.access_token, json: { jsonrpc: '2.0', method: 'notifications/initialized' } })).status, 202);
});

test('the tool list follows the directory rules', async () => {
  const tools = (await rpc(aliceTok.access_token, 'tools/list')).json.result.tools;
  assert.equal(tools[0].name, 'start');
  assert.ok(tools.length >= 25);
  for (const t of tools) {
    assert.ok(t.name.length <= 64 && /^[a-z][a-z0-9_]*$/.test(t.name), t.name);
    assert.ok(t.title && t.description && t.inputSchema?.type === 'object', t.name);
    assert.equal(t.annotations.title, t.title);
    assert.equal(typeof t.annotations.readOnlyHint, 'boolean', t.name);
    assert.equal(typeof t.annotations.destructiveHint, 'boolean', t.name);
    if (t.annotations.readOnlyHint) assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.ok(!/render|voiceover|make_video|make_thumbnail|make_shorts|generate_image|tubedesk_api|^publish_/.test(t.name), `${t.name} must not be offered by the hosted connector`);
  }
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  for (const n of ['start', 'channel_report', 'keyword_research', 'list_comments', 'score_title']) assert.equal(byName[n].annotations.readOnlyHint, true, n);
  for (const n of ['apply_bulk_edit', 'reply_to_comment', 'add_competitor', 'update_settings', 'preview_bulk_edit']) assert.equal(byName[n].annotations.readOnlyHint, false, n);
  for (const n of ['apply_bulk_edit', 'remove_competitor', 'untrack_keyword']) assert.equal(byName[n].annotations.destructiveHint, true, n);
  assert.equal(new Set(tools.map(t => t.name)).size, tools.length);
});

test('start returns the channel, its biggest problems and material for ideas', async () => {
  let s;
  for (let i = 0; i < 40; i++) { s = (await tool(aliceTok.access_token, 'start')).data; if (s.connected && !s.stillLoading) break; await new Promise(r => setTimeout(r, 250)); }
  assert.equal(s.connected, true);
  assert.equal(s.channel.title, 'The Parent Plan');
  assert.equal(s.channel.analyticsConnected, true);
  assert.ok(s.fixes.length >= 1 && s.fixes.length <= 3);
  for (const f of s.fixes) { assert.ok(f.problem && f.videosAffected > 0 && typeof f.tubedeskCanApply === 'boolean'); assert.ok(f.examples.length <= 3); }
  assert.ok(Array.isArray(s.ideaMaterial.recentUploads) && s.ideaMaterial.recentUploads.length > 0);
  assert.ok(s.report.health.total > 0 && !('issues' in s.report.health), 'the per-video list is summarised, not dumped');
  assert.match(s.howToUse, /seven video ideas/);
});

test('each token reaches only its own account', async () => {
  let b; for (let i = 0; i < 40; i++) { b = (await tool(bobTok.access_token, 'start')).data; if (b.connected && !b.stillLoading) break; await new Promise(r => setTimeout(r, 250)); }
  assert.equal(b.channel.title, 'BooCrew');
  const added = await tool(aliceTok.access_token, 'add_competitor', { input: COMPETITOR, note: 'same niche' });
  assert.equal(added.isError, false, added.text);
  const aliceList = (await tool(aliceTok.access_token, 'list_channels')).data.map(c => c.id).sort();
  const bobList = (await tool(bobTok.access_token, 'list_channels')).data.map(c => c.id).sort();
  assert.deepEqual(aliceList, [COMPETITOR, USERS.alice.channel].sort());
  assert.deepEqual(bobList, [USERS.bob.channel]);
  assert.equal((await tool(bobTok.access_token, 'list_competitors')).data.competitors.length, 0);
  // asking for the other customer's channel by id finds nothing in this account, and says so
  const peek = await tool(bobTok.access_token, 'channel_videos', { channelId: USERS.alice.channel });
  assert.equal(peek.isError, true);
  assert.match(peek.text, /is not a channel in this TubeDesk account/);
  assert.ok(!peek.text.includes('The Parent Plan'), 'nothing about the other account comes back');
  await tool(aliceTok.access_token, 'update_settings', { settings: { default_country: 'GB' } });
  const bobCountry = (await tool(bobTok.access_token, 'get_settings', { group: 'youtube' })).data.settings.find(x => x.key === 'default_country').value;
  assert.equal(bobCountry, 'US');
});

test('an impressions report with no data says the zeros are missing, not real', async () => {
  const r = await tool(aliceTok.access_token, 'click_through_report', { days: 28 });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.totals.impressions, 0);
  assert.match(r.data.note, /The zeros here are missing data, not real numbers/);
});

test('bad tool calls come back as readable errors, not crashes', async () => {
  const t = aliceTok.access_token;
  for (const [name, args, re] of [
    ['keyword_research', {}, /needs "q"/], ['keyword_research', { q: 'x', file: '/etc/passwd' }, /"file" is not an input/], ['channel_videos', { limit: 'ten' }, /must be a whole number/],
    ['channel_videos', { sort: 'random' }, /must be one of/], ['no_such_tool', {}, /Unknown tool/], ['tubedesk_api', { path: '/api/settings' }, /Unknown tool/],
    ['update_settings', { settings: { yt_api_key: 'x' } }, /./], ['update_settings', { settings: { ffmpeg_path: '/bin/sh' } }, /./], ['apply_bulk_edit', { batchId: 999999 }, /./],
    ['channel_report', { channelId: 'UCnotinthisaccount000099' }, /"UCnotinthisaccount000099" is not a channel in this TubeDesk account\. Leave channelId out/],
    ['untrack_keyword', { id: 424242 }, /^Error: No tracked keyword has id 424242\./], ['remove_competitor', { competitorId: 'UCnotinthisaccount000099' }, /is not a tracked competitor of this channel/],
    ['start_title_test', { videoId: 'x', titles: ['B'] }, /^Error: Running A\/B tests needs the Creator plan\./],
  ]) {
    const r = await tool(t, name, args);
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(r.text, re, r.text);
    assert.ok(!/at .*\.js:\d+/.test(r.text) && !r.text.includes(dataDir), 'no stack traces or server paths');
  }
  assert.equal((await rpc(t, 'no/such/method')).json.error.code, -32601);
  assert.equal((await post('/mcp', { token: t, json: { hello: 'world' } })).json.error.code, -32600);
  const batch = await post('/mcp', { token: t, json: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }] });
  assert.deepEqual(batch.json.map(m => m.id), [1, 2]);
  assert.equal((await fetch(base + '/mcp', { headers: { authorization: `Bearer ${t}` } })).status, 405);
});

test('edits are previewed first, change YouTube only when applied, and can be undone', async () => {
  const t = aliceTok.access_token;
  const vids = (await tool(t, 'channel_videos', { limit: 2 })).data.videos;
  // on the Free plan a preview works but applying it asks for the Creator plan
  const freePreview = await tool(t, 'preview_bulk_edit', { videoIds: [vids[0].id], ops: [{ field: 'title', action: 'set', value: 'Free plan preview' }] });
  assert.equal(freePreview.isError, false, freePreview.text);
  const refused = await tool(t, 'apply_bulk_edit', { batchId: freePreview.data.id ?? freePreview.data.batchId ?? freePreview.data.batch?.id });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /needs the Creator plan\./);
  const c = new Database(path.join(dataDir, 'control.sqlite')); c.prepare("UPDATE accounts SET plan = 'creator' WHERE email = 'alice@example.com'").run(); c.close();
  const id = vids[0].id;
  const putsBefore = calls.filter(c => c.method === 'PUT' && c.path.endsWith('/videos')).length;
  const preview = await tool(t, 'preview_bulk_edit', { videoIds: [id], ops: [{ field: 'title', action: 'set', value: 'A clearer title for this video' }] });
  assert.equal(preview.isError, false, preview.text);
  assert.match(preview.data.next, /call apply_bulk_edit with batchId \d+/, 'the next step names this connector\'s own tool');
  const batchId = preview.data.id ?? preview.data.batchId ?? preview.data.batch?.id;
  assert.ok(Number.isInteger(batchId), preview.text.slice(0, 300));
  assert.equal(calls.filter(c => c.method === 'PUT' && c.path.endsWith('/videos')).length, putsBefore, 'a preview changes nothing on YouTube');
  const applied = await tool(t, 'apply_bulk_edit', { batchId });
  assert.equal(applied.isError, false, applied.text);
  const puts = calls.filter(c => c.method === 'PUT' && c.path.endsWith('/videos'));
  assert.equal(puts.length, putsBefore + 1);
  assert.equal(puts.at(-1).body.snippet.title, 'A clearer title for this video');
  assert.equal(puts.at(-1).auth, 'Bearer AT_alice', 'the change is made with this customer\'s own Google access');
  const undone = await tool(t, 'undo_bulk_edit', { batchId });
  assert.equal(undone.isError, false, undone.text);
  assert.ok(!/bulk_undo|bulk_apply/.test(undone.text + preview.text), 'no tool names this connector does not have');
  assert.match(undone.data.summary, /^Put the earlier values back on 1 video\.$/);
  assert.equal(calls.filter(c => c.method === 'PUT' && c.path.endsWith('/videos')).at(-1).body.snippet.title, vids[0].title);
  // the other customer cannot apply or undo this batch
  assert.equal((await tool(bobTok.access_token, 'undo_bulk_edit', { batchId })).isError, true);
});

test('refreshing rotates tokens; reusing an old refresh token cuts the connection', async () => {
  const r1 = await post('/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: bobTok.refresh_token, client_id: clientId } });
  assert.equal(r1.status, 200);
  assert.notEqual(r1.json.access_token, bobTok.access_token);
  assert.equal((await rpc(bobTok.access_token, 'ping')).status, 401, 'the old access token stops working');
  assert.equal((await rpc(r1.json.access_token, 'ping')).status, 200);
  assert.equal((await post('/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: r1.json.refresh_token, client_id: 'c_other' } })).status, 400);
  const reuse = await post('/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: bobTok.refresh_token, client_id: clientId } });
  assert.equal(reuse.status, 400);
  assert.equal((await rpc(r1.json.access_token, 'ping')).status, 401, 'a replayed refresh token revokes the connection');
  bobTok = (await connect(bob, clientId)).tok.json;
  assert.equal((await rpc(bobTok.access_token, 'ping')).status, 200);
});

test('the daily allowance is enforced per customer and for everyone together', async () => {
  const search = async (tok, i) => tool(tok, 'find_outliers', { q: `quota topic ${i} ${Math.random().toString(36).slice(2, 7)}` });
  let aliceErr = null, aliceOk = 0;
  for (let i = 0; i < 6 && !aliceErr; i++) { const r = await search(aliceTok.access_token, i); if (r.isError) aliceErr = r.text; else aliceOk++; }
  assert.ok(aliceOk >= 1, 'some research works before the limit');
  // the refusal is exact: either nothing is left, or this request needs more than what is left
  assert.match(aliceErr, /This account has used today's YouTube data allowance|This needs 100 units of YouTube data and this account has \d+ left today \(\d+ of 260 used\)/);
  const usage = (await tool(aliceTok.access_token, 'usage_today')).data;
  assert.equal(usage.account.limit, 260);
  assert.ok(usage.account.units > 100 && usage.account.units <= 260);
  // bob has barely used his own allowance, but the platform total is nearly spent
  let bobErr = null;
  for (let i = 0; i < 6 && !bobErr; i++) { const r = await search(bobTok.access_token, i); if (r.isError) bobErr = r.text; }
  assert.match(bobErr, /shared YouTube allowance/);
  // what is already loaded still works
  assert.equal((await tool(bobTok.access_token, 'channel_videos', { limit: 1 })).isError, false);
});

test('the customer sees connected apps and can disconnect one', async () => {
  const list = (await alice.call('/api/connections')).json;
  assert.ok(list.length >= 1 && list.every(c => c.app === 'bChat/b Example' && c.connectedAt));
  assert.ok(!JSON.stringify(list).includes(aliceTok.access_token));
  assert.equal((await bob.call(`/api/connections/${list[0].id}`, { method: 'DELETE' })).status, 404, 'not another customer\'s connection');
  for (const c of list) assert.equal((await alice.call(`/api/connections/${c.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await rpc(aliceTok.access_token, 'ping')).status, 401);
  assert.deepEqual((await alice.call('/api/connections')).json, []);
  assert.equal((await post('/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: aliceTok.refresh_token, client_id: clientId } })).status, 400);
});

test('an app can give its token back, and deleting the account ends every connection', async () => {
  const fresh = (await connect(bob, clientId)).tok.json;
  assert.equal((await post('/oauth/revoke', { form: { token: fresh.access_token } })).status, 200);
  assert.equal((await rpc(fresh.access_token, 'ping')).status, 401);
  assert.equal((await rpc(bobTok.access_token, 'ping')).status, 200);
  assert.equal((await bob.call('/api/account', { method: 'DELETE', body: { confirm: 'delete my account' } })).status, 200);
  assert.equal((await rpc(bobTok.access_token, 'ping')).status, 401);
});
