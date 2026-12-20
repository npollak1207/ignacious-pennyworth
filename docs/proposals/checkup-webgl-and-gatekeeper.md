# Proposal: Enable SwiftShader WebGL and Gatekeeper Preflight in Checkups

## Summary

On Linux, self-checkups (`server/selfwork.js`, `server/selfideas.js`) currently fail to inspect the 3D bear or test speech/chat:

1. **No WebGL in headless Chrome**: `browser(j)` in `server/selfwork.js` passes Metal GPU flags on macOS (`darwin`) and `[]` everywhere else, so headless Chrome on Linux (`HeadlessChrome/160.0.0.0`) launches without WebGL2/WebGL, falls back to the 2D SVG bear, and times out waiting for `window.__brumm?.world?.bear3d`.
2. **Broken test-copy-to-gatekeeper bridge on restart + no preflight check**: On Linux (`bwrap`), `ensureServer(j, { fresh: true })` (and `convoChecks`) kills the prior test copy without awaiting its exit, so the dying process's asynchronous `bridges.close()` unlinks the shared `to-<gate.port>.sock` right after the new copy creates it. Outbound requests from the test copy to `GEMINI_BASE_URL` then fail immediately with `fetch failed`, while no preflight check verifies the `test-copy -> gatekeeper` path before running `try_in_browser`, `talk_to_myself`, and `listen_to_myself`.

Because `server/selfwork.js`, `server/selfideas.js`, and `server/linuxbox.js` are protected files, this document proposes the exact changes for the maintainers.

---

## Evidence (Observed on This Linux Host)

### 1. Missing WebGL in `try_in_browser`
- **`server/selfwork.js:579-586`** (`browser(j)`):
  ```js
  const gpu = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
  r.browser ||= puppeteer.launch({ executablePath: exe, headless: 'new', args: [...gpu, '--no-first-run'] });
  ```
- By contrast, `scripts/world-shots.mjs:17` already passes `'--enable-unsafe-swiftshader'` when launching headless Chrome for 3D screenshots.
- Probing `try_in_browser` (`view: "phone"`) on this machine (`Mozilla/5.0 (X11; Linux x86_64) ... HeadlessChrome/160.0.0.0`) produced:
  - `errors: ["his world did not appear within 20 s"]` (from `lookAtMe` waiting on `window.__brumm?.world?.bear3d` at `server/selfwork.js:622`)
  - `value: {"hasWorld":false,"hasBear3d":false,"webgl2":false,"webgl":false,"renderer":null,"vendor":null}`
  - Screenshot confirmed `makeBear()` (`public/js/app.js:1241-1258`) fell back to the flat 2D SVG bear (`public/js/bear.js`), breaking 3D world load, `feet-on-floor`, `walk-to`, and 3D `video_ms` clips.

### 2. Test-copy gatekeeper unreachable (`fetch failed`)
- Calling `talk_to_myself` (`fresh: true`, then `fresh: false`) and `listen_to_myself` against the test copy produced:
  - `talk_to_myself` (`fresh: true`): `total_ms: 137`, `test_copy_spent_usd: 0`, `error: "error fetch failed"`, `its_log: ["07:04:52 gemini error undefined fetch failed"]`
  - `talk_to_myself` (`fresh: false`): `total_ms: 29`, `test_copy_spent_usd: 0`, `error: "error fetch failed"`, `its_log: ["07:05:37 gemini error undefined fetch failed"]`
  - `listen_to_myself`: `error: "Your test copy could not speak: error"`, `its_log: ["07:05:49 gemini error undefined fetch failed", "07:05:49 speech failed error"]`
- Inspecting `tmp/.bridge` inside the job sandbox showed:
  - `bridge files: [ [ 'from-34769.sock', true ], [ 'from-39233.sock', true ] ]`
  - **`to-<gate.port>.sock` was completely missing**, even though both `fromHost` sockets were present and the test copy answered HTTP requests on `fromHost`.
