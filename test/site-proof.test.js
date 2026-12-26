// The public site shows a result or a quote only when it is complete, agreed to and large enough to mean something,
// and the founding-price countdown is on every page and hides itself once the day has come.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { usableResults, usableQuotes, resultsSection, quotesSection, heroResult, sampleSection, verdictExamples, caseCard, lift } from '../scripts/site-proof.mjs';

const DOCS = path.join(import.meta.dirname, '..', 'docs');
const good = { channel: 'A Channel', permission: true, source: 'TubeDesk, Did it work?', day: '2026-12-13', what: 'new titles on 9 videos', days: 7, before: 120, after: 216, restBefore: 4000, restAfter: 4200 };

test('a result is shown only with permission, a source and enough views', () => {
  assert.equal(usableResults({ results: [good] }).length, 1);
  for (const bad of [{ permission: false }, { source: '' }, { before: 0 }, { before: 10, after: 12 }, { days: 5 }, { day: 'last week' }, { after: undefined }])
    assert.equal(usableResults({ results: [{ ...good, ...bad }] }).length, 0, JSON.stringify(bad));
  assert.equal(resultsSection({ results: [] }), '');
  assert.equal(resultsSection({}), '');
});

test('a result card gives the change, the rest of the channel and both view counts', () => {
  const { own, rest } = lift(good);
  assert.equal(Math.round(own * 100), 80); assert.equal(Math.round(rest * 100), 5);
  const html = resultsSection({ results: [good] });
  for (const s of ['+80%', 'The rest of the channel: +5%', '>120<', '>216<', 'A Channel', 'December 13, 2026']) assert.ok(html.includes(s), s);
});

test('a result that fell is shown as a fall, and never becomes the headline', () => {
  const down = { ...good, after: 60 };
  assert.ok(resultsSection({ results: [down] }).includes('&minus;50%'));
  assert.equal(heroResult({ results: [down] }), null);
  assert.equal(heroResult({ results: [{ ...good, after: 130 }] }), null, 'a rise the whole channel shared is not a headline');
  assert.match(heroResult({ results: [good] }), /\+80% views/);
});

test('quotes need permission and a name; text is escaped', () => {
  assert.equal(quotesSection({ quotes: [{ text: 'Good', name: 'Sam' }] }), '');
  assert.equal(usableQuotes({ quotes: [{ text: 'Good', name: 'Sam', permission: true, source: 'email' }] }).length, 1);
  assert.ok(quotesSection({ quotes: [{ text: '<b>Good</b>', name: 'Sam', permission: true, source: 'email' }] }).includes('&lt;b&gt;Good'));
});

test('with no real results the home page shows one sample, labelled as a sample, and no quotes', () => {
  const home = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8');
  const data = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'site-proof.json'), 'utf8'));
  if (usableResults(data).length) { assert.ok(!home.includes('not customers\' results')); return; }
  assert.ok(home.includes(sampleSection().trim().split('\n')[0].trim()));
  assert.match(home, /These are examples from a sample channel, not customers' results\./);
  assert.ok(!home.includes('id="said"'));
});

test('every page carries the founding-price bar; home and pricing have the countdown', () => {
  for (const f of fs.readdirSync(DOCS).filter(f => f.endsWith('.html') && !['404.html', 'tiktok-callback.html'].includes(f) && !f.startsWith('google'))) {
    const html = fs.readFileSync(path.join(DOCS, f), 'utf8');
    assert.equal((html.match(/class="fbar"/g) || []).length, 1, `${f}: one bar`);
    assert.equal((html.match(/src="founding\.js"/g) || []).length, 1, `${f}: countdown script once`);
  }
  for (const f of ['index.html', 'pricing.html']) assert.match(fs.readFileSync(path.join(DOCS, f), 'utf8'), /data-clock/, f);
});

test('the countdown counts to the start of January 12 in New York and removes itself afterwards', () => {
  const run = now => {
    const mk = () => ({ hidden: false, textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelector() { return null; } });
    const bar = mk(), left = mk(), units = { d: mk(), h: mk(), m: mk(), s: mk() };
    const clock = { ...mk(), hidden: true, querySelector: q => units[q.match(/data-u="(\w)"/)[1]] };
    const document = { querySelectorAll: q => (q === '[data-founding]' ? [bar] : q === '[data-left]' ? [left] : q === '[data-clock]' ? [clock] : []) };
    class D extends Date { static now() { return now; } }
    vm.runInNewContext(fs.readFileSync(path.join(DOCS, 'founding.js'), 'utf8'), { document, Date: D, setInterval: () => 1, clearInterval() {} });
    return { bar, left, clock, units };
  };
  const a = run(Date.parse('2026-12-21T05:00:00Z'));
  assert.equal(a.left.textContent, 'Ends January 12, in 22 days.'); assert.equal(a.units.d.textContent, 22); assert.equal(a.clock.hidden, false); assert.equal(a.bar.hidden, false);
  const b = run(Date.parse('2027-01-11T23:30:00-05:00'));
  assert.equal(b.left.textContent, 'Ends tonight, in 0h 30m.');
  assert.equal(run(Date.parse('2027-01-12T00:00:00-05:00')).bar.hidden, true);
});

test('example verdict cards are labelled as examples and cover a rise, no difference and a fall', () => {
  const html = verdictExamples();
  assert.equal(html.match(/Example, sample channel/g).length, 3);
  for (const t of ['It worked', 'No clear difference', 'It got worse', '+80%', '+4%', '&minus;18%']) assert.ok(html.includes(t), t);
  assert.ok(sampleSection().includes("not customers' results"));
  assert.ok(caseCard({ what: 'x', days: 7, before: 100, after: 150 }, 'Real').includes('+50%'));
});

test('home makes no claim that AI apps read YouTube data, shows demo steps and the promise under the headline', () => {
  const home = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8');
  assert.ok(!home.includes('id="mcp-url"'), 'no connector call to action on the home page');
  assert.ok(!/ChatGPT or Claude plan you already/.test(home));
  assert.equal(home.match(/class="chap"[\s\S]*?<\/ol>/)[0].match(/data-t="/g).length, 6);
  for (const t of ['Nothing changes until you approve it', 'One click to undo']) assert.ok(home.includes(t), t);
  for (const f of ['research', 'optimize', 'create', 'compare', 'features']) assert.ok(fs.readFileSync(path.join(DOCS, f + '.html'), 'utf8').includes('keep Creator at $6'), f);
});

test('the demo starts muted and offers its sound', () => {
  const home = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8');
  assert.match(home, /<video [^>]*\bmuted\b/); assert.match(home, /class="snd">Play with sound</); assert.ok(!home.includes('No sound'));
});
