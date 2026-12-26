// Growth charts, drawn as inline SVG with DOM methods from the creator's own numbers. No chart library.
// Every chart has a sentence for a title, its source and fetch date, a text summary for screen readers (role=img
// with aria-label) and the same numbers as a table behind "Show the numbers".
import { h, fill, num, api, state, view, enc, notice, problem, loading, setTitle, loadHome } from '../ui.js';
import { readTrend } from '../brief.js';

const NS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}
export const short = n => { const a = Math.abs(n); return a >= 999500 ? `${+(n / 1e6).toFixed(1)}M` : a >= 1e4 ? `${Math.round(n / 1e3)}K` : a >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : a > 0 && a < 1 ? String(+n.toPrecision(2)) : String(Math.round(n * 10) / 10); };
export const dayLabel = d => new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const today = () => new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** Round axis steps: 3 to 5 lines ending at or above the largest value. */
export function ticks(max) {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4, pow = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(x => x >= raw);
  const out = []; for (let v = 0; v < max + step * 0.999; v += step) out.push(+v.toFixed(6));
  return out;
}
/** Axis labels for tick values: the chart's own format, with more decimals only when it would print two lines alike. */
export function tickLabels(ys, fmt = short) {
  const first = ys.map(v => fmt(v));
  if (new Set(first).size === first.length) return first;
  for (let d = 1; d <= 6; d++) { const next = ys.map(v => String(+v.toFixed(d))); if (new Set(next).size === next.length) return next; }
  return first;
}
/** Axis steps for counts that only come in whole numbers (views, subscribers): no 0.25 of a viewer. */
export const wholeTicks = max => { const t = ticks(max).filter(Number.isInteger); return t.length >= 2 ? t : [0, Math.max(1, Math.ceil(max))]; };
export const clip = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);

/** The frame every chart sits in. draw(width) returns { svg, summary } or null when there is nothing to plot. */
export function card({ title, source, table, draw, note, legend }) {
  const holder = h('div', { class: 'plot' });
  const fig = h('figure', { class: 'chart' },
    h('figcaption', {}, h('h3', {}, title)),
    legend ? h('ul', { class: 'legend' }, legend.map(([cls, text]) => h('li', {}, h('span', { class: `key ${cls}`, 'aria-hidden': 'true' }), text))) : null,
    holder,
    note ? h('p', { class: 'chart-note' }, note) : null,
    table ? h('details', { class: 'numbers' }, h('summary', {}, 'Show the numbers'), h('div', { class: 'scroll' }, h('table', {}, h('caption', {}, title), h('thead', {}, h('tr', {}, table.head.map(c => h('th', { scope: 'col' }, c)))), h('tbody', {}, table.rows.map(r => h('tr', {}, r.map((c, i) => (i ? h('td', {}, c) : h('th', { scope: 'row' }, c))))))))) : null,
    h('p', { class: 'chart-source' }, `Source: ${source}. Fetched ${today()}.`),
  );
  let last = 0;
  fig.redraw = () => { const w = Math.floor(holder.clientWidth); if (!w || w === last) return; last = w; fill(holder, draw(w)); };
  return fig;
}
export const emptyCard = (title, text) => h('figure', { class: 'chart' }, h('figcaption', {}, h('h3', {}, title)), notice(text));
export const errorCard = (title, e) => h('figure', { class: 'chart' }, h('figcaption', {}, h('h3', {}, title)), problem(e));

