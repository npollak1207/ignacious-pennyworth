// Starts the real server (node server/index.js) as a child process on a random free port, with its own
// temp data folder, a fake Gemini key, the network guard preloaded, and a clean environment (nothing is
// inherited from the shell, and .env is never loaded). Integration tests talk to it over plain HTTP.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { REPO, LIVE_PORTS, QUIET_CONFIG } from './env.mjs';

export const PASSPHRASE = 'test-pass';

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => (LIVE_PORTS.has(port) ? freePort().then(resolve, reject) : resolve(port)));
    });
  });
}

// Same signing scheme as server/util.js sign(): HMAC-SHA256 with data/secret, base64url, 32 chars.
export function signWith(secret, value) {
  return crypto.createHmac('sha256', secret).update(String(value)).digest('base64url').slice(0, 32);
}

const today = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Writes a small, known world into a fresh data folder: quiet settings, a known signing secret, one live
// app skill, and markers that tell the timers "already done today" so nothing kicks off in the background.
export function seedData(data, { config = {}, skills = [] } = {}) {
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ ...QUIET_CONFIG, ...config }, null, 2));
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(data, 'secret'), secret, { mode: 0o600 });
  const d = today('America/Chicago');
  fs.writeFileSync(
    path.join(data, 'proactive.json'),
    JSON.stringify({ routines: { backup: d, 'morning-hello': d, 'check-in': d, 'weekly-ideas': d, wardrobe: d }, skillRuns: {} }),
  );
  // The fitting-room picture exists already, so the server does not start Chrome to draw it.
  fs.mkdirSync(path.join(data, 'wardrobe'), { recursive: true });
  fs.writeFileSync(path.join(data, 'wardrobe', 'none.png'), Buffer.alloc(0));
  for (const s of skills) {
    const dir = path.join(data, 'skills', s.id);
    fs.mkdirSync(path.join(dir, 'v1', 'assets'), { recursive: true });
    const now = new Date().toISOString();
    fs.writeFileSync(
      path.join(dir, 'skill.json'),
      JSON.stringify({
        id: s.id,
        name: s.name || s.id,
        emoji: '🍯',
        description: s.description || 'A test skill',
        kind: s.kind || 'app',
        status: 'live',
        live: 1,
        versions: [{ n: 1, buildId: 'btest', request: 'test', status: 'approved', createdAt: now, approvedAt: now }],
        createdAt: now,
        updatedAt: now,
        uses: 0,
      }),
    );
    for (const [f, body] of Object.entries(s.files || {})) fs.writeFileSync(path.join(dir, 'v1', f), body);
  }
  return { secret };
}

export async function startServer({ seed = {}, env: extraEnv = {}, timeoutMs = 15000 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brumm-test-server-'));
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  fs.mkdirSync(backups, { recursive: true });
  const { secret } = seedData(data, seed);
  const port = await freePort();
  if (LIVE_PORTS.has(port)) throw new Error(`refusing to use port ${port}`);

  const env = {
    PATH: process.env.PATH,
    HOME: root, // nothing under the real home folder is needed
    TMPDIR: os.tmpdir(),
    LANG: 'en_US.UTF-8',
    PORT: String(port),
    BEAR_DATA_DIR: data,
    BEAR_BACKUP_DIR: backups,
    GEMINI_API_KEY: 'test-key-not-real',
    BEAR_PASSPHRASE: PASSPHRASE,
    BEAR_LAN: '0',
    ...extraEnv,
  };
  const guard = pathToFileURL(path.join(REPO, 'tests', 'helpers', 'no-network.mjs')).href;
  const child = spawn(process.execPath, ['--import', guard, 'server/index.js'], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (c) => (output += c));
  child.stderr.on('data', (c) => (output += c));

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`server did not wake up within ${timeoutMs} ms. Output:\n${output}`));
    }, timeoutMs);
    const onData = () => {
      if (/is awake at/.test(output)) {
        cleanup();
        resolve();
      }
    };
    const onExit = (code) => {
      cleanup();
      reject(new Error(`server exited early (code ${code}). Output:\n${output}`));
    };
    function cleanup() {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.stderr.off('data', onData);
      child.off('exit', onExit);
    }
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', onExit);
  });

  return {
    port,
    root,
    data,
    secret,
    child,
    output: () => output,
    get alive() {
      return child.exitCode === null && child.signalCode === null;
    },
    request: (p, opts) => request(port, p, opts),
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((r) => child.once('exit', r));
        child.kill('SIGTERM');
        const t = setTimeout(() => child.kill('SIGKILL'), 4000);
        await exited;
        clearTimeout(t);
      }
      // (retries: Go's telemetry, from the code runner's language check, can still write in its home a moment later)
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

// Raw HTTP request (the path is sent exactly as given, so "/../x" is not normalised by the client).
export function request(port, p, { method = 'GET', headers = {}, body, timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: p,
        method,
        headers: { ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}), ...headers },
      },
      (res) => {
        const chunks = [];
        // (a response cut off partway, e.g. the server stopped while answering: an error, never a wait forever)
        res.on('error', reject);
        res.on('close', () => !res.complete && reject(new Error(`response cut off: ${method} ${p}`)));
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`request timed out: ${method} ${p}`)));
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

// Sends a WebSocket upgrade by hand and returns the first response line (or "closed" if the socket was dropped).
export function rawUpgrade(port, p, headers = {}) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    let buf = '';
    const done = (v) => {
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(4000, () => done({ statusLine: 'timeout', raw: buf }));
    sock.on('error', (e) => (e.code === 'ECONNRESET' ? done({ statusLine: buf.split('\r\n')[0] || 'closed', raw: buf }) : reject(e)));
    sock.on('data', (c) => {
      buf += c;
      if (buf.includes('\r\n')) done({ statusLine: buf.split('\r\n')[0], raw: buf });
    });
    sock.on('end', () => done({ statusLine: buf.split('\r\n')[0] || 'closed', raw: buf }));
    const lines = [
      `GET ${p} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Version: 13',
      `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`,
      ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
      '',
      '',
    ];
    sock.write(lines.join('\r\n'));
  });
}
