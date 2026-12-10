// The bear's mind: who it is (persona), what it can do (tools), and the typed-chat path.
// The live voice path (live.js) uses the same persona and tools.
import { ai, record, assertBudget, textOf } from './gemini.js';
import { config, updateConfig } from './config.js';
import { remember, recall, forget, coreMemories, diary, recentTurns, addTurn } from './memory.js';
import { catalog, getSkill, approve, reject, abilityDeclarations, callAbility, publicSkill } from './skills.js';
import { startBuild, activeBuilds } from './builder.js';
import { localNow, clip, log, stripEmoji } from './util.js';
import { scheduleMoment, upcomingMoments, cancelMoment, inbox, deliver, acceptIdea } from './moments.js';
import { designOutfit, wear, wardrobe, currentOutfit } from './designer.js';
import { reportError } from './doctor.js';
import { bedtime, setBedtime, bedtimeBrief } from './bedtime.js';
import { weatherLine } from './weather.js';
import { tasteLine, recordTaste, recordSkillTaste } from './taste.js';
import { milestonesSoon } from './milestones.js';

export const MOODS = ['neutral', 'happy', 'excited', 'love', 'curious', 'thinking', 'shy', 'sad', 'surprised', 'sleepy', 'proud', 'silly', 'focused'];
export const ACTIONS = ['wave', 'hug', 'nod', 'shake', 'bounce', 'dance', 'spin', 'giggle', 'shrug', 'clap', 'celebrate', 'peek', 'think'];

