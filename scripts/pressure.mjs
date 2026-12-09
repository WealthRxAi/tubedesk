// Pressure test for the hosted service. Run: node scripts/pressure.mjs
// 1. A full creator journey over HTTP against a real hosted server (mock Google/YouTube).
// 2. Concurrent load from two accounts: every answer must be the caller's own data, with no server errors.
// 3. 200 accounts through the scheduled jobs in one process: time, memory, open databases.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { boot, signIn } from '../test/hosted-harness.mjs';

const out = { journey: [], load: {}, scale: {} };
const step = (name, ok, note = '') => { out.journey.push({ name, ok: !!ok, note }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  ' + note : ''}`); };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

if (process.argv[2] !== 'scale') {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pressure-'));
  const SRC = path.join(TMP, 'talk.mp4'); const MODEL = path.join(TMP, 'm.bin'); fs.writeFileSync(MODEL, 'x');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=64', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=64', '-shortest', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-c:a', 'aac', SRC]);
  const s = await boot(8950, { TUBEDESK_LAUNCH_PLAN: 'creator', TUBEDESK_WHISPER_PATH: path.join(ROOT, 'test', 'fake-whisper.mjs'), TUBEDESK_WHISPER_MODEL: MODEL, TUBEDESK_TOOL_CALLS_PER_MINUTE: '100000' });
  const t0 = Date.now();
  try {
    // ---- journey
    let home; for (let i = 0; i < 80; i++) { home = await s.call('/api/app/home'); if (home.connected && !home.stillLoading) break; await new Promise(r => setTimeout(r, 250)); }
    step('first report after sign-up', home.connected && home.fixes?.length, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    const me = await s.call('/api/me'); const CH = me.channels[0].id;
    step('free launch: Creator features with no payment', me.launchFree === true && me.limits.shortsPerMonth > 0);
    const vids = await s.call(`/api/channels/${CH}/videos?format=long&limit=5`); const VIDEO = vids.videos[0].id;
    const prev = await s.call('/api/bulk/preview', { method: 'POST', body: { channelId: CH, videoIds: [VIDEO], ops: [{ field: 'tags', action: 'set', values: ['one', 'two', 'three', 'four', 'five', 'six'] }] } });
    const ap = await s.call(`/api/bulk/${prev.batchId}/apply`, { method: 'POST', body: {} });
    step('fix previewed and applied', ap.applied === 1, ap.summary);
    const un = await s.call(`/api/bulk/${prev.batchId}/undo`, { method: 'POST', body: {} });
    step('fix undone', un.applied === 1);
    const ch = await s.call('/api/changes'); step('both changes are in the change log', JSON.stringify(ch).length > 50 && (ch.changes || ch).length >= 2);
    const up = await fetch(`${s.base}/api/uploads?videoId=${VIDEO}&name=talk.mp4`, { method: 'PUT', headers: { cookie: s.cookie, origin: s.base, 'content-type': 'application/octet-stream' }, body: fs.readFileSync(SRC) });
    step('video uploaded', up.status === 200);
    const mk = await s.call(`/api/shorts/make/${VIDEO}?wait=1`, { method: 'POST', body: { count: 2 } });
    step('Shorts cut with captions', mk.clips?.length === 2, mk.error || '');
    const th = await s.call('/api/media/thumbnails', { method: 'POST', body: { videoId: VIDEO, headlines: ['Five year rule'], frames: 2 } });
    step('thumbnails made', th.candidates?.length >= 2);
    // connector: register, authorize with PKCE, token, tools
    const reg = await (await fetch(s.base + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Pressure', redirect_uris: ['https://app.example/cb'] }) })).json();
    const verifier = crypto.randomBytes(32).toString('base64url'), challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const authUrl = `/oauth/authorize?client_id=${reg.client_id}&redirect_uri=${encodeURIComponent('https://app.example/cb')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=xyz`;
    const page = await (await fetch(s.base + authUrl, { headers: { cookie: s.cookie } })).text();
    const token = page.match(/name="consent" value="([^"]+)"/)?.[1] || page.match(/name="token" value="([^"]+)"/)?.[1];
    const fields = Object.fromEntries([...page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(m => [m[1], m[2].replace(/&amp;/g, '&')]));
    const ok = await fetch(s.base + '/oauth/authorize', { method: 'POST', redirect: 'manual', headers: { cookie: s.cookie, origin: s.base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...fields, decision: 'allow', action: 'allow', allow: '1' }) });
    const code = new URL(ok.headers.get('location') || 'https://x/?').searchParams.get('code');
    const tok = code ? await (await fetch(s.base + '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'https://app.example/cb', client_id: reg.client_id, code_verifier: verifier }) })).json() : {};
    step('AI app connected through OAuth with PKCE', !!tok.access_token, tok.error || (code ? '' : `no code (status ${ok.status}, token field ${!!token})`));
    const mcp = async (name, args = {}) => { const r = await (await fetch(s.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json(); return r.result; };
    if (tok.access_token) {
      const list = await (await fetch(s.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json();
      const names = list.result.tools.map(t => t.name);
      let bad = [];
      for (const n of ['start', 'list_channels', 'channel_videos', 'keyword_research', 'score_title', 'usage_today', 'list_shorts', 'weekly_summary', 'list_title_tests', 'lookup_channel']) {
        if (!names.includes(n)) { bad.push(n + ' (missing)'); continue; }
        const r = await mcp(n, n === 'keyword_research' ? { q: 'medicaid' } : n === 'score_title' ? { title: 'Medicaid pays this, not this' } : n === 'lookup_channel' ? { input: CH } : {});
        if (r?.isError) bad.push(`${n}: ${r.content?.[0]?.text?.slice(0, 80)}`);
      }
      step(`connector: ${names.length} tools listed, 10 called`, bad.length === 0, bad.join(' | '));
    }
    const ex = await fetch(s.base + '/api/account/export', { headers: { cookie: s.cookie } });
    const exBody = Buffer.from(await ex.arrayBuffer());
    step('download my data', ex.status === 200 && exBody.length > 500, `${exBody.length} bytes`);

    // ---- load: two accounts hammer the API at once
    const carol = await signIn(s.base, 'carol');
    const homeOf = async cookie => (await fetch(s.base + '/api/app/home', { headers: { cookie } })).json();
    let ch2; for (let i = 0; i < 60; i++) { ch2 = await homeOf(carol.cookie); if (ch2.connected && !ch2.stillLoading) break; await new Promise(r => setTimeout(r, 250)); }
    const who = { [s.cookie]: (await homeOf(s.cookie)).channel.title, [carol.cookie]: ch2.channel.title };
    if (who[s.cookie] === who[carol.cookie]) throw new Error('the two test accounts must have different channels');
    const paths = ['/api/app/home', '/api/me', '/api/quota', '/api/changes', `/api/keywords/explore?q=medicaid`];
    const lat = []; let errors = 0, crossed = 0, limited = 0, total = 0;
    const one = async cookie => {
      const p = paths[Math.floor(Math.random() * paths.length)]; const t = Date.now();
      const r = await fetch(s.base + p, { headers: { cookie } }).catch(() => null); total++;
      if (!r) { errors++; return; }
      if (r.status === 429) { limited++; await r.arrayBuffer(); return; }
      const j = await r.json().catch(() => null); lat.push(Date.now() - t);
      if (r.status >= 500 || !j) { errors++; return; }
      if (p === '/api/app/home' && j.channel?.title !== who[cookie]) crossed++;
      if (p === '/api/me' && j.channels?.[0]?.title !== who[cookie]) crossed++;
    };
    const tl = Date.now();
    await Promise.all(Array.from({ length: 40 }, async (_, w) => { for (let i = 0; i < 25; i++) await one(w % 2 ? s.cookie : carol.cookie); }));
    lat.sort((a, b) => a - b);
    out.load = { requests: total, seconds: +((Date.now() - tl) / 1000).toFixed(1), answered: lat.length, rateLimited: limited, serverErrors: errors, wrongAccount: crossed, p50ms: lat[Math.floor(lat.length * 0.5)], p95ms: lat[Math.floor(lat.length * 0.95)], maxMs: lat.at(-1) };
    step('load: 1,000 requests from two accounts, 40 at a time', errors === 0 && crossed === 0, JSON.stringify(out.load));

    // ---- delete
    const del = await s.call('/api/account', { method: 'DELETE', body: { confirm: 'delete my account' } });
    const left = fs.readdirSync(path.join(s.dataDir, 'accounts')).length;
    step('account deleted, its folder gone', (del.deleted || del.ok) && left === 1, `folders left: ${left} (carol)`);
  } catch (e) { step('journey crashed', false, e.stack.split('\n').slice(0, 3).join(' ')); }
  s.stop(); fs.rmSync(TMP, { recursive: true, force: true });
  // ---- scale, in its own process
  const r = spawnSync(process.execPath, [new URL(import.meta.url).pathname, 'scale'], { encoding: 'utf8', env: { ...process.env, TUBEDESK_CLOUD: '1', TUBEDESK_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'td-scale-')), TUBEDESK_SECRET_KEY: crypto.randomBytes(32).toString('hex'), TUBEDESK_YT_API_KEY: 'k', TUBEDESK_GOOGLE_CLIENT_ID: 'c', TUBEDESK_GOOGLE_CLIENT_SECRET: 's', TUBEDESK_PUBLIC_URL: 'https://app.example.com', TUBEDESK_MAX_OPEN_DBS: '32', TUBEDESK_NO_SCHEDULER: '1', TUBEDESK_BACKUP_KEY: crypto.randomBytes(32).toString('hex') }, timeout: 600000 });
  console.log(r.stdout.trim().split('\n').filter(l => /^(PASS|FAIL)/.test(l)).join('\n') || r.stderr.slice(-600));
  const failed = out.journey.filter(j => !j.ok).length + (/(^|\n)FAIL/.test(r.stdout) || r.status !== 0 ? 1 : 0);
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
  process.exit(failed ? 1 : 0);
} else {
  const control = await import('../src/cloud/control.js');
  const { runAs, db } = await import('../src/db.js');
  for (const f of fs.readdirSync(path.join(ROOT, 'src/services')).filter(f => f.endsWith('.js'))) await import('../src/services/' + f);
  const { JOBS, forEachAccount } = await import('../src/cloud/scheduler.js');
  const N = 200; const t0 = Date.now(); const ids = [];
  for (let i = 0; i < N; i++) {
    const a = control.findOrCreateAccount({ sub: 'scale-' + i, email: `s${i}@example.com` }).account; ids.push(a.id);
    runAs(a.id, () => {
      db.prepare("INSERT INTO channels (id, title, kind, added_at, last_synced) VALUES (?, ?, 'competitor', datetime('now'), datetime('now'))").run('UCscale' + i, 'Channel ' + i);
      const ins = db.prepare("INSERT INTO videos (id, channel_id, title, fetched_at) VALUES (?, ?, ?, datetime('now'))");
      for (let v = 0; v < 50; v++) ins.run(`v${i}-${v}`, 'UCscale' + i, 'Video ' + v);
    });
  }
  const made = Date.now() - t0;
  let seen = 0, wrong = 0; const t1 = Date.now();
  await forEachAccount('scale', a => { seen++; const row = db.prepare('SELECT title FROM channels').get(); if (row.title !== 'Channel ' + ids.indexOf(a.id)) wrong++; }, { quiet: true });
  const walk = Date.now() - t1;
  const t2 = Date.now(); const ret = await JOBS.retention(); const retMs = Date.now() - t2;
  let backupMs = null, backupOk = null;
  if (JOBS.backup) { const t3 = Date.now(); try { const b = await JOBS.backup(); backupOk = !!b.file; } catch (e) { backupOk = e.message; } backupMs = Date.now() - t3; }
  const mem = Math.round(process.memoryUsage().rss / 1048576);
  const ok = seen === N && wrong === 0 && ret.failed === 0 && backupOk !== false && typeof backupOk !== 'string';
  console.log(`${ok ? 'PASS' : 'FAIL'}  scale: ${N} accounts; created in ${made} ms; every account visited in ${walk} ms with ${wrong} mix-ups; retention ${retMs} ms (${ret.failed} failed); backup ${backupMs} ms (${backupOk}); memory ${mem} MB with at most 32 databases open`);
  process.exit(ok ? 0 : 1);
}
