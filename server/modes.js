// His modes: a different way of talking for a while, when she asks for it ("roast me", "debate me", "tell me a
// story", "help me study"). The mode adds a few lines to his persona; it ends when she says so, after three quiet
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
      description: `Switch how you talk for a while, when she asks: cheeky (extra playful), roast (she wants roasting), debate (you take the other side), story (an interactive story with choices), study (tutor and quizzes), or normal to go back. Her screen shows the mode.`,
      parametersJsonSchema: { type: 'object', properties: { mode: { type: 'string', enum: [...Object.keys(MODES), 'normal'] }, topic: { type: 'string', description: 'What to debate, the story idea, or what she is studying' } }, required: ['mode'] },
    },
  ];
}
export function runModeTool(name, args = {}, fx = () => {}) {
  const r = setMode(args);
  if (r.ok) fx({ type: 'mode', mode: r.mode, name: r.name || '' });
  return r.ok ? { ...r, note: r.mode ? `You are in ${r.name} mode now: start in character.` : 'Back to normal.' } : r;
}
