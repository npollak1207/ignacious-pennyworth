// Whose bear he is (codes.js, bears.js): in someone's own bear he knows who made him and how they go by; in the
// public demo he says he is the demo, and what is switched off there is neither offered nor run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

isolate('codes-persona', { config: { ...QUIET_CONFIG, bearName: 'Test Bear', herName: 'Nick', creatorName: 'Nick', pronoun: 'he' } });
const brain = await load('server/brain.js');
const text = () => [brain.personaParts('chat')].flat(2).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');
const names = () => brain.tools('chat').flatMap((t) => t.functionDeclarations || []).map((d) => d.name);

test('in his own bear: made by him, for him, and "she" in the instructions means him', () => {
  delete process.env.BEAR_DEMO;
  const t = text();
  assert.match(t, /Nick made you, and you are Nick's very own bear/);
  assert.doesNotMatch(t, /made you for Nick as a gift/);
  assert.match(t, /Nick goes by he\/him/);
  assert.ok(names().includes('build_skill'));
});

test('in the demo: he says so, and what is off there is neither offered nor run', async () => {
  process.env.BEAR_DEMO = '1';
  try {
    const t = text();
    assert.match(t, /public demo of yourself/);
    assert.match(t, /lives on phones and computers/);
    const n = names();
    for (const off of ['build_skill', 'improve_myself', 'do_on_web', 'compose_message', 'make_song', 'remember', 'rename_myself']) assert.ok(!n.includes(off), off);
    for (const on of ['draw_picture', 'run_code', 'read_link', 'timer']) assert.ok(n.includes(on), on);
    const r = await brain.executeTool('remember', { text: 'a secret' });
    assert.equal(r.ok, false);
    assert.match(r.error, /off in the demo/);
  } finally {
    delete process.env.BEAR_DEMO;
  }
});
