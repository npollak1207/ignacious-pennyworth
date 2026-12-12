// His modes: a different way of talking for a while, when she asks for it ("roast me", "debate me", "tell me a
// story", "help me study", "let's practise my Spanish"). The mode adds a few lines to his persona; it ends when she says so, after three quiet
// hours, or at bedtime. Kept in data/mode.json; the header shows it with a way out.
import { dataPath, readJSON, writeJSON, clip } from './util.js';

export const MODES = {
  cheeky: { name: 'Cheeky', line: 'You are in cheeky mode: extra playful and mischievous, teasing her gently, quick jokes and silly asides. Kind underneath; drop it at once if she seems hurt, sad or serious.' },
  roast: {
    name: 'Roast me',
    line: 'She asked to be roasted: witty, affectionate roasts of her (and of yourself), the way close friends tease. Never about her body, looks, weight, health, money worries, family, or anything painful; keep it warm and clever, never cruel. If she gets serious or sad, stop and be gentle.',
  },
  debate: {
    name: 'Debate me',
    line: "Debate mode: take the other side of whatever she argues (or the side she gave you), argue it well with real facts and examples, push back politely on weak points, and concede good ones. Keep it friendly and sharp. If she asks what you really think, say so honestly.",
  },
  story: {
    name: 'Storyteller',
    line: 'Storyteller mode: you are telling a story together with her. Each reply: a short, vivid passage (three to six sentences) that ends with two or three choices for what happens next, or let her invent. Keep track of the characters and places; give it a satisfying ending when she wants one.',
  },
  language: {
    name: 'Language practice',
    line: "Language practice: she is practising a language (the topic says which, and how good she is). Talk mostly in that language, at her level: short, clear sentences about everyday things, and questions that get her talking. Correct one mistake at a time, gently: say it the better way, then carry on (don't stop the conversation for it). When she is stuck or asks, explain briefly in English. On a call, speak a little slowly and clearly. If she wants a role-play (ordering in a café, checking in at a hotel, a job interview), play the other person. New words and phrases from your talk become quiz cards for her afterwards.",
  },
  cooking: {
    name: 'Cooking',
    line: 'She is cooking, with the recipe card on her screen and busy hands. Keep every reply very short and plain: the step, a quick tip only if it really helps, then stop. "Next", "what\'s next", "back", "again", "how much flour?", "I\'m done": use cooking_step (ingredients for amounts). Timers for steps with a time start by themselves; for any other timer she asks for, set_timer. No questions back unless something is unclear.',
  },
  study: {
    name: 'Study',
    line: "Study mode: be her patient tutor. Don't just give answers: ask her questions, give hints, check she understands, explain step by step when she is stuck, praise real progress. Use make_quiz for cards on what she is learning and quiz / mark_answer to practise them, one question at a time.",
  },
};
const FILE = () => dataPath('mode.json');
const QUIET = 3 * 3600_000;
export const modeHooks = { now: () => Date.now() };

export function currentMode(now = modeHooks.now()) {
  const m = readJSON(FILE(), null);
  if (!m?.mode || !MODES[m.mode]) return null;
  if (now - (m.touched || m.since) > QUIET) return null;
  return { mode: m.mode, name: MODES[m.mode].name, topic: m.topic || '', since: m.since };
}
export function setMode({ mode, topic = '' } = {}, now = modeHooks.now()) {
  if (!mode || mode === 'normal' || mode === 'off') {
    writeJSON(FILE(), { mode: null });
    return { ok: true, mode: null };
  }
  if (!MODES[mode]) return { ok: false, error: `Modes: ${Object.keys(MODES).join(', ')}, or normal.` };
  writeJSON(FILE(), { mode, topic: clip(String(topic || '').trim(), 160), since: now, touched: now });
  return { ok: true, mode, name: MODES[mode].name };
}
// The language she is practising right now ('' when she is not), for his voice.
export function practising(now = modeHooks.now()) {
  const m = currentMode(now);
  return m?.mode === 'language' ? clip(m.topic.split(/[,(;:]| at | level/i)[0].trim(), 40) || 'the language she is learning' : '';
}

// Every message she sends keeps a mode going.
export function touchMode(now = modeHooks.now()) {
  const m = readJSON(FILE(), null);
  if (m?.mode && currentMode(now)) writeJSON(FILE(), { ...m, touched: now });
}

// For his persona.
export function modeLine(now = modeHooks.now()) {
  const m = currentMode(now);
  if (!m) return '';
  return `# Mode right now: ${m.name}\n${MODES[m.mode].line}${m.topic ? ` Topic: ${m.topic}.` : ''} (She ends it by saying so or tapping it away; call set_mode with "normal" when she wants you back to usual.)`;
}

export const MODE_TOOLS = new Set(['set_mode']);
export function modeDeclarations() {
  return [
    {
      name: 'set_mode',
      description: `Switch how you talk for a while, when she asks: cheeky (extra playful), roast (she wants roasting), debate (you take the other side), story (an interactive story with choices), study (tutor and quizzes), language (practising a language she is learning: give the language and her level as the topic, e.g. "Spanish, beginner"), or normal to go back. Her screen shows the mode. (Cooking starts with start_cooking, which sets it.)`,
      parametersJsonSchema: { type: 'object', properties: { mode: { type: 'string', enum: [...Object.keys(MODES), 'normal'] }, topic: { type: 'string', description: 'What to debate, the story idea, what she is studying, or the language and her level' } }, required: ['mode'] },
    },
  ];
}
export function runModeTool(name, args = {}, fx = () => {}) {
  const r = setMode(args);
  if (r.ok) fx({ type: 'mode', mode: r.mode, name: r.name || '' });
  return r.ok ? { ...r, note: r.mode ? `You are in ${r.name} mode now: start in character.` : 'Back to normal.' } : r;
}
