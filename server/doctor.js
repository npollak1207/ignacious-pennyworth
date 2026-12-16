// Self-repair and self-improvement.
// - Errors from her side (an app throwing in its frame, with line and stack; an ability failing in
//   conversation or on a schedule) are collected per skill version. When a live version keeps failing, the
//   bear repairs it on his own: first a quick patch from the fast model, fully tested; if that does not
//   work, a full workshop build. Apps she uses a lot are repaired sooner. Lessons from earlier fixes go
//   into the repair, and the root cause of a successful one goes into the lessons notebook. Like every
//   build, the fix waits for her approval before it replaces anything.
// - Once a week he looks at how his skills are used and suggests one improvement or new idea. He only
//   suggests: nothing is built until she says yes.
import { dataPath, readJSON, writeJSON, clip, log, today } from './util.js';
import { config } from './config.js';
import * as skills from './skills.js';
import { startBuild, onBuildEvent } from './builder.js';
import { spendToday, quickText } from './gemini.js';
import { history, metHer } from './memory.js';
import { deliver, routine, setChannel, inbox } from './moments.js';
import { tasteBrief } from './taste.js';
import { relevantLessons, addLesson } from './lessons.js';
import { quickFix } from './quick.js';
import { canOffer, recordOffer, ideaKey, wasDeclined } from './offers.js';
import { ideaMaterial } from './gaps.js';

const FILE = dataPath('doctor.json');
const NOISE = /ResizeObserver loop|Script error\.?$|AbortError|The play\(\) request was interrupted|NotAllowedError|user gesture|NetworkError when attempting|Load failed$|needs her OK first|has not allowed|asked enough questions|spoken enough|enough notices|enough memories|The bear did not answer/i;

const st = () => readJSON(FILE, { skills: {}, repairsByDay: {} });

export function reportError(sid, version, message, where = 'app') {
  const s = skills.getSkill(sid);
  const msg = clip(String(message || '').replace(/\s+/g, ' ').trim(), 300);
  const first = msg.split(/ \s*at /)[0];
  if (!s || !msg || NOISE.test(msg)) return { ok: true, ignored: true };
  version = +version || s.live || s.pending;
  const d = st();
  const rec = (d.skills[sid] ||= {});
  if (rec.version !== version) Object.assign(rec, { version, errors: [] });
  rec.errors ||= [];
  // The same error with a different stack is the same error.
  let e = rec.errors.find((x) => x.msg === msg || x.msg.split(/ \s*at /)[0] === first);
  if (!e) rec.errors.push((e = { msg, where, count: 0, first: new Date().toISOString() }));
  e.count++;
  e.last = new Date().toISOString();
  rec.errors = rec.errors.slice(-12);
  writeJSON(FILE, d);
  setTimeout(() => maybeRepair(sid).catch((err) => log('self-repair check failed', err.message)), 1500);
  return { ok: true };
}

// How many errors it takes before he repairs on his own: fewer for an app she uses a lot (she is the one
// hitting it), more for one she rarely opens (it may be a one-off).
export function repairThreshold(s) {
  const uses = s?.uses || 0;
  return uses >= 20 ? 2 : uses >= 5 ? 3 : 4;
}

export function doctorStatus() {
  const d = st();
  return Object.entries(d.skills).map(([sid, r]) => ({ skill: sid, version: r.version, errors: (r.errors || []).length, repairing: r.repairBuild || null, lastRepairAt: r.lastRepairAt || null }));
}

async function maybeRepair(sid) {
  const c = config();
  if (c.selfRepair === false) return;
  const s = skills.getSkill(sid);
  if (!s || s.building) return;
  const d = st();
  const rec = d.skills[sid];
  // Only a live version she actually uses gets repaired on its own; a version waiting for approval
  // is still her call (she can ask for a change).
  if (!rec || rec.version !== s.live || s.pending) return;
  const total = (rec.errors || []).reduce((n, e) => n + e.count, 0);
  const repeated = (rec.errors || []).some((e) => e.count >= 3);
  if (total < repairThreshold(s) && !repeated) return;
  if (rec.repairing && Date.now() - Date.parse(rec.repairing) < 10 * 60_000) return;
  if (rec.lastRepairAt && Date.now() - Date.parse(rec.lastRepairAt) < 24 * 3600_000) return;
  const day = today(c.timezone);
  if ((d.repairsByDay[day] || 0) >= 2) return;
  const spend = spendToday();
  if (spend.sleepy || spend.usd + c.budget.perBuildUsd > c.budget.dailyUsd) return;

  const list = rec.errors.map((e) => `- (${e.where}, seen ${e.count}x) ${e.msg}`).join('\n');
  const lessons = relevantLessons({ kind: s.kind, text: list, limit: 4 });
  const request = `Self-repair: while ${c.herName} was using this skill (she has opened it ${s.uses || 0} times), these errors happened:\n${list}\n${lessons.length ? `Lessons from earlier fixes:\n${lessons.map((l) => `- ${l.text}`).join('\n')}\n` : ''}\nFind the cause and fix it so it can't happen again (guard against missing or old saved data too). Keep everything else exactly as it is: same look, same features, same saved data format.`;
  // First try: a small tested patch from the fast model (seconds, a cent or two).
  rec.repairing = new Date().toISOString();
  writeJSON(FILE, d);
  let quick = null;
  try {
    quick = await quickFix({ skillId: sid, request });
  } catch (e) {
    log('quick repair failed', sid, e.message);
  }
  const d2 = st();
  const rec2 = (d2.skills[sid] ||= rec);
  delete rec2.repairing;
  if (quick?.ok) {
    rec2.lastRepairAt = new Date().toISOString();
    rec2.quickRepairs = (rec2.quickRepairs || 0) + 1;
    d2.repairsByDay = { [day]: (d2.repairsByDay[day] || 0) + 1 };
    writeJSON(FILE, d2);
    for (const l of quick.lessons || []) addLesson(l, { source: 'repair', skill: sid });
    log('quick self-repair', sid, `v${quick.version}`, quick.rootCause || '');
    deliver({
      kind: 'repair',
      text: `I noticed ${s.name} was hiccuping, so I fixed it in my workshop. Want to try the new version?`,
      action: { type: 'open_skill', skillId: sid, version: quick.version },
      voiceNote: `(It is version ${quick.version} of skill ${sid}, waiting for her approval; offer to open it with open_skill. What was wrong: ${clip(quick.rootCause || quick.say, 200)})`,
    });
    return;
  }
  writeJSON(FILE, d2);
  try {
    const r = startBuild({ request, skillId: sid, origin: 'repair' });
    rec2.lastRepairAt = new Date().toISOString();
    rec2.repairBuild = r.buildId;
    d2.repairsByDay = { [day]: (d2.repairsByDay[day] || 0) + 1 };
    writeJSON(FILE, d2);
    log('self-repair started', sid, r.buildId);
  } catch (e) {
    log('self-repair could not start', sid, e.message);
  }
}

