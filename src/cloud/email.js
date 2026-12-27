// Email, sent through Resend's REST API with fetch (no package). Needs TUBEDESK_RESEND_API_KEY; without it every
// email is skipped quietly and counted, so the service runs the same before email is set up.
// Two kinds of email:
//   - account emails (a team invite): sent because someone did something, no unsubscribe link
//   - product emails (welcome, the day-1 and day-3 nudges, the weekly summary): each has a one-click unsubscribe
//     link, the List-Unsubscribe headers mail apps use for their own button, and our postal address.
// What was sent is remembered in the control database, so nothing is sent twice.
import { getSetting, runAs } from '../db.js';
import { sign, verify } from '../lib/secretbox.js';
import * as control from './control.js';
import { hasEvent } from './events.js';
import { paidFromFor, FOUNDING, PRICES, PLANS } from './plans.js';
import { adminEmails } from './config.js';

const cdb = control.control;
cdb.exec(`
CREATE TABLE IF NOT EXISTS email_prefs (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  email_opt_out INTEGER NOT NULL DEFAULT 0,
  changed_at TEXT
);
CREATE TABLE IF NOT EXISTS email_contact (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  email TEXT NOT NULL,             -- where account emails go when the sign-in address cannot get mail
  changed_at TEXT
);
CREATE TABLE IF NOT EXISTS email_sent (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,              -- welcome | day1 | day3 | weekly
  sent_at TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (account_id, kind)
);
CREATE TABLE IF NOT EXISTS email_meta (key TEXT PRIMARY KEY, value TEXT); -- one-time fixes that have run
`);

