import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanScene, sceneText, trimScene, PANEL_TYPES } from '../src/services/diagramreel.js';
import { normalizeScript, diagramSpec, diagramTimeline } from '../src/services/igagent.js';

test('cleanScene keeps known panel types, short texts and known icons', () => {
  const s = cleanScene({ line: 'x', node: { title: 'Fact check agent today', sub: 'Every claim against its source today', icon: 'unicorn' }, panel: { type: 'list', title: 'Claims', items: ['one', { text: 'two', tag: 'num', hi: 1 }, null] } });
  assert.equal(s.node.icon, 'spark');
  assert.equal(s.node.title.split(' ').length <= 4, true);
  assert.deepEqual(s.panel.items, [{ text: 'one' }, { text: 'two', tag: 'num', hi: true }]);
  assert.equal(cleanScene({ panel: { type: 'weird' } }).panel.type, 'none');
  assert.equal(cleanScene({ panel: { type: 'list', items: [] } }).panel.type, 'none');
  assert.ok(PANEL_TYPES.includes('phone'));
});
test('chat messages are you/ai; sceneText collects all on-screen text', () => {
  const s = cleanScene({ node: { title: 'Prompt' }, panel: { type: 'chat', messages: [{ from: 'Claude', text: 'Here you go' }, { from: 'me', text: 'Check it' }] } });
  assert.deepEqual(s.panel.messages.map(m => m.from), ['ai', 'you']);
  assert.match(sceneText(s), /Here you go/);
});
test('trimScene shortens texts and lists', () => {
  const s = trimScene(cleanScene({ node: { title: 'A B C D', sub: 'one two three four five six' }, panel: { type: 'list', items: ['a b c d e f', 'b', 'c', 'd', 'e'] } }));
  assert.equal(s.panel.items.length, 3);
  assert.equal(s.panel.items[0].text, 'a b c d');
});
test('normalizeScript keeps diagram nodes, panels and the title', () => {
  const sc = normalizeScript({ title: ['My free', 'fact-check agent'], scenes: [1, 2, 3].map(i => ({ line: `Line ${i}.`, node: { title: `Step ${i}`, icon: 'doc' }, panel: { type: 'steps', items: ['a', 'b'] } })) });
  assert.deepEqual(sc.title, ['My free', 'fact-check agent']);
  assert.equal(sc.scenes[0].node.title, 'Step 1');
  assert.equal(sc.scenes[0].onScreen, 'Step 1');
  assert.equal(sc.scenes[2].panel.type, 'steps');
  const plain = normalizeScript({ scenes: [{ line: 'a', onScreen: 'A' }, { line: 'b' }, { line: 'c' }] });
  assert.equal(plain.scenes[0].node, undefined);
});
test('diagramSpec shifts voice timings; diagramTimeline mixes video, voice and hits', () => {
  const sc = normalizeScript({ scenes: [1, 2, 3].map(i => ({ line: `L${i}`, node: { title: `S${i}` }, panel: { type: 'none' } })) });
  const spec = diagramSpec({ sc, times: [{ start: 0, end: 2 }, { start: 2, end: 4 }, { start: 4, end: 6 }], words: [{ word: 'L1', start: 0, end: 0.5 }], groups: [{ text: 'L1', start: 0, end: 0.5 }], duration: 6, palette: { bg: '#000000' }, brand: 'SalStack.ai' });
  assert.equal(spec.times[0].start, 0); assert.equal(spec.times[1].start, 2.3); assert.equal(spec.voiceEnd, 6.3); assert.equal(spec.total, 8.9);
  assert.equal(spec.words[0].start, 0.3);
  const tl = diagramTimeline({ silent: '/x/s.mp4', voice: '/x/v.wav', spec, palette: { bg: '#000000' }, output: '/x/o.mp4' });
  assert.equal(tl.tracks[0].type, 'video'); assert.equal(tl.tracks[0].audio, false);
  assert.equal(tl.tracks[1].start, 0.3);
  assert.equal(tl.duration, 8.9);
});
test('a first scene without a node becomes the full-map intro; sections survive cleaning', () => {
  const sc = normalizeScript({ title: ['A', 'B'], scenes: [{ line: 'Here is the whole system.' }, ...[1, 2, 3].map(i => ({ line: `Step ${i}.`, node: { title: `S${i}`, section: i < 3 ? 'Research' : 'Publish' }, panel: { type: 'none' } }))] });
  assert.equal(sc.scenes[0].node, undefined);
  assert.equal(sc.scenes[1].node.section, 'Research');
  const spec = diagramSpec({ sc, times: [0, 1, 2, 3].map(i => ({ start: i * 2, end: i * 2 + 2 })), duration: 8, palette: {}, brand: 'x' });
  assert.equal(spec.intro, true);
  assert.equal(spec.scenes[0].node, null);
  assert.equal(spec.scenes[3].node.section, 'Publish');
});
