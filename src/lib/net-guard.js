// The hosted service fetches a few URLs that customers supply (an image to critique). It must never be talked into
// fetching the server's own network: only https, only public addresses.
import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivate(v.slice(7));
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
}
/** Throws unless url is https to a public host. */
export async function assertPublicUrl(url) {
  let u; try { u = new URL(String(url)); } catch { throw Object.assign(new Error('Not a valid URL.'), { status: 400 }); }
  if (u.protocol !== 'https:') throw Object.assign(new Error('Only https:// URLs can be fetched.'), { status: 400 });
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some(a => isPrivate(a.address))) throw Object.assign(new Error('That address cannot be fetched.'), { status: 400 });
  return u.toString();
}
export const _isPrivate = isPrivate;
