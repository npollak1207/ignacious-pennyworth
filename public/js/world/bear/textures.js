// Procedural textures for the bear, computed into typed arrays at start-up (no images, no network):
// mohair strand masks for the fur shells, felt for the paw pads, satin-stitched thread for the nose,
// knitted rib for scarves and hats, brushed flannel for the nightcap, and woven patterns for outfits.
import * as THREE from '../../../vendor/three/three.module.js';
import { rng, clamp } from './util.js';

function dataTex(data, w, h, { srgb = false, mips = true, repeat = true, nearest = false } = {}) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = mips;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Height field -> tangent-space normal map (RGBA bytes). strength scales the slopes.
function normalsFrom(hgt, w, h, strength, out = new Uint8Array(w * h * 4)) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xl = hgt[y * w + ((x - 1 + w) % w)], xr = hgt[y * w + ((x + 1) % w)];
      const yu = hgt[((y - 1 + h) % h) * w + x], yd = hgt[((y + 1) % h) * w + x];
      let nx = (xl - xr) * strength, ny = (yd - yu) * strength;
      const l = Math.hypot(nx, ny, 1);
      const i = (y * w + x) * 4;
      out[i] = ((nx / l) * 0.5 + 0.5) * 255;
      out[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      out[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

// Tileable value noise on a grid of `cells` (for fuzz and fibres).
function valueNoise(w, h, cells, seed) {
  const r = rng(seed);
  const g = new Float32Array(cells * cells).map(() => r());
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * cells, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * cells, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
      const a = g[(iy % cells) * cells + (ix % cells)], b = g[(iy % cells) * cells + ((ix + 1) % cells)];
      const c = g[((iy + 1) % cells) * cells + (ix % cells)], d = g[((iy + 1) % cells) * cells + ((ix + 1) % cells)];
      out[y * w + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

// Mohair strands: R = strand height (a tapered cone, so higher shells see thinner strands), G and B = per-strand
// random values (colour and lustre variation). A jittered grid keeps the pile dense and even.
export function furStrands(size = 256, cells = 34, seed = 7) {
  const r = rng(seed);
  const N = cells;
  const sx = new Float32Array(N * N), sy = new Float32Array(N * N), len = new Float32Array(N * N);
  const rad = new Float32Array(N * N), c1 = new Float32Array(N * N), c2 = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    sx[i] = 0.15 + r() * 0.7;
    sy[i] = 0.15 + r() * 0.7;
    len[i] = 0.62 + r() * 0.38;
    rad[i] = 0.55 + r() * 0.35;
    c1[i] = r();
    c2[i] = r();
  }
  const data = new Uint8Array(size * size * 4);
  const cs = size / N;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = x / cs, gy = y / cs;
      const ix = Math.floor(gx), iy = Math.floor(gy);
      let best = 0, bi = 0, base = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const cx = ix + ox, cy = iy + oy;
          const k = ((cy + N) % N) * N + ((cx + N) % N);
          const dx = gx - (cx + sx[k]), dy = gy - (cy + sy[k]);
          const d = Math.sqrt(dx * dx + dy * dy) / rad[k];
          if (d < 1) {
            const v = len[k] * Math.pow(1 - d, 0.55);
            if (v > best) {
              best = v;
              bi = k;
            }
          }
          base = Math.max(base, 1 - d);
        }
      }
      const i = (y * size + x) * 4;
      data[i] = clamp(best, 0, 1) * 255;
      data[i + 1] = c1[bi] * 255;
      data[i + 2] = c2[bi] * 255;
      data[i + 3] = 255;
    }
  }
  // No mipmaps: averaging would melt the strands into a bald haze at a distance.
  return dataTex(data, size, size, { mips: false });
}

