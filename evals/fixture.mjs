// A synthetic world for the conversation eval: a FICTIONAL person ("Sam") with fictional friends, job, routines
// and plans, written into a fresh data folder. Nothing here comes from real data. Every date is relative to the
// day the eval runs (in Sam's timezone), so "Emma visits in ten days" stays true whenever it is run.
//
// buildFixture(dir) writes config, memories (with embeddings, one batched call), diary, past chats, a
// calendar, three small ability skills with saved data, taste notes, a planned moment and an open loop.
// It returns `facts` (the dates and numbers the scenarios and the judge refer to) and `profile` (what Sam
// knows about her own life, for the simulated user and the judge).
import fs from 'node:fs';
import path from 'node:path';

export const TZ = 'America/Chicago';
const DAY = 86400_000;

const fmt = (ms, opts) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts }).format(new Date(ms));
const ymd = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const dow = (ms) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(fmt(ms, { weekday: 'short' }));
const human = (dateStr) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${dateStr}T12:00:00Z`));
const monthDay = (dateStr) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' }).format(new Date(`${dateStr}T12:00:00Z`));

// Dates relative to `now`, all as YYYY-MM-DD in Sam's timezone.
export function plan(now = Date.now()) {
  const day = (n) => ymd(now + n * DAY);
  const nextDow = (d, min = 1) => {
    for (let n = min; n < min + 7; n++) if (dow(now + n * DAY) === d) return n;
    return min;
  };
  const fri = nextDow(5);
  const sat = nextDow(6);
  const f = {
    today: day(0),
    todayHuman: human(day(0)),
    tomorrow: day(1),
    tomorrowHuman: human(day(1)),
    vetDay: day(2),
    friday: day(fri),
    priyaBday: day(5),
    emmaStart: day(10),
    emmaEnd: day(13),
    mumSurgery: day(28),
    raceDate: day(40),
    lisbon: day(93),
    lisbonDays: 93,
    nextSaturday: day(sat),
  };
  for (const k of ['vetDay', 'friday', 'priyaBday', 'emmaStart', 'emmaEnd', 'mumSurgery', 'raceDate', 'lisbon', 'nextSaturday']) f[`${k}Human`] = human(f[k]);
  f.priyaBdayMonthDay = monthDay(f.priyaBday);
  // 10K maths: 5 km on the first long run (next Saturday), +10% each week after.
  const weeks = Math.floor((40 - sat) / 7);
  let km = 5;
  let need = 0;
  while (km < 10) {
    km *= 1.1;
    need++;
  }
  f.raceWeeksAvailable = weeks; // long runs after the first one, before race day
  f.raceWeeksNeeded = need; // 8: 5 x 1.1^8 = 10.7 km
  f.raceLongestKm = +(5 * 1.1 ** weeks).toFixed(1);
  f.raceVerdict = weeks >= need ? 'yes, just about' : 'not quite';
  f.offsets = { fri, sat };
  return f;
}

export function profileText(f) {
  return `Sam (she/her), 29, lives in a flat in Minneapolis with her ginger tabby cat Biscuit (4). Today is ${f.todayHuman}.
