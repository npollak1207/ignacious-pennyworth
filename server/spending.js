// What she spends, from receipts she shows him (a photo, or the camera on a call) and things she tells him ("I
// spent 40 on petrol"). He reads the receipt himself (he sees the picture in the conversation) and keeps one
// line per purchase: where, when, how much, what kind. She asks "what did I spend this month?" and gets the
// totals by kind with a chart; on request, the lot as a Google Sheet in her Drive. Kept in data/spending.json,
// on this computer only.
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, id as newId, log } from './util.js';
import { history } from './memory.js';
import { saveMedia, publicItem, historyText } from './media.js';
import { chartSvg } from './charts.js';
import { makeGoogleSheet } from './drive.js';
import { driveReady } from './google.js';

const FILE = () => dataPath('spending.json');
export const CATEGORIES = ['groceries', 'eating out', 'transport', 'home', 'bills', 'shopping', 'health', 'fun', 'travel', 'gifts', 'other'];
const MAX = 5000;
export const spendingHooks = { now: () => Date.now(), sheet: (o) => makeGoogleSheet(o) };

const load = () => {
  const s = readJSON(FILE(), {});
  return { items: Array.isArray(s.items) ? s.items : [] };
};
const save = (s) => writeJSON(FILE(), s);
const tz = () => config().timezone;
const localDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz() });
const money = (n, cur) => {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(n);
  } catch {
    return `${n.toFixed(2)} ${cur}`;
  }
};
// The currency she usually spends in (the most common one), for amounts said without one.
function usual(items) {
  const n = {};
  for (const i of items.slice(-50)) n[i.currency] = (n[i.currency] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || (config().units === 'C' ? 'GBP' : 'USD');
}
const CUR = /^[A-Z]{3}$/;
const SYMBOL = { $: 'USD', '£': 'GBP', '€': 'EUR', '¥': 'JPY', '₹': 'INR', A$: 'AUD', C$: 'CAD' };

// Her latest picture in the conversation (the receipt), if she shared one in the last half hour.
function latestPicture(now) {
  const h = history();
  for (let i = h.length - 1; i >= 0 && i >= h.length - 12; i--) {
    const t = h[i];
    if (now - Date.parse(t.at) > 30 * 60_000) break;
    if (t.role === 'user' && Array.isArray(t.media) && t.media.length) return t.media[t.media.length - 1];
  }
  return null;
}

export function addSpending({ merchant, total, currency, date, category, note, from_picture } = {}) {
  const now = spendingHooks.now();
  const s = load();
  const amount = Math.round(parseFloat(String(total ?? '').replace(/[^\d.-]/g, '')) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e6) return { ok: false, error: 'How much was it (the total)?' };
  let cur = String(currency || '').trim();
  cur = SYMBOL[cur] || cur.toUpperCase();
  if (!CUR.test(cur)) cur = usual(s.items);
  let day = String(date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || Date.parse(day) > now + 2 * 86400_000 || Date.parse(day) < now - 400 * 86400_000) day = localDay(now);
  const kind = CATEGORIES.includes(String(category || '').toLowerCase()) ? String(category).toLowerCase() : 'other';
  const where = clip(String(merchant || '').replace(/\s+/g, ' ').trim(), 80) || 'Something';
  // The same receipt twice (shown again, or the camera on a call saw it twice): kept once.
  const twin = s.items.find((i) => i.date === day && i.total === amount && i.currency === cur && i.merchant.toLowerCase() === where.toLowerCase());
  if (twin) return { ok: true, already: true, id: twin.id, note: 'That one is already in her spending. Say so in a few words.' };
  const pic = from_picture ? latestPicture(now) : null;
  const item = { id: newId('sp'), merchant: where, total: amount, currency: cur, date: day, category: kind, ...(note ? { note: clip(String(note), 120) } : {}), ...(pic ? { pic } : {}), at: new Date(now).toISOString() };
  s.items = [...s.items, item].slice(-MAX);
  save(s);
  const month = monthTotals(s.items, day.slice(0, 7));
  return { ok: true, id: item.id, kept: `${where}, ${money(amount, cur)}, ${day}, ${kind}`, this_month: month.map(({ currency: c, total: t }) => money(t, c)).join(' + '), note: 'Kept. Confirm in a few words (what and how much); say the month so far only if it is useful.' };
}
function monthTotals(items, ym) {
  const by = {};
  for (const i of items) if (i.date.startsWith(ym)) by[i.currency] = (by[i.currency] || 0) + i.total;
  return Object.entries(by).map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 }));
}

