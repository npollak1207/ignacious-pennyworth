#!/usr/bin/env node
// Copies three.js (MIT, from node_modules) into public/vendor/three so the app works offline and with no CDN.
// Addons are copied with everything they import, and their bare `from 'three'` imports are rewritten to a
// relative path, so the browser needs no import map (the app's CSP does not allow inline scripts).
//   node scripts/vendor-three.mjs        (run after `npm install` whenever three or the list below changes)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'node_modules', 'three');
const OUT = path.join(ROOT, 'public', 'vendor', 'three');

// Addons used by the 3D world (paths under examples/jsm). Their own relative imports come along by themselves.
const ADDONS = [
  'environments/RoomEnvironment.js',
  'geometries/RoundedBoxGeometry.js',
  'utils/BufferGeometryUtils.js',
  'math/SimplexNoise.js',
  'objects/MarchingCubes.js',
  'postprocessing/EffectComposer.js',
  'postprocessing/RenderPass.js',
  'postprocessing/UnrealBloomPass.js',
  'postprocessing/OutputPass.js',
  'postprocessing/ShaderPass.js',
  'lights/RectAreaLightUniformsLib.js',
];

if (!fs.existsSync(SRC)) {
  console.error('three is not installed: run npm install first.');
  process.exit(1);
}
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'addons'), { recursive: true });
for (const f of ['three.module.js', 'three.core.js']) fs.copyFileSync(path.join(SRC, 'build', f), path.join(OUT, f));
fs.copyFileSync(path.join(SRC, 'LICENSE'), path.join(OUT, 'LICENSE'));

const done = new Set();
function copyAddon(rel) {
  if (done.has(rel)) return;
  done.add(rel);
  const from = path.join(SRC, 'examples', 'jsm', rel);
  const to = path.join(OUT, 'addons', rel);
  let code = fs.readFileSync(from, 'utf8');
  const deps = [...code.matchAll(/(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
  const toThree = path.relative(path.dirname(to), path.join(OUT, 'three.module.js')).split(path.sep).join('/');
  code = code.replace(/from\s+(['"])three\1/g, `from '${toThree.startsWith('.') ? toThree : `./${toThree}`}'`);
  if (/from\s+['"]three\/(webgpu|tsl)['"]/.test(code)) throw new Error(`${rel} needs the WebGPU build; pick another addon`);
  for (const d of deps) copyAddon(path.posix.normalize(path.posix.join(path.posix.dirname(rel), d)));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, code);
}
for (const a of ADDONS) copyAddon(a);
const version = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8')).version;
console.log(`three ${version}: core + ${done.size} addon files in public/vendor/three`);
