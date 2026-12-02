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
