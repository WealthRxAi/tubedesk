// TubeDesk as an installable web app: the manifest, the icons, the service worker's headers, and what the service
// worker will and will not keep (never an API answer, a sign-in step or an account file).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { boot } from './hosted-harness.mjs';

let s;
before(async () => { s = await boot(5200 + Math.floor(Math.random() * 40)); });
after(() => s?.stop());
const raw = (p, headers = {}) => fetch(s.base + p, { headers, redirect: 'manual' });

test('the manifest is served as a web app manifest and names TubeDesk, its colours and its icons', async () => {
  const r = await raw('/manifest.webmanifest');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/manifest\+json/);
  const m = await r.json();
  assert.equal(m.name, 'TubeDesk'); assert.equal(m.short_name, 'TubeDesk');
  assert.equal(m.display, 'standalone'); assert.equal(m.start_url, '/'); assert.equal(m.scope, '/'); assert.equal(m.id, '/');
  assert.match(m.theme_color, /^#[0-9a-f]{6}$/i); assert.match(m.background_color, /^#[0-9a-f]{6}$/i);
  for (const size of ['192x192', '512x512']) {
    assert.ok(m.icons.some(i => i.sizes === size && i.purpose === 'any'), `any ${size}`);
    assert.ok(m.icons.some(i => i.sizes === size && i.purpose === 'maskable'), `maskable ${size}`);
  }
  for (const icon of m.icons) {
    const ir = await raw(icon.src);
    assert.equal(ir.status, 200, icon.src); assert.match(ir.headers.get('content-type'), /image\/png/, icon.src);
    const buf = Buffer.from(await ir.arrayBuffer());
    const [w, h] = [buf.readUInt32BE(16), buf.readUInt32BE(20)]; // a PNG's size, from its header
    assert.equal(`${w}x${h}`, icon.sizes, icon.src);
  }
});

test('both pages link the manifest, the Home Screen icons and the iPhone app tags, with no inline script', async () => {
  for (const [name, cookie] of [['sign-in', ''], ['app', s.cookie]]) {
    const r = await raw('/', cookie ? { cookie } : {});
    const html = await r.text();
    assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/, name);
    assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\/icons\/apple-touch-icon\.png">/, name);
    assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/, name);
    assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="default">/, name);
    assert.match(html, /<meta name="theme-color" content="#ffffff">/, name);
    assert.match(html, /viewport-fit=cover/, name);
    assert.match(html, /<script type="module" src="\/pwa\.js"><\/script>/, name);
    assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), `${name}: no inline scripts`);
    assert.match(r.headers.get('x-tubedesk-shell'), /^[0-9a-f]{16}$/, name);
    for (const href of html.match(/href="\/icons\/[^"]+"/g)) assert.equal((await raw(href.slice(6, -1))).status, 200, href);
  }
});

test('the service worker is JavaScript, never cached by the browser, and carries the version of the pages', async () => {
  const r = await raw('/sw.js');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^application\/javascript/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  const body = await r.text();
  const page = await raw('/');
  const version = page.headers.get('x-tubedesk-shell');
  assert.ok(body.includes(`const VERSION = '${version}';`), 'the worker and the page agree on the version');
  assert.ok(!body.includes('__TUBEDESK_SHELL__'));
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/, 'the worker is same-origin, which the content policy allows');
  for (const p of ['/offline.html', '/mobile.css', '/pwa.js']) assert.equal((await raw(p)).status, 200, p);
  assert.match(await (await raw('/offline.html')).text(), /TubeDesk needs a connection/);
});

