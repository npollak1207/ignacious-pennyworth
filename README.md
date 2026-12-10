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

## What's in it

| Part | File | What it does |
|---|---|---|
| Body | `public/js/bear.js` | Hand-built SVG teddy animated by springs: 13 moods, 15 actions, blinking, glances, ear twitches, fur filter, particles. The mouth follows the real voice audio. Hard hat while building, nightcap when sleepy, and four outfit layers (head, neck, body, back) for clothes he designs. |
| Voice | `server/live.js`, `public/js/audio.js` | Gemini Live speech-to-speech through a server proxy (the key never reaches the phone). 16 kHz mic capture in an AudioWorklet, gapless 24 kHz playback, barge-in, tap-to-interrupt, session resumption, camera frames and photos. |
| Brain | `server/brain.js` | Persona, tools (remember, recall, build, change, open, approve, schedule, outfits…), Google Search, and every skill's abilities as callable tools. Typed chat uses the same brain. |
| Memory | `server/memory.js` | Facts with embeddings (semantic recall, de-duplication, pinning), conversation history, and a diary he writes after each chat. |
| Workshop | `server/builder.js`, `server/harness.js` | The self-programming loop: plan, paint, write files (streamed live to the app), run checks + UI tests + ability tests in headless Chrome at phone size, read the screenshots, edit, retest, finish. Capped in rounds, test runs, minutes and dollars. |
| Skills | `server/skills.js`, `server/frame.js`, `server/sandbox.js` | Versioned skills with rollback. Screens run in a locked iframe (opaque origin, no network, strict CSP) that talks to the app only through `window.bear`. Abilities run in a QuickJS sandbox. |
| Life | `server/moments.js`, `server/clock.js` | His own schedule, in her timezone (daylight-saving safe): moments he plans in conversation ("good luck Friday morning"), daily routines (good morning, a gentle check-in after quiet days), and skills' own daily checks (`"schedules"` in a skill manifest; an ability that returns `{ notify }` makes him speak up). Delivered by voice if she's talking, as a card if the app is open, and as a push notification otherwise; unseen ones wait in his inbox. |
| Doctor | `server/doctor.js` | Self-repair: errors from her side (an app throwing, an ability failing) are collected per version. When a live skill keeps failing he builds a fixed version on his own (at most once a day per skill, two a day in all, within budget) and tells her it's ready; it still needs her approval. On Sundays he suggests one improvement or new idea based on what she uses; it is only built if she says yes. |
| Designer | `server/designer.js`, `public/js/svgsafe.js` | He draws an object for every skill (it goes on his shelf) and designs outfits: seasonal ones on his own, or whatever she asks for. Each drawing is SVG rebuilt through an allowlist (shapes, gradients, colours; no scripts, links, text, images or styles), rendered in headless Chrome so he can look at it, fixed once, then saved. |
| Room | `public/js/room.js` | His room: a window with the real time of day in it (sun, clouds, moon, stars), a floor and rug, a coat hook that opens his wardrobe, and a shelf that fills up left to right with the things he has learned. |
| App | `public/` | Live workshop view, try/keep/change review bar, notices for what he says on his own, journal (memories, diary, chats, planned moments), settings (voice, budget, what he does on his own, notifications, backups), pop-out bear (desktop Chrome), installable PWA with push. |
| Backups | `server/backup.js` | A daily `.tar.gz` of `data/` in `~/Ignacious Backups` (21 kept, chmod 600), outside the project folder. |

## Safety rails

- **Her approval**: new skills, new versions and self-repairs wait in review; she tries them, then keeps them, asks for changes, or says no.
- **Sandboxed code**: skill screens have no network, cookies or storage of their own; abilities have no imports, network or timers. Drawings he makes for himself are filtered to plain shapes.
- **Protected core**: the bear can only write a skill's own files, never his own code, memory, other skills or the workshop.
- **Budget**: a daily cap ($5) and a per-build cap ($2.50), both editable in Settings. Proactive extras (good mornings, ideas, outfits, repairs) stop when the day's budget runs low. Spending figures are estimates from token counts; Google's bill is the real number.
- **Not pushy**: at most one check-in every three days and only after a few quiet days, one idea a week, nothing built without a yes. Every proactive behaviour has its own switch in Settings.
- **Memory hygiene**: he refuses to store passwords, card numbers or keys.

## Data

Everything lives in `data/` (git-ignored): `config.json`, `memory/`, `skills/<id>/v<n>/`, `builds/`, `usage.json`,
`moments.json`, `inbox.json`, `wardrobe.json` + `wardrobe/`, `room.json`, `doctor.json`, `push.json` + `vapid.json`
(notification keys), `tls/` (home certificate), and `secret` (signs frame links and the login cookie).

## Debugging

`BEAR_DEBUG=1 npm start` logs every tool call, tool answer and turn boundary of the live voice session.
