// Where she is (location.js): her places, reminders when she gets somewhere or leaves, her phone on the home
// Wi-Fi, and when to leave for things in her calendar. The phone's position, the Wi-Fi, Google Places and
// Google Routes are all faked; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

isolate('whereabouts', { config: { ...QUIET_CONFIG, timezone: 'America/Chicago' } });
const loc = await load('server/location.js');
const H = loc.locationHooks;

const MIN = 60_000;
const HOME = { lat: 41.6, lng: -93.6 };
const WORK = { lat: 41.65, lng: -93.7 }; // about 9.6 km away
const FAR = { lat: 41.7, lng: -93.9 };
let clock = Date.parse('2026-03-10T14:00:00Z');
const delivered = [];
H.now = () => clock;
H.deliver = async (n) => void delivered.push(n);
const fetched = [];
// Google Places (addresses) and Google Routes (travel times).
let travelSecs = 40 * 60;
H.fetch = async (url, o) => {
  fetched.push({ url, body: JSON.parse(o.body) });
  if (url.includes('places:searchText')) {
    const q = JSON.parse(o.body).textQuery;
    const at = /work|office/i.test(q) ? WORK : HOME;
    return new Response(JSON.stringify({ places: [{ location: { latitude: at.lat, longitude: at.lng }, formattedAddress: `${q}, Des Moines` }] }), { status: 200 });
  }
  if (url.includes('computeRoutes')) {
    if (/nowhere/i.test(JSON.parse(o.body).destination.address)) return new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404 });
    return new Response(JSON.stringify({ routes: [{ duration: `${travelSecs}s`, distanceMeters: 30000 }] }), { status: 200 });
  }
  throw new Error(`unexpected ${url}`);
};
process.env.GOOGLE_PLACES_KEY = 'test-places-key';

test('places come from an address or from where she is, and need a name', async () => {
  assert.equal((await loc.addPlace({ name: '', address: 'x' })).ok, false);
  const home = await loc.addPlace({ name: 'home', address: '12 Oak St' });
  assert.ok(home.ok);
  assert.equal(home.place.name, 'Home');
  assert.deepEqual([home.place.lat, home.place.lng], [HOME.lat, HOME.lng]);
  assert.equal((await loc.addPlace({ name: 'Gym', here: true })).ok, false, 'not without a recent position');
  // Saving Home again replaces it.
  await loc.addPlace({ name: 'Home', address: '12 Oak Street' });
  assert.equal(loc.locationStatus().places.filter((p) => p.name === 'Home').length, 1);
  await loc.addPlace({ name: 'Work', address: 'the office' });
  assert.equal(loc.findPlace('my house').name, 'Home');
  assert.equal(loc.findPlace('the office').name, 'Work');
  assert.equal(loc.findPlace('job').name, 'Work');
  assert.equal(loc.findPlace('the moon'), null);
});

test('a reminder for getting home goes off once when her phone says she is there, not while sharing is off', async () => {
  const r = loc.addPlaceReminder({ text: 'Call Mum', place: 'home' });
  assert.ok(r.ok);
  assert.match(r.note, /Share where I am/, 'honest that it cannot go off yet');
  assert.equal(loc.addPlaceReminder({ text: 'x', place: 'Narnia' }).ok, false);
  assert.equal(loc.notePosition({ ...HOME, acc: 20 }).ok, false, 'nothing is taken while sharing is off');
  loc.locationSettings({ share: true });
  loc.notePosition({ ...FAR, acc: 30 });
  assert.equal(delivered.length, 0);
  clock += 20 * MIN;
  // A rough first fix (2 km) says nothing about arriving.
  loc.notePosition({ ...HOME, acc: 2000 });
  assert.equal(delivered.length, 0);
  loc.notePosition({ lat: HOME.lat + 0.0005, lng: HOME.lng, acc: 25 }); // 55 m away: inside
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].text, "You're at home: Call Mum");
  clock += 10 * MIN;
  loc.notePosition({ ...HOME, acc: 25 });
  assert.equal(delivered.length, 1, 'once');
  assert.match(loc.whereLine(), /at Home since/);
  assert.equal(loc.locationStatus().reminders.length, 0);
});

