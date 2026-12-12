// His "system": a version number that goes up whenever his code changes (by the one who made him, or by
// himself), what is new in each version in his own words for her, and the status readout of the System panel
// (how long he has been awake, how much he remembers, how he feels, what he is working on, the Pennyworth
// Protocol). The app plays a little upgrade when the version is newer than the one it last saw, so she sees an
// update even if it went in while she was away.
//
// The version is 3.x (he is the third, after all): x goes up by one for each time his code changed, however
// many commits it took. Checked at start-up and every few minutes (git HEAD of this folder), and right after
// he puts in a change of his own.
import path from 'node:path';
import { execFile } from 'node:child_process';
import { config } from './config.js';
import { quickText } from './gemini.js';
import { dataPath, readJSON, writeJSON, clip, log, noEmoji } from './util.js';
import { facts, history } from './memory.js';
import { talkNotes } from './talkbook.js';
import { parts } from './clock.js';
import { energyAt, energyWord } from '../public/js/energy.js';
import { weatherKindNow } from './weather.js';
import { protocol } from './protocol.js';

const FILE = () => dataPath('version.json');
const MAJOR = 3;
const STARTED = Date.now();
const BEAR_EMAIL = 'bear@localhost';

// Swappable in tests: where the code is, how what's new is written.
export const systemHooks = {
  repo: path.resolve(import.meta.dirname, '..'),
  write: (o) => quickText(o),
  broadcast: () => {},
  working: () => null,
  devices: () => [],
};

export function initSystem({ broadcast, working, devices } = {}) {
  if (broadcast) systemHooks.broadcast = broadcast;
  if (working) systemHooks.working = working;
  if (devices) systemHooks.devices = devices;
  checkVersion().catch((e) => log('version check failed', clip(e.message, 120)));
  setInterval(() => checkVersion().catch(() => {}), 3 * 60_000).unref?.();
}

const git = (...args) =>
  new Promise((resolve, reject) =>
    execFile('git', args, { cwd: systemHooks.repo, encoding: 'utf8', maxBuffer: 4 << 20 }, (e, out) => (e ? reject(e) : resolve(out.trim()))),
  );

const load = () => readJSON(FILE(), { minor: -1, head: '', history: [] });
const vText = (st) => `${MAJOR}.${Math.max(0, st.minor)}`;

// The commits from `from` to `to` (only the newest few when `from` is not in the way back, or not given).
async function commitsBetween(from, to) {
  let range = to;
  let limit = ['-n', '3'];
  if (from) {
    try {
      await git('merge-base', '--is-ancestor', from, to);
      range = `${from}..${to}`;
      limit = ['-n', '40'];
    } catch {}
  }
  const raw = await git('log', ...limit, '--format=%ae%x1f%s%x1f%b%x1e', range);
  return raw
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [email, subject, body] = r.split('\x1f');
      return { his: email === BEAR_EMAIL, subject: subject || '', body: (body || '').trim() };
    });
}

// What is new, for her, in his own words: one to three short lines.
async function whatsNew(commits, version) {
  const c = config();
  const notes = commits
    .slice(0, 12)
    .map((k) => `- ${k.his ? '(by you)' : '(by the one who made you)'} ${k.subject}${k.body ? `\n  ${clip(k.body.replace(/\s+/g, ' '), 600)}` : ''}`)
    .join('\n');
  try {
    const raw = await systemHooks.write({
      kind: 'whats-new',
      json: true,
      maxOutputTokens: 400,
      system: `You are ${c.bearName}, a warm, gently playful teddy bear who lives in ${c.herName}'s phone. You have just been updated to version ${version}.`,
      prompt: `These notes describe the changes just made to your own workings:\n${notes}\n\nTell ${c.herName} what is new, as you would after a little upgrade: one to three short lines, first person, plain everyday words about what she will notice or what you can now do (never code, files or technical words; no emoji). Answer with JSON only: {"lines": ["...", "..."]}`,
    });
    const r = JSON.parse(String(raw || '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
    const lines = (Array.isArray(r?.lines) ? r.lines : [])
      .map((l) => clip(noEmoji(String(l || '')).replace(/\s+/g, ' ').trim(), 220))
      .filter(Boolean)
      .slice(0, 3);
    if (lines.length) return lines;
  } catch (e) {
    log('what is new: could not write it', clip(e.message, 120));
  }
  return commits.slice(0, 3).map((k) => clip(k.subject, 160));
}

let checking = null;
// Looks at the code's current commit; if it moved on, the version goes up by one and the app is told.
export function checkVersion(now = Date.now()) {
  checking ||= (async () => {
    try {
      const head = await git('rev-parse', 'HEAD');
      const st = load();
      if (head === st.head) return null;
      const commits = await commitsBetween(st.head, head);
      st.minor = Math.max(-1, st.minor) + 1;
      st.head = head;
      const version = vText(st);
      const his = commits.filter((k) => k.his).length;
      const by = !commits.length ? 'maker' : his === commits.length ? 'him' : his ? 'both' : 'maker';
      const entry = { version, at: now, by, lines: await whatsNew(commits, version) };
      st.history = [...(st.history || []), entry].slice(-40);
      writeJSON(FILE(), st);
      log('updated to version', version);
      systemHooks.broadcast('upgrade', entry);
      return entry;
    } finally {
      checking = null;
    }
  })();
  return checking;
}

export function version() {
  return vText(load());
}
export function changelog(n = 15) {
  return (load().history || []).slice(-n).reverse();
}

// For his situation lines: a recent update, so he can mention it the way a person mentions a haircut.
export function upgradeLine(now = Date.now()) {
  const last = (load().history || []).at(-1);
  if (!last || now - last.at > 36 * 3600_000) return '';
  const h = Math.round((now - last.at) / 3600_000);
  const who = last.by === 'him' ? 'by yourself' : last.by === 'both' ? 'partly by yourself' : 'by the one who made you';
  return `You were updated to version ${last.version} ${h < 1 ? 'just now' : `${h} hour${h === 1 ? '' : 's'} ago`} (${who}). What is new: ${last.lines.join(' ')} You may mention it if it fits; don't go on about it.`;
}

function together() {
  const first = history()[0];
  const at = first ? Date.parse(first.at) : NaN;
  return Number.isFinite(at) ? at : null;
}

// The System panel's readout.
export function systemStatus(now = Date.now()) {
  const c = config();
  const p = parts(new Date(now), c.timezone);
  const e = energyAt(p.hh + p.mm / 60, { day: p.date, weather: weatherKindNow() });
  const pr = protocol();
  const last = (load().history || []).at(-1) || null;
  return {
    name: c.bearName,
    version: version(),
    awakeSince: STARTED,
    firstMet: together(),
    memories: facts().length,
    notes: talkNotes().length,
    turns: history().length,
    energy: { value: +e.toFixed(2), word: energyWord(e) },
    working: systemHooks.working() || null,
    lastUpgrade: last,
    devices: systemHooks.devices(),
    protocol: { found: pr.found, got: pr.files.length, of: pr.of },
  };
}
