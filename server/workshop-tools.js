// Workshop tools for the conversation (voice and typed): instant tweaks to the open app, undo, letting a
// skill use what it asked for once she says yes, planning a build in the background while she is still
// describing it, picking one of his design sketches, and ideas from how she uses an app. brain.js adds these
// declarations to its own and asks workshopTool() first for any call it does not know.
import { quickTweak, undoTweak, getOpenApp } from './quick.js';
import { getSkill, manifestOf, listSkills } from './skills.js';
import * as grants from './grants.js';
import { clip } from './util.js';
import { prepareBuild } from './prepare.js';
import { pickSketch, waitingSketches } from './builder.js';
import { propose, summary } from './signals.js';
import { recordOffer } from './offers.js';

export function workshopDeclarations() {
  return [
    {
      name: 'tweak_skill',
      description:
        'Make a small, instant change to one of your apps, usually the one open on her screen: "make the text bigger", "use green", "put the newest first", "slower please". It appears on her screen in a few seconds while it is tested in the background, and she can say "undo that". For new features or bigger changes use change_skill instead.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          change: { type: 'string', description: 'Exactly what to change, in her words plus any detail she gave' },
          skill_id: { type: 'string', description: 'Leave out for the app that is open on her screen' },
        },
        required: ['change'],
      },
    },
    {
      name: 'undo_tweak',
      description: 'Take back the last quick change to an app, when she says undo that, put it back, or she liked it better before.',
      parametersJsonSchema: { type: 'object', properties: { skill_id: { type: 'string', description: 'Leave out for the app that is open' } } },
    },
    {
      name: 'prepare_build',
      description:
        'Quietly start planning a new app in the background while she is still describing it (returns at once, costs almost nothing): call it as soon as she starts telling you about something she might want built, and again if she adds details. It never builds anything; when she says yes, call build_skill as usual and it will be quicker.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          request: { type: 'string', description: 'Everything she has described so far, as a build request' },
          kind: { type: 'string', enum: ['app', 'ability', 'both'] },
          name_hint: { type: 'string' },
        },
        required: ['request'],
      },
    },
    {
      name: 'choose_sketch',
      description: 'When your workshop has sketched three designs for her (they are on her screen), pass on her pick: "1", "2" or "3" (or "first", "the calm one"...), or "any" if she says just build it.',
      parametersJsonSchema: { type: 'object', properties: { choice: { type: 'string' } }, required: ['choice'] },
    },
    {
      name: 'improve_ideas',
      description: 'When she asks how you could improve one of your apps: what you have noticed from how she uses it (anonymous counts: screens she never opens, taps on things that do nothing, forms she gives up on) and one concrete suggestion. To make it, call change_skill after she says yes.',
      parametersJsonSchema: { type: 'object', properties: { skill_id: { type: 'string', description: 'Leave out for the app that is open' } } },
    },
    {
      name: 'allow_skill_access',
      description:
        'Only after she clearly says yes: let one of your skills use what it asked for (looking things up on the internet sites it named, another skill\'s abilities, or gentle memories for a game). Ask her first in plain words; a skill that needs this tells you so.',
      parametersJsonSchema: { type: 'object', properties: { skill_id: { type: 'string' } }, required: ['skill_id'] },
    },
  ];
}

export const WORKSHOP_TOOLS = new Set(['tweak_skill', 'undo_tweak', 'prepare_build', 'choose_sketch', 'improve_ideas', 'allow_skill_access']);

// Returns the tool's answer, or undefined when the call is not one of these tools.
export async function workshopTool(name, args = {}, fx = () => {}) {
  if (!WORKSHOP_TOOLS.has(name)) return undefined;
  if (name === 'tweak_skill') {
    const sid = args.skill_id || getOpenApp()?.skill;
    if (!sid) return { ok: false, error: 'No app is open. Ask which one, or use change_skill with its id.' };
    fx({ type: 'express', action: 'think' });
    const r = await quickTweak({ skillId: sid, request: args.change });
    if (!r.ok) return { ok: false, error: r.error };
    if (r.escalated) return { ok: true, building: true, note: `Too big for a quick change (${r.reason}); a proper workshop build has started and you will get a note when it is ready.` };
    return { ok: true, version: r.version, note: `Done in ${Math.round(r.ms / 100) / 10}s: ${clip(r.say, 200)} It is on her screen now and being tested in the background; she can keep it, or say undo.` };
  }
  if (name === 'undo_tweak') return undoTweak({ skillId: args.skill_id });
  if (name === 'prepare_build') return prepareBuild({ request: args.request, kind: args.kind, nameHint: args.name_hint });
  if (name === 'choose_sketch') {
    const r = pickSketch(null, args.choice);
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, chosen: r.chosen, note: `Building from sketch ${r.chosen}. Tell her briefly; the build goes on in the background.` };
  }
  if (name === 'improve_ideas') {
    const sid = args.skill_id || getOpenApp()?.skill || listSkills().find((s) => s.live && ['app', 'both'].includes(s.kind))?.id;
    const s = sid && getSkill(sid);
    if (!s) return { ok: false, error: 'Which app? Say its name or open it.' };
    const sum = summary(s.id);
    if (sum.visits < 3) return { ok: true, visits: sum.visits, note: `She has opened ${s.name} only ${sum.visits} time(s) since you started noticing, so there is not much to go on yet. Ask her what she would like instead.` };
    const p = await propose(s.id, { asked: true });
    if (!p?.request) return { ok: true, visits: sum.visits, noticed: p?.observations || [], note: `Nothing stands out in how she uses ${s.name}; it seems to work well for her. Ask her what she would change.` };
    recordOffer({ kind: 'usage', key: p.key, text: p.say, proactive: false, force: true });
    return { ok: true, visits: sum.visits, noticed: p.observations, suggestion: p.say, request: p.request, note: `Say the suggestion in your own words. If she says yes, call change_skill with skill_id ${s.id} and the request.` };
  }
  if (name === 'allow_skill_access') {
    const s = getSkill(args.skill_id);
    if (!s) return { ok: false, error: 'No skill with that id. The ids are in Your skills; if unsure, ask her which one.' };
    const m = manifestOf(s.id, s.live || s.pending) || {};
    const miss = grants.missing(s.id, m);
    if (!grants.anyMissing(miss)) return { ok: true, note: `${s.name} already has everything it needs.` };
    grants.grant(s.id, m);
    return { ok: true, allowed: grants.describeAccess(miss, (id) => getSkill(id)?.name || id) };
  }
}
