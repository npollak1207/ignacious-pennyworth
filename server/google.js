// Her own Google account, when she connects it (Settings, Google account): Gmail to read (never to send, delete or
// change) and Google Calendar to read and add to. Connecting is a one-time Google sign-in she does herself, on the
// computer he lives on (Google sends the sign-in back to this computer's own address, 127.0.0.1). What Google gives
// back stays in data/google.json, readable only by this computer's user; her email is fetched only when she asks
// about it and goes only to Google's model to answer her. Disconnecting revokes the access at Google too.
//
// Setup, once, by whoever runs him: a Google Cloud OAuth client of the "Desktop app" type, with the Gmail API and
// the Google Calendar API turned on; its id and secret go in .env as GOOGLE_OAUTH_CLIENT_ID and
// GOOGLE_OAUTH_CLIENT_SECRET (README, "Her Google account").
import crypto from 'node:crypto';
import fs from 'node:fs';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';

const FILE = () => dataPath('google.json');
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/calendar.events'];
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
export const googleHooks = { fetch: (...a) => fetch(...a) };

const client = () => ({ id: process.env.GOOGLE_OAUTH_CLIENT_ID || '', secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '' });
export const googleConfigured = () => !!(client().id && client().secret);
const tokens = () => readJSON(FILE(), null);
function saveTokens(t) {
  writeJSON(FILE(), t);
  try {
    fs.chmodSync(FILE(), 0o600);
  } catch {}
}
export const googleConnected = () => googleConfigured() && !!tokens()?.refresh_token;
export const gmailReady = () => googleConnected() && /gmail\.readonly/.test(tokens()?.scope || '');
export const gcalReady = () => googleConnected() && /calendar\.events/.test(tokens()?.scope || '');
export function googleStatus() {
  const t = tokens();
  return { configured: googleConfigured(), connected: googleConnected(), email: t?.email || '', gmail: gmailReady(), calendar: gcalReady(), since: t?.at || null, broken: !!t?.broken };
}

// ---------- signing in (OAuth with PKCE) ----------
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pending = new Map(); // state -> { verifier, redirect, at }

