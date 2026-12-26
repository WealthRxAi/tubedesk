// Real results and real quotes for the public site. Everything shown comes from scripts/site-proof.json.
// Nothing is shown from an entry unless it names where the numbers came from and says the owner agreed, so a
// half-filled entry can never reach the site, and with no entries the sections are simply not there.
//
// A result is one day of fixes on one channel, with the numbers TubeDesk's own "Did it work?" screen gave:
//   { "channel": "The Unseen Map", "permission": true, "source": "TubeDesk, Did it work?, read 2026-12-23",
//     "day": "2026-12-13", "what": "new titles on 9 videos", "days": 7,
//     "before": 120, "after": 216, "restBefore": 4000, "restAfter": 4200,
//     "titles": [["Short 31 FINAL", "Nafs Does Not Just Mean Ego"]] }
// A quote: { "text": "...", "name": "...", "channel": "...", "permission": true, "source": "email, 2027-01-03" }
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = n => Number(n).toLocaleString('en-US');
const isNum = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const MIN_VIEWS = 30; // the app's own rule: below this, before and after together, a difference is noise

/** Entries that are complete, agreed to and large enough to mean something. */
export const usableResults = (data = {}) => (data.results || []).filter(r => r && r.permission === true && r.source && r.channel && r.what
  && /^\d{4}-\d{2}-\d{2}$/.test(r.day || '') && isNum(r.before) && isNum(r.after) && r.before > 0 && r.before + r.after >= MIN_VIEWS && r.days >= 7);
export const usableQuotes = (data = {}) => (data.quotes || []).filter(q => q && q.permission === true && q.source && q.text && q.name);

/** The change in the changed videos, and in the rest of the channel when it is known. */
export function lift(r) {
  const own = (r.after - r.before) / r.before;
  const rest = isNum(r.restBefore) && isNum(r.restAfter) && r.restBefore >= MIN_VIEWS ? (r.restAfter - r.restBefore) / r.restBefore : null;
  return { own, rest };
}
const pct = v => `${v > 0 ? '+' : v < 0 ? '&minus;' : ''}${Math.round(Math.abs(v) * 100)}%`;
const longDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function resultCard(r, sample = false) {
  const { own, rest } = lift(r);
  const top = Math.max(r.before, r.after) || 1;
  const bar = (label, v, cls) => `<div class="rs-bar"><span>${label}</span><i class="${cls}" style="width:${Math.max(4, Math.round(v / top * 100))}%"></i><b>${num(v)}</b></div>`;
  const titles = (r.titles || []).slice(0, 3).map(([a, b]) => `<div><s>${esc(a)}</s><b>${esc(b)}</b></div>`).join('');
  return `<article class="rs${own > 0 ? '' : ' flat'}">
        <p class="rs-big">${pct(own)}</p>
        <p class="rs-say">views on the changed videos${rest === null ? '' : `. The rest of the channel: ${pct(rest)}`}.</p>
        <div class="rs-bars" role="img" aria-label="${num(r.before)} views in the ${r.days} days before, ${num(r.after)} in the ${r.days} days after">${bar(`${r.days} days before`, r.before, 'b')}${bar(`${r.days} days after`, r.after, 'a')}</div>
        ${titles ? `<div class="m-swap rs-swap">${titles}</div>` : ''}
        <p class="rs-src">${sample ? `<b>Sample channel.</b> ${esc(r.what)}` : `<b>${esc(r.channel)}</b> &middot; ${esc(r.what)} on ${longDay(r.day)}`}</p>
      </article>`;
}

/** The home page section of real results, or '' when there are none yet. */
export function resultsSection(data) {
  const rs = usableResults(data);
  if (!rs.length) return '';
  return `  <section class="ap-sec" id="results">
    <div class="ap-head"><h2>Real channels. Real numbers.</h2></div>
    <div class="rs-row">
      ${rs.map(resultCard).join('\n      ')}
    </div>
    <p class="ap-note left">Each card is one day of fixes on a real channel, shown with the owner's permission, good or bad. Views are the channel's own YouTube Analytics numbers for the same number of days before and after the change. Other things move views too, which is why the rest of the channel is shown beside it.</p>
  </section>
`;
}

