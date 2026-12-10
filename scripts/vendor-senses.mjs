#!/usr/bin/env node
// Downloads the on-device "senses" models and runtimes and copies them into public/vendor, so the app needs
// no CDN and works offline:
//   public/vendor/mediapipe/         MediaPipe Tasks Vision (Apache-2.0) + the face landmarker model (Apache-2.0)
//   public/vendor/onnxruntime-web/   ONNX Runtime Web, WebAssembly CPU build (MIT)
//   public/vendor/onnx-wakeword/     openWakeWord's melspectrogram + speech embedding models (Apache-2.0)
// Every download is pinned and checked against a hash, so a changed file upstream is refused.
//   node scripts/vendor-senses.mjs
// After changing a version here, bump SENSES_CACHE in public/sw.js so phones fetch the new files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(ROOT, 'public', 'vendor');

const NPM = {
  mediapipe: {
    name: '@mediapipe/tasks-vision',
    version: '1.3.0',
    tarball: 'https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-1.3.0.tgz',
    integrity: 'sha512-o6WLaHNBATRfbPJxK/gtsE8qpl4FWyyXNnDBERwRWymZ7Ep+/IcDdvj9hq0OYxotTgW1g8c2HCPRJwkFRVD1qA==',
    // the ES-module build of the wasm loader, so it also loads inside a module worker
    files: { 'vision_bundle.mjs': 'vision_bundle.mjs', 'wasm/vision_wasm_module_internal.js': 'wasm/vision_wasm_module_internal.js', 'wasm/vision_wasm_module_internal.wasm': 'wasm/vision_wasm_module_internal.wasm', LICENSE: 'LICENSE', NOTICE: 'NOTICE' },
    out: 'mediapipe',
  },
  ort: {
    name: 'onnxruntime-web',
    version: '1.31.1',
    tarball: 'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz',
    integrity: 'sha512-5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==',
    // the WebAssembly-only bundle (its loader glue is inside), single-threaded use
    files: { 'dist/ort.wasm.bundle.min.mjs': 'ort.wasm.bundle.min.mjs', 'dist/ort-wasm-simd-threaded.wasm': 'ort-wasm-simd-threaded.wasm' },
    out: 'onnxruntime-web',
  },
};

const FILES = [
  {
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
    to: 'mediapipe/face_landmarker.task',
  },
  {
    url: 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/melspectrogram.onnx',
    sha256: 'ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f',
    to: 'onnx-wakeword/melspectrogram.onnx',
  },
  {
    url: 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/embedding_model.onnx',
    sha256: '70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f',
    to: 'onnx-wakeword/embedding_model.onnx',
  },
  // license texts that the npm package or the release does not ship
  { url: 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.31.1/LICENSE', to: 'onnxruntime-web/LICENSE' },
  { url: 'https://raw.githubusercontent.com/dscripka/openWakeWord/v0.5.1/LICENSE', to: 'onnx-wakeword/LICENSE' },
];

const SOURCES = {
  mediapipe: `MediaPipe Tasks Vision ${NPM.mediapipe.version} (npm ${NPM.mediapipe.name}), Apache-2.0: vision_bundle.mjs and wasm/.
face_landmarker.task: MediaPipe Face Landmarker (float16, v1) from Google's public model storage, Apache-2.0.
Runs only on the device, in a worker (public/js/senses/face-worker.js). Re-create with: node scripts/vendor-senses.mjs
`,
  'onnxruntime-web': `ONNX Runtime Web ${NPM.ort.version} (npm ${NPM.ort.name}), MIT: the WebAssembly CPU build only.
Re-create with: node scripts/vendor-senses.mjs
`,
  'onnx-wakeword': `openWakeWord v0.5.1 release assets (github.com/dscripka/openWakeWord), Apache-2.0 code license:
  melspectrogram.onnx   ONNX version of the torchaudio melspectrogram with openWakeWord's fixed parameters
  embedding_model.onnx  openWakeWord's re-implementation of Google's speech_embedding model (TF Hub, Apache-2.0)
None of openWakeWord's pre-trained wake word models (CC BY-NC-SA 4.0) are included or used.
Re-create with: node scripts/vendor-senses.mjs
`,
};

async function download(url) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i >= 2) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-senses-'));
try {
  for (const pkg of Object.values(NPM)) {
    const buf = await download(pkg.tarball);
    const got = `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
    if (got !== pkg.integrity) throw new Error(`${pkg.name}@${pkg.version}: integrity mismatch`);
    const dir = path.join(tmp, pkg.out);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pkg.tgz'), buf);
    execFileSync('tar', ['-xzf', 'pkg.tgz'], { cwd: dir });
    const out = path.join(VENDOR, pkg.out);
    fs.rmSync(out, { recursive: true, force: true });
    for (const [from, to] of Object.entries(pkg.files)) {
      fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
      fs.copyFileSync(path.join(dir, 'package', from), path.join(out, to));
    }
  }
  fs.rmSync(path.join(VENDOR, 'onnx-wakeword'), { recursive: true, force: true });
  for (const f of FILES) {
    const buf = await download(f.url);
    if (f.sha256) {
      const got = crypto.createHash('sha256').update(buf).digest('hex');
      if (got !== f.sha256) throw new Error(`${f.url}: sha256 mismatch (${got})`);
    }
    const to = path.join(VENDOR, f.to);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, buf);
  }
  for (const [dir, text] of Object.entries(SOURCES)) fs.writeFileSync(path.join(VENDOR, dir, 'SOURCE.txt'), text);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const size = (d) => {
  let n = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true, recursive: true })) if (e.isFile()) n += fs.statSync(path.join(e.parentPath, e.name)).size;
  return `${(n / 1048576).toFixed(1)} MB`;
};
console.log(`mediapipe ${NPM.mediapipe.version} + face model: ${size(path.join(VENDOR, 'mediapipe'))}`);
console.log(`onnxruntime-web ${NPM.ort.version}: ${size(path.join(VENDOR, 'onnxruntime-web'))}`);
console.log(`openWakeWord feature models: ${size(path.join(VENDOR, 'onnx-wakeword'))}`);
