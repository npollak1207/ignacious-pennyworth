// His typed replies may carry a little Markdown (a list, bold words, a small table, some code) for the chat, and
// maths in LaTeX ($x^2$ in a sentence, $$...$$ on its own line; math.js).
// plainText: the same reply as plain words (the caption over the room, Copy); maths as text with symbols (x²).
// spokenText: what he says out loud: his sentences, without the list, table, code or formulas on their own line
// (they are for reading), the symbols, or links; maths in a sentence is said in words ("x squared").
// Line by line, so a reply that is still arriving only ever grows at the end.
import { mathSpans, texToPlain, texToSpeech } from './math.js';

// Maths in a line, turned into words or symbols before the Markdown is taken out (its * and _ are not Markdown).
const withMath = (l, fn) => {
  const keep = [];
  const s = mathSpans(l, (tex) => (keep.push(fn(tex)), `\u0000${keep.length - 1}\u0000`));
  return keep.length ? stripInline(s).replace(/\u0000(\d+)\u0000/g, (m, i) => keep[+i]) : stripInline(s);
};
const MATH_LINE = /^\s*(?:\$\$[^$]+\$\$|\\\[.+\\\])\s*$/;
const MATH_OPEN = /^\s*(\$\$|\\\[)(.*)$/;
const mathEnd = (open) => (open === '$$' ? /\$\$\s*$/ : /\\\]\s*$/);

const stripInline = (s) =>
  String(s)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((?:https?:|mailto:)[^)\s]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,!?;:]|$)/g, '$1$2')
    .replace(/[*_]{2,}/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const LIST = /^\s*(?:[-*+•]|\d+[.)])\s+(.*)$/;
const TABLE = /^\s*\|.*\|\s*$/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const FENCE = /^\s*```/;
const HEAD = /^\s*#{1,6}\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
// a line that is only a bold label ("**Ingredients**", "**Method:**"): a heading in all but name
const LABEL = /^\s*(\*\*|__)[^*_]{1,60}\1\s*:?\s*$/;

export function plainText(md) {
  const out = [];
  let code = false;
  let math = null; // a $$ block: { end, tex }
  const strip = (l) => withMath(l, texToPlain);
  for (const l of String(md || '').split('\n')) {
    if (math) {
      if (math.end.test(l)) {
        out.push(texToPlain(`${math.tex}\n${l.replace(math.end, '')}`));
        math = null;
      } else math.tex += `\n${l}`;
      continue;
    }
    if (FENCE.test(l)) {
      code = !code;
      continue;
    }
    if (code) {
      out.push(l);
      continue;
    }
    let m;
    if (MATH_LINE.test(l)) out.push(strip(l));
    else if ((m = MATH_OPEN.exec(l)) && !mathEnd(m[1]).test(m[2])) math = { end: mathEnd(m[1]), tex: m[2] };
    else if (RULE.test(l) && TABLE.test(l)) continue;
    else if (TABLE.test(l)) out.push(strip(l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join(' · ')));
    else if ((m = LIST.exec(l))) out.push(`• ${strip(m[1])}`);
    else if ((m = HEAD.exec(l))) out.push(strip(m[1]));
    else if ((m = QUOTE.exec(l))) out.push(strip(m[1]));
    else if (HR.test(l)) continue;
    else out.push(strip(l));
  }
  if (math) out.push(texToPlain(math.tex));
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function spokenText(md) {
  const said = [];
  let code = false;
  let mathEnds = null; // inside a $$ block (shown, not said)
  for (const l of String(md || '').split('\n')) {
    if (mathEnds) {
      if (mathEnds.test(l)) mathEnds = null;
      continue;
    }
    if (FENCE.test(l)) {
      code = !code;
      continue;
    }
    if (code || TABLE.test(l) || LIST.test(l) || HEAD.test(l) || HR.test(l) || LABEL.test(l) || MATH_LINE.test(l)) continue;
    const o = MATH_OPEN.exec(l);
    if (o && !mathEnd(o[1]).test(o[2])) {
      mathEnds = mathEnd(o[1]);
      continue;
    }
    const m = QUOTE.exec(l);
    const s = withMath(m ? m[1] : l, texToSpeech);
    if (s) said.push(s);
  }
  return said.join(' ');
}

// True when the reply has something for reading only (a list, table, code, headings or a formula on its own line).
export const hasExtras = (md) => String(md || '').split('\n').some((l) => FENCE.test(l) || TABLE.test(l) || LIST.test(l) || HEAD.test(l) || MATH_OPEN.test(l));

// A message that is code (pasted from an editor): most of its lines look like code.
export function looksLikeCode(text) {
  const lines = String(text).split('\n').filter((l) => l.trim());
  if (lines.length < 3) return false;
  const codey = (l) =>
    /^\s{2,}\S|^\t/.test(l) ||
    /[;{}]\s*$|^\s*[}\])]/.test(l) ||
    /^\s*(import|export|from|def|class|function|const|let|var|return|if|elif|else|for|while|#include|public|private|SELECT|INSERT|UPDATE|<\/?[a-z][\w-]*[ >])/.test(l) ||
    /=>|===|!==|::|\+=|\(\)\s*[{:]|^\s*(#|\/\/|--)\s/.test(l);
  return lines.filter(codey).length / lines.length >= 0.6;
}
