// What he says out loud, cut into pieces the speech service takes in one go (at most max characters each): whole
// sentences, as many as fit; a sentence longer than that at its last comma, dash or space that fits. Nothing is
// ever left out (the server used to cut a long line off at its limit, so he stopped mid-sentence).
// Shared by the app (typed replies) and the server (anything longer that is sent to be said).

// the space after a sentence's end (its full stop, ! ? or …, and any closing quote or bracket)
const BETWEEN = /(?<=[.!?…]["')\]’”]*)\s+/;

export function speechPieces(text, max = 480) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return [];
  if (s.length <= max) return [s];
  const out = [];
  let cur = '';
  const add = (part) => {
    if (!part) return;
    if (!cur) cur = part;
    else if (cur.length + 1 + part.length <= max) cur += ' ' + part;
    else {
      out.push(cur);
      cur = part;
    }
  };
  for (const m of s.split(BETWEEN)) {
    let sen = m.trim();
    // one sentence too long by itself: at a pause that fits, else a space, else (one endless word) anywhere
    while (sen.length > max) {
      const head = sen.slice(0, max + 1);
      let at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf(' – '), head.lastIndexOf(' — '));
      if (at < max * 0.4) at = head.lastIndexOf(' ');
      const cut = at > 0 ? at + 1 : max;
      add(sen.slice(0, cut).trim());
      sen = sen.slice(cut).trim();
    }
    add(sen);
  }
  if (cur) out.push(cur);
  return out;
}
