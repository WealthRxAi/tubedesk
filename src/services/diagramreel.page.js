// Diagram reel — draws one frame of an animated workflow map onto a 1080×1920 canvas.
// Loaded into headless Chrome by diagramreel.js; window.SPEC holds the reel, window.draw(t) returns a JPEG data URL.
// The camera travels along a chain of nodes (one per scene); each node lights up, a panel pops up above it showing
// the concrete thing being said (a list, a chat, numbers, a phone…), the node gets a check when its scene ends, and
// the reel ends by zooming out to the whole map. A caption pill follows the voice word by word.
(() => {
  if (typeof window === 'undefined') return; // a browser script: importing it on the server (tests load every service) does nothing
  const W = 1080, H = 1920;
  const S = window.SPEC || {};
  const P = Object.assign({ bg: '#0d1117', accent: '#3ddc97', text: '#f0f4f8', muted: '#8b949e' }, S.palette || {});
  const HOT = S.hot || '#ff7a45', NODE = '#1a2029', CARD = '#151b23', ROW = '#1f2731', EDGE_PENDING = '#3a4f7a', BORDER = '#30363d', BAD = '#f85149', BLUE = '#2f81f7';
  const FONT = '"SF Pro Display", "Inter", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
  const cv = document.getElementById('c'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');

  // ---------- helpers ----------
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const ease = p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const easeOut = p => 1 - Math.pow(1 - p, 3);
  const back = p => { const c = 1.70158, c3 = c + 1; return 1 + c3 * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2); };
  const font = (size, weight = 700) => `${weight} ${size}px ${FONT}`;
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  function hexA(hex, a) { const h = hex.replace('#', ''); const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; }
  /** Wrap text to lines no wider than maxW (ellipsis on the last line if it overflows maxLines). */
  function wrap(text, maxW, size, weight, maxLines = 3) {
    g.font = font(size, weight);
    const words = String(text || '').split(/\s+/).filter(Boolean); const lines = []; let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (g.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { lines.length = maxLines; let l = lines[maxLines - 1]; while (l && g.measureText(l + '…').width > maxW) l = l.replace(/\s*\S+$/, ''); lines[maxLines - 1] = (l || '') + '…'; }
    return lines.map(l => { let s = l; while (s.length > 1 && g.measureText(s).width > maxW) s = s.slice(0, -2) + '…'; return s; });
  }
  function fitText(text, x, y, maxW, size, weight, minSize = 18) {
    let s = size; g.font = font(s, weight);
    while (s > minSize && g.measureText(text).width > maxW) { s -= 2; g.font = font(s, weight); }
    let t = String(text); while (t.length > 1 && g.measureText(t).width > maxW) t = t.slice(0, -2) + '…';
    g.fillText(t, x, y);
  }

  // ---------- icons (drawn, so they look the same on every machine) ----------
  function icon(name, cx, cy, size, color) {
    g.save(); g.translate(cx, cy); g.scale(size, size);
    g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 0.09; g.lineCap = 'round'; g.lineJoin = 'round';
    const L = (...pts) => { g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.stroke(); };
    const C = (x, y, r, fill = false) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); fill ? g.fill() : g.stroke(); };
    const R = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.stroke(); };
    switch (name) {
      case 'search': C(-0.08, -0.08, 0.27); L(0.12, 0.12, 0.38, 0.38); break;
      case 'doc': R(-0.3, -0.4, 0.6, 0.8, 0.08); L(-0.16, -0.16, 0.16, -0.16); L(-0.16, 0, 0.16, 0); L(-0.16, 0.16, 0.06, 0.16); break;
      case 'check': L(-0.32, 0.02, -0.08, 0.26, 0.34, -0.26); break;
      case 'chat': R(-0.4, -0.34, 0.8, 0.56, 0.14); L(-0.2, 0.22, -0.26, 0.4, -0.02, 0.22); break;
      case 'chart': L(-0.38, 0.38, 0.38, 0.38); g.lineWidth = 0.13; L(-0.22, 0.26, -0.22, 0.02); L(0, 0.26, 0, -0.18); L(0.22, 0.26, 0.22, -0.34); break;
      case 'clock': C(0, 0, 0.38); L(0, -0.2, 0, 0, 0.16, 0.1); break;
      case 'phone': R(-0.22, -0.42, 0.44, 0.84, 0.1); C(0, 0.3, 0.04, true); break;
      case 'mic': R(-0.13, -0.4, 0.26, 0.48, 0.13); g.beginPath(); g.arc(0, 0.0, 0.26, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); L(0, 0.27, 0, 0.42); break;
      case 'image': R(-0.4, -0.32, 0.8, 0.64, 0.08); L(-0.34, 0.24, -0.1, -0.02, 0.06, 0.14, 0.18, 0.02, 0.34, 0.2); C(0.16, -0.14, 0.07, true); break;
      case 'video': R(-0.42, -0.28, 0.58, 0.56, 0.08); L(0.18, -0.04, 0.42, -0.2, 0.42, 0.2, 0.18, 0.04); break;
      case 'play': g.beginPath(); g.moveTo(-0.2, -0.32); g.lineTo(0.34, 0); g.lineTo(-0.2, 0.32); g.closePath(); g.fill(); break;
      case 'bulb': g.beginPath(); g.arc(0, -0.08, 0.26, 0.75 * Math.PI, 0.25 * Math.PI); g.stroke(); L(-0.13, 0.2, 0.13, 0.2); L(-0.1, 0.33, 0.1, 0.33); break;
      case 'gear': C(0, 0, 0.13); C(0, 0, 0.3); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; L(Math.cos(a) * 0.3, Math.sin(a) * 0.3, Math.cos(a) * 0.42, Math.sin(a) * 0.42); } break;
      case 'shield': g.beginPath(); g.moveTo(0, -0.42); g.lineTo(0.34, -0.28); g.quadraticCurveTo(0.34, 0.24, 0, 0.42); g.quadraticCurveTo(-0.34, 0.24, -0.34, -0.28); g.closePath(); g.stroke(); L(-0.13, 0.0, -0.02, 0.12, 0.16, -0.1); break;
      case 'dollar': g.font = `800 0.9px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', 0, 0.04); break;
      case 'user': C(0, -0.16, 0.17); g.beginPath(); g.arc(0, 0.42, 0.32, Math.PI * 1.08, Math.PI * 1.92); g.stroke(); break;
      case 'users': C(-0.13, -0.14, 0.13); C(0.18, -0.1, 0.11); g.beginPath(); g.arc(-0.13, 0.4, 0.27, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); g.beginPath(); g.arc(0.2, 0.38, 0.2, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); break;
      case 'mail': R(-0.4, -0.28, 0.8, 0.56, 0.08); L(-0.36, -0.22, 0, 0.06, 0.36, -0.22); break;
      case 'calendar': R(-0.36, -0.3, 0.72, 0.66, 0.08); L(-0.36, -0.1, 0.36, -0.1); L(-0.16, -0.4, -0.16, -0.22); L(0.16, -0.4, 0.16, -0.22); break;
      case 'bolt': g.beginPath(); g.moveTo(0.06, -0.42); g.lineTo(-0.24, 0.06); g.lineTo(0, 0.06); g.lineTo(-0.06, 0.42); g.lineTo(0.24, -0.06); g.lineTo(0, -0.06); g.closePath(); g.fill(); break;
      case 'list': for (const y of [-0.24, 0, 0.24]) { C(-0.3, y, 0.05, true); L(-0.14, y, 0.36, y); } break;
      case 'link': g.save(); g.rotate(-Math.PI / 4); R(-0.42, -0.13, 0.46, 0.26, 0.13); R(-0.04, -0.13, 0.46, 0.26, 0.13); g.restore(); break;
      case 'lock': R(-0.3, -0.06, 0.6, 0.46, 0.08); g.beginPath(); g.arc(0, -0.06, 0.18, Math.PI, 0); g.stroke(); break;
      case 'globe': C(0, 0, 0.38); g.beginPath(); g.ellipse(0, 0, 0.16, 0.38, 0, 0, Math.PI * 2); g.stroke(); L(-0.38, 0, 0.38, 0); break;
      case 'code': L(-0.14, -0.26, -0.38, 0, -0.14, 0.26); L(0.14, -0.26, 0.38, 0, 0.14, 0.26); break;
      case 'robot': R(-0.32, -0.2, 0.64, 0.5, 0.12); C(-0.13, 0.04, 0.06, true); C(0.13, 0.04, 0.06, true); L(0, -0.2, 0, -0.36); C(0, -0.4, 0.04, true); break;
      case 'folder': g.beginPath(); g.moveTo(-0.4, -0.26); g.lineTo(-0.12, -0.26); g.lineTo(-0.04, -0.16); g.lineTo(0.4, -0.16); g.lineTo(0.4, 0.32); g.lineTo(-0.4, 0.32); g.closePath(); g.stroke(); break;
      case 'star': g.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 0.17 : 0.4, a = -Math.PI / 2 + k * Math.PI / 5; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill(); break;
      case 'alert': g.beginPath(); g.moveTo(0, -0.38); g.lineTo(0.4, 0.32); g.lineTo(-0.4, 0.32); g.closePath(); g.stroke(); L(0, -0.1, 0, 0.1); C(0, 0.21, 0.035, true); break;
      case 'eye': g.beginPath(); g.moveTo(-0.42, 0); g.quadraticCurveTo(0, -0.42, 0.42, 0); g.quadraticCurveTo(0, 0.42, -0.42, 0); g.stroke(); C(0, 0, 0.12, true); break;
      case 'edit': L(-0.3, 0.3, -0.24, 0.1, 0.18, -0.32, 0.32, -0.18, -0.1, 0.24, -0.3, 0.3); break;
      case 'heart': g.beginPath(); g.moveTo(0, 0.34); g.bezierCurveTo(-0.5, 0, -0.32, -0.42, 0, -0.16); g.bezierCurveTo(0.32, -0.42, 0.5, 0, 0, 0.34); g.fill(); break;
      case 'x': L(-0.26, -0.26, 0.26, 0.26); L(0.26, -0.26, -0.26, 0.26); break;
      case 'brain': C(-0.13, -0.08, 0.2); C(0.13, -0.08, 0.2); C(-0.1, 0.14, 0.18); C(0.1, 0.14, 0.18); break;
      case 'target': C(0, 0, 0.38); C(0, 0, 0.22); C(0, 0, 0.07, true); break;
      case 'refresh': g.beginPath(); g.arc(0, 0, 0.32, -0.2 * Math.PI, 1.5 * Math.PI); g.stroke(); L(0.12, -0.4, 0.3, -0.22, 0.08, -0.12); break;
      case 'upload': L(0, 0.2, 0, -0.34); L(-0.18, -0.16, 0, -0.34, 0.18, -0.16); L(-0.36, 0.14, -0.36, 0.34, 0.36, 0.34, 0.36, 0.14); break;
      case 'download': L(0, -0.34, 0, 0.18); L(-0.18, 0, 0, 0.18, 0.18, 0); L(-0.36, 0.14, -0.36, 0.34, 0.36, 0.34, 0.36, 0.14); break;
      case 'database': g.beginPath(); g.ellipse(0, -0.26, 0.32, 0.12, 0, 0, Math.PI * 2); g.stroke(); L(-0.32, -0.26, -0.32, 0.26); L(0.32, -0.26, 0.32, 0.26); g.beginPath(); g.ellipse(0, 0.26, 0.32, 0.12, 0, 0, Math.PI); g.stroke(); g.beginPath(); g.ellipse(0, 0, 0.32, 0.12, 0, 0, Math.PI); g.stroke(); break;
      default: for (let k = 0; k < 4; k++) { const a = k * Math.PI / 4; L(Math.cos(a) * -0.38, Math.sin(a) * -0.38, Math.cos(a) * 0.38, Math.sin(a) * 0.38); } // spark
    }
    g.restore();
  }

  // ---------- the map ----------
  const ALL = Array.isArray(S.scenes) ? S.scenes : [];
  const ALLT = Array.isArray(S.times) ? S.times : ALL.map((_, i) => ({ start: i * 5, end: i * 5 + 5 }));
  const intro = !!S.intro && ALL.length > 1;           // scene 1 is the hook, spoken over the full map
  const scenes = intro ? ALL.slice(1) : ALL;
  const T = intro ? ALLT.slice(1) : ALLT;
  const N = scenes.length;
  const NW = 560, NH = 150, GAP = 820, COLS = 3;
  const PW = 760, PAD = 34, PANEL_GAP = 52, BASE = 1.28;
  // the opening shot shows the whole map (every section, every panel); then the camera dives into step 1
  const OV_END = !N ? 0 : intro ? T[0].start : Math.min(1.6, T[0].end * 0.4), DIVE = 0.9;
  const voiceEnd = S.voiceEnd ?? (T.length ? T[T.length - 1].end : 0);
  const ANCHOR_Y = 1210, ANCHOR_CHILDREN = 1000;
  const anchorOf = n => (n && n.s.panel && n.s.panel.type === 'children' ? ANCHOR_CHILDREN : ANCHOR_Y);

  const items = p => (Array.isArray(p.items) ? p.items : []);
  function panelHeight(p) {
    const head = p.title ? (p.sub ? 108 : 82) : 0;
    switch (p.type) {
      case 'list': return PAD + head + items(p).length * 84 + PAD - 12;
      case 'steps': return PAD + head + items(p).length * 100 + PAD - 20;
      case 'stats': return PAD + head + Math.ceil(items(p).length / 2) * 172 + PAD - 22;
      case 'chat': return PAD + chatLayout(p).h + PAD;
      case 'compare': return PAD + 70 + Math.max(items(p.left || {}).length, items(p.right || {}).length) * 74 + PAD;
      case 'quote': { const lines = wrap(p.text, PW - 2 * PAD - 40, 46, 800, 5).length; return PAD + lines * 58 + (p.by ? 56 : 0) + PAD; }
      case 'phone': return 560;
      default: return 0;
    }
  }
  function chatLayout(p) {
    const ms = Array.isArray(p.messages) ? p.messages : []; let y = 0; const out = [];
    for (const m of ms) { const lines = wrap(m.text, 520, 31, 600, 3); const h = lines.length * 40 + 34; out.push({ m, lines, y, h }); y += h + 22; }
    return { list: out, h: Math.max(0, y - 22) };
  }

  // layout: one row per section (≤ 3 steps); rows snake left→right, right→left, … like a workflow canvas
  const rows = [];
  scenes.forEach((s, i) => { const sec = (s.node && s.node.section) || ''; const last = rows[rows.length - 1]; if (!last || last.sec !== sec || last.idx.length >= COLS) rows.push({ sec, idx: [i] }); else last.idx.push(i); });
  const nodes = []; let yCur = 0;
  rows.forEach((row, r) => {
    row.dir = 1; // every section reads left → right; the line wraps down to the next section
    const maxP = Math.max(0, ...row.idx.map(i => panelHeight(scenes[i].panel || {})));
    const kids = row.idx.some(i => (scenes[i].panel || {}).type === 'children');
    row.above = NH / 2 + (maxP ? PANEL_GAP + maxP : 0) + (row.sec ? 130 : 60);
    row.below = NH / 2 + (kids ? 300 : 90);
    if (r) yCur += rows[r - 1].below + row.above + 80;
    row.y = yCur;
    row.idx.forEach((i, c) => nodes.push({ i, s: scenes[i], r, dir: row.dir, x: (row.dir > 0 ? c : COLS - 1 - c) * GAP, y: yCur }));
  });
  const SEC_COLORS = [P.accent, '#4cc3ff', '#ff8a3d', '#a78bfa', '#facc15', '#f472b6'];
  { const names = []; for (const row of rows) { if (!names.includes(row.sec)) names.push(row.sec); row.color = SEC_COLORS[names.indexOf(row.sec) % SEC_COLORS.length]; } }
  for (const row of rows) { const xs = row.idx.map(i => nodes[i].x); row.x0 = Math.min(...xs) - PW / 2 - 50; row.x1 = Math.max(...xs) + PW / 2 + 50; row.y0 = row.y - row.above + 10; row.y1 = row.y + row.below - 10; }
  const exitOf = n => ({ x: n.x + n.dir * NW / 2, y: n.y, d: n.dir });
  const entryOf = n => ({ x: n.x - n.dir * NW / 2, y: n.y, d: -n.dir });

  // ---------- timing ----------
  function sceneAt(t) { if (!N) return -1; if (t < T[0].start) return intro ? -1 : 0; let i = 0; for (let k = 0; k < N; k++) if (t >= T[k].start) i = k; return i; }
  const panelStart = i => (i === 0 ? T[0].start - 1 : T[i].start + 0.35);
  function revealAt(i, k, count, t) {
    if (i === 0) return 1; // step 1's panel is already on screen in the opening map
    const ps = panelStart(i), span = Math.max(0.5, (T[i].end - Math.max(ps, T[i].start)) * 0.62);
    const at = count <= 1 ? ps + 0.12 : Math.max(ps + 0.12, T[i].start) + span * (k / Math.max(1, count - 1));
    return easeOut(clamp((t - at) / 0.32));
  }

  // ---------- camera ----------
  function bounds() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const r of rows) { x0 = Math.min(x0, r.x0); x1 = Math.max(x1, r.x1); y0 = Math.min(y0, r.y0); y1 = Math.max(y1, r.y1); }
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
  }
  const BB = N ? bounds() : { cx: 0, cy: 0, w: 1, h: 1 };
  const FIT = Math.min(1000 / BB.w, 1100 / BB.h, 1), OV_AY = 905; // the full map sits between the title and the caption pill
  function camera(t) {
    const i = sceneAt(t);
    const ovSc = FIT * (1 + 0.03 * clamp(t / Math.max(0.5, OV_END + DIVE)));
    if (!N || i < 0 || t < OV_END) return { cx: BB.cx, cy: BB.cy, sc: ovSc, ay: OV_AY, zp: 0, ov: 1, i: -1 };
    const a = nodes[Math.max(0, i - 1)], b = nodes[i];
    const tr = i === 0 ? 0.75 : travelOf(i);
    const p = i === 0 ? 1 : ease(clamp((t - T[i].start) / tr));
    let cx = lerp(a.x, b.x, p), cy = lerp(a.y, b.y, p);
    let ride = 0;
    if (i > 0 && a.s.node?.handoff && p < 1) { // the camera rides along with the handoff card, then settles on the next agent
      const [px, py] = at(edgePoints(a, b), easeOut(clamp((t - T[i].start) / tr)));
      const q = (1 - p) * (1 - p), m = 2 * (1 - p) * p, e = p * p;
      cx = q * a.x + m * px + e * b.x; cy = q * a.y + m * py + e * b.y; ride = Math.sin(Math.PI * p);
    }
    const prog = clamp((t - T[i].start) / Math.max(0.5, T[i].end - T[i].start));
    let sc = BASE * (1 + 0.035 * prog) * (1 - 0.22 * ride), ay = lerp(anchorOf(a), anchorOf(b), i === 0 ? 1 : p), ov = 0;
    if (i === 0 && t < OV_END + DIVE) { // dive from the full map into step 1
      const d = ease(clamp((t - OV_END) / DIVE)); ov = 1 - d;
      cx = lerp(BB.cx, cx, d); cy = lerp(BB.cy, cy, d); sc = Math.exp(lerp(Math.log(ovSc), Math.log(sc), d)); ay = lerp(OV_AY, ay, d);
    }
    const zp = ease(clamp((t - voiceEnd - 0.15) / 1.5));
    if (zp > 0) { cx = lerp(cx, BB.cx, zp); cy = lerp(cy, BB.cy, zp); sc = Math.exp(lerp(Math.log(sc), Math.log(FIT), zp)); ay = lerp(ay, OV_AY, zp); }
    return { cx, cy, sc, ay, zp, ov, i };
  }
  function drawSections(cam) {
    const size = clamp(34 / cam.sc, 46, 120); // section names stay readable in the full-map shots
    for (const r of rows) {
      if (!r.sec) continue;
      g.fillStyle = hexA(r.color, 0.045); rr(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 44); g.fill();
      g.setLineDash([18, 14]); g.strokeStyle = hexA(r.color, 0.38); g.lineWidth = 3 / Math.min(1, cam.sc * 1.5); g.stroke(); g.setLineDash([]);
      const minX = cam.cx + (100 - W / 2) / cam.sc; // keep the title clear of the brand line on the left edge of the screen
      const lx = Math.min(Math.max(r.x0 + 40, minX), r.x1 - 300);
      const sy = (r.y0 + 28 + size - cam.cy) * cam.sc + cam.ay; // hide the name while it sits under the caption pill
      const la = cam.ov > 0 || cam.zp > 0 ? 1 : clamp((1400 - sy) / 90);
      g.save(); g.globalAlpha *= la; g.fillStyle = r.color; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; fitText(r.sec.toUpperCase(), lx, r.y0 + 28 + size, r.x1 - lx - 40, size, 900, 26); g.restore();
    }
  }

  // ---------- pieces ----------
  function edgePoints(a, b) {
    const e = exitOf(a), n = entryOf(b);
    let c1, c2;
    if (a.r !== b.r) return wrapPath(e, n, rows[a.r]);
    { const dx = (n.x - e.x) * 0.5; c1 = [e.x + dx, e.y]; c2 = [n.x - dx, n.y]; }
    const pts = [];
    for (let k = 0; k <= 60; k++) {
      const u = k / 60, v = 1 - u;
      pts.push([v * v * v * e.x + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u * u * u * n.x, v * v * v * e.y + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u * u * u * n.y]);
    }
    return pts;
  }
  /** From the end of one section down and back to the start of the next: right, down, left along the gap, down, right in. */
  function wrapPath(e, n, row) {
    const gapY = row.y1 + 45, xr = Math.max(e.x + 90, row.x1 - 20), xl = n.x - NW / 2 - 110 < row.x0 ? n.x - 150 : row.x0 + 20;
    const corners = [[e.x, e.y], [xr, e.y], [xr, gapY], [xl, gapY], [xl, n.y], [n.x, n.y]];
    const R = 60, pts = [corners[0]];
    for (let k = 1; k < corners.length - 1; k++) {
      const [px, py] = corners[k - 1], [cx, cy] = corners[k], [nx, ny] = corners[k + 1];
      const d1 = Math.hypot(cx - px, cy - py), d2 = Math.hypot(nx - cx, ny - cy), r = Math.min(R, d1 / 2, d2 / 2);
      const ax = cx - (cx - px) / d1 * r, ay = cy - (cy - py) / d1 * r, bx = cx + (nx - cx) / d2 * r, by = cy + (ny - cy) / d2 * r;
      const steps = Math.max(2, Math.round(d1 / 60)); const [lx, ly] = pts[pts.length - 1];
      for (let s2 = 1; s2 <= steps; s2++) pts.push([lerp(lx, ax, s2 / steps), lerp(ly, ay, s2 / steps)]);
      for (let s2 = 1; s2 <= 6; s2++) { const u = s2 / 6, v = 1 - u; pts.push([v * v * ax + 2 * v * u * cx + u * u * bx, v * v * ay + 2 * v * u * cy + u * u * by]); }
    }
    const [lx, ly] = pts[pts.length - 1], last = corners[corners.length - 1], steps = Math.max(2, Math.round(Math.hypot(last[0] - lx, last[1] - ly) / 60));
    for (let s2 = 1; s2 <= steps; s2++) pts.push([lerp(lx, last[0], s2 / steps), lerp(ly, last[1], s2 / steps)]);
    return pts;
  }
  function polyline(pts, upto = 1) {
    const n = Math.max(1, Math.round((pts.length - 1) * upto));
    g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let k = 1; k <= n; k++) g.lineTo(pts[k][0], pts[k][1]); g.stroke();
  }
  function at(pts, u) { const f = clamp(u) * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(f)), r = f - k; return [lerp(pts[k][0], pts[k + 1][0], r), lerp(pts[k][1], pts[k + 1][1], r)]; }
  function arrowHead(x, y, color, d = 1) { g.fillStyle = color; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 22 * d, y - 13); g.lineTo(x - 22 * d, y + 13); g.closePath(); g.fill(); }

  /** The work handed from one agent to the next: a labeled card riding the arrow. */
  function packet(x, y, label, color, size = 28) {
    g.save(); g.font = font(size, 800); g.textAlign = 'left'; g.textBaseline = 'middle';
    const h = size * 2.1, w = g.measureText(label).width + size * 3.1;
    g.shadowColor = hexA(color, 0.85); g.shadowBlur = size; g.fillStyle = '#ffffff'; rr(x - w / 2, y - h / 2, w, h, h / 2); g.fill(); g.shadowBlur = 0;
    g.strokeStyle = color; g.lineWidth = size * 0.12; g.stroke();
    g.fillStyle = color; g.beginPath(); g.arc(x - w / 2 + h / 2, y, h * 0.32, 0, Math.PI * 2); g.fill();
    icon('doc', x - w / 2 + h / 2, y, h * 0.4, '#ffffff');
    g.fillStyle = '#0d1117'; g.fillText(label, x - w / 2 + h * 0.95, y + size * 0.04);
    g.restore();
  }
  const rowOf = n => rows[n.r];
  const travelOf = k => (nodes[k - 1].s.node?.handoff ? (nodes[k - 1].r !== nodes[k].r ? 1.5 : 1.15) : 0.6);
  function drawEdge(k, t, cam) {
    const a = nodes[k - 1], b = nodes[k], pts = edgePoints(a, b), hand = a.s.node?.handoff;
    const prog = cam.zp > 0 ? 1 : (cam.i >= k ? clamp((t - T[k].start) / travelOf(k)) : 0);
    g.lineWidth = 6; g.setLineDash([16, 14]); g.strokeStyle = EDGE_PENDING; polyline(pts); g.setLineDash([]);
    if (prog > 0) { g.strokeStyle = P.accent; polyline(pts, prog); }
    const en = entryOf(b); arrowHead(en.x + 2 * b.dir, en.y, prog >= 1 ? P.accent : EDGE_PENDING, b.dir);
    if (prog > 0 && prog < 1) {
      const [x, y] = at(pts, easeOut(prog));
      if (hand) packet(x, y, hand, rowOf(b).color, 34);
      else { g.save(); g.shadowColor = '#ffffff'; g.shadowBlur = 24; g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.fill(); g.restore(); }
    }
    if (hand && a.r !== b.r && (cam.ov > 0 || cam.zp > 0)) { // the full map shows what each department hands to the next
      const [x, y] = at(pts, 0.22); /* on the line's way down, clear of the next department's name */ g.save(); g.globalAlpha *= Math.max(cam.ov || 0, cam.zp || 0); packet(x, y, hand, rowOf(b).color, clamp(22 / cam.sc, 28, 64)); g.restore();
    }
    if (prog >= 1 && cam.i === k && cam.zp === 0) { // data keeps flowing into the active node
      for (const off of [0, 0.5]) { const u = ((t * 0.7) + off) % 1; const [x, y] = at(pts, u); g.fillStyle = hexA(P.accent, 0.9); g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill(); }
    }
  }
  function drawNode(n, t, cam) {
    const k = n.i, state = cam.zp > 0 ? 'done' : (k < cam.i ? 'done' : k === cam.i ? 'active' : 'pending');
    const x = n.x - NW / 2, y = n.y - NH / 2;
    const checkP = cam.zp > 0 ? 1 : clamp((t - (T[k].end - 0.15)) / 0.35);
    const done = state === 'done' || (state === 'active' && checkP > 0 && k === N - 1);
    g.save();
    if (state === 'pending') g.globalAlpha = lerp(0.5, 1, cam.ov || 0);
    if (state === 'active') { g.shadowColor = HOT; g.shadowBlur = 34 + 14 * Math.sin(t * 4); }
    g.fillStyle = NODE; rr(x, y, NW, NH, 28); g.fill(); g.shadowBlur = 0;
    g.lineWidth = 5; g.strokeStyle = state === 'active' && !done ? HOT : (state === 'done' || done) ? P.accent : BORDER; g.stroke();
    g.fillStyle = '#f5f7fa'; rr(x + 26, y + 27, 96, 96, 24); g.fill();
    icon(n.s.node?.icon, x + 74, y + 75, 56, HOT);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = P.text; fitText(n.s.node?.title || '', x + 148, y + 68, NW - 176, 42, 800, 28);
    g.fillStyle = P.muted; fitText(n.s.node?.sub || '', x + 148, y + 112, NW - 176, 29, 500, 20);
    const bx = x + NW - 8, by = y + 8;
    if (state === 'done' || done) {
      const s = back(clamp(state === 'done' && k < cam.i && cam.zp === 0 ? 1 : checkP));
      g.fillStyle = P.accent; g.beginPath(); g.arc(bx, by, 24 * s, 0, Math.PI * 2); g.fill();
      if (s > 0.3) icon('check', bx, by, 34 * s, '#0d1117');
    } else { g.fillStyle = P.bg; g.strokeStyle = BORDER; g.lineWidth = 4; g.beginPath(); g.arc(bx, by, 13, 0, Math.PI * 2); g.fill(); g.stroke(); }
    g.restore();
  }
  function header(p, x, y, color = P.accent) {
    if (!p.title) return 0;
    icon(p.icon || 'list', x + 18, y + 22, 34, color);
    g.fillStyle = P.text; g.textAlign = 'left'; fitText(p.title, x + 50, y + 35, PW - 2 * PAD - 60, 36, 800, 24);
    if (p.sub) { g.fillStyle = P.muted; fitText(p.sub, x + 50, y + 74, PW - 2 * PAD - 60, 26, 500, 18); return 108; }
    return 82;
  }
  function slideIn(r, fn) { if (r <= 0) return; g.save(); g.globalAlpha *= r; g.translate(0, (1 - r) * 22); fn(); g.restore(); }
  function countUp(v, r) {
    const m = String(v).match(/^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/); if (!m || r >= 1) return String(v);
    const num = parseFloat(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length, cur = num * easeOut(r);
    let s = cur.toFixed(dec); if (m[2].includes(',')) s = Number(s).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return m[1] + s + m[3];
  }

  function drawPanel(n, t, cam, alpha, full) {
    const p = n.s.panel || {}; const type = p.type || 'none';
    if (type === 'none' || type === 'children') return;
    const ph = panelHeight(p); const pw = type === 'phone' ? 400 : PW;
    const x = n.x - pw / 2, y = n.y - NH / 2 - PANEL_GAP - ph;
    const R = k => (full ? 1 : revealAt(n.i, k, type === 'compare' ? Math.max(items(p.left || {}).length, items(p.right || {}).length) : type === 'chat' ? (p.messages || []).length : type === 'phone' ? 2 : type === 'quote' ? 1 : items(p).length, t));
    g.save(); g.globalAlpha = alpha;
    const pop = full ? 1 : easeOut(clamp(alpha));
    g.translate(n.x, y + ph); g.scale(0.94 + 0.06 * pop, 0.94 + 0.06 * pop); g.translate(-n.x, -(y + ph));
    // connector into the node
    g.strokeStyle = hexA(P.accent, 0.8); g.lineWidth = 4; g.beginPath(); g.moveTo(n.x, y + ph); g.lineTo(n.x, n.y - NH / 2 - 6); g.stroke();
    if (type === 'phone') return drawPhone(p, x, y, R), g.restore();
    g.save(); g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 40; g.fillStyle = CARD; rr(x, y, pw, ph, 30); g.fill(); g.restore();
    g.strokeStyle = BORDER; g.lineWidth = 2; rr(x, y, pw, ph, 30); g.stroke();
    const ix = x + PAD, iw = pw - 2 * PAD; let cy = y + PAD;
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    if (type === 'list') {
      cy += header(p, ix, cy);
      items(p).forEach((it, k) => slideIn(R(k), () => {
        const hi = !!it.hi; g.fillStyle = hi ? hexA(HOT, 0.16) : ROW; rr(ix, cy + k * 84, iw, 70, 16); g.fill();
        if (hi) { g.strokeStyle = HOT; g.lineWidth = 3; g.stroke(); }
        g.fillStyle = hi ? HOT : P.accent; g.beginPath(); g.arc(ix + 30, cy + k * 84 + 35, 7, 0, Math.PI * 2); g.fill();
        let tagW = 0;
        if (it.tag) { g.font = font(24, 700); tagW = g.measureText(it.tag).width + 30; g.fillStyle = hexA(P.accent, 0.15); rr(ix + iw - tagW - 16, cy + k * 84 + 17, tagW, 36, 18); g.fill(); g.fillStyle = P.accent; g.fillText(it.tag, ix + iw - tagW - 1, cy + k * 84 + 44); }
        g.fillStyle = P.text; fitText(it.text || it, ix + 54, cy + k * 84 + 46, iw - 80 - tagW, 31, 600, 22);
      }));
    } else if (type === 'steps') {
      cy += header(p, ix, cy);
      const list = items(p);
      list.forEach((it, k) => slideIn(R(k), () => {
        const yy = cy + k * 100;
        if (k < list.length - 1) { g.strokeStyle = hexA(P.accent, 0.35); g.lineWidth = 3; g.beginPath(); g.moveTo(ix + 28, yy + 56); g.lineTo(ix + 28, yy + 100); g.stroke(); }
        g.fillStyle = P.accent; g.beginPath(); g.arc(ix + 28, yy + 28, 26, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#0d1117'; g.font = font(28, 800); g.textAlign = 'center'; g.fillText(String(k + 1), ix + 28, yy + 38); g.textAlign = 'left';
        const lines = wrap(it.text || it, iw - 90, 31, 600, 2); g.fillStyle = P.text; lines.forEach((l, li) => g.fillText(l, ix + 76, yy + 38 + li * 38));
      }));
    } else if (type === 'stats') {
      cy += header(p, ix, cy);
      const cw = (iw - 22) / 2;
      items(p).forEach((it, k) => { const r = R(k); slideIn(r, () => {
        const xx = ix + (k % 2) * (cw + 22), yy = cy + Math.floor(k / 2) * 172;
        g.fillStyle = ROW; rr(xx, yy, cw, 150, 22); g.fill();
        g.fillStyle = k === 0 ? P.accent : P.text; fitText(countUp(it.value, r), xx + 28, yy + 82, cw - 56, 66, 800, 34);
        g.fillStyle = P.muted; fitText(it.label || '', xx + 28, yy + 126, cw - 56, 26, 600, 18);
      }); });
    } else if (type === 'chat') {
      const lay = chatLayout(p);
      lay.list.forEach((b, k) => slideIn(R(k), () => {
        const me = /^(you|user|me|human)$/i.test(b.m.from || 'you');
        g.font = font(31, 600); const bw = Math.max(...b.lines.map(l => g.measureText(l).width)) + 48;
        const bx = me ? ix : ix + iw - bw, by = cy + b.y;
        g.fillStyle = me ? '#2a313b' : BLUE; rr(bx, by, bw, b.h, 26); g.fill();
        g.fillStyle = '#ffffff'; b.lines.forEach((l, li) => g.fillText(l, bx + 24, by + 48 + li * 40));
      }));
    } else if (type === 'compare') {
      const cw = (iw - 26) / 2;
      [[p.left || {}, BAD, 'x', ix], [p.right || {}, P.accent, 'check', ix + cw + 26]].forEach(([side, col, ic, xx], si) => {
        g.fillStyle = hexA(col, 0.14); rr(xx, cy, cw, 56, 16); g.fill();
        icon(ic, xx + 30, cy + 28, 30, col); g.fillStyle = col; fitText(side.title || (si ? 'Do this' : 'Not this'), xx + 56, cy + 38, cw - 70, 30, 800, 20);
        items(side).forEach((it, k) => slideIn(R(k), () => { g.fillStyle = ROW; rr(xx, cy + 70 + k * 74, cw, 62, 14); g.fill(); g.fillStyle = P.text; fitText(it.text || it, xx + 20, cy + 70 + k * 74 + 41, cw - 36, 27, 600, 18); }));
      });
    } else if (type === 'quote') {
      slideIn(R(0), () => {
        g.fillStyle = P.accent; rr(ix, cy, 8, ph - 2 * PAD, 4); g.fill();
        const lines = wrap(p.text, iw - 40, 46, 800, 5); g.fillStyle = P.text; lines.forEach((l, li) => g.fillText(l, ix + 34, cy + 46 + li * 58));
        if (p.by) { g.fillStyle = P.muted; fitText('— ' + p.by, ix + 34, cy + lines.length * 58 + 44, iw - 40, 28, 600, 18); }
      });
    }
    g.restore();
  }
  function drawPhone(p, x, y, R) {
    const w = 400, h = 560;
    g.save(); g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 40; g.fillStyle = '#05070a'; rr(x, y, w, h, 56); g.fill(); g.restore();
    g.strokeStyle = '#3d444d'; g.lineWidth = 5; rr(x, y, w, h, 56); g.stroke();
    g.fillStyle = '#000000'; rr(x + w / 2 - 60, y + 20, 120, 34, 17); g.fill();
    g.fillStyle = P.text; g.font = font(26, 700); g.textAlign = 'left'; g.fillText('9:41', x + 44, y + 48);
    slideIn(R(0), () => {
      const cx = x + 22, cw = w - 44, cy = y + 110;
      const body = wrap(p.body, cw - 48, 27, 500, 4); const ch = 150 + body.length * 36 + (p.button ? 96 : 0);
      g.fillStyle = '#1c2230'; rr(cx, cy, cw, ch, 30); g.fill();
      g.fillStyle = P.accent; g.beginPath(); g.arc(cx + 40, cy + 40, 16, 0, Math.PI * 2); g.fill();
      g.fillStyle = P.muted; fitText(`${p.app || 'Agent'} · now`, cx + 66, cy + 49, cw - 90, 24, 600, 16);
      g.fillStyle = P.text; fitText(p.title || '', cx + 24, cy + 104, cw - 48, 32, 800, 20);
      g.fillStyle = '#c9d1d9'; g.font = font(27, 500); body.forEach((l, li) => g.fillText(l, cx + 24, cy + 146 + li * 36));
      if (p.button) slideIn(R(1), () => {
        const by = cy + ch - 88; const pulse = 1 + 0.03 * Math.sin(performance.now ? 0 : 0);
        g.fillStyle = P.accent; rr(cx + 24, by, cw - 48, 66, 33); g.fill();
        g.fillStyle = '#0d1117'; g.font = font(30, 800); g.textAlign = 'center'; g.fillText(p.button, cx + cw / 2, by + 44); g.textAlign = 'left';
        void pulse;
      });
    });
  }
  function drawChildren(n, t, cam, full) {
    const p = n.s.panel || {}; if (p.type !== 'children') return;
    const list = items(p).slice(0, 4), m = list.length; if (!m) return;
    const span = Math.min(620, 210 * (m - 1)), cy = n.y + NH / 2 + 130;
    list.forEach((it, k) => {
      const r = full ? 1 : revealAt(n.i, k, m, t); if (r <= 0) return;
      const cx = n.x - span / 2 + (m > 1 ? span * k / (m - 1) : 0);
      g.save(); g.globalAlpha *= r;
      g.strokeStyle = P.accent; g.lineWidth = 5; g.beginPath(); g.moveTo(n.x, n.y + NH / 2); g.bezierCurveTo(n.x, n.y + NH / 2 + 60, cx, cy - 110, cx, cy - 52); g.stroke();
      const s = back(r); g.fillStyle = NODE; g.beginPath(); g.arc(cx, cy, 50 * s, 0, Math.PI * 2); g.fill(); g.strokeStyle = P.accent; g.lineWidth = 5; g.stroke();
      icon(it.icon, cx, cy, 46 * s, P.accent);
      g.fillStyle = P.text; g.textAlign = 'center'; fitText(it.label || it.text || '', cx, cy + 96, 220, 28, 700, 18); g.textAlign = 'left';
      g.restore();
    });
  }

  // ---------- frame ----------
  function title(t) {
    const [l1, l2] = Array.isArray(S.title) ? S.title : [S.title || '', ''];
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const fitSize = (txt, size) => { let s = size; g.font = font(s, 900); while (s > 40 && g.measureText(txt).width > 940) { s -= 2; g.font = font(s, 900); } return s; };
    const s1 = fitSize(String(l1).toUpperCase(), 76), s2 = fitSize(String(l2).toUpperCase(), 76), s = Math.min(s1, s2);
    g.font = font(s, 900); g.fillStyle = P.accent; g.fillText(String(l1).toUpperCase(), W / 2, 150);
    g.fillStyle = P.text; g.fillText(String(l2).toUpperCase(), W / 2, 150 + s * 1.08);
    g.textAlign = 'left';
  }
  function board(t, cam) {
    const top = 300, bot = 1700;
    g.fillStyle = '#10151c'; g.fillRect(0, top, W, bot - top);
    const dotA = clamp((cam.sc - 0.5) / 0.3);
    if (dotA > 0) {
      g.fillStyle = hexA('#2a323d', dotA); const step = 40 * cam.sc;
      const ox = ((W / 2 - cam.cx * cam.sc) % step + step) % step, oy = ((cam.ay - cam.cy * cam.sc) % step + step) % step;
      for (let yy = top + ((oy - top) % step + step) % step; yy < bot; yy += step) for (let xx = ox; xx < W; xx += step) g.fillRect(xx - 1.5, yy - 1.5, 3, 3);
    }
    return { top, bot };
  }
  function captions(t) {
    const gs = Array.isArray(S.groups) ? S.groups : []; const gr = gs.find(x => t >= x.start && t < x.end); if (!gr) return;
    const words = String(gr.text).split(/\s+/).filter(Boolean);
    const tw = (Array.isArray(S.words) ? S.words : []).filter(w => w.start >= gr.start - 0.02 && w.start < gr.end);
    let size = 58; g.font = font(size, 800);
    const measure = () => words.reduce((a, w) => a + g.measureText(w).width, 0) + g.measureText(' ').width * (words.length - 1);
    while (size > 36 && measure() > 860) { size -= 2; g.font = font(size, 800); }
    const textW = measure(), pw = textW + 72, ph = size + 42, y = 1530, x = W / 2 - pw / 2;
    const pop = back(clamp((t - gr.start) / 0.14)); g.save(); g.translate(W / 2, y + ph / 2); g.scale(0.9 + 0.1 * pop, 0.9 + 0.1 * pop); g.translate(-W / 2, -(y + ph / 2));
    g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 24; g.fillStyle = '#ffffff'; rr(x, y, pw, ph, 24); g.fill(); g.shadowBlur = 0;
    let cx = x + 36; const sp = g.measureText(' ').width;
    words.forEach((w, k) => {
      const wt = tw[k]; const started = wt ? t >= wt.start : (t - gr.start) / Math.max(0.1, gr.end - gr.start) >= k / words.length;
      const current = started && (!tw[k + 1] ? true : t < tw[k + 1].start);
      g.fillStyle = current ? HOT : started ? '#0d1117' : '#9aa3ad';
      g.fillText(w, cx, y + ph / 2 + size * 0.36); cx += g.measureText(w).width + sp;
    });
    g.restore();
  }
  function brand() {
    g.strokeStyle = hexA(P.accent, 0.7); g.lineWidth = 3; g.beginPath(); g.moveTo(40, 330); g.lineTo(40, 1450); g.stroke();
    if (!S.brand) return;
    g.save(); g.translate(56, 1650); g.rotate(-Math.PI / 2); g.fillStyle = P.accent; g.font = font(30, 800); g.textAlign = 'left'; g.fillText(S.brand, 0, 0); g.restore();
  }

  function render(t) {
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
    g.fillStyle = P.bg; g.fillRect(0, 0, W, H);
    const cam = camera(t);
    const { top, bot } = board(t, cam);
    g.save(); g.beginPath(); g.rect(0, top, W, bot - top); g.clip();
    g.translate(W / 2, cam.ay); g.scale(cam.sc, cam.sc); g.translate(-cam.cx, -cam.cy);
    // entry + exit edges
    if (N) {
      const f = nodes[0]; g.strokeStyle = P.accent; g.lineWidth = 6; g.beginPath(); g.moveTo(f.x - NW / 2 - 420, f.y); g.lineTo(f.x - NW / 2 - 4, f.y); g.stroke(); arrowHead(f.x - NW / 2 + 2, f.y, P.accent);
      const l = nodes[N - 1], ex = exitOf(l); g.setLineDash([16, 14]); g.strokeStyle = cam.zp > 0 ? P.accent : EDGE_PENDING; g.beginPath(); g.moveTo(ex.x, ex.y); g.lineTo(ex.x + 260 * ex.d, ex.y); g.stroke(); g.setLineDash([]);
    }
    drawSections(cam);
    for (let k = 1; k < N; k++) drawEdge(k, t, cam);
    for (const n of nodes) {
      const later = n.i > Math.max(0, cam.i) && cam.zp === 0;
      if (later && !(cam.ov > 0)) continue;
      g.save(); if (later) g.globalAlpha = cam.ov; drawChildren(n, t, cam, cam.zp > 0 || cam.ov > 0 || n.i < cam.i); g.restore();
    }
    for (const n of nodes) drawNode(n, t, cam);
    if (cam.zp > 0) { for (const n of nodes) drawPanel(n, t, cam, 1, true); }
    else if (cam.ov > 0) { for (const n of nodes) drawPanel(n, t, cam, n.i === 0 ? 1 : cam.ov, true); }
    else {
      const i = cam.i;
      if (i > 0) { const out = 1 - clamp((t - T[i].start) / 0.35); if (out > 0) drawPanel(nodes[i - 1], t, cam, out, true); }
      const a = clamp((t - panelStart(i)) / 0.3); if (a > 0 && nodes[i]) drawPanel(nodes[i], t, cam, a, false);
    }
    g.restore();
    // soft fade at the board's top and bottom
    let gr = g.createLinearGradient(0, top, 0, top + 70); gr.addColorStop(0, P.bg); gr.addColorStop(1, hexA(P.bg, 0)); g.fillStyle = gr; g.fillRect(0, top, W, 70);
    gr = g.createLinearGradient(0, bot - 90, 0, bot); gr.addColorStop(0, hexA(P.bg, 0)); gr.addColorStop(1, P.bg); g.fillStyle = gr; g.fillRect(0, bot - 90, W, 90);
    title(t); brand(); captions(t);
  }
  window.draw = t => { render(t); return cv.toDataURL('image/jpeg', 0.9); };
  window.drawOnly = t => { render(t); return true; };
  window.__ready = false;
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { render(0); window.__ready = true; });
})();
