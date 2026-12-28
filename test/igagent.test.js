// Instagram agent: the whole loop with Instagram, the AI, the voice and the renderer replaced by fakes, plus a real
// ffmpeg render of the reel timeline when ffmpeg is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-igagent-'));
process.env.TUBEDESK_DATA_DIR = dir;
const { db, setSetting } = await import('../src/db.js');
const accounts = await import('../src/services/accounts.js');
const agent = await import('../src/services/igagent.js');
const ren = await import('../src/services/render.js');
await import('../src/services/clips.js'); // publish_queue
const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find(f => fs.existsSync(f));

setSetting('timezone', 'America/New_York');
// two rows for the same Instagram account (as happens when it is connected twice) + a second brand
accounts.upsert('instagram', { accountId: '1784100', username: 'salstack.ai', token: 'tok-a'.repeat(5) });
accounts.upsert('instagram', { accountId: '2924900', username: 'salstack.ai', token: 'tok-a'.repeat(5) });
accounts.upsert('instagram', { accountId: '1784200', username: 'wealthrx.ai', token: 'tok-b'.repeat(5) });
db.prepare("INSERT INTO channels (id, title, kind) VALUES ('UC1', 'SalStack Labs', 'owned')").run();
accounts.link('instagram', '2924900', 'UC1');

// the account's earlier reels: usual views 1,000
await import('../src/services/igwatch.js');
const ins = db.prepare("INSERT INTO ig_media (id, ig_user_id, caption, media_type, product_type, published_at, views) VALUES (?, ?, ?, 'VIDEO', 'REELS', ?, ?)");
[800, 900, 1000, 1100, 1200].forEach((v, i) => ins.run(`old${i}`, '2924900', `old reel ${i}`, new Date(Date.now() - (20 + i) * 86400e3).toISOString(), v));

const SCENES = [
  { line: 'Most people use AI agents wrong.', onScreen: 'AI agents', visual: 'a robot at a desk' },
  { line: 'They give one agent every job.', onScreen: 'One agent, every job', visual: 'an overloaded robot' },
  { line: 'Split the work into small agents instead.', onScreen: 'Split the work', visual: 'several small robots' },
  { line: 'Each one checks the last one.', onScreen: 'Each checks the last', visual: 'robots passing a baton' },
  { line: 'Which job would you hand off first?', onScreen: 'Your first handoff?', visual: 'a question mark' },
];
let factChecks = 0, failFacts = 0;
const asks = [];
const fakeAsk = async (feature, prompt, opts = {}) => {
  asks.push({ feature, prompt, opts });
  switch (feature) {
    case 'igagent_profile': return { niche: 'AI agents for builders', audience: 'non-coders who build with AI', voice: 'direct, practical', style: 'flat illustration', keywords: ['ai agents', 'claude code'], watch: ['someone'], palette: { bg: '#111111', accent: '#ff5500', text: '#ffffff', muted: '#888888' } };
    case 'igagent_strategy': return { topic: 'Split one agent into many', angle: 'smaller agents fail less', hookShape: 'mistake hook', hook: 'Most people use AI agents wrong.', why: 'mistake hooks win here', useHookId: null };
    case 'igagent_script': return { scenes: SCENES, headline: 'Agents done right' };
    case 'igagent_factcheck': factChecks++; return failFacts-- > 0 ? { ok: false, claims: [{ claim: 'x', kind: 'fact', verdict: 'unsure' }, { claim: 'a skit event', kind: 'story', verdict: 'unsure' }], scenes: null } : { ok: true, claims: [{ claim: 'small agents are easier to check', verdict: 'true' }], scenes: null };
    case 'igagent_framecheck': return { ok: true, problems: [] };
    case 'igagent_caption': return { cover: 1, caption: 'Stop giving one agent every job.\n\nSmall agents are easier to check.\n\nWhich job would you hand off first?\n\n#aiagents #claude' };
    case 'igagent_hooks': return { hooks: ['Your AI agent is doing too much.', 'One agent, ten jobs, zero quality?', 'I split my agent in five. Here is why.'] };
    case 'igagent_lesson': return { lesson: 'Question hooks beat list hooks for this audience.' };
    case 'igagent_replies': return { replies: JSON.parse(prompt.match(/Comments \(JSON\): (\[.*\])/)[1]).map(c => ({ id: c.id, reply: /spam|follow me/i.test(c.comment) ? null : `Thanks ${c.from} — start with the boring job.`, reason: 'spam' })) };
    default: throw new Error('unexpected AI call ' + feature);
  }
};
const queued = [];
const spoken = [];
agent._setDeps({
  ask: fakeAsk, aiProvider: () => 'claude-cli', imageAvailable: () => false,
  speak: async ({ text, voiceId }) => { spoken.push(voiceId || null); const words = text.split(/\s+/).map((w, i) => ({ word: w, start: i * 0.4, end: i * 0.4 + 0.35 })); return { file: path.join(dir, 'vo.mp3'), duration: words.at(-1).end, words, groups: [{ text: 'Most people', start: 0, end: 0.8 }] }; },
  render: async spec => { fs.mkdirSync(path.dirname(spec.output), { recursive: true }); fs.writeFileSync(spec.output, 'mp4'); return spec.output; },
  frame: async ({ output }) => { fs.writeFileSync(output, 'jpg'); return { file: output }; },
  enqueue: async o => { queued.push(o); return { id: 900 + queued.length }; },
  ytIndex: async () => ({ results: [{ id: 'y1', title: 'I fired my AI agent', x: 6.2, views: 50000 }] }),
  ytSearch: async () => ({ results: [] }), quotaLeft: async () => 9000,
  discover: async () => { throw new Error('not a professional account'); },
  notify: async () => null,
});