export function removeSpending({ id, last = false } = {}) {
  const s = load();
  const it = last ? s.items.at(-1) : s.items.find((i) => i.id === id);
  if (!it) return { ok: false, error: 'There is no such purchase.' };
  s.items = s.items.filter((i) => i !== it);
  save(s);
  return { ok: true, removed: `${it.merchant}, ${money(it.total, it.currency)}, ${it.date}` };
}

// A period in her words: this week, this month, last month, this year, or two dates.
export function period({ period: p = 'this month', from, to } = {}, now = spendingHooks.now()) {
  const today = localDay(now);
  const [y, m] = today.split('-').map(Number);
  const iso = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  if (ok(from) || ok(to)) return { from: ok(from) ? from : '0000-01-01', to: ok(to) ? to : today, label: `${ok(from) ? from : 'the start'} to ${ok(to) ? to : 'today'}` };
  const w = String(p).toLowerCase();
  if (/last month/.test(w)) {
    const [ly, lm] = m === 1 ? [y - 1, 12] : [y, m - 1];
    return { from: iso(ly, lm, 1), to: iso(ly, lm, new Date(Date.UTC(ly, lm, 0)).getUTCDate()), label: 'last month' };
  }
  if (/week/.test(w)) {
    const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday first
    return { from: localDay(Date.parse(`${today}T12:00:00Z`) - dow * 86400_000), to: today, label: 'this week' };
  }
  if (/year/.test(w)) return { from: iso(y, 1, 1), to: today, label: 'this year' };
  if (/all|ever|everything/.test(w)) return { from: '0000-01-01', to: today, label: 'everything so far' };
  return { from: iso(y, m, 1), to: today, label: 'this month' };
}

export function spendingSummary(args = {}, now = spendingHooks.now()) {
  const { from, to, label } = period(args, now);
  const items = load().items.filter((i) => i.date >= from && i.date <= to && (!args.category || i.category === String(args.category).toLowerCase()));
  const byCur = {};
  for (const i of items) {
    const c = (byCur[i.currency] ||= { total: 0, kinds: {}, places: {} });
    c.total += i.total;
    c.kinds[i.category] = (c.kinds[i.category] || 0) + i.total;
    c.places[i.merchant] = (c.places[i.merchant] || 0) + i.total;
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  const totals = Object.entries(byCur).map(([currency, c]) => ({
    currency,
    total: r2(c.total),
    said: money(r2(c.total), currency),
    by_kind: Object.entries(c.kinds)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => ({ kind: k, total: r2(v), said: money(r2(v), currency) })),
    top_places: Object.entries(c.places)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => ({ place: k, said: money(r2(v), currency) })),
  }));
  return { label, from, to, count: items.length, totals, items };
}

