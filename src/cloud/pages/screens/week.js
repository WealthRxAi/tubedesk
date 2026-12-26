// #/week: what TubeDesk changed this week, how subscribers and views moved, and one suggested next step.
import { h, fill, num, when, api, state, view, enc, loading, setTitle } from '../ui.js';
import { readWeek } from '../brief.js';

const stat = (label, value, note) => h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), note ? h('div', { class: 'meta' }, note) : null);
const signed = n => (n > 0 ? '+' : '') + num(n);

export default async function () {
  setTitle('This week');
  fill(view, loading());
  const w = await api(`/api/app/weekly?channel=${enc(state.channelId)}`);
  const g = w.growth, step = w.nextStep;
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'This week'),
    h('p', { class: 'headline week' }, readWeek(w)),
    h('p', { class: 'sub' }, `${w.channel.title}, ${when(w.week.from)} to ${when(w.week.to)}.`),
    h('div', { class: 'stats' },
      g.available ? stat('Subscribers', signed(g.subscribers), `now ${num(g.subscribersNow)}`) : stat('Subscribers', num(g.subscribersNow), 'change shows after two days'),
      g.available ? stat('Views', signed(g.views), `now ${num(g.viewsNow)}`) : stat('Views', num(g.viewsNow), 'change shows after two days'),
      stat('New uploads', String(w.uploadsThisWeek))),
    h('p', { class: 'sub fine' }, g.available ? `Over the last ${g.days} day${g.days === 1 ? '' : 's'}. ${g.note}` : g.note),
    h('h2', {}, 'What TubeDesk changed'),
    w.changes.length
      ? h('ul', { class: 'rows' }, w.changes.map(c => h('li', {}, c.text, h('div', { class: 'meta' }, when(c.at)))))
      : h('p', { class: 'sub' }, 'TubeDesk did not change anything on your channel this week.'),
    w.changes.length ? h('p', {}, h('a', { href: '#/changes' }, 'See every change, with undo')) : null,
    h('h2', {}, 'One thing to do next'),
    h('div', { class: 'card' },
      step.problem ? h('h3', {}, step.problem) : null,
      h('p', {}, step.problem ? `${step.videosAffected} of ${step.of} videos. ${step.action || ''}` : step.text),
      h('a', { class: 'button small go', href: step.link }, step.problem ? 'Fix it' : 'Research a topic')),
  ));
}
