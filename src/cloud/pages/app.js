// The TubeDesk web app. No framework and no build step: one module that draws each screen from the hosted API.
// Everything shown comes from the signed-in account; every piece of text is set as text, never as HTML.
import { answerReport, answerShorts, answerDo, answerChanges, answerNext, answerKeyword } from './answers.js';
import { $, h, fill, num, when, ApiError, api, store, state, view, enc, notice, problem, busy, loading, setTitle, loadMe, loadHome } from './ui.js';
import { foundingHomeCard, lockInCard, startsNotice } from './founding.js';
import { sentenceCase } from './answers.js';

// ---------- where account emails go ----------
/** A one-line form for the inbox account emails go to. done() runs after a save. */
function addressForm(done, { label = 'Save', value = '' } = {}) {
  const msg = h('div', {});
  const input = h('input', { type: 'email', name: 'email', value, placeholder: 'you@example.com', 'aria-label': 'Email address', autocomplete: 'email', maxlength: '200', required: '' });
  const save = h('button', { class: 'button small', type: 'submit' }, label);
  const form = h('form', { class: 'inline' }, input, save);
  form.addEventListener('submit', busy(save, async () => {
    try { await api('/api/account/contact-email', { method: 'PUT', body: { email: input.value } }); await loadMe(); done(); } catch (e) { fill(msg, problem(e)); }
  }));
  return h('div', {}, form, msg);
}
/** Shown on Home to an owner whose sign-in address cannot get mail (a YouTube Brand Account). */
function addressAsk() {
  if (state.me.role !== 'owner' || !state.me.emails?.needsAddress) return null;
  const box = h('div', {});
  fill(box, notice('Your channel signs in with a YouTube Brand Account, which has no inbox. Where should TubeDesk send your weekly summary and notices about your plan?', 'warn',
    addressForm(() => fill(box, notice(`Saved. Emails go to ${state.me.emails.to}.`, 'good')))));
  return box;
}

