// Service worker: proxies requests from content scripts to TubeDesk (TubeDesk Cloud by default, or a TubeDesk running
// on this computer), so the YouTube page itself never talks to TubeDesk. Cloud requests carry the creator's TubeDesk
// sign-in cookie; nothing else is sent.
const CLOUD = 'https://app.gettubedesk.com';
const LOCAL = 'http://localhost:4949';
const DEFAULT_BASE = CLOUD;
const isLocal = b => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(b);

// People who already used the extension with TubeDesk on their own computer keep that setting after this update.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'update') return;
  const { tdBase } = await chrome.storage.sync.get('tdBase');
  if (!tdBase) await chrome.storage.sync.set({ tdBase: LOCAL });
});

async function base() {
  const { tdBase } = await chrome.storage.sync.get('tdBase');
  return (tdBase || DEFAULT_BASE).replace(/\/$/, '');
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      const b = await base();
      const opts = { method: msg.method || 'GET', headers: {}, credentials: isLocal(b) ? 'omit' : 'include' };
      if (msg.body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(msg.body); }
      const res = await fetch(b + '/api' + msg.path, opts);
      const text = await res.text();
      let json; try { json = JSON.parse(text); } catch { json = { error: text }; }
      if (res.status === 401 && !isLocal(b)) json = { error: `Sign in to TubeDesk at ${b.replace(/^https?:\/\//, '')}, then reload this page.`, signIn: b + '/' };
      sendResponse({ ok: res.ok, status: res.status, json, base: b, hosted: !isLocal(b) });
    } catch (e) {
      const b = await base();
      sendResponse({ ok: false, status: 0, base: b, hosted: !isLocal(b), json: { error: isLocal(b) ? 'TubeDesk is not running at ' + b + '. Start it with `npm start` (or the LaunchAgent).' : 'Could not reach TubeDesk at ' + b + '. Check your connection, then reload this page.' } });
    }
  })();
  return true; // async
});
