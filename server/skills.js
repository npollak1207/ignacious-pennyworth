// The skill registry. A skill is something the bear built for itself: an "app" (a little web page that
// opens in a locked-down frame), an "ability" (functions in tools.js the bear can call while it talks),
// or both. Every build makes a new numbered version; only an approved version goes live, and any older
// approved version can be restored.
import { validIcon, guessIcon } from '../public/js/icons.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dataPath, readJSON, writeJSON, id, slugify, sign, safeEqual, clip } from './util.js';
import { runAbility } from './abilities.js';

const DIR = dataPath('skills');
fs.mkdirSync(DIR, { recursive: true });

export const FILES = ['manifest.json', 'ui.html', 'tools.js'];
export const LIMITS = { 'ui.html': 300_000, 'tools.js': 60_000, 'manifest.json': 30_000, storage: 400_000 };

const listeners = new Set();
export function onSkillsChanged(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function changed(skill) {
  for (const fn of listeners) fn(skill);
}

const metaFile = (sid) => path.join(DIR, sid, 'skill.json');
export const versionDir = (sid, n) => path.join(DIR, sid, `v${n}`);

export function getSkill(sid) {
  if (!/^[a-z0-9-]+$/.test(String(sid))) return null;
  return readJSON(metaFile(sid), null);
}

function saveSkill(s) {
  s.updatedAt = new Date().toISOString();
  writeJSON(metaFile(s.id), s);
  changed(s);
  return s;
}

export function listSkills() {
  if (!fs.existsSync(DIR)) return [];
  return fs
    .readdirSync(DIR)
    .map((d) => getSkill(d))
    .filter(Boolean)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function createSkill({ name, request, kind, id: wanted, madeBy = 'bear', starter = false }) {
  let base = wanted && /^[a-z0-9-]{2,40}$/.test(wanted) ? wanted : slugify(name || request);
  let sid = base;
  for (let i = 2; fs.existsSync(path.join(DIR, sid)); i++) sid = `${base}-${i}`;
  const s = {
    id: sid,
    name: clip(name || 'New skill', 40),
    icon: 'sparkle',
    description: clip(request, 200),
    kind: kind || 'app',
    status: 'building',
    live: null,
    versions: [],
    createdAt: new Date().toISOString(),
    uses: 0,
    madeBy,
    ...(starter ? { starter: true } : {}),
  };
  fs.mkdirSync(path.join(DIR, sid), { recursive: true });
  return saveSkill(s);
}

// `from` picks the version to start from (a quick tweak builds on the version she has open); by default
// the live version, else the newest one that did not fail.
export function startVersion(sid, buildId, request, { from: fromN, origin } = {}) {
  const s = getSkill(sid);
  const n = (s.versions.at(-1)?.n || 0) + 1;
  const okFrom = fromN && s.versions.some((v) => v.n === +fromN && v.status !== 'building') ? +fromN : null;
  s.versions.push({ n, buildId, request: clip(request, 600), status: 'building', createdAt: new Date().toISOString(), ...(origin ? { origin } : {}), ...(okFrom ? { from: okFrom } : {}) });
  s.status = s.live ? 'live' : 'building';
  s.building = n;
  fs.mkdirSync(path.join(versionDir(sid, n), 'assets'), { recursive: true });
  // Start from the live (or latest) version's files so a "change something" build only edits.
  const from = okFrom || s.live || s.versions.filter((v) => v.n < n && !['failed', 'building', 'superseded'].includes(v.status)).at(-1)?.n;
  if (from) {
    // lib.json: the library components frozen into that version travel with it (a rebuild may refresh them).
    for (const f of [...FILES, 'lib.json']) {
      const src = path.join(versionDir(sid, from), f);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(versionDir(sid, n), f));
    }
    s.versions.at(-1).base = from;
    const assets = path.join(versionDir(sid, from), 'assets');
    if (fs.existsSync(assets)) for (const a of fs.readdirSync(assets)) fs.copyFileSync(path.join(assets, a), path.join(versionDir(sid, n), 'assets', a));
  }
  saveSkill(s);
  return n;
}

export function readFiles(sid, n) {
  const out = {};
  for (const f of FILES) {
    const p = path.join(versionDir(sid, n), f);
    if (fs.existsSync(p)) out[f] = fs.readFileSync(p, 'utf8');
  }
  return out;
}

export async function writeVersionFile(sid, n, file, content) {
  if (!FILES.includes(file)) throw new Error(`Only ${FILES.join(', ')} can be written`);
  if (content.length > LIMITS[file]) throw new Error(`${file} is ${content.length} bytes; the limit is ${LIMITS[file]}`);
  await fsp.writeFile(path.join(versionDir(sid, n), file), content);
}

export function listAssets(sid, n) {
  const d = path.join(versionDir(sid, n), 'assets');
  return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /\.(webp|png|jpe?g)$/i.test(f)) : [];
}