/** The best real result for the top of the home page, or null. Only a result that beat the rest of the channel qualifies. */
export function heroResult(data) {
  const best = usableResults(data).map(r => ({ r, ...lift(r) })).filter(x => x.own - (x.rest ?? 0) >= 0.15).sort((a, b) => (b.own - (b.rest ?? 0)) - (a.own - (a.rest ?? 0)))[0];
  if (!best) return null;
  return `<a class="hero-proof" href="#results"><b>${pct(best.own)} views</b> on ${esc(best.r.what.replace(/^new titles on /, ''))} after one fix${best.rest === null ? '' : `, while the rest of the channel moved ${pct(best.rest)}`}. <span>${esc(best.r.channel)}, a real channel.</span></a>`;
}

/** What creators said, or '' when nobody has yet. */
export function quotesSection(data) {
  const qs = usableQuotes(data);
  if (!qs.length) return '';
  return `  <section class="ap-sec" id="said">
    <div class="ap-head"><h2>What creators say.</h2></div>
    <div class="qt-row">
      ${qs.map(q => `<figure class="qt"><blockquote>${esc(q.text)}</blockquote><figcaption><b>${esc(q.name)}</b>${q.channel ? ` &middot; ${esc(q.channel)}` : ''}</figcaption></figure>`).join('\n      ')}
    </div>
    <p class="ap-note left">Quoted with permission. Nobody is paid for a quote.</p>
  </section>
`;
}

/** Until there are real results: one sample, plainly labelled, that explains how the lift is worked out. */
export function sampleSection() {
  const r = { what: 'New titles on 9 Shorts that had file names as titles', days: 7, before: 120, after: 216, restBefore: 4000, restAfter: 4200,
    titles: [['Short 31 FINAL', 'Nafs Does Not Just Mean Ego'], ['Short 32 FINAL', 'Qalb Is Not an Energy Center']] };
  return `  <section class="ap-sec" id="results">
    <div class="ap-head"><h2>A week later, you see if it worked.</h2></div>
    <div class="rs-one">
      ${resultCard(r, true)}
      <div class="rs-why">
        <p><b>How to read it.</b> Nine videos got real titles. In the next 7 days they had 216 views, against 120 in the 7 days before: up 80%.</p>
        <p>Over the same days the rest of the channel went up 5%. So the fix gets credit for the difference, not the whole rise.</p>
        <p>If a fix does nothing, TubeDesk says "No clear difference." If it made things worse, it says that too, and one click puts the old titles back.</p>
      </div>
    </div>
    ${verdictExamples()}
    <p class="ap-note left">These are examples from a sample channel, not customers' results. Real results will replace them here as channels pass their first week.</p>
  </section>
`;
}

// The three verdicts the app's "Did it work?" screen can give, as examples. The same card is the case-study card:
// caseCard() below is what a real result uses once scripts/site-proof.json has one (see ops/launch/case-studies.md).
const VERDICTS = [
  { verdict: 'It worked', cls: 'up', what: 'New titles on 9 Shorts', days: 7, before: 120, after: 216, restBefore: 4000, restAfter: 4200, then: 'The new titles stay.' },
  { verdict: 'No clear difference', cls: 'same', what: 'Tags added to 24 videos', days: 7, before: 1510, after: 1570, restBefore: 4000, restAfter: 4200, then: 'Moved about as much as the rest of the channel, so the tags get no credit.' },
  { verdict: 'It got worse', cls: 'down', what: 'A new title on 1 video', days: 7, before: 340, after: 279, restBefore: 4000, restAfter: 4200, then: 'One click put the old title back.' },
];
/** One compact card: the verdict, the change beside the rest of the channel, and what happened next. */
export function caseCard(r, label) {
  const { own, rest } = lift(r);
  return `<article class="cs ${esc(r.cls || (own > 0 ? 'up' : 'down'))}">
        <p class="cs-v">${esc(r.verdict || (own > 0 ? 'It worked' : 'It got worse'))}</p>
        <p class="cs-n">${pct(own)}</p>
        <p class="cs-say">${num(r.before)} views in the ${r.days} days before, ${num(r.after)} after.${rest === null ? '' : ` Rest of the channel: ${pct(rest)}.`}</p>
        <p class="cs-what"><b>${esc(r.what)}.</b> ${esc(r.then || '')}</p>
        <p class="cs-src">${label}</p>
      </article>`;
}
export function verdictExamples() {
  return `<h3 class="cs-h">Three answers you can get. You are shown whichever one is true.</h3>
    <div class="cs-row">
      ${VERDICTS.map(v => caseCard(v, 'Example, sample channel')).join('\n      ')}
    </div>`;
}
