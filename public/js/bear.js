// The bear's body: a hand-built SVG teddy bear animated in code. No images; every part is a shape moved by
// springs each frame. Moods set face targets, actions are short choreographies layered on top, the mouth
// follows the real voice audio, and the eyes follow her finger or cursor. Outfits the bear designs for
// himself slot into four layers (back, body, neck, head) after passing the SVG allowlist.
import { sanitizeSvg } from './svgsafe.js';

const NS = 'http://www.w3.org/2000/svg';
export const OUTFIT_SLOTS = ['back', 'body', 'neck', 'head'];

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

const ACTION_LEN = { wave: 1.8, hug: 2.0, nod: 0.9, shake: 0.9, bounce: 1.0, dance: 2.8, spin: 1.1, giggle: 1.3, shrug: 1.3, clap: 1.5, celebrate: 2.2, peek: 1.6, think: 2.6, hammer: 1.0, yawn: 2.2 };

class Spring {
  constructor(v, k = 120, zeta = 0.75) {
    this.x = v;
    this.v = 0;
    this.t = v;
    this.k = k;
    this.z = zeta;
  }
  step(dt) {
    // Semi-implicit Euler sub-stepped so stiff springs (e.g. mouth open k=600) stay stable at 24-30 fps.
    const w = Math.sqrt(this.k);
    const n = Math.max(2, Math.ceil((dt * w) / 0.5));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.k * (this.t - this.x) - 2 * this.z * w * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    if (!Number.isFinite(this.x) || !Number.isFinite(this.v)) {
      this.x = this.t = Number.isFinite(this.t) ? this.t : 0;
      this.v = 0;
    }
    return this.x;
  }
  kick(dv) {
    this.v += dv;
  }
}

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1));
const bell = (t) => Math.sin(Math.PI * clamp(t, 0, 1));

// Natural blink envelope (seconds): quick close (70 ms), brief hold (30 ms), softer open (140 ms).
function blinkCurve(x) {
  if (x < 0 || x > 0.24) return 0;
  if (x < 0.07) return smooth(x / 0.07);
  if (x < 0.1) return 1;
  return 1 - smooth((x - 0.1) / 0.14);
}

