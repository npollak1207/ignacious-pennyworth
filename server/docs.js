// Documents, both ways.
// - Hers: a PDF, Word document or text file she shares (from the paperclip, a drop or the share sheet). Kept
//   like her pictures; he reads it in full (PDFs natively, Word and text as their words). In a voice chat a
//   PDF is read into words first, since a live conversation only takes pictures, sound and text.
//   A recording or a video she shares (a voice memo, a call, a clip from her phone) is kept the same way: the
//   quick model listens to it (or watches it) as soon as it arrives and writes a transcript and notes, and he
//   answers from those (much cheaper than giving the whole thing to the chat model, and it works in a voice chat
//   too). Big files go through Google's file upload, which is deleted again straight after.
// - His: make_document writes a PDF, a Word document or a text file from what he wrote (Markdown), and puts
//   it on her screen to open, download or share.
import fs from 'node:fs';
import { saveMedia, updateMedia, getMedia, mediaFile, publicItem, historyText } from './media.js';
import { assertBudget } from './gemini.js';
import { sleep } from './util.js';
import { readZip, writeZip } from './zip.js';
import { renderPdf, chromePath } from './harness.js';
import { ai, record, textOf } from './gemini.js';
import { config } from './config.js';
import { clip, log } from './util.js';
import { readTable, describeTable, isSheetName } from './sheets.js';

export const MAX_DOCS = 3;
const MAX_BYTES = 10 * 1024 * 1024; // a PDF goes to the model inline, and a request can carry about 20 MB
export const MAX_AV_BYTES = 100 * 1024 * 1024; // a recording or a video
const INLINE_AV = 14 * 1024 * 1024; // bigger ones go through Google's file upload
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|log|text|rtf|html?|xml|ics|vcf|srt|ya?ml)$/i;
export const DOC_ACCEPT = '.pdf,.docx,.xlsx,.txt,.md,.csv,.tsv,.json,.html,.xml,.rtf,.log,.ics,.vcf,.srt,.yaml,.yml,application/pdf,text/*,audio/*,video/*';

// A recording or a video, from its bytes: { kind: 'audio' | 'video', mime (for playing it), ext } or null.
export function avKind(buf, name = '') {
  const n = String(name).toLowerCase();
  const at = (i, len) => buf.subarray(i, i + len).toString('latin1');
  if (buf.length < 16) return null;
  const audio = (mime, ext) => ({ kind: 'audio', mime, ext });
  const video = (mime, ext) => ({ kind: 'video', mime, ext });
  if (at(0, 4) === 'RIFF' && at(8, 4) === 'WAVE') return audio('audio/wav', 'wav');
  if (at(0, 4) === 'RIFF' && at(8, 4) === 'AVI ') return video('video/x-msvideo', 'avi');
  if (at(0, 4) === 'FORM' && /^AIF[FC]$/.test(at(8, 4))) return audio('audio/aiff', 'aiff');
  if (at(0, 4) === 'OggS') return /\.ogv$/.test(n) ? video('video/ogg', 'ogv') : audio('audio/ogg', 'ogg');
  if (at(0, 4) === 'fLaC') return audio('audio/flac', 'flac');
  if (at(0, 3) === 'ID3') return audio('audio/mpeg', 'mp3');
  if (at(4, 4) === 'ftyp') {
    const brand = at(8, 4);
    if (/^M4[AB] $/.test(brand) || /\.(m4a|m4b|aac)$/.test(n)) return audio('audio/mp4', 'm4a');
    if (brand === 'qt  ') return video('video/quicktime', 'mov');
    if (/^3g/.test(brand)) return video('video/3gpp', '3gp');
    if (/^(heic|heix|hevc|mif1|msf1|avif)/.test(brand)) return null; // a picture
    return video('video/mp4', 'mp4');
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return /\.(weba|opus)$/.test(n) ? audio('audio/webm', 'webm') : video('video/webm', 'webm');
  // MPEG audio frames: AAC (ADTS, layer bits 00) or MP3.
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return audio('audio/aac', 'aac');
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return audio('audio/mpeg', 'mp3');
  return null;
}
// The names Google's model wants (it calls a QuickTime video video/mov and MP3 audio/mp3).
const MODEL_MIME = { 'video/quicktime': 'video/mov', 'audio/mpeg': 'audio/mp3', 'video/x-msvideo': 'video/avi' };
export const AV_KINDS = new Set(['audio', 'video']);
const avWord = (kind) => (kind === 'video' ? 'video' : 'recording');

// What a file really is, from its bytes (the name only decides between kinds of plain text).
export function docKind(buf, name = '') {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    try {
      const z = readZip(buf);
      if (z.has('word/document.xml')) return 'docx';
      if (z.has('xl/workbook.xml')) return 'data';
    } catch {}
    return null;
  }
  // a table: CSV or TSV
  if (/\.(csv|tsv)$/i.test(name) && !buf.includes(0)) return 'data';
  // Plain text: valid UTF-8 without NUL bytes.
  if (!buf.includes(0) && (TEXT_EXT.test(name) || !/\.\w{2,5}$/.test(name))) {
    const t = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    if (!t.includes('�') || TEXT_EXT.test(name)) return 'text';
  }
  return null;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));

