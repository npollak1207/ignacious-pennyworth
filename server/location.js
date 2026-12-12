// Where she is: for reminders that go off when she gets somewhere ("when I get home, remind me to call Mum"), for
// knowing when she should leave for things in her calendar, and for "near me". Only what she allows, in Settings
// (Where she is):
//   - her phone's position, sent by the app while it is open ("Share where I am"); only the last one is kept,
//     never a trail;
//   - her phone on the Wi-Fi he lives on: the Mac sees it on the home network (its address answers), so he knows
//     she is at that place even with the app closed, if she says which of her places that is.
// Her places (Home, Work, the gym...) are points she sets: where she is now, or an address looked up with Google
// Places. A place reminder goes off when she arrives at or leaves a place. Time to leave: for an event in her
// calendar with an address, the travel time right now from where she is (or from home) by Google Routes, and a
// note when it is time to go.
// Kept in data/location.json, on this computer only.
import { execFile } from 'node:child_process';
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, log, id as newId } from './util.js';
import { deliver, routine } from './moments.js';
import { upcomingEvents } from './calendar.js';

const FILE = () => dataPath('location.json');
const MIN = 60_000;
const FRESH_MS = 45 * MIN; // a position this recent still says where she is
const AWAY_AFTER_MS = 12 * MIN; // her phone not answering this long on the Wi-Fi: she has gone out (phones doze and miss a probe)
const LEAVE_BUFFER_MIN = 5;
const MODES = { DRIVE: 'by car', TRANSIT: 'by bus or train', WALK: 'on foot', BICYCLE: 'by bike' };

export const locationHooks = {
  now: () => Date.now(),
  fetch: (...a) => fetch(...a),
  deliver: (n) => deliver(n),
  // Is a device at this address on the home network right now? Its hardware address, or null.
  probe: (ip) => probeLan(ip),
  // Every device the Mac has seen lately on the home network: [{ ip, mac }].
  neighbours: () => arpTable(),
  events: (from, to) => upcomingEvents(from, to),
};

const blank = () => ({ share: false, wifiPlace: null, travel: 'DRIVE', leaveAlerts: true, places: [], reminders: [], last: null, at: null, phone: null, leave: {} });
function load() {
  const s = { ...blank(), ...readJSON(FILE(), {}) };
  for (const k of ['places', 'reminders']) if (!Array.isArray(s[k])) s[k] = [];
  if (!s.leave || typeof s.leave !== 'object') s.leave = {};
  return s;
}
const save = (s) => writeJSON(FILE(), s);

// ---------- distances and places ----------
export function metres(a, b) {
  const R = 6371e3;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const okCoord = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/^(my|the|our|her)\s+/, '')
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim();
const SAME = { home: ['home', 'house', 'flat', 'apartment', 'place'], work: ['work', 'office', 'job'] };
export function findPlace(name, places = load().places) {
  const n = norm(name);
  if (!n) return null;
  const exact = places.find((p) => norm(p.name) === n);
  if (exact) return exact;
  for (const [canon, words] of Object.entries(SAME)) if (words.includes(n)) return places.find((p) => norm(p.name) === canon) || null;
  return places.find((p) => norm(p.name).includes(n) || n.includes(norm(p.name))) || null;
}
// Which of her places a point is in (the nearest, within its radius and how sure the phone was).
function placeAt(s, pos) {
  let best = null;
  for (const p of s.places) {
    const d = metres(pos, p);
    if (d <= (p.radius || 150) + Math.min(+pos.acc || 0, 200) && (!best || d < best.d)) best = { p, d };
  }
  return best?.p || null;
}

