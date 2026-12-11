// Skills screens: the shelf, the details sheet (versions, rollback, change requests), and the runner that
// opens a skill in its sandboxed frame and answers its `window.bear` bridge calls.
import { $, esc, api, toast, openSheet, closeSheet, ago, onlyOnce } from './ui.js';
import { icon, guessIcon } from './icons.js';

const MOODS = ['neutral', 'happy', 'excited', 'love', 'curious', 'thinking', 'shy', 'sad', 'surprised', 'sleepy', 'proud', 'silly', 'focused'];
const ACTIONS = ['wave', 'hug', 'nod', 'shake', 'bounce', 'dance', 'spin', 'giggle', 'shrug', 'clap', 'celebrate', 'peek', 'think'];

// Styles for the live workshop, quick tweaks and the consent bars (kept apart from app.css).
if (!document.querySelector('link[data-workshop-live]')) {
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = '/css/workshop-live.css';
  l.dataset.workshopLive = '1';
  document.head.appendChild(l);
}

export class Skills {
  constructor(app) {
    this.app = app;
    this.map = new Map();
    this.current = null; // { skill, version }
    this.askBudget = 0;
    addEventListener('message', (e) => this.onMessage(e));
    $('#runnerClose').onclick = () => this.close();
    $('#rbKeep').onclick = () => this.keep();
    $('#rbReject').onclick = () => this.discard();
    $('#rbChange').onclick = () => this.askChange();
    $('#teachForm').onsubmit = (e) => {
      e.preventDefault();
      this.teach();
    };
  }

  render(list) {
    for (const s of list || []) this.map.set(s.id, s);
    this.renderShelf();
  }

  update(s) {
    if (!s) return;
    this.map.set(s.id, s);
    this.renderShelf();
    if (this.current?.skill.id === s.id) this.current.skill = s;
    if (!$('#sheetSkillInfo').hidden && this.infoId === s.id) this.showInfo(s.id);
  }

  visible() {
    return [...this.map.values()].filter((s) => s.live || s.pending || s.building);
  }

  renderShelf() {
    const list = this.visible().sort((a, b) => (b.pending ? 1 : 0) - (a.pending ? 1 : 0) || (b.lastUsedAt || b.updatedAt || '').localeCompare(a.lastUsedAt || a.updatedAt || ''));
    const pending = list.filter((s) => s.pending).length;
    const badge = $('#shelfBadge');
    badge.textContent = pending;
    badge.classList.toggle('hidden', !pending);
    $('#btnShelf').setAttribute('aria-label', pending ? `Skills, ${pending} new to try` : 'Skills');
    const grid = $('#shelfGrid');
    if (!list.length) {
      grid.innerHTML = `<p class="empty-shelf">No skills yet. Ask ${esc(this.app.nick)} to make you something, or describe it below.</p>`;
      return;
    }
    grid.innerHTML = list
      .map((s) => {
        const n = s.live || s.pending;
        const shot = n && s.versions.find((v) => v.n === n)?.shot;
        const tag = s.building && !s.live ? `<span class="tag building">${icon('pencil')}Building</span>` : s.pending ? '<span class="tag new">New</span>' : '';
        const ab = s.kind !== 'app' ? `<span class="tag ability" title="${esc(this.app.nick)} can use this while talking">${icon('chat')}</span>` : '';
        return `<button class="skill-card" data-id="${esc(s.id)}" style="--c:${esc(s.color || '#f2b544')}">
          <div class="art ${shot ? 'shot' : ''}" ${shot ? `style="background-image:url('${esc(shot)}')"` : ''}>${shot ? '' : icon(s.icon || guessIcon(`${s.name} ${s.description || ''}`))}</div>
          ${tag}${ab}
          <h4>${esc(s.name)}</h4>
          <p>${esc(s.description || '')}</p>
        </button>`;
      })
      .join('');
    for (const card of grid.querySelectorAll('.skill-card')) {
      let pressT;
      card.onclick = () => {
        if (card.dataset.long) return delete card.dataset.long;
        this.tapCard(card.dataset.id);
      };
      card.oncontextmenu = (e) => {
        e.preventDefault();
        this.showInfo(card.dataset.id);
      };
      card.onpointerdown = () => (pressT = setTimeout(() => ((card.dataset.long = '1'), this.showInfo(card.dataset.id)), 550));
      card.onpointerup = card.onpointerleave = () => clearTimeout(pressT);
    }
  }