- **Root cause** (`server/selfwork.js:509-563` and `server/linuxbox.js:98-121`):
  1. `startGate(j)` (`server/selfwork.js:378-445`) caches one `r.gate` per job on `gate.port`.
  2. When `ensureServer(j, { fresh: true })` (or a server-code reload) restarts the test copy, `stopServer(j)` (`server/selfwork.js:509-516`) sends `SIGKILL` and returns **without waiting for the child process to exit**.
  3. `startCopy(j)` (`server/selfwork.js:554-562`) immediately calls `hostBridges(bridgeDir(j), { toHost: [gate.port], fromHost: [port] })` using the same `bridgeDir(j)` (`data/self/jobs/<id>/tmp/.bridge`) and the same `gate.port`, unlinking the old `to-<gate.port>.sock` and binding a new `net.Server` at that exact path, and attaches `child.once('exit', () => bridges.close())`.
  4. When the previously killed child finishes exiting asynchronously, its `bridges.close()` (`server/linuxbox.js:120`) calls `net.Server.close()` on the old UNIX socket server. In Node.js, `net.Server.close()` unlinks the socket file path even when a newer server has replaced it (reproduced in `run_node`: `before s1.close(), exists: true` -> `after s1.close(), exists: false`).
  5. `server/sandbox-bridge.mjs:19` then hits `ENOENT` on `to-<gate.port>.sock` for every connection to `GEMINI_BASE_URL` (`http://127.0.0.1:${gate.port}`), tearing down the socket immediately so `fetch()` throws `TypeError: fetch failed` in ~30 ms.
  6. The same asynchronous teardown race also affects `convoChecks(j)` (`server/selfwork.js:732-744, 789-790`), where `repliesFrom` (`before`) kills its child without awaiting exit right before `repliesFrom` (`after`) reuses `bridgeDir(j)` and `gate.port`.

---

## What to Change and Where

### 1. Launch `selfwork.js` Chromium with SwiftShader software WebGL on non-macOS (`server/selfwork.js`)
In `server/selfwork.js:579-586` (`browser(j)`):

```js
async function browser(j) {
  const r = live.get(j.id);
  const exe = chromePath();
  if (!exe) throw new Error('Chrome is not installed on this computer, so you cannot look at yourself.');
  const gpu =
    process.platform === 'darwin'
      ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
      : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'];
  r.browser ||= puppeteer.launch({ executablePath: exe, headless: 'new', args: [...gpu, '--no-first-run'] });
  return r.browser;
}
```

- **Why each flag**:
  - `--use-gl=angle --use-angle=swiftshader` selects ANGLE backed by SwiftShader instead of failing on absent hardware GL/EGL in headless Linux.
  - `--enable-webgl` and `--enable-unsafe-swiftshader` allow WebGL2 context creation in modern Chromium (which otherwise blocks software WebGL by default, as already worked around in `scripts/world-shots.mjs:17`).
  - `--ignore-gpu-blocklist` prevents Chromium from disabling WebGL on virtualized/headless GPUs.
  - `--disable-gpu-sandbox` matches `server/harness.js:61` so the SwiftShader GPU process can initialize cleanly inside Linux containers/systemd services.
- **Note on `lookAtMe` (`server/selfwork.js:622`)**: Software WebGL shader compilation on CPU is slower than Metal. Keep `deviceScaleFactor: 1` (already set in `VIEWS`) and consider raising the initial `waitForFunction(() => window.__brumm?.world?.bear3d, ...)` timeout on Linux from `20_000` to `30_000` ms (or passing `?quality=light` if needed on 2 vCPU hosts).
- **Optional sibling fix (`server/harness.js:61`)**: `harness.js` launches Chrome with `--disable-gpu-sandbox` but without SwiftShader flags; if skill UI checks ever exercise WebGL on Linux, apply the same conditional non-darwin flags there too.

### 2. Fix the Linux bridge socket unlink race (`server/selfwork.js`)
Eliminate the cross-copy socket collision in both places where test copies are restarted:

1. **Per-copy bridge directory in `startCopy(j, ...)` (`server/selfwork.js:554-563`)**:
   Instead of sharing `bridgeDir(j)` across successive test copies, give each `startCopy` invocation its own subdirectory, e.g.:
   ```js
   const copyBridgeDir = path.join(bridgeDir(j), `${name}-${port}`);
   const bridges = bridge ? await hostBridges(copyBridgeDir, bridge) : null;
   ```
   Pass `copyBridgeDir` to `sandboxSpawn(..., { ..., bridgeDir: copyBridgeDir })` (or compute it from a `bridgeSubdir` argument) so `insideBridgeCmd(copyBridgeDir, bridge)` and `hostBridges(copyBridgeDir, bridge)` point to a path unique to that child PID/port. On `child.once('exit', ...)`, call `bridges.close()` and `fs.rmSync(copyBridgeDir, { recursive: true, force: true })`.
