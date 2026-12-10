// public/js/svgsafe.js: drawings written by a model are rebuilt from an allowlist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSvg } from '../public/js/svgsafe.js';

const clean = (markup, opts) => sanitizeSvg(markup, opts).svg;

test('keeps allowed shapes and gradients, canonicalises names, prefixes ids and url(#id) refs', () => {
  const { svg, count } = sanitizeSvg(
    '<svg viewBox="0 0 10 10"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">' +
      '<stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="rgb(10, 20, 30)"/></linearGradient></defs>' +
      '<circle cx="5" cy="5" r="4" fill="url(#g1)" stroke="url( #g1 )" stroke-width="0.5"/>' +
      '<path d="M0 0 L10 10 Z" fill-rule="evenodd"/><g transform="translate(1,2) scale(2)"><rect width="1" height="2" opacity="0.5"/></g></svg>',
  );
  assert.equal(
    svg,
    '<defs><linearGradient id="o-g1" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">' +
      '<stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="rgb(10, 20, 30)"/></linearGradient></defs>' +
      '<circle cx="5" cy="5" r="4" fill="url(#o-g1)" stroke="url(#o-g1)" stroke-width="0.5"/>' +
      '<path d="M0 0 L10 10 Z" fill-rule="evenodd"/><g transform="translate(1,2) scale(2)"><rect width="1" height="2" opacity="0.5"/></g>',
  );
  assert.equal(count, 8);
  assert.equal(clean('<radialGradient id="a" SpreadMethod="pad"/><circle fill="url(#a)"/>', { prefix: 'p1-' }), '<radialGradient id="p1-a" spreadMethod="pad"/><circle fill="url(#p1-a)"/>');
  assert.equal(clean('<CIRCLE R="1" FILL="red"/>'), '<circle r="1" fill="red"/>');
});

test('strips scripts, event handlers, links, styles and classes', () => {
  assert.equal(clean('<g><script>alert(1)</script><circle r="1"/></g>'), '<g><circle r="1"/></g>');
  assert.equal(
    clean('<circle r="1" onload="alert(1)" onclick=\'x()\' href="javascript:alert(1)" xlink:href="#a" style="fill:red" class="c"/>'),
    '<circle r="1"/>',
  );
  assert.equal(clean('<style>circle{fill:red}</style><circle r="1"/>'), '<circle r="1"/>');
  assert.equal(clean('<circle r="1"><animate attributeName="href" to="javascript:alert(1)"/><set attributeName="fill" to="red"/></circle>'), '<circle r="1"></circle>');
});

test('foreignObject and other unknown elements drop their whole subtree', () => {
  assert.equal(clean('<foreignObject><div><circle r="9"/></div><g><rect width="1"/></g></foreignObject><rect width="2"/>'), '<rect width="2"/>');
  assert.equal(clean('<g><image href="x.png"><circle r="3"/></image><use href="#a"/><circle r="4"/></g>'), '<g><circle r="4"/></g>');
  assert.equal(clean('<image href="x"/><circle r="1"/>'), '<circle r="1"/>', 'a self-closing unknown element does not swallow its siblings');
});

test('only same-document url(#id) references survive; bad values are dropped attribute by attribute', () => {
  assert.equal(clean('<rect fill="url(http://evil.example/x.svg#a)" stroke="url(#ok)" width="1"/>'), '<rect stroke="url(#o-ok)" width="1"/>');
  assert.equal(clean('<stop stop-color="url(#g)" offset="1"/>'), '<stop offset="1"/>');
  assert.equal(clean('<circle fill="rgb(1,2,3)" stroke="expression(alert(1))"/>'), '<circle fill="rgb(1,2,3)"/>');
  assert.equal(clean('<path d="M0 0 url(x)"/><g transform="translate(1) url(x)"/>'), '<path/><g/>');
  assert.equal(clean('<g id="1bad"><g id="ok-id"/></g>'), '<g><g id="o-ok-id"/></g>');
  assert.equal(clean('<circle fill="#abc&quot; onload" opacity="javascript:1" r="1"/>'), '<circle r="1"/>');
});

test('text nodes, comments and CDATA are dropped', () => {
  assert.equal(clean('hello<g>world<!-- note --><![CDATA[x]]><text>hi</text><circle r="2"/></g>'), '<g><circle r="2"/></g>');
});

test('malformed nesting is closed and stray closers are ignored', () => {
  assert.equal(clean('<g><g><circle r="1">'), '<g><g><circle r="1"></circle></g></g>');
  assert.equal(clean('<g><rect width="1"></g></rect><circle r="2"/>'), '<g><rect width="1"></rect></g><circle r="2"/>');
  assert.equal(clean('<svg><svg><circle r="1"/></svg></svg>'), '<circle r="1"/>', 'svg wrappers are unwrapped');
});

test('size limits: element cap and output length cap', () => {
  assert.deepEqual(sanitizeSvg('<circle r="1"/><circle r="2"/><circle r="3"/>', { maxElements: 2 }), { svg: '<circle r="1"/><circle r="2"/>', count: 2 });
  assert.deepEqual(sanitizeSvg('<circle r="1"/>'.repeat(10), { maxLen: 50 }), { svg: '', count: 0 });
  assert.deepEqual(sanitizeSvg(null), { svg: '', count: 0 });
  const big = sanitizeSvg(`<path d="M0 0 ${'L1 1 '.repeat(2000)}"/>`); // d longer than 6000 chars
  assert.equal(big.svg, '<path/>');
});
