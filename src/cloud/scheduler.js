// Scheduled work in the hosted service. Each job walks the accounts one at a time and runs inside that account, so
// a failure in one account never stops the others and no job can touch two accounts at once.
import cron from 'node-cron';
import { runAs } from '../db.js';
import * as control from './control.js';
import { enforce } from './retention.js';

/** Run fn once inside every account. Returns { accounts, failed, errors }. */
export async function forEachAccount(job, fn) {
  const finish = control.recordRun(job);
  const out = { accounts: 0, failed: 0, errors: [] };
  for (const a of control.listAccounts()) {
    out.accounts++;
    try { await runAs(a.id, () => fn(a)); }
    catch (e) { out.failed++; out.errors.push(`${a.id}: ${e.message}`); console.error(`[${job}] ${a.id}:`, e.message); }
  }
  finish({ accounts: out.accounts, failed: out.failed, note: out.errors.slice(0, 3).join(' | ') });
  return out;
}

export const JOBS = {
  // refresh every connected channel and its tracked competitors (also what keeps stored data under 30 days old)
  snapshot: async () => { const { runDailySnapshot } = await import('../jobs/scheduler.js'); return forEachAccount('snapshot', () => runDailySnapshot({ log: () => {} })); },
  // the privacy policy's retention rules
  retention: async () => { const r = await forEachAccount('retention', () => enforce()); control.pruneSessions(); control.pruneOauth(); return r; },
};

const tasks = [];
export function startCloudScheduler() {
  const plan = [['snapshot', process.env.TUBEDESK_SNAPSHOT_CRON || '15 9 * * *'], ['retention', process.env.TUBEDESK_RETENTION_CRON || '45 8 * * *']];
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