// An address, as a point (Google Places text search).
async function lookUp(address) {
  const key = process.env.GOOGLE_PLACES_KEY || process.env.GOOGLE_MAPS_KEY;
  if (!key) return { error: 'Addresses cannot be looked up on this computer (no Google Places key). She can set the place from where she is instead.' };
  const loc = config().location;
  const r = await locationHooks.fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.location,places.formattedAddress,places.displayName' },
    body: JSON.stringify({ textQuery: clip(address, 200), pageSize: 1, ...(loc ? { locationBias: { circle: { center: { latitude: loc.lat, longitude: loc.lon }, radius: 50000 } } } : {}) }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = await r.json().catch(() => ({}));
  const p = j.places?.[0];
  if (!r.ok || !p?.location) return { error: r.ok ? 'That address was not found.' : 'The address could not be looked up just now.' };
  return { lat: +p.location.latitude, lng: +p.location.longitude, address: clip(p.formattedAddress || address, 160) };
}

export async function addPlace({ name, address, here = false, radius } = {}) {
  const s = load();
  const title = clip(String(name || '').replace(/\s+/g, ' ').trim(), 40);
  if (!title) return { ok: false, error: 'What is the place called (Home, Work, the gym)?' };
  let point;
  if (here) {
    if (!s.last || locationHooks.now() - s.last.at > 10 * MIN) return { ok: false, error: 'I do not know where she is right now: she needs "Share where I am" on in Settings, with the app open.' };
    point = { lat: s.last.lat, lng: s.last.lng, address: '' };
  } else if (String(address || '').trim()) {
    point = await lookUp(address);
    if (point.error) return { ok: false, error: point.error };
  } else return { ok: false, error: 'Give the address, or set it from where she is now.' };
  const nice = title.charAt(0).toUpperCase() + title.slice(1);
  const had = s.places.find((p) => norm(p.name) === norm(nice));
  const place = { id: had?.id || newId('p'), name: nice, lat: +point.lat.toFixed(6), lng: +point.lng.toFixed(6), address: point.address || '', radius: Math.max(60, Math.min(1000, +radius || 150)) };
  s.places = [...s.places.filter((p) => p !== had), place].slice(-20);
  save(s);
  return { ok: true, place };
}
export function removePlace(placeId) {
  const s = load();
  const p = s.places.find((x) => x.id === placeId);
  if (!p) return { ok: false, error: 'No such place.' };
  s.places = s.places.filter((x) => x !== p);
  s.reminders = s.reminders.filter((r) => r.place !== p.id);
  if (s.wifiPlace === p.id) s.wifiPlace = null;
  if (s.at?.place === p.id) s.at = null;
  save(s);
  return { ok: true };
}

// ---------- settings ----------
export function locationSettings(patch = {}) {
  const s = load();
  if (typeof patch.share === 'boolean') {
    s.share = patch.share;
    // Not sharing any more: what was shared goes.
    if (!patch.share) {
      s.last = null;
      if (s.at?.via === 'phone') s.at = null;
    }
  }
  if (typeof patch.leaveAlerts === 'boolean') s.leaveAlerts = patch.leaveAlerts;
  if (MODES[patch.travel]) s.travel = patch.travel;
  if ('wifiPlace' in patch) {
    s.wifiPlace = s.places.some((p) => p.id === patch.wifiPlace) ? patch.wifiPlace : null;
    // What only the Wi-Fi said goes with it.
    if (s.at?.via === 'wifi' && s.at.place !== s.wifiPlace) s.at = null;
  }
  save(s);
  return locationStatus();
}
export function locationStatus() {
  const s = load();
  const now = locationHooks.now();
  const here = s.at && s.places.find((p) => p.id === s.at.place);
  return {
    share: s.share,
    wifiPlace: s.wifiPlace,
    travel: s.travel,
    leaveAlerts: s.leaveAlerts,
    places: s.places,
    reminders: s.reminders.filter((r) => !r.done).map(({ id, text, place, on, repeat }) => ({ id, text, on, repeat: !!repeat, place: s.places.find((p) => p.id === place)?.name || '' })),
    phoneKnown: !!s.phone?.mac,
    at: here ? { place: here.name, since: s.at.since, via: s.at.via } : null,
    lastAt: s.last?.at || null,
    routes: !!(process.env.GOOGLE_MAPS_KEY || process.env.GOOGLE_PLACES_KEY),
    fresh: !!s.last && now - s.last.at < FRESH_MS,
  };
}

// ---------- arriving and leaving ----------
// She is at a place now (or at none): reminders for leaving the old one and arriving at the new one go off.
function moveTo(s, placeId, via, now) {
  const was = s.at?.place || null;
  if (was === placeId) {
    if (s.at) s.at.seen = now;
    return [];
  }
  const fired = [];
  if (was) fired.push(...fire(s, was, 'leave', now, s.at?.seen));
  s.at = placeId ? { place: placeId, since: now, seen: now, via } : null;
  if (placeId) fired.push(...fire(s, placeId, 'arrive', now, now));
  return fired;
}
function fire(s, placeId, on, now, seenAt) {
  const place = s.places.find((p) => p.id === placeId);
  if (!place) return [];
  // Leaving, noticed only much later (the app opened somewhere else hours after): too late to be useful; it waits
  // for next time.
  if (on === 'leave' && seenAt && now - seenAt > 30 * MIN) return [];
  const out = [];
  for (const r of s.reminders) {
    if (r.done || r.place !== placeId) continue;
    // Made while she was already there: "when I get home" means next time.
    if (on === 'leave' && r.waitLeave) delete r.waitLeave;
    if (r.on !== on || r.waitLeave) continue;
    const text = `${on === 'arrive' ? `You're at ${place.name.toLowerCase() === 'home' ? 'home' : place.name}` : `Leaving ${place.name.toLowerCase() === 'home' ? 'home' : place.name}`}: ${r.text}`;
    out.push(text);
    if (!r.repeat) r.done = new Date(now).toISOString();
    locationHooks.deliver({ kind: 'reminder', text }).catch(() => {});
  }
  if (out.length) log('place reminder', on, place.name, out.length);
  return out;
}

// Her phone's position, from the app while it is open.
export function notePosition({ lat, lng, acc } = {}, now = locationHooks.now()) {
  const s = load();
  if (!s.share) return { ok: false, error: 'Sharing where she is is off.' };
  lat = +lat;
  lng = +lng;
  if (!okCoord(lat, lng)) return { ok: false, error: 'Not a position.' };
  const pos = { lat: +lat.toFixed(5), lng: +lng.toFixed(5), acc: Math.round(Math.max(0, Math.min(5000, +acc || 0))), at: now };
  // Too unsure to say she is anywhere (a phone's first rough guess): kept, but no arriving or leaving on it.
  const place = pos.acc <= 500 ? placeAt(s, pos) : undefined;
  s.last = { ...pos, place: place?.id || null };
  let fired = [];
  if (place !== undefined) {
    // On the Wi-Fi place and the phone is still there: the Wi-Fi knows better than a rough position indoors.
    const wifiHolds = s.at?.via === 'wifi' && s.phone?.present && (!place || place.id !== s.at.place) && metres(pos, s.places.find((p) => p.id === s.at.place) || pos) < 400;
    if (!wifiHolds) fired = moveTo(s, place?.id || null, 'phone', now);
  }
  save(s);
  return { ok: true, place: place?.name || null, fired: fired.length };
}

// Where she is, for his context (nothing when he does not know, or it is old).
export function whereLine(now = locationHooks.now()) {
  const s = load();
  const tz = config().timezone;
  const t = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
  const place = s.at && s.places.find((p) => p.id === s.at.place);
  if (place && (s.at.via === 'wifi' ? s.phone?.present : now - (s.at.seen || s.at.since) < 3 * 3600_000))
    return `Where she is: at ${place.name} since ${t(s.at.since)}${s.at.via === 'wifi' ? ' (her phone is on the Wi-Fi there)' : ''}.`;
  if (s.last && now - s.last.at < FRESH_MS) return `Where she is: out, not at any of her saved places (her phone, ${Math.max(1, Math.round((now - s.last.at) / MIN))} min ago).`;
  return '';
}
// Her position, when it is recent (for "near me").
export function herPosition(maxAgeMs = 30 * MIN, now = locationHooks.now()) {
  const s = load();
  return s.last && now - s.last.at < maxAgeMs ? { lat: s.last.lat, lng: s.last.lng } : null;
}

// ---------- her phone on the home Wi-Fi ----------
const LAN = /^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/;
const MAC = /\b([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5})\b/i;
const tidyMac = (m) =>
  m
    .toLowerCase()
    .split(':')
    .map((x) => x.padStart(2, '0'))
    .join(':');
function run(cmd, args, timeout = 4000) {
  return new Promise((resolve) => execFile(cmd, args, { timeout }, (err, out) => resolve(err && !out ? '' : String(out || ''))));
}
async function probeLan(ip) {
  if (process.platform !== 'darwin' || !LAN.test(ip)) return null;
  // A ping makes the Mac ask the network who has this address; a phone answers that even while it dozes.
  await run('/sbin/ping', ['-c', '1', '-t', '1', ip], 3000);
  const m = MAC.exec(await run('/usr/sbin/arp', ['-n', ip]));
  return m ? tidyMac(m[1]) : null;
}
async function arpTable() {
  if (process.platform !== 'darwin') return [];
  const out = await run('/usr/sbin/arp', ['-a', '-n']);
  return out
    .split('\n')
    .map((l) => ({ ip: /\((\d+\.\d+\.\d+\.\d+)\)/.exec(l)?.[1], mac: MAC.exec(l)?.[1] }))
    .filter((x) => x.ip && x.mac && LAN.test(x.ip))
    .map((x) => ({ ip: x.ip, mac: tidyMac(x.mac) }));
}

// Her phone just talked to him over the home network: remember which device on the Wi-Fi it is.
export async function notePhoneOnLan(ip, now = locationHooks.now()) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (!LAN.test(ip)) return null;
  const s = load();
  if (s.phone?.ip === ip && s.phone.mac && now - (s.phone.learned || 0) < 6 * 3600_000) return s.phone;
  const mac = await locationHooks.probe(ip);
  if (!mac) return null;
  const s2 = load();
  s2.phone = { ...(s2.phone?.mac === mac ? s2.phone : {}), ip, mac, learned: now, present: true, seen: now };
  save(s2);
  return s2.phone;
}

