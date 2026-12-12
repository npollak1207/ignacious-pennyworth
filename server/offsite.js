// A backup off the Mac, so a dead or stolen Mac does not take everything he knows with it. Every night, a copy
// of data/ is packed (tar.gz), locked with a password she chooses (AES-256-GCM, key from scrypt) and sent to her
// Google Drive (a folder he made there, "Ignacious backups"; he can only see files he made) and/or a USB drive.
// The seven newest are kept in each place.
//
// Never in the copy: sign-in tokens (Google, Spotify, the lights), the HTTPS certificate keys, the cookie secret
// and this file's own key: after a restore those are made again or connected again. Nobody can open a copy
// without the password; the Mac keeps only the key made from it (data/offsite.json, which is never copied),
// so a forgotten password cannot be read back, only replaced (older copies then still need the old one).
// scripts/restore-backup.mjs opens a copy into a new folder.
//
// File format: "IGB1" | salt (16) | iv (12) | encrypted tar.gz | GCM tag (16).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA, dataPath, readJSON, writeJSON, clip, log, today } from './util.js';
import { routine } from './moments.js';
import { gfetch, gapi, driveReady } from './google.js';
import { config } from './config.js';

const run = promisify(execFile);
const FILE = () => dataPath('offsite.json');
const MAGIC = Buffer.from('IGB1');
const KEEP = 7;
const FOLDER_NAME = 'Ignacious backups';
// Left out of every copy (paths inside data/).
export const LEFT_OUT = ['offsite.json', 'secret', 'tls', 'google.json', 'spotify.json', 'home.json', 'speech-cache', '*.tmp'];
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const offsiteHooks = { gfetch: (...a) => gfetch(...a), gapi: (...a) => gapi(...a), driveReady: () => driveReady(), volumes: '/Volumes', now: () => Date.now() };

const load = () => {
  const d = readJSON(FILE(), {});
  return { key: d.key || '', salt: d.salt || '', drive: !!d.drive, folder: d.folder || '', driveFolder: d.driveFolder || '', last: d.last || null, setAt: d.setAt || null };
};
const save = (d) => {
  writeJSON(FILE(), d);
  try {
    fs.chmodSync(FILE(), 0o600);
  } catch {}
};

export const deriveKey = (passphrase, salt) => crypto.scryptSync(String(passphrase).normalize('NFC'), salt, 32, SCRYPT);

export function encryptBackup(buf, key, salt) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, body, c.getAuthTag()]);
}

