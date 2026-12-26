// Entry point of the hosted service:  TUBEDESK_CLOUD=1 node src/cloud/main.js
// Every setting it reads from the environment is described in .env.example; config.js checks the required ones.
if (process.env.TUBEDESK_CLOUD !== '1') { console.error('Set TUBEDESK_CLOUD=1 to run the hosted service (self-hosted TubeDesk starts with: npm start).'); process.exit(1); }

// Refuse to start with settings missing or malformed, naming all of them at once (never their values).
const { configMessage } = await import('./config.js');
const wrong = configMessage(process.env);
if (wrong) { console.error(wrong); process.exit(1); }

const { closeAll } = await import('../db.js');
const { createCloudApp } = await import('./app.js');
const { closeControl } = await import('./control.js');
const { startCloudScheduler, stopCloudScheduler } = await import('./scheduler.js');
const { applyServerTimeouts } = await import('./timeouts.js');

process.on('unhandledRejection', e => console.error('[unhandled]', e?.stack || e));
let app;
try { app = createCloudApp(); } catch (e) { console.error(e.message); process.exit(1); }
const PORT = Number(process.env.PORT || 8080);
const server = app.listen(PORT, process.env.TUBEDESK_BIND || '0.0.0.0', () => {
  console.log(`TubeDesk Cloud listening on port ${PORT}`);
  if (process.env.TUBEDESK_NO_SCHEDULER !== '1') startCloudScheduler();
});
applyServerTimeouts(server); // large video uploads outlast Node's 300 s request limit; see timeouts.js

// Shutdown (the host sends SIGTERM before every deploy and restart): stop taking new requests, let the ones in
// flight finish for up to 20 seconds, then fold the write-ahead logs in and close every database.
const DRAIN_MS = Number(process.env.TUBEDESK_SHUTDOWN_MS || 20_000);
let stopping = false;
function stop(signal) {
  if (stopping) return; stopping = true;
  console.log(`[shutdown] ${signal}: finishing requests in flight (up to ${Math.round(DRAIN_MS / 1000)} s)`);
  app.locals.shuttingDown = true; // /healthz answers 503 from here on, so the host stops routing to this instance
  stopCloudScheduler();
  const finish = code => { try { closeAll(); closeControl(); } catch (e) { console.error('[shutdown]', e.message); } console.log('[shutdown] databases closed'); process.exit(code); };
  server.close(() => finish(0));         // resolves once every open request has been answered
  server.closeIdleConnections();          // keep-alive sockets with nothing in flight would hold the server open
  const idle = setInterval(() => server.closeIdleConnections(), 250); idle.unref();
  setTimeout(() => { console.error('[shutdown] requests still open after the wait: closing anyway'); server.closeAllConnections(); finish(0); }, DRAIN_MS).unref();
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => stop(sig));
process.on('uncaughtException', e => { console.error('[crash]', e?.stack || e); closeAll(); closeControl(); process.exit(1); });
