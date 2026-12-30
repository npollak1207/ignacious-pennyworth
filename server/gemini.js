// Gemini client, spend tracking, and the small one-shot helpers (speech, embeddings, images, quick text).
import { GoogleGenAI, Modality } from '@google/genai';
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, today, log } from './util.js';
import { practising } from './modes.js';

if (!process.env.GEMINI_API_KEY) {
  console.error('\nGEMINI_API_KEY is not set. Put it in .env (GEMINI_API_KEY=...) and restart.\n');
}

// The Live API and speech config only exist on v1beta, so pin it for every call.
// GEMINI_BASE_URL: only for a test copy of him (selfwork.js), whose requests go through a gatekeeper on this computer
// that holds the real key, so the key never enters the sandbox.
export const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: 'v1beta', ...(process.env.GEMINI_BASE_URL ? { baseUrl: process.env.GEMINI_BASE_URL } : {}) } });
export { Modality };

// ---------- spend tracking ----------
const USAGE = dataPath('usage.json');
const listeners = new Set();

export function onUsage(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function priceOf(model) {
  const p = config().prices;
  return p[model] || p.default;
}

export function costOf(model, usage = {}) {
  const p = priceOf(model);
  const input = (usage.promptTokenCount || 0) + (usage.toolUsePromptTokenCount || 0);
  const output = (usage.candidatesTokenCount || usage.responseTokenCount || 0) + (usage.thoughtsTokenCount || 0);
  // Prompt tokens served from Gemini's cache are billed at a fraction of the input price (a quarter, to stay on
  // the safe side of Google's discount); they are already included in promptTokenCount.
  const cached = Math.min(input, usage.cachedContentTokenCount || 0);
  return ((input - cached) * p.in + cached * p.in * 0.25 + output * p.out) / 1e6;
}

export function record(kind, model, usage) {
  if (!usage) return 0;
  const usd = costOf(model, usage);
  const u = readJSON(USAGE, { days: {} });
  const d = today(config().timezone);
  const day = (u.days[d] ||= { usd: 0, calls: 0, byKind: {} });
  day.usd += usd;
  day.calls += 1;
  day.byKind[kind] = (day.byKind[kind] || 0) + usd;
  // keep ~60 days
  const keys = Object.keys(u.days).sort();
  while (keys.length > 60) delete u.days[keys.shift()];
  writeJSON(USAGE, u);
  for (const fn of listeners) fn(spendToday());
  return usd;
}

// Something priced per item rather than per token (a song, a video): its cost in dollars, counted like the rest.
export function recordUsd(kind, usd) {
  usd = Math.max(0, +usd || 0);
  const u = readJSON(USAGE, { days: {} });
  const d = today(config().timezone);
  const day = (u.days[d] ||= { usd: 0, calls: 0, byKind: {} });
  day.usd += usd;
  day.calls += 1;
  day.byKind[kind] = (day.byKind[kind] || 0) + usd;
  writeJSON(USAGE, u);
  for (const fn of listeners) fn(spendToday());
  return usd;
}

export function spendToday() {
  const u = readJSON(USAGE, { days: {} });
  const d = u.days[today(config().timezone)] || { usd: 0, calls: 0, byKind: {} };
  const cap = config().budget.dailyUsd;
  return { ...d, cap, left: Math.max(0, cap - d.usd), sleepy: d.usd >= cap };
}

export function usageHistory() {
  return readJSON(USAGE, { days: {} }).days;
}

export class BudgetError extends Error {
  constructor(msg = 'The daily budget is used up') {
    super(msg);
    this.code = 'BUDGET';
  }
}

export function assertBudget(extra = 0) {
  const s = spendToday();
  if (s.usd + extra >= s.cap) throw new BudgetError();
}

// ---------- one-shot helpers ----------

export function textOf(resp) {
  const parts = resp?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('');
}

export async function quickText({ prompt, system, model, maxOutputTokens = 800, kind = 'quick', json = false }) {
  assertBudget();
  model ||= config().models.fast;
  const resp = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      systemInstruction: system,
      maxOutputTokens,
      thinkingConfig: { thinkingLevel: 'LOW' },
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  });
  record(kind, model, resp.usageMetadata);
  return textOf(resp);
}

