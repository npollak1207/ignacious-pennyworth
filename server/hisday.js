// His own life, which goes on whether she is looking or not: a book he is reading chapter by chapter, a scarf he
// is knitting row by row, the robin that visits his window, something he can't stop thinking about this week,
// the day's tea, a painting on his easel, the last record he played. Time moves it along (a chapter or two and a
// dozen rows a day), and so do the pastimes she sees on her screen (the app reports each one when it ends). He
// knows it all (a line in his persona), so "what have you been up to?" has a real answer that carries on from
// one day to the next, and his hello when she comes back can mention it. Stored in data/hisday.json.
import { config } from './config.js';
import { dataPath, readJSON, writeJSON } from './util.js';
import { parts } from './clock.js';

const FILE = () => dataPath('hisday.json');
const DAY = 86400_000;

// Old books (all long out of copyright), with a few moments he might love, in the order they come in the book.
export const BOOKS = [
  { title: 'Treasure Island', by: 'Robert Louis Stevenson', chapters: 34, bits: ['the map with the X on it', 'Jim hiding in the apple barrel and hearing everything', "Long John Silver's parrot squawking about pieces of eight"] },
  { title: 'The Wind in the Willows', by: 'Kenneth Grahame', chapters: 12, bits: ['Mole and Ratty messing about in boats', "Toad's motor-car craze", "the snowy evening at Badger's house"] },
  { title: 'The Secret Garden', by: 'Frances Hodgson Burnett', chapters: 27, bits: ['the robin showing Mary the buried key', 'the garden waking up in the spring', 'Colin standing up for the first time'] },
  { title: 'Heidi', by: 'Johanna Spyri', chapters: 23, bits: ['sleeping in the hayloft under the stars', 'toasted cheese with Grandfather', 'Clara walking on the mountain'] },
  { title: "Alice's Adventures in Wonderland", by: 'Lewis Carroll', chapters: 12, bits: ['the White Rabbit and his pocket watch', "the Mad Hatter's tea party", "the Mock Turtle's sad song"] },
  { title: 'The Railway Children', by: 'E. Nesbit', chapters: 14, bits: ['waving red petticoats to stop the train', 'the old gentleman on the 9.15', 'the ending at the station, which made you cry'] },
  { title: 'Anne of Green Gables', by: 'L. M. Montgomery', chapters: 38, bits: ['Anne naming the pond the Lake of Shining Waters', 'the raspberry cordial that was really currant wine', 'Matthew and the dress with puffed sleeves'] },
  { title: 'Peter Pan', by: 'J. M. Barrie', chapters: 17, bits: ['Peter losing his shadow', 'the crocodile that swallowed a clock', 'Tinker Bell drinking the poison to save Peter'] },
  { title: 'Around the World in Eighty Days', by: 'Jules Verne', chapters: 37, bits: ['Phileas Fogg making the bet at his club', 'riding an elephant through the forest', 'gaining a whole day by going east'] },
  { title: 'The Jungle Book', by: 'Rudyard Kipling', chapters: 13, bits: ['Baloo teaching Mowgli the Master Words', 'brave little Rikki-Tikki-Tavi', 'the white seal looking for a safe island'] },
  { title: 'A Little Princess', by: 'Frances Hodgson Burnett', chapters: 19, bits: ['Sara pretending the cold attic is a palace', 'the monkey coming over the rooftops', 'the feast that appeared in the night'] },
  { title: 'Five Children and It', by: 'E. Nesbit', chapters: 11, bits: ['the grumpy sand-fairy in the gravel pit', 'the wings that vanished at sunset', 'wishing the baby grown up'] },
  { title: 'The Hound of the Baskervilles', by: 'Arthur Conan Doyle', chapters: 15, bits: ['the footprints of a gigantic hound', 'Sherlock Holmes secretly camping on the moor', 'the portrait on the wall that gave it all away'] },
  { title: 'Little Women', by: 'Louisa May Alcott', chapters: 47, bits: ['the four sisters putting on their plays', 'Jo selling her hair', 'Beth and the little piano'] },
];
export const FASCINATIONS = [
  'how bees dance to tell each other where the flowers are',
  'how every snowflake has six sides',
  'lighthouses, and the keepers who lived in them',
  'how owls fly without making a sound',
  'old maps with sea monsters drawn in the corners',
  'the names of clouds (cumulus, cirrus, and your favourite, mammatus)',
  'how swallows fly all the way to Africa and back',
  'why cats purr',
  'how bread rises (yeast is alive!)',
  'the phases of the moon',
  'moss, and how many kinds there are',
  'how violins are made',
  'tide pools and the tiny creatures in them',
  'how far a hedgehog walks in one night',
  'the Northern Lights',
  'sea glass, and how the sea makes it',
  'how octopuses change colour',
  'fireflies, and why they glow',
  'whales singing to each other across the ocean',
  'pressed flowers',
  'constellations, and the stories behind their names',
  'how many kinds of honey there are',
  'how glaciers move',
  'paper cranes',
  'mushrooms and the networks they make under forests',
  'steam trains',
  'teapots from all over the world',
  'how rainbows work',
];
const TEAS = ['Earl Grey', 'chamomile', 'peppermint', 'Darjeeling', 'rooibos with honey', 'English Breakfast', 'jasmine green tea', 'lemon and ginger', 'Assam with a drop of milk', 'Lapsang souchong (smoky, for a treat)'];
const YARNS = ['moss green', 'honey yellow', 'berry red', 'sky blue', 'heather purple', 'cream with a red stripe'];
const PAINTINGS = ['the sea at dusk', 'a bowl of pears', 'the view from his window', 'a fox in the snow', 'a sailing boat', 'sunflowers in a jug', 'the robin on the windowsill', 'a lighthouse in a storm'];
const RECORDS = ['a Chopin nocturne', "Vivaldi's Spring", 'a Strauss waltz', 'Debussy\'s Clair de Lune', 'a Scott Joplin rag', "Bach's cello suite", "Satie's Gymnopédie", 'a Mozart serenade'];
const SCARF_ROWS = 160; // then it is finished, and he starts another

