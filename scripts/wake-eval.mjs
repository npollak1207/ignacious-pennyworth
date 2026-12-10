#!/usr/bin/env node
// Measures the "Hey Ignacious" matchers on the same audio: the original MFCC + DTW matcher and the speech-embedding
// detector (openWakeWord feature models). Nothing here runs in the app.
//
//   node --env-file=.env scripts/wake-eval.mjs gen   [--out DIR] [--budget 0.8]   test audio (Gemini TTS + macOS `say`)
//   node scripts/wake-eval.mjs embed [--out DIR]     speech embeddings of every clip, in headless Chrome (same worker as the app)
//   node scripts/wake-eval.mjs score [--out DIR]     false rejects / false accepts per hour for both matchers
//
// DIR defaults to $TMPDIR/ignacious-wake-eval (keep it out of data/, which is backed up every day). Gemini TTS is
// sent only the words (it reads style prompts out loud); voices and speeds vary instead. Spend is estimated from
// token counts and capped by --budget (US$).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WAKE, CONFUSABLE, PASSAGES, FILLERS } from './wake-eval-texts.mjs';
import { withNoise, OPTS as EMB_OPTS } from '../public/js/senses/wake-embed.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i > 0 ? args[i + 1] : d;
};
const OUT = path.resolve(opt('out', path.join(os.tmpdir(), 'ignacious-wake-eval')));
const AUDIO = path.join(OUT, 'audio');
const EMB = path.join(OUT, 'emb');
const SR = 16000;

// ---------- wav + dsp helpers ----------
export function writeWav(file, f32, rate = SR) {
  const b = Buffer.alloc(44 + f32.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + f32.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(f32.length * 2, 40);
  for (let i = 0; i < f32.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767))), 44 + i * 2);
  fs.writeFileSync(file, b);
}
export function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12;
  let rate = SR;
  let bits = 16;
  let ch = 1;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const len = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = b.readUInt16LE(off + 10);
      rate = b.readUInt32LE(off + 12);
      bits = b.readUInt16LE(off + 22);
    } else if (id === 'data') {
      if (bits !== 16) throw new Error(`${file}: ${bits}-bit audio`);
      const n = Math.floor(Math.min(len, b.length - off - 8) / 2 / ch);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(off + 8 + i * 2 * ch) / 32768;
      return { rate, samples: out };
    }
    off += 8 + len + (len & 1);
  }
  throw new Error(`${file}: no data chunk`);
}
// Band-limited resampling (windowed sinc). factor > 1 makes it faster (and higher), like a tape.
export function resample(x, from, to) {
  const ratio = from / to;
  const n = Math.floor(x.length / ratio);
  const out = new Float32Array(n);
  const cut = Math.min(1, 1 / ratio) * 0.92;
  const W = 16;
  for (let i = 0; i < n; i++) {
    const c = i * ratio;
    const k0 = Math.floor(c);
    let s = 0;
    let ws = 0;
    for (let k = k0 - W + 1; k <= k0 + W; k++) {
      if (k < 0 || k >= x.length) continue;
      const t = c - k;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * cut * t) / (Math.PI * cut * t);
      const win = 0.5 + 0.5 * Math.cos((Math.PI * t) / W);
      const w = cut * sinc * win;
      s += x[k] * w;
      ws += w;
    }
    out[i] = ws ? (s / ws) * Math.min(1, ws / cut) : 0;
  }
  return out;
}
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function pink(n, seed) {
  const r = rng(seed);
  const out = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return out;
}
function brown(n, seed) {
  const r = rng(seed);
  const out = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y = (y + 0.02 * (r() * 2 - 1)) / 1.02;
    out[i] = y * 3.5;
  }
  return out;
}
const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / Math.max(1, x.length));
// Speech level from its loud part only (so padding does not count).
function speechRms(x) {
  const fr = [];
  for (let i = 0; i + 400 <= x.length; i += 400) fr.push(rms(x.subarray(i, i + 400)));
  fr.sort((a, b) => b - a);
  const top = fr.slice(0, Math.max(1, Math.floor(fr.length * 0.5)));
  return Math.sqrt(top.reduce((a, v) => a + v * v, 0) / top.length);
}
function mix(speech, noise, snrDb, seed) {
  const out = new Float32Array(speech.length);
  const off = Math.floor(rng(seed)() * Math.max(1, noise.length - speech.length));
  const g = speechRms(speech) / (rms(noise.subarray(off, off + speech.length)) * 10 ** (snrDb / 20) + 1e-9);
  for (let i = 0; i < speech.length; i++) out[i] = speech[i] + noise[(off + i) % noise.length] * g;
  return out;
}
function normalize(x, peak = 0.5) {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  return m ? x.map((v) => (v / m) * peak) : x;
}
function pad(x, before, after, seed) {
  const r = rng(seed);
  const out = new Float32Array(x.length + Math.round(before * SR) + Math.round(after * SR));
  for (let i = 0; i < out.length; i++) out[i] = (r() - 0.5) * 0.0015;
  out.set(x, Math.round(before * SR));
  return out;
}
// Trims leading/trailing silence to 50 ms.
function trim(x) {
  let a = 0;
  let b = x.length;
  while (a < b && Math.abs(x[a]) < 0.01) a++;
  while (b > a && Math.abs(x[b - 1]) < 0.01) b--;
  return x.slice(Math.max(0, a - 800), Math.min(x.length, b + 800));
}

