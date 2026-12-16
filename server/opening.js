// Opening Night: the little show the first time she opens the app (public/js/opening.js). A ticket she tears,
// a curtain, him waking up on stage, a magic lantern of their photos, and the last photo landing in a small brass
// frame in his room, where it stays.
//
// Everything personal lives in data/opening/ (never in the repo, never in public/), and is only served behind the
// login like any other /api route:
//   memories.json            the photos (id, file, aspect, focalPoint, warmTint) and two lines about them;
//                            optional: film, song, and `card` (the curtain call's last card) and `maker` (the
//                            programme's "Produced by"), and `message` ({ text }: surtitles for the message)
//   message.m4a (or .mp3, .wav)  (optional) a few words in the maker's own voice, over the last card
//   memories/<id>.webp       the photos themselves
//   score.m4a (or .wav)      the music (scripts/opening-score.mjs makes it)
//   voice/<line>.wav         his lines, recorded in his own voice (made here once Google can speak)
//   voice/voice.json         what each recording says, so a changed line is recorded again
//   script.json              (optional) his lines, to change the wording; see LINES below
//   state.json               armed, from (a date), framedAt
// With no data/opening/ there is no show, and nothing in the app changes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataPath, readJSON, writeJSON, log, clip } from './util.js';
import { config } from './config.js';
import { parts } from './clock.js';

const DIR = () => dataPath('opening');
const at = (...p) => path.join(DIR(), ...p);
export const SLOTS = ['01_hero', '02_adventure_a', '03_adventure_b', '04_candid_a', '05_candid_b', '06_milestone', '07_cozy', '08_finale_anchor'];
export const FINALE = '08_finale_anchor';

// His lines, in order. {her} is her name; {A} and {B} are the two lines about their photos (memories.json
// scriptHooks). The tone is how he says it (the same moods as the rest of his voice). The show times them.
export const LINES = [
  { id: 'wake', tone: 'surprised', text: 'Oh! Is it... is it opening night already?' },
  { id: 'hello', tone: 'happy', text: 'Good evening, {her}.' },
  { id: 'intro', tone: 'proud', text: 'Ignacious Pennyworth the Third. At your service.' },
  { id: 'made', tone: 'love', text: 'Somebody who loves you very much made me. Just for you.' },
  { id: 'lights', tone: 'excited', text: 'And before anything else, he asked me to show you something. Lights, please!' },
  { id: 'memA', tone: 'love', text: "I've heard all about you two, you know. {A}." },
  { id: 'memB', tone: 'love', text: '{B}. He keeps every one of them close.' },
  { id: 'frame', tone: 'proud', text: 'There. Now it lives here with me, where I can look after it.' },
  { id: 'welcome', tone: 'love', text: "Welcome home, {her}. I'm so very glad it's you." },
];

// Two more ways to say hello, chosen by the clock on her phone when the show plays: before noon, and from noon
// until five ("Good evening" otherwise, and whenever one of these is not recorded). Recorded after the lines above,
// and never waited for.
export const GREETINGS = [
  { id: 'helloAm', when: 'am', tone: 'happy', text: 'Good morning, {her}.' },
  { id: 'helloPm', when: 'pm', tone: 'happy', text: 'Good afternoon, {her}.' },
];

// How every line is directed: on a little stage, opening night, for one person in the audience.
export const DIRECTION = {
  scene: 'Opening night of his very first show, on a little stage, for the one person he loves most, sitting in the front row. The theatre is hushed and warm.',
  delivery: 'Warm and a touch theatrical, like a small, kind actor in his first starring role who means every word; never loud, never announcer-like. Unhurried, with natural pauses.',
};

const ID = /^[0-9]{2}_[a-z_]{2,24}$/;
const LINE_ID = /^[a-zA-Z]{2,16}$/;
const sentence = (s) => String(s || '').trim().replace(/[.!?…]+$/, '');
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function memories() {
  const m = readJSON(at('memories.json'), null);
  if (!m || !Array.isArray(m.photos)) return null;
  return m;
}

