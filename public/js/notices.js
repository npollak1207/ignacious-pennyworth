// Things the bear says on his own (good mornings, reminders, ideas, "I fixed your app"), shown as a card
// above the dock. He reads each one aloud when the app is open and sound is allowed; anything unseen
// waits for her in his inbox. Also: this device's push notifications.
import { $, esc, api, toast, onlyOnce } from './ui.js';
import { icon } from './icons.js';

const ICON = { morning: 'sun', reminder: 'bell', checkin: 'heart', idea: 'bulb', outfit: 'hanger', repair: 'wrench', skill: 'sparkle', test: 'bell', note: 'mail', milestone: 'star', bedtime: 'moon', call: 'phone', task: 'clock', memory: 'sparkle' };
const KIND = { morning: 'Good morning', reminder: 'Reminder', checkin: 'Thinking of you', idea: 'An idea', outfit: 'Wardrobe', repair: 'From the workshop', skill: 'From one of his apps', test: 'Test', note: 'A note', milestone: 'A milestone', bedtime: 'Bedtime', call: 'Missed call', task: 'Your task', memory: 'On this day' };
const MOOD = { morning: 'happy', reminder: 'curious', checkin: 'love', idea: 'excited', outfit: 'proud', repair: 'proud', skill: 'happy', test: 'happy', note: 'happy', milestone: 'love', bedtime: 'drowsy', call: 'curious', task: 'proud', memory: 'love' };

