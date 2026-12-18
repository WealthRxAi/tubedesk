// The dashboard on the home screen: the creator's own numbers first, then what to do about them.
// Every figure is the account's own data from YouTube; nothing here is estimated unless it says so.
import { h, fill, num, when, api, state, enc, notice, problem, loading, store } from './ui.js';
import { readChannel } from './brief.js';
import { sentenceCase } from './answers.js';
import { s, short, dayLabel, lineChart, barChart, dateTicks, card, emptyCard, errorCard, SOURCES, median } from './screens/charts.js';

const PERIODS = [[7, '7 days'], [28, '28 days'], [90, '90 days']];
const pct = v => `${Math.abs(v * 100) >= 10 ? Math.round(v * 100) : (v * 100).toFixed(1)}%`;
const hours = min => (min / 60 >= 100 ? num(Math.round(min / 60)) : (min / 60).toFixed(1));
const ago = iso => { const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000); return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 60 ? `${d} days ago` : when(iso); };

/** A small trend line with no axes: the shape of the period, nothing more. */
function spark(values) {
  if (!values || values.length < 2) return null;
  const w = 120, hgt = 34, max = Math.max(...values, 1), min = Math.min(...values, 0);
  const x = i => (i / (values.length - 1)) * (w - 4) + 2, y = v => hgt - 3 - ((v - min) / (max - min || 1)) * (hgt - 6);
  return s('svg', { class: 'spark', viewBox: `0 0 ${w} ${hgt}`, width: w, height: hgt, 'aria-hidden': 'true', preserveAspectRatio: 'none' },
    s('path', { d: values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('') }));
}
/** Up or down against the period before, in words as well as an arrow. */
function change(delta, { days, lowerIsBetter = false } = {}) {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return h('span', { class: 'delta none' }, 'No earlier period to compare');
  if (Math.abs(delta) < 0.005) return h('span', { class: 'delta flat' }, `Level with the ${days} days before`);
  const up = delta > 0, good = lowerIsBetter ? !up : up;
  return h('span', { class: `delta ${good ? 'good' : 'bad'}` }, h('span', { class: 'arrow', 'aria-hidden': 'true' }, up ? '▲' : '▼'), `${up ? 'Up' : 'Down'} ${pct(Math.abs(delta))} on the ${days} days before`);
}
const tile = (label, value, foot, trend, href) => h(href ? 'a' : 'div', { class: 'kpi', href: href || null },
  h('span', { class: 'label' }, label), h('span', { class: 'value' }, value), trend || null, foot ? h('span', { class: 'foot' }, foot) : null);

function kpis(o, days, home) {
  const t = o.totals || {}, d = o.delta || {}, daily = o.daily || [];
  const net = (t.subscribersGained || 0) - (t.subscribersLost || 0);
  const p = o.previous || {}, prevNet = (p.subscribersGained || 0) - (p.subscribersLost || 0);
  const score = home.report?.score;
  return [
    tile('Views', num(t.views), change(d.views, { days }), spark(daily.map(x => x.views))),
    tile('Hours watched', hours(t.estimatedMinutesWatched || 0), change(d.estimatedMinutesWatched, { days }), spark(daily.map(x => x.estimatedMinutesWatched))),
    tile('Subscribers', `${net >= 0 ? '+' : '−'}${num(Math.abs(net))}`, change(prevNet ? (net - prevNet) / Math.abs(prevNet) : null, { days }), spark(daily.map(x => (x.subscribersGained || 0) - (x.subscribersLost || 0)))),
    tile('Average watched', t.averageViewPercentage ? `${Math.round(t.averageViewPercentage)}%` : 'n/a', change(d.averageViewPercentage, { days }), h('span', { class: 'aside' }, t.averageViewDuration ? `${Math.floor(t.averageViewDuration / 60)}:${String(Math.round(t.averageViewDuration % 60)).padStart(2, '0')} per view` : '')),
    score && typeof score.score === 'number' ? tile('Channel score', `${score.score}`, h('span', { class: 'delta none' }, 'Out of 100. Open the report'), h('span', { class: 'aside' }, `Grade ${score.grade}`), '#/growth') : null,
  ];
}
/** With no YouTube Analytics access the public counts still answer. */
function publicKpis(home) {
  const c = home.report?.card || {}, score = home.report?.score;
  return [
    tile('Subscribers', num(c.subscribers), h('span', { class: 'delta none' }, 'Public count, rounded by YouTube')),
    tile('Views, all time', num(c.totalViews), null),
    tile('Videos', num(c.totalVideos), c.uploadsPerWeek !== undefined ? h('span', { class: 'delta none' }, `${c.uploadsPerWeek} a week lately`) : null),
    tile('Typical video', num(c.recentMedianViews || c.medianViewsLong), h('span', { class: 'delta none' }, 'Median views, recent uploads')),
    score && typeof score.score === 'number' ? tile('Channel score', `${score.score}`, h('span', { class: 'delta none' }, 'Out of 100. Open the report'), h('span', { class: 'aside' }, `Grade ${score.grade}`), '#/growth') : null,
  ];
}

