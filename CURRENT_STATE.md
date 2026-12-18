# CURRENT_STATE — TubeDesk

## Recent changes

- 2026-12-18 · revenue/founding-lock-in · Founding members can lock in Creator ($6/mo or $52.67/yr) during launch: card now, Stripe trial to Jan 12, no charge before, cancel-before-start; plan screen + dismissible Home card; upgrade notices now say what the plan adds.
- 2026-12-16 · S1-eng-tubedesk-readme-hero · README opens with mkt's launch hero (pitch, quick start, feature map) above the screenshots.
- 2026-12-16 · S1-eng-tubedesk-alerts · Phone alerts set up in one click: private ntfy topic, test message and a QR code to scan (`POST /api/notify/setup`, `setup_phone_alerts` tool; Mac only).
- 2026-12-16 · S1-eng-tubedesk-upload · Hosted video uploads no longer cut off after 300 s (Node's default request limit); uploads get a 4 h cap and a 120 s stall timeout, everything else keeps 300 s.