// Felt for the paw and foot pads: fine fibres, a soft cushion bulge toward the centre, and a running stitch
// around the edge. UV (0.5, 0.5) is the pad centre, radius 0.5 its edge.
export function felt(size = 256) {
  const n1 = valueNoise(size, size, 64, 3);
  const n2 = valueNoise(size, size, 16, 5);
  const hgt = new Float32Array(size * size);
  const col = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size - 0.5, v = (y + 0.5) / size - 0.5;
      const r = Math.hypot(u, v) * 2;
      const ang = Math.atan2(v, u);
      // running stitch ring at r = 0.84: dashes along the angle
      const ring = Math.exp(-(((r - 0.84) / 0.025) ** 2));
      const dash = Math.cos(ang * 22) > -0.1 ? 1 : 0;
      const stitch = ring * dash;
      const groove = Math.exp(-(((r - 0.84) / 0.05) ** 2)) * (1 - dash) * 0.5;
      const k = y * size + x;
      hgt[k] = n1[k] * 0.35 + n2[k] * 0.25 + stitch * 0.9 - groove * 0.4;
      const fib = 0.9 + n1[k] * 0.16 + n2[k] * 0.08;
      const i = k * 4;
      // felt: oat-cream; thread: warm brown
      const t = clamp(stitch * 1.3, 0, 1);
      col[i] = (229 * fib) * (1 - t) + 112 * t;
      col[i + 1] = (209 * fib) * (1 - t) + 78 * t;
      col[i + 2] = (176 * fib) * (1 - t) + 52 * t;
      col[i + 3] = 255;
    }
  }
  return { map: dataTex(col, size, size, { srgb: true, repeat: false }), normalMap: dataTex(normalsFrom(hgt, size, size, 2.2), size, size, { repeat: false }) };
}

// Satin stitches for the embroidered nose: parallel threads running along V, each slightly bowed, with the
// twist of the floss showing as fine diagonal ridges.
export function satin(size = 128, threads = 26) {
  const hgt = new Float32Array(size * size);
  const r = rng(11);
  const wob = Array.from({ length: threads + 2 }, () => r() * 0.4 - 0.2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const bow = Math.sin(v * Math.PI) * 0.15;
      const f = u * threads + bow;
      const ti = Math.floor(f);
      const fr = f - ti + wob[(ti + threads) % threads] * 0.15;
      const prof = Math.sin(clamp(fr, 0, 1) * Math.PI); // round thread cross-section
      const twist = 0.5 + 0.5 * Math.sin((v * 46 + fr * 3) * Math.PI * 2);
      hgt[y * size + x] = Math.pow(prof, 0.7) * (0.85 + twist * 0.15);
    }
  }
  return dataTex(normalsFrom(hgt, size, size, 3.5), size, size);
}

