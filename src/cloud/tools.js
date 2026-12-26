// The tools the hosted connector offers to AI apps (ChatGPT, Claude…). Each one reads or changes exactly one kind of
// thing, says so in its annotations, and reaches the account only through the hosted API allowlist (inproc.js).
// Reading and changing are separate tools so an AI app can let the reads run freely and ask before each change.
// Shorts are cut from a source video the customer uploaded in the web app; an AI app can read its transcript and
// choose the moments. No tool takes a file or a file name.
import { withAccount } from '../db.js';
import { createToolRunner } from '../../mcp/tools.js';
import { callApi } from './inproc.js';
import { platformQuota } from './quota.js';
import { videoEstimate, lookupChannel } from '../services/lookup.js';

const str = description => ({ type: 'string', ...(description ? { description } : {}) });
const int = (description, extra = {}) => ({ type: 'integer', ...(description ? { description } : {}), ...extra });
const CHANNEL = str('YouTube channel id (UC…). Leave out to use the connected channel.');
const obj = (properties = {}, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false });
const q = o => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(o || {})) if (v !== undefined && v !== null && v !== '') u.set(k, String(v)); const s = u.toString(); return s ? '?' + s : ''; };
const enc = encodeURIComponent;

const read = (name, title, description, inputSchema, run, { local = false } = {}) => ({ name, title, description, inputSchema, run, annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: !local } });
const write = (name, title, description, inputSchema, run, { destructive = false, idempotent = false } = {}) => ({ name, title, description, inputSchema, run, annotations: { title, readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: true } });

const HOSTED_SETTINGS = new Set(['default_country', 'timezone', 'default_publish_hour', 'ideas_count', 'clips_count', 'clips_min_seconds', 'clips_max_seconds', 'radar_breakout_x', 'radar_watch_days', 'radar_watch_competitor_days', 'rank_max_keywords']);

async function ownedChannel(ctx, given) {
  if (given) {
    // an id from another account, or a typo, gets a plain answer instead of empty or broken results
    const known = await ctx.call('GET', '/api/channels');
    if (!(Array.isArray(known) ? known : []).some(c => c.id === given)) throw new Error(`"${String(given).slice(0, 40)}" is not a channel in this TubeDesk account. Leave channelId out to use the user's own channel, or call list_channels for the ids.`);
    return given;
  }
  const owned = await ctx.call('GET', '/api/channels?kind=owned');
  if (!owned.length) throw new Error('No YouTube channel is connected to this TubeDesk account. Ask the user to sign in at the TubeDesk website with the Google account that manages their channel.');
  return owned[0].id;
}
const shortOut = (c, base) => ({ id: c.id, fromVideo: c.video_id, title: c.title, seconds: c.end && c.start !== null ? +(c.end - c.start).toFixed(1) : null, status: c.status, watchOrDownload: c.url ? base + c.url : null, error: c.error || undefined });
/** A preview's next step in this connector's own tool names (the shared preview names the self-hosted ones). */
const nextStep = p => (p && p.batchId && p.ready ? { ...p, next: `Show the user each video's before and after. Only if they say yes, call apply_bulk_edit with batchId ${p.batchId}.` } : p);
/** A removal that matched nothing says so, instead of reading as done. */
const removedOrSay = (r, what) => { if (r && r.removed === 0) throw new Error(what); return r; };
const soft = async fn => { try { return await fn(); } catch (e) { return { unavailable: e.message }; } };

