// The whole conversation: everything the two of you have said, typed or spoken, newest at the bottom, with
// earlier days loading as she scrolls up and a search to find something again ("what was that recipe?").
// Opened from the conversation card on the home screen (or the journal's Chats tab). While it is open, new
// words appear in it as they are said.
import { $, esc, api, openSheet, closeSheet, isOpen } from './ui.js';
import { mediaSlot, renderMedia } from './media-ui.js';

const PAGE = 60;

export function initTalk(app) {
  const list = $('#talkList');
  const search = $('#talkSearch');
  let turns = [];
  let more = false;
  let loading = false;
  let query = '';
  let live = null; // the bubble being filled while he (or she) is still talking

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
  const mark = (text) => {
    const safe = esc(text);
    if (!query) return safe;
    const q = esc(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return safe.replace(new RegExp(q, 'gi'), (m) => `<mark>${m}</mark>`);
  };

  // one turn's bubble, after a day divider for the first turn of each day or a small time after a pause
  const piece = (t, prev) => {
    let out = '';
    if (!prev || new Date(prev.at).toDateString() !== new Date(t.at).toDateString()) out += `<div class="talk-day">${esc(dayLabel(t.at))}</div>`;
    else if (Date.parse(t.at) - Date.parse(prev.at) > 15 * 60000 || (query && t.hit)) out += `<div class="talk-time">${esc(clock(t.at))}</div>`;
    const who = t.role === 'user' ? 'her' : 'his';
    const same = prev && prev.role === t.role && Date.parse(t.at) - Date.parse(prev.at) < 15 * 60000;
    const how = t.via === 'voice' ? 'said aloud' : t.via === 'text' ? 'typed' : 'just now';
    // Something he showed (code, a picture, a graphic) fills in once it has loaded.
    if (t.media && t.role !== 'user') return out + `<div class="talk-media${t.hit ? ' hit' : ''}" data-media-id="${esc(t.media)}"></div>`;
    // Pictures she shared sit above her words (her words without the "[shared a picture]" note).
    if (Array.isArray(t.media) && t.media.length) {
      const words = String(t.text || '').replace(/\s*\[shared (a picture|\d+ pictures)\]\s*$/, '').trim();
      return out + `<div class="talk-her-pics">${t.media.map((id) => `<span class="talk-her-pic" data-pic-id="${esc(id)}"></span>`).join('')}</div>` + (words ? `<p class="talk-line her same" title="${esc(clock(t.at))}, ${how}">${mark(words)}</p>` : '');
    }
    return out + `<p class="talk-line ${who}${same ? ' same' : ''}${t.hit ? ' hit' : ''}" title="${esc(clock(t.at))}, ${how}">${mark(t.text)}</p>`;
  };
  const html = (arr) => arr.map((t, i) => piece(t, arr[i - 1])).join('');

  const empty = () => {
    const her = app.state?.herName ? app.state.herName.split(' ')[0] : 'you';
    list.innerHTML = query
      ? `<p class="talk-empty">Nothing about “${esc(query)}” yet.</p>`
      : `<p class="talk-empty">Nothing said yet. Tap the microphone or type, ${esc(her)}, and it will all be here.</p>`;
  };

  const fillMedia = () => {
    for (const slot of list.querySelectorAll('.talk-media[data-media-id]:empty')) slot.append(mediaSlot(slot.dataset.mediaId));
    for (const slot of list.querySelectorAll('.talk-her-pic[data-pic-id]:empty')) slot.append(mediaSlot(slot.dataset.picId));
  };
  const render = () => {
    live = null;
    if (!turns.length) return empty();
    list.innerHTML = (more && !query ? '<div class="talk-more">Earlier…</div>' : '') + html(turns);
    fillMedia();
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
        list.scrollTop = list.scrollHeight;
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
    },
    { passive: true },
  );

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

  $('#talkType').onclick = () => {
    closeSheet('sheetTalk');
    $('#typeBar').classList.remove('hidden');
    $('#typeInput').focus();
  };

  return {
    // Something he shows while the sheet is open.
    media(item) {
      live = null;
      if (!isOpen('sheetTalk') || query || !item?.id) return;
      if (!turns.length) list.innerHTML = '';
      turns.push({ role: 'bear', text: '', media: item.id, at: new Date().toISOString(), via: 'live' });
      const box = document.createElement('div');
      box.className = 'talk-media';
      box.dataset.mediaId = item.id;
      box.append(renderMedia(item));
      list.append(box);
      list.scrollTop = list.scrollHeight;
    },
    open() {
      query = '';
      search.value = '';
      list.innerHTML = '<p class="talk-empty">…</p>';
      openSheet('sheetTalk');
      load();
    },
    // New words while the sheet is open: her line starts a new bubble; his reply fills one as it streams.
    live(who, text, { append = false } = {}) {
      // an empty caption marks a new turn: the next words start a new bubble
      if (!text?.trim()) {
        live = null;
        return;
      }
      if (!isOpen('sheetTalk') || query) return;
      const role = who === 'her' ? 'user' : 'bear';
      const last = turns[turns.length - 1];
      // the same turn still growing (streamed words), or a new one (e.g. something he says on his own)
      const continues = live && live.role === role && (append || text.startsWith(live.text.slice(0, 24)));
      if (continues) {
        live.text = text;
        live.el.innerHTML = esc(text);
      } else {
        if (last && last.role === role && last.text === text) return;
        const t = { role, text, at: new Date().toISOString(), via: 'live' };
        if (!turns.length) list.innerHTML = '';
        turns.push(t);
        list.insertAdjacentHTML('beforeend', piece(t, last));
        live = { role, text, el: list.lastElementChild };
      }
      const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 140;
      if (nearBottom) list.scrollTop = list.scrollHeight;
    },
  };
}
