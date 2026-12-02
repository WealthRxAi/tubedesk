// The TubeDesk web app. No framework and no build step: one module that draws each screen from the hosted API.
// Everything shown comes from the signed-in account; every piece of text is set as text, never as HTML.

const $ = (sel, root = document) => root.querySelector(sel);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'value') e.value = v; else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}
/** Replace an element's contents, skipping empty values (the DOM would print them as the word "null"). */
function fill(el, ...kids) { el.replaceChildren(...kids.flat().filter(k => k !== null && k !== undefined && k !== false)); return el; }
const num = n => Number(n || 0).toLocaleString();
const when = iso => { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch { return ''; } };

class ApiError extends Error { constructor(message, status, extra) { super(message); this.status = status; Object.assign(this, extra); } }
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, { method, headers: { 'x-requested-with': 'tubedesk', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError('TubeDesk could not be reached. Check your connection and try again.', 0); }
  if (res.status === 401) { location.href = '/'; throw new ApiError('Signed out.', 401); }
  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const msg = res.status === 429 && !data?.error ? 'Too many requests at once. Wait a minute and try again.' : data?.error || 'Something went wrong on our side. Try again in a moment.';
    throw new ApiError(msg, res.status, { upgrade: data?.upgrade, needs: data?.needs });
  }
  return data;
}

// remembered per browser only; a browser that blocks storage simply starts on the first channel
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } }, del: k => { try { localStorage.removeItem(k); } catch { /* */ } } };
const state = { me: null, home: null, channelId: store.get('td_channel') };
const view = $('#view');
const enc = encodeURIComponent;

// ---------- small building blocks ----------
function notice(text, kind = '', ...acts) {
  return h('div', { class: `notice ${kind}`, role: kind === 'bad' ? 'alert' : 'status' }, text, acts.length ? h('div', { class: 'acts' }, acts) : null);
}
/** Show an error where the person is looking. A plan limit becomes an invitation, not a dead end. */
function problem(e) {
  if (e.status === 402) return notice(e.message.replace(/\s*Upgrade at https?:\S+/, '').replace(/:\s*https?:\S+$/, '.'), 'warn', h('a', { class: 'button small', href: '#/plan' }, 'See plans'));
  return notice(e.message, e.status === 429 ? 'warn' : 'bad');
}
function busy(button, fn) {
  return async ev => {
    ev?.preventDefault?.();
    if (button.disabled) return;
    const label = button.textContent; button.disabled = true; button.textContent = 'Working…';
    try { await fn(ev); } finally { button.disabled = false; button.textContent = label; }
  };
}
const loading = text => h('p', { class: 'loading' }, text || 'Loading…');
function setTitle(t) { document.title = t ? `${t} | TubeDesk` : 'TubeDesk'; }

// ---------- data ----------
async function loadMe() {
  state.me = await api('/api/me');
  const ids = state.me.channels.map(c => c.id);
  if (!ids.includes(state.channelId)) state.channelId = ids[0] || null;
  const sel = $('#channel');
  sel.textContent = '';
  for (const c of state.me.channels) sel.append(h('option', { value: c.id }, c.title || c.id));
  sel.value = state.channelId || '';
  sel.hidden = state.me.channels.length < 2;
  $('#plan').textContent = `${state.me.account.planName} plan`;
}
async function loadHome(force) {
  if (state.home && !force && state.home.channel?.id === state.channelId) return state.home;
  state.home = await api('/api/app/home' + (state.channelId ? `?channel=${enc(state.channelId)}` : ''));
  return state.home;
}

