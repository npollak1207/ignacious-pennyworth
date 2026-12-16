// Before she has ever talked with him, he writes to her about nothing on his own: a "good morning" before they
// have even met would be odd. The morning note (and the other routines that write by themselves: a new outfit,
// a weekly idea, a bedtime nudge, on this day) wait until she has said something to him once.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const env = isolate('met-her', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 0.05 }, proactive: { ...QUIET_CONFIG.proactive, morning: true } } });
after(() => env.cleanup());
const { metHer } = await load('server/memory.js');
const moments = await load('server/moments.js');
const turns = (...t) => fs.writeFileSync(env.file('memory', 'history.json'), JSON.stringify(t.map(([role, text]) => ({ role, text, at: new Date().toISOString() }))));

test('the morning note waits until she has talked with him once', () => {
  fs.mkdirSync(env.file('memory'), { recursive: true });
  assert.equal(metHer(), false);
  assert.equal(moments.routineOn('morning-hello'), false, 'not before they have met');
  turns(['bear', 'Good evening!']);
  assert.equal(metHer(), false, 'his own words do not count');
  turns(['bear', 'Good evening!'], ['user', 'hello you']);
  assert.equal(metHer(), true);
  assert.equal(moments.routineOn('morning-hello'), true, 'and from then on, every morning');
});
