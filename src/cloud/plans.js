// Plans: what each one includes and what it costs in limits. Research and everything that only reads is free on every
// plan. Paying unlocks what acts on the channel for you (applying edits, replying to comments, rank tracking) and more
// channels. One place decides, and the API guard, the AI connector and the web app all ask it.
const num = (name, fallback) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : fallback; };

export const PLANS = {
  free:    { id: 'free',    name: 'Free',    rank: 0, channels: 1,  seats: 1,  competitors: 3,   quota: () => num('TUBEDESK_QUOTA_FREE', num('TUBEDESK_ACCOUNT_QUOTA', 300)), media: [0, 0, 0, 0] },
  creator: { id: 'creator', name: 'Creator', rank: 1, channels: 5,  seats: 1,  competitors: 15,  quota: () => num('TUBEDESK_QUOTA_CREATOR', 1500), media: [2048, 6144, 20, 150] },
  agency:  { id: 'agency',  name: 'Agency',  rank: 2, channels: 25, seats: 10, competitors: 100, quota: () => num('TUBEDESK_QUOTA_AGENCY', 5000), media: [4096, 30720, 100, 600] },
  // Managed is sold per channel: the quantity on the subscription is the number of channels.
  managed: { id: 'managed', name: 'Managed', rank: 3, channels: 1,  seats: 10, competitors: 100, quota: () => num('TUBEDESK_QUOTA_MANAGED', 5000), media: [4096, 30720, 100, 600], perChannel: true },
};
// media: [largest single upload in MB, total stored uploads in MB, videos cut into Shorts per month, AI calls per month].
// These cost server time and disk, so every plan has a ceiling. The whole server can also lower the upload size.
const mediaOf = p => ({
  uploadMb: Math.min(p.media[0], num('TUBEDESK_UPLOAD_MAX_MB', Infinity)), storageMb: p.media[1],
  shortsPerMonth: num(`TUBEDESK_SHORTS_${p.id.toUpperCase()}`, p.media[2]), aiPerMonth: num(`TUBEDESK_AI_${p.id.toUpperCase()}`, p.media[3]),
});
/** Whether posting to YouTube from the server is switched on. Off until YouTube grants a larger daily allowance: one upload costs 1,600 units. */
export const hostedPublishOn = () => process.env.TUBEDESK_HOSTED_PUBLISH === '1';
export const GRACE_DAYS = 7; // after a failed payment the paid plan keeps working this long while the customer fixes the card

/**
 * Free launch mode (TUBEDESK_LAUNCH_PLAN=creator): every account gets the Creator plan's features and limits with no
 * payment. Accounts already paying for Agency or Managed keep their higher plan. Every cost and quota limit of the
 * plan still applies.
 */
/** When paid plans open (TUBEDESK_PAID_FROM, an ISO date-time), or null when no date is set. */
export function paidFrom() { const t = Date.parse((process.env.TUBEDESK_PAID_FROM || '').trim()); return Number.isFinite(t) ? t : null; }
const dateEnv = name => { const t = Date.parse((process.env[name] || '').trim()); return Number.isFinite(t) ? t : null; };
/**
 * Late joiners: accounts made at or after TUBEDESK_LATE_JOINERS_FROM have a shorter free launch, ending at
 * TUBEDESK_LATE_PAID_FROM. The site and the terms say so before they sign up. Accounts made earlier keep
 * TUBEDESK_PAID_FROM and the 30 days' notice they were promised. Both settings or neither; the earlier date only.
 */
export function latePaidFrom() {
  const from = dateEnv('TUBEDESK_LATE_JOINERS_FROM'), at = dateEnv('TUBEDESK_LATE_PAID_FROM'), p = paidFrom();
  return from !== null && at !== null && p !== null && at < p ? { from, at } : null;
}
/** When paid plans open for this account: the late joiners' date for accounts made from its cut-off, otherwise paidFrom(). */
export function paidFromFor(account) {
  const p = paidFrom(), late = latePaidFrom();
  if (!account || !late) return p;
  const c = Date.parse(account.created_at || '');
  return Number.isFinite(c) && c >= late.from ? late.at : p;
}
/** Free launch, for the whole server (no account) or for one account (its own paid date). */
export const launchFree = (now = Date.now(), account = null) => {
  if ((process.env.TUBEDESK_LAUNCH_PLAN || '').trim().toLowerCase() !== 'creator') return false;
  const p = account ? paidFromFor(account) : paidFrom();
  return !(p !== null && now >= p); // free launch ends by itself on the paid date
};
export const LAUNCH_NOTE = 'When paid plans open, everyone who joined free gets 30 days\' notice and a founding-member discount.';
/** Founding members joined before paid plans opened. They keep the Creator plan at the founding price for as long as they stay subscribed. */
export const FOUNDING = { percentOff: 33.34, creatorMonth: '$6', creatorYear: '$52.66' };
export function foundingMember(account) {
  const p = paidFrom(), c = Date.parse(account?.created_at || '');
  return p !== null && Number.isFinite(c) && c < p;
}
const longDate = t => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });
/** The sentence that tells a free-launch account what happens next: the date once one is set, the promise before that. */
export function launchNote(account = null) {
  const p = paidFromFor(account);
  if (p === null) return LAUNCH_NOTE;
  return `Paid plans open on ${longDate(p)}. Creator will be $9 a month. As a founding member you keep it at ${FOUNDING.creatorMonth} a month (or ${FOUNDING.creatorYear} a year) for as long as you stay subscribed. Research and your channel report stay free.`;
}

