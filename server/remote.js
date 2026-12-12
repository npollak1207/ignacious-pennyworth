// Away from home: is the bear published inside her private Tailscale network (`npm run tailscale`)?
// Checked in the background now and then, so a slow or missing CLI never holds up a request.
// Also tells apart requests that come through that proxy (or any local proxy) from ones made on this
// computer, because both arrive from 127.0.0.1.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { log } from './util.js';

const APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
let state = { tailscale: false, serving: false, url: null };
let timer = null;
let port = 8787;

export function remote() {
  return state;
}

// Requests relayed by `tailscale serve`, cloudflared (or any reverse proxy on this computer) carry forwarding headers.
export function isProxied(req) {
  const h = req.headers;
  return !!(h['x-forwarded-for'] || h['x-forwarded-host'] || h['forwarded'] || h['tailscale-user-login'] || h['tailscale-funnel-request'] || h['cf-connecting-ip'] || h['cf-ray']);
}

// `tailscale funnel` would put the bear on the public internet. It's never set up by this project; if
// someone turns it on anyway, those requests are refused.
export function isFunnel(req) {
  return !!req.headers['tailscale-funnel-request'];
}

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000, maxBuffer: 1 << 20 }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

// On PATH, Homebrew's usual places (launchd's PATH is short), or inside the Mac app.
export async function findCli() {
  const fromPath = await run('/usr/bin/which', ['tailscale']);
  if (fromPath?.trim()) return fromPath.trim();
  return ['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', APP_CLI].find((f) => fs.existsSync(f)) || null;
}

// Finds the https://<machine>.<tailnet>.ts.net address that proxies to this server, if any.
export function servedUrl(serveConfig, p = port) {
  const web = serveConfig?.Web || {};
  for (const [hostPort, cfg] of Object.entries(web)) {
    for (const h of Object.values(cfg?.Handlers || {})) {
      const target = String(h?.Proxy || '');
      if (new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost)?:?${p}(/|$)`).test(target)) {
        const [host, hp] = hostPort.split(/:(?=\d+$)/);
        return `https://${host}${hp && hp !== '443' ? `:${hp}` : ''}`;
      }
    }
  }
  return null;
}

async function check() {
  try {
    const cli = await findCli();
    if (!cli) {
      state = { tailscale: false, serving: false, url: null };
      return;
    }
    const raw = await run(cli, ['serve', 'status', '--json']);
    let cfg = null;
    try {
      cfg = raw ? JSON.parse(raw) : null;
    } catch {}
    const url = servedUrl(cfg);
    state = { tailscale: true, serving: !!url, url };
  } catch (e) {
    log('tailscale check failed', e.message);
  }
}

export function initRemote({ port: p } = {}) {
  port = p || port;
  clearInterval(timer);
  timer = setInterval(check, 5 * 60_000);
  timer.unref?.();
  setTimeout(check, 2000).unref?.();
}

export const refreshRemote = check;
