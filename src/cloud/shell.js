// The installable web app's server side: the service worker (pages/sw.js) is sent with a fingerprint of the app's
// files, so a deploy that changes any of them installs a fresh offline copy, and every page says which version it is
// from (X-TubeDesk-Shell) so an older worker knows to stop answering from its copy.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const files = dir => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  .flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

export function shellRoutes(pagesDir) {
  let version = null;
  const shellVersion = () => {
    if (!version) {
      const h = crypto.createHash('sha256');
      for (const f of files(pagesDir)) h.update(path.relative(pagesDir, f)).update('\0').update(fs.readFileSync(f));
      version = h.digest('hex').slice(0, 16);
    }
    return version;
  };
  let sw = null;
  return {
    shellVersion,
    /** GET /sw.js: never kept by the browser's own cache, so a new version is found on the next visit. */
    serviceWorker(req, res) {
      sw ||= fs.readFileSync(path.join(pagesDir, 'sw.js'), 'utf8').replace('__TUBEDESK_SHELL__', shellVersion());
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-TubeDesk-Shell', shellVersion());
      res.send(sw);
    },
    /** Marks a page with the version of the app's files it belongs to. */
    mark(req, res, next) { res.setHeader('X-TubeDesk-Shell', shellVersion()); next(); },
  };
}
