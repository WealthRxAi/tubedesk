// Agent desks: sponsor extraction and contact picking, the knowledge base every agent reads, the approval queue
// (phone link → approve → the action runs once; remote apps can't decide), the sponsor pitch and invoice-chase flows
// with the AI, the web and Mail replaced by fakes, and the agent map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-desks-'));
process.env.TUBEDESK_DATA_DIR = dir;
const { db, setSetting } = await import('../src/db.js');
const sp = await import('../src/services/sponsors.js');
const kb = await import('../src/services/knowledge.js');
const approvals = await import('../src/services/approvals.js');
const agents = await import('../src/services/agents.js');
const { desks } = await import('../src/routes/desks.js');
const { createPublicApp } = await import('../src/public-server.js');
const { TOOLS, createToolRunner } = await import('../mcp/tools.js');

const sent = [], notes = [];
approvals._setDeps({ notify: async m => { notes.push(m); return { sent: ['test'] }; }, publicUrl: async () => 'https://mac.example.ts.net' });
sp._setDeps({
  sendMail: async m => { sent.push(m); return { sent: true }; },
  ask: async (feature, prompt) => { assert.match(prompt, /SPONSOR RULES: No crypto/); return { subject: 'SalStack Labs x Hostinger', body: 'Hi, I run SalStack Labs, a channel for people who build with AI agents.\n\nSalman' }; },
  channelContext: async () => 'CHANNEL: SalStack Labs',
  fetchText: async url => {
    if (url === 'https://hostinger.com/partners') return '<a href="mailto:partnerships@hostinger.com">Partner</a> <a href="mailto:privacy@hostinger.com">x</a>';
    if (url === 'https://hostinger.com') return 'support@hostinger.com hello@other.com';
    throw new Error('404');
  },
});

// Two owned channels; three competitors of SalStack Labs that ran sponsors.
const ch = db.prepare("INSERT INTO channels (id, title, kind, subscriber_count, handle) VALUES (?, ?, ?, ?, ?)");
ch.run('UCown', 'SalStack Labs', 'owned', 990, '@SalStackAi'); ch.run('UCtwo', 'The Human Limit', 'owned', 100, '@TheHumanLimitHQ');
ch.run('UCa', 'Nate Herk', 'competitor', 500000, null); ch.run('UCb', 'Vaibhav Sisinty', 'competitor', 900000, null); ch.run('UCc', 'The AI Advantage', 'competitor', 400000, null);
for (const c of ['UCa', 'UCb', 'UCc']) db.prepare('INSERT INTO competitor_links (owned_channel_id, competitor_channel_id) VALUES (?, ?)').run('UCown', c);
const vid = db.prepare('INSERT INTO videos (id, channel_id, title, description, published_at, view_count, is_short) VALUES (?, ?, ?, ?, ?, ?, ?)');
const ago = d => new Date(Date.now() - d * 86400e3).toISOString();
vid.run('a1', 'UCa', 'Claude mods', 'My FREE resources: https://www.skool.com/x\nCode NATEHERK for 10% off VPS: https://www.hostinger.com/vps/claude\nFREE MONTH voice to text: https://get.glaido.com/nate', ago(3), 1000, 0);
vid.run('a2', 'UCa', 'Codex', 'Code NATEHERK for 10% off VPS (annual plan):\nhttps://www.hostinger.com/vps\nCursor Origin Code Hosting: https://cursor.com/changelog', ago(10), 1000, 0);
vid.run('b1', 'UCb', 'Agents', 'Thanks to Hostinger for sponsoring: https://hostinger.com/vaibhav\nAll 25 stories in one resources doc: https://stayingahead.live/doc', ago(5), 1000, 0);
vid.run('c1', 'UCc', 'Tools', 'Go to https://community.aiadvantage.com/feed and scroll through 10 recent posts.\nSign up for Kylon, first month free: https://kylon.io/aia', ago(20), 1000, 0);
// SalStack's own uploads (for best titles)
[[100, 'Normal one'], [120, 'Normal two'], [90, 'Normal three'], [2000, 'I Built an AI Agent That Checks Its Own Work']].forEach(([v, t], i) => vid.run('own' + i, 'UCown', t, 'https://salstack.ai', ago(10 + i), v, 0));

