// The rules every hosted API request passes, whether it comes from the web app or from an AI app's tool call:
// is the route offered at all (policy.js), does the account's plan include it (plans.js), is it within the plan's
// limits, and does it try to name a file on the server.
import { runAs, getSetting } from '../db.js';
import { allowed, carriesPath, canon } from './policy.js';
import path from 'node:path';
import { routeNeeds, assertPlan, limitsOf, PLANS, hostedPublishOn } from './plans.js';
import * as control from './control.js';
import { assertOn, featureOf, hit } from './limits.js';

export class ApiError extends Error { constructor(message, status, extra = {}) { super(message); this.status = status; Object.assign(this, extra); } }
export const upgradeUrl = () => `${(getSetting('public_base_url', '') || '').replace(/\/$/, '')}/?upgrade=1`;

const countCompetitors = accountId => runAs(accountId, async () => (await import('../services/channels.js')).listChannels('competitor').length);

/** Returns the body to pass on (possibly adjusted). Throws ApiError / PlanError when the request is refused. */
export async function hostedRules(account, method, pathname, body) {
  const p = canon(pathname); // lower case: ids inside it are only compared, never passed on
  if (!allowed(method, p)) throw new ApiError('Not available in hosted TubeDesk.', 404);
  const feature = featureOf(method, p);
  if (feature) assertOn(feature); // the kill switch (TUBEDESK_OFF): 503 with a plain message
  const field = carriesPath(body);
  if (field) throw new ApiError(`"${field}" names a file on the server, which hosted TubeDesk does not accept.`, 400);
  const needs = routeNeeds(method, p);
  if (needs) assertPlan(account, needs.plan, needs.what, upgradeUrl());
  if (method === 'POST' && (p === '/channels' || p === '/ext/track' || /^\/competitors\/[^/]+$/.test(p))) {
    const limits = limitsOf(account);
    if (await countCompetitors(account.id) >= limits.competitors) {
      const next = Object.values(PLANS).find(x => x.competitors > limits.competitors);
      throw new ApiError(`The ${limits.planName} plan tracks up to ${limits.competitors} competitors.${next ? ` The ${next.name} plan tracks up to ${next.competitors}: ${upgradeUrl()}` : ''}`, 402, { upgrade: upgradeUrl() });
    }
  }
  if (method === 'POST' && p === '/channels') return { ...body, kind: 'competitor' }; // owned channels come only from Google sign-in
  if (method === 'POST') return mediaRules(account, p, body || {});
  return body;
}

// Routes that work with files. The caller never names one (carriesPath already refused that): the account's own
// uploaded source file, or an image TubeDesk made for this account, is filled in here.
async function mediaRules(account, p, body) {
  const limits = limitsOf(account);
  if (/^\/shorts\/make\//.test(p)) {
    const used = control.usageGet(account.id, 'shorts');
    if (used >= limits.shortsPerMonth) throw new ApiError(`You have cut Shorts from ${used} video${used === 1 ? '' : 's'} this month, which is what the ${limits.planName} plan includes. The count starts again on the 1st.`, 402, { upgrade: upgradeUrl() });
    hit(account.id, 'shorts_jobs'); // a daily ceiling on top of the plan's monthly count: 429 with Retry-After
    const { autoPublish: _a, ...rest } = body; // nothing is posted without the customer choosing to
    return rest;
  }
  if (/^\/shorts\/clip\/[^/]+\/(schedule|publish-now)$/.test(p) && !hostedPublishOn()) {
    throw new ApiError('Posting straight to YouTube from TubeDesk is not switched on yet. Download the Short and upload it in YouTube Studio or the YouTube app.', 409);
  }
  if (p === '/media/thumbnails') {
    if (!body.videoId) throw new ApiError('Say which video the thumbnails are for (videoId).', 400);
    const file = await runAs(account.id, async () => (await import('./uploads.js')).sourceFor(body.videoId));
    if (!file) throw new ApiError('Upload the original video file for this video first.', 400);
    const headlines = (Array.isArray(body.headlines) ? body.headlines : []).map(h => String(h).trim().slice(0, 60)).filter(Boolean).slice(0, 3);
    const styles = (Array.isArray(body.styles) ? body.styles : []).map(String).slice(0, 3);
    return { file, title: String(body.title || '').slice(0, 200), headlines, ...(styles.length ? { styles } : {}), frames: Math.max(1, Math.min(4, Number(body.frames) || 3)), max: 12 };
  }
  if (p === '/packaging/thumbnail/restore') {
    const imagePath = await runAs(account.id, async () => (await import('../services/packaging.js')).previousThumbnail(String(body.videoId || '')));
    if (!imagePath) throw new ApiError('TubeDesk has no copy of the earlier thumbnail for this video. You can upload the old image again in YouTube Studio.', 404);
    return { channelId: body.channelId, videoId: body.videoId, imagePath, restore: true };
  }
  if (p === '/packaging/thumbnail/set') {
    const imagePath = await runAs(account.id, async () => {
      const { getSet } = await import('../services/thumbs.js'); const { dataDir } = await import('../db.js');
      const f = getSet(String(body.setId || ''))?.candidates?.[Number(body.n)]?.file;
      return f && path.resolve(f).startsWith(path.resolve(dataDir()) + path.sep) ? path.resolve(f) : null;
    });
    if (!imagePath) throw new ApiError('Choose one of the thumbnails TubeDesk made (setId and n).', 400);
    return { channelId: body.channelId, videoId: body.videoId, imagePath };
  }
  return body;
}
