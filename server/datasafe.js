// Her data survives every change. Before a new version of a skill she already uses can reach her (a build,
// a revision, a quick tweak or a repair), it is opened with a copy of her real saved data next to the version
// she has now, and checked without any model:
//   loads      no errors, nothing blank
//   renders    the saved items the old version showed on its first screen are still there (counts and key
//              values, read from the DOM)
//   abilities  every ability that worked on her data still works on it and returns something valid
//   lossless   whatever the new code writes back on load (a migration) still holds every value she had
// Her real data never leaves this computer and never reaches a model. Failures are described to the workshop
// by shape and counts only, and reproduced on a synthetic twin (same shape, made-up values) that the fixer may
// see and use in a test. The AI tester (tester.js) only ever sees synthetic data.
import { runToolWithDoors } from './sandbox.js';
import { clip } from './util.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const IDENT = /^[a-zA-Z_$][\w$.:-]{0,48}$/;

// ---------- shape (structure only, never values) ----------
export function isEmptyStorage(st) {
  if (!st || typeof st !== 'object') return true;
  return Object.values(st).every((v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length));
}

export function stringKind(s) {
  if (ISO_TIME.test(s)) return 'datetime';
  if (ISO_DATE.test(s)) return 'date';
  if (/^data:/.test(s)) return 'dataurl';
  if (/^https?:\/\//.test(s)) return 'url';
  if (/^[a-z0-9_-]{6,40}$/i.test(s) && /\d/.test(s) && !/\s/.test(s) && !/^[a-z]+$/i.test(s)) return 'id';
  return 'text';
}

// A key that holds her data rather than being part of the app's code (a date, an id, words).
const dataKey = (k) => !IDENT.test(k) || ISO_DATE.test(k) || /^\d/.test(k) || /\d{4,}/.test(k);

export function shapeOf(v, depth = 0) {
  if (v === null || v === undefined) return { t: 'null' };
  if (Array.isArray(v)) {
    const of = v.slice(0, 40).map((x) => shapeOf(x, depth + 1));
    return { t: 'array', of: mergeShapes(of) };
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    if (depth > 5) return { t: 'object', fields: {} };
    if (keys.length && keys.filter(dataKey).length >= Math.max(1, keys.length * 0.5)) {
      // A map keyed by data (dates, ids): its keys are values.
      const kk = keys.slice(0, 40).map((k) => (ISO_DATE.test(k) ? 'date' : ISO_TIME.test(k) ? 'datetime' : /^\d+$/.test(k) ? 'number' : 'text'));
      return { t: 'map', key: kk.every((x) => x === kk[0]) ? kk[0] : 'text', of: mergeShapes(keys.slice(0, 40).map((k) => shapeOf(v[k], depth + 1))) };
    }
    const fields = {};
    for (const k of keys.slice(0, 40)) fields[k] = { ...shapeOf(v[k], depth + 1), seen: 1 };
    return { t: 'object', fields, n: 1 };
  }
  if (typeof v === 'string') return { t: 'string', kind: stringKind(v) };
  if (typeof v === 'number') return { t: 'number', int: Number.isInteger(v) };
  if (typeof v === 'boolean') return { t: 'boolean' };
  return { t: typeof v };
}

function mergeShapes(list) {
  if (!list.length) return { t: 'unknown' };
  const objs = list.filter((s) => s.t === 'object');
  if (objs.length === list.length) {
    const fields = {};
    for (const o of objs) {
      for (const [k, f] of Object.entries(o.fields)) {
        if (!fields[k]) fields[k] = { ...f, seen: 0 };
        else if (fields[k].t !== f.t) fields[k] = { t: 'mixed', seen: fields[k].seen };
        else if (f.t === 'string' && fields[k].kind !== f.kind) fields[k].kind = 'text';
        fields[k].seen += 1;
      }
    }
    return { t: 'object', fields, n: objs.length };
  }
  const t = new Set(list.map((s) => s.t));
  if (t.size === 1) return list[0];
  return { t: 'mixed', of: [...t] };
}

function shapeLine(s) {
  switch (s.t) {
    case 'array':
      return `a list of ${shapeLine(s.of)}`;
    case 'map':
      return `a map from ${s.key} keys to ${shapeLine(s.of)}`;
    case 'object': {
      const f = Object.entries(s.fields || {}).map(([k, v]) => `${dataKey(k) ? '<key>' : k}${s.n && v.seen < s.n ? '?' : ''}: ${shapeLine(v)}`);
      return `{${f.join(', ')}}`;
    }
    case 'string':
      return s.kind;
    case 'number':
      return 'number';
    case 'mixed':
      return `mixed (${(s.of || []).join('/')})`;
    default:
      return s.t;
  }
}

// The shape of her saved data as plain text the workshop may read: keys and field names (code-defined),
// value kinds, "?" for fields only some items have. No values, no counts.
export function shapeText(storage) {
  if (isEmptyStorage(storage)) return '';
  return Object.entries(storage)
    .slice(0, 30)
    .map(([k, v]) => `- ${dataKey(k) && !/^db:/.test(k) ? '<a key holding her data>' : k}: ${shapeLine(shapeOf(v))}`)
    .join('\n');
}

// ---------- synthetic twin ----------
// Same keys, same structure, same optional fields, made-up values. Lists are clamped to 2..6 items, so not
// even her counts are copied.
export function twin(storage, { seed = 7 } = {}) {
  let r = seed >>> 0 || 7;
  const rnd = () => ((r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296);
  let n = 0;
  const base = Date.UTC(2026, 0, 12, 9, 30);
  const word = (k) => {
    const name = String(k || 'item').replace(/[^a-zA-Z]+/g, ' ').trim().split(' ').pop() || 'item';
    return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
  };
  const str = (orig, field) => {
    n++;
    switch (stringKind(orig)) {
      case 'datetime':
        return new Date(base + n * 86400000 + Math.floor(rnd() * 3600) * 1000).toISOString();
      case 'date':
        return new Date(base + n * 86400000).toISOString().slice(0, 10);
      case 'dataurl':
        return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN89+5dPQAJIgOy8JcCcQAAAABJRU5ErkJggg==';
      case 'url':
        return `https://example.org/sample-${n}`;
      case 'id':
        return `t${n}x${Math.floor(rnd() * 1e6).toString(36)}`;
      default: {
        // Keep the length roughly (short labels stay short, notes stay long) but never the words.
        const len = String(orig).length;
        const w = word(field);
        if (len <= 3) return `${w.slice(0, 1)}${n}`;
        if (len <= 24) return `${w} ${n}`;
        return `${w} ${n}: ${'sample words for testing '.repeat(Math.min(8, Math.ceil(len / 26))).trim()}`;
      }
    }
  };
  const num = (orig) => {
    if (!Number.isFinite(orig)) return 0;
    if (Number.isInteger(orig)) {
      const mag = Math.abs(orig) < 6 ? 5 : Math.abs(orig) < 11 ? 10 : Math.abs(orig) < 101 ? 100 : Math.abs(orig) < 1e6 ? 1000 : 0;
      if (!mag) return base + Math.floor(rnd() * 1e9); // timestamps
      return Math.sign(orig || 1) * Math.floor(rnd() * (mag + 1));
    }
    return +(rnd() * Math.max(1, Math.abs(orig) * 2)).toFixed(2);
  };
  const walk = (v, field, depth) => {
    if (v === null || v === undefined) return v;
    if (Array.isArray(v)) {
      const want = Math.max(2, Math.min(6, v.length));
      const out = [];
      for (let i = 0; i < want; i++) out.push(walk(v[i % Math.max(1, v.length)], field, depth + 1));
      return v.length ? out : [];
    }
    if (typeof v === 'object') {
      if (depth > 6) return {};
      const out = {};
      const keys = Object.keys(v);
      const isMap = keys.length && keys.filter(dataKey).length >= Math.max(1, keys.length * 0.5);
      if (isMap) {
        const take = keys.slice(0, Math.max(2, Math.min(6, keys.length)));
        for (const k of take) out[ISO_DATE.test(k) ? str(k, 'day') : /^\d+$/.test(k) ? String(num(+k)) : `key-${++n}`] = walk(v[k], k, depth + 1);
        return out;
      }
      for (const k of keys) out[k] = walk(v[k], k, depth + 1);
      return out;
    }
    if (typeof v === 'string') return str(v, field);
    if (typeof v === 'number') return num(v);
    if (typeof v === 'boolean') return rnd() < 0.5;
    return v;
  };
  const out = {};
  for (const [k, v] of Object.entries(storage || {})) out[dataKey(k) && !/^db:/.test(k) ? `key-${++n}` : k] = walk(v, k.replace(/^db:/, ''), 0);
  return out;
}

// ---------- lossless ----------
// Every value she had (strings, numbers, and object keys that hold data) as a multiset.
function pool(storage, { keysAsValues = 'data' } = {}) {
  const m = new Map();
  const add = (x) => m.set(x, (m.get(x) || 0) + 1);
  const walk = (v, depth) => {
    if (depth > 8 || v == null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (keysAsValues === 'all' || dataKey(k)) add(`s:${k}`);
        walk(x, depth + 1);
      }
      return;
    }
    if (typeof v === 'string' && v.trim()) add(`s:${v}`);
    else if (typeof v === 'number' && Number.isFinite(v)) add(`n:${v}`);
  };
  for (const [k, v] of Object.entries(storage || {})) {
    if (dataKey(k) && !/^db:/.test(k)) add(`s:${k}`);
    walk(v, 0);
  }
  return m;
}

// Paths (structure only) where a value lives, for describing a loss without the value.
function pathsOf(storage, want) {
  const out = new Set();
  const walk = (v, p, depth) => {
    if (depth > 8 || v == null || out.size > 6) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, `${p}[]`, depth + 1));
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (dataKey(k) && want.has(`s:${k}`)) out.add(`${p}.<key>`);
        walk(x, `${p}.${dataKey(k) ? '<key>' : k}`, depth + 1);
      }
      return;
    }
    const key = typeof v === 'string' ? `s:${v}` : `n:${v}`;
    if (want.has(key)) out.add(p);
  };
  for (const [k, v] of Object.entries(storage || {})) walk(v, dataKey(k) && !/^db:/.test(k) ? '<key>' : k, 0);
  return [...out];
}