export function authStart(redirect) {
  if (!googleConfigured()) throw new Error('Google sign-in is not set up yet');
  for (const [k, v] of pending) if (Date.now() - v.at > 15 * 60_000) pending.delete(k);
  const state = b64url(crypto.randomBytes(18));
  const verifier = b64url(crypto.randomBytes(48));
  pending.set(state, { verifier, redirect, at: Date.now() });
  const q = new URLSearchParams({
    client_id: client().id,
    redirect_uri: redirect,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function tokenPost(params) {
  const r = await googleHooks.fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params), signal: AbortSignal.timeout(15_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error_description || j.error || `Google answered HTTP ${r.status}`), { code: j.error, status: r.status });
  return j;
}

// The email address in Google's sign-in answer (straight from Google over HTTPS, so not re-verified).
function emailOf(idToken) {
  try {
    return String(JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8')).email || '');
  } catch {
    return '';
  }
}

export async function authFinish({ code, state }) {
  const p = pending.get(String(state || ''));
  pending.delete(String(state || ''));
  if (!p || Date.now() - p.at > 15 * 60_000) throw new Error('This sign-in has expired; start it again.');
  const j = await tokenPost({ code: String(code || ''), client_id: client().id, client_secret: client().secret, redirect_uri: p.redirect, grant_type: 'authorization_code', code_verifier: p.verifier });
  if (!j.refresh_token) throw new Error('Google did not give lasting access; remove the app at myaccount.google.com/permissions and connect again.');
  saveTokens({ refresh_token: j.refresh_token, access_token: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000, scope: j.scope || '', email: emailOf(j.id_token), at: new Date().toISOString() });
  log('google account connected', /gmail/.test(j.scope || '') ? 'gmail' : '', /calendar/.test(j.scope || '') ? 'calendar' : '');
  return googleStatus();
}

async function accessToken() {
  const t = tokens();
  if (!googleConfigured() || !t?.refresh_token) throw Object.assign(new Error('Her Google account is not connected'), { notConnected: true });
  if (t.access_token && t.expires > Date.now() + 60_000) return t.access_token;
  try {
    const j = await tokenPost({ client_id: client().id, client_secret: client().secret, refresh_token: t.refresh_token, grant_type: 'refresh_token' });
    Object.assign(t, { access_token: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000, broken: false });
    saveTokens(t);
    return t.access_token;
  } catch (e) {
    // Access taken back (or expired): she needs to connect again.
    if (e.code === 'invalid_grant') {
      saveTokens({ ...t, access_token: '', broken: true });
      throw Object.assign(new Error('Her Google account needs connecting again (Settings, Google account)'), { notConnected: true });
    }
    throw e;
  }
}

async function gapi(url, { method = 'GET', body } = {}) {
  const tok = await accessToken();
  const r = await googleHooks.fetch(url, { method, headers: { authorization: `Bearer ${tok}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error?.message || `Google answered HTTP ${r.status}`), { status: r.status });
  return j;
}

export async function disconnectGoogle() {
  const t = tokens();
  if (t?.refresh_token) {
    await googleHooks
      .fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t.refresh_token }), signal: AbortSignal.timeout(10_000) })
      .catch(() => {});
  }
  fs.rmSync(FILE(), { force: true });
  log('google account disconnected');
  return googleStatus();
}

// ---------- Gmail (read only) ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const unhtml = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' && e !== '#39' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
const header = (m, name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
const okMailId = (id) => /^[\w-]{6,40}$/.test(String(id || ''));

export async function searchMail({ query = '', max = 8 } = {}) {
  const q = clip(String(query || '').trim(), 200) || 'in:inbox';
  const n = Math.max(1, Math.min(15, Math.round(+max || 8)));
  const list = await gapi(`${GMAIL}/messages?${new URLSearchParams({ q, maxResults: String(n) })}`);
  const msgs = await Promise.all((list.messages || []).map((m) => gapi(`${GMAIL}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`).catch(() => null)));
  return msgs.filter(Boolean).map((m) => ({ id: m.id, from: clip(header(m, 'From'), 120), subject: clip(header(m, 'Subject'), 200), date: header(m, 'Date'), snippet: clip(unhtml(m.snippet), 220), unread: (m.labelIds || []).includes('UNREAD') }));
}

// The words of an email: its plain-text part, or its HTML part as text.
export function mailText(payload) {
  const parts = [];
  const walk = (p) => {
    if (!p) return;
    if (p.parts) p.parts.forEach(walk);
    else if (p.body?.data && /^text\/(plain|html)/.test(p.mimeType || '')) parts.push({ type: p.mimeType, text: Buffer.from(p.body.data, 'base64url').toString('utf8') });
  };
  walk(payload);
  const plain = parts.find((p) => p.type.startsWith('text/plain'));
  if (plain) return plain.text.replace(/\r\n/g, '\n').trim();
  const html = parts.find((p) => p.type.startsWith('text/html'));
  if (!html) return '';
  return unhtml(
    html.text
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*/g, '\n\n')
    .trim();
}
const attachmentsOf = (payload) => {
  const out = [];
  const walk = (p) => {
    if (!p) return;
    if (p.filename) out.push(p.filename);
    (p.parts || []).forEach(walk);
  };
  walk(payload);
  return out;
};

export async function readMail(id) {
  if (!okMailId(id)) throw new Error('That is not an email id from check_email');
  const m = await gapi(`${GMAIL}/messages/${id}?format=full`);
  return { id: m.id, from: header(m, 'From'), to: header(m, 'To'), subject: header(m, 'Subject'), date: header(m, 'Date'), text: clip(mailText(m.payload), 12_000), ...(attachmentsOf(m.payload).length ? { attachments: attachmentsOf(m.payload) } : {}) };
}

// ---------- Google Calendar ----------
// Her events between two times, as Google gives them (calendar.js turns them into its own shape).
export async function listCalendarEvents({ from, to }) {
  const out = [];
  let pageToken = '';
  for (let i = 0; i < 4; i++) {
    const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', ...(pageToken ? { pageToken } : {}) });
    const j = await gapi(`${CAL}?${q}`);
    out.push(...(j.items || []));
    pageToken = j.nextPageToken || '';
    if (!pageToken) break;
  }
  return out;
}

// start/end: 'YYYY-MM-DDTHH:MM' her local time, or 'YYYY-MM-DD' (all day, end not included).
export async function addCalendarEvent({ title, start, end, allDay, place = '', notes = '', tz }) {
  const when = (v) => (allDay ? { date: v } : { dateTime: `${v}:00`, timeZone: tz });
  const e = await gapi(CAL, { method: 'POST', body: { summary: clip(title, 200), ...(place ? { location: clip(place, 200) } : {}), ...(notes ? { description: clip(notes, 2000) } : {}), start: when(start), end: when(end) } });
  return { id: e.id, link: e.htmlLink || '' };
}
export async function deleteCalendarEvent(id) {
  if (!/^[\w-]{3,1024}$/.test(String(id || ''))) throw new Error('bad event id');
  await gapi(`${CAL}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------- his tools ----------
export function googleDeclarations() {
  if (!gmailReady()) return [];
  return [
    {
      name: 'check_email',
      description:
        "Look in her Gmail, only when she asks about her email. Searches like Gmail's search box (from:emma, is:unread, newer_than:2d, subject:invoice, or plain words) and gives the sender, subject, date and first line of each. You can only read her email: never send, delete or change anything.",
      parametersJsonSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Gmail search, e.g. "from:emma newer_than:7d" (empty: her newest emails)' },
          max: { type: 'number', description: 'How many (default 8, at most 15)' },
        },
      },
    },
    {
      name: 'read_email',
      description: 'Read one whole email found with check_email (by its id) when she wants to know what it says.',
      parametersJsonSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    },
  ];
}
export const GOOGLE_TOOLS = new Set(['check_email', 'read_email']);
export async function runGoogleTool(name, args = {}) {
  try {
    if (name === 'check_email') {
      const mails = await searchMail(args);
      return { ok: true, emails: mails, note: mails.length ? 'Tell her what matters in a few words (who, what about); offer to read one. Her email is private: never remember anything from it unless she asks.' : 'Nothing matches.' };
    }
    if (name === 'read_email') return { ok: true, email: await readMail(args.id), note: 'Tell her what it says in your own words, briefly, unless she asks for all of it.' };
  } catch (e) {
    log('google tool failed', name, e.status || '', clip(e.message, 160));
    return { ok: false, error: e.notConnected ? 'Her Google account is not connected (or needs connecting again in Settings). Tell her.' : 'Her Gmail could not be reached just now. Tell her briefly.' };
  }
  return { ok: false, error: 'unknown' };
}
