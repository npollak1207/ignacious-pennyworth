// HTTP routes for the self-programming workshop and the skill SDK (window.bear), kept out of index.js:
//   GET  /draft/:sid/:n?t=          the live preview of a version while its files are still being written
//   POST /api/skills/:sid/run       one of its abilities, with the checked doors (sites, other skills)
//   POST /api/skills/:sid/call      another skill's ability (composition; approved once)
//   POST /api/skills/:sid/ai        text or picture questions to the fast model, within a daily ration
//   POST /api/skills/:sid/say       a spoken line (rationed; cached) for bear.say(text, { aloud: true })
//   POST /api/skills/:sid/notify    he tells her something now (a few a day)
//   POST /api/skills/:sid/schedule  reminders the app sets (add, list, cancel its own)
//   POST /api/skills/:sid/remember  keeps something in his memory (the page asked her first)
//   POST /api/skills/:sid/quiz      gentle trivia from his memories (needs the "memories" permission)
//   GET  /api/skills/:sid/access    what it asks for and what she allowed; POST grant / revoke
//   POST /api/skills/:sid/tweak     an instant change to the open app; POST undo
//   POST /api/skills/:sid/opened    which app she has open (for voice tweaks); POST closed
//   GET  /api/lessons               the lessons notebook; POST /api/lessons/:id/remove
//   POST /api/skills/:sid/signals   anonymous interaction counts from one visit (no text, no values); GET a summary
//   GET  /sketch/:sid/:n/:i?t=      one of the design sketches of a build (an image)
//   POST /api/builds/:id/sketch     her pick among the sketches ({ choice: 1-3 or "any" })
//   GET  /api/library               his component library; POST /api/library/extract { skill, version }
//   GET  /api/prepared              what he is preparing ahead, and today's speculative spending; POST /api/prepare { request, kind }
import { sendJSON, readBody, clip, dataPath, readJSON, writeJSON, today, log, noEmoji } from './util.js';
import { getSkill, manifestOf, checkFrameToken, publicSkill, listSkills } from './skills.js';
import { buildFrameHtml, FRAME_CSP, frameCsp, originOf } from './frame.js';
import { draftHtml } from './builder.js';
import { runAbility } from './abilities.js';
import * as grants from './grants.js';
import { generate, models, parseJSONLoose } from './workshop-ai.js';
import { scheduleMoment, upcomingMoments, cancelMoment, deliver } from './moments.js';
import { remember } from './memory.js';
import { makeQuiz } from './trivia.js';
import { skillSay } from './skill-speech.js';
import { quickTweak, undoTweak, setOpenApp } from './quick.js';
import { lessons, removeLesson } from './lessons.js';
import { installStarters } from './starters.js';
import { config } from './config.js';
import { onApproved, versionDir, readFiles } from './skills.js';
import { initLibrary, listComponents, extractComponent } from './library.js';
import { recordVisit, summary as signalSummary, observations } from './signals.js';
import { pickSketch } from './builder.js';
import { preparedStats, prepareBuild } from './prepare.js';
import fs from 'node:fs';
import path from 'node:path';

const RATION = dataPath('skill-rations.json');
const LIMITS = { ai: 40, aiUsd: 0.3, notify: 3, remember: 10, schedule: 20 };

// Per-skill daily counters (ai calls, notices, memories).
export function ration(sid, kind, { limit, add = 1, usd = 0 } = {}) {
  const day = today(config().timezone);
  const d = readJSON(RATION, {});
  const t = d.day === day ? d : { day, skills: {} };
  const r = (t.skills[sid] ||= {});
  if (limit != null && (r[kind] || 0) + add > limit) return false;
  r[kind] = (r[kind] || 0) + add;
  if (usd) r[`${kind}Usd`] = +((r[`${kind}Usd`] || 0) + usd).toFixed(5);
  writeJSON(RATION, t);
  return true;
}
function rationUsd(sid, kind) {
  const d = readJSON(RATION, {});
  return d.day === today(config().timezone) ? d.skills?.[sid]?.[`${kind}Usd`] || 0 : 0;
}

export function initSkillApi() {
  try {
    const r = installStarters();
    if (r.installed.length || r.upgraded.length) log('starter skills', JSON.stringify(r));
  } catch (e) {
    log('starter skills failed', e.message);
  }
  initLibrary({ onApproved });
}

const skillName = (id) => getSkill(id)?.name || id;

export function accessInfo(sid, n) {
  const s = getSkill(sid);
  const m = manifestOf(sid, n || s?.live || s?.pending) || {};
  const want = grants.requested(m);
  const miss = grants.missing(sid, m);
  return { requested: want, granted: grants.grantsOf(sid), missing: miss, needs: grants.anyMissing(miss), describe: grants.describeAccess(miss, skillName), describeAll: grants.describeAccess(want, skillName) };
}

