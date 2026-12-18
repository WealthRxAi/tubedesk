// The iPhone app's server side, end to end: sign-in through the sign-in sheet with a one-time code (never a session
// in an address), "Add another channel" from the app, push tokens tied to a session, and a real APNs request to a
// local stand-in for Apple.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http2 from 'node:http2';
import { boot } from './hosted-harness.mjs';

const apple = { requests: [], answer: 200, reason: '' };
const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
let s, appleServer;
before(async () => {
  appleServer = http2.createServer();
  appleServer.on('stream', (stream, headers) => {
    let body = ''; stream.setEncoding('utf8');
    stream.on('data', d => { body += d; });
    stream.on('end', () => {
      apple.requests.push({ headers, body: JSON.parse(body) });
      stream.respond({ ':status': apple.answer, 'content-type': 'application/json' });
      stream.end(apple.answer === 200 ? '' : JSON.stringify({ reason: apple.reason }));
    });
  });
  await new Promise(r => appleServer.listen(0, '127.0.0.1', r));
  s = await boot(5240 + Math.floor(Math.random() * 40), {
    TUBEDESK_LAUNCH_PLAN: 'creator', TUBEDESK_ADMIN_EMAILS: 'alice@example.com', TUBEDESK_AUTH_PER_MINUTE: '200', // these tests sign in many times a minute from one address
    TUBEDESK_APNS_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n'), // as one line, the way a host's settings hold it
    TUBEDESK_APNS_KEY_ID: 'KEY1234567', TUBEDESK_APNS_TEAM_ID: 'TEAM123456', TUBEDESK_APNS_HOST: `http://127.0.0.1:${appleServer.address().port}`,
  });
});
after(() => { s?.stop(); appleServer?.close(); });

