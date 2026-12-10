# Ignacious Pennyworth III

A teddy bear who lives on my girlfriend's phone. He talks out loud in real time, remembers what matters to her, and
**programs his own new skills**: she asks for something ("make me a game where I catch honey drops"), and he
writes it, paints its pictures, tests it in a real browser, looks at the screenshots, fixes what he sees, and
hands it to her to try. Nothing he builds goes live until she taps **Keep it**.

He also has a life between conversations: he says good morning, keeps the reminders she asks for, fixes his own
apps when they break, suggests new things to build, decorates his room with what he has learned, and designs
his own clothes for the seasons.

Runs on Google Gemini. Plain Node, no build step. Everything runs on this Mac; nothing is hosted online.

## Run it

```bash
npm install
echo "GEMINI_API_KEY=..." > .env      # already set up on Nick's Mac (chmod 600, git-ignored)
npm start                             # http://127.0.0.1:8787
npm run autostart                     # or: start at login and restart after a crash (macOS launchd)
```

Google Chrome must be installed: the bear uses it to test the skills he writes and to try on his outfits.

| Command | What it does |
|---|---|
| `npm start` | Runs the bear in this terminal. |
| `npm run autostart` | Starts him at login and restarts him if he crashes (`-- off`, `-- restart`, `-- status`). Log: `logs/bear.log`. |
| `npm run phone-setup` | Sets up her phone on the home Wi-Fi (below). |
| `npm run tailscale` | Lets her phone reach him away from home, inside your private Tailscale network only (`-- off`, `-- status`). |
| `npm run screenshots` | Screenshots of every screen at phone and desktop size (the bear must be running). |
| `npm run export-site` | Builds the public showcase page in `site/` (no private data, no key). |

## Her phone, on the home Wi-Fi

Phones only allow the microphone on HTTPS pages, so `npm run phone-setup` makes a small home certificate:

1. It creates a certificate authority that is **name-constrained** to `.local` names and private network
   addresses, so even if its key leaked it could not vouch for any real website, and a certificate for this Mac.
   Keys stay in `data/tls/` (chmod 600).
2. It adds `BEAR_LAN=1` and a passphrase to `.env` (an existing passphrase is kept; the Gemini key is not touched).
3. After a restart the bear also listens on `https://<this-mac>.local:8788`, and a plain page at
   `http://<home-ip>:8786/setup` hands out the certificate with install steps for Android and iPhone.

On her phone: open the setup page, install the certificate, open the bear, type the passphrase once, then "Add to
Home screen" and turn on notifications in Settings. Re-run `phone-setup` if the Mac's home IP changes; the phone
keeps the same certificate. The Mac has to be awake and on the same Wi-Fi.

## Away from home, with Tailscale

`npm run tailscale` publishes the bear **inside your private tailnet only** with `tailscale serve`, on this Mac's
`https://<mac>.<tailnet>.ts.net` name with Tailscale's real certificate (so the microphone works without the home
certificate). It never uses `tailscale funnel`, so he is not on the public internet; requests that arrive through a
funnel anyway are refused.

1. On this Mac: install Tailscale (Mac App Store or tailscale.com/download), open it and sign in. In the Tailscale
   admin console, turn on MagicDNS and HTTPS Certificates (DNS page) if they are off.
2. On her phone: install Tailscale and sign in to the same tailnet, or share this Mac with her account
   (admin console, Machines, this Mac, Share).
3. Make sure a passphrase is set (`npm run phone-setup` does it), then run `npm run tailscale`. It prints the address.
4. On her phone, with Tailscale on: open that address, type the passphrase once, "Add to Home screen", and turn
   notifications on again in Settings (a new address counts as a new app to the phone).

`npm run tailscale -- status` shows what is published; `npm run tailscale -- off` removes it. The setting survives
restarts until turned off. The passphrase is still required: requests relayed by the proxy are never treated as
"this computer". Settings shows whether he is reachable this way (`remote` in `/api/state`).

## Keeping the Mac awake

With **Keep awake** on (the default, in Settings), the bear runs macOS's `caffeinate -s` tied to his own process:
the Mac does not go to sleep **while it is plugged in**, so he can keep his appointments and answer her phone, and
the guard ends the moment he stops. On battery the Mac still sleeps normally, and closing a MacBook's lid still
puts it to sleep unless it has power and an external display (clamshell mode). `npm run autostart -- status` shows
whether the guard is active.

