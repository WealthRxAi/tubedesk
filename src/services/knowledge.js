// Knowledge base: what every agent reads before it writes anything for a channel — the channel's voice, its brand
// look, its sponsor rules, its audience and free notes, plus "best titles so far", which is computed live from the
// channel's own library (never stored, so it can't go stale). An entry with channel_id NULL applies to every brand;
// a channel's own entry of the same kind wins over it. Auto-drafted entries (source 'auto') are replaced by the
// next draft; anything the owner writes (source 'owner') is never overwritten by an agent.
import { db, registerSchema } from '../db.js';
import { median } from './stats.js';

export const KINDS = ['voice', 'audience', 'brand_look', 'sponsor_rules', 'notes'];
const LABEL = { voice: 'VOICE', audience: 'AUDIENCE', brand_look: 'BRAND LOOK', sponsor_rules: 'SPONSOR RULES', notes: 'NOTES' };
const MAX_BODY = 4000;

registerSchema(`
CREATE TABLE IF NOT EXISTS knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT,                 -- NULL = every brand
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'owner',   -- owner | auto
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_key ON knowledge(IFNULL(channel_id, '*'), kind);
`);

const err = (m, status = 400) => Object.assign(new Error(m), { status });
const scope = channelId => (channelId && channelId !== '*' && channelId !== 'all' ? String(channelId) : null);

/** Set (or clear, with an empty body) one entry. source 'auto' never replaces an owner-written entry. */
export function set(channelId, kind, body, { source = 'owner' } = {}) {
  if (!KINDS.includes(kind)) throw err(`kind must be one of ${KINDS.join(', ')}`);
  const ch = scope(channelId);
  const text = String(body ?? '').trim().slice(0, MAX_BODY);
  const cur = db.prepare("SELECT * FROM knowledge WHERE IFNULL(channel_id, '*') = IFNULL(?, '*') AND kind = ?").get(ch, kind);
  if (source === 'auto' && cur?.source === 'owner') return { kept: true, entry: cur };
  if (!text) { if (cur) db.prepare('DELETE FROM knowledge WHERE id = ?').run(cur.id); return { cleared: !!cur }; }
  if (cur) db.prepare("UPDATE knowledge SET body = ?, source = ?, updated_at = datetime('now') WHERE id = ?").run(text, source, cur.id);
  else db.prepare('INSERT INTO knowledge (channel_id, kind, body, source) VALUES (?, ?, ?, ?)').run(ch, kind, text, source);
  return { entry: db.prepare("SELECT * FROM knowledge WHERE IFNULL(channel_id, '*') = IFNULL(?, '*') AND kind = ?").get(ch, kind) };
}

/** Best titles so far: the channel's uploads that beat its own median the most (Shorts and long-form judged apart). */
export function bestTitles(channelId, { limit = 8 } = {}) {
  if (!channelId) return [];
  const rows = db.prepare("SELECT id, title, view_count, is_short, published_at FROM videos WHERE channel_id = ? AND published_at <= datetime('now', '-3 days')").all(channelId);
  const out = [];
  for (const short of [0, 1]) {
    const group = rows.filter(r => (r.is_short ? 1 : 0) === short);
    if (group.length < 3) continue;
    const med = median(group.map(r => r.view_count || 0)) || 1;
    for (const r of group) out.push({ videoId: r.id, title: r.title, views: r.view_count || 0, format: short ? 'short' : 'long', x: Math.round(((r.view_count || 0) / med) * 10) / 10 });
  }
  return out.filter(r => r.x >= 1.5).sort((a, b) => b.x - a.x).slice(0, limit);
}

/** Everything that applies to one channel: its own entries over the all-brands ones, plus best titles. */
export function get(channelId) {
  const ch = scope(channelId);
  const rows = db.prepare('SELECT * FROM knowledge WHERE channel_id IS NULL OR channel_id = ?').all(ch);
  const entries = {};
  for (const kind of KINDS) {
    const own = ch && rows.find(r => r.channel_id === ch && r.kind === kind);
    const all = rows.find(r => r.channel_id === null && r.kind === kind);
    const pick = own || all;
    if (pick) entries[kind] = { body: pick.body, source: pick.source, scope: pick.channel_id ? 'channel' : 'all brands', updatedAt: pick.updated_at };
  }
  return { channelId: ch, entries, bestTitles: bestTitles(ch) };
}

/** The block every agent prompt gets. Empty string when nothing is known yet. */
export function text(channelId) {
  const k = get(channelId);
  const lines = [];
  for (const kind of KINDS) if (k.entries[kind]) lines.push(`${LABEL[kind]}: ${k.entries[kind].body.replace(/\s+\n/g, '\n')}`);
  if (k.bestTitles.length) lines.push(`BEST TITLES SO FAR (this channel's own breakouts — learn the pattern, never copy): ${k.bestTitles.map(t => `"${t.title}" (${t.x}× ${t.format})`).join('; ')}`);
  return lines.length ? `KNOWLEDGE BASE (the owner's rules — follow them over any general advice):\n${lines.join('\n')}` : '';
}

/** Overview for the UI and the agent map. */
export function overview(channels) {
  return channels.map(c => {
    const k = get(c.id);
    return { channelId: c.id, title: c.title, filled: Object.keys(k.entries), missing: KINDS.filter(x => !k.entries[x]), bestTitles: k.bestTitles.length };
  });
}

/**
 * Voice learner: drafts a VOICE entry from the channel's own titles and descriptions when the owner hasn't written
 * one. Needs an `ask(feature, prompt)` function (the AI provider).
 */
export async function learnVoice(channelId, { ask, force = false } = {}) {
  const ch = scope(channelId);
  if (!ch) throw err('learnVoice needs a channel');
  const cur = get(ch).entries.voice;
  if (cur && cur.scope === 'channel' && (cur.source === 'owner' || !force)) return { skipped: cur.source === 'owner' ? 'owner wrote this voice' : 'already drafted', entry: cur };
  const vids = db.prepare('SELECT title, description, is_short FROM videos WHERE channel_id = ? ORDER BY published_at DESC LIMIT 40').all(ch);
  if (vids.length < 3) return { skipped: 'not enough uploads to learn from' };
  const chan = db.prepare('SELECT title, description FROM channels WHERE id = ?').get(ch) || {};
  const sample = vids.map(v => `- ${v.title}${v.description ? ' :: ' + v.description.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').slice(0, 160) : ''}`).join('\n');
  const body = await ask('knowledge_voice', `Describe the writing voice of the YouTube channel "${chan.title}" so other writers can match it. Channel description: ${(chan.description || '').replace(/\s+/g, ' ').slice(0, 300)}
Recent titles and description openings:
${sample}

Write 5-7 short lines: who it talks to, tone, sentence length, words and phrases it uses, words it avoids, how titles are built. Describe only what the samples show; no praise, no advice. Plain text, no headings.`);
  return set(ch, 'voice', String(body).trim(), { source: 'auto' });
}