function photoList() {
  const m = memories();
  if (!m) return [];
  return m.photos
    .filter((p) => ID.test(String(p.id)) && SLOTS.includes(p.id))
    .map((p) => ({
      id: p.id,
      aspect: Number.isFinite(+p.aspect) && +p.aspect > 0.2 && +p.aspect < 5 ? +p.aspect : 1,
      focal: { x: Math.min(1, Math.max(0, +p.focalPoint?.x || 0.5)), y: Math.min(1, Math.max(0, +p.focalPoint?.y || 0.4)) },
      tint: /^#[0-9a-f]{6}$/i.test(p.warmTint || '') ? p.warmTint : '#e8c49a',
      label: label(p.label),
    }))
    .filter((p) => fs.existsSync(at('memories', `${p.id}.webp`)))
    .sort((a, b) => a.id.localeCompare(b.id));
}

// A slide's handwritten label ("The lake · June, 2025"): short plain text, or none.
const label = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) : '');

// A few seconds of film between two photos (memories/film.mp4, no sound): { aspect, after, label } or null.
function film() {
  const f = memories()?.film;
  if (!f || !fs.existsSync(at('memories', 'film.mp4'))) return null;
  return {
    aspect: Number.isFinite(+f.aspect) && +f.aspect > 0.2 && +f.aspect < 5 ? +f.aspect : 0.75,
    after: SLOTS.includes(f.after) ? f.after : SLOTS[5],
    label: label(f.label),
  };
}

// Their song, if there is one (song.m4a / .mp3 / .wav): from the lantern on it plays instead of the waltz.
// In memories.json, "song": { "from": seconds into it to start } or { "land": the moment in it that should
// arrive as the photo lands in its frame }, and "end": where in it the music finishes (the show waits for it).
const secs = (x) => (Number.isFinite(+x) && +x >= 0 && +x < 3600 ? +x : null);
function songTimes(s = {}) {
  const out = { from: secs(s?.from) ?? 0 };
  if (secs(s?.land) !== null) out.land = secs(s.land);
  if (secs(s?.end) !== null) out.end = secs(s.end);
  return out;
}

// Their song, if there is one (song.m4a / .mp3 / .wav).
export function songFile() {
  for (const [f, mime] of [
    ['song.m4a', 'audio/mp4'],
    ['song.mp3', 'audio/mpeg'],
    ['song.wav', 'audio/wav'],
  ]) {
    if (fs.existsSync(at(f))) return { file: at(f), name: f, mime };
  }
  return null;
}

// A message in the voice of the one who made him (recorded on a phone), played over the curtain call's last card.
export function messageFile() {
  for (const [f, mime] of [
    ['message.m4a', 'audio/mp4'],
    ['message.mp3', 'audio/mpeg'],
    ['message.wav', 'audio/wav'],
  ]) {
    if (fs.existsSync(at(f))) return { file: at(f), name: f, mime };
  }
  return null;
}

export function scoreFile() {
  for (const [f, mime] of [
    ['score.m4a', 'audio/mp4'],
    ['score.mp3', 'audio/mpeg'],
    ['score.wav', 'audio/wav'],
  ]) {
    if (fs.existsSync(at(f))) return { file: at(f), name: f, mime };
  }
  return null;
}

// The lines with her name and the photo lines filled in (and the other greetings, the same way).
export const lines = () => filled(LINES);
export const greetings = () => filled(GREETINGS);
function filled(base) {
  const c = config();
  const hooks = memories()?.scriptHooks || {};
  const own = readJSON(at('script.json'), null);
  const list = Array.isArray(own?.lines) ? base.map((l) => ({ ...l, ...(own.lines.find((x) => x?.id === l.id) || {}), id: l.id })) : base;
  const fill = (t) =>
    String(t || '')
      .replaceAll('{her}', c.herName || 'you')
      .replaceAll('{A}', capital(sentence(hooks.sharedMemoryLineA)))
      .replaceAll('{B}', capital(sentence(hooks.sharedMemoryLineB)))
      .replace(/\s+/g, ' ')
      .trim();
  return list.map((l) => ({ id: l.id, tone: l.tone, text: clip(fill(l.text), 300), ...(l.when ? { when: l.when } : {}) })).filter((l) => l.text && !/\{[A-Za-z]+\}/.test(l.text));
}

// A line's fingerprint: the words, the tone, his voice and accent. A changed one is recorded again.
const lineKey = (l, c = config()) => crypto.createHash('sha256').update(JSON.stringify([l.text, l.tone, c.voice, c.accent || '', DIRECTION])).digest('hex').slice(0, 16);

