// Runs a program he wrote, in any language this computer has a compiler or interpreter for, inside macOS's own
// sandbox (Seatbelt, the same kind developer tools use). A program:
//   - cannot use the network at all;
//   - cannot read anything in the home folder (so not .env, not her chats, memories or photos) or anyone's
//     files: only the system, the installed toolchains and its own temporary folder;
//   - can write only inside its own temporary folder, which is deleted afterwards;
//   - is stopped after a time limit, a CPU limit, a memory limit (checked while it runs) and an output limit,
//     with every process it started.
// Files the program writes there (a picture, an SVG chart, a CSV, an HTML page) come back with the output, so
// he can show them in the chat.
// On a Linux server the same rules come from bubblewrap instead (linuxbox.js), with the compilers Linux has.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { log, clip } from './util.js';
import { linuxBox, boxArgs, treeKb, BWRAP } from './linuxbox.js';

const SANDBOX = '/usr/bin/sandbox-exec';
const PATHS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const MAX_OUT = 64 * 1024;
const MAX_FILE = 4 * 1024 * 1024;
const MAX_MEM_MB = 1024;
// Compiled system modules (Swift, clang, Deno) are kept between runs here, so only the first Swift program takes
// ten seconds to build. Nothing of hers is ever in it.
const CACHE = () => {
  const dir = path.join(fs.realpathSync(os.tmpdir()), 'bear-run-cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

// One entry per language: the file the code goes in, how to build it (optional) and how to run it. `$J` is the job folder.
const LANGS = {
  python: { names: ['python', 'py', 'python3'], file: 'main.py', bin: 'python3', run: ['python3', '-I', '-B', 'main.py'], version: ['python3', '--version'] },
  javascript: { names: ['javascript', 'js', 'node', 'nodejs'], file: 'main.js', bin: 'node', run: ['node', '--no-warnings', 'main.js'], version: ['node', '--version'] },
  typescript: { names: ['typescript', 'ts', 'deno'], file: 'main.ts', bin: 'deno', run: ['deno', 'run', '--quiet', '--no-prompt', '--allow-read=.', '--allow-write=.', 'main.ts'], version: ['deno', '--version'], env: { DENO_DIR: '$C/deno', DENO_NO_UPDATE_CHECK: '1', NO_COLOR: '1' } },
  ruby: { names: ['ruby', 'rb'], file: 'main.rb', bin: 'ruby', run: ['ruby', '--disable-gems', 'main.rb'], version: ['ruby', '--version'] },
  perl: { names: ['perl', 'pl'], file: 'main.pl', bin: 'perl', run: ['perl', 'main.pl'], version: ['perl', '-e', 'print $^V'] },
  php: { names: ['php'], file: 'main.php', bin: 'php', run: ['php', '-n', 'main.php'], version: ['php', '-n', '-r', 'echo PHP_VERSION;'] },
  bash: { names: ['bash', 'shell', 'sh'], file: 'main.sh', bin: 'bash', run: ['bash', 'main.sh'], version: ['bash', '-c', 'echo $BASH_VERSION'] },
  zsh: { names: ['zsh'], file: 'main.zsh', bin: 'zsh', run: ['zsh', '-f', 'main.zsh'], version: ['zsh', '--version'] },
  c: { names: ['c'], file: 'main.c', bin: '$CLANG', build: ['$CLANG', '-isysroot', '$SDK', '-O2', '-std=c17', '-Wall', '-o', 'main', 'main.c', '-lm'], run: ['./main'], version: ['$CLANG', '--version'], env: { CLANG_MODULE_CACHE_PATH: '$C/mc', SDKROOT: '$SDK' } },
  cpp: { names: ['cpp', 'c++', 'cxx'], file: 'main.cpp', bin: '$CLANGXX', build: ['$CLANGXX', '-isysroot', '$SDK', '-O2', '-std=c++20', '-Wall', '-o', 'main', 'main.cpp'], run: ['./main'], version: ['$CLANGXX', '--version'], env: { CLANG_MODULE_CACHE_PATH: '$C/mc', SDKROOT: '$SDK' } },
  objc: { names: ['objc', 'objective-c', 'objectivec'], file: 'main.m', bin: '$CLANG', build: ['$CLANG', '-isysroot', '$SDK', '-O2', '-fobjc-arc', '-framework', 'Foundation', '-o', 'main', 'main.m'], run: ['./main'], version: ['$CLANG', '--version'], env: { CLANG_MODULE_CACHE_PATH: '$C/mc', SDKROOT: '$SDK' } },
  swift: { names: ['swift'], file: 'main.swift', bin: '$SWIFTC', build: ['$SWIFTC', '-sdk', '$SDK', '-O', '-module-cache-path', '$C/mc', '-o', 'main', 'main.swift'], run: ['./main'], version: ['$SWIFTC', '--version'], env: { CLANG_MODULE_CACHE_PATH: '$C/mc', SDKROOT: '$SDK' } },
  java: { names: ['java'], file: 'Main.java', bin: '$JAVA_HOME/bin/java', run: ['$JAVA_HOME/bin/java', '-XX:-UsePerfData', '-Xshare:auto', '-Xmx512m', '-Xss8m', 'Main.java'], version: ['$JAVA_HOME/bin/javac', '--version'], env: { JAVA_HOME: '$JAVA_HOME' }, slow: 10 },
  go: { names: ['go', 'golang'], file: 'main.go', bin: 'go', build: ['go', 'build', '-o', 'main', 'main.go'], run: ['./main'], version: ['go', 'version'], env: { GOCACHE: '$C/gocache', GOPATH: '$C/gopath', GOTOOLCHAIN: 'local', GOPROXY: 'off', GOTELEMETRY: 'off', CGO_ENABLED: '0' } },
  rust: { names: ['rust', 'rs'], file: 'main.rs', bin: 'rustc', build: ['rustc', '-O', '-C', 'linker=$CLANG', '-o', 'main', 'main.rs'], run: ['./main'], version: ['rustc', '--version'], env: { SDKROOT: '$SDK' } },
  kotlin: { names: ['kotlin', 'kt', 'kts'], file: 'main.kts', bin: 'kotlinc', run: ['kotlinc', '-script', 'main.kts'], version: ['kotlinc', '-version'], env: { JAVA_OPTS: '-Xmx640m -XX:-UsePerfData' }, slow: 25 },
  lua: { names: ['lua'], file: 'main.lua', bin: 'lua', run: ['lua', 'main.lua'], version: ['lua', '-v'] },
  r: { names: ['r', 'rscript'], file: 'main.R', bin: 'Rscript', run: ['Rscript', '--vanilla', 'main.R'], version: ['Rscript', '--version'] },
  julia: { names: ['julia', 'jl'], file: 'main.jl', bin: 'julia', run: ['julia', '--startup-file=no', '--history-file=no', 'main.jl'], version: ['julia', '--version'], env: { JULIA_DEPOT_PATH: '$C/julia:', JULIA_PKG_OFFLINE: 'true' }, slow: 10 },
  haskell: { names: ['haskell', 'hs', 'ghc'], file: 'main.hs', bin: 'runghc', run: ['runghc', 'main.hs'], version: ['ghc', '--version'], slow: 10 },
  sql: { names: ['sql', 'sqlite'], file: 'main.sql', bin: 'sqlite3', run: ['sqlite3', '-batch', '-bail', '-header', '-column', ':memory:', '.read main.sql'], version: ['sqlite3', '--version'] },
  tcl: { names: ['tcl'], file: 'main.tcl', bin: 'tclsh', run: ['tclsh', 'main.tcl'], version: ['tclsh'] },
  awk: { names: ['awk'], file: 'main.awk', bin: 'awk', run: ['awk', '-f', 'main.awk'], version: ['awk', '--version'] },
};

// On Linux: gcc or clang without Apple's SDK, Rust's own linker, and no Objective-C or Swift.
const ON_LINUX = process.platform === 'linux';
if (ON_LINUX) {
  LANGS.c = { ...LANGS.c, build: ['$CLANG', '-O2', '-std=c17', '-Wall', '-o', 'main', 'main.c', '-lm'], env: {} };
  LANGS.cpp = { ...LANGS.cpp, build: ['$CLANGXX', '-O2', '-std=c++20', '-Wall', '-o', 'main', 'main.cpp'], env: {} };
  LANGS.rust = { ...LANGS.rust, build: ['rustc', '-O', '-o', 'main', 'main.rs'], env: {} };
  delete LANGS.objc;
  delete LANGS.swift;
}

// Apple's /usr/bin/clang, swiftc and java are small launchers that look things up in places the sandbox keeps
// closed, so the real compilers, the SDK and the Java runtime are found once, outside it, and called directly.
let tc = null;
function toolchain() {
  if (tc) return tc;
  const ask = (cmd, args) => {
    try {
      return execFileSync(cmd, args, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return '';
    }
  };
  if (ON_LINUX) {
    const find = (...bins) => bins.map((b) => PATHS.map((d) => path.join(d, b)).find((p) => fs.existsSync(p))).find(Boolean) || '';
    const javac = find('javac');
    tc = { CLANG: find('clang', 'gcc'), CLANGXX: find('clang++', 'g++'), SWIFTC: '', SDK: '', JAVA_HOME: javac ? path.dirname(path.dirname(fs.realpathSync(javac))) : '' };
    return tc;
  }
  tc = { CLANG: ask('/usr/bin/xcrun', ['--find', 'clang']), CLANGXX: ask('/usr/bin/xcrun', ['--find', 'clang++']), SWIFTC: ask('/usr/bin/xcrun', ['--find', 'swiftc']), SDK: ask('/usr/bin/xcrun', ['--show-sdk-path']), JAVA_HOME: ask('/usr/libexec/java_home', []) };
  for (const k of Object.keys(tc)) if (tc[k] && !fs.existsSync(tc[k])) tc[k] = '';
  return tc;
}
const fill = (x, job = '') => {
  const t = toolchain();
  return String(x).replace(/\$(CLANGXX|CLANG|SWIFTC|SDK|JAVA_HOME)/g, (_, k) => t[k] || `/missing/${k}`).replace('$J', job).replace('$C', CACHE());
};
const which = (bin) => {
  if (bin.startsWith('$')) {
    const p = fill(bin);
    return p.includes('/missing/') || !fs.existsSync(p) ? null : p;
  }
  return PATHS.map((d) => path.join(d, bin)).find((p) => fs.existsSync(p)) || null;
};

let detected = null;
let detecting = null;
const execFileP = promisify(execFile);
// (Not from inside the sandbox where he checks changes to himself: a sandbox cannot be started inside another.)
const sandboxed = () => (process.platform === 'darwin' && fs.existsSync(SANDBOX)) || linuxBox();
const usable = () => (sandboxed() && !process.env.BEAR_IN_SANDBOX ? Object.entries(LANGS).filter(([id, L]) => which(L.bin)) : []);
const row = (id, L, version = '') => ({ id, names: L.names, file: L.file, version: clip(String(version).replace(/^info:\s*/, '').replace(/\s+/g, ' '), 80), compiled: !!L.build });

// The languages this computer can run now. The version check runs in the background (a JVM or R takes a few
// seconds to answer, and the server must never wait on it); until it is done, the installed ones are listed.
export function languages() {
  if (detected) return detected;
  detectLanguages();
  return usable().map(([id, L]) => row(id, L));
}

export function detectLanguages() {
  if (detecting) return detecting;
  detecting = (async () => {
    const rows = await Promise.all(
      usable().map(async ([id, L]) => {
        if (id === 'tcl') return row(id, L, 'Tcl');
        // macOS ships stubs for java and swift that only offer to install them; a version check tells them apart.
        try {
          const { stdout, stderr } = await execFileP(which(L.version[0]) || fill(L.version[0]), L.version.slice(1), { timeout: 30000, encoding: 'utf8' });
          return row(id, L, (String(stdout).trim() || String(stderr).trim()).split('\n')[0]);
        } catch {
          return null;
        }
      }),
    );
    detected = rows.filter(Boolean);
    return detected;
  })();
  return detecting;
}

export function resolveLanguage(name) {
  const n = String(name || '').trim().toLowerCase();
  for (const [id, L] of Object.entries(LANGS)) if (id === n || L.names.includes(n)) return id;
  return null;
}

// The sandbox rules for one job folder.
function profile(job, cache) {
  const q = (p) => JSON.stringify(p);
  const t = toolchain();
  // The Java runtime may live in ~/Library/Java: only that one folder is readable, never the rest of the home folder.
  const jdk = t.JAVA_HOME ? path.dirname(path.dirname(fs.realpathSync(t.JAVA_HOME))) : null;
  const reads = [cache, '/usr', '/bin', '/sbin', '/System', '/Library', '/opt/homebrew', '/usr/local', '/Applications/Xcode.app', '/private/etc', '/private/var/db/timezone', '/private/var/db/xcode_select_link', '/private/var/select', '/dev', jdk, t.SDK && fs.realpathSync(t.SDK), job].filter((p) => p && (p === job || fs.existsSync(p)));
  return `(version 1)
(deny default)
(allow process-exec process-fork)
(allow signal (target same-sandbox))
(allow sysctl-read)
(allow file-read-metadata)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.notification_center") (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.system.logger") (global-name "com.apple.coreservices.launchservicesd"))
(allow ipc-posix-shm-read-data ipc-posix-shm-read-metadata)
(allow file-read* (literal "/") ${reads.map((p) => `(subpath ${q(p)})`).join(' ')})
(allow file-write* (subpath ${q(job)}) (subpath ${q(cache)}) (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/dtracehelper"))
(allow file-ioctl (subpath "/dev"))
(deny network*)
`;
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', html: 'text/html', csv: 'text/csv', txt: 'text/plain', json: 'application/json', md: 'text/markdown' };

// Runs one step (build or run) in the sandbox. Resolves { code, stdout, stderr, ms, timedOut, killed }.
function step(job, argv, { stdin = '', timeoutSec, cpuSec, env }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const sb = path.join(job, '.sandbox.sb');
    const bin = argv[0].startsWith('./') || argv[0].startsWith('/') ? argv[0] : which(argv[0]) || argv[0];
    // ulimit: CPU seconds, 64 MB per written file, 256 open files, and a cap on processes (a few dozen more than
    // this user already runs; counted out here because ps does not work inside the sandbox), so a runaway fork
    // cannot fill the machine.
    let procs = 2000;
    try {
      procs = execFileSync('/bin/ps', ['-U', String(process.getuid()), '-o', 'pid='], { encoding: 'utf8', timeout: 1000 }).trim().split('\n').length + 64;
    } catch {}
    const guard = `ulimit -t ${cpuSec} 2>/dev/null; ulimit -f 131072 2>/dev/null; ulimit -n 256 2>/dev/null; ulimit -u ${procs} 2>/dev/null; exec "$@"`;
    const box = linuxBox() ? [BWRAP, [...boxArgs({ rw: [job, CACHE()], cwd: job }), '/bin/sh', '-c', guard, 'run', bin, ...argv.slice(1)]] : [SANDBOX, ['-f', sb, '/bin/sh', '-c', guard, 'run', bin, ...argv.slice(1)]];
    const child = spawn(box[0], box[1], { cwd: job, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let killed = '';
    const take = (which) => (d) => {
      if (which === 'out') stdout = (stdout + d).slice(0, MAX_OUT + 1);
      else stderr = (stderr + d).slice(0, MAX_OUT + 1);
      if (stdout.length > MAX_OUT && !killed) stop('output');
    };
    const stop = (why) => {
      killed ||= why;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    };
    child.stdout.on('data', take('out'));
    child.stderr.on('data', take('err'));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
    const timer = setTimeout(() => stop('time'), timeoutSec * 1000);
    // Memory: macOS has no hard per-process memory limit, so the group's memory is checked while it runs.
    // (On Linux the sandbox's processes are in a session of their own: counted by who started whom.)
    const mem = setInterval(() => {
      if (linuxBox()) {
        if (treeKb(child.pid) > MAX_MEM_MB * 1024) stop('memory');
        return;
      }
      try {
        const rows = execFileSync('/bin/ps', ['-o', 'pgid=,rss=', '-A'], { encoding: 'utf8', timeout: 1000 });
        let kb = 0;
        for (const r of rows.split('\n')) {
          const [g, rss] = r.trim().split(/\s+/).map(Number);
          if (g === child.pid) kb += rss || 0;
        }
        if (kb > MAX_MEM_MB * 1024) stop('memory');
      } catch {}
    }, 400);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      clearInterval(mem);
      resolve({ code: code ?? (signal ? 128 : 1), signal, stdout, stderr, ms: Date.now() - started, killed });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      clearInterval(mem);
      resolve({ code: 1, stdout, stderr: `${stderr}${e.message}`, ms: Date.now() - started, killed });
    });
  });
}

const tidy = (s, job) => String(s || '').split(job + '/').join('').split(job).join('.');

// Runs `code` in `language`. `files` are extra input files ({ name: text }). Returns
// { ok, language, version, exitCode, stdout, stderr, phase: 'build'|'run', ms, stopped, files: [{ name, mime, bytes, base64 }] }.
export async function runCode({ language, code, stdin = '', files = {}, timeoutSec = 20 }) {
  const id = resolveLanguage(language);
  const have = languages();
  if (!have.length) return { ok: false, error: 'Running programs needs a sandbox (macOS, or Linux with bubblewrap); this computer cannot do it.' };
  const lang = have.find((l) => l.id === id);
  if (!lang) return { ok: false, error: `${language} is not installed on this computer. It can run: ${have.map((l) => l.id).join(', ')}.` };
  const L = LANGS[id];
  const src = String(code || '');
  if (!src.trim()) return { ok: false, error: 'There is no code to run.' };
  if (src.length > 200_000) return { ok: false, error: 'That program is too long to run here (over 200 KB).' };
  const job = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bear-run-')));
  const started = Date.now();
  try {
    const cache = CACHE();
    if (!linuxBox()) fs.writeFileSync(path.join(job, '.sandbox.sb'), profile(job, cache));
    fs.writeFileSync(path.join(job, L.file), src);
    for (const [name, text] of Object.entries(files || {}).slice(0, 10)) {
      const safe = path.basename(String(name)).replace(/[^\w.-]/g, '_');
      if (safe && safe !== L.file && !safe.startsWith('.')) fs.writeFileSync(path.join(job, safe), String(text).slice(0, 1_000_000));
    }
    const before = new Set(fs.readdirSync(job));
    const env = { PATH: PATHS.join(':'), HOME: job, TMPDIR: `${job}/`, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', TERM: 'dumb', PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' };
    for (const [k, v] of Object.entries(L.env || {})) env[k] = fill(v, job);
    const limit = Math.max(2, Math.min(60, +timeoutSec || 20));
    const sub = (a) => a.map((x) => fill(x, job));
    let phase = 'run';
    let r;
    if (L.build) {
      phase = 'build';
      r = await step(job, sub(L.build), { timeoutSec: 60, cpuSec: 60, env });
      if (r.code === 0 && !r.killed) {
        phase = 'run';
        r = await step(job, sub(L.run), { stdin: String(stdin || ''), timeoutSec: limit, cpuSec: limit, env });
      }
    } else r = await step(job, sub(L.run), { stdin: String(stdin || ''), timeoutSec: limit + (L.slow || 0), cpuSec: limit + 10 + (L.slow || 0) * 2, env });
    // What the program made: new files at the top level of its folder.
    const made = [];
    for (const name of fs.readdirSync(job)) {
      if (before.has(name) || name.startsWith('.') || name === 'main' || made.length >= 6) continue;
      const p = path.join(job, name);
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.size > MAX_FILE) continue;
      const ext = name.split('.').pop().toLowerCase();
      if (!MIME[ext]) continue;
      made.push({ name, mime: MIME[ext], bytes: st.size, base64: fs.readFileSync(p).toString('base64') });
    }
    const stopped = r.killed === 'time' ? `stopped after ${limit} seconds` : r.killed === 'memory' ? `stopped: it used more than ${MAX_MEM_MB} MB of memory` : r.killed === 'output' ? 'stopped: it printed more than 64 KB' : r.signal === 'SIGXCPU' ? 'stopped: CPU time limit' : '';
    return {
      ok: r.code === 0 && !r.killed,
      language: id,
      version: lang.version,
      phase,
      exitCode: r.code,
      stdout: clip(tidy(r.stdout, job), MAX_OUT),
      stderr: clip(tidy(r.stderr, job), 8000),
      stopped,
      ms: Date.now() - started,
      files: made,
    };
  } catch (e) {
    log('code run failed', e.message);
    return { ok: false, error: clip(e.message, 300) };
  } finally {
    fs.rmSync(job, { recursive: true, force: true });
  }
}

export const _test = { profile, LANGS };
