// server/art.js: bespoke pictures in the house style, validated bytes, and the per-build and per-day caps.
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const env = isolate('art', { config: { ...QUIET_CONFIG, budget: { dailyUsd: 5, perBuildUsd: 1, imagesPerDay: 4 } } });
after(() => env.cleanup());
const art = await load('server/art.js');
const skills = await load('server/skills.js');

// A real (tiny) PNG of the given size.
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 0xcc);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(64)]);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');

test('the house style: warm, refined storybook-meets-stationery, the room palette, never childish, no text', () => {
  const p = art.paintPrompt({ prompt: 'a stack of well-loved books beside a teacup', role: 'empty', accent: '#3d5c4a' });
  assert.match(p, /a stack of well-loved books/);
  assert.match(p, /storybook/i);
  assert.match(p, /stationery/i);
  for (const c of ['#efe8dd', '#b98b5a', '#241d18', '#9f7a43', '#3d5c4a']) assert.ok(p.toLowerCase().includes(c), c);
  assert.match(p, /never childish|not childish/i);
  assert.match(p, /no text|no words|no lettering/i);
});

test('stored pictures must be real PNG or WebP of a sensible size', () => {
  const ok = art.validateStored(png(64, 48));
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.kind, ok.width, ok.height], ['png', 64, 48]);
  assert.match(art.validateStored(jpeg).error, /not a PNG or WebP/);
  assert.match(art.validateStored(svg).error, /not a PNG or WebP/);
  assert.match(art.validateStored(png(4, 4)).error, /unexpected size/);
  assert.match(art.validateStored(png(2048, 16)).error, /unexpected size/);
  assert.match(art.validateStored(Buffer.concat([png(64, 64), Buffer.alloc(700_000)])).error, /too big/);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8X'), Buffer.alloc(8), Buffer.from([0x3f, 0x01, 0x00, 0xff, 0x00, 0x00])]);
  assert.deepEqual([art.dimensions(webp).width, art.dimensions(webp).height], [320, 256]);
});

test('saveAsset refuses bytes that are not the picture they claim to be', async () => {
  const s = skills.createSkill({ name: 'Pics', request: 'x' });
  const n = skills.startVersion(s.id, 'b', 'x');
  await assert.rejects(skills.saveAsset(s.id, n, 'evil', svg, 'png'), /real PNG/i);
  await assert.rejects(skills.saveAsset(s.id, n, 'renamed', png(32, 32), 'webp'), /real WEBP/i);
  assert.equal(await skills.saveAsset(s.id, n, 'fine', png(32, 32), 'png'), 'fine.png');
});

test('paint: the model sends a picture, Chrome re-encodes it, it is checked and stored with the skill', async () => {
  const s = skills.createSkill({ name: 'Garden', request: 'x' });
  const n = skills.startVersion(s.id, 'b', 'x');
  const prompts = [];
  const make = async (p) => (prompts.push(p), { data: jpeg.toString('base64'), mime: 'image/jpeg' });
  const sizes = [];
  const shrink = async (b64, mime, max) => (sizes.push([mime, max]), png(Math.min(max, 768), Math.round(Math.min(max, 768) / 2)));
  const pic = await art.paint({ sid: s.id, n, name: 'header', prompt: 'a walled kitchen garden at dawn', role: 'header' }, { make, shrink });
  assert.equal(pic.file, 'header.png');
  assert.deepEqual(sizes[0], ['image/jpeg', 768]);
  assert.ok(fs.existsSync(path.join(skills.versionDir(s.id, n), 'assets', 'header.png')));
  assert.match(prompts[0], /walled kitchen garden/);

  // What the model sends must be a picture; what Chrome gives back must pass the check.
  await assert.rejects(art.paint({ sid: s.id, n, name: 'x', prompt: 'p' }, { make: async () => ({ data: svg.toString('base64'), mime: 'image/svg+xml' }), shrink }), /did not send a PNG, WebP or JPEG/);
  await assert.rejects(art.paint({ sid: s.id, n, name: 'y', prompt: 'p' }, { make, shrink: async () => png(2000, 10) }), /failed its check/);
});

test('caps: at most three a build, and the day’s allowance', async () => {
  assert.equal(art.canPaint({ painted: 3 }).ok, false);
  assert.match(art.canPaint({ painted: 3 }).why, /per build/);
  const s = skills.createSkill({ name: 'Many', request: 'x' });
  const n = skills.startVersion(s.id, 'b', 'x');
  const make = async () => ({ data: jpeg.toString('base64'), mime: 'image/jpeg' });
  const shrink = async () => png(64, 64);
  // Three were painted in the test before (they count, even the one that failed its check); the day allows 4.
  assert.equal(art.perDay(), 4);
  await art.paint({ sid: s.id, n, name: 'one', prompt: 'p' }, { make, shrink });
  const capped = await art.paint({ sid: s.id, n, name: 'two', prompt: 'p' }, { make: async () => assert.fail('no call over the cap'), shrink }).catch((e) => e);
  assert.equal(capped.capped, true);
  assert.match(capped.message, /day's 4 pictures/);
});
