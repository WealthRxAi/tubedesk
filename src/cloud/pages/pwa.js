// TubeDesk as an installable app: registers the service worker (sw.js), says "Update ready" when a new version has
// been downloaded, and offers once to put TubeDesk on the Home Screen (iPhone Safari: how to do it; Android and
// Chrome: an Install button). Inside the TubeDesk iPhone app none of this runs: the app has its own.
const ua = navigator.userAgent;
const inApp = /\bTubeDeskApp\//.test(ua);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const signedIn = !!document.querySelector('.shell');
// remembered per browser; a browser that blocks storage simply never shows the hint twice in one visit
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } } };

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
  for (const k of kids) if (k) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
let shown = null;
function card(title, text, actions, { onClose } = {}) {
  shown?.remove();
  const close = el('button', { type: 'button', class: 'pwa-x', 'aria-label': 'Close', onclick: () => { box.remove(); shown = null; onClose?.(); } }, '×');
  const box = el('aside', { class: 'pwa-card', role: 'dialog', 'aria-label': title },
    el('div', { class: 'pwa-text' }, el('strong', {}, title), text ? el('span', {}, text) : null),
    el('div', { class: 'pwa-acts' }, ...actions), close);
  document.body.append(box);
  shown = box;
  return box;
}

// ---------- the service worker and "Update ready" ----------
if (!inApp && 'serviceWorker' in navigator && window.isSecureContext) {
  let wanted = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (wanted) { wanted = false; location.reload(); } });
  const offer = worker => {
    if (!signedIn && !standalone) return; // the sign-in page simply gets the new version next time
    const reload = el('button', { type: 'button', class: 'button small', onclick: () => { wanted = true; worker.postMessage({ type: 'skip-waiting' }); reload.disabled = true; reload.textContent = 'Updating…'; } }, 'Reload');
    card('A new version of TubeDesk is ready.', 'Reload to use it. Anything you have typed on this screen will be cleared.', [reload]);
  };
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(reg => {
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
      });
      // a Home Screen app can stay open for days: look for a new version whenever it comes back to the front
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => { /* no offline copy; the app works as before */ });
  });
}

// ---------- "Add TubeDesk to your Home Screen" ----------
const HINT = 'td_install_hint';
const iOS = /iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const safari = /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|DuckDuckGo/.test(ua);

function shareGlyph() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 24'); svg.setAttribute('width', '15'); svg.setAttribute('height', '18'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'pwa-share');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M10 1v14M5 6l5-5 5 5M6 10H2v13h16V10h-4');
  svg.append(p);
  return svg;
}

if (!inApp && !standalone && signedIn && !store.get(HINT)) {
  if (iOS && safari) {
    setTimeout(() => {
      if (shown) return;
      store.set(HINT, 'shown'); // once: closing it or not, it does not come back
      const text = el('span', {}, 'Tap ', shareGlyph(), ' Share in Safari, then “Add to Home Screen”. TubeDesk then opens like an app.');
      const box = card('Add TubeDesk to your Home Screen', null, [el('button', { type: 'button', class: 'button small', onclick: () => { box.remove(); shown = null; } }, 'Got it')]);
      box.querySelector('.pwa-text').append(text);
    }, 4000);
  }
  // Android and desktop Chrome, Edge, Samsung Internet: the browser's own install prompt, on a button
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    if (store.get(HINT)) return;
    const install = el('button', { type: 'button', class: 'button small', onclick: async () => {
      store.set(HINT, 'installed');
      box.remove(); shown = null;
      try { await e.prompt(); await e.userChoice; } catch { /* the browser declined to show it */ }
    } }, 'Install');
    const later = el('button', { type: 'button', class: 'button small quiet', onclick: () => { store.set(HINT, 'not-now'); box.remove(); shown = null; } }, 'Not now');
    const box = card('Install TubeDesk on this device', 'It opens in its own window, straight from your home screen.', [install, later], { onClose: () => store.set(HINT, 'not-now') });
  });
  window.addEventListener('appinstalled', () => { store.set(HINT, 'installed'); shown?.remove(); shown = null; });
}
