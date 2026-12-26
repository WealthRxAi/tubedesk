// "Lock in your founding price now": during free launch a founding member can start Creator with a card, a trial that
// ends on the paid date, and the founding coupon. In one process with a mock Stripe, plus the upgrade sentence a free
// account sees when it reaches a paid feature after launch.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

process.env.TUBEDESK_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-lockin-'));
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
      stripeCalls.push({ method: req.method, path: req.url, form: Object.fromEntries(new URLSearchParams(b)), idem: req.headers['idempotency-key'] });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/v1/checkout/sessions') return res.end(JSON.stringify({ id: 'cs_lock', url: 'https://checkout.stripe.test/pay/cs_lock' }));
      if (req.method === 'DELETE' && req.url.startsWith('/v1/subscriptions/')) return res.end(JSON.stringify({ id: req.url.split('/').pop(), status: 'canceled' }));
      res.end('{}');
    });
  });
  s.listen(0, '127.0.0.1', () => r(s));
});
after(() => stripe.close());
Object.assign(process.env, {
  STRIPE_API_BASE: `http://127.0.0.1:${stripe.address().port}`, TUBEDESK_STRIPE_SECRET_KEY: 'sk_test_key', TUBEDESK_STRIPE_WEBHOOK_SECRET: 'whsec_x',
  TUBEDESK_STRIPE_PRICE_CREATOR_MONTH: 'price_creator_m', TUBEDESK_STRIPE_PRICE_CREATOR_YEAR: 'price_creator_y', TUBEDESK_STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m',
});

await import('../src/db.js');
const control = await import('../src/cloud/control.js');
const plans = await import('../src/cloud/plans.js');
const billing = await import('../src/cloud/billing.js');
const email = await import('../src/cloud/email.js');

const DAY = 86400_000;
let n = 0;
const account = () => { n++; return control.getAccount(control.findOrCreateAccount({ sub: `lock-${n}`, email: `lock${n}@example.com`, name: `Lock ${n}` }).account.id); };
/** Free launch with a paid date `days` ahead and the founding coupon configured. */
function launch(days = 25, { coupon = 'tubedesk_founding' } = {}) {
  const paid = Date.now() + days * DAY;
  process.env.TUBEDESK_LAUNCH_PLAN = 'creator';
  process.env.TUBEDESK_PAID_FROM = new Date(paid).toISOString();
  if (coupon) process.env.TUBEDESK_STRIPE_FOUNDING_COUPON = coupon; else delete process.env.TUBEDESK_STRIPE_FOUNDING_COUPON;
  return paid;
}
const endLaunch = () => { for (const k of ['TUBEDESK_LAUNCH_PLAN', 'TUBEDESK_PAID_FROM', 'TUBEDESK_STRIPE_FOUNDING_COUPON']) delete process.env[k]; };
const sub = (a, extra = {}) => ({ id: 'sub_lock', customer: 'cus_lock', status: 'trialing', trial_end: Math.floor(Date.parse(process.env.TUBEDESK_PAID_FROM) / 1000), current_period_end: Math.floor(Date.parse(process.env.TUBEDESK_PAID_FROM) / 1000), metadata: { account_id: a.id }, items: { data: [{ price: { id: 'price_creator_m' }, quantity: 1 }] }, ...extra });

test('during launch a founding member can lock in Creator: card now, trial to the paid date, founding coupon, no charge before', async () => {
  const paid = launch();
  try {
    const a = account();
    const offer = billing.billingSummary(a).lockIn;
    assert.ok(offer, 'offered on the billing screen');
    assert.equal(offer.creatorMonth, '$6'); assert.equal(offer.creatorYear, '$52.66');
    assert.deepEqual(offer.intervals, ['month', 'year']);
    assert.equal(Date.parse(offer.startsAt), paid);

    const r = await billing.createCheckout(a, { plan: 'creator', interval: 'month' });
    assert.equal(r.url, 'https://checkout.stripe.test/pay/cs_lock');
    const f = stripeCalls.at(-1).form;
    assert.equal(f.mode, 'subscription');
    assert.equal(f['line_items[0][price]'], 'price_creator_m');
    assert.equal(f['subscription_data[trial_end]'], String(Math.floor(paid / 1000)), 'first charge on the paid date');
    assert.equal(f['discounts[0][coupon]'], 'tubedesk_founding', 'founding price applied automatically');
    assert.equal(f['subscription_data[metadata][founding_lock_in]'], '1');
    assert.match(f['custom_text[submit][message]'], /^No charge until .+\. Cancel any time before then and you pay nothing\.$/);
    assert.equal(f.allow_promotion_codes, undefined);

    await billing.createCheckout(a, { plan: 'creator', interval: 'year' });
    assert.equal(stripeCalls.at(-1).form['line_items[0][price]'], 'price_creator_y');
    assert.equal(stripeCalls.at(-1).form['subscription_data[trial_end]'], String(Math.floor(paid / 1000)));
  } finally { endLaunch(); }
});

