// Maths in his replies: he writes formulas in LaTeX ($x^2$ inline, $$...$$ on their own line) and they are shown as
// real typeset maths with the browser's own MathML (no library), said aloud in words ("x squared over two"), and
// copied or shown in a caption as plain text with symbols ("x² / 2"). The common part of LaTeX: fractions, roots,
// powers and indices, Greek letters, operators and arrows, sums, integrals and limits, functions, accents,
// brackets that grow, matrices, cases and aligned lines, \text, \mathbb and friends. Anything else shows as text.

// ---------- symbols ----------
const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
const IDENT = { infty: '∞', partial: '∂', nabla: '∇', emptyset: '∅', varnothing: '∅', ell: 'ℓ', hbar: 'ℏ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', degree: '°', checkmark: '✓', triangle: '△', angle: '∠', top: '⊤', bot: '⊥' };
const OPS = {
  times: '×', cdot: '⋅', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆', circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗', setminus: '∖',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫', mid: '∣', parallel: '∥', perp: '⊥',
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', Rightarrow: '⇒', Leftarrow: '⇐', leftrightarrow: '↔', Leftrightarrow: '⇔', implies: '⟹', impliedby: '⟸', iff: '⟺', mapsto: '↦', uparrow: '↑', downarrow: '↓', longrightarrow: '⟶', longleftarrow: '⟵',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨',
  cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱', therefore: '∴', because: '∵', prime: '′',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', vert: '|', lvert: '|', rvert: '|', Vert: '‖', lVert: '‖', rVert: '‖', '|': '‖',
  '{': '{', '}': '}', '%': '%', $: '$', '&': '&', '#': '#', _: '_',
};
const BIG = { sum: '∑', prod: '∏', coprod: '∐', bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂', int: '∫', iint: '∬', iiint: '∭', oint: '∮' };
const INTEGRALS = new Set(['int', 'iint', 'iiint', 'oint']);
const FUNCS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'det', 'gcd', 'deg', 'arg', 'dim', 'ker', 'hom', 'Pr', 'mod', 'bmod']);
const LIMITS = new Set(['lim', 'max', 'min', 'sup', 'inf', 'limsup', 'liminf', 'argmax', 'argmin']);
const ACCENTS = { hat: '^', widehat: '^', bar: '¯', overline: '‾', vec: '→', overrightarrow: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~', check: 'ˇ', breve: '˘', acute: '´', grave: '`' };
const SPACES = { ',': 0.167, ':': 0.222, '>': 0.222, ';': 0.278, ' ': 0.25, quad: 1, qquad: 2, '!': 0, enspace: 0.5, thinspace: 0.167 };
const FONT = { mathbb: 'bb', mathbf: 'bf', boldsymbol: 'bf', bm: 'bf', mathcal: 'cal', mathscr: 'cal', mathfrak: 'frak', mathrm: 'rm', mathit: 'it', mathsf: 'rm', mathtt: 'rm', operatorname: 'rm' };
const TEXTS = new Set(['text', 'textrm', 'textit', 'textbf', 'mbox', 'textnormal', 'textsf', 'texttt']);
const MATRIX = { matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], smallmatrix: ['', ''] };

// Letters in another alphabet (MathML in browsers only knows plain and italic, so the letters themselves change).
const BB_EXCEPT = { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };
const CAL_EXCEPT = { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' };
const FRAK_EXCEPT = { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' };
function styled(ch, font) {
  const up = ch >= 'A' && ch <= 'Z';
  const low = ch >= 'a' && ch <= 'z';
  const dig = ch >= '0' && ch <= '9';
  const at = (base, i) => String.fromCodePoint(base + i);
  if (font === 'bb') return BB_EXCEPT[ch] || (up ? at(0x1d538, ch.charCodeAt(0) - 65) : low ? at(0x1d552, ch.charCodeAt(0) - 97) : dig ? at(0x1d7d8, +ch) : ch);
  if (font === 'bf') return up ? at(0x1d400, ch.charCodeAt(0) - 65) : low ? at(0x1d41a, ch.charCodeAt(0) - 97) : dig ? at(0x1d7ce, +ch) : ch;
  if (font === 'cal') return CAL_EXCEPT[ch] || (up ? at(0x1d49c, ch.charCodeAt(0) - 65) : low ? at(0x1d4b6, ch.charCodeAt(0) - 97) : ch);
  if (font === 'frak') return FRAK_EXCEPT[ch] || (up ? at(0x1d504, ch.charCodeAt(0) - 65) : low ? at(0x1d51e, ch.charCodeAt(0) - 97) : ch);
  return ch;
}

// ---------- reading LaTeX into a small tree ----------
function tokens(src) {
  const out = [];
  const re = /\\([a-zA-Z]+)\*?|\\(.)|(\d+(?:\.\d+)?)|(\s+)|([\s\S])/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1]) out.push({ cmd: m[1] });
    else if (m[2]) out.push({ cmd: m[2] });
    else if (m[3]) out.push({ num: m[3] });
    else if (m[4]) out.push({ ws: true });
    else out.push({ ch: m[5] });
  }
  return out;
}

class Parser {
  constructor(src) {
    this.src = String(src || '');
    this.t = tokens(this.src);
    this.i = 0;
  }
  peek() {
    while (this.t[this.i]?.ws) this.i++;
    return this.t[this.i];
  }
  next() {
    const x = this.peek();
    this.i++;
    return x;
  }
  // Raw text of a {...} group (for \text, \begin{...}, colours), braces balanced.
  rawGroup() {
    const x = this.peek();
    if (!x || x.ch !== '{') return x ? (this.i++, x.ch ?? x.num ?? '') : '';
    this.i++;
    let depth = 1;
    let s = '';
    while (this.i < this.t.length) {
      const y = this.t[this.i++];
      if (y.ch === '{') depth++;
      if (y.ch === '}' && --depth === 0) break;
      s += y.cmd ? (y.cmd.length === 1 && !/[a-zA-Z]/.test(y.cmd) ? (y.cmd === ' ' ? ' ' : y.cmd) : `\\${y.cmd} `) : y.ws ? ' ' : (y.ch ?? y.num);
    }
    return s;
  }
  optional() {
    if (this.peek()?.ch !== '[') return null;
    this.i++;
    const body = this.row((x) => x.ch === ']');
    this.i++;
    return body;
  }
  // Nodes until stop(token) (not taken) or the end.
  row(stop = () => false) {
    const items = [];
    for (;;) {
      const x = this.peek();
      if (!x || x.ch === '}' || stop(x)) break;
      const node = this.scripted();
      if (node) items.push(node);
    }
    return { t: 'row', c: items };
  }
  arg() {
    const x = this.peek();
    if (!x) return { t: 'row', c: [] };
    if (x.ch === '{') {
      this.i++;
      const r = this.row();
      if (this.peek()?.ch === '}') this.i++;
      return r;
    }
    return this.atom() || { t: 'row', c: [] };
  }
  scripted() {
    let base = this.atom();
    if (base === null) return null;
    let sub = null;
    let sup = null;
    for (;;) {
      const x = this.peek();
      if (x?.ch === '^' && !sup) {
        this.i++;
        sup = this.arg();
      } else if (x?.ch === '_' && !sub) {
        this.i++;
        sub = this.arg();
      } else if (x?.ch === "'") {
        let n = 0;
        while (this.peek()?.ch === "'") (this.i++, n++);
        sup = { t: 'row', c: [{ t: 'o', v: '′'.repeat(n) }, ...(sup ? [sup] : [])] };
      } else if (x?.cmd === 'limits' || x?.cmd === 'nolimits') {
        this.i++;
        if (base) base.limits = x.cmd === 'limits';
      } else break;
    }
    if (!sub && !sup) return base;
    return { t: 'scripts', base: base || { t: 'row', c: [] }, sub, sup };
  }
  atom() {
    const x = this.next();
    if (!x) return null;
    if (x.num) return { t: 'n', v: x.num };
    if (x.ch) {
      const c = x.ch;
      if (c === '{') {
        const r = this.row();
        if (this.peek()?.ch === '}') this.i++;
        return r;
      }
      if (c === '^' || c === '_') return { t: 'row', c: [] }; // a script with nothing before it: the scripted() caller picks it up
      if (c === '~') return { t: 'space', w: 0.25 };
      if (c === '&') return { t: 'o', v: '&' };
      if (/[a-zA-Z]/.test(c)) return { t: 'i', v: c };
      if (c === '-') return { t: 'o', v: '−' };
      if (c === '*') return { t: 'o', v: '∗' };
      if ('()[]|'.includes(c)) return { t: 'o', v: c, fence: true };
      return { t: 'o', v: c };
    }
    return this.command(x.cmd);
  }
  command(name) {
    if (GREEK[name]) return { t: 'i', v: GREEK[name], name, upright: /^[A-Z]/.test(name) };
    if (IDENT[name]) return { t: 'i', v: IDENT[name], name };
    if (BIG[name]) return { t: 'big', v: BIG[name], name, int: INTEGRALS.has(name) };
    if (FUNCS.has(name)) return { t: 'fn', v: name };
    if (LIMITS.has(name)) return { t: 'fn', v: name, limits: true };
    if (OPS[name] !== undefined) return { t: 'o', v: OPS[name], name };
    if (name in SPACES) return { t: 'space', w: SPACES[name] };
    if (name === '\\' || name === 'newline' || name === 'cr') return { t: 'br' };
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') return { t: 'frac', n: this.arg(), d: this.arg() };
    if (name === 'over') return { t: 'o', v: '/' };
    if (name === 'binom' || name === 'dbinom' || name === 'tbinom' || name === 'choose') return { t: 'binom', n: this.arg(), d: this.arg() };
    if (name === 'sqrt') {
      const idx = this.optional();
      return { t: 'sqrt', x: this.arg(), idx };
    }
    if (TEXTS.has(name)) return { t: 'text', v: this.rawGroup() };
    if (FONT[name]) {
      if (FONT[name] === 'rm' && name === 'operatorname') return { t: 'fn', v: this.rawGroup().trim(), limits: false };
      return { t: 'font', font: FONT[name], x: this.arg() };
    }
    if (ACCENTS[name]) return { t: 'accent', acc: ACCENTS[name], name, x: this.arg() };
    if (name === 'underline') return { t: 'under', x: this.arg(), mark: '_' };
    if (name === 'overbrace' || name === 'underbrace') return { t: name === 'overbrace' ? 'accent' : 'under', acc: '⏞', mark: '⏟', name, x: this.arg() };
    if (name === 'overset' || name === 'stackrel') {
      const over = this.arg();
      return { t: 'overset', over, x: this.arg() };
    }
    if (name === 'underset') {
      const under = this.arg();
      return { t: 'underset', under, x: this.arg() };
    }
    if (name === 'left' || name === 'right' || name === 'middle') {
      const d = this.delim();
      if (name === 'left') {
        const body = this.row((y) => y.cmd === 'right');
        let close = '';
        if (this.peek()?.cmd === 'right') {
          this.i++;
          close = this.delim();
        }
        return { t: 'fence', open: d, close, body };
      }
      return { t: 'o', v: d, stretchy: true };
    }
    if (/^(big|Big|bigg|Bigg)[lrm]?$/.test(name)) return { t: 'o', v: this.delim(), fence: true };
    if (name === 'not') {
      const nx = this.atom();
      return nx && (nx.t === 'o' || nx.t === 'i') ? { ...nx, v: `${nx.v}̸`, name: nx.name ? `not ${nx.name}` : 'not' } : nx;
    }
    if (name === 'boxed' || name === 'fbox') return { t: 'boxed', x: name === 'fbox' ? { t: 'text', v: this.rawGroup() } : this.arg() };
    if (name === 'color' || name === 'textcolor') {
      const col = this.rawGroup().trim();
      const x = name === 'textcolor' ? this.arg() : this.row((y) => y.ch === '}');
      return { t: 'color', color: /^(#[0-9a-f]{3,6}|[a-z]{3,20})$/i.test(col) ? col : '', x };
    }
    if (name === 'displaystyle' || name === 'textstyle' || name === 'scriptstyle' || name === 'limits' || name === 'nolimits' || name === 'label' || name === 'tag' || name === 'nonumber' || name === 'notag') {
      if (name === 'label' || name === 'tag') this.rawGroup();
      return { t: 'row', c: [] };
    }
    if (name === 'begin') return this.env(this.rawGroup().trim());
    if (name === 'end') {
      this.rawGroup();
      return { t: 'row', c: [] };
    }
    if (name === 'pmod') return { t: 'row', c: [{ t: 'space', w: 0.5 }, { t: 'o', v: '(' }, { t: 'fn', v: 'mod' }, this.arg(), { t: 'o', v: ')' }] };
    // Not known: shown as its name, so nothing is lost.
    return { t: 'text', v: `\\${name}`, unknown: true };
  }
  delim() {
    const x = this.next();
    if (!x) return '';
    if (x.ch === '.') return '';
    if (x.ch) return x.ch === '<' ? '⟨' : x.ch === '>' ? '⟩' : x.ch;
    return OPS[x.cmd] ?? (x.cmd === '{' || x.cmd === '}' ? x.cmd : '');
  }
  // \begin{env} ... \end{env}: rows split by \\, cells by &.
  env(name) {
    const base = name.replace(/\*$/, '');
    if (base === 'array' || base === 'alignat') this.rawGroup();
    const rows = [[]];
    let cell = [];
    for (;;) {
      const x = this.peek();
      if (!x) break;
      if (x.cmd === 'end') {
        this.i++;
        this.rawGroup();
        break;
      }
      if (x.ch === '&') {
        this.i++;
        rows.at(-1).push({ t: 'row', c: cell });
        cell = [];
        continue;
      }
      if (x.cmd === '\\' || x.cmd === 'cr') {
        this.i++;
        this.optional();
        rows.at(-1).push({ t: 'row', c: cell });
        cell = [];
        rows.push([]);
        continue;
      }
      if (x.ch === '}') {
        this.i++;
        continue;
      }
      const node = this.scripted();
      if (node) cell.push(node);
    }
    rows.at(-1).push({ t: 'row', c: cell });
    if (rows.length > 1 && rows.at(-1).every((c) => !c.c.length)) rows.pop();
    const align = /^(align|aligned|split|alignat|eqnarray)$/.test(base) ? 'align' : base === 'cases' || base === 'dcases' ? 'cases' : base === 'gather' || base === 'gathered' ? 'center' : 'matrix';
    return { t: 'table', rows, align, fences: MATRIX[base] || (align === 'cases' ? ['{', ''] : ['', '']), small: base === 'smallmatrix' };
  }
}

export function parseTex(src) {
  const p = new Parser(src);
  const r = p.row();
  // Anything left over (an extra }) is skipped, and reading goes on.
  while (p.i < p.t.length) {
    p.i++;
    r.c.push(...p.row().c);
  }
  // Lines broken with \\ outside any environment: one under the other.
  if (r.c.some((n) => n.t === 'br')) {
    const rows = [[{ t: 'row', c: [] }]];
    for (const n of r.c) n.t === 'br' ? rows.push([{ t: 'row', c: [] }]) : rows.at(-1)[0].c.push(n);
    return { t: 'row', c: [{ t: 'table', rows, align: 'center', fences: ['', ''] }] };
  }
  return r;
}

// ---------- MathML ----------
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const wrap = (n) => (n.t === 'row' && n.c.length === 1 ? ml(n.c[0]) : ml(n));

function ml(n) {
  if (!n) return '<mrow></mrow>';
  switch (n.t) {
    case 'row':
      return `<mrow>${n.c.map(ml).join('')}</mrow>`;
    case 'n':
      return `<mn>${x(n.v)}</mn>`;
    case 'i':
      return n.upright || [...n.v].length > 1 ? `<mi mathvariant="normal">${x(n.v)}</mi>` : `<mi>${x(n.v)}</mi>`;
    case 'o':
      return `<mo${n.fence ? ' stretchy="false"' : ''}${n.stretchy ? ' stretchy="true"' : ''}>${x(n.v)}</mo>`;
    case 'fn':
      return n.limits ? `<mo movablelimits="true" form="prefix">${x(n.v)}</mo>` : `<mi>${x(n.v)}</mi><mo>&#x2061;</mo>`;
    case 'big':
      return `<mo largeop="true"${n.int ? '' : ' movablelimits="true"'}>${x(n.v)}</mo>`;
    case 'space':
      return n.w ? `<mspace width="${n.w}em"></mspace>` : '';
    case 'br':
      return '';
    case 'text':
      return `<mtext${n.unknown ? ' class="m-unknown"' : ''}>${x(n.v.replace(/ /g, ' '))}</mtext>`;
    case 'frac':
      return `<mfrac>${wrap(n.n)}${wrap(n.d)}</mfrac>`;
    case 'binom':
      return `<mrow><mo>(</mo><mfrac linethickness="0">${wrap(n.n)}${wrap(n.d)}</mfrac><mo>)</mo></mrow>`;
    case 'sqrt':
      return n.idx ? `<mroot>${wrap(n.x)}${wrap(n.idx)}</mroot>` : `<msqrt>${ml(n.x)}</msqrt>`;
    case 'scripts': {
      const b = n.base;
      // Sums, products and limits carry their limits underneath and on top (in a line of text they move to the side).
      const under = (b.t === 'big' && !b.int && b.limits !== false) || (b.t === 'fn' && b.limits) || b.limits === true;
      const base = ml(b);
      if (under) {
        if (n.sub && n.sup) return `<munderover>${base}${wrap(n.sub)}${wrap(n.sup)}</munderover>`;
        return n.sub ? `<munder>${base}${wrap(n.sub)}</munder>` : `<mover>${base}${wrap(n.sup)}</mover>`;
      }
      const bb = b.t === 'fn' ? `<mi>${x(b.v)}</mi>` : base;
      const out = n.sub && n.sup ? `<msubsup>${bb}${wrap(n.sub)}${wrap(n.sup)}</msubsup>` : n.sub ? `<msub>${bb}${wrap(n.sub)}</msub>` : `<msup>${bb}${wrap(n.sup)}</msup>`;
      return b.t === 'fn' ? `${out}<mo>&#x2061;</mo>` : out;
    }
    case 'font': {
      const re = (m) => (m.t === 'i' && [...m.v].length === 1 ? { ...m, v: styled(m.v, n.font), upright: n.font !== 'it' } : m.t === 'n' && n.font !== 'rm' ? { ...m, v: [...m.v].map((c) => styled(c, n.font)).join('') } : m.c ? { ...m, c: m.c.map(re) } : m);
      return ml(re(n.x));
    }
    case 'accent':
      return `<mover accent="true">${wrap(n.x)}<mo stretchy="${/overline|wide|overright|overbrace/.test(n.name) ? 'true' : 'false'}">${x(n.acc)}</mo></mover>`;
    case 'under':
      return `<munder accentunder="true">${wrap(n.x)}<mo stretchy="true">${x(n.mark === '_' ? '_' : n.mark)}</mo></munder>`;
    case 'overset':
      return `<mover>${wrap(n.x)}${wrap(n.over)}</mover>`;
    case 'underset':
      return `<munder>${wrap(n.x)}${wrap(n.under)}</munder>`;
    case 'fence':
      return `<mrow>${n.open ? `<mo>${x(n.open)}</mo>` : ''}${ml(n.body)}${n.close ? `<mo>${x(n.close)}</mo>` : ''}</mrow>`;
    case 'boxed':
      return `<mrow class="m-boxed">${ml(n.x)}</mrow>`;
    case 'color':
      return n.color ? `<mrow style="color:${x(n.color)}">${ml(n.x)}</mrow>` : ml(n.x);
    case 'table': {
      const cols = Math.max(...n.rows.map((r) => r.length));
      const align = (i) => (n.align === 'align' ? (i % 2 ? 'left' : 'right') : n.align === 'cases' ? 'left' : 'center');
      const rows = n.rows.map((r) => `<mtr>${r.map((c, i) => `<mtd style="text-align:${align(i)};padding:${n.align === 'align' ? '0.15em 0' : '0.2em 0.5em'}">${ml(c)}</mtd>`).join('')}${'<mtd></mtd>'.repeat(cols - r.length)}</mtr>`).join('');
      const table = `<mtable${n.small ? ' class="m-small"' : ''}>${rows}</mtable>`;
      const [l, r] = n.fences;
      return l || r ? `<mrow>${l ? `<mo>${x(l)}</mo>` : ''}${table}${r ? `<mo>${x(r)}</mo>` : ''}</mrow>` : table;
    }
  }
  return '';
}