// Did `after` keep every value in `before`? Values may move (a renamed key, a list turned into a map, a
// number written as text, a date written as a timestamp), but none may disappear.
export function lossless(before, after) {
  const a = pool(before);
  const b = pool(after, { keysAsValues: 'all' });
  const lost = new Map();
  let total = 0;
  for (const [k, c] of a) {
    total += c;
    let have = b.get(k) || 0;
    if (have < c) {
      // Forgiving conversions: 3 <-> "3", ISO time <-> epoch ms.
      const v = k.slice(2);
      const alt = [];
      if (k.startsWith('n:')) alt.push(`s:${v}`);
      else if (/^-?\d+(\.\d+)?$/.test(v)) alt.push(`n:${+v}`);
      if (k.startsWith('s:') && ISO_TIME.test(v) && Number.isFinite(Date.parse(v))) alt.push(`n:${Date.parse(v)}`);
      for (const x of alt) have += b.get(x) || 0;
    }
    if (have < c) lost.set(k, c - have);
  }
  const lostCount = [...lost.values()].reduce((s, x) => s + x, 0);
  return { ok: lostCount === 0, total, lost: lostCount, where: lostCount ? pathsOf(before, lost) : [] };
}

// ---------- what should show on screen ----------
const LABEL_FIELDS = /^(name|title|label|text|habit|book|item|task|note|what|word|place|person|dish|recipe|author|subject|summary|description|body|content|entry|caption)s?$/i;

