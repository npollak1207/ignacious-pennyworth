// The workshop view: watch the bear program itself, live. Thoughts, the code appearing file by file,
// test runs with screenshots, then the "try it / keep it" card.
import { $, esc, api, toast, openSheet, closeSheet } from './ui.js';
import { icon, guessIcon } from './icons.js';

const PHASES = ['planning', 'painting', 'writing', 'testing', 'reviewing', 'ready'];
const PROGRESS = { queued: 3, planning: 10, painting: 22, writing: 35, testing: 70, reviewing: 84, ready: 100, failed: 100 };

export class Workshop {
  constructor(app) {
    this.app = app;
    this.b = null; // current build view-model
    $('#sheetBuild').addEventListener('closed', () => this.pill());
  }

  async watch(buildId, { open = false } = {}) {
    if (this.b?.id === buildId) {
      if (open) this.show();
      return;
    }
    let snap;
    try {
      snap = await api(`/api/builds/${buildId}`);
    } catch {
      return;
    }
    this.b = {
      id: snap.id,
      skillId: snap.skillId,
      version: snap.version,
      request: snap.request,
      phase: snap.phase,
      phaseText: snap.phaseText,
      files: { ...(snap.files || {}) },
      order: Object.keys(snap.files || {}),
      tab: null,
      writing: null,
      usd: snap.usd,
      status: snap.status,
      thought: null,
      tests: null,
      result: snap.result,
      bytes: 0,
    };
    for (const ev of snap.log || []) this.apply(ev, true);
    // The log has no file contents (deltas are not kept), so take the files as they are right now.
    Object.assign(this.b.files, snap.files || {});
    for (const f of Object.keys(snap.files || {})) if (!this.b.order.includes(f)) this.b.order.push(f);
    this.b.tab ||= this.b.order.includes('ui.html') ? 'ui.html' : this.b.order[0];
    this.app.building = snap.status === 'running' || snap.status === 'queued' ? 1 : 0;
    this.renderAll();
    if (open) this.show();
    else this.pill();
  }

  show() {
    if (!this.b) return toast('Nothing on the workbench right now');
    openSheet('sheetBuild');
    $('#buildPill').classList.add('hidden');
    this.renderAll();
  }

  pill() {
    const p = $('#buildPill');
    if (!this.b || !$('#sheetBuild').hidden) return p.classList.add('hidden');
    const s = this.app.skills.map.get(this.b.skillId);
    const done = this.b.status === 'done' || this.b.status === 'failed';
    if (done && this.b.dismissed) return p.classList.add('hidden');
    p.classList.remove('hidden');
    p.classList.toggle('done', done);
    p.querySelector('.hh').innerHTML = icon(done ? (this.b.status === 'done' ? s?.icon || guessIcon(`${s?.name || ''} ${s?.description || ''}`) : 'alert') : 'pencil');
    p.querySelector('.bp-text').textContent = done ? (this.b.status === 'done' ? `${s?.name || 'New skill'} is ready!` : 'The build hit a snag') : `${this.b.phaseText || 'Building'}…`;
    p.querySelector('.bp-bar i').style.width = `${this.progress()}%`;
  }

  progress() {
    let p = PROGRESS[this.b.phase] ?? 10;
    if (this.b.phase === 'writing') p = Math.min(66, 35 + this.b.bytes / 2000);
    return p;
  }

  onEvent(ev) {
    if (!this.b || ev.build !== this.b.id) {
      // A new build started somewhere (her voice, the shelf, or another device): follow it.
      if (ev.type === 'queued' || (ev.type === 'phase' && (!this.b || this.b.status !== 'running'))) this.watch(ev.build, { open: false });
      return;
    }
    this.apply(ev, false);
  }

