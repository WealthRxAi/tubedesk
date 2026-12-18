# TubeDesk launch: approval pack

One pass, top to bottom. Tick a box to approve that item exactly as written. Nothing here has been posted, sent or
submitted. Items are in order of expected impact. Where a line says **[Salman: ...]**, only you can fill it in or
confirm it; delete the bracket before posting.
Where this pack and `drafts/` differ, this pack wins: its texts are the checked, final versions.

**Facts every item below was checked against** (code and site on 18 December 2026): free for everyone until
**January 12, 2027**. Then Free stays free (channel read, report, research, free check). Creator **$9 a month or
$79 a year**, up to 5 channels. Founding members (accounts made before January 12) keep Creator at **$6 a month or
$52.66 a year** while they stay subscribed. Agency **$49 a month** (25 channels, 10 seats). Managed **$199 a month per
channel**. Changes to YouTube need Creator or higher after January 12; reading stays free. "Did it work?" needs a full
week of YouTube numbers after the change, and YouTube runs about three days behind, so the answer appears about
**10 days** after a fix. Until Google verifies the app, sign-in is capped at 100 users, so posts link to the free check
(`app.gettubedesk.com/check`, no sign-in).

**Media made for this pack** (real app, test harness, sample channel "Caring for Mum & Dad", every channel frame
labelled "Sample channel data"):
- Demo video, 1920x1080, 65 s, no sound: `docs/media/tubedesk-demo.mp4` (poster `docs/media/tubedesk-demo.jpg`)
- Vertical cut, 1080x1920, 67 s, no sound: `ops/launch/assets/tubedesk-demo-1080x1920.mp4`
- X images, 1200x675: `ops/launch/assets/x-1-free-check.jpg`, `x-2-before-after.jpg`, `x-3-chatgpt-claude.jpg`, `x-4-thread.jpg`
- LinkedIn images, 1200x627: `ops/launch/assets/linkedin-1-plain-words.jpg`, `linkedin-2-agencies.jpg`

---

## 1. Claude Connectors Directory listing

- [ ] Approve
- **Channel:** claude.ai/directory/manage → Submit new → MCP connector (needs a paid Claude plan)
- **Audience:** Claude users who run a YouTube channel
- **When:** 19 to 20 December, after you have tested every tool once as a custom connector and made the reviewer test account
- **Attach:** icon `docs/tubedesk-icon.png`
- **Text:** every field is in `drafts/claude-directory.md`, checked: the server URL, OAuth with dynamic registration,
  and all 44 tools having a title and a read-only or destructive hint are true in the code. One-liner:

> Read your YouTube channel's analytics in plain sentences, find the one thing to fix first, and apply title, description and tag fixes with preview and undo.

## 2. Demo video on the home page

- [ ] Approve (merging this PR publishes it)
- **Channel:** gettubedesk.com home page, new section "See it work in a minute." under the hero
- **Audience:** every site visitor
- **When:** when this PR merges
- **What it does:** muted, with controls, plays inline on phones; nothing downloads until it is played or scrolled
  into view; it starts by itself only when on screen, and never for visitors who ask their device for reduced motion.
- **Caption under it:**

> The real app, filmed with a sample channel: it reads the channel, picks the one thing to fix first, shows the before and after, and changes YouTube only when you press the button. No sound.

## 3. Founding-price email to existing users

- [ ] Approve
- **Channel:** the app's own email (with unsubscribe link and postal address)
- **Audience:** only account owners who **opted in to product email**, have not subscribed, and whose account was made before January 12
- **When:** **wait** until PR #38 (lock-in) is deployed and the lock-in card shows on Plan and billing; not in the same week as the app's automatic 30-day or 3-day notices
- **Attach:** nothing
- **Text:**

