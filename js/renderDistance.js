// RD_EARLYZ_OPT_V1 (Early-Z safe fog dissolve; keeps hz4 cache key on eligible materials)
import * as THREE from 'three';

// Set true to restore the original Bayer stipple discard() fade edge (disables GPU Early-Z).
const USE_DITHER_DISCARD = false;

export const RD_LIMITS = { min: 150, max: 1500, step: 25, def: 320 };
const FADE_START = 0.68;
const INV_SQRT2 = 0.70710678;

export const rainMist = { value: 0 };
const RD_UNIFORM = { value: new THREE.Vector4(1e9, 2e9, 1e9 * INV_SQRT2, 1e-9) };
const _savedRD = new THREE.Vector4(1e9, 2e9, 1e9 * INV_SQRT2, 1e-9);

let distance = RD_LIMITS.def;
let currentEffRD = RD_LIMITS.def;

export function clampRenderDistance(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return RD_LIMITS.def;
  return Math.min(RD_LIMITS.max, Math.max(RD_LIMITS.min, Math.round(n / RD_LIMITS.step) * RD_LIMITS.step));
}
export function setRenderDistance(v) { distance = clampRenderDistance(v); currentEffRD = Math.max(distance, currentEffRD); return distance; }
export function getRenderDistance() { return distance; }
export function getCurrentEffectiveRD() { return currentEffRD; }

export function effectiveRenderDistance(flying) {
  return flying ? Math.min(2600, distance * 2.4) : distance;
}

let fadeSuspended = 0;
export function withoutRenderFade(fn) {
  if (fadeSuspended === 0) _savedRD.copy(RD_UNIFORM.value);
  fadeSuspended++;
  RD_UNIFORM.value.set(1e9, 2e9, 1e9 * INV_SQRT2, 1e-9);
  try {
    return fn();
  } finally {
    fadeSuspended--;
    if (fadeSuspended === 0) RD_UNIFORM.value.copy(_savedRD);
  }
}

export function updateRenderDistanceUniform(flying, scale = 1) {
  const d = flying ? effectiveRenderDistance(true) : Math.max(RD_LIMITS.min, distance * scale);
  currentEffRD = d;
  const start = d * FADE_START;
  const invRange = 1.0 / Math.max(d - start, 1.0);
  if (fadeSuspended > 0) {
    _savedRD.set(start, d, start * INV_SQRT2, invRange);
    RD_UNIFORM.value.set(1e9, 2e9, 1e9 * INV_SQRT2, 1e-9);
  } else {
    RD_UNIFORM.value.set(start, d, start * INV_SQRT2, invRange);
  }
  return d;
}

const GLSL_FRAG_FUNCS = (USE_DITHER_DISCARD ? [
  'uniform vec4 uRDFade;',
  'varying vec2 vRDHoriz; varying float rdHeight;',
  'float rdBayer(vec2 p) {',
  '  vec2 q = floor(mod(p + 0.5, 4.0));',
  '  vec2 hi = step(vec2(1.5), q);',
  '  vec2 lo = q - hi * 2.0;',
  '  float b0 = 2.0 * lo.x + 3.0 * lo.y - 4.0 * lo.x * lo.y;',
  '  float b1 = 2.0 * hi.x + 3.0 * hi.y - 4.0 * hi.x * hi.y;',
  '  return (4.0 * b0 + b1 + 0.5) * 0.0625;',
  '}'
] : [
  'uniform vec4 uRDFade;',
  'varying vec2 vRDHoriz; varying float rdHeight;'
]).join('\n');

const GLSL_FRAG_DISCARD = [
  '{',
  '  if (max(abs(vRDHoriz.x), abs(vRDHoriz.y)) > uRDFade.z) {',
  '    float rdDist = length(vRDHoriz);',
  '    if (rdDist > uRDFade.x) {',
  '      float rdT = clamp((rdDist - uRDFade.x) * uRDFade.w, 0.0, 1.0);',
  '      if (rdT + 0.001 > rdBayer(floor(gl_FragCoord.xy * 0.5))) discard;',
  '    }',
  '  }',
  '}'
].join('\n');

