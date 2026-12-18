// #/lookup: public numbers for any YouTube channel, with labelled earnings estimates. Looking a channel up does not
// add it to the account; the "Track" button does that, and the plan's competitor limit applies there.
import { answerLookup } from '../answers.js';
import { h, fill, num, when, api, state, view, enc, notice, problem, busy, loading, setTitle } from '../ui.js';

export const needsChannel = false;
const VIDEO_LABEL = 'Estimate from views and niche, not YouTube data.';
export const money = n => (n === null || n === undefined ? '' : '$' + (n < 10 ? Number(n).toFixed(2) : Math.round(n).toLocaleString()));
export const range = e => `${money(e.low)} to ${money(e.high)}`;
export const stat = (label, value, note) => h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), note ? h('div', { class: 'meta' }, note) : null);

function growthBlock(g) {
  if (!g.available) return h('p', { class: 'sub' }, g.note);
  const first = g.days[0], last = g.days[g.days.length - 1];
  const signed = n => (n > 0 ? '+' : '') + num(n);
  return h('div', {},
    h('div', { class: 'stats' },
      stat('Subscribers', signed(last.subs - first.subs), `${num(first.subs)} to ${num(last.subs)}`),
      stat('Views', signed(last.views - first.views), `${num(first.views)} to ${num(last.views)}`),
      stat('Videos', signed(last.videos - first.videos), `${num(first.videos)} to ${num(last.videos)}`)),
    h('p', { class: 'sub' }, `Between ${when(first.day)} and ${when(last.day)}. ${g.note} YouTube rounds public subscriber counts, so small moves may not show.`));
}

function result(r, again) {
  const c = r.channel;
  const out = h('div', {});
  let track = null;
  if (r.tracked === false && state.channelId) {
    track = h('button', { class: 'button small quiet', type: 'button' }, 'Track as a competitor');
    track.addEventListener('click', busy(track, async () => {
      try { await api(`/api/competitors/${enc(state.channelId)}`, { method: 'POST', body: { input: c.id } }); state.home = null; again(c.id, 'Now tracked. TubeDesk saves its numbers once a day from here on.'); }
      catch (e) { fill(out, problem(e)); }
    }));
  }
  const e = r.monthlyEarnings;
  return h('div', { class: 'lookup' },
    h('p', { class: 'headline answer' }, answerLookup(r)),
    h('div', { class: 'who' },
      c.thumbnail ? h('img', { src: c.thumbnail, alt: '', width: '64', height: '64', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
      h('div', {}, h('h2', {}, c.title || c.id),
        h('div', { class: 'meta' }, [c.handle, c.country, c.startedAt ? `on YouTube since ${when(c.startedAt)}` : null].filter(Boolean).join(' · ')),
        h('div', { class: 'acts' }, h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open on YouTube'),
          r.tracked === 'yours' ? h('span', { class: 'pill good' }, 'Your channel') : r.tracked ? h('span', { class: 'pill' }, 'Tracked competitor') : track))),
    out,
    h('div', { class: 'stats' },
      stat('Subscribers', num(c.subscribers)), stat('Total views', num(c.totalViews)),
      stat('Uploads per week', String(r.uploadsPerWeek), 'over the last 8 weeks'), stat('Videos', num(c.videos))),
    h('div', { class: 'estimate' },
      h('div', { class: 'label' }, 'Estimated monthly earnings'),
      e.low === null ? h('p', {}, e.missing) : h('div', { class: 'value' }, `${range(e)} a month`),
      h('p', { class: 'meta' }, e.label + (e.low === null ? '' : ` Based on about ${num(e.monthlyViews)} views a month across the last ${e.basedOnUploads} uploads, at typical ad rates for ${e.niche}.`))),
    h('h2', {}, 'Growth'), growthBlock(r.growth),
    h('h2', {}, 'Recent uploads'),
    r.recentUploads.length
      ? h('div', {}, h('p', { class: 'sub' }, `Earnings for each video: ${VIDEO_LABEL}`),
        h('ul', { class: 'rows' }, r.recentUploads.map(v => h('li', {}, h('div', { class: 'head' },
          h('div', {}, h('a', { href: v.url, target: '_blank', rel: 'noopener noreferrer' }, v.title),
            h('div', { class: 'meta' }, `${num(v.views)} views · ${when(v.publishedAt)}${v.short ? ' · Short' : ''}`)),
          h('div', { class: 'est' }, h('strong', {}, range(v.earnings)), h('div', { class: 'meta' }, 'estimate')))))))
      : h('p', { class: 'sub' }, 'This channel has no public uploads.'),
  );
}

export default async function () {
  setTitle('Look up a channel');
  const results = h('div', {});
  const input = h('input', { type: 'text', name: 'ref', placeholder: 'youtube.com/@name, @name or a channel id', 'aria-label': 'Channel link, @handle or channel id', maxlength: '200', autocomplete: 'off' });
  const go = h('button', { class: 'button', type: 'submit' }, 'Look up');
  async function look(ref, said) {
    ref = String(ref || '').trim();
    if (!ref) return fill(results, notice('Paste a channel link, an @handle or a channel id first.', 'warn'));
    fill(results, loading('Reading the channel from YouTube…'));
    try { const r = await api(`/api/lookup/channel?ref=${enc(ref)}`); fill(results, said ? notice(said, 'good') : null, result(r, look)); }
    catch (e) { fill(results, problem(e)); }
  }
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'Look up any channel'),
    h('p', { class: 'sub' }, 'Paste a channel link, an @handle or a channel id. Looking a channel up is free on every plan and does not add it to your tracked channels.'),
    h('form', { class: 'search', onsubmit: ev => { ev.preventDefault(); look(input.value); } }, input, go),
    results));
  const asked = new URLSearchParams(location.hash.split('?')[1] || '').get('ref');
  if (asked) { input.value = asked; await look(asked); }
}
