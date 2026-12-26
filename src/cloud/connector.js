// The hosted AI connector: how ChatGPT, Claude and other AI apps connect to a customer's TubeDesk account.
//   /mcp                      Model Context Protocol over HTTP (JSON-RPC), behind a bearer token
//   /oauth/register|authorize|token|revoke   OAuth 2.1 with PKCE; the customer approves each app while signed in
//   /.well-known/…            discovery, so an AI app needs nothing but the TubeDesk address
// An access token belongs to one account. Every tool call runs inside that account and nowhere else.
import { Router } from 'express';
import express from 'express';
import { getSetting } from '../db.js';
import { sign, verify } from '../lib/secretbox.js';
import * as control from './control.js';
import { toolList, runHostedTool, connectorYouTubeOn, NO_YOUTUBE_MESSAGE } from './tools.js';
import { track } from './events.js';
import { isOff, OFF_MESSAGE, hit } from './limits.js';
import { withActor } from '../services/changelog.js';

const VERSION = '1.0.0';
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const publicUrl = () => (getSetting('public_base_url', '') || '').replace(/\/$/, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const INSTRUCTIONS = base => (connectorYouTubeOn() ? FULL_INSTRUCTIONS(base) : `TubeDesk (${base}) checks YouTube titles and descriptions that the user pastes. ${NO_YOUTUBE_MESSAGE(base)}`);
const FULL_INSTRUCTIONS = base => `TubeDesk (${base}) is this user's YouTube growth tool, connected to their own channel. Use it for anything about their channel: how it is doing, what to make next, keyword research, titles, descriptions, tags, comments and competitors.
Call "start" first: it returns the channel report, the three biggest problems and the material for video ideas.
Tools that read never change anything. Tools that change something on YouTube (apply_bulk_edit, reply_to_comment) must only be called after the user has seen exactly what will change and said yes; edits are previewed with preview_bulk_edit and can be put back with undo_bulk_edit.
Speak plainly to the user: say what you found and what you suggest, not which tools you called. Search volumes are estimates; say so. If a tool says the daily YouTube allowance is used up, tell the user fresh data returns after midnight Pacific and carry on with what is already loaded.`;

/** One JSON-RPC message → its response (null for notifications). */
/** An error an AI app can act on: what happened and what the user can do, never internal text. */
function plainError(e) {
  const m = String(e?.message || '');
  if (e?.feature || e?.status === 429 || e?.status === 503) return m; // switched off for maintenance, or a limit: the message is already plain
  if (/fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|timed out|aborted/i.test(m)) return 'YouTube did not answer. Nothing was changed. Do not retry more than once; tell the user to try again in a few minutes.';
  if (e?.status === 402) return m.replace(/\s*Upgrade at https?:\S+/, '').replace(/:\s*https?:\S+$/, '.') + (e.adds ? ` ${e.adds}` : '') + ' Tell the user; do not retry.';
  if (/No source file|captions not allowed|Upload the original video file/i.test(m)) return `This video has no source file in TubeDesk. Ask the user to upload the original video file on the Shorts page of the TubeDesk website, then try again.`;
  if (/^not found$/i.test(m) || /No such batch/i.test(m)) return 'TubeDesk has no such item in this account. Check the id: list the videos or make a new preview first.';
  if (e?.status >= 500 || !e?.status && !(e instanceof Error && e.constructor === Error)) return 'TubeDesk could not complete that because of a fault on its side. Do not retry more than once; tell the user to try again later.';
  return m;
}

export async function handleMessage(msg, { accountId, base }) {
  const { id, method, params } = msg || {};
  const note = id === undefined || id === null;
  const ok = result => (note ? null : { jsonrpc: '2.0', id, result });
  const fail = (code, message) => (note ? null : { jsonrpc: '2.0', id, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return { jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'Invalid request.' } };
  try {
    if (method === 'initialize') {
      const protocolVersion = PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0];
      return ok({ protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'tubedesk', title: 'TubeDesk', version: VERSION, websiteUrl: 'https://gettubedesk.com', icons: [{ src: `${base}/icon.png`, mimeType: 'image/png' }] }, instructions: INSTRUCTIONS(base) });
    }
    if (method.startsWith('notifications/') || method === 'initialized') return null;
    if (method === 'ping') return ok({});
    if (method === 'tools/list') return ok({ tools: toolList() });
    if (method === 'tools/call') {
      try {
        const out = await runHostedTool(accountId, params?.name, params?.arguments, { base });
        return ok({ content: [{ type: 'text', text: JSON.stringify(out ?? null, null, 2) }], isError: false });
      } catch (e) {
        // tool errors go back as results the AI can read and act on, never as stack traces
        return ok({ content: [{ type: 'text', text: `Error: ${plainError(e)}` }], isError: true });
      }
    }
    if (method === 'resources/list') return ok({ resources: [] });
    if (method === 'resources/templates/list') return ok({ resourceTemplates: [] });
    if (method === 'prompts/list') return ok({ prompts: [] });
    return fail(-32601, `Method not found: ${method}`);
  } catch (e) { console.error('[mcp]', e); return fail(-32603, 'Internal error.'); }
}