function svgMarkup(uid) {
  const u = (s) => `${s}-${uid}`;
  // A classic jointed mohair teddy: caramel pile, oat muzzle, felt pads, stitched nose and mouth, glass-bead eyes.
  const head = 'stop-color="#d2a571"/><stop offset=".58" stop-color="#b07e4b"/><stop offset="1" stop-color="#84552f"';
  return `
<svg xmlns="${NS}" viewBox="-210 -262 420 510" class="bear-svg" role="img" aria-label="Teddy bear">
 <defs>
  <radialGradient id="${u('fur')}" gradientUnits="userSpaceOnUse" cx="-50" cy="40" r="250">
   <stop offset="0" stop-color="#cf9f6b"/><stop offset=".55" stop-color="#ab7845"/><stop offset="1" stop-color="#7c4f2b"/>
  </radialGradient>
  <radialGradient id="${u('head')}" gradientUnits="userSpaceOnUse" cx="-40" cy="-130" r="180"><stop offset="0" ${head}/></radialGradient>
  <radialGradient id="${u('lidL')}" gradientUnits="userSpaceOnUse" cx="4" cy="-38" r="180"><stop offset="0" ${head}/></radialGradient>
  <radialGradient id="${u('lidR')}" gradientUnits="userSpaceOnUse" cx="-84" cy="-38" r="180"><stop offset="0" ${head}/></radialGradient>
  <radialGradient id="${u('ear')}" cx=".4" cy=".35" r=".72">
   <stop offset="0" stop-color="#c3915c"/><stop offset="1" stop-color="#7b4e2b"/>
  </radialGradient>
  <radialGradient id="${u('earIn')}" cx=".5" cy=".62" r=".7">
   <stop offset="0" stop-color="#94673f"/><stop offset="1" stop-color="#6c4426"/>
  </radialGradient>
  <radialGradient id="${u('inner')}" cx=".42" cy=".35" r=".75">
   <stop offset="0" stop-color="#e6d6b8"/><stop offset="1" stop-color="#c4a882"/>
  </radialGradient>
  <radialGradient id="${u('cream')}" cx=".45" cy=".3" r=".78">
   <stop offset="0" stop-color="#ead7b6"/><stop offset=".65" stop-color="#d2b48a"/><stop offset="1" stop-color="#b38f64"/>
  </radialGradient>
  <radialGradient id="${u('nose')}" cx=".4" cy=".28" r=".85">
   <stop offset="0" stop-color="#4a3528"/><stop offset="1" stop-color="#1b120d"/>
  </radialGradient>
  <radialGradient id="${u('eye')}" cx=".36" cy=".3" r=".85">
   <stop offset="0" stop-color="#3a2a20"/><stop offset=".55" stop-color="#150d09"/><stop offset="1" stop-color="#060403"/>
  </radialGradient>
  <linearGradient id="${u('scarf')}" x1="0" y1="0" x2="0" y2="1">
   <stop offset="0" stop-color="#3f5f4d"/><stop offset="1" stop-color="#2a4335"/>
  </linearGradient>
  <linearGradient id="${u('cap')}" x1="0" y1="0" x2="1" y2="1">
   <stop offset="0" stop-color="#66748b"/><stop offset="1" stop-color="#454f63"/>
  </linearGradient>
  <radialGradient id="${u('blush')}"><stop offset="0" stop-color="#c47e72" stop-opacity=".8"/><stop offset="1" stop-color="#c47e72" stop-opacity="0"/></radialGradient>
  <filter id="${u('fuzz')}" x="-8%" y="-8%" width="116%" height="116%">
   <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" result="n"/>
   <feDisplacementMap in="SourceGraphic" in2="n" scale="4.5" xChannelSelector="R" yChannelSelector="G" result="d"/>
   <feTurbulence type="fractalNoise" baseFrequency=".55" numOctaves="3" seed="9" result="t"/>
   <feColorMatrix in="t" type="matrix" values="0 0 0 0 .18  0 0 0 0 .1  0 0 0 0 .03  0 0 0 -1.15 .5" result="spk"/>
   <feComposite in="spk" in2="d" operator="in" result="spk2"/>
   <feMerge><feMergeNode in="d"/><feMergeNode in="spk2"/></feMerge>
  </filter>
  <filter id="${u('soft')}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
  <clipPath id="${u('eyeClipL')}"><ellipse cx="0" cy="0" rx="11.5" ry="12.5"/></clipPath>
  <clipPath id="${u('eyeClipR')}"><ellipse cx="0" cy="0" rx="11.5" ry="12.5"/></clipPath>
  <clipPath id="${u('noseClip')}"><path d="M-18 -70 C-11 -75 11 -75 18 -70 C17 -59 7 -51 0 -49 C-7 -51 -17 -59 -18 -70 Z"/></clipPath>
  <clipPath id="${u('mouthClip')}"><path data-p="mouthClipPath" d=""/></clipPath>
 </defs>

 <ellipse data-p="shadow" cx="0" cy="236" rx="128" ry="15" fill="#3b2614" opacity=".17" filter="url(#${u('soft')})"/>
 <g data-p="root">
  <g data-p="fx-back"></g>
  <g data-p="outfitBack"></g>
  <g class="fur" filter="url(#${u('fuzz')})">
   <g data-p="footL" transform="translate(-74 204)"><ellipse rx="48" ry="33" fill="url(#${u('fur')})"/></g>
   <g data-p="footR" transform="translate(74 204)"><ellipse rx="48" ry="33" fill="url(#${u('fur')})"/></g>
   <g data-p="body">
    <path d="M-90 40 C-128 92 -130 188 -86 222 C-48 247 48 247 86 222 C130 188 128 92 90 40 C64 -16 -64 -16 -90 40 Z" fill="url(#${u('fur')})"/>
   </g>
  </g>
  <g data-p="pads">
   <g transform="translate(-74 210)">
    <ellipse rx="29" ry="21" fill="url(#${u('inner')})"/>
    <ellipse rx="29" ry="21" fill="none" stroke="#a88a63" stroke-width="1.4" stroke-dasharray="3 3" opacity=".7" transform="scale(.86)"/>
    <path d="M-12 -26 l2 9 M0 -28 v9 M12 -26 l-2 9" stroke="#5a3a22" stroke-width="2.2" stroke-linecap="round" opacity=".8"/>
   </g>
   <g transform="translate(74 210)">
    <ellipse rx="29" ry="21" fill="url(#${u('inner')})"/>
    <ellipse rx="29" ry="21" fill="none" stroke="#a88a63" stroke-width="1.4" stroke-dasharray="3 3" opacity=".7" transform="scale(.86)"/>
    <path d="M-12 -26 l2 9 M0 -28 v9 M12 -26 l-2 9" stroke="#5a3a22" stroke-width="2.2" stroke-linecap="round" opacity=".8"/>
   </g>
  </g>
  <g data-p="belly">
   <ellipse cx="-14" cy="132" rx="62" ry="70" fill="#e2b27c" opacity=".16" filter="url(#${u('soft')})"/>
   <path d="M0 44 C3 100 3 170 0 236" fill="none" stroke="#6e4526" stroke-width="1.6" stroke-dasharray="4 5" stroke-linecap="round" opacity=".4"/>
  </g>
  <g data-p="outfitBody"></g>
  <ellipse cx="0" cy="40" rx="84" ry="20" fill="#4a2a12" opacity=".24" filter="url(#${u('soft')})"/>
  <g data-p="scarf">
   <path d="M-92 2 C-62 30 62 30 92 2 L90 30 C60 62 -60 62 -90 30 Z" fill="url(#${u('scarf')})"/>
   <path d="M-91 9 C-61 39 61 39 91 9 M-91 17 C-61 47 61 47 91 17 M-90 24 C-60 55 60 55 90 24" fill="none" stroke="#5a7b67" stroke-width="1.4" stroke-dasharray="1.6 4.4" stroke-linecap="round" opacity=".75"/>
   <path d="M-90 30 C-60 62 60 62 90 30" fill="none" stroke="#1f3328" stroke-width="2" opacity=".5"/>
  </g>
  <g data-p="scarfTail" transform="translate(44 58)">
   <path d="M-4 -8 C4 26 10 56 5 84 L31 87 C35 58 30 26 26 -10 Z" fill="url(#${u('scarf')})"/>
   <path d="M3 64 L30 66 M4 72 L30 74" stroke="#d9c7a3" stroke-width="3.2" opacity=".9"/>
   <path d="M6 10 L7 82 M12 10 L13 83 M18 9 L19 84 M24 8 L25 85" stroke="#5a7b67" stroke-width="1.2" stroke-dasharray="1.6 4" opacity=".7"/>
   <rect x="-7" y="-20" width="35" height="22" rx="8" fill="#355342"/>
   <path d="M7 86 l-1 12 M12 87 l0 12 M17 87 l0 12 M22 88 l1 11 M27 88 l1 11" stroke="#3f5f4d" stroke-width="2.4" stroke-linecap="round"/>
  </g>
  <g data-p="outfitNeck"></g>
  <g data-p="head">
   <g data-p="earL" transform="translate(-84 -158)">
    <g class="fur" filter="url(#${u('fuzz')})"><circle r="37" fill="url(#${u('ear')})"/></g>
    <path d="M-20 14 C-24 -6 -8 -20 8 -16 C22 -12 26 4 20 16 C10 24 -12 24 -20 14 Z" fill="url(#${u('earIn')})" transform="translate(4 2)"/>
   </g>
   <g data-p="earR" transform="translate(84 -158)">
    <g class="fur" filter="url(#${u('fuzz')})"><circle r="37" fill="url(#${u('ear')})"/></g>
    <path d="M20 14 C24 -6 8 -20 -8 -16 C-22 -12 -26 4 -20 16 C-10 24 12 24 20 14 Z" fill="url(#${u('earIn')})" transform="translate(-4 2)"/>
   </g>
   <g class="fur" filter="url(#${u('fuzz')})">
    <path d="M0 -188 C70 -188 120 -142 121 -84 C122 -26 74 18 0 20 C-74 18 -122 -26 -121 -84 C-120 -142 -70 -188 0 -188 Z" fill="url(#${u('head')})"/>
   </g>
   <path d="M0 -184 C-2 -160 -2 -140 0 -122" fill="none" stroke="#6e4526" stroke-width="1.6" stroke-dasharray="4 5" stroke-linecap="round" opacity=".38"/>
   <g data-p="face">
    <ellipse data-p="blushL" cx="-70" cy="-48" rx="20" ry="11" fill="url(#${u('blush')})"/>
    <ellipse data-p="blushR" cx="70" cy="-48" rx="20" ry="11" fill="url(#${u('blush')})"/>
    <path data-p="browL" d="" fill="none" stroke="#6b4323" stroke-width="4.2" stroke-linecap="round" opacity=".34"/>
    <path data-p="browR" d="" fill="none" stroke="#6b4323" stroke-width="4.2" stroke-linecap="round" opacity=".34"/>
    <g data-p="eyeL" transform="translate(-44 -92)">
     <ellipse rx="15" ry="14" fill="#5a3a20" opacity=".22" filter="url(#${u('soft')})" transform="scale(.6)"/>
     <g clip-path="url(#${u('eyeClipL')})">
      <g data-p="ballL"><ellipse rx="10" ry="10.6" fill="url(#${u('eye')})"/>
       <g data-p="glintL"><ellipse cx="-3.4" cy="-3.8" rx="2.7" ry="2.5" fill="#fff" opacity=".88"/><circle cx="3.2" cy="3.4" r="1" fill="#fff" opacity=".45"/></g></g>
      <path data-p="lidTL" d="" fill="url(#${u('lidL')})"/>
      <path data-p="lidBL" d="" fill="url(#${u('lidL')})"/>
      <path data-p="lashL" d="" fill="none" stroke="#3a2618" stroke-width="2" stroke-linecap="round"/>
     </g>
    </g>
    <g data-p="eyeR" transform="translate(44 -92)">
     <ellipse rx="15" ry="14" fill="#5a3a20" opacity=".22" filter="url(#${u('soft')})" transform="scale(.6)"/>
     <g clip-path="url(#${u('eyeClipR')})">
      <g data-p="ballR"><ellipse rx="10" ry="10.6" fill="url(#${u('eye')})"/>
       <g data-p="glintR"><ellipse cx="-3.4" cy="-3.8" rx="2.7" ry="2.5" fill="#fff" opacity=".88"/><circle cx="3.2" cy="3.4" r="1" fill="#fff" opacity=".45"/></g></g>
      <path data-p="lidTR" d="" fill="url(#${u('lidR')})"/>
      <path data-p="lidBR" d="" fill="url(#${u('lidR')})"/>
      <path data-p="lashR" d="" fill="none" stroke="#3a2618" stroke-width="2" stroke-linecap="round"/>
     </g>
    </g>
    <g data-p="muzzle">
     <g class="fur" filter="url(#${u('fuzz')})">
      <path d="M0 -80 C31 -80 52 -63 54 -40 C56 -15 31 3 0 3 C-31 3 -56 -15 -54 -40 C-52 -63 -31 -80 0 -80 Z" fill="url(#${u('cream')})"/>
     </g>
     <path d="M0 -49 L0 -35" stroke="#33231a" stroke-width="2.2" stroke-linecap="round"/>
     <g data-p="mouth" transform="translate(0 -34)">
      <path data-p="mouthFill" d="" fill="#3a2119"/>
      <g clip-path="url(#${u('mouthClip')})"><ellipse data-p="tongue" cx="0" cy="14" rx="9" ry="7" fill="#9c5853"/></g>
      <path data-p="mouthLine" d="" fill="none" stroke="#33231a" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
     </g>
     <path d="M-18 -70 C-11 -75 11 -75 18 -70 C17 -59 7 -51 0 -49 C-7 -51 -17 -59 -18 -70 Z" fill="url(#${u('nose')})"/>
     <g clip-path="url(#${u('noseClip')})" stroke="#5b4536" stroke-width="1.1" opacity=".55">
      <path d="M-14 -76 L-12 -50 M-9 -76 L-8 -48 M-4.5 -76 L-4 -48 M0 -76 L0 -48 M4.5 -76 L4 -48 M9 -76 L8 -48 M14 -76 L12 -50"/>
     </g>
     <path d="M-9 -69 C-5 -71.5 3 -71.5 7 -69.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".28"/>
    </g>
    <g data-p="hardhat" opacity="0">
     <circle cx="-44" cy="-92" r="19" fill="#f6f1e7" fill-opacity=".14" stroke="#a7834f" stroke-width="2.8"/>
     <circle cx="44" cy="-92" r="19" fill="#f6f1e7" fill-opacity=".14" stroke="#a7834f" stroke-width="2.8"/>
     <path d="M-25 -95 C-14 -102 14 -102 25 -95" fill="none" stroke="#a7834f" stroke-width="2.8"/>
     <path d="M-63 -96 L-106 -110 M63 -96 L106 -110" fill="none" stroke="#a7834f" stroke-width="2.4" stroke-linecap="round"/>
     <path d="M-53 -103 C-49 -107 -43 -108 -38 -106 M35 -103 C39 -107 45 -108 50 -106" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".55"/>
    </g>
   </g>
   <g data-p="nightcap" opacity="0">
    <path d="M-96 -150 C-80 -230 40 -250 110 -214 C80 -200 70 -180 92 -150 Z" fill="url(#${u('cap')})"/>
    <path d="M-70 -170 C-40 -206 20 -222 70 -212 M-84 -158 C-50 -196 30 -214 96 -206" fill="none" stroke="#7d8aa0" stroke-width="1.4" stroke-dasharray="3 6" opacity=".6"/>
    <path d="M-104 -150 C-104 -138 104 -138 104 -150 C104 -162 -104 -162 -104 -150 Z" fill="#e7dfcf"/>
    <path d="M-100 -150 C-60 -146 60 -146 100 -150" fill="none" stroke="#c9bfa9" stroke-width="1.4" stroke-dasharray="1.6 4" opacity=".9"/>
    <circle cx="113" cy="-212" r="12" fill="#e7dfcf"/>
   </g>
   <g data-p="outfitHead"></g>
  </g>
  <g data-p="armL" transform="translate(-94 66)">
   <g class="fur" filter="url(#${u('fuzz')})"><path d="M-24 -2 C-22 -18 22 -18 24 -2 C27 30 26 62 21 88 C15 112 -15 112 -21 90 C-26 62 -27 30 -24 -2 Z" fill="url(#${u('fur')})"/></g>
   <ellipse cx="0" cy="88" rx="14" ry="12.5" fill="url(#${u('inner')})"/>
   <path d="M-7 76 l1 6 M0 75 v6 M7 76 l-1 6" stroke="#5a3a22" stroke-width="1.8" stroke-linecap="round" opacity=".75"/>
   <g data-p="tool" opacity="0" transform="translate(2 90) rotate(115)">
    <rect x="-4.2" y="-58" width="8.4" height="44" rx="4.2" fill="#1f3a2f"/>
    <rect x="-4.6" y="-34" width="9.2" height="3.6" fill="#b08d57"/>
    <rect x="2.4" y="-56" width="2" height="18" rx="1" fill="#c9a66b"/>
    <path d="M-4.2 -14 L4.2 -14 L3 -4 L0 6 L-3 -4 Z" fill="#c9a66b"/>
    <path d="M0 -10 L0 3" stroke="#6e5530" stroke-width="1"/>
   </g>
  </g>
  <g data-p="armR" transform="translate(94 66)">
   <g class="fur" filter="url(#${u('fuzz')})"><path d="M-24 -2 C-22 -18 22 -18 24 -2 C27 30 26 62 21 88 C15 112 -15 112 -21 90 C-26 62 -27 30 -24 -2 Z" fill="url(#${u('fur')})"/></g>
   <ellipse cx="0" cy="88" rx="14" ry="12.5" fill="url(#${u('inner')})"/>
   <path d="M-7 76 l1 6 M0 75 v6 M7 76 l-1 6" stroke="#5a3a22" stroke-width="1.8" stroke-linecap="round" opacity=".75"/>
  </g>
  <g data-p="fx"></g>
 </g>
</svg>`;
}

