// An AI tester that uses the app like she would. It drives the draft in headless Chrome at phone size, goal by
// goal, taken from the spec's acceptance criteria ("add a book, mark it read, find it again"): the fast model
// reads an outline of the screen (controls are numbered) and chooses one to three actions, the harness does
// them, and it looks again. Synthetic data only: it types made-up entries, or starts from a synthetic twin of
// her data (datasafe.js), never her real data. It reports goals reached and the steps that were broken or
// confusing, with evidence, and those findings feed the workshop's fix loop. Steps, time and cost are capped,
// and goals run side by side, alongside the visual critique, so builds barely get slower.
import { generate, models, parseJSONLoose } from './workshop-ai.js';
import { clip, noEmoji } from './util.js';
import { config } from './config.js';
import { similarity } from './lessons.js';

export const CAPS = { goals: 3, callsPerGoal: 5, actionsPerCall: 3, ms: 20_000, usd: 0.06 };
const VERBS = /\b(add|adds|added|create|make|log|record|save|tick|mark|check|rate|star|edit|change|rename|delete|remove|find|search|filter|sort|start|stop|pause|reset|play|win|choose|pick|select|open|see|view|switch|undo|complete|finish|set|type|enter|write|plan|track|count|move|drag|flip|draw|share|clear)\b/i;

// The goals worth trying: acceptance criteria that describe something she does, at most three.
// Criteria about his abilities ("he can tell her her streak when asked") are tested elsewhere, not on screen.
export function pickGoals(spec, max = CAPS.goals) {
  const acc = (spec?.acceptance || []).filter((a) => typeof a === 'string' && a.trim());
  const bear = String(config().bearName || '').trim().split(/\s+/)[0];
  const notOnScreen = new RegExp(`\\b(tool|tools\\.js|ability|abilities|manifest|test|tests|contrast|accessib\\w*|aria|px|font|colou?r|persist\\w*|reload\\w*|in conversation|when asked|asks? (him|you)|bear\\.db${bear ? `|${bear.replace(/[^\w]/g, '')}` : ''})\\b`, 'i');
  const doing = acc.filter((a) => VERBS.test(a) && !notOnScreen.test(a));
  const onScreen = acc.filter((a) => !doing.includes(a) && !notOnScreen.test(a));
  const list = (doing.length || onScreen.length ? [...doing, ...onScreen] : acc).slice(0, max);
  return list.map((g) => clip(g.replace(/\s+/g, ' ').trim(), 200));
}

function stepPrompt({ spec, goal, view, history, errors }) {
  const did = history.length
    ? history.map((h, i) => `${i + 1}. ${h.say} -> ${h.result}`).join('\n')
    : '(nothing yet; the app has just opened)';
  return `You are trying out a small phone app the way its owner would, to find out whether it is easy and whether it works. You see the screen only as an outline; every control has a number in brackets.
App: ${spec?.name || 'an app'}: ${clip(spec?.pitch || '', 220)}
Your goal: "${goal}"
What you did so far:
${did}
${errors?.length ? `Errors the page reported after your last action: ${errors.slice(0, 3).join(' | ')}\n` : ''}Current screen (412x915 phone):
${clip(view.outline || '(empty)', 3600)}

Choose what to do next. Type short, plausible made-up sample data when needed (never real people's names). Answer with JSON only:
{"status": "working|done|stuck|broken", "actions": [{"do": "tap|type|press|scroll|wait", "ref": 3, "text": "for type", "key": "Enter for press", "dir": "down for scroll"}], "note": "done: what on the screen shows the goal is met; stuck/broken: exactly what went wrong", "confusing": "something on this screen a person would find confusing, or empty"}
Rules: 1 to 3 actions, all on THIS screen, in order (e.g. type into a field, then tap its save button). "done" only when the screen already shows the goal achieved (then no actions). "broken" when something clearly does not work: a control that does nothing, an error, data that vanished, a wrong result. "stuck" when you cannot see any way to reach the goal. Do not invent controls that are not listed.`;
}

export function parseDecision(raw) {
  const j = (typeof raw === 'string' ? parseJSONLoose(raw) : raw) || {};
  const status = ['working', 'done', 'stuck', 'broken'].includes(j.status) ? j.status : 'working';
  const actions = (Array.isArray(j.actions) ? j.actions : [])
    .filter((a) => a && ['tap', 'type', 'press', 'scroll', 'wait'].includes(a.do))
    .slice(0, CAPS.actionsPerCall)
    .map((a) => ({ do: a.do, ...(a.ref != null && Number.isFinite(+a.ref) ? { ref: +a.ref } : {}), ...(a.text != null ? { text: clip(String(a.text), 160) } : {}), ...(a.key ? { key: String(a.key).slice(0, 20) } : {}), ...(a.dir ? { dir: a.dir === 'up' ? 'up' : 'down' } : {}) }));
  return { status, actions, note: clip(noEmoji(String(j.note || '')), 300), confusing: clip(noEmoji(String(j.confusing || '')), 240) };
}

// The default decision maker: the fast model, briefly.
export async function modelDecide(args) {
  const r = await generate({ model: models().fast, prompt: stepPrompt(args), thinking: 'LOW', maxOutputTokens: 1500, json: true, kind: 'tester', onWait: args.onWait });
  return { ...parseDecision(r.text), usd: r.usd || 0, ms: r.ms };
}

const describe = (a, view) => {
  const line = a.ref != null ? (view.outline.split('\n').find((l) => l.trim().startsWith(`[${a.ref}]`)) || `[${a.ref}]`).trim() : '';
  const what = clip(line.replace(/^\[\d+\]\s*/, ''), 80);
  if (a.do === 'tap') return `tap ${what || `[${a.ref}]`}`;
  if (a.do === 'type') return `type "${clip(a.text, 40)}" into ${what || `[${a.ref}]`}`;
  if (a.do === 'press') return `press ${a.key || 'Enter'}`;
  if (a.do === 'scroll') return `scroll ${a.dir || 'down'}`;
  return a.do;
};

