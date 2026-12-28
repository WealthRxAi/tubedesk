# TubeDesk for YouTube: Chrome Web Store listing

Status (2026-12-28, later): first submission **rejected** for Red Nickel (impersonation): the icon was a red
square with a white play triangle, which reads as YouTube's logo. Version 1.4.1 uses TubeDesk's own mark (three
rising yellow bars on deep navy) in the icon, the panel logo and the popup, and yellow instead of red buttons.
Never use a play triangle or YouTube red for the extension.

First submission (2026-12-28): submitted, pending review. Item "TubeDesk for YouTube", ID `ojfhckbieeblidohphhmfdpmjcldgfbe`,
publisher LLCreativity LLC (developer account registered by Salman; a second account on salman@wealthrx.ai is unused).
Store link once live: https://chromewebstore.google.com/detail/ojfhckbieeblidohphhmfdpmjcldgfbe
The Dockerfile already sets `TUBEDESK_EXTENSION_IDS` to this ID.

Earlier status (2026-12-26): the extension (`extension/`, version 1.4.0) works with TubeDesk Cloud. It uses the creator's
TubeDesk sign-in in the same browser, and the server accepts it only on the `/api/ext/` routes (src/cloud/app.js).
It is not on the Chrome Web Store yet. Publishing needs Salman's Chrome Web Store developer account (a one-time
$5 registration fee, not a subscription), on salman@llcreativityllc.com or salman@wealthrx.ai.

Until it is published, the site keeps "A browser extension for the hosted app" under "Not in TubeDesk yet".
After it is live: put the store link on features.html and the vidIQ/TubeBuddy pages, remove that line from
`notYet` in scripts/build-site.mjs, and set `TUBEDESK_EXTENSION_IDS=<store id>` on Railway so only the published
extension can use the door.

## Package

    cd extension && zip -r ../tubedesk-extension-1.4.0.zip . -x '.*'

## Listing

- **Name:** TubeDesk for YouTube
- **Summary (132 chars max):** Video and channel stats on YouTube, and a live title, description and tags score in YouTube Studio, from your TubeDesk account.
- **Category:** Productivity (Workflow & Planning)
- **Language:** English
- **Description:**

  TubeDesk reads your YouTube channel and tells you the one thing to fix first. This extension brings TubeDesk to the
  pages where you already work.

  On YouTube:
  - On any video: views per hour, how it compares with its channel's usual views, engagement, and its tags.
  - On any channel: its recent uploads and how often it posts. Track it as a competitor in one click.
  - On search results: open TubeDesk's research for that topic.

  In YouTube Studio, on a video's Details page:
  - A live score for your title, description and tags as you type, with tag ideas you can copy.
  - Nothing is saved or changed for you. You still press Save in Studio yourself.

  You need a TubeDesk account (free plan available): sign in at app.gettubedesk.com in the same browser. The extension
  also works with the free TubeDesk Mac app at localhost:4949 (choose it in Options).

  Figures such as "times its channel's usual views" are TubeDesk's own calculations from public YouTube data.
  TubeDesk uses YouTube API Services: https://www.youtube.com/t/terms. Privacy: https://gettubedesk.com/privacy.html

## Privacy practices tab

- **Single purpose:** Show TubeDesk's video, channel and title information on YouTube and YouTube Studio pages for the signed-in TubeDesk user.
- **Permissions:**
  - `storage`: remembers whether to use TubeDesk Cloud or TubeDesk on this computer.
  - Host `https://app.gettubedesk.com/*`: asks the user's TubeDesk account for the numbers it shows.
  - Hosts `localhost:4949` / `127.0.0.1:4949`: the same, for people who run the free TubeDesk Mac app.
  - Content scripts on `www.youtube.com` and `studio.youtube.com`: read the video, channel or search on screen, and in Studio the title, description and tags being typed, to score them.
- **Remote code:** No.
- **Data usage:** website content (the video or channel ID on screen, and in Studio the title, description and tags being typed) is sent only to the user's own TubeDesk account to compute the panel. Not sold, not used for ads or credit, not used for anything else. Certify the three disclosures.
- **Privacy policy URL:** https://gettubedesk.com/privacy.html

## Images to upload

- Icon 128×128: `extension/icons/icon128.png`
- At least one screenshot 1280×800: take one on a youtube.com watch page with the panel open.
- Small promo tile 440×280 (optional).
