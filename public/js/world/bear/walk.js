// He gets up now and then and goes to the things she gave his room: sits in the armchair, rocks in the rocking
// chair, curls up on the floor cushion or in the cat bed, naps in the little bed, sits at the writing desk,
// dances by the gramophone (the record turns), gives the globe a spin, paints at the easel, browses the
// bookcase, sniffs the plants, rummages in the toy chest, stands at the window, or just potters about. Then he
// toddles back to his spot on the rug and sits down again. Anything she does (a word, a touch, a new mode)
// sends him home at once: he gets down and walks back while he listens and talks.
//
// The bear's whole group moves through the room (everything else he does is in bear space, so it all comes
// along); his short legs swing down from sitting to stand and toddle. The camera follows him (world.js) and the
// soft shadow under him goes with him (room/shade.js uBear).
import * as THREE from '../../../vendor/three/three.module.js';
import { clamp, lerp, smooth, bell, rnd, noise1 } from './util.js';
import { L } from '../room/layout.js';
import { CHANNELS } from './motion.js';

const PI = Math.PI;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// standing: legs straight down, feet flat, his seat 5 cm off the floor
// standing up straight: legs straight down under his hips (drawn in from the sitting splay), soles flat on the
// floor, arms hanging at his sides
const STAND = { lift: -1.47, foot: 0, splay: -0.25, y: 0.0655, fwd: -0.3, raise: 0.12, elb: 0.2 };
const SPEED = 0.17; // m/s
const HOME_SPEED = 0.26; // a little quicker when she wants him
const TURN = 2.6; // rad/s
// the stride: his leg swings like a pendulum this long (hip to where the round of his foot meets the floor, m;
// measured from the mesh), and the share of each stride a foot is on the floor (as ours)
const LEG = 0.08;
const HIKE = 0.007; // how far a swinging leg is drawn up at the hip (m)
const FOOT_X = 0.058; // a foot's sole from his middle
const DUTY = 0.6;
// while he steps, these springs follow their targets closely (a planted foot must not slide); arms, spine and head
// keep their own softer springs, so they swing and settle a beat behind
const GAIT_KEYS = ['lLift', 'rLift', 'lFoot', 'rFoot', 'lHike', 'rHike', 'rootY', 'rootRoll', 'rootX', 'rootYaw'];
const GAIT_K = 1600;

// how long he stays, in seconds
const STAY = { sit: [25, 70], lie: [70, 160], dance: [16, 30], spin: [12, 22], paint: [22, 45], browse: [14, 28], water: [10, 18], play: [12, 22], look: [8, 14], window: [18, 40], stroll: [5, 10] };
// the ones that keep moving the whole time (full frame rate)
const LIVELY = { dance: 1, spin: 1, paint: 1, play: 1, stroll: 1 };
// what he was doing, for situation.js (server) and the bear's own words
const DOING_ID = (s) => (s.kind === 'window' ? 'visit-window' : s.kind === 'stroll' ? 'visit-stroll' : `visit-${s.id}`);

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

function arm(T, side, u, pose) {
  for (const k in pose) {
    const key = side + k;
    T[key] = lerp(T[key], pose[k], u);
  }
}

// One leg at p (0..1) through its stride, A half the angle it sweeps: a = the hip (+ forward), foot = the foot's bend
// on the leg (+ toes up), hike = drawn up at the hip, down = on the floor. While it is down the leg pivots over the
// planted foot (sin a falls evenly, so the foot keeps still as he passes over it); the sole meets the floor heel
// first, lies flat, then rolls onto the toes. Lifted, it is drawn up a little as it swings through (his legs are
// too short and round to bend at a knee) and reaches forward, toes up, for the next step.
function stride(p, A) {
  if (p < DUTY) {
    const s = p / DUTY;
    const a = Math.asin(Math.sin(A) * (1 - 2 * s));
    const sole = 0.5 * A * (1 - smooth(s / 0.22)) - 0.5 * A * smooth((s - 0.65) / 0.35); // + toes up, to the floor
    return { a, foot: sole - a, hike: 0, down: true };
  }
  const u = (p - DUTY) / (1 - DUTY);
  const a = -A + 2 * A * smooth(Math.min(1, u / 0.9));
  const sole = -0.5 * A + A * smooth(u);
  return { a, foot: sole - a, hike: HIKE * Math.sin(PI * u), down: false };
}

export class Walker {
  constructor(bear) {
    this.bear = bear;
    this.g = bear.group;
    this.g.rotation.order = 'YXZ';
    this.phase = 'home';
    this.pos = new THREE.Vector3(); // where he is on the floor
    this.yaw = 0;
    this.y = 0; // how high his seat is (up on a chair or the bed)
    this.next = rnd(45, 100);
    this.path = [];
    this.spot = null;
    this.stand = 0; // 0 sitting .. 1 standing
    this.dangle = 0; // legs hanging over the edge of a chair
    this.lie = 0; // lying back in the bed
    this.gait = 0;
    this.cyc = 0; // where his left foot is in its stride (0 it lands .. DUTY it lifts .. 1)
    this.v = 0; // how fast he is going over the floor (m/s)
    this.acc = 0; // and speeding up (+) or slowing (-), smoothed: he leans into it
    this.look = 0; // how far the way ahead is from the way he faces: his head turns there first
    this.idle = { at: 0, side: 1, next: 0 }; // shifting from foot to foot while he stands
    this.act = 0; // the activity's envelope
    this.e = 0; // seconds into the phase
    this.d = {}; // per-visit state
    this.returning = false;
    this.lastDoing = null;
    this.lastEnd = -1e9;
    this.lastRan = 0;
    this.spots = [];
    this.pitch = 0; // the rocking chair rocks him
    this.burst = null;
  }

