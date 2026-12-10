#!/usr/bin/env node
// Starts the bear automatically when you log in to this Mac, and restarts him if he ever crashes.
//   npm run autostart            install and start now
//   npm run autostart -- off     stop and remove
//   npm run autostart -- restart restart (after an update)
//   npm run autostart -- status
// Logs go to logs/bear.log in the project.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.error('Auto-start is set up with macOS launchd; on other systems use a service manager (e.g. systemd).');
  process.exit(1);
}
const LABEL = 'com.ignacious.bear';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const LOG = path.join(ROOT, 'logs', 'bear.log');
const domain = `gui/${process.getuid()}`;
const lc = (...a) => {
  try {
    return execFileSync('launchctl', a, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } catch (e) {
    return e.stderr?.toString() || e.message;
  }
};
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

// Is the bear's caffeinate (keepAwake in Settings) holding a sleep assertion right now?
function sleepGuard(bearPid) {
  let a;
  try {
    a = execFileSync('/usr/bin/pmset', ['-g', 'assertions'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch {
    return 'unknown (pmset failed)';
  }
  for (const [, pid] of a.matchAll(/pid (\d+)\(caffeinate\):[^\n]*PreventSystemSleep/g)) {
    let args = '';
    try {
      args = execFileSync('/bin/ps', ['-o', 'args=', '-p', pid], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    } catch {}
    if (bearPid ? args.includes(`-w ${bearPid}`) : / -s\b/.test(args)) return `on: the Mac stays awake while plugged in (caffeinate pid ${pid}); on battery it sleeps as usual`;
  }
  return bearPid ? 'off (keep awake is switched off in Settings, or the running bear is older than that setting: npm run autostart -- restart)' : 'off';
}
const cmd = process.argv[2] || 'on';

if (cmd === 'off') {
  lc('bootout', `${domain}/${LABEL}`);
  fs.rmSync(PLIST, { force: true });
  console.log('Auto-start removed; the bear is stopped.');
} else if (cmd === 'restart') {
  console.log(lc('kickstart', '-k', `${domain}/${LABEL}`) || 'Restarted.');
} else if (cmd === 'status') {
  const out = lc('print', `${domain}/${LABEL}`);
  console.log(/state = (\w+)/.exec(out)?.[0] || 'not installed');
  console.log(`sleep guard: ${sleepGuard(/\bpid = (\d+)/.exec(out)?.[1])}`);
  console.log(`log: ${LOG}`);
} else {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.writeFileSync(
    PLIST,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${x(process.execPath)}</string>
    <string>--env-file-if-exists=.env</string>
    <string>server/index.js</string>
  </array>
  <key>WorkingDirectory</key><string>${x(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${x(path.dirname(process.execPath))}:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${x(LOG)}</string>
  <key>StandardErrorPath</key><string>${x(LOG)}</string>
</dict>
</plist>
`,
  );
  lc('bootout', `${domain}/${LABEL}`);
  const out = lc('bootstrap', domain, PLIST);
  if (out.trim()) console.log(out.trim());
  console.log(`Auto-start is on: the bear starts when you log in and restarts if he crashes.\nLog: ${LOG}`);
}
