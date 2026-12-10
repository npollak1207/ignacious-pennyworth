#!/usr/bin/env node
// Screenshots of every screen at phone size (Pixel 9) plus a desktop view, for checking the look.
// Usage: npm run screenshots -- [outDir] [filter]   (the bear must be running on this computer)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import puppeteer from 'puppeteer-core';

const OUT = process.argv[2] || path.join(os.homedir(), 'Desktop', 'Ignacious Screenshots');
const only = process.argv[3];
const BASE = process.env.BEAR_URL || 'http://127.0.0.1:8787';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
// With a passphrase set, log this browser in once (the cookie is shared by every page below).
async function login(page) {
  if (!process.env.BEAR_PASSPHRASE) return;
  await page.goto(`${BASE}/manifest.webmanifest`);
  await page.evaluate((p) => fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: p }) }), process.env.BEAR_PASSPHRASE);
}
{
  const p = await browser.newPage();
  await login(p);
  await p.close();
}
const errors = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function phone(query = '') {
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`${BASE}/${query}`, { waitUntil: 'networkidle2' });
  await wait(1600);
  return page;
}
const shot = async (page, name, opts = {}) => {
  if (only && !name.includes(only)) return;
  await page.screenshot({ path: path.join(OUT, `${name}.png`), ...opts });
  console.log('shot', name);
};
const closeSheets = (page) => page.evaluate(() => document.querySelectorAll('.sheet').forEach((s) => (s.hidden = true)));

// Home at four times of day
for (const sky of ['day', 'dusk', 'night', 'dawn']) {
  const p = await phone(`?sky=${sky}`);
  await p.evaluate(() => document.querySelector('#notice').classList.add('hidden'));
  await shot(p, `room-${sky}`);
  await p.close();
}

const page = await phone('?sky=day');
// a message he sent on his own
await page.evaluate(() => {
  const n = window.__brumm.notices;
  n.cur = null;
  n.queue = [];
  n.add({ id: 'demo1', kind: 'morning', text: 'Good morning, sunshine! Only 84 days until your mom’s birthday, and I already have ideas.', quiet: true });
});
await wait(900);
await shot(page, 'notice-morning');
await page.evaluate(() => {
  const n = window.__brumm.notices;
  n.cur = null;
  n.queue = [];
  n.add({ id: 'demo2', kind: 'idea', text: 'You check your countdowns every morning. Want me to add a little honey pot that fills up as each day gets closer?', action: { type: 'suggest', request: 'demo' }, quiet: true });
});
await wait(900);
await shot(page, 'notice-idea');
await page.evaluate(() => window.__brumm.notices.next());

// tapping an object on the shelf (wiggle + the bear glances at it)
await page.evaluate(() => window.__brumm.room.poke(document.querySelector('.obj[data-id]') || document.querySelector('.obj')));
await wait(250);
await shot(page, 'shelf-poke', { clip: { x: 0, y: 90, width: 412, height: 520 } });

// wardrobe
await page.evaluate(() => window.__brumm.room.showWardrobe());
await wait(1400);
await shot(page, 'wardrobe');
await closeSheets(page);

// journal: planned tab
await page.evaluate(async () => {
  await window.__brumm.panels.showJournal();
  document.querySelector('#sheetJournal .seg button[data-tab=plans]').click();
});
await wait(900);
await shot(page, 'journal-planned');
await closeSheets(page);

// settings, scrolled to "on his own"
await page.evaluate(() => window.__brumm.panels.showSettings());
await wait(1200);
await page.evaluate(() => document.querySelector('#settingsForm .group').scrollIntoView({ block: 'start' }));
await wait(400);
await shot(page, 'settings-own');

// an app open: the room steps aside and the bear waits in the corner
await closeSheets(page);
await page.evaluate(() => {
  const s = window.__brumm.skills.visible().find((x) => x.frames && Object.keys(x.frames).length);
  if (s) window.__brumm.skills.open(s, s.live || s.pending);
});
await wait(2200);
await shot(page, 'app-open');
await page.close();

// desktop
const desk = await browser.newPage();
await desk.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
desk.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await desk.goto(`${BASE}/?sky=day`, { waitUntil: 'networkidle2' });
await wait(1600);
await desk.evaluate(() => document.querySelector('#notice').classList.add('hidden'));
await shot(desk, 'desktop-room');

console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No console errors.');
await browser.close();
