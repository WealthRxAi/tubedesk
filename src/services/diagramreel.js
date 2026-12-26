// Diagram reels: an animated workflow map (nodes, arrows, pop-up panels, a camera that travels the chain) rendered
// frame by frame in headless Chrome and encoded with ffmpeg. No npm dependencies: Chrome is driven over the DevTools
// protocol with a small built-in WebSocket client, so it works on any Node version TubeDesk supports.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const PAGE_FILE = new URL('./diagramreel.page.js', import.meta.url);

export const ICONS = ['spark', 'search', 'doc', 'check', 'chat', 'chart', 'clock', 'phone', 'mic', 'image', 'video', 'play', 'bulb', 'gear', 'shield', 'dollar', 'user', 'users', 'mail', 'calendar', 'bolt', 'list', 'link', 'lock', 'globe', 'code', 'robot', 'folder', 'star', 'alert', 'eye', 'edit', 'heart', 'brain', 'target', 'refresh', 'upload', 'download', 'database'];
export const PANEL_TYPES = ['list', 'steps', 'stats', 'chat', 'phone', 'compare', 'quote', 'children', 'none'];

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const words = (s, n) => clip(s, 200).split(' ').filter(Boolean).slice(0, n).join(' ');
const iconOf = s => (ICONS.includes(String(s || '').toLowerCase()) ? String(s).toLowerCase() : 'spark');
const listOf = (a, n, f) => (Array.isArray(a) ? a : []).map(f).filter(Boolean).slice(0, n);

/** Clean one scene's node + panel from the script agent: known types and icons only, short texts, sane counts. */
export function cleanScene(s = {}) {
  const node = { title: words(s.node?.title, 4) || words(s.line, 3), sub: words(s.node?.sub, 6), icon: iconOf(s.node?.icon), ...(s.node?.section ? { section: words(s.node.section, 3) } : {}), ...(s.node?.handoff ? { handoff: words(s.node.handoff, 3) } : {}) };
  const p = s.panel && typeof s.panel === 'object' ? s.panel : {};
  const type = PANEL_TYPES.includes(p.type) ? p.type : 'none';
  const base = { type, ...(p.title ? { title: words(p.title, 6) } : {}), ...(p.sub ? { sub: words(p.sub, 8) } : {}), ...(p.icon ? { icon: iconOf(p.icon) } : {}) };
  const item = it => { if (typeof it === 'string') return { text: words(it, 7) }; if (!it || !(it.text || it.label)) return null; return { text: words(it.text || it.label, 7), ...(it.tag ? { tag: words(it.tag, 2) } : {}), ...(it.hi ? { hi: true } : {}) }; };
  let panel = base;
  if (type === 'list') panel = { ...base, items: listOf(p.items, 5, item) };
  else if (type === 'steps') panel = { ...base, items: listOf(p.items, 4, item) };
  else if (type === 'stats') panel = { ...base, items: listOf(p.items, 4, it => (it && it.value != null ? { value: clip(it.value, 10), label: words(it.label, 4) } : null)) };
  else if (type === 'chat') panel = { type, messages: listOf(p.messages, 3, m => (m && m.text ? { from: /^(ai|assistant|bot|claude|chatgpt|agent)$/i.test(m.from || '') ? 'ai' : 'you', text: words(m.text, 16) } : null)) };
  else if (type === 'phone') panel = { type, app: words(p.app, 2) || 'Agent', title: words(p.title, 7), body: words(p.body, 18), ...(p.button ? { button: words(p.button, 2) } : {}) };
  else if (type === 'compare') { const side = x => ({ title: words(x?.title, 3), items: listOf(x?.items, 3, item) }); panel = { type, left: side(p.left), right: side(p.right) }; }
  else if (type === 'quote') panel = { type, text: words(p.text, 16), ...(p.by ? { by: words(p.by, 4) } : {}) };
  else if (type === 'children') panel = { type, items: listOf(p.items, 4, it => (it && (it.label || it.text) ? { label: words(it.label || it.text, 2), icon: iconOf(it.icon) } : null)) };
  const empty = (type === 'list' || type === 'steps' || type === 'stats' || type === 'children') ? !panel.items.length : type === 'chat' ? !panel.messages.length : type === 'compare' ? !(panel.left.items.length || panel.right.items.length) : type === 'quote' ? !panel.text : type === 'phone' ? !panel.title : false;
  return { node, panel: empty ? { type: 'none' } : panel };
}

/** All on-screen text of a scene, for the fact checker. */
export function sceneText(s) {
  const p = s.panel || {}; const out = [s.node?.title, s.node?.sub, p.title, p.sub, p.text, p.by, p.app, p.body, p.button];
  for (const it of [...(p.items || []), ...(p.left?.items || []), ...(p.right?.items || []), ...(p.messages || [])]) out.push(it.text, it.label, it.value, it.tag);
  if (p.left?.title) out.push(p.left.title); if (p.right?.title) out.push(p.right.title);
  return out.filter(Boolean).join(' · ');
}

