// 2D SVG bear idle life (chest breathing, double-blinks, paw fidgets/weight shifts, pause when hidden) and
// attentive listening + smooth barge-in mouth/viseme crossfade in both Bear (2D) and Bear3D (3D).
import test from 'node:test';
import assert from 'node:assert/strict';

function makeDomEnv() {
  const listeners = new Map();
  let nextRafId = 1;
  const rafCallbacks = new Map();
  let nowMs = 1000;

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.attrs = Object.create(null);
      this.children = [];
      this.dataset = Object.create(null);
      this.style = Object.create(null);
      this.textContent = '';
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v);
    }
    getAttribute(k) {
      return this.attrs[k] ?? null;
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    appendChild(c) {
      this.children.push(c);
      return c;
    }
    replaceChildren(...nodes) {
      this.children = nodes;
    }
    remove() {}
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 300, height: 360 };
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (sel === '[data-p]' && c.dataset?.p) out.push(c);
          else if (sel === '.fur' && (c.attrs?.class || '').split(/\s+/).includes('fur')) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      if (sel === 'svg') return this.children.find((c) => c.tagName === 'SVG') || null;
      return null;
    }
  }

  // Minimal parser just enough for svgMarkup() in public/js/bear.js.
  function buildSvgTree(html) {
    const root = new FakeElement('div');
    const stack = [root];
    const tagRe = /<\/?([a-zA-Z0-9:_-]+)([^>]*)>/g;
    let m;
    while ((m = tagRe.exec(html))) {
      const full = m[0];
      const tag = m[1];
      const attrsStr = m[2];
      if (full.startsWith('</')) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const el = new FakeElement(tag);
      const attrRe = /([a-zA-Z0-9:_-]+)="([^"]*)"/g;
      let am;
      while ((am = attrRe.exec(attrsStr))) el.setAttribute(am[1], am[2]);
      stack[stack.length - 1].appendChild(el);
      if (!attrsStr.trim().endsWith('/')) stack.push(el);
    }
    return root;
  }

  const fakeWin = {
    hidden: false,
    performance: { now: () => nowMs },
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafCallbacks.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      rafCallbacks.delete(id);
    },
    document: null,
  };
  const fakeDoc = {
    hidden: false,
    defaultView: fakeWin,
    createElementNS: (_ns, tag) => new FakeElement(tag),
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
    },
    removeEventListener: (ev, fn) => listeners.get(ev)?.delete(fn),
  };
  fakeWin.document = fakeDoc;

  const container = new FakeElement('div');
  container.ownerDocument = fakeDoc;
  Object.defineProperty(container, 'innerHTML', {
    set(val) {
      const parsed = buildSvgTree(val);
      container.children = parsed.children;
    },
  });

  return {
    container,
    fakeWin,
    fakeDoc,
    setHidden(v) {
      fakeDoc.hidden = v;
      for (const fn of listeners.get('visibilitychange') || []) fn();
    },
    step(bear, dtMs = 16.7) {
      nowMs += dtMs;
      bear.loop(nowMs);
      return nowMs;
    },
    get now() {
      return nowMs;
    },
    rafCount: () => rafCallbacks.size,
  };
}

function setup3DGlobals() {
  globalThis.Path2D = class {};
  const noop = () => {};
  const ctxProxy = new Proxy(
    {},
    {
      get(_, k) {
        if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: noop });
        if (k === 'measureText') return () => ({ width: 10 });
        if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
        return noop;
      },
    },
  );
  globalThis.document = {
    createElement: () => ({ width: 128, height: 128, getContext: () => ctxProxy }),
  };
}

test('2D Bear breathes smoothly in the chest without stretching the head', async () => {
  const env = makeDomEnv();
  globalThis.window = env.fakeWin;
  globalThis.document = env.fakeDoc;
  globalThis.performance = env.fakeWin.performance;
  const { Bear } = await import('../public/js/bear.js');
  const b = new Bear(env.container, { fur: false });

  const chests = [];
  const sys = [];
  for (let i = 0; i < 120; i++) {
    env.step(b, 40);
    if (i % 15 === 0) {
      chests.push(b.s.chest.x);
      sys.push(b.s.sy.x);
    }
  }
  const minC = Math.min(...chests);
  const maxC = Math.max(...chests);
  assert.ok(maxC - minC > 0.4, `expected gentle chest breathing cycle, got span ${(maxC - minC).toFixed(3)}`);
  assert.ok(Math.max(...sys) - Math.min(...sys) < 0.01, 'root scale sy stays unstretched while idle breathing');
  assert.ok((b.el.body.getAttribute('transform') || '').includes('scale('), 'chest transform is applied to body');
  b.destroy();
});