// Returns { mime, data(base64), sampleRate } of 16-bit PCM wrapped in a WAV.
const ttsCache = new Map();
let ttsCacheBytes = 0;
const TTS_CACHE_MAX = 48 * 1024 * 1024; // what is kept for saying again (bytes of base64): oldest go first
// When his own voice model has used its day, the next of these speaks (same voice name, but each model says it
// a little differently): the same generation first, as the nearest to his usual voice.
export const TTS_BACKUPS = ['gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
const ttsResting = new Map();
export const speechRestingUntil = (m) => ttsResting.get(m) || 0;
const ACCENT_NOTES = { 'en-GB': 'British English, soft Received Pronunciation from southern England, never American' };
// A plain "say this in a British accent:" prefix gets read out loud, and the language code alone is not
// enough (slangy lines come out American). Director's notes above a TRANSCRIPT heading are followed and never
// spoken, so the accent goes there.
//
// To sound like a person rather than someone reading lines, a whole reply is said in one go (sentence by
// sentence, the voice shifted between sentences and the pauses were awkward: an audio judge preferred the
// whole-reply recording 12 times out of 12), with the feeling of the moment (tone, from his mood) and what
// she just said, so the delivery fits it.
const TONES = {
  happy: 'warm, cheerful and unhurried, with a gentle smile in the voice',
  excited: 'bright, warm and genuinely excited, never rushed',
  love: 'soft, tender and deeply fond',
  sad: 'soft, gentle, unhurried and caring',
  curious: 'warmly curious and unhurried',
  thinking: 'thoughtful, gentle and unhurried',
  shy: 'soft, a little bashful and gentle',
  surprised: 'warmly and genuinely surprised',
  sleepy: 'sleepy, soft, slow and soothing',
  drowsy: 'soft, drowsy and unhurried',
  proud: 'quietly proud and warm',
  silly: 'playful, warm and cheeky, a gentle chuckle in the voice',
  focused: 'calm, gentle and unhurried',
};
const cleanHer = (s) => String(s || '').replace(/["\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
// (Telling the voice what he had just said, so a long reply's pieces flow on, made it say a piece and then start
// it again, 3 times in 4, quoted or not; with no note, 0 in 4. So each piece stands alone, and pieces are big.)
// scene/delivery: a different setting and direction for lines that are performed rather than chatted (the
// opening-night show, server/opening.js).
export function speechPrompt(text, cfg, { tone, her, scene, delivery } = {}) {
  // Practising a language with her: those words the way a native speaker says them.
  const lang = practising();
  const note = lang ? `say ${lang} the way a native speaker of it does, clearly and a little slowly for a learner; any English in ${ACCENT_NOTES[cfg.accent] ? 'a soft British accent' : 'his usual voice'}` : ACCENT_NOTES[cfg.accent];
  const feel = TONES[tone];
  const said = cleanHer(her);
  return [
    `# AUDIO PROFILE: ${cfg.bearName || 'a teddy bear'}, a small, warm-hearted teddy bear with a soft, gentle voice, talking with the person he loves most`,
    '## THE SCENE',
    scene || `An unhurried, cosy chat in a quiet room, face to face.${said ? ` She has just said to him: "${said}"` : ''}`,
    "## DIRECTOR'S NOTES",
    note ? `Accent: ${note}.` : '',
    delivery
      ? `Delivery: ${delivery} Say exactly the words of the transcript.`
      : 'Delivery: warm, soft, unhurried and deeply conversational, like a gentle teddy bear talking cozily to someone they love—never clipped, brisk or like an assistant reading lines. Keep the pace relaxed and natural; take small breath pauses at commas, dashes and between sentences, and let sentence endings settle softly instead of cutting off abruptly. Say exactly the words of the transcript.',
    feel ? `Feeling: ${feel}.` : '',
    '## TRANSCRIPT',
    text,
  ]
    .filter(Boolean)
    .join('\n');
}
const speechKey = (text, voice, cfg, o = {}) => `${voice}|${cfg.accent || ''}|${practising()}|${TONES[o.tone] ? o.tone : ''}|${cleanHer(o.her)}|${o.scene || ''}|${o.delivery || ''}|${text}`;
function keepSpeech(key, out) {
  if (out.data.length > TTS_CACHE_MAX / 4) return;
  const had = ttsCache.get(key);
  if (had) ttsCacheBytes -= had.data.length;
  ttsCache.delete(key);
  ttsCache.set(key, out);
  ttsCacheBytes += out.data.length;
  while (ttsCacheBytes > TTS_CACHE_MAX || ttsCache.size > 200) {
    const [k, v] = ttsCache.entries().next().value;
    ttsCache.delete(k);
    ttsCacheBytes -= v.data.length;
  }
}
// A quota (429) or a model that is gone (404) rests that speech model until Google says it resets. Without a
// time from Google: a per-minute limit (10 a minute on Tier 1) rests it a minute, a daily one an hour, a missing
// model a day. (Resting the quick models longer than needed sends him to the slow backup: 6 s before a word.)
export function restSpeech(m, e) {
  const msg = String(e?.message || e);
  if (!/429|quota|RESOURCE_EXHAUSTED|404|not found/i.test(msg)) return false;
  const told = /retryDelay"?:\s*"?(\d+)s/.exec(msg)?.[1];
  const wait = told ? +told + 2 : /404|not found/i.test(msg) ? 86400 : /per ?day|PerDay|daily/i.test(msg) ? 3600 : 65;
  ttsResting.set(m, Date.now() + Math.min(wait, 86400) * 1000);
  // and what the limit was (Google says it with a quota error), to know how many a day each model allows
  const limit = /quotaValue"?:\s*"?(\d+)/.exec(msg)?.[1];
  const per = /quota(?:Id|Metric)"?:\s*"?([\w./-]+)/.exec(msg)?.[1];
  log('speech model resting', m, wait < 120 ? `${wait} s` : `${Math.round(wait / 60)} min`, limit ? `(limit ${limit}${per ? ` ${per.split('/').pop()}` : ''})` : '');
  return true;
}

// tone: one of his moods (how the line should feel); her: what she just said (so the delivery fits it).
export async function speak(text, { voice, tone, her, scene, delivery } = {}) {
  assertBudget();
  const cfg = config();
  voice ||= cfg.voice;
  const key = speechKey(text, voice, cfg, { tone, her, scene, delivery });
  if (ttsCache.has(key)) return ttsCache.get(key);
  const model = cfg.models.tts;
  const prompt = speechPrompt(text, cfg, { tone, her, scene, delivery });
  // Each speech model has its own daily request quota (100 a day on some keys). When one is used up it rests
  // until Google says it resets, and the next one speaks instead, so his voice never just stops.
  let resp, used;
  for (const m of [...new Set([model, ...TTS_BACKUPS])]) {
    if ((ttsResting.get(m) || 0) > Date.now()) continue;
    try {
      resp = await ai.models.generateContent({
        model: m,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          responseModalities: ['AUDIO'],
          // The language code backs up the director's notes (en-GB = British).
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }, ...(cfg.accent && !practising() ? { languageCode: cfg.accent } : {}) },
        },
      });
      used = m;
      break;
    } catch (e) {
      if (!restSpeech(m, e)) throw e;
    }
  }
  if (!resp) throw new Error('Every speech model is resting (daily quota); try again later');
  record('tts', used, resp.usageMetadata);
  const part = resp.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
  if (!part) throw new Error('No audio came back');
  let { mimeType, data } = part.inlineData;
  // Some models return raw PCM ("audio/L16;rate=24000" or "audio/pcm"); wrap it so browsers can decode it.
  if (!/wav/i.test(mimeType)) {
    const rate = +(/rate=(\d+)/.exec(mimeType)?.[1] || 24000);
    data = pcmToWav(Buffer.from(data, 'base64'), rate).toString('base64');
    mimeType = 'audio/wav';
  }
  const out = { mime: mimeType, data };
  keepSpeech(key, out);
  return out;
}