// ---------- the home screen ----------
function standing(home) {
  const s = home.report?.score;
  if (!s || typeof s.score !== 'number') return home.stillLoading ? 'TubeDesk is reading your channel for the first time.' : home.noVideos ? 'This channel has no public videos yet.' : '';
  const word = s.score >= 75 ? 'in good shape' : s.score >= 50 ? 'doing okay, with room to grow' : 'held back by a few fixable things';
  const weakest = { packaging: 'titles, descriptions and tags', consistency: 'how often you upload', hitRate: 'how many videos take off', engagement: 'likes and comments' }[s.weakest];
  return `Your channel scores ${s.score} out of 100: ${word}.${weakest ? ` The weakest part is ${weakest}.` : ''}`;
}
const signalsOf = home => { const x = home.ideaMaterial?.signals; return Array.isArray(x) ? x : Array.isArray(x?.signals) ? x.signals : []; };
/** A publish time in the creator's own time zone, with the zone named. */
const slotWhen = sl => { try { return new Date(sl.at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }); } catch { return sl.local || ''; } };
function todayCards(home) {
  const cards = [];
  const fix = home.fixes?.[0];
  if (fix) cards.push(h('div', { class: 'card' }, h('span', { class: 'kind' }, 'Fix'), h('h3', {}, fix.problem), h('p', {}, `${fix.videosAffected} of ${fix.of} videos.`), h('a', { class: 'button small go', href: '#/growth' }, 'Fix it')));
  const signals = signalsOf(home);
  const q = signals.find(s => /question|ask/i.test(s.type || '')) || signals.find(s => /breakout/i.test(s.type || '')) || signals[0];
  if (q) cards.push(h('div', { class: 'card' }, h('span', { class: 'kind' }, /question|ask/i.test(q.type) ? 'Your viewers are asking' : 'Worth a look'), h('h3', {}, String(q.text).slice(0, 140)), h('a', { class: 'button small quiet go', href: '#/next' }, 'See idea material')));
  const slot = home.ideaMaterial?.bestTimesToPublish?.[0];
  if (slot?.at) cards.push(h('div', { class: 'card' }, h('span', { class: 'kind' }, 'Your next good time to publish'), h('h3', {}, slotWhen(slot)), h('p', {}, 'Based on when your own uploads did best.'), h('a', { class: 'button small quiet go', href: '#/next' }, 'More times')));
  return cards.slice(0, 3);
}
/** The first minute after sign-in: what TubeDesk is doing, what will appear, and one thing to do meanwhile. */
function firstRun(home) {
  state.firstReadSince = state.firstReadSince || Date.now();
  const slow = Date.now() - state.firstReadSince > 3 * 60000;
  const count = home.channel?.videos ? `${num(home.channel.videos)} ${home.channel.videos === 1 ? 'video' : 'videos'}` : 'videos';
  return h('section', { class: 'view start' },
    h('p', { class: 'headline answer' }, 'Your first read is on its way. It takes about a minute, and this page fills in by itself.'),
    slow ? notice('This is taking longer than usual, usually because YouTube is slow to answer. TubeDesk keeps trying by itself, so you can leave this page and come back.', 'warn') : null,
    h('h2', {}, 'What TubeDesk is doing now'),
    h('ol', { class: 'steps start-steps' },
      h('li', {}, h('strong', {}, `Reading your ${count}. `), 'Titles, descriptions, tags and views, straight from YouTube.'),
      h('li', {}, h('strong', {}, 'Checking each one. '), 'Against a checklist of what helps videos get found and clicked.'),
      h('li', {}, h('strong', {}, 'Writing your read. '), 'How the channel is doing in plain sentences, and the one thing to fix first.')),
    h('p', { class: 'sub' }, 'Nothing on your channel changes. TubeDesk only reads until you ask it to change something, and every change is shown to you first.'),
    h('h2', {}, 'While you wait'),
    h('p', { class: 'sub' }, 'Type the topic of your next video and see what people search for around it.'),
    h('div', { class: 'acts' }, h('a', { class: 'button', href: '#/next' }, 'Research your next video')));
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
    fill(view, firstRun(home));
    setTimeout(() => { if (location.hash.replace(/^#\/?/, '') === '') { state.home = null; route(); } }, 5000);
    return;
  }
  state.firstReadSince = null;
  if (home.noVideos) {
    $('#standing').textContent = 'This channel has no public videos yet.';
    fill(view, h('section', { class: 'view start' },
      h('p', { class: 'headline answer' }, 'There is nothing to grade until your first video is public. Until then, TubeDesk helps you plan it.'),
      h('ol', { class: 'steps start-steps' },
        h('li', {}, h('strong', {}, 'Research the topic. '), 'See what people search for around it and the questions they ask.'),
        h('li', {}, h('strong', {}, 'Look at channels like yours. '), 'Their public numbers and what their recent uploads earned, as an estimate.'),
        h('li', {}, h('strong', {}, 'Publish, then come back. '), 'Your first report appears here by itself the day after your first public video.')),
      h('div', { class: 'acts' }, h('a', { class: 'button', href: '#/next' }, 'Research your first video'), h('a', { class: 'button quiet', href: '#/lookup' }, 'Look up a channel'))));
    return;
  }
  $('#standing').textContent = standing(home);
  // the last refresh from YouTube did not work: say which day the numbers are from
  const dated = home.stale ? notice(`${home.reason === 'allowance' ? 'Today\'s YouTube data allowance is used up' : 'YouTube could not be reached'}, so these numbers are from ${home.asOf ? when(home.asOf) : 'the last update'}. TubeDesk will try again by itself.`, 'warn') : null;
  const board = h('div', { class: 'dash' });
  const slot = todayCards(home).find(c => /publish/i.test(c.querySelector('.kind')?.textContent || ''));
  fill(view, h('section', { class: 'view' }, addressAsk(), foundingHomeCard(), dated, board, slot ? h('div', { class: 'today' }, slot) : null));
  const { drawDashboard } = await import('./dash.js');
  drawDashboard(home, board);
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
      const line = answerKeyword({ q, band, autocomplete: explore.autocomplete || [], questions: explore.questions || [] });
      const chips = list => h('ul', { class: 'chips' }, list.slice(0, 14).map(k => h('li', {}, h('button', { type: 'button', onclick: () => search(k) }, k))));
      fill(results, 
        h('p', {}, band ? h('span', { class: `pill ${band === 'high' ? 'good' : band === 'medium' ? 'mid' : ''}` }, `Interest: ${band}`) : null, band ? ' ' : null, line),
        h('p', { class: 'sub' }, 'This is an estimate from YouTube\'s own search suggestions. YouTube does not publish search numbers.'),
        explore.autocomplete?.length ? h('div', {}, h('h3', {}, 'People also search for'), chips(explore.autocomplete)) : null,
        explore.questions?.length ? h('div', {}, h('h3', { style: 'margin-top:20px' }, 'Questions people ask'), chips([...explore.questions].sort((a, b) => (a.source === 'autocomplete' ? 0 : 1) - (b.source === 'autocomplete' ? 0 : 1)).map(x => x.keyword))) : null,
      );
    } catch (e) { fill(results, problem(e)); }
  }
  const signals = signalsOf(home);
  const slots = Array.isArray(home.ideaMaterial?.bestTimesToPublish) ? home.ideaMaterial.bestTimesToPublish : [];
  // Winners first: the videos that beat this channel's usual result are the strongest evidence of what to make.
  const isWin = s => /winner/i.test(s.type || '');
  const wins = signals.filter(isWin).slice(0, 3), rest = signals.filter(s => !isWin(s));
  const topicOf = text => (String(text).match(/^[“"](.+?)[”"]/)?.[1] || String(text)).replace(/#\w+/g, '').replace(/\s+/g, ' ').trim();
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'What should I make next?'),
    h('p', { class: 'headline answer' }, answerNext(signals)),
    wins.length
      ? [h('p', { class: 'sub' }, 'Start from what already worked. These videos beat your usual result, so your viewers have told you what they want more of.'),
        h('ul', { class: 'rows picks' }, wins.map(s => { const t = topicOf(s.text); const b = h('button', { class: 'button small', type: 'button' }, 'Research this subject'); b.addEventListener('click', () => { search(t); input.scrollIntoView?.({ block: 'center' }); }); return h('li', {}, h('div', {}, String(s.text)), h('div', { class: 'acts' }, b)); }))]
      : h('p', { class: 'sub' }, 'None of your videos stands clear of the rest yet, so start from a subject you want to cover and see what people search for around it.'),
    h('h2', {}, wins.length ? 'Or research any subject' : 'Research a subject'),
    h('p', { class: 'sub' }, 'Type what your next video might be about. Research is free and unlimited.'),
    h('form', { class: 'search', onsubmit: ev => { ev.preventDefault(); search(input.value); } }, input, go),
    results,
    state.researchOn ? h('p', { class: 'sub' }, h('a', { href: '#/research' }, 'See videos that beat their channel\'s usual views, and the titles they used')) : null,
    rest.length ? h('h2', {}, 'More material from your channel') : null,
    rest.length
      ? h('ul', { class: 'rows' }, rest.slice(0, 12).map(s => h('li', {}, h('div', { class: 'meta' }, sentenceCase(s.type) || 'Signal'), String(s.text))))
      : wins.length ? null : h('p', { class: 'sub' }, 'Track a few competitors and this fills with their breakout videos and what viewers ask for.'),
    h('p', {}, h('a', { href: '#/changes-seen' }, 'See what your competitors changed on their videos')),
    slots.length ? h('div', {}, h('h2', {}, 'Good times to publish'), h('ul', { class: 'rows' }, slots.map(s => h('li', {}, slotWhen(s))))) : null,
  ));
}

