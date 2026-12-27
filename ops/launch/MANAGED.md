# TubeDesk Managed: how the service runs

$199 a month per channel, charged from the day it is bought. Sold on Plan and billing and in outreach.

## The promise (what the customer was told)

- We run the channel routine inside their TubeDesk account: titles, descriptions, tags, title tests, comment-reply drafts.
- **Nothing goes to YouTube until they approve it.** Every change can be undone.
- Once YouTube has a full week of numbers after a change, they get a one-sentence verdict on whether it worked.
- Channel plan within 2 business days of starting. Weekly batch of changes after that. Cancel any time.

We do not: make videos, edit footage, upload, post Shorts, buy views or promise subscriber numbers.

## Capacity

Cap at **20 Managed channels** until the weekly routine is automated end to end. Managed is for case studies and
cash flow, not volume: one Agency or Creator customer costs us nothing to serve; one Managed channel costs time.

## What happens when someone buys

1. **Automatic, at checkout** (live since 26 Dec 2026, `onNewPaidPlan` in `src/cloud/email.js`):
   - Salman and every `TUBEDESK_ADMIN_EMAILS` address get "New TubeDesk sale: Managed (customer)".
   - The customer gets "Welcome to TubeDesk Managed: one step to start", asking them to invite
     `salman@llcreativityllc.com` (override with `TUBEDESK_MANAGED_EMAIL`) under More → Team.
2. **Day 0–1:** when the invite arrives, sign in to TubeDesk with salman@llcreativityllc.com and switch to the
   customer's workspace (account switcher, top right).
3. **Day 1–2: the channel plan.** Open the channel report (Growth). Send the customer the plan email below with the
   top three problems, the fixes for each, and which videos they touch.
4. **Every week (Monday):**
   - Prepare the week's batch in Fix it: preview each change (title, description, tags). Do not press Apply.
   - Send the approval email listing every change, before → after.
   - When they reply "yes" (or approve in the app), apply exactly what they approved. Anything not approved stays off.
   - Start at most one title A/B test at a time, only with titles they approved.
   - Draft replies to the week's best comment questions; post only those they approve.
5. **Every week, verdicts:** for each batch with a full week of YouTube numbers, copy the verdict sentence from Recent
   changes into the weekly email. If a change made things worse, say so, undo it, and say it was undone.
6. **Monthly:** one-paragraph summary: what changed, what worked, what is next.

## Email templates

**Channel plan (day 1–2)**

> Subject: Your channel plan
>
> Hi {first name}, here is what is holding {channel} back, biggest first:
>
> 1. {problem 1}: {fix}, on {n} videos.
> 2. {problem 2}: {fix}.
> 3. {problem 3}: {fix}.
>
> This week I'll prepare the fixes for #1. Nothing changes on YouTube until you approve it, and anything can be undone.
>
> Salman, TubeDesk

**Weekly approval**

> Subject: This week's changes for {channel}: approve?
>
> Hi {first name}, here is this week's batch. Reply "yes" to apply all of it, or tell me which to skip.
>
> {video}: "{old title}" → "{new title}"
> …
>
> Last batch's verdict: {verdict sentence}.
>
> Salman, TubeDesk

## Refunds and cancellation

Cancel any time under Plan and billing; the plan runs to the end of the paid month. If we did not send the channel
plan within 2 business days, refund the first month on request.