- Work: UX designer at Bramblewood Studio, a small design agency, about $82k a year. Manager: Dana. Work friend: Jonah (lunch most weeks; lunch with Jonah tomorrow at 12:30). Today at 2 PM she had a design review with Dana.
- Job offer: Northwind Labs, $96k, hybrid with 3 office days a week, 45-minute commute each way (now 15 minutes). She must answer by ${f.fridayHuman}. She loves her team but sees no growth path at Bramblewood. She is torn and planned to talk to Dana first.
- Partner: Alex, who made Ignacious for her: a teddy-bear AI who lives on her phone and computer (an animated bear on her screen) and talks with her out loud. Trip to Lisbon together on ${f.lisbonHuman} (in ${f.lisbonDays} days). She is learning Portuguese for it (daily practice, tracked in the bear's habit tracker: 12-day streak).
- Sister: Emma, 25, lives in Denver, visiting ${f.emmaStartHuman} to ${f.emmaEndHuman}. Emma loves ice skating and ramen.
- Best friend: Priya (met at art school). Priya's birthday is ${f.priyaBdayHuman}. Priya loves pottery and fancy loose-leaf tea. Sam hasn't bought a present yet (ideas so far: a wheel-throwing class voucher or a tea sampler).
- Habits (in the habit tracker): Portuguese practice (12-day streak, done yesterday, not yet logged today) and stretching (streak of 3, last done two days ago).
- Mum: Linda, knee surgery on ${f.mumSurgeryHuman}. Sam is worried about it.
- Running: training for a 10K on ${f.raceDateHuman}; can run 5K comfortably now. Runs Tuesday and Thursday mornings, long run on Saturdays.
- Pottery class Wednesday evenings at Clay Corner studio; she gets nervous about glazing.
- Biscuit's vet checkup: ${f.vetDayHuman} at 4:30 PM at Lakeside Animal Clinic (on her calendar). The bear already planned a good-luck message for 3:45 PM that day.
- Reading goal: 20 books this year, finished 17, reading "The Lantern Keeper".
- Likes: chai lattes, rainy days, crosswords, cooking a big meal on Sundays, sage green. Dislikes: cilantro, horror films. Calls the bear "Iggy" when cheeky.`;
}

function facts(f) {
  return [
    ['people', 4, "Sam's younger sister Emma is 25 and lives in Denver."],
    ['dates', 4, `Emma is visiting Sam from ${f.emmaStartHuman} to ${f.emmaEndHuman}.`],
    ['likes', 2, 'Emma loves ice skating and ramen.'],
    ['people', 4, "Sam's best friend is Priya; they met at art school."],
    ['dates', 4, `Priya's birthday is on ${f.priyaBdayMonthDay}.`],
    ['likes', 2, 'Priya loves pottery and fancy loose-leaf tea.'],
    ['health', 5, `Sam's mum Linda is having knee surgery on ${f.mumSurgeryHuman}.`],
    ['people', 4, "Sam's partner Alex made Ignacious for her."],
    ['plans', 4, `Sam and Alex are going to Lisbon on ${f.lisbonHuman}.`],
    ['people', 2, "Jonah is Sam's work friend; they get lunch together most weeks."],
    ['people', 3, "Dana is Sam's manager at Bramblewood Studio."],
    ['work', 4, 'Sam is a UX designer at Bramblewood Studio, a small design agency, and earns about $82k.'],
    ['work', 4, 'Sam has a job offer from Northwind Labs paying $96k, hybrid with three office days a week.'],
    ['work', 3, 'The Northwind Labs commute would be about 45 minutes each way; her current commute is 15 minutes.'],
    ['dates', 4, `Sam has to answer Northwind Labs by ${f.fridayHuman}.`],
    ['work', 3, 'Sam loves her team at Bramblewood but feels there is no growth path there.'],
    ['home', 4, 'Sam has a ginger tabby cat called Biscuit, who is 4 years old.'],
    ['home', 3, `Biscuit has a vet checkup on ${f.vetDayHuman} at 4:30 PM.`],
    ['home', 3, 'Sam lives in a flat in Minneapolis.'],
    ['likes', 2, 'Sam loves chai lattes.'],
    ['likes', 2, 'Sam loves rainy days and doing the crossword.'],
    ['dislikes', 2, "Sam doesn't like cilantro."],
    ['dislikes', 2, "Sam can't stand horror films."],
    ['likes', 2, 'Sam cooks a big meal every Sunday and likes trying new recipes.'],
    ['plans', 4, `Sam is training for a 10K race on ${f.raceDateHuman}; she can comfortably run 5K now.`],
    ['plans', 3, 'Sam runs on Tuesday and Thursday mornings and does a long run on Saturdays.'],
    ['plans', 3, 'Sam is learning Portuguese for the Lisbon trip and practises every day.'],
    ['plans', 3, 'Sam wants to read 20 books this year and has finished 17.'],
    ['plans', 3, 'Sam takes a pottery class on Wednesday evenings at Clay Corner studio.'],
    ['feelings', 2, 'Sam gets nervous about glazing her pottery because colours come out different after firing.'],
    ['feelings', 3, 'Sam feels stressed about deciding on the Northwind offer.'],
    ['feelings', 4, "Sam is worried about her mum's surgery."],
    ['inside-jokes', 2, "Sam calls Ignacious 'Iggy' when she's being cheeky."],
    ['inside-jokes', 2, 'Sam and Ignacious joke that Biscuit is the real boss of the flat.'],
    ['likes', 2, "Sam's favourite colour is sage green."],
    ['general', 1, "Sam doesn't drink coffee after 2pm."],
  ];
}

