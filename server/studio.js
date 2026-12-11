// Songs and short videos he makes for her, with Google's music model (Lyria) and video model (Gemini Omni
// Flash). Both take a while (up to a couple of minutes), so they are made in the background: he tells her it is
// on its way, and it appears in the chat (or as a notification) when it is ready, like a report. Both cost real
// money (a song 4 to 8 cents, a video about 7 cents a second), so each has a daily count and the daily budget
// applies. Nothing is kept by Google (store: false); the song or video is saved with her other media.
import fs from 'node:fs';
import { ai, assertBudget, recordUsd } from './gemini.js';
import { config } from './config.js';
import { saveMedia, getMedia, mediaFile, publicItem, historyText } from './media.js';
import { addMediaTurn, recentTurns } from './memory.js';
import { channels, deliver } from './moments.js';
import { dataPath, readJSON, writeJSON, clip, log, today } from './util.js';

const FILE = () => dataPath('studio.json');
const conf = () => {
  const c = config();
  return {
    song: c.models.song || 'lyria-3.5',
    songClip: c.models.songClip || 'lyria-3-clip-preview',
    video: c.models.video || 'gemini-omni-1.2-flash',
    songsPerDay: Math.max(0, Math.min(20, +(c.budget.songsPerDay ?? 5))),
    videosPerDay: Math.max(0, Math.min(10, +(c.budget.videosPerDay ?? 2))),
  };
};
// Google's prices (Dec 2026): a full song 8 cents, a 30-second clip 4; video by the second at its resolution.
export const PRICES = { song: 0.08, clip: 0.04, videoPerSec: { '360p': 0.023, '720p': 0.07 } };

function counts() {
  const d = readJSON(FILE(), {});
  return d.day === today(config().timezone) ? d : { day: today(config().timezone), songs: 0, videos: 0 };
}
function bump(kind) {
  const d = counts();
  d[kind] = (d[kind] || 0) + 1;
  writeJSON(FILE(), d);
}

// For tests: the model call can be swapped.
export const studioHooks = { create: (req) => ai.interactions.create(req), fetch: (...a) => fetch(...a), done: null };
const running = new Set();

// The finished thing: in the conversation, on her screen, and a note (out loud if they are talking).
function finish(item, { via, said, voiceNote }) {
  const text = historyText(item);
  addMediaTurn(item.id, text, { via });
  channels().broadcast('media', { item: publicItem(item), text });
  studioHooks.done?.(item);
  return deliver({ kind: 'note', text: said, action: { type: 'open_media', id: item.id }, voiceNote });
}
function failed(what, e, via) {
  log(`${what} failed`, e?.status || '', clip(e?.message || String(e), 200));
  studioHooks.done?.(null, e);
  const blocked = /safety|blocked|policy|prohibited|copyright|artist/i.test(e?.message || '');
  return deliver({ kind: 'note', text: blocked ? `I tried to make your ${what}, but it was turned down: it may have asked for something that isn't allowed (a real artist's voice, someone else's lyrics or a real person). Shall I try it a little differently?` : `I tried to make your ${what}, but it didn't work just now. Shall I try again in a bit?` });
}

