#!/usr/bin/env node
// Restore a TubeDesk Cloud backup into an empty data folder.
//
//   TUBEDESK_BACKUP_KEY=<the key the backup was made with> TUBEDESK_DATA_DIR=/data node scripts/restore-backup.mjs <file>
//
// The server must be stopped. The data folder must be empty (no control.sqlite, no accounts): nothing is overwritten.
// Afterwards start the server with the SAME TUBEDESK_SECRET_KEY as before, or customers will have to sign in to
// Google again (their saved YouTube access is locked with that key). Uploaded videos, clips and thumbnails are not
// part of a backup.
import path from 'node:path';
import { restoreBackup } from '../src/cloud/backup.js';

const args = process.argv.slice(2);
const dirFlag = args.indexOf('--data');
const dataDir = dirFlag >= 0 ? args.splice(dirFlag, 2)[1] : process.env.TUBEDESK_DATA_DIR;
const file = args[0];
if (!file || !dataDir || args.length !== 1) {
  console.error('Usage: TUBEDESK_BACKUP_KEY=... node scripts/restore-backup.mjs <backup file> [--data <data folder>]\nThe data folder is TUBEDESK_DATA_DIR unless --data is given.');
  process.exit(2);
}
try {
  const r = await restoreBackup(path.resolve(file), path.resolve(dataDir));
  console.log(`Restored the backup${r.createdAt ? ` made ${r.createdAt}` : ''} into ${path.resolve(dataDir)}: the control database and ${r.accounts} account database${r.accounts === 1 ? '' : 's'}.`);
  console.log('Start the server with the same TUBEDESK_SECRET_KEY as before. Uploaded videos, clips and thumbnails are not part of a backup.');
} catch (e) {
  console.error(`Restore failed: ${e.message}`);
  process.exit(1);
}
