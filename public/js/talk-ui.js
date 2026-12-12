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
import { plainText, spokenText, looksLikeCode } from './speech-text.js';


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
  let viewing = 'current'; // which chat is showing: the current one, or an earlier one by id (read only)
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
  const LONG_CHARS = 1400;
  const LONG_LINES = 18;
  const mark = (html) => {
    if (!query) return html;
    const q = esc(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // only in text, never inside a tag
    return html.replace(/(^|>)([^<]+)/g, (m, a, t) => a + t.replace(new RegExp(q, 'gi'), (x) => `<mark>${x}</mark>`));
  };
  // her words without the "[shared a picture]" / "[shared a document: …]" notes (the pictures show instead)
  const herWords = (t) =>
    String(t || '')
      .replace(/\s*\[shared (?:a picture|\d+ pictures|a (?:document|recording|video): [^\]]*|\d+ documents[^\]]*)\]\s*/g, ' ')
      .trim();

  // Under each of his replies: she loved it, or it was not quite right (server/reactions.js). By the reply's time.
  let reacted = {};
  const reactButtons = (t) => {
    const r = t && reacted[t.at];
    return `<button type="button" data-act="love" class="${r?.kind === 'love' ? 'react-on' : ''}" aria-pressed="${r?.kind === 'love'}" aria-label="Loved it"><span data-icon="heart"></span>Loved it</button><button type="button" data-act="off" class="${r?.kind === 'off' ? 'react-on off' : ''}" aria-pressed="${r?.kind === 'off'}" aria-label="Not quite right"><span data-icon="undo"></span>Not quite</button>`;
  };
  const his = (text, i, t) => `<div class="msg his" data-t="${i}"><div class="msg-body md">${mark(mdHtml(text))}</div><div class="msg-tools"><button type="button" data-act="copy" aria-label="Copy"><span data-icon="copy"></span>Copy</button><button type="button" data-act="hear" aria-label="Hear it again"><span data-icon="speaker"></span>Hear it</button><button type="button" data-act="retry" aria-label="Try again: a new answer"><span data-icon="refresh"></span>Try again</button>${reactButtons(t)}</div></div>`;
  // Her words: code she pasted keeps its lines (in ``` fences, or a message that is all code), and a long message
  // shows its start with "Show all" (and Copy) instead of filling the chat.
  const herBody = (text) => {
    const code = (c) => `<pre class="msg-code"><code>${mark(esc(c.replace(/^\n+|\s+$/g, '')))}</code></pre>`;
    if (/```/.test(text)) {
      return text
        .split(/```[\w+#.-]*[ \t]*\n?/)
        .map((seg, k) => (k % 2 ? code(seg) : seg.trim() ? `<span class="msg-words">${mark(esc(seg.trim()))}</span>` : ''))
        .join('');
    }
    return looksLikeCode(text) ? code(text) : mark(esc(text));
  };
  const her = (text, i) => {
    const lines = text.split('\n').length;
    const long = text.length > LONG_CHARS || lines > LONG_LINES;
    const tools = long ? `<div class="msg-long-tools"><button type="button" data-act="more" aria-expanded="false">Show all · ${lines > 1 ? `${lines.toLocaleString()} lines` : `${text.length.toLocaleString()} characters`}</button><button type="button" data-act="copy-her">Copy</button></div>` : '';
    return `<div class="msg her${long ? ' long' : ''}" data-t="${i}"><div class="msg-bubble">${herBody(text)}</div>${tools}<button type="button" class="msg-edit" data-act="edit" aria-label="Edit your message"><span data-icon="pencil"></span>Edit</button></div>`;
  };
  const herPicsHtml = (ids, i) => `<div class="msg-her-pics" data-t="${i}">${ids.map((id) => `<span class="talk-her-pic" data-pic-id="${esc(id)}"></span>`).join('')}</div>`;

  // one turn (i: its place in turns), after a day divider for the first turn of each day or a small time after a pause
  const piece = (t, prev, i) => {
    let out = '';
    if (!prev || new Date(prev.at).toDateString() !== new Date(t.at).toDateString()) out += `<div class="talk-day" data-t="${i}">${esc(dayLabel(t.at))}</div>`;
    else if (Date.parse(t.at) - Date.parse(prev.at) > 15 * 60000 || (query && t.hit)) out += `<div class="talk-time" data-t="${i}">${esc(clock(t.at))}</div>`;
    // Something he showed (code, a picture, a card) fills in once it has loaded.
    if (t.media && !Array.isArray(t.media) && t.role !== 'user') return out + `<div class="msg-media${t.hit ? ' hit' : ''}" data-t="${i}" data-media-id="${esc(t.media)}"></div>`;
    if (t.role === 'user') {
      // pictures and documents she shared sit above her words
      const pics = Array.isArray(t.media) && t.media.length ? herPicsHtml(t.media, i) : '';
      const words = herWords(t.text);
      return out + pics + (words ? her(words, i) : '');
    }
    return out + his(t.text, i, t);
  };
  const html = (arr) => arr.map((t, i) => piece(t, arr[i - 1], i)).join('');

  // Edit (her last typed message) and Try again (his answer to it): only on the last exchange, when it was typed.
  const markLast = () => {
    for (const el of list.querySelectorAll('.can-edit, .can-retry')) el.classList.remove('can-edit', 'can-retry');
    if (query || viewing !== 'current' || app.replying || app.session?.ready) return;
    let k = turns.length - 1;
    while (k >= 0 && turns[k].role !== 'user') k--;
    if (k < 0 || turns[k].via !== 'text' || typingEl) return;
    list.querySelector(`.msg.her[data-t="${k}"]`)?.classList.add('can-edit');
    const answers = [...list.querySelectorAll('.msg.his')].filter((el) => +el.dataset.t > k);
    answers.at(-1)?.classList.add('can-retry');
  };

  let hadChats = false; // she has earlier chats (so an empty one is a new chat, not the first ever)
  const empty = () => {
    const name = app.state?.herName ? app.state.herName.split(' ')[0] : '';
    list.innerHTML = query
      ? `<p class="talk-empty">Nothing about “${esc(query)}” yet.</p>`
      : hadChats
        ? `<div class="talk-empty hello"><p>A new chat${name ? `, ${esc(name)}` : ''}. ${esc(app.nick)} still remembers your earlier ones: ask him anything, or pick up where you left off.</p></div>`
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
    markLast();
  };

  // ---- reply suggestions: a few things to tap under his last answer
  let chipsEl = null;
  const clearChips = () => {
    chipsEl?.remove();
    chipsEl = null;
  };
  const showChips = (chips = []) => {
    clearChips();
    // (only under an answer in the current chat: chips asked for before a New chat are dropped)
    if (sheet.hidden || query || viewing !== 'current' || !chips.length || turns.at(-1)?.role === 'user' || !turns.length) return;
    const was = nearBottom();
    chipsEl = document.createElement('div');
    chipsEl.className = 'msg-chips';
    chipsEl.setAttribute('aria-label', 'Suggestions');
    for (const c of chips) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'msg-chip';
      b.textContent = c;
      b.onclick = () => {
        clearChips();
        app.send?.(c);
      };
      chipsEl.append(b);
    }
    list.append(chipsEl);
    follow(was);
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
      if (viewing !== 'current') qs.set('chat', viewing);
      const r = await api(`/api/history?${qs}`);
      if (!before) api('/api/reactions').then((x) => ((reacted = x.reactions || {}), showReacted()), () => {});
      if (r.chat?.current && r.chat.from) hadChats = true;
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

  // Her reactions, drawn on the replies on screen (after they load, or after she taps).
  const showReacted = () => {
    for (const m of list.querySelectorAll('.msg.his')) {
      const r = reacted[turns[+m.dataset.t]?.at];
      const love = m.querySelector('[data-act="love"]');
      const off = m.querySelector('[data-act="off"]');
      love?.classList.toggle('react-on', r?.kind === 'love');
      love?.setAttribute('aria-pressed', String(r?.kind === 'love'));
      off?.classList.toggle('react-on', r?.kind === 'off');
      off?.classList.toggle('off', r?.kind === 'off');
      off?.setAttribute('aria-pressed', String(r?.kind === 'off'));
    }
  };
  const WHY = [
    ['long', 'Too long'],
    ['unlike', 'Not like you'],
    ['wrong', 'Wrong'],
    ['missed', 'Missed the point'],
    ['tone', 'Wrong tone'],
  ];
  const react = async (msg, kind, why) => {
    const t = turns[+msg.dataset.t];
    if (!t) return;
    try {
      const r = await api('/api/reactions', { at: t.at, kind, why, text: String(t.text || '').slice(0, 300) });
      if (r.at && r.at !== t.at) t.at = r.at;
      if (r.kind) reacted[t.at] = { kind: r.kind, why: r.why };
      else delete reacted[t.at];
      showReacted();
      msg.querySelector('.msg-why')?.remove();
      if (r.kind === 'off' && !why) {
        // (why, if she likes: one tap)
        const w = document.createElement('div');
        w.className = 'msg-why';
        w.setAttribute('aria-label', 'What was not quite right?');
        for (const [k, label] of WHY) {
          const c = document.createElement('button');
          c.type = 'button';
          c.textContent = label;
          c.onclick = () => react(msg, 'off', k);
          w.append(c);
        }
        msg.append(w);
      } else if (r.kind) toast(r.kind === 'love' ? 'He will remember you liked that' : 'Thank you: he will learn from it');
    } catch (err) {
      toast(err.message);
    }
  };

  // Copy, Hear it and Try again under his messages; Edit under her last one
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'love' || b.dataset.act === 'off') return react(b.closest('.msg.his'), b.dataset.act);
    if (b.dataset.act === 'retry') return app.redo?.('retry');
    if (b.dataset.act === 'edit') return app.editLast?.();
    if (b.dataset.act === 'more') {
      const m = b.closest('.msg.her');
      const open = m.classList.toggle('open');
      b.setAttribute('aria-expanded', String(open));
      b.dataset.label ||= b.textContent;
      b.textContent = open ? 'Show less' : b.dataset.label;
      if (!open) m.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (b.dataset.act === 'copy-her') {
      const k = +b.closest('.msg.her').dataset.t;
      const words = herWords(turns[k]?.text || '');
      navigator.clipboard?.writeText(words).then(() => {
        b.textContent = 'Copied';
        setTimeout(() => (b.textContent = 'Copy'), 1400);
      }, () => toast('Could not copy'));
      return;
    }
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
      markLast();
      return;
    }
    clearChips();
    if (typingEl || sheet.hidden || query) return;
    const was = nearBottom();
    typingEl = document.createElement('div');
    typingEl.className = 'msg his typing';
    typingEl.setAttribute('aria-label', `${app.nick} is writing`);
    typingEl.innerHTML = '<span></span><span></span><span></span>';
    list.append(typingEl);
    follow(was);
  };

  // ---- chats: New chat, and the list of earlier ones (opened read only; "Back to the current chat")
  const panel = $('#chatsPanel');
  const pastBtn = $('#chatPast');
  const when = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    const days = (Date.now() - d) / 86400000;
    return days < 1 && d.getDate() === new Date().getDate() ? clock(iso) : days < 6 ? d.toLocaleDateString(undefined, { weekday: 'long' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  };
  const showChat = (id, title) => {
    viewing = id;
    sheet.classList.toggle('viewing-past', id !== 'current');
    $('#pastBar').classList.toggle('hidden', id === 'current');
    const which = $('#chatWhich');
    which.textContent = id === 'current' ? '' : title || 'An earlier chat';
    which.classList.toggle('hidden', id === 'current');
    clearChips();
  };
  const closeChats = () => {
    panel.classList.add('hidden');
    pastBtn.setAttribute('aria-expanded', 'false');
  };
  const drawChats = (r) => {
    hadChats = r.chats.length > 0;
    const row = (c, cur) => `<button type="button" class="chats-row${(cur ? viewing === 'current' : viewing === c.id) ? ' on' : ''}" data-chat="${esc(c.id)}">
        <span class="chats-top"><b>${cur ? 'This chat' : esc(c.title || 'A chat')}</b>${c.project && app.projectName?.(c.project) ? `<span class="chats-proj">${esc(app.projectName(c.project))}</span>` : ''}<span class="chats-when">${esc(when(cur ? c.last || c.start : c.end))}</span></span>
        <span class="chats-sum">${cur ? (c.turns ? esc(c.preview || `${c.turns} messages`) : 'Nothing said yet') : esc(c.summary || `${c.turns} messages`)}</span>
      </button>`;
    panel.innerHTML = `<div class="chats-head"><b>Your chats</b><button type="button" class="chats-new chats-projects"><span data-icon="grid"></span>Projects</button><button type="button" class="chats-new"><span data-icon="new-chat"></span>New chat</button></div>
      <div class="chats-list">${row(r.current, true)}${r.chats.length ? r.chats.map((c) => row(c, false)).join('') : '<p class="chats-none">Your earlier chats will be here. Start a new one any time: he remembers what you talked about.</p>'}</div>`;
    hydrateIcons(panel);
    panel.querySelector('.chats-new:not(.chats-projects)').onclick = () => startNew();
    panel.querySelector('.chats-projects').onclick = () => (closeChats(), app.today?.open('projects'));
    for (const b of panel.querySelectorAll('.chats-row')) {
      b.onclick = () => {
        const id = b.dataset.chat;
        const c = r.chats.find((x) => x.id === id);
        closeChats();
        if (id === viewing) return;
        query = '';
        search.value = '';
        $('#talkSearchBox').classList.add('hidden');
        showChat(id, c?.title);
        list.innerHTML = '<p class="talk-empty">…</p>';
        load();
      };
    }
  };
  const openChats = async () => {
    panel.classList.remove('hidden');
    pastBtn.setAttribute('aria-expanded', 'true');
    if (!panel.innerHTML) panel.innerHTML = '<p class="chats-none">…</p>';
    try {
      drawChats(await api('/api/chats'));
    } catch {
      panel.innerHTML = '<p class="chats-none">Your chats could not be loaded just now.</p>';
    }
  };
  pastBtn.onclick = () => (panel.classList.contains('hidden') ? openChats() : closeChats());
  const startNew = async () => {
    closeChats();
    if (app.replying) return toast(`Wait for ${app.nick} to finish first`);
    if (viewing === 'current' && !turns.some((t) => t.role === 'user')) {
      $('#typeInput').focus();
      return toast('This chat is already a new one');
    }
    try {
      await api('/api/chats/new', {});
    } catch (e) {
      return toast(e.message || 'Could not start a new chat');
    }
    hadChats = true;
    app.cancelEdit?.();
    showChat('current', '');
    query = '';
    search.value = '';
    $('#talkSearchBox').classList.add('hidden');
    turns = [];
    more = false;
    live = null;
    typingEl = null;
    app.clearCard?.();
    empty();
    toast(`New chat. ${app.nick} still remembers the last one.`);
    $('#typeInput').focus();
  };
  $('#chatNew').onclick = () => startNew();
  $('#pastBack').onclick = () => {
    showChat('current', '');
    list.innerHTML = '<p class="talk-empty">…</p>';
    load();
  };
  // Escape closes the list of chats first
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeChats();
      pastBtn.focus();
    }
  });

  return {
    // A new chat started (here or on another screen), or a chat got its name: keep what shows up to date.
    chatsChanged(d = {}) {
      if (!panel.classList.contains('hidden')) openChats();
      if (d.since && !sheet.hidden && viewing === 'current' && !app.replying) {
        hadChats = true;
        turns = [];
        more = false;
        empty();
      }
    },
    open({ type = false } = {}) {
      const already = !sheet.hidden;
      if (!already) {
        query = '';
        search.value = '';
        showChat('current', '');
        closeChats();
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
      if (sheet.hidden || query || viewing !== 'current' || !item?.id) return;
      typingDots(false);
      const was = nearBottom();
      if (!turns.length) list.innerHTML = '';
      turns.push({ role: 'bear', text: '', media: item.id, at: new Date().toISOString(), via: 'live' });
      const box = document.createElement('div');
      box.className = 'msg-media';
      box.dataset.t = String(turns.length - 1);
      box.dataset.mediaId = item.id;
      box.append(renderMedia(item));
      list.append(box);
      follow(was);
    },
    // Pictures (and documents) she is sending with her next words, shown above them.
    herPics(photos = [], docNames = [], ids = []) {
      if (sheet.hidden || query || viewing !== 'current' || (!photos.length && !docNames.length && !ids.length)) return;
      clearChips();
      if (list.querySelector('.talk-empty')) list.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'msg-her-pics';
      box.dataset.t = String(turns.length);
      // (earlier pictures and documents, asked again with Try again or Edit, by id)
      for (const id of ids) box.insertAdjacentHTML('beforeend', `<span class="talk-her-pic" data-pic-id="${esc(id)}"></span>`);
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
      finish(box);
    },
    // New words while the chat is open: her line starts a new message; his reply fills one as it streams.
    live(who, text, { append = false, via = 'live' } = {}) {
      if (viewing !== 'current') return;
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
        const t = { role, text, at: new Date().toISOString(), via: role === 'user' ? via : 'live' };
        if (!turns.length || list.querySelector('.talk-empty')) list.innerHTML = '';
        clearChips();
        turns.push(t);
        list.insertAdjacentHTML('beforeend', piece(t, last, turns.length - 1));
        const el = list.lastElementChild;
        if (role === 'bear') texts.set(el, text);
        hydrateIcons(el);
        live = { role, text, el, turn: t };
      }
      markLast();
      follow(was);
    },
    // Edit and Try again appear once he has finished (and not in a voice chat).
    refresh: markLast,
    // Suggestions under his last answer.
    chips: showChips,
    clearChips,
    // Try again / Edit: her last typed message and what came after it leave the chat (they are asked again).
    // Returns { text, media } of that message, or null.
    takeLast() {
      let k = turns.length - 1;
      while (k >= 0 && turns[k].role !== 'user') k--;
      if (k < 0 || turns[k].via !== 'text') return null;
      const t = turns[k];
      clearChips();
      for (const el of [...list.querySelectorAll('[data-t]')]) if (+el.dataset.t >= k) el.remove();
      turns = turns.slice(0, k);
      live = null;
      return { text: herWords(t.text), media: Array.isArray(t.media) ? t.media : [] };
    },
    // Her last typed message's words (for Edit), or null.
    lastTyped() {
      let k = turns.length - 1;
      while (k >= 0 && turns[k].role !== 'user') k--;
      return k >= 0 && turns[k].via === 'text' ? herWords(turns[k].text) : null;
    },
  };
}
