// Free launch mode, the change log, product events, emails, per-account ceilings, one channel per account and the
// data download, against the real hosted server (mock Google, YouTube and Resend).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { boot, signIn } from './hosted-harness.mjs';

const SECRET = crypto.randomBytes(32).toString('hex');
const REDIRECT = 'https://chat.example.com/callback';
const mail = [];
let s, resend, CH, VIDEO, VIDEO2, bob;

const ctl = fn => { const c = new Database(path.join(s.dataDir, 'control.sqlite')); try { return fn(c); } finally { c.close(); } };
const eventsOf = name => ctl(c => c.prepare('SELECT * FROM events WHERE name = ?').all(name));
/** A request with its status and headers. */
async function req(cookie, p, { method = 'GET', body, headers = {}, rawBody } = {}) {
  const res = await fetch(s.base + p, { method, redirect: 'manual', headers: { cookie, origin: s.base, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch { /* not JSON */ }
  return { status: res.status, json, buf, headers: res.headers, text: buf.toString('utf8') };
}
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };
const mailTo = (to, kind) => mail.filter(m => m.body.to[0] === to && (!kind || m.body.tags[0].value === kind));

before(async () => {
  resend = await new Promise(r => {
    const srv = http.createServer((q, res) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { mail.push({ auth: q.headers.authorization, body: JSON.parse(b || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"id":"em_1"}'); }); });
    srv.listen(0, '127.0.0.1', () => r(srv));
  });
  s = await boot(7300 + Math.floor(Math.random() * 600), {
    TUBEDESK_LAUNCH_PLAN: 'creator', TUBEDESK_SECRET_KEY: SECRET, TUBEDESK_RESEND_API_KEY: 're_live_test', RESEND_API_BASE: `http://127.0.0.1:${resend.address().port}`,
    TUBEDESK_SHORTS_JOBS_PER_DAY: '2', TUBEDESK_UPLOADS_PER_HOUR: '2', TUBEDESK_TOOL_CALLS_PER_MINUTE: '8', TUBEDESK_STRIPE_SECRET_KEY: 'sk_test_x', TUBEDESK_STRIPE_WEBHOOK_SECRET: 'whsec_x', TUBEDESK_STRIPE_PRICE_CREATOR_MONTH: 'price_c',
  });
  for (let i = 0; i < 80; i++) {
    const me = await s.call('/api/me'); CH = me.channels?.[0]?.id;
    const v = CH && await s.call(`/api/channels/${CH}/videos?format=long&limit=5`);
    if (v?.videos?.length >= 2) { VIDEO = v.videos[0].id; VIDEO2 = v.videos[1].id; break; }
    await new Promise(r => setTimeout(r, 250));
  }
  assert.ok(VIDEO && VIDEO2, 'the test channel has videos');
});
after(() => { s?.stop(); resend?.close(); });

test('launch mode: a brand-new account is on Creator for free, and the app is told so', async () => {
  const me = await s.call('/api/me');
  assert.equal(me.launchFree, true);
  assert.equal(me.account.plan, 'creator');
  assert.deepEqual(me.features.off, []);
  assert.equal(ctl(c => c.prepare('SELECT plan FROM accounts').get().plan), 'free', 'nothing was bought: the stored plan is still Free');
  assert.ok(me.account.createdAt, 'when the account joined is on record, for the founding-member promise');
  const b = await s.call('/api/billing');
  assert.equal(b.launchFree, true); assert.equal(b.plan, 'creator'); assert.equal(b.paidPlan, 'free');
  assert.deepEqual(b.available, [], 'nothing is for sale');
  assert.match(b.launchNote, /30 days' notice and a founding-member discount/);
});

test('launch mode: checkout refuses with a plain message', async () => {
  const r = await req(s.cookie, '/api/billing/checkout', { method: 'POST', body: { plan: 'creator', interval: 'month' } });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /free while we launch/);
  assert.ok(!r.json.url);
});

test('launch mode: a new account applies a fix without paying, and it shows on Recent changes with Undo', async () => {
  const p = await s.call('/api/bulk/preview', { method: 'POST', body: { channelId: CH, videoIds: [VIDEO], ops: [{ field: 'tags', action: 'add', value: 'ops2tag' }] } });
  assert.equal(p.ready, 1);
  const applied = await req(s.cookie, `/api/bulk/${p.batchId}/apply`, { method: 'POST', body: {} });
  assert.equal(applied.status, 200, applied.text.slice(0, 200)); // not 402
  assert.equal(applied.json.applied, 1);
  let { changes } = await s.call(`/api/changes?channelId=${CH}`);
  assert.equal(changes.length, 1);
  assert.deepEqual([changes[0].kind, changes[0].actor, changes[0].videoId, changes[0].summary], ['bulk_edit', 'you', VIDEO, 'Tags changed on 1 video']);
  assert.deepEqual(changes[0].undo, { available: true, method: 'POST', path: `/api/bulk/${p.batchId}/undo` });
  assert.ok(Date.now() - Date.parse(changes[0].at) < 60_000);
  // the Undo the screen offers is a real one
  const undone = await req(s.cookie, changes[0].undo.path, { method: 'POST', body: {} });
  assert.equal(undone.status, 200);
  ({ changes } = await s.call('/api/changes'));
  assert.deepEqual(changes.map(c => [c.kind, c.summary, !!c.undoneAt, c.undo.available]), [['bulk_undo', 'Put back the earlier tags on 1 video', false, false], ['bulk_edit', 'Tags changed on 1 video', true, false]]);
  assert.equal((await fetch(s.base + '/api/changes')).status, 401, 'the log needs a session');
});

test('every other change on YouTube is logged too, without titles or comment text, and says why it cannot be undone here', async () => {
  const reply = await req(s.cookie, '/api/comments/reply', { method: 'POST', body: { channelId: CH, parentId: 'Ugz0000000001', text: 'Thank you for this very private reply' } });
  assert.equal(reply.status, 200, reply.text.slice(0, 200));
  const list = await req(s.cookie, `/api/channels/${CH}/playlists`, { method: 'POST', body: { title: 'My hidden playlist name' } });
  assert.equal(list.status, 200, list.text.slice(0, 200));
  const two = await s.call('/api/bulk/preview', { method: 'POST', body: { channelId: CH, videoIds: [VIDEO, VIDEO2], ops: [{ field: 'title', action: 'append', value: ' (updated)', separator: '' }, { field: 'description', action: 'append', value: 'More at example.com' }] } });
  assert.equal((await s.call(`/api/bulk/${two.batchId}/apply`, { method: 'POST', body: {} })).applied, 2);
  const { changes } = await s.call('/api/changes?limit=3');
  assert.deepEqual(changes.map(c => [c.kind, c.summary, c.videoId]), [['bulk_edit', 'Title and description changed on 2 videos', null], ['playlist', 'Playlist created', null], ['comment_reply', 'Reply posted to 1 comment', null]]);
  assert.equal(changes[1].undo.available, false); assert.match(changes[1].undo.reason, /YouTube Studio/);
  assert.match(changes[2].undo.reason, /delete it on YouTube/);
  // the stored summaries never hold YouTube text; the video's current title is looked up when the list is shown, not stored
  const all = JSON.stringify((await s.call('/api/changes')).changes.map(c => [c.kind, c.summary, c.undo]));
  assert.ok(!/private reply|hidden playlist|updated\)|example\.com/.test(all), 'summaries hold no titles, descriptions or comment text');
  await s.call(`/api/bulk/${two.batchId}/undo`, { method: 'POST', body: {} });
});

test('launch mode: the plan\'s limits still hold', async () => {
  const me = await s.call('/api/me');
  assert.deepEqual([me.limits.channels, me.limits.seats, me.limits.competitors, me.limits.shortsPerMonth], [5, 1, 15, 20]);
  const invite = await req(s.cookie, '/api/team/invite', { method: 'POST', body: { email: 'friend@example.com' } });
  assert.equal(invite.status, 402, 'team seats are not part of Creator, launch or not');
  const acct = ctl(c => c.prepare('SELECT id FROM accounts').get().id);
  ctl(c => c.prepare('INSERT INTO usage (account_id, period, key, n) VALUES (?, ?, ?, 20)').run(acct, new Date().toISOString().slice(0, 7), 'shorts'));
  const cut = await req(s.cookie, `/api/shorts/make/${VIDEO}`, { method: 'POST', body: {} });
  assert.equal(cut.status, 402); assert.match(cut.json.error, /20 videos this month/);
  ctl(c => c.prepare("DELETE FROM usage WHERE key = 'shorts'").run());
  const q = await s.call('/api/quota');
  assert.equal(q.today.limit, 1500, 'the daily YouTube allowance is Creator\'s, not unlimited');
});

test('per-account ceilings: Shorts jobs a day and uploads an hour answer 429 with Retry-After', async () => {
  const cut = () => req(s.cookie, `/api/shorts/make/${VIDEO}`, { method: 'POST', body: {} });
  const first = [await cut(), await cut()];
  assert.ok(first.every(r => r.status !== 429 && r.status !== 402), `the first two are let through to the Shorts maker (${first.map(r => r.status)})`);
  const third = await cut();
  assert.equal(third.status, 429);
  assert.match(third.json.error, /2 Shorts jobs in the last day/);
  assert.ok(Number(third.headers.get('retry-after')) > 23 * 3600);

  const put = () => req(s.cookie, `/api/uploads?videoId=${VIDEO}&name=a.mp4`, { method: 'PUT', rawBody: 'not a video', headers: { 'content-type': 'application/octet-stream' } });
  const ups = [await put(), await put()];
  assert.ok(ups.every(r => r.status !== 429), `the first two reach the upload check (${ups.map(r => r.status)})`);
  const over = await put();
  assert.equal(over.status, 429);
  assert.match(over.json.error, /2 uploads in the last hour/);
  assert.ok(Number(over.headers.get('retry-after')) > 3000);
});

test('a JSON request larger than 200 kB is refused in plain words', async () => {
  const r = await req(s.cookie, '/api/bulk/preview', { method: 'POST', body: { channelId: CH, ops: [{ field: 'description', action: 'set', value: 'x'.repeat(300_000) }] } });
  assert.equal(r.status, 413);
  assert.equal(r.json.error, 'That request is larger than TubeDesk accepts.');
  const ok = await req(s.cookie, '/api/bulk/preview', { method: 'POST', body: { channelId: CH, videoIds: [VIDEO], ops: [{ field: 'description', action: 'set', value: 'x'.repeat(4000) }] } });
  assert.equal(ok.status, 200);
});

test('an AI app\'s changes are logged under its name, connecting it is an event, and its tool calls have a ceiling', async () => {
  const post = async (p, { json, form, token } = {}) => {
    const h = {}; let body;
    if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); } else { h['content-type'] = 'application/json'; body = JSON.stringify(json ?? {}); }
    if (token) h.authorization = `Bearer ${token}`;
    const res = await fetch(s.base + p, { method: 'POST', headers: h, body });
    const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, json: data, headers: res.headers };
  };
  const client = (await post('/oauth/register', { json: { client_name: 'Chat Example', redirect_uris: [REDIRECT] } })).json;
  const verifier = crypto.randomBytes(32).toString('base64url'), challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const consent = await req(s.cookie, '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'x' }));
  const request = /name="request" value="([^"]+)"/.exec(consent.text)[1];
  const allow = await req(s.cookie, '/oauth/authorize', { method: 'POST', rawBody: new URLSearchParams({ request, decision: 'allow' }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const code = new URL(allow.headers.get('location')).searchParams.get('code');
  assert.equal(eventsOf('ai_app_connected').length, 0);
  const tok = (await post('/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: REDIRECT, code_verifier: verifier } })).json;
  assert.ok(tok.access_token);
  const connected = eventsOf('ai_app_connected');
  assert.equal(connected.length, 1); assert.equal(connected[0].props_json, null, 'the app\'s name is not in the event');

  let id = 0;
  const tool = (name, args = {}) => post('/mcp', { token: tok.access_token, json: { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } } });
  const out = r => JSON.parse(r.json.result.content[0].text);
  const pre = out(await tool('preview_bulk_edit', { videoIds: [VIDEO2], ops: [{ field: 'tags', action: 'add', value: 'from-ai' }] }));
  const done = await tool('apply_bulk_edit', { batchId: pre.batchId });
  assert.equal(done.json.result.isError, false, JSON.stringify(done.json).slice(0, 300));
  const { changes } = await s.call('/api/changes?limit=1');
  assert.deepEqual([changes[0].actor, changes[0].kind, changes[0].videoId], ['ai:Chat Example', 'bulk_edit', VIDEO2]);
  await tool('undo_bulk_edit', { batchId: pre.batchId });

  // 3 calls so far of the 8 a minute this server allows
  for (let i = 0; i < 5; i++) assert.equal((await tool('list_bulk_edits')).status, 200);
  const over = await tool('list_bulk_edits');
  assert.equal(over.status, 429);
  assert.equal(over.json.error.message, 'Your AI app is calling TubeDesk too fast. Wait a minute and try again.');
  assert.ok(Number(over.headers.get('retry-after')) >= 1 && Number(over.headers.get('retry-after')) <= 60);
  const batch = await post('/mcp', { token: tok.access_token, json: [{ jsonrpc: '2.0', id: 90, method: 'tools/call', params: { name: 'list_bulk_edits', arguments: {} } }, { jsonrpc: '2.0', id: 91, method: 'tools/list' }] });
  assert.equal(batch.status, 429, 'batched calls count too');
  assert.equal((await post('/mcp', { token: tok.access_token, json: { jsonrpc: '2.0', id: 92, method: 'tools/list' } })).status, 200, 'listing tools is not a tool call');
});

test('events were recorded along the way, with no account data in them', async () => {
  let home; for (let i = 0; i < 40; i++) { home = await s.call('/api/app/home'); if (home.connected && !home.stillLoading) break; await new Promise(r => setTimeout(r, 250)); }
  await s.call('/api/app/home');
  const rows = ctl(c => c.prepare('SELECT name, COUNT(*) n FROM events GROUP BY name').all());
  const n = Object.fromEntries(rows.map(r => [r.name, r.n]));
  assert.equal(n.signed_up, 1); assert.equal(n.channel_connected, 1); assert.equal(n.first_report_seen, 1, 'the first report is counted once');
  assert.equal(n.fix_applied, 3, 'three batches were applied (undos are not fixes)'); assert.equal(n.active, 1);
  const all = JSON.stringify(ctl(c => c.prepare('SELECT * FROM events').all()));
  assert.ok(!/alice|example\.com|Parent Plan|UCowner|ops2tag/.test(all), 'no email, channel or video data in events');
  assert.deepEqual(JSON.parse(ctl(c => c.prepare("SELECT props_json p FROM events WHERE name = 'channel_connected'").get().p)), { channels: 1 });
});

test('the welcome email went out on sign-up, and its link unsubscribes in one click', async () => {
  const [welcome] = await waitFor(() => (mailTo('alice@example.com', 'welcome').length ? mailTo('alice@example.com', 'welcome') : null));
  assert.equal(welcome.auth, 'Bearer re_live_test');
  assert.equal(welcome.body.from, 'TubeDesk <support@gettubedesk.com>');
  assert.match(welcome.body.text, /LLCreativity LLC, 11185 Egeria Dr, Odessa, Florida 33556/);
  const link = /<(.+)>/.exec(welcome.body.headers['List-Unsubscribe'])[1];
  assert.ok(link.startsWith(s.base + '/email/unsubscribe?t=')); assert.ok(welcome.body.text.includes(link));
  assert.equal(welcome.body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.equal((await s.call('/api/me')).emails.product, true);

  const bad = await fetch(s.base + '/email/unsubscribe?t=' + encodeURIComponent(new URL(link).searchParams.get('t').slice(0, -3) + 'abc'));
  assert.equal(bad.status, 400);
  assert.equal((await s.call('/api/me')).emails.product, true);
  const page = await fetch(link); // no cookie, no sign-in
  assert.equal(page.status, 200); assert.match(await page.text(), /You are unsubscribed/);
  assert.equal((await s.call('/api/me')).emails.product, false);
  // back on from the Account screen, then off again the way a mail app does it (a POST with no browser origin)
  assert.equal((await req(s.cookie, '/api/account/emails', { method: 'PUT', body: { product: true } })).json.emails.product, true);
  assert.equal((await req(s.cookie, '/api/account/emails', { method: 'PUT', body: { product: 'yes' } })).status, 400);
  const one = await fetch(link, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.equal(one.status, 200); assert.deepEqual(await one.json(), { unsubscribed: true });
  assert.equal((await s.call('/api/me')).emails.product, false);
  assert.equal(ctl(c => c.prepare('SELECT email_opt_out o FROM email_prefs').get().o), 1);
});

test('the owner can choose the inbox account emails go to, and go back to the sign-in address', async () => {
  let me = await s.call('/api/me');
  assert.equal(me.emails.to, 'alice@example.com'); assert.equal(me.emails.needsAddress, false);
  assert.equal((await req(s.cookie, '/api/account/contact-email', { method: 'PUT', body: { email: 'nope' } })).status, 400);
  assert.equal((await req(s.cookie, '/api/account/contact-email', { method: 'PUT', body: { email: 'a@pages.plusgoogle.com' } })).status, 400);
  const set = await req(s.cookie, '/api/account/contact-email', { method: 'PUT', body: { email: 'Alice.Inbox@Example.com' } });
  assert.equal(set.status, 200); assert.equal(set.json.emails.to, 'alice.inbox@example.com');
  assert.equal((await s.call('/api/me')).emails.to, 'alice.inbox@example.com');
  assert.equal(mailTo('alice.inbox@example.com', 'welcome').length, 0, 'no second welcome for someone who already had an inbox');
  const back = await req(s.cookie, '/api/account/contact-email', { method: 'PUT', body: { email: '' } });
  assert.equal(back.json.emails.to, 'alice@example.com');
});

test('a channel connected to one account cannot be connected to another', async () => {
  bob = await signIn(s.base, 'bob'); // bob's Google account manages the same YouTube channel
  assert.match(bob.location, /channels=taken/);
  const me = await bob.call('/api/me');
  assert.equal(me.user.email, 'bob@example.com'); assert.deepEqual(me.channels, [], 'nothing was connected to the second account');
  assert.equal(me.support, 'support@gettubedesk.com');
  const links = ctl(c => c.prepare('SELECT a.email FROM account_channels ac JOIN accounts a ON a.id = ac.account_id WHERE ac.channel_id = ?').all(CH));
  assert.deepEqual(links.map(l => l.email), ['alice@example.com']);
  assert.equal((await s.call('/api/me')).channels.length, 1, 'the first account is untouched');
  assert.equal(eventsOf('channel_connected').length, 1);
  const app = await (await fetch(s.base + '/app.js')).text();
  assert.match(app, /already connected to another TubeDesk account/); assert.match(app, /Disconnect it there first/);
});

test('team: a paying Agency account keeps its plan in launch mode, the invite is emailed once, and a teammate\'s changes carry their name', async () => {
  ctl(c => c.prepare("UPDATE accounts SET plan = 'agency' WHERE email = 'alice@example.com'").run());
  const me = await s.call('/api/me');
  assert.equal(me.account.plan, 'agency'); assert.equal(me.limits.seats, 10);
  const before = mail.length;
  assert.equal((await req(s.cookie, '/api/team/invite', { method: 'POST', body: { email: 'Bob@Example.com' } })).status, 200);
  const [invite] = await waitFor(() => (mailTo('bob@example.com', 'team_invite').length ? mailTo('bob@example.com', 'team_invite') : null));
  assert.match(invite.body.subject, /Alice Baker invited you/);
  assert.equal(invite.body.headers, undefined, 'an account email has no unsubscribe header');
  assert.ok(!/unsubscribe/i.test(invite.body.text + invite.body.html));
  assert.match(invite.body.text, /LLCreativity LLC/);
  await req(s.cookie, '/api/team/invite', { method: 'POST', body: { email: 'bob@example.com' } });
  await new Promise(r => setTimeout(r, 400));
  assert.equal(mailTo('bob@example.com', 'team_invite').length, 1, 'inviting the same address again sends nothing more');
  assert.ok(mail.length >= before + 1);

  bob = await signIn(s.base, 'bob'); // joins the team by signing in with the invited address
  assert.ok(!/channels=/.test(bob.location), `a teammate is not told off about the team's channel (${bob.location})`);
  const aliceId = ctl(c => c.prepare("SELECT id FROM accounts WHERE email = 'alice@example.com'").get().id);
  assert.equal((await req(bob.cookie, '/api/team/switch', { method: 'POST', body: { accountId: aliceId } })).status, 200);
  assert.equal((await bob.call('/api/me')).role, 'member');
  const p = await bob.call('/api/bulk/preview', { method: 'POST', body: { channelId: CH, videoIds: [VIDEO], ops: [{ field: 'tags', action: 'add', value: 'by-bob' }] } });
  assert.equal((await bob.call(`/api/bulk/${p.batchId}/apply`, { method: 'POST', body: {} })).applied, 1);
  const { changes } = await s.call('/api/changes?limit=1');
  assert.equal(changes[0].actor, 'teammate:bob@example.com');
  assert.equal((await req(bob.cookie, '/api/account/export')).status, 403, 'only the owner downloads the account\'s data');
  assert.equal((await fetch(s.base + '/api/account/export')).status, 401);
});

test('download my data: an archive with the account\'s rows and no keys', async () => {
  const r = await req(s.cookie, '/api/account/export');
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.headers.get('content-type'), 'application/gzip');
  const name = /filename="(tubedesk-data-\d{4}-\d\d-\d\d\.tar\.gz)"/.exec(r.headers.get('content-disposition'))[1];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-export-'));
  fs.writeFileSync(path.join(dir, name), r.buf);
  execFileSync('tar', ['-xzf', name], { cwd: dir });
  const root = path.join(dir, name.replace('.tar.gz', ''));
  const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
  assert.match(fs.readFileSync(path.join(root, 'README.txt'), 'utf8'), /video and image files themselves are not included/);
  const account = read('account.json');
  assert.equal(account.email, 'alice@example.com'); assert.ok(account.createdAt);
  assert.deepEqual(read('team.json').map(m => m.email), ['bob@example.com']);
  assert.deepEqual(read('channels.json').map(c => [c.id, !!c.connectedAt]), [[CH, true]]);
  assert.ok(read('tables/videos.json').some(v => v.id === VIDEO && v.title));
  assert.ok(read('tables/bulk_batches.json').length >= 4);
  assert.ok(read('change-log.json').some(c => c.kind === 'bulk_edit' && c.actor === 'ai:Chat Example'));
  assert.ok(Array.isArray(read('files.json')));
  assert.equal(read('tables/channels.json')[0].oauth_json, '[removed]');
  let all = ''; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else all += fs.readFileSync(p, 'utf8'); } }; walk(root);
  const session = /td_session=([^;]+)/.exec(s.cookie)[1];
  for (const secret of ['RT_alice', 'AT_alice', 'enc:v1:', SECRET, session, 'tda_', 'tdr_', 're_live_test', 'g-alice', s.dataDir]) assert.ok(!all.includes(secret), `no "${secret.slice(0, 10)}…" in the export`);
  assert.ok(!fs.existsSync(path.join(root, 'tables', 'api_cache.json')));
  const acctDir = path.join(s.dataDir, 'accounts', account.id);
  await waitFor(() => !fs.readdirSync(acctDir).some(f => f.startsWith('export-')), 3000);
  assert.ok(!fs.readdirSync(acctDir).some(f => f.startsWith('export-')), 'the temporary copy is removed after the download');
  // a few downloads an hour, then a plain wait
  let last; for (let i = 0; i < 4; i++) last = await req(s.cookie, '/api/account/export');
  assert.equal(last.status, 429); assert.ok(last.headers.get('retry-after'));
});

test('once the first account disconnects the channel, another account can connect it; deleting an account keeps only event names and dates', async () => {
  assert.equal((await req(s.cookie, `/api/channels/${CH}/disconnect`, { method: 'POST', body: {} })).status, 200);
  assert.deepEqual((await s.call('/api/changes')).changes, [], 'the change log of a disconnected channel is deleted with its data');
  bob = await signIn(s.base, 'bob');
  assert.ok(!/channels=taken/.test(bob.location), bob.location);
  const me = await bob.call('/api/me');
  assert.deepEqual(me.channels.map(c => c.id), [CH]);
  const again = await signIn(s.base, 'alice');
  assert.match(again.location, /channels=taken/, 'and now the first account is the one refused');

  const bobId = me.account.id;
  assert.ok(ctl(c => c.prepare('SELECT COUNT(*) n FROM events WHERE account_id = ?').get(bobId).n) >= 2);
  const del = await req(bob.cookie, '/api/account', { method: 'DELETE', body: { confirm: 'delete my account' } });
  assert.equal(del.status, 200);
  assert.equal(ctl(c => c.prepare('SELECT COUNT(*) n FROM events WHERE account_id = ?').get(bobId).n), 0);
  const kept = ctl(c => c.prepare('SELECT name, account_id, props_json FROM events WHERE account_id IS NULL').all());
  assert.ok(kept.some(e => e.name === 'account_deleted') && kept.some(e => e.name === 'signed_up'));
  assert.ok(kept.every(e => e.account_id === null && e.props_json === null));
  assert.equal(ctl(c => c.prepare('SELECT COUNT(*) n FROM account_channels WHERE channel_id = ?').get(CH).n), 0, 'the channel is free again');
});