export class Notices {
  constructor(app) {
    this.app = app;
    this.queue = [];
    this.cur = null;
    $('#noticeClose').onclick = () => this.done();
    // A push that arrives while the app is on screen comes here instead of the notification tray.
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.type === 'moment') this.add(e.data.item);
    });
  }

  async load() {
    try {
      const r = await api('/api/inbox');
      for (const x of r.items.filter((i) => !i.seen).slice(-5)) this.add(x, { quiet: true });
    } catch {}
  }

  add(item, { quiet = false } = {}) {
    if (!item?.id || item.spoken || this.cur?.id === item.id || this.queue.some((q) => q.id === item.id)) return;
    this.queue.push({ ...item, quiet });
    if (!this.cur) this.next();
  }

  // While the opening-night show plays, and for a few minutes after it, nothing pops up: she gets that
  // time with him. Milliseconds still to wait (0 = go ahead).
  held() {
    const a = this.app;
    return a.opening?.active ? 4000 : Math.max(0, (a.quietUntil || 0) - performance.now());
  }

  next() {
    const wait = this.held();
    if (wait > 0) {
      this.cur = null;
      $('#notice').classList.add('hidden');
      clearTimeout(this.holdT);
      this.holdT = setTimeout(() => !this.cur && this.next(), wait + 50);
      return;
    }
    this.cur = this.queue.shift() || null;
    const el = $('#notice');
    if (!this.cur) return el.classList.add('hidden');
    const it = this.cur;
    $('#noticeIcon').innerHTML = icon(ICON[it.kind] || 'mail');
    $('#noticeKind').textContent = KIND[it.kind] || '';
    $('#noticeText').textContent = it.text;
    const btns = [];
    const a = it.action || {};
    // A picture that goes with it (a memory of one she shared): only her own pictures, from this server.
    let pic = $('#noticePic');
    if (!pic) {
      pic = document.createElement('img');
      pic.id = 'noticePic';
      pic.className = 'n-pic';
      pic.alt = '';
      $('#noticeText').after(pic);
    }
    pic.hidden = !(typeof a.picture === 'string' && /^\/api\/media\/m[a-z0-9]{6,20}\/[^/]+$/.test(a.picture));
    if (!pic.hidden) pic.src = a.picture;
    else pic.removeAttribute('src');
    if (a.type === 'open_skill' && this.app.skills.map.get(a.skillId)) btns.push(['open', 'Open it', 'primary']);
    if (a.type === 'suggest') btns.push(['yes', 'Yes, make it', 'primary'], ['no', 'Not now', 'ghost']);
    if (it.kind === 'bedtime') btns.push(['talk', 'Yes, tell me one', 'primary']);
    if (a.type === 'open_media') btns.push(['media', 'Read it', 'primary']);
    if (a.type === 'open_briefing') btns.push(['briefing', 'See my day', 'primary']);
    if (a.type === 'open_self') btns.push(['self', 'Show me', 'primary']);
    // A note that offers help (a birthday: gift ideas, a message): one tap asks him.
    if (a.type === 'ask' && a.text) btns.push(['ask', a.label || 'Yes', 'primary']);
    // With other choices on the card, "hear it" shrinks to a speaker icon so everything fits on one row.
    btns.push(['hear', btns.length ? '' : 'Hear it', 'ghost n-hear']);
    $('#noticeBtns').innerHTML = btns.map(([k, label, cls]) => `<button type="button" class="${cls}" data-k="${k}" ${k === 'hear' ? 'aria-label="Hear it"' : ''}>${k === 'hear' ? icon('speaker') : ''}${esc(label)}</button>`).join('') + (this.queue.length ? `<span class="n-more">+${this.queue.length} more</span>` : '');
    for (const b of $('#noticeBtns').querySelectorAll('button')) b.onclick = () => this.act(b.dataset.k);
    el.classList.remove('hidden');
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    this.app.bear.setMood(MOOD[it.kind] || 'happy', 5000);
    this.app.bear.act('wave');
    // Speak right away only if sound is already unlocked (she has tapped something this visit).
    if (!it.quiet && !document.hidden && !this.app.session.on && this.app.audio.ctx?.state === 'running') this.app.speak(it.text);
  }

  async act(k) {
    // "Yes, make it" starts a build: one tap, one build.
    if (k === 'yes') return onlyOnce('notice-yes', () => this.actNow(k), [...document.querySelectorAll('#noticeBtns button')]);
    return this.actNow(k);
  }

  async actNow(k) {
    const it = this.cur;
    if (!it) return;
    const a = it.action || {};
    try {
      if (k === 'hear') {
        await this.app.audio.ensure?.();
        return this.app.speak(it.text);
      }
      if (k === 'open') {
        const s = this.app.skills.map.get(a.skillId);
        const n = a.version && s.frames?.[a.version] ? a.version : s.live || s.pending;
        if (['app', 'both'].includes(s.kind) && s.frames?.[n]) this.app.skills.open(s, n);
        else this.app.skills.showInfo(s.id);
      }
      if (k === 'no' && a.type === 'suggest') api(`/api/inbox/${it.id}/decline`, {}).catch(() => {});
      // Something he made for her (a research report): the conversation opens at it.
      if (k === 'media') this.app.talk?.open();
      // His good morning, with the briefing he made overnight.
      if (k === 'briefing') this.app.today?.open('brief');
      // Something he did to himself: what he changed, and whether it goes in.
      if (k === 'self') this.app.selfWork?.open(a.ideas ? 'ideas' : a.jobId);
      if (k === 'ask') {
        this.done();
        this.app.openChat?.({ type: true });
        return this.app.send?.(a.text);
      }
      if (k === 'talk') {
        this.done();
        return this.app.startVoice?.();
      }
      if (k === 'yes') {
        const r = a.skillId ? await api(`/api/skills/${a.skillId}/revise`, { request: a.request }) : await api('/api/build', { request: a.request });
        this.app.workshop.watch(r.buildId, { open: false });
        this.app.bear.setMood('excited', 4000);
        this.app.bear.act('celebrate');
        toast('Off to the workshop');
      }
    } catch (e) {
      toast(e.message);
    }
    this.done();
  }

  done() {
    if (this.cur) api('/api/inbox/seen', { ids: [this.cur.id] }).catch(() => {});
    this.next();
  }

  // ---------- push notifications on this device ----------
  pushSupport() {
    if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return 'ok';
  }

  async pushState() {
    const sup = this.pushSupport();
    if (sup !== 'ok') return sup;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? 'on' : 'off';
  }

  async enablePush() {
    const sup = this.pushSupport();
    if (sup === 'unsupported') throw new Error(/iPhone|iPad/.test(navigator.userAgent) ? 'On iPhone, add the bear to your Home Screen first, then turn this on from there.' : 'This browser cannot get notifications here.');
    if (sup === 'denied') throw new Error('Notifications are blocked for this site in the browser settings.');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed.');
    const reg = await navigator.serviceWorker.ready;
    const key = this.app.state.pushKey;
    const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4));
    const appKey = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    // (a subscription made for another bear on this device, e.g. someone else's account before: replaced)
    let sub = await reg.pushManager.getSubscription();
    const had = sub?.options?.applicationServerKey;
    if (sub && had && !(had.byteLength === appKey.byteLength && new Uint8Array(had).every((b, n) => b === appKey[n]))) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
    const label = /Android/.test(navigator.userAgent) ? 'Android phone' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : 'Computer';
    await api('/api/push/subscribe', { subscription: sub.toJSON(), label });
  }
}