const HAZE_WEIGHT = USE_DITHER_DISCARD ? ' * 0.8' : '';
const GLSL_FRAG_HAZE = [
  '#ifdef USE_FOG',
  '{',
  '  #ifdef FOG_EXP2',
  // Approximate column density with two samples along the view ray.
  `    vec2 rdScaled = vRDHoriz * fogDensity;
    float opticalDepth = dot(rdScaled, rdScaled);
    if (uRainMist > 0.001) {
      vec2 heights = max(vec2(0.0), cameraPosition.y + rdHeight * vec2(0.21, 0.79));
      vec2 layer = 1.0 / (1.0 + heights * 0.024);
      float mist = uRainMist * (0.0016 + 0.0025 * (layer.x + layer.y));
      opticalDepth += mist * mist * (dot(vRDHoriz, vRDHoriz) + rdHeight * rdHeight);
    }
    float rdFogFactor = 1.0 - exp(-min(opticalDepth, 20.0));`,
  '    float rdHaze = 0.0;',
  '    if (max(abs(vRDHoriz.x), abs(vRDHoriz.y)) > uRDFade.z) {',
  '      rdHaze = smoothstep(uRDFade.x, uRDFade.y, length(vRDHoriz))' + HAZE_WEIGHT + ';',
  '    }',
  '    float rdMix = rdFogFactor + rdHaze - rdFogFactor * rdHaze;',
  '    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, rdMix);',
  '  #else',
  '    float rdDist = length(vRDHoriz);',
  '    float rdFogFactor = smoothstep(fogNear, fogFar, rdDist);',
  '    float rdHaze = rdDist > uRDFade.x ? smoothstep(uRDFade.x, uRDFade.y, rdDist)' + HAZE_WEIGHT + ' : 0.0;',
  '    float rdMix = rdFogFactor + rdHaze - rdFogFactor * rdHaze;',
  '    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, rdMix);',
  '  #endif',
  '}',
  '#endif'
].join('\n');

const GLSL_VERT_HORIZ = [
  '#include <project_vertex>',
  'rdHeight = dot(viewMatrix[1].xyz, mvPosition.xyz);',
  'vRDHoriz = vec2(',
  '  dot(viewMatrix[0].xyz, mvPosition.xyz),',
  '  dot(viewMatrix[2].xyz, mvPosition.xyz)',
  ');'
].join('\n');

function eligible(mat) {
  if (!mat) return false;
  if (mat.isShaderMaterial || mat.isRawShaderMaterial) return false;
  if (mat.isPointsMaterial || mat.isLineBasicMaterial || mat.isSpriteMaterial) return false;
  if (mat.isMeshDepthMaterial || mat.isMeshDistanceMaterial) return false;
  if (mat.fog === false) return false;
  if (mat.userData && mat.userData.noRenderFade) return false;
  return true;
}

function patchShader(shader, mat) {
  if (!shader || !eligible(mat)) return;
  if (shader.uniforms && shader.uniforms.uRDFade) return;
  let vs = shader.vertexShader, fs = shader.fragmentShader;
  if (!vs || !fs) return;
  if (!vs.includes('#include <common>') || !vs.includes('#include <project_vertex>')) return;
  if (!fs.includes('#include <common>') || !fs.includes('#include <fog_fragment>')) return;

  vs = vs
    .replace('#include <common>', '#include <common>\nvarying vec2 vRDHoriz; varying float rdHeight;')
    .replace('#include <project_vertex>', GLSL_VERT_HORIZ);

  fs = fs.replace('#include <common>', '#include <common>\n' + GLSL_FRAG_FUNCS + '\nuniform float uRainMist;');
  if (USE_DITHER_DISCARD) {
    if (fs.includes('#include <clipping_planes_fragment>')) {
      fs = fs.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + GLSL_FRAG_DISCARD);
    } else {
      fs = fs.replace('#include <fog_fragment>', GLSL_FRAG_DISCARD + '\n#include <fog_fragment>');
    }
  }
  fs = fs.replace('#include <fog_fragment>', GLSL_FRAG_HAZE);

  // Direct rendering (low tier) bypasses the graded output pass.
  fs = fs.replace('#include <tonemapping_fragment>', `
    #include <tonemapping_fragment>
    #ifdef TONE_MAPPING
      float rdLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      float rdDark = 1.0 - smoothstep(0.0, 0.16, rdLum);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(rdLum), 0.48 * rdDark)
        + rdDark * (0.005 + 0.32 * rdLum);
    #endif`);
  shader.vertexShader = vs;
  shader.fragmentShader = fs;
  shader.uniforms.uRainMist = rainMist;
  shader.uniforms.uRDFade = RD_UNIFORM;
}