const PARTS = [['packaging', 'Titles, descriptions and tags'], ['consistency', 'Uploads in the last 90 days'], ['hitRate', 'How many videos take off'], ['engagement', 'Likes and comments'], ['growth', 'Subscriber growth']];
function scorePanel(home) {
  const sc = home.report?.score;
  if (!sc?.components) return null;
  return h('section', { class: 'panel', 'aria-labelledby': 'p-score' },
    h('h3', { id: 'p-score' }, 'What your score is made of'),
    h('ul', { class: 'meters' }, PARTS.filter(([k]) => typeof sc.components[k] === 'number').map(([k, name]) => {
      const v = Math.round(sc.components[k]), weak = sc.weakest === k;
      return h('li', {}, h('div', { class: 'row' }, h('span', {}, name, weak ? h('span', { class: 'pill bad' }, 'Weakest') : null), h('b', {}, `${v}`)),
        h('div', { class: 'gauge', role: 'img', 'aria-label': `${name}: ${v} out of 100` }, h('span', { style: `width:${Math.max(2, v)}%` })));
    })),
    h('p', { class: 'chart-source' }, `Each part is scored 0 to 100 from your last ${sc.sample?.videos ?? ''} videos.`),
    h('a', { class: 'button small quiet', href: '#/growth' }, 'See the fixes'));
}

