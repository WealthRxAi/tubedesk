// Service status, for the people who run TubeDesk (TUBEDESK_ADMIN_EMAILS). Everyone else is told the page does not
// exist, by the server: this file only draws what GET /api/admin/status returns, which is counts and no customer data.
import { h, fill, num, view, notice, problem, busy, loading, setTitle, api } from '../ui.js';

export const needsChannel = false;

const size = b => { b = Number(b || 0); const u = ['bytes', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; } return `${i ? b.toFixed(b >= 100 ? 0 : 1) : b} ${u[i]}`; };
const at = iso => { if (!iso) return 'never'; const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z'); return isNaN(d) ? 'never' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const CHECKS = { control_db: 'The accounts database cannot be written to', disk_space: 'The data disk is almost full', ffmpeg: 'The video tool (ffmpeg) is missing', whisper: 'The speech-to-text program or its model is missing', scheduler: 'Scheduled work has not run for more than a day' };
const JOBS = { snapshot: 'Daily channel refresh', retention: 'Old data clean-up', ideas: 'Daily ideas', backup: 'Nightly backup', watch: 'New upload watch', publish: 'Scheduled posts' };
const stat = (label, value, sub) => h('div', { class: 'card' }, h('span', { class: 'kind' }, label), h('strong', { class: 'figure' }, value), sub ? h('p', {}, sub) : null);

function backupNow() {
  const msg = h('div', {});
  const btn = h('button', { class: 'button small', type: 'button' }, 'Back up now');
  btn.addEventListener('click', busy(btn, async () => {
    try {
      const r = await api('/api/admin/backup', { method: 'POST', body: {} });
      fill(msg, notice(r.offsiteProblem || `Backup made with ${num(r.accounts)} account${r.accounts === 1 ? '' : 's'}.${r.offsite ? ' A copy is in your storage bucket.' : ''}`, r.offsiteProblem ? 'warn' : 'good'));
    } catch (e) { fill(msg, problem(e)); }
  }));
  return h('div', { class: 'gap' }, btn, msg);
}

const KINDS = { welcome: 'Welcome', paid_notice: 'Paid-plans notice', paid_reminder: 'Paid-plans reminder', day1: 'Day-1 nudge', day3: 'Day-3 nudge', weekly: 'Weekly summary' };
function emailCard(e) {
  if (!e) return null;
  const since = e.sinceStart;
  const value = !e.ready ? 'Off' : e.lastFailure && (!e.lastSentAt || e.lastFailure.at > e.lastSentAt) ? 'Failing' : 'Working';
  const sub = !e.ready ? 'TUBEDESK_RESEND_API_KEY is not set, so no email is sent.'
    : `Since the server started: ${num(since.sent)} sent, ${num(since.failed)} failed, ${num(since.skipped)} skipped. From ${e.from}.${e.lastFailure ? ` Last failure ${at(e.lastFailure.at)} (${e.lastFailure.kind}, ${e.lastFailure.reason}${e.lastFailure.error ? `, ${e.lastFailure.error}` : ''}).` : ''}`;
  return stat('Sending', value, sub);
}
function emailKinds(e) {
  if (!e?.byKind?.length) return h('p', { class: 'sub' }, 'No email has been marked as sent yet.');
  return h('ul', { class: 'runs' }, e.byKind.map(k => h('li', {},
    h('span', { class: 'what' }, KINDS[k.kind] || k.kind.replace(/_/g, ' ')),
    h('span', { class: 'when' }, `${num(k.accounts)} account${k.accounts === 1 ? '' : 's'}, last ${at(k.lastAt)}`))));
}
function emailTest() {
  const msg = h('div', {});
  const btn = h('button', { class: 'button small', type: 'button' }, 'Send a test email to me');
  btn.addEventListener('click', busy(btn, async () => {
    try {
      const r = await api('/api/admin/email-test', { method: 'POST', body: {} });
      fill(msg, notice(`Sent to ${r.to}. Resend message id: ${r.id || 'not given'}. Check that inbox (and Spam).`, 'good'));
    } catch (e) { fill(msg, problem(e)); }
  }));
  return h('div', { class: 'gap' }, btn, msg);
}

export default async function () {
  setTitle('Service status');
  fill(view, loading('Checking the service…'));
  let s;
  try { s = await api('/api/admin/status'); }
  catch (e) { fill(view, h('section', { class: 'view' }, h('h2', {}, 'Page not found'), notice(e.status === 404 ? 'There is nothing at this address.' : e.message, e.status === 404 ? '' : 'bad', h('a', { class: 'button small', href: '#/' }, 'Back to your channel')))); return; }
  const y = s.youtube, d = s.disk, b = s.backups;
  const share = y.unitsLimit ? Math.round((y.unitsUsed / y.unitsLimit) * 100) : 0;
  const plans = s.paid.byPlan.length ? s.paid.byPlan.map(p => `${p.count} ${p.name}`).join(', ') : 'No paid accounts yet';
  fill(view, h('section', { class: 'view admin' },
    h('h2', {}, 'Service status'),
    h('p', { class: 'sub' }, `Only you can see this page. Checked ${at(s.asOf)}.`),
    s.health.ok ? notice('Everything is running.', 'good') : notice(`Needs attention: ${s.health.failing.map(f => CHECKS[f] || f).join('. ')}.`, 'bad'),
    h('div', { class: 'today' },
      stat('Accounts', num(s.accounts.total), `Used in the last 7 days: ${num(s.accounts.activeLast7Days)}. New this week: ${num(s.accounts.newLast7Days)}.`),
      stat('Paid accounts', num(s.paid.total), plans),
      stat('YouTube allowance today', `${share}%`, `${num(y.unitsUsed)} of ${num(y.unitsLimit)} units used (Pacific day ${y.day}).${y.exhausted ? ' YouTube says today\'s allowance is used up.' : ''}`),
      stat('Disk', `${d.freePercent}% free`, `${size(d.freeBytes)} free of ${size(d.totalBytes)}. Customer data takes ${size(d.accountsBytes)}, backups ${size(d.backupsBytes)}.`),
      stat('Backups', b.on ? (b.lastAt ? at(b.lastAt) : 'None yet') : 'Off', b.on ? `${num(b.kept)} kept on the server${b.lastBytes ? `, the newest is ${size(b.lastBytes)}` : ''}. ${b.offsite ? 'A copy also goes to your storage bucket.' : 'No off-site copy is set up.'}` : 'Backups are switched off for this server.'),
    ),
    b.on ? backupNow() : null,
    h('h3', { class: 'gap' }, 'Email'),
    h('div', { class: 'today' }, emailCard(s.email)),
    emailKinds(s.email),
    s.email?.ready ? emailTest() : null,
    h('h2', { class: 'gap' }, 'From sign-up to regular use, last 30 days'),
    s.funnel?.steps?.length ? h('ul', { class: 'runs' }, s.funnel.steps.map(st => h('li', {}, h('span', { class: 'what' }, String(st.name).replace(/_/g, ' ')), h('span', { class: 'when' }, `${st.accounts.toLocaleString()} account${st.accounts === 1 ? '' : 's'}`)))) : h('p', { class: 'sub' }, 'No activity recorded yet.'),
    h('p', { class: 'sub' }, `Active in the last 7 days: ${(s.funnel?.activeLast7Days || 0).toLocaleString()} accounts. Counted by TubeDesk itself; no outside tracker is used.`),
    h('h3', { class: 'gap' }, 'Scheduled work'),
    s.jobs.length ? h('ul', { class: 'runs' }, s.jobs.map(j => h('li', {},
      h('span', { class: 'what' }, JOBS[j.job] || j.job),
      h('span', { class: `pill ${j.ok ? 'good' : j.finishedAt ? 'bad' : 'mid'}` }, j.ok ? 'Worked' : j.finishedAt ? `${num(j.failed)} failed` : 'Running or cut off'),
      h('span', { class: 'when' }, `${at(j.startedAt)}${j.accounts !== null && j.accounts !== undefined ? `, ${num(j.accounts)} account${j.accounts === 1 ? '' : 's'}` : ''}`),
    ))) : h('p', { class: 'sub' }, 'Nothing has run yet. The first jobs run within a day of the server starting.'),
  ));
}
