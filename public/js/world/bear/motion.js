// How the bear moves: the mood table (shared with the drawn bear), the pose channels with their spring
// settings, and the choreography of each action and mode.
//
// Each frame the bear builds a set of channel TARGETS (rest pose + mood + mode + idle life + actions + voice),
// then every channel's damped spring chases its target. The springs give weight, overshoot and settle; the
// choreography supplies the acting: anticipation before a move, a clear arc, holds, and overlapping timing
// between body parts (eyes first, then head, then torso; shoulder before elbow before wrist).
import { keys, win, bell, smooth, clamp, lerp, DEG } from './util.js';

export const MOODS = {
  neutral: { smile: 0.35, lidT: 0, lidB: 0.05, browY: 0, browTilt: 0, blush: 0.18, eye: 1, tilt: 0, open: 0, wide: 1 },
  happy: { smile: 0.95, lidT: 0, lidB: 0.38, browY: 0.25, browTilt: -0.1, blush: 0.38, eye: 1, tilt: 4, open: 0.12, wide: 1.1 },
  excited: { smile: 1, lidT: 0, lidB: 0.15, browY: 0.5, browTilt: -0.15, blush: 0.5, eye: 1.1, tilt: -3, open: 0.32, wide: 1.15 },
  love: { smile: 0.85, lidT: 0.05, lidB: 0.55, browY: 0.3, browTilt: 0.25, blush: 0.9, eye: 1, tilt: 9, open: 0.05, wide: 1 },
  curious: { smile: 0.2, lidT: 0, lidB: 0, browY: 0.35, browTilt: 0, browAsym: 0.6, blush: 0.15, eye: 1.07, tilt: -11, open: 0.04, wide: 0.85 },
  thinking: { smile: 0.05, lidT: 0.12, lidB: 0.05, browY: 0.15, browTilt: 0.1, browAsym: 0.5, blush: 0.12, eye: 1, tilt: 7, open: 0.05, wide: 0.7, gaze: [0.65, -0.75] },
  shy: { smile: 0.55, lidT: 0.25, lidB: 0.25, browY: 0.1, browTilt: 0.45, blush: 1, eye: 0.95, tilt: 10, open: 0, wide: 0.85, gaze: [-0.55, 0.6] },
  sad: { smile: -0.65, lidT: 0.32, lidB: 0, browY: -0.1, browTilt: 0.85, blush: 0.1, eye: 0.97, tilt: -5, open: 0, wide: 0.9, gaze: [0, 0.55], ears: 16 },
  surprised: { smile: 0.1, lidT: 0, lidB: 0, browY: 0.85, browTilt: 0, blush: 0.25, eye: 1.18, tilt: 0, open: 0.6, wide: 0.72, ears: -10 },
  sleepy: { smile: 0.2, lidT: 0.68, lidB: 0.1, browY: -0.2, browTilt: 0.3, blush: 0.25, eye: 1, tilt: 12, open: 0, wide: 0.9, ears: 10 },
  proud: { smile: 0.85, lidT: 0.1, lidB: 0.3, browY: 0.3, browTilt: -0.2, blush: 0.35, eye: 1, tilt: -4, open: 0.06, wide: 1.15, nod: -7 },
  silly: { smile: 1, lidT: 0, lidB: 0.2, browY: 0.45, browTilt: 0, browAsym: -0.7, blush: 0.45, eye: 1.05, tilt: 14, open: 0.35, wide: 1.2, wink: 1, tongue: 1 },
  drowsy: { smile: 0.45, lidT: 0.34, lidB: 0.12, browY: -0.05, browTilt: 0.2, blush: 0.2, eye: 0.97, tilt: 7, open: 0, wide: 0.9, ears: 6 },
  focused: { smile: 0.12, lidT: 0.22, lidB: 0.1, browY: -0.15, browTilt: -0.45, blush: 0.12, eye: 1, tilt: 2, open: 0, wide: 0.85 },
};

