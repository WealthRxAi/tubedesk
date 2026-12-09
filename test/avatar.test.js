// HeyGen avatar videos with the HeyGen API replaced by a fake: script → video → poll → download; audio → asset → lip-sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-avatar-'));
process.env.TUBEDESK_DATA_DIR = dir;
const { setSetting } = await import('../src/db.js');
const av = await import('../src/services/avatar.js');
const { TOOLS, createToolRunner } = await import('../mcp/tools.js');

const calls = []; let polls = 0;
av._setDeps({
  sleep: async () => {},
  fetchBuf: async url => Buffer.from('MP4:' + url),
  hg: async (p, init = {}) => {
    calls.push([init.method || 'GET', p, init.body]);
    if (p.startsWith('/v3/avatars/looks')) return { data: [{ id: 'look1', name: 'Salman', avatar_type: 'digital_twin', default_voice_id: 'v9' }], has_more: false };
    if (p === '/v3/assets') { assert.ok(init.body instanceof FormData); assert.equal(init.headers['content-type'], undefined); return { data: { asset_id: 'as1', url: 'https://x/a.wav', mime_type: 'audio/wav', size_bytes: 4 } }; }
    if (p === '/v3/videos') return { data: { video_id: 'vid' + calls.length, status: 'waiting' } };
    if (p.startsWith('/v3/videos/')) { polls++; return { data: polls < 2 ? { status: 'processing' } : { status: 'completed', video_url: 'https://cdn/v.mp4', duration: 12.5 } }; }
    throw new Error('unexpected ' + p);
  },
});

test('script → avatar video with the saved avatar and voice, polled and downloaded', async () => {
  setSetting('heygen_avatar_id', 'look1'); setSetting('heygen_voice_id', 'voiceA');
  const r = await av.create({ script: 'Hello there', background: '#00b140' });
  const body = JSON.parse(calls.find(c => c[1] === '/v3/videos')[2]);
  assert.deepEqual([body.type, body.avatar_id, body.voice_id, body.aspect_ratio, body.background.value], ['avatar', 'look1', 'voiceA', '9:16', '#00b140']);
  assert.equal(r.status, 'completed'); assert.equal(r.duration, 12.5);
  assert.equal(fs.readFileSync(r.file, 'utf8'), 'MP4:https://cdn/v.mp4');
});

test('audio → uploaded as an asset and lip-synced (no script, no voice)', async () => {
  const wav = path.join(dir, 'vo.wav'); fs.writeFileSync(wav, 'RIFF');
  polls = 0; calls.length = 0;
  await av.create({ audio: wav, wait: false });
  const body = JSON.parse(calls.find(c => c[1] === '/v3/videos')[2]);
  assert.equal(body.audio_asset_id, 'as1'); assert.equal(body.script, undefined); assert.equal(body.voice_id, undefined);
  await assert.rejects(av.create({}), /script|audio/);
  assert.deepEqual((await av.looks()).map(l => l.id), ['look1']);
});

test('the avatar_video tool reaches the routes', async () => {
  assert.ok(TOOLS.some(t => t.name === 'avatar_video'));
  const seen = []; const run = createToolRunner(async (m, p, b) => { seen.push(m + ' ' + p); return {}; });
  await run('avatar_video', { script: 'hi' }); await run('avatar_video', { action: 'looks' });
  assert.deepEqual(seen, ['POST /api/media/avatar?wait=1', 'GET /api/media/avatar/looks']);
});