// One goal in its own tab. Returns { goal, ok, status, calls, actions, note, trail, findings, usd }.
async function tryGoal({ goal, spec, open, decide, deadline, budget, onWait }) {
  const out = { goal, ok: false, status: 'working', calls: 0, actions: 0, note: '', trail: [], findings: [], usd: 0 };
  let driver;
  try {
    driver = await open();
  } catch (e) {
    out.status = 'failed';
    out.note = `could not open the app: ${clip(e.message, 160)}`;
    return out;
  }
  const history = [];
  const confusing = [];
  let deadTaps = 0;
  try {
    let errors = driver.errors();
    if (errors.length) out.findings.push({ severity: 'high', goal, problem: `The app reports errors as soon as it opens: ${clip(errors[0], 200)}`, evidence: errors.slice(0, 3).join(' | ') });
    for (let call = 0; call < CAPS.callsPerGoal; call++) {
      if (Date.now() > deadline || budget.left() <= 0) {
        out.status = 'capped';
        break;
      }
      const view = await driver.observe();
      const dec = await decide({ spec, goal, view, history, errors, onWait });
      out.calls++;
      out.usd += dec.usd || 0;
      budget.spend(dec.usd || 0);
      if (dec.confusing && dec.confusing.length > 8) confusing.push(dec.confusing);
      if (dec.status === 'done') {
        out.ok = true;
        out.status = 'done';
        out.note = dec.note;
        break;
      }
      if (dec.status === 'stuck' || dec.status === 'broken') {
        out.status = dec.status;
        out.note = dec.note;
        break;
      }
      if (!dec.actions.length) {
        out.status = 'stuck';
        out.note = dec.note || 'did not know what to do next';
        break;
      }
      for (const a of dec.actions) {
        const r = await driver.act(a);
        out.actions++;
        const say = describe(a, view);
        const result = !r.ok ? `failed: ${r.detail}` : a.do === 'tap' && !r.changed ? 'nothing changed on the screen' : 'ok';
        if (a.do === 'tap' && r.ok && !r.changed) deadTaps++;
        history.push({ say, result });
        out.trail.push(`${say} -> ${result}`);
        if (!r.ok) break;
      }
      errors = driver.errors();
      if (errors.length) out.findings.push({ severity: 'high', goal, problem: `Errors after "${history.at(-1)?.say}": ${clip(errors[0], 200)}`, evidence: out.trail.slice(-4).join(' | ') });
    }
    if (out.status === 'working') out.status = 'capped';
    if (out.status === 'broken') out.findings.push({ severity: deadTaps || out.findings.length ? 'high' : 'medium', goal, problem: `Trying to "${clip(goal, 90)}": ${out.note || 'something did not work'}`, evidence: out.trail.slice(-5).join(' | ') });
    else if (out.status === 'stuck') out.findings.push({ severity: 'medium', goal, problem: `Could not see how to "${clip(goal, 90)}": ${out.note || 'no obvious way'}`, evidence: out.trail.slice(-5).join(' | ') || 'on the first screen' });
    if (confusing.length && (out.status !== 'done' || out.calls >= 4)) out.findings.push({ severity: 'medium', goal, problem: `Confusing: ${confusing[0]}`, evidence: out.trail.slice(-3).join(' | ') });
    if (!out.ok && out.status !== 'capped') out.shot = await driver.shot();
  } catch (e) {
    out.status = 'failed';
    out.note = clip(e.message, 200);
  } finally {
    await driver.close();
  }
  return out;
}

// Runs every goal side by side. open() gives a fresh driver for one goal (harness.openDriver in real use);
// decide() is the model (stubbed in tests). Returns { goals, findings, usd, ms, calls, actions }.
export async function runTester({ spec, open, decide = modelDecide, caps = {}, onWait, goals } = {}) {
  const started = Date.now();
  const cap = { ...CAPS, ...caps };
  const list = (goals || pickGoals(spec, cap.goals)).slice(0, cap.goals);
  let spent = 0;
  const budget = { left: () => cap.usd - spent, spend: (x) => (spent += x) };
  const deadline = started + cap.ms;
  const results = await Promise.all(list.map((goal) => tryGoal({ goal, spec, open, decide, deadline, budget, onWait })));
  const findings = [];
  // The same complaint from several goals, in other words, counts once (a "Confusing" note at most once).
  for (const r of results)
    for (const f of r.findings) {
      const confusing = /^Confusing:/.test(f.problem);
      if (findings.some((x) => x.problem === f.problem || similarity(x.problem, f.problem) >= 0.5 || (confusing && /^Confusing:/.test(x.problem)))) continue;
      findings.push(f);
    }
  return {
    goals: results.map(({ findings: _, shot, ...r }) => ({ ...r, trail: r.trail.slice(-8) })),
    shots: results.filter((r) => r.shot).map((r) => ({ goal: r.goal, shot: r.shot })),
    findings: findings.slice(0, 6),
    usd: +spent.toFixed(5),
    ms: Date.now() - started,
    calls: results.reduce((n, r) => n + r.calls, 0),
    actions: results.reduce((n, r) => n + r.actions, 0),
  };
}

// The tester's findings as lines for the fixer.
export function findingsText(t) {
  if (!t?.findings?.length) return '';
  return t.findings.map((f) => `- (${f.severity}) ${f.problem}${f.evidence ? `\n  What it did: ${clip(f.evidence, 400)}` : ''}`).join('\n');
}
