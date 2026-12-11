// A little light transport the renderer does not do by itself, folded into the room's materials:
// soft occlusion where the floor meets the wall, under the shelf, deep in the window reveal and under the bear
// where he sits, light that thins out away from the window, and warm light bounced up from the sunlit patch
// on the floor. All analytic (world-space), so it costs a few instructions per pixel and no extra passes.
import { THREE } from './util.js';
import { L } from './arch.js';

export const AO = {
  uBounce: { value: new THREE.Vector4(-0.2, 0, -0.5, 0.9) }, // patch centre xyz, radius
  uBounceCol: { value: new THREE.Color(0, 0, 0) },
  uShelf: { value: new THREE.Vector4(-0.2, 0.7, 0.62, 0.15) }, // x0, x1, top y, depth
  uLampPos: { value: new THREE.Vector3(1, 1, 0) },
  uLampCol: { value: new THREE.Color(0, 0, 0) },
  // where he is on the floor (x, z), how much of the soft shadow under him there is (1 sitting on the rug,
  // less standing, none up on a chair), and his height off the floor
  uBear: { value: new THREE.Vector4(0, 0, 1, 0) },
};

const COMMON = /* glsl */ `
uniform vec4 uBounce;
uniform vec3 uBounceCol;
uniform vec4 uShelf;
uniform vec4 uBear;
varying vec3 vRoomW;
float roomAO(vec3 p, vec3 n){
  float ao = 1.;
  float wz = ${L.WZ.toFixed(3)};
  // the floor meets the wall
  ao *= 1. - .5 * exp(-max(p.z - wz, 0.) / .09) * exp(-max(p.y, 0.) / .1);
  // under the bear
  vec2 b = vec2((p.x - uBear.x) / .2, (p.z - uBear.y + .01) / .16);
  ao *= 1. - .62 * uBear.z * exp(-dot(b, b) * 1.6) * exp(-max(p.y - uBear.w, 0.) / .025);
  // the wall just under the shelf, and the shelf's own underside
  float sx = smoothstep(uShelf.x - .05, uShelf.x + .03, p.x) * smoothstep(uShelf.y + .05, uShelf.y - .03, p.x);
  float below = uShelf.z - .04 - p.y;
  ao *= 1. - .35 * sx * step(0., below) * exp(-below / .07) * exp(-max(p.z - wz, 0.) / .12);
  // deep in the window reveal
  if (p.z < wz && p.y > ${(L.Y0 - 0.05).toFixed(3)}) ao *= .72 + .28 * smoothstep(${L.GLASS.toFixed(3)}, wz, p.z);
  // light thins out with distance from the window (most bounce comes from the sunlit middle of the room)
  float wx = ${((L.X0 + L.X1) / 2).toFixed(3)};
  ao *= 1. - .32 * smoothstep(.2, 2.4, abs(p.x - wx) - .3);
  ao *= 1. - .25 * smoothstep(.8, 2.4, p.y);
  return clamp(ao, 0., 1.);
}
// the reveal's side faces sit right beside the window's area light and would glow: tone them down
float revealDim(vec3 p, vec3 n){
  float inside = step(p.z, ${L.WZ.toFixed(3)} - .004) * step(${(L.Y0 - 0.02).toFixed(3)}, p.y);
  return 1. - .62 * inside * smoothstep(.5, .8, max(abs(n.x), -n.y));
}
vec3 floorBounce(vec3 p, vec3 n){
  vec3 d = uBounce.xyz - p;
  float dist = length(d);
  float lam = max(dot(n, d / max(dist, 1e-3)), 0.) * .7 + .3;
  return uBounceCol * lam / (1. + dist * dist / (uBounce.w * uBounce.w));
}
`;

// direct = how much of the occlusion also shades direct light (0 for things lit mostly by their own lamps)
export function patchAO(mat, { direct = 0.45, bounce = 1, key = 'ao' } = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    Object.assign(sh.uniforms, AO);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoomW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRoomW = (modelMatrix * vec4(transformed, 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        {
          vec3 wn = inverseTransformDirection(normal, viewMatrix);
          float rao = roomAO(vRoomW, wn);
          reflectedLight.indirectDiffuse *= rao;
          reflectedLight.indirectSpecular *= mix(1., rao, .8);
          reflectedLight.directDiffuse *= mix(1., rao, ${direct.toFixed(2)}) * revealDim(vRoomW, wn);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * floorBounce(vRoomW, wn) * ${bounce.toFixed(2)} * mix(1., rao, .6);
        }`,
      );
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|${key}|${direct}|${bounce}`;
  mat.needsUpdate = true;
  return mat;
}
