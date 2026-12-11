// The workshop view: watch the bear program itself, live. His plan (spec and acceptance criteria), the app
// materialising in a live preview as its files stream in, the code, patches, test runs with screenshots,
// the critique and what he learned, then the "try it / keep it" card. For a bigger idea, three design sketches
// to pick from first; along the way, what the AI tester found and whether her saved data came through.
// Quick-tweak events for an open app are handed to the skills runner.
import { $, esc, api, toast, openSheet, closeSheet } from './ui.js';
import { icon, guessIcon } from './icons.js';
import { openViewer } from './media-ui.js';

const PHASES = ['planning', 'painting', 'writing', 'testing', 'reviewing', 'ready'];
const PROGRESS = { queued: 3, planning: 10, sketching: 14, choosing: 16, painting: 22, writing: 35, testing: 70, fixing: 74, reviewing: 84, polishing: 90, ready: 100, failed: 100 };
const STEP_OF = { fixing: 'testing', polishing: 'reviewing', sketching: 'planning', choosing: 'planning' };

export class Workshop {
  constructor(app) {
    this.app = app;
    this.b = null; // current build view-model
    $('#sheetBuild').addEventListener('closed', () => this.pill());
    this.mountLive();
  }

  // The plan card and the live preview are added to the workshop sheet here (index.html stays as it is).
  mountLive() {
    const card = $('#sheetBuild .workshop');
    if (!card || $('#wsLive')) return;
    const spec = document.createElement('div');
    spec.className = 'ws-spec hidden';
    spec.id = 'wsSpec';
    $('#wsThought').after(spec);
    const sk = document.createElement('div');
    sk.className = 'ws-sketches hidden';
    sk.id = 'wsSketches';
    spec.after(sk);
    const live = document.createElement('div');
    live.className = 'ws-live hidden';
    live.id = 'wsLive';
    live.innerHTML = `<div class="ws-view" role="tablist"><button type="button" data-v="preview" class="on">${icon('eye')}Live preview</button><button type="button" data-v="code">${icon('pencil')}Code</button></div>
      <div class="ws-phone"><iframe class="a" title="Live preview" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe><iframe class="b" title="Live preview" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe><span class="ws-phone-cap"></span></div>`;
    card.querySelector('.code-wrap').before(live);
    for (const btn of live.querySelectorAll('.ws-view button')) btn.onclick = () => this.setView(btn.dataset.v, true);
  }

  setView(v, byHand) {
    if (!this.b) return;
    if (byHand) this.b.viewChosen = true;
    this.b.view = v;
    for (const btn of document.querySelectorAll('#wsLive .ws-view button')) btn.classList.toggle('on', btn.dataset.v === v);
    $('#sheetBuild .workshop').classList.toggle('show-preview', v === 'preview');
    if (v === 'preview') this.reloadPreview(true);
  }

