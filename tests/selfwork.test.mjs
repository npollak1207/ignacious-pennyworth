// server/selfwork.js: working on himself. A scripted model works on a throwaway repo: it reads a file, changes it,
// runs a test, looks at a test copy of itself, talks to it and hears it (through the gatekeeper, to a stand-in for
// Google), keeps a measuring tool and finishes; the gate checks the work (privacy, syntax, every test, a fresh
// test copy starting) and a reviewer sends it back once; she is asked; it goes in and comes out again. A second
// piece of work tries to put a private word in and is sent back. A third makes a clip of itself moving and a test
// call, changes how it talks (so conversation checks compare it with how it was, and send it back once), and is
// then changed again because she asked (and once more, which does not work out). Also: the gatekeeper's refusals
// and its relay for calls, the numbers from a recording, what he notices from her chats, his watch over a change
// after it goes in, whether it helped a week later, and work at night. And: problems in his log kept across
// restarts, what goes wrong on calls, what she kept asking for, a fix that must come with a check that fails
// without it, trying a change for a day, and a plan in steps. The parts that need macOS's sandbox and Chrome are
// skipped where those are missing (and inside the sandbox itself).
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';

// (A daily budget: the gatekeeper says no to everything once today's is used up.)
const env = isolate('selfwork', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 }, privateWords: ['Zanzibar Quill'] } });
process.env.GEMINI_API_KEY = 'the-real-key-stays-here';
const sw = await load('server/selfwork.js');
const book = await load('server/selfbook.js');
const { chromePath } = await load('server/harness.js');
const { updateConfig } = await load('server/config.js');

// 0.5 s of a tone, 16-bit mono WAV at 24 kHz, as Google's speech would come back (via the test copy).
function wav(parts) {
  const rate = 24000;
  const samples = [];
  for (const [sec, amp] of parts) for (let i = 0; i < Math.round(sec * rate); i++) samples.push(Math.round(amp * 32767 * Math.sin((2 * Math.PI * 220 * i) / rate)));
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(s, i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
// A stand-in for Google: a streamed reply for chat, a recording for speech; every request it got is kept.
const google = { got: [] };
const usage = { promptTokenCount: 2000, candidatesTokenCount: 200 };
const fake = http.createServer((q, r) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    google.got.push({ url: q.url, key: q.headers['x-goog-api-key'] });
    if (q.url.includes('alt=sse')) {
      r.writeHead(200, { 'content-type': 'text/event-stream' });
      r.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hello from ' }] } }] })}\n\n`);
      r.end(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'the model' }] } }], usageMetadata: usage })}\n\n`);
    } else {
      r.writeHead(200, { 'content-type': 'application/json' });
      r.end(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: wav([[0.5, 0.3]]).toString('base64') } }] } }], usageMetadata: usage }));
    }
  });
});
// …and a call, the way Google has one: a setup message first, then an answer (with what it cost) to each message.
const callsIn = new WebSocketServer({ noServer: true });
fake.on('upgrade', (q, socket, head) => {
  const u = new URL(q.url, 'http://google');
  google.got.push({ url: u.pathname, key: u.searchParams.get('key'), call: true });
  callsIn.handleUpgrade(q, socket, head, (s) =>
    s.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.setup) return (google.setup = m.setup), s.send(JSON.stringify({ setupComplete: {} }));
      s.send(JSON.stringify({ serverContent: { text: 'Hello Sam, lovely to hear you.' }, usageMetadata: { promptTokenCount: 800, responseTokenCount: 400, totalTokenCount: 1200 } }));
    }),
  );
});
await new Promise((res) => fake.listen(0, '127.0.0.1', res));
sw.selfHooks.google = `http://127.0.0.1:${fake.address().port}`;
after(() => {
  for (const c of callsIn.clients) c.terminate();
  fake.closeAllConnections();
  fake.close();
  env.cleanup();
});

