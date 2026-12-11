// Instant tweaks: "make the text bigger" while she has the app open. The fast model answers with small
// search/replace patches, they are checked (static checks and a script parse) and saved as a new version,
// and the open frame is swapped to it within seconds. The full test bench then runs in the background;
// if it fails, the tweak is taken back and a proper workshop build takes over. Undo is one tap (or one
// sentence): the tweak version is rejected and the frame swaps back.
import { getSkill, readFiles, startVersion, writeVersionFile, finishVersion, reject, supersede, restoreVersion, approve, frameToken, FILES, listAssets, versionDir, getStorage } from './skills.js';
import { startBuild, isBuilding, baseUrl, emitGlobal } from './builder.js';
import { testSkill, staticChecks, scriptSyntaxErrors, warmUp, probeWithData } from './harness.js';
import { checkData, isEmptyStorage } from './datasafe.js';
import { applyPatch, diffStat } from './patch.js';
import { generate, models } from './workshop-ai.js';
import { testDoors } from './abilities.js';
import { extractLessons } from './lessons.js';
import { config } from './config.js';
import { clip, id as newId, log, noEmoji, writeJSON } from './util.js';
import fs from 'node:fs';
import path from 'node:path';

const inFlight = new Map(); // sid -> promise
let openApp = null; // { skill, version, at } what she has open right now (told by the app)

export function setOpenApp(sid, version) {
  openApp = sid ? { skill: sid, version: +version || null, at: Date.now() } : null;
}
export function getOpenApp() {
  // An app left open for hours is not "open" any more for the purposes of a voice tweak.
  if (openApp && Date.now() - openApp.at > 6 * 3600_000) openApp = null;
  return openApp;
}

const frameUrl = (sid, n) => `/frame/${sid}/${n}?t=${frameToken(sid, n)}`;

// Pulls <<<patch:F>>> and <<<file:F>>> blocks (and <<<too_big>>>) out of a whole answer.
export function parseBlocks(text) {
  const out = { patches: [], files: [], tooBig: null, say: '' };
  const t = String(text || '');
  const big = /<<<too_big>>>([\s\S]*?)(?:<<<end>>>|$)/.exec(t);
  if (big) out.tooBig = clip(big[1].trim(), 300) || 'That needs a proper go in the workshop.';
  const re = /<<<(patch|file):([^>\n]{1,60})>>>\r?\n?([\s\S]*?)<<<end>>>/g;
  let m;
  while ((m = re.exec(t))) (m[1] === 'patch' ? out.patches : out.files).push({ name: m[2].trim(), body: m[3] });
  const first = t.split('<<<')[0].trim();
  out.say = clip(noEmoji(first.replace(/\s+/g, ' ')), 240);
  return out;
}

// Applies the blocks to the files. Returns { files, changed: [names], failed: [reasons], stat }.
export function applyBlocks(files, blocks) {
  const next = { ...files };
  const changed = new Set();
  const failed = [];
  let added = 0;
  let removed = 0;
  for (const f of blocks.files) {
    if (!FILES.includes(f.name)) {
      failed.push(`${f.name} is not a skill file`);
      continue;
    }
    const st = diffStat(next[f.name] || '', f.body);
    added += st.added;
    removed += st.removed;
    next[f.name] = f.body.replace(/\n*$/, '\n');
    changed.add(f.name);
  }
  for (const p of blocks.patches) {
    if (next[p.name] == null) {
      failed.push(`${p.name} does not exist`);
      continue;
    }
    const r = applyPatch(next[p.name], p.body);
    for (const x of r.failed) failed.push(`${p.name}: ${x.reason}`);
    if (r.applied) {
      const st = diffStat(next[p.name], r.content);
      added += st.added;
      removed += st.removed;
      next[p.name] = r.content;
      changed.add(p.name);
    }
  }
  return { files: next, changed: [...changed], failed, stat: { added, removed } };
}

