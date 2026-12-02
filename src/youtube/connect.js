// After a Google sign-in: find the YouTube channel(s) that sign-in manages, store them as owned channels with the
// tokens, and start the first sync. Shared by self-hosted TubeDesk and the hosted service.
import { db } from '../db.js';
import { saveTokens } from './oauth.js';
import * as ch from '../services/channels.js';

/** allow(channelId) → false leaves that channel unconnected (a plan's channel limit). Returns the connected ids; skipped ids are on `.skipped`. */
export async function connectGoogleChannels(tokens, email, { allow = () => true } = {}) {
  const base = process.env.YT_API_BASE || 'https://www.googleapis.com/youtube/v3';
  const res = await fetch(`${base}/channels?part=snippet,statistics,contentDetails,brandingSettings&mine=true&maxResults=50`, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Could not list channels: ${j?.error?.message || res.status}`);
  const ids = []; ids.skipped = [];
  for (const item of j.items || []) {
    if (!allow(item.id)) { ids.skipped.push(item.id); continue; }
    ch.upsertChannel(ch.channelFromResource(item), 'owned');
    saveTokens(item.id, tokens);
    db.prepare('UPDATE channels SET oauth_email = ? WHERE id = ?').run(email, item.id);
    ids.push(item.id);
    ch.syncVideos(item.id, { maxVideos: 500 }).catch(e => console.error('[sync]', e.message));
  }
  return ids;
}
