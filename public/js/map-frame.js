// The map inside a places card (map.html#<media id>): Google's map, fitted to the places he found, with a numbered
// pin for each (the same numbers as the list on the card). Tapping a pin shows the place with a Directions button
// and tells the card, which marks that place in its list; tapping a place in the list moves the map to its pin.
// If the map cannot load (no key, a key Google refuses), the card is told and hides the map.
const id = decodeURIComponent(location.hash.slice(1));
const parentOrigin = location.origin;
const tell = (msg) => parent !== window && parent.postMessage({ ...msg, type: `brumm-map-${msg.type}`, id }, parentOrigin);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const web = (u) => (/^https:\/\//.test(u || '') ? u : '');

function failed(why, e) {
  console.warn('map not shown:', why, e?.message || '');
  tell({ type: 'failed', why });
}
// Google calls this when it refuses the key.
window.gm_authFailure = () => failed('key');

function loadGoogle(key) {
  return new Promise((ok, no) => {
    window.__mapReady = ok;
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__mapReady&language=en`;
    s.async = true;
    s.onerror = () => no(new Error('map script'));
    document.head.append(s);
  });
}

async function main() {
  const [item, k] = await Promise.all([fetch(`/api/media/${encodeURIComponent(id)}`).then((r) => r.json()), fetch('/api/maps/key').then((r) => (r.ok ? r.json() : null))]);
  // n: the place's number on the card's list (kept, even if one of them has no position)
  const places = (item?.card?.places || []).map((p, n) => ({ ...p, n })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!places.length || !k?.key) return failed('nothing');
  await loadGoogle(k.key);
  const [{ Map, OverlayView }, { LatLngBounds, LatLng }] = await Promise.all([google.maps.importLibrary('maps'), google.maps.importLibrary('core')]);
  const map = new Map(document.getElementById('map'), {
    disableDefaultUI: true,
    zoomControl: true,
    gestureHandling: 'cooperative', // in a scrolling chat, one finger scrolls the chat; two move the map
    clickableIcons: false,
    keyboardShortcuts: false,
    // only his pins: other businesses' labels are hidden
    styles: [
      { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
      { featureType: 'poi', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
    ],
  });
  const bounds = new LatLngBounds();
  for (const p of places) bounds.extend({ lat: p.lat, lng: p.lng });
  if (places.length === 1) {
    map.setCenter(bounds.getCenter());
    map.setZoom(15);
  } else map.fitBounds(bounds, { top: 40, right: 30, bottom: 30, left: 30 });

  const info = document.getElementById('info');
  const pins = [];
  let picked = -1;
  const pick = (i, { pan = false, quiet = false } = {}) => {
    picked = i;
    pins.forEach((pin, j) => pin.el.classList.toggle('on', j === i));
    const p = places[i];
    if (!p) {
      info.hidden = true;
      return;
    }
    const state = p.open === true ? '<span class="open">Open</span>' : p.open === false ? '<span class="closed">Closed</span>' : '';
    const meta = [state, p.rating ? `${p.rating.toFixed(1)} ★` : '', esc(p.type)].filter(Boolean).join(' · ');
    info.innerHTML = `<div class="t"><div class="n">${p.n + 1}. ${esc(p.name)}</div><div class="m">${meta || esc(p.address)}</div></div>
      ${web(p.directions) ? `<a href="${esc(web(p.directions))}" target="_blank" rel="noopener noreferrer">Directions</a>` : ''}
      <button type="button" aria-label="Close">×</button>`;
    info.querySelector('button').onclick = () => pick(-1);
    info.hidden = false;
    if (pan) map.panTo({ lat: p.lat, lng: p.lng });
    if (!quiet) tell({ type: 'pick', n: p.n });
  };

  class Pin extends OverlayView {
    constructor(p, i) {
      super();
      this.p = p;
      this.el = document.createElement('button');
      this.el.type = 'button';
      this.el.className = 'pin';
      this.el.setAttribute('aria-label', `${p.n + 1}. ${p.name}`);
      this.el.innerHTML = `<b><i>${p.n + 1}</i></b>`;
      this.el.addEventListener('click', (e) => {
        e.stopPropagation();
        pick(i);
      });
    }
    onAdd() {
      this.getPanes().overlayMouseTarget.append(this.el);
    }
    draw() {
      const pt = this.getProjection().fromLatLngToDivPixel(new LatLng(this.p.lat, this.p.lng));
      if (pt) this.el.style.cssText = `left:${pt.x}px;top:${pt.y}px`;
    }
    onRemove() {
      this.el.remove();
    }
  }
  places.forEach((p, i) => {
    const pin = new Pin(p, i);
    pin.setMap(map);
    pins.push(pin);
  });
  map.addListener('click', () => picked >= 0 && pick(-1));

  addEventListener('message', (e) => {
    if (e.origin !== parentOrigin || e.data?.type !== 'brumm-map-focus') return;
    const i = places.findIndex((p) => p.n === +e.data.n);
    if (i >= 0) pick(i, { pan: true, quiet: true });
  });
  tell({ type: 'ready', n: places.length });
}

main().catch((e) => failed('error', e));