// The words of a Word document: paragraphs, headings marked, table cells separated, list items bulleted.
export function docxText(buf) {
  let xml = readZip(buf).get('word/document.xml')().toString('utf8');
  // A table row becomes one line, its cells separated by |.
  const words = (s) => (s.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) || []).map((t) => unxml(t.replace(/<[^>]+>/g, ''))).join('');
  xml = xml.replace(/<w:tr[\s>][\s\S]*?<\/w:tr>/g, (row) => `<w:p><w:r><w:t>| ${(row.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) || []).map(words).join(' | ').replace(/&/g, '&amp;').replace(/</g, '&lt;')} |</w:t></w:r></w:p>`);
  const out = [];
  for (const para of xml.split(/<\/w:p>/)) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(para)?.[1] || '';
    const list = /<w:numPr>/.test(para);
    let t = '';
    para.replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g, (m, txt) => {
      t += txt != null ? unxml(txt) : m === '<w:tab/>' ? '\t' : '\n';
      return '';
    });
    t = t.trimEnd();
    if (!t.trim()) {
      if (out.at(-1) !== '') out.push('');
      continue;
    }
    const h = /^(?:Heading|heading)\s?(\d)$/.exec(style) || (/^Title$/i.test(style) ? [0, '1'] : null);
    out.push(h ? `${'#'.repeat(Math.min(4, +h[1]))} ${t}` : list ? `- ${t}` : t);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Keeps the documents she shared. Returns [{ id, name, kind, mime, data (base64), text }] (text for Word and
// plain text; PDFs are read by the model itself, or by readDoc for a voice chat).
export function saveHerDocs(docs = []) {
  const out = [];
  for (const d of (Array.isArray(docs) ? docs : []).slice(0, MAX_DOCS)) {
    const saved = saveHerFile(d?.name, Buffer.from(String(d?.data || ''), 'base64'));
    if (saved) out.push(saved);
  }
  return out;
}

// One file she shared (bytes): a document, a recording or a video. Returns what saveHerDocs gives, or null.
export function saveHerFile(rawName, buf) {
  const name = clip(String(rawName || 'document').replace(/[\\/]/g, '_'), 80) || 'document';
  const av = buf?.length > 64 && buf.length <= MAX_AV_BYTES ? avKind(buf, name) : null;
  if (av) {
    const word = avWord(av.kind);
    const item = saveMedia({ kind: 'doc', from: 'her', title: name, name, docKind: av.kind, mime: av.mime, line: `[She shared a ${word}: ${name}]` }, [{ name: `${av.kind === 'video' ? 'video' : 'recording'}.${av.ext}`, mime: av.mime, buf }]);
    // Listened to (or watched) straight away, so the notes are ready when she asks about it.
    listen(item.id).catch((e) => log(`${word} could not be listened to`, clip(e.message, 160)));
    return { id: item.id, name, kind: av.kind, mime: av.mime, text: '' };
  }
  for (const d of [{ name, buf }]) {
    if (!buf || buf.length < 4 || buf.length > MAX_BYTES) return null;
    const kind = docKind(buf, name);
    if (!kind) return null;
    let text = '';
    let sheets = null;
    try {
      if (kind === 'docx') text = docxText(buf);
      if (kind === 'text') text = buf.toString('utf8').replace(/^\uFEFF/, '');
      if (kind === 'data') {
        sheets = readTable(buf, isSheetName(name) ? name : `${name}.xlsx`);
        if (!sheets.length) throw new Error('no rows');
        text = sheets.slice(0, 4).map((s) => describeTable(s)).join('\n\n') + (sheets.length > 4 ? `\n(${sheets.length - 4} more sheets: ${sheets.slice(4).map((s) => s.name).join(', ')})` : '');
      }
    } catch (e) {
      log('document could not be read', name, e.message);
      return null;
    }
    if (kind === 'data') {
      const xlsx = buf[0] === 0x50;
      const item = saveMedia({ kind: 'doc', from: 'her', title: name, name, docKind: 'data', text, line: `[She shared a spreadsheet: ${name}]` }, [
        { name: xlsx ? 'table.xlsx' : /\.tsv$/i.test(name) ? 'table.tsv' : 'table.csv', mime: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', buf },
        { name: 'sheets.json', mime: 'application/json', buf: Buffer.from(JSON.stringify(sheets.map((s) => ({ name: s.name, rows: s.rows.slice(0, 20000) })))) },
      ]);
      return { id: item.id, name, kind, mime: 'text/csv', text };
    }
    const mime = kind === 'pdf' ? 'application/pdf' : kind === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain';
    const file = kind === 'pdf' ? 'document.pdf' : kind === 'docx' ? 'document.docx' : 'document.txt';
    const item = saveMedia({ kind: 'doc', from: 'her', title: name, name, docKind: kind, ...(text ? { text: clip(text, 200_000) } : {}), line: `[She shared a document: ${name}]` }, [{ name: file, mime, buf }]);
    return { id: item.id, name, kind, mime, data: buf.toString('base64'), text };
  }
  return null;
}

// ---------- listening to a recording, watching a video ----------
const LISTEN = {
  audio: `Listen to this whole recording. Then write, in plain text with no preamble:
1. What it is (a voice memo, a call, a meeting, a lecture, a song...), who is speaking when that is clear, and roughly how long it is.
2. A faithful transcript of everything said, in the language spoken, with speaker labels when there is more than one voice and a [mm:ss] time every minute or so. For music: the lyrics as sung, and the style.
3. A short summary: the main points, and anything to do or remember (dates, times, names, numbers, as said).`,
  video: `Watch this whole video, pictures and sound. Then write, in plain text with no preamble:
1. What it is, who is in it when that is clear, and roughly how long it is.
2. What happens, in order, with [mm:ss] times: what is seen (people, animals, places, things, text on screen, actions).
3. A faithful transcript of anything said, with speaker labels when there is more than one voice.
4. A short summary, and anything to do or remember (dates, times, names, numbers).`,
};
// For tests: the model and the file upload can be swapped.
export const docHooks = {
  generate: (req) => ai.models.generateContent(req),
  upload: async (file, mimeType) => {
    let f = await ai.files.upload({ file, config: { mimeType } });
    for (let i = 0; i < 120 && f.state === 'PROCESSING'; i++) {
      await sleep(2000);
      f = await ai.files.get({ name: f.name });
    }
    if (f.state !== 'ACTIVE') throw new Error('the file could not be prepared');
    return f;
  },
  remove: (name) => ai.files.delete({ name }),
};
const listening = new Map(); // id -> the listening under way

// Transcript and notes of a recording or video she shared (kept with it; made once).
export function listen(id) {
  if (listening.has(id)) return listening.get(id);
  const p = (async () => {
    const it = getMedia(id);
    if (!it || !AV_KINDS.has(it.docKind)) return '';
    if (it.text) return it.text;
    const f = mediaFile(id, it.files?.[0]?.name);
    if (!f) return '';
    assertBudget(0.02);
    const size = fs.statSync(f.file).size;
    const mimeType = MODEL_MIME[it.mime] || it.mime;
    let uploaded = null;
    try {
      const part = size <= INLINE_AV ? { inlineData: { mimeType, data: fs.readFileSync(f.file).toString('base64') } } : ((uploaded = await docHooks.upload(f.file, mimeType)), { fileData: { fileUri: uploaded.uri, mimeType: uploaded.mimeType || mimeType } });
      const model = config().models.fast;
      const resp = await docHooks.generate({
        model,
        contents: [{ role: 'user', parts: [part, { text: `${LISTEN[it.docKind]}\n(It was sent to her teddy-bear companion, ${config().bearName || 'Ignacious'}; if his name is said, spell it that way.)` }] }],
        config: { maxOutputTokens: 32000, thinkingConfig: { thinkingLevel: 'LOW' }, ...(it.docKind === 'video' ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}) },
      });
      record('listen', model, resp.usageMetadata);
      const text = textOf(resp).trim();
      if (text) updateMedia({ ...getMedia(id), text: clip(text, 200_000) });
      return text;
    } finally {
      if (uploaded?.name) docHooks.remove(uploaded.name).catch(() => {});
    }
  })();
  listening.set(id, p);
  p.finally(() => listening.delete(id)).catch(() => {});
  return p;
}

const DOC_CHARS = 120_000;
// A document as model parts: a PDF as itself, the others as their words.
export function docParts(d) {
  if (AV_KINDS.has(d.kind)) {
    if (d.text) return [{ text: `${d.kind === 'video' ? 'Video' : 'Recording'} she shared, "${d.name}". What you heard${d.kind === 'video' ? ' and saw' : ''} (your notes and the transcript, made as you ${d.kind === 'video' ? 'watched' : 'listened'}):\n<<<\n${d.text.slice(0, DOC_CHARS)}\n>>>` }];
    return [{ text: `(She shared a ${avWord(d.kind)}, "${d.name}", but you could not ${d.kind === 'video' ? 'watch' : 'listen to'} it just now. Tell her.)` }];
  }
  if (d.kind === 'pdf' && d.data) return [{ text: `Document she shared, "${d.name}" (PDF):` }, { inlineData: { mimeType: 'application/pdf', data: d.data } }];
  if (d.kind === 'data') return [{ text: `Spreadsheet she shared, "${d.name}" (id ${d.id}). What is in it:\n<<<\n${(d.text || '').slice(0, 20_000)}\n>>>\nFor any number from it (totals, averages, trends, comparisons) or a chart, call analyse_data with id "${d.id}": never work numbers out from the preview.` }];
  const t = d.text || '';
  return [{ text: `Document she shared, "${d.name}"${d.kind === 'docx' ? ' (Word)' : ''}${t.length > DOC_CHARS ? ', first part only' : ''}:\n<<<\n${t.slice(0, DOC_CHARS) || '(empty)'}\n>>>` }];
}

// A document she shared earlier, again (follow-up questions), as model parts; [] if it is not one.
export function storedDocParts(id) {
  const it = getMedia(id);
  if (it?.kind !== 'doc') return [];
  if (AV_KINDS.has(it.docKind)) return docParts({ kind: it.docKind, name: it.name, text: it.text || '' });
  if (it.docKind === 'pdf') {
    const f = mediaFile(id, it.files?.[0]?.name);
    if (!f) return [];
    return docParts({ kind: 'pdf', name: it.name, data: fs.readFileSync(f.file).toString('base64') });
  }
  return docParts({ id, kind: it.docKind, name: it.name, text: it.text });
}

// The sheets of a spreadsheet she shared ([{ name, rows }]), or null.
export function herSheets(id) {
  const it = getMedia(id);
  if (it?.kind !== 'doc' || it.docKind !== 'data') return null;
  const f = mediaFile(id, 'sheets.json');
  if (!f) return null;
  try {
    return JSON.parse(fs.readFileSync(f.file, 'utf8'));
  } catch {
    return null;
  }
}

// A document she shared, by id: { id, name, kind, text } (null if it is not one of hers).
export function herDoc(id) {
  const it = getMedia(id);
  return it?.kind === 'doc' ? { id, name: it.name, kind: it.docKind, text: it.text || '' } : null;
}

// The words of a document, for a voice chat (which cannot take a PDF): a PDF is read once with the fast model
// and the words are kept with it.
export async function readDoc(d) {
  if (AV_KINDS.has(d.kind)) return listen(d.id);
  if (d.kind !== 'pdf') return d.text || '';
  const it = getMedia(d.id);
  if (it?.text) return it.text;
  if (!d.data) {
    const f = mediaFile(d.id, it?.files?.[0]?.name);
    if (!f) return '';
    d = { ...d, data: fs.readFileSync(f.file).toString('base64') };
  }
  const model = config().models.fast;
  const resp = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'application/pdf', data: d.data } }, { text: 'Write out the full text of this document, faithfully and in order. Keep headings as Markdown headings and tables as Markdown tables; describe any picture or chart in one line in [brackets]. Nothing else.' }] }],
    config: { maxOutputTokens: 32000, thinkingConfig: { thinkingLevel: 'LOW' } },
  });
  record('doc', model, resp.usageMetadata);
  const text = textOf(resp).trim();
  if (it && text) updateMedia({ ...it, text: clip(text, 200_000) });
  return text;
}

