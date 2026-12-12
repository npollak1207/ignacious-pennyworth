// The recipe card while she cooks (cooking.js on the server): the step she is on in big letters, Back and Next,
// the ingredients, and the screen kept awake. He moves it too ("Hey Ignacious, next"), on every open screen.
// It folds down to a small bar so the room and the chat stay usable.
import { $, esc, api, toast } from './ui.js';
import { icon } from './icons.js';

export function setupCooking(app) {
  let cur = null;
  let folded = false;
  let showIng = false;
  let lock = null;

  const el = document.createElement('section');
  el.id = 'cookCard';
  el.className = 'cook hidden';
  el.setAttribute('aria-label', 'Recipe');
  document.body.append(el);

  async function keepAwake(on) {
    try {
      if (on && !lock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => (lock = null));
      } else if (!on && lock) {
        await lock.release();
        lock = null;
      }
    } catch {}
  }
  document.addEventListener('visibilitychange', () => cur && !cur.done && keepAwake(document.visibilityState === 'visible'));

  async function go(what, n) {
    try {
      const r = await api('/api/cooking', { go: what, ...(n ? { n } : {}) });
      if (r.timer_started) toast(`Timer started: ${r.timer_started}`);
      set(r.cooking);
    } catch (e) {
      toast(e.message);
    }
  }

  function render() {
    if (!cur) {
      el.classList.add('hidden');
      document.body.classList.remove('cooking');
      keepAwake(false);
      return;
    }
    document.body.classList.add('cooking');
    el.classList.remove('hidden');
    el.classList.toggle('folded', folded);
    const started = cur.begun;
    const text = cur.done ? 'All done. Enjoy it!' : started ? cur.steps[cur.step] : 'Get everything ready first. Tap Start (or say “Hey ' + esc(app.nick || 'Ignacious') + ', next”) for step 1.';
    const where = cur.done ? 'Finished' : started ? `Step ${cur.step + 1} of ${cur.of}` : `${cur.of} steps`;
    if (folded) {
      el.innerHTML = `<button type="button" class="ck-pill" data-a="open" aria-label="Show the recipe">${icon('flame')}<span><b>${esc(cur.title)}</b> · ${where}</span></button>${
        cur.done ? '' : `<button type="button" class="ck-pill-next" data-a="next" aria-label="${started ? 'Next step' : 'Start'}">${icon('chevron-right')}</button>`
      }`;
    } else {
      const ing = cur.ingredients.length ? `<ul class="ck-ing">${cur.ingredients.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="fine">No ingredients were given.</p>';
      el.innerHTML = `
        <header class="ck-head">
          <span class="ck-ico" aria-hidden="true">${icon('flame')}</span>
          <div class="ck-ttl"><span class="ck-kicker">Cooking${cur.serves ? ` · serves ${esc(cur.serves)}` : ''}</span><h3>${esc(cur.title)}</h3></div>
          <button type="button" class="ck-x" data-a="fold" aria-label="Fold the recipe away">${icon('down')}</button>
        </header>
        <div class="ck-step" aria-live="polite"><span class="ck-n">${where}</span><p class="ck-text">${started || cur.done ? esc(text) : text}</p>${
          started && !cur.done && cur.minutes ? `<span class="ck-time">${icon('timer')}${cur.minutes} min timer goes with this step</span>` : ''
        }</div>
        ${showIng || !started ? `<div class="ck-ingbox"><h4>Ingredients</h4>${ing}</div>` : ''}
        <div class="ck-btns">
          <button type="button" class="ghost" data-a="back" ${!started || cur.step === 0 ? 'disabled' : ''}>${icon('arrow-left')}Back</button>
          ${started ? `<button type="button" class="ghost" data-a="ing" aria-pressed="${showIng}">${icon('list')}Ingredients</button>` : ''}
          ${cur.done ? `<button type="button" class="primary" data-a="stop">${icon('check')}Done</button>` : `<button type="button" class="primary" data-a="next">${started ? 'Next' : 'Start'}${icon('chevron-right')}</button>`}
        </div>
        <footer class="ck-foot"><span>${app.wake?.enabled ? `Hands-free: “Hey ${esc(app.nick || 'Ignacious')}, next”` : 'Say “next” to him, or turn on Hey ' + esc(app.nick || 'Ignacious') + ' in Settings'}</span>${cur.done ? '' : '<button type="button" class="linkish" data-a="stop">Stop cooking</button>'}</footer>`;
    }
    for (const b of el.querySelectorAll('[data-a]'))
      b.onclick = () => {
        const a = b.dataset.a;
        if (a === 'fold') return (folded = true), (autoFolded = false), render();
        if (a === 'open') return (folded = false), (autoFolded = false), render();
        if (a === 'ing') return (showIng = !showIng), render();
        if (a === 'stop') return go('stop');
        go(a);
      };
    keepAwake(!cur.done);
  }

  function set(c) {
    const fresh = c && (!cur || c.title !== cur.title);
    cur = c || null;
    if (fresh) {
      folded = false;
      showIng = false;
    }
    render();
  }

  // While the chat is open the card folds to its small bar (on a phone the chat fills the screen; on a wide
  // screen the room moves over and the card would cover him), and opens again after, unless she folded it.
  let autoFolded = false;
  const talk = $('#sheetTalk');
  new MutationObserver(() => {
    const chat = !!talk && !talk.hidden;
    if (chat && cur && !folded) {
      folded = autoFolded = true;
      render();
    } else if (!chat && autoFolded) {
      autoFolded = false;
      folded = false;
      render();
    }
  }).observe(talk || document.body, { attributes: true, attributeFilter: ['hidden'] });

  set(app.state?.cooking || null);
  return { set };
}
