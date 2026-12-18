// Notifications to the TubeDesk iPhone app, through Apple's push service (APNs), signed with a token key.
// Nothing is sent until the owner adds the key from the Apple Developer site (mobile/ios/APP_STORE.md says how):
//   TUBEDESK_APNS_KEY      the .p8 file's contents (newlines may be written as \n)
//   TUBEDESK_APNS_KEY_ID   the key's 10-character id
//   TUBEDESK_APNS_TEAM_ID  the Apple Developer team id
//   TUBEDESK_APNS_TOPIC    the app's bundle id (default com.llcreativity.tubedesk)
// Without them every send answers { skipped: 'not configured' } and no notice is marked as sent, so the first ones
// go out once the key is there.
import crypto from 'node:crypto';
import http2 from 'node:http2';
import * as native from './native.js';
import { noticesFor } from './push-notices.js';

const env = k => (process.env[k] || '').trim();
export const apnsReady = () => !!(env('TUBEDESK_APNS_KEY') && env('TUBEDESK_APNS_KEY_ID') && env('TUBEDESK_APNS_TEAM_ID'));
const topic = () => env('TUBEDESK_APNS_TOPIC') || 'com.llcreativity.tubedesk';
// TUBEDESK_APNS_HOST is for tests only (a local stand-in for Apple)
const hostFor = environment => env('TUBEDESK_APNS_HOST') || (environment === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');

let cached = null; // Apple wants the same token reused for up to an hour, and refreshed at least that often
function providerToken(now = Date.now()) {
  if (cached && now - cached.at < 50 * 60_000 && cached.kid === env('TUBEDESK_APNS_KEY_ID')) return cached.jwt;
  const key = crypto.createPrivateKey(env('TUBEDESK_APNS_KEY').replace(/\\n/g, '\n'));
  const part = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = `${part({ alg: 'ES256', kid: env('TUBEDESK_APNS_KEY_ID') })}.${part({ iss: env('TUBEDESK_APNS_TEAM_ID'), iat: Math.floor(now / 1000) })}`;
  const sig = crypto.sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  cached = { jwt: `${head}.${sig}`, at: now, kid: env('TUBEDESK_APNS_KEY_ID') };
  return cached.jwt;
}

/** Send one notice to one phone. Returns { sent } or { failed, gone } (gone: Apple says the token is dead). */
export function sendToDevice(device, { title, body, url = '/' }) {
  return new Promise(resolve => {
    let client;
    const done = r => { try { client?.close(); } catch { /* */ } resolve(r); };
    try { client = http2.connect(hostFor(device.environment)); } catch (e) { return resolve({ failed: e.message }); }
    client.on('error', e => done({ failed: e.message }));
    client.setTimeout(15_000, () => done({ failed: 'timeout' }));
    const payload = JSON.stringify({ aps: { alert: { title, body }, sound: 'default' }, url });
    const req = client.request({
      ':method': 'POST', ':path': `/3/device/${device.token}`, authorization: `bearer ${providerToken()}`,
      'apns-topic': topic(), 'apns-push-type': 'alert', 'apns-priority': '5', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400),
      'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
    });
    let status = 0, text = '';
    req.on('response', h => { status = h[':status']; });
    req.setEncoding('utf8');
    req.on('data', d => { text += d; });
    req.on('end', () => {
      if (status === 200) return done({ sent: true });
      let reason = ''; try { reason = JSON.parse(text).reason || ''; } catch { /* */ }
      done({ failed: reason || `status ${status}`, gone: status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic' });
    });
    req.on('error', e => done({ failed: e.message }));
    req.end(payload);
  });
}

/** Send a notice to every signed-in phone of an account. Dead tokens are removed. Returns { sent, failed }. */
export async function notifyAccount(accountId, notice) {
  if (!apnsReady()) return { sent: 0, failed: 0, skipped: 'not configured' };
  const out = { sent: 0, failed: 0 };
  for (const d of native.activeDevices(accountId)) {
    const r = await sendToDevice(d, notice);
    if (r.sent) out.sent++; else { out.failed++; if (r.gone) native.forgetDevice(d.token); else console.error('[push]', accountId, r.failed); }
  }
  return out;
}

/**
 * The daily run: for every account with a signed-in phone, the weekly summary (every 7 days once a channel has been
 * connected a week) and "your fix worked" (once per fix day, within 30 days). `deps` is for tests.
 */
export async function runPushNotices({ now = Date.now(), deps } = {}) {
  const out = { accounts: 0, sent: 0, failed: 0 };
  if (!apnsReady() && !deps) return { ...out, skipped: 'not configured' };
  const d = deps || await defaultDeps();
  native.pruneDevices();
  for (const accountId of native.accountsWithDevices({ now })) {
    out.accounts++;
    try {
      const account = d.getAccount(accountId);
      if (!account) continue;
      const channels = d.channelsOf(accountId);
      const notices = noticesFor({ account, channels, now, sentAt: (kind, key) => native.pushSentAt(accountId, kind, key), fixResults: d.fixResultsOf(accountId) });
      for (const n of await notices) {
        const r = await (d.notify || notifyAccount)(accountId, n);
        if (r.sent) { out.sent++; native.markPushSent(accountId, n.kind, n.key, now); } else out.failed++;
      }
    } catch (e) { out.failed++; console.error('[push]', accountId, e.message); }
  }
  return out;
}

async function defaultDeps() {
  const [{ runAs }, control, { listChannels }, { fixResults }] = await Promise.all([import('../db.js'), import('./control.js'), import('../services/channels.js'), import('../services/results.js')]);
  return {
    getAccount: id => control.getAccount(id),
    channelsOf: id => runAs(id, () => listChannels('owned')).map(c => ({ id: c.id, title: c.title, analytics: !!c.authorized })),
    fixResultsOf: id => channelId => runAs(id, () => fixResults(channelId, { limit: 3 })),
  };
}
