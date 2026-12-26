// Plans, limits, Stripe billing and team seats, end to end: real hosted server, mock Google, mock Stripe.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-billing-'));
const YT = 'https://www.googleapis.com/auth/youtube.force-ssl', YTA = 'https://www.googleapis.com/auth/yt-analytics.readonly';
const WH_SECRET = 'whsec_test_secret';
const PRICES = { creatorMonth: 'price_creator_m', creatorYear: 'price_creator_y', agencyMonth: 'price_agency_m', managedMonth: 'price_managed_m' };
// Google identities; `channel` is what "my channel" returns for that sign-in.
const USERS = {
  alice: { sub: 'g-alice', email: 'alice@example.com', name: 'Alice Baker', channel: 'UCowner00000000000000001' },
  alice2: { sub: 'g-alice-brand', email: 'alice.brand@example.com', name: 'Alice Brand', channel: 'UCboo0000000000000000004' },
  alice3: { sub: 'g-alice-third', email: 'alice.third@example.com', name: 'Alice Third', channel: 'UCcomp000000000000000002' },
  bob: { sub: 'g-bob', email: 'bob@example.com', name: 'Bob Stone', channel: 'UCcomp000000000000000003' },
  carol: { sub: 'g-carol', email: 'Carol@Example.com', name: 'Carol Ng', channel: null },
};
const stripeCalls = [];
let yt, google, stripeSrv, child, base;

function startGoogle(ytPort) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const who = (req.headers.authorization || '').replace('Bearer AT_', '');
    const forward = () => { const p = http.request({ host: '127.0.0.1', port: ytPort, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }); req.pipe(p); };
    if (u.pathname === '/youtube/v3/channels' && u.searchParams.get('mine')) {
      const usr = USERS[who]; if (!usr?.channel) return json({ items: [] });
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
      if (u.pathname === '/userinfo') return USERS[who] ? json({ sub: USERS[who].sub, email: USERS[who].email, email_verified: true, name: USERS[who].name }) : json({ error: 'invalid_token' }, 401);
      json({});
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}
function startStripe() {
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', d => body += d);
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      stripeCalls.push({ path: req.url, auth: req.headers.authorization, idem: req.headers['idempotency-key'], form });
      const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.headers.authorization !== 'Bearer sk_test_key') return json({ error: { message: 'bad key' } }, 401);
      if (req.url === '/v1/checkout/sessions') return json({ id: 'cs_1', url: 'https://checkout.stripe.test/pay/cs_1' });
      if (req.url === '/v1/billing_portal/sessions') return json({ id: 'bps_1', url: 'https://billing.stripe.test/p/session' });
      json({ error: { message: 'unknown' } }, 404);
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