  showShelf() {
    this.renderShelf();
    openSheet('sheetShelf');
  }

  tapCard(id) {
    const s = this.map.get(id);
    if (!s) return;
    if (s.building && !s.live && !s.pending) {
      closeSheet('sheetShelf');
      return this.app.workshop.show();
    }
    const n = s.live || s.pending;
    if (['app', 'both'].includes(s.kind) && n && s.frames?.[n]) {
      closeSheet('sheetShelf');
      return this.open(s, n);
    }
    this.showInfo(id);
  }

  async teach() {
    const text = $('#teachText').value.trim();
    if (text.length < 4) return toast('Tell him a little more about it');
    return onlyOnce('build', () => this.teachNow(text), [$('#teachForm button[type=submit], #teachForm .primary')]);
  }

  async teachNow(text) {
    try {
      const r = await api('/api/build', { request: text, kind: $('#teachKind').value });
      $('#teachText').value = '';
      closeSheet('sheetShelf');
      this.app.workshop.watch(r.buildId, { open: true });
      this.app.bear.setMood('excited', 4000);
      this.app.note(`App note: she typed a build request into the workshop herself: "${text}". It's building now (skill id ${r.skillId}). React briefly.`);
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- details ----------
  async showInfo(id) {
    this.infoId = id;
    const s = this.map.get(id);
    if (!s) return;
    $('#infoTitle').textContent = s.name;
    const body = $('#infoBody');
    const n = s.live || s.pending || s.versions.at(-1)?.n;
    const v = s.versions.find((x) => x.n === n);
    let detail = null;
    try {
      detail = await api(`/api/skills/${s.id}?v=${n}`);
    } catch {}
    // An app's own "summary" is read at the start of a conversation, not called while talking, so it is not listed.
    const tools = (detail?.manifest?.tools || []).filter((t) => s.kind !== 'app' && t?.name !== 'summary');
    let access = null;
    try {
      access = await api(`/api/skills/${s.id}/access?v=${n}`);
    } catch {}
    const canOpen = ['app', 'both'].includes(s.kind) && s.frames?.[n];
    body.innerHTML = `
      ${v?.shot ? `<img class="info-shot" src="${esc(v.shot)}" alt="">` : ''}
      <p class="info-desc">${esc(s.description || '')}</p>
      ${tools.length ? `<p class="files">${icon('chat')}<span>${esc(this.app.nick)} can use this while talking: ${tools.map((t) => `<b>${esc(t.name.replace(/_/g, ' '))}</b>`).join(', ')}</span></p>` : ''}
      ${access?.describeAll?.length ? `<p class="files access">${icon(access.needs ? 'lock' : 'check-circle')}<span>${access.needs ? `Asks to ${access.describe.map(esc).join(', ')}.` : `Allowed to ${access.describeAll.map(esc).join(', ')}.`}</span><button class="ghost small" data-act="${access.needs ? 'allow' : 'revoke'}">${access.needs ? 'Allow' : 'Revoke'}</button></p>` : ''}
      ${s.starter ? `<p class="files">${icon('sparkle')}<span>${esc(this.app.nick)} made this one all by himself.</span></p>` : ''}
      <div class="info-actions">
        ${canOpen ? `<button class="primary" data-act="open">Open</button>` : ''}
        ${s.pending ? `<button class="ghost" data-act="keep">Keep v${s.pending}</button><button class="ghost" data-act="reject">Discard v${s.pending}</button>` : ''}
        <button class="ghost danger" data-act="remove">Remove</button>
      </div>
      <form class="change-form" data-act="change"><input placeholder="Change something… (e.g. make it purple)" maxlength="1500"><button class="primary">Change</button></form>
      <h3>Versions</h3>
      <ul class="versions">${s.versions
        .slice()
        .reverse()
        .map(
          (x) => `<li><span class="v">v${x.n}</span><span class="what">${esc(x.summary || x.request || '')}<br><small>${ago(x.finishedAt || x.createdAt)}</small></span>
          <span class="st ${esc(x.status)}">${x.n === s.live ? 'live' : esc(x.status)}</span>
          ${x.n !== s.live && ['review', 'retired', 'approved'].includes(x.status) ? `<button class="ghost" data-restore="${x.n}">${x.status === 'review' ? 'Approve' : 'Restore'}</button>` : ''}</li>`,
        )
        .join('')}</ul>
      ${detail?.files ? `<details class="src"><summary class="files">See the code ${esc(this.app.nick)} wrote (${Object.entries(detail.files).map(([f, c]) => `${f} ${(c.length / 1024).toFixed(1)} KB`).join(', ')})</summary>${Object.entries(detail.files).map(([f, c]) => `<p class="files"><b>${esc(f)}</b></p><pre>${esc(c)}</pre>`).join('')}</details>` : ''}`;
    body.querySelector('[data-act=open]')?.addEventListener('click', () => {
      closeSheet('sheetSkillInfo');
      closeSheet('sheetShelf');
      this.open(s, n);
    });
    body.querySelector('[data-act=keep]')?.addEventListener('click', () => this.approve(s, s.pending));
    body.querySelector('[data-act=allow]')?.addEventListener('click', async () => {
      await api(`/api/skills/${s.id}/grant`, { version: n }).catch((e) => toast(e.message));
      this.showInfo(s.id);
    });
    body.querySelector('[data-act=revoke]')?.addEventListener('click', async () => {
      await api(`/api/skills/${s.id}/revoke`, {}).catch((e) => toast(e.message));
      this.showInfo(s.id);
    });
    body.querySelector('[data-act=reject]')?.addEventListener('click', () => this.reject(s, s.pending));
    body.querySelector('[data-act=remove]')?.addEventListener('click', async () => {
      if (body.dataset.confirm !== s.id) {
        body.dataset.confirm = s.id;
        return toast('Tap Remove again to remove it');
      }
      try {
        await api(`/api/skills/${s.id}/remove`, {});
      } catch (e) {
        return toast(e.message);
      }
      closeSheet('sheetSkillInfo');
      toast(`${s.name} is packed away`);
    });
    body.querySelector('form[data-act=change]').onsubmit = (e) => {
      e.preventDefault();
      const text = e.target.querySelector('input').value.trim();
      if (text) this.change(s, text);
    };
    for (const b of body.querySelectorAll('[data-restore]')) b.onclick = () => this.approve(s, +b.dataset.restore);
    openSheet('sheetSkillInfo');
  }

  async approve(s, n) {
    try {
      const upd = await api(`/api/skills/${s.id}/approve`, { version: n });
      this.update(upd);
      toast(`${upd.name} is yours`);
      this.app.bear.act('celebrate');
      this.app.bear.setMood('proud');
      this.app.note(`App note: she approved ${upd.name} version ${n}; it is live now. React with joy, briefly.`);
    } catch (e) {
      toast(e.message);
    }
  }

  async reject(s, n, reason) {
    try {
      this.update(await api(`/api/skills/${s.id}/reject`, reason ? { version: n, reason } : { version: n }));
      this.app.bear.setMood('sad', 3000);
      this.app.note(`App note: she decided not to keep version ${n} of ${s.name}. Be a good sport, briefly; offer to change it instead.`);
    } catch (e) {
      toast(e.message);
    }
  }

  async change(s, text) {
    return onlyOnce(`change-${s.id}`, () => this.changeNow(s, text));
  }

  async changeNow(s, text) {
    try {
      const r = await api(`/api/skills/${s.id}/revise`, { request: text });
      closeSheet('sheetSkillInfo');
      this.close({ quiet: true });
      this.app.workshop.watch(r.buildId, { open: true });
      this.app.note(`App note: she asked for a change to ${s.name}: "${text}". Version ${r.version} is building now. React briefly.`);
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- runner ----------
  open(skill, version, { fromBear } = {}) {
    const s = this.map.get(skill.id) || skill;
    const url = s.frames?.[version] || skill.frames?.[version];
    if (!url) return toast('That one has no screen');
    this.current = { skill: s, version, at: Date.now() };
    this.askBudget = 25;
    this.errorsSent = 0;
    this.spoken = { n: 0, last: 0, lines: new Set() };
    this.clearBars();
    $('#runner').hidden = false;
    this.setFrame(url);
    document.body.classList.add('app-open');
    this.showReview(version !== s.live ? `Trying ${s.name}${s.live ? ` v${version}` : ''}. Keep it?` : null);
    api(`/api/skills/${s.id}/used`, {}).catch(() => {});
    api(`/api/skills/${s.id}/opened`, { version }).catch(() => {});
    if (!fromBear) this.app.note(`App note: she opened ${s.name}${version !== s.live ? ' (trying the new version)' : ''}. For a small change she asks for while it is open, use tweak_skill.`, { quiet: true });
  }

  setFrame(url) {
    const f = $('#runnerFrame');
    if (f.getAttribute('src') === url) return;
    f.classList.add('swapping');
    f.onload = () => f.classList.remove('swapping');
    f.src = url;
  }

  showReview(text, { undo = false } = {}) {
    const trying = !!text;
    document.body.classList.toggle('reviewing', trying);
    $('#reviewBar').classList.toggle('hidden', !trying);
    $('#reviewText').textContent = text || '';
    let u = $('#rbUndo');
    if (undo && !u) {
      u = document.createElement('button');
      u.className = 'ghost';
      u.id = 'rbUndo';
      u.innerHTML = `${icon('undo')}Undo`;
      u.onclick = () => this.undo();
      $('#reviewBar .rb-btns').prepend(u);
    }
    if (u) u.hidden = !undo;
    const rej = $('#rbReject');
    if (rej) rej.hidden = undo;
  }

  // "Change…" on the bar under an app she is trying: a box for what should change, in place of the buttons.
  // Sending it rebuilds the app with that change (a new version to try); Cancel brings the buttons back.
  askChange() {
    if (!this.current) return;
    const bar = $('#reviewBar');
    if (bar.querySelector('form')) return bar.querySelector('form input').focus();
    const { skill } = this.current;
    const btns = bar.querySelector('.rb-btns');
    const form = document.createElement('form');
    form.className = 'change-form';
    form.innerHTML = `<input aria-label="What should change in ${esc(skill.name)}?" placeholder="What to change?" maxlength="1500" enterkeyhint="send"><button class="ghost" type="button" data-cancel>Cancel</button><button class="primary">Send</button>`;
    btns.hidden = true;
    bar.append(form);
    const done = () => {
      form.remove();
      btns.hidden = false;
    };
    form.querySelector('[data-cancel]').onclick = done;
    form.querySelector('input').focus();
    form.onsubmit = (e) => {
      e.preventDefault();
      const text = form.querySelector('input').value.trim();
      if (!text) return form.querySelector('input').focus();
      done();
      this.change(skill, text);
    };
  }

  close({ fromBear, quiet } = {}) {
    if (!this.current) return;
    $('#reviewBar form.change-form')?.remove();
    $('#reviewBar .rb-btns').hidden = false;
    const s = this.current.skill;
    const ms = Date.now() - (this.current.at || Date.now());
    if (ms > 3000) api(`/api/skills/${s.id}/usage`, { ms }).catch(() => {});
    // Anonymous counts of how the app was used this visit (no text, no values); see server/signals.js.
    if (ms > 3000) api(`/api/skills/${s.id}/signals`, { ms, version: this.current.version, signals: this.current.signals || null }).catch(() => {});
    api(`/api/skills/${s.id}/closed`, {}).catch(() => {});
    this.current = null;
    this.clearBars();
    for (const w of this.waiting || []) w(null);
    this.waiting = [];
    $('#runner').hidden = true;
    $('#runnerFrame').src = 'about:blank';
    document.body.classList.remove('app-open', 'reviewing');
    if (!fromBear && !quiet) this.app.note(`App note: she closed ${s.name}.`, { quiet: true });
  }

  keep() {
    if (!this.current) return;
    const { skill, version } = this.current;
    $('#reviewBar').classList.add('hidden');
    document.body.classList.remove('reviewing');
    this.approve(skill, version);
  }

  async undo() {
    if (!this.current) return;
    try {
      const r = await api(`/api/skills/${this.current.skill.id}/undo`, {});
      toast(r.say || 'Put back the way it was');
    } catch (e) {
      toast(e.message);
    }
  }

  // Quick tweaks arrive as build events (see quick.js): swap the open frame to the new version and back.
  onTweak(ev) {
    const cur = this.current;
    if (ev.type === 'tweak_escalated' && ev.build) {
      toast('That one needs the workshop; I have started on it');
      return;
    }
    if (!cur || cur.skill.id !== ev.skill) return;
    const runner = $('#runner');
    if (ev.type === 'tweak_start') {
      runner.classList.add('tweaking');
      this.app.bear.act?.('think');
      return;
    }
    runner.classList.remove('tweaking');
    if (ev.type === 'tweak' && ev.frame) {
      cur.version = ev.version;
      cur.tweak = ev.version;
      this.setFrame(ev.frame);
      this.app.caption('bear', ev.summary || 'There we are.');
      this.showReview(`v${ev.version}: ${ev.summary || 'a quick change'}`, { undo: true });
    } else if (ev.type === 'tweak_verified' && cur.version === ev.version) {
      $('#reviewText').textContent = `v${ev.version} passed its tests. Keep it?`;
    } else if ((ev.type === 'tweak_reverted' || ev.type === 'tweak_undone') && cur.version === ev.version && ev.frame) {
      cur.version = ev.back;
      cur.tweak = null;
      this.setFrame(ev.frame);
      const s = this.map.get(ev.skill) || cur.skill;
      this.showReview(ev.back !== s.live ? `Back to v${ev.back}. Keep it?` : null);
      if (ev.type === 'tweak_reverted') toast(ev.build ? 'That change did not pass its tests; I am doing it properly in the workshop' : 'That change did not pass its tests, so I put it back');
    }
  }

  // ---------- consent and pickers (small bars over the app) ----------
  clearBars() {
    for (const b of document.querySelectorAll('#runner .host-bar')) b.remove();
  }

  // A bar with a message and buttons; resolves with the chosen key (or null when the app closes).
  bar(text, buttons, { cls = '' } = {}) {
    return new Promise((resolve) => {
      const el = document.createElement('div');
      el.className = `host-bar ${cls}`;
      el.setAttribute('role', 'dialog');
      el.innerHTML = `<p>${text}</p><div class="hb-btns">${buttons.map(([k, label, kind]) => `<button type="button" class="${kind || 'ghost'}" data-k="${esc(k)}">${esc(label)}</button>`).join('')}</div>`;
      const done = (k) => {
        el.remove();
        this.waiting = (this.waiting || []).filter((w) => w !== done);
        resolve(k);
      };
      (this.waiting ||= []).push(done);
      for (const b of el.querySelectorAll('button')) b.onclick = () => done(b.dataset.k);
      $('#runner').appendChild(el);
      el.querySelector('button.primary')?.focus();
    });
  }

  // Asks her once to allow what a skill declared (internet sites, other skills, memories).
  async askAccess(sid) {
    let info;
    try {
      info = await api(`/api/skills/${sid}/access`);
    } catch {
      return false;
    }
    if (!info.needs) return true;
    const s = this.map.get(sid);
    const k = await this.bar(`<b>${esc(s?.name || 'This app')}</b> would like to ${info.describe.map(esc).join(', and ')}.`, [
      ['no', 'Not now'],
      ['yes', 'Allow', 'primary'],
    ]);
    if (k !== 'yes') return false;
    await api(`/api/skills/${sid}/grant`, { version: this.current?.version });
    this.app.note(`App note: she allowed ${s?.name || sid} to ${info.describe.join(', ')}.`);
    return true;
  }

  // Picks or takes a picture, shrunk to `max` pixels; null if she cancels.
  pickPhoto({ camera = false, max = 1024 } = {}) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      if (camera) input.capture = 'environment';
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        this.clearBars();
        resolve(v);
      };
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return finish(null);
        try {
          const bmp = await createImageBitmap(file);
          const k = Math.min(1, (+max || 1024) / Math.max(bmp.width, bmp.height));
          const c = document.createElement('canvas');
          c.width = Math.round(bmp.width * k);
          c.height = Math.round(bmp.height * k);
          c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
          finish({ dataUrl: c.toDataURL('image/jpeg', 0.86), width: c.width, height: c.height });
        } catch {
          finish(null);
        }
      };
      input.oncancel = () => finish(null);
      // The tap inside the app usually lets the picker open straight away; if not, one more tap here does.
      try {
        input.click();
      } catch {}
      this.bar(camera ? 'Take or choose a picture' : 'Choose a picture', [
        ['no', 'Cancel'],
        ['pick', camera ? 'Camera' : 'Choose', 'primary'],
      ]).then((k) => {
        if (k === 'pick') {
          input.click();
          this.bar('Waiting for the picture…', [['no', 'Cancel']]).then((k2) => k2 === 'no' && finish(null));
        } else finish(null);
      });
    });
  }

  // Spoken lines are rationed (the speech models have small daily quotas): a few per visit, never the same
  // line twice, never in quick succession, not while a live voice chat is on. Everything else stays silent text.
  async sayAloud(sid, text) {
    const sp = this.spoken;
    const now = Date.now();
    if (!sp || this.app.session?.on || sp.n >= 4 || now - sp.last < 6000 || sp.lines.has(text)) return false;
    sp.n++;
    sp.last = now;
    sp.lines.add(text);
    try {
      const r = await api(`/api/skills/${sid}/say`, { text });
      if (!r?.data || this.current?.skill.id !== sid) return false;
      await this.app.audio.playEncoded(r.data);
      return true;
    } catch {
      return false;
    }
  }

  // Send the skill's saved data to its open frame (after the bear changed it by voice).
  async pushStorage() {
    if (!this.current) return;
    const sid = this.current.skill.id;
    try {
      const { value } = await api(`/api/skills/${sid}/storage`, { op: 'all' });
      if (this.current?.skill.id === sid) $('#runnerFrame').contentWindow?.postMessage({ __bear: 1, event: 'storage', data: value }, '*');
    } catch {}
  }

  // ---------- bridge ----------
  async onMessage(e) {
    const frame = $('#runnerFrame');
    if (!this.current || e.source !== frame.contentWindow) return;
    const d = e.data;
    if (!d || !d.__bear || typeof d.method !== 'string') return;
    let result;
    let error;
    try {
      result = await this.handle(d.method, Array.isArray(d.args) ? d.args : []);
    } catch (err) {
      error = err.message || 'failed';
    }
    if (d.id) frame.contentWindow?.postMessage({ __bear: 1, id: d.id, result, error }, '*');
  }

  // Calls that may need her OK first: ask once, then try again.
  async withAccess(sid, fn) {
    try {
      const r = await fn();
      if (r?.needsApproval && (await this.askAccess(sid))) return fn();
      return r;
    } catch (e) {
      if (e.status === 403 && e.data?.needsApproval && (await this.askAccess(sid))) return fn();
      throw e;
    }
  }

  async handle(method, args) {
    const sid = this.current.skill.id;
    const app = this.app;
    switch (method) {
      case 'ready':
        return true;
      case 'say': {
        const text = String(args[0] || '').slice(0, 400).trim();
        if (!text) return false;
        if (args[1]) app.bear.setMood(String(args[1]));
        app.caption('bear', text);
        if (args[2]?.aloud) return this.sayAloud(sid, text);
        return true;
      }
      case 'react': {
        const x = args[0];
        const name = typeof x === 'string' ? x : '';
        const mood = (x && typeof x === 'object' && x.mood) || (MOODS.includes(name) ? name : null);
        const action = (x && typeof x === 'object' && x.action) || (ACTIONS.includes(name) ? name : null);
        if (mood && MOODS.includes(mood)) app.bear.setMood(mood, 5000);
        if (action && ACTIONS.includes(action)) app.bear.act(action);
        return true;
      }
      case 'mood':
        app.bear.setMood(String(args[0]));
        return true;
      case 'act':
        app.bear.act(String(args[0]));
        return true;
      case 'celebrate':
        app.bear.act('celebrate');
        app.bear.setMood('excited', 4000);
        return true;
      case 'haptic':
        navigator.vibrate?.(args[0]);
        return true;
      case 'close':
        this.close();
        return true;
      case 'storage.get':
        return (await api(`/api/skills/${sid}/storage`, { op: 'get', key: args[0], fallback: args[1] })).value;
      case 'storage.set':
        await api(`/api/skills/${sid}/storage`, { op: 'set', key: args[0], value: args[1] });
        return true;
      case 'storage.remove':
        await api(`/api/skills/${sid}/storage`, { op: 'remove', key: args[0] });
        return true;
      case 'storage.all':
        return (await api(`/api/skills/${sid}/storage`, { op: 'all' })).value;
      case 'ask': {
        if (this.askBudget-- <= 0) throw new Error('This app has asked enough questions for now');
        const r = await api(`/api/skills/${sid}/ask`, { prompt: args[0], system: args[1]?.system });
        return r.text;
      }
      case 'ai': {
        if (this.askBudget-- <= 0) throw new Error('This app has asked enough questions for now');
        const r = await api(`/api/skills/${sid}/ai`, args[0] || {});
        return args[0]?.json ? r.json : r.text;
      }
      case 'tool':
        return await this.withAccess(sid, () => api(`/api/skills/${sid}/run`, { name: args[0], input: args[1], version: this.current?.version }));
      case 'skills.call':
        return await this.withAccess(sid, () => api(`/api/skills/${sid}/call`, { skill: args[0], tool: args[1], input: args[2] }));
      case 'notify':
        return await api(`/api/skills/${sid}/notify`, { text: args[0] });
      case 'schedule.add':
        return await api(`/api/skills/${sid}/schedule`, { op: 'add', when: args[0], text: args[1], repeat: args[2]?.repeat });
      case 'schedule.list':
        return (await api(`/api/skills/${sid}/schedule`, { op: 'list' })).items;
      case 'schedule.cancel':
        return await api(`/api/skills/${sid}/schedule`, { op: 'cancel', id: args[0] });
      case 'photo':
        return await this.pickPhoto(args[0] || {});
      case 'remember': {
        const text = String(args[0] || '').trim().slice(0, 300);
        if (!text) return { remembered: false };
        const k = await this.bar(`Shall I keep this in my memory? <i>“${esc(text)}”</i>`, [
          ['no', 'No thanks'],
          ['yes', 'Keep it', 'primary'],
        ]);
        if (k !== 'yes') return { remembered: false };
        const r = await api(`/api/skills/${sid}/remember`, { text });
        if (r.remembered) app.fx?.({ type: 'memory', text });
        return { remembered: !!r.remembered };
      }
      case 'memories.quiz':
        return await this.withAccess(sid, () => api(`/api/skills/${sid}/quiz`, args[0] || {}));
      case 'signals':
        // The latest running totals for this visit; sent to the server when she closes the app.
        if (args[0] && typeof args[0] === 'object') this.current.signals = args[0];
        return;
      case 'error': {
        const extra = args[1] && typeof args[1] === 'object' ? args[1] : {};
        console.warn(`[${sid}]`, args[0], extra);
        const where = extra.line ? ` (ui.html line ${extra.line}${extra.col ? `:${extra.col}` : ''})` : '';
        const msg = `${String(args[0] || '')}${where}${extra.stack ? `\n${String(extra.stack).slice(0, 500)}` : ''}`;
        // The bear's doctor collects these; a live app that keeps failing gets a fixed version built.
        if ((this.errorsSent = (this.errorsSent || 0) + 1) <= 6) api(`/api/skills/${sid}/report`, { message: msg, version: this.current?.version }).catch(() => {});
        return;
      }
      default:
        throw new Error(`Unknown bridge call ${method}`);
    }
  }
}
