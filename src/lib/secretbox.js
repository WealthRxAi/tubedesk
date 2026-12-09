// Encryption for secrets stored in the hosted service (OAuth tokens). AES-256-GCM with a key that lives only in the
// server's environment (TUBEDESK_SECRET_KEY), never in a database. Self-hosted TubeDesk stores tokens as plain JSON on
// the owner's own Mac, as before; both forms are read by open().
import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';
let cached = null;
function key() {
  if (cached) return cached;
  const raw = process.env.TUBEDESK_SECRET_KEY || '';
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('TUBEDESK_SECRET_KEY must be 32 random bytes (64 hex characters or base64). Generate one with: openssl rand -hex 32');
  cached = buf;
  return cached;
}
export const encryptionOn = () => process.env.TUBEDESK_CLOUD === '1';
/** Fail at startup, not at the first sign-in, when the key is missing or malformed. */
export function assertKey() { key(); }

/** JSON-serialise a value; encrypted in the hosted service. */
export function seal(value) {
  const json = JSON.stringify(value);
  if (!encryptionOn()) return json;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(json, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
/** Read a value written by seal() (or plain JSON written before encryption existed). null for empty input. */
export function open(stored) {
  if (!stored) return null;
  if (!String(stored).startsWith(PREFIX)) return JSON.parse(stored);
  const raw = Buffer.from(String(stored).slice(PREFIX.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
}
/** HMAC for signed cookies and state values. */
export function sign(text) { return crypto.createHmac('sha256', key()).update(String(text)).digest('base64url'); }
export function verify(text, mac) {
  const a = Buffer.from(sign(text)), b = Buffer.from(String(mac || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