/** Shorten a scene's panel (used when the frame check finds crowded or cut-off text). */
export function trimScene(s) {
  const p = JSON.parse(JSON.stringify(s.panel || {}));
  const cut = t => words(t, 4);
  for (const k of ['title', 'sub', 'text', 'body']) if (p[k]) p[k] = k === 'body' || k === 'text' ? words(p[k], 10) : cut(p[k]);
  for (const arr of [p.items, p.left?.items, p.right?.items, p.messages]) if (Array.isArray(arr)) { arr.splice(3); for (const it of arr) { if (it.text) it.text = it.text === undefined ? it.text : (p.type === 'chat' ? words(it.text, 9) : cut(it.text)); if (it.label) it.label = words(it.label, 2); } }
  return { ...s, node: { ...s.node, title: words(s.node?.title, 3), sub: words(s.node?.sub, 4) }, panel: p };
}

// ---------- Chrome ----------
export function findChrome(configured) {
  const home = os.homedir();
  const list = [configured, process.env.TUBEDESK_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'];
  for (const p of list) if (p && fs.existsSync(p)) return p;
  for (const base of [path.join(home, 'Library/Caches/ms-playwright'), path.join(home, '.cache/ms-playwright')]) {
    try {
      for (const d of fs.readdirSync(base).filter(d => /^chromium/.test(d)).sort().reverse()) {
        for (const rel of ['chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium', 'chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-linux64/chrome-headless-shell']) {
          const p = path.join(base, d, rel); if (fs.existsSync(p)) return p;
        }
      }
    } catch { /* not there */ }
  }
  return null;
}

/** Minimal WebSocket client (text frames only) — enough for the DevTools protocol. */
function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url); const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
    req.on('error', reject);
    req.on('response', r => reject(new Error(`DevTools refused the WebSocket (${r.statusCode})`)));
    req.on('upgrade', (_res, sock) => {
      sock.setNoDelay(true);
      let buf = Buffer.alloc(0), parts = [];
      const client = { onmessage: null, onclose: null,
        send(text) {
          const data = Buffer.from(text); const mask = crypto.randomBytes(4); let head;
          if (data.length < 126) { head = Buffer.alloc(2); head[1] = 0x80 | data.length; }
          else if (data.length < 65536) { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(data.length, 2); }
          else { head = Buffer.alloc(10); head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
          head[0] = 0x81; const out = Buffer.alloc(data.length); for (let i = 0; i < data.length; i++) out[i] = data[i] ^ mask[i & 3];
          sock.write(Buffer.concat([head, mask, out]));
        },
        close() { try { sock.end(); sock.destroy(); } catch { /* gone */ } } };
      sock.on('data', d => {
        buf = Buffer.concat([buf, d]);
        for (;;) {
          if (buf.length < 2) break;
          const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80; let len = buf[1] & 0x7f, off = 2;
          if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
          else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
          const mk = masked ? buf.subarray(off, off + 4) : null; if (masked) off += 4;
          if (buf.length < off + len) break;
          let payload = buf.subarray(off, off + len); buf = buf.subarray(off + len);
          if (mk) { payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= mk[i & 3]; }
          if (op === 0x8) { client.close(); break; }
          if (op === 0x9) { const h = Buffer.from([0x8a, 0x80 | payload.length]); const m = crypto.randomBytes(4); const o = Buffer.from(payload); for (let i = 0; i < o.length; i++) o[i] ^= m[i & 3]; sock.write(Buffer.concat([h, m, o])); continue; }
          if (op === 0x1 || op === 0x2 || op === 0x0) { parts.push(payload); if (fin) { const msg = Buffer.concat(parts).toString('utf8'); parts = []; client.onmessage?.(msg); } }
        }
      });
      sock.on('close', () => client.onclose?.());
      sock.on('error', () => client.onclose?.());
      resolve(client);
    });
    req.end();
  });
}
const getJson = (port, p, method = 'GET') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, method }, res => { let s = ''; res.on('data', d => { s += d; }); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error(`DevTools ${p}: ${s.slice(0, 120)}`)); } }); });
  req.on('error', reject); req.end();
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function openChrome(chromePath) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-diagram-'));
  const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--force-device-scale-factor=1', '--window-size=1080,1920', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${dir}`, 'about:blank'];
  if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox');
  const proc = spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let errText = ''; proc.stderr.on('data', d => { errText = (errText + d).slice(-2000); });
  let exited = null; proc.on('exit', c => { exited = c; });
  const portFile = path.join(dir, 'DevToolsActivePort'); let port = null;
  for (let k = 0; k < 150 && !port; k++) { if (exited !== null) break; try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]) || null; } catch { /* not yet */ } if (!port) await sleep(100); }
  const close = () => { try { proc.kill('SIGKILL'); } catch { /* gone */ } setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 500); };
  if (!port) { close(); throw new Error(`Chrome did not start for the diagram reel (${chromePath}): ${errText.trim().split('\n').slice(-3).join(' | ').slice(0, 300) || `exit ${exited}`}`); }
  let target = null;
  for (let k = 0; k < 50 && !target; k++) { try { target = (await getJson(port, '/json/list')).find(t => t.type === 'page' && t.webSocketDebuggerUrl); } catch { /* not yet */ } if (!target) await sleep(100); }
  if (!target) { close(); throw new Error('Chrome started but exposed no page for the diagram reel.'); }
  const ws = await wsConnect(target.webSocketDebuggerUrl);
  let seq = 0; const waiting = new Map();
  ws.onmessage = m => { const j = JSON.parse(m); if (j.id && waiting.has(j.id)) { const w = waiting.get(j.id); waiting.delete(j.id); j.error ? w.reject(new Error(`${j.error.message}`)) : w.resolve(j.result); } };
  ws.onclose = () => { for (const w of waiting.values()) w.reject(new Error('Chrome closed during the diagram reel')); waiting.clear(); };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  return { cdp, close: () => { ws.close(); close(); } };
}