  get active() {
    return this.phase !== 'home';
  }
  // what he is doing right now (while he is there, not on the way)
  get doing() {
    return this.spot && (this.phase === 'stay' || this.phase === 'mount' || this.phase === 'lie') ? DOING_ID(this.spot) : null;
  }
  // smooth frames while he moves (sitting still in a chair can draw at the calm rate)
  busy() {
    return this.active && !(this.phase === 'stay' && !LIVELY[this.spot?.kind]);
  }
  // how much of the soft floor shadow under him there is (sitting on the rug 1, standing less, none up high)
  floorShadow() {
    return (1 - 0.45 * this.stand) * (1 - clamp(this.y / 0.03, 0, 1));
  }

  room() {
    return this.bear.stage?.items?.find?.((i) => i.kind === 'room');
  }

  // ------------------------------------------------------------------------------------------ choosing
  // the places he could go now: the furniture's spots, the window, or a little potter about
  choose() {
    const room = this.room();
    if (!room || room.stage?.roomVisible === false) return null;
    const spots = room.decor?.useSpots?.(this.spots) || [];
    const obstacles = this.obstacles(room);
    const list = [];
    const h = new Date().getHours();
    for (const s of spots) {
      let w = s.kind === 'look' ? 1 : 3;
      if (s.kind === 'lie') w = h >= 13 && h < 17 ? 5 : h >= 20 || h < 7 ? 3 : 1.5;
      if (this.lastDoing === DOING_ID(s)) w *= 0.15;
      list.push([w, s]);
    }
    // the window: stand in front of it and look out (if nothing stands there)
    const wat = new THREE.Vector3((L.X0 + L.X1) / 2, 0, L.WZ + 0.2);
    if (!obstacles.some((o) => Math.hypot(o.x - wat.x, o.z - wat.z) < o.r + 0.14)) list.push([1.6, { kind: 'window', id: 'window', at: wat, approach: [wat.clone()], face: PI }]);
    // a little potter about on the rug
    const sx = rnd(-0.45, 0.45);
    const sz = rnd(-0.75, -0.3);
    const sp = new THREE.Vector3(sx, 0, sz);
    if (!obstacles.some((o) => Math.hypot(o.x - sx, o.z - sz) < o.r + 0.14)) list.push([spots.length ? 0.8 : 2, { kind: 'stroll', id: 'stroll', at: sp, approach: [sp.clone()], face: rnd(-0.8, 0.8) + PI }]);
    let sum = 0;
    for (const [w] of list) sum += w;
    let r = Math.random() * sum;
    for (const [w, s] of list) if ((r -= w) <= 0) return s;
    return list[0]?.[1] || null;
  }

  // furniture and keepsakes standing on the floor, as circles (x, z, r)
  obstacles(room, skip) {
    const out = [];
    for (const p of Object.values(room.decor?.pieces || {})) {
      if (!p.slot || !p.group.visible || p.group === skip) continue;
      const u = p.group.userData.use;
      out.push({ x: p.group.position.x, z: p.group.position.z, r: u?.r || 0.18 });
    }
    for (const g of room.props?.floorThings?.() || []) out.push({ x: g.position.x, z: g.position.z, r: 0.12 });
    return out;
  }

  // a path from here to there: straight, or round the first thing in the way
  plan(to, skip) {
    const room = this.room();
    const path = [to.clone().setY(0)];
    if (!room) return path;
    const a = this.pos;
    const dx = to.x - a.x;
    const dz = to.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    let best = null;
    for (const o of this.obstacles(room, skip)) {
      // closest point of the segment to the obstacle
      const k = clamp(((o.x - a.x) * dx + (o.z - a.z) * dz) / (len * len), 0, 1);
      const cx = a.x + dx * k;
      const cz = a.z + dz * k;
      const dist = Math.hypot(o.x - cx, o.z - cz);
      const clear = o.r + 0.13;
      if (dist < clear && k > 0.05 && k < 0.95 && (!best || k < best.k)) best = { o, k, cx, cz, dist, clear };
    }
    if (best) {
      // step round it on the side the line already passes
      let nx = best.cx - best.o.x;
      let nz = best.cz - best.o.z;
      const nl = Math.hypot(nx, nz);
      if (nl < 1e-3) {
        nx = -dz / len;
        nz = dx / len;
      } else {
        nx /= nl;
        nz /= nl;
      }
      path.unshift(new THREE.Vector3(best.o.x + nx * (best.clear + 0.04), 0, best.o.z + nz * (best.clear + 0.04)));
    }
    return path;
  }

