// The chat: everything the two of you have said, typed or spoken, as one conversation, newest at the bottom,
// with the typing box under it (like any AI chat). Earlier days load as she scrolls up, and a search finds
// something again ("what was that recipe?"). His replies show their formatting (lists, bold, tables, code) with
// Copy and Hear it under each; what he showed (pictures, code, places, documents) sits in the conversation.
// While it is open, new words appear in it as they are said, typed or out loud. On a phone he stays in view above
// it; on a computer it sits beside him (the CSS for body.chat-open).
import { $, esc, api, openSheet, toast } from './ui.js';
import { hydrateIcons } from './icons.js';
import { mediaSlot, renderMedia } from './media-ui.js';
import { mdHtml } from './cards.js';
import { plainText, spokenText } from './speech-text.js';

const PAGE = 60;
const VOICE_KEY = 'brumm.chatVoice';

export function initTalk(app) {
  const sheet = $('#sheetTalk');
  const list = $('#talkList');
  const search = $('#talkSearch');
  const down = $('#chatDown');
  let turns = [];
  let more = false;
  let loading = false;
  let query = '';
  let live = null; // the message being filled while he (or she) is still talking: { role, text, el }
  let typingEl = null;
  const texts = new WeakMap(); // his message element -> its words (for Copy and Hear it)

  // ---- read aloud (his typed replies), on unless she turned it off
  app.chatVoice = localStorage.getItem(VOICE_KEY) !== '0';
  const voiceBtn = $('#chatVoice');
  const showVoice = () => {
    voiceBtn.setAttribute('aria-pressed', String(app.chatVoice));
    voiceBtn.classList.toggle('off', !app.chatVoice);
    voiceBtn.title = app.chatVoice ? 'His replies are read aloud (tap for quiet)' : 'Quiet: replies are only written (tap to hear them)';
  };
  showVoice();
  voiceBtn.onclick = () => {
    app.chatVoice = !app.chatVoice;
    localStorage.setItem(VOICE_KEY, app.chatVoice ? '1' : '0');
    if (!app.chatVoice) app.hush?.();
    showVoice();
    toast(app.chatVoice ? `${app.nick}'s replies will be read aloud` : `Quiet: ${app.nick}'s replies are only written`);
  };

  const dayLabel = (iso) => {
    const d = new Date(iso);
    const today = new Date();
    const y = new Date(Date.now() - 86400000);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    const sameYear = d.getFullYear() === today.getFullYear();
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  };
  const clock = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const mark = (html) => {
    if (!query) return html;
    const q = esc(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // only in text, never inside a tag
    return html.replace(/(^|>)([^<]+)/g, (m, a, t) => a + t.replace(new RegExp(q, 'gi'), (x) => `<mark>${x}</mark>`));
  };
  // her words without the "[shared a picture]" / "[shared a document: …]" notes (the pictures show instead)
  const herWords = (t) =>
    String(t || '')
      .replace(/\s*\[shared (?:a picture|\d+ pictures|a document: [^\]]*|\d+ documents[^\]]*)\]\s*/g, ' ')
      .trim();

  const his = (text) => `<div class="msg his"><div class="msg-body md">${mark(mdHtml(text))}</div><div class="msg-tools"><button type="button" data-act="copy" aria-label="Copy"><span data-icon="copy"></span>Copy</button><button type="button" data-act="hear" aria-label="Hear it again"><span data-icon="speaker"></span>Hear it</button></div></div>`;
  const her = (text) => `<div class="msg her"><div class="msg-bubble">${mark(esc(text))}</div></div>`;

  // one turn, after a day divider for the first turn of each day or a small time after a pause
  const piece = (t, prev) => {
    let out = '';
    if (!prev || new Date(prev.at).toDateString() !== new Date(t.at).toDateString()) out += `<div class="talk-day">${esc(dayLabel(t.at))}</div>`;
    else if (Date.parse(t.at) - Date.parse(prev.at) > 15 * 60000 || (query && t.hit)) out += `<div class="talk-time">${esc(clock(t.at))}</div>`;
    // Something he showed (code, a picture, a card) fills in once it has loaded.
    if (t.media && !Array.isArray(t.media) && t.role !== 'user') return out + `<div class="msg-media${t.hit ? ' hit' : ''}" data-media-id="${esc(t.media)}"></div>`;
    if (t.role === 'user') {
      // pictures and documents she shared sit above her words
      const pics = Array.isArray(t.media) && t.media.length ? `<div class="msg-her-pics">${t.media.map((id) => `<span class="talk-her-pic" data-pic-id="${esc(id)}"></span>`).join('')}</div>` : '';
      const words = herWords(t.text);
      return out + pics + (words ? her(words) : '');
    }
    return out + his(t.text);
  };
  const html = (arr) => arr.map((t, i) => piece(t, arr[i - 1])).join('');

  const empty = () => {
    const name = app.state?.herName ? app.state.herName.split(' ')[0] : '';
    list.innerHTML = query
      ? `<p class="talk-empty">Nothing about “${esc(query)}” yet.</p>`
      : `<div class="talk-empty hello"><p>Ask ${esc(app.nick)} anything${name ? `, ${esc(name)}` : ''}: a question, a recipe, help with a message, or just how his day was.</p></div>`;
  };

  const finish = (root = list) => {
    for (const slot of root.querySelectorAll('.msg-media[data-media-id]:empty')) slot.append(mediaSlot(slot.dataset.mediaId));
    for (const slot of root.querySelectorAll('.talk-her-pic[data-pic-id]:empty')) slot.append(mediaSlot(slot.dataset.picId));
    hydrateIcons(root);
  };
  // keep each of his messages' words for Copy and Hear it
  const remember = () => {
    const msgs = list.querySelectorAll('.msg.his');
    const theirs = turns.filter((t) => t.role !== 'user' && !(t.media && !Array.isArray(t.media)));
    msgs.forEach((el, i) => theirs[i] && texts.set(el, theirs[i].text));
  };
  const render = () => {
    live = null;
    typingEl = null;
    if (!turns.length) return empty();
    list.innerHTML = (more && !query ? '<div class="talk-more">Earlier…</div>' : '') + html(turns);
    remember();
    finish();
  };

  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 160;
  const toBottom = (smooth = false) => list.scrollTo({ top: list.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
  const follow = (was) => {
    if (was) toBottom();
    down.classList.toggle('hidden', nearBottom());
  };

  const load = async ({ before } = {}) => {
    if (loading) return;
    loading = true;
    try {
      const qs = new URLSearchParams({ limit: String(PAGE) });
      if (before) qs.set('before', before);
      if (query) qs.set('q', query);
      const r = await api(`/api/history?${qs}`);
      if (before) {
        // keep her place: measure from the bottom before adding the older turns above
        const fromBottom = list.scrollHeight - list.scrollTop;
        turns = [...r.turns, ...turns];
        more = r.more;
        render();
        list.scrollTop = list.scrollHeight - fromBottom;
      } else {
        turns = r.turns;
        more = r.more;
        render();
        toBottom();
        // pictures and cards fill in after a moment: stay at the bottom while they do
        setTimeout(() => !query && toBottom(), 350);
      }
    } catch {
      if (!turns.length) list.innerHTML = '<p class="talk-empty">The conversation could not be loaded just now.</p>';
    } finally {
      loading = false;
    }
  };

  list.addEventListener(
    'scroll',
    () => {
      if (more && !query && !loading && list.scrollTop < 80 && turns.length) load({ before: turns[0].at });
      down.classList.toggle('hidden', nearBottom());
    },
    { passive: true },
  );
  down.onclick = () => toBottom(true);

  // Copy and Hear it under his messages
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const msg = b.closest('.msg.his');
    const text = texts.get(msg) || msg?.querySelector('.msg-body')?.innerText || '';
    if (b.dataset.act === 'copy') {
      navigator.clipboard
        ?.writeText(plainText(text))
        .then(() => {
          b.classList.add('done');
          b.lastChild.textContent = 'Copied';
          setTimeout(() => (b.classList.remove('done'), (b.lastChild.textContent = 'Copy')), 1400);
        })
        .catch(() => toast('Could not copy'));
    } else if (b.dataset.act === 'hear') {
      app.hush?.();
      app.speak?.(spokenText(text) || plainText(text).slice(0, 600));
    }
  });

  // search
  let searchT;
  search.addEventListener('input', () => {
    clearTimeout(searchT);
    searchT = setTimeout(() => {
      const q = search.value.trim();
      if (q === query) return;
      query = q.length >= 2 ? q : '';
      load();
    }, 250);
  });
  $('#chatFind').onclick = () => {
    const box = $('#talkSearchBox');
    const on = box.classList.toggle('hidden') === false;
    $('#chatFind').setAttribute('aria-expanded', String(on));
    if (on) search.focus();
    else if (query || search.value) {
      search.value = '';
      query = '';
      load();
    }
  };

  // open / closed: body.chat-open moves him (above the chat on a phone, beside it on a computer)
  new MutationObserver(() => {
    document.body.classList.toggle('chat-open', !sheet.hidden);
    if (sheet.hidden) {
      clearTimeout(searchT);
      typingEl = null;
    }
  }).observe(sheet, { attributes: true, attributeFilter: ['hidden'] });

  const typingDots = (on) => {
    if (!on) {
      typingEl?.remove();
      typingEl = null;
      return;
    }
    if (typingEl || sheet.hidden || query) return;
    const was = nearBottom();
    typingEl = document.createElement('div');
    typingEl.className = 'msg his typing';
    typingEl.setAttribute('aria-label', `${app.nick} is writing`);
    typingEl.innerHTML = '<span></span><span></span><span></span>';
    list.append(typingEl);
    follow(was);
  };

  return {
    open({ type = false } = {}) {
      const already = !sheet.hidden;
      if (!already) {
        query = '';
        search.value = '';
        $('#talkSearchBox').classList.add('hidden');
        list.innerHTML = '<p class="talk-empty">…</p>';
        openSheet('sheetTalk');
        load();
      }
      if (type) setTimeout(() => $('#typeInput').focus(), already ? 0 : 80);
    },
    close() {
      if (!sheet.hidden) sheet.querySelector('[data-close]').click();
    },
    isOpen: () => !sheet.hidden,
    // He is about to answer (typed chat): three dots until his words show.
    typing: typingDots,
    // Something he shows while the chat is open.
    media(item) {
      live = null;
      if (sheet.hidden || query || !item?.id) return;
      typingDots(false);
      const was = nearBottom();
      if (!turns.length) list.innerHTML = '';
      turns.push({ role: 'bear', text: '', media: item.id, at: new Date().toISOString(), via: 'live' });
      const box = document.createElement('div');
      box.className = 'msg-media';
      box.dataset.mediaId = item.id;
      box.append(renderMedia(item));
      list.append(box);
      follow(was);
    },
    // Pictures (and documents) she is sending with her next words, shown above them.
    herPics(photos = [], docNames = []) {
      if (sheet.hidden || query || (!photos.length && !docNames.length)) return;
      const box = document.createElement('div');
      box.className = 'msg-her-pics';
      for (const p of photos) {
        const img = document.createElement('img');
        img.className = 'talk-her-img';
        img.alt = 'Your picture';
        img.src = `data:${p.mime};base64,${p.data}`;
        box.append(img);
      }
      for (const n of docNames) {
        const d = document.createElement('span');
        d.className = 'talk-her-doc';
        d.innerHTML = '<span data-icon="file"></span><span></span>';
        d.lastChild.textContent = n;
        box.append(d);
      }
      list.append(box);
      hydrateIcons(box);
    },
    // New words while the chat is open: her line starts a new message; his reply fills one as it streams.
    live(who, text, { append = false } = {}) {
      // an empty caption marks a new turn: the next words start a new message
      if (!text?.trim()) {
        live = null;
        return;
      }
      if (sheet.hidden || query) return;
      const role = who === 'her' ? 'user' : 'bear';
      const last = turns[turns.length - 1];
      const was = nearBottom() || role === 'user';
      // the same turn still growing (streamed words), or a new one (e.g. something he says on his own)
      const continues = live && live.role === role && (append || text.startsWith(live.text.slice(0, 24)));
      if (role === 'bear') typingDots(false);
      if (continues) {
        live.text = text;
        live.turn.text = text;
        if (role === 'bear') {
          live.el.querySelector('.msg-body').innerHTML = mdHtml(text);
          texts.set(live.el, text);
        } else live.el.querySelector('.msg-bubble').textContent = text;
      } else {
        if (last && last.role === role && last.text === text) return;
        const t = { role, text, at: new Date().toISOString(), via: 'live' };
        if (!turns.length || list.querySelector('.talk-empty')) list.innerHTML = '';
        turns.push(t);
        list.insertAdjacentHTML('beforeend', piece(t, last));
        const el = list.lastElementChild;
        if (role === 'bear') texts.set(el, text);
        hydrateIcons(el);
        live = { role, text, el, turn: t };
      }
      follow(was);
    },
  };
}
