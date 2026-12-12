// The inside half of a sandbox bridge (linuxbox.js): runs inside the Linux sandbox, before the program.
//   node sandbox-bridge.mjs <dir> <toHost ports> <fromHost ports>
// toHost: listens on 127.0.0.1:<port> in here and passes each connection to <dir>/to-<port>.sock (out there, the
// same port). fromHost: listens on <dir>/from-<port>.sock and passes each connection to 127.0.0.1:<port> in here.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const [dir, to = '', from = ''] = process.argv.slice(2);
const ports = (s) => s.split(',').map(Number).filter((n) => n > 0 && n < 65536);
function pipe(a, b) {
  a.pipe(b);
  b.pipe(a);
  for (const [x, y] of [[a, b], [b, a]]) {
    x.on('error', () => y.destroy());
    x.on('close', () => y.destroy());
  }
}
for (const p of ports(to)) net.createServer((c) => pipe(c, net.connect(path.join(dir, `to-${p}.sock`)))).listen(p, '127.0.0.1');
for (const p of ports(from)) {
  const f = path.join(dir, `from-${p}.sock`);
  fs.rmSync(f, { force: true });
  net.createServer((c) => pipe(c, net.connect(p, '127.0.0.1'))).listen(f);
}