function validRedirect(uri) {
  let u; try { u = new URL(uri); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname); // apps on the user's own computer
}

function consentPage({ client, account, channels, request, token }) {
  const host = new URL(request.redirect_uri).host;
  const list = channels.length ? channels.map(c => `<li>${esc(c.title || c.id)}</li>`).join('') : '<li>No channel connected yet</li>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect ${esc(client.name)} to TubeDesk</title><link rel="icon" href="/icon.png"><link rel="stylesheet" href="/app.css"></head><body><main class="signin">
<div class="brand">TubeDesk</div>
<h1>Let the app at ${esc(host)} use your TubeDesk account?</h1>
<p>It calls itself <strong>${esc(client.name)}</strong>. Only continue if you started this from that app yourself. Signed in as <strong>${esc(account.email || account.name || 'your account')}</strong>.</p>
<p>It will be able to:</p>
${connectorYouTubeOn() ? `<ul><li>Read your channel's videos, analytics, comments and the competitors you track</li><li>Research keywords, channels and video ideas</li><li>Change titles, descriptions, tags and thumbnails, run title tests and reply to comments, when you ask it to</li><li>Cut Shorts from videos you uploaded, and change what TubeDesk tracks for you</li></ul>` : `<ul><li>Check titles and descriptions you paste into the chat</li><li>Read and change your TubeDesk settings</li></ul><p><strong>It cannot see or change anything on YouTube.</strong> Google does not allow apps that use its sign-in to pass YouTube data to AI apps, so your channel's numbers, fixes, tests and comments stay in TubeDesk.</p>`}
<p class="note">What the app reads from TubeDesk is then handled under that app's own terms and privacy policy. TubeDesk's are here: <a href="https://gettubedesk.com/privacy.html">Privacy Policy</a>, <a href="https://gettubedesk.com/terms.html">Terms</a>. You can disconnect the app at any time in TubeDesk under More, Use it in ChatGPT or Claude.</p>
<p>Channels in this account:</p><ul>${list}</ul>
<p>It cannot see your Google password${connectorYouTubeOn() ? ' or your YouTube earnings' : ''}, and you can disconnect it at any time from TubeDesk.</p>
<form method="post" action="/oauth/authorize" class="row">
<input type="hidden" name="request" value="${esc(token)}">
<button class="button" name="decision" value="allow">Connect</button>
<button class="button quiet" name="decision" value="deny">Cancel</button>
</form></main></body></html>`;
}

/**
 * Routes that AI apps call directly (no cookies, no browser origin): mount before the same-origin check.
 */
export function connectorPublicRoutes({ limiter }) {
  const r = Router();
  const base = publicUrl;
  const noStore = (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); };
  const form = express.urlencoded({ extended: false, limit: '20kb' });
  const cors = (req, res, next) => { // discovery and token calls come from other sites' servers and from browser-based apps; they carry no cookies
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };

  const resourceMeta = (req, res) => res.json({ resource: `${base()}/mcp`, authorization_servers: [base()], bearer_methods_supported: ['header'], scopes_supported: ['tubedesk'], resource_name: 'TubeDesk' });
  r.use(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/oauth/register', '/oauth/token', '/oauth/revoke', '/mcp'], cors);
  r.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], resourceMeta);
  r.get('/.well-known/oauth-authorization-server', (req, res) => res.json({
    issuer: base(), service_documentation: 'https://gettubedesk.com/help.html', op_policy_uri: 'https://gettubedesk.com/privacy.html', op_tos_uri: 'https://gettubedesk.com/terms.html', authorization_endpoint: `${base()}/oauth/authorize`, token_endpoint: `${base()}/oauth/token`, registration_endpoint: `${base()}/oauth/register`,
    revocation_endpoint: `${base()}/oauth/revoke`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['tubedesk'],
  }));

  // An AI app introduces itself. It gets an id, never a secret: every connection is proved with PKCE instead.
  r.post('/oauth/register', limiter({ windowMs: 3600_000, max: 20, keyOf: req => req.ip }), noStore, (req, res) => {
    const b = req.body || {};
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris must be https:// addresses (or http://localhost for apps on the user\'s computer).' });
    const name = String(b.client_name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) || 'AI app';
    const c = control.registerClient({ name, redirectUris: uris, ip: req.ip });
    res.status(201).json({ client_id: c.id, client_name: c.name, redirect_uris: c.redirectUris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' });
  });

  r.post('/oauth/token', limiter({ windowMs: 60_000, max: 60, keyOf: req => req.ip }), noStore, form, (req, res) => {
    const b = req.body || {};
    let out;
    if (b.grant_type === 'authorization_code') out = control.exchangeAuthCode({ code: b.code, clientId: b.client_id, redirectUri: b.redirect_uri, verifier: b.code_verifier });
    else if (b.grant_type === 'refresh_token') out = control.refreshGrant({ refreshToken: b.refresh_token, clientId: b.client_id });
    else return res.status(400).json({ error: 'unsupported_grant_type' });
    if (out.error) return res.status(400).json({ error: out.error, error_description: 'The code or token is invalid, expired or already used.' });
    if (b.grant_type === 'authorization_code') track(out.accountId, 'ai_app_connected'); // the app's name is not recorded
    res.json({ access_token: out.access_token, token_type: 'Bearer', expires_in: out.expires_in, refresh_token: out.refresh_token, scope: 'tubedesk' });
  });
  r.post('/oauth/revoke', limiter({ windowMs: 60_000, max: 60, keyOf: req => req.ip }), noStore, form, (req, res) => { control.revokeToken(String(req.body?.token || '')); res.json({}); }); // always 200, per RFC 7009

  // ---------- MCP ----------
  const challenge = res => res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource"`);
  const mcpLimit = limiter({ windowMs: 60_000, max: Number(process.env.TUBEDESK_MCP_PER_MINUTE || 120), keyOf: req => req.mcp?.account.id || req.ip });
  r.all('/mcp', noStore, (req, res, next) => {
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
    const who = m ? control.tokenAccount(m[1]) : null;
    if (!who) { challenge(res); return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Sign in to TubeDesk to use this connector.' } }); }
    req.mcp = who;
    next();
  }, mcpLimit, w(async (req, res) => {
    if (req.method === 'DELETE') return res.sendStatus(204); // nothing to end: every call stands alone
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Send JSON-RPC with POST.' } }); }
    const body = req.body;
    if (isOff('connector')) return res.status(503).json({ jsonrpc: '2.0', id: body?.id ?? null, error: { code: -32002, message: OFF_MESSAGE } }); // the kill switch
    const ctx = { accountId: req.mcp.account.id, base: base() };
    if (Array.isArray(body) && (!body.length || body.length > 20)) return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid batch.' } });
    // each tool call counts against the account's per-minute ceiling, however the calls are batched
    const calls = (Array.isArray(body) ? body : [body]).filter(m => m?.method === 'tools/call').length;
    if (calls) {
      try { hit(req.mcp.account.id, 'tool_calls', calls); }
      catch (e) { res.setHeader('Retry-After', e.retryAfter); return res.status(429).json({ jsonrpc: '2.0', id: Array.isArray(body) ? null : body?.id ?? null, error: { code: -32003, message: e.message } }); }
    }
    // changes made through this connection are shown on the Recent changes screen as made by this AI app
    const app = control.getClient(req.mcp.clientId)?.name || 'AI app';
    const run = m => withActor(`ai:${app}`, () => handleMessage(m, ctx));
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map(run))).filter(Boolean);
      return out.length ? res.json(out) : res.sendStatus(202);
    }
    const out = await run(body);
    return out ? res.json(out) : res.sendStatus(202);
  }));
  return r;
}

