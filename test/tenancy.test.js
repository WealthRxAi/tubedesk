// Hosted mode: every account has its own database and folder, and nothing reads or writes without an account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-tenancy-'));
process.env.TUBEDESK_DATA_DIR = dataDir;
process.env.TUBEDESK_CLOUD = '1';
process.env.TUBEDESK_MAX_OPEN_DBS = '2';

const core = await import('../src/db.js');
const { db, runAs, getSetting, setSetting, currentAccount, deleteAccountData, listAccountIds, isAccountId, ACCOUNTS_DIR } = core;
await import('../src/services/radar.js');  // registers extra tables and a column migration
await import('../src/services/clips.js');
const A = 'acct_alpha01', B = 'acct_bravo02';

test('no account, no data: database and folder access are refused', () => {
  assert.throws(() => db.prepare('SELECT 1').get(), /No account in context/);
  assert.throws(() => getSetting('anything'), /No account in context/);
  assert.throws(() => core.dataDir(), /No account in context/);
  assert.equal(currentAccount(), null);
});

test('each account sees only its own rows', () => {
  runAs(A, () => {
    setSetting('default_country', 'alpha-choice');
    db.prepare("INSERT INTO channels(id, title, kind) VALUES ('UC_alpha', 'Alpha Kitchen', 'owned')").run();
  });
  runAs(B, () => {
    assert.equal(getSetting('default_country'), null);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM channels').get().c, 0);
    setSetting('default_country', 'bravo-choice');
    db.prepare("INSERT INTO channels(id, title, kind) VALUES ('UC_bravo', 'Bravo Garage', 'owned')").run();
  });
  runAs(A, () => {
    assert.equal(getSetting('default_country'), 'alpha-choice');
    assert.deepEqual(db.prepare('SELECT id FROM channels').all().map(r => r.id), ['UC_alpha']);
  });
});

test('the account follows the work across awaits, even when two accounts run at once', async () => {
  const work = (id, label, ms) => runAs(id, async () => {
    setSetting('marker', label);
    await new Promise(r => setTimeout(r, ms));
    assert.equal(currentAccount(), id);
    await Promise.resolve();
    return getSetting('marker');
  });
  const [a, b] = await Promise.all([work(A, 'from-alpha', 30), work(B, 'from-bravo', 5)]);
  assert.equal(a, 'from-alpha');
  assert.equal(b, 'from-bravo');
});

test('a transaction stays inside one account', () => {
  runAs(A, () => {
    const add = db.transaction(ids => { for (const id of ids) db.prepare("INSERT INTO channels(id, title) VALUES (?, 'x')").run(id); });
    assert.throws(() => add(['UC_tx1', 'UC_alpha']), /UNIQUE|PRIMARY/); // second insert collides, the first is rolled back
    assert.equal(db.prepare("SELECT COUNT(*) c FROM channels WHERE id = 'UC_tx1'").get().c, 0);
  });
  runAs(B, () => assert.equal(db.prepare("SELECT COUNT(*) c FROM channels WHERE id LIKE 'UC_tx%'").get().c, 0));
});

test('files go to the account folder', () => {
  const dirA = runAs(A, () => core.dataDir());
  const dirB = runAs(B, () => core.dataDir());
  assert.equal(dirA, path.join(ACCOUNTS_DIR, A));
  assert.notEqual(dirA, dirB);
  assert.ok(fs.existsSync(path.join(dirA, 'tubedesk.sqlite')));
});

test('account ids cannot escape the accounts folder', () => {
  for (const bad of ['../etc', 'a/b', '..', '', 'UPPERCASE1', 'ab', 'acct alpha', 'acct.alpha', null, 42]) {
    assert.equal(isAccountId(bad), false, String(bad));
    assert.throws(() => runAs(bad, () => 1), /Invalid account id/);
  }
});

test('tables and migrations registered by services exist in every account database', () => {
  for (const id of [A, B, 'acct_charlie3']) runAs(id, () => {
    const cols = db.prepare('PRAGMA table_info(radar_watch)').all().map(c => c.name);
    assert.ok(cols.includes('ctr') && cols.includes('autopilot_note'), `radar_watch migration in ${id}`);
    assert.ok(db.prepare('PRAGMA table_info(publish_queue)').all().some(c => c.name === 'shifts'), `publish_queue migration in ${id}`);
  });
});

test('databases closed to save memory reopen with their data', () => {
  for (const id of ['acct_delta004', 'acct_echo0005', 'acct_foxtrot6']) runAs(id, () => setSetting('who', id)); // limit is 2 open
  runAs(A, () => assert.equal(getSetting('default_country'), 'alpha-choice'));
  runAs('acct_delta004', () => assert.equal(getSetting('who'), 'acct_delta004'));
});

test('deleting an account removes its database and files, and nothing else', () => {
  runAs(B, () => fs.writeFileSync(path.join(core.dataDir(), 'note.txt'), 'bravo'));
  assert.ok(listAccountIds().includes(B));
  deleteAccountData(B);
  assert.equal(fs.existsSync(path.join(ACCOUNTS_DIR, B)), false);
  assert.ok(!listAccountIds().includes(B));
  runAs(A, () => assert.equal(getSetting('default_country'), 'alpha-choice'));
  assert.throws(() => runAs(B, () => getSetting('default_country')), /This account was deleted/); // a job still running for it cannot bring the folder back
  assert.equal(fs.existsSync(path.join(ACCOUNTS_DIR, B)), false);
});

test('self-hosted mode is unchanged: one database, no account needed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-selfhosted-'));
  const script = `
    const m = await import('./src/db.js');
    m.setSetting('k', 'v');
    console.log(JSON.stringify({ v: m.getSetting('k'), dir: m.dataDir(), acct: m.currentAccount(), file: require('node:fs').existsSync(m.DB_PATH) }));`;
  const env = { ...process.env, TUBEDESK_DATA_DIR: dir }; delete env.TUBEDESK_CLOUD;
  const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script.replace("require('node:fs')", "(await import('node:fs')).default")],
    { cwd: path.join(path.dirname(new URL(import.meta.url).pathname), '..'), env }).toString());
  assert.deepEqual(out, { v: 'v', dir, acct: null, file: true });
});
