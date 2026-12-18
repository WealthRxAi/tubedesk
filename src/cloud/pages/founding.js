// The founding-price lock-in: during free launch a founding member can start Creator now, with no charge until paid
// plans open. Shown in full on Plan and billing, and as one calm card on Home that can be dismissed for good.
import { h, fill, api, store, state, notice, problem, busy } from './ui.js';

const day = iso => { try { return new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }); } catch { return 'the day paid plans open'; } };
/** The honest promise, in the same words wherever it appears. */
export const promise = iso => `No charge until ${day(iso)}. Cancel any time before then and you pay nothing.`;

function checkoutButton(label, interval, msg, quiet = false) {
  const b = h('button', { class: `button small${quiet ? ' quiet' : ''}`, type: 'button' }, label);
  b.addEventListener('click', busy(b, async () => {
    try { location.href = (await api('/api/billing/checkout', { method: 'POST', body: { plan: 'creator', interval } })).url; } catch (e) { fill(msg, problem(e)); }
  }));
  return b;
}

/** The lock-in offer from /api/billing (b.lockIn), as a card. Null when there is nothing to offer this account. */
export function lockInCard(b, { onDismiss = null } = {}) {
  const o = b?.lockIn;
  if (!o || state.me?.role !== 'owner') return null;
  const msg = h('div', {});
  const acts = [checkoutButton(`Lock in ${o.creatorMonth} a month`, 'month', msg)];
  if (o.intervals.includes('year')) acts.push(checkoutButton(`Or ${o.creatorYear} a year`, 'year', msg, true));
  if (onDismiss) {
    const x = h('button', { class: 'button small quiet', type: 'button' }, 'Not now');
    x.addEventListener('click', onDismiss);
    acts.push(x);
  }
  return h('div', { class: 'card founding', style: 'margin-bottom:16px' },
    h('span', { class: 'kind' }, 'Founding price'),
    h('h3', {}, `Lock in Creator at ${o.creatorMonth} a month`),
    h('p', {}, `Add a card now and Creator starts on ${day(o.startsAt)} at your founding price of ${o.creatorMonth} a month${o.intervals.includes('year') ? ` (or ${o.creatorYear} a year)` : ''}, kept for as long as you stay subscribed.`),
    h('p', {}, h('b', {}, promise(o.startsAt))),
    h('div', { class: 'acts', style: 'display:flex;gap:8px;flex-wrap:wrap' }, acts), msg);
}

const HIDE = 'td_founding_hidden';
/** Home: one dismissible card for a founding-eligible owner who has not subscribed. Draws nothing otherwise. */
export function foundingHomeCard() {
  const box = h('div', {});
  if (state.me?.role !== 'owner' || !state.me?.launchFree || store.get(HIDE)) return box;
  api('/api/billing').then(b => {
    const card = lockInCard(b, { onDismiss: () => { store.set(HIDE, '1'); fill(box); } });
    if (card) fill(box, card);
  }).catch(() => { /* home works without it */ });
  return box;
}

/** Plan and billing, for a plan that has not been charged yet: when it starts, what it costs, and a way out. */
export function startsNotice(b, reload) {
  if (!b?.starts) return null;
  const msg = h('div', {});
  const owner = state.me?.role === 'owner';
  const cancel = h('button', { class: 'button small quiet', type: 'button' }, 'Cancel before it starts');
  cancel.addEventListener('click', busy(cancel, async () => {
    if (!confirm('Cancel your Creator plan before it starts? Nothing has been charged, and nothing will be.')) return;
    try { const r = await api('/api/billing/cancel-before-start', { method: 'POST', body: {} }); fill(msg, notice(r.message, 'good')); setTimeout(reload, 4000); } catch (e) { fill(msg, problem(e)); }
  }));
  return h('div', {},
    notice(`Starts ${day(b.starts.at)}${b.starts.price ? `, ${b.starts.price} a ${b.starts.per}` : ''}. ${promise(b.starts.at)}`, 'good', owner ? cancel : null), msg);
}