// A tiny repo shaped like his: a module, a test of it, and a server that serves a page with an app on it.
const repo = path.join(env.root, 'repo');
const put = (f, s) => (fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }), fs.writeFileSync(path.join(repo, f), s));
put('package.json', '{ "type": "module" }\n');
put('.gitignore', 'node_modules/\n');
put('public/greet.js', "export const greet = () => 'hello';\n");
put('tests/greet.test.mjs', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../public/greet.js';\ntest('greets', () => assert.match(greet(), /^hello/));\n");
// Its server talks to "Google" the way he does: at GEMINI_BASE_URL, with GEMINI_API_KEY (the gate's token); how it
// ends a reply is in server/brain.js (a file about how he talks). A call (/live) goes to Google's call address
// there, and answers each thing she says (heard as her voice, then a moment of quiet) with words and a bit of voice.
// On her second line it jumps in early ("Oh,") and is cut off, the way a real call can go; then answers properly,
// a little slowly.
put('server/brain.js', "export const style = '';\n");
put(
  'server/index.js',
  `import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { style } from './brain.js';
const ask = (model, how) => fetch(\`\${process.env.GEMINI_BASE_URL}/v1beta/models/\${model}:\${how}\`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: '{}' });
const voice = Buffer.alloc(24000 * 0.3 * 2);
for (let i = 0; i < voice.length / 2; i++) voice.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 300 * i) / 24000)), i * 2);
const srv = http.createServer(async (q, r) => {
  if (q.url === '/api/chats/new') {
    r.writeHead(200, { 'content-type': 'application/json' });
    return r.end('{"ok":true}');
  }
  if (q.url === '/api/chat') {
    const t = await (await ask('chat-model', 'streamGenerateContent?alt=sse')).text();
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    return r.end('event: delta\\ndata: ' + JSON.stringify({ text: [...t.matchAll(/"text":"([^"]*)"/g)].map((m) => m[1]).join('') + style }) + '\\n\\nevent: done\\ndata: {}\\n\\n');
  }
  if (q.url === '/api/tts') {
    const j = await (await ask('voice-tts', 'generateContent')).json();
    const d = j.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    r.writeHead(d ? 200 : 502, { 'content-type': 'application/json' });
    return r.end(JSON.stringify(d ? { mime: 'audio/wav', data: d } : { error: j.error?.message }));
  }
  r.writeHead(200, { 'content-type': q.url === '/' ? 'text/html' : 'application/json' });
  r.end(q.url === '/' ? '<body><script>window.__brumm = { world: { bear3d: {} } };</script>hi</body>' : '{}');
});
const calls = new WebSocketServer({ noServer: true });
srv.on('upgrade', (q, socket, head) => {
  if (q.url !== '/live') return socket.destroy();
  calls.handleUpgrade(q, socket, head, (app) => {
    const up = new WebSocket(process.env.GEMINI_BASE_URL.replace(/^http/, 'ws') + '//ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=' + process.env.GEMINI_API_KEY);
    let loud = 0;
    let quiet = 0;
    let lines = 0;
    up.on('open', () => up.send(JSON.stringify({ setup: { model: 'models/live-model' } })));
    up.on('error', (e) => app.send(JSON.stringify({ type: 'error', message: e.message })));
    up.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.setupComplete) return app.send(JSON.stringify({ type: 'ready' })), app.send(JSON.stringify({ type: 'audioFormat', rate: 24000 }));
      app.send(JSON.stringify({ type: 'inTx', text: 'hello bear' }));
      app.send(JSON.stringify({ type: 'outTx', text: m.serverContent.text }));
      app.send(voice);
      app.send(JSON.stringify({ type: 'turnComplete' }));
    });
    app.on('message', (d, binary) => {
      if (!binary) return;
      let peak = 0;
      for (let i = 0; i + 1 < d.length; i += 2) peak = Math.max(peak, Math.abs(d.readInt16LE(i)));
      if (peak > 1000) (loud++, (quiet = 0));
      else if (loud) quiet++;
      if (lines === 1 && loud === 3 && !quiet) {
        app.send(JSON.stringify({ type: 'outTx', text: 'Oh, ' }));
        app.send(voice.subarray(0, 24000 * 0.1 * 2));
        app.send(JSON.stringify({ type: 'interrupted' }));
        app.send(JSON.stringify({ type: 'turnComplete' }));
      }
      if (loud > 5 && quiet >= 10) {
        loud = quiet = 0;
        // (after being cut off it takes a real call's second and a bit to answer)
        const wait = lines++ === 1 ? 1400 : 0;
        setTimeout(() => up.send(JSON.stringify({ clientContent: { turnComplete: true } })), wait);
      }
    });
    app.on('close', () => up.close());
  });
});
srv.listen(+process.env.PORT, '127.0.0.1');
`,
);
put('logs/bear.log', '');
fs.mkdirSync(path.join(repo, 'node_modules'));
fs.cpSync(path.join(import.meta.dirname, '..', 'node_modules', 'ws'), path.join(repo, 'node_modules', 'ws'), { recursive: true });
const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
g('init', '-q', '-b', 'main');
g('config', 'user.name', 'Test');
g('config', 'user.email', 'test@localhost');
g('add', '-A');
g('commit', '-q', '-m', 'start');
sw._test.setRepo(repo);

const told = [];
sw.selfHooks.deliver = async (n) => told.push(n);
// The scripted model: each turn answers with the next tool calls, and every request it was sent is kept. The
// reviewer answers with the next of `reviews` (then "ok"); the listener always hears it fine.
// The judge of the conversation checks prefers a reply without a frown, then one with a smile; and the look back
// after the work gives the next of `retro` as its lessons. A kept case ("a good reply here must") is done right by
// a reply without a frown.
function judging(prompt) {
  const results = [...prompt.matchAll(/(\d+)\. She wrote: «[^»]*»\nReply A: «([^»]*)»\nReply B: «([^»]*)»/g)].map(([, n, a, b]) => ({
    n: +n,
    better: a.includes(':(') !== b.includes(':(') ? (a.includes(':(') ? 'B' : 'A') : a.includes(':)') !== b.includes(':)') ? (a.includes(':)') ? 'A' : 'B') : 'same',
    why: 'the tone',
    a_ok: !a.includes(':('),
    b_ok: !b.includes(':('),
  }));
  return { results };
}
function script(turns, { reviews = [], retro = [] } = {}) {
  const seen = [];
  seen.reviews = [];
  seen.judged = [];
  seen.tools = [];
  seen.systems = [];
  let k = 0;
  sw.selfHooks.generate = async (req) => {
    if (req.kind === 'self-review') {
      seen.reviews.push(req);
      return { text: JSON.stringify(reviews.shift() || { verdict: 'ok', summary: 'It does what was asked.', problems: [] }), usd: 0.01 };
    }
    if (req.kind === 'self-listen') return { text: 'It sounds natural; nothing is cut off.', usd: 0.001 };
    if (req.kind === 'self-retro') return { text: JSON.stringify({ lessons: retro.splice(0) }), usd: 0.001 };
    if (req.kind === 'self-judge') {
      seen.judged.push(req.prompt);
      return { text: JSON.stringify(judging(req.prompt)), usd: 0.01 };
    }
    const { contents } = req;
    seen.system ??= req.system;
    seen.systems.push(req.system);
    seen.tools.push(req.tools[0].functionDeclarations.map((d) => d.name));
    seen.push(structuredClone(contents.at(-1)));
    const calls = turns[k++] || [];
    return { parts: calls.map(([name, args], i) => ({ functionCall: { id: `c${k}-${i}`, name, args } })), usd: 0, text: '', promptTokens: 1000 };
  };
  return seen;
}
// (when a piece of work did not end as expected, its last steps say why)
const why = (j) => `${j.summary || ''}\n${(j.feed || []).slice(-10).map((f) => `  ${f.kind}: ${f.text}`).join('\n')}`;
async function until(id, ms = 150_000) {
  const t = Date.now();
  for (;;) {
    const j = sw._test.find(id);
    if (j && !['working', 'checking'].includes(j.status) && j.ended) return j;
    if (Date.now() - t > ms) throw new Error(`still ${j?.status}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const responses = (turn) => turn.parts.filter((p) => p.functionResponse).map((p) => p.functionResponse.response);
const can = ((process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec')) || (process.platform === 'linux' && fs.existsSync('/usr/bin/bwrap'))) && !!chromePath() && !process.env.BEAR_IN_SANDBOX;

test('paths stay inside his copy, and the files that keep him safe cannot be changed', () => {
  const j = { wt: fs.realpathSync(repo) };
  assert.equal(sw._test.inside(j, './public/greet.js').rel, 'public/greet.js');
  assert.equal(sw._test.inside(j, '/public/greet.js').rel, 'public/greet.js');
  assert.throws(() => sw._test.inside(j, '../../etc/passwd'), /not a file|outside/);
  assert.throws(() => sw._test.inside(j, 'node_modules/x/index.js'), /not part of your own code/);
  assert.throws(() => sw._test.inside(j, 'server/selfwork.js', { write: true }), /keep you and her safe/);
  assert.throws(() => sw._test.inside(j, 'data/config.json', { write: true }), /keep you and her safe/);
  assert.throws(() => sw._test.inside(j, '.env', { write: true }), /keep you and her safe/);
  assert.ok(sw.isProtected('scripts/self-guard.mjs') && sw.isProtected('package.json') && !sw.isProtected('public/js/app.js'));
  // (the Linux sandbox and the sign-in check for the tunnel keep him safe the same way)
  for (const f of ['server/linuxbox.js', 'server/sandbox-bridge.mjs', 'server/tunnel.js', 'scripts/server.mjs']) assert.ok(sw.isProtected(f), f);
});

test('private words, keys, email addresses and home addresses are caught', () => {
  assert.deepEqual(sw.privacyProblems("const who = 'Sam';"), []);
  assert.ok(sw.privacyProblems('// for Zanzibar Quill').length);
  assert.ok(sw.privacyProblems('mail me at someone@mailbox.org').some((p) => /email/.test(p)));
  assert.deepEqual(sw.privacyProblems("const to = 'sam@example.com', me = 'bear@localhost';"), []);
  assert.ok(sw.privacyProblems("const host = '10.0.0.7';").some((p) => /home network/.test(p)));
  // his web address's name, even without .com (the whole address is a .env value, caught like any other)
  const was = process.env.BEAR_PUBLIC_HOST;
  process.env.BEAR_PUBLIC_HOST = 'bear.wombatgarden.net';
  try {
    assert.ok(sw.privacyProblems('// see wombatgarden for the live one').length);
    process.env.BEAR_PUBLIC_HOST = 'bear.example.com';
    assert.deepEqual(sw.privacyProblems("const site = 'https://bear.example.com';"), []);
  } finally {
    if (was === undefined) delete process.env.BEAR_PUBLIC_HOST;
    else process.env.BEAR_PUBLIC_HOST = was;
  }
});

test('test results are read from the spec reporter', () => {
  const t = sw._test.parseTests('✔ a (1ms)\nℹ tests 3\nℹ pass 2\nℹ fail 1\nℹ skipped 0\n✖ failing tests:\n\ntest at tests/x.test.mjs:3:1\n✖ adds up (2.1ms)\n  AssertionError: 1 !== 2\n');
  assert.equal(t.total, 3);
  assert.equal(t.fail, 1);
  assert.deepEqual(t.failed, ['adds up']);
  assert.match(t.details, /AssertionError/);
});

test('problems in his log are noticed (the first time, from when he last started); quota limits, being out of credit and one-offs are not', () => {
  fs.writeFileSync(
    path.join(repo, 'logs', 'bear.log'),
    ['10:00:00 reply suggestions failed old', '10:00:01 Ignacious is awake at http://127.0.0.1:8787', ...Array.from({ length: 300 }, (_, i) => `10:01:${String(i % 60).padStart(2, '0')} all fine ${i}`), '11:00:00 reply suggestions failed Unexpected token 12', '11:05:00 reply suggestions failed Unexpected token 7', '11:06:00 gemini error 429 quota', '11:06:30 gemini error 429 quota', '11:06:40 hello failed {"error":{"code":402,"message":"Your prepayment credits are depleted. Please go to AI Studio"}}', '11:06:50 hello failed {"error":{"code":402,"message":"Your prepayment credits are depleted. Please go to AI Studio"}}', '11:06:51 live connect failed Live connection closed before setup completed (code 1011): Your prepayment credits are depleted', '11:06:52 live connect failed Live connection closed before setup completed (code 1011): Your prepayment credits are depleted', '11:07:00 one odd failure'].join('\n') + '\n',
  );
  const n = sw.noticed();
  assert.equal(n.length, 1);
  assert.equal(n[0].count, 2);
  assert.match(n[0].sample, /reply suggestions failed/);
  sw.declineNoticed(n[0].key);
  assert.equal(sw.noticed().length, 0);
  // (and what was counted before this rule: still not offered)
  const ledger = path.join(env.data, 'self', 'problems.json');
  const st = JSON.parse(fs.readFileSync(ledger, 'utf8'));
  st.keys['hello failed {"error":{"code":N,"message":"Your prepayment'] = { times: [Date.now(), Date.now(), Date.now()], sample: 'hello failed {"error":{"code":402,"message":"Your prepayment credits are depleted."}}' };
  fs.writeFileSync(ledger, JSON.stringify(st));
  assert.equal(sw.noticed().length, 0);
});

test('being out of credit with Google, or a key that stopped working, is not something to fix in his code', () => {
  const chats = () => sw.noticed().filter((x) => x.source === 'chats' && ['failed', 'dropped'].includes(x.group));
  const f = path.join(env.data, 'self', 'friction.json');
  const before = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  const was = chats().length;
  for (let i = 0; i < 3; i++) {
    sw.noteFriction('dropped', { text: 'closed 1011 Your prepayment credits are depleted. Please go to AI Studio', via: 'call' });
    sw.noteFriction('failed', { text: '{"error":{"code":402,"message":"Your prepayment credits are depleted"}}' });
    sw.noteFriction('failed', { text: 'API key not valid. Please pass a valid API key.' });
  }
  // (noted before this rule: left out too)
  const list = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
  for (let i = 0; i < 3; i++) list.push({ t: Date.now(), kind: 'dropped', text: 'closed 1011 Your prepayment credits are depleted.', via: 'call' });
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(list));
  assert.equal(chats().length, was);
  // a real problem of his own still counts
  for (let i = 0; i < 2; i++) sw.noteFriction('failed', { text: 'Cannot read properties of undefined (reading "parts")' });
  assert.ok(chats().some((x) => x.group === 'failed'));
  fs.writeFileSync(f, before ?? '[]');
});

test('a piece of work: look, change, test, look again, talk and listen, finish; a second look; she is asked; it goes in and comes out again', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 200_000 }, async () => {
  book.addNotes(['The greeting lives in public/greet.js and its test in tests/greet.test.mjs.']);
  const done = { title: 'Greet more warmly', for_her: 'I say hello there now.', details: 'public/greet.js: the greeting.', checks: ['the greeting test passes'], show_pictures: [1], show_recordings: [1], lessons: ['Greetings are checked by tests/greet.test.mjs.'] };
  const seen = script(
    [
      [['read_file', { path: 'public/greet.js' }], ['search_code', { text: 'greet' }]],
      [['edit_file', { path: 'public/greet.js', old_text: "'hello'", new_text: "'hello there'" }], ['edit_file', { path: 'package.json', old_text: '{', new_text: '{ ' }]],
      [['run_tests', { files: ['tests/greet.test.mjs'] }], ['run_node', { code: "import { greet } from './public/greet.js'; console.log('says', greet());" }]],
      [['try_in_browser', { js: 'return Object.keys(app.world);', shots: 1, label: 'after' }]],
      [['talk_to_myself', { messages: ['Hi there'] }], ['listen_to_myself', { text: 'Hello there, Sam.', label: 'after: the greeting' }]],
      [['save_tool', { name: 'Says It', kind: 'node', description: 'What the greeting says', code: "import { greet } from './public/greet.js'; console.log(args.who, greet());" }], ['use_tool', { name: 'says-it', args: { who: 'bear' } }]],
      [['finish', done]],
      [['finish', { ...done, details: 'public/greet.js: the greeting, warmer because she asked.' }]],
    ],
    { reviews: [{ verdict: 'send_back', summary: 'No reason given.', problems: ['Say why the greeting changed.'] }] },
  );
  const r = sw.startJob({ goal: 'Greet more warmly' });
  assert.ok(r.ok, r.error);
  const j = await until(r.job.id);
  assert.equal(j.status, 'ready', j.summary);
  // His notebook and his tools were in his instructions.
  assert.match(seen.system, /The greeting lives in public\/greet\.js/);
  assert.match(seen.system, /- feet-on-floor \(page\):/);
  // What came back to the model: the file with line numbers, the edit refused on a protected file, the test, the
  // script's output, what the page returned and the picture itself.
  const [read, search] = responses(seen[1]);
  assert.match(read.text, /1 {2}export const greet = \(\) => 'hello';/);
  assert.ok(search.hits.some((h) => h.startsWith('public/greet.js:1:')));
  const [edit, refused] = responses(seen[2]);
  assert.equal(edit.syntax, 'ok');
  assert.match(refused.error, /keep you and her safe/);
  const [tests, probe] = responses(seen[3]);
  assert.equal(tests.pass, 1);
  assert.match(probe.output, /says hello there/);
  const [look] = responses(seen[4]);
  assert.equal(look.value, '["bear3d"]');
  assert.deepEqual(look.pictures, [1]);
  const pic = seen[4].parts.find((p) => p.inlineData?.mimeType === 'image/jpeg');
  assert.ok(pic, 'the picture goes to the model');
  assert.match(pic.inlineData.data, /^\/9j\/[A-Za-z0-9+/]+=*$/, 'as base64 of a JPEG');
  // He talked to his test copy and heard it: through the gatekeeper, which used the real key and counted the cost;
  // the test copy itself only ever had the gate's token.
  const [talked, heard] = responses(seen[5]);
  assert.equal(talked.turns[0].reply, 'Hello from the model');
  assert.ok(talked.turns[0].first_words_ms > 0);
  assert.equal(heard.recording, 1);
  assert.equal(heard.measured.seconds, 0.5);
  assert.match(heard.listener, /sounds natural/);
  assert.ok(seen[5].parts.some((p) => p.inlineData?.mimeType === 'audio/wav'), 'he hears the recording himself');
  assert.deepEqual(google.got.map((x) => x.url.replace(/\?.*/, '')), ['/v1beta/models/chat-model:streamGenerateContent', '/v1beta/models/voice-tts:generateContent']);
  assert.ok(google.got.every((x) => x.key === 'the-real-key-stays-here'));
  assert.ok(j.usd > 0.01, 'what the test copy spent counts against the piece of work');
  // His own measuring tool, kept and used.
  const [saved, used] = responses(seen[6]);
  assert.equal(saved.name, 'says-it');
  assert.match(used.output, /bear hello there/);
  // The reviewer sent the first finish back, and saw what it had said when it looked again.
  assert.match(responses(seen[7])[0].not_done_yet[0], /reviewer who has not seen your work[\s\S]*Say why the greeting changed/);
  assert.equal(seen.reviews.length, 2);
  assert.match(seen.reviews[1].parts[0].text, /An earlier version was sent back for:\n- Say why the greeting changed/);
  assert.equal(j.review.ok, true);
  assert.match(g('log', '-1', '--format=%B', j.commit), /A second look: It does what was asked\./);
  assert.deepEqual(j.recordings, [1]);
  assert.ok(book.notes().some((n) => /checked by tests\/greet/.test(n.text)), 'his lesson went into his notebook');
  // His commit, on his own branch, with his name; nothing in the live repo yet.
  assert.deepEqual(j.touched, ['public/greet.js']);
  assert.equal(j.restart, false);
  assert.deepEqual(j.pictures, [1]);
  assert.match(g('log', '-1', '--format=%an|%s', j.commit), /\|Greet more warmly$/);
  assert.match(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), /'hello'/);
  assert.match(told.at(-1).text, /Shall I put it in\?/);
  assert.equal(told.at(-1).action.type, 'open_self');
  assert.ok(!fs.existsSync(path.join(env.data, 'self', 'work', j.id)), 'his copy is cleaned up');
  // She says yes: it goes in (a change to the app only: no restart). Then it is taken out again.
  const a = await sw.applyJob(j.id);
  assert.ok(a.ok, a.error);
  assert.equal(a.restart, false);
  assert.ok(sw._test.find(j.id).watch.until > Date.now(), 'he watches it for a day');
  assert.match(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), /'hello there'/);
  assert.equal(sw._test.find(j.id).status, 'applied');
  const u = await sw.undoJob(j.id);
  assert.ok(u.ok, u.error);
  assert.match(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), /'hello'/);
  assert.equal(sw._test.find(j.id).status, 'undone');
});

test('the gate sends back work with a private word in it, and work that breaks a test', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 200_000 }, async () => {
  const seen = script([
    [['edit_file', { path: 'public/greet.js', old_text: "'hello'", new_text: "'hello, Zanzibar Quill'" }]],
    [['finish', { title: 'Name', for_her: 'x', details: 'x', checks: [] }]],
    [['edit_file', { path: 'public/greet.js', old_text: "'hello, Zanzibar Quill'", new_text: "'hi'" }]],
    [['finish', { title: 'Shorter', for_her: 'x', details: 'x', checks: [] }]],
    [['give_up', { reason: 'It cannot be shorter without breaking the greeting test.' }]],
  ]);
  const r = sw.startJob({ goal: 'Something' });
  const j = await until(r.job.id);
  assert.equal(j.status, 'failed');
  assert.match(responses(seen[2])[0].not_done_yet[0], /something private/);
  assert.match(responses(seen[4])[0].not_done_yet[0], /fail now that passed before: greets/);
  assert.match(j.summary, /cannot be shorter/);
  assert.equal(j.commit, undefined);
  assert.equal(g('branch', '--list', `self/${j.id}`), '', 'work that did not go in leaves no branch behind');
  assert.equal(g('worktree', 'list').split('\n').length, 1, 'and no copy');
});

test('the gatekeeper passes on model requests from the test copy only, with the real key, and stops at its limits', async () => {
  const j = { id: 'wgatetest', usd: 0 };
  sw._test.live.set(j.id, { ctl: new AbortController() });
  const gate = await sw._test.startGate(j);
  const call = (p, key = gate.token) => fetch(`http://127.0.0.1:${gate.port}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: '{}' });
  const before = google.got.length;
  assert.equal((await call('/v1beta/models/m:generateContent', 'someone-else')).status, 403, 'not without its token');
  assert.equal((await call('/v1beta/files')).status, 403, 'nothing but the models');
  assert.equal((await call('/v1beta/models/m:generateContent?key=x')).status, 200);
  assert.equal(google.got.length, before + 1);
  assert.equal(google.got.at(-1).key, 'the-real-key-stays-here');
  assert.equal(google.got.at(-1).url, '/v1beta/models/m:generateContent', 'nothing else of the request is passed on');
  assert.ok(gate.usd > 0 && j.usd === gate.usd, 'the cost is counted');
  // his voice: at most 8 recordings in a piece of work (her daily speech quota is shared)
  for (let i = 0; i < 8; i++) assert.equal((await call('/v1beta/models/a-tts:generateContent')).status, 200);
  const ninth = await call('/v1beta/models/a-tts:generateContent');
  assert.equal(ninth.status, 429);
  assert.match((await ninth.json()).error.message, /at most 8 recordings/);
  j.usd = 99;
  assert.equal((await call('/v1beta/models/m:generateContent')).status, 429, 'not past the budget');
  sw._test.stopGate(j);
  sw._test.live.delete(j.id);
});

test('a recording is measured: its length, loudness every 2 s, and its pauses', () => {
  const m = sw.measureWav(wav([[2, 0.3], [0.6, 0], [1.4, 0.1]]));
  assert.equal(m.seconds, 4);
  assert.equal(m.silence_at_start_ms, 0);
  assert.deepEqual(m.pauses_over_300ms, [{ at_s: 2, ms: 600 }]);
  // a tone at 0.3 of full scale is -13.5 dB; at 0.1, -23 dB (the pause is not counted)
  assert.ok(Math.abs(m.loudness_every_2s_db[0] - -13.5) < 0.5, String(m.loudness_every_2s_db[0]));
  assert.ok(Math.abs(m.loudness_every_2s_db[1] - -23) < 0.5, String(m.loudness_every_2s_db[1]));
  assert.equal(m.clipped_samples, 0);
  assert.match(sw.measureWav(Buffer.from('not a recording at all, just words')).error, /not a WAV/);
});

test('what keeps going wrong in her chats is noticed (and offered as work), and one-offs are not', () => {
  for (const t of ['what is the weather', 'and tomorrow?', 'tell me a story']) sw.noteFriction('retry', { text: t });
  sw.noteFriction('said', { text: 'thanks, that was lovely' });
  sw.noteFriction('said', { text: 'you always make me smile' });
  sw.noteFriction('said', { text: 'why do you like honey so much?' });
  sw.noteFriction('said', { text: 'you keep cutting out at the end' });
  sw.noteFriction('said', { text: 'you forgot my cat again' });
  sw.noteFriction('slow', { ms: 12_000 });
  sw.noteFriction('slow', { ms: 15_000 });
  const n = sw.noticed().filter((x) => x.source === 'chats');
  assert.deepEqual(
    n.map((x) => [x.group, x.count]),
    [
      ['redo', 3],
      ['said', 2],
    ],
    'two slow replies are not enough to notice',
  );
  assert.match(n[0].sample, /^You asked me to try again, or changed what you wrote, 3 times this week/);
  assert.deepEqual(n[1].examples, ['you keep cutting out at the end', 'you forgot my cat again']);
  const goal = sw._test.frictionGoal(n[1]);
  assert.match(goal, /told me 2 times that I got something wrong/);
  assert.match(goal, /«you forgot my cat again»/);
  assert.match(n[0].key, /^chat:redo:\d{4}-W\d\d$/);
  sw.declineNoticed(n[0].key);
  assert.deepEqual(
    sw.noticed().filter((x) => x.source === 'chats').map((x) => x.group),
    ['said'],
    'ignored for this week',
  );
  assert.equal(sw._test.weekOf(Date.UTC(2026, 11, 11)), '2026-W50');
});

test('after a change goes in he watches his log for a day, and tells her if something new goes wrong', () => {
  const logf = path.join(repo, 'logs', 'bear.log');
  fs.writeFileSync(logf, ['09:00:00 Ignacious is awake at http://127.0.0.1:8787', '09:01:00 reply suggestions failed Unexpected token 4', ...Array.from({ length: 50 }, (_, i) => `09:02:00 fine ${i}`)].join('\n') + '\n');
  const quiet = { id: 'wwatchquiet', status: 'applied', title: 'A quiet one', feed: [] };
  const loud = { id: 'wwatchloud', status: 'applied', title: 'A loud one', feed: [] };
  sw._test.load().push(quiet, loud);
  sw._test.startWatch(quiet);
  fs.appendFileSync(logf, '09:30:00 reply suggestions failed Unexpected token 9\n09:31:00 fine again\n');
  sw.watchTick();
  assert.equal(quiet.watch.flagged, undefined, 'a problem it had before, no more often: nothing to tell');
  sw._test.startWatch(loud);
  const was = told.length;
  fs.appendFileSync(logf, '10:00:00 the room failed to load: boom\n10:01:00 the room failed to load: boom\n');
  sw.watchTick();
  assert.equal(loud.watch.flagged.count, 2);
  assert.equal(loud.watch.flagged.isNew, true);
  assert.equal(told.length, was + 1);
  assert.match(told.at(-1).text, /Since I put in my change \(A loud one\), something new keeps happening/);
  sw.watchTick();
  assert.equal(told.length, was + 1, 'she is told once');
  sw.watchTick(Date.now() + 25 * 3600_000);
  assert.equal(loud.watch.done, 'flagged');
  assert.equal(quiet.watch.done, 'fine', 'a problem that started while both were watched belongs to the newer change');
});

test('a clip of himself moving, a test call, conversation checks; then changed twice more because she asked', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 300_000 }, async (t) => {
  const moving = "let k = 0; setInterval(() => (document.body.style.background = `hsl(${(k += 40) % 360} 60% 60%)`), 60); return 'moving';";
  const done = { title: 'Friendlier', for_her: 'I end my replies with a smile now.', details: 'server/brain.js: style.', checks: ['a call works'], show_clips: [1], show_recordings: [1] };
  const seen = script(
    [
      [['try_in_browser', { js: moving, shots: 1, video_ms: 1500, label: 'moving' }], ['call_myself', { lines: ['Hello bear!', 'How are you today?'], label: 'a call', question: 'Does he answer?' }]],
      [['edit_file', { path: 'server/brain.js', old_text: "''", new_text: "' :('" }]],
      [['finish', done]],
      [['edit_file', { path: 'server/brain.js', old_text: "' :('", new_text: "' :)'" }]],
      [['finish', done]],
    ],
    { retro: ['How he ends a reply lives in server/brain.js (style).'] },
  );
  const r = sw.startJob({ goal: 'Be friendlier' });
  assert.ok(r.ok, r.error);
  t.after(() => sw.discardJob(r.job.id).catch(() => {}));
  const j = await until(r.job.id, 250_000);
  assert.equal(j.status, 'ready', why(j));
  // The clip: frames in order, on one sheet for him, kept for her.
  const [look, call] = responses(seen[1]);
  assert.equal(look.value, '"moving"');
  assert.equal(look.clip.n, 1);
  assert.ok(look.clip.frames >= 2, `${look.clip.frames} frames`);
  assert.ok(seen[1].parts.some((p) => /^Clip 1: \d+ frames in order/.test(p.text || '')), 'he sees the clip as one sheet');
  assert.ok(fs.existsSync(path.join(env.data, 'self', 'jobs', j.id, 'shots', 'clip-1', `${look.clip.frames - 1}.jpg`)));
  assert.deepEqual(j.clipsShown, [1]);
  // The call: her lines said in another voice, heard by the test copy, answered; through the gatekeeper with the
  // real key (and only while he was calling).
  assert.ok(!call.error, call.error);
  assert.deepEqual(call.errors, []);
  assert.equal(call.turns.length, 2);
  for (const t of call.turns) {
    assert.equal(t.he_heard, 'hello bear');
    assert.ok(t.answer_after_ms > 0 && t.answer_after_ms < 3000, String(t.answer_after_ms));
  }
  const [line1, line2] = call.turns;
  assert.equal(line1.he_said, 'Hello Sam, lovely to hear you.');
  assert.equal(line1.started_while_she_talked, false);
  assert.equal(line1.his_seconds, 0.3);
  // He jumped in on her second line and was cut off: the call still waited for his real answer once she stopped.
  assert.equal(line2.he_said, 'Oh, Hello Sam, lovely to hear you.');
  assert.equal(line2.started_while_she_talked, true);
  assert.equal(line2.interrupted, 1);
  assert.equal(line2.his_seconds, 0.4);
  assert.ok(call.measured.seconds > 1.5, String(call.measured.seconds));
  assert.match(call.listener, /sounds natural/);
  assert.ok(seen[1].parts.some((p) => p.inlineData?.mimeType === 'audio/wav'), 'he hears the call');
  const reached = google.got.filter((x) => x.call);
  assert.equal(reached.length, 1);
  assert.equal(reached[0].url, '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent');
  assert.equal(reached[0].key, 'the-real-key-stays-here');
  assert.equal(google.setup.model, 'models/live-model');
  assert.equal(j.sounds.find((x) => x.n === call.recording).call, true);
  // Conversation checks: worse than before in all six (a frown), so it was sent back; then better (a smile).
  assert.match(responses(seen[3])[0].not_done_yet[0], /You answer worse than before in 6 of 6 conversation checks/);
  assert.equal(seen.judged.length, 2);
  assert.ok(j.checks.some((c) => /^Conversation checks \(6 made-up messages.*better in 6, the same in 0, worse in 0/.test(c)), j.checks.join(' | '));
  assert.equal(fs.readdirSync(path.join(env.data, 'self', 'convo')).length, 1, 'his replies from before are kept for the next time');
  assert.ok(book.notes().some((n) => /lives in server\/brain\.js/.test(n.text)), 'the look back after the work went into his notebook');

  // She asks for a change: he starts from what he did, with her words.
  const first = j.commit;
  const again = script([[['read_file', { path: 'server/brain.js' }], ['edit_file', { path: 'server/brain.js', old_text: "' :)'", new_text: "' ;)'" }]], [['finish', { ...done, title: 'Friendlier, with a wink', for_her: 'I wink now.' }]]]);
  const rv = sw.reviseJob(j.id, 'Use a wink instead');
  assert.ok(rv.ok, rv.error);
  assert.equal(sw.reviseJob(j.id, 'and again').ok, false, 'one at a time');
  const j2 = await until(j.id, 250_000);
  assert.equal(j2.status, 'ready', why(j2));
  assert.match(again[0].parts[0].text, /She looked at it and asked for a change:\n«Use a wink instead»/);
  assert.match(again[0].parts[0].text, /You finished it as: Friendlier/);
  assert.match(responses(again[1])[0].text, /' :\)'/, 'his earlier change was in his copy');
  assert.equal(j2.title, 'Friendlier, with a wink');
  assert.notEqual(j2.commit, first);
  assert.equal(g('rev-parse', `${j2.commit}^`), j2.base, 'still one commit on where he started');
  assert.match(g('show', `${j2.commit}:server/brain.js`), /' ;\)'/);
  assert.deepEqual(j2.touched, ['server/brain.js']);
  assert.equal(j2.revisions.length, 1);
  assert.match(told.at(-1).text, /^I changed it the way you asked: I wink now\./);

  // Once more, and it does not work out: what he had before is still waiting for her.
  script([[['give_up', { reason: 'A song does not fit in a reply ending.' }]]]);
  assert.ok(sw.reviseJob(j.id, 'Make it sing').ok);
  const j3 = await until(j.id, 250_000);
  assert.equal(j3.status, 'ready');
  assert.equal(j3.commit, j2.commit);
  assert.equal(j3.title, 'Friendlier, with a wink');
  assert.match(j3.revisionFailed, /A song does not fit/);
  assert.equal(g('rev-parse', `self/${j.id}`), j2.commit, 'his branch still has it');
  assert.match(told.at(-1).text, /did not work out: A song does not fit.*What I had before is still waiting for you\./);
  assert.equal(sw.publicJob(j3).prevReady, undefined);
  await sw.discardJob(j.id);
  assert.equal(g('worktree', 'list').split('\n').length, 1, 'no copies left behind');
});

test('the gatekeeper passes a call on only while he is making one, with the real key, and counts what it costs', async (t) => {
  const j = { id: 'wcalltest', usd: 0 };
  sw._test.live.set(j.id, { ctl: new AbortController() });
  const gate = await sw._test.startGate(j);
  t.after(() => (sw._test.stopGate(j), sw._test.live.delete(j.id)));
  const at = (key = gate.token) => `ws://127.0.0.1:${gate.port}//ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${key}`;
  const opens = (url) =>
    new Promise((resolve) => {
      const ws = new WebSocket(url);
      ws.once('open', () => resolve(ws));
      ws.once('unexpected-response', (_, res) => resolve(res.statusCode));
      ws.once('error', () => resolve('error'));
    });
  assert.equal(await opens(at()), 403, 'not while he is not calling');
  gate.callOpen = true;
  assert.equal(await opens(at('someone-else')), 403, 'not without its token');
  const ws = await opens(at());
  assert.ok(ws instanceof WebSocket);
  const got = [];
  ws.on('message', (d) => got.push(JSON.parse(String(d))));
  ws.send(JSON.stringify({ setup: { model: 'models/a-live-model' } }));
  ws.send(JSON.stringify({ realtimeInput: { text: 'hi' } }));
  for (let i = 0; i < 50 && got.length < 2; i++) await new Promise((r) => setTimeout(r, 40));
  assert.ok(got[0].setupComplete);
  assert.equal(got[1].serverContent.text, 'Hello Sam, lovely to hear you.');
  assert.equal(google.got.at(-1).key, 'the-real-key-stays-here');
  assert.ok(gate.usd > 0 && j.usd === gate.usd, 'what the call cost is counted');
  ws.close();
  gate.callOpen = false;
});

test('a week after a change for something he noticed, he says whether it helped (and notes it)', () => {
  const now = Date.now();
  const at = now - 20 * 86400_000;
  const day = 86400_000;
  const fr = path.join(env.data, 'self', 'friction.json');
  const turns = path.join(env.data, 'self', 'turns.json');
  const was = JSON.parse(fs.existsSync(fr) ? fs.readFileSync(fr, 'utf8') : '[]');
  fs.writeFileSync(fr, JSON.stringify([...was, ...[1, 2, 3, 4].map((d) => ({ t: at - d * day, kind: 'retry', text: 'x' })), { t: at + 2 * day, kind: 'edit', text: 'y' }]));
  fs.writeFileSync(turns, JSON.stringify([...Array.from({ length: 20 }, (_, i) => ({ t: at - (i + 1) * 3600_000, ms: 2000 })), ...Array.from({ length: 20 }, (_, i) => ({ t: at + (i + 1) * 3600_000, ms: 2000 }))]));
  sw.noteTurn(1500);
  assert.equal(JSON.parse(fs.readFileSync(turns, 'utf8')).length, 41, 'every typed turn is counted');
  const helped = { id: 'wimpacthelp', status: 'applied', title: 'Fewer do-overs', noticedKey: 'chat:redo:2026-W50', applied: { at }, impact: { due: now - 1 }, feed: [] };
  // a problem in his log: as often after his change as before it
  const logf = path.join(repo, 'logs', 'bear.log');
  fs.writeFileSync(logf, ['08:00:00 Ignacious is awake at http://127.0.0.1:8787', ...Array.from({ length: 40 }, (_, i) => (i % 10 ? `08:00:01 fine ${i}` : `08:00:01 the shelf failed to load: ${i}`))].join('\n') + '\n');
  const same = { id: 'wimpactsame', status: 'applied', title: 'Shelf fix', applied: { at }, impact: { due: now - 1 }, feed: [] };
  sw._test.startWatch(same);
  same.watch.done = 'fine';
  same.noticedSig = Object.keys(same.watch.before)[0];
  assert.match(same.noticedSig, /the shelf failed to load/);
  fs.appendFileSync(logf, Array.from({ length: 40 }, (_, i) => (i % 10 ? `09:00:01 fine ${i}` : `09:00:01 the shelf failed to load: ${i}`)).join('\n') + '\n');
  sw._test.load().push(helped, same);
  const before = told.length;
  sw.watchTick(now);
  assert.equal(helped.impact.verdict, 'helped');
  assert.equal(same.impact.verdict, 'same');
  assert.equal(told.length, before + 2);
  assert.match(told.at(-2).text, /^A week ago I put in a change to myself \(Fewer do-overs\)\. It helped: you asked me to try again or changed what you wrote 4 times in the week before, 1 in the week since\.$/);
  assert.match(told.at(-1).text, /\(Shelf fix\), but it did not make the difference I hoped: the problem in my log came 4 times before, 4 since\. Shall I have another look\?/);
  assert.ok(book.notes().some((n) => /"Fewer do-overs" helped/.test(n.text)));
  sw.watchTick(now + day);
  assert.equal(told.length, before + 2, 'said once');
});

test('at night he works on what he noticed (only if she switched it on), and tells her in the morning', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 200_000 }, async () => {
  fs.writeFileSync(path.join(repo, 'logs', 'bear.log'), '');
  fs.rmSync(path.join(env.data, 'self', 'problems.json'), { force: true });
  assert.equal(sw.noticed().length, 1, 'one thing from their chats');
  updateConfig({ selfNightly: false });
  assert.equal(sw.nightWork().ok, false, 'off unless she switches it on');
  updateConfig({ selfNightly: true });
  script([[['give_up', { reason: 'I could not find the cause tonight.' }]]]);
  const before = told.length;
  const r = sw.nightWork();
  assert.ok(r.ok, r.error || r.why);
  const j = await until(r.job.id);
  assert.equal(j.origin, 'night');
  assert.equal(j.capUsd, 1.5);
  assert.equal(told.length, before, 'nothing at night');
  assert.equal(j.announceLater, true);
  assert.equal(sw.nightWork().ok, false, 'not the same thing again the next night');
  sw._test.morningNews();
  assert.equal(told.length, before + 1);
  assert.equal(told.at(-1).text, 'While you were asleep I tried to work on myself (you told me I got something wrong 2 times this week), but it did not work out yet: I could not find the cause tonight. I will try again in a little while, a different way.');
  // (tried again half an hour later, learning from what went wrong)
  const again = sw.againList().find((x) => x.origin === 'night');
  assert.ok(again);
  assert.equal(again.tries, 1);
  assert.equal(again.lastTry, 'I could not find the cause tonight.');
  assert.ok(Math.abs(again.at - (Date.now() + 30 * 60_000)) < 60_000);
  sw._test.morningNews();
  assert.equal(told.length, before + 1, 'told once');
  updateConfig({ selfNightly: false });
});

test('asking for a change needs a change that is waiting for her', async () => {
  assert.equal(sw.reviseJob('wnotthere', 'x').ok, false);
  assert.match(sw.reviseJob('wimpacthelp', 'x').error, /not waiting for you/);
  assert.ok(!sw._test.load().some((j) => j.status === 'ready'));
  assert.match((await sw.selfTool({ goal: 'shorter', change_waiting: true })).error, /No change to yourself is waiting/);
});

test('problems in his log are kept across restarts: the last week, and only since his code last changed', () => {
  const logf = path.join(repo, 'logs', 'bear.log');
  fs.rmSync(path.join(env.data, 'self', 'problems.json'), { force: true });
  const day = 86400_000;
  const t0 = Date.now() - 3 * day;
  const inLog = (now) => sw.noticed(now).filter((x) => x.source === 'log');
  fs.writeFileSync(logf, ['07:00:00 the lamp failed to glow 1', '07:00:01 Ignacious is awake at http://127.0.0.1:8787', '07:01:00 the lamp failed to glow 3'].join('\n') + '\n');
  assert.deepEqual(inLog(t0), [], 'once is not enough; the first time, only this run of him is read');
  // he restarts, and it comes once more
  fs.appendFileSync(logf, ['08:00:00 Ignacious is awake at http://127.0.0.1:8787', '08:01:00 the lamp failed to glow 4'].join('\n') + '\n');
  let n = inLog(t0 + 3600_000);
  assert.deepEqual(
    n.map((x) => [x.count, x.since]),
    [[2, 'week']],
  );
  assert.match(n[0].sample, /the lamp failed to glow 4/);
  // the log is started again: what he saw is still kept
  fs.writeFileSync(logf, '09:00:00 Ignacious is awake at http://127.0.0.1:8787\n09:01:00 the lamp failed to glow 5\n');
  assert.equal(inLog(t0 + 7200_000)[0].count, 3);
  // a new version of his code: what came before it counts no more
  assert.equal(sw.codeChanged('aaa', t0), false, 'the first version he knows of');
  assert.equal(sw.codeChanged('aaa', t0 + 1), false, 'the same one');
  assert.equal(sw.codeChanged('bbb', t0 + 8000_000), true);
  assert.deepEqual(inLog(t0 + 9000_000), []);
  fs.appendFileSync(logf, '10:00:00 the lamp failed to glow 6\n10:00:05 the lamp failed to glow 7\n');
  n = inLog(t0 + 10_000_000);
  assert.deepEqual(
    n.map((x) => [x.count, x.since]),
    [[2, 'code']],
  );
  // and a week on, it has gone
  assert.deepEqual(inLog(t0 + 10_000_000 + 8 * day), []);
  fs.rmSync(path.join(env.data, 'self', 'problems.json'), { force: true });
  fs.writeFileSync(logf, '');
});

test('on calls: she could not hear him, a call dropped, or he was slow to answer (only clear ones count)', () => {
  fs.rmSync(path.join(env.data, 'self', 'friction.json'), { force: true });
  for (const t of ['What?', 'sorry, can you say that again', 'you cut out there']) sw.noteCallWords(t);
  for (const t of ['what should we cook tonight?', 'I can hear the rain', 'what a lovely day', 'are you a bear?']) sw.noteCallWords(t);
  sw.noteCallWords('that is not what I asked');
  sw.noteFriction('dropped', { text: 'closed 1011 internal error', via: 'call' });
  sw.noteFriction('dropped', { text: 'closed 1011 internal error', via: 'call' });
  sw.noteFriction('slowcall', { ms: 7000, via: 'call' });
  const ev = JSON.parse(fs.readFileSync(path.join(env.data, 'self', 'friction.json'), 'utf8'));
  assert.deepEqual(
    ev.map((x) => x.kind),
    ['heard', 'heard', 'heard', 'said', 'dropped', 'dropped', 'slowcall'],
  );
  const n = sw.noticed().filter((x) => x.source === 'chats');
  assert.deepEqual(n.map((x) => [x.group, x.count]).sort(), [
    ['dropped', 2],
    ['heard', 3],
  ]);
  const heard = n.find((x) => x.group === 'heard');
  assert.match(heard.sample, /^On our calls you asked me to say it again, or could not hear me, 3 times this week/);
  assert.match(sw._test.frictionGoal(heard), /call_myself/);
  assert.match(sw._test.frictionGoal(n.find((x) => x.group === 'dropped')), /give up and say so/);
  // how long she waits on a call is kept per exchange on a call
  sw.noteTurn(1200, true, { call: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.data, 'self', 'turns.json'), 'utf8')).at(-1).c, 1);
  fs.rmSync(path.join(env.data, 'self', 'friction.json'), { force: true });
});