// The same speech, streamed as it is made: the first sound comes in well under a second instead of after the
// whole sentence (about 3.5 s). onStart(rate) is called once, then onChunk(Buffer) with 16-bit mono PCM
// (always whole samples). A sentence said before comes from the cache at once. Throws when nothing could be
// said; once sound has started it never switches to another model halfway through a sentence.
export async function speakStream(text, { voice, tone, her, signal, onStart, onChunk } = {}) {
  assertBudget();
  const cfg = config();
  voice ||= cfg.voice;
  const key = speechKey(text, voice, cfg, { tone, her });
  const hit = ttsCache.get(key);
  if (hit && /wav/i.test(hit.mime)) {
    const wav = Buffer.from(hit.data, 'base64');
    onStart(wav.readUInt32LE(24));
    onChunk(wav.subarray(44));
    return;
  }
  const prompt = speechPrompt(text, cfg, { tone, her });
  for (const m of [...new Set([cfg.models.tts, ...TTS_BACKUPS])]) {
    if ((ttsResting.get(m) || 0) > Date.now()) continue;
    let started = false;
    let usage;
    let rate = 24000;
    let carry = null;
    const pcm = [];
    try {
      const stream = await ai.models.generateContentStream({
        model: m,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }, ...(cfg.accent && !practising() ? { languageCode: cfg.accent } : {}) },
          abortSignal: signal,
        },
      });
      for await (const ch of stream) {
        if (ch.usageMetadata) usage = ch.usageMetadata;
        const part = ch.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
        if (!part) continue;
        if (!started) {
          const mime = part.inlineData.mimeType || '';
          if (!/l16|pcm/i.test(mime)) throw Object.assign(new Error(`speech came back as ${mime}, not raw audio`), { notRaw: true });
          rate = +(/rate=(\d+)/.exec(mime)?.[1] || 24000);
          onStart(rate);
          started = true;
        }
        let b = Buffer.from(part.inlineData.data, 'base64');
        if (carry) b = Buffer.concat([carry, b]);
        carry = b.length % 2 ? b.subarray(b.length - 1) : null;
        if (carry) b = b.subarray(0, b.length - 1);
        if (!b.length) continue;
        pcm.push(b);
        onChunk(b);
      }
      if (!started) throw new Error('No audio came back');
      keepSpeech(key, { mime: 'audio/wav', data: pcmToWav(Buffer.concat(pcm), rate).toString('base64') });
      return;
    } catch (e) {
      if (started || signal?.aborted || e.notRaw || !restSpeech(m, e)) throw e;
    } finally {
      if (usage) record('tts', m, usage);
    }
  }
  throw new Error('Every speech model is resting (daily quota); try again later');
}

