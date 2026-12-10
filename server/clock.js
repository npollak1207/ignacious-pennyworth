// Time in the bear's home timezone (config.timezone), independent of the computer's own setting.
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function parts(date, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  const hh = +o.hour % 24;
  return { y: +o.year, m: +o.month, d: +o.day, hh, mm: +o.minute, ss: +o.second, dow: DOW.indexOf(o.weekday), date: `${o.year}-${o.month}-${o.day}`, min: hh * 60 + +o.minute };
}

function offsetMs(date, tz) {
  const p = parts(date, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss) - Math.floor(date.getTime() / 1000) * 1000;
}

// "2026-12-10T09:00" (wall-clock time in tz) -> Date. Handles daylight-saving changes: a time that happens
// twice (the autumn night) is the first one; a time that doesn't exist (the hour skipped in spring) moves
// forward by the size of the jump (02:30 -> 03:30), like a wall clock would.
// The returned Date remembers the wall time it was asked for (date.wall), so addLocalDays can keep 02:30 on
// the following days even though that one night it fell at 03:30.
export function zonedToDate(local, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(String(local || '').trim());
  if (!m) return null;
  const want = { y: +m[1], m: +m[2], d: +m[3], hh: +(m[4] || 9), mm: +(m[5] || 0) };
  const guess = Date.UTC(want.y, want.m - 1, want.d, want.hh, want.mm);
  if (!Number.isFinite(guess)) return null;
  // The offsets a day either side cover the one transition that can be near this time.
  const candidates = [...new Set([offsetMs(new Date(guess - 86400000), tz), offsetMs(new Date(guess), tz), offsetMs(new Date(guess + 86400000), tz)])].map((o) => guess - o);
  const exact = candidates.filter((t) => {
    const p = parts(new Date(t), tz);
    return p.y === want.y && p.m === want.m && p.d === want.d && p.hh === want.hh && p.mm === want.mm;
  });
  const t = exact.length ? Math.min(...exact) : Math.max(...candidates);
  const d = new Date(t);
  // Dates roll over like Date.UTC does (Feb 30 -> Mar 2); only a real wall time is remembered.
  if (want.hh < 24 && want.mm < 60) Object.defineProperty(d, 'wall', { value: { hh: want.hh, mm: want.mm } });
  return d;
}

// The date N days after a date's local day, at the same wall-clock time (the one it was made for, if known).
export function addLocalDays(date, days, tz, wall = date.wall) {
  const p = parts(date, tz);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  const pad = (n) => String(n).padStart(2, '0');
  return zonedToDate(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(wall?.hh ?? p.hh)}:${pad(wall?.mm ?? p.mm)}`, tz);
}

export function human(date, tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}

export const minutesOf = (hm) => {
  const [h, m] = String(hm || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

// Whole local days between two YYYY-MM-DD strings.
export function daysBetween(a, b) {
  if (!a || !b) return Infinity;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}
