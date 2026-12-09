// Nightly backups of the hosted service, and what restores them.
//
// What is in a backup: the control database (accounts, plans, sessions) and every account's own database, each copied
// with SQLite's online backup so customers can keep working while it runs. Uploaded videos, clips and thumbnails are
// NOT in it: they are large, and can be made again from the customer's own files.
//
// How it is stored: one .tar.gz, encrypted with AES-256-GCM under TUBEDESK_BACKUP_KEY (a different key from the one
// that protects sign-in tokens), written to <data>/backups/ and, when the four TUBEDESK_BACKUP_S3_ settings are present,
// uploaded to that S3-compatible bucket. Backups older than 14 days are deleted in both places.
//
// File layout:  "TDBK1\n" | 12-byte nonce | ciphertext of the .tar.gz | 16-byte authentication tag
// Restore with:  node scripts/restore-backup.mjs <file>     (needs the same TUBEDESK_BACKUP_KEY)
//
// This file imports no database code at the top, so the restore command can use it on an empty data folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isKey32, keyBytes } from './config.js';

const MAGIC = Buffer.from('TDBK1\n');
const NAME = /^tubedesk-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.tar\.gz\.enc$/;
const ACCOUNT_ID = /^[a-z0-9][a-z0-9_-]{5,63}$/;
const env = n => (process.env[n] || '').trim();
export const keepDays = () => Math.max(1, Number(env('TUBEDESK_BACKUP_KEEP_DAYS')) || 14);
export const backupName = (d = new Date()) => `tubedesk-backup-${d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.tar.gz.enc`;
/** When a backup was made, from its file name (ms), or null when the name is not a backup's. */
export function backupTime(name) {
  const m = NAME.exec(path.basename(String(name)));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

function backupKey(raw = env('TUBEDESK_BACKUP_KEY')) {
  if (!isKey32(raw)) throw Object.assign(new Error('TUBEDESK_BACKUP_KEY must be 32 random bytes (64 hex characters). Generate one with: openssl rand -hex 32'), { code: 'BACKUP_KEY' });
  return keyBytes(raw);
}

// ---------- a very small tar writer and reader (regular files only, names up to 100 characters) ----------
function tarHeader(name, size) {
  if (Buffer.byteLength(name) > 100) throw new Error(`file name too long for the backup: ${name}`);
  if (size >= 8 * 1024 ** 3) throw new Error(`${name} is larger than 8 GB, which this backup format does not hold.`);
  const h = Buffer.alloc(512);
  h.write(name, 0);
  h.write('0000600\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.write('        ', 148); h.write('0', 156); h.write('ustar\0' + '00', 257);
  let sum = 0; for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
/** entries: [{ name, file }] → a stream of tar bytes, reading one file at a time. */
function tarStream(entries) {
  return Readable.from((async function* () {
    for (const e of entries) {
      const size = fs.statSync(e.file).size;
      yield tarHeader(e.name, size);
      let seen = 0;
      for await (const chunk of fs.createReadStream(e.file)) { seen += chunk.length; yield chunk; }
      if (seen !== size) throw new Error(`${e.name} changed while it was being backed up`);
      if (size % 512) yield Buffer.alloc(512 - (size % 512));
    }
    yield Buffer.alloc(1024);
  })());
}
/** Unpack a tar stream. allow(name) → the path to write that entry to, or null to refuse the whole archive. */
async function untar(stream, allow) {
  let buf = Buffer.alloc(0), cur = null; const written = [];
  const take = n => { const b = buf.subarray(0, n); buf = buf.subarray(n); return b; };
  for await (const chunk of stream) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      if (!cur) {
        if (buf.length < 512) break;
        const h = take(512);
        if (h.every(b => b === 0)) continue;
        const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
        const size = parseInt(h.subarray(124, 136).toString('ascii').replace(/[\0 ]/g, ''), 8);
        const stored = parseInt(h.subarray(148, 156).toString('ascii').replace(/[\0 ]/g, ''), 8);
        let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
        if (!Number.isFinite(size) || sum !== stored) throw new Error('The backup is damaged (unreadable entry).');
        const dest = allow(name);
        if (!dest) throw new Error(`The backup holds a file that does not belong in it: ${name}`);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        cur = { name, left: size, pad: (512 - (size % 512)) % 512, fd: fs.openSync(dest, 'wx', 0o600), dest };
      }
      if (cur.left > 0) {
        if (!buf.length) break;
        const part = take(Math.min(cur.left, buf.length));
        fs.writeSync(cur.fd, part); cur.left -= part.length;
        if (cur.left > 0) break;
      }
      if (buf.length < cur.pad) break;
      take(cur.pad); fs.closeSync(cur.fd); written.push(cur.name); cur = null;
    }
  }
  if (cur) { fs.closeSync(cur.fd); throw new Error('The backup is damaged (it ends in the middle of a file).'); }
  return written;
}

// ---------- encryption ----------
async function encryptTo(source, outFile, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(MAGIC);
  const out = fs.createWriteStream(outFile, { mode: 0o600 });
  out.write(MAGIC); out.write(iv);
  await pipeline(source, cipher, out, { end: false });
  await new Promise((resolve, reject) => { out.on('error', reject); out.end(cipher.getAuthTag(), resolve); });
}
/** Decrypt a backup file into plainFile. Throws a plain error (code BACKUP_KEY / BACKUP_FILE) and leaves nothing behind. */
export async function decryptBackup(file, plainFile, rawKey) {
  const key = backupKey(rawKey);
  const size = fs.statSync(file).size;
  const head = Buffer.alloc(MAGIC.length + 12), tag = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  try {
    if (size < head.length + 16 || fs.readSync(fd, head, 0, head.length, 0) !== head.length || !head.subarray(0, MAGIC.length).equals(MAGIC)) throw Object.assign(new Error('This file is not a TubeDesk backup.'), { code: 'BACKUP_FILE' });
    fs.readSync(fd, tag, 0, 16, size - 16);
  } finally { fs.closeSync(fd); }
  const d = crypto.createDecipheriv('aes-256-gcm', key, head.subarray(MAGIC.length));
  d.setAAD(MAGIC); d.setAuthTag(tag);
  try {
    if (size - 16 > head.length) await pipeline(fs.createReadStream(file, { start: head.length, end: size - 17 }), d, fs.createWriteStream(plainFile, { mode: 0o600 }));
    else { d.final(); fs.writeFileSync(plainFile, ''); }
  } catch (e) {
    fs.rmSync(plainFile, { force: true });
    if (e.code && String(e.code).startsWith('E') && !/auth/i.test(e.message)) throw e; // a disk or file error, as it is
    throw Object.assign(new Error('The backup could not be opened: the key is not the one it was made with, or the file is damaged. Nothing was restored.'), { code: 'BACKUP_KEY' });
  }
}

// ---------- S3-compatible storage: three signed requests with fetch (AWS Signature Version 4) ----------
const sha256hex = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
const rfc3986 = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
/** The headers (with Authorization) for one request. Exported so the signature can be tested against AWS's own example. */
export function signV4({ method, url, headers = {}, payloadHash, accessKey, secretKey, region, service = 's3', now = new Date() }) {
  const u = new URL(url);
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const all = { host: u.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(headers)) all[k.toLowerCase()] = String(v).trim();
  const names = Object.keys(all).sort();
  const query = [...u.searchParams.entries()].map(([k, v]) => [rfc3986(k), rfc3986(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const canonicalPath = u.pathname.split('/').map(seg => rfc3986(decodeURIComponent(seg))).join('/');
  const canonical = [method, canonicalPath, query, ...names.map(n => `${n}:${all[n]}`), '', names.join(';'), payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + secretKey, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(toSign).digest('hex');
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}
export function s3Config() {
  const c = { endpoint: env('TUBEDESK_BACKUP_S3_ENDPOINT').replace(/\/+$/, ''), bucket: env('TUBEDESK_BACKUP_S3_BUCKET'), accessKey: env('TUBEDESK_BACKUP_S3_ACCESS_KEY'), secretKey: env('TUBEDESK_BACKUP_S3_SECRET_KEY'),
    region: env('TUBEDESK_BACKUP_S3_REGION') || 'us-east-1', prefix: env('TUBEDESK_BACKUP_S3_PREFIX').replace(/^\/+/, '') };
  return c.endpoint && c.bucket && c.accessKey && c.secretKey ? c : null;
}
const EMPTY_HASH = sha256hex('');
async function s3(c, method, key, { query = '', body, payloadHash = EMPTY_HASH, headers = {}, timeoutMs = 60_000 } = {}) {
  const url = `${c.endpoint}/${c.bucket}${key ? '/' + key.split('/').map(rfc3986).join('/') : ''}${query ? '?' + query : ''}`;
  const signed = signV4({ method, url, headers, payloadHash, accessKey: c.accessKey, secretKey: c.secretKey, region: c.region });
  delete signed.host; // fetch sets it
  const res = await fetch(url, { method, headers: signed, body, ...(body ? { duplex: 'half' } : {}), signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) throw new Error(`backup storage answered ${res.status} to ${method}${/<Code>([^<]+)</.test(text) ? ` (${RegExp.$1})` : ''}`);
  return text;
}
async function hashFile(file) { const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(file)) h.update(c); return h.digest('hex'); }
/** Upload one backup file. Tried up to three times: a PUT of the same bytes to the same name is safe to repeat. */
export async function s3Put(c, file) {
  const key = c.prefix + path.basename(file), size = fs.statSync(file).size, payloadHash = await hashFile(file);
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await s3(c, 'PUT', key, { body: Readable.toWeb(fs.createReadStream(file)), payloadHash, headers: { 'content-length': size, 'content-type': 'application/octet-stream' }, timeoutMs: 30 * 60_000 }); return key; }
    catch (e) { last = e; if (/answered 4\d\d/.test(e.message)) break; await new Promise(r => setTimeout(r, (Number(env('TUBEDESK_RETRY_BASE_MS')) || 800) * 3 ** attempt * (0.75 + Math.random() * 0.5))); }
  }
  throw last;
}
/** Names of the backups in the bucket (under the prefix). */
export async function s3List(c) {
  const keys = []; let token = '';
  for (let page = 0; page < 50; page++) {
    const q = new URLSearchParams({ 'list-type': '2', prefix: c.prefix + 'tubedesk-backup-', ...(token ? { 'continuation-token': token } : {}) });
    const xml = await s3(c, 'GET', '', { query: q.toString() });
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(m[1].replace(/&amp;/g, '&'));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]+)</.exec(xml)?.[1] || '') : '';
    if (!token) break;
  }
  return keys;
}
export const s3Delete = (c, key) => s3(c, 'DELETE', key);

