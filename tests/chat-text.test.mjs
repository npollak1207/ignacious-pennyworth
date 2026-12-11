// His typed replies in the chat: what is read aloud and what the caption shows, from the same Markdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainText, spokenText, hasExtras } from '../public/js/speech-text.js';
import { mdHtml } from '../public/js/cards.js';

const recipe = [
  "Ooh, **pancakes**! Here's my favourite, it takes ten minutes:",
  '',
  '**Ingredients**',
  '- 1 cup flour',
  '- 2 *eggs*',
  '',
  '## Method',
  '1. Whisk it all.',
  '2. Fry in butter.',
  '',
  '| Size | Minutes |',
  '|---|---|',
  '| Small | 2 |',
  '',
  '```',
  'const pan = "hot";',
  '```',
  'Have a look at [the video](https://example.com/v) and enjoy them warm, love.',
].join('\n');

test('only his sentences are said aloud: lists, labels, headings, tables, code and links are for reading', () => {
  assert.equal(spokenText(recipe), "Ooh, pancakes! Here's my favourite, it takes ten minutes: Have a look at the video and enjoy them warm, love.");
  assert.equal(spokenText('I am *so* glad you came_home, love.'), 'I am so glad you came_home, love.');
  assert.equal(spokenText('See https://example.com for more.'), 'See for more.');
  assert.ok(hasExtras(recipe));
  assert.ok(!hasExtras('Just a chat, nothing more.'));
});

test('what is said only ever grows as the reply arrives line by line (nothing said changes afterwards)', () => {
  const lines = recipe.split('\n');
  let before = '';
  for (let i = 1; i <= lines.length; i++) {
    const now = spokenText(lines.slice(0, i).join('\n') + '\n');
    assert.ok(now.startsWith(before), `line ${i}: "${now}" starts with "${before}"`);
    before = now;
  }
});

test('the caption shows the same reply as plain words', () => {
  const p = plainText(recipe);
  assert.match(p, /^Ooh, pancakes! Here's my favourite/);
  assert.match(p, /\n• 1 cup flour\n• 2 eggs\n/);
  assert.match(p, /Size · Minutes\nSmall · 2/);
  assert.match(p, /const pan = "hot";/);
  assert.doesNotMatch(p, /\*\*|##|```|\|---/);
});

test('the chat shows the formatting, and never runs what he wrote', () => {
  const h = mdHtml(recipe);
  assert.match(h, /<strong>pancakes<\/strong>/);
  assert.match(h, /<ul><li>1 cup flour<\/li><li>2 <em>eggs<\/em><\/li><\/ul>/);
  assert.match(h, /<ol><li>Whisk it all\.<\/li>/);
  assert.match(h, /<table>/);
  assert.match(h, /<pre><code>const pan = &quot;hot&quot;;<\/code><\/pre>/);
  const bad = mdHtml('<img src=x onerror=alert(1)> and ```\n<script>alert(1)</script>\n```');
  assert.doesNotMatch(bad, /<img|<script/);
  // a code block still being written shows as code too
  assert.match(mdHtml('Here:\n```\nlet a = 1;'), /<pre><code>let a = 1;<\/code><\/pre>/);
});
