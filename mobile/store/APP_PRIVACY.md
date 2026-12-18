# App Privacy answers

App Store Connect › App Privacy › Get Started. These answers match https://gettubedesk.com/privacy.html and the app's privacy manifest (`mobile/ios/TubeDesk/PrivacyInfo.xcprivacy`).

**Do you or your third-party partners collect data from this app?** Yes

**Is data used to track people (linked with other companies' data for ads, or shared with data brokers)?** No, for every type below.

| Data type (Apple's name) | Collected | Linked to the person | Used for tracking | Purposes |
|---|---|---|---|---|
| Contact Info › Name | Yes | Yes | No | App Functionality |
| Contact Info › Email Address | Yes | Yes | No | App Functionality |
| Identifiers › User ID | Yes | Yes | No | App Functionality |
| User Content › Photos or Videos | Yes | Yes | No | App Functionality |
| User Content › Other User Content | Yes | Yes | No | App Functionality |
| Usage Data › Product Interaction | Yes | Yes | No | Analytics |

What each one is:

- **Name, Email Address:** from Google sign-in. Used for the account, the weekly summary email and service messages.
- **User ID:** Google's account id for the person, used to recognize them at sign-in.
- **Photos or Videos:** a video file the creator uploads to be cut into Shorts or turned into thumbnails. Deleted after 14 days (Shorts after 30).
- **Other User Content:** the creator's YouTube channel data that they authorize (video titles, descriptions, tags, comments, analytics), and the changes and comment replies they approve.
- **Product Interaction:** a short list of product milestones (signed up, connected a channel, saw a first report, applied a fix), kept in TubeDesk's own database. No third-party analytics.

**Not collected:** location, contacts, health, financial info (no payments in the app), browsing history, search history, diagnostics, advertising data, device identifiers. The push notification token is used only to deliver notices. Apple does not count it as a data type.

Note for the privacy policy (gettubedesk.com is not part of this change): consider adding one sentence under "Information we collect": "If you turn on notifications in the iPhone app, we store your device's push token to send them, and delete it when you sign out."
