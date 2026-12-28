# TubeDesk

**Your own YouTube research desk. Self-hosted, MIT-licensed, built for the channels you run.**

Keyword trees with a demand score, outliers and breakouts, competitor snapshots, owner analytics and a comments inbox that groups what your viewers keep asking. It runs at `localhost:4949` on your machine, against your own YouTube API quota, and your data never leaves your computer.

```bash
git clone https://github.com/WealthRxAi/tubedesk && cd tubedesk
npm install && npm start   # open http://localhost:4949
```

Needs Node 20+, a Google Cloud project with the YouTube Data API v3 and YouTube Analytics API, and Claude Code on your PATH or an Anthropic API key for the AI coach.

| You get | Where |
| --- | --- |
| Keyword trees, long-tail and question lists, demand score | Keywords |
| Outliers and breakouts across your channels and competitors | Outliers |
| Daily competitor snapshots, comparisons and alerts | Competitors |
| Retention, traffic sources, audience, revenue (owner) | Analytics |
| Title, tag, chapter and thumbnail checks, A/B planning | Packaging |
| Viewer questions clustered, AI reply drafts | Comments |

Free and open source. If it helps your channel, a star helps other creators find it.

<p align="center">
  <img src="docs/screenshots/dashboard.jpg" width="49%" alt="Dashboard: channel score, Analytics API numbers, breakouts">
  <img src="docs/screenshots/extension-watch.jpg" width="49%" alt="Chrome extension on a watch page: est. revenue, outlier x, SEO, tags">
</p>
<p align="center">
  <img src="docs/screenshots/extension-channel.jpg" width="49%" alt="Extension on a channel page: est. monthly and yearly revenue">
  <img src="docs/screenshots/extension-chips.jpg" width="49%" alt="Chips on every thumbnail: views, views/day, x vs channel average, est. revenue">
</p>
<p align="center">
  <img src="docs/screenshots/keywords.jpg" width="32%" alt="Keyword research with Demand Index">
  <img src="docs/screenshots/competitors.jpg" width="32%" alt="Competitor comparison">
  <img src="docs/screenshots/packaging.jpg" width="32%" alt="Title lab and AI title generator">
</p>
<p align="center">
  <img src="docs/screenshots/radar.jpg" width="49%" alt="Virality radar: title/thumbnail variants ranked on 8 axes with a calibrated prediction">
  <img src="docs/screenshots/radar-watch.jpg" width="49%" alt="Live watch: each new upload's pace vs the channel's usual launch curve">
</p>

## What it does

