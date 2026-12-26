// Social images for the X and LinkedIn drafts, built from real app screens (sample channel), in the site's style.
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url'; import nodePath from 'node:path';
// Needs Google Chrome and puppeteer-core (not a TubeDesk dependency): set CHROME and PUPPETEER_CORE if they live elsewhere.
const REPO = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../../../..');
const WORK = process.env.PROMO_WORK || '/tmp/tubedesk-promo';
const puppeteer = createRequire(process.env.PUPPETEER_CORE || '/tmp/work/node_modules/')('puppeteer-core');
 import fs from 'node:fs'; import { pathToFileURL } from 'node:url';
const S = WORK + '/shots/'; const OUT = REPO + '/ops/launch/assets/'; fs.mkdirSync(OUT, { recursive: true });
const F = pathToFileURL(REPO + '/docs/fonts/').href;
const img = (f, crop) => ({ src: pathToFileURL(S + f).href, crop });
const items = [
  { file: 'x-1-free-check', w: 1200, h: 675, kicker: 'Free channel check', h1: 'Three things to check on any <em>small channel.</em>', p: 'Descriptions, tags and titles on your last 15 uploads. No sign-up.', url: 'app.gettubedesk.com/check', shots: [img('check.png', [664, 1520, 1232, 580])] },
  { file: 'x-2-before-after', w: 1200, h: 675, kicker: 'Fixes with undo', h1: 'See the before and after. <em>Then</em> press the button.', p: 'Nothing changes on YouTube until you do. Undo puts it back.', url: 'gettubedesk.com', shots: [img('diff.png'), img('changed.png', [0, 392, 1760, 262])] },
  { file: 'x-3-chatgpt-claude', w: 1200, h: 675, kicker: 'Works in ChatGPT and Claude', h1: 'Ask your AI about <em>your channel.</em>', p: 'Add one connector. No API keys, no AI credits to buy.', url: 'gettubedesk.com', shots: [img('consent.png', [660, 60, 1240, 1060])] },
  { file: 'x-4-thread', w: 1200, h: 675, kicker: 'A vidIQ alternative', h1: 'Your channel in plain words, and <em>one thing to fix first.</em>', p: 'Free until January 12. Then Creator is $9 a month.', url: 'gettubedesk.com', shots: [img('read.png')] },
  { file: 'linkedin-1-plain-words', w: 1200, h: 627, kicker: 'TubeDesk', h1: 'A number means nothing until someone says <em>what to do.</em>', p: 'TubeDesk reads a YouTube channel in plain sentences, then picks one thing to fix first.', url: 'gettubedesk.com', shots: [img('read.png')] },
  { file: 'linkedin-2-agencies', w: 1200, h: 627, kicker: 'For agencies and teams', h1: 'Every change logged. <em>Then: did it work?</em>', p: 'Who changed what and when, with undo, and a check against the rest of the channel once YouTube has a full week of numbers.', url: 'gettubedesk.com/pricing', shots: [img('changes.png', [0, 0, 1992, 1000])] },
];
const b = await puppeteer.launch({ executablePath: (process.env.CHROME || '/usr/bin/google-chrome'), args: ['--no-sandbox', '--allow-file-access-from-files', '--force-color-profile=srgb'] });
const p = await b.newPage();
for (const it of items) {
  // each shot is drawn from its own crop: [x, y, w, h] in the 2x screenshot
  const shots = it.shots.map(s => s.crop ? `<div class="crop" style="aspect-ratio:${s.crop[2]}/${s.crop[3]}"><img src="${s.src}" style="position:absolute;left:${-s.crop[0] / s.crop[2] * 100}%;top:${-s.crop[1] / s.crop[3] * 100}%;width:VAR"></div>` : `<div class="crop"><img src="${s.src}" style="width:100%;display:block"></div>`);
  const html = `<!doctype html><html><head><style>
    @font-face { font-family: B; src: url(${F}bricolage.woff2); font-weight: 200 800; }
    @font-face { font-family: I; src: url(${F}instrument.woff2); font-weight: 400 700; }
    *{box-sizing:border-box;margin:0} body{width:${it.w}px;height:${it.h}px;overflow:hidden;background:#fff;font-family:I,sans-serif;color:#16132b;display:grid;grid-template-columns:470px 1fr;}
    .say{padding:${it.h > 650 ? 56 : 48}px 20px 0 56px;display:flex;flex-direction:column;}
    .brand{font:800 24px/1 B,sans-serif;letter-spacing:-.02em;display:flex;align-items:center} .brand::before{content:"";width:16px;height:16px;border-radius:4px;background:#2b4bff;margin-right:10px;transform:rotate(12deg)}
    .kick{margin-top:${it.h > 650 ? 54 : 40}px;font:600 15px/1 I,sans-serif;color:#2b4bff;text-transform:uppercase;letter-spacing:.06em}
    h1{margin-top:14px;font:700 ${it.h1.length > 60 ? 44 : 50}px/1.02 B,sans-serif;letter-spacing:-.04em} h1 em{font-style:normal;color:#2b4bff}
    p{margin-top:18px;font-size:20px;line-height:1.4;color:#5d5977;max-width:390px}
    .url{margin-top:auto;margin-bottom:${it.h > 650 ? 52 : 44}px;align-self:flex-start;font:700 20px/1 B,sans-serif;background:#16132b;color:#fff;padding:13px 20px;border-radius:999px}
    .stage{background:#f1f0f7;position:relative;display:flex;flex-direction:column;justify-content:center;gap:16px;padding:40px 40px 60px 40px}
    .crop{position:relative;overflow:hidden;background:#fff;border-radius:14px;box-shadow:0 0 0 1px rgba(22,19,43,.08),0 24px 50px -24px rgba(22,19,43,.35);width:100%}
    .lab{position:absolute;right:22px;bottom:18px;background:#fff;border:1px solid #dfddea;font:600 14px/1 I,sans-serif;padding:8px 12px;border-radius:20px;color:#16132b}
  </style></head><body><div class="say"><div class="brand">TubeDesk</div><div class="kick">${it.kicker}</div><h1>${it.h1}</h1><p>${it.p}</p><div class="url">${it.url}</div></div>
  <div class="stage">${shots.join('')}<div class="lab">Sample channel data</div></div></body></html>`;
  // VAR: image width relative to the crop box = full screenshot width / crop width
  let out = html;
  for (const s of it.shots) if (s.crop) { const { default: sz } = { default: null }; }
  fs.writeFileSync(WORK + '/social.html', out);
  await p.setViewport({ width: it.w, height: it.h, deviceScaleFactor: 1 });
  await p.goto(pathToFileURL(WORK + '/social.html').href, { waitUntil: 'load' });
  await p.evaluate(async () => { await document.fonts.ready; for (const im of document.images) { if (!im.complete) await new Promise(r => im.onload = r); } for (const c of document.querySelectorAll('.crop')) { const im = c.querySelector('img'); if (im.style.width === 'VAR' || im.getAttribute('style').includes('VAR')) { const r = c.style.aspectRatio.split('/').map(Number); im.style.width = (im.naturalWidth / r[0] * 100) + '%'; } } });
  // fit the screens in the stage: shrink the stack if it is taller than the room
  await p.evaluate(() => { const st = document.querySelector('.stage'); const cs = [...st.querySelectorAll('.crop')]; const room = st.clientHeight - 100 - (cs.length - 1) * 16; const total = cs.reduce((a, c) => a + c.getBoundingClientRect().height, 0); if (total > room) { const k = room / total; for (const c of cs) { c.style.width = (k * 100) + '%'; c.style.alignSelf = 'center'; } } });
  await p.screenshot({ path: OUT + it.file + '.jpg', type: 'jpeg', quality: 88 });
  console.log(it.file);
}
await b.close(); process.exit(0);
