// Spreadsheets and tables she shares (CSV, TSV, Excel .xlsx; docs.js keeps them as kind "data"): read into rows,
// summed up for him (columns, what kind of values, a few rows, totals), and worked on with real code: analyse_data
// runs his JavaScript over her table in the sandbox (coderun.js) and draws the charts it asks for (charts.js).
import { readZip } from './zip.js';
import { runCode } from './coderun.js';
import { chartSvg } from './charts.js';
import { saveMedia, publicItem, historyText } from './media.js';
import { clip } from './util.js';

// ---------- reading ----------
export function parseCsv(text, sep) {
  const s = String(text || '').replace(/^﻿/, '');
  if (!sep) {
    const first = s.split(/\r?\n/, 1)[0] || '';
    const count = (c) => first.split(c).length;
    sep = count('\t') > count(',') && count('\t') > count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  }
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && !cell) q = true;
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}
export const toCsv = (rows) => rows.map((r) => r.map((c) => (/[",\n\r]/.test(String(c ?? '')) ? `"${String(c).replace(/"/g, '""')}"` : String(c ?? ''))).join(',')).join('\n');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
const colIndex = (ref) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};
// Excel's day numbers (1900 system) as dates, for cells formatted as dates.
const excelDate = (n) => new Date(Math.round((n - 25569) * 86400_000)).toISOString().slice(0, 10);

// An Excel workbook: [{ name, rows }] (values as Excel shows them; formulas as their last results).
export function xlsxSheets(buf, { maxRows = 20000 } = {}) {
  const zip = readZip(buf);
  const get = (n) => (zip.has(n) ? zip.get(n)().toString('utf8') : '');
  const shared = [...get('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  // which number formats are dates
  const styles = get('xl/styles.xml');
  const dateFmts = new Set([14, 15, 16, 17, 22, 165, 166]);
  for (const m of styles.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)) if (/[dmy]{2}/i.test(m[2]) && !/h|s/i.test(m[2].replace(/"[^"]*"/g, ''))) dateFmts.add(+m[1]);
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const xfDate = [...xfs.matchAll(/<xf\b[^>]*?numFmtId="(\d+)"/g)].map((m) => dateFmts.has(+m[1]));
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  const target = (rid) => /Target="([^"]+)"/.exec(new RegExp(`<Relationship[^>]*Id="${rid}"[^>]*>`).exec(rels)?.[0] || '')?.[1];
  const out = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g)) {
    let t = target(m[2]) || '';
    t = t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`;
    const xml = get(t);
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length >= maxRows) break;
      const row = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1] || '';
        const type = /t="(\w+)"/.exec(attrs)?.[1] || 'n';
        const st = +(/s="(\d+)"/.exec(attrs)?.[1] || 0);
        const inner = c[2] || '';
        let v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        if (type === 's') v = shared[+v] ?? '';
        else if (type === 'inlineStr') v = unxml([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
        else if (type === 'b') v = v === '1' ? 'TRUE' : 'FALSE';
        else if (v != null) {
          v = unxml(v);
          if (type === 'n' && xfDate[st] && Number.isFinite(+v)) v = excelDate(+v);
        }
        row[ref ? colIndex(ref) : row.length] = v ?? '';
      }
      rows.push(Array.from(row, (x) => x ?? ''));
    }
    out.push({ name: unxml(m[1]), rows: rows.filter((x) => x.some((c) => String(c).trim() !== '')) });
  }
  return out.filter((s) => s.rows.length);
}

export const isSheetName = (name = '') => /\.(csv|tsv|xlsx)$/i.test(name);
export function readTable(buf, name = '') {
  if (/\.xlsx$/i.test(name) || (buf[0] === 0x50 && buf[1] === 0x4b)) return xlsxSheets(buf);
  return [{ name: name.replace(/\.\w+$/, '') || 'Sheet1', rows: parseCsv(buf.toString('utf8'), /\.tsv$/i.test(name) ? '\t' : undefined) }];
}

// ---------- a summary for him ----------
const num = (v) => {
  const s = String(v ?? '')
    .trim()
    .replace(/^[$£€¥]|[$£€¥%]$/g, '')
    .replace(/,(?=\d{3}\b)/g, '');
  return s !== '' && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? +s : null;
};
const isDate = (v) => /^\d{4}-\d{2}-\d{2}|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(String(v ?? '').trim());
export function describeTable(sheet, { sample = 12 } = {}) {
  const [headRow = [], ...body] = sheet.rows;
  const width = Math.max(headRow.length, ...body.slice(0, 200).map((r) => r.length));
  const heads = Array.from({ length: width }, (_, i) => String(headRow[i] ?? '').trim() || `column ${i + 1}`);
  const cols = heads.map((h, i) => {
    const vals = body.map((r) => r[i]).filter((v) => String(v ?? '').trim() !== '');
    const nums = vals.map(num).filter((x) => x !== null);
    if (vals.length && nums.length >= vals.length * 0.8) {
      const sum = nums.reduce((a, b) => a + b, 0);
      return `${h}: numbers (${nums.length} filled; total ${+sum.toFixed(2)}, average ${+(sum / nums.length).toFixed(2)}, smallest ${Math.min(...nums)}, largest ${Math.max(...nums)})`;
    }
    if (vals.length && vals.filter(isDate).length >= vals.length * 0.8) return `${h}: dates (${vals[0]} to ${vals.at(-1)})`;
    const distinct = [...new Set(vals.map(String))];
    return `${h}: text (${distinct.length} different${distinct.length <= 8 ? `: ${distinct.slice(0, 8).join(', ')}` : `, e.g. ${distinct.slice(0, 4).join(', ')}`})`;
  });
  const shown = body.slice(0, sample).map((r) => r.map((c) => clip(String(c ?? ''), 40)).join(' | '));
  return `Sheet "${sheet.name}": ${body.length} rows, ${width} columns.\nColumns:\n${cols.map((c) => `- ${c}`).join('\n')}\nFirst rows:\n${heads.join(' | ')}\n${shown.join('\n')}${body.length > sample ? `\n(… ${body.length - sample} more rows)` : ''}`;
}

// ---------- analysing with code ----------
// What his program can use: `sheets` (all of them, as rows), `rows` (the first sheet as objects keyed by the
// headings, numbers already numbers), sum/avg/groupBy/round helpers, and chart({...}) to draw a chart.
const PRELUDE = `const fs = require('fs');
const sheets = JSON.parse(fs.readFileSync('data.json', 'utf8'));
const __num = (v) => { const s = String(v ?? '').trim().replace(/^[$£€¥]|[$£€¥%]$/g, '').replace(/,(?=\\d{3}\\b)/g, ''); return s !== '' && /^[-+]?(\\d+\\.?\\d*|\\.\\d+)(e[-+]?\\d+)?$/i.test(s) ? +s : v; };
const table = (sh) => { const [h = [], ...b] = sh.rows; const keys = h.map((x, i) => String(x || '').trim() || 'column ' + (i + 1)); return b.map((r) => Object.fromEntries(keys.map((k, i) => [k, __num(r[i])]))); };
const rows = sheets[0] ? table(sheets[0]) : [];
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + (+f(x) || 0), 0);
const avg = (a, f) => (a.length ? sum(a, f) / a.length : 0);
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const groupBy = (a, f) => a.reduce((m, x) => { const k = typeof f === 'function' ? f(x) : x[f]; (m[k] ||= []).push(x); return m; }, {});
const chart = (spec) => console.log('@@CHART ' + JSON.stringify(spec));
`;
export const sheetHooks = { run: (o) => runCode(o) };

export async function analyseData({ sheets, code, title = '' }) {
  const src = String(code || '');
  if (!src.trim()) return { ok: false, error: 'Write the JavaScript that works it out.' };
  const r = await sheetHooks.run({ language: 'javascript', code: `${PRELUDE}\n${src}`, files: { 'data.json': JSON.stringify(sheets.map((s) => ({ name: s.name, rows: s.rows.slice(0, 20000) }))) }, timeoutSec: 30 });
  if (r.ok === false && r.error) return { ok: false, error: r.error };
  const charts = [];
  const lines = [];
  for (const l of String(r.stdout || '').split('\n')) {
    if (l.startsWith('@@CHART ')) {
      try {
        charts.push(JSON.parse(l.slice(8)));
      } catch {}
    } else lines.push(l);
  }
  const printed = lines.join('\n').trim();
  return { ok: !r.stderr || !!printed, printed: clip(printed, 6000), errors: clip(r.stderr || '', 1500), charts: charts.slice(0, 4), title };
}

export const SHEET_TOOLS = new Set(['analyse_data']);
export function sheetDeclarations() {
  return [
    {
      name: 'analyse_data',
      description:
        "Work on a spreadsheet or table she shared (CSV, TSV or Excel; its id is in the conversation) with real code: write JavaScript (Node) that prints the answer. Ready to use: `rows` (the first sheet as objects keyed by its headings, numbers as numbers), `sheets` (every sheet: {name, rows}), sum(arr, fn), avg(arr, fn), groupBy(arr, keyOrFn), round(x, digits), and chart({type: 'bar'|'line'|'pie', title, labels: [...], series: [{name, values: [...]}]}) to draw a chart on her screen (at most four). Never guess numbers from the preview: compute them here.",
      parametersJsonSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The id of her file' },
          code: { type: 'string', description: 'JavaScript that console.logs the results and calls chart() for charts' },
          title: { type: 'string', description: 'What this works out, in a few words' },
        },
        required: ['id', 'code'],
      },
    },
  ];
}

// load(id) gives the sheets of her file (docs.js), or null.
export async function runSheetTool(name, args, fx = () => {}, { load }) {
  const sheets = load(args.id);
  if (!sheets) return { ok: false, error: 'That is not one of her spreadsheets (use the id from the conversation).' };
  const r = await analyseData({ sheets, code: args.code, title: args.title });
  if (r.ok === false && !r.printed) return { ok: false, error: r.error || 'The program failed', errors: r.errors };
  for (const spec of r.charts) {
    const svg = chartSvg(spec);
    if (!svg) continue;
    const t = clip(String(spec.title || r.title || 'A chart'), 120);
    const item = saveMedia({ kind: 'graphic', title: t, svg: true, line: `[A chart he drew from her data: ${t}]` }, [{ name: 'chart.svg', mime: 'image/svg+xml', buf: Buffer.from(svg) }]);
    fx({ type: 'media', item: publicItem(item), text: historyText(item) });
  }
  return { ok: true, printed: r.printed, errors: r.errors || undefined, charts: r.charts.length, note: 'Tell her what it shows in plain words (the numbers that matter); the charts are on her screen.' };
}