  apply(ev, replay) {
    const b = this.b;
    switch (ev.type) {
      case 'phase':
        b.phase = ev.phase;
        b.phaseText = ev.text;
        if (!replay) this.renderSteps();
        break;
      case 'thought': {
        const m = /^\*\*(.+?)\*\*\s*([\s\S]*)$/.exec(ev.text.trim());
        b.thought = m ? { title: m[1], text: tidy(m[2]) } : { title: 'Thinking', text: tidy(ev.text) };
        if (!replay) this.renderThought();
        break;
      }
      case 'narration':
        b.narr = ((b.narr || '') + ev.text).slice(-400);
        if (!replay && ev.text.trim()) {
          b.thought = { title: `${this.app.nick} says`, text: b.narr.replace(/\*\*/g, '').trim() };
          this.renderThought();
        }
        break;
      case 'file_start':
        b.writing = ev.path;
        b.files[ev.path] = '';
        if (!b.order.includes(ev.path)) b.order.push(ev.path);
        b.tab = ev.path;
        if (!replay) this.renderTabs(), this.renderCode(true);
        break;
      case 'file_delta':
        b.files[ev.path] = (b.files[ev.path] || '') + ev.text;
        b.bytes += ev.text.length;
        if (!replay && b.tab === ev.path) this.appendCode(ev.text);
        if (!replay && b.bytes % 20 < ev.text.length) this.pill();
        break;
      case 'file_end':
        b.writing = null;
        if (!replay) this.renderTabs(), this.renderCode(false);
        break;
      case 'edit':
        b.thought = { title: `Fixing ${ev.path}`, text: `“${ev.find.slice(0, 90)}…” → better` };
        if (!replay) this.renderThought(), this.refreshFiles();
        break;
      case 'image':
        b.image = ev.url;
        b.thought = { title: `Painted ${ev.name.replace(/\.webp$/, '').replace(/-/g, ' ')}`, text: '' };
        if (!replay) this.renderThought();
        break;
      case 'tests':
        b.tests = ev;
        if (!replay) this.renderTests();
        if (!replay && !ev.pass) this.app.bear.setMood('focused', 4000);
        break;
      case 'cost':
        b.usd = ev.usd;
        break;
      case 'note':
        b.thought = { title: 'Note', text: ev.text };
        if (!replay) this.renderThought();
        break;
      case 'done':
        b.status = ev.ok ? 'done' : 'failed';
        b.phase = ev.ok ? 'ready' : 'failed';
        b.result = { ok: ev.ok, summary: ev.summary, howTo: ev.howTo };
        b.done = ev;
        this.app.building = 0;
        if (!replay) {
          this.renderAll();
          this.celebrate(ev);
        }
        break;
      case 'queued':
        b.status = 'queued';
        break;
    }
    if (!replay && ev.type !== 'file_delta') this.pill();
    if (ev.type === 'phase' && !replay) this.app.building = 1;
  }

  celebrate(ev) {
    const app = this.app;
    if (ev.ok) {
      app.bear.act('celebrate');
      app.bear.setMood('proud', 6000);
      // In a live conversation the bear announces it itself (the server tells it); otherwise say it here.
      if (!app.session.ready) app.say(ev.summary, 'proud');
    } else {
      app.bear.setMood('sad', 5000);
      if (!app.session.ready) app.say(ev.gaveUp ? ev.summary : `Hmm, that one didn't work out. ${ev.summary}`, 'sad');
    }
    this.pill();
  }

  async refreshFiles() {
    try {
      const snap = await api(`/api/builds/${this.b.id}`);
      Object.assign(this.b.files, snap.files || {});
      this.renderCode(false);
    } catch {}
  }

