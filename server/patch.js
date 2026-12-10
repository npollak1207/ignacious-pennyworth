// Search/replace patches: how the workshop changes a file without rewriting all of it.
//
// The model writes edits like this inside a <<<patch:ui.html>>> ... <<<end>>> block:
//   <<<<<<< SEARCH
//   exact lines that are in the file now
//   =======
//   what they become
//   >>>>>>> REPLACE
// Several edits can follow each other in one block. A SEARCH must match exactly one place. If it does not
// match exactly, a second pass compares lines with their indentation and trailing spaces ignored, so a
// patch written from memory with slightly different indentation still lands in the right place.

const S = /^<{5,9}\s*SEARCH\s*$/;
const M = /^={5,9}\s*$/;
const R = /^>{5,9}\s*REPLACE\s*$/;

// Reads the edits out of one patch block's text. Text outside SEARCH/REPLACE pairs is ignored.
export function parseEdits(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const edits = [];
  let i = 0;
  while (i < lines.length) {
    if (!S.test(lines[i])) {
      i++;
      continue;
    }
    const search = [];
    const replace = [];
    i++;
    while (i < lines.length && !M.test(lines[i])) search.push(lines[i++]);
    if (i >= lines.length) {
      edits.push({ search: search.join('\n'), replace: null, broken: 'missing =======' });
      break;
    }
    i++;
    while (i < lines.length && !R.test(lines[i]) && !S.test(lines[i])) replace.push(lines[i++]);
    if (i >= lines.length || S.test(lines[i])) {
      edits.push({ search: search.join('\n'), replace: replace.join('\n'), broken: 'missing >>>>>>> REPLACE' });
      continue;
    }
    i++;
    edits.push({ search: search.join('\n'), replace: replace.join('\n') });
  }
  return edits;
}

function countExact(hay, needle) {
  if (!needle) return 0;
  let n = 0;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) n++;
  return n;
}

const norm = (l) => l.trim();
const indentOf = (l) => /^[ \t]*/.exec(l)[0];

// Line-based match with indentation and trailing spaces ignored. Returns the start line or -1 / -2 (ambiguous).
function fuzzyFind(lines, want) {
  while (want.length && !want[0].trim()) want = want.slice(1);
  while (want.length && !want.at(-1).trim()) want = want.slice(0, -1);
  if (!want.length) return { at: -1 };
  const w = want.map(norm);
  const hits = [];
  for (let i = 0; i + w.length <= lines.length; i++) {
    let ok = true;
    for (let j = 0; j < w.length; j++) {
      if (norm(lines[i + j]) !== w[j]) {
        ok = false;
        break;
      }
    }
    if (ok) hits.push(i);
    if (hits.length > 1) break;
  }
  return { at: hits.length === 1 ? hits[0] : hits.length > 1 ? -2 : -1, len: w.length, first: want[0] };
}

// Applies edits to one file's content. Never throws: failures are listed so the model can fix them.
export function applyEdits(content, edits) {
  let out = String(content ?? '');
  const failed = [];
  let applied = 0;
  for (const e of edits) {
    if (e.broken) {
      failed.push({ search: clipText(e.search), reason: `badly formed edit (${e.broken})` });
      continue;
    }
    const search = e.search ?? '';
    const replace = e.replace ?? '';
    if (!search.trim()) {
      // An empty SEARCH on an empty file writes it; anywhere else it is ambiguous.
      if (!out.trim()) {
        out = replace;
        applied++;
      } else failed.push({ search: '', reason: 'SEARCH is empty; quote the lines to change' });
      continue;
    }
    const n = countExact(out, search);
    if (n === 1) {
      out = out.replace(search, () => replace);
      applied++;
      continue;
    }
    if (n > 1) {
      failed.push({ search: clipText(search), reason: `SEARCH matches ${n} places; add a line of context so it is unique` });
      continue;
    }
    const lines = out.split('\n');
    const f = fuzzyFind(lines, search.split('\n'));
    if (f.at === -2) {
      failed.push({ search: clipText(search), reason: 'SEARCH matches several places (ignoring indentation); add context' });
      continue;
    }
    if (f.at < 0) {
      failed.push({ search: clipText(search), reason: 'SEARCH was not found in the file (copy the current lines exactly)' });
      continue;
    }
    // Keep the file's indentation: shift the replacement by the difference on the first line.
    const have = indentOf(lines[f.at]);
    const had = indentOf(f.first);
    const rep = replace.split('\n').map((l) => {
      if (!l.trim()) return l;
      if (had && l.startsWith(had)) return have + l.slice(had.length);
      if (!had) return have + l;
      return l;
    });
    lines.splice(f.at, f.len, ...(replace === '' ? [] : rep));
    out = lines.join('\n');
    applied++;
  }
  return { content: out, applied, failed };
}

function clipText(s, n = 160) {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// A whole patch block for one file: parse and apply. `exists` is false when the file is new.
export function applyPatch(content, blockText) {
  const edits = parseEdits(blockText);
  if (!edits.length) return { content, applied: 0, failed: [{ search: '', reason: 'no SEARCH/REPLACE edits found in the patch block' }] };
  return applyEdits(content, edits);
}

// Line counts for the workshop ("+12 -3").
export function diffStat(before, after) {
  const a = String(before ?? '').split('\n');
  const b = String(after ?? '').split('\n');
  const count = new Map();
  for (const l of a) count.set(l, (count.get(l) || 0) + 1);
  let same = 0;
  for (const l of b) {
    const c = count.get(l);
    if (c) {
      same++;
      count.set(l, c - 1);
    }
  }
  return { added: b.length - same, removed: a.length - same };
}
