// The hosted service fetches a few URLs that customers supply (an image to critique). It must never be talked into
// fetching the server's own network: only https, only public addresses, a size limit, and the connection goes to the
// very address that was checked (so a name cannot answer "public" for the check and "private" for the fetch).
import dns from 'node:dns/promises';
import net from 'node:net';
import https from 'node:https';

const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) blocked.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2001:db8::', 32], ['2002::', 16], ['2001::', 32]]) blocked.addSubnet(a, n, 'ipv6');

function isPrivate(ip) {
  const v = String(ip).replace(/^\[|\]$/g, '');
  if (net.isIPv4(v)) return blocked.check(v, 'ipv4');
  if (!net.isIPv6(v)) return true;
  // an IPv4 address written inside an IPv6 one (::ffff:7f00:1, ::7f00:1, ::ffff:127.0.0.1) is judged as that IPv4 address
  const full = expand(v);
  if (full && full.slice(0, 5).every(g => g === 0) && (full[5] === 0xffff || full[5] === 0)) {
    const v4 = `${full[6] >> 8}.${full[6] & 255}.${full[7] >> 8}.${full[7] & 255}`;
    if (full[5] === 0xffff || full[6] || full[7] > 1) return blocked.check(v4, 'ipv4') || full[5] === 0;
  }
  return blocked.check(v, 'ipv6');
}
function expand(v6) {
  let s = v6.split('%')[0];
  const m = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) s = s.slice(0, m.index) + ((+m[1] << 8) | +m[2]).toString(16) + ':' + ((+m[3] << 8) | +m[4]).toString(16);
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [], t = tail !== undefined ? (tail ? tail.split(':') : []) : null;
  const groups = t === null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return groups.length === 8 ? groups.map(g => parseInt(g, 16) || 0) : null;
}
async function vet(url) {
  let u; try { u = new URL(String(url)); } catch { throw Object.assign(new Error('Not a valid URL.'), { status: 400 }); }
  if (u.protocol !== 'https:') throw Object.assign(new Error('Only https:// URLs can be fetched.'), { status: 400 });
  if (u.username || u.password) throw Object.assign(new Error('That address cannot be fetched.'), { status: 400 });
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host, family: net.isIPv4(host) ? 4 : 6 }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some(a => isPrivate(a.address))) throw Object.assign(new Error('That address cannot be fetched.'), { status: 400 });
  return { u, addr: addrs[0] };
}
/** Throws unless url is https to a public host. */
export async function assertPublicUrl(url) { return (await vet(url)).u.toString(); }

/** Fetch a public https URL into memory: connects to the checked address, no redirects, at most maxBytes, and (when
 *  `type` is given) only that kind of content. */
export async function fetchPublic(url, { maxBytes = 8 * 1024 * 1024, timeoutMs = 20_000, type = null } = {}) {
  const { u, addr } = await vet(url);
  return new Promise((resolve, reject) => {
    const fail = (msg, status = 400) => { req.destroy(); reject(Object.assign(new Error(msg), { status })); };
    const req = https.get(u, { lookup: (_h, _o, cb) => cb(null, addr.address, addr.family), timeout: timeoutMs, headers: { 'user-agent': 'TubeDesk/1 (+https://gettubedesk.com)', accept: type ? `${type}/*` : '*/*' } }, res => {
      if (res.statusCode !== 200) return fail(`Could not fetch that address (${res.statusCode}).`);
      const ct = String(res.headers['content-type'] || '');
      if (type && !ct.startsWith(type + '/')) return fail(`That address does not return ${type === 'image' ? 'an image' : type}.`);
      if (Number(res.headers['content-length']) > maxBytes) return fail('That file is too large.', 413);
      const chunks = []; let n = 0;
      res.on('data', c => { n += c.length; if (n > maxBytes) return fail('That file is too large.', 413); chunks.push(c); });
      res.on('end', () => resolve({ body: Buffer.concat(chunks), contentType: ct }));
      res.on('error', reject);
    });
    req.on('timeout', () => fail('That address took too long to answer.', 504));
    req.on('error', reject);
  });
}
export const _isPrivate = isPrivate;