export function pageHtml(spec) {
  const js = fs.readFileSync(PAGE_FILE, 'utf8');
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000;overflow:hidden}canvas{display:block}</style></head><body><canvas id="c"></canvas><script>window.SPEC=${JSON.stringify(spec).replace(/</g, '\\u003c')};</script><script>${js}</script></body></html>`;
}

/**
 * Render a silent diagram reel.
 * spec: { title: [line1, line2], brand, palette, scenes: [{ node, panel }], times: [{start, end}] (seconds on the video),
 *         words: [{word, start, end}], groups: [{text, start, end}], voiceEnd, total }
 */
export async function renderDiagram(spec, { output, ffmpeg, chrome, fps = 30, stills = null, log = () => {} } = {}) {
  const chromePath = findChrome(chrome);
  if (!chromePath) throw new Error('Diagram reels need Google Chrome (or Chromium/Edge/Brave) installed on this computer. Install Chrome, or set chrome_path in Settings.');
  if (!ffmpeg && !stills) throw new Error('ffmpeg not found');
  const dir = path.dirname(output || stills?.dir); fs.mkdirSync(dir, { recursive: true });
  const htmlFile = path.join(dir, `diagram-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(htmlFile, pageHtml(spec));
  const ch = await openChrome(chromePath);
  try {
    await ch.cdp('Page.enable');
    await ch.cdp('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false });
    await ch.cdp('Page.navigate', { url: 'file://' + htmlFile });
    let ready = false;
    for (let k = 0; k < 200 && !ready; k++) { try { ready = (await ch.cdp('Runtime.evaluate', { expression: 'window.__ready === true', returnByValue: true })).result.value === true; } catch { /* navigating */ } if (!ready) await sleep(50); }
    if (!ready) { const e = await ch.cdp('Runtime.evaluate', { expression: 'typeof window.draw', returnByValue: true }).catch(() => null); throw new Error(`The diagram page did not load (${e?.result?.value || 'no page'}).`); }
    const frameAt = async t => {
      const r = await ch.cdp('Runtime.evaluate', { expression: `draw(${t.toFixed(4)})`, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`diagram page error: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`.slice(0, 400));
      return Buffer.from(String(r.result.value).replace(/^data:image\/jpeg;base64,/, ''), 'base64');
    };
    if (stills) { const out = []; for (const t of stills.times) { const f = path.join(stills.dir, `still-${t.toFixed(2)}.jpg`); fs.writeFileSync(f, await frameAt(t)); out.push(f); } return out; }
    const total = Number(spec.total) || 10, frames = Math.ceil(total * fps);
    const ff = spawn(ffmpeg, ['-y', '-v', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(fps), '-movflags', '+faststart', output], { stdio: ['pipe', 'ignore', 'pipe'] });
    let ffErr = ''; ff.stderr.on('data', d => { ffErr = (ffErr + d).slice(-2000); });
    const done = new Promise((resolve, reject) => { ff.on('error', reject); ff.on('exit', c => (c === 0 ? resolve() : reject(new Error(`ffmpeg (diagram) exited ${c}: ${ffErr.trim().slice(-300)}`)))); });
    const started = Date.now();
    for (let f = 0; f < frames; f++) {
      const jpg = await frameAt(f / fps);
      if (!ff.stdin.write(jpg)) await new Promise(r => ff.stdin.once('drain', r));
      if (f && f % 300 === 0) log(`diagram frames ${f}/${frames} (${Math.round((Date.now() - started) / 1000)} s)`);
    }
    ff.stdin.end(); await done;
    log(`diagram rendered: ${frames} frames in ${Math.round((Date.now() - started) / 1000)} s`);
    return output;
  } finally { ch.close(); fs.rmSync(htmlFile, { force: true }); }
}
