// Renders the App Store screenshots (1320x2868 and 1284x2778) from the real web app, signed in to the test harness's
// sample channel, framed with a caption. Run again whenever the screens change:
//   node mobile/store/render-screenshots.mjs
// Needs Google Chrome and puppeteer-core (not a TubeDesk dependency): set CHROME and PUPPETEER_CORE if they live elsewhere.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(process.env.PUPPETEER_CORE || '/opt/npm-tools/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-shots-'));
const OUT = path.join(ROOT, 'mobile/store/screenshots');
const ICON = pathToFileURL(path.join(ROOT, 'mobile/ios/TubeDesk/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png')).href;
const { boot } = await import(pathToFileURL(path.join(ROOT, 'test/hosted-harness.mjs')).href);

// 1. the app's screens at iPhone size, as the iPhone app shows them
const s = await boot(Number(process.env.PORT || 5214), { TUBEDESK_LAUNCH_PLAN: 'creator' });
for (let i = 0; i < 60; i++) { const h = await s.call('/api/app/home'); if (h.connected && !h.stillLoading) break; await new Promise(r => setTimeout(r, 300)); }
let browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 TubeDeskApp/1.0');
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
for (const c of s.cookie.split('; ')) { const [n, v] = c.split('='); await page.setCookie({ name: n, value: v, url: s.base }); }
// what the iPhone app adds to every page (mobile/ios/TubeDesk/InAppScript.swift): no plans or billing
await page.evaluateOnNewDocument(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = 'a[href="#/plan"], #plan, .card.founding { display: none !important; }'; document.head.append(st); }));
const routes = ['', 'growth', 'next', 'do', 'media-kit', 'charts'];
for (const r of routes) {
  await page.goto(s.base + '/#/' + r, { waitUntil: 'networkidle0' });
  await new Promise(res => setTimeout(res, 1500));
  await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); for (const i of document.images) if (i.complete && !i.naturalWidth) i.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; });
  if (process.env.SCROLL) await page.evaluate(y => window.scrollTo(0, y), Number(process.env.SCROLL));
  await new Promise(res => setTimeout(res, 300));
  await page.screenshot({ path: `${TMP}/raw-${r || 'home'}.png` });
}
await browser.close(); s.stop();

