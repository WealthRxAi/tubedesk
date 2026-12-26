# App Review information

App Store Connect › version 1.0 › App Review Information.

## Sign-in required: Yes

Apple's reviewers need a Google account that owns a YouTube channel. Set one up once:

1. Create a new Google account just for review, for example `tubedesk.review@gmail.com`.
2. Sign in to youtube.com with it, then click **Create a channel**. Upload one or two short videos (any clips, set to Unlisted is fine). Then TubeDesk has something to show.
3. Sign in to app.gettubedesk.com with it once yourself, and allow both YouTube permissions. Check that the channel appears.
4. Leave 2-Step Verification **off** for this account. Before you submit, sign in with it once from another device, so Google does not ask the reviewer to "verify it's you".
5. If TubeDesk's Google sign-in is still in testing (not yet verified by Google), add this address as a **test user** in Google Cloud Console › OAuth consent screen. Otherwise the reviewer is blocked.

Enter in App Store Connect:

- **User name:** the review Google address
- **Password:** its password

**Contact:** Salman Lakhani, salman@llcreativityllc.com, plus your phone number.

## Notes (paste into the "Notes" box)

```
TubeDesk helps YouTube creators understand and grow their own channel. It needs a Google account that owns a YouTube channel; the demo account above has one.

HOW TO SIGN IN
Tap "Continue with Google". Sign-in opens in Apple's secure sign-in sheet (ASWebAuthenticationSession), because Google does not allow its sign-in inside web views. Sign in with the demo account and allow both YouTube permissions (manage videos and comments; read analytics). TubeDesk then shows the channel's report.

SIGN IN WITH APPLE (guideline 4.8)
TubeDesk is a client for the user's own YouTube channel: it works only with the YouTube account the person signs in with, and reads and edits that account's content through YouTube API Services. A different sign-in could not reach that channel, so Google sign-in is the only option.

WHAT IS NATIVE (guideline 4.2)
- Google sign-in in the system sign-in sheet, with a one-time code exchanged for a session (PKCE)
- Push notifications: "Your week on TubeDesk is ready" and "Your fix worked on <channel>". Tapping one opens that page. Notifications are offered once after sign-in, on a screen that explains them first.
- Share sheet: Media kit > "Print or save as PDF" makes a PDF and opens the share sheet. Downloads (Shorts, thumbnails, "Download my data") also open the share sheet.
- Optional Face ID lock (More > App settings), which also hides the numbers in the app switcher
- A native offline screen that reloads by itself when the connection returns
- App settings screen: notifications, lock, account, sign out

ACCOUNT DELETION (guideline 5.1.1(v))
More > Account > "Delete my account" deletes the account and all of its data, and revokes TubeDesk's Google access. App settings > "Manage account and data" also goes there.

PAYMENTS
The app sells nothing and has no links to buy anything. TubeDesk is free during launch.

NOTHING CHANGES ON THE CHANNEL WITHOUT APPROVAL
Suggested title, description and tag edits and comment replies are only sent to YouTube when the user presses the button to apply them. Each change can be undone under More > Recent changes.

TubeDesk uses YouTube API Services and is not affiliated with YouTube or Google.
```

## Attachment (optional)

If Apple asks how sign-in works, a 30-second screen recording from your iPhone helps: Continue with Google, choose the account, allow, then the report.
