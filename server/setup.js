// Setting him up, one step at a time, by talking: "help me set you up". He checks what is done (notifications,
// her Google account, her places, the home Wi-Fi, fingerprint unlock, a backup off the Mac), says the next step
// in a sentence or two, and opens the right part of Settings on her screen with the button lit up. Steps that
// can only be done on the Mac (Google) say so. Once, when a few things are still missing, he offers it in a
// note with a "Set me up" button. data/setup.json: { offeredAt, skipped: [ids] }.
import { dataPath, readJSON, writeJSON } from './util.js';
import { pushDevices, deliver, routine } from './moments.js';
import { googleConfigured, googleConnected, googleStatus } from './google.js';
import { locationStatus } from './location.js';
import { listPasskeys } from './passkeys.js';
import { offsiteStatus } from './offsite.js';
import { config } from './config.js';

const FILE = () => dataPath('setup.json');
const load = () => readJSON(FILE(), { offeredAt: null, skipped: [] });

export const setupHooks = { deliver: (n) => deliver(n), passphrase: () => !!process.env.BEAR_PASSPHRASE };

// Every step: id, what it is in her words, whether it is done, where it is done, and how.
export function setupSteps() {
  const skipped = new Set(load().skipped || []);
  const loc = locationStatus();
  const g = googleStatus();
  const off = offsiteStatus();
  const home = (loc.places || []).some((p) => /^home$/i.test(p.name));
  const steps = [
    {
      id: 'notifications',
      title: 'Notifications on your phone',
      done: pushDevices() > 0,
      where: 'phone',
      how: 'On her phone: Settings, Notifications on this device, Turn on, then allow them when the phone asks.',
    },
    {
      id: 'google',
      title: 'Your Google account (calendar, email drafts, Drive, Tasks, contacts, Photos)',
      done: googleConnected() && !g.more,
      where: 'mac',
      how: googleConfigured()
        ? 'On the Mac (Google only lets it be done there): Settings, Your Google account, Connect, then sign in and allow each part.'
        : 'Google is not set up on the Mac yet: the person who made him needs to add it first.',
      ...(googleConfigured() ? {} : { blocked: true }),
    },
    {
      id: 'places',
      title: 'Where you are: sharing your location and saving Home',
      done: !!loc.share && home,
      where: 'phone',
      how: 'On her phone: Settings, Where you are, turn on Share where I am, then add Home (type the address, or tap Use where I am now while at home).',
    },
    {
      id: 'wifi',
      title: 'Home Wi-Fi (so he knows you are home without GPS)',
      done: !!loc.wifiPlace,
      where: 'phone, at home',
      how: 'On her phone, at home, on the home Wi-Fi: Settings, Where you are, "When my phone is on this Wi-Fi, I\'m at": choose Home.',
    },
    {
      id: 'unlock',
      title: 'Fingerprint unlock',
      done: !setupHooks.passphrase() || listPasskeys().length > 0,
      where: 'phone',
      how: 'On her phone: Settings, Unlock with fingerprint, Add a passkey for this device, then touch the fingerprint sensor.',
    },
    {
      id: 'backup',
      title: 'A backup off the Mac (to your Google Drive or a USB drive)',
      done: !!off.ready && (off.drive || !!off.folder),
      where: 'any',
      how: 'Settings, Backup off the Mac: choose a backup password she will keep, then Google Drive and/or a USB drive.',
    },
  ];
  return steps.map((s) => ({ ...s, skipped: skipped.has(s.id) && !s.done }));
}

export function setupSummary() {
  const steps = setupSteps().filter((s) => !s.blocked || s.done);
  const left = steps.filter((s) => !s.done && !s.skipped);
  return { done: steps.filter((s) => s.done).length, total: steps.length, left: left.map((s) => s.id), next: left[0]?.id || null };
}

export function skipStep(id, skip = true) {
  const d = load();
  const set = new Set(d.skipped || []);
  if (skip) set.add(id);
  else set.delete(id);
  writeJSON(FILE(), { ...d, skipped: [...set] });
  return setupSummary();
}