test('a reminder made while she is already there waits for the next time she arrives; every_time repeats', async () => {
  delivered.length = 0;
  loc.addPlaceReminder({ text: 'Water the plants', place: 'Home', repeat: true });
  loc.notePosition({ ...HOME, acc: 20 });
  assert.equal(delivered.length, 0, 'she is home already: "when I get home" means next time');
  clock += 5 * MIN;
  loc.notePosition({ ...WORK, acc: 20 });
  clock += 60 * MIN;
  loc.notePosition({ ...HOME, acc: 20 });
  assert.deepEqual(delivered.map((d) => d.text), ["You're at home: Water the plants"]);
  clock += 5 * MIN;
  loc.notePosition({ ...WORK, acc: 20 });
  clock += 60 * MIN;
  loc.notePosition({ ...HOME, acc: 20 });
  assert.equal(delivered.length, 2, 'again the next time');
  const id = loc.locationStatus().reminders[0].id;
  assert.ok(loc.cancelPlaceReminder(id).ok);
});

test('leaving: it goes off when the phone sees her leave, but not when it only finds out hours later', () => {
  delivered.length = 0;
  loc.addPlaceReminder({ text: 'Buy milk', place: 'Work', on: 'leave' });
  clock += 10 * MIN;
  loc.notePosition({ ...WORK, acc: 20 });
  clock += 15 * MIN;
  loc.notePosition({ ...FAR, acc: 20 });
  assert.deepEqual(delivered.map((d) => d.text), ['Leaving Work: Buy milk']);
  loc.addPlaceReminder({ text: 'Lock the office', place: 'Work', on: 'leave' });
  clock += 30 * MIN;
  loc.notePosition({ ...WORK, acc: 20 });
  clock += 5 * 3600_000; // the app was next opened at home, hours later
  loc.notePosition({ ...HOME, acc: 20 });
  assert.equal(delivered.length, 1, 'too late to be useful: it waits for next time');
  assert.equal(loc.locationStatus().reminders.length, 1);
});

test('her phone on the home Wi-Fi: arriving and leaving with the app closed (172.16.x addresses)', async () => {
  delivered.length = 0;
  const macs = { '172.16.0.23': 'aa:bb:cc:dd:ee:01' };
  H.probe = async (ip) => macs[ip] || null;
  H.neighbours = async () => Object.entries(macs).map(([ip, mac]) => ({ ip, mac }));
  // Not linked yet: nothing is checked.
  assert.equal(await loc.wifiTick(), null);
  const home = loc.locationStatus().places.find((p) => p.name === 'Home');
  loc.locationSettings({ wifiPlace: home.id });
  assert.equal(await loc.notePhoneOnLan('8.8.8.8'), null, 'not a home-network address');
  const phone = await loc.notePhoneOnLan('::ffff:172.16.0.23');
  assert.equal(phone.mac, 'aa:bb:cc:dd:ee:01');
  loc.addPlaceReminder({ text: 'Take the bins out', place: 'Home', on: 'leave' });
  loc.addPlaceReminder({ text: 'Feed the cat', place: 'Home' });
  // On the Wi-Fi: she is home (and the arrival reminder was made while she was there: next time).
  let r = await loc.wifiTick();
  assert.equal(r.here, true);
  assert.equal(delivered.length, 0);
  assert.match(loc.whereLine(), /on the Wi-Fi there/);
  // The phone dozes and misses a probe: not gone yet.
  delete macs['172.16.0.23'];
  clock += 6 * MIN;
  r = await loc.wifiTick();
  assert.equal(delivered.length, 0);
  clock += 7 * MIN;
  r = await loc.wifiTick();
  assert.deepEqual(delivered.map((d) => d.text), ['Leaving home: Take the bins out']);
  // Back later, with a new address from the router: found by its hardware address.
  clock += 90 * MIN;
  macs['172.16.0.41'] = 'aa:bb:cc:dd:ee:01';
  r = await loc.wifiTick();
  assert.equal(r.here, true);
  assert.equal(delivered.at(-1).text, "You're at home: Feed the cat");
  assert.equal(loc._test.load().phone.ip, '172.16.0.41');
  // A rough phone position a few streets off while on the Wi-Fi does not move her.
  loc.notePosition({ lat: HOME.lat + 0.002, lng: HOME.lng, acc: 60 });
  assert.equal(loc.locationStatus().at.place, 'Home');
});