// Every couple of minutes: is her phone on the Wi-Fi? Arriving and leaving the place she linked to it.
export async function wifiTick(now = locationHooks.now()) {
  const s0 = load();
  if (!s0.wifiPlace || !s0.phone?.mac) return null;
  let ip = s0.phone.ip;
  let mac = await locationHooks.probe(ip);
  // Its address changed (the router gave it another): look for it by its hardware address.
  if (mac !== s0.phone.mac) {
    const hit = (await locationHooks.neighbours()).find((x) => x.mac === s0.phone.mac);
    if (hit) [ip, mac] = [hit.ip, await locationHooks.probe(hit.ip)];
  }
  const s = load();
  if (!s.phone || s.phone.mac !== s0.phone.mac) return null;
  const here = mac === s.phone.mac;
  s.phone.ip = ip;
  let fired = [];
  if (here) {
    if (s.at?.place !== s.wifiPlace) fired = moveTo(s, s.wifiPlace, 'wifi', now);
    s.phone.present = true;
    s.phone.seen = now;
    Object.assign(s.at, { seen: now, via: 'wifi' });
  } else if (s.phone.present !== false && now - (s.phone.seen || 0) >= AWAY_AFTER_MS) {
    // (missed for a while, not just one probe: phones doze)
    s.phone.present = false;
    if (s.at?.place === s.wifiPlace && s.at.via === 'wifi') fired = moveTo(s, null, 'wifi', now);
  }
  save(s);
  return { here, fired };
}