/** The first thing an AI app calls: who this is, how the channel is doing, what to fix, and material for ideas. */
async function start(ctx, wanted) {
  const owned = await ctx.call('GET', '/api/channels?kind=owned');
  if (!owned.length) {
    return { connected: false, nextStep: `No YouTube channel is connected yet. Ask the user to open ${ctx.base} and choose "Continue with Google" with the account that manages their channel, then call start again.` };
  }
  const ch = owned.find(c => c.id === wanted) || owned[0];
  const id = ch.id;
  const [health, report, score, videos, signals, slots] = await Promise.all([
    soft(() => ctx.call('GET', `/api/channels/${enc(id)}/health`)),
    soft(() => ctx.call('GET', `/api/channels/${enc(id)}/report-card`)),
    soft(() => ctx.call('GET', `/api/scores/channel/${enc(id)}`)),
    soft(() => ctx.call('GET', `/api/channels/${enc(id)}/videos${q({ limit: 15 })}`)),
    soft(() => ctx.inAccount(async () => (await import('../services/ideas.js')).gatherSignals(id))),
    soft(() => ctx.call('GET', `/api/slots/${enc(id)}?count=3`)),
  ]);
  // The three biggest problems: the checks that fail on the most videos.
  const PLAIN = {
    'title too long': ['Titles get cut off on phones', 'Shorten these titles to 70 characters or fewer.', true],
    'title too short': ['Titles are too short to say what the video is', 'Lengthen these titles so the topic is clear.', true],
    'file name as title': ['Videos still carry a working file name as their title', 'Give these videos a real title that says what they are about.', true],
    'few tags': ['Videos have fewer than five tags', 'Add tags that match what people search for.', true],
    'thin description': ['Descriptions are too thin', 'Write at least a short paragraph with the key phrases in the first two lines.', true],
    'no chapters': ['Long videos have no chapters', 'Add timestamped chapters to the description.', true],
    'no language': ['Videos have no language set', 'Set the video language in YouTube Studio.', false],
  };
  const fixes = Object.entries(health?.summary || {}).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([key, n]) => {
    const [problem, fix, canApply] = PLAIN[key] || [key, null, false];
    return { key, problem, videosAffected: n, of: health.total, fix, tubedeskCanApply: canApply, examples: (health.issues || []).filter(i => i.problems.includes(key)).slice(0, 3).map(i => ({ id: i.id, title: i.title })) };
  });
  const healthBrief = health?.summary ? { total: health.total, withIssues: health.withIssues, summary: health.summary } : health;
  return {
    connected: true,
    channel: { id, title: ch.title, handle: ch.handle, subscribers: ch.subscriber_count, videos: ch.video_count, analyticsConnected: ch.authorized },
    otherChannels: owned.filter(c => c.id !== id).map(c => ({ id: c.id, title: c.title })),
    stillLoading: videos?.total === 0 && (ch.video_count > 0 || !ch.last_synced) ? 'TubeDesk is still reading this channel for the first time. Call start again in about a minute for the full report.' : null,
    noVideos: videos?.total === 0 && !!ch.last_synced && !(ch.video_count > 0) ? 'This channel has no public videos yet, so there is nothing to grade. Research and channel lookup still work.' : null,
    report: { score, card: report, health: healthBrief },
    fixes,
    ideaMaterial: { signals, recentUploads: Array.isArray(videos?.videos) ? videos.videos.map(v => ({ id: v.id, title: v.title, views: v.view_count, publishedAt: v.published_at, short: !!v.is_short })) : videos, bestTimesToPublish: slots?.next || slots },
    howToUse: 'Tell the user, in plain words: one line on how the channel is doing, the three fixes (offer to apply the ones TubeDesk can change: titles, descriptions and tags, with preview_bulk_edit then apply_bulk_edit after they say yes), and seven video ideas written from ideaMaterial. Use keyword_research to check demand for an idea before recommending it. For a video whose file the user uploaded, you can read what is said with video_transcript, write a better description and tags from it, and apply them with preview_bulk_edit then apply_bulk_edit. Never change anything on the channel without the user saying yes to that specific change.',
  };
}

