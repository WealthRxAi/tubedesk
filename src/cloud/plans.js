// Plans: what each one includes and what it costs in limits. Research and everything that only reads is free on every
// plan. Paying unlocks what acts on the channel for you (applying edits, replying to comments, rank tracking) and more
// channels. One place decides, and the API guard, the AI connector and the web app all ask it.
const num = (name, fallback) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : fallback; };

export const PLANS = {
  free:    { id: 'free',    name: 'Free',    rank: 0, channels: 1,  seats: 1,  competitors: 3,   quota: () => num('TUBEDESK_QUOTA_FREE', num('TUBEDESK_ACCOUNT_QUOTA', 300)) },
  creator: { id: 'creator', name: 'Creator', rank: 1, channels: 5,  seats: 1,  competitors: 15,  quota: () => num('TUBEDESK_QUOTA_CREATOR', 1500) },
  agency:  { id: 'agency',  name: 'Agency',  rank: 2, channels: 25, seats: 10, competitors: 100, quota: () => num('TUBEDESK_QUOTA_AGENCY', 5000) },
  // Managed is sold per channel: the quantity on the subscription is the number of channels.
  managed: { id: 'managed', name: 'Managed', rank: 3, channels: 1,  seats: 10, competitors: 100, quota: () => num('TUBEDESK_QUOTA_MANAGED', 5000), perChannel: true },
};
export const GRACE_DAYS = 7; // after a failed payment the paid plan keeps working this long while the customer fixes the card

/** The plan an account can use right now, given its billing state. */
export function effectivePlan(account, now = Date.now()) {
  const p = PLANS[account?.plan] || PLANS.free;
  if (p.id === 'free') return PLANS.free;
  const status = account.plan_status || 'active';
  if (status === 'active' || status === 'trialing') return p;
  if (status === 'past_due' && account.grace_until && now < account.grace_until) return p;
  return PLANS.free;
}
export function limitsOf(account, now = Date.now()) {
  const p = effectivePlan(account, now);
  const channels = p.perChannel ? Math.max(1, Number(account.plan_quantity || 1)) : p.channels;
  return { plan: p.id, planName: p.name, channels, seats: p.seats, competitors: p.competitors, quota: p.quota() };
}

// Routes that act on the customer's YouTube channel or cost ongoing quota: these need a paid plan.
// Undoing an edit is never blocked: a customer who downgrades can always put things back.
const PAID_ROUTES = [
  ['POST', /^\/bulk\/[^/]+\/apply$/, 'creator', 'Applying edits to your videos'],
  ['POST', /^\/packaging\/apply\//, 'creator', 'Applying edits to your videos'],
  ['POST', /^\/comments\/reply$/, 'creator', 'Replying to comments'],
  ['POST', /^\/ranks(\/check)?$/, 'creator', 'Tracking search rankings'],
  ['POST', /^\/autopilot\/(run|actions|evaluate)/, 'creator', 'Autopilot'],
  ['POST', /^\/channels\/[^/]+\/playlists/, 'creator', 'Managing playlists'],
  ['POST', /^\/portfolio\/weekly-summary$/, 'creator', 'The weekly summary'],
];
/** The plan a route needs, or null when every plan may use it. */
export function routeNeeds(method, pathname) {
  const p = String(pathname).replace(/\/+$/, '') || '/';
  for (const [m, re, plan, what] of PAID_ROUTES) if (m === method && re.test(p)) return { plan, what };
  return null;
}
export class PlanError extends Error {
  constructor(what, needs, upgradeUrl) {
    super(`${what} needs the ${PLANS[needs].name} plan. Upgrade at ${upgradeUrl}`);
    this.status = 402; this.needs = needs; this.upgrade = upgradeUrl;
  }
}
export function assertPlan(account, needs, what, upgradeUrl) {
  if (effectivePlan(account).rank < PLANS[needs].rank) throw new PlanError(what, needs, upgradeUrl);
}