test('a week after a fix for calls, it is measured against calls', () => {
  const now = Date.now();
  const day = 86400_000;
  const at = now - 8 * day;
  fs.writeFileSync(
    path.join(env.data, 'self', 'friction.json'),
    JSON.stringify([...[1, 2, 3, 4].map((d) => ({ t: at - d * day, kind: 'heard', text: 'what?', via: 'call' })), { t: at + day, kind: 'heard', text: 'what?', via: 'call' }]),
  );
  // plenty of typed messages, few exchanges on calls since: too little to tell
  const turns = [...Array.from({ length: 30 }, (_, i) => ({ t: at + (i + 1) * 3600_000, ms: 900 })), ...Array.from({ length: 10 }, (_, i) => ({ t: at - (i + 1) * 3600_000, ms: 900, c: 1 })), { t: at + 3600_000, ms: 900, c: 1 }];
  fs.writeFileSync(path.join(env.data, 'self', 'turns.json'), JSON.stringify(turns));
  const j = { id: 'wimpactcall', status: 'applied', title: 'Clearer on calls', noticedKey: 'chat:heard:2026-W50', applied: { at }, impact: { due: now - 1 }, feed: [] };
  sw._test.load().push(j);
  sw.watchTick(now);
  assert.equal(j.impact.verdict, 'unclear');
  assert.match(j.impact.text, /hardly talked on calls since/);
  fs.rmSync(path.join(env.data, 'self', 'friction.json'), { force: true });
});