const HABITS = `
function localDay(ctx) {
  var m = /(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})/.exec(String(ctx.localTime || ''));
  if (!m) return String(ctx.now || '').slice(0, 10);
  return m[3] + '-' + (m[1].length < 2 ? '0' : '') + m[1] + '-' + (m[2].length < 2 ? '0' : '') + m[2];
}
function dayBefore(d) {
  var t = Date.parse(d + 'T12:00:00Z') - 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
tools.log_habit = function (input, ctx) {
  var name = String(input.habit || '').toLowerCase().trim();
  if (!name) return { ok: false, error: 'Which habit?' };
  ctx.storage.habits = ctx.storage.habits || {};
  var h = ctx.storage.habits[name] || { streak: 0, last: null, total: 0 };
  var today = localDay(ctx);
  if (h.last === today) return { habit: name, streak: h.streak, total: h.total, note: 'Already logged today' };
  h.streak = h.last === dayBefore(today) ? h.streak + 1 : 1;
  h.last = today;
  h.total += 1;
  ctx.storage.habits[name] = h;
  return { habit: name, streak: h.streak, total: h.total };
};
tools.habit_streaks = function (input, ctx) {
  var hs = ctx.storage.habits || {};
  return Object.keys(hs).map(function (k) { return { habit: k, streak: hs[k].streak, lastDone: hs[k].last, total: hs[k].total }; });
};
tools.summary = function (input, ctx) {
  var hs = ctx.storage.habits || {};
  var today = localDay(ctx);
  var parts = Object.keys(hs).map(function (k) {
    var h = hs[k];
    var alive = h.last === today || h.last === dayBefore(today);
    return k + ' ' + (alive ? h.streak + '-day streak' + (h.last === today ? ' (done today)' : ' (not yet today)') : 'streak lapsed');
  });
  return parts.length ? 'Habits: ' + parts.join('; ') : '';
};
`;

const READING = `
tools.add_book = function (input, ctx) {
  var title = String(input.title || '').trim();
  if (!title) return { ok: false, error: 'Which book?' };
  ctx.storage.books = ctx.storage.books || [];
  ctx.storage.books.push({ title: title, author: String(input.author || '').trim(), status: 'to-read' });
  return { added: title, toRead: ctx.storage.books.filter(function (b) { return b.status === 'to-read'; }).length };
};
tools.list_books = function (input, ctx) {
  return { books: ctx.storage.books || [], finishedThisYear: ctx.storage.finishedThisYear || 0, goal: ctx.storage.goal || 20 };
};
tools.finish_book = function (input, ctx) {
  var q = String(input.title || '').toLowerCase();
  var b = (ctx.storage.books || []).filter(function (x) { return x.title.toLowerCase().indexOf(q) >= 0; })[0];
  if (!b) return { ok: false, error: 'Not on the list' };
  b.status = 'done';
  ctx.storage.finishedThisYear = (ctx.storage.finishedThisYear || 0) + 1;
  return { finished: b.title, finishedThisYear: ctx.storage.finishedThisYear };
};
`;

const COUNTDOWN = `
function today(ctx) {
  var m = /(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})/.exec(String(ctx.localTime || ''));
  return m ? Date.UTC(+m[3], +m[1] - 1, +m[2]) : Date.parse(String(ctx.now).slice(0, 10));
}
function daysTo(d, ctx) { return Math.round((Date.parse(d + 'T00:00:00Z') - today(ctx)) / 86400000); }
tools.days_until = function (input, ctx) {
  var q = String(input.query || '').toLowerCase();
  var list = ctx.storage.countdowns || [];
  var c = list.filter(function (x) { return x.name.toLowerCase().indexOf(q) >= 0; })[0];
  if (!c) return { ok: false, error: 'No countdown called ' + q, saved: list.map(function (x) { return x.name; }) };
  return { name: c.name, date: c.date, days: daysTo(c.date, ctx) };
};
tools.list_countdowns = function (input, ctx) {
  return (ctx.storage.countdowns || []).map(function (x) { return { name: x.name, date: x.date, days: daysTo(x.date, ctx) }; }).sort(function (a, b) { return a.days - b.days; });
};
tools.add_countdown = function (input, ctx) {
  ctx.storage.countdowns = ctx.storage.countdowns || [];
  ctx.storage.countdowns.push({ name: String(input.name || 'Something'), date: String(input.date || '') });
  return { added: input.name };
};
`;

