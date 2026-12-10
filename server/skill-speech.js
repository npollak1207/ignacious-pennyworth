// Spoken lines for skills (bear.say(text, { aloud: true })). The speech models have small daily request
// quotas shared by everything he says outside a live conversation, so apps get a ration:
//   - a line said before is played from a cache on disk (keyed by voice, accent and text) and costs nothing
//   - each app may speak a few new lines a day, and all apps together a few dozen; after that the line
//     still shows in his speech bubble, silently
// The page itself also limits a visit to a handful of spoken lines and never repeats one (skills-ui.js).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { speak } from './gemini.js';
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, noEmoji, today, log } from './util.js';

export const PER_SKILL_PER_DAY = 8;
export const ALL_SKILLS_PER_DAY = 40;
const CACHE_DIR = dataPath('speech-cache');
const COUNTS = dataPath('skill-speech.json');
const MAX_CACHED = 300;

export const cleanLine = (text) => clip(noEmoji(String(text || '')).replace(/\s+/g, ' ').trim(), 300);

export function cacheKey(text, { voice, accent } = {}) {
  const c = config();
  return crypto.createHash('sha256').update(`${voice || c.voice}|${accent ?? c.accent ?? ''}|${text}`).digest('hex').slice(0, 32);
}

function cached(key) {
  try {
    const f = path.join(CACHE_DIR, `${key}.json`);
    const v = JSON.parse(fs.readFileSync(f, 'utf8'));
    const now = new Date();
    fs.utimesSync(f, now, now); // keep often-used lines
    return v;
  } catch {
    return null;
  }
}

function store(key, audio) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(audio));
    const files = fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith('.json'));
    if (files.length > MAX_CACHED) {
      const old = files.map((f) => ({ f, t: fs.statSync(path.join(CACHE_DIR, f)).mtimeMs })).sort((a, b) => a.t - b.t);
      for (const x of old.slice(0, files.length - MAX_CACHED)) fs.rmSync(path.join(CACHE_DIR, x.f), { force: true });
    }
  } catch (e) {
    log('speech cache write failed', e.message);
  }
}

export function speechToday() {
  const day = today(config().timezone);
  const d = readJSON(COUNTS, {});
  return d.day === day ? d : { day, total: 0, skills: {} };
}

// Returns { mime, data } to play, or { silent: true, reason } when the line should only be shown.
export async function skillSay(sid, text, { speakFn = speak } = {}) {
  const line = cleanLine(text);
  if (!line) return { silent: true, reason: 'empty' };
  const key = cacheKey(line);
  const hit = cached(key);
  if (hit?.data) return { ...hit, cached: true };
  const d = speechToday();
  if ((d.skills[sid] || 0) >= PER_SKILL_PER_DAY) return { silent: true, reason: 'this app has spoken enough today' };
  if (d.total >= ALL_SKILLS_PER_DAY) return { silent: true, reason: 'apps have spoken enough today' };
  let audio;
  try {
    audio = await speakFn(line);
  } catch (e) {
    return { silent: true, reason: clip(e.message, 120) };
  }
  if (!audio?.data) return { silent: true, reason: 'no audio' };
  d.total++;
  d.skills[sid] = (d.skills[sid] || 0) + 1;
  writeJSON(COUNTS, d);
  store(key, { mime: audio.mime, data: audio.data });
  return { mime: audio.mime, data: audio.data };
}
