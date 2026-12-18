# Putting TubeDesk on the App Store

This is what to do on the Mac Mini. It takes about 45 minutes, most of it waiting for uploads.

**Before you start:** the server part of the app (pull request "TubeDesk for iPhone") must be merged and deployed. Without it, sign-in in the app cannot finish.

## About the seller name: please decide

Your Apple Developer membership is under **WealthRx**. If you publish with it, the App Store shows WealthRx as the seller of TubeDesk, even though TubeDesk belongs to LLCreativity LLC. You have two options:

- **Publish now with the WealthRx account.** It works today. Later you can move the app to an LLCreativity account with Apple's "App Transfer". It keeps its reviews, its users and the bundle id `com.llcreativity.tubedesk`.
- **First enroll LLCreativity LLC as its own Apple Developer organization.** This costs $99 a year and needs a D-U-N-S number, which can take several days. The seller then shows LLCreativity from day one.

Both options use the same project. Nothing in it changes.

## 1. Get the latest code

In Terminal:

```
cd ~/Documents/GitHub/tubedesk
git pull
open mobile/ios/TubeDesk.xcodeproj
```

Xcode opens the project.

## 2. Pick your team

1. In the left column, click **TubeDesk** (the blue icon at the top).
2. Under TARGETS, click **TubeDesk**, then the **Signing & Capabilities** tab.
3. Leave **Automatically manage signing** ticked. For **Team**, pick your team.
4. Wait a few seconds. Xcode registers `com.llcreativity.tubedesk` with Push Notifications on its own. A red error here usually means you are not signed in to Xcode: go to **Xcode › Settings › Accounts**, add your Apple ID, then try again.

## 3. Try it on your iPhone (5 minutes)

1. Connect the iPhone with a cable. If asked, tap **Trust** on the phone. If the phone asks for **Developer Mode**, turn it on under Settings › Privacy & Security, then restart the phone.
2. At the top of Xcode, pick your iPhone, then press **⌘R**.
3. On the phone: tap **Continue with Google**, sign in, and allow notifications when asked. Then check:
   - your channel appears;
   - More › **App settings** opens;
   - **Media kit › Print or save as PDF** opens the share sheet.

## 4. Create the app in App Store Connect

1. Go to [appstoreconnect.apple.com](https://appstoreconnect.apple.com), then **Apps › + › New App**.
2. Fill it in:
   - Platform: **iOS**
   - Name: **TubeDesk** (if that name is taken, use **TubeDesk: Channel Coach**)
   - Primary language: **English (U.S.)**
   - Bundle ID: **com.llcreativity.tubedesk**
   - SKU: **tubedesk-ios**
   - User access: **Full Access**

## 5. Upload the build

1. In Xcode, at the top, pick **Any iOS Device (arm64)** instead of your phone.
2. Choose **Product › Archive**. This takes a few minutes, then the Organizer window opens.
3. Click **Distribute App**, then **App Store Connect**, then **Distribute**, and keep the defaults.
4. Wait until it says it was uploaded. Apple then processes the build for 10 to 30 minutes and sends you an email.

For any later upload, first raise the build number: target **TubeDesk › General › Build**, from 1 to 2 and so on.

## 6. Fill in the listing

In App Store Connect, open the app, then version **1.0**. Everything to paste is in `mobile/store/`:

| App Store Connect | Take it from |
|---|---|
| Promotional text, description, keywords, support and marketing URLs | `mobile/store/LISTING.md` |
| Subtitle, privacy policy URL, category (App Information page) | `mobile/store/LISTING.md` |
| iPhone screenshots 6.9" | drag in every file from `mobile/store/screenshots/6.9-inch/` |
| iPhone screenshots 6.5" (if asked) | `mobile/store/screenshots/6.5-inch/` |
| App Privacy | `mobile/store/APP_PRIVACY.md` |
| Age rating | `mobile/store/AGE_RATING.md` |
| App Review information: sign-in details and notes | `mobile/store/REVIEW_NOTES.md` |
| Pricing and availability | Free, all countries |
| Build | the build from step 5 |

## 7. Submit

Click **Add for Review**, then **Submit to App Review**. Review usually takes 1 to 2 days. Apple emails you either way. If it is rejected, paste the message to Claude.

## 8. Turn on notifications on the server (can come later)

The app already asks for notification permission and sends its token to TubeDesk. Apple delivers notices only after the server has your push key. Until then nothing is sent, and nothing breaks.

1. Go to [developer.apple.com/account/resources/authkeys/list](https://developer.apple.com/account/resources/authkeys/list) and click **+**.
2. Name: **TubeDesk push**. Tick **Apple Push Notifications service (APNs)**. Click **Configure**, choose **Sandbox & Production** and **Team Scoped (All Topics)**, and save.
3. Click **Continue**, then **Register**, then **Download**. You get a file `AuthKey_XXXXXXXXXX.p8`. Apple lets you download it only once, so keep it safe.
4. Note the **Key ID** (10 characters) shown next to the key. Note your **Team ID** from [developer.apple.com/account](https://developer.apple.com/account), under Membership details.
5. In Railway, open the TubeDesk service, then **Variables**, and add three variables:
   - `TUBEDESK_APNS_KEY`: open the .p8 file in TextEdit and paste everything, including the BEGIN and END lines
   - `TUBEDESK_APNS_KEY_ID`: the Key ID
   - `TUBEDESK_APNS_TEAM_ID`: the Team ID
6. After Railway redeploys, test it. Sign in to app.gettubedesk.com in Safari on the Mac, open the browser console (**Develop › Show JavaScript Console**), and paste this:
   ```
   fetch('/api/admin/push-test', { method: 'POST', headers: { 'x-requested-with': 'tubedesk' } }).then(r => r.json()).then(console.log)
   ```
   Your iPhone should show "TubeDesk notifications work".

From then on, the daily job sends "Your week on TubeDesk is ready" every 7 days and "Your fix worked" when a fix brings more views.
