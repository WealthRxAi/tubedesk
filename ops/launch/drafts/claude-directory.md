> **WITHDRAWN 26 December 2026. Do not submit.** Google's OAuth policy forbids passing YouTube data to an AI connector or MCP server, so the hosted connector no longer reads or changes YouTube data. Kept only as a record.

# Claude Connectors Directory submission packet (draft for Salman's approval)

> **Final text is in [`../APPROVAL_PACK.md`](../APPROVAL_PACK.md).** This draft has been brought in line with it; if the two ever differ, the pack wins.

Submit at https://claude.ai/directory/manage → **Submit new** → **MCP connector**. A paid Claude plan is needed.
Nothing has been submitted. The field limits below come from Anthropic's submission docs
(claude.com/docs/connectors/building/submission), read on 18 December 2026.

**Ready already:** the server is remote over HTTPS (`https://app.gettubedesk.com/mcp`). It uses OAuth 2.1 with PKCE,
dynamic client registration and discovery under `/.well-known/` (src/cloud/connector.js). Every one of the 44 tools
has a `title` and a `readOnlyHint` or `destructiveHint` (src/cloud/tools.js).

**Salman must do first:**
1. Test every tool once as a custom connector in Claude. The portal asks you to confirm this.
2. Create a **reviewer test account**: a dedicated Google account you own that manages a small YouTube channel with a
   few public videos. It uses one of the 100 sign-in slots Google allows before verification. Don't share your own login.
3. During launch every account gets Creator, so reviewers can try the write tools.

## 1. Connection
- URL: `https://app.gettubedesk.com/mcp`
- Users connect to: one URL (the same for everyone)

## 3. Listing
- **Name:** TubeDesk
- **One-liner** (200 characters max): Read your YouTube channel's analytics in plain sentences, find the one thing to fix first, and apply title, description and tag fixes with preview and undo.
- **Description** (2,000 characters max):

  TubeDesk connects Claude to your own YouTube channel. Ask in your own words: "Why isn't my channel growing?", "Which videos beat my usual?", "What should I make next?". Claude answers from your real numbers.

  What Claude can read: views, watch time, subscribers and average viewing from YouTube Analytics; where views come from, impressions and click-through, and the searches that found you; every video compared with your own usual result; a channel report that ranks what is holding the channel back; keyword research, title formulas, similar channels and the best time to publish; tracked competitors and what they changed; a monetization forecast and media-kit numbers.

  What Claude can change, only when you approve: titles, descriptions and tags (previewed first, applied on YouTube, undone in one click); title A/B tests; replies to comments; tracked keywords and competitors. Reading and changing are separate tools, so you can let reads run and approve each change.

  You need a free TubeDesk account (sign in with Google at app.gettubedesk.com) and a YouTube channel. TubeDesk is free until January 12, 2027. After that, reading stays free, and making changes needs the Creator plan ($9 a month).

  TubeDesk uses YouTube API Services. It does not sell your data or use it to train AI models.
- **Categories:** Marketing · Analytics (pick the closest the portal offers)
- **Documentation URL:** https://gettubedesk.com/help.html#claude
- **Privacy policy URL:** https://gettubedesk.com/privacy.html
- **Support contact:** support@gettubedesk.com (make sure the mailbox exists first; otherwise use the address in ops/google-verification.md)
- **Icon:** docs/tubedesk-icon.png
- **Slug:** tubedesk (permanent once published)

## 4. Use cases
- Primary use cases: understand a YouTube channel's performance, plan the next video, and fix titles, descriptions and tags with undo.
- What users need first: a TubeDesk account (free, Google sign-in) and a YouTube channel they manage.
- Reads data, writes data, or both: **both**. Writes happen only through separate write tools, after preview.

## 5. Company
LLCreativity LLC · https://gettubedesk.com · primary contact: Salman Lakhani

## 6. Authentication
OAuth, required. TubeDesk registers clients dynamically, so there is no client secret to enter in the portal.

## 7. Data handling
The API is our own (TubeDesk), which calls YouTube's APIs for the user's own channel with their consent. No personal
health data. No sponsored content.

## 8. Test & launch (for reviewers)
1. Open https://app.gettubedesk.com and sign in with Google using the test account below.
2. In Claude, add the connector `https://app.gettubedesk.com/mcp` and approve it on the TubeDesk page that opens.
3. Try: "How is my channel doing?", "What should I fix first?", "Preview better descriptions for my last 3 videos", then approve applying one, then "Undo the last change".

Test account: [Salman: Google email and password for the reviewer-only account, entered in the portal only, never in this repo]

## 9. Compliance
Read the 7 acknowledgements in the portal and confirm each one.