let uidCounter = 0;

export class Bear {
  constructor(container, { fur = true } = {}) {
    this.uid = `b${++uidCounter}${Math.random().toString(36).slice(2, 6)}`;
    this.container = container;
    container.innerHTML = svgMarkup(this.uid);
    this.svg = container.querySelector('svg');
    this.el = {};
    for (const n of this.svg.querySelectorAll('[data-p]')) this.el[n.dataset.p] = n;
    this.setFur(fur);
    this.win = container.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
    const now0 = this._now();
    const S = (v, k, z) => new Spring(v, k, z);
    this.s = {
      x: S(0, 90, 0.7), y: S(0, 140, 0.55), rot: S(0, 80, 0.6), sx: S(1, 160, 0.45), sy: S(1, 160, 0.45),
      chest: S(0, 140, 0.7),
      tilt: S(0, 70, 0.6), nod: S(0, 120, 0.55), turn: S(0, 60, 0.8),
      gx: S(0, 160, 0.85), gy: S(0, 160, 0.85), eye: S(1, 150, 0.6),
      lidTL: S(0, 220, 0.9), lidTR: S(0, 220, 0.9), lidB: S(0.05, 120, 0.9),
      browY: S(0, 120, 0.7), browTilt: S(0, 120, 0.7), browAsym: S(0, 120, 0.7),
      open: S(0, 600, 0.9), wide: S(1, 300, 0.85), smile: S(0.35, 110, 0.8), tongue: S(0, 120, 0.8),
      blush: S(0.18, 40, 1), earL: S(0, 110, 0.35), earR: S(0, 110, 0.35),
      armL: S(18, 90, 0.5), armR: S(-18, 90, 0.5), hat: S(0, 70, 0.6), cap: S(0, 70, 0.6), tool: S(0, 90, 0.7),
    };
    this.mood = 'neutral';
    this.moodUntil = 0;
    this.baseMood = 'neutral';
    this.mode = 'idle';
    this.energy = 0.85;
    this.breathPh = 0;
    this.actions = [];
    this.particles = [];
    this.voiceLevel = 0;
    this.voiceBright = 0.5;
    this.voiceAt = -Infinity;
    this.levelS = 0;
    this.brightS = 0.5;
    this.talkMix = 0;
    this.vis = { b: [0, 0, 0], at: -Infinity, open: 0, wide: 1, smile: 0, active: false };
    this.herVoiceLevel = 0;
    this.herVoiceAt = -Infinity;
    this.herMic = 0;
    this.listenNod = null;
    this.nextListenNod = now0 + 2500;
    this.look = null; // {x,y} in -1..1, null = wander
    this.lookAt_ = 0;
    this.blinkAt = -Infinity;
    this.blinkDouble = false;
    this.nextBlink = now0 + 1400;
    this.blink = 0;
    this.nextGlance = 0;
    this.glance = [0, 0];
    this.nextTwitch = now0 + 4000;
    this.twitch = null;
    this.shift = [0, 0, 0, 0];
    this.nextShift = now0 + 4500;
    this.fidget = null;
    this.nextFidget = now0 + 4000;
    this.nextIdle = now0 + 9000;
    this.last = now0;
    this.t0 = now0;
    this.lastWake = now0;
    this.lastDraw = 0;
    this.frameMs = 16;
    this.onBattery = false;
    this.paused = false;
    this.hiddenByDoc = false;
    this.hiddenByView = false;
    this._attrCache = new WeakMap();
    this.running = true;
    this.loop = this.loop.bind(this);
    if (typeof navigator !== 'undefined') {
      navigator.getBattery?.()
        .then((bat) => {
          const upd = () => (this.onBattery = !bat.charging);
          upd();
          bat.addEventListener?.('chargingchange', upd);
        })
        .catch(() => {});
    }
    this._bindVisibility();
    this._schedule();
  }

