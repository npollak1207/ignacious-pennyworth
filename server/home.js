// Her room, not just his: the lights.
//   Lights: Philips Hue, through the bridge on her home Wi-Fi (no account: she presses the round button on the
//   bridge, then Pair in Settings; the bridge gives this computer a key, kept in data/home.json). The lights in
//   HIS room always follow too, so "lights down" dims his lamp even with no Hue at all.
//   (No music service: for music he has his own sounds, play_sound, and YouTube.)
//
// Routes: GET /api/home, POST /api/home/hue/find, POST /api/home/hue/pair {ip}, DELETE /api/home/hue.
import fs from 'node:fs';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';

const HOME = () => dataPath('home.json');

// Swappable in tests.
export const homeHooks = {
  fetch: (...a) => fetch(...a),
  discover: async () => {
    const r = await fetch('https://discovery.meethue.com/', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
};

const save600 = (file, v) => {
  writeJSON(file, v);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
};

// Only addresses on her own network (a bridge is never anywhere else).
export function lanAddress(ip) {
  const s = String(ip || '').trim();
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m || m.slice(1).some((x) => +x > 255)) return null;
  const [a, b] = [+m[1], +m[2]];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) ? s : null;
}

export function homeStatus() {
  const h = readJSON(HOME(), {});
  return {
    hue: { connected: !!(h.hue?.ip && h.hue?.user), ...(h.hue?.ip ? { ip: h.hue.ip } : {}) },
  };
}

// ---------- Hue ----------
export async function findBridges() {
  try {
    const list = await homeHooks.discover();
    return { ok: true, bridges: (Array.isArray(list) ? list : []).map((b) => lanAddress(b.internalipaddress)).filter(Boolean) };
  } catch (e) {
    return { ok: false, error: `Could not look for a bridge (${clip(e.message, 80)}). Type its address instead.` };
  }
}

export async function pairBridge(ip) {
  const at = lanAddress(ip);
  if (!at) return { ok: false, error: 'That is not an address on your home network.' };
  let r;
  try {
    r = await (await homeHooks.fetch(`http://${at}/api`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ devicetype: 'ignacious#bear' }), signal: AbortSignal.timeout(8000) })).json();
  } catch (e) {
    return { ok: false, error: `No bridge answered at ${at}.` };
  }
  const first = Array.isArray(r) ? r[0] : null;
  if (first?.success?.username) {
    const h = readJSON(HOME(), {});
    save600(HOME(), { ...h, hue: { ip: at, user: first.success.username } });
    log('lights: paired with the Hue bridge');
    return { ok: true };
  }
  if (first?.error?.type === 101) return { ok: false, press: true, error: 'Press the round button on top of the bridge, then tap Pair again (within 30 seconds).' };
  return { ok: false, error: clip(first?.error?.description || 'The bridge said no.', 120) };
}

export function forgetBridge() {
  const h = readJSON(HOME(), {});
  delete h.hue;
  save600(HOME(), h);
  return { ok: true };
}