// ---------- make a backup ----------
let running = null;
/** Make tonight's backup. Returns { file, bytes, accounts, uploaded, prunedLocal, prunedRemote, remoteError }. */
export function runBackup(opts = {}) {
  if (running) return running;
  running = runBackupInner(opts).finally(() => { running = null; });
  return running;
}
async function runBackupInner({ now = new Date() } = {}) {
  const key = backupKey();
  const [{ default: Database }, { DATA_DIR, ACCOUNTS_DIR, listAccountIds }, { control }] = await Promise.all([import('better-sqlite3'), import('../db.js'), import('./control.js')]);
  const dir = path.join(DATA_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const old of fs.readdirSync(dir)) if (old.startsWith('.work-') || old.endsWith('.part')) fs.rmSync(path.join(dir, old), { recursive: true, force: true }); // left by a run that was cut off
  const work = fs.mkdtempSync(path.join(dir, '.work-'));
  const out = path.join(dir, backupName(now));
  try {
    const entries = [];
    const add = (name, file) => entries.push({ name, file });
    await control.backup(path.join(work, 'control.sqlite'));
    add('control.sqlite', path.join(work, 'control.sqlite'));
    let n = 0;
    for (const id of listAccountIds()) {
      const src = path.join(ACCOUNTS_DIR, id, 'tubedesk.sqlite');
      if (!fs.existsSync(src)) continue;
      const copy = path.join(work, `${id}.sqlite`);
      // its own read-only handle: the copy is consistent even while the account is being written to
      const handle = new Database(src, { readonly: true, fileMustExist: true });
      try { await handle.backup(copy); } finally { handle.close(); }
      add(`accounts/${id}/tubedesk.sqlite`, copy); n++;
    }
    const manifest = path.join(work, 'manifest.json');
    fs.writeFileSync(manifest, JSON.stringify({ format: 1, createdAt: now.toISOString(), accounts: n, files: entries.map(e => ({ name: e.name, bytes: fs.statSync(e.file).size })), notIncluded: 'uploaded videos, clips, thumbnails and other media files' }, null, 2));
    entries.unshift({ name: 'manifest.json', file: manifest });
    const tar = tarStream(entries), gz = zlib.createGzip({ level: 6 });
    tar.on('error', e => gz.destroy(e));
    await encryptTo(tar.pipe(gz), out + '.part', key);
    fs.renameSync(out + '.part', out);
    const result = { file: path.basename(out), bytes: fs.statSync(out).size, accounts: n, uploaded: false, prunedLocal: 0, prunedRemote: 0, remoteError: null };

    const cutoff = now.getTime() - keepDays() * 86400_000;
    for (const f of fs.readdirSync(dir)) { const t = backupTime(f); if (t !== null && t < cutoff) { fs.rmSync(path.join(dir, f), { force: true }); result.prunedLocal++; } }

    const c = s3Config();
    if (c) {
      try {
        await s3Put(c, out); result.uploaded = true;
        for (const k of await s3List(c)) { const t = backupTime(k); if (t !== null && t < cutoff) { await s3Delete(c, k); result.prunedRemote++; } }
      } catch (e) { result.remoteError = e.message; console.error('[backup] off-site copy failed:', e.message); } // the local backup is still good
    }
    return result;
  } catch (e) { fs.rmSync(out + '.part', { force: true }); throw e; }
  finally { fs.rmSync(work, { recursive: true, force: true }); }
}
/** The backups kept on the server's own disk, newest first. */
export function listLocalBackups(dataDir) {
  const dir = path.join(dataDir, 'backups');
  try { return fs.readdirSync(dir).filter(f => backupTime(f) !== null).map(f => ({ file: f, bytes: fs.statSync(path.join(dir, f)).size, at: new Date(backupTime(f)).toISOString() })).sort((a, b) => (a.at < b.at ? 1 : -1)); } catch { return []; }
}