// ---------- the home screen ----------
function standing(home) {
  const s = home.report?.score;
  if (!s || typeof s.score !== 'number') return 'Pick a question to start.';
  const word = s.score >= 75 ? 'in good shape' : s.score >= 50 ? 'doing okay, with room to grow' : 'held back by a few fixable things';
  const weakest = { packaging: 'titles, descriptions and tags', consistency: 'how often you upload', hitRate: 'how many videos take off', engagement: 'likes and comments' }[s.weakest];
  return `Your channel scores ${s.score} out of 100: ${word}.${weakest ? ` The weakest part is ${weakest}.` : ''}`;
}
function todayCards(home) {
  const cards = [];
  const fix = home.fixes?.[0];
  if (fix) cards.push(h('div', { class: 'card' }, h('span', { class: 'kind' }, 'Fix'), h('h3', {}, fix.problem), h('p', {}, `${fix.videosAffected} of ${fix.of} videos.`), h('a', { class: 'button small go', href: '#/growth' }, 'Fix it')));
  const signals = Array.isArray(home.ideaMaterial?.signals) ? home.ideaMaterial.signals : [];
  const q = signals.find(s => /question|ask/i.test(s.type || '')) || signals.find(s => /breakout/i.test(s.type || '')) || signals[0];
  if (q) cards.push(h('div', { class: 'card' }, h('span', { class: 'kind' }, /question|ask/i.test(q.type) ? 'Your viewers are asking' : 'Worth a look'), h('h3', {}, String(q.text).slice(0, 140)), h('a', { class: 'button small quiet go', href: '#/next' }, 'See idea material')));
  const slot = home.ideaMaterial?.bestTimesToPublish?.[0];
  if (slot?.local) cards.push(h('div', { class: 'card' }, h('span', { class: 'kind' }, 'Your next good time to publish'), h('h3', {}, slot.local), h('p', {}, 'Based on when your own uploads did best.'), h('a', { class: 'button small quiet go', href: '#/next' }, 'More times')));
  return cards.slice(0, 3);
}
async function showHome() {
  setTitle('');
  fill(view, loading('Reading your channel…'));
  if (!state.me.channels.length) {
    $('#hello').textContent = 'Connect your channel';
    $('#standing').textContent = '';
    fill(view, notice('This Google account has no YouTube channel connected. Sign in with the Google account that manages your channel.', 'warn', h('a', { class: 'button small', href: '/auth/google?add=1' }, 'Connect a channel')));
    return;
  }
  const home = await loadHome();
  $('#hello').textContent = home.channel?.title || 'Your channel';
  if (home.stillLoading) {
    $('#standing').textContent = 'TubeDesk is reading your channel for the first time.';
    fill(view, notice('This takes about a minute. The page updates by itself.'));
    setTimeout(() => { if (location.hash.replace(/^#\/?/, '') === '') { state.home = null; route(); } }, 5000);
    return;
  }
  $('#standing').textContent = standing(home);
  const cards = todayCards(home);
  fill(view, h('section', { class: 'view' }, h('h2', {}, 'Today'), cards.length ? h('div', { class: 'today' }, cards) : h('p', { class: 'sub' }, 'Nothing needs your attention right now. Pick a question above.')));
}

// ---------- What should I make next? ----------
async function showNext() {
  setTitle('What should I make next?');
  const home = await loadHome();
  const results = h('div', {});
  const input = h('input', { type: 'text', name: 'q', placeholder: 'A topic, for example: sourdough for beginners', 'aria-label': 'Topic to research', maxlength: '80' });
  const go = h('button', { class: 'button', type: 'submit' }, 'Research');
  async function search(q) {
    q = String(q || '').trim(); if (!q) return;
    input.value = q;
    fill(results, loading(`Looking at what people search for around "${q}"…`));
    try {
      const [explore, demand] = await Promise.all([api(`/api/keywords/explore?q=${enc(q)}`), api(`/api/keywords/demand?q=${enc(q)}`).catch(() => null)]);
      const band = demand?.band;
      const line = band === 'high' ? 'Lots of people search for this.' : band === 'medium' ? 'A fair number of people search for this.' : band ? 'Few people search for this exact phrase.' : '';
      const chips = list => h('ul', { class: 'chips' }, list.slice(0, 14).map(k => h('li', {}, h('button', { type: 'button', onclick: () => search(k) }, k))));
      fill(results, 
        band ? h('p', {}, h('span', { class: `pill ${band === 'high' ? 'good' : band === 'medium' ? 'mid' : ''}` }, `Interest: ${band}`), ' ', line) : null,
        h('p', { class: 'sub' }, 'This is an estimate from YouTube\'s own search suggestions. YouTube does not publish search numbers.'),
        explore.autocomplete?.length ? h('div', {}, h('h3', {}, 'People also search for'), chips(explore.autocomplete)) : null,
        explore.questions?.length ? h('div', {}, h('h3', { style: 'margin-top:20px' }, 'Questions people ask'), chips([...explore.questions].sort((a, b) => (a.source === 'autocomplete' ? 0 : 1) - (b.source === 'autocomplete' ? 0 : 1)).map(x => x.keyword))) : null,
        !explore.autocomplete?.length && !explore.questions?.length ? notice('No suggestions came back for that. Try a shorter or more common phrase.') : null,
      );
    } catch (e) { fill(results, problem(e)); }
  }
  const signals = Array.isArray(home.ideaMaterial?.signals) ? home.ideaMaterial.signals : [];
  const slots = Array.isArray(home.ideaMaterial?.bestTimesToPublish) ? home.ideaMaterial.bestTimesToPublish : [];
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Research a topic'),
    h('p', { class: 'sub' }, 'Type what your next video might be about. Research is free and unlimited.'),
    h('form', { class: 'search', onsubmit: ev => { ev.preventDefault(); search(input.value); } }, input, go),
    results,
    h('h2', {}, 'Idea material from your channel'),
    signals.length
      ? h('ul', { class: 'rows' }, signals.slice(0, 12).map(s => h('li', {}, h('div', { class: 'meta' }, s.type || 'Signal'), String(s.text))))
      : h('p', { class: 'sub' }, 'Nothing yet. Track a few competitors and this fills with their breakout videos and what viewers ask for.'),
    slots.length ? h('div', {}, h('h2', {}, 'Good times to publish'), h('ul', { class: 'rows' }, slots.map(s => h('li', {}, s.local)))) : null,
    h('div', { class: 'notice' }, 'Want finished video ideas, not just material? Connect TubeDesk to ChatGPT or Claude and ask "what should I make next?".', h('div', { class: 'acts' }, h('a', { class: 'button small quiet', href: '#/apps' }, 'Connect your AI'))),
  ));
}

// ---------- Why isn't my channel growing? ----------
const EDITS = {
  'title too long': { field: 'title', label: 'New title', hint: 'Keep it to 70 characters or fewer so phones show all of it.', max: 100 },
  'title too short': { field: 'title', label: 'New title', hint: 'Say what the video is about in 20 characters or more.', max: 100 },
  'few tags': { field: 'tags', label: 'Tags, separated by commas', hint: 'Use at least five that match what people search for.' },
  'thin description': { field: 'description', label: 'Description', hint: 'A short paragraph is enough. Put the key phrases in the first two lines.' },
  'no chapters': { field: 'description', label: 'Description', hint: 'Add lines like "0:00 Intro" and "1:30 The first step" to make chapters.' },
};
function fixEditor(video, key, onChanged) {
  const spec = EDITS[key];
  const box = h('div', { class: 'editor' }, loading());
  (async () => {
    let current = video.title;
    try {
      if (spec.field !== 'title') { const v = await api(`/api/videos/${enc(video.id)}`); current = spec.field === 'tags' ? (v.tags || []).join(', ') : (v.description || ''); }
    } catch (e) { return fill(box, problem(e)); }
    const field = spec.field === 'description' ? h('textarea', { 'aria-label': spec.label }) : h('input', { type: 'text', 'aria-label': spec.label, maxlength: spec.max ? String(spec.max) : null });
    field.value = current;
    const count = h('div', { class: 'count' });
    const out = h('div', {});
    const tick = () => { count.textContent = spec.field === 'title' ? `${field.value.length} characters` : spec.field === 'tags' ? `${field.value.split(',').map(s => s.trim()).filter(Boolean).length} tags` : `${field.value.trim().split(/\s+/).filter(Boolean).length} words`; };
    field.addEventListener('input', tick); tick();
    const previewBtn = h('button', { class: 'button small', type: 'button' }, 'Preview the change');
    previewBtn.addEventListener('click', busy(previewBtn, async () => {
      const value = field.value.trim();
      if (!value) return fill(out, notice('Type the new text first.', 'warn'));
      const op = spec.field === 'tags' ? { field: 'tags', action: 'set', values: value.split(',').map(s => s.trim()).filter(Boolean) } : { field: spec.field, action: 'set', value };
      try {
        const p = await api('/api/bulk/preview', { method: 'POST', body: { channelId: state.channelId, videoIds: [video.id], ops: [op] } });
        const item = p.items?.[0];
        if (!item || !p.changes) return fill(out, notice('That is the same as what is on YouTube now, so there is nothing to change.'));
        const show = v => (Array.isArray(v) ? v.join(', ') : String(v ?? ''));
        const applyBtn = h('button', { class: 'button small', type: 'button' }, 'Change it on YouTube');
        applyBtn.addEventListener('click', busy(applyBtn, async () => {
          try {
            await api(`/api/bulk/${enc(p.batchId)}/apply`, { method: 'POST', body: {} });
            const undo = h('button', { class: 'button small quiet', type: 'button' }, 'Undo');
            undo.addEventListener('click', busy(undo, async () => {
              try { await api(`/api/bulk/${enc(p.batchId)}/undo`, { method: 'POST', body: {} }); fill(out, notice('Put back the way it was.', 'good')); onChanged?.(); }
              catch (e) { fill(out, problem(e)); }
            }));
            fill(out, notice('Changed on YouTube.', 'good', undo));
            onChanged?.();
          } catch (e) { out.querySelector('.notice.warn, .notice.bad')?.remove(); out.append(problem(e)); }
        }));
        fill(out, 
          h('div', { class: 'diff' }, h('del', {}, show(item.before?.[spec.field]).slice(0, 600) || '(empty)'), h('ins', {}, show(item.after?.[spec.field]).slice(0, 600))),
          item.problems?.length ? notice(item.problems.join(' '), 'warn') : null,
          h('div', { class: 'acts' }, applyBtn, h('span', { class: 'count' }, 'Nothing changes until you press this. You can undo it afterwards.')),
        );
      } catch (e) { fill(out, problem(e)); }
    }));
    fill(box, h('label', {}, h('div', { class: 'count' }, spec.hint), field), count, h('div', { class: 'acts' }, previewBtn), out);
  })();
  return box;
}
const plainGrade = g => (/vs subscribers/i.test(g.name) ? 'How a typical video\'s views compare with your subscriber count' : /engagement/i.test(g.name) ? 'Likes and comments compared with views on recent videos' : g.detail || '');
async function showGrowth() {
  setTitle('Why isn\'t my channel growing?');
  fill(view, loading('Checking your channel…'));
  const home = await loadHome();
  const card = home.report?.card, score = home.report?.score;
  const grades = Array.isArray(card?.grades) ? card.grades : [];
  const gradeClass = g => (/^A|^B/.test(g) ? 'good' : /^C/.test(g) ? 'mid' : 'bad');
  const fixList = h('ul', { class: 'rows' });
  let health = null;
  for (const fix of home.fixes || []) {
    const body = h('div', {});
    const open = h('button', { class: 'button small', type: 'button' }, EDITS[fix.key] ? 'Fix it' : 'How to fix');
    open.addEventListener('click', busy(open, async () => {
      if (body.childNodes.length) return fill(body);
      if (!EDITS[fix.key]) return fill(body, notice(fix.fix || 'This one is changed in YouTube Studio.'));
      try { health = health || await api(`/api/channels/${enc(state.channelId)}/health`); } catch (e) { return fill(body, problem(e)); }
      const vids = (health.issues || []).filter(i => i.problems.includes(fix.key)).slice(0, 8);
      fill(body, 
        h('p', { class: 'sub', style: 'margin-top:10px' }, `${fix.fix} Your most-viewed videos are first.`),
        h('ul', { class: 'rows' }, vids.map(v => {
          const slot = h('div', {});
          const edit = h('button', { class: 'link', type: 'button' }, 'Edit');
          edit.addEventListener('click', () => { if (slot.childNodes.length) fill(slot); else fill(slot, fixEditor(v, fix.key, () => { state.home = null; })); });
          return h('li', {}, h('div', { class: 'head' }, h('div', {}, v.title, h('div', { class: 'meta' }, `${num(v.view_count)} views`)), edit), slot);
        })),
      );
    }));
    fixList.append(h('li', {}, h('div', { class: 'head' }, h('div', {}, h('h3', {}, fix.problem), h('div', { class: 'meta' }, `${fix.videosAffected} of ${fix.of} videos`)), open), body));
  }
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Your channel report'),
    h('p', { class: 'sub' }, standing(home)),
    grades.length ? h('ul', { class: 'rows' }, grades.map(g => h('li', {}, h('div', { class: 'head' }, h('div', {}, String(g.name).replace(/\s*\(.*\)$/, ''), h('div', { class: 'meta' }, plainGrade(g))), h('span', { class: `pill ${gradeClass(String(g.grade))}` }, `Grade ${g.grade}`))))) : null,
    h('h2', {}, 'What to fix first'),
    (home.fixes || []).length ? h('p', { class: 'sub' }, 'These hold back the most videos. Each change is shown to you before it reaches YouTube, and can be undone.') : null,
    (home.fixes || []).length ? fixList : notice('No common problems found in your titles, descriptions or tags.', 'good'),
    score?.sample ? h('p', { class: 'sub', style: 'margin-top:18px' }, `Based on ${score.sample.videos} of your videos. Scores are TubeDesk's own checklist, not a prediction from YouTube.`) : null,
  ));
}