> **Subject:** Your TubeDesk founding price: $6 a month, no charge until January 12
>
> **Preview text:** Add a card now or later. Either way you keep $6 a month.
>
> Hi {first name},
>
> Thank you for trying TubeDesk while it's free.
>
> On January 12, paid plans open. Because you joined during the launch, you keep the Creator plan at $6 a month (or $52.66 a year) instead of $9, for as long as you stay subscribed.
>
> You can lock it in now from Plan and billing: add a card, and nothing is charged until January 12. Cancel any time before then and you pay nothing.
>
> You don't have to do it now. The founding price is yours either way, as long as your account was made before January 12. If you do nothing, your account moves to the Free plan on January 12, and your channel report and research stay free.
>
> [See my plan](https://app.gettubedesk.com/#/plan)
>
> Reply to this email if anything is unclear. I read every reply.
>
> Salman
> TubeDesk
>
> {postal address} · {unsubscribe link}

## 4. Vertical demo as a Short and a Reel

- [ ] Approve
- **Channel:** YouTube Shorts on SalStack Labs, Instagram Reels [Salman: which accounts]
- **Audience:** small creators
- **When:** 20 to 22 December, with or right after the first SalStack Labs Short
- **Attach:** `ops/launch/assets/tubedesk-demo-1080x1920.mp4` (add music in the app if you like; it has no sound)
- **Text (title / caption):**

> What if your YouTube channel told you the one thing to fix first? TubeDesk reads your channel in plain words, shows the before and after, and changes nothing until you press the button. Free until January 12. Free channel check, no sign-up: app.gettubedesk.com/check?ref=short (link in the pinned comment). Sample channel shown.

## 5. Reddit post 1, r/NewTubers

- [ ] Approve
- **Channel:** r/NewTubers, from your own account. Read the sidebar and rules on the day; if self-promotion is not allowed, leave out the disclosure line and never name TubeDesk.
- **Audience:** new creators
- **When:** 23 to 24 December; answer every comment for 48 hours
- **Attach:** nothing (no links in the body)
- **Text:**

> **Three things worth checking on your last 15 uploads**
>
> These are the three checks I'd run first on any small channel. They're quick, and you can do all of them in YouTube Studio.
>
> [Salman: if you have looked at real channels and seen these come up often, say so here in your own words with your real number. If not, leave this line out.]
>
> **1. Descriptions under 100 words.**
> YouTube reads the description to work out what the video is about. One line and a link gives it almost nothing. A plain paragraph on what the video covers, the words someone would search, and chapters if it's long is enough.
>
> **2. Fewer than five tags.**
> Tags matter less than titles, but zero tags is a missed chance. Use the exact phrase you'd search for, a couple of variations, and the topic.
>
> **3. Titles longer than about 70 characters.**
> Phones cut them off, and the end of the title is often where the hook is. Put the subject in the first three words.
>
> Something that helped me more than any score [Salman: confirm]: compare each video with **your own median**, not with big channels. A Short that did 5x your usual Short tells you what to make next, even if 5x is only 3,000 views.
>
> Happy to look at anyone's last few titles in the comments and say what I'd change.
>
> [Only if the sub allows it:] Disclosure: I'm building TubeDesk, a tool that checks these things. It has a free channel check with no sign-up if anyone wants it, but you can check all of this by hand in YouTube Studio.

## 6. One-to-one emails to agencies and creators

- [ ] Approve
- **Channel:** your email, by hand, at most 10 a day, only to business addresses the person published themselves (never from YouTube API data; see `OUTREACH.md`)
- **Audience:** YouTube agencies (Agency, Managed) and creators with a public business email
- **When:** 29 to 31 December, ten conversations
- **Attach:** nothing
- **Text, creators:**

> **Subject:** {channel name}'s descriptions
>
> Hi {first name}, I noticed most of your recent uploads have one-line descriptions, which gives YouTube little to go on [Salman: say what you actually saw on their channel, checked by hand].
> I built TubeDesk, which drafts the fixes, shows each one before it goes live, and undoes any change in one click. Free until Jan 12, then $6 a month for anyone who joins before then.
> Worth a 2-minute look? Free check, no sign-up: app.gettubedesk.com/check?ref=email
>
> Salman Lakhani · TubeDesk · {postal address} · Reply "no thanks" and I won't write again.

- **Text, agencies:**

> **Subject:** Proving title changes worked for clients
>
> Hi {first name}, I saw {agency} manages YouTube for {type of client} [Salman: from their website].
> TubeDesk logs every change made on a client's channel and, once YouTube has a full week of numbers, says in one sentence whether the changed videos beat the rest of the channel: 25 channels and 10 seats for $49 a month.
> Open to a 15-minute walkthrough this week?
>
> Salman Lakhani · TubeDesk · {postal address} · Reply "no thanks" and I won't write again.

## 7. X post 1: the free check

- [ ] Approve
- **Channel:** X, @salmanlakhani24
- **Audience:** small creators
- **When:** 22 December
- **Attach:** `ops/launch/assets/x-1-free-check.jpg`
- **Text:**

> Three things worth checking on any small YouTube channel:
>
> - descriptions under 100 words
> - fewer than 5 tags
> - titles phones cut off
>
> Paste any channel here and see which ones apply to yours. Free, no sign-up:
> app.gettubedesk.com/check?ref=x

## 8. LinkedIn post 1: from finance to a YouTube tool

- [ ] Approve
- **Channel:** LinkedIn, your profile; link in the first comment, not the post
- **Audience:** founders, marketers, agency owners, finance people
- **When:** 22 December
- **Attach:** `ops/launch/assets/linkedin-1-plain-words.jpg`
- **Text:**

> I spent about ten years in corporate finance [Salman: confirm]. The one habit I kept is this: a number means nothing until someone says what to do about it.
>
> YouTube analytics are the opposite. Creators get dozens of charts and no next step.
>
> So I built TubeDesk. It reads a channel in plain sentences, like:
> "71% of your views come from search."
> "Viewers watch 44% of a video."
> "This video did 5x your usual."
>
> Then it picks one thing to fix first, shows the change before it happens, applies it on YouTube when you say yes, and can undo it in one click. Once YouTube has a full week of numbers, it tells you whether the fix worked.
>
> It's free until January 12. Anyone who joins before then keeps the Creator plan at $6 a month for as long as they stay subscribed.
>
> If you run a channel, or a team that runs channels for clients, I'd value your honest read on it.
>
> **First comment:** Free channel check, no sign-up: https://app.gettubedesk.com/check?ref=li

## 9. X post 2: before and after, with undo

- [ ] Approve
- **Channel:** X
- **Audience:** creators who have been burned by bulk edits
- **When:** 27 December
- **Attach:** `ops/launch/assets/x-2-before-after.jpg`
- **Text:**

> The scariest button in YouTube tools is "apply to all videos".
>
> So in TubeDesk every fix shows the before and after first, goes to YouTube only when you say yes, and has a one-click undo.
>
> Once YouTube has a full week of numbers, it tells you whether it worked: the changed videos against the rest of your channel.
>
> gettubedesk.com/?ref=x

## 10. LinkedIn post 2: for agencies and teams

- [ ] Approve
- **Channel:** LinkedIn; link in the first comment
- **Audience:** agency owners, in-house video teams
- **When:** 29 December
- **Attach:** `ops/launch/assets/linkedin-2-agencies.jpg`
- **Text:**

> If your team manages YouTube channels for clients, here's a question:
>
> How do you show a client that last month's title and description changes actually worked?
>
> In TubeDesk, every change on YouTube is logged: who made it, what changed, and when. Once YouTube has a full week of numbers, the changed videos are compared with the rest of the channel, in one sentence you can paste into a client report.
>
> The Agency plan covers up to 25 channels and 10 team seats for $49 a month from January 12. It's free until then.
>
> If you'd rather we ran the routine for you, Managed is $199 a month per channel, and you approve everything before it goes out [Salman: confirm this is how you will run Managed].
>
> Happy to walk any agency owner through it for 15 minutes.
>
> **First comment:** https://gettubedesk.com/pricing.html?ref=li

## 11. X post 3: ChatGPT and Claude

- [ ] Approve
- **Channel:** X
- **Audience:** creators who already pay for ChatGPT or Claude
- **When:** 30 December
- **Attach:** `ops/launch/assets/x-3-chatgpt-claude.jpg`
- **Text:**

> You can now ask ChatGPT or Claude "why isn't my YouTube channel growing?" and get an answer from your real numbers.
>
> Add one connector: https://app.gettubedesk.com/mcp
>
> No API keys and no AI credits; it uses the ChatGPT or Claude plan you already have. Every change is previewed first, and you can undo it.
>
> [Salman: check the day you post whether adding a custom connector needs a paid ChatGPT or Claude plan; if so, say "your paid ChatGPT or Claude plan".]

## 12. X thread: building a vidIQ alternative in public

- [ ] Approve
- **Channel:** X
- **Audience:** indie founders and creators
- **When:** 26 to 28 December
- **Attach:** `ops/launch/assets/x-4-thread.jpg` on post 1; the demo video on post 4 if you like
- **Text:**

> 1/ I'm building TubeDesk, a YouTube tool that reads your channel in plain sentences and makes the fix when you say yes. Here's what I learned building it, and the pricing I chose.
>
> 2/ Creators don't want more charts. They want to know what's happening and what to do next. So the home screen is sentences first (like "71% of your views come from search") with the numbers underneath as proof.
>
> 3/ One fix, not a hundred scores. The report ranks what's holding the channel back, biggest first, such as "24 videos have fewer than five tags", with a Fix it button.
>
> 4/ Every change is previewed and undoable. Titles, descriptions and tags go back exactly as they were. That one rule made me more comfortable pressing "apply" than in any tool I'd used. [Salman: confirm]
>
> 5/ Once YouTube has a full week of numbers after a fix, TubeDesk compares the changed videos with the rest of your channel. Sometimes the answer is "too early" or "no difference yet", and it says that too.
>
> 6/ No AI credits. TubeDesk plugs into ChatGPT and Claude as a connector, so you ask in your own words using the plan you already pay for.
>
> 7/ Pricing: free until Jan 12. Then the Free plan keeps your channel report and research. Creator is $9 a month. Anyone who joins before Jan 12 keeps Creator at $6 a month for as long as they stay subscribed.
>
> 8/ What it doesn't do yet: no App Store app, no browser extension for the hosted app, and no search volumes (YouTube doesn't publish them). I'd rather say that up front.
>
> 9/ Try the free channel check, no sign-up: app.gettubedesk.com/check?ref=x
> Tell me what's confusing. I read every reply.

