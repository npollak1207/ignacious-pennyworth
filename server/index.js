// The bear's server: the app, the API, the live-voice WebSocket, and the locked-down skill frames.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PUBLIC, sendJSON, readBody, sse, parseCookies, sign, safeEqual, log, clip, readJSON, writeJSON, dataPath } from './util.js';
import { config, updateConfig, validTimezone, VOICES } from './config.js';
import { speak, speakStream, spendToday, usageHistory, onUsage, quickText, describeError, pcmToWav } from './gemini.js';
import { speechPieces } from '../public/js/speech-pieces.js';
// the most said in one request to the speech service (characters, about a minute of him talking): longer is said in
// pieces one after another
const SPEECH_PIECE = 1100;
import { textTurn } from './brain.js';
import { publicFacts, diary, history, historyPage, forget, setPinned } from './memory.js';
import * as skills from './skills.js';
import { buildFrameHtml, frameCsp, originOf } from './frame.js';
import { getMedia, mediaFile, publicItem, mediaFrameHtml, checkMediaToken } from './media.js';
import { languages as codeLanguages, detectLanguages } from './coderun.js';
import { startBuild, buildSnapshot, onBuildEvent, activeBuilds, recentBuilds, setBaseUrl } from './builder.js';
import { attachLive, liveSessions, noteToSessions } from './live.js';
import * as moments from './moments.js';
import { initDoctor, reportError, doctorStatus } from './doctor.js';
import { initDesigner, publicWardrobe, wear, thumbPath, room, currentOutfit, designOutfit } from './designer.js';
import { backupNow, listBackups, BACKUP_DIR } from './backup.js';
import { DATA } from './util.js';
import { chromePath, closeBrowser } from './harness.js';
import { runAbility } from './abilities.js';
import { initWeather, weather, setPlace, refreshWeather } from './weather.js';
import { initMilestones, reachedMilestones, season } from './milestones.js';
import { openingBrief, openingShow, openingFile, openingFrame, markFramed, initOpening } from './opening.js';
import { initDecor, decorState, setDecor, undoDecor, pictureFile } from './decor.js';
// (his own room designs: registers itself with decor.js for the decorate_room tool)
import './roomdesign.js';
import { initBedtime, bedtime } from './bedtime.js';
import { initTaste, recordTaste, recordSkillTaste, tasteNotes, addTasteNote, deleteTasteNote } from './taste.js';
import { initRemote, remote, isProxied, isFunnel } from './remote.js';
import { codesOn, personOf, personById, personByCode, cookieFor, signOutAll, people as codePeople } from './codes.js';
import { proxy as proxyToBear, proxyUpgrade, fromRouter, sync as syncBears, stopAll as stopBears, watchDemo, resetDemo, startBear } from './bears.js';
import { TUNNEL_PORT, isTunnel, accessCheck, accessOn, refreshKeys, publicHost, startTunnelWatch, tunnelState } from './tunnel.js';
import { applyKeepAwake, stopKeepAwake } from './awake.js';
import { initCalendar, calendarStatus, setCalendarSettings } from './calendar.js';
import { handleShareTarget, sharedApi } from './share.js';
import { passkeyApi } from './passkeys.js';
import { extraRoutes, initSkillApi } from './skill-api.js';
import { selfRoutes, initSelf, onSelfEvent, noteFriction, noteTurn, workingOn, selfHooks } from './selfwork.js';
import { selfIdeasRoutes, initSelfIdeas } from './selfideas.js';
import { usageRoutes, countRoute, initUsage } from './usage.js';
import { reactionsRoutes } from './reactions.js';
import { phoneRoutes, initPhone } from './phone.js';
import { voiceRoutes } from './voiceid.js';
import { mindApi } from './mind-api.js';
import { recordAnswer } from './offers.js';
import { saveHerDocs, saveHerFile, MAX_AV_BYTES } from './docs.js';
import { takeLastTyped, herWords, MAX_TYPED } from './memory.js';
import { hello } from './hello.js';
import { didPastime } from './hisday.js';
import { chatRange, chatSince, listChats, newChat, nameWaitingChats } from './chats.js';
import { allLists, getList, changeList, publicList } from './lists.js';
import { suggestReplies } from './suggest.js';
import { googleStatus, authStart, authFinish, disconnectGoogle, deleteCalendarEvent } from './google.js';
import { refreshCalendar } from './calendar.js';
import { updateMedia } from './media.js';
import { initTimers, timersNow, cancelTimer } from './timers.js';
import { initSystem, systemStatus, changelog, checkVersion } from './system.js';
import { protocol, protocolCheck } from './protocol.js';
import { initPresence, presence, devicesList, lastActiveAt } from './presence.js';
import { aware } from './aware.js';
import { homeStatus, findBridges, pairBridge, forgetBridge } from './home.js';
import { initTasks, listTasks, changeTask } from './tasks.js';
import { initLocation, locationStatus, locationSettings, notePosition, notePhoneOnLan, addPlace, removePlace, cancelPlaceReminder } from './location.js';
import { initBirthdays, birthdayStatus, birthdaySettings, importContacts } from './birthdays.js';
import { startPick, pickResult, cancelPick } from './photos.js';
import { initGoogleTasks, tasksLinkStatus, linkTasks, unlinkTasks, googleTaskLists } from './gtasks.js';
import { initPractice } from './practice.js';
import { setupSteps, setupSummary, skipStep, initSetup } from './setup.js';
import { offsiteStatus, offsiteSettings, offsiteNow, initOffsite } from './offsite.js';
import { pocket, catchUp } from './pocket.js';
import { publicCooking, cookingStep } from './cooking.js';
import { onThisDaySettings, onThisDayStatus, initOnThisDay } from './onthisday.js';
import { briefingToday, makeBriefing, markBriefingSeen, briefingOn } from './briefing.js';
import { listCanvases, getCanvas, publicCanvas, createCanvas, saveCanvasText, undoCanvas, deleteCanvas, reviseCanvas, noteFocus } from './canvas.js';
import { listProjects, getProject, createProject, updateProject, deleteProject, openProject, addToProject, activeProjectId, activeProject } from './projects.js';
import { currentMode, setMode, MODES } from './modes.js';
import { decks, deleteDeck, dueCount } from './study.js';
import { makeGoogleDoc } from './drive.js';
import { makeDocument } from './docs.js';
import { addMediaTurn } from './memory.js';
import { historyText } from './media.js';

const PORT = +process.env.PORT || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const PASS = process.env.BEAR_PASSPHRASE || '';
// Someone's own bear or the public demo (bears.js): it answers only the original bear's process, which checks codes.
const INSTANCE = !!process.env.BEAR_ROUTER_TOKEN;
const DEMO = INSTANCE && process.env.BEAR_DEMO === '1';
// Home Wi-Fi mode (her phone): HTTPS on LAN_PORT with the certificate from `npm run phone-setup`, plus a
// tiny plain-HTTP page on SETUP_PORT that only hands out the certificate and instructions.
const LAN = process.env.BEAR_LAN === '1';
const LAN_PORT = +process.env.LAN_PORT || 8788;
const SETUP_PORT = +process.env.SETUP_PORT || 8786;
const TLS_DIR = path.join(DATA, 'tls');
setBaseUrl(`http://127.0.0.1:${PORT}`);

// ---------- auth ----------
// With no passphrase set, only this computer can use the bear. Set BEAR_PASSPHRASE to use it from a phone.
const COOKIE = 'brumm';
function isLoopback(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
// Requests relayed by `tailscale serve` also arrive from 127.0.0.1, but they come from another device, so
// only a loopback request without forwarding headers counts as "this computer".
// (nor one through the Cloudflare tunnel: it has its own port, tunnel.js)
function isLocal(req) {
  // (someone's own bear: whatever the original's process found, passed on with its secret; bears.js)
  if (INSTANCE) return fromRouter(req) && req.headers['x-bear-here'] === '1';
  return isLoopback(req) && !isProxied(req) && !isTunnel(req);
}
// Where Google sends each person back after they sign in there, so everyone connects their own
// accounts to their own bear: this computer (http://127.0.0.1:<port>, the original's port, as registered for a
// computer app), or, through his address on the internet, https://<that address> (registered there too: README).
// Null: neither (then connecting is done on the computer he lives on).
function oauthBase(req) {
  if (isLocal(req)) return `http://127.0.0.1:${INSTANCE ? +process.env.BEAR_MAIN_PORT || 8787 : req.socket.localPort}`;
  const host = INSTANCE ? process.env.BEAR_OAUTH_HOST : publicHost();
  const viaAddress = INSTANCE ? fromRouter(req) && req.headers['x-forwarded-proto'] === 'https' && req.headers['x-bear-via'] === 'address' : isTunnel(req);
  return host && viaAddress ? `https://${host}` : null;
}
// HTTPS directly (home Wi-Fi), HTTPS ended by the Tailscale proxy on this computer, or by Cloudflare (the tunnel).
function isSecure(req) {
  return !!req.socket.encrypted || isTunnel(req) || (isLoopback(req) && req.headers['x-forwarded-proto'] === 'https');
}
function isAuthed(req) {
  if (INSTANCE) return fromRouter(req);
  if (isFunnel(req)) return false; // never from the public internet
  // Through the tunnel: after Cloudflare's sign-in when it is used; without it, only with a code strong enough
  // for the open internet.
  if (isTunnel(req) && (accessOn() ? !accessCheck(req).ok : !strongPass())) return false;
  // With codes (codes.js): the code of the person whose bear this process is. (Everyone else's requests went to
  // their own bear already, in route().) The passphrase opens nothing then.
  if (codesOn()) return personOf(req)?.role === 'original';
  if (!PASS) return isLocal(req);
  const c = parseCookies(req.headers.cookie)[COOKIE];
  return !!c && safeEqual(c, sign(`ok:${PASS}`));
}

// Her code: the passphrase (BEAR_PASSPHRASE), made by `npm run code` as XXXX-XXXX-XXXX (60 random bits). Typed
// loosely it still works: lower case, spaces, without the dashes. A passphrase of one's own must match exactly.
const codeLike = (s) => /^[A-Z0-9]{4}(-[A-Z0-9]{4}){2,}$/.test(s || '');
const normCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function passMatches(given) {
  if (!PASS) return false;
  const g = String(given ?? '');
  return safeEqual(g, PASS) || (codeLike(PASS) && safeEqual(normCode(g), normCode(PASS)));
}
// Strong enough for anyone on the internet to try (no Cloudflare sign-in in front): a made code, or 16 characters.
function strongPass() {
  if (codesOn()) return true; // (codes are made long: codes.js)
  return !!PASS && (codeLike(PASS) ? normCode(PASS).length >= 12 : PASS.length >= 16);
}
// Where a request came from, for counting wrong codes (through the tunnel, Cloudflare says).
function clientIp(req) {
  return isTunnel(req) ? String(req.headers['cf-connecting-ip'] || 'tunnel').slice(0, 64) : req.socket.remoteAddress || '?';
}

// The public demo (codes.js, bears.js): what reaches the real world, changes him or keeps things is switched off.
const DEMO_OFF_ROUTES = /^\/api\/(google|home|offsite|backup|self|photos|gtasks|location|passkeys|build|prepare|drive|setup|birthdays\/import|library\/extract|push\/test|shared)(\/|$)/;
function demoOff(p, m) {
  if (DEMO_OFF_ROUTES.test(p)) return true;
  return m !== 'GET' && /^\/api\/(config|mode|memory|mind|taste|wardrobe\/design|study)(\/|$)/.test(p);
}
// The demo speaks with his real voice a limited number of times a day (the voice's daily quota is shared with
// everyone's bear); then it writes only.
const DEMO_VOICE_A_DAY = 30;
function demoVoiceLeft() {
  const f = dataPath('demo-voice.json');
  const day = new Date().toISOString().slice(0, 10);
  const v = readJSON(f, {});
  const used = v.day === day ? v.used || 0 : 0;
  if (used >= DEMO_VOICE_A_DAY) return false;
  writeJSON(f, { day, used: used + 1 });
  return true;
}
// Frames, screenshots and pictures carry no cookie: in someone's own bear their token says whose (skills.js).
const FRAMED = /^\/(frame|shot|asset|draft|sketch)\//;

// ---------- static files ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm', // on-device speech and face models (public/vendor), compiled while downloading
};
const APP_CSP = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' lets the page compile WebAssembly (the wake-word and face models, run on the device);
  // it does not allow eval() of JavaScript. Chrome also runs them in workers without it, other browsers may not.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' ws: wss:",
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

