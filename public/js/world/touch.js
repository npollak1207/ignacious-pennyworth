// Touching the 3D bear: pointer events on #bearBox become gestures for Bear3D.touch().
//
//   stroke   a finger (or the mouse) moving over his head or ears: he leans into it, eyes closing
//   boop     a quick tap on his nose: a surprised blink, eyes crossing, then a giggle
//   tickle   quick taps or a wiggle on his tummy: he squirms and laughs (it builds with more tickling)
//   hold     press and hold a paw: he holds her hand, squeezes gently, looks soft and happy
//   tap      head (a pat), an ear (it flicks), a paw (a little wiggle back), a foot (a kick)
//
// Hits come from stage.pick() on the bear's invisible pick proxies (userData.pick = { type: 'bear', part }).
// When a gesture is recognised, consumed() is true for the click that follows, so the app can skip its
// generic poke (its tap-to-interrupt runs first either way).
export function attachTouch({ stage, bear, box }) {
  let down = null;
  let handledAt = -1e9;
  let holdTimer = 0;
  const now = () => performance.now();
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const partAt = (x, y) => {
    const p = stage.pick(x, y);
    return p?.type === 'bear' ? p.part : null;
  };
  const mark = () => (handledAt = now());
  const send = (kind, part, info) => {
    if (bear.touch?.(kind, part, info)) mark();
  };
  // where across his head a stroke is: -1 (screen left) .. 1 (screen right)
  const headDir = (x) => {
    const f = bear.faceScreenPoint?.();
    const r = box.getBoundingClientRect();
    return f && r.width ? clamp((x - f.x) / (r.width * 0.22), -1, 1) : 0;
  };

  // strokes and wiggles need the moves, not a page pan
  box.style.touchAction = 'none';

  const onDown = (e) => {
    if (e.button > 0) return;
    const part = partAt(e.clientX, e.clientY);
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: now(), part, path: 0, lx: e.clientX, ly: e.clientY, sign: 0, flips: 0, stroke: false, hold: false, sent: 0 };
    if (!part) return;
    try {
      box.setPointerCapture(e.pointerId);
    } catch {}
    clearTimeout(holdTimer);
    if (part.startsWith('paw')) {
      holdTimer = setTimeout(() => {
        if (down && down.part === part && down.path < 14) {
          down.hold = true;
          send('hold', part);
        }
      }, 380);
    }
  };

  const onMove = (e) => {
    const d = down;
    if (!d || e.pointerId !== d.id || !d.part) return;
    const dx = e.clientX - d.lx, dy = e.clientY - d.ly;
    d.path += Math.hypot(dx, dy);
    d.lx = e.clientX;
    d.ly = e.clientY;
    // a wiggle: the dominant direction keeps reversing
    const v = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
    if (Math.abs(v) > 2) {
      const s = Math.sign(v);
      if (d.sign && s !== d.sign) d.flips++;
      d.sign = s;
    }
    const t = now();
    if (d.hold) return;
    if ((d.part === 'head' || d.part.startsWith('ear')) && d.path > 14) {
      d.stroke = true;
      if (t - d.sent > 60) {
        d.sent = t;
        send('stroke', d.part, { dir: headDir(e.clientX) });
      }
    } else if (d.part === 'tummy' && d.flips >= 2 && d.path > 24) {
      if (d.flips > (d.tickled || 0)) {
        d.tickled = d.flips;
        send('tickle', 'tummy');
      }
    }
  };

  const onUp = (e) => {
    const d = down;
    if (!d || e.pointerId !== d.id) return;
    down = null;
    clearTimeout(holdTimer);
    if (!d.part) return;
    if (d.hold) {
      send('release', d.part);
      mark();
      return;
    }
    if (d.stroke || d.tickled) {
      mark();
      return;
    }
    if (e.type === 'pointerup' && d.path < 12 && now() - d.t < 400) send('tap', d.part);
  };

  box.addEventListener('pointerdown', onDown);
  box.addEventListener('pointermove', onMove);
  box.addEventListener('pointerup', onUp);
  box.addEventListener('pointercancel', onUp);

  return {
    // true once, for the click that follows a recognised touch
    consumed() {
      const yes = now() - handledAt < 700;
      handledAt = -1e9;
      return yes;
    },
    dispose() {
      clearTimeout(holdTimer);
      box.removeEventListener('pointerdown', onDown);
      box.removeEventListener('pointermove', onMove);
      box.removeEventListener('pointerup', onUp);
      box.removeEventListener('pointercancel', onUp);
    },
  };
}
