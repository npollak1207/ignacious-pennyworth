// Kitchen timers: "ten minutes for the pasta". They count down on her screen (every open app gets them), chime
// there when done, and he tells her: out loud when they are talking, otherwise with a notification.
// Kept in data/timers.json, so a restart in the middle of one does not lose it.
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';
import { channels, pushNow } from './moments.js';
import { config } from './config.js';

const FILE = () => dataPath('timers.json');
const MAX = 10;
const MAX_MS = 24 * 3600_000;
let list = [];
const handles = new Map();

const pub = () => list.map(({ id, label, ends, ms }) => ({ id, label, ends, ms }));
const save = () => writeJSON(FILE(), list);
const tell = () => channels().broadcast('timers', pub());

function arm(t) {
  clearTimeout(handles.get(t.id));
  const h = setTimeout(() => ring(t.id), Math.max(0, Date.parse(t.ends) - Date.now()));
  h.unref?.();
  handles.set(t.id, h);
}

export function initTimers() {
  list = readJSON(FILE(), []).filter((t) => t?.id && Date.parse(t.ends));
  // One that ended while the computer was off is told about if it is recent; an old one is just dropped.
  list = list.filter((t) => Date.now() - Date.parse(t.ends) < 10 * 60_000);
  save();
  list.forEach(arm);
}

function ring(id) {
  const t = list.find((x) => x.id === id);
  if (!t) return;
  list = list.filter((x) => x.id !== id);
  handles.delete(id);
  save();
  const ch = channels();
  const what = t.label ? `the ${t.label} timer` : `the ${human(t.ms)} timer`;
  log('timer done', t.label || human(t.ms));
  ch.broadcast('timer_done', { id, label: t.label, ms: t.ms });
  tell();
  if (ch.live() > 0) {
    ch.note(`Timer (not words from ${config().herName}): ${what} just finished. Tell her now, in a few words (e.g. "Ding! That's ${what.replace(/^the /, 'your ')}.").`);
  } else {
    const name = config().bearName.split(/\s+/)[0];
    pushNow({ title: t.label ? `${cap(t.label)}: time's up` : "Time's up", body: `${name}: ${what.replace(/^the /, 'your ')} just finished.`, tag: id, url: '/' }).catch(() => {});
  }
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export function human(ms) {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const parts = [];
  if (h) parts.push(`${h} hour${h > 1 ? 's' : ''}`);
  if (m) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
  if (r && !h) parts.push(`${r} second${r > 1 ? 's' : ''}`);
  return parts.join(' ') || '0 seconds';
}

export function setTimer({ minutes = 0, seconds = 0, label = '' } = {}) {
  const ms = Math.round((Number(minutes) || 0) * 60_000 + (Number(seconds) || 0) * 1000);
  if (!(ms >= 1000)) return { ok: false, error: 'How long? Give minutes and/or seconds.' };
  if (ms > MAX_MS) return { ok: false, error: 'Timers go up to 24 hours; for later than that use schedule_moment.' };
  if (list.length >= MAX) return { ok: false, error: `There are already ${MAX} timers running.` };
  const t = { id: `tm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, label: clip(String(label || '').trim().toLowerCase(), 40), ms, ends: new Date(Date.now() + ms).toISOString() };
  list.push(t);
  save();
  arm(t);
  tell();
  return { ok: true, id: t.id, label: t.label || null, length: human(ms), note: 'It is counting down on her screen. Confirm in a few natural words, in your own way (not a stock phrase).' };
}

export function cancelTimer({ id, label } = {}) {
  const want = String(label || '').trim().toLowerCase();
  const t = list.find((x) => x.id === id) || (want && list.find((x) => x.label === want || x.label.includes(want))) || (list.length === 1 && !id && !want ? list[0] : null);
  if (!t) return { ok: false, error: list.length ? `Which one? Running: ${listTimers().timers.map((x) => `${x.label || 'timer'} (${x.id})`).join(', ')}` : 'There are no timers running.' };
  clearTimeout(handles.get(t.id));
  handles.delete(t.id);
  list = list.filter((x) => x !== t);
  save();
  tell();
  return { ok: true, cancelled: t.label || human(t.ms) };
}

export function listTimers() {
  return { ok: true, timers: list.map((t) => ({ id: t.id, label: t.label || null, left: human(Math.max(0, Date.parse(t.ends) - Date.now())) })) };
}

export const timersNow = pub;
