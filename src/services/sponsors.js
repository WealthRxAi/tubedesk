// Sponsor desk: five agents.
//  brand finder   — reads the descriptions of competitors' (and your niche's) uploads already in TubeDesk and pulls
//                   out the brands paying creators like you ("use code …", "sponsored by …", "% off …").
//  contact finder — looks on each brand's own site for a partnerships/creator address.
//  pitch writer   — drafts a short pitch from your channel's real numbers and your sponsor rules, then asks for your
//                   yes on the phone. Approved pitches go out from Mail on this Mac.
//  deal tracker   — every deal you agree: amount, deliverables, invoice, due date, paid.
//  invoice chaser — when an invoice is past due, drafts a polite reminder and asks for your yes before sending it.
import { spawn } from 'node:child_process';
import { db, getSetting, registerSchema } from '../db.js';
import * as approvals from './approvals.js';

const err = (m, status = 400) => Object.assign(new Error(m), { status });
const ts = s => new Date(String(s).replace(' ', 'T') + 'Z').getTime(); // SQLite datetime() is UTC

registerSchema(`
CREATE TABLE IF NOT EXISTS sponsor_brands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mentions INTEGER NOT NULL DEFAULT 0,
  channels_json TEXT NOT NULL DEFAULT '[]',   -- channel titles that ran it
  owned_json TEXT NOT NULL DEFAULT '[]',      -- your channels whose competitors ran it
  evidence_json TEXT NOT NULL DEFAULT '[]',   -- [{videoId, channel, line, published}]
  first_seen TEXT, last_seen TEXT,
  contact_email TEXT, contact_source TEXT, contact_checked_at TEXT,
  status TEXT NOT NULL DEFAULT 'found',       -- found | pitched | replied | deal | passed
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sponsor_pitches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id INTEGER NOT NULL REFERENCES sponsor_brands(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'awaiting_approval',  -- awaiting_approval | sent | failed | denied
  approval_id INTEGER,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);
CREATE TABLE IF NOT EXISTS sponsor_deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id INTEGER REFERENCES sponsor_brands(id) ON DELETE SET NULL,
  brand_name TEXT NOT NULL,
  channel_id TEXT,
  contact_email TEXT,
  deliverables TEXT,
  amount REAL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'agreed',       -- agreed | invoiced | paid | cancelled
  invoice_number TEXT,
  invoiced_at TEXT, due_at TEXT, paid_at TEXT,
  chase_count INTEGER NOT NULL DEFAULT 0, last_chased_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// ======================= brand finder =======================
// Lines that say "someone paid for this mention".
const SPONSOR_LINE = /\b(sponsor(?:ed)?|thanks? to|partner(?:ed)? with|brought to you|use (?:my )?code|promo code|discount code|coupon|\d{1,2}\s?% off|% discount|free (?:trial|month|credits)|try .{1,30} free|first month|sign up (?:at|with|for|through)|using my link|check out|go to|get \d+%)/i;
const CODE_WORD = /\b[Cc]ode [A-Z0-9]{4,}\b/; // "Code NATEHERK" (a coupon), not "Code Hosting"
const isSponsorLine = t => SPONSOR_LINE.test(t) || CODE_WORD.test(t);
// Lines about the creator's own stuff.
const OWN_LINE = /\b(my (?:free )?(?:resources|community|course|newsletter|playbook|template|book|merch|store|school|website|podcast|socials?)|join (?:my|the) |follow me|subscribe|patreon|merch|my discord|business inquiries|for business|contact me|email me|resources? doc|free (?:guide|checklist|template|cheat ?sheet|resources?|prompts?|pdf|download)|get every .{0,40}prompt|all \d+ (?:stories|prompts|tools)|scroll through)\b/i;
const SKIP_DOMAINS = new Set(['youtube.com', 'youtu.be', 'instagram.com', 'tiktok.com', 'twitter.com', 'x.com', 'facebook.com', 'fb.com', 'linkedin.com', 'threads.net', 'patreon.com', 'discord.gg', 'discord.com', 'linktr.ee', 'beacons.ai', 'stan.store', 'skool.com', 'gumroad.com', 'substack.com', 'medium.com', 'github.com', 'google.com', 'goo.gl', 'bit.ly', 'tinyurl.com', 'geni.us', 'amzn.to', 'amazon.com', 'kit.co', 'spoti.fi', 'spotify.com', 'apple.com', 'apple.co', 'reddit.com', 'twitch.tv', 'wikipedia.org', 'buymeacoffee.com', 'ko-fi.com', 'calendly.com', 'notion.so', 'notion.site', 'typeform.com', 'forms.gle', 'docs.google.com', 'drive.google.com', 'ow.ly', 'rebrand.ly', 'shorturl.at', 'cutt.ly', 'lnk.to', 'hyperurl.co', 'snapchat.com', 'pinterest.com', 'whatsapp.com', 't.me', 'telegram.me', 'app.link', 'onelink.me', 'page.link', 'hubs.la', 'hubs.ly', 'short.gy', 'rb.gy', 't.co', 'dub.sh', 'lnkd.in', 'shor.by', 'msha.ke', 'openai.com', 'chatgpt.com', 'anthropic.com', 'claude.ai']);
const TWO_LEVEL = new Set(['co.uk', 'com.au', 'co.in', 'co.nz', 'com.br', 'co.jp', 'com.mx', 'co.za', 'com.sg']);

export function registrableDomain(host) {
  const h = String(host || '').toLowerCase().replace(/^www\d?\./, '').replace(/\.$/, '');
  const parts = h.split('.').filter(Boolean);
  if (parts.length < 2) return null;
  const last2 = parts.slice(-2).join('.');
  return TWO_LEVEL.has(last2) && parts.length >= 3 ? parts.slice(-3).join('.') : last2;
}
export const brandName = domain => { const label = String(domain).split('.')[0]; return label ? label.charAt(0).toUpperCase() + label.slice(1) : domain; };

/** Sponsor mentions in one description → [{domain, name, line}]. Pure, so it can be tested. */
export function extractSponsors(description, { ownDomains = [], channelTitle = '' } = {}) {
  const own = new Set(ownDomains.map(registrableDomain).filter(Boolean));
  const titleKey = String(channelTitle).toLowerCase().replace(/[^a-z0-9]/g, '');
  const isOwnName = d => { const label = d.split('.')[0].replace(/[^a-z0-9]/g, ''); return titleKey.length >= 4 && label.length >= 4 && (titleKey.includes(label) || label.includes(titleKey)); };
  const out = new Map();
  const lines = String(description || '').split(/\r?\n/);
  lines.forEach((line, i) => {
    const urls = line.match(/https?:\/\/[^\s)>\]"']+/gi);
    if (!urls) return;
    // A URL alone on its line belongs to the line above ("Use code X for 10% off:\nhttps://…").
    const context = line.replace(/https?:\/\/\S+/g, '').trim().length >= 4 ? line : `${lines[i - 1] || ''} ${line}`;
    if (!isSponsorLine(context) || OWN_LINE.test(context)) return;
    for (const u of urls) {
      let host; try { host = new URL(u).hostname; } catch { continue; }
      const d = registrableDomain(host);
      if (!d || SKIP_DOMAINS.has(d) || own.has(d) || out.has(d) || isOwnName(d)) continue;
      out.set(d, { domain: d, name: brandName(d), line: context.replace(/\s+/g, ' ').trim().slice(0, 220) });
    }
  });
  return [...out.values()];
}

/** Domains a channel links to in most of its uploads are its own (its course, its community), not sponsors. */
function houseDomains(channelId) {
  const vids = db.prepare('SELECT description FROM videos WHERE channel_id = ? ORDER BY published_at DESC LIMIT 40').all(channelId);
  if (vids.length < 5) return [];
  const count = new Map();
  for (const v of vids) {
    const seen = new Set();
    for (const u of String(v.description || '').match(/https?:\/\/[^\s)>\]"']+/gi) || []) { try { const d = registrableDomain(new URL(u).hostname); if (d) seen.add(d); } catch { /* skip */ } }
    for (const d of seen) count.set(d, (count.get(d) || 0) + 1);
  }
  return [...count].filter(([, n]) => n / vids.length >= 0.8).map(([d]) => d);
}

/**
 * Scan competitor uploads (and the outlier index's channels when they are tracked) for sponsors. Brands seen on more
 * channels and more recently rank higher. Returns the ranked list.
 */
export function findBrands({ days = 180 } = {}) {
  const links = db.prepare("SELECT l.owned_channel_id AS owned, l.competitor_channel_id AS comp, c.title FROM competitor_links l JOIN channels c ON c.id = l.competitor_channel_id").all();
  const byComp = new Map();
  for (const l of links) { const e = byComp.get(l.comp) || { title: l.title, owned: new Set() }; e.owned.add(l.owned); byComp.set(l.comp, e); }
  const ownedTitles = Object.fromEntries(db.prepare("SELECT id, title FROM channels WHERE kind = 'owned'").all().map(c => [c.id, c.title]));
  const ownedDomains = db.prepare("SELECT v.description FROM videos v JOIN channels c ON c.id = v.channel_id WHERE c.kind = 'owned'").all()
    .flatMap(v => (String(v.description || '').match(/https?:\/\/[^\s)>\]"']+/gi) || [])).map(u => { try { return registrableDomain(new URL(u).hostname); } catch { return null; } }).filter(Boolean);
  const found = new Map();
  let scanned = 0;
  for (const [compId, info] of byComp) {
    const house = houseDomains(compId);
    const vids = db.prepare("SELECT id, description, published_at FROM videos WHERE channel_id = ? AND published_at >= datetime('now', ?)").all(compId, `-${days} days`);
    for (const v of vids) {
      scanned++;
      for (const s of extractSponsors(v.description, { ownDomains: [...house, ...ownedDomains], channelTitle: info.title })) {
        const e = found.get(s.domain) || { ...s, mentions: 0, channels: new Set(), owned: new Set(), evidence: [], first: v.published_at, last: v.published_at };
        e.mentions++; e.channels.add(info.title); info.owned.forEach(o => e.owned.add(o));
        if (e.evidence.length < 5) e.evidence.push({ videoId: v.id, channel: info.title, line: s.line, published: v.published_at?.slice(0, 10) });
        if (v.published_at < e.first) e.first = v.published_at; if (v.published_at > e.last) e.last = v.published_at;
        found.set(s.domain, e);
      }
    }
  }
  const up = db.prepare(`INSERT INTO sponsor_brands (domain, name, mentions, channels_json, owned_json, evidence_json, first_seen, last_seen)
    VALUES (@domain, @name, @mentions, @channels, @owned, @evidence, @first, @last)
    ON CONFLICT(domain) DO UPDATE SET mentions = excluded.mentions, channels_json = excluded.channels_json, owned_json = excluded.owned_json,
      evidence_json = excluded.evidence_json, first_seen = MIN(IFNULL(sponsor_brands.first_seen, excluded.first_seen), excluded.first_seen),
      last_seen = MAX(IFNULL(sponsor_brands.last_seen, excluded.last_seen), excluded.last_seen), updated_at = datetime('now')`);
  db.transaction(() => { for (const e of found.values()) up.run({ domain: e.domain, name: e.name, mentions: e.mentions, channels: JSON.stringify([...e.channels]), owned: JSON.stringify([...e.owned]), evidence: JSON.stringify(e.evidence), first: e.first, last: e.last }); })();
  return { scanned, competitors: byComp.size, brands: found.size, top: listBrands({ limit: 15 }).map(b => ({ name: b.name, domain: b.domain, channels: b.channels.length, mentions: b.mentions })), ownedTitles };
}

function pubBrand(b) {
  if (!b) return null;
  const J = s => { try { return JSON.parse(s || '[]'); } catch { return []; } };
  const channels = J(b.channels_json);
  const daysAgo = b.last_seen ? Math.round((Date.now() - new Date(b.last_seen)) / 86400000) : null;
  return { id: b.id, name: b.name, domain: b.domain, mentions: b.mentions, channels, ownedChannels: J(b.owned_json), evidence: J(b.evidence_json), firstSeen: b.first_seen?.slice(0, 10), lastSeen: b.last_seen?.slice(0, 10), lastSeenDaysAgo: daysAgo, contactEmail: b.contact_email, contactSource: b.contact_source, status: b.status, notes: b.notes, fit: brandScore({ channels: channels.length, mentions: b.mentions, daysAgo }) };
}
/** 0–100: on several channels, often, recently. */
export function brandScore({ channels = 0, mentions = 0, daysAgo = null }) {
  const spread = Math.min(1, channels / 3), freq = Math.min(1, Math.log2(1 + mentions) / 4), fresh = daysAgo === null ? 0.3 : Math.max(0, 1 - daysAgo / 120);
  return Math.round(100 * (0.45 * spread + 0.25 * freq + 0.3 * fresh));
}
export function listBrands({ status = null, owned = null, limit = 100 } = {}) {
  let rows = db.prepare(`SELECT * FROM sponsor_brands ${status ? 'WHERE status = ?' : ''}`).all(...(status ? [status] : [])).map(pubBrand);
  if (owned) rows = rows.filter(b => b.ownedChannels.includes(owned));
  return rows.sort((a, b) => b.fit - a.fit || b.mentions - a.mentions).slice(0, limit);
}
export const getBrand = id => pubBrand(db.prepare('SELECT * FROM sponsor_brands WHERE id = ?').get(id));
export function updateBrand(id, { status, notes, contactEmail } = {}) {
  if (!getBrand(id)) throw err('brand not found', 404);
  if (status && !['found', 'pitched', 'replied', 'deal', 'passed'].includes(status)) throw err('status: found | pitched | replied | deal | passed');
  if (contactEmail !== undefined && contactEmail && !EMAIL.test(contactEmail)) throw err('contactEmail is not an email address');
  db.prepare(`UPDATE sponsor_brands SET status = COALESCE(?, status), notes = COALESCE(?, notes), contact_email = CASE WHEN ? THEN ? ELSE contact_email END, contact_source = CASE WHEN ? THEN 'owner' ELSE contact_source END, updated_at = datetime('now') WHERE id = ?`)
    .run(status || null, notes ?? null, contactEmail !== undefined ? 1 : 0, contactEmail || null, contactEmail !== undefined ? 1 : 0, id);
  return getBrand(id);
}

// ======================= contact finder =======================
const EMAIL = /^[^\s@<>()"]+@[^\s@<>()"]+\.[a-z]{2,}$/i;
const PREFER = ['partnerships', 'partnership', 'partners', 'partner', 'sponsorships', 'sponsorship', 'sponsors', 'creators', 'creator', 'influencers', 'influencer', 'affiliates', 'affiliate', 'collabs', 'collab', 'marketing', 'growth', 'brand', 'media', 'press', 'pr', 'hello', 'hi', 'contact', 'info', 'team'];
const NEVER = /^(no-?reply|noreply|donotreply|privacy|legal|abuse|security|dpo|gdpr|careers|jobs|hr|billing|invoices?|accounting|support|help|admin|webmaster|postmaster)@/i;
/** Rank email addresses found on a brand's site. Pure. */
export function pickContact(emails, domain) {
  const d = registrableDomain(domain);
  const cands = [...new Set(emails.map(e => e.toLowerCase().replace(/^mailto:/, '').split('?')[0]))]
    .filter(e => EMAIL.test(e) && !NEVER.test(e) && !/\.(png|jpe?g|gif|svg|webp)$/.test(e) && registrableDomain(e.split('@')[1]) === d);
  const rank = e => { const local = e.split('@')[0]; const i = PREFER.findIndex(p => local === p || local.startsWith(p + '.') || local.startsWith(p + '-') || local.startsWith(p + '_') || local.includes(p)); return i < 0 ? PREFER.length : i; };
  return cands.sort((a, b) => rank(a) - rank(b))[0] || null;
}
const deps = {
  fetchText: async url => { const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', accept: 'text/html' } }); if (!r.ok) throw new Error(String(r.status)); return (await r.text()).slice(0, 600_000); },
  ask: async (...a) => (await import('./ai.js')).ask(...a),
  sendMail: msg => sendMailApp(msg),
  channelContext: async id => (await import('./coach.js')).channelContext(id, { videos: 15 }),
};
export function _setDeps(over) { Object.assign(deps, over); }
const CONTACT_PATHS = ['', '/contact', '/contact-us', '/partners', '/partnerships', '/affiliates', '/affiliate', '/creators', '/influencers', '/press', '/about'];

export async function findContact(brandId, { force = false } = {}) {
  const b = db.prepare('SELECT * FROM sponsor_brands WHERE id = ?').get(brandId);
  if (!b) throw err('brand not found', 404);
  if (!force && (b.contact_source === 'owner' || (b.contact_checked_at && Date.now() - ts(b.contact_checked_at) < 30 * 86400000))) return { brand: b.name, email: b.contact_email, cached: true };
  const emails = [], tried = [];
  for (const p of CONTACT_PATHS) {
    const url = `https://${b.domain}${p}`;
    try {
      const html = await deps.fetchText(url);
      tried.push(url);
      emails.push(...(html.match(/mailto:[^"'\s>?]+/gi) || []), ...(html.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []));
      const best = pickContact(emails, b.domain);
      if (best && /^(partner|sponsor|creator|influenc|affiliat|collab)/.test(best)) break; // good enough, stop early
    } catch { tried.push(url + ' (no page)'); }
  }
  const email = pickContact(emails, b.domain);
  db.prepare("UPDATE sponsor_brands SET contact_email = COALESCE(?, contact_email), contact_source = CASE WHEN ? IS NOT NULL THEN 'site' ELSE contact_source END, contact_checked_at = datetime('now') WHERE id = ?").run(email, email, brandId);
  return { brand: b.name, email, pagesChecked: tried.length };
}

// ======================= pitch writer =======================
function channelNumbers(channelId) {
  const ch = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
  if (!ch) throw err('unknown channel', 404);
  const v30 = db.prepare("SELECT COUNT(*) AS n, SUM(view_count) AS views FROM videos WHERE channel_id = ? AND published_at >= datetime('now', '-30 days')").get(channelId);
  return { ch, uploads30: v30.n || 0, views30: v30.views || 0 };
}
export function footer() {
  const f = getSetting('sponsor_footer', '');
  return f ? `\n\n--\n${f}` : '';
}

/** Draft a pitch for brand → channel and file it for approval (or send at once when sponsor_autosend is on). */
export async function pitch(brandId, channelId, { to = null, send = null } = {}) {
  const b = getBrand(brandId);
  if (!b) throw err('brand not found', 404);
  const { ch, uploads30, views30 } = channelNumbers(channelId);
  const email = to || b.contactEmail;
  if (!email || !EMAIL.test(email)) throw err(`No contact address for ${b.name} yet: run find_contact, or pass "to".`);
  const prior = db.prepare("SELECT id, status, created_at FROM sponsor_pitches WHERE brand_id = ? AND channel_id = ? AND status IN ('awaiting_approval','sent') AND created_at >= datetime('now', '-90 days')").get(brandId, channelId);
  if (prior) throw err(`${b.name} already has a pitch for ${ch.title} (${prior.status}, ${prior.created_at.slice(0, 10)}). One pitch per brand per channel every 90 days.`, 409);
  const { text: knowledgeText } = await import('./knowledge.js');
  const kb = knowledgeText(channelId);
  const ctx = await deps.channelContext(channelId).catch(() => '');
  const sender = getSetting('sponsor_sender_name', '') || 'the channel owner';
  const out = await deps.ask('sponsor_pitch', `${ctx}\n\n${kb}\n\nWrite a cold sponsorship pitch email from ${sender}, who runs the YouTube channel "${ch.title}"${ch.handle ? ` (${ch.handle})` : ''}, to ${b.name} (${b.domain}).
Facts you may use (use no other numbers): ${ch.subscriber_count} subscribers; ${uploads30} uploads and ${views30} views on uploads from the last 30 days; ${b.name} has sponsored similar channels: ${b.channels.slice(0, 3).join(', ') || 'channels in this niche'}.
Rules: under 110 words; plain text; first line says who he is and why this brand fits this audience in one sentence; one concrete offer (one integrated mention in an upcoming video); a simple call to action (a reply to get the media kit or rates); no flattery, no hype words, no emojis, no fake urgency; follow the SPONSOR RULES above if there are any.
Return JSON {"subject":"under 60 characters","body":"the email body, ending with ${sender}'s first name"}`, { json: true });
  const subject = String(out.subject || `${ch.title} × ${b.name}`).slice(0, 120);
  const body = String(out.body || '').trim() + footer();
  if (body.length < 40) throw err('The pitch writer returned an empty draft; try again.');
  const r = db.prepare('INSERT INTO sponsor_pitches (brand_id, channel_id, to_email, subject, body) VALUES (?, ?, ?, ?, ?)').run(brandId, channelId, email, subject, body);
  const pitchId = Number(r.lastInsertRowid);
  const auto = send ?? getSetting('sponsor_autosend', '0') === '1';
  if (auto) return { pitch: getPitch(pitchId), sent: await sendPitch(pitchId) };
  const a = await approvals.request({ kind: 'sponsor_pitch', title: `Pitch ${b.name} for ${ch.title}`, summary: `To: ${email}\nSubject: ${subject}\n\n${body}`, payload: { pitchId, dedupeKey: `pitch:${pitchId}` }, requestedBy: 'pitch writer' });
  db.prepare('UPDATE sponsor_pitches SET approval_id = ? WHERE id = ?').run(a.approval.id, pitchId);
  return { pitch: getPitch(pitchId), approval: a.approval, notified: a.notified };
}
export const getPitch = id => db.prepare('SELECT p.*, b.name AS brand FROM sponsor_pitches p JOIN sponsor_brands b ON b.id = p.brand_id WHERE p.id = ?').get(id) || null;
export const listPitches = ({ limit = 50 } = {}) => db.prepare('SELECT p.*, b.name AS brand FROM sponsor_pitches p JOIN sponsor_brands b ON b.id = p.brand_id ORDER BY p.id DESC LIMIT ?').all(limit);

export async function sendPitch(pitchId) {
  const p = getPitch(pitchId);
  if (!p) throw err('pitch not found', 404);
  if (p.status === 'sent') return { already: true, sentAt: p.sent_at };
  try {
    await deps.sendMail({ to: p.to_email, subject: p.subject, body: p.body, from: getSetting('sponsor_from_address', '') });
    db.prepare("UPDATE sponsor_pitches SET status = 'sent', sent_at = datetime('now'), error = NULL WHERE id = ?").run(pitchId);
    db.prepare("UPDATE sponsor_brands SET status = CASE WHEN status = 'found' THEN 'pitched' ELSE status END, updated_at = datetime('now') WHERE id = ?").run(p.brand_id);
    return { sent: true, to: p.to_email };
  } catch (e) {
    db.prepare("UPDATE sponsor_pitches SET status = 'failed', error = ? WHERE id = ?").run(e.message.slice(0, 500), pitchId);
    throw e;
  }
}

// ======================= deals + invoice chaser =======================
const pubDeal = d => d && { ...d, overdueDays: d.status === 'invoiced' && d.due_at && !d.paid_at ? Math.max(0, Math.floor((Date.now() - new Date(d.due_at + 'T23:59:59')) / 86400000)) : 0 };
export function addDeal({ brandId = null, brandName = null, channelId = null, contactEmail = null, deliverables = '', amount = null, currency = 'USD', notes = '' } = {}) {
  const b = brandId ? getBrand(brandId) : null;
  const name = b?.name || brandName;
  if (!name) throw err('brandId or brandName is required');
  if (contactEmail && !EMAIL.test(contactEmail)) throw err('contactEmail is not an email address');
  const r = db.prepare('INSERT INTO sponsor_deals (brand_id, brand_name, channel_id, contact_email, deliverables, amount, currency, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(b?.id || null, name, channelId, contactEmail || b?.contactEmail || null, deliverables, amount === null || amount === '' ? null : Number(amount), currency, notes);
  if (b) db.prepare("UPDATE sponsor_brands SET status = 'deal', updated_at = datetime('now') WHERE id = ?").run(b.id);
  return getDeal(r.lastInsertRowid);
}
export const getDeal = id => pubDeal(db.prepare('SELECT * FROM sponsor_deals WHERE id = ?').get(id));
export const listDeals = ({ status = null } = {}) => db.prepare(`SELECT * FROM sponsor_deals ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC`).all(...(status ? [status] : [])).map(pubDeal);
export function updateDeal(id, body = {}) {
  const d = getDeal(id);
  if (!d) throw err('deal not found', 404);
  const f = {};
  for (const k of ['deliverables', 'amount', 'currency', 'notes', 'invoice_number', 'contact_email']) if (body[k] !== undefined) f[k] = body[k];
  if (body.invoiceNumber !== undefined) f.invoice_number = body.invoiceNumber;
  if (body.contactEmail !== undefined) f.contact_email = body.contactEmail;
  if (f.contact_email && !EMAIL.test(f.contact_email)) throw err('contactEmail is not an email address');
  const day = s => (s ? String(s).slice(0, 10) : null);
  if (body.status === 'invoiced' || body.invoicedAt) { f.status = 'invoiced'; f.invoiced_at = day(body.invoicedAt) || new Date().toISOString().slice(0, 10); f.due_at = day(body.dueAt) || new Date(Date.now() + Number(getSetting('sponsor_invoice_terms_days', 30)) * 86400000).toISOString().slice(0, 10); }
  else if (body.dueAt) f.due_at = day(body.dueAt);
  if (body.status === 'paid' || body.paidAt) { f.status = 'paid'; f.paid_at = day(body.paidAt) || new Date().toISOString().slice(0, 10); }
  if (body.status === 'cancelled' || body.status === 'agreed') f.status = body.status;
  if (!Object.keys(f).length) return d;
  db.prepare(`UPDATE sponsor_deals SET ${Object.keys(f).map(k => `${k} = @${k}`).join(', ')}, updated_at = datetime('now') WHERE id = @id`).run({ ...f, id });
  return getDeal(id);
}

export function chaseText(d) {
  const sender = getSetting('sponsor_sender_name', '') || '';
  const amt = d.amount ? ` for ${d.currency} ${Number(d.amount).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}` : '';
  const ref = d.invoice_number ? ` ${d.invoice_number}` : '';
  const subject = `Invoice${ref}${amt} — ${d.overdueDays} day${d.overdueDays === 1 ? '' : 's'} past due`;
  const body = `Hi,\n\nA quick reminder that invoice${ref}${amt}${d.deliverables ? ` (${d.deliverables})` : ''} was due on ${d.due_at}. Could you let me know when it is scheduled for payment, or if you need anything from me to process it?\n\nThanks,\n${sender}${footer()}`;
  return { subject, body };
}
/** Past-due invoices → one reminder each (at most weekly, at most 4), each waiting for the owner's yes. */
export async function chaseInvoices({ send = null } = {}) {
  const due = listDeals({ status: 'invoiced' }).filter(d => d.overdueDays >= 1 && d.contact_email && (!d.last_chased_at || Date.now() - ts(d.last_chased_at) >= 7 * 86400000) && d.chase_count < 4);
  const out = [];
  for (const d of due) {
    const { subject, body } = chaseText(d);
    const auto = send ?? getSetting('sponsor_autosend', '0') === '1';
    db.prepare("UPDATE sponsor_deals SET last_chased_at = datetime('now') WHERE id = ?").run(d.id); // don't re-ask tomorrow
    if (auto) { await deps.sendMail({ to: d.contact_email, subject, body, from: getSetting('sponsor_from_address', '') }); db.prepare('UPDATE sponsor_deals SET chase_count = chase_count + 1 WHERE id = ?').run(d.id); out.push({ deal: d.id, sent: true }); continue; }
    const a = await approvals.request({ kind: 'invoice_chase', title: `Chase ${d.brand_name}: ${d.overdueDays} days overdue`, summary: `To: ${d.contact_email}\nSubject: ${subject}\n\n${body}`, payload: { dealId: d.id, to: d.contact_email, subject, body, dedupeKey: `chase:${d.id}` }, requestedBy: 'invoice chaser' });
    out.push({ deal: d.id, approval: a.approval.id });
  }
  return { checked: listDeals({ status: 'invoiced' }).length, chased: out };
}

// ======================= sending =======================
// Mail on this Mac sends from the account the owner already uses. Text is passed as argv, never as script.
const MAIL_SCRIPT = `on run argv
  set toAddr to item 1 of argv
  set subj to item 2 of argv
  set bodyText to item 3 of argv
  set fromAddr to item 4 of argv
  tell application "Mail"
    set m to make new outgoing message with properties {subject:subj, content:bodyText, visible:false}
    if fromAddr is not "" then set sender of m to fromAddr
    tell m to make new to recipient at end of to recipients with properties {address:toAddr}
    send m
  end tell
end run`;
export function sendMailApp({ to, subject, body, from = '' }) {
  if (!EMAIL.test(String(to || ''))) return Promise.reject(err(`not an email address: ${to}`));
  if (process.platform !== 'darwin' && !process.env.TUBEDESK_OSASCRIPT) return Promise.reject(err('Sending email needs TubeDesk on a Mac with Mail set up.'));
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.TUBEDESK_OSASCRIPT || '/usr/bin/osascript', ['-', to, String(subject), String(body), String(from || '')], { stdio: ['pipe', 'pipe', 'pipe'] });
    let e = '';
    p.stderr.on('data', d => { e += d; });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve({ sent: true }) : reject(new Error(`Mail could not send: ${e.trim() || 'osascript exited ' + code}. Open Mail on this Mac, add your email account, and allow TubeDesk to control Mail (System Settings → Privacy & Security → Automation).`)));
    p.stdin.end(MAIL_SCRIPT);
  });
}