const pkce = () => { const verifier = crypto.randomBytes(32).toString('base64url'); return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }; };
function jar(initial = '') {
  let cookie = initial;
  return {
    get: () => cookie,
    take: r => { for (const c of r.headers.getSetCookie()) { const kv = c.split('; ')[0]; const n = kv.split('=')[0]; cookie = cookie.split('; ').filter(x => x && !x.startsWith(n + '=')).concat(c.includes('Max-Age=0') ? [] : [kv]).join('; '); } return r; },
    set: (name, value) => { cookie = cookie.split('; ').filter(x => x && !x.startsWith(name + '=')).concat([`${name}=${value}`]).join('; '); },
  };
}
const get = (j, p) => fetch(s.base + p, { redirect: 'manual', headers: { cookie: j.get() } }).then(j.take);
/** The sign-in sheet: a browser of its own, going through TubeDesk and the (mock) Google. */
async function sheet(name, { challenge, add, sheetJar = jar(), beforeGoogle } = {}) {
  let r = await get(sheetJar, `/auth/app/start?challenge=${challenge}${add ? `&add=${encodeURIComponent(add)}` : ''}`);
  assert.equal(r.status, 302, 'start answers with a redirect');
  assert.equal(r.headers.get('location'), '/auth/google?app=1');
  beforeGoogle?.(sheetJar);
  r = await get(sheetJar, '/auth/google?app=1');
  const state = new URL(r.headers.get('location')).searchParams.get('state');
  r = await get(sheetJar, `/oauth/callback?code=CODE_${name}&state=${state}`);
  return { location: r.headers.get('location'), cookies: r.headers.getSetCookie(), sheetJar };
}
const exchange = (code, verifier) => fetch(s.base + '/auth/app/exchange', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'tubedesk' }, body: JSON.stringify({ code, verifier }) });
const asApp = session => (p, { method = 'GET', body } = {}) => fetch(s.base + p, { method, headers: { cookie: `td_session=${session}`, origin: s.base, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

const addComplete = (cookie, body) => fetch(s.base + '/auth/app/add-complete', { method: 'POST', headers: { cookie, origin: s.base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ownChannels = async () => (await s.call('/api/me')).channels.map(c => c.id).sort();

test('"Add another channel": a ticket sent to someone else as a link connects nothing; only the app that started it can finish', async () => {
  const getTicket = async () => {
    const t = await fetch(s.base + '/auth/app/add-ticket', { method: 'POST', headers: { cookie: s.cookie, origin: s.base } }).then(r => r.json());
    assert.match(t.start, /^\/auth\/app\/start\?add=/);
    return new URLSearchParams(t.start.split('?')[1]).get('add');
  };
  const refused = await fetch(s.base + '/auth/app/add-ticket', { method: 'POST', headers: { cookie: s.cookie, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } });
  assert.equal(refused.status, 403, 'another site cannot get a ticket for a signed-in creator');
  assert.equal((await fetch(s.base + '/auth/app/add-ticket', { method: 'POST', headers: { origin: s.base } })).status, 401);
  const tamper = (await getTicket()).replace(/.$/, c => (c === 'A' ? 'B' : 'A'));
  assert.equal((await get(jar(), `/auth/app/start?challenge=${pkce().challenge}&add=${encodeURIComponent(tamper)}`)).status, 400, 'a changed ticket is refused');
  const before = await ownChannels();
  assert.deepEqual(before, ['UCowner00000000000000001']);

  // The attack: the ticket holder (alice) makes her own PKCE pair and sends the start link to carol, who opens it in
  // Safari and approves Google's screen. Carol's channel must not join alice's account.
  const attacker = pkce();
  const victim = await sheet('carol', { challenge: attacker.challenge, add: await getTicket() });
  assert.match(victim.location, /^tubedesk:\/\/signin\?code=[A-Za-z0-9_-]{43}&mode=add$/, 'the code goes only to the device that opened the link');
  assert.ok(!victim.cookies.some(c => c.startsWith('td_session=')), 'the sign-in sheet is not signed in');
  assert.deepEqual(await ownChannels(), before, 'nothing was connected in the sign-in sheet');
  // without that code the attacker's verifier is worth nothing
  assert.equal((await addComplete(s.cookie, { code: 'x'.repeat(43), verifier: attacker.verifier })).status, 400);
  // and a different signed-in account cannot finish someone else's add, even with the code and the verifier
  const b = pkce();
  const bobCode = new URL((await sheet('bob', { challenge: b.challenge })).location).searchParams.get('code');
  const { session: bobSession } = await exchange(bobCode, b.verifier).then(r => r.json());
  const victimCode = new URL(victim.location).searchParams.get('code');
  assert.equal((await addComplete(`td_session=${bobSession}`, { code: victimCode, verifier: attacker.verifier })).status, 403);
  assert.equal((await addComplete(s.cookie, { code: victimCode, verifier: attacker.verifier })).status, 400, 'used up by the refused attempt, and its Google access revoked');
  assert.deepEqual(await ownChannels(), before);

  // a wrong verifier: refused, the code is used up, nothing is connected
  const w = pkce();
  const wrong = new URL((await sheet('carol', { challenge: w.challenge, add: await getTicket() })).location).searchParams.get('code');
  assert.equal((await addComplete(s.cookie, { code: wrong, verifier: pkce().verifier })).status, 400);
  assert.equal((await addComplete(s.cookie, { code: wrong, verifier: w.verifier })).status, 400);
  assert.equal((await addComplete('', { code: wrong, verifier: w.verifier })).status, 401, 'the app\'s own session is required');
  assert.deepEqual(await ownChannels(), before);

  // the honest app: its own ticket, its own verifier, its own session
  const ok = pkce();
  const honest = await sheet('carol', { challenge: ok.challenge, add: await getTicket() });
  const code = new URL(honest.location).searchParams.get('code');
  const done = await addComplete(s.cookie, { code, verifier: ok.verifier });
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), { channels: 'added' });
  assert.deepEqual(await ownChannels(), ['UCboo0000000000000000004', 'UCowner00000000000000001']);
  assert.equal((await addComplete(s.cookie, { code, verifier: ok.verifier })).status, 400, 'a code works once');
});

test('the app signs in through the sign-in sheet and trades a one-time code for its own session', async () => {
  assert.equal((await get(jar(), '/auth/app/start?challenge=short')).status, 400, 'a malformed challenge is refused');
  const { verifier, challenge } = pkce();
  const { location, cookies } = await sheet('bob', { challenge });
  assert.match(location, /^tubedesk:\/\/signin\?code=[A-Za-z0-9_-]{43}&welcome=(new|back)/);
  assert.ok(!cookies.some(c => c.startsWith('td_session=')), 'no session cookie is left in the sign-in sheet');
  const code = new URL(location).searchParams.get('code');
  const r = await exchange(code, verifier);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const { session, maxAge } = await r.json();
  assert.match(session, /^[A-Za-z0-9_-]{43}$/); assert.equal(maxAge, 30 * 86400);
  const me = await asApp(session)('/api/me').then(x => x.json());
  assert.equal(me.user.email, 'bob@example.com');
  assert.equal((await exchange(code, verifier)).status, 400, 'a code works once');
});

test('a wrong verifier, a changed app cookie, a cancelled sign-in or an abandoned app sign-in never signs the app in', async () => {
  // wrong verifier: refused, and the code is used up, so a stolen code cannot be retried
  const a = pkce();
  const code = new URL((await sheet('bob', { challenge: a.challenge })).location).searchParams.get('code');
  assert.equal((await exchange(code, pkce().verifier)).status, 400);
  assert.equal((await exchange(code, a.verifier)).status, 400, 'the code was used up by the wrong attempt');
  assert.equal((await exchange('x'.repeat(43), 'y'.repeat(43))).status, 400);
  assert.equal((await exchange(code, 'short')).status, 400);

  // a changed app cookie: treated as an ordinary web sign-in, so nothing goes to the app
  const tampered = await sheet('bob', { challenge: pkce().challenge, beforeGoogle: j => j.set('td_app', 'eyJjIjoiQUFBIn0.forged') });
  assert.match(tampered.location, /^\/\?welcome=/);

  // cancelled on Google's page: back to the app with the reason
  const j = jar();
  await get(j, `/auth/app/start?challenge=${pkce().challenge}`);
  const g = await get(j, '/auth/google?app=1');
  const state = new URL(g.headers.get('location')).searchParams.get('state');
  const cancelled = await get(j, `/oauth/callback?error=access_denied&state=${state}`);
  assert.equal(cancelled.headers.get('location'), 'tubedesk://signin?signin=cancelled');

  // an app sign-in left unfinished in Safari does not capture the next web sign-in there
  const k = jar();
  await get(k, `/auth/app/start?challenge=${pkce().challenge}`);
  const web = await get(k, '/auth/google');
  const st = new URL(web.headers.get('location')).searchParams.get('state');
  const done = await get(k, `/oauth/callback?code=CODE_bob&state=${st}`);
  assert.match(done.headers.get('location'), /^\/\?welcome=/);
  assert.ok(done.headers.getSetCookie().some(c => c.startsWith('td_session=')));
});

test('the app\'s push token is tied to its session; a test notice reaches Apple signed with the key; sign-out stops notices', async () => {
  const { verifier, challenge } = pkce();
  const code = new URL((await sheet('alice', { challenge })).location).searchParams.get('code');
  const { session } = await exchange(code, verifier).then(r => r.json());
  const app = asApp(session);
  const token = crypto.randomBytes(32).toString('hex');

  assert.equal((await fetch(s.base + '/api/app/push/devices', { method: 'POST', headers: { origin: s.base, 'content-type': 'application/json' }, body: JSON.stringify({ token }) })).status, 401);
  assert.equal((await app('/api/app/push/devices', { method: 'POST', body: { token: 'not-a-token' } })).status, 400);
  const reg = await app('/api/app/push/devices', { method: 'POST', body: { token, environment: 'sandbox' } }).then(r => r.json());
  assert.deepEqual(reg, { registered: true, sending: true });

  const sent = await s.call('/api/admin/push-test', { method: 'POST', body: {} });
  assert.deepEqual(sent, { sent: 1, failed: 0 });
  const req = apple.requests.at(-1);
  assert.equal(req.headers[':path'], `/3/device/${token}`);
  assert.equal(req.headers['apns-topic'], 'com.llcreativity.tubedesk');
  assert.equal(req.headers['apns-push-type'], 'alert');
  assert.equal(req.body.aps.alert.title, 'TubeDesk notifications work');
  assert.equal(req.body.url, '/');
  // the provider token: ES256, signed by the key, naming the key and the team
  const [head, claims, sig] = req.headers.authorization.replace(/^bearer /, '').split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'ES256', kid: 'KEY1234567' });
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, 'TEAM123456');
  assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: keys.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'signature checks out');

  // Apple says the token is dead: it is forgotten
  Object.assign(apple, { answer: 410, reason: 'Unregistered' });
  assert.deepEqual(await s.call('/api/admin/push-test', { method: 'POST', body: {} }), { sent: 0, failed: 1 });
  Object.assign(apple, { answer: 200, reason: '' });
  assert.match((await s.call('/api/admin/push-test', { method: 'POST', body: {} })).error, /No signed-in iPhone/);

  // registered again, then signed out in the app: no more notices to that phone
  await app('/api/app/push/devices', { method: 'POST', body: { token } });
  assert.equal((await s.call('/api/admin/push-test', { method: 'POST', body: {} })).sent, 1);
  assert.equal((await app('/auth/signout', { method: 'POST', body: {} })).status, 200);
  assert.match((await s.call('/api/admin/push-test', { method: 'POST', body: {} })).error, /No signed-in iPhone/);
  // and the person can remove the phone themselves
  assert.equal((await asApp('nope')('/api/app/push/devices', { method: 'DELETE', body: { token } })).status, 401);
});

test('only the owner of the service can send a test notice', async () => {
  const { verifier, challenge } = pkce();
  const code = new URL((await sheet('bob', { challenge })).location).searchParams.get('code');
  const { session } = await exchange(code, verifier).then(r => r.json());
  assert.equal((await asApp(session)('/api/admin/push-test', { method: 'POST', body: {} })).status, 404);
});