test('time to leave: from her calendar, with the travel time now, once, and nothing for online meetings', async () => {
  delivered.length = 0;
  loc.locationSettings({ share: false, wifiPlace: null });
  const start = clock + 100 * MIN;
  H.events = async () => [
    { key: 'e1', title: 'Dentist', location: '500 Grand Ave', start: new Date(start).toISOString(), allDay: false },
    { key: 'e2', title: 'Standup', location: 'https://zoom.us/j/1', start: new Date(start).toISOString(), allDay: false },
    { key: 'e3', title: 'Party', location: 'nowhere at all', start: new Date(start).toISOString(), allDay: false },
  ];
  travelSecs = 40 * 60;
  let sent = await loc.leaveTick();
  assert.equal(sent.length, 0, 'too early to say anything');
  const routes = () => fetched.filter((f) => f.url.includes('computeRoutes'));
  assert.equal(routes().length, 2, 'one travel time for the dentist, one try for the party; none for the online meeting');
  assert.deepEqual(routes()[0].body.origin.location.latLng, { latitude: HOME.lat, longitude: HOME.lng }, 'from home, as nothing newer is known');
  // The failed one is not asked again a few minutes later.
  clock += 3 * MIN;
  await loc.leaveTick();
  assert.equal(routes().length, 2);
  // Traffic got worse: looked at again in the last hour, and it is time to get going.
  travelSecs = 55 * 60;
  clock = start - 64 * MIN;
  sent = await loc.leaveTick();
  assert.equal(routes().length, 4);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Time to get going soon: Dentist is at .*, about 55 minutes away by car from home right now\. Leave by /);
  clock += 10 * MIN;
  assert.equal((await loc.leaveTick()).length, 0, 'once');
  // Off: nothing at all.
  loc.locationSettings({ leaveAlerts: false });
  assert.deepEqual(await loc.leaveTick(), []);
  loc.locationSettings({ leaveAlerts: true });
});

test('turning sharing off forgets where she was; places and reminders can go', () => {
  loc.locationSettings({ share: true });
  loc.notePosition({ ...FAR, acc: 20 });
  assert.ok(loc.herPosition());
  loc.locationSettings({ share: false });
  assert.equal(loc.herPosition(), null);
  assert.equal(loc._test.load().last, null);
  const work = loc.locationStatus().places.find((p) => p.name === 'Work');
  assert.ok(loc.removePlace(work.id).ok);
  assert.ok(!loc.locationStatus().reminders.some((r) => r.place === 'Work'), 'its reminders went with it');
  assert.equal(loc._test.virtual('Microsoft Teams meeting'), true);
  assert.equal(loc._test.virtual('Room 4B, 12 Oak St'), false);
});

test('his tools: save a place, a reminder there, and what is waiting', async () => {
  const s = await loc.runLocationTool('save_place', { name: 'Gym', address: '1 Fit Lane' });
  assert.ok(s.ok);
  const r = await loc.runLocationTool('remind_at_place', { text: 'Stretch', place: 'the gym', on: 'arrive' });
  assert.ok(r.ok);
  const list = await loc.runLocationTool('place_reminders', {});
  assert.ok(list.reminders.some((x) => x.text === 'Stretch' && x.place === 'Gym'));
  assert.ok((await loc.runLocationTool('place_reminders', { cancel: r.id })).ok);
  assert.deepEqual(loc.locationDeclarations().map((d) => d.name), ['save_place', 'remind_at_place', 'place_reminders']);
});
