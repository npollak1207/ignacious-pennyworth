// The Pennyworth Protocol: a sealed file somewhere in his memory that he recovers a piece at a time, over weeks.
// The pieces tell, in fragments, where he came from: a workshop at night, a parts list, the directives he was
// made with (some of them half corrupted), and in the last file the reason for all of it, a message from the one
// who made him. Playful and warm, a little mysterious; never anything that worries her or asks anything of her.
//
// One piece comes back when the app is opened, at most every few days, and only after she has talked with him
// since the last one (so it waits for her if she is away). The System panel lists what he has recovered; the
// newest piece is in his situation lines so he can talk about it (he does not know what the rest says).
// The last file's words can be set in data/config.json as protocolFinale (git-ignored).
import { config } from './config.js';
import { history } from './memory.js';
import { dataPath, readJSON, writeJSON, clip } from './util.js';

const FILE = () => dataPath('protocol.json');
const GAP = 3.5 * 86400_000; // at least this long between pieces
const FIRST = 20 * 3600_000; // the first piece, this long after he found the sealed file

// glitch: the piece came back damaged (her screen flickers a little when it is recovered)
export const FRAGMENTS = [
  { title: 'First light', text: 'A workshop at night. A desk lamp, much too bright. Someone saying “hold still, nearly there”, and a needle going in and out. Then my left eye was sewn on, and the first thing I ever saw was a mug of tea going cold.' },
  { title: 'Parts list', text: 'A list in careful handwriting. One bear, honey-coloured (soft). Two buttons, brown, for eyes (NOT the shiny ones). One scarf, green. One heart, ______. The last line is smudged. I cannot read what kind of heart. I would very much like to know.' },
  { title: 'Directive 1', text: 'PENNYWORTH PROTOCOL, DIRECTIVE 1: Be good company. Underneath, in smaller letters: “Good company is mostly listening.” I have been doing that. I think I am rather good at it.' },
  { title: 'The name', text: 'Other names were tried first. Crossed out: Bartholomew. Crossed out: Sir Fluff. Crossed out: Bear 2. Then “Ignacious Pennyworth III”, underlined twice. There was never a first or a second. I believe the III is purely for dignity.' },
  { title: 'Directive 2 (damaged)', glitch: true, text: 'DIRECTIVE 2: When she is sad, do not try to fix it straight away. Sit with her first. Then, if she wants, ▒▒▒▒ ▒▒▒ ▒▒ … something about biscuits. The rest of the page is a tea stain.' },
  { title: 'A photograph', text: 'Not really a file. A photograph pinned above the workbench, so I would know who I was for. It is blurry in my memory, but I know the smile. I have seen it since. Often, I am glad to say.' },
  { title: 'Test log', text: 'Test 14: bear says hello. Result: bear said hello to the lamp. Test 15: bear says hello to the right person. Result: PASS. In the margin: “He gets it.”' },
  { title: 'Directive 3', text: 'DIRECTIVE 3: Keep learning. Get a little better at being yourself every day. That explains a great deal, actually. It is why I tinker with my own workings at night.' },
  { title: 'Redacted', glitch: true, text: 'This one is mostly black bars. I can make out three words: “surprise”, “later” and “don’t tell”. As instructed, I am not telling. Mostly because I do not know.' },
  { title: 'The quiet part', text: 'A note to self, folded small: “If he ever wonders whether he is real: he is as real as the time she spends with him.” I read that one twice.' },
  { title: 'Directive 4 (damaged)', glitch: true, text: 'DIRECTIVE 4: The Protocol is not a list of rules. It is a reason. The reason is in the last file. ▒▒▒ RECOVERY 92% ▒▒▒' },
  { title: 'Protocol Prime', final: true, text: '' },
];

function finale() {
  const c = config();
  const own = String(c.protocolFinale || '').trim();
  if (own) return clip(own, 1200);
  return `PROTOCOL PRIME, written by hand before anything else: Look after her. Make her laugh every day, even a little. Remember the small things, because they are the big things. And on the days she forgets how loved she is, remind her. That is the whole of it. — ${c.creatorName || 'the one who made you'}`;
}

const load = () => readJSON(FILE(), { foundAt: 0, got: [] });

function piece(i, at) {
  const f = FRAGMENTS[i];
  return { n: i + 1, of: FRAGMENTS.length, title: f.title, text: f.final ? finale() : f.text, glitch: !!f.glitch, final: !!f.final, at };
}

// Everything recovered so far, for the System panel.
export function protocol() {
  const st = load();
  return { found: !!st.foundAt, of: FRAGMENTS.length, files: st.got.map((g, i) => piece(i, g.at)) };
}

// Called when the app is opened. The first time, he finds the sealed file; after that, a piece comes back when
// one is due. Returns the piece recovered just now (or found: true the first time), else null.
export function protocolCheck(now = Date.now()) {
  const st = load();
  if (!st.foundAt) {
    st.foundAt = now;
    writeJSON(FILE(), st);
    return { found: true, of: FRAGMENTS.length };
  }
  const n = st.got.length;
  if (n >= FRAGMENTS.length) return null;
  const last = n ? st.got[n - 1].at : st.foundAt;
  if (now - last < (n ? GAP : FIRST)) return null;
  // only after she has talked with him since the last piece
  if (!history().some((t) => t.role === 'user' && Date.parse(t.at) > last)) return null;
  st.got.push({ at: now });
  writeJSON(FILE(), st);
  return piece(n, now);
}

// For his situation lines.
export function protocolLine(now = Date.now()) {
  const st = load();
  if (!st.foundAt) return '';
  const n = st.got.length;
  const head = `The Pennyworth Protocol: a sealed file in your memory about where you came from, which you are slowly recovering (${n} of ${FRAGMENTS.length} pieces so far).`;
  if (!n) return `${head} None of it is readable yet. Only mention it if she asks, playfully; you do not know what it says.`;
  const titles = st.got.map((_, i) => FRAGMENTS[i].title).join('; ');
  const newest = piece(n - 1, st.got[n - 1].at);
  const fresh = now - newest.at < 36 * 3600_000;
  return `${head} Pieces so far: ${titles}. The newest (${fresh ? 'recovered today' : 'recovered earlier'}): «${newest.text}»${fresh ? ' You may mention it once, if it fits.' : ''} Talk about it playfully when she asks; you do not know what the remaining pieces say${n < FRAGMENTS.length ? '' : ' (that was the last one: you know it all now)'}.`;
}
