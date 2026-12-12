// Settings: the set-up checklist (and lighting up a step when he walks her through it), the backup off the Mac,
// and the "On this day" switch.
import { $, esc, api, toast, ago } from './ui.js';
import { icon } from './icons.js';

// Where each step lives in Settings.
const TARGET = { notifications: '#pushOn', google: '#googleGroup', places: '#whereGroup', wifi: '#whereWifiLabel', unlock: '#pkAdd', backup: '#offGroup' };

// Opens Settings at a step, lit up for a few seconds (his setup_guide, or "Show me" in the list).
export async function showSetupStep(app, step) {
  if ($('#sheetSettings').hidden) await app.panels?.showSettings();
  let el = $(TARGET[step] || '');
  if (!el || el.closest('.hidden') || el.classList.contains('hidden')) el = el?.closest('fieldset') || $('#setupGroup');
  if (!el) return;
  await new Promise((r) => setTimeout(r, 250));
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('setup-glow');
  void el.offsetWidth;
  el.classList.add('setup-glow');
  setTimeout(() => el.classList.remove('setup-glow'), 7000);
}

export async function renderSetup(app) {
  const box = $('#setupGroup');
  let s;
  try {
    s = await api('/api/setup');
  } catch {
    return box.classList.add('hidden');
  }
  const left = s.steps.filter((x) => !x.done && !x.skipped && !x.blocked);
  box.classList.toggle('hidden', !left.length);
  if (!left.length) return;
  $('#setupInfo').textContent = `${s.done} of ${s.total} done. A minute or two each; he can walk you through them.`;
  $('#setupList').innerHTML = s.steps
    .filter((x) => !x.blocked || x.done)
    .map(
      (x) =>
        `<li class="${x.done ? 'done' : x.skipped ? 'skipped' : ''}"><span class="su-mark" aria-hidden="true">${x.done ? icon('check') : ''}</span><span class="su-title">${esc(x.title)}${x.where === 'mac' && !x.done ? ' <em>(on the Mac)</em>' : ''}${x.skipped ? ' <em>(skipped)</em>' : ''}</span>${
          x.done ? '' : x.skipped ? `<button type="button" class="linkish" data-unskip="${x.id}">Do it after all</button>` : `<button type="button" class="linkish" data-show="${x.id}">Show me</button>`
        }</li>`,
    )
    .join('');
  for (const b of $('#setupList').querySelectorAll('[data-show]')) b.onclick = () => showSetupStep(app, b.dataset.show);
  for (const b of $('#setupList').querySelectorAll('[data-unskip]'))
    b.onclick = async () => {
      await api('/api/setup/skip', { id: b.dataset.unskip, skip: false }).catch(() => {});
      renderSetup(app);
    };
  $('#setupTalk').onclick = () => {
    $('#sheetSettings').querySelector('[data-close]')?.click();
    app.openChat?.({ type: true });
    app.send?.(`Help me set you up, ${app.nick || 'please'}.`);
  };
}

// ---------- backup off the Mac ----------
const size = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export async function renderOffsite() {
  let st;
  try {
    st = await api('/api/offsite');
  } catch {
    $('#offInfo').textContent = 'He can’t be reached to check.';
    return;
  }
  const info = $('#offInfo');
  if (!st.ready) {
    info.textContent = 'Every night, a locked copy of everything he knows can go somewhere other than this Mac: your Google Drive or a USB drive. First choose a password to lock it with, and keep it safe (a password manager, or written down somewhere safe): nobody can open a copy without it, not even him, and it can’t be recovered.';
  } else {
    const l = st.last;
    const last = !l ? 'No copy has been made yet.' : l.where?.length ? `Last copy ${ago(l.at)}: ${l.where.join(' and ')} (${size(l.size)}).` : 'The last try did not save anywhere.';
    info.textContent = `Locked with your backup password (set ${ago(st.setAt)}). ${last}${l?.problem ? ` Note: ${l.problem}.` : ''}`;
  }
  $('#offPass').classList.toggle('hidden', !!st.ready);
  $('#offPwSave').classList.toggle('hidden', !!st.ready);
  $('#offPwChange').classList.toggle('hidden', !st.ready);
  $('#offWhere').classList.toggle('hidden', !st.ready);
  const drive = $('#offDrive');
  drive.checked = !!st.drive;
  drive.disabled = !st.driveReady && !st.drive;
  drive.closest('label').querySelector('.lbl').textContent = st.driveReady ? 'Every night to my Google Drive' : 'Every night to my Google Drive (connect Google first)';
  const opts = [['', 'No USB drive'], ...st.drives.map((d) => [d.path, d.name])];
  if (st.folder && !st.drives.some((d) => d.path === st.folder)) opts.push([st.folder, `${st.folder.split('/').pop()} (not plugged in)`]);
  $('#offFolder').innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
  $('#offFolder').value = st.folder || '';

  $('#offPwChange').onclick = () => {
    $('#offPass').classList.remove('hidden');
    $('#offPwSave').classList.remove('hidden');
    $('#offPwChange').classList.add('hidden');
    toast('Copies made before keep the old password.');
    $('#offPw').focus();
  };
  $('#offPwSave').onclick = async () => {
    const a = $('#offPw').value;
    if (a.length < 10) return toast('Use 10 characters or more (a few words in a row works well).');
    if (a !== $('#offPw2').value) return toast('The two passwords are not the same.');
    $('#offPwSave').disabled = true;
    try {
      await api('/api/offsite', { passphrase: a });
      $('#offPw').value = $('#offPw2').value = '';
      toast('Backup password set. Keep it safe: it can’t be recovered.');
      renderOffsite();
    } catch (e) {
      toast(e.message);
    } finally {
      $('#offPwSave').disabled = false;
    }
  };
  drive.onchange = async () => {
    try {
      await api('/api/offsite', { drive: drive.checked });
    } catch (e) {
      toast(e.message);
    }
    renderOffsite();
  };
  $('#offFolder').onchange = async () => {
    try {
      await api('/api/offsite', { folder: $('#offFolder').value });
    } catch (e) {
      toast(e.message);
    }
    renderOffsite();
  };
  $('#offNow').onclick = async () => {
    const b = $('#offNow');
    b.disabled = true;
    b.lastChild.textContent = 'Backing up…';
    try {
      const r = await api('/api/offsite/now', {});
      toast(`Saved to ${r.where.join(' and ')}${r.problem ? ` (but ${r.problem})` : ''}.`);
    } catch (e) {
      toast(e.message);
    } finally {
      b.disabled = false;
      b.lastChild.textContent = 'Back up now';
      renderOffsite();
    }
  };
}

// ---------- On this day ----------
export async function renderOnThisDay() {
  const t = $('#otdToggle');
  try {
    t.checked = !!(await api('/api/onthisday')).on;
  } catch {}
  t.onchange = () => api('/api/onthisday', { on: t.checked }).catch((e) => toast(e.message));
}
