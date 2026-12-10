#!/usr/bin/env node
// Away from home: publishes the bear inside your private Tailscale network (your tailnet) only, with HTTPS on
// this Mac's *.ts.net name and Tailscale's real certificate, so her phone can reach him from anywhere it has
// Tailscale running. It never uses `tailscale funnel` (that would put him on the public internet).
//   npm run tailscale            publish (in the background; it survives restarts until turned off)
//   npm run tailscale -- off     stop publishing
//   npm run tailscale -- status  show what is published
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 8787;
const TARGET = `http://127.0.0.1:${PORT}`;
const APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const cmd = process.argv[2] || 'on';

function findCli() {
  try {
    const p = execFileSync('/usr/bin/which', ['tailscale'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (p) return p;
  } catch {}
  return ['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', APP_CLI].find((f) => fs.existsSync(f)) || null;
}

const cli = findCli();
if (!cli) {
  console.log(`Tailscale isn't installed on this Mac yet. To reach the bear away from home:

  1. On this Mac: install Tailscale from the Mac App Store (or https://tailscale.com/download),
     open it and sign in.
  2. On her phone: install the Tailscale app (Play Store / App Store) and sign in to the same
     tailnet, or share this Mac with her own Tailscale account from the admin console
     (Machines > this Mac > Share).
  3. Run this again: npm run tailscale

Nothing is published until then.`);
  process.exit(0);
}

function ts(args, { quiet = false } = {}) {
  try {
    return { ok: true, out: execFileSync(cli, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).toString() };
  } catch (e) {
    const out = `${e.stdout || ''}${e.stderr || ''}`.trim() || e.message;
    if (!quiet) console.error(out);
    return { ok: false, out };
  }
}

function json(args) {
  const r = ts(args, { quiet: true });
  try {
    return r.ok ? JSON.parse(r.out) : null;
  } catch {
    return null;
  }
}

// The https://<machine>.<tailnet>.ts.net address that proxies to the bear, if published.
function servedUrl() {
  const cfg = json(['serve', 'status', '--json']);
  for (const [hostPort, web] of Object.entries(cfg?.Web || {})) {
    for (const h of Object.values(web?.Handlers || {})) {
      if (new RegExp(`(127\\.0\\.0\\.1|localhost):${PORT}(/|$)`).test(String(h?.Proxy || ''))) {
        const [host, port] = hostPort.split(/:(?=\d+$)/);
        return `https://${host}${port && port !== '443' ? `:${port}` : ''}`;
      }
    }
  }
  return null;
}

function hasPassphrase() {
  if (process.env.BEAR_PASSPHRASE) return true;
  try {
    return /^BEAR_PASSPHRASE=\S+/m.test(fs.readFileSync(path.join(ROOT, '.env'), 'utf8'));
  } catch {
    return false;
  }
}

if (cmd === 'off') {
  // "Add off to the command you used to turn it on" (Tailscale docs); the target may be left out.
  let r = ts(['serve', '--https=443', 'off'], { quiet: true });
  if (!r.ok) r = ts(['serve', '--bg', '--https=443', 'off']);
  const still = servedUrl();
  console.log(!still ? 'The bear is no longer published on your tailnet.' : `It is still published at ${still}. To clear every Tailscale serve setting on this Mac: tailscale serve reset`);
} else if (cmd === 'status') {
  const st = json(['status', '--json']);
  console.log(`Tailscale: ${st?.BackendState || 'unknown'}${st?.Self?.DNSName ? ` (${st.Self.DNSName.replace(/\.$/, '')})` : ''}`);
  const url = servedUrl();
  console.log(url ? `The bear is published on your tailnet at ${url}` : 'The bear is not published on your tailnet.');
  const r = ts(['serve', 'status'], { quiet: true });
  if (r.out.trim()) console.log(`\n${r.out.trim()}`);
} else if (cmd === 'on') {
  const st = json(['status', '--json']);
  if (st?.BackendState !== 'Running') {
    console.log(`Tailscale is installed but not connected (${st?.BackendState || 'not running'}). Open the Tailscale app, sign in and switch it on, then run this again.`);
    process.exit(0);
  }
  if (!hasPassphrase()) {
    console.log('Set a passphrase first, so only she can open him: run npm run phone-setup (or add BEAR_PASSPHRASE=... to .env and restart the bear).');
    process.exit(0);
  }
  // Inside the tailnet only (serve, never funnel), HTTPS on port 443, in the background.
  const r = ts(['serve', '--bg', '--https=443', TARGET]);
  if (!r.ok) {
    console.log(`\nTailscale didn't accept that. If it mentions HTTPS certificates, turn on MagicDNS and HTTPS Certificates in the Tailscale admin console (DNS page), then run this again.`);
    process.exit(1);
  }
  const url = servedUrl() || (st.Self?.DNSName ? `https://${st.Self.DNSName.replace(/\.$/, '')}` : null);
  console.log(`The bear is published inside your tailnet only${url ? ` at ${url}` : ''}.
On her phone (with Tailscale on): open that address, type the passphrase once, then "Add to Home screen"
and turn notifications on again in Settings (it is a new address, so the phone treats it as a new app).
The first visit can take a few seconds while Tailscale fetches the certificate.
To stop: npm run tailscale -- off`);
} else {
  console.log('Usage: npm run tailscale [-- on | off | status]');
  process.exit(1);
}