/** The video table: every public video with how it did against this channel's usual result. */
function videoTable(videos, issues) {
  const meds = { true: median(videos.filter(v => v.is_short).map(v => v.view_count)) || 1, false: median(videos.filter(v => !v.is_short).map(v => v.view_count)) || 1 };
  const rows = videos.map(v => {
    const age = Math.max(1, (Date.now() - new Date(v.published_at).getTime()) / 86400000);
    return { ...v, perDay: v.view_count / age, x: v.view_count / meds[v.is_short], likeRate: v.view_count ? v.like_count / v.view_count : 0, problems: issues.get(v.id) || [] };
  });
  const COLS = [['title', 'Video', false], ['published_at', 'Published', true], ['view_count', 'Views', true], ['perDay', 'Views a day', true], ['x', 'Against your usual', true], ['likeRate', 'Likes per view', true], ['comment_count', 'Comments', true], ['fix', 'To fix', true]];
  let sort = 'published_at', dir = -1, kind = 'all', q = '', shown = 10;
  const body = h('tbody', {}), headRow = h('tr', {}), more = h('button', { class: 'button small quiet', type: 'button' }, 'Show more'), count = h('span', { class: 'count' });
  const val = (r, k) => (k === 'fix' ? r.problems.length : k === 'title' ? r.title.toLowerCase() : k === 'published_at' ? new Date(r.published_at).getTime() : r[k]);
  const xPill = x => h('span', { class: `pill ${x >= 3 ? 'good' : x >= 1.3 ? 'good' : x < 0.5 ? 'bad' : ''}` }, `${x >= 10 ? Math.round(x) : x.toFixed(1)}×`);
  function draw() {
    const list = rows.filter(r => (kind === 'all' || (kind === 'shorts') === r.is_short) && (!q || r.title.toLowerCase().includes(q)))
      .sort((a, b) => { const A = val(a, sort), B = val(b, sort); return (A < B ? -1 : A > B ? 1 : 0) * dir; });
    fill(headRow, COLS.map(([k, label, numeric]) => {
      const b = h('button', { type: 'button', class: 'sort' }, label, sort === k ? h('span', { 'aria-hidden': 'true' }, dir < 0 ? ' ↓' : ' ↑') : null);
      b.addEventListener('click', () => { if (sort === k) dir = -dir; else { sort = k; dir = k === 'title' ? 1 : -1; } draw(); });
      return h('th', { scope: 'col', class: numeric ? 'n' : null, 'aria-sort': sort === k ? (dir < 0 ? 'descending' : 'ascending') : null }, b);
    }));
    fill(body, list.slice(0, shown).map(r => h('tr', {},
      h('th', { scope: 'row', class: 'vid' }, r.thumbnail ? h('img', { src: r.thumbnail, alt: '', loading: 'lazy', width: 80, height: 45 }) : null,
        h('span', {}, h('a', { href: `https://www.youtube.com/watch?v=${enc(r.id)}`, target: '_blank', rel: 'noopener' }, r.title), r.is_short ? h('span', { class: 'pill' }, 'Short') : null)),
      h('td', { class: 'n' }, ago(r.published_at)),
      h('td', { class: 'n' }, num(r.view_count)),
      h('td', { class: 'n' }, r.perDay >= 10 ? num(Math.round(r.perDay)) : r.perDay.toFixed(1)),
      h('td', { class: 'n' }, xPill(r.x)),
      h('td', { class: 'n' }, pct(r.likeRate)),
      h('td', { class: 'n' }, num(r.comment_count)),
      h('td', { class: 'n' }, r.problems.length ? h('a', { href: '#/growth', title: r.problems.join(', ') }, `${r.problems.length} ${r.problems.length === 1 ? 'thing' : 'things'}`) : h('span', { class: 'ok' }, 'Nothing')))));
    if (!list.length) fill(body, h('tr', {}, h('td', { colspan: COLS.length }, 'No videos match.')));
    more.hidden = list.length <= shown;
    count.textContent = `Showing ${Math.min(shown, list.length)} of ${list.length}`;
  }
  more.addEventListener('click', () => { shown += 20; draw(); });
  const search = h('input', { type: 'text', placeholder: 'Find a video by title', 'aria-label': 'Find a video by title' });
  search.addEventListener('input', () => { q = search.value.trim().toLowerCase(); shown = 10; draw(); });
  const tabs = h('div', { class: 'seg', role: 'group', 'aria-label': 'Which videos' }, [['all', 'All'], ['long', 'Long videos'], ['shorts', 'Shorts']].map(([k, label]) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(k === kind) }, label);
    b.addEventListener('click', () => { kind = k; shown = 10; for (const x of tabs.children) x.setAttribute('aria-pressed', String(x === b)); draw(); });
    return b;
  }));
  draw();
  return h('section', { class: 'panel wide', 'aria-labelledby': 'p-videos' },
    h('div', { class: 'panel-head' }, h('h3', { id: 'p-videos' }, 'Your videos'), tabs, search),
    h('p', { class: 'chart-source' }, `"Against your usual" compares each video with the median of your ${videos.length} videos of the same kind (long ${num(Math.round(meds.false))} views, Shorts ${num(Math.round(meds.true))}). Sort by any column.`),
    h('div', { class: 'scroll' }, h('table', { class: 'grid' }, h('thead', {}, headRow), body)),
    h('div', { class: 'acts' }, more, count, h('a', { class: 'link', href: `/api/channels/${enc(state.channelId)}/export/videos.csv` }, 'Download as a spreadsheet')));
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** When this channel's own uploads did best, in the viewer's own time zone, as a week of three-hour blocks. */
function slotGrid(slots) {
  const cells = slots?.cells || [];
  if (!cells.length || (slots.sampleSize || 0) < 6) return h('section', { class: 'panel' }, h('h3', {}, 'When your uploads do best'), notice('This fills in once the channel has at least six public videos.'));
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 8 }, () => ({ n: 0, sum: 0 })));
  for (const c of cells) {
    const d = new Date(Date.UTC(2024, 0, 7 + c.dow, c.hourUTC)); // 7 Jan 2024 was a Sunday
    const g = grid[d.getDay()][Math.floor(d.getHours() / 3)]; g.n += c.n; g.sum += c.index * c.n;
  }
  // shade by where a square sits among this channel's own squares, so the best times stand out on any channel
  const seen = grid.flat().filter(g => g.n).map(g => g.sum / g.n).sort((a, b) => a - b);
  const step = v => { const below = seen.filter(x => x < v).length; return seen.length < 5 ? (v >= 1 ? 4 : 2) : 1 + Math.min(4, Math.floor((below / seen.length) * 5)); };
  const hourName = b => { const hh = b * 3; return new Date(2024, 0, 7, hh).toLocaleTimeString(undefined, { hour: 'numeric' }); };
  let best = null;
  grid.forEach((row, d) => row.forEach((g, b) => { if (g.n >= 2 && (!best || g.sum / g.n > best.v)) best = { v: g.sum / g.n, d, b, n: g.n }; }));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'your time zone';
  return h('section', { class: 'panel', 'aria-labelledby': 'p-slots' },
    h('h3', { id: 'p-slots' }, 'When your uploads do best'),
    best ? h('p', { class: 'chart-note' }, `Best so far: ${DAYS[best.d]} around ${hourName(best.b)}, about ${best.v.toFixed(1)}× your usual views a day (${best.n} uploads).`) : null,
    h('div', { class: 'scroll' }, h('table', { class: 'heat' },
      h('thead', {}, h('tr', {}, h('td', {}), Array.from({ length: 8 }, (_, b) => h('th', { scope: 'col' }, hourName(b))))),
      h('tbody', {}, grid.map((row, d) => h('tr', {}, h('th', { scope: 'row' }, DAYS[d]), row.map((g, b) => {
        if (!g.n) return h('td', { class: 'none', title: `${DAYS[d]} ${hourName(b)}: no uploads yet` }, h('span', { class: 'sr' }, 'No uploads'));
        const v = g.sum / g.n;
        return h('td', { class: `s${step(v)}`, title: `${DAYS[d]} ${hourName(b)}: ${v.toFixed(1)}× your usual, from ${g.n} ${g.n === 1 ? 'upload' : 'uploads'}` }, h('span', {}, `${v.toFixed(1)}×`));
      })))))),
    h('ul', { class: 'legend heatkey' }, h('li', {}, 'Lower'), [1, 2, 3, 4, 5].map(n => h('li', { class: `sw s${n}`, 'aria-hidden': 'true' })), h('li', {}, 'Higher'), h('li', { class: 'gap' }, h('span', { class: 'sw none', 'aria-hidden': 'true' }), 'No uploads yet')),
    h('p', { class: 'chart-source' }, `Views a day of your own ${slots.sampleSize} uploads by the time you published them, against your median. Times in ${zone}. A square from one upload is a hint, not a rule.`));
}