export const ACTION_LEN = { wave: 1.8, hug: 2.0, nod: 0.9, shake: 0.9, bounce: 1.0, dance: 2.8, spin: 1.1, giggle: 1.3, shrug: 1.3, clap: 1.5, celebrate: 2.2, peek: 1.6, think: 2.6, hammer: 1.0, yawn: 2.2, bow: 2.6, heart: 3.0 };

// name: [rest, stiffness, damping]. Angles in radians, offsets in metres.
// Arms: raise = out to the side, fwd = forward, twist = about the arm, elb = elbow flex forward,
// elbS = elbow bend in the frontal plane (+ out, - in toward the body), wrP / wrR = paw pitch / roll.
export const CHANNELS = {
  rootX: [0, 120, 0.6], rootY: [0, 170, 0.5], rootZ: [0, 120, 0.7],
  rootYaw: [0, 90, 0.72], rootRoll: [0, 90, 0.55], rootPitch: [0, 90, 0.6],
  squash: [1, 340, 0.32],
  spinePitch: [0, 55, 0.62], spineRoll: [0, 55, 0.6], spineYaw: [0, 28, 0.8], chestY: [0, 260, 0.5], shrug: [0, 140, 0.55],
  headPitch: [0, 70, 0.66], headYaw: [0, 60, 0.78], headRoll: [0, 60, 0.62],
  jaw: [0, 520, 0.88],
  lidTL: [0, 260, 0.95], lidTR: [0, 260, 0.95], lidB: [0.05, 150, 0.9],
  browY: [0, 160, 0.7], browTilt: [0, 140, 0.7], browAsym: [0, 140, 0.7],
  smile: [0.35, 120, 0.85], wide: [1, 260, 0.85], open: [0, 320, 0.9], round: [0, 260, 0.85], tongue: [0, 120, 0.8], blush: [0.18, 30, 1], eye: [1, 160, 0.55],
  earL: [0, 150, 0.22], earR: [0, 150, 0.22], earFL: [0, 150, 0.25], earFR: [0, 150, 0.25],
  lRaise: [0.1, 95, 0.6], lFwd: [0.16, 95, 0.6], lTwist: [0, 80, 0.7], lElb: [0.14, 120, 0.58], lElbS: [0, 120, 0.58], lWrP: [0.05, 80, 0.42], lWrR: [0, 80, 0.42],
  rRaise: [0.1, 95, 0.6], rFwd: [0.16, 95, 0.6], rTwist: [0, 80, 0.7], rElb: [0.14, 120, 0.58], rElbS: [0, 120, 0.58], rWrP: [0.05, 80, 0.42], rWrR: [0, 80, 0.42],
  lLift: [0, 110, 0.5], rLift: [0, 110, 0.5], lSplay: [0, 90, 0.6], rSplay: [0, 90, 0.6], lFoot: [0, 120, 0.5], rFoot: [0, 120, 0.5],
  lHike: [0, 400, 0.9], rHike: [0, 400, 0.9], // a leg drawn up at the hip (m), so a swinging foot clears the floor
  spec: [0, 70, 0.62], book: [0, 80, 0.7], pen: [0, 80, 0.7], cap: [0, 60, 0.6], mallet: [0, 140, 0.7],
};

export const REST = Object.fromEntries(Object.entries(CHANNELS).map(([k, v]) => [k, v[0]]));

// Arm pose helper: blend side arm channels toward a pose by weight u.
function arm(T, side, u, pose) {
  for (const k in pose) {
    const key = side + k;
    T[key] = lerp(T[key], pose[k], u);
  }
}