  // ---------- rendering ----------
  renderAll() {
    if (!this.b) return;
    $('#sheetBuild .workshop').classList.toggle('is-done', !!(this.b.done || this.b.result));
    const s = this.app.skills.map.get(this.b.skillId);
    $('#wsEmoji').innerHTML = icon(this.b.status === 'done' ? s?.icon || guessIcon(`${s?.name || ''} ${s?.description || ''}`) : 'pencil');
    $('#wsTitle').textContent = s ? (s.live ? `${s.name}, version ${this.b.version}` : s.name) : 'Workshop';
    $('#wsRequest').textContent = this.b.request;
    this.renderSteps();
    this.renderThought();
    this.renderTabs();
    this.renderCode(!!this.b.writing);
    this.renderTests();
    this.renderDone();
    this.pill();
  }

  renderSteps() {
    const i = PHASES.indexOf(this.b.phase === 'failed' ? 'ready' : this.b.phase);
    for (const li of document.querySelectorAll('#wsSteps li')) {
      const k = PHASES.indexOf(li.dataset.ph);
      li.className = k < i ? 'done' : k === i ? 'now' : '';
    }
  }

  renderThought() {
    const t = this.b.thought;
    const el = $('#wsThought');
    if (!t) {
      el.innerHTML = `<b>${this.b.status === 'queued' ? 'Waiting for the workbench…' : 'Getting ready…'}</b><span></span>`;
      return;
    }
    el.innerHTML = `${this.b.image ? `<img src="${esc(this.b.image)}" alt="" style="float:right;width:58px;height:58px;object-fit:cover;border-radius:12px;margin-left:8px">` : ''}<b>${esc(t.title)}</b><span>${esc(t.text.slice(0, 260))}</span>`;
  }

  renderTabs() {
    const tabs = $('#wsTabs');
    tabs.innerHTML = this.b.order.map((f) => `<button class="${f === this.b.tab ? 'on' : ''}" data-f="${esc(f)}">${esc(f)}${f === this.b.writing ? '<span class="dot"></span>' : ''}</button>`).join('');
    for (const btn of tabs.querySelectorAll('button')) {
      btn.onclick = () => {
        this.b.tab = btn.dataset.f;
        this.renderTabs();
        this.renderCode(this.b.writing === this.b.tab);
      };
    }
  }

  renderCode(streaming) {
    const pre = $('#wsCode');
    const f = this.b.tab || this.b.order[0];
    const text = (f && this.b.files[f]) || '';
    if (streaming) {
      pre.textContent = text;
      const cur = document.createElement('span');
      cur.className = 'cur';
      pre.appendChild(cur);
      this.cursor = cur;
    } else {
      pre.innerHTML = highlight(text, f);
      this.cursor = null;
    }
    pre.scrollTop = streaming ? pre.scrollHeight : 0;
    this.meta();
  }

  appendCode(text) {
    const pre = $('#wsCode');
    if (!this.cursor) return this.renderCode(true);
    this.cursor.before(document.createTextNode(text));
    const nearBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 160;
    if (nearBottom) pre.scrollTop = pre.scrollHeight;
    if (Math.random() < 0.1) this.meta();
  }

  meta() {
    const f = this.b.tab;
    const text = (f && this.b.files[f]) || '';
    const total = Object.values(this.b.files).reduce((n, t) => n + (t?.length || 0), 0);
    $('#wsMeta').innerHTML = `<span>${f ? `${text.split('\n').length} lines` : ''}</span><span>${(total / 1024).toFixed(1)} KB written · ~$${(this.b.usd || 0).toFixed(2)}</span>`;
  }

  renderTests() {
    const box = $('#wsTests');
    const t = this.b.tests;
    if (!t) return (box.innerHTML = '');
    const items = [
      ...t.problems.map((p) => ({ ok: false, text: p })),
      ...t.tests.map((x) => ({ ok: x.ok, text: x.ok ? x.name : `${x.name}: ${x.detail}` })),
      ...(t.toolTests || []).map((x) => ({ ok: x.ok, text: `${x.tool}(): ${x.ok ? 'works' : x.detail}` })),
      ...(t.console || []).slice(0, 3).map((c) => ({ ok: false, text: c })),
    ];
    box.innerHTML = `${t.shot ? `<img src="${esc(t.shot)}" alt="Screenshot from the test" id="wsShot">` : ''}
      <ul><li class="run">Test run ${t.run}: ${t.pass ? 'everything passed' : 'found things to fix'}</li>
      ${items.map((i) => `<li class="${i.ok ? '' : 'bad'}">${icon(i.ok ? 'check' : 'close')}<span>${esc(i.text)}</span></li>`).join('')}</ul>`;
    const img = $('#wsShot');
    if (img) img.onclick = () => window.open(img.src, '_blank', 'noopener');
  }

