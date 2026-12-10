// Isolation for unit tests. Each *.test.mjs file runs in its own process (node --test's default), calls
// isolate() BEFORE importing any server module, and then loads server code with load(). That way every
// test file gets a fresh, empty data folder under the OS temp dir and never sees the real data/, .env,
// backups or the running bear.
import './no-network.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REAL_DATA = path.join(REPO, 'data');
export const LIVE_PORTS = new Set([8786, 8787, 8788]);

// Settings that keep the bear quiet and broke: a $0 daily budget makes every paid helper refuse before it
// reaches the network (assertBudget), and the proactive routines are switched off.
export const QUIET_CONFIG = {
  herName: 'Sam',
  budget: { dailyUsd: 0, perBuildUsd: 0.05 },
  proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
  keepAwake: false,
  starters: false, // no starter games are installed into test worlds (they would fill the room)
};

let current = null;

export function isolate(label = 'unit', { config = QUIET_CONFIG } = {}) {
  if (current) throw new Error('isolate() was already called in this process');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `brumm-test-${label}-`));
  // data/ is a subfolder so anything that looks next to it (the log trimmer uses ../logs) stays in the temp root.
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(backups, { recursive: true });
  if (config) fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify(config, null, 2));

  process.env.BEAR_DATA_DIR = data;
  process.env.BEAR_BACKUP_DIR = backups;
  process.env.GEMINI_API_KEY = 'test-key-not-real';
  for (const k of ['GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_APPLICATION_CREDENTIALS', 'BEAR_PASSPHRASE', 'BEAR_LAN', 'PORT', 'BEAR_DEBUG']) {
    delete process.env[k];
  }
  // The server logs every moment, build and backup with console.log; keep test output readable.
  if (!process.env.BRUMM_TEST_VERBOSE) console.log = () => {};
  current = {
    root,
    data,
    backups,
    file: (...p) => path.join(data, ...p),
    readJSON: (...p) => JSON.parse(fs.readFileSync(path.join(data, ...p), 'utf8')),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
  return current;
}

// Imports a module from the repo (e.g. 'server/skills.js') after checking the data folder is the temp one.
export async function load(rel) {
  if (!current) throw new Error('call isolate() before load()');
  const util = await import(pathToFileURL(path.join(REPO, 'server', 'util.js')).href);
  if (path.resolve(util.DATA) !== path.resolve(current.data) || path.resolve(util.DATA) === path.resolve(REAL_DATA)) {
    throw new Error(`Refusing to run: server/util.js resolved its data folder to ${util.DATA}, not the test temp folder. Run with node --test (one process per file).`);
  }
  return import(pathToFileURL(path.join(REPO, rel)).href);
}

// Lets pending promise callbacks and I/O callbacks run (setImmediate is never mocked in these tests).
export async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
}