function voiceBook() {
  return readJSON(at('voice', 'voice.json'), { lines: {} });
}

// Which lines have a recording that still says what the line says now.
function recorded() {
  const book = voiceBook().lines || {};
  const c = config();
  const out = {};
  for (const l of [...lines(), ...greetings()]) {
    const r = book[l.id];
    if (r && r.key === lineKey(l, c) && fs.existsSync(at('voice', `${l.id}.wav`))) out[l.id] = r;
  }
  return out;
}

export function state() {
  return readJSON(at('state.json'), { armed: true, from: null, withoutVoice: false, framedAt: null });
}

function setState(patch) {
  const s = { ...state(), ...patch };
  writeJSON(at('state.json'), s);
  return s;
}

const today = () => parts(new Date(), config().timezone).date;

export const ready = () => photoList().length === SLOTS.length;

// For /api/state: is there a show, and should it play by itself (on each device once) now?
export function openingBrief() {
  if (!fs.existsSync(DIR())) return null;
  if (!ready()) return null;
  const s = state();
  // It plays by itself only once his lines are recorded (she hears it once), unless told it may go without.
  const due = !!s.armed && (!s.from || today() >= s.from) && (s.withoutVoice || voiced());
  return { ready: true, due, framed: !!s.framedAt };
}

// Every line recorded in his voice as it reads now.
// (the other greetings are not waited for)
export const voiced = () => {
  const r = recorded();
  return lines().every((l) => r[l.id]);
};

// For the show itself.
export function openingShow() {
  if (!ready()) return null;
  const c = config();
  const rec = recorded();
  const score = scoreFile();
  const song = songFile();
  const fm = film();
  const msg = messageFile();
  const v = (f) => {
    try {
      return Math.round(fs.statSync(f).mtimeMs).toString(36);
    } catch {
      return '0';
    }
  };
  return {
    her: c.herName || '',
    bear: c.bearName || 'Ignacious',
    photos: photoList().map((p) => ({ ...p, url: `/api/opening/memories/${p.id}.webp?v=${v(at('memories', `${p.id}.webp`))}` })),
    lines: lines().map((l) => ({ id: l.id, text: l.text, tone: l.tone, url: rec[l.id] ? `/api/opening/voice/${l.id}.wav?v=${rec[l.id].key}` : null, seconds: rec[l.id]?.seconds ?? null })),
    // only the recorded ones: the show picks one by her clock, or keeps "Good evening"
    greetings: greetings()
      .filter((l) => rec[l.id])
      .map((l) => ({ id: l.id, when: l.when, text: l.text, tone: l.tone, url: `/api/opening/voice/${l.id}.wav?v=${rec[l.id].key}`, seconds: rec[l.id].seconds ?? null })),
    score: score ? `/api/opening/${score.name}?v=${v(score.file)}` : null,
    film: fm ? { ...fm, url: `/api/opening/memories/film.mp4?v=${v(at('memories', 'film.mp4'))}` } : null,
    song: song ? { url: `/api/opening/${song.name}?v=${v(song.file)}`, ...songTimes(memories()?.song) } : null,
    message: msg ? { url: `/api/opening/${msg.name}?v=${v(msg.file)}`, text: words(memories()?.message?.text, 400) } : null,
    card: words(memories()?.card, 120),
    maker: words(memories()?.maker, 40),
    framed: !!state().framedAt,
    framedAt: state().framedAt || null,
  };
}

// a short line of plain words from memories.json (or '')
const words = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

// The brass frame in his room, once the show has put it there.
export function openingFrame() {
  if (!ready() || !state().framedAt) return null;
  let v = '0';
  try {
    v = Math.round(fs.statSync(at('memories', `${FINALE}.webp`)).mtimeMs).toString(36);
  } catch {}
  return { url: `/api/opening/memories/${FINALE}.webp?v=${v}`, aspect: photoList().find((p) => p.id === FINALE)?.aspect || 0.75 };
}

export function markFramed() {
  if (!ready()) return null;
  const s = state();
  return s.framedAt ? s : setState({ framedAt: new Date().toISOString() });
}

