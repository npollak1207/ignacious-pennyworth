// server/config.js: settings from the app. Only editable keys change, numbers are clamped, times validated.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('config', { config: null });
after(() => env.cleanup());
const { config, updateConfig, DEFAULTS } = await load('server/config.js');

test('defaults apply when there is no config file', () => {
  const c = config();
  assert.equal(c.timezone, 'America/Chicago');
  assert.equal(c.herName, DEFAULTS.herName);
  assert.deepEqual(c.budget, DEFAULTS.budget);
  assert.equal(c.selfRepair, true);
});

test('only editable keys are stored; strings are trimmed and clipped', () => {
  const c = updateConfig({
    bearName: '  Barnaby  ',
    herName: 'Sam',
    models: { chat: 'some-other-model' },
    prices: { default: { in: 0, out: 0 } },
    secret: 'nope',
    voice: 'x'.repeat(100),
    creatorName: '   ',
    micMode: 42,
  });
  assert.equal(c.bearName, 'Barnaby');
  assert.equal(c.herName, 'Sam');
  assert.equal(c.voice.length, 60);
  assert.equal(c.creatorName, DEFAULTS.creatorName, 'blank strings are ignored');
  assert.equal(c.micMode, DEFAULTS.micMode, 'non-strings are ignored');
  assert.deepEqual(c.models, DEFAULTS.models);
  assert.deepEqual(c.prices, DEFAULTS.prices);
  const stored = env.readJSON('config.json');
  for (const k of ['models', 'prices', 'secret']) assert.ok(!(k in stored), `${k} must not be stored`);
});

test('budget values are clamped and junk is ignored', () => {
  const rest = { selfDailyUsd: 3, chatReserveUsd: 1.5 };
  assert.deepEqual(updateConfig({ budget: { dailyUsd: 1000, perBuildUsd: 0 } }).budget, { ...rest, dailyUsd: 100, perBuildUsd: 0.05 });
  assert.deepEqual(updateConfig({ budget: { dailyUsd: -5, perBuildUsd: 99 } }).budget, { ...rest, dailyUsd: 0, perBuildUsd: 20 });
  assert.deepEqual(updateConfig({ budget: { dailyUsd: '7.5', perBuildUsd: 'lots' } }).budget, { ...rest, dailyUsd: 7.5, perBuildUsd: 20 });
  assert.deepEqual(updateConfig({ budget: { perBuildUsd: 2 } }).budget, { ...rest, dailyUsd: 7.5, perBuildUsd: 2 }, 'a partial patch keeps the other value');
  // his building money: 0 to 50 a day
  assert.equal(updateConfig({ budget: { selfDailyUsd: 80 } }).budget.selfDailyUsd, 50);
  assert.equal(updateConfig({ budget: { selfDailyUsd: -1 } }).budget.selfDailyUsd, 0);
  assert.equal(updateConfig({ budget: { selfDailyUsd: 'lots' } }).budget.selfDailyUsd, 0, 'junk is ignored');
  assert.equal(updateConfig({ budget: { selfDailyUsd: 2.5 } }).budget.selfDailyUsd, 2.5);
});

test('her phone number: an international number only; empty takes it away; the phone switches are booleans', () => {
  assert.equal(updateConfig({ herPhone: '+1 (515) 555-0123' }).herPhone, '+15155550123');
  for (const bad of ['5155550123', '+0123456789', '+1 call me', '+1234', 'x'.repeat(30), 42]) {
    assert.equal(updateConfig({ herPhone: bad }).herPhone, '+15155550123', String(bad));
  }
  assert.equal(updateConfig({ herPhone: '+44 7700 900123' }).herPhone, '+447700900123');
  assert.equal(updateConfig({ herPhone: '' }).herPhone, undefined);
  assert.equal(updateConfig({ phoneRing: false }).phoneRing, false);
  assert.equal(updateConfig({ phoneRing: 'no' }).phoneRing, false, 'not a boolean: unchanged');
  assert.equal(updateConfig({ phoneTexts: true }).phoneTexts, true);
});

test('proactive: booleans only, morningAt must be HH:MM', () => {
  let p = updateConfig({ proactive: { morning: false, ideas: 'yes', morningAt: '07:45' } }).proactive;
  assert.equal(p.morning, false);
  assert.equal(p.ideas, true, 'a non-boolean leaves the default');
  assert.equal(p.morningAt, '07:45');
  for (const bad of ['25:00', '7:30', '07:60', '0730', 'soon', '']) {
    p = updateConfig({ proactive: { morningAt: bad } }).proactive;
    assert.equal(p.morningAt, '07:45', `rejects ${JSON.stringify(bad)}`);
  }
  assert.equal(updateConfig({ proactive: { morningAt: '23:59' } }).proactive.morningAt, '23:59');
});

test('selfRepair is stored as a boolean', () => {
  assert.equal(updateConfig({ selfRepair: 0 }).selfRepair, false);
  assert.equal(env.readJSON('config.json').selfRepair, false);
  assert.equal(updateConfig({ selfRepair: 'yes' }).selfRepair, true);
});

test('units, keepAwake and bedtimeAt accept only known values', () => {
  assert.equal(updateConfig({ units: 'K' }).units, 'F');
  assert.equal(updateConfig({ units: 'C' }).units, 'C');
  assert.equal(updateConfig({ keepAwake: 'no' }).keepAwake, true);
  assert.equal(updateConfig({ keepAwake: false }).keepAwake, false);
  assert.equal(updateConfig({ proactive: { bedtimeAt: '24:00' } }).proactive.bedtimeAt, DEFAULTS.proactive.bedtimeAt);
  assert.equal(updateConfig({ proactive: { bedtimeAt: '21:15', bedtime: true } }).proactive.bedtimeAt, '21:15');
  assert.equal(config().proactive.bedtime, true);
});

test('updateConfig survives null and non-object patches', () => {
  assert.doesNotThrow(() => updateConfig(null));
  assert.doesNotThrow(() => updateConfig(undefined));
  assert.equal(config().bearName, 'Barnaby');
});

test(
  'a non-object proactive value is ignored',
  () => {
    updateConfig({ proactive: { morning: false } });
    const p = updateConfig({ proactive: 'off' }).proactive;
    assert.equal(typeof p, 'object');
    assert.equal(p.morning, false);
  },
);

// Kept last: it may leave an invalid timezone behind.
test(
  'an invalid timezone is rejected',
  () => {
    updateConfig({ timezone: 'Mars/Olympus_Mons' });
    assert.equal(config().timezone, 'America/Chicago');
  },
);
