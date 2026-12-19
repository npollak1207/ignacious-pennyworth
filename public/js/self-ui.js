// Working on himself (server/selfwork.js): she asks him to change something about himself, watches him work
// (what he reads, measures, changes and tests, and the pictures he takes of himself), and then sees what he
// did, in plain words, pictures and recordings, with a reviewer's second look, and says whether it goes in. Anything
// he put in can be taken out again; for a day after, he watches whether something new goes wrong. Below: what he
// noticed (in his log, and things that keep going wrong in their chats), and his notebook and measuring tools.
// She can ask for a change to work that is waiting for her; he can work on what he noticed at night (off unless she
// switches it on); and a week after a change for something he noticed, he says whether it helped. She can try a
// change for a day before keeping it, and big work comes as a plan in steps she says yes to first. What he
// noticed includes their calls, and what she kept asking for that he could not do. His own ideas for himself he
// decides on and builds by himself (she can say no to one he has not started), unless she asks to be asked first.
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
  plan: 'A plan, in steps',
  checked: 'A checkup',
};
const STEP = { waiting: 'Not started', working: 'Working on it', checking: 'Working on it', ready: 'Ready for you', applied: 'Put in', failed: 'Did not work out', stopped: 'Stopped', discarded: 'Not put in' };
const KIND = { think: 'chat', say: 'chat', read: 'book', search: 'search', edit: 'pencil', test: 'check', run: 'play', look: 'eye', log: 'list', gate: 'shield', note: 'star', talk: 'chats', listen: 'ear', tool: 'wrench', review: 'shield', call: 'phone' };
const VERB = { read: 'Reading', search: 'Looking for', edit: 'Changed', test: 'Tests:', run: 'Measuring with', look: 'Looking at myself:', log: 'Reading', gate: '', note: '', think: '', say: '', talk: 'Talking to my test copy:', listen: 'Listening to myself:', tool: 'Using my tool', review: '', call: 'Calling my test copy:' };
const TRIED = { problem: 'You tried it for a day; something new went wrong, so he took it out again.', 'no answer': 'You tried it for a day and did not say, so he took it out again.', her: 'You tried it, and took it out again.' };
const VERDICT = { helped: 'It helped', same: 'It made no real difference', worse: 'It made it worse', unclear: 'Too little to tell' };
const live = (j) => j && (j.status === 'working' || j.status === 'checking');
// His own ideas for himself (server/selfideas.js): what each one is up to, in her words.
const IDEA_SIZE = { small: 'Small', medium: 'Medium', large: 'Big: in steps' };
const WHO = { idea: 'His own idea', her: 'You asked for it', noticed: 'He noticed it', night: 'He noticed it, worked on at night', wish: 'You kept asking for it', plan: 'A step of a plan', checkup: 'From a checkup' };
const AREA = { body: 'His body', face: 'His face', voice: 'His voice', talk: 'How he talks', mind: 'Cleverer', abilities: 'Something new', screens: 'Screens', reliability: 'Reliability', self: 'Improving himself' };
const IDEA_STATE = { approved: 'Next up', working: 'Building it now', ready: 'Built, waiting for you', in: 'In', failed: 'Did not work out', out: 'Taken out again', discarded: 'You did not put it in' };
// Capitalize the first letter of an auto-generated plan or job title (e.g. "teaching myself: keep a shopping list").
export function formatPlanTitle(s) {
  const t = String(s || '').trim();
  return t ? t.replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : '';
}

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

  // What did not work out yet, and when he tries it again (server/selfwork.js).
  againList() {
    if (!this.again?.length) return '';
    const when = (at) => {
      const ms = at - Date.now();
      if (ms < 5 * 60_000) return 'as soon as he is free';
      if (ms < 90 * 60_000) return `in about ${Math.round(ms / 60_000)} min`;
      if (ms < 20 * 3600_000) return `in about ${Math.round(ms / 3600_000)} h`;
      return new Date(at).toLocaleDateString(undefined, { weekday: 'long' });
    };
    const rows = this.again
      .slice()
      .sort((a, b) => a.at - b.at)
      .map((a) => `<li><div><b>${esc(formatPlanTitle(a.what))}</b><span class="self-quiet">${a.tries ? `Did not work out ${a.tries === 1 ? 'once' : `${a.tries} times`}. ` : ''}He tries again ${esc(when(a.at))}.</span></div></li>`)
      .join('');
    return `<h3 class="self-h">He will try again</h3><ul class="self-past">${rows}</ul>`;
  }

  async load() {
    const r = await api('/api/self');
    this.jobs = r.jobs || [];
    this.noticed = r.noticed || [];
    this.budget = r.budgetUsd;
    this.notes = r.notes || [];
    this.again = r.again || [];
    this.tools = r.tools || [];
    this.nightly = !!r.nightly;
    this.nightUsd = r.nightUsd || 1.5;
    this.autoApply = r.autoApply !== false;
    this.ideasAsk = r.ideasAsk === true;
    this.money = r.money || null;
    this.ideas = await api('/api/self/ideas').catch(() => null);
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
    if (jobId) document.getElementById(jobId === 'ideas' ? 'selfIdeas' : `self-${jobId}`)?.scrollIntoView({ block: jobId === 'ideas' ? 'nearest' : 'start' });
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
    for (const f of body.querySelectorAll('[data-clip]')) clearInterval(f._timer);
    const typed = $('#selfGoal')?.value || '';
    const asks = Object.fromEntries([...body.querySelectorAll('textarea[data-revise-text]')].map((t) => [t.dataset.reviseText, t.value]));
    // (the ideas she unticked stay unticked while he works and the screen is drawn again)
    const unpicked = new Set([...body.querySelectorAll('[data-idea-pick]')].filter((c) => !c.checked).map((c) => c.dataset.ideaPick));
    const now = this.jobs.find(live);
    const ready = this.jobs.filter((j) => j.status === 'ready');
    const plans = this.jobs.filter((j) => j.status === 'plan' && ['waiting', 'going'].includes(j.plan?.state));
    const trying = this.jobs.filter((j) => j.status === 'applied' && j.trial && !j.trial.done);
    const built = this.jobs.filter((j) => j.status === 'applied' && !trying.includes(j)).sort((a, b) => (b.applied?.at || 0) - (a.applied?.at || 0));
    const past = this.jobs.filter((j) => !live(j) && j.status !== 'ready' && j.status !== 'applied' && !plans.includes(j) && !trying.includes(j)).slice(0, 12);
    body.innerHTML = `
      ${now ? this.working(now) : ''}
      ${this.ideasWaiting()}
      ${trying.map((j) => this.trialCard(j)).join('')}
      ${plans.map((j) => this.planCard(j)).join('')}
      ${ready.map((j) => this.readyCard(j)).join('')}
      <form class="self-ask" id="selfAsk">
        <h3>What should he get better at?</h3>
        <p class="self-quiet">Something about him: how he walks, moves or sounds, something he keeps getting wrong, a screen that is awkward. He works on a copy of himself, checks it, and asks you before anything changes.</p>
        <textarea id="selfGoal" rows="3" maxlength="3000" aria-label="What he should get better at" placeholder="Walk more smoothly, stop cutting out on long stories, make the chat easier to read…"></textarea>
        <div class="teach-row"><span class="self-quiet">About $${(+this.budget || 3).toFixed(0)} of thinking at most</span><button class="primary" type="submit">${now ? 'Do it next' : 'Work on it'}</button></div>
      </form>
      ${this.ideasList()}
      ${this.againList()}
      ${this.noticed.length ? `<h3 class="self-h">Things he noticed</h3><ul class="self-noticed">${this.noticed.map((n, i) => this.noticedRow(n, i, now)).join('')}</ul>` : ''}
      ${this.builtList(built)}
      ${past.length ? `<h3 class="self-h">Earlier</h3><ul class="self-past">${past.map((j) => this.pastRow(j)).join('')}</ul>` : ''}
      ${this.moneyRow()}
      <label class="self-night"><input type="checkbox" id="selfNight" ${this.nightly ? 'checked' : ''}><span><b>Work on what he notices at night</b><span class="self-quiet">While you sleep, he works on the top thing he noticed (up to $${(+this.nightUsd).toFixed(2)}), or else on the next of his ideas (or gives himself a checkup when one is due), and tells you in the morning. A fix waits for your yes.</span></span></label>
      <label class="self-night"><input type="checkbox" id="selfOwn" ${this.ideasAsk ? '' : 'checked'}><span><b>He decides on his own ideas</b><span class="self-quiet">He thinks of what to build into himself and builds it, one at a time, telling you as he goes. You can say no to any he has not started yet. Off: he asks you first which ones to build.</span></span></label>
      <label class="self-night"><input type="checkbox" id="selfAuto" ${this.autoApply ? 'checked' : ''}><span><b>Put in his ideas by themselves</b><span class="self-quiet">What he builds from his ideas goes in when it passes all his checks and a second look, and he tells you. Anything that touches logging in, your approvals or your privacy always waits for your yes. You can take any of it out again. Off: he asks you first each time.</span></span></label>
      ${this.book()}`;
    $('#selfGoal').value = typed;
    for (const [id, v] of Object.entries(asks)) {
      const t = body.querySelector(`textarea[data-revise-text="${id}"]`);
      if (t) t.value = v;
    }
    for (const d of body.querySelectorAll('details[data-k]')) if (open.has(d.dataset.k)) (d.open = true), this.fillDiff(d);
    for (const c of body.querySelectorAll('[data-idea-pick]')) if (unpicked.has(c.dataset.ideaPick)) c.checked = false;
    this.wire(body);
  }

  // The list he would like to build, waiting for her yes (all of them, the ticked ones, or none).
  ideasWaiting() {
    const w = this.ideas?.waiting;
    if (!w) return '';
    return `<article class="self-card idea-card" id="selfIdeas">
      <p class="self-st">${icon('sparkle')}His ideas, for your yes</p>
      <h3>He would like to build these into himself</h3>
      <p class="self-quiet">To be more alive, cleverer and more use to you: from his checkup, what you asked him for, your life, and what is new. He builds them one at a time, on his own${this.autoApply ? ', and each one goes in once it passes all his checks' : ''}. A write-up is a suggestion for whoever looks after his code.</p>
      <ul class="idea-list">${w.ideas
        .map(
          (i) => `<li><label><input type="checkbox" data-idea-pick="${esc(i.id)}" ${i.state === 'proposed' ? 'checked' : 'disabled'}><span class="idea-words"><b>${esc(i.title)}</b><span>${esc(i.forHer)}</span>${i.why ? `<small>${esc(i.why)}</small>` : ''}</span></label><span class="idea-chips">${i.area ? `<em class="idea-area">${esc(AREA[i.area] || i.area)}</em>` : ''}<em class="idea-size">${esc(i.proposal ? 'A write-up' : IDEA_SIZE[i.size] || '')}</em></span></li>`,
        )
        .join('')}</ul>
      <div class="row idea-row"><button type="button" class="primary" data-ideas="all">${icon('check')}Build them all</button><button type="button" class="ghost" data-ideas="ticked">Just the ticked ones</button><button type="button" class="linkish" data-ideas="none">Not these</button></div>
    </article>`;
  }

  // His ideas he is building (his own, or ones she said yes to), and how each is going; and asking him for new ones.
  ideasList() {
    const s = this.ideas;
    if (!s) return '';
    // (the first one not built yet is next; the others wait their turn. One not started yet she can say no to.)
    const next = (s.ideas || []).find((i) => i.state === 'approved');
    const rows = (s.ideas || [])
      .map(
        (i) =>
          `<li><div><b>${esc(i.title)}</b><span class="self-quiet">${i.area ? `${esc(AREA[i.area] || i.area)} · ` : ''}${esc(i.state === 'approved' && i !== next ? 'Waiting its turn' : IDEA_STATE[i.state] || i.state)}${i.state === 'ready' && i.safety ? ' · it touches logging in, your approvals or your privacy, so it waits for your yes' : ''}${i.state === 'in' && i.inAt ? ` · ${esc(ago(new Date(i.inAt).toISOString()))}${i.auto ? ', by itself' : ''}` : ''}</span></div>${i.state === 'approved' ? `<button type="button" class="linkish idea-no" data-skipidea="${esc(i.id)}">Not this one</button>` : ''}</li>`,
      )
      .join('');
    const think = s.waiting ? '' : `<button type="button" class="ghost idea-think" data-ideas="think" ${s.thinking ? 'disabled' : ''}>${icon('sparkle')}${s.thinking ? 'Thinking…' : 'Ask him for new ideas'}</button>`;
    if (!rows && !think) return '';
    return `<h3 class="self-h">His ideas</h3>${rows ? `<ul class="self-past idea-queue">${rows}</ul>` : '<p class="self-quiet">Every few days he gives himself a checkup and thinks of things to build into himself: to be more alive, cleverer and more use to you. You will see them here, and in a note.</p>'}${think}${this.checkupCard()}`;
  }

  // His last checkup: how he scored himself in each area, what he found (with its evidence), and his pictures.
  checkupCard() {
    const s = this.ideas;
    if (!s) return '';
    const c = s.checkup;
    const job = c && this.jobs.find((j) => j.id === c.job);
    const busy = s.checkingUp || this.jobs.some((j) => j.checkup && live(j));
    const btn = `<button type="button" class="ghost idea-think" data-ideas="checkup" ${busy ? 'disabled' : ''}>${icon('eye')}${busy ? 'Checking himself over…' : 'Give himself a checkup now'}</button>`;
    if (!c) return `<h3 class="self-h">His checkup</h3><p class="self-quiet">He looks at himself every few days: clips of how he moves, how he sounds, how he talks compared with how you talk to him, his screens and his log. None yet.</p>${btn}`;
    const scores = Object.entries(c.scores || {})
      .map(([k, v]) => `<li><span>${esc(AREA[k] || k)}</span><span class="cu-dots" aria-label="${v} of 5">${'<i class="on"></i>'.repeat(v)}${'<i></i>'.repeat(5 - v)}</span></li>`)
      .join('');
    const pics = (job?.pictures || []).slice(0, 3).map((n) => `<img src="/api/self/${esc(job.id)}/picture/${n}" alt="" loading="lazy">`).join('');
    return `<h3 class="self-h">His last checkup <span class="self-quiet">${esc(ago(new Date(c.at).toISOString()))}</span></h3>
      <article class="self-card checkup-card">
        ${c.summary ? `<p class="self-her">${esc(c.summary)}</p>` : ''}
        ${scores ? `<ul class="cu-scores">${scores}</ul>` : ''}
        ${pics ? `<div class="cu-pics">${pics}</div>` : ''}
        <details data-k="checkup"><summary>What he found (${c.findings.length})</summary><ul class="cu-found">${c.findings
          .map((f) => `<li><b>${esc(AREA[f.area] || f.area)}${f.score ? ` · ${f.score} of 5` : ''}</b><span>${esc(f.what)}</span><small>${esc(f.evidence)}</small></li>`)
          .join('')}</ul></details>
      </article>${btn}`;
  }

  async answerIdeas(how) {
    try {
      if (how === 'checkup') {
        const r = await api('/api/self/ideas/checkup', {});
        if (r.ok === false) return toast(r.error || 'Not right now');
        toast('He is giving himself a checkup. It takes a while; his ideas from it come in a note.');
        this.ideas = { ...(this.ideas || {}), checkingUp: true };
        return this.render();
      }
      if (how === 'think') {
        await api('/api/self/ideas/think', {});
        toast('He is thinking about it. The list comes in a minute or two.');
        this.ideas = { ...(this.ideas || {}), thinking: true };
        this.render();
        return this.waitForIdeas();
      }
      const picked = [...document.querySelectorAll('[data-idea-pick]')].filter((c) => c.checked && !c.disabled).map((c) => c.dataset.ideaPick);
      const all = [...document.querySelectorAll('[data-idea-pick]')].filter((c) => !c.disabled).map((c) => c.dataset.ideaPick);
      const body = how === 'all' ? { build: 'all' } : how === 'none' ? { skip: all } : { build: picked, skip: all.filter((id) => !picked.includes(id)) };
      if (how === 'ticked' && !picked.length) return toast('Tick the ones you would like first');
      const r = await api('/api/self/ideas/answer', body);
      this.ideas = r;
      toast(r.approved ? `He will start on ${r.approved === 1 ? 'it' : r.approved === 2 ? 'both' : `all ${r.approved}`} when he has a quiet moment` : 'He will not build those');
      this.render();
    } catch (e) {
      toast(e.message);
    }
  }

  // Thinking takes a minute or two: the list shows up here when it is ready.
  async waitForIdeas() {
    for (let k = 0; k < 40; k++) {
      await new Promise((r) => setTimeout(r, 5000));
      const s = await api('/api/self/ideas').catch(() => null);
      if (!s) continue;
      this.ideas = s;
      if (!s.thinking) break;
    }
    if (isOpen('sheetSelf')) this.render();
  }

  working(j) {
    const feed = (j.feed || []).filter((f) => f.kind !== 'think').slice(-10);
    const thought = (j.feed || []).filter((f) => f.kind === 'think').at(-1);
    const pics = (j.shots || []).slice(-3);
    const asked = j.revisions?.length ? j.revisions.at(-1) : null;
    const mins = Math.max(1, Math.round((Date.now() - j.started) / 60000));
    return `<article class="self-card busy" id="self-${j.id}">
      <p class="self-st">${icon('hammer')}${STATUS[j.status]} · ${mins} min${j.usd ? ` · $${j.usd.toFixed(2)}` : ''}</p>
      <h3 class="self-goal">${esc(j.goal)}</h3>
      ${asked ? `<p class="self-asked">${icon('chat')}<span>You asked: ${esc(asked.note)}</span></p>` : ''}
      ${thought ? `<p class="self-thought">${esc(thought.text)}</p>` : ''}
      <ol class="self-feed">${feed.map((f) => `<li>${icon(KIND[f.kind] || 'star')}<span>${esc([VERB[f.kind], f.text].filter(Boolean).join(' '))}</span></li>`).join('')}</ol>
      ${pics.length ? `<div class="self-pics">${pics.map((p) => this.pic(j, p.n, p.label)).join('')}</div>` : ''}
      <div class="row"><button type="button" class="ghost" data-stop="${j.id}">${icon('stop')}Stop</button></div>
    </article>`;
  }

  readyCard(j) {
    const review = j.review?.note && !j.review.skipped ? `<p class="self-review">${icon('shield')}<span><b>A second look:</b> ${esc(j.review.note)}</span></p>` : '';
    const sounds = (j.recordings || []).map((n) => (j.sounds || []).find((s) => s.n === n)).filter(Boolean);
    const clips = (j.clipsShown || []).map((n) => (j.clips || []).find((c) => c.n === n)).filter(Boolean);
    const night = j.origin === 'night' ? `<p class="self-quiet self-line">${icon('moon')}<span>He worked on this while you were asleep.</span></p>` : '';
    const asked = (j.revisions || []).map((r) => `<li>${esc(r.note)}</li>`).join('');
    const plan = j.planOf && this.jobs.find((x) => x.id === j.planOf)?.plan;
    const tried = j.trial?.done && j.trial.done !== 'kept' ? `<p class="self-quiet self-line">${icon('undo')}<span>${esc(TRIED[j.trial.done] || 'You tried it, and it was taken out again.')}</span></p>` : '';
    return `<article class="self-card ready" id="self-${j.id}">
      <p class="self-st">${icon('star')}${STATUS.ready}${plan ? ` · step ${j.step + 1} of ${plan.steps.length}` : ''}</p>
      <h3>${esc(j.title || j.goal)}</h3>
      ${night}
      ${tried}
      <p class="self-her">${esc(j.forHer || '')}</p>
      ${j.revisionFailed ? `<p class="self-warn">${icon('alert')}<span>He could not make the change you last asked for. In his words: “${esc(j.revisionFailed)}” What is here is what he had before.</span></p>` : ''}
      ${asked ? `<details data-k="asked-${j.id}"><summary>What you asked him to change</summary><ul class="self-asks">${asked}</ul></details>` : ''}
      ${review}
      ${clips.length ? `<div class="self-clips">${clips.map((c) => this.clip(j, c)).join('')}</div>` : ''}
      ${(j.pictures || []).length ? `<div class="self-pics">${j.pictures.map((n) => this.pic(j, n, (j.shots || []).find((s) => s.n === n)?.label)).join('')}</div>` : ''}
      ${sounds.length ? `<div class="self-sounds">${sounds.map((s) => `<figure><figcaption class="self-line">${s.call ? icon('phone') : ''}<span>${esc(s.label || `Recording ${s.n}`)}</span></figcaption><audio controls preload="none" src="/api/self/${j.id}/sound/${s.n}"></audio></figure>`).join('')}</div>` : ''}
      ${(j.checks || []).length ? `<details data-k="checks-${j.id}"><summary>What he checked</summary><ul class="self-checks">${j.checks.map((c) => `<li>${icon('check')}${esc(c)}</li>`).join('')}</ul></details>` : ''}
      <details data-k="diff-${j.id}" data-diff="${j.id}"><summary>The changes to his code${j.stat ? ` (${esc(plainStat(j.stat))})` : ''}</summary><pre class="self-diff">Loading…</pre></details>
      ${j.restart ? '<p class="self-quiet">He restarts to put this in (a few seconds); if he does not come back well, it is taken out again by itself.</p>' : ''}
      <div class="row"><button type="button" class="primary" data-apply="${j.id}">Put it in</button>${plan ? '' : `<button type="button" class="ghost" data-trial="${j.id}" title="In for a day; then he asks whether to keep it, and takes it out again if something goes wrong or you do not say">${icon('clock')}Try it for a day</button>`}<button type="button" class="ghost" data-discard="${j.id}">Not now</button></div>
      <details class="self-revise" data-k="revise-${j.id}"><summary>${icon('pencil')}Ask for a change</summary>
        <textarea rows="2" maxlength="2000" data-revise-text="${j.id}" aria-label="What he should change about it" placeholder="Almost: make the steps a little shorter, and keep the bounce…"></textarea>
        <div class="teach-row"><span class="self-quiet">He works on it again and asks you once more.</span><button type="button" class="primary" data-revise="${j.id}">Send</button></div>
      </details>
    </article>`;
  }

  // A change she is trying for a day: keep it, or take it out (it then waits for her again).
  trialCard(j) {
    const t = j.trial;
    const left = Math.max(0, t.until - Date.now());
    const hours = Math.max(1, Math.round(left / 3600000));
    const when = t.asked ? 'The day is up: keep it?' : `${hours} hour${hours === 1 ? '' : 's'} left; then he asks you whether to keep it.`;
    return `<article class="self-card trial" id="self-${j.id}">
      <p class="self-st">${icon('clock')}Trying it for a day</p>
      <h3>${esc(j.title || j.goal)}</h3>
      <p class="self-her">${esc(j.forHer || '')}</p>
      <p class="self-quiet">${esc(when)} If something new goes wrong meanwhile, or you do not say within a day of his asking, he takes it out again by himself.</p>
      ${j.watch?.flagged ? `<p class="self-warn">${icon('alert')}<span>Since it went in: ${esc(j.watch.flagged.sample)}</span></p>` : ''}
      <div class="row"><button type="button" class="primary" data-keep="${j.id}">${icon('check')}Keep it</button><button type="button" class="ghost" data-untrial="${j.id}">${icon('undo')}Take it out</button></div>
    </article>`;
  }

  // Work too big for one go: the steps he proposes, for her yes; then each step's progress.
  planCard(j) {
    const p = j.plan;
    const going = p.state === 'going';
    return `<article class="self-card plan" id="self-${j.id}">
      <p class="self-st">${icon('list')}${going ? 'Working through a plan' : 'A plan, for your yes'}</p>
      <h3 class="self-goal">${esc(formatPlanTitle(j.what || j.goal))}</h3>
      ${j.origin === 'night' ? `<p class="self-quiet self-line">${icon('moon')}<span>He looked into this while you were asleep.</span></p>` : ''}
      ${p.why ? `<p class="self-her">${esc(p.why)}</p>` : ''}
      <ol class="self-steps">${p.steps.map((s, i) => `<li class="step-${esc(s.state || 'waiting')}"><b>${esc(s.title)}</b><span class="self-quiet">${esc(STEP[s.state] || s.state || '')}${going && p.next === i ? ' · starts as soon as he is free' : ''}</span></li>`).join('')}</ol>
      ${going ? '<p class="self-quiet">Each step comes to you to put in, like any change; the next one starts after that.</p>' : `<p class="self-quiet">Each step is its own piece of work (about $${(+this.budget || 3).toFixed(0)} at most each), and comes to you to put in before the next one starts.</p>`}
      <div class="row">${going ? `<button type="button" class="ghost" data-discard="${j.id}">${icon('stop')}Stop after this step</button>` : `<button type="button" class="primary" data-plan="${j.id}">${icon('play')}Start step 1</button><button type="button" class="ghost" data-discard="${j.id}">Not now</button>`}</div>
    </article>`;
  }

  // A clip he recorded of himself moving: a flipbook of its frames. Tap it to play (and again to stop).
  clip(j, c) {
    const src = (i) => `/api/self/${j.id}/clip/${c.n}/${i}`;
    return `<figure class="self-clip" data-clip="${j.id}:${c.n}:${c.frames}:${c.everyMs}" tabindex="0" role="button" aria-label="Play: ${esc(c.label || `clip ${c.n}`)}"><img src="${src(0)}" alt="${esc(c.label || `Clip ${c.n}`)}" loading="lazy"><span class="self-play">${icon('play')}</span><figcaption>${esc(c.label || '')}</figcaption></figure>`;
  }

  playClip(fig) {
    const [id, n, frames, every] = fig.dataset.clip.split(':');
    const img = fig.querySelector('img');
    if (fig._timer) {
      clearInterval(fig._timer);
      fig._timer = null;
      fig.classList.remove('playing');
      return;
    }
    // load every frame first, so it plays smoothly
    const all = Array.from({ length: +frames }, (_, i) => Object.assign(new Image(), { src: `/api/self/${id}/clip/${n}/${i}` }));
    fig.classList.add('playing');
    let i = 0;
    fig._timer = setInterval(() => {
      i = (i + 1) % all.length;
      if (all[i].complete) img.src = all[i].src;
    }, Math.max(60, Math.min(500, +every || 300)));
  }

  pastRow(j) {
    const when = (j.status === 'applied' && j.applied?.at) || j.ended || j.started;
    const w = j.status === 'applied' && j.watch;
    const watch = !w
      ? ''
      : w.flagged
        ? `<span class="self-warn">${icon('alert')}Since it went in: ${esc(w.flagged.sample)} (${w.flagged.count} times)</span>`
        : w.done === 'fine'
          ? '<span class="self-quiet">Watched for a day: nothing new went wrong</span>'
          : '<span class="self-quiet">He is watching how it goes for a day</span>';
    const im = j.status === 'applied' && j.impact;
    const impact = !im
      ? ''
      : im.done
        ? `<span class="${im.verdict === 'helped' ? 'self-good' : im.verdict === 'unclear' ? 'self-quiet' : 'self-warn'}">${icon(im.verdict === 'helped' ? 'check' : 'chart')}A week later: ${esc(VERDICT[im.verdict] || im.verdict)}${im.text ? ` (${esc(im.text)})` : ''}</span>`
        : `<span class="self-quiet">In ${Math.max(1, Math.round((im.due - Date.now()) / 86400000))} day${Math.round((im.due - Date.now()) / 86400000) === 1 ? '' : 's'} he checks whether it helped</span>`;
    const u = j.status === 'applied' && j.uses;
    const days = u && !j.used ? Math.max(1, Math.ceil((u.since + 14 * 86400000 - Date.now()) / 86400000)) : 0;
    const uses = !u
      ? ''
      : j.used
        ? j.used.total
          ? `<span class="self-good">${icon('check')}In two weeks you used it ${j.used.total} time${j.used.total === 1 ? '' : 's'}, on ${j.used.days} day${j.used.days === 1 ? '' : 's'}</span>`
          : `<span class="self-warn">${icon('alert')}You have not used it in two weeks: he can take it out, or make it more use to you</span>`
        : `<span class="self-quiet">In ${days} day${days === 1 ? '' : 's'} he looks at whether you use it</span>`;
    const forHer = j.status === 'applied' && j.forHer ? `<span class="built-for">${esc(j.forHer)}</span>` : '';
    const who = j.status !== 'applied' ? '' : `<span class="self-quiet">${esc(WHO[j.planOf ? 'plan' : j.origin] || '')}${j.applied?.auto ? ' · went in by itself' : ''}</span>`;
    const thumb = j.status === 'applied' && j.pictures?.length ? `<img class="built-pic" src="/api/self/${esc(j.id)}/picture/${j.pictures[0]}" alt="" loading="lazy">` : '';
    const plan = j.status === 'plan' && j.plan ? `<span class="self-quiet">${j.plan.state === 'done' ? 'Every step is in' : `Stopped after ${j.plan.steps.filter((s) => s.state === 'applied').length} of ${j.plan.steps.length} steps`}</span>` : '';
    return `<li id="self-${j.id}"><div><b>${esc(formatPlanTitle(j.title || j.what || j.goal))}</b><span class="self-quiet">${esc(STATUS[j.status] || j.status)} · ${esc(ago(new Date(when).toISOString()))}</span>${plan}${j.origin === 'night' ? `<span class="self-quiet self-line">${icon('moon')}<span>Worked on at night</span></span>` : ''}${forHer}${who}${uses}${j.summary && j.status !== 'applied' ? `<span class="self-quiet">${esc(j.summary)}</span>` : ''}${watch}${impact}${thumb}</div>${
      j.status === 'applied' ? `<button type="button" class="ghost" data-undo="${j.id}">${icon('undo')}${j.used && !j.used.total ? 'Take it out' : 'Undo'}</button>` : ''
    }</li>`;
  }

  // Everything he has built into himself that is in now, newest first: what she notices, where it came from,
  // whether she uses it, a picture, and a way to take it out.
  builtList(built) {
    if (!built.length) return '';
    const first = Math.min(...built.map((j) => j.applied?.at || j.ended || Date.now()));
    return `<h3 class="self-h" id="selfBuilt">What he has built into himself <span class="self-quiet">${built.length} thing${built.length === 1 ? '' : 's'} since ${esc(new Date(first).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</span></h3><ul class="self-past self-built">${built
      .slice(0, 30)
      .map((j) => this.pastRow(j))
      .join('')}</ul>`;
  }

  // His building money: what working on himself may spend in a day, apart from talking to her.
  moneyRow() {
    const m = this.money;
    if (!m) return '';
    const opts = [1, 2, 3, 4, 5].map((v) => `<option value="${v}" ${Math.round(m.cap) === v ? 'selected' : ''}>$${v} a day</option>`).join('');
    return `<label class="self-night self-money"><span><b>His building money</b><span class="self-quiet">What working on himself may spend in a day (checkups, his ideas, fixes): $${m.spent.toFixed(2)} of $${m.cap.toFixed(2)} today. The rest of the day’s budget always stays for talking with you.</span></span><select id="selfMoney" aria-label="His building money a day">${opts}${[1, 2, 3, 4, 5].includes(Math.round(m.cap)) ? '' : `<option selected value="${m.cap}">$${m.cap} a day</option>`}<option value="0" ${m.cap === 0 ? 'selected' : ''}>None</option></select></label>`;
  }

  noticedRow(n, i, busy) {
    const quotes = (n.examples || []).length ? `<span class="self-quiet">${n.examples.map((e) => `“${esc(e)}”`).join(' · ')}</span>` : '';
    const what =
      n.source === 'chats' || n.source === 'wishes'
        ? `<span class="self-said">${esc(n.sample)}</span>${quotes}`
        : `<code>${esc(n.sample)}</code><span class="self-quiet">${n.count} times in his log ${n.since === 'code' ? 'since his code last changed' : 'in the last week'}</span>`;
    const verb = n.source === 'wishes' ? `${icon('sparkle')}Teach himself` : n.source === 'chats' ? `${icon('wrench')}Work on it` : `${icon('wrench')}Fix this`;
    return `<li>${what}<span class="row"><button type="button" class="ghost" data-fix="${i}" ${busy ? 'disabled' : ''}>${verb}</button><button type="button" class="ghost" data-ignore="${i}">Ignore</button></span></li>`;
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
    on('ideas', (how) => this.answerIdeas(how));
    on('skipidea', async (id) => {
      try {
        const r = await api('/api/self/ideas/answer', { skip: [id] });
        this.ideas = r;
        toast(r.dropped ? 'He will not build that one' : 'He has already started on that one; you can take it out once it is in');
        this.render();
      } catch (e) {
        toast(e.message);
      }
    });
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
    on('trial', (id) => this.act(id, 'apply', { trial: true }));
    on('keep', (id) => this.act(id, 'keep'));
    on('untrial', (id) => this.act(id, 'untrial'));
    on('plan', (id) => this.act(id, 'plan'));
    on('revise', async (id) => {
      const t = body.querySelector(`textarea[data-revise-text="${id}"]`);
      const note = t?.value.trim();
      if (!note) return t?.focus();
      try {
        const r = await api(`/api/self/${id}/revise`, { note });
        if (!r.ok) return toast(r.error || 'He could not start', 4200);
        toast('He is changing it the way you asked');
        this.onEvent({ type: 'job', job: r.job });
      } catch (e) {
        toast(e.message, 4200);
      }
    });
    for (const f of body.querySelectorAll('[data-clip]')) {
      f.onclick = () => this.playClip(f);
      f.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), this.playClip(f));
    }
    const money = $('#selfMoney');
    if (money)
      money.onchange = async () => {
        try {
          const r = await api('/api/self/settings', { dailyUsd: +money.value });
          this.money = r.money || this.money;
          toast(+money.value ? `Up to $${(+money.value).toFixed(0)} a day for working on himself` : 'He will not spend anything on working on himself');
          this.render();
        } catch (e) {
          toast(e.message);
        }
      };
    const auto = $('#selfAuto');
    if (auto)
      auto.onchange = async () => {
        try {
          const r = await api('/api/self/settings', { autoApply: auto.checked });
          this.autoApply = r.autoApply !== false;
          toast(this.autoApply ? 'What he builds from his ideas goes in by itself, and he tells you' : 'He will ask you before each change goes in');
        } catch (e) {
          auto.checked = this.autoApply;
          toast(e.message);
        }
      };
    const own = $('#selfOwn');
    if (own)
      own.onchange = async () => {
        try {
          const r = await api('/api/self/settings', { ideasAsk: !own.checked });
          this.ideasAsk = r.ideasAsk === true;
          toast(this.ideasAsk ? 'He will ask you first which of his ideas to build' : 'He decides on his own ideas, and tells you what he is building');
        } catch (e) {
          own.checked = !this.ideasAsk;
          toast(e.message);
        }
      };
    const night = $('#selfNight');
    if (night)
      night.onchange = async () => {
        try {
          const r = await api('/api/self/settings', { nightly: night.checked });
          this.nightly = !!r.nightly;
          toast(this.nightly ? 'He will work on what he noticed while you sleep' : 'He will not work at night');
        } catch (e) {
          night.checked = this.nightly;
          toast(e.message);
        }
      };
  }

  async start(body) {
    try {
      const r = await api('/api/self/start', body);
      if (!r.ok) return toast(r.error || 'He could not start');
      $('#selfGoal').value = '';
      // (he is busy, or today's money for it is used up: it waits its turn)
      if (r.later) {
        toast(r.why === 'busy' ? 'He will start on it as soon as he is free' : 'He will start on it later, when there is money for it again', 4200);
        await this.load();
        return this.render();
      }
      toast('He is having a proper look at himself');
      this.onEvent({ type: 'job', job: r.job });
    } catch (e) {
      toast(e.message);
    }
  }

  async act(id, what, body = {}) {
    try {
      const r = await api(`/api/self/${id}/${what}`, body);
      if (r && r.ok === false) toast(r.error || 'That did not work', 4200);
      else if (what === 'keep') toast('Kept');
      else if (what === 'plan') toast(r.note || 'The first step has started');
      if (r?.ok !== false && (what === 'apply' || what === 'undo' || what === 'untrial')) this.afterChange(r.restart, what === 'apply' ? 'apply' : 'undo');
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
