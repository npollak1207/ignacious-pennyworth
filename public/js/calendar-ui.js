// Settings > Your calendar: connect the calendar's secret iCal address (only ever shown masked once saved)
// and choose how he uses it. The switches are saved with the rest of Settings.
import { $, api, toast, ago, macTodo } from './ui.js';

let wired = false;
let app = null;

export async function renderCalendar(a) {
  app = a;
  wire();
  renderGoogle();
  try {
    show(await api('/api/calendar'));
  } catch {
    $('#calInfo').textContent = 'The calendar settings did not load.';
  }
}

// Settings > Your Google account: once she signs in (on the computer he lives on), he reads her Gmail when she
// asks, puts events straight into her Google Calendar, and reads the calendar without the iCal address.
let google = null;
async function renderGoogle() {
  const info = $('#googleInfo');
  try {
    google = await api('/api/google');
  } catch {
    info.textContent = 'Could not check the Google account.';
    return;
  }
  const g = google;
  $('#googleConnect').classList.toggle('hidden', !g.configured || (g.connected && !g.broken && !g.more) || !g.here);
  $('#googleConnect').lastChild.textContent = g.broken ? 'Sign in again' : g.more ? 'Connect again' : 'Connect Google';
  $('#googleRemove').classList.toggle('hidden', !g.connected);
  $('#googleGroup').classList.toggle('hidden', !g.configured && !g.connected);
  macTodo('google', g.configured || g.connected ? null : 'your Google account (Google sign-in’s client details)');
  if (!g.configured) info.textContent = 'Not set up yet: Google sign-in needs its client details in the computer’s settings file first.';
  else if (g.broken) info.textContent = `Google stopped letting him in${g.email ? ` to ${g.email}` : ''}. Sign in again${g.here ? '' : ' on the computer he lives on'}.`;
  else if (!g.connected) info.textContent = g.here ? 'Sign in once and he can read your Gmail when you ask, write replies into your drafts (you send them), put plans straight into your Google Calendar, find, read and make files in your Google Drive, keep your to-do list in step with Google Tasks, know the birthdays in your contacts, and bring in photos you pick from Google Photos. You can disconnect any time.' : 'Open this page on the computer he lives on to connect it (Google only sends the sign-in back there).';
  else {
    info.textContent = `Connected${g.email ? ` as ${g.email}` : ''}${g.since ? ` ${ago(g.since)}` : ''}. ${[g.gmail && 'He can read your email when you ask', g.drafts && 'write replies into your drafts', g.calendar && 'put plans straight into your calendar', g.drive && 'find and make files in your Drive', g.tasks && 'keep your to-do list in step with Google Tasks', g.contacts && 'see birthdays in your contacts', g.photos && 'bring in photos you pick from Google Photos'].filter(Boolean).join('; ')}.`;
    // What one more sign-in would add.
    const missing = [!g.drafts && 'write email drafts', !g.drive && 'use your Google Drive', !g.tasks && 'use Google Tasks', !g.contacts && 'see birthdays in your contacts', !g.photos && 'bring in photos from Google Photos'].filter(Boolean);
    const said = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0];
    if (g.more) info.textContent += g.here ? ` Connect once more to let him ${said} too.` : ` To let him ${said} too, connect once more on the computer he lives on.`;
  }
  const cal = $('#calGroup');
  cal.classList.toggle('via-google', !!(g.connected && g.calendar && !g.broken));
}

function show(st) {
  const url = $('#calUrl');
  url.value = '';
  url.placeholder = st.connected ? st.address : 'https://calendar.google.com/…/basic.ics';
  $('#calUrlLabel').firstChild.textContent = st.connected ? 'Connected (the address stays hidden)' : 'Secret address in iCal format';
  $('#calConnect').lastChild.textContent = st.connected ? 'Replace' : 'Connect';
  $('#calRemove').classList.toggle('hidden', !st.connected);
  const sel = $('#calHeadsUpMin');
  sel.innerHTML = (st.choices || [10, 15, 30, 60]).map((m) => `<option value="${m}">${m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`} before</option>`).join('');
  sel.value = String(st.headsUpMin || 30);
  $('#calHeadsUps').checked = st.headsUps !== false;
  $('#calFollowUps').checked = st.followUps !== false;
  $('#calMorning').checked = st.morning !== false;
  const info = $('#calInfo');
  if (st.google && !st.address) {
    $('#calUrlLabel').firstChild.textContent = 'Reading your Google Calendar (an iCal address is not needed)';
    info.textContent = st.fetchedAt ? `Read ${ago(st.fetchedAt)}. ${st.upcoming} event${st.upcoming === 1 ? '' : 's'} in the next three weeks.` : 'Reading the calendar…';
  } else if (!st.connected) {
    info.innerHTML = 'In Google Calendar on a computer: <b>Settings</b> › your calendar › <b>Integrate calendar</b> › copy <b>Secret address in iCal format</b>, paste it here. He can only read it; the address stays on the computer.';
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
  $('#googleRemove').onclick = async () => {
    const b = $('#googleRemove');
    if (b.dataset.confirm !== '1') {
      b.dataset.confirm = '1';
      setTimeout(() => delete b.dataset.confirm, 4000);
      return toast('Tap again to disconnect Google');
    }
    delete b.dataset.confirm;
    try {
      await api('/api/google/disconnect', {});
      toast('Google disconnected');
    } catch (e) {
      toast(e.message);
    }
    renderGoogle();
  };
  // The switches save as she changes them, like the rest of Settings.
  const saveChoices = () =>
    api('/api/calendar', {
      headsUps: $('#calHeadsUps').checked,
      headsUpMin: +$('#calHeadsUpMin').value || 30,
      followUps: $('#calFollowUps').checked,
      morning: $('#calMorning').checked,
    })
      .then(() => app?.panels?.saved?.())
      .catch(() => toast('The calendar choices were not saved'));
  for (const id of ['#calHeadsUps', '#calHeadsUpMin', '#calFollowUps', '#calMorning']) $(id).onchange = saveChoices;
}