export function initDoctor() {
  setChannel('reportError', reportError);
  onBuildEvent((ev) => {
    if (ev.type !== 'done' || ev.origin !== 'repair') return;
    const d = st();
    const rec = d.skills[ev.skill];
    if (rec) {
      delete rec.repairBuild;
      writeJSON(FILE, d);
    }
    if (ev.ok) {
      deliver({
        kind: 'repair',
        text: `I noticed ${ev.name} was hiccuping, so I fixed it in my workshop. Want to try the new version?`,
        action: { type: 'open_skill', skillId: ev.skill, version: ev.version },
        voiceNote: `(It is version ${ev.version} of skill ${ev.skill}, waiting for her approval; offer to open it with open_skill.)`,
      });
    }
  });
  // On start, retry anything that piled up while a build was running.
  setTimeout(() => {
    for (const sid of Object.keys(st().skills)) maybeRepair(sid).catch((e) => log('self-repair check failed', e.message));
  }, 20_000);
}

// ---------- weekly ideas ----------
routine('weekly-ideas', {
  at: '17:00',
  windowMin: 180,
  retry: true,
  everyDays: 7,
  days: [0], // Sundays
  // At most one proactive offer a week across everything (offers.js).
  enabled: () => config().proactive?.ideas !== false && !spendToday().sleepy && canOffer() && metHer(),
  run: async () => {
    const c = config();
    const list = skills.listSkills().filter((s) => s.live || s.pending);
    const usage = list.map((s) => `- ${s.name} [${s.id}]: ${s.description} (used ${s.uses || 0} times${s.lastUsedAt ? `, last ${s.lastUsedAt.slice(0, 10)}` : ', never'})`).join('\n');
    const talk = history()
      .slice(-60)
      .map((t) => `${t.role === 'user' ? c.herName : 'Bear'}: ${clip(t.text, 160)}`)
      .join('\n');
    const declined = inbox()
      .filter((x) => x.kind === 'idea' && x.declined)
      .slice(-5)
      .map((x) => `- ${clip(x.text, 200)}`)
      .join('\n');
    const raw = await quickText({
      kind: 'ideas',
      prompt: `You are ${c.bearName}, a teddy bear who can build small apps and abilities for ${c.herName}.
Your skills and how much she uses them:\n${usage || '- none yet'}
Recent conversation:\n${talk || '(none)'}
${tasteBrief('What you have learned about her taste from how she reacted to things you made (follow it)')}
Ideas she said no to recently:\n${declined || '- none'}
${ideaMaterial()}

Suggest ONE thing to make for her this week: either an improvement to a skill she uses (skill_id set) or a brand new small skill that fits what she talks about. It must be genuinely useful or delightful, small enough to build in a few minutes, and must not need the internet or accounts. Don't offer again something she already said no to. Plain words only, no emoji.
Answer with JSON only: {"say": "one or two warm spoken sentences offering it, ending with a question", "request": "a detailed build request", "skill_id": "existing id or empty"}`,
      maxOutputTokens: 3000,
      json: true,
    });
    let idea;
    try {
      idea = JSON.parse(String(raw).replace(/^```(?:json)?|```$/g, '').trim());
    } catch {
      return;
    }
    if (!idea?.say || !idea?.request) return;
    const sid = idea.skill_id && skills.getSkill(idea.skill_id) ? idea.skill_id : null;
    const offerKey = ideaKey(idea.request);
    if (wasDeclined(offerKey) || wasDeclined(idea.say) || !recordOffer({ kind: 'weekly-idea', key: offerKey, text: clip(idea.say, 400) }).ok) return;
    await deliver({
      kind: 'idea',
      text: clip(idea.say, 400),
      action: { type: 'suggest', request: clip(idea.request, 1500), skillId: sid, offerKey },
      voiceNote: `(If she says yes, call ${sid ? `change_skill with skill_id ${sid}` : 'build_skill'} with this request: ${clip(idea.request, 600)})`,
    });
  },
});