export const HOSTED_TOOLS = [
  read('start', 'Start: channel report, fixes and idea material',
    'Call this first in a conversation. Returns the connected YouTube channel, how it is doing, its three biggest problems, and the material to write seven video ideas from. If no channel is connected it says how the user connects one.',
    obj({ channelId: CHANNEL }), (a, ctx) => start(ctx, a.channelId)),
  read('list_channels', 'List channels', 'The channels in this TubeDesk account: the user\'s own (kind owned) and the competitors they track.',
    obj({ kind: { type: 'string', enum: ['owned', 'competitor'] } }), (a, ctx) => ctx.call('GET', `/api/channels${q({ kind: a.kind })}`)),
  read('channel_report', 'Channel report', 'Health checks, report card and score for one of the user\'s channels: what is working and what is holding it back.',
    obj({ channelId: CHANNEL }), async (a, ctx) => {
      const id = await ownedChannel(ctx, a.channelId);
      const [health, card, score] = await Promise.all([soft(() => ctx.call('GET', `/api/channels/${enc(id)}/health`)), soft(() => ctx.call('GET', `/api/channels/${enc(id)}/report-card`)), soft(() => ctx.call('GET', `/api/scores/channel/${enc(id)}`))]);
      return { channelId: id, score, card, health };
    }),
  read('channel_videos', 'List a channel\'s videos', 'Videos of a channel with views, likes, length and publish date, newest first unless sort says otherwise. Returns { total, videos }.',
    obj({ channelId: CHANNEL, limit: int('How many (default 50, max 200)', { minimum: 1, maximum: 200 }), sort: { type: 'string', enum: ['newest', 'oldest', 'most_viewed'] }, format: { type: 'string', enum: ['all', 'long', 'shorts'] }, q: str('Title or description contains') }),
    async (a, ctx) => {
      const sort = a.sort === 'most_viewed' ? { sort: 'view_count', dir: 'desc' } : { sort: 'published_at', dir: a.sort === 'oldest' ? 'asc' : 'desc' };
      const r = await ctx.call('GET', `/api/channels/${enc(await ownedChannel(ctx, a.channelId))}/videos${q({ limit: Math.min(200, a.limit || 50), format: a.format, q: a.q, ...sort })}`);
      // a short row per video: an AI app reads the full text of one video with video_details
      return { total: r.total, videos: (r.videos || []).map(v => ({ id: v.id, title: v.title, publishedAt: v.published_at, views: v.view_count, likes: v.like_count, comments: v.comment_count, seconds: v.duration_seconds ?? v.duration, short: !!v.is_short, tags: (v.tags || []).length, descriptionWords: String(v.description || '').trim().split(/\s+/).filter(Boolean).length })) };
    }),
  read('video_details', 'Video details, checklist and earnings estimate', 'One video\'s title, description, tags and numbers, a checklist of what could be improved, and an earnings estimate range. Works for any public video. The estimate is from views and niche, not YouTube data: always say so and give the range, never one number.',
    obj({ videoId: str('YouTube video id') }, ['videoId']), async (a, ctx) => {
      const [video, checklist] = await Promise.all([ctx.call('GET', `/api/videos/${enc(a.videoId)}`), soft(() => ctx.call('GET', `/api/videos/${enc(a.videoId)}/checklist`))]);
      return { video, checklist, earningsEstimate: videoEstimate(video) };
    }),
  read('lookup_channel', 'Look up any channel', 'Public numbers for any YouTube channel from its link, @handle or channel id: title, subscribers, total views, uploads per week, recent uploads and a monthly earnings estimate range. It does not add the channel to the tracked competitors. Earnings are TubeDesk estimates from views and niche, not YouTube data: say so and give the range. Growth history is only there for channels the account already tracks.',
    obj({ input: str('Channel link, @handle or channel id (UC…)') }, ['input']), (a, ctx) => ctx.inAccount(() => lookupChannel(a.input))), // run in the account directly: a pasted link holds slashes, which the in-process API path refuses
  read('competitor_changes', 'What competitors changed', 'Title changes (and thumbnail changes TubeDesk could see) on the videos of tracked competitors, newest first, each with the video\'s average daily views before and after the change where TubeDesk has enough saved readings. Uses stored data only.',
    obj({ channelId: CHANNEL, days: int('Days to look back (default 90)', { minimum: 1, maximum: 365 }) }),
    async (a, ctx) => ctx.call('GET', `/api/competitors/${enc(await ownedChannel(ctx, a.channelId))}/changes${q({ days: a.days })}`)),
  read('monetization_forecast', 'YouTube Partner Program forecast', 'A projection of the date the user\'s channel reaches the YouTube Partner Program (1,000 subscribers plus 4,000 watch hours in 12 months, or 10 million Shorts views in 90 days) at its current pace, with the inputs used and what is missing. It is a projection, not a promise: say so.',
    obj({ channelId: CHANNEL }), async (a, ctx) => ctx.call('GET', `/api/channels/${enc(await ownedChannel(ctx, a.channelId))}/partner-forecast`)),
  read('media_kit', 'Media kit numbers', 'The user\'s channel numbers for sponsors: subscribers, average views, audience basics where YouTube Analytics is connected, and a sponsor-rate estimate range. The rate is a TubeDesk estimate, not a quote.',
    obj({ channelId: CHANNEL }), async (a, ctx) => ctx.call('GET', `/api/channels/${enc(await ownedChannel(ctx, a.channelId))}/media-kit`)),
  read('weekly_summary', 'This week on the channel', 'What TubeDesk changed on the user\'s channel this week, how subscribers and views moved, and one suggested next step.',
    obj({ channelId: CHANNEL }), async (a, ctx) => ctx.call('GET', `/api/channels/${enc(await ownedChannel(ctx, a.channelId))}/weekly`)),
  read('channel_analytics', 'Channel analytics', 'Views, watch time, subscribers gained and top videos for the user\'s channel over the last N days (YouTube Analytics).',
    obj({ channelId: CHANNEL, days: int('Days to look back (default 28)', { minimum: 7, maximum: 365 }) }),
    async (a, ctx) => ctx.call('GET', `/api/analytics/${enc(await ownedChannel(ctx, a.channelId))}/overview${q({ days: a.days || 28 })}`)),
  read('click_through_report', 'Impressions and click-through report', 'Impressions and click-through rate by video for the user\'s channel, to find titles and thumbnails that lose viewers.',
    obj({ channelId: CHANNEL, days: int('Days to look back (default 28)', { minimum: 7, maximum: 90 }) }),
    async (a, ctx) => {
      const r = await ctx.call('GET', `/api/reach/${enc(await ownedChannel(ctx, a.channelId))}${q({ days: a.days || 28 })}`);
      // without a report the totals are zeros: say they are missing, so an AI app does not quote them as real
      const why = { 'not-connected': 'YouTube Analytics is not connected for this channel.', error: 'TubeDesk could not read YouTube\'s impressions report the last time it tried.', 'not-started': 'TubeDesk has not started YouTube\'s impressions report for this channel.', 'waiting-for-first-report': 'YouTube is still preparing the first impressions report; it takes about two days.' }[r?.status];
      return why ? { ...r, note: `${why} The zeros here are missing data, not real numbers: do not quote them. channel_analytics has views and watch time.` } : r;
    }),
  read('keyword_research', 'Keyword research', 'What people search for around a topic on YouTube: related searches, an estimate of demand and how strong the competition is. Search numbers are estimates.',
    obj({ q: str('Topic or keyword'), country: str('Two-letter country (default from settings)') }, ['q']), (a, ctx) => ctx.runner('keyword_research', a)),
  read('find_outliers', 'Find outlier videos', 'Videos on a topic that did far better than their channel usually does. Answers from TubeDesk\'s shared research index when it has matches (free); otherwise uses YouTube search, which is limited each day. The multiples are TubeDesk calculations, not YouTube data: say so when you quote them.',
    obj({ q: str('Topic'), days: int('Published within N days'), maxSubs: int('Only channels up to this many subscribers'), format: { type: 'string', enum: ['all', 'long', 'shorts'] }, min: int('Only videos at least this many times their channel\'s usual views (default 3)', { minimum: 1, maximum: 1000 }) }, ['q']),
    async (a, ctx) => {
      const shared = await soft(() => ctx.call('GET', `/api/research/outliers${q({ q: a.q, min: a.min, format: a.format })}`));
      if (shared?.count) return shared;
      const { min: _min, ...rest } = a;
      return ctx.runner('outliers', rest);
    }),
  read('find_niches', 'Find niches with room', 'Smaller channels whose recent videos do far better than the channel usually does: topics with room for a newcomer. From TubeDesk\'s shared research index of public YouTube data. The multiples are TubeDesk calculations, not YouTube data. Returns on: false or ready: false while the index is not switched on yet.',
    obj({ q: str('Topic (leave out for all topics)'), maxSubs: int('Only channels up to this many subscribers (default 100000)', { minimum: 100 }), limit: int('How many (default 20)', { minimum: 1, maximum: 50 }) }),
    (a, ctx) => ctx.call('GET', `/api/research/niches${q({ q: a.q, maxSubs: a.maxSubs, limit: a.limit })}`)),
  read('title_formulas', 'Title formulas that work', 'Title structures (for example "I Tried [X] for [N] Days") that standout videos share, with how many use each and example titles. From TubeDesk\'s shared research index of public YouTube data; the multiples are TubeDesk calculations, not YouTube data. Returns on: false or ready: false while the index is not switched on yet.',
    obj({ q: str('Topic (leave out for all topics)'), limit: int('How many (default 15)', { minimum: 1, maximum: 40 }) }),
    (a, ctx) => ctx.call('GET', `/api/research/formulas${q({ q: a.q, limit: a.limit })}`)),
  read('similar_channels', 'Similar channels', 'Channels that make videos like the given channel.',
    obj({ channelId: CHANNEL, limit: int('How many (default 10)', { minimum: 1, maximum: 25 }) }),
    async (a, ctx) => ctx.runner('similar_channels', { channelId: await ownedChannel(ctx, a.channelId), limit: a.limit })),
  read('list_competitors', 'Tracked competitors and their recent uploads', 'The competitors tracked for the user\'s channel, with their uploads from the last N days.',
    obj({ channelId: CHANNEL, days: int('Days of uploads (default 14)', { minimum: 1, maximum: 60 }) }), async (a, ctx) => {
      const id = await ownedChannel(ctx, a.channelId);
      const [competitors, feed] = await Promise.all([ctx.call('GET', `/api/competitors/${enc(id)}`), soft(() => ctx.call('GET', `/api/competitors/${enc(id)}/feed${q({ days: a.days || 14 })}`))]);
      return { competitors, recentUploads: feed };
    }),
  read('idea_material', 'Material for video ideas', 'Signals to write video ideas from: competitor breakouts, rising searches, unanswered viewer questions and the channel\'s own best formats.',
    obj({ channelId: CHANNEL }), async (a, ctx) => { const id = await ownedChannel(ctx, a.channelId); return ctx.inAccount(async () => (await import('../services/ideas.js')).gatherSignals(id)); }),
  read('best_publish_time', 'Best time to publish', 'When the user\'s own viewers watch, as the next best publishing slots.',
    obj({ channelId: CHANNEL, count: int('How many slots (default 3)', { minimum: 1, maximum: 10 }), format: { type: 'string', enum: ['long', 'short'] } }),
    async (a, ctx) => ctx.runner('best_publish_time', { ...a, channelId: await ownedChannel(ctx, a.channelId) })),
  read('list_comments', 'Read comments', 'Recent comments on the user\'s channel or one video, with common questions grouped. filter: all, questions or unanswered.',
    obj({ channelId: CHANNEL, videoId: str('Only this video'), filter: { type: 'string', enum: ['all', 'questions', 'unanswered'] }, q: str('Contains this text') }),
    async (a, ctx) => { const id = await ownedChannel(ctx, a.channelId); const r = await ctx.call('GET', `/api/comments${q({ video: a.videoId, channel: a.videoId ? undefined : id, owner: id, filter: a.filter, q: a.q, pages: 2 })}`);
      return { ...r, threads: (r.threads || []).map(({ authorChannelId: _a, authorAvatar: _b, authorImage: _c, authorChannelUrl: _d, ...t }) => t) }; }),
  read('score_title', 'Score a title', 'Checks a video title (length, clarity, how it reads on a phone) and returns a score with what to change.',
    obj({ title: str('The title to check') }, ['title']), (a, ctx) => ctx.call('POST', '/api/packaging/title/analyze', { title: a.title }), { local: true }),
  read('score_description', 'Score a description', 'Checks a video description (opening lines, links, chapters, length) and returns what to change.',
    obj({ description: str('The description'), title: str('The video title') }, ['description']), (a, ctx) => ctx.call('POST', '/api/packaging/description/analyze', { description: a.description, title: a.title || '' }), { local: true }),
  read('list_bulk_edits', 'List previewed and applied edits', 'Edits to titles, descriptions and tags that were previewed, applied or undone, with their batch ids.',
    obj({ channelId: CHANNEL }), async (a, ctx) => ctx.call('GET', `/api/bulk${q({ channelId: await ownedChannel(ctx, a.channelId) })}`)),
  read('list_tracked_keywords', 'Tracked search rankings', 'Keywords the user tracks and where their videos rank for each.',
    obj({ channelId: CHANNEL }), (a, ctx) => ctx.call('GET', `/api/ranks${q({ channelId: a.channelId })}`)),
  read('get_settings', 'Read settings', 'The account\'s TubeDesk settings and what each one means.',
    obj({ group: str('Only this group, for example youtube, ideas, schedule') }), async (a, ctx) => {
      const r = await ctx.call('GET', `/api/config${q({ group: a.group })}`);
      // only the settings that mean something in the hosted service and that the account may change
      const keep = x => HOSTED_SETTINGS.has(x.key);
      return Array.isArray(r) ? r.filter(keep) : { ...r, settings: (r.settings || []).filter(keep) };
    }),
  read('usage_today', 'Today\'s YouTube data allowance', 'How much of today\'s YouTube data allowance this account has used, and when it resets.',
    obj(), async (a, ctx) => { const p = platformQuota(); return { account: (await ctx.call('GET', '/api/quota')).today, sharedAllowanceLeft: p.remaining > 0 && !p.exhausted }; }),

  read('list_shorts', 'Shorts cut from the user\'s videos', 'Shorts TubeDesk has cut for a channel, with a link to watch or download each one, and the videos that have a source file uploaded and can be cut.',
    obj({ channelId: CHANNEL }), async (a, ctx) => {
      const id = await ownedChannel(ctx, a.channelId);
      const [clips, up] = await Promise.all([ctx.call('GET', `/api/shorts/${enc(id)}`), ctx.inAccount(async () => (await import('./uploads.js')).list())]);
      return { shorts: clips.map(c => shortOut(c, ctx.base)), videosReadyToCut: up.map(u => ({ videoId: u.videoId, file: u.name, minutes: u.duration ? +(u.duration / 60).toFixed(1) : null })), howToAddAVideo: `The user uploads the original video file at ${ctx.base}/#/shorts (files cannot be sent through this connection).` };
    }),

  read('video_transcript', 'Transcribe an uploaded video', 'The spoken words of one of the user\'s videos with timestamps in seconds, from the source file they uploaded in the TubeDesk web app. Use it to choose moments for cut_shorts. Changes nothing on YouTube.',
    obj({ videoId: str('YouTube video id') }, ['videoId']), async (a, ctx) => {
      const t = await ctx.call('POST', `/api/transcripts/${enc(a.videoId)}`, {});
      const lines = []; let cur = [];
      (t.words || []).forEach((w, i) => { cur.push(w); const n = t.words[i + 1]; if (!n || /[.!?]$/.test(w.text) || n.start - w.end > 0.7 || cur.length >= 16) { lines.push({ start: +cur[0].start.toFixed(1), end: +cur.at(-1).end.toFixed(1), text: cur.map(x => x.text).join(' ') }); cur = []; } });
      return { videoId: a.videoId, seconds: t.duration, lines: lines.slice(0, 1500) };
    }, { idempotent: true }),
  write('cut_shorts', 'Cut Shorts from an uploaded video', 'Cut vertical Shorts with captions from one of the user\'s videos. Pass the moments you chose from video_transcript, or leave moments out and TubeDesk picks them. Returns at once; call list_shorts after a few minutes for the results. Nothing is posted to YouTube.',
    obj({ videoId: str('YouTube video id'), count: int('How many Shorts (default 3)', { minimum: 1, maximum: 6 }),
      moments: { type: 'array', description: 'Moments to cut: start and end in seconds (15 to 58 seconds long), a title under 60 characters, optional hookText (2 to 5 words shown on screen first) and description', items: { type: 'object', properties: { start: { type: 'number' }, end: { type: 'number' }, title: { type: 'string' }, hookText: { type: 'string' }, description: { type: 'string' } }, required: ['start', 'end', 'title'] } } }, ['videoId']),
    (a, ctx) => ctx.call('POST', `/api/shorts/make/${enc(a.videoId)}`, { count: a.count, moments: a.moments })),
  write('refresh_channel', 'Refresh a channel from YouTube', 'Fetch the latest videos and numbers for a channel now. Changes nothing on YouTube.',
    obj({ channelId: CHANNEL }), async (a, ctx) => ctx.call('POST', `/api/channels/${enc(await ownedChannel(ctx, a.channelId))}/sync`, {}), { idempotent: true }),
  write('add_competitor', 'Track a competitor', 'Start tracking another channel as a competitor of the user\'s channel. Changes nothing on YouTube.',
    obj({ input: str('Channel URL, @handle or id'), channelId: CHANNEL, note: str('Why it is tracked') }, ['input']),
    async (a, ctx) => ctx.call('POST', `/api/competitors/${enc(await ownedChannel(ctx, a.channelId))}`, { input: a.input, note: a.note || '' })),
  write('remove_competitor', 'Stop tracking a competitor', 'Stop tracking a competitor and delete what TubeDesk stored about it. Changes nothing on YouTube.',
    obj({ competitorId: str('The competitor channel id'), channelId: CHANNEL }, ['competitorId']),
    async (a, ctx) => removedOrSay(await ctx.call('DELETE', `/api/competitors/${enc(await ownedChannel(ctx, a.channelId))}/${enc(a.competitorId)}`), `"${String(a.competitorId).slice(0, 40)}" is not a tracked competitor of this channel. Call list_competitors for the ids.`), { destructive: true, idempotent: true }),
  write('preview_bulk_edit', 'Preview edits to titles, descriptions or tags', 'Prepare edits to one or many of the user\'s videos and return a preview with a batch id. Nothing changes on YouTube until apply_bulk_edit. ops: [{field: title|description|tags, action: set|append|prepend|replace|remove-line (text) or set|add|remove (tags), value, find, values}].',
    obj({ channelId: CHANNEL, videoIds: { type: 'array', items: { type: 'string' }, description: 'The videos to edit' }, q: str('Or: every video whose title contains this'), format: { type: 'string', enum: ['all', 'long', 'shorts'] }, since: str('Published on or after (YYYY-MM-DD)'), until: str('Published on or before'), ops: { type: 'array', items: { type: 'object' }, description: 'The edits' } }, ['ops']),
    async (a, ctx) => nextStep(await ctx.call('POST', '/api/bulk/preview', { channelId: await ownedChannel(ctx, a.channelId), videoIds: a.videoIds, q: a.q, format: a.format, since: a.since, until: a.until, ops: a.ops }))),
  write('apply_bulk_edit', 'Apply previewed edits to YouTube', 'Change the videos on YouTube as shown in a preview. Only call this after the user has seen the preview and said yes. The old values are kept so undo_bulk_edit can put them back.',
    obj({ batchId: int('The batch id from preview_bulk_edit') }, ['batchId']), async (a, ctx) => {
      const r = await ctx.call('POST', `/api/bulk/${enc(a.batchId)}/apply`, {});
      if (!r.applied) throw new Error(r.summary || 'Nothing was changed on YouTube.'); // never let a failed change read as done
      const { next: _n, ...rest } = r;
      return { ...rest, undo: `undo_bulk_edit with batchId ${a.batchId} puts the old values back.` };
    }, { destructive: true }),
  write('undo_bulk_edit', 'Undo applied edits', 'Put back the titles, descriptions and tags that an applied batch replaced.',
    obj({ batchId: int('The batch id') }, ['batchId']), async (a, ctx) => { const r = await ctx.call('POST', `/api/bulk/${enc(a.batchId)}/undo`, {}); if (!r.applied) throw new Error(r.summary || 'Nothing was put back.'); const { next: _n, undo: _u, ...rest } = r; return { ...rest, summary: `Put the earlier values back on ${rest.applied} video${rest.applied === 1 ? '' : 's'}.` }; }, { idempotent: true }),
  write('preview_translations', 'Preview a translated title and description', 'Prepare a translated title and description (a YouTube localization) for one or more of the user\'s videos and return a preview with a batch id. You write the translation; TubeDesk does not translate. Nothing changes on YouTube until apply_bulk_edit with that batch id, and undo_bulk_edit takes the translation off again. The same text goes on every video listed, so pass one video unless they share a title.',
    obj({ channelId: CHANNEL, videoId: str('The video to translate'), videoIds: { type: 'array', items: { type: 'string' }, description: 'Or several videos that get the same translated text' }, lang: str('Language code of the translation, for example es, pt-BR, hi'), title: str('The translated title (up to 100 characters)'), description: str('The translated description'), defaultLanguage: str('Only if the video has no language set: the language the video itself is in (default en)') }, ['lang', 'title']),
    async (a, ctx) => {
      const videoIds = [...new Set([a.videoId, ...(a.videoIds || [])].filter(Boolean).map(String))];
      if (!videoIds.length) throw new Error('preview_translations needs "videoId" or "videoIds".');
      return nextStep(await ctx.call('POST', '/api/bulk/preview', { channelId: await ownedChannel(ctx, a.channelId), videoIds, ops: [{ field: 'localizations', action: 'set', lang: a.lang, title: a.title, description: a.description || '', defaultLanguage: a.defaultLanguage }] }));
    }),
  read('list_title_tests', 'A/B tests and their results', 'The title and thumbnail A/B tests on the user\'s channel: which variant is showing now, each variant\'s views per day, and the winner once there is one.',
    obj({ channelId: CHANNEL }), async (a, ctx) => ctx.call('GET', `/api/tests${q({ channelId: await ownedChannel(ctx, a.channelId) })}`)),
  write('start_title_test', 'Start a title A/B test', 'Test one or two new titles against a video\'s current title. TubeDesk shows one title a day, reads each day\'s views from YouTube Analytics, then keeps the winner. Call it first without confirm to get the plan, show the plan to the user, and call again with confirm: true only after they say yes. The title on YouTube changes once a day while the test runs; stop_title_test puts the original back.',
    obj({ videoId: str('YouTube video id'), titles: { type: 'array', items: { type: 'string' }, description: 'One or two new titles (variants B and C). Variant A is the current title.' }, minViews: int('Views each title needs before a winner is named (default 100)', { minimum: 10 }), confirm: { type: 'boolean', description: 'true only after the user agreed to the plan' }, channelId: CHANNEL }, ['videoId', 'titles']),
    async (a, ctx) => ctx.call('POST', '/api/tests', { channelId: await ownedChannel(ctx, a.channelId), videoId: a.videoId, titles: a.titles, minViews: a.minViews, confirm: a.confirm === true }), { destructive: true }),
  write('stop_title_test', 'Stop an A/B test and restore the original', 'Stop a test and put the original title (or thumbnail) back on YouTube. Also undoes a finished test whose winner was kept.',
    obj({ testId: int('The test id from list_title_tests') }, ['testId']), (a, ctx) => ctx.call('POST', `/api/tests/${enc(a.testId)}/stop`, {}), { idempotent: true }),
  write('reply_to_comment', 'Reply to a comment', 'Post a public reply on YouTube as the user\'s channel. It is public at once and TubeDesk cannot take it back (the user can delete it on YouTube). Only call this after the user has approved the exact text.',
    obj({ parentId: str('The comment thread id'), text: str('The reply'), channelId: CHANNEL }, ['parentId', 'text']),
    async (a, ctx) => ctx.call('POST', '/api/comments/reply', { channelId: await ownedChannel(ctx, a.channelId), parentId: a.parentId, text: a.text }), { destructive: true }),
  write('track_keyword', 'Track a search ranking', 'Start tracking where the user\'s videos rank for a keyword. Changes nothing on YouTube.',
    obj({ keyword: str('The search phrase'), channelId: CHANNEL }, ['keyword']), async (a, ctx) => ctx.call('POST', '/api/ranks', { channelId: await ownedChannel(ctx, a.channelId), keyword: a.keyword })),
  write('untrack_keyword', 'Stop tracking a search ranking', 'Stop tracking a keyword and delete its ranking history.',
    obj({ id: int('The tracked keyword id from list_tracked_keywords') }, ['id']), async (a, ctx) => removedOrSay(await ctx.call('DELETE', `/api/ranks/${enc(a.id)}`), `No tracked keyword has id ${a.id}. Call list_tracked_keywords for the ids.`), { destructive: true, idempotent: true }),
  write('update_settings', 'Change settings', 'Change TubeDesk settings for this account, for example the default country or how many ideas to prepare.',
    obj({ settings: { type: 'object', description: 'key: value pairs, from get_settings' } }, ['settings']),
    (a, ctx) => { if (!a.settings || typeof a.settings !== 'object' || Array.isArray(a.settings)) throw new Error('settings must be an object of key: value pairs'); return ctx.call('PUT', '/api/config', a.settings); }, { idempotent: true }),
];

