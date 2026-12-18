// A/B tests: try two or three titles (or thumbnails TubeDesk made) on one of your videos, one a day, and keep the
// one that does better. The plan is shown before anything starts, and Stop puts the original back.
import { answerTests, pacificSwitch } from '../answers.js';
import { h, fill, num, when, api, state, view, enc, notice, problem, busy, loading, setTitle } from '../ui.js';

const dayLabel = d => new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const STATUS = { running: ['Running', 'mid'], done: ['Winner kept', 'good'], ended: ['No clear winner', ''], stopped: ['Stopped', ''] };

export default async function showTests() {
  setTitle('A/B tests');
  fill(view, loading());
  const paid = state.me.account.plan !== 'free';
  const [vids, first] = await Promise.all([api(`/api/channels/${enc(state.channelId)}/videos?limit=60&sort=published_at&dir=desc`), api(`/api/tests?channelId=${enc(state.channelId)}`)]);
  const videos = (vids.videos || []).filter(v => !v.is_live);
  const rules = first.rules;
  const lead = h('p', { class: 'headline answer' });
  const listBox = h('div', {}), formOut = h('div', {}), extra = h('div', {});

  // ---------- the tests ----------
  function testRow(t) {
    const [word, cls] = STATUS[t.status] || [t.status, ''];
    const out = h('div', {});
    const stop = h('button', { class: 'button small danger', type: 'button' }, t.status === 'done' ? 'Undo and restore the original' : 'Stop and restore');
    stop.addEventListener('click', busy(stop, async () => {
      if (!confirm(`Put the original ${t.kind} back on "${t.videoTitle}"?`)) return;
      try { await api(`/api/tests/${enc(t.id)}/stop`, { method: 'POST', body: {} }); state.home = null; await drawList(); } catch (e) { fill(out, problem(e)); }
    }));
    const waiting = t.variants.reduce((a, v) => a + v.waitingDays, 0);
    return h('li', {},
      h('div', { class: 'head' }, h('div', {}, h('h3', {}, t.videoTitle), h('div', { class: 'meta' }, `${t.kind === 'title' ? 'Title' : 'Thumbnail'} test, started ${t.startedAt ? when(t.startedAt) : dayLabel(t.startedDay)}${t.status === 'running' ? `. Showing ${t.showingNow} now; it switches ${pacificSwitch(state.me?.timeZone)}.` : ''}`)), h('span', { class: `pill ${cls}` }, word)),
      t.note ? notice(t.note, t.status === 'done' ? 'good' : '') : null,
      t.status === 'running' && t.skippedToday ? notice(t.skippedToday, 'warn') : null,
      h('div', { class: 'scroll' }, h('table', { class: 'variants' },
        h('caption', {}, `Results so far, decided by ${t.decidedBy}`),
        h('thead', {}, h('tr', {}, ['', t.kind === 'title' ? 'Title' : 'Thumbnail', 'Full days', 'Views', 'Views a day', 'Click-through'].map(c => h('th', { scope: 'col' }, c)))),
        h('tbody', {}, t.variants.map(v => h('tr', { class: t.winner === v.label ? 'won' : null },
          h('th', { scope: 'row' }, v.label, t.winner === v.label ? h('span', { class: 'pill good' }, 'Winner') : null),
          h('td', { class: 'what' }, t.kind === 'title' ? v.title : h('img', { src: v.thumbnail, alt: `Thumbnail ${v.label}${v.label === 'A' ? ', the original' : ''}`, loading: 'lazy' })),
          h('td', {}, String(v.days)), h('td', {}, num(v.views)), h('td', {}, v.viewsPerDay === null ? 'No numbers yet' : num(v.viewsPerDay)), h('td', {}, v.clickThrough === null ? 'Not reported' : `${v.clickThrough}%`)))))),
      t.status === 'running' ? h('p', { class: 'meta' }, `${waiting ? `YouTube is still counting ${waiting} day${waiting === 1 ? '' : 's'}. ` : ''}A winner needs ${rules.minDays} full days and ${num(t.minViews)} views for each, and a lead of ${rules.lead * 100}% or more.`) : null,
      t.status === 'running' || t.status === 'done' ? h('div', { class: 'acts' }, stop) : null, out);
  }
  async function drawList(given) {
    try {
      const { tests } = given || await api(`/api/tests?channelId=${enc(state.channelId)}`);
      const running = tests.filter(t => t.status === 'running'), past = tests.filter(t => t.status !== 'running');
      lead.textContent = answerTests({ tests, paid, videos: videos.length, rules });
      fill(listBox,
        h('h2', {}, 'Running now'),
        running.length ? h('ul', { class: 'rows' }, running.map(testRow)) : h('p', { class: 'sub' }, 'No test is running.'),
        past.length ? h('h2', {}, 'Finished') : null,
        past.length ? h('ul', { class: 'rows' }, past.map(testRow)) : null);
    } catch (e) { fill(listBox, problem(e)); }
  }

  // ---------- start a test ----------
  const pick = h('select', { 'aria-label': 'Video to test' }, videos.map(v => h('option', { value: v.id }, v.title)));
  const kind = h('select', { 'aria-label': 'What to test' }, h('option', { value: 'title' }, 'Titles'), h('option', { value: 'thumbnail' }, 'Thumbnails TubeDesk made'));
  const current = h('p', { class: 'sub' });
  const tb = h('input', { type: 'text', maxlength: '100', 'aria-label': 'Title B' }), tc = h('input', { type: 'text', maxlength: '100', 'aria-label': 'Title C, optional' });
  const minViews = h('input', { type: 'text', inputmode: 'numeric', maxlength: '7', value: String(rules.defaultMinViews), 'aria-label': 'Views each one needs' });
  const preview = h('button', { class: 'button', type: 'submit' }, 'Preview the test');
  let chosen = [];
  const video = () => videos.find(v => v.id === pick.value);
  async function drawExtra() {
    formOut.replaceChildren(); chosen = [];
    current.textContent = video() ? `A is what the video has now${kind.value === 'title' ? `: "${video().title}"` : ' as its thumbnail'}.` : '';
    if (kind.value === 'title') return fill(extra, h('label', { class: 'field' }, 'Title B', tb), h('label', { class: 'field' }, 'Title C (optional)', tc));
    fill(extra, loading('Looking for thumbnails you made…'));
    try {
      const sets = await api('/api/media/thumbnails?limit=6');
      if (!sets.length) return fill(extra, notice('You have not made any thumbnails yet. Make some from your video file first, then come back.', '', h('a', { class: 'button small quiet', href: `#/shorts?video=${enc(pick.value)}` }, 'Make thumbnails')));
      const tiles = [];
      for (const set of sets) for (let n = 0; n < set.n; n++) {
        const box = h('input', { type: 'checkbox', 'aria-label': `Use thumbnail ${n + 1} made for ${set.title || 'your video'}` });
        box.addEventListener('change', () => { chosen = chosen.filter(c => !(c.setId === set.id && c.n === n)); if (box.checked) chosen.push({ setId: set.id, n }); if (chosen.length > 2) { box.checked = false; chosen.pop(); fill(formOut, notice('Pick one or two thumbnails.', 'warn')); } });
        tiles.push(h('label', { class: 'thumb pickable' }, h('img', { src: `/api/media/thumbnails/${enc(set.id)}/file/${n}`, alt: `Thumbnail ${n + 1} made for ${set.title || 'your video'}`, loading: 'lazy' }), h('span', {}, box, ' Test this one')));
      }
      fill(extra, h('p', { class: 'sub' }, 'Pick one or two of the thumbnails TubeDesk made to test against the current one. Make sure they were made for this video.'), h('div', { class: 'thumbs' }, tiles));
    } catch (e) { fill(extra, problem(e)); }
  }
  pick.addEventListener('change', drawExtra); kind.addEventListener('change', drawExtra);
  const form = h('form', { class: 'editor', onsubmit: busy(preview, async () => {
    const body = { channelId: state.channelId, videoId: pick.value, minViews: Number(minViews.value) || undefined, ...(kind.value === 'title' ? { titles: [tb.value, tc.value].map(x => x.trim()).filter(Boolean) } : { thumbnails: chosen }) };
    if (kind.value === 'title' ? !body.titles.length : !chosen.length) return fill(formOut, notice(kind.value === 'title' ? 'Type at least one new title to test.' : 'Pick at least one thumbnail to test.', 'warn'));
    try {
      const p = await api('/api/tests', { method: 'POST', body });
      const go = h('button', { class: 'button small', type: 'button' }, 'Start the test');
      go.addEventListener('click', busy(go, async () => {
        try { await api('/api/tests', { method: 'POST', body: { ...body, confirm: true } }); tb.value = ''; tc.value = ''; fill(formOut, notice(`The test is running. The first switch happens ${pacificSwitch(state.me?.timeZone)}.`, 'good')); await drawList(); }
        catch (e) { formOut.querySelector('.notice.bad, .notice.warn')?.remove(); formOut.append(problem(e)); }
      }));
      fill(formOut,
        h('div', { class: 'diff' },
          h('strong', {}, `What will happen to "${p.videoTitle}"`),
          h('ol', { class: 'steps' }, p.schedule.map(d => { const v = p.variants.find(x => x.label === d.variant); return h('li', {}, `${dayLabel(d.day)}: ${d.variant}${v.title ? `, "${v.title}"` : `, ${v.thumbnail}`}`); })),
          h('p', { class: 'meta' }, `The rotation carries on after that until there is a winner. The earliest result is ${dayLabel(p.earliestResult)}. Each switch uses about ${p.quotaUnitsPerDay} of your daily YouTube allowance.`)),
        h('div', { class: 'acts' }, go, h('span', { class: 'count' }, `Nothing changes until you press this. Your ${p.kind} on YouTube will then change once a day, and Stop puts the original back.`)));
    } catch (e) { fill(formOut, problem(e)); }
  }) },
    h('label', { class: 'field' }, 'Video', pick), h('label', { class: 'field' }, 'What to test', kind), current, extra,
    h('label', { class: 'field' }, 'Views each one needs before a winner is named', minViews),
    h('div', { class: 'acts' }, preview), formOut);

  fill(view, h('section', { class: 'view tests' },
    h('h2', {}, 'A/B tests'),
    lead,
    paid || first.tests.length ? null : h('p', {}, h('a', { class: 'button small', href: '#/plan' }, 'See plans')),
    h('p', { class: 'sub' }, `Try up to three titles or thumbnails on one of your videos. TubeDesk shows one a day, reads each day's views from YouTube Analytics, keeps the one that does better and tells you why.`),
    h('ul', { class: 'facts' },
      h('li', {}, 'What decides: views per day. If YouTube reports click-through for every day of the test, click-through rate decides instead, and the result says which one was used.'),
      h('li', {}, `A winner needs ${rules.minDays} full days for each one (${rules.minDays * 3} days for three), the number of views you set below, and a lead of ${rules.lead * 100}% or more. YouTube takes about two more days to finish counting each day.`),
      h('li', {}, `With no clear winner after ${rules.maxDays} days, the original is put back. If you edit the title in YouTube Studio during a test, the test stops and leaves your edit alone.`),
      h('li', {}, 'One switch a day means weekdays and weekends can tilt the result. Treat a close call as a tie.')),
    h('p', { class: 'sub' }, 'YouTube Studio has its own thumbnail test, called Test & Compare, which splits viewers at the same moment. Use it for thumbnails when your channel has it.'),
    listBox,
    h('h2', {}, 'Start a test'),
    videos.length ? form : notice('This channel has no videos to test yet.'),
  ));
  drawExtra(); drawList(first);
}
