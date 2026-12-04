// #/changes-seen: title and thumbnail changes TubeDesk saw on tracked competitors' videos, with the video's average
// daily views before and after. Built from saved readings only.
import { h, fill, num, when, api, state, view, enc, notice, loading, setTitle } from '../ui.js';

function viewsLine(d) {
  if (d.status !== 'measured') {
    const have = d.before !== null ? `${num(d.before)} a day before. After: ` : d.after !== null ? `${num(d.after)} a day after. Before: ` : '';
    return h('div', { class: 'meta' }, `Average daily views: ${have}not enough data yet.`);
  }
  const pct = d.changePct;
  return h('div', { class: 'meta' }, `Average daily views: ${num(d.before)} before, ${num(d.after)} after `,
    pct === null ? null : h('span', { class: `pill ${pct >= 10 ? 'good' : pct <= -10 ? 'mid' : ''}` }, `${pct > 0 ? '+' : ''}${pct}%`),
    ` (${d.daysBefore} and ${d.daysAfter} days measured)`);
}

export default async function () {
  setTitle('What competitors changed');
  fill(view, loading());
  const r = await api(`/api/competitors/${enc(state.channelId)}/changes`);
  const empty = !r.competitorsTracked
    ? notice('You are not tracking any competitors yet. Look a channel up and choose "Track as a competitor". TubeDesk then checks it once a day.', '', h('a', { class: 'button small', href: '#/lookup' }, 'Look up a channel'))
    : h('p', { class: 'sub' }, `No title or thumbnail changes seen in the last ${r.days} days on the ${r.competitorsTracked} channel${r.competitorsTracked === 1 ? '' : 's'} you track. TubeDesk checks once a day, so changes start to show from the second day.`);
  fill(view, h('section', { class: 'view' },
    h('h2', {}, 'What competitors changed'),
    h('p', { class: 'sub' }, 'When a channel you track rewrites a title or swaps a thumbnail, it shows here with how the video did before and after.'),
    r.changes.length ? h('ul', { class: 'rows' }, r.changes.map(c => h('li', {},
      h('div', { class: 'meta' }, `${c.channel.title} · ${c.kind === 'title' ? 'Title changed' : 'Thumbnail changed'} · seen ${when(c.seenOn)}`),
      c.kind === 'title'
        ? h('div', { class: 'diff' }, h('del', {}, c.before || '(empty)'), h('ins', {}, c.after || '(empty)'))
        : h('div', { class: 'diff' }, 'New thumbnail on: ', h('strong', {}, c.video.title)),
      viewsLine(c.dailyViews),
      h('div', { class: 'meta' }, h('a', { href: c.video.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the video'), ` · ${num(c.video.views)} views in total`),
    ))) : empty,
    r.changes.length ? h('p', { class: 'sub fine' }, r.note) : null,
    h('p', {}, h('a', { href: '#/next' }, 'Back to What should I make next?')),
  ));
}
