#!/usr/bin/env node
// Anywhere, in any browser: a Cloudflare Tunnel from the computer he lives on to your own web address
// (server/tunnel.js).
//   npm run tunnel               set it up (once), and start it now and at every login
//   npm run tunnel -- status     is it running, and where
//   npm run tunnel -- off        stop it (the address stops answering; the set-up stays for next time)
//
// Before the first run (the README's "Anywhere, with Cloudflare" says how):
//   - the domain's DNS is on Cloudflare (a free plan is enough);
//   - `cloudflared tunnel login` was run once (it opens the browser: pick the domain);
//   - .env has BEAR_PUBLIC_HOST (the address, e.g. bear.example.com);
//   - and a way in fit for the open internet: codes (`npm run code`), or a passphrase of 16 characters or more,
//     or Cloudflare Access in front (from its application for that address: BEAR_ACCESS_TEAM, i.e.
//     <team>.cloudflareaccess.com, and BEAR_ACCESS_AUD, its Application Audience tag; BEAR_ACCESS_EMAILS too).
//     The bear checks the same thing himself (server/index.js, strongPass), so this is only to say so early.
// Nothing secret is printed. The tunnel's own key stays in ~/.cloudflared, never in this project.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// (kept running by launchd on a Mac, by systemd as your user's service on a Linux server)
const LINUX = process.platform === 'linux';
if (process.platform !== 'darwin' && !LINUX) {
  console.error('This sets the tunnel up on macOS or Linux; elsewhere run `cloudflared tunnel --config <file> run` as a service.');
  process.exit(1);
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'ignacious';
const LABEL = 'com.ignacious.tunnel';
const DIR = path.join(os.homedir(), '.cloudflared');
const CONFIG = path.join(DIR, `${NAME}.yml`);
const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const UNIT = 'ignacious-tunnel.service';
const UNIT_FILE = path.join(os.homedir(), '.config', 'systemd', 'user', UNIT);
const sc = (...a) => {
  try {
    return execFileSync('systemctl', ['--user', ...a], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } catch (e) {
    return (e.stdout?.toString() || '') + (e.stderr?.toString() || e.message);
  }
};
const LOG = path.join(ROOT, 'logs', 'tunnel.log');
const domain = `gui/${process.getuid()}`;
const CLI = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'].find((f) => fs.existsSync(f));
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const lc = (...a) => {
  try {
    return execFileSync('launchctl', a, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } catch (e) {
    return e.stderr?.toString() || e.message;
  }
};
const cf = (...a) => execFileSync(CLI, a, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).toString();

// .env, read the way the server reads it (values never printed)
function dotenv() {
  const out = {};
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
const PORT = +dotenv().BEAR_TUNNEL_PORT || 8789;

const cmd = process.argv[2] || 'on';
if (cmd === 'off') {
  if (LINUX) {
    sc('disable', '--now', UNIT);
    fs.rmSync(UNIT_FILE, { force: true });
    sc('daemon-reload');
  } else {
    lc('bootout', `${domain}/${LABEL}`);
    fs.rmSync(PLIST, { force: true });
  }
  console.log('The tunnel is stopped. `npm run tunnel` starts it again.');
  process.exit(0);
}
if (cmd === 'status') {
  const host = dotenv().BEAR_PUBLIC_HOST;
  if (LINUX) console.log(sc('is-active', UNIT).trim() || 'not installed');
  else console.log(/state = (\w+)/.exec(lc('print', `${domain}/${LABEL}`))?.[0] || 'not installed');
  console.log(host ? `address: https://${host}` : 'no BEAR_PUBLIC_HOST in .env');
  console.log(`log: ${LOG}`);
  process.exit(0);
}

const env = dotenv();
const host = String(env.BEAR_PUBLIC_HOST || '').trim().toLowerCase();
const problems = [];
if (!CLI) problems.push(`cloudflared is not installed: ${LINUX ? 'sudo bash scripts/server-setup.sh' : 'brew install cloudflared'}`);
if (!host) problems.push('.env has no BEAR_PUBLIC_HOST (the address, e.g. bear.example.com)');
// (who can get in through the address: Cloudflare Access, or codes, or a long passphrase; as server/index.js)
const access = !!(env.BEAR_ACCESS_TEAM && env.BEAR_ACCESS_AUD);
let codes = false;
try {
  codes = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'codes.json'), 'utf8')).people?.length > 0;
} catch {}
const pass = String(env.BEAR_PASSPHRASE || '');
const strong = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){2,}$/.test(pass) ? pass.replace(/[^A-Z0-9]/g, '').length >= 12 : pass.length >= 16;
if (!access && !codes && !strong)
  problems.push('no way in fit for the internet yet: make codes (npm run code -- <name>), or a passphrase of 16 characters or more, or put Cloudflare Access in front (BEAR_ACCESS_TEAM and BEAR_ACCESS_AUD in .env)');
