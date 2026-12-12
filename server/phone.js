// His phone line: he can text her or ring her real phone number, and she can text him back. Off until it is set
// up: an account with Twilio (a phone service) whose keys go in .env (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
// TWILIO_FROM, his own number), and her mobile number in Settings. Only ever her number: there is no way to give
// him another one.
//
// - When she asks, he texts her (a list, a note) or rings her (phone_her); her phone rings and a voice reads his
//   words (the phone service's voice: his own voice would need his server on the internet, and it never is).
// - A call he makes in the app that she does not answer within a few minutes rings her real phone instead
//   (unless she switched that off), in the day only.
// - Texts she sends to his number are picked up every minute (he asks the phone service; nothing reaches into the
//   Mac) and answered by text, and both show in the chat like typed messages.
// A few calls and texts a day at most.
import { config } from './config.js';
import { dataPath, readJSON, writeJSON, clip, log, sendJSON, readBody } from './util.js';
import { parts } from './clock.js';
import { deliverHooks, callItem } from './moments.js';

const STATE = () => dataPath('phone.json');
const LIMITS = { calls: 3, texts: 12, textChars: 1200, callChars: 600 };
const RING_AFTER_MS = 3 * 60_000;
const POLL_MS = 60_000;
const API = 'https://api.twilio.com/2010-04-01';

export const phoneHooks = {
  fetch: (...a) => fetch(...a),
  now: () => Date.now(),
  env: () => process.env,
  // her text -> his reply (brain.js textTurn), set by initPhone
  reply: null,
};

let state = null;
const load = () => (state ||= readJSON(STATE(), { days: {}, seen: [], since: 0 }));
const save = () => writeJSON(STATE(), load());
const today = () => parts(new Date(phoneHooks.now()), config().timezone).date;
const hour = () => parts(new Date(phoneHooks.now()), config().timezone).hh;
const count = (kind) => load().days[today()]?.[kind] || 0;
function bump(kind) {
  const d = load();
  const k = today();
  (d.days[k] ||= {})[kind] = (d.days[k]?.[kind] || 0) + 1;
  for (const x of Object.keys(d.days).sort().slice(0, -14)) delete d.days[x];
  save();
}

// Set up: the phone service's keys, his number, and hers.
export function phoneReady() {
  const e = phoneHooks.env();
  const her = config().herPhone;
  return !!(e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN && /^\+[1-9]\d{6,14}$/.test(e.TWILIO_FROM || '') && /^\+[1-9]\d{6,14}$/.test(her || ''));
}
export function phoneStatus() {
  const e = phoneHooks.env();
  return {
    ready: phoneReady(),
    keys: !!(e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN && e.TWILIO_FROM),
    herPhone: config().herPhone || '',
    ring: config().phoneRing !== false,
    texts: config().phoneTexts !== false,
    today: { calls: count('calls'), texts: count('texts') },
    limits: { calls: LIMITS.calls, texts: LIMITS.texts },
  };
}