// ---------- his tools ----------
export const SPENDING_TOOLS = new Set(['add_spending', 'spending']);
export function spendingDeclarations() {
  return [
    {
      name: 'add_spending',
      description:
        'Keep track of something she bought: read the receipt she just showed you (a photo she shared, or the camera on a call) and fill this in from it, or from what she tells you ("I spent 40 on petrol"). Only when she wants it kept (she shows a receipt to keep, or asks you to track spending). Remove a wrong one with remove_id.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          merchant: { type: 'string', description: 'The shop or place' },
          total: { type: 'number', description: 'The total paid' },
          currency: { type: 'string', description: 'Three letters, like USD, GBP or EUR' },
          date: { type: 'string', description: 'YYYY-MM-DD, from the receipt (leave out for today)' },
          category: { type: 'string', enum: CATEGORIES },
          note: { type: 'string', description: 'A few words, if useful' },
          from_picture: { type: 'boolean', description: 'It is from a receipt picture she just shared (the picture is kept with it)' },
          remove_id: { type: 'string', description: 'Take out a purchase by its id instead ("last" for the latest one)' },
        },
      },
    },
    {
      name: 'spending',
      description: 'What she spent: totals by kind and the main places, for this week, this month, last month, this year, everything, or two dates. Shows a chart on her screen; to_google_sheet puts every purchase in a Google Sheet in her Drive.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          period: { type: 'string', description: 'this week, this month, last month, this year, everything' },
          from: { type: 'string', description: 'YYYY-MM-DD' },
          to: { type: 'string', description: 'YYYY-MM-DD' },
          category: { type: 'string', enum: CATEGORIES },
          to_google_sheet: { type: 'boolean' },
        },
      },
    },
  ];
}

export async function runSpendingTool(name, args = {}, fx = () => {}) {
  const show = (item) => fx({ type: 'media', item: publicItem(item), text: historyText(item) });
  if (name === 'add_spending') {
    if (args.remove_id) return removeSpending(args.remove_id === 'last' ? { last: true } : { id: String(args.remove_id) });
    return addSpending(args);
  }
  if (name !== 'spending') return { ok: false, error: 'unknown' };
  const r = spendingSummary(args);
  if (!r.count) return { ok: true, period: r.label, count: 0, note: `Nothing kept for ${r.label}. ${load().items.length ? '' : 'She has not kept any spending yet: receipts she shows you, or what she tells you, go in with add_spending.'}` };
  // The chart: what kinds of things, in her main currency.
  const main = r.totals.slice().sort((a, b) => b.total - a.total)[0];
  const svg = chartSvg({ title: `Spending, ${r.label} (${main.said})`, labels: main.by_kind.map((k) => k.kind), series: [{ name: main.currency, values: main.by_kind.map((k) => k.total) }] });
  if (svg) {
    const t = `Spending, ${r.label}`;
    show(saveMedia({ kind: 'graphic', title: t, svg: true, line: `[A chart of her spending ${r.label}: ${main.by_kind.map((k) => `${k.kind} ${k.said}`).join(', ')}]` }, [{ name: 'chart.svg', mime: 'image/svg+xml', buf: Buffer.from(svg) }]));
  }
  let sheet = null;
  if (args.to_google_sheet) {
    if (!driveReady()) sheet = { error: 'Her Google account is not connected with Drive (Settings), so no Sheet.' };
    else
      try {
        const rows = [['Date', 'Where', 'Kind', 'Total', 'Currency', 'Note'], ...r.items.map((i) => [i.date, i.merchant, i.category, i.total, i.currency, i.note || ''])];
        const f = await spendingHooks.sheet({ title: `Spending, ${r.label} (${r.from === '0000-01-01' ? 'all' : r.from} to ${r.to})`, rows });
        show(saveMedia({ kind: 'gfile', title: f.name, card: { title: f.name, type: 'sheet', link: f.link }, line: `[A Google Sheet he made in her Drive: "${f.name}"]` }, []));
        sheet = { made: f.name };
      } catch (e) {
        log('spending sheet failed', e.status || '', clip(e.message, 120));
        sheet = { error: 'The Google Sheet could not be made just now.' };
      }
  }
  return {
    ok: true,
    period: r.label,
    count: r.count,
    totals: r.totals.map(({ currency, said, by_kind, top_places }) => ({ currency, total: said, by_kind: by_kind.map((k) => `${k.kind} ${k.said}`), top_places: top_places.map((p) => `${p.place} ${p.said}`) })),
    ...(sheet ? { sheet } : {}),
    note: 'The chart is on her screen. Tell her the total and what stands out in a sentence or two; no lecture about money.',
  };
}

export const _test = { load, save, usual };