  // ------------------------------------------------------------------------------------------ phases
  begin(t) {
    const s = this.choose();
    this.next = t + rnd(70, 160);
    if (!s) return;
    this.spot = s;
    this.d = { side: Math.random() < 0.5 ? -1 : 1 };
    this.len = rnd(...STAY[s.kind]);
    // the approach point nearest to him
    let ap = s.approach[0];
    for (const a of s.approach) if (a.distanceToSquared(this.pos) < ap.distanceToSquared(this.pos)) ap = a;
    this.ap = ap;
    this.returning = false;
    this.go('rise');
  }

  // (s0: where a move starts from, so one cut short part-way carries on smoothly from there)
  go(phase) {
    this.phase = phase;
    this.e = 0;
    this.landed = false;
    this.s0 = { stand: this.stand, lie: this.lie, y: this.y, x: this.pos.x, z: this.pos.z, dangle: this.dangle };
  }

  // Anything she does: back to his spot (he gets down first if he is up on something).
  goHome() {
    if (this.phase === 'home' || this.returning) return;
    this.returning = true;
    this.endVisit();
    if (this.phase === 'rise') return this.go('sitdown');
    if (this.phase === 'mount' || this.phase === 'lie' || (this.phase === 'stay' && this.y > 0.01)) return this.go(this.lie > 0.02 ? 'unlie' : 'dismount');
    this.walkHome();
  }

  walkHome() {
    this.returning = true;
    this.path = this.plan(_v.set(0, 0, 0), this.spot?.piece?.group);
    this.after = 'faceHome';
    this.go('walk');
  }

  endVisit() {
    if (this.spot && (this.phase === 'stay' || this.phase === 'lie')) {
      this.lastDoing = DOING_ID(this.spot);
      this.lastEnd = this.bear.time;
      this.lastRan = this.stayed || 0;
    }
    if (this.spot?.piece?.group) this.spot.piece.group.rotation.x = 0;
    this.pitch = 0;
  }

  // Straight home, no walking (an app opened over the room, the room was hidden).
  snapHome() {
    if (this.phase === 'home' && this.pos.lengthSq() < 1e-8) return;
    this.endVisit();
    this.phase = 'home';
    this.returning = false;
    this.pos.set(0, 0, 0);
    this.yaw = 0;
    this.y = 0;
    this.stand = this.dangle = this.lie = this.gait = this.act = 0;
    this.spot = null;
    this.stiffen(0);
    this.write();
  }

