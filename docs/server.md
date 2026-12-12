# Running him on a server instead of a Mac

He runs the same on a Linux server (Ubuntu 24.04, ARM or Intel) as on a Mac, so he keeps working when the Mac is
off. What is different there:

- **His sandbox** is Linux's bubblewrap instead of macOS's own (server/linuxbox.js): programs he runs and his work
  on himself see only the system and their own folders, have no internet, and cannot reach his live copy. A test
  copy of him reaches the gatekeeper, and is reached for test conversations, through one bridged port each way.
- **He is kept running** by systemd as your user's service (`npm run server`), not launchd; after he puts in a
  change to himself, his guard restarts him through systemd and takes the change out again if he does not come back.
- **Only on a Mac at home:** her lights (the Hue bridge answers only on her home Wi-Fi), noticing her phone on the
  home Wi-Fi, and keeping the Mac awake. Objective-C and Swift are not in his code runner there.

## Set it up

1. A server with Ubuntu 24.04 and at least 2 GB of memory (4 GB or more is comfortable: Chromium and his test
   suite run next to him). Log in over SSH as your normal user.
2. His code: `git clone` it (or `git push` to a bare repository there), then in its folder
   `sudo bash scripts/server-setup.sh` once. It installs bubblewrap and the AppArmor rule it needs, Node 26, the
   languages his code runner uses, Chromium and cloudflared, and lets your services run while you are logged out.
3. `npm ci`. Copy `.env` and the `data/` folder from where he lived before (`scp -r`), then `chmod 600 .env`.
   In `.env`: `BEAR_LAN=0` (no home Wi-Fi there), and `CHROME_PATH=` the Chromium path the set-up printed.
4. Stop him on the old computer first (`npm run autostart -- off` on the Mac), so there is only ever one of him.
5. `npm run server`. `npm run server -- status` and `logs/bear.log` show how he is.

To reach him from anywhere, the Cloudflare tunnel works the same there (README, "Anywhere, with Cloudflare"): copy
`~/.cloudflared/` from the Mac (the tunnel's key stays private: `chmod 600`), stop the tunnel on the Mac
(`npm run tunnel -- off`), and run `npm run tunnel` on the server. Nothing on the server needs to be open to the
internet then; only SSH, for you.

Codes (README, "Or with codes: a bear for each person") are made on the server: `npm run code -- <name>`, then
`npm run server -- restart`. Everyone's bear is a process of its own (about 80 MB each), so on a 2 GB server keep
it to a few.

Each person connects their own Google account in their own bear, through his address (with a Web application
client whose redirect URIs include `https://<his address>/api/google/callback`, see the README) or on "this
computer" (an SSH tunnel, `ssh -L 8787:127.0.0.1:8787 <server>`, then http://127.0.0.1:8787 in your browser).

The opening-night show (README, "Opening night") reads `data/opening/` on the computer he runs on. After making it
on the Mac, copy that folder over (`scp -r data/opening <server>:<his folder>/data/`), then on the server
`chmod 700` the folders and `chmod 600` the files in it. `node scripts/opening.mjs status` there says whether it is
all in place; no restart is needed. He records his lines there by himself, once Gemini can speak.
