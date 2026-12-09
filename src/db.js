import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.TUBEDESK_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.TUBEDESK_DB || path.join(DATA_DIR, 'tubedesk.sqlite');

// A restore chosen in Settings is applied here, before the database is opened: the current file is kept as a
// backup, then the chosen backup takes its place.
(function applyPendingRestore() {
  if (process.env.TUBEDESK_CLOUD === '1') return;
  const flag = path.join(DATA_DIR, 'restore-pending.json');
  if (!fs.existsSync(flag)) return;
  try {
    const { file } = JSON.parse(fs.readFileSync(flag, 'utf8'));
    if (file && fs.existsSync(file)) {
      const keep = path.join(DATA_DIR, 'backups', `tubedesk-${new Date().toISOString().slice(0, 10)}-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.sqlite`);
      fs.mkdirSync(path.dirname(keep), { recursive: true });
      if (fs.existsSync(DB_PATH)) {
        const cur = new Database(DB_PATH); cur.pragma('wal_checkpoint(TRUNCATE)'); cur.close(); // fold the WAL in first
        fs.copyFileSync(DB_PATH, keep);
      }
      for (const ext of ['-wal', '-shm']) fs.rmSync(DB_PATH + ext, { force: true });
      fs.copyFileSync(file, DB_PATH);
      console.log(`[restore] restored ${path.basename(file)} (previous data kept as ${path.basename(keep)})`);
    }
  } catch (e) { console.error('[restore] failed, keeping the current database:', e.message); }
  fs.rmSync(flag, { force: true });
})();

// ---------- one database, or one per account ----------
// Self-hosted TubeDesk has a single database (the "home" database). The hosted service (TUBEDESK_CLOUD=1) gives every
// account its own database file and its own folder under data/accounts/<id>/, so one account's data can never appear in
// another's queries, and deleting an account is deleting its folder. Code everywhere keeps using `db`: it is a stand-in
// that forwards each call to the database of the account the current request or job is running for.
export const CLOUD = process.env.TUBEDESK_CLOUD === '1';
export const ACCOUNTS_DIR = path.join(DATA_DIR, 'accounts');
const ACCOUNT_ID = /^[a-z0-9][a-z0-9_-]{5,63}$/;
const context = new AsyncLocalStorage(); // { accountId }
const schemaParts = [];                  // extra tables that services register; applied to every database
const BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  title TEXT,
  handle TEXT,
  thumbnail TEXT,
  description TEXT,
  country TEXT,
  kind TEXT NOT NULL DEFAULT 'competitor', -- owned | competitor
  uploads_playlist TEXT,
  subscriber_count INTEGER DEFAULT 0,
  view_count INTEGER DEFAULT 0,
  video_count INTEGER DEFAULT 0,
  published_at TEXT,
  oauth_json TEXT,              -- refresh/access tokens for owned channels
  oauth_email TEXT,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_synced TEXT
);

CREATE TABLE IF NOT EXISTS competitor_links (
  owned_channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  competitor_channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  note TEXT,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (owned_channel_id, competitor_channel_id)
);

CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title TEXT,
  description TEXT,
  tags_json TEXT,
  published_at TEXT,
  duration_sec INTEGER DEFAULT 0,
  is_short INTEGER DEFAULT 0,
  is_live INTEGER DEFAULT 0,
  thumbnail TEXT,
  view_count INTEGER DEFAULT 0,
  like_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  category_id TEXT,
  default_language TEXT,
  privacy_status TEXT,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_videos_channel ON videos(channel_id, published_at);

CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,   -- channel | video
  entity_id TEXT NOT NULL,
  taken_at TEXT NOT NULL,      -- ISO timestamp
  day TEXT NOT NULL,           -- YYYY-MM-DD
  views INTEGER DEFAULT 0,
  subs INTEGER DEFAULT 0,
  videos INTEGER DEFAULT 0,
  likes INTEGER DEFAULT 0,
  comments INTEGER DEFAULT 0,
  UNIQUE(entity_type, entity_id, day)
);

