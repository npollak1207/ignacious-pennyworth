#!/usr/bin/env node
// Sets up the bear for her phone on the home Wi-Fi, still running on this computer:
//   1. a small "home" certificate authority, limited by name constraints to .local names and private
//      network addresses, so even if its key ever leaked it could not vouch for any real website;
//   2. a server certificate for this computer (its .local name, its current home IP, localhost);
//   3. BEAR_LAN=1 and a BEAR_PASSPHRASE in .env (an existing passphrase is kept; the Gemini key is never read).
// Re-run any time the computer's home IP changes: the CA stays, so the phone does not need a new install.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.BEAR_DATA_DIR ? path.resolve(process.env.BEAR_DATA_DIR) : path.join(ROOT, 'data');
const DIR = path.join(DATA, 'tls');
const ENV = path.join(ROOT, '.env');
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
const f = (n) => path.join(DIR, n);
const ssl = (...args) => execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();

let mdns = '';
try {
  mdns = `${execFileSync('scutil', ['--get', 'LocalHostName']).toString().trim()}.local`;
} catch {
  mdns = `${os.hostname().replace(/\.local$/, '')}.local`;
}
const ips = Object.values(os.networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))
  .map((i) => i.address);

// 1. CA (only if missing)
if (!fs.existsSync(f('ca.key'))) {
  fs.writeFileSync(
    f('ca.cnf'),
    `[req]
distinguished_name = dn
x509_extensions = v3_ca
prompt = no
[dn]
CN = Ignacious home
O = Ignacious Pennyworth III (home only)
[v3_ca]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical, permitted;DNS:local, permitted;DNS:.local, permitted;DNS:localhost, permitted;IP:10.0.0.0/255.0.0.0, permitted;IP:172.16.0.0/255.240.0.0, permitted;IP:192.168.0.0/255.255.0.0, permitted;IP:127.0.0.0/255.0.0.0
`,
  );
  ssl('req', '-x509', '-new', '-newkey', 'rsa:3072', '-nodes', '-sha256', '-days', '3650', '-keyout', f('ca.key'), '-out', f('ca.crt'), '-config', f('ca.cnf'));
  console.log('Made the home certificate authority.');
}

// 2. server certificate (always refreshed: picks up a new IP)
const alt = [`DNS:${mdns}`, 'DNS:localhost', ...ips.map((ip) => `IP:${ip}`), 'IP:127.0.0.1'];
fs.writeFileSync(
  f('server.cnf'),
  `[req]
distinguished_name = dn
prompt = no
[dn]
CN = ${mdns}
[ext]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${alt.join(', ')}
`,
);
ssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-keyout', f('server.key'), '-out', f('server.csr'), '-config', f('server.cnf'));
// 825 days is the longest validity Apple devices accept for any TLS certificate.
ssl('x509', '-req', '-in', f('server.csr'), '-CA', f('ca.crt'), '-CAkey', f('ca.key'), '-CAcreateserial', '-out', f('server.crt'), '-days', '825', '-sha256', '-extfile', f('server.cnf'), '-extensions', 'ext');
fs.rmSync(f('server.csr'), { force: true });
for (const k of ['ca.key', 'server.key']) fs.chmodSync(f(k), 0o600);
fs.writeFileSync(f('names.json'), JSON.stringify({ mdns, ips, at: new Date().toISOString() }, null, 2));
console.log(`Server certificate for: ${alt.join(', ')}`);

// 3. .env switches, without touching or printing anything else in it
let env = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
const has = (k) => new RegExp(`^${k}=.+`, 'm').test(env);
const add = [];
if (!has('BEAR_LAN')) add.push('BEAR_LAN=1');
let pass = null;
if (!has('BEAR_PASSPHRASE')) {
  const words = ['honey', 'acorn', 'maple', 'cocoa', 'cozy', 'paw', 'berry', 'moss', 'pine', 'clover', 'toffee', 'nutmeg', 'button', 'muffin', 'meadow', 'teacup'];
  pass = Array.from({ length: 3 }, () => words[crypto.randomInt(words.length)]).join('-') + '-' + crypto.randomInt(10, 99);
  add.push(`BEAR_PASSPHRASE=${pass}`);
}
if (add.length) {
  fs.writeFileSync(ENV, `${env}${env && !env.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`, { mode: 0o600 });
  fs.chmodSync(ENV, 0o600);
}
env = null;

console.log(`
Done. Restart the bear, then on her phone (same Wi-Fi) open the setup page:
${ips.map((ip) => `  http://${ip}:8786/setup`).join('\n') || '  (no home network address found: is Wi-Fi on?)'}
The bear itself will be at:
  https://${mdns}:8788
${ips.map((ip) => `  https://${ip}:8788`).join('\n')}
${pass ? `Passphrase for the phone (saved in .env): ${pass}` : 'Passphrase: the BEAR_PASSPHRASE already in .env'}`);
