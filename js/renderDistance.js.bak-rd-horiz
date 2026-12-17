// Render distance with a pixelated dither fade-out.
//
// How it works
//  * Every lit/unlit built-in material gets two tiny shader injections (via a wrapped
//    onBeforeCompile, installed once, before any material compiles):
//      - fragments between `fadeStart` and `fadeEnd` are discarded with a chunky 4x4 Bayer
//        pattern whose density grows with distance (the "pixely" dither-out),
//      - the same zone is hazed toward the fog colour, so far geometry melts into the
//        horizon instead of visibly popping or making the world look small.
//  * perfCull.js also skips whole objects that are entirely beyond the limit (a real
//    CPU/GPU saving, not just a visual one).
//  * Sky domes, sun, clouds and custom ShaderMaterials are exempt.
import * as THREE from 'three';

export const RD_LIMITS = { min: 150, max: 1500, step: 25, def: 320 };
// Fade begins at this fraction of the render distance.
const FADE_START = 0.68;

const RD_UNIFORM = { value: new THREE.Vector4(1e9, 2e9, 0, 0) };

let distance = RD_LIMITS.def;

export function clampRenderDistance(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return RD_LIMITS.def;
  return Math.min(RD_LIMITS.max, Math.max(RD_LIMITS.min, Math.round(n / RD_LIMITS.step) * RD_LIMITS.step));
}
export function setRenderDistance(v) { distance = clampRenderDistance(v); return distance; }
export function getRenderDistance() { return distance; }

// Effective distance: aircraft see much further than someone on foot.
export function effectiveRenderDistance(flying) {
  return flying ? Math.min(2600, distance * 2.4) : distance;
}

// While > 0 the fade is disabled (map/satellite captures must show the whole world).
let fadeSuspended = 0;
export function withoutRenderFade(fn) {
  fadeSuspended++;
  RD_UNIFORM.value.set(1e9, 2e9, 0, 0);
  try { return fn(); } finally { fadeSuspended--; }
}

// Pushes the current limits to the shared shader uniform. Returns the effective distance.
export function updateRenderDistanceUniform(flying) {
  const d = effectiveRenderDistance(flying);
  if (fadeSuspended > 0) RD_UNIFORM.value.set(1e9, 2e9, 0, 0);
  else RD_UNIFORM.value.set(d * FADE_START, d, 0, 0);
  return d;
}

const GLSL_FRAG_FUNCS = /* glsl */ `
uniform vec4 uRDFade;
varying vec3 vRDPos;
float rdBayer(vec2 p) {
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  const float M[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (M[y * 4 + x] + 0.5) / 16.0;
}
`;

const GLSL_FRAG_DISCARD = /* glsl */ `
{
  float rdDist = length(vRDPos);
  if (rdDist > uRDFade.x) {
    float rdT = clamp((rdDist - uRDFade.x) / max(uRDFade.y - uRDFade.x, 1.0), 0.0, 1.0);
    // 2x2-pixel cells => visibly chunky, retro dither rather than fine noise.
    if (rdT + 0.001 > rdBayer(floor(gl_FragCoord.xy * 0.5))) discard;
  }
}
`;

const GLSL_FRAG_HAZE = /* glsl */ `
#ifdef USE_FOG
{
  float rdHaze = smoothstep(uRDFade.x, uRDFade.y, length(vRDPos)) * 0.8;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, rdHaze);
}
#endif
`;

function eligible(mat) {
  if (!mat) return false;
  if (mat.isShaderMaterial || mat.isRawShaderMaterial) return false;
  if (mat.isPointsMaterial || mat.isLineBasicMaterial || mat.isSpriteMaterial) return false;
  if (mat.isMeshDepthMaterial || mat.isMeshDistanceMaterial) return false;
  if (mat.fog === false) return false;                 // sky, sun, clouds, UI-ish stuff
  if (mat.userData && mat.userData.noRenderFade) return false;
  return true;
}

function patchShader(shader, mat) {
  if (!eligible(mat)) return;
  let vs = shader.vertexShader, fs = shader.fragmentShader;
  if (!vs || !fs) return;
  if (!vs.includes('#include <common>') || !vs.includes('#include <project_vertex>')) return;
  if (!fs.includes('#include <common>') || !fs.includes('#include <fog_fragment>')) return;

  vs = vs
    .replace('#include <common>', '#include <common>\nvarying vec3 vRDPos;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvRDPos = mvPosition.xyz;');

  fs = fs.replace('#include <common>', '#include <common>\n' + GLSL_FRAG_FUNCS);
  // Early discard (before lighting) saves fragment work; fall back to the fog chunk if absent.
  if (fs.includes('#include <clipping_planes_fragment>')) {
    fs = fs.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + GLSL_FRAG_DISCARD);
  } else {
    fs = fs.replace('#include <fog_fragment>', GLSL_FRAG_DISCARD + '\n#include <fog_fragment>');
  }
  fs = fs.replace('#include <fog_fragment>', '#include <fog_fragment>\n' + GLSL_FRAG_HAZE);

  shader.vertexShader = vs;
  shader.fragmentShader = fs;
  shader.uniforms.uRDFade = RD_UNIFORM;
}

let installed = false;
export function installRenderFade() {
  if (installed) return;
  installed = true;
  const proto = THREE.Material.prototype;
  const baseHook = proto.onBeforeCompile;
  const baseKey = proto.customProgramCacheKey;

  // Intercept assignments (`mat.onBeforeCompile = fn`) so each material's own shader hook still
  // runs first, then our patch is applied on top of whatever it produced.
  Object.defineProperty(proto, 'onBeforeCompile', {
    configurable: true,
    get() {
      // Reading it off the prototype itself (some code compares against it) must stay inert.
      if (this === proto) return baseHook;
      if (!Object.prototype.hasOwnProperty.call(this, '_rdWrapped') || !this._rdWrapped) {
        const user = this._rdUser || baseHook;
        Object.defineProperty(this, '_rdWrapped', {
          value: function rdOnBeforeCompile(shader, renderer) {
            user.call(this, shader, renderer);
            patchShader(shader, this);
          },
          writable: true, configurable: true, enumerable: false
        });
      }
      return this._rdWrapped;
    },
    set(fn) {
      Object.defineProperty(this, '_rdUser', {
        value: typeof fn === 'function' ? fn : null,
        writable: true, configurable: true, enumerable: false
      });
      if (Object.prototype.hasOwnProperty.call(this, '_rdWrapped')) this._rdWrapped = null;
    }
  });

  // Three keys cached programs on onBeforeCompile.toString() unless the material provides its own
  // key. Our wrapper has identical source for every material, so key on the user's hook instead.
  proto.customProgramCacheKey = function rdKey() {
    const u = Object.prototype.hasOwnProperty.call(this, '_rdUser') ? this._rdUser : null;
    return (u ? u.toString() : baseKey.call({ onBeforeCompile: baseHook })) + '|rdf|renderDistance';
  };
}

// Side effect on import: must run before any material is created/compiled.
installRenderFade();
