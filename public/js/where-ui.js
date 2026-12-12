// Settings > Where you are (her places, place reminders, her phone on the home Wi-Fi, when to leave), Birthdays,
// and her to-do list kept in step with Google Tasks. And, while the app is open on her phone and she allows it,
// her position now and then (moved 100 m, or every 5 minutes) for place reminders. See server/location.js,
// server/birthdays.js, server/gtasks.js.
import { $, esc, api, toast } from './ui.js';
import { icon } from './icons.js';
import { deviceKind } from './presence-ui.js';

const onPhone = () => ['phone', 'tablet'].includes(deviceKind());
let wired = false;
let st = null;

// ---------- her position, while the app is open ----------
let watchId = null;
let sent = null;
function metres(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371e3 * Math.asin(Math.sqrt(h));
}
function send(pos) {
  const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy };
  const now = Date.now();
  if (sent && now - sent.at < 5 * 60_000 && metres(sent, p) < 100) return;
  sent = { ...p, at: now };
  api('/api/location', p).catch(() => {});
}
function follow(on) {
  if (!on || document.hidden || !navigator.geolocation || !onPhone()) {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    return;
  }
  if (watchId != null) return;
  sent = null;
  watchId = navigator.geolocation.watchPosition(send, () => {}, { enableHighAccuracy: false, maximumAge: 60_000, timeout: 30_000 });
}
export async function startWhere() {
  try {
    st = await api('/api/location');
  } catch {
    return;
  }
  follow(st.share);
  document.addEventListener('visibilitychange', () => follow(st?.share));
}

// ---------- Settings ----------
export async function renderWhere() {
  wire();
  try {
    st = await api('/api/location');
  } catch {
    $('#whereInfo').textContent = 'Could not check.';
    return;
  }
  draw();
  renderBirthdays();
  renderTasksLink();
}

function draw() {
  const s = st;
  $('#whereShare').checked = !!s.share;
  $('#placeHere').classList.toggle('hidden', !s.share || !onPhone());
  const here = s.at ? ` Right now: at ${s.at.place}${s.at.via === 'wifi' ? ' (your phone is on the Wi-Fi there)' : ''}.` : '';
  $('#whereInfo').textContent = `Save your places and he can remind you of things when you get there or leave (“when I get home, remind me to…”). He only knows where you are while the app is open on your phone and this is on, or from your phone being on the Wi-Fi of a place you pick below. Only your last position is kept, on this computer.${here}`;
  $('#placeList').innerHTML = s.places
    .map((p) => `<div class="mem" data-id="${esc(p.id)}"><p>${esc(p.name)}<small>${esc(p.address || 'Set from where you were')}${s.wifiPlace === p.id ? ' · your phone on the Wi-Fi here' : ''}</small></p><button type="button" class="del" aria-label="Remove ${esc(p.name)}" title="Remove">${icon('trash')}</button></div>`)
    .join('');
  for (const row of $('#placeList').querySelectorAll('.mem'))
    row.querySelector('.del').onclick = () => change(() => api(`/api/location/places/${encodeURIComponent(row.dataset.id)}`, undefined, 'DELETE'));
  const wifi = $('#whereWifi');
  wifi.innerHTML = `<option value="">Not used</option>${s.places.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}`;
  wifi.value = s.wifiPlace || '';
  $('#whereWifiLabel').classList.toggle('hidden', !s.places.length);
  $('#whereLeave').checked = s.leaveAlerts !== false;
  $('#whereTravel').value = s.travel || 'DRIVE';
  $('#placeReminders').innerHTML = s.reminders.length
    ? `<p class="fine">Waiting to go off:</p>${s.reminders
        .map((r) => `<div class="mem" data-id="${esc(r.id)}"><p>${esc(r.text)}<small>${r.on === 'leave' ? 'Leaving' : 'Getting to'} ${esc(r.place)}${r.repeat ? ', every time' : ''}</small></p><button type="button" class="del" aria-label="Cancel it" title="Cancel">${icon('trash')}</button></div>`)
        .join('')}`
    : '';
  for (const row of $('#placeReminders').querySelectorAll('.mem'))
    row.querySelector('.del').onclick = () => change(() => api(`/api/location/reminders/${encodeURIComponent(row.dataset.id)}`, undefined, 'DELETE'));
}

async function change(fn) {
  try {
    st = await fn();
    draw();
    follow(st.share);
  } catch (e) {
    toast(e.message);
  }
}

