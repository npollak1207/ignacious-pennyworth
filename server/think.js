// Thinking harder when it matters. For hard questions (advice, planning, comparing options, multi-step
// reasoning, maths) the conversation hands the question, plus what he knows that bears on it, to the big model
// with high thinking, and gets back a short answer he then says in his own voice.
// - Capped per day in count and dollars (config.think), and never past the daily budget.
// - At most about 25 seconds. The big model starts at once; if it hasn't answered after hedgeSec (8 s) the fast
//   model starts too, as a backup. The big model's answer wins if it comes by preferBigSec (20 s); after that
//   the backup's answer is used. If the big model is rate limited (429) or fails, the backup starts at once.
//   A 429 rests the big model for a while (Tier 1 keys have tight per-minute limits), so the next deep thought
//   goes straight to the fast model.
// Daily counts live in data/think.json.
import { ai, record, textOf, spendToday } from './gemini.js';
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, log, today, noEmoji } from './util.js';

const FILE = dataPath('think.json');
export const THINK_DEFAULTS = { perDay: 20, usdPerDay: 1, timeoutSec: 25, hedgeSec: 8, preferBigSec: 20 };

export function thinkLimits() {
  const t = { ...THINK_DEFAULTS, ...(config().think || {}) };
  const timeoutMs = Math.max(5, Math.min(60, +t.timeoutSec || 25)) * 1000;
  const ms = (v, d) => Math.max(0, Math.min(timeoutMs, (Number.isFinite(+v) ? +v : d) * 1000));
  return { perDay: Math.max(0, +t.perDay || 0), usdPerDay: Math.max(0, +t.usdPerDay || 0), timeoutMs, hedgeMs: ms(t.hedgeSec, 8), preferBigMs: ms(t.preferBigSec, 20) };
}

const load = () => {
  const d = readJSON(FILE, {});
  return { days: d.days && typeof d.days === 'object' ? d.days : {}, resting: d.resting && typeof d.resting === 'object' ? d.resting : {} };
};
const save = (d) => {
  const keys = Object.keys(d.days).sort();
  while (keys.length > 30) delete d.days[keys.shift()];
  writeJSON(FILE, d);
};

export function thinkToday() {
  const day = load().days[today(config().timezone)] || { n: 0, usd: 0, fast: 0 };
  const lim = thinkLimits();
  return { ...day, perDay: lim.perDay, usdPerDay: lim.usdPerDay, capped: day.n >= lim.perDay || day.usd >= lim.usdPerDay };
}

// May he think deeply now? { ok } or { ok: false, why }.
export function canThink() {
  if (spendToday().sleepy) return { ok: false, why: 'budget' };
  const t = thinkToday();
  if (t.n >= t.perDay) return { ok: false, why: 'count' };
  if (t.usd >= t.usdPerDay) return { ok: false, why: 'dollars' };
  return { ok: true };
}

function count(usd, fast) {
  const d = load();
  const day = (d.days[today(config().timezone)] ||= { n: 0, usd: 0, fast: 0 });
  day.n += 1;
  day.usd = +(day.usd + (usd || 0)).toFixed(5);
  if (fast) day.fast += 1;
  save(d);
}

export function isRateLimit(e) {
  const m = String(e?.message || e || '');
  return e?.status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(m);
}

// The big model rests after a 429 until Google says it may try again (a minute if it doesn't say). Typed
// chat uses the same rest to answer with the fast model meanwhile.
export function restUntil(model) {
  return +(load().resting[model] || 0);
}
export function rest(model, e, now = Date.now()) {
  const wait = Math.min(600, +(/retryDelay"?:\s*"?(\d+)s/.exec(String(e?.message || ''))?.[1] || 60));
  const d = load();
  d.resting[model] = now + wait * 1000;
  save(d);
  log('deep thinking: model resting after a rate limit', model, `${wait}s`);
}

// Swappable in tests: one model call. Returns { text, usage }.
export const thinker = {
  async ask({ model, system, prompt, level, maxOutputTokens, signal }) {
    const resp = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { systemInstruction: system, maxOutputTokens, thinkingConfig: { thinkingLevel: level }, responseMimeType: 'application/json', abortSignal: signal },
    });
    return { text: textOf(resp), usage: resp.usageMetadata };
  },
};

function systemFor(mode) {
  const c = config();
  const words = mode === 'live' ? 80 : 110;
  const british = /^en-GB$/i.test(c.accent || '');
  return `You are the careful, deep-thinking part of ${c.bearName}, a warm teddy-bear companion who talks with ${c.herName} ${mode === 'live' ? 'out loud' : 'in a typed chat'}. The conversation hands you a hard question she asked and what he knows that bears on it. Think it through properly: check every fact and number against what you are given, do the maths step by step, weigh the real options against what matters to her, and consider how she feels.
Then write what he will say: at most ${words} words of plain spoken English${british ? ' (British spelling)' : ''}, no lists, no markdown, no emoji. Lead with the answer or your honest recommendation, then the one or two reasons that matter most, with the key numbers. Be decisive when the facts allow it; if one missing thing would change the answer, say what it is. Use only the facts given here and general knowledge; never invent details about her life.
Answer with JSON only: {"answer": "...", "ask_back": "a short question to ask her next ONLY if one missing fact would change the answer or she has to choose; usually empty"}`;
}