CREATE TABLE IF NOT EXISTS metadata_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id TEXT NOT NULL,
  field TEXT NOT NULL,         -- title | thumbnail | description | tags
  old_value TEXT,
  new_value TEXT,
  observed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mh_video ON metadata_history(video_id);

CREATE TABLE IF NOT EXISTS api_cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  day TEXT NOT NULL,
  api TEXT NOT NULL,           -- data | analytics | suggest | ai
  endpoint TEXT NOT NULL,
  units INTEGER NOT NULL DEFAULT 0,
  cached INTEGER NOT NULL DEFAULT 0,
  ms INTEGER DEFAULT 0,
  ok INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_api_log_day ON api_log(day);

CREATE TABLE IF NOT EXISTS boards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS board_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,          -- video | channel | keyword | title | note | thumbnail
  ref_json TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS blueprints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT,
  title TEXT NOT NULL,
  idea TEXT,
  audience TEXT,
  titles_json TEXT,
  thumbnail_notes TEXT,
  proof TEXT,
  outline TEXT,
  status TEXT NOT NULL DEFAULT 'idea',  -- idea | scripted | produced | published
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS comment_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  video_id TEXT,
  video_title TEXT,
  impressions INTEGER,
  ctr REAL,
  avg_view_duration_sec REAL,
  avg_view_pct REAL,
  views INTEGER,
  watch_hours REAL,
  period_label TEXT,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_studio_channel ON studio_imports(channel_id);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  payload_json TEXT,
  read INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS staged_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  field TEXT NOT NULL,         -- title | description | tags | privacy | publishAt
  old_value TEXT,
  new_value TEXT,
  status TEXT NOT NULL DEFAULT 'staged',  -- staged | applied | failed | discarded
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  applied_at TEXT
);

CREATE TABLE IF NOT EXISTS keyword_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  keyword TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'US',
  day TEXT NOT NULL,
  suggestion_count INTEGER,
  top_video_median_views INTEGER,
  avg_channel_subs INTEGER,
  recent_upload_share REAL,
  score INTEGER,
  UNIQUE(keyword, country, day)
);

CREATE TABLE IF NOT EXISTS ai_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  feature TEXT NOT NULL,
  provider TEXT,
  prompt_chars INTEGER,
  output_chars INTEGER,
  ms INTEGER,
  ok INTEGER DEFAULT 1,
  error TEXT
);

CREATE TABLE IF NOT EXISTS saved_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT,
  kind TEXT NOT NULL,          -- idea | script | plan | audit | thumbnail_prompt
  title TEXT,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

// A part is SQL, or a function (handle) => … for migrations such as adding a column to an existing table.
function applyPart(handle, part) { if (typeof part === 'function') part(handle); else handle.exec(part); }

function prepare(handle) {
  handle.pragma('journal_mode = WAL');
  handle.pragma('foreign_keys = ON');
  handle.exec(BASE_SCHEMA);
  for (const part of schemaParts) applyPart(handle, part);
  return handle;
}

const home = CLOUD ? null : prepare(new Database(DB_PATH));
const open = new Map(); // accountId -> { handle, users, last }
const MAX_OPEN = Number(process.env.TUBEDESK_MAX_OPEN_DBS || 200);

export function isAccountId(id) { return typeof id === 'string' && ACCOUNT_ID.test(id); }
function accountDir(id) {
  if (!isAccountId(id)) throw new Error('Invalid account id.');
  return path.join(ACCOUNTS_DIR, id);
}
function accountEntry(id) {
  let e = open.get(id);
  if (!e || !e.handle.open) {
    if (deleted.has(id)) throw Object.assign(new Error('This account was deleted.'), { status: 410 });
    const dir = accountDir(id);
    fs.mkdirSync(dir, { recursive: true });
    e = { handle: prepare(new Database(path.join(dir, 'tubedesk.sqlite'))), users: e?.users || 0, last: Date.now() };
    open.set(id, e);
    if (open.size > MAX_OPEN) closeIdle();
  }
  e.last = Date.now();
  return e;
}
// Close the least recently used databases nobody is using right now; they reopen on the next call.
function closeIdle() {
  const idle = [...open.entries()].filter(([, e]) => e.users === 0).sort((a, b) => a[1].last - b[1].last);
  for (const [id, e] of idle) {
    if (open.size <= MAX_OPEN) break;
    try { e.handle.pragma('wal_checkpoint(TRUNCATE)'); e.handle.close(); } catch { /* already closed */ }
    open.delete(id);
  }
}
function current() {
  const ctx = context.getStore();
  if (ctx) return accountEntry(ctx.accountId).handle;
  if (home) return home;
  throw new Error('No account in context: hosted TubeDesk reads and writes data only on behalf of a signed-in account.');
}

