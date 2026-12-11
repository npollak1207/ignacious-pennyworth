// Working on himself (server/selfwork.js): she asks him to change something about himself, watches him work
// (what he reads, measures, changes and tests, and the pictures he takes of himself), and then sees what he
// did, in plain words, pictures and recordings, with a reviewer's second look, and says whether it goes in. Anything
// he put in can be taken out again; for a day after, he watches whether something new goes wrong. Below: what he
// noticed (in his log, and things that keep going wrong in their chats), and his notebook and measuring tools.
import { $, esc, api, toast, openSheet, isOpen, ago, onlyOnce } from './ui.js';
import { icon } from './icons.js';

const STATUS = {
  working: 'Working on it',
  checking: 'Checking everything',
  ready: 'Ready for you',
  applied: 'Put in',
  discarded: 'Not put in',
  failed: 'Did not work out',
  stopped: 'Stopped',
  undone: 'Taken out',
  reverted: 'Taken out again',
};
const KIND = { think: 'chat', say: 'chat', read: 'book', search: 'search', edit: 'pencil', test: 'check', run: 'play', look: 'eye', log: 'list', gate: 'shield', note: 'star', talk: 'chats', listen: 'ear', tool: 'wrench', review: 'shield' };
const VERB = { read: 'Reading', search: 'Looking for', edit: 'Changed', test: 'Tests:', run: 'Measuring with', look: 'Looking at myself:', log: 'Reading', gate: '', note: '', think: '', say: '', talk: 'Talking to my test copy:', listen: 'Listening to myself:', tool: 'Using my tool', review: '' };
const live = (j) => j && (j.status === 'working' || j.status === 'checking');
// "2 files changed, 18 insertions(+), 4 deletions(-)" -> "2 files, 18 lines added, 4 taken out"
function plainStat(s) {
  const n = (re) => +(re.exec(s) || [])[1] || 0;
  const files = n(/(\d+) files? changed/);
  const ins = n(/(\d+) insertion/);
  const del = n(/(\d+) deletion/);
  return [`${files} file${files === 1 ? '' : 's'}`, ins && `${ins} line${ins === 1 ? '' : 's'} added`, del && `${del} taken out`].filter(Boolean).join(', ');
}

export class SelfWork {
  constructor(app) {
    this.app = app;
    this.jobs = [];
    this.noticed = [];
    this.diffs = new Map();
    this.timer = null;
    $('#selfOpen')?.addEventListener('click', () => this.open());
  }

  async load() {
    const r = await api('/api/self');
    this.jobs = r.jobs || [];
    this.noticed = r.noticed || [];
    this.budget = r.budgetUsd;
    this.notes = r.notes || [];
    this.tools = r.tools || [];
  }

  async open(jobId) {
    openSheet('sheetSelf');
    this.focus = jobId || null;
    $('#selfBody').innerHTML = '<p class="self-quiet">One moment…</p>';
    try {
      await this.load();
    } catch (e) {
      $('#selfBody').innerHTML = `<p class="self-quiet">${esc(e.message)}</p>`;
      return;
    }
    this.render();
    if (jobId) document.getElementById(`self-${jobId}`)?.scrollIntoView({ block: 'start' });
  }

  onEvent(ev) {
    if (ev.type === 'job') {
      const i = this.jobs.findIndex((j) => j.id === ev.job.id);
      if (i >= 0) this.jobs[i] = ev.job;
      else this.jobs.unshift(ev.job);
    } else if (ev.type === 'feed') {
      const j = this.jobs.find((x) => x.id === ev.id);
      if (j) (j.feed ||= []).push(ev.item);
    } else if (ev.type === 'reload') {
      this.afterChange(false);
      return;
    }
    if (isOpen('sheetSelf')) this.soon();
  }