function todo(home) {
  const fixes = (home.fixes || []).slice(0, 4);
  const sig = home.ideaMaterial?.signals; const signals = (Array.isArray(sig) ? sig : Array.isArray(sig?.signals) ? sig.signals : []).slice(0, 4);
  return [
    h('section', { class: 'panel', 'aria-labelledby': 'p-fix' }, h('h3', { id: 'p-fix' }, 'Worth fixing'),
      fixes.length ? h('ul', { class: 'rows tight' }, fixes.map(f => h('li', {}, h('div', { class: 'row' }, h('span', {}, f.problem), h('b', {}, `${f.videosAffected} of ${f.of}`)), h('div', { class: 'gauge warn', role: 'img', 'aria-label': `${f.videosAffected} of ${f.of} videos` }, h('span', { style: `width:${Math.max(2, (f.videosAffected / Math.max(1, f.of)) * 100)}%` }))))) : h('p', { class: 'sub' }, 'Nothing stands out. Your titles, descriptions and tags are in order.'),
      fixes.length ? h('a', { class: 'button small', href: '#/growth' }, 'Fix them') : null),
    h('section', { class: 'panel', 'aria-labelledby': 'p-idea' }, h('h3', { id: 'p-idea' }, 'Idea material'),
      signals.length ? h('ul', { class: 'rows tight' }, signals.map(x => h('li', {}, h('div', { class: 'meta' }, sentenceCase(x.type) || 'Signal'), String(x.text).slice(0, 150)))) : h('p', { class: 'sub' }, 'Track a few competitors and this fills with their breakout videos and what viewers ask for.'),
      h('a', { class: 'button small quiet', href: '#/next' }, 'Research a topic')),
  ];
}