// ---------- Do it for me ----------
async function showDo() {
  setTitle('Do it for me');
  const replies = h('div', {}, loading('Looking for unanswered questions…'));
  const ranks = h('div', {}, loading());
  const kw = h('input', { type: 'text', placeholder: 'A search phrase, for example: how to shape sourdough', 'aria-label': 'Search phrase to track', maxlength: '80' });
  const add = h('button', { class: 'button', type: 'submit' }, 'Track it');
  const rankMsg = h('div', {});
  async function drawRanks() {
    try {
      const { keywords } = await api(`/api/ranks?channelId=${enc(state.channelId)}`);
      fill(ranks, keywords.length ? h('ul', { class: 'rows' }, keywords.map(k => {
        const rm = h('button', { class: 'link', type: 'button' }, 'Stop tracking');
        rm.addEventListener('click', busy(rm, async () => { try { await api(`/api/ranks/${enc(k.id)}`, { method: 'DELETE' }); drawRanks(); } catch (e) { fill(rankMsg, problem(e)); } }));
        return h('li', {}, h('div', { class: 'head' }, h('div', {}, k.keyword, h('div', { class: 'meta' }, k.position ? `You are number ${k.position}${k.bestVideo ? ` with "${k.bestVideo}"` : ''}` : 'Not in the top results yet')), rm));
      })) : h('p', { class: 'sub' }, 'You are not tracking any search phrases yet.'));
    } catch (e) { fill(ranks, problem(e)); }
  }
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Answer your viewers'),
    h('p', { class: 'sub' }, 'Questions on your videos that nobody has answered. Write the reply; TubeDesk posts it as your channel when you press the button.'),
    replies,
    h('h2', {}, 'Track where you rank in search'),
    h('p', { class: 'sub' }, 'TubeDesk checks each phrase and shows where your videos appear.'),
    h('form', { class: 'search', onsubmit: busy(add, async () => {
      const keyword = kw.value.trim(); if (!keyword) return;
      try { await api('/api/ranks', { method: 'POST', body: { channelId: state.channelId, keyword } }); kw.value = ''; fill(rankMsg); drawRanks(); }
      catch (e) { fill(rankMsg, problem(e)); }
    }) }, kw, add),
    rankMsg, ranks,
    h('h2', {}, 'Fix titles, descriptions and tags'),
    h('p', { class: 'sub' }, 'The report lists what holds back the most videos, with an editor for each.'),
    h('a', { class: 'button quiet', href: '#/growth' }, 'Open the report'),
    h('h2', {}, 'Hand the rest to your AI'),
    h('p', { class: 'sub' }, 'Connected to ChatGPT or Claude, TubeDesk can rewrite titles across many videos, draft replies and plan your next uploads. You approve each change.'),
    h('a', { class: 'button quiet', href: '#/apps' }, 'Connect your AI'),
    h('h2', {}, 'Cut Shorts and make thumbnails'),
    h('p', { class: 'sub' }, 'Upload the original file of a long video. TubeDesk cuts captioned vertical Shorts from it and makes thumbnails from its frames.'),
    h('a', { class: 'button quiet', href: '#/shorts' }, 'Open Shorts and thumbnails'),
    h('p', { class: 'sub', style: 'margin-top:26px' }, 'Posting to Instagram and TikTok is not part of the hosted version. It works in the free version you run on your own Mac.'),
  ));
  drawRanks();
  try {
    const c = await api(`/api/comments?channel=${enc(state.channelId)}&owner=${enc(state.channelId)}&pages=2`);
    const open = (c.threads || []).filter(t => t.isQuestion && !t.ownerReplied && !t.isOwner).slice(0, 6);
    fill(replies, open.length ? h('ul', { class: 'rows' }, open.map(t => {
      const text = h('textarea', { 'aria-label': `Reply to ${t.author}`, placeholder: 'Your reply', maxlength: '2000' });
      const out = h('div', {});
      const send = h('button', { class: 'button small', type: 'button' }, 'Post reply');
      send.addEventListener('click', busy(send, async () => {
        const reply = text.value.trim();
        if (!reply) return fill(out, notice('Write the reply first.', 'warn'));
        if (!confirm(`Post this reply publicly as ${state.home?.channel?.title || 'your channel'}?`)) return;
        try { await api('/api/comments/reply', { method: 'POST', body: { channelId: state.channelId, parentId: t.id, text: reply } }); fill(out, notice('Posted.', 'good')); text.disabled = true; send.hidden = true; }
        catch (e) { fill(out, problem(e)); }
      }));
      return h('li', {}, h('div', {}, t.text), h('div', { class: 'meta' }, `${t.author}${t.likes ? `, ${t.likes} likes` : ''}`), h('div', { class: 'editor' }, text, h('div', { class: 'acts' }, send), out));
    })) : h('p', { class: 'sub' }, 'No unanswered questions on your recent videos.'));
  } catch (e) { fill(replies, problem(e)); }
}