test('one row per Instagram username, the brand-linked one first', () => {
  const rows = agent.igAccounts();
  assert.deepEqual(rows.map(r => r.username), ['salstack.ai', 'wealthrx.ai']);
  assert.equal(rows[0].account_id, '2924900');
});

test('scene timing, text wrapping and the timeline compile', () => {
  const words = Array.from({ length: 20 }, (_, i) => ({ start: i * 0.5, end: i * 0.5 + 0.4 }));
  const t = agent.sceneTimes([{ line: 'a b c d e' }, { line: 'f g h i j k l m n o' }, { line: 'p q r s t' }], words, 10);
  assert.equal(t[0].start, 0); assert.equal(t[1].start, 2.5); assert.equal(t[2].start, 7.5); assert.equal(t[2].end, 10);
  assert.equal(t[0].end, t[1].start, 'no gap between scenes');
  const w = agent.wrapText('One agent for every single job');
  assert.ok(w.lines.every(l => l.length <= 14), JSON.stringify(w));
  assert.ok(w.size >= 64 && w.size <= 132);
  const spec = agent.buildTimeline({ scenes: SCENES, times: agent.sceneTimes(SCENES, words, 10), palette: {}, handle: 'salstack.ai', voice: '/tmp/vo.mp3', groups: [{ text: 'hi', start: 0, end: 1 }], duration: 10, output: '/tmp/x.mp4' });
  assert.equal(spec.width, 1080); assert.equal(spec.height, 1920);
  assert.ok(spec.tracks.some(t => t.type === 'captions') && spec.tracks.some(t => t.type === 'audio'));
});

test('captions: short chunks that never cross a sentence', () => {
  const ws = 'Run it every session. What workflow would you automate first?'.split(' ').map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }));
  const g = agent.captionGroups(ws);
  assert.ok(g.every(x => x.text.length <= 16 || !x.text.includes(' ')), JSON.stringify(g));
  assert.ok(!g.some(x => /session\. What/.test(x.text)), 'no chunk spans two sentences');
  assert.equal(g.map(x => x.text).join(' '), ws.map(w => w.word).join(' '));
});

test('next publish time: today at the post time, or tomorrow once it is (nearly) past', () => {
  const morning = Date.parse('2026-12-07T14:00:00Z'); // 9:00 New York
  assert.equal(agent.nextPublishAt('19:00', morning), '2026-12-08T00:00:00.000Z');
  const evening = Date.parse('2026-12-08T00:00:00Z'); // 19:00 New York
  assert.equal(agent.nextPublishAt('19:00', evening), '2026-12-09T00:00:00.000Z');
  assert.equal(agent.nextPublishAt('7:30', morning), '2026-12-08T12:30:00.000Z');
});

