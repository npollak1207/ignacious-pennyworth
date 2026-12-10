// Mohair: the bear's skin is drawn twice. The base pass is the backing fabric at the roots (dark, opaque, casts
// shadows). The shell pass draws the same skinned mesh N times in one instanced draw call, each copy pushed a
// little further out along the normal (gl_InstanceID = shell). A strand mask (tapered cones in a texture,
// projected tri-planar from the rest pose so it never swims) cuts each shell down to strand cross-sections,
// with alpha-to-coverage for soft edges. Strands are combed along per-vertex directions, sag a little, and
// trail behind each bone's movement (uLag) so the pile reacts to motion. Colour runs from dark roots to sunlit
// tips; ambient light is occluded deep in the pile, and the tips catch a soft rim.
//
// Per-vertex attributes (shared by both passes):
//   furA  vec4  x = pile length (m), y = strand density scale, z = zone id (0..7, for uZone), w = lustre
//   furC  vec3  comb direction * strength (rest space): where the strands lean
//   furT  vec3  tint (linear RGB) of the fibre at mid-length
import * as THREE from '../../../vendor/three/three.module.js';

export const MAX_LAG = 32;

export function furUniforms(strands) {
  return {
    uStrands: { value: strands },
    uFreq: { value: 22 },
    uShells: { value: 16 },
    uFurScale: { value: 1 },
    uLag: { value: Array.from({ length: MAX_LAG }, () => new THREE.Vector3()) },
    uZone: { value: new Float32Array(8).fill(1) },
    uGrav: { value: 0.18 },
    uRootDark: { value: 0.42 },
    uBlush: { value: 0 },
    uBare: { value: 0 },
    uMouth: { value: new THREE.Vector3(0, 0.012, 0.2925) },
  };
}

const VERT_PARS = /* glsl */ `
attribute vec4 furA;
attribute vec3 furC;
attribute vec3 furT;
#ifdef FUR_SHELL
attribute float furS;
#endif
uniform float uShells;
uniform float uFurScale;
uniform vec3 uLag[${MAX_LAG}];
uniform float uZone[8];
uniform float uGrav;
varying vec3 vFurP;
varying vec3 vFurN;
varying vec4 vFurA;
varying vec3 vFurT;
varying float vFurH;
`;

const VERT_BEGIN = /* glsl */ `
vec3 transformed = vec3( position );
#ifdef FUR_SHELL
  float fh = ( float( gl_InstanceID ) + 1.0 ) / uShells;
#else
  float fh = 0.0;
#endif
float fzone = uZone[ int( furA.z + 0.5 ) ];
float fl = furA.x * uFurScale * fzone;
// strands rise along the normal and bend along the comb direction (more toward the tips)
transformed += normal * ( fh * fl ) + furC * ( fh * fh * fl );
#ifdef FUR_SHELL
  transformed += normal * furS * fzone;
#endif
vFurP = position;
vFurN = normal;
vFurA = furA;
vFurA.x = fl;
vFurT = furT;
vFurH = fh;
`;

const VERT_SKIN_AFTER = /* glsl */ `
#ifdef FUR_SHELL
  // inertia and gravity act on the free ends of the strands, after posing
  float fk = fh * fh * fl * 140.0;
  #ifdef USE_SKINNING
    transformed += uLag[ int( skinIndex.x + 0.5 ) ] * fk;
  #else
    transformed += uLag[ ${MAX_LAG - 1} ] * fk;
  #endif
  transformed.y -= uGrav * fk * 0.0035;
#endif
`;

const FRAG_PARS = /* glsl */ `
uniform sampler2D uStrands;
uniform float uFreq;
uniform float uRootDark;
uniform float uBlush;
uniform float uBare;
uniform vec3 uMouth;
varying vec3 vFurP;
varying vec3 vFurN;
varying vec4 vFurA;
varying vec3 vFurT;
varying float vFurH;
`;

const FRAG_COLOR = /* glsl */ `
vec3 fan = abs( normalize( vFurN ) );
vec3 fw = fan * fan * fan;
fw /= max( max( fw.x, fw.y ), fw.z );
vec3 fp = vFurP * uFreq * vFurA.y;
vec4 fs1 = texture2D( uStrands, fp.zy );
vec4 fs2 = texture2D( uStrands, fp.xz + vec2( 0.37, 0.11 ) );
vec4 fs3 = texture2D( uStrands, fp.xy + vec2( 0.71, 0.53 ) );
vec4 fs = fs1; float fbest = fs1.r * fw.x;
float fb2 = fs2.r * fw.y; if ( fb2 > fbest ) { fbest = fb2; fs = fs2; }
float fb3 = fs3.r * fw.z; if ( fb3 > fbest ) { fbest = fb3; fs = fs3; }
float fH = vFurH;
float fpart = 0.0;
if ( uMouth.x > 0.01 && vFurP.z > 0.07 ) {
  vec2 mq = vec2( vFurP.x / uMouth.y, ( vFurP.y - uMouth.z ) / ( 0.0006 + uMouth.x * 0.0032 ) );
  fpart = step( dot( mq, mq ), 1.0 );
}
// deep pile darkens more at the root than a short suede nap
float fdepth = clamp( vFurA.x / 0.007, 0.15, 1.0 );
vec3 ftint = vFurT * ( 0.9 + 0.2 * fs.g );
// a warm rosy blush on the cheeks (rest-space position, so it rides with the head)
{
  vec3 bq = vec3( abs( vFurP.x ) - 0.056, vFurP.y - 0.312, vFurP.z - 0.06 ) * vec3( 1.0, 1.5, 1.2 );
  float bk = uBlush * smoothstep( 0.026, 0.004, length( bq ) );
  ftint = mix( ftint, ftint * vec3( 1.25, 0.72, 0.68 ), bk * 0.55 );
}
#ifdef FUR_SHELL
  float fm = fbest - fH;
  diffuseColor.a = 0.5 + fm * 1.0;
  // part the pile where the mouth opens, so the lips and the dark inside are never furred over
  if ( fpart > 0.0 ) diffuseColor.a = 0.0;
  float ftip = smoothstep( 0.25, 1.0, fH );
  vec3 fc = ftint * mix( mix( 1.0, uRootDark, fdepth ), 1.05, fH );
  fc = mix( fc, fc * vec3( 1.07, 1.03, 0.95 ) + vec3( 0.008, 0.006, 0.003 ), ftip * vFurA.w );
  diffuseColor.rgb = fc;
#else
  // with the pile switched off (low quality / fur off) the base reads as a soft, even velvet plush
  diffuseColor.rgb = ftint * mix( mix( 1.0, uRootDark * 0.92, fdepth ), 1.06, max( uBare, fpart ) );
#endif
`;

