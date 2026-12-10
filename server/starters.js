// Starter skills: things he made before she ever asked (the games in starter-skills/). On startup each one
// that is missing is installed as a normal skill: version 1, approved and live, made by him, with the access
// it declares already allowed and its own little keepsake for the room. A starter she has never changed is
// upgraded when the repo ships a newer starterVersion; once she has changed or removed one, it is hers and
// is left alone.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, dataPath, readJSON, writeJSON, log } from './util.js';
import { config } from './config.js';
import { getSkill, createSkill, startVersion, finishVersion, approve, versionDir, FILES } from './skills.js';
import * as grants from './grants.js';
import { sanitizeSvg } from '../public/js/svgsafe.js';

export const STARTER_DIR = path.join(ROOT, 'starter-skills');
const STATE = dataPath('starters.json');

export function readStarter(dir) {
  const files = {};
  for (const f of FILES) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) files[f] = fs.readFileSync(p, 'utf8');
  }
  const manifest = JSON.parse(files['manifest.json']);
  const room = fs.existsSync(path.join(dir, 'room.svg')) ? fs.readFileSync(path.join(dir, 'room.svg'), 'utf8') : null;
  return { files, manifest, room };
}

function putVersion(sid, st, request) {
  const n = startVersion(sid, 'starter', request, { origin: 'starter' });
  // startVersion copied the previous files; the starter's own files replace them.
  for (const f of FILES) {
    const p = path.join(versionDir(sid, n), f);
    if (st.files[f] != null) fs.writeFileSync(p, st.files[f]);
    else fs.rmSync(p, { force: true });
  }
  finishVersion(sid, n, { ok: true, summary: st.manifest.description || st.manifest.name });
  approve(sid, n);
  return n;
}

function placeInRoom(sid, st) {
  if (!st.room) return;
  const file = dataPath('room.json');
  const r = readJSON(file, { objects: {} });
  if (r.objects?.[sid]) return;
  const { svg } = sanitizeSvg(st.room.replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, ''), { prefix: '' });
  if (!svg) return;
  r.objects ||= {};
  r.objects[sid] = { svg, label: st.manifest.roomLabel || st.manifest.name, createdAt: new Date().toISOString(), starter: true };
  writeJSON(file, r);
}

export function installStarters({ dir = STARTER_DIR, force = false } = {}) {
  const out = { installed: [], upgraded: [], skipped: [] };
  // "starters": false in config.json turns this off (the test worlds do).
  if (!fs.existsSync(dir) || (!force && config().starters === false)) return out;
  const state = readJSON(STATE, {});
  for (const id of fs.readdirSync(dir).sort()) {
    if (!/^[a-z0-9-]{2,40}$/.test(id) || !fs.existsSync(path.join(dir, id, 'manifest.json'))) continue;
    let st;
    try {
      st = readStarter(path.join(dir, id));
    } catch (e) {
      log('starter skill unreadable', id, e.message);
      continue;
    }
    const want = +st.manifest.starterVersion || 1;
    const s = getSkill(id);
    if (!s) {
      if (state[id]) {
        out.skipped.push(id); // it was installed once and has since been deleted entirely: respect that
        continue;
      }
      const made = createSkill({ id, name: st.manifest.name, request: st.manifest.description, kind: st.manifest.kind, madeBy: 'bear', starter: true });
      if (made.id !== id) {
        out.skipped.push(id);
        continue;
      }
      putVersion(id, st, `Made by himself: ${st.manifest.name}`);
      grants.grant(id, st.manifest);
      placeInRoom(id, st);
      state[id] = { version: want, at: new Date().toISOString() };
      out.installed.push(id);
      continue;
    }
    const liveV = s.versions.find((v) => v.n === s.live);
    const untouched = s.starter && liveV?.origin === 'starter' && !s.pending && !s.building && s.versions.at(-1)?.n === s.live;
    if (untouched && want > (state[id]?.version || 1)) {
      putVersion(id, st, `Updated: ${st.manifest.name}`);
      grants.grant(id, st.manifest);
      state[id] = { version: want, at: new Date().toISOString() };
      out.upgraded.push(id);
    } else {
      placeInRoom(id, st);
      out.skipped.push(id);
    }
  }
  writeJSON(STATE, state);
  return out;
}
