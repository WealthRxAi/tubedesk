// The iPhone app's server rules in one process: one-time sign-in codes (expiry, single use, PKCE), the app cookie and
// add tickets, which phones count as signed in, and which notifications are due.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-native-unit-'));
process.env.TUBEDESK_CLOUD = '1';
process.env.TUBEDESK_SECRET_KEY = crypto.randomBytes(32).toString('hex');

const control = await import('../src/cloud/control.js');
const native = await import('../src/cloud/native.js');
const { noticesFor } = await import('../src/cloud/push-notices.js');

const pkce = () => { const verifier = crypto.randomBytes(32).toString('base64url'); return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }; };
const { account } = control.findOrCreateAccount({ sub: 'g-unit', email: 'unit@example.com', name: 'Unit' });

test('a sign-in code works once, only with its verifier, and only for two minutes', () => {
  const t0 = Date.now();
  const a = pkce();
  const code = native.issueCode(account.id, a.challenge, { now: t0 });
  assert.equal(native.redeemCode(code, a.verifier, { now: t0 + 1000 }), account.id);
  assert.equal(native.redeemCode(code, a.verifier, { now: t0 + 2000 }), null, 'second use');

  const b = pkce();
  const late = native.issueCode(account.id, b.challenge, { now: t0 });
  assert.equal(native.redeemCode(late, b.verifier, { now: t0 + 121_000 }), null, 'expired');

  const c = pkce();
  const wrong = native.issueCode(account.id, c.challenge, { now: t0 });
  assert.equal(native.redeemCode(wrong, pkce().verifier, { now: t0 }), null, 'another verifier');
  assert.equal(native.redeemCode(wrong, c.verifier, { now: t0 }), null, 'used up by the wrong attempt');
  for (const v of [undefined, '', 'short', 'x'.repeat(200), 'bad chars!'.repeat(5)]) assert.equal(native.redeemCode(code, v), null);
  assert.equal(native.redeemCode({ code }, a.verifier), null);

  // only the hash of a code is stored
  const d = pkce();
  const kept = native.issueCode(account.id, d.challenge);
  const rows = control.control.prepare('SELECT code_hash FROM app_signin_codes').all().map(r => r.code_hash);
  assert.ok(!rows.includes(kept) && rows.includes(crypto.createHash('sha256').update(kept).digest('hex')));
});

test('the app cookie and add tickets are signed, and a ticket lasts ten minutes for someone who can still use the account', () => {
  const { challenge } = pkce();
  const v = native.appCookieValue({ challenge });
  assert.deepEqual(native.readAppCookie(v), { challenge, add: null, user: null });
  assert.equal(native.readAppCookie(v.replace(/^./, c => (c === 'e' ? 'f' : 'e'))), null);
  assert.equal(native.readAppCookie(native.appCookieValue({ challenge: 'too-short' })), null);
  assert.equal(native.readAppCookie(''), null);

  const t0 = Date.now();
  const ticket = native.addTicket(account.id, account.id, { now: t0 });
  assert.equal(native.readAddTicket(ticket, { now: t0 + 60_000 }).account.id, account.id);
  assert.equal(native.readAddTicket(ticket, { now: t0 + 601_000 }), null, 'expired');
  assert.equal(native.readAddTicket(ticket.replace(/\.[^.]+$/, '.forged'), { now: t0 }), null);
  const { account: stranger } = control.findOrCreateAccount({ sub: 'g-stranger', email: 's@example.com' });
  assert.equal(native.readAddTicket(native.addTicket(account.id, stranger.id)), null, 'not a member of that account');
});

