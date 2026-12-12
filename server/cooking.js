// Hands-free cooking: a recipe one step at a time. He finds or reads the recipe, starts it with start_cooking,
// and a card on her screen shows the step she is on in big letters (with Back and Next, the ingredients, and the
// screen kept awake). "Next", "back", "say that again" or "what's next" (typed, tapped, or said after
// "Hey Ignacious") move through it with cooking_step. A step with a time starts its own kitchen timer.
// While cooking his replies are short: her hands are busy. data/cooking.json; it ends with stop, or after
// four quiet hours.
import { dataPath, readJSON, writeJSON, clip, noEmoji } from './util.js';
import { setTimer, listTimers } from './timers.js';
import { channels } from './moments.js';
import { setMode, currentMode } from './modes.js';

const FILE = () => dataPath('cooking.json');
const QUIET = 4 * 3600_000;
export const cookingHooks = { now: () => Date.now(), timer: (t) => setTimer(t), timers: () => listTimers().timers || [] };

// A time in a step ("simmer for 20 minutes", "bake 25-30 min", "an hour"): the longest, in minutes.
export function minutesIn(text) {
  const t = String(text || '').toLowerCase();
  let best = 0;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(?:(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*)?(hours?|hrs?|h\b|minutes?|mins?|m\b)/g)) {
    const n = +(m[2] || m[1]);
    best = Math.max(best, /^h/.test(m[3]) ? n * 60 : n);
  }
  if (!best && /\b(an|one) hour\b/.test(t)) best = 60;
  if (!best && /\bhalf an hour\b/.test(t)) best = 30;
  return best > 0 && best <= 12 * 60 ? best : 0;
}

const load = () => readJSON(FILE(), null);
const tell = (c) => channels().broadcast('cooking', c ? publicCooking(c) : null);

export function cookingNow(now = cookingHooks.now()) {
  const c = load();
  if (!c?.recipe || now - Date.parse(c.touched || c.started) > QUIET) return null;
  return c;
}

export function publicCooking(c = cookingNow()) {
  if (!c) return null;
  const s = c.recipe.steps[c.step] || null;
  return { title: c.recipe.title, serves: c.recipe.serves || '', source: c.recipe.source || '', ingredients: c.recipe.ingredients, steps: c.recipe.steps.map((x) => x.text), step: c.step, of: c.recipe.steps.length, minutes: s?.minutes || 0, begun: !!c.begun, done: !!c.done };
}

const save = (c, now) => {
  c.touched = new Date(now).toISOString();
  writeJSON(FILE(), c);
  tell(c);
};

const clean = (s, n) => clip(noEmoji(String(s || '').replace(/\s+/g, ' ').trim()), n);

export function startCooking({ title, ingredients = [], steps = [], serves = '', source = '' } = {}, now = cookingHooks.now()) {
  const list = (Array.isArray(steps) ? steps : [])
    .map((s) => (typeof s === 'string' ? { text: s } : s || {}))
    .map((s) => ({ text: clean(s.text, 600), minutes: Math.max(0, Math.min(12 * 60, +s.timer_minutes || +s.minutes || 0)) || minutesIn(s.text) }))
    .filter((s) => s.text)
    .slice(0, 40);
  if (!list.length) return { ok: false, error: 'Give the steps of the recipe, in order.' };
  const recipe = {
    title: clean(title, 120) || 'Cooking',
    serves: clean(serves, 40),
    source: /^https?:\/\//.test(String(source || '')) ? String(source).slice(0, 500) : '',
    ingredients: (Array.isArray(ingredients) ? ingredients : []).map((x) => clean(x, 160)).filter(Boolean).slice(0, 60),
    steps: list,
  };
  const c = { recipe, step: 0, started: new Date(now).toISOString(), timers: {} };
  setMode({ mode: 'cooking', topic: recipe.title }, now);
  save(c, now);
  return { ok: true, title: recipe.title, steps: list.length, ingredients: recipe.ingredients.length, note: 'The recipe is on her screen. Tell her in one short sentence what she needs to get out first (or read the ingredients if she asks), then wait: she says "next" (call cooking_step) when she is ready for step 1.' };
}

