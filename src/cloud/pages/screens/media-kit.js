// #/media-kit: one printable page of the channel's real numbers for sponsors, with a labelled rate estimate.
import { answerKit } from '../answers.js';
import { h, fill, num, when, api, state, view, enc, notice, loading, setTitle } from '../ui.js';

const stat = (label, value, note) => h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), note ? h('div', { class: 'meta' }, note) : null);
const money = n => '$' + Math.round(n).toLocaleString();
const GENDER = { female: 'women', male: 'men', user_specified: 'other', genderUserSpecified: 'other' };

export default async function () {
  setTitle('Media kit');
  fill(view, loading('Putting your numbers together…'));
  const k = await api(`/api/channels/${enc(state.channelId)}/media-kit`);
  const c = k.channel, n = k.numbers, a = k.audience, r = k.sponsorRate;
  const contact = h('input', { type: 'text', class: 'contact', 'aria-label': 'Contact line shown on the media kit', maxlength: '120', value: state.me?.user?.email ? `Contact: ${state.me.user.email}` : '' });
  const print = h('button', { class: 'button', type: 'button', onclick: () => window.print() }, 'Print or save as PDF');
  fill(view, h('section', { class: 'view' },
    h('div', { class: 'noprint' },
      h('h2', {}, 'Media kit'),
      h('p', { class: 'headline answer' }, answerKit(k)),
      h('p', { class: 'sub' }, 'Below is one page of your real numbers to send to sponsors. Edit the contact line, then print it or save it as a PDF.'),
      h('div', { class: 'acts' }, print),
      k.missing.map(m => notice(m, 'warn'))),
    h('article', { class: 'kit' },
      h('header', { class: 'who' },
        c.thumbnail ? h('img', { src: c.thumbnail, alt: '', width: '72', height: '72', referrerpolicy: 'no-referrer' }) : null,
        h('div', {}, h('h1', {}, c.title), h('div', { class: 'meta' }, [c.handle, c.country].filter(Boolean).join(' · ')), h('div', { class: 'meta' }, c.url))),
      c.description ? h('p', { class: 'about' }, c.description) : null,
      h('div', { class: 'stats' },
        stat('Subscribers', num(n.subscribers)),
        stat('Average views a video', num(n.averageViews), n.averageViewsBasis ? `across ${n.averageViewsBasis}` : null),
        stat('Total views', num(n.totalViews)),
        stat('Uploads a month', String(n.uploadsPerMonth), 'last 90 days'),
        n.engagementPercent === null ? null : stat('Likes and comments', `${n.engagementPercent}%`, 'of views')),
      a ? h('div', {}, h('h3', {}, `Audience, ${a.period}`),
        h('div', { class: 'stats' },
          a.views === null ? null : stat('Views', num(a.views)),
          a.watchHours === null ? null : stat('Watch hours', num(a.watchHours)),
          a.ages.length ? stat('Top age groups', a.ages.map(x => x.group).join(', '), a.ages.map(x => `${x.percent}%`).join(', ')) : null,
          a.genders.length ? stat('Viewers', a.genders.slice(0, 2).map(x => `${x.percent}% ${GENDER[x.gender] || x.gender}`).join(', ')) : null,
          a.countries.length ? stat('Top countries', a.countries.map(x => x.country).join(', '), a.countries.map(x => `${x.percent}%`).join(', ')) : null),
        h('p', { class: 'meta' }, `Source: ${a.source}.`)) : null,
      k.topVideos.length ? h('div', {}, h('h3', {}, 'Most watched recent videos'), h('ul', { class: 'rows' }, k.topVideos.map(v => h('li', {}, v.title, h('div', { class: 'meta' }, `${num(v.views)} views · ${when(v.publishedAt)}`))))) : null,
      r ? h('div', { class: 'estimate' }, h('div', { class: 'label' }, 'Sponsor rate, estimated'), h('div', { class: 'value' }, `${money(r.low)} to ${money(r.high)}`), h('p', { class: 'meta' }, `For ${r.per}. ${r.label}`)) : null,
      contact,
      h('p', { class: 'meta' }, `Subscriber and view counts: ${n.source}${n.asOf ? `, ${when(n.asOf)}` : ''}. Made with TubeDesk.`)),
  ));
}