// question: what she asked, in full. context: anything from the conversation that matters (options she gave,
// numbers). brief: what he knows about her that bears on it (memories, life map, calendar, recent chat).
// Never throws. Returns { ok, answer, ask_back, model, ms, usd, fellBack } or { ok: false, capped|error, note }.
export async function thinkDeeply({ question, context = '', brief = '', mode = 'text', signal } = {}) {
  question = clip(String(question || '').trim(), 1500);
  if (!question) return { ok: false, error: 'What should I think about?' };
  const may = canThink();
  if (!may.ok) {
    return { ok: false, capped: true, note: may.why === 'budget' ? "Today's budget is used up; answer briefly from what you know." : "You've done all the deep thinking you can today; answer from what you know, briefly and honestly, and offer to think it over properly tomorrow." };
  }
  const c = config();
  const lim = thinkLimits();
  const t0 = Date.now();
  const prompt = `Her question: ${question}${context ? `\nFrom the conversation: ${clip(context, 1500)}` : ''}\n\nWhat you know that may bear on it:\n${clip(brief || '(nothing special)', 6000)}\n\nIt is ${new Intl.DateTimeFormat('en-US', { timeZone: c.timezone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date())} where she is.`;
  const system = systemFor(mode);
  const big = c.models.think || c.models.chat;
  const fast = c.models.fast;
  const all = new AbortController();
  let usd = 0;
  let lastErr = null;

  const start = (model, level) => {
    const run = { model, failed: false, answer: null };
    const ctl = new AbortController();
    all.signal.addEventListener('abort', () => ctl.abort());
    run.p = Promise.race([
      thinker.ask({ model, system, prompt, level, maxOutputTokens: 8192, signal: ctl.signal }),
      new Promise((_, rej) => ctl.signal.addEventListener('abort', () => rej(new Error('stopped')))),
    ]).then(
      (r) => {
        usd += record('think', model, r.usage) || 0;
        const out = parse(r.text);
        if (!out.answer) throw new Error('no answer came back');
        run.answer = { ...out, model };
        return run.answer;
      },
    );
    run.p.catch((e) => {
      run.failed = true;
      if (all.signal.aborted) return;
      lastErr = e;
      if (model === big && isRateLimit(e)) rest(big, e);
      log('deep thinking', model, clip(e.message, 160));
    });
    return run;
  };

  const result = await new Promise((resolve) => {
    let done = false;
    let bigRun = null;
    let fastRun = null;
    const timers = [];
    const finish = (r) => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      all.abort();
      resolve(r);
    };
    const failNow = () => finish({ ok: false, error: clip(lastErr?.message || 'no time left', 160), note: 'The deep think did not finish in time. Give her your best short answer now, and offer to think it over properly.' });
    const startFast = () => {
      if (fastRun || done) return;
      fastRun = start(fast, 'MEDIUM');
      fastRun.p.then(
        (a) => {
          // The big model still has until preferBigSec to give its (better) answer.
          if (!bigRun || bigRun.failed || Date.now() - t0 >= lim.preferBigMs) finish(a);
        },
        () => {
          if (!bigRun || bigRun.failed) failNow();
        },
      );
    };
    if (big !== fast && restUntil(big) <= Date.now()) {
      bigRun = start(big, 'HIGH');
      bigRun.p.then(finish, () => {
        if (fastRun?.answer) finish(fastRun.answer);
        else if (fastRun?.failed) failNow();
        else startFast();
      });
      timers.push(setTimeout(startFast, lim.hedgeMs));
      timers.push(setTimeout(() => fastRun?.answer && finish(fastRun.answer), lim.preferBigMs));
    } else startFast();
    timers.push(setTimeout(() => (fastRun?.answer ? finish(fastRun.answer) : (lastErr = new Error('too slow'), failNow())), lim.timeoutMs));
    if (signal?.aborted) finish({ ok: false, error: 'cancelled' });
    signal?.addEventListener?.('abort', () => finish({ ok: false, error: 'cancelled' }));
  });

  if (result.answer) {
    const fellBack = result.model !== big;
    count(usd, fellBack);
    return { ok: true, answer: result.answer, ask_back: result.ask_back, model: result.model, ms: Date.now() - t0, usd: +usd.toFixed(5), fellBack };
  }
  if (usd) count(usd, true);
  return result;
}

export function parse(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try {
    const j = JSON.parse(raw);
    return { answer: clip(noEmoji(String(j.answer || '')).replace(/\s+/g, ' ').trim(), 1200), ask_back: clip(noEmoji(String(j.ask_back || '')).trim(), 200) };
  } catch {
    // Not JSON: take the text itself as the answer.
    return { answer: clip(noEmoji(raw).replace(/[*#_`]+/g, '').replace(/\s+/g, ' ').trim(), 1200), ask_back: '' };
  }
}
