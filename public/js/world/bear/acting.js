// Acting: what his body does with his words, with his voice, and when he is touched.
//
//   SpeechActor  reads the transcript of what he is saying as it streams in and cues small, timed gestures:
//                leaning in on a question, a paw to his chest for "I"/"me", counting on his paws, a shrug on
//                "maybe", laughing with his whole body, glancing away to remember, a nod for "yes".
//   Visemes      turns three loudness bands of his voice into mouth shapes (ah / ee / oo / closed).
//   ListenActor  the same for HER words and voice while he listens: a small nod when she pauses, his ears
//                pricking at his name, laughing along, eyebrows up at news, and a face that follows the feeling
//                of what she says (concern for a bad day, delight at good news). See feelFace.
//   TouchPlay    the continuous touch reactions: leaning into a stroke, squirming when tickled, holding hands.
//   GESTURES     the one-shot choreography (same signature as motion.js CHOREO: p 0..1, e seconds, T, S, a).
//
// Everything is layered on top of moods and modes, rate-limited and kept small, so it reads as natural
// emphasis and never as twitching.
import { keys, win, bell, smooth, clamp, lerp } from './util.js';

function arm(T, side, u, pose) {
  for (const k in pose) {
    const key = side + k;
    T[key] = lerp(T[key], pose[k], u);
  }
}
const sideKey = (s) => (s < 0 ? 'l' : 'r');

