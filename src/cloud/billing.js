// Billing with Stripe: start a subscription (Checkout), manage it (customer portal), and keep each account's plan in
// step with what Stripe says (webhook). No Stripe library: three REST calls with fetch and a signature check.
// The plan is only ever changed by a verified Stripe event, never by anything the browser sends.
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { getSetting } from '../db.js';
import { fetchRetry } from '../lib/http.js';
import * as control from './control.js';
import { PLANS, PRICES, GRACE_DAYS, limitsOf, effectivePlan, launchFree, launchNote, foundingMember, paidFrom, paidFromFor, latePaidFrom, FOUNDING } from './plans.js';
import { track } from './events.js';
import { onNewPaidPlan } from './email.js';

const env = n => (process.env[n] || '').trim();
const API = () => (env('STRIPE_API_BASE') || 'https://api.stripe.com').replace(/\/$/, '');
const publicUrl = () => (getSetting('public_base_url', '') || '').replace(/\/$/, '');
export const billingReady = () => !!(env('TUBEDESK_STRIPE_SECRET_KEY') && env('TUBEDESK_STRIPE_WEBHOOK_SECRET'));

// plan + interval → the Stripe price configured for it
const PRICE_ENV = { 'creator:month': 'TUBEDESK_STRIPE_PRICE_CREATOR_MONTH', 'creator:year': 'TUBEDESK_STRIPE_PRICE_CREATOR_YEAR', 'agency:month': 'TUBEDESK_STRIPE_PRICE_AGENCY_MONTH', 'managed:month': 'TUBEDESK_STRIPE_PRICE_MANAGED_MONTH' };
export const priceFor = (plan, interval) => env(PRICE_ENV[`${plan}:${interval}`] || '');
function planOfPrice(priceId) {
  for (const [key, name] of Object.entries(PRICE_ENV)) if (priceId && env(name) === priceId) { const [plan, interval] = key.split(':'); return { plan, interval }; }
  return null;
}
export function offers() {
  return Object.keys(PRICE_ENV).filter(k => env(PRICE_ENV[k])).map(k => { const [plan, interval] = k.split(':'); return { plan, interval, name: PLANS[plan].name }; });
}

