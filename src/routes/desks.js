// Routes for the agent desks: the agent map, the knowledge base every agent reads, the sponsor desk and the approval
// queue. Remote AI apps (calls through the Funnel listener carry x-tubedesk-origin: remote) can read everything,
// draft pitches and file approval requests, but only the owner can approve or deny — from the phone link or the Mac.
import { Router } from 'express';
import { db } from '../db.js';
import * as agents from '../services/agents.js';
import * as kb from '../services/knowledge.js';
import * as sp from '../services/sponsors.js';
import * as approvals from '../services/approvals.js';
import { listChannels } from '../services/channels.js';

export const desks = Router();
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isRemote = req => req.headers['x-tubedesk-origin'] === 'remote';
const ownerOnly = (req, res, next) => (isRemote(req) ? res.status(403).json({ error: 'Only the owner can approve or deny: use the link sent to your phone, or TubeDesk on your Mac (Agent desks).' }) : next());
const resolveChannel = v => {
  if (!v || v === '*' || v === 'all') return null;
  const s = String(v).toLowerCase().replace(/^@/, '');
  const c = listChannels('owned').find(x => x.id === v || x.title?.toLowerCase() === s || String(x.handle || '').toLowerCase().replace(/^@/, '') === s);
  if (!c) throw Object.assign(new Error(`unknown owned channel "${v}"`), { status: 404 });
  return c.id;
};

// ---------- agent map ----------
desks.get('/agents/map', (req, res) => res.json(agents.map()));
desks.get('/agents/:id/workflow', (req, res) => {
  const a = agents.AGENTS.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'unknown agent' });
  res.type('text/markdown').send(agents.workflowDoc(a));
});

// ---------- knowledge base ----------
desks.get('/knowledge', (req, res) => {
  if (req.query.channel) { const id = resolveChannel(req.query.channel); return res.json({ ...kb.get(id), prompt: kb.text(id) }); }
  res.json({ kinds: kb.KINDS, allBrands: kb.get(null).entries, channels: kb.overview(listChannels('owned')) });
});
desks.put('/knowledge', w(async (req, res) => {
  const { channel = null, kind, body = '' } = req.body || {};
  if (isRemote(req) && !String(body).trim()) return res.status(403).json({ error: 'Clearing knowledge is done on the Mac.' });
  res.json(kb.set(resolveChannel(channel), kind, body, { source: 'owner' }));
}));
desks.post('/knowledge/learn-voice', w(async (req, res) => {
  const { ask } = await import('../services/ai.js');
  const ids = req.body?.channel ? [resolveChannel(req.body.channel)] : listChannels('owned').map(c => c.id);
  const out = [];
  for (const id of ids) out.push({ channel: id, ...(await kb.learnVoice(id, { ask, force: !!req.body?.force }).catch(e => ({ error: e.message }))) });
  res.json(out);
}));

// ---------- sponsor desk ----------
desks.get('/sponsors', (req, res) => res.json({ summary: sp.summary(), brands: sp.listBrands({ status: req.query.status || null, owned: req.query.channel ? resolveChannel(req.query.channel) : null, limit: Number(req.query.limit || 50) }), pitches: sp.listPitches({ limit: 20 }), deals: sp.listDeals() }));
desks.post('/sponsors/find', w(async (req, res) => res.json(sp.findBrands({ days: Number(req.body?.days || 180) }))));
desks.post('/sponsors/run', w(async (req, res) => res.json(await sp.dailyRun({ log: console.log }))));
desks.get('/sponsors/brands/:id', (req, res) => { const b = sp.getBrand(Number(req.params.id)); b ? res.json(b) : res.status(404).json({ error: 'brand not found' }); });
desks.patch('/sponsors/brands/:id', w(async (req, res) => res.json(sp.updateBrand(Number(req.params.id), req.body || {}))));
desks.post('/sponsors/brands/:id/contact', w(async (req, res) => res.json(await sp.findContact(Number(req.params.id), { force: !!req.body?.force }))));
desks.post('/sponsors/brands/:id/pitch', w(async (req, res) => {
  const channel = resolveChannel(req.body?.channel) || sp.getBrand(Number(req.params.id))?.ownedChannels?.[0];
  if (!channel) return res.status(400).json({ error: 'channel: which of your channels is this pitch for?' });
  // Sending without a yes is the owner's setting (sponsor_autosend), never a remote caller's choice.
  res.json(await sp.pitch(Number(req.params.id), channel, { to: req.body?.to || null, send: isRemote(req) ? null : req.body?.send ?? null }));
}));
desks.get('/sponsors/deals', (req, res) => res.json(sp.listDeals({ status: req.query.status || null })));
desks.post('/sponsors/deals', w(async (req, res) => res.json(sp.addDeal({ ...req.body, channelId: req.body?.channel ? resolveChannel(req.body.channel) : req.body?.channelId || null }))));
desks.patch('/sponsors/deals/:id', w(async (req, res) => res.json(sp.updateDeal(Number(req.params.id), req.body || {}))));
desks.post('/sponsors/chase', w(async (req, res) => res.json(await sp.chaseInvoices())));