## 13. Reddit post 2, r/youtubers

- [ ] Approve
- **Channel:** r/youtubers, your account; check the rules on the day
- **Audience:** creators who edit old videos
- **When:** 29 to 31 December
- **Attach:** nothing
- **Text:**

> **How do you know whether changing old titles and descriptions actually worked?**
>
> Honest question, and what I've settled on so far.
>
> When I rewrite titles or descriptions on old videos, the views sometimes go up, but so does the rest of the channel that week. So was it the change, or just a good week?
>
> What I do now:
> 1. Write down the date of the change and which videos changed.
> 2. A week later, compare those videos' views with the **same number of days before** the change.
> 3. Then compare that with the rest of the channel over the same two periods.
>
> If the changed videos rose 40% and the rest of the channel rose 5%, the change probably helped. If everything rose by about the same amount, it was the week.
>
> I changed one thing at a time (titles one week, descriptions another), otherwise you can't tell what worked.
>
> How do you all check this? Is there a better way than a spreadsheet?
>
> [Only if asked, or if the rules allow tools:] I ended up building this check into TubeDesk. It does that comparison by itself once YouTube has a full week of numbers after a fix, and every change can be undone. There's a free channel check at app.gettubedesk.com/check?ref=reddit

## 14. Indie Hackers post

