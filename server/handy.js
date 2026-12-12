// Everyday helpers that other assistants have, done the way a teddy bear on her phone can:
// - compose_message: he writes a text, WhatsApp message or email; her own apps send it (she taps send).
// - add_to_calendar: an event ready to save in Google Calendar (or any calendar, as an .ics file).
// - find_places: real places from Google Places (opening hours, ratings, phone, directions), near her home.
// - timer: kitchen timers that count down on her screen and chime (timers.js).
// - play_sound: rain, a fire, waves, a music-box lullaby... made by the app itself (no service, no cost).
// - translator: interpreter mode, for talking with someone in another language.
// Each puts a card on her screen (a media item, so it stays in the conversation) or tells the app what to do.
import { saveMedia, publicItem, historyText } from './media.js';
import { config } from './config.js';
import { clip, log } from './util.js';
import { setTimer, cancelTimer, listTimers } from './timers.js';
import { gcalReady, addCalendarEvent } from './google.js';
import { updateMedia } from './media.js';
import { refreshCalendar } from './calendar.js';
import { herPosition } from './location.js';

const s = (v, n = 400) => clip(String(v ?? '').trim(), n);

// ---------- a message for her to send ----------
export function composeMessage({ to = '', text = '', subject = '', via = 'any' } = {}) {
  const body = s(text, 3000);
  if (!body) return { ok: false, error: 'Write the message itself in text.' };
  const card = { to: s(to, 80), text: body, subject: s(subject, 160), via: ['text', 'whatsapp', 'email'].includes(via) ? via : 'any' };
  const item = saveMedia({ kind: 'message', title: card.to ? `A message to ${card.to}` : 'A message to send', card, line: `[A message he wrote for her to send${card.to ? ` to ${card.to}` : ''}: "${clip(body, 400)}"]` });
  return { item, answer: { ok: true, note: "Ready: her Messages, WhatsApp or email opens with it filled in and she taps send (it is not sent yet, never say it was). She can see the card, so don't describe it or say where it is; confirm in a few natural words, different from how you confirmed anything before, then carry on the conversation like a friend would." } };
}

// ---------- an event for her calendar ----------
const WHEN = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;
function wall(v) {
  const m = WHEN.exec(String(v || '').trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +(h || 0), +(mi || 0)));
  if (Number.isNaN(date.getTime()) || date.getUTCMonth() !== +mo - 1) return null;
  return { date, allDay: h == null };
}
const stamp = (d, allDay) => (allDay ? d.toISOString().slice(0, 10).replace(/-/g, '') : d.toISOString().slice(0, 16).replace(/[-:]/g, '') + '00');
const icsText = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

