// What he says out loud is cut into pieces the speech service takes in one go: none too long, none left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speechPieces } from '../public/js/speech-pieces.js';

const squash = (s) => s.replace(/\s+/g, '');
const story = Array.from({ length: 30 }, (_, i) => `Sentence ${i + 1} says the little bear took 3.5 steps past the owl, then "stopped!" (and listened).`).join(' ');

test('a short line is one piece, as it is', () => {
  assert.deepEqual(speechPieces('Hello there. How are you?'), ['Hello there. How are you?']);
  assert.deepEqual(speechPieces('   '), []);
});

test('a long reply: every word kept, no piece over the limit, pieces end on a sentence', () => {
  for (const max of [480, 600]) {
    const p = speechPieces(story, max);
    assert.ok(p.length > 1);
    assert.equal(squash(p.join(' ')), squash(story), 'nothing left out');
    assert.ok(p.every((x) => x.length <= max), `all within ${max}`);
    assert.ok(p.every((x) => /[.!?…]["')\]]*$/.test(x)), 'whole sentences');
  }
});

test('one sentence too long for a piece breaks at a comma or a space, never inside a word', () => {
  const long = Array.from({ length: 60 }, (_, i) => `and then word${i}`).join(', ') + '.';
  const p = speechPieces(long, 200);
  assert.equal(squash(p.join(' ')), squash(long));
  assert.ok(p.every((x) => x.length <= 200));
  for (const x of p) assert.ok(!/word$/.test(x) || /word\d+$/.test(x), 'no word cut in two');
  // one endless "word" still fits (cut where it must)
  const blob = 'x'.repeat(1000);
  assert.ok(speechPieces(blob, 300).every((x) => x.length <= 300));
  assert.equal(speechPieces(blob, 300).join(''), blob);
});
