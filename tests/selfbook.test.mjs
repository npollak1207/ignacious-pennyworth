// server/selfbook.js: his notebook (lessons from working on himself: kept once, confirmed when they come again, the
// ones that fit a goal first) and his toolkit (measuring tools he starts with, and his own).
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('selfbook');
const book = await load('server/selfbook.js');
after(() => env.cleanup());

test('lessons are kept once, confirmed when they come again, and the ones that fit a goal come first', () => {
  book.addNotes(['The walk is driven by walker.phase in public/js/world/bear/walk.js.', 'x', 'Speech pieces are made in public/js/speech-pieces.js; the server joins them into one recording.']);
  book.addNotes(['The walk is driven by walker.phase in walk.js (public/js/world/bear).']);
  const all = book.notes();
  assert.equal(all.length, 2, 'too short to keep: "x"; the same lesson twice is one note');
  assert.equal(all.find((n) => /walker\.phase/.test(n.text)).count, 2);
  assert.match(book.relevantNotes('his voice cuts out between speech pieces')[0].text, /Speech pieces/);
  assert.match(book.relevantNotes('he walks stiffly')[0].text, /walker\.phase/);
  book.removeNote(all[0].id);
  assert.equal(book.notes().length, 1);
});

test('his toolkit: the tools he starts with, and his own (which can replace one)', () => {
  const seeds = book.toolkit().map((t) => t.name);
  assert.ok(['walk-to', 'feet-on-floor', 'self-sheet-states'].every((n) => seeds.includes(n)));
  assert.match(book.saveTool({ name: 'x', kind: 'python', code: '1' }).error, /kind is/);
  assert.match(book.saveTool({ name: '!!', kind: 'node', code: '1' }).error, /short name/);
  assert.equal(book.saveTool({ name: 'Feet On Floor', kind: 'page', description: 'mine', code: 'return 1;' }).name, 'feet-on-floor');
  const t = book.findTool('feet-on-floor');
  assert.equal(t.by, 'him');
  assert.equal(t.description, 'mine');
  assert.equal(book.toolkit().filter((x) => x.name === 'feet-on-floor').length, 1);
  assert.equal(book.toolLine(t), '- feet-on-floor (page): mine');
});

test('he starts out knowing a few lessons about his own code, each added once (one she crosses out stays out)', () => {
  const had = book.notes().length;
  const r = book.seedNotes();
  assert.ok(r.added >= 6, String(r.added));
  const seeded = book.notes().filter((n) => n.seed);
  assert.equal(seeded.length, r.added);
  assert.ok(seeded.every((n) => n.count === 2 && n.id.startsWith('n-seed-')));
  assert.ok(seeded.some((n) => /node --test tests\/\*\.test\.mjs/.test(n.text) && /never import server\/index\.js/i.test(n.text)));
  assert.equal(book.seedNotes().added, 0, 'once');
  book.removeNote(seeded[0].id);
  assert.equal(book.seedNotes().added, 0, 'crossed out stays out');
  assert.equal(book.notes().length, had + r.added - 1);
  // and they reach the work they fit
  assert.ok(book.relevantNotes('a test of mine hangs and never ends: a server it starts stays open').some((n) => /closeAllConnections/.test(n.text)));
});
