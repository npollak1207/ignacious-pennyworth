// When she opens the app, or comes back to it: he looks up and reacts the way a friend would (a quick nod after a
// moment away, a wave after a while, a delighted bounce after days; a yawn first, late at night), and after a
// while away he says hello next to him on her screen (server/hello.js; nothing is said out loud, so opening the
// app in a quiet room stays quiet). If she starts typing and then deletes it all, he tilts his head: he noticed.
// Also: what he finishes doing on her screen (a chapter, some knitting) is passed on, so his own life moves on
// with what she saw (server/hisday.js).
import { $, api } from './ui.js';

const SEEN = 'ig-last-seen';
const WORDS_AFTER = 4 * 60_000; // away at least this long: a hello in words, not just a look

export function setupHello(app) {
  const away = () => {
    const t = +localStorage.getItem(SEEN) || 0;
    return t ? Math.max(0, Date.now() - t) : 0;
  };
  const mark = () => localStorage.setItem(SEEN, String(Date.now()));
  // not in the middle of something: a call, a reply, a bedtime story, his budget sleep, her typing
  const free = () => !app.opening?.active && !app.session?.on && !app.sleepy && !app.replying && !document.body.classList.contains('bedtime') && !$('#typeInput')?.value;

  function react(ms) {
    const b = app.bear;
    if (!b || app.session?.on || app.sleepy || app.opening?.active) return;
    const e = app.energy ?? 0.85;
    b.lookAt?.(0, 0);
    if (ms > 36 * 3600_000) {
      b.setMood('excited', 3500);
      b.act('bounce');
      setTimeout(() => b.act('hug'), 1300);
    } else if (e < 0.45 && ms > WORDS_AFTER) {
      b.act('yawn');
      setTimeout(() => (b.act('wave'), b.setMood('happy', 3000)), 2300);
    } else if (ms > WORDS_AFTER) {
      b.setMood('happy', ms > 3 * 3600_000 ? 4500 : 2500);
      b.act('wave');
    } else b.act('nod');
  }

  async function greet(ms, { first = false } = {}) {
    // after his start-up (system-ui.js), and knowing whether he just hopped over from another of her screens
    if (first) await app.system?.ready;
    const hop = await app.presence?.arrive?.();
    if (app.away) return;
    if (!hop) react(ms);
    if (!first && ms < WORDS_AFTER && !hop) return;
    let r = null;
    try {
      r = await api('/api/hello', { away: ms, doing: app.bear?.doing?.() || null, senses: app.senses?.summary?.() || '', hop: hop ? { fromKind: hop.fromKind } : null });
    } catch {}
    if (!r?.text || !free() || document.hidden) return;
    // a new moment: what was said hours ago leaves the card (it is still in the chat)
    if (first || ms > 20 * 60_000) app.clearCard?.();
    app.caption('bear', r.text, { chat: false });
    if (r.face) app.bear?.setMood(r.face, 5000);
  }

  // opening the app
  const was = away();
  setTimeout(() => greet(was || 0, { first: true }), 700);
  mark();
  // coming back to it
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return mark();
    const ms = away();
    mark();
    if (ms > 20_000) greet(ms);
  });
  addEventListener('pagehide', mark);
  setInterval(() => document.hidden || mark(), 30_000);

  // what he finished doing, every little while
  setInterval(() => {
    const done = app.bear?.takeDone?.() || [];
    if (done.length) api('/api/hisday/did', { done }).catch(() => {});
  }, 20_000);

  // she started to write something, then deleted it all: he noticed, and lets it be
  let longest = 0;
  $('#typeInput')?.addEventListener('input', (e) => {
    const n = e.target.value.trim().length;
    if (n) return void (longest = Math.max(longest, n));
    if (longest >= 12 && !app.replying && !app.session?.on) {
      app.bear?.setMood('curious', 2200);
      app.bear?.lookAt?.(0, 0);
    }
    longest = 0;
  });
  // (sending empties the box too: that is not deleting it)
  return { sent: () => (longest = 0) };
}
