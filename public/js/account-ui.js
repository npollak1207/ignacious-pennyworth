// Settings > Accounts (server/accounts.js): your own account (password, signing out), and for an owner everyone's
// accounts and invite codes. Hidden where accounts are not used.
import { $, esc, api, toast } from './ui.js';
import { icon } from './icons.js';
import { leaveDevice } from './leave.js';

const when = (t) => {
  if (!t) return 'never';
  const s = (Date.now() - t) / 1000;
  if (s < 3600) return 'just now';
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const until = (t) => {
  const d = Math.round((t - Date.now()) / 86_400_000);
  return d >= 1 ? `${d} day${d === 1 ? '' : 's'} left` : 'less than a day left';
};

let wired = false;
export async function renderAccount() {
  let a;
  try {
    a = await api('/api/account');
  } catch {
    a = null;
  }
  const on = !!a?.accounts && !!a.signedIn;
  for (const id of ['#acctSec', '#acctGroup']) $(id).classList.toggle('hidden', !on);
  $('#peopleGroup').classList.toggle('hidden', !on || a.user.role !== 'owner');
  if (!on) return;
  const u = a.user;
  $('#acctWho').textContent = `Signed in as ${u.name} (${u.email})${u.role === 'owner' ? ', an owner' : ''}. ${u.bear === 'original' ? 'You have the original bear.' : 'This bear is yours alone.'}`;
  if (!wired) wire();
  if (u.role === 'owner') renderPeople();
}

function wire() {
  wired = true;
  const box = $('#acctPwBox');
  $('#acctPw').onclick = () => {
    box.classList.remove('hidden');
    $('#acctCur').focus();
  };
  $('#acctPwCancel').onclick = () => {
    box.classList.add('hidden');
    $('#acctCur').value = $('#acctNew').value = '';
  };
  const savePw = async () => {
    try {
      await api('/api/account/password', { current: $('#acctCur').value, next: $('#acctNew').value });
      $('#acctCur').value = $('#acctNew').value = '';
      box.classList.add('hidden');
      toast('Your new password is set. Other devices are signed out.');
    } catch (e) {
      toast(e.message, 4000);
    }
  };
  $('#acctPwSave').onclick = savePw;
  for (const id of ['#acctCur', '#acctNew'])
    $(id).addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault(); // (not the Settings form)
      if (id === '#acctCur') $('#acctNew').focus();
      else savePw();
    });
  $('#acctOut').onclick = async () => {
    await api('/api/account/logout', {}).catch(() => {});
    await leaveDevice();
    location.replace('/');
  };
  $('#acctEverywhere').onclick = async (e) => {
    const b = e.currentTarget;
    if (b.dataset.confirm !== '1') {
      b.dataset.confirm = '1';
      return toast('Tap again to sign out on every device, this one too');
    }
    await api('/api/account/everywhere', {}).catch(() => {});
    await leaveDevice();
    location.replace('/');
  };
  $('#invMake').onclick = async () => {
    try {
      const r = await api('/api/account/invite', { bear: $('#invBear').value, role: $('#invOwner').checked ? 'owner' : 'member' });
      showCode(r.code, r.invite, `Invite code for ${r.invite.role === 'owner' ? 'an owner' : 'someone'} with ${r.invite.bear === 'original' ? 'the original bear' : 'a bear of their own'}`);
      $('#invOwner').checked = false;
      $('#invBear').value = 'own';
      renderPeople();
    } catch (e) {
      toast(e.message);
    }
  };
}

// The code is shown once (the server keeps only a fingerprint of it).
function showCode(code, invite, what) {
  const el = $('#invShow');
  const link = `${location.origin}/#invite=${code}`;
  el.innerHTML = `<p class="fine">${esc(what)}. Shown only now: copy it before you close Settings. ${esc(until(invite.expires))}.</p>
    <p class="inv-big">${esc(code)}</p>
    <span class="row"><button type="button" class="ghost" data-copy="code">${icon('copy')}Copy the code</button><button type="button" class="ghost" data-copy="link">${icon('copy')}Copy a link with it</button></span>`;
  el.classList.remove('hidden');
  for (const b of el.querySelectorAll('[data-copy]'))
    b.onclick = async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy === 'code' ? code : link);
        toast(b.dataset.copy === 'code' ? 'Code copied' : 'Link copied');
      } catch {
        toast('Copying did not work here; write the code down instead');
      }
    };
}