if (!fs.existsSync(path.join(DIR, 'cert.pem'))) problems.push('run `cloudflared tunnel login` once first (it opens the browser: pick the domain)');
if (problems.length) {
  console.error(`Not yet:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}

// The tunnel: made once, found by its name after that.
let tunnels = [];
try {
  tunnels = JSON.parse(cf('tunnel', 'list', '--output', 'json') || '[]') || []; // ("null" when there are none)
} catch {}
let t = tunnels.find((x) => x.name === NAME && (!x.deleted_at || x.deleted_at.startsWith('0001-'))); // (a zero date: not deleted)
if (!t) {
  const out = cf('tunnel', 'create', NAME);
  const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/.exec(out)?.[1];
  if (!id) {
    console.error('cloudflared did not say which tunnel it made:\n' + out);
    process.exit(1);
  }
  t = { id, name: NAME };
  console.log(`Made the tunnel "${NAME}".`);
}
// A bare domain (example.com) brings its www. along (same place, same sign-in: add it to the Access application too).
const hosts = host.split('.').length === 2 ? [host, `www.${host}`] : [host];
const creds = path.join(DIR, `${t.id}.json`);
if (!fs.existsSync(creds)) {
  console.error(`The tunnel "${NAME}" exists, but its key (${creds}) is not on this Mac. Delete it in the Cloudflare dashboard (Zero Trust, Networks, Tunnels) and run this again.`);
  process.exit(1);
}
fs.writeFileSync(
  CONFIG,
  `# Made by npm run tunnel: the address goes to the bear's tunnel port on this Mac, nothing else.
tunnel: ${t.id}
credentials-file: ${creds}
ingress:
${hosts.map((h) => `  - hostname: ${h}\n    service: http://127.0.0.1:${PORT}\n`).join('')}  - service: http_status:404
`,
);
// The address points at the tunnel (replacing whatever it pointed at before).
for (const h of hosts) {
  try {
    cf('tunnel', 'route', 'dns', '--overwrite-dns', NAME, h);
    console.log(`${h} now goes through the tunnel.`);
  } catch (e) {
    console.error(`Could not point ${h} at the tunnel: ${(e.stderr?.toString() || e.message).trim()}`);
    process.exit(1);
  }
}

// Runs at every login (every boot, on a server), and again if it ever stops.
fs.mkdirSync(path.dirname(LOG), { recursive: true });
if (LINUX) {
  fs.mkdirSync(path.dirname(UNIT_FILE), { recursive: true });
  fs.writeFileSync(
    UNIT_FILE,
    `# Made by npm run tunnel (scripts/tunnel.mjs)
[Unit]
Description=Ignacious: the Cloudflare tunnel to him
After=network-online.target

[Service]
ExecStart=${CLI} tunnel --no-autoupdate --config ${CONFIG} run
Restart=always
RestartSec=10
StandardOutput=append:${LOG}
StandardError=append:${LOG}

[Install]
WantedBy=default.target
`,
  );
  sc('daemon-reload');
  const o = sc('enable', '--now', UNIT);
  if (o.trim()) console.log(o.trim());
  sc('restart', UNIT);
  console.log(`The tunnel is on: https://${host} (restart him once so he opens his tunnel port: npm run server -- restart).`);
  process.exit(0);
}
fs.mkdirSync(path.dirname(PLIST), { recursive: true });
fs.writeFileSync(
  PLIST,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${x(CLI)}</string><string>tunnel</string><string>--no-autoupdate</string><string>--config</string><string>${x(CONFIG)}</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${x(LOG)}</string>
  <key>StandardErrorPath</key><string>${x(LOG)}</string>
</dict>
</plist>
`,
);
lc('bootout', `${domain}/${LABEL}`);
const out = lc('bootstrap', domain, PLIST);
if (out.trim()) console.log(out.trim());
console.log(`The tunnel is on: https://${host} (restart the bear once so he opens his tunnel port: npm run autostart -- restart).`);