  _now() {
    return this.win?.performance?.now?.() ?? performance.now();
  }

  _isHidden() {
    return this.paused || this.hiddenByDoc || this.hiddenByView || !!this.win?.document?.hidden;
  }

  _schedule() {
    if (!this.running || this.raf || this._isHidden() || !this.win?.requestAnimationFrame) return;
    this.last = this._now();
    this.raf = this.win.requestAnimationFrame(this.loop);
  }

  _pauseLoop() {
    if (this.raf && this.win?.cancelAnimationFrame) this.win.cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  _bindVisibility() {
    const doc = this.win?.document;
    this.hiddenByDoc = !!doc?.hidden;
    if (doc?.addEventListener) {
      this._onVis = () => {
        this.hiddenByDoc = !!doc.hidden;
        if (this.hiddenByDoc) this._pauseLoop();
        else this._schedule();
      };
      doc.addEventListener('visibilitychange', this._onVis);
    }
    if (typeof this.win?.IntersectionObserver === 'function' && this.svg) {
      this._io = new this.win.IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        this.hiddenByView = !entry.isIntersecting;
        if (this.hiddenByView) this._pauseLoop();
        else this._schedule();
      }, { threshold: 0 });
      this._io.observe(this.svg);
    }
  }

  _unbindVisibility() {
    const doc = this.win?.document;
    if (this._onVis && doc?.removeEventListener) doc.removeEventListener('visibilitychange', this._onVis);
    this._onVis = null;
    this._io?.disconnect?.();
    this._io = null;
  }

  setFur(on) {
    this.furOn = on;
    for (const g of this.svg.querySelectorAll('.fur')) {
      if (on) g.setAttribute('filter', `url(#fuzz-${this.uid})`);
      else g.removeAttribute('filter');
    }
  }

  // Dress the bear: { head, neck, body, back } SVG fragments in the bear's own coordinates. A neck piece
  // replaces the knitted scarf. null takes everything off.
  setOutfit(outfit) {
    if (outfit && typeof outfit === 'object' && 'slots' in outfit) outfit = outfit.slots;
    this.outfit = outfit && typeof outfit === 'object' ? outfit : null;
    const doc = this.svg.ownerDocument;
    for (const slot of OUTFIT_SLOTS) {
      const g = this.el[`outfit${slot[0].toUpperCase()}${slot.slice(1)}`];
      g.replaceChildren();
      const { svg } = sanitizeSvg(this.outfit?.[slot] || '', { prefix: `${this.uid}-${slot}-` });
      if (!svg) continue;
      const parsed = new DOMParser().parseFromString(`<svg xmlns="${NS}">${svg}</svg>`, 'image/svg+xml');
      if (parsed.querySelector('parsererror')) continue;
      for (const n of [...parsed.documentElement.childNodes]) g.appendChild(doc.importNode(n, true));
    }
    const scarfOn = !this.outfit?.neck;
    this.el.scarf.style.display = scarfOn ? '' : 'none';
    this.el.scarfTail.style.display = scarfOn ? '' : 'none';
  }

  // Move the animation loop to another window (used by the floating picture-in-picture bear).
  setWindow(win) {
    this._pauseLoop();
    this._unbindVisibility();
    this.win = win || window;
    this.hiddenByView = false;
    this._bindVisibility();
    this._schedule();
  }

  setPaused(on) {
    this.paused = !!on;
    if (this.paused) this._pauseLoop();
    else this._schedule();
  }

  destroy() {
    this.running = false;
    this._pauseLoop();
    this._unbindVisibility();
  }

  setMood(mood, holdMs = 7000) {
    if (!MOODS[mood]) return;
    const now = this._now();
    this.mood = mood;
    this.moodUntil = holdMs ? now + holdMs : Infinity;
    this.lastWake = now;
    if (mood === 'love') this.burst('heart', 3);
    if (mood === 'excited') this.burst('sparkle', 4);
    if (mood === 'surprised') this.act('bounce');
  }

  // Bedtime story: nightcap on, soft drowsy face, still able to talk.
  setBedtime(on) {
    this.bedtime = !!on;
  }

  setBaseMood(mood) {
    if (MOODS[mood]) this.baseMood = mood;
  }

  setEnergy(e) {
    if (!Number.isFinite(+e)) return;
    this.energy = clamp(+e, 0.15, 1.1);
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.lastWake = this._now();
    if (mode === 'listening') {
      this.s.earL.kick(-16);
      this.s.earR.kick(16);
    }
  }

  act(name) {
    // (the 3D bear's stage gestures, in this drawing's own words)
    name = { bow: 'nod', heart: 'hug' }[name] || name;
    if (!ACTION_LEN[name]) return;
    const now = this._now();
    this.lastWake = now;
    this.actions = this.actions.filter((a) => a.name !== name);
    this.actions.push({ name, start: now, len: ACTION_LEN[name] * 1000 });
    if (name === 'celebrate') this.burst('confetti', 26);
    if (name === 'hug') setTimeout(() => this.burst('heart', 5), 600);
    if (name === 'clap') setTimeout(() => this.burst('sparkle', 5), 500);
    if (name === 'dance') this.burst('note', 4);
    if (name === 'giggle') this.burst('sparkle', 3);
  }

  // Mouth from the voice: level 0..1 (loudness), bright 0..1 (more high frequencies = wider "ee" shapes).
  voice(level, bright = 0.5) {
    this.voiceLevel = clamp(+level || 0, 0, 1);
    this.voiceBright = clamp(bright ?? 0.5, 0, 1);
    if (level > 0.04) {
      const now = this._now();
      this.voiceAt = now;
      this.lastWake = now;
    }
  }

  // Loudness of his voice in three bands (0..1 each), matching Bear3D so barge-in crossfades smoothly here too.
  voiceBands(low, mid, high) {
    const l = clamp(+low || 0, 0, 1);
    const m = clamp(+mid || 0, 0, 1);
    const h = clamp(+high || 0, 0, 1);
    this.vis.b[0] = l;
    this.vis.b[1] = m;
    this.vis.b[2] = h;
    const now = this._now();
    this.vis.at = now;
    if (l + m + h > 0.06) {
      this.voiceAt = now;
      this.lastWake = now;
      this.vis.active = true;
    }
  }

  // x, y in -1..1 relative to the bear's face; null lets the eyes wander.
  lookAt(x, y) {
    if (x == null) {
      this.look = null;
      return;
    }
    this.look = [clamp(x, -1, 1), clamp(y, -1, 1)];
    this.lookAt_ = this._now();
  }

  // Converts a screen point to a look direction.
  lookAtPoint(clientX, clientY) {
    const r = this.svg.getBoundingClientRect();
    if (!r.width) return;
    const fx = r.left + r.width / 2;
    const fy = r.top + r.height * 0.32;
    this.lookAt((clientX - fx) / (r.width * 0.9), (clientY - fy) / (r.height * 0.7));
  }

  // Listening cues matching the 3D bear: reacts to her microphone level and yields smoothly on barge-in.
  herWords() {}
  herVoice(level) {
    const lv = clamp(+level || 0, 0, 1);
    this.herVoiceLevel = lv;
    if (lv > 0.025) this.herVoiceAt = this._now();
  }
  yieldTurn() {
    this.voiceLevel = 0;
    this.voiceAt = -Infinity;
    this.vis.b[0] = this.vis.b[1] = this.vis.b[2] = 0;
    this.lastWake = this._now();
    this.s.earL.kick(-12);
    this.s.earR.kick(12);
  }
  expect() {
    this.look = null;
    this.glance = [0, 0];
    this.nextGlance = this._now() + 2500;
    this.s.earL.kick(-14);
    this.s.earR.kick(14);
  }
  typing(clientX, clientY) {
    this.lookAtPoint(clientX, clientY);
  }
  doing() {
    return null;
  }

  get talking() {
    return this._now() - this.voiceAt < 260;
  }

  burst(kind, n = 5) {
    const fxLayer = kind === 'z' || kind === 'dot' ? this.el.fx : this.el.fx;
    for (let i = 0; i < n; i++) {
      const p = { kind, born: performance.now() + i * (kind === 'confetti' ? 12 : 90), life: 1600 + Math.random() * 900 };
      let node;
      if (kind === 'heart') {
        node = document.createElementNS(NS, 'path');
        node.setAttribute('d', 'M0 6 C-9 -1 -14 -6 -10 -12 C-7 -16 -2 -15 0 -10 C2 -15 7 -16 10 -12 C14 -6 9 -1 0 6 Z');
        node.setAttribute('fill', ['#b4706c', '#c99088', '#9e5c5a'][i % 3]);
        Object.assign(p, { x: rnd(-90, 90), y: rnd(-120, -40), vx: rnd(-20, 20), vy: rnd(-70, -45), s: rnd(0.8, 1.3), r: rnd(-20, 20), vr: rnd(-30, 30) });
      } else if (kind === 'sparkle' || kind === 'spark') {
        node = document.createElementNS(NS, 'path');
        node.setAttribute('d', 'M0 -9 L2.5 -2.5 L9 0 L2.5 2.5 L0 9 L-2.5 2.5 L-9 0 L-2.5 -2.5 Z');
        node.setAttribute('fill', ['#d6bb84', '#f1e6cc', '#c3a068'][i % 3]);
        if (kind === 'spark') Object.assign(p, { x: 120 + rnd(-10, 10), y: 130 + rnd(-10, 10), vx: rnd(-90, 60), vy: rnd(-160, -60), g: 260, s: rnd(0.6, 1.2), r: 0, vr: rnd(-200, 200), life: 700 });
        else Object.assign(p, { x: rnd(-150, 150), y: rnd(-210, 60), vx: 0, vy: rnd(-20, -5), s: rnd(0.8, 1.6), r: 0, vr: rnd(-60, 60), twinkle: true });
      } else if (kind === 'note') {
        node = document.createElementNS(NS, 'path');
        node.setAttribute('d', 'M1 -18 L4 -18 L4 2 C4 7 -6 9 -7 4 C-8 0 -2 -2 1 -1 Z M4 -18 C8 -16 12 -13 11 -7 C10 -10 7 -12 4 -12 Z');
        node.setAttribute('fill', '#6b5646');
        Object.assign(p, { x: rnd(-140, 140), y: rnd(-120, 0), vx: rnd(-15, 15), vy: rnd(-70, -40), s: 1, r: rnd(-20, 20), vr: rnd(-20, 20), wob: true });
      } else if (kind === 'z') {
        node = document.createElementNS(NS, 'text');
        node.textContent = 'z';
        node.setAttribute('font-size', '32');
        node.setAttribute('font-family', 'Georgia, serif');
        node.setAttribute('font-style', 'italic');
        node.setAttribute('fill', '#6f7c90');
        Object.assign(p, { x: 95, y: -170, vx: rnd(18, 32), vy: rnd(-40, -28), s: rnd(0.7, 1.2), r: -12, vr: 0, wob: true, life: 2600 });
      } else if (kind === 'dot') {
        node = document.createElementNS(NS, 'circle');
        node.setAttribute('r', '7');
        node.setAttribute('fill', '#f4eee4');
        node.setAttribute('stroke', '#c7b393');
        node.setAttribute('stroke-width', '1.6');
        Object.assign(p, { x: 120 + i * 22, y: -190 - i * 22, vx: 0, vy: 0, s: 0.6 + i * 0.25, r: 0, vr: 0, life: 1400, pulse: true });
      } else if (kind === 'confetti') {
        node = document.createElementNS(NS, 'rect');
        node.setAttribute('x', '-5');
        node.setAttribute('y', '-3');
        node.setAttribute('width', '9');
        node.setAttribute('height', '4.5');
        node.setAttribute('rx', '1');
        node.setAttribute('fill', ['#b08d57', '#9b5050', '#6f8a73', '#5f6f86', '#e9dfcb'][i % 5]);
        Object.assign(p, { x: rnd(-40, 40), y: -60, vx: rnd(-260, 260), vy: rnd(-420, -220), g: 520, s: rnd(0.8, 1.4), r: rnd(0, 360), vr: rnd(-500, 500), life: 2200 });
      }
      if (!node) continue;
      node.setAttribute('opacity', '0');
      this.el.fx.appendChild(node);
      p.node = node;
      this.particles.push(p);
    }
    if (this.particles.length > 140) for (const p of this.particles.splice(0, this.particles.length - 140)) p.node.remove();
  }

  // ---------- the frame ----------
  loop(now) {
    if (!this.running || this._isHidden()) {
      this.raf = 0;
      return;
    }
    this.raf = this.win.requestAnimationFrame(this.loop);
    const active = this.talking || this.talkMix > 0.01 || this.levelS > 0.01 || this.actions.length > 0 || this.particles.length > 0 || this.herMic > 0.02 || !!this.fidget || !!this.listenNod || now - this.lastWake < 2000;
    const fps = active ? (this.onBattery ? 40 : 60) : (this.onBattery ? 24 : 30);
    if (this.lastDraw && now - this.lastDraw < 1000 / fps - 3) return;
    this.lastDraw = now;
    const dt = clamp((now - this.last) / 1000, 0.001, 1 / 15);
    this.frameMs = this.frameMs * 0.95 + (now - this.last) * 0.05;
    this.last = now;
    const t = (now - this.t0) / 1000;
    if (now > this.moodUntil) {
      this.mood = this.baseMood;
      this.moodUntil = Infinity;
    }
    const s = this.s;
    let mood = MOODS[this.mood] || MOODS.neutral;
    if (this.mode === 'sleepy') mood = MOODS.sleepy;
    else if (this.mode === 'building' && this.mood === 'neutral') mood = MOODS.focused;
    else if (this.mode === 'thinking' && this.mood === 'neutral') mood = MOODS.thinking;
    else if (this.bedtime && ['neutral', 'happy'].includes(this.mood)) mood = MOODS.drowsy;

    // gentle chest breathing: asymmetric natural cycle, slower when sleepy/bedtime, fuller with excitement
    const breathRate = this.mode === 'sleepy' ? 0.17 : this.mood === 'excited' ? 0.4 : this.bedtime ? 0.2 : 0.22 + 0.05 * Math.min(1, this.energy);
    this.breathPh += dt * breathRate * Math.PI * 2;
    const br = Math.pow(0.5 - 0.5 * Math.cos(this.breathPh), 1.3) * (this.mode === 'sleepy' ? 1.5 : 1);

    // subtle weight shifts when idle (gentle asymmetric drift so he never looks frozen)
    if (this.mode === 'idle' && !this.talking && !this.actions.length && now > this.nextShift) {
      this.shift = [rnd(-4.2, 4.2), rnd(-1.6, 1.6), rnd(-2.0, 2.0), rnd(-0.16, 0.16)];
      this.nextShift = now + rnd(6000, 12500);
    } else if (this.mode !== 'idle') {
      this.shift[0] *= 0.9;
      this.shift[1] *= 0.9;
      this.shift[2] *= 0.9;
      this.shift[3] *= 0.9;
    }

    // targets from mood
    const T = {
      x: this.shift[0] + Math.sin(t * 0.43) * 0.7,
      y: 0,
      rot: this.shift[1] + Math.sin(t * 0.55) * 1.1 + Math.sin(t * 0.29) * 0.4,
      sx: 1,
      sy: 1,
      chest: br,
      tilt: (mood.tilt || 0) + this.shift[2] + Math.sin(t * 0.37) * 0.6,
      nod: (mood.nod || 0) - br * 1.1,
      turn: this.shift[3],
      gx: 0, gy: 0, eye: mood.eye || 1,
      lidTL: mood.lidT || 0, lidTR: mood.lidT || 0, lidB: mood.lidB || 0,
      browY: mood.browY || 0, browTilt: mood.browTilt || 0, browAsym: mood.browAsym || 0,
      open: mood.open || 0, wide: mood.wide || 1, smile: mood.smile ?? 0.35, tongue: mood.tongue || 0, blush: mood.blush || 0.15,
      earL: -(mood.ears || 0), earR: mood.ears || 0,
      armL: 18 + br * 1.5, armR: -18 - br * 1.5,
      hat: this.mode === 'building' ? 1 : 0, cap: this.mode === 'sleepy' || this.bedtime ? 1 : 0, tool: 0,
    };
    if (mood.wink) T.lidTR = 1;

    // gaze (blink occasionally on large gaze jumps too)
    const prevGx = s.gx.t;
    if (mood.gaze) [T.gx, T.gy] = mood.gaze;
    else if (this.look && now - this.lookAt_ < 4000) [T.gx, T.gy] = this.look;
    else {
      if (now > this.nextGlance) {
        this.glance = Math.random() < 0.45 ? [0, 0] : [rnd(-0.8, 0.8), rnd(-0.5, 0.5)];
        this.nextGlance = now + rnd(1500, 4200);
      }
      [T.gx, T.gy] = this.glance;
    }
    if (Math.abs(T.gx - prevGx) > 0.7 && now - this.blinkAt > 600) {
      this.blinkAt = now;
      this.blinkDouble = false;
    }
    T.turn += T.gx * 0.6;

    // attentive listening state (mode === 'listening' OR active mic input from herVoice)
    const micHot = now - this.herVoiceAt < 450 && !this.talking && this.mode !== 'sleepy';
    const wasMic = this.herMic > 0.05;
    const micTarget = micHot ? clamp(this.herVoiceLevel * 2.2, 0.25, 1) : 0;
    this.herMic += (micTarget - this.herMic) * (1 - Math.exp(-dt / (micHot ? 0.09 : 0.3)));
    if (!wasMic && this.herMic > 0.05) {
      this.s.earL.kick(-14);
      this.s.earR.kick(14);
      this.lastWake = now;
    }
    const listening = !this.talking && this.mode !== 'sleepy' && (this.mode === 'listening' || this.herMic > 0.02);
    if (micHot && now > this.nextListenNod && !this.actions.length) {
      this.listenNod = { start: now, len: rnd(900, 1300), amp: rnd(4.5, 7) };
      this.nextListenNod = now + rnd(3200, 5800);
    }
    if (listening) {
      const base = this.mode === 'listening' ? 1 : clamp(this.herMic * 2, 0, 1);
      const mic = this.herMic;
      T.earL -= 9 * base + 4.5 * mic;
      T.earR += 9 * base + 4.5 * mic;
      T.sy += 0.015 * base;
      T.eye = Math.max(T.eye, 1.05 + 0.03 * mic);
      T.tilt += -(5 * base + 3.5 * mic);
      T.browY += 0.2 * base + 0.1 * mic;
      if (this.listenNod) {
        const np = (now - this.listenNod.start) / this.listenNod.len;
        if (np >= 1) this.listenNod = null;
        else T.nod += this.listenNod.amp * Math.sin(Math.PI * smooth(np));
      }
      if (!this.look) [T.gx, T.gy] = [0, 0.08];
    } else if (this.listenNod) {
      this.listenNod = null;
    }
    if (this.mode === 'thinking') {
      if (Math.floor(t * 1.2) % 3 === 0 && !this._dotT) {
        this._dotT = true;
        this.burst('dot', 3);
      } else if (Math.floor(t * 1.2) % 3 !== 0) this._dotT = false;
      T.armR = 128;
    }
    if (this.mode === 'building') {
      // spectacles on, writing with his fountain pen: small strokes, a pause now and then to read it back
      const pause = Math.sin(t * 0.7) > 0.75;
      T.tool = 1;
      T.armL = -66 + (pause ? 0 : Math.sin(t * 11) * 2.5 + Math.sin(t * 3.3) * 4);
      T.nod += 4;
      if (!this.look) [T.gx, T.gy] = pause ? [0, 0] : [-0.35, 0.7];
    }
    if (this.mode === 'sleepy') {
      if (Math.floor(t / 1.6) !== this._zT) {
        this._zT = Math.floor(t / 1.6);
        this.burst('z', 1);
      }
    }

    // subtle idle paw fidgets (occasional asymmetric paw tuck/shift without interrupting full actions)
    if (this.mode === 'idle' && !this.talking && !this.actions.length) {
      if (!this.fidget && now > this.nextFidget) {
        this.fidget = {
          side: Math.random() < 0.5 ? 'L' : 'R',
          start: now,
          len: rnd(850, 1250),
          amp: rnd(6, 10) * (Math.random() < 0.5 ? 1 : -0.7),
          double: Math.random() < 0.35,
        };
        this.nextFidget = now + rnd(4500, 10500);
      }
      if (this.fidget) {
        const fp = (now - this.fidget.start) / this.fidget.len;
        if (fp >= 1) this.fidget = null;
        else {
          const wave = this.fidget.double ? Math.sin(fp * Math.PI * 2) * bell(fp) : bell(fp);
          if (this.fidget.side === 'L') T.armL += this.fidget.amp * wave;
          else T.armR -= this.fidget.amp * wave;
          T.tilt += (this.fidget.side === 'L' ? -1.4 : 1.4) * wave;
        }
      }
    } else {
      this.fidget = null;
    }

    // idle life: small random moments
    if (this.mode === 'idle' && !this.talking && now > this.nextIdle && !this.actions.length) {
      this.nextIdle = now + rnd(9000, 20000);
      const pick = ['nod', 'peek', 'giggle', 'shrug', 'wave', 'yawn'][Math.floor(Math.random() * (Date.now() % 7 === 0 ? 6 : 4))];
      if (pick) this.act(pick);
    }

    // actions (choreography)
    this.actions = this.actions.filter((a) => now - a.start < a.len);
    for (const a of this.actions) {
      const p = (now - a.start) / a.len;
      const e = now - a.start;
      switch (a.name) {
        case 'wave':
          T.armR = -150 + Math.sin(e / 95) * 22 * bell(p);
          T.armR = -18 + (T.armR + 18) * bell(Math.min(1, p * 1.4));
          T.tilt += 6 * bell(p);
          T.smile = Math.max(T.smile, 0.8);
          break;
        case 'hug':
          T.armL = 18 + (-52 - 18) * bell(p);
          T.armR = -18 + (52 + 18) * bell(p);
          T.sx = 1 + 0.04 * bell(p);
          T.sy = 1 - 0.03 * bell(p);
          T.lidB = Math.max(T.lidB, 0.55 * bell(p));
          T.smile = 1;
          T.blush = Math.max(T.blush, 0.8 * bell(p));
          T.tilt += 8 * bell(p);
          break;
        case 'nod':
          T.nod += Math.sin(p * Math.PI * 4) * 7 * bell(p);
          break;
        case 'shake':
          T.turn += Math.sin(p * Math.PI * 6) * 0.8 * bell(p);
          T.tilt += Math.sin(p * Math.PI * 6) * 4 * bell(p);
          break;
        case 'bounce':
          T.y -= Math.abs(Math.sin(p * Math.PI * 2)) * 26 * (1 - p * 0.3);
          T.sy += Math.sin(p * Math.PI * 4) * 0.035;
          T.sx -= Math.sin(p * Math.PI * 4) * 0.03;
          break;
        case 'dance': {
          const b = Math.sin(p * Math.PI * 8);
          T.rot += b * 7;
          T.x += b * 10;
          T.y -= Math.abs(b) * 10;
          T.armL = 18 + (110 + b * 30) * bell(p);
          T.armR = -18 - (110 - b * 30) * bell(p);
          T.tilt += -b * 8;
          T.smile = 1;
          T.lidB = Math.max(T.lidB, 0.35);
          break;
        }
        case 'spin':
          T.sx = Math.cos(p * Math.PI * 2);
          T.y -= bell(p) * 18;
          break;
        case 'giggle':
          T.rot += Math.sin(e / 40) * 2.5 * bell(p);
          T.lidTL = T.lidTR = Math.max(T.lidTL, 0);
          T.lidB = Math.max(T.lidB, 0.6 * bell(p));
          T.smile = 1;
          T.open = Math.max(T.open, 0.25 * bell(p) * (0.6 + 0.4 * Math.sin(e / 55)));
          T.blush = Math.max(T.blush, 0.6);
          break;
        case 'shrug':
          T.armL = 18 + 40 * bell(p);
          T.armR = -18 - 40 * bell(p);
          T.tilt += 9 * bell(p);
          T.browY += 0.6 * bell(p);
          T.smile = 0.2;
          T.y += 4 * bell(p);
          break;
        case 'clap': {
          const c = Math.abs(Math.sin(p * Math.PI * 5));
          T.armL = 18 + (-58 - 18) * bell(p) + c * 22 * bell(p);
          T.armR = -18 + (58 + 18) * bell(p) - c * 22 * bell(p);
          T.smile = 1;
          T.lidB = Math.max(T.lidB, 0.3);
          break;
        }
        case 'celebrate':
          T.armL = 18 + (140 - 18) * bell(Math.min(1, p * 1.3));
          T.armR = -18 - (140 - 18) * bell(Math.min(1, p * 1.3));
          T.y -= Math.abs(Math.sin(p * Math.PI * 3)) * 30 * (1 - p);
          T.smile = 1;
          T.open = Math.max(T.open, 0.35 * bell(p));
          T.eye = 1.08;
          T.browY = 0.6;
          break;
        case 'peek':
          T.x += 16 * bell(p);
          T.rot += 6 * bell(p);
          T.tilt += -14 * bell(p);
          T.gx = -0.9;
          T.gy = 0.1;
          T.eye = 1.06;
          break;
        case 'think':
          T.armR = -18 + (128 + 18) * bell(Math.min(1, p * 1.25));
          T.gx = 0.65;
          T.gy = -0.7;
          T.browAsym = 0.5;
          T.smile = 0.05;
          T.wide = 0.7;
          break;
        case 'hammer':
          T.tool = 1;
          T.armL = -66 + Math.sin(e / 70) * 3;
          break;
        case 'yawn':
          T.open = Math.max(T.open, 0.75 * bell(p));
          T.wide = 0.8;
          T.lidTL = T.lidTR = Math.max(T.lidTL, 0.75 * bell(p));
          T.armL = 18 + 120 * bell(p);
          T.armR = -18 - 120 * bell(p);
          T.tilt += -6 * bell(p);
          T.y += 6 * bell(p);
          break;
      }
    }

    // talking: mouth follows the real audio and smoothly crossfades back to idle on barge-in
    const talking = this.talking;
    const lvTarget = talking ? clamp(this.voiceLevel * 1.6, 0, 1) : 0;
    const att = lvTarget > this.levelS ? 1 - Math.exp(-dt / 0.035) : 1 - Math.exp(-dt / 0.09);
    this.levelS += (lvTarget - this.levelS) * att;
    this.brightS += ((talking ? this.voiceBright : 0.5) - this.brightS) * (1 - Math.exp(-dt / 0.12));
    this.talkMix += ((talking ? 1 : 0) - this.talkMix) * (1 - Math.exp(-dt / (talking ? 0.035 : 0.085)));
    if (talking || this.talkMix > 0.005 || this.levelS > 0.005) {
      const mix = this.talkMix;
      const floor = clamp(this.levelS * 6, 0, 1);
      let openTalk = (0.08 * floor + this.levelS * 0.7) * mix;
      let wideTalk = 0.8 + this.brightS * 0.5;
      if (this.vis.active) {
        const [l, m, h] = this.vis.b;
        const sum = l + m + h + 1e-3;
        const voiced = sum > 0.06 ? clamp((sum - 0.06) / 0.2, 0, 1) : 0;
        const tilt = (h - l) / sum;
        const ee = clamp(tilt * 1.8, 0, 1) * voiced;
        const oo = clamp(-tilt * 1.8 - 0.1, 0, 1) * voiced;
        const kOpen = 1 - Math.exp(-dt / 0.05);
        const kShape = 1 - Math.exp(-dt / 0.07);
        const tOpen = this.levelS * (0.55 + 0.35 * (m / sum)) * (1 - 0.35 * ee);
        const tWide = 1 + 0.3 * ee - 0.32 * oo;
        this.vis.open += (tOpen - this.vis.open) * kOpen;
        this.vis.wide += (tWide - this.vis.wide) * kShape;
        this.vis.smile += (0.14 * ee - this.vis.smile) * kShape;
        openTalk = (0.04 * floor + this.vis.open * 0.85) * mix;
        wideTalk = this.vis.wide;
        T.smile += this.vis.smile * mix;
      }
      T.open = Math.max(T.open, openTalk);
      T.wide = lerp(T.wide, wideTalk, mix * smooth(Math.max(this.levelS * 4, mix * 0.6)));
      T.nod += this.levelS * 3.5 * mix;
      T.tilt += Math.sin(t * 2.3) * 2 * mix;
      T.browY += this.levelS * 0.25 * mix;
    } else if (this.vis.active) {
      this.vis.active = false;
      this.vis.open = 0;
      this.vis.wide = 1;
      this.vis.smile = 0;
    }

    // natural double-blinks
    if (now > this.nextBlink) {
      this.blinkAt = now;
      this.blinkDouble = Math.random() < 0.18;
      this.nextBlink = now + rnd(2400, 5800) * (this.mode === 'sleepy' || this.bedtime ? 1.5 : 1);
    }
    const bt = (now - this.blinkAt) / 1000;
    const slow = this.mode === 'sleepy' || this.bedtime ? 1.6 : 1;
    let blink = blinkCurve(bt / slow);
    if (this.blinkDouble && bt > 0.24 * slow) blink = Math.max(blink, blinkCurve((bt - 0.24 * slow) / slow));
    // ear twitches
    if (now > this.nextTwitch) {
      this.twitch = { side: Math.random() < 0.5 ? 'L' : 'R', at: now };
      this.nextTwitch = now + rnd(5000, 12000);
    }
    if (this.twitch && now - this.twitch.at < 350) {
      const k = Math.sin(((now - this.twitch.at) / 350) * Math.PI * 2) * 10;
      if (this.twitch.side === 'L') T.earL -= k;
      else T.earR += k;
    }

    for (const k in T) if (s[k]) s[k].t = T[k];
    const v = {};
    for (const k in s) v[k] = s[k].step(dt);
    v.lidTL = clamp(Math.max(v.lidTL, blink), 0, 1);
    v.lidTR = clamp(Math.max(v.lidTR, blink), 0, 1);
    this.render(v, dt, now);
  }

  _attr(node, name, val) {
    let map = this._attrCache.get(node);
    if (!map) {
      map = Object.create(null);
      this._attrCache.set(node, map);
    }
    if (map[name] === val) return;
    map[name] = val;
    node.setAttribute(name, val);
  }

  render(v, dt, now) {
    const E = this.el;
    const f = (n) => n.toFixed(2);
    const set = (node, name, val) => this._attr(node, name, val);
    const br = Math.max(-0.5, v.chest || 0);
    set(E.root, 'transform', `translate(${f(v.x)} ${f(v.y)}) rotate(${f(v.rot)} 0 230) translate(0 230) scale(${f(v.sx)} ${f(v.sy)}) translate(0 -230)`);
    const shadowK = 1 - clamp(-v.y / 80, 0, 0.5);
    set(E.shadow, 'rx', f(128 * shadowK));
    set(E.shadow, 'opacity', f(0.17 * shadowK));
    const chestTf = `translate(0 ${f(-br * 1.2)}) translate(0 225) scale(${f(1 + br * 0.015)} ${f(1 + br * 0.02)}) translate(0 -225)`;
    set(E.body, 'transform', chestTf);
    set(E.belly, 'transform', chestTf);
    set(E.outfitBody, 'transform', chestTf);
    set(E.scarf, 'transform', `translate(0 ${f(-br * 2.1)})`);
    set(E.head, 'transform', `translate(${f(v.turn * 5)} ${f(v.nod)}) rotate(${f(v.tilt)} 0 30) translate(0 18) scale(.91) translate(0 -18)`);
    set(E.face, 'transform', `translate(${f(v.turn * 9 + v.gx * 2)} ${f(v.gy * 2)})`);
    set(E.earL, 'transform', `translate(${f(-84 - v.turn * 4)} -158) rotate(${f(v.earL)} 20 30)`);
    set(E.earR, 'transform', `translate(${f(84 - v.turn * 4)} -158) rotate(${f(v.earR)} -20 30)`);
    set(E.armL, 'transform', `translate(-94 ${f(66 - br * 1.4)}) rotate(${f(v.armL)})`);
    set(E.armR, 'transform', `translate(94 ${f(66 - br * 1.4)}) rotate(${f(v.armR)})`);
    set(E.scarfTail, 'transform', `translate(44 ${f(58 - br * 2.1)}) rotate(${f(-v.rot * 0.8 + Math.sin(now / 700) * 1.5)} 10 0)`);
    set(E.hardhat, 'opacity', f(clamp(v.hat, 0, 1)));
    set(E.hardhat, 'transform', `translate(0 ${f((1 - clamp(v.hat, 0, 1)) * -10)})`);
    set(E.nightcap, 'opacity', f(clamp(v.cap, 0, 1)));
    if (this.outfit?.head) set(E.outfitHead, 'opacity', f(1 - clamp(v.cap, 0, 1)));
    set(E.nightcap, 'transform', `translate(0 ${f((1 - clamp(v.cap, 0, 1)) * -40)})`);
    set(E.tool, 'opacity', f(clamp(v.tool, 0, 1)));

    // eyes
    const es = clamp(v.eye, 0.8, 1.3);
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? -44 : 44;
      set(E['eye' + side], 'transform', `translate(${f(sx + v.gx * 3.5)} ${f(-92 + v.gy * 2.5)}) scale(${f(es)})`);
      set(E['ball' + side], 'transform', `translate(${f(v.gx * 1.6)} ${f(v.gy * 1.6)})`);
      set(E['glint' + side], 'transform', `translate(${f(-v.gx * 0.8)} ${f(-v.gy * 0.8)})`);
      const lt = side === 'L' ? v.lidTL : v.lidTR;
      const top = -13 + lt * 25; // lid edge y
      set(E['lidT' + side], 'd', `M-14 -17 L14 -17 L14 ${f(top)} Q0 ${f(top + 4 * (1 - lt * 0.6))} -14 ${f(top)} Z`);
      const bot = 13 - clamp(v.lidB, 0, 1) * 15;
      set(E['lidB' + side], 'd', `M-14 17 L14 17 L14 ${f(bot)} Q0 ${f(bot - 8 * clamp(v.lidB, 0, 1) - 1)} -14 ${f(bot)} Z`);
      set(E['lash' + side], 'd', lt > 0.45 ? `M-10 ${f(top + 0.5)} Q0 ${f(top + 4 * (1 - lt * 0.6) + 0.5)} 10 ${f(top + 0.5)}` : '');
    }
    // brows
    const by = -114 - v.browY * 7;
    const tl = v.browTilt * 5.5;
    const as = v.browAsym * 5.5;
    set(E.browL, 'd', `M-56 ${f(by - tl + as)} Q-44 ${f(by - 4 - as * 0.4)} -32 ${f(by + tl + as)}`);
    set(E.browR, 'd', `M32 ${f(by + tl - as)} Q44 ${f(by - 4 + as * 0.4)} 56 ${f(by - tl - as)}`);
    const bl = clamp(v.blush, 0, 1);
    set(E.blushL, 'opacity', f(Math.max(0, bl - 0.2) * 0.45));
    set(E.blushR, 'opacity', f(Math.max(0, bl - 0.2) * 0.45));

    // mouth
    const open = clamp(v.open, 0, 1);
    const w = 12.5 * clamp(v.wide, 0.55, 1.5);
    const sm = clamp(v.smile, -1, 1);
    const cy = 2 - sm * 7;
    const mid = 6 + sm * 2.5;
    if (open < 0.05) {
      set(E.mouthLine, 'd', `M${f(-w)} ${f(cy)} Q${f(-w * 0.48)} ${f(mid + sm * 2)} 0 0.5 Q${f(w * 0.48)} ${f(mid + sm * 2)} ${f(w)} ${f(cy)}`);
      set(E.mouthFill, 'd', '');
      set(E.mouthClipPath, 'd', '');
      set(E.tongue, 'opacity', '0');
    } else {
      const depth = 4 + open * 22;
      const d = `M${f(-w)} ${f(cy)} Q${f(-w * 0.48)} ${f(mid * 0.7)} 0 1 Q${f(w * 0.48)} ${f(mid * 0.7)} ${f(w)} ${f(cy)} C${f(w * 0.9)} ${f(cy + depth * 1.15)} ${f(-w * 0.9)} ${f(cy + depth * 1.15)} ${f(-w)} ${f(cy)} Z`;
      set(E.mouthFill, 'd', d);
      set(E.mouthClipPath, 'd', d);
      set(E.mouthLine, 'd', d);
      set(E.tongue, 'opacity', '1');
      set(E.tongue, 'cy', f(cy + depth * 0.78));
      set(E.tongue, 'rx', f(w * 0.58));
      set(E.tongue, 'ry', f(depth * 0.36 + 2));
    }
    if (v.tongue > 0.5 && open >= 0.05) set(E.tongue, 'cy', f(cy + 5 + open * 28 * 0.9));

    // particles
    const alive = [];
    for (const p of this.particles) {
      const age = now - p.born;
      if (age < 0) {
        alive.push(p);
        continue;
      }
      if (age > p.life) {
        p.node.remove();
        continue;
      }
      const k = age / p.life;
      p.vy += (p.g || 0) * dt;
      p.x += p.vx * dt + (p.wob ? Math.sin(age / 220) * 0.6 : 0);
      p.y += p.vy * dt;
      p.r += p.vr * dt;
      let op = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.65) / 0.35);
      if (p.twinkle) op *= 0.5 + 0.5 * Math.sin(age / 90);
      let sc = p.s;
      if (p.pulse) sc *= 0.85 + 0.15 * Math.sin(age / 120);
      p.node.setAttribute('opacity', f(clamp(op, 0, 1)));
      p.node.setAttribute('transform', `translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.r)}) scale(${f(sc)})`);
      alive.push(p);
    }
    this.particles = alive;

    // Too slow on this device? Drop the fur filter.
    if (this.furOn && this.frameMs > 34 && now - this.t0 > 4000) {
      this.setFur(false);
      this.autoLite = true;
    }
  }
}