  // Double-buffered: the next version loads in the hidden frame and replaces the visible one when ready,
  // so the app seems to materialise in place instead of flashing.
  reloadPreview(now) {
    const b = this.b;
    if (!b?.preview || b.view !== 'preview' || $('#sheetBuild').hidden) return;
    const since = Date.now() - (this.lastPreview || 0);
    if (!now && since < 1200) {
      clearTimeout(this.previewTimer);
      this.previewTimer = setTimeout(() => this.reloadPreview(true), 1200 - since);
      return;
    }
    this.lastPreview = Date.now();
    const phone = $('#wsLive .ws-phone');
    const [x, y] = phone.querySelectorAll('iframe');
    const front = x.classList.contains('front') ? x : y.classList.contains('front') ? y : null;
    const back = front === x ? y : x;
    back.onload = () => {
      back.classList.add('front');
      if (front && front !== back) front.classList.remove('front');
    };
    back.src = `${b.preview}&r=${Date.now()}`;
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
      preview: snap.preview,
      spec: snap.spec,
      library: snap.library || null,
      view: 'code',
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
    if (typeof ev.type === 'string' && ev.type.startsWith('tweak')) return this.app.skills?.onTweak?.(ev);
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
        if (b.status === 'queued') b.status = 'running';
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
        if (!replay) {
          this.renderTabs(), this.renderCode(true);
          if (ev.path === 'ui.html') $('#wsLive')?.classList.remove('hidden');
        }
        break;
      case 'file_delta':
        b.files[ev.path] = (b.files[ev.path] || '') + ev.text;
        b.bytes += ev.text.length;
        if (!replay && b.tab === ev.path && b.view !== 'preview') this.appendCode(ev.text);
        if (!replay && b.bytes % 20 < ev.text.length) this.pill();
        if (!replay && ev.path === 'ui.html') {
          // Once there is something to look at, show it taking shape (unless she picked the code view).
          if (!b.viewChosen && b.view !== 'preview' && b.files['ui.html'].length > 1500) this.setView('preview');
          this.reloadPreview();
        }
        break;
      case 'file_update':
        if (typeof ev.content === 'string') {
          b.files[ev.path] = ev.content;
          if (!b.order.includes(ev.path)) b.order.push(ev.path);
        }
        if (!replay) {
          if (b.tab === ev.path && b.view !== 'preview') this.renderCode(false);
          if (ev.path === 'ui.html') this.reloadPreview();
        }
        break;
      case 'spec':
        b.spec = ev.spec;
        if (!replay) this.renderSpec();
        break;
      case 'narrate':
        b.thought = { title: `${this.app.nick}`, text: ev.text };
        if (!replay) this.renderThought();
        break;
      case 'painting':
        b.thought = { title: `Painting ${String(ev.name || '').replace(/-/g, ' ')}`, text: 'while the code is written' };
        if (!replay) this.renderThought();
        break;
      case 'patch':
        b.thought = { title: `Patched ${ev.path}`, text: `${ev.applied} change${ev.applied === 1 ? '' : 's'} (+${ev.added} −${ev.removed} lines)${ev.failed ? `, ${ev.failed} did not fit` : ''}` };
        if (!replay) this.renderThought();
        break;
      case 'review':
        b.thought = { title: 'Code review', text: ev.bugs.map((x) => x.problem).join(' · ') };
        if (!replay) this.renderThought();
        break;
      case 'critique':
        b.critique = ev;
        b.thought = { title: ev.verdict === 'ship' ? `Design check: ${ev.score}/10, looks right` : `Design check: ${ev.score}/10, polishing`, text: (ev.issues || []).map((x) => x.problem).join(' · ') };
        if (!replay) this.renderThought(), this.renderSpec();
        break;
      case 'root_cause':
        b.thought = { title: 'Found it', text: ev.text };
        if (!replay) this.renderThought();
        break;
      case 'lesson':
        b.lessons = [...(b.lessons || []), ev.text];
        b.thought = { title: 'Learned for next time', text: ev.text };
        if (!replay) this.renderThought(), this.renderSpec();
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
        b.images = [...(b.images || []), ev.url].slice(-3);
        b.thought = { title: `Painted ${ev.name.replace(/\.webp$/, '').replace(/-/g, ' ')}`, text: '' };
        if (!replay) this.renderThought();
        break;
      case 'tests':
        b.tests = ev;
        if (!replay) this.renderTests(), this.renderSpec(), this.reloadPreview(true);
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
      case 'sketches':
        b.sketches = { items: ev.items || [], chosen: null, recommended: ev.recommended };
        b.thought = { title: 'Three sketches', text: 'Which one do you like? Or just say build it.' };
        if (!replay) {
          this.renderSketches(), this.renderThought();
          if ($('#sheetBuild').hidden) this.show();
          const list = b.sketches.items.map((x) => `${x.i}) "${x.title}": ${x.note}`).join(' ');
          if (this.app.session.ready) this.app.note(`Workshop note: you sketched three designs for the app you are building; they are on her screen now. ${list} Say something like "I've sketched three, which do you like?" and pass her pick to choose_sketch (or "any" if she says just build it). If she says nothing for a minute and a half you will go with your favourite.`);
          else this.app.say("I've sketched three. Which do you like?", 'happy');
        }
        break;
      case 'sketch_chosen':
        if (b.sketches) b.sketches.chosen = ev.chosen;
        b.thought = { title: ev.by === 'her' ? `Building "${ev.title}"` : `Going with "${ev.title}"`, text: ev.by === 'timeout' ? 'my favourite, since nobody picked' : '' };
        if (!replay) this.renderSketches(), this.renderThought();
        break;
      case 'tester_start':
        b.thought = { title: 'Trying it like you would', text: 'a tester is tapping through it on a phone, with made-up entries' };
        if (!replay) this.renderThought();
        break;
      case 'tester':
        b.tester = ev;
        b.thought = { title: `Tester: ${ev.goals.filter((g) => g.ok).length} of ${ev.goals.length} things worked first time`, text: (ev.findings || []).map((f) => f.problem).join(' · ') || 'nothing confusing' };
        if (!replay) this.renderThought(), this.renderTests();
        break;
      case 'datasafe':
        b.datasafe = ev;
        b.thought = ev.pass ? { title: 'Your saved things are safe', text: dataLine(ev.stats) } : { title: 'Not yet kind to your saved things', text: (ev.her || []).join(' · ') };
        if (!replay) this.renderThought(), this.renderTests();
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
    $('#wsLive')?.classList.toggle('hidden', !this.b.preview || !(this.b.files['ui.html'] || this.b.writing === 'ui.html'));
    this.setView(this.b.view || 'code');
    this.renderSpec();
    this.renderSketches();
    this.renderSteps();
    this.renderThought();
    this.renderTabs();
    this.renderCode(!!this.b.writing);
    this.renderTests();
    this.renderDone();
    this.pill();
  }