test('2D Bear pauses animation loop when hidden and resumes cleanly when visible', async () => {
  const env = makeDomEnv();
  globalThis.window = env.fakeWin;
  globalThis.document = env.fakeDoc;
  globalThis.performance = env.fakeWin.performance;
  const { Bear } = await import('../public/js/bear.js');
  const b = new Bear(env.container, { fur: false });

  assert.ok(b.raf > 0, 'starts scheduled when visible');
  env.setHidden(true);
  assert.equal(b.raf, 0, 'cancels rAF when document becomes hidden');
  assert.equal(env.rafCount(), 0, 'no pending rAF callbacks while hidden');

  env.setHidden(false);
  assert.ok(b.raf > 0, 'reschedules rAF when visible again');
  b.destroy();
  assert.equal(b.raf, 0, 'destroy cancels rAF');
});

test('2D Bear performs natural double-blinks and subtle idle paw fidgets / weight shifts', async () => {
  const env = makeDomEnv();
  globalThis.window = env.fakeWin;
  globalThis.document = env.fakeDoc;
  globalThis.performance = env.fakeWin.performance;
  const { Bear } = await import('../public/js/bear.js');
  const b = new Bear(env.container, { fur: false });

  // Trigger a double-blink explicitly and sample lid closure curve.
  b.blinkAt = env.now;
  b.blinkDouble = true;
  b.nextBlink = env.now + 9000;
  const lids = [];
  for (let i = 0; i < 36; i++) {
    env.step(b, 16);
    const d = b.el.lidTL.getAttribute('d') || '';
    const m = /L14 -17 L14 ([\d.-]+)/.exec(d);
    lids.push(m ? parseFloat(m[1]) : -13);
  }
  const peaks = lids.filter((y) => y > 4).length;
  assert.ok(peaks >= 2, `double-blink should close eyelids twice cleanly, got ${peaks} closed samples`);

  // Step through ~14s of idle to observe weight shift and paw fidgets without errors.
  const xs = [];
  const arms = [];
  for (let i = 0; i < 350; i++) {
    env.step(b, 40);
    xs.push(b.s.x.x);
    arms.push(b.s.armL.x - b.s.armR.x);
  }
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.5, 'idle weight shift moves center gently');
  assert.ok(Math.max(...arms) - Math.min(...arms) > 2, 'idle paw fidgets create subtle asymmetric motion');
  b.destroy();
});

test('2D Bear enters attentive listening state on active mic input and crossfades barge-in smoothly', async () => {
  const env = makeDomEnv();
  globalThis.window = env.fakeWin;
  globalThis.document = env.fakeDoc;
  globalThis.performance = env.fakeWin.performance;
  const { Bear } = await import('../public/js/bear.js');
  const b = new Bear(env.container, { fur: false });

  // Listening with active mic input: soft head tilt, perked ears, and occasional slow nods.
  b.setMode('listening');
  let maxNod = -Infinity;
  let minNod = Infinity;
  for (let i = 0; i < 160; i++) {
    b.herVoice(0.45);
    env.step(b, 33);
    maxNod = Math.max(maxNod, b.s.nod.x);
    minNod = Math.min(minNod, b.s.nod.x);
  }
  assert.ok(b.s.tilt.x < -5.5, `expected soft attentive head tilt, got ${b.s.tilt.x.toFixed(2)}`);
  assert.ok(b.s.earL.x < -10 && b.s.earR.x > 10, 'expected perked ears while listening');
  assert.ok(maxNod - minNod > 2.0, `expected slow nod during sustained mic input, got span ${(maxNod - minNod).toFixed(2)}`);

  // Talking -> barge-in crossfade: mouth open & wide decay smoothly without snapping.
  b.setMode('idle');
  for (let i = 0; i < 15; i++) {
    b.voice(0.85, 0.9);
    b.voiceBands(0.2, 0.3, 0.8);
    env.step(b, 16.7);
  }
  assert.ok(b.s.open.x > 0.12, 'mouth opens while speaking');
  b.yieldTurn();
  assert.equal(b.talking, false, 'talking ends immediately on yieldTurn');

  let prevOpen = b.s.open.x;
  let maxStepDrop = 0;
  for (let i = 0; i < 24; i++) {
    env.step(b, 16.7);
    const drop = prevOpen - b.s.open.x;
    maxStepDrop = Math.max(maxStepDrop, drop);
    prevOpen = b.s.open.x;
  }
  assert.ok(maxStepDrop < 0.08, `barge-in mouth close should crossfade smoothly without snapping (max drop ${maxStepDrop.toFixed(3)})`);
  assert.ok(b.s.open.x < 0.02, `mouth settles cleanly back to idle (${b.s.open.x.toFixed(3)})`);
  b.destroy();
});

