> **26 December 2026:** the AI-app/MCP directory channel (item 1 below and the 19 to 20 Dec row) is dropped: Google's OAuth policy forbids passing YouTube data to AI connectors, so the hosted connector no longer offers it. New accounts are free until 2 January; Agency and Managed are on sale now. See `MANAGED.md` and `SALES.md`.

# TubeDesk launch plan: first paying creators, then $10k a month

Written 18 December 2026. Owner: Salman. Nothing in this folder has been posted, sent or submitted.
Every draft in `drafts/` needs Salman's approval of the exact text and the audience before it goes out under his name.

## Where we are

- Hosted app at app.gettubedesk.com, site at gettubedesk.com. Free for everyone until **12 January 2027**.
- From 12 January: Free stays free (channel report, research, free channel check, open-source Mac version).
  Creator is **$9 a month or $79 a year**. Founding members (accounts made before 12 January) keep Creator at
  **$6 a month or $52.66 a year** while they stay subscribed. Agency **$49 a month**. Managed **$199 a month per channel**.
- PR #38 lets founding members **lock in now**: they add a card, nothing is charged until 12 January, and cancelling
  before then costs nothing. The first real revenue lands on **12 January 2027**, not earlier.

## Two limits that shape the whole launch

1. **Google sign-in is capped at 100 users until Google verifies the app.** Until verification, every public post
   should point to the **free channel check** (`app.gettubedesk.com/check`, no sign-in) and the free title checker,
   not to "Start free with Google". Hold the Product Hunt launch and any big post until verification lands.
   Spend the 100 sign-ins on creators who are likely to pay: active uploaders with 1k to 100k subscribers.
2. **YouTube API quota is shared by every user.** The project has 10,000 units a day (`TUBEDESK_PLATFORM_QUOTA`), and
   the free channel check has its own 500 units a day (about 160 checks). One good Reddit thread can use that up by
   noon. Before any spike: (a) file the YouTube quota extension (`ops/google-verification.md`), and (b) decide
   whether to raise `TUBEDESK_PUBLIC_CHECK_QUOTA` on launch days. When it runs out, the check page says so plainly,
   so a spike costs signups but nothing breaks.

## The path to $10k a month

Monthly recurring revenue, with yearly plans counted at 1/12. Creator's average price falls between $6 (founding) and
$9 (list). $7.50 is a working blend.

| Plan | Price used | Customers | Monthly |
|---|---|---|---|
| Creator | $7.50 blended | 700 | $5,250 |
| Agency | $49 | 50 | $2,450 |
| Managed | $199 per channel | 12 channels (4 to 6 clients) | $2,388 |
| **Total** | | | **$10,088** |

Creator alone would take about 1,110 customers at $9, or 1,670 at $6. Agency and Managed make the target reachable
for one person: 50 agencies plus 12 managed channels bring in as much as about 640 more Creator customers.

Funnel assumptions to check against real numbers every week (none of these are measured yet):
- Free to paid: 3% to 5% of active free accounts. 700 Creator customers means about 14,000 to 23,000 signups over time.
- Free check to signup: 10% to 20%.
- Managed: sold one-to-one. About 1 in 10 serious conversations closes.

Milestones:

| By | Paying customers | MRR |
|---|---|---|
| 12 Jan 2027 (first charges) | 25 founding lock-ins | about $150 |
| 28 Feb 2027 | 150 Creator, 5 Agency, 2 Managed channels | about $1,800 |
| 30 Apr 2027 | 350 Creator, 20 Agency, 6 Managed channels | about $4,800 |
| 31 Aug 2027 | 700 Creator, 50 Agency, 12 Managed channels | about $10,000 |

## Channels, ranked by expected return for a solo founder with no ad budget

1. **AI app directories: Claude Connectors Directory, the ChatGPT app directory, and the MCP registries.** Almost no
   YouTube tool is listed there, and people searching there already use the AI app TubeDesk works inside. Submitting
   to the Claude directory goes through claude.ai/directory/manage. It needs a paid Claude plan, OAuth (which TubeDesk
   has), a title and read/write annotation on every tool (TubeDesk has these), a privacy policy URL and a reviewer test
   account. Details are in `DIRECTORIES.md`, and the filled-in submission is in `drafts/claude-directory.md`. **Effort:** one afternoon. **Return:** steady, compounding.