  // canStart: he is idle, quiet and not busy with a pastime. mayStay: nothing is asking for him.
  update(dt, t, T, S, canStart, mayStay) {
    this.burst = null;
    if (this.phase === 'home') {
      if (canStart && t > this.next) this.begin(t);
      if (this.phase === 'home') return false;
    }
    if (!mayStay) this.goHome();
    this.e += dt;
    const e = this.e;
    const s = this.spot;
    const px = this.pos.x;
    const pz = this.pos.z;
    this.look = 0;
    switch (this.phase) {
      case 'rise': {
        // lean forward, paws down on the floor, push up onto his feet; a little wobble as he finds his balance
        const R = 1.15;
        this.stand = lerp(this.s0.stand, 1, smooth((e - 0.3) / (R - 0.3)));
        const push = bell(e / 0.9);
        T.spinePitch += 0.42 * push;
        T.headPitch -= 0.18 * push;
        arm(T, 'l', 0.85 * push, { Fwd: 1.05, Raise: 0.22, Elb: 0.05, WrP: -0.5 });
        arm(T, 'r', 0.85 * push, { Fwd: 1.05, Raise: 0.22, Elb: 0.05, WrP: -0.5 });
        T.squash = lerp(T.squash, 0.95, bell((e - 0.15) / 0.4));
        if (e >= R) {
          this.kick('rootRoll', (Math.random() < 0.5 ? -1 : 1) * 0.45);
          this.kick('spinePitch', -0.5);
          this.path = this.plan(this.ap, s?.piece?.group);
          this.after = 'turnTo';
          this.go('walk');
        }
        break;
      }
      case 'walk': {
        const to = this.path[0];
        if (!to) {
          this.go(this.after);
          break;
        }
        const dx = to.x - this.pos.x;
        const dz = to.z - this.pos.z;
        const dist = Math.hypot(dx, dz);
        const want = Math.atan2(dx, dz);
        const dy = wrap(want - this.yaw);
        this.yaw += clamp(dy, -TURN * dt, TURN * dt);
        const v = this.returning ? HOME_SPEED : SPEED;
        const facing = clamp(1 - Math.abs(dy) / 0.7, 0, 1);
        // easing in at the end (only at the last point: he walks on past a corner)
        const slow = this.path.length > 1 ? 1 : clamp(dist / 0.1, 0.3, 1);
        const sp = v * facing * slow * smooth(e / 0.6);
        // head first round a corner (and a blink with a big turn, as we do)
        const ahead = this.path.length > 1 && dist < 0.12 ? wrap(Math.atan2(this.path[1].x - this.pos.x, this.path[1].z - this.pos.z) - this.yaw) : dy;
        this.look = clamp(ahead, -0.9, 0.9);
        if (Math.abs(dy) > 0.8 && e < 0.1) this.blink();
        if (dist < 0.012 || sp * dt >= dist) {
          this.pos.x = to.x;
          this.pos.z = to.z;
          this.path.shift();
        } else {
          this.pos.x += (dx / dist) * sp * dt;
          this.pos.z += (dz / dist) * sp * dt;
        }
        this.gait = lerp(this.gait, sp > 0.004 || Math.abs(dy) > 0.05 ? 1 : 0, 1 - Math.exp(-dt * 8));
        break;
      }
      case 'turnTo':
      case 'faceHome': {
        // turn on the spot to face the way he will sit there (or toward the thing he came to see)
        const own = s.kind === 'sit' || s.kind === 'lie' || s.kind === 'window' || s.kind === 'stroll';
        // (dancing he faces the room, toward her)
        const target = this.phase === 'faceHome' ? 0 : own ? s.face : s.kind === 'dance' ? Math.atan2(-this.pos.x, 2 - this.pos.z) : this.faceToward(s);
        const dy = wrap(target - this.yaw);
        if (Math.abs(dy) > 0.8 && e < dt * 1.5) this.blink();
        this.look = clamp(dy, -0.9, 0.9);
        // he turns in little steps (the body a moment behind the head)
        this.yaw += clamp(dy, -TURN * dt, TURN * dt) * smooth(e / 0.25);
        this.gait = lerp(this.gait, Math.abs(dy) > 0.03 ? 0.7 : 0, 1 - Math.exp(-dt * 8));
        if (Math.abs(dy) < 0.03 && this.gait < 0.08) {
          if (this.phase === 'faceHome') this.go('sitdown');
          else if (s.kind === 'sit' || s.kind === 'lie') this.go('mount');
          else {
            this.stayed = 0;
            this.go('stay');
          }
        }
        break;
      }
      case 'mount': {
        // a little hop (backwards, or sideways into the bed) up onto it and sit down
        const M = 1.1;
        const u = smooth(e / M);
        this.pos.x = lerp(this.ap.x, s.at.x, u);
        this.pos.z = lerp(this.ap.z, s.at.z, u);
        this.y = lerp(0, s.at.y, u) + (s.at.y * 0.35 + 0.035) * bell(e / M);
        this.stand = 1 - smooth((e - 0.45) / (M - 0.45));
        this.dangle = s.at.y > 0.1 && s.kind === 'sit' ? smooth((e - 0.5) / (M - 0.5)) : 0;
        arm(T, 'l', bell(e / M) * 0.7, { Fwd: 1.2, Raise: 0.5, Elb: 0.2 });
        arm(T, 'r', bell(e / M) * 0.7, { Fwd: 1.2, Raise: 0.5, Elb: 0.2 });
        T.squash = lerp(T.squash, 0.9, bell((e - 0.8) / 0.5));
        if (e >= M) {
          this.stayed = 0;
          this.go(s.kind === 'lie' ? 'lie' : 'stay');
        }
        break;
      }
      case 'lie': {
        this.lie = lerp(this.s0.lie, 1, smooth(e / 1.8));
        if (e >= 1.8) this.go('stay');
        break;
      }
      case 'unlie': {
        this.lie = this.s0.lie * (1 - smooth(e / 1.0));
        if (e >= 1.0) this.go('dismount');
        break;
      }
      case 'stay': {
        this.stayed = (this.stayed || 0) + dt;
        if (this.stayed > this.len && !this.returning) {
          this.endVisit();
          this.returning = true;
          if (this.y > 0.01) this.go(this.lie > 0.02 ? 'unlie' : 'dismount');
          else this.walkHome();
        }
        break;
      }
      case 'dismount': {
        const D = 0.9;
        const u = smooth(e / D);
        const o = this.s0;
        this.pos.x = lerp(o.x, this.ap.x, u);
        this.pos.z = lerp(o.z, this.ap.z, u);
        this.y = lerp(o.y, 0, u) + 0.03 * bell(e / D);
        this.stand = lerp(o.stand, 1, smooth(e / 0.6));
        this.dangle = o.dangle * (1 - smooth(e / 0.4));
        if (e >= D) this.walkHome();
        break;
      }
      case 'sitdown': {
        // paws reach back for the floor, bend, and plop down (a bounce as he lands)
        const SD = 1.05;
        this.stand = this.s0.stand * (1 - smooth((e - 0.15) / 0.75));
        const reach = bell(e / 0.95);
        arm(T, 'l', 0.8 * reach, { Fwd: -0.35, Raise: 0.4, Elb: 0.1, WrP: -0.4 });
        arm(T, 'r', 0.8 * reach, { Fwd: -0.35, Raise: 0.4, Elb: 0.1, WrP: -0.4 });
        T.spinePitch += 0.24 * bell((e - 0.1) / 0.8);
        T.headPitch -= 0.1 * reach;
        T.squash = lerp(T.squash, 0.88, bell((e - 0.82) / 0.32));
        if (e >= 0.86 && !this.landed) {
          this.landed = true;
          this.kick('rootY', 0.18);
          this.kick('spinePitch', 0.9);
        }
        if (e >= SD) {
          this.stiffen(0);
          this.phase = 'home';
          this.returning = false;
          this.spot = null;
          this.pos.set(0, 0, 0);
          this.yaw = 0;
          this.next = Math.max(this.next, this.bear.time + rnd(60, 140));
        }
        break;
      }
    }
    this.yaw = wrap(this.yaw);
    if (this.phase !== 'walk' && this.phase !== 'turnTo' && this.phase !== 'faceHome') this.gait = lerp(this.gait, 0, 1 - Math.exp(-dt * 8));
    // how fast he really went (hops onto chairs are not steps)
    const moved = this.phase === 'walk' && dt > 0 ? Math.hypot(this.pos.x - px, this.pos.z - pz) / dt : 0;
    const a = dt > 0 ? (moved - this.v) / dt : 0;
    this.v = moved;
    this.acc = lerp(this.acc, clamp(a, -3, 3), 1 - Math.exp(-dt / 0.12));
    // the activity there, faded in once he has arrived
    const there = s && (this.phase === 'stay' || this.phase === 'lie') && !this.returning;
    this.act = lerp(this.act, there ? 1 : 0, 1 - Math.exp(-dt * (there ? 1.6 : 5)));
    this.pose(dt, t, T, S);
    this.write();
    return true;
  }