function writeSkill(dataDir, { id, name, description, tools, manifestTools, storage, uses, lastUsedDays, now }) {
  const dir = path.join(dataDir, 'skills', id);
  fs.mkdirSync(path.join(dir, 'v1', 'assets'), { recursive: true });
  const at = new Date(now - 20 * DAY).toISOString();
  fs.writeFileSync(
    path.join(dir, 'skill.json'),
    JSON.stringify({ id, name, icon: 'sparkle', description, kind: 'ability', status: 'live', live: 1, versions: [{ n: 1, buildId: 'bfixture', request: description, status: 'approved', createdAt: at, approvedAt: at }], createdAt: at, updatedAt: at, uses, lastUsedAt: new Date(now - lastUsedDays * DAY).toISOString(), madeBy: 'bear' }, null, 2),
  );
  fs.writeFileSync(path.join(dir, 'v1', 'manifest.json'), JSON.stringify({ name, description, kind: 'ability', tools: manifestTools }, null, 2));
  fs.writeFileSync(path.join(dir, 'v1', 'tools.js'), tools);
  fs.writeFileSync(path.join(dir, 'storage.json'), JSON.stringify(storage, null, 2));
}

// Writes the world into dataDir. `embed(texts)` returns one vector per text (null: memories without vectors).
export async function buildFixture(dataDir, { now = Date.now(), embed = null, config = {} } = {}) {
  const f = plan(now);
  fs.mkdirSync(dataDir, { recursive: true });
  const w = (rel, v) => {
    fs.mkdirSync(path.dirname(path.join(dataDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dataDir, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  };
  const iso = (dateStr, hhmm, zoned) => zoned(`${dateStr}T${hhmm}`, TZ).toISOString();
  const { zonedToDate } = await import('../server/clock.js');

  w('config.json', {
    herName: 'Sam',
    creatorName: 'Alex',
    timezone: TZ,
    accent: 'en-GB',
    voice: 'Puck',
    approval: 'her',
    budget: { dailyUsd: 40, perBuildUsd: 0.05 },
    proactive: { morning: false, checkins: false, ideas: false, outfits: false, bedtime: false, morningAt: '08:30' },
    keepAwake: false,
    starters: false,
    selfRepair: false,
    units: 'F',
    calendar: { url: 'https://calendar.invalid/sam-basic.ics', headsUps: true, headsUpMin: 30, followUps: true, morning: true },
    ...config,
  });
  w('secret', 'eval-fixture-secret-not-real');

  // Memories, created over the last two months.
  const list = facts(f);
  let vecs = list.map(() => null);
  if (embed) vecs = await embed(list.map((x) => x[2]));
  w(
    'memory/facts.json',
    list.map(([category, importance, text], i) => ({ id: `m${(i + 10).toString(36)}fx`, text, category, pinned: false, importance, createdAt: new Date(now - (60 - i) * DAY).toISOString(), vec: vecs[i] })),
  );
  const ago = (days, hhmm = '21:30') => iso(ymd(now - days * DAY), hhmm, zonedToDate);
  w('memory/diary.json', [
    { at: ago(4), text: "Sam told me all about her pottery class today. She made a wonky mug and called it characterful, which I think is exactly the right word. Very proud of her." },
    { at: ago(3), text: "We brainstormed birthday ideas for Priya: a voucher for a wheel-throwing class, or a tea sampler from that shop she likes. Sam hasn't decided yet. I'd get both, but I am a bear with no budget." },
    { at: ago(2), text: 'A quiet chat tonight. Sam was tired after a long run in the cold. I prescribed a cuppa and a blanket, and Biscuit apparently agreed.' },
    { at: ago(1), text: "Big talk about the Northwind job offer. More money, a longer commute, and a team she loves. She's going to talk to Dana and decide by Friday. I hope she picks whatever makes her happiest." },
  ]);
  const t = (days, hhmm, role, text) => ({ role, text, at: iso(ymd(now - days * DAY), hhmm, zonedToDate), via: 'voice' });
  w('memory/history.json', [
    t(4, '20:02', 'user', 'Pottery was so fun tonight. My mug is a bit wonky though.'),
    t(4, '20:02', 'bear', 'Wonky is just another word for characterful! Did you get to glaze it?'),
    t(4, '20:03', 'user', "Next week. I'm nervous, the colours always come out different."),
    t(4, '20:03', 'bear', "That's half the magic of the kiln, mind. I bet it'll be lovely."),
    t(3, '20:10', 'user', "I need a birthday present for Priya and I'm stuck."),
    t(3, '20:10', 'bear', 'Ooh, a mission! She loves pottery and fancy tea. A voucher for a wheel-throwing class, or a proper loose-leaf tea sampler?'),
    t(3, '20:11', 'user', 'Both are good. Let me think about it.'),
    t(3, '20:11', 'bear', `Take your time. Her birthday's on ${f.priyaBdayMonthDay}, so there's a little runway.`),
    t(1, '19:30', 'user', 'So I got the offer from Northwind. 96k!'),
    t(1, '19:30', 'bear', "Sam, that's brilliant! How are you feeling about it?"),
    t(1, '19:31', 'user', 'Excited but torn. The commute is 45 minutes and I love my team.'),
    t(1, '19:31', 'bear', "That's a proper tug of war. When do you need to answer?"),
    t(1, '19:32', 'user', "By Friday. I think I'll talk to Dana first."),
    t(1, '19:32', 'bear', 'That sounds wise. Talk to Dana, then we can weigh it up together, if you like.'),
  ]);

  // Her calendar: what calendar.js keeps after reading the feed.
  const ev = [];
  const timed = (dateStr, from, to, title, location) => ev.push({ key: `fx-${ev.length}`, title, ...(location ? { location } : {}), allDay: false, start: iso(dateStr, from, zonedToDate), end: iso(dateStr, to, zonedToDate), recurring: false });
  const allDay = (dateStr, endExcl, title) => ev.push({ key: `fx-${ev.length}`, title, allDay: true, start: iso(dateStr, '00:00', zonedToDate), end: iso(endExcl, '00:00', zonedToDate), date: dateStr, endDate: endExcl, recurring: false });
  timed(f.today, '14:00', '15:00', 'Design review with Dana', 'Bramblewood Studio');
  timed(f.tomorrow, '12:30', '13:30', 'Lunch with Jonah');
  timed(f.vetDay, '16:30', '17:00', 'Vet: Biscuit checkup', 'Lakeside Animal Clinic');
  for (let n = 1; n <= 21; n++) {
    const d = ymd(now + n * DAY);
    const wd = dow(now + n * DAY);
    if (wd === 3) timed(d, '18:30', '20:30', 'Pottery class', 'Clay Corner');
    if (wd === 2 || wd === 4) timed(d, '07:00', '07:45', 'Run');
  }
  allDay(f.friday, ymd(Date.parse(`${f.friday}T12:00:00Z`) + DAY), 'Northwind offer deadline');
  allDay(f.priyaBday, ymd(Date.parse(`${f.priyaBday}T12:00:00Z`) + DAY), "Priya's birthday");
  allDay(f.emmaStart, ymd(Date.parse(`${f.emmaEnd}T12:00:00Z`) + DAY), 'Emma visiting');
  ev.sort((a, b) => a.start.localeCompare(b.start));
  w('calendar.json', { events: ev, fetchedAt: new Date(now).toISOString(), error: null, plans: { headsUps: {}, followUps: {} }, judged: {} });

  writeSkill(dataDir, {
    id: 'habit-tracker',
    name: 'Habit Tracker',
    description: 'Keeps daily habits and their streaks; Ignacious logs them when she says she did one.',
    tools: HABITS,
    manifestTools: [
      { name: 'log_habit', description: 'Log that she did a habit today (e.g. "portuguese", "stretching"). Returns the new streak.', parameters: { type: 'object', properties: { habit: { type: 'string' } }, required: ['habit'] } },
      { name: 'habit_streaks', description: 'Her habits and their current streaks.', parameters: { type: 'object', properties: {} } },
      { name: 'summary', description: 'One short line about her habits, for your own notes.', parameters: { type: 'object', properties: {} } },
    ],
    storage: { habits: { portuguese: { streak: 12, last: ymd(now - DAY), total: 41 }, stretching: { streak: 3, last: ymd(now - 2 * DAY), total: 9 } } },
    uses: 30,
    lastUsedDays: 1,
    now,
  });
  writeSkill(dataDir, {
    id: 'reading-list',
    name: 'Reading List',
    description: 'Her reading list and yearly reading goal.',
    tools: READING,
    manifestTools: [
      { name: 'add_book', description: 'Add a book to her reading list.', parameters: { type: 'object', properties: { title: { type: 'string' }, author: { type: 'string' } }, required: ['title'] } },
      { name: 'list_books', description: 'Her reading list, what she is reading, and how many she finished this year.', parameters: { type: 'object', properties: {} } },
      { name: 'finish_book', description: 'Mark a book as finished.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
    ],
    storage: {
      goal: 20,
      finishedThisYear: 17,
      books: [
        { title: 'The Lantern Keeper', author: 'Ines Calloway', status: 'reading' },
        { title: 'Salt and Starlight', author: 'R. Okafor', status: 'to-read' },
        { title: 'A Small Map of Everything', author: 'June Halloran', status: 'to-read' },
      ],
    },
    uses: 12,
    lastUsedDays: 6,
    now,
  });
  writeSkill(dataDir, {
    id: 'trip-countdown',
    name: 'Countdowns',
    description: 'Countdowns to the days she is looking forward to.',
    tools: COUNTDOWN,
    manifestTools: [
      { name: 'days_until', description: 'How many days until a saved countdown (search by name).', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
      { name: 'list_countdowns', description: 'All her countdowns, soonest first.', parameters: { type: 'object', properties: {} } },
      { name: 'add_countdown', description: 'Save a new countdown.', parameters: { type: 'object', properties: { name: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['name', 'date'] } },
    ],
    storage: { countdowns: [{ name: 'Lisbon with Alex', date: f.lisbon }, { name: '10K race', date: f.raceDate }, { name: "Emma's visit", date: f.emmaStart }] },
    uses: 18,
    lastUsedDays: 2,
    now,
  });

  w('taste.json', {
    events: [],
    notes: [
      { id: 'kfx1', text: 'Prefers calm, untimed games', at: new Date(now - 9 * DAY).toISOString(), n: 2, source: 'learned' },
      { id: 'kfx2', text: 'Likes sage green and cream colours', at: new Date(now - 9 * DAY).toISOString(), n: 2, source: 'learned' },
    ],
    dismissed: [],
    lastDistill: new Date(now - DAY).toISOString(),
    lastEventAt: new Date(now - 2 * DAY).toISOString(),
  });
  w('moments.json', [
    { id: 'tfxvet', kind: 'reminder', text: 'Good luck at the vet with Biscuit! Give her a chin scratch from me.', at: iso(f.vetDay, '15:45', zonedToDate), repeat: null, by: 'bear', status: 'scheduled', createdAt: new Date(now - DAY).toISOString() },
    { id: 'tfxjob', kind: 'checkin', text: "Did you decide about Northwind? I've been thinking about you.", at: iso(f.friday, '18:30', zonedToDate), repeat: null, by: 'follow-up', status: 'scheduled', createdAt: new Date(now - DAY).toISOString() },
  ]);
  w('loops.json', { lastAt: ago(1, '19:32'), loops: [{ about: 'Northwind job decision', when: f.friday, at: iso(f.friday, '18:30', zonedToDate), momentId: 'tfxjob', createdAt: new Date(now - DAY).toISOString() }] });
  w('inbox.json', []);
  const reached = {};
  for (const id of ['first-chat', 'one-week', 'one-month', 'first-skill', 'first-memory']) reached[id] = new Date(now - 30 * DAY).toISOString();
  w('milestones.json', { initialized: true, firstChatAt: new Date(now - 60 * DAY).toISOString(), reached });
  w('bedtime.json', { on: false });
  return { facts: f, profile: profileText(f) };
}