  renderSteps() {
    const ph = this.b.phase === 'failed' ? 'ready' : STEP_OF[this.b.phase] || this.b.phase;
    const i = PHASES.indexOf(ph);
    for (const li of document.querySelectorAll('#wsSteps li')) {
      const k = PHASES.indexOf(li.dataset.ph);
      li.className = k < i ? 'done' : k === i ? 'now' : '';
    }
    const cap = $('#wsLive .ws-phone-cap');
    if (cap) cap.textContent = this.b.status === 'running' ? this.b.phaseText || '' : '';
  }

  // His plan: what it is, and the acceptance criteria, ticked off once the tests and the design check pass.
  renderSpec() {
    const el = $('#wsSpec');
    const sp = this.b?.spec;
    if (!el) return;
    if (!sp || !sp.acceptance?.length) return el.classList.add('hidden');
    const passed = !!this.b.tests?.pass;
    const shipped = passed && (this.b.critique?.verdict === 'ship' || this.b.status === 'done');
    el.classList.remove('hidden');
    el.innerHTML = `<details ${this.b.status === 'done' ? '' : 'open'}><summary><b>The plan</b><span>${esc(sp.pitch || sp.change || '')}</span></summary>
      <ul>${sp.acceptance.map((a) => `<li class="${shipped ? 'ok' : passed ? 'half' : ''}">${icon(shipped || passed ? 'check' : 'chevron-right')}<span>${esc(a)}</span></li>`).join('')}</ul>
      ${this.b.lessons?.length ? `<p class="ws-learned">${icon('bulb')}<span>Learned: ${this.b.lessons.map(esc).join(' · ')}</span></p>` : ''}
      ${(sp.library || []).length ? `<p class="ws-learned">${icon('check')}<span>Reusing from his toolbox: ${sp.library.map((x) => esc(x.replace(/-/g, ' '))).join(', ')}</span></p>` : ''}</details>`;
    $('#wsLive')?.classList.toggle('hidden', !this.b.preview || !(this.b.files['ui.html'] || this.b.writing === 'ui.html'));
    const cap = $('#wsLive .ws-phone-cap');
    if (cap) cap.textContent = this.b.status === 'running' ? (this.b.phaseText || '') : '';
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
    const ds = this.b.datasafe;
    if (ds) items.unshift({ ok: ds.pass, text: ds.pass ? `Her saved things: ${dataLine(ds.stats)}` : `Her saved things: ${(ds.her || []).join('; ')}` });
    const tr = this.b.tester;
    if (tr) for (const g of tr.goals || []) items.push({ ok: g.ok, text: `Tester: ${g.goal}${g.ok ? '' : ` (${g.status})`}` });
    box.innerHTML = `${t.shot ? `<img src="${esc(t.shot)}" alt="Screenshot from the test" id="wsShot">` : ''}
      <ul><li class="run">Test run ${t.run}: ${t.pass ? 'everything passed' : 'found things to fix'}</li>
      ${items.map((i) => `<li class="${i.ok ? '' : 'bad'}">${icon(i.ok ? 'check' : 'close')}<span>${esc(i.text)}</span></li>`).join('')}</ul>`;
    const img = $('#wsShot');
    if (img) img.onclick = () => window.open(img.src, '_blank', 'noopener');
  }

