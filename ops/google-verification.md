# Google verification and YouTube quota: what to submit

Status: drafted 12 December 2026. Nothing has been submitted. The privacy policy and terms need a lawyer's read first.

## 1. Branding page (Google Auth Platform → Branding)

| Field | Value |
|---|---|
| App name | TubeDesk |
| User support email | salman@wealthrx.ai (change to support@gettubedesk.com once that mailbox exists) |
| App logo | `docs/tubedesk-icon.png`, 120 × 120 px |
| Application home page | https://gettubedesk.com |
| Privacy policy | https://gettubedesk.com/privacy.html |
| Terms of service | https://gettubedesk.com/terms.html |
| Authorized domain | gettubedesk.com (prove ownership in Google Search Console with a TXT record at Squarespace) |
| Developer contact | salman@wealthrx.ai |

Before submitting: remove the Railway redirect address from the OAuth client so only
`https://app.gettubedesk.com/oauth/callback` remains.

## 2. Permissions and why each is needed

TubeDesk asks for two YouTube permissions, plus the basic sign-in ones (openid, email, profile).

### `https://www.googleapis.com/auth/youtube.force-ssl` (sensitive)

> TubeDesk is a channel-management tool for YouTube creators. With this permission it reads the signed-in creator's
> own channel, videos and comments to build a channel report, and, only when the creator presses a button, writes
> changes the creator has previewed: a video's title, description, tags, chapters and translated titles, its
> thumbnail, and replies to comments on the creator's own videos. Every edit shows a before and after first, is
> recorded in a list the creator can read, and edits to titles, descriptions and tags can be undone from that list.
> TubeDesk does not upload or delete videos and does not act on any channel other than the one the creator connected.
> A narrower permission cannot do this: `youtube.readonly` cannot write, and `youtube` alone cannot reply to comments.

### `https://www.googleapis.com/auth/yt-analytics.readonly` (sensitive)

> TubeDesk shows the creator their own analytics: daily views, watch time, subscribers gained and lost, average
> percentage watched, traffic sources, search terms and audience retention for their own videos. These appear on the
> dashboard and growth charts and feed the weekly summary email. The data is read-only, is shown only to the account
> that connected the channel, and is deleted when the channel is disconnected or the account is deleted.

### Limited Use statement

> TubeDesk's use of information received from Google APIs adheres to the Google API Services User Data Policy,
> including the Limited Use requirements. Google user data is used only to provide the features the user sees, is not
> sold, is not used for advertising, and is not used to train AI models. No human reads it except with the user's
> permission, for security, or to comply with law.

## 3. Demo video (unlisted on YouTube, about three minutes)

Record at 1280 × 720 on a real channel, with the address bar visible throughout.

1. Open https://gettubedesk.com and click **Start free with Google**. Show the address `app.gettubedesk.com`.
2. Click **Continue with Google**. On Google's screen, pause so the client ID in the address bar and the app name
   "TubeDesk" are readable. Show both permissions on the consent screen and grant them.
3. **Analytics permission:** on the dashboard, point at views, hours watched, subscribers and average watched, then
   the traffic-source chart. Say: "These come from the YouTube Analytics permission."
4. **YouTube permission, reading:** scroll the video table and open the channel report.
5. **YouTube permission, writing:** press Fix it on "fewer than five tags", edit one video, press Preview the change
   to show before and after, press Change it on YouTube, then open the video on youtube.com to show the tags.
6. Open Recent changes and press **Undo**. Show the video on youtube.com again without the tags.
7. Open Account and show **Disconnect** for the channel and **Delete account**.

## 4. YouTube API quota request (separate form)

- Form: YouTube API Services Audit and Quota Extension form, for project `tubedesk-516708`.
- Current allowance: 10,000 units a day. Reading one channel on sign-in costs a handful of units; a title or
  description edit costs 50; a running title test costs 51 a day for each video.
- Ask for 1,000,000 units a day, justified as: 5,000 active accounts × (about 60 units of daily reads + two edits a
  week) with headroom for title tests.
- The form asks for screenshots of every screen that shows YouTube data and for the places the YouTube Terms and
  Google Privacy Policy are linked. Those are the sign-in page footer, the app footer, and both legal pages.
- Policy points to confirm before sending: channel data is refreshed at least every 30 days or deleted
  (`ops/youtube-policy-notes.md`), TubeDesk's own scores are labelled as TubeDesk's, and the shared research index
  stays off until the audit passes.
