// Entry point of the hosted service:  TUBEDESK_CLOUD=1 node src/cloud/main.js
// Required environment: TUBEDESK_SECRET_KEY, TUBEDESK_PUBLIC_URL, TUBEDESK_GOOGLE_CLIENT_ID, TUBEDESK_GOOGLE_CLIENT_SECRET,
// TUBEDESK_YT_API_KEY. Optional: TUBEDESK_ANTHROPIC_API_KEY, TUBEDESK_ACCOUNT_QUOTA, PORT, TUBEDESK_DATA_DIR.
if (process.env.TUBEDESK_CLOUD !== '1') { console.error('Set TUBEDESK_CLOUD=1 to run the hosted service (self-hosted TubeDesk starts with: npm start).'); process.exit(1); }

const { closeAll } = await import('../db.js');
const { createCloudApp } = await import('./app.js');
const { closeControl } = await import('./control.js');
const { startCloudScheduler, stopCloudScheduler } = await import('./scheduler.js');

process.on('unhandledRejection', e => console.error('[unhandled]', e?.stack || e));
let app;
try { app = createCloudApp(); } catch (e) { console.error(e.message); process.exit(1); }
const PORT = Number(process.env.PORT || 8080);
const server = app.listen(PORT, process.env.TUBEDESK_BIND || '0.0.0.0', () => {
  console.log(`TubeDesk Cloud listening on port ${PORT}`);
  if (process.env.TUBEDESK_NO_SCHEDULER !== '1') startCloudScheduler();
});
const stop = () => { stopCloudScheduler(); server.close(() => { closeAll(); closeControl(); process.exit(0); }); setTimeout(() => process.exit(0), 8000).unref(); };
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, stop);
process.on('uncaughtException', e => { console.error('[crash]', e?.stack || e); closeAll(); closeControl(); process.exit(1); });