test('sponsor lines are found; the creator\'s own links, news links and "Code Hosting" are not', () => {
  const got = sp.extractSponsors('My FREE resources: https://www.skool.com/x\nCode NATEHERK for 10% off: https://www.hostinger.com/vps\nCursor Origin Code Hosting: https://cursor.com/changelog\nUse code SAVE20 at\nhttps://www.example-brand.com/deal', { channelTitle: 'Nate Herk' });
  assert.deepEqual(got.map(x => x.domain), ['hostinger.com', 'example-brand.com']);
  assert.equal(sp.registrableDomain('get.glaido.com'), 'glaido.com');
  assert.equal(sp.registrableDomain('shop.brand.co.uk'), 'brand.co.uk');
  assert.deepEqual(sp.extractSponsors('Go to https://community.aiadvantage.com/feed', { channelTitle: 'The AI Advantage' }), [], 'a link to the channel\'s own site is not a sponsor');
});

test('the brand finder ranks brands seen on more channels higher, with evidence', () => {
  const r = sp.findBrands();
  assert.equal(r.competitors, 3);
  const brands = sp.listBrands();
  assert.equal(brands[0].domain, 'hostinger.com');
  assert.equal(brands[0].channels.length, 2);
  assert.equal(brands[0].mentions, 3);
  assert.deepEqual(brands[0].ownedChannels, ['UCown']);
  assert.ok(brands[0].evidence[0].line.includes('NATEHERK') || brands[0].evidence[0].line.includes('Hostinger'));
  const domains = brands.map(b => b.domain);
  assert.ok(domains.includes('glaido.com') && domains.includes('kylon.io'));
  assert.ok(!domains.includes('stayingahead.live') && !domains.includes('aiadvantage.com') && !domains.includes('cursor.com') && !domains.includes('skool.com'));
});

test('the contact finder prefers a partnerships address on the brand\'s own domain', async () => {
  assert.equal(sp.pickContact(['support@x.com', 'hello@x.com', 'partners@x.com', 'mailto:partnerships@other.com'], 'x.com'), 'partners@x.com');
  assert.equal(sp.pickContact(['noreply@x.com', 'privacy@x.com'], 'x.com'), null);
  const b = sp.listBrands().find(x => x.domain === 'hostinger.com');
  const c = await sp.findContact(b.id, { force: true });
  assert.equal(c.email, 'partnerships@hostinger.com');
});

test('knowledge: a channel entry wins over all-brands, auto drafts never overwrite the owner, best titles are live', () => {
  kb.set('all', 'sponsor_rules', 'No crypto, no gambling.');
  kb.set('UCown', 'voice', 'Plain, direct, builder to builder.');
  assert.deepEqual(kb.set('UCown', 'voice', 'auto draft', { source: 'auto' }).kept, true);
  const k = kb.get('UCown');
  assert.equal(k.entries.voice.body, 'Plain, direct, builder to builder.');
  assert.equal(k.entries.sponsor_rules.scope, 'all brands');
  assert.equal(k.bestTitles[0].title, 'I Built an AI Agent That Checks Its Own Work');
  const text = kb.text('UCown');
  assert.match(text, /VOICE: Plain, direct/); assert.match(text, /SPONSOR RULES: No crypto/); assert.match(text, /BEST TITLES SO FAR/);
  assert.equal(kb.text('UCtwo').includes('VOICE'), false);
  kb.set('UCown', 'voice', '');
  assert.equal(kb.get('UCown').entries.voice, undefined, 'an empty body clears the entry');
  kb.set('UCown', 'voice', 'Plain, direct, builder to builder.');
});

