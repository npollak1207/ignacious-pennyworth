// He builds while she talks. As soon as she starts describing an app idea, the conversation calls
// prepare_build (it returns at once) and the spec, and the sketches for a big idea, are made in the background.
// When she says yes and build_skill starts, the build takes the prepared spec if the request still matches it
// (same idea, at most a few new details); otherwise the preparation is discarded. Speculative spending has its
// own small daily cap, so talking about ideas can never run up the bill.
import { makeSpec } from './spec.js';
import { wantsSketches, makeSketches } from './sketch.js';
import { tokens } from './lessons.js';
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, today, id as newId, clip, log } from './util.js';
import { spendToday } from './gemini.js';

const FILE = dataPath('prepared.json');
const KEEP_MS = 30 * 60_000;
export const MAX_PER_DAY = 8;
const MAX_RESPECS = 3; // per idea, as she keeps adding details

const entries = new Map(); // id -> { id, request, kind, nameHint, at, status, spec, sketches, usd, specP, respecs }

export function capUsd() {
  return Math.max(0, Math.min(2, +config().budget?.speculativeUsd || 0.25));
}

function day() {
  const d = readJSON(FILE, {});
  const t = today(config().timezone);
  return d.day === t ? d : { day: t, count: 0, usd: 0, reused: 0, discarded: 0 };
}
function bump(patch) {
  const d = day();
  for (const [k, v] of Object.entries(patch)) d[k] = +((d[k] || 0) + v).toFixed(5);
  writeJSON(FILE, d);
  return d;
}

export function preparedStats() {
  return { ...day(), cap: capUsd(), active: [...entries.values()].map(({ id, request, status, at, usd }) => ({ id, request: clip(request, 120), status, at, usd })) };
}

// How well a prepared request covers the final one, 0..1: the share of the prepared idea's distinctive words
// (not "app", "make", "track"...) that the final request still has. The final one may add details (the writer
// sees the final request anyway); a lot of new detail lowers the score, and a different subject drops it to 0.
const GENERIC = new Set(['app', 'apps', 'small', 'little', 'simple', 'tiny', 'quick', 'cute', 'nice', 'lovely', 'make', 'build', 'create', 'want', 'would', 'like', 'could', 'something', 'thing', 'things', 'track', 'tracker', 'log', 'logg', 'list', 'keep', 'she', 'her', 'me', 'my', 'daily', 'each', 'every', 'see', 'add', 'page', 'screen', 'help', 'way', 'let', 'lets', 'where', 'which', 'when', 'what', 'also', 'maybe', 'one', 'some', 'new', 'own', 'name']);
const words = (t) => new Set(tokens(t).filter((w) => !GENERIC.has(w)));
export function matchScore(prepared, final) {
  const a = words(prepared);
  const b = words(final);
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  const covered = both / a.size;
  const extra = b.size - both;
  return +(covered * (extra <= 10 ? 1 : 10 / extra)).toFixed(3);
}
export const REUSE_AT = 0.55;
const SAME_IDEA_AT = 0.4;

function prune() {
  const now = Date.now();
  for (const [k, e] of entries) if (now - e.at > KEEP_MS) entries.delete(k);
}

// Starts (or refreshes) the background preparation. Never throws and never waits for the model.
// Returns { ok, id, status, note } for the conversation.
export function prepareBuild({ request, kind, nameHint } = {}, { spec: specFn = makeSpec, sketches: sketchFn = makeSketches, render } = {}) {
  request = clip(String(request || '').trim(), 2000);
  if (request.length < 12) return { ok: false, note: 'Not enough to go on yet; keep listening.' };
  if (config().speculative === false) return { ok: false, note: 'Preparing ahead is switched off.' };
  prune();
  // The same idea with more details: refresh it (a few times at most) instead of starting another.
  const same = [...entries.values()].find((e) => matchScore(e.request, request) >= SAME_IDEA_AT && (!kind || !e.kind || e.kind === kind));
  if (same && same.request === request) return { ok: true, id: same.id, status: same.status, note: 'Already thinking it through.' };
  const d = day();
  if (d.count >= MAX_PER_DAY || d.usd >= capUsd()) return { ok: false, capped: true, note: 'I have done enough thinking ahead today; I will plan it when she says yes.' };
  if (spendToday().left < 0.5) return { ok: false, capped: true, note: 'Saving the budget for real builds today.' };
  if (same && same.respecs >= MAX_RESPECS) return { ok: true, id: same.id, status: same.status, note: 'Still thinking it through.' };
  const e = same || { id: newId('p'), respecs: 0 };
  Object.assign(e, { request, kind: kind || e.kind, nameHint: nameHint || e.nameHint, at: Date.now(), status: 'planning', spec: null, sketches: null, error: null });
  e.respecs++;
  e.usd ||= 0;
  entries.set(e.id, e);
  bump({ count: 1 });
  const mine = Symbol('run');
  e.run = mine;
  e.specP = (async () => {
    const r = await specFn({ request, kind: e.kind, nameHint: e.nameHint, revision: false });
    e.usd += r.usd || 0;
    bump({ usd: r.usd || 0 });
    if (e.run !== mine) return null; // a newer description replaced this one
    e.spec = r.spec;
    if (r.spec?.feasible && wantsSketches(r.spec, { origin: 'prepared' }) && day().usd < capUsd()) {
      e.status = 'sketching';
      const sk = await sketchFn({ spec: r.spec, request, render }).catch((err) => ({ variants: [], usd: 0, error: err.message }));
      e.usd += sk.usd || 0;
      bump({ usd: sk.usd || 0 });
      if (e.run === mine && sk.variants?.length) e.sketches = sk;
    }
    if (e.run === mine) e.status = 'ready';
    return e.spec;
  })().catch((err) => {
    e.status = 'failed';
    e.error = clip(err.message, 200);
    log('prepare failed', err.message);
    return null;
  });
  return { ok: true, id: e.id, status: e.status, note: 'Thinking it through quietly in the background. Keep talking; when she says yes, call build_skill as usual.' };
}

// The build asks for a prepared spec matching its request. The best match is handed over (and removed);
// every other preparation is discarded, since she has moved on to building.
export function claimPrepared({ request, kind } = {}) {
  prune();
  let best = null;
  let bestScore = 0;
  for (const e of entries.values()) {
    if (e.status === 'failed') continue;
    if (kind && e.kind && e.kind !== kind && !(e.spec && e.spec.kind === kind)) continue;
    const s = matchScore(e.request, request);
    if (s > bestScore) {
      best = e;
      bestScore = s;
    }
  }
  const take = best && bestScore >= REUSE_AT ? best : null;
  const dropped = [...entries.values()].filter((e) => e !== take).length;
  entries.clear();
  if (dropped) bump({ discarded: dropped });
  if (take) bump({ reused: 1 });
  return take ? { ...take, score: +bestScore.toFixed(2) } : null;
}

export function _reset() {
  entries.clear();
}
