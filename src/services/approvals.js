// Approval queue: "nothing goes live without your yes". An agent that wants to send a sponsor pitch, chase an
// invoice or publish a final cut files a request here; the owner gets a phone alert with a one-time link (served
// through the Tailscale Funnel address, so it works away from the Mac) and taps Approve or Deny. Approving runs the
// action right away. Only a hash of the link's token is stored; the token itself goes out once, in the alert.
// Remote AI apps can file requests and read the queue, but only the owner can decide: the phone link, or the app on
// the Mac.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { db, getSetting, registerSchema } from '../db.js';

registerSchema(`
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,              -- sponsor_pitch | invoice_chase | publish | custom
  title TEXT NOT NULL,
  summary TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  preview_file TEXT,               -- a local video/image the owner can watch from the link (final cut)
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | denied | expired | done | failed
  requested_by TEXT,
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  decided_via TEXT
);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status, id);
`);

const err = (m, status = 400) => Object.assign(new Error(m), { status });
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const EXECUTORS = new Map();
const deps = { notify: async (...a) => (await import('./notify.js')).notify(...a), publicUrl: async () => (await import('./remote.js')).publicUrl() };
export function _setDeps(over) { Object.assign(deps, over); }

/** What runs when a request of this kind is approved: fn(payload, row) → result (JSON-able). */
export function register(kind, fn) { EXECUTORS.set(kind, fn); }

function pub(r) {
  if (!r) return null;
  let payload = {}, result = null;
  try { payload = JSON.parse(r.payload_json || '{}'); } catch { /* ignore */ }
  try { result = r.result_json ? JSON.parse(r.result_json) : null; } catch { /* ignore */ }
  return { id: r.id, kind: r.kind, title: r.title, summary: r.summary, payload, preview: !!r.preview_file, status: r.status, requestedBy: r.requested_by, result, error: r.error, createdAt: r.created_at, expiresAt: r.expires_at, decidedAt: r.decided_at, decidedVia: r.decided_via };
}

export function expireOld() {
  return db.prepare("UPDATE approvals SET status = 'expired' WHERE status = 'pending' AND expires_at < datetime('now')").run().changes;
}

/**
 * File a request and send the owner a phone alert with the approve link. Returns {approval, link, notified}.
 * The link is returned to the caller only when it runs on the Mac (local) — remote callers never see it.
 */
export async function request({ kind = 'custom', title, summary = '', payload = {}, previewFile = null, requestedBy = 'tubedesk', ttlHours = Number(getSetting('approval_ttl_hours', 168)) } = {}) {
  if (!title || !String(title).trim()) throw err('title is required');
  if (kind !== 'custom' && !EXECUTORS.has(kind)) throw err(`unknown approval kind "${kind}" (${[...EXECUTORS.keys(), 'custom'].join(', ')})`);
  if (previewFile && !fs.existsSync(previewFile)) throw err(`preview file not found: ${previewFile}`);
  // One pending request per thing: the same pitch/deal/file is not queued twice.
  const dedupe = payload?.dedupeKey ? db.prepare("SELECT * FROM approvals WHERE status = 'pending' AND json_extract(payload_json, '$.dedupeKey') = ?").get(String(payload.dedupeKey)) : null;
  if (dedupe) return { approval: pub(dedupe), duplicate: true };
  const token = crypto.randomBytes(24).toString('base64url');
  const r = db.prepare("INSERT INTO approvals (kind, title, summary, payload_json, preview_file, token_hash, requested_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', ?))")
    .run(kind, String(title).slice(0, 200), String(summary || '').slice(0, 4000), JSON.stringify(payload || {}), previewFile, sha(token), String(requestedBy).slice(0, 80), `+${Math.max(1, Math.round(ttlHours))} hours`);
  const base = await deps.publicUrl().catch(() => null);
  const link = base ? `${base.replace(/\/$/, '')}/approve/${token}` : `http://localhost:${process.env.PORT || getSetting('port', 4949)}/#/desks?approval=${r.lastInsertRowid}`;
  const pending = db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'").get().n;
  const notified = await deps.notify({ kind: 'approval', force: true, secret: token, title: `Needs your yes: ${String(title).slice(0, 120)}`, body: `${String(summary || '').slice(0, 600)}\n\nApprove or deny: ${link}${pending > 1 ? `\n(${pending} waiting)` : ''}`, url: link }).catch(e => ({ error: e.message }));
  return { approval: pub(db.prepare('SELECT * FROM approvals WHERE id = ?').get(r.lastInsertRowid)), link, notified };
}

