// Her Google Drive, when she connected her Google account with Drive allowed (google.js): finding her files,
// reading one (a Google Doc as text, a Sheet as a table, a Word file, a PDF, plain text), and making a new Google
// Doc or Sheet for her (it goes in her Drive; he can only ever change the files he made). Her files are read only
// when she asks, and go only to Google's model to answer her.
import { gfetch, gapi, driveReady } from './google.js';
import { docxText, parseMd, docHtml } from './docs.js';
import { parseCsv, toCsv } from './sheets.js';
import { saveMedia, publicItem, historyText } from './media.js';
import { ai, record, textOf } from './gemini.js';
import { config } from './config.js';
import { clip, log } from './util.js';

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink';
const G = 'application/vnd.google-apps.';
const KIND = { [`${G}document`]: 'Google Doc', [`${G}spreadsheet`]: 'Google Sheet', [`${G}presentation`]: 'Google Slides', [`${G}folder`]: 'folder', 'application/pdf': 'PDF', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word', 'text/plain': 'text', 'text/csv': 'CSV' };
const MAX_BYTES = 10 * 1024 * 1024;
const okId = (id) => /^[\w-]{10,200}$/.test(String(id || ''));
export const driveHooks = { pdfText: null };

// Drive's search language: words are looked for in names and in the text of the files.
export async function searchDrive({ query = '', max = 10 } = {}) {
  const words = String(query || '')
    .replace(/['\\]/g, ' ')
    .trim()
    .slice(0, 120);
  const n = Math.max(1, Math.min(20, Math.round(+max || 10)));
  const q = words ? `(name contains '${words}' or fullText contains '${words}') and trashed = false` : 'trashed = false';
  const j = await gapi(`${API}?${new URLSearchParams({ q, pageSize: String(n), fields: 'files(id,name,mimeType,modifiedTime,webViewLink,size)', ...(words ? {} : { orderBy: 'modifiedTime desc' }) })}`);
  return (j.files || []).map((f) => ({ id: f.id, name: clip(f.name, 120), type: KIND[f.mimeType] || f.mimeType?.split('/').pop() || 'file', modified: f.modifiedTime, link: f.webViewLink || '' }));
}

async function body(url, max = MAX_BYTES) {
  const r = await gfetch(url, { timeoutMs: 45_000 });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw Object.assign(new Error(j.error?.message || `Google answered HTTP ${r.status}`), { status: r.status });
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > max) throw new Error('That file is too big to read here (over 10 MB).');
  return buf;
}

// A PDF's words, read by the fast model (Drive has no text version of a PDF).
async function pdfText(buf) {
  if (driveHooks.pdfText) return driveHooks.pdfText(buf);
  const model = config().models.fast;
  const resp = await ai.models.generateContent({ model, contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'application/pdf', data: buf.toString('base64') } }, { text: 'Write out the text of this document, keeping headings and tables (as Markdown). No commentary.' }] }], config: { maxOutputTokens: 16000, thinkingConfig: { thinkingLevel: 'LOW' } } });
  record('drive', model, resp.usageMetadata);
  return textOf(resp);
}

export async function readDriveFile({ id } = {}) {
  if (!okId(id)) throw new Error('That is not a file id from search_drive');
  const f = await gapi(`${API}/${encodeURIComponent(id)}?fields=id,name,mimeType,size,webViewLink,modifiedTime`);
  const m = f.mimeType || '';
  let text;
  if (m === `${G}document` || m === `${G}presentation`) text = (await body(`${API}/${id}/export?mimeType=text/plain`)).toString('utf8');
  else if (m === `${G}spreadsheet`) {
    const csv = (await body(`${API}/${id}/export?mimeType=text/csv`)).toString('utf8');
    const rows = parseCsv(csv);
    text = `(the first sheet, ${rows.length} rows)\n${toCsv(rows.slice(0, 400))}`;
  } else if (m.startsWith(G)) throw new Error(`He cannot read a ${KIND[m] || m.slice(G.length)}.`);
  else {
    if (+f.size > MAX_BYTES) throw new Error('That file is too big to read here (over 10 MB).');
    const buf = await body(`${API}/${id}?alt=media`);
    if (m === 'application/pdf') text = await pdfText(buf);
    else if (/wordprocessingml/.test(m)) text = docxText(buf);
    else if (/^text\/|json|xml|csv/.test(m)) text = buf.toString('utf8');
    else throw new Error(`He cannot read this kind of file (${m}).`);
  }
  return { id: f.id, name: f.name, type: KIND[m] || m, modified: f.modifiedTime, link: f.webViewLink || '', text: clip(text, 30_000), cut: text.length > 30_000 };
}

