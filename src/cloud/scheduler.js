// Scheduled work in the hosted service. Each job walks the accounts one at a time and runs inside that account, so
// a failure in one account never stops the others and no job can touch two accounts at once.
import cron from 'node-cron';
import { runAs } from '../db.js';
import * as control from './control.js';
import { enforce } from './retention.js';
import { limitsOf, effectivePlan, hostedPublishOn } from './plans.js';

/** Run fn once inside every account. Returns { accounts, failed, errors }. */
export async function forEachAccount(job, fn, { quiet = false } = {}) {
  const finish = quiet ? () => {} : control.recordRun(job); // frequent jobs are not logged run by run
  const out = { accounts: 0, failed: 0, errors: [] };
  for (const a of control.listAccounts()) {
    out.accounts++;
    try { await runAs(a.id, () => fn(a)); }
    catch (e) { out.failed++; out.errors.push(`${a.id}: ${e.message}`); console.error(`[${job}] ${a.id}:`, e.message); }
  }
  finish({ accounts: out.accounts, failed: out.failed, note: out.errors.slice(0, 3).join(' | ') });
  return out;
}

/** The owned channels an account's plan covers: the first ones it connected. */
export const includedChannels = a => control.accountChannels(a.id).slice(0, limitsOf(a).channels);

export const JOBS = {
  // refresh every connected channel and its tracked competitors (also what keeps stored data under 30 days old)
  // After a downgrade only the channels the plan includes keep refreshing (the ones connected first); the rest stay
  // readable until the 30-day rule removes their stored data.
  snapshot: async () => {
    const { runDailySnapshot } = await import('../jobs/scheduler.js');
    return forEachAccount('snapshot', a => runDailySnapshot({ log: () => {}, only: new Set(includedChannels(a)) }));
  },
  // New uploads on paid plans are watched through their first days (a few YouTube units each pass, from the account's own budget).
  watch: async () => {
    const { watchTick } = await import('../services/radar.js');
    return forEachAccount('watch', a => (effectivePlan(a).rank > 0 ? watchTick() : null), { quiet: true });
  },
  // A fresh idea list each day, only when the server has its own AI and the account's plan has AI budget left.
  ideas: async () => {
    const [{ runDaily }, { aiAvailable }] = await Promise.all([import('../services/ideas.js'), import('../services/radar.js')]);
    return forEachAccount('ideas', async a => {
      if (effectivePlan(a).rank === 0 || !aiAvailable()) return;
      for (const id of includedChannels(a)) await runDaily(id, { notifyPhone: false });
    });
  },
  // Shorts the customer scheduled: upload when their time comes. Only when posting from the server is switched on.
  publish: async () => {
    if (!hostedPublishOn()) return { accounts: 0, failed: 0, errors: [] };
    const { processQueue } = await import('../services/clips.js');
    return forEachAccount('publish', a => (effectivePlan(a).rank > 0 ? processQueue() : null), { quiet: true });
  },
  // The shared research index: public YouTube data on the platform's own budget, for no account in particular.
  // Switched off (the default) it only deletes what is older than YouTube's 30-day rule allows.
  research: async () => {
    const { crawl } = await import('./research.js');
    const finish = control.recordRun('research');
    try { const r = await crawl({ log: console.log }); finish({ accounts: 0, failed: 0, note: JSON.stringify(r).slice(0, 400) }); return { accounts: 0, failed: 0, errors: [], ...r }; }
    catch (e) { finish({ accounts: 0, failed: 1, note: e.message }); throw e; }
  },
  // A/B tests: each running test moves on by at most one step (one switch a day). Safe to run every hour, and
  // { now } lets a test drive the clock. An account whose plan ended gets its originals put back.
  abtests: async ({ now = Date.now() } = {}) => {
    const { tick } = await import('../services/abtests.js');
    return forEachAccount('abtests', a => tick({ now, paid: effectivePlan(a).rank > 0 }), { quiet: true });
  },
  // the privacy policy's retention rules
  retention: async () => {
    const [{ pruneEvents }, { pruneLimits }, { sweepExports }] = await Promise.all([import('./events.js'), import('./limits.js'), import('./export.js')]);
    const r = await forEachAccount('retention', () => { sweepExports(); return enforce(); });
    control.pruneSessions(); control.pruneOauth();
    pruneEvents(); pruneLimits(); // product events are kept 13 months
    return r;
  },
  // Product emails: the day-1 and day-3 nudges and the weekly summary (email.js decides who is due; at most one each run).
  emails: async ({ now = Date.now() } = {}) => {
    const { lifecycleFor } = await import('./email.js');
    const out = { accounts: 0, failed: 0, errors: [], sent: 0 };
    const finish = control.recordRun('emails');
    for (const a of control.listAccounts()) {
      out.accounts++;
      try { const r = await lifecycleFor(a, { now }); if (r?.sent) out.sent++; }
      catch (e) { out.failed++; out.errors.push(`${a.id}: ${e.message}`); console.error('[emails]', a.id, e.message); }
    }
    finish({ accounts: out.accounts, failed: out.failed, note: `${out.sent} sent` });
    return out;
  },
};

const tasks = [];
export function startCloudScheduler() {
  const plan = [['snapshot', process.env.TUBEDESK_SNAPSHOT_CRON || '15 9 * * *'], ['retention', process.env.TUBEDESK_RETENTION_CRON || '45 8 * * *'],
    ['ideas', process.env.TUBEDESK_IDEAS_CRON || '30 10 * * *'], ['research', process.env.TUBEDESK_RESEARCH_CRON || '20 11 * * *'], ['emails', process.env.TUBEDESK_EMAILS_CRON || '5 15 * * *'], ['abtests', process.env.TUBEDESK_ABTESTS_CRON || '7 * * * *'], ['watch', process.env.TUBEDESK_WATCH_CRON || '*/30 * * * *'],
    ...(hostedPublishOn() ? [['publish', '*/5 * * * *']] : [])];
  for (const [name, expr] of plan) {
    let running = false;
    tasks.push(cron.schedule(expr, async () => {
      if (running) return; running = true;
      try { const r = await JOBS[name](); console.log(`[${name}]`, { accounts: r.accounts, failed: r.failed }); }
      catch (e) { console.error(`[${name}]`, e.message); }
      finally { running = false; }
    }, { timezone: 'UTC' }));
  }
  console.log('[scheduler] hosted jobs:', plan.map(([n, e]) => `${n} "${e}" UTC`).join(', '));
}
export function stopCloudScheduler() { for (const t of tasks.splice(0)) t.stop(); }