function jar() {
  const store = {};
  const take = res => { for (const c of res.headers.getSetCookie?.() || []) { const [kv, ...attrs] = c.split('; '); const i = kv.indexOf('='); const name = kv.slice(0, i), val = kv.slice(i + 1); if (attrs.includes('Max-Age=0') || !val) delete store[name]; else store[name] = val; } };
  const call = async (p, { method = 'GET', body } = {}) => {
    const h = { cookie: Object.entries(store).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (method !== 'GET') h.origin = base;
    const res = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    take(res);
    const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, location: res.headers.get('location') };
  };
  return { store, call };
}
/** Sign in (or, with add: true on a signed-in jar, add a channel) as a Google identity. */
async function google_(name, j = jar(), { add = false } = {}) {
  const start = await j.call('/auth/google' + (add ? '?add=1' : ''));
  const state = new URL(start.location).searchParams.get('state');
  const back = await j.call(`/oauth/callback?code=CODE_${name}&state=${state}`);
  return { j, back };
}
let evtN = 0;
/** Deliver a Stripe event to the webhook, signed the way Stripe signs. */
async function stripeEvent(type, object, { created = Math.floor(Date.now() / 1000), secret = WH_SECRET, t = Math.floor(Date.now() / 1000), id = `evt_${++evtN}`, tamper = false } = {}) {
  const payload = JSON.stringify({ id, type, created, data: { object } });
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
  const res = await fetch(base + '/stripe/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: tamper ? payload.replace('"data"', '"data" ') : payload });
  return { status: res.status, json: await res.json().catch(() => ({})), id };
}
const sub = (accountId, price, { status = 'active', customer = 'cus_alice', id = 'sub_1', quantity = 1, cancel = false } = {}) =>
  ({ id, customer, status, cancel_at_period_end: cancel, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400, metadata: { account_id: accountId }, items: { data: [{ price: { id: price }, quantity }] } });
const controlDb = () => new Database(path.join(dataDir, 'control.sqlite'));
const me = async j => (await j.call('/api/me')).json;

before(async () => {
  const m = await startMock(0); yt = m.server;
  google = await startGoogle(m.port);
  stripeSrv = await startStripe();
  const g = `http://127.0.0.1:${google.address().port}`;
  const port = 6000 + Math.floor(Math.random() * 300);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/cloud/main.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TUBEDESK_CLOUD: '1', TUBEDESK_CONNECTOR_YOUTUBE: '1', PORT: String(port), TUBEDESK_BIND: '127.0.0.1', TUBEDESK_DATA_DIR: dataDir, TUBEDESK_NO_SCHEDULER: '1',
      TUBEDESK_SECRET_KEY: crypto.randomBytes(32).toString('hex'), TUBEDESK_PUBLIC_URL: base, TUBEDESK_GOOGLE_CLIENT_ID: 'client-id', TUBEDESK_GOOGLE_CLIENT_SECRET: 'client-secret', TUBEDESK_YT_API_KEY: 'platform-key',
      TUBEDESK_STRIPE_SECRET_KEY: 'sk_test_key', TUBEDESK_STRIPE_WEBHOOK_SECRET: WH_SECRET, STRIPE_API_BASE: `http://127.0.0.1:${stripeSrv.address().port}`,
      TUBEDESK_STRIPE_PRICE_CREATOR_MONTH: PRICES.creatorMonth, TUBEDESK_STRIPE_PRICE_CREATOR_YEAR: PRICES.creatorYear, TUBEDESK_STRIPE_PRICE_AGENCY_MONTH: PRICES.agencyMonth, TUBEDESK_STRIPE_PRICE_MANAGED_MONTH: PRICES.managedMonth,
      GOOGLE_TOKEN_URL: `${g}/token`, GOOGLE_AUTH_URL: `${g}/auth`, GOOGLE_USERINFO_URL: `${g}/userinfo`, GOOGLE_REVOKE_URL: `${g}/revoke`,
      YT_API_BASE: `${g}/youtube/v3`, YT_ANALYTICS_BASE: `${g}/v2/reports`, YT_SUGGEST_URL: `${g}/complete/search`, TUBEDESK_RETRY_BASE_MS: '5' },
  });
  let err = ''; child.stderr.on('data', d => err += d);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/healthz')).ok) return; } catch { /* starting */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('hosted server did not start: ' + err);
});
after(() => { child?.kill(); google?.close(); stripeSrv?.close(); yt?.close(); });

let alice, bob, aliceId, bobId, batchId;

test('a new account is on the Free plan with its limits', async () => {
  alice = (await google_('alice')).j; bob = (await google_('bob')).j;
  const a = await me(alice); aliceId = a.account.id; bobId = (await me(bob)).account.id;
  assert.equal(a.account.plan, 'free');
  assert.deepEqual(a.limits, { channels: 1, seats: 1, competitors: 3, uploadMb: 0, shortsPerMonth: 0 });
  const b = (await alice.call('/api/billing')).json;
  assert.equal(b.plan, 'free');
  assert.equal(b.limits.dailyYouTubeUnits, 300);
  assert.deepEqual(b.usage, { channels: 1, competitors: 0, seats: 1 });
  assert.deepEqual(b.available.map(o => `${o.plan}:${o.interval}`).sort(), ['agency:month', 'creator:month', 'creator:year', 'managed:month']);
  assert.equal(b.canManage, false);
});