function prompt({ skill, files, request, errors, repair }) {
  const c = config();
  const first = c.bearName.trim().split(/\s+/)[0];
  const assets = listAssets(skill.id, skill.live || skill.pending || 1);
  const ask = repair
    ? `You fix "${skill.name}", a little app ${first} (a teddy-bear companion) made for ${c.herName}, with the smallest possible patch.\n${request}\nStart with one line "ROOT CAUSE: ..." and, if there is a general rule that would have prevented it in any app, one line "LESSON: ...".`
    : `You make a quick, small change to "${skill.name}", a little app ${first} (a teddy-bear companion) made for ${c.herName}. She has it open and asked: "${request}"`;
  return `${ask}
It runs in a locked iframe with window.bear (see the code). Keep the look (linen/paper, espresso ink, brass, serif headings, no emoji), the saved-data format and every feature; change only what she asked for. Keep the top-right 64x120 px free for the host's buttons.${assets.length ? ` Pictures: ${assets.join(', ')}.` : ''}
${errors ? `\nYour previous patches did not work:\n${errors.map((e) => `- ${e}`).join('\n')}\nTry again against the current files below.\n` : ''}
Current files:
${FILES.filter((f) => files[f] != null)
  .map((f) => `<<<file:${f}>>>\n${files[f]}\n<<<end>>>`)
  .join('\n')}

Answer with one short sentence in ${first}'s voice (gently British, no markdown) saying what you changed, then patch blocks, each SEARCH copied exactly from the current file and matching one place only:
<<<patch:ui.html>>>
<<<<<<< SEARCH
exact current lines
=======
new lines
>>>>>>> REPLACE
<<<end>>>
If the tests in manifest.json check something you change, patch them too. If the request needs new screens, new features or a big rework rather than a small edit, answer only <<<too_big>>>one short reason<<<end>>>.`;
}

// Her data first: a new version of an app she has saved things in is opened with a copy of them next to the
// version she uses, before it can reach her screen (datasafe.js; no model sees the data).
export async function dataGate(sid, n, { against, hidesData = false } = {}) {
  const st = getStorage(sid);
  if (isEmptyStorage(st)) return { pass: true, skipped: 'no saved data' };
  const s = getSkill(sid);
  const old = against || s.live || s.pending;
  if (!old || old === n) return { pass: true, skipped: 'nothing to compare with' };
  const url = (v) => `${baseUrl()}/frame/${sid}/${v}?t=${frameToken(sid, v)}&test=1`;
  try {
    return await checkData({ storage: st, oldUrl: url(old), newUrl: url(n), oldFiles: readFiles(sid, old), newFiles: readFiles(sid, n), probe: probeWithData, hidesData });
  } catch (e) {
    return { pass: false, problems: [`The data check failed: ${e.message}`], her: ['I could not check it against what you have saved'] };
  }
}

function quickProblems(files) {
  const { problems } = staticChecks(files);
  for (const e of scriptSyntaxErrors(files['ui.html'])) problems.push(`A script in ui.html does not parse: ${e}`);
  return problems;
}

// The quick path. Resolves as soon as the new version is on her screen (or with why it could not be).
export async function quickTweak({ skillId, request, from, origin = 'her' } = {}) {
  request = String(request || '').trim();
  const open = getOpenApp();
  const sid = skillId || open?.skill;
  const skill = sid && getSkill(sid);
  if (!skill) return { ok: false, error: 'Which app? Open it first, or say its name.' };
  if (request.length < 3) return { ok: false, error: 'What should change?' };
  if (inFlight.has(skill.id) || isBuilding(skill.id)) return { ok: false, error: `${skill.name} is already being changed; give it a moment.` };
  const n0 = +from || (open?.skill === skill.id && open.version) || skill.pending || skill.live;
  if (!n0) return { ok: false, error: `${skill.name} has no working version yet.` };
  const job = run({ skill, request, n0, origin });
  inFlight.set(skill.id, job);
  try {
    return await job;
  } finally {
    inFlight.delete(skill.id);
  }
}