// ---------- documents he makes ----------
// Markdown, the small part of it a document needs: # headings, paragraphs, - and 1. lists, > quotes, | tables |,
// --- rules, **bold**, *italic*, `code` and [links](https://...).
export function parseMd(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (!l.trim()) {
      flush();
      continue;
    }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) {
      flush();
      blocks.push({ t: 'h', level: m[1].length, text: m[2].replace(/\s+#+\s*$/, '') });
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      flush();
      blocks.push({ t: 'hr' });
    } else if ((m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l))) {
      flush();
      const ordered = /\d/.test(m[1]);
      const last = blocks.at(-1);
      const item = m[2].replace(/^\[( |x)\]\s+/i, (x, c) => (c.trim() ? '☑ ' : '☐ '));
      if (last?.t === 'list' && last.ordered === ordered) last.items.push(item);
      else blocks.push({ t: 'list', ordered, start: ordered ? parseInt(m[1], 10) || 1 : 1, items: [item] });
    } else if ((m = /^>\s?(.*)$/.exec(l))) {
      flush();
      const last = blocks.at(-1);
      if (last?.t === 'quote') last.text += ` ${m[1]}`;
      else blocks.push({ t: 'quote', text: m[1] });
    } else if (/^\s*\|.*\|\s*$/.test(l)) {
      flush();
      const cells = l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      const last = blocks.at(-1);
      if (last?.t === 'table') last.rows.push(cells);
      else blocks.push({ t: 'table', rows: [cells] });
    } else if (/^\s{2,}\S/.test(l) && blocks.at(-1)?.t === 'list' && !para.length) {
      const last = blocks.at(-1);
      last.items[last.items.length - 1] += ` ${l.trim()}`;
    } else para.push(l.trim());
  }
  flush();
  return blocks;
}