// Base64 media out of an interaction: inline, or (a big video) a file address on Google's API to fetch.
async function mediaOf(out) {
  if (out?.data) return Buffer.from(out.data, 'base64');
  if (out?.uri) {
    const u = new URL(out.uri);
    // The key only ever goes to Google's own API.
    if (u.protocol !== 'https:' || !/(^|\.)googleapis\.com$/.test(u.hostname)) throw new Error('unexpected media address');
    const r = await studioHooks.fetch(u.href, { headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '' }, signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`media download HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  return null;
}

// ---------- songs ----------
export function makeSong({ title = '', music = '', lyrics = '', instrumental = false, length = 'full' } = {}, { via = 'text' } = {}) {
  const k = conf();
  const full = length !== 'short';
  const usd = full ? PRICES.song : PRICES.clip;
  music = clip(String(music || '').trim(), 600);
  lyrics = clip(String(lyrics || '').trim(), 3000);
  title = clip(String(title || '').trim(), 80) || 'A song for you';
  if (!music) return { ok: false, error: 'Describe the music: genre, mood, tempo, instruments and voice.' };
  if (counts().songs >= k.songsPerDay) return { ok: false, error: `You have made ${k.songsPerDay} songs today, the daily limit. Offer one tomorrow.` };
  if (running.size >= 2) return { ok: false, error: 'You are already making two things; wait for those.' };
  try {
    assertBudget(usd + 0.05);
  } catch {
    return { ok: false, error: 'There is not enough of the daily budget left for a song today.' };
  }
  bump('songs');
  const input = [
    music,
    full ? 'A complete song of about two minutes, with an intro, verses, a chorus and an ending.' : '',
    instrumental ? 'Instrumental only, no vocals.' : lyrics ? `Lyrics:\n${lyrics}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const job = { kind: 'song' };
  running.add(job);
  const t0 = Date.now();
  studioHooks
    .create({ model: full ? k.song : k.songClip, input, store: false })
    .then(async (r) => {
      const buf = await mediaOf(r.output_audio);
      if (!buf?.length) throw new Error('no song came back');
      recordUsd('song', usd);
      const mime = /wav/.test(r.output_audio?.mime_type || '') ? 'audio/wav' : 'audio/mpeg';
      const sung = clip(String(r.output_text || '').trim(), 4000);
      const item = saveMedia(
        { kind: 'song', title, card: { title, music, lyrics: sung || (instrumental ? '' : lyrics), instrumental: !!instrumental }, line: `[A song he made for her: "${title}" (${music})${!instrumental && (sung || lyrics) ? `; lyrics: ${clip((sung || lyrics).replace(/\s+/g, ' '), 600)}` : ''}]` },
        [{ name: mime === 'audio/wav' ? 'song.wav' : 'song.mp3', mime, buf }],
      );
      log('song made', `${Math.round((Date.now() - t0) / 1000)}s`, `${Math.round(buf.length / 1024)} KB`);
      return finish(item, { via, said: `Your song is ready: "${title}". I hope you like it!`, voiceNote: 'It is on her screen with a play button. Tell her in a sentence, a little shy and excited, and let her listen.' });
    })
    .catch((e) => failed('song', e, via))
    .finally(() => running.delete(job));
  return { ok: true, started: true, note: 'Started: it takes a minute or two. Tell her in a few words that you are making it and it will pop up when it is ready; keep chatting meanwhile. Do not sing or read the lyrics now.' };
}

// ---------- videos ----------
// The picture to bring to life: the newest one she shared or he drew in the last little while.
function latestPicture() {
  for (const t of recentTurns(16).reverse()) {
    const ids = Array.isArray(t.media) ? [...t.media].reverse() : typeof t.media === 'string' ? [t.media] : [];
    for (const id of ids) {
      const it = getMedia(id);
      if (!it || (it.kind !== 'photo' && it.kind !== 'picture')) continue;
      const f = it.files?.find((x) => /^image\//.test(x.mime));
      const m = f && mediaFile(id, f.name);
      if (m) return { data: fs.readFileSync(m.file).toString('base64'), mime: f.mime };
    }
  }
  return null;
}

export function makeVideo({ prompt = '', seconds = 6, shape = 'tall', from_picture = false, title = '' } = {}, { via = 'text' } = {}) {
  const k = conf();
  prompt = clip(String(prompt || '').trim(), 1500);
  if (!prompt) return { ok: false, error: 'Describe the video: the scene, what happens, the camera, the style and the sound.' };
  const secs = Math.max(3, Math.min(10, Math.round(+seconds || 6)));
  const resolution = config().budget.videoResolution === '360p' ? '360p' : '720p';
  const usd = secs * PRICES.videoPerSec[resolution];
  if (counts().videos >= k.videosPerDay) return { ok: false, error: `You have made ${k.videosPerDay} videos today, the daily limit (they are expensive). Offer one tomorrow.` };
  if (running.size >= 2) return { ok: false, error: 'You are already making two things; wait for those.' };
  try {
    assertBudget(usd + 0.05);
  } catch {
    return { ok: false, error: 'There is not enough of the daily budget left for a video today.' };
  }
  const pic = from_picture ? latestPicture() : null;
  if (from_picture && !pic) return { ok: false, error: 'There is no recent picture to bring to life. Ask her to share one, or draw one first.' };
  bump('videos');
  title = clip(String(title || '').trim(), 80) || clip(prompt.split(/[.!?\n]/)[0], 60);
  const input = pic ? [{ type: 'image', data: pic.data, mime_type: pic.mime }, { type: 'text', text: prompt }] : prompt;
  const job = { kind: 'video' };
  running.add(job);
  const t0 = Date.now();
  studioHooks
    .create({ model: k.video, input, store: false, response_format: { type: 'video', duration: `${secs}s`, aspect_ratio: shape === 'wide' ? '16:9' : '9:16', resolution } })
    .then(async (r) => {
      const buf = await mediaOf(r.output_video);
      if (!buf?.length) throw new Error('no video came back');
      recordUsd('video', usd);
      const item = saveMedia({ kind: 'video', title, card: { title, prompt, seconds: secs, shape: shape === 'wide' ? 'wide' : 'tall', fromPicture: !!pic }, line: `[A ${secs}-second video he made for her${pic ? ' from a picture' : ''}: ${clip(prompt, 300)}]` }, [{ name: 'video.mp4', mime: 'video/mp4', buf }]);
      log('video made', `${Math.round((Date.now() - t0) / 1000)}s`, `${Math.round(buf.length / 1024)} KB`);
      return finish(item, { via, said: `Your video is ready: ${title}.`, voiceNote: 'It is on her screen; tell her in a sentence and let her watch.' });
    })
    .catch((e) => failed('video', e, via))
    .finally(() => running.delete(job));
  return { ok: true, started: true, seconds: secs, note: 'Started: it takes a minute or two. Tell her in a few words that you are making it and it will pop up when it is ready; keep chatting meanwhile.' };
}

// ---------- his tools ----------
export function studioDeclarations() {
  return [
    {
      name: 'make_song',
      description:
        "Make her a real song, sung with music, with Google's music model: a song about her, a lullaby, a birthday song, a silly song about her day. Write the lyrics yourself, short and personal (her name, things you know about her), with [Verse] and [Chorus] tags, and describe the music. It takes a minute or two and pops up on her screen. Each costs a little and there are only a few a day: make one when she asks or would love it. Never in the voice or style of a named artist, never someone else's lyrics.",
      parametersJsonSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          music: { type: 'string', description: 'Genre, mood, tempo, instruments and the voice (e.g. "gentle acoustic lullaby, slow, soft female voice, guitar and music box")' },
          lyrics: { type: 'string', description: 'Your lyrics, with [Verse], [Chorus] and [Bridge] tags. Leave out for an instrumental.' },
          instrumental: { type: 'boolean' },
          length: { type: 'string', enum: ['full', 'short'], description: 'full: about two minutes (default); short: a 30-second clip' },
        },
        required: ['music'],
      },
    },
    {
      name: 'make_video',
      description:
        "Make a short video clip (3 to 10 seconds, with sound) with Google's video model: a scene she describes, a little animation, a dream, or a picture she shared or you drew brought to life. It takes a minute or two and pops up on her screen. Videos are expensive (about 7 cents a second) and there are only a couple a day, so only when she asks for one. Never of real people from a photo of them.",
      parametersJsonSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What it shows: the scene, what happens, the camera, the style and the sound, in detail' },
          seconds: { type: 'number', description: '3 to 10 (default 6)' },
          shape: { type: 'string', enum: ['tall', 'wide'], description: 'tall for a phone (default), wide for a screen' },
          from_picture: { type: 'boolean', description: 'Bring the most recent picture (hers or one you drew) to life' },
          title: { type: 'string' },
        },
        required: ['prompt'],
      },
    },
  ];
}
export const STUDIO_TOOLS = new Set(['make_song', 'make_video']);
export function runStudioTool(name, args = {}, { via = 'text' } = {}) {
  if (name === 'make_song') return makeSong(args, { via });
  if (name === 'make_video') return makeVideo(args, { via });
  return { ok: false, error: 'unknown' };
}
