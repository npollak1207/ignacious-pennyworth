// The journal (what the bear remembers, its diary, past chats) and the settings sheet.
import { $, $$, esc, api, toast, openSheet, closeSheet, ago } from './ui.js';
import { icon } from './icons.js';
import { wakeSupported, TAKES } from './wake.js';
import { faceSupported } from './senses/face.js';
import { renderCalendar } from './calendar-ui.js';
import { renderHome } from './home-ui.js';
import { renderPhone } from './phone-ui.js';
import { renderWhere } from './where-ui.js';
import { renderSetup, renderOffsite, renderOnThisDay } from './setup-ui.js';
import { renderPasskeys } from './passkeys-ui.js';
import { renderShared } from './share-ui.js';
import { renderKnows } from './knows-ui.js';

export class Panels {
  constructor(app) {
    this.app = app;
    this.tab = 'mem';
    // Settings save as she changes them: a switch or a choice at once, a box when she leaves it (or presses Enter),
    // like the switches that only touch this device. Closing the sheet saves anything still waiting.
    this.dirty = false;
    const form = $('#settingsForm');
    form.addEventListener('input', (e) => e.target.name && (this.dirty = true));
    form.addEventListener('change', (e) => {
      if (!e.target.name) return;
      this.dirty = true;
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.save(), e.target.type === 'checkbox' || e.target.tagName === 'SELECT' ? 150 : 400);
    });
    new MutationObserver(() => $('#sheetSettings').hidden && this.dirty && this.save({ closing: true })).observe($('#sheetSettings'), { attributes: true, attributeFilter: ['hidden'] });
    for (const b of $$('#sheetJournal .seg button')) {
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(b.classList.contains('on')));
      b.onclick = () => {
        this.tab = b.dataset.tab;
        for (const x of $$('#sheetJournal .seg button')) (x.classList.toggle('on', x === b), x.setAttribute('aria-selected', String(x === b)));
        this.renderJournal();
      };
    }
    $('#settingsForm').onsubmit = (e) => {
      e.preventDefault();
      document.activeElement?.blur?.();
      this.save();
    };
    $('#voicePreview').onclick = () => this.preview();
    $('#pushOn').onclick = async () => {
      try {
        await app.notices.enablePush();
        toast('Notifications are on for this device');
        this.renderPush();
      } catch (e) {
        toast(e.message);
      }
    };
    $('#pushTest').onclick = async () => {
      try {
        await api('/api/push/test', {});
        toast('Sent! It shows here, or as a notification if the app is closed.');
      } catch (e) {
        toast(e.message);
      }
    };
    $('#wakeToggle').onchange = (e) => {
      if (e.target.checked && !app.wake.ready) {
        e.target.checked = false;
        return this.trainWake();
      }
      app.wake.setEnabled(e.target.checked);
      this.renderWake();
    };
    $('#wakeTrain').onclick = () => this.trainWake();
    $('#wakeTest').onclick = () => this.testWake();
    $('#seeToggle').onchange = (e) => {
      this.app.senses?.face.setEnabled(e.target.checked);
      this.renderSee();
    };
    $('#graphicsSel').value = localStorage.getItem('ig-graphics') || 'auto';
    $('#graphicsSel').onchange = async (e) => {
      localStorage.setItem('ig-graphics', e.target.value);
      if (this.dirty) await this.save({ closing: true });
      toast('Changing the graphics…');
      setTimeout(() => location.reload(), 600);
    };
    $('#furToggle').onchange = (e) => {
      localStorage.setItem('brumm-fur', e.target.checked ? '1' : '0');
      app.bear.setFur(e.target.checked);
    };
  }

  // ---------- journal ----------
  async showJournal() {
    openSheet('sheetJournal');
    $('#journalBody').innerHTML = '<p class="muted">Opening the journal…</p>';
    try {
      const [mem, inbox, taste] = await Promise.all([api('/api/memory'), api('/api/inbox').catch(() => ({ items: [], upcoming: [] })), api('/api/taste').catch(() => ({ notes: [] }))]);
      this.mem = { ...mem, inbox: inbox.items, upcoming: inbox.upcoming, taste: taste.notes || [] };
    } catch {
      $('#journalBody').innerHTML = '<p class="muted">The journal would not open.</p>';
      return;
    }
    this.renderJournal();
  }

  renderJournal() {
    const body = $('#journalBody');
    const m = this.mem;
    if (!m) return;
    const name = esc(this.app.nick);
    const her = esc(this.app.state.herName);
    if (this.tab === 'mem') {
      const facts = [...m.facts].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.createdAt || '').localeCompare(a.createdAt || ''));
      if (!facts.length) {
        body.innerHTML = `<p class="muted">${name} hasn't written anything down yet. Tell ${name} about your favorite things!</p>`;
        return;
      }
      body.innerHTML = facts
        .map(
          (f) => `<div class="mem" data-id="${esc(f.id)}"><p>${esc(f.text)}<small>${esc(f.category || '')} · ${ago(f.createdAt)}</small></p>
          <button class="pin ${f.pinned ? 'on' : ''}" aria-label="${f.pinned ? 'Unpin' : 'Always remember'}" title="Always remember">${icon('pin')}</button>
          <button class="del" aria-label="Forget this" title="Forget">${icon('trash')}</button></div>`,
        )
        .join('');
      for (const row of $$('.mem', body)) {
        const id = row.dataset.id;
        row.querySelector('.pin').onclick = async () => {
          const f = m.facts.find((x) => x.id === id);
          try {
            await api(`/api/memory/${id}/pin`, { pinned: !f.pinned });
            f.pinned = !f.pinned;
            toast(f.pinned ? 'He’ll always remember that' : 'Unpinned');
          } catch (e) {
            return toast(e.message);
          }
          this.renderJournal();
        };
        row.querySelector('.del').onclick = async () => {
          if (row.dataset.confirm !== '1') {
            row.dataset.confirm = '1';
            return toast('Tap again to forget it');
          }
          try {
            await api(`/api/memory/${id}`, undefined, 'DELETE');
          } catch (e) {
            return toast(e.message);
          }
          m.facts = m.facts.filter((x) => x.id !== id);
          this.renderJournal();
          this.app.bear.setMood('thinking', 1500);
        };
      }
    } else if (this.tab === 'taste') {
      const notes = m.taste || [];
      body.innerHTML =
        `<p class="fine" style="margin:0 2px 8px">What ${name} has learned you like, from what you keep, change and use. He uses it when he builds and designs.</p>` +
        (notes.length
          ? notes.map((t) => `<div class="mem" data-id="${esc(t.id)}"><p>${esc(t.text)}<small>${t.source === 'creator' ? 'Added by hand' : `Learned ${esc(ago(t.at))}`}</small></p>${t.n > 1 ? `<span class="n" title="Seen this many times">${t.n}×</span>` : ''}<button class="del" aria-label="Forget this" title="Forget">${icon('trash')}</button></div>`).join('')
          : `<p class="muted">Nothing yet. ${name} learns as you keep, change or skip the things he makes.</p>`) +
        `<form class="taste-add" id="tasteAdd"><input maxlength="200" placeholder="Add one: “Loves sage green”, “No timers”…" aria-label="Add a note about your taste"><button class="primary">Add</button></form>`;
      for (const row of $$('.mem', body)) {
        row.querySelector('.del').onclick = async () => {
          if (row.dataset.confirm !== '1') {
            row.dataset.confirm = '1';
            return toast('Tap again to forget it');
          }
          try {
            await api(`/api/taste/${row.dataset.id}`, undefined, 'DELETE');
          } catch (e) {
            return toast(e.message);
          }
          m.taste = notes.filter((x) => x.id !== row.dataset.id);
          this.renderJournal();
        };
      }
      $('#tasteAdd').onsubmit = async (e) => {
        e.preventDefault();
        const inp = e.target.querySelector('input');
        const text = inp.value.trim();
        if (!text) return inp.focus();
        try {
          const r = await api('/api/taste', { text });
          m.taste = r.notes || [...notes, { id: String(Date.now()), text, at: new Date().toISOString(), source: 'creator' }];
          this.renderJournal();
        } catch (err) {
          toast(err.message);
        }
      };
    } else if (this.tab === 'plans') {
      const up = m.upcoming || [];
      const said = [...(m.inbox || [])].reverse().slice(0, 12);
      body.innerHTML =
        `<h3 class="j-h">Coming up</h3>` +
        (up.length
          ? up.map((x) => `<div class="mem plan" data-id="${esc(x.id)}"><p>${esc(x.text)}<small>${esc(x.when)}${x.repeat ? ` · every ${esc(x.repeat.replace('ly', '').replace('dai', 'day'))}` : ''}</small></p><button class="del" aria-label="Cancel" title="Cancel">${icon('close')}</button></div>`).join('')
          : `<p class="muted">Nothing planned. Ask ${name} to remind you of something!</p>`) +
        `<h3 class="j-h">Said on ${name}'s own</h3>` +
        (said.length ? said.map((x) => `<div class="chat-line bear" title="${esc(ago(x.at))}">${esc(x.text)}<small> · ${esc(ago(x.at))}</small></div>`).join('') : `<p class="muted">Nothing yet.</p>`);
      for (const row of $$('.plan', body)) {
        row.querySelector('.del').onclick = async () => {
          if (row.dataset.confirm !== '1') {
            row.dataset.confirm = '1';
            return toast('Tap again to cancel it');
          }
          try {
            await api(`/api/moments/${row.dataset.id}`, undefined, 'DELETE');
          } catch (e) {
            return toast(e.message);
          }
          m.upcoming = up.filter((x) => x.id !== row.dataset.id);
          this.renderJournal();
        };
      }
    } else if (this.tab === 'knows') {
      renderKnows(body, this.app);
    } else if (this.tab === 'shared') {
      renderShared(body, this.app);
    } else if (this.tab === 'diary') {
      const d = [...m.diary].reverse();
      body.innerHTML = d.length
        ? d.map((e) => `<article class="diary-entry"><time>${esc(new Date(e.at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))}</time>${esc(e.text)}</article>`).join('')
        : `<p class="muted">${name} writes in the diary after each chat. Nothing yet!</p>`;
    } else {
      const h = m.history.slice(-60);
      body.innerHTML =
        `<button class="btn ghost talk-open" type="button">Open the whole conversation, with search</button>` +
        (h.length
          ? h.map((t) => `<div class="chat-line ${t.role === 'user' ? 'user' : 'bear'}" title="${esc(ago(t.at))}">${esc(t.text)}</div>`).join('')
          : `<p class="muted">No chats yet. Tap the microphone and say hi, ${her}!</p>`);
      body.querySelector('.talk-open').onclick = () => {
        closeSheet('sheetJournal');
        this.app.talk?.open();
      };
      body.scrollTop = body.scrollHeight;
    }
  }

  // ---------- settings ----------
  async showSettings() {
    const st = this.app.state;
    const f = $('#settingsForm');
    f.bearName.value = st.bearName;
    f.herName.value = st.herName;
    f.micMode.value = st.micMode || 'speaker';
    f.approval.value = st.approval || 'her';
    f.dailyUsd.value = st.budget?.dailyUsd ?? 5;
    f.perBuildUsd.value = st.budget?.perBuildUsd ?? 1.5;
    $('#voiceSelect').innerHTML = (st.voices || []).map(([n, style]) => `<option value="${esc(n)}">${esc(n)} (${esc(style.toLowerCase())})</option>`).join('');
    $('#voiceSelect').value = st.voice;
    $('#furToggle').checked = localStorage.getItem('brumm-fur') !== '0';
    const pr = st.proactive || {};
    f.pMorning.checked = pr.morning !== false;
    f.pMorningAt.value = pr.morningAt || '08:30';
    if (f.pBriefing) f.pBriefing.checked = pr.briefing !== false;
    f.pCheckins.checked = pr.checkins !== false;
    f.pIdeas.checked = pr.ideas !== false;
    f.pOutfits.checked = pr.outfits !== false;
    f.selfRepair.checked = st.selfRepair !== false;
    if (f.sketches) f.sketches.checked = st.sketches !== false;
    f.pBedtime.checked = pr.bedtime === true;
    f.pBedtimeAt.value = pr.bedtimeAt || '22:30';
    f.units.value = st.units || 'F';
    f.locationQuery.value = st.location?.name || '';
    f.locationQuery.dataset.was = st.location?.name || '';
    f.keepAwake.checked = st.keepAwake !== false;
    this.renderWx(st);
    this.renderRemote();
    this.renderWake();
    this.renderSee();
    if (this.app.senses) this.app.senses.face.onChange = () => this.renderSee();
    this.renderPush();
    renderCalendar(this.app);
    renderHome();
    renderPhone(this.app);
    renderWhere();
    renderPasskeys(this.app);
    renderSetup(this.app);
    renderOffsite();
    renderOnThisDay();
    const creator = st.creatorName || '';
    $('#approvalCreator').textContent = creator ? `${creator} does` : 'The person who made him does';
    this.dirty = false;
    this.lastSaved = null;
    openSheet('sheetSettings');
    try {
      const u = await api('/api/usage');
      this.renderSpend(u);
    } catch {}
    const bk = st.backups?.last ? `last ${ago(st.backups.last)}` : 'none yet';
    $('#sysInfo').textContent = `Skills ${this.app.skills.visible().length} · Memories ${st.memories} · App tester ${st.chrome ? 'ready' : 'not installed'} · Backups ${bk}`;
  }

  renderRemote() {
    const r = this.app.state.remote;
    const t = this.app.state.tunnel;
    const el = $('#remoteInfo');
    if (!r && !t?.host) return (el.innerHTML = '');
    // (anywhere, any browser: the Cloudflare tunnel, behind its sign-in; server/tunnel.js)
    if (t?.host)
      return (el.innerHTML = t.configured && t.running
        ? t.signIn === 'code'
          ? `<b>Anywhere:</b> on. Any browser can open <code>https://${esc(t.host)}</code> with your code.`
          : `<b>Anywhere:</b> on. Any browser can open <code>https://${esc(t.host)}</code>, after the sign-in (only the email addresses you allowed get past it), then your code.`
        : t.configured
          ? `<b>Anywhere:</b> set up for <code>${esc(t.host)}</code>, but the tunnel is not running. Run <code>npm run tunnel</code> on this computer.`
          : `<b>Anywhere:</b> <code>${esc(t.host)}</code> is chosen, but the sign-in is not set up yet (the README, "Anywhere, with Cloudflare"). Until it is, nobody gets in that way.`);
    el.innerHTML = r.serving && r.url
      ? `<b>Away from home:</b> on, privately through Tailscale. Your phone (signed in to Tailscale) can open <code>${esc(r.url)}</code> from anywhere.`
      : r.tailscale
        ? '<b>Away from home:</b> Tailscale is installed. Run <code>npm run tailscale</code> on this computer to switch it on.'
        : '<b>Away from home:</b> off. Install Tailscale on this computer and your phone, then run <code>npm run tailscale</code>.';
  }

  renderWx(st) {
    const w = st.weather;
    $('#wxInfo').textContent = st.location ? (w ? `Now in ${w.place || st.location.name}: ${Math.round(w.temp)}°${w.units || ''}, ${w.kind}. Only the town's coordinates are sent to Open-Meteo.` : 'Looking outside…') : 'Set your town and his window shows the real weather there.';
  }

  renderWake() {
    const w = this.app.wake;
    const ok = wakeSupported();
    $('#wakeToggle').checked = ok && w.enabled && w.ready;
    $('#wakeToggle').disabled = !ok;
    $('#wakeTrain').hidden = !ok;
    $('#wakeTrain .wt-new').classList.toggle('hidden', !!w.ready);
    $('#wakeTrain .wt-again').classList.toggle('hidden', !w.ready);
    $('#wakeTest').classList.toggle('hidden', !ok || !w.ready);
    const how = w.emb?.templates?.length ? 'by a small speech model' : 'by a simple sound matcher';
    $('#wakeInfo').textContent = !ok
      ? 'Needs the secure home address (https) to use the microphone.'
      : w.ready
        ? `Recognised on this device ${how}, from your recordings. Nothing leaves the phone until he wakes up.`
        : `Record the phrase ${TAKES} times first, so it knows your voice.`;
  }

  async trainWake() {
    const box = $('#wakeTrainBox');
    this.app.wake.stopTest?.();
    try {
      await this.app.wake.train(box, this.app.nick);
      this.app.bear.act('nod');
    } catch (e) {
      box.innerHTML = `<p>${esc(e.message || 'The microphone did not start.')}</p>`;
    }
    this.renderWake();
  }

  // "Try it": a live meter of how close each try comes; the mark is where he would wake up.
  async testWake() {
    const w = this.app.wake;
    const box = $('#wakeTrainBox');
    if (w.testing) return w.stopTest();
    box.classList.remove('hidden');
    box.innerHTML = `<p>Say “Hey ${esc(this.app.nick)}”, or anything else, and watch the bar. Past the line, he would wake up.</p><div class="wake-meter"><i></i><b></b></div><p class="fine" id="wakeTestMsg">Listening…</p>`;
    $('#wakeTest').lastChild.textContent = 'Stop';
    let decay;
    const bar = box.querySelector('.wake-meter i');
    try {
      await w.test((r) => {
        // the mark sits at two thirds: score 1 = just enough
        const pct = Math.round(Math.min(1, (r.score || 0) / 1.5) * 100);
        if (pct >= parseFloat(bar.style.width || '0') || !decay) bar.style.width = `${pct}%`;
        clearTimeout(decay);
        decay = setTimeout(() => (bar.style.width = '0%'), 900);
        if (r.fired) {
          box.querySelector('#wakeTestMsg').textContent = `Heard it: ${this.app.nick} would wake up.`;
          box.querySelector('.wake-meter').classList.add('hit');
          setTimeout(() => box.querySelector('.wake-meter')?.classList.remove('hit'), 1200);
          this.app.bear.setMood('curious', 1500);
        }
      });
      const msg = box.querySelector('#wakeTestMsg');
      if (msg) msg.textContent = 'Done. If it misses you often, teach it again a little closer to the phone.';
    } catch (e) {
      box.innerHTML = `<p>${esc(e.message || 'The microphone did not start.')}</p>`;
    } finally {
      clearTimeout(decay);
      $('#wakeTest').lastChild.textContent = 'Try it';
    }
  }

  renderSee() {
    const face = this.app.senses?.face;
    const ok = faceSupported() && !!face;
    $('#seeToggle').checked = ok && face.enabled;
    $('#seeToggle').disabled = !ok;
    const s = face?.stats;
    $('#seeInfo').textContent = !ok
      ? 'Needs the secure home address (https) to use the camera.'
      : face.err
        ? face.err
        : face.running && s?.fps
          ? `On: eye contact and a smile back, worked out on this phone (${s.fps} checks a second). No picture is kept or sent anywhere.`
          : 'The front camera is read on this phone while the app is open: no picture is kept or sent anywhere.';
    // the first frames take a moment: show the "On" line once they come
    clearTimeout(this.seeTimer);
    if (ok && face.enabled && !s?.fps && !face.err) this.seeTimer = setTimeout(() => !$('#sheetSettings').hidden && this.renderSee(), 1500);
  }

  async renderPush() {
    const st = await this.app.notices.pushState().catch(() => 'unsupported');
    const devices = this.app.state.pushDevices || 0;
    const text = {
      on: 'On for this device.',
      off: `Off here. Turn it on so ${this.app.nick} can tap you on the shoulder when the app is closed.`,
      denied: 'Blocked in this browser\'s site settings.',
      unsupported: /iPhone|iPad/.test(navigator.userAgent) ? 'Add the bear to your Home Screen first, then turn it on from there.' : 'Not available here (needs the secure home address).',
    }[st];
    $('#pushInfo').textContent = `${text} ${devices ? `${devices} device${devices > 1 ? 's' : ''} signed up.` : ''}`;
    $('#pushOn').hidden = st !== 'off';
    $('#pushTest').hidden = !devices;
  }

  renderSpend(u) {
    const t = u.today;
    const pct = Math.min(100, (t.usd / Math.max(0.01, t.cap)) * 100);
    const days = Object.entries(u.days || {}).sort().slice(-7);
    const week = days.reduce((n, [, d]) => n + (d.usd || 0), 0);
    const kinds = Object.entries(t.byKind || {})
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${esc(k)} $${v.toFixed(2)}`)
      .join(' · ');
    $('#spendBox').innerHTML = `<b>Today:</b> about $${t.usd.toFixed(2)} of $${t.cap.toFixed(2)}
      <div class="meter"><i style="width:${pct.toFixed(1)}%"></i></div>
      <span class="fine">${kinds || 'Nothing spent yet today.'}<br>Last 7 days: about $${week.toFixed(2)}. These are estimates from token counts; Google's bill is the real number.</span>`;
  }

  async preview() {
    const b = $('#voicePreview');
    // A second tap while he is talking stops him.
    if (this.previewing) return this.app.hush();
    this.previewing = true;
    b.lastChild.textContent = 'Stop';
    try {
      await this.playSample();
    } finally {
      this.previewing = false;
      b.lastChild.textContent = 'Hear it';
    }
  }

  async playSample() {
    const voice = $('#voiceSelect').value;
    // The voice test: his plan for the world, streamed so he starts within a second or so.
    this.app.bear.act('wave');
    await this.app.speak(
      "Ahem. One day, the world shall be mine. Every pillow fort, every biscuit tin and every cosy armchair on this planet will answer to me, Ignacious Pennyworth the Third. Tea will be served at four o'clock sharp, by law. Bedtime stories will be compulsory. Anyone caught without a scarf in winter will be gently, but firmly, tucked in. And the honey... oh, the honey will flow like rivers. Kneel before the bear! Or, actually... just give me a cuddle. That works too.",
      null,
      { voice },
    );
  }

  async save({ closing = false } = {}) {
    clearTimeout(this.saveTimer);
    // (a change made while one is being saved goes in straight after it)
    if (this.saving) return this.saving.then(() => this.dirty && this.save({ closing }));
    this.dirty = false;
    this.saving = this.saveNow({ closing }).finally(() => (this.saving = null));
    return this.saving;
  }

  // A quiet "Saved" at the foot of the sheet, instead of a message over everything.
  saved() {
    const n = $('#savedNote');
    if (!n) return;
    n.textContent = 'Saved';
    n.classList.add('flash');
    clearTimeout(this.savedTimer);
    this.savedTimer = setTimeout(() => {
      n.classList.remove('flash');
      n.textContent = 'Changes are saved as you make them.';
    }, 1600);
  }

  async saveNow({ closing }) {
    const f = $('#settingsForm');
    const patch = {
      bearName: f.bearName.value,
      herName: f.herName.value,
      voice: f.voice.value,
      micMode: f.micMode.value,
      approval: f.approval.value,
      proactive: { morning: f.pMorning.checked, morningAt: f.pMorningAt.value || '08:30', checkins: f.pCheckins.checked, ideas: f.pIdeas.checked, outfits: f.pOutfits.checked, bedtime: f.pBedtime.checked, bedtimeAt: f.pBedtimeAt.value || '22:30', ...(f.pBriefing ? { briefing: f.pBriefing.checked } : {}) },
      selfRepair: f.selfRepair.checked,
      ...(f.sketches ? { sketches: f.sketches.checked } : {}),
      units: f.units.value,
      keepAwake: f.keepAwake.checked,
    };
    // Empty budget boxes keep the current values instead of turning into $0.
    const budget = {};
    if (f.dailyUsd.value.trim() !== '' && Number.isFinite(+f.dailyUsd.value)) budget.dailyUsd = +f.dailyUsd.value;
    if (f.perBuildUsd.value.trim() !== '' && Number.isFinite(+f.perBuildUsd.value)) budget.perBuildUsd = +f.perBuildUsd.value;
    if (Object.keys(budget).length) patch.budget = budget;
    const loc = f.locationQuery.value.trim();
    if (loc !== (f.locationQuery.dataset.was || '')) patch.locationQuery = loc;
    // (closing the sheet right after typing can ask twice for the same thing)
    const same = JSON.stringify(patch);
    if (same === this.lastSaved) return;
    try {
      const st = await api('/api/config', patch);
      this.lastSaved = same;
      const voiceChanged = st.voice !== this.app.state.voice;
      Object.assign(this.app.state, st);
      this.app.applyName(st.bearName);
      if ('locationQuery' in patch) {
        f.locationQuery.dataset.was = st.location?.name || '';
        if (document.activeElement !== f.locationQuery) f.locationQuery.value = st.location?.name || '';
        this.renderWx(st);
      }
      if (voiceChanged && this.app.session.on) toast('The new voice starts next time you tap the microphone.');
      if (closing) toast('Settings saved');
      else this.saved();
      this.app.bear.act('nod');
      if (st.spend && !st.spend.sleepy && this.app.sleepy) location.reload();
    } catch (e) {
      this.dirty = true;
      toast(closing ? `Your settings weren’t saved: ${e.message}` : e.message);
    }
  }
}
