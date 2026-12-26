# Google OAuth verification: project tubedesk-516708

## Scopes requested by app.gettubedesk.com (src/youtube/oauth.js, CLOUD_SCOPES)

- openid, userinfo.email, userinfo.profile: non-sensitive. Used to create the TubeDesk account and show who is signed in.
- youtube.force-ssl (sensitive)
- yt-analytics.readonly (sensitive)

## Justification: youtube.force-ssl

TubeDesk is a web app that helps a creator improve their own YouTube channel. This scope is used by these production features, each started by the signed-in creator in the TubeDesk web app:

1. Channel report: reads the creator's own channel, uploads playlist and video metadata (title, description, tags, statistics) to list what to fix.
2. Fixes with undo: the creator selects videos, sees a before/after preview, and presses Apply. TubeDesk then calls videos.update to change that video's title, description or tags. The old values are stored so the creator can press Undo, which calls videos.update again with the old values.
3. Title A/B test: the creator starts a test and approves the titles. TubeDesk switches the title once a day with videos.update and keeps the winner; stopping the test restores the original.
4. Comment replies: TubeDesk lists comment threads (commentThreads.list) on the creator's videos. A reply is posted with comments.insert only after the creator approves the exact text and presses Reply.

Nothing is changed on YouTube without a click by the creator for that action. TubeDesk does not upload videos, delete videos or comments, or act on YouTube through any AI agent connector or MCP server: its ChatGPT/Claude connector receives no Google user data.

Why narrower scopes do not work: youtube.readonly cannot update video metadata or post comment replies. youtube.force-ssl is the narrowest scope that allows videos.update and comments.insert.

## Justification: yt-analytics.readonly

Used by the Analytics screen and the channel report to read the creator's own YouTube Analytics reports: views, watch time, average view percentage, subscribers gained, traffic sources and impressions/click-through rate by video. The "Did it work?" verdict compares the views per day of videos the creator changed against the rest of the channel, a week after the change. Read-only; there is no narrower scope for YouTube Analytics. Revenue data (yt-analytics-monetary.readonly) is not requested.

## Demo video plan (English, unlisted on YouTube)

1. gettubedesk.com home page: app name TubeDesk, what it does, Privacy Policy link.
2. app.gettubedesk.com: press "Start free with Google" in a fresh browser session.
3. Google consent screen in English, "TubeDesk", with every scope expanded; press Continue/Allow.
4. youtube.force-ssl (read): the channel report listing the channel's videos.
5. youtube.force-ssl (write): pick one video, preview a new title, press Apply. Open the video in YouTube Studio and show the new title. Back in TubeDesk, press Undo; show the old title in YouTube Studio.
6. youtube.force-ssl (comments): open Comments, write a reply, press Reply; show it under the video on YouTube.
7. yt-analytics.readonly: open Analytics and show views, watch time and traffic sources.
8. Show that the ChatGPT/Claude connector screen states it cannot read or change YouTube data.

## Reply to Google (send from salman@wealthrx.ai in the verification thread)

Hello,

Thank you for the updated checklist. We completed the self-audit for project tubedesk-516708 (TubeDesk) and made these changes:

1. Prohibited use case: TubeDesk's ChatGPT/Claude connector no longer has any access to YouTube API data or actions. It can only check titles and descriptions a user pastes into the chat. The change is live; the connector's screen, our homepage, Help page, Privacy Policy and Terms say so.
2. Per-action approval: every change TubeDesk makes on YouTube (title, description and tag edits, title tests, comment replies) happens only after the signed-in user presses a button for that action, and edits can be undone. The hosted service does not upload or post videos.
3. Privacy Policy (https://gettubedesk.com/privacy.html, updated 26 December 2026): it now states that no Google user data is passed to connected AI apps. It also lists our AI provider: Anthropic, Claude API under its commercial API terms, which do not allow training on customer data. Data accessed, use, sharing, security (TLS in transit, AES-256-GCM at rest), retention and deletion are disclosed, with the Limited Use statement.
4. Scopes: openid, userinfo.email, userinfo.profile, youtube.force-ssl and yt-analytics.readonly only. Each has its own justification and is shown in the demo video.

The app needs no test credentials: any Google account that manages a YouTube channel can sign in at https://app.gettubedesk.com with "Start free with Google". No payment or phone verification is needed.

Best regards,
Salman Lakhani
LLCreativity LLC