  // A small bear's walk: each foot stays put on the floor while he goes over it (the stride is timed by how far he
  // goes, not by the clock) then swings forward; he rolls over onto the foot he stands on, the swinging side's hip
  // up; his hips turn with the forward leg and his shoulders against them; the arms swing against the legs a beat
  // behind; his head stays level and steady; he leans into speeding up and rocks back as he stops.
  // Walking as we do: each leg swings from the hip, lands heel first, rolls flat while it carries him and pushes
  // off from the toes; the knee bends as the leg swings through and straightens to reach for the next step. He
  // rides up over the standing leg and down between steps, his weight moves from foot to foot, hips and shoulders
  // turn against each other, and the arms swing against the legs. Upright, head steady, eyes ahead.
  toddle(dt, g, T) {
    const v = this.v;
    // half the angle a leg sweeps: longer strides as he goes faster, little ones turning on the spot
    const A = clamp(0.12 + 1.6 * v, 0.14, 0.5);
    const hz = Math.max(1.2, (v * DUTY) / (2 * LEG * Math.sin(A)));
    this.cyc = (this.cyc + dt * hz) % 1;
    const Lg = stride(this.cyc, A);
    const Rg = stride((this.cyc + 0.5) % 1, A);
    // hips turn with the leg going forward (shoulders against them, head steady: below); a planted foot would turn
    // with the hips, so its leg reaches that much the other way
    const twist = 0.07 * (Lg.a - Rg.a) * g;
    const turn = (FOOT_X * Math.sin(twist)) / LEG;
    if (Lg.down) Lg.a = Math.asin(clamp(Math.sin(Lg.a) - turn, -0.95, 0.95));
    if (Rg.down) Rg.a = Math.asin(clamp(Math.sin(Rg.a) + turn, -0.95, 0.95));
    T.lLift += Lg.a * g;
    T.rLift += Rg.a * g;
    T.lFoot += Lg.foot * g;
    T.rFoot += Rg.foot * g;
    T.lHike += Lg.hike * g;
    T.rHike += Rg.hike * g;
    // up over a straight standing leg, down a little where both feet are on the floor (so neither floats)
    let tall = -1;
    for (const L of [Lg, Rg]) if (L.down) tall = Math.max(tall, Math.cos(L.a));
    if (tall > 0) T.rootY -= LEG * (1 - tall) * g;
    // his weight over the standing foot: a small roll about it (so it stays put), the shoulders kept level
    const W = Math.cos(2 * PI * (this.cyc - DUTY / 2));
    const k = clamp(A / 0.3, 0.5, 1.2) * g;
    const roll = 0.025 * W * k;
    T.rootRoll += roll;
    T.rootX -= STAND.y * roll;
    T.rootY += FOOT_X * Math.abs(roll);
    T.spineRoll -= 0.8 * roll;
    T.headRoll -= 0.2 * roll;
    T.rootYaw += twist;
    T.spineYaw -= 2 * twist;
    T.headYaw += twist;
    // arms against the legs, from the shoulder, the elbow bending more as each comes forward
    T.lFwd -= 0.85 * Lg.a * g;
    T.rFwd -= 0.85 * Rg.a * g;
    T.lElb += 0.4 * Math.max(0, -Lg.a) * g;
    T.rElb += 0.4 * Math.max(0, -Rg.a) * g;
    // upright: only a touch forward, more as he sets off, back as he stops
    const lean = clamp(0.02 + 0.12 * v + 0.1 * this.acc, -0.08, 0.1) * g;
    T.spinePitch += lean;
    T.headPitch -= 0.7 * lean;
    // eyes on the way ahead (a glance about, but no looking round over his shoulder while he goes)
    T.gy = lerp(T.gy, 0.15, g * 0.6);
    T.gx = lerp(T.gx, clamp(T.gx, -0.3, 0.3), g);
  }