  renderDone() {
    const box = $('#wsDone');
    const b = this.b;
    if (!b.done && !b.result) return box.classList.add('hidden');
    const s = this.app.skills.map.get(b.skillId);
    const shot = s?.versions?.find((v) => v.n === b.version)?.shot;
    const ok = b.result?.ok;
    box.classList.remove('hidden');
    box.innerHTML = `${ok && shot ? `<img src="${esc(shot)}" alt="">` : ''}<div class="body">
      <h3>${ok ? `${icon(s?.icon || guessIcon(`${s?.name || ''} ${s?.description || ''}`))}${esc(s?.name || 'Ready')}` : 'This one did not work out'}</h3>
      <p>${esc(b.result?.summary || '')}</p>
      ${ok && b.result?.howTo ? `<p><b>How:</b> ${esc(b.result.howTo)}</p>` : ''}
      <div class="btns">${
        ok
          ? `${s && ['app', 'both'].includes(s.kind) ? '<button class="primary" data-a="try">Try it</button>' : ''}<button class="${s && ['app', 'both'].includes(s.kind) ? 'ghost' : 'primary'}" data-a="keep">Keep it</button><button class="ghost" data-a="info">Change…</button>`
          : '<button class="ghost" data-a="close">OK</button>'
      }</div></div>`;
    box.querySelector('[data-a=try]')?.addEventListener('click', () => {
      closeSheet('sheetBuild');
      b.dismissed = true;
      this.pill();
      this.app.skills.open(s, b.version);
    });
    box.querySelector('[data-a=keep]')?.addEventListener('click', () => {
      this.app.skills.approve(s, b.version);
      closeSheet('sheetBuild');
      b.dismissed = true;
      this.pill();
    });
    box.querySelector('[data-a=info]')?.addEventListener('click', () => {
      closeSheet('sheetBuild');
      this.app.skills.showInfo(b.skillId);
    });
    box.querySelector('[data-a=close]')?.addEventListener('click', () => {
      closeSheet('sheetBuild');
      b.dismissed = true;
      this.pill();
    });
  }
}

// Thought summaries sometimes mention internal names ("part_0" for the first screenshot); make them read naturally.
function tidy(t) {
  return t.replace(/`?part_(\d+)`?/g, (_, n) => `screenshot ${+n + 1}`).replace(/`/g, '').replace(/\s+/g, ' ').trim();
}

// Tiny highlighter: enough color to read the code, cheap enough for phones.
function highlight(code, file) {
  let h = esc(code);
  if (/\.json$/.test(file)) return h.replace(/(&quot;[^&\n]*?&quot;)(\s*:)/g, '<span class="tag-c">$1</span>$2').replace(/:\s*(&quot;[^\n]*?&quot;)/g, ': <span class="str-c">$1</span>');
  h = h.replace(/(&lt;!--[\s\S]*?--&gt;|\/\*[\s\S]*?\*\/|(?<![:'"])\/\/[^\n]*)/g, '<span class="com-c">$1</span>');
  h = h.replace(/(&lt;\/?)([a-zA-Z][\w-]*)/g, '$1<span class="tag-c">$2</span>');
  h = h.replace(/\b(const|let|var|function|return|if|else|for|while|await|async|new|class|switch|case|break|true|false|null)\b/g, '<span class="kw-c">$1</span>');
  return h;
}
