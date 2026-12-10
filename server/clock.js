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

// "2026-12-10T09:00" (wall-clock time in tz) -> Date. Handles daylight-saving changes.
export function zonedToDate(local, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(String(local || '').trim());
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 9), +(m[5] || 0));
  let t = guess - offsetMs(new Date(guess), tz);
  t = guess - offsetMs(new Date(t), tz);
  return new Date(t);
}

// Wall-clock string N days after a date's local day, keeping the local time of day.
export function addLocalDays(date, days, tz) {
  const p = parts(date, tz);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  const pad = (n) => String(n).padStart(2, '0');
  return zonedToDate(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(p.hh)}:${pad(p.mm)}`, tz);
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