test('during launch Agency is sold and charged at once, Creator can start today by choice, and nothing is for sale without a price', async () => {
  launch();
  try {
    const a = account();
    stripeCalls.length = 0;
    const r = await billing.createCheckout(a, { plan: 'agency' });
    assert.ok(r.url);
    const form = stripeCalls.at(-1).form;
    assert.equal(form['line_items[0][price]'], 'price_agency_m');
    assert.equal(form['subscription_data[trial_end]'], undefined, 'Agency is charged today, with no trial');
    assert.deepEqual(billing.billingSummary(a).available.map(o => o.plan), ['agency'], 'only Agency is priced in this test, so only Agency is on sale');
    // Managed has no price here: refused plainly, not sold
    await assert.rejects(billing.createCheckout(a, { plan: 'managed', quantity: 2 }), { status: 400 });
    // Creator today, by choice: founding price, no trial
    const sum = billing.billingSummary(a);
    assert.equal(sum.startNow.creatorMonth, '$6');
    await billing.createCheckout(a, { plan: 'creator', interval: 'month', startNow: true });
    const f2 = stripeCalls.at(-1).form;
    assert.equal(f2['subscription_data[trial_end]'], undefined, 'starting now means no trial');
    assert.equal(f2['discounts[0][coupon]'], 'tubedesk_founding');
    assert.match(stripeCalls.at(-1).idem, /_now_/);
    assert.equal(billing.checkoutBlock(a, { plan: 'creator', startNow: true }), null);
    assert.match(billing.checkoutBlock(a, { plan: 'enterprise' }), /free while we launch/);
  } finally { endLaunch(); }
  launch(25, { coupon: null });
  try { const a = account(); assert.equal(billing.lockInOffer(a), null, 'never promise $6 without the coupon'); await assert.rejects(billing.createCheckout(a, { plan: 'creator' }), { status: 409 }); } finally { endLaunch(); }
  launch(1.5); // Stripe needs a trial to end at least 48 hours out
  try { assert.equal(billing.lockInOffer(account()), null); } finally { endLaunch(); }
  const a = account();
  assert.equal(billing.lockInOffer(a), null, 'no launch: no lock-in');
  assert.equal(billing.billingSummary(a).lockIn, null);
});

