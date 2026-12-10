# Ignacious Pennyworth III

A teddy bear who lives on Sam's phone. He talks out loud in real time, remembers what matters to her, and
**programs his own new skills**: she asks for something ("make me a game where I catch honey drops"), and he
writes it, paints its pictures, tests it in a real browser, looks at the screenshots, fixes what he sees, and
hands it to her to try. Nothing he builds goes live until she taps **Keep it**.

Runs on Google Gemini. Plain Node, no build step.

## Run it

```bash
npm install
echo "GEMINI_API_KEY=..." > .env      # already set up on Nick's Mac (chmod 600, git-ignored)
npm start                             # http://127.0.0.1:8787
```

Google Chrome must be installed: the bear uses it to test the skills he writes.

With no passphrase, only the computer running the server can open it. To use it from her phone:

1. Set `BEAR_PASSPHRASE=...` and `HOST=0.0.0.0` in `.env`.
2. Put it behind HTTPS. Phones only allow the microphone on HTTPS pages. A Cloudflare Tunnel
   (`cloudflared tunnel --url http://localhost:8787`) or the Google Cloud VM both work.
3. Open the link on her phone, type the secret word once, then use "Add to Home Screen".

## What's in it

| Part | File | What it does |
|---|---|---|
| Body | `public/js/bear.js` | Hand-built SVG teddy animated by springs: 13 moods, 15 actions, blinking, glances, ear twitches, fur filter, particles (hearts, confetti, sparks, z's). The mouth follows the real voice audio (loudness opens it, brightness widens it). Hard hat and hammer while building, nightcap when sleepy. |
| Voice | `server/live.js`, `public/js/audio.js` | Gemini Live speech-to-speech through a server proxy (the key never reaches the phone). 16 kHz mic capture in an AudioWorklet, gapless 24 kHz playback, barge-in, tap-to-interrupt, session resumption, camera frames and photos. |
| Brain | `server/brain.js` | Persona, tools (remember, recall, build, change, open, approve, rename…), Google Search, and every skill's abilities as callable tools. Typed chat uses the same brain with streamed text and spoken sentences. |
| Memory | `server/memory.js` | Facts with embeddings (semantic recall, de-duplication, pinning), conversation history, and a diary he writes after each chat. |
| Workshop | `server/builder.js`, `server/harness.js` | The self-programming loop: plan, paint (Gemini image model), write files (streamed live to the app), run static checks + UI tests + ability tests in headless Chrome at phone size, read the screenshots, edit, retest, finish. Capped per build in rounds, test runs, minutes and dollars. |
| Skills | `server/skills.js`, `server/frame.js`, `server/sandbox.js` | Versioned skills (v1, v2… with rollback). Screens run in a locked iframe (opaque origin, no network, strict CSP) that talks to the app only through `window.bear`. Abilities run in a QuickJS sandbox with memory and time limits. |
| App | `public/` | Day/dusk/night sky, skill shelf, live workshop view (thoughts, code, test results, screenshots), try/keep/change review bar, journal (memories, diary, chats), settings (voice preview, budget), pop-out floating bear (desktop Chrome), installable PWA. |

## Safety rails

- **Her approval**: new skills and new versions wait in review; she tries them, then keeps them, asks for changes, or says no.
- **Sandboxed code**: skill screens have no network, cookies or storage of their own; abilities have no imports, network or timers.
- **Protected core**: the bear can only write a skill's own files, never his own code, memory, other skills or the workshop.
- **Budget**: a daily cap ($5) and a per-build cap ($2.50), both editable in Settings. When the day's budget runs out he gets sleepy until tomorrow. Spending figures are estimates from token counts; Google's bill is the real number.
- **Memory hygiene**: he refuses to store passwords, card numbers or keys.

## Data

Everything lives in `data/` (git-ignored): `config.json` (settings), `memory/`, `skills/<id>/v<n>/`, `builds/`,
`usage.json`, and `secret` (signs frame links and the login cookie). Back up `data/` to keep him.

## Debugging

`BEAR_DEBUG=1 npm start` logs every tool call, tool answer and turn boundary of the live voice session.
