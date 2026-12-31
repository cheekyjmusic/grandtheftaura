// RD_EARLYZ_OPT_V1 (Early-Z safe fog dissolve; linear atmospheric perspective)
import * as THREE from 'three';

// Set true to restore the original Bayer stipple discard() fade edge (disables GPU Early-Z).
const USE_DITHER_DISCARD = false;

export const RD_LIMITS = { min: 150, max: 1500, step: 25, def: 1200 };
const FADE_START = 0.83;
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

// The selected radius is horizontal, including in flight. Altitude only
// extends the camera's clipping plane, never the area streamed or shaded.
export function updateRenderDistanceUniform({menu = false} = {}) {
  const d = menu ? Math.min(distance, 270) : distance;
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
  'varying vec3 vAirDelta;',
  'float rdBayer(vec2 p) {',
  '  vec2 q = floor(mod(p + 0.5, 4.0));',
  '  vec2 hi = step(vec2(1.5), q);',
  '  vec2 lo = q - hi * 2.0;',
  '  float b0 = 2.0 * lo.x + 3.0 * lo.y - 4.0 * lo.x * lo.y;',
  '  float b1 = 2.0 * hi.x + 3.0 * hi.y - 4.0 * hi.x * hi.y;',
  '  return (4.0 * b0 + b1 + 0.5) * 0.0625;',
  '}'
] : [
  'varying vec3 vAirDelta;'
]).join('\n');

const GLSL_FRAG_DISCARD = [
  '{',
  '  if (max(abs(vAirDelta.x), abs(vAirDelta.z)) > uRDFade.z) {',
  '    float rdDist = length(vAirDelta.xz);',
  '    if (rdDist > uRDFade.x) {',
  '      float rdT = clamp((rdDist - uRDFade.x) * uRDFade.w, 0.0, 1.0);',
  '      if (rdT + 0.001 > rdBayer(floor(gl_FragCoord.xy * 0.5))) discard;',
  '    }',
  '  }',
  '}'
].join('\n');

// Shared linear radiance for the sky, opaque materials and custom water shaders.
export const airUniforms = {
  uAirColor: { value: new THREE.Color(0xb8d4ea) },
  uAirTop: { value: new THREE.Color(0x3265bf) },
  uAirHorizon: { value: new THREE.Color(0x91b9e6) },
  uAirHaze: { value: new THREE.Color(0xdbeafe) },
  uAirSun: { value: new THREE.Vector3(0.42, 0.68, 0.59).normalize() },
  uAirGlow: { value: new THREE.Color(0xfff8eb) },
  uAirOutdoor: { value: 1 },
  uMirage: { value: new THREE.Vector2() },
  uAirDay: { value: 1 }
};

export const skyRadiance = `
  uniform float uAirDay;
  uniform vec3 uAirColor, uAirTop, uAirHorizon, uAirHaze, uAirSun, uAirGlow;
  vec3 skyRadiance(vec3 ray) {
    float h = max(ray.y, 0.0);
    vec3 blue = mix(uAirHorizon, uAirTop, sqrt(h));
    vec3 sky = mix(uAirColor, blue, smoothstep(0.0, 0.38, h));
    float facing = clamp(dot(ray, uAirSun), 0.0, 1.0);
    sky += (uAirHaze - uAirColor) * ((0.11 + 0.36 * facing) * smoothstep(0.0, 0.12, h)
      * (1.0 - smoothstep(0.12, 0.46, h)));
    float lobe = facing * facing;
    lobe *= lobe;
    float aureole = 1.0 / (1.0 + 64.0 * (1.0 - facing));
    return sky + uAirGlow * lobe * (0.10 + 0.22 * lobe + 0.59 * aureole);
  }
`;

export const airFogUniforms = { ...airUniforms, uRDFade: RD_UNIFORM, uRainMist: rainMist };
const airFog = `
  ${skyRadiance}
  uniform float uAirOutdoor, uRainMist;
  uniform vec2 uMirage;
  uniform vec4 uRDFade;

  vec3 applyAir(vec3 surface, vec3 delta, float density) {
    if (density <= 0.0 && uRDFade.x > 1e8) return surface;
    float range = length(delta);
    float optical = range * density;
    if (uAirOutdoor < 0.5) {
      return mix(surface, uAirColor, 1.0 - exp(-optical * optical));
    }

    vec3 ray = delta / max(range, 0.001);
    // Two-point Gauss integration along the ray. The boundary layer has
    // a 48 m scale height. Above it the air stays clear even over a valley.
    vec2 h = max(vec2(0.0), vec2(cameraPosition.y, cameraPosition.y + delta.y)) / 48.0;
    float dh = h.y - h.x;
    float lowAir = abs(dh) < 0.01 ? exp(-h.x) : (exp(-h.x) - exp(-h.y)) / dh;
    float grazing = 1.0 - smoothstep(0.015, 0.12, abs(ray.y));
    float dusk = 1.0 - smoothstep(0.0, 0.36, abs(uAirSun.y));
    optical *= 0.13 + lowAir * (0.26 + 0.22 * dusk);
    optical += range * (max(0.0, density - 0.001) * lowAir
      + uRainMist * (0.0013 + 0.0038 * lowAir));
    // Heat over hot ground also reads on the direct-render graphics tier.
    if (uMirage.x > .001 && grazing > 0.) {
      float wave = sin(ray.y*325. + 3.*sin(ray.x*19.+uMirage.y) + uMirage.y*2.);
      float heat = uMirage.x * grazing * smoothstep(35.,160.,range);
      optical += heat * (.14 + .035 * wave);
      surface += heat * vec3(.039,.021,.007);
    }
    // Wavelength-dependent extinction leaves a cooler veil over ridges.
    // Moisture shifts the scattering toward neutral grey.
    vec3 extinction = mix(vec3(0.78, 0.98, 1.32), vec3(1.0), clamp(uRainMist,0.0,1.0));
    float r = length(delta.xz) / uRDFade.y;
    float r2 = r * r, r4 = r2 * r2;
    vec3 transmission = exp(-(optical + 5.0 * r4 * r4) * extinction);
    return mix(skyRadiance(ray), surface, transmission);
  }
`;