// Each choreography gets p (0..1 through the action), e (seconds since it began), T (targets), S (bear state).
export const CHOREO = {
  wave(p, e, T) {
    const u = keys(p, [[0, 0], [0.08, -0.12], [0.24, 1], [0.8, 1], [0.97, 0]]);
    const up = Math.max(0, u);
    // anticipation: the arm dips and the body draws back before the reach
    T.rRaise += u < 0 ? u * 0.5 : 0;
    arm(T, 'r', up, { Raise: 1.62, Fwd: 0.32, Elb: 0.25, ElbS: 1.2, Twist: -0.3 });
    const w = win(p, 0.24, 0.8, 0.06, 0.1);
    const osc = Math.sin((e - 0.43) * Math.PI * 2 * 2.6);
    T.rElbS += osc * 0.34 * w;
    T.rWrR += -osc * 0.5 * w; // the paw trails the forearm: follow-through on every swing
    T.spineRoll += -0.045 * up;
    T.headRoll += -0.09 * up;
    T.headYaw += 0.05 * up;
    T.smile = Math.max(T.smile, 0.8 * up + T.smile * (1 - up));
    T.lidB = Math.max(T.lidB, 0.25 * up);
    T.browY += 0.25 * up;
  },
  hug(p, e, T) {
    const u = keys(p, [[0, 0], [0.1, -0.15], [0.3, 1], [0.78, 1], [1, 0]]);
    const up = Math.max(0, u);
    const sq = win(p, 0.36, 0.74, 0.12, 0.14);
    for (const s of ['l', 'r']) {
      T[s + 'Raise'] += u < 0 ? -u * 0.4 : 0; // open wide first
      arm(T, s, up, { Raise: 0.12, Fwd: 1.2, Elb: 0.35, ElbS: -1.0, Twist: 0.2 });
      T[s + 'ElbS'] -= 0.28 * sq;
      T[s + 'Raise'] -= 0.12 * sq;
    }
    T.spinePitch += 0.12 * up;
    T.squash -= 0.035 * sq;
    T.headRoll += -0.14 * up;
    T.headPitch += 0.08 * up;
    T.lidB = Math.max(T.lidB, 0.7 * sq + 0.3 * up);
    T.smile = 1;
    T.blush = Math.max(T.blush, 0.85 * up);
  },
  nod(p, e, T) {
    T.headPitch += keys(p, [[0, 0], [0.12, -0.07], [0.3, 0.24], [0.48, -0.03], [0.66, 0.17], [0.86, 0], [1, 0]]);
    T.spinePitch += keys(p, [[0, 0], [0.35, 0.04], [0.7, 0.03], [1, 0]]);
    T.smile = Math.max(T.smile, 0.55);
    T.browY += 0.15 * bell(p);
  },
  shake(p, e, T) {
    const env = bell(p);
    T.headYaw += Math.sin(p * Math.PI * 6) * 0.34 * env;
    T.headRoll += Math.sin(p * Math.PI * 6 + 0.6) * 0.05 * env;
    T.spineYaw += -Math.sin(p * Math.PI * 6 - 0.8) * 0.04 * env;
    T.smile = Math.min(T.smile, 0.25);
    T.browTilt += 0.3 * env;
  },
  bounce(p, e, T) {
    T.rootY += keys(p, [[0, 0], [0.14, -0.005], [0.34, 0.04], [0.52, 0], [0.6, -0.003], [0.74, 0.013], [0.88, 0], [1, 0]]);
    T.squash = keys(p, [[0, 1], [0.13, 0.9], [0.22, 1.1], [0.36, 1.02], [0.48, 0.98], [0.53, 0.88], [0.62, 1.05], [0.74, 1], [0.86, 0.95], [1, 1]]);
    const air = smooth((T.rootY - 0.004) / 0.03);
    T.lRaise += 0.55 * air;
    T.rRaise += 0.55 * air;
    T.lLift += 0.35 * air;
    T.rLift += 0.35 * air;
    T.smile = Math.max(T.smile, 0.9);
    T.eye = Math.max(T.eye, 1.06);
    T.browY += 0.4 * bell(p);
  },
  dance(p, e, T) {
    const env = win(p, 0, 1, 0.08, 0.14);
    const b = Math.sin(p * Math.PI * 6);
    const hop = Math.abs(Math.sin(p * Math.PI * 6));
    T.rootX += b * 0.011 * env;
    T.rootRoll += -b * 0.09 * env;
    T.rootY += hop * 0.01 * env;
    T.squash += (hop - 0.5) * 0.04 * env;
    T.spineRoll += b * 0.06 * env;
    T.headRoll += -b * 0.16 * env;
    T.headYaw += Math.sin(p * Math.PI * 3) * 0.12 * env;
    arm(T, 'r', env, { Raise: 1.25 - b * 0.45, Fwd: 0.35, Elb: 0.2, ElbS: 0.95 + b * 0.2 });
    arm(T, 'l', env, { Raise: 1.25 + b * 0.45, Fwd: 0.35, Elb: 0.2, ElbS: 0.95 - b * 0.2 });
    T.rWrR += b * 0.4 * env;
    T.lWrR += -b * 0.4 * env;
    T.lLift += Math.max(0, b) * 0.4 * env;
    T.rLift += Math.max(0, -b) * 0.4 * env;
    T.smile = 1;
    T.lidB = Math.max(T.lidB, 0.35);
    T.open = Math.max(T.open, 0.12 * env);
  },
  spin(p, e, T, S) {
    T.rootYaw = keys(p, [[0, 0], [0.16, -0.38], [0.74, Math.PI * 2 + 0.14], [0.88, Math.PI * 2 - 0.04], [1, Math.PI * 2]]);
    S.spinning = true;
    const air = bell((p - 0.16) / 0.6);
    T.rootY += air * 0.026;
    T.squash += keys(p, [[0, 0], [0.14, -0.08], [0.24, 0.05], [0.76, 0], [0.84, -0.08], [1, 0]]);
    T.lRaise += 0.95 * air;
    T.rRaise += 0.95 * air;
    T.lLift += 0.25 * air;
    T.rLift += 0.25 * air;
    T.smile = 1;
    T.lidB = Math.max(T.lidB, 0.3 * air);
  },
  giggle(p, e, T) {
    const u = keys(p, [[0, 0], [0.18, 1], [0.82, 1], [1, 0]]);
    arm(T, 'r', u, { Raise: -0.2, Fwd: 1.4, Elb: 0.55, ElbS: -0.5, Twist: 0.5, WrP: 0.7 });
    const shake = Math.sin(e * Math.PI * 2 * 7.5) * u;
    T.chestY += shake * 0.0016;
    T.spineRoll += Math.sin(e * Math.PI * 2 * 3.2) * 0.025 * u;
    T.spinePitch += 0.05 * u;
    T.headRoll += -0.14 * u;
    T.headPitch += 0.06 * u + shake * 0.015;
    T.lidB = Math.max(T.lidB, 0.65 * u);
    T.smile = 1;
    T.open = Math.max(T.open, (0.12 + 0.1 * Math.abs(shake)) * u);
    T.blush = Math.max(T.blush, 0.65);
  },
  shrug(p, e, T) {
    const u = keys(p, [[0, 0], [0.1, -0.12], [0.3, 1], [0.7, 1], [1, 0]]);
    const up = Math.max(0, u);
    T.shrug += 0.0065 * up - 0.002 * Math.max(0, -u);
    // palms up and out; the elbow stays gentle so sleeves can follow it (a sharp sideways bend folded the arm into itself)
    for (const s of ['l', 'r']) arm(T, s, up, { Raise: 0.5, Fwd: 0.5, Elb: 0.62, ElbS: 0.3, WrP: -0.75, Twist: -0.28 });
    T.headRoll += 0.15 * up;
    T.headPitch += -0.04 * up;
    T.browY += 0.6 * up;
    T.browAsym += 0.25 * up;
    T.smile = lerp(T.smile, 0.15, up);
    T.wide = lerp(T.wide, 0.8, up);
  },
  clap(p, e, T, S) {
    const u = keys(p, [[0, 0], [0.18, 1], [0.86, 1], [1, 0]]);
    const ph = clamp((p - 0.2) / 0.62, 0, 1);
    const c = ph > 0 && ph < 1 ? Math.abs(Math.sin(ph * Math.PI * 5)) : 1;
    for (const s of ['l', 'r']) {
      arm(T, s, u, { Raise: -0.02, Fwd: 1.02, Elb: 0.55, ElbS: -0.98 + c * 0.42, Twist: 0.25 });
    }
    // a little squash on each clap
    T.squash -= (1 - c) * 0.025 * u;
    T.headPitch += (1 - c) * 0.03 * u;
    T.smile = 1;
    T.lidB = Math.max(T.lidB, 0.35 * u);
    T.browY += 0.3 * u;
    if (u > 0.9 && c < 0.08 && !S.clapHit) {
      S.clapHit = true;
      S.onImpact?.('clap');
    } else if (c > 0.3) S.clapHit = false;
  },
  celebrate(p, e, T) {
    const u = keys(p, [[0, 0], [0.08, -0.15], [0.22, 1], [0.84, 1], [1, 0]]);
    const up = Math.max(0, u);
    T.squash += u < 0 ? u * 0.4 : 0;
    for (const s of ['l', 'r']) arm(T, s, up, { Raise: 2.05, Fwd: 0.1, Elb: 0.1, ElbS: -0.4, Twist: -0.2 });
    const hop = Math.abs(Math.sin(clamp((p - 0.18) / 0.7, 0, 1) * Math.PI * 3)) * (1 - p) * up;
    T.rootY += hop * 0.032;
    T.squash += (hop > 0.05 ? 0.03 : -0.04) * up;
    T.lWrR += Math.sin(e * 14) * 0.3 * up;
    T.rWrR += -Math.sin(e * 14) * 0.3 * up;
    T.headPitch += -0.12 * up;
    T.smile = 1;
    T.open = Math.max(T.open, 0.35 * up);
    T.eye = Math.max(T.eye, 1.08);
    T.browY = Math.max(T.browY, 0.6);
  },
  peek(p, e, T) {
    const u = keys(p, [[0, 0], [0.25, 1], [0.75, 1], [1, 0]]);
    T.rootX += 0.012 * u;
    T.rootRoll += -0.06 * u;
    T.spineRoll += -0.13 * u;
    T.headRoll += 0.22 * u;
    T.headYaw += -0.22 * u;
    arm(T, 'l', u, { Raise: 0.25, Fwd: 0.7, Elb: 0.9, ElbS: -0.2 });
    T.gx = -0.9 * u + T.gx * (1 - u);
    T.gy = 0.1 * u + T.gy * (1 - u);
    T.eye = Math.max(T.eye, 1.06);
    T.browY += 0.35 * u;
  },
  think(p, e, T) {
    const u = keys(p, [[0, 0], [0.2, 1], [0.86, 1], [1, 0]]);
    arm(T, 'r', u, { Raise: -0.2, Fwd: 1.45, Elb: 0.5, ElbS: -0.45, Twist: 0.5, WrP: 0.6 });
    arm(T, 'l', u, { Raise: -0.1, Fwd: 0.75, Elb: 0.3, ElbS: -0.7, Twist: 0.5 });
    T.rWrP += Math.sin(e * Math.PI * 2 * 1.4) * 0.09 * win(p, 0.3, 0.8);
    T.gx = lerp(T.gx, 0.6, u);
    T.gy = lerp(T.gy, -0.7, u);
    T.headRoll += -0.12 * u;
    T.headPitch += -0.1 * u;
    T.browAsym = lerp(T.browAsym, 0.5, u);
    T.smile = lerp(T.smile, 0.05, u);
    T.wide = lerp(T.wide, 0.7, u);
  },
  hammer(p, e, T, S) {
    T.mallet = Math.max(T.mallet, win(p, 0, 1, 0.08, 0.1));
    const lift = keys(p, [[0, 0], [0.14, 1], [0.27, 0], [0.4, 1], [0.53, 0], [0.66, 1], [0.79, 0], [1, 0]]);
    const u = win(p, 0, 1, 0.1, 0.15);
    arm(T, 'r', u, { Raise: 0.1, Fwd: 0.55 + lift * 0.85, Elb: 0.5 + lift * 1.0, ElbS: -0.35, WrP: -0.3 + lift * 0.5 });
    T.spinePitch += 0.06 * u - lift * 0.03;
    T.headPitch += 0.12 * u;
    T.gx = lerp(T.gx, 0.25, u);
    T.gy = lerp(T.gy, 0.75, u);
    T.smile = lerp(T.smile, 0.3, u);
    T.browTilt += -0.3 * u;
    for (const hit of [0.27, 0.53, 0.79]) {
      const k = Math.exp(-(((p - hit) / 0.03) ** 2));
      T.squash -= k * 0.03;
      if (p > hit && S.lastHit < hit) {
        S.lastHit = hit;
        S.onImpact?.('hammer');
      }
    }
  },
  // A theatrical seated bow: the right paw comes to his chest, the left sweeps out, and he bends from the
  // waist with his eyes closed; a held beat at the bottom, then up with a smile.
  bow(p, e, T) {
    const paw = keys(p, [[0, 0], [0.16, 1], [0.84, 1], [1, 0]]);
    arm(T, 'r', paw, { Raise: 0.32, Fwd: 0.95, Elb: 1.25, ElbS: -1.05, Twist: 0.35, WrP: 0.25 });
    const sweep = keys(p, [[0, 0], [0.12, -0.1], [0.3, 1], [0.78, 1], [1, 0]]);
    arm(T, 'l', Math.max(0, sweep), { Raise: 1.05, Fwd: 0.45, Elb: 0.2, ElbS: 0.55, Twist: -0.4, WrP: -0.35 });
    const down = keys(p, [[0, 0], [0.18, -0.06], [0.42, 1], [0.66, 1], [0.86, 0], [1, 0]]);
    T.spinePitch += 0.34 * down;
    T.headPitch += 0.2 * down;
    T.rootPitch += 0.06 * down;
    T.lidTL = Math.max(T.lidTL, 0.85 * Math.max(0, down));
    T.lidTR = Math.max(T.lidTR, 0.85 * Math.max(0, down));
    T.smile = Math.max(T.smile, 0.7);
    T.browY += 0.2 * paw;
    T.earFL -= 0.25 * Math.max(0, down);
    T.earFR -= 0.25 * Math.max(0, down);
  },
  // A paw on his heart: both paws come to his chest, his head tilts, his eyes close softly, he blushes.
  heart(p, e, T) {
    const u = keys(p, [[0, 0], [0.2, 1], [0.82, 1], [1, 0]]);
    arm(T, 'l', u, { Raise: 0.28, Fwd: 0.9, Elb: 1.3, ElbS: -1.1, Twist: 0.3, WrP: 0.2 });
    arm(T, 'r', keys(p, [[0, 0], [0.08, 0], [0.3, 1], [0.8, 1], [1, 0]]), { Raise: 0.26, Fwd: 0.95, Elb: 1.25, ElbS: -0.95, Twist: 0.3, WrP: 0.25 });
    const soft = win(p, 0.25, 0.8, 0.12, 0.16);
    T.headRoll += 0.16 * u;
    T.headPitch += 0.06 * u;
    T.spinePitch += -0.04 * u;
    T.chestY += 0.003 * Math.sin(e * 2.4) * soft; // a slow breath in
    T.lidTL = Math.max(T.lidTL, 0.7 * soft);
    T.lidTR = Math.max(T.lidTR, 0.7 * soft);
    T.lidB = Math.max(T.lidB, 0.5 * soft);
    T.smile = Math.max(T.smile, 0.9 * u);
    T.blush = Math.max(T.blush, 0.95 * u);
  },
  yawn(p, e, T) {
    const u = keys(p, [[0, 0], [0.3, 1], [0.72, 1], [1, 0]]);
    for (const s of ['l', 'r']) arm(T, s, u, { Raise: 1.95, Fwd: 0.25, Elb: 0.22, ElbS: -0.38, WrP: -0.3 });
    T.spinePitch += -0.1 * u;
    T.chestY += 0.002 * u;
    T.headPitch += -0.3 * u;
    T.headRoll += 0.06 * u;
    T.open = Math.max(T.open, keys(p, [[0, 0], [0.18, 0.3], [0.42, 1], [0.7, 0.85], [0.86, 0], [1, 0]]));
    T.wide = lerp(T.wide, 0.78, u);
    T.lidTL = Math.max(T.lidTL, 0.9 * u);
    T.lidTR = Math.max(T.lidTR, 0.9 * u);
    T.browY += -0.3 * u;
    T.browTilt += 0.3 * u;
    T.earFL += 0.35 * u;
    T.earFR += 0.35 * u;
    // the shake-off at the end
    const sh = win(p, 0.76, 0.98, 0.04, 0.08);
    T.headYaw += Math.sin(e * 22) * 0.08 * sh;
  },
};