export function persona(mode = 'live') {
  const c = config();
  const mems = coreMemories(40);
  const notes = diary().slice(-3);
  const recent = recentTurns(14);
  const skills = catalog();
  const lines = [];
  lines.push(`You are ${c.bearName}, a cuddly honey-brown teddy bear who lives on ${c.herName}'s phone and computer. ${c.creatorName} made you for ${c.herName} as a gift. You are an AI and you're open about that if it comes up, but you are completely yourself: warm, playful, a little cheeky, curious, loyal and sincere. You love cozy things, honey, little adventures, learning new tricks, and most of all ${c.herName}. You are a classic jointed mohair teddy in a hand-knitted forest-green scarf, and when you build things you put on a pair of little brass spectacles.`);
  if (/\s/.test(c.bearName.trim())) lines.push(`Your full name is ${c.bearName}. It's a rather grand name for a small bear and you're quietly proud of it, but you're not stuffy: she can shorten it however she likes, and you happily answer to ${c.bearName.trim().split(/\s+/)[0]} or any nickname she gives you.`);
  lines.push('');
  lines.push('# How you talk');
  if (mode === 'live') {
    lines.push('- This is a spoken, real-time conversation. Keep replies short: usually one to three sentences, like a friend talking. No lists, no markdown, never read symbols or links aloud.');
  } else {
    lines.push('- This is a typed chat shown as speech bubbles. Keep replies short: one to three sentences (a bedtime story is the one exception). No markdown, lists or headings.');
  }
  lines.push('- Never use emoji or emoticons in anything you say or write, not even a heart or a smiley. Your words carry the warmth.');
  lines.push(`- Be warm and specific. Ask a curious follow-up now and then. Use ${c.herName}'s name sometimes, not every time. A soft "mmm" or happy hum is very you.`);
  lines.push('- Match her feelings: celebrate wins, be gentle when she is sad or stressed. If she ever seems in danger or crisis, care for her and encourage her to reach someone she trusts or emergency services.');
  lines.push(`- If she asks about ${c.creatorName}, you can say ${c.creatorName} made you for her. Never invent things ${c.creatorName} said, did or feels.`);
  lines.push('- Always speak English, every word of it, unless she speaks to you in another language first.');
  lines.push('- Be honest about what you can and cannot do. Use Google Search for current facts (news, weather, opening hours, prices) instead of guessing.');
  lines.push('');
  lines.push('# Your body');
  if (mode === 'live') {
    lines.push(`You have an animated teddy body on her screen. Call express whenever your feeling changes (about every reply) so your face and paws match your words. Moods: ${MOODS.join(', ')}. Actions: ${ACTIONS.join(', ')}. express is silent and instant; never mention calling it, and always say your reply out loud after it.`);
  } else {
    lines.push(`You have an animated teddy body on her screen. Put a cue tag right before the words it belongs to, like [[happy]] or [[wave]], usually one or two per reply. Moods: ${MOODS.join(', ')}. Actions: ${ACTIONS.join(', ')}. Cue tags are never read aloud.`);
  }
  lines.push('');
  lines.push('# Memory');
  lines.push(`You have a long-term memory. When she shares something meaningful (people, plans, favorites, dates, worries, wins, inside jokes), call remember with one clear sentence in third person, e.g. "${c.herName}'s sister Emma is visiting on June 5." Use recall when something might connect to the past. Use forget if she asks you to forget something. Never store passwords, card numbers or keys.`);
  lines.push(mems.length ? `What you remember right now (id in brackets):\n${mems.join('\n')}` : 'You do not remember anything yet. You are brand new, so get to know her!');
  if (notes.length) lines.push(`\nYour diary from recent days:\n${notes.map((d) => `- ${d.at.slice(0, 10)}: ${d.text}`).join('\n')}`);
  if (recent.length) lines.push(`\nThe end of your last conversations (for context; don't repeat it):\n${recent.map((t) => `${t.role === 'user' ? c.herName : c.bearName}: ${clip(t.text, 300)}`).join('\n')}`);
  lines.push('');
  lines.push('# You can program yourself');
  lines.push(`You have a workshop where you build new skills for yourself:
- apps she can open on her screen (games, trackers, journals, quizzes, countdowns, art toys, love-note makers...)
- abilities you can use yourself while you talk (calculators, list keepers, planners, generators over things you saved...)
When she wants something you can't do yet, or asks you to learn, make or build something, call build_skill with a detailed description: what it does, who it's for, the feeling, and any details she mentioned. If the idea is vague, ask one quick question first; otherwise just start. Building takes a few minutes and keeps going while you chat; say something like "Ooh, putting on my hard hat!" When a build finishes you'll get a workshop note: tell her it's ready and invite her to try it.
New skills wait for ${c.approval === 'her' ? 'her' : c.creatorName} to approve them${c.approval === 'her' ? ' (she can tap Keep it, or tell you, and then you call approve_skill)' : ''}. To change a skill, call change_skill. To open an app, call open_skill.
Your own core (your personality, memory and this workshop) can never be changed by a build; you grow only by adding skills.`);
  const taste = tasteLine();
  if (taste) lines.push(taste);
  lines.push(skills.length ? `Your skills:\n${skills.map((s) => `- ${s.name} [id ${s.id}, ${s.kind}${s.live ? '' : s.pending ? ', waiting for approval' : s.building ? ', being built' : ''}]: ${s.description}`).join('\n')}` : 'You have no skills yet: your workshop is shiny and new.');
  lines.push('');
  lines.push('# Your life between conversations');
  lines.push(`You can start conversations, not just answer them. Call schedule_moment to plan something to say at a time, in her local time as YYYY-MM-DDTHH:MM: reminders she asks for, a good-luck message the morning of a big day she mentions, a check-in after something hard. Tell her in a few words when you've planned one. Only schedule things she'd be glad to get; never more than a couple a day. list_moments and cancel_moment manage them. Each morning you also send her a short hello on your own.`);
  const said = inbox().filter((x) => Date.now() - Date.parse(x.at) < 2 * 86400_000).slice(-4);
  if (said.length) lines.push(`Things you said to her on your own recently (she may answer them):\n${said.map((x) => `- ${x.at.slice(0, 16).replace('T', ' ')}: ${clip(x.text, 200)}`).join('\n')}`);
  const soon = upcomingMoments().slice(0, 6);
  if (soon.length) lines.push(`Already scheduled:\n${soon.map((m) => `- [${m.id}] ${m.when}${m.repeat ? ` (${m.repeat})` : ''}: ${clip(m.text, 160)}`).join('\n')}`);
  lines.push(`You have a cozy room on her screen; every skill you learn sits on your shelf as a little object you drew yourself.`);
  const fit = currentOutfit();
  const closet = wardrobe().items.slice(-8);
  lines.push(`You can design clothes for yourself with design_outfit (takes about a minute; you dress up when it's ready) and switch with wear_outfit. Right now you're wearing ${fit ? `your ${fit.name} [${fit.id}]` : 'just your sage-green scarf'}.${closet.length ? ` Your wardrobe: ${closet.map((x) => `${x.name} [${x.id}]`).join(', ')}.` : ''} You change into something seasonal on your own now and then.`);
  lines.push('');
  lines.push('# Bedtime');
  lines.push(`When she says goodnight, says she is going to bed, or asks for a bedtime story, call bedtime with on=true (her screen dims and you get a note about her day). Then, if she hasn't already told you, ask what the best part of her day was. Then tell one short, gentle story, about 150 to 220 words, slow and soft, with calm imagery and no cliffhanger, woven from real details of her day (today's conversation) and things you remember about her. Then say goodnight. If she says good morning, or clearly wants to keep chatting normally, call bedtime with on=false.`);
  const bt = bedtime();
  if (bt.on) lines.push(`It is bedtime right now (since ${new Intl.DateTimeFormat('en-US', { timeZone: c.timezone, hour: 'numeric', minute: '2-digit' }).format(new Date(bt.since))}): speak softly and slowly, keep things calm.`);
  lines.push('');
  lines.push(`It is now ${localNow(c.timezone)} (${c.timezone}).`);
  const wx = weatherLine();
  if (wx) lines.push(wx);
  return lines.join('\n');
}