// Pictures are checked by their bytes, not their name: PNG or WebP only, at most 600 KB.
export function imageKind(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}
export const MAX_ASSET_BYTES = 600_000;

export async function saveAsset(sid, n, name, buf, ext = 'webp') {
  const kind = imageKind(buf);
  if (!kind || kind !== ext) throw new Error(`A picture must be a real ${ext === 'png' ? 'PNG' : 'WebP'} file`);
  if (buf.length > MAX_ASSET_BYTES) throw new Error(`The picture is ${Math.round(buf.length / 1024)} KB; the limit is ${MAX_ASSET_BYTES / 1000} KB`);
  const clean = slugify(name, 24);
  const file = `${clean}.${ext}`;
  await fsp.writeFile(path.join(versionDir(sid, n), 'assets', file), buf);
  return file;
}

export function manifestOf(sid, n) {
  try {
    return JSON.parse(fs.readFileSync(path.join(versionDir(sid, n), 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

// The builder finished: the version waits for approval (or goes straight live if approval is off).
export function finishVersion(sid, n, { ok, summary, report }) {
  const s = getSkill(sid);
  const v = s.versions.find((x) => x.n === n);
  if (!v) return s;
  v.status = ok ? 'review' : 'failed';
  v.summary = clip(summary, 600);
  v.finishedAt = new Date().toISOString();
  if (report) writeJSON(path.join(versionDir(sid, n), 'report.json'), report);
  delete s.building;
  if (ok) {
    const m = manifestOf(sid, n) || {};
    s.pending = n;
    if (!s.live) {
      s.name = clip(m.name || s.name, 40);
      s.emoji = clip(m.emoji || s.emoji, 4);
      s.icon = validIcon(m.icon) || s.icon || guessIcon(`${s.name} ${s.description}`);
      s.description = clip(m.description || s.description, 200);
      s.kind = ['app', 'ability', 'both'].includes(m.kind) ? m.kind : s.kind;
    }
    s.status = s.live ? 'live' : 'review';
  } else {
    s.status = s.live ? 'live' : 'failed';
  }
  return saveSkill(s);
}

export function approve(sid, n) {
  const s = getSkill(sid);
  const v = s?.versions.find((x) => x.n === +n);
  if (!v || !['review', 'approved', 'retired'].includes(v.status)) throw new Error('That version cannot be approved');
  for (const o of s.versions) if (o.status === 'approved' && o.n !== v.n) o.status = 'retired';
  v.status = 'approved';
  v.approvedAt = new Date().toISOString();
  if (s.live && s.live !== v.n) snapshotStorage(sid, `before v${v.n}`);
  const was = s.live;
  s.live = v.n;
  if (s.pending === v.n) delete s.pending;
  const m = manifestOf(sid, v.n) || {};
  s.name = clip(m.name || s.name, 40);
  s.emoji = clip(m.emoji || s.emoji, 4);
  s.icon = validIcon(m.icon) || s.icon || guessIcon(`${s.name} ${m.description || s.description}`);
  s.description = clip(m.description || s.description, 200);
  s.color = m.color;
  s.kind = ['app', 'ability', 'both'].includes(m.kind) ? m.kind : s.kind;
  s.status = 'live';
  const out = saveSkill(s);
  if (was !== v.n)
    for (const fn of approvedListeners) {
      try {
        fn(out, v);
      } catch {}
    }
  return out;
}

// Something that wants to know when she keeps a version (the library learns from apps she keeps).
const approvedListeners = new Set();
export function onApproved(fn) {
  approvedListeners.add(fn);
  return () => approvedListeners.delete(fn);
}

export function reject(sid, n) {
  const s = getSkill(sid);
  const v = s?.versions.find((x) => x.n === +n);
  if (!v) throw new Error('No such version');
  v.status = 'rejected';
  if (s.pending === v.n) delete s.pending;
  if (!s.live) s.status = 'retired';
  return saveSkill(s);
}

// A newer version replaced this one before she decided (quick tweaks stack on each other).
export function supersede(sid, n) {
  const s = getSkill(sid);
  const v = s?.versions.find((x) => x.n === +n);
  if (!v || v.status !== 'review') return s;
  v.status = 'superseded';
  if (s.pending === v.n) delete s.pending;
  return saveSkill(s);
}

// Undoing a quick tweak brings back the version it had replaced.
export function restoreVersion(sid, n) {
  const s = getSkill(sid);
  const v = s?.versions.find((x) => x.n === +n);
  if (!v || v.status !== 'superseded') return s;
  v.status = 'review';
  s.pending = v.n;
  return saveSkill(s);
}

export function rollback(sid, n) {
  return approve(sid, n);
}

export function removeSkill(sid) {
  const s = getSkill(sid);
  if (!s) return false;
  s.status = 'retired';
  s.live = null;
  delete s.pending;
  saveSkill(s);
  return true;
}

export function markUsed(sid) {
  const s = getSkill(sid);
  if (!s) return;
  s.uses = (s.uses || 0) + 1;
  s.lastUsedAt = new Date().toISOString();
  writeJSON(metaFile(sid), s); // quiet save, no change broadcast
}

// ---------- per-skill storage (what bear.storage.* reads and writes) ----------
const storageFile = (sid) => path.join(DIR, sid, 'storage.json');
export function getStorage(sid) {
  return readJSON(storageFile(sid), {});
}
export function setStorage(sid, obj) {
  const s = JSON.stringify(obj);
  if (s.length > LIMITS.storage) throw new Error('This skill has saved too much data');
  writeJSON(storageFile(sid), obj);
}

// A copy of her saved data, kept before a different version goes live (the last 5), so nothing a new version
// does to it can be lost for good. Stays on this computer, next to the skill.
export function snapshotStorage(sid, why = '') {
  const f = storageFile(sid);
  if (!fs.existsSync(f)) return null;
  const dir = path.join(DIR, sid, 'storage-history');
  fs.mkdirSync(dir, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}${why ? `-${slugify(why, 20)}` : ''}.json`;
  fs.copyFileSync(f, path.join(dir, name));
  const all = fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 5))) fs.rmSync(path.join(dir, old), { force: true });
  return name;
}

// ---------- frame tokens ----------
// (in someone's own bear, bears.js, the token starts with whose bear it is: a frame's requests carry no cookie, so
// the original's process passes them on by this; the bear itself still checks the whole token)
const OWNER = process.env.BEAR_INSTANCE ? `${process.env.BEAR_INSTANCE}~` : '';
export function frameToken(sid, n) {
  return OWNER + sign(`frame:${sid}:${n}`);
}
export function checkFrameToken(sid, n, t) {
  return t && safeEqual(t, frameToken(sid, n));
}

// ---------- abilities: skill tools the bear can call while it talks ----------
const fnName = (sid, tool) => `skill_${sid.replace(/-/g, '_')}__${tool}`.slice(0, 64);

export function abilityDeclarations() {
  const out = [];
  for (const s of listSkills()) {
    if (!s.live || !['ability', 'both'].includes(s.kind)) continue;
    const m = manifestOf(s.id, s.live);
    for (const t of m?.tools || []) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(t.name || '')) continue;
      out.push({
        name: fnName(s.id, t.name),
        description: clip(`[${s.name}] ${t.description || ''}`, 900),
        parametersJsonSchema: t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} },
        _skill: s.id,
        _tool: t.name,
      });
    }
  }
  return out;
}

// Abilities run with their two checked doors (approved internet sites and other skills); see abilities.js.
export async function callAbility(name, args) {
  const decl = abilityDeclarations().find((d) => d.name === name);
  if (!decl) return null;
  const s = getSkill(decl._skill);
  const r = await runAbility(s.id, decl._tool, args, { version: s.live });
  return { ...r, _skill: s.id };
}

export function catalog() {
  return listSkills()
    .filter((s) => s.live || s.pending || s.building)
    .map((s) => ({
      id: s.id,
      name: s.name,
      emoji: s.emoji,
      icon: s.icon || guessIcon(`${s.name} ${s.description}`),
      kind: s.kind,
      description: s.description,
      live: s.live,
      pending: s.pending || null,
      building: s.building || null,
    }));
}

export function publicSkill(s) {
  if (!s) return null;
  const out = { ...s, frames: {} };
  for (const v of s.versions) {
    if (['review', 'approved', 'retired'].includes(v.status) && ['app', 'both'].includes(s.kind) && fs.existsSync(path.join(versionDir(s.id, v.n), 'ui.html'))) {
      out.frames[v.n] = `/frame/${s.id}/${v.n}?t=${frameToken(s.id, v.n)}`;
    }
    v.shot = fs.existsSync(path.join(versionDir(s.id, v.n), 'shot.png')) ? `/shot/${s.id}/${v.n}?t=${frameToken(s.id, v.n)}` : null;
  }
  return out;
}