export function arm({ from = null, withoutVoice = false } = {}) {
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error('The date is YYYY-MM-DD');
  return setState({ armed: true, from: from || null, withoutVoice: !!withoutVoice });
}
export const disarm = () => setState({ armed: false });
export const unframe = () => setState({ framedAt: null });

// GET /api/opening/<file>: only the files the show uses, by exact name.
export function openingFile(name) {
  if (!fs.existsSync(DIR())) return null;
  let mm;
  if ((mm = /^memories\/([0-9]{2}_[a-z_]{2,24})\.webp$/.exec(name)) && SLOTS.includes(mm[1])) return { file: at('memories', `${mm[1]}.webp`), mime: 'image/webp' };
  if ((mm = /^voice\/([a-zA-Z]{2,16})\.wav$/.exec(name)) && LINE_ID.test(mm[1]) && [...LINES, ...GREETINGS].some((l) => l.id === mm[1])) return { file: at('voice', `${mm[1]}.wav`), mime: 'audio/wav' };
  if (name === 'memories/film.mp4' && fs.existsSync(at('memories', 'film.mp4'))) return { file: at('memories', 'film.mp4'), mime: 'video/mp4' };
  for (const s of [scoreFile(), songFile(), messageFile()]) if (s && name === s.name) return { file: s.file, mime: s.mime };
  return null;
}

// ------------------------------------------------------------------------------------------------ his voice
// The lines are recorded once, in his own voice, and kept. Until Google can speak (no credit, no key) the show
// runs with its surtitles only; this tries again every hour and stops once every line is recorded.
const wavSeconds = (buf) => {
  try {
    const rate = buf.readUInt32LE(24);
    const bytesPerSec = buf.readUInt32LE(28);
    let off = 12;
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4);
      const size = buf.readUInt32LE(off + 4);
      if (id === 'data') return +(Math.min(size, buf.length - off - 8) / (bytesPerSec || rate * 2)).toFixed(3);
      off += 8 + size + (size % 2);
    }
  } catch {}
  return null;
};

let baking = null;
export async function bakeVoice({ speak, force = false, onLine } = {}) {
  if (baking) return baking;
  baking = (async () => {
    if (!ready()) return { done: 0, left: 0 };
    const c = config();
    const book = voiceBook();
    book.lines ||= {};
    const have = force ? {} : recorded();
    let done = 0;
    // (his lines first: the show waits only for those)
    const todo = [...lines(), ...greetings()].filter((l) => !have[l.id]);
    for (const l of todo) {
      const out = await speak(l.text, { tone: l.tone, scene: DIRECTION.scene, delivery: DIRECTION.delivery });
      const buf = Buffer.from(out.data, 'base64');
      if (!/wav/i.test(out.mime || '') || buf.toString('ascii', 0, 4) !== 'RIFF') throw new Error('The recording was not a WAV');
      fs.mkdirSync(at('voice'), { recursive: true, mode: 0o700 });
      fs.writeFileSync(at('voice', `${l.id}.wav`), buf, { mode: 0o600 });
      book.lines[l.id] = { key: lineKey(l, c), seconds: wavSeconds(buf), text: l.text, at: new Date().toISOString() };
      writeJSON(at('voice', 'voice.json'), book);
      done++;
      onLine?.(l, book.lines[l.id]);
    }
    return { done, left: 0 };
  })();
  try {
    return await baking;
  } finally {
    baking = null;
  }
}

let timer = null;
let lastSaid = '';
export function initOpening({ speak } = {}) {
  clearTimeout(timer);
  if (!speak) return;
  const tryNow = async () => {
    timer = null;
    if (!ready()) return;
    const rec = recorded();
    if ([...lines(), ...greetings()].every((l) => rec[l.id])) return;
    try {
      const r = await bakeVoice({ speak });
      if (r.done) log('opening night: recorded', r.done, 'of his lines');
      lastSaid = '';
    } catch (e) {
      const why = clip(String(e?.message || e).replace(/\s+/g, ' '), 90);
      if (why !== lastSaid) log('opening night: his lines wait (', why, '); trying again in an hour');
      lastSaid = why;
      timer = setTimeout(tryNow, 3600_000);
      timer.unref?.();
    }
  };
  timer = setTimeout(tryNow, 20_000);
  timer.unref?.();
}