const hash = (s) => {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
};
const pick = (list, key) => list[hash(key) % list.length];
const dayNo = (date) => Math.floor(Date.parse(`${date}T12:00:00Z`) / DAY);

function fresh(now) {
  return { v: 1, at: now, book: { i: 0, ch: 1, part: 0, read: [] }, scarf: { yarn: YARNS[0], rows: 24, part: 0, done: 0 }, painting: { i: 0, pct: 10 }, robin: { date: '', visits: 0, lastAt: 0 }, record: '', finished: null };
}

// His day so far: time has moved it along since it was last looked at.
export function hisDay(now = Date.now()) {
  const st = readJSON(FILE(), null) || fresh(now);
  advance(st, now);
  return st;
}
function save(st) {
  writeJSON(FILE(), st);
}

// Time passing: about a chapter and a half and a dozen rows a day, a painting in a week or so.
function advance(st, now) {
  const days = Math.max(0, Math.min(30, (now - (st.at || now)) / DAY));
  st.at = now;
  if (days <= 0) return st;
  read(st, days * 1.5, now);
  knit(st, days * 12, now);
  paint(st, days * 14, now);
  return st;
}
function read(st, chapters, now) {
  const b = st.book;
  b.part = (b.part || 0) + chapters;
  while (b.part >= 1) {
    b.part -= 1;
    b.ch++;
    const book = BOOKS[b.i % BOOKS.length];
    if (b.ch > book.chapters) {
      st.finished = { title: book.title, by: book.by, at: now };
      b.read = [...(b.read || []), book.title].slice(-8);
      b.i = (b.i + 1) % BOOKS.length;
      b.ch = 1;
    }
  }
}
function knit(st, rows, now) {
  const s = st.scarf;
  s.part = (s.part || 0) + rows;
  s.rows += Math.floor(s.part);
  s.part -= Math.floor(s.part);
  if (s.rows >= SCARF_ROWS) {
    s.done = (s.done || 0) + 1;
    s.finishedAt = now;
    s.yarn = YARNS[s.done % YARNS.length];
    s.rows = 0;
  }
}
function paint(st, pct, now) {
  const p = st.painting;
  p.pct = Math.min(100, p.pct + pct);
  if (p.pct >= 100 && !p.doneAt) p.doneAt = now;
  // a finished painting hangs for two days, then a new one goes on the easel
  if (p.doneAt && now - p.doneAt > 2 * DAY) Object.assign(st.painting, { i: (p.i + 1) % PAINTINGS.length, pct: 5, doneAt: null });
}

