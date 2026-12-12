// Settings > Home: her lights (Philips Hue, paired on the home Wi-Fi by pressing the bridge's button) and her
// music (Spotify, connected once on the computer he lives on). See server/home.js.
import { $, api, toast, macTodo } from './ui.js';

let wired = false;

export async function renderHome() {
  wire();
  let h;
  try {
    h = await api('/api/home');
  } catch {
    $('#homeInfo').textContent = 'Could not check the lights and music.';
    return;
  }
  const hue = h.hue || {};
  $('#hueFind').classList.toggle('hidden', !!hue.connected);
  $('#huePairRow').classList.toggle('hidden', !!hue.connected);
  $('#hueRemove').classList.toggle('hidden', !hue.connected);
  $('#hueInfo').textContent = hue.connected
    ? `Connected to the bridge at ${hue.ip}. Ask him: “lights down”, “make it cosy”, “something pink”.`
    : 'Without it he dims the lights in his own room. With a Philips Hue bridge on your Wi-Fi he changes yours too: find it, press the round button on the bridge, then Pair.';
  const sp = h.spotify || {};
  $('#spotifyConnect').classList.toggle('hidden', !sp.available || sp.connected || !h.here);
  $('#spotifyRemove').classList.toggle('hidden', !sp.connected);
  $('#spotifyInfo').classList.toggle('hidden', !sp.available && !sp.connected);
  macTodo('spotify', sp.available || sp.connected ? null : 'Spotify (a Spotify app’s client id)');
  $('#spotifyInfo').textContent = sp.connected
    ? 'Connected. Ask him to play something; Spotify has to be open on one of your devices (and it needs Premium).'
    : h.here
        ? 'Connect once and he can play, pause and skip your music.'
        : 'Open this page on the computer he lives on to connect it.';
}

function wire() {
  if (wired) return;
  wired = true;
  $('#hueFind').onclick = async () => {
    $('#hueInfo').textContent = 'Looking for your bridge…';
    const r = await api('/api/home/hue/find', {}).catch(() => null);
    if (r?.bridges?.length) {
      $('#hueIp').value = r.bridges[0];
      $('#hueInfo').textContent = `Found one at ${r.bridges[0]}. Press the round button on top of the bridge, then tap Pair.`;
    } else $('#hueInfo').textContent = r?.error || 'No bridge found. Type its address (in the Hue app: Settings > Bridges > the bridge).';
  };
  $('#huePair').onclick = async () => {
    const ip = $('#hueIp').value.trim();
    const r = await api('/api/home/hue/pair', { ip }).catch((e) => ({ ok: false, error: e.message }));
    if (r.ok) {
      toast('Lights connected');
      renderHome();
    } else $('#hueInfo').textContent = r.error || 'That did not work.';
  };
  $('#hueRemove').onclick = async () => {
    await api('/api/home/hue', null, 'DELETE').catch(() => {});
    renderHome();
  };
  $('#spotifyRemove').onclick = async () => {
    await api('/api/home/spotify', null, 'DELETE').catch(() => {});
    renderHome();
  };
}