// ---------- place reminders ----------
export function addPlaceReminder({ text, place, on = 'arrive', repeat = false } = {}) {
  const s = load();
  const words = clip(String(text || '').replace(/\s+/g, ' ').trim(), 300);
  if (!words) return { ok: false, error: 'What should the reminder say?' };
  const p = findPlace(place, s.places);
  if (!p)
    return {
      ok: false,
      error: `"${clip(String(place || ''), 40)}" is not one of her places yet.${s.places.length ? ` Her places: ${s.places.map((x) => x.name).join(', ')}.` : ''} Save it first with save_place (an address, or where she is now).`,
    };
  if (s.reminders.filter((r) => !r.done).length >= 40) return { ok: false, error: 'She has too many place reminders; some need to go first.' };
  const there = s.at?.place === p.id && (s.at.via === 'wifi' ? s.phone?.present : locationHooks.now() - (s.at.seen || s.at.since) < 30 * MIN);
  const r = { id: newId('r'), text: words, place: p.id, on: on === 'leave' ? 'leave' : 'arrive', repeat: !!repeat, made: new Date(locationHooks.now()).toISOString(), ...(there && on !== 'leave' ? { waitLeave: true } : {}) };
  s.reminders.push(r);
  save(s);
  const how = s.wifiPlace === p.id ? 'it goes off even with the app closed (her phone on the Wi-Fi there)' : s.share ? 'it goes off when the app is open on her phone there (it can only know where she is while it is open)' : 'it can only go off once she turns on "Share where I am" in Settings (and has the app open)';
  return { ok: true, id: r.id, place: p.name, on: r.on, note: `Saved: ${how}. Tell her honestly how it works if she seems to expect more.` };
}
export function cancelPlaceReminder(reminderId) {
  const s = load();
  const r = s.reminders.find((x) => x.id === reminderId && !x.done);
  if (!r) return { ok: false, error: 'No such reminder.' };
  s.reminders = s.reminders.filter((x) => x !== r);
  save(s);
  return { ok: true };
}

