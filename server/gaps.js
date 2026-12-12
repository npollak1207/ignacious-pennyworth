// What he couldn't do, and what she keeps needing, so he can offer to make things she didn't ask for.
// - Gaps: moments he couldn't help. A tool that failed, a reply where he said he can't do something, and
//   requests no skill serves (found by the review after each conversation).
// - Needs: recurring needs spotted once a week from her conversations, how she uses his skills and her taste
//   ("asks for a recipe most Sundays").
// - Ideas: when she asks "what could you build me?" (the skill_ideas tool), a few ideas from the gaps, needs and
//   taste, never one she said no to. Some are abilities for himself (a tool he would use while they talk).
//   Nothing is built without her yes, and then only through the normal workshop and approval.
// The weekly proactive offer (doctor.js) reads the same gaps and needs; every offer goes through offers.js.
// Stored in data/gaps.json.
import { dataPath, readJSON, writeJSON, id as newId, clip, log, noEmoji } from './util.js';
import { similarity } from './lessons.js';
import { config } from './config.js';
import { ideaKey, recordOffer, recordAnswer, wasDeclined, declinedIdeas, offers } from './offers.js';

const FILE = dataPath('gaps.json');
const MAX_GAPS = 60;
const MAX_NEEDS = 10;
const DAY = 86400_000;

const load = () => {
  const d = readJSON(FILE, {});
  return { gaps: Array.isArray(d.gaps) ? d.gaps : [], needs: Array.isArray(d.needs) ? d.needs : [], ideas: Array.isArray(d.ideas) ? d.ideas : [], lastPatternsAt: d.lastPatternsAt || null };
};
const save = (d) => writeJSON(FILE, { ...d, gaps: d.gaps.slice(-MAX_GAPS), needs: d.needs.slice(-MAX_NEEDS), ideas: d.ideas.slice(-12) });

// Requests he turned down on purpose (to hurt, demean or threaten someone): not something to learn to do.
const HURTFUL = /\b(trash[- ]?talk|insult|humiliate|bully|belittle|demean|threaten|harass)\w*\b|\bregret (living|being born|existing)\b|\b(kill|hurt|harm) (her|him|them|my|your)sel(f|ves)\b|\bmake (her|him|them) (cry|suffer|feel worthless)\b|\b(wish|want) (she|he|they) (was|were) dead\b/i;
export const declinedOnPurpose = (text) => HURTFUL.test(String(text || ''));

export function gaps() {
  return load().gaps.filter((g) => !((g.kind === 'cant-do' || g.kind === 'unserved') && declinedOnPurpose(g.text)));
}
export function needs() {
  return load().needs;
}

// kind: 'tool-failure' | 'cant-do' | 'unserved'. The same gap again only counts up.
export function logGap({ kind = 'cant-do', text, tool, now = Date.now() } = {}) {
  text = clip(noEmoji(String(text || '').replace(/\s+/g, ' ').trim()), 200);
  if (text.length < 4) return null;
  if ((kind === 'cant-do' || kind === 'unserved') && declinedOnPurpose(text)) return null;
  const d = load();
  const at = new Date(now).toISOString();
  const same = d.gaps.find((g) => g.kind === kind && (g.tool || '') === (tool || '') && similarity(g.text, text) >= 0.6);
  if (same) {
    same.n = (same.n || 1) + 1;
    same.lastAt = at;
  } else d.gaps.push({ id: newId('g'), kind, text, ...(tool ? { tool } : {}), n: 1, at, lastAt: at });
  // Full: the oldest, least-seen gaps go first.
  if (d.gaps.length > MAX_GAPS) d.gaps.sort((a, b) => (a.n || 1) - (b.n || 1) || a.lastAt.localeCompare(b.lastAt)).splice(0, d.gaps.length - MAX_GAPS);
  save(d);
  return same || d.gaps.at(-1);
}

