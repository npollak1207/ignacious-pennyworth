// Spec-first building. Before any code is written, her request is turned into a short spec: what the
// skill is, its screens and data, acceptance criteria, a test plan, the pictures to paint, and what he
// will say when it is ready. The spec is built from her words, the taste notes he has learned, memories
// that relate to the request, the skills he already has (so new ones can use their abilities) and the
// lessons notebook. Writing, testing, the visual critique and the fixes are all checked against it.
import { SKILL_ICONS, validIcon, guessIcon } from '../public/js/icons.js';
import { config } from './config.js';
import { clip, slugify, noEmoji, localNow } from './util.js';
import { tasteNotes } from './taste.js';
import { relevantLessons } from './lessons.js';
import { generate, models, parseJSONLoose } from './workshop-ai.js';
import { catalog, abilityDeclarations } from './skills.js';
import { PERMISSIONS } from './grants.js';

const KINDS = ['app', 'ability', 'both'];

// A cheap one-line summary of what is in an app, read at the start of each conversation (see situation.js).
export const SUMMARY_ABILITY = {
  name: 'summary',
  does: 'One plain line on what is in it now (counts, streaks, the next date; a name only where it helps, never her notes). Reads ctx.storage only, no network.',
  input: 'nothing',
  returns: '{"text": "under 160 characters"}',
};

