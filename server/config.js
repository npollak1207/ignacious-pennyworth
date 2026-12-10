// Bear settings. Stored in data/config.json; anything missing falls back to these defaults.
import { dataPath, readJSON, writeJSON } from './util.js';

const FILE = dataPath('config.json');

export const DEFAULTS = {
  bearName: 'Ignacious Pennyworth III',
  herName: 'Sam',
  creatorName: 'Nick',
  timezone: 'America/Chicago',
  voice: 'Puck',
  // Who approves new skills before they go live: "her" (the person using the bear) or "creator".
  approval: 'her',
  // Mic behaviour on speakers: "speaker" mutes the mic while the bear talks (no self-interruptions),
  // "headphones" keeps it open so she can talk over the bear.
  micMode: 'speaker',
  models: {
    live: 'gemini-4-live',
    chat: 'gemini-4-hydrogen',
    builder: 'gemini-4-hydrogen',
    fast: 'gemini-3.8-flash',
    tts: 'gemini-3.8-flash-tts',
    image: 'gemini-3.1-flash-image',
    embed: 'gemini-embedding-2',
  },
  budget: {
    dailyUsd: 5,
    perBuildUsd: 2.5,
  },
  // Rough per-million-token prices used only for the budget guard. Edit these to match your Google
  // billing page; they are estimates, not quotes.
  prices: {
    'gemini-4-live': { in: 3.0, out: 12.0 },
    'gemini-4-hydrogen': { in: 2.5, out: 15.0 },
    'gemini-3.8-flash': { in: 0.5, out: 3.0 },
    'gemini-3.8-flash-tts': { in: 0.5, out: 10.0 },
    'gemini-3.1-flash-image': { in: 0.5, out: 30.0 },
    'gemini-embedding-2': { in: 0.15, out: 0 },
    default: { in: 3.0, out: 15.0 },
  },
};

let cache;

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over ?? base;
  const out = { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

export function config() {
  if (!cache) cache = merge(DEFAULTS, readJSON(FILE, {}));
  return cache;
}

// Only these keys can be changed from the app's settings screen.
const EDITABLE = new Set(['bearName', 'herName', 'creatorName', 'timezone', 'voice', 'approval', 'micMode', 'budget']);

export function updateConfig(patch) {
  const stored = readJSON(FILE, {});
  for (const [k, v] of Object.entries(patch || {})) {
    if (!EDITABLE.has(k)) continue;
    if (k === 'budget') {
      const b = {};
      if (Number.isFinite(+v?.dailyUsd)) b.dailyUsd = Math.max(0, Math.min(100, +v.dailyUsd));
      if (Number.isFinite(+v?.perBuildUsd)) b.perBuildUsd = Math.max(0.05, Math.min(20, +v.perBuildUsd));
      stored.budget = { ...(stored.budget || {}), ...b };
    } else if (typeof v === 'string' && v.trim()) {
      stored[k] = v.trim().slice(0, 60);
    }
  }
  writeJSON(FILE, stored);
  cache = null;
  return config();
}

export const VOICES = [
  ['Puck', 'Upbeat'],
  ['Achird', 'Friendly'],
  ['Sulafat', 'Warm'],
  ['Leda', 'Youthful'],
  ['Aoede', 'Breezy'],
  ['Zephyr', 'Bright'],
  ['Kore', 'Firm'],
  ['Fenrir', 'Excitable'],
  ['Umbriel', 'Easy-going'],
  ['Callirrhoe', 'Easy-going'],
  ['Autonoe', 'Bright'],
  ['Laomedeia', 'Upbeat'],
  ['Vindemiatrix', 'Gentle'],
  ['Achernar', 'Soft'],
  ['Algieba', 'Smooth'],
  ['Charon', 'Informative'],
];