test('daily reel: research → strategy → script → fact check → render → frame check → caption → queued', async () => {
  agent.configure('salstack.ai', { voiceId: 'b70f997099544a83be8d52fae5d375db' });
  const r = await agent.makeReel('salstack.ai');
  assert.equal(spoken.at(-1), 'b70f997099544a83be8d52fae5d375db', 'the account\'s own voice narrates its reels');
  assert.equal(r.status, 'queued', r.error || '');
  assert.equal(r.topic, 'Split one agent into many');
  assert.equal(queued.length, 1);
  const q = queued[0];
  assert.equal(q.platform, 'instagram'); assert.equal(q.params.kind, 'reel'); assert.equal(q.params.account, '2924900'); assert.equal(q.channelId, 'UC1');
  assert.match(q.params.caption, /hand off first/);
  assert.ok(fs.existsSync(q.params.file) && fs.existsSync(q.params.cover));
  const cfg = agent.status().accounts.find(a => a.username === 'salstack.ai');
  assert.equal(cfg.niche, 'AI agents for builders');
  assert.match(cfg.instagramResearch, /not available/);
  const research = asks.find(a => a.feature === 'igagent_strategy').prompt;
  assert.match(research, /I fired my AI agent/, 'Shorts outliers reach the strategy agent');
  assert.match(research, /old reel 4/, 'own winners reach the strategy agent');
  const fc = asks.find(a => a.feature === 'igagent_framecheck');
  assert.equal(fc.opts.imagePaths.length, SCENES.length, 'one frame per scene goes to the frame check');
  // a second pass the same day does nothing
  const again = await agent.makeReel('salstack.ai', { force: false });
  assert.ok(again.skipped, JSON.stringify(again));
});

test('fact check: a rewrite is checked again; two failures hold the reel back', async () => {
  failFacts = 1; factChecks = 0;
  const ok = await agent.makeReel('wealthrx.ai', { force: true });
  assert.equal(ok.status, 'queued'); assert.equal(factChecks, 2); assert.equal(ok.factCheck.rewritten, true);
  assert.match(asks.filter(a => a.feature === 'igagent_script').at(-1).prompt, /fact checker flagged/, 'no fix from the checker → the script agent rewrites');
  failFacts = 2; factChecks = 0;
  const held = await agent.makeReel('wealthrx.ai', { force: true });
  assert.equal(held.status, 'held'); assert.match(held.error, /Held/);
  assert.equal(queued.length, 2, 'a held reel is never queued');
});

test('posted → after the review window: hit gets 3 hooks, flop gets a lesson, both feed the next strategy', async () => {
  const [run] = agent.runs({ account: 'salstack.ai' });
  const old = new Date(Date.now() - 5 * 86400e3).toISOString();
  db.prepare("INSERT INTO publish_queue (id, platform, params_json, run_at, publish_at, status, result_json) VALUES (?, 'instagram', '{}', ?, ?, 'done', ?)").run(901, old, old, JSON.stringify({ id: 'newreel', url: 'https://instagram.com/reel/x' }));
  db.prepare('UPDATE igagent_runs SET publish_at = ? WHERE id = ?').run(old, run.id);
  ins.run('newreel', '2924900', 'new', old, 6000);
  agent._setDeps({ syncOwn: async () => [] });
  const out = await agent.review();
  const hit = out.find(o => o.run === run.id);
  assert.equal(hit.verdict, 'hit'); assert.equal(hit.x, 6); assert.equal(hit.hooks.length, 3);
  assert.equal(agent.run(run.id).permalink, 'https://instagram.com/reel/x');
  // a flop on the other account
  const [w] = agent.runs({ account: 'wealthrx.ai' }).filter(r => r.status === 'queued');
  db.prepare("INSERT INTO publish_queue (id, platform, params_json, run_at, publish_at, status, result_json) VALUES (902, 'instagram', '{}', ?, ?, 'done', ?)").run(old, old, JSON.stringify({ id: 'flopreel' }));
  db.prepare('UPDATE igagent_runs SET publish_at = ?, queue_id = 902 WHERE id = ?').run(old, w.id);
  [1000, 1000, 1000].forEach((v, i) => ins.run(`w${i}`, '1784200', 'w', new Date(Date.now() - (30 + i) * 86400e3).toISOString(), v));
  ins.run('flopreel', '1784200', 'flop', old, 200);
  const out2 = await agent.review();
  assert.equal(out2.find(o => o.run === w.id).verdict, 'flop');
  const st = agent.status().accounts;
  assert.equal(st.find(a => a.username === 'salstack.ai').hookBank.length, 3);
  assert.equal(st.find(a => a.username === 'wealthrx.ai').lessons[0].lesson, 'Question hooks beat list hooks for this audience.');
  // the next strategy prompt carries them
  await agent.makeReel('wealthrx.ai', { force: true });
  assert.match(asks.filter(a => a.feature === 'igagent_strategy').at(-1).prompt, /Question hooks beat list hooks/);
});