// ---------- Shorts and thumbnails ----------
const mins = sec => (sec >= 90 ? `${Math.round(sec / 60)} minutes` : `${Math.round(sec)} seconds`);
const size = bytes => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);
/** Send a file with a progress callback. fetch cannot report upload progress, so this one call uses XMLHttpRequest. */
function sendFile(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url); x.setRequestHeader('x-requested-with', 'tubedesk'); x.setRequestHeader('content-type', 'application/octet-stream');
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => { let d = null; try { d = JSON.parse(x.responseText); } catch { /* */ } x.status >= 200 && x.status < 300 ? resolve(d) : reject(new ApiError(d?.error || 'The upload did not finish. Try again.', x.status, { upgrade: d?.upgrade })); };
    x.onerror = () => reject(new ApiError('The upload was interrupted. Check your connection and try again.', 0));
    x.send(file);
  });
}
async function showShorts() {
  setTitle('Shorts and thumbnails');
  view.replaceChildren(loading());
  const paid = state.me.account.plan !== 'free';
  const [vids, ups] = await Promise.all([api(`/api/channels/${enc(state.channelId)}/videos?format=long&limit=40&sort=published_at&dir=desc`), api('/api/uploads').catch(() => ({ uploads: [], limits: {} }))]);
  const videos = (vids.videos || []).filter(v => !v.is_short);
  const pick = h('select', { 'aria-label': 'Video to work on' }, videos.map(v => h('option', { value: v.id }, v.title)));
  const wanted = new URLSearchParams(location.hash.split('?')[1] || '').get('video'); if (wanted && videos.some(v => v.id === wanted)) pick.value = wanted;
  const fileBox = h('div', {}), cutBox = h('div', {}), thumbBox = h('div', {}), shortsBox = h('div', {}, loading());
  let uploads = ups.uploads || [], timer = null;
  const video = () => videos.find(v => v.id === pick.value);
  const stillHere = () => location.hash.startsWith('#/shorts') && view.contains(fileBox);

  async function drawShorts() {
    try {
      const clips = await api(`/api/shorts/${enc(state.channelId)}`);
      fill(shortsBox, clips.length ? h('div', { class: 'shorts' }, clips.map(c => {
        const out = h('div', {});
        const acts = [];
        if (c.url) acts.push(h('a', { class: 'button small', href: c.url, download: `${c.title.replace(/[^\w -]+/g, '').trim() || 'short'}.mp4` }, 'Download'));
        if (c.url && state.me.features?.postToYouTube && c.status === 'ready') {
          const post = h('button', { class: 'button small quiet', type: 'button' }, 'Schedule on YouTube');
          post.addEventListener('click', busy(post, async () => { if (!confirm(`Schedule "${c.title}" to post on your channel at your next good time?`)) return; try { await api(`/api/shorts/clip/${enc(c.id)}/schedule`, { method: 'POST', body: {} }); drawShorts(); } catch (e) { fill(out, problem(e)); } }));
          acts.push(post);
        }
        const state_ = c.status === 'ready' ? `${mins(c.end - c.start)}` : c.status === 'rendering' ? 'Being made…' : c.status === 'failed' ? 'Could not be made' : c.status === 'scheduled' || c.status === 'queued' ? `Scheduled${c.publish_at ? ` for ${new Date(c.publish_at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}` : c.status === 'published' ? 'On YouTube' : c.status;
        return h('div', { class: 'short' },
          c.url ? h('video', { controls: true, preload: 'none', playsinline: true, poster: c.coverUrl || null, src: c.url, 'aria-label': c.title }) : h('div', { class: 'ph' }, state_),
          h('h3', {}, c.title), h('div', { class: 'meta' }, `${state_} · from "${c.video_title || 'your video'}"`), h('div', { class: 'acts' }, acts), out);
      })) : h('p', { class: 'sub' }, 'No Shorts yet. Pick a video above to cut your first ones.'));
    } catch (e) { fill(shortsBox, problem(e)); }
  }
  async function watchJob() {
    clearTimeout(timer);
    if (!stillHere()) return;
    const v = video(); if (!v) return;
    let job; try { job = await api(`/api/shorts/job/${enc(v.id)}`); } catch { return; }
    if (job.running) { fill(cutBox, notice(`Working: ${job.step}. This takes a few minutes; you can leave this page and come back.`)); timer = setTimeout(watchJob, 2500); return; }
    if (job.step === 'failed') fill(cutBox, notice(job.error || 'The Shorts could not be made.', 'bad'), cutButton());
    else { if (job.step === 'done') { await loadMe().catch(() => {}); drawShorts(); } fill(cutBox, job.step === 'done' ? notice(`${job.clips} Short${job.clips === 1 ? '' : 's'} ready below.`, 'good') : null, cutButton()); }
  }
  function cutButton() {
    const cut = h('button', { class: 'button', type: 'button' }, 'Cut 3 Shorts from this video');
    cut.addEventListener('click', busy(cut, async () => {
      try { await api(`/api/shorts/make/${enc(pick.value)}`, { method: 'POST', body: { count: 3 } }); watchJob(); }
      catch (e) { fill(cutBox, problem(e), cutButton()); }
    }));
    const left = state.me.limits.shortsPerMonth ? `${state.me.usage?.shorts || 0} of ${state.me.limits.shortsPerMonth} videos cut this month.` : '';
    return h('div', { class: 'acts' }, cut, h('span', { class: 'count' }, `TubeDesk picks the strongest moments, adds captions and frames them upright. ${left}`));
  }
  function drawThumbs() {
    const words = h('input', { type: 'text', maxlength: '60', placeholder: 'Words on the thumbnail, for example: The 5-year rule', 'aria-label': 'Words on the thumbnail' });
    const make = h('button', { class: 'button', type: 'submit' }, 'Make thumbnails');
    const out = h('div', {});
    fill(thumbBox, h('form', { class: 'search', onsubmit: busy(make, async () => {
      const v = video();
      try {
        const set = await api('/api/media/thumbnails', { method: 'POST', body: { videoId: v.id, title: v.title, headlines: words.value.trim() ? [words.value.trim()] : [], frames: 3 } });
        fill(out, h('div', { class: 'thumbs' }, set.candidates.map((c, n) => {
          const src = `/api/media/thumbnails/${enc(set.id)}/file/${n}`;
          const msg = h('div', {});
          const use = h('button', { class: 'button small quiet', type: 'button' }, 'Use on YouTube');
          use.addEventListener('click', busy(use, async () => {
            if (!confirm(`Replace the thumbnail of "${v.title}" on YouTube with this one?`)) return;
            try { await api('/api/packaging/thumbnail/set', { method: 'POST', body: { channelId: state.channelId, videoId: v.id, setId: set.id, n } }); fill(msg, notice('This is now the thumbnail on YouTube.', 'good')); }
            catch (e) { fill(msg, problem(e)); }
          }));
          return h('div', { class: 'thumb' }, h('img', { src, alt: `Thumbnail option ${n + 1}: ${c.headline}`, loading: 'lazy' }), h('div', { class: 'acts' }, h('a', { class: 'button small', href: src, download: `thumbnail-${n + 1}.jpg` }, 'Download'), use), msg);
        })));
      } catch (e) { fill(out, problem(e)); }
    }) }, words, make), out);
  }
  function drawFile() {
    clearTimeout(timer);
    const v = video();
    if (!v) return fill(fileBox, notice('This channel has no long videos yet. Shorts are cut from videos longer than a minute.'));
    const up = uploads.find(u => u.videoId === v.id);
    if (up) {
      const rm = h('button', { class: 'link', type: 'button' }, 'Delete this file');
      rm.addEventListener('click', busy(rm, async () => { try { await api(`/api/uploads/${enc(up.id)}`, { method: 'DELETE' }); uploads = uploads.filter(u => u.id !== up.id); drawFile(); } catch (e) { fileBox.append(problem(e)); } }));
      fill(fileBox, notice(`Uploaded: ${up.name}, ${mins(up.duration)}, ${size(up.bytes)}. TubeDesk deletes the file by itself ${up.deletedAfterDays} days after upload.`, 'good', rm));
      fill(cutBox, cutButton()); drawThumbs(); watchJob();
      return;
    }
    fill(cutBox); fill(thumbBox, h('p', { class: 'sub' }, 'Upload the video file first; thumbnails are made from its frames.'));
    const input = h('input', { type: 'file', accept: 'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.m4v,.webm,.mkv', 'aria-label': 'Original video file' });
    const send = h('button', { class: 'button', type: 'button' }, 'Upload');
    const bar = h('progress', { max: '100', value: '0', hidden: true, 'aria-label': 'Upload progress' });
    const msg = h('div', {});
    send.addEventListener('click', busy(send, async () => {
      const f = input.files?.[0];
      if (!f) return fill(msg, notice('Choose the video file first.', 'warn'));
      const cap = (ups.limits?.uploadMb || state.me.limits.uploadMb || 0) * 1024 * 1024;
      if (cap && f.size > cap) return fill(msg, notice(`That file is ${size(f.size)}. Your plan takes files up to ${size(cap)}. Export a smaller copy (1080p is plenty for Shorts) and try again.`, 'warn'));
      bar.hidden = false; fill(msg);
      try { const done = await sendFile(`/api/uploads?videoId=${enc(v.id)}&name=${enc(f.name)}`, f, p => { bar.value = Math.round(p * 100); }); uploads = uploads.filter(u => u.videoId !== v.id).concat(done); drawFile(); }
      catch (e) { bar.hidden = true; fill(msg, problem(e)); }
    }));
    fill(fileBox, h('p', { class: 'sub' }, `Choose the original file of "${v.title}" from your computer or phone: the same video you published, with its sound.`), h('div', { class: 'search' }, input, send), bar, msg);
  }
  pick.addEventListener('change', drawFile);
  view.replaceChildren(h('section', { class: 'view' },
    h('h2', {}, 'Cut Shorts from a long video'),
    h('p', { class: 'sub' }, 'Pick one of your videos and upload its original file. TubeDesk finds the strongest moments and cuts them into upright Shorts with captions.'),
    paid ? null : notice('Cutting Shorts and making thumbnails come with the Creator plan.', 'warn', h('a', { class: 'button small', href: '#/plan' }, 'See plans')),
    videos.length ? h('label', { class: 'field' }, 'Video', pick) : null,
    fileBox, cutBox,
    h('h2', {}, 'Thumbnails for this video'), thumbBox,
    h('h2', {}, 'Your Shorts'),
    state.me.features?.postToYouTube ? null : h('p', { class: 'sub' }, 'Download a Short and upload it in YouTube Studio or the YouTube app. Posting straight from TubeDesk is not switched on yet.'),
    shortsBox,
  ));
  drawFile(); drawShorts();
}

// ---------- More: AI apps ----------
async function showApps() {
  setTitle('Use it in ChatGPT or Claude');
  const home = await loadHome().catch(() => ({}));
  const addr = home.connector || `${location.origin}/mcp`;
  const list = h('div', {}, loading());
  const copy = h('button', { class: 'button small quiet', type: 'button' }, 'Copy address');
  copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(addr); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select and copy the address above'; } });
  async function draw() {
    try {
      const apps = await api('/api/connections');
      fill(list, apps.length ? h('ul', { class: 'rows' }, apps.map(a => {
        const off = h('button', { class: 'button small danger', type: 'button' }, 'Disconnect');
        off.addEventListener('click', busy(off, async () => { if (!confirm(`Disconnect ${a.app}? It will no longer reach your TubeDesk account.`)) return; try { await api(`/api/connections/${enc(a.id)}`, { method: 'DELETE' }); draw(); } catch (e) { list.prepend(problem(e)); } }));
        return h('li', {}, h('div', { class: 'head' }, h('div', {}, a.app, h('div', { class: 'meta' }, `Connected ${when(a.connectedAt)}${a.lastUsedAt ? `, last used ${when(a.lastUsedAt)}` : ''}`)), off));
      })) : h('p', { class: 'sub' }, 'No AI apps are connected yet.'));
    } catch (e) { fill(list, problem(e)); }
  }
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Use TubeDesk inside ChatGPT or Claude'),
    h('p', { class: 'sub' }, 'Your AI can then read your channel, research topics and make the changes you approve, just by you asking in your own words.'),
    h('ol', { class: 'steps' }, h('li', {}, 'In your AI app, open the settings for connectors (ChatGPT calls them apps or plugins) and choose to add a custom one.'), h('li', {}, 'Paste this address:'), ),
    h('code', { class: 'addr' }, addr), copy,
    h('ol', { class: 'steps', start: '3', style: 'margin-top:12px' }, h('li', {}, 'Approve the connection on the TubeDesk screen that opens.'), h('li', {}, 'Ask: "How is my channel doing?"')),
    h('h2', {}, 'Connected apps'), list,
  ));
  draw();
}

// ---------- More: recent changes ----------
async function showChanges() {
  setTitle('Recent changes');
  fill(view, loading());
  const { batches } = await api(`/api/bulk?channelId=${enc(state.channelId)}`);
  const applied = batches.filter(b => b.status !== 'preview');
  const out = h('div', {});
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Recent changes'),
    h('p', { class: 'sub' }, 'Every change TubeDesk made to your videos. Undo puts back what was there before.'), out,
    applied.length ? h('ul', { class: 'rows' }, applied.map(b => {
      const what = (b.ops || []).map(o => o.field).join(', ') || 'edit';
      const undo = h('button', { class: 'button small quiet', type: 'button' }, 'Undo');
      undo.addEventListener('click', busy(undo, async () => { try { await api(`/api/bulk/${enc(b.id)}/undo`, { method: 'POST', body: {} }); state.home = null; showChanges(); } catch (e) { fill(out, problem(e)); } }));
      return h('li', {}, h('div', { class: 'head' }, h('div', {}, `Changed ${what} on ${b.n} video${b.n === 1 ? '' : 's'}`, h('div', { class: 'meta' }, `${when(String(b.applied_at || b.created_at).replace(' ', 'T') + 'Z')} · ${b.status === 'applied' ? 'on YouTube now' : b.status}`)), b.status === 'applied' ? undo : null));
    })) : h('p', { class: 'sub' }, 'TubeDesk has not changed anything on your channel.'),
  ));
}

// ---------- More: plan and billing ----------
const PLAN_COPY = {
  creator: { price: '$9', per: 'a month, or $79 a year', points: ['Up to 5 channels', 'Apply fixes to YouTube, with undo', 'Reply to comments', 'Track search rankings'] },
  agency: { price: '$49', per: 'a month', points: ['Up to 25 channels', '10 team seats', 'Everything in Creator'] },
  managed: { price: '$199', per: 'a month for each channel', points: ['TubeDesk runs the channel routine', 'You approve what goes out'] },
};
async function showPlan() {
  setTitle('Plan and billing');
  fill(view, loading());
  const b = await api('/api/billing');
  const owner = state.me.role === 'owner';
  const msg = h('div', {});
  const checkout = (plan, interval) => async () => { try { const r = await api('/api/billing/checkout', { method: 'POST', body: { plan, interval } }); location.href = r.url; } catch (e) { fill(msg, problem(e)); } };
  const offers = b.available || [];
  const cards = ['creator', 'agency', 'managed'].filter(p => offers.some(o => o.plan === p)).map(p => {
    const c = PLAN_COPY[p];
    const month = h('button', { class: 'button small', type: 'button' }, p === 'creator' ? 'Choose monthly' : `Choose ${p[0].toUpperCase()}${p.slice(1)}`);
    month.addEventListener('click', busy(month, checkout(p, 'month')));
    const acts = [month];
    if (offers.some(o => o.plan === p && o.interval === 'year')) { const year = h('button', { class: 'button small quiet', type: 'button' }, 'Choose yearly'); year.addEventListener('click', busy(year, checkout(p, 'year'))); acts.push(year); }
    return h('div', { class: 'card' }, h('h3', {}, p[0].toUpperCase() + p.slice(1)), h('div', { class: 'price' }, c.price), h('p', {}, c.per), h('ul', {}, c.points.map(x => h('li', {}, x))), h('div', { class: 'acts', style: 'display:flex;gap:8px;flex-wrap:wrap' }, owner ? acts : null));
  });
  const manage = h('button', { class: 'button quiet', type: 'button' }, 'Change card, plan or cancel');
  manage.addEventListener('click', busy(manage, async () => { try { location.href = (await api('/api/billing/portal', { method: 'POST', body: {} })).url; } catch (e) { fill(msg, problem(e)); } }));
  const units = b.limits.dailyYouTubeUnits;
  let quota = null; try { quota = (await api('/api/quota')).today; } catch { /* shown without it */ }
  const used = quota ? Math.min(100, Math.round(100 * quota.units / Math.max(1, quota.limit))) : null;
  fill(view, h('section', { class: 'view' },
    h('h2', {}, `You are on the ${b.planName} plan`),
    b.status === 'past_due' && b.plan !== 'free' ? notice(`Your last payment did not go through. Your plan keeps working until ${when(b.graceUntil)}. Update your card to keep it.`, 'warn') : null,
    b.paidPlan !== 'free' && b.plan === 'free' ? notice('Your paid plan is paused because the payment did not go through. Nothing was deleted. Update your card to bring it back.', 'bad') : null,
    b.endsAtPeriodEnd ? notice(`Your plan ends on ${when(b.renewsAt)} and then returns to Free. Nothing will be deleted.`) : null,
    h('dl', { class: 'kv' },
      h('dt', {}, 'Channels'), h('dd', {}, `${b.usage.channels} of ${b.limits.channels}`),
      h('dt', {}, 'Competitors tracked'), h('dd', {}, `${b.usage.competitors} of ${b.limits.competitors}`),
      h('dt', {}, 'Team seats'), h('dd', {}, `${b.usage.seats} of ${b.limits.seats}`),
      h('dt', {}, 'Fresh YouTube data today'), h('dd', {}, used === null ? `${num(units)} units a day` : `${used}% used${quota.resetsInMinutes ? `, resets in about ${Math.ceil(quota.resetsInMinutes / 60)} h` : ''}`),
      b.renewsAt && !b.endsAtPeriodEnd && b.plan !== 'free' ? [h('dt', {}, 'Renews'), h('dd', {}, when(b.renewsAt))] : null,
    ),
    h('p', { class: 'sub', style: 'margin-top:12px' }, 'YouTube limits how much fresh data any tool may fetch each day. When today\'s share is used, everything already loaded keeps working and fresh data returns after midnight Pacific.'),
    msg,
    b.canManage && owner ? h('div', { style: 'margin-top:8px' }, manage) : null,
    b.plan === 'free' || !b.canManage ? h('div', {}, h('h2', {}, 'Paid plans'), cards.length ? h('div', { class: 'plans' }, cards) : notice('Paid plans are not open yet. Everything on the Free plan stays free.'), !owner && cards.length ? h('p', { class: 'sub' }, 'Only the account owner can change the plan.') : null) : null,
  ));
}

// ---------- More: team ----------
async function showTeam() {
  setTitle('Team');
  fill(view, loading());
  const t = await api('/api/team');
  const msg = h('div', {});
  const email = h('input', { type: 'email', placeholder: 'teammate@example.com', 'aria-label': 'Teammate email' });
  const invite = h('button', { class: 'button', type: 'submit' }, 'Invite');
  const owner = t.role === 'owner';
  const spaces = t.workspaces.length > 1 ? h('div', {}, h('h2', {}, 'Your accounts'), h('ul', { class: 'rows' }, t.workspaces.map(w => {
    const here = w.id === state.me.account.id;
    const sw = h('button', { class: 'button small quiet', type: 'button' }, 'Switch to this');
    sw.addEventListener('click', busy(sw, async () => { try { await api('/api/team/switch', { method: 'POST', body: { accountId: w.id } }); state.home = null; store.del('td_channel'); location.hash = '#/'; location.reload(); } catch (e) { fill(msg, problem(e)); } }));
    return h('li', {}, h('div', { class: 'head' }, h('div', {}, w.name || 'Account', h('div', { class: 'meta' }, w.role === 'owner' ? 'Your own account' : 'You are a team member')), here ? h('span', { class: 'pill good' }, 'You are here') : sw));
  }))) : null;
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Team'),
    t.seats <= 1 ? h('p', { class: 'sub' }, 'Team seats come with the Agency plan: up to 10 people working in one account.') : h('p', { class: 'sub' }, `${1 + t.members.length} of ${t.seats} seats in use. A teammate joins by signing in to TubeDesk with the email address you invite.`),
    t.seats <= 1 && owner ? h('a', { class: 'button quiet', href: '#/plan' }, 'See plans') : null,
    msg,
    t.seats > 1 && owner ? h('form', { class: 'search', onsubmit: busy(invite, async () => {
      try { await api('/api/team/invite', { method: 'POST', body: { email: email.value } }); showTeam(); } catch (e) { fill(msg, problem(e)); }
    }) }, email, invite) : null,
    t.seats > 1 ? h('ul', { class: 'rows' }, h('li', {}, h('div', { class: 'head' }, h('div', {}, t.owner.email || t.owner.name, h('div', { class: 'meta' }, 'Owner')))), t.members.map(m => {
      const rm = h('button', { class: 'button small danger', type: 'button' }, 'Remove');
      rm.addEventListener('click', busy(rm, async () => { if (!confirm(`Remove ${m.email} from this account?`)) return; try { await api(`/api/team/members/${enc(m.email)}`, { method: 'DELETE' }); showTeam(); } catch (e) { fill(msg, problem(e)); } }));
      return h('li', {}, h('div', { class: 'head' }, h('div', {}, m.email, h('div', { class: 'meta' }, m.joined ? `Joined ${when(m.joinedAt)}` : 'Invited, has not signed in yet')), owner ? rm : null));
    })) : null,
    spaces,
  ));
}

// ---------- More: account ----------
async function showAccount() {
  setTitle('Account');
  const owner = state.me.role === 'owner';
  const msg = h('div', {});
  const del = h('button', { class: 'button danger', type: 'button' }, 'Delete my account');
  del.addEventListener('click', busy(del, async () => {
    if (prompt('This deletes your TubeDesk account and everything stored for it, and removes TubeDesk\'s access to your Google account. It cannot be undone.\n\nType DELETE to confirm.') !== 'DELETE') return;
    try { await api('/api/account', { method: 'DELETE', body: { confirm: 'delete my account' } }); store.del('td_channel'); location.href = '/'; } catch (e) { fill(msg, problem(e)); }
  }));
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Account'),
    h('dl', { class: 'kv' }, h('dt', {}, 'Signed in as'), h('dd', {}, state.me.user.email || state.me.user.name || ''), h('dt', {}, 'Plan'), h('dd', {}, state.me.account.planName)),
    msg,
    h('h2', {}, 'Channels'),
    h('ul', { class: 'rows' }, state.me.channels.map(c => {
      const off = h('button', { class: 'button small danger', type: 'button' }, 'Disconnect');
      off.addEventListener('click', busy(off, async () => {
        if (!confirm(`Disconnect ${c.title}? TubeDesk deletes what it stored about this channel and gives up its access.`)) return;
        try { await api(`/api/channels/${enc(c.id)}/disconnect`, { method: 'POST', body: {} }); state.home = null; await loadMe(); showAccount(); } catch (e) { fill(msg, problem(e)); }
      }));
      return h('li', {}, h('div', { class: 'head' }, h('div', {}, c.title || c.id, h('div', { class: 'meta' }, `${num(c.subscribers)} subscribers${c.authorized ? '' : ' · sign-in needed again'}`)), owner ? off : null));
    })),
    h('p', { class: 'sub', style: 'margin-top:12px' }, state.me.channels.length < state.me.limits.channels ? 'Sign in with the Google account that manages another channel to add it here.' : `Your plan includes ${state.me.limits.channels} channel${state.me.limits.channels === 1 ? '' : 's'}.`),
    state.me.channels.length < state.me.limits.channels ? h('a', { class: 'button quiet', href: '/auth/google?add=1' }, 'Add another channel') : h('a', { class: 'button quiet', href: '#/plan' }, 'See plans'),
    owner ? h('div', {}, h('h2', {}, 'Delete everything'), h('p', { class: 'sub' }, 'Removes your account, your stored data and TubeDesk\'s access to your Google account. You can also remove access yourself in your ', h('a', { href: 'https://security.google.com/settings/security/permissions' }, 'Google security settings'), '.'), del) : null,
  ));
}

// ---------- routing ----------
const ROUTES = { '': showHome, next: showNext, growth: showGrowth, do: showDo, shorts: showShorts, apps: showApps, changes: showChanges, plan: showPlan, team: showTeam, account: showAccount };
const TABS = ['next', 'growth', 'do'];
let routing = 0;
async function route() {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  const fn = ROUTES[name] || showHome;
  const mine = ++routing;
  $('#sheet').hidden = true; $('#more').setAttribute('aria-expanded', 'false');
  $('#home').hidden = !(name === '' || TABS.includes(name)) || !state.me.channels.length && name !== '';
  for (const b of document.querySelectorAll('.ask')) b.setAttribute('aria-selected', String(b.dataset.go === `#/${name}`));
  if (name !== '' && !state.me.channels.length && !['plan', 'team', 'account', 'apps'].includes(name)) { location.hash = '#/'; return; }
  try {
    if (TABS.includes(name) && !$('#hello').textContent) { const hm = await loadHome(); $('#hello').textContent = hm.channel?.title || 'Your channel'; $('#standing').textContent = hm.stillLoading ? '' : standing(hm); }
    await fn();
  } catch (e) { if (mine === routing && e.status !== 401) fill(view, problem(e)); }
  if (mine === routing && name !== '') view.focus?.();
}

function banner() {
  const q = new URLSearchParams(location.search);
  const texts = {
    'welcome=new': ['You are in. TubeDesk is reading your channel now.', 'good'],
    'channels=limit': ['That channel was not connected because your plan\'s channels are all in use.', 'warn', '#/plan', 'See plans'],
    'channels=added': ['Channel connected.', 'good'],
    'channels=none': ['That Google account has no YouTube channel, so nothing was connected.', 'warn'],
    'billing=success': ['Thank you. Your plan is being switched on; this can take a few seconds.', 'good'],
    'billing=cancelled': ['Checkout was cancelled. Nothing was charged.', ''],
  };
  const box = $('#banner');
  for (const [k, [text, kind, href, label]] of Object.entries(texts)) {
    const [name, val] = k.split('=');
    if (q.get(name) === val) box.append(notice(text, kind, href ? h('a', { class: 'button small', href }, label) : null));
  }
  if (q.get('upgrade')) location.hash = '#/plan';
  if ([...q.keys()].length) history.replaceState(null, '', location.pathname + location.hash);
  if (q.get('billing') === 'success') setTimeout(async () => { await loadMe(); if (location.hash === '#/plan') route(); }, 4000);
}

async function boot() {
  $('#more').addEventListener('click', () => { const s = $('#sheet'); s.hidden = !s.hidden; $('#more').setAttribute('aria-expanded', String(!s.hidden)); });
  document.addEventListener('click', e => { if (!e.target.closest('.menu')) { $('#sheet').hidden = true; $('#more').setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#sheet').hidden = true; $('#more').setAttribute('aria-expanded', 'false'); } });
  $('#signout').addEventListener('click', async () => { try { await api('/auth/signout', { method: 'POST', body: {} }); } finally { location.href = '/'; } });
  for (const b of document.querySelectorAll('.ask')) b.addEventListener('click', () => { location.hash = b.dataset.go; });
  $('#channel').addEventListener('change', e => { state.channelId = e.target.value; store.set('td_channel', state.channelId); state.home = null; $('#hello').textContent = ''; route(); });
  view.tabIndex = -1;
  try { await loadMe(); } catch (e) { if (e.status !== 401) fill(view, problem(e)); return; }
  banner();
  window.addEventListener('hashchange', route);
  route();
}
boot();