// ---------- his tool ----------
export const SETUP_TOOLS = new Set(['setup_guide']);
export function setupDeclarations() {
  return [
    {
      name: 'setup_guide',
      description:
        'Helping her set you up ("help me set you up", "what else should I turn on?", or tapping Set me up). Returns each step and whether it is done. Walk her through ONE step at a time: say the next one in a sentence or two, with show set to its id so the right part of Settings opens on her screen with the button lit up, then wait until she has done it (call again to check) before the next. Skip a step she does not want (skip). Steps marked where "mac" can only be done on the Mac.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          show: { type: 'string', enum: ['notifications', 'google', 'places', 'wifi', 'unlock', 'backup'], description: 'Open this step in Settings on her screen' },
          skip: { type: 'string', enum: ['notifications', 'google', 'places', 'wifi', 'unlock', 'backup'], description: 'She does not want this step: leave it out from now on' },
        },
      },
    },
  ];
}

export function runSetupTool(name, args = {}, fx = () => {}) {
  if (args.skip) skipStep(args.skip);
  const steps = setupSteps();
  if (args.show && steps.some((s) => s.id === args.show)) fx({ type: 'setup', step: args.show });
  const left = steps.filter((s) => !s.done && !s.skipped && !s.blocked);
  return {
    ok: true,
    steps: steps.map(({ id, title, done, where, how, skipped, blocked }) => ({ id, title, done, where, how, ...(skipped ? { skipped } : {}), ...(blocked ? { blocked } : {}) })),
    next: left[0]?.id || null,
    note: left.length
      ? `${steps.length - left.length} of ${steps.length} done. One step at a time; ${args.show ? 'it is open on her screen now' : 'pass show to open the next one on her screen'}.`
      : 'Everything is set up. Tell her so, warmly and briefly.',
  };
}

// ---------- the offer ----------
// Once, when two or more steps are still missing (and not skipped), a note with a "Set me up" button.
export async function offerSetup({ now = Date.now() } = {}) {
  const d = load();
  if (d.offeredAt) return null;
  const s = setupSummary();
  if (s.left.length < 2) return null;
  writeJSON(FILE(), { ...d, offeredAt: new Date(now).toISOString() });
  const nick = config().bearName.trim().split(/\s+/)[0];
  return setupHooks.deliver({
    kind: 'note',
    text: `A few things would let me help you more: ${s.left.length} little steps, a minute or two each. Shall we do them together? I'll show you each one.`,
    action: { type: 'ask', label: 'Set me up', text: `Help me set you up, ${nick}.` },
  });
}

// Once, a day or more after the offer: if her Google account is still not connected (and she did not skip it), a
// note that says plainly what it would let him do, and where to tap. Most of what he can do for her day waits on it.
export async function nudgeGoogle({ now = Date.now() } = {}) {
  const d = load();
  if (d.googleNudgedAt || !d.offeredAt || now - Date.parse(d.offeredAt) < 86400_000) return null;
  if (!googleConfigured() || googleConnected() || (d.skipped || []).includes('google')) return null;
  writeJSON(FILE(), { ...d, googleNudgedAt: new Date(now).toISOString() });
  return setupHooks.deliver({
    kind: 'note',
    text: 'One thing would let me help you much more: your Google account. With it I can see your calendar for your morning news, write emails for you to send, find things in your Drive, keep your Google Tasks in step and look at photos you pick. It has to be done on the Mac (Google only allows it there): Settings, Your Google account, Connect. It takes a minute, and you choose each part.',
    action: { type: 'ask', label: 'Show me how', text: 'How do I connect my Google account to you?' },
  });
}

export function initSetup() {
  routine('setup-offer', { at: '10:00', windowMin: 11 * 60, enabled: () => !load().offeredAt, run: () => offerSetup() });
  routine('setup-google', { at: '11:15', windowMin: 9 * 60, enabled: () => !load().googleNudgedAt, run: () => nudgeGoogle() });
}