  // Three static sketches for a bigger idea, side by side to swipe through, big enough to read: tapping one shows it
  // full size, "Choose this one" picks it (or "Just build it"); he can also hear her pick ("the second one").
  renderSketches() {
    const el = $('#wsSketches');
    const sk = this.b?.sketches;
    if (!el) return;
    if (!sk?.items?.length) return el.classList.add('hidden');
    el.classList.remove('hidden');
    const waiting = sk.chosen == null && !['done', 'failed'].includes(this.b.status);
    const keep = el.querySelector('.ws-sk-row')?.scrollLeft || 0;
    el.innerHTML = `<div class="ws-sk-head"><p class="ws-sk-q">${waiting ? "I've sketched three. Which do you like?" : sk.chosen != null ? 'The sketches' : 'The sketches'}</p>${waiting ? '<p class="ws-sk-hint">Swipe to see each one; tap a sketch to look closer.</p>' : ''}</div>
      <div class="ws-sk-row" tabindex="0" aria-label="Sketches">${sk.items
        .map(
          (x) => `<figure class="ws-sk ${sk.chosen === x.i ? 'on' : sk.chosen != null ? 'off' : ''}" data-i="${x.i}">
          <button type="button" class="ws-sk-look" aria-label="Look closer at sketch ${x.i}: ${esc(x.title)}"><img src="${esc(x.url)}" alt="" loading="lazy"></button>
          <figcaption><span class="ws-sk-n">${x.i}</span><b>${esc(x.title)}</b>${x.note ? `<span class="ws-sk-note">${esc(x.note)}</span>` : ''}</figcaption>
          ${waiting ? `<button type="button" class="ws-sk-pick">Choose this one</button>` : sk.chosen === x.i ? '<span class="ws-sk-chosen">Chosen</span>' : ''}
        </figure>`,
        )
        .join('')}</div>
      ${waiting ? '<button type="button" class="ghost ws-sk-any">Just build it, you choose</button>' : ''}`;
    const row = el.querySelector('.ws-sk-row');
    row.scrollLeft = keep;
    const pick = async (choice) => {
      el.querySelectorAll('.ws-sk-pick, .ws-sk-any').forEach((x) => (x.disabled = true));
      try {
        await api(`/api/builds/${this.b.id}/sketch`, { choice });
      } catch (e) {
        toast(e.message || 'Could not pick that one');
        el.querySelectorAll('.ws-sk-pick, .ws-sk-any').forEach((x) => (x.disabled = false));
      }
    };
    for (const fig of el.querySelectorAll('.ws-sk')) {
      const x = sk.items.find((it) => it.i === +fig.dataset.i);
      fig.querySelector('.ws-sk-look').onclick = () => openViewer(x.url, `Sketch ${x.i}: ${x.title}`);
      fig.querySelector('.ws-sk-pick')?.addEventListener('click', () => pick(String(x.i)));
    }
    el.querySelector('.ws-sk-any')?.addEventListener('click', () => pick('any'));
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

// "all 12 entries came through" from the data check's counts.
function dataLine(st = {}) {
  if (!st.items && !st.values) return 'checked with a copy of what you saved';
  return st.items ? `all ${st.items} saved entr${st.items === 1 ? 'y' : 'ies'} came through` : `all ${st.values} saved values came through`;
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
