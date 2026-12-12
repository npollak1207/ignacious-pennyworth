// Passkeys: unlock with a fingerprint or face instead of the secret word (which keeps working).
// Settings > "Add a passkey for this device"; the lock screen shows "Unlock with fingerprint" when this
// address has one. Each address the bear is opened at (.local at home, .ts.net through Tailscale,
// localhost on the Mac) needs its own passkey; numeric addresses can't have one.
import { $, esc, api, toast, ago, lockSays } from './ui.js';
import { icon } from './icons.js';

const toBuf = (s) => {
  const b = String(s).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b + '='.repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer;
};
const toB64 = (buf) => {
  let s = '';
  for (const x of new Uint8Array(buf)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function creationOptions(o) {
  if (PublicKeyCredential.parseCreationOptionsFromJSON) return PublicKeyCredential.parseCreationOptionsFromJSON(o);
  return { ...o, challenge: toBuf(o.challenge), user: { ...o.user, id: toBuf(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: toBuf(c.id) })) };
}
export function requestOptions(o) {
  if (PublicKeyCredential.parseRequestOptionsFromJSON) return PublicKeyCredential.parseRequestOptionsFromJSON(o);
  return { ...o, challenge: toBuf(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: toBuf(c.id) })) };
}
export function credentialJSON(cred) {
  try {
    if (typeof cred.toJSON === 'function') return cred.toJSON();
  } catch {}
  const r = cred.response;
  const base = { id: cred.id, rawId: toB64(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults?.() || {}, authenticatorAttachment: cred.authenticatorAttachment || undefined };
  if (r.attestationObject) return { ...base, response: { clientDataJSON: toB64(r.clientDataJSON), attestationObject: toB64(r.attestationObject), transports: r.getTransports?.() || [] } };
  return { ...base, response: { clientDataJSON: toB64(r.clientDataJSON), authenticatorData: toB64(r.authenticatorData), signature: toB64(r.signature), userHandle: r.userHandle ? toB64(r.userHandle) : undefined } };
}

export const passkeysSupported = () => !!window.PublicKeyCredential && window.isSecureContext;

function deviceLabel() {
  const ua = navigator.userAgent;
  if (/Pixel/i.test(ua)) return 'Pixel phone';
  if (/Android/i.test(ua)) return 'Android phone';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Macintosh/i.test(ua)) return 'Mac';
  return 'Computer';
}

// ---------- the lock screen ----------
export async function setupLock() {
  const q = new URLSearchParams(location.search).get('shared');
  if (q === 'locked') {
    lockSays('Let yourself in first, then share it again.');
  }
  if (!passkeysSupported()) return;
  let st;
  try {
    st = await api('/api/passkeys/status');
  } catch {
    return;
  }
  if (!st.available) return;
  const b = $('#lockPasskey');
  b.innerHTML = `${icon('lock')}Unlock with fingerprint`;
  b.classList.remove('hidden');
  b.onclick = unlock;
}

async function unlock() {
  const b = $('#lockPasskey');
  b.disabled = true;
  try {
    const opts = await api('/api/passkeys/login/options', {});
    const cred = await navigator.credentials.get({ publicKey: requestOptions(opts) });
    await api('/api/passkeys/login/verify', { response: credentialJSON(cred) });
    location.replace(location.pathname);
  } catch (e) {
    if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') lockSays('Not this time. Try again, or use the secret word.');
    else lockSays(e?.status === 429 ? e.message : e?.data?.error || 'Your fingerprint didn’t work this time. Use the secret word.');
  } finally {
    b.disabled = false;
  }
}

// ---------- Settings ----------
let wired = false;
export async function renderPasskeys(app) {
  const info = $('#pkInfo');
  const add = $('#pkAdd');
  if (!wired) {
    wired = true;
    add.onclick = () => addPasskey(app);
  }
  add.classList.add('hidden');
  if (!passkeysSupported()) {
    info.textContent = /^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) || location.protocol !== 'https:' ? 'Passkeys need the bear’s secure address by name (the .local one at home, or the .ts.net one through Tailscale).' : 'This browser can’t use passkeys.';
    $('#pkList').innerHTML = '';
    return;
  }
  let r;
  try {
    r = await api('/api/passkeys');
  } catch {
    info.textContent = 'Passkeys did not load.';
    return;
  }
  list(r.passkeys, app);
  // (no secret word: nothing to unlock, so nothing to show her)
  $('#pkGroup').classList.toggle('hidden', !r.enabled && !r.passkeys.length);
  if (!r.enabled) {
    info.textContent = 'There is no secret word yet, so only this computer can open the bear and there is nothing to unlock.';
  } else if (!r.here.supported) {
    info.textContent = r.here.why;
  } else {
    const mine = r.passkeys.filter((p) => p.here).length;
    info.innerHTML = `Unlock with your fingerprint or face instead of the secret word (which keeps working). Each address needs its own passkey; this one is <b>${esc(r.here.rpID)}</b>${mine ? ` and has ${mine === 1 ? 'one' : mine}` : ''}.`;
    add.classList.remove('hidden');
  }
}

function list(items, app) {
  const el = $('#pkList');
  el.innerHTML = items
    .map((p) => `<div class="mem pk" data-id="${esc(p.id)}"><p>${esc(p.label)}<small>${esc(p.rpID)}${p.here ? ' · this address' : ''} · added ${esc(ago(p.createdAt))}${p.lastUsedAt ? ` · used ${esc(ago(p.lastUsedAt))}` : ''}</small></p><button type="button" class="del" aria-label="Remove this passkey" title="Remove">${icon('trash')}</button></div>`)
    .join('');
  for (const row of el.querySelectorAll('.pk')) {
    row.querySelector('.del').onclick = async () => {
      if (row.dataset.confirm !== '1') {
        row.dataset.confirm = '1';
        return toast('Tap again to remove it (the phone keeps its copy; remove that in its password manager)');
      }
      try {
        const r = await api(`/api/passkeys/${row.dataset.id}`, undefined, 'DELETE');
        list(r.passkeys, app);
        renderPasskeys(app);
      } catch (e) {
        toast(e.message);
      }
    };
  }
}

async function addPasskey(app) {
  const b = $('#pkAdd');
  b.disabled = true;
  try {
    const opts = await api('/api/passkeys/register/options', {});
    const cred = await navigator.credentials.create({ publicKey: creationOptions(opts) });
    await api('/api/passkeys/register/verify', { response: credentialJSON(cred), label: deviceLabel() });
    toast('Passkey added. Next time, unlock with your fingerprint.');
    app?.bear.act('celebrate');
    renderPasskeys(app);
  } catch (e) {
    if (e?.name === 'InvalidStateError') toast('This device already has a passkey for this address.');
    else if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') toast('No passkey was added.');
    else toast(e?.data?.error || e?.message || 'No passkey was added.');
  } finally {
    b.disabled = false;
  }
}