test('a locked-in plan is trialing: it counts as subscribed, shows when it starts and what it costs, and can be cancelled for nothing', async () => {
  const paid = launch();
  try {
    const a = account();
    const at = Math.floor(Date.now() / 1000);
    assert.equal(billing.applyEvent({ type: 'checkout.session.completed', created: at, data: { object: { id: 'cs_lock', customer: 'cus_lock', client_reference_id: a.id, metadata: { account_id: a.id } } } }), 'customer linked');
    assert.equal(billing.applyEvent({ type: 'customer.subscription.created', created: at + 1, data: { object: sub(a) } }), 'plan creator trialing');
    let acct = control.getAccount(a.id);
    assert.equal(acct.plan, 'creator'); assert.equal(acct.plan_status, 'trialing');
    assert.equal(plans.effectivePlan(acct).id, 'creator');
    assert.equal(plans.effectivePlan(acct, paid + DAY).id, 'creator', 'still Creator after the launch ends while Stripe has not said otherwise');
    const s = billing.billingSummary(acct);
    assert.equal(s.status, 'trialing'); assert.equal(s.lockIn, null, 'not offered twice');
    assert.deepEqual(s.starts, { at: new Date(paid - (paid % 1000)).toISOString(), price: '$6', per: 'month' });
    await assert.rejects(billing.createCheckout(acct, { plan: 'creator' }), { status: 409 }, 'no second subscription');
    assert.equal(await email.paidNoticeFor(acct), null, 'a subscriber is not told their account will move to Free');

    const r = await billing.cancelBeforeFirstCharge(acct);
    assert.equal(r.cancelled, true); assert.match(r.message, /Nothing was charged/);
    assert.equal(stripeCalls.at(-1).method, 'DELETE'); assert.equal(stripeCalls.at(-1).path, '/v1/subscriptions/sub_lock');
    assert.equal(billing.applyEvent({ type: 'customer.subscription.deleted', created: at + 2, data: { object: sub(a, { status: 'canceled' }) } }), 'plan ended');
    acct = control.getAccount(a.id);
    assert.equal(acct.plan, 'free'); assert.equal(plans.effectivePlan(acct).id, 'creator', 'free launch still covers them');
    assert.ok(billing.billingSummary(acct).lockIn, 'and they can lock in again');
    await assert.rejects(billing.cancelBeforeFirstCharge(acct), { status: 409 }, 'nothing left to cancel');

    // on the paid date Stripe charges and the subscription becomes active
    billing.applyEvent({ type: 'customer.subscription.created', created: at + 3, data: { object: sub(a, { id: 'sub_lock2' }) } });
    assert.equal(billing.applyEvent({ type: 'customer.subscription.updated', created: at + 4, data: { object: sub(a, { id: 'sub_lock2', status: 'active' }) } }), 'plan creator active');
    assert.equal(billing.billingSummary(control.getAccount(a.id)).starts, null);
  } finally { endLaunch(); }
});

test('after launch a free account reaching a paid feature gets one sentence on what the plan adds, at its own price', () => {
  const paid = launch();
  const founding = account();
  endLaunch();
  const later = { ...account(), created_at: new Date(paid + 2 * DAY).toISOString() }; // joined after paid plans opened
  process.env.TUBEDESK_PAID_FROM = new Date(paid).toISOString();
  try {
    const at = paid + DAY;
    assert.equal(plans.effectivePlan(founding, at).id, 'free');
    let e; try { plans.assertPlan(later, 'creator', 'Replying to comments', 'https://x/?upgrade=1'); } catch (x) { e = x; }
    assert.equal(e.status, 402); assert.match(e.message, /^Replying to comments needs the Creator plan\. Upgrade at /);
    assert.equal(e.adds, 'Creator adds fixes on YouTube with undo, A/B title tests, comment replies, rank tracking, Shorts and thumbnails, and up to 5 channels, for $9 a month or $79 a year.');
    assert.match(plans.planAdds('creator', founding), /for \$6 a month at your founding price\.$/);
    assert.equal(plans.planAdds('agency', later), 'Agency adds up to 25 channels, 10 team seats and 100 tracked competitors, for $49 a month.');
  } finally { endLaunch(); }
});

test('plan facts in the upgrade sentence match the plan table', () => {
  assert.equal(plans.PLANS.creator.channels, 5); assert.equal(plans.PLANS.agency.seats, 10); assert.equal(plans.PLANS.agency.competitors, 100);
  assert.deepEqual(plans.PRICES, { creator: { month: '$9', year: '$79' }, agency: { month: '$49' }, managed: { month: '$199' } });
  for (const route of [['POST', '/tests'], ['POST', '/comments/reply'], ['POST', '/ranks'], ['PUT', '/uploads'], ['POST', '/media/thumbnails'], ['POST', '/bulk/x/apply']]) {
    assert.equal(plans.routeNeeds(...route)?.plan, 'creator', route.join(' '));
  }
});

