// Her room, not just his: the lights and the music.
//   Lights: Philips Hue, through the bridge on her home Wi-Fi (no account: she presses the round button on the
//   bridge, then Pair in Settings; the bridge gives this computer a key, kept in data/home.json). The lights in
//   HIS room always follow too, so "lights down" dims his lamp even with no Hue at all.
//   Music: Spotify, if a Spotify app's client id is in .env as SPOTIFY_CLIENT_ID (made once at
//   developer.spotify.com, redirect address http://127.0.0.1:<port>/api/home/spotify/callback). She connects it
//   once on the Mac (Settings > Home); the sign-in uses PKCE, so there is no secret to keep, only her tokens
//   (data/spotify.json). Playing needs Spotify Premium and Spotify open on one of her devices.
//
// Routes: GET /api/home, POST /api/home/hue/find, POST /api/home/hue/pair {ip}, DELETE /api/home/hue,
// GET /api/home/spotify/connect, GET /api/home/spotify/callback, DELETE /api/home/spotify.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';

const HOME = () => dataPath('home.json');
const SPOTIFY = () => dataPath('spotify.json');
const API = 'https://api.spotify.com/v1';
const ACCOUNTS = 'https://accounts.spotify.com';
const SCOPES = 'user-modify-playback-state user-read-playback-state user-read-currently-playing';

