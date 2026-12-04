// #/forecast: when the channel reaches the YouTube Partner Program numbers at its current pace. A projection, with
// every input shown and anything missing said plainly.
import { h, fill, num, when, api, state, view, enc, notice, loading, setTitle } from '../ui.js';

function meter(title, now, needed, unit, part, pace) {
  const pct = Math.max(0, Math.min(100, Math.round(now / needed * 100)));
  const line = part.met ? 'Reached.' : part.date ? `At this pace: around ${when(part.date)}.` : part.reason || 'No date yet.';
  return h('div', { class: 'card meter' },
    h('span', { class: 'kind' }, title),
    h('h3', {}, `${num(now)} of ${num(needed)} ${unit}`),
    h('progress', { max: '100', value: String(pct), 'aria-label': `${title}: ${pct} percent` }),
    pace ? h('p', {}, pace) : null,
    h('p', {}, part.met ? h('span', { class: 'pill good' }, 'Reached') : null, part.met ? null : line));
}

export default async function () {
  setTitle('Monetization forecast');
  fill(view, loading('Working out your pace…'));
  const f = await api(`/api/channels/${enc(state.channelId)}/partner-forecast`);
  const s = f.subscribers, w = f.watchHours, sh = f.shortsViews;
  const route = f.fastestRoute === 'shorts' ? 'the Shorts route' : 'the watch hours route';
  const head = f.alreadyEligible
    ? notice('Your channel already meets the numbers for the YouTube Partner Program. If you have not applied yet, open YouTube Studio and choose Earn.', 'good')
    : f.eligibleOn
      ? h('div', { class: 'estimate' }, h('div', { class: 'label' }, 'Projected date'), h('div', { class: 'value' }, `Around ${when(f.eligibleOn)}`), h('p', { class: 'meta' }, `By ${route}, if the channel keeps its current pace.`))
      : notice('There is no projected date yet. The boxes below show what is holding it back.', 'warn');
  const inputs = [
    f.inputs.subscribersSource ? `Subscriber pace: ${f.inputs.subscribersSource}.` : null,
    f.inputs.watchHoursSource, f.inputs.watchHoursNote, f.inputs.shortsSource,
  ].filter(Boolean);
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'When can this channel earn from ads?'),
    h('p', { class: 'sub' }, `YouTube asks for ${f.thresholds.rule}`),
    head,
    h('p', { class: 'sub fine' }, f.label),
    h('div', { class: 'today' },
      meter('Subscribers', s.now, s.needed, 'subscribers', s, s.perDay === null ? null : `${s.perDay > 0 ? '+' : ''}${s.perDay} a day right now.`),
      w ? meter('Watch hours, last 12 months', w.last12Months, w.needed, 'hours', w, `${num(w.perDay)} hours a day right now.`) : h('div', { class: 'card meter' }, h('span', { class: 'kind' }, 'Watch hours, last 12 months'), h('h3', {}, 'Not available'), h('p', {}, 'See what is missing below.')),
      sh ? meter('Shorts views, last 90 days', sh.last90Days, sh.needed, 'views', sh, `${num(sh.perDay)} Shorts views a day right now.`) : h('div', { class: 'card meter' }, h('span', { class: 'kind' }, 'Shorts views, last 90 days'), h('h3', {}, 'Not available'), h('p', {}, 'See what is missing below.'))),
    f.missing.length ? [h('h2', {}, 'What is missing'), ...f.missing.map(m => notice(m, 'warn'))] : null,
    inputs.length ? [h('h2', {}, 'What this is based on'), h('ul', { class: 'rows' }, inputs.map(t => h('li', {}, t)))] : null,
    h('p', { class: 'sub fine' }, 'You need the subscribers and one of the other two. YouTube also checks that the channel follows its rules before it lets it in.'),
  ));
}
