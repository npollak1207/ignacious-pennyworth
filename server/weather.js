// The real weather where she lives, for the window in his room and a line in his persona.
// Open-Meteo needs no key. Only the place she types (once, to look it up) and then the coordinates are
// sent; nothing else about her leaves the computer. Failures are quiet: the last reading is kept.
import { config, setLocation } from './config.js';
import { dataPath, readJSON, writeJSON, log, clip } from './util.js';

const FILE = dataPath('weather.json');
const EVERY_MS = 20 * 60_000;
const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

let current = null;
let broadcast = () => {};
let timer = null;
let failing = false;
let fetching = null;

// WMO weather codes -> the few kinds the window can draw.
export function weatherKind(code) {
  code = +code;
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95 && code <= 99) return 'storm';
  return 'cloudy';
}

// Words for the persona line ("light snow"), a little more precise than the kind.
const WORDS = {
  0: 'clear sky', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'rain showers', 81: 'rain showers', 82: 'heavy rain showers', 85: 'snow showers', 86: 'heavy snow showers',
  95: 'a thunderstorm', 96: 'a thunderstorm with hail', 99: 'a thunderstorm with hail',
};

export function weather() {
  return current;
}

export function initWeather({ broadcast: b } = {}) {
  broadcast = b || broadcast;
  // Show the last reading right away after a restart, if it is for the same place and not too old.
  const saved = readJSON(FILE, null);
  const loc = config().location;
  if (saved && loc && saved.place === loc.name && saved.units === unitsOf() && Date.now() - Date.parse(saved.updatedAt) < 3 * 3600_000) current = saved;
  clearInterval(timer);
  timer = setInterval(() => refreshWeather().catch(() => {}), EVERY_MS);
  timer.unref?.();
  setTimeout(() => refreshWeather().catch(() => {}), 3000).unref?.();
}

const unitsOf = () => (config().units === 'C' ? 'C' : 'F');

// Fetches now. Called on the timer and right after the place or units change.
export async function refreshWeather() {
  const loc = config().location;
  if (!loc) {
    if (current) {
      current = null;
      writeJSON(FILE, null);
      broadcast('weather', null);
    }
    return null;
  }
  if (fetching) return fetching;
  fetching = (async () => {
    const units = unitsOf();
    const q = new URLSearchParams({
      latitude: String(loc.lat),
      longitude: String(loc.lon),
      current: 'temperature_2m,weather_code,is_day,cloud_cover,precipitation,wind_speed_10m',
      daily: 'sunrise,sunset',
      timezone: 'auto',
      forecast_days: '1',
      temperature_unit: units === 'C' ? 'celsius' : 'fahrenheit',
      wind_speed_unit: units === 'C' ? 'kmh' : 'mph',
    });
    try {
      const r = await fetch(`${FORECAST_URL}?${q}`, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const next = reading(j, { units, place: loc.name });
      if (!next) throw new Error('unexpected answer');
      // The place or units may have changed while this was on its way.
      const now = config().location;
      if (!now || now.lat !== loc.lat || now.lon !== loc.lon || unitsOf() !== units) return current;
      const changed = !current || sig(current) !== sig(next);
      current = next;
      writeJSON(FILE, current);
      if (changed) broadcast('weather', current);
      if (failing) log('weather is back');
      failing = false;
      return current;
    } catch (e) {
      if (!failing) log('weather unavailable (keeping the last reading):', clip(e.message, 120));
      failing = true;
      return current;
    }
  })().finally(() => {
    fetching = null;
  });
  return fetching;
}

const sig = (w) => JSON.stringify({ ...w, updatedAt: undefined });

// Local "YYYY-MM-DDTHH:MM" at the place + its UTC offset -> ISO string.
function isoAt(local, offsetSec) {
  const t = Date.parse(`${local}${local.length <= 16 ? ':00' : ''}Z`);
  return Number.isFinite(t) ? new Date(t - (+offsetSec || 0) * 1000).toISOString() : null;
}

export function reading(j, { units, place }) {
  const c = j?.current;
  if (!c || !Number.isFinite(+c.temperature_2m) || !Number.isFinite(+c.weather_code)) return null;
  const off = j.utc_offset_seconds;
  return {
    kind: weatherKind(c.weather_code),
    code: +c.weather_code,
    temp: Math.round(+c.temperature_2m),
    units,
    isDay: +c.is_day === 1,
    sunrise: j.daily?.sunrise?.[0] ? isoAt(j.daily.sunrise[0], off) : null,
    sunset: j.daily?.sunset?.[0] ? isoAt(j.daily.sunset[0], off) : null,
    place,
    wind: Math.round(+c.wind_speed_10m || 0),
    updatedAt: new Date().toISOString(),
  };
}

// Looks a typed place up. Returns { name: "City, Region", lat, lon } or null when nothing matches.
// Throws if the lookup service can't be reached.
export async function geocode(query) {
  const q = new URLSearchParams({ name: clip(String(query).trim(), 100), count: '1', language: 'en', format: 'json' });
  const r = await fetch(`${GEO_URL}?${q}`, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const hit = (await r.json())?.results?.[0];
  if (!hit || !Number.isFinite(+hit.latitude) || !Number.isFinite(+hit.longitude)) return null;
  const region = hit.admin1 && hit.admin1 !== hit.name ? hit.admin1 : hit.country;
  return { name: [hit.name, region].filter(Boolean).join(', '), lat: +hit.latitude, lon: +hit.longitude };
}

// Settings: a typed place (geocoded), or '' to forget it. Returns { ok } or { ok: false, status, error }.
export async function setPlace(query) {
  const q = String(query ?? '').trim();
  if (!q) {
    setLocation(null);
    refreshWeather().catch(() => {});
    return { ok: true, location: null };
  }
  let loc;
  try {
    loc = await geocode(q);
  } catch (e) {
    log('place lookup failed', clip(e.message, 120));
    return { ok: false, status: 502, error: "I couldn't look that place up just now. Try again in a moment." };
  }
  if (!loc) return { ok: false, status: 400, error: "I couldn't find that place." };
  const prev = config().location;
  setLocation(loc);
  if (!prev || prev.lat !== config().location.lat || prev.lon !== config().location.lon) current = null;
  // Wait a moment for the first reading, so the answer to the settings form already has the weather.
  await Promise.race([refreshWeather().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  return { ok: true, location: { name: config().location.name } };
}

// What the sky is doing (clear, rain, fog…), or '' when there is no recent reading.
export function weatherKindNow() {
  return current && Date.now() - Date.parse(current.updatedAt) < 3 * 3600_000 ? current.kind : '';
}

// One short line for his persona, or '' when there is no reading.
export function weatherLine() {
  const w = current;
  if (!w || Date.now() - Date.parse(w.updatedAt) > 3 * 3600_000) return '';
  const light = w.isDay ? 'daylight' : 'dark out';
  return `Outside where she lives (${w.place}): ${WORDS[w.code] || w.kind}, ${w.temp}°${w.units}, ${light}. Mention the weather only when it fits naturally (a cozy remark when it snows, a reminder of an umbrella if she is heading out); never recite it.`;
}