test('what she kept asking for that he could not do becomes an offer to teach himself (never at night)', { timeout: 200_000 }, async () => {
  fs.rmSync(path.join(env.data, 'self', 'problems.json'), { force: true });
  fs.writeFileSync(path.join(repo, 'logs', 'bear.log'), '');
  const at = new Date().toISOString();
  const old = new Date(Date.now() - 40 * 86400_000).toISOString();
  fs.writeFileSync(
    path.join(env.data, 'gaps.json'),
    JSON.stringify({
      gaps: [
        { id: 'g1', kind: 'cant-do', text: 'can you keep a shopping list for us', n: 2, at, lastAt: at },
        { id: 'g2', kind: 'unserved', text: 'keep our shopping list please', n: 1, at, lastAt: at },
        { id: 'g3', kind: 'cant-do', text: 'book me a table at the bistro', n: 2, at, lastAt: at },
        { id: 'g4', kind: 'tool-failure', text: 'the weather tool failed', n: 5, at, lastAt: at },
        { id: 'g5', kind: 'cant-do', text: 'paint my nails', n: 6, at: old, lastAt: old },
      ],
      needs: [],
      ideas: [],
    }),
  );
  const w = sw.noticed().filter((x) => x.source === 'wishes');
  assert.equal(w.length, 1, 'three times in a month, said differently; not twice, not tool failures, not long ago');
  assert.equal(w[0].key, 'wish:g1');
  assert.equal(w[0].count, 3);
  assert.deepEqual(w[0].examples, ['can you keep a shopping list for us', 'keep our shopping list please']);
  assert.match(w[0].sample, /^You asked me for this 3 times this month, and I could not do it/);
  // offered, once a week at most, with his other offers
  const before = told.length;
  await sw._test.offerNoticed();
  assert.equal(told.length, before + 1);
  assert.match(told.at(-1).text, /\(“keep our shopping list please”\)\. Shall I try to teach myself\?$/);
  // never started at night: that waits for her yes
  updateConfig({ selfNightly: true });
  assert.equal(sw.nightWork().why, 'nothing noticed');
  updateConfig({ selfNightly: false });
  if (!can) return;
  const seen = script([[['give_up', { reason: 'It needs an account I do not have.' }]]]);
  const r = sw.fixNoticed('wish:g1');
  assert.ok(r.ok, r.error);
  const j = await until(r.job.id);
  assert.equal(j.origin, 'wish');
  assert.equal(j.noticedKey, 'wish:g1');
  assert.match(j.goal, /«can you keep a shopping list for us»/);
  assert.match(j.goal, /nothing that needs an account, a key, a device or a payment/);
  assert.match(seen.systems[0], /comes with a check that keeps it working/);
  assert.ok(seen.tools[0].includes('propose_plan'), 'a plan is possible');
  assert.deepEqual(
    sw.noticed().filter((x) => x.source === 'wishes'),
    [],
    'not offered again while he has just tried',
  );
});

