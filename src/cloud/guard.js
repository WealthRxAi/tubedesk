// The rules every hosted API request passes, whether it comes from the web app or from an AI app's tool call:
// is the route offered at all (policy.js), does the account's plan include it (plans.js), is it within the plan's
// limits, and does it try to name a file on the server.
import { runAs, getSetting } from '../db.js';
import { allowed, carriesPath } from './policy.js';
import { routeNeeds, assertPlan, limitsOf, PLANS } from './plans.js';

export class ApiError extends Error { constructor(message, status, extra = {}) { super(message); this.status = status; Object.assign(this, extra); } }
export const upgradeUrl = () => `${(getSetting('public_base_url', '') || '').replace(/\/$/, '')}/?upgrade=1`;

const countCompetitors = accountId => runAs(accountId, async () => (await import('../services/channels.js')).listChannels('competitor').length);

/** Returns the body to pass on (possibly adjusted). Throws ApiError / PlanError when the request is refused. */
export async function hostedRules(account, method, pathname, body) {
  const p = String(pathname).replace(/\/+$/, '') || '/';
  if (!allowed(method, p)) throw new ApiError('Not available in hosted TubeDesk.', 404);
  const field = carriesPath(body);
  if (field) throw new ApiError(`"${field}" names a file on the server, which hosted TubeDesk does not accept.`, 400);
  const needs = routeNeeds(method, p);
  if (needs) assertPlan(account, needs.plan, needs.what, upgradeUrl());
  if (method === 'POST' && (p === '/channels' || /^\/competitors\/[^/]+$/.test(p))) {
    const limits = limitsOf(account);
    if (await countCompetitors(account.id) >= limits.competitors) {
      const next = Object.values(PLANS).find(x => x.competitors > limits.competitors);
      throw new ApiError(`The ${limits.planName} plan tracks up to ${limits.competitors} competitors.${next ? ` The ${next.name} plan tracks up to ${next.competitors}: ${upgradeUrl()}` : ''}`, 402, { upgrade: upgradeUrl() });
    }
  }
  if (method === 'POST' && p === '/channels') return { ...body, kind: 'competitor' }; // owned channels come only from Google sign-in
  return body;
}
