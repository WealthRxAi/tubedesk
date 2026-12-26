// Running ffmpeg, ffprobe and whisper on files a customer uploaded. In the hosted service those programs may only open
// local files (never a network address named inside a media file), and every run has a time limit so one customer's
// file cannot hold the server.
import { CLOUD } from '../db.js';

/** Arguments with the hosted restrictions applied. Self-hosted runs are unchanged. */
export function mediaArgs(bin, args) {
  if (!CLOUD) return args;
  const name = String(bin).split(/[\\/]/).pop();
  if (/^ffprobe/.test(name)) return ['-protocol_whitelist', 'file,pipe', ...args];
  if (!/^ffmpeg/.test(name)) return args;
  const out = [];
  for (const a of args) { if (a === '-i') out.push('-protocol_whitelist', 'file,pipe'); out.push(a); }
  return out;
}
/** spawn options: a hard time limit in the hosted service. */
export function mediaLimits(ms = 30 * 60 * 1000) { return CLOUD ? { timeout: ms, killSignal: 'SIGKILL' } : {}; }

// The first bytes of the container types the hosted service accepts. A text file renamed .mp4 (for example a streaming
// manifest that points at other files or addresses) fails this check before any media program opens it.
export function looksLikeVideo(head) {
  if (!head || head.length < 12) return false;
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') return true;                         // mp4, mov, m4v
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true; // webm, mkv
  const t = head.subarray(4, 8).toString('latin1');
  return ['moov', 'mdat', 'wide', 'free', 'skip'].includes(t);                                  // older QuickTime files
}
/** ffprobe arguments that only accept those containers. */
export const UPLOAD_FORMATS = ['-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm'];