export const waterAir = `
  ${airFog}
  uniform float uFogMode, uFogDensity, uFogNear, uFogFar;
  vec3 waterAtmosphere(vec3 surface, vec3 delta) {
    if (uFogMode > 1.5) return applyAir(surface, delta, uFogDensity);
    if (uFogMode > 0.5) return mix(surface, uAirColor, smoothstep(uFogNear, uFogFar, length(delta)));
    return surface;
  }
`;

const GLSL_FRAG_HAZE = `
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      gl_FragColor.rgb = applyAir(gl_FragColor.rgb, vAirDelta, fogDensity);
    #else
      float rdMix = smoothstep(fogNear, fogFar, length(vAirDelta));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, uAirColor, rdMix);
    #endif
  #endif
`;

const GLSL_VERT_AIR = [
  '#include <project_vertex>',
  'vAirDelta = mvPosition.xyz * mat3(viewMatrix);'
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

// Display-linear trim immediately after Three's ACES Filmic curve, before sRGB.
// Share it between direct rendering and the HDR output pass.
export const filmicGrade = `
  vec3 gradeFilmic(vec3 c) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float shade = 1.0 - smoothstep(0.0, 0.18, l);
    float light = smoothstep(0.45, 1.0, l);
    c = mix(vec3(l), c, 1.025 - 0.33 * shade - 0.09 * light);
    c += shade * (vec3(0.003, 0.004, 0.006) + 0.24 * l);
    c += light * (1.0 - l) * vec3(0.026, 0.009, -0.014);
    return clamp(c, 0.0, 1.0);
  }
`;

function patchShader(shader, mat) {
  if (!shader || !eligible(mat)) return;
  if (shader.uniforms && shader.uniforms.uRDFade) return;
  let vs = shader.vertexShader, fs = shader.fragmentShader;
  if (!vs || !fs) return;
  if (!vs.includes('#include <common>') || !vs.includes('#include <project_vertex>')) return;
  if (!fs.includes('#include <common>') || !fs.includes('#include <fog_fragment>') ||
      !fs.includes('#include <tonemapping_fragment>')) return;

  vs = vs
    .replace('#include <common>', '#include <common>\nvarying vec3 vAirDelta;')
    .replace('#include <project_vertex>', GLSL_VERT_AIR);

  fs = fs.replace('#include <common>', '#include <common>\n' + GLSL_FRAG_FUNCS + airFog + filmicGrade);
  if (USE_DITHER_DISCARD) {
    if (fs.includes('#include <clipping_planes_fragment>')) {
      fs = fs.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + GLSL_FRAG_DISCARD);
    } else {
      fs = fs.replace('#include <fog_fragment>', GLSL_FRAG_DISCARD + '\n#include <fog_fragment>');
    }
  }
  // Three normally applies fog after display conversion. Both direct and
  // composer paths must blend the same radiance before tone mapping.
  fs = fs.replace('#include <fog_fragment>', '')
    .replace('#include <tonemapping_fragment>', GLSL_FRAG_HAZE + '\n#include <tonemapping_fragment>');

  // Direct rendering (low tier) bypasses the graded output pass.
  fs = fs.replace('#include <tonemapping_fragment>', `
    #include <tonemapping_fragment>
    #ifdef TONE_MAPPING
      gl_FragColor.rgb = gradeFilmic(gl_FragColor.rgb);
    #endif`);
  shader.vertexShader = vs;
  shader.fragmentShader = fs;
  Object.assign(shader.uniforms, airFogUniforms);
}

const RD_KEY_SUFFIX = '|rdf|renderDistance-hz5';
const _fnKeyCache = new WeakMap();
const _ineligibleKeyCache = new WeakMap();
let _compileDepth = 0;

let installed = false;
export function installRenderFade() {
  if (installed || THREE.WebGPURenderer) return;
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
