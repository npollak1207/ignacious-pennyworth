// The guard for a change he made to himself (server/selfwork.js starts it, on its own, so it outlives him).
// It restarts him and checks that he comes back and stays up. If he does not, it takes the change out again
// (git revert, so nothing is lost), restarts him as he was, and leaves a note he reads when he wakes.
//   node scripts/self-guard.mjs <guard.json>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const recFile = process.argv[2];
const rec = JSON.parse(fs.readFileSync(recFile, 'utf8'));
const out = path.join(path.dirname(recFile), 'guard-result.json');
const domain = `gui/${process.getuid()}`;
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), 'self-guard', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function restart() {
  try {
    // (launchd on a Mac; systemd's user service on a Linux server)
    if (rec.service === 'systemd') execFileSync('systemctl', ['--user', 'restart', rec.unit || 'ignacious.service'], { stdio: 'ignore' });
    else execFileSync('launchctl', ['kickstart', '-k', `${domain}/${rec.label}`], { stdio: 'ignore' });
  } catch (e) {
    say('restart failed', e.message);
  }
}
async function up(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(`http://127.0.0.1:${rec.port}/manifest.webmanifest`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return true;
    } catch {}
    await sleep(1000);
  }
  return false;
}
// Up, and still up a little later (a crash a few seconds after starting counts as not coming back).
async function healthy() {
  if (!(await up(45_000))) return false;
  await sleep(15_000);
  return up(10_000);
}
function write(result) {
  fs.writeFileSync(out, JSON.stringify({ id: rec.id, commit: rec.commit, why: rec.why, at: Date.now(), ...result }, null, 2));
}

await sleep(1500);
say(rec.why, rec.commit.slice(0, 7), 'restarting');
restart();
if (await healthy()) {
  say('he is back and well');
  write({ ok: true });
} else {
  say('he did not come back well; taking the change out');
  let note = '';
  try {
    execFileSync('git', ['revert', '--no-edit', rec.commit], { cwd: rec.root, stdio: 'ignore', env: { ...process.env, ...rec.author } });
  } catch (e) {
    note = `Taking it out failed (${e.message}); he needs a hand.`;
    try {
      execFileSync('git', ['revert', '--abort'], { cwd: rec.root, stdio: 'ignore' });
    } catch {}
  }
  restart();
  const back = await healthy();
  say(back ? 'he is back as he was' : 'he is still not well');
  write({ ok: false, reverted: !note, back, note: note || (back ? '' : 'He did not come back even without the change.') });
}