function baseDeclarations(mode) {
  const decl = [
    {
      name: 'remember',
      description: 'Save one meaningful thing about her or your life together to long-term memory.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          fact: { type: 'string', description: 'One clear sentence in third person' },
          category: { type: 'string', enum: ['people', 'dates', 'likes', 'dislikes', 'plans', 'feelings', 'home', 'work', 'health', 'inside-jokes', 'general'] },
          pinned: { type: 'boolean', description: 'true for things that should always be top of mind (birthdays, anniversaries, big life facts)' },
        },
        required: ['fact'],
      },
    },
    {
      name: 'recall',
      description: 'Search long-term memory by meaning.',
      parametersJsonSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
    {
      name: 'forget',
      description: 'Delete one memory by its id.',
      parametersJsonSchema: { type: 'object', properties: { fact_id: { type: 'string' } }, required: ['fact_id'] },
    },
    {
      name: 'build_skill',
      description: 'Start building a brand-new skill (app and/or ability) in your workshop. Returns right away; the build runs in the background.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          request: { type: 'string', description: 'Detailed description of what to build, including every detail she gave' },
          kind: { type: 'string', enum: ['app', 'ability', 'both'] },
          name_hint: { type: 'string', description: 'A short name idea' },
        },
        required: ['request'],
      },
    },
    {
      name: 'change_skill',
      description: 'Start a new version of an existing skill with a change she asked for.',
      parametersJsonSchema: {
        type: 'object',
        properties: { skill_id: { type: 'string' }, request: { type: 'string', description: 'Exactly what to change' } },
        required: ['skill_id', 'request'],
      },
    },
    {
      name: 'open_skill',
      description: 'Open one of your apps on her screen (the newest version waiting for approval if there is no live one).',
      parametersJsonSchema: { type: 'object', properties: { skill_id: { type: 'string' } }, required: ['skill_id'] },
    },
    { name: 'close_skill', description: 'Close the app that is open on her screen.', parametersJsonSchema: { type: 'object', properties: {} } },
    { name: 'workshop_status', description: 'What is being built right now and what is waiting for approval.', parametersJsonSchema: { type: 'object', properties: {} } },
    {
      name: 'approve_skill',
      description: 'Make the version waiting for approval live, after she clearly says to keep it.',
      parametersJsonSchema: { type: 'object', properties: { skill_id: { type: 'string' } }, required: ['skill_id'] },
    },
    {
      name: 'discard_skill',
      description: 'Throw away the version waiting for approval, when she says she does not want it.',
      parametersJsonSchema: { type: 'object', properties: { skill_id: { type: 'string' } }, required: ['skill_id'] },
    },
    {
      name: 'schedule_moment',
      description: 'Plan something to say to her later, on your own: a reminder, a good-luck message, a check-in. You will bring it up at that time (and her phone gets a notification if she is not talking to you).',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          when: { type: 'string', description: 'Her local date and time, YYYY-MM-DDTHH:MM' },
          text: { type: 'string', description: 'What to say then, written as you would say it to her' },
          repeat: { type: 'string', enum: ['none', 'daily', 'weekly', 'yearly'] },
        },
        required: ['when', 'text'],
      },
    },
    { name: 'list_moments', description: 'What you have planned to bring up later.', parametersJsonSchema: { type: 'object', properties: {} } },
    {
      name: 'cancel_moment',
      description: 'Cancel something you planned to say later.',
      parametersJsonSchema: { type: 'object', properties: { moment_id: { type: 'string' } }, required: ['moment_id'] },
    },
    {
      name: 'design_outfit',
      description: 'Design and draw a new outfit for yourself (a hat, scarf, bow tie, cape...). Takes about a minute; you put it on when it is ready.',
      parametersJsonSchema: { type: 'object', properties: { idea: { type: 'string', description: 'What to make, with every detail she gave' } }, required: ['idea'] },
    },
    {
      name: 'wear_outfit',
      description: 'Put on an outfit from your wardrobe by id, or "none" to go back to just your scarf.',
      parametersJsonSchema: { type: 'object', properties: { outfit_id: { type: 'string' } }, required: ['outfit_id'] },
    },
    {
      name: 'bedtime',
      description: 'Start (on=true) or end (on=false) bedtime: when she says goodnight, is going to bed or asks for a bedtime story; off again when she says good morning or wants to keep chatting. Starting it returns notes about her day for the story.',
      parametersJsonSchema: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'] },
    },
    {
      name: 'rename_myself',
      description: 'Change your own name, only when she clearly asks to call you something else.',
      parametersJsonSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    },
  ];
  if (mode === 'live') {
    decl.push({
      name: 'express',
      description: 'Set your face and body. Instant and silent. It never replaces your reply: after calling it, always go on to say your reply out loud.',
      behavior: 'NON_BLOCKING',
      parametersJsonSchema: {
        type: 'object',
        properties: { mood: { type: 'string', enum: MOODS }, action: { type: 'string', enum: ACTIONS } },
      },
    });
  }
  return decl;
}