2. **Await exit and close bridges deterministically in `stopServer(j)` (`server/selfwork.js:509-516`) and `repliesFrom(j)` (`server/selfwork.js:732-744`)**:
   In `stopServer(j)`, close `r.server.bridges?.close()` (if stored on `r.server`) and await `child` exit (with a short fallback timeout such as 2 s) before `ensureServer` proceeds. Do the same in `repliesFrom`'s `finally` block so `before` and `after` copies never overlap.

### 3. Add a fast, $0-cost gatekeeper preflight check (`server/selfwork.js` and `server/index.js`)
Checking `127.0.0.1:${gate.port}` from the host is **not sufficient**: in the observed failure, the gatekeeper on the host was healthy, and only the `sandbox -> to-<gate.port>.sock -> gatekeeper` hop was broken. The preflight must verify reachability **from inside the test copy** without hitting Google's API or spending budget.

1. **Add a $0 auth-checked ping route on the gatekeeper (`startGate(j)` in `server/selfwork.js:395-400`)**:
   Before the `POST` / `MODEL_CALL` check, allow `GET /_gate/ping` when `x-goog-api-key` matches `gate.token` or `gate.checkToken`:
   ```js
   if (req.method === 'GET' && u.pathname === '/_gate/ping' && kind) {
     res.writeHead(200, { 'content-type': 'application/json' });
     return res.end('{"ok":true}');
   }
   ```
   This does not call `selfHooks.google`, does not increment `gate.calls` or `gate.voices`, and keeps invalid tokens rejected with `403`.
2. **Expose a local test-copy-only gate check in `server/index.js` (active only when `process.env.GEMINI_BASE_URL` is set)**:
   Inside the authenticated/local `/api/` block (and only if `process.env.GEMINI_BASE_URL && isLocal(req)`), add `GET /api/_gate_ping`:
   ```js
   if (p === '/api/_gate_ping' && m === 'GET' && process.env.GEMINI_BASE_URL && isLocal(req)) {
     try {
       const r = await fetch(`${process.env.GEMINI_BASE_URL}/_gate/ping`, {
         headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '' },
         signal: AbortSignal.timeout(2000),
       });
       const body = await r.json().catch(() => ({}));
       return sendJSON(res, r.ok && body.ok ? 200 : 502, { ok: !!(r.ok && body.ok), status: r.status });
     } catch (e) {
       return sendJSON(res, 502, { ok: false, error: clip(e.message, 160) });
     }
   }
   ```
   Because `GEMINI_BASE_URL` is never set on the live bear, this route is completely inactive outside `selfwork.js` test copies.
3. **Run `preflightGate(j, srv)` before `try_in_browser`, `talk_to_myself`, `listen_to_myself` (and `call_myself`) in `server/selfwork.js`**:
   - Add `async function preflightGate(j, srv)`:
     - Calls `GET http://127.0.0.1:${srv.port}/api/_gate_ping` with a `2500` ms timeout.
     - If it returns `200 { ok: true }`, return `{ ok: true }` (~2-5 ms, $0 cost).
     - If `srv` was reused from an earlier tool call and fails preflight once, allow **one** clean `ensureServer(j, { fresh: true })` retry (in case an old bridge socket died) and re-check `/api/_gate_ping`.
     - If it still fails, check diagnostics (whether `r.gate?.server?.listening`, whether `to-${gate.port}.sock` exists on Linux) and throw/return an explicit, fast failure, e.g.:
       `Gatekeeper is not reachable from the test copy (${reason}).`
   - Call `await preflightGate(j, srv)` inside `ensureServer(j)` (after `startCopy` succeeds and on reused `r.server`) or directly at the top of `lookAtMe`, `talk`, `listen`, and `testCall`. Calling it in `ensureServer(j)` covers all four tools (`try_in_browser`, `talk_to_myself`, `listen_to_myself`, `call_myself`) in one place and guarantees a checkup catches a broken gatekeeper on its first tool call instead of failing partway through.

---

## How to Check It (Verification Steps)