// A formula as MathML, inline or on its own line. The LaTeX stays with it (for Copy and for screen readers' alt).
export function texToMathML(tex, display = false) {
  let body;
  try {
    body = ml(parseTex(tex));
  } catch {
    return `<code class="m-raw">${x(tex)}</code>`;
  }
  return `<math${display ? ' display="block"' : ''} data-tex="${x(tex)}">${body}</math>`;
}

// ---------- in words (read aloud) ----------
const SAY_OPS = {
  '+': 'plus', '−': 'minus', '=': 'equals', '×': 'times', '⋅': 'times', '∗': 'times', '÷': 'divided by', '/': 'over', '±': 'plus or minus', '∓': 'minus or plus',
  '<': 'is less than', '>': 'is greater than', '≤': 'is less than or equal to', '≥': 'is greater than or equal to', '≠': 'is not equal to', '≈': 'is approximately', '≡': 'is equivalent to', '∼': 'is similar to', '≅': 'is congruent to', '∝': 'is proportional to',
  '→': 'goes to', '⇒': 'implies', '⟹': 'implies', '⇔': 'if and only if', '⟺': 'if and only if', '↦': 'maps to', '∈': 'in', '∉': 'not in', '⊂': 'a subset of', '⊆': 'a subset of', '∪': 'union', '∩': 'intersect', '∀': 'for all', '∃': 'there exists', '¬': 'not', '∧': 'and', '∨': 'or',
  '%': 'percent', '!': 'factorial', '…': 'and so on', '⋯': 'and so on', '∴': 'therefore', ',': ',', '∣': 'given', '|': '', '(': '', ')': '', '[': '', ']': '', '{': '', '}': '', '′': 'prime', '°': 'degrees', '∘': 'degrees',
};
const SAY_IDENT = { '∞': 'infinity', '∂': 'partial', '∇': 'del', '∅': 'the empty set', 'ℓ': 'l', 'ℏ': 'h bar', 'ℝ': 'the real numbers', 'ℕ': 'the natural numbers', 'ℤ': 'the integers', 'ℚ': 'the rationals', 'ℂ': 'the complex numbers' };
const SAY_FN = { sin: 'sine', cos: 'cosine', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'cosec', log: 'log', ln: 'the natural log of', exp: 'e to the', lim: 'the limit', max: 'the maximum', min: 'the minimum', det: 'the determinant of', gcd: 'the greatest common divisor of', mod: 'mod', sup: 'the supremum', inf: 'the infimum' };
const SAY_BIG = { sum: 'the sum', prod: 'the product', int: 'the integral', iint: 'the double integral', iiint: 'the triple integral', oint: 'the contour integral', bigcup: 'the union', bigcap: 'the intersection' };
const ORD = { 2: 'squared', 3: 'cubed' };
const simple = (n) => n && (n.t === 'n' || n.t === 'i' || (n.t === 'row' && n.c.length === 1 && simple(n.c[0])));

