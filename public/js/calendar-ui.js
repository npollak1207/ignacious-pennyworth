// Settings > Her calendar: connect the calendar's secret iCal address (only ever shown masked once saved)
// and choose how he uses it. The switches are saved with the rest of Settings.
import { $, api, toast, ago } from './ui.js';

let wired = false;
let app = null;

export async function renderCalendar(a) {
  app = a;
  wire();
  try {
    show(await api('/api/calendar'));
  } catch {
    $('#calInfo').textContent = 'The calendar settings did not load.';
  }
}

function show(st) {
  const url = $('#calUrl');
  url.value = '';
  url.placeholder = st.connected ? st.address : 'https://calendar.google.com/…/basic.ics';
  $('#calUrlLabel').firstChild.textContent = st.connected ? 'Connected (the address stays hidden)' : 'Secret address in iCal format';
  $('#calConnect').lastChild.textContent = st.connected ? 'Replace' : 'Connect';
  $('#calRemove').classList.toggle('hidden', !st.connected);
  const sel = $('#calHeadsUpMin');
  sel.innerHTML = (st.choices || [10, 15, 30, 60]).map((m) => `<option value="${m}">${m < 60 ? `${m} min` : `${m / 60} h${m % 60 ? ` ${m % 60} min` : ''}`} before</option>`).join('');
  sel.value = String(st.headsUpMin || 30);
  $('#calHeadsUps').checked = st.headsUps !== false;
  $('#calFollowUps').checked = st.followUps !== false;
  $('#calMorning').checked = st.morning !== false;
  const info = $('#calInfo');
  if (!st.connected) {
    info.innerHTML = 'In Google Calendar on a computer: <b>Settings</b> › her calendar › <b>Integrate calendar</b> › copy <b>Secret address in iCal format</b>, paste it here. He can only read it; the address stays on the computer.';
  } else if (st.error) {
    info.textContent = `Couldn’t read it just now: ${st.error}`;
  } else if (!st.fetchedAt) {
    info.textContent = 'Reading the calendar…';
  } else {
    const today = st.today?.length ? ` Today: ${st.today.map((e) => e.title).slice(0, 3).join(', ')}${st.today.length > 3 ? '…' : ''}.` : ' Nothing on today.';
    info.textContent = `Read ${ago(st.fetchedAt)}. ${st.upcoming} event${st.upcoming === 1 ? '' : 's'} in the next three weeks.${today}`;
  }
}

function wire() {
  if (wired) return;
  wired = true;
  $('#calConnect').onclick = async () => {
    const v = $('#calUrl').value.trim();
    if (!v) {
      toast('Paste the secret address first');
      return $('#calUrl').focus();
    }
    const b = $('#calConnect');
    b.disabled = true;
    $('#calInfo').textContent = 'Reading the calendar…';
    try {
      const r = await api('/api/calendar', { url: v });
      show(r.status);
      toast(r.status.error ? 'Saved, but it could not be read yet' : 'Calendar connected');
      app?.bear.act('nod');
    } catch (e) {
      toast(e.message);
      $('#calInfo').textContent = e.message;
    } finally {
      b.disabled = false;
    }
  };
  $('#calRemove').onclick = async () => {
    const b = $('#calRemove');
    if (b.dataset.confirm !== '1') {
      b.dataset.confirm = '1';
      setTimeout(() => delete b.dataset.confirm, 4000);
      return toast('Tap again to disconnect the calendar');
    }
    delete b.dataset.confirm;
    try {
      show((await api('/api/calendar', { url: '' })).status);
      toast('Calendar disconnected');
    } catch (e) {
      toast(e.message);
    }
  };
  // The switches go with the main Save button.
  $('#settingsForm').addEventListener('submit', () => {
    api('/api/calendar', {
      headsUps: $('#calHeadsUps').checked,
      headsUpMin: +$('#calHeadsUpMin').value || 30,
      followUps: $('#calFollowUps').checked,
      morning: $('#calMorning').checked,
    }).catch(() => toast('The calendar choices were not saved'));
  });
}