const FRAG_AO = /* glsl */ `
{
  float fHa = max( fH, max( uBare, fpart ) * 0.8 );
  float fao = mix( 1.0, mix( 0.28, 1.0, fHa ), fdepth );
  float fdir = mix( 1.0, mix( 0.6, 1.0, fHa ), fdepth );
  reflectedLight.indirectDiffuse *= fao;
  reflectedLight.indirectSpecular *= fao * fao;
  reflectedLight.directDiffuse *= fdir;
  reflectedLight.directSpecular *= fdir * fdir;
  // light caught and scattered by the fibre tips at grazing angles: a soft halo that follows the room light
  float frim = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 2.2 );
  reflectedLight.indirectDiffuse += reflectedLight.indirectDiffuse * frim * ( 0.25 + 0.8 * fHa ) * vFurA.w;
  reflectedLight.directDiffuse += reflectedLight.directDiffuse * frim * 0.35 * fHa * vFurA.w;
}
#include <aomap_fragment>
`;

export function furMaterial(uniforms, { shell }) {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0,
    sheen: 0.9,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(0.62, 0.46, 0.3),
    specularIntensity: 0.35,
  });
  if (shell) {
    m.alphaTest = 0.5;
    m.alphaToCoverage = true;
    // Alpha-to-coverage also writes the strand's partial alpha into the canvas, which would punch see-through
    // holes in the (transparent) canvas wherever shells cover the opaque base layer. Colour is written as usual;
    // alpha keeps the larger of the two, so the inside of the bear stays opaque and only the outer tips fade.
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.ZeroFactor;
    m.blendEquationAlpha = THREE.MaxEquation;
    m.blendSrcAlpha = THREE.OneFactor;
    m.blendDstAlpha = THREE.OneFactor;
  }
  m.defines = shell ? { FUR_SHELL: '' } : {};
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', VERT_BEGIN)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${VERT_SKIN_AFTER}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOR}`)
      .replace('#include <aomap_fragment>', FRAG_AO);
  };
  m.customProgramCacheKey = () => (shell ? 'bear-fur-shell' : 'bear-fur-base');
  return m;
}

// Instanced geometry for the shells: shares every attribute with the source geometry; instanceCount = shells.
export function shellGeometry(src, shells) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = src.index;
  for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
  g.setAttribute('furS', sagAttribute(src));
  g.instanceCount = shells;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.22, 0), 0.6);
  return g;
}

// The shell mesh is coarser than the base mesh: its flat triangles dip under the curved surface by the chord
// sag, which would swallow the lowest shells mid-triangle (a blotchy grid on short pile). Each vertex gets
// the largest sag of the edges around it, and the shells start that far out.
function sagAttribute(src) {
  const p = src.attributes.position.array, n = src.attributes.normal.array;
  const idx = src.index.array;
  const sag = new Float32Array(src.attributes.position.count);
  const edge = (a, b) => {
    const L = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
    const c = Math.min(1, Math.max(-1, n[a * 3] * n[b * 3] + n[a * 3 + 1] * n[b * 3 + 1] + n[a * 3 + 2] * n[b * 3 + 2]));
    const s = (L / 2) * Math.tan(Math.min(Math.acos(c), 0.6) / 4) * 1.35;
    if (s > sag[a]) sag[a] = s;
    if (s > sag[b]) sag[b] = s;
  };
  for (let t = 0; t < idx.length; t += 3) {
    edge(idx[t], idx[t + 1]);
    edge(idx[t + 1], idx[t + 2]);
    edge(idx[t + 2], idx[t]);
  }
  // short pile (muzzle, lids) lifts less, so embroidery and lash lines stay on top of it
  const fa = src.attributes.furA?.array;
  for (let i = 0; i < sag.length; i++) sag[i] = Math.min(sag[i], 0.0011) * (fa ? Math.min(1, Math.max(0.25, fa[i * 4] / 0.003)) : 1);
  return new THREE.BufferAttribute(sag, 1);
}