// The tar.gz inside a copy, or an error that says plainly what is wrong.
export function decryptBackup(file, passphrase) {
  if (file.length < 4 + 16 + 12 + 16 || !file.subarray(0, 4).equals(MAGIC)) throw new Error('That is not one of his backups.');
  const salt = file.subarray(4, 20);
  const iv = file.subarray(20, 32);
  const tag = file.subarray(file.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  d.setAuthTag(tag);
  try {
    return Buffer.concat([d.update(file.subarray(32, file.length - 16)), d.final()]);
  } catch {
    throw new Error('Wrong password (or the file is damaged).');
  }
}

// USB drives and other disks plugged into the Mac (not the Mac's own disk).
export function externalDrives() {
  const root = offsiteHooks.volumes;
  let names = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const boot = fs.realpathSync('/');
  // In /Volumes, only real drives: a mount has a device of its own (a leftover folder is on the Mac's disk).
  const homeDev = root === '/Volumes' ? fs.statSync(os.homedir()).dev : null;
  const sysDev = root === '/Volumes' ? fs.statSync('/').dev : null;
  return names
    .filter((n) => !n.startsWith('.'))
    .map((n) => path.join(root, n))
    .filter((p) => {
      // Not the Mac's own disk, not macOS's own hidden volumes, and only drives it can write to.
      if (/^(Recovery|Preboot|VM|Update|xarts|iSCPreboot|Hardware|Macintosh HD.*|com\.apple\..*)$/i.test(path.basename(p))) return false;
      try {
        const st = fs.statSync(p);
        if (!st.isDirectory() || fs.realpathSync(p) === boot) return false;
        if (homeDev !== null && (st.dev === homeDev || st.dev === sysDev)) return false;
        fs.accessSync(p, fs.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    })
    .map((p) => ({ name: path.basename(p), path: p }));
}

export function offsiteStatus() {
  const d = load();
  return {
    ready: !!(d.key && d.salt),
    setAt: d.setAt,
    drive: d.drive,
    driveReady: !!offsiteHooks.driveReady(),
    folder: d.folder,
    drives: externalDrives(),
    last: d.last,
  };
}

// { passphrase } sets (or replaces) the password; drive and folder choose where copies go.
export function offsiteSettings({ passphrase, drive, folder } = {}) {
  const d = load();
  if (passphrase !== undefined) {
    const p = String(passphrase);
    if (p.length < 10) return { ok: false, error: 'Choose a password of at least 10 characters (a few words in a row works well).' };
    const salt = crypto.randomBytes(16);
    d.key = deriveKey(p, salt).toString('base64');
    d.salt = salt.toString('base64');
    d.setAt = new Date(offsiteHooks.now()).toISOString();
  }
  if (typeof drive === 'boolean') d.drive = drive;
  if (folder !== undefined) {
    const f = String(folder || '');
    if (f && !externalDrives().some((x) => f === x.path)) return { ok: false, error: 'That drive is not plugged in.' };
    d.folder = f;
  }
  save(d);
  return { ok: true, ...offsiteStatus() };
}

async function pack() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-offsite-'));
  const tgz = path.join(tmp, 'data.tar.gz');
  try {
    const ex = LEFT_OUT.flatMap((x) => ['--exclude', x.startsWith('*') ? x : `${path.basename(DATA)}/${x}`]);
    await run('tar', ['-czf', tgz, ...ex, '-C', path.dirname(DATA), path.basename(DATA)], { timeout: 180_000 });
    return fs.readFileSync(tgz);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const nameFor = (now) => `ignacious-${today(config().timezone)}-${new Date(now).toISOString().slice(11, 16).replace(':', '')}.igbak`;

async function toFolder(folder, name, buf) {
  const dir = path.join(folder, 'Ignacious Backups');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), buf);
  const old = fs
    .readdirSync(dir)
    .filter((f) => /^ignacious-.*\.igbak$/.test(f))
    .sort()
    .reverse()
    .slice(KEEP);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
}

async function driveFolder(d) {
  if (d.driveFolder) {
    const f = await offsiteHooks.gapi(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(d.driveFolder)}?fields=id,trashed`).catch(() => null);
    if (f?.id && !f.trashed) return d.driveFolder;
  }
  const made = await offsiteHooks.gapi('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', body: { name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' } });
  d.driveFolder = made.id;
  return made.id;
}

async function toDrive(d, name, buf) {
  const parent = await driveFolder(d);
  const start = await offsiteHooks.gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'application/octet-stream', 'x-upload-content-length': String(buf.length) },
    body: JSON.stringify({ name, parents: [parent], mimeType: 'application/octet-stream', description: 'A locked backup of Ignacious. Opens only with the backup password.' }),
  });
  const where = start.headers.get('location');
  if (!start.ok || !where) throw new Error(`Google Drive would not take the backup (HTTP ${start.status}).`);
  const put = await offsiteHooks.gfetch(where, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: buf, timeoutMs: 10 * 60_000 });
  if (!put.ok) throw new Error(`The upload to Google Drive failed (HTTP ${put.status}).`);
  const q = encodeURIComponent(`'${parent}' in parents and trashed = false`);
  const list = await offsiteHooks.gapi(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&fields=files(id,name,createdTime)&pageSize=50`);
  for (const f of (list.files || []).filter((x) => /\.igbak$/.test(x.name)).slice(KEEP)) await offsiteHooks.gapi(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' }).catch(() => {});
}

let running = null;
export function offsiteNow() {
  running ||= (async () => {
    const d = load();
    const now = offsiteHooks.now();
    if (!d.key || !d.salt) return { ok: false, error: 'Choose a backup password first.' };
    const where = [];
    const problems = [];
    let size = 0;
    try {
      const buf = encryptBackup(await pack(), Buffer.from(d.key, 'base64'), Buffer.from(d.salt, 'base64'));
      size = buf.length;
      const name = nameFor(now);
      if (d.folder) {
        if (!fs.existsSync(d.folder)) problems.push('the USB drive was not plugged in');
        else
          await toFolder(d.folder, name, buf).then(
            () => where.push(path.basename(d.folder)),
            (e) => problems.push(`the USB drive: ${clip(e.message, 100)}`),
          );
      }
      if (d.drive) {
        if (!offsiteHooks.driveReady()) problems.push('Google Drive is not connected');
        else
          await toDrive(d, name, buf).then(
            () => where.push('Google Drive'),
            (e) => problems.push(`Google Drive: ${clip(e.message, 100)}`),
          );
      }
    } catch (e) {
      problems.push(clip(e.message, 140));
    }
    if (!d.folder && !d.drive) problems.push('no place is chosen (Google Drive or a USB drive)');
    const fresh = load();
    fresh.driveFolder = d.driveFolder || fresh.driveFolder;
    const at = new Date(now).toISOString();
    fresh.last = { at, ok: where.length > 0 && !problems.length, where, size, lastGood: where.length ? at : fresh.last?.lastGood || null, ...(problems.length ? { problem: problems.join('; ') } : {}) };
    save(fresh);
    log('backup off the Mac:', where.join(', ') || 'nowhere', problems.length ? `(${problems.join('; ')})` : '');
    return { ok: where.length > 0, where, size, ...(problems.length ? { problem: problems.join('; ') } : {}) };
  })().finally(() => (running = null));
  return running;
}

export function initOffsite() {
  // Every night, after the copy kept on the Mac (backup.js, 2 a.m.).
  routine('offsite-backup', { at: '03:00', windowMin: 20 * 60, enabled: () => !!load().key && (load().drive || !!load().folder), run: () => offsiteNow() });
}
