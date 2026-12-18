# CURRENT_STATE — TubeDesk

## Recent changes

- 2026-12-18 · mobile-installable-web-app · TubeDesk installs from the browser: manifest and Home Screen icons, a service worker that keeps only the app's own files (never /api/, sign-in or account files) with an offline page and an "Update ready" prompt, a one-time iPhone "Add to Home Screen" hint, an Install button on Android/Chrome, and 44 pt tap targets and notch/home-indicator room on phones.
- 2026-12-18 · main session · Removed a node_modules symlink committed by accident in the #42 merge; .gitignore now also ignores a node_modules link.
- 2026-12-18 · mobile-iphone-app · TubeDesk for iPhone: Xcode project in mobile/ios (SwiftUI + web view, Google sign-in through Apple's sign-in sheet with a one-time PKCE code, push notifications, share-sheet PDFs, Face ID lock, offline screen) and its server side (`/auth/app/*`; "Add another channel" connects only after the app finishes it with its verifier and session, `/api/app/push/devices`, daily `pushes` job, sends once TUBEDESK_APNS_* is set); App Store listing, privacy and review answers and screenshots in mobile/store.
- 2026-12-18 · revenue/marketing-pages · Site: 5 search pages (vidIQ/TubeBuddy alternative, channel audit, title checker, analytics in ChatGPT/Claude), sitemap.xml, robots.txt, og:url/twitter tags; generator now owns the #google-data home section. ops/launch/: launch plan, drafts, directories, video scripts, outreach.
- 2026-12-18 · main session · Founding yearly price shown as $52.66 everywhere, matching what Stripe charges with the 33.34% coupon (was $52.67).
- 2026-12-18 · revenue/founding-lock-in · Founding members can lock in Creator ($6/mo or $52.66/yr) during launch: card now, Stripe trial to Jan 12, no charge before, cancel-before-start; plan screen + dismissible Home card; upgrade notices now say what the plan adds.
- 2026-12-16 · S1-eng-tubedesk-readme-hero · README opens with mkt's launch hero (pitch, quick start, feature map) above the screenshots.
- 2026-12-16 · S1-eng-tubedesk-alerts · Phone alerts set up in one click: private ntfy topic, test message and a QR code to scan (`POST /api/notify/setup`, `setup_phone_alerts` tool; Mac only).
- 2026-12-16 · S1-eng-tubedesk-upload · Hosted video uploads no longer cut off after 300 s (Node's default request limit); uploads get a 4 h cap and a 120 s stall timeout, everything else keeps 300 s.
