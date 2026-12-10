// The bear's server: the app, the API, the live-voice WebSocket, and the locked-down skill frames.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC, sendJSON, readBody, sse, parseCookies, sign, safeEqual, log, clip } from './util.js';
import { config, updateConfig, VOICES } from './config.js';
import { speak, spendToday, usageHistory, onUsage, quickText, describeError } from './gemini.js';
import { textTurn } from './brain.js';
import { publicFacts, diary, history, forget, setPinned } from './memory.js';
import * as skills from './skills.js';
import { buildFrameHtml, FRAME_CSP } from './frame.js';
import { startBuild, buildSnapshot, onBuildEvent, activeBuilds, recentBuilds, setBaseUrl } from './builder.js';
import { attachLive, liveSessions } from './live.js';
import { chromePath, closeBrowser } from './harness.js';
import { runTool } from './sandbox.js';

const PORT = +process.env.PORT || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const PASS = process.env.BEAR_PASSPHRASE || '';
setBaseUrl(`http://127.0.0.1:${PORT}`);

// ---------- auth ----------
// With no passphrase set, only this computer can use the bear. Set BEAR_PASSPHRASE to use it from a phone.
const COOKIE = 'brumm';
function isLoopback(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
function isAuthed(req) {
  if (!PASS) return isLoopback(req);
  const c = parseCookies(req.headers.cookie)[COOKIE];
  return !!c && safeEqual(c, sign(`ok:${PASS}`));
}

// ---------- static files ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' ws: wss:",
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC + path.sep)) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  const ext = path.extname(file);
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=300',
    'x-content-type-options': 'nosniff',
  };
  if (ext === '.html') {
    headers['content-security-policy'] = APP_CSP;
    headers['permissions-policy'] = 'microphone=(self), camera=(self), geolocation=()';
    headers['referrer-policy'] = 'no-referrer';
  }
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
  return true;
}

// ---------- live event stream to the app ----------
const appStreams = new Set();
function broadcast(event, data) {
  for (const s of appStreams) s.send(event, data);
}
onBuildEvent((ev) => broadcast('build', ev));
skills.onSkillsChanged((s) => broadcast('skill', skills.publicSkill(s)));
onUsage((s) => broadcast('spend', s));

function state() {
  const c = config();
  return {
    bearName: c.bearName,
    herName: c.herName,
    creatorName: c.creatorName,
    voice: c.voice,
    approval: c.approval,
    micMode: c.micMode,
    timezone: c.timezone,
    budget: c.budget,
    voices: VOICES,
    skills: skills.listSkills().map(skills.publicSkill),
    builds: activeBuilds(),
    spend: spendToday(),
    memories: publicFacts().length,
    chrome: !!chromePath(),
    liveSessions: liveSessions(),
  };
}

// ---------- routes ----------
async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  // Skill frames, screenshots and pictures carry their own signed token, because the sandboxed frame
  // has an opaque origin and the harness has no cookie.
  let mm;
  if ((mm = p.match(/^\/(frame|shot|asset)\/([a-z0-9-]+)\/(\d+)(?:\/([\w.-]+))?$/))) {
    const [, kind, sid, n, file] = mm;
    if (!skills.checkFrameToken(sid, +n, url.searchParams.get('t'))) return sendJSON(res, 403, { error: 'bad token' });
    if (kind === 'frame') {
      const html = buildFrameHtml(sid, +n, { test: url.searchParams.get('test') === '1' });
      if (!html) return sendJSON(res, 404, { error: 'no ui' });
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': FRAME_CSP,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cross-origin-resource-policy': 'same-origin',
      });
      return res.end(html);
    }
    const f = kind === 'shot' ? path.join(skills.versionDir(sid, +n), 'shot.png') : path.join(skills.versionDir(sid, +n), 'assets', path.basename(file || ''));
    if (!fs.existsSync(f)) return sendJSON(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    return fs.createReadStream(f).pipe(res);
  }

  if (p === '/api/login' && m === 'POST') {
    const { passphrase } = await readBody(req);
    if (!PASS) return sendJSON(res, 200, { ok: true });
    if (!safeEqual(String(passphrase || ''), PASS)) return sendJSON(res, 401, { ok: false });
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return sendJSON(res, 200, { ok: true }, { 'set-cookie': `${COOKIE}=${encodeURIComponent(sign(`ok:${PASS}`))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}` });
  }

  if (p.startsWith('/api/')) {
    if (!isAuthed(req)) return sendJSON(res, 401, { error: 'locked', needsPassphrase: !!PASS });
    return api(req, res, url, p, m);
  }

  if (m === 'GET' && serveStatic(req, res, p)) return;
  sendJSON(res, 404, { error: 'not found' });
}

