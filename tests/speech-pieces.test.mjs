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

test('paragraph breaks become natural breath boundaries on long replies without splitting short ones', () => {
  const shortMulti = 'Hello there.\n\nPut the kettle on and come sit down.';
  assert.deepEqual(speechPieces(shortMulti, 480), ['Hello there. Put the kettle on and come sit down.']);

  const p1 = 'First let us take a proper breath and think through the morning carefully. Everything on the desk is tidy and waiting for you.';
  const p2 = 'Second paragraph begins a fresh thought for the afternoon walk down by the river. Bring a warm scarf in case the wind picks up.';
  const p3 = 'Finally, we can settle in by the fire with a quiet cup of tea and read for a little while before bedtime.';
  const text = `${p1}\n\n${p2}\n\n${p3}`;
  // Each paragraph is ~125-145 chars; max=180 means p1+p2 wouldn't fit together anyway, while max=220 could fit
  // part of p2 into p1 if paragraph breaks weren't respected. With breath chunking at >=35% of max, p1 stays intact.
  const pieces = speechPieces(text, 220);
  assert.equal(squash(pieces.join(' ')), squash(text));
  assert.ok(pieces.every((x) => x.length <= 220));
  assert.equal(pieces[0], p1, 'first paragraph stays whole instead of pulling sentences from the second');
});

test('long sentences prefer strong breath pauses and keep dashes attached to the preceding clause', () => {
  const sentence =
  'We walked slowly down the quiet lane past the orchard, looking at all the early blossoms, and then — just as the evening light turned soft amber — we heard the old brass clock chime six across the garden, warm and unhurried.';
  const pieces = speechPieces(sentence, 130);
  assert.equal(squash(pieces.join(' ')), squash(sentence));
  assert.ok(pieces.every((x) => x.length <= 130));
  assert.ok(pieces[0].endsWith('—') || pieces[0].endsWith(','), `ended on a natural pause: ${pieces[0]}`);
  assert.ok(!/^[—–,;:]/.test(pieces[1]), `next piece does not start with an orphaned pause mark: ${pieces[1]}`);

  const ellipsisSentence =
  'Wait a moment while I think back over all the places we visited last autumn... yes, the little bookshop near the station had those green notebooks.';
  const ep = speechPieces(ellipsisSentence, 100);
  assert.equal(squash(ep.join(' ')), squash(ellipsisSentence));
  assert.ok(ep.every((x) => x.length <= 100));
  assert.ok(ep[0].endsWith('...'), `prefers ellipsis breath boundary: ${ep[0]}`);
});