// Returns true when it handled the request.
export async function extraRoutes(req, res, url, { isAuthed }) {
  const p = url.pathname;
  const m = req.method;
  let mm;
  if ((mm = p.match(/^\/draft\/([a-z0-9-]+)\/(\d+)$/)) && m === 'GET') {
    const [, sid, n] = mm;
    if (!checkFrameToken(sid, +n, url.searchParams.get('t'))) return sendJSON(res, 403, { error: 'bad token' }), true;
    const html = buildFrameHtml(sid, +n, { test: true, html: draftHtml(sid, +n) || undefined });
    if (!html) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': FRAME_CSP, 'cache-control': 'no-store' });
      res.end('<!doctype html><body style="margin:0;background:#efe8dd"></body>');
      return true;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': frameCsp(originOf(req)), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    res.end(html);
    return true;
  }
  if ((mm = p.match(/^\/sketch\/([a-z0-9-]+)\/(\d+)\/([1-3])$/)) && m === 'GET') {
    const [, sid, n, i] = mm;
    if (!checkFrameToken(sid, +n, url.searchParams.get('t'))) return sendJSON(res, 403, { error: 'bad token' }), true;
    const file = path.join(versionDir(sid, +n), 'sketches', `sketch-${i}.webp`);
    if (!fs.existsSync(file)) return sendJSON(res, 404, { error: 'no such sketch' }), true;
    res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
    res.end(fs.readFileSync(file));
    return true;
  }
  if (p === '/api/lessons' || p.startsWith('/api/lessons/') || p === '/api/library' || p === '/api/library/extract' || p === '/api/prepared' || p === '/api/prepare' || /^\/api\/builds\/b[a-z0-9]+\/sketch$/.test(p) || /^\/api\/skills\/[a-z0-9-]+\/(run|call|ai|say|notify|schedule|remember|quiz|access|grant|revoke|tweak|undo|opened|closed|signals)$/.test(p)) {
    if (!isAuthed(req)) return sendJSON(res, 401, { error: 'locked' }), true;
  } else return false;

  if (p === '/api/lessons' && m === 'GET') return sendJSON(res, 200, { lessons: lessons() }), true;
  if (p === '/api/library' && m === 'GET') return sendJSON(res, 200, { components: listComponents().map(({ js, css, tests, ...c }) => ({ ...c, tests: tests?.length || 0, bytes: (js || '').length + (css || '').length })) }), true;
  if (p === '/api/prepared' && m === 'GET') return sendJSON(res, 200, preparedStats()), true;
  if (p === '/api/prepare' && m === 'POST') {
    const body = await readBody(req);
    return sendJSON(res, 200, prepareBuild({ request: body.request, kind: body.kind, nameHint: body.name_hint })), true;
  }
  if (p === '/api/library/extract' && m === 'POST') {
    const body = await readBody(req);
    const s = getSkill(String(body.skill || ''));
    if (!s) return sendJSON(res, 404, { error: 'no such skill' }), true;
    try {
      return sendJSON(res, 200, await extractComponent({ sid: s.id, n: +body.version || s.live || s.pending, force: true })), true;
    } catch (e) {
      return sendJSON(res, 400, { error: clip(e.message, 300) }), true;
    }
  }
  if ((mm = p.match(/^\/api\/builds\/(b[a-z0-9]+)\/sketch$/)) && m === 'POST') {
    const body = await readBody(req);
    const r = pickSketch(mm[1], body.choice);
    return sendJSON(res, r.ok ? 200 : 409, r), true;
  }
  if ((mm = p.match(/^\/api\/lessons\/([a-z0-9]+)\/remove$/)) && m === 'POST') return sendJSON(res, 200, { ok: removeLesson(mm[1]) }), true;

  mm = p.match(/^\/api\/skills\/([a-z0-9-]+)\/([a-z]+)$/);
  if (!mm) return false;
  const [, sid, action] = mm;
  const s = getSkill(sid);
  if (!s) return sendJSON(res, 404, { error: 'no such skill' }), true;
  if (action === 'access' && m === 'GET') return sendJSON(res, 200, accessInfo(sid, +url.searchParams.get('v') || undefined)), true;
  if (action === 'signals' && m === 'GET') {
    const sum = signalSummary(sid, { days: Math.min(60, +url.searchParams.get('days') || 28) });
    return sendJSON(res, 200, { summary: sum, observations: observations(sum, readFiles(sid, s.live || s.pending)['ui.html'] || '') }), true;
  }
  if (m !== 'POST') return false;
  const body = await readBody(req);
  try {
    const out = await handle(s, action, body);
    sendJSON(res, out?.status || 200, out?.status ? out.body : out);
  } catch (e) {
    sendJSON(res, e.code === 'BUDGET' ? 429 : 400, { error: e.code === 'BUDGET' ? 'budget' : clip(e.message, 300) });
  }
  return true;
}

