// Which API routes the hosted service answers. TubeDesk was written for one owner on their own Mac, so many routes
// read files by path, run programs or change the machine. In the hosted service a route is refused unless it is
// listed here: default deny. Routes that work with files (cutting Shorts, thumbnails) take no file name from the
// caller: the guard fills in the account's own uploaded file (uploads.js), and nothing outside the account's folder is read.

// Path prefixes that only read or compute from the account's own data and public YouTube data.
const ALLOW = [
  '/status', '/quota', '/cache/clear', '/snapshot/run', '/config', '/brands',
  '/channels', '/playlists', '/videos', '/analytics', '/keywords', '/outliers', '/trending', '/categories', '/niche', '/niches',
  '/titles', '/formulas', '/competitors', '/competitor-audience', '/alerts', '/packaging', '/comments', '/coach', '/transcript',
  '/production', '/safety-checklist', '/boards', '/blueprints', '/saved', '/calc', '/scores', '/radar', '/reach', '/autopilot',
  '/ideas', '/slots', '/portfolio', '/index', '/ranks', '/bulk', '/ext', '/export/audit', '/publish-queue', '/shorts', '/notify/config',
  '/thumbnails/similar', '/media/thumbnails', '/transcripts', '/changes', '/tests',
  '/lookup', // look up any channel, read-only: nothing is added to the account's tracked channels
  '/research', // the shared research index (research-routes.js): read-only, public YouTube data, every plan
];
// Exceptions inside the allowed prefixes: [method or '*', pattern].
const DENY = [
  ['*', /^\/packaging\/thumbnail\/upload$/],               // takes an image from the caller; hosted thumbnails come from a made set
  ['POST', /^\/media\/thumbnails\/(compose|ai)$/],          // take a background image by path / call an image service
  ['POST', /^\/autopilot\/assets$/],                        // registers image files by path
  ['POST', /^\/thumbnails\/similar$/],                      // reads an image by file path
  ['POST', /^\/publish-queue\/run$/],
  ['POST', /^\/index\/(crawl|queries)$/],                   // the research index is filled by the platform, on its own budget
  ['*', /^\/shorts\/status$/],                              // describes the machine
  ['GET', /^\/channels\/[^/]+\/backup$/],
  ['POST', /^\/channels\/[^/]+\/kind$/],                    // owned channels come only from Google sign-in
];
const READ = new Set(['GET', 'HEAD']);
/** One spelling of a path for every rule. Express matches routes without regard to letter case or a trailing slash, so
 *  the rules must too: /Comments/Reply/ is the same route as /comments/reply. */
export const canon = pathname => (String(pathname).replace(/\/+$/, '') || '/').toLowerCase();

export function allowed(method, pathname) {
  const p = canon(pathname);
  if (!ALLOW.some(a => p === a || p.startsWith(a + '/'))) return false;
  return !DENY.some(([m, re]) => (m === '*' || m === method || (m === 'GET' && READ.has(method))) && re.test(p));
}
// Request fields that name a file on the server. Hosted requests may not carry them at all.
const PATH_FIELDS = new Set(['file', 'path', 'output', 'thumbnailPath', 'imagePath', 'imagePaths', 'cover', 'source', 'dir', 'folder', 'background', 'localPath', 'localpath', 'filePath', 'filepath', 'outputPath', 'inputPath', 'inputFile'].map(k => k.toLowerCase()));
export function carriesPath(body, depth = 0) {
  if (!body || typeof body !== 'object' || depth > 4) return false;
  for (const [k, v] of Object.entries(body)) {
    if (PATH_FIELDS.has(k.toLowerCase()) && v !== undefined && v !== null && v !== '') return k;
    if (v && typeof v === 'object') { const inner = carriesPath(v, depth + 1); if (inner) return inner; }
  }
  return false;
}