export const POSTAL_ADDRESS = 'LLCreativity LLC, 11185 Egeria Dr, Odessa, Florida 33556';
const env = n => (process.env[n] || '').trim();
const API = () => (env('RESEND_API_BASE') || 'https://api.resend.com').replace(/\/$/, '');
const from = () => env('TUBEDESK_EMAIL_FROM') || 'TubeDesk <support@gettubedesk.com>';
const publicUrl = () => (getSetting('public_base_url', '') || '').replace(/\/$/, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const validEmail = e => typeof e === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200;

const stats = { sent: 0, skipped: 0, failed: 0, lastSentAt: null, lastFailure: null };
// A YouTube Brand Account signs in with a made-up address at pages.plusgoogle.com that does not receive mail.
export const isRelayAddress = e => /@pages\.plusgoogle\.com$/i.test(String(e || '').trim());
export function contactEmail(accountId) { return cdb.prepare('SELECT email FROM email_contact WHERE account_id = ?').get(accountId)?.email || null; }
/** Set (or, with an empty value, clear) the address account emails go to. Returns the address, null when cleared, or false when it is not a usable address. */
export function setContactEmail(accountId, email) {
  const e = String(email ?? '').trim().toLowerCase();
  if (!e) { cdb.prepare('DELETE FROM email_contact WHERE account_id = ?').run(accountId); return null; }
  if (!validEmail(e) || isRelayAddress(e)) return false;
  cdb.prepare('INSERT INTO email_contact (account_id, email, changed_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET email = excluded.email, changed_at = excluded.changed_at').run(accountId, e, new Date().toISOString());
  return e;
}
/** Where this account's emails go: the address the person gave, else the sign-in address if it can get mail, else null. */
export function mailTo(account) {
  if (!account) return null;
  const given = contactEmail(account.id);
  if (given) return given;
  return validEmail(account.email) && !isRelayAddress(account.email) ? account.email : null;
}
export const emailReady = () => !!env('TUBEDESK_RESEND_API_KEY');
export const emailStats = () => ({ ...stats, ready: emailReady() });

/**
 * Send one email. Returns { sent: true, id } | { skipped: reason } | { failed: reason }. Never throws: a mail problem
 * must not break a sign-in or an invite.
 */
export async function sendEmail({ to, subject, text, html = null, kind = 'other', headers = null }) {
  if (!emailReady()) { stats.skipped++; return { skipped: 'no email key' }; }
  if (!validEmail(to)) { stats.skipped++; return { skipped: 'no valid address' }; }
  try {
    const res = await fetch(`${API()}/emails`, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${env('TUBEDESK_RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: from(), to: [to], subject: String(subject).slice(0, 200), text, ...(html ? { html } : {}), ...(headers ? { headers } : {}), tags: [{ name: 'kind', value: String(kind).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) }] }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { stats.failed++; stats.lastFailure = { at: new Date().toISOString(), kind, reason: `status ${res.status}`, error: typeof j?.name === 'string' ? j.name.slice(0, 60) : null }; console.error('[email]', kind, 'failed with status', res.status); return { failed: `status ${res.status}` }; }
    stats.sent++; stats.lastSentAt = new Date().toISOString();
    return { sent: true, id: j.id || null };
  } catch (e) { stats.failed++; stats.lastFailure = { at: new Date().toISOString(), kind, reason: 'unreachable', error: e?.name || null }; console.error('[email]', kind, 'could not be sent:', e.name); return { failed: 'unreachable' }; }
}

/**
 * For the owner's status page: is email set up, what has this server sent since it started, and how many accounts
 * have each kind of email marked as sent. Counts only: no addresses, no message text.
 */
export function emailSummary() {
  const byKind = cdb.prepare('SELECT kind, COUNT(*) AS accounts, MAX(sent_at) AS last_at FROM email_sent GROUP BY kind ORDER BY kind').all()
    .map(r => ({ kind: r.kind, accounts: r.accounts, lastAt: r.last_at }));
  const optedOutCount = cdb.prepare('SELECT COUNT(*) AS n FROM email_prefs WHERE email_opt_out = 1').get().n;
  return { ready: emailReady(), from: from(), sinceStart: { sent: stats.sent, skipped: stats.skipped, failed: stats.failed }, lastSentAt: stats.lastSentAt, lastFailure: stats.lastFailure, byKind, optedOut: optedOutCount };
}

/**
 * The owner's "send a test email to me" button: one plain account email to the given address, so the owner can see
 * that sending works end to end and read Resend's message id. Not marked as sent anywhere; never to anyone else.
 */
export function sendTestEmail(to, { name = '' } = {}) {
  const when = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' });
  const body = compose({
    greeting: greeting({ name }),
    lines: [`This is a test email from your TubeDesk server, sent ${when} (New York time) from the Service status page.`, `If it arrived, account emails, the welcome email and the paid-plans notice can reach people too. They are sent from ${from()}.`],
    footer: [POSTAL_ADDRESS],
  });
  return sendEmail({ to, subject: 'TubeDesk test email: sending works', text: body.text, html: body.html, kind: 'admin_test' });
}

// ---------- unsubscribe ----------
export const unsubscribeToken = accountId => `${accountId}.${sign('unsub:' + accountId)}`;
export const unsubscribeUrl = accountId => `${publicUrl()}/email/unsubscribe?t=${encodeURIComponent(unsubscribeToken(accountId))}`;
/** The account a link's token belongs to, or null. */
export function readUnsubscribeToken(t) {
  const [id, mac] = String(t || '').split('.');
  return id && mac && id.length < 80 && verify('unsub:' + id, mac) ? id : null;
}
export function optedOut(accountId) { return !!cdb.prepare('SELECT email_opt_out o FROM email_prefs WHERE account_id = ?').get(accountId)?.o; }
/** Returns false when the account no longer exists. */
export function setOptOut(accountId, out = true) {
  if (!control.getAccount(accountId)) return false;
  cdb.prepare('INSERT INTO email_prefs (account_id, email_opt_out, changed_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET email_opt_out = excluded.email_opt_out, changed_at = excluded.changed_at').run(accountId, out ? 1 : 0, new Date().toISOString());
  return true;
}

// ---------- sent markers ----------
const sentRow = (accountId, kind) => cdb.prepare('SELECT sent_at, n FROM email_sent WHERE account_id = ? AND kind = ?').get(accountId, kind) || null;
/** Claim the right to send (before sending, so two runs at once cannot both send). False when already claimed. */
/** Marks kind as sent before sending, so two runs cannot both send it. Returns false when it is not due, else a release(). */
function claim(accountId, kind, { now = Date.now(), repeatAfterMs = null } = {}) {
  return cdb.transaction(() => {
    const row = sentRow(accountId, kind);
    if (row && (repeatAfterMs === null || now - Date.parse(row.sent_at) < repeatAfterMs)) return false;
    cdb.prepare('INSERT INTO email_sent (account_id, kind, sent_at) VALUES (?, ?, ?) ON CONFLICT(account_id, kind) DO UPDATE SET sent_at = excluded.sent_at, n = n + 1').run(accountId, kind, new Date(now).toISOString());
    // a send that did not go out puts the marker back as it was, so the email is tried again on the next run
    return () => row
      ? cdb.prepare('UPDATE email_sent SET sent_at = ?, n = ? WHERE account_id = ? AND kind = ?').run(row.sent_at, row.n, accountId, kind)
      : cdb.prepare('DELETE FROM email_sent WHERE account_id = ? AND kind = ?').run(accountId, kind);
  })();
}
async function sendClaimed(release, message) {
  const r = await sendEmail(message);
  if (!r.sent) release();
  return r;
}
/**
 * One-time fix: before gettubedesk.com was verified for sending (15 Dec 2026) every send failed but was still marked
 * as sent, so the paid-plans notice never reached anyone. Clears those markers once. Returns how many were cleared.
 */
export function releaseUndeliveredNotices({ before = '2026-12-15T21:00:00.000Z' } = {}) {
  return cdb.transaction(() => {
    if (cdb.prepare("SELECT 1 FROM email_meta WHERE key = 'released_undelivered_notices'").get()) return 0;
    const n = cdb.prepare("DELETE FROM email_sent WHERE kind = 'paid_notice' AND sent_at < ?").run(before).changes;
    cdb.prepare("INSERT INTO email_meta (key, value) VALUES ('released_undelivered_notices', ?)").run(new Date().toISOString());
    return n;
  })();
}
export const emailsSent = accountId => cdb.prepare('SELECT kind, sent_at, n FROM email_sent WHERE account_id = ? ORDER BY kind').all(accountId);

// ---------- writing ----------
/** Plain text and simple HTML from short paragraphs and one optional button. */
function compose({ greeting, lines, button = null, footer }) {
  const text = [greeting, ...lines, button ? `${button.label}: ${button.url}` : null, '', ...footer].filter(l => l !== null && l !== undefined).join('\n\n').replace(/\n{3,}/g, '\n\n');
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#14181f;max-width:520px;margin:0 auto;padding:24px">`
    + [greeting, ...lines].filter(Boolean).map(l => `<p>${esc(l)}</p>`).join('')
    + (button ? `<p><a href="${esc(button.url)}" style="display:inline-block;background:#1d4ed8;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:600">${esc(button.label)}</a></p>` : '')
    + `<p style="color:#5b6472;font-size:13px;margin-top:28px">${footer.map(esc).join('<br>')}</p></body></html>`;
  return { text, html };
}
// A Brand Account signs in under the channel's name ("The Unseen Map"), not a person's, so greet it plainly.
const NOT_A_NAME = new Set(['the', 'a', 'an', 'my', 'our', 'your']);
/**
 * The first line of every email: "Hi <first name>," when the name looks like a person's, else "Hi there,". A Brand
 * Account's relay address, an article ("The ...", "A ..."), a handle ("@...") or a word that does not start with a
 * letter ("2Minute Recipes") is never used as a first name.
 */
export function greeting({ name = '', email = '' } = {}) {
  const first = isRelayAddress(email) ? '' : String(name || '').trim().split(/\s+/)[0] || '';
  const person = first && /^\p{L}/u.test(first) && !NOT_A_NAME.has(first.toLowerCase());
  return `Hi ${person ? first : 'there'},`;
}
const hello = account => greeting({ name: account.name, email: account.email });

/**
 * A product email to the account's owner: skipped when they unsubscribed, when it was already sent, or when there
 * is no address. kind is the sent marker (welcome, day1, day3, weekly).
 */
export async function sendProductEmail(account, kind, { subject, lines, button = null }, { now = Date.now(), repeatAfterMs = null } = {}) {
  const to = mailTo(account);
  if (!to) return { skipped: 'no valid address' };
  if (optedOut(account.id)) return { skipped: 'unsubscribed' };
  if (!emailReady()) { stats.skipped++; return { skipped: 'no email key' }; } // not marked as sent: it goes out once email is set up, if still due
  const release = claim(account.id, kind, { now, repeatAfterMs });
  if (!release) return { skipped: 'already sent' };
  const unsub = unsubscribeUrl(account.id);
  const footerText = [`You get this because you have a TubeDesk account. Unsubscribe: ${unsub}`, POSTAL_ADDRESS];
  const body = compose({ greeting: hello(account), lines, button, footer: footerText });
  const html = body.html.replace(esc(footerText[0]), `You get this because you have a TubeDesk account. <a href="${esc(unsub)}" style="color:#5b6472">Unsubscribe</a>`);
  return sendClaimed(release, { to, subject, text: body.text, html, kind, headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
}

export function sendWelcome(account, opts) {
  return sendProductEmail(account, 'welcome', {
    subject: 'Welcome to TubeDesk',
    lines: ['Your account is ready. TubeDesk reads your channel and shows you three things: how it is doing, what to fix first, and what to make next.', 'Nothing changes on YouTube unless you say so, and every change can be seen under Recent changes.'],
    button: { label: 'Open TubeDesk', url: `${publicUrl()}/` },
  }, opts);
}
/** An account email: no unsubscribe link, because it is sent only when an owner invites this address. */
export function sendTeamInvite(owner, toEmail) {
  const who = owner.name || owner.email || 'A TubeDesk user';
  const url = `${publicUrl()}/`;
  const body = compose({
    greeting: 'Hi,',
    lines: [`${who} invited you to work on their TubeDesk account.`, `To join, sign in with Google using this email address (${toEmail}). If you did not expect this, you can ignore this email and nothing happens.`],
    button: { label: 'Sign in to TubeDesk', url }, footer: [POSTAL_ADDRESS],
  });
  return sendEmail({ to: toEmail, subject: `${who} invited you to their TubeDesk account`, text: body.text, html: body.html, kind: 'team_invite' });
}

/** The TubeDesk address a Managed customer invites to their team, so we can work on their channel. */
export const managedTeamEmail = () => (env('TUBEDESK_MANAGED_EMAIL') || 'salman@llcreativityllc.com').trim().toLowerCase();
/**
 * A new paid plan started: tell TubeDesk's admins at once (so a sale is never missed), and send a Managed customer the
 * first step of the service. Both best effort; the welcome is sent once per account.
 */
export async function onNewPaidPlan(account, { plan, interval = 'month', quantity = 1 } = {}, opts = {}) {
  const name = PLANS[plan]?.name || plan;
  const who = account.email || account.name || account.id;
  const alert = [`${who} started ${name} (${interval}${quantity > 1 ? `, ${quantity} channels` : ''}).`,
    plan === 'managed' ? `They have been sent the Managed welcome and asked to invite ${managedTeamEmail()} to their team. Send their channel plan within 2 business days.` : 'No action needed.'].join('\n\n');
  const results = [];
  const admins = adminEmails().length ? adminEmails() : [managedTeamEmail()]; // a sale is never missed, even before admins are set
  for (const to of admins) results.push(await sendEmail({ to, subject: `New TubeDesk sale: ${name} (${who})`, text: alert, kind: 'sale_alert' }));
  if (plan === 'managed') {
    results.push(await sendServiceEmail(account, 'managed_welcome', {
      subject: 'Welcome to TubeDesk Managed: one step to start',
      lines: [
        'Thank you for choosing TubeDesk Managed. Here is how it works.',
        `1. Invite us: open TubeDesk, go to More, then Team, and invite ${managedTeamEmail()}. That lets us work on your channel inside your account. You can remove us at any time.`,
        '2. Within 2 business days you get your channel plan: what is holding the channel back and the fixes we will make first.',
        '3. Every week we prepare the changes. Nothing goes to YouTube until you approve it, and every change can be undone. Once YouTube has a full week of numbers, you get a one-sentence verdict on whether it worked.',
        'Questions? Reply to this email.',
      ],
      button: { label: 'Invite us', url: `${publicUrl()}/#/team` },
    }, opts));
  }
  return results;
}

const DAY = 86400_000;
const longDate = t => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });
/**
 * A service notice about the account's own plan (the 30 days' notice before paid plans open, and a reminder 3 days
 * before). Sent even to people who unsubscribed from product emails, because it changes what their account includes;
 * it carries the postal address but no unsubscribe link. Sent once per kind.
 */
async function sendServiceEmail(account, kind, { subject, lines, button }, { now = Date.now() } = {}) {
  const to = mailTo(account);
  if (!to) return { skipped: 'no valid address' };
  if (!emailReady()) { stats.skipped++; return { skipped: 'no email key' }; }
  const release = claim(account.id, kind, { now });
  if (!release) return { skipped: 'already sent' };
  const body = compose({ greeting: hello(account), lines, button, footer: ['You get this because it changes what your TubeDesk account includes.', POSTAL_ADDRESS] });
  return sendClaimed(release, { to, subject, text: body.text, html: body.html, kind });
}
/** The paid-plans notice for one account, if one is due now. Accounts made before the paid date are founding members. */
export async function paidNoticeFor(account, { now = Date.now() } = {}) {
  const p = paidFromFor(account); // late joiners' own, earlier date (they were told before signing up)
  if (p === null || now >= p || !(Date.parse(account.created_at) < p)) return null;
  if (account.stripe_subscription_id && account.plan !== 'free') return null; // already subscribed: nothing changes for them
  const day = longDate(p), plan = `${publicUrl()}/#/plan`;
  const { lockInOffer } = await import('./billing.js');
  const what = [
    `On ${day} paid plans open. Your channel report, research, the free channel check and the open-source Mac version stay free.`,
    `Applying fixes on YouTube, A/B title tests, replying to comments, rank tracking, Shorts, thumbnails and more than one channel move to the Creator plan: ${PRICES.creator.month} a month or ${PRICES.creator.year} a year.`,
    `Because you joined during the launch, you keep Creator at ${FOUNDING.creatorMonth} a month (${FOUNDING.creatorYear} a year) for as long as you stay subscribed. The discount is applied for you at checkout, with no code to remember.`,
    ...(lockInOffer(account, now) ? [`You can lock it in now from Plan and billing: add a card, and nothing is charged until ${day}. Cancel any time before then and you pay nothing.`] : []),
    `If you do nothing, your account moves to the Free plan on ${day}. Nothing is deleted, and you can download your data from the Account screen at any time.`,
  ];
  if (!sentRow(account.id, 'paid_notice')) {
    return { kind: 'paid_notice', ...(await sendServiceEmail(account, 'paid_notice', {
      subject: `TubeDesk paid plans open on ${day}: your founding price`,
      lines: [p - now >= 25 * DAY ? 'Thank you for being one of TubeDesk\'s first creators. As promised, here is your 30 days\' notice.' : 'Thank you for joining TubeDesk during its launch. Here is what changes soon.', ...what],
      button: { label: 'See the plans', url: plan },
    }, { now })) };
  }
  if (now >= p - 3 * DAY && !sentRow(account.id, 'paid_reminder')) {
    return { kind: 'paid_reminder', ...(await sendServiceEmail(account, 'paid_reminder', {
      subject: `3 days left of the free launch: your founding price is ${FOUNDING.creatorMonth} a month`,
      lines: [`A reminder: paid plans open on ${day}.`, ...what.slice(1)],
      button: { label: 'Keep my founding price', url: plan },
    }, { now })) };
  }
  return null;
}
/** The weekly summary's words: from services/weekly.js when that file exists, otherwise a short general note. */
async function weeklyContent(account, channelId) {
  const generic = { subject: 'Your week on TubeDesk', lines: ['Your channel report has been refreshed with this week\'s numbers.', 'Open TubeDesk to see how the week went, the next fix worth making and fresh video ideas.'] };
  try {
    const mod = await import('../services/weekly.js');
    if (typeof mod.weeklySummary !== 'function') return generic;
    const s = await runAs(account.id, () => mod.weeklySummary(channelId));
    if (!s) return generic;
    if (s.week && s.nextStep) { // the shape services/weekly.js returns
      const g = s.growth || {}, n = v => Number(v || 0).toLocaleString('en-US');
      const lines = [
        g.available ? `${s.channel?.title || 'Your channel'} gained ${n(g.views)} views and ${g.subscribers >= 0 ? n(g.subscribers) : 'lost ' + n(-g.subscribers)} subscribers in the last ${g.days} days.` : `${s.channel?.title || 'Your channel'} has ${n(g.subscribersNow)} subscribers. The weekly change shows from next week.`,
        s.uploadsThisWeek ? `You published ${s.uploadsThisWeek} video${s.uploadsThisWeek === 1 ? '' : 's'} this week.` : null,
        s.videosChanged ? `TubeDesk changed ${s.videosChanged} video${s.videosChanged === 1 ? '' : 's'} for you this week. Each change can be undone under Recent changes.` : null,
        s.nextStep.text ? `One next step: ${s.nextStep.text}` : null,
      ].filter(Boolean);
      return { subject: `${s.channel?.title || 'Your channel'}: your week on TubeDesk`, lines };
    }
    if (typeof s === 'string') return { subject: generic.subject, lines: s.split(/\n{2,}/).map(x => x.trim()).filter(Boolean).slice(0, 12) };
    const lines = Array.isArray(s.lines) ? s.lines.map(String) : typeof s.text === 'string' ? s.text.split(/\n{2,}/).map(x => x.trim()) : [];
    return lines.filter(Boolean).length ? { subject: typeof s.subject === 'string' && s.subject.trim() ? s.subject.trim() : generic.subject, lines: lines.filter(Boolean).slice(0, 12) } : generic;
  } catch { return generic; } // the file is not there yet, or it failed: the short version goes out instead
}

/**
 * The daily pass over one account (scheduler job "emails"): at most one email per run.
 *   day 1: a nudge if the first report has not been seen yet
 *   day 3: connect your AI app, if none is connected
 *   day 7 and every 7 days after: the weekly summary (only for an account with a channel)
 */
export async function lifecycleFor(account, { now = Date.now() } = {}) {
  if (!emailReady() || !mailTo(account)) return null;
  const notice = await paidNoticeFor(account, { now });
  if (notice) return notice;
  if (optedOut(account.id)) return null;
  const age = now - Date.parse(account.created_at);
  if (!(age >= DAY)) return null;
  const base = publicUrl();
  if (age < 3 * DAY && !sentRow(account.id, 'day1') && !hasEvent(account.id, 'first_report_seen')) {
    return { kind: 'day1', ...(await sendProductEmail(account, 'day1', {
      subject: 'Your channel report is waiting',
      lines: ['You signed up for TubeDesk but have not seen your channel report yet.', 'It takes about a minute: sign in with the Google account that manages your YouTube channel and TubeDesk shows how the channel is doing and what to fix first.'],
      button: { label: 'See my report', url: `${base}/` },
    }, { now })) };
  }
  if (age >= 3 * DAY && age < 7 * DAY && !sentRow(account.id, 'day3') && !hasEvent(account.id, 'ai_app_connected') && !control.listGrants(account.id).length) {
    return { kind: 'day3', ...(await sendProductEmail(account, 'day3', {
      subject: 'Fix the one thing holding your channel back',
      lines: ['Your channel report lists the problem that holds back the most videos, with the fix next to it.', 'You see every change before it goes to YouTube, nothing changes until you approve it, and one click puts the old version back. A week later TubeDesk tells you whether it worked.'],
      button: { label: 'Open my report', url: `${base}/#/growth` },
    }, { now })) };
  }
  if (age >= 7 * DAY) {
    const last = sentRow(account.id, 'weekly');
    if (last && now - Date.parse(last.sent_at) < 7 * DAY - 3600_000) return null;
    const channelId = control.accountChannels(account.id)[0];
    if (!channelId) return null;
    const c = await weeklyContent(account, channelId);
    return { kind: 'weekly', ...(await sendProductEmail(account, 'weekly', { subject: c.subject, lines: c.lines, button: { label: 'Open TubeDesk', url: `${base}/` } }, { now, repeatAfterMs: 7 * DAY - 3600_000 })) };
  }
  return null;
}