// The fast model writes patches; up to two tries, the second with what went wrong. Returns
// { blocks, applied (null if nothing usable), usd, text }.
async function makePatches({ skill, base, request, repair = false }) {
  let usd = 0;
  let blocks = null;
  let applied = null;
  let errors = null;
  let text = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await generate({ model: models().fast, prompt: prompt({ skill, files: base, request, errors, repair }), thinking: repair ? 'MEDIUM' : 'LOW', maxOutputTokens: 8000, kind: repair ? 'repair' : 'tweak' });
    usd += r.usd || 0;
    text = r.text || '';
    blocks = parseBlocks(text);
    if (blocks.tooBig) break;
    applied = applyBlocks(base, blocks);
    const problems = applied.changed.length ? quickProblems(applied.files) : ['No change was made'];
    errors = [...applied.failed, ...problems];
    if (applied.changed.length && !problems.length) break;
    applied = null;
  }
  if (repair && blocks) blocks.say = clip(blocks.say.replace(/^(ROOT CAUSE|LESSON):.*$/gim, '').trim(), 240);
  return { blocks, applied, usd, text };
}

async function run({ skill, request, n0, origin }) {
  const started = Date.now();
  const qid = newId('q');
  warmUp();
  const base = readFiles(skill.id, n0);
  emitGlobal({ type: 'tweak_start', skill: skill.id, from: n0, request: clip(request, 300), tweak: qid });
  const { blocks, applied, usd } = await makePatches({ skill, base, request });
  if (!applied) {
    // Not a quick one: hand it to the workshop for a proper build from the version she has open.
    const reason = blocks?.tooBig || 'it needed more than a quick touch';
    try {
      const b = startBuild({ request, skillId: skill.id, origin: origin === 'her' ? 'her' : origin, from: n0 });
      emitGlobal({ type: 'tweak_escalated', skill: skill.id, from: n0, build: b.buildId, reason, tweak: qid });
      return { ok: true, escalated: true, buildId: b.buildId, reason, usd: +usd.toFixed(4), ms: Date.now() - started, say: `That one needs a proper go in the workshop (${reason}). I've started on it.` };
    } catch (e) {
      emitGlobal({ type: 'tweak_failed', skill: skill.id, from: n0, reason: e.message, tweak: qid });
      return { ok: false, error: e.message, usd: +usd.toFixed(4) };
    }
  }
  // Save it as a new version and put it on her screen, once it gets on with what she has saved.
  const n = startVersion(skill.id, qid, request, { from: n0, origin: 'tweak' });
  for (const f of applied.changed) await writeVersionFile(skill.id, n, f, applied.files[f]);
  const td = Date.now();
  // She may ask for things to be hidden ("only show this week"); then fewer items on screen is the point.
  const hides = /\b(hide|hidden|remove|delete|only show|show only|archive|clear|fewer|less)\b/i.test(request);
  const gate = await dataGate(skill.id, n, { against: getSkill(skill.id).live || n0, hidesData: hides });
  const dataMs = Date.now() - td;
  if (!gate.pass) {
    finishVersion(skill.id, n, { ok: false, summary: `A quick change that did not get on with her saved data: ${(gate.her || []).join(', ')}`, report: { pass: false, problems: gate.problems, tests: [], toolTests: [] } });
    const reason = `with a copy of what you have saved, ${(gate.her || []).join(', and ') || 'it did not get on with your data'}`;
    log('quick tweak refused by the data check', skill.id, `v${n}`, (gate.her || []).join('; '));
    try {
      const b = startBuild({ request, skillId: skill.id, origin: 'quick-fallback', from: n0 });
      emitGlobal({ type: 'tweak_escalated', skill: skill.id, from: n0, build: b.buildId, reason, tweak: qid, data: true });
      return { ok: true, escalated: true, buildId: b.buildId, reason, usd: +usd.toFixed(4), ms: Date.now() - started, say: `I held that one back: ${reason}. I'm doing it properly in the workshop instead, so nothing of yours is lost.` };
    } catch (e) {
      emitGlobal({ type: 'tweak_failed', skill: skill.id, from: n0, reason, tweak: qid });
      return { ok: false, error: `I held that change back: ${reason}.`, usd: +usd.toFixed(4) };
    }
  }
  const summary = blocks.say || `I changed ${skill.name}: ${clip(request, 120)}`;
  const before = getSkill(skill.id);
  const supersededFrom = before.pending === n0 && before.live !== n0 ? n0 : null;
  finishVersion(skill.id, n, { ok: true, summary });
  if (supersededFrom) supersede(skill.id, supersededFrom);
  const ms = Date.now() - started;
  const ev = { type: 'tweak', skill: skill.id, version: n, from: n0, frame: frameUrl(skill.id, n), summary, changed: applied.changed, stat: applied.stat, ms, dataMs, data: gate.skipped ? null : { pass: true, stats: gate.stats }, usd: +usd.toFixed(4), tweak: qid };
  emitGlobal(ev);
  log('quick tweak', skill.id, `v${n0} -> v${n}`, `${ms}ms`, `$${usd.toFixed(4)}`);
  verify({ skill, n, n0, request, supersededFrom, origin, qid }).catch((e) => log('tweak verify failed', e.message));
  return { ok: true, version: n, from: n0, say: summary, changed: applied.changed, ms, dataMs, data: ev.data, usd: +usd.toFixed(4) };
}