// Swappable in tests.
export const homeHooks = {
  fetch: (...a) => fetch(...a),
  discover: async () => {
    const r = await fetch('https://discovery.meethue.com/', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
  clientId: () => process.env.SPOTIFY_CLIENT_ID || '',
  port: () => +process.env.PORT || 8787,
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
  const s = readJSON(SPOTIFY(), {});
  return {
    hue: { connected: !!(h.hue?.ip && h.hue?.user), ...(h.hue?.ip ? { ip: h.hue.ip } : {}) },
    spotify: { available: !!homeHooks.clientId(), connected: !!s.refresh },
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

// ---------- Spotify ----------
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pending = new Map(); // state -> { verifier, redirect, at }
const loopback = () => `http://127.0.0.1:${homeHooks.port()}/api/home/spotify/callback`;

// redirect: where Spotify sends the sign-in back (this computer, or his address: index.js oauthBase); it must be one
// of the app's redirect addresses at developer.spotify.com.
export function spotifyConnectUrl(redirect = loopback()) {
  const id = homeHooks.clientId();
  if (!id) return null;
  for (const [k, v] of pending) if (Date.now() - v.at > 10 * 60_000) pending.delete(k);
  const verifier = b64url(crypto.randomBytes(48));
  const state = b64url(crypto.randomBytes(16));
  pending.set(state, { verifier, redirect, at: Date.now() });
  const q = new URLSearchParams({ client_id: id, response_type: 'code', redirect_uri: redirect, scope: SCOPES, state, code_challenge_method: 'S256', code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) });
  return `${ACCOUNTS}/authorize?${q}`;
}

async function tokenCall(params) {
  const r = await homeHooks.fetch(`${ACCOUNTS}/api/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: homeHooks.clientId(), ...params }).toString(), signal: AbortSignal.timeout(10_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || `HTTP ${r.status}`);
  return j;
}

export async function spotifyCallback({ code, state, error } = {}) {
  const p = pending.get(String(state || ''));
  pending.delete(String(state || ''));
  if (error) return { ok: false, error: String(error) };
  if (!p || !code) return { ok: false, error: 'That sign-in did not come from here, or took too long. Try Connect again.' };
  try {
    const j = await tokenCall({ grant_type: 'authorization_code', code: String(code), redirect_uri: p.redirect, code_verifier: p.verifier });
    save600(SPOTIFY(), { access: j.access_token, refresh: j.refresh_token, until: Date.now() + (j.expires_in || 3600) * 1000 - 60_000 });
    log('music: Spotify connected');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: clip(e.message, 120) };
  }
}

export function forgetSpotify() {
  try {
    fs.rmSync(SPOTIFY(), { force: true });
  } catch {}
  return { ok: true };
}

async function spotifyToken() {
  const s = readJSON(SPOTIFY(), {});
  if (!s.refresh) return null;
  if (s.access && Date.now() < s.until) return s.access;
  const j = await tokenCall({ grant_type: 'refresh_token', refresh_token: s.refresh });
  save600(SPOTIFY(), { access: j.access_token, refresh: j.refresh_token || s.refresh, until: Date.now() + (j.expires_in || 3600) * 1000 - 60_000 });
  return j.access_token;
}

async function sp(method, path, body) {
  const t = await spotifyToken();
  const r = await homeHooks.fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${t}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
  const text = await r.text();
  let j = null;
  try {
    j = text ? JSON.parse(text) : null;
  } catch {}
  return { status: r.status, ok: r.ok, j };
}

const MOODISH = /\b(calm|chill|relax|relaxing|sleep|sleepy|focus|study|cosy|cozy|happy|sad|rainy|morning|evening|night|dinner|party|workout|lofi|lo-fi|jazz|classical|piano|ambient|christmas|playlist|mix|music)\b/i;

// The music tool. action: play (with what), pause, resume, next, previous, volume.
export async function music({ action = 'play', query = '', volume } = {}) {
  if (!homeHooks.clientId() || !readJSON(SPOTIFY(), {}).refresh)
    return { ok: false, not_connected: true, note: 'No music service is connected (Spotify can be connected in Settings > Home). You can play one of your own sounds instead (play_sound), or find something on YouTube.' };
  try {
    const go = async (method, path, body) => {
      let r = await sp(method, path, body);
      if (r.status === 404 && /NO_ACTIVE_DEVICE/i.test(JSON.stringify(r.j || {}))) {
        const d = await sp('GET', '/me/player/devices');
        const dev = (d.j?.devices || []).find((x) => !x.is_restricted);
        if (!dev) return { ok: false, note: 'Spotify is not open on any of her devices. Ask her to open Spotify on her phone or computer, then try again.' };
        r = await sp(method, `${path}${path.includes('?') ? '&' : '?'}device_id=${encodeURIComponent(dev.id)}`, body);
      }
      if (r.status === 403) return { ok: false, note: 'Spotify only lets apps start music with Spotify Premium.' };
      if (r.status === 401) return { ok: false, note: 'Spotify wants her to connect again (Settings > Home).' };
      return r.ok || r.status === 204 ? { ok: true } : { ok: false, error: clip(r.j?.error?.message || `HTTP ${r.status}`, 120) };
    };
    switch (action) {
      case 'pause':
        return await go('PUT', '/me/player/pause');
      case 'resume':
        return await go('PUT', '/me/player/play');
      case 'next':
        return await go('POST', '/me/player/next');
      case 'previous':
        return await go('POST', '/me/player/previous');
      case 'volume': {
        const v = Math.max(0, Math.min(100, Math.round(+volume || 0)));
        return { ...(await go('PUT', `/me/player/volume?volume_percent=${v}`)), volume: v };
      }
      default: {
        const q = String(query || '').trim();
        if (!q) return await go('PUT', '/me/player/play');
        const type = MOODISH.test(q) ? 'playlist,track' : 'track,playlist';
        const s = await sp('GET', `/search?${new URLSearchParams({ q, type, limit: '5' })}`);
        const pl = (s.j?.playlists?.items || []).filter(Boolean)[0];
        const tr = (s.j?.tracks?.items || []).filter(Boolean)[0];
        const pick = type.startsWith('playlist') ? (pl ? { context_uri: pl.uri, what: `the playlist "${pl.name}"` } : tr && { uris: [tr.uri], what: `"${tr.name}" by ${tr.artists?.[0]?.name}` }) : tr ? { uris: [tr.uri], what: `"${tr.name}" by ${tr.artists?.[0]?.name}` } : pl && { context_uri: pl.uri, what: `the playlist "${pl.name}"` };
        if (!pick) return { ok: false, note: `Nothing on Spotify for "${clip(q, 60)}".` };
        const { what, ...body } = pick;
        const r = await go('PUT', '/me/player/play', body);
        return r.ok ? { ok: true, playing: what } : r;
      }
    }
  } catch (e) {
    return { ok: false, error: `Spotify did not answer (${clip(e.message, 80)}).` };
  }
}

// ---------- his tools ----------
export const HOME_TOOLS = new Set(['lights', 'music']);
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
    {
      name: 'music',
      description: st.spotify.connected
        ? 'Play, pause or skip music on her Spotify (on whichever of her devices has Spotify open). For "play something calm", pass what she wants as query (a song, an artist, a mood, a playlist).'
        : 'Music on her Spotify. It is not connected yet: this tells you so; offer one of your own sounds (play_sound) instead.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['play', 'pause', 'resume', 'next', 'previous', 'volume'] },
          query: { type: 'string', description: 'What to play: a song, artist, album, mood or playlist' },
          volume: { type: 'number', description: '0-100, for action volume' },
        },
        required: ['action'],
      },
    },
  ];
}
export async function runHomeTool(name, args = {}, fx = () => {}) {
  if (name === 'lights') return lights(args, fx);
  if (name === 'music') return music(args);
  return { ok: false, error: 'unknown' };
}
