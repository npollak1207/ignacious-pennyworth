// The measuring half of scripts/wake-eval.mjs: `embed` runs every clip through the app's own wake worker in
// headless Chrome and saves the embeddings; `score` replays the same audio through both matchers in Node.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const SR = 16000;
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// ---------- embed ----------
const PAGE = `<!doctype html><meta charset="utf-8"><body>embedding…<script type="module">
const manifest = await (await fetch('/__eval/manifest.json')).json();
const done = new Set(await (await fetch('/__eval/done')).json());
const worker = new Worker('/js/senses/wake-worker.js', { type: 'module' });
const waiters = new Map();
let streamed = null;
worker.onmessage = (e) => { const m = e.data; if (m.type === 'ready') waiters.get('ready')?.(m); else if (m.type === 'clip') waiters.get(m.id)?.(m); else if (m.type === 'emb') streamed?.push(m); else if (m.type === 'error') console.error(m.message); };
// Long recordings go through the streaming path in 10 s pieces (the same path the app uses), every step computed.
async function stream(x, id) {
  streamed = [];
  worker.postMessage({ type: 'reset' });
  worker.postMessage({ type: 'gate', on: 'on' });
  for (let i = 0; i < x.length; i += 160000) worker.postMessage({ type: 'audio', samples: x.slice(i, i + 160000) });
  await ask(id, { type: 'clip', id, samples: new Float32Array(0) }); // everything before it is done
  const n = streamed.reduce((a, m) => a + m.n, 0);
  const embs = new Float32Array(n * 96); const ends = new Float64Array(n); let k = 0;
  for (const m of streamed) { embs.set(m.embs, k * 96); ends.set(m.ends, k); k += m.n; }
  streamed = null;
  worker.postMessage({ type: 'gate', on: 'auto' });
  return { n, embs, ends };
}
const ask = (id, msg) => new Promise((r) => { waiters.set(id, r); worker.postMessage(msg); });
const ready = await ask('ready', { type: 'init' });
console.log('worker ready in', ready.ms, 'ms');
function wav(buf) {
  const v = new DataView(buf); let off = 12;
  while (off < v.byteLength) { const id = String.fromCharCode(v.getUint8(off), v.getUint8(off+1), v.getUint8(off+2), v.getUint8(off+3)); const len = v.getUint32(off + 4, true);
    if (id === 'data') { const n = len >> 1; const out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = v.getInt16(off + 8 + i * 2, true) / 32768; return out; }
    off += 8 + len + (len & 1); }
}
let i = 0; const t0 = performance.now(); let audioSec = 0;
for (const m of manifest) {
  i++;
  if (done.has(m.file)) continue;
  const x = wav(await (await fetch('/__eval/audio/' + m.file)).arrayBuffer());
  audioSec += x.length / 16000;
  const r = x.length > 16000 * 60 ? await stream(x, m.file) : await ask(m.file, { type: 'clip', id: m.file, samples: x });
  const head = new Uint32Array([r.n]);
  await fetch('/__eval/emb/' + encodeURIComponent(m.file), { method: 'POST', body: new Blob([head, r.ends, r.embs]) });
  if (i % 50 === 0) console.log(i + '/' + manifest.length);
}
window.__done = { audioSec, ms: performance.now() - t0 };
</script>`;