// Stripe's API takes form-encoded bodies with bracketed keys for nested values.
function encode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') encode(v, key, out); else out.append(key, String(v));
  }
  return out;
}
async function stripe(path, body, { idempotencyKey } = {}) {
  // Repeated (up to 3 more times, backing off) on network failures and 5xx answers, and only when the call carries an
  // Idempotency-Key: Stripe then guarantees the repeat cannot create a second session or charge. Never on a 4xx.
  const res = await fetchRetry(`${API()}/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('TUBEDESK_STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: encode(body).toString(),
  }, { retries: 3, timeoutMs: 20_000, idempotent: !!idempotencyKey, serverErrorsOnly: true }).catch(e => { console.error('[stripe]', path, 'unreachable:', e?.cause?.code || e?.name); throw Object.assign(new Error('The payment service could not be reached. Try again in a moment.'), { status: 502 }); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { console.error('[stripe]', path, res.status, json?.error?.message); throw Object.assign(new Error('The payment service could not be reached. Try again in a moment.'), { status: 502 }); }
  return json;
}

/** The Stripe coupon for a founding member's Creator plan, or '' when it does not apply. */
export const foundingDiscount = (account, plan) => (plan === 'creator' && foundingMember(account) ? env('TUBEDESK_STRIPE_FOUNDING_COUPON') : '');
// Stripe Checkout needs a trial to end at least 48 hours after the session is made; an hour more covers a slow checkout.
export const LOCK_IN_CLOSES_MS = 49 * 3600_000;
const longDay = t => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric' });
/**
 * "Lock in your founding price now": during free launch a founding member may start Creator before paid plans open.
 * The card is taken now, the subscription is in a trial until the paid date, and the first charge is on that date at the
 * founding price. Returns when the first charge would be, or null when this account cannot do this now.
 */
export function lockInOffer(account, now = Date.now()) {
  const p = paidFromFor(account);
  if (!account || p === null || !launchFree(now, account) || p - now < LOCK_IN_CLOSES_MS) return null;
  if (!billingReady() || !priceFor('creator', 'month') || !foundingDiscount(account, 'creator')) return null; // never promise $6 without the coupon
  if (account.plan !== 'free' || account.stripe_subscription_id) return null; // already subscribed
  return { startsAt: p, intervals: ['month', 'year'].filter(i => priceFor('creator', i)) };
}
/**
 * Whether the founding-price lock-in is switched on for this server, and if not, which setting is missing. Only names
 * and dates, never a key or price id, so it can be read without signing in: anyone (an agent, a check before the
 * founding-price email goes out) can see the Plan and billing card will show for a free founding member. Per-account
 * conditions (owner, still on Free, not subscribed) are left out: they are the same as in lockInOffer.
 */
export function lockInReadiness(now = Date.now()) {
  const p = paidFrom(), missing = [];
  if (!launchFree(now)) missing.push(p !== null && now >= p ? 'paid_plans_already_open' : 'free_launch_off');
  if (p === null) missing.push('paid_date');
  else if (now < p && p - now < LOCK_IN_CLOSES_MS) missing.push('too_close_to_paid_date');
  if (!billingReady()) missing.push('stripe_keys');
  if (!priceFor('creator', 'month')) missing.push('creator_month_price');
  if (!env('TUBEDESK_STRIPE_FOUNDING_COUPON')) missing.push('founding_coupon');
  return {
    lockInOpen: missing.length === 0,
    missing,
    freeLaunch: launchFree(now),
    paidFrom: p === null ? null : new Date(p).toISOString(),
    intervals: ['month', 'year'].filter(i => priceFor('creator', i)),
    foundingPrice: { creatorMonth: FOUNDING.creatorMonth, creatorYear: FOUNDING.creatorYear },
    // what can be bought and charged today, and the shorter launch for accounts made from the late joiners' date
    buyNow: billingReady() ? offers().filter(o => BUY_NOW.includes(o.plan)).map(o => `${o.plan}:${o.interval}`) : [],
    lateJoiners: (l => (l ? { accountsMadeFrom: new Date(l.from).toISOString(), paidFrom: new Date(l.at).toISOString() } : null))(latePaidFrom()),
  };
}

/** Plans sold and charged at once even during an account's free launch: they add channels, seats or our own work. */
export const BUY_NOW = ['agency', 'managed'];
/**
 * Why this checkout cannot start now, or null when it can. During an account's free launch only these are sold:
 * Agency and Managed (charged at once), the founding lock-in (Creator, first charged on the paid date), and Creator
 * charged at once for an owner who chooses to start paying now (startNow).
 */
export function checkoutBlock(account, { plan, startNow = false } = {}, now = Date.now()) {
  if (!launchFree(now, account)) return null;
  if (BUY_NOW.includes(plan)) return null;
  if (plan === 'creator' && (startNow === true || lockInOffer(account, now))) return null;
  return `TubeDesk is free while we launch, so there is nothing to pay for yet. ${launchNote(account)}`;
}
/** What a founding member's Creator plan costs each period, as shown before and after checkout. */
const creatorPrice = (account, interval) => (foundingMember(account) && env('TUBEDESK_STRIPE_FOUNDING_COUPON')
  ? (interval === 'year' ? FOUNDING.creatorYear : FOUNDING.creatorMonth) : (interval === 'year' ? PRICES.creator.year : PRICES.creator.month));

/** A Stripe Checkout page for this account to start a plan. */
export async function createCheckout(account, { plan, interval = 'month', quantity = 1, startNow = false }, { now = Date.now() } = {}) {
  if (!PLANS[plan] || plan === 'free') throw Object.assign(new Error('Choose the Creator, Agency or Managed plan.'), { status: 400 });
  // During free launch the only thing for sale is the founding lock-in: Creator, first charged on the paid date.
  const now_ = startNow === true;
  const lockIn = launchFree(now, account) && plan === 'creator' && !now_ ? lockInOffer(account, now) : null;
  const blocked = checkoutBlock(account, { plan, startNow: now_ }, now);
  if (blocked) throw Object.assign(new Error(blocked), { status: 409, launchFree: true });
  const price = priceFor(plan, interval);
  if (!price) throw Object.assign(new Error(`The ${PLANS[plan].name} plan is not available ${interval === 'year' ? 'yearly' : 'monthly'}.`), { status: 400 });
  if (effectivePlan(account).id !== 'free' && account.stripe_subscription_id) throw Object.assign(new Error('This account already has a plan. Change or cancel it from the billing page.'), { status: 409 });
  const qty = PLANS[plan].perChannel ? Math.min(100, Math.max(1, Math.floor(Number(quantity) || 1))) : 1;
  const session = await stripe('checkout/sessions', {
    mode: 'subscription', client_reference_id: account.id,
    line_items: { 0: { price, quantity: qty } },
    ...(account.stripe_customer_id ? { customer: account.stripe_customer_id } : { customer_email: account.email || undefined }),
    // a lock-in: nothing is charged until the paid date; cancelling before then costs nothing
    subscription_data: { metadata: { account_id: account.id, ...(lockIn ? { founding_lock_in: '1' } : {}) }, ...(lockIn ? { trial_end: Math.floor(lockIn.startsAt / 1000) } : {}) },
    ...(lockIn ? { custom_text: { submit: { message: `No charge until ${longDay(lockIn.startsAt)}. Cancel any time before then and you pay nothing.` } } } : {}),
    metadata: { account_id: account.id },
    // Founding members get the founding price on Creator automatically; Stripe allows a discount or a promotion-code box, not both.
    ...(foundingDiscount(account, plan) ? { discounts: { 0: { coupon: foundingDiscount(account, plan) } } } : { allow_promotion_codes: true }),
    success_url: `${publicUrl()}/?billing=success`, cancel_url: `${publicUrl()}/?billing=cancelled`,
  }, { idempotencyKey: `co_${account.id}_${plan}_${interval}_${qty}${lockIn ? '_lockin' : now_ ? '_now' : ''}_${Math.floor(Date.now() / 60_000)}` });
  if (!session.url) throw Object.assign(new Error('The payment page could not be created.'), { status: 502 });
  return { url: session.url };
}
/** Stripe's own page for changing card, plan or cancelling. */
/** End an account's subscription at Stripe now (used when the account is deleted, so nobody is charged for a deleted account). */
export async function cancelSubscription(account) {
  if (!account?.stripe_subscription_id || !billingReady()) return { cancelled: false };
  const res = await fetch(`${API()}/v1/subscriptions/${encodeURIComponent(account.stripe_subscription_id)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${env('TUBEDESK_STRIPE_SECRET_KEY')}` }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok && res.status !== 404) throw Object.assign(new Error('Your subscription could not be cancelled just now, so the account was not deleted. Try again in a minute, or cancel under Plan and billing first.'), { status: 503 });
  return { cancelled: res.ok };
}
/**
 * Cancel a subscription that has not been charged yet (a founding lock-in still in its trial). Stripe ends it at once,
 * so nothing is ever charged; the plan itself changes when Stripe's verified event arrives, as with every change.
 */
export async function cancelBeforeFirstCharge(account) {
  if (account?.plan_status !== 'trialing' || !account.stripe_subscription_id) throw Object.assign(new Error('There is no plan waiting to start. To change a running plan, use Change card, plan or cancel.'), { status: 409 });
  await cancelSubscription(account);
  return { cancelled: true, message: 'Cancelled. Nothing was charged and nothing will be.' };
}
export async function createPortal(account) {
  if (!account.stripe_customer_id) throw Object.assign(new Error('This account has no paid plan to manage.'), { status: 400 });
  const s = await stripe('billing_portal/sessions', { customer: account.stripe_customer_id, return_url: `${publicUrl()}/` }, { idempotencyKey: `portal_${account.id}_${Math.floor(Date.now() / 60_000)}` });
  return { url: s.url };
}

// ---------- webhook ----------
export const TOLERANCE_S = 300;
/** True when the Stripe-Signature header matches this exact body, signed with our webhook secret, recently. */
export function verifySignature(rawBody, header, secret = env('TUBEDESK_STRIPE_WEBHOOK_SECRET'), now = Date.now()) {
  if (!secret || !header || !Buffer.isBuffer(rawBody)) return false;
  const parts = String(header).split(',').map(p => p.trim().split('='));
  const t = Number(parts.find(p => p[0] === 't')?.[1]);
  const sigs = parts.filter(p => p[0] === 'v1').map(p => p[1]);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(now / 1000 - t) > TOLERANCE_S) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest();
  return sigs.some(s => { let b; try { b = Buffer.from(s, 'hex'); } catch { return false; } return b.length === expected.length && crypto.timingSafeEqual(b, expected); });
}

const ms = s => (Number.isFinite(Number(s)) ? Number(s) * 1000 : null);
/** The paid plan is over: back to Free. Counted as a cancellation unless the customer had already said they would cancel. */
function endPlan(account, at) {
  const applied = control.applyBilling(account.id, at, { plan: 'free', plan_status: 'active', plan_interval: null, plan_quantity: 1, plan_renews_at: null, cancel_at_period_end: 0, grace_until: null, stripe_subscription_id: null });
  if (applied && account.plan !== 'free' && !account.cancel_at_period_end) track(account.id, 'cancelled', { plan: account.plan });
  return applied ? 'plan ended' : 'stale event ignored';
}
function fromSubscription(sub) {
  const item = sub.items?.data?.[0];
  const mapped = planOfPrice(item?.price?.id);
  return { mapped, status: sub.status, quantity: Number(item?.quantity || 1), renews: ms(sub.current_period_end ?? item?.current_period_end), cancelAtEnd: sub.cancel_at_period_end ? 1 : 0 };
}
/** Apply one verified Stripe event. Returns a short note of what happened (for logs and tests). */
export function applyEvent(event) {
  const at = ms(event.created) || Date.now();
  const o = event.data?.object || {};
  const find = () => (o.metadata?.account_id && control.getAccount(o.metadata.account_id)) || control.accountByCustomer(o.customer) || (o.client_reference_id && control.getAccount(o.client_reference_id)) || null;
  const account = find();
  if (!account) return 'no matching account';

  if (event.type === 'checkout.session.completed') {
    if (o.customer) control.setCustomer(account.id, o.customer);
    return 'customer linked';
  }
  if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
    if (o.customer) control.setCustomer(account.id, o.customer);
    const s = fromSubscription(o);
    if (!s.mapped) return 'unknown price: no plan granted';
    if (['incomplete', 'incomplete_expired'].includes(s.status)) return 'payment not completed: no plan granted';
    if (['canceled', 'unpaid'].includes(s.status)) {
      return endPlan(account, at);
    }
    const grace = s.status === 'past_due' ? (account.grace_until && account.plan_status === 'past_due' ? account.grace_until : at + GRACE_DAYS * 86400_000) : null;
    const applied = control.applyBilling(account.id, at, { plan: s.mapped.plan, plan_status: s.status, plan_interval: s.mapped.interval, plan_quantity: s.quantity, plan_renews_at: s.renews, cancel_at_period_end: s.cancelAtEnd, grace_until: grace, stripe_subscription_id: o.id });
    if (applied && account.plan !== s.mapped.plan && (PLANS[s.mapped.plan]?.rank || 0) > (PLANS[account.plan]?.rank || 0)) {
      track(account.id, 'upgraded', { plan: s.mapped.plan, interval: s.mapped.interval });
      // a paid start (not a lock-in trial): alert the admins, and start the Managed service. Never blocks the webhook.
      if (s.status !== 'trialing') onNewPaidPlan(control.getAccount(account.id) || account, { plan: s.mapped.plan, interval: s.mapped.interval, quantity: s.quantity }).catch(e => console.error('[sale alert]', e?.message));
    }
    if (applied && s.cancelAtEnd && !account.cancel_at_period_end) track(account.id, 'cancelled', { plan: s.mapped.plan });
    return applied ? `plan ${s.mapped.plan} ${s.status}` : 'stale event ignored';
  }
  if (event.type === 'customer.subscription.deleted') {
    if (account.stripe_subscription_id && o.id && account.stripe_subscription_id !== o.id) return 'a different subscription: ignored';
    return endPlan(account, at);
  }
  if (event.type === 'invoice.payment_failed') {
    if (account.plan === 'free') return 'no plan';
    const grace = account.plan_status === 'past_due' && account.grace_until ? account.grace_until : at + GRACE_DAYS * 86400_000;
    return control.applyBilling(account.id, at, { plan_status: 'past_due', grace_until: grace }) ? 'payment failed: grace period' : 'stale event ignored';
  }
  if (event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded') {
    if (account.plan === 'free' || account.plan_status !== 'past_due') return 'nothing to change';
    return control.applyBilling(account.id, at, { plan_status: 'active', grace_until: null }) ? 'payment recovered' : 'stale event ignored';
  }
  return 'ignored';
}

/** Mount before express.json(): the signature is over the exact bytes Stripe sent. */
export function webhookRoute() {
  const r = Router();
  r.post('/stripe/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    if (!billingReady()) return res.status(503).json({ error: 'Billing is not configured.' });
    if (!verifySignature(req.body, req.headers['stripe-signature'])) return res.status(400).json({ error: 'Invalid signature.' });
    let event; try { event = JSON.parse(req.body.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid payload.' }); }
    if (!event?.id || !event.type) return res.status(400).json({ error: 'Invalid event.' });
    if (!control.firstTimeSeeing(event.id, event.type)) return res.json({ received: true, duplicate: true });
    try { const note = applyEvent(event); res.json({ received: true, result: note }); }
    catch (e) { control.forgetEvent(event.id); console.error('[stripe webhook]', event.type, e); res.status(500).json({ error: 'Could not apply the event.' }); } // Stripe will retry
  });
  return r;
}

/** What the billing page shows. */
export function billingSummary(account, usage = {}) {
  const l = limitsOf(account);
  return {
    plan: l.plan, planName: l.planName, paidPlan: account.plan, status: account.plan === 'free' ? 'active' : account.plan_status,
    interval: account.plan_interval, renewsAt: account.plan_renews_at ? new Date(account.plan_renews_at).toISOString() : null,
    endsAtPeriodEnd: !!account.cancel_at_period_end, graceUntil: account.grace_until ? new Date(account.grace_until).toISOString() : null,
    limits: { channels: l.channels, seats: l.seats, competitors: l.competitors, dailyYouTubeUnits: l.quota }, usage,
    canManage: !!account.stripe_customer_id, available: billingReady() ? (launchFree(Date.now(), account) ? offers().filter(o => BUY_NOW.includes(o.plan)) : offers()) : [],
    // during free launch an owner may still choose to start Creator now and pay today, at their price
    startNow: billingReady() && launchFree(Date.now(), account) && account.plan === 'free' && !account.stripe_subscription_id && priceFor('creator', 'month')
      ? { creatorMonth: creatorPrice(account, 'month'), creatorYear: creatorPrice(account, 'year'), intervals: ['month', 'year'].filter(i => priceFor('creator', i)) } : null,
    launchFree: launchFree(Date.now(), account), ...(launchFree(Date.now(), account) ? { launchNote: launchNote(account), includes: { shortsPerMonth: l.shortsPerMonth, uploadGb: Math.round(l.uploadMb / 1024), aiPerMonth: l.aiPerMonth } } : {}),
    paidFrom: paidFromFor(account) !== null ? new Date(paidFromFor(account)).toISOString() : null,
    founding: foundingMember(account) ? { creatorMonth: FOUNDING.creatorMonth, creatorYear: FOUNDING.creatorYear, automatic: !!env('TUBEDESK_STRIPE_FOUNDING_COUPON') } : null,
    lockIn: (o => (o ? { startsAt: new Date(o.startsAt).toISOString(), intervals: o.intervals, creatorMonth: creatorPrice(account, 'month'), creatorYear: creatorPrice(account, 'year') } : null))(lockInOffer(account)),
    // a plan that has not been charged yet: when it starts and what the first charge will be
    starts: account.plan !== 'free' && account.plan_status === 'trialing' && account.plan_renews_at
      ? { at: new Date(account.plan_renews_at).toISOString(), price: account.plan === 'creator' ? creatorPrice(account, account.plan_interval) : PRICES[account.plan]?.month || null, per: account.plan_interval === 'year' ? 'year' : 'month' } : null,
  };
}