// Something she saw him do on her screen has ended (the app tells): it counts.
export function didPastime(kind, secs, now = Date.now()) {
  secs = Math.max(0, Math.min(600, +secs || 0));
  if (secs < 5) return { ok: false };
  const st = hisDay(now);
  const today = parts(new Date(now), config().timezone).date;
  if (kind === 'read' || kind === 'visit-bookcase' || kind === 'visit-armchair') read(st, Math.min(1, secs / 120), now);
  else if (kind === 'knit') knit(st, Math.min(14, Math.round(secs / 7)), now);
  else if (kind === 'visit-easel') paint(st, Math.min(8, secs / 6), now);
  else if (kind === 'visit-gramophone') st.record = pick(RECORDS, `${now}`);
  else if (kind === 'window' || kind === 'visit-window') {
    if (st.robin.date !== today) st.robin = { date: today, visits: 0, lastAt: 0 };
    // the robin does not come every time he looks, and not twice in ten minutes
    if (now - (st.robin.lastAt || 0) > 10 * 60_000 && hash(`${now}`) % 10 < 4) Object.assign(st.robin, { visits: st.robin.visits + 1, lastAt: now });
  } else if (!/^(tea|doze|hum|polish|visit-)/.test(String(kind))) return { ok: false };
  save(st);
  return { ok: true };
}

// The same few things, described for him.
export function hisDayFacts(now = Date.now()) {
  const st = hisDay(now);
  save(st);
  const tz = config().timezone;
  const today = parts(new Date(now), tz).date;
  const book = BOOKS[st.book.i % BOOKS.length];
  const seen = Math.max(0, Math.min(book.bits.length - 1, Math.floor(((st.book.ch - 1) / book.chapters) * book.bits.length)));
  const n = dayNo(today);
  return {
    book: { title: book.title, by: book.by, chapter: st.book.ch, chapters: book.chapters, favourite: st.book.ch > 2 ? book.bits[seen] : '' },
    finished: st.finished && now - st.finished.at < 4 * DAY ? { title: st.finished.title, daysAgo: Math.floor((now - st.finished.at) / DAY) } : null,
    scarf: { yarn: st.scarf.yarn, rows: st.scarf.rows, finishedOne: st.scarf.finishedAt && now - st.scarf.finishedAt < 3 * DAY },
    robin: st.robin.date === today ? st.robin.visits : 0,
    fascination: FASCINATIONS[hash(`f${Math.floor(n / 6)}`) % FASCINATIONS.length],
    tea: pick(TEAS, `t${today}`),
    painting: { subject: PAINTINGS[st.painting.i % PAINTINGS.length], pct: Math.round(st.painting.pct) },
    record: st.record,
  };
}

// What he was doing on her screen, more precisely than "reading" (for situation.js doingLine).
export function doingWords(kind, now = Date.now()) {
  const f = hisDayFacts(now);
  if (kind === 'read') return `reading ${f.book.title} (you are on chapter ${f.book.chapter})`;
  if (kind === 'knit') return `knitting a few more rows of your ${f.scarf.yarn} scarf`;
  if (kind === 'tea') return `having a cup of ${f.tea}`;
  if (kind === 'visit-easel') return `painting ${f.painting.subject} at your easel`;
  if (kind === 'visit-gramophone' && f.record) return `dancing to ${f.record} on the gramophone`;
  return '';
}

// One line for his persona.
export function hisDayLine({ now = Date.now() } = {}) {
  let f;
  try {
    f = hisDayFacts(now);
  } catch {
    return '';
  }
  const bits = [
    `you are reading ${f.book.title} by ${f.book.by}, on chapter ${f.book.chapter} of ${f.book.chapters}${f.book.favourite ? ` (a favourite bit so far: ${f.book.favourite})` : ''}`,
    f.finished ? `you finished ${f.finished.title} ${f.finished.daysAgo ? `${f.finished.daysAgo} day${f.finished.daysAgo === 1 ? '' : 's'} ago` : 'today'}` : '',
    f.scarf.finishedOne ? `you just finished a scarf and started a new one in ${f.scarf.yarn} wool` : `your ${f.scarf.yarn} scarf is ${f.scarf.rows} rows long`,
    f.robin ? `the robin has been to your window ${f.robin === 1 ? 'once' : `${f.robin} times`} today` : '',
    `this week you can't stop thinking about ${f.fascination}`,
    `today's tea: ${f.tea}`,
    `on your easel: ${f.painting.subject}, ${f.painting.pct >= 100 ? 'finished (you are rather proud of it)' : f.painting.pct < 25 ? 'just begun' : f.painting.pct < 60 ? 'about half done' : 'nearly done'}`,
  ].filter(Boolean);
  return `Your own life, which goes on while she is away (real: it happens on her screen; mention a bit only when it fits, or when she asks what you have been up to; never as a list): ${bits.join('; ')}.`;
}