test('reply agent: answers new comments once, skips spam and its own replies, stops on a permission error', async () => {
  const posted = [];
  const now = new Date().toISOString().replace('Z', '+0000');
  agent._setDeps({ ig: async (p, o = {}) => {
    if (p.endsWith('/media')) return { data: [{ id: 'm1', timestamp: now, comments_count: 3, caption: 'reel' }] };
    if (p === 'm1/comments') return { data: [
      { id: 'c1', text: 'Which job first?', username: 'fan1' },
      { id: 'c2', text: 'follow me for spam', username: 'bot' },
      { id: 'c3', text: 'Great', username: 'fan2', replies: { data: [{ username: 'salstack.ai' }] } },
      { id: 'c4', text: 'mine', username: 'salstack.ai' },
    ] };
    if (p.endsWith('/replies')) { posted.push([p, o.params.message]); return { id: 'r' + posted.length }; }
    throw new Error('unexpected ' + p);
  } });
  const r = await agent.replyFor('salstack.ai');
  assert.deepEqual([r.replied, r.skipped], [1, 1]);
  assert.equal(posted[0][0], 'c1/replies');
  const r2 = await agent.replyFor('salstack.ai');
  assert.equal(r2.replied, 0, 'never answers the same comment twice');
  agent._setDeps({ ig: async p => { if (p.endsWith('/media')) return { data: [{ id: 'm1', timestamp: now, comments_count: 1 }] }; throw new Error('Instagram API: Application does not have permission for this action (code 10)'); } });
  const r3 = await agent.replyFor('wealthrx.ai');
  assert.match(r3.error, /permission/);
  assert.match(agent.status().accounts.find(a => a.username === 'wealthrx.ai').repliesError, /permission/);
});

