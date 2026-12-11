// How lively he is at a given hour of her day, 0 (fast asleep) to about 1.1 (bright and bouncy). A day has a
// shape like hers: slow to wake, brightest late in the morning, a dip after lunch, a second wind, winding down at
// night. Each day is a little different (a small wobble from the date), and grey, wet weather makes him a bit
// cosier. Used by the app (his face, breathing, idle moments, pastimes) and by the server (how he talks, and how
// his voice sounds). Pure: the same hour, date and weather always give the same answer.

// [hour of the day, energy], in order; in between it goes smoothly from one to the next
const CURVE = [
  [0, 0.25],
  [5, 0.2],
  [7, 0.45],
  [9, 0.85],
  [11, 1],
  [13, 0.9],
  [14.5, 0.65],
  [16.5, 0.9],
  [19, 0.85],
  [21, 0.62],
  [22.5, 0.42],
  [24, 0.25],
];

// hour: 0–24 with fractions (14.5 is half past two); day: any string that names the day ("2026-12-11")
export function energyAt(hour, { day = '', weather = '' } = {}) {
  const h = ((+hour % 24) + 24) % 24;
  let e = CURVE[0][1];
  for (let i = 1; i < CURVE.length; i++) {
    const [h1, e1] = CURVE[i];
    const [h0, e0] = CURVE[i - 1];
    if (h <= h1) {
      const u = (h - h0) / (h1 - h0);
      e = e0 + (e1 - e0) * (u * u * (3 - 2 * u));
      break;
    }
  }
  // some days he is a little brighter, some a little slower (only in the waking hours)
  let seed = 2166136261;
  for (const c of String(day)) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619) >>> 0;
  seed = Math.imul(seed ^ (seed >>> 15), 2246822507) >>> 0;
  const wobble = day ? ((seed % 1000) / 1000 - 0.5) * 0.14 : 0;
  const awake = Math.min(1, Math.max(0, (e - 0.3) / 0.4));
  e += wobble * awake;
  if (/rain|drizzle|fog|mist|overcast|snow|sleet|storm|thunder/i.test(weather)) e -= 0.05;
  else if (/clear|sunny/i.test(weather)) e += 0.03;
  return Math.round(Math.min(1.1, Math.max(0.15, e)) * 100) / 100;
}

// The same, in words (for him to know how he feels, and for his voice).
export function energyWord(e) {
  if (e < 0.32) return 'sleepy';
  if (e < 0.5) return 'drowsy';
  if (e < 0.72) return 'mellow';
  if (e < 0.95) return 'awake';
  return 'bright';
}
