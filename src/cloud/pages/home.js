const post = (url, method = 'POST', body) => fetch(url, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'tubedesk' }, body: body ? JSON.stringify(body) : undefined });
const el = (tag, text, attrs = {}) => { const e = document.createElement(tag); if (text) e.textContent = text; for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const notice = text => { const n = document.getElementById('notice'); n.textContent = text; n.hidden = !text; };

async function load() {
  const res = await fetch('/api/me');
  if (res.status === 401) { location.href = '/'; return; }
  const { account, channels } = await res.json();
  document.getElementById('hello').textContent = account.name ? `Welcome, ${account.name.split(' ')[0]}` : 'Your channel';
  const list = document.getElementById('channels'); list.textContent = '';
  if (!channels.length) notice('This Google account has no YouTube channel connected. Sign out and sign in with the account that manages your channel.');
  for (const c of channels) {
    const li = el('li');
    if (c.thumbnail) li.append(el('img', '', { src: c.thumbnail, alt: '' }));
    const text = el('div', c.title || c.id);
    text.append(el('small', `${Number(c.subscribers || 0).toLocaleString()} subscribers`));
    li.append(text);
    const off = el('button', 'Disconnect', { class: 'button quiet', style: 'margin-left:auto;padding:10px 14px;font-size:15px' });
    off.onclick = async () => {
      if (!confirm(`Disconnect ${c.title}? TubeDesk deletes what it stored about this channel.`)) return;
      await post(`/api/channels/${encodeURIComponent(c.id)}/disconnect`); load();
    };
    li.append(off); list.append(li);
  }
}
document.getElementById('signout').onclick = async () => { await post('/auth/signout'); location.href = '/'; };
document.getElementById('delete').onclick = async () => {
  if (!confirm('Delete your TubeDesk account and everything stored for it? This cannot be undone.')) return;
  const r = await post('/api/account', 'DELETE', { confirm: 'delete my account' });
  if (r.ok) location.href = '/'; else notice('The account could not be deleted. Try again, or write to us.');
};
if (new URLSearchParams(location.search).get('welcome') === 'new') notice('You are in. TubeDesk is reading your channel now; the first report is ready in about a minute.');
load();
