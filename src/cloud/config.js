// What the hosted service needs from its environment, checked once before anything starts. Every problem is listed
// in one plain message, so a deploy with three settings missing says so once instead of failing three times.
// Values are never printed: only the names of the settings and what is wrong with them.

const val = (env, name) => String(env[name] || '').trim();

/** 32 random bytes written as 64 hex characters or as base64. */
export function isKey32(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/^[0-9a-f]{64}$/i.test(s)) return true;
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) return false;
  return Buffer.from(s, 'base64').length === 32;
}
export const keyBytes = raw => { const s = String(raw || '').trim(); return /^[0-9a-f]{64}$/i.test(s) ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64'); };

export const isProduction = (env = process.env) => val(env, 'NODE_ENV') === 'production';
export const adminEmails = (env = process.env) => val(env, 'TUBEDESK_ADMIN_EMAILS').split(/[,\s]+/).map(e => e.toLowerCase()).filter(Boolean);
export const backupsOff = (env = process.env) => val(env, 'TUBEDESK_BACKUPS').toLowerCase() === 'off';

/** The problems with the environment, as [{ name, problem }]. Empty when the service can start. */
export function configProblems(env = process.env) {
  const out = [];
  const bad = (name, problem) => out.push({ name, problem });
  const prod = isProduction(env);

  const secret = val(env, 'TUBEDESK_SECRET_KEY');
  if (!secret) bad('TUBEDESK_SECRET_KEY', 'is missing. Generate one with: openssl rand -hex 32');
  else if (!isKey32(secret)) bad('TUBEDESK_SECRET_KEY', 'must be 32 random bytes (64 hex characters). Generate one with: openssl rand -hex 32');

  if (!val(env, 'TUBEDESK_GOOGLE_CLIENT_ID')) bad('TUBEDESK_GOOGLE_CLIENT_ID', 'is missing. It is the OAuth client ID from Google Cloud Console.');
  if (!val(env, 'TUBEDESK_GOOGLE_CLIENT_SECRET')) bad('TUBEDESK_GOOGLE_CLIENT_SECRET', 'is missing. It is the OAuth client secret from Google Cloud Console.');
  if (!val(env, 'TUBEDESK_YT_API_KEY')) bad('TUBEDESK_YT_API_KEY', 'is missing. It is the YouTube Data API key from Google Cloud Console.');

  const url = val(env, 'TUBEDESK_PUBLIC_URL');
  if (!url) bad('TUBEDESK_PUBLIC_URL', 'is missing. It is the address people open, for example https://app.gettubedesk.com');
  else {
    let u = null; try { u = new URL(url); } catch { /* not a URL */ }
    if (!u || !['http:', 'https:'].includes(u.protocol)) bad('TUBEDESK_PUBLIC_URL', 'is not a web address. Example: https://app.gettubedesk.com');
    else if (u.pathname.replace(/\/$/, '') || u.search || u.hash) bad('TUBEDESK_PUBLIC_URL', 'must be only the site address, with nothing after the domain. Example: https://app.gettubedesk.com');
    else if (prod && u.protocol !== 'https:') bad('TUBEDESK_PUBLIC_URL', 'must start with https:// in production.');
  }

  // Backups: a second key, so a copy of the backups is useless without it and losing one key does not expose the other.
  const backup = val(env, 'TUBEDESK_BACKUP_KEY');
  if (backup && !isKey32(backup)) bad('TUBEDESK_BACKUP_KEY', 'must be 32 random bytes (64 hex characters). Generate one with: openssl rand -hex 32');
  else if (backup && secret && isKey32(secret) && keyBytes(backup).equals(keyBytes(secret))) bad('TUBEDESK_BACKUP_KEY', 'must be a different key from TUBEDESK_SECRET_KEY.');
  else if (!backup && prod && !backupsOff(env)) bad('TUBEDESK_BACKUP_KEY', 'is missing, so nightly backups could not run. Generate one with: openssl rand -hex 32 (and keep a copy somewhere safe: backups cannot be opened without it). To run with no backups on purpose, set TUBEDESK_BACKUPS=off.');

  const s3 = ['TUBEDESK_BACKUP_S3_ENDPOINT', 'TUBEDESK_BACKUP_S3_BUCKET', 'TUBEDESK_BACKUP_S3_ACCESS_KEY', 'TUBEDESK_BACKUP_S3_SECRET_KEY'];
  const s3set = s3.filter(n => val(env, n));
  if (s3set.length && s3set.length < s3.length) for (const n of s3.filter(n => !val(env, n))) bad(n, 'is missing. Off-site backups need all four TUBEDESK_BACKUP_S3_ settings, or none of them.');
  const ep = val(env, 'TUBEDESK_BACKUP_S3_ENDPOINT');
  if (ep) { let u = null; try { u = new URL(ep); } catch { /* */ } if (!u || !['http:', 'https:'].includes(u.protocol) || (prod && u.protocol !== 'https:')) bad('TUBEDESK_BACKUP_S3_ENDPOINT', 'must be an https:// address, for example https://s3.us-west-004.backblazeb2.com'); }

  // Stripe: both or neither. One without the other would take payments it cannot record, or record none it took.
  const sk = val(env, 'TUBEDESK_STRIPE_SECRET_KEY'), wh = val(env, 'TUBEDESK_STRIPE_WEBHOOK_SECRET');
  if (sk && !wh) bad('TUBEDESK_STRIPE_WEBHOOK_SECRET', 'is missing while TUBEDESK_STRIPE_SECRET_KEY is set. Set both to open paid plans, or neither.');
  if (wh && !sk) bad('TUBEDESK_STRIPE_SECRET_KEY', 'is missing while TUBEDESK_STRIPE_WEBHOOK_SECRET is set. Set both to open paid plans, or neither.');

  const port = val(env, 'PORT');
  if (port && !(Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) < 65536)) bad('PORT', 'must be a port number.');
  for (const e of adminEmails(env)) if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { bad('TUBEDESK_ADMIN_EMAILS', 'must be email addresses separated by commas.'); break; }
  return out;
}

/** One message naming every problem, or null. */
export function configMessage(env = process.env) {
  const p = configProblems(env);
  if (!p.length) return null;
  return [`TubeDesk Cloud cannot start: ${p.length} setting${p.length === 1 ? '' : 's'} in the environment need${p.length === 1 ? 's' : ''} attention.`,
    ...p.map(x => `  - ${x.name} ${x.problem}`),
    'Every setting is described in .env.example.'].join('\n');
}