function say(n) {
  if (!n) return '';
  switch (n.t) {
    case 'row':
      // f(x) is "f of x"
      return n.c
        .map((m, i) => (m.t === 'i' && /^[fghFGHP]$/.test(m.v) && n.c[i + 1]?.v === '(' ? `${m.v} of` : say(m)))
        .filter(Boolean)
        .join(' ');
    case 'n':
      return n.v.startsWith('.') ? `0${n.v}` : n.v;
    case 'i':
      return SAY_IDENT[n.v] || (n.name && GREEK[n.name] ? n.name.toLowerCase() : n.v);
    case 'o':
      return SAY_OPS[n.v] ?? (n.name || '');
    case 'fn':
      return SAY_FN[n.v] || n.v;
    case 'big':
      return SAY_BIG[n.name] || 'the sum';
    case 'text':
      return n.unknown ? '' : n.v.trim();
    case 'frac': {
      if (n.n.t === 'n' && n.d.t === 'n' && +n.n.v < 20 && +n.d.v <= 10 && +n.d.v > 1) return `${n.n.v} ${({ 2: 'half', 3: 'third', 4: 'quarter', 5: 'fifth', 6: 'sixth', 7: 'seventh', 8: 'eighth', 9: 'ninth', 10: 'tenth' })[n.d.v]}${+n.n.v > 1 ? 's' : ''}`;
      const a = say(n.n);
      const b = say(n.d);
      return simple(n.n) && simple(n.d) ? `${a} over ${b}` : `${a}, all over ${b}`;
    }
    case 'binom':
      return `${say(n.n)} choose ${say(n.d)}`;
    case 'sqrt': {
      const i = n.idx && say(n.idx);
      return `the ${i === '3' ? 'cube' : i ? `${i}th` : 'square'} root of ${say(n.x)}`;
    }
    case 'scripts': {
      const b = n.base;
      if (b.t === 'big' || (b.t === 'fn' && b.limits)) {
        const head = say(b);
        if (b.t === 'fn') return `${head} as ${say(n.sub)}`;
        return `${head}${n.sub ? ` from ${say(n.sub)}` : ''}${n.sup ? ` to ${say(n.sup)}` : ''} of`;
      }
      let s = say(b);
      if (n.sub) s += ` ${say(n.sub)}`;
      if (n.sup) {
        const p = say(n.sup);
        if (/^(prime)+$/.test(p.replace(/ /g, ''))) s += ` ${p}`;
        else if (n.sup.t === 'o' && (n.sup.v === '∘' || n.sup.v === '°')) s += ' degrees';
        else if (ORD[p] && simple(n.sup)) s += ` ${ORD[p]}`;
        else if (p === 'minus 1') s += ' inverse';
        else s += ` to the ${simple(n.sup) ? p : `power of ${p}`}`;
      }
      return s;
    }
    case 'font':
    case 'boxed':
    case 'color':
      return say(n.x);
    case 'accent':
      return `${say(n.x)} ${n.name === 'hat' ? 'hat' : n.name === 'vec' ? 'vector' : n.name === 'dot' ? 'dot' : n.name === 'bar' || n.name === 'overline' ? 'bar' : ''}`.trim();
    case 'under':
    case 'overset':
    case 'underset':
      return say(n.x);
    case 'fence':
      return say(n.body);
    case 'table':
      return n.rows.map((r) => r.map(say).join(' ')).join(', ');
  }
  return '';
}
export function texToSpeech(tex) {
  try {
    return say(parseTex(tex)).replace(/\s+([,.])/g, '$1').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

// ---------- plain text with symbols (captions, Copy) ----------
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '−': '₋', '=': '₌', '(': '₍', ')': '₎' };
const tiny = (s, map) => ([...s].every((c) => map[c]) ? [...s].map((c) => map[c]).join('') : null);
const paren = (n, s) => (simple(n) || (n.t === 'row' && n.c.length === 1 && /^(frac|sqrt|fence)$/.test(n.c[0].t)) ? s : `(${s})`);

function plain(n) {
  if (!n) return '';
  switch (n.t) {
    case 'row':
      // a sign at the start, or after another operator or an opening bracket, is not spaced out ("−b", "(−1)")
      return n.c
        .map((m, i) => {
          const before = n.c[i - 1];
          if (m.t === 'o' && (m.v === '−' || m.v === '+' || m.v === '±') && (!before || (before.t === 'o' && !before.fence) || (before.t === 'o' && '([{'.includes(before.v)))) return m.v;
          return plain(m);
        })
        .join('')
        .replace(/\s{2,}/g, ' ');
    case 'n':
    case 'i':
      return n.v;
    case 'o':
      return /^[=+−×÷±<>≤≥≠≈→⇒⟹⇔⟺∈∉⊂⊆∪∩∧∨]/.test(n.v) || n.v === '⋅' ? ` ${n.v} ` : n.v === ',' ? ', ' : n.v;
    case 'fn':
      return `${n.v} `;
    case 'big':
      return n.v;
    case 'space':
      return n.w ? ' ' : '';
    case 'text':
      return n.v;
    case 'frac':
      return `${paren(n.n, plain(n.n).trim())}/${paren(n.d, plain(n.d).trim())}`;
    case 'binom':
      return `C(${plain(n.n)}, ${plain(n.d)})`;
    case 'sqrt': {
      const r = paren(n.x, plain(n.x).trim());
      return n.idx ? `${plain(n.idx) === '3' ? '∛' : plain(n.idx) === '4' ? '∜' : `${plain(n.idx)}√`}${r}` : `√${r}`;
    }
    case 'scripts': {
      let s = plain(n.base).trimEnd();
      if (n.sub) {
        const p = plain(n.sub).trim();
        s += tiny(p, SUB) ?? `_${paren(n.sub, p)}`;
      }
      if (n.sup) {
        const p = plain(n.sup).trim();
        s += /^′+$/.test(p) ? p : p === '∘' ? '°' : tiny(p, SUP) ?? `^${paren(n.sup, p)}`;
      }
      return n.base.t === 'fn' || n.base.t === 'big' ? `${s} ` : s;
    }
    case 'font':
    case 'boxed':
    case 'color':
    case 'under':
    case 'overset':
    case 'underset':
      return plain(n.x);
    case 'accent':
      return `${plain(n.x)}${n.name === 'hat' ? '̂' : n.name === 'vec' ? '⃗' : n.name === 'bar' || n.name === 'overline' ? '̅' : n.name === 'dot' ? '̇' : ''}`;
    case 'fence':
      return `${n.open}${plain(n.body)}${n.close}`;
    case 'table':
      return n.rows.map((r) => r.map(plain).join(' ').trim()).join('; ');
  }
  return '';
}
export function texToPlain(tex) {
  try {
    return plain(parseTex(tex)).replace(/\s+/g, ' ').trim();
  } catch {
    return String(tex);
  }
}

// ---------- finding the maths in a line of text ----------
// $...$ is maths when it does not look like money: no space just inside the dollars, and no digit straight after
// the closing one ("$5 and $10" stays money). Also \( ... \) and $$...$$ / \[ ... \] inside a line.
export const MATH_INLINE = /\$\$([^$]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?!\s)([^$\n]*?[^\s$\\])\$(?!\d)/g;
export function mathSpans(line, fn) {
  return String(line).replace(MATH_INLINE, (m, dd, sq, pa, d) => {
    const tex = dd ?? sq ?? pa ?? d;
    // A lone number between dollars is money ("$5$" never happens in maths writing, "costs $5 or $6" does).
    if (d !== undefined && /^\d+([.,]\d+)?$/.test(d.trim())) return m;
    return fn(tex, dd !== undefined || sq !== undefined, m);
  });
}
