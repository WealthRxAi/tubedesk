// Google gives one YouTube API quota to the whole TubeDesk project, not to each customer. Each account has its own
// daily budget (yt_quota_limit, in its own ledger); this adds the platform-wide count so all accounts together stay
// under the project's quota, with a slice held back for calls that must not fail (a scheduled change, a revert).
import { quotaHooks, quotaDay, YouTubeError, msUntilQuotaReset } from '../youtube/client.js';
import * as control from './control.js';

export const platformLimit = () => Number(process.env.TUBEDESK_PLATFORM_QUOTA || 10000);
export const platformReserve = () => Number(process.env.TUBEDESK_PLATFORM_QUOTA_RESERVE || Math.round(platformLimit() * 0.1));

export function platformQuota() {
  const day = quotaDay();
  const u = control.quotaUsed(day);
  return { day, units: u.units, limit: platformLimit(), reserve: platformReserve(), exhausted: !!u.exhausted, remaining: u.exhausted ? 0 : Math.max(0, platformLimit() - u.units) };
}
export function installQuotaLedger() {
  quotaHooks.record = (day, units) => control.quotaAdd(day, units);
  quotaHooks.exhausted = day => control.quotaMarkExhausted(day);
  quotaHooks.check = (units, { essential = false } = {}) => {
    const q = platformQuota();
    const hours = Math.ceil(msUntilQuotaReset() / 3600_000);
    if (q.exhausted || q.units + units > q.limit - (essential ? 0 : q.reserve)) {
      throw new YouTubeError(`TubeDesk has used today's shared YouTube allowance. Fresh data is available again in about ${hours} h; everything already loaded still works.`, { status: 429, reason: 'quotaGuard' });
    }
  };
}

// ---------- the platform's own YouTube calls ----------
// The shared research index and the free public channel check call YouTube with the platform key and belong to no
// account. They never touch an account database: each call is counted here, in the platform ledger and in a daily
// budget of its own, so neither can eat the allowance customers' own requests need.
import { fetchRetry } from '../lib/http.js';
import { COST } from '../youtube/client.js';

export const BUDGETS = {
  research: () => Math.max(0, Number(process.env.TUBEDESK_RESEARCH_QUOTA ?? 1500) || 0),
  public_check: () => Math.max(0, Number(process.env.TUBEDESK_PUBLIC_CHECK_QUOTA ?? 500) || 0),
};
export function platformBudget(bucket) {
  const day = quotaDay(), limit = BUDGETS[bucket](), units = control.budgetUsed(day, bucket);
  return { day, bucket, units, limit, remaining: Math.max(0, limit - units) };
}
/** True when `units` more fit in this purpose's daily budget and in the platform's shared allowance. */
export function platformCanSpend(bucket, units) {
  const q = platformQuota();
  return platformBudget(bucket).remaining >= units && !q.exhausted && q.units + units <= q.limit - q.reserve;
}
/** A read of public YouTube data with the platform key, outside any account. Not cached here; callers keep what they need. */
export async function platformGet(endpoint, params, { bucket }) {
  if (!BUDGETS[bucket]) throw new Error(`unknown platform budget "${bucket}"`);
  const units = COST[endpoint] ?? 1;
  if (!platformCanSpend(bucket, units)) throw new YouTubeError(`Today's ${bucket} budget for YouTube data is used up.`, { status: 429, reason: 'quotaGuard', endpoint });
  const key = process.env.TUBEDESK_YT_API_KEY;
  if (!key) throw new YouTubeError('No platform YouTube key is configured.', { status: 503, reason: 'noApiKey' });
  const url = new URL(`${process.env.YT_API_BASE || 'https://www.googleapis.com/youtube/v3'}/${endpoint.split('.')[0]}`);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  url.searchParams.set('key', key);
  const day = quotaDay();
  // counted before the answer comes back: Google charges for a refused call too, and a crash must not hide a spend
  control.quotaAdd(day, units); control.budgetAdd(day, bucket, units);
  const res = await fetchRetry(url, { headers: { Accept: 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || 'error';
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') control.quotaMarkExhausted(day);
    throw new YouTubeError(body?.error?.message || `YouTube API error ${res.status}`, { status: res.status, reason, endpoint });
  }
  return body;
}