  // Many small events while he works: the screen is drawn again at most a few times a second.
  soon() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.render();
    }, 250);
  }

  render() {
    const body = $('#selfBody');
    if (!body) return;
    const open = new Set([...body.querySelectorAll('details[open]')].map((d) => d.dataset.k));
    const typed = $('#selfGoal')?.value || '';
    const now = this.jobs.find(live);
    const ready = this.jobs.filter((j) => j.status === 'ready');
    const past = this.jobs.filter((j) => !live(j) && j.status !== 'ready').slice(0, 12);
    body.innerHTML = `
      ${now ? this.working(now) : ''}
      ${ready.map((j) => this.readyCard(j)).join('')}
      <form class="self-ask" id="selfAsk">
        <h3>What should he get better at?</h3>
        <p class="self-quiet">Something about him: how he walks, moves or sounds, something he keeps getting wrong, a screen that is awkward. He works on a copy of himself, checks it, and asks you before anything changes.</p>
        <textarea id="selfGoal" rows="3" maxlength="3000" aria-label="What he should get better at" placeholder="Walk more smoothly, stop cutting out on long stories, make the chat easier to read…"></textarea>
        <div class="teach-row"><span class="self-quiet">About $${(+this.budget || 3).toFixed(0)} of thinking at most</span><button class="primary" type="submit" ${now ? 'disabled' : ''}>${now ? 'He is busy' : 'Work on it'}</button></div>
      </form>
      ${this.noticed.length ? `<h3 class="self-h">Things he noticed</h3><ul class="self-noticed">${this.noticed.map((n, i) => this.noticedRow(n, i, now)).join('')}</ul>` : ''}
      ${past.length ? `<h3 class="self-h">Earlier</h3><ul class="self-past">${past.map((j) => this.pastRow(j)).join('')}</ul>` : ''}
      ${this.book()}`;
    $('#selfGoal').value = typed;
    for (const d of body.querySelectorAll('details[data-k]')) if (open.has(d.dataset.k)) (d.open = true), this.fillDiff(d);
    this.wire(body);
  }

  working(j) {
    const feed = (j.feed || []).filter((f) => f.kind !== 'think').slice(-10);
    const thought = (j.feed || []).filter((f) => f.kind === 'think').at(-1);
    const pics = (j.shots || []).slice(-3);
    const mins = Math.max(1, Math.round((Date.now() - j.started) / 60000));
    return `<article class="self-card busy" id="self-${j.id}">
      <p class="self-st">${icon('hammer')}${STATUS[j.status]} · ${mins} min${j.usd ? ` · $${j.usd.toFixed(2)}` : ''}</p>
      <h3 class="self-goal">${esc(j.goal)}</h3>
      ${thought ? `<p class="self-thought">${esc(thought.text)}</p>` : ''}
      <ol class="self-feed">${feed.map((f) => `<li>${icon(KIND[f.kind] || 'star')}<span>${esc([VERB[f.kind], f.text].filter(Boolean).join(' '))}</span></li>`).join('')}</ol>
      ${pics.length ? `<div class="self-pics">${pics.map((p) => this.pic(j, p.n, p.label)).join('')}</div>` : ''}
      <div class="row"><button type="button" class="ghost" data-stop="${j.id}">${icon('stop')}Stop</button></div>
    </article>`;
  }

  readyCard(j) {
    const review = j.review?.note && !j.review.skipped ? `<p class="self-review">${icon('shield')}<span><b>A second look:</b> ${esc(j.review.note)}</span></p>` : '';
    const sounds = (j.recordings || []).map((n) => (j.sounds || []).find((s) => s.n === n)).filter(Boolean);
    return `<article class="self-card ready" id="self-${j.id}">
      <p class="self-st">${icon('star')}${STATUS.ready}</p>
      <h3>${esc(j.title || j.goal)}</h3>
      <p class="self-her">${esc(j.forHer || '')}</p>
      ${review}
      ${(j.pictures || []).length ? `<div class="self-pics">${j.pictures.map((n) => this.pic(j, n, (j.shots || []).find((s) => s.n === n)?.label)).join('')}</div>` : ''}
      ${sounds.length ? `<div class="self-sounds">${sounds.map((s) => `<figure><figcaption>${esc(s.label || `Recording ${s.n}`)}</figcaption><audio controls preload="none" src="/api/self/${j.id}/sound/${s.n}"></audio></figure>`).join('')}</div>` : ''}
      ${(j.checks || []).length ? `<details data-k="checks-${j.id}"><summary>What he checked</summary><ul class="self-checks">${j.checks.map((c) => `<li>${icon('check')}${esc(c)}</li>`).join('')}</ul></details>` : ''}
      <details data-k="diff-${j.id}" data-diff="${j.id}"><summary>The changes to his code${j.stat ? ` (${esc(plainStat(j.stat))})` : ''}</summary><pre class="self-diff">Loading…</pre></details>
      ${j.restart ? '<p class="self-quiet">He restarts to put this in (a few seconds); if he does not come back well, it is taken out again by itself.</p>' : ''}
      <div class="row"><button type="button" class="primary" data-apply="${j.id}">Put it in</button><button type="button" class="ghost" data-discard="${j.id}">Not now</button></div>
    </article>`;
  }

  pastRow(j) {
    const when = j.ended || j.started;
    const w = j.status === 'applied' && j.watch;
    const watch = !w
      ? ''
      : w.flagged
        ? `<span class="self-warn">${icon('alert')}Since it went in: ${esc(w.flagged.sample)} (${w.flagged.count} times)</span>`
        : w.done === 'fine'
          ? '<span class="self-quiet">Watched for a day: nothing new went wrong</span>'
          : '<span class="self-quiet">He is watching how it goes for a day</span>';
    return `<li id="self-${j.id}"><div><b>${esc(j.title || j.goal)}</b><span class="self-quiet">${esc(STATUS[j.status] || j.status)} · ${esc(ago(new Date(when).toISOString()))}</span>${j.summary && j.status !== 'applied' ? `<span class="self-quiet">${esc(j.summary)}</span>` : ''}${watch}</div>${
      j.status === 'applied' ? `<button type="button" class="ghost" data-undo="${j.id}">${icon('undo')}Undo</button>` : ''
    }</li>`;
  }

  noticedRow(n, i, busy) {
    const what =
      n.source === 'chats'
        ? `<span class="self-said">${esc(n.sample)}</span>${(n.examples || []).length ? `<span class="self-quiet">${n.examples.map((e) => `“${esc(e)}”`).join(' · ')}</span>` : ''}`
        : `<code>${esc(n.sample)}</code><span class="self-quiet">${n.count} times in his log since he last started</span>`;
    return `<li>${what}<span class="row"><button type="button" class="ghost" data-fix="${i}" ${busy ? 'disabled' : ''}>${icon('wrench')}${n.source === 'chats' ? 'Work on it' : 'Fix this'}</button><button type="button" class="ghost" data-ignore="${i}">Ignore</button></span></li>`;
  }

  // His notebook (what he learned working on himself) and his measuring tools. She can cross out a note.
  book() {
    if (!this.notes.length && !this.tools.length) return '';
    const mine = this.tools.filter((t) => t.by === 'him').length;
    return `<details class="self-book" data-k="book"><summary>What he has learned (${this.notes.length} note${this.notes.length === 1 ? '' : 's'}, ${this.tools.length} measuring tool${this.tools.length === 1 ? '' : 's'})</summary>
      ${this.notes.length ? `<ul class="self-notes">${this.notes.map((n) => `<li><span>${esc(n.text)}</span><button type="button" class="ghost icon-only" data-forget="${esc(n.id)}" aria-label="Forget this">${icon('close')}</button></li>`).join('')}</ul>` : '<p class="self-quiet">No notes yet: he writes them as he works on himself.</p>'}
      <p class="self-quiet">His measuring tools${mine ? ` (${mine} he made himself)` : ''}: ${this.tools.map((t) => esc(t.name)).join(', ')}</p>
    </details>`;
  }

  pic(j, n, label) {
    return `<figure><img src="/api/self/${j.id}/picture/${n}" alt="${esc(label || `Picture ${n}`)}" loading="lazy"><figcaption>${esc(label || '')}</figcaption></figure>`;
  }

  async fillDiff(d) {
    const id = d.dataset.diff;
    if (!id) return;
    const pre = d.querySelector('pre');
    if (!this.diffs.has(id)) {
      try {
        this.diffs.set(id, (await api(`/api/self/${id}/diff`)).diff || '');
      } catch (e) {
        pre.textContent = e.message;
        return;
      }
    }
    const diff = this.diffs.get(id);
    if (!diff) {
      pre.textContent = '(no code changes)';
      return;
    }
    pre.innerHTML = esc(diff)
      .split('\n')
      .map((l) => (/^\+(?!\+\+)/.test(l) ? `<ins>${l}</ins>` : /^-(?!--)/.test(l) ? `<del>${l}</del>` : l))
      .join('\n');
  }

  wire(body) {
    $('#selfAsk').onsubmit = (e) => {
      e.preventDefault();
      const goal = $('#selfGoal').value.trim();
      if (!goal) return $('#selfGoal').focus();
      onlyOnce('self-start', () => this.start({ goal }), [$('#selfAsk button')]);
    };
    for (const d of body.querySelectorAll('details[data-diff]')) d.ontoggle = () => d.open && this.fillDiff(d);
    const on = (attr, fn) => {
      for (const b of body.querySelectorAll(`[data-${attr}]`)) b.onclick = () => onlyOnce(`self-${attr}`, () => fn(b.dataset[attr]), [b]);
    };
    on('fix', (i) => this.start({ noticed: this.noticed[+i]?.key }));
    on('forget', async (id) => {
      await api(`/api/self/notes/${id}/forget`, {}).catch(() => {});
      this.notes = this.notes.filter((n) => n.id !== id);
      this.render();
    });
    on('ignore', async (i) => {
      await api('/api/self/decline', { noticed: this.noticed[+i]?.key }).catch(() => {});
      this.noticed.splice(+i, 1);
      this.render();
    });
    on('stop', (id) => this.act(id, 'stop'));
    on('discard', (id) => this.act(id, 'discard'));
    on('apply', (id) => this.act(id, 'apply'));
    on('undo', (id) => this.act(id, 'undo'));
  }

  async start(body) {
    try {
      const r = await api('/api/self/start', body);
      if (!r.ok) return toast(r.error || 'He could not start');
      $('#selfGoal').value = '';
      toast('He is having a proper look at himself');
      this.onEvent({ type: 'job', job: r.job });
    } catch (e) {
      toast(e.message);
    }
  }

  async act(id, what) {
    try {
      const r = await api(`/api/self/${id}/${what}`, {});
      if (what === 'apply' || what === 'undo') this.afterChange(r.restart, what);
      await this.load();
      this.render();
    } catch (e) {
      toast(e.message, 4200);
    }
  }

  // He changed: the page picks up the new version (after his restart, for a change to the server). Not in the
  // middle of a voice call: then she reloads when it suits her.
  afterChange(restart, what = 'apply') {
    if (restart === 'manual') return toast('Restart him to finish (he is not running as the background service).', 5000);
    const said = what === 'undo' ? 'Taken out.' : 'Put in.';
    if (this.app.session?.on) return toast(`${said} Reload the page after your call to see it.`, 5000);
    toast(restart ? `${said} He is restarting…` : `${said} Reloading…`, 4000);
    const back = async () => {
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try {
          if ((await fetch('/manifest.webmanifest', { cache: 'no-store' })).ok && (!restart || i > 3)) return location.reload();
        } catch {}
      }
    };
    back();
  }
}