  // Standing still he is never quite still: his weight drifts from foot to foot (the other knee easy), and now and
  // then he shuffles a foot.
  standAbout(dt, t, T, u) {
    const I = this.idle;
    const drift = noise1(t * 0.13, 7);
    T.rootX -= 0.007 * drift * u;
    T.rootRoll += 0.035 * drift * u;
    T.spineRoll -= 0.015 * drift * u;
    if (t > I.next) {
      I.at = t;
      I.side = drift > 0 ? 1 : -1; // the foot without his weight on it
      I.next = t + rnd(5, 12);
    }
    const sh = bell((t - I.at) / 0.55);
    if (sh > 0) {
      // lift the free foot a touch, set it down a little differently
      const k = sh * u;
      if (I.side > 0) T.rLift += 0.16 * k;
      else T.lLift += 0.16 * k;
      T.rootRoll += 0.03 * -I.side * k;
      T.rootX += 0.005 * I.side * k;
    }
  }

  // while he steps, his leg and hip springs follow closely (see GAIT_KEYS)
  stiffen(g) {
    const ch = this.bear.ch;
    if (!ch) return;
    for (const key of GAIT_KEYS) if (ch[key]) ch[key].k = lerp(CHANNELS[key][1], GAIT_K, clamp(g * 1.5, 0, 1));
  }

  kick(key, dv) {
    this.bear.ch?.[key]?.kick(dv);
  }

  blink() {
    const b = this.bear;
    if (b.time - (b.blinkAt ?? -10) > 0.8) b.blinkAt = b.time;
  }

  // which way to face something he stands in front of (the piece itself, not its spot)
  faceToward(s) {
    const g = s.piece?.group;
    const x = g ? g.position.x : s.at.x;
    const z = g ? g.position.z : s.at.z;
    return Math.atan2(x - this.pos.x, z - this.pos.z);
  }

  // ------------------------------------------------------------------------------------------ the body
  pose(dt, t, T, S) {
    // legs: sitting (forward), dangling over a chair's edge, standing
    const st = this.stand;
    if (this.dangle > 0) {
      T.lLift = lerp(T.lLift, -0.62, this.dangle);
      T.rLift = lerp(T.rLift, -0.62, this.dangle);
      T.lFoot = lerp(T.lFoot, -0.4, this.dangle);
      T.rFoot = lerp(T.rFoot, -0.4, this.dangle);
    }
    if (st > 0) {
      T.lLift = lerp(T.lLift, STAND.lift, st);
      T.rLift = lerp(T.rLift, STAND.lift, st);
      T.lFoot = lerp(T.lFoot, STAND.foot, st);
      T.rFoot = lerp(T.rFoot, STAND.foot, st);
      T.lSplay = lerp(T.lSplay, STAND.splay, st);
      T.rSplay = lerp(T.rSplay, STAND.splay, st);
      T.rootY = lerp(T.rootY, STAND.y, st);
      // arms down by his sides, elbows easy
      arm(T, 'l', st, { Fwd: STAND.fwd, Raise: STAND.raise, Elb: STAND.elb });
      arm(T, 'r', st, { Fwd: STAND.fwd, Raise: STAND.raise, Elb: STAND.elb });
    }
    // the toddle
    const g = this.gait;
    this.stiffen(g);
    if (g > 0.002) this.toddle(dt, g, T);
    // head (and eyes) turn toward where he is going before the body does
    if (this.look) {
      T.headYaw += 0.55 * this.look;
      T.spineYaw += 0.15 * this.look;
      T.gx = clamp(T.gx + 0.45 * this.look, -1, 1);
    }
    // standing about: weight from foot to foot, now and then a shuffle
    if (this.phase === 'stay' && st > 0.6 && g < 0.3 && this.lie < 0.05 && this.spot?.kind !== 'dance') this.standAbout(dt, t, T, st * (1 - g / 0.3));
    // lying back in the bed: legs out along it, arms by his sides, eyes closed after a while
    if (this.lie > 0) {
      const k = this.lie;
      T.rootPitch = lerp(T.rootPitch, -1.36, k);
      T.rootY = lerp(T.rootY, 0.05, k);
      T.lLift = lerp(T.lLift, -1.38, k);
      T.rLift = lerp(T.rLift, -1.38, k);
      T.lFoot = lerp(T.lFoot, -0.6, k);
      T.rFoot = lerp(T.rFoot, -0.6, k);
      arm(T, 'l', k, { Raise: 0.12, Fwd: 0.35, Elb: 0.6, ElbS: -0.3 });
      arm(T, 'r', k, { Raise: 0.12, Fwd: 0.35, Elb: 0.6, ElbS: -0.3 });
      T.headPitch -= 0.15 * k;
    }
    const a = this.act;
    if (a > 0.002 && this.spot) this.doAct(this.spot.kind, a, this.stayed || 0, T, S, this.d, t);
  }