// Saved data worth summarising: collections, logs, scores, streaks; not just a preference or a setting.
export function savesMeaningfulData(data) {
  const t = String(data || '');
  return /\bbear\.db\b|\bdb[:(]|\[|\b(list|lists|array|log|logs|entries|items|history|records?|scores?|streaks?|wins|tally|best|collection|completions|sessions)\b/i.test(t);
}
const strList = (x, max, len) =>
  (Array.isArray(x) ? x : typeof x === 'string' && x.trim() ? [x] : [])
    .map((s) => clip(noEmoji(typeof s === 'string' ? s : s && typeof s === 'object' ? Object.values(s).join(': ') : String(s ?? '')).replace(/\s+/g, ' ').trim(), len))
    .filter((s) => s.length > 2)
    .slice(0, max);

// Turns whatever the model answered into a clean spec (never throws). `fallback` fills gaps.
export function parseSpec(raw, fallback = {}) {
  const j = (typeof raw === 'string' ? parseJSONLoose(raw) : raw) || {};
  const kind = KINDS.includes(j.kind) ? j.kind : KINDS.includes(fallback.kind) ? fallback.kind : 'app';
  const name = clip(noEmoji(String(j.name || fallback.name || 'New skill')).replace(/\s+/g, ' ').trim(), 40) || 'New skill';
  const ROLES = ['header', 'empty', 'board', 'card', 'background', 'spot'];
  const images = (Array.isArray(j.images) ? j.images : [])
    .filter((x) => x && typeof x.prompt === 'string' && x.prompt.trim().length > 10)
    .slice(0, 3)
    .map((x, i) => ({ name: slugify(x.name || `picture-${i + 1}`, 24), prompt: clip(x.prompt.trim(), 900), role: ROLES.includes(x.role) ? x.role : 'spot', where: clip(String(x.where || ''), 160) }));
  const knownLib = fallback.library ? new Set(fallback.library) : null;
  const library = (Array.isArray(j.library) ? j.library : [])
    .map((x) => String(typeof x === 'string' ? x : x?.name || '').trim())
    .filter((x) => /^[a-z][a-z0-9-]{2,30}$/.test(x) && (!knownLib || knownLib.has(x)))
    .slice(0, 5);
  const abilities = (Array.isArray(j.abilities) ? j.abilities : [])
    .filter((a) => a && /^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(String(a.name || '')))
    .slice(0, 6)
    .map((a) => ({ name: a.name, does: clip(String(a.does || a.description || ''), 240), input: clip(typeof a.input === 'string' ? a.input : JSON.stringify(a.input ?? ''), 200), returns: clip(typeof a.returns === 'string' ? a.returns : JSON.stringify(a.returns ?? ''), 200) }));
  const kindNow = KINDS.includes(j.kind) ? j.kind : fallback.kind;
  if (kindNow !== 'ability' && !abilities.some((a) => a.name === 'summary') && savesMeaningfulData(j.data) && abilities.length < 6) abilities.push({ ...SUMMARY_ABILITY });
  const known = new Set((fallback.skills || []).map((s) => s.id));
  const uses = (Array.isArray(j.uses) ? j.uses : [])
    .map((u) => (typeof u === 'string' ? { skill: u.split(/[.:/]/)[0], tool: u.split(/[.:/]/)[1] } : u))
    .filter((u) => u && /^[a-z0-9-]+$/.test(String(u.skill || '')) && /^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(String(u.tool || '')) && (!known.size || known.has(u.skill)))
    .slice(0, 4)
    .map((u) => ({ skill: u.skill, tool: u.tool }));
  const domains = (Array.isArray(j.domains) ? j.domains : [])
    .map((d) => String(d || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim())
    .filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d))
    .slice(0, 3);
  const permissions = (Array.isArray(j.permissions) ? j.permissions : []).filter((p) => PERMISSIONS.includes(p)).slice(0, 4);
  const color = /^#[0-9a-f]{6}$/i.test(j.color || '') ? j.color : fallback.color || '#9f7a43';
  const spec = {
    feasible: j.feasible !== false,
    reason: clip(String(j.reason || ''), 300),
    name,
    kind,
    icon: validIcon(j.icon) || guessIcon(`${name} ${j.pitch || ''} ${fallback.request || ''}`),
    color,
    pitch: clip(noEmoji(String(j.pitch || j.summary || fallback.request || '')), 300),
    change: clip(String(j.change || ''), 1200),
    keep: clip(String(j.keep || ''), 400),
    screens: strList(j.screens, 6, 240),
    data: clip(String(j.data || ''), 500),
    abilities,
    acceptance: strList(j.acceptance, 8, 200),
    tests: strList(j.tests, 6, 240),
    toolTests: strList(j.toolTests, 6, 240),
    images,
    uses,
    domains,
    permissions,
    say: clip(noEmoji(String(j.say || '')), 400),
    howTo: clip(noEmoji(String(j.howTo || j.how_to || '')), 240),
    size: ['tiny', 'small', 'medium', 'large'].includes(j.size) ? j.size : 'medium',
    library: [...new Set(library)],
    migration: clip(String(j.migration || '').replace(/^(none|no|n\/a|-)\.?$/i, ''), 600),
    hidesData: j.hidesData === true,
    sketch: j.sketch === true,
  };
  if (!spec.acceptance.length) spec.acceptance = ['It opens without errors and does what she asked'];
  return spec;
}

// The spec as compact text for the builder, the fixer and the critic.
export function specText(spec) {
  const L = [];
  L.push(`Name: ${spec.name} (${spec.kind}, icon "${spec.icon}", colour ${spec.color})`);
  if (spec.pitch) L.push(`What it is: ${spec.pitch}`);
  if (spec.change) L.push(`The change: ${spec.change}`);
  if (spec.keep) L.push(`Keep as it is: ${spec.keep}`);
  if (spec.screens.length) L.push(`Screens:\n${spec.screens.map((s) => `- ${s}`).join('\n')}`);
  if (spec.data) L.push(`Saved data: ${spec.data}`);
  if (spec.abilities.length) L.push(`Abilities (tools.js):\n${spec.abilities.map((a) => `- ${a.name}: ${a.does}${a.input ? ` | input ${a.input}` : ''}${a.returns ? ` | returns ${a.returns}` : ''}`).join('\n')}`);
  if (spec.uses.length) L.push(`Uses abilities of other skills: ${spec.uses.map((u) => `${u.skill}.${u.tool}`).join(', ')}`);
  if (spec.domains.length) L.push(`Reaches the internet (through ctx.fetch, after her OK): ${spec.domains.join(', ')}`);
  if (spec.permissions.length) L.push(`Needs: ${spec.permissions.join(', ')}`);
  L.push(`Acceptance criteria:\n${spec.acceptance.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
  if (spec.tests.length) L.push(`UI test plan:\n${spec.tests.map((s) => `- ${s}`).join('\n')}`);
  if (spec.toolTests.length) L.push(`Ability test plan:\n${spec.toolTests.map((s) => `- ${s}`).join('\n')}`);
  if (spec.images.length) L.push(`Pictures being painted now (use with bear.image(name)): ${spec.images.map((i) => `${i.name} (${i.role}${i.where ? `: ${i.where}` : ''})`).join(', ')}`);
  if (spec.library?.length) L.push(`Library components to reuse (bear.lib, already loaded): ${spec.library.join(', ')}`);
  if (spec.migration) L.push(`Saved-data migration: ${spec.migration}`);
  return L.join('\n');
}

function otherSkills(exceptId) {
  const abil = abilityDeclarations();
  return catalog()
    .filter((s) => s.id !== exceptId && (s.live || s.pending))
    .map((s) => {
      const tools = abil.filter((d) => d._skill === s.id).map((d) => `${s.id}.${d._tool}`);
      return { id: s.id, line: `- ${s.name} [${s.id}, ${s.kind}]: ${s.description}${tools.length ? ` | abilities: ${tools.join(', ')}` : ''}` };
    });
}

// Builds the spec with the fast model. ctx: { request, kind, nameHint, revision, skill, files, memories, origin,
// library (the catalog as text), libraryNames, dataShape (her saved data's shape for a revision, no values) }.
export async function makeSpec(ctx, { onWait } = {}) {
  const c = config();
  if (ctx.library === undefined) {
    try {
      const lib = await import('./library.js');
      ctx = { ...ctx, library: lib.catalogText(), libraryNames: lib.listComponents().map((x) => x.name) };
    } catch {}
  }
  const others = otherSkills(ctx.skill?.id);
  const taste = tasteNotes();
  const lessons = relevantLessons({ kind: ctx.kind, text: ctx.request, limit: 6 });
  const L = [];
  L.push(`You plan small apps ("skills") for ${c.bearName}, a teddy-bear companion who builds them for ${c.herName}. Today is ${localNow(c.timezone)}.`);
  if (ctx.revision) {
    L.push(`She wants a change to the existing skill "${ctx.skill.name}" (${ctx.skill.kind}): "${ctx.request}"`);
    L.push(`Current manifest:\n${clip(ctx.files?.['manifest.json'] || '{}', 4000)}`);
    if (ctx.files?.['ui.html']) L.push(`Current ui.html (start):\n${clip(ctx.files['ui.html'], 5000)}`);
    if (ctx.files?.['tools.js']) L.push(`Current tools.js (start):\n${clip(ctx.files['tools.js'], 2500)}`);
  } else {
    L.push(`Her request: "${ctx.request}"`);
    if (ctx.kind) L.push(`Suggested kind: ${ctx.kind} (choose "both" when an app would also benefit from abilities he can use while talking, and vice versa).`);
    if (ctx.nameHint) L.push(`Name idea: ${ctx.nameHint}`);
  }
  if (taste.length) L.push(`Her taste, learned from how she reacted to earlier things (follow it unless the request says otherwise):\n${taste.map((n) => `- ${n.text}`).join('\n')}`);
  if (ctx.memories?.length) L.push(`Things he remembers that may matter here (use them to personalise, never to embarrass):\n${ctx.memories.map((m) => `- ${m}`).join('\n')}`);
  if (others.length) L.push(`Skills that already exist (do not duplicate; you may use their abilities through "uses"):\n${others.map((o) => o.line).join('\n')}`);
  if (lessons.length) L.push(`Lessons from earlier builds:\n${lessons.map((l) => `- ${l.text}`).join('\n')}`);
  if (ctx.library) L.push(`His component library (tested pieces the app can reuse through bear.lib instead of writing them again; pick only the ones that fit):\n${ctx.library}`);
  if (ctx.revision && ctx.dataShape) L.push(`She already has saved data in this skill. Its shape (code names only, never her values):\n${ctx.dataShape}\nKeep this format. Only if the change truly needs another format, describe in "migration" how the app (and tools.js, if abilities read it) will convert the old data on load without losing anything and keep reading the old shape; otherwise leave "migration" empty.`);
  L.push(`Platform facts: apps are one ui.html in a locked frame on a 412x915 phone (no network; persistence through bear.storage or bear.db; the bear SDK has ai, say/react, notify, schedule, photo, remember, sound, charts, dates). Abilities are synchronous functions in tools.js run in a sandbox (no network unless a domain is declared and she approves it; ctx.fetch then reaches only those domains). Everything should be refined and grown-up, never childish, no emoji.`);
  L.push(`Answer with JSON only:
{
 "feasible": true, "reason": "if not feasible, why, kindly",
 "name": "short, warm Title Case name in plain words (e.g. Reading Log, Daily Habits; not grand or formal)", "kind": "app|ability|both", "icon": "one of ${SKILL_ICONS.join(', ')}", "color": "#hex accent",
 "pitch": "one sentence: what it is and how it feels",${ctx.revision ? '\n "change": "precisely what to change, nothing more", "keep": "what must stay exactly the same",' : ''}
 "screens": ["each screen or state and what is on it, including the empty state"],
 "data": "what is saved and where (bear.db collections or storage keys with shapes)",
 "abilities": [{"name": "snake_case", "does": "...", "input": "...", "returns": "small JSON with a ready sentence"}] (an app that saves meaningful data, such as lists, logs, scores or streaks rather than just a setting, also gets one called "summary": no input, no network, returns {"text": "one plain line under 160 characters on what is in it now: counts, streaks, the next date, a name only where it helps, never her notes"}; he reads it at the start of a conversation),
 "acceptance": ["3-7 concrete, checkable statements of done"],
 "tests": ["2-5 UI tests as steps a robot can follow: tap #id, type into #id, expect text/visible"],
 "toolTests": ["one line per ability test: input and a word the result must contain"],
 "images": [{"name": "kebab-name", "role": "header|empty|board|card|background|spot", "where": "where it goes in the app", "prompt": "the subject only; a warm storybook-meets-stationery house style is added for you"}] (usually []; at most 2, only where a painted picture adds real value: a header illustration, an empty-state picture, a game board; never decoration for its own sake),
 "library": ["names of library components to reuse, only those that fit; usually 0-2"],
 "uses": [{"skill": "existing-id", "tool": "ability_name"}],
 "domains": ["only if live internet data is essential, e.g. api.example.org"],
 "permissions": ["memories only if it must read what he remembers about her"],
 "size": "tiny|small|medium|large (large: several screens or a rich game; tiny: one small control)",${ctx.revision ? '' : '\n "sketch": "true if it is an app big enough that she should first choose between a few looks (several screens, views or tabs, or a rich board); false for small tools",'}${ctx.revision ? '\n "migration": "empty unless the saved-data format must change", "hidesData": "true only if she asked to hide or remove saved things from the screen, else false",' : ''}
 "say": "what ${c.bearName.split(' ')[0]} says when it is ready: one or two warm sentences in his gently British voice, no emoji",
 "howTo": "one short sentence on how to use it"
}`);
  const r = await generate({ model: models().fast, prompt: L.join('\n\n'), thinking: 'LOW', maxOutputTokens: 6000, json: true, kind: 'build', onWait });
  const spec = parseSpec(r.text, { kind: ctx.kind || ctx.skill?.kind, name: ctx.nameHint || ctx.skill?.name, request: ctx.request, skills: others, library: ctx.libraryNames });
  if (ctx.revision) {
    // A change keeps the skill's identity unless she asked otherwise.
    spec.kind = KINDS.includes(spec.kind) ? spec.kind : ctx.skill.kind;
    if (!spec.change) spec.change = ctx.request;
  }
  return { spec, usd: r.usd, ms: r.ms };
}
