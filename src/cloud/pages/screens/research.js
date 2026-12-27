// #/research: the shared research index. Videos that did far better than their channel usually does, smaller
// channels with room, and the title shapes standout videos share. Every multiple is TubeDesk's own calculation and
// says so; the data under it is public YouTube data with the day it was fetched.
import { answerResearch } from '../answers.js';
import { h, fill, num, when, api, view, enc, problem, loading, setTitle } from '../ui.js';

export const needsChannel = false;

const src = (r, fetched) => h('p', { class: 'sub src' }, `Source: YouTube public data, fetched ${fetched || 'recently'}. ${r.attribution}`);
const day = d => (d ? when(d + 'T12:00:00Z') : '');
const score = s => h('span', { class: 'pill good', title: 'TubeDesk calculation, not a YouTube number' }, s.label);
const yt = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

function outlierRow(v) {
  return h('li', {}, h('div', { class: 'head' },
    v.thumbnail ? yt(v.url, h('img', { class: 'vthumb', src: v.thumbnail, alt: '', loading: 'lazy', width: '160', height: '90', referrerpolicy: 'no-referrer' })) : null,
    h('div', {},
      h('div', {}, yt(v.url, v.title)),
      h('div', { class: 'meta' }, yt(v.channelUrl, v.channel), v.subscribers === null ? '' : ` · ${num(v.subscribers)} subscribers`, ` · ${num(v.views)} views`, v.short ? ' · Short' : ''),
      h('div', { class: 'calc' }, score(v.score), h('span', { class: 'meta' }, ` TubeDesk calculation. YouTube data fetched ${day(v.fetchedAt)}.`)))));
}
function nicheRow(n) {
  return h('li', {},
    h('div', {}, yt(n.channelUrl, n.channel), h('span', { class: 'meta' }, ` · ${num(n.subscribers)} subscribers · top video ${num(n.topViews)} views`)),
    h('div', { class: 'meta' }, n.sampleTitles.join(' · ')),
    h('div', { class: 'calc' }, score(n.score), h('span', { class: 'meta' }, ` TubeDesk calculation from ${n.videosSeen} videos. YouTube data fetched ${day(n.fetchedAt)}.`)));
}
function formulaRow(f) {
  return h('li', {},
    h('div', {}, h('strong', {}, f.formula)),
    h('div', { class: 'meta' }, 'For example: ', f.examples.slice(0, 2).flatMap((e, i) => [i ? ' · ' : null, yt(e.url, e.title)])),
    h('div', { class: 'calc' }, score(f.score), h('span', { class: 'meta' }, ' TubeDesk calculation.')));
}

export default async function () {
  setTitle('Research across YouTube');
  const results = h('div', {});
  const lead = h('p', { class: 'headline answer' }, 'Looking through the research index…');
  const input = h('input', { type: 'text', name: 'q', placeholder: 'A topic, for example: sourdough', 'aria-label': 'Topic to research', maxlength: '80' });
  const go = h('button', { class: 'button', type: 'submit' }, 'Search');
  // while the index is off or empty, the sentence on top says so; this only offers the way to the channel's own research
  const soon = () => h('div', { class: 'acts' }, h('a', { class: 'button small quiet', href: '#/next' }, 'Research a topic'));

  async function search(q) {
    q = String(q || '').trim();
    fill(results, loading('Looking through the research index…'));
    try {
      const [out, nic, form] = await Promise.all([api(`/api/research/outliers?q=${enc(q)}&limit=12`), api(`/api/research/niches?q=${enc(q)}&limit=8`), api(`/api/research/formulas?q=${enc(q)}&limit=8`)]);
      lead.textContent = answerResearch({ q, out });
      if (!out.on || !out.ready) return fill(results, soon());
      const fetched = out.fetched?.oldest === out.fetched?.newest ? day(out.fetched?.newest) : `${day(out.fetched?.oldest)} to ${day(out.fetched?.newest)}`;
      const none = what => h('p', { class: 'sub' }, q ? `No ${what} for "${q}" yet. The index covers more topics every day. Try a broader word.` : `No ${what} yet. The index is still filling.`);
      fill(results,
        h('p', { class: 'sub' }, `${num(out.videos)} public videos from ${num(out.channels)} channels. "Usual views" is TubeDesk's own calculation: a video's views divided by its channel's average views per video.`),
        h('h2', {}, q ? `Videos that beat their channel's usual views: ${q}` : 'Videos that beat their channel\'s usual views'),
        out.results?.length ? h('ul', { class: 'rows research' }, out.results.map(outlierRow)) : none('standout videos'),
        h('h2', {}, 'Smaller channels with room'),
        nic.results?.length ? h('ul', { class: 'rows' }, nic.results.map(nicheRow)) : none('smaller channels'),
        h('h2', {}, 'Title shapes that work'),
        form.results?.length ? h('ul', { class: 'rows' }, form.results.map(formulaRow)) : none('repeating title shapes'),
        src(out, fetched),
      );
    } catch (e) { lead.textContent = ''; fill(results, problem(e)); }
  }

  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Research across YouTube'),
    lead,
    h('p', { class: 'sub' }, 'Find videos that did far better than their channel usually does, and the titles they used. Free on every plan.'),
    h('form', { class: 'search', onsubmit: ev => { ev.preventDefault(); search(input.value); } }, input, go),
    results,
  ));
  // #/research?q=… (the browser extension's "Research this topic" link) opens with that topic searched
  const asked = String(new URLSearchParams(location.hash.split('?')[1] || '').get('q') || '').slice(0, 80);
  input.value = asked;
  await search(asked);
}
