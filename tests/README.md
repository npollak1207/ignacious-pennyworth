# Tests

```bash
node --test tests/          # about 3 seconds, offline, no API key needed
node --test tests/clock.test.mjs   # one file
BRUMM_TEST_VERBOSE=1 node --test tests/   # also show the server's own log lines
```

Plain `node:test` + `node:assert`, no extra dependencies. Tests marked `# TODO` (shown with ⚠) are known bugs
with a failing test waiting for a fix; they do not fail the run. Each `todo` string names the file and line.

| File | Covers |
|---|---|
| `clock.test.mjs` | `server/clock.js`: time zones, DST, day maths |
| `svgsafe.test.mjs` | `public/js/svgsafe.js`: the SVG allowlist |
| `sandbox.test.mjs` | `server/sandbox.js`: QuickJS abilities (results, storage, timeouts, no network) |
| `config.test.mjs` | `server/config.js`: what settings can change and how they are clamped |
| `moments.test.mjs` | `server/moments.js`: scheduling, inbox, push subscriptions, delivery routing |
| `moments-scheduler.test.mjs` | the scheduler with mocked time: repeats, DST, missed moments, routines, skills' daily checks |
| `skills.test.mjs` | `server/skills.js`: versions, approve/reject/rollback, storage, frame tokens, abilities |
| `frame.test.mjs` | `server/frame.js`: frame CSP and the `window.bear` bridge (run in `node:vm`) |
| `doctor.test.mjs` | `server/doctor.js`: error collection per version, no self-repair builds |
| `server.test.mjs` | the real server in a child process: static files, login, API, frames, `/live`, path traversal |
| `guard.test.mjs` | the suite's own network guard and the budget guard |

## Isolation rules

- **Never the real bear.** Every test file runs in its own process (the `node --test` default; do not use
  `--test-isolation=none`). Before importing any server module it calls `isolate()` from `helpers/env.mjs`,
  which points `BEAR_DATA_DIR` and `BEAR_BACKUP_DIR` at a fresh folder under the OS temp dir and deletes it
  afterwards. `load()` refuses to run if `server/util.js` resolved any other data folder. Nothing reads or
  writes `data/`, `.env`, the backups folder or `~/Library/LaunchAgents`.
- **Never the network.** `helpers/no-network.mjs` makes every non-loopback `fetch`, `http(s)` request,
  socket and WebSocket throw before any DNS lookup. It is imported by every unit-test process and preloaded
  (`node --import`) into the child server. `GEMINI_API_KEY` is always `test-key-not-real`, and test data folders
  use a $0 daily budget so Gemini helpers stop at the budget check anyway.
- **Never the live ports.** The integration server gets a random free port (never 8786-8788), `BEAR_LAN=0`,
  `BEAR_PASSPHRASE=test-pass`, a clean environment (nothing from your shell, `.env` is not loaded) and seeded
  "already done today" markers plus a placeholder outfit picture so its background timers start nothing
  (no backup, no Chrome, no proactive messages). It is stopped after the file.
- **Never real time.** The scheduler tests use `mock.timers` for `Date`, `setTimeout` and `setInterval`;
  nothing waits on the clock.
- Fixtures use the name "Sam".
