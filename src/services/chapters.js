// Chapter suggestions from a stored transcript, with no AI: a new chapter starts where the speaker pauses and the
// words change subject. Each chapter is named with the first words spoken in it, for the creator to tidy up.
// YouTube's rules are kept: at least 3 chapters, the first at 0:00, each at least 10 seconds long.
import { validateChapters } from './packaging.js';

const STOP = new Set('a an the and or but so of to in on at for with from by is are was were be been being it its this that these those i you he she we they me my your our their as if then than not no do does did have has had will would can could should just very really about into out up down over there here what which who when where why how all any some more most also okay ok well now right like um uh yeah going gonna get got let lets'.split(' '));
const FILLER = new Set('so and but okay ok well now right um uh yeah alright then also because or like'.split(' '));
const norm = w => String(w).toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
const stamp = sec => { const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`; };

/** Sentences (or caption lines) with their start time: the places a chapter may begin. */
function sentences(words) {
  const out = []; let cur = [];
  words.forEach((w, i) => {
    cur.push(w);
    const n = words[i + 1];
    const many = /\s/.test(w.text.trim()); // caption-style transcripts come as whole phrases, one per entry
    if (!n || many || /[.!?]["')\]]?$/.test(w.text) || n.start - w.end >= 0.7 || cur.length >= 40) {
      out.push({ start: cur[0].start, end: cur.at(-1).end, text: cur.map(x => x.text).join(' ').replace(/\s+([,.!?;:])/g, '$1') });
      cur = [];
    }
  });
  return out;
}
const bag = list => { const m = new Map(); for (const s of list) for (const raw of s.text.split(/\s+/)) { const w = norm(raw); if (w.length > 2 && !STOP.has(w)) m.set(w, (m.get(w) || 0) + 1); } return m; };
function similarity(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [w, n] of a) { na += n * n; if (b.has(w)) dot += n * b.get(w); }
  for (const n of b.values()) nb += n * n;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
function label(text) {
  let words = text.split(/\s+/).filter(Boolean);
  while (words.length > 3 && FILLER.has(norm(words[0]))) words = words.slice(1);
  const cut = words.slice(0, 6);
  // stop at the end of a sentence if it comes within the first words
  const stopAt = cut.findIndex((w, i) => i >= 2 && /[.!?]$/.test(w));
  let t = (stopAt >= 0 ? cut.slice(0, stopAt + 1) : cut).join(' ').replace(/[<>]/g, '').replace(/[\s,.;:!?\-–—]+$/, '');
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return t.slice(0, 60) || 'Next part';
}

/**
 * suggestChapters({ words: [{ text, start, end }], duration }) → { chapters: [{ time, seconds, title }], text }.
 * Returns chapters: [] with a reason when the transcript is too short to make three honest chapters.
 */
export function suggestChapters(transcript, { target = null } = {}) {
  const words = (transcript?.words || []).filter(w => w && String(w.text || '').trim() && Number.isFinite(w.start) && Number.isFinite(w.end));
  const none = reason => ({ chapters: [], text: '', reason });
  if (!words.length) return none('The transcript has no words in it.');
  const duration = Math.max(Number(transcript.duration) || 0, words.at(-1).end);
  if (duration < 60) return none('This video is under a minute, which is too short for chapters.');
  const sents = sentences(words);
  const want = Math.max(3, Math.min(12, target || Math.round(duration / 150)));
  const minGap = Math.max(15, Math.min(90, duration / (want * 2.5)));
  // score every sentence start: a longer pause before it and a bigger change of words around it both count
  const cands = [];
  for (let i = 1; i < sents.length; i++) {
    const at = sents[i].start;
    if (at < minGap || duration - at < minGap) continue;
    const before = sents.slice(Math.max(0, i - 6), i), after = sents.slice(i, i + 6);
    const pause = Math.max(0, at - sents[i - 1].end);
    const shift = 1 - similarity(bag(before), bag(after));
    cands.push({ i, at, score: shift + Math.min(pause, 3) / 3 });
  }
  const chosen = [];
  for (const c of [...cands].sort((a, b) => b.score - a.score || a.at - b.at)) {
    if (chosen.length >= want - 1) break;
    if (chosen.every(x => Math.abs(x.at - c.at) >= minGap)) chosen.push(c);
  }
  if (chosen.length < 2) return none('The transcript has too few natural breaks to make three chapters.');
  chosen.sort((a, b) => a.at - b.at);
  const marks = [{ seconds: 0, title: label(sents[0].text) }];
  for (const c of chosen) {
    const seconds = Math.floor(c.at);
    if (seconds - marks.at(-1).seconds >= 10) marks.push({ seconds, title: label(sents[c.i].text) });
  }
  if (marks.length < 3) return none('The transcript has too few natural breaks to make three chapters.');
  const chapters = marks.map(m => ({ time: stamp(m.seconds), seconds: m.seconds, title: m.title }));
  const text = chapters.map(c => `${c.time} ${c.title}`).join('\n');
  const check = validateChapters(text);
  if (!check.valid) return none('The chapters did not pass YouTube\'s rules: ' + check.errors[0]);
  return { chapters, text, note: 'Chapter names are the first words spoken in each part. Reword them before you apply.' };
}