  // what he does once he is there (u envelope, e seconds there, d per-visit state)
  doAct(kind, u, e, T, S, d) {
    const piece = this.spot.piece;
    switch (kind) {
      case 'sit': {
        // settled in: paws in his lap, feet swinging now and then, a contented look
        arm(T, 'l', u * 0.8, { Fwd: 0.55, Raise: 0.05, Elb: 0.7, ElbS: -0.2 });
        arm(T, 'r', u * 0.8, { Fwd: 0.55, Raise: 0.05, Elb: 0.7, ElbS: -0.2 });
        if (this.dangle > 0.5) {
          const kick = Math.max(0, noise1(e * 0.3, 11)) * 1.6;
          T.lLift += 0.22 * Math.sin(e * 4.2) * kick * u;
          T.rLift -= 0.22 * Math.sin(e * 4.2) * kick * u;
        }
        T.smile = lerp(T.smile, 0.62, u);
        T.lidTL = Math.max(T.lidTL, 0.18 * u);
        T.lidTR = Math.max(T.lidTR, 0.18 * u);
        S.breathRate = lerp(S.breathRate || 0.27, 0.22, u);
        // the rocking chair rocks (him with it); the desk: paws on the desk, head down over his work
        if (this.spot.id === 'rocking-chair' && piece) {
          const th = 0.07 * Math.sin(e * 1.7) * u;
          piece.group.rotation.x = th;
          this.pitch = th;
        }
        if (this.spot.id === 'desk') {
          arm(T, 'l', u, { Fwd: 1.25, Raise: 0.1, Elb: 0.75, ElbS: -0.3 });
          arm(T, 'r', u, { Fwd: 1.2 + 0.08 * Math.sin(e * 5), Raise: 0.12, Elb: 0.7 + 0.1 * Math.sin(e * 5 + 1), ElbS: -0.3 });
          T.headPitch += 0.25 * u;
          T.gy = lerp(T.gy, 0.7, u);
          T.smile = lerp(T.smile, 0.3, u);
        }
        break;
      }
      case 'lie': {
        const shut = smooth((e - 3) / 4);
        T.lidTL = Math.max(T.lidTL, shut * u);
        T.lidTR = Math.max(T.lidTR, shut * u);
        T.smile = lerp(T.smile, 0.45, u);
        S.breathRate = lerp(S.breathRate || 0.27, 0.15, u);
        S.noBlink = shut > 0.6;
        d.zT ??= 0;
        if (shut > 0.8 && e - d.zT > 3.6) {
          d.zT = e;
          this.burst = 'z';
        }
        break;
      }
      case 'dance': {
        // the record goes round; he sways and steps to it, paws up
        if (piece) piece.spin = Math.max(piece.spin || 0, 1.2);
        const b = e * PI * 2 * 0.95;
        T.rootRoll += 0.11 * Math.sin(b) * u;
        T.rootYaw += 0.18 * Math.sin(b * 0.5) * u;
        T.rootY += 0.012 * Math.abs(Math.sin(b)) * u;
        T.lLift += 0.25 * Math.max(0, Math.sin(b)) * u;
        T.rLift += 0.25 * Math.max(0, -Math.sin(b)) * u;
        arm(T, 'l', u, { Raise: 0.9 + 0.2 * Math.sin(b), Fwd: 0.6, Elb: 0.6 });
        arm(T, 'r', u, { Raise: 0.9 - 0.2 * Math.sin(b), Fwd: 0.6, Elb: 0.6 });
        T.headRoll += 0.12 * Math.sin(b) * u;
        T.smile = lerp(T.smile, 0.95, u);
        T.lidB = Math.max(T.lidB, 0.3 * u);
        d.nT ??= 0;
        if (e - d.nT > 2.4) {
          d.nT = e;
          this.burst = 'note';
        }
        break;
      }
      case 'spin': {
        // a paw out to give it a spin, then he watches it go round
        const c = e % 7;
        const push = bell((c - 0.6) / 1.2);
        if (piece && c > 1.1 && c < 1.2 && !d.pushed) {
          piece.spin = 4.5;
          d.pushed = true;
        }
        if (c < 1) d.pushed = false;
        arm(T, 'r', u * push, { Fwd: 1.35, Raise: 0.35, Elb: 0.2 });
        T.spinePitch += 0.12 * push * u;
        T.gy = lerp(T.gy, 0.45, u);
        T.gx = lerp(T.gx, 0.25 * Math.sin(e * 3), u * clamp(piece?.spin || 0, 0, 1));
        T.smile = lerp(T.smile, 0.8, u);
        T.browY += 0.3 * u;
        break;
      }
      case 'paint': {
        // dabbing at the canvas, standing back to look, head on one side
        const c = e % 9;
        const dab = c < 6 ? 1 : 1 - bell((c - 6) / 3);
        arm(T, 'r', u * dab, { Fwd: 1.4 + 0.1 * Math.sin(e * 6), Raise: 0.25 + 0.08 * Math.sin(e * 4.3), Elb: 0.45, WrP: 0.3 });
        arm(T, 'l', u, { Fwd: 0.7, Raise: 0.1, Elb: 1.1, ElbS: -0.4 });
        T.headRoll += (0.12 + 0.18 * (1 - dab)) * d.side * u;
        T.spinePitch += 0.06 * dab * u;
        T.gy = lerp(T.gy, 0.1, u);
        T.smile = lerp(T.smile, 0.55, u);
        T.browY += 0.25 * (1 - dab) * u;
        break;
      }
      case 'browse': {
        // head tipped to read the spines, a paw running along the shelf
        T.headRoll += 0.38 * d.side * u;
        T.spinePitch += 0.18 * u;
        T.gy = lerp(T.gy, 0.35 + 0.15 * Math.sin(e * 0.4), u);
        T.gx = lerp(T.gx, 0.4 * Math.sin(e * 0.5), u);
        arm(T, 'r', u, { Fwd: 1.25, Raise: 0.25 + 0.3 * Math.sin(e * 0.5), Elb: 0.3 });
        T.browY += 0.2 * u;
        break;
      }
      case 'water': {
        // leaning in to smell the leaves, a paw stroking them (the plant stirs)
        const c = e % 6;
        const sniff = bell((c - 1) / 2.5);
        T.spinePitch += 0.22 * sniff * u;
        T.headPitch -= 0.15 * sniff * u;
        T.lidTL = Math.max(T.lidTL, 0.8 * sniff * u);
        T.lidTR = Math.max(T.lidTR, 0.8 * sniff * u);
        T.smile = lerp(T.smile, 0.7, u);
        arm(T, 'l', u, { Fwd: 1.3, Raise: 0.4, Elb: 0.35 });
        if (piece && c > 3.5 && c < 3.6 && !d.wig) {
          piece.wigV = (piece.wigV || 0) + 0.8;
          d.wig = true;
        }
        if (c < 3) d.wig = false;
        break;
      }
      case 'play': {
        // bent over the chest, rummaging with both paws, giggling at what he finds
        T.spinePitch += 0.32 * u;
        T.rootY -= 0.012 * u;
        arm(T, 'l', u, { Fwd: 1.35 + 0.2 * Math.sin(e * 5), Raise: 0.25, Elb: 0.4 });
        arm(T, 'r', u, { Fwd: 1.35 + 0.2 * Math.sin(e * 5 + 2), Raise: 0.25, Elb: 0.4 });
        T.gy = lerp(T.gy, 0.8, u);
        T.smile = lerp(T.smile, 0.9, u);
        d.gT ??= 4;
        if (e - d.gT > 5) {
          d.gT = e;
          this.burst = 'sparkle';
        }
        break;
      }
      case 'window': {
        // paws up on the sill, looking out
        arm(T, 'l', u, { Fwd: 1.5, Raise: 0.15, Elb: 0.35 });
        arm(T, 'r', u, { Fwd: 1.5, Raise: 0.15, Elb: 0.35 });
        T.gy = lerp(T.gy, -0.35, u);
        T.gx = lerp(T.gx, 0.3 * Math.sin(e * 0.21), u);
        T.headPitch -= 0.12 * u;
        S.breathRate = lerp(S.breathRate || 0.27, 0.2, u);
        break;
      }
      case 'stroll': {
        // a look round the room, a stretch
        T.gx = lerp(T.gx, 0.8 * Math.sin(e * 0.7), u);
        T.headYaw += 0.4 * Math.sin(e * 0.7) * u;
        const str = bell((e - 2) / 2.5);
        arm(T, 'l', u * str, { Raise: 2.3, Fwd: 0.3, Elb: 0.2 });
        arm(T, 'r', u * str, { Raise: 2.3, Fwd: 0.3, Elb: 0.2 });
        T.squash = lerp(T.squash, 1.06, str * u);
        break;
      }
      default: {
        // having a good look at it: head on one side, a paw reaching out to touch
        T.headRoll += 0.2 * d.side * u;
        T.browY += 0.35 * u;
        T.gy = lerp(T.gy, 0.3, u);
        const touch = bell(((e % 6) - 2) / 2);
        arm(T, 'r', u * touch, { Fwd: 1.3, Raise: 0.3, Elb: 0.3 });
      }
    }
  }

  // his group: where he is, which way he faces, how high his seat is (and the rocking chair's rock)
  write() {
    const g = this.g;
    let x = this.pos.x;
    let z = this.pos.z;
    if (this.pitch) {
      const sy = this.y;
      x += Math.sin(this.yaw) * sy * this.pitch;
      z += Math.cos(this.yaw) * sy * this.pitch;
    }
    g.position.set(x, this.y, z);
    g.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  // where the camera should look (world): him, a little higher when he stands; and how much to show
  focus(out) {
    out.copy(this.g.position);
    out.y += 0.23 + 0.04 * this.stand - 0.12 * this.lie;
    const far = Math.hypot(this.pos.x, this.pos.z);
    return 0.5 + 0.3 * clamp(far / 0.9, 0, 1) + 0.15 * this.lie;
  }
}