// 2. each screen in a phone frame under its caption
const FONTS = pathToFileURL(path.join(ROOT, 'src/cloud/pages/fonts')).href;
const shots = [
  ['home', 'Your channel, in plain words', 'Views, subscribers and what is really going on, every time you open the app.'],
  ['notify', 'Told when a fix worked', 'A notification when your weekly summary is ready, and when a change brought more views.'],
  ['growth', 'Why isn\u2019t it growing?', 'A report that grades your channel and points at the fix worth making first.'],
  ['next', 'Know what to make next', 'Topics your viewers already asked for, from your own best videos.'],
  ['do', 'Answer viewers in seconds', 'Questions nobody has answered yet. You write the reply; TubeDesk posts it.'],
  ['charts', 'Growth charts that explain themselves', 'Every chart starts with what it shows, in one sentence.'],
  ['media-kit', 'Send sponsors your media kit', 'Your real numbers on one page, shared as a PDF from the share sheet.'],
];
const sizes = [[1320, 2868, '6.9-inch'], [1284, 2778, '6.5-inch']];
browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox', '--allow-file-access-from-files'] });
const page2 = await browser.newPage();
for (const [W, H, label] of sizes) {
  fs.mkdirSync(`${OUT}/${label}`, { recursive: true });
  let i = 0;
  for (const [name, title, sub] of shots) {
    i++;
    const img = name === 'notify' ? 'raw-home.png' : `raw-${name}.png`;
    const banner = name === 'notify' ? `<div class="push"><div class="app"></div><div class="pt"><b>Your fix worked on The Parent Plan</b><span>now</span></div><p>The changed videos rose 40%, from 1,210 views to 1,694 in the 7 days after.</p></div>` : '';
    const html = `<!doctype html><html><head><style>
      @font-face { font-family: B; src: url(${FONTS}/bricolage.woff2); font-weight: 200 800; }
      @font-face { font-family: I; src: url(${FONTS}/instrument.woff2); font-weight: 400 700; }
      * { box-sizing: border-box; margin: 0; }
      body { width: ${W / 3}px; height: ${H / 3}px; background: #16132b; color: #fff; font-family: I, sans-serif; overflow: hidden; position: relative; }
      .cap { padding: ${H / 3 * 0.075}px 30px 0; text-align: center; }
      h1 { font: 800 34px/1.04 B, sans-serif; letter-spacing: -0.03em; }
      h1 em { font-style: normal; color: #ffc93c; }
      p.sub { margin: 12px auto 0; max-width: 340px; font-size: 16.5px; line-height: 1.38; color: #cfcbe6; }
      .phone { position: absolute; left: 50%; transform: translateX(-50%); top: ${H / 3 * 0.285}px; width: ${W / 3 * 0.82}px; height: ${H / 3}px; border-radius: 48px; background: #000; padding: 10px; box-shadow: 0 30px 60px -20px rgba(0,0,0,.6); }
      .screen { width: 100%; height: 100%; border-radius: 38px; overflow: hidden; background: #fff; position: relative; }
      .bar { height: 44px; display: flex; align-items: center; justify-content: space-between; padding: 4px 26px 0; color: #000; font: 600 15px/1 -apple-system, I, sans-serif; }
      .bar .r { display: flex; gap: 5px; align-items: center; }
      .bar .bat { width: 24px; height: 11px; border: 1.5px solid #000; border-radius: 3px; position: relative; }
      .bar .bat::after { content: ""; position: absolute; inset: 1.5px; right: 4px; background: #000; border-radius: 1px; }
      .bar .sig { display: flex; gap: 2px; align-items: flex-end; } .bar .sig i { width: 3px; background: #000; border-radius: 1px; }
      .screen img { width: 100%; display: block; }
      .sample { position: absolute; right: 18px; bottom: ${H / 3 * 0.03}px; z-index: 3; background: rgba(22,19,43,.88); color: #fff; font: 600 12px/1 I, sans-serif; padding: 7px 11px; border-radius: 20px; }
      .push { position: absolute; left: 10px; right: 10px; top: 52px; background: rgba(245,245,247,.97); color: #000; border-radius: 22px; padding: 12px 14px 12px 58px; box-shadow: 0 12px 30px -8px rgba(0,0,0,.35); font: 14px/1.3 -apple-system, I, sans-serif; z-index: 2; }
      .push .app { position: absolute; left: 12px; top: 13px; width: 36px; height: 36px; border-radius: 9px; background: url(${ICON}) center/cover; }
      .push .pt { display: flex; justify-content: space-between; gap: 8px; } .push .pt span { color: #8a8a8e; font-size: 13px; }
      .push p { margin-top: 2px; }
    </style></head><body>
      <div class="cap"><h1>${title}</h1><p class="sub">${sub}</p></div>
      <div class="phone"><div class="screen">
        <div class="bar"><span>9:41</span><span class="r"><span class="sig"><i style="height:4px"></i><i style="height:6px"></i><i style="height:8px"></i><i style="height:10px"></i></span><span class="bat"></span></span></div>
        ${banner}<img src="${pathToFileURL(path.join(TMP, img)).href}">
      </div></div>
      <div class="sample">Sample channel data</div>
    </body></html>`;
    fs.writeFileSync(path.join(TMP, 'compose.html'), html);
    await page2.setViewport({ width: W / 3, height: H / 3, deviceScaleFactor: 3 });
    await page2.goto(pathToFileURL(path.join(TMP, 'compose.html')).href, { waitUntil: 'load' });
    await page2.evaluate(() => document.fonts.ready);
    await page2.screenshot({ path: `${OUT}/${label}/${String(i).padStart(2, '0')}-${name}.png` });
  }
}
await browser.close();
process.exit(0);