// /api/launch: a check that needs no sign-in, so an agent can confirm the Plan and billing card will show before the
// founding-price email goes out. It names missing settings only, never a key or a price id.
test('lock-in readiness: open when every setting is there, and names each one that is missing', () => {
  const paid = launch(25);
  const r = billing.lockInReadiness();
  assert.deepEqual(r, { lockInOpen: true, missing: [], freeLaunch: true, paidFrom: new Date(paid).toISOString(), intervals: ['month', 'year'], foundingPrice: { creatorMonth: '$6', creatorYear: '$52.66' }, buyNow: ['agency:month'], lateJoiners: null });
  // it agrees with the offer a fresh free founding member gets
  assert.ok(billing.lockInOffer(account()));

  launch(25, { coupon: '' });
  assert.deepEqual(billing.lockInReadiness().missing, ['founding_coupon']);

  launch(1);
  assert.deepEqual(billing.lockInReadiness().missing, ['too_close_to_paid_date']);

  const key = process.env.TUBEDESK_STRIPE_PRICE_CREATOR_MONTH; delete process.env.TUBEDESK_STRIPE_PRICE_CREATOR_MONTH;
  launch(25);
  try { assert.deepEqual(billing.lockInReadiness().missing, ['creator_month_price']); } finally { process.env.TUBEDESK_STRIPE_PRICE_CREATOR_MONTH = key; }

  endLaunch();
  assert.deepEqual(billing.lockInReadiness(), { lockInOpen: false, missing: ['free_launch_off', 'paid_date', 'founding_coupon'], freeLaunch: false, paidFrom: null, intervals: ['month', 'year'], foundingPrice: { creatorMonth: '$6', creatorYear: '$52.66' }, buyNow: ['agency:month'], lateJoiners: null });

  process.env.TUBEDESK_LAUNCH_PLAN = 'creator'; process.env.TUBEDESK_PAID_FROM = new Date(Date.now() - DAY).toISOString(); process.env.TUBEDESK_STRIPE_FOUNDING_COUPON = 'tubedesk_founding';
  try { assert.deepEqual(billing.lockInReadiness().missing, ['paid_plans_already_open']); } finally { endLaunch(); }
});

test('GET /api/launch answers without a sign-in and never shows a key or price id', async () => {
  launch(25);
  const { createCloudApp } = await import('../src/cloud/app.js');
  const srv = await new Promise(r => { const s = createCloudApp().listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/launch`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const text = await res.text();
    assert.equal(JSON.parse(text).lockInOpen, true);
    for (const secret of ['sk_test_key', 'whsec_x', 'price_creator_m', 'price_creator_y', 'tubedesk_founding']) assert.ok(!text.includes(secret), secret);
  } finally { srv.close(); endLaunch(); }
});

test('late joiners: accounts made from the cut-off get the earlier paid date, earlier accounts keep theirs and their notice', async () => {
  const paid = launch(17); // the promised date for everyone who joined before the cut-off
  const early = account();
  const cutoff = Date.now() + 1000, latePaid = Date.now() + 7 * DAY;
  process.env.TUBEDESK_LATE_JOINERS_FROM = new Date(cutoff).toISOString();
  process.env.TUBEDESK_LATE_PAID_FROM = new Date(latePaid).toISOString();
  try {
    const late = { ...account(), created_at: new Date(cutoff + 60_000).toISOString() };
    assert.equal(plans.paidFromFor(early), paid, 'accounts made before the cut-off keep the date they were promised');
    assert.equal(plans.paidFromFor(late), latePaid);
    // both are founding members: they joined before the founding price ends
    assert.ok(plans.foundingMember(early) && plans.foundingMember(late));
    // between the two dates the late joiner's free launch is over and the early one's is not
    const between = latePaid + DAY;
    assert.equal(plans.launchFree(between, early), true);
    assert.equal(plans.launchFree(between, late), false);
    assert.equal(plans.effectivePlan(late, between).id, 'free');
    assert.equal(plans.effectivePlan(early, between).id, 'creator');
    // the lock-in trial and the notice follow each account's own date
    assert.equal(billing.lockInOffer(late).startsAt, latePaid);
    assert.equal(billing.lockInOffer(early).startsAt, paid);
    assert.equal(billing.billingSummary(late).paidFrom, new Date(latePaid).toISOString());
    assert.match(plans.launchNote(late), new RegExp(new Date(latePaid).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' })));
    assert.deepEqual(billing.lockInReadiness().lateJoiners, { accountsMadeFrom: new Date(cutoff).toISOString(), paidFrom: new Date(latePaid).toISOString() });
    // a late date after the promised one is ignored: nobody's launch is ever made longer by mistake, or shorter than promised
    process.env.TUBEDESK_LATE_PAID_FROM = new Date(paid + DAY).toISOString();
    assert.equal(plans.paidFromFor(late), paid);
    assert.equal(billing.lockInReadiness().lateJoiners, null);
  } finally { delete process.env.TUBEDESK_LATE_JOINERS_FROM; delete process.env.TUBEDESK_LATE_PAID_FROM; endLaunch(); }
});