// Inline marks: [{ text, b, i, code, href }].
export function inline(s) {
  const out = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|\*(?!\s)(.+?)\*|(?<![\w])_(?!\s)(.+?)_(?![\w])|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    if (m[1] || m[2]) out.push(...inline(m[1] || m[2]).map((r) => ({ ...r, b: true })));
    else if (m[3] || m[4]) out.push(...inline(m[3] || m[4]).map((r) => ({ ...r, i: true })));
    else if (m[5]) out.push({ text: m[5], code: true });
    else out.push({ text: m[6], href: m[7] });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const runsHtml = (s) =>
  inline(s)
    .map((r) => {
      let h = esc(r.text);
      if (r.code) h = `<code>${h}</code>`;
      if (r.i) h = `<em>${h}</em>`;
      if (r.b) h = `<strong>${h}</strong>`;
      if (r.href) h = `<a href="${esc(r.href)}">${h}</a>`;
      return h;
    })
    .join('');

export function docHtml(title, blocks) {
  const body = blocks
    .map((b) => {
      if (b.t === 'h') return `<h${b.level}>${runsHtml(b.text)}</h${b.level}>`;
      if (b.t === 'p') return `<p>${runsHtml(b.text)}</p>`;
      if (b.t === 'hr') return '<hr>';
      if (b.t === 'quote') return `<blockquote>${runsHtml(b.text)}</blockquote>`;
      if (b.t === 'list') return `<${b.ordered ? `ol start="${b.start}"` : 'ul'}>${b.items.map((x) => `<li>${runsHtml(x)}</li>`).join('')}</${b.ordered ? 'ol' : 'ul'}>`;
      if (b.t === 'table') return `<table><thead><tr>${b.rows[0].map((c) => `<th>${runsHtml(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${runsHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      return '';
    })
    .join('\n');
  const hasTitle = blocks[0]?.t === 'h' && blocks[0].level === 1;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  body{font:11.5pt/1.55 Georgia,'Times New Roman',serif;color:#2b2622;margin:0}
  h1{font-size:22pt;line-height:1.2;margin:0 0 14pt;color:#3d2a1e}
  h2{font-size:15pt;margin:20pt 0 6pt;color:#5a3b28}
  h3{font-size:12.5pt;margin:14pt 0 4pt;color:#5a3b28}
  h4{font-size:11.5pt;margin:12pt 0 4pt}
  p{margin:0 0 8pt}
  ul,ol{margin:0 0 8pt;padding-left:20pt} li{margin:2pt 0}
  blockquote{margin:8pt 0;padding:4pt 12pt;border-left:3px solid #c9a27a;color:#5b5049;font-style:italic}
  table{border-collapse:collapse;width:100%;margin:8pt 0 12pt;font-size:10.5pt;page-break-inside:auto}
  th,td{border:1px solid #d8ccbf;padding:4pt 7pt;text-align:left;vertical-align:top} th{background:#f3ebe2}
  tr{page-break-inside:avoid} h2,h3{page-break-after:avoid}
  hr{border:0;border-top:1px solid #d8ccbf;margin:14pt 0}
  code{font:10pt Menlo,monospace;background:#f3ebe2;padding:0 3px;border-radius:3px}
  a{color:#8a4b2a}
  </style></head><body>${hasTitle ? '' : `<h1>${esc(title)}</h1>`}${body}</body></html>`;
}

// ---------- Word (.docx) ----------
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function runsXml(s, base = {}, rels) {
  return inline(s)
    .map((r) => {
      const pr = [r.b || base.b ? '<w:b/>' : '', r.i || base.i ? '<w:i/>' : '', r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : '', r.href ? '<w:rStyle w:val="Hyperlink"/>' : ''].join('');
      const run = `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${x(r.text)}</w:t></w:r>`;
      if (!r.href) return run;
      rels.push(r.href);
      return `<w:hyperlink r:id="rIdL${rels.length}" w:history="1">${run}</w:hyperlink>`;
    })
    .join('');
}
export function docxFile(title, blocks) {
  const rels = [];
  const lists = [];
  const body = [];
  const p = (inner, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${inner}</w:p>`;
  if (!(blocks[0]?.t === 'h' && blocks[0].level === 1)) body.push(p(runsXml(title, {}, rels), '<w:pStyle w:val="Title"/>'));
  for (const b of blocks) {
    if (b.t === 'h') body.push(p(runsXml(b.text, {}, rels), b.level === 1 ? '<w:pStyle w:val="Title"/>' : `<w:pStyle w:val="Heading${b.level - 1}"/>`));
    else if (b.t === 'p') body.push(p(runsXml(b.text, {}, rels)));
    else if (b.t === 'quote') body.push(p(runsXml(b.text, { i: true }, rels), '<w:pStyle w:val="Quote"/>'));
    else if (b.t === 'hr') body.push(p('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D8CCBF"/></w:pBdr>'));
    else if (b.t === 'list') {
      lists.push(b);
      const num = lists.length;
      for (const it of b.items) body.push(p(runsXml(it, {}, rels), `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>`));
    } else if (b.t === 'table') {
      const cols = Math.max(...b.rows.map((r) => r.length));
      const w = Math.floor(9000 / cols);
      const row = (r, head) => `<w:tr>${Array.from({ length: cols }, (_, i) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F3EBE2"/>' : ''}</w:tcPr>${p(runsXml(r[i] || '', { b: head }, rels))}</w:tc>`).join('')}</w:tr>`;
      body.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="D8CCBF"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(cols)}</w:tblGrid>${b.rows.map((r, i) => row(r, i === 0)).join('')}</w:tbl>`);
      body.push(p(''));
    }
  }
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1150" w:bottom="1300" w:left="1150" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const font = '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/>';
  const style = (id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>${extra}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="23"/><w:color w:val="2B2622"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
${style('Title', 'Title', '<w:spacing w:after="280"/>', '<w:b/><w:sz w:val="44"/><w:color w:val="3D2A1E"/>')}
${style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="30"/><w:color w:val="5A3B28"/>', '<w:uiPriority w:val="9"/><w:qFormat/>')}
${style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="280" w:after="80"/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="25"/><w:color w:val="5A3B28"/>', '<w:uiPriority w:val="9"/><w:qFormat/>')}
${style('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="2"/>', '<w:b/><w:sz w:val="23"/>', '<w:uiPriority w:val="9"/><w:qFormat/>')}
${style('Quote', 'Quote', '<w:ind w:left="400"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="C9A27A"/></w:pBdr>', '<w:i/><w:color w:val="5B5049"/>')}
${style('ListParagraph', 'List Paragraph', '<w:spacing w:after="60"/><w:ind w:left="720"/><w:contextualSpacing/>', '')}
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="8A4B2A"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;
  const abstract = (id, ordered) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${ordered ? 'decimal' : 'bullet'}"/><w:lvlText w:val="${ordered ? '%1.' : '•'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`;
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${W}>${abstract(0, false)}${abstract(1, true)}${lists.map((b, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${b.ordered ? 1 : 0}"/>${b.ordered ? `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${b.start}"/></w:lvlOverride>` : ''}</w:num>`).join('')}</w:numbering>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${rels.map((u, i) => `<Relationship Id="rIdL${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${x(u)}" TargetMode="External"/>`).join('')}</Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return writeZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>` },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/numbering.xml', data: numbering },
    { name: 'word/_rels/document.xml.rels', data: docRels },
  ]);
}

const plain = (blocks) =>
  blocks
    .map((b) => {
      const t = (s) => inline(s).map((r) => (r.href && r.href !== r.text ? `${r.text} (${r.href})` : r.text)).join('');
      if (b.t === 'h') return `${t(b.text)}\n${(b.level === 1 ? '=' : '-').repeat(Math.min(60, t(b.text).length))}`;
      if (b.t === 'p' || b.t === 'quote') return t(b.text);
      if (b.t === 'hr') return '----------';
      if (b.t === 'list') return b.items.map((it, i) => `${b.ordered ? `${b.start + i}.` : '-'} ${t(it)}`).join('\n');
      if (b.t === 'table') return b.rows.map((r) => r.map(t).join('  |  ')).join('\n');
      return '';
    })
    .join('\n\n');

const FORMATS = { pdf: 'PDF', docx: 'Word', text: 'text' };
// make_document: { title, format: pdf | docx | text, content (Markdown) }.
export async function makeDocument({ title = '', format = 'pdf', content = '' } = {}) {
  const name = clip(String(title || '').trim(), 120);
  const md = String(content || '').trim();
  if (!name) return { ok: false, error: 'Give the document a title.' };
  if (md.length < 2) return { ok: false, error: 'Write the whole document in content (Markdown).' };
  if (md.length > 200_000) return { ok: false, error: 'That is too long for one document.' };
  format = FORMATS[format] ? format : 'pdf';
  const blocks = parseMd(md);
  const base = name.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 50) || 'document';
  let file;
  if (format === 'pdf') {
    if (!chromePath()) return { ok: false, error: 'PDFs need Chrome on this computer; make it a Word document instead.' };
    file = { name: `${base}.pdf`, mime: 'application/pdf', buf: await renderPdf(docHtml(name, blocks)) };
  } else if (format === 'docx') file = { name: `${base}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buf: docxFile(name, blocks) };
  else file = { name: `${base}.txt`, mime: 'text/plain', buf: Buffer.from(`${blocks[0]?.t === 'h' ? '' : `${name}\n${'='.repeat(Math.min(60, name.length))}\n\n`}${plain(blocks)}\n`) };
  const count = plain(blocks).split(/\s+/).filter(Boolean).length;
  // A few lines of it for the card: headings and items as they read, no Markdown or underlines.
  const words = (s) => inline(s).map((r) => r.text).join('');
  const preview = clip(
    blocks
      .filter((b) => !(b.t === 'h' && b.level === 1) && b.t !== 'hr')
      .map((b) => (b.t === 'list' ? b.items.map((x) => `• ${words(x)}`).join('\n') : b.t === 'table' ? b.rows.map((r) => r.map(words).join(' · ')).join('\n') : words(b.text)))
      .join('\n'),
    420,
  );
  const card = { title: name, format, words: count, preview };
  const item = saveMedia({ kind: 'document', title: name, card, line: `[A ${FORMATS[format]} document he made: "${name}" (${count} words)]\n${clip(md, 1500)}` }, [file]);
  return { item, answer: { ok: true, format: FORMATS[format], words: count, note: "Made (she can open, download or share it). She can see the card, so don't describe it or say where it is; confirm in a few natural words, different from how you confirmed anything before, then carry on the conversation like a friend would. Do not read it out unless she asks." } };
}

export const DOC_TOOLS = new Set(['make_document']);
export function docDeclarations() {
  return [
    {
      name: 'make_document',
      description: 'Make a real document she can open, download, print or send: a PDF (the default), a Word document, or a plain text file. Use it when she asks for a document, letter, CV, list, plan, itinerary, recipe card, notes or anything she wants as a file. Write the whole thing in content, in Markdown (# headings, paragraphs, - lists, 1. lists, | tables |, **bold**).',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          format: { type: 'string', enum: ['pdf', 'docx', 'text'] },
          content: { type: 'string', description: 'The full document in Markdown' },
        },
        required: ['title', 'content'],
      },
    },
  ];
}
export async function runDocTool(name, args, fx = () => {}) {
  const r = await makeDocument(args);
  if (r.item) fx({ type: 'media', item: publicItem(r.item), text: historyText(r.item) });
  return r.answer || r;
}