## What's in it

| Part | File | What it does |
|---|---|---|
| 3D world | `public/js/world/` | The room and the bear as one real-time 3D scene (three.js, vendored in `public/vendor/three/` by `node scripts/vendor-three.mjs`; no CDN). `stage.js` renders and frames him wherever the page layout puts him; `bear3d.js` is a jointed mohair teddy with shell fur, glass eyes, moods, actions, lip sync and spring-driven secondary motion; `room3d.js` is his room with the real sky and weather in the window, a shelf of what he has learned, seasonal props and keepsakes. See `public/js/world/CONTRACT.md`. Settings > Graphics picks full, lighter or flat. `public/lab/world.html` and `node scripts/world-shots.mjs` are for working on it. |
| Flat bear | `public/js/bear.js` | The original SVG teddy, used on the lock screen, in the pop-out window, on devices without WebGL 2 and when Graphics is set to flat. Same API as the 3D bear. |
| Voice | `server/live.js`, `public/js/audio.js` | Gemini Live speech-to-speech through a server proxy (the key never reaches the phone). 16 kHz mic capture in an AudioWorklet, gapless 24 kHz playback, barge-in, tap-to-interrupt, session resumption, camera frames and photos. |
| Fast start | `public/js/voice-warm.js`, `server/live.js` | The app opens a voice session ahead of time (when it opens or comes back on screen, and when a finger lands on the mic), so a tap is answered at once. Until she taps it sends no audio and has no turns, so it costs nothing; it closes after 90 seconds unused or when the app is hidden. |
| Senses | `public/js/wake.js`, `public/js/senses/` | Both on the device only, each switched on per device in Settings. **Hey Ignacious**: she records the phrase five times; openWakeWord's melspectrogram and speech-embedding models (ONNX Runtime Web, in a worker) turn the microphone into an embedding every 80 ms, compared by dynamic time warping with her takes and a copy of each with quiet noise under it; the threshold comes from how alike her takes are, capped by sounds that must not wake him (the room, her takes backwards). The older MFCC matcher takes over if the models can't load. "Try it" shows a live meter. **He can see you**: MediaPipe Face Landmarker (in a worker, GPU when it can) on a 320 px front-camera picture about 13 times a second gives eye contact (corrected for the camera sitting above the screen), a smile back, a wave when she comes back after a while, a contagious yawn, a drowsy look late at night; all rate-limited. No picture leaves the phone; `app.senses.summary()` gives the conversation a few plain words. Models are vendored by `node scripts/vendor-senses.mjs` (Apache-2.0 / MIT, about 35 MB, fetched only when switched on, then cached); `scripts/wake-eval.mjs` measures both wake-word matchers. |
| Brain | `server/brain.js` | Persona, tools (remember, recall, build, change, open, approve, schedule, outfits…), Google Search, and every skill's abilities as callable tools. Typed chat uses the same brain. |
| Memory | `server/memory.js` | Facts with embeddings (semantic recall, de-duplication, pinning), conversation history, and a diary he writes after each chat. |
| Smarter memory | `server/memory.js`, `server/loops.js` | Each memory has an importance (1 to 5). Recall ranks by meaning first, with recency, importance and shared words breaking near-ties, and returns only the clearly relevant ones. A memory that corrects an older one ("she switched jobs") replaces it after a quick check by the fast model; the older one goes to `memory/archive.json`. A nightly tidy merges duplicates and folds old, minor, unused memories into short summaries. **Open loops**: after a conversation, things she is waiting on ("my interview is Thursday") become "how did it go?" moments, unless one already exists; at most two a day, counting the calendar's. |
| A sharper mind | `server/situation.js`, `server/lifemap.js`, `server/reflect.js`, `server/talkbook.js`, `server/think.js`, `server/gaps.js`, `server/offers.js`, `public/js/knows-ui.js` | **Right now**: every conversation (voice and typed) starts with a snapshot in the changing part of his persona: the part of her day, weather, today's calendar, how she seems (a few words from the camera, only if that sense is on), short summaries of his apps (a skill's own `summary` ability, or counts and next dates from its saved data), what she is waiting on, the parts of her life that matter now, what they last talked about and what he meant to do today; long voice chats get a quiet update every 15 minutes. **Life map**: people, places, routines, goals, dates, worries and things she looks forward to, distilled by the fast model after each conversation and nightly, de-duplicated and bounded; she corrects or removes anything in the journal's Knows tab, and what she removed stays out. **Thinking hard**: `think_deeply` hands real decisions, plans and multi-step maths to the big model with high thinking (non-blocking in voice: he says "let me have a proper think" and the answer comes when she pauses); the fast model starts as a backup after 8 s or at once on a rate limit, 25 s at most, capped per day (`think` in config: 20 thoughts, $1). **Looking back**: after each conversation a cheap review feeds his notebook on how to talk with her (at most 15 notes, checked so they can never touch his values, safety lines, accent or emoji; she can edit them), and at 03:00 he reflects and writes intentions for the day (something to ask, mention or do kindly, maybe an idea to offer). **Ideas**: what he couldn't do and needs that keep coming up feed `skill_ideas` ("what could you build me?") and the weekly offer; every proactive offer goes through `offers.js` (one a week across everything, a declined idea never again). |
| Calendar | `server/calendar.js`, `public/js/calendar-ui.js` | Read-only: her calendar's secret iCal address (Settings > Her calendar; kept in `config.json`, never logged, only shown masked) is read every 15 minutes with ical.js (time zones, all-day events, repeats with exceptions and cancellations), two days back and three weeks ahead. He gets a `calendar` tool and one line about today; the morning hello mentions the day's plans; a heads-up before timed events (30 minutes by default); and after meaningful one-off events (judged from the title by the fast model) he asks later how it went. |
| Sharing | `server/share.js`, `public/js/share-ui.js` | The installed app is an Android share target: a photo, link or text shared to him opens the app and he reacts (he sees the picture; for a link the server reads the page's title and description, from public addresses only) and offers to remember it, add it to a skill or build one. Shared things are in the journal's Shared tab. Needs the normal login cookie. |
| Passkeys | `server/passkeys.js`, `public/js/passkeys-ui.js` | Unlock with a fingerprint or face (WebAuthn, @simplewebauthn/server) next to the passphrase, which stays as the fallback. Each address needs its own passkey (Settings > Unlock with fingerprint on that address); numeric addresses can't have one. Failures count toward the same lockout as wrong passphrases. `BEAR_PASSKEY_HOSTS` adds other host names. |
| Workshop | `server/builder.js`, `server/harness.js` | The self-programming loop: plan, paint, write files (streamed live to the app), run checks + UI tests + ability tests in headless Chrome at phone size, read the screenshots, edit, retest, finish. Capped in rounds, test runs, minutes and dollars. |
| Skills | `server/skills.js`, `server/frame.js`, `server/sandbox.js` | Versioned skills with rollback. Screens run in a locked iframe (opaque origin, no network, strict CSP) that talks to the app only through `window.bear`. Abilities run in a QuickJS sandbox. |
| Self-programming | `server/builder.js`, `server/spec.js`, `server/critic.js`, `server/patch.js`, `server/lessons.js`, `server/workshop-ai.js` | Spec first: the fast model turns her request into a short spec (screens, saved data, abilities, acceptance criteria, a test plan) from her words, her taste notes, related memories, the skills he already has and the lessons notebook. Then two benches write in parallel (screen and abilities), streamed into a **live preview** that reloads on her screen while he narrates. The first test run happens alongside a quick self-review; once it passes, a designer's critique of the phone and desktop screenshots may ask for one polish round. Fixes are search/replace patches (minimal diffs): small failures go to the fast model, repeated or structural ones to the big one, each with a ROOT CAUSE and a LESSON read from console logs and a DOM snapshot. Lessons are de-duplicated in `data/lessons.json` and handed to later builds, tweaks and repairs. A build never ends worse than its best passing version. |
| Quick tweaks | `server/quick.js`, `server/workshop-tools.js` | "Make the text bigger" while an app is open: the fast model patches it, the new version is swapped onto her screen in seconds, and the full test bench runs in the background; if it fails, the tweak is taken back and a proper build starts. "Undo that" (or the Undo button) brings back what she had. In conversation these are the `tweak_skill`, `undo_tweak` and `allow_skill_access` tools (with `prepare_build`, `choose_sketch` and `improve_ideas` below). |
| Her data first | `server/datasafe.js`, `server/harness.js` | Every new version of a skill she already has saved things in (a build, a change, a quick tweak, a self-repair) is opened in headless Chrome with a copy of her real saved data next to the version she uses now, before it can reach her: it must load without errors, still show every item the old one showed (counted from the page, no model judging), keep its abilities working on that data, and any migration it runs on load must keep every saved value. Her data never goes to a model: the fixer gets only its shape (field names and kinds) and a synthetic twin of the same shape, and error messages are scrubbed of her values. A change that cannot pass is not offered; she is told why and her app stays as it was. Storage is snapshotted (last 5) whenever she keeps a new version. |
| AI tester | `server/tester.js` | After the first passing test run, a tester uses the draft like she would, at phone size, alongside the design critique: goal by goal from the spec's acceptance criteria, the fast model reads a numbered outline of the screen and picks a few taps or typed entries (made-up data, or a synthetic twin of hers), the harness does them and it looks again. Steps that did nothing, errors and confusing screens come back with what it did as evidence and go into the fix or polish round. Capped at 3 goals (tried side by side), 5 looks per goal, 20 s and 6 cents. Date, time, colour and slider fields are set the way a phone picker would, never typed into. |
| Learning from use | `server/signals.js`, `server/frame.js` | The frame bridge counts, per visit, which screens (`data-screen`) and controls she uses, taps on things that do nothing, repeated taps, forms she starts and leaves, errors and the time spent. Controls are named by tag, id and class only; nothing she types and none of her data is read, and the server drops anything that is not a plain descriptor. Kept per day for 60 days in `data/signals.json`. Now and then the strongest pattern becomes one concrete improvement offer (through the shared `server/offers.js` limiter: one proactive offer a week across everything, a declined idea never again); `improve_ideas` answers "how could you improve it?" from the same counts. |
| What is in an app | `server/spec.js`, `server/harness.js`, `starter-skills/*/tools.js` | An app that keeps records (lists, logs, scores, streaks) is built with a small `summary` ability: no network, reads only its saved data and returns one plain line under 160 characters ("3 habits; morning stretch streak 12 days"), which the conversation snapshot uses. The bench runs it with nothing saved and with its test data and sends anything longer, multi-line or failing back to the fixer. In an app (not "both") it is not a voice tool. The draughts, word game and trivia starters have one. |
| Component library | `server/library.js`, `starter-skills/library/` | Tested reusable pieces (a streak calendar, star rating, list editor, countdown timer, result sheet, screen tabs, and whatever he extracts later from apps she keeps), each with a small API, its own Chrome tests and a version, in `data/library/`. The spec picks from the catalog; the writer calls them through `bear.lib.*`; the chosen versions are frozen into the skill version (`lib.json`) and inlined by the frame, so a later improvement never changes an app she has until it is rebuilt and retested. An improvement must pass the old version's tests too. |
| Sketches | `server/sketch.js` | For a bigger idea, three quick static mockups (calm, rich, compact) are written in parallel, rendered to pictures and shown in the workshop sheet; he asks "I've sketched three, which do you like?" and she taps one, says it (`choose_sketch`), or says "just build it". The build follows the chosen sketch. Small ideas, changes and repairs skip it; a switch in Settings turns it off. |
| Thinking ahead | `server/prepare.js` | While she is still describing an idea, `prepare_build` plans it in the background (and sketches it if it is big). When she says yes, the build reuses that plan if the request still covers the same idea, and discards it otherwise. Capped at 8 a day and `budget.speculativeUsd` ($0.25 by default). |
| Artwork | `server/art.js` | A few bespoke pictures per app where they add something (a header, an empty state, a game board), in one house style (gouache and ink, storybook-meets-stationery, the room's linen, oak, espresso, brass and forest palette, never childish, no text). At most 3 per build and `budget.imagesPerDay` (8 by default) a day; every picture is re-encoded, checked (PNG or WebP only, size and dimensions limited) and stored with the skill. |
| Skill SDK | `server/sdk.js`, `server/frame.js`, `server/skill-api.js`, `public/js/skills-ui.js` | `window.bear` for skill screens: a house style kit (`bk-*` classes: linen, paper, espresso ink, brass, forest green, serif headings, line icons), `bear.ui` (icons, toast, confirm, ask, sheet, confetti), `bear.chart`, `bear.date`, a seeded `bear.random`, `bear.db` collections, soft synthesized `bear.sound`, `bear.ai`, `bear.photo`, `bear.notify`, `bear.schedule`, `bear.remember`, `bear.skills.call`, `bear.memories.quiz`. `bear.say` is a silent line in his speech bubble; `{ aloud: true }` speaks it, rationed (a few lines per visit, 8 new lines per app a day, cached audio for repeats; `server/skill-speech.js`). Apps get daily rations for AI calls, notices and memories. |
| Doors | `server/grants.js`, `server/netproxy.js`, `server/abilities.js` | Skills can reach beyond themselves only with her OK, given once: abilities may read declared internet sites through `ctx.fetch` (a server-side proxy: https only, public addresses only, text only, 300 KB, 8 s, 60 requests an hour), use another skill's abilities through `ctx.call` (two deep at most), and a game may read gentle memories (`server/trivia.js` makes the questions on the server; the app never sees the memories). The sandbox pauses at a door and replays with the answer. |
| Starter games | `starter-skills/`, `server/starters.js` | Draughts (three levels of play), Crazy Eights, Word Duel and Our Trivia (questions from what he remembers, nothing touchy), with him as opponent and commentator. Installed on first start as ordinary live skills made by him, with a keepsake on his shelf; an untouched one is upgraded when the repo ships a newer `starterVersion`; one she changed or removed is left alone. `"starters": false` in `config.json` turns them off. |
| Life | `server/moments.js`, `server/clock.js` | His own schedule, in her timezone (daylight-saving safe): moments he plans in conversation ("good luck Friday morning"), daily routines (good morning, a gentle check-in after quiet days), and skills' own daily checks (`"schedules"` in a skill manifest; an ability that returns `{ notify }` makes him speak up). Delivered by voice if she's talking, as a card if the app is open, and as a push notification otherwise; unseen ones wait in his inbox. |
| Doctor | `server/doctor.js` | Self-repair: errors from her side (an app throwing, an ability failing) are collected per version. When a live skill keeps failing he builds a fixed version on his own (at most once a day per skill, two a day in all, within budget) and tells her it's ready; it still needs her approval. On Sundays he suggests one improvement or new idea based on what she uses; it is only built if she says yes. |
| Designer | `server/designer.js`, `public/js/svgsafe.js`, `public/js/world/outfit-catalog.js` | He draws an object for every skill (an SVG rebuilt through an allowlist: shapes, gradients, colours; no scripts, links, text, images or styles; it stands on his shelf) and designs outfits, seasonal ones on his own or whatever she asks for, by choosing 3D garments, fabrics, colours and trims from the outfit catalog. Each design is rendered in headless Chrome so he can look at it, fixed once, then saved. |
| Room | `public/js/room.js` | The room's data and taps: the shelf (oldest skill first; tap to open, long-press for details), the coat hook that opens his wardrobe, seasons, keepsakes and the weather, passed to the 3D room (or drawn flat). |
| App | `public/` | Live workshop view, try/keep/change review bar, notices for what he says on his own, journal (memories, diary, chats, planned moments), settings (voice, budget, what he does on his own, notifications, backups), pop-out bear (desktop Chrome), installable PWA with push. |
| Decorating | `server/decor.js`, `public/js/decor-ui.js`, `public/js/world/room/decorate.js` | She decorates his room from the wardrobe or Settings: walls (six, from sage panelling to a willow-leaf paper), floor, rug, curtains and up to two pieces of furniture, each previewed live in the 3D room behind the sheet. Some arrive with milestones (the sheet says which). Kept in `decor.json`, sent to every open app as a `decor` event, and one line in his persona so he knows his room; his `decorate_room` tool changes it when she asks. |
| Weather | `server/weather.js` | The real weather where she lives (a place she types in Settings, looked up once with Open-Meteo; afterwards only the coordinates are sent, every 20 minutes, no key) for the window in his room and one line in his persona. |
| Milestones | `server/milestones.js` | Little anniversaries (first chat, one week, a month, 100 days, a year, his first, fifth and tenth skill, first and fiftieth memory), each celebrated once, and the season in her timezone for the room. |
| Bedtime | `server/bedtime.js` | When she says goodnight he dims the app, asks about the best part of her day and tells a short gentle story made from her real day, then says goodnight. Ends itself after 45 minutes or at 06:00. An optional evening nudge ("Want a bedtime story tonight?") is off by default. |
| Taste | `server/taste.js` | Learns her taste from how she reacts to what he makes (kept or not and why, changes she asks for, time spent in each app, outfits, ideas she says yes or no to), distilled a few times a day into a dozen short notes that guide the workshop, his drawings, his ideas and his persona. Notes can be added or removed by hand. |
| Conversation | `public/js/talk-ui.js`, `server/memory.js` | Every reply shows in full on a card over the room (it scrolls; nothing is cut off). Tapping the card opens the whole conversation, typed and spoken, by day, with earlier days loading as she scrolls up and a search ("what was that recipe?"). `recall` searches the same history, so he can look back at what they said. |
| Running cool | `public/js/world/stage.js`, `server/frame.js`, `server/harness.js` | The 3D room draws 30 frames a second when calm and up to 60 while he talks or she touches it, fewer in the background or on battery, and none while an app covers it. No full-screen bloom (its halo is drawn by glow cards), and the drawing buffer is capped at about 3 megapixels. Apps he builds get the same 60 fps ceiling and pause when hidden; the test bench measures how busy an app keeps the processor while untouched. |
| Backups | `server/backup.js` | A daily `.tar.gz` of `data/` in `~/Ignacious Backups` (21 kept, chmod 600), outside the project folder. |

## Safety rails

- **Her approval**: new skills, new versions and self-repairs wait in review; she tries them, then keeps them, asks for changes, or says no.
- **Sandboxed code**: skill screens have no network, cookies or storage of their own; abilities have no imports, network or timers. Drawings he makes for himself are filtered to plain shapes.
- **Protected core**: the bear can only write a skill's own files, never his own code, memory, other skills or the workshop.
- **Budget**: a daily cap ($5) and a per-build cap ($2.50), both editable in Settings. Proactive extras (good mornings, ideas, outfits, repairs) stop when the day's budget runs low. Spending figures are estimates from token counts; Google's bill is the real number.
- **Not pushy**: at most one check-in every three days and only after a few quiet days, one idea a week, nothing built without a yes. Every proactive behaviour has its own switch in Settings.
- **Memory hygiene**: he refuses to store passwords, card numbers or keys.
- **Her data survives changes**: no new version reaches her until it has shown, with a copy of what she saved, that it loads, shows it all and loses nothing; her data is never sent to a model.
- **Doors stay shut**: a skill reads the internet, other skills' abilities or her memories only after she allows that exact thing for that skill; the self-repair doctor and quick tweaks test every change before it reaches her.

## Data

Everything lives in `data/` (git-ignored): `config.json`, `memory/`, `skills/<id>/v<n>/`, `builds/`, `usage.json`,
`moments.json`, `inbox.json`, `wardrobe.json` + `wardrobe/`, `room.json`, `decor.json`, `doctor.json`, `weather.json`, `milestones.json`,
`bedtime.json`, `taste.json`, `calendar.json`, `shared.json` + `shared/`, `passkeys.json` (public keys only), `loops.json`, `lifemap.json`, `talkbook.json`, `intentions.json`, `think.json`, `gaps.json`, `offers.json`,
`push.json` + `vapid.json` (notification keys), `tls/` (home certificate), `lessons.json`, `grants.json`, `starters.json`,
`trivia.json`, `skill-rations.json`, `skill-speech.json` + `speech-cache/`, `signals.json` (anonymous app-use counts),
`library/` + `library-state.json`, `prepared.json`, `art.json`, `skills/<id>/storage-history/`, and `secret` (signs frame links and the login cookie).

## Debugging

`BEAR_DEBUG=1 npm start` logs every tool call, tool answer and turn boundary of the live voice session.

`node --env-file=.env scripts/talk-eval.mjs` is the conversation eval: about 25 multi-turn scenarios (`evals/scenarios.json`) played against the real brain by a simulated, fictional user in a synthetic data folder (`evals/fixture.mjs`; it never touches `data/`), scored by a judge on helpfulness, correctness, warmth, length for speech, use of what he knows and follow-up, with latency and cost. `--voice` runs a smaller set through Gemini Live (text in, audio out, the accent judged from the audio); `--rejudge`, `--pairwise a.json b.json`, `--learn` (his self-review over a run) and `--resume` are explained at the top of the script. Results go to `evals/results/`.