// ---------- Why isn't my channel growing? ----------
const EDITS = {
  'title too long': { field: 'title', label: 'New title', hint: 'Keep it to 70 characters or fewer so phones show all of it.', max: 100 },
  'title too short': { field: 'title', label: 'New title', hint: 'Say what the video is about in 20 characters or more.', max: 100 },
  'file name as title': { field: 'title', label: 'New title', hint: 'This is a file name, not a title. Say what the video is about.', max: 100 },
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
            const done = await api(`/api/bulk/${enc(p.batchId)}/apply`, { method: 'POST', body: {} });
            if (!done.applied) { out.querySelector('.notice.warn, .notice.bad')?.remove(); out.append(notice(done.summary || 'Nothing was changed on YouTube. Try again in a few minutes.', 'bad')); return; }
            const undo = h('button', { class: 'button small quiet', type: 'button' }, 'Undo');
            undo.addEventListener('click', busy(undo, async () => {
              try { const r = await api(`/api/bulk/${enc(p.batchId)}/undo`, { method: 'POST', body: {} }); fill(out, r.applied ? notice('Put back the way it was.', 'good') : notice(r.summary || 'YouTube did not answer, so the change is still there. Try Undo again in a few minutes.', 'bad', undo)); onChanged?.(); }
              catch (e) { fill(out, problem(e)); }
            }));
            fill(out, notice('Changed on YouTube.', 'good', undo));
            onChanged?.();
          } catch (e) { out.querySelector('.notice.warn, .notice.bad')?.remove(); out.append(problem(e)); }
        }));
        fill(out, 
          h('div', { class: 'diff' }, h('span', { class: 'lab' }, 'On YouTube now'), h('del', {}, show(item.before?.[spec.field]).slice(0, 600) || '(empty)'), h('span', { class: 'lab' }, `After the change${show(item.after?.[spec.field]).length > 600 ? ' (shortened here)' : ''}`), h('ins', {}, show(item.after?.[spec.field]).slice(0, 600))),
          item.problems?.length ? notice(item.problems.join(' '), 'warn') : null,
          h('div', { class: 'acts' }, applyBtn, h('span', { class: 'count' }, 'Nothing changes until you press this. You can undo it afterwards.')),
        );
      } catch (e) { fill(out, problem(e)); }
    }));
    const suggestBtn = spec.field === 'tags' ? h('button', { class: 'button small quiet', type: 'button' }, 'Suggest tags') : null;
    suggestBtn?.addEventListener('click', busy(suggestBtn, async () => {
      try {
        const v = await api(`/api/videos/${enc(video.id)}`);
        const r = await api('/api/packaging/tags', { method: 'POST', body: { title: v.title, description: v.description || '' } });
        const have = field.value.split(',').map(x => x.trim()).filter(Boolean);
        const merged = [...new Set([...have, ...(r.tags || [])])].slice(0, 15);
        if (merged.length === have.length) return fill(out, notice('No new tags to suggest for this title.'));
        field.value = merged.join(', '); tick();
        fill(out, notice('Suggested from this video\'s title and what people search for. Remove any that do not fit, then preview.'));
      } catch (e) { fill(out, problem(e)); }
    }));
    // chapters can be suggested from the transcript of the uploaded video file (no AI); the lines land in the box to edit
    const suggest = key === 'no chapters' ? h('button', { class: 'button small quiet', type: 'button' }, 'Suggest chapters') : null;
    suggest?.addEventListener('click', busy(suggest, async () => {
      try { const c = await api(`/api/videos/${enc(video.id)}/chapters/suggest`, { method: 'POST', body: {} }); field.value = `${field.value.replace(/\s+$/, '')}${field.value.trim() ? '\n\n' : ''}${c.text}\n`; tick(); fill(out, notice(`${c.chapters.length} chapters added at the end of the description. ${c.note}`)); }
      catch (e) { fill(out, e.status === 404 ? notice(e.message, 'warn', h('a', { class: 'button small quiet', href: `#/shorts?video=${enc(video.id)}` }, 'Upload the video file')) : problem(e)); }
    }));
    fill(box, h('label', {}, h('div', { class: 'count' }, spec.hint), field), count, h('div', { class: 'acts' }, previewBtn, suggestBtn, suggest), out);
  })();
  return box;
}
const plainGrade = g => (/vs subscribers/i.test(g.name) ? 'How a typical video\'s views compare with your subscriber count' : /engagement/i.test(g.name) ? 'Likes and comments compared with views on recent videos' : g.detail || '');
async function showGrowth() {
  setTitle('Why isn\'t my channel growing?');
  fill(view, loading('Checking your channel…'));
  const home = await loadHome();
  const card = home.report?.card, score = home.report?.score;
  // nothing to grade yet: say why and when, never "no problems found"
  if (home.stillLoading || home.noVideos || typeof score?.score !== 'number') {
    fill(view, h('section', { class: 'view' }, h('h2', {}, 'Your channel report'),
      notice(home.noVideos ? 'There is nothing to grade until your first video is public. The report appears here by itself the day after.' : 'TubeDesk is still reading your channel. The report appears here in about a minute, and this page does not need to stay open.', '',
        h('a', { class: 'button small', href: '#/next' }, 'Research your next video'))));
    return;
  }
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
      const vids = (health.issues || []).filter(i => i.problems.includes(fix.key)).slice(0, 60);
      const more = h('button', { class: 'button small quiet', type: 'button', style: 'margin-top:12px' }, `Show ${vids.length - 8} more`);
      more.addEventListener('click', () => { for (const li of body.querySelectorAll('li[hidden]')) li.hidden = false; more.remove(); });
      fill(body, 
        h('p', { class: 'sub', style: 'margin-top:10px' }, `${fix.fix} Your most-viewed videos are first.`),
        h('ul', { class: 'rows' }, vids.map((v, n) => {
          const slot = h('div', {});
          const edit = h('button', { class: 'link', type: 'button' }, 'Edit');
          edit.addEventListener('click', () => { if (slot.childNodes.length) fill(slot); else fill(slot, fixEditor(v, fix.key, () => { state.home = null; })); });
          return h('li', { hidden: n >= 8 }, h('div', { class: 'head' }, h('div', {}, v.title, h('div', { class: 'meta' }, `${num(v.view_count)} views`)), edit), slot);
        })),
        vids.length > 8 ? more : null,
      );
    }));
    fixList.append(h('li', {}, h('div', { class: 'head' }, h('div', {}, h('h3', {}, fix.problem), h('div', { class: 'meta' }, `${fix.videosAffected} of ${fix.of} videos`)), open), body));
  }
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Your channel report'),
    h('p', { class: 'headline answer' }, answerReport(home)),
    grades.length ? h('ul', { class: 'rows' }, grades.map(g => h('li', {}, h('div', { class: 'head' }, h('div', {}, String(g.name).replace(/\s*\(.*\)$/, ''), h('div', { class: 'meta' }, plainGrade(g))), h('span', { class: `pill ${gradeClass(String(g.grade))}` }, `Grade ${g.grade}`))))) : null,
    h('h2', {}, 'What to fix first'),
    (home.fixes || []).length ? h('p', { class: 'sub' }, 'These hold back the most videos. Each change is shown to you before it reaches YouTube, and can be undone.') : null,
    (home.fixes || []).length ? fixList : notice('No common problems found in your titles, descriptions or tags.', 'good'),
    h('p', { class: 'sub', style: 'margin-top:18px' }, h('a', { href: '#/charts' }, 'See your growth as charts')),
    score?.sample ? h('p', { class: 'sub', style: 'margin-top:18px' }, `Based on ${score.sample.videos} of your videos. Scores are TubeDesk's own checklist, not a prediction from YouTube.`) : null,
  ));
}

