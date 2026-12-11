// His typed replies may carry a little Markdown (a list, bold words, a small table, some code) for the chat.
// plainText: the same reply as plain words (the caption over the room, Copy).
// spokenText: what he says out loud: his sentences, without the list, table or code (they are for reading), the
// symbols, or links. Line by line, so a reply that is still arriving only ever grows at the end.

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
  for (const l of String(md || '').split('\n')) {
    if (FENCE.test(l)) {
      code = !code;
      continue;
    }
    if (code) {
      out.push(l);
      continue;
    }
    let m;
    if (RULE.test(l) && TABLE.test(l)) continue;
    if (TABLE.test(l)) out.push(stripInline(l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join(' · ')));
    else if ((m = LIST.exec(l))) out.push(`• ${stripInline(m[1])}`);
    else if ((m = HEAD.exec(l))) out.push(stripInline(m[1]));
    else if ((m = QUOTE.exec(l))) out.push(stripInline(m[1]));
    else if (HR.test(l)) continue;
    else out.push(stripInline(l));
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function spokenText(md) {
  const said = [];
  let code = false;
  for (const l of String(md || '').split('\n')) {
    if (FENCE.test(l)) {
      code = !code;
      continue;
    }
    if (code || TABLE.test(l) || LIST.test(l) || HEAD.test(l) || HR.test(l) || LABEL.test(l)) continue;
    const m = QUOTE.exec(l);
    const s = stripInline(m ? m[1] : l);
    if (s) said.push(s);
  }
  return said.join(' ');
}

// True when the reply has something for reading only (a list, table, code or headings), so the chat can say so.
export const hasExtras = (md) => String(md || '').split('\n').some((l) => FENCE.test(l) || TABLE.test(l) || LIST.test(l) || HEAD.test(l));
