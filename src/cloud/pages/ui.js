// Shared pieces of the TubeDesk web app: element builder, API calls, notices, and the signed-in state.
// Screens live in app.js (the core ones) and in screens/<route>.js (loaded on demand for #/<route>).
export const $ = (sel, root = document) => root.querySelector(sel);
export function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'value') e.value = v; else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}
/** Replace an element's contents, skipping empty values (the DOM would print them as the word "null"). */
export function fill(el, ...kids) { el.replaceChildren(...kids.flat().filter(k => k !== null && k !== undefined && k !== false)); return el; }
export const num = n => Number(n || 0).toLocaleString();
/**
 * A date, as the creator's own day. A calendar day ("2026-12-16") is shown as that day, never moved by the browser's
 * zone; a moment in time is shown in the account's time zone (New York unless the account set another).
 */
export const when = iso => {
  try {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(iso));
    return new Date(day ? `${iso}T12:00:00Z` : iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: day ? 'UTC' : state.me?.timeZone || undefined });
  } catch { return ''; }
};

export class ApiError extends Error { constructor(message, status, extra) { super(message); this.status = status; Object.assign(this, extra); } }
export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, { method, headers: { 'x-requested-with': 'tubedesk', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError('TubeDesk could not be reached. Check your connection and try again.', 0); }
  if (res.status === 401) { location.href = '/'; throw new ApiError('Signed out.', 401); }
  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const msg = res.status === 429 && !data?.error ? 'Too many requests at once. Wait a minute and try again.' : data?.error || 'Something went wrong on our side. Try again in a moment.';
    throw new ApiError(msg, res.status, { upgrade: data?.upgrade, needs: data?.needs, adds: data?.adds });
  }
  return data;
}

// remembered per browser only; a browser that blocks storage simply starts on the first channel
export const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } }, del: k => { try { localStorage.removeItem(k); } catch { /* */ } } };
export const state = { me: null, home: null, channelId: store.get('td_channel') };
export const view = $('#view');
export const enc = encodeURIComponent;

// ---------- small building blocks ----------
export function notice(text, kind = '', ...acts) {
  return h('div', { class: `notice ${kind}`, role: kind === 'bad' ? 'alert' : 'status' }, text, acts.length ? h('div', { class: 'acts' }, acts) : null);
}
/** Show an error where the person is looking. A plan limit becomes an invitation, not a dead end. */
export function problem(e) {
  // one plain sentence on what the plan adds, then one button: no countdowns, no repeated prompts
  if (e.status === 402) return notice([e.message.replace(/\s*Upgrade at https?:\S+/, '').replace(/:\s*https?:\S+$/, '.'), e.adds].filter(Boolean).join(' '), 'warn', h('a', { class: 'button small', href: '#/plan' }, 'See plans'));
  const again = h('button', { class: 'button small quiet', type: 'button' }, 'Try again');
  again.addEventListener('click', () => window.dispatchEvent(new HashChangeEvent('hashchange')));
  const report = h('a', { class: 'link', href: `mailto:support@gettubedesk.com?subject=${encodeURIComponent('Problem in TubeDesk')}&body=${encodeURIComponent(`What happened: ${e.message}\nScreen: ${location.hash || '#/'}\nTime: ${new Date().toISOString()}\n\nWhat I was doing:\n`)}` }, 'Report this problem');
  return e.status === 0 || e.status >= 500 ? notice(e.message, 'bad', again, report) : notice(e.message, e.status === 429 ? 'warn' : 'bad');
}
export function busy(button, fn) {
  return async ev => {
    ev?.preventDefault?.();
    if (button.disabled) return;
    const label = button.textContent; button.disabled = true; button.textContent = 'Working…';
    try { await fn(ev); } finally { button.disabled = false; button.textContent = label; }
  };
}
export const loading = text => h('p', { class: 'loading' }, text || 'Loading…');
export function setTitle(t) { document.title = t ? `${t} | TubeDesk` : 'TubeDesk'; }

// ---------- data ----------
export async function loadMe() {
  state.me = await api('/api/me');
  const ids = state.me.channels.map(c => c.id);
  if (!ids.includes(state.channelId)) state.channelId = ids[0] || null;
  const sel = $('#channel');
  sel.textContent = '';
  for (const c of state.me.channels) sel.append(h('option', { value: c.id }, c.title || c.id));
  sel.value = state.channelId || '';
  sel.hidden = state.me.channels.length < 2;
  $('#plan').textContent = state.me.launchFree && state.me.account.planName === 'Creator' ? 'Free while we launch' : `${state.me.account.planName} plan`;
}
export async function loadHome(force) {
  if (state.home && !force && state.home.channel?.id === state.channelId) return state.home;
  state.home = await api('/api/app/home' + (state.channelId ? `?channel=${enc(state.channelId)}` : ''));
  return state.home;
}