2. **SalStack Labs on YouTube** (Salman on camera): one honest 8 to 10 minute video plus three Shorts
   (`video/`). The audience is creators on the same platform. Every video links to the free check.
   **Effort:** one recording day. **Return:** high, and the video keeps working after launch week.
3. **Free tools and search pages** (shipped in this PR): the channel audit, the title checker, the vidIQ and
   TubeBuddy alternatives, and YouTube analytics in ChatGPT and Claude. These are slow to start and cost nothing to
   run. Submit `sitemap.xml` in Google Search Console the day this merges.
4. **Reddit, value first** (r/NewTubers, r/youtubers, r/SideProject). Posts that teach something earn trust; links
   go only where a sub's rules allow them. Drafts are in `drafts/reddit.md`. **Return:** medium, and it can spike
   quota (see above).
5. **Managed and Agency outreach**: one-to-one email to agencies and to creators whose own websites list a business
   email (`OUTREACH.md`). Few conversations, but each is worth $49 to $199 a month.
6. **Product Hunt**, once Google verification is done (`drafts/product-hunt.md`). One day of attention and a
   lasting backlink. Launch on a Tuesday to Thursday, 12:01 AM Pacific.
7. **X and LinkedIn, build in public** (`drafts/x.md`, `drafts/linkedin.md`). LinkedIn reaches Salman's founder and
   finance network, which suits Managed and Agency better than single creators.
8. **The 25 free directories** (`DIRECTORIES.md`): backlinks and a small trickle of signups. Do them in batches
   of five, after verification.

## The next 14 days (18 Dec to 31 Dec), then 12 January

| Day | Do | Who |
|---|---|---|
| 18 Dec | Review and merge PR #38 (lock-in) and the marketing PR. Check the Stripe coupon is **forever** and that 33.33% or 33.34% gives the $52.66 we print. Submit the sitemap in Search Console. | Salman |
| 18 to 19 Dec | Submit Google OAuth verification and the YouTube quota extension (`ops/google-verification.md`). | Salman |
| 19 Dec | Send the founding-price email to existing users who opted in to product email (`drafts/email-founding.md`). | Salman approves; app sends |
| 19 to 20 Dec | List on the Claude Connectors Directory, the official MCP Registry, Smithery, Glama, PulseMCP and mcp.so. | Salman (accounts) |
| 20 to 22 Dec | Record and publish the SalStack Labs video and the first Short. | Salman on camera |
| 22 Dec | X post 1 and LinkedIn post 1, both pointing to the free check. | Salman |
| 23 to 24 Dec | Reddit post 1 (r/NewTubers, value first, following its rules). Answer every comment for 48 hours. | Salman |
| 26 to 28 Dec | Shorts 2 and 3. X thread. Indie Hackers post. | Salman |
| 29 to 31 Dec | Ten Managed or Agency conversations from `OUTREACH.md`. Reddit post 2 (r/youtubers). | Salman |
| By 31 Dec | Product Hunt listing ready to schedule for the first Tuesday to Thursday after verification. | Salman |
| 9 Jan | Automatic 3-day reminder email goes out (already built). | App |
| 12 Jan | Paid plans open. Lock-ins convert. First revenue. Watch the webhooks and the billing screen. | Salman and Claude |

**What counts as done for the 14 days:** 100 sign-ins used on real active creators, 25 founding lock-ins,
5 Managed or Agency conversations booked, listed in at least 4 AI or MCP directories, and the SalStack video live.

## What to measure every Monday

- Free checks run, then signups, then lock-ins or paid (events in the admin screen)
- How many of the 100 sign-in slots are used (until verification)
- YouTube units used each day against 10,000, and whether the free check ran out
- MRR, churn and cancellations before the first charge
- Which source each signup came from: add `?ref=` to every link we post (`?ref=yt`, `?ref=reddit`, `?ref=ph`, `?ref=x`, `?ref=li`)

## Rules for everything we publish

- No fake reviews, testimonials, user counts or "trusted by" lines. No countdowns that are not real.
- Competitor prices only with the date we checked them (22 November 2026 on the current site).
- Say what TubeDesk does not do yet: an App Store app, a browser extension for the hosted app, outlier research across all
  of YouTube, and monthly search volumes, which YouTube does not publish.
- Screens show a sample channel and say so.
- Never build contact lists from YouTube API data. That breaks the YouTube API policies (see `OUTREACH.md`).