// For every saved list item, the one or two short strings a screen is most likely to show (its name or
// title). Used to compare what the old and new versions show with the same data.
export function itemLabels(storage, { max = 60 } = {}) {
  const out = [];
  for (const [key, v] of Object.entries(storage || {})) {
    const list = Array.isArray(v) ? v : v && typeof v === 'object' && Object.keys(v).length && Object.keys(v).every(dataKey) ? Object.values(v) : null;
    if (!list) continue;
    list.forEach((item, i) => {
      if (out.length >= max) return;
      let labels = [];
      if (typeof item === 'string' && stringKind(item) === 'text' && item.trim().length >= 2 && item.length <= 80) labels = [item.trim()];
      else if (item && typeof item === 'object' && !Array.isArray(item)) {
        const strs = Object.entries(item).filter(([, x]) => typeof x === 'string' && stringKind(x) === 'text' && x.trim().length >= 2 && x.length <= 80);
        strs.sort((p, q) => (LABEL_FIELDS.test(q[0]) ? 1 : 0) - (LABEL_FIELDS.test(p[0]) ? 1 : 0) || p[1].length - q[1].length);
        labels = strs.slice(0, 2).map(([, x]) => x.trim());
      }
      if (labels.length) out.push({ coll: key, i, labels });
    });
  }
  return out;
}