// ---------- approval queue ----------
desks.get('/approvals', (req, res) => res.json({ counts: approvals.counts(), items: approvals.list({ status: req.query.status || null, limit: Number(req.query.limit || 50) }) }));
desks.post('/approvals', w(async (req, res) => {
  const { kind = 'custom', title, summary = '', payload = {}, previewFile = null } = req.body || {};
  const r = await approvals.request({ kind, title, summary, payload, previewFile, requestedBy: isRemote(req) ? decodeURIComponent(req.headers['x-tubedesk-client'] || 'remote app') : 'tubedesk' });
  if (isRemote(req)) delete r.link; // the link is a key: it only ever goes to the owner's phone
  res.json(r);
}));
/** Final cut: file a publish job that runs only after the owner watches the cut and says yes. */
desks.post('/approvals/final-cut', w(async (req, res) => {
  const { platform, title, file, params = {}, note = '' } = req.body || {};
  if (!['youtube', 'instagram', 'tiktok'].includes(platform)) return res.status(400).json({ error: 'platform: youtube | instagram | tiktok' });
  if (!file) return res.status(400).json({ error: 'file: absolute path of the final cut' });
  const p = { ...params, file };
  if (platform === 'youtube' && title) p.title = title;
  const shown = title || params.title || params.caption?.slice(0, 80) || file.split('/').pop();
  const r = await approvals.request({ kind: 'publish', title: `Final cut (${platform}): ${shown}`, summary: `${note ? note + '\n\n' : ''}${platform === 'youtube' ? `Title: ${p.title || ''}\nPrivacy: ${p.privacy || 'private'}${p.publishAt ? `\nPublish at: ${p.publishAt}` : ''}` : `Caption: ${String(p.caption || p.title || '').slice(0, 400)}`}\n\nWatch the cut from the link, then approve to post it.`, payload: { platform, params: p, dedupeKey: `publish:${platform}:${file}` }, previewFile: file, requestedBy: isRemote(req) ? decodeURIComponent(req.headers['x-tubedesk-client'] || 'remote app') : 'tubedesk' });
  if (isRemote(req)) delete r.link;
  res.json(r);
}));
desks.get('/approvals/:id', (req, res) => { const a = approvals.get(Number(req.params.id)); a ? res.json(a) : res.status(404).json({ error: 'not found' }); });
desks.post('/approvals/:id/:decision(approve|deny)', ownerOnly, w(async (req, res) => res.json(await approvals.decide(Number(req.params.id), req.params.decision === 'approve', { via: 'mac' }))));
desks.get('/approvals/:id/preview', ownerOnly, (req, res) => {
  const r = db.prepare('SELECT preview_file FROM approvals WHERE id = ?').get(Number(req.params.id));
  if (!r?.preview_file) return res.status(404).json({ error: 'no preview' });
  res.sendFile(r.preview_file);
});