- [ ] Approve
- **Channel:** Indie Hackers main feed
- **Audience:** solo founders
- **When:** 26 to 28 December
- **Attach:** `ops/launch/assets/x-4-thread.jpg`
- **Text:**

> **Pricing a vidIQ alternative at $9 with no AI credits: my launch plan and the numbers I need**
>
> I'm a solo founder building TubeDesk (gettubedesk.com), a YouTube tool that reads your channel in plain sentences, picks the one thing to fix first, and applies the fix with undo. It also works as a connector inside ChatGPT and Claude.
>
> **Where it stands**
> - Live and free for everyone until January 12, 2027.
> - Google sign-in is capped at 100 users until Google verifies the app, so I'm launching quietly and pointing people to a free channel check that needs no sign-in.
> - Users so far: [Salman: real number, or "a handful"]. Paying: none yet. The first charges are on January 12.
>
> **Pricing, and why**
> - Free plan stays free after launch: channel report, research, the free check, and an open-source Mac version.
> - Creator: $9 a month or $79 a year. vidIQ Boost was $19 a month when I checked on 22 November.
> - Founding members (anyone who joins before January 12) keep Creator at $6 a month for as long as they stay subscribed. They can add a card now with no charge until January 12.
> - Agency: $49 a month for 25 channels and 10 seats. Managed: $199 a month per channel, where I run the routine and the client approves.
>
> No AI credits is deliberate. Every AI call I make costs money, so charging for credits would make me ration my users. Plugging into the ChatGPT or Claude plan they already pay for keeps my costs flat and the price low.
>
> **The math to $10k a month**
> About 700 Creator customers at a blended $7.50, 50 Agency and 12 Managed channels. At a 3% to 5% free-to-paid rate, that's roughly 14,000 to 23,000 signups over time. My biggest constraint isn't marketing. It's YouTube's API quota, which is shared across all users, so I've applied for an extension. [Salman: only say "applied" once it's true]
>
> **What I'm unsure about**
> 1. Is $9 too cheap to be taken seriously next to $19?
> 2. Will creators trust a tool that writes to their channel, even with preview and undo?
> 3. Which matters more for the first 100 paying users: the YouTube video I'm recording, or the AI app directories?
>
> I'd love blunt feedback, especially from anyone who has sold to YouTube creators.

