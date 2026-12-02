// Calls the product API from inside the server, for a signed-in account, without going over the network. The hosted
// AI connector uses this: a tool call becomes the same API request a browser would make, held to the same allowlist
// (policy.js) and run inside the same account, and there is no internal network door to guard.
import express from 'express';
import http from 'node:http';
import net from 'node:net';
import { withAccount, holdAccount } from '../db.js';
import { api } from '../routes/api.js';
import { allowed, carriesPath } from './policy.js';

const shell = express(); // supplies the settings Express responses look up (etag, json spaces…)
shell.disable('x-powered-by');
shell.disable('etag');

export class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }

/** Apply the hosted rules to a request. Returns the (possibly adjusted) body, or throws ApiError. */
export function hostedRules(method, pathname, body) {
  if (!allowed(method, pathname)) throw new ApiError('Not available in hosted TubeDesk.', 404);
  const field = carriesPath(body);
  if (field) throw new ApiError(`"${field}" names a file on the server, which hosted TubeDesk does not accept.`, 400);
  if (method === 'POST' && pathname.replace(/\/+$/, '') === '/channels') return { ...body, kind: 'competitor' }; // owned channels come only from Google sign-in
  return body;
}

/**
 * callApi(accountId, 'GET', '/api/channels?kind=owned') → parsed JSON. Throws ApiError with the API's status and message.
 */
export function callApi(accountId, method, fullPath, body) {
  method = String(method || 'GET').toUpperCase();
  const u = new URL(String(fullPath), 'http://tubedesk.internal');
  if (u.origin !== 'http://tubedesk.internal' || !u.pathname.startsWith('/api/') || /\.\.|\\|%2e|%2f|%5c/i.test(fullPath)) throw new ApiError('Not a TubeDesk API path.', 400);
  const pathname = u.pathname.slice(4);
  const sent = hostedRules(method, pathname, body && typeof body === 'object' ? body : undefined);

  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = method;
    req.url = pathname + u.search;
    req.headers = { 'content-type': 'application/json', 'x-tubedesk-origin': 'remote', host: 'tubedesk.internal' };
    const res = new http.ServerResponse(req);
    Object.setPrototypeOf(req, shell.request);
    Object.setPrototypeOf(res, shell.response);
    req.app = res.app = shell; req.res = res; res.req = req;
    req.body = sent || {};
    req.query = Object.fromEntries(u.searchParams);
    req.params = {};

    const release = holdAccount(accountId);
    const chunks = [];
    let settled = false;
    const finish = fn => { if (settled) return; settled = true; release(); fn(); };
    res.write = chunk => { if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true; };
    res.end = chunk => {
      if (chunk && typeof chunk !== 'function') chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      const text = Buffer.concat(chunks).toString('utf8');
      let data; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 2000) }; }
      const status = res.statusCode || 200;
      finish(() => (status >= 400 ? reject(new ApiError(data?.error || `${method} ${pathname} failed (${status})`, status)) : resolve(data)));
      return res;
    };
    try {
      withAccount(accountId, () => api(req, res, err => finish(() => reject(err ? new ApiError(err.message || 'Request failed.', err.status || 500) : new ApiError('Not found.', 404)))));
    } catch (e) { finish(() => reject(new ApiError(e.message, 500))); }
  });
}