test('fact check: stories and opinions never block, only real-world facts do', async () => {
  agent._setDeps({ ask: async () => ({ ok: false, claims: [{ claim: 'the owner called the police', kind: 'story', verdict: 'unsure' }, { claim: 'try this', kind: 'opinion', verdict: 'unsure' }], scenes: null }) });
  assert.equal((await agent.factCheck({ scenes: SCENES, headline: 'h' })).ok, true);
  let prompt = '';
  agent._setDeps({ ask: async (f, p2) => { prompt = p2; return { ok: true, claims: [], scenes: null }; } });
  await agent.factCheck({ scenes: SCENES, headline: 'h' });
  assert.match(prompt, /owner's real life/, 'first-person events are checked as facts on normal accounts');
  await agent.factCheck({ scenes: SCENES, headline: 'h' }, { fiction: true });
  assert.doesNotMatch(prompt, /owner's real life/, 'story accounts may invent');
  agent._setDeps({ ask: fakeAsk });
});

test('a queued reel can be taken back before it goes out', async () => {
  const r = await agent.makeReel('salstack.ai', { force: true });
  assert.equal(r.status, 'queued', r.error || JSON.stringify(r).slice(0, 300));
  const { db } = await import('../src/db.js');
  db.prepare("INSERT INTO publish_queue (id, platform, params_json, run_at, publish_at, status) VALUES (?, 'instagram', '{}', ?, ?, 'waiting')").run(r.queue_id ?? 999, r.publishAt, r.publishAt);
  db.prepare('UPDATE igagent_runs SET queue_id = 999 WHERE id = ?').run(r.id);
  assert.equal(agent.cancel(r.id).status, 'cancelled');
  assert.equal(db.prepare('SELECT status FROM publish_queue WHERE id = 999').get().status, 'cancelled');
  assert.throws(() => agent.cancel(r.id), /only a queued reel/);
});

test('configure validates the post time and palette', () => {
  assert.throws(() => agent.configure('salstack.ai', { postTime: '25:00' }), /HH:MM/);
  const c = agent.configure('@salstack.ai', { postTime: '18:30', palette: { accent: '#00ff00', bg: 'red' }, enabled: false });
  assert.equal(c.postTime, '18:30'); assert.equal(c.palette.accent, '#00ff00'); assert.equal(c.palette.bg, '#101318'); assert.equal(c.enabled, false);
  agent.configure('salstack.ai', { enabled: true });
});

test('a reel timeline renders with ffmpeg', { skip: !FFMPEG && 'ffmpeg not installed' }, async () => {
  const vo = path.join(dir, 'tone.mp3');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=6', vo]);
  const words = Array.from({ length: 12 }, (_, i) => ({ start: i * 0.5, end: i * 0.5 + 0.4 }));
  const out = path.join(dir, 'reel.mp4');
  const spec = agent.buildTimeline({ scenes: SCENES, times: agent.sceneTimes(SCENES, words, 6), palette: { accent: '#ff5500' }, handle: 'salstack.ai', voice: vo, groups: [{ text: 'MOST PEOPLE', start: 0, end: 1 }, { text: 'USE AGENTS WRONG', start: 1, end: 2 }], duration: 6, output: out });
  spec.fps = 15;
  const job = ren.render(spec);
  const done = await ren.waitForJob(job.id, 120000);
  assert.equal(done.status, 'done', done.error || '');
  const info = await ren.probe(out);
  assert.equal(info.video.width, 1080); assert.equal(info.video.height, 1920);
  if (process.env.IGAGENT_FRAME) await ren.frame({ file: out, at: 1.5, output: process.env.IGAGENT_FRAME });
});

test('keyword replies: STEPS gets the DM + short public reply, falls back to a public link when the DM is refused, works with the daily reel off', async () => {
  assert.equal(agent.matchKeyword([{ match: 'STEPS' }], 'Steps please!')?.match, 'STEPS');
  assert.equal(agent.matchKeyword([{ match: 'STEPS' }], 'stepson'), null, 'whole word only');
  assert.throws(() => agent.cleanKeywordRules([{ match: 'two words', dm: 'x' }]), /one word/);
  const cfg = agent.configure('wealthrx.ai', { enabled: false, repliesOnly: true, replies: true, keywordReplies: [{ match: 'STEPS', dm: 'Here you go: https://example.com/steps', reply: 'Sent you a DM with the steps.', fallback: 'The steps are at example.com/steps' }] });
  assert.equal(cfg.keywordReplies[0].match, 'STEPS'); assert.equal(cfg.repliesOnly, true);
  const now = new Date().toISOString().replace('Z', '+0000');
  const calls = []; let refuseDm = false;
  agent._setDeps({ ig: async (p, o = {}) => {
    if (p.endsWith('/media')) return { data: [{ id: 'k1', timestamp: now, comments_count: 3, caption: 'steps reel' }] };
    if (p === 'k1/comments') return { data: [
      { id: 'kc1', text: 'STEPS', username: 'mom1' },
      { id: 'kc2', text: 'love this', username: 'dad1' },
      { id: 'kc3', text: 'steps pls', username: 'mom2' },
    ] };
    if (p.endsWith('/messages')) { if (refuseDm && JSON.parse(o.params.recipient).comment_id === 'kc3') throw new Error('Instagram API: messaging not allowed (code 10)'); calls.push(['dm', JSON.parse(o.params.recipient).comment_id, JSON.parse(o.params.message).text]); return { message_id: 'm' }; }
    if (p.endsWith('/replies')) { calls.push(['reply', p, o.params.message]); return { id: 'r' + calls.length }; }
    throw new Error('unexpected ' + p);
  } });
  refuseDm = true;
  const r = await agent.replyFor('wealthrx.ai');
  assert.equal(r.replied, 2, 'both STEPS comments answered; the other comment is left alone (no AI replies with the reel off)');
  assert.deepEqual(calls[0], ['dm', 'kc1', 'Here you go: https://example.com/steps']);
  assert.deepEqual(calls[1], ['reply', 'kc1/replies', 'Sent you a DM with the steps.']);
  assert.deepEqual(calls[2], ['reply', 'kc3/replies', 'The steps are at example.com/steps'], 'DM refused → public fallback');
  assert.equal(calls.length, 3);
  const again = await agent.replyFor('wealthrx.ai');
  assert.equal(again.replied, 0, 'never answers the same comment twice');
  agent.configure('wealthrx.ai', { repliesOnly: false, keywordReplies: [] });
  assert.equal((await agent.replyFor('wealthrx.ai')).skipped, 'replies off', 'reel off and no keyword rules → nothing runs');
});

test('each reel is also queued as a YouTube Short on the linked channel, unless switched off', async () => {
  agent._setDeps({ ytAuthorized: async ch => ch === 'UC1' });
  const before = queued.length;
  const r = await agent.makeReel('salstack.ai', { force: true });
  assert.equal(r.status, 'queued', r.error || '');
  const mine = queued.slice(before);
  const ig = mine.find(q => q.platform === 'instagram'), yt = mine.find(q => q.platform === 'youtube');
  assert.ok(ig && yt, JSON.stringify(mine.map(q => q.platform)));
  assert.equal(yt.channelId, 'UC1');
  assert.equal(yt.publishAt, ig.publishAt, 'public at the same time as the reel');
  assert.equal(Date.parse(yt.publishAt) - Date.parse(yt.runAt), 90 * 60e3, 'uploaded 90 minutes early as private + publishAt');
  assert.match(yt.params.title, /#shorts$/); assert.ok(yt.params.title.length <= 100);
  assert.equal(yt.params.file, ig.params.file);
  assert.equal(yt.params.containsSyntheticMedia, true);
  assert.equal(yt.params.privacy, 'private');
  assert.ok(agent.status().accounts.find(a => a.username === 'salstack.ai').youtubeShorts);
  agent.configure('salstack.ai', { youtubeShorts: false });
  const b2 = queued.length;
  await agent.makeReel('salstack.ai', { force: true });
  assert.ok(!queued.slice(b2).some(q => q.platform === 'youtube'), 'switched off: Instagram only');
  agent.configure('salstack.ai', { youtubeShorts: true });
  const long = agent.ytShortParams({ file: 'f', channelId: 'UC1', hook: 'word '.repeat(40), caption: 'c' });
  assert.ok(long.title.length <= 100 && long.title.endsWith(' #shorts'), long.title);
});

test('avatar days: the hook opens with the avatar on chosen weekdays only; a failed avatar never blocks the reel', async () => {
  const made = [], renders = [];
  agent._setDeps({
    cutAudio: async ({ output, to }) => { made.push(['cut', to]); fs.writeFileSync(output, 'mp3'); return output; },
    avatarClip: async () => { made.push(['avatar']); const f = path.join(dir, 'av.mp4'); fs.writeFileSync(f, 'mp4'); return f; },
    render: async spec => { renders.push(spec); fs.mkdirSync(path.dirname(spec.output), { recursive: true }); fs.writeFileSync(spec.output, 'mp4'); return spec.output; },
  });
  assert.throws(() => agent.configure('salstack.ai', { avatarDays: ['funday'] }), /avatarDays/);
  agent.configure('salstack.ai', { avatarDays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] });
  assert.equal(agent.status().accounts.find(a => a.username === 'salstack.ai').avatarDays.length, 7);
  const r = await agent.makeReel('salstack.ai', { force: true });
  assert.equal(r.status, 'queued', r.error || '');
  assert.deepEqual(made.map(m => m[0]), ['cut', 'avatar']);
  const ov = renders.find(s => s.tracks.filter(t => t.type === 'video').length === 2);
  assert.ok(ov, 'an overlay render with the avatar on top');
  const av = ov.tracks[1];
  assert.equal(av.audio, false); assert.equal(av.duration, made[0][1], 'avatar covers exactly the hook');
  assert.ok(r.log.some(l => /avatar hook ready/.test(l)));
  // avatar fails → reel still queued without it
  agent._setDeps({ avatarClip: async () => { throw new Error('Insufficient credit'); } });
  const r2 = await agent.makeReel('salstack.ai', { force: true });
  assert.equal(r2.status, 'queued');
  assert.ok(r2.log.some(l => /avatar skipped: Insufficient credit/.test(l)));
  // no avatar days → no avatar call
  agent.configure('salstack.ai', { avatarDays: [] });
  made.length = 0;
  await agent.makeReel('salstack.ai', { force: true });
  assert.equal(made.length, 0);
});
