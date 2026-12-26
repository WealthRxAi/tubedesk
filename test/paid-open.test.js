// The day paid plans open. Production keeps TUBEDESK_LAUNCH_PLAN=creator and TUBEDESK_PAID_FROM set; nobody flips a
// switch on the paid date. Before it, checkout sells only the founding lock-in; from it, Creator, Agency and Managed are
// on sale through Stripe Checkout, founding members get the founding coupon on Creator only, and everyone else pays list
// price with the promotion-code box. In one process with a mock Stripe (test-mode key shape, no network, no charge).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-paidopen-'));
process.env.TUBEDESK_CLOUD = '1';
process.env.TUBEDESK_SECRET_KEY = crypto.randomBytes(32).toString('hex');
process.env.TUBEDESK_YT_API_KEY = 'platform-key';
process.env.TUBEDESK_GOOGLE_CLIENT_ID = 'cid'; process.env.TUBEDESK_GOOGLE_CLIENT_SECRET = 'csecret';
process.env.TUBEDESK_PUBLIC_URL = 'https://tubedesk.test';
for (const k of ['TUBEDESK_LAUNCH_PLAN', 'TUBEDESK_PAID_FROM', 'TUBEDESK_OFF', 'TUBEDESK_RESEND_API_KEY', 'TUBEDESK_STRIPE_FOUNDING_COUPON']) delete process.env[k];

const stripeCalls = [];
const stripe = await new Promise(r => {
  const s = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d);
    req.on('end', () => {
      stripeCalls.push({ method: req.method, path: req.url, auth: req.headers.authorization, form: Object.fromEntries(new URLSearchParams(b)) });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/v1/checkout/sessions') return res.end(JSON.stringify({ id: `cs_${stripeCalls.length}`, url: `https://checkout.stripe.test/pay/cs_${stripeCalls.length}` }));
      res.end('{}');
    });
  });
  s.listen(0, '127.0.0.1', () => r(s));
});
after(() => stripe.close());
Object.assign(process.env, {
  STRIPE_API_BASE: `http://127.0.0.1:${stripe.address().port}`, TUBEDESK_STRIPE_SECRET_KEY: 'sk_test_key', TUBEDESK_STRIPE_WEBHOOK_SECRET: 'whsec_x',
  TUBEDESK_STRIPE_PRICE_CREATOR_MONTH: 'price_creator_m', TUBEDESK_STRIPE_PRICE_CREATOR_YEAR: 'price_creator_y',
  TUBEDESK_STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m', TUBEDESK_STRIPE_PRICE_MANAGED_MONTH: 'price_managed_m',
});

await import('../src/db.js');
const control = await import('../src/cloud/control.js');
const plans = await import('../src/cloud/plans.js');
const billing = await import('../src/cloud/billing.js');

const DAY = 86400_000;
let n = 0;
/** An account that joined `daysAgo` days ago. */
const account = (daysAgo = 0) => {
  n++;
  const a = control.getAccount(control.findOrCreateAccount({ sub: `open-${n}`, email: `open${n}@example.com`, name: `Open ${n}` }).account.id);
  return { ...a, created_at: new Date(Date.now() - daysAgo * DAY).toISOString() };
};
/** Production settings: free launch on Creator, a paid date `days` from now (negative = already passed), founding coupon set. */
function production(days, { coupon = 'tubedesk_founding' } = {}) {
  process.env.TUBEDESK_LAUNCH_PLAN = 'creator';
  process.env.TUBEDESK_PAID_FROM = new Date(Date.now() + days * DAY).toISOString();
  if (coupon) process.env.TUBEDESK_STRIPE_FOUNDING_COUPON = coupon; else delete process.env.TUBEDESK_STRIPE_FOUNDING_COUPON;
}
const reset = () => { for (const k of ['TUBEDESK_LAUNCH_PLAN', 'TUBEDESK_PAID_FROM', 'TUBEDESK_STRIPE_FOUNDING_COUPON']) delete process.env[k]; };
const lastForm = () => stripeCalls.at(-1).form;