// Sustained poses for modes (layered under actions).
export function modePose(mode, t, T, S) {
  if (mode === 'listening' || S.listening) {
    const mic = S.herMic || 0;
    const base = mode === 'listening' ? 1 : clamp(mic * 2, 0, 1);
    T.earFL -= 0.18 * base + 0.1 * mic;
    T.earFR -= 0.18 * base + 0.1 * mic;
    T.earL -= 0.05 * mic;
    T.earR -= 0.05 * mic;
    T.spinePitch += 0.05 * base + 0.02 * mic;
    T.headRoll += (5 * base + 3.5 * mic) * DEG;
    T.headPitch += 0.03 * base + (S.listenNod || 0);
    T.eye = Math.max(T.eye, 1.04 + 0.03 * mic);
    T.browY += 0.2 * base + 0.1 * mic;
  } else if (mode === 'thinking') {
    arm(T, 'r', 1, { Raise: -0.2, Fwd: 1.42, Elb: 0.5, ElbS: -0.45, Twist: 0.5, WrP: 0.6 });
    arm(T, 'l', 0.8, { Raise: -0.1, Fwd: 0.75, Elb: 0.3, ElbS: -0.7, Twist: 0.5 });
    T.rWrP += Math.sin(t * Math.PI * 2 * 0.7) * 0.05;
    T.headRoll += -0.1;
    T.headPitch += -0.06;
  } else if (mode === 'building') {
    T.spec = 1;
    T.book = 1;
    T.pen = 1;
    // a pause every few seconds to read it back, pen to the chin
    const cyc = (t % 6.5) / 6.5;
    const pause = win(cyc, 0.72, 0.98, 0.06, 0.08);
    const write = 1 - pause;
    arm(T, 'l', 1, { Raise: -0.12, Fwd: 0.82, Elb: 0.25, ElbS: -0.62, WrP: -0.25, Twist: 0.55 });
    // writing: small loops while the paw travels along the line being written (bear3d's ink, when it is known)
    const ln = S.inkAlong ?? (t * 0.4) % 1;
    const sx = Math.sin(t * 11) * 0.02 + Math.sin(t * 3.3) * 0.02 + ln * 0.2 - 0.1;
    arm(T, 'r', 1, { Raise: -0.12 + sx * write, Fwd: 0.86 + Math.cos(t * 11) * 0.03 * write + pause * 0.55, Elb: 0.25 + pause * 0.35, ElbS: -0.6 + sx * 0.5 * write, Twist: 0.55, WrP: 0.3 });
    T.headPitch += 0.22 * write + 0.02;
    T.headRoll += -0.05 + Math.sin(t * 0.8) * 0.03;
    T.spinePitch += 0.05 * write;
    if (!S.looking) {
      T.gx = lerp(-0.2 + sx * 0.6, 0.35, pause);
      T.gy = lerp(0.85, -0.2, pause);
    }
  } else if (mode === 'sleepy') {
    T.cap = 1;
    // nodding off: the head sinks slowly, then lifts with a small start
    const c = (t % 9) / 9;
    const sink = c < 0.85 ? smooth(c / 0.85) : 1 - smooth((c - 0.85) / 0.06);
    T.headPitch += 0.12 + sink * 0.24;
    T.headRoll += 0.1 + sink * 0.08;
    T.spinePitch += 0.04 + sink * 0.04;
    arm(T, 'r', 0.8, { Raise: 0.04, Fwd: 0.1, Elb: 0.1 });
    arm(T, 'l', 0.8, { Raise: 0.04, Fwd: 0.1, Elb: 0.1 });
    T.earL += 0.12;
    T.earR += 0.12;
  }
}

// How long (in action time 0..1) before the action ends that the next one may blend in.
export const ACTION_PRIORITY = { celebrate: 2, hug: 2, dance: 2, spin: 2, yawn: 1 };