// ---------- time to leave ----------
const virtual = (where) => !where || /\b(zoom|teams|meet\.google|google meet|webex|skype|facetime|online|virtual|phone|call|https?:)/i.test(where);
// Minutes from a point to an address right now (traffic included when driving), by Google Routes.
export async function travelMinutes({ from, to, mode = 'DRIVE' }) {
  const key = process.env.GOOGLE_MAPS_KEY || process.env.GOOGLE_PLACES_KEY;
  if (!key) return null;
  const r = await locationHooks.fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters' },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
      destination: { address: clip(to, 200) },
      travelMode: MODES[mode] ? mode : 'DRIVE',
      ...(mode === 'DRIVE' ? { routingPreference: 'TRAFFIC_AWARE' } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = await r.json().catch(() => ({}));
  const secs = parseInt(j.routes?.[0]?.duration, 10);
  if (!r.ok || !Number.isFinite(secs)) {
    if (!r.ok) log('travel time failed', r.status, clip(j.error?.message || '', 140));
    return null;
  }
  return { minutes: Math.max(1, Math.round(secs / 60)), metres: +j.routes[0].distanceMeters || 0 };
}
// Where she would leave from: where she is now if that is recent, else the place the Wi-Fi says, else home.
function startPoint(s, now) {
  if (s.last && now - s.last.at < FRESH_MS) return { lat: s.last.lat, lng: s.last.lng, what: 'where she is' };
  const at = s.at && s.places.find((p) => p.id === s.at.place);
  if (at && s.at.via === 'wifi' && s.phone?.present) return { ...at, what: /^home$/i.test(at.name) ? 'home' : at.name };
  const home = findPlace('home', s.places);
  return home ? { ...home, what: 'home' } : null;
}
// Every few minutes: events with an address in the next three hours get a travel time (again nearer the time),
// and a note when it is time to go.
export async function leaveTick(now = locationHooks.now()) {
  const s0 = load();
  if (!s0.leaveAlerts || !(process.env.GOOGLE_MAPS_KEY || process.env.GOOGLE_PLACES_KEY)) return [];
  const events = (await locationHooks.events(now, now + 3 * 3600_000)).filter((e) => !e.allDay && !virtual(e.location) && Date.parse(e.start) > now);
  const sent = [];
  for (const e of events) {
    const s = load();
    const start = Date.parse(e.start);
    const k = `${e.key}|${e.start}`;
    const was = s.leave[k];
    if (was?.sent) continue;
    const from = startPoint(s, now);
    if (!from) continue;
    // A travel time once it is within two hours, and again in the last hour before leaving (traffic changes).
    const due = !was ? start - now < 2 * 3600_000 : !was.redone && was.leaveAt - now < 60 * MIN && now - was.at > 20 * MIN;
    if (due) {
      // (a failed look-up is tried again in half an hour, not every few minutes)
      if (s.tried?.[k] && now - s.tried[k] < 30 * MIN) continue;
      const t = await travelMinutes({ from, to: e.location, mode: s.travel });
      // Not found, or somewhere implausible (a room name matched to another city): nothing to say.
      if (!t || t.minutes > 6 * 60 || t.metres > 400_000) {
        const sf = load();
        sf.tried = { ...(sf.tried || {}), [k]: now };
        save(sf);
        continue;
      }
      const s2 = load();
      s2.leave[k] = { title: e.title, start: e.start, min: t.minutes, at: now, from: from.what, leaveAt: start - (t.minutes + LEAVE_BUFFER_MIN) * MIN, ...(was ? { redone: true } : {}) };
      save(s2);
    }
    const s3 = load();
    const L = s3.leave[k];
    // Close by (a few minutes away), or she is already there: nothing to say.
    if (!L || L.sent || L.min < 6 || now < L.leaveAt - 10 * MIN || now >= start) continue;
    const tz = config().timezone;
    const t = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
    const text =
      now >= L.leaveAt
        ? `Time to go: ${e.title} is at ${t(start)}, about ${L.min} minutes away ${MODES[s3.travel]} from ${L.from} right now.`
        : `Time to get going soon: ${e.title} is at ${t(start)}, about ${L.min} minutes away ${MODES[s3.travel]} from ${L.from} right now. Leave by ${t(L.leaveAt)}.`;
    L.sent = now;
    save(s3);
    locationHooks.deliver({ kind: 'reminder', text }).catch(() => {});
    sent.push(text);
  }
  // Old ones go.
  const s4 = load();
  for (const [k, L] of Object.entries(s4.leave)) if (Date.parse(L.start) < now - 6 * 3600_000) delete s4.leave[k];
  for (const [k, t] of Object.entries(s4.tried || {})) if (now - t > 12 * 3600_000) delete s4.tried[k];
  save(s4);
  return sent;
}

// ---------- his tools ----------
export const LOCATION_TOOLS = new Set(['save_place', 'remind_at_place', 'place_reminders']);
export function locationDeclarations() {
  return [
    {
      name: 'save_place',
      description: 'Save one of her places (Home, Work, the gym, her parents\' house) so reminders can go off when she gets there: from an address, or from where she is right now (here=true, only when she is sharing where she is).',
      parametersJsonSchema: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string', description: 'The address or place name to look up' }, here: { type: 'boolean', description: 'Where she is right now' } }, required: ['name'] },
    },
    {
      name: 'remind_at_place',
      description: 'A reminder that goes off when she arrives at, or leaves, one of her places ("when I get home remind me to...", "when I leave work..."). For a reminder at a time, use schedule_moment instead.',
      parametersJsonSchema: {
        type: 'object',
        properties: { text: { type: 'string', description: 'What to remind her of, short, as she would want to read it' }, place: { type: 'string', description: 'Which of her places' }, on: { type: 'string', enum: ['arrive', 'leave'] }, every_time: { type: 'boolean', description: 'Every time, not just once' } },
        required: ['text', 'place'],
      },
    },
    {
      name: 'place_reminders',
      description: 'Her places and the place reminders waiting; cancel one by id.',
      parametersJsonSchema: { type: 'object', properties: { cancel: { type: 'string', description: 'The id of a reminder to cancel' } } },
    },
  ];
}
export async function runLocationTool(name, args = {}) {
  if (name === 'save_place') {
    const r = await addPlace({ name: args.name, address: args.address, here: !!args.here });
    return r.ok ? { ok: true, place: r.place.name, address: r.place.address || '(where she is now)', note: 'Saved. Mention it in a few words.' } : r;
  }
  if (name === 'remind_at_place') return addPlaceReminder({ text: args.text, place: args.place, on: args.on, repeat: !!args.every_time });
  if (name === 'place_reminders') {
    if (args.cancel) return cancelPlaceReminder(String(args.cancel));
    const st = locationStatus();
    return { ok: true, places: st.places.map((p) => p.name), reminders: st.reminders, sharing: st.share, wifi_place: st.places.find((p) => p.id === st.wifiPlace)?.name || null };
  }
  return { ok: false, error: 'unknown' };
}

// ---------- running ----------
let timers = [];
export function initLocation() {
  for (const t of timers) clearInterval(t);
  const safely = (what, fn) => () => fn().catch((e) => log(`${what} failed`, clip(e.message, 160)));
  timers = [setInterval(safely('checking the Wi-Fi for her phone', () => wifiTick()), 2 * MIN), setInterval(safely('time to leave', () => leaveTick()), 3 * MIN)];
  for (const t of timers) t.unref?.();
  // (a nightly tidy: reminders that went off long ago)
  routine('location-tidy', {
    at: '03:40',
    run: async () => {
      const s = load();
      const old = Date.now() - 30 * 86400_000;
      s.reminders = s.reminders.filter((r) => !r.done || Date.parse(r.done) > old);
      save(s);
    },
  });
}

export const _test = { load, save, moveTo, placeAt, startPoint, virtual, MODES };
