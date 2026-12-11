// Small math helpers shared by the 3D bear: springs, easing, keyframe curves and a seeded random source.
// Everything here is allocation-free once constructed, so it can run every frame.

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const smoother = (t) => {
  t = clamp(t, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
export const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1));
export const bell = (t) => Math.sin(Math.PI * clamp(t, 0, 1));
export const DEG = Math.PI / 180;
export const sstep = (a, b, x) => smooth((x - a) / (b - a));

// A window that rises over [a, a+fadeIn], holds, then falls over [b-fadeOut, b] (all in 0..1 action time).
export function win(p, a, b, fadeIn = 0.12, fadeOut = 0.18) {
  if (p <= a || p >= b) return 0;
  return Math.min(smooth((p - a) / fadeIn), smooth((b - p) / fadeOut));
}

// Piecewise curve through keys [[t, v], ...] with smooth (ease in/out) segments: a hand-keyed pose track.
export function keys(p, k) {
  if (p <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) {
    if (p <= k[i][0]) {
      const a = k[i - 1];
      const b = k[i];
      return a[1] + (b[1] - a[1]) * smooth((p - a[0]) / (b[0] - a[0]));
    }
  }
  return k[k.length - 1][1];
}

// Damped spring toward a target. k = stiffness (1/s^2), z = damping ratio (1 = critical, <1 overshoots).
export class Spring {
  constructor(v = 0, k = 120, z = 0.8) {
    this.x = v;
    this.v = 0;
    this.t = v;
    this.k = k;
    this.z = z;
  }
  step(dt) {
    // Semi-implicit Euler in small enough steps to stay stable: a step longer than about 1/w (w = sqrt(k))
    // makes a stiff spring grow instead of settle. (Two half steps were not enough for the eyes, k 1500, at
    // the 1/20 s frames of a background window: they flew off to infinity and vanished.)
    const w = Math.sqrt(this.k);
    const n = Math.max(2, Math.ceil((dt * w) / 0.5));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.k * (this.t - this.x) - 2 * this.z * w * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    // A bad number (NaN, infinity) must not stick for good: settle at the target instead.
    if (!Number.isFinite(this.x) || !Number.isFinite(this.v)) this.set(Number.isFinite(this.t) ? this.t : 0);
    return this.x;
  }
  set(v) {
    this.x = this.t = v;
    this.v = 0;
  }
  kick(dv) {
    this.v += dv;
  }
}

// Seeded random numbers so the procedural model is identical on every load.
export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export const rnd = (a, b) => a + Math.random() * (b - a);

// Value noise in 1D (for idle drift that never repeats exactly).
export function noise1(x, seed = 0) {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n) => {
    const s = Math.sin((n + seed * 101.7) * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = f * f * (3 - 2 * f);
  return (h(i) * (1 - u) + h(i + 1) * u) * 2 - 1;
}