// Generic yarn and cloth textures. pattern: rib | cable | stripes | plain | plaid | gingham | dots | fairisle |
// tweed | herringbone | velvet | corduroy | floral | flannel. Colours are THREE.Color-compatible values.
// Returns { map, normalMap, roughness, sheen } tuned per cloth. Results are cached by key.
const cache = new Map();
export function cloth(pattern = 'plain', c1 = '#2f5a43', c2 = '#e8dcc4', { size = 256, knit = null } = {}) {
  const key = `${pattern}|${c1}|${c2}|${size}|${knit}`;
  if (cache.has(key)) return cache.get(key);
  const A = new THREE.Color(c1), B = new THREE.Color(c2);
  // work in sRGB bytes; the texture is tagged sRGB
  const a = [A.r * 255, A.g * 255, A.b * 255].map((v) => v);
  const b = [B.r * 255, B.g * 255, B.b * 255];
  const S = size;
  const hgt = new Float32Array(S * S);
  const col = new Uint8Array(S * S * 4);
  const fuzz = valueNoise(S, S, 64, 21);
  const fuzz2 = valueNoise(S, S, 12, 22);
  const isKnit = knit ?? ['rib', 'cable', 'stripes', 'fairisle', 'plain'].includes(pattern);
  const r = rng(pattern.length * 13 + 5);
  const dotsR = Array.from({ length: 64 }, () => r());
  let rough = 0.85, sheen = 0.6;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = y * S + x;
      const u = x / S, v = y / S;
      let mix = 0; // 0 = colour 1, 1 = colour 2
      let hh = 0;
      let shade = 1;
      if (isKnit) {
        // knit stockinette: columns of interlocking V stitches (16 x 20 per tile)
        const cols = 16, rows = 20;
        const fx = u * cols, fy = v * rows;
        const cx = fx - Math.floor(fx), cy = fy - Math.floor(fy);
        const side = cx < 0.5 ? -1 : 1;
        const lx = (cx - 0.5) * 2 * side; // 0 at centre line, 1 at cell edge
        const along = cy + lx * 0.55; // slanted leg
        const legC = lx - 0.5;
        const leg = Math.max(0, 1 - (legC / 0.48) ** 2) * (0.75 + 0.25 * Math.sin(clamp((along % 1) + 0.0, 0, 1) * Math.PI));
        const ply = 0.88 + 0.12 * Math.sin((along * 5 + lx * 2) * Math.PI * 2);
        hh = leg * ply;
        if (pattern === 'rib') {
          const ribCol = Math.floor(fx) % 4;
          if (ribCol >= 2) hh *= 0.45; // purl columns sit back
          shade = ribCol >= 2 ? 0.78 : 1;
        }
        if (pattern === 'cable') {
          const band = Math.floor(fx / 4) % 2;
          if (band === 1) {
            const cxx = (fx % 4) / 4, cyy = (fy % 6) / 6;
            const tw = Math.abs(cxx - 0.5 - 0.35 * Math.sin(cyy * Math.PI * 2));
            hh = hh * 0.6 + Math.max(0, 1 - tw / 0.3) * 0.8;
            shade = 0.85 + 0.25 * Math.max(0, 1 - tw / 0.3);
          } else shade = 0.82;
        }
        if (pattern === 'stripes') mix = Math.floor(v * 4) % 2;
        if (pattern === 'dots') {
          // Swiss-darned spots: single contrasting stitches on a staggered grid
          const ix = Math.floor(fx), iy = Math.floor(fy);
          mix = (ix % 8 === 2 && iy % 10 === 2) || (ix % 8 === 6 && iy % 10 === 7) ? 1 : 0;
        }
        if (pattern === 'fairisle') {
          const ix = Math.floor(fx), iy = Math.floor(fy);
          const band = iy % 10;
          if (band === 0 || band === 9) mix = 1;
          else if (band >= 3 && band <= 6) {
            const m = [[0, 1, 1, 0], [1, 0, 0, 1], [1, 0, 0, 1], [0, 1, 1, 0]];
            mix = m[band - 3][ix % 4];
          } else if (band === 1 || band === 8) mix = ix % 2;
        }
        hh = hh * 0.85 + fuzz[k] * 0.15;
        shade *= 0.62 + 0.45 * hh;
        rough = 0.9;
        sheen = 0.8;
      } else {
        // woven cloth
        const tw = 96;
        const wx = Math.sin(u * tw * Math.PI * 2), wy = Math.sin(v * tw * Math.PI * 2);
        const over = (Math.floor(u * tw * 2) + Math.floor(v * tw * 2)) % 2;
        hh = (over ? wx : wy) * 0.25 + fuzz[k] * 0.3 + 0.5;
        shade = 0.9 + 0.1 * hh;
        if (pattern === 'plaid') {
          const s1 = (Math.floor(u * 8) % 4 === 0 ? 1 : 0) + (Math.floor(v * 8) % 4 === 0 ? 1 : 0);
          const thin = (Math.abs(((u * 8) % 1) - 0.5) < 0.06 ? 1 : 0) + (Math.abs(((v * 8) % 1) - 0.5) < 0.06 ? 1 : 0);
          mix = clamp(s1 * 0.45 + thin * 0.3, 0, 1);
          shade *= 1 - (Math.floor(u * 4) % 2) * 0.08 - (Math.floor(v * 4) % 2) * 0.08;
        } else if (pattern === 'gingham') {
          const g = (Math.floor(u * 12) % 2) + (Math.floor(v * 12) % 2);
          mix = g * 0.5;
        } else if (pattern === 'dots') {
          const n = 8;
          const gx = u * n, gy = v * n + (Math.floor(u * n) % 2) * 0.5;
          const d = Math.hypot((gx % 1) - 0.5, (gy % 1) - 0.5);
          mix = d < 0.2 ? 1 : d < 0.24 ? (0.24 - d) / 0.04 : 0;
        } else if (pattern === 'tweed') {
          const fleck = fuzz[k] > 0.78 ? 1 : 0;
          const r2 = dotsR[(x * 7 + y * 13) % 64];
          mix = fleck * 0.8 + (r2 > 0.97 ? 0.6 : 0);
          shade *= 0.85 + fuzz2[k] * 0.3;
          hh = fuzz[k] * 0.8 + ((x + y) % 3) * 0.1;
          rough = 0.95;
        } else if (pattern === 'herringbone') {
          const col8 = Math.floor(u * 16);
          const dir = col8 % 2 ? 1 : -1;
          const diag = (v * 48 + u * 48 * dir) % 1;
          hh = Math.sin(diag * Math.PI * 2) * 0.5 + 0.5;
          mix = hh > 0.6 ? 0.35 : 0;
          shade = 0.82 + hh * 0.22;
        } else if (pattern === 'velvet') {
          hh = fuzz[k] * 0.4 + fuzz2[k] * 0.3;
          shade = 0.92 + fuzz2[k] * 0.12;
          rough = 0.7;
          sheen = 1.0;
        } else if (pattern === 'corduroy') {
          const w = (u * 24) % 1;
          hh = Math.pow(Math.sin(w * Math.PI), 0.6);
          shade = 0.7 + hh * 0.35;
          sheen = 0.9;
        } else if (pattern === 'floral') {
          const n = 5;
          const gx = u * n, gy = v * n + (Math.floor(u * n) % 2) * 0.5;
          const px = (gx % 1) - 0.5, py = (gy % 1) - 0.5;
          const rr = Math.hypot(px, py), an = Math.atan2(py, px);
          const petal = 0.17 + 0.07 * Math.cos(an * 5);
          if (rr < 0.06) mix = 0.6;
          else if (rr < petal) mix = 1;
          shade *= rr < 0.06 ? 0.8 : 1;
        } else if (pattern === 'flannel') {
          // brushed twill with a soft nap
          const diag = ((u + v) * 64) % 1;
          hh = Math.sin(diag * Math.PI * 2) * 0.2 + fuzz[k] * 0.5 + fuzz2[k] * 0.3;
          shade = 0.9 + fuzz[k] * 0.1 + fuzz2[k] * 0.08;
          rough = 0.95;
          sheen = 0.9;
        } else if (pattern === 'stripes') {
          mix = Math.floor(v * 6) % 2;
        }
      }
      hgt[k] = hh;
      const i = k * 4;
      const fz = 0.95 + fuzz[k] * 0.1;
      col[i] = clamp((a[0] * (1 - mix) + b[0] * mix) * shade * fz, 0, 255);
      col[i + 1] = clamp((a[1] * (1 - mix) + b[1] * mix) * shade * fz, 0, 255);
      col[i + 2] = clamp((a[2] * (1 - mix) + b[2] * mix) * shade * fz, 0, 255);
      col[i + 3] = 255;
    }
  }
  const out = {
    map: dataTex(col, S, S, { srgb: true }),
    normalMap: dataTex(normalsFrom(hgt, S, S, isKnit ? 3 : 1.2), S, S),
    roughness: rough,
    sheen,
  };
  cache.set(key, out);
  return out;
}

