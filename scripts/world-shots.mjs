#!/usr/bin/env node
// Screenshots of the 3D world lab page (public/lab/world.html) for checking the look while building it.
//   node scripts/world-shots.mjs <outDir> [name=query ...] [--phone|--desktop] [--advance=1.5]
// e.g. node scripts/world-shots.mjs /tmp/shots day="sky=day" night="sky=night&wx=snow" wave="act=wave" --advance=0.9
// The bear must be running on this computer (static files need no login). Prints console errors.
import path from 'node:path';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const out = args.find((a) => !a.includes('=') && !a.startsWith('--')) || path.resolve('world-shots');
const shots = args.filter((a) => a.includes('=') && !a.startsWith('--')).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]);
const desktop = args.includes('--desktop');
const advance = +(args.find((a) => a.startsWith('--advance='))?.split('=')[1] ?? 1.2);
const BASE = process.env.BEAR_URL || 'http://127.0.0.1:8787';
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--mute-audio', '--enable-unsafe-swiftshader'] });
const errors = [];
for (const [name, query] of shots.length ? shots : [['default', '']]) {
  const page = await browser.newPage();
  await page.setViewport(desktop ? { width: 1440, height: 900, deviceScaleFactor: 1 } : { width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(`${name} ${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  const t0 = Date.now();
  await page.goto(`${BASE}/lab/world.html?${query}`, { waitUntil: 'load' });
  await page.evaluate(() => window.__lab.ready);
  const built = Date.now() - t0;
  await page.evaluate((s) => window.__lab.advance(s), advance);
  const info = await page.evaluate(() => ({ calls: __lab.stage.renderer.info.render.calls, tris: __lab.stage.renderer.info.render.triangles, q: __lab.stage.quality }));
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  console.log(`${name}: ready in ${built} ms, ${info.calls} draw calls, ${Math.round(info.tris / 1000)}k triangles (${info.q})`);
  await page.close();
}
await browser.close();
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'No console errors.');