export function pcmToWav(pcm, rate = 24000, channels = 1) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export async function embed(texts, taskType = 'RETRIEVAL_DOCUMENT') {
  const model = config().models.embed;
  const list = Array.isArray(texts) ? texts : [texts];
  const resp = await ai.models.embedContent({
    model,
    contents: list,
    config: { taskType, outputDimensionality: 768 },
  });
  // Embedding calls carry no usage metadata; count them as a rough token estimate.
  const approxTokens = list.reduce((n, t) => n + Math.ceil(String(t).length / 4), 0);
  record('embed', model, { promptTokenCount: approxTokens });
  return resp.embeddings.map((e) => normalize(e.values));
}

function normalize(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => +(x / n).toFixed(6));
}

export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length && i < b.length; i++) s += a[i] * b[i];
  return s;
}

// Generates one picture. Returns { mime, data(base64) }.
// `images` are pictures to start from ({ mime, data } base64), for changing a picture instead of drawing anew.
// aspect: '1:1', '3:2', '16:9' … (the model chooses when left out)
export async function makeImage(prompt, { images = [], aspect } = {}) {
  assertBudget();
  const model = config().models.image;
  const resp = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: [...images.map((i) => ({ inlineData: { mimeType: i.mime, data: i.data } })), { text: prompt }] }],
    config: { responseModalities: ['IMAGE', 'TEXT'], ...(aspect ? { imageConfig: { aspectRatio: aspect } } : {}) },
  });
  record('image', model, resp.usageMetadata);
  const part = resp.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.mimeType?.startsWith('image/'));
  if (!part) throw new Error('The image model returned no picture');
  return { mime: part.inlineData.mimeType, data: part.inlineData.data };
}

// Google's answer when the account behind the key has run out of prepaid credit (a 402, or a live session
// closed with it): nothing works until someone tops it up, so it is said plainly and not retried.
export const outOfCredit = (m) => /prepayment credits? (are |is )?depleted|credits? (are |is )?(depleted|exhausted)|billing (is )?(not enabled|disabled)/i.test(String(m || ''));

export function describeError(e) {
  if (e?.code === 'BUDGET') return 'budget';
  const status = e?.status || e?.code;
  log('gemini error', status, String(e?.message || e).slice(0, 300));
  if (outOfCredit(e?.message || e) || status === 402) return 'credit';
  if (status === 429) return 'busy';
  return 'error';
}
