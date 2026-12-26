// Real app screens (test harness, sample channel) for the social images. Element crops at 2x.
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url'; import nodePath from 'node:path';
// Needs Google Chrome and puppeteer-core (not a TubeDesk dependency): set CHROME and PUPPETEER_CORE if they live elsewhere.
const REPO = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../../../..');
const WORK = process.env.PROMO_WORK || '/tmp/tubedesk-promo';
const puppeteer = createRequire(process.env.PUPPETEER_CORE || '/tmp/work/node_modules/')('puppeteer-core');
 import fs from 'node:fs';
const { boot } = await import(nodePath.join(REPO, 'test/hosted-harness.mjs'));
const OUT = WORK + '/shots/'; fs.mkdirSync(OUT, { recursive: true });
const t = await boot(5540, { TUBEDESK_LAUNCH_PLAN: 'creator' });
for (let i = 0; i < 60; i++) { const hm = await t.call('/api/app/home'); if (hm.connected && !hm.stillLoading) break; await new Promise(r => setTimeout(r, 500)); }
const b = await puppeteer.launch({ executablePath: (process.env.CHROME || '/usr/bin/google-chrome'), args: ['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'] });
const p = await b.newPage(); await p.setBypassServiceWorker(true);
await p.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
for (const c of t.cookie.split('; ')) { const i = c.indexOf('='); await p.setCookie({ name: c.slice(0, i), value: c.slice(i + 1), url: t.base }); }
await p.evaluateOnNewDocument((NAME) => {
  try { localStorage.setItem('td_install_hint', 'not-now'); } catch {}
  const re = /the ?parent ?plan/i; const sw = v => v.replace(/@TheParentPlan/g, '@CaringForMumAndDad').replace(/The Parent Plan/g, NAME).replace(/theparentplan/gi, 'caringformumanddad');
  const fix = root => { if (root.nodeType === 3) { if (re.test(root.nodeValue)) root.nodeValue = sw(root.nodeValue); return; } const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (re.test(n.nodeValue)) n.nodeValue = sw(n.nodeValue); };
  document.addEventListener('DOMContentLoaded', () => { fix(document.body); new MutationObserver(ms => { for (const m of ms) for (const x of m.addedNodes) fix(x); }).observe(document.body, { childList: true, subtree: true }); const s = document.createElement('style'); s.textContent = '*{transition:none!important;animation:none!important;caret-color:transparent!important}'; document.head.append(s); });
}, 'Caring for Mum & Dad');
const HUES = [232, 262, 205, 18, 340, 160, 45, 280, 190, 10];
await p.setRequestInterception(true);
p.on('request', req => { const u = req.url();
  if (/\/vi\/[^/]+\//.test(u) || /yt3\.ggpht|ytimg/.test(u)) { const n = [...u].reduce((a, c) => a + c.charCodeAt(0), 0), hu = HUES[n % HUES.length]; return req.respond({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="hsl(${hu} 55% 42%)"/><circle cx="${40 + n % 80}" cy="${30 + n % 30}" r="34" fill="hsl(${(hu + 40) % 360} 70% 62%)" opacity=".8"/></svg>` }); }
  if (!u.startsWith(t.base) && !u.startsWith('data:')) return req.respond({ status: 204, body: '' }); req.continue(); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = fn => p.waitForFunction(fn, { timeout: 20000, polling: 100 });
const go = async h => { await p.goto(t.base + '/' + h, { waitUntil: 'networkidle0' }); await sleep(1200); };
const shot = async (name, el, pad = 16) => { const h = typeof el === 'string' ? await p.$(el) : el; await h.evaluate(e => e.scrollIntoView({ block: 'center' })); await sleep(200); const r = await h.boundingBox(); const sy = await p.evaluate(() => scrollY); r.y += sy; await p.screenshot({ captureBeyondViewport: true, path: OUT + name + '.png', clip: { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 } }); console.log(name, Math.round(r.width), Math.round(r.height)); };
// home read
await go('#/'); await until(() => document.querySelector('.read .headline') && document.querySelector('.read-first'));
await shot('read', '.read', 0);
await shot('kpis', '.kpis', 8);
// report
await go('#/growth'); await until(() => [...document.querySelectorAll('h2')].some(h => /What to fix first/.test(h.textContent)));
await shot('report', 'section.view', 8);
// fix: preview -> diff
const tagsBtn = (await p.evaluateHandle(() => [...document.querySelectorAll('.rows li')].find(li => /fewer than five tags/.test(li.textContent))?.querySelector('button'))).asElement();
await tagsBtn.click(); await until(() => [...document.querySelectorAll('button.link')].some(b => b.textContent === 'Edit'));
await (await p.evaluateHandle(() => [...document.querySelectorAll('button.link')].find(b => b.textContent === 'Edit'))).asElement().click();
await until(() => document.querySelector('.editor input'));
await (await p.evaluateHandle(() => [...document.querySelectorAll('.editor button')].find(b => /Suggest tags/.test(b.textContent)))).asElement().click();
await until(() => document.querySelector('.editor input').value.split(',').length > 5);
await (await p.evaluateHandle(() => [...document.querySelectorAll('.editor button')].find(b => /Preview the change/.test(b.textContent)))).asElement().click();
await until(() => document.querySelector('.editor .diff'));
await shot('diff', (await p.evaluateHandle(() => document.querySelector('.editor .diff').parentElement)).asElement(), 10);
await (await p.evaluateHandle(() => [...document.querySelectorAll('.editor button')].find(b => /Change it on YouTube/.test(b.textContent)))).asElement().click();
await until(() => [...document.querySelectorAll('.editor .notice')].some(n => /Changed on YouTube/.test(n.textContent)));
await shot('changed', '.editor', 10);
// changes log
await go('#/changes'); await sleep(800); await shot('changes', 'section.view', 8);
// apps + consent
await go('#/apps'); await p.evaluate(base => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let x; while ((x = w.nextNode())) if (x.nodeValue.includes(base)) x.nodeValue = x.nodeValue.split(base).join('https://app.gettubedesk.com'); }, t.base);
await shot('apps', 'section.view', 8);
const reg = await (await fetch(t.base + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }) })).json();
await p.goto(`${t.base}/oauth/authorize?response_type=code&client_id=${reg.client_id}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&state=x`, { waitUntil: 'networkidle0' }); await sleep(400);
await shot('consent', 'main, body > div, body', 0).catch(async () => { await p.screenshot({ path: OUT + 'consent.png', fullPage: true }); });
// free check (signed out page, sample channel through the mock)
const p2 = await b.newPage(); await p2.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
await p2.goto(t.base + '/check', { waitUntil: 'networkidle0' }); await sleep(500);
await p2.screenshot({ path: OUT + 'check-empty.png', fullPage: true });
const inp = await p2.$('input'); if (inp) { await inp.type('@TheParentPlan'); await p2.keyboard.press('Enter'); await sleep(4000); }
await p2.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) n.nodeValue = n.nodeValue.replace(/@TheParentPlan/gi, '@CaringForMumAndDad').replace(/The Parent Plan/g, 'Caring for Mum & Dad'); for (const i of document.querySelectorAll('input')) i.value = i.value.replace(/@TheParentPlan/i, '@CaringForMumAndDad'); });
await p2.screenshot({ path: OUT + 'check.png', fullPage: true });
await b.close(); t.stop(); process.exit(0);
