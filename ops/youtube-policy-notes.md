# YouTube policy notes for the shared research index and the free public tools (TASK-109, TASK-608/610)

Written 2026-12-04, before the code.

## What could and could not be read

| Page | Result |
| --- | --- |
| Developer Policies, https://developers.google.com/youtube/terms/developer-policies | NOT READ. WebFetch needed a permission answer that did not arrive in time. |
| API Services Terms of Service, https://developers.google.com/youtube/terms/api-services-terms-of-service | NOT READ. Same reason. |
| Developer Policies guide ("Complying with YouTube's Developer Policies"), https://developers.google.com/youtube/terms/developer-policies-guide | Read (through WebFetch's summary, short quotes only). |
| Derived Metrics Policy, https://developers.google.com/youtube/terms/derived-metrics-policy (last updated 2026-09-14) | Read (through WebFetch's summary, short quotes only). |

Because the two main pages were not reachable, the design follows the conservative fallback: refresh or delete within
30 days, label every derived number as TubeDesk's own, show YouTube attribution, never present a derived number as
YouTube data. Where a rule below cites a section of the main Developer Policies or the Terms, the section name is from
memory and is marked UNVERIFIED. Someone should open the two pages and check these before the quota audit form is sent.

## Rules and how the build complies

### 1. Storing public (non-authorized) API data, and the 30-day rule
- Source read: Derived Metrics Policy, "Data Storage": statistics (views, likes, subscriber and comment counts) may be
  kept up to 36 months ONLY if the Analytics & Reporting use case is accepted; other data (titles, creator names,
  descriptions) "must follow the 30-day refresh and deletion policy".
- Source not read (UNVERIFIED): Developer Policies III.E.4 "Refreshing, Storing, and Displaying API Data": non-authorized
  data may be stored no more than 30 calendar days, then deleted or refreshed.
- Guide, storing: do not "store data beyond what is permitted in the developer policies".
- Build: TubeDesk has no accepted use case yet, so EVERYTHING in research.sqlite is held to 30 days, statistics
  included. `MAX_AGE_DAYS = 29` (one day of margin). Rows older than 20 days are fetched again when the budget allows;
  whatever is not refreshed is deleted by `prune()`, which runs at the start and end of every crawl and ALSO when the
  switch is off, so a stopped crawl empties the index. A video or channel YouTube stops returning is deleted on that
  pass, not 30 days later. Tested with a fake clock.
- The free channel check stores nothing: results live in memory for one hour.

### 2. Derived / calculated metrics
- Guide: "Only offer metrics that are available via YouTube's API services" and do not "create derived metrics"
  unless the use case is approved. Acceptable metrics "use only YouTube API data and combine them via simple
  mathematical calculations".
- Derived Metrics Policy: custom scores and ratios from "independently calculated averages, sums, or ratios" are
  allowed for analytics and creator tools that accept the amendment under the "Analytics & Reporting" use case. "You
  must distinguish these metrics from metrics sourced from API Data." Not allowed: giving API data a misleading name
  (for example calling subscriber count a "score").
- Build: the only derived number in the index is "N x this channel's usual views" = video views / (channel views /
  channel video count), a simple ratio of API numbers. It is calculated at read time (a SQL view), never stored, and
  every instance carries `by: "TubeDesk calculation"` in the API and the words "TubeDesk calculation" on screen. Raw
  YouTube numbers (views, subscribers) are shown under their own names.
- MUST HOLD: this needs the Analytics & Reporting use case to be accepted. That is why the index is behind
  `TUBEDESK_RESEARCH=1`, default OFF. Do not turn it on before the audit accepts that use case.

### 3. Earnings estimate on the free channel check
- Derived Metrics Policy, "Financial Performance Projections": allowed when "clearly presented as third-party
  estimates and not as YouTube approved or published data".
- Build: shown as a range, labelled "TubeDesk estimate ... It is not a YouTube figure and not this channel's real
  earnings."