// Compares which saved items each version showed. `seen` is { visible: bool[], present: bool[] } in the order
// of the flattened labels. Returns per-collection counts and the items the new version lost.
export function compareRender(items, oldSeen, newSeen) {
  const per = {};
  const lost = [];
  let k = 0;
  for (const it of items) {
    const idx = it.labels.map(() => k++);
    const oldShown = idx.some((j) => oldSeen.visible[j]);
    const newShown = idx.some((j) => newSeen.visible[j] || newSeen.present[j]);
    const c = (per[it.coll] ||= { items: 0, old: 0, new: 0 });
    c.items++;
    if (oldShown) c.old++;
    if (idx.some((j) => newSeen.visible[j])) c.new++;
    if (oldShown && !newShown) lost.push(it);
  }
  return { ok: lost.length === 0, per, lost };
}

// Removes anything that is her data from a message (an error text) before the workshop sees it.
export function redact(text, storage) {
  let s = String(text || '');
  const vals = new Set();
  const walk = (v, d) => {
    if (d > 8 || v == null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, d + 1));
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (dataKey(k)) vals.add(k);
        walk(x, d + 1);
      }
      return;
    }
    if (typeof v === 'string' && v.trim().length >= 3) vals.add(v.trim());
    if (typeof v === 'number' && Math.abs(v) >= 100) vals.add(String(v));
  };
  walk(storage, 0);
  for (const v of [...vals].sort((a, b) => b.length - a.length)) {
    if (s.includes(v)) s = s.split(v).join('…');
    else if (v.length > 12 && s.includes(v.slice(0, 12))) s = s.split(v.slice(0, 12)).join('…');
  }
  return s;
}

// ---------- abilities on her data ----------
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

function manifestOfFiles(files) {
  try {
    return JSON.parse(files?.['manifest.json'] || '{}');
  } catch {
    return {};
  }
}