for (const t of HOSTED_TOOLS) { if (t.name.length > 64 || !/^[a-z][a-z0-9_]*$/.test(t.name)) throw new Error(`bad tool name ${t.name}`); }
const BY_NAME = new Map(HOSTED_TOOLS.map(t => [t.name, t]));

// Google's policy for apps that use its sign-in: YouTube data and YouTube actions may not be handed to an outside AI
// agent connector or MCP server. So the hosted connector, which runs on TubeDesk's verified Google sign-in, offers only
// tools that never touch YouTube unless TUBEDESK_CONNECTOR_YOUTUBE=1 (kept for tests and private deployments that run on
// their own Google project). The self-hosted TubeDesk, on the creator's own Google project, keeps every tool.
export const connectorYouTubeOn = (env = process.env) => String(env.TUBEDESK_CONNECTOR_YOUTUBE || '').trim() === '1';
/** Tools that read or change nothing on YouTube and use no YouTube data: they work on the text the AI app sends. */
const NO_YOUTUBE = new Set(['score_title', 'score_description', 'get_settings', 'update_settings']);
export const NO_YOUTUBE_MESSAGE = base => `TubeDesk's ChatGPT and Claude connector does not read or change YouTube data: Google does not allow an app that uses its sign-in to pass YouTube data to an AI app. Here it can check titles and descriptions the user pastes (score_title, score_description). For the channel's numbers, fixes, tests and comments, the user opens ${base || 'https://app.gettubedesk.com'} in a browser. Tell the user this plainly; do not retry.`;
const youtubeFreeStart = read('start', 'Start: what this connector can do',
  'Call this first. Says what this connector can do: check titles and descriptions the user pastes. It does not read or change YouTube data.',
  obj({ channelId: CHANNEL }), (a, ctx) => ({ connected: true, youtubeData: false, canDo: ['score_title', 'score_description'], note: NO_YOUTUBE_MESSAGE(ctx.base) }), { local: true });