export const db = new Proxy({}, {
  get(_t, prop) {
    const handle = current();
    const value = handle[prop];
    return typeof value === 'function' ? value.bind(handle) : value;
  },
  set(_t, prop, value) { current()[prop] = value; return true; },
  has(_t, prop) { return prop in current(); },
});

/** Run fn with every `db` call and every data folder pointed at this account. Works for sync and async functions. */
export function runAs(accountId, fn) {
  if (!isAccountId(accountId)) throw new Error('Invalid account id.');
  const entry = accountEntry(accountId);
  entry.users++;
  const done = () => { const e = open.get(accountId); if (e && e.users > 0) e.users--; };
  let result;
  try { result = context.run({ accountId }, fn); } catch (e) { done(); throw e; }
  if (result && typeof result.then === 'function') return result.finally(done);
  done();
  return result;
}
/** Run fn in an account's context without counting it as a user of the database (pair with holdAccount). */
export function withAccount(accountId, fn) {
  if (!isAccountId(accountId)) throw new Error('Invalid account id.');
  return context.run({ accountId }, fn);
}
/** Keep an account's database open until the returned function is called (a web request holds it until it ends). */
export function holdAccount(accountId) {
  const entry = accountEntry(accountId);
  entry.users++;
  let released = false;
  return () => { if (released) return; released = true; const e = open.get(accountId); if (e && e.users > 0) e.users--; };
}
export function currentAccount() { return context.getStore()?.accountId || null; }
/** A key for in-memory maps (jobs in flight, locks) that must never be shared between accounts. */
export const scopeKey = k => `${context.getStore()?.accountId || ''}:${k}`;
/** The folder for files (thumbnails, clips, renders…): the account's own in the hosted service, data/ when self-hosted. */
export function dataDir() {
  const ctx = context.getStore();
  if (ctx) return accountDir(ctx.accountId);
  if (CLOUD) throw new Error('No account in context: hosted TubeDesk keeps files only inside an account folder.');
  return DATA_DIR;
}
/**
 * Tables and migrations a service needs beyond the base schema: SQL, or a function (handle) => … for a migration.
 * Applied now to every open database and, in the same order, to each one opened later.
 */
export function registerSchema(part) {
  schemaParts.push(part);
  if (home) applyPart(home, part);
  for (const e of open.values()) if (e.handle.open) applyPart(e.handle, part);
}
export function listAccountIds() {
  try { return fs.readdirSync(ACCOUNTS_DIR, { withFileTypes: true }).filter(d => d.isDirectory() && isAccountId(d.name)).map(d => d.name); } catch { return []; }
}
/** Permanently remove an account's database and files. */
const deleted = new Set(); // accounts removed while this process runs: a job still finishing for one must not recreate its folder
export function deleteAccountData(accountId) {
  deleted.add(accountId);
  const dir = accountDir(accountId);
  const e = open.get(accountId);
  if (e) { try { e.handle.close(); } catch { /* */ } open.delete(accountId); }
  fs.rmSync(dir, { recursive: true, force: true });
}
/** Fold write-ahead logs in and close every database (shutdown). */
export function closeAll() {
  for (const handle of [home, ...[...open.values()].map(e => e.handle)]) {
    if (!handle || !handle.open) continue;
    try { handle.pragma('wal_checkpoint(TRUNCATE)'); handle.close(); } catch { /* */ }
  }
  open.clear();
}