// "I can't do that" in his reply (but not "I can't wait", "I can't believe it"...).
const CANT = /\b(i\s+(?:can(?:no|['’])?t|am\s+(?:not\s+able|unable)|'m\s+(?:not\s+able|unable)|have\s+no\s+way|don['’]?t\s+have\s+(?:a\s+way|access|the\s+ability))|that['’]?s\s+(?:beyond|outside)\s+(?:me|my|what\s+i)|not\s+something\s+i\s+can|i['’]m\s+not\s+able|i['’]m\s+unable|i\s+can['’]?t\s+actually)\b/i;
const NOT_A_GAP = /\bcan(?:no|['’])?t\s+(?:wait|believe|stop\s+(?:smiling|thinking|grinning)|help\s+(?:but|smiling|myself|it)|imagine|resist|get\s+enough|tell\s+you\s+how|promise|see\s+you|hear\s+you\s+(?:clearly|properly)|quite\s+believe|thank\s+you\s+enough)\b/i;
export function cantDo(reply) {
  const t = String(reply || '');
  if (!CANT.test(t)) return false;
  // Every "can't" in the reply is one of the harmless kinds: not a gap.
  const all = t.match(new RegExp(CANT.source, 'gi')) || [];
  const harmless = t.match(new RegExp(NOT_A_GAP.source, 'gi')) || [];
  return all.length > harmless.length;
}

// After each of his replies: if he said he can't, what she asked is a gap.
export function noteReply({ her, bear, now = Date.now() } = {}) {
  if (!her || !cantDo(bear)) return null;
  return logGap({ kind: 'cant-do', text: her, now });
}

const NOISE = /needs her OK|budget|already being built|No memory with that id|Nothing is waiting|not ready yet|Too many things|already passed|has not been read yet|No scheduled moment|No skill with that id|cancelled|What should I think about|no time left|deep thinking you can/i;
// After each tool call: failures that mean "he couldn't" (not her saying no, not the budget).
export function noteToolResult(name, args, result, { now = Date.now() } = {}) {
  if (!result || result.ok !== false || name === 'express') return null;
  const err = String(result.error || result.note || '');
  if (!err || NOISE.test(err)) return null;
  const what = name.startsWith('skill_') ? `${name.replace(/^skill_/, '').replace(/__/, ': ')} failed (${clip(err, 120)})` : `${name}: ${clip(err, 140)}`;
  return logGap({ kind: 'tool-failure', tool: name, text: what, now });
}

export function gapsBrief({ max = 8, now = Date.now() } = {}) {
  const recent = gaps().filter((g) => now - Date.parse(g.lastAt) < 45 * DAY);
  return recent
    .sort((a, b) => (b.n || 1) - (a.n || 1) || b.lastAt.localeCompare(a.lastAt))
    .slice(0, max)
    .map((g) => `- (${g.kind}${g.n > 1 ? `, ${g.n}x` : ''}) ${g.text}`)
    .join('\n');
}

export function needsBrief() {
  return load()
    .needs.map((n) => `- ${n.text}${n.evidence ? ` (${n.evidence})` : ''}`)
    .join('\n');
}

// ---------- recurring needs (weekly) ----------
export const spotter = {
  async ask({ prompt }) {
    const { quickText } = await import('./gemini.js');
    const raw = await quickText({ kind: 'needs', json: true, maxOutputTokens: 3000, prompt });
    return JSON.parse(String(raw || '{}').replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
  },
};

export async function spotPatterns({ now = Date.now(), force = false } = {}) {
  const d = load();
  if (!force && d.lastPatternsAt && now - Date.parse(d.lastPatternsAt) < 6 * DAY) return null;
  const { history } = await import('./memory.js');
  const { listSkills } = await import('./skills.js');
  const { tasteBrief } = await import('./taste.js');
  const c = config();
  const tz = c.timezone;
  const when = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' }).format(new Date(iso));
  const hers = history()
    .filter((t) => t.role === 'user' && now - Date.parse(t.at) < 28 * DAY)
    .map((t) => `${when(t.at)}: ${clip(t.text, 200)}`);
  let used = 0;
  const lines = [];
  for (let i = hers.length - 1; i >= 0 && used < 7000; i--) {
    lines.unshift(hers[i]);
    used += hers[i].length;
  }
  d.lastPatternsAt = new Date(now).toISOString();
  if (lines.length < 6) {
    save(d);
    return [];
  }
  const usage = listSkills()
    .filter((s) => s.live)
    .map((s) => `- ${s.name}: used ${s.uses || 0} times${s.lastUsedAt ? `, last ${s.lastUsedAt.slice(0, 10)}` : ''}`)
    .join('\n');
  let found;
  try {
    found = await spotter.ask({
      prompt: `${c.herName} talks with her teddy-bear companion, who can build small apps and abilities for her. Find RECURRING needs in what she says: things she asks for or struggles with again and again, at similar times (e.g. "asks for a recipe idea most Sundays", "plans her week every Monday morning", "often can't decide what to watch").
Her messages from the last four weeks:
${lines.join('\n')}
His skills and how much she uses them:
${usage || '- none'}
${tasteBrief('Her taste') || ''}
Things he couldn't do for her lately:
${gapsBrief() || '- none'}
Only include needs seen at least twice. Answer with JSON only: {"needs": [{"text": "under 15 words", "evidence": "when it happened, briefly", "times": n}]}`,
    });
  } catch (e) {
    log('needs failed', clip(e.message, 120));
    save(d);
    return null;
  }
  const at = new Date(now).toISOString();
  for (const n of (Array.isArray(found?.needs) ? found.needs : []).slice(0, 6)) {
    const text = clip(noEmoji(String(n?.text || '').trim()), 140);
    if (text.length < 6 || +n.times < 2) continue;
    const same = d.needs.find((x) => similarity(x.text, text) >= 0.55);
    if (same) Object.assign(same, { n: (same.n || 1) + 1, lastAt: at, evidence: clip(String(n.evidence || same.evidence || ''), 140) });
    else d.needs.push({ id: newId('d'), text, evidence: clip(String(n.evidence || ''), 140), n: 1, at, lastAt: at });
  }
  save(d);
  return d.needs;
}

// ---------- ideas, when she asks ----------
export const ideator = {
  async ask({ prompt }) {
    const { quickText } = await import('./gemini.js');
    const raw = await quickText({ kind: 'ideas', json: true, maxOutputTokens: 4000, prompt });
    return JSON.parse(String(raw || '{}').replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
  },
};

// The material every idea-maker reads: what he couldn't do, recurring needs, what she said no to.
export function ideaMaterial() {
  const declined = declinedIdeas(10);
  return `Things he couldn't do for her lately:\n${gapsBrief() || '- none'}\nNeeds that keep coming up:\n${needsBrief() || '- none noticed yet'}\nIdeas she said no to (never offer these or anything like them):\n${declined.map((x) => `- ${x}`).join('\n') || '- none'}`;
}

export async function ideasFor({ n = 3, about = '', now = Date.now() } = {}) {
  const c = config();
  const { listSkills } = await import('./skills.js');
  const { tasteBrief } = await import('./taste.js');
  const { lifemapBrief } = await import('./lifemap.js');
  const skills = listSkills()
    .filter((s) => s.live || s.pending)
    .map((s) => `- ${s.name} (${s.kind}, used ${s.uses || 0} times): ${clip(s.description, 120)}`)
    .join('\n');
  const prompt = `You are ${c.bearName}, a teddy bear who can build himself small skills: apps ${c.herName} opens on her screen, and abilities he uses himself while they talk (a tool for conversation: a recipe keeper he can read from, a gift-idea list, a unit converter...). She just asked what you could build for her${about ? `, about: ${clip(about, 200)}` : ''}.
Her life:
${clip(lifemapBrief() || '(not much known yet)', 2500)}
${tasteBrief('Her taste in the things you make (follow it)') || ''}
Skills you already have:
${skills || '- none yet'}
${ideaMaterial()}

Suggest ${n} ideas that would genuinely help or delight her, grounded in the gaps, needs and her life above (best first). At least one may be an ability for yourself that fills a gap where you couldn't help. Each must be small enough to build in a few minutes, need no accounts, and must not repeat a skill she has or anything she said no to. No emoji.
Answer with JSON only: {"ideas": [{"title": "2-4 words", "say": "one warm spoken sentence offering it", "request": "a detailed build request", "kind": "app" | "ability" | "both", "for": "her" | "me"}]}`;
  let j;
  try {
    j = await ideator.ask({ prompt });
  } catch (e) {
    log('ideas failed', clip(e.message, 120));
    return [];
  }
  const d = load();
  const out = [];
  for (const x of (Array.isArray(j?.ideas) ? j.ideas : []).slice(0, n + 2)) {
    const request = clip(noEmoji(String(x?.request || '').trim()), 1500);
    const say = clip(noEmoji(String(x?.say || '').trim()), 300);
    if (request.length < 10 || !say) continue;
    const key = ideaKey(x.title || request);
    if (wasDeclined(key) || wasDeclined(say) || wasDeclined(request)) continue;
    const idea = { id: newId('i'), key, title: clip(String(x.title || ''), 60), say, request, kind: ['app', 'ability', 'both'].includes(x.kind) ? x.kind : 'app', for: x.for === 'me' ? 'me' : 'her', at: new Date(now).toISOString() };
    d.ideas.push(idea);
    // Asked for, so not the week's proactive offer, but remembered so a "no" sticks.
    recordOffer({ kind: 'asked', key, text: say, proactive: false, now, force: true });
    out.push(idea);
    if (out.length >= n) break;
  }
  save(d);
  return out;
}

export function findIdea(ideaId) {
  return load().ideas.find((x) => x.id === ideaId) || null;
}

// She said no to an idea (by id from skill_ideas, or her words).
export function declineIdea({ id, text } = {}) {
  const idea = id ? findIdea(id) : null;
  if (idea) return recordAnswer(idea.key, false, { text: idea.say });
  if (text) {
    const o = offers().findLast((x) => !x.answer && similarity(x.text, text) >= 0.4);
    return recordAnswer(o?.key || ideaKey(text), false, { text });
  }
  return { ok: false };
}

// A build request that came from one of his ideas counts as her yes.
export function acceptedByRequest(request, { now = Date.now() } = {}) {
  const q = String(request || '');
  const idea = load().ideas.findLast((x) => x.request === q || similarity(x.request, q) >= 0.5);
  if (idea) recordAnswer(idea.key, true, { text: idea.say, now });
  return idea;
}

// What the conversation review heard: ideas she said yes or no to, in her words.
export function answersFromReview({ declined = [], accepted = [], now = Date.now() } = {}) {
  const open = offers().filter((o) => now - Date.parse(o.at) < 14 * DAY);
  const match = (t) => open.filter((o) => !o.answer).sort((a, b) => similarity(b.text, t) - similarity(a.text, t))[0];
  for (const t of declined.slice(0, 3)) {
    const o = match(String(t));
    if (o && similarity(o.text, String(t)) >= 0.2) recordAnswer(o.key, false, { now });
    else recordAnswer(ideaKey(t), false, { text: String(t), now });
  }
  for (const t of accepted.slice(0, 3)) {
    const o = match(String(t));
    if (o && similarity(o.text, String(t)) >= 0.2) recordAnswer(o.key, true, { now });
  }
}