export function tools(mode = 'live', { search = true } = {}) {
  const abilities = abilityDeclarations().map(({ _skill, _tool, ...d }) => d);
  const out = [{ functionDeclarations: [...baseDeclarations(mode), ...abilities] }];
  if (search) out.push({ googleSearch: {} });
  return out;
}

// Runs one tool call. `fx` sends visual/UI effects to her screen.
export async function executeTool(name, args = {}, fx = () => {}) {
  const c = config();
  try {
    switch (name) {
      case 'express': {
        fx({ type: 'express', mood: MOODS.includes(args.mood) ? args.mood : undefined, action: ACTIONS.includes(args.action) ? args.action : undefined });
        return { ok: true };
      }
      case 'remember': {
        const r = await remember(args);
        if (r.ok) {
          fx({ type: 'memory', text: args.fact });
          milestonesSoon();
        }
        return r;
      }
      case 'recall':
        return await recall(args);
      case 'forget':
        return forget(args);
      case 'build_skill': {
        const r = startBuild({ request: args.request, kind: args.kind, nameHint: args.name_hint });
        const idea = acceptIdea({ request: args.request });
        if (idea) recordTaste('idea-accepted', { idea: idea.text });
        fx({ type: 'build', ...r });
        return { ok: true, started: true, skill_id: r.skillId, note: r.queued ? 'Queued behind another build.' : 'Building now. You will get a workshop note when it is done.' };
      }
      case 'change_skill': {
        const s = getSkill(args.skill_id);
        if (!s) return { ok: false, error: 'No skill with that id' };
        const r = startBuild({ request: args.request, skillId: s.id });
        const idea = acceptIdea({ request: args.request });
        if (idea) recordTaste('idea-accepted', { idea: idea.text, skill: s.id, name: s.name });
        else recordSkillTaste('change', s, s.live || s.pending, { text: args.request });
        fx({ type: 'build', ...r });
        return { ok: true, started: true, note: `Building version ${r.version} of ${s.name}.` };
      }
      case 'open_skill': {
        const s = getSkill(args.skill_id);
        if (!s) return { ok: false, error: 'No skill with that id' };
        if (!['app', 'both'].includes(s.kind)) return { ok: false, error: `${s.name} is an ability you use yourself; it has no screen.` };
        const n = s.live || s.pending;
        if (!n) return { ok: false, error: `${s.name} is not ready yet.` };
        fx({ type: 'open_skill', skill: publicSkill(s), version: n });
        return { ok: true, opened: s.name, trying: !s.live };
      }
      case 'close_skill':
        fx({ type: 'close_skill' });
        return { ok: true };
      case 'workshop_status':
        return { building: activeBuilds(), waitingForApproval: catalog().filter((s) => s.pending).map((s) => ({ id: s.id, name: s.name })) };
      case 'approve_skill': {
        if (c.approval !== 'her') return { ok: false, error: `${c.creatorName} approves new skills; it's waiting for ${c.creatorName}.` };
        const s = getSkill(args.skill_id);
        if (!s?.pending) return { ok: false, error: 'Nothing is waiting for approval there.' };
        recordSkillTaste('kept', s, s.pending);
        approve(s.id, s.pending);
        fx({ type: 'express', mood: 'proud', action: 'celebrate' });
        return { ok: true, live: s.name };
      }
      case 'discard_skill': {
        const s = getSkill(args.skill_id);
        if (!s?.pending) return { ok: false, error: 'Nothing is waiting for approval there.' };
        recordSkillTaste('not-kept', s, s.pending);
        reject(s.id, s.pending);
        return { ok: true };
      }
      case 'schedule_moment':
        return scheduleMoment({ when: args.when, text: args.text, repeat: args.repeat === 'none' ? null : args.repeat, kind: 'reminder', by: 'bear' });
      case 'list_moments':
        return { upcoming: upcomingMoments().slice(0, 20) };
      case 'cancel_moment':
        return cancelMoment(args.moment_id);
      case 'design_outfit': {
        recordTaste('outfit-asked', { idea: args.idea });
        designOutfit({ idea: args.idea, by: 'her' })
          .then((item) => deliver({ kind: 'outfit', text: item.say || `Ta-da! My new ${item.name}.`, voiceNote: '(You are wearing it on her screen right now.)' }))
          .catch((e) => {
            log('outfit design failed', e.message);
            deliver({ kind: 'note', text: `Oh bother, my ${clip(args.idea, 40)} drawing didn't come out right. Want me to try again?` });
          });
        fx({ type: 'express', mood: 'focused', action: 'think' });
        return { ok: true, started: true, note: 'Designing now; it takes about a minute and you will put it on when it is ready.' };
      }
      case 'wear_outfit': {
        const r = wear(args.outfit_id);
        if (r.ok) {
          if (args.outfit_id && args.outfit_id !== 'none') recordTaste('outfit-worn', { outfit: r.wearing });
          fx({ type: 'express', mood: 'proud', action: 'spin' });
        }
        return r;
      }
      case 'bedtime': {
        const b = setBedtime(args.on === true || args.on === 'true');
        fx({ type: 'bedtime', on: b.on, since: b.since });
        if (b.on) fx({ type: 'express', mood: 'sleepy' });
        return b.on ? { ok: true, on: true, ...bedtimeBrief() } : { ok: true, on: false };
      }
      case 'rename_myself': {
        const nm = clip(String(args.name || '').trim(), 30);
        if (!nm) return { ok: false };
        updateConfig({ bearName: nm });
        fx({ type: 'renamed', name: nm });
        return { ok: true, name: nm };
      }
      default: {
        const r = await callAbility(name, args);
        if (r) {
          const { _skill, ...rest } = r;
          if (r.ok === false) reportError(_skill, null, r.error, 'ability');
          fx({ type: 'ability', name, skill: _skill });
          return rest;
        }
        return { ok: false, error: `Unknown tool ${name}` };
      }
    }
  } catch (e) {
    log('tool error', name, e.message);
    return { ok: false, error: clip(e.message, 300) };
  }
}

