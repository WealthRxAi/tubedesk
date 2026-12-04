// "Download my data": everything TubeDesk holds for one account, as files a person can open. Built in a temporary
// folder inside the account's own folder and packed with the system's tar; if tar is not there the same content goes
// out as one JSON file. Secrets never leave: Google tokens, other platforms' tokens and anything else that looks
// like a key are removed, and server file paths are cut down to the file's name.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { db, dataDir, runAs } from '../db.js';
import * as control from './control.js';
import { limitsOf } from './plans.js';
import { listChanges } from '../services/changelog.js';

// Not the customer's data, or of no use outside TubeDesk: the cache of YouTube answers, the shared research index,
// search-index internals, and remote-access records (which are secrets through and through).
const SKIP = /^(api_cache|index_videos|index_queries|index_fts.*|thumb_index|remote_clients|remote_tokens|sqlite_.*)$/;
const SECRET_COL = /oauth_json|token|secret|password|credential|api_key/i;
const SECRET_SETTING = /token|secret|password|oauth|webhook|credential|(^|_)key($|_)/i;
const PATH_COL = /^(file|path|cover|output)$|_path$/i;
const MAX_ROWS = 50_000;
const REMOVED = '[removed]';

const sealed = v => typeof v === 'string' && v.startsWith('enc:v1:');
function cleanRow(table, row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (SECRET_COL.test(k)) { if (v !== null && v !== '') out[k] = REMOVED; continue; }
    if (sealed(v)) { out[k] = REMOVED; continue; }
    if (PATH_COL.test(k) && typeof v === 'string') { out[k] = path.basename(v); continue; }
    out[k] = Buffer.isBuffer(v) ? `[${v.length} bytes]` : v;
  }
  if (table === 'settings' && SECRET_SETTING.test(String(row.key || ''))) out.value = REMOVED;
  return out;
}

/** Every per-account table's rows, cleaned. Runs inside the account. */
function tableDump() {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(r => r.name).filter(t => !SKIP.test(t));
  const out = {}, notes = [];
  for (const t of tables) {
    try {
      const total = db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n;
      out[t] = db.prepare(`SELECT * FROM "${t}" LIMIT ${MAX_ROWS}`).all().map(r => cleanRow(t, r));
      if (total > MAX_ROWS) notes.push(`${t}: the first ${MAX_ROWS} of ${total} rows`);
    } catch { /* a virtual table that cannot be read row by row */ }
  }
  return { tables: out, notes };
}

function uploadedFiles() {
  const out = [];
  for (const folder of ['uploads', 'clips', 'thumbs', 'voiceovers', 'renders', 'made']) {
    const walk = (dir, rel) => {
      let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (out.length >= 5000) return;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, `${rel}/${e.name}`);
        else if (e.isFile()) { const st = fs.statSync(p); out.push({ folder, name: `${rel}/${e.name}`.replace(/^\//, ''), bytes: st.size, modified: st.mtime.toISOString() }); }
      }
    };
    walk(path.join(dataDir(), folder), '');
  }
  return out;
}

const README = made => `TubeDesk: your data
Made ${made}

What is in this download
  account.json      Your account: name, email, plan and when it was created.
  team.json         The people invited to your account.
  channels.json     The YouTube channels connected to your account.
  change-log.json   Every change TubeDesk made on YouTube for you.
  files.json        A list of the files TubeDesk stores for you (uploaded videos, Shorts, thumbnails).
  tables/           Everything else TubeDesk stores for your account, one file per kind of record.

What is not in it
  The video and image files themselves are not included, only their names and sizes, because they can be very large.
  You can download each Short and thumbnail from TubeDesk, and your original videos are the ones you uploaded.
  Sign-in keys (the access Google gave TubeDesk to your channel, and any other keys) are never included.
  They show as "${REMOVED}".
  TubeDesk's temporary copies of public YouTube data (its cache and research index) are left out.

The files are JSON: plain text that any text editor or spreadsheet tool can open.
Questions: write to the address on the TubeDesk website.
`;

/** Collect everything for one account as { 'file name': content }. */
export function collect(account) {
  const made = new Date().toISOString();
  const l = limitsOf(account);
  const inside = runAs(account.id, () => ({ dump: tableDump(), changes: listChanges({ limit: 500 }), files: uploadedFiles(), channels: db.prepare('SELECT id, title, handle, kind, subscriber_count, video_count, added_at, last_synced, oauth_email FROM channels').all() }));
  const linked = new Map(control.control.prepare('SELECT channel_id, connected_at FROM account_channels WHERE account_id = ?').all(account.id).map(r => [r.channel_id, r.connected_at]));
  const files = {
    'README.txt': README(made),
    'account.json': { id: account.id, email: account.email, name: account.name, picture: account.picture, plan: l.plan, planName: l.planName, paidPlan: account.plan, planStatus: account.plan_status, planInterval: account.plan_interval, createdAt: account.created_at, lastSeenAt: account.last_seen_at, exportedAt: made },
    'team.json': control.listMembers(account.id),
    'channels.json': inside.channels.map(c => ({ ...c, connectedAt: linked.get(c.id) || null })),
    'change-log.json': inside.changes,
    'files.json': inside.files,
    ...(inside.dump.notes.length ? { 'tables/_notes.json': inside.dump.notes } : {}),
  };
  for (const [t, rows] of Object.entries(inside.dump.tables)) files[`tables/${t}.json`] = rows;
  return files;
}

const tar = (cwd, out, name) => new Promise((resolve, reject) => execFile('tar', ['-czf', out, '-C', cwd, name], { timeout: 120_000 }, err => (err ? reject(err) : resolve())));

/**
 * Build the download. Returns { file, type, name, cleanup } where file is a path inside the account's folder.
 * A tar.gz when the server has tar, otherwise one JSON file with the same content.
 */
export async function buildExport(account) {
  const files = collect(account);
  const stamp = new Date().toISOString().slice(0, 10);
  const root = runAs(account.id, () => dataDir());
  const tmp = path.join(root, `export-${crypto.randomBytes(6).toString('hex')}`);
  const folder = `tubedesk-data-${stamp}`;
  const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, folder, 'tables'), { recursive: true, mode: 0o700 });
  try {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(tmp, folder, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2), { mode: 0o600 });
    const out = path.join(tmp, `${folder}.tar.gz`);
    try { await tar(tmp, out, folder); return { file: out, type: 'application/gzip', name: `${folder}.tar.gz`, cleanup }; }
    catch {
      const json = path.join(tmp, `${folder}.json`);
      fs.writeFileSync(json, JSON.stringify(files, null, 2), { mode: 0o600 });
      return { file: json, type: 'application/json', name: `${folder}.json`, cleanup };
    }
  } catch (e) { cleanup(); throw e; }
}
/** Remove export folders a crash left behind (called by the daily retention job, inside the account). */
export function sweepExports(now = Date.now()) {
  let n = 0;
  try {
    for (const e of fs.readdirSync(dataDir(), { withFileTypes: true })) {
      if (!e.isDirectory() || !/^export-[0-9a-f]{12}$/.test(e.name)) continue;
      const p = path.join(dataDir(), e.name);
      if (now - fs.statSync(p).mtimeMs > 3600_000) { fs.rmSync(p, { recursive: true, force: true }); n++; }
    }
  } catch { /* no folder yet */ }
  return n;
}