/** Draw the dashboard into `mount`. Each block loads by itself, so one slow or failed request never blanks the page. */
/** The channel read at the top of the home screen: what is happening, in sentences, and the one thing to do first. */
function briefPanel(got, days, home) {
  // one measure of "best video" everywhere: the server's ranking, the same one What should I make next uses
  const sig = home.ideaMaterial?.signals, list = Array.isArray(sig) ? sig : Array.isArray(sig?.signals) ? sig.signals : null;
  let best;
  if (list) {
    const w = list.find(x => /winner/i.test(x.type || '')), m = w && String(w.text).match(/^[“"](.+)[”"] — ([\d.]+)×/);
    const v = w && (got.videos || []).find(x => x.id === w.ref);
    best = m ? { title: m[1], x: Number(m[2]), views: v?.view_count, short: v?.is_short } : null;
  }
  const r = readChannel({ ...got, best, days });
  if (!r.headline && !r.lines.length && !r.first) return loading('Reading your channel…');
  return h('section', { class: 'read', 'aria-labelledby': 'read-h' },
    h('div', { class: 'read-text' },
      h('p', { class: 'kind', id: 'read-h' }, 'What is happening on your channel'),
      r.headline ? h('p', { class: 'headline' }, r.headline) : null,
      r.lines.length ? h('dl', { class: 'read-lines' }, r.lines.flatMap(l => [h('dt', { class: l.tone }, l.topic), h('dd', {}, l.text, l.href && l.href.startsWith('#/') ? ' ' : null, l.href && l.href.startsWith('#/') ? h('a', { class: 'link', href: l.href }, l.link || 'Open') : null)])) : null),
    r.first ? h('div', { class: 'read-first' },
      h('p', { class: 'kind' }, 'Do this first'), h('h3', {}, r.first.title), h('p', {}, r.first.why),
      h('a', { class: 'button', href: r.first.href }, r.first.label)) : null);
}