approvals.register('invoice_chase', async p => {
  await deps.sendMail({ to: p.to, subject: p.subject, body: p.body, from: getSetting('sponsor_from_address', '') });
  db.prepare('UPDATE sponsor_deals SET chase_count = chase_count + 1 WHERE id = ?').run(p.dealId);
  return { sent: true, to: p.to };
});
// a denied pitch is closed, so the daily run doesn't draft it again for 90 days
const denyPitch = p => db.prepare("UPDATE sponsor_pitches SET status = 'denied' WHERE id = ?").run(p.pitchId);
const pitchExec = async p => sendPitch(p.pitchId);
pitchExec.onDeny = denyPitch;
approvals.register('sponsor_pitch', pitchExec);

// ======================= the daily desk run =======================
/**
 * Find brands, find contacts for the best new ones, and draft up to sponsor_pitches_per_day pitches (one per brand,
 * for the owned channel whose competitors ran it), each waiting for the owner's yes. Then chase past-due invoices.
 */
export async function dailyRun({ log = () => {} } = {}) {
  const found = findBrands();
  log(`[sponsors] ${found.brands} brands from ${found.scanned} competitor uploads`);
  const perDay = Math.max(0, Number(getSetting('sponsor_pitches_per_day', 2)));
  const minFit = Number(getSetting('sponsor_min_fit', 45));
  const owned = new Set(db.prepare("SELECT id FROM channels WHERE kind = 'owned'").all().map(r => r.id));
  const enabled = String(getSetting('sponsor_channels', '') || '').split(',').map(s => s.trim()).filter(Boolean);
  const cands = listBrands({ status: 'found' }).filter(b => b.fit >= minFit && b.ownedChannels.some(o => owned.has(o) && (!enabled.length || enabled.includes(o))));
  const drafted = [], skipped = [];
  for (const b of cands) {
    if (drafted.length >= perDay) break;
    const c = await findContact(b.id).catch(e => ({ error: e.message }));
    if (!c.email) { skipped.push({ brand: b.name, why: 'no contact address on its site' }); continue; }
    const channelId = b.ownedChannels.find(o => owned.has(o) && (!enabled.length || enabled.includes(o)));
    try { const r = await pitch(b.id, channelId); drafted.push({ brand: b.name, channel: channelId, approval: r.approval?.id ?? null, sent: !!r.sent }); }
    catch (e) { skipped.push({ brand: b.name, why: e.message.slice(0, 160) }); }
  }
  const chase = await chaseInvoices().catch(e => ({ error: e.message }));
  return { brands: found.brands, scanned: found.scanned, drafted, skipped: skipped.slice(0, 10), chase };
}

export function summary() {
  const n = sql => { try { return db.prepare(sql).get().n || 0; } catch { return 0; } };
  return {
    brands: n('SELECT COUNT(*) AS n FROM sponsor_brands'),
    withContact: n('SELECT COUNT(*) AS n FROM sponsor_brands WHERE contact_email IS NOT NULL'),
    pitchesSent: n("SELECT COUNT(*) AS n FROM sponsor_pitches WHERE status = 'sent'"),
    awaiting: n("SELECT COUNT(*) AS n FROM sponsor_pitches WHERE status = 'awaiting_approval'"),
    deals: n("SELECT COUNT(*) AS n FROM sponsor_deals WHERE status != 'cancelled'"),
    overdue: listDeals({ status: 'invoiced' }).filter(d => d.overdueDays > 0).length,
    unpaid: n("SELECT IFNULL(SUM(amount),0) AS n FROM sponsor_deals WHERE status = 'invoiced'"),
    paid: n("SELECT IFNULL(SUM(amount),0) AS n FROM sponsor_deals WHERE status = 'paid'"),
  };
}