async function api(req, res, url, p, m) {
  let mm;
  if (p === '/api/state' && m === 'GET') return sendJSON(res, 200, state());

  if (p === '/api/events' && m === 'GET') {
    const s = sse(res);
    appStreams.add(s);
    s.send('hello', { builds: activeBuilds() });
    res.on('close', () => appStreams.delete(s));
    return;
  }

  if (p === '/api/chat' && m === 'POST') {
    const body = await readBody(req);
    const s = sse(res);
    try {
      await textTurn({
        text: clip(body.text, 4000),
        image: body.image,
        onDelta: (t) => s.send('delta', { text: t }),
        fx: (e) => s.send('fx', e),
      });
      s.send('done', {});
    } catch (e) {
      s.send('error', { kind: describeError(e), message: clip(e.message, 200) });
    }
    return s.end();
  }

  if (p === '/api/tts' && m === 'POST') {
    const body = await readBody(req);
    try {
      return sendJSON(res, 200, await speak(clip(body.text, 600), { voice: body.voice }));
    } catch (e) {
      return sendJSON(res, e.code === 'BUDGET' ? 429 : 502, { error: describeError(e) });
    }
  }

  if (p === '/api/build' && m === 'POST') {
    const body = await readBody(req);
    try {
      return sendJSON(res, 200, startBuild({ request: body.request, kind: body.kind, nameHint: body.name_hint, skillId: body.skill_id }));
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }
  }
  if (p === '/api/builds' && m === 'GET') return sendJSON(res, 200, { active: activeBuilds(), recent: recentBuilds() });
  if ((mm = p.match(/^\/api\/builds\/(b[a-z0-9]+)$/)) && m === 'GET') {
    const snap = buildSnapshot(mm[1]);
    return snap ? sendJSON(res, 200, snap) : sendJSON(res, 404, { error: 'no such build' });
  }

  if ((mm = p.match(/^\/api\/skills\/([a-z0-9-]+)\/([a-z]+)$/)) && m === 'POST') {
    const [, sid, action] = mm;
    const s = skills.getSkill(sid);
    if (!s) return sendJSON(res, 404, { error: 'no such skill' });
    const body = await readBody(req);
    try {
      switch (action) {
        case 'approve':
          return sendJSON(res, 200, skills.publicSkill(skills.approve(sid, body.version ?? s.pending)));
        case 'reject':
          return sendJSON(res, 200, skills.publicSkill(skills.reject(sid, body.version ?? s.pending)));
        case 'rollback':
          return sendJSON(res, 200, skills.publicSkill(skills.rollback(sid, body.version)));
        case 'remove':
          return sendJSON(res, 200, { ok: skills.removeSkill(sid) });
        case 'revise':
          return sendJSON(res, 200, startBuild({ request: body.request, skillId: sid }));
        case 'used':
          skills.markUsed(sid);
          return sendJSON(res, 200, { ok: true });
        case 'storage': {
          const store = skills.getStorage(sid);
          const key = String(body.key ?? '');
          if (body.op === 'all') return sendJSON(res, 200, { value: store });
          if (body.op === 'get') return sendJSON(res, 200, { value: key in store ? store[key] : body.fallback ?? null });
          if (body.op === 'set') store[key] = body.value;
          else if (body.op === 'remove') delete store[key];
          else return sendJSON(res, 400, { error: 'bad op' });
          skills.setStorage(sid, store);
          return sendJSON(res, 200, { ok: true });
        }
        case 'tool': {
          const n = s.live || s.pending;
          const code = skills.readFiles(sid, n)['tools.js'];
          if (!code) return sendJSON(res, 400, { error: 'This skill has no abilities' });
          const ctx = { now: new Date().toISOString(), timezone: config().timezone, localTime: new Date().toLocaleString('en-US', { timeZone: config().timezone }), user: { name: config().herName }, storage: skills.getStorage(sid) };
          const r = await runTool(code, String(body.name), body.input || {}, ctx);
          if (r.ok && r.storage) skills.setStorage(sid, r.storage);
          return sendJSON(res, 200, r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error });
        }
        case 'ask': {
          const text = await quickText({
            kind: 'ask',
            prompt: clip(body.prompt, 6000),
            system: clip(body.system, 2000) || `You help power a small app called "${s.name}" that ${config().bearName} the teddy bear made for ${config().herName}. Be warm, concise and kind. Plain text only.`,
            maxOutputTokens: 1200,
          });
          return sendJSON(res, 200, { text });
        }
        default:
          return sendJSON(res, 404, { error: 'unknown action' });
      }
    } catch (e) {
      return sendJSON(res, e.code === 'BUDGET' ? 429 : 400, { error: e.code === 'BUDGET' ? 'budget' : e.message });
    }
  }
  if ((mm = p.match(/^\/api\/skills\/([a-z0-9-]+)$/)) && m === 'GET') {
    const s = skills.getSkill(mm[1]);
    if (!s) return sendJSON(res, 404, { error: 'no such skill' });
    const n = +(url.searchParams.get('v') || s.live || s.pending || s.versions.at(-1)?.n);
    return sendJSON(res, 200, { skill: skills.publicSkill(s), version: n, files: skills.readFiles(s.id, n), manifest: skills.manifestOf(s.id, n) });
  }

  if (p === '/api/memory' && m === 'GET') return sendJSON(res, 200, { facts: publicFacts(), diary: diary().slice(-60), history: history().slice(-80) });
  if ((mm = p.match(/^\/api\/memory\/(m[a-z0-9]+)$/)) && m === 'DELETE') return sendJSON(res, 200, forget({ fact_id: mm[1] }));
  if ((mm = p.match(/^\/api\/memory\/(m[a-z0-9]+)\/pin$/)) && m === 'POST') {
    const body = await readBody(req);
    return sendJSON(res, 200, { ok: setPinned(mm[1], body.pinned) });
  }

  if (p === '/api/config' && m === 'POST') {
    updateConfig(await readBody(req));
    return sendJSON(res, 200, state());
  }
  if (p === '/api/usage' && m === 'GET') return sendJSON(res, 200, { today: spendToday(), days: usageHistory() });

  return sendJSON(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    log('request failed', req.method, req.url, e.message);
    if (!res.headersSent) sendJSON(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong' });
    else res.end();
  });
});
server.requestTimeout = 0; // chat and event streams stay open
attachLive(server, { isAuthed });

server.listen(PORT, HOST, () => {
  const c = config();
  log(`🧸 ${c.bearName} is awake at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  if (!PASS) log('No BEAR_PASSPHRASE set: only this computer can use the bear.');
  if (!chromePath()) log('Chrome not found: skills cannot be tested until CHROME_PATH is set.');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log('shutting down');
    await closeBrowser();
    process.exit(0);
  });
}