export function drawDashboard(home, mount) {
  const id = state.channelId || home.channel?.id;
  let days = Number(store.get('td_days')) || 28; if (!PERIODS.some(([d]) => d === days)) days = 28;
  const got = {}; // what has loaded so far; the channel read fills in as each piece arrives
  const slot = { read: h('div', { class: 'read-slot' }, loading('Reading your channel…')), kpi: h('div', { class: 'kpis' }, loading('Reading your numbers…')), trend: h('div', {}), videos: h('div', {}, loading()), traffic: h('div', {}), slots: h('div', {}) };
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Period' }, PERIODS.map(([d, label]) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(d === days) }, label);
    b.addEventListener('click', () => { days = d; store.set('td_days', String(d)); for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b)); period(); });
    return b;
  }));
  const asOf = h('span', { class: 'count' });
  fill(mount,
    h('div', { class: 'dash-head' }, h('h2', {}, 'Your channel'), seg, asOf),
    slot.read,
    h('h2', { class: 'evidence' }, 'The numbers behind it'),
    slot.kpi,
    h('div', { class: 'cols two-one' }, slot.trend, scorePanel(home)),
    slot.videos,
    h('div', { class: 'cols' }, slot.traffic, slot.slots),
    h('div', { class: 'cols' }, todo(home)));
  const here = () => mount.contains(slot.kpi);
  const read = () => { if (here()) fill(slot.read, briefPanel(got, days, home)); };
  const redraw = () => { for (const f of mount.querySelectorAll('figure.chart')) f.redraw?.(); };
  if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(() => (here() ? redraw() : ro.disconnect())); ro.observe(mount); }

  let turn = 0;
  function period() {
    const mine = ++turn, ok = () => here() && mine === turn;
    got.overview = null; got.traffic = null;
    const T = `Views each day over the last ${days} days`;
    if (!home.channel?.analyticsConnected) {
      fill(slot.kpi, publicKpis(home));
      fill(slot.trend, emptyCard(T, 'Daily numbers need YouTube Analytics access, which this channel has not granted. Sign in again and tick the analytics box to see them.'));
      fill(slot.traffic, emptyCard('Where your views come from', 'This also needs YouTube Analytics access.'));
      read();
      return;
    }
    api(`/api/analytics/${enc(id)}/overview?days=${days}`).then(o => {
      if (!ok()) return;
      fill(slot.kpi, kpis(o, days, home));
      got.overview = o; read();
      asOf.textContent = o.period?.endDate ? `Up to ${dayLabel(o.period.endDate)}. YouTube runs about three days behind.` : '';
      const daily = (o.daily || []).filter(d => d.day);
      if (!daily.length) return fill(slot.trend, emptyCard(T, 'YouTube has no daily numbers for this channel yet. New channels take a few days to show up.'));
      const total = daily.reduce((a, d) => a + (d.views || 0), 0);
      fill(slot.trend, card({ title: T, source: 'YouTube Analytics', note: `${num(total)} views, about ${num(Math.round(total / daily.length))} a day.`,
        table: { head: ['Day', 'Views', 'Hours watched', 'Subscribers gained', 'Subscribers lost'], rows: daily.map(d => [dayLabel(d.day), num(d.views), hours(d.estimatedMinutesWatched || 0), num(d.subscribersGained), num(d.subscribersLost)]) },
        draw: w => lineChart(w, { points: daily.map(d => ({ x: dayLabel(d.day), y: d.views || 0 })), label: 'Views a day', xTicks: dateTicks(daily.map(d => d.day)), height: 240 }) }));
      redraw();
    }).catch(e => { if (ok()) { fill(slot.kpi, publicKpis(home)); fill(slot.trend, errorCard(T, e)); } });

    const TT = `Where your views came from in the last ${days} days`;
    api(`/api/analytics/${enc(id)}/traffic?days=${days}`).then(t => {
      if (!ok()) return;
      got.traffic = t; read();
      const merged = new Map();
      for (const x of t.types || []) { const name = SOURCES[x.insightTrafficSourceType] || 'Other'; merged.set(name, (merged.get(name) || 0) + x.views); }
      const all = [...merged.values()].reduce((a, b) => a + b, 0);
      if (!all) return fill(slot.traffic, emptyCard(TT, 'No views were recorded in this period.'));
      const list = [...merged].sort((a, b) => b[1] - a[1]), top = list.slice(0, 6), rest = list.slice(6).reduce((a, x) => a + x[1], 0);
      if (rest) top.push(['Everything else', rest]);
      const terms = (t.searchTerms || []).slice(0, 5).map(x => x.insightTrafficSourceDetail).filter(Boolean);
      fill(slot.traffic, card({ title: TT, source: 'YouTube Analytics', note: terms.length ? `Top searches that found you: ${terms.join(', ')}.` : null,
        table: { head: ['Source', 'Views', 'Share'], rows: list.map(([n, v]) => [n, num(v), pct(v / all)]) },
        draw: w => barChart(w, { rows: top.map(([n, v]) => ({ name: n, value: v, show: `${short(v)} · ${pct(v / all)}`, detail: `${num(v)} views, ${pct(v / all)}` })), label: `${TT}. Largest: ${top[0][0]}, ${pct(top[0][1] / all)}.` }) }));
      redraw();
    }).catch(e => { if (ok()) fill(slot.traffic, errorCard(TT, e)); });
  }
  period();

  Promise.all([api(`/api/channels/${enc(id)}/videos?limit=500&sort=published_at&dir=desc`), api(`/api/channels/${enc(id)}/health`).catch(() => ({ issues: [] }))]).then(([v, health]) => {
    if (!here()) return;
    const issues = new Map((health.issues || []).map(i => [i.id, i.problems || []]));
    const list = (v.videos || []).filter(x => !x.is_live && x.published_at);
    got.videos = list; got.health = health; read();
    fill(slot.videos, list.length ? videoTable(list, issues) : notice('No public videos yet.'));
  }).catch(e => { if (here()) fill(slot.videos, problem(e)); });
  if (home.channel?.analyticsConnected) api(`/api/analytics/${enc(id)}/fix-results`).then(r => { got.results = r.results; read(); }).catch(() => { /* the read stands without it */ });
  api(`/api/channels/${enc(id)}/publish-slots`).then(p => { if (here()) fill(slot.slots, slotGrid(p)); }).catch(e => { if (here()) fill(slot.slots, problem(e)); });
}