let pitchToken = null;
test('a pitch waits for the owner\'s yes; the phone link approves it once and Mail sends it', async () => {
  setSetting('sponsor_footer', 'LLCreativity LLC · Odessa, FL');
  setSetting('sponsor_sender_name', 'Salman');
  const b = sp.listBrands().find(x => x.domain === 'hostinger.com');
  const r = await sp.pitch(b.id, 'UCown');
  assert.equal(r.pitch.status, 'awaiting_approval');
  assert.equal(sent.length, 0, 'nothing is sent before the yes');
  assert.match(r.pitch.body, /LLCreativity LLC · Odessa, FL$/);
  const n = notes.at(-1);
  assert.equal(n.force, true); assert.ok(n.secret && n.body.includes(n.secret), 'the link carries a one-time token');
  pitchToken = n.secret;
  assert.ok(!db.prepare('SELECT * FROM approvals').all().some(row => JSON.stringify(row).includes(pitchToken)), 'only a hash of the token is stored');
  await assert.rejects(sp.pitch(b.id, 'UCown'), /already has a pitch/);

  const app = createPublicApp(); const server = app.listen(0, '127.0.0.1'); await new Promise(res => server.once('listening', res));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await (await fetch(`${base}/approve/${pitchToken}`)).text();
    assert.match(page, /Pitch Hostinger for SalStack Labs/); assert.match(page, /partnerships@hostinger.com/); assert.match(page, /value="approve"/);
    assert.equal((await fetch(`${base}/approve/not-a-real-token-at-all-xx`)).status, 404);
    const done = await (await fetch(`${base}/approve/${pitchToken}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=approve' })).text();
    assert.match(done, /Approved and done/);
    assert.equal(sent.length, 1); assert.equal(sent[0].to, 'partnerships@hostinger.com'); assert.equal(sent[0].subject, 'SalStack Labs x Hostinger');
    await fetch(`${base}/approve/${pitchToken}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=approve' });
    assert.equal(sent.length, 1, 'a second tap does not send twice');
  } finally { server.close(); }
  assert.equal(sp.getPitch(r.pitch.id).status, 'sent');
  assert.equal(sp.getBrand(b.id).status, 'pitched');
});

test('remote AI apps can read and file requests but cannot approve; a denied pitch is closed', async () => {
  const app = express(); app.use(express.json()); app.use('/api', desks);
  app.use((e, req, res, next) => res.status(e.status || 500).json({ error: e.message }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(res => server.once('listening', res));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const remote = { 'content-type': 'application/json', 'x-tubedesk-origin': 'remote', 'x-tubedesk-client': 'ChatGPT' };
  try {
    const glaido = sp.listBrands().find(x => x.domain === 'glaido.com');
    sp.updateBrand(glaido.id, { contactEmail: 'creators@glaido.com' });
    const r = await (await fetch(`${base}/sponsors/brands/${glaido.id}/pitch`, { method: 'POST', headers: remote, body: JSON.stringify({ channel: 'SalStack Labs', send: true }) })).json();
    assert.equal(r.pitch.status, 'awaiting_approval', 'a remote caller cannot skip the yes');
    const id = r.approval.id;
    const deny = await fetch(`${base}/approvals/${id}/approve`, { method: 'POST', headers: remote });
    assert.equal(deny.status, 403);
    const filed = await (await fetch(`${base}/approvals`, { method: 'POST', headers: remote, body: JSON.stringify({ title: 'Post the teaser?', summary: 'x' }) })).json();
    assert.equal(filed.link, undefined, 'remote callers never see the approve link');
    const local = await (await fetch(`${base}/approvals/${id}/deny`, { method: 'POST' })).json();
    assert.equal(local.status, 'denied');
    assert.equal(sp.getPitch(r.pitch.id).status, 'denied');
    assert.equal(sent.length, 1, 'denied pitches are never sent');
    const mapRes = await (await fetch(`${base}/agents/map`, { headers: remote })).json();
    assert.equal(mapRes.total, agents.AGENTS.length);
  } finally { server.close(); }
});

test('final cut: the owner watches the file from the link, approving publishes it', async () => {
  const file = path.join(dir, 'cut.mp4'); fs.writeFileSync(file, 'not really a video');
  let published = null;
  approvals.register('publish', async p => { published = p; return { jobId: 'job1' }; });
  const r = await approvals.request({ kind: 'publish', title: 'Final cut (instagram): reel', summary: 'Caption: hi', payload: { platform: 'instagram', params: { file, caption: 'hi' } }, previewFile: file });
  const token = notes.at(-1).secret;
  assert.equal(approvals.previewFileFor(token), file);
  const app = createPublicApp(); const server = app.listen(0, '127.0.0.1'); await new Promise(res => server.once('listening', res));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.match(await (await fetch(`${base}/approve/${token}`)).text(), /<video src="\/approve\//);
    assert.equal(await (await fetch(`${base}/approve/${token}/preview`)).text(), 'not really a video');
  } finally { server.close(); }
  const d = await approvals.decide(r.approval.id, true, { via: 'mac' });
  assert.equal(d.status, 'done'); assert.equal(published.platform, 'instagram'); assert.equal(published.params.file, file);
});

test('the invoice chaser asks before sending, weekly at most, and counts the reminder once sent', async () => {
  const deal = sp.addDeal({ brandName: 'Hostinger', channelId: 'UCown', contactEmail: 'billing@hostinger.com', deliverables: '60s integration', amount: 750 });
  sp.updateDeal(deal.id, { status: 'invoiced', invoiceNumber: 'INV-7', invoicedAt: '2026-10-01', dueAt: '2026-10-31' });
  assert.ok(sp.getDeal(deal.id).overdueDays > 0);
  const r = await sp.chaseInvoices();
  assert.equal(r.chased.length, 1);
  assert.match(notes.at(-1).body, /INV-7 for USD 750/);
  assert.equal((await sp.chaseInvoices()).chased.length, 0, 'not chased again within a week');
  await approvals.decide(r.chased[0].approval, true);
  assert.equal(sent.at(-1).to, 'billing@hostinger.com');
  assert.equal(sp.getDeal(deal.id).chase_count, 1);
  sp.updateDeal(deal.id, { status: 'paid' });
  assert.equal(sp.summary().paid, 750);
});

test('the agent map: every agent has a desk, a tool that exists and a workflow file', () => {
  const m = agents.map();
  assert.equal(m.total, agents.AGENTS.length);
  assert.equal(new Set(agents.AGENTS.map(a => a.id)).size, agents.AGENTS.length, 'agent ids are unique');
  const toolNames = new Set(TOOLS.map(t => t.name));
  for (const a of agents.AGENTS) {
    assert.ok(agents.DESKS.some(d => d.id === a.desk), a.id);
    assert.ok(toolNames.has(a.tool.split(' ')[0]), `${a.id} → ${a.tool}`);
    assert.match(agents.workflowDoc(a), new RegExp(`# ${a.name}`));
  }
  assert.ok(m.desks.find(d => d.id === 'sponsors').agents.every(a => a.last24h !== undefined));
  for (const t of ['agent_map', 'knowledge_base', 'sponsor_desk', 'approval_queue']) assert.ok(toolNames.has(t), t);
});

test('the MCP tools reach the desk routes', async () => {
  const calls = [];
  const run = createToolRunner(async (method, p, body) => { calls.push([method, p, body]); return {}; });
  await run('sponsor_desk', { action: 'pitch', brandId: 3, channel: 'SalStack Labs' });
  await run('approval_queue', { action: 'final_cut', platform: 'youtube', file: '/x.mp4', title: 'T' });
  await run('knowledge_base', { action: 'set', channel: 'all', kind: 'notes', body: 'n' });
  assert.deepEqual(calls.map(c => c[0] + ' ' + c[1]), ['POST /api/sponsors/brands/3/pitch', 'POST /api/approvals/final-cut', 'PUT /api/knowledge']);
});
