// Films the launch demo from the real web app: node ops/launch/video/render/film-demo.mjs (MODE=h for 1920x1080, MODE=v for 1080x1920; ONLY=9 re-films one scene and re-joins the rest).
// Films the real TubeDesk web app (hosted mode, test harness with mock Google/YouTube) for the launch demo video.
// MODE=h -> 1920x1080, MODE=v -> 1080x1920. Writes JPEG frames per scene, then one MP4 per scene.
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url'; import nodePath from 'node:path';
// Needs Google Chrome and puppeteer-core (not a TubeDesk dependency): set CHROME and PUPPETEER_CORE if they live elsewhere.
const REPO = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../../../..');
const WORK = process.env.PROMO_WORK || '/tmp/tubedesk-promo';
const puppeteer = createRequire(process.env.PUPPETEER_CORE || '/tmp/work/node_modules/')('puppeteer-core');

import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const { boot } = await import(nodePath.join(REPO, 'test/hosted-harness.mjs'));
const MODE = process.env.MODE || 'h';
const V = MODE === 'v';
const cfg = V ? { w: 432, h: 768, dsf: 2.5 } : { w: 1280, h: 720, dsf: 1.5 };
const ROOT = `${WORK}/${MODE}`;
const ONLY = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
if (!ONLY) fs.rmSync(ROOT, { recursive: true, force: true }); fs.mkdirSync(ROOT, { recursive: true });
const PORT = Number(process.env.PORT || (V ? 5521 : 5520));
const t = await boot(PORT, { TUBEDESK_LAUNCH_PLAN: 'creator' });
for (let i = 0; i < 60; i++) { const hm = await t.call('/api/app/home'); if (hm.connected && !hm.stillLoading) break; await new Promise(r => setTimeout(r, 500)); }
const b = await puppeteer.launch({ executablePath: (process.env.CHROME || '/usr/bin/google-chrome'), args: ['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'] });
const p = await b.newPage(); await p.setBypassServiceWorker(true);
await p.setViewport({ width: cfg.w, height: cfg.h, deviceScaleFactor: cfg.dsf, isMobile: V, hasTouch: V });
for (const c of t.cookie.split('; ')) { const i = c.indexOf('='); await p.setCookie({ name: c.slice(0, i), value: c.slice(i + 1), url: t.base }); }
const NAME = 'Caring for Mum & Dad';
await p.evaluateOnNewDocument((NAME) => {
  try { localStorage.setItem('td_install_hint', 'not-now'); } catch {}
  // the harness's sample channel gets the same sample name the site's screenshots use
  const re = /the ?parent ?plan/i;
  const sw = v => v.replace(/@TheParentPlan/g, '@CaringForMumAndDad').replace(/The Parent Plan/g, NAME).replace(/theparentplan/gi, 'caringformumanddad');
  const fix = root => { if (root.nodeType === 3) { if (re.test(root.nodeValue)) root.nodeValue = sw(root.nodeValue); return; } const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (re.test(n.nodeValue)) n.nodeValue = sw(n.nodeValue); };
  const go = () => { fix(document.body); new MutationObserver(ms => { for (const m of ms) for (const x of m.addedNodes) fix(x); }).observe(document.body, { childList: true, subtree: true }); };
  document.addEventListener('DOMContentLoaded', go);
  const st = () => { const s = document.createElement('style'); s.textContent = '*{transition:none!important;animation:none!important;caret-color:transparent!important} html{scroll-behavior:auto!important}'; document.head.append(s); };
  document.addEventListener('DOMContentLoaded', st);
}, NAME);
const HUES = [232, 262, 205, 18, 340, 160, 45, 280, 190, 10];
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (/\/vi\/[^/]+\//.test(u) || /yt3\.ggpht|ytimg/.test(u)) { const n = [...u].reduce((a, c) => a + c.charCodeAt(0), 0), hu = HUES[n % HUES.length];
    return req.respond({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="hsl(${hu} 55% 42%)"/><circle cx="${40 + n % 80}" cy="${30 + n % 30}" r="34" fill="hsl(${(hu + 40) % 360} 70% 62%)" opacity=".8"/><rect x="12" y="62" width="${70 + n % 50}" height="9" rx="3" fill="#fff" opacity=".9"/><rect x="12" y="75" width="${40 + n % 40}" height="6" rx="3" fill="#fff" opacity=".6"/></svg>` }); }
  if (WEEK && u.includes('/fix-results')) return req.respond({ contentType: 'application/json', body: JSON.stringify({ results: [{ day: new Date(Date.now() - 10 * 864e5).toLocaleDateString('en-CA'), videos: 1, what: 'tags on 1 video', state: 'worked', text: 'It worked. The changed videos rose 31%, from 412 views to 540 in the 7 days after. The rest of the channel rose 5% over the same days.' }] }) });
  if (u.startsWith(t.base + '/__promo')) return req.respond({ contentType: 'text/html', body: CARD });
  if (!u.startsWith(t.base) && !u.startsWith('data:') && !u.startsWith('about:')) return req.respond({ status: 204, body: '' });
  req.continue();
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

// ---------- overlay: caption, sample-data label, cursor ----------
const OV = { cap: '', capO: 0, label: true, cx: cfg.w * .6, cy: cfg.h * .55, cursor: false, ring: 0 };
async function paint() {
  const fresh = await p.evaluate(() => !document.getElementById('promo-ov'));
  await p.evaluate((o, V, base) => {
    let r = document.getElementById('promo-ov');
    if (!r) {
      r = document.createElement('div'); r.id = 'promo-ov';
      r.innerHTML = `<style>
        @font-face { font-family: PB; src: url(${base}/fonts/bricolage.woff2); font-weight: 200 800; font-display: swap; }
        @font-face { font-family: PI; src: url(${base}/fonts/instrument.woff2); font-weight: 400 700; font-display: swap; }
        #promo-ov { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
        #promo-ov .cap { position: absolute; left: 50%; transform: translateX(-50%); bottom: ${V ? 74 : 54}px; max-width: ${V ? 380 : 900}px; width: max-content; text-align: center;
          background: rgba(22,19,43,.94); color: #fff; font: 700 ${V ? 23 : 27}px/1.22 PB, sans-serif; letter-spacing: -0.015em; padding: ${V ? '14px 20px' : '14px 26px'}; border-radius: 16px; box-shadow: 0 12px 34px -10px rgba(22,19,43,.55); }
        #promo-ov .lab { position: absolute; right: ${V ? 12 : 18}px; bottom: ${V ? 22 : 14}px; background: rgba(255,255,255,.95); color: #16132b; border: 1px solid #dfddea; font: 600 ${V ? 12.5 : 13}px/1 PI, sans-serif; padding: 7px 11px; border-radius: 20px; }
        #promo-ov .cur { position: absolute; width: 26px; height: 26px; margin: -3px 0 0 -4px; }
        #promo-ov .ring { position: absolute; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; border: 3px solid #2b4bff; background: rgba(43,75,255,.16); }
      </style><div class="ring"></div><svg class="cur" viewBox="0 0 24 24"><path d="M4 2 L4 20 L9 15.5 L12.5 22.5 L15.5 21 L12 14.2 L18.5 14 Z" fill="#16132b" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><div class="cap"></div><div class="lab">Sample channel data</div>`;
      document.documentElement.append(r);
    }
    const cap = r.querySelector('.cap'); cap.textContent = o.cap; cap.style.opacity = o.cap ? o.capO : 0; cap.style.display = o.cap ? '' : 'none';
    r.querySelector('.lab').style.display = o.label ? '' : 'none';
    const c = r.querySelector('.cur'); c.style.display = o.cursor ? '' : 'none'; c.style.left = o.cx + 'px'; c.style.top = o.cy + 'px';
    const g = r.querySelector('.ring'); g.style.display = o.ring > 0 ? '' : 'none'; g.style.left = o.cx + 'px'; g.style.top = o.cy + 'px'; g.style.opacity = o.ring; g.style.transform = `scale(${1.25 - o.ring * .45})`;
  }, OV, V, t.base);
  // a new page: wait until the caption and label fonts are really there, so no frame shows an empty pill
  if (fresh) await p.evaluate(async () => { await document.fonts.load('700 27px PB', 'Sample'); await document.fonts.load('600 13px PI', 'Sample'); await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
}
let scene = 0, dir = '', n = 0, G = 0;
// Voiceover: seconds each caption's spoken line takes (ops/launch/video/demo-voiceover.md). A caption stays up at least that
// long, and marks.json records when each one starts so the audio can be laid under the film line by line.
const VO = [3.5, 3.6, 4.5, 2.6, 4.45, 3.15, 2.65, 2.75, 6.4, 3.55, 2.55, 4.8, 3.4, 2.3];
const marks = []; let vi = -1, vStart = 0;
async function fit() { if (vi < 0) return; const need = VO[vi] + .45 - (G - vStart) / 30; if (need > 0) await snap(Math.round(need * 30)); }
async function say() { await fit(); vi++; vStart = G; marks.push(+(G / 30).toFixed(3)); }
let WEEK = false;
const frames = [];
function startScene() { scene++; dir = path.join(ROOT, `s${String(scene).padStart(2, '0')}`); if (!ONLY || ONLY.includes(scene)) { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir + '.mp4', { force: true }); } fs.mkdirSync(dir, { recursive: true }); n = 0; }
const skip = () => ONLY && !ONLY.includes(scene);
async function snap(hold = 1) {
  await paint();
  const f = path.join(dir, `f${String(n++).padStart(5, '0')}.jpg`);
  await p.screenshot({ path: f, type: 'jpeg', quality: 90 });
  for (let i = 1; i < hold; i++) fs.linkSync(f, path.join(dir, `f${String(n++).padStart(5, '0')}.jpg`));
  G += Math.max(1, hold);
}
const hold = s => snap(Math.round(s * 30));
async function caption(text, k = 8) { await say(); if (OV.cap && OV.capO > 0) { for (let i = 1; i <= 5; i++) { OV.capO = 1 - i / 5; await snap(); } } OV.cap = text; for (let i = 1; i <= k; i++) { OV.capO = i / k; await snap(); } }
async function capOff(k = 6) { await fit(); for (let i = 1; i <= k; i++) { OV.capO = 1 - i / k; await snap(); } OV.cap = ''; }
const scrollY = () => p.evaluate(() => window.scrollY);
async function scrollTo(y, k = 24) { const y0 = await scrollY(); const max = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight); y = Math.max(0, Math.min(max, y)); for (let i = 1; i <= k; i++) { await p.evaluate(v => window.scrollTo(0, v), y0 + (y - y0) * ease(i / k)); await snap(); } }
async function rectOf(h) { return h.evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top + scrollY }; }); }
async function scrollToEl(h, at = .3, k = 24) { const r = await rectOf(h); await scrollTo(r.top - cfg.h * at, k); }
async function moveTo(h, k = 18) { OV.cursor = true; const r = await rectOf(h); const x0 = OV.cx, y0 = OV.cy, x1 = r.x + Math.min(r.w * .5, 40), y1 = r.y + r.h * .55; for (let i = 1; i <= k; i++) { const e = ease(i / k); OV.cx = x0 + (x1 - x0) * e; OV.cy = y0 + (y1 - y0) * e; await snap(); } }
async function press(h, after) { for (let i = 1; i <= 5; i++) { OV.ring = i / 5; await snap(); } await h.evaluate(e => e.click()); if (after) await after(); else await sleep(400); for (let i = 1; i <= 5; i++) { OV.ring = 1 - i / 5; await snap(); } OV.ring = 0; }
const byText = (sel, re, nth = 0) => p.evaluateHandle((sel, src, nth) => [...document.querySelectorAll(sel)].filter(e => new RegExp(src).test(e.textContent.trim()) && e.offsetParent !== null)[nth] || null, sel, re, nth).then(h => h.asElement());
const until = (fn, arg) => p.waitForFunction(fn, { timeout: 20000, polling: 100 }, arg);
async function go(hash) { await p.goto(t.base + '/' + hash, { waitUntil: 'networkidle0' }); await sleep(1200); await p.evaluate(() => window.scrollTo(0, 0)); }
let CARD = '';
async function card(html) { CARD = (`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  @font-face { font-family: PB; src: url(${t.base}/fonts/bricolage.woff2); font-weight: 200 800; }
  @font-face { font-family: PI; src: url(${t.base}/fonts/instrument.woff2); font-weight: 400 700; }
  html,body{margin:0;height:100%} body{background:#16132b;color:#fff;font-family:PI,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 ${V ? 30 : 60}px;box-sizing:border-box}
  .brand{display:flex;align-items:center;gap:${V ? 10 : 14}px;font:700 ${V ? 30 : 40}px/1 PB,sans-serif;letter-spacing:-.02em} .brand img{width:${V ? 40 : 52}px;height:${V ? 40 : 52}px;border-radius:12px}
  h1{font:700 ${V ? 46 : 72}px/1.02 PB,sans-serif;letter-spacing:-.04em;margin:${V ? 26 : 30}px 0 0} h1 em{font-style:normal;color:#ffc93c}
  p{font-size:${V ? 19 : 24}px;line-height:1.4;color:#cfcbe6;margin:${V ? 18 : 22}px 0 0;max-width:${V ? 360 : 820}px}
  .url{margin-top:${V ? 34 : 40}px;font:700 ${V ? 26 : 34}px/1 PB,sans-serif;background:#ffc93c;color:#16132b;padding:${V ? '14px 22px' : '16px 30px'};border-radius:999px}
  </style></head><body>${html}</body></html>`); await p.goto(t.base + '/__promo?n=' + Date.now(), { waitUntil: 'networkidle0' }); await p.evaluate(async () => { await document.fonts.load('700 40px PB'); await document.fonts.load('400 20px PI'); await document.fonts.ready; }); await sleep(400); }
const brand = `<div class="brand"><img src="${t.base}/icon.png" alt="">TubeDesk</div>`;
const rewriteLocal = () => p.evaluate(base => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let x; while ((x = w.nextNode())) if (x.nodeValue.includes(base)) x.nodeValue = x.nodeValue.split(base).join('https://app.gettubedesk.com'); }, t.base);

// ================= scenes =================
// 1. title (no channel data on screen)
startScene(); if (!skip()) {
  OV.label = false; OV.cursor = false; OV.cap = '';
  await card(`${brand}<h1>Your YouTube channel,<br><em>read for you.</em></h1><p>For small creators who want to know what to fix first.</p>`);
  await hold(2.6); OV.label = true;
}
// 2. home: it reads your channel
startScene(); if (!skip()) {
  await go('#/'); await until(() => document.querySelector('.read .headline') && document.querySelectorAll('.kpi').length > 2);
  OV.cursor = false; OV.cap = ''; await hold(.5);
  await caption('Sign in with Google. TubeDesk reads your channel.'); await hold(3.4);
  const read = await p.$('.read .headline');
  if (V) await scrollToEl(read, .2, 30);
  await caption('It tells you what is happening, in plain words.'); await hold(4.4);
}
// 3. do this first
startScene(); if (!skip()) {
  if (ONLY) { await go('#/'); await until(() => document.querySelector('.read-first')); if (V) await scrollToEl(await p.$('.read .headline'), .2, 1); }
  const first = await p.$('.read-first');
  if (V) await scrollToEl(first, .18, 26);
  OV.cx = cfg.w * .55; OV.cy = cfg.h * .8;
  await caption('Then it picks the one thing to fix first.'); await hold(2.2);
  const btn = await p.$('.read-first a.button');
  await moveTo(btn, 22); await hold(.8);
  await press(btn, async () => { await until(() => location.hash === '#/growth' && [...document.querySelectorAll('h2')].some(h => /What to fix first/.test(h.textContent))); await sleep(500); });
}
// 4. the report: which videos it holds back
startScene(); if (!skip()) {
  if (ONLY) await go('#/growth');
  await until(() => [...document.querySelectorAll('h2')].some(h => /What to fix first/.test(h.textContent)));
  const h2 = await byText('h2', '^What to fix first');
  await capOff(4);
  await scrollToEl(h2, V ? .08 : .12, 22);
  const fixIt = await p.evaluateHandle(() => [...document.querySelectorAll('.rows li')].find(li => /fewer than five tags/.test(li.textContent))?.querySelector('button')).then(h => h.asElement());
  await caption('It shows the videos it holds back.'); 
  await moveTo(fixIt, 20);
  await press(fixIt, async () => { await until(() => [...document.querySelectorAll('button.link')].some(b => b.textContent === 'Edit')); await sleep(300); });
  const tagRow = await p.evaluateHandle(() => [...document.querySelectorAll('.rows li')].find(li => /fewer than five tags/.test(li.textContent))).then(h => h.asElement());
  await scrollToEl(tagRow, V ? .08 : .1, 24); await hold(1.8);
}
// 5. editor: before and after
startScene(); if (!skip()) {
  if (ONLY) { await go('#/growth'); await until(() => [...document.querySelectorAll('h2')].some(h => /What to fix first/.test(h.textContent))); const b2 = await p.evaluateHandle(() => [...document.querySelectorAll('.rows li')].find(li => /fewer than five tags/.test(li.textContent))?.querySelector('button')).then(h => h.asElement()); await b2.click(); await until(() => [...document.querySelectorAll('button.link')].some(b => b.textContent === 'Edit')); const tr = await p.evaluateHandle(() => [...document.querySelectorAll('.rows li')].find(li => /fewer than five tags/.test(li.textContent))).then(h => h.asElement()); await scrollToEl(tr, .1, 1); OV.cap = 'It shows the videos it holds back.'; OV.capO = 1; }
  const edit = await byText('button.link', '^Edit$');
  await moveTo(edit, 18);
  await press(edit, async () => { await until(() => document.querySelector('.editor input, .editor textarea') && [...document.querySelectorAll('.editor button')].some(b => /Suggest tags/.test(b.textContent))); await sleep(300); });
  const ed = await p.$('.editor');
  await scrollToEl(ed, V ? .12 : .22, 20);
  await caption('It suggests the fix from what people search for.');
  const sug = await byText('.editor button', 'Suggest tags');
  await moveTo(sug, 16);
  const before = await p.$eval('.editor input', i => i.value);
  await press(sug, async () => { await until(b => document.querySelector('.editor input').value !== b, before); await sleep(300); });
  await hold(2);
  const prev = await byText('.editor button', 'Preview the change');
  await moveTo(prev, 16);
  await press(prev, async () => { await until(() => document.querySelector('.editor .diff')); await sleep(300); });
  const diff = await p.$('.editor .diff');
  await caption('You see the before and after.');
  await scrollToEl(diff, V ? .12 : .2, 24);
  await hold(4.4);
}
// 6. apply only on the button
startScene(); if (!skip()) {
  const apply = await byText('.editor button', 'Change it on YouTube');
  if (V) { const acts = await p.evaluateHandle(e => e.closest('.acts'), apply).then(h => h.asElement()); const r = await rectOf(acts); if (r.y > cfg.h * .55) await scrollTo((await scrollY()) + r.y - cfg.h * .4, 18); }
  await caption('Nothing changes on YouTube until you press the button.');
  await moveTo(apply, 20); await hold(1.6);
  await press(apply, async () => { await until(() => [...document.querySelectorAll('.editor .notice')].some(n => /Changed on YouTube/.test(n.textContent))); await sleep(300); });
  OV.cursor = false;
  await caption('Done. You can undo it any time.'); await hold(3.2);
}
// 7. a week later: did it work? (a sample verdict in the app's own words, on the sample channel)
startScene(); if (!skip()) {
  await capOff(4); OV.cursor = false; WEEK = true;
  await go('#/changes'); await until(() => [...document.querySelectorAll('h3')].some(h => /Did it work/.test(h.textContent)));
  // the change was made a moment ago in this film; a week has passed in the story, so its date matches the verdict's day
  await p.evaluate(d => { for (const m of document.querySelectorAll('.rows.changes .meta')) for (const x of m.childNodes) if (x.nodeType === 3 && /\d{4}/.test(x.nodeValue)) x.nodeValue = x.nodeValue.replace(/^[A-Z][a-z]{2} \d+, \d{4}/, d); }, new Date(Date.now() - 10 * 864e5).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }));
  const dw = await byText('h3', '^Did it work');
  await scrollToEl(dw, V ? .12 : .22, 1);
  await hold(.3);
  await caption('A week later, it tells you if it worked.'); await hold(6.6);
}
// 8. what to make next
startScene(); if (!skip()) {
  await capOff(4); OV.cursor = false;
  await go('#/next'); await until(() => [...document.querySelectorAll('h2')].some(h => /What should I make next/.test(h.textContent)));
  if (V) await scrollToEl(await byText('h2', 'What should I make next'), .04, 1);
  await hold(.3);
  await caption('It shows what to make next, from what already worked for you.'); await hold(3);
  const q = await byText('*', '^viewer question$');
  if (q) await scrollToEl(q, V ? .1 : .18, 60);
  await caption('Including the questions your viewers keep asking.'); await hold(3);
}
// 9. ChatGPT and Claude
startScene(); if (!skip()) {
  if (ONLY) { await go('#/next'); await until(() => [...document.querySelectorAll('h2')].some(h => /What should I make next/.test(h.textContent))); const q = await byText('*', '^viewer question$'); if (q) await scrollToEl(q, V ? .1 : .18, 1); n = 0; for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f)); OV.cursor = false; OV.cap = 'Including the questions your viewers keep asking.'; OV.capO = 1; }
  await capOff(4);
  await go('#/apps'); await until(() => document.querySelector('pre, code, .code') || /Paste this address/.test(document.body.textContent)); await rewriteLocal();
  OV.cursor = false; OV.cap = '';
  await hold(.3);
  await caption('It works inside ChatGPT and Claude.'); await hold(3.6);
  const reg = await (await fetch(t.base + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }) })).json();
  await p.goto(`${t.base}/oauth/authorize?response_type=code&client_id=${reg.client_id}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&state=x&scope=tubedesk`, { waitUntil: 'networkidle0' });
  await sleep(500);
  await say(); OV.cap = 'Connect it once. Then just ask, in your own words.'; OV.capO = 1;
  await hold(4.4);
}
// 10. end card
startScene(); if (!skip()) {
  OV.label = false; OV.cursor = false; OV.cap = '';
  await card(`${brand}<h1>Free until${V ? "<br>" : " "}January 12</h1><div class="url">gettubedesk.com</div><p>Then Creator is $9 a month, or $6 if you join before then. The Free plan stays free.</p>`);
  await say(); await hold(5);
}
await b.close(); t.stop();
fs.writeFileSync(path.join(ROOT, 'marks.json'), JSON.stringify({ marks, total: +(G / 30).toFixed(3) }));

// ---------- encode: one MP4 per scene, then join with -c copy ----------
const list = [];
for (const d of fs.readdirSync(ROOT).filter(x => /^s\d+$/.test(x)).sort()) {
  const sd = path.join(ROOT, d); if (!fs.readdirSync(sd).length) continue;
  const out = path.join(ROOT, d + '.mp4');
  if (ONLY && !ONLY.includes(Number(d.slice(1))) && fs.existsSync(out)) { list.push(`file '${out}'`); continue; }
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', path.join(sd, 'f%05d.jpg'), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', process.env.CRF || '24', '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60', '-vf', `scale=${V ? '1080:1920' : '1920:1080'}:flags=lanczos`, out]);
  list.push(`file '${out}'`);
}
fs.writeFileSync(path.join(ROOT, 'list.txt'), list.join('\n') + '\n');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(ROOT, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', path.join(ROOT, `tubedesk-demo-${V ? '1080x1920' : '1920x1080'}.mp4`)]);
console.log('done');
process.exit(0);