test('before the paid date only Agency and Managed are on sale, charged at once; Creator is not listed', async () => {
  production(23);
  try {
    const a = account(3);
    assert.equal(plans.launchFree(), true);
    const s = billing.billingSummary(a);
    assert.deepEqual(s.available.map(o => o.plan).sort(), ['agency', 'managed'], 'Agency and Managed can be bought during launch');
    assert.equal(s.launchFree, true);
    for (const body of [{ plan: 'agency' }, { plan: 'managed', quantity: 2 }]) {
      await billing.createCheckout(a, body);
      assert.equal(lastForm()['subscription_data[trial_end]'], undefined, `${body.plan} is charged from today`);
      assert.equal(lastForm()['discounts[0][coupon]'], undefined, 'the founding coupon is for Creator only');
    }
    assert.equal(lastForm()['line_items[0][quantity]'], '2', 'Managed is per channel');
  } finally { reset(); }
});

test('the same settings open paid plans by themselves once the paid date passes: all four offers are listed', () => {
  production(-1);
  try {
    const a = account(30);
    assert.equal(plans.launchFree(), false, 'free launch ended on the paid date');
    assert.equal(plans.effectivePlan({ ...a, plan: 'free' }).id, 'free', 'launch Creator no longer given away');
    const s = billing.billingSummary(a);
    assert.equal(s.launchFree, false);
    assert.deepEqual(s.available.map(o => `${o.plan}:${o.interval}`).sort(), ['agency:month', 'creator:month', 'creator:year', 'managed:month']);
    assert.deepEqual(s.founding, { creatorMonth: '$6', creatorYear: '$52.66', automatic: true });
    assert.equal(s.lockIn, null, 'no lock-in after the date: the real plan is on sale');
  } finally { reset(); }
});

test('after the paid date a founding member gets the coupon on Creator (monthly and yearly), charged now, no trial', async () => {
  production(-1);
  try {
    const a = account(30);
    for (const [interval, price] of [['month', 'price_creator_m'], ['year', 'price_creator_y']]) {
      const r = await billing.createCheckout(a, { plan: 'creator', interval });
      assert.match(r.url, /^https:\/\/checkout\.stripe\.test\/pay\/cs_\d+$/);
      const f = lastForm();
      assert.equal(stripeCalls.at(-1).auth, 'Bearer sk_test_key');
      assert.equal(f.mode, 'subscription');
      assert.equal(f['line_items[0][price]'], price);
      assert.equal(f['line_items[0][quantity]'], '1');
      assert.equal(f['discounts[0][coupon]'], 'tubedesk_founding');
      assert.equal(f.allow_promotion_codes, undefined, 'Stripe allows a discount or a promotion-code box, not both');
      assert.equal(f['subscription_data[trial_end]'], undefined, 'first charge at checkout, not deferred');
      assert.equal(f['subscription_data[metadata][founding_lock_in]'], undefined);
      assert.equal(f['subscription_data[metadata][account_id]'], a.id);
      assert.equal(f.client_reference_id, a.id);
    }
  } finally { reset(); }
});

test('after the paid date Agency and Managed are list price for everyone, with the promotion-code box', async () => {
  production(-1);
  try {
    const founder = account(30);
    await billing.createCheckout(founder, { plan: 'agency' });
    let f = lastForm();
    assert.equal(f['line_items[0][price]'], 'price_agency_m');
    assert.equal(f['discounts[0][coupon]'], undefined, 'the founding coupon is for Creator only');
    assert.equal(f.allow_promotion_codes, 'true');

    await billing.createCheckout(founder, { plan: 'managed', quantity: 3 });
    f = lastForm();
    assert.equal(f['line_items[0][price]'], 'price_managed_m');
    assert.equal(f['line_items[0][quantity]'], '3', 'Managed is sold per channel');
    assert.equal(f['discounts[0][coupon]'], undefined);

    await assert.rejects(billing.createCheckout(founder, { plan: 'agency', interval: 'year' }), { status: 400 }, 'no yearly Agency price');
  } finally { reset(); }
});

test('after the paid date a new account pays list price for Creator; no coupon configured means no founding discount', async () => {
  production(-1);
  try {
    const late = account(0); // joined after the paid date
    assert.equal(plans.foundingMember(late), false);
    assert.equal(billing.billingSummary(late).founding, null);
    await billing.createCheckout(late, { plan: 'creator' });
    assert.equal(lastForm()['discounts[0][coupon]'], undefined);
    assert.equal(lastForm().allow_promotion_codes, 'true');
  } finally { reset(); }
  production(-1, { coupon: null });
  try {
    const founder = account(30);
    assert.equal(billing.billingSummary(founder).founding.automatic, false);
    await billing.createCheckout(founder, { plan: 'creator' });
    assert.equal(lastForm()['discounts[0][coupon]'], undefined, 'never send an empty coupon');
  } finally { reset(); }
});