/** One line over time (or over the length of a video), with a readout that follows the pointer. */
export function lineChart(w, { points, label, fmt = short, xTicks, height = 200, yMax = null, rest: restText = null }) {
  const m = { l: 46, r: 14, t: 32, b: 28 }, pw = w - m.l - m.r, ph = height - m.t - m.b;
  const hi = yMax ?? Math.max(...points.map(p => p.y));
  const ys = points.every(p => Number.isInteger(p.y)) && fmt === short ? wholeTicks(hi) : ticks(hi), top = ys.at(-1);
  const x = i => m.l + (points.length > 1 ? (i / (points.length - 1)) * pw : pw / 2), y = v => m.t + ph - (v / top) * ph;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const peak = points.reduce((a, p) => (p.y > a.y ? p : a), points[0]);
  const cross = s('line', { class: 'cross', y1: m.t, y2: m.t + ph, visibility: 'hidden' });
  const dot = s('circle', { class: 'dot', r: 4.5, visibility: 'hidden' });
  const read = s('text', { class: 'readout', x: m.l, y: 14 }, restText || `${label}: highest ${fmt(peak.y)} (${peak.x})`);
  const rest = read.textContent;
  const hit = s('rect', { x: m.l, y: m.t, width: pw, height: ph, fill: 'transparent' });
  const move = ev => {
    const box = hit.getBoundingClientRect();
    const i = Math.max(0, Math.min(points.length - 1, Math.round(((ev.clientX - box.left) / box.width) * (points.length - 1))));
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(points[i].y)); dot.setAttribute('visibility', 'visible');
    read.textContent = `${points[i].x}: ${fmt(points[i].y)}`;
  };
  const leave = () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); read.textContent = rest; };
  hit.addEventListener('pointermove', move); hit.addEventListener('pointerdown', move); hit.addEventListener('pointerleave', leave);
  return s('svg', { width: w, height, viewBox: `0 0 ${w} ${height}`, role: 'img', 'aria-label': `${label}. Highest ${fmt(peak.y)} at ${peak.x}, last ${fmt(points.at(-1).y)} at ${points.at(-1).x}.` },
    tickLabels(ys, fmt).map((text, k) => { const v = ys[k]; return s('g', {}, s('line', { class: v ? 'grid' : 'base', x1: m.l, x2: m.l + pw, y1: y(v), y2: y(v) }), s('text', { class: 'tick', x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, text)); }),
    xTicks(w).map(([i, text, anchor]) => s('text', { class: 'tick', x: x(i), y: height - 8, 'text-anchor': anchor || 'middle' }, text)),
    s('path', { class: 'line', d }), cross, dot, read, hit);
}
/** Horizontal bars, one row each: the name above its bar, the value at the end. An optional marker line (the typical result). */
export function barChart(w, { rows, fmt = short, marker = null, label }) {
  const rowH = 46, m = { l: 2, r: 64, t: marker ? 26 : 6, b: 6 }, pw = w - m.l - m.r, height = m.t + rows.length * rowH + m.b;
  const top = Math.max(...rows.map(r => r.value), marker?.value || 0) || 1;
  const bw = v => Math.max(v > 0 ? 2 : 0, (v / top) * pw);
  const mx = marker ? m.l + (marker.value / top) * pw : 0;
  return s('svg', { width: w, height, viewBox: `0 0 ${w} ${height}`, role: 'img', 'aria-label': label },
    rows.map((r, i) => { const y0 = m.t + i * rowH; return s('g', {},
      s('text', { class: 'rowname', x: m.l, y: y0 + 15 }, clip(r.name, Math.max(18, Math.floor(w / 8.6)))),
      s('rect', { class: 'bar', x: m.l, y: y0 + 22, width: bw(r.value), height: 14, rx: 3 }, s('title', {}, `${r.name}: ${r.detail || fmt(r.value)}`)),
      s('text', { class: 'value', x: m.l + bw(r.value) + 6, y: y0 + 34 }, r.show || fmt(r.value))); }),
    marker ? s('g', {}, rows.map((_, i) => s('line', { class: 'marker', x1: mx, x2: mx, y1: m.t + i * rowH + 19, y2: m.t + i * rowH + 39 })), s('text', { class: 'tick', x: Math.min(mx, w - 4), y: 13, 'text-anchor': mx > w * 0.6 ? 'end' : 'start' }, marker.text)) : null);
}
/** Bars above and below a zero line, one pair per week: gained up, lost down. */
function upDownChart(w, { weeks, label }) {
  const height = 220, m = { l: 46, r: 14, t: 12, b: 28 }, pw = w - m.l - m.r, ph = height - m.t - m.b;
  const up = wholeTicks(Math.max(...weeks.map(k => k.gained), 1)), step = up[1] - up[0];
  const downN = Math.max(1, Math.ceil(Math.max(...weeks.map(k => k.lost)) / step));
  const topV = up.at(-1), botV = downN * step, y = v => m.t + ((topV - v) / (topV + botV)) * ph;
  const slot = pw / weeks.length, bw = Math.max(3, Math.min(26, slot - 4));
  const marks = [...up, ...Array.from({ length: downN }, (_, i) => -(i + 1) * step)];
  const every = Math.ceil(weeks.length / Math.max(2, Math.floor(pw / 90)));
  return s('svg', { width: w, height, viewBox: `0 0 ${w} ${height}`, role: 'img', 'aria-label': label },
    tickLabels(marks.map(Math.abs)).map((text, k) => { const v = marks[k]; return s('g', {}, s('line', { class: v ? 'grid' : 'base', x1: m.l, x2: m.l + pw, y1: y(v), y2: y(v) }), s('text', { class: 'tick', x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, text)); }),
    weeks.map((k, i) => { const x0 = m.l + i * slot + (slot - bw) / 2; return s('g', {},
      s('rect', { class: 'bar', x: x0, y: y(k.gained), width: bw, height: Math.max(0, y(0) - y(k.gained) - 1), rx: 2 }, s('title', {}, `Week of ${k.from}: ${num(k.gained)} gained`)),
      s('rect', { class: 'bar two', x: x0, y: y(0) + 1, width: bw, height: Math.max(0, y(-k.lost) - y(0) - 1), rx: 2 }, s('title', {}, `Week of ${k.from}: ${num(k.lost)} lost`)),
      i % every === 0 ? s('text', { class: 'tick', x: x0 + bw / 2, y: height - 8, 'text-anchor': i === 0 ? 'start' : 'middle' }, k.from) : null); }));
}

export const SOURCES = { YT_SEARCH: 'YouTube search', RELATED_VIDEO: 'Suggested next to other videos', SUBSCRIBER: 'Home and subscriptions feed', BROWSE: 'Home and subscriptions feed', EXT_URL: 'Other websites and apps', NO_LINK_OTHER: 'Direct links and unknown', PLAYLIST: 'Playlists', YT_CHANNEL: 'Channel pages', NOTIFICATION: 'Notifications', SHORTS: 'Shorts feed', END_SCREEN: 'End screens', ANNOTATION: 'Cards', YT_OTHER_PAGE: 'Other YouTube pages', ADVERTISING: 'Ads', HASHTAGS: 'Hashtag pages', YT_PLAYLIST_PAGE: 'Playlist pages', SOUND_PAGE: 'Sound pages', CAMPAIGN_CARD: 'Campaign cards', LIVE_REDIRECT: 'Live redirects' };
export const median = list => { const a = [...list].sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0; };
export const dateTicks = days => w => { const n = Math.max(2, Math.min(5, Math.floor(w / 130))); return Array.from({ length: n }, (_, k) => { const i = Math.round((k / (n - 1)) * (days.length - 1)); return [i, dayLabel(days[i]), k === 0 ? 'start' : k === n - 1 ? 'end' : 'middle']; }); };

export default async function showCharts() {
  setTitle('Growth charts');
  const id = state.channelId;
  // every chart here comes from YouTube Analytics: without that access, say so once instead of four errors
  const home = await loadHome().catch(() => null);
  if (home?.channel && !home.channel.analyticsConnected) {
    fill(view, h('section', { class: 'view charts' }, h('h2', {}, 'Growth charts'),
      notice('These charts are drawn from YouTube Analytics, which this channel has not shared with TubeDesk yet. Sign in again and tick the box for YouTube Analytics to see them.', 'warn', h('a', { class: 'button small', href: '/auth/google?add=1' }, 'Sign in again'))));
    return;
  }
  const slots = { daily: h('div', {}, loading('Reading 90 days of numbers…')), videos: h('div', {}, loading()), traffic: h('div', {}, loading()), retention: h('div', {}, loading()) };
  fill(view, h('section', { class: 'view charts' },
    h('h2', {}, 'Growth charts'),
    h('p', { class: 'sub' }, 'Each chart starts with what it shows, in a sentence. Move over a line to read a day; the numbers are in a table underneath.'),
    slots.daily, slots.videos, slots.traffic,
    h('h2', {}, 'Where viewers stop watching'), slots.retention,
    h('p', { class: 'sub' }, h('a', { href: '#/growth' }, 'Back to your channel report')),
  ));
  const here = () => view.contains(slots.daily);
  const redraw = () => { for (const f of view.querySelectorAll('figure.chart')) f.redraw?.(); };
  const put = (slot, ...cards) => { if (!here()) return; fill(slot, cards); redraw(); };
  if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(() => (here() ? redraw() : ro.disconnect())); ro.observe(view); }

  // 1 and 2: views, watch time, subscribers (one request)
  api(`/api/analytics/${enc(id)}/overview?days=90`).then(o => {
    const daily = (o.daily || []).filter(d => d.day);
    const T = ['Views each day over the last 90 days', 'Hours watched each day over the last 90 days', 'Subscribers gained and lost each week over the last 90 days'];
    if (!daily.length) return put(slots.daily, emptyCard(T[0], 'YouTube has no daily numbers for this channel yet. New channels take a few days to show up.'));
    const days = daily.map(d => d.day), sum = k => daily.reduce((a, d) => a + (Number(d[k]) || 0), 0);
    const weeks = [];
    for (let i = daily.length % 7; i < daily.length; i += 7) { /* whole weeks only, ending on the latest day */ const part = daily.slice(i, i + 7); weeks.push({ from: dayLabel(part[0].day), gained: part.reduce((a, d) => a + (d.subscribersGained || 0), 0), lost: part.reduce((a, d) => a + (d.subscribersLost || 0), 0) }); }
    const gained = sum('subscribersGained'), lost = sum('subscribersLost');
    const inMinutes = Math.max(...daily.map(d => Number(d.estimatedMinutesWatched) || 0)) < 60;
    put(slots.daily,
      card({ title: T[0], source: 'YouTube Analytics', note: `${readTrend(daily)} ${num(sum('views'))} views in total. YouTube's numbers run about three days behind.`.trim(),
        table: { head: ['Day', 'Views'], rows: daily.map(d => [dayLabel(d.day), num(d.views)]) },
        draw: w => lineChart(w, { label: 'Views a day', points: daily.map(d => ({ x: dayLabel(d.day), y: Number(d.views) || 0 })), xTicks: dateTicks(days) }) }),
      // a channel whose best day is under an hour reads in minutes, so the axis says 0, 10, 20 and not 0.1, 0.2, 0.3
      inMinutes
        ? card({ title: T[1].replace('Hours', 'Minutes'), source: 'YouTube Analytics', note: `${num(Math.round(sum('estimatedMinutesWatched')))} minutes in total.`,
          table: { head: ['Day', 'Minutes watched'], rows: daily.map(d => [dayLabel(d.day), num(Math.round(d.estimatedMinutesWatched || 0))]) },
          draw: w => lineChart(w, { label: 'Minutes watched a day', points: daily.map(d => ({ x: dayLabel(d.day), y: Math.round(Number(d.estimatedMinutesWatched) || 0) })), xTicks: dateTicks(days) }) })
        : card({ title: T[1], source: 'YouTube Analytics', note: `${num(Math.round(sum('estimatedMinutesWatched') / 60))} hours in total.`,
          table: { head: ['Day', 'Hours watched'], rows: daily.map(d => [dayLabel(d.day), num(Math.round((d.estimatedMinutesWatched || 0) / 6) / 10)]) },
          draw: w => lineChart(w, { label: 'Hours watched a day', points: daily.map(d => ({ x: dayLabel(d.day), y: (Number(d.estimatedMinutesWatched) || 0) / 60 })), xTicks: dateTicks(days) }) }),
      card({ title: T[2], source: 'YouTube Analytics', legend: [['', 'Gained'], ['two', 'Lost']], note: `${num(gained)} gained and ${num(lost)} lost: ${gained - lost >= 0 ? 'up' : 'down'} ${num(Math.abs(gained - lost))} overall.`,
        table: { head: ['Week of', 'Gained', 'Lost', 'Net'], rows: weeks.map(k => [k.from, num(k.gained), num(k.lost), num(k.gained - k.lost)]) },
        draw: w => upDownChart(w, { weeks, label: `Subscribers by week, whole weeks only. ${num(gained)} gained and ${num(lost)} lost over 90 days. Best week: ${weeks.reduce((a, k) => (k.gained - k.lost > a.gained - a.lost ? k : a)).from}.` }) }),
    );
  }).catch(e => put(slots.daily, errorCard('Views, watch time and subscribers over the last 90 days', e)));

  // 3: recent videos against the typical video
  api(`/api/channels/${enc(id)}/videos?limit=60&sort=published_at&dir=desc`).then(r => {
    const T = 'Views on your 10 newest videos against your typical video';
    const vids = (r.videos || []).filter(v => !v.is_live);
    if (vids.length < 3) return put(slots.videos, emptyCard(T, 'This needs at least three videos on the channel.'));
    const long = vids.filter(v => !v.is_short), pool = long.length >= 3 ? long : vids;
    const med = median(pool.map(v => v.view_count || 0)), recent = pool.slice(0, 10);
    const rel = v => (med ? `${(v.view_count / med).toFixed(1)} times typical` : '');
    put(slots.videos, card({ title: T, source: 'YouTube public data',
      note: `Typical means the middle result (median) of your last ${pool.length} ${pool === long ? 'long videos' : 'videos'}: ${num(Math.round(med))} views. Newer videos are still collecting views.`,
      table: { head: ['Video', 'Published', 'Views', 'Against typical'], rows: recent.map(v => [v.title, dayLabel(String(v.published_at).slice(0, 10)), num(v.view_count), rel(v)]) },
      draw: w => barChart(w, { rows: recent.map(v => ({ name: v.title, value: v.view_count || 0, detail: `${num(v.view_count)} views, ${rel(v)}` })), marker: { value: med, text: `Typical: ${short(med)}` },
        label: `Views on the 10 newest videos. Typical is ${num(Math.round(med))}. ${recent.filter(v => v.view_count > med).length} of ${recent.length} are above it. Highest: ${clip(recent.reduce((a, v) => (v.view_count > a.view_count ? v : a)).title, 60)}.` }) }));
  }).catch(e => put(slots.videos, errorCard('Your newest videos against your typical video', e)));

  // 4: traffic sources
  api(`/api/analytics/${enc(id)}/traffic?days=90`).then(t => {
    const T = 'Where your views came from over the last 90 days';
    const by = new Map();
    for (const x of t.types || []) { const name = SOURCES[x.insightTrafficSourceType] || 'Other places on YouTube'; by.set(name, (by.get(name) || 0) + (Number(x.views) || 0)); }
    let rows = [...by].map(([name, value]) => ({ name, value })).filter(r => r.value > 0).sort((a, b) => b.value - a.value);
    if (!rows.length) return put(slots.traffic, emptyCard(T, 'YouTube has no traffic numbers for this channel yet.'));
    if (rows.length > 7) rows = [...rows.slice(0, 6), { name: 'Everything else', value: rows.slice(6).reduce((a, r) => a + r.value, 0) }];
    const total = rows.reduce((a, r) => a + r.value, 0), pct = v => `${Math.round((v / total) * 100)}%`;
    put(slots.traffic, card({ title: T, source: 'YouTube Analytics',
      table: { head: ['Source', 'Views', 'Share'], rows: rows.map(r => [r.name, num(r.value), pct(r.value)]) },
      draw: w => barChart(w, { rows: rows.map(r => ({ ...r, show: `${pct(r.value)}`, detail: `${num(r.value)} views, ${pct(r.value)}` })), label: `Views by source. ${rows.slice(0, 3).map(r => `${r.name} ${pct(r.value)}`).join(', ')}.` }) }));
  }).catch(e => put(slots.traffic, errorCard('Where your views came from over the last 90 days', e)));

  // 5: retention of the three most-watched long videos
  api(`/api/analytics/${enc(id)}/top?days=90`).then(async top => {
    const picks = (top || []).filter(v => v.video && !v.is_short).slice(0, 3);
    if (!picks.length) return put(slots.retention, notice('YouTube has no watch numbers for your videos in the last 90 days yet.'));
    const cards = await Promise.all(picks.map(async v => {
      const name = v.title || 'Video', T = `How much of "${clip(name, 60)}" viewers watched`;
      try {
        const r = await api(`/api/analytics/${enc(id)}/retention/${enc(v.video)}`);
        const curve = (r.curve || []).filter(p => Number.isFinite(p.elapsedVideoTimeRatio) && Number.isFinite(p.audienceWatchRatio));
        if (curve.length < 5) return emptyCard(T, 'YouTube has not published a retention curve for this video yet.');
        const pts = curve.map(p => ({ x: `${Math.round(p.elapsedVideoTimeRatio * 100)}% through`, y: p.audienceWatchRatio * 100 }));
        const at = f => curve.reduce((a, p) => (Math.abs(p.elapsedVideoTimeRatio - f) < Math.abs(a.elapsedVideoTimeRatio - f) ? p : a)).audienceWatchRatio * 100;
        const pc = n => `${Math.round(n)}%`;
        return card({ title: T, source: 'YouTube Analytics', note: `${pc(at(0.3))} are still watching 30% of the way in, ${pc(at(0.5))} at the halfway point.`,
          table: { head: ['Point in the video', 'Still watching'], rows: curve.filter((_, i) => i % 5 === 0).map(p => [`${Math.round(p.elapsedVideoTimeRatio * 100)}%`, pc(p.audienceWatchRatio * 100)]) },
          draw: w => lineChart(w, { label: 'Viewers still watching', rest: `Viewers still watching: ${pc(at(0.5))} at halfway`, height: 180, fmt: pc, yMax: Math.max(100, ...pts.map(p => p.y)), points: pts,
            xTicks: () => [[0, 'Start', 'start'], [Math.round((pts.length - 1) / 2), 'Halfway', 'middle'], [pts.length - 1, 'End', 'end']] }) });
      } catch (e) { return errorCard(T, e); }
    }));
    put(slots.retention, ...cards);
  }).catch(e => put(slots.retention, problem(e)));
}