// The map on a places card (public/map.html) runs Google's map script in its own small page, so only that page
// allows Google's servers; the app itself stays on its own code. It sends its origin (not the page) to Google, so a
// key limited to her app's address still works.
const MAP_CSP = [
  "default-src 'self'",
  "script-src 'self' https://maps.googleapis.com https://maps.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.ggpht.com https://*.googleusercontent.com",
  "connect-src 'self' https://*.googleapis.com https://*.google.com https://*.gstatic.com data: blob:",
  "frame-src https://*.google.com",
  "worker-src blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC + path.sep)) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  const ext = path.extname(file);
  const st = fs.statSync(file);
  // The app's own code (pages, scripts, styles) is checked with the server on every load, so a change shows
  // the next time she opens the app; unchanged files cost only a short "not modified". Pictures, sounds and the
  // big vendored libraries may be reused for a few minutes.
  const code = /^\.(html|js|mjs|css|webmanifest)$/.test(ext) && !rel.startsWith('/vendor/');
  const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': code ? 'no-cache' : 'public, max-age=300',
    etag,
    'x-content-type-options': 'nosniff',
    // three.js is loaded by his apps, whose sandboxed frames have no origin of their own (frame.js frameCsp).
    ...(rel.startsWith('/vendor/three/') ? { 'access-control-allow-origin': '*' } : {}),
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { 'cache-control': headers['cache-control'], etag, ...(headers['access-control-allow-origin'] ? { 'access-control-allow-origin': '*' } : {}) });
    res.end();
    return true;
  }
  if (ext === '.html') {
    const map = rel === '/map.html';
    headers['content-security-policy'] = map ? MAP_CSP : APP_CSP;
    // (her position, only when she turns on "Share where I am": location.js, where-ui.js)
    headers['permissions-policy'] = map ? 'microphone=(), camera=(), geolocation=()' : 'microphone=(self), camera=(self), geolocation=(self)';
    headers['referrer-policy'] = map ? 'origin' : 'no-referrer';
  }
  res.writeHead(200, headers);
  fs.createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
  return true;
}

// ---------- live event stream to the app ----------
const appStreams = new Set();
function broadcast(event, data) {
  for (const s of appStreams) s.send(event, data);
}
onBuildEvent((ev) => broadcast('build', ev));
onSelfEvent((ev) => broadcast('self', ev));
skills.onSkillsChanged((s) => broadcast('skill', skills.publicSkill(s)));
onUsage((s) => broadcast('spend', s));
moments.initMoments({ apps: () => appStreams.size, live: liveSessions, broadcast, note: noteToSessions });
initTimers();
initDoctor();
initDesigner({ baseUrl: `http://127.0.0.1:${PORT}`, broadcast });
initSkillApi();
initSelf();
initSelfIdeas();
initUsage();
// (her texts to his phone number are answered like typed messages; the reply goes back by text)
initPhone({
  reply: async (text) => {
    let said = '';
    await textTurn({ text, onDelta: (t) => (said += t), fx: () => {} });
    return said.trim();
  },
});
initWeather({ broadcast });
initMilestones({ broadcast });
initOpening({ speak });
initDecor({ broadcast });
initBedtime({ broadcast });
initTaste();
initRemote({ port: PORT });
initCalendar({ broadcast });
initPresence({ broadcast });
// He waits with working on himself while she is with him: in a call, or using one of her screens in the last few
// minutes (what he spends on himself then would come out of the day she is having with him).
selfHooks.herHere = () => liveSessions() > 0 || Date.now() - lastActiveAt() < 5 * 60_000;
initSystem({ broadcast, working: () => workingOn(), devices: () => devicesList() });
initTasks();
initLocation();
initBirthdays();
initGoogleTasks();
initPractice();
initSetup();
initOffsite();
initOnThisDay();
// a change he put in himself (a page change needs no restart): his version goes up at once
onSelfEvent((ev) => ev?.type === 'reload' && checkVersion().catch(() => {}));

function state() {
  const c = config();
  return {
    // (the public demo: the app says so, and hides what is switched off)
    demo: DEMO || undefined,
    bearName: c.bearName,
    herName: c.herName,
    creatorName: c.creatorName,
    voice: c.voice,
    approval: c.approval,
    micMode: c.micMode,
    timezone: c.timezone,
    budget: c.budget,
    voices: VOICES,
    skills: skills.listSkills().map(skills.publicSkill),
    builds: activeBuilds(),
    spend: spendToday(),
    memories: publicFacts().length,
    chrome: !!chromePath(),
    liveSessions: liveSessions(),
    outfit: currentOutfit(),
    proactive: c.proactive,
    selfRepair: c.selfRepair !== false,
    sketches: c.sketches !== false,
    pushKey: moments.pushKey(),
    pushDevices: moments.pushDevices(),
    unseen: moments.unseen().length,
    backups: { dir: BACKUP_DIR, last: listBackups()[0]?.at || null, count: listBackups().length },
    setup: setupSummary(),
    cooking: publicCooking(),
    lan: LAN && tlsReady() ? { urls: lanUrls() } : null,
    weather: weather(),
    units: c.units === 'C' ? 'C' : 'F',
    location: c.location ? { name: c.location.name } : null,
    bedtime: bedtime(),
    timers: timersNow(),
    places: !!process.env.GOOGLE_PLACES_KEY,
    maps: !!process.env.GOOGLE_MAPS_KEY,
    google: googleStatus(),
    remote: remote(),
    tunnel: tunnelState(),
    keepAwake: c.keepAwake !== false,
    mode: currentMode(),
    briefing: (() => {
      const b = briefingToday();
      return b ? { ready: true, seen: !!b.seen, at: b.at } : null;
    })(),
    project: (() => {
      const pr = activeProject();
      return pr ? { id: pr.id, name: pr.name } : null;
    })(),
    studyDue: dueCount(),
    // the opening-night show (server/opening.js), when there is one
    opening: openingBrief() || undefined,
  };
}

// Streams a file, or answers 404 if it isn't a regular file (a folder would crash the stream).
// With the request, a Range is answered (audio and video players skip about with them).
function sendFile(res, file, headers, req) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {}
  if (!st?.isFile()) return sendJSON(res, 404, { error: 'not found' });
  const r = req && /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
  let opts;
  if (r && (r[1] || r[2]) && st.size) {
    const start = r[1] === '' ? Math.max(0, st.size - +r[2]) : +r[1];
    const end = r[1] === '' || r[2] === '' ? st.size - 1 : Math.min(+r[2], st.size - 1);
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'content-range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
    opts = { start, end };
  } else res.writeHead(200, req ? { ...headers, 'accept-ranges': 'bytes', 'content-length': st.size } : headers);
  fs.createReadStream(file, opts)
    .on('error', (e) => {
      log('file stream failed', path.basename(file), e.code || e.message);
      res.destroy();
    })
    .pipe(res);
}