// ---------- Do it for me ----------
async function showDo() {
  setTitle('Do it for me');
  const replies = h('div', {}, loading('Looking for unanswered questions…'));
  const lead = h('p', { class: 'headline answer' }, 'Looking for what is waiting for you…');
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
    h('h2', {}, 'Do it for me'),
    lead,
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
    h('h2', {}, 'Cut Shorts and make thumbnails'),
    h('p', { class: 'sub' }, 'Upload the original file of a long video. TubeDesk cuts captioned vertical Shorts from it and makes thumbnails from its frames.'),
    h('a', { class: 'button quiet', href: '#/shorts' }, 'Open Shorts and thumbnails'),
    h('p', { class: 'sub', style: 'margin-top:26px' }, 'Posting to Instagram and TikTok is not part of the hosted version. It works in the free version you run on your own Mac.'),
  ));
  drawRanks();
  try {
    const c = await api(`/api/comments?channel=${enc(state.channelId)}&owner=${enc(state.channelId)}&pages=2`);
    const waiting = (c.threads || []).filter(t => t.isQuestion && !t.ownerReplied && !t.isOwner), open = waiting.slice(0, 6);
    lead.textContent = answerDo({ open: waiting.length, shown: open.length });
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
  } catch (e) { fill(replies, problem(e)); lead.textContent = 'TubeDesk could not read your comments just now. The rest of this page still works.'; }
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
    x.onload = () => { let d = null; try { d = JSON.parse(x.responseText); } catch { /* */ } x.status >= 200 && x.status < 300 ? resolve(d) : reject(new ApiError(d?.error || 'The upload did not finish. Try again.', x.status, { upgrade: d?.upgrade, adds: d?.adds })); };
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
  let uploads = ups.uploads || [], timer = null, clipList = null, cutting = false;
  const lead = h('p', { class: 'headline answer' }, 'Checking your Shorts…');
  // the answer on top: what the creator has, and the next step, from what has loaded so far
  const plans = h('p', { hidden: true }, h('a', { class: 'button small', href: '#/plan' }, 'See plans'));
  const say = () => { if (!clipList) return; lead.textContent = answerShorts({ clips: clipList, videos, video: video(), upload: uploads.find(u => u.videoId === pick.value) || null, paid, cutting }); plans.hidden = !lead.textContent.includes('Creator plan'); };
  const video = () => videos.find(v => v.id === pick.value);
  const stillHere = () => location.hash.startsWith('#/shorts') && view.contains(fileBox);

  async function drawShorts() {
    try {
      const clips = await api(`/api/shorts/${enc(state.channelId)}`);
      clipList = clips; say();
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
    if (cutting !== !!job.running) { cutting = !!job.running; say(); }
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
            try {
              await api('/api/packaging/thumbnail/set', { method: 'POST', body: { channelId: state.channelId, videoId: v.id, setId: set.id, n } });
              const undo = h('button', { class: 'button small quiet', type: 'button' }, 'Undo');
              undo.addEventListener('click', busy(undo, async () => {
                try { await api('/api/packaging/thumbnail/restore', { method: 'POST', body: { channelId: state.channelId, videoId: v.id } }); fill(msg, notice('The earlier thumbnail is back on YouTube.', 'good')); }
                catch (e) { fill(msg, problem(e)); }
              }));
              fill(msg, notice('This is now the thumbnail on YouTube. It can take a few minutes to show everywhere.', 'good', undo));
            }
            catch (e) { fill(msg, problem(e)); }
          }));
          return h('div', { class: 'thumb' }, h('img', { src, alt: `Thumbnail option ${n + 1}: ${c.headline}`, loading: 'lazy' }), h('div', { class: 'acts' }, h('a', { class: 'button small', href: src, download: `thumbnail-${n + 1}.jpg` }, 'Download'), use), msg);
        })));
      } catch (e) { fill(out, problem(e)); }
    }) }, words, make), out);
  }
  function drawFile() {
    clearTimeout(timer); say();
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
    h('h2', {}, 'Shorts and thumbnails'),
    lead,
    plans,
    h('h2', {}, 'Cut Shorts from a long video'),
    h('p', { class: 'sub' }, 'Pick one of your videos and upload its original file. TubeDesk finds the strongest moments and cuts them into upright Shorts with captions.'),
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
    h('p', { class: 'sub' }, 'In ChatGPT or Claude, TubeDesk checks titles and descriptions you paste into the chat and says what to change.'),
    h('div', { class: 'notice' }, 'The connector cannot see or change anything on YouTube. Google does not allow apps that use its sign-in to pass YouTube data to AI apps, so your channel\'s numbers, fixes, tests and comments stay here in TubeDesk.'),
    h('div', { class: 'card' }, h('span', { class: 'kind' }, 'Want to chat about your channel?'), h('h3', {}, 'Ask TubeDesk answers from your own numbers, right here.'), h('a', { class: 'button small go', href: '#/ask' }, 'Ask TubeDesk')),
    h('ol', { class: 'steps' }, h('li', {}, 'In your AI app, open the settings for connectors (ChatGPT calls them apps or plugins) and choose to add a custom one.'), h('li', {}, 'Paste this address:'), ),
    h('code', { class: 'addr' }, addr), copy,
    h('ol', { class: 'steps', start: '3', style: 'margin-top:12px' }, h('li', {}, 'Approve the connection on the TubeDesk screen that opens.'), h('li', {}, 'Paste a title and ask: "Check this title with TubeDesk."')),
    h('h2', {}, 'Connected apps'), list,
  ));
  draw();
}

