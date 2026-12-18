# TubeDesk for iPhone

The App Store version of TubeDesk. It is a SwiftUI app that shows the hosted TubeDesk (app.gettubedesk.com) in a web view and adds what a website cannot do on an iPhone: native Google sign-in, push notifications, the share sheet, a Face ID lock and an offline screen.

To build and submit it from the Mac, follow **[APP_STORE.md](APP_STORE.md)**.

| | |
|---|---|
| App name | TubeDesk |
| Bundle id | `com.llcreativity.tubedesk` |
| Version | 1.0 (build 1) |
| iOS | 16.0 or later, iPhone (portrait) |
| Swift | 5, SwiftUI, no third-party packages |
| Server | needs the endpoints in `src/cloud/native.js` and `src/cloud/push.js` deployed |

## What the app does beyond the website

1. **Google sign-in that Google allows.** Google blocks its sign-in page inside embedded web views. The app opens it in Apple's sign-in sheet (`ASWebAuthenticationSession`), which is a real Safari, so the existing Google OAuth client and redirect address work as they are.
2. **Push notifications.** These are "Your week on TubeDesk is ready" and "Your fix worked on <channel>". Tapping one opens that page (`/#/week`, `/#/changes`). Notifications are asked for once, after the first sign-in, on a screen that explains them first. They can be turned off in App settings.
3. **Share sheet.** "Print or save as PDF" on the media kit makes a PDF laid out with the page's print styles and opens the iPhone share sheet (Mail, Messages, AirDrop, Files). Downloads go to the share sheet too: Shorts, thumbnails and "Download my data".
4. **Face ID lock (optional).** In App settings. TubeDesk asks for Face ID (or the passcode) every time it comes back from the background, and hides channel numbers in the app switcher.
5. **Offline screen.** It says plainly that TubeDesk needs a connection, and it reloads by itself when the connection returns.
6. **App settings** sits in the web app's own "More" menu (added by the app): notifications, the lock, account and data, sign out, help and policies.

The app sells nothing. Plan and billing links and the founding-price card are hidden inside the app, and payment pages (stripe.com) are never opened from it.

## How sign-in works

```
App                              Sign-in sheet (Safari)                 TubeDesk server
 | PKCE verifier v, challenge c                                          |
 |--- open /auth/app/start?challenge=c ---------------------------------->| sets td_app cookie (signed: c)
 |                                 |<-- /auth/google?app=1 -> Google ---->|
 |                                 |--- /oauth/callback?code=… ---------->| account, channels
 |                                 |<-- 302 tubedesk://signin?code=K -----| K: 32 random bytes, stored as a hash,
 |<-- sheet closes with K ---------|                                      |    2 minutes, one use, bound to c
 |--- POST /auth/app/exchange {code: K, verifier: v} -------------------->| sha256(v) == c ? new session
 |<-- { session, maxAge } ------------------------------------------------|
 | sets td_session (HttpOnly, Secure) in the web view, loads /            |
```

- No session token ever appears in an address. Only the one-time code does, and it is useless without the verifier, which never leaves the app.
- A wrong verifier uses the code up. Codes are stored as SHA-256 hashes.
- The sign-in sheet is never left signed in: the server does not set a session cookie there.
- A changed `td_app` cookie, or one left from an abandoned app sign-in, turns the next sign-in back into an ordinary web sign-in.
- "Add another channel" (`/auth/google?add=1` in the web app) asks the signed-in page for a 10-minute signed ticket (`POST /auth/app/add-ticket`, same-origin only), then runs the same sheet with `add=<ticket>`. Nothing is connected in the sheet. The Google tokens wait, sealed, under a one-time code (`tubedesk://signin?code=…&mode=add`). The app finishes with `POST /auth/app/add-complete {code, verifier}` from its signed-in page, and the server checks that the session is the ticket's account and person. A ticket sent to someone else as a link therefore connects nothing: that person's device gets the code, but not the verifier, and has no session for the account. Unclaimed, refused or expired adds have their Google access revoked.

## How notifications work

- After each page load the app registers its Apple device token through the signed-in page: `POST /api/app/push/devices {token, environment}`. `environment` is `sandbox` for Xcode builds and `production` for TestFlight and App Store builds.
- Each token is tied to the session that registered it. Signing out, or the session expiring, stops notices to that phone at once.
- The daily `pushes` job (`src/cloud/scheduler.js`, 15:35 UTC) sends the weekly summary every 7 days, starting a week after sign-up. It also sends "your fix worked" once for each day of fixes that beat the rest of the channel within the last 30 days.
- Sending uses Apple's token-based APNs (HTTP/2 and an ES256 JWT, built with Node's own `crypto` and `http2`). **Nothing is sent until the APNs key is added to the server** (APP_STORE.md, step 8). Until then the job reports "not configured" and marks nothing as sent.
- Admins can send themselves a test notice: `POST /api/admin/push-test`.

## Files

| File | What it is |
|---|---|
| `TubeDeskApp.swift` | App entry, scene phase (the lock) |
| `AppDelegate.swift` | Device token, showing and opening notifications |
| `AppModel.swift` | State: sign-in, notifications, lock, offline, share sheet, external links |
| `WebController.swift` | The `WKWebView`: link rules, downloads, PDF, page calls, offline detection |
| `Router.swift` | Which links stay inside, go to sign-in, settings, Safari, or nowhere |
| `SignInController.swift` | `ASWebAuthenticationSession` and PKCE, plus the code exchange |
| `InAppScript.swift` | The script added to TubeDesk pages (print to share sheet, App settings link, no billing) |
| `Views.swift` | Splash, offline, lock, notification invitation, App settings |
| `Config.swift` | Server address (`TubeDeskBaseURL` in Info.plist), schemes, links |
| `Info.plist`, `TubeDesk.entitlements`, `PrivacyInfo.xcprivacy` | Usage strings, push entitlement, privacy manifest |
| `Assets.xcassets` | App icon (1024, from `src/cloud/pages/icon.png`), launch logo and colours |

## Testing a build against another server

Set `TubeDeskBaseURL` in `Info.plist` to that server's `https://` address. That server's `TUBEDESK_PUBLIC_URL` must be the same address.
