// The free public tools. Everything is written with textContent; nothing is stored in the browser.
const tool = document.querySelector('main').dataset.tool;
const form = document.getElementById('form'), input = document.getElementById('q'), out = document.getElementById('out');
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}
const num = n => Number(n || 0).toLocaleString();
const show = (...kids) => out.replaceChildren(...kids.flat().filter(Boolean));
const cta = text => h('div', { class: 'cta' }, h('p', {}, text), h('a', { class: 'button', href: '/' }, 'Fix these for me: sign in free'));

function drawCheck(r) {
  const when = new Date(r.fetchedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fact = (value, name, label) => h('li', {}, h('b', {}, value), h('span', {}, name), label ? h('small', {}, label) : null);
  show(
    h('div', { class: 'who' }, r.channel.thumbnail ? h('img', { src: r.channel.thumbnail, alt: '', width: '56', height: '56', referrerpolicy: 'no-referrer' }) : null,
      h('div', {}, h('h2', {}, r.channel.title), h('a', { href: r.channel.url, rel: 'noopener' }, 'Open this channel on YouTube'))),
    h('ul', { class: 'facts' },
      fact(r.subscribers === null ? 'Hidden' : num(r.subscribers), 'Subscribers', 'From YouTube'),
      fact(r.uploadsPerWeek ? String(r.uploadsPerWeek.value) : 'Not enough uploads', 'Uploads a week', r.uploadsPerWeek?.label),
      fact(r.typicalViews ? num(r.typicalViews.value) : 'No uploads yet', 'Typical views a video', r.typicalViews?.label),
      r.earnings ? fact(`$${num(r.earnings.low)} to $${num(r.earnings.high)}`, 'Estimated earnings a month', r.earnings.label) : null),
    r.observations.length ? h('h3', {}, 'Three things we noticed') : h('div', { class: 'notice' }, 'This channel has no public uploads to look at yet.'),
    r.observations.length ? h('ul', { class: 'rows' }, r.observations.map(o => h('li', {}, h('span', { class: `pill ${o.ok ? 'good' : 'mid'}` }, o.ok ? `${o.topic}: good` : `${o.topic}: fix`), h('span', { class: 'meta' }, o.text)))) : null,
    h('p', { class: 'sub src' }, `Source: YouTube public data, fetched ${when}. ${r.attribution}`),
    cta(r.observations.some(o => !o.ok) ? 'TubeDesk can prepare these fixes for you. You see every change before it goes to YouTube.' : 'Sign in and TubeDesk shows what to make next and what is holding the channel back.'),
  );
}
function drawTitle(r) {
  const failed = r.checks.filter(c => !c.pass), passed = r.checks.filter(c => c.pass);
  const rows = (list, ok) => h('ul', { class: 'rows' }, list.map(c => h('li', {}, h('span', { class: `pill ${ok ? 'good' : 'mid'}` }, ok ? 'Good' : 'Change'), ' ', c.name, c.detail && c.detail !== 'OK' ? h('span', { class: 'meta' }, c.detail) : null)));
  show(
    h('div', { class: 'scoreline' }, h('b', {}, `${r.score} / 100`), h('span', {}, r.label)),
    failed.length ? [h('h3', {}, 'What to change'), rows(failed, false)] : h('div', { class: 'notice good' }, 'This title passes every check.'),
    passed.length ? [h('h3', {}, 'What works'), rows(passed, true)] : null,
    cta('TubeDesk checks every title on your channel like this and prepares the fixes for you.'),
  );
}
async function run(value) {
  value = String(value || '').trim(); if (!value) return;
  const button = form.querySelector('button'); button.disabled = true;
  show(h('p', { class: 'loading' }, tool === 'check' ? 'Reading the channel’s public numbers…' : 'Checking…'));
  try {
    const res = await fetch(tool === 'check' ? `/public/check?channel=${encodeURIComponent(value)}` : `/public/title?title=${encodeURIComponent(value)}`);
    const data = await res.json().catch(() => null);
    if (!res.ok) show(h('div', { class: `notice ${res.status === 429 ? 'warn' : 'bad'}`, role: 'alert' }, data?.error || 'Too many checks from this connection. Try again later.', res.status === 429 ? h('div', { class: 'acts' }, h('a', { class: 'button small', href: '/' }, 'Sign in free')) : null));
    else (tool === 'check' ? drawCheck : drawTitle)(data);
  } catch { show(h('div', { class: 'notice bad', role: 'alert' }, 'TubeDesk could not be reached. Check your connection and try again.')); }
  button.disabled = false;
}
form.addEventListener('submit', ev => { ev.preventDefault(); run(input.value); });
const given = new URLSearchParams(location.search).get(tool === 'check' ? 'channel' : 'title');
if (given) { input.value = given; run(given); }
