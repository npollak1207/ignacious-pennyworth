// The welcome page (public/welcome.html): signing in, and making an account with an invite code
// (server/accounts.js). Once signed in, the address opens his app instead of this page.
import { Bear } from './bear.js';
import { requestOptions, credentialJSON } from './passkeys-ui.js';
import { leaveDevice } from './leave.js';

// (whoever was signed in here last: nothing of theirs stays behind)
leaveDevice();

const $ = (s) => document.querySelector(s);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

async function post(path, body) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  } catch {
    throw Object.assign(new Error('He can’t be reached right now. Try again in a moment.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'That didn’t work. Try again.'), { status: res.status, field: data.field });
  return data;
}

// ---------- the bears ----------
let bear;
let small;
try {
  bear = new Bear($('#bear'));
  bear.setMood('happy', 4000);
  if (!reduced) setTimeout(() => bear.act('wave'), 700);
  addEventListener('pointermove', (e) => bear.lookAtPoint(e.clientX, e.clientY), { passive: true });
} catch {}

// ---------- the dialog ----------
const dlg = $('#auth');
const tabs = { signin: $('#tabSignin'), signup: $('#tabSignup') };
const forms = { signin: $('#signinForm'), signup: $('#signupForm') };
function show(which) {
  for (const k of Object.keys(tabs)) {
    const on = k === which;
    tabs[k].setAttribute('aria-selected', String(on));
    tabs[k].tabIndex = on ? 0 : -1;
    forms[k].hidden = !on;
  }
  $('#authTitle').textContent = which === 'signin' ? 'Welcome back' : 'Make your account';
  if (!dlg.open) dlg.showModal();
  if (!small) {
    try {
      small = new Bear($('#authBear'));
    } catch {}
  }
  small?.setMood(which === 'signin' ? 'happy' : 'excited', 3000);
  setTimeout(() => (which === 'signin' ? $('#siEmail') : $('#suCode')).focus(), 60);
}
for (const b of document.querySelectorAll('[data-open]')) b.addEventListener('click', () => show(b.dataset.open));
tabs.signin.addEventListener('click', () => show('signin'));
tabs.signup.addEventListener('click', () => show('signup'));
$('.tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const next = tabs.signin.getAttribute('aria-selected') === 'true' ? 'signup' : 'signin';
  show(next);
  tabs[next].focus();
});
$('#authClose').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());
// An invite link (…/#invite=CODE) opens straight to making an account, with the code filled in.
function fromLink() {
  const inv = /(?:^|[#&])invite=([A-Za-z0-9-]{12,20})/.exec(location.hash);
  if (!inv) return;
  $('#suCode').value = inv[1].toUpperCase();
  history.replaceState(null, '', location.pathname);
  show('signup');
}
fromLink();
addEventListener('hashchange', fromLink);

for (const b of document.querySelectorAll('.show')) {
  b.addEventListener('click', () => {
    const input = b.previousElementSibling;
    const on = input.type === 'password';
    input.type = on ? 'text' : 'password';
    b.textContent = on ? 'Hide' : 'Show';
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Hide password' : 'Show password');
  });
}

// The code as XXXX-XXXX-XXXX while it's typed.
$('#suCode').addEventListener('input', (e) => {
  const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  e.target.value = raw.match(/.{1,4}/g)?.join('-') || '';
});

function say(el, text, ok = false) {
  el.textContent = text || '';
  el.classList.toggle('ok', ok);
}
function mark(form, field) {
  for (const i of form.querySelectorAll('input')) i.removeAttribute('aria-invalid');
  const i = field && form.querySelector(`input[name="${field}"]`);
  if (i) {
    i.setAttribute('aria-invalid', 'true');
    i.focus();
  }
}
function busy(form, on) {
  for (const b of form.querySelectorAll('button')) b.disabled = on;
}
function inside() {
  small?.act('celebrate');
  bear?.act('celebrate');
  setTimeout(() => location.replace('/'), reduced ? 0 : 700);
}

// ---------- signing in ----------
forms.signin.addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#siMsg');
  const email = $('#siEmail').value.trim();
  const password = $('#siPass').value;
  if (!email || !password) {
    say(msg, 'Enter your email and password.');
    return mark(forms.signin, email ? 'password' : 'email');
  }
  busy(forms.signin, true);
  say(msg, '');
  try {
    await post('/api/account/login', { email, password });
    inside();
  } catch (err) {
    say(msg, err.message);
    small?.act('shake');
    mark(forms.signin, err.status === 401 ? 'password' : null);
    $('#siPass').select();
    busy(forms.signin, false);
  }
});

// ---------- making an account (or a new password) ----------
forms.signup.addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#suMsg');
  const body = { code: $('#suCode').value, name: $('#suName').value.trim(), email: $('#suEmail').value.trim(), password: $('#suPass').value };
  const missing = ['code', 'name', 'email', 'password'].find((k) => !body[k]);
  if (missing) {
    say(msg, { code: 'Enter your invite code.', name: 'Add your name.', email: 'Add your email.', password: 'Choose a password.' }[missing]);
    return mark(forms.signup, missing);
  }
  if (body.password.length < 10) {
    say(msg, 'Use at least 10 characters for your password.');
    return mark(forms.signup, 'password');
  }
  busy(forms.signup, true);
  say(msg, '');
  try {
    const r = await post('/api/account/signup', body);
    say(msg, r.reset ? 'Your new password is set.' : `Welcome, ${r.user.name}.`, true);
    inside();
  } catch (err) {
    say(msg, err.message);
    small?.act('shake');
    mark(forms.signup, err.field);
    busy(forms.signup, false);
  }
});

// ---------- passkeys ----------
(async () => {
  if (!window.PublicKeyCredential || !window.isSecureContext) return;
  try {
    const st = await fetch('/api/passkeys/status').then((r) => r.json());
    if (!st.available) return;
  } catch {
    return;
  }
  const b = $('#siPasskey');
  b.hidden = false;
  b.addEventListener('click', async () => {
    const msg = $('#siMsg');
    busy(forms.signin, true);
    say(msg, '');
    try {
      const opts = await post('/api/passkeys/login/options', {});
      const cred = await navigator.credentials.get({ publicKey: requestOptions(opts) });
      await post('/api/passkeys/login/verify', { response: credentialJSON(cred) });
      inside();
    } catch (err) {
      say(msg, err?.name === 'NotAllowedError' || err?.name === 'AbortError' ? 'Not this time. Try again, or use your password.' : err.message || 'That passkey didn’t work. Use your password.');
      busy(forms.signin, false);
    }
  });
})();