function paidPlan(account, now) {
  const p = PLANS[account?.plan] || PLANS.free;
  if (p.id === 'free') return PLANS.free;
  const status = account.plan_status || 'active';
  if (status === 'active' || status === 'trialing') return p;
  if (status === 'past_due' && account.grace_until && now < account.grace_until) return p;
  return PLANS.free;
}
/** The plan an account can use right now, given its billing state (and free launch mode). */
export function effectivePlan(account, now = Date.now()) {
  const p = paidPlan(account, now);
  return launchFree(now, account) && p.rank < PLANS.creator.rank ? PLANS.creator : p;
}
export function limitsOf(account, now = Date.now()) {
  const p = effectivePlan(account, now);
  const channels = p.perChannel ? Math.max(1, Number(account.plan_quantity || 1)) : p.channels;
  return { plan: p.id, planName: p.name, channels, seats: p.seats, competitors: p.competitors, quota: p.quota(), ...mediaOf(p) };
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
  ['PUT', /^\/uploads$/, 'creator', 'Uploading a video to cut into Shorts'],
  ['POST', /^\/shorts\/(make|clip)\//, 'creator', 'Cutting Shorts'],
  ['POST', /^\/transcripts\//, 'creator', 'Transcribing a video'],
  ['POST', /^\/media\/thumbnails$/, 'creator', 'Making thumbnails'],
  ['POST', /^\/packaging\/thumbnail\/set$/, 'creator', 'Changing a thumbnail on YouTube'],
  // putting the earlier thumbnail back is an undo: never blocked by plan
  ['POST', /^\/tests$/, 'creator', 'Running A/B tests'], // stopping a test is never blocked: it puts the original back
  ['POST', /^\/videos\/[^/]+\/chapters\/suggest$/, 'creator', 'Chapter suggestions'],
];
/** The plan a route needs, or null when every plan may use it. */
export function routeNeeds(method, pathname) {
  const p = (String(pathname).replace(/\/+$/, '') || '/').toLowerCase();
  for (const [m, re, plan, what] of PAID_ROUTES) if (m === method && re.test(p)) return { plan, what };
  return null;
}
/** List prices, the same ones the site, the emails and the plan screen show. */
export const PRICES = { creator: { month: '$9', year: '$79' }, agency: { month: '$49' }, managed: { month: '$199' } };
/** One plain sentence on what a plan adds and what it costs this account: shown where a feature needs that plan. */
export function planAdds(needs, account) {
  if (needs === 'creator') {
    const price = foundingMember(account) ? `${FOUNDING.creatorMonth} a month at your founding price` : `${PRICES.creator.month} a month or ${PRICES.creator.year} a year`;
    return `Creator adds fixes on YouTube with undo, A/B title tests, comment replies, rank tracking, Shorts and thumbnails, and up to ${PLANS.creator.channels} channels, for ${price}.`;
  }
  if (needs === 'agency') return `Agency adds up to ${PLANS.agency.channels} channels, ${PLANS.agency.seats} team seats and ${PLANS.agency.competitors} tracked competitors, for ${PRICES.agency.month} a month.`;
  return '';
}
export class PlanError extends Error {
  constructor(what, needs, upgradeUrl, account = null) {
    super(`${what} needs the ${PLANS[needs].name} plan. Upgrade at ${upgradeUrl}`);
    this.status = 402; this.needs = needs; this.upgrade = upgradeUrl; this.adds = planAdds(needs, account);
  }
}
export function assertPlan(account, needs, what, upgradeUrl) {
  if (effectivePlan(account).rank < PLANS[needs].rank) throw new PlanError(what, needs, upgradeUrl, account);
}
