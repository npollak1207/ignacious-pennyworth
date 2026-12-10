// server/lessons.js (the workshop's lessons notebook) and server/spec.js (turning the planner's answer into a spec).
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const env = isolate('lessons');
after(() => env.cleanup());
const L = await load('server/lessons.js');
const { parseSpec, specText } = await load('server/spec.js');

test('the same lesson said another way is merged, not added twice', () => {
  const a = L.addLesson('LESSON: Wait for bear.storage.get to resolve before rendering the saved list.', { source: 'build' });
  assert.equal(a.merged, false);
  assert.equal(a.lesson.text, 'Wait for bear.storage.get to resolve before rendering the saved list.', 'the "LESSON:" prefix is dropped');
  assert.ok(a.lesson.tags.includes('storage'));
  const b = L.addLesson('Always wait for bear.storage.get to resolve before you render the saved list');
  assert.equal(b.merged, true);
  assert.equal(b.lesson.id, a.lesson.id);
  assert.equal(b.lesson.n, 2);
  const c = L.addLesson('Give every button a type="button" so taps inside forms do not reload the page.');
  assert.equal(c.merged, false);
  assert.equal(L.lessons().length, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(env.file('lessons.json'), 'utf8')).lessons.length, 2, 'kept in data/lessons.json');
});

test('too-short or empty lessons are ignored; emoji are stripped', () => {
  assert.equal(L.addLesson('fix it').lesson, null);
  assert.equal(L.addLesson('').lesson, null);
  const r = L.addLesson('Use bk-btn classes for every primary action button 🎉 in ui.html');
  assert.ok(r.lesson && !/🎉/.test(r.lesson.text));
  assert.ok(L.removeLesson(r.lesson.id));
  assert.equal(L.removeLesson('nope'), false);
});

test('similarity: same meaning scores high, different meaning low', () => {
  assert.ok(L.similarity('Tap targets must be at least 44px tall', 'tap targets should be at least 44px tall') >= 0.6);
  assert.ok(L.similarity('Tap targets must be at least 44px tall', 'Validate ability input numbers before dividing') < 0.2);
  assert.equal(L.similarity('', 'x'), 0);
  assert.deepEqual(L.tokens('Rendering the rendered list'), ['render', 'list'], 'light stemming; stop words dropped');
});

test('relevant lessons favour the kind of job and the words in the request', () => {
  L.addLesson('In tools.js abilities, return a ready sentence in "say" so he can read it out.');
  L.addLesson('Recipe conversions: convert cups to millilitres with 240 ml per cup, in tools.js.');
  const forAbility = L.relevantLessons({ kind: 'ability', text: 'convert recipe cups', limit: 2 }).map((l) => l.text);
  assert.ok(forAbility.some((t) => /Recipe conversions/.test(t)), forAbility.join(' | '));
  assert.ok(forAbility.every((t) => !/type="button"/.test(t)), 'a ui-only lesson is not first for an ability');
  assert.equal(L.relevantLessons({ kind: 'app', limit: 1 }).length, 1);
});

test('the notebook stays bounded, letting go of the weakest lessons first', () => {
  for (let i = 0; i < 90; i++) L.addLesson(`Unique lesson number ${i} about widget${i} gadget${i} sprocket${i} flange${i}`);
  const list = L.lessons();
  assert.equal(list.length, 80);
  assert.ok(list.some((l) => /bear\.storage\.get/.test(l.text)), 'a lesson seen twice outlives the one-off ones');
});

test('LESSON and ROOT CAUSE lines are pulled out of a fixer answer', () => {
  const r = L.extractLessons('ROOT CAUSE: the list rendered before storage loaded\n- **LESSON:** await bear.storage.get before the first render\nLesson: short\nother text');
  assert.equal(r.rootCause, 'the list rendered before storage loaded');
  assert.deepEqual(r.lessons, ['await bear.storage.get before the first render']);
  assert.deepEqual(L.extractLessons(''), { lessons: [], rootCause: '' });
});

test('parseSpec cleans whatever the planner answered and never throws', () => {
  const raw = `Here you go:\n\`\`\`json\n${JSON.stringify({
    name: 'Reading Log 📚',
    kind: 'both',
    icon: 'book',
    color: '#3d5c4a',
    pitch: 'A shelf of books she has read.',
    screens: ['Shelf with an empty state', { name: 'Add', what: 'a form' }],
    abilities: [{ name: 'suggest_next', does: 'picks the next book', input: { mood: 'string' } }, { name: 'bad name!', does: 'x' }],
    acceptance: ['Adding a book shows it on the shelf'],
    uses: ['habit-tracker.list_habits', { skill: 'BAD ID', tool: 'x' }],
    domains: ['https://openlibrary.org/search', 'not a domain', 'localhost'],
    permissions: ['memories', 'camera'],
    images: [{ name: 'Cover Art', prompt: 'a quiet painted bookshelf in warm light' }, { name: 'x', prompt: 'short' }],
    size: 'galactic',
  })}\n\`\`\``;
  const s = parseSpec(raw, { request: 'a reading log' });
  assert.equal(s.name, 'Reading Log');
  assert.equal(s.kind, 'both');
  assert.equal(s.icon, 'book');
  assert.deepEqual(s.abilities.map((a) => a.name), ['suggest_next']);
  assert.equal(s.abilities[0].input, '{"mood":"string"}');
  assert.equal(s.screens.length, 2);
  assert.deepEqual(s.uses, [{ skill: 'habit-tracker', tool: 'list_habits' }]);
  assert.deepEqual(s.domains, ['openlibrary.org']);
  assert.deepEqual(s.permissions, ['memories']);
  assert.deepEqual(s.images.map((i) => i.name), ['cover-art']);
  assert.equal(s.size, 'medium');
  const text = specText(s);
  assert.match(text, /Acceptance criteria:\n1\. Adding a book/);
  assert.match(text, /suggest_next: picks the next book/);
  assert.match(text, /openlibrary\.org/);

  const empty = parseSpec('the model said something odd', { kind: 'ability', name: 'Fallback', request: 'convert units' });
  assert.equal(empty.kind, 'ability');
  assert.equal(empty.name, 'Fallback');
  assert.equal(empty.feasible, true);
  assert.equal(empty.acceptance.length, 1, 'there is always at least one acceptance criterion');
  assert.equal(parseSpec('{"feasible": false, "reason": "needs a camera feed"}').feasible, false);
});