// ---------- restore ----------
/** Restore a backup file into an EMPTY data folder. Returns { accounts, files, createdAt }. */
export async function restoreBackup(file, dataDir, rawKey = env('TUBEDESK_BACKUP_KEY')) {
  const fail = (m, code = 'RESTORE') => { throw Object.assign(new Error(m), { code }); };
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`No backup file at ${file}.`, 'BACKUP_FILE');
  fs.mkdirSync(dataDir, { recursive: true });
  const accountsDir = path.join(dataDir, 'accounts');
  if (fs.existsSync(path.join(dataDir, 'control.sqlite')) || (fs.existsSync(accountsDir) && fs.readdirSync(accountsDir).length)) {
    fail(`${dataDir} already holds TubeDesk data. A backup is only restored into an empty data folder, so nothing is ever overwritten.`, 'NOT_EMPTY');
  }
  const tmp = fs.mkdtempSync(path.join(dataDir, '.restore-'));
  try {
    const plain = path.join(tmp, 'backup.tar.gz');
    await decryptBackup(file, plain, rawKey);
    // Unpack beside the data first, then move into place: a damaged archive leaves the data folder as empty as it was.
    const stage = path.join(tmp, 'stage');
    const allow = name => (name === 'control.sqlite' || name === 'manifest.json' ? path.join(stage, name)
      : /^accounts\/([^/]+)\/tubedesk\.sqlite$/.test(name) && ACCOUNT_ID.test(RegExp.$1) ? path.join(stage, name) : null);
    const gunzip = zlib.createGunzip(), src = fs.createReadStream(plain);
    src.on('error', e => gunzip.destroy(e));
    let names;
    try { names = await untar(src.pipe(gunzip), allow); } catch (e) { fail(/belong|damaged/.test(e.message) ? e.message : 'The backup is damaged and could not be unpacked. Nothing was restored.', 'BACKUP_FILE'); }
    if (!names.includes('control.sqlite')) fail('The backup has no control database in it. Nothing was restored.', 'BACKUP_FILE');
    let manifest = {}; try { manifest = JSON.parse(fs.readFileSync(path.join(stage, 'manifest.json'), 'utf8')); } catch { /* older backup */ }
    fs.renameSync(path.join(stage, 'control.sqlite'), path.join(dataDir, 'control.sqlite'));
    let accounts = 0;
    if (fs.existsSync(path.join(stage, 'accounts'))) {
      fs.mkdirSync(accountsDir, { recursive: true });
      for (const id of fs.readdirSync(path.join(stage, 'accounts'))) { fs.renameSync(path.join(stage, 'accounts', id), path.join(accountsDir, id)); accounts++; }
    }
    return { accounts, files: names.length, createdAt: manifest.createdAt || null };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