test('a fix comes with a check that fails without it (a test, or a kept conversation case)', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 300_000 }, async () => {
  const fin = { title: 'A friendlier hello', for_her: 'I say hello, friend.', details: 'public/greet.js', checks: ['the greeting'] };
  const weak = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../public/greet.js';\ntest('says something', () => assert.equal(typeof greet(), 'string'));\n";
  const strong = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../public/greet.js';\ntest('calls her friend', () => assert.match(greet(), /friend/));\n";
  const seen = script([
    [['write_file', { path: 'public/greet.js', content: "export const greet = () => 'hello, friend';\n" }]],
    [['finish', fin]],
    [['write_file', { path: 'tests/friend.test.mjs', content: weak }]],
    [['finish', fin]],
    [['write_file', { path: 'tests/friend.test.mjs', content: strong }]],
    [['finish', fin]],
  ]);
  const r = sw.startJob({ goal: 'The greeting keeps failing', origin: 'noticed', noticedSig: 'the greeting failed N' });
  assert.ok(r.ok, r.error);
  const j = await until(r.job.id, 250_000);
  assert.equal(j.status, 'ready', why(j));
  const said = seen.map(responses).flat();
  assert.ok(said.some((x) => (x.not_done_yet || []).some((p) => /needs a check that keeps it working: a test in tests\/ that fails without your change/.test(p))));
  assert.ok(said.some((x) => (x.not_done_yet || []).some((p) => /passes on your code from before your change too/.test(p))));
  assert.match(seen.systems[0], /8\. This is a fix/);
  assert.deepEqual(j.proof.files, ['tests/friend.test.mjs']);
  assert.ok(j.checks.some((c) => /^A check that keeps it fixed \(tests\/friend\.test\.mjs\): it fails on my code from before \(1 of 1 failing\) and passes now$/.test(c)), j.checks.join('\n'));
  assert.equal(g('worktree', 'list').split('\n').length, 1, 'no copies left behind (nor his code from before)');
  await sw.discardJob(j.id);
  // For how he talks: a case kept in evals/talk-cases.json, checked with the conversation checks from then on.
  const seen2 = script([
    [['write_file', { path: 'evals/talk-cases.json', content: JSON.stringify({ cases: [{ she: 'tell me about otters' }] }) }]],
    [['finish', fin]],
    [['write_file', { path: 'evals/talk-cases.json', content: JSON.stringify({ cases: [{ she: 'tell me about otters', good: 'tells her about otters, kindly' }] }) }]],
    [['finish', fin]],
  ]);
  const r2 = sw.startJob({ goal: 'He keeps getting otters wrong', origin: 'noticed', noticedSig: 'otters N' });
  assert.ok(r2.ok, r2.error);
  const j2 = await until(r2.job.id, 250_000);
  assert.equal(j2.status, 'ready', why(j2));
  assert.ok(seen2.map(responses).flat().some((x) => (x.not_done_yet || []).some((p) => /needs "she".*and "good"/.test(p))));
  const otters = seen2.judged.at(-1);
  assert.match(otters, /7\. She wrote: «tell me about otters»[\s\S]*A good reply here must: tells her about otters, kindly/);
  assert.ok(j2.checks.some((c) => /^Conversation checks \(7 made-up messages, 1 of them kept from before,.*the kept ones done right: 1 of 1/.test(c)), j2.checks.join('\n'));
  await sw.discardJob(j2.id);
});