async function renderPeople() {
  let v;
  try {
    v = await api('/api/account/people');
  } catch (e) {
    $('#peopleList').innerHTML = `<p class="fine">${esc(e.message)}</p>`;
    return;
  }
  const btn = (act, ic, label, cls = '') => `<button type="button" class="${cls}" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}">${icon(ic)}</button>`;
  $('#peopleList').innerHTML = v.users
    .map((u) => {
      const me = u.id === v.me;
      return `<div class="mem person" data-id="${esc(u.id)}"><p>${esc(u.name)}${me ? ' (you)' : ''}<small>${esc(u.email)} · ${u.role === 'owner' ? 'owner' : 'member'} · ${u.bear === 'original' ? 'the original bear' : 'own bear'} · last in ${esc(when(u.lastLogin))}</small></p>
        ${btn('reset', 'lock', `A new-password code for ${u.name}`)}
        ${u.bear === 'original' ? '' : btn('original', 'star', `Give ${u.name} the original bear`)}
        ${btn('role', 'shield', u.role === 'owner' ? `Make ${u.name} a member` : `Make ${u.name} an owner`)}
        ${me ? '' : btn('remove', 'trash', `Remove ${u.name}'s account`, 'del')}</div>`;
    })
    .join('');
  for (const row of $('#peopleList').querySelectorAll('.person')) {
    const u = v.users.find((x) => x.id === row.dataset.id);
    for (const b of row.querySelectorAll('[data-act]'))
      b.onclick = async () => {
        const act = b.dataset.act;
        // (the ones that are hard to undo: tap twice)
        if ((act === 'remove' || act === 'original') && b.dataset.confirm !== '1') {
          b.dataset.confirm = '1';
          row.dataset.confirm = act === 'remove' ? '1' : '';
          return toast(act === 'remove' ? `Tap again to remove ${u.name}’s account (their bear is put away, not deleted)` : `Tap again: ${u.name} gets the original bear, and whoever has it now gets a new one of their own`, 4500);
        }
        try {
          if (act === 'reset') {
            const r = await api('/api/account/reset', { id: u.id });
            showCode(r.code, r.invite, `New-password code for ${u.name}: they enter it under "I have an invite code" with their email`);
          } else if (act === 'original') await api('/api/account/original', { id: u.id });
          else if (act === 'role') await api('/api/account/role', { id: u.id, role: u.role === 'owner' ? 'member' : 'owner' });
          else if (act === 'remove') await api('/api/account/remove', { id: u.id });
          renderPeople();
          if (act !== 'reset') renderAccount();
        } catch (e) {
          toast(e.message, 4000);
        }
      };
  }
  const open = v.invites.filter((i) => i.status === 'open');
  $('#invList').innerHTML = open.length
    ? `<p class="fine">Codes not used yet:</p>${open
        .map((i) => `<div class="mem inv" data-id="${esc(i.id)}"><p>${i.forUser ? `New password for ${esc(i.forName || 'someone')}` : `${i.role === 'owner' ? 'An owner' : 'Someone'} with ${i.bear === 'original' ? 'the original bear' : 'a bear of their own'}`}<small>made by ${esc(i.by || 'someone')} · ${esc(until(i.expires))}</small></p><button type="button" class="del" aria-label="Cancel this code" title="Cancel this code">${icon('trash')}</button></div>`)
        .join('')}`
    : '';
  for (const row of $('#invList').querySelectorAll('.inv'))
    row.querySelector('.del').onclick = async () => {
      try {
        await api('/api/account/invite/cancel', { id: row.dataset.id });
        renderPeople();
      } catch (e) {
        toast(e.message);
      }
    };
}