// ---------- the worker itself, run against a fake browser ----------
function loadWorker({ online = true, version = 'v-test' } = {}) {
  const handlers = {}; const stores = new Map(); const fetched = [];
  const cacheFor = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return { match: async k => m.get(typeof k === 'string' ? k : new URL(k.url).pathname)?.clone(), put: async (k, res) => { m.set(typeof k === 'string' ? k : new URL(k.url).pathname, res); } };
  };
  const caches = {
    open: async n => cacheFor(n), keys: async () => [...stores.keys()], delete: async n => stores.delete(n),
    match: async (k, o = {}) => { for (const [n, m] of stores) if (!o.cacheName || o.cacheName === n) { const hit = m.get(k); if (hit) return hit.clone(); } },
  };
  const fakeFetch = async req => {
    const url = new URL(typeof req === 'string' ? req : req.url, 'https://app.example');
    fetched.push(url.pathname);
    if (!online) throw new TypeError('Failed to fetch');
    const res = new Response(`body of ${url.pathname}`, { status: 200, headers: { 'content-type': 'text/plain', 'x-tubedesk-shell': 'v-test' } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  const self = { location: new URL('https://app.example/sw.js'), addEventListener: (t, fn) => { handlers[t] = fn; }, registration: { update: async () => {} }, clients: { claim: async () => {} }, skipWaiting: () => {} };
  const code = fs.readFileSync(new URL('../src/cloud/pages/sw.js', import.meta.url), 'utf8').replace('__TUBEDESK_SHELL__', version);
  const RelRequest = class extends Request { constructor(u, o) { super(new URL(u, self.location), o); } }; // a worker resolves paths against its own address
  vm.runInNewContext(code, { self, caches, fetch: fakeFetch, Request: RelRequest, Response, URL, Promise, Error, TypeError });
  const dispatch = async (path, { method = 'GET', mode = 'cors', origin = 'https://app.example' } = {}) => {
    let answer = null;
    const request = { url: origin + path, method, mode };
    handlers.fetch({ request, respondWith: p => { answer = p; } });
    return answer ? await answer : null;
  };
  return { handlers, stores, fetched, dispatch, cache: () => stores.get(`tubedesk-shell-${version}`) };
}

test('the service worker never answers or keeps API calls, sign-in, AI-app connections or account files', async () => {
  const w = loadWorker();
  for (const p of ['/api/me', '/api/app/home?channel=x', '/api/app/weekly', '/auth/google', '/auth/signout', '/oauth/callback?code=x', '/oauth/authorize?x=1',
    '/mcp', '/mcp/anything', '/data/thumbs/a.png', '/email/unsubscribe?t=x', '/healthz', '/sw.js']) {
    assert.equal(await w.dispatch(p), null, `${p} is left to the network`);
    if (p !== '/sw.js') assert.equal(await w.dispatch(p, { mode: 'navigate' }), null, `${p} (as a page) is left to the network`);
  }
  assert.equal(await w.dispatch('/app.js', { method: 'POST' }), null, 'only GET');
  assert.equal(await w.dispatch('/app.js', { origin: 'https://evil.example' }), null, 'only this site');
  assert.equal(await w.dispatch('/app.js?x=1'), null, 'a file asked for with a query is not one of the app\'s files');
  assert.equal(w.cache(), undefined, 'nothing was stored');
});

test('the service worker keeps the app\'s own files and shows the offline page when there is no connection', async () => {
  const w = loadWorker();
  let installed;
  w.handlers.install({ waitUntil: p => { installed = p; } });
  await installed;
  const kept = [...w.cache().keys()];
  assert.ok(kept.includes('/offline.html') && kept.includes('/app.js') && kept.includes('/app.css'));
  for (const k of kept) assert.ok(!/^\/(api|auth|oauth|mcp|data)/.test(k), k);
  // the app's files: from the copy, without a network trip
  const before = w.fetched.length;
  assert.equal(await (await w.dispatch('/app.js')).text(), 'body of /app.js');
  assert.equal(w.fetched.length, before, 'answered from the copy');
  // a screen loaded later is kept too; the page itself is not
  await w.dispatch('/screens/week.js');
  assert.ok(w.cache().has('/screens/week.js'));
  await w.dispatch('/', { mode: 'navigate' });
  assert.ok(!w.cache().has('/'), 'pages are never kept: what "/" shows depends on who is signed in');
  // old versions are deleted when a new one takes over
  w.stores.set('tubedesk-shell-old', new Map());
  let activated; w.handlers.activate({ waitUntil: p => { activated = p; } }); await activated;
  assert.deepEqual([...w.stores.keys()], ['tubedesk-shell-v-test']);

  const off = loadWorker({ online: false });
  off.stores.set('tubedesk-shell-v-test', w.cache());
  const page = await off.dispatch('/', { mode: 'navigate' });
  assert.equal(await page.text(), 'body of /offline.html');
  assert.equal(await off.dispatch('/api/me'), null, 'offline, API calls still fail plainly instead of showing old data');
});

test('a page from a newer deploy makes an older worker fetch files fresh instead of from its copy', async () => {
  const w = loadWorker({ version: 'v-old' }); // the fake network's pages say "v-test"
  let installed; w.handlers.install({ waitUntil: p => { installed = p; } }); await installed;
  let n = w.fetched.length;
  await w.dispatch('/app.js');
  assert.equal(w.fetched.length, n, 'before any page says otherwise: from the copy');
  await w.dispatch('/', { mode: 'navigate' });
  n = w.fetched.length;
  assert.equal(await (await w.dispatch('/app.js')).text(), 'body of /app.js');
  assert.equal(w.fetched.length, n + 1, 'after a newer page: from the network');
});
