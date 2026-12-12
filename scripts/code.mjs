#!/usr/bin/env node
// Her code: what she types on his page to come in. It is his passphrase (BEAR_PASSPHRASE in .env), made here as
// XXXX-XXXX-XXXX (60 random bits), long enough for his address to be open on the internet without Cloudflare's
// sign-in in front. Each phone or computer asks for it once, then stays in for a year.
//   npm run code          a new code (the old one, or the old passphrase, stops working on every device)
//   npm run code -- show  the code in use
// Restart him afterwards: `npm run server -- restart` on a server, `npm run autostart -- restart` on a Mac.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV = path.join(ROOT, '.env');
const text = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
const now = /^BEAR_PASSPHRASE=(.*)$/m.exec(text)?.[1]?.trim() || '';

if (process.argv[2] === 'show') {
  console.log(now ? `Her code: ${now}` : 'There is no code yet: npm run code');
  process.exit(0);
}
if (process.argv[2]) {
  console.log('Usage: npm run code  (a new code), or  npm run code -- show');
  process.exit(1);
}

// 32 letters and digits without the easily confused ones (no 0/O, 1/I); 256 is a multiple of 32, so each is as
// likely as the next.
const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
let raw = '';
for (const b of crypto.randomBytes(12)) raw += ABC[b % 32];
const code = raw.match(/.{4}/g).join('-');

const lines = text.split('\n').filter((l) => !/^BEAR_PASSPHRASE=/.test(l));
while (lines.length && lines[lines.length - 1] === '') lines.pop();
lines.push(`BEAR_PASSPHRASE=${code}`);
fs.writeFileSync(ENV, `${lines.join('\n')}\n`, { mode: 0o600 });
fs.chmodSync(ENV, 0o600);

console.log(`Her code: ${code}`);
console.log('She types it on his page (lower case and without the dashes is fine too). Each phone or computer stays in for a year.');
if (now) console.log('The old code no longer works: every device asks for this one.');
console.log('Now restart him: npm run server -- restart (a server), or npm run autostart -- restart (a Mac).');
