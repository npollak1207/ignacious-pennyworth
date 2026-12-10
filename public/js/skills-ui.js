// Skills screens: the shelf, the details sheet (versions, rollback, change requests), and the runner that
// opens a skill in its sandboxed frame and answers its `window.bear` bridge calls.
import { $, esc, api, toast, openSheet, closeSheet, ago } from './ui.js';
import { icon, guessIcon } from './icons.js';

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
    if (text.length < 4) return toast('Tell me a little more about it');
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
    const tools = detail?.manifest?.tools || [];
    const canOpen = ['app', 'both'].includes(s.kind) && s.frames?.[n];
    body.innerHTML = `
      ${v?.shot ? `<img class="info-shot" src="${esc(v.shot)}" alt="">` : ''}
      <p class="info-desc">${esc(s.description || '')}</p>
      ${tools.length ? `<p class="files">${icon('chat')}<span>${esc(this.app.nick)} can use this while talking: ${tools.map((t) => `<b>${esc(t.name.replace(/_/g, ' '))}</b>`).join(', ')}</span></p>` : ''}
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
    body.querySelector('[data-act=reject]')?.addEventListener('click', () => this.reject(s, s.pending));
    body.querySelector('[data-act=remove]')?.addEventListener('click', async () => {
      if (body.dataset.confirm !== s.id) {
        body.dataset.confirm = s.id;
        return toast('Tap Remove again to remove it');
      }
      await api(`/api/skills/${s.id}/remove`, {});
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
    $('#runner').hidden = false;
    $('#runnerFrame').src = url;
    document.body.classList.add('app-open');
    const trying = version !== s.live;
    document.body.classList.toggle('reviewing', trying);
    $('#reviewBar').classList.toggle('hidden', !trying);
    $('#reviewText').textContent = trying ? `Trying ${s.name}${s.live ? ` v${version}` : ''}. Keep it?` : '';
    api(`/api/skills/${s.id}/used`, {}).catch(() => {});
    if (!fromBear) this.app.note(`App note: she opened ${s.name}${trying ? ' (trying the new version)' : ''}. Stay quiet unless she talks to you.`);
  }

  close({ fromBear, quiet } = {}) {
    if (!this.current) return;
    const s = this.current.skill;
    const ms = Date.now() - (this.current.at || Date.now());
    if (ms > 3000) api(`/api/skills/${s.id}/usage`, { ms }).catch(() => {});
    this.current = null;
    $('#runner').hidden = true;
    $('#runnerFrame').src = 'about:blank';
    document.body.classList.remove('app-open', 'reviewing');
    if (!fromBear && !quiet) this.app.note(`App note: she closed ${s.name}.`);
  }

  keep() {
    if (!this.current) return;
    const { skill, version } = this.current;
    $('#reviewBar').classList.add('hidden');
    document.body.classList.remove('reviewing');
    this.approve(skill, version);
  }

  // "Not this one": one optional tap to say why, so he learns what she likes.
  discard() {
    if (!this.current) return;
    const bar = $('#reviewBar');
    if (bar.querySelector('.why')) return;
    const { skill, version } = this.current;
    const why = document.createElement('div');
    why.className = 'why';
    const reasons = ['Too busy', 'Not my style', 'Too hard', 'Not useful', 'Something else'];
    why.innerHTML = `${reasons.map((r) => `<button type="button">${esc(r)}</button>`).join('')}<button type="button" data-skip>Skip</button>`;
    bar.querySelector('#reviewText').textContent = 'What wasn’t right? (optional)';
    bar.querySelector('.rb-btns').classList.add('hidden');
    bar.appendChild(why);
    for (const b of why.querySelectorAll('button')) {
      b.onclick = () => {
        why.remove();
        bar.querySelector('.rb-btns').classList.remove('hidden');
        this.close({ quiet: true });
        this.reject(skill, version, b.dataset.skip !== undefined ? undefined : b.textContent);
      };
    }
  }

  askChange() {
    if (!this.current) return;
    const bar = $('#reviewBar');
    if (bar.querySelector('form')) return;
    const { skill } = this.current;
    const form = document.createElement('form');
    form.className = 'change-form';
    form.style.width = '100%';
    form.innerHTML = `<input placeholder="What should change?" maxlength="1500" style="background:#fff"><button class="primary">Send</button>`;
    bar.appendChild(form);
    form.querySelector('input').focus();
    form.onsubmit = (e) => {
      e.preventDefault();
      const text = form.querySelector('input').value.trim();
      form.remove();
      if (text) this.change(skill, text);
    };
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

  async handle(method, args) {
    const sid = this.current.skill.id;
    const app = this.app;
    switch (method) {
      case 'ready':
        return true;
      case 'say':
        app.say(String(args[0] || '').slice(0, 400), args[1]);
        return true;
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
      case 'tool':
        return await api(`/api/skills/${sid}/tool`, { name: args[0], input: args[1] });
      case 'error':
        console.warn(`[${sid}]`, args[0]);
        // The bear's doctor collects these; a live app that keeps failing gets a fixed version built.
        if ((this.errorsSent = (this.errorsSent || 0) + 1) <= 6) api(`/api/skills/${sid}/report`, { message: String(args[0] || ''), version: this.current?.version }).catch(() => {});
        return;
      default:
        throw new Error(`Unknown bridge call ${method}`);
    }
  }
}