/**
 * Routes the customer's own browser uses (session cookie, same-origin): the consent screen and the list of connected apps.
 */
export function connectorAccountRoutes({ requireAccount, listOwned }) {
  const r = Router();
  const form = express.urlencoded({ extended: false, limit: '20kb' });
  const fields = ['client_id', 'redirect_uri', 'code_challenge', 'state'];

  // Reply to the app with an error, but only at an address that app registered; otherwise show the error here.
  const bounce = (res, request, params) => { const u = new URL(request.redirect_uri); for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v); res.redirect(u.toString()); };

  r.get('/oauth/authorize', (req, res) => {
    const q = req.query;
    const client = control.getClient(q.client_id);
    if (!client || !client.redirectUris.includes(String(q.redirect_uri || ''))) return res.status(400).send('This connection request is not valid: the app or its return address is not registered with TubeDesk.');
    const request = Object.fromEntries(fields.map(f => [f, String(q[f] || '')]));
    // a malformed request is answered here, not by sending the browser to the app's address: nobody has signed in or agreed to anything yet
    if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(request.code_challenge)) return res.status(400).send('This connection request is not valid. The app must ask for a code with PKCE (S256).');
    if (!req.account) {
      // sign in first, then come straight back to this request
      const next = req.originalUrl;
      return res.redirect(`/auth/google?next=${encodeURIComponent(`${next}`)}&sig=${sign('next:' + next)}`);
    }
    const payload = Buffer.from(JSON.stringify({ ...request, account: req.account.id, exp: Date.now() + 10 * 60_000 })).toString('base64url');
    res.setHeader('Cache-Control', 'no-store');
    // this page's form ends in a redirect to the app's registered address, so allow exactly that address
    res.setHeader('Content-Security-Policy', `default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' ${new URL(request.redirect_uri).origin}`);
    res.send(consentPage({ client, account: req.account, channels: listOwned(req.account.id), request, token: `${payload}.${sign('consent:' + payload)}` }));
  });

  r.post('/oauth/authorize', requireAccount, form, (req, res) => {
    const [payload, mac] = String(req.body?.request || '').split('.');
    let request = null;
    if (payload && verify('consent:' + payload, mac)) { try { request = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { /* */ } }
    // the approval must be for the request this signed-in person was shown, and recent
    if (!request || request.exp < Date.now() || request.account !== req.account.id) return res.status(400).send('This approval expired. Go back to your AI app and connect again.');
    const client = control.getClient(request.client_id);
    if (!client || !client.redirectUris.includes(request.redirect_uri)) return res.status(400).send('This connection request is no longer valid.');
    if (req.body.decision !== 'allow') return bounce(res, request, { error: 'access_denied', state: request.state });
    const code = control.createCode({ clientId: client.id, accountId: req.account.id, redirectUri: request.redirect_uri, challenge: request.code_challenge, grantedBy: req.user.id });
    bounce(res, request, { code, state: request.state });
  });

  r.get('/api/connections', requireAccount, (req, res) => res.json(control.listGrants(req.account.id)));
  r.delete('/api/connections/:id', requireAccount, (req, res) => {
    const n = control.revokeAccountGrant(req.account.id, String(req.params.id));
    n ? res.json({ disconnected: true }) : res.status(404).json({ error: 'not found' });
  });
  return r;
}