// ---------- routes ----------
async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;
  // Codes (codes.js): someone with a bear of their own, or the demo, goes straight through to it (bears.js);
  // signing in is answered here.
  if (!INSTANCE && !isFunnel(req) && p !== '/api/login' && codesOn()) {
    const how = { ip: clientIp(req), secure: isSecure(req), here: isLocal(req), viaAddress: isTunnel(req) };
    if (FRAMED.test(p)) {
      const owner = /^([a-z0-9]+)~/.exec(url.searchParams.get('t') || '')?.[1];
      if (owner) {
        const who = personById(owner);
        return who && who.role !== 'original' ? proxyToBear(who, req, res, how) : sendJSON(res, 403, { error: 'bad token' });
      }
    }
    const who = personOf(req);
    if (who && who.role !== 'original') return proxyToBear(who, req, res, how);
  }
  if (DEMO && demoOff(p, m)) return sendJSON(res, 403, { error: 'That is switched off in the demo.' });
  if (DEMO && (p === '/api/tts' || p === '/api/tts/stream') && m === 'POST' && !demoVoiceLeft()) return sendJSON(res, 429, { error: 'In the demo his voice rests for the rest of today; he still writes.' });
  // (what the app asks for, counted by path when it works: whether she uses what he built, server/usage.js)
  if (p.startsWith('/api/')) res.once('finish', () => res.statusCode < 400 && countRoute(m, p));
  if (await usageRoutes(req, res, url, { isAuthed })) return;
  if (await reactionsRoutes(req, res, url, { isAuthed })) return;
  if (await phoneRoutes(req, res, url, { isAuthed })) return;
  if (await voiceRoutes(req, res, url, { isAuthed })) return;
  // The workshop's own routes (live preview, skill SDK, quick tweaks, lessons): see skill-api.js.
  if (await extraRoutes(req, res, url, { isAuthed })) return;
  // Working on himself (selfwork.js).
  if (await selfIdeasRoutes(req, res, url, { isAuthed })) return;
  if (await selfRoutes(req, res, url, { isAuthed })) return;

  // Skill frames, screenshots and pictures carry their own signed token, because the sandboxed frame
  // has an opaque origin and the harness has no cookie.
  let mm;
  if ((mm = p.match(/^\/(frame|shot|asset)\/([a-z0-9-]+)\/(\d+)(?:\/([\w.-]+))?$/))) {
    const [, kind, sid, n, file] = mm;
    if (!skills.checkFrameToken(sid, +n, url.searchParams.get('t'))) return sendJSON(res, 403, { error: 'bad token' });
    if (kind === 'frame') {
      const html = buildFrameHtml(sid, +n, { test: url.searchParams.get('test') === '1' });
      if (!html) return sendJSON(res, 404, { error: 'no ui' });
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': frameCsp(originOf(req)),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cross-origin-resource-policy': 'same-origin',
      });
      return res.end(html);
    }
    if (kind === 'asset' && !file) return sendJSON(res, 404, { error: 'not found' });
    const f = kind === 'shot' ? path.join(skills.versionDir(sid, +n), 'shot.png') : path.join(skills.versionDir(sid, +n), 'assets', path.basename(file || ''));
    return sendFile(res, f, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  }

  // An HTML graphic he showed in the chat runs here, locked down like a skill frame (signed token, no cookie).
  if ((mm = p.match(/^\/mframe\/(m[a-z0-9]{6,20})$/))) {
    if (!checkMediaToken(mm[1], url.searchParams.get('t'))) return sendJSON(res, 403, { error: 'bad token' });
    const html = mediaFrameHtml(mm[1]);
    if (!html) return sendJSON(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': frameCsp(originOf(req)), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' });
    return res.end(html);
  }

  if (p === '/api/login' && m === 'POST') {
    const { passphrase } = await readBody(req);
    // With codes: whose code it is decides whose bear opens (codes.js).
    if (codesOn() && !INSTANCE) {
      const wait = loginWait(req);
      if (wait) return sendJSON(res, 429, { ok: false, error: `Too many wrong tries. Try again in ${Math.ceil(wait / 60000)} min.` }, { 'retry-after': String(Math.ceil(wait / 1000)) });
      let who = personByCode(passphrase);
      if (!who) {
        loginFailed(req);
        return sendJSON(res, 401, { ok: false });
      }
      loginPlace(req).fails.length = 0;
      if (who.role === 'demo') {
        // A fresh demo for each visitor: wiped first, and whoever was in before is signed out (or they would see
        // this visitor's chats, and this visitor theirs).
        await resetDemo(who, 'someone signed in with the demo code');
        who = signOutAll(who.id) || who;
        startBear(who);
      }
      log(`signed in: ${who.role === 'demo' ? 'the demo' : `${who.name}'s code`}`);
      return sendJSON(res, 200, { ok: true }, { 'set-cookie': cookieFor(who, isSecure(req)) });
    }
    if (!PASS) return sendJSON(res, 200, { ok: true });
    const wait = loginWait(req);
    if (wait) return sendJSON(res, 429, { ok: false, error: `Too many wrong tries. Try again in ${Math.ceil(wait / 60000)} min.` }, { 'retry-after': String(Math.ceil(wait / 1000)) });
    if (!passMatches(passphrase)) {
      loginFailed(req);
      return sendJSON(res, 401, { ok: false });
    }
    loginPlace(req).fails.length = 0;
    const secure = isSecure(req) ? '; Secure' : '';
    return sendJSON(res, 200, { ok: true }, { 'set-cookie': `${COOKIE}=${encodeURIComponent(sign(`ok:${PASS}`))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}` });
  }

  // Passkeys sign in before the login check (the rest of their routes check it themselves).
  if (p.startsWith('/api/passkeys') && !isFunnel(req)) {
    return passkeyApi(req, res, p, m, { authed: isAuthed(req), enabled: !!PASS && !codesOn() && !INSTANCE, wait: () => loginWait(req), failed: () => loginFailed(req), cookie: loginSucceeded });
  }
  // The Android share sheet posts here (the app is a share target); it needs the normal login cookie.
  if (p === '/share' && m === 'POST') return handleShareTarget(req, res, { isAuthed });

  if (p.startsWith('/api/')) {
    if (!isAuthed(req)) return sendJSON(res, 401, { error: 'locked', needsPassphrase: !!PASS });
    return api(req, res, url, p, m);
  }

  if (m === 'GET' && serveStatic(req, res, p)) return;
  sendJSON(res, 404, { error: 'not found' });
}

// Wrong passphrases or codes: 10 wrong tries in 10 minutes and that place waits 10 minutes. Through the tunnel
// the place is where Cloudflare says the request came from, so a stranger cannot lock her out; everything else
// counts together (through Tailscale every request comes from 127.0.0.1, so per address would not help).
const loginPlaces = new Map(); // place -> { fails: [times], until }
function loginPlace(req) {
  const key = isTunnel(req) ? `cf:${String(req.headers['cf-connecting-ip'] || '?').slice(0, 64)}` : 'here';
  let p = loginPlaces.get(key);
  if (!p) {
    if (loginPlaces.size > 2000) for (const [k, v] of loginPlaces) if (v.until < Date.now() && !v.fails.length) loginPlaces.delete(k);
    loginPlaces.set(key, (p = { fails: [], until: 0, key }));
  }
  return p;
}
function loginWait(req) {
  return Math.max(0, loginPlace(req).until - Date.now());
}
function loginFailed(req) {
  const p = loginPlace(req);
  const now = Date.now();
  p.fails.push(now);
  while (p.fails.length && p.fails[0] < now - 10 * 60_000) p.fails.shift();
  if (p.fails.length >= 10) {
    p.until = now + 10 * 60_000;
    p.fails.length = 0;
    log(`login locked for 10 minutes after 10 wrong tries (${p.key === 'here' ? 'here' : 'through the tunnel, from one place'})`);
  }
}

// A sign-in that worked (passkey): clears the wrong tries and returns the same cookie the passphrase gives.
function loginSucceeded(req) {
  loginPlace(req).fails.length = 0;
  return `${COOKIE}=${encodeURIComponent(sign(`ok:${PASS}`))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${isSecure(req) ? '; Secure' : ''}`;
}