1. **Automated tests (offline / `no-network.mjs`)**:
   - Add unit tests in `tests/selfwork.test.mjs`:
     - `startGate` answers `GET /_gate/ping` with `200 {"ok":true}` for `gate.token` / `gate.checkToken` and `403` for a wrong/missing key, with `gate.calls === 0` and no call to `selfHooks.google`.
     - On Linux (`skip: !linuxBox()`), restarting `ensureServer(j, { fresh: true })` (or `startCopy` twice on the same job/gate) leaves `to-<gate.port>.sock` intact and `preflightGate` returns `{ ok: true }` both before and after restart.
     - `preflightGate` fails in `< 2.5 s` with a clear error when the gatekeeper or bridge socket is unreachable, before `talk`, `listen`, or `lookAtMe` runs.
     - `browser()` builds SwiftShader launch args on non-darwin platforms (`--use-gl=angle`, `--use-angle=swiftshader`, `--enable-webgl`, `--enable-unsafe-swiftshader`, `--ignore-gpu-blocklist`, `--disable-gpu-sandbox`).
   - Run:
     ```bash
     node --test tests/selfwork.test.mjs tests/linuxbox.test.mjs
     npm test
     ```

2. **Verify 3D WebGL & clips (`try_in_browser` + `feet-on-floor`)**:
   - Run `try_in_browser` (`view: "phone"`) checking `webgl2`, `!!app?.world?.bear3d`, and `WEBGL_debug_renderer_info`: confirm `webgl2: true`, `hasWorld: true`, `hasBear3d: true`, `errors: []`, and SwiftShader renderer active.
   - Run `use_tool` (`name: "feet-on-floor"`): confirm it completes with real skinned-mesh foot contact and slide percentages instead of failing on missing `app.world`.
   - Run `try_in_browser` with `video_ms: 2500` (e.g. idle breathing/blinking, plus `walk-to` walking clip): confirm `clip.frames >= 2` and inspect the frame sheet to verify the 3D mohair bear and room render cleanly (not the 2D SVG bear).

3. **Verify voice (`listen_to_myself`) and live/typed talk (`talk_to_myself`, `call_myself`)**:
   - Run `talk_to_myself` (`fresh: true`, `messages: ["Hi!"]`): confirm `error: null`, non-empty `reply`, `first_words_ms > 0`, `test_copy_spent_usd > 0`, and no `gemini error undefined fetch failed` in `its_log`.
   - Run `listen_to_myself` (`text: "Hello, Sam."`): confirm a WAV `recording` returns with `measured.seconds > 0`, `listener` feedback is populated, and no `speech failed` appears in `its_log`.
   - Optionally run `call_myself` (`lines: ["Hi there, how are you?"]`) to confirm the WebSocket live-call relay over `toHost` also connects and returns `turns` with `he_said` and `answer_after_ms`.
   - Trigger a checkup (`POST /api/self/ideas/checkup`) and verify `report_findings` includes real 3D clips, `feet-on-floor` numbers, voice notes, and `talk_to_myself` observations rather than tool-infrastructure failures.

---

## What Could Go Wrong

- **CPU rendering latency under SwiftShader**: Software WebGL on a small (2 vCPU / 2 GB) Linux server can take longer to compile shaders and render frames, which could trigger the 20 s `world.bear3d` timeout or yield sparse `recordClip` frames. *Mitigation*: keep `deviceScaleFactor: 1`, consider a 30 s readiness timeout on non-darwin, and verify frame count in `recordClip` (`video_ms: 2500`).
- **Chromium binary / flag sensitivity**: Some Linux Chromium packages behave differently with `--use-gl=angle` vs `--use-gl=egl` or require `--disable-gpu-sandbox` depending on the distro package or container flags. *Mitigation*: test directly against the installed binary (`HeadlessChrome/160.0.0.0` / `CHROME_PATH`) and surface Chromium launch stderr if `browser()` fails.
- **Preflight vs. upstream Google credit/quota errors**: A $0 local ping (`/_gate/ping`) proves `test-copy -> bridge -> gatekeeper` connectivity, not that Google API billing/credits (`402`) or quotas (`429`) are available. *Mitigation*: keep the preflight $0-cost (no upstream Google call) and preserve clear `402`/`429` error surfacing in `talk`, `listen`, and `plainError` so billing depletion is never misdiagnosed as a bridge failure.
- **Bridge directory cleanup on `SIGKILL`**: Per-copy bridge folders (`<bridgeDir>/<name>-<port>`) could accumulate if the parent exits abruptly. *Mitigation*: remove each copy's subdir in `child.once('exit', ...)` after `bridges.close()`, with `removeCopy(j)` removing `j.dir` at the end of the job.
- **Test stubs without `/api/_gate_ping`**: If any future test stubs `startCopy` without running `server/index.js`, `/api/_gate_ping` would return `404`. *Mitigation*: `startCopy` always launches `server/index.js`, and `preflightGate` can treat `404` distinctly from `502`/network failure if needed (or tests mock/use `server/index.js`).
