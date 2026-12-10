// Her calendar: the iCal parser (time zones, all-day events, recurrence with exceptions, cancellations),
// the secret address (never logged, only shown masked), reading it from a local server, heads-ups that
// follow the events, and "how did it go?" follow-ups (judged by a stub here, at most two a day).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { isolate, load, REPO } from './helpers/env.mjs';

const env = isolate('calendar', {
  config: {
    herName: 'Sam',
    timezone: 'America/Chicago',
    budget: { dailyUsd: 1, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
  },
});
const logs = [];
console.log = (...a) => logs.push(a.join(' '));
console.error = (...a) => logs.push(a.join(' '));

const cal = await load('server/calendar.js');
const { setCalendar, config } = await load('server/config.js');
const moments = await load('server/moments.js');
const FIXTURE = fs.readFileSync(path.join(REPO, 'tests', 'fixtures', 'calendar.ics'), 'utf8');

let server;
let body = '';
let hits = 0;
const SECRET = 'private-0123456789abcdef0123456789abcdef';
after(() => {
  server?.close();
  env.cleanup();
});
async function serve() {
  server = http.createServer((req, res) => {
    hits++;
    if (!req.url.includes(SECRET)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/calendar' }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}/calendar/ical/sam%40example.com/${SECRET}/basic.ics`;
}

const byTitle = (list, t) => list.filter((e) => e.title === t);
const parsed = cal.parseIcs(FIXTURE, { from: new Date('2026-10-25T00:00Z'), to: new Date('2027-04-10T00:00Z'), tz: 'America/Chicago' });

test('weekly event in a VTIMEZONE: follows New York daylight time; EXDATE, moved and cancelled instances', () => {
  const sync = parsed.filter((e) => e.key.startsWith('weekly-sync@test')).map((e) => [e.title, e.start]);
  const at = (iso) => sync.find(([, s]) => s.startsWith(iso));
  assert.deepEqual(at('2026-10-27'), ['Team sync', '2026-10-27T13:00:00.000Z'], '09:00 EDT');
  assert.deepEqual(at('2026-11-03'), ['Team sync', '2026-11-03T14:00:00.000Z'], '09:00 EST after the change');
  assert.equal(at('2026-11-10'), undefined, 'EXDATE skipped');
  assert.deepEqual(at('2026-11-17'), ['Team sync (moved)', '2026-11-17T16:00:00.000Z'], 'RECURRENCE-ID override moved to 11:00');
  assert.equal(at('2026-11-24'), undefined, 'a cancelled instance is skipped');
  assert.deepEqual(at('2027-03-16'), ['Team sync', '2027-03-16T13:00:00.000Z'], 'back to EDT in March');
  assert.ok(parsed.every((e) => e.recurring === e.key.includes('|')));
});

test('a TZID with no VTIMEZONE is still read in that zone (London crosses into summer time)', () => {
  const walk = byTitle(parsed, 'Morning walk, with tea').map((e) => e.start);
  assert.equal(walk.length, 5, 'COUNT=5');
  assert.equal(walk[0], '2027-03-26T08:00:00.000Z');
  assert.equal(walk[2], '2027-03-28T07:00:00.000Z', '08:00 BST');
});

test('all-day, single-day, floating, UTC, DURATION and UNTIL; cancelled events are left out', () => {
  const [trip] = byTitle(parsed, 'Trip to the lake');
  assert.equal(trip.allDay, true);
  assert.equal(trip.date, '2026-12-04');
  assert.equal(trip.endDate, '2026-12-07', 'DTEND is exclusive');
  const [party] = byTitle(parsed, 'Holiday party');
  assert.equal(party.endDate, '2026-12-09', 'no DTEND means one day');
  const [dentist] = byTitle(parsed, 'Dentist');
  assert.equal(dentist.start, '2026-12-05T20:30:00.000Z', 'floating time is her local time');
  const [call] = byTitle(parsed, 'Call with the landlord about the lease');
  assert.equal(call.start, '2026-12-03T18:00:00.000Z');
  assert.equal(call.location, 'Phone');
  const pottery = byTitle(parsed, 'Pottery class');
  assert.deepEqual(pottery.map((e) => e.start), ['2026-12-01T01:00:00.000Z', '2026-12-02T01:00:00.000Z'], 'UNTIL is inclusive');
  assert.ok(pottery.every((e) => Date.parse(e.end) - Date.parse(e.start) === 3600_000), 'DURATION PT1H');
  assert.ok(!parsed.some((e) => /cancel/i.test(e.title)));
  assert.throws(() => cal.parseIcs('hello', { from: new Date(), to: new Date(), tz: 'UTC' }));
});

test('the window: only events overlapping it are kept', () => {
  const few = cal.parseIcs(FIXTURE, { from: new Date('2026-12-03T00:00Z'), to: new Date('2026-12-06T00:00Z'), tz: 'America/Chicago' });
  assert.deepEqual([...new Set(few.map((e) => e.title))].sort(), ['Call with the landlord about the lease', 'Dentist', 'Trip to the lake']);
});

test('addresses: https and webcal are accepted, others refused; the mask hides the secret part', () => {
  assert.equal(cal.normalizeUrl('webcal://calendar.example.com/x/basic.ics'), 'https://calendar.example.com/x/basic.ics');
  assert.equal(cal.normalizeUrl('http://calendar.example.com/x.ics'), null, 'plain http only for this computer');
  assert.equal(cal.normalizeUrl('https://user:pw@example.com/x.ics'), null);
  assert.equal(cal.normalizeUrl('not a url'), null);
  const masked = cal.maskUrl(`https://calendar.google.com/calendar/ical/sam%40example.com/${SECRET}/basic.ics`);
  assert.ok(!masked.includes(SECRET.slice(8, 20)) && !masked.includes('sam'), masked);
  assert.match(masked, /^calendar\.google\.com\/.*basic\.ics$/);
});

test('connecting reads it from the address, status is masked, and the address is never logged', async () => {
  const now = Date.now();
  const z = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const ev = (uid, title, startMs, mins = 60) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${z(startMs)}\r\nDTEND:${z(startMs + mins * 60_000)}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\n`;
  body = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\n${ev('a@t', 'Job interview', now + 4 * 3600_000)}${ev('b@t', 'Lunch', now + 6 * 3600_000)}${ev('c@t', 'Old thing', now - 10 * 86400_000)}END:VCALENDAR\r\n`;
  const url = await serve();
  cal.judge.titles = async (items) => items.map((e, i) => ({ n: i + 1, ask: /interview/i.test(e.title), question: /interview/i.test(e.title) ? 'How did the interview go?' : '' }));
  const r = await cal.setCalendarSettings({ url });
  assert.equal(r.ok, true);
  assert.equal(r.status.connected, true);
  assert.equal(r.status.error, null);
  assert.equal(r.status.upcoming, 2, 'the event from ten days ago is outside the window');
  assert.ok(!JSON.stringify(r.status).includes(SECRET), 'the status never contains the secret');
  assert.ok(!JSON.stringify(cal.calendarStatus()).includes(SECRET));
  assert.equal(config().calendar.url, url, 'kept in config.json');
  // heads-ups: one per timed event, 30 minutes before by default
  const hu = moments.upcomingMoments().filter((m) => m.by === 'calendar');
  assert.equal(hu.length, 2);
  assert.ok(hu.some((m) => /Job interview starts in 30 minutes/.test(m.text)));
  // the brain's view
  assert.match(cal.calendarTool({ search: 'interview' }).matches?.[0]?.title || '', /Job interview/);
  // a wrong address is reported without the address
  await cal.setCalendarSettings({ url: url.replace(SECRET, 'private-wrong') });
  const st = cal.calendarStatus();
  assert.match(st.error, /refused \(HTTP 404\)/);
  await cal.setCalendarSettings({ url });
  const all = logs.join('\n');
  assert.ok(!all.includes(SECRET) && !all.includes('private-wrong') && !all.includes(String(server.address().port)), 'no address in the logs');
  assert.ok(hits >= 2);
});

test('heads-ups follow the events: moved, removed, a different lead time, or switched off', async () => {
  const now = Date.now();
  const z = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const ev = (uid, title, startMs) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${z(startMs)}\r\nDTEND:${z(startMs + 3600_000)}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\n`;
  const allDay = (d) => `BEGIN:VEVENT\r\nUID:allday@t\r\nDTSTART;VALUE=DATE:${d.replace(/-/g, '')}\r\nSUMMARY:Day off\r\nEND:VEVENT\r\n`;
  const later = Math.ceil((now + 8 * 3600_000) / 60_000) * 60_000;
  body = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${ev('a@t', 'Job interview', later)}${allDay(new Date(now + 86400_000).toISOString().slice(0, 10))}END:VCALENDAR\r\n`;
  await cal.refreshCalendar();
  const mine = () => moments.upcomingMoments().filter((m) => m.by === 'calendar');
  assert.equal(mine().length, 1, 'the removed lunch lost its heads-up; all-day events get none');
  const first = mine()[0];
  assert.equal(Date.parse(first.at), later - 30 * 60_000);
  // moved by an hour
  body = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${ev('a@t', 'Job interview', later + 3600_000)}END:VCALENDAR\r\n`;
  await cal.refreshCalendar();
  assert.equal(mine().length, 1);
  assert.notEqual(mine()[0].id, first.id);
  assert.equal(Date.parse(mine()[0].at), later + 3600_000 - 30 * 60_000);
  // 60 minutes before instead
  await cal.setCalendarSettings({ headsUpMin: 60 });
  assert.equal(Date.parse(mine()[0].at), later + 3600_000 - 60 * 60_000);
  assert.match(mine()[0].text, /starts in 1 hour/);
  // she cancels the heads-up herself: it is not made again
  moments.cancelMoment(mine()[0].id);
  await cal.refreshCalendar();
  assert.equal(mine().length, 0);
  // switched off
  await cal.setCalendarSettings({ headsUps: false });
  assert.equal(mine().length, 0);
  await cal.setCalendarSettings({ headsUps: true, headsUpMin: 30 });
});

test('follow-ups: only meaningful one-off events, at a waking hour, at most two a day, never twice', async () => {
  const tz = 'America/Chicago';
  // the time after an event ends
  const lateEnd = +new Date('2026-12-10T03:30:00Z'); // 21:30 Chicago
  const t = new Date(cal.followUpTime(lateEnd, tz));
  assert.equal(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(t), '09:30', 'late evening waits for the morning');
  const early = +new Date('2026-12-10T11:00:00Z'); // 05:00 Chicago
  assert.equal(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(cal.followUpTime(early, tz))), '08:00');

  // Tomorrow at 10:00, 12:00, 14:00 and 16:00 her time: four meaningful events, one routine.
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86400_000));
  const { zonedToDate } = await load('server/clock.js');
  const at = (hh) => +zonedToDate(`${day}T${hh}:00`, tz);
  const z = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const ev = (uid, title, startMs, extra = '') => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${z(startMs)}\r\nDTEND:${z(startMs + 3600_000)}\r\nSUMMARY:${title}\r\n${extra}END:VEVENT\r\n`;
  body = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${ev('f1@t', 'Dentist', at('10'))}${ev('f2@t', 'Driving test', at('12'))}${ev('f3@t', 'Piano recital', at('14'))}${ev('f4@t', 'Standup', at('09'), 'RRULE:FREQ=DAILY;COUNT=30\r\n')}${ev('f5@t', 'Focus time', at('16'))}END:VCALENDAR\r\n`;
  let judged = [];
  cal.judge.titles = async (items) => {
    judged = items.map((e) => e.title);
    return items.map((e, i) => ({ n: i + 1, ask: !/focus/i.test(e.title), question: `How did the ${e.title.toLowerCase()} go?` }));
  };
  // Something already planned from a chat: "ask her how the driving test went".
  moments.scheduleMoment({ when: `${day}T15:00`, text: 'Ask how her driving test went', kind: 'checkin', by: 'follow-up' });
  await cal.refreshCalendar();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!judged.includes('Standup'), 'recurring events are never follow-ups');
  const fu = moments.upcomingMoments().filter((m) => m.by === 'calendar-followup');
  assert.deepEqual(fu.map((m) => m.text), ['How did the dentist go?'], 'the driving test was already planned, and two a day is the cap');
  // Judged once per title: refreshing again asks nothing new and plans nothing new.
  judged = [];
  await cal.refreshCalendar();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(judged, []);
  assert.equal(moments.upcomingMoments().filter((m) => m.by === 'calendar-followup').length, 1);
  // Follow-ups switched off: nothing is judged.
  await cal.setCalendarSettings({ followUps: false });
  assert.deepEqual(await cal.followUps(), { planned: 0 });
});

test('today line for his persona, and the calendar tool for a day, a week and a search', () => {
  const tz = config().timezone;
  const line = cal.calendarLine();
  assert.match(line, /^Her calendar (today|is clear today)/);
  const week = cal.calendarTool({ day: 'today', range: 'week' });
  assert.equal(week.ok, true);
  assert.equal(week.days.length, 7);
  assert.ok(tz);
  const found = cal.calendarTool({ search: 'dentist' });
  assert.equal(found.matches.length, 1);
  assert.match(found.matches[0].when, /10:00 AM to 11:00 AM/);
  assert.match(cal.calendarTool({ search: 'zebra' }).note, /Nothing called "zebra"/);
});

test('disconnecting forgets the address and every heads-up', async () => {
  const r = await cal.setCalendarSettings({ url: '' });
  assert.equal(r.status.connected, false);
  assert.equal(config().calendar.url, '');
  assert.equal(moments.upcomingMoments().filter((m) => m.by === 'calendar').length, 0);
  assert.equal(cal.calendarLine(), '');
  setCalendar({ url: '' });
});
