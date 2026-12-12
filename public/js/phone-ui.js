// Settings > His phone line (server/phone.js): her mobile number, whether a call she misses in the app rings her
// real phone, and whether she can text him. And Settings > Your voice (server/voiceid.js): she reads a
// few sentences aloud once, so in a voice chat he can tell when someone else is talking.
import { $, api, toast, macTodo } from './ui.js';

let wired = false;
let app = null;

export async function renderPhone(theApp) {
  app = theApp;
  wire();
  let p;
  try {
    p = await api('/api/phone');
  } catch {
    $('#phoneInfo').textContent = 'Could not check his phone line.';
    return;
  }
  // Without the phone service's keys on the Mac there is nothing she can do here: hidden, and noted for whoever
  // looks after him under Behind the scenes.
  $('#phoneGroup').classList.toggle('hidden', !p.keys);
  macTodo('phone', p.keys ? null : 'his phone line (a Twilio account and its three keys)');
  $('#phoneNumber').value = p.herPhone || '';
  $('#phoneRing').checked = p.ring;
  $('#phoneTexts').checked = p.texts;
  $('#phoneTest').classList.toggle('hidden', !p.ready);
  $('#phoneInfo').textContent = !p.herPhone
      ? 'His number is ready. Add your mobile number (with the country code, like +1 515 555 0123), and he can text and ring you.'
      : `Ready. Today: ${p.today.calls} of ${p.limits.calls} calls and ${p.today.texts} of ${p.limits.texts} texts. Ask him: “text me that list”, “ring me at 7 to wake me”. Text his number and he texts back.`;
  await renderVoice();
}

async function renderVoice() {
  let v;
  try {
    v = await api('/api/voiceprint');
  } catch {
    return;
  }
  $('#voiceInfo').textContent = v.known
    ? `He knows your voice (taught ${new Date(v.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}). In a voice chat, if someone else talks to him, he is warm with them but keeps your private things to himself. It tells most voices from yours, but not one very like yours.`
    : 'Read a few sentences to him once, and in a voice chat he can tell when someone else is talking. It is worked out on the computer he lives on; only a few numbers about your voice are kept.';
  $('#voiceTeach').lastChild.textContent = v.known ? 'Teach it again' : 'Teach him my voice';
  $('#voiceForget').classList.toggle('hidden', !v.known);
}

const SENTENCES = [
  'The quick brown fox jumps over the lazy dog, and then it naps in the sun.',
  'I would like a cup of tea, some toast with honey, and a quiet afternoon.',
  'When the snow falls softly, the whole town goes still and the lights glow warm.',
  'Tell me a story about a little bear who finds a map under his pillow.',
];
const SECONDS = 16;

async function teach() {
  if (app?.session?.on) return toast('Finish the voice chat first');
  const box = $('#voiceBox');
  const chunks = [];
  try {
    await app.audio.startMic((pcm) => chunks.push(new Int16Array(pcm)));
  } catch {
    return toast('He could not use the microphone');
  }
  box.classList.remove('hidden');
  box.innerHTML = `<p class="fine">Read these aloud, in your normal voice:</p>${SENTENCES.map((s) => `<p class="voice-line">${s}</p>`).join('')}<p class="fine" id="voiceLeft">${SECONDS} seconds…</p>`;
  $('#voiceTeach').disabled = true;
  let left = SECONDS;
  await new Promise((done) => {
    const t = setInterval(() => {
      left--;
      const l = $('#voiceLeft');
      if (l) l.textContent = left > 0 ? `${left} seconds…` : 'Learning your voice…';
      if (left <= 0) clearInterval(t), done();
    }, 1000);
  });
  app.audio.stopMic();
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Int16Array(n);
  let o = 0;
  for (const c of chunks) all.set(c, o), (o += c.length);
  const bytes = new Uint8Array(all.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  try {
    await api('/api/voiceprint', { pcm: btoa(bin) });
    toast('He knows your voice now');
  } catch (e) {
    toast(e.message);
  }
  box.classList.add('hidden');
  box.innerHTML = '';
  $('#voiceTeach').disabled = false;
  renderVoice();
}

function wire() {
  if (wired) return;
  wired = true;
  const save = async (patch, ok) => {
    try {
      await api('/api/config', patch);
      if (ok) toast(ok);
      renderPhone(app);
    } catch (e) {
      toast(e.message);
    }
  };
  $('#phoneSave').onclick = () => {
    const n = $('#phoneNumber').value.replace(/[\s().-]/g, '');
    if (n && !/^\+[1-9]\d{6,14}$/.test(n)) return toast('Start with + and the country code, like +1 515 555 0123');
    save({ herPhone: n }, n ? 'Saved your number' : 'Your number is gone');
  };
  $('#phoneRing').onchange = (e) => save({ phoneRing: e.target.checked });
  $('#phoneTexts').onchange = (e) => save({ phoneTexts: e.target.checked });
  $('#phoneTest').onclick = async () => {
    try {
      await api('/api/phone/test', {});
      toast('He texted you');
    } catch (e) {
      toast(e.message);
    }
  };
  $('#voiceTeach').onclick = () => teach();
  $('#voiceForget').onclick = async () => {
    try {
      await api('/api/voiceprint', undefined, 'DELETE');
      toast('He forgot your voice');
      renderVoice();
    } catch (e) {
      toast(e.message);
    }
  };
}