- OPEN RISK, owner decision: the same policy ties derived metrics to the accepted Analytics & Reporting use case. The
  free check (uploads a week, typical views, earnings range) is ON by default as the ticket asked, in line with what
  the signed-in app already shows. The strictly safe setting until the audit passes is `TUBEDESK_PUBLIC_TOOLS=0`
  (this also turns off the title checker, which uses no YouTube data at all).

### 4. Aggregating across channels
- Guide: do not "Compile or aggregate authorized API data" unless it is viewable only by the owner. This is about
  AUTHORIZED data (what a creator's sign-in unlocks).
- Derived Metrics Policy, "Gamification and Leaderboards": ranking and comparing channels on public numbers is
  allowed; framing it as a "war" or "battle" is not.
- UNVERIFIED (main Developer Policies, III.E.2): no aggregating API data to gain insight into YouTube's own usage,
  revenue or business.
- Build: the shared index holds only public data fetched with the platform API key. No account's database, OAuth
  token or analytics ever goes into it (a test checks the crawl sends no Authorization header). Rankings are plain
  lists with neutral wording. No totals about YouTube as a whole are shown beyond "N videos from M channels in this
  index".

### 5. One API project, quota
- Guide: do not "create multiple Google Cloud projects for the same API service or use case" to get more quota.
- Build: one platform key. The crawl has its own daily budget (`TUBEDESK_RESEARCH_QUOTA`, default 1500) and the free
  check another (`TUBEDESK_PUBLIC_CHECK_QUOTA`, default 500); both are also counted in the platform ledger and never in
  a customer's. search.list is capped in code at 5 calls a day (default 2).

### 6. Thumbnails and metadata
- Guide: "The video thumbnail must not be altered"; title and thumbnail "must be visible to the viewer and unmodified".
- Build: only the thumbnail ADDRESS on i.ytimg.com is kept; the browser loads the image from YouTube. Shown whole
  (object-fit: contain), linked to the video on YouTube, with the title unmodified.
- BLOCKED: similar-thumbnail search over the shared index. It works by downloading every thumbnail to the server and
  storing a fingerprint of it. That is bulk fetching of YouTube content outside the API, and storing a product
  derived from the images; nothing read allows it and the main policy text could not be checked. Not built. (The
  self-hosted feature is untouched; POST /thumbnails/similar stays denied in hosted mode.)

### 7. Branding, attribution, required links
- Guide: when API data is shown with other data, "you must make the difference clear to the user". The guide points
  to the separate Branding Guidelines for logo rules (not read).
- UNVERIFIED (Developer Policies III.A, Terms of Service): link the YouTube Terms of Service and Google Privacy
  Policy where users can see them; state that the client uses YouTube API Services.
- Build: no YouTube logo or icon is used, only the word. Every research answer and the check page say "Source:
  YouTube public data, fetched <date>" and that calculations are TubeDesk's. /check links the YouTube Terms of
  Service and Google Privacy Policy and says "TubeDesk uses YouTube API Services"; the app footer already says so.

### 8. Privacy
- Guide: the app "must have a privacy policy"; do not "Store a user's information indefinitely"; delete on request
  within 30 days.
- Build: the public tools set no cookie, store nothing and need no account. The index holds no user data.
- TO DO outside this ticket: the privacy policy at gettubedesk.com should mention the shared index of public video
  data and the free check before `TUBEDESK_RESEARCH=1` is set.

## Summary
| Feature | Status |
| --- | --- |
| Shared index (store, refresh, prune) | Built, default OFF until the audit accepts the Analytics & Reporting use case |
| Outliers, niches, title formulas routes, tools and screen | Built on the index, same switch |
| Similar thumbnails on the shared index | BLOCKED (see 6) |
| Free title checker | Built, on, uses no YouTube data |
| Free channel check | Built, on; see the open risk in 3 |