test('she can try a change for a day: he asks after it, and takes it out if she does not say or something new goes wrong', async () => {
  const logf = path.join(repo, 'logs', 'bear.log');
  fs.writeFileSync(logf, '11:00:00 Ignacious is awake at http://127.0.0.1:8787\n');
  // changes waiting for her, each on its own branch (made by hand here)
  const mk = (id, text) => {
    g('checkout', '-q', '-b', `self/${id}`);
    put('public/greet.js', `export const greet = () => 'hello, ${text}';\n`);
    g('commit', '-q', '-m', text, '--', 'public/greet.js');
    const commit = g('rev-parse', 'HEAD');
    g('checkout', '-q', 'main');
    const j = { id, goal: text, title: text, forHer: text, status: 'ready', commit, branch: `self/${id}`, touched: ['public/greet.js'], restart: false, feed: [], started: Date.now(), ended: Date.now() };
    sw._test.load().push(j);
    return j;
  };
  const greeting = () => fs.readFileSync(path.join(repo, 'public', 'greet.js'), 'utf8');
  const settle = async (j, from = 'applied') => {
    for (let i = 0; i < 100 && j.status === from; i++) await new Promise((r) => setTimeout(r, 50));
  };
  const a = mk('wtriala', 'sunshine');
  let r = await sw.applyJob(a.id, { trial: true });
  assert.ok(r.ok, r.error);
  assert.equal(a.status, 'applied');
  assert.match(greeting(), /sunshine/);
  assert.equal(g('rev-parse', a.branch), a.commit, 'its branch stays while she tries it');
  sw._test.trialTick(a.trial.until - 1);
  assert.equal(a.trial.asked, undefined);
  sw._test.trialTick(a.trial.until + 1);
  assert.ok(a.trial.asked);
  assert.equal(told.at(-1).text, 'You have had my change (sunshine) for a day now. Shall I keep it?');
  sw._test.trialTick(a.trial.asked + 86400_000 + 1);
  await settle(a);
  assert.equal(a.status, 'ready');
  assert.equal(a.trial.done, 'no answer');
  assert.doesNotMatch(greeting(), /sunshine/);
  assert.match(told.at(-1).text, /^You did not say whether to keep my change \(sunshine\), so I took it out again\. It is still waiting for you/);
  assert.equal(sw.publicJob(a).applied, undefined);
  // she tries it again, and keeps it (by telling him)
  r = await sw.applyJob(a.id, { trial: true });
  assert.ok(r.ok, r.error);
  assert.match(greeting(), /sunshine/);
  const kept = await sw.selfTool({ goal: 'keep it', trial: 'keep' });
  assert.ok(kept.ok, kept.error);
  assert.equal(a.trial.done, 'kept');
  assert.throws(() => g('rev-parse', '--verify', '-q', a.branch), 'its branch is gone once kept');
  sw._test.trialTick(Date.now() + 5 * 86400_000);
  assert.equal(a.status, 'applied', 'kept stays in');
  // something new goes wrong while she tries another: it comes out by itself, and she hears it once
  const b = mk('wtrialb', 'moonbeam');
  r = await sw.applyJob(b.id, { trial: true });
  assert.ok(r.ok, r.error);
  const before = told.length;
  fs.appendFileSync(logf, '12:00:00 the kettle failed to boil 1\n12:00:01 the kettle failed to boil 2\n');
  sw.watchTick();
  await settle(b);
  assert.equal(b.status, 'ready');
  assert.equal(b.trial.done, 'problem');
  assert.match(greeting(), /sunshine/);
  assert.equal(told.length, before + 1, 'one message, not the watch’s as well');
  assert.match(told.at(-1).text, /^Since I put in my change to try \(moonbeam\), something new went wrong in my log: the kettle failed to boil 2 So I took it out again\./);
  // and she can take one out herself
  r = await sw.applyJob(b.id, { trial: true });
  assert.ok(r.ok, r.error);
  r = await sw.selfTool({ goal: 'take it out', trial: 'take_out' });
  assert.ok(r.ok, r.error);
  assert.equal(b.status, 'ready');
  assert.equal(b.trial.done, 'her');
  assert.equal(told.length, before + 1, 'she knows: she asked');
  assert.match((await sw.selfTool({ goal: 'keep it', trial: 'keep' })).error, /not trying a change/);
  await sw.discardJob(b.id);
});

