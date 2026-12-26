# Putting TubeDesk on the App Store

This is what to do on the Mac Mini. It takes about 45 minutes, most of it waiting for uploads.

**Before you start:** the server part of the app (pull request "TubeDesk for iPhone") must be merged and deployed. Without it, sign-in in the app cannot finish. (Done: it shipped on 18 Dec 2026.)

## Seller: LLCreativity LLC

TubeDesk is sold by **LLCreativity LLC**. The Apple Developer membership (Team ID `95466H36L5`) was enrolled as an Individual. On 26 Dec 2026 Apple was asked to convert it to an Organization membership for LLCreativity LLC (D-U-N-S 118892279, Apple case 103054709372). The Team ID stays the same, so nothing below changes. **Do not submit for review until Apple confirms the conversion**, or the App Store shows a personal name as the seller.

## 1. How the app gets built: GitHub, no Mac needed

The Mac Mini does not have Xcode, and does not need it. `.github/workflows/ios.yml` builds the app on GitHub's Mac machines, free for this public repo:

- Every pull request that touches `mobile/ios` gets a **compile check**.
- Every push to `main` that touches `mobile/ios`, or **Actions › iOS app › Run workflow**, archives, signs and **uploads a build to TestFlight**. The build number is the run number, so it always goes up.

The upload needs one App Store Connect API key, made once:

1. Go to [appstoreconnect.apple.com/access/integrations/api](https://appstoreconnect.apple.com/access/integrations/api). If asked, click **Request Access**, then **Generate API Key**.
2. Name: **TubeDesk GitHub**. Access: **Admin** (needed so the build can register the app and its push setting by itself). Click **Generate**.
3. Note the **Issuer ID** (top of the page) and the key's **Key ID**. Click **Download API Key**. Apple lets you download it only once.
4. In GitHub, open [the repo's Actions secrets](https://github.com/WealthRxAi/tubedesk/settings/secrets/actions) and add three **repository secrets**:
   - `APP_STORE_CONNECT_KEY`: open the downloaded `.p8` file in TextEdit and paste everything, including the BEGIN and END lines
   - `APP_STORE_CONNECT_KEY_ID`: the Key ID
   - `APP_STORE_CONNECT_ISSUER_ID`: the Issuer ID
5. The Team ID (`95466H36L5`) is already in the workflow. If it ever changes, add an `APPLE_TEAM_ID` repository variable.

Then run **Actions › iOS app › Run workflow**. Until the secrets exist, the upload step is skipped with a notice, never failed.

## 2. Try it on your iPhone

Install **TestFlight** from the App Store on the iPhone. In App Store Connect, open TubeDesk › **TestFlight**, add yourself as an internal tester, and open the invite on the phone. Then check:

- **Continue with Google** signs in and your channel appears;
- More › **App settings** opens;
- **Media kit › Print or save as PDF** opens the share sheet.

## 3. (Only if building on a Mac) Xcode

Not needed with GitHub. If a Mac ever has Xcode: `open mobile/ios/TubeDesk.xcodeproj`, pick the team under **Signing & Capabilities**, choose **Any iOS Device (arm64)**, then **Product › Archive › Distribute App › App Store Connect**. Raise **General › Build** for each upload.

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

Run **Actions › iOS app › Run workflow** in GitHub (or push a change under `mobile/ios` to `main`). Apple processes the build for 10 to 30 minutes and emails you when it is ready.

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