test('3D Bear3D enters attentive listening state on mic input and smoothly crossfades barge-in visemes', async () => {
  setup3DGlobals();
  const { Bear3D } = await import('../public/js/world/bear3d.js');
  const b = new Bear3D({ still: false });

  // Active mic input in listening state: deeper soft head tilt, perked ears, and occasional slow nods.
  b.setMode('listening');
  let maxPitch = -Infinity;
  let minPitch = Infinity;
  for (let i = 0; i < 240; i++) {
    b.herVoice(0.45);
    b.update(1 / 60, i * 16.6);
    maxPitch = Math.max(maxPitch, b.ch.headPitch.x);
    minPitch = Math.min(minPitch, b.ch.headPitch.x);
  }
  const tiltDeg = (b.ch.headRoll.x * 180) / Math.PI;
  assert.ok(tiltDeg > 6.5, `expected soft attentive head tilt > 6.5 deg, got ${tiltDeg.toFixed(2)}`);
  assert.ok(b.ch.earFL.x < -0.22, `expected perked ears (earFL < -0.22), got ${b.ch.earFL.x.toFixed(3)}`);
  assert.ok(maxPitch - minPitch > 0.025, `expected slow listening nod, got pitch span ${(maxPitch - minPitch).toFixed(3)}`);

  // Talking with visemes -> barge-in yieldTurn() crossfade.
  b.setMode('idle');
  for (let i = 0; i < 20; i++) {
    b.voice(0.8, 0.9);
    b.voiceBands(0.2, 0.3, 0.8);
    b.update(1 / 60, i * 16.6);
  }
  assert.ok(b.ch.open.x > 0.2, 'mouth open while speaking');
  b.yieldTurn();
  b.voice(0, 0.5);
  b.voiceBands(0, 0, 0);
  assert.equal(b.talking, false, 'talking ends immediately on yieldTurn');

  let prevTOpen = b.T.open;
  let prevTWide = b.T.wide;
  let maxOpenJump = 0;
  let maxWideJump = 0;
  for (let i = 0; i < 30; i++) {
    b.update(1 / 60, i * 16.6);
    maxOpenJump = Math.max(maxOpenJump, Math.abs(b.T.open - prevTOpen));
    maxWideJump = Math.max(maxWideJump, Math.abs(b.T.wide - prevTWide));
    prevTOpen = b.T.open;
    prevTWide = b.T.wide;
  }
  assert.ok(maxOpenJump < 0.07, `T.open should decay smoothly without snapping (max jump ${maxOpenJump.toFixed(3)})`);
  assert.ok(maxWideJump < 0.12, `T.wide should crossfade smoothly without branch-switch snap (max jump ${maxWideJump.toFixed(3)})`);
  assert.ok(b.ch.open.x < 0.01, `3D mouth settles smoothly to idle (${b.ch.open.x.toFixed(3)})`);
  assert.ok(Math.abs(b.ch.wide.x - 1) < 0.02, `3D mouth width settles smoothly to idle (${b.ch.wide.x.toFixed(3)})`);
});