// The full bench in the background. A failure takes the tweak back and starts a proper build.
async function verify({ skill, n, n0, request, supersededFrom, origin, qid }) {
  const files = readFiles(skill.id, n);
  const url = `${baseUrl()}/frame/${skill.id}/${n}?t=${frameToken(skill.id, n)}&test=1`;
  let report;
  try {
    report = await testSkill({ frameUrl: url, files, resolveDoors: testDoors(skill.id, files) });
  } catch (e) {
    report = { pass: false, problems: [`test bench failed: ${e.message}`], tests: [], toolTests: [] };
  }
  writeJSON(path.join(versionDir(skill.id, n), 'report.json'), { ...report, shots: undefined, uiResult: undefined, dom: undefined });
  if (report.shots?.start) {
    try {
      fs.writeFileSync(path.join(versionDir(skill.id, n), 'shot.png'), Buffer.from(report.shots.start, 'base64'));
    } catch {}
  }
  const s = getSkill(skill.id);
  const v = s.versions.find((x) => x.n === n);
  if (report.pass) {
    emitGlobal({ type: 'tweak_verified', skill: skill.id, version: n, from: n0, tweak: qid });
    return;
  }
  // Take it back: the version she had stays (or becomes live again), and the workshop does it properly.
  const why = clip([...report.problems, ...report.tests.filter((t) => !t.ok).map((t) => `${t.name}: ${t.detail}`), ...report.toolTests.filter((t) => !t.ok).map((t) => `${t.tool}: ${t.detail}`)].join(' | '), 300);
  if (!v || v.status === 'rejected') return; // she already undid it
  undoVersion(skill.id, n, { restore: supersededFrom });
  let buildId = null;
  try {
    buildId = startBuild({ request, skillId: skill.id, origin: 'quick-fallback', from: n0 }).buildId;
  } catch (e) {
    log('quick fallback build not started', e.message);
  }
  emitGlobal({ type: 'tweak_reverted', skill: skill.id, version: n, back: n0, frame: frameUrl(skill.id, n0), reason: why, build: buildId, tweak: qid });
}

// Takes a tweak version back. `restore` is the pending version it had replaced.
function undoVersion(sid, n, { restore } = {}) {
  const v = getSkill(sid)?.versions.find((x) => x.n === +n);
  if (!v) return null;
  if (restore) restoreVersion(sid, restore);
  const s = getSkill(sid);
  if (s.live === v.n) {
    // She already kept it: the version it came from goes live again.
    const prev = s.versions.find((x) => x.n === v.from && ['approved', 'retired', 'review'].includes(x.status));
    if (prev) approve(sid, prev.n);
  }
  if (v.status !== 'rejected') reject(sid, v.n);
  return v.from || null;
}

