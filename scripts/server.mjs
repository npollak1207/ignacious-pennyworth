#!/usr/bin/env node
// Keeps him running on a Linux server (systemd, as your own user's service: no root needed after
// scripts/server-setup.sh). What scripts/autostart.mjs does with launchd on a Mac.
//   npm run server               install and start now (and at every boot)
//   npm run server -- off        stop and remove
//   npm run server -- restart    restart (after an update)
//   npm run server -- status
// Logs go to logs/bear.log, like on the Mac.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') {
  console.error('This is for a Linux server; on a Mac use npm run autostart.');
  process.exit(1);
}
const UNIT = 'ignacious.service';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(os.homedir(), '.config', 'systemd', 'user');
const FILE = path.join(DIR, UNIT);
const LOG = path.join(ROOT, 'logs', 'bear.log');
const sc = (...a) => {
  try {
    return execFileSync('systemctl', ['--user', ...a], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } catch (e) {
    return (e.stdout?.toString() || '') + (e.stderr?.toString() || e.message);
  }
};
// (a stable path to node, so an update of it does not leave the service pointing at a folder that is gone)
const NODE = ['/usr/local/bin/node', '/usr/bin/node'].find((p) => fs.existsSync(p)) || process.execPath;

const cmd = process.argv[2] || 'on';
if (cmd === 'off') {
  sc('disable', '--now', UNIT);
  fs.rmSync(FILE, { force: true });
  sc('daemon-reload');
  console.log('He is stopped and will not start on his own.');
} else if (cmd === 'restart') {
  console.log(sc('restart', UNIT) || 'Restarted.');
} else if (cmd === 'status') {
  console.log(sc('is-active', UNIT).trim() || 'not installed');
  console.log(`log: ${LOG}`);
} else {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(
    FILE,
    `# Made by npm run server (scripts/server.mjs)
[Unit]
Description=Ignacious, the teddy bear
After=network-online.target

[Service]
WorkingDirectory=${ROOT}
ExecStart=${NODE} --env-file-if-exists=.env server/index.js
Environment=PATH=${path.dirname(NODE)}:/usr/local/bin:/usr/bin:/bin
Environment=BEAR_SERVICE=systemd
Environment=BEAR_UNIT=${UNIT}
Restart=on-failure
RestartSec=10
StandardOutput=append:${LOG}
StandardError=append:${LOG}

[Install]
WantedBy=default.target
`,
  );
  sc('daemon-reload');
  const out = sc('enable', '--now', UNIT);
  if (out.trim()) console.log(out.trim());
  console.log(`He is running (${sc('is-active', UNIT).trim()}), and starts again at every boot. Log: ${LOG}`);
}