// Cuts a recording of a list into exactly n pieces at its longest pauses (null if it does not come out even).
function splitAtPauses(x, n) {
  const fr = [];
  for (let i = 0; i + 160 <= x.length; i += 160) fr.push(20 * Math.log10(rms(x.subarray(i, i + 160)) + 1e-9));
  const peak = Math.max(...fr);
  const quiet = fr.map((d) => d < peak - 38);
  const gaps = [];
  for (let i = 0; i < quiet.length; ) {
    if (!quiet[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < quiet.length && quiet[j]) j++;
    if (i > 0 && j < quiet.length) gaps.push({ mid: Math.floor((i + j) / 2), len: j - i });
    i = j;
  }
  if (gaps.length < n - 1) return null;
  const cuts = gaps.sort((a, b) => b.len - a.len).slice(0, n - 1).map((g) => g.mid * 160).sort((a, b) => a - b);
  const edges = [0, ...cuts, x.length];
  const parts = edges.slice(1).map((e, i) => trim(x.slice(edges[i], e)));
  return parts.every((p) => p.length > SR * 0.25 && p.length < SR * 3) ? parts : null;
}

// ---------- gen ----------
const GEMINI_VOICES = ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Despina'];
const SAY_VOICES = ['Samantha', 'Daniel', 'Karen', 'Moira', 'Rishi', 'Tara', 'Flo (English (US))', 'Shelley (English (UK))', 'Sandy (English (US))', 'Reed (English (UK))', 'Eddy (English (US))', 'Grandma (English (US))', 'Rocko (English (UK))', 'Kathy', 'Fred', 'Ralph'];
const PRICE = { in: 0.5, out: 10 }; // US$ per million tokens, as in server/config.js

async function gen() {
  fs.mkdirSync(AUDIO, { recursive: true });
  const raw = path.join(OUT, 'raw');
  fs.mkdirSync(raw, { recursive: true });
  const budget = +opt('budget', 0.8);
  // Not the bear's own TTS model by default: test audio must never eat into the quota his voice lives on.
  const MODEL = opt('model', 'gemini-2.5-flash-preview-tts');
  const maxRequests = +opt('max-requests', 40);
  const spendFile = path.join(OUT, 'spend.json');
  const spend = fs.existsSync(spendFile) ? JSON.parse(fs.readFileSync(spendFile, 'utf8')) : { in: 0, out: 0, requests: 0, usd: 0 };
  spend.byModel ??= {};
  const { GoogleGenAI } = await import('@google/genai');
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set (run with --env-file=.env)');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: 'v1beta' } });

  // TTS models allow about 10 requests a minute per project: stay near 5, and give up on a daily limit.
  let nextAt = 0;
  let calls = 0;
  let stopped = false;
  const pace = async () => {
    const wait = nextAt - Date.now();
    nextAt = Math.max(Date.now(), nextAt) + 12000;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  };
  async function tts(text, voice, file) {
    if (fs.existsSync(file)) return true;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (stopped || spend.usd >= budget || calls >= maxRequests) return false;
      try {
        await pace();
        calls++;
        spend.byModel[MODEL] = (spend.byModel[MODEL] || 0) + 1;
        const resp = await ai.models.generateContent({
          model: MODEL,
          contents: [{ role: 'user', parts: [{ text }] }],
          config: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
        });
        const u = resp.usageMetadata || {};
        spend.in += u.promptTokenCount || 0;
        spend.out += (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
        spend.requests++;
        spend.usd = (spend.in * PRICE.in + spend.out * PRICE.out) / 1e6;
        fs.writeFileSync(spendFile, JSON.stringify(spend, null, 1));
        const part = resp.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
        if (!part) throw new Error('no audio');
        const rate = +(/rate=(\d+)/.exec(part.inlineData.mimeType)?.[1] || 24000);
        const pcm = Buffer.from(part.inlineData.data, 'base64');
        const f = new Float32Array(pcm.length >> 1);
        for (let i = 0; i < f.length; i++) f[i] = pcm.readInt16LE(i * 2) / 32768;
        writeWav(file, resample(f, rate, SR));
        return true;
      } catch (e) {
        fs.writeFileSync(spendFile, JSON.stringify(spend, null, 1));
        const msg = String(e?.message || e);
        if (/per day|PerDay/i.test(msg)) {
          console.log('  daily quota reached: stopping');
          stopped = true;
          return false;
        }
        if (/"code":\s*400/.test(msg)) {
          console.log(`  refused ${voice} "${text.slice(0, 30)}": ${msg.slice(0, 120)}`);
          return false;
        }
        const after = +(/retry in ([\d.]+)s/i.exec(msg)?.[1] || 0);
        const wait = after ? after * 1000 + 1000 : /429|RESOURCE|quota/i.test(msg) ? 30000 : 3000 * (attempt + 1);
        console.log(`  retry ${voice} "${text.slice(0, 30)}" in ${Math.round(wait / 1000)} s: ${/quota/i.test(msg) ? 'rate limit' : msg.slice(0, 100)}`);
        nextAt = Date.now() + wait;
      }
    }
    return false;
  }
  // Several lines in one request, cut apart at the pauses: one call instead of many.
  async function ttsList(lines, voice, files, batchFile) {
    const missing = lines.map((t, i) => [t, files[i]]).filter(([, f]) => !fs.existsSync(f));
    if (!missing.length) return;
    if (!(await tts(missing.map(([t]) => t).join('\n\n… '), voice, batchFile))) return;
    const parts = splitAtPauses(readWav(batchFile).samples, missing.length);
    if (parts) parts.forEach((p, i) => writeWav(missing[i][1], p));
    else console.log(`  ${voice}: could not cut ${path.basename(batchFile)} apart`);
  }
  function say(text, voice, rate, file) {
    if (fs.existsSync(file)) return true;
    try {
      execFileSync('say', ['-v', voice, '-r', String(rate), '-o', file, '--file-format=WAVE', `--data-format=LEI16@${SR}`, text]);
      return true;
    } catch {
      return false;
    }
  }
  const pool = async (jobs, n) => {
    let i = 0;
    await Promise.all(Array.from({ length: n }, async () => {
      while (i < jobs.length) await jobs[i++]();
    }));
  };

  // 1) Gemini: per voice the phrase eight times, the look-alikes once, and two passages of ordinary talk, as lists
  //    cut apart at the pauses (a list of only the phrase gets read once, so it alternates with other short lines,
  //    which become extra look-alikes). Clips made earlier are reused.
  const jobs = [];
  GEMINI_VOICES.forEach((v, vi) => {
    const wakeFiles = WAKE.map((_, i) => path.join(raw, `g-${v}-wake${i}.wav`));
    if (!wakeFiles.some((f) => fs.existsSync(f))) {
      jobs.push(async () => {
        const lines = WAKE.flatMap((t, i) => [t, FILLERS[i]]);
        const files = WAKE.flatMap((_, i) => [wakeFiles[i], path.join(raw, `g-${v}-fill${i}.wav`)]);
        await ttsList(lines, v, files, path.join(raw, `g-${v}-wakebatch.wav`));
      });
    }
    jobs.push(() => ttsList(CONFUSABLE, v, CONFUSABLE.map((_, i) => path.join(raw, `g-${v}-conf${i}.wav`)), path.join(raw, `g-${v}-confbatch.wav`)));
    if (!fs.readdirSync(raw).some((f) => f.startsWith(`g-${v}-pass`))) {
      const p = (vi * 3) % PASSAGES.length;
      const q = (p + 1) % PASSAGES.length;
      jobs.push(() => tts(`${PASSAGES[p]}\n\n${PASSAGES[q]}`, v, path.join(raw, `g-${v}-pass${p}+${q}.wav`)));
    }
  });
  console.log(`${MODEL}: at most ${maxRequests} requests (budget $${budget})`);
  await pool(jobs, 1);
  console.log(`gemini spend so far: ~$${spend.usd.toFixed(3)} (${spend.requests} requests, ${spend.in} in / ${spend.out} out tokens; ${calls} calls to ${MODEL} in this run)`);

  // 2) macOS voices: the phrase too (a second group of speakers), and every passage in twelve voices.
  SAY_VOICES.slice(0, 8).forEach((v, vi) => {
    WAKE.forEach((t, i) => say(t, v, 170 + ((i * 13) % 40), path.join(raw, `s-${vi}-wake${i}.wav`)));
    CONFUSABLE.forEach((t, i) => say(t, v, 180, path.join(raw, `s-${vi}-conf${i}.wav`)));
  });
  PASSAGES.forEach((t, p) => {
    for (let k = 0; k < 12; k++) {
      const vi = (p * 4 + k) % SAY_VOICES.length;
      say(t, SAY_VOICES[vi], 165 + ((p * 7 + k * 11) % 50), path.join(raw, `s-${vi}-pass${p}-${k}.wav`));
    }
  });

  // 3) Final clips: phrases trimmed and padded like a take; the test takes also at 0.88x / 1.12x speed and in noise.
  const babbleSrc = fs.readdirSync(raw).filter((f) => f.includes('-pass')).slice(0, 6).map((f) => readWav(path.join(raw, f)).samples);
  const babbleLen = SR * 60;
  const babble = new Float32Array(babbleLen);
  for (const s of babbleSrc) for (let i = 0; i < babbleLen; i++) babble[i] += (s[i % s.length] || 0) / babbleSrc.length;
  const noises = { pink: pink(SR * 60, 7), babble };
  const manifest = [];
  const speakers = [...GEMINI_VOICES.map((v) => ({ id: `g-${v}`, src: 'gemini' })), ...SAY_VOICES.slice(0, 8).map((v, i) => ({ id: `s-${i}`, src: 'say', name: v }))];
  for (const sp of speakers) {
    WAKE.forEach((_, i) => {
      const f = path.join(raw, `${sp.id}-wake${i}.wav`);
      if (!fs.existsSync(f)) return;
      const x = normalize(trim(readWav(f).samples), 0.5);
      const role = i < 5 ? 'enroll' : 'test';
      const variants = role === 'enroll' ? [[1, null]] : [[1, null], [0.88, null], [1.12, null], [1, 'pink'], [1, 'babble']];
      for (const [speed, noise] of variants) {
        let y = speed === 1 ? x : resample(x, SR * speed, SR);
        y = pad(y, 0.9, 0.9, i * 31 + speed * 100);
        if (noise) y = mix(y, noises[noise], 10, i * 7 + 3);
        const name = `${sp.id}-wake${i}-${speed}${noise ? `-${noise}` : ''}.wav`;
        writeWav(path.join(AUDIO, name), y);
        manifest.push({ file: name, kind: 'pos', role, speaker: sp.id, src: sp.src, take: i, speed, noise: noise || null, sec: y.length / SR });
        // the copy the app makes of each take it learns from: quiet pink noise under it
        if (role === 'enroll') {
          const nn = `${sp.id}-wake${i}-noisy.wav`;
          writeWav(path.join(AUDIO, nn), withNoise(y, EMB_OPTS.noiseDb, i + 1));
          manifest.push({ file: nn, kind: 'noisy', speaker: sp.id, src: sp.src, take: i, sec: y.length / SR });
        }
      }
      // what the app also learns from: the take played backwards (her voice, but not the words)
      if (role === 'enroll') {
        const name = `${sp.id}-wake${i}-rev.wav`;
        writeWav(path.join(AUDIO, name), pad(x, 0.3, 0.25, i).reverse());
        manifest.push({ file: name, kind: 'rev', speaker: sp.id, src: sp.src, take: i, sec: (x.length + 0.55 * SR) / SR });
      }
    });
    CONFUSABLE.forEach((t, i) => {
      const f = path.join(raw, `${sp.id}-conf${i}.wav`);
      if (!fs.existsSync(f)) return;
      const y = pad(normalize(trim(readWav(f).samples), 0.5), 0.9, 0.9, 900 + i);
      const name = `${sp.id}-conf${i}.wav`;
      writeWav(path.join(AUDIO, name), y);
      manifest.push({ file: name, kind: 'conf', speaker: sp.id, src: sp.src, text: t, sec: y.length / SR });
    });
    FILLERS.forEach((t, i) => {
      const f = path.join(raw, `${sp.id}-fill${i}.wav`);
      if (!fs.existsSync(f)) return;
      const y = pad(normalize(trim(readWav(f).samples), 0.5), 0.9, 0.9, 950 + i);
      const name = `${sp.id}-fill${i}.wav`;
      writeWav(path.join(AUDIO, name), y);
      manifest.push({ file: name, kind: 'short', speaker: sp.id, src: sp.src, text: t, sec: y.length / SR });
    });
  }
  // Long-form talk: every passage joined into one stream per source, with natural pauses between them.
  for (const src of ['g', 's']) {
    const parts = fs.readdirSync(raw).filter((f) => f.startsWith(`${src}-`) && f.includes('-pass')).sort();
    const chunks = parts.map((f, i) => pad(normalize(trim(readWav(path.join(raw, f)).samples), 0.2 + 0.3 * rng(i + 5)()), 0.3, 0.6, i));
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(total);
    let o = 0;
    for (const c of chunks) {
      all.set(c, o);
      o += c.length;
    }
    const name = `talk-${src === 'g' ? 'gemini' : 'say'}.wav`;
    writeWav(path.join(AUDIO, name), all);
    manifest.push({ file: name, kind: 'neg', src: src === 'g' ? 'gemini' : 'say', sec: all.length / SR, passages: parts.length });
  }
  // Room noise without speech: pink, brown and a fan-like hum with knocks.
  {
    const n = SR * 600;
    const p = pink(n, 11);
    const b = brown(n, 12);
    const r = rng(13);
    const room = new Float32Array(n);
    for (let i = 0; i < n; i++) room[i] = 0.05 * p[i] + 0.04 * b[i] + 0.01 * Math.sin((2 * Math.PI * 120 * i) / SR);
    for (let k = 0; k < 120; k++) {
      const at = Math.floor(r() * (n - 4000));
      for (let i = 0; i < 1600; i++) room[at + i] += (r() - 0.5) * 0.4 * Math.exp(-i / 200);
    }
    writeWav(path.join(AUDIO, 'noise-room.wav'), room);
    manifest.push({ file: 'noise-room.wav', kind: 'noise', sec: n / SR });
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
  const hrs = (k) => (manifest.filter((m) => m.kind === k).reduce((a, m) => a + m.sec, 0) / 3600).toFixed(2);
  console.log(`clips: ${manifest.filter((m) => m.kind === 'pos').length} phrase, ${manifest.filter((m) => m.kind === 'conf').length} look-alike; talk ${hrs('neg')} h; noise ${hrs('noise')} h`);
  console.log(`gemini spend: ~$${spend.usd.toFixed(3)} (${spend.requests} requests)`);
}

const main = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!main) {
  // imported for its helpers
} else if (cmd === 'gen') await gen();
else if (cmd === 'embed') await (await import('./wake-eval-run.mjs')).embed(OUT, ROOT);
else if (cmd === 'score') await (await import('./wake-eval-run.mjs')).score(OUT, ROOT, { readWav });
else {
  console.log('usage: wake-eval.mjs gen|embed|score [--out DIR]');
  process.exit(1);
}
