// YouTube videos she shares or asks about: he watches them. Google's model takes a public YouTube link directly,
// sees the pictures and hears the sound; the quick model watches at low detail (well under a cent for a short
// video, a few cents for an hour) and writes notes he answers from. A new question about a detail is watched
// again with that question in mind. The video shows in the chat as a card that opens it on YouTube.
import { ai, record, textOf, assertBudget } from './gemini.js';
import { config } from './config.js';
import { saveMedia, getMedia, updateMedia, publicItem } from './media.js';
import { dataPath, readJSON, writeJSON, clip, log } from './util.js';

const INDEX = () => dataPath('youtube.json'); // video id -> its card (so a video he watched again is one card)

// The 11-character video id of any YouTube address (watch, youtu.be, shorts, live, embed, m. and music.).
export function youtubeId(url) {
  let u;
  try {
    u = new URL(String(url || '').trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let vid = null;
  if (host === 'youtu.be') vid = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') vid = u.searchParams.get('v');
    else vid = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(u.pathname)?.[1] || null;
  }
  return vid && /^[\w-]{11}$/.test(vid) ? vid : null;
}
const LINK = /https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?\S*|shorts\/\S+|live\/\S+|embed\/\S+)|youtu\.be\/\S+)/gi;
// The YouTube links in what she wrote.
export function youtubeLinks(text) {
  return [...new Set((String(text || '').match(LINK) || []).map((m) => m.replace(/[)>\].,!?]+$/, '')).filter(youtubeId))];
}
export const watchUrl = (vid) => `https://www.youtube.com/watch?v=${vid}`;

// Title and channel from YouTube's public oEmbed, and the thumbnail (nothing about her is sent).
export const watchHooks = { fetch: (...a) => fetch(...a), generate: (req) => ai.models.generateContent(req) };
async function about(vid) {
  try {
    const r = await watchHooks.fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(vid))}`, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return { missing: r.status === 404 || r.status === 401 || r.status === 403 };
    const j = await r.json();
    return { title: clip(String(j.title || ''), 160), channel: clip(String(j.author_name || ''), 80) };
  } catch {
    return {};
  }
}
async function thumbnail(vid) {
  try {
    const r = await watchHooks.fetch(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > 500 && buf.length < 2_000_000 && buf[0] === 0xff && buf[1] === 0xd8 ? buf : null;
  } catch {
    return null;
  }
}

async function cardFor(vid) {
  const idx = readJSON(INDEX(), {});
  const had = idx[vid] && getMedia(idx[vid]);
  if (had) return had;
  const [meta, thumb] = await Promise.all([about(vid), thumbnail(vid)]);
  const title = meta.title || 'A YouTube video';
  const card = { videoId: vid, url: watchUrl(vid), title, channel: meta.channel || '' };
  const item = saveMedia({ kind: 'youtube', title, card, line: `[A YouTube video he watched: "${title}"${card.channel ? ` by ${card.channel}` : ''} <${card.url}>]`, missing: !!meta.missing }, thumb ? [{ name: 'thumb.jpg', mime: 'image/jpeg', buf: thumb }] : []);
  idx[vid] = item.id;
  const keys = Object.keys(idx);
  while (keys.length > 500) delete idx[keys.shift()];
  writeJSON(INDEX(), idx);
  return item;
}

const NOTES = `Watch this whole video carefully (pictures and sound). Then write notes for someone who will talk about it with a friend who has seen it:
- What it is (kind of video, who is in it, how long it is roughly), in a line or two.
- A summary of what happens or what is said, in order, with [mm:ss] times for the main moments.
- The key points, facts, steps or recipe in it, if it has any, precisely (amounts, names, numbers as said).
- Anything notable on screen (text, places, things) and the tone (funny, sad, how-to...).
Plain text, no preamble.`;

export function watchDeclarations() {
  return [
    {
      name: 'watch_video',
      description:
        'Watch a YouTube video: you see and hear the whole thing and get notes on it, and the answer to what she wants to know about it. Use it whenever she shares a YouTube link or asks about one, before saying anything about the video, and again for a new question about a detail. Public videos only.',
      parametersJsonSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The YouTube address' },
          question: { type: 'string', description: 'What she wants to know about it, if anything in particular' },
        },
        required: ['url'],
      },
    },
  ];
}
export const WATCH_TOOLS = new Set(['watch_video']);

export async function watchVideo({ url = '', question = '' } = {}, fx = () => {}, { recent } = {}) {
  const vid = youtubeId(url) || youtubeId(youtubeLinks(url)[0]);
  if (!vid) return { ok: false, error: 'That is not a YouTube link. Only YouTube videos can be watched from a link; a video file she can share with you from her phone.' };
  try {
    assertBudget(0.05);
  } catch {
    return { ok: false, error: 'There is not enough of the daily budget left to watch a video today.' };
  }
  question = clip(String(question || '').trim(), 600);
  const item = await cardFor(vid);
  const show = () => !recent?.(item.id) && fx({ type: 'media', item: publicItem(item), text: item.line });
  // Watched before and nothing new to look for: the notes from then.
  if (item.notes && !question) {
    show();
    return { ok: true, title: item.title, channel: item.card?.channel, notes: item.notes, note: 'You watched it before; these are your notes.' };
  }
  fx({ type: 'status', text: 'Watching the video…' });
  const model = config().models.fast;
  const ask = question ? `${NOTES}\n\nThen, under "Her question", answer exactly this from the video (say so if the video does not show it): ${question}` : NOTES;
  let resp;
  try {
    resp = await watchHooks.generate({
      model,
      contents: [{ role: 'user', parts: [{ fileData: { fileUri: watchUrl(vid) } }, { text: ask }] }],
      config: { mediaResolution: 'MEDIA_RESOLUTION_LOW', maxOutputTokens: 8000, thinkingConfig: { thinkingLevel: 'LOW' } },
    });
  } catch (e) {
    log('watching a video failed', e.status || '', clip(e.message, 160));
    const why = item.missing ? 'It is private, deleted or not on YouTube any more.' : /too long|exceeds|token/i.test(e.message || '') ? 'It is too long to watch in one go.' : 'It may be private, age-restricted or blocked from being watched like this.';
    return { ok: false, error: `You could not watch it. ${why} Tell her briefly.` };
  }
  record('watch', model, resp.usageMetadata);
  const text = textOf(resp).trim();
  if (!text) return { ok: false, error: 'You could not make anything of it just now. Tell her briefly.' };
  if (!item.notes) {
    item.notes = clip(text, 30_000);
    updateMedia(item);
  }
  show();
  return { ok: true, title: item.title, channel: item.card?.channel, notes: clip(text, 30_000), note: 'You have watched it: talk about it as someone who just watched it with her (it is on her screen). Do not read the notes out; answer what she asked in your own words.' };
}
