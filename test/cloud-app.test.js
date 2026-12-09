// The hosted web app: what is served to whom, and the routes only the app uses.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './hosted-harness.mjs';

let s;
before(async () => { s = await boot(6800 + Math.floor(Math.random() * 150)); });
after(() => s?.stop());
const raw = (p, headers = {}) => fetch(s.base + p, { headers, redirect: 'manual' });

test('signed out, the address shows the sign-in page; signed in, the app', async () => {
  const out = await raw('/');
  assert.match(await out.text(), /Continue with Google/);
  assert.equal(out.headers.get('cache-control'), 'no-store');
  const inn = await raw('/', { cookie: s.cookie });
  const html = await inn.text();
  assert.match(html, /What should I make next\?/); assert.match(html, /Why isn't my channel growing\?/); assert.match(html, /Do it for me/);
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'no inline scripts: the strict content policy stays');
  assert.match(inn.headers.get('content-security-policy'), /default-src 'self'/);
});

test('the app\'s files are served, and nothing else from the server\'s folders', async () => {
  for (const [p, type] of [['/app.js', /javascript/], ['/app.css', /css/], ['/signin.js', /javascript/], ['/fonts/bricolage.woff2', /font|octet/], ['/icon.png', /png/]]) {
    const r = await raw(p); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-type'), type, p);
  }
  for (const p of ['/app.html', '/signin', '/../package.json', '/%2e%2e/%2e%2e/package.json', '/control.sqlite', '/src/cloud/app.js', '/fonts/../../control.js']) {
    const r = await raw(p);
    const body = await r.text();
    assert.ok(r.status === 404 || /Continue with Google|What should I make next/.test(body), `${p} → ${r.status}`);
    assert.ok(!/better-sqlite3|createCloudApp|SQLite format/.test(body), p);
  }
});

test('the home data needs a session and returns the channel, fixes and connector address', async () => {
  assert.equal((await raw('/api/app/home')).status, 401);
  let home;
  for (let i = 0; i < 40; i++) { home = await s.call('/api/app/home'); if (home.connected && !home.stillLoading) break; await new Promise(r => setTimeout(r, 250)); }
  assert.equal(home.connected, true);
  assert.equal(home.channel.title, 'The Parent Plan');
  assert.ok(home.fixes.length >= 1 && home.fixes.every(f => f.key && f.problem));
  assert.equal(home.connector, s.base + '/mcp');
  assert.equal(home.howToUse, undefined);
  assert.equal(typeof home.sharedAllowanceLeft, 'boolean');
  const other = await s.call('/api/app/home?channel=UCsomeoneelse0000000000');
  assert.equal(other.channel.title, 'The Parent Plan', 'an unknown channel id falls back to the account\'s own channel');
});