// next | back | repeat | goto (n, from 1) | ingredients | stop
export function cookingStep({ go = 'next', n } = {}, now = cookingHooks.now()) {
  const c = cookingNow(now);
  if (!c) return { ok: false, error: 'Nothing is cooking. Start a recipe with start_cooking first.' };
  const total = c.recipe.steps.length;
  if (go === 'stop') {
    writeJSON(FILE(), { ...c, recipe: null });
    tell(null);
    if (currentMode(now)?.mode === 'cooking') setMode({ mode: 'normal' }, now);
    return { ok: true, stopped: true, note: 'The recipe card is closed. Back to normal.' };
  }
  if (go === 'ingredients') {
    save(c, now);
    return { ok: true, title: c.recipe.title, serves: c.recipe.serves || undefined, ingredients: c.recipe.ingredients };
  }
  // Before the first "next", she has not started step 1 yet: "next" starts it.
  const begun = c.begun;
  let i = c.step;
  if (go === 'next') i = begun ? i + 1 : 0;
  else if (go === 'back') i = Math.max(0, i - 1);
  else if (go === 'goto') i = Math.max(0, Math.min(total - 1, Math.round(+n || 1) - 1));
  if (i >= total) {
    c.done = true;
    save(c, now);
    return { ok: true, finished: true, note: 'That was the last step: say so warmly (and that she can say "stop" to close the recipe).' };
  }
  c.begun = true;
  c.step = i;
  c.done = false;
  const s = c.recipe.steps[i];
  let timer = null;
  // A step's timer starts once, the first time she gets to it.
  if (s.minutes && (go === 'next' || go === 'goto') && !c.timers?.[i]) {
    const label = clean(s.text.split(/[,.;]/)[0], 30).toLowerCase() || `step ${i + 1}`;
    const r = cookingHooks.timer({ minutes: s.minutes, label });
    if (r?.ok) {
      c.timers = { ...(c.timers || {}), [i]: r.id };
      timer = { minutes: s.minutes, label };
    }
  }
  save(c, now);
  return {
    ok: true,
    step: i + 1,
    of: total,
    text: s.text,
    ...(timer ? { timer_started: `${timer.minutes} minutes (${timer.label})` } : {}),
    ...(i === total - 1 ? { last: true } : {}),
    note: `Read step ${i + 1} out plainly and briefly${timer ? ', and say the timer is running' : ''}. Nothing else.`,
  };
}

export const COOKING_TOOLS = new Set(['start_cooking', 'cooking_step']);
export function cookingDeclarations() {
  return [
    {
      name: 'start_cooking',
      description:
        'Cook with her hands-free: puts the recipe on her screen one step at a time (the card shows the step she is on, the ingredients and her timers, and keeps the screen awake). Use it when she wants to cook something with you. Get the recipe first (one she gave you, read_link on a recipe page, or a good classic you know well), then pass it here. Steps are short, one action each; give timer_minutes for a step that has a time.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          serves: { type: 'string', description: 'e.g. "4", "2 people"' },
          ingredients: { type: 'array', items: { type: 'string' }, description: 'With amounts, in her units' },
          steps: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, timer_minutes: { type: 'number' } }, required: ['text'] } },
          source: { type: 'string', description: 'The recipe page, if it came from one' },
        },
        required: ['title', 'steps'],
      },
    },
    {
      name: 'cooking_step',
      description: 'While she cooks: next (she is ready for the next step, or "what\'s next"), back, repeat (say that again), goto (a step number), ingredients (what goes in, with amounts), stop (she is finished, or wants the recipe closed). A step with a time starts its timer by itself.',
      parametersJsonSchema: { type: 'object', properties: { go: { type: 'string', enum: ['next', 'back', 'repeat', 'goto', 'ingredients', 'stop'] }, n: { type: 'number', description: 'For goto: the step number, from 1' } }, required: ['go'] },
    },
  ];
}
export function runCookingTool(name, args = {}) {
  if (name === 'start_cooking') return startCooking(args);
  return cookingStep(args);
}