export function addToCalendar({ title = '', start = '', end = '', minutes, place = '', notes = '' } = {}) {
  const name = s(title, 120);
  const a = wall(start);
  if (!name) return { ok: false, error: 'Give the event a title.' };
  if (!a) return { ok: false, error: 'Give start as YYYY-MM-DDTHH:MM (her local time), or YYYY-MM-DD for an all-day event.' };
  let b = wall(end);
  if (!b || b.date <= a.date) b = { date: new Date(a.date.getTime() + (a.allDay ? 86400_000 : Math.min(24 * 60, Math.max(5, +minutes || 60)) * 60_000)), allDay: a.allDay };
  const tz = config().timezone;
  const dates = `${stamp(a.date, a.allDay)}/${stamp(b.date, a.allDay)}`;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: name, dates, ctz: tz, ...(place ? { location: s(place, 200) } : {}), ...(notes ? { details: s(notes, 1000) } : {}) });
  const google = `https://calendar.google.com/calendar/render?${q}`;
  // An .ics file for any other calendar (with her time zone, so the time is the same wherever it opens).
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//teddy//EN',
    'BEGIN:VEVENT',
    `UID:${Date.now().toString(36)}@teddy`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    a.allDay ? `DTSTART;VALUE=DATE:${stamp(a.date, true)}` : `DTSTART;TZID=${tz}:${stamp(a.date, false)}`,
    a.allDay ? `DTEND;VALUE=DATE:${stamp(b.date, true)}` : `DTEND;TZID=${tz}:${stamp(b.date, false)}`,
    `SUMMARY:${icsText(name)}`,
    ...(place ? [`LOCATION:${icsText(s(place, 200))}`] : []),
    ...(notes ? [`DESCRIPTION:${icsText(s(notes, 1000))}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  // Dates and times the way she writes them (American settings: "Friday, December 11 at 7:00 PM").
  const locale = config().units === 'C' ? 'en-GB' : 'en-US';
  const fmt = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', ...(a.allDay ? {} : { hour: 'numeric', minute: '2-digit' }) });
  const when = a.allDay ? `${fmt.format(a.date)} (all day)` : `${fmt.format(a.date)} to ${new Intl.DateTimeFormat(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(b.date)}`;
  const card = { title: name, when, place: s(place, 200), notes: s(notes, 1000), google };
  const wallOf = (d) => (a.allDay ? d.toISOString().slice(0, 10) : d.toISOString().slice(0, 16));
  const event = { start: wallOf(a.date), end: wallOf(b.date), allDay: a.allDay };
  const item = saveMedia({ kind: 'event', title: name, card, event, line: `[An event he got ready for her calendar: ${name}, ${when}${place ? `, at ${place}` : ''}]` }, [{ name: 'event.ics', mime: 'text/calendar', buf: Buffer.from(ics) }]);
  return { item, answer: { ok: true, when, note: "Ready: one tap opens her calendar with it filled in and she taps Save (it is not saved yet, never say it was). She can see the card, so don't describe it or say where it is; confirm in a few natural words, different from how you confirmed anything before, then carry on the conversation like a friend would." } };
}

// With her Google account connected, the event goes straight into her Google Calendar (the card offers Undo).
export async function addToGoogle(r, { start = '', end = '' } = {}) {
  const ev = r.item.event;
  try {
    const added = await addCalendarEvent({ title: r.item.card.title, start: ev.start, end: ev.end, allDay: ev.allDay, place: r.item.card.place, notes: r.item.card.notes, tz: config().timezone });
    r.item.card.added = { id: added.id, link: added.link };
    r.item.line = r.item.line.replace('An event he got ready for her calendar', 'An event he put in her Google Calendar');
    updateMedia(r.item);
    r.answer = { ok: true, when: r.answer.when, note: "It is in her Google Calendar now (the card has Undo). Confirm in a few natural words, then carry on the conversation." };
    refreshCalendar().catch(() => {});
  } catch (e) {
    log('adding to google calendar failed', e.status || '', clip(e.message, 160));
    r.answer = { ...r.answer, note: `${r.answer.note} (Adding it to her Google Calendar directly did not work just now, so it is the usual card she taps.)` };
  }
}

// ---------- real places (Google Places) ----------
export const placesReady = () => !!process.env.GOOGLE_PLACES_KEY;
const FIELDS = ['id', 'displayName', 'formattedAddress', 'rating', 'userRatingCount', 'currentOpeningHours.openNow', 'currentOpeningHours.weekdayDescriptions', 'nationalPhoneNumber', 'websiteUri', 'googleMapsUri', 'priceLevel', 'primaryTypeDisplayName', 'location'].map((f) => `places.${f}`).join(',');
// In words, so it reads right in any country.
const PRICE = { PRICE_LEVEL_FREE: 'Free', PRICE_LEVEL_INEXPENSIVE: 'Inexpensive', PRICE_LEVEL_MODERATE: 'Moderate', PRICE_LEVEL_EXPENSIVE: 'Expensive', PRICE_LEVEL_VERY_EXPENSIVE: 'Very expensive' };

export async function findPlaces({ query = '', open_now = false } = {}, { fetchImpl = fetch } = {}) {
  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key) return { ok: false, error: 'Place lookups are not set up on this computer. Use Google Search instead.' };
  const q = s(query, 200);
  if (!q) return { ok: false, error: 'Say what kind of place to look for, and where if not near home.' };
  const c = config();
  // Near where she is right now when she shares it (location.js), else near her town.
  const here = herPosition();
  const loc = here ? { lat: here.lat, lon: here.lng } : c.location;
  const body = { textQuery: q, pageSize: 5, languageCode: 'en', ...(open_now ? { openNow: true } : {}), ...(loc ? { locationBias: { circle: { center: { latitude: loc.lat, longitude: loc.lon }, radius: here ? 8000 : 20000 } } } : {}) };
  const res = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELDS },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    log('places failed', res.status, clip(data?.error?.message || '', 160));
    return { ok: false, error: 'The place lookup did not work just now. Try Google Search instead.' };
  }
  // Today's opening hours, in her time zone (weekdayDescriptions run Monday..Sunday).
  const dow = new Intl.DateTimeFormat('en-US', { timeZone: c.timezone, weekday: 'long' }).format(new Date());
  const places = (data.places || []).slice(0, 5).map((p) => {
    const today = (p.currentOpeningHours?.weekdayDescriptions || []).find((l) => l.startsWith(dow)) || '';
    return {
      id: p.id,
      name: s(p.displayName?.text, 100),
      type: s(p.primaryTypeDisplayName?.text, 60),
      address: s(p.formattedAddress, 160),
      rating: p.rating || null,
      ratings: p.userRatingCount || 0,
      price: PRICE[p.priceLevel] || '',
      open: typeof p.currentOpeningHours?.openNow === 'boolean' ? p.currentOpeningHours.openNow : null,
      today: s(today.replace(/^[A-Za-z]+:\s*/, ''), 120),
      phone: s(p.nationalPhoneNumber, 40),
      website: /^https:\/\//.test(p.websiteUri || '') ? p.websiteUri : '',
      maps: /^https:\/\//.test(p.googleMapsUri || '') ? p.googleMapsUri : '',
      // where it is, for the map on her card
      ...(Number.isFinite(p.location?.latitude) && Number.isFinite(p.location?.longitude) ? { lat: +p.location.latitude.toFixed(6), lng: +p.location.longitude.toFixed(6) } : {}),
      directions: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${p.displayName?.text || ''} ${p.formattedAddress || ''}`.trim())}&destination_place_id=${encodeURIComponent(p.id || '')}`,
    };
  });
  if (!places.length) return { ok: true, places: [], note: 'Nothing found. Say so, and ask if she means somewhere else.' };
  const item = saveMedia({ kind: 'places', title: q, card: { query: q, places }, line: `[Places he found for "${q}": ${places.map((p) => `${p.name} (${p.address})`).join('; ')}]` });
  return {
    item,
    answer: {
      ok: true,
      near: loc?.name || null,
      places: places.map(({ name, type, address, rating, ratings, price, open, today, phone }) => ({ name, type, address, rating, ratings, price, open_now: open, hours_today: today, phone })),
      note: 'Her screen shows them with directions and call buttons. Mention the best one or two in a sentence (open or not, rating); do not read addresses or numbers out unless she asks.',
    },
  };
}

// ---------- sounds ----------
export const SOUNDS = ['rain', 'fire', 'waves', 'wind', 'night', 'noise', 'lullaby'];

// ---------- the tools ----------
export const HANDY_TOOLS = new Set(['compose_message', 'add_to_calendar', 'find_places', 'timer', 'play_sound', 'translator']);

export function handyDeclarations(mode = 'live') {
  const d = [
    {
      name: 'compose_message',
      description: "Write a text, WhatsApp message or email for her to send to someone. You can't send anything yourself: this puts it on her screen with buttons that open her own Messages, WhatsApp or email app with it filled in, so she only taps send. Write it as she would, short and natural.",
      parametersJsonSchema: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Who it is for, as she said it (e.g. "Emma")' },
          text: { type: 'string', description: 'The message itself' },
          subject: { type: 'string', description: 'For an email only' },
          via: { type: 'string', enum: ['any', 'text', 'whatsapp', 'email'] },
        },
        required: ['text'],
      },
    },
    {
      name: 'add_to_calendar',
      description: gcalReady()
        ? 'Put an event in her Google Calendar (it is added straight away, and the card on her screen has Undo). Only when she asks for it or clearly agrees. Times are her local time.'
        : "Put an event in her calendar. You can't change her calendar yourself: this shows the event on her screen with a button that opens Google Calendar with it filled in, so she only taps Save. Times are her local time.",
      parametersJsonSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          start: { type: 'string', description: 'YYYY-MM-DDTHH:MM, or YYYY-MM-DD for all day' },
          end: { type: 'string', description: 'Optional, same format' },
          minutes: { type: 'number', description: 'How long, if there is no end (default 60)' },
          place: { type: 'string' },
          notes: { type: 'string' },
        },
        required: ['title', 'start'],
      },
    },
    {
      name: 'timer',
      description: 'Kitchen-style timers: they count down on her screen and chime when done ("10 minutes for the pasta"), and you tell her when one finishes. For a reminder at a time of day, use schedule_moment instead.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['set', 'cancel', 'list'] },
          minutes: { type: 'number' },
          seconds: { type: 'number' },
          label: { type: 'string', description: 'What it is for, a word or two ("pasta")' },
          id: { type: 'string', description: 'For cancel: the timer id (or give its label)' },
        },
        required: ['action'],
      },
    },
    {
      name: 'play_sound',
      description: 'Play gentle sounds on her device, made by the app: rain, a crackling fire, ocean waves, wind, a summer night (crickets), soft noise for sleep or focus, or a music-box lullaby. Good for bedtime, reading or calm. Plays until she stops it, or for the minutes given.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          sound: { type: 'string', enum: SOUNDS },
          minutes: { type: 'number', description: 'Stop after this long (optional)' },
          stop: { type: 'boolean', description: 'Stop whatever is playing' },
        },
      },
    },
    {
      name: 'translator',
      description: 'Interpreter mode, for when she wants to talk with someone who speaks another language: after this, whatever is said in her language you say in theirs, and whatever is said in theirs you say in hers, out loud, nothing added, until she says stop (then call it with stop).',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          language: { type: 'string', description: "The other person's language" },
          stop: { type: 'boolean' },
        },
      },
    },
  ];
  if (placesReady()) {
    d.push({
      name: 'find_places',
      description: 'Look up real places with an address: cafes, restaurants, shops, chemists, vets, garages... Gives opening hours (open now?), ratings, phone numbers and directions, near her home unless she names another area. Use it instead of Google Search for "where", "is it open", "near me" questions.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What and where, e.g. "Italian restaurant", "pharmacy near Union Station"' },
          open_now: { type: 'boolean', description: 'Only places open right now' },
        },
        required: ['query'],
      },
    });
  }
  return d;
}

// Runs one of these tools. Cards go to her screen (and into the conversation) through fx.
export async function runHandyTool(name, args = {}, fx = () => {}) {
  let r;
  if (name === 'compose_message') r = composeMessage(args);
  else if (name === 'add_to_calendar') {
    r = addToCalendar(args);
    if (r.item && gcalReady()) await addToGoogle(r, args);
  }
  else if (name === 'find_places') r = await findPlaces(args);
  else if (name === 'timer') {
    if (args.action === 'set') return setTimer(args);
    if (args.action === 'cancel') return cancelTimer(args);
    return listTimers();
  } else if (name === 'play_sound') {
    if (args.stop || !args.sound) {
      fx({ type: 'sound', stop: true });
      return { ok: true, stopped: true };
    }
    if (!SOUNDS.includes(args.sound)) return { ok: false, error: `Sounds: ${SOUNDS.join(', ')}.` };
    const minutes = Math.max(0, Math.min(600, +args.minutes || 0));
    fx({ type: 'sound', sound: args.sound, minutes });
    return { ok: true, playing: args.sound, ...(minutes ? { minutes } : {}), note: 'It is playing on her device; she can stop it with the button on screen or by asking you. Keep talking softly over it if you talk.' };
  } else if (name === 'translator') {
    if (args.stop) {
      fx({ type: 'translator', on: false });
      return { ok: true, note: 'Interpreter mode is off. You are yourself again: talk to her normally.' };
    }
    const lang = s(args.language, 40);
    if (!lang) return { ok: false, error: "Which language does the other person speak? Ask her." };
    const her = /^en/i.test(config().accent || 'en') ? 'English' : 'her language';
    fx({ type: 'translator', on: true, language: lang });
    return {
      ok: true,
      note: `Interpreter mode is on (${her} and ${lang}). From now on, act only as an interpreter: when you hear ${her}, say exactly that in ${lang}; when you hear ${lang}, say exactly that in ${her}. First person, the same meaning and tone, nothing added, no comments, no greetings of your own. If you did not catch something, ask in that same language. Start by telling her, in one short sentence, that you are ready and she can start. Stay in this mode until she says stop or tells you to stop translating; then call translator with stop.`,
    };
  } else return { ok: false, error: 'unknown' };
  if (r.item) fx({ type: 'media', item: publicItem(r.item), text: historyText(r.item) });
  return r.answer || { ok: false, error: r.error || "That didn't work this time. Tell her briefly." };
}