test('a phone gets notices only while the session that registered it is signed in to that account', () => {
  const s1 = control.createSession(account.id, 'TubeDesk/1');
  const token = 'ab'.repeat(32);
  assert.equal(native.registerDevice({ token: 'zz', accountId: account.id, userId: account.id, sessionToken: s1.token }), false);
  assert.equal(native.registerDevice({ token: token.toUpperCase(), accountId: account.id, userId: account.id, sessionToken: s1.token, environment: 'sandbox' }), true);
  assert.deepEqual(native.activeDevices(account.id), [{ token, environment: 'sandbox', user_id: account.id }]);
  assert.deepEqual(native.accountsWithDevices(), [account.id]);
  control.destroySession(s1.token);
  assert.deepEqual(native.activeDevices(account.id), [], 'signed out: no notices');
  assert.equal(native.pruneDevices(), 1, 'and the token is not kept');

  const s2 = control.createSession(account.id);
  native.registerDevice({ token, accountId: account.id, userId: account.id, sessionToken: s2.token });
  assert.equal(native.removeDevice(token, 'someone-else'), false);
  assert.equal(native.removeDevice(token, account.id), true);
  native.registerDevice({ token, accountId: account.id, userId: account.id, sessionToken: s2.token });
  native.forgetSessionDevices(s2.token);
  assert.deepEqual(native.activeDevices(account.id), []);
});

test('notices: the weekly summary every 7 days from the first week, and each fix that worked once, within 30 days', async () => {
  const DAY = 86400000, now = Date.parse('2026-12-18T15:35:00Z');
  const sent = new Map();
  const sentAt = (kind, key) => sent.get(`${kind}|${key}`) || null;
  const results = { UC1: [
    { day: '2026-12-01', state: 'worked', text: 'It worked. The changed videos rose 40%, from 100 views to 140 in the 7 days after.' },
    { day: '2026-12-05', state: 'no-change', text: 'No clear difference.' },
    { day: '2026-12-10', state: 'waiting', text: 'Too early to say.' },
    { day: '2026-10-01', state: 'worked', text: 'It worked. Long ago.' },
  ] };
  const base = { channels: [{ id: 'UC1', title: 'The Parent Plan', analytics: true }], now, sentAt, fixResults: async id => results[id] };

  assert.deepEqual(await noticesFor({ ...base, channels: [] , account: { created_at: '2026-01-01T00:00:00Z' } }), [], 'no channel, nothing to say');
  const young = await noticesFor({ ...base, account: { created_at: new Date(now - 3 * DAY).toISOString() } });
  assert.deepEqual(young.map(n => n.kind), ['fix_worked'], 'a new account gets no weekly summary in its first week');

  const due = await noticesFor({ ...base, account: { created_at: '2026-11-01T00:00:00Z' } });
  assert.deepEqual(due.map(n => [n.kind, n.key, n.url]), [['weekly', 'last', '/#/week'], ['fix_worked', 'UC1:2026-12-01', '/#/changes']]);
  assert.equal(due[1].title, 'Your fix worked on The Parent Plan');
  assert.equal(due[1].body, 'The changed videos rose 40%, from 100 views to 140 in the 7 days after.');

  sent.set('weekly|last', now - 2 * DAY); sent.set('fix_worked|UC1:2026-12-01', now - DAY);
  assert.deepEqual(await noticesFor({ ...base, account: { created_at: '2026-11-01T00:00:00Z' } }), [], 'each one once; the weekly one waits 7 days');
  sent.set('weekly|last', now - 7 * DAY + 1800_000);
  assert.deepEqual((await noticesFor({ ...base, account: { created_at: '2026-11-01T00:00:00Z' } })).map(n => n.kind), ['weekly'], 'an hour of slack for the daily run');

  const failing = await noticesFor({ ...base, account: { created_at: '2026-11-01T00:00:00Z' }, fixResults: async () => { throw new Error('YouTube down'); } });
  assert.deepEqual(failing.map(n => n.kind), ['weekly'], 'YouTube not answering skips the fix check, not the weekly notice');
  const noAnalytics = await noticesFor({ ...base, channels: [{ id: 'UC1', title: 'x', analytics: false }], account: { created_at: '2026-11-01T00:00:00Z' } });
  assert.ok(!noAnalytics.some(n => n.kind === 'fix_worked'));
});