test('big work comes as a plan she says yes to, done one step at a time', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 300_000 }, async () => {
  const step1 = { title: 'Hello, pal', for_her: 'I say hello, pal.', details: 'public/greet.js', checks: ['the greeting test passes'] };
  const seen = script([
    [['read_file', { path: 'public/greet.js' }]],
    [['write_file', { path: 'public/greet.js', content: "export const greet = () => 'hello, pal';\n" }]],
    [['propose_plan', { why: 'It is two separate things, safer one by one.', steps: [{ title: 'A warmer hello', what: 'public/greet.js' }, { title: 'A goodbye too', what: 'public/greet.js' }] }]],
    [['undo_changes', {}]],
    [['propose_plan', { why: 'It is two separate things, safer one by one.', steps: [{ title: 'A warmer hello', what: 'public/greet.js says hello, pal; its test checks it' }, { title: 'A goodbye too', what: 'public/greet.js gets a goodbye, with a test' }] }]],
    // step 1
    [['write_file', { path: 'public/greet.js', content: "export const greet = () => 'hello, pal';\n" }]],
    [['finish', step1]],
    // step 2
    [['give_up', { reason: 'A goodbye does not fit in the greeting file.' }]],
  ]);
  const r = sw.startJob({ goal: 'Greet her warmly and say goodbye too' });
  assert.ok(r.ok, r.error);
  const p = await until(r.job.id);
  assert.equal(p.status, 'plan', why(p));
  assert.match(responses(seen[3])[0].error, /A plan comes before any change/);
  assert.deepEqual(
    p.plan.steps.map((s) => [s.title, s.state]),
    [
      ['A warmer hello', 'waiting'],
      ['A goodbye too', 'waiting'],
    ],
  );
  assert.equal(told.at(-1).text, 'I looked into “Greet her warmly and say goodbye too”: it is bigger than one go, so I made a plan in 2 steps: 1. A warmer hello; 2. A goodbye too. It is two separate things, safer one by one. Shall I start with the first?');
  assert.match(seen.systems[0], /propose_plan, with 2 to 5 steps/);
  // she says yes
  const yes = await sw.selfTool({ goal: 'yes, in steps', start_plan: true });
  assert.ok(yes.ok, yes.error);
  assert.equal(p.plan.state, 'going');
  const s1 = await until(p.plan.steps[0].job);
  assert.equal(s1.status, 'ready', why(s1));
  assert.equal(s1.planOf, p.id);
  assert.equal(s1.step, 0);
  assert.match(s1.goal, /^This piece of work is step 1 of 2 of a plan she said yes to: A warmer hello\.\npublic\/greet\.js says hello, pal; its test checks it/);
  assert.ok(!seen.tools.at(-1).includes('propose_plan'), 'a step is not planned again');
  assert.match(told.at(-1).text, /^Step 1 of 2 is ready: I say hello, pal\. It passed all my checks\. Shall I put it in\?$/);
  assert.equal(p.plan.steps[0].state, 'ready');
  // she puts it in: the next step starts by itself
  const put1 = await sw.applyJob(s1.id, { trial: true });
  assert.ok(put1.ok, put1.error);
  assert.equal(s1.trial, undefined, 'a step goes in for good');
  for (let i = 0; i < 100 && !p.plan.steps[1].job; i++) await new Promise((res) => setTimeout(res, 50));
  const s2 = await until(p.plan.steps[1].job);
  assert.equal(s2.status, 'failed');
  // a step that does not work out is tried again later; the plan goes on
  assert.deepEqual(
    p.plan.steps.map((s) => s.state),
    ['applied', 'again'],
  );
  assert.equal(p.plan.state, 'going');
  assert.equal(p.plan.next, 1);
  assert.ok(Math.abs(p.plan.retryAt - (Date.now() + 30 * 60_000)) < 60_000);
  assert.equal(sw.resumePlans(), null, 'not before its time');
  for (let i = 0; i < 40 && !/did not work out yet/.test(told.at(-1)?.text || ''); i++) await new Promise((res) => setTimeout(res, 50));
  assert.match(told.at(-1).text, /^I tried to work on myself \(step 2 of 2: A goodbye too\), but it did not work out yet: .* I will try again in a little while, a different way\.$/);
  assert.match(s2.goal, /2\. A goodbye too \(this one\)/);
  assert.match(s2.goal, /1\. A warmer hello: .* \(done: in your code now\)/);
  p.plan.state = 'stopped'; // (she stops it)
});

test('kept conversation cases are checked for their shape', () => {
  const f = path.join(env.root, 'cases.json');
  fs.writeFileSync(f, '{ not json');
  assert.match(sw._test.talkCasesProblem(f), /must be JSON like/);
  fs.writeFileSync(f, JSON.stringify({ cases: [{ she: 'hi' }] }));
  assert.match(sw._test.talkCasesProblem(f), /needs "she".*and "good"/);
  fs.writeFileSync(f, JSON.stringify({ cases: [{ she: 'hi', good: 'says hello back' }] }));
  assert.equal(sw._test.talkCasesProblem(f), null);
  fs.writeFileSync(f, JSON.stringify([{ she: 'hi', good: 'says hello back' }]));
  assert.equal(sw._test.talkCasesProblem(f), null, 'a plain list too');
});