export async function embed(OUT, ROOT) {
  const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
  const EMB = path.join(OUT, 'emb');
  fs.mkdirSync(EMB, { recursive: true });
  const PUBLIC = path.join(ROOT, 'public');
  const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.html': 'text/html' };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = decodeURIComponent(u.pathname);
    if (p === '/__eval/' || p === '/__eval/index.html') return res.writeHead(200, { 'content-type': 'text/html' }), res.end(PAGE);
    if (p === '/__eval/manifest.json') return res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(manifest));
    if (p === '/__eval/done') return res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(fs.readdirSync(EMB).map((f) => f.replace(/\.bin$/, ''))));
    if (p.startsWith('/__eval/emb/') && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        fs.writeFileSync(path.join(EMB, `${path.basename(p.slice(12))}.bin`), Buffer.concat(chunks));
        res.end('ok');
      });
      return;
    }
    const file = p.startsWith('/__eval/audio/') ? path.join(OUT, 'audio', path.basename(p)) : path.join(PUBLIC, path.normalize(p));
    if (!file.startsWith(OUT) && !file.startsWith(PUBLIC)) return res.writeHead(403), res.end();
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404), res.end();
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await browser.newPage();
    page.on('console', (m) => console.log('  page:', m.text()));
    page.on('pageerror', (e) => console.log('  page error:', e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/__eval/`);
    await page.waitForFunction(() => window.__done, { timeout: 0, polling: 1000 });
    const d = await page.evaluate(() => window.__done);
    if (d.audioSec) console.log(`embedded ${(d.audioSec / 60).toFixed(1)} min of audio in ${(d.ms / 1000).toFixed(1)} s (${((d.ms / 1000 / d.audioSec) * 100).toFixed(2)}% of real time)`);
  } finally {
    await browser.close();
    server.close();
  }
}

export function loadEmb(OUT, file) {
  const b = fs.readFileSync(path.join(OUT, 'emb', `${file}.bin`));
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const n = new Uint32Array(ab, 0, 1)[0];
  const ends = new Float64Array(ab.slice(4, 4 + n * 8));
  const embs = new Float32Array(ab.slice(4 + n * 8, 4 + n * 8 + n * 96 * 4));
  return { n, ends, embs };
}

// ---------- score ----------
// Per speaker: learn from takes 0-4 exactly as the app would, then count wake-ups on the other takes (at normal
// speed, 12% slower and faster, and in noise at 10 dB SNR), on look-alike phrases by the same speaker, on long
// stretches of ordinary talk by everyone, and on room noise.
export async function score(OUT, ROOT, helpers) {
  globalThis.document ??= { addEventListener() {}, visibilityState: 'visible', querySelector: () => null };
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  const { Wake, thresholdFor, dtw } = await import(path.join(ROOT, 'public/js/wake.js'));
  const W = await import(path.join(ROOT, 'public/js/senses/wake-embed.js'));
  const { readWav } = helpers; // passed in: importing wake-eval.mjs from here would wait on its own top-level await
  const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
  const audio = (m) => readWav(path.join(OUT, 'audio', m.file)).samples;

  // the app's own front end: voice activity + MFCC segments, with their sample positions
  const segCache = new Map();
  function segments(m) {
    if (segCache.has(m.file)) return segCache.get(m.file);
    const w = new Wake({}, () => {});
    const segs = [];
    w.training = (feats, info) => segs.push({ feats, ...info });
    const x = audio(m);
    for (let i = 0; i + 160 <= x.length; i += 160) w.push(x.subarray(i, i + 160));
    w.push(new Float32Array(SR * 0.4)); // let the last segment close
    segCache.set(m.file, segs);
    return segs;
  }
  const take = (m) => segments(m).filter((s) => s.feats.length >= 30 && s.feats.length <= 220).sort((a, b) => b.feats.length - a.feats.length)[0];

  // old matcher on one recording: number of wake-ups (4 s cool-down, as in the app)
  function dtwFires(model, m) {
    let fires = 0;
    let cool = -Infinity;
    for (const s of segments(m)) {
      if (s.end < cool) continue;
      const d = Math.min(...model.feats.map((t) => dtw(t, s.feats)));
      if (d <= model.thr) {
        fires++;
        cool = s.end + 4 * SR;
      }
    }
    return fires;
  }
  // new detector on one recording, step by step as in the app
  function embFires(model, m) {
    const e = loadEmb(OUT, m.file);
    const det = new W.EmbedDetector(model);
    let fires = 0;
    for (let i = 0; i < e.n; i++) if (det.push(e.embs.subarray(i * 96, (i + 1) * 96), e.ends[i], (e.ends[i] / SR) * 1000).fired) fires++;
    return fires;
  }

  const room = manifest.find((m) => m.kind === 'noise');
  const roomNeg = (() => {
    const e = loadEmb(OUT, room.file);
    const n = Math.min(e.n, 190); // about 15 s of the room, as heard between takes
    return { embs: e.embs.slice(0, n * 96) };
  })();
  const variants = {
    'old: MFCC + DTW, 3 takes': (takes) => ({ kind: 'dtw', model: { feats: takes.slice(0, 3).map((t) => t.seg.feats), thr: thresholdFor(takes.slice(0, 3).map((t) => t.seg.feats)) } }),
    'old: MFCC + DTW, 5 takes': (takes) => ({ kind: 'dtw', model: { feats: takes.map((t) => t.seg.feats), thr: thresholdFor(takes.map((t) => t.seg.feats)) } }),
    'new: embeddings, 3 takes': (takes) => ({ kind: 'emb', model: W.enroll(takes.slice(0, 3).map((t) => t.item)) }),
    'new: embeddings, 5 takes': (takes) => ({ kind: 'emb', model: W.enroll(takes.map((t) => t.item)) }),
    // as the app does it: five takes, a noisy copy of each, the room and the takes backwards as negatives
    'new: 5 takes + noisy copies + negatives (shipped)': (takes, speaker) => ({
      kind: 'emb',
      model: W.enroll(
        takes.map((t) => ({ ...t.item, noisy: t.noisy })),
        [roomNeg, ...manifest.filter((m) => m.kind === 'rev' && m.speaker === speaker).map((m) => loadEmb(OUT, m.file))],
      ),
    }),
  };

  const speakers = [...new Set(manifest.filter((m) => m.kind === 'pos').map((m) => m.speaker))];
  const talk = manifest.filter((m) => m.kind === 'neg');
  const hours = (ms) => ms.reduce((a, m) => a + m.sec, 0) / 3600;
  const results = {};
  for (const [name, make] of Object.entries(variants)) {
    const R = (results[name] = { pos: {}, posN: {}, talk: {}, conf: {}, confN: {}, short: [0, 0], noise: 0, models: { gemini: 0, say: 0 }, thr: [] });
    for (const sp of speakers) {
      const src = sp.startsWith('g-') ? 'gemini' : 'say';
      const enrollClips = manifest.filter((m) => m.kind === 'pos' && m.speaker === sp && m.role === 'enroll').sort((a, b) => a.take - b.take);
      if (enrollClips.length < 5) continue;
      const takes = enrollClips.map((m) => {
        const seg = take(m);
        const e = loadEmb(OUT, m.file);
        const nf = manifest.find((x) => x.kind === 'noisy' && x.speaker === sp && x.take === m.take);
        const noisy = nf && { ...loadEmb(OUT, nf.file), start: seg?.start, end: seg?.end };
        return seg && { seg, item: { embs: e.embs, ends: e.ends, start: seg.start, end: seg.end }, noisy };
      });
      if (takes.some((t) => !t)) {
        console.log(`  ${sp}: a take was not found by the voice detector; skipped`);
        continue;
      }
      let built;
      try {
        built = make(takes, sp);
        if (built.kind === 'dtw' && !built.model.thr) throw new Error('no threshold');
      } catch (e) {
        console.log(`  ${name} / ${sp}: ${e.message}`);
        continue;
      }
      R.models[src]++;
      R.thr.push(built.model.thr);
      const fires = (m) => (built.kind === 'dtw' ? dtwFires(built.model, m) : embFires(built.model, m));
      for (const m of manifest.filter((x) => x.kind === 'pos' && x.speaker === sp && x.role === 'test')) {
        // take 6 is "Hey there, Ignacious!": an extra word in the middle, reported on its own
        const cond = m.take === 6 ? 'there' : m.noise ? `noise:${m.noise}` : m.speed === 1 ? 'clean' : 'speed';
        const key = `${src}|${cond}`;
        R.posN[key] = (R.posN[key] || 0) + 1;
        R.pos[key] = (R.pos[key] || 0) + (fires(m) ? 1 : 0);
      }
      for (const m of manifest.filter((x) => x.kind === 'conf' && x.speaker === sp)) {
        R.confN[m.text] = (R.confN[m.text] || 0) + 1;
        R.conf[m.text] = (R.conf[m.text] || 0) + (fires(m) ? 1 : 0);
      }
      for (const m of manifest.filter((x) => x.kind === 'short' && x.speaker === sp)) {
        R.short[1]++;
        R.short[0] += fires(m) ? 1 : 0;
      }
      for (const m of talk) R.talk[m.src] = (R.talk[m.src] || 0) + fires(m);
      R.noise += fires(room);
    }
    process.stdout.write('.');
  }
  console.log();

  // ---------- report ----------
  const pct = (a, n) => (n ? `${((100 * a) / n).toFixed(0)}%` : 'n/a');
  const frr = (R, src, cond) => {
    const keys = Object.keys(R.posN).filter((k) => (!src || k.startsWith(`${src}|`)) && (cond ? k.endsWith(`|${cond}`) || (cond === 'noise' && k.includes('|noise')) : !k.endsWith('|there')));
    const n = keys.reduce((a, k) => a + R.posN[k], 0);
    const ok = keys.reduce((a, k) => a + R.pos[k], 0);
    return pct(n - ok, n);
  };
  const models = (R) => R.models.gemini + R.models.say;
  const talkH = Object.fromEntries(talk.map((m) => [m.src, hours([m])]));
  const fah = (R, src) => (src ? R.talk[src] / (talkH[src] * models(R)) : (R.talk.gemini + R.talk.say) / ((talkH.gemini + talkH.say) * models(R))).toFixed(2);
  const hard = ['Hey Ignatius!', 'Ignacious.'];
  const confRate = (R, which) => {
    const keys = Object.keys(R.confN).filter((k) => (which === 'hard' ? hard.includes(k) : !hard.includes(k)));
    return pct(keys.reduce((a, k) => a + R.conf[k], 0), keys.reduce((a, k) => a + R.confN[k], 0));
  };
  const lines = [];
  lines.push(`Speakers: ${speakers.length} (${speakers.filter((s) => s.startsWith('g-')).length} Gemini TTS voices, ${speakers.filter((s) => s.startsWith('s-')).length} macOS voices); each learns from takes 1-5 of its own voice.`);
  lines.push(`Talk: ${talkH.gemini?.toFixed(2)} h Gemini voices + ${talkH.say?.toFixed(2)} h macOS voices; room noise ${hours([room]).toFixed(2)} h. False accepts are per hour of audio, averaged over all speaker models.`);
  lines.push('');
  lines.push('| Matcher | False rejects: clean | ±12% speed | noise 10 dB | all, Gemini voices only | "Hey there, Ignacious!" | False accepts / h of talk | Gemini talk | macOS talk | room noise / h | Look-alikes accepted | "Ignatius" / "Ignacious." alone | other short lines |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const [name, R] of Object.entries(results)) {
    lines.push(`| ${name} | ${frr(R, null, 'clean')} | ${frr(R, null, 'speed')} | ${frr(R, null, 'noise')} | ${frr(R, 'gemini')} | ${frr(R, null, 'there')} | ${fah(R)} | ${fah(R, 'gemini')} | ${fah(R, 'say')} | ${(R.noise / (hours([room]) * models(R))).toFixed(2)} | ${confRate(R, 'easy')} | ${confRate(R, 'hard')} | ${pct(R.short[0], R.short[1])} |`);
  }
  lines.push('');
  lines.push('Look-alikes, accepted by the same speaker\'s model:');
  const texts = [...new Set(manifest.filter((m) => m.kind === 'conf').map((m) => m.text))];
  lines.push(`| Phrase | ${Object.keys(results).join(' | ')} |`);
  lines.push(`|---|${Object.keys(results).map(() => '---').join('|')}|`);
  for (const t of texts) lines.push(`| ${t} | ${Object.values(results).map((R) => pct(R.conf[t] || 0, R.confN[t] || 0)).join(' | ')} |`);
  const report = lines.join('\n');
  console.log(report);
  fs.writeFileSync(path.join(OUT, 'report.md'), `${report}\n`);
}
