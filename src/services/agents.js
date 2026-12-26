// The agent map: every automated worker in TubeDesk, grouped into desks, with what it does, when it runs, which
// tool runs it, what it needs to work and whether it is ready now. One workflow file per agent lives in agents/
// (generated from this list by `npm run agents`). The map is also what the UI's "Agent desks" page and the
// agent_map tool show, with yesterday's real numbers.
import { db, getSetting } from '../db.js';
import { isAuthorized } from '../youtube/oauth.js';

export const DESKS = [
  { id: 'ideas', name: 'Ideas', color: '#4cc3ff', blurb: 'Finds what to make next.' },
  { id: 'scripts', name: 'Scripts', color: '#ff8a3d', blurb: 'Titles, hooks and scripts in your voice.' },
  { id: 'thumbnails', name: 'Thumbnails', color: '#a78bfa', blurb: 'Makes, scores and swaps thumbnails.' },
  { id: 'editing', name: 'Editing', color: '#34d399', blurb: 'Voice, cuts, captions, renders.' },
  { id: 'shorts', name: 'Shorts', color: '#f43f5e', blurb: 'Cuts Shorts and Reels and cross-posts them.' },
  { id: 'publishing', name: 'Publishing', color: '#facc15', blurb: 'Uploads, schedules and replies.' },
  { id: 'radar', name: 'Radar', color: '#22d3ee', blurb: 'Watches every upload after it goes live.' },
  { id: 'sponsors', name: 'Sponsors', color: '#fb7185', blurb: 'Finds the brands, pitches them, chases the money.' },
  { id: 'knowledge', name: 'Knowledge', color: '#94a3b8', blurb: 'What every agent reads first.' },
];