// "Undo that": the newest tweak she has not kept, or the one just kept.
export function undoTweak({ skillId } = {}) {
  const sid = skillId || getOpenApp()?.skill;
  const s = sid && getSkill(sid);
  if (!s) return { ok: false, error: 'No app is open. Ask her which app, then pass its skill_id.' };
  const v = [...s.versions].reverse().find((x) => x.origin === 'tweak' && (x.status === 'review' || x.n === s.live));
  if (!v) return { ok: false, error: `There is no quick change to undo in ${s.name}.` };
  const restore = s.versions.find((x) => x.n === v.from && x.status === 'superseded')?.n;
  const back = undoVersion(s.id, v.n, { restore }) || getSkill(s.id).live || getSkill(s.id).pending;
  const ev = { type: 'tweak_undone', skill: s.id, version: v.n, back, frame: back ? frameUrl(s.id, back) : null };
  emitGlobal(ev);
  return { ok: true, version: v.n, back, say: 'Done, it is back the way it was.' };
}

// The doctor's first try at a repair: a small patch from the fast model on top of the live version, fully
// tested before anyone sees it. Nothing is swapped on her screen; a passing fix waits for her approval like
// any other version. Returns { ok, version, say, rootCause, lessons, usd } or { ok: false, reason, usd }.
export async function quickFix({ skillId, request }) {
  const skill = getSkill(skillId);
  if (!skill?.live) return { ok: false, reason: 'not live' };
  if (inFlight.has(skill.id) || isBuilding(skill.id)) return { ok: false, reason: 'busy' };
  const job = (async () => {
    warmUp();
    const n0 = skill.live;
    const base = readFiles(skill.id, n0);
    const { blocks, applied, usd, text } = await makePatches({ skill, base, request, repair: true });
    if (!applied) return { ok: false, reason: blocks?.tooBig || 'no usable patch', usd };
    const n = startVersion(skill.id, newId('q'), request, { from: n0, origin: 'repair' });
    for (const f of applied.changed) await writeVersionFile(skill.id, n, f, applied.files[f]);
    const files = readFiles(skill.id, n);
    let report;
    try {
      report = await testSkill({ frameUrl: `${baseUrl()}/frame/${skill.id}/${n}?t=${frameToken(skill.id, n)}&test=1`, files, resolveDoors: testDoors(skill.id, files) });
    } catch (e) {
      report = { pass: false, problems: [e.message], tests: [], toolTests: [] };
    }
    if (report.pass) {
      const gate = await dataGate(skill.id, n, { against: n0 });
      if (!gate.pass) {
        report.pass = false;
        report.problems = [...(report.problems || []), ...gate.problems];
        report.dataRefused = true;
      }
    }
    const learned = extractLessons(text);
    const say = blocks.say || `I fixed a hiccup in ${skill.name}.`;
    if (report.shots?.start) {
      try {
        fs.writeFileSync(path.join(versionDir(skill.id, n), 'shot.png'), Buffer.from(report.shots.start, 'base64'));
      } catch {}
    }
    finishVersion(skill.id, n, { ok: report.pass, summary: report.pass ? say : 'A quick repair that did not pass its tests', report: { ...report, shots: undefined, uiResult: undefined, dom: undefined } });
    if (!report.pass) return { ok: false, reason: report.dataRefused ? 'data' : 'tests', usd };
    return { ok: true, version: n, say, rootCause: learned.rootCause, lessons: learned.lessons, usd };
  })();
  inFlight.set(skill.id, job);
  try {
    return await job;
  } finally {
    inFlight.delete(skill.id);
  }
}

export function tweakBusy(sid) {
  return inFlight.has(sid);
}
