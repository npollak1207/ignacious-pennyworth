// The journal (what the bear remembers, its diary, past chats) and the settings sheet.
import { $, $$, esc, api, toast, openSheet, closeSheet, ago } from './ui.js';

export class Panels {
  constructor(app) {
    this.app = app;
    this.tab = 'mem';
    for (const b of $$('#sheetJournal .seg button')) {
      b.onclick = () => {
        this.tab = b.dataset.tab;
        for (const x of $$('#sheetJournal .seg button')) x.classList.toggle('on', x === b);
        this.renderJournal();
      };
    }
    $('#settingsForm').onsubmit = (e) => {
      e.preventDefault();
      this.save();
    };
    $('#voicePreview').onclick = () => this.preview();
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
      this.mem = await api('/api/memory');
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
          <button class="pin ${f.pinned ? 'on' : ''}" aria-label="${f.pinned ? 'Unpin' : 'Always remember'}" title="Always remember">📌</button>
          <button class="del" aria-label="Forget this" title="Forget">🗑️</button></div>`,
        )
        .join('');
      for (const row of $$('.mem', body)) {
        const id = row.dataset.id;
        row.querySelector('.pin').onclick = async () => {
          const f = m.facts.find((x) => x.id === id);
          f.pinned = !f.pinned;
          await api(`/api/memory/${id}/pin`, { pinned: f.pinned }).catch(() => {});
          this.renderJournal();
        };
        row.querySelector('.del').onclick = async () => {
          if (row.dataset.confirm !== '1') {
            row.dataset.confirm = '1';
            return toast('Tap 🗑️ again to forget it');
          }
          await api(`/api/memory/${id}`, undefined, 'DELETE').catch(() => {});
          m.facts = m.facts.filter((x) => x.id !== id);
          this.renderJournal();
          this.app.bear.setMood('thinking', 1500);
        };
      }
    } else if (this.tab === 'diary') {
      const d = [...m.diary].reverse();
      body.innerHTML = d.length
        ? d.map((e) => `<article class="diary-entry"><time>${esc(new Date(e.at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))}</time>${esc(e.text)}</article>`).join('')
        : `<p class="muted">${name} writes in the diary after each chat. Nothing yet!</p>`;
    } else {
      const h = m.history.slice(-60);
      body.innerHTML = h.length
        ? h.map((t) => `<div class="chat-line ${t.role === 'user' ? 'user' : 'bear'}" title="${esc(ago(t.at))}">${esc(t.text)}</div>`).join('')
        : `<p class="muted">No chats yet. Tap the paw and say hi, ${her}!</p>`;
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
    openSheet('sheetSettings');
    try {
      const u = await api('/api/usage');
      this.renderSpend(u);
    } catch {}
    $('#sysInfo').textContent = `Skills: ${this.app.skills.visible().length} · Memories: ${st.memories} · Self-testing browser: ${st.chrome ? 'ready' : 'missing (builds cannot run their tests)'}`;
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
    const voice = $('#voiceSelect').value;
    try {
      const a = await api('/api/tts', { text: `Hi ${this.app.state.herName}! This is what I'd sound like.`, voice });
      this.app.bear.act('wave');
      await this.app.audio.playEncoded(a.data);
    } catch {
      toast('Could not play the voice sample');
    }
  }

  async save() {
    const f = $('#settingsForm');
    const patch = {
      bearName: f.bearName.value,
      herName: f.herName.value,
      voice: f.voice.value,
      micMode: f.micMode.value,
      approval: f.approval.value,
      budget: { dailyUsd: +f.dailyUsd.value, perBuildUsd: +f.perBuildUsd.value },
    };
    try {
      const st = await api('/api/config', patch);
      const voiceChanged = st.voice !== this.app.state.voice;
      Object.assign(this.app.state, st);
      this.app.applyName(st.bearName);
      closeSheet('sheetSettings');
      toast(voiceChanged && this.app.session.on ? 'Saved. The new voice starts next time you tap the paw.' : 'Saved');
      this.app.bear.act('nod');
      if (st.spend && !st.spend.sleepy && this.app.sleepy) location.reload();
    } catch (e) {
      toast(e.message);
    }
  }
}
