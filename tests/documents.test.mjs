// Documents both ways (server/docs.js, zip.js): what she shares (PDF, Word, text) is kept and read in full, and
// make_document writes PDFs, Word documents and text files from his Markdown.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const env = isolate('documents');
after(() => env.cleanup());

const docs = await load('server/docs.js');
const zip = await load('server/zip.js');
const media = await load('server/media.js');

const MD = `# Weekend in Bath

A **lovely** two days, with *tea* and [the baths](https://www.romanbaths.co.uk).

## Saturday

- Train at 9:10
- Lunch at Sally Lunn's
  (book ahead)

1. First
2. Second

> Bring an umbrella.

| Time | What |
|---|---|
| 10:00 | Roman Baths & tea |

---

Done.`;

test('a zip written here reads back, file for file', () => {
  const z = zip.writeZip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/b.xml', data: Buffer.from('<x>é</x>') }]);
  const r = zip.readZip(z);
  assert.equal(r.get('a.txt')().toString(), 'hello');
  assert.equal(r.get('dir/b.xml')().toString(), '<x>é</x>');
  assert.throws(() => zip.readZip(Buffer.from('not a zip at all, just words')));
});

test('Markdown becomes blocks: headings, lists (with run-on lines), quotes, tables and rules', () => {
  const b = docs.parseMd(MD);
  assert.deepEqual(b.map((x) => x.t), ['h', 'p', 'h', 'list', 'list', 'quote', 'table', 'hr', 'p']);
  assert.equal(b[3].items[1], "Lunch at Sally Lunn's (book ahead)");
  assert.equal(b[4].ordered, true);
  assert.deepEqual(b[6].rows, [['Time', 'What'], ['10:00', 'Roman Baths & tea']]);
  assert.deepEqual(docs.inline('a **b** *c* `d` [e](https://x.y)').map((r) => Object.keys(r).sort().join('+')), ['text', 'b+text', 'text', 'i+text', 'text', 'code+text', 'text', 'href+text']);
});

test('a Word document he makes is a real .docx that reads back with its headings, lists and table', () => {
  const buf = docs.docxFile('Weekend in Bath', docs.parseMd(MD));
  assert.equal(docs.docKind(buf, 'x.docx'), 'docx');
  const z = zip.readZip(buf);
  for (const part of ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels']) assert.ok(z.has(part), part);
  assert.match(z.get('word/_rels/document.xml.rels')().toString(), /romanbaths/);
  const text = docs.docxText(buf);
  assert.match(text, /^# Weekend in Bath/);
  assert.match(text, /- Train at 9:10/);
  assert.match(text, /\| 10:00 \| Roman Baths & tea \|/);
  assert.match(text, /A lovely two days, with tea and the baths\./);
});

test('make_document makes a text file (and a Word file) and puts a card on her screen', async () => {
  const fx = [];
  const r = await docs.runDocTool('make_document', { title: 'Packing list', format: 'text', content: '- Socks\n- Book' }, (e) => fx.push(e));
  assert.equal(r.ok, true);
  assert.equal(r.format, 'text');
  const item = fx[0].item;
  assert.equal(item.kind, 'document');
  assert.equal(item.card.title, 'Packing list');
  assert.equal(item.files[0].name, 'Packing-list.txt');
  const f = media.mediaFile(item.id, item.files[0].name);
  assert.equal(fs.readFileSync(f.file, 'utf8'), 'Packing list\n============\n\n- Socks\n- Book\n');
  assert.match(fx[0].text, /document he made: "Packing list"/);
  const w = await docs.makeDocument({ title: 'Letter to the council', format: 'docx', content: 'Dear Sir,\n\nThe bins.' });
  assert.equal(w.item.files[0].mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal((await docs.makeDocument({ title: '', content: 'x' })).ok, false);
  assert.equal((await docs.makeDocument({ title: 'x', content: '' })).ok, false);
});

test('her documents are recognised by their bytes, kept, and read back as model parts', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF');
  const word = docs.docxFile('Notes', docs.parseMd('Hello **there**'));
  const saved = docs.saveHerDocs([
    { name: 'menu.pdf', data: pdf.toString('base64') },
    { name: 'notes.docx', data: word.toString('base64') },
    { name: 'list.csv', data: Buffer.from('name,qty\nmilk,2\n').toString('base64') },
  ]);
  // (a CSV is a table now: he works out numbers from it with analyse_data)
  assert.deepEqual(saved.map((d) => d.kind), ['pdf', 'docx', 'data']);
  assert.equal(saved[1].text, '# Notes\nHello there');
  // A PDF goes to the model as itself; the others as their words.
  const p = docs.storedDocParts(saved[0].id);
  assert.equal(p[1].inlineData.mimeType, 'application/pdf');
  assert.equal(Buffer.from(p[1].inlineData.data, 'base64').toString().slice(0, 5), '%PDF-');
  assert.match(docs.storedDocParts(saved[2].id)[0].text, /"list\.csv"[\s\S]*name \| qty\nmilk \| 2[\s\S]*analyse_data/);
  assert.deepEqual(docs.herDoc(saved[1].id), { id: saved[1].id, name: 'notes.docx', kind: 'docx', text: '# Notes\nHello there' });
  assert.equal(docs.herDoc('mnotreal123'), null);
  assert.equal(media.publicItem(media.getMedia(saved[0].id)).docKind, 'pdf');
});

test('files that are not documents (a picture, a program, an old zip) are turned away', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const exe = Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]);
  const otherZip = zip.writeZip([{ name: 'a.txt', data: 'x' }]);
  assert.equal(docs.saveHerDocs([{ name: 'a.png', data: png.toString('base64') }, { name: 'a.exe', data: exe.toString('base64') }, { name: 'a.zip', data: otherZip.toString('base64') }]).length, 0);
  assert.equal(docs.docKind(Buffer.from('plain words'), 'note'), 'text');
});
