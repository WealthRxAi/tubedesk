// How long the hosted server waits for a request to arrive.
//
// Node closes any connection whose request body has not fully arrived within server.requestTimeout, 300 s by
// default, server-wide. A video file sent to PUT /api/uploads needs longer than that on an ordinary connection
// once it passes about 15 MB (15 MB in 300 s is 0.4 Mbit/s of upload, less than many home and phone connections
// give), so the socket was cut mid-file and the browser said "The upload was interrupted". Node cannot exempt one
// route, so its own timer is switched off and TubeDesk keeps the same protection per request instead:
// - every other request must arrive in full within TUBEDESK_REQUEST_TIMEOUT_MS (default 300 s, Node's old value);
// - an upload may take up to TUBEDESK_UPLOAD_TIMEOUT_MS (default 4 h), but is closed if no bytes arrive for
//   TUBEDESK_UPLOAD_STALL_MS (default 120 s), so a dead or deliberately slow client cannot hold the socket.
// Headers still have to arrive within Node's headersTimeout (60 s), which this leaves alone.
const num = (name, fallback) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : fallback; };
export const REQUEST_TIMEOUT_MS = () => num('TUBEDESK_REQUEST_TIMEOUT_MS', 300_000);
export const UPLOAD_TIMEOUT_MS = () => num('TUBEDESK_UPLOAD_TIMEOUT_MS', 4 * 3600_000);
export const UPLOAD_STALL_MS = () => num('TUBEDESK_UPLOAD_STALL_MS', 120_000);

const isUpload = req => req.method === 'PUT' && (req.path || req.url.split('?')[0]) === '/api/uploads';

/** Call once on the http.Server the app listens on. */
export function applyServerTimeouts(server) {
  server.requestTimeout = 0; // replaced by requestDeadlines() below, which can tell an upload from everything else
  return server;
}

/** Express middleware, mounted first: closes a request whose body does not arrive in time. */
export function requestDeadlines() {
  return (req, res, next) => {
    const socket = req.socket;
    const cut = () => { if (!req.complete) socket.destroy(); };
    let total;
    if (isUpload(req)) {
      total = setTimeout(cut, UPLOAD_TIMEOUT_MS());
      // a socket timeout restarts on every byte, so it only fires when the upload has stalled
      socket.setTimeout(UPLOAD_STALL_MS(), cut);
      res.on('close', () => socket.setTimeout(0));
    } else {
      total = setTimeout(cut, REQUEST_TIMEOUT_MS());
    }
    total.unref?.();
    req.on('end', () => clearTimeout(total)); // an 'end' listener does not start the body flowing
    res.on('close', () => clearTimeout(total));
    next();
  };
}
