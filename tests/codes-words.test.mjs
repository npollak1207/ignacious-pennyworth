// Codes someone chooses (codes.js): words instead of XXXX-XXXX-XXXX, and how they are typed never matters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load } from './helpers/env.mjs';

isolate('codes-words');
const codes = await load('server/codes.js');

test('chosen words: every letter, 12 or more; case, spaces, dashes and accents do not matter', () => {
  assert.throws(() => codes.setCode('Sam', { code: 'little bear' }), /12 or more letters/);
  // (O and I too, which the made codes leave out)
  const { person } = codes.setCode('Sam', { code: 'Ollie Bear Hug', role: 'original' });
  assert.equal(person.role, 'original');
  for (const typed of ['ollie bear hug', 'OLLIE BEAR HUG', 'olliebearhug', 'Ollie-Bear-Hug', '  ollie  bear hug ', 'Öllie Bear Hüg'])
    assert.equal(codes.personByCode(typed)?.name, 'Sam', typed);
  for (const wrong of ['ollie bear hu', 'ollie bear hugs', 'oiiie bear hug', '']) assert.equal(codes.personByCode(wrong), null, wrong);
  // the codes made here are still the kind that cannot be misread
  const made = codes.newCode();
  assert.match(made, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  assert.ok(codes.goodCode(made));
  codes.setCode('Robin', { code: made, pronoun: 'they' });
  assert.equal(codes.personByCode(made.toLowerCase())?.name, 'Robin');
  assert.equal(codes.personByCode('ollie bear hug')?.name, 'Sam');
});
