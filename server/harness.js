// The test bench the bear uses on its own code. It opens a draft skill in headless Chrome at a phone
// size (Pixel 9: 412x915), runs the tests the bear wrote for it, checks the basics (no errors, nothing
// blank, nothing wider than the screen), takes screenshots the bear then looks at, and runs ability
// tests inside the QuickJS sandbox.
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { runTool, listDefinedTools } from './sandbox.js';
import { log, sleep, clip } from './util.js';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

let browserPromise = null;

export function chromePath() {
  return CHROME_CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

async function browser() {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b?.connected) return b;
  }
  const executablePath = chromePath();
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to a Chrome or Chromium binary.');
  browserPromise = puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-gpu-sandbox'],
  });
  const b = await browserPromise;
  b.on('disconnected', () => (browserPromise = null));
  return b;
}

export async function closeBrowser() {
  const b = await browserPromise?.catch(() => null);
  browserPromise = null;
  await b?.close().catch(() => {});
}
process.on('exit', () => {
  browserPromise?.then((b) => b.process()?.kill('SIGKILL')).catch(() => {});
});

const PHONE = { width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true };

// ---------- static checks on the source ----------
export function staticChecks(files) {
  const problems = [];
  const warn = [];
  const ui = files['ui.html'];
  const tools = files['tools.js'];
  let manifest = null;
  try {
    manifest = JSON.parse(files['manifest.json'] || '');
  } catch (e) {
    problems.push(`manifest.json is not valid JSON: ${e.message}`);
  }
  if (manifest) {
    for (const k of ['name', 'description', 'kind']) if (!manifest[k]) problems.push(`manifest.json is missing "${k}"`);
    if (!manifest.icon && !manifest.emoji) problems.push('manifest.json is missing "icon"');
    if (manifest.kind && !['app', 'ability', 'both'].includes(manifest.kind)) problems.push('manifest.kind must be "app", "ability" or "both"');
    const needsUi = ['app', 'both'].includes(manifest.kind);
    const needsTools = ['ability', 'both'].includes(manifest.kind);
    if (needsUi && !ui) problems.push('kind needs ui.html but there is none');
    if (needsTools && !tools) problems.push('kind needs tools.js but there is none');
    if (needsTools && !(manifest.tools || []).length) problems.push('kind needs at least one entry in manifest.tools');
    for (const t of manifest.tools || []) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(t.name || '')) problems.push(`tool name "${t.name}" must be letters, digits or _ (max 41)`);
      if (!t.description) problems.push(`tool "${t.name}" needs a description`);
      if (t.parameters && t.parameters.type !== 'object') problems.push(`tool "${t.name}" parameters must be a JSON schema with type "object"`);
    }
    if (needsUi && !(manifest.tests || []).length) warn.push('No UI tests in manifest.tests; add at least one that taps through the main flow.');
    if (needsTools && !(manifest.toolTests || []).length) warn.push('No ability tests in manifest.toolTests.');
  }
  if (ui) {
    if (/<script[^>]+src=["']?https?:/i.test(ui) || /<link[^>]+href=["']?https?:/i.test(ui)) problems.push('ui.html loads files from the internet; frames have no network, so inline everything');
    if (/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(ui)) problems.push('ui.html uses browser storage, which throws in the sandbox; use bear.storage instead');
    if (/\b(fetch\s*\(|XMLHttpRequest|WebSocket\s*\(|EventSource\s*\()/.test(ui)) problems.push('ui.html makes network requests, which are blocked; use bear.ask or an ability instead');
    if (/\beval\s*\(|new Function\s*\(/.test(ui)) problems.push('ui.html uses eval/new Function, which the security policy blocks');
    if (/\balert\s*\(|\bconfirm\s*\(|\bprompt\s*\(/.test(ui)) problems.push('ui.html uses alert/confirm/prompt; build the dialog in the page instead');
  }
  if (tools && /\b(require|import)\s*\(|\bimport\s+[\w{*]/.test(tools)) problems.push('tools.js cannot import anything; it runs alone in a sandbox');
  return { problems, warn, manifest };
}

async function evalUntil(page, expr, timeout) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await page.evaluate(expr);
      if (last) return { ok: true };
    } catch (e) {
      last = e.message;
      if (/SyntaxError/.test(last)) return { ok: false, detail: clip(last, 200) };
    }
    await sleep(100);
  }
  return { ok: false, detail: `still ${JSON.stringify(last)?.slice(0, 120)} after ${timeout} ms` };
}

async function runStep(page, step) {
  const T = 3000;
  if (step.tap || step.click) {
    const sel = step.tap || step.click;
    const el = await page.waitForSelector(sel, { visible: true, timeout: T }).catch(() => null);
    if (!el) return { ok: false, detail: `could not find a visible ${sel}` };
    await el.click({ delay: 20 });
    await sleep(60);
    return { ok: true };
  }
  if (step.type) {
    const [sel, text] = Array.isArray(step.type) ? step.type : [step.type.selector, step.type.text];
    const el = await page.waitForSelector(sel, { visible: true, timeout: T }).catch(() => null);
    if (!el) return { ok: false, detail: `could not find a visible ${sel}` };
    await el.click({ count: 3 }).catch(() => {});
    await el.type(String(text ?? ''), { delay: 5 });
    return { ok: true };
  }
  if (step.press) {
    await page.keyboard.press(step.press);
    return { ok: true };
  }
  if (step.wait) {
    await sleep(Math.min(5000, +step.wait || 0));
    return { ok: true };
  }
  if (step.expectText) {
    const t = String(step.expectText);
    return evalUntil(page, `document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(t.toLowerCase())})`, T);
  }
  if (step.expectVisible) {
    const el = await page.waitForSelector(step.expectVisible, { visible: true, timeout: T }).catch(() => null);
    return el ? { ok: true } : { ok: false, detail: `${step.expectVisible} never became visible` };
  }
  if (step.expectHidden) {
    const ok = await page.waitForSelector(step.expectHidden, { hidden: true, timeout: T }).then(() => true).catch(() => false);
    return ok ? { ok: true } : { ok: false, detail: `${step.expectHidden} stayed visible` };
  }
  if (step.check) {
    return evalUntil(page, `(() => { return (${step.check}); })()`, T);
  }
  if (step.expectSaid) {
    return evalUntil(page, `window.__bearTest && window.__bearTest.calls.some(c => c.method === 'say' && String(c.args[0]).toLowerCase().includes(${JSON.stringify(String(step.expectSaid).toLowerCase())}))`, T);
  }
  return { ok: false, detail: `unknown step ${JSON.stringify(step).slice(0, 80)}` };
}

export async function testSkill({ frameUrl, files }) {
  const started = Date.now();
  const report = { pass: false, problems: [], warnings: [], tests: [], toolTests: [], console: [], shots: {}, bridgeCalls: [], ms: 0 };
  const { problems, warn, manifest } = staticChecks(files);
  report.problems.push(...problems);
  report.warnings.push(...warn);

  // Ability tests run in the QuickJS sandbox.
  if (manifest && files['tools.js'] && ['ability', 'both'].includes(manifest.kind)) {
    const defined = await listDefinedTools(files['tools.js']);
    if (!defined.ok) report.problems.push(`tools.js does not run: ${defined.error}`);
    else {
      for (const t of manifest.tools || []) if (!defined.names.includes(t.name)) report.problems.push(`manifest declares tool "${t.name}" but tools.js does not define tools.${t.name}`);
      for (const tt of (manifest.toolTests || []).slice(0, 12)) {
        const ctx = { now: new Date().toISOString(), timezone: 'America/Chicago', localTime: new Date().toLocaleString('en-US'), user: { name: 'Tester' }, storage: tt.storage || {} };
        const r = await runTool(files['tools.js'], tt.tool, tt.input || {}, ctx);
        let ok = r.ok;
        let detail = r.ok ? clip(JSON.stringify(r.result), 300) : r.error;
        if (ok && tt.expect !== undefined) {
          const want = String(tt.expect).toLowerCase();
          if (!JSON.stringify(r.result).toLowerCase().includes(want)) {
            ok = false;
            detail = `result ${clip(JSON.stringify(r.result), 200)} does not contain ${JSON.stringify(tt.expect)}`;
          }
        }
        report.toolTests.push({ tool: tt.tool, input: tt.input, ok, detail });
      }
    }
  }

  // UI tests in headless Chrome.
  if (manifest && files['ui.html'] && ['app', 'both'].includes(manifest.kind) && frameUrl) {
    let ctx;
    try {
      const b = await browser();
      ctx = await b.createBrowserContext();
      const tests = (manifest.tests || []).slice(0, 8);
      const runs = tests.length ? tests : [{ name: 'opens', steps: [] }];
      for (let i = 0; i < runs.length; i++) {
        const test = runs[i];
        const page = await ctx.newPage();
        await page.setViewport(PHONE);
        const errors = [];
        page.on('console', (m) => {
          const type = m.type();
          if (type === 'error' || type === 'warn' || type === 'warning') errors.push(`${type}: ${clip(m.text(), 300)}`);
        });
        page.on('pageerror', (e) => errors.push(`uncaught: ${clip(e.message, 300)}`));
        const result = { name: clip(test.name || `test ${i + 1}`, 80), ok: true, steps: 0, detail: '' };
        try {
          await page.goto(frameUrl, { waitUntil: 'load', timeout: 10000 });
          await sleep(700);
          if (i === 0) {
            const m = await page.evaluate(() => {
              const els = [...document.body.querySelectorAll('*')].filter((e) => {
                const r = e.getBoundingClientRect();
                const s = getComputedStyle(e);
                return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05;
              });
              const text = (document.body.innerText || '').trim().length;
              const overflow = document.documentElement.scrollWidth - innerWidth;
              const small = [...document.querySelectorAll('button, [role=button], a, input, select')].filter((e) => {
                const r = e.getBoundingClientRect();
                return r.width > 0 && (r.width < 32 || r.height < 32);
              }).length;
              return { visible: els.length, text, overflow, canvas: !!document.querySelector('canvas'), smallTargets: small };
            });
            report.layout = m;
            if (m.visible < 2 && !m.canvas) report.problems.push('The page looks blank on load');
            if (m.overflow > 4) report.problems.push(`The page is ${m.overflow}px wider than a 412px phone screen (horizontal scrolling)`);
            if (m.smallTargets) report.warnings.push(`${m.smallTargets} buttons/inputs are smaller than 32px; make tap targets at least 44px`);
            report.shots.start = await page.screenshot({ type: 'png', encoding: 'base64' });
          }
          for (const step of test.steps || []) {
            const r = await runStep(page, step);
            result.steps++;
            if (!r.ok) {
              result.ok = false;
              result.detail = `step ${result.steps} ${clip(JSON.stringify(step), 120)}: ${r.detail}`;
              break;
            }
          }
          await sleep(250);
          if (i === runs.length - 1 || !result.ok) report.shots.end = await page.screenshot({ type: 'png', encoding: 'base64' });
          const calls = await page.evaluate(() => (window.__bearTest ? window.__bearTest.calls.slice(-20) : [])).catch(() => []);
          report.bridgeCalls.push(...calls.map((c) => `${c.method}(${clip(JSON.stringify(c.args), 100)})`));
        } catch (e) {
          result.ok = false;
          result.detail = clip(e.message, 300);
        }
        const real = errors.filter((e) => !/favicon|DevTools/.test(e));
        if (real.length) {
          report.console.push(...real.slice(0, 10).map((e) => `[${result.name}] ${e}`));
          if (real.some((e) => e.startsWith('uncaught') || e.startsWith('error'))) {
            result.ok = false;
            result.detail ||= `errors in the console: ${clip(real[0], 200)}`;
          }
        }
        report.tests.push(result);
        await page.close().catch(() => {});
      }
    } catch (e) {
      report.problems.push(`The test bench failed: ${clip(e.message, 300)}`);
    } finally {
      await ctx?.close().catch(() => {});
    }
  }

  report.bridgeCalls = [...new Set(report.bridgeCalls)].slice(0, 20);
  report.pass = report.problems.length === 0 && report.tests.every((t) => t.ok) && report.toolTests.every((t) => t.ok);
  report.ms = Date.now() - started;
  return report;
}

// Shrinks a generated picture to a small WebP using Chrome's canvas (no image library needed).
export async function shrinkImage(base64, mime, max = 512) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    const out = await page.evaluate(
      async (src, max) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s);
        c.height = Math.round(img.naturalHeight * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/webp', 0.86);
      },
      `data:${mime};base64,${base64}`,
      max,
    );
    return Buffer.from(out.split(',')[1], 'base64');
  } finally {
    await ctx.close().catch(() => {});
  }
}

// Renders any URL to a PNG (used for app icons and screenshots).
export async function screenshotUrl(url, viewport = PHONE, waitMs = 600) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    await page.setViewport(viewport);
    await page.goto(url, { waitUntil: 'load', timeout: 15000 });
    await sleep(waitMs);
    return await page.screenshot({ type: 'png', omitBackground: true });
  } catch (e) {
    log('screenshot failed', e.message);
    throw e;
  } finally {
    await ctx.close().catch(() => {});
  }
}

// Renders a page and returns a PNG. `setup(page)` can drive the page first (e.g. dress the bear).
export async function renderPage({ url, html, viewport = { width: 420, height: 510, deviceScaleFactor: 1 }, setup, waitMs = 300, transparent = false }) {
  const b = await browser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    await page.setViewport(viewport);
    // Design previews never need the network beyond the bear's own server.
    await page.setRequestInterception(true);
    page.on('request', (r) => (/^(data:|about:|http:\/\/127\.0\.0\.1[:/])/.test(r.url()) ? r.continue() : r.abort()));
    if (url) await page.goto(url, { waitUntil: 'load', timeout: 15000 });
    else await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
    if (setup) await setup(page);
    await sleep(waitMs);
    return await page.screenshot({ type: 'png', omitBackground: transparent });
  } finally {
    await ctx.close().catch(() => {});
  }
}