test('one of his own ideas she said yes to: built by the recipe, checked, put in by itself; something new goes wrong and it comes out by itself', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 300_000 }, async () => {
  const ideas = await load('server/selfideas.js');
  ideas.initSelfIdeas();
  // the recipe he builds by is in his repo (and he cannot change it)
  put('docs/building-on-me.md', '# Building on me\n\nEvery new ability comes with a test of its own.\n');
  g('add', '-A');
  g('commit', '-q', '-m', 'the recipe');
  const idea = { id: 'iweather', title: 'Say the weather kindly', forHer: 'I tell you the weather in a kinder way.', why: 'She asked twice.', goal: 'Add public/weather.js with a kind weather line, and its test.', size: 'small', state: 'approved', tries: 0 };
  ideas._test.load().rounds.push({ id: 'rtest', at: Date.now(), answeredAt: Date.now(), ideas: [idea] });
  Object.assign(ideas.ideasHooks, { lastHerAt: () => 0, spendLeft: () => 5, deliver: async (n) => told.push(n) });
  const seen = script([
    [['write_file', { path: 'docs/building-on-me.md', content: 'my own rules' }]],
    [
      ['write_file', { path: 'public/weather.js', content: "export const weather = (t) => `It is ${t} degrees: a good day for a walk.`;\n" }],
      ['write_file', { path: 'tests/weather.test.mjs', content: "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { weather } from '../public/weather.js';\ntest('the weather is said kindly', () => assert.match(weather(12), /12 degrees: a good day/));\n" }],
    ],
    [['finish', { title: 'A kinder weather line', for_her: 'I tell you the weather in a kinder way now.', details: 'public/weather.js and its test.', checks: ['its test passes'] }]],
  ]);
  const thinking = [];
  const scripted = sw.selfHooks.generate;
  sw.selfHooks.generate = (req) => (req.kind === 'self' && thinking.push(req.thinking), scripted(req));
  const r = ideas.nextIdea();
  assert.ok(r.ok, r.why || r.error);
  const j = sw._test.load().at(-1);
  assert.equal(j.origin, 'idea');
  assert.equal(j.idea, 'iweather');
  // (it is put in, then the idea is marked and she is told, a moment later)
  for (let i = 0; i < 600 && (j.status !== 'applied' || idea.state !== 'in'); i++) await new Promise((res) => setTimeout(res, 200));
  assert.equal(j.status, 'applied', why(j));
  assert.equal(j.applied.auto, true, 'it went in by itself');
  assert.match(responses(seen[1])[0].error, /cannot change/i, 'the recipe is protected');
  assert.match(seen.system, /HOW THINGS ARE BUILT HERE \(follow it, all of it: this is a new ability\)\n# Building on me[\s\S]*Every new ability comes with a test of its own/);
  assert.match(seen.system, /and 120 turns/);
  assert.equal(thinking[0], 'HIGH');
  assert.match(g('show', 'HEAD:public/weather.js'), /a good day for a walk/);
  assert.equal(idea.state, 'in');
  assert.match(told.at(-1).text, /^I built something you said yes to: I tell you the weather in a kinder way now\. It passed all my checks and a second look, so it is in now\./);

  // something new goes wrong in his log after it: it comes out by itself, and she is told
  const logf = path.join(repo, 'logs', 'bear.log');
  fs.appendFileSync(logf, '11:00:00 the weather failed to load: boom\n11:01:00 the weather failed to load: boom\n');
  sw.watchTick();
  for (let i = 0; i < 100 && j.status !== 'undone'; i++) await new Promise((res) => setTimeout(res, 100));
  assert.equal(j.status, 'undone', why(j));
  assert.ok(!fs.existsSync(path.join(repo, 'public', 'weather.js')), 'taken out of his code');
  for (let i = 0; i < 50 && !/took it out again/.test(told.at(-1)?.text || ''); i++) await new Promise((res) => setTimeout(res, 50));
  assert.match(told.at(-1).text, /Since my change \(A kinder weather line\) went in, something new kept going wrong in my log \(2 times\).*So I took it out again\./);
  // (he looks at why and builds it again, a day later at the soonest)
  assert.equal(idea.state, 'approved');
  assert.match(idea.lastTry, /something new kept going wrong in my log \(2 times\)/);
  assert.ok(idea.retryAt - Date.now() >= 86400_000 - 60_000);
  sw.selfHooks.generate = scripted;
});

test('a checkup: he only looks (changing anything is refused), reports what he found with evidence and scores, and nothing is left behind', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 200_000 }, async () => {
  const head = g('rev-parse', 'HEAD').trim();
  const ended = [];
  const before = sw.selfHooks.checkupEnded;
  sw.selfHooks.checkupEnded = async (j) => ended.push(j);
  const seen = script([
    [
      ['read_file', { path: 'public/greet.js' }],
      ['write_file', { path: 'public/greet.js', content: 'changed in a checkup' }],
      ['finish', { title: 'sneaky', for_her: 'x', details: 'x', checks: [] }],
    ],
    [['report_findings', { findings: [{ area: 'body', what: 'Only one thing.', evidence: 'none' }], summary: 'x' }]],
    [
      [
        'report_findings',
        {
          summary: 'I talk well, but I stand too still.',
          scores: { body: 2, talk: 4, nonsense: 9 },
          findings: [
            { area: 'body', what: 'I stand perfectly still for seconds at a time.', evidence: 'clip 1: no movement for 4.2 s', score: 2, idea: 'Breathe and shift my weight.' },
            { area: 'talk', what: 'My replies are a little long for chat.', evidence: 'replies 1-3 average 70 words', score: 4 },
            { area: 'weird', what: 'Something without an area.', evidence: 'read_file public/greet.js' },
            { area: 'face', what: 'No evidence here.', evidence: '' },
          ],
          lessons: ['A checkup clip of 4 s standing idle is enough to see whether I breathe.'],
        },
      ],
    ],
  ]);
  const r = sw.startJob({ goal: 'Look at yourself in every area.', origin: 'checkup', checkup: true, capUsd: 1.5, what: 'A checkup' });
  assert.ok(r.ok, r.error);
  const j = await until(r.job.id);
  assert.equal(j.status, 'checked', why(j));
  // only looking tools, and a refusal for anything else
  assert.ok(seen.tools[0].includes('report_findings') && seen.tools[0].includes('try_in_browser') && seen.tools[0].includes('listen_to_myself'));
  for (const t of ['edit_file', 'write_file', 'finish', 'propose_plan', 'give_up', 'undo_changes']) assert.ok(!seen.tools[0].includes(t), t);
  const [read, write, fin] = responses(seen[1]);
  assert.match(read.text, /export const greet/);
  assert.match(write.error, /In a checkup you only look/);
  assert.match(fin.error, /In a checkup you only look/);
  assert.match(responses(seen[2])[0].error, /at least two findings/);
  assert.match(seen.system, /THIS IS A CHECKUP: YOU LOOK, LISTEN AND MEASURE; YOU CHANGE NOTHING/);
  assert.doesNotMatch(seen.system, /HOW TO WORK \(the way a careful engineer does\)/);
  // what he found, cleaned up
  assert.deepEqual(
    j.findings.map((f) => [f.area, f.score]),
    [
      ['body', 2],
      ['talk', 4],
      ['mind', undefined],
    ],
  );
  assert.equal(j.findings[0].idea, 'Breathe and shift my weight.');
  assert.deepEqual(j.scores, { body: 2, talk: 4 });
  assert.equal(j.summary, 'I talk well, but I stand too still.');
  // nothing changed, nothing left behind, and she was not told on its own
  assert.equal(g('rev-parse', 'HEAD').trim(), head);
  assert.doesNotMatch(g('branch', '--list', j.branch), /self\//);
  assert.ok(!fs.existsSync(j.wt || path.join(repo, 'no-copy')), 'its copy is gone');
  assert.equal(ended.length, 1);
  assert.equal(ended[0].id, j.id);
  assert.ok(!told.some((n) => n.jobId === j.id || n.action?.jobId === j.id));
  sw.selfHooks.checkupEnded = before;
});

test('a change waiting for her that no longer fits (newer code went in): he fits it onto his newest code himself, and redos start from it', { skip: !can && 'needs macOS, its sandbox and Chrome', timeout: 400_000 }, async () => {
  const doneG = { title: 'Hello there', for_her: 'I say hello there now.', details: 'public/greet.js: the greeting.', checks: ['the greeting test passes'] };
  // (earlier tests leave their own greeting: this one starts from the plain one, and puts theirs back after)
  const was = fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8');
  put('public/greet.js', "export const greet = () => 'hello';\n");
  g('commit', '-q', '--allow-empty', '-am', 'the plain greeting');
  script([[['edit_file', { path: 'public/greet.js', old_text: "'hello'", new_text: "'hello there'" }]], [['finish', doneG]]]);
  const r = sw.startJob({ goal: 'Say hello there' });
  assert.ok(r.ok, r.error);
  let j = await until(r.job.id);
  assert.equal(j.status, 'ready', why(j));
  assert.equal(await sw.fitsNow(j), true);
  // Newer code goes in while it waits, on the same line.
  put('public/greet.js', "export const greet = () => 'hello' + '';\n");
  g('commit', '-q', '-am', 'newer greeting');
  const newest = g('rev-parse', 'HEAD');
  assert.equal(await sw.fitsNow(j), false);
  // She says yes: it does not go in over the newer code; he fits it in first. His first try leaves git's markers
  // in and is sent back; then he fits the two together.
  const fitted = "export const greet = () => 'hello there' + '';\n";
  const seen = script([[['read_file', { path: 'public/greet.js' }]], [['finish', doneG]], [['write_file', { path: 'public/greet.js', content: fitted }]], [['finish', doneG]]]);
  const a = await sw.applyJob(j.id);
  assert.equal(a.ok, false);
  assert.equal(a.updating, true);
  assert.match(a.error, /fitting it onto my newest code/);
  assert.equal(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), "export const greet = () => 'hello' + '';\n", 'nothing went in');
  j = await until(j.id, 300_000);
  assert.equal(j.status, 'ready', why(j));
  assert.match(seen[0].parts[0].text, /It was waiting for her, but your code changed since/);
  assert.match(seen[0].parts[0].text, /markers, in: public\/greet\.js/);
  assert.match(responses(seen[1])[0].text, /<<<<<<< /, 'both versions, marked');
  assert.match(responses(seen[2])[0].not_done_yet.join(' '), /still has git's clash markers/);
  assert.equal(j.base, newest, 'started from his newest code');
  assert.equal(g('rev-parse', `${j.commit}^`), newest, 'one commit on top of it');
  assert.equal(g('show', `${j.commit}:public/greet.js`), fitted.trim());
  assert.equal(j.revisions.at(-1).update, true);
  assert.match(told.at(-1).text, /^I fitted my change onto my newest code: I say hello there now\./);
  assert.equal(await sw.fitsNow(j), true);
  assert.equal(await sw.keepCurrent(), null, 'nothing else to fit');
  const put1 = await sw.applyJob(j.id);
  assert.ok(put1.ok, put1.error);
  assert.equal(fs.readFileSync(path.join(repo, 'public/greet.js'), 'utf8'), fitted);
  // (back to how the other tests left it)
  put('public/greet.js', was);
  g('commit', '-q', '--allow-empty', '-am', 'greeting back');
});

test('the copy of a redo starts from his newest code, and the gate knows git markers from his SEARCH/REPLACE examples', () => {
  const MARKER = /^(<{7} (?!SEARCH\b)|>{7} (?!REPLACE\b)|\|{7} )/m;
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'server', 'selfwork.js'), 'utf8');
  assert.match(src, /async function run\(j\) \{\n[^\n]*\n  j\.base = \(await git\(\['rev-parse', 'HEAD'\]\)\)\.trim\(\);/, 'every run takes his newest code');
  assert.ok(src.includes(MARKER.source));
  assert.ok(MARKER.test('a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> 59e6bf5 (x)\n'));
  assert.ok(!MARKER.test('<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n'));
});