// Makes a file in her Drive from text, converted by Google into a Doc or a Sheet.
async function upload({ name, mime, as, content }) {
  const boundary = `b${Math.random().toString(36).slice(2)}`;
  const meta = JSON.stringify({ name, mimeType: as });
  const payload = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
  const r = await gfetch(UPLOAD, { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body: payload });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw Object.assign(new Error(j.error?.message || `Google answered HTTP ${r.status}`), { status: r.status });
  return { id: j.id, name: j.name || name, link: j.webViewLink || `https://drive.google.com/file/d/${j.id}/view` };
}
export async function makeGoogleDoc({ title = 'A document', markdown = '' } = {}) {
  title = clip(String(title).trim(), 120) || 'A document';
  const html = docHtml(title, parseMd(String(markdown || '')));
  return upload({ name: title, mime: 'text/html', as: `${G}document`, content: html });
}
export async function makeGoogleSheet({ title = 'A sheet', rows = [], csv = '' } = {}) {
  title = clip(String(title).trim(), 120) || 'A sheet';
  const table = Array.isArray(rows) && rows.length ? rows : parseCsv(String(csv || ''));
  if (!table.length) throw new Error('There is nothing to put in the sheet.');
  return upload({ name: title, mime: 'text/csv', as: `${G}spreadsheet`, content: toCsv(table.slice(0, 5000)) });
}

// ---------- his tools ----------
export const DRIVE_TOOLS = new Set(['search_drive', 'read_drive_file', 'make_google_doc', 'make_google_sheet']);
export function driveDeclarations() {
  if (!driveReady()) return [];
  return [
    {
      name: 'search_drive',
      description: 'Find files in her Google Drive by words in their names or their text (empty: her latest files). Shows them on her screen with Open links.',
      parametersJsonSchema: { type: 'object', properties: { query: { type: 'string' }, max: { type: 'number' } } },
    },
    {
      name: 'read_drive_file',
      description: 'Read one of her Drive files (by its id from search_drive): Google Docs, Sheets (the first sheet as a table), Slides, Word, PDF or text.',
      parametersJsonSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    },
    {
      name: 'make_google_doc',
      description: 'Make a new Google Doc in her Drive from your Markdown (a plan, letter, notes, itinerary) so she can edit and share it. A card with an Open button appears.',
      parametersJsonSchema: { type: 'object', properties: { title: { type: 'string' }, markdown: { type: 'string' } }, required: ['title', 'markdown'] },
    },
    {
      name: 'make_google_sheet',
      description: 'Make a new Google Sheet in her Drive: rows of cells, the first row the headings (a budget, a packing list with columns, a comparison table).',
      parametersJsonSchema: { type: 'object', properties: { title: { type: 'string' }, rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } } }, required: ['title', 'rows'] },
    },
  ];
}

export async function runDriveTool(name, args = {}, fx = () => {}) {
  const show = (item) => fx({ type: 'media', item: publicItem(item), text: historyText(item) });
  try {
    if (name === 'search_drive') {
      const files = await searchDrive(args);
      if (files.length) show(saveMedia({ kind: 'gfiles', title: args.query || 'Her latest files', card: { query: clip(args.query || '', 120), files: files.map(({ id, ...f }) => f) }, line: `[Files from her Google Drive${args.query ? ` for "${clip(args.query, 80)}"` : ''}: ${files.map((f) => `${f.name} (${f.type}, id ${f.id})`).join('; ')}]` }));
      return { ok: true, files, note: files.length ? 'They are on her screen with Open links. Say which look right; offer to read one.' : 'Nothing found.' };
    }
    if (name === 'read_drive_file') {
      const f = await readDriveFile(args);
      return { ok: true, file: f, note: 'Answer from it in your own words; her files are private, so never remember anything from them unless she asks.' };
    }
    if (name === 'make_google_doc' || name === 'make_google_sheet') {
      const doc = name === 'make_google_doc';
      const f = doc ? await makeGoogleDoc(args) : await makeGoogleSheet(args);
      show(saveMedia({ kind: 'gfile', title: f.name, card: { title: f.name, type: doc ? 'doc' : 'sheet', link: f.link }, line: `[A Google ${doc ? 'Doc' : 'Sheet'} he made in her Drive: "${f.name}"]` }));
      return { ok: true, file: { name: f.name }, note: `It is in her Google Drive; the card on her screen opens it. Tell her in a few words.` };
    }
  } catch (e) {
    log('drive tool failed', name, e.status || '', clip(e.message, 160));
    if (e.notConnected) return { ok: false, error: 'Her Google account is not connected (or needs connecting again in Settings). Tell her.' };
    if (e.status === 403 && /has not been used|disabled/i.test(e.message)) return { ok: false, error: 'Google Drive is not switched on for this app yet (the Drive API in the Google Cloud project). Tell her the person who set you up needs to turn it on.' };
    if (!e.status) return { ok: false, error: e.message };
    return { ok: false, error: 'Her Google Drive could not be reached just now. Tell her briefly.' };
  }
  return { ok: false, error: 'unknown' };
}
