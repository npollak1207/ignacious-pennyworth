// server/clock.js: wall-clock time in the bear's home timezone, daylight-saving safe.
// Pure functions, no data folder needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonedToDate, addLocalDays, parts, daysBetween, minutesOf, human } from '../server/clock.js';

const TZ = 'America/Chicago';
const iso = (d) => d.toISOString();

test('zonedToDate: 9:00 in Chicago is 15:00Z in winter (CST) and 14:00Z in summer (CDT)', () => {
  assert.equal(iso(zonedToDate('2026-01-15T09:00', TZ)), '2026-01-15T15:00:00.000Z');
  assert.equal(iso(zonedToDate('2026-07-15T09:00', TZ)), '2026-07-15T14:00:00.000Z');
  // the day of the spring change and the day of the autumn change
  assert.equal(iso(zonedToDate('2026-03-08T09:00', TZ)), '2026-03-08T14:00:00.000Z');
  assert.equal(iso(zonedToDate('2026-11-01T09:00', TZ)), '2026-11-01T15:00:00.000Z');
});

test('zonedToDate: other zones, date-only defaults to 09:00, junk gives null', () => {
  assert.equal(iso(zonedToDate('2026-03-08T09:00', 'Asia/Tokyo')), '2026-03-08T00:00:00.000Z');
  assert.equal(iso(zonedToDate('2026-03-29T09:00', 'Europe/London')), '2026-03-29T08:00:00.000Z'); // BST started that night
  assert.equal(iso(zonedToDate('2026-07-15', TZ)), '2026-07-15T14:00:00.000Z');
  assert.equal(iso(zonedToDate('2026-07-15 7:05', TZ)), '2026-07-15T12:05:00.000Z');
  for (const bad of ['tomorrow at 9', '', null, undefined, '15/07/2026']) assert.equal(zonedToDate(bad, TZ), null, String(bad));
});

test('addLocalDays keeps the wall-clock time across the March DST change', () => {
  const sat = zonedToDate('2026-03-07T09:00', TZ); // Saturday, still CST
  assert.equal(iso(sat), '2026-03-07T15:00:00.000Z');
  assert.equal(iso(addLocalDays(sat, 1, TZ)), '2026-03-08T14:00:00.000Z'); // Sunday 09:00 CDT
  assert.equal(iso(addLocalDays(sat, 7, TZ)), '2026-03-14T14:00:00.000Z');
  // and back again in November
  assert.equal(iso(addLocalDays(zonedToDate('2026-10-31T09:00', TZ), 1, TZ)), '2026-11-01T15:00:00.000Z');
  // month and year ends roll over
  assert.equal(iso(addLocalDays(zonedToDate('2026-01-31T09:00', TZ), 1, TZ)), '2026-02-01T15:00:00.000Z');
  assert.equal(iso(addLocalDays(zonedToDate('2026-12-31T23:30', TZ), 1, TZ)), '2027-01-02T05:30:00.000Z');
});

test(
  'addLocalDays: a daily 02:30 reminder keeps 02:30 after the spring-forward night',
  () => {
    const fri = zonedToDate('2026-03-07T02:30', TZ);
    const sun = addLocalDays(fri, 1, TZ); // 02:30 does not exist this night; any nearby instant is acceptable
    const mon = addLocalDays(sun, 1, TZ);
    assert.equal(parts(mon, TZ).hh, 2, `Monday's reminder is at ${parts(mon, TZ).hh}:${parts(mon, TZ).mm} instead of 2:30`);
    assert.equal(parts(mon, TZ).mm, 30);
  },
);

test('parts() gives local fields, weekday and minutes since midnight', () => {
  const p = parts(new Date('2026-12-10T05:30:15Z'), TZ); // 23:30:15 the evening before in Chicago
  assert.deepEqual(p, { y: 2026, m: 12, d: 9, hh: 23, mm: 30, ss: 15, dow: 3, date: '2026-12-09', min: 1410 });
  const midnight = parts(new Date('2026-03-08T06:00:00Z'), TZ);
  assert.equal(midnight.hh, 0, 'midnight is hour 0, never 24');
  assert.equal(midnight.dow, 0);
  assert.equal(parts(new Date('2026-12-10T05:30:15Z'), 'UTC').date, '2026-12-10');
});

test('daysBetween counts whole calendar days', () => {
  assert.equal(daysBetween('2026-03-01', '2026-03-31'), 30);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2026-03-08', '2026-03-07'), -1);
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2, 'a 23-hour DST day still counts as one day');
  assert.equal(daysBetween(undefined, '2026-01-01'), Infinity);
});

test('minutesOf parses HH:MM', () => {
  assert.equal(minutesOf('08:30'), 510);
  assert.equal(minutesOf('23:59'), 1439);
  assert.equal(minutesOf('7'), 420);
  assert.equal(minutesOf(''), 0);
  assert.equal(minutesOf(undefined), 0);
});

test('human() formats in the given zone', () => {
  assert.match(human(new Date('2026-07-15T14:00:00Z'), TZ), /Wed, Jul 15,? 9:00\sAM/);
});