// needs: ai (Claude CLI/API), google (a channel connected for analytics/uploads), competitors, instagram, phone,
// mail (Mac with Mail), media (ffmpeg — always there on a TubeDesk install).
const A = (desk, id, name, does, { tool, runs = 'on request', needs = [], gate = null, output = '' } = {}) => ({ desk, id, name, does, tool, runs, needs, gate, output });
export const AGENTS = [
  // ---- ideas ----
  A('ideas', 'outlier-finder', 'Outlier finder', 'Searches a topic for videos beating their own channel median by 3× or more.', { tool: 'outliers', output: 'ranked outlier videos with × vs median' }),
  A('ideas', 'outlier-index', 'Outlier index', 'Crawls your niches every morning into a private outlier database, so research costs no quota later.', { tool: 'outlier_index', runs: 'daily 5:00', output: 'index of outlier videos' }),
  A('ideas', 'trend-finder', 'Trend finder', 'Finds rising niches and under-served topics from the outlier index and trending charts.', { tool: 'niche_finder', output: 'niches with demand vs supply' }),
  A('ideas', 'comment-miner', 'Comment miner', 'Clusters viewer questions from your comments; each cluster becomes an idea signal.', { tool: 'tubedesk_api POST /api/comments/ai-clusters', runs: 'with daily ideas', needs: ['google'], output: 'question clusters' }),
  A('ideas', 'competitor-watcher', 'Competitor watcher', 'Pulls competitors\' uploads daily and alerts on their breakouts.', { tool: 'list_channels', runs: 'daily snapshot', needs: ['competitors'], output: 'breakout alerts' }),
  A('ideas', 'daily-ideas', 'Daily idea list', 'Turns outliers, comments and competitor breakouts into radar-scored ideas every morning.', { tool: 'daily_ideas', runs: 'daily, morning', needs: ['ai'], output: 'ranked ideas with titles and hooks' }),
  A('ideas', 'rank-tracker', 'Rank tracker', 'Checks where your videos rank in YouTube search for the keywords you care about.', { tool: 'rank_tracker', runs: 'daily 5:40', output: 'search positions over time' }),
  // ---- scripts ----
  A('scripts', 'title-writer', 'Title writer', 'Writes title options from the topic, your knowledge base and proven patterns.', { tool: 'tubedesk_api POST /api/packaging/titles/generate', needs: ['ai'], output: '10 titles' }),
  A('scripts', 'title-formulas', 'Title formula miner', 'Extracts the title structures that keep breaking out in your niche.', { tool: 'title_formulas', output: 'formulas with hit rates' }),
  A('scripts', 'hook-writer', 'Hook writer', 'Reviews and rewrites the first 15 seconds; keeps a bank of hooks that worked.', { tool: 'tubedesk_api POST /api/packaging/hook', needs: ['ai'], output: 'hook rewrites, hook bank' }),
  A('scripts', 'script-writer', 'Script writer', 'Drafts scripts in your voice from a title, outline and facts.', { tool: 'make_video', needs: ['ai'], output: 'script' }),
  A('scripts', 'fact-checker', 'Fact checker', 'Checks every real-world claim in a script and sends false ones back for a rewrite.', { tool: 'instagram_agent', runs: 'every scripted reel', needs: ['ai'], output: 'pass/fail per claim' }),
  // ---- thumbnails ----
  A('thumbnails', 'thumbnail-maker', 'Thumbnail maker', 'Frames × headlines × styles → 1280×720 candidates.', { tool: 'make_thumbnails', needs: ['media'], output: 'thumbnail candidates' }),
  A('thumbnails', 'thumbnail-critic', 'Thumbnail critic', 'Scores each candidate 0–100 for readability, contrast and curiosity.', { tool: 'make_thumbnails', needs: ['ai'], output: 'scores and fixes' }),
  A('thumbnails', 'lookalike-checker', 'Look-alike checker', 'Finds thumbnails in your niche that look like yours, so you don\'t blend in.', { tool: 'similar_thumbnails', output: 'similar thumbnails' }),
  A('thumbnails', 'radar-scorer', 'Radar scorer', 'Ranks title/thumbnail pairs on 8 axes and predicts views before you publish.', { tool: 'radar_score', output: 'score, predicted ×, P(breakout)' }),
  A('thumbnails', 'ab-swapper', 'A/B swapper', 'Swaps the title/thumbnail of a lagging upload, then keeps or reverts it on the real numbers.', { tool: 'autopilot', runs: 'every 30 min while a launch is live', needs: ['google'], output: 'swaps kept or reverted' }),
  // ---- editing ----
  A('editing', 'voice-maker', 'Voice maker', 'Reads a script in your cloned voice with word timings.', { tool: 'voiceover', output: 'MP3 + word timings' }),
  A('editing', 'pause-cutter', 'Pause cutter', 'Finds speech and silences so cuts land on sentence boundaries.', { tool: 'speech_segments', needs: ['media'], output: 'speech segments' }),
  A('editing', 'caption-maker', 'Caption maker', 'Times captions to the voice, 3–4 words at a time.', { tool: 'caption_timing', needs: ['media'], output: 'caption groups' }),
  A('editing', 'renderer', 'Renderer', 'Renders any timeline of clips, images, text, captions and music to MP4.', { tool: 'render_video', needs: ['media'], output: 'MP4' }),
  A('editing', 'frame-checker', 'Frame checker', 'Looks at one frame per scene and flags broken visuals before anything posts.', { tool: 'instagram_agent', runs: 'every rendered reel', needs: ['ai'], output: 'pass/fail per scene' }),
  A('editing', 'transcoder', 'Transcoder', 'Makes platform-ready files: 9:16 reel, 16:9 YouTube, loudness normalized.', { tool: 'media_transcode', needs: ['media'], output: 'MP4' }),
  A('editing', 'source-finder', 'Source finder', 'Matches each upload to its original file on this Mac, so Shorts can be cut from anything.', { tool: 'find_source_files', runs: 'daily 5:20', output: 'video → file map' }),
  // ---- shorts ----
  A('shorts', 'clip-finder', 'Clip finder', 'When an upload breaks out, finds its best 15–58 second moments.', { tool: 'make_shorts', runs: 'on every breakout', needs: ['ai'], output: 'ranked clip moments' }),
  A('shorts', 'clip-cutter', 'Clip cutter', 'Cuts, reframes to 9:16 and captions the moments.', { tool: 'make_shorts', needs: ['media'], output: 'Shorts files' }),
  A('shorts', 'cross-poster', 'Cross-poster', 'Queues each Short to YouTube, Instagram and TikTok at each one\'s best time.', { tool: 'make_shorts', runs: 'every 5 min queue', output: 'scheduled posts' }),
  A('shorts', 'reel-agent', 'Reel agent', 'Researches, scripts, renders and posts one reel a day per Instagram account.', { tool: 'instagram_agent', runs: 'daily 9:15', needs: ['ai', 'instagram'], output: 'a posted reel' }),
  // ---- publishing ----
  A('publishing', 'description-writer', 'Description writer', 'Writes the description, chapters and tags.', { tool: 'tubedesk_api POST /api/packaging/description/generate', needs: ['ai'], output: 'description' }),
  A('publishing', 'upload-scheduler', 'Upload scheduler', 'Learns each channel\'s best publish hours from its own history.', { tool: 'best_publish_time', output: 'next best slots' }),
  A('publishing', 'youtube-uploader', 'YouTube uploader', 'Uploads with title, thumbnail, tags, playlist and AI disclosure.', { tool: 'publish_youtube', needs: ['google'], gate: 'final cut', output: 'live or scheduled video' }),
  A('publishing', 'social-poster', 'Social poster', 'Posts to Instagram, TikTok, Threads, Facebook and LinkedIn.', { tool: 'publish_social', output: 'posts' }),
  A('publishing', 'comment-replier', 'Comment replier', 'Answers comments as the account, in its voice.', { tool: 'instagram_agent', runs: 'every 30 min', needs: ['ai', 'instagram'], output: 'replies' }),
  A('publishing', 'bulk-editor', 'Bulk editor', 'Changes descriptions, tags or titles across many videos, with preview and undo.', { tool: 'bulk_edit', needs: ['google'], output: 'batched edits' }),
  // ---- radar ----
  A('radar', 'launch-watcher', 'Launch watcher', 'Compares each new upload with its usual launch curve and alerts on breakouts or stalls.', { tool: 'radar_watch', runs: 'every 30 min', output: 'pace alerts' }),
  A('radar', 'ctr-reporter', 'CTR reporter', 'Pulls real impressions and CTR every day.', { tool: 'ctr_report', runs: 'daily', needs: ['google'], output: 'impressions, CTR' }),
  A('radar', 'board-keeper', 'Board keeper', 'Every channel on one board; a summary to your phone each Monday.', { tool: 'portfolio', runs: 'weekly, Monday', output: 'weekly summary' }),
  A('radar', 'calibrator', 'Calibrator', 'Re-fits the radar to each channel\'s real results every week.', { tool: 'radar_calibrate', runs: 'weekly', output: 'calibrated model' }),
  A('radar', 'doctor', 'Doctor', 'Checks every connection each morning and says exactly what to fix.', { tool: 'health', runs: 'daily 8:20', output: 'health report' }),
  // ---- sponsors ----
  A('sponsors', 'brand-finder', 'Brand finder', 'Reads competitors\' descriptions for the brands paying creators like you.', { tool: 'sponsor_desk', runs: 'daily 10:05', needs: ['competitors'], output: 'ranked brands with evidence' }),
  A('sponsors', 'contact-finder', 'Contact finder', 'Finds each brand\'s partnerships address on its own site.', { tool: 'sponsor_desk', runs: 'daily 10:05', output: 'contact email' }),
  A('sponsors', 'pitch-writer', 'Pitch writer', 'Writes a short pitch from your real numbers and sponsor rules.', { tool: 'sponsor_desk', runs: 'daily 10:05', needs: ['ai', 'mail'], gate: 'every pitch', output: 'pitch email' }),
  A('sponsors', 'deal-tracker', 'Deal tracker', 'Every deal: deliverables, amount, invoice, due date, paid.', { tool: 'sponsor_desk', output: 'deal pipeline' }),
  A('sponsors', 'invoice-chaser', 'Invoice chaser', 'Drafts a polite reminder when an invoice is past due.', { tool: 'sponsor_desk', runs: 'daily 10:05', needs: ['mail'], gate: 'every reminder', output: 'reminder email' }),
  // ---- knowledge ----
  A('knowledge', 'voice-learner', 'Voice learner', 'Drafts each channel\'s voice from its own uploads until you write your own.', { tool: 'knowledge_base', runs: 'weekly', needs: ['ai'], output: 'voice notes' }),
  A('knowledge', 'best-titles', 'Best-titles keeper', 'Keeps each channel\'s own breakout titles in front of every writer.', { tool: 'knowledge_base', runs: 'live', output: 'best titles so far' }),
];

