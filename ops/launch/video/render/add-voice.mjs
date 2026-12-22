// Lays the recorded voiceover under the demo film, one spoken line per caption.
// node ops/launch/video/render/add-voice.mjs <voiceover.mp3> [film.mp4] [out.mp4]
// The film (film-demo.mjs) holds each caption at least as long as its line and writes when each caption starts to
// marks.json (kept as ops/launch/video/demo-marks.json). CUTS are where each line starts in the recording
// vo-7203f51fa3b0.mp3 (HeyGen voice b70f997099544a83be8d52fae5d375db, 50.2 s); re-measure them if it is re-recorded.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { execFileSync } from 'node:child_process';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const [vo, film = path.join(HERE, '../../../../docs/media/tubedesk-demo.mp4'), out = '/tmp/tubedesk-demo-voiced.mp4'] = process.argv.slice(2);
if (!vo) { console.error('usage: add-voice.mjs <voiceover.mp3> [film.mp4] [out.mp4]'); process.exit(1); }
const CUTS = [0, 3.5, 7.1, 11.6, 14.2, 18.65, 21.8, 24.45, 27.2, 33.6, 37.15, 39.7, 44.5, 47.9, 50.3];
const { marks } = JSON.parse(fs.readFileSync(path.join(HERE, '../demo-marks.json'), 'utf8'));
if (marks.length !== CUTS.length - 1) throw new Error('marks and cuts disagree');
const LEAD = 0.3; // the caption fades in first
const parts = marks.map((m, i) => `[1:a]atrim=${CUTS[i]}:${CUTS[i + 1]},asetpts=PTS-STARTPTS,afade=t=in:d=0.03,afade=t=out:st=${(CUTS[i + 1] - CUTS[i] - 0.05).toFixed(2)}:d=0.05,adelay=${Math.round((m + LEAD) * 1000)}:all=1[a${i}]`);
const filter = `${parts.join(';')};${marks.map((_, i) => `[a${i}]`).join('')}amix=inputs=${marks.length}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,apad[a]`;
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', film, '-i', vo, '-filter_complex', filter, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
console.log('wrote', out);
