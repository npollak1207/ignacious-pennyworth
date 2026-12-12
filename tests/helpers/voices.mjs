// (for tests/voiceid.test.mjs: made-up voices, so no recording of anyone is needed)
// Synthetic voices: a glottal pulse train (with jitter and vibrato) through three formant resonators, vowels
// changing every 180 ms, with pauses and a little noise.
export function voice({ f0 = 200, scale = 1.15, seconds = 15, seed = 1, tilt = 0.97, noise = 120 } = {}) {
  let r = seed;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  const RATE = 16000;
  const n = RATE * seconds;
  const out = new Int16Array(n);
  const vowels = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [570, 840, 2410], [440, 1020, 2240]];
  const res = (f, bw) => {
    const R = Math.exp((-Math.PI * bw) / RATE);
    return { a1: 2 * R * Math.cos((2 * Math.PI * f) / RATE), a2: -R * R, y1: 0, y2: 0 };
  };
  let filters = vowels[0].map((f) => res(f * scale, 90));
  let phase = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    if (i % Math.floor(RATE * 0.18) === 0) {
      const v = vowels[Math.floor(rnd() * vowels.length)];
      filters = v.map((f, k) => ({ ...res(f * scale, 80 + k * 40), y1: filters[k].y1, y2: filters[k].y2 }));
    }
    const pause = Math.floor(t / 1.7) % 3 === 2 && (t % 1.7) < 0.35;
    const freq = f0 * (1 + 0.04 * Math.sin(2 * Math.PI * 0.7 * t) + 0.03 * Math.sin(2 * Math.PI * 0.23 * t)) * (1 + (rnd() - 0.5) * 0.01);
    phase += freq / RATE;
    let src = 0;
    if (phase >= 1) {
      phase -= 1;
      src = 1;
    }
    let x = pause ? 0 : src * 9000;
    let y = x;
    for (const f of filters) {
      const o = y + f.a1 * f.y1 + f.a2 * f.y2;
      f.y2 = f.y1;
      f.y1 = o;
      y = o * 0.25;
    }
    const s = y - tilt * prev;
    prev = y;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(s + (rnd() - 0.5) * noise)));
  }
  return out;
}