// ---------------------------------------------------------------------------------------------- gestures
// a.side: -1 = his right arm (screen left), +1 = his left arm (screen right). a.arms: arm gestures allowed.
export const GESTURES = {
  // a question: he leans in, head tilted, brows up; a paw opens toward her if his arms are free
  lean(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.28, 1], [0.72, 1], [1, 0]]);
    T.spinePitch += 0.075 * u;
    T.rootZ += 0.004 * u;
    T.headRoll += a.side * 0.12 * u;
    T.headPitch += -0.03 * u;
    T.browY += 0.45 * u;
    T.browAsym += a.side * 0.25 * u;
    T.eye = Math.max(T.eye, 1 + 0.05 * u);
    T.earFL -= 0.14 * u;
    T.earFR -= 0.14 * u;
    if (a.arms) arm(T, sideKey(a.side), u * 0.85, { Raise: 0.2, Fwd: 0.7, Elb: 0.15, ElbS: -0.5, Twist: 0, WrP: -0.45 });
  },
  // "I", "me": a paw comes to his chest, head dips a touch
  self(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.3, 1], [0.7, 1], [1, 0]]);
    if (a.arms) arm(T, sideKey(a.side), u, { Raise: 0, Fwd: 1.0, Elb: 0.15, ElbS: -0.95, Twist: 0.6, WrP: 0.15 });
    T.headPitch += 0.05 * u;
    T.headRoll += -a.side * 0.05 * u;
    T.browY += 0.2 * u;
    T.spinePitch += -0.02 * u;
  },
  // counting: one paw held up, the other taps it once per point ("first", "second", ...)
  count(p, e, T, S, a) {
    const u = win(p, 0, 1, 0.16, 0.18);
    const hold = sideKey(a.side), tap = sideKey(-a.side);
    arm(T, hold, u, { Raise: -0.2, Fwd: 0.9, Elb: 0, ElbS: -0.5, Twist: 0.6, WrP: -0.2 });
    let hit = 0;
    for (const at of a.taps) hit = Math.max(hit, Math.exp(-(((e - at - 0.25) / 0.13) ** 2)));
    arm(T, tap, u, { Raise: -0.2, Fwd: 0.9 + 0.05 * hit, Elb: 0.15, ElbS: -0.42 - 0.26 * hit, Twist: 0.6 });
    T.headPitch += 0.04 * u;
    T.headRoll += a.side * 0.05 * u;
    T.gx = lerp(T.gx, a.side * 0.12, 0.35 * u * hit);
    T.gy = lerp(T.gy, 0.5, 0.35 * u * hit);
    T.browY += 0.2 * u;
  },
  // laughter with the whole body: rocks back, shoulders shake, eyes squeeze, a paw to the tummy
  laugh(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.12, 1], [0.7, 1], [1, 0]]);
    const sh = Math.sin(e * Math.PI * 2 * 4.6) * u;
    T.spinePitch += keys(p, [[0, 0], [0.15, -0.07], [0.55, -0.03], [0.8, 0.04], [1, 0]]);
    T.headPitch += keys(p, [[0, 0], [0.15, -0.1], [0.6, -0.04], [0.85, 0.05], [1, 0]]) + sh * 0.02;
    T.headRoll += a.side * 0.08 * u;
    T.chestY += Math.abs(sh) * 0.0018;
    T.shrug += Math.abs(sh) * 0.0022;
    T.rootY += Math.abs(sh) * 0.0012;
    T.lidB = Math.max(T.lidB, 0.75 * u);
    T.lidTL = Math.max(T.lidTL, 0.35 * u);
    T.lidTR = Math.max(T.lidTR, 0.35 * u);
    T.smile = Math.max(T.smile, lerp(T.smile, 1, u));
    T.open = Math.max(T.open, (0.18 + 0.14 * Math.abs(sh)) * u);
    T.blush = Math.max(T.blush, 0.55 * u);
    T.browY += 0.3 * u;
    if (a.arms) arm(T, sideKey(a.side), u * 0.9, { Raise: -0.05, Fwd: 0.8, Elb: 0.15, ElbS: -0.9, Twist: 0.6 });
  },
  // remembering: the eyes go up and away, the head follows a little, then back to her
  recall(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.18, 1], [0.7, 1], [1, 0]]);
    T.gx = lerp(T.gx, a.side * 0.62, u);
    T.gy = lerp(T.gy, -0.62, u);
    T.headRoll += a.side * 0.05 * u;
    T.browAsym += a.side * 0.4 * u;
    T.browY += 0.15 * u;
    T.wide = lerp(T.wide, 0.85, u * 0.5);
  },
  // "maybe", "I don't know": a small shrug with the head tipped
  shrugS(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.12, -0.1], [0.32, 1], [0.66, 1], [1, 0]]);
    const up = Math.max(0, u);
    T.shrug += 0.005 * up;
    if (a.arms) for (const s of ['l', 'r']) arm(T, s, up * 0.4, { Raise: 0.36, Fwd: 0.52, Elb: 1.05, ElbS: 0.48, WrP: -0.5, Twist: -0.45 });
    T.headRoll += a.side * 0.12 * up;
    T.browY += 0.45 * up;
    T.browAsym += a.side * 0.3 * up;
    T.smile = lerp(T.smile, 0.25, up * 0.6);
    T.wide = lerp(T.wide, 0.85, up * 0.6);
  },
  nodS(p, e, T) {
    T.headPitch += keys(p, [[0, 0], [0.15, -0.04], [0.35, 0.13], [0.55, -0.01], [0.75, 0.08], [1, 0]]);
    T.browY += 0.12 * bell(p);
  },
  shakeS(p, e, T) {
    const env = bell(p);
    T.headYaw += Math.sin(p * Math.PI * 4) * 0.13 * env;
    T.headRoll += Math.sin(p * Math.PI * 4 + 0.6) * 0.025 * env;
  },
  // a beat on an emphasised word: the paw lifts and falls, the brows flick
  beat(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.3, 1], [0.55, 0.15], [1, 0]]);
    if (a.arms) {
      const s = sideKey(a.side);
      T[s + 'Fwd'] += 0.2 * u;
      T[s + 'Elb'] += 0.32 * u;
      T[s + 'WrP'] += -0.2 * u;
    }
    T.browY += 0.3 * bell(p);
    T.headPitch += 0.03 * keys(p, [[0, 0], [0.3, -1], [0.55, 1], [1, 0]]);
  },
  // "oh!", "wow": brows up, eyes wide, ears perk
  wow(p, e, T) {
    const u = keys(p, [[0, 0], [0.15, 1], [0.6, 1], [1, 0]]);
    T.browY += 0.6 * u;
    T.eye = Math.max(T.eye, 1 + 0.1 * u);
    T.headPitch += -0.05 * u;
    T.spinePitch += -0.02 * u;
    T.earFL -= 0.25 * u;
    T.earFR -= 0.25 * u;
  },
  // fond words: a soft head tilt, eyes softening, a little colour in the cheeks
  warm(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.3, 1], [0.7, 1], [1, 0]]);
    T.headRoll += a.side * 0.1 * u;
    T.lidB = Math.max(T.lidB, 0.4 * u);
    T.smile = Math.max(T.smile, lerp(T.smile, 0.85, u));
    T.blush = Math.max(T.blush, 0.5 * u);
  },

  // --- touch, one-shot reactions
  // a boop on the nose: he jolts back, eyes squeeze shut and cross, then a giggle
  boop(p, e, T, S, a) {
    const jolt = keys(e, [[0, 0], [0.06, 1], [0.22, 0.6], [0.5, 0]]);
    T.headPitch += -0.16 * jolt;
    T.spinePitch += -0.04 * jolt;
    T.lidTL = Math.max(T.lidTL, keys(e, [[0, 0], [0.04, 1], [0.24, 1], [0.38, 0]]));
    T.lidTR = Math.max(T.lidTR, keys(e, [[0, 0], [0.04, 1], [0.24, 1], [0.38, 0]]));
    S.cross = Math.max(S.cross, keys(e, [[0.3, 0], [0.4, 1], [0.75, 1], [0.95, 0]]));
    T.gy = lerp(T.gy, 0.5, keys(e, [[0.3, 0], [0.4, 1], [0.75, 1], [0.95, 0]]));
    T.gx = lerp(T.gx, 0, keys(e, [[0.3, 0], [0.4, 1], [0.75, 1], [0.95, 0]]));
    T.browY += 0.6 * keys(e, [[0, 0], [0.08, 1], [0.6, 0.6], [1.2, 0]]);
    const g = win(p, 0.42, 1, 0.08, 0.2);
    const shake = Math.sin(e * Math.PI * 2 * 7) * g;
    T.chestY += shake * 0.0015;
    T.headRoll += -0.12 * g * a.side;
    T.lidB = Math.max(T.lidB, 0.6 * g);
    T.smile = Math.max(T.smile, lerp(T.smile, 1, g));
    T.open = Math.max(T.open, (0.1 + 0.1 * Math.abs(shake)) * g);
    T.blush = Math.max(T.blush, 0.6 * g);
    if (a.arms) arm(T, 'l', g, { Raise: -0.2, Fwd: 1.4, Elb: 0.55, ElbS: -0.5, Twist: 0.5, WrP: 0.7 });
  },
  // a pat on the head: he dips under it with a happy squint
  pat(p, e, T) {
    const u = keys(p, [[0, 0], [0.15, 1], [0.45, 0.7], [1, 0]]);
    T.headPitch += 0.09 * u;
    T.squash -= 0.015 * keys(p, [[0, 0], [0.12, 1], [0.3, 0]]);
    T.lidB = Math.max(T.lidB, 0.65 * u);
    T.lidTL = Math.max(T.lidTL, 0.3 * u);
    T.lidTR = Math.max(T.lidTR, 0.3 * u);
    T.smile = Math.max(T.smile, lerp(T.smile, 1, u));
    T.earFL += 0.3 * u;
    T.earFR += 0.3 * u;
    T.blush = Math.max(T.blush, 0.45 * u);
  },
  // an ear touched: it flicks, he leans away a little with a one-eyed squint and a grin
  earflick(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.12, 1], [0.6, 0.6], [1, 0]]);
    T.headRoll += a.side * 0.12 * u;
    T.headYaw += -a.side * 0.05 * u;
    if (a.side < 0) T.lidTL = Math.max(T.lidTL, 0.7 * u);
    else T.lidTR = Math.max(T.lidTR, 0.7 * u);
    T.smile = Math.max(T.smile, lerp(T.smile, 0.95, u));
    T.browAsym += a.side * 0.5 * u;
  },
  // a foot tapped: it lifts with a little kick and a surprised then pleased look
  footkick(p, e, T, S, a) {
    const k = keys(p, [[0, 0], [0.12, 1], [0.3, 0.25], [0.45, 0.6], [0.7, 0], [1, 0]]);
    T[(a.side < 0 ? 'l' : 'r') + 'Lift'] += 0.5 * k;
    T[(a.side < 0 ? 'l' : 'r') + 'Foot'] += 0.5 * k;
    T.browY += 0.5 * keys(p, [[0, 0], [0.1, 1], [0.5, 0.3], [1, 0]]);
    T.eye = Math.max(T.eye, 1 + 0.08 * keys(p, [[0, 0], [0.1, 1], [0.4, 0]]));
    T.smile = Math.max(T.smile, lerp(T.smile, 0.95, smooth((p - 0.25) / 0.3) * (1 - smooth((p - 0.8) / 0.2))));
    T.gx = lerp(T.gx, a.side * 0.3, win(p, 0.05, 0.55));
    T.gy = lerp(T.gy, 0.8, win(p, 0.05, 0.55));
  },
  // a paw tapped: he lifts it and gives it a small wiggle back
  pawtap(p, e, T, S, a) {
    const u = keys(p, [[0, 0], [0.2, 1], [0.75, 1], [1, 0]]);
    arm(T, sideKey(a.side), u, { Raise: 0.05, Fwd: 0.65, Elb: 0.1, ElbS: -0.1, Twist: 0.2, WrP: -0.3 });
    T[sideKey(a.side) + 'WrR'] += Math.sin(e * 16) * 0.35 * win(p, 0.25, 0.75);
    T.smile = Math.max(T.smile, lerp(T.smile, 0.95, u));
    T.lidB = Math.max(T.lidB, 0.35 * u);
    T.headRoll += a.side * 0.06 * u;
  },
  // --- listening: small replies with his face and head only, never his paws
  // "mm": a small, slow nod with soft eyes (a.n = 2: two dips)
  mm(p, e, T, S, a) {
    const env = keys(p, [[0, 0], [0.12, 1], [0.85, 1], [1, 0]]);
    T.headPitch += 0.075 * env * Math.max(0, Math.sin(p * Math.PI * (a.n || 1)));
    T.lidB = Math.max(T.lidB, 0.22 * env);
    T.smile += 0.12 * env;
    T.browY += 0.08 * env;
  },
  // his name: ears prick up, eyes open a touch, the head lifts a little
  perk(p, e, T) {
    const u = keys(p, [[0, 0], [0.12, 1], [0.6, 1], [1, 0]]);
    T.earFL -= 0.3 * u;
    T.earFR -= 0.3 * u;
    T.eye = Math.max(T.eye, 1 + 0.07 * u);
    T.browY += 0.35 * u;
    T.headPitch += -0.04 * u;
    T.smile += 0.15 * u;
  },
  // laughing along with her: the shoulders shake a little, eyes crinkle, a big smile
  chuckle(p, e, T) {
    const env = bell(p);
    T.spinePitch += -0.03 * env + Math.sin(e * 34) * 0.012 * env;
    T.headPitch += -0.03 * env + Math.sin(e * 34 + 0.5) * 0.018 * env;
    T.lidB = Math.max(T.lidB, 0.5 * env);
    T.smile = Math.max(T.smile, lerp(T.smile, 1, env));
    T.open = Math.max(T.open, 0.14 * env);
    T.blush = Math.max(T.blush, 0.45 * env);
  },
  // she talks over him: he stops, eyebrows up, a small lean back, then he is all ears
  yieldT(p, e, T) {
    const u = keys(p, [[0, 0], [0.1, 1], [0.5, 0.8], [1, 0]]);
    T.browY += 0.45 * u;
    T.eye = Math.max(T.eye, 1 + 0.06 * u);
    T.spinePitch += -0.03 * u;
    T.headPitch += -0.03 * u;
    T.round = Math.max(T.round, 0.35 * keys(p, [[0, 0], [0.08, 1], [0.3, 0], [1, 0]]));
    T.earFL -= 0.25 * u;
    T.earFR -= 0.25 * u;
  },
  // waking with a little start (the end of a doze)
  startle(p, e, T) {
    T.headPitch += keys(p, [[0, 0.2], [0.25, -0.06], [0.5, 0.02], [1, 0]]);
    T.eye = Math.max(T.eye, 1 + 0.08 * keys(p, [[0, 0], [0.2, 1], [0.6, 0]]));
    T.browY += 0.5 * keys(p, [[0, 0], [0.2, 1], [1, 0]]);
    T.earFL -= 0.3 * keys(p, [[0, 0], [0.2, 1], [0.7, 0]]);
    T.earFR -= 0.3 * keys(p, [[0, 0], [0.2, 1], [0.7, 0]]);
  },
};