// ---------- More: recent changes ----------
const stamp = iso => { try { return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: state.me?.timeZone || undefined }); } catch { return ''; } };
function whoDid(actor) {
  const owner = state.me.role === 'owner';
  if (actor === 'you') return owner ? 'You' : 'The account owner';
  if (actor === 'autopilot') return 'Autopilot';
  if (actor.startsWith('teammate:')) { const e = actor.slice(9); return e && e === state.me.user.email ? 'You' : e || 'A teammate'; }
  if (actor.startsWith('ai:')) return `${actor.slice(3) || 'Your AI app'} (your AI app)`;
  return actor;
}
async function showChanges() {
  setTitle('Recent changes');
  fill(view, loading());
  const { changes } = await api(`/api/changes?channelId=${enc(state.channelId)}&limit=200`);
  const out = h('div', {});
  const worked = h('div', {});
  const lead = h('p', { class: 'headline answer' }, answerChanges({ changes }));
  if (state.channelId) api(`/api/analytics/${enc(state.channelId)}/fix-results`).then(({ results }) => {
    if (!results.length || !view.contains(worked)) return;
    lead.textContent = answerChanges({ changes, results });
    const tone = { worked: 'good', worse: 'bad' };
    fill(worked, h('h3', {}, 'Did it work?'),
      h('p', { class: 'sub' }, 'For each day you made fixes: the changed videos in the days after, against the same days before and against the rest of your channel.'),
      h('ul', { class: 'rows results' }, results.map(r => h('li', {},
        h('div', { class: 'meta' }, `${when(r.day)} · ${r.what}`),
        h('div', { class: tone[r.state] || '' }, r.text)))));
  }).catch(() => { /* the list below still shows */ });
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Recent changes'),
    lead,
    h('p', { class: 'sub' }, 'Every change TubeDesk made on YouTube for you, newest first: who made it, what changed and when. Undo puts back what was there before.'), out, worked,
    changes.length ? h('ul', { class: 'rows changes' }, changes.map(c => {
      const undo = h('button', { class: 'button small quiet', type: 'button' }, 'Undo');
      undo.addEventListener('click', busy(undo, async () => {
        try { await api(c.undo.path, { method: c.undo.method, body: {} }); state.home = null; showChanges(); } catch (e) { fill(out, problem(e)); out.scrollIntoView?.({ block: 'nearest' }); }
      }));
      return h('li', {}, h('div', { class: 'head' },
        h('div', {}, c.summary,
          h('div', { class: 'meta' }, `${stamp(c.at)} · ${whoDid(c.actor)}`, c.videoId ? [' · ', h('a', { href: `https://www.youtube.com/watch?v=${enc(c.videoId)}`, target: '_blank', rel: 'noopener' }, c.videoTitle || `Video ${c.videoId}`)] : null),
          c.undoneAt ? h('div', { class: 'meta' }, `Put back on ${stamp(c.undoneAt)}`) : c.undo.available || /_undo$/.test(c.kind) ? null : h('div', { class: 'meta' }, `Cannot be undone here. ${c.undo.reason}`)),
        c.undoneAt ? h('span', { class: 'pill' }, 'Put back') : c.undo.available ? undo : null));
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
  const usage = h('dl', { class: 'kv' },
    h('dt', {}, 'Channels'), h('dd', {}, `${b.usage.channels} of ${b.limits.channels}`),
    h('dt', {}, 'Competitors tracked'), h('dd', {}, `${b.usage.competitors} of ${b.limits.competitors}`),
    b.limits.seats > 1 ? [h('dt', {}, 'Team seats'), h('dd', {}, `${b.usage.seats} of ${b.limits.seats}`)] : null,
    b.launchFree && b.includes ? [h('dt', {}, 'Videos cut into Shorts this month'), h('dd', {}, `${num(state.me.usage?.shorts)} of ${b.includes.shortsPerMonth}`)] : null,
    h('dt', {}, 'Fresh YouTube data today'), h('dd', {}, used === null ? `${num(units)} units a day` : `${used}% used${quota.resetsInMinutes ? `, resets in about ${Math.ceil(quota.resetsInMinutes / 60)} h` : ''}`),
  );
  const quotaNote = h('p', { class: 'sub', style: 'margin-top:12px' }, 'YouTube limits how much fresh data any tool may fetch each day. When today\'s share is used, everything already loaded keeps working and fresh data returns after midnight Pacific.');
  // Free launch: nothing is for sale. Say what is included and what happens when paid plans open; no prices, no checkout.
  if (b.launchFree && b.paidPlan === 'free') {
    const inc = b.includes || {};
    fill(view, h('section', { class: 'view' },
      h('h2', {}, 'Free while we launch'),
      h('p', { class: 'sub' }, 'Everything below is yours at no cost while TubeDesk launches. No card is needed.'),
      h('div', { class: 'card included' }, h('h3', {}, 'What is included'), h('ul', {},
        [`Up to ${b.limits.channels} channels`, `Track up to ${b.limits.competitors} competitors`, 'Apply fixes to your videos on YouTube, with undo', 'Reply to comments', 'Track search rankings',
          inc.shortsPerMonth ? `Cut Shorts from ${inc.shortsPerMonth} videos a month${inc.uploadGb ? `, from files up to ${inc.uploadGb} GB` : ''}` : null, 'Make thumbnails from your own video', 'Title and description checks inside ChatGPT or Claude'].filter(Boolean).map(x => h('li', {}, x)))),
      notice(b.launchNote || 'When paid plans open, everyone who joined free gets 30 days\' notice and a founding-member discount.'),
      lockInCard(b),
      b.paidFrom ? h('div', { class: 'plans' }, ['creator', 'agency', 'managed'].map(p => {
        const c = PLAN_COPY[p], f = p === 'creator' && b.founding;
        // Agency and Managed are on sale now, charged today: they add channels and seats, or our own work on the channel
        let act = null;
        if (owner && offers.some(o => o.plan === p)) {
          const buy = h('button', { class: 'button small', type: 'button' }, `Start ${p[0].toUpperCase()}${p.slice(1)} today`);
          buy.addEventListener('click', busy(buy, checkout(p, 'month')));
          act = h('div', { class: 'acts' }, buy, h('p', { class: 'sub' }, 'Charged today, then every month. Cancel any time.'));
        } else if (owner && p === 'creator' && b.startNow) {
          const go = h('button', { class: 'button small quiet', type: 'button' }, `Start today at ${b.startNow.creatorMonth} a month`);
          go.addEventListener('click', busy(go, async () => { try { location.href = (await api('/api/billing/checkout', { method: 'POST', body: { plan: 'creator', interval: 'month', startNow: true } })).url; } catch (e) { fill(msg, problem(e)); } }));
          act = h('div', { class: 'acts' }, go, h('p', { class: 'sub' }, 'Optional: you can also stay free until the date above.'));
        }
        return h('div', { class: 'card' }, h('h3', {}, p[0].toUpperCase() + p.slice(1)),
          h('div', { class: 'price' }, f ? b.founding.creatorMonth : c.price),
          h('p', {}, f ? `a month, or ${b.founding.creatorYear} a year: your founding price, kept for as long as you stay subscribed (others pay ${c.price})` : c.per),
          h('ul', {}, c.points.map(x => h('li', {}, x))), act);
      })) : null,
      msg,
      h('h2', {}, 'What you have used'), usage, quotaNote,
    ));
    return;
  }
  fill(view, h('section', { class: 'view' },
    h('h2', {}, `You are on the ${b.planName} plan`),
    b.status === 'past_due' && b.plan !== 'free' ? notice(`Your last payment did not go through. Your plan keeps working until ${when(b.graceUntil)}. Update your card to keep it.`, 'warn') : null,
    b.paidPlan !== 'free' && b.plan === 'free' ? notice('Your paid plan is paused because the payment did not go through. Nothing was deleted. Update your card to bring it back.', 'bad') : null,
    b.endsAtPeriodEnd ? notice(`Your plan ends on ${when(b.renewsAt)} and then returns to Free. Nothing will be deleted.`) : null,
    b.endsAtPeriodEnd ? null : startsNotice(b, showPlan),
    usage,
    b.renewsAt && !b.endsAtPeriodEnd && !b.starts && b.plan !== 'free' ? h('dl', { class: 'kv' }, h('dt', {}, 'Renews'), h('dd', {}, when(b.renewsAt))) : null,
    quotaNote,
    b.launchFree && !b.starts && !offers.length ? notice('New paid plans are not on sale while TubeDesk launches. Your plan stays as it is.') : null,
    msg,
    b.canManage && owner ? h('div', { style: 'margin-top:8px' }, manage) : null,
    (!b.launchFree || offers.length) && (b.plan === 'free' || !b.canManage) ? h('div', {}, h('h2', {}, 'Paid plans'), cards.length ? h('div', { class: 'plans' }, cards) : notice('Paid plans are not open yet. Everything on the Free plan stays free.'), !owner && cards.length ? h('p', { class: 'sub' }, 'Only the account owner can change the plan.') : null) : null,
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
    t.seats <= 1 ? h('p', { class: 'sub' }, 'Team seats come with the Agency plan: up to 10 people working in one account. Agency is on sale now under Plan and billing.') : h('p', { class: 'sub' }, `${1 + t.members.length} of ${t.seats} seats in use. A teammate joins by signing in to TubeDesk with the email address you invite.`),
    t.seats <= 1 && owner && !state.me.launchFree ? h('a', { class: 'button quiet', href: '#/plan' }, 'See plans') : null,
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
  const get = h('button', { class: 'button quiet', type: 'button' }, 'Download my data');
  get.addEventListener('click', busy(get, async () => {
    try {
      const res = await fetch('/api/account/export', { headers: { 'x-requested-with': 'tubedesk' } });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw Object.assign(new Error(res.status === 429 ? 'You have downloaded your data a few times in the last hour. Try again later.' : j.error || 'The download could not be made. Try again in a moment.'), { status: res.status }); }
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'tubedesk-data.tar.gz';
      const url = URL.createObjectURL(await res.blob());
      const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
      fill(msg, notice(`Your data was saved to your downloads as ${name}.`, 'good'));
    } catch (e) { fill(msg, problem(e)); }
  }));
  const mail = h('button', { class: 'button small quiet', type: 'button' }, state.me.emails?.product === false ? 'Turn on' : 'Turn off');
  mail.addEventListener('click', busy(mail, async () => {
    try { await api('/api/account/emails', { method: 'PUT', body: { product: state.me.emails?.product === false } }); await loadMe(); showAccount(); } catch (e) { fill(msg, problem(e)); }
  }));
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Account'),
    h('dl', { class: 'kv' }, h('dt', {}, 'Signed in as'), h('dd', {}, state.me.user.email || state.me.user.name || ''), h('dt', {}, 'Plan'), h('dd', {}, state.me.launchFree && state.me.account.planName === 'Creator' ? 'Free while we launch' : state.me.account.planName)),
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
    h('h2', { class: 'gap' }, 'Emails'),
    h('ul', { class: 'rows' },
      h('li', {}, h('div', { class: 'head' }, h('div', {}, 'Tips and your weekly summary', h('div', { class: 'meta' }, state.me.emails?.product === false ? 'Off. You only get emails about your account itself.' : state.me.emails?.to ? `On. Sent to ${state.me.emails.to}.` : 'On, but there is no inbox to send them to yet.')), mail)),
      owner ? h('li', {}, h('div', {}, h('div', {}, 'Send account emails to'), h('div', { class: 'meta' }, state.me.emails?.to || 'No inbox yet. Your sign-in address cannot get mail.'), addressForm(showAccount, { label: state.me.emails?.to ? 'Change' : 'Save', value: state.me.emails?.to || '' }))) : null),
    owner ? h('div', { class: 'block' }, h('h2', {}, 'Your data'), h('p', { class: 'sub' }, 'Download a copy of everything TubeDesk stores for this account: your channels, reports, changes and settings. Video files are listed by name, not included. Sign-in keys are never included.'), get) : null,
    owner ? h('div', { class: 'block' }, h('h2', {}, 'Delete everything'), h('p', { class: 'sub' }, 'Removes your account, your stored data and TubeDesk\'s access to your Google account. You can also remove access yourself in your ', h('a', { href: 'https://security.google.com/settings/security/permissions' }, 'Google security settings'), '.'), del) : null,
  ));
}

// ---------- routing ----------
const ROUTES = { '': showHome, next: showNext, growth: showGrowth, do: showDo, shorts: showShorts, apps: showApps, changes: showChanges, plan: showPlan, team: showTeam, account: showAccount };
const TABS = ['next', 'growth', 'do'];
const OFF_ON = { shorts: [['uploads', 'uploading videos'], ['shorts', 'cutting Shorts'], ['thumbnails', 'making thumbnails']], apps: [['connector', 'the connection to AI apps']] };
const listAnd = a => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
let routing = 0;
async function route() {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  let fn = ROUTES[name], open = false;
  if (!fn && /^[a-z][a-z-]{1,30}$/.test(name)) {
    // a screen kept in its own file: screens/<route>.js, default export draws it; `needsChannel = false` lets it open with no channel
    try { const mod = await import(`./screens/${name}.js`); fn = mod.default; open = mod.needsChannel === false; } catch { fn = null; }
  }
  if (!fn && name !== '') fn = async () => { setTitle('Page not found'); $('#home').hidden = true; fill(view, notice('That page does not exist.', 'warn', h('a', { class: 'button small', href: '#/' }, 'Go to the start'))); };
  fn = fn || showHome;
  const mine = ++routing;
  $('#sheet').hidden = true; $('#more').setAttribute('aria-expanded', 'false');
  $('#home').hidden = !(name === '' || TABS.includes(name)) || !state.me.channels.length && name !== '';
  for (const b of document.querySelectorAll('.ask')) { if (b.dataset.go === `#/${name}`) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  for (const a of document.querySelectorAll('.side a[href^="#/"]')) { if (a.getAttribute('href') === `#/${name}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  if (name !== '' && !state.me.channels.length && !open && !['plan', 'team', 'account', 'apps'].includes(name)) { location.hash = '#/'; return; }
  try {
    if (TABS.includes(name) && !$('#hello').textContent) { const hm = await loadHome(); $('#hello').textContent = hm.channel?.title || 'Your channel'; $('#standing').textContent = hm.stillLoading ? '' : standing(hm); }
    await fn();
    // features switched off for maintenance (the server's kill switch): say so on the screen that uses them
    const off = (OFF_ON[name] || []).filter(([f]) => state.me.features?.off?.includes(f)).map(([, label]) => label);
    if (mine === routing && off.length) view.prepend(notice(`${off[0][0].toUpperCase()}${listAnd(off).slice(1)} ${off.length === 1 ? 'is' : 'are'} switched off for maintenance. What you already have is still here.`, 'warn'));
  } catch (e) { if (mine === routing && e.status !== 401) fill(view, problem(e)); }
  if (mine === routing) { $('#announce').textContent = document.title.replace(/ \| TubeDesk$/, '') + ' loaded'; if (name !== '') { $('#banner').querySelector('.welcome')?.remove(); view.focus?.(); } }
}

function banner() {
  const q = new URLSearchParams(location.search);
  const texts = {
    'welcome=new': ['You are in. TubeDesk is reading your channel now.', 'good'],
    'channels=limit': ['That channel was not connected because your plan\'s channels are all in use.', 'warn', '#/plan', 'See plans'],
    'channels=added': ['Channel connected.', 'good'],
    'channels=failed': ['TubeDesk could not reach YouTube just now, so your channel is not connected yet. Sign in again in a few minutes.', 'warn', '/auth/google?add=1', 'Try again'],
    'channels=none': ['That Google account has no YouTube channel, so nothing was connected.', 'warn'],
    'channels=taken': [`That YouTube channel is already connected to another TubeDesk account, so it was not connected here. Disconnect it there first (Account, then Disconnect), or write to ${state.me.support || 'support'} and we will help.`, 'warn'],
    'billing=success': ['Thank you. Your plan is being switched on; this can take a few seconds.', 'good'],
    'billing=cancelled': ['Checkout was cancelled. Nothing was charged.', ''],
  };
  const box = $('#banner');
  for (const [k, [text, kind, href, label]] of Object.entries(texts)) {
    const [name, val] = k.split('=');
    if (q.get(name) === val) { const n = notice(text, kind, href ? h('a', { class: 'button small', href }, label) : null); if (name === 'welcome') n.classList.add('welcome'); box.append(n); }
  }
  if (q.get('upgrade')) location.hash = '#/plan';
  if ([...q.keys()].length) history.replaceState(null, '', location.pathname + location.hash);
  if (q.get('billing') === 'success') setTimeout(async () => { await loadMe(); if (location.hash === '#/plan') route(); }, 4000);
}

async function boot() {
  $('#more').addEventListener('click', () => { const s = $('#sheet'); s.hidden = !s.hidden; $('#more').setAttribute('aria-expanded', String(!s.hidden)); });
  document.addEventListener('click', e => { if (!e.target.closest('.menu')) { $('#sheet').hidden = true; $('#more').setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) { $('#sheet').hidden = true; $('#more').setAttribute('aria-expanded', 'false'); $('#more').focus(); } });
  for (const b of document.querySelectorAll('#signout, .signout')) b.addEventListener('click', async () => { try { await api('/auth/signout', { method: 'POST', body: {} }); } finally { location.href = '/'; } });
  for (const b of document.querySelectorAll('.ask')) b.addEventListener('click', () => { location.hash = b.dataset.go; });
  // the home screen's question box opens Ask TubeDesk with the question already sent
  $('#askbox').addEventListener('submit', e => { e.preventDefault(); const q = $('#askbox-q').value.trim(); $('#askbox-q').value = ''; location.hash = q ? `#/ask?q=${enc(q)}` : '#/ask'; });
  $('#channel').addEventListener('change', e => { state.channelId = e.target.value; store.set('td_channel', state.channelId); state.home = null; $('#hello').textContent = ''; route(); });
  view.tabIndex = -1;
  try { await loadMe(); } catch (e) { if (e.status !== 401) fill(view, problem(e)); return; }
  if (state.me.admin) { $('#signout').before(h('a', { href: '#/admin' }, 'Service status')); $('.side .signout').before(h('a', { href: '#/admin' }, 'Service status')); } // only the people who run TubeDesk
  banner();
  window.addEventListener('hashchange', route);
  // Research across YouTube is a dead end until its index is switched on, so it stays out of the menus until then.
  const researchLinks = on => { state.researchOn = on; for (const a of document.querySelectorAll('nav a[href="#/research"], .sheet a[href="#/research"]')) a.hidden = !on; };
  researchLinks(false);
  api('/api/research/outliers?q=&limit=1').then(o => researchLinks(!!(o.on && o.ready))).catch(() => {});
  route();
}
boot();
