// Apps improve from how she actually uses them. The frame bridge records anonymous interaction signals per
// visit (frame.js): screens seen, controls tapped, taps on things that do nothing ("dead"), controls that do
// nothing visible ("inert"), quick repeated taps, flows she starts typing into and leaves without saving,
// errors, and the time a visit took. Controls are described by tag, id and class only (digits blurred), never
// by their text, and nothing she types or has saved is ever read; this module checks every descriptor again
// and drops anything that could be content. Counts are kept per day for 60 days in data/signals.json.
// Now and then (at most one proactive offer a week across everything, through the shared limiter in offers.js)
// the counts become one concrete improvement proposal ("she never opens Stats; she taps the date twice, so
// make it a button"), which goes through his normal suggestion path; and whenever she asks "how could you
// improve X?" the improve_ideas tool answers from the same counts.
import { dataPath, readJSON, writeJSON, today, clip, log, noEmoji } from './util.js';
import { config } from './config.js';
import { getSkill, listSkills, readFiles } from './skills.js';
import { generate, models, parseJSONLoose } from './workshop-ai.js';
import { canOffer, recordOffer, recordAnswer, wasDeclined } from './offers.js';
import { routine, deliver, inbox } from './moments.js';
import { spendToday } from './gemini.js';

const FILE = dataPath('signals.json');
const DAYS_KEPT = 60;
// tag, optional #id, optional [data-attr], optional .class: lowercase letters, # (blurred digits), _ and -.
const DESC = /^[a-z][a-z0-9]{0,15}(#[a-z#_-]{1,24})?(\[[a-z#_-]{1,24}\])?(\.[a-z#_-]{1,24})?$/;
const SCREEN = /^(tab:\d{1,2}|((tab|dialog):)?[a-z#_.\[\]-]{1,48})$/;
const KINDS = ['taps', 'dead', 'inert', 'repeat', 'screens'];

const load = () => readJSON(FILE, { skills: {} });

// Keeps only well-formed descriptors and small whole numbers. Anything else (text, values, long strings) is
// dropped, so even a misbehaving frame cannot make this store what she typed.
export function sanitizeSignals(raw) {
  const out = { taps: {}, dead: {}, inert: {}, repeat: {}, screens: {}, flows: {}, errors: 0 };
  if (!raw || typeof raw !== 'object') return out;
  const n = (x, max = 500) => (Number.isFinite(+x) ? Math.max(0, Math.min(max, Math.floor(+x))) : 0);
  for (const k of KINDS) {
    const src = raw[k] && typeof raw[k] === 'object' ? raw[k] : {};
    for (const [key, v] of Object.entries(src).slice(0, 60)) {
      if (!(k === 'screens' ? SCREEN : DESC).test(key)) continue;
      const c = n(v);
      if (c) out[k][key] = k === 'screens' ? 1 : c;
    }
  }
  const flows = raw.flows && typeof raw.flows === 'object' ? raw.flows : {};
  for (const [key, v] of Object.entries(flows).slice(0, 30)) {
    if (!DESC.test(key) || !v || typeof v !== 'object') continue;
    const s = n(v.s, 100);
    if (s) out.flows[key] = { s, c: Math.min(s, n(v.c, 100)) };
  }
  out.errors = n(raw.errors, 100);
  return out;
}

// One visit: { ms, signals } from the app when she closes a skill.
export function recordVisit(sid, { ms, signals, version } = {}) {
  const s = getSkill(sid);
  if (!s) return { ok: false, error: 'no such skill' };
  const sig = sanitizeSignals(signals);
  const d = load();
  const day = today(config().timezone);
  const rec = (d.skills[sid] ||= { days: {} });
  const b = (rec.days[day] ||= { visits: 0, ms: 0, taps: {}, dead: {}, inert: {}, repeat: {}, screens: {}, flows: {}, errors: 0 });
  b.visits++;
  b.ms += Number.isFinite(+ms) ? Math.max(0, Math.min(6 * 3600_000, Math.round(+ms))) : 0;
  for (const k of KINDS) for (const [key, c] of Object.entries(sig[k])) if (Object.keys(b[k]).length < 120 || key in b[k]) b[k][key] = (b[k][key] || 0) + c;
  for (const [key, f] of Object.entries(sig.flows)) {
    const t = (b.flows[key] ||= { s: 0, c: 0 });
    t.s += f.s;
    t.c += f.c;
  }
  b.errors += sig.errors;
  if (version) rec.version = +version || rec.version;
  const keys = Object.keys(rec.days).sort();
  while (keys.length > DAYS_KEPT) delete rec.days[keys.shift()];
  writeJSON(FILE, d);
  return { ok: true };
}

// Everything recorded for a skill over the last `days` days, added up.
export function summary(sid, { days = 28 } = {}) {
  const rec = load().skills[sid];
  const out = { visits: 0, ms: 0, taps: {}, dead: {}, inert: {}, repeat: {}, screens: {}, flows: {}, errors: 0, days: 0 };
  if (!rec) return out;
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  for (const [day, b] of Object.entries(rec.days)) {
    if (day < since) continue;
    out.days++;
    out.visits += b.visits;
    out.ms += b.ms;
    out.errors += b.errors;
    for (const k of KINDS) for (const [key, c] of Object.entries(b[k] || {})) out[k][key] = (out[k][key] || 0) + c;
    for (const [key, f] of Object.entries(b.flows || {})) {
      const t = (out.flows[key] ||= { s: 0, c: 0 });
      t.s += f.s;
      t.c += f.c;
    }
  }
  out.avgSec = out.visits ? Math.round(out.ms / out.visits / 1000) : 0;
  return out;
}

// The screens an app has, from its code (data-screen="...", tabs with ids): what she could open.
export function screensInCode(ui) {
  const s = String(ui || '');
  const blur = (x) => String(x || '').toLowerCase().replace(/[0-9a-f]{8,}|\d+/g, '#').replace(/[^a-z#_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  const names = new Set();
  for (const m of s.matchAll(/data-screen\s*=\s*["']([^"'$<>{}]+)["']/gi)) names.add(blur(m[1]));
  return [...names].filter(Boolean);
}

const pretty = (d) => d.replace(/^([a-z0-9]+)/, '$1').replace(/#/g, ' #').replace(/\[/g, ' [').replace(/\./g, ' .').trim();

// Concrete observations from the counts, strongest first. Deterministic: no model involved.
export function observations(sum, ui = '') {
  const obs = [];
  if (sum.visits < 3) return obs;
  const v = sum.visits;
  const all = screensInCode(ui);
  for (const sc of all) {
    if (!(sum.screens[sc] > 0)) obs.push({ kind: 'unseen-screen', key: `screen:${sc}`, score: 3 + Math.min(3, v / 4), text: `In ${v} visits she has never opened the "${sc}" screen.` });
    else if (sum.screens[sc] / v < 0.1 && v >= 8) obs.push({ kind: 'rare-screen', key: `screen:${sc}`, score: 1.5, text: `She opened the "${sc}" screen in only ${sum.screens[sc]} of ${v} visits.` });
  }
  for (const [d, c] of Object.entries(sum.dead)) if (c >= 3) obs.push({ kind: 'dead-tap', key: `dead:${d}`, score: 2 + Math.min(4, c / 2), text: `She tapped ${pretty(d)} ${c} times, but it is not a control and nothing happened (she expects it to do something).` });
  for (const [d, c] of Object.entries(sum.repeat)) if (c >= 3) obs.push({ kind: 'repeat-tap', key: `repeat:${d}`, score: 2 + Math.min(4, c / 2), text: `She tapped ${pretty(d)} twice in quick succession ${c} times without the screen changing (the first tap gives no visible response).` });
  for (const [d, c] of Object.entries(sum.inert)) if (c >= 4 && !(sum.repeat[d] >= 3)) obs.push({ kind: 'inert-control', key: `inert:${d}`, score: 1.5 + Math.min(3, c / 3), text: `${pretty(d)} was tapped ${c} times and nothing visible happened.` });
  for (const [d, f] of Object.entries(sum.flows)) {
    if (f.s >= 3 && f.c / f.s < 0.5) obs.push({ kind: 'abandoned-flow', key: `flow:${d}`, score: 2.5 + Math.min(4, (f.s - f.c) / 2), text: `She started filling in ${pretty(d)} ${f.s} times but saved only ${f.c} (she gives up part way).` });
  }
  if (sum.errors >= 3) obs.push({ kind: 'errors', key: 'errors', score: 1, text: `${sum.errors} errors in ${v} visits.` });
  return obs.sort((a, b) => b.score - a.score);
}

// The code around what an observation is about (ids and classes are code, never her data).
function codeAround(ui, obs) {
  const m = /([#.\[])([a-z_-]{2,24})/.exec(obs.key.split(':')[1] || '');
  const s = String(ui || '');
  if (!m) return '';
  const needle = m[2].replace(/#/g, '');
  const i = s.indexOf(needle);
  return i < 0 ? '' : clip(s.slice(Math.max(0, i - 500), i + 700), 1200);
}

// Turns the strongest observation(s) about one skill into a proposal: { say, request, key, observations }.
// `ai` is the fast model (stubbed in tests). Returns null when there is nothing worth proposing.
export async function propose(sid, { ai = generate, asked = false, days = 28 } = {}) {
  const s = getSkill(sid);
  if (!s || !(s.live || s.pending)) return null;
  const sum = summary(sid, { days });
  const ui = readFiles(sid, s.live || s.pending)['ui.html'] || '';
  let obs = observations(sum, ui);
  if (!asked) obs = obs.filter((o) => !wasDeclined(`usage:${sid}:${o.key}`));
  if (!obs.length) return asked ? { say: '', request: '', key: null, observations: [], visits: sum.visits } : null;
  const top = obs.slice(0, 3);
  const c = config();
  const first = c.bearName.trim().split(/\s+/)[0];
  const r = await ai({
    model: models().fast,
    kind: 'ideas',
    json: true,
    thinking: 'LOW',
    maxOutputTokens: 1500,
    prompt: `You are ${first}, a teddy bear who builds small apps for ${c.herName}. You noticed how she uses your app "${s.name}" (${s.description}), from anonymous counts only:
${top.map((o) => `- ${o.text}`).join('\n')}
${top.map((o) => codeAround(ui, o)).filter(Boolean).map((x) => `Code near it:\n${x}`).join('\n') || ''}
Suggest ONE small, concrete improvement that follows from the first observation (and the others if they fit), e.g. "make the date a proper button", "put Stats on the main screen", "save as she types". Answer with JSON only:
{"say": "one or two warm spoken sentences in your gently British voice offering it, mentioning what you noticed in plain words, ending with a question; no emoji", "request": "a precise change request for your workshop"}`,
  });
  const j = parseJSONLoose(r.text) || {};
  if (!j.say || !j.request) return null;
  return { say: clip(noEmoji(String(j.say)), 400), request: clip(String(j.request), 1200), key: `usage:${sid}:${top[0].key}`, observations: top.map((o) => o.text), visits: sum.visits, usd: r.usd || 0 };
}

// Her answers to earlier proposals (a "Not now" on the notice) go into the shared limiter.
function syncDeclines() {
  for (const it of inbox()) if (it.action?.offerKey && it.declined && !wasDeclined(it.action.offerKey)) recordAnswer(it.action.offerKey, false, { text: it.text });
}

// A build started from one of these proposals counts as her yes.
export function noteBuildStarted(sid, request) {
  const it = inbox().findLast((x) => x.action?.offerKey && x.action.skillId === sid && x.action.request === request);
  if (it) recordAnswer(it.action.offerKey, true, { text: it.text });
}

// The proactive path: the skill with the strongest signal, if the week's offer is still free.
export async function maybePropose({ ai } = {}) {
  syncDeclines();
  if (!canOffer()) return { ok: false, reason: 'week' };
  const ranked = listSkills()
    .filter((s) => s.live && ['app', 'both'].includes(s.kind))
    .map((s) => ({ s, sum: summary(s.id) }))
    .filter((x) => x.sum.visits >= 5)
    .map((x) => ({ ...x, obs: observations(x.sum, readFiles(x.s.id, x.s.live)['ui.html']).filter((o) => !wasDeclined(`usage:${x.s.id}:${o.key}`)) }))
    .filter((x) => x.obs.length && x.obs[0].score >= 3)
    .sort((a, b) => b.obs[0].score - a.obs[0].score);
  if (!ranked.length) return { ok: false, reason: 'nothing strong enough' };
  const p = await propose(ranked[0].s.id, { ai });
  if (!p?.say) return { ok: false, reason: 'no proposal' };
  const rec = recordOffer({ kind: 'usage', key: p.key, text: p.say });
  if (!rec.ok) return { ok: false, reason: rec.reason };
  const s = ranked[0].s;
  await deliver({
    kind: 'idea',
    text: p.say,
    action: { type: 'suggest', request: p.request, skillId: s.id, offerKey: p.key },
    voiceNote: `(It comes from how she uses ${s.name}: ${p.observations.join(' ')} If she says yes, call change_skill with skill_id ${s.id} and this request: ${clip(p.request, 500)})`,
  });
  log('usage proposal', s.id, p.key);
  return { ok: true, skill: s.id, key: p.key };
}

routine('usage-proposals', {
  at: '17:30',
  windowMin: 180,
  everyDays: 1,
  enabled: () => config().proactive?.ideas !== false && config().usageIdeas !== false && !spendToday().sleepy,
  run: () => maybePropose().catch((e) => log('usage proposal failed', e.message)),
});
