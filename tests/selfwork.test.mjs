// server/selfwork.js: working on himself. A scripted model works on a throwaway repo: it reads a file, changes it,
// runs a test, looks at a test copy of itself, talks to it and hears it (through the gatekeeper, to a stand-in for
// Google), keeps a measuring tool and finishes; the gate checks the work (privacy, syntax, every test, a fresh
// test copy starting) and a reviewer sends it back once; she is asked; it goes in and comes out again. A second
// piece of work tries to put a private word in and is sent back. A third makes a clip of itself moving and a test
// call, changes how it talks (so conversation checks compare it with how it was, and send it back once), and is
// then changed again because she asked (and once more, which does not work out). Also: the gatekeeper's refusals
// and its relay for calls, the numbers from a recording, what he notices from her chats, his watch over a change
// after it goes in, whether it helped a week later, and work at night. The parts that need macOS's sandbox and
// Chrome are skipped where those are missing (and inside the sandbox itself).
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
// after the work gives the next of `retro` as its lessons.
function judging(prompt) {
  const results = [...prompt.matchAll(/(\d+)\. She wrote: «[^»]*»\nReply A: «([^»]*)»\nReply B: «([^»]*)»/g)].map(([, n, a, b]) => ({
    n: +n,
    better: a.includes(':(') !== b.includes(':(') ? (a.includes(':(') ? 'B' : 'A') : a.includes(':)') !== b.includes(':)') ? (a.includes(':)') ? 'A' : 'B') : 'same',
    why: 'the tone',
  }));
  return { results };
}
function script(turns, { reviews = [], retro = [] } = {}) {
  const seen = [];
  seen.reviews = [];
  seen.judged = [];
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
const can = process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec') && !!chromePath() && !process.env.BEAR_IN_SANDBOX;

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
});

test('private words, keys, email addresses and home addresses are caught', () => {
  assert.deepEqual(sw.privacyProblems("const who = 'Sam';"), []);
  assert.ok(sw.privacyProblems('// for Zanzibar Quill').length);
  assert.ok(sw.privacyProblems('mail me at someone@mailbox.org').some((p) => /email/.test(p)));
  assert.deepEqual(sw.privacyProblems("const to = 'sam@example.com', me = 'bear@localhost';"), []);
  assert.ok(sw.privacyProblems("const host = '10.0.0.7';").some((p) => /home network/.test(p)));
});

test('test results are read from the spec reporter', () => {
  const t = sw._test.parseTests('✔ a (1ms)\nℹ tests 3\nℹ pass 2\nℹ fail 1\nℹ skipped 0\n✖ failing tests:\n\ntest at tests/x.test.mjs:3:1\n✖ adds up (2.1ms)\n  AssertionError: 1 !== 2\n');
  assert.equal(t.total, 3);
  assert.equal(t.fail, 1);
  assert.deepEqual(t.failed, ['adds up']);
  assert.match(t.details, /AssertionError/);
});

test('problems in his log since he last started are noticed; quota limits and one-offs are not', () => {
  fs.writeFileSync(
    path.join(repo, 'logs', 'bear.log'),
    ['10:00:00 reply suggestions failed old', '10:00:01 Ignacious is awake at http://127.0.0.1:8787', ...Array.from({ length: 300 }, (_, i) => `10:01:${String(i % 60).padStart(2, '0')} all fine ${i}`), '11:00:00 reply suggestions failed Unexpected token 12', '11:05:00 reply suggestions failed Unexpected token 7', '11:06:00 gemini error 429 quota', '11:06:30 gemini error 429 quota', '11:07:00 one odd failure'].join('\n') + '\n',
  );
  const n = sw.noticed();
  assert.equal(n.length, 1);
  assert.equal(n[0].count, 2);
  assert.match(n[0].sample, /reply suggestions failed/);
  sw.declineNoticed(n[0].key);
  assert.equal(sw.noticed().length, 0);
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
  assert.equal(told.at(-1).text, 'While you were asleep I tried to work on myself (you told me I got something wrong 2 times this week), but it did not work out: I could not find the cause tonight.');
  sw._test.morningNews();
  assert.equal(told.length, before + 1, 'told once');
  updateConfig({ selfNightly: false });
});

test('asking for a change needs a change that is waiting for her', () => {
  assert.equal(sw.reviseJob('wnotthere', 'x').ok, false);
  assert.match(sw.reviseJob('wimpacthelp', 'x').error, /not waiting for you/);
  assert.ok(!sw._test.load().some((j) => j.status === 'ready'));
  assert.match(sw.selfTool({ goal: 'shorter', change_waiting: true }).error, /No change to yourself is waiting/);
});