## 15. Product Hunt launch

- [ ] Approve
- **Channel:** Product Hunt, you as maker
- **Audience:** early adopters, other makers
- **When:** **wait for Google OAuth verification.** Then the first Tuesday to Thursday after, 12:01 AM Pacific. Don't ask for upvotes.
- **Attach:** gallery `ops/launch/assets/ph-1-home.jpg` to `ph-5-free-check.jpg`; Product Hunt takes a video only as a YouTube link, so upload the demo video there first if you want it in the gallery
- **Name:** TubeDesk
- **Tagline:** Your YouTube channel, read for you, and fixed with undo
- **Links:** https://gettubedesk.com/?ref=ph · https://app.gettubedesk.com/?ref=ph
- **Topics:** YouTube · Analytics · Artificial Intelligence · Marketing
- **Description:**

> Sign in with Google and TubeDesk tells you, in plain sentences, what is happening on your YouTube channel and the one thing to fix first. Preview the fix, apply it, undo it any time. Works inside ChatGPT and Claude. Free until Jan 12.

- **Maker's first comment:**

> Hi Product Hunt, I'm Salman.
>
> I run a few small YouTube channels, and every analytics tool I tried gave me a hundred scores and no next step. So I built TubeDesk. [Salman: confirm this is your story in your words]
>
> What it does:
> - Reads your channel in plain sentences: where viewers find you, whether they stay, and what worked.
> - Picks the one thing to fix first, such as "24 videos have fewer than five tags".
> - Shows each fix before and after, applies it on YouTube when you say yes, and undoes it in one click.
> - Once YouTube has a full week of numbers, compares the changed videos with the rest of your channel, so you can see whether it worked.
> - Works inside ChatGPT and Claude: add one connector and ask "why isn't my channel growing?" You use the AI plan you already have, so there are no credits to buy.
>
> What it doesn't do yet: no App Store app, no browser extension for the hosted app, and no monthly search volumes (YouTube doesn't publish them).
>
> Pricing: free for everyone until January 12. After that the Free plan keeps your channel report and research, and Creator is $9 a month. Anyone who signs up before January 12 keeps Creator at $6 a month for as long as they stay subscribed.
>
> There's also a free channel check that needs no sign-up: https://app.gettubedesk.com/check
>
> I'd love to hear what's confusing, what's missing, and what you'd pay for.

---

## What changed from the drafts, and why

- **"A week later" → "once YouTube has a full week of numbers"** (X 2, thread 5, LinkedIn 1 and 2, agency email,
  Reddit 2, Product Hunt): the app gives no verdict before 7 full days of numbers, and YouTube runs 3 days behind, so
  the first answer comes about 10 days after a fix (`src/services/results.js`).
- **"No mobile app" → "no App Store app"** (thread 8, Product Hunt): the web app now installs to a phone's Home Screen
  and the iPhone app is built but not in the App Store.
- **"Nothing changes on your channel until you approve it" (X 3) → "every change is previewed first, and you can undo
  it"**: inside ChatGPT or Claude, the AI is told to ask before applying, but TubeDesk can't force the AI to ask. In
  the TubeDesk app itself the button rule is enforced and stays in the copy.
- **"Nothing is deleted" removed** from the founding email: the Free plan has 1 channel, and what happens to a launch
  account's extra channels on January 12 isn't settled in the copy.
- **Signups needed: "15,000 to 20,000" → "14,000 to 23,000"** (Indie Hackers), to match 700 customers at 3% to 5%.
- **"vidIQ's cheapest paid plan was $19" → "vidIQ Boost was $19 a month when I checked on 22 November"**, the claim
  the site makes.
- **Reddit 1 title:** dropped "about ten minutes a video to fix", which nobody has measured.
- **X 3:** the connector address needs `https://`. **LinkedIn 1:** "keeps the paid plan at $6" → "keeps the Creator
  plan at $6 for as long as they stay subscribed".
- **Thread 1:** the emoji is gone.