export function list({ status = null, limit = 50 } = {}) {
  expireOld();
  const rows = status ? db.prepare('SELECT * FROM approvals WHERE status = ? ORDER BY id DESC LIMIT ?').all(status, limit) : db.prepare("SELECT * FROM approvals ORDER BY status = 'pending' DESC, id DESC LIMIT ?").all(limit);
  return rows.map(pub);
}
export const get = id => pub(db.prepare('SELECT * FROM approvals WHERE id = ?').get(id));
export function byToken(token) {
  if (!token || String(token).length < 20) return null;
  expireOld();
  return db.prepare('SELECT * FROM approvals WHERE token_hash = ?').get(sha(token)) || null;
}
export const previewFileFor = token => { const r = byToken(token); return r && r.preview_file && fs.existsSync(r.preview_file) ? r.preview_file : null; };
export const publicView = token => pub(byToken(token));

/** Approve or deny. Approving runs the executor; the request ends done or failed. Each request is decided once. */
export async function decide(idOrRow, approve, { via = 'mac' } = {}) {
  const row = typeof idOrRow === 'object' ? idOrRow : db.prepare('SELECT * FROM approvals WHERE id = ?').get(idOrRow);
  if (!row) throw err('approval not found', 404);
  expireOld();
  const claimed = db.prepare("UPDATE approvals SET status = ?, decided_at = datetime('now'), decided_via = ? WHERE id = ? AND status = 'pending'").run(approve ? 'approved' : 'denied', via, row.id).changes;
  if (!claimed) { const cur = get(row.id); throw err(`already ${cur.status}`, 409); }
  const payload = JSON.parse(row.payload_json || '{}');
  const exec = EXECUTORS.get(row.kind);
  if (!approve) {
    if (exec?.onDeny) await Promise.resolve(exec.onDeny(payload, row)).catch(() => {});
    return get(row.id);
  }
  if (!exec) { db.prepare("UPDATE approvals SET status = 'done', result_json = ? WHERE id = ?").run(JSON.stringify({ approved: true }), row.id); return get(row.id); }
  try {
    const result = await exec(payload, row);
    db.prepare("UPDATE approvals SET status = 'done', result_json = ? WHERE id = ?").run(JSON.stringify(result ?? { ok: true }).slice(0, 20000), row.id);
  } catch (e) {
    db.prepare("UPDATE approvals SET status = 'failed', error = ? WHERE id = ?").run(String(e.message).slice(0, 1000), row.id);
    deps.notify({ kind: 'approval', force: true, title: `Approved, but it failed: ${row.title.slice(0, 100)}`, body: e.message.slice(0, 500) }).catch(() => {});
  }
  return get(row.id);
}

export function counts() {
  expireOld();
  const o = { pending: 0, done: 0, denied: 0, failed: 0, expired: 0 };
  for (const r of db.prepare("SELECT status, COUNT(*) AS n FROM approvals GROUP BY status").all()) o[r.status] = r.n;
  return o;
}

// ---- built-in executor: publish a final cut ----
register('publish', async p => {
  const pub = await import('./publish.js');
  const fn = { youtube: pub.publishYouTube, instagram: pub.publishInstagram, tiktok: pub.publishTikTok }[p.platform];
  if (!fn) throw err(`publish: platform must be youtube, instagram or tiktok (got ${p.platform})`);
  const job = await fn(p.params || {});
  return { jobId: job.id, status: job.status, platform: p.platform };
});