function wire() {
  if (wired) return;
  wired = true;
  $('#whereShare').onchange = async (e) => {
    const on = e.target.checked;
    // Ask the phone first (its own permission prompt), from her tap.
    if (on && onPhone() && navigator.geolocation) {
      const ok = await new Promise((res) => navigator.geolocation.getCurrentPosition(() => res(true), (err) => res(err.code !== 1), { timeout: 20_000, maximumAge: 60_000 }));
      if (!ok) {
        e.target.checked = false;
        return toast('Your phone did not allow it: allow location for this app in its settings first');
      }
    }
    change(() => api('/api/location/settings', { share: on }));
  };
  $('#whereLeave').onchange = (e) => change(() => api('/api/location/settings', { leaveAlerts: e.target.checked }));
  $('#whereTravel').onchange = (e) => change(() => api('/api/location/settings', { travel: e.target.value }));
  $('#whereWifi').onchange = (e) => {
    if (e.target.value && !onPhone()) toast('Do this on your phone, at that place, so he knows which phone to look for');
    change(() => api('/api/location/settings', { wifiPlace: e.target.value || null, phone: onPhone() }));
  };
  const add = async (here) => {
    const name = $('#placeName').value.trim();
    const address = $('#placeAddr').value.trim();
    if (!name) return toast('Give the place a name first (Home, Work…)');
    if (!here && !address) return toast('Write its address, or use where you are now');
    try {
      st = await api('/api/location/places', { name, address, here });
      $('#placeName').value = '';
      $('#placeAddr').value = '';
      draw();
      toast(`${name} saved`);
    } catch (e) {
      toast(e.message);
    }
  };
  $('#placeAdd').onclick = () => add(false);
  $('#placeHere').onclick = () => add(true);

  $('#bdayRemind').onchange = (e) => api('/api/birthdays', { remind: e.target.checked }).then(birthdayInfo).catch((x) => toast(x.message));
  $('#bdayEveryone').onchange = (e) => api('/api/birthdays', { everyone: e.target.checked }).then(birthdayInfo).catch((x) => toast(x.message));
  $('#bdayImport').onclick = async () => {
    $('#bdayInfo').textContent = 'Looking in your Google Contacts…';
    try {
      const b = await api('/api/birthdays/import', {});
      birthdayInfo(b);
      toast(`${b.got} birthday${b.got === 1 ? '' : 's'} found`);
    } catch (e) {
      toast(e.message);
      renderBirthdays();
    }
  };
  $('#bdayForget').onclick = () => api('/api/birthdays', { forget: true }).then(birthdayInfo).catch((x) => toast(x.message));

  $('#gtasksLink').onclick = async () => {
    $('#gtasksInfo').textContent = 'Linking…';
    try {
      const r = await api('/api/gtasks', { list: $('#gtasksList').value, google: $('#gtasksGoogle').value });
      toast(`Linked${r.added ? `: ${r.added} came in from Google Tasks` : ''}`);
    } catch (e) {
      toast(e.message);
    }
    renderTasksLink();
  };
  $('#gtasksUnlink').onclick = () => api('/api/gtasks', undefined, 'DELETE').then(renderTasksLink).catch((x) => toast(x.message));
}

// ---------- birthdays ----------
async function renderBirthdays() {
  try {
    birthdayInfo(await api('/api/birthdays'));
  } catch {
    $('#bdayInfo').textContent = 'Could not check.';
  }
}
function birthdayInfo(b) {
  $('#bdayRemind').checked = b.remind !== false;
  $('#bdayEveryone').checked = !!b.everyone;
  $('#bdayEveryoneRow').classList.toggle('hidden', !b.contacts);
  $('#bdayImport').classList.toggle('hidden', !b.canImport);
  $('#bdayImport').lastChild.textContent = b.contacts ? 'Look again in Google Contacts' : 'Bring in birthdays from Google Contacts';
  $('#bdayForget').classList.toggle('hidden', !b.contacts);
  const next = (b.next || []).slice(0, 3).map((d) => `${d.who}${d.what === 'anniversary' ? ' (anniversary)' : ''} ${d.days === 0 ? 'today' : d.days === 1 ? 'tomorrow' : `in ${d.days} days`}`);
  $('#bdayInfo').textContent = `From the people in his map of your life${b.contacts ? ` and ${b.contacts} birthday${b.contacts === 1 ? '' : 's'} from your Google Contacts (reminders for the ${b.starred} you starred and the people close to you)` : ''}.${next.length ? ` Next: ${next.join(', ')}.` : ' Tell him someone’s birthday and he will remember it.'}`;
}

// ---------- Google Tasks ----------
async function renderTasksLink() {
  let g;
  try {
    g = await api('/api/gtasks');
  } catch {
    return $('#gtasksRow').classList.add('hidden');
  }
  $('#gtasksRow').classList.toggle('hidden', !g.ready);
  if (!g.ready) return;
  $('#gtasksList').innerHTML = g.lists.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  $('#gtasksGoogle').innerHTML = (g.googleLists || []).map((l) => `<option value="${esc(l.id)}">${esc(l.title)}</option>`).join('');
  const linked = g.linked;
  $('#gtasksList').closest('.row').classList.toggle('hidden', linked || !g.lists.length);
  $('#gtasksLink').classList.toggle('hidden', linked || !g.lists.length);
  $('#gtasksUnlink').classList.toggle('hidden', !linked);
  $('#gtasksInfo').textContent = linked
    ? `Your ${g.list} list is kept in step with “${g.google}” in Google Tasks, both ways${g.error ? ` (the last try did not work: ${g.error})` : ''}.`
    : g.lists.length
      ? 'Keep one of your lists (your to-do list) in step with Google Tasks, both ways.'
      : 'Make a to-do list with him first; then it can be kept in step with Google Tasks.';
}
