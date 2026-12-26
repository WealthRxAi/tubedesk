// Titles, descriptions, tags, chapters, thumbnails, staged metadata edits.
import fs from 'node:fs';
import path from 'node:path';
import { db, dataDir, CLOUD } from '../db.js';
import { assertPublicUrl, fetchPublic } from '../lib/net-guard.js';
import { ytGet, ytWrite, suggest } from '../youtube/client.js';
import { getVideo } from './channels.js';
import * as ai from './ai.js';

const POWER_WORDS = ['secret', 'truth', 'never', 'mistake', 'finally', 'proven', 'nobody', 'actually', 'hidden', 'ultimate', 'real', 'exposed', 'shocking', 'free', 'fast', 'simple', 'easy', 'why', 'how', 'stop', 'instantly', 'worst', 'best', 'only', 'new', 'warning', 'terrifying', 'scary', 'creepy', 'insane', 'unbelievable', 'deadly', 'dangerous', 'forbidden', 'cursed', 'mysterious', 'disturbing'];
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'this', 'that', 'it', 'my', 'your', 'you', 'i', 'we', 'at', 'by', 'from', 'as', 'be']);

/** Heuristic title analysis. Every check is named so the creator can judge it; no CTR prediction is claimed. */
export function analyzeTitle(title, { keyword = '' } = {}) {
  const t = String(title || '').trim();
  const words = t.split(/\s+/).filter(Boolean);
  const checks = [];
  const push = (name, pass, weight, detail) => checks.push({ name, pass, weight, detail });
  push('Length 30–60 characters (fits most layouts)', t.length >= 30 && t.length <= 60, 15, `${t.length} characters`);
  push('No truncation risk (≤ 70 chars)', t.length <= 70, 10, t.length > 70 ? 'Titles over ~70 chars get cut on mobile' : 'OK');
  push('Opens with the hook (first 3 words carry the subject)', words.length >= 3 && !STOP.has(words[0].toLowerCase()), 10, words.slice(0, 3).join(' '));
  push('Contains a number or specific quantity', /\d/.test(t), 10, /\d/.test(t) ? 'Specific' : 'Consider adding a specific number, timeframe or amount');
  const pw = POWER_WORDS.filter(w => new RegExp(`\\b${w}\\b`, 'i').test(t));
  push('Uses 1–2 emotional/power words', pw.length >= 1 && pw.length <= 2, 10, pw.length ? pw.join(', ') : 'None found');
  push('Not overloaded with power words (≤ 2)', pw.length <= 2, 5, `${pw.length}`);
  push('Curiosity gap or stakes (question, contrast, "why", "what happens")', /\?|\bvs\b|\bwhy\b|\bwhat happens\b|\buntil\b|\bbut\b|\bwithout\b/i.test(t), 10, 'Looks for a question, contrast or consequence');
  const caps = words.filter(w => w.length > 2 && w === w.toUpperCase() && /[A-Z]/.test(w)).length;
  push('Uses at most one ALL-CAPS word', caps <= 1, 5, `${caps} all-caps words`);
  push('No clickbait punctuation (!!!, ???)', !/[!?]{2,}/.test(t), 5, 'OK');
  push('No spammy hashtags/emoji clutter', (t.match(/#/g) || []).length <= 1 && (t.match(/[\u{1F300}-\u{1FAFF}]/gu) || []).length <= 1, 5, 'OK');
  if (keyword) {
    const k = keyword.toLowerCase();
    push(`Target keyword present ("${keyword}")`, t.toLowerCase().includes(k), 15, t.toLowerCase().includes(k) ? 'Found' : 'Missing');
    push('Keyword appears in the first half of the title', t.toLowerCase().indexOf(k) >= 0 && t.toLowerCase().indexOf(k) < t.length / 2, 5, 'Front-loading helps search snippets');
  }
  const total = checks.reduce((s, c) => s + c.weight, 0);
  const got = checks.reduce((s, c) => s + (c.pass ? c.weight : 0), 0);
  return { title: t, score: Math.round((got / total) * 100), checks, note: 'Heuristic checklist, not a CTR prediction. Real CTR comes from YouTube Studio impressions (import under Analytics → Studio import).' };
}

export function analyzeDescription(description = '', { keyword = '' } = {}) {
  const d = String(description || '');
  const lines = d.split('\n');
  const firstLine = lines.slice(0, 2).join(' ');
  const timestamps = d.match(/^(\d{1,2}:)?\d{1,2}:\d{2}\s+\S/gm) || [];
  const links = d.match(/https?:\/\/\S+/g) || [];
  const hashtags = d.match(/#\w+/g) || [];
  const checks = [
    { name: 'First 150 characters state the payoff (shown above the fold)', pass: firstLine.length >= 60, detail: `${firstLine.length} chars in the opening` },
    { name: 'Length ≥ 200 words (context for search)', pass: d.split(/\s+/).filter(Boolean).length >= 200, detail: `${d.split(/\s+/).filter(Boolean).length} words` },
    { name: 'Chapters present (≥ 3 timestamps, first at 0:00)', pass: timestamps.length >= 3 && /^0?0:00\s/m.test(d), detail: `${timestamps.length} timestamps` },
    { name: 'Hashtags ≤ 3 relevant', pass: hashtags.length > 0 && hashtags.length <= 3, detail: hashtags.join(' ') || 'none' },
    { name: 'Has links (resources, playlists, socials)', pass: links.length > 0, detail: `${links.length} links` },
    { name: 'Target keyword in first two lines', pass: keyword ? firstLine.toLowerCase().includes(keyword.toLowerCase()) : true, detail: keyword || 'no keyword given' },
    { name: 'Not keyword-stuffed (keyword ≤ 5 times)', pass: keyword ? (d.toLowerCase().split(keyword.toLowerCase()).length - 1) <= 5 : true, detail: '' },
  ];
  return { score: Math.round(100 * checks.filter(c => c.pass).length / checks.length), checks, timestamps: timestamps.length, links: links.length, hashtags };
}

export function validateChapters(text = '') {
  const lines = String(text).split('\n').map(l => l.trim()).filter(Boolean);
  const chapters = [];
  const errors = [];
  for (const l of lines) {
    const m = /^((?:\d{1,2}:)?\d{1,2}:\d{2})\s*[-–—]?\s*(.+)$/.exec(l);
    if (!m) { errors.push(`Not a chapter line: "${l}"`); continue; }
    const parts = m[1].split(':').map(Number);
    const sec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    chapters.push({ time: m[1], seconds: sec, label: m[2].trim() });
  }
  if (chapters.length && chapters[0].seconds !== 0) errors.push('First chapter must start at 0:00');
  if (chapters.length < 3) errors.push('YouTube needs at least 3 chapters');
  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].seconds <= chapters[i - 1].seconds) errors.push(`Chapter ${i + 1} is not later than chapter ${i}`);
    if (chapters[i].seconds - chapters[i - 1].seconds < 10) errors.push(`Chapter ${i + 1} is shorter than 10 seconds`);
  }
  return { valid: errors.length === 0, chapters, errors, formatted: chapters.map(c => `${c.time} ${c.label}`).join('\n') };
}

/** Candidate tags from title/description terms + autocomplete; no ranking promises. */
// Channel/creator names YouTube autocomplete appends to a seed ("<topic> sam and colby"). Using another creator's
// name as a tag is misleading metadata under YouTube policy, so those suggestions are dropped. Names come from
// channels TubeDesk already knows (owned + competitors) and from cached search results — no extra quota.
export function knownChannelNames() {
  const names = new Set();
  try { for (const r of db.prepare('SELECT title FROM channels').all()) if (r.title) names.add(r.title); } catch {}
  try {
    const rows = db.prepare(`SELECT value FROM api_cache WHERE value LIKE '%"channelTitle"%' LIMIT 400`).all();
    for (const r of rows) for (const m of r.value.matchAll(/"channelTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) names.add(m[1]);
  } catch {}
  return [...names];
}
/** Plain lowercase form of a text: links removed, accents folded (Nirvāṇa gives nirvana), apostrophes straightened. */
export const fold = s => String(s || '').replace(/https?:\/\/\S+|www\.\S+/gi, ' ').normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[’‘ʼ]/g, "'").toLowerCase();
/** A working file name left in place of a title: "TUM Short 31 FINAL", "IMG_2041", "episode export v3.mp4". */
export function isPlaceholderTitle(title = '') {
  const t = String(title).trim();
  if (/\.(mp4|mov|m4v|avi|mkv|webm)$/i.test(t)) return true;
  if (/^(img|vid|mov|dsc|pxl|gopr|untitled)[ _-]?\d+$/i.test(t)) return true;
  return /\d/.test(t) && /\b(final|draft|export|render|copy)(\s*v?\d+)?$/i.test(t);
}
const normTag = s => fold(s).replace(/'/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
export function filterTagCandidates(candidates, { channelNames = [], maxWords = 6, maxChars = 60 } = {}) {
  const names = channelNames.map(normTag).filter(n => n.length >= 4);
  const kept = [], excluded = [];
  for (const raw of candidates) {
    const t = normTag(raw);
    if (!t) continue;
    if (t.split(' ').length > maxWords || t.length > maxChars) { excluded.push({ tag: raw, reason: 'too long / title fragment' }); continue; }
    const hit = names.find(n => ` ${t} `.includes(` ${n} `));
    if (hit) { excluded.push({ tag: raw, reason: `names another channel (${hit})` }); continue; }
    if (!kept.includes(t)) kept.push(t);
  }
  return { kept, excluded };
}
// Seed from the title: the part before a real separator. Split on ":" "|" "(" "?" "!" "…" or a spaced dash,
// never on a hyphen inside a word ("Time-Traveled"), so seeds are whole phrases, not fragments.
export function titleSeed(title = '') {
  const seed = String(title).split(/\s[-–—]\s|[:|(?!…]/)[0].trim();
  return seed.split(/\s+/).length <= 6 ? seed : '';
}

/**
 * Phrases worth searching for inside a title. The title is cut at punctuation and at joining words (is, are, not,
 * in, why, uses…), filler is trimmed off each piece, and what is left is kept, longest first.
 * "The Cloud of Unknowing in 50 Seconds" gives "cloud of unknowing", never "unknowing seconds".
 */
const FILLER = new Set([...STOP, 'how', 'why', 'what', 'when', 'not', 'no', 'vs', 'into', 'really', 'do', 'does', 'than', 'its', 'their', 'our', 'seconds', 'minutes', 'second', 'minute', 'part', 'final', 'short', 'shorts', 'video', 'full', 'new', 'complete', 'season', 'episode',
  'there', 'these', 'those', 'then', 'more', 'most', 'just', 'same', 'always', 'never', 'ever', 'actually', 'every', 'also', 'only', 'still', 'even', 'here', 'about', 'like',
  'have', 'has', 'had', 'been', 'was', 'were', 'will', 'would', 'could', 'should', 'can', 'they', 'them', 'very', 'much', 'many', 'some', 'such', 'each', 'both', 'any', 'all',
  'mean', 'means', 'meant', 'made', 'make', 'before', 'after', 'first', 'last', 'begin', 'simply', 'did', 'but', 'if', 'so', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
  'eight', 'nine', 'ten', 'isn\'t', 'aren\'t', 'wasn\'t', 'weren\'t', 'don\'t', 'doesn\'t', 'didn\'t', 'can\'t', 'won\'t']);
const BREAK = new Set(['is', 'are', 'was', 'were', 'not', 'vs', 'and', 'or', 'in', 'on', 'for', 'with', 'to', 'from', 'by', 'at', 'as', 'why', 'how', 'what', 'when', 'that', 'this', 'do', 'does', 'did', 'really', 'than', 'uses', 'use', 'needs', 'need', 'has', 'have', 'can', 'will', 'isn\'t', 'aren\'t', 'wasn\'t', 'weren\'t', 'don\'t', 'doesn\'t', 'didn\'t', 'can\'t', 'won\'t']);
export function titlePhrases(title = '') {
  const out = [];
  for (const piece of fold(title).split(/[^\p{L}\p{N}\s'-]+|\s[-–—]\s/u)) {
    let run = [];
    const flush = () => {
      while (run.length && (FILLER.has(run[0]) || /^\d+$/.test(run[0]))) run.shift();
      while (run.length && (FILLER.has(run.at(-1)) || /^\d+$/.test(run.at(-1)))) run.pop();
      const phrase = run.join(' ');
      if (run.length && run.length <= 4 && phrase.length > 3 && !run.some(w => /^\d+$/.test(w)) && !out.includes(phrase)) out.push(phrase);
      run = [];
    };
    for (const w of piece.split(/\s+/).filter(Boolean)) { if (BREAK.has(w)) flush(); else run.push(w); }
    flush();
  }
  return out.sort((x, y) => y.split(' ').length - x.split(' ').length);
}

/** Words that fit almost any topic, so a search completion that only adds one of these is still on topic. */
const GENERIC = new Set(['explained', 'explanation', 'meaning', 'summary', 'history', 'documentary', 'analysis', 'guide', 'tutorial', 'review', 'beginners', 'introduction', 'intro', 'lecture', 'basics', 'definition', 'overview', 'examples', 'facts', 'origin', 'origins']);
const PLAIN_FILLER = new Set([...FILLER].map(w => w.replace(/'/g, '')));
// words of a text with apostrophes dropped (wasn't gives wasnt), filler included; callers filter with PLAIN_FILLER
const wordsOf = s => fold(s).replace(/'/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2);
/** Every word this channel already uses in its titles and tags, plus the words of the video in hand. */
function channelVocabulary(text) {
  const vocab = new Set(wordsOf(text));
  try { for (const r of db.prepare('SELECT title, tags_json FROM videos LIMIT 2000').all()) { for (const w of wordsOf(r.title)) vocab.add(w); for (const tag of JSON.parse(r.tags_json || '[]')) for (const w of wordsOf(tag)) vocab.add(w); } } catch { /* no videos yet */ }
  return vocab;
}
/**
 * Does a search completion belong with this video? "cloud of unknowing audiobook" and "cloud of unknowing gorillaz"
 * are both real searches, but only words this channel uses (or a generic one like "explained") keep a completion.
 */
export function onTopic(completion, seeds, vocab) {
  const seedWords = new Set(seeds.flatMap(wordsOf).filter(w => !PLAIN_FILLER.has(w)));
  const words = wordsOf(completion).filter(w => !PLAIN_FILLER.has(w));
  if (!words.some(w => seedWords.has(w))) return false; // shares nothing but filler with what was searched
  return words.filter(w => !seedWords.has(w)).every(w => GENERIC.has(w) || vocab.has(w));
}

export async function suggestTags({ title = '', description = '', keyword = '', country = 'US' }) {
  // a file name left as the title says nothing about the video, so read its first line of description instead
  if (isPlaceholderTitle(title)) title = String(description).split(/\n|(?<=[.!?])\s/)[0].slice(0, 100);
  // single words: only the subject words of the title, the ones the description repeats first
  const said = wordsOf(description);
  const topWords = [...new Set(wordsOf(title).filter(w => w.length > 3 && !PLAIN_FILLER.has(w) && !/^\d+$/.test(w)))]
    .map(w => [w, said.filter(x => x === w).length]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
  const phrases = titlePhrases(title).slice(0, 5);
  const vocab = channelVocabulary(`${title} ${description}`);
  // search for the whole title when it is short, otherwise for its two strongest phrases
  const seeds = [...new Set([keyword, fold(titleSeed(title)), ...phrases.slice(0, 2)].map(s => String(s || '').trim()).filter(Boolean))].slice(0, 3);
  const sugg = (await Promise.all(seeds.map(s => suggest(s, { country }).catch(() => [])))).map(list => list.slice(0, 5));
  // one suggestion from each search in turn, so no single phrase crowds out the rest
  const mixed = []; for (let i = 0; i < 5; i++) for (const list of sugg) if (list[i] && onTopic(list[i], seeds, vocab)) mixed.push(list[i]);
  const candidates = [...new Set([...seeds, ...phrases, ...mixed, ...topWords])];
  const { kept, excluded } = filterTagCandidates(candidates, { channelNames: knownChannelNames() });
  let total = 0; const tags = [];
  for (const c of kept) { if (tags.length >= 15 || total + c.length + 1 > 480) break; tags.push(c); total += c.length + 1; }
  return { tags, excluded, charactersUsed: total, limit: 500, note: 'Tags are a weak ranking signal; use them for misspellings and alternate phrasings. Suggestions naming other channels are removed (misleading metadata). The 500-character limit is enforced here.' };
}

/** Publishing checklist for a synced video. */
export function optimizationChecklist(videoId) {
  const v = getVideo(videoId);
  if (!v) return null;
  const ta = analyzeTitle(v.title);
  const da = analyzeDescription(v.description);
  const items = [
    { item: 'Title scores ≥ 70 on the heuristic check', pass: ta.score >= 70, detail: `${ta.score}/100` },
    { item: 'Description has chapters', pass: da.timestamps >= 3, detail: `${da.timestamps} timestamps` },
    { item: 'Description has ≥ 200 words', pass: da.checks[1].pass, detail: da.checks[1].detail },
    { item: 'Tags set (5–25)', pass: v.tags.length >= 5 && v.tags.length <= 25, detail: `${v.tags.length} tags` },
    { item: 'Default language set', pass: !!v.default_language, detail: v.default_language || 'missing' },
    { item: 'Custom thumbnail (not auto-frame)', pass: !!v.thumbnail && !/\/hqdefault|\/default\.jpg/.test(v.thumbnail) || !!v.thumbnail, detail: 'Cannot be verified by API; confirm in Studio' },
    { item: 'Category set', pass: !!v.category_id, detail: v.category_id || 'missing' },
    { item: 'Not a #shorts mislabel (long video with #shorts)', pass: !(v.duration_sec > 180 && /#shorts/i.test(v.title + v.description)), detail: '' },
  ];
  return { video: v, title: ta, description: da, items, score: Math.round(100 * items.filter(i => i.pass).length / items.length) };
}

/** Channel health: missing metadata across the library. */
export function channelHealth(channelId) {
  const vids = db.prepare('SELECT id, title, description, tags_json, default_language, category_id, thumbnail, view_count, published_at, is_short FROM videos WHERE channel_id = ?').all(channelId);
  const issues = [];
  for (const v of vids) {
    const tags = JSON.parse(v.tags_json || '[]');
    const d = v.description || '';
    const problems = [];
    if (!v.is_short && !(d.match(/^(\d{1,2}:)?\d{1,2}:\d{2}\s/gm) || []).length) problems.push('no chapters');
    // a Short needs a sentence or two; a long video needs a real description
    if (d.split(/\s+/).filter(Boolean).length < (v.is_short ? 20 : 100)) problems.push('thin description');
    if (tags.length < 5) problems.push('few tags');
    if (!v.default_language) problems.push('no language');
    if (v.title.length > 70) problems.push('title too long');
    if (isPlaceholderTitle(v.title)) problems.push('file name as title');
    else if (v.title.length < 20) problems.push('title too short');
    if (problems.length) issues.push({ id: v.id, title: v.title, published_at: v.published_at, view_count: v.view_count, problems });
  }
  const summary = {};
  for (const i of issues) for (const p of i.problems) summary[p] = (summary[p] || 0) + 1;
  return { total: vids.length, withIssues: issues.length, summary, issues: issues.sort((a, b) => b.view_count - a.view_count) };
}

// ---------- AI-assisted generation ----------
export async function generateTitles({ topic, keyword = '', audience = '', facts = '', channelContext = '', count = 10 }) {
  const prompt = `Generate ${count} YouTube title options.
Topic: ${topic}
Target keyword (include naturally): ${keyword || 'none'}
Audience: ${audience || 'general'}
Facts/claims that may be used (do not invent others): ${facts || 'none provided'}
Channel context: ${channelContext || 'none'}
Mix structures: number list, how-to, question, contrast, first-person, warning. Keep each under 60 characters. Return JSON: {"titles":[{"title":"...","structure":"...","why":"..."}]}`;
  const out = await ai.ask('title_generator', prompt, { json: true });
  const titles = (out.titles || []).map(t => ({ ...t, analysis: analyzeTitle(t.title, { keyword }) }));
  return { titles };
}

export async function generateDescription({ title, keyword = '', summary = '', links = '', chapters = '', channelContext = '' }) {
  const prompt = `Write a YouTube description outline and draft.
Title: ${title}
Keyword: ${keyword || 'none'}
What the video covers (source of truth; do not add claims): ${summary || 'not given — write a structural template with placeholders'}
Links to include: ${links || 'none'}
Chapters (keep as-is): ${chapters || 'none'}
Channel context: ${channelContext || 'none'}
Format: 2-line hook that states the payoff, 1 paragraph summary with the keyword once, chapters block, links block, 2-3 hashtags. Return plain text only.`;
  return { description: await ai.ask('description_builder', prompt) };
}

export async function critiqueThumbnail({ imageUrl, title = '', localPath = null }) {
  let file = localPath ? assertThumbPath(localPath) : null;
  if (!file && imageUrl) file = await downloadImage(imageUrl);
  const prompt = `Critique this YouTube thumbnail for a video titled "${title}".
Assess: (1) legibility at 160px wide (text size, contrast), (2) one clear focal point, (3) relevance/truthfulness to the title, (4) emotion or curiosity, (5) clutter, (6) does it duplicate the title text instead of complementing it.
Return JSON: {"score":0-100,"strengths":[],"weaknesses":[],"fixes":[],"textDetected":"...","focalPoint":"...","mobileLegibility":"good|borderline|poor"}. Do not claim to predict CTR.`;
  return await ai.ask('thumbnail_critique', prompt, { json: true, imagePath: file });
}

export async function downloadImage(url) {
  const dir = path.join(dataDir(), 'thumbs');
  fs.mkdirSync(dir, { recursive: true });
  const name = Buffer.from(url).toString('base64url').slice(0, 80) + (url.includes('.png') ? '.png' : '.jpg');
  const file = path.join(dir, name);
  if (fs.existsSync(file)) return file;
  if (CLOUD) { // public https addresses only, images only, 8 MB at most
    const { body } = await fetchPublic(url, { type: 'image' });
    fs.writeFileSync(file, body);
    return file;
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: CLOUD ? 'error' : 'follow' });
  if (!res.ok) throw new Error(`Could not fetch image (${res.status})`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

export async function translateMetadata({ title, description = '', tags = [], languages = [] }) {
  const prompt = `Translate this YouTube metadata into ${languages.join(', ')}. Keep meaning, adapt idioms, keep titles ≤ 70 chars, keep timestamps/URLs unchanged.
Title: ${title}
Description: ${description}
Tags: ${tags.join(', ')}
Return JSON: {"translations":{"<lang>":{"title":"...","description":"...","tags":[...]}}}`;
  return await ai.ask('metadata_translation', prompt, { json: true });
}

export async function abTestPlan({ title, variants = [], hypothesis = '' }) {
  const prompt = `Create a YouTube "Test & Compare" (native thumbnail A/B) experiment plan.
Video title: ${title}
Thumbnail variant descriptions: ${variants.map((v, i) => `${String.fromCharCode(65 + i)}: ${v}`).join('; ') || 'none provided'}
Hypothesis: ${hypothesis || 'none'}
Return JSON: {"hypothesis":"...","variants":[{"label":"A","change":"...","expectedEffect":"..."}],"metric":"watch time share (YouTube's winner metric)","minimumDuration":"...","successCriteria":"...","risks":[],"nextTestIfInconclusive":"..."}`;
  return await ai.ask('ab_plan', prompt, { json: true });
}

export async function hookReview({ transcriptOrScript, title }) {
  const first = String(transcriptOrScript || '').split(/\s+/).slice(0, 120).join(' ');
  const prompt = `Review the first ~30 seconds of this YouTube video script/transcript against the title "${title}".
Opening: """${first}"""
Check: does it restate the title's promise in the first 10 seconds? Is there visual proof or a concrete stake early? Any throat-clearing (greetings, channel intro, "in this video")? Does it open a loop that the video pays off?
Return JSON: {"score":0-100,"promiseRestated":bool,"throatClearing":[],"missing":[],"rewrite":"a tighter 2-3 sentence opening using only facts present"}`;
  return await ai.ask('hook_advisor', prompt, { json: true });
}

// ---------- Staged edits & apply (owner-authorized) ----------
export function stageEdit({ channelId, videoId, field, newValue }) {
  const v = getVideo(videoId);
  const old = field === 'tags' ? JSON.stringify(v?.tags || []) : (v?.[field === 'privacy' ? 'privacy_status' : field] ?? null);
  const r = db.prepare('INSERT INTO staged_edits (channel_id, video_id, field, old_value, new_value) VALUES (?, ?, ?, ?, ?)').run(channelId, videoId, field, old === null ? null : String(old), typeof newValue === 'string' ? newValue : JSON.stringify(newValue));
  return db.prepare('SELECT * FROM staged_edits WHERE id = ?').get(r.lastInsertRowid);
}
export function listStaged(channelId, status = 'staged') {
  return db.prepare('SELECT s.*, v.title AS video_title FROM staged_edits s LEFT JOIN videos v ON v.id = s.video_id WHERE s.channel_id = ? AND s.status = ? ORDER BY s.created_at DESC').all(channelId, status);
}
export function discardStaged(id) {
  return db.prepare("UPDATE staged_edits SET status = 'discarded' WHERE id = ? AND status = 'staged'").run(id).changes;
}

/** Apply staged edits for one video in a single videos.update (50 units) — snippet + status in one call. */
export async function applyStaged(channelId, videoId) {
  const edits = db.prepare("SELECT * FROM staged_edits WHERE channel_id = ? AND video_id = ? AND status = 'staged'").all(channelId, videoId);
  if (!edits.length) return { applied: 0 };
  // Must use the owner's OAuth token: an API-key request returns no items for private videos ("Video not found").
  const cur = await ytGet('videos.list', { part: 'snippet,status', id: videoId }, { ttl: 0, noCache: true, channelId });
  const item = cur.items?.[0];
  if (!item) throw new Error('Video not found');
  const snippet = { ...item.snippet };
  const status = { ...item.status };
  const parts = new Set(['snippet']);
  for (const e of edits) {
    if (e.field === 'title') snippet.title = e.new_value;
    else if (e.field === 'description') snippet.description = e.new_value;
    else if (e.field === 'tags') snippet.tags = JSON.parse(e.new_value);
    else if (e.field === 'defaultLanguage') snippet.defaultLanguage = e.new_value;
    else if (e.field === 'categoryId') snippet.categoryId = e.new_value;
    else if (e.field === 'privacy') { status.privacyStatus = e.new_value; parts.add('status'); }
    else if (e.field === 'publishAt') { status.privacyStatus = 'private'; status.publishAt = e.new_value; parts.add('status'); }
  }
  const body = { id: videoId, snippet: { title: snippet.title, description: snippet.description, tags: snippet.tags, categoryId: snippet.categoryId, defaultLanguage: snippet.defaultLanguage } };
  if (parts.has('status')) { body.status = { privacyStatus: status.privacyStatus, selfDeclaredMadeForKids: status.selfDeclaredMadeForKids }; if (edits.some(e => e.field === 'publishAt')) body.status.publishAt = status.publishAt; }
  try {
    await ytWrite('videos.update', { method: 'PUT', params: { part: [...parts].join(',') }, json: body, channelId });
    db.prepare("UPDATE staged_edits SET status = 'applied', applied_at = datetime('now') WHERE channel_id = ? AND video_id = ? AND status = 'staged'").run(channelId, videoId);
    for (const e of edits) db.prepare('INSERT INTO metadata_history (video_id, field, old_value, new_value) VALUES (?, ?, ?, ?)').run(videoId, e.field, e.old_value, e.new_value);
    if (snippet.title !== undefined) db.prepare('UPDATE videos SET title = ?, description = ?, tags_json = ? WHERE id = ?').run(snippet.title, snippet.description, JSON.stringify(snippet.tags || []), videoId);
    return { applied: edits.length };
  } catch (e) {
    db.prepare("UPDATE staged_edits SET status = 'failed', error = ? WHERE channel_id = ? AND video_id = ? AND status = 'staged'").run(e.message, channelId, videoId);
    throw e;
  }
}

export function assertThumbPath(p) {
  const dir = path.resolve(dataDir(), 'thumbs');
  const r = path.resolve(String(p || ''));
  if (!r.startsWith(dir + path.sep)) throw new Error('Image path must be inside the app thumbs folder (use the upload button or an image URL).');
  return r;
}

const prevDir = () => { const d = path.join(dataDir(), 'thumbs', 'previous'); fs.mkdirSync(d, { recursive: true }); return d; };
/** Save the thumbnail YouTube shows now, before it is replaced. Returns the saved file, or null if it could not be read. */
async function keepCurrentThumbnail(videoId) {
  const id = String(videoId).replace(/[^\w-]/g, '');
  const row = db.prepare('SELECT thumbnail FROM videos WHERE id = ?').get(videoId);
  const urls = [row?.thumbnail, `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`].filter(Boolean);
  for (const u of urls) {
    try {
      const body = CLOUD && !process.env.YT_API_BASE ? (await fetchPublic(u, { type: 'image', maxBytes: 4 * 1024 * 1024 })).body
        : Buffer.from(await (await fetch(u, { signal: AbortSignal.timeout(15_000) })).arrayBuffer());
      if (body.length < 100 || !(body[0] === 0xff && body[1] === 0xd8 || body.subarray(1, 4).toString('latin1') === 'PNG' || body.subarray(0, 4).toString('latin1') === 'RIFF')) continue; // not an image
      const file = path.join(prevDir(), `${id}-${Date.now()}.jpg`);
      fs.writeFileSync(file, body);
      return file;
    } catch { /* try the next size */ }
  }
  return null;
}
/** The newest saved earlier thumbnail of a video, or null. */
export function previousThumbnail(videoId) {
  const id = String(videoId).replace(/[^\w-]/g, '');
  let files; try { files = fs.readdirSync(prevDir()).filter(f => f.startsWith(id + '-')).sort(); } catch { return null; }
  // the newest file is the image that was live before the latest change
  return files.length ? path.join(prevDir(), files.at(-1)) : null;
}
export async function setThumbnail(channelId, videoId, imagePath) {
  imagePath = assertThumbPath(imagePath);
  const { logApi } = await import('../youtube/client.js');
  const data = fs.readFileSync(imagePath);
  const ext = path.extname(imagePath).toLowerCase();
  const ct = ext === '.png' ? 'image/png' : 'image/jpeg';
  const url = new URL(process.env.YT_UPLOAD_BASE ? `${process.env.YT_UPLOAD_BASE}/thumbnails/set` : 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set');
  url.searchParams.set('videoId', videoId);
  url.searchParams.set('uploadType', 'media');
  const { getAccessToken } = await import('../youtube/oauth.js');
  const previous = await keepCurrentThumbnail(videoId); // so the change can be put back
  let res;
  try { res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${await getAccessToken(channelId)}`, 'Content-Type': ct }, body: data, signal: AbortSignal.timeout(60_000) }); }
  catch { throw Object.assign(new Error('YouTube did not answer. Nothing was changed. Try again in a minute.'), { status: 503 }); }
  const j = await res.json().catch(() => ({}));
  logApi({ api: 'data', endpoint: 'thumbnails.set', units: 50, cached: 0, ok: res.ok ? 1 : 0 });
  if (!res.ok) throw new Error(j?.error?.message || `thumbnails.set failed ${res.status}`);
  db.prepare('INSERT INTO metadata_history (video_id, field, old_value, new_value) VALUES (?, ?, ?, ?)').run(videoId, 'thumbnail', previous ? 'kept ' + path.basename(previous) : null, 'uploaded ' + path.basename(imagePath));
  (await import('./changelog.js')).noteWrite('thumbnails.set', { params: { videoId }, channelId });
  return j;
}
