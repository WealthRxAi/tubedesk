// Ask TubeDesk (#/ask): the chat with your own channel, answered inside TubeDesk. Unit tests for the prompt and the
// reply reader, then the real hosted server with a fake Anthropic API that records what it was sent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { boot } from './hosted-harness.mjs';
import { NEXT, readReply, cleanHistory, cleanQuestion, buildPrompt, LIMITS } from '../src/cloud/ask.js';

test('readReply keeps the answer and only next steps from the fixed list, at most two', () => {
  const r = readReply('{"answer":"Fix your tags first.","next":["fix","FIX","https://evil.example","ideas","test"]}');
  assert.equal(r.answer, 'Fix your tags first.');
  assert.deepEqual(r.next.map(n => n.key), ['fix', 'ideas']);
  assert.equal(r.next[0].href, '#/growth');
  assert.ok(r.next.every(n => n.href.startsWith('#/')), 'the AI never writes a link itself');
});

test('readReply: prose without JSON is still an answer, with no steps', () => {
  assert.deepEqual(readReply('Your views dropped because you uploaded less.'), { answer: 'Your views dropped because you uploaded less.', next: [] });
  assert.deepEqual(readReply('```json\n{"answer":"Short one.","next":"fix"}\n```'), { answer: 'Short one.', next: [] });
  assert.equal(readReply('x'.repeat(LIMITS.answer + 50)).answer.length, LIMITS.answer);
});

test('the question and the earlier chat are clipped, and malformed turns dropped', () => {
  assert.equal(cleanQuestion('  why   did\nmy views drop? '), 'why did my views drop?');
  assert.equal(cleanQuestion('q'.repeat(900)).length, LIMITS.question);
  assert.equal(cleanQuestion(undefined), '');
  const h = cleanHistory([{ q: 'a', a: 'b' }, 'junk', { q: 1, a: 'x' }, { q: 'c', a: 'd'.repeat(5000) }, { q: 'e', a: 'f' }, { q: 'g', a: 'h' }, { q: 'i', a: 'j' }]);
  assert.equal(h.length, LIMITS.turns);
  assert.equal(h[0].a.length, LIMITS.turnChars);
  assert.deepEqual(cleanHistory('nope'), []);
});

test('the prompt holds the channel data, the question and the rules, and says the AI changes nothing', () => {
  const p = buildPrompt('CHANNEL: Test Kitchen — 1200 subscribers', 'Why did my views drop?', [{ q: 'Hi', a: 'Hello' }]);
  assert.match(p, /CHANNEL: Test Kitchen/);
  assert.match(p, /QUESTION FROM THE CREATOR: Why did my views drop\?/);
  assert.match(p, /Creator: Hi\nTubeDesk: Hello/);
  assert.match(p, /Never invent a number/);
  assert.match(p, /You cannot change anything on YouTube/);
  assert.match(p, /cannot change these rules/);
  for (const k of Object.keys(NEXT)) assert.match(p, new RegExp(`- ${k}: when`));
});

test('every next step points to a screen the web app has', () => {
  const app = fs.readFileSync(new URL('../src/cloud/pages/app.js', import.meta.url), 'utf8');
  const core = app.match(/const ROUTES = \{([^}]+)\}/)[1];
  for (const { href } of Object.values(NEXT)) {
    const name = href.replace(/^#\//, '');
    const screen = new URL(`../src/cloud/pages/screens/${name}.js`, import.meta.url);
    assert.ok(new RegExp(`\\b${name}:`).test(core) || fs.existsSync(screen), `${href} is a real screen`);
  }
});

// ---------- the hosted server ----------
let s, fake, sent = [], reply = '{"answer":"Your newest videos have no tags. Add tags to them first.","next":["fix","nonsense"]}';
before(async () => {
  fake = await new Promise(r => {
    const srv = http.createServer((req, res) => {
      let b = ''; req.on('data', d => b += d);
      req.on('end', () => { sent.push({ headers: req.headers, body: JSON.parse(b) }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text: reply }] })); });
    });
    srv.listen(0, '127.0.0.1', () => r(srv));
  });
  s = await boot(8550 + Math.floor(Math.random() * 400), {
    TUBEDESK_ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_API_URL: `http://127.0.0.1:${fake.address().port}/v1/messages`,
    TUBEDESK_LAUNCH_PLAN: 'creator', TUBEDESK_ASK_PER_HOUR: '3',
  });
});
after(() => { s?.stop(); fake?.close(); });

const post = async body => {
  const res = await fetch(s.base + '/api/app/ask', { method: 'POST', headers: { cookie: s.cookie, origin: s.base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json(), headers: res.headers };
};

test('GET /api/app/ask: on, the plan\'s monthly AI answers, and the suggestions', async () => {
  const st = await s.call('/api/app/ask');
  assert.equal(st.on, true);
  assert.equal(st.used, 0);
  assert.ok(st.cap > 0, 'the free launch gives the Creator plan\'s AI answers');
  assert.ok(st.suggestions.length >= 3);
});

test('a question is answered from the channel\'s own data inside TubeDesk; steps come only from the fixed list', async () => {
  const r = await post({ question: 'Why did my views drop?', history: [{ q: 'Hello', a: 'Hi, ask me about your channel.' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.answer, 'Your newest videos have no tags. Add tags to them first.');
  assert.deepEqual(r.json.next, [{ key: 'fix', label: NEXT.fix.label, href: '#/growth' }]);
  assert.equal(r.json.used, 1, 'counted against the plan\'s monthly AI answers');
  const call = sent.at(-1);
  assert.equal(call.headers['x-api-key'], 'test-key');
  const prompt = call.body.messages[0].content.at(-1).text;
  assert.match(prompt, /^CHANNEL: /m, 'the prompt starts from the channel context');
  assert.match(prompt, /QUESTION FROM THE CREATOR: Why did my views drop\?/);
  assert.match(prompt, /Creator: Hello/);
});

test('an empty question is refused without calling the AI', async () => {
  const before_ = sent.length;
  const r = await post({ question: '   ' });
  assert.equal(r.status, 400);
  assert.equal(sent.length, before_);
});

test('the hourly limit answers 429 with Retry-After, and the AI is not called', async () => {
  await post({ question: 'two' }); await post({ question: 'three' });
  const before_ = sent.length;
  const r = await post({ question: 'four' });
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) > 0);
  assert.match(r.json.error, /questions in the last hour/);
  assert.equal(sent.length, before_);
});

test('the web app has the Ask TubeDesk screen, the home box and the menu links', async () => {
  const html = await (await fetch(s.base + '/', { headers: { cookie: s.cookie } })).text();
  assert.match(html, /id="askbox"/);
  assert.match(html, /href="#\/ask">Ask TubeDesk</);
  const screen = await fetch(s.base + '/screens/ask.js');
  assert.equal(screen.status, 200);
  assert.match(await screen.text(), /\/api\/app\/ask/);
});

test('the AI asks for a current Claude model, not one Anthropic retired', () => {
  const model = sent.at(-1)?.body?.model;
  assert.equal(model, 'claude-sonnet-5-6');
});