const offered = () => (connectorYouTubeOn() ? HOSTED_TOOLS : [youtubeFreeStart, ...HOSTED_TOOLS.filter(t => NO_YOUTUBE.has(t.name))]);
export const toolList = () => offered().map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations }));

/** Run a hosted tool for an account. Arguments are checked against the tool's schema first. */
/** `web`: called by TubeDesk's own signed-in web app, not by an AI app, so the YouTube tools stay available. */
export async function runHostedTool(accountId, name, args, { base, web = false }) {
  const youtube = web || connectorYouTubeOn();
  if (!youtube && BY_NAME.has(name) && !NO_YOUTUBE.has(name) && name !== 'start') throw new Error(NO_YOUTUBE_MESSAGE(base));
  const tool = !youtube && name === 'start' ? youtubeFreeStart : BY_NAME.get(name);
  if (!tool) throw new Error(`Unknown tool "${name}". Call tools/list for the tools TubeDesk offers.`);
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const props = tool.inputSchema.properties || {};
  for (const k of Object.keys(a)) if (!Object.hasOwn(props, k)) throw new Error(`"${k}" is not an input of ${name}. Inputs: ${Object.keys(props).join(', ') || 'none'}.`);
  for (const k of tool.inputSchema.required || []) if (a[k] === undefined || a[k] === null || a[k] === '') throw new Error(`${name} needs "${k}".`);
  for (const [k, v] of Object.entries(a)) {
    const want = props[k].type;
    const ok = want === 'string' ? typeof v === 'string' : want === 'integer' ? Number.isInteger(v) : want === 'array' ? Array.isArray(v) : want === 'object' ? (v && typeof v === 'object' && !Array.isArray(v)) : true;
    if (!ok) throw new Error(`"${k}" must be ${want === 'integer' ? 'a whole number' : want === 'array' ? 'a list' : `a${want === 'object' ? 'n' : ''} ${want}`}.`);
    if (props[k].enum && !props[k].enum.includes(v)) throw new Error(`"${k}" must be one of: ${props[k].enum.join(', ')}.`);
    if (typeof v === 'string' && v.length > 20_000) throw new Error(`"${k}" is too long.`);
  }
  const call = (method, p, body) => callApi(accountId, method, p, body);
  const ctx = { accountId, base, call, runner: createToolRunner(call), inAccount: fn => withAccount(accountId, fn) };
  return tool.run(a, ctx);
}