export const ARM_GESTURES = new Set(['lean', 'self', 'count', 'laugh', 'shrugS', 'beat', 'boop', 'pawtap']);

// --------------------------------------------------------------------------------------------- speech cues
const WORD = /[A-Za-z']+|[?!.,;:]|\d+/g;
const ORD = { first: 1, firstly: 1, second: 2, secondly: 2, third: 3, thirdly: 3, fourth: 4, fifth: 5, lastly: 0, finally: 0 };
const SELF = new Set(['i', "i'm", "i've", "i'll", "i'd", 'me', 'my', 'myself', 'mine']);
const MAYBE = new Set(['maybe', 'perhaps', 'possibly', 'dunno', 'whatever']);
const YES = new Set(['yes', 'yeah', 'absolutely', 'indeed', 'exactly', 'certainly', 'quite', 'right']);
const NO = new Set(['no', 'nope', 'nah']);
const WOW = new Set(['oh', 'ooh', 'wow', 'goodness', 'gosh', 'blimey', 'crikey', 'golly', 'whoa']);
const WARM = new Set(['love', 'lovely', 'darling', 'dear', 'sweet', 'wonderful', 'adore', 'cosy', 'cozy', 'delightful', 'treasure']);
const RECALL = new Set(['remember', 'remembered', 'recall', 'reminds', 'reminded', 'yesterday', 'once', 'ago', 'hmm', 'hm', 'umm', 'um', 'erm']);
const LAUGH = /^(ha){2,}h?$|^(he){2,}h?$|^(ho){2,}$|^ha+$|^lol$|^haha|^hehe|^laughs?$|^chuckles?$|^giggles?$/;
const COOLDOWN = { lean: 3.5, self: 6, count: 0.4, laugh: 3, recall: 6, shrugS: 6, nodS: 4, shakeS: 5, beat: 3.5, wow: 4, warm: 7 };
const LEN = { lean: 2.0, self: 1.6, count: 2.6, laugh: 1.9, recall: 1.9, shrugS: 1.5, nodS: 0.85, shakeS: 0.85, beat: 0.7, wow: 1.3, warm: 2.0 };

export class SpeechActor {
  constructor() {
    this.buf = '';
    this.queue = []; // [{ at, name }]
    this.last = {}; // name -> time last started
    this.lastArm = -10;
    this.lastAny = -10;
    this.words = 0; // words since the sentence began
    this.sinceBeat = 0;
    this.prev = '';
    this.prev2 = '';
    this.heardAt = -10;
  }

  // A piece of streaming transcript. Words are only read once they are complete (a space or punctuation
  // follows), so a word split across chunks is never misread. cps: the words are not arriving as he says them
  // (a typed reply, handed over a piece at a time as his voice starts it): spread them at that speaking pace.
  feed(text, t, cps = 0) {
    if (!text) return;
    this.heardAt = t;
    this.cap = cps ? 60 : 6;
    if (cps) text += ' ';
    this.buf += text;
    const cut = Math.max(this.buf.lastIndexOf(' '), this.buf.lastIndexOf('\n'), ...'?!.,;:'.split('').map((c) => this.buf.lastIndexOf(c)));
    if (cut < 0) {
      if (this.buf.length > 60) this.buf = '';
      return;
    }
    const done = this.buf.slice(0, cut + 1);
    this.buf = this.buf.slice(cut + 1);
    let delay = 0.12;
    for (const m of done.matchAll(WORD)) {
      this.token(m[0], t + delay);
      delay += cps ? (m[0].length + 1) / cps : 0.11; // words arrive in bursts; spread their cues roughly at speaking pace
    }
    if (cps) this.heardAt = t + delay;
  }

  token(raw, at) {
    const w = raw.toLowerCase();
    const p = this.prev, p2 = this.prev2;
    this.prev2 = p;
    this.prev = w;
    if (w === '?') return this.cue('lean', at, 0.9);
    if (w === '.' || w === '!' || w === ';') {
      this.words = 0;
      if (w === '!' && p && WOW.has(p)) return this.cue('wow', at, 0.9);
      return;
    }
    if (w === ',' || w === ':') return;
    this.words++;
    this.sinceBeat++;
    if (LAUGH.test(w)) return this.cue('laugh', at, 1);
    if (w in ORD && (this.words <= 3 || p === ',')) return this.cue('count', at, 1, { n: ORD[w] });
    if (/^\d$/.test(w) && (p === 'number' || this.words <= 1)) return this.cue('count', at, 1, { n: +w });
    if ((w === 'know' && p === "don't" && p2 === 'i') || (w === 'sure' && p === 'not') || (w === 'knows' && p === 'who') || (w === 'suppose' && p === 'i')) return this.cue('shrugS', at, 0.9);
    if (MAYBE.has(w)) return this.cue('shrugS', at, 0.6);
    if (w === 'think' && p === 'me' && p2 === 'let') return this.cue('recall', at, 0.9);
    if (w === 'see' && p === 'me' && p2 === 'let') return this.cue('recall', at, 0.9);
    if (RECALL.has(w)) return this.cue('recall', at, 0.6);
    if (SELF.has(w)) return this.cue('self', at, this.words <= 2 ? 0.55 : 0.3);
    if (WOW.has(w) && this.words <= 2) return this.cue('wow', at, 0.6);
    if (YES.has(w) && this.words <= 2) return this.cue('nodS', at, 0.7);
    if (NO.has(w) && this.words <= 2) return this.cue('shakeS', at, 0.6);
    if (WARM.has(w)) return this.cue('warm', at, 0.5);
    // now and then a beat on a long, stressed word
    if (w.length >= 7 && this.sinceBeat > 6) {
      this.sinceBeat = 0;
      return this.cue('beat', at, 0.45);
    }
  }

  cue(name, at, chance, extra) {
    if (Math.random() > chance) return;
    this.queue.push({ at, name, ...extra });
    if (this.queue.length > (this.cap || 6)) this.queue.shift();
  }

  // Starts the cues that are due. start(name, opts) begins a gesture; armsBusy() says if his arms are in use.
  update(t, start, armsBusy, talking) {
    // nothing said for a while: forget stale cues (an interruption, or text that never got voiced)
    if (!talking && t - this.heardAt > 2.5) {
      this.queue.length = 0;
      this.buf = '';
      return;
    }
    for (let i = 0; i < this.queue.length; i++) {
      const c = this.queue[i];
      if (c.at > t) continue;
      this.queue.splice(i--, 1);
      if (t - c.at > 1.5) continue; // too late to look natural
      const cool = COOLDOWN[c.name] || 3;
      if (t - (this.last[c.name] ?? -99) < cool) {
        // further counting points extend the gesture already running
        if (c.name === 'count') start('count', { n: c.n, extend: true });
        continue;
      }
      if (t - this.lastAny < 0.9 && c.name !== 'count' && c.name !== 'laugh') continue; // one idea at a time
      const arms = ARM_GESTURES.has(c.name) && !armsBusy() && t - this.lastArm > 2.2;
      if (c.name === 'self' && !arms) continue;
      if (c.name === 'count' && !arms) continue;
      this.last[c.name] = t;
      this.lastAny = t;
      if (arms) this.lastArm = t;
      start(c.name, { side: Math.random() < 0.5 ? -1 : 1, arms, len: LEN[c.name], n: c.n });
    }
  }

  clear() {
    this.queue.length = 0;
    this.buf = '';
  }
}

// ---------------------------------------------------------------------------------------------- listening
// Words in what she says that carry a feeling. Short, everyday words; a "not" or "never" just before one
// cancels it ("not bad" is not sad).
const SAD = new Set('sad awful terrible horrible rough exhausted tired stressed stressful upset cried crying cry lonely miss missed sick ill hurt hurts hurting pain worried worry worrying anxious scared afraid died funeral worst hate ugh sucks failed fired overwhelmed angry annoyed frustrated disappointed heartbroken grief nightmare'.split(' '));
const GOOD = new Set('great amazing awesome wonderful fantastic brilliant excited exciting happy yay finally won promoted promotion engaged perfect best fun beautiful delicious proud lovely incredible celebrate celebrating hooray'.split(' '));
const NEG = new Set(['not', "isn't", "wasn't", "aren't", "don't", "didn't", 'never', 'no', 'hardly']);
const ASK = new Set(['what', 'how', 'why', 'when', 'where', 'who', 'which', 'do', 'does', 'did', 'can', 'could', 'would', 'will', 'are', 'is', 'should', 'have']);
const NEWS = [['guess', 'what'], ['no', 'way'], ['oh', 'my'], ['you', "won't"], ['believe', 'it'], ['omg']];
const L_COOL = { mm: 2.2, perk: 4, chuckle: 3, wow: 4, lean: 5 };
const L_LEN = { mm: 1.1, perk: 1.3, chuckle: 1.4, wow: 1.3, lean: 1.8 };

export class ListenActor {
  constructor() {
    this.buf = '';
    this.queue = [];
    this.last = {};
    this.lastAny = -10;
    this.words = 0;
    this.prev = '';
    this.heardAt = -10;
    this.f = 0; // the feeling of what she is saying, -1 (sad) .. 1 (happy), as of fAt
    this.fAt = -99;
    this.names = new Set(['ignacious', 'iggy', 'iggie', 'pennyworth', 'teddy']);
    // her voice: speaking now, since when, how long she has spoken since the last nod
    this.loud = false;
    this.loudSince = 0;
    this.lastLoud = -10;
    this.spoke = 0;
    this.lastNod = -10;
    this.gap = 3;
  }

  // Words that are his name (from Settings), besides the usual nicknames.
  setNames(list) {
    for (const w of list || []) if (w && w.length > 2) this.names.add(String(w).toLowerCase());
  }

  // A piece of her transcript as it streams in (whole words only, like SpeechActor).
  feed(text, t) {
    if (!text) return;
    this.heardAt = t;
    this.buf += text;
    const cut = Math.max(this.buf.lastIndexOf(' '), this.buf.lastIndexOf('\n'), ...'?!.,;:'.split('').map((c) => this.buf.lastIndexOf(c)));
    if (cut < 0) {
      if (this.buf.length > 60) this.buf = '';
      return;
    }
    const done = this.buf.slice(0, cut + 1);
    this.buf = this.buf.slice(cut + 1);
    for (const m of done.matchAll(WORD)) this.token(m[0], t);
  }

  token(raw, t) {
    const w = raw.toLowerCase().replace(/[’]/g, "'");
    const p = this.prev;
    this.prev = w;
    if (w === '?') return this.cue('lean', t + 0.2, 0.5);
    if (w === '.' || w === '!' || w === ';') {
      this.words = 0;
      return;
    }
    if (w === ',' || w === ':') return;
    this.words++;
    if (LAUGH.test(w)) {
      this.push(0.45, t);
      return this.cue('chuckle', t + 0.15, 0.9);
    }
    if (this.names.has(w)) return this.cue('perk', t + 0.1, 1);
    if (this.words === 1 && ASK.has(w)) this.cue('lean', t + 0.8, 0.35);
    for (const [a, b] of NEWS) if ((b ? p === a && w === b : w === a)) return this.cue('wow', t + 0.15, 0.85);
    if (NEG.has(p)) return;
    if (SAD.has(w)) this.push(-0.55, t);
    else if (GOOD.has(w)) this.push(0.5, t);
  }

  push(d, t) {
    this.f = Math.max(-1, Math.min(1, this.feeling(t) + d));
    this.fAt = t;
  }

  // The feeling now: it fades over about ten seconds after the last word that carried one.
  feeling(t) {
    return this.f * Math.exp(-Math.max(0, t - this.fAt) / 9);
  }

  // Her microphone level (0..1), every frame while they talk. A pause after she has been talking a while
  // brings a small nod, now and then, the way people listen.
  level(lv, t) {
    if (lv > 0.03) {
      if (!this.loud) {
        this.loud = true;
        this.loudSince = t;
      }
      this.lastLoud = t;
    } else if (this.loud && t - this.lastLoud > 0.28) {
      this.loud = false;
      this.spoke += this.lastLoud - this.loudSince;
      if (this.spoke > 1.6 && t - this.lastNod > this.gap) {
        this.spoke = 0;
        this.lastNod = t;
        this.gap = 2.5 + Math.random() * 3.5;
        this.cue('mm', t, 0.75, { n: Math.random() < 0.3 ? 2 : 1 });
      }
    }
  }

  cue(name, at, chance, extra) {
    if (Math.random() > chance) return;
    this.queue.push({ at, name, ...extra });
    if (this.queue.length > 6) this.queue.shift();
  }

  // Starts the cues that are due, while he is listening (not while he talks: then they are dropped).
  update(t, start, listening) {
    if (!listening) {
      this.queue.length = 0;
      if (t - this.heardAt > 3) this.buf = '';
      return;
    }
    for (let i = 0; i < this.queue.length; i++) {
      const c = this.queue[i];
      if (c.at > t) continue;
      this.queue.splice(i--, 1);
      if (t - c.at > 1.5) continue;
      if (t - (this.last[c.name] ?? -99) < L_COOL[c.name]) continue;
      if (t - this.lastAny < 0.8 && c.name !== 'perk') continue;
      this.last[c.name] = t;
      this.lastAny = t;
      const slow = c.name === 'mm' && this.feeling(t) < -0.3; // gentler nods when it is sad
      start(c.name, { len: L_LEN[c.name] * (slow ? 1.4 : 1) + (c.n === 2 ? 0.4 : 0), n: c.n, arms: false, side: Math.random() < 0.5 ? -1 : 1 });
    }
  }

  clear() {
    this.queue.length = 0;
    this.buf = '';
    this.loud = false;
    this.spoke = 0;
  }
}

// How the feeling of what she says shows on his face while he listens (and as he starts to answer):
// f < 0 concern (worried brows, a softer mouth, ears a little down, leaning in), f > 0 delight (a smile that
// reaches his eyes, brows up, ears up). side: which way his head tilts.
export function feelFace(T, f, side) {
  // His brows are mostly under fur, so the feeling is carried by the lids, the mouth, the head and the ears.
  if (f < 0) {
    const k = -f;
    T.browTilt += 0.8 * k;
    T.smile = lerp(T.smile, -0.4, 0.85 * k);
    T.lidTL += 0.24 * k;
    T.lidTR += 0.24 * k;
    T.earL += 0.22 * k;
    T.earR += 0.22 * k;
    T.headRoll += side * 0.11 * k;
    T.headPitch += 0.04 * k;
    T.spinePitch += 0.04 * k;
  } else if (f > 0) {
    T.smile = lerp(T.smile, 1, 0.8 * f);
    T.lidB = Math.max(T.lidB, 0.45 * f);
    T.open = Math.max(T.open, 0.1 * f);
    T.browY += 0.25 * f;
    T.blush = Math.max(T.blush, 0.45 * f);
    T.earFL -= 0.18 * f;
    T.earFR -= 0.18 * f;
    T.headPitch += -0.03 * f;
  }
}

// ------------------------------------------------------------------------------------------------ visemes
// low / mid / high band levels (0..1) -> mouth targets. Each voice is measured against its own running
// average, so the shapes come from changes in the spectrum, not from how loud or bright the voice is overall.
export class Visemes {
  constructor() {
    this.b = [0, 0, 0];
    this.at = -10;
    this.mTilt = 0;
    this.mMid = 0.33;
    this.open = 0;
    this.wide = 1;
    this.round = 0;
    this.smile = 0;
  }
  set(l, m, h, t) {
    this.b[0] = clamp(+l || 0, 0, 1);
    this.b[1] = clamp(+m || 0, 0, 1);
    this.b[2] = clamp(+h || 0, 0, 1);
    this.at = t;
  }
  fresh(t) {
    return t - this.at < 0.25;
  }
  // level: the smoothed loudness (0..1) the jaw already follows
  step(dt, level) {
    const [l, m, h] = this.b;
    const s = l + m + h + 1e-3;
    const tilt = (h - l) / s;
    const mid = m / s;
    if (s > 0.12) {
      const k = 1 - Math.exp(-dt / 1.6);
      this.mTilt += (tilt - this.mTilt) * k;
      this.mMid += (mid - this.mMid) * k;
    }
    const dT = tilt - this.mTilt, dM = mid - this.mMid;
    const voiced = smooth((s - 0.06) / 0.2);
    const ee = smooth(dT * 3.5) * voiced;
    const oo = smooth(-dT * 3.5 - 0.15) * voiced;
    const ah = smooth(dM * 5 + 0.45);
    const tOpen = level * (0.5 + 0.6 * ah) * (1 - 0.4 * ee) * (1 - 0.15 * oo);
    const tWide = 1 + 0.3 * ee - 0.32 * oo;
    const tRound = oo * smooth(level * 5);
    // the jaw opens fast and closes a touch slower (consonants close it, but never with a snap)
    const kOpen = 1 - Math.exp(-dt / (tOpen > this.open ? 0.03 : 0.06));
    const kShape = 1 - Math.exp(-dt / 0.07);
    this.open += (tOpen - this.open) * kOpen;
    this.wide += (tWide - this.wide) * kShape;
    this.round += (tRound - this.round) * kShape;
    this.smile += (0.14 * ee - this.smile) * kShape;
  }
}

// ---------------------------------------------------------------------------------------------- touch play
// Continuous touch: stroking the head, tickling the tummy, holding a paw. Levels rise and fall smoothly.
export class TouchPlay {
  constructor() {
    this.stroke = 0; // 0..1
    this.strokeAt = -10;
    this.strokeDir = 0; // -1..1 where on his head the hand is (screen x)
    this.tickle = 0;
    this.tickleT = 0;
    this.hold = 0;
    this.holdSide = 0; // -1 / 1 while held
    this.holdT = 0;
    this.holdHeart = false;
    this.lastLaughBurst = -10;
  }
  get active() {
    return this.stroke > 0.02 || this.tickle > 0.02 || this.hold > 0.02 || this.holdSide !== 0;
  }
  strokeMove(dir, t) {
    this.strokeAt = t;
    this.strokeDir = lerp(this.strokeDir, clamp(dir, -1, 1), 0.4);
  }
  tickleHit(amount = 0.35) {
    this.tickle = Math.min(1.2, this.tickle + amount);
  }
  holdStart(side) {
    this.holdSide = side;
    this.holdT = 0;
    this.holdHeart = false;
  }
  holdEnd() {
    this.holdSide = 0;
  }

  // Adds the reactions to the targets. Returns 'heart' / 'sparkle' when a small burst is due.
  apply(dt, t, T, S, gazeCam) {
    let burst = null;
    // stroke: up while strokes keep coming, eases off slowly after the last one
    const sTarget = t - this.strokeAt < 0.4 ? 1 : 0;
    this.stroke += (sTarget - this.stroke) * (1 - Math.exp(-dt / (sTarget ? 0.35 : 0.7)));
    const s = smooth(this.stroke);
    if (s > 0.001) {
      T.headRoll += this.strokeDir * 0.16 * s;
      T.headPitch += -0.08 * s;
      T.headYaw += this.strokeDir * 0.05 * s;
      T.spineRoll += this.strokeDir * 0.04 * s;
      T.lidTL = Math.max(T.lidTL, 0.97 * s);
      T.lidTR = Math.max(T.lidTR, 0.97 * s);
      T.lidB = Math.max(T.lidB, 0.6 * s);
      T.gx = lerp(T.gx, 0, s);
      T.gy = lerp(T.gy, 0.35, s);
      T.smile = lerp(T.smile, 0.9, s);
      T.blush = Math.max(T.blush, 0.55 * s);
      T.earFL += 0.35 * s;
      T.earFR += 0.35 * s;
      T.browY += 0.15 * s;
      T.browTilt += 0.2 * s;
    }
    // tickle: builds with every tickle, decays over a second or so; he squirms and laughs
    this.tickle = Math.max(0, this.tickle - dt * 0.75);
    this.tickleT += dt * (4 + 6 * this.tickle);
    const k = smooth(Math.min(1, this.tickle));
    if (k > 0.001) {
      const ph = this.tickleT;
      T.spineRoll += Math.sin(ph * 1.1) * 0.08 * k;
      T.spineYaw += Math.sin(ph * 0.7) * 0.1 * k;
      T.spinePitch += 0.06 * k;
      T.rootX += Math.sin(ph * 1.1) * 0.004 * k;
      T.chestY += Math.abs(Math.sin(ph * 2.2)) * 0.0018 * k;
      T.headPitch += -0.08 * k + Math.sin(ph * 2.2) * 0.02 * k;
      T.headRoll += Math.sin(ph * 0.9) * 0.14 * k;
      for (const sd of ['l', 'r']) arm(T, sd, k * 0.9, { Raise: -0.1, Fwd: 0.8, Elb: 0.15, ElbS: -0.85, Twist: 0.6 });
      T.lLift += Math.max(0, Math.sin(ph * 1.3)) * 0.4 * k;
      T.rLift += Math.max(0, -Math.sin(ph * 1.3)) * 0.4 * k;
      T.lidB = Math.max(T.lidB, 0.8 * k);
      T.lidTL = Math.max(T.lidTL, 0.45 * k);
      T.lidTR = Math.max(T.lidTR, 0.45 * k);
      T.smile = lerp(T.smile, 1, k);
      T.open = Math.max(T.open, (0.22 + 0.16 * Math.abs(Math.sin(ph * 2.6))) * k);
      T.blush = Math.max(T.blush, 0.8 * k);
      T.browY += 0.35 * k;
      if (k > 0.5 && t - this.lastLaughBurst > 1.4) {
        this.lastLaughBurst = t;
        burst = 'sparkle';
      }
    }
    // holding hands: the paw reaches out to hers, a gentle squeeze now and then, a soft happy look
    const hTarget = this.holdSide ? 1 : 0;
    this.hold += (hTarget - this.hold) * (1 - Math.exp(-dt / (hTarget ? 0.35 : 0.55)));
    if (this.holdSide) this.holdT += dt;
    const h = smooth(this.hold);
    if (h > 0.001) {
      const side = this.holdSide || this.lastHoldSide || 1;
      this.lastHoldSide = side;
      const sq = Math.pow(Math.max(0, Math.sin((this.holdT - 0.8) * Math.PI * 2 / 1.8)), 6) * (this.holdT > 0.8 ? 1 : 0);
      arm(T, sideKey(side), h, { Raise: -0.05, Fwd: 0.95, Elb: 0.05, ElbS: -0.15, Twist: 0.6, WrP: 0.2 + sq * 0.3, WrR: 0 });
      T[sideKey(side) + 'Elb'] += sq * 0.12;
      T.spinePitch += 0.045 * h;
      T.spineYaw += side * 0.06 * h;
      T.headRoll += side * 0.1 * h;
      T.lidB = Math.max(T.lidB, (0.45 + 0.2 * sq) * h);
      T.smile = lerp(T.smile, 0.85, h);
      T.blush = Math.max(T.blush, (0.55 + 0.2 * sq) * h);
      T.chestY += sq * 0.0012;
      if (gazeCam) {
        T.gx = lerp(T.gx, gazeCam[0], h);
        T.gy = lerp(T.gy, gazeCam[1], h);
      }
      if (this.holdSide && !this.holdHeart && this.holdT > 1.3) {
        this.holdHeart = true;
        burst = 'heart';
      }
    }
    return burst;
  }
}

