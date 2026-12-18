// TubeDesk's service worker: keeps a copy of the app's own files (pages' scripts, styles, fonts, icons) so the app
// starts fast and shows a plain "needs a connection" page offline. It never stores anything with customer data:
// API answers, sign-in, AI-app connections and account files always go straight to the network.
// The server fills in VERSION (a fingerprint of the app's files), so every deploy installs a fresh copy.
const VERSION = '__TUBEDESK_SHELL__';
const CACHE = `tubedesk-shell-${VERSION}`;
const OFFLINE = '/offline.html';
const PRECACHE = [OFFLINE, '/app.css', '/mobile.css', '/app.js', '/ui.js', '/dash.js', '/brief.js', '/pwa.js', '/signin.js',
  '/fonts/bricolage.woff2', '/fonts/instrument.woff2', '/icon.png', '/icons/icon-192.png', '/icons/apple-touch-icon.png', '/manifest.webmanifest'];
// never answered from a copy, whatever else is true
const NEVER = /^\/(?:api|auth|oauth|mcp|data|email|healthz|\.well-known)(?:\/|$)/;
// the app's own files: what may be kept
const SHELL = /^\/(?:(?!sw\.js$)[\w-]+\.(?:js|css|png|webmanifest)|offline\.html|fonts\/[\w-]+\.woff2|icons\/[\w-]+\.png|screens\/[\w-]+\.js)$/;
// set when the server says a newer TubeDesk is deployed than this worker holds: until the new worker takes over,
// files come from the network so a new page never runs with old scripts
let fresher = false;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // one file that cannot be fetched (renamed in a later version) must not stop the rest; the offline page must be there
    await Promise.all(PRECACHE.map(async p => {
      try { const res = await fetch(new Request(p, { cache: 'reload' })); if (res.ok) await cache.put(p, res); } catch { /* fetched on first use instead */ }
    }));
    if (!(await cache.match(OFFLINE))) throw new Error('offline page not cached');
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('tubedesk-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

// the page's "Reload" button on the "Update ready" notice
self.addEventListener('message', event => { if (event.data && event.data.type === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return;
  if (req.mode === 'navigate') { event.respondWith(page(req)); return; }
  if (!url.search && SHELL.test(url.pathname)) event.respondWith(file(req, url.pathname));
});

// Pages always come from the network (what "/" shows depends on who is signed in); offline, the offline page.
async function page(req) {
  try {
    const res = await fetch(req);
    const shell = res.headers.get('x-tubedesk-shell');
    if (shell && shell !== VERSION) { fresher = true; self.registration.update().catch(() => {}); }
    return res;
  } catch {
    return (await caches.match(OFFLINE, { cacheName: CACHE })) ||
      new Response('TubeDesk needs an internet connection. Connect and try again.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}

// The app's own files: from this version's copy first, the network otherwise (and kept for next time).
async function file(req, path) {
  const cache = await caches.open(CACHE);
  if (!fresher) { const hit = await cache.match(path); if (hit) return hit; }
  try {
    const res = await fetch(req);
    if (!fresher && res.ok && res.type === 'basic' && !/no-store/.test(res.headers.get('cache-control') || '')) await cache.put(path, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(path);
    if (hit) return hit;
    throw e;
  }
}