test('the daily run sends each due notice to accounts with a signed-in phone and remembers it', async () => {
  const { runPushNotices } = await import('../src/cloud/push.js');
  const { account: owner } = control.findOrCreateAccount({ sub: 'g-run', email: 'run@example.com' });
  control.control.prepare('UPDATE accounts SET created_at = ? WHERE id = ?').run('2026-11-01T00:00:00.000Z', owner.id);
  const s = control.createSession(owner.id);
  native.registerDevice({ token: 'cd'.repeat(32), accountId: owner.id, userId: owner.id, sessionToken: s.token });
  const delivered = [];
  const deps = {
    getAccount: id => control.getAccount(id),
    channelsOf: () => [{ id: 'UC9', title: 'Run Channel', analytics: true }],
    fixResultsOf: () => async () => [{ day: new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10), state: 'worked', text: 'It worked. Up 30%.' }],
    notify: async (id, n) => { delivered.push([id, n.kind]); return { sent: 1, failed: 0 }; },
  };
  const first = await runPushNotices({ deps });
  assert.deepEqual(delivered, [[owner.id, 'weekly'], [owner.id, 'fix_worked']]);
  assert.equal(first.sent, 2);
  const second = await runPushNotices({ deps });
  assert.equal(second.sent, 0, 'nothing twice');
  const off = await runPushNotices();
  assert.equal(off.skipped, 'not configured', 'without the Apple key nothing is sent or marked');
});

test('a waiting channel add keeps the Google tokens sealed, works once with its verifier, and hands back tokens to revoke otherwise', () => {
  const t0 = Date.now();
  const tokens = { access_token: 'AT_secret', refresh_token: 'RT_secret' };
  const a = pkce();
  const { code } = native.issuePendingAdd({ accountId: account.id, userId: account.id, challenge: a.challenge, tokens, email: 'x@example.com' }, { now: t0 });
  const raw = control.control.prepare('SELECT * FROM app_pending_adds').all();
  assert.ok(!JSON.stringify(raw).includes('RT_secret') && !JSON.stringify(raw).includes(code), 'tokens sealed, code stored as a hash');
  assert.deepEqual(native.redeemPendingAdd(code, a.verifier, { now: t0 + 1000 }), { ok: true, accountId: account.id, userId: account.id, tokens, email: 'x@example.com' });
  assert.deepEqual(native.redeemPendingAdd(code, a.verifier, { now: t0 + 2000 }), { ok: false, tokens: null }, 'once');

  const b = pkce();
  const wrong = native.issuePendingAdd({ accountId: account.id, userId: account.id, challenge: b.challenge, tokens }, { now: t0 }).code;
  assert.deepEqual(native.redeemPendingAdd(wrong, pkce().verifier, { now: t0 }), { ok: false, tokens }, 'wrong verifier: the tokens come back to be revoked');
  assert.equal(native.redeemPendingAdd(wrong, b.verifier, { now: t0 }).ok, false, 'and the code is gone');

  const c = pkce();
  const late = native.issuePendingAdd({ accountId: account.id, userId: account.id, challenge: c.challenge, tokens }, { now: t0 }).code;
  assert.deepEqual(native.redeemPendingAdd(late, c.verifier, { now: t0 + 121_000 }), { ok: false, tokens }, 'expired');

  native.issuePendingAdd({ accountId: account.id, userId: account.id, challenge: pkce().challenge, tokens }, { now: t0 });
  const { stale } = native.issuePendingAdd({ accountId: account.id, userId: account.id, challenge: pkce().challenge, tokens }, { now: t0 + 121_000 });
  assert.deepEqual(stale, [tokens], 'unclaimed adds are cleared, their tokens returned for revoking');
  assert.deepEqual(native.prunePendingAdds({ now: t0 + 300_000 }), [tokens]);
});
