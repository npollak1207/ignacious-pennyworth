// Keeps the Mac from going to sleep while it is plugged in, so the bear can keep his appointments and
// answer her phone. Uses macOS's own `caffeinate -s` (system sleep is prevented only on AC power; on battery
// the Mac sleeps as usual), tied to this server's process with -w so it can never outlive it.
// Closing the lid still sleeps a MacBook unless it has power and an external display.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { config } from './config.js';
import { log } from './util.js';

const CAFFEINATE = '/usr/bin/caffeinate';
let child = null;

export function keepAwakeActive() {
  return !!child && child.exitCode === null && child.signalCode === null;
}

export function applyKeepAwake() {
  const want = config().keepAwake !== false && process.platform === 'darwin' && fs.existsSync(CAFFEINATE);
  if (want && !keepAwakeActive()) {
    try {
      const c = spawn(CAFFEINATE, ['-s', '-w', String(process.pid)], { stdio: 'ignore' });
      c.on('error', (e) => log('sleep guard failed', e.message));
      c.on('exit', () => {
        if (child === c) child = null;
      });
      c.unref();
      child = c;
      log('sleep guard on: the Mac stays awake while plugged in');
    } catch (e) {
      log('sleep guard failed', e.message);
    }
  } else if (!want && child) {
    stopKeepAwake();
    log('sleep guard off');
  }
  return keepAwakeActive();
}

export function stopKeepAwake() {
  const c = child;
  child = null;
  try {
    c?.kill('SIGTERM');
  } catch {}
}
