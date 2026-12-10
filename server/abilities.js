// Running abilities (tools.js) with their two doors to the outside, both checked here on the server:
//   ctx.fetch(url)                -> the allowlisted proxy, only for domains she approved for this skill
//   ctx.call(skill, tool, input)  -> another skill's ability, only if she approved that use (composition)
// Used by conversation (brain -> skills.callAbility), by apps (bear.tool, bear.skills.call), by daily
// checks, and by the test bench (where a draft may read the domains it declares, with no private data,
// and calls to other skills see a copy of their data that is never saved).
import { runToolWithDoors } from './sandbox.js';
import { proxyFetch } from './netproxy.js';
import * as grants from './grants.js';
import { getSkill, readFiles, manifestOf, getStorage, setStorage, markUsed } from './skills.js';
import { config } from './config.js';
import { clip } from './util.js';

const MAX_DEPTH = 2;

export function abilityCtx(sid) {
  const cfg = config();
  return {
    now: new Date().toISOString(),
    timezone: cfg.timezone,
    localTime: new Date().toLocaleString('en-US', { timeZone: cfg.timezone }),
    user: { name: cfg.herName },
    storage: getStorage(sid),
  };
}

const needs = (what, sid) => {
  const s = getSkill(sid);
  return { ok: false, error: `${s?.name || sid} needs her OK first: ${what}. Ask her once; if she agrees, call allow_skill_access.`, needsApproval: { skill: sid, what } };
};

// Runs one ability of a skill (its live version unless `version` is given). Never throws.
// mark: count this as her using the skill (scheduled checks pass false, so they don't look like use).
export async function runAbility(sid, tool, input, { version, depth = 0, save = true, mark = save } = {}) {
  const s = getSkill(sid);
  if (!s) return { ok: false, error: `No skill called ${sid}` };
  const n = version || s.live || s.pending;
  if (!n) return { ok: false, error: `${s.name} is not ready yet` };
  const code = readFiles(sid, n)['tools.js'];
  if (!code) return { ok: false, error: `${s.name} has no abilities` };
  const manifest = manifestOf(sid, n) || {};
  const ctx = abilityCtx(sid);
  const before = JSON.stringify(ctx.storage);
  let blocked = null;
  const resolve = async (kind, args) => {
    if (kind === 'fetch') {
      const g = grants.grantsOf(sid);
      const r = await proxyFetch(args[0], { allow: g.domains, skill: sid });
      if (r.needsDomain) {
        const declared = grants.requested(manifest).domains;
        blocked = needs(declared.some((d) => grants.hostAllowed(r.needsDomain, [d])) ? `looking things up on ${r.needsDomain}` : `${r.needsDomain} is not one of its declared sites`, sid);
        return { ok: false, error: blocked.error };
      }
      return r;
    }
    if (kind === 'call') {
      const [other, otherTool, otherInput] = args;
      if (!grants.allowed(sid, 'use', `${other}.${otherTool}`)) {
        blocked = needs(`using ${other}'s ${otherTool}`, sid);
        return { ok: false, error: blocked.error };
      }
      if (depth + 1 > MAX_DEPTH) return { ok: false, error: 'Skills can only call each other two deep' };
      const r = await runAbility(other, otherTool, otherInput, { depth: depth + 1 });
      return r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error };
    }
    throw new Error(`Unknown door ${kind}`);
  };
  const r = await runToolWithDoors(code, tool, input || {}, ctx, { resolve });
  if (r.ok && save && r.storage && JSON.stringify(r.storage) !== before) {
    try {
      setStorage(sid, r.storage);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  if (mark) markUsed(sid);
  if (blocked && !r.ok) return blocked;
  return r.ok ? { ok: true, result: r.result, ...(blocked ? { needsApproval: blocked.needsApproval } : {}) } : { ok: false, error: clip(r.error, 500) };
}

// The test bench's doors for a draft: declared domains only (no private data is involved), and other skills'
// abilities against a copy of their data.
export function testDoors(sid, files) {
  let manifest = {};
  try {
    manifest = JSON.parse(files['manifest.json'] || '{}');
  } catch {}
  const want = grants.requested(manifest);
  return async (kind, args) => {
    if (kind === 'fetch') return proxyFetch(args[0], { allow: want.domains, skill: `test:${sid}`, timeoutMs: 6000 });
    if (kind === 'call') {
      const [other, otherTool, otherInput] = args;
      if (!want.uses.includes(`${other}.${otherTool}`)) return { ok: false, error: `Declare "${other}.${otherTool}" in manifest.uses first` };
      const r = await runAbility(other, otherTool, otherInput, { depth: 1, save: false });
      return r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error };
    }
    throw new Error(`Unknown door ${kind}`);
  };
}