async function twilio(path, { method = 'GET', form } = {}) {
  const e = phoneHooks.env();
  const res = await phoneHooks.fetch(`${API}/Accounts/${encodeURIComponent(e.TWILIO_ACCOUNT_SID)}/${path}`, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`${e.TWILIO_ACCOUNT_SID}:${e.TWILIO_AUTH_TOKEN}`).toString('base64')}`, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`the phone service said no (${res.status}${data.message ? `: ${clip(data.message, 140)}` : ''})`);
  return data;
}

const xml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Words for the phone: no Markdown, links or code (a text keeps its lines: a list stays a list).
const plain = (t, { lines = false } = {}) => {
  const s = String(t || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]+/g, '');
  return (lines ? s.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ')).trim();
};

export async function textHer(text) {
  if (!phoneReady()) return { ok: false, error: 'My phone line is not set up yet.' };
  const body = clip(plain(text, { lines: true }), LIMITS.textChars);
  if (!body) return { ok: false, error: 'Nothing to send.' };
  if (count('texts') >= LIMITS.texts) return { ok: false, error: `I have sent you ${LIMITS.texts} texts today already.` };
  await twilio('Messages.json', { method: 'POST', form: { To: config().herPhone, From: phoneHooks.env().TWILIO_FROM, Body: body } });
  bump('texts');
  log('texted her', clip(body, 60));
  return { ok: true, sent: 'text' };
}

export async function callHer(text, { why = 'asked' } = {}) {
  if (!phoneReady()) return { ok: false, error: 'My phone line is not set up yet.' };
  const words = clip(plain(text), LIMITS.callChars);
  if (!words) return { ok: false, error: 'Nothing to say.' };
  if (count('calls') >= LIMITS.calls) return { ok: false, error: `I have rung you ${LIMITS.calls} times today already.` };
  const voice = config().phoneVoice || 'Polly.Brian';
  const name = (config().bearName || 'your bear').split(/\s+/)[0];
  const twiml = `<Response><Pause length="1"/><Say voice="${xml(voice)}">${xml(`Hello, it is ${name}. ${words}`)}</Say><Pause length="1"/><Say voice="${xml(voice)}">${xml('Open the app whenever you like, and I will be right there.')}</Say></Response>`;
  await twilio('Calls.json', { method: 'POST', form: { To: config().herPhone, From: phoneHooks.env().TWILIO_FROM, Twiml: twiml } });
  bump('calls');
  log('rang her phone', why);
  return { ok: true, sent: 'call' };
}

// A call he made in the app: if she has not answered it in a few minutes, her real phone rings (in the day only).
const rings = new Map();
function afterCall(item) {
  if (!phoneReady() || config().phoneRing === false) return;
  clearTimeout(rings.get(item.id));
  const t = setTimeout(() => {
    rings.delete(item.id);
    const it = callItem(item.id);
    if (!it || it.seen) return;
    const h = hour();
    if (h < 8 || h >= 21) return;
    callHer(item.text, { why: 'she did not answer in the app' }).catch((e) => log('ringing her phone failed', clip(e.message, 160)));
  }, RING_AFTER_MS);
  t.unref?.();
  rings.set(item.id, t);
}

// Texts she sent to his number since the last look, oldest first, each answered by text.
let polling = false;
export async function pollTexts() {
  if (polling || !phoneReady() || config().phoneTexts === false || !phoneHooks.reply) return 0;
  polling = true;
  try {
    const d = load();
    const e = phoneHooks.env();
    const since = new Date(Math.max(d.since || 0, phoneHooks.now() - 2 * 86400_000)).toISOString().slice(0, 10);
    const r = await twilio(`Messages.json?${new URLSearchParams({ To: e.TWILIO_FROM, 'DateSent>': since, PageSize: '30' })}`);
    const fresh = (r.messages || [])
      .filter((m) => m.direction === 'inbound' && m.from === config().herPhone && !d.seen.includes(m.sid) && Date.parse(m.date_sent || m.date_created) > (d.since || 0))
      .sort((a, b) => Date.parse(a.date_sent || a.date_created) - Date.parse(b.date_sent || b.date_created));
    // (the first look only notes what is there: texts from before he could answer are not answered now)
    const first = !d.since;
    d.since ||= phoneHooks.now();
    let n = 0;
    for (const m of fresh) {
      d.seen = [...d.seen, m.sid].slice(-300);
      save();
      if (first) continue;
      const her = clip(String(m.body || '').trim(), 2000);
      if (!her) continue;
      n++;
      log('a text from her');
      try {
        const reply = await phoneHooks.reply(her);
        if (reply) await textHer(reply);
      } catch (err) {
        log('answering her text failed', clip(err.message, 160));
      }
    }
    save();
    return n;
  } finally {
    polling = false;
  }
}

// ---------- his tool ----------
export const phoneDeclaration = {
  name: 'phone_her',
  description:
    'Text her real phone, or ring it (a voice reads your words, then tells her to open the app). Only when she asks you to ("text me that list", "ring me so I wake up"), or for something that really matters while the app is closed. Never more than a few a day. To call her in the app at a set time, use schedule_moment with call: true instead (if she misses it, her real phone rings).',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      how: { type: 'string', enum: ['text', 'call'] },
      text: { type: 'string', description: 'What to text her, or what to say when she picks up (plain words, no Markdown)' },
    },
    required: ['how', 'text'],
  },
};
export async function runPhoneTool(a = {}) {
  if (!phoneReady()) return { ok: false, error: 'Your phone line is not set up yet: it needs an account with a phone service and her number in Settings (whoever looks after you sets it up).' };
  try {
    return a.how === 'call' ? await callHer(a.text) : await textHer(a.text);
  } catch (e) {
    return { ok: false, error: clip(e.message, 200) };
  }
}
export const phoneLine = () => (phoneReady() ? 'You have a phone line: you can text her real phone or ring it (phone_her), and she can text you; her texts reach you like typed messages, and your answers go back by text (keep those short and plain).' : '');

// ---------- routes (behind her login) ----------
export async function phoneRoutes(req, res, url, { isAuthed }) {
  if (!url.pathname.startsWith('/api/phone')) return false;
  if (!isAuthed(req)) return sendJSON(res, 401, { error: 'not logged in' }), true;
  if (url.pathname === '/api/phone' && req.method === 'GET') return sendJSON(res, 200, phoneStatus()), true;
  if (url.pathname === '/api/phone/test' && req.method === 'POST') {
    try {
      const r = await textHer(`Hello from ${(config().bearName || 'your bear').split(/\s+/)[0]}! This is my phone number now: text me here whenever you like.`);
      return sendJSON(res, r.ok ? 200 : 409, r), true;
    } catch (e) {
      return sendJSON(res, 502, { ok: false, error: clip(e.message, 200) }), true;
    }
  }
  return sendJSON(res, 404, { error: 'not found' }), true;
}

let timer = null;
export function initPhone({ reply } = {}) {
  if (reply) phoneHooks.reply = reply;
  deliverHooks.afterCall = afterCall;
  clearInterval(timer);
  timer = setInterval(() => pollTexts().catch((e) => log('reading her texts failed', clip(e.message, 160))), POLL_MS);
  timer.unref?.();
}

export const _test = { reset: () => ((state = null), rings.clear()), load, afterCall, RING_AFTER_MS };