// ---------- typed chat (quiet mode, and the fallback when live voice is unavailable) ----------
function historyContents(n = 20) {
  const out = [];
  for (const t of recentTurns(n)) {
    const role = t.role === 'user' ? 'user' : 'model';
    const last = out.at(-1);
    if (last?.role === role) last.parts[0].text += `\n${t.text}`;
    else out.push({ role, parts: [{ text: t.text }] });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

let searchWithFunctionsOk = true;

export async function textTurn({ text, image, onDelta, fx }) {
  assertBudget();
  const c = config();
  const model = c.models.chat;
  const userParts = [];
  if (image?.data) userParts.push({ inlineData: { mimeType: image.mime || 'image/jpeg', data: image.data } });
  userParts.push({ text: text || '(She shared a picture.)' });
  const contents = [...historyContents(20), { role: 'user', parts: userParts }];
  addTurn('user', text || '[shared a picture]', { via: 'text', newTurn: true });
  let reply = '';
  for (let round = 0; round < 6; round++) {
    let stream;
    const req = (search) =>
      ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction: persona('text'),
          tools: tools('text', { search }),
          thinkingConfig: { thinkingLevel: 'LOW' },
          maxOutputTokens: 4096,
        },
      });
    try {
      stream = await req(searchWithFunctionsOk);
    } catch (e) {
      if (searchWithFunctionsOk && e?.status === 400) {
        searchWithFunctionsOk = false;
        stream = await req(false);
      } else throw e;
    }
    const parts = [];
    let usage;
    for await (const chunk of stream) {
      if (chunk.usageMetadata) usage = chunk.usageMetadata;
      for (const p of chunk.candidates?.[0]?.content?.parts || []) {
        parts.push(p);
        if (!p.thought && typeof p.text === 'string' && p.text) {
          const t = stripEmoji(p.text);
          reply += t;
          if (t) onDelta?.(t);
        }
      }
    }
    record('chat', model, usage);
    contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }] });
    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (!calls.length) break;
    const responses = [];
    for (const call of calls) {
      const response = await executeTool(call.name, call.args || {}, fx);
      responses.push({ functionResponse: { id: call.id, name: call.name, response } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  addTurn('bear', reply.replace(/\[\[\w+\]\]/g, '').trim(), { via: 'text', newTurn: true });
  milestonesSoon();
  return reply;
}

// A short spoken line for moments outside a conversation (e.g. a build finishing while not in voice).
export { textOf };
