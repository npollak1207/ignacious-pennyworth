// Nightly backups of everything the bear knows (data/: memories, diary, skills, outfits, settings),
// kept outside the project folder so deleting the project never deletes her memories.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA, log } from './util.js';
import { routine } from './moments.js';
import { today } from './util.js';
import { config } from './config.js';

const run = promisify(execFile);
export const BACKUP_DIR = process.env.BEAR_BACKUP_DIR ? path.resolve(process.env.BEAR_BACKUP_DIR) : path.join(os.homedir(), 'Ignacious Backups');
const KEEP = 21;

export async function backupNow() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const stamp = `${today(config().timezone)}-${new Date().toISOString().slice(11, 16).replace(':', '')}`;
  const file = path.join(BACKUP_DIR, `ignacious-${stamp}.tar.gz`);
  await run('tar', ['-czf', file, '-C', path.dirname(DATA), path.basename(DATA)], { timeout: 120_000 });
  fs.chmodSync(file, 0o600);
  const all = listBackups();
  for (const old of all.slice(KEEP)) fs.rmSync(path.join(BACKUP_DIR, old.name), { force: true });
  log('backup saved', file);
  return { file, size: fs.statSync(file).size };
}

export function listBackups() {
  try {
    return fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => /^ignacious-.*\.tar\.gz$/.test(f))
      .map((name) => ({ name, at: fs.statSync(path.join(BACKUP_DIR, name)).mtime.toISOString(), size: fs.statSync(path.join(BACKUP_DIR, name)).size }))
      .sort((a, b) => b.at.localeCompare(a.at));
  } catch {
    return [];
  }
}

// Keeps the auto-start log (logs/bear.log) from growing forever: past 5 MB the older half is dropped.
function trimLog() {
  const f = path.join(path.dirname(DATA), 'logs', 'bear.log');
  try {
    const size = fs.statSync(f).size;
    if (size < 5 * 1024 * 1024) return;
    const keep = Buffer.alloc(1024 * 1024);
    const fd = fs.openSync(f, 'r');
    fs.readSync(fd, keep, 0, keep.length, size - keep.length);
    fs.closeSync(fd);
    fs.writeFileSync(`${f}.1`, keep);
    fs.truncateSync(f, 0);
  } catch {}
}

// Once a day, the first time the computer is awake after 2 a.m.
routine('backup', {
  at: '02:00',
  windowMin: 22 * 60 - 1,
  // (not for the public demo: it keeps nothing, so nothing of it is kept here either)
  enabled: () => process.env.BEAR_DEMO !== '1',
  run: async () => {
    trimLog();
    await backupNow();
  },
});
