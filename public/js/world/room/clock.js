// A brass carriage clock for the end of the shelf, keeping real time: its seconds hand ticks once a second
// with the little overshoot of a real escapement. The hands are drawn in the dial's shader from three angles,
// so the whole clock is three draw calls and the hands cost nothing to move.
import { THREE, box, merge } from './util.js';

const DIAL_W = 0.04;
const DIAL_H = 0.046;

function dialTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 148;
  const x = c.getContext('2d');
  x.fillStyle = '#efe6d2';
  x.fillRect(0, 0, 128, 148);
  // engraved brass mask round the enamel dial
  const g = x.createLinearGradient(0, 0, 128, 148);
  g.addColorStop(0, '#b8914a');
  g.addColorStop(0.5, '#d8b56a');
  g.addColorStop(1, '#9c7638');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 148);
  const cx = 64;
  const cy = 148 * 0.44;
  const R = 54;
  x.fillStyle = '#f3ecdc';
  x.beginPath();
  x.arc(cx, cy, R, 0, Math.PI * 2);
  x.fill();
  x.strokeStyle = 'rgba(60,40,20,.55)';
  x.lineWidth = 1.2;
  x.beginPath();
  x.arc(cx, cy, R - 3, 0, Math.PI * 2);
  x.stroke();
  x.beginPath();
  x.arc(cx, cy, R - 14, 0, Math.PI * 2);
  x.stroke();
  // minute track
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const r0 = i % 5 ? R - 6 : R - 9;
    x.lineWidth = i % 5 ? 0.8 : 1.6;
    x.beginPath();
    x.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0);
    x.lineTo(cx + Math.sin(a) * (R - 3), cy - Math.cos(a) * (R - 3));
    x.stroke();
  }
  // Roman numerals
  const num = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  x.fillStyle = '#2b2219';
  x.font = 'bold 11px Georgia, serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    x.save();
    x.translate(cx + Math.sin(a) * (R - 21), cy - Math.cos(a) * (R - 21));
    x.rotate(a);
    x.fillText(num[i], 0, 0);
    x.restore();
  }
  // a maker's name under the dial, too small to read
  x.fillStyle = 'rgba(60,40,20,.7)';
  x.fillRect(46, 132, 36, 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function carriageClock(M) {
  const g = new THREE.Group();
  g.name = 'clock';
  const W = 0.05;
  const H = 0.062;
  const D = 0.038;
  // case: plinth, cornice, four columns and a carrying handle
  const brass = [
    box(W + 0.006, 0.007, D + 0.006, 0, 0.0035, 0, { round: 0.0015 }),
    box(W + 0.004, 0.006, D + 0.004, 0, H - 0.003, 0, { round: 0.0015 }),
    box(W * 0.7, 0.004, D * 0.6, 0, H + 0.002, 0, { round: 0.0012 }),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const c = new THREE.CylinderGeometry(0.0026, 0.0026, H - 0.012, 8);
      c.translate(sx * (W / 2 - 0.002), H / 2, sz * (D / 2 - 0.002));
      brass.push(c);
    }
  }
  const handle = new THREE.TorusGeometry(0.015, 0.0015, 6, 20, Math.PI);
  handle.rotateX(-0.25);
  handle.translate(0, H + 0.004, -0.002);
  brass.push(handle);
  const caseM = new THREE.Mesh(merge(brass), M.brass);
  caseM.castShadow = true;
  caseM.userData.smallCaster = true;
  // bevelled glass panels over a dark movement
  const glass = new THREE.Mesh(box(W - 0.003, H - 0.013, D - 0.003, 0, H / 2, 0), M.clockGlass);
  // the dial behind the front glass
  const dialGeo = new THREE.PlaneGeometry(DIAL_W, DIAL_H);
  dialGeo.translate(0, H / 2 + 0.001, D / 2 - 0.0005);
  const dial = new THREE.Mesh(dialGeo, M.clockDial);
  g.add(caseM, glass, dial);
  return g;
}

// The two materials the clock needs (made once with the room's materials).
export function clockMaterials(M) {
  M.clockGlass = new THREE.MeshStandardMaterial({ color: 0x1d1b19, roughness: 0.08, metalness: 0.2, envMapIntensity: 1.8 });
  const dial = new THREE.MeshStandardMaterial({ map: dialTexture(), roughness: 0.35, envMapIntensity: 0.8 });
  const hands = { value: new THREE.Vector3() };
  dial.userData.hands = hands;
  dial.onBeforeCompile = (sh) => {
    sh.uniforms.uHands = hands;
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uHands;
        float clockHand(vec2 q, float ang, float len, float w, float tail){
          vec2 d = vec2(sin(ang), cos(ang));
          float t = dot(q, d);
          float side = length(q - d * t);
          float wid = w * (1. - .55 * clamp(t / len, 0., 1.));
          float aa = fwidth(side) + 1e-4;
          float along = smoothstep(-tail - aa, -tail, t) * smoothstep(len + aa, len, t);
          return along * smoothstep(wid + aa, wid - aa, side);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec2 q = (vMapUv - vec2(.5, 1. - .44)) * vec2(${DIAL_W.toFixed(3)}, ${DIAL_H.toFixed(3)}) / ${(DIAL_W * 0.42).toFixed(4)};
          float hm = max(clockHand(q, uHands.x, .5, .075, .12), clockHand(q, uHands.y, .78, .055, .14));
          float hs = clockHand(q, uHands.z, .86, .02, .26);
          float cap = smoothstep(.07, .05, length(q));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.025, .03, .055), hm);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.33, .06, .04), max(hs, cap));
        }`,
      );
  };
  dial.customProgramCacheKey = () => 'room-clock';
  M.clockDial = dial;
}

// Sets the hands from the real local time. No allocation (the time-zone offset is refreshed once a minute).
export class ClockHands {
  constructor(M) {
    this.u = M.clockDial.userData.hands.value;
    this.tz = 0;
    this.tzAt = -1e9;
  }
  update(t) {
    if (t - this.tzAt > 60) {
      this.tz = new Date().getTimezoneOffset() * 60000;
      this.tzAt = t;
    }
    const now = Date.now() - this.tz;
    const f = (now % 1000) / 1000;
    const s = Math.floor(now / 1000) % 60;
    // the escapement: the hand jumps, overshoots a hair and settles
    const p = 1 - Math.exp(-40 * f) * Math.cos(55 * f);
    const TAU = Math.PI * 2;
    this.u.set((((now / 3600000) % 12) / 12) * TAU, (((now / 60000) % 60) / 60) * TAU, ((s - 1 + p) / 60) * TAU);
  }
}