async function api(req, res, url, p, m) {
  let mm;
  if (p === '/api/state' && m === 'GET') return sendJSON(res, 200, state());

  if (p === '/api/events' && m === 'GET') {
    const s = sse(res);
    appStreams.add(s);
    s.send('hello', { builds: activeBuilds() });
    res.on('close', () => appStreams.delete(s));
    return;
  }

  // Code, pictures and graphics he showed in the chat (media.js).
  if ((mm = p.match(/^\/api\/media\/(m[a-z0-9]{6,20})$/)) && m === 'GET') {
    const item = publicItem(getMedia(mm[1]));
    return item ? sendJSON(res, 200, item) : sendJSON(res, 404, { error: 'not found' });
  }
  if ((mm = p.match(/^\/api\/media\/(m[a-z0-9]{6,20})\/([^/]+)$/)) && m === 'GET') {
    const f = mediaFile(mm[1], decodeURIComponent(mm[2]));
    if (!f) return sendJSON(res, 404, { error: 'not found' });
    // Google's search suggestions under a searched answer: no scripts, and its links open in a new tab.
    if (f.mime === 'text/html' && /\/suggestions\.html$/.test(f.file) && getMedia(mm[1])?.kind === 'links') {
      return sendFile(res, f.file, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, max-age=86400', 'content-security-policy': "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; sandbox allow-popups allow-popups-to-escape-sandbox", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    }
    // An SVG is only ever shown as an image; opened on its own it still cannot run anything.
    return sendFile(res, f.file, { 'content-type': f.mime, 'cache-control': 'private, max-age=86400', 'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox", 'x-content-type-options': 'nosniff' }, req);
  }
  if (p === '/api/code/languages' && m === 'GET') return sendJSON(res, 200, { languages: codeLanguages() });

  // Opening night (server/opening.js): the show, its photos, his lines and the music, only ever from here.
  if (p === '/api/opening/show' && m === 'GET') {
    const show = openingShow();
    return show ? sendJSON(res, 200, show) : sendJSON(res, 404, { error: 'not found' });
  }
  if (p === '/api/opening/framed' && m === 'POST') {
    const s = markFramed();
    if (s) broadcast('opening', { frame: openingFrame() });
    return s ? sendJSON(res, 200, { ok: true, frame: openingFrame() }) : sendJSON(res, 404, { error: 'not found' });
  }
  if (p.startsWith('/api/opening/') && m === 'GET') {
    const f = openingFile(p.slice('/api/opening/'.length));
    if (!f) return sendJSON(res, 404, { error: 'not found' });
    return sendFile(res, f.file, { 'content-type': f.mime, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }, req);
  }

  // A kitchen timer stopped from her screen.
  // The map key, for the map page only (it is a browser key: Google's map script needs it in the page).
  if (p === '/api/maps/key' && m === 'GET') {
    if (!process.env.GOOGLE_MAPS_KEY) return sendJSON(res, 404, { error: 'No map key' });
    return sendJSON(res, 200, { key: process.env.GOOGLE_MAPS_KEY }, { 'cache-control': 'no-store' });
  }
  if (p === '/api/timers/cancel' && m === 'POST') {
    const body = await readBody(req);
    return sendJSON(res, 200, cancelTimer({ id: String(body.id || '') }));
  }

  // Documents she shares (PDF, Word, text), kept before the message that goes with them: { docs: [{ name, data }] }.
  if (p === '/api/docs' && m === 'POST') {
    const body = await readBody(req, 3 * 14 * 1024 * 1024);
    const saved = saveHerDocs(Array.isArray(body.docs) ? body.docs : []);
    if (!saved.length) return sendJSON(res, 400, { error: 'That file could not be read: PDFs, Word documents (.docx), spreadsheets (.xlsx, .csv) and text files up to 10 MB work, and recordings and videos up to 100 MB.' });
    for (const d of saved) addToProject('file', d.id);
    return sendJSON(res, 200, { docs: saved.map(({ id, name, kind }) => ({ id, name, kind })) });
  }
  // A recording or a video (or any file she shares), sent as itself rather than as text: its name in a header,
  // which a page on another site cannot send without asking first.
  if (p === '/api/docs/raw' && m === 'POST') {
    const name = (() => {
      try {
        return decodeURIComponent(String(req.headers['x-file-name'] || ''));
      } catch {
        return '';
      }
    })();
    if (!name) return sendJSON(res, 400, { error: 'no file name' });
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_AV_BYTES) return sendJSON(res, 413, { error: 'That file is too big (up to 100 MB).' });
      chunks.push(c);
    }
    const saved = saveHerFile(name, Buffer.concat(chunks));
    if (!saved) return sendJSON(res, 400, { error: 'That file could not be read: PDFs, Word documents (.docx), spreadsheets (.xlsx, .csv) and text files up to 10 MB work, and recordings and videos up to 100 MB.' });
    addToProject('file', saved.id);
    return sendJSON(res, 200, { docs: [{ id: saved.id, name: saved.name, kind: saved.kind }] });
  }

  // Her tasks (tasks.js): the Tasks panel lists them and pauses, resumes, runs or deletes them.
  if (p === '/api/tasks' && m === 'GET') return sendJSON(res, 200, { tasks: listTasks() });
  if ((mm = p.match(/^\/api\/tasks\/(k[a-z0-9]{4,24})$/)) && m === 'POST') {
    const b = await readBody(req, 8 * 1024);
    const r = changeTask({ id: mm[1], action: String(b.action || ''), ...(b.when ? { when: String(b.when) } : {}), ...(b.what ? { what: String(b.what) } : {}), ...(b.title ? { title: String(b.title) } : {}) });
    if (r.ok) broadcast('tasks', {});
    return sendJSON(res, r.ok ? 200 : 400, r);
  }

  // Her morning briefing (briefing.js).
  if (p === '/api/briefing' && m === 'GET') return sendJSON(res, 200, { briefing: briefingToday(), on: briefingOn() });
  if (p === '/api/briefing/make' && m === 'POST') {
    try {
      return sendJSON(res, 200, { briefing: await makeBriefing() });
    } catch (e) {
      return sendJSON(res, e.code === 'BUDGET' ? 402 : 500, { error: e.code === 'BUDGET' ? 'Not enough of today\'s budget left for a briefing.' : 'The briefing could not be made just now.' });
    }
  }
  if (p === '/api/briefing/seen' && m === 'POST') {
    markBriefingSeen();
    return sendJSON(res, 200, { ok: true });
  }

  // The writing they share (canvas.js).
  if (p === '/api/canvas' && m === 'GET') return sendJSON(res, 200, { canvases: listCanvases() });
  if (p === '/api/canvas' && m === 'POST') {
    const b = await readBody(req, 128 * 1024);
    return sendJSON(res, 200, publicCanvas(createCanvas({ title: String(b.title || 'Untitled'), text: String(b.text || ''), project: activeProjectId() })));
  }
  if ((mm = p.match(/^\/api\/canvas\/(c[a-z0-9]{6,20})(?:\/(ask|undo|focus|export))?$/))) {
    const [, cid, act] = mm;
    if (!getCanvas(cid)) return sendJSON(res, 404, { error: 'That writing is gone.' });
    if (!act && m === 'GET') return sendJSON(res, 200, publicCanvas(getCanvas(cid)));
    if (!act && m === 'PUT') {
      const b = await readBody(req, 128 * 1024);
      return sendJSON(res, 200, publicCanvas(saveCanvasText(cid, String(b.text ?? ''), b.title ? String(b.title) : '')));
    }
    if (!act && m === 'DELETE') return sendJSON(res, 200, { ok: deleteCanvas(cid) });
    if (act === 'undo' && m === 'POST') return sendJSON(res, 200, publicCanvas(undoCanvas(cid)));
    if (act === 'focus' && m === 'POST') {
      const b = await readBody(req, 1024);
      noteFocus(cid, { open: b.open !== false, start: Number.isInteger(b.start) ? b.start : null, end: Number.isInteger(b.end) ? b.end : null });
      return sendJSON(res, 200, { ok: true });
    }
    if (act === 'ask' && m === 'POST') {
      const b = await readBody(req, 8 * 1024);
      const r = await reviseCanvas(cid, { instruction: String(b.instruction || ''), start: Number.isInteger(b.start) ? b.start : null, end: Number.isInteger(b.end) ? b.end : null });
      return sendJSON(res, r.ok ? 200 : 400, r);
    }
    if (act === 'export' && m === 'POST') {
      const b = await readBody(req, 1024);
      const c = getCanvas(cid);
      try {
        if (b.format === 'gdoc') {
          const f = await makeGoogleDoc({ title: c.title, markdown: c.text });
          return sendJSON(res, 200, { ok: true, link: f.link });
        }
        const r = await makeDocument({ title: c.title, format: b.format === 'docx' ? 'docx' : 'pdf', content: c.text });
        if (!r.item) return sendJSON(res, 400, r);
        addMediaTurn(r.item.id, historyText(r.item), { via: 'text' });
        broadcast('media', { item: publicItem(r.item), text: historyText(r.item) });
        return sendJSON(res, 200, { ok: true, item: publicItem(r.item) });
      } catch (e) {
        log('canvas export failed', clip(e.message, 160));
        return sendJSON(res, 500, { error: e.notConnected ? 'Connect Google in Settings first.' : 'That did not work just now.' });
      }
    }
    return sendJSON(res, 405, { error: 'method' });
  }

  // Her projects (projects.js).
  if (p === '/api/projects' && m === 'GET') return sendJSON(res, 200, listProjects());
  if (p === '/api/projects' && m === 'POST') {
    const b = await readBody(req, 8 * 1024);
    const r = createProject({ name: String(b.name || ''), instructions: String(b.instructions || '') });
    if (r.ok && b.open) openProject(r.project.id);
    return sendJSON(res, r.ok ? 200 : 400, r.ok ? { ...r, ...listProjects() } : r);
  }
  if (p === '/api/projects/leave' && m === 'POST') return sendJSON(res, 200, { ...openProject(null), ...listProjects() });
  if ((mm = p.match(/^\/api\/projects\/(p[a-z0-9]{4,24})$/))) {
    if (m === 'GET') {
      const pr = getProject(mm[1]);
      return pr ? sendJSON(res, 200, pr) : sendJSON(res, 404, { error: 'That project is gone.' });
    }
    if (m === 'POST') {
      const b = await readBody(req, 8 * 1024);
      let r;
      if (b.action === 'open') r = openProject(mm[1]);
      else if (b.action === 'delete') r = { ok: deleteProject(mm[1]) };
      else r = updateProject(mm[1], { ...(b.name !== undefined ? { name: String(b.name) } : {}), ...(b.instructions !== undefined ? { instructions: String(b.instructions) } : {}) });
      return sendJSON(res, r.ok ? 200 : 400, { ...r, ...listProjects() });
    }
  }

  // His mode (modes.js) and her quiz cards (study.js).
  if (p === '/api/mode' && m === 'GET') return sendJSON(res, 200, { mode: currentMode(), modes: Object.entries(MODES).map(([id, x]) => ({ id, name: x.name })) });
  if (p === '/api/mode' && m === 'POST') {
    const b = await readBody(req, 1024);
    const r = setMode({ mode: String(b.mode || 'normal') });
    if (r.ok) broadcast('mode', { mode: currentMode() });
    return sendJSON(res, r.ok ? 200 : 400, { ...r, mode: currentMode() });
  }
  if (p === '/api/study' && m === 'GET') return sendJSON(res, 200, { decks: decks(), due: dueCount() });
  if (p === '/api/study/delete' && m === 'POST') {
    const b = await readBody(req, 1024);
    return sendJSON(res, 200, { ...deleteDeck(String(b.deck || '')), decks: decks() });
  }

  // Lists he keeps for her (lists.js): the cards read and change them.
  if (p === '/api/lists' && m === 'GET') return sendJSON(res, 200, { lists: allLists().map(publicList) });
  if ((mm = p.match(/^\/api\/lists\/(l[a-z0-9]{4,24})$/))) {
    if (m === 'GET') {
      const l = getList(mm[1]);
      return l ? sendJSON(res, 200, publicList(l)) : sendJSON(res, 404, { error: 'That list is gone.' });
    }
    if (m === 'POST') {
      const b = await readBody(req, 64 * 1024);
      const l = changeList(mm[1], { add: typeof b.add === 'string' ? b.add : '', item: typeof b.item === 'string' ? b.item : '', done: typeof b.done === 'boolean' ? b.done : undefined, remove: !!b.remove, clearDone: !!b.clearDone, rename: typeof b.rename === 'string' ? b.rename : '' });
      return l ? sendJSON(res, 200, l) : sendJSON(res, 404, { error: 'That list is gone.' });
    }
  }

  // Follow-ups she might tap under his last typed answer (suggest.js).
  if (p === '/api/chat/suggest' && m === 'POST') return sendJSON(res, 200, { chips: await suggestReplies() });
  // She opened the app, or came back to it after a while: his hello (hello.js).
  if (p === '/api/hello' && m === 'POST') {
    const b = await readBody(req, 4096);
    const doing = b.doing && typeof b.doing === 'object' ? { kind: String(b.doing.kind || ''), ago: +b.doing.ago } : null;
    const hop = b.hop && typeof b.hop === 'object' ? { fromKind: String(b.hop.fromKind || '') } : null;
    return sendJSON(res, 200, await hello({ away: Math.max(0, Math.min(90 * 86400_000, +b.away || 0)), doing, senses: typeof b.senses === 'string' ? clip(b.senses, 160) : '', hop }));
  }
  // His system: version, what's new, the status readout, the Pennyworth Protocol (system.js, protocol.js).
  if (p === '/api/system' && m === 'GET') return sendJSON(res, 200, { status: systemStatus(), changelog: changelog(), protocol: protocol() });
  // The app was opened: a piece of the Protocol may come back now.
  if (p === '/api/system/open' && m === 'POST') return sendJSON(res, 200, { status: systemStatus(), fresh: protocolCheck() });
  // Which of her screens she is using (presence.js): he hops to it.
  if (p === '/api/presence' && m === 'POST') {
    const b = await readBody(req, 1024);
    // Her phone on the home Wi-Fi (only when she linked the Wi-Fi to one of her places): which device it is.
    if (b.kind === 'phone' && !isLoopback(req) && locationStatus().wifiPlace) notePhoneOnLan(req.socket.remoteAddress).catch(() => {});
    if (b.visible !== false && b.active !== false) moments.sawHer();
    return sendJSON(res, 200, presence({ device: b.device, kind: b.kind, visible: b.visible !== false, active: b.active !== false }));
  }
  // Where she is (location.js): settings, her places, place reminders, and her phone's position while the app is open.
  if (p === '/api/location' && m === 'GET') return sendJSON(res, 200, locationStatus());
  if (p === '/api/location' && m === 'POST') {
    const b = await readBody(req, 1024);
    return sendJSON(res, 200, notePosition({ lat: b.lat, lng: b.lng, acc: b.acc }));
  }
  if (p === '/api/location/settings' && m === 'POST') {
    const b = await readBody(req, 2048);
    const st = locationSettings(b);
    // Linking the Wi-Fi from her phone at home: this is the phone to look for.
    if (st.wifiPlace && b.phone === true && !isLoopback(req)) await notePhoneOnLan(req.socket.remoteAddress).catch(() => {});
    return sendJSON(res, 200, locationStatus());
  }
  if (p === '/api/location/places' && m === 'POST') {
    const b = await readBody(req, 2048);
    const r = await addPlace({ name: b.name, address: b.address, here: !!b.here });
    return sendJSON(res, r.ok ? 200 : 400, r.ok ? locationStatus() : r);
  }
  if (p.startsWith('/api/location/places/') && m === 'DELETE') {
    const r = removePlace(decodeURIComponent(p.slice(21)));
    return sendJSON(res, r.ok ? 200 : 404, r.ok ? locationStatus() : r);
  }
  if (p.startsWith('/api/location/reminders/') && m === 'DELETE') {
    const r = cancelPlaceReminder(decodeURIComponent(p.slice(24)));
    return sendJSON(res, r.ok ? 200 : 404, r.ok ? locationStatus() : r);
  }
  // Birthdays (birthdays.js).
  if (p === '/api/birthdays' && m === 'GET') return sendJSON(res, 200, birthdayStatus());
  if (p === '/api/birthdays' && m === 'POST') return sendJSON(res, 200, birthdaySettings(await readBody(req, 1024)));
  if (p === '/api/birthdays/import' && m === 'POST') {
    try {
      const r = await importContacts();
      return sendJSON(res, r.ok ? 200 : 400, r.ok ? { ...birthdayStatus(), got: r.count } : r);
    } catch (e) {
      log('contact birthdays failed', e.status || '', clip(e.message, 120));
      return sendJSON(res, 502, { error: e.notConnected ? 'Connect Google again in Settings.' : 'Google Contacts could not be reached just now.' });
    }
  }
  // Pictures from her Google Photos (photos.js).
  if (p === '/api/photos/start' && m === 'POST') {
    const r = await startPick();
    return sendJSON(res, r.ok ? 200 : r.status || 400, r);
  }
  if (p.startsWith('/api/photos/') && (m === 'GET' || m === 'DELETE')) {
    const id = decodeURIComponent(p.slice(12));
    if (m === 'DELETE') return sendJSON(res, 200, await cancelPick(id));
    try {
      const r = await pickResult(id);
      return sendJSON(res, r.ok ? 200 : r.status || 400, r);
    } catch (e) {
      log('google photos failed', e.status || '', clip(e.message, 120));
      return sendJSON(res, 502, { error: 'Google Photos could not be reached just now.' });
    }
  }
  // A list kept in step with Google Tasks (gtasks.js).
  if (p === '/api/gtasks' && m === 'GET') {
    const st = tasksLinkStatus();
    const googleLists = st.ready ? await googleTaskLists().catch(() => []) : [];
    return sendJSON(res, 200, { ...st, lists: allLists().map((l) => ({ id: l.id, name: l.name })), googleLists });
  }
  if (p === '/api/gtasks' && m === 'POST') {
    const b = await readBody(req, 1024);
    try {
      const r = await linkTasks({ list: String(b.list || ''), googleList: String(b.google || '') });
      return sendJSON(res, r.ok ? 200 : 400, r.ok ? { ...tasksLinkStatus(), ...r } : r);
    } catch (e) {
      log('google tasks link failed', e.status || '', clip(e.message, 120));
      return sendJSON(res, 502, { error: 'Google Tasks could not be reached just now.' });
    }
  }
  if (p === '/api/gtasks' && m === 'DELETE') return sendJSON(res, 200, { ...unlinkTasks(), ...tasksLinkStatus() });
  // Setting him up, step by step (setup.js).
  if (p === '/api/setup' && m === 'GET') return sendJSON(res, 200, { steps: setupSteps(), ...setupSummary() });
  if (p === '/api/setup/skip' && m === 'POST') {
    const b = await readBody(req, 1024);
    if (!['notifications', 'google', 'places', 'wifi', 'unlock', 'backup'].includes(b.id)) return sendJSON(res, 400, { error: 'No such step.' });
    return sendJSON(res, 200, skipStep(b.id, b.skip !== false));
  }
  // A locked backup off the Mac (offsite.js).
  if (p === '/api/offsite' && m === 'GET') return sendJSON(res, 200, offsiteStatus());
  if (p === '/api/offsite' && m === 'POST') {
    const b = await readBody(req, 4096);
    const r = offsiteSettings({ ...(typeof b.passphrase === 'string' ? { passphrase: b.passphrase } : {}), ...(typeof b.drive === 'boolean' ? { drive: b.drive } : {}), ...(typeof b.folder === 'string' ? { folder: b.folder } : {}) });
    return sendJSON(res, r.ok ? 200 : 400, r);
  }
  if (p === '/api/offsite/now' && m === 'POST') {
    const r = await offsiteNow();
    return sendJSON(res, r.ok ? 200 : 400, { ...r, ...offsiteStatus(), ...(r.ok ? {} : { error: r.error || `Not saved: ${r.problem}.` }) });
  }
  // The copy her phone keeps for when the Mac is off, and what she did meanwhile (pocket.js).
  if (p === '/api/pocket' && m === 'GET') return sendJSON(res, 200, pocket());
  if (p === '/api/pocket/catch-up' && m === 'POST') {
    const b = await readBody(req, 256 * 1024);
    return sendJSON(res, 200, await catchUp(b.ops));
  }
  // The recipe card (cooking.js).
  if (p === '/api/cooking' && m === 'GET') return sendJSON(res, 200, { cooking: publicCooking() });
  if (p === '/api/cooking' && m === 'POST') {
    const b = await readBody(req, 1024);
    if (!['next', 'back', 'repeat', 'goto', 'stop'].includes(b.go)) return sendJSON(res, 400, { error: 'next, back, goto or stop' });
    const r = cookingStep({ go: b.go, n: +b.n || undefined });
    return sendJSON(res, r.ok ? 200 : 400, { ...r, cooking: publicCooking() });
  }
  // "On this day" notes (onthisday.js).
  if (p === '/api/onthisday' && m === 'GET') return sendJSON(res, 200, onThisDayStatus());
  if (p === '/api/onthisday' && m === 'POST') {
    const b = await readBody(req, 512);
    return sendJSON(res, 200, onThisDaySettings({ on: typeof b.on === 'boolean' ? b.on : undefined }));
  }
  // Noticing something in the moment while she has the app open (aware.js).
  if (p === '/api/aware' && m === 'POST') {
    const b = await readBody(req, 1024);
    const battery = b.battery && typeof b.battery === 'object' ? { level: +b.battery.level, charging: !!b.battery.charging } : null;
    return sendJSON(res, 200, await aware({ battery, sessionMs: Math.max(0, Math.min(86400_000, +b.sessionMs || 0)) }));
  }
  // Her lights (home.js).
  if (p === '/api/home' && m === 'GET') return sendJSON(res, 200, homeStatus());
  if (p === '/api/home/hue/find' && m === 'POST') return sendJSON(res, 200, await findBridges());
  if (p === '/api/home/hue/pair' && m === 'POST') return sendJSON(res, 200, await pairBridge((await readBody(req, 512)).ip));
  if (p === '/api/home/hue' && m === 'DELETE') return sendJSON(res, 200, forgetBridge());
  // Something he did on her screen has ended (a pastime, a visit to his furniture): his own life moves on.
  if (p === '/api/hisday/did' && m === 'POST') {
    const b = await readBody(req, 4096);
    const list = (Array.isArray(b.done) ? b.done : []).slice(0, 6);
    for (const d of list) didPastime(String(d?.kind || '').slice(0, 40), +d?.secs);
    return sendJSON(res, 200, { ok: true });
  }

  // Their Google account (google.js), in each person's own bear: Google sends the sign-in back to where it started
  // (oauthBase: this computer, or his address).
  if (p === '/api/google' && m === 'GET') return sendJSON(res, 200, { ...googleStatus(), here: !!oauthBase(req) });
  if (p === '/api/google/connect' && m === 'GET') {
    const base = oauthBase(req);
    if (!base) return sendJSON(res, 403, { error: 'Connect a Google account on the computer he lives on, or through his address.' });
    try {
      const url = authStart(`${base}/api/google/callback`);
      res.writeHead(302, { location: url, 'cache-control': 'no-store' });
      return res.end();
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }
  }
  if (p === '/api/google/callback' && m === 'GET') {
    let ok = false;
    // (only a sign-in this bear started itself is finished: authFinish checks its state)
    if (url.searchParams.get('code')) {
      try {
        await authFinish({ code: url.searchParams.get('code'), state: url.searchParams.get('state') });
        ok = true;
        refreshCalendar().catch(() => {});
      } catch (e) {
        log('google sign-in failed', clip(e.message, 160));
      }
    }
    res.writeHead(302, { location: `/?google=${ok ? 'connected' : 'failed'}`, 'cache-control': 'no-store' });
    return res.end();
  }
  if (p === '/api/google/disconnect' && m === 'POST') {
    const st = await disconnectGoogle();
    refreshCalendar().catch(() => {});
    return sendJSON(res, 200, st);
  }
  // Undo on a card of an event he put in her Google Calendar.
  if (p === '/api/google/calendar/undo' && m === 'POST') {
    const b = await readBody(req, 8 * 1024);
    const it = getMedia(String(b.id || ''));
    const added = it?.kind === 'event' && it.card?.added;
    if (!added?.id || added.undone) return sendJSON(res, 400, { error: 'Nothing to undo.' });
    try {
      await deleteCalendarEvent(added.id);
    } catch (e) {
      if (e.status !== 404 && e.status !== 410) return sendJSON(res, 502, { error: 'Google Calendar could not be reached; try again.' });
    }
    it.card.added = { ...added, undone: true };
    it.line = String(it.line || '').replace('An event he put in her Google Calendar', 'An event he put in her Google Calendar (she took it out again)');
    updateMedia(it);
    refreshCalendar().catch(() => {});
    return sendJSON(res, 200, publicItem(it));
  }

  if (p === '/api/chat' && m === 'POST') {
    const body = await readBody(req);
    const s = sse(res);
    let text = clip(body.text, MAX_TYPED);
    let docIds = Array.isArray(body.docs) ? body.docs.map(String).slice(0, 3) : undefined;
    let picIds;
    // Try again / Edit: her last typed message (and his answer) come out of the conversation and are asked again,
    // with the pictures and documents it had.
    if (body.redo === 'retry' || body.redo === 'edit') {
      const was = takeLastTyped({ since: chatSince() });
      if (!was) {
        s.send('error', { kind: 'redo', message: 'There is no typed message to ask again.' });
        return s.end();
      }
      const media = Array.isArray(was.media) ? was.media : [];
      // (a small sign that his last reply missed: he notices when it keeps happening; selfwork.js)
      noteFriction(body.redo, { text: herWords(was) });
      if (body.redo === 'retry') text = herWords(was);
      picIds = media.filter((id) => getMedia(id)?.kind === 'photo');
      docIds = [...media.filter((id) => getMedia(id)?.kind === 'doc'), ...(docIds || [])].slice(0, 3);
    }
    if (!body.redo) noteFriction('said', { text });
    const t0 = Date.now();
    let first = 0;
    try {
      await textTurn({
        text,
        image: body.image,
        images: Array.isArray(body.images) ? body.images.slice(0, 6) : undefined,
        picIds,
        docIds,
        senses: typeof body.senses === 'string' ? clip(body.senses, 160) : '',
        doing: body.doing && typeof body.doing === 'object' ? { kind: String(body.doing.kind || ''), ago: +body.doing.ago } : null,
        onDelta: (t) => ((first ||= Date.now() - t0), s.send('delta', { text: t })),
        fx: (e) => s.send('fx', e),
      });
      s.send('done', {});
      // A plain message (no pictures or documents) that waited more than 10 s for his first words.
      if (first > 10_000 && !body.image && !body.images?.length && !picIds?.length && !docIds?.length) noteFriction('slow', { ms: first });
    } catch (e) {
      const kind = describeError(e);
      s.send('error', { kind, message: clip(e.message, 200) });
      if (kind === 'error' && !e.cancelled) noteFriction('failed', { text: clip(e.message, 160) });
    }
    // Every typed turn counts, so a week from now he can tell whether a change made something happen less often.
    noteTurn(first, !body.image && !body.images?.length && !picIds?.length && !docIds?.length);
    return s.end();
  }

  // His words as sound while they are being made (typed chat): raw 16-bit PCM, its rate in x-audio-rate. A long
  // line is said in pieces the speech service takes in one go (speech-pieces.js), one after another in the same
  // stream with a brief breath pause between them: never cut off at a length.
  if (p === '/api/tts/stream' && m === 'POST') {
    const body = await readBody(req);
    const ctl = new AbortController();
    res.on('close', () => !res.writableEnded && ctl.abort());
    const pieces = speechPieces(clip(body.text, 6000), SPEECH_PIECE);
    let i = 0;
    let streamRate = 0;
    try {
      for (; i < pieces.length && !ctl.signal.aborted; i++) {
        let gapPending = i > 0 && streamRate > 0;
        await speakStream(pieces[i], {
          voice: body.voice,
          tone: body.tone,
          her: body.her,
          signal: ctl.signal,
          onStart: (rate) => {
            streamRate = rate;
            if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-audio-rate': String(rate), 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
          },
          onChunk: (b) => {
            if (res.writableEnded) return;
            if (gapPending) {
              gapPending = false;
              res.write(Buffer.alloc(Math.round(streamRate * 0.2) * 2));
            }
            res.write(b);
          },
        });
      }
      return res.end();
    } catch (e) {
      if (!ctl.signal.aborted) log('speech stopped', `piece ${i + 1} of ${pieces.length}`, res.headersSent ? 'part way through' : 'before it began', clip(describeError(e), 120));
      if (res.headersSent) return res.end();
      return sendJSON(res, e.code === 'BUDGET' ? 429 : 502, { error: describeError(e) });
    }
  }

  if (p === '/api/tts' && m === 'POST') {
    const body = await readBody(req);
    try {
      const how = { voice: body.voice, tone: body.tone, her: body.her };
      const pieces = speechPieces(clip(body.text, 6000), SPEECH_PIECE);
      if (pieces.length <= 1) return sendJSON(res, 200, await speak(pieces[0] || '', how));
      // several pieces: one recording with a brief breath pause between pieces (16-bit WAV at the same rate)
      const parts = [];
      let rate = 24000;
      for (let i = 0; i < pieces.length; i++) {
        const w = Buffer.from((await speak(pieces[i], how)).data, 'base64');
        rate = w.readUInt32LE(24);
        if (i > 0) parts.push(Buffer.alloc(Math.round(rate * 0.2) * 2));
        parts.push(w.subarray(44));
      }
      return sendJSON(res, 200, { mime: 'audio/wav', data: pcmToWav(Buffer.concat(parts), rate).toString('base64') });
    } catch (e) {
      log('speech failed', clip(describeError(e), 120));
      return sendJSON(res, e.code === 'BUDGET' ? 429 : 502, { error: describeError(e) });
    }
  }

  if (p === '/api/build' && m === 'POST') {
    const body = await readBody(req);
    try {
      const r = startBuild({ request: body.request, kind: body.kind, nameHint: body.name_hint, skillId: body.skill_id });
      ideaAccepted(body);
      return sendJSON(res, 200, r);
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }
  }
  if (p === '/api/builds' && m === 'GET') return sendJSON(res, 200, { active: activeBuilds(), recent: recentBuilds() });
  if ((mm = p.match(/^\/api\/builds\/(b[a-z0-9]+)$/)) && m === 'GET') {
    const snap = buildSnapshot(mm[1]);
    return snap ? sendJSON(res, 200, snap) : sendJSON(res, 404, { error: 'no such build' });
  }

  if ((mm = p.match(/^\/api\/skills\/([a-z0-9-]+)\/([a-z]+)$/)) && m === 'POST') {
    const [, sid, action] = mm;
    const s = skills.getSkill(sid);
    if (!s) return sendJSON(res, 404, { error: 'no such skill' });
    const body = await readBody(req);
    try {
      switch (action) {
        case 'approve': {
          const n = body.version ?? s.pending;
          const out = skills.approve(sid, n);
          recordSkillTaste('kept', s, n);
          return sendJSON(res, 200, skills.publicSkill(out));
        }
        case 'reject': {
          const n = body.version ?? s.pending;
          const out = skills.reject(sid, n);
          recordSkillTaste('not-kept', s, n, { reason: typeof body.reason === 'string' ? body.reason : undefined });
          return sendJSON(res, 200, skills.publicSkill(out));
        }
        case 'rollback':
          return sendJSON(res, 200, skills.publicSkill(skills.rollback(sid, body.version)));
        case 'remove':
          return sendJSON(res, 200, { ok: skills.removeSkill(sid) });
        case 'revise': {
          const r = startBuild({ request: body.request, skillId: sid });
          if (!ideaAccepted(body, s)) recordSkillTaste('change', s, s.live || s.pending, { text: body.request });
          return sendJSON(res, 200, r);
        }
        case 'usage': {
          // Time she spent in an app, sent by the app when she closes it.
          const ms = +body.ms;
          if (!Number.isFinite(ms) || ms < 0) return sendJSON(res, 400, { error: 'ms must be a number of milliseconds' });
          recordTaste('usage', { skill: s.id, name: s.name, kind: s.kind, ms });
          return sendJSON(res, 200, { ok: true });
        }
        case 'used':
          skills.markUsed(sid);
          return sendJSON(res, 200, { ok: true });
        case 'report':
          return sendJSON(res, 200, reportError(sid, body.version, body.message, 'app'));
        case 'storage': {
          const store = skills.getStorage(sid);
          const key = String(body.key ?? '');
          if (body.op === 'all') return sendJSON(res, 200, { value: store });
          if (body.op === 'get') return sendJSON(res, 200, { value: key in store ? store[key] : body.fallback ?? null });
          if (body.op === 'set') store[key] = body.value;
          else if (body.op === 'remove') delete store[key];
          else return sendJSON(res, 400, { error: 'bad op' });
          skills.setStorage(sid, store);
          return sendJSON(res, 200, { ok: true });
        }
        case 'tool': {
          const n = s.live || s.pending;
          if (!skills.readFiles(sid, n)['tools.js']) return sendJSON(res, 400, { error: 'This skill has no abilities' });
          // The shared runner: approved-site lookups and other skills' abilities work here too; it saves storage.
          const r = await runAbility(sid, String(body.name), body.input || {}, { version: n });
          return sendJSON(res, 200, r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error, ...(r.needsApproval ? { needsApproval: r.needsApproval } : {}) });
        }
        case 'ask': {
          const text = await quickText({
            kind: 'ask',
            prompt: clip(body.prompt, 6000),
            system: clip(body.system, 2000) || `You help power a small app called "${s.name}" that ${config().bearName} the teddy bear made for ${config().herName}. Be warm, concise and kind. Plain text only.`,
            maxOutputTokens: 1200,
          });
          return sendJSON(res, 200, { text });
        }
        default:
          return sendJSON(res, 404, { error: 'unknown action' });
      }
    } catch (e) {
      return sendJSON(res, e.code === 'BUDGET' ? 429 : 400, { error: e.code === 'BUDGET' ? 'budget' : e.message });
    }
  }
  if ((mm = p.match(/^\/api\/skills\/([a-z0-9-]+)$/)) && m === 'GET') {
    const s = skills.getSkill(mm[1]);
    if (!s) return sendJSON(res, 404, { error: 'no such skill' });
    const n = +(url.searchParams.get('v') || s.live || s.pending || s.versions.at(-1)?.n);
    return sendJSON(res, 200, { skill: skills.publicSkill(s), version: n, files: skills.readFiles(s.id, n), manifest: skills.manifestOf(s.id, n) });
  }

  if (p === '/api/memory' && m === 'GET') return sendJSON(res, 200, { facts: publicFacts(), diary: diary().slice(-60), history: history().slice(-80) });
  if (p === '/api/history' && m === 'GET') {
    // one chat: the current one (the default) or an earlier one by id; a search looks through all of them
    const range = chatRange(url.searchParams.get('chat') || 'current');
    if (!range) return sendJSON(res, 404, { error: 'There is no such chat.' });
    return sendJSON(res, 200, { ...historyPage({ before: url.searchParams.get('before'), limit: url.searchParams.get('limit'), q: url.searchParams.get('q'), from: range.from, to: range.to }), chat: range });
  }
  if (p === '/api/chats' && m === 'GET') {
    nameWaitingChats().catch(() => {}); // any chat not named yet (the model was busy or offline then)
    return sendJSON(res, 200, listChats());
  }
  if (p === '/api/chats/new' && m === 'POST') return sendJSON(res, 200, newChat());
  if ((mm = p.match(/^\/api\/memory\/(m[a-z0-9]+)$/)) && m === 'DELETE') return sendJSON(res, 200, forget({ fact_id: mm[1] }));
  if ((mm = p.match(/^\/api\/memory\/(m[a-z0-9]+)\/pin$/)) && m === 'POST') {
    const body = await readBody(req);
    return sendJSON(res, 200, { ok: setPinned(mm[1], body.pinned) });
  }

  if (p === '/api/config' && m === 'POST') {
    const body = (await readBody(req)) || {};
    const before = config();
    if (typeof body.timezone === 'string' && body.timezone.trim() && !validTimezone(body.timezone)) {
      return sendJSON(res, 400, { error: "I don't know that timezone. Try one like America/Chicago." });
    }
    // A typed place is looked up first; if it can't be found nothing else is changed either.
    if (typeof body.locationQuery === 'string') {
      const r = await setPlace(body.locationQuery);
      if (!r.ok) return sendJSON(res, r.status, { error: r.error });
    }
    try {
      updateConfig(body);
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }
    const after = config();
    if (after.units !== before.units) await Promise.race([refreshWeather(), new Promise((r) => setTimeout(r, 4000))]);
    if (after.keepAwake !== before.keepAwake) applyKeepAwake();
    return sendJSON(res, 200, state());
  }
  if (p === '/api/usage' && m === 'GET') return sendJSON(res, 200, { today: spendToday(), days: usageHistory() });

  // things he says on his own
  if (p === '/api/inbox' && m === 'GET') return sendJSON(res, 200, { items: moments.inbox().slice(-30), upcoming: moments.upcomingMoments().slice(0, 30) });
  if (p === '/api/inbox/seen' && m === 'POST') return sendJSON(res, 200, moments.markSeen((await readBody(req)).ids || 'all'));
  if ((mm = p.match(/^\/api\/inbox\/(n[a-z0-9]+)\/decline$/)) && m === 'POST') {
    const it = moments.declineNotice(mm[1]);
    if (!it) return sendJSON(res, 404, { error: 'no such notice' });
    if (it.action?.type === 'suggest') recordTaste('idea-declined', { idea: it.text, skill: it.action.skillId || undefined });
    if (it.action?.offerKey) recordAnswer(it.action.offerKey, false, { text: it.text });
    return sendJSON(res, 200, { ok: true });
  }
  if ((mm = p.match(/^\/api\/moments\/(t[a-z0-9]+)$/)) && m === 'DELETE') return sendJSON(res, 200, moments.cancelMoment(mm[1]));
  if (p === '/api/push/subscribe' && m === 'POST') {
    const body = await readBody(req);
    try {
      return sendJSON(res, 200, moments.addPushSubscription(body.subscription, body.label));
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }
  }
  if (p === '/api/push/unsubscribe' && m === 'POST') return sendJSON(res, 200, moments.removePushSubscription((await readBody(req)).endpoint));
  if (p === '/api/push/test' && m === 'POST') {
    await moments.deliver({ kind: 'test', text: `Hi ${config().herName}! This is how I'll tap you on the shoulder when I have something to tell you.` });
    return sendJSON(res, 200, { ok: true });
  }

  // wardrobe and room
  if (p === '/api/wardrobe' && m === 'GET') return sendJSON(res, 200, publicWardrobe());
  if (p === '/api/wardrobe/wear' && m === 'POST') {
    const { id } = await readBody(req);
    const r = wear(id);
    if (r.ok && id && id !== 'none') recordTaste('outfit-worn', { outfit: r.wearing });
    return sendJSON(res, 200, r);
  }
  if (p === '/api/wardrobe/design' && m === 'POST') {
    const { idea } = await readBody(req);
    if (!String(idea || '').trim()) return sendJSON(res, 400, { error: 'What should I make?' });
    recordTaste('outfit-asked', { idea });
    designOutfit({ idea, by: 'her' })
      .then((item) => moments.deliver({ kind: 'outfit', text: item.say || `Ta-da! My new ${item.name}.` }))
      .catch((e) => log('outfit design failed', e.message));
    return sendJSON(res, 200, { ok: true, started: true });
  }
  if ((mm = p.match(/^\/api\/wardrobe\/(w[a-z0-9]+|none)\.png$/)) && m === 'GET') {
    const f = thumbPath(mm[1]);
    if (!f) return sendJSON(res, 404, { error: 'not found' });
    return sendFile(res, f, { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' });
  }
  if (p === '/api/room' && m === 'GET') return sendJSON(res, 200, { ...room(), season: season(), milestones: reachedMilestones(), openingFrame: openingFrame() });
  if (p === '/api/decor' && m === 'GET') return sendJSON(res, 200, decorState());
  if (p === '/api/decor' && m === 'POST') {
    const r = setDecor(await readBody(req), { by: 'her' });
    return r.ok ? sendJSON(res, 200, { ok: true, current: r.decor, changed: r.changed }) : sendJSON(res, r.status, { error: r.error, unlock: r.unlock });
  }
  // back to the room before the last change
  if (p === '/api/decor/undo' && m === 'POST') {
    const r = undoDecor({ by: 'her' });
    return r.ok ? sendJSON(res, 200, { ok: true, current: r.decor, changed: r.changed }) : sendJSON(res, 409, { error: r.error });
  }
  // a picture he painted for his room (wallpaper, a floor, a rug, a curtain print): never changes once made
  const dp = /^\/api\/decor\/pic\/([a-z0-9]{1,24})$/.exec(p);
  if (dp && m === 'GET') {
    const f = pictureFile(dp[1]);
    if (!f) return sendJSON(res, 404, { error: 'not found' });
    return sendFile(res, f.file, { 'content-type': f.mime, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' }, req);
  }

  // what he has learned about her taste
  if (p === '/api/taste' && m === 'GET') return sendJSON(res, 200, { notes: tasteNotes() });
  if (p === '/api/taste' && m === 'POST') {
    const r = addTasteNote((await readBody(req)).text);
    return r.ok ? sendJSON(res, 200, { note: r.note, notes: tasteNotes() }) : sendJSON(res, r.status, { error: r.error });
  }
  if ((mm = p.match(/^\/api\/taste\/(k[a-z0-9]+)$/)) && m === 'DELETE') {
    const r = deleteTasteNote(mm[1]);
    return r.ok ? sendJSON(res, 200, { notes: tasteNotes() }) : sendJSON(res, r.status, { error: r.error });
  }

  if (p === '/api/doctor' && m === 'GET') return sendJSON(res, 200, doctorStatus());
  // her calendar (the address itself never comes back, only a masked version) and things she shared
  if (p === '/api/calendar' && m === 'GET') return sendJSON(res, 200, calendarStatus());
  if (p === '/api/calendar' && m === 'POST') {
    const r = await setCalendarSettings((await readBody(req)) || {});
    return r.ok ? sendJSON(res, 200, r) : sendJSON(res, r.status || 400, { error: r.error });
  }
  if (p.startsWith('/api/shared') && (await sharedApi(req, res, p, m))) return;
  if (p.startsWith('/api/mind') && (await mindApi(req, res, p, m))) return;
  if (p === '/api/backup' && m === 'POST') return sendJSON(res, 200, await backupNow());

  return sendJSON(res, 404, { error: 'not found' });
}

// A build she started from one of his idea notices (by the notice id the app sends, or the same request text).
function ideaAccepted(body, s) {
  const it = moments.acceptIdea({ noticeId: typeof body.notice === 'string' ? body.notice : null, request: String(body.request || '').trim() });
  if (it) recordTaste('idea-accepted', { idea: it.text, skill: s?.id, name: s?.name });
  if (it?.action?.offerKey) recordAnswer(it.action.offerKey, true);
  return !!it;
}

function handler(req, res) {
  route(req, res).catch((e) => {
    log('request failed', req.method, req.url, e.message);
    if (!res.headersSent) sendJSON(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong' });
    else res.end();
  });
}
const server = http.createServer(handler);
server.requestTimeout = 0; // chat and event streams stay open
// ---------- her phone on the home Wi-Fi ----------
function tlsReady() {
  return fs.existsSync(path.join(TLS_DIR, 'server.key')) && fs.existsSync(path.join(TLS_DIR, 'server.crt')) && fs.existsSync(path.join(TLS_DIR, 'ca.crt'));
}
function lanIPs() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))
    .map((i) => i.address);
}
function lanUrls() {
  const host = readJSON(path.join(TLS_DIR, 'names.json'), {}).mdns;
  return [...(host ? [`https://${host}:${LAN_PORT}`] : []), ...lanIPs().map((ip) => `https://${ip}:${LAN_PORT}`)];
}

const servers = [server];
if (LAN) {
  if (!PASS) log('BEAR_LAN is on but BEAR_PASSPHRASE is not set, so nothing but this computer could log in. Phone access is off.');
  else if (!tlsReady()) log('BEAR_LAN is on but there is no certificate yet. Run: npm run phone-setup');
  else {
    const secure = https.createServer(
      { key: fs.readFileSync(path.join(TLS_DIR, 'server.key')), cert: fs.readFileSync(path.join(TLS_DIR, 'server.crt')) },
      (req, res) => {
        res.setHeader('strict-transport-security', 'max-age=31536000');
        handler(req, res);
      },
    );
    secure.requestTimeout = 0;
    secure.listen(LAN_PORT, '0.0.0.0', () => log(`On the home Wi-Fi: ${lanUrls().join('  or  ')}`));
    servers.push(secure);

    // Plain HTTP, setup only: the certificate (public, nothing secret) and how to install it.
    const setup = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/ca.crt') return sendFile(res, path.join(TLS_DIR, 'ca.crt'), { 'content-type': 'application/x-x509-ca-cert', 'content-disposition': 'attachment; filename="Ignacious-home.crt"' });
      if (u.pathname === '/setup' || u.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(setupPage());
      }
      res.writeHead(404);
      res.end();
    });
    setup.listen(SETUP_PORT, '0.0.0.0', () => log(`Phone setup page: ${lanIPs().map((ip) => `http://${ip}:${SETUP_PORT}/setup`).join('  or  ')}`));
  }
}

function setupPage() {
  const c = config();
  const urls = lanUrls();
  const e = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Set up ${e(c.bearName)}</title>
<style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#fbf1e3;color:#3a2418;margin:0;padding:22px;max-width:640px}h1{font-size:26px;margin:.2em 0}h2{font-size:18px;margin:1.4em 0 .3em}ol{padding-left:1.2em}li{margin:.35em 0}a.btn{display:inline-block;background:#f2b544;color:#3a2418;font-weight:700;padding:12px 18px;border-radius:14px;text-decoration:none;margin:6px 0}code{background:#f3e2c7;padding:2px 6px;border-radius:6px;word-break:break-all}.note{background:#fff8ec;border-radius:14px;padding:12px 14px;font-size:15px}</style></head><body>
<h1>Let's bring ${e(c.bearName.split(/\s+/)[0])} to your phone</h1>
<p>Two minutes, once. Your phone needs to trust the little home certificate so the microphone works.</p>
<p><a class="btn" href="/ca.crt">1. Download the home certificate</a></p>
<h2>Android (Pixel)</h2>
<ol><li>Open <b>Settings → Security &amp; privacy → More security &amp; privacy → Encryption &amp; credentials → Install a certificate → CA certificate</b> (or search Settings for “CA certificate”).</li><li>Tap <b>Install anyway</b> and pick <b>Ignacious-home.crt</b> from Downloads.</li></ol>
<h2>iPhone</h2>
<ol><li>After downloading, open <b>Settings</b> and tap <b>Profile Downloaded</b>, then <b>Install</b>.</li><li>Then <b>Settings → General → About → Certificate Trust Settings</b> and switch on <b>Ignacious home</b>.</li></ol>
<h2>2. Open the bear</h2>
${urls.map((u) => `<p><a class="btn" href="${e(u)}">${e(u)}</a></p>`).join('')}
<p>Then use <b>Add to Home screen</b> (Chrome menu ⋮, or Safari's Share button) so it opens like an app and can send you notifications.</p>
<p class="note">This certificate only works for this computer on your home network (it is limited to .local names and home network addresses), so it can't be used to impersonate or listen in on any other website.</p>
</body></html>`;
}

// ---------- anywhere: the Cloudflare tunnel (tunnel.js, `npm run tunnel`) ----------
// Its own port, on this computer only: cloudflared relays the public address here. Nothing gets past it without a
// code fit for the internet, and Cloudflare Access's signed sign-in first when Access is on.
if (publicHost() && !INSTANCE) {
  if (!PASS && !codesOn()) log('BEAR_PUBLIC_HOST is set but there is no code (npm run code), so nothing could log in from there. The tunnel port stays closed.');
  else {
    if (!accessOn() && !strongPass()) log('Anywhere: without Cloudflare Access the address needs a code made for the internet (npm run code, then restart). Until then it opens nothing.');
    const tunnel = http.createServer(async (req, res) => {
      // One address: www. sends everyone on to the bare one, so the code's cookie and the way back from Google's
      // sign-in are always in the same place.
      if (String(req.headers.host || '').toLowerCase().split(':')[0] === `www.${publicHost()}`) {
        res.writeHead(308, { location: `https://${publicHost()}${req.url}`, 'cache-control': 'no-store' });
        return res.end();
      }
      if (accessOn()) {
        let a = accessCheck(req);
        if (!a.ok && a.why === 'unknown key') {
          await refreshKeys();
          a = accessCheck(req);
        }
        if (!a.ok) {
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
          return res.end('This address opens only after signing in with Cloudflare Access.');
        }
      } else if (!strongPass()) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        return res.end('This address is not open yet.');
      }
      // (without Access: his page and its files for anyone, as on the home Wi-Fi; everything of his only with her code)
      res.setHeader('strict-transport-security', 'max-age=31536000');
      handler(req, res);
    });
    tunnel.requestTimeout = 0;
    tunnel.listen(TUNNEL_PORT, '127.0.0.1', () => log(`Anywhere: https://${publicHost()} (through the Cloudflare tunnel to port ${TUNNEL_PORT}; signing in: ${accessOn() ? 'Cloudflare Access, then a code' : 'a code'})`));
    servers.push(tunnel);
    startTunnelWatch();
  }
}

