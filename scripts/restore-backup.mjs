#!/usr/bin/env node
// Opens a backup made off the Mac (an .igbak file from her Google Drive or a USB drive) into a new folder.
// It never touches the data he is using now.
//
//   node scripts/restore-backup.mjs ~/Downloads/ignacious-2027-01-02-0300.igbak
//
// It asks for the backup password, then writes restored-<date>/data next to this project. To use it:
// stop him (node scripts/autostart.mjs off), move the current data folder aside, move the restored one into
// its place, start him again (node scripts/autostart.mjs on), then connect Google again in Settings (sign-ins
// and the HTTPS certificate are never in a backup; a new certificate is made, so her phone has to trust it again).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.BEAR_DATA_DIR ||= fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'ig-restore-'));
const { decryptBackup } = await import('../server/offsite.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('Give the backup file: node scripts/restore-backup.mjs <file.igbak>');
  process.exit(1);
}

// The password, typed without showing it.
function ask(q) {
  return new Promise((resolve) => {
    process.stdout.write(q);
    const stdin = process.stdin;
    let s = '';
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const on = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.off('data', on);
          if (stdin.isTTY) stdin.setRawMode(false);
          stdin.pause();
          process.stdout.write('\n');
          return resolve(s);
        }
        if (c === '\u0003') process.exit(130);
        if (c === '\u007f') s = s.slice(0, -1);
        else s += c;
      }
    };
    stdin.on('data', on);
  });
}

const pass = await ask('Backup password: ');
let tgz;
try {
  tgz = decryptBackup(fs.readFileSync(file), pass);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const out = path.join(ROOT, `restored-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}`);
fs.mkdirSync(out, { recursive: true, mode: 0o700 });
const tmp = path.join(out, 'backup.tar.gz');
fs.writeFileSync(tmp, tgz, { mode: 0o600 });
execFileSync('tar', ['-xzf', tmp, '-C', out]);
fs.rmSync(tmp);
console.log(`Opened into ${out}`);
console.log('To use it: stop him, move the current data folder aside, move the restored data folder into its place, start him again, then connect Google again in Settings.');