export const GATES = [
  { id: 'pitches', name: 'Sponsor pitches', detail: 'Every pitch waits for your yes', via: 'phone' },
  { id: 'deals', name: 'Sponsor deals', detail: 'Every reminder and deal is yours', via: 'phone' },
  { id: 'final-cut', name: 'Final cut', detail: 'Shown to you before it posts (approval_queue)', via: 'phone' },
  { id: 'filming', name: 'Filming', detail: 'You hit record', via: 'you' },
];

// Real activity, last 24 hours. Each query is guarded: a table that doesn't exist yet counts as 0.
const ACTIVITY = {
  'outlier-index': "SELECT COUNT(*) AS n FROM index_videos WHERE seen_at >= datetime('now','-1 day')",
  'daily-ideas': "SELECT COUNT(*) AS n FROM radar_ideas WHERE created_at >= datetime('now','-1 day')",
  'thumbnail-maker': "SELECT IFNULL(SUM(json_array_length(candidates_json)),0) AS n FROM thumbnail_sets WHERE created_at >= datetime('now','-1 day')",
  'radar-scorer': "SELECT COUNT(*) AS n FROM ai_log WHERE feature = 'radar_axes' AND ts >= datetime('now','-1 day')",
  'ab-swapper': "SELECT COUNT(*) AS n FROM autopilot_actions WHERE created_at >= datetime('now','-1 day')",
  'clip-cutter': "SELECT COUNT(*) AS n FROM clips WHERE created_at >= datetime('now','-1 day')",
  'cross-poster': "SELECT COUNT(*) AS n FROM publish_queue WHERE status = 'done' AND created_at >= datetime('now','-1 day')",
  'reel-agent': "SELECT COUNT(*) AS n FROM igagent_runs WHERE created_at >= datetime('now','-1 day')",
  'script-writer': "SELECT COUNT(*) AS n FROM ai_log WHERE feature IN ('igagent_script','script_writer') AND ts >= datetime('now','-1 day')",
  'fact-checker': "SELECT COUNT(*) AS n FROM ai_log WHERE feature = 'igagent_factcheck' AND ts >= datetime('now','-1 day')",
  'frame-checker': "SELECT COUNT(*) AS n FROM ai_log WHERE feature = 'igagent_framecheck' AND ts >= datetime('now','-1 day')",
  'comment-replier': "SELECT COUNT(*) AS n FROM igagent_replies WHERE reply_id IS NOT NULL AND created_at >= datetime('now','-1 day')",
  'youtube-uploader': "SELECT COUNT(*) AS n FROM publish_jobs WHERE platform = 'youtube' AND status = 'done' AND created_at >= datetime('now','-1 day')",
  'social-poster': "SELECT COUNT(*) AS n FROM publish_jobs WHERE platform != 'youtube' AND status = 'done' AND created_at >= datetime('now','-1 day')",
  'launch-watcher': "SELECT COUNT(*) AS n FROM job_runs WHERE name = 'radar_watch' AND ok = 1 AND started_at >= datetime('now','-1 day')",
  'brand-finder': "SELECT COUNT(*) AS n FROM sponsor_brands WHERE updated_at >= datetime('now','-1 day')",
  'pitch-writer': "SELECT COUNT(*) AS n FROM sponsor_pitches WHERE created_at >= datetime('now','-1 day')",
  'invoice-chaser': "SELECT COUNT(*) AS n FROM approvals WHERE kind = 'invoice_chase' AND created_at >= datetime('now','-1 day')",
};
const count = sql => { try { return db.prepare(sql).get()?.n || 0; } catch { return 0; } };