// The page of his notebook: faint ruled lines and a few lines of looping handwriting.
export function notebookPage(w = 128, h = 160) {
  const c = new Uint8Array(w * h * 4);
  const r = rng(91);
  const ink = [];
  for (let line = 0; line < 7; line++) {
    let x = 14 + r() * 6;
    const yb = 26 + line * 17;
    const end = line === 6 ? 60 : 106 - r() * 14;
    while (x < end) {
      ink.push([x, yb + Math.sin(x * 0.6) * 2.2 - 3, 1.2 + r() * 0.5]);
      x += 0.7;
      if (r() < 0.04) x += 4;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let R = 244, G = 236, Bc = 218;
      if ((y - 26) % 17 === 0 && y > 20 && y < 140) {
        R -= 30;
        G -= 18;
        Bc -= 4;
      }
      c[i] = R;
      c[i + 1] = G;
      c[i + 2] = Bc;
      c[i + 3] = 255;
    }
  }
  for (const [x, y, s] of ink) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const px = Math.round(x + dx), py = Math.round(y + dy);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const d = Math.hypot(dx, dy);
        if (d > s) continue;
        const i = (py * w + px) * 4;
        c[i] = 40;
        c[i + 1] = 52;
        c[i + 2] = 86;
      }
    }
  }
  return dataTex(c, w, h, { srgb: true, repeat: false });
}