// Every ability the old version had and the new one still declares is run on a copy of the data with both
// versions (doors closed: nothing goes to the internet or to other skills during this check).
export async function checkAbilities({ oldFiles, newFiles, storage, ctx = {} }) {
  const om = manifestOfFiles(oldFiles);
  const nm = manifestOfFiles(newFiles);
  if (!oldFiles?.['tools.js'] || !newFiles?.['tools.js']) return { ok: true, runs: [] };
  const newTools = new Set((nm.tools || []).map((t) => t.name));
  const shut = async () => ({ ok: false, error: 'not available during the data check' });
  const runs = [];
  for (const t of (om.tools || []).filter((x) => newTools.has(x.name)).slice(0, 8)) {
    const inputs = [...(nm.toolTests || []), ...(om.toolTests || [])].filter((x) => x.tool === t.name).map((x) => x.input || {});
    const seen = new Set();
    for (const input of inputs.length ? inputs : [{}]) {
      const key = JSON.stringify(input);
      if (seen.has(key) || seen.size >= 3) continue;
      seen.add(key);
      const base = { now: new Date().toISOString(), timezone: 'America/Chicago', localTime: new Date().toLocaleString('en-US'), user: { name: 'Her' }, ...ctx };
      const [o, n] = await Promise.all([
        runToolWithDoors(oldFiles['tools.js'], t.name, input, { ...base, storage: clone(storage) }, { resolve: shut }),
        runToolWithDoors(newFiles['tools.js'], t.name, input, { ...base, storage: clone(storage) }, { resolve: shut }),
      ]);
      const r = { tool: t.name, input, oldOk: !!o.ok, newOk: !!n.ok, problem: '' };
      if (o.ok && !n.ok) r.problem = `fails on her data: ${clip(redact(n.error, storage), 200)}`;
      else if (o.ok && n.ok && (n.result === null || n.result === undefined)) r.problem = 'returns nothing on her data';
      else if (o.ok && n.ok && typeof o.result?.sentence === 'string' && o.result.sentence.trim() && !(typeof n.result?.sentence === 'string' && n.result.sentence.trim())) r.problem = 'no longer returns a sentence on her data';
      else if (o.ok && n.ok && n.storage) {
        // What the old version kept, the new one must keep too.
        const oldKept = lossless(storage, o.storage || storage);
        const newKept = lossless(storage, n.storage);
        if (oldKept.ok && !newKept.ok) r.problem = `loses saved values when it runs (${newKept.lost} lost, in ${newKept.where.join(', ') || 'her data'})`;
      }
      runs.push(r);
    }
  }
  return { ok: runs.every((r) => !r.problem), runs };
}