const RD_KEY_SUFFIX = '|rdf|renderDistance-hz4';
const _fnKeyCache = new WeakMap();
const _ineligibleKeyCache = new WeakMap();
let _compileDepth = 0;

let installed = false;
export function installRenderFade() {
  if (installed) return;
  installed = true;
  const proto = THREE.Material.prototype;
  const baseHook = proto.onBeforeCompile;
  const baseKey = proto.customProgramCacheKey;
  const INELIGIBLE_BASE_KEY = baseKey.call({ onBeforeCompile: baseHook });
  const BASE_KEY = INELIGIBLE_BASE_KEY + RD_KEY_SUFFIX;

  Object.defineProperty(proto, 'onBeforeCompile', {
    configurable: true,
    get() {
      if (this === proto) return baseHook;
      if (!Object.prototype.hasOwnProperty.call(this, '_rdWrapped') || !this._rdWrapped) {
        const user = Object.prototype.hasOwnProperty.call(this, '_rdUser') ? this._rdUser : baseHook;
        const wrapped = function rdOnBeforeCompile(shader, renderer) {
          const isOuter = _compileDepth === 0;
          _compileDepth++;
          try {
            if (user) user.call(this, shader, renderer);
          } finally {
            _compileDepth--;
          }
          if (isOuter) patchShader(shader, this);
        };
        wrapped._isRDWrapper = true;
        Object.defineProperty(this, '_rdWrapped', {
          value: wrapped,
          writable: true,
          configurable: true,
          enumerable: false
        });
      }
      return this._rdWrapped;
    },
    set(fn) {
      if (typeof fn === 'function' && fn._isRDWrapper) return;
      const next = typeof fn === 'function' ? fn : null;
      if (Object.prototype.hasOwnProperty.call(this, '_rdUser')) {
        this._rdUser = next;
      } else {
        Object.defineProperty(this, '_rdUser', {
          value: next,
          writable: true,
          configurable: true,
          enumerable: false
        });
      }
      if (Object.prototype.hasOwnProperty.call(this, '_rdWrapped')) {
        this._rdWrapped = null;
      }
    }
  });

  const baseCopy = proto.copy;
  proto.copy = function rdCopy(source) {
    baseCopy.call(this, source);
    if (source && Object.prototype.hasOwnProperty.call(source, '_rdUser')) {
      this.onBeforeCompile = source._rdUser;
    }
    return this;
  };

  proto.customProgramCacheKey = function rdKey() {
    const u = Object.prototype.hasOwnProperty.call(this, '_rdUser') ? this._rdUser : null;
    if (!eligible(this)) {
      if (!u) return INELIGIBLE_BASE_KEY;
      let ik = _ineligibleKeyCache.get(u);
      if (ik === undefined) {
        ik = u.toString();
        _ineligibleKeyCache.set(u, ik);
      }
      return ik;
    }
    if (!u) return BASE_KEY;
    let k = _fnKeyCache.get(u);
    if (k === undefined) {
      k = u.toString() + RD_KEY_SUFFIX;
      _fnKeyCache.set(u, k);
    }
    return k;
  };
}

installRenderFade();
