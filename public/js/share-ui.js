// Things she shares with him from other apps (the Android share sheet lands on /?shared=<id>): a card shows
// what she shared while he reacts to it (he sees the picture; for a link, the page's title and description
// fetched by the server), with quick ways to keep it. Also the journal's "Shared" tab.
import { $, esc, api, toast, ago } from './ui.js';
import { icon } from './icons.js';

const NOTES = { locked: 'Let yourself in first, then share it again.', empty: 'There was nothing in that share.', toobig: 'That was too big to share with him.' };

export async function openShared(app, id) {
  history.replaceState(null, '', location.pathname);
  if (!/^s[a-z0-9]+$/.test(id)) return NOTES[id] && toast(NOTES[id]);
  let r;
  try {
    r = await api(`/api/shared/${id}`);
  } catch {
    return toast('That shared item could not be opened');
  }
  const it = r.item;
  card(app, it);
  let photo = null;
  if (it.image) photo = await shrink(it.image).catch(() => null);
  if (app.sleepy) return;
  app.photos = photo ? [{ data: photo, mime: 'image/jpeg' }] : [];
  const sending = app.send(r.prompt + (it.image && !photo ? '\n(The picture could not be opened on this device.)' : ''));
  app.caption('her', `Shared: ${titleOf(it)}`);
  await sending;
}

function titleOf(it) {
  return it.preview?.title || it.title || (it.kind === 'image' ? 'a picture' : it.url ? new URL(it.url).hostname.replace(/^www\./, '') : it.text) || 'something';
}

// A picture made small enough to send (a long side of 1024 pixels, JPEG), as base64.
async function shrink(src, max = 1024) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * s));
  c.height = Math.max(1, Math.round(img.naturalHeight * s));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82).split(',')[1];
}

function card(app, it) {
  $('#shareCard')?.remove();
  const el = document.createElement('div');
  el.id = 'shareCard';
  el.className = 'share-card';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', `Shared with ${app.nick}`);
  const thumb = it.image ? `<img class="sc-thumb" src="${esc(it.image)}" alt="">` : `<span class="sc-thumb sc-ico">${icon(it.url ? 'globe' : 'mail')}</span>`;
  const sub = it.url ? it.preview?.site || new URL(it.url).hostname.replace(/^www\./, '') : it.kind === 'image' ? (it.text ? `“${it.text}”` : '') : '';
  el.innerHTML = `${thumb}<div class="sc-body"><span class="n-kind">Shared with ${esc(app.nick)}</span><p>${esc(titleOf(it))}</p>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
    <button type="button" class="n-x" aria-label="Close">${icon('close')}</button>
    <div class="sc-btns"><button type="button" class="ghost" data-k="remember">Remember it</button><button type="button" class="ghost" data-k="add">Add to a skill</button><button type="button" class="ghost" data-k="skill">Make a skill</button></div>`;
  const say = { remember: 'Please remember this one for me.', add: 'Could you add it to one of your skills or lists?', skill: 'Could you build a little skill from it?' };
  for (const b of el.querySelectorAll('[data-k]')) {
    b.onclick = () => {
      app.send(say[b.dataset.k]);
      el.remove();
    };
  }
  el.querySelector('.n-x').onclick = () => el.remove();
  $('#app').appendChild(el);
}

// ---------- the journal ----------
export async function renderShared(body, app) {
  body.innerHTML = '<p class="muted">Opening…</p>';
  let items = [];
  try {
    items = (await api('/api/shared')).items || [];
  } catch {}
  if (!items.length) {
    body.innerHTML = `<p class="muted">Nothing shared yet. In any app on your phone, tap Share and pick ${esc(app.nick)}: a photo, a link, a recipe, a song.</p>`;
    return;
  }
  body.innerHTML = items
    .map((x) => {
      const thumb = x.image ? `<img class="sh-thumb" src="${esc(x.image)}" alt="" loading="lazy">` : `<span class="sh-thumb sc-ico">${icon(x.url ? 'globe' : 'mail')}</span>`;
      const title = esc(titleOf(x));
      const head = x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${title}</a>` : title;
      return `<div class="mem shared" data-id="${esc(x.id)}">${thumb}<p>${head}${x.reaction ? `<span class="sh-said">${esc(x.reaction)}</span>` : ''}<small>${esc(ago(x.at))}${x.text && x.kind !== 'text' ? ` · “${esc(x.text.slice(0, 80))}”` : ''}</small></p><button type="button" class="del" aria-label="Remove" title="Remove">${icon('trash')}</button></div>`;
    })
    .join('');
  for (const row of body.querySelectorAll('.shared')) {
    row.querySelector('.del').onclick = async () => {
      if (row.dataset.confirm !== '1') {
        row.dataset.confirm = '1';
        return toast('Tap again to remove it');
      }
      try {
        await api(`/api/shared/${row.dataset.id}`, undefined, 'DELETE');
      } catch (e) {
        return toast(e.message);
      }
      row.remove();
    };
  }
}