// ---------- the whole check ----------
// probe({ frameUrl, storage, values }) loads a version in Chrome with that storage and reports
// { errors, blank, visible[], present[], storage (after), writes }. It is harness.probeWithData in real use.
// Returns { pass, skipped, problems (safe for the workshop to read), her (a plain sentence for her), stats }.
export async function checkData({ storage, oldUrl, newUrl, oldFiles, newFiles, probe, hidesData = false }) {
  const started = Date.now();
  if (isEmptyStorage(storage)) return { pass: true, skipped: 'no saved data yet', problems: [], stats: {}, ms: 0 };
  const om = manifestOfFiles(oldFiles);
  const nm = manifestOfFiles(newFiles);
  const hasUi = (m, f) => ['app', 'both'].includes(m.kind) && !!f?.['ui.html'];
  const problems = [];
  const her = [];
  const stats = { keys: Object.keys(storage).length };
  const syn = twin(storage);
  const items = itemLabels(storage);
  const synItems = itemLabels(syn);
  const flat = (list) => list.flatMap((x) => x.labels);
  const shape = shapeText(storage);

  if (hasUi(nm, newFiles) && probe) {
    const jobs = [
      probe({ frameUrl: newUrl, storage, values: flat(items) }),
      hasUi(om, oldFiles) ? probe({ frameUrl: oldUrl, storage, values: flat(items) }) : null,
      probe({ frameUrl: newUrl, storage: syn, values: flat(synItems) }),
      hasUi(om, oldFiles) ? probe({ frameUrl: oldUrl, storage: syn, values: flat(synItems) }) : null,
    ];
    const [nReal, oReal, nSyn, oSyn] = await Promise.all(jobs.map((j) => (j ? j.catch((e) => ({ failed: e.message })) : null)));
    if (nReal?.failed) {
      problems.push(`The data check could not open the new version: ${clip(nReal.failed, 160)}`);
    } else if (nReal) {
      stats.items = items.length;
      // 1. loads
      const realErrors = (nReal.errors || []).filter((e) => !(oReal?.errors || []).includes(e));
      if (realErrors.length) {
        const synErr = (nSyn?.errors || []).filter((e) => !(oSyn?.errors || []).includes(e));
        problems.push(
          `Data safety: with her real saved data (not shown to you) the new version shows errors on load: ${clip(redact(realErrors[0], storage), 220)}.${synErr.length ? ` On a synthetic copy of the same shape it says: ${clip(redact(synErr[0], storage), 200)}` : ' A synthetic copy of the same shape loads cleanly, so look at older or optional fields and odd values.'}`,
        );
        her.push('it showed errors when it opened with what you have saved');
      }
      if (nReal.blank && !oReal?.blank) {
        problems.push('Data safety: with her real saved data the new version shows a blank page.');
        her.push('it came up blank with what you have saved');
      }
      // 2. renders
      if (oReal && items.length && !hidesData) {
        const cmp = compareRender(items, oReal, nReal);
        stats.render = cmp.per;
        if (!cmp.ok) {
          const per = Object.entries(cmp.per)
            .filter(([, c]) => c.old > c.new)
            .map(([k, c]) => `${k}: the old version showed ${c.old} of the saved items, the new one shows ${c.new}`)
            .join('; ');
          let synNote = '';
          if (oSyn && nSyn && synItems.length) {
            const sc = compareRender(synItems, oSyn, nSyn);
            if (!sc.ok) synNote = ` On a synthetic copy the same thing happens: these saved values no longer appear on the first screen: ${sc.lost.slice(0, 5).map((x) => JSON.stringify(x.labels[0])).join(', ')}.`;
            else synNote = ' On a synthetic copy every item still shows, so the difference is in her real data: look for items with missing or older fields, long text, or more items than fit.';
          }
          problems.push(`Data safety: with her real saved data (${shape.split('\n').length} storage keys) ${cmp.lost.length} saved item(s) the old version showed on its first screen are missing in the new version (${per}).${synNote}`);
          her.push(`${cmp.lost.length} of the things you saved would no longer show`);
        }
      }
      // 4. lossless migration (whatever the new code wrote on load)
      if (nReal.storage && nReal.writes) {
        const ll = lossless(storage, nReal.storage);
        stats.migration = { writes: nReal.writes, kept: ll.total - ll.lost, total: ll.total };
        if (!ll.ok) {
          const synLl = nSyn?.storage ? lossless(syn, nSyn.storage) : null;
          problems.push(
            `Data safety: when the new version opens it rewrites her saved data and ${ll.lost} of ${ll.total} saved values disappear (at ${ll.where.join(', ') || 'unknown places'}). A migration must keep every value: convert, never drop.${synLl && !synLl.ok ? ` The same happens with a synthetic copy (${synLl.lost} values lost at ${synLl.where.join(', ')}).` : ''}`,
          );
          her.push('it would have rewritten your saved things and lost some of them');
        }
      }
    }
  }
  // 3. abilities
  const ab = await checkAbilities({ oldFiles, newFiles, storage });
  stats.abilities = ab.runs.length;
  for (const r of ab.runs.filter((x) => x.problem)) {
    problems.push(`Data safety: ability ${r.tool}(${clip(JSON.stringify(r.input), 80)}) worked on her real saved data with the old version but ${r.problem}.`);
    her.push(`my ${r.tool.replace(/_/g, ' ')} ability would stop working with what you have saved`);
  }
  const context = problems.length ? `Her saved data has this shape (code names only, no values):\n${shape}\nA synthetic copy with the same shape, which you may use in a UI test ("storage": {...} on a test starts it with this data):\n${clip(JSON.stringify(syn), 1500)}` : '';
  return { pass: !problems.length, problems, context, her: [...new Set(her)], stats, shape, twin: syn, ms: Date.now() - started };
}

export const _test = { dataKey, pool, mergeShapes };