function readiness() {
  const has = sql => count(sql) > 0;
  const ai = getSetting('ai_provider', 'claude-cli') !== 'none';
  return {
    ai, media: true,
    google: db.prepare("SELECT id FROM channels WHERE kind = 'owned'").all().some(c => { try { return isAuthorized(c.id); } catch { return false; } }),
    competitors: has('SELECT COUNT(*) AS n FROM competitor_links'),
    instagram: has("SELECT COUNT(*) AS n FROM social_accounts WHERE platform = 'instagram'") || !!getSetting('ig_access_token', ''),
    phone: !!(getSetting('notify_imessage_to', '') || getSetting('notify_ntfy_topic', '') || getSetting('notify_webhook_url', '')),
    mail: process.platform === 'darwin',
  };
}

/** The whole map: desks → agents with readiness and yesterday's numbers, gates, totals. */
export function map({ withActivity = true } = {}) {
  const ready = readiness();
  const agents = AGENTS.map(a => {
    const missing = a.needs.filter(n => !ready[n]);
    return { ...a, ready: !missing.length, missing, last24h: withActivity && ACTIVITY[a.id] ? count(ACTIVITY[a.id]) : null, file: `agents/${a.desk}/${a.id}.md` };
  });
  const desks = DESKS.map(d => ({ ...d, agents: agents.filter(a => a.desk === d.id) }));
  const pendingApprovals = count("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending' AND expires_at >= datetime('now')");
  return {
    total: agents.length, ready: agents.filter(a => a.ready).length, desks, gates: GATES.map(g => ({ ...g, ready: g.via === 'you' || ready.phone })), readiness: ready, pendingApprovals,
    yesterday: {
      outliersIndexed: ACTIVITY['outlier-index'] && count(ACTIVITY['outlier-index']),
      ideas: count(ACTIVITY['daily-ideas']),
      thumbnailsMade: count(ACTIVITY['thumbnail-maker']),
      shortsCut: count(ACTIVITY['clip-cutter']),
      reelsMade: count(ACTIVITY['reel-agent']),
      commentsAnswered: count(ACTIVITY['comment-replier']),
      pitchesDrafted: count(ACTIVITY['pitch-writer']),
      titleSwaps: count(ACTIVITY['ab-swapper']),
    },
  };
}

/** The workflow file for one agent (agents/<desk>/<id>.md). */
export function workflowDoc(a) {
  const desk = DESKS.find(d => d.id === a.desk);
  const needText = { ai: 'the AI provider (Claude Code CLI or an Anthropic key)', google: 'the channel connected with Google', competitors: 'competitors tracked for the channel', instagram: 'an Instagram professional account connected', phone: 'phone alerts set up', mail: 'TubeDesk on a Mac with Mail signed in', media: 'ffmpeg (installed with TubeDesk)' };
  return `# ${a.name}

**Desk:** ${desk.name} — ${desk.blurb}
**Runs:** ${a.runs}
**Tool:** \`${a.tool}\`
${a.gate ? `**Waits for your yes:** ${a.gate}\n` : ''}
## What it does

${a.does}

## Output

${a.output || '—'}

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

${a.needs.length ? a.needs.map(n => `- ${needText[n] || n}`).join('\n') : '- nothing beyond a TubeDesk install'}

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use \`${a.tool.split(' ')[0]}\`${a.tool.includes(' ') ? ` with \`${a.tool.split(' ').slice(1).join(' ')}\`` : ''}. \`agent_map\` lists every agent and whether it is ready.
`;
}
