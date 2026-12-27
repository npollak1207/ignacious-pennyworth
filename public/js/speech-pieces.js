// What he says out loud, cut into pieces the speech service takes in one go (at most max characters each): whole
// sentences, respecting paragraph breaks as natural breath boundaries; a sentence longer than max breaks at its
// strongest breath pause (semicolon, colon, dash, ellipsis, then comma or space) so nothing is ever left out.
// Shared by the app (typed replies) and the server (anything longer that is sent to be said).

// the space after a sentence's end (its full stop, ! ? or …, and any closing quote or bracket)
const BETWEEN = /(?<=[.!?…]["')\]’”]*)\s+/;
// Pause points ordered from strongest breath boundary to soft clause break.
const STRONG_PAUSES = ['; ', ': ', ' — ', ' – ', '...', '… ', '—', '–'];
const SOFT_PAUSES = [', ', ') '];

function findPauseCut(head, max) {
  const minAt = Math.floor(max * 0.35);
  let bestCut = -1;
  for (const sep of STRONG_PAUSES) {
    const at = head.lastIndexOf(sep);
    const cut = at + sep.trimEnd().length;
    if (at >= minAt && cut <= max) bestCut = Math.max(bestCut, cut);
  }
  if (bestCut > 0) return bestCut;
  for (const sep of SOFT_PAUSES) {
    const at = head.lastIndexOf(sep);
    const cut = at + sep.trimEnd().length;
    if (at >= minAt && cut <= max) bestCut = Math.max(bestCut, cut);
  }
  if (bestCut > 0) return bestCut;
  const sp = head.lastIndexOf(' ', max);
  return sp > 0 ? sp + 1 : max;
}

export function speechPieces(text, max = 480) {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const flat = raw.replace(/\s+/g, ' ');
  if (flat.length <= max) return [flat];
  const out = [];
  let cur = '';
  const flush = () => {
    if (cur) out.push(cur);
    cur = '';
  };
  const add = (part) => {
    if (!part) return;
    if (!cur) cur = part;
    else if (cur.length + 1 + part.length <= max) cur += ' ' + part;
    else {
      out.push(cur);
      cur = part;
    }
  };
  const paras = raw.split(/\n\s*\n+/);
  for (let p = 0; p < paras.length; p++) {
    const para = paras[p].replace(/\s+/g, ' ').trim();
    if (!para) continue;
    // Keep paragraph breaks as natural breath boundaries once the current piece is already substantial.
    if (p > 0 && cur.length >= max * 0.35) flush();
    for (const m of para.split(BETWEEN)) {
      let sen = m.trim();
      // one sentence too long by itself: at a breath pause that fits, else a space, else (one endless word) anywhere
      while (sen.length > max) {
        const head = sen.slice(0, max + 1);
        const cut = findPauseCut(head, max);
        add(sen.slice(0, cut).trim());
        sen = sen.slice(cut).trim();
      }
      add(sen);
    }
  }
  flush();
  return out;
}