// Particle sprite atlas (4 x 2 cells): heart, sparkle, note, z, dot, confetti, star, soft glow.
export function particleAtlas(cell = 64) {
  const W = cell * 4, H = cell * 2;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const at = (i) => [(i % 4) * cell, Math.floor(i / 4) * cell];
  const C = cell / 2;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  // 0 heart: felt heart with a soft inner highlight
  {
    const [x, y] = at(0);
    g.save();
    g.translate(x + C, y + C + 4);
    g.scale(cell / 64, cell / 64);
    const p = new Path2D('M0 18 C-22 2 -30 -10 -20 -21 C-12 -29 -3 -25 0 -16 C3 -25 12 -29 20 -21 C30 -10 22 2 0 18 Z');
    const gr = g.createRadialGradient(-8, -12, 2, 0, -4, 30);
    gr.addColorStop(0, '#f2b9b0');
    gr.addColorStop(0.5, '#c9675f');
    gr.addColorStop(1, '#8f3d3b');
    g.fillStyle = gr;
    g.fill(p);
    g.restore();
  }
  // 1 sparkle: four-point star with glow
  {
    const [x, y] = at(1);
    g.save();
    g.translate(x + C, y + C);
    const gl = g.createRadialGradient(0, 0, 0, 0, 0, C);
    gl.addColorStop(0, 'rgba(255,244,214,0.9)');
    gl.addColorStop(0.25, 'rgba(255,226,160,0.35)');
    gl.addColorStop(1, 'rgba(255,220,150,0)');
    g.fillStyle = gl;
    g.fillRect(-C, -C, cell, cell);
    g.fillStyle = '#fff7e2';
    g.beginPath();
    const s = C * 0.9;
    g.moveTo(0, -s);
    g.quadraticCurveTo(3, -3, s, 0);
    g.quadraticCurveTo(3, 3, 0, s);
    g.quadraticCurveTo(-3, 3, -s, 0);
    g.quadraticCurveTo(-3, -3, 0, -s);
    g.fill();
    g.restore();
  }
  // 2 note
  {
    const [x, y] = at(2);
    g.save();
    g.translate(x + C, y + C);
    g.scale(cell / 64, cell / 64);
    g.fillStyle = '#5b4a3e';
    g.beginPath();
    g.ellipse(-8, 14, 10, 7, -0.4, 0, Math.PI * 2);
    g.fill();
    g.fillRect(0, -22, 4, 37);
    g.beginPath();
    g.moveTo(4, -22);
    g.quadraticCurveTo(20, -16, 18, -2);
    g.quadraticCurveTo(14, -12, 4, -12);
    g.fill();
    g.restore();
  }
  // 3 z
  {
    const [x, y] = at(3);
    g.save();
    g.fillStyle = '#7d8aa3';
    g.font = `italic ${cell * 0.8}px Georgia, serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('z', x + C, y + C - 2);
    g.restore();
  }
  // 4 dot (thought bubble)
  {
    const [x, y] = at(4);
    g.save();
    g.translate(x + C, y + C);
    const gr = g.createRadialGradient(-6, -8, 2, 0, 0, C * 0.8);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(1, '#e6dccb');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, C * 0.72, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(150,128,100,0.6)';
    g.lineWidth = 2;
    g.stroke();
    g.restore();
  }
  // 5 confetti (white; tinted per particle)
  {
    const [x, y] = at(5);
    g.fillStyle = '#ffffff';
    g.fillRect(x + C - 20, y + C - 9, 40, 18);
  }
  // 6 star (brass)
  {
    const [x, y] = at(6);
    g.save();
    g.translate(x + C, y + C);
    g.fillStyle = '#e2c27d';
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? C * 0.38 : C * 0.85;
      const an = -Math.PI / 2 + (i * Math.PI) / 5;
      g.lineTo(Math.cos(an) * rr, Math.sin(an) * rr);
    }
    g.closePath();
    g.fill();
    g.restore();
  }
  // 7 soft glow
  {
    const [x, y] = at(7);
    const gl = g.createRadialGradient(x + C, y + C, 0, x + C, y + C, C);
    gl.addColorStop(0, 'rgba(255,255,255,0.9)');
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl;
    g.fillRect(x, y, cell, cell);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Soft contact shadow under the bear (a blurred ellipse, alpha only).
export function contactShadow(size = 128) {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1, v = (y + 0.5) / size * 2 - 1;
      const r = Math.hypot(u, v);
      const a = Math.pow(clamp(1 - r, 0, 1), 1.8);
      const i = (y * size + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = 0;
      d[i + 3] = a * 255;
    }
  }
  return dataTex(d, size, size, { repeat: false });
}
