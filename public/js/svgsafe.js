// Drawings the bear designs for himself (outfits, room objects) are SVG written by a model, so they are
// rebuilt from an allowlist: plain shapes, gradients and colours only. No scripts, links, text, images,
// styles, filters or external references. The same rules run on the server (Node) and in the browser.

const ELEMENTS = new Set(['g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop']);
const CANON = { lineargradient: 'linearGradient', radialgradient: 'radialGradient' };
const ATTRS = new Set([
  'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points',
  'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-opacity',
  'fill-opacity', 'opacity', 'fill-rule', 'clip-rule', 'transform', 'id', 'offset', 'stop-color', 'stop-opacity',
  'gradientunits', 'gradienttransform', 'fx', 'fy', 'fr', 'spreadmethod',
]);
const ATTR_CANON = { gradientunits: 'gradientUnits', gradienttransform: 'gradientTransform', spreadmethod: 'spreadMethod' };
const COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\(\s*[-\d.%\s,/]+\)|[a-z]{3,20}|none|transparent|currentColor)$/i;
const NUMBERISH = /^[-+\d.eE,\s%]*$/;
const PATH = /^[MmLlHhVvCcSsQqTtAaZz\d\s.,eE+-]*$/;
const TRANSFORM = /^((matrix|translate|scale|rotate|skewX|skewY)\(\s*[-+\d.eE,\s]*\)\s*,?\s*)*$/;
const ID = /^[A-Za-z][\w-]{0,40}$/;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function cleanValue(name, v, prefix) {
  v = String(v).trim();
  if (v.length > 6000) return null;
  switch (name) {
    case 'fill':
    case 'stroke':
    case 'stop-color': {
      const m = /^url\(\s*#([A-Za-z][\w-]{0,40})\s*\)$/.exec(v);
      if (m) return name === 'stop-color' ? null : `url(#${prefix}${m[1]})`;
      return COLOR.test(v) ? v : null;
    }
    case 'id':
      return ID.test(v) ? prefix + v : null;
    case 'd':
      return PATH.test(v) ? v : null;
    case 'transform':
    case 'gradienttransform':
      return TRANSFORM.test(v) ? v : null;
    case 'stroke-linecap':
      return /^(butt|round|square)$/.test(v) ? v : null;
    case 'stroke-linejoin':
      return /^(miter|round|bevel)$/.test(v) ? v : null;
    case 'fill-rule':
    case 'clip-rule':
      return /^(nonzero|evenodd)$/.test(v) ? v : null;
    case 'gradientunits':
      return /^(userSpaceOnUse|objectBoundingBox)$/.test(v) ? v : null;
    case 'spreadmethod':
      return /^(pad|reflect|repeat)$/.test(v) ? v : null;
    default:
      return NUMBERISH.test(v) ? v : null;
  }
}

// Tokenizes and rebuilds markup. Anything unexpected (text, comments, CDATA, unknown tags) is dropped;
// an unknown element drops its whole subtree. Returns { svg, count } or { svg: '', count: 0 }.
export function sanitizeSvg(markup, { prefix = 'o-', maxLen = 40000, maxElements = 400 } = {}) {
  const src = String(markup || '').slice(0, maxLen * 2);
  const tagRe = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[A-Za-z_:][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attrRe = /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let out = '';
  let count = 0;
  const stack = []; // [name, kept]
  let skipDepth = 0;
  let m;
  while ((m = tagRe.exec(src))) {
    const [, closing, rawName, attrs, self] = m;
    const name = rawName.toLowerCase();
    if (name === 'svg') continue; // a wrapper the model may add; its children are kept
    if (closing) {
      // pop to the matching open tag
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i][0] !== name) continue;
        while (stack.length > i) {
          const [n, kept] = stack.pop();
          if (kept) out += `</${CANON[n] || n}>`;
          else skipDepth--;
        }
        break;
      }
      continue;
    }
    const keep = skipDepth === 0 && ELEMENTS.has(name) && count < maxElements;
    if (keep) {
      let a = '';
      let am;
      attrRe.lastIndex = 0;
      while ((am = attrRe.exec(attrs || ''))) {
        const an = am[1].toLowerCase();
        if (!ATTRS.has(an)) continue;
        const v = cleanValue(an, am[3] ?? am[4] ?? '', prefix);
        if (v !== null && v !== '') a += ` ${ATTR_CANON[an] || an}="${esc(v)}"`;
      }
      count++;
      out += `<${CANON[name] || name}${a}${self ? '/>' : '>'}`;
      if (!self) stack.push([name, true]);
    } else if (!self) {
      stack.push([name, false]);
      skipDepth++;
    }
    if (out.length > maxLen) break;
  }
  while (stack.length) {
    const [n, kept] = stack.pop();
    if (kept) out += `</${CANON[n] || n}>`;
  }
  if (out.length > maxLen) return { svg: '', count: 0 };
  return { svg: out, count };
}