New to outliers? Start with the guide: [How to find outlier videos in your YouTube niche](https://gettubedesk.com/guides/find-outlier-videos.html).

| Area | Features | Data source |
|---|---|---|
| **Channels** | Multi-channel workspaces with isolated data; connect with Google (ownership proof) or add by ID/handle/URL; bulk switching | Data API, OAuth |
| **Video library** | Filter by format/date/text, sort, per-video detail, publishing checklist, first-N-days vs peer comparison, daily view history, packaging-change history, staged metadata edits applied via `videos.update`, CSV export, JSON backup, playlists | Data API |
| **Analytics** (owner) | Overview with period deltas, daily charts, top videos, audience retention curve with drop detection, traffic sources incl. **real search terms**, suggested-from videos, external sites, geography, age/gender, devices, subscribers gained/lost by day and by video, watch hours + YPP progress, content-type mix, revenue/RPM (YPP channels), publish-slot heatmap, **impressions & CTR pulled automatically every day** (Reporting API reach reports; Studio CSV import still available for older periods) | Analytics API, Reporting API, local data |
| **Keywords** | Autocomplete tree (letters + question prefixes), long-tail and question lists, modifiers, competition evidence from a real search sample with a transparent opportunity score, score history, rising/dropped suggestions | Suggest endpoint (free), Data API |
| **Outliers** | Library outliers across own + competitor channels (views ÷ channel median, per format), search-driven breakout finder (views ÷ subscribers, velocity), similar videos | Local data, Data API |
| **Trending & niches** | mostPopular chart by region/category, niche channel finder sized by views-per-video, title structure analysis (patterns, never copied titles) | Data API |
| **Competitors** | Watchlist, side-by-side comparison, upload feed, daily snapshots → growth, alerts (new uploads, 3× breakouts, title/thumbnail changes), report cards, 90-day scenario projections, packaging history | Data API + scheduler |
| **Autopilot & daily ideas** | Lagging uploads diagnosed with real CTR (packaging vs reach vs watch time); honest alternative titles + thumbnails cut from your source video, scored on the radar, winner swapped in via the API, graded on CTR after 48 h and auto-reverted if worse; a morning idea list built from competitor breakouts, your winners, real search terms and new autocomplete suggestions, every title radar-scored; phone alerts by iMessage, ntfy or webhook with quiet hours | Reporting API, Analytics API, Data API, AI, ffmpeg |
| **Virality radar** | Score 1–8 title/thumbnail variants (plus the opening hook) before publishing on 8 axes — topic demand, proven-pattern fit, freshness, title craft, curiosity, emotion, thumbnail, hook — with a predicted multiplier vs your usual views, an 80% range and P(breakout); **calibrated on your own history** with a time-ordered holdout that grades itself; hourly **live watch** of new uploads (yours and competitors') against your usual launch curve with breakout/lagging alerts; prediction-vs-outcome history | Local data, suggest, AI, Data API |
| **Packaging** | Title analyzer (named heuristics, no CTR claims), AI title generator, description checker/drafter, tag helper (500-char limit enforced), chapter validator, thumbnail preview in YouTube layouts incl. 160px test, AI thumbnail critique, Test & Compare planner, metadata translation, channel health report, staged-edit review, safety preflight | Local + AI |
| **AI coach** | Quick / deep / max modes grounded in a factual context built from your data, daily ideas, idea generator, channel audit, weekly plan, idea validation, beginner next steps, lessons | Claude Code CLI |
| **Production** | Script writer with [CITE] markers, caption download for owned videos, chapters from transcript, clip-moment finder for Shorts, repurposing (blog/LinkedIn/Threads/newsletter), hook advisor, script rubric | Data API + AI |
| **Comments** | Inbox with unanswered/question/mention filters, question clusters, word cloud, AI reply drafts, reply templates, post replies, transparent giveaway draw, CSV | Data API |
| **Scores** | Channel Score (consistency, packaging health, hit rate, engagement, growth) with the weakest signal called out; per-video Score (packaging × performance vs channel median × engagement); keyword Demand Index — all with components and formulas visible | Local data, suggest |
| **Browser extension** | On youtube.com: stats panel under every video (views, views/hour or /day, **estimated video revenue**, outlier × vs that channel's median, velocity, likes/comments rates, views ÷ subs, SEO score, length, publish time, tags + copy), a channel card with **estimated monthly/yearly revenue**, uploads/week, median views and recent breakouts; a full channel panel on any channel page with its recent uploads ranked by outlier ×; **chips on every thumbnail** across home, search, related and channel grids (views, views/day, × vs channel average, est. revenue); one-click track-as-competitor and save-to-board; demand panel on search results; popup with your channels' today numbers and alerts | Local TubeDesk server |
| **Shorts, best times, all channels** | Breakouts cut into vertical Shorts automatically: local transcription (whisper.cpp, free), AI-picked self-contained moments, every title radar-scored, 9:16 render with word-timed captions and an on-screen hook, scheduled into your best slots on YouTube and Instagram; publish times learned from your own history (`"publishAt":"best"`); every owned channel + Instagram on one board with a weekly summary to your phone; Instagram reels paced against your usual reel with breakout alerts; unanswered viewer questions feed the daily idea list | Local whisper.cpp + ffmpeg, Data API, Analytics API, Instagram API, AI |
| **System** | Quota meter and history, response cache, daily scheduler, earnings and valuation scenario calculators | — |

Everything that is an estimate or heuristic is labeled as such in the UI. Nothing asserts proprietary scores, predicted CTR, or third-party revenue figures. The one prediction TubeDesk makes — the radar's views multiplier — is fitted on your own channel's history, shown as a range, and graded on newer videos the model never saw.

## Requirements

- Node.js 20+ (Claude Code already needs this)
- ffmpeg (optional, for the media pipeline), whisper.cpp (optional, for Shorts and hook scoring) and cloudflared (optional, for Instagram publishing) — all free via Homebrew: `brew install ffmpeg whisper-cpp cloudflared`
- A Google Cloud project (free) with **YouTube Data API v3** and **YouTube Analytics API** enabled
- Claude Code on PATH for the AI features (`claude --version` works), or an Anthropic API key

## Install

```bash
cd tubedesk
npm install
npm start            # http://localhost:4949
```

`npm test` runs 28 backend tests against a built-in mock of the YouTube APIs. `python3 test/ui-smoke.py` drives every screen in headless Chromium and `xvfb-run python3 test/ext-smoke.py` loads the extension against fake YouTube pages (both need `pip install playwright && playwright install chromium`).

### Run it permanently on a Mac (launchd)

```bash
./install-mac.sh     # installs a LaunchAgent that starts TubeDesk at login and keeps it running
```

Logs: `~/Library/Logs/tubedesk.log`. Remove with `launchctl unload ~/Library/LaunchAgents/com.tubedesk.plist`.

## Setup (once, ~10 minutes)

1. Create a Google Cloud project → **APIs & Services → Library** → enable *YouTube Data API v3* and *YouTube Analytics API*.
2. **Credentials → Create credentials → API key.** Paste it into Settings. This alone powers all public data (10,000 units/day; the app caches aggressively and shows the meter).
3. **Credentials → Create credentials → OAuth client ID → Web application.** Add redirect URI `http://localhost:4949/oauth/callback`. On the OAuth consent screen choose External and add your Google account(s) as test users. Paste client ID and secret into Settings.
4. Channels → **Connect with Google.** Every channel the account owns (including brand channels) is added, tokens are stored locally, and the library syncs.
5. Add competitors under Competitors. The daily snapshot (06:15 local by default) refreshes everything and raises alerts.

### Browser extension

`chrome://extensions` → Developer mode → **Load unpacked** → choose the `extension/` folder. Works in Chrome, Brave, Edge, Arc (Firefox: load `manifest.json` as a temporary add-on). It only talks to `http://localhost:4949`; change the address under the extension's options if you run TubeDesk elsewhere.

**About the revenue numbers.** For channels you don't own, YouTube publishes no revenue, so the extension estimates it the way vidIQ and Social Blade do: public views × an RPM band for the niche (detected from title/tags/category; Shorts get the Shorts band). It's a range, not a measurement. Your own channels' real revenue is under Analytics → Revenue once connected with Google. Thumbnail chips cost 1 quota unit per 50 videos (+1 per 50 channels) and are cached, so an hour of browsing is a few dozen units out of 10,000.

**Updating.** Pull or copy the new files, then Settings → **Restart TubeDesk** (the LaunchAgent relaunches it) and click the reload icon on the extension's card in `chrome://extensions`.

### Audit export

`GET /api/export/audit/<channelId>` writes `data/exports/<handle>-tubedesk-audit.json`: channel identity, the full synced catalogue (id, title, URL, date, duration, format, description, tags), channel and per-video Analytics for the latest 28 complete days and the 28 before (views, watch time, avg view duration, avg % viewed, likes, comments, shares, subs gained, advertising views), traffic sources, retention curves (capped at 60 videos; `?retention=N`), revenue, and Studio-import impressions/CTR when present. Every dataset carries its source and dates; anything unavailable is `null` with a reason. No credentials are included. `?days=7` changes the window.

### Impressions and CTR (automatic)

Since January 2026 YouTube's Reporting API publishes daily *reach* reports with thumbnail impressions and impressions CTR. TubeDesk schedules the `channel_reach_basic_a1` report for every Google-connected channel, downloads new reports each morning (07:25) and keeps every row locally (YouTube only keeps reports for a limited time). The first reports arrive about two days after the job is scheduled. One-time setup: in the same Google Cloud project as your OAuth client, enable **YouTube Reporting API** (free, no quota cost). Analytics → *Impressions & CTR* shows daily impressions/CTR, your usual first-3-day CTR and high-impression/low-CTR videos.

### Impressions and CTR (manual import)

For periods before the automatic feed started (reach reports only cover the days after the job is scheduled), import them from YouTube Studio → Analytics → Advanced mode → Content → add the Impressions / CTR / Average view duration columns → Export → CSV, then drop the file on Analytics → *Impressions & CTR*.

## Virality radar

Rate a video package before you publish, learn what actually moves views on *your* channel, and catch breakouts while they are still rising. **Create → Virality radar** in the app, `/api/radar/*` for agents, or the `radar_score` / `radar_watch` / `radar_calibrate` MCP tools.

**1. Score an idea.** Paste up to 8 title variants, optionally thumbnails (one image tested with every title, several images with one title for a thumbnail A/B, or paired) and the first ~30 seconds of the script. Each package gets 8 axes, 0–100:

| Axis | How it is measured | Backtested |
|---|---|---|
| Topic demand | Demand Index from free autocomplete signals | no — autocomplete today reflects demand old videos may have created |
| Proven-pattern fit | how videos with overlapping topics and the same format did vs their own channel baseline (your library + tracked competitors) | yes, using only videos published earlier |
| Freshness | title overlap with uploads from you and competitors in the last 90 days; repeating your own recent video caps it at 25 | yes |
| Title craft | the Packaging title checklist | yes |
| Curiosity, Emotion | AI rating of title + thumbnail together | yes |
| Thumbnail | AI vision rating (focal point, 160 px legibility, contrast, complements the title) | yes (current thumbnail) |
| Hook | AI rating of the opening | yes — from local whisper.cpp transcripts of your source files (free), plus up to `radar_hook_captions` (10) caption downloads per calibration for older uploads |

The composite is a weighted mean of the axes that could be scored. It maps to **predicted views ÷ your usual views** (the median of your 10 nearest-in-time same-format uploads), with an 80% range and P(≥ 2×). Every weak axis comes with a concrete fix. Scored ideas are saved and linked automatically to the upload with the matching title, so **History** shows prediction vs outcome.

**2. Calibrate.** Backtests the radar on your synced library plus tracked competitors: each video's outcome is its views ÷ its local baseline (so channel growth isn't counted as success). Weights blend each axis's correlation with outcomes and its prior, trusting data more as the sample grows; a time-ordered holdout (fit on the oldest 70%, test on the newest 30%) reports Spearman rank accuracy, top-quartile hit rate vs base rate, and breakouts caught, and labels the model *useful*, *weak* or *not predictive yet*. If the score doesn't predict views on your history, the radar says so and stops pretending (every package gets your baseline). AI ratings are cached per video, so re-runs only pay for new uploads. It re-calibrates itself weekly (Sunday 06:40).

**3. Live watch.** Every hour (≈ 2 quota units per channel) it re-reads views of uploads younger than 7 days (competitors: 3 days) and compares them with your usual views at the same age — from hourly launch curves of earlier uploads once enough exist, otherwise daily snapshots, otherwise a labelled estimate. ≥ 2× pace raises a breakout alert (pin a comment, cut Shorts, script a follow-up while it's hot); ≤ 0.6× after 24 h raises a lagging alert (swap title/thumbnail — the fastest lever early). Competitor breakouts are flagged as response-video opportunities. For Google-connected channels, retention vs your channel average is added after 48 h.

```bash
curl -X POST localhost:4949/api/radar/score -H 'content-type: application/json' -d '{"channelId":"UC…","variants":[{"title":"A"},{"title":"B"}],"hook":"first 30s","format":"long"}'
curl -X POST 'localhost:4949/api/radar/calibrate/UC…?wait=1'
curl localhost:4949/api/radar/watch/UC…
```

Settings keys: `radar_enabled`, `radar_watch_cron` (`7 * * * *`), `radar_calibrate_cron` (`40 6 * * 0`), `radar_calibrate_ai`, `radar_ai_limit` (60), `radar_min_age_days` (14), `radar_watch_days` (7), `radar_watch_competitor_days` (3), `radar_watch_competitors` (1), `radar_breakout_x` (2), `radar_curve_exponent` (0.6).

## Autopilot, daily ideas and phone alerts

**Autopilot** (Virality radar → Autopilot). When an upload runs under 0.6× your usual pace after 24 h, or its real CTR is below 75% of your usual first-days CTR, TubeDesk diagnoses why:
- *packaging* (people see it, don't click) or *unknown* (no CTR yet) → it acts;
- *reach* (normal CTR, fewer impressions) or *watch time* → it tells you what to do instead and leaves the packaging alone.

To act it writes four honest alternative titles (the description is the source of truth), builds thumbnail candidates (your thumbnail bank, or frames cut from the source video with bold text — automatic for videos published through TubeDesk), scores everything on the radar against the current package in one batch, and swaps in a winner that beats it by `autopilot_min_gain` (8) points through `videos.update` / `thumbnails.set` (100 quota units). One swap per video; never touches a video with your own staged edits; Shorts excluded by default. After 48 h it compares CTR before vs after the change and reverts automatically if CTR fell by more than 15%. Modes: `auto` (default), `suggest` (stage it and ping you to approve), `off`. Every change is logged with before/after and a one-click undo.

**Daily ideas** (06:50). Evidence first: competitor uploads at ≥ 2× their channel's usual views in the last 30 days, your own ≥ 1.75× winners, the real YouTube search terms that brought viewers to you (owner Analytics), new autocomplete suggestions around your strongest topics, and the questions your viewers keep asking in comments (last 30 days, not yet answered by you, grouped by topic; `ideas_comments`). The AI turns that into ideas (three titles, thumbnail text, a hook, format) that must cite their evidence; every title is radar-scored, near-repeats of the last 14 days are dropped, and the top three go to your phone. Dashboard shows today's top three.

**Phone alerts.** Breakouts (YouTube and Instagram), lagging uploads, autopilot changes/reverts, the idea list, Shorts cut and scheduled, failed scheduled uploads and the Monday summary. **One-step setup:** Virality radar → Autopilot → Phone alerts → **Set up phone alerts** (or `POST /api/notify/setup`, or the `setup_phone_alerts` tool from an AI on the Mac). TubeDesk picks a private ntfy topic, sends a test and shows a QR code; install the free ntfy app on the phone and scan it (or tap + and enter the topic). Channels (all free): **iMessage** sent by the Mac's own Messages app (`notify_imessage_to`; first send asks macOS for permission to control Messages), **ntfy** push app (`notify_ntfy_topic`), or any **webhook** (`notify_webhook_url`; Slack/Discord-compatible body). Quiet hours (`notify_quiet`, default `22-7`; `off` or empty for none) hold messages and send them as one digest afterwards. Kinds: `notify_kinds`.

## Shorts from breakouts, best publish times, all channels

**Shorts from breakouts** (Virality radar → Shorts). When one of your long-form uploads breaks out on the live watch and TubeDesk has its source file (automatic for videos published through TubeDesk; otherwise link it under Autopilot → Source file), it:
1. transcribes the file on your Mac with **whisper.cpp** (`brew install whisper-cpp`; the free `small.en` model, ~470 MB, downloads itself on first use into `data/models`; `whisper_model_name` picks another),
2. asks the AI for the strongest self-contained moments (`clips_min_seconds`–`clips_max_seconds`, default 15–58 s), snapped to word boundaries,
3. scores every candidate title on the radar as a Short and keeps the best `clips_count` (3),
4. renders each as 1080×1920 with word-timed captions and a 3-second on-screen hook, plus a cover frame,
5. schedules them into your next best **Shorts** slots, one per slot: YouTube uploads 90 minutes early as private with `publishAt` (YouTube flips it public), Instagram posts at the slot from TubeDesk's publish queue (Instagram has no scheduling API). Uploads are spread across days so the 1,600-unit YouTube upload never exhausts the daily quota; if it would, the upload moves one day.

`clips_publish`: `auto` (default) or `review` (cut, then wait for you). `clips_platforms`: `youtube,instagram`. Every clip can be previewed, scheduled, published now or cancelled in the app. An upload interrupted by a restart is never re-sent automatically (a duplicate public post is worse than a missed one); you get a failed item and a "Publish now" button.

**Best publish times.** TubeDesk fits your own history — views ÷ local baseline by local weekday and 3-hour block, shrunk toward neutral where data is thin — and returns the next free slots at least 20 h apart, never midnight–6 am, skipping slots already taken by scheduled uploads. Use it anywhere with `"publishAt": "best"` (YouTube and Instagram publish endpoints), `GET /api/slots/:channelId?format=short`, or the `best_publish_time` MCP tool. Under 8 uploads it falls back to `default_publish_hour` (15:00) in `timezone`.

**All channels** (Desk → All channels). Every owned channel on one board: views and subscribers this week vs last (from daily snapshots), the latest upload's pace and status, 28-day CTR, monetization progress, open alerts, what the autopilot did, today's top idea and queued Shorts — plus Instagram. The same summary goes to your phone every Monday 08:10 (`weekly_summary_cron`).

**Instagram reels on the radar.** With Instagram connected, the hourly watch also pulls your reels from the last 3 days (`radar_watch_ig_days`) with their insights (`views`, reach, shares, saves) and paces each one against your earlier reels at the same age (reels are front-loaded, so until hourly history exists the estimate uses a flatter curve, `radar_curve_exponent_ig` 0.35); ≥ 2× sends a breakout alert (3× while the baseline is only an estimate). Insights need the `instagram_business_manage_insights` permission on your token.

```bash
curl -X POST 'localhost:4949/api/shorts/make/VIDEO_ID?wait=1'
curl 'localhost:4949/api/slots/UC…?format=short&count=5'
curl localhost:4949/api/portfolio
curl -X POST 'localhost:4949/api/publish/youtube?wait=1' -H 'content-type: application/json' -d '{"file":"/abs/v.mp4","title":"…","publishAt":"best","format":"long"}'
```


## Built to keep working (reliability)

TubeDesk runs unattended on your Mac, so it looks after itself:

- **Retries and timeouts on every outside call** (YouTube, Google sign-in, Instagram, TikTok, Threads, Facebook, LinkedIn, AI, voice). Network drops, timeouts, 429s and 5xx errors are retried with backoff; actions that may already have happened (posting a comment, publishing) are never sent twice.
- **YouTube's quota on YouTube's clock**: the ledger counts Pacific days (when Google actually resets it). If Google says the quota is gone, TubeDesk stops calling until the reset, and scheduled work picks up again after midnight Pacific. A reserve is kept for scheduled uploads and autopilot reverts.
- **No missed jobs**: every scheduled job is logged. If the Mac was asleep or a run failed, it is retried (every 10 minutes, backing off after failures), while a fresh install doesn't fire every daily job at once.
- **Nightly backups** (7 daily + 8 weekly, checked for integrity) and one-click restore; housekeeping keeps the database small.
- **Morning check-up** (Health page, `health` tool): database, disk, backups, quota, every channel's Google sign-in, Instagram/TikTok tokens, jobs, the publishing queue, ffmpeg/transcriber, alerts, updates — each with the exact fix, texted once a day when something breaks. It also recognises Google's 7-day sign-in expiry for OAuth apps left in "Testing" and says how to stop it.
- **Self-updating with rollback**: every night it fast-forwards to the latest version on GitHub (never over local edits). If a new version fails to start three times, the boot guard puts the previous version back and skips that version.
- **Crash-safe**: a stray error is logged instead of taking TubeDesk down; a real crash restarts cleanly under launchd; the database is closed properly on shutdown.

## Research and workflow

- **Outlier index**: every morning TubeDesk spends spare quota (1,500 units by default, always leaving 3,000 free) searching your niches and keeps every video it sees, with views ÷ that channel's average. It becomes your own searchable outlier database — free to search, growing every day. On top of it: a **niche finder** (small or young channels pulling outsized views), **title formulas** ("I Tried [X] for [N] Days", with how many outliers use each and how well they do) and **similar thumbnails** (a perceptual hash + colour layout of every thumbnail seen; search by video or by an image you're designing).
- **Rank tracker**: daily position of your videos in YouTube search for your keywords (100 units per keyword), with 7-day change.
- **Competitor audience**: questions and requests under your competitors' best recent videos, grouped by topic — they also feed the daily idea list.
- **Bulk editor**: change titles, descriptions or tags across many videos — preview (problems flagged), apply, undo.
- **Shorts from any video**: TubeDesk finds each upload's original file on your Mac (same length, in Movies/Downloads/Desktop/Documents) so Shorts can be cut from any of your videos, not only ones it published.
- **Make a video**: idea → script → titles scored on the radar → your own voice with word-timed captions → background (your footage, an AI image, or a clean branded card) → render → cover → optionally scheduled at your best slot on YouTube and the brand's Instagram/TikTok. One call: `make_video`.
- **More places to publish**: Instagram carousels and Stories; Threads, Facebook Pages and LinkedIn through their free official APIs, one account per brand. (X is not supported: its API charges for posting.)
- **On your phone**: once Tailscale is signed in, TubeDesk serves the full app privately on your tailnet (never the internet) and texts you the address. Install the free Tailscale app on your phone, open the address, "Add to Home Screen". Only requests from your own Tailscale login on a tailnet address are accepted.

## Zero setup: install once, every AI uses it

Like installing vidIQ — after `./install-mac.sh`, TubeDesk shows up in every AI you use, for every brand, without being told:

- **Every AI app on this Mac connects itself** at every start: Claude (desktop), Claude Code (full plugin with skills), Codex, Cursor, Gemini CLI, GitHub Copilot (CLI + VS Code), Windsurf, LM Studio. Each gets the `tubedesk` tools and a standing rule — use TubeDesk for anything about your YouTube, Instagram and TikTok, never vidIQ. Your own settings are never overwritten (files are backed up once; entries you made yourself are left alone). Settings → *AI apps on this Mac* shows the status and can disconnect everything.
- **Every AI knows all your brands**: each owned YouTube channel with its linked Instagram and TikTok accounts is part of the tool instructions, so no one has to say which channel. "All channels" means all of them.
- **One Instagram and TikTok account per brand**: add as many accounts as you have brands (`add_instagram_account`, TikTok sign-in per account) and link each to its YouTube channel. Shorts, the reels radar, scheduled posts and the weekly board use each brand's own accounts; a brand without an account is skipped rather than posting to another brand.
- **The AI sets TubeDesk up**: ask any AI to "set up TubeDesk" — the `setup-tubedesk` skill (and `setup_status`) walk it through API keys, every channel's Google sign-in, every brand's Instagram/TikTok, alerts and remote access in your browser. You only sign in and click Allow.
- **Remote access turns itself on** as soon as Tailscale is signed in (checked every 10 minutes); if Tailscale needs you to allow Funnel once, the link arrives on your phone. It never replaces a Tailscale Serve/Funnel setup you use for something else, and stays off once you turn it off (in TubeDesk or in Tailscale).
- **Remote AI apps can add accounts, not take them over**: an approved app may add a brand's first Instagram/TikTok account; moving, removing or changing the default account, and the token settings, stay on the Mac.

## Use TubeDesk from any AI

Like vidIQ, TubeDesk works inside the AI you already use — ChatGPT, Claude (web, phone, desktop, Code), Gemini, Grok, Cursor, Codex, n8n — and the AI can **set TubeDesk up for you**: ask it to "set up TubeDesk" and it checks `setup_status`, fills in settings with `update_settings`, adds your channels and competitors, and hands you the one consent link it can't click for you.

**On this Mac** nothing else is needed: the Claude plugin (below), or any MCP client with `node /path/to/tubedesk/mcp/server.js`, or plain HTTP `POST http://localhost:4949/api/tools/<tool>` (`GET /api/openapi.json`).

**From anywhere** (ChatGPT, Claude on the web or phone, Gemini, Grok): TubeDesk gets one permanent private address through **Tailscale Funnel** (free).
1. Install Tailscale once: `brew install --cask tailscale`, open it, sign in.
2. Settings → *Use TubeDesk from any AI* → **Turn on remote access** (Tailscale asks once to allow Funnel for the Mac).
3. Add the **MCP connector URL** (`https://<your-mac>.<tailnet>.ts.net/mcp`) to your AI app:
   - Claude: Settings → Connectors → Add custom connector.
   - ChatGPT: Settings → Apps & Connectors → Advanced → Developer mode → Create (OAuth). A custom GPT can instead import `…/openapi.json?for=gpt` as an Action with an API key.
   - Gemini CLI / Grok / n8n / scripts: the MCP URL or `…/openapi.json` with `Authorization: Bearer <API key>` (create keys in the same card).
4. The app asks you to approve: TubeDesk texts you an **8-digit code** (or press Approve in Settings on the Mac). Connected apps and keys can be disconnected any time.

How it stays safe: Funnel forwards to a **separate listener** (port 4950) that only serves the MCP endpoint, OAuth sign-in, the OpenAPI spec and tool calls — the app, its settings page and the raw API are never reachable from outside. Every call needs an approved token (PKCE, rotating refresh tokens, replay revokes the app) or an API key; tokens are stored only as hashes. Remote apps can't change program paths, network or alert settings, manage access, or write files outside your media folders; video timelines are validated so they can't smuggle extra ffmpeg filters; and the Mac's own port refuses requests from other websites (CSRF and DNS-rebinding protection).

## TubeDesk inside Claude (plugin)

Like vidIQ's Claude connector, but on your own data and free. The plugin adds TubeDesk's tools plus five workflows — video ideas, packaging (titles/thumbnails/hook scored on the radar), channel checkup, publishing, and Shorts — so you can just ask Claude "what should my next video be?" or "post this at the best time".

- **Claude desktop app:** Settings → *TubeDesk inside Claude* → **Download the plugin**, drag `tubedesk.plugin` into a chat, press Install.
- **Claude Code:** `/plugin marketplace add WealthRxAi/tubedesk` then `/plugin install tubedesk@tubedesk`.

TubeDesk must be running on the same Mac. Details: [plugin/README.md](plugin/README.md).

## Publishing (YouTube + Instagram) — built for AI agents

TubeDesk can post for you, so any model that can call HTTP or run a command on your machine (Claude Code, Cursor, Codex, ChatGPT, Gemini, Grok, a cron script) can publish without browser automation:

- **YouTube** uses the channel's existing Google authorization (no extra setup): resumable upload, scheduling (`publishAt`), custom thumbnail, playlist, AI-content disclosure. Google allows 100 uploads a day per project, apart from the 10,000 daily units.
- **Instagram** Reels and images through the Instagram API: Settings → Instagram (professional account + a free Meta app token, ~5 minutes). Instagram downloads the file from a public URL, so TubeDesk serves it through your `public_base_url` or opens a free `cloudflared` quick tunnel only while the job runs (`brew install cloudflared`). Only that one unguessable media URL is reachable from outside; every other route refuses proxied requests.

```bash
curl -X POST 'http://localhost:4949/api/publish/youtube?wait=1' -H 'content-type: application/json' \
  -d '{"file":"/abs/path/short.mp4","title":"My video","privacy":"public","thumbnail":"/abs/cover.jpg","containsSyntheticMedia":true}'
curl -X POST 'http://localhost:4949/api/publish/instagram?wait=1' -H 'content-type: application/json' \
  -d '{"file":"/abs/path/short.mp4","caption":"… #tag"}'
```

Jobs: `GET /api/publish/jobs`, `GET /api/publish/jobs/:id?wait=1`, readiness: `GET /api/publish/status`. Machine-readable contract: `GET /api/publish/schema`; plain-text guide for models: `GET /api/agent`.

### MCP server (Claude Code, Claude Desktop, Cursor, any MCP client)

```bash
claude mcp add tubedesk -- node /path/to/tubedesk/mcp/server.js
```

No dependencies; it proxies the local TubeDesk server. Tools: `render_video`, `media_transcode`, `media_probe`, `speech_segments`, `caption_timing`, `extract_frame`, `render_job`, `publish_youtube`, `publish_instagram`, `publish_job`, `publish_status`, `list_channels`, `channel_videos`, `keyword_research`, `outliers`, `radar_score`, `radar_watch`, `radar_calibrate`, `daily_ideas`, `autopilot`, `ctr_report`, `tubedesk_api`.

## Instagram agent: a daily reel per account, from research to replies

Every connected Instagram account runs its own loop, with no step waiting for you:

1. **Research** — the account's own reels that beat its usual views, tracked creators' breakout posts (Business Discovery; needs a token from *Instagram API with Facebook Login*), and YouTube Shorts outliers in the niche (your local outlier index first, one search when it is thin).
2. **Strategy** — picks today's topic and hook from that research, the hook bank and the lessons, never repeating a topic.
3. **Script** — 30–45 seconds, 5–8 scenes, the hook first and a comment question last.
4. **Fact check** — every claim marked true / false / unsure; one rewrite, then checked again. Still unsure → the reel is held, not posted.
5. **Voiceover + scenes** — your HeyGen/ElevenLabs voice, word-timed captions, a typographic scene per beat in the brand palette (illustrated scenes when a Higgsfield API key is set).
6. **Frame check** — the AI looks at one frame per scene (cut-off or overlapping text, misspellings, broken frames), fixes and re-renders once; still broken → held.
7. **Cover + caption** — the best frame as cover, a caption with a hook line, a question and a few hashtags.
8. **Post** — queued for the account's post time (19:00 by default) through the publishing queue.
9. **Reply agent** — every 30 minutes, answers new comments in the account's voice (skips spam; needs `instagram_business_manage_comments`).
10. **Analytics → hooks / lessons** — after 3 days each reel is compared with the account's usual views: a hit (≥2×) adds 3 new hooks to the hook bank, a flop (≤0.5×) adds one lesson; both go into the next strategy.

The brand profile (niche, audience, voice, look, keywords, creators to watch, palette) is written once from each account's own posts and linked YouTube channel; change any of it in **Instagram & TikTok → Content agent**, with `instagram_agent {action:"configure"}`, or `PUT /api/igagent/accounts/@user`. Settings: `igagent_*` (on/off, post time, review window, hit/flop thresholds, replies).

## Agent desks: 46 agents, a sponsor desk, and nothing goes live without your yes

**Agent desks** (sidebar) shows every agent TubeDesk runs, grouped into nine desks: Ideas, Scripts, Thumbnails,
Editing, Shorts, Publishing, Radar, Sponsors and Knowledge. Each agent shows what it needs and whether it is ready.
Each agent has a workflow file in [`agents/`](agents/README.md), generated from `src/services/agents.js` by `npm run agents`.

- **Knowledge base.** Each channel has a voice, audience, brand look, sponsor rules and notes. TubeDesk adds them to
  every prompt it writes for that channel: ideas, coach, scripts and pitches. "Best titles so far" is computed live from the
  channel's own breakouts. A weekly voice learner drafts a voice for channels you haven't written one for. It never overwrites yours.
- **Sponsor desk.** Every morning the brand finder reads your competitors' descriptions for paid mentions ("code X for
  10% off", "sponsored by", "first month free"). It skips their own courses, communities and news links, then ranks
  brands by how many channels ran them and how recently. The contact finder looks for a partnerships address on each
  brand's own site. The pitch writer drafts a short pitch from your channel's real numbers and your sponsor rules. The
  deal tracker and invoice chaser handle the money once a brand says yes.
- **Waits for you.** Pitches, invoice reminders and final cuts go to an approval queue. You get a phone alert with a
  one-time link, served through your Tailscale address so it works away from the Mac. From that link you can watch
  the cut, then tap Approve or Deny. Approved emails go out from Mail on the Mac; approved cuts publish. Remote AI
  apps can file requests but can never approve them. Set `sponsor_autosend` to `1` only if you want pitches to send without asking.
- Settings: `sponsor_pitches_per_day` (2), `sponsor_min_fit` (45), `sponsor_channels` (which channels pitch),
  `sponsor_sender_name`, `sponsor_from_address`, `sponsor_footer` (your postal address for cold email),
  `sponsor_invoice_terms_days` (30), `sponsors_cron` (`5 10 * * *`).
- Tools: `agent_map`, `knowledge_base`, `sponsor_desk`, `approval_queue` (its `final_cut` action files a finished video).

## Instagram & TikTok research and publishing

Everything here uses official APIs — nothing is scraped.

- **Instagram research** (Business Discovery, same token as publishing): track any professional (Creator/Business) account by username — public profile, followers (with daily history), last 50 posts with likes/comments. The **Outliers** tab ranks tracked accounts' posts against their own median engagement (Instagram does not expose other accounts' view counts). **Hashtags**: top/recent media for a tag with engagement and reel share (Instagram allows 30 unique tags per 7 days; cached a day). One-off lookups don't need tracking.
- **TikTok** (Login Kit + Display + Content Posting APIs): connect your account once through a free TikTok developer app — TubeDesk uses a paste-the-code flow because TikTok refuses localhost redirects; host `docs/tiktok-callback.html` on any domain you own. Then: your videos with views/likes/comments/shares and × vs your median, and `POST /api/publish/tiktok`. Until TikTok audits your app, new posts are forced to "Only me" — flip them public in the TikTok app, and tick "audited" in Settings once approved. Other creators' TikTok data has no official API (the Research API is academics-only), so TubeDesk doesn't offer it.

```bash
curl -X POST localhost:4949/api/social/ig/accounts -H 'content-type: application/json' -d '{"username":"creator"}'
curl 'localhost:4949/api/social/ig/outliers?days=90&minX=2&reels=1'
curl 'localhost:4949/api/social/ig/hashtag?q=claudecode'
curl -X POST 'localhost:4949/api/publish/tiktok?wait=1' -H 'content-type: application/json' -d '{"file":"/abs/short.mp4","title":"caption #tag","disclose":true}'
```

MCP tools: `ig_track_account`, `ig_lookup`, `ig_outliers`, `ig_hashtag`, `tiktok_videos`, `publish_tiktok`.

## Media pipeline (ffmpeg): render from a JSON timeline

Describe the video as data and get an MP4 back — the timeline is the project file. Tracks: `video` (with `in`, `crop`, `focus`, `zoom`, `freeze`), `image` (Ken Burns via `zoom`/`focus`), `box`, `text`, `captions` (from `groups`, an `.srt`, or a `script` auto-timed against the voice by pause detection), `audio` (`duck: true` compresses it under the voice), `tone` (thump/click/riser). Output is H.264/AAC with loudness normalized to `loudness` LUFS. Requires `ffmpeg` (`brew install ffmpeg`).

```bash
curl -X POST 'http://localhost:4949/api/render?wait=1' -H 'content-type: application/json' -d '{
  "width":1080,"height":1920,"fps":30,"output":"/abs/out.mp4","tracks":[
    {"type":"video","src":"/abs/talking-head.mp4","start":0,"focus":[0.5,0.35]},
    {"type":"image","src":"/abs/dashboard.png","start":3,"end":7,"h":960,"zoom":{"from":1,"to":1.3}},
    {"type":"text","text":"COMMENT DESK","start":19,"end":22,"y":520,"size":120,"color":"#FFD60A"},
    {"type":"captions","script":["Sentence one.","Sentence two."],"audioFrom":0,"y":1180},
    {"type":"audio","src":"/abs/bed.mp3","volume":0.35,"duck":true,"loop":true}
  ]}'
```

Helpers: `POST /api/media/transcode {file, preset: short|youtube|square|contain}`, `/api/media/probe`, `/api/media/segments` (speech start/end), `/api/media/captions` (word timings + caption groups for a script), `/api/media/frame`. Track reference: `GET /api/render/schema`. Renders land in `data/renders/` unless `output` is set.

## Studio: voiceover, thumbnail maker, similar channels

The last pieces vidIQ sells as "AI tools", on your own keys:

- **Voiceover (your HeyGen cloned voice, or ElevenLabs).** Settings → Voiceover → paste the HeyGen API key and pick your clone (ElevenLabs works the same way; `voice_provider` picks the default). `POST /api/media/voiceover {text, provider?}` returns an MP3 plus every word's start/end from the provider's timestamps and ready caption `groups` — drop them into a `captions` track and the words line up with the voice, no pause detection. `POST /api/media/voiceover/short {text, background, headline, render: true}` goes script → voice → 9:16 timeline → MP4 in one call. Voices and remaining characters: `/api/media/voiceover/voices`, `/quota`.
- **Thumbnail maker.** `POST /api/media/thumbnails {file, title, headlines: ["FREE VIDIQ|AT HOME"], styles: ["bold","contrast"], frames: 3}` extracts frames from your own video, composes 1280×720 candidates in four styles, and ranks them with the thumbnail critic (heuristic when no AI provider is set). Optional `ai: {prompt}` adds a Higgsfield text→image background when a Higgsfield API key + secret are in Settings (uses your existing plan's credits). Files land in `data/thumbs/maker/` and can be used straight as `thumbnail` in `/api/publish/youtube`.
- **Similar channels.** `GET /api/channels/:id/similar-channels` searches your best-performing title terms and ranks the channels that keep showing up, weighted by size fit, with one-click "+ competitor".
- **YouTube Studio overlay.** The extension (v1.3) also runs on `studio.youtube.com`: on a video's Details page it scores the title, description and tags as you type (SEO checklist, radar score vs your history, keyword demand, tag suggestions). Nothing is saved until you press Save in Studio.

MCP tools: `voiceover`, `voiceover_short`, `voiceover_voices`, `make_thumbnails`, `similar_channels`.

## Quota

| Call | Units | Used by |
|---|---|---|
| channels / videos / playlistItems / commentThreads list | 1 | sync, library, comments |
| search.list | 100 | keyword competition, search outliers, niche explorer, similar videos |
| videos.update, comments.insert, playlists.insert, thumbnails.set | 50 | applying staged edits, replies, playlists |
| captions.list + download | 50 + 200 | transcripts of your own videos |
| playlistItems + videos list (radar watch) | ~2 per channel per hour | live breakout watch (~50/day per channel) |
| videos.update + thumbnails.set (autopilot) | 50 + 50 | one swap per lagging video (and its revert, if any) |
| Reporting API (reach reports) | 0 | daily impressions + CTR |

A full sync of a 500-video channel costs ~20 units. search.list results are cached for 24 hours. The quota guard refuses calls that would cross the daily limit (minus a reserve) instead of failing mid-way.

## Data & privacy

All data lives in `data/tubedesk.sqlite` (override with `TUBEDESK_DATA_DIR`). OAuth tokens are stored there and never leave the machine except to Google. The server only accepts connections from localhost unless `allow_lan` is set to 1 in Settings. Competitor data is public API data only; packaging history is kept locally.

## Architecture

```
src/server.js            Express, static UI, local-only guard
src/db.js                SQLite schema (channels, videos, snapshots, metadata_history, cache, api_log, boards, blueprints, …)
src/youtube/client.js    Data API wrapper: caching, quota ledger, suggest endpoint
src/youtube/oauth.js     Google OAuth, per-channel token storage and refresh
src/youtube/analytics.js Analytics API v2 queries
src/services/*.js        channels, analytics, discovery, competitors, packaging, comments, coach, misc, ai, radar (virality radar),
                         autopilot, ideas, reach (impressions/CTR), notify (iMessage/ntfy/webhook)
src/routes/api.js        REST API (/api/…) + /oauth/callback
src/jobs/scheduler.js    daily snapshot + competitor refresh, daily ideas + reach sync, hourly radar watch (+ autopilot,
                         quiet-hours flush), weekly radar calibration (node-cron)
public/                  single-page UI, no build step, no framework
extension/               Chrome/Brave/Edge extension (Manifest V3) that overlays TubeDesk data on youtube.com
test/                    unit + integration tests, mock YouTube API, headless UI smoke test
```

## AI provider

Default is the Claude Code CLI (`claude -p`), which bills to your Claude subscription. Thumbnail critique passes the image path so the CLI reads it. Switch to an Anthropic API key in Settings if you prefer. Every AI call is logged (feature, duration, success) under Settings → Quota & AI usage.

## Contributing

Issues and PRs welcome. `npm test` must stay green; new UI routes go into `test/ui-smoke.py`, extension changes into `test/ext-smoke.py`. Keep the no-paid-dependencies rule: everything must run on the free Google API quota and a local or BYO AI provider.

## License

MIT © LLCreativity LLC. TubeDesk is an independent project and is not affiliated with YouTube, Google, or vidIQ.