attachLive(servers, {
  isAuthed,
  // (voice chat for someone with a bear of their own, or the demo: their bear)
  route: (req, socket, head) => {
    if (INSTANCE || isFunnel(req) || !codesOn()) return false;
    if (isTunnel(req) && accessOn() && !accessCheck(req).ok) return false;
    const who = personOf(req);
    if (!who || who.role === 'original') return false;
    proxyUpgrade(who, req, socket, head, { ip: clientIp(req), secure: isSecure(req), here: isLocal(req), viaAddress: isTunnel(req) });
    return true;
  },
});

server.listen(PORT, HOST, () => {
  const c = config();
  log(`${c.bearName} is awake at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  // Which programming languages he can run (checked in the background; a few seconds).
  detectLanguages().then((l) => log(`code runner: ${l.length} languages (${l.map((x) => x.id).join(', ')})`)).catch(() => {});
  if (INSTANCE) {
    log(`${DEMO ? 'the public demo' : "someone's own bear"} (${process.env.BEAR_INSTANCE}): answers only through the original bear's process`);
    // (tells the original bear it really listens here; and stops if the original bear is gone)
    process.send?.({ awake: PORT });
    process.on('disconnect', () => process.kill(process.pid, 'SIGTERM'));
  } else if (codesOn()) {
    log(`codes: ${codePeople().length} (${codePeople().map((x) => (x.role === 'demo' ? 'the demo' : x.role === 'original' ? `${x.name}, the original` : x.name)).join('; ')})`);
    syncBears(codePeople());
    watchDemo(codePeople);
  } else if (!PASS) log('No BEAR_PASSPHRASE set: only this computer can use the bear.');
  if (!chromePath()) log('Chrome not found: skills cannot be tested until CHROME_PATH is set.');
  applyKeepAwake();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log('shutting down');
    stopBears();
    stopKeepAwake();
    await closeBrowser();
    process.exit(0);
  });
}