// ---------- settings ----------
// In the hosted service some settings belong to the platform, not to an account: the Google and YouTube credentials,
// which AI runs, and anything that points at programs or ports on the server. They come from the server's environment,
// an account can neither read the secret ones nor change any of them.
const env = name => (process.env[name] || '').trim();
// The hosted service sets this to return an account's daily YouTube budget from its plan.
// count(key, n): add to the account's monthly usage. aiAllow(feature): throws when the plan's AI budget is used up.
// sourceFile(videoId): the customer's uploaded source video for one of their uploads.
export const accountHooks = { quotaLimit: null, count: null, aiAllow: null, sourceFile: null };
const PLATFORM = !CLOUD ? null : {
  yt_api_key: () => env('TUBEDESK_YT_API_KEY'),
  google_client_id: () => env('TUBEDESK_GOOGLE_CLIENT_ID'),
  google_client_secret: () => env('TUBEDESK_GOOGLE_CLIENT_SECRET'),
  public_base_url: () => env('TUBEDESK_PUBLIC_URL'),
  anthropic_api_key: () => env('TUBEDESK_ANTHROPIC_API_KEY'),
  anthropic_model: () => env('TUBEDESK_ANTHROPIC_MODEL'),
  // never the command-line AI on the server: the API when a key is configured, otherwise the customer's own AI does the thinking
  ai_provider: () => (env('TUBEDESK_ANTHROPIC_API_KEY') ? 'anthropic-api' : 'none'),
  yt_quota_limit: () => String(accountHooks.quotaLimit?.(context.getStore()?.accountId) ?? (env('TUBEDESK_ACCOUNT_QUOTA') || '300')),
  yt_quota_reserve: () => '0',
  // programs, ports and Mac-only features: fixed off
  claude_cli_path: () => '', ffmpeg_path: () => '', ffprobe_path: () => '',
  // the speech-to-text program and model are installed with the server, never chosen by an account
  whisper_path: () => env('TUBEDESK_WHISPER_PATH'), whisper_model: () => env('TUBEDESK_WHISPER_MODEL'),
  // hosted Shorts are always reviewed before anything is posted, and only YouTube is offered
  clips_publish: () => 'review', clips_platforms: () => 'youtube',
  // the hosted autopilot only ever suggests: nothing changes on YouTube without the creator's own click
  autopilot_mode: () => 'suggest',
  whisper_model_name: () => env('TUBEDESK_WHISPER_MODEL_NAME') || 'base.en', whisper_threads: () => env('TUBEDESK_WHISPER_THREADS') || '2', whisper_language: () => env('TUBEDESK_WHISPER_LANGUAGE') || 'en',
  cloudflared_path: () => '', tailscale_path: () => '', allow_lan: () => '0', port: () => '', remote_port: () => '',
  ai_autoconnect: () => '0', remote_auto: () => '0', notify_imessage_to: () => '', auto_update: () => '0',
};
const PLATFORM_SECRETS = new Set(['yt_api_key', 'google_client_secret', 'anthropic_api_key']);
export const isPlatformSetting = key => !!PLATFORM && Object.hasOwn(PLATFORM, key);

export function getSetting(key, fallback = null) {
  if (PLATFORM && Object.hasOwn(PLATFORM, key)) { const v = PLATFORM[key](); return v !== '' ? v : fallback; }
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row && row.value !== '' ? row.value : fallback; // empty string = unset
}
export function setSetting(key, value) {
  if (PLATFORM && Object.hasOwn(PLATFORM, key)) throw Object.assign(new Error(`"${key}" is managed by TubeDesk and cannot be changed from an account.`), { status: 403 });
  db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value ?? ''));
}
export function allSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  if (PLATFORM) for (const k of Object.keys(PLATFORM)) { if (PLATFORM_SECRETS.has(k)) delete out[k]; else out[k] = PLATFORM[k](); }
  return out;
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export { DATA_DIR, DB_PATH };