async function hue(path, method = 'GET', body) {
  const h = readJSON(HOME(), {}).hue;
  if (!h?.ip || !h?.user) return null;
  const r = await homeHooks.fetch(`http://${h.ip}/api/${h.user}${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(8000) });
  return r.json();
}

// Colours by name: Hue's xy for colours, colour temperature (mireds) for whites.
const COLOURS = {
  warm: { ct: 454 }, 'warm white': { ct: 454 }, candle: { ct: 500 }, cosy: { ct: 480 }, cozy: { ct: 480 }, white: { ct: 320 }, daylight: { ct: 230 }, cool: { ct: 200 }, 'cool white': { ct: 200 },
  red: { xy: [0.675, 0.322] }, orange: { xy: [0.5614, 0.4156] }, amber: { xy: [0.52, 0.43] }, yellow: { xy: [0.4432, 0.5154] }, green: { xy: [0.2151, 0.7106] },
  teal: { xy: [0.17, 0.34] }, blue: { xy: [0.1691, 0.0441] }, purple: { xy: [0.2725, 0.1096] }, pink: { xy: [0.3824, 0.1601] }, lavender: { xy: [0.29, 0.2] },
};
// For his own room's lamp (the 3D one): the same names as an RGB hint.
const ROOM_RGB = { warm: '#ffb46b', 'warm white': '#ffb46b', candle: '#ff9f4a', cosy: '#ffa860', cozy: '#ffa860', white: '#fff1dc', daylight: '#f4f7ff', cool: '#e6eeff', 'cool white': '#e6eeff', red: '#ff4b3a', orange: '#ff8a2a', amber: '#ffb03a', yellow: '#ffe066', green: '#5be37a', teal: '#3fd6c8', blue: '#4f7bff', purple: '#9b5bff', pink: '#ff7ac0', lavender: '#c3a6ff' };

export async function lights({ action = 'on', level, color, room } = {}, fx = () => {}) {
  const name = String(color || '').toLowerCase().trim();
  const col = COLOURS[name] ? name : '';
  const lvl = Number.isFinite(+level) && level !== null && level !== '' ? Math.max(1, Math.min(100, +level)) : action === 'dim' ? 20 : action === 'brighter' ? 100 : undefined;
  const on = action !== 'off';
  // his own room first: always
  fx({ type: 'room_lights', on, level: on ? (lvl ?? (action === 'on' ? 100 : 60)) / 100 : 0.12, color: col ? ROOM_RGB[col] : null });
  const h = readJSON(HOME(), {}).hue;
  if (!h?.user) return { ok: true, room_only: true, note: "Her real lights are not connected (she can pair her Philips Hue bridge in Settings > Home). You changed the lights in your own room. If she meant her real lights, say so lightly." };
  try {
    const groups = (await hue('/groups')) || {};
    const want = String(room || '').toLowerCase().trim();
    let gid = '0';
    let gname = 'all the lights';
    if (want) {
      const hit = Object.entries(groups).find(([, g]) => String(g.name || '').toLowerCase() === want) || Object.entries(groups).find(([, g]) => String(g.name || '').toLowerCase().includes(want));
      if (hit) [gid, gname] = [hit[0], hit[1].name];
    }
    const body = { on };
    if (on && lvl !== undefined) body.bri = Math.max(1, Math.round((lvl / 100) * 254));
    if (on && col) Object.assign(body, COLOURS[col]);
    const r = await hue(`/groups/${gid}/action`, 'PUT', body);
    const err = Array.isArray(r) && r.find((x) => x.error);
    if (err) return { ok: false, error: clip(err.error.description || 'the bridge said no', 120) };
    return { ok: true, lights: gname, rooms: Object.values(groups).filter((g) => g.type === 'Room' || g.type === 'Zone').map((g) => g.name).slice(0, 12) };
  } catch (e) {
    return { ok: false, error: `The lights bridge did not answer (${clip(e.message, 80)}).` };
  }
}

// ---------- his tools ----------
export const HOME_TOOLS = new Set(['lights']);
export function homeDeclarations() {
  const st = homeStatus();
  return [
    {
      name: 'lights',
      description: `Change the lights: ${st.hue.connected ? "her real lights at home (Philips Hue) and the lights in your own room together" : 'the lights in your own room (her real lights are not connected yet)'}. "Lights down", "make it cosy", "turn the lights off", "something pink". Only when she asks.`,
      parametersJsonSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['on', 'off', 'dim', 'brighter', 'set'] },
          level: { type: 'number', description: 'Brightness 1-100, if she said how bright' },
          color: { type: 'string', enum: Object.keys(COLOURS) },
          room: { type: 'string', description: 'A room of hers, if she named one (e.g. "bedroom")' },
        },
        required: ['action'],
      },
    },
  ];
}
export async function runHomeTool(name, args = {}, fx = () => {}) {
  if (name === 'lights') return lights(args, fx);
  return { ok: false, error: 'unknown' };
}