async function handle(s, action, body) {
  const sid = s.id;
  switch (action) {
    case 'run': {
      const n = body.version && s.versions.some((v) => v.n === +body.version && ['review', 'approved', 'retired'].includes(v.status)) ? +body.version : undefined;
      return runAbility(sid, String(body.name || ''), body.input || {}, { version: n });
    }
    case 'call': {
      const other = String(body.skill || '');
      const tool = String(body.tool || '');
      if (other !== sid && !grants.allowed(sid, 'use', `${other}.${tool}`)) {
        const declared = grants.requested(manifestOf(sid, s.live || s.pending)).uses.includes(`${other}.${tool}`);
        return { ok: false, error: declared ? 'She has not allowed this yet' : `Declare "${other}.${tool}" in manifest.uses`, needsApproval: declared ? { skill: sid } : undefined };
      }
      const r = await runAbility(other, tool, body.input || {}, { depth: 1 });
      return r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error, needsApproval: r.needsApproval };
    }
    case 'ai': {
      if (rationUsd(sid, 'ai') >= LIMITS.aiUsd || !ration(sid, 'ai', { limit: LIMITS.ai })) return { status: 429, body: { error: `${s.name} has asked enough questions today` } };
      const c = config();
      const parts = [];
      const img = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
      if (img) {
        if (img[2].length > 6_000_000) return { status: 413, body: { error: 'That picture is too big' } };
        parts.push({ inlineData: { mimeType: img[1], data: img[2] } });
      }
      parts.push({ text: clip(String(body.prompt || ''), 8000) || 'Describe this picture.' });
      const system = `${clip(String(body.system || ''), 2000) || `You help power a small app called "${s.name}" that ${c.bearName}, a teddy-bear companion, made for ${c.herName}.`} Be warm and concise. Never use emoji.${body.json ? ' Answer with JSON only.' : ' Plain text only.'}`;
      const r = await generate({ model: models().fast, system, parts, thinking: 'LOW', maxOutputTokens: 2000, json: !!body.json, kind: 'skill-ai' });
      ration(sid, 'ai', { add: 0, usd: r.usd || 0 });
      if (body.json) return { json: parseJSONLoose(r.text) ?? { text: r.text } };
      return { text: noEmoji(r.text || '') };
    }
    case 'say':
      return skillSay(sid, body.text);
    case 'notify': {
      const text = clip(noEmoji(String(body.text || '').trim()), 300);
      if (!text) return { status: 400, body: { error: 'Nothing to say' } };
      if (!ration(sid, 'notify', { limit: LIMITS.notify })) return { status: 429, body: { error: 'Enough notices from this app today' } };
      const how = await deliver({ kind: 'note', text, action: { type: 'open_skill', skillId: sid } });
      return { ok: true, how };
    }
    case 'schedule': {
      const by = `skill:${sid}`;
      const mine = () => upcomingMoments().filter((x) => x.by === by);
      if (body.op === 'list') return { items: mine().map(({ id, text, at, when, repeat }) => ({ id, text, at, when, repeat })) };
      if (body.op === 'cancel') {
        if (!mine().some((x) => x.id === body.id)) return { status: 404, body: { error: 'Not one of this app’s reminders' } };
        return cancelMoment(String(body.id));
      }
      if (body.op === 'add') {
        if (mine().length >= LIMITS.schedule) return { status: 429, body: { error: 'This app has set enough reminders' } };
        const r = scheduleMoment({ when: String(body.when || ''), text: clip(noEmoji(String(body.text || '')), 300), repeat: body.repeat, kind: 'reminder', by });
        return r.ok ? r : { status: 400, body: r };
      }
      return { status: 400, body: { error: 'op must be add, list or cancel' } };
    }
    case 'remember': {
      const text = clip(String(body.text || '').trim(), 300);
      if (!text) return { status: 400, body: { error: 'Nothing to remember' } };
      if (!ration(sid, 'remember', { limit: LIMITS.remember })) return { status: 429, body: { error: 'Enough memories from this app today' } };
      const r = await remember({ fact: `${text} (from ${s.name})`, category: 'general' });
      return { remembered: !!r.ok, note: r.note };
    }
    case 'quiz': {
      if (!grants.allowed(sid, 'permission', 'memories')) return { status: 403, body: { error: 'She has not let this app read memories', needsApproval: { skill: sid } } };
      return makeQuiz({ count: body.count, fresh: !!body.fresh });
    }
    case 'grant': {
      const n = +body.version || s.live || s.pending;
      const m = manifestOf(sid, n) || {};
      grants.grant(sid, m, body.only);
      return accessInfo(sid, n);
    }
    case 'revoke':
      grants.revoke(sid, body.what);
      return accessInfo(sid);
    case 'tweak':
      return quickTweak({ skillId: sid, request: body.request, from: body.version });
    case 'undo':
      return undoTweak({ skillId: sid });
    case 'opened':
      setOpenApp(sid, body.version);
      return { ok: true };
    case 'closed':
      setOpenApp(null);
      return { ok: true };
    case 'signals':
      return recordVisit(sid, { ms: body.ms, signals: body.signals, version: body.version });
    default:
      return { status: 404, body: { error: 'unknown action' } };
  }
}

export const _test = { handle, LIMITS };