test('Free: research and previews work; acting on the channel asks for an upgrade', async () => {
  let vids; for (let i = 0; i < 40; i++) { vids = (await alice.call(`/api/channels/${USERS.alice.channel}/videos?limit=2`)).json.videos; if (vids?.length) break; await new Promise(r => setTimeout(r, 250)); }
  assert.ok(vids.length);
  assert.equal((await alice.call('/api/keywords/explore?q=sourdough')).status, 200);
  const preview = await alice.call('/api/bulk/preview', { method: 'POST', body: { channelId: USERS.alice.channel, videoIds: [vids[0].id], ops: [{ field: 'title', action: 'set', value: 'A better title for the video' }] } });
  assert.equal(preview.status, 200, JSON.stringify(preview.json));
  batchId = preview.json.id ?? preview.json.batchId ?? preview.json.batch?.id;
  for (const [p, body] of [[`/api/bulk/${batchId}/apply`, {}], ['/api/comments/reply', { channelId: USERS.alice.channel, parentId: 'x', text: 'hi' }], ['/api/ranks', { channelId: USERS.alice.channel, keyword: 'sourdough' }]]) {
    const r = await alice.call(p, { method: 'POST', body });
    assert.equal(r.status, 402, `${p} → ${r.status}`);
    assert.match(r.json.error, /needs the Creator plan\. Upgrade at http/);
    assert.equal(r.json.needs, 'creator');
    assert.ok(r.json.upgrade.startsWith(base));
  }
  assert.equal(calls.filter(c => c.method === 'PUT' && c.path.endsWith('/videos')).length, 0, 'nothing reached YouTube');
});

test('Free: one channel; a second sign-in channel is not connected', async () => {
  const r = await google_('alice2', alice, { add: true });
  assert.match(r.back.location, /channels=limit/);
  assert.deepEqual((await me(alice)).channels.map(c => c.id), [USERS.alice.channel]);
  assert.equal((await me(alice)).account.id, aliceId, 'still the same account and session');
});

test('Free: competitors are limited to three', async () => {
  // the mock knows three other channels; the fourth distinct add must be refused before reaching YouTube
  for (const id of ['UCcomp000000000000000002', 'UCcomp000000000000000003', 'UCboo0000000000000000004']) {
    assert.equal((await alice.call(`/api/competitors/${USERS.alice.channel}`, { method: 'POST', body: { input: id } })).status, 200, id);
  }
  const fourth = await alice.call(`/api/competitors/${USERS.alice.channel}`, { method: 'POST', body: { input: 'UCanother000000000000005' } });
  assert.equal(fourth.status, 402);
  assert.match(fourth.json.error, /Free plan tracks up to 3 competitors.*Creator plan tracks up to 15/);
  assert.equal((await alice.call('/api/channels', { method: 'POST', body: { input: 'UCanother000000000000005' } })).status, 402);
});

