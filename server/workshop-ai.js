// Model calls for the workshop: one place for retries, thinking levels, streaming and spend.
import { ai, record, assertBudget } from './gemini.js';
import { config } from './config.js';
import { sleep, log } from './util.js';

// Gemini bills prompt tokens it served from its cache at a fraction of the normal price. The spend guard
// only knows list prices, so cached tokens are counted at a quarter (a conservative estimate).
export function billable(usage) {
  if (!usage) return usage;
  const cached = usage.cachedContentTokenCount || 0;
  if (!cached) return usage;
  return { ...usage, promptTokenCount: Math.max(0, (usage.promptTokenCount || 0) - cached * 0.75) };
}

export function models() {
  const m = config().models;
  return { big: m.builder, fast: m.fast };
}

const LEVELS = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'];
const unsupported = new Map(); // model -> set of thinking levels it refused

function thinkingFor(model, level) {
  if (!level) return undefined;
  const bad = unsupported.get(model);
  let i = LEVELS.indexOf(level);
  while (i > 0 && bad?.has(LEVELS[i])) i++;
  if (i >= LEVELS.length) i = LEVELS.indexOf('LOW');
  while (bad?.has(LEVELS[i]) && i < LEVELS.length - 1) i++;
  return LEVELS[i];
}

// A dropped or hung connection, as opposed to the model refusing or failing.
export const isNetworkError = (e) => !!e?.stalled || /fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket|terminated|network/i.test(e?.message);

// Busy or failing servers get 4 tries; a dropped connection (the Wi-Fi blinking) gets 6, about 45 s in all.
export async function withRetry(fn, onWait) {
  let wait = 1500;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const status = e?.status;
      const network = isNetworkError(e);
      if (e?.cancelled || e?.partial || attempt >= (network ? 6 : 4) || !(status === 429 || status >= 500 || network)) throw e;
      onWait?.(status, wait);
      await sleep(wait);
      wait = Math.min(wait * 2, 20_000);
    }
  }
}

// A call that goes quiet is cut off and retried: nothing at all within firstMs (thought summaries count, and
// the first one comes within seconds), or nothing new for idleMs. A hung connection can never hold a build.
export const STALL = { firstMs: 90_000, idleMs: 90_000 };

// One model call. With onText, streams text (not thoughts) as it arrives. Returns { text, parts, usage, usd, ms }.
// signal: an AbortSignal that cancels it (not retried).
export async function generate({ model, system, contents, prompt, parts, thinking = 'LOW', includeThoughts = false, maxOutputTokens = 16384, json = false, kind = 'build', onText, onThought, onWait, tools, signal }) {
  assertBudget();
  model ||= models().fast;
  contents ||= [{ role: 'user', parts: parts || [{ text: prompt }] }];
  const started = Date.now();
  const level = thinkingFor(model, thinking);
  const cfg = () => ({
    systemInstruction: system,
    maxOutputTokens,
    // Every call is streamed and asks for thought summaries: they arrive while the model thinks, which tells the
    // stall watchdog it is still working. Callers only see them if they asked (includeThoughts / onThought).
    ...(level ? { thinkingConfig: { thinkingLevel: thinkingFor(model, thinking), includeThoughts: true } } : {}),
    ...(json ? { responseMimeType: 'application/json' } : {}),
    ...(tools ? { tools } : {}),
  });
  const call = async () => {
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
    // The watchdog: aborts the request when it goes quiet; every chunk that arrives pushes it back.
    const ctl = new AbortController();
    let timer = null;
    let stalled = false;
    const arm = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        ctl.abort();
      }, ms);
    };
    const onCancel = () => ctl.abort();
    signal?.addEventListener('abort', onCancel, { once: true });
    arm(STALL.firstMs);
    const seen = { text: false, any: false };
    try {
      return await request(arm, ctl.signal, seen);
    } catch (e) {
      // Text already streamed to the caller cannot be taken back, so a broken stream is not retried.
      const partial = seen.text ? { partial: true } : {};
      if (signal?.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true, ...partial });
      if (stalled) throw Object.assign(new Error(`the model stopped answering (${Math.round((seen.any ? STALL.idleMs : STALL.firstMs) / 1000)} s without a word)`), { stalled: true, ...partial });
      if (seen.text) Object.assign(e, partial);
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCancel);
    }
  };
  // Streamed even when the caller wants the whole answer: then nothing has gone out yet if it breaks, so it is retried.
  const request = async (arm, abortSignal, seen) => {
    const stream = await ai.models.generateContentStream({ model, contents, config: { ...cfg(), abortSignal } });
    const all = [];
    let usage = null;
    let text = '';
    let finish;
    let grounding;
    for await (const chunk of stream) {
      arm(STALL.idleMs);
      seen.any = true;
      if (chunk.usageMetadata) usage = chunk.usageMetadata;
      const c = chunk.candidates?.[0];
      if (c?.finishReason) finish = c.finishReason;
      // (a Google search: what was searched and the pages it came from)
      if (c?.groundingMetadata) grounding = c.groundingMetadata;
      for (const p of c?.content?.parts || []) {
        if (p.thought && !includeThoughts && !onThought) continue;
        all.push(p);
        if (p.thought && p.text) onThought?.(p.text);
        else if (typeof p.text === 'string' && p.text) {
          text += p.text;
          if (onText) seen.text = true;
          onText?.(p.text);
        }
      }
    }
    return { parts: all, usage, text, finish, ...(grounding ? { grounding } : {}) };
  };
  let out;
  try {
    out = await withRetry(call, onWait);
  } catch (e) {
    // A model that does not know this thinking level answers 400; remember and step to the next one.
    if (e?.status === 400 && level && /thinking/i.test(String(e?.message))) {
      if (!unsupported.has(model)) unsupported.set(model, new Set());
      unsupported.get(model).add(level);
      log('thinking level not supported', model, level);
      return generate({ model, system, contents, thinking, includeThoughts, maxOutputTokens, json, kind, onText, onThought, onWait, tools, signal });
    }
    throw e;
  }
  const usd = record(kind, model, billable(out.usage));
  return { ...out, usd, ms: Date.now() - started, cached: out.usage?.cachedContentTokenCount || 0, promptTokens: out.usage?.promptTokenCount || 0, outTokens: (out.usage?.candidatesTokenCount || 0) + (out.usage?.thoughtsTokenCount || 0) };
}

// Parses JSON that a model wrapped in fences or chatter. Returns null if there is none.
export function parseJSONLoose(raw) {
  const s = String(raw ?? '').trim();
  const tries = [s, s.replace(/^```(?:json)?\s*|\s*```$/g, '')];
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(s.slice(a, b + 1));
  for (const t of tries) {
    try {
      return JSON.parse(t);
    } catch {}
  }
  return null;
}
