// One limiter for every proactive offer ("want me to make you...?"), whoever makes it: the weekly idea, an
// offer he planned in his nightly reflection, a usage-based improvement from the workshop. At most one
// proactive offer a week across all of them, and an idea she said no to is never offered again.
// Offers she asked for ("what could you build me?") don't count toward the week, but declined ideas still
// stay declined. Stored in data/offers.json: { offers: [{ key, kind, text, proactive, at, answer, answeredAt }] }.
//
// API for every module that offers things:
//   canOffer()                                   may a proactive offer be made now?
//   recordOffer({ kind, key, text, proactive })  an offer was made (proactive by default)
//   recordAnswer(key, yes)                       she said yes (true) or no (false)
//   wasDeclined(keyOrText)                       did she already say no to this (same key, or the same idea in other words)?
import { dataPath, readJSON, writeJSON, clip, slugify } from './util.js';
import { similarity } from './lessons.js';

const FILE = dataPath('offers.json');
export const WEEK_MS = 7 * 86400_000;
const MAX = 200;

const load = () => {
  const d = readJSON(FILE, {});
  return { offers: Array.isArray(d.offers) ? d.offers : [] };
};
const save = (d) => writeJSON(FILE, { offers: d.offers.slice(-MAX) });

// A stable key for an idea from its words ("idea:a-sunday-recipe-box").
export function ideaKey(text) {
  return `idea:${slugify(String(text || ''), 48)}`;
}

export function offers() {
  return load().offers;
}

export function lastProactiveOffer() {
  return load().offers.filter((o) => o.proactive !== false).at(-1) || null;
}

// True when no proactive offer was made in the last seven days.
export function canOffer({ now = Date.now() } = {}) {
  const last = lastProactiveOffer();
  return !last || now - Date.parse(last.at) >= WEEK_MS;
}

// Records an offer. Returns { ok, key } or { ok: false, reason } when it may not be made (the week's offer is
// used up, or she already said no to it). `force` records it anyway (an offer already said out loud).
export function recordOffer({ kind = 'idea', key, text = '', proactive = true, now = Date.now(), force = false } = {}) {
  key = String(key || ideaKey(text)).slice(0, 120);
  if (!force) {
    if (proactive && !canOffer({ now })) return { ok: false, reason: 'week' };
    if (wasDeclined(key) || (text && wasDeclined(text))) return { ok: false, reason: 'declined' };
  }
  const d = load();
  d.offers.push({ key, kind: clip(kind, 30), text: clip(String(text || '').replace(/\s+/g, ' ').trim(), 400), proactive: proactive !== false, at: new Date(now).toISOString(), answer: null });
  save(d);
  return { ok: true, key };
}

// Her answer to the newest offer with this key (or, if none, remembered on its own so it is never offered).
export function recordAnswer(key, yes, { text = '', now = Date.now() } = {}) {
  key = String(key || ideaKey(text)).slice(0, 120);
  const d = load();
  let o = d.offers.findLast((x) => x.key === key);
  if (!o) {
    o = { key, kind: 'idea', text: clip(String(text || '').trim(), 400), proactive: false, at: new Date(now).toISOString(), answer: null };
    d.offers.push(o);
  }
  o.answer = yes ? 'yes' : 'no';
  o.answeredAt = new Date(now).toISOString();
  save(d);
  return { ok: true };
}

// Same key, or the same idea said another way (word overlap), among the ones she said no to.
export function wasDeclined(keyOrText) {
  const q = String(keyOrText || '').trim();
  if (!q) return false;
  const no = load().offers.filter((o) => o.answer === 'no');
  if (no.some((o) => o.key === q)) return true;
  const words = q.replace(/^[a-z]+:/, '').replace(/-/g, ' ');
  return no.some((o) => similarity(o.text || o.key.replace(/^[a-z]+:/, '').replace(/-/g, ' '), words) >= 0.6);
}

// What she said no to, newest first, for prompts that come up with ideas.
export function declinedIdeas(n = 12) {
  return load()
    .offers.filter((o) => o.answer === 'no')
    .reverse()
    .slice(0, n)
    .map((o) => o.text || o.key);
}
