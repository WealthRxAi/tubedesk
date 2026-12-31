// #/ask: Ask TubeDesk, a chat with the selected channel. Answers come from TubeDesk's own AI, inside TubeDesk, from
// the channel's own numbers. An answer can point to the screen where a change is previewed and approved; it never
// changes anything by itself. The chat is kept in this browser tab only (sessionStorage), per channel.
import { h, fill, api, state, view, loading, notice, problem, setTitle } from '../ui.js';

const KEY = () => `td_ask_${state.channelId || 'first'}`;
const keep = {
  get() { try { const t = JSON.parse(sessionStorage.getItem(KEY()) || '[]'); return Array.isArray(t) ? t.slice(-12) : []; } catch { return []; } },
  set(t) { try { sessionStorage.setItem(KEY(), JSON.stringify(t.slice(-12))); } catch { /* storage blocked: the chat lasts until the page closes */ } },
  clear() { try { sessionStorage.removeItem(KEY()); } catch { /* */ } },
};
// The answer as paragraphs, with "- " lines shown as a real bulleted list and **bold** marks removed.
const bullet = /^[-•*]\s+/;
const clean = t => t.replace(/\*\*(.+?)\*\*/g, '$1').trim();
function paras(text) {
  const out = []; let list = null;
  for (const line of String(text).split(/\n+/).map(l => l.trim()).filter(Boolean)) {
    if (bullet.test(line)) { if (!list) { list = h('ul', {}); out.push(list); } list.append(h('li', {}, clean(line.replace(bullet, '')))); }
    else { list = null; out.push(h('p', {}, clean(line))); }
  }
  return out;
}

function turnView(t) {
  return h('li', { class: 'turn' },
    h('p', { class: 'q' }, t.q),
    h('div', { class: 'a' }, paras(t.a),
      t.next?.length ? h('div', { class: 'acts' }, t.next.map((n, i) => h('a', { class: `button small${i ? ' quiet' : ''}`, href: n.href }, n.label))) : null));
}

export default async function () {
  setTitle('Ask TubeDesk');
  fill(view, loading());
  const st = await api('/api/app/ask');
  const channel = (state.me.channels.find(c => c.id === state.channelId) || state.me.channels[0])?.title || 'your channel';
  const thread = keep.get();
  const list = h('ol', { class: 'chat' }, thread.map(turnView));
  const box = h('textarea', { id: 'ask-q', rows: 2, maxlength: 500, placeholder: 'Ask anything about your channel', 'aria-label': 'Your question' });
  const send = h('button', { class: 'button', type: 'submit' }, 'Ask');
  const msg = h('div', { class: 'ask-msg' });
  const left = h('p', { class: 'sub fine' });
  const count = s => fill(left, s.cap ? `${s.used} of ${s.cap} AI answers used this month. ` : '', 'TubeDesk reads your channel\'s numbers to answer. It never changes anything on YouTube by itself: every change is previewed and approved by you.');
  count(st);
  const chips = h('div', { class: 'chips' }, (st.suggestions || []).map(s => h('button', { class: 'chip', type: 'button', onclick: () => { box.value = s; form.requestSubmit(); } }, s)));
  chips.hidden = thread.length > 0;
  const restart = h('button', { class: 'link', type: 'button', onclick: () => { keep.clear(); thread.length = 0; fill(list); chips.hidden = false; restart.hidden = true; box.focus(); } }, 'Start a new chat');
  restart.hidden = !thread.length;

  const form = h('form', { class: 'askform', onsubmit: async ev => {
    ev.preventDefault();
    const q = box.value.trim();
    if (!q || send.disabled) return;
    send.disabled = true; send.textContent = 'Thinking…'; fill(msg);
    const pending = h('li', { class: 'turn' }, h('p', { class: 'q' }, q), h('div', { class: 'a' }, loading('Reading your numbers…')));
    list.append(pending); chips.hidden = true;
    pending.scrollIntoView?.({ block: 'nearest' });
    try {
      const r = await api('/api/app/ask', { method: 'POST', body: { channel: state.channelId, question: q, history: thread.map(t => ({ q: t.q, a: t.a })) } });
      const t = { q, a: r.answer, next: r.next || [] };
      thread.push(t); keep.set(thread);
      pending.replaceWith(turnView(t));
      box.value = ''; count(r); restart.hidden = false;
    } catch (e) {
      pending.remove(); chips.hidden = thread.length > 0;
      fill(msg, problem(e));
    } finally { send.disabled = false; send.textContent = 'Ask'; box.focus(); }
  } }, box, send);
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });

  const off = !st.on ? notice('Ask TubeDesk is not switched on yet. Your report, fixes and research still work as usual.', 'warn')
    : !st.cap ? notice('Ask TubeDesk comes with the Creator plan.', 'warn', h('a', { class: 'button small', href: '#/plan' }, 'See plans'))
    : null;
  fill(view, h('section', { class: 'view ask-view' },
    h('h2', {}, 'Ask TubeDesk'),
    h('p', { class: 'headline answer' }, `Ask anything about ${channel}. The answers come from your own numbers.`),
    off,
    list,
    off ? null : chips,
    off ? null : form,
    msg,
    h('div', { class: 'acts' }, restart),
    left));
  // a question typed on the home screen arrives as #/ask?q=…
  const q = new URLSearchParams(location.hash.split('?')[1] || '').get('q');
  if (q && !off) { history.replaceState(null, '', `${location.pathname}#/ask`); box.value = q.slice(0, 500); form.requestSubmit(); }
  else if (!off) box.focus();
}
