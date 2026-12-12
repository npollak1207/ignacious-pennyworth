# Building on me

How a new ability goes into Ignacious, from the server to the screen, the tests and the pictures. He reads this
every time he works on himself (server/selfwork.js puts it in his instructions); it is also for anyone else
working on him. It is the same recipe every one of his abilities so far was built by.

## Before you start

- Look for what is there already: the README's "What's in it" table, then `search_code` in `server/` and
  `public/js/`. Grow the module that is closest rather than starting a second one that does nearly the same.
- Read the module you will sit next to and copy its shape: its comments, names, hooks and tests.
- Decide what she will actually do: say something to him, tap something, or simply notice something. Build that
  path first, end to end, then the rest.

## An ability he uses while they talk (a tool)

1. A module in `server/`, one file named for what it does. At the top, a comment in plain English: what it does
   for her, what it keeps, and when it runs on its own.
2. What it keeps goes in `data/<name>.json`, through `dataPath`, `readJSON` and `writeJSON` from `util.js`. Never
   in the repo. Anything secret is chmod 600 and goes nowhere but where it belongs.
3. Hooks for what a test has to replace: `export const nameHooks = { now: () => Date.now(), deliver, ... }`.
4. The tool, in the same shape as the others: `export function nameDeclarations()` (each with `name`,
   `description`, `parametersJsonSchema`), `export const NAME_TOOLS = new Set([...])` and
   `export async function runNameTool(name, args, fx)`. A description says when to use it, in the words she
   would use. Answers are small objects: `{ ok: true, ... , note: 'what to tell her' }` or `{ ok: false, error }`.
5. Wire it into `server/brain.js`: import it, spread the declarations in `tools()`, dispatch it in
   `executeTool`, and add one short line to his instructions saying when to use it.
6. Give it a step line in `server/steps.js` (`LABELS`): the few words she sees while he uses it
   ("Looking back", "Checking what is set up"). Without one she sees "Using the tool name".
7. Something he does on his own at a time of day: `routine(name, { at: 'HH:MM', windowMin, enabled, run })` from
   `server/moments.js`. He tells her with `deliver({ kind, text, action })`; a note is at most 600 characters, so
   keep lists short. An action can be `{ type: 'ask', label, text }` (one tap sends her a message to him) or
   `{ type: 'open_self' }`.
8. Started from `server/index.js` with an `initName()` next to the others.

## A screen, or part of one

1. Routes in `server/index.js`, inside the `/api/` part (it is behind her login). GET gives the state; POST
   changes it; a request that makes no sense gets a 400 with an `error` she can read.
2. If the app needs it the moment it opens, add it to the state object (`/api/state`).
3. The app side is a plain ES module in `public/js/` (no build step). Use the helpers in `ui.js`: `$`, `esc`,
   `api`, `toast`, `openSheet`, `closeSheet`. Put every piece of text through `esc()`. Icons come from `icons.js`:
   use only names that are there.
4. Markup in `public/index.html`. A sheet is `<section class="sheet" id="sheetName" hidden>`; a group in Settings
   is a `fieldset` in `#settingsForm`, with its words in the same plain style as the others.
5. Styles go at the end of `public/css/app.css`, with the variables already there (colours, `--safe-b`,
   `--safe-t`). Anything fixed on the screen must hide while a sheet is open
   (`body:has(.sheet:not([hidden])) .thing { display: none; }`) and must never cover his face, the name card, his
   speech bubble, the dock or the chat. On a phone, a bar sits just above the dock; on a wide screen, to the side.
6. A new file in `public/` goes in `SHELL` in `public/sw.js`, and `CACHE` (`brumm-shell-vNN`) goes up by one;
   otherwise her phone keeps the old app.
7. Words she reads: short, warm and plain, with no technical terms. She is "you" on her screens; he is "he" in
   Settings and "I" when he speaks. No emoji.

## Checking it (every time)

- Tests in `tests/<area>.test.mjs`, with `node:test`: `isolate('<label>', { config: QUIET_CONFIG })` before
  `load()`; replace the model and the clock with hooks; no network; never import `server/index.js`. One test per
  behaviour, named as a sentence about what she gets. Run the tests for what you changed, then all of them.
- Look at it with `try_in_browser`, at `phone` and at `wide`: with the new thing showing, with the chat open, and
  with Settings open. Look for overlap, words cut off, buttons that wrap onto two lines, and what an empty state
  looks like. No errors in the page.
- A test copy of you has made-up data: seed what you need through your new routes or files first.
- The README: a row in "What's in it" (what it does for her, in plain words, and its files), and its data file in
  "Data".

## Making him more alive

- His body and room are three.js in `public/js/world/`; how he moves, breathes, blinks and looks is there. His
  moods, words and timing are in `server/brain.js` and `server/live.js`; his voice in `server/gemini.js` and
  `public/js/speech-pieces.js`.
- Before you change how he moves or looks, record a clip of it (`try_in_browser` with `video_ms`), and the same
  clip after. Measure what you can (how often he blinks, how far his feet slide, how long he stays still) and say
  the numbers before and after.
- Small and alive beats big and busy: a breath, a glance at her, a pause before a hard answer, a little reaction
  while she talks. Nothing that loops so regularly it looks mechanical; vary timings a little.
- Keep it light on the phone: no new per-frame work that costs much, and stop when he is not on the screen.
- How he talks: a change to his instructions or replies is checked by the conversation checks; add a case to
  `evals/talk-cases.json` for what should stay true.

## So you can tell whether she uses it

Two weeks after something you built goes in, you look at how often she used it (server/usage.js). It is counted by
what it adds: a tool wired into brain.js (`case 'your_tool':`), a route in the server (`'/api/your-thing'`), or a
screen in the app (`id="sheetYourThing"` opened with `openSheet('sheetYourThing')`). Build new abilities in those
shapes, or nobody can tell whether she uses them.

## A proposal (for what you cannot change)

The files that keep his self-programming safe (`server/selfwork.js`, `server/selfideas.js`, this recipe, the
sandboxes and the guard) cannot be changed by him. A better way of working that needs them is written up in
`docs/proposals/<short-name>.md`: what to change and where, why (with the evidence), how to check it, and what
could go wrong. The people who look after him read it and decide.

## Rules that never bend

- Her name is never in the code, the tests or the docs (the tests call her Sam). No keys, email addresses, home
  addresses, or real people's names anywhere.
- Never weaken a safety: logins and passkeys, her approvals, the sandboxes, her privacy, what skills may do.
- No new packages. Nothing put on the internet. No new paid accounts or keys.
- Change only what the goal needs, in the style of the code around it. Do not reformat lines you did not change.

## Things learned the hard way

- A card or bar that floats over the room: check it at both sizes and with every sheet open; it was hidden
  behind, or covering, something every time it was not.
- In a test in the browser, answer `/api/tts` with a stand-in: her daily speech allowance is small.
- `executeTool` adds a step line of its own to what a tool sends back: in a test, look for the result by its type.
- Text from a model can be long: clip it before it goes into a note, a title or a button.
- Times: her timezone is in the config; keep ISO strings; a reminder in the past is said at once, with when she
  asked for it.
- A switch she can turn off is better than a feature she cannot. When something runs on its own, say so on the
  screen where it can be switched off.
