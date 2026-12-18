# Email to existing TubeDesk users: the founding price (draft for Salman's approval)

> **Final text is in [`../APPROVAL_PACK.md`](../APPROVAL_PACK.md).** This draft has been brought in line with it; if the two ever differ, the pack wins.

**When to send:** only after PR #38 is deployed, the founding coupon is checked in Stripe (checked 18 Dec: duration "forever", 33.34% off, so the
yearly price is $52.66), and the lock-in card shows on Plan and billing.

**Who it goes to:** owners of accounts made before January 12 who have **not** opted out of product email and have
**not** subscribed. This is a marketing email, so it must carry the unsubscribe link and the postal address, the same
as the weekly summary.

**Overlap:** the app already sends a one-time service notice about 30 days before January 12 and a reminder 3 days
before (`paidNoticeFor` in src/cloud/email.js). This one-off email is optional. Don't send it in the same week as
either of those.

---

**Subject:** Your TubeDesk founding price: $6 a month, no charge until January 12

**Preview text:** Add a card now or later. Either way you keep $6 a month.

Hi {first name},

Thank you for trying TubeDesk while it's free.

On January 12, paid plans open. Because you joined during the launch, you keep the Creator plan at $6 a month (or $52.66 a year) instead of $9, for as long as you stay subscribed.

You can lock it in now from Plan and billing: add a card, and nothing is charged until January 12. Cancel any time before then and you pay nothing.

You don't have to do it now. The founding price is yours either way, as long as your account was made before January 12. If you do nothing, your account moves to the Free plan on January 12, and your channel report and research stay free.

[See my plan](https://app.gettubedesk.com/#/plan)

Reply to this email if anything is unclear. I read every reply.

Salman
TubeDesk

{postal address} · {unsubscribe link}