test('checkout creates a Stripe session for this account, and only the owner\'s browser can start it', async () => {
  const r = await alice.call('/api/billing/checkout', { method: 'POST', body: { plan: 'creator', interval: 'year' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.url, 'https://checkout.stripe.test/pay/cs_1');
  const sent = stripeCalls.at(-1);
  assert.equal(sent.path, '/v1/checkout/sessions');
  assert.equal(sent.form.mode, 'subscription');
  assert.equal(sent.form['line_items[0][price]'], PRICES.creatorYear);
  assert.equal(sent.form['line_items[0][quantity]'], '1');
  assert.equal(sent.form.client_reference_id, aliceId);
  assert.equal(sent.form['subscription_data[metadata][account_id]'], aliceId);
  assert.equal(sent.form.customer_email, 'alice@example.com');
  assert.ok(sent.form.success_url.startsWith(base) && sent.idem);
  for (const body of [{ plan: 'free' }, { plan: 'gold' }, { plan: 'agency', interval: 'year' }, {}]) assert.equal((await alice.call('/api/billing/checkout', { method: 'POST', body })).status, 400, JSON.stringify(body));
  assert.equal((await jar().call('/api/billing/checkout', { method: 'POST', body: { plan: 'creator' } })).status, 401);
  assert.equal((await alice.call('/api/billing/portal', { method: 'POST', body: {} })).status, 400, 'nothing to manage yet');
  const managed = await alice.call('/api/billing/checkout', { method: 'POST', body: { plan: 'managed', quantity: 3 } });
  assert.equal(managed.status, 200);
  assert.equal(stripeCalls.at(-1).form['line_items[0][quantity]'], '3');
});

test('the plan changes only on a correctly signed Stripe event', async () => {
  const object = sub(aliceId, PRICES.creatorMonth);
  assert.equal((await stripeEvent('customer.subscription.created', object, { secret: 'whsec_wrong' })).status, 400);
  assert.equal((await stripeEvent('customer.subscription.created', object, { t: Math.floor(Date.now() / 1000) - 3600 })).status, 400, 'an old signature is refused');
  assert.equal((await stripeEvent('customer.subscription.created', object, { tamper: true })).status, 400, 'a changed body is refused');
  assert.equal((await fetch(base + '/stripe/webhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 400);
  assert.equal((await me(alice)).account.plan, 'free');
  // the browser cannot set its own plan
  assert.equal((await alice.call('/api/config', { method: 'PUT', body: { plan: 'agency' } })).status >= 400, true);
  assert.equal((await me(alice)).account.plan, 'free');

  await stripeEvent('checkout.session.completed', { id: 'cs_1', client_reference_id: aliceId, customer: 'cus_alice', metadata: { account_id: aliceId } });
  const ok = await stripeEvent('customer.subscription.created', object);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.result, 'plan creator active');
  const a = await me(alice);
  assert.equal(a.account.plan, 'creator');
  assert.deepEqual(a.limits, { channels: 5, seats: 1, competitors: 15, uploadMb: 2048, shortsPerMonth: 20 });
  const b = (await alice.call('/api/billing')).json;
  assert.equal(b.status, 'active'); assert.equal(b.interval, 'month'); assert.ok(b.renewsAt); assert.equal(b.canManage, true);
  assert.equal(b.limits.dailyYouTubeUnits, 1500);
  assert.equal((await me(bob)).account.plan, 'free', 'another account is unaffected');
});

test('an event delivered twice is applied once, and a late older event cannot undo a newer one', async () => {
  const now = Math.floor(Date.now() / 1000);
  const first = await stripeEvent('customer.subscription.updated', sub(aliceId, PRICES.creatorMonth), { id: 'evt_dup', created: now });
  assert.equal(first.json.result, 'plan creator active');
  const again = await stripeEvent('customer.subscription.updated', sub(aliceId, PRICES.agencyMonth), { id: 'evt_dup', created: now + 1 });
  assert.equal(again.json.duplicate, true);
  assert.equal((await me(alice)).account.plan, 'creator');
  const stale = await stripeEvent('customer.subscription.deleted', sub(aliceId, PRICES.creatorMonth), { created: now - 600 });
  assert.equal(stale.json.result, 'stale event ignored');
  assert.equal((await me(alice)).account.plan, 'creator');
  const unknown = await stripeEvent('customer.subscription.updated', sub(aliceId, 'price_someone_elses'), { created: now + 2 });
  assert.equal(unknown.json.result, 'unknown price: no plan granted');
  const incomplete = await stripeEvent('customer.subscription.created', sub(bobId, PRICES.agencyMonth, { status: 'incomplete', customer: 'cus_bob', id: 'sub_bob' }));
  assert.equal(incomplete.json.result, 'payment not completed: no plan granted');
  assert.equal((await me(bob)).account.plan, 'free');
});

test('Creator: edits apply, more channels connect, and the portal opens', async () => {
  const applied = await alice.call(`/api/bulk/${batchId}/apply`, { method: 'POST', body: {} });
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  assert.equal(calls.filter(c => c.method === 'PUT' && c.path.endsWith('/videos')).at(-1).body.snippet.title, 'A better title for the video');
  const added = await google_('alice2', alice, { add: true });
  assert.match(added.back.location, /channels=added/);
  const a = await me(alice);
  assert.deepEqual(a.channels.map(c => c.id).sort(), [USERS.alice.channel, USERS.alice2.channel].sort());
  assert.equal(a.account.id, aliceId);
  assert.equal(a.user.email, 'alice@example.com', 'adding a channel does not switch who is signed in');
  const c = controlDb(); assert.equal(c.prepare("SELECT COUNT(*) n FROM accounts WHERE google_sub = 'g-alice-brand'").get().n, 0, 'no stray account for the second Google sign-in'); c.close();
  const portal = await alice.call('/api/billing/portal', { method: 'POST', body: {} });
  assert.equal(portal.json.url, 'https://billing.stripe.test/p/session');
  assert.equal(stripeCalls.at(-1).form.customer, 'cus_alice');
  assert.equal((await alice.call('/api/billing/checkout', { method: 'POST', body: { plan: 'agency' } })).status, 409, 'a second subscription is not started on top of the first');
  // an "add channel" link cannot be used to attach a channel to someone else's account
  const state = new URL((await bob.call('/auth/google')).location).searchParams.get('state');
  bob.store.td_add = alice.store.td_add || `${aliceId}.forged`;
  await bob.call(`/oauth/callback?code=CODE_alice3&state=${state}`);
  assert.ok(!(await me(alice)).channels.some(ch => ch.id === USERS.alice3.channel));
});

test('a failed payment starts a grace period; the plan keeps working, then stops if unpaid', async () => {
  const now = Math.floor(Date.now() / 1000);
  const failed = await stripeEvent('invoice.payment_failed', { id: 'in_1', customer: 'cus_alice' }, { created: now + 10 });
  assert.equal(failed.json.result, 'payment failed: grace period');
  let b = (await alice.call('/api/billing')).json;
  assert.equal(b.status, 'past_due'); assert.equal(b.plan, 'creator'); assert.ok(b.graceUntil);
  const days = (Date.parse(b.graceUntil) - Date.now()) / 86400000;
  assert.ok(days > 6.9 && days < 7.1);
  assert.equal((await alice.call('/api/ranks', { method: 'POST', body: { channelId: USERS.alice.channel, keyword: 'medicaid' } })).status, 200, 'still works during grace');
  // the grace period runs out
  const c = controlDb(); c.prepare('UPDATE accounts SET grace_until = ? WHERE id = ?').run(Date.now() - 1000, aliceId); c.close();
  b = (await alice.call('/api/billing')).json;
  assert.equal(b.plan, 'free'); assert.equal(b.paidPlan, 'creator');
  assert.equal((await alice.call('/api/ranks', { method: 'POST', body: { channelId: USERS.alice.channel, keyword: 'another' } })).status, 402);
  const paid = await stripeEvent('invoice.paid', { id: 'in_1', customer: 'cus_alice' }, { created: now + 20 });
  assert.equal(paid.json.result, 'payment recovered');
  assert.equal((await alice.call('/api/billing')).json.plan, 'creator');
});

test('cancelling returns the account to Free without deleting anything; undo still works', async () => {
  const now = Math.floor(Date.now() / 1000);
  const ending = await stripeEvent('customer.subscription.updated', sub(aliceId, PRICES.creatorMonth, { cancel: true }), { created: now + 30 });
  assert.equal(ending.json.result, 'plan creator active');
  assert.equal((await alice.call('/api/billing')).json.endsAtPeriodEnd, true);
  const gone = await stripeEvent('customer.subscription.deleted', sub(aliceId, PRICES.creatorMonth), { created: now + 40 });
  assert.equal(gone.json.result, 'plan ended');
  const a = await me(alice);
  assert.equal(a.account.plan, 'free');
  assert.equal(a.channels.length, 2, 'both channels and their data are still there');
  assert.equal((await alice.call(`/api/channels/${USERS.alice2.channel}/videos?limit=1`)).status, 200, 'extra channels stay readable');
  assert.equal((await alice.call('/api/ranks', { method: 'POST', body: { channelId: USERS.alice.channel, keyword: 'x' } })).status, 402);
  const third = await google_('alice3', alice, { add: true });
  assert.match(third.back.location, /channels=limit/);
  const undo = await alice.call(`/api/bulk/${batchId}/undo`, { method: 'POST', body: {} });
  assert.equal(undo.status, 200, 'a customer who downgrades can still put their edits back');
});

test('Agency: seats are invited by email, join by signing in, and work inside the team account', async () => {
  assert.equal((await alice.call('/api/team/invite', { method: 'POST', body: { email: 'carol@example.com' } })).status, 402, 'Free has no seats');
  await stripeEvent('customer.subscription.created', sub(aliceId, PRICES.agencyMonth, { id: 'sub_2' }), { created: Math.floor(Date.now() / 1000) + 60 });
  assert.deepEqual((await me(alice)).limits, { channels: 25, seats: 10, competitors: 100, uploadMb: 4096, shortsPerMonth: 100 });
  assert.equal((await alice.call('/api/team/invite', { method: 'POST', body: { email: 'not-an-email' } })).status, 400);
  assert.equal((await alice.call('/api/team/invite', { method: 'POST', body: { email: 'alice@example.com' } })).status, 400);
  const inv = await alice.call('/api/team/invite', { method: 'POST', body: { email: ' Carol@Example.com ' } });
  assert.equal(inv.status, 200);
  assert.deepEqual(inv.json.members.map(m => [m.email, m.joined]), [['carol@example.com', false]]);
  assert.equal((await bob.call('/api/team/invite', { method: 'POST', body: { email: 'x@example.com' } })).status, 402);

  const carol = (await google_('carol')).j;
  let c = await me(carol);
  assert.equal(c.role, 'owner'); assert.notEqual(c.account.id, aliceId, 'she starts in her own account');
  assert.deepEqual(c.workspaces.map(w => [w.id === aliceId, w.role]), [[false, 'owner'], [true, 'member']]);
  assert.equal((await carol.call('/api/team/switch', { method: 'POST', body: { accountId: bobId } })).status, 403, 'not a member there');
  assert.equal((await carol.call('/api/team/switch', { method: 'POST', body: { accountId: aliceId } })).status, 200);
  c = await me(carol);
  assert.equal(c.account.id, aliceId); assert.equal(c.role, 'member'); assert.equal(c.user.email, 'Carol@Example.com');
  assert.equal(c.channels.length, 2, 'she sees the team\'s channels');
  assert.equal((await carol.call(`/api/channels/${USERS.alice.channel}/videos?limit=1`)).status, 200);
  // a member cannot do the owner's things
  for (const [method, p, body] of [['DELETE', '/api/account', { confirm: 'delete my account' }], ['POST', '/api/billing/checkout', { plan: 'creator' }], ['POST', '/api/billing/portal', {}],
    ['POST', '/api/team/invite', { email: 'z@example.com' }], ['DELETE', '/api/team/members/carol%40example.com', undefined], ['POST', `/api/channels/${USERS.alice.channel}/disconnect`, {}]]) {
    assert.equal((await carol.call(p, { method, body })).status, 403, `${method} ${p}`);
  }
  assert.equal((await me(alice)).channels.length, 2);

  // removed: she drops back to her own account on the very next request
  assert.equal((await alice.call('/api/team/members/carol%40example.com', { method: 'DELETE' })).status, 200);
  c = await me(carol);
  assert.notEqual(c.account.id, aliceId); assert.equal(c.role, 'owner');
  assert.equal(c.workspaces.length, 1);
  assert.equal((await carol.call('/api/team/switch', { method: 'POST', body: { accountId: aliceId } })).status, 403);
  assert.equal((await carol.call(`/api/channels/${USERS.alice.channel}`)).status, 404);
});
