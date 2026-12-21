import { rainMist } from './renderDistance.js';
// =============================================================================
// weather.js — Volumetric-Style Flying Clouds & Physically-Based Rain / Soaking
//
// Features:
//   • Wind-driven FBM cloud canopy inside skyGroup with sun forward-scattering
//     (silver lining), self-shadowing, and day/sunset/night color grading.
//   • Material-aware surface soaking:
//       - Porous surfaces (concrete, asphalt, sand, dirt, wood) darken deeply
//         as water fills surface pores.
//       - Waxy surfaces (grass, foliage) keep their color while developing a
//         glossy cuticle sheen.
//       - Metals and glass retain albedo and drop to mirror-like roughness.
//       - Flat horizontal surfaces pool puddles with concentric raindrop ripples.
//   • GPU-wrapped infinite falling rain streaks + surface splash rings.
// =============================================================================
import * as THREE from 'three';
import {
  scene, camera, skyGroup, skyShaderMaterial,
  sunLight, hemiLight, rimLight, AT
} from './engine.js';
import { biomeAt, enterableZones, gameState, player, terrainH } from './state.js';
import { dayNightBase, timeUniforms } from './timeCycle.js';

// Shared uniforms referenced directly by terrain, ground, and world materials.
export const weatherUniforms = {
  uTime:          { value: 0 },
  uRainIntensity: { value: 0 }, // 0..1 active falling rainfall rate
  uWetness:       { value: 0 }, // 0..1 absorbed surface moisture (slow soak & dry)
  uPuddleLevel:   { value: 0 }, // 0..1 standing water pooling on flat surfaces
  uSnowAccumulation: { value: 0 },
  uIndoors:       { value: 0 },
  uIndoorBounds:  { value: new THREE.Vector4(-1e6, -1e6, 1e6, 1e6) },
  uCloudCover:    { value: 0.36 },
  uWindDir:       { value: new THREE.Vector2(0.82, 0.57).normalize() },
  uSunDir:        { value: new THREE.Vector3(0.42, 0.68, 0.59).normalize() },
  uPuddleSkyCol:  { value: new THREE.Color(0x6b7888) },
  uLightning:     { value: 0 }
};

// Per-material physical soaking characteristics:
//   darken:      albedo multiplier when 100% soaked (porous = low, waxy/metal = high)
//   wetRough:    target roughness when wet
//   puddleScale: 0 = no pooling (grass/steep), 1 = full flat-surface puddles
export const WETNESS_PROFILES = {
  // Porous mineral & paved surfaces (heavy pore darkening + standing puddles)
  asphalt:       { darken: 0.46, wetRough: 0.39, puddleScale: 1.0 },
  concrete:      { darken: 0.48, wetRough: 0.46, puddleScale: 1.0 },
  sidewalk:      { darken: 0.48, wetRough: 0.48, puddleScale: 1.0 },
  crosswalk:     { darken: 0.52, wetRough: 0.18, puddleScale: 0.9 },
  tactile:       { darken: 0.50, wetRough: 0.22, puddleScale: 0.7 },
  cobblestone:   { darken: 0.48, wetRough: 0.20, puddleScale: 0.85 },
  stone:         { darken: 0.50, wetRough: 0.20, puddleScale: 0.8 },
  brick:         { darken: 0.48, wetRough: 0.28, puddleScale: 0.3 },
  redrock:       { darken: 0.46, wetRough: 0.24, puddleScale: 0.5 },
  rock:          { darken: 0.50, wetRough: 0.22, puddleScale: 0.6 },
  plaster:       { darken: 0.52, wetRough: 0.34, puddleScale: 0.2 },
  gravel:        { darken: 0.44, wetRough: 0.36, puddleScale: 0.6 },

  // Granular soils & sand (deep capillary darkening, matte-satin damp sheen)
  sand:          { darken: 0.42, wetRough: 0.40, puddleScale: 0.35 },
  dirt:          { darken: 0.44, wetRough: 0.44, puddleScale: 0.55 },
  earth:         { darken: 0.44, wetRough: 0.44, puddleScale: 0.55 },

  // Waxy vegetation (minimal darkening, glossy water film)
  grass:         { darken: 0.84, wetRough: 0.28, puddleScale: 0.0 },
  foliage:       { darken: 0.86, wetRough: 0.26, puddleScale: 0.0 },

  // Organic / fibrous building materials (heavy soak darkening, soft sheen)
  wood:          { darken: 0.48, wetRough: 0.42, puddleScale: 0.25 },
  siding:        { darken: 0.56, wetRough: 0.32, puddleScale: 0.1 },
  shingles:      { darken: 0.48, wetRough: 0.34, puddleScale: 0.15 },
  kawara:        { darken: 0.52, wetRough: 0.22, puddleScale: 0.15 },
  roofing:       { darken: 0.55, wetRough: 0.24, puddleScale: 0.25 },
  hiwada:        { darken: 0.46, wetRough: 0.52, puddleScale: 0.0 },
  thatch:        { darken: 0.45, wetRough: 0.58, puddleScale: 0.0 },
  tatami:        { darken: 0.50, wetRough: 0.50, puddleScale: 0.0 },
  shoji:         { darken: 0.62, wetRough: 0.45, puddleScale: 0.0 },
  fabric:        { darken: 0.46, wetRough: 0.62, puddleScale: 0.0 },
  bamboo:        { darken: 0.72, wetRough: 0.24, puddleScale: 0.0 },
  rubber:        { darken: 0.68, wetRough: 0.22, puddleScale: 0.4 },

  // Polished stone & ceramic (subtle darkening, very slick)
  marble:        { darken: 0.78, wetRough: 0.08, puddleScale: 0.7 },
  granite:       { darken: 0.72, wetRough: 0.10, puddleScale: 0.7 },
  tile:          { darken: 0.74, wetRough: 0.10, puddleScale: 0.8 },
  namako:        { darken: 0.68, wetRough: 0.18, puddleScale: 0.2 },

  // Non-porous metals & glass (zero soaking darkening, mirror-slick film)
  metal:         { darken: 0.96, wetRough: 0.08, puddleScale: 0.2 },
  steel:         { darken: 0.96, wetRough: 0.07, puddleScale: 0.2 },
  brushedsteel:  { darken: 0.96, wetRough: 0.07, puddleScale: 0.2 },
  chrome:        { darken: 0.98, wetRough: 0.05, puddleScale: 0.1 },
  diamondplate:  { darken: 0.92, wetRough: 0.12, puddleScale: 0.3 },
  corrugated:    { darken: 0.92, wetRough: 0.14, puddleScale: 0.1 },
  metallicflake: { darken: 0.96, wetRough: 0.06, puddleScale: 0.15 },
  glass:         { darken: 0.98, wetRough: 0.04, puddleScale: 0.0 },
  water:         { darken: 1.00, wetRough: 0.08, puddleScale: 0.0 },

  default:       { darken: 0.62, wetRough: 0.28, puddleScale: 0.45 }
};

export function getWetnessProfile(type, opts = {}) {
  if (opts.isCarMetal) return WETNESS_PROFILES.metallicflake;
  if (!type) return WETNESS_PROFILES.default;
  const key = String(type).toLowerCase();
  return Object.prototype.hasOwnProperty.call(WETNESS_PROFILES, key)
    ? WETNESS_PROFILES[key]
    : WETNESS_PROFILES.default;
}

/**
 * Injects physically-inspired wetness darkening, gloss, puddle pooling, and
 * animated raindrop ripples into any MeshStandardMaterial / MeshPhysicalMaterial.
 * Safe to chain on materials that already have a custom onBeforeCompile hook.
 */
// [PATCHED: weather-realism-v2-wetness]
export function applyWetnessShader(mat, surfaceType = 'default', opts = {}) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  if (mat.userData?._wetnessHooked) return mat;

  const prof = getWetnessProfile(surfaceType, opts);
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = typeof mat.customProgramCacheKey === 'function'
    ? mat.customProgramCacheKey.bind(mat)
    : null;

  // Per-material soak/roughness/puddle values are uniforms, so share one program per variant.
  mat.customProgramCacheKey = () => {
    const base = prevCacheKey ? prevCacheKey() : '';
    return base + '|wet-v3';
  };

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);

    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uPuddleLevel = weatherUniforms.uPuddleLevel;
    shader.uniforms.uRainIntensity = weatherUniforms.uRainIntensity;
    shader.uniforms.uWetTime = weatherUniforms.uTime;
    shader.uniforms.uPuddleSkyCol = weatherUniforms.uPuddleSkyCol;
    shader.uniforms.uWetDarken = { value: prof.darken };
    shader.uniforms.uWetRough = { value: prof.wetRough };
    shader.uniforms.uWetPuddleScale = { value: prof.puddleScale };
    shader.uniforms.uSnowAccumulation = weatherUniforms.uSnowAccumulation;
    shader.uniforms.uIndoors = weatherUniforms.uIndoors;
    shader.uniforms.uIndoorBounds = weatherUniforms.uIndoorBounds;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWetWorldPos;
        varying vec3 vWetWorldNorm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          mat4 wetM = modelMatrix * instanceMatrix;
        #else
          mat4 wetM = modelMatrix;
        #endif
        vWetWorldPos = (wetM * vec4(transformed, 1.0)).xyz;
        vec3 wc0 = wetM[0].xyz;
        vec3 wc1 = wetM[1].xyz;
        vec3 wc2 = wetM[2].xyz;
        vec3 wn0 = cross(wc1, wc2);
        vec3 wn1 = cross(wc2, wc0);
        vec3 wn2 = cross(wc0, wc1);
        float wDet = dot(wc0, wn0);
        vec3 wetRawNorm = wn0 * objectNormal.x + wn1 * objectNormal.y + wn2 * objectNormal.z;
        if (wDet < 0.0) wetRawNorm = -wetRawNorm;
        float wetNormLenSq = dot(wetRawNorm, wetRawNorm);
        vWetWorldNorm = wetNormLenSq > 1e-12 ? wetRawNorm * inversesqrt(wetNormLenSq) : vec3(0.0, 1.0, 0.0);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWetness;
        uniform float uPuddleLevel;
        uniform float uRainIntensity;
        uniform float uWetTime;
        uniform vec3 uPuddleSkyCol;
        uniform float uWetDarken;
        uniform float uWetRough;
        uniform float uWetPuddleScale;
        uniform float uSnowAccumulation;
        uniform float uIndoors;
        uniform vec4 uIndoorBounds;
        varying vec3 vWetWorldPos;
        varying vec3 vWetWorldNorm;

        float wetHash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        vec3 wetHash32(vec2 p) {
          vec3 p3 = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yxz + 33.33);
          return fract((p3.xxy + p3.yzz) * p3.zyx);
        }

        float wetNoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(wetHash21(i), wetHash21(i + vec2(1.0, 0.0)), f.x),
            mix(wetHash21(i + vec2(0.0, 1.0)), wetHash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        vec3 wetRainRipples(vec2 xz, float t, float rainAmt, float inPuddle, float wantSplash) {
          vec2 grad = vec2(0.0);
          float splash = 0.0;
          float spawnGate = mix(0.26, 0.94, rainAmt);
          for (int i = 0; i < 2; i++) {
            if (i == 1 && rainAmt <= 0.34) continue;
            float fi = float(i);
            vec2 uv = xz * (2.25 + fi * 0.95) + vec2(fi * 17.3, fi * 29.1);
            vec2 cell = floor(uv);
            vec2 f = fract(uv) - 0.5;
            vec3 rnd = wetHash32(cell + fi * 13.7);
            if (rnd.z > spawnGate) continue;
            float phase = fract(t * (1.32 + rnd.x * 0.54) + rnd.y * 7.0);
            vec2 center = (rnd.xy - 0.5) * 0.44;
            vec2 d = f - center;
            float d2 = dot(d, d);
            if (d2 > 0.22) continue;

            float dist = sqrt(max(d2, 1e-8));
            if (inPuddle > 0.03) {
              float radius = phase * 0.42;
              float delta = dist - radius;
              float env = max(0.0, 1.0 - abs(delta) * 14.5);
              float env2 = env * env;
              if (env2 > 0.001) {
                float wave = sin(delta * 56.0);
                float fade = (1.0 - phase) * smoothstep(0.0, 0.06, phase);
                grad += (d / dist) * (env2 * wave * fade);
              }
            }

            if (wantSplash > 0.0 && phase < 0.42) {
              float spT = phase * 2.38095;
              vec2 dir = d / dist;
              vec2 rv = rnd.xy - vec2(0.5);
              float rl2 = dot(rv, rv);
              vec2 rot = rl2 > 1e-4 ? rv * inversesqrt(rl2) : vec2(1.0, 0.0);
              float c = dir.x * rot.x + dir.y * rot.y;
              float s = dir.y * rot.x - dir.x * rot.y;
              float c2 = c * c;
              float lobe = 0.58 + 0.42 * (c * (16.0 * c2 * c2 - 20.0 * c2 + 5.0));
              float burstR = (0.045 + spT * 0.165) * mix(0.65, 1.15, max(0.0, lobe));
              float rim = max(0.0, 1.0 - abs(dist - burstR) * 26.0);
              float core = max(0.0, 1.0 - dist * (14.0 + spT * 18.0));
              float finger = smoothstep(0.35, 0.85, lobe + s * 0.18);
              float fadeSp = (1.0 - spT * spT) * smoothstep(0.0, 0.08, spT);
              splash = max(splash, (core * 0.90 + rim * finger * 0.85) * fadeSp);
            }
          }
          return vec3(grad, splash);
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float wetAmount = 0.0;
        float wetPuddle = 0.0;
        float wetDistSq = 1e9;
        vec3 wetRippleData = vec3(0.0);
        float indoorSurface = 0.0;
        if (uIndoors > 0.5) {
          indoorSurface = step(uIndoorBounds.x, vWetWorldPos.x) * step(vWetWorldPos.x, uIndoorBounds.y)
                        * step(uIndoorBounds.z, vWetWorldPos.z) * step(vWetWorldPos.z, uIndoorBounds.w);
        }
        if (uWetness > 0.002 && indoorSurface < 0.5) {
          float wetUpMask = clamp(vWetWorldNorm.y, 0.0, 1.0);
          float wetExposure = mix(0.38, 1.0, smoothstep(0.15, 0.85, wetUpMask));
          wetAmount = uWetness * wetExposure;

          if (uWetPuddleScale > 0.01 && uPuddleLevel > 0.002 && wetUpMask > 0.90) {
            float pMacro = wetNoise2(vWetWorldPos.xz * 0.11 + vec2(3.7, 9.2));
            if (pMacro > 0.305) {
              float pDetail = wetNoise2(vWetWorldPos.xz * 0.31 - vec2(1.4, 5.1));
              float pMask = pMacro * 0.72 + pDetail * 0.28;
              wetPuddle = smoothstep(0.90, 0.98, wetUpMask)
                        * smoothstep(0.50, 0.72, pMask)
                        * uPuddleLevel * uWetPuddleScale;
            }
          }

          float soakFactor = mix(1.0, uWetDarken, wetAmount);
          soakFactor *= mix(1.0, 0.62, wetPuddle);
          diffuseColor.rgb *= soakFactor;

          bool needRippleDist = wetPuddle > 0.01 || (uRainIntensity > 0.03 && wetUpMask > 0.58);
          if (needRippleDist) {
            vec3 wetToCam = cameraPosition - vWetWorldPos;
            wetDistSq = dot(wetToCam, wetToCam);
            if (wetPuddle > 0.01 && wetDistSq > 1e-8) {
              vec3 wetViewDir = wetToCam * inversesqrt(wetDistSq);
              float wetNdotV = clamp(dot(vWetWorldNorm, wetViewDir), 0.0, 1.0);
              float wetOmv = 1.0 - wetNdotV;
              float wetOmv2 = wetOmv * wetOmv;
              float wetFresnel = wetOmv2 * wetOmv2;
              diffuseColor.rgb = mix(diffuseColor.rgb, uPuddleSkyCol, wetPuddle * clamp(wetFresnel * 0.72 + 0.06, 0.0, 0.78));
            }
            if (uRainIntensity > 0.03 && ((wetPuddle > 0.03 && wetDistSq < 784.0) || (wetUpMask > 0.58 && wetDistSq < 256.0))) {
              float dist = sqrt(max(wetDistSq, 1e-8));
              float pFade = wetPuddle > 0.03 ? (1.0 - smoothstep(8.0, 28.0, dist)) : 0.0;
              float sFade = (wetUpMask > 0.58 && wetDistSq < 256.0)
                ? (1.0 - smoothstep(7.0, 16.0, dist)) * smoothstep(0.58, 0.88, wetUpMask)
                : 0.0;
              if (pFade > 0.005 || sFade > 0.005) {
                wetRippleData = wetRainRipples(vWetWorldPos.xz, uWetTime, uRainIntensity, wetPuddle, sFade);
                wetRippleData.xy *= (0.19 * pFade * uRainIntensity);
                float spAmt = wetRippleData.z * sFade * uRainIntensity;
                wetRippleData.z = spAmt;
                if (spAmt > 0.005) {
                  vec3 drySpot = diffuseColor.rgb * 0.68;
                  vec3 wetGlint = mix(uPuddleSkyCol * 1.32, vec3(0.86, 0.91, 0.98), 0.45);
                  vec3 splatterCol = mix(drySpot, wetGlint, smoothstep(0.18, 0.65, wetAmount));
                  diffuseColor.rgb = mix(diffuseColor.rgb, splatterCol, clamp(spAmt * 0.54, 0.0, 0.60));
                }
              }
            }
          }
        }
        float snowAmount = 0.0;
        if (uSnowAccumulation > 0.001 && indoorSurface < 0.5) {
          float snowRegion = step(-1180.0, vWetWorldPos.x) * step(vWetWorldPos.x, -530.0)
                           * step(-637.0, vWetWorldPos.z) * step(vWetWorldPos.z, -410.0);
          if (snowRegion > 0.5) {
            snowAmount = uSnowAccumulation * smoothstep(0.25, 0.82, clamp(vWetWorldNorm.y, 0.0, 1.0));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.93, 0.98), snowAmount);
            wetPuddle *= (1.0 - snowAmount);
          }
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (wetAmount > 0.002) {
          roughnessFactor = mix(roughnessFactor, min(roughnessFactor, uWetRough), wetAmount);
          if (wetPuddle > 0.002) {
            roughnessFactor = mix(roughnessFactor, 0.032, wetPuddle);
          }
          if (wetRippleData.z > 0.015 && snowAmount < 0.3) {
            roughnessFactor = mix(roughnessFactor, 0.08, clamp(wetRippleData.z * 0.55, 0.0, 0.60));
          }
        }
        if (snowAmount > 0.001) {
          roughnessFactor = mix(roughnessFactor, 0.88, snowAmount);
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (wetPuddle > 0.03 && dot(wetRippleData.xy, wetRippleData.xy) > 1e-6) {
          vec3 viewRippleNorm = normalize((viewMatrix * vec4(wetRippleData.x, 1.0, wetRippleData.y, 0.0)).xyz);
          normal = normalize(mix(normal, viewRippleNorm, wetPuddle * 0.90));
        }`);
  };

  (mat.userData || (mat.userData = {}))._wetnessHooked = true;
  return mat;
}

// =============================================================================
// WEATHER RUNTIME STATE
// =============================================================================
// [PATCHED: weather-realism-v2-runtime]
const RAIN_BOX_X = 36.0;
const RAIN_BOX_Y = 22.0;
const RAIN_BOX_Z = 36.0;
const RAIN_FALL_WRAP = RAIN_BOX_Y * 8.0; // exact wrap for all 8 speed tiers (1.0 + k * 0.125)

const weather = {
  initialized: false,
  mode: 'auto',          // 'auto' | 'clear' | 'cloudy' | 'rain' | 'storm'
  phase: 'clear',
  phaseTimer: 38,
  targetRain: 0,
  targetCloud: 0.34,
  lightningTimer: 6,
  lightningAge: 99,

  // CPU-tracked wrapped advection state (zero float32 jitter on long sessions)
  windTravelX: 0,
  windTravelZ: 0,
  fallBase: 0,
  windGust: 3.4,
  rainBoxCenter: new THREE.Vector3(),
  rainColor: new THREE.Color(0x8899aa),
  mistColor: new THREE.Color(0x6b7888),
  sunGlowCol: new THREE.Color(0x000000),
  sunDir: new THREE.Vector3(0.42, 0.68, 0.59).normalize(),

  canopyMesh: null,
  canopyMat: null,
  indoorZone: null,

  rainMesh: null,
  rainMat: null,
  mistMesh: null,
  mistMat: null,
  splashMesh: null,
  splashMat: null,
  crownMesh: null,
  crownMat: null,
  splashAttr: null,
  splashCursor: 0,
  biomeTimer: 0,
  cachedSnowTarget: false,
  splashes: []
};

const _skyTopStorm = new THREE.Color(0x263140);
const _skyHorStorm = new THREE.Color(0x526070);
const _skyHazeStorm = new THREE.Color(0x6b7888);
const _bgStorm = new THREE.Color(0x5a6878);

const _tmpColor = new THREE.Color();
const _tmpDir = new THREE.Vector3();
const _tmpStormTop = new THREE.Color();
const _tmpStormHor = new THREE.Color();
const _tmpStormHaze = new THREE.Color();
const _tmpStormBg = new THREE.Color();

export function initWeather() {
  if (weather.initialized) return;
  weather.initialized = true;

  const isLow = gameState.settings?.graphics === 'low';

  // 1. Remove legacy box cloudInstancedMesh at skyGroup.children[2] (no 3D shape clouds)
  const legacyClouds = skyGroup.children[2];
  let hadLegacyClouds = false;
  if (legacyClouds && legacyClouds.isInstancedMesh) {
    legacyClouds.visible = false;
    skyGroup.remove(legacyClouds);
    legacyClouds.geometry?.dispose();
    if (Array.isArray(legacyClouds.material)) {
      for (const m of legacyClouds.material) m?.dispose();
    } else {
      legacyClouds.material?.dispose();
    }
    hadLegacyClouds = true;
  }

  // 2. High-altitude wind-driven FBM cloud canopy inside skyDome (22% fewer noise calls)
  const canopyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: weatherUniforms.uTime,
      uCloudWindOffset: { value: new THREE.Vector2(0, 0) },
      uCloudCover: weatherUniforms.uCloudCover,
      uRainIntensity: weatherUniforms.uRainIntensity,
      uLightning: weatherUniforms.uLightning,
      uCloudSunDir: { value: new THREE.Vector3(0.42, 0.68, 0.59).normalize() },
      uDayFactor: timeUniforms.uDayFactor,
      uSunsetFactor: timeUniforms.uSunsetFactor,
      uSunHorizonCol: { value: new THREE.Color(0xf57c1a) }
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec2 uCloudWindOffset;
      uniform float uCloudCover;
      uniform float uRainIntensity;
      uniform float uLightning;
      uniform vec3 uCloudSunDir;
      uniform float uDayFactor;
      uniform float uSunsetFactor;
      uniform vec3 uSunHorizonCol;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      vec2 fbm4(vec2 p) {
        const mat2 rot = mat2(1.632, -1.224, 1.224, 1.632);
        float n0 = 0.52 * noise2D(p);
        float v = n0;
        p = rot * p + vec2(1.7, 9.2);
        v += 0.26 * noise2D(p);
        p = rot * p + vec2(1.7, 9.2);
        v += 0.13 * noise2D(p);
        p = rot * p + vec2(1.7, 9.2);
        v += 0.065 * noise2D(p);
        return vec2(v, n0);
      }

      void main() {
        vec3 dir = normalize(vDir);
        if (dir.y <= 0.01) discard;

        vec2 skyUV = dir.xz / (dir.y + 0.18);
        vec2 warp = vec2(
          noise2D(skyUV * 1.15 + uCloudWindOffset * 0.6),
          noise2D(skyUV * 1.15 - uCloudWindOffset * 0.4 + vec2(5.2, 1.3))
        );
        vec2 baseUV = skyUV * 1.85 + uCloudWindOffset + warp * 0.55;
        vec2 nPair = fbm4(baseUV);
        float n = nPair.x;

        float threshold = mix(0.68, 0.22, clamp(uCloudCover, 0.0, 1.0));
        float density = smoothstep(threshold, threshold + 0.25, n);
        float horizonFade = smoothstep(0.01, 0.22, dir.y);
        float alpha = density * horizonFade * mix(0.78, 0.96, uRainIntensity);
        if (alpha < 0.01) discard;

        vec3 sunD = normalize(uCloudSunDir);
        float nSun = 0.52 * noise2D(baseUV + sunD.xz * 0.24);
        float shadow = clamp((nPair.y - nSun) * 4.0 + 0.56, 0.0, 1.0);

        float sunAbove = smoothstep(-0.18, 0.02, sunD.y);
        float sunFacing = max(dot(dir, sunD), 0.0001);
        float sunF2 = sunFacing * sunFacing;
        float sunHalo = sunF2 * sunF2 * sunF2 * sunAbove * (1.0 - uRainIntensity * 0.80);
        float wideGlow = sunF2 * sunAbove * (1.0 - uRainIntensity * 0.72);
        float silverEdge = (1.0 - smoothstep(0.05, 0.45, density)) * sunHalo;

        vec3 dayBright = vec3(1.0, 0.96, 0.90);
        vec3 dayDark   = vec3(0.56, 0.62, 0.72);
        vec3 nightBright = vec3(0.24, 0.30, 0.44);
        vec3 nightDark   = vec3(0.08, 0.11, 0.20);
        vec3 clearBright = mix(nightBright, dayBright, uDayFactor);
        vec3 clearDark   = mix(nightDark, dayDark, uDayFactor);

        float sunsetAmt = clamp(uSunsetFactor, 0.0, 1.0) * (1.0 - uRainIntensity * 0.68);
        float lowAltMask = 1.0 - smoothstep(0.18, 0.82, dir.y);
        float sunsetLit = clamp(sunsetAmt * (0.42 + 0.38 * lowAltMask + 0.35 * wideGlow), 0.0, 1.0);
        vec3 sunsetBright = mix(vec3(1.0, 0.50, 0.16), max(uSunHorizonCol, vec3(0.85, 0.32, 0.08)), 0.32);
        vec3 sunsetDark   = vec3(0.38, 0.16, 0.18);
        clearBright = mix(clearBright, sunsetBright, sunsetLit * 0.88);
        clearDark   = mix(clearDark, sunsetDark, sunsetAmt * (0.58 + 0.22 * lowAltMask));

        // Darker heavy raincloud bellies near low horizon during storms
        float rainBase = (1.0 - smoothstep(0.08, 0.55, dir.y)) * uRainIntensity * 0.25;
        vec3 stormBright = vec3(0.62, 0.68, 0.76) * mix(0.28, 1.0, uDayFactor);
        vec3 stormDark   = vec3(0.16, 0.20, 0.27) * mix(0.24, 1.0, uDayFactor);
        vec3 brightCloud = mix(clearBright, stormBright, uRainIntensity * 0.80);
        vec3 darkCloud   = mix(clearDark, stormDark, uRainIntensity * 0.86);
        vec3 col = mix(darkCloud, brightCloud, shadow) * (1.0 - rainBase);

        vec3 glowCol = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.42, 0.10), sunsetAmt);
        float haloGain = mix(0.45, 0.62, sunsetAmt);
        col += glowCol * (sunHalo * (1.0 - density * 0.50) * haloGain + silverEdge * 0.42);
        col += vec3(0.72, 0.84, 1.0) * uLightning * (0.35 + (1.0 - density) * 0.65);

        gl_FragColor = vec4(col, alpha);
      }
    `
  });

  const canopyGeo = isLow
    ? new THREE.SphereGeometry(348, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.52)
    : new THREE.SphereGeometry(348, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.renderOrder = -1;
  canopyMesh.userData.noDetailCull = true;
  skyGroup.add(canopyMesh);
  if (hadLegacyClouds && skyGroup.children.length > 3) {
    const idx = skyGroup.children.indexOf(canopyMesh);
    if (idx > 2) {
      skyGroup.children.splice(idx, 1);
      skyGroup.children.splice(2, 0, canopyMesh);
    }
  }

  // 3. Forward-biased GPU-wrapped rain streaks (slender motion-blurred drops, vertex-culled)
  const rainCount = isLow ? 650 : 1650;
  const rainGeo = new THREE.PlaneGeometry(0.022, 1.25);
  const aOffsets = new Float32Array(rainCount * 3);
  const aSeeds = new Float32Array(rainCount);
  for (let i = 0; i < rainCount; i++) {
    aOffsets[i * 3 + 0] = (Math.random() - 0.5) * RAIN_BOX_X;
    aOffsets[i * 3 + 1] = Math.random() * RAIN_BOX_Y;
    aOffsets[i * 3 + 2] = (Math.random() - 0.5) * RAIN_BOX_Z;
    // Stratified [0..1) seed so reducing rainMesh.count keeps even density
    aSeeds[i] = (i + Math.random()) / rainCount;
  }
  rainGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(aOffsets, 3));
  rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeeds, 1));

  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uRainIntensity: weatherUniforms.uRainIntensity,
      uWindDir: weatherUniforms.uWindDir,
      uRainGust: { value: 3.4 },
      uRainFallBase: { value: 0 },
      uRainWindTravel: { value: new THREE.Vector2(0, 0) },
      uRainBoxCenter: { value: weather.rainBoxCenter },
      uRainColor: { value: weather.rainColor },
      uSunDir: { value: weather.sunDir },
      uSunGlowCol: { value: weather.sunGlowCol }
    },
    vertexShader: `
      attribute vec3 aOffset;
      attribute float aSeed;
      uniform float uRainIntensity;
      uniform vec2 uWindDir;
      uniform float uRainGust;
      uniform float uRainFallBase;
      uniform vec2 uRainWindTravel;
      uniform vec3 uRainBoxCenter;
      uniform vec3 uRainColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunGlowCol;
      varying float vAlpha;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vLayer;
      void main() {
        vUv = uv;
        vec3 boxSize = vec3(36.0, 22.0, 36.0);
        float layer = fract(aSeed * 13.7);
        float speedStep = 1.0 + floor(layer * 8.0) * 0.125;
        float fallSpeed = 18.0 * speedStep;

        vec3 windDisp = vec3(
          uRainWindTravel.x,
          -mod(uRainFallBase * speedStep, boxSize.y),
          uRainWindTravel.y
        );

        vec3 wrapped = mod(aOffset + windDisp - uRainBoxCenter + boxSize * 0.5, boxSize) - boxSize * 0.5;
        float boxXZ = max(abs(wrapped.x), abs(wrapped.z));
        float edgeFade = 1.0 - smoothstep(12.2, 17.8, boxXZ);
        float vertFade = 1.0 - smoothstep(6.8, 10.8, abs(wrapped.y));
        float dropFade = smoothstep(0.0, 0.08, uRainIntensity - aSeed + 0.02);
        if (edgeFade * vertFade * dropFade <= 0.005) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vAlpha = 0.0;
          vColor = vec3(0.0);
          vLayer = 0.0;
          return;
        }

        vec3 worldCenter = uRainBoxCenter + wrapped;
        vec3 toCamRaw = cameraPosition - worldCenter;
        float toCamLenSq = dot(toCamRaw, toCamRaw);
        float toCamDist = sqrt(max(toCamLenSq, 1e-6));
        float nearFade = smoothstep(0.9, 2.6, toCamDist);

        // Slight per-layer crosswind slant divergence for organic turbulence
        vec2 crossW = vec2(-uWindDir.y, uWindDir.x);
        float gustSpread = (layer - 0.5) * 0.55;
        vec3 windVel = vec3(
          uWindDir.x * uRainGust + crossW.x * gustSpread,
          -fallSpeed,
          uWindDir.y * uRainGust + crossW.y * gustSpread
        );
        vec3 upAxis = -normalize(windVel);
        vec3 toCam = toCamLenSq > 1e-6 ? toCamRaw / toCamDist : vec3(0.0, 0.0, 1.0);

        // FrontSide billboard winding: cross(upAxis, toCam) keeps front normal facing camera
        vec3 rightRaw = cross(upAxis, toCam);
        float rightLenSq = dot(rightRaw, rightRaw);
        float angleFade = smoothstep(0.03, 0.22, rightLenSq);
        if (nearFade * angleFade <= 0.005) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vAlpha = 0.0;
          vColor = vec3(0.0);
          vLayer = 0.0;
          return;
        }
        vec3 right = rightRaw * inversesqrt(max(rightLenSq, 1e-5));

        // Energy-conserving minimum width stops distant streaks from strobing/aliasing
        float widthScale = mix(0.62, 1.18, layer) * mix(0.85, 1.12, uRainIntensity);
        float finalWidth = max(widthScale, toCamDist * 0.082);
        float aaFade = clamp(widthScale / finalWidth, 0.32, 1.0);
        float lenScale = (0.62 + uRainIntensity * 0.62) * (0.78 + speedStep * 0.24);
        vec3 wp = worldCenter + right * (position.x * finalWidth) + upAxis * (position.y * lenScale);

        float viewSun = max(dot(-toCam, uSunDir), 0.0);
        float sunGlint = viewSun * viewSun;
        sunGlint *= sunGlint;
        float glintAmt = sunGlint * (0.58 + uRainIntensity * 0.42);
        float shimmerFreq = 0.03569992 * floor(24.0 + layer * 24.0);
        float shimmer = 0.85 + 0.15 * sin(uRainFallBase * shimmerFreq + aSeed * 91.7);

        vLayer = layer;
        vColor = uRainColor * mix(0.88, 1.06, layer) + uSunGlowCol * glintAmt;
        vAlpha = edgeFade * vertFade * nearFade * angleFade * dropFade * aaFade * shimmer
               * (0.26 + uRainIntensity * 0.36 + glintAmt * 0.16);

        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vLayer;
      void main() {
        float x = abs(vUv.x * 2.0 - 1.0);
        float hCore = max(0.0, 1.0 - x * (1.15 + vLayer * 0.35));
        float hSoft = hCore * hCore;
        float lead = smoothstep(0.0, 0.10, vUv.y);
        float t = max(1.0 - smoothstep(0.10, 1.0, vUv.y), 0.0);
        float tail = t * t;
        float alpha = vAlpha * hSoft * lead * tail;
        if (alpha <= 0.005) discard;
        float bead = (1.0 - smoothstep(0.0, 0.48, x))
                   * smoothstep(0.03, 0.12, vUv.y)
                   * (1.0 - smoothstep(0.12, 0.36, vUv.y));
        vec3 finalCol = vColor + vec3(0.24, 0.26, 0.30) * (bead * (0.55 + 0.45 * vLayer));
        gl_FragColor = vec4(finalCol, min(0.78, alpha + bead * vAlpha * 0.22));
      }
    `
  });

  const rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 6;
  rainMesh.userData.noDetailCull = true;
  rainMesh.userData.maxCount = rainCount;
  rainMesh.visible = false;
  scene.add(rainMesh);

  // 4. Distant wind-driven rain curtain / mist cylinder (40 tris, seamless 360°, skipped on Low)
  let mistMesh = null;
  let mistMat = null;
  if (!isLow) {
    const mistGeo = new THREE.CylinderGeometry(27, 27, 26, 20, 1, true);
    mistMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: weatherUniforms.uTime,
        uRainIntensity: weatherUniforms.uRainIntensity,
        uWindDir: weatherUniforms.uWindDir,
        uRainGust: rainMat.uniforms.uRainGust,
        uMistColor: { value: weather.mistColor },
        uSunDir: { value: weather.sunDir },
        uSunGlowCol: { value: weather.sunGlowCol }
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vLocalDir;
        void main() {
          vUv = uv;
          vLocalDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uRainIntensity;
        uniform vec2 uWindDir;
        uniform float uRainGust;
        uniform vec3 uMistColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunGlowCol;
        varying vec2 vUv;
        varying vec3 vLocalDir;

        float hashP(vec2 p) {
          vec2 wp = vec2(mod(p.x, 16.0), p.y);
          wp = fract(wp * vec2(123.34, 456.21));
          wp += dot(wp, wp + 45.32);
          return fract(wp.x * wp.y);
        }

        float noiseP(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hashP(i), hashP(i + vec2(1.0, 0.0)), f.x),
            mix(hashP(i + vec2(0.0, 1.0)), hashP(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          float v = vUv.y;
          float vFade = smoothstep(0.0, 0.24, v) * (1.0 - smoothstep(0.66, 1.0, v));
          float rainFade = smoothstep(0.06, 0.85, uRainIntensity);
          if (rainFade * vFade <= 0.012) discard;

          vec3 d = normalize(vLocalDir);
          float hLen = length(d.xz);
          if (hLen < 1e-4) discard;
          vec2 hDir = d.xz / hLen;
          vec2 tang = vec2(-hDir.y, hDir.x);
          float shear = dot(uWindDir, tang) * (uRainGust * 0.32);
          float u = vUv.x * 16.0 + v * shear;

          float s1 = noiseP(vec2(u, v * 0.92 + uTime * 1.48));
          float s2 = noiseP(vec2(u * 2.0 + 3.7, v * 0.58 + uTime * 2.38));
          float sheet = smoothstep(0.18, 0.84, s1 * 0.62 + s2 * 0.38);

          float groundHaze = smoothstep(0.0, 0.16, v) * (1.0 - smoothstep(0.16, 0.44, v)) * 0.10;
          float alpha = rainFade * (vFade * (0.07 + sheet * 0.22) + groundHaze);
          if (alpha <= 0.005) discard;

          float viewSun = max(dot(d, uSunDir), 0.0);
          float sun4 = viewSun * viewSun;
          sun4 *= sun4;
          gl_FragColor = vec4(uMistColor + uSunGlowCol * (sun4 * 0.32), alpha);
        }
      `
    });
    mistMesh = new THREE.Mesh(mistGeo, mistMat);
    mistMesh.frustumCulled = false;
    mistMesh.renderOrder = 4;
    mistMesh.userData.noDetailCull = true;
    mistMesh.visible = false;
    scene.add(mistMesh);
  }

  // 5. GPU-animated concentric surface splash rings + shared-buffer vertical splash crowns
  const splashCount = isLow ? 64 : 180;
  const splashGeo = new THREE.PlaneGeometry(0.42, 0.42);
  splashGeo.rotateX(-Math.PI / 2);

  const splashData = new Float32Array(splashCount * 4);
  const splashLives = new Float32Array(splashCount);
  weather.splashes.length = 0;
  for (let i = 0; i < splashCount; i++) {
    const life = 0.26 + Math.random() * 0.18;
    const birth = -Math.random() * life;
    splashData[i * 4 + 0] = 0;
    splashData[i * 4 + 1] = -999;
    splashData[i * 4 + 2] = 0;
    splashData[i * 4 + 3] = birth;
    splashLives[i] = life;
    weather.splashes.push({ birth, life });
  }
  const splashAttr = new THREE.InstancedBufferAttribute(splashData, 4);
  splashAttr.setUsage(THREE.DynamicDrawUsage);
  const splashLivesAttr = new THREE.InstancedBufferAttribute(splashLives, 1);
  splashGeo.setAttribute('aSplash', splashAttr);
  splashGeo.setAttribute('aSplashLife', splashLivesAttr);

  const splashMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uTime: weatherUniforms.uTime,
      uRainIntensity: weatherUniforms.uRainIntensity,
      uRainColor: { value: weather.rainColor },
      uSunGlowCol: { value: weather.sunGlowCol }
    },
    vertexShader: `
      attribute vec4 aSplash;
      attribute float aSplashLife;
      uniform float uTime;
      uniform float uRainIntensity;
      uniform vec3 uRainColor;
      uniform vec3 uSunGlowCol;
      varying float vSplashAlpha;
      varying float vAge;
      varying vec2 vLocalPos;
      varying vec2 vRot;
      varying float vSeed;
      varying vec3 vColor;
      void main() {
        float age = (uTime - aSplash.w) / max(0.05, aSplashLife);
        if (aSplash.y < -500.0 || age < 0.0 || age >= 1.0 || uRainIntensity <= 0.01) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vSplashAlpha = 0.0;
          vAge = 0.0;
          vLocalPos = vec2(2.0);
          vRot = vec2(1.0, 0.0);
          vSeed = 0.0;
          vColor = vec3(0.0);
          return;
        }
        vec2 dxz = aSplash.xz - cameraPosition.xz;
        float dSq = dot(dxz, dxz);
        if (dSq > 256.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vSplashAlpha = 0.0;
          vAge = 0.0;
          vLocalPos = vec2(2.0);
          vRot = vec2(1.0, 0.0);
          vSeed = 0.0;
          vColor = vec3(0.0);
          return;
        }
        vec2 rSeed = fract(aSplash.xz * vec2(0.1031, 0.1030));
        rSeed += dot(rSeed, rSeed + 33.33);
        float rnd = fract(rSeed.x * rSeed.y);
        float rnd2 = fract((rSeed.x + rSeed.y) * 19.37);
        float ang = rnd2 * 6.2831853;
        float scale = mix(0.72, 1.28, rnd);
        vec3 wp = vec3(aSplash.x + position.x * scale, aSplash.y, aSplash.z + position.z * scale);
        float distFade = 1.0 - smoothstep(9.0, 16.0, sqrt(dSq));
        float lifeEnv = smoothstep(0.0, 0.045, age) * (1.0 - age * 0.88);
        vSplashAlpha = lifeEnv * distFade * (0.34 + uRainIntensity * 0.40);
        vAge = age;
        vLocalPos = position.xz / 0.21;
        vRot = vec2(cos(ang), sin(ang));
        vSeed = rnd;
        vColor = uRainColor * 1.12 + uSunGlowCol * 0.42;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: `
      varying float vSplashAlpha;
      varying float vAge;
      varying vec2 vLocalPos;
      varying vec2 vRot;
      varying float vSeed;
      varying vec3 vColor;
      void main() {
        if (vSplashAlpha <= 0.004) discard;
        float r2 = dot(vLocalPos, vLocalPos);
        if (r2 > 1.0) discard;
        float r = sqrt(max(r2, 1e-8));
        vec2 dir = vLocalPos / r;
        float c = dir.x * vRot.x + dir.y * vRot.y;
        float s = dir.y * vRot.x - dir.x * vRot.y;
        float c2 = c * c;
        float lobe5 = c * (16.0 * c2 * c2 - 20.0 * c2 + 5.0);
        float lobe3 = s * (4.0 * s * s - 3.0);
        float petal = 0.56 + 0.28 * lobe5 + 0.16 * lobe3;

        float core = max(0.0, 1.0 - r * (4.4 + vAge * 8.0)) * (1.0 - smoothstep(0.0, 0.34, vAge));

        float splatT = min(vAge * 1.45, 1.0);
        float splatR = (0.09 + splatT * 0.58) * (0.64 + 0.42 * petal);
        float splatEdge = max(0.0, 1.0 - abs(r - splatR) * (10.5 + splatT * 6.0));
        float fingerMask = smoothstep(mix(0.18, 0.52, splatT), 0.92, petal + vSeed * 0.12);
        float splatFade = (1.0 - splatT * splatT) * smoothstep(0.0, 0.07, vAge);
        float splatter = splatEdge * splatEdge * fingerMask * splatFade * 1.15;

        float r1 = 0.18 + vAge * 0.72;
        float w1 = max(0.0, 1.0 - abs(r - r1) * 7.2);
        float r2Ring = max(0.0, vAge * 0.58 - 0.10);
        float w2 = max(0.0, 1.0 - abs(r - r2Ring) * 8.5) * smoothstep(0.16, 0.38, vAge) * 0.52;
        float ringMask = max(w1 * w1, w2 * w2);

        float mask = max(ringMask * 0.85, max(core * 0.95, splatter));
        float alpha = vSplashAlpha * mask;
        if (alpha <= 0.005) discard;
        vec3 col = vColor + vec3(0.20, 0.22, 0.25) * (core + splatter * 0.55);
        gl_FragColor = vec4(col, min(0.86, alpha));
      }
    `
  });

  const splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, splashCount);
  splashMesh.frustumCulled = false;
  splashMesh.renderOrder = 5;
  splashMesh.userData.noDetailCull = true;
  splashMesh.userData.maxCount = splashCount;
  splashMesh.visible = false;
  scene.add(splashMesh);

  // Vertical splash crowns re-use aSplash / aSplashLife (zero extra CPU updates or terrainH calls)
  let crownMesh = null;
  let crownMat = null;
  if (!isLow) {
    const crownGeo = new THREE.PlaneGeometry(0.28, 0.30);
    crownGeo.translate(0, 0.15, 0);
    crownGeo.setAttribute('aSplash', splashAttr);
    crownGeo.setAttribute('aSplashLife', splashLivesAttr);

    crownMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uTime: weatherUniforms.uTime,
        uRainIntensity: weatherUniforms.uRainIntensity,
        uRainColor: { value: weather.rainColor },
        uSunGlowCol: { value: weather.sunGlowCol }
      },
      vertexShader: `
        attribute vec4 aSplash;
        attribute float aSplashLife;
        uniform float uTime;
        uniform float uRainIntensity;
        uniform vec3 uRainColor;
        uniform vec3 uSunGlowCol;
        varying float vCrownAlpha;
        varying float vCrownT;
        varying vec2 vUv;
        varying float vFlip;
        varying vec3 vColor;
        void main() {
          vUv = uv;
          float rawAge = (uTime - aSplash.w) / max(0.05, aSplashLife);
          float crownT = rawAge / 0.72;
          if (aSplash.y < -500.0 || crownT < 0.0 || crownT >= 1.0 || uRainIntensity <= 0.01) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vCrownAlpha = 0.0;
            vCrownT = 0.0;
            vFlip = 1.0;
            vColor = vec3(0.0);
            return;
          }
          vec2 toCamXZ = cameraPosition.xz - aSplash.xz;
          float dSq = dot(toCamXZ, toCamXZ);
          if (dSq > 196.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vCrownAlpha = 0.0;
            vCrownT = 0.0;
            vFlip = 1.0;
            vColor = vec3(0.0);
            return;
          }
          vec2 rSeed = fract(aSplash.xz * vec2(0.1031, 0.1030));
          rSeed += dot(rSeed, rSeed + 33.33);
          float rnd = fract(rSeed.x * rSeed.y);
          float rnd2 = fract((rSeed.x + rSeed.y) * 19.37);
          float scale = 0.74 + rnd * 0.56;
          vec2 fwdXZ = dSq > 1e-6 ? toCamXZ * inversesqrt(dSq) : vec2(0.0, 1.0);
          vec2 rightXZ = vec2(fwdXZ.y, -fwdXZ.x);
          vec3 wp = vec3(
            aSplash.x + rightXZ.x * position.x * scale,
            aSplash.y - 0.015 + position.y * scale,
            aSplash.z + rightXZ.y * position.x * scale
          );
          float distFade = 1.0 - smoothstep(6.5, 14.0, sqrt(dSq));
          vCrownAlpha = distFade * (1.0 - crownT * crownT * 0.85) * (0.36 + uRainIntensity * 0.38);
          vCrownT = crownT;
          vFlip = rnd2 > 0.5 ? 1.0 : -1.0;
          vColor = uRainColor * 1.15 + uSunGlowCol * 0.50;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: `
        varying float vCrownAlpha;
        varying float vCrownT;
        varying vec2 vUv;
        varying float vFlip;
        varying vec3 vColor;

        float dropDot(vec2 p, vec2 c, float radiusSq) {
          vec2 d = vec2((p.x - c.x) * 0.47, p.y - c.y);
          float d2 = dot(d, d);
          return 1.0 - smoothstep(radiusSq * 0.25, radiusSq, d2);
        }

        void main() {
          if (vCrownAlpha <= 0.005) discard;
          float x = (vUv.x * 2.0 - 1.0) * vFlip;
          float y = vUv.y;
          float t = vCrownT;

          float cupPhase = min(t * 1.75, 1.0);
          float cupH = 0.38 * sin(cupPhase * 3.14159265);
          float fan = 0.14 + y * 1.12 + t * 0.28;
          float cupWall = (1.0 - smoothstep(0.05, 0.21, abs(abs(x) - fan)))
                        * smoothstep(0.0, 0.10, y)
                        * (1.0 - smoothstep(cupH * 0.65, max(cupH + 0.06, 0.12), y))
                        * (1.0 - cupPhase * 0.82);

          float jetT = clamp((t - 0.08) * 1.65, 0.0, 1.0);
          float jetH = 0.56 * sin(jetT * 3.14159265);
          float jet = (1.0 - smoothstep(0.0, 0.16, abs(x)))
                    * smoothstep(0.0, 0.12, y)
                    * (1.0 - smoothstep(jetH * 0.72, max(jetH + 0.06, 0.13), y))
                    * smoothstep(0.08, 0.16, t) * (1.0 - jetT * 0.75) * 0.85;

          float droplets = 0.0;
          if (t > 0.05) {
            float dt = t - 0.05;
            float gTerm = 1.55 * dt * dt;
            float y1 = 1.92 * dt - gTerm;
            float y2 = 1.58 * dt - gTerm;
            float y3 = 1.28 * dt - gTerm;
            float y4 = 2.08 * dt - gTerm;
            if (y1 > 0.01) droplets = max(droplets, dropDot(vec2(x, y), vec2(0.68 * dt, y1), 0.0022));
            if (y2 > 0.01) droplets = max(droplets, dropDot(vec2(x, y), vec2(-0.82 * dt, y2), 0.0020));
            if (y3 > 0.01) droplets = max(droplets, dropDot(vec2(x, y), vec2(0.92 * dt, y3), 0.0017));
            if (y4 > 0.01) droplets = max(droplets, dropDot(vec2(x, y), vec2(-0.46 * dt, y4), 0.0020));
            droplets *= smoothstep(0.05, 0.12, t) * (1.0 - smoothstep(0.72, 1.0, t));
          }

          float mask = max(max(cupWall, jet), droplets * 1.25);
          float alpha = vCrownAlpha * mask;
          if (alpha <= 0.005) discard;
          gl_FragColor = vec4(vColor + vec3(0.22, 0.24, 0.28) * droplets, min(0.88, alpha));
        }
      `
    });

    crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, splashCount);
    crownMesh.frustumCulled = false;
    crownMesh.renderOrder = 5;
    crownMesh.userData.noDetailCull = true;
    crownMesh.visible = false;
    scene.add(crownMesh);
  }

  weather.canopyMesh = canopyMesh;
  weather.canopyMat = canopyMat;
  weather.rainMesh = rainMesh;
  weather.rainMat = rainMat;
  weather.mistMesh = mistMesh;
  weather.mistMat = mistMat;
  weather.splashMesh = splashMesh;
  weather.splashMat = splashMat;
  weather.crownMesh = crownMesh;
  weather.crownMat = crownMat;
  weather.splashAttr = splashAttr;
}

function advanceAutoWeather(dt) {
  weather.phaseTimer -= dt;
  if (weather.phaseTimer > 0) return;

  if (weather.phase === 'clear') {
    weather.phase = 'cloudy';
    weather.phaseTimer = 28 + Math.random() * 20;
    weather.targetCloud = 0.68;
    weather.targetRain = 0.0;
  } else if (weather.phase === 'cloudy') {
    weather.phase = Math.random() < 0.72 ? 'rain' : 'clear';
    if (weather.phase === 'rain') {
      const heavy = Math.random() < 0.4;
      weather.phaseTimer = 35 + Math.random() * 35;
      weather.targetCloud = heavy ? 0.92 : 0.80;
      weather.targetRain = heavy ? 0.95 : 0.55;
    } else {
      weather.phaseTimer = 45 + Math.random() * 30;
      weather.targetCloud = 0.34;
      weather.targetRain = 0.0;
    }
  } else if (weather.phase === 'rain') {
    weather.phase = 'clearing';
    weather.phaseTimer = 30 + Math.random() * 20;
    weather.targetCloud = 0.48;
    weather.targetRain = 0.0;
  } else {
    weather.phase = 'clear';
    weather.phaseTimer = 45 + Math.random() * 30;
    weather.targetCloud = 0.34;
    weather.targetRain = 0.0;
  }
}

export function setWeather(preset, { instant = false } = {}) {
  if (preset === 'auto') {
    weather.mode = 'auto';
    weather.phaseTimer = 1;
    return;
  }
  if (preset === 'clear') {
    weather.targetCloud = 0.32;
    weather.targetRain = 0.0;
  } else if (preset === 'cloudy') {
    weather.targetCloud = 0.70;
    weather.targetRain = 0.0;
  } else if (preset === 'rain') {
    weather.targetCloud = 0.82;
    weather.targetRain = 0.60;
  } else if (preset === 'storm') {
    weather.targetCloud = 0.95;
    weather.targetRain = 1.0;
  } else {
    console.warn('Unknown weather preset:', preset);
    return;
  }
  weather.mode = preset;
  if (instant) {
    weatherUniforms.uCloudCover.value = weather.targetCloud;
    weatherUniforms.uRainIntensity.value = weather.targetRain;
    weatherUniforms.uWetness.value = weather.targetRain > 0 ? 1.0 : 0.0;
    weatherUniforms.uPuddleLevel.value = weather.targetRain > 0.3 ? 0.9 : 0.0;
    if (weather.targetRain <= 0.72) {
      weather.lightningAge = 99;
      weatherUniforms.uLightning.value = 0;
    }
  }
}

export function getWeatherState() {
  return {
    mode: weather.mode,
    phase: weather.phase,
    rain: weatherUniforms.uRainIntensity.value,
    wetness: weatherUniforms.uWetness.value,
    puddles: weatherUniforms.uPuddleLevel.value,
    cloudCover: weatherUniforms.uCloudCover.value
  };
}

function roomForPlayer() {
  if (gameState.inCar || player.y < -1 || player.y >= 12) {
    weather.indoorZone = null;
    return null;
  }
  if (weather.indoorZone && player.x >= weather.indoorZone.minX && player.x <= weather.indoorZone.maxX &&
      player.z >= weather.indoorZone.minZ && player.z <= weather.indoorZone.maxZ) return weather.indoorZone;
  weather.indoorZone = null;
  for (const zone of enterableZones) {
    if (player.x >= zone.minX && player.x <= zone.maxX && player.z >= zone.minZ && player.z <= zone.maxZ) {
      weather.indoorZone = zone;
      break;
    }
  }
  return weather.indoorZone;
}

// [PATCHED: weather-realism-v2-update]
export function updateWeather(dt, elapsed, { bio = null } = {}) {
  if (!weather.initialized) initWeather();
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;

  const prevIndoorZone = weather.indoorZone;
  const indoorZone = roomForPlayer();
  weatherUniforms.uIndoors.value = indoorZone ? 1 : 0;
  if (indoorZone && indoorZone !== prevIndoorZone) {
    weatherUniforms.uIndoorBounds.value.set(indoorZone.minX, indoorZone.maxX, indoorZone.minZ, indoorZone.maxZ);
  }
  if (!indoorZone) {
    if (prevIndoorZone || weather.biomeTimer <= 0) {
      weather.cachedSnowTarget = biomeAt(player.x, player.z) === 'alpine';
      weather.biomeTimer = 0.25;
    } else {
      weather.biomeTimer -= safeDt;
    }
    const snowRate = weather.cachedSnowTarget ? 0.012 : 0.0025;
    weatherUniforms.uSnowAccumulation.value = THREE.MathUtils.clamp(
      weatherUniforms.uSnowAccumulation.value + (weather.cachedSnowTarget ? snowRate : -snowRate) * safeDt, 0, 1
    );
  }
  weatherUniforms.uTime.value = elapsed;

  if (weather.mode === 'auto') {
    advanceAutoWeather(safeDt);
  }

  // Smooth cloud build-up and rain rate transitions (frame-rate independent)
  const cloudBlend = 1 - Math.exp(-0.08 * safeDt);
  weatherUniforms.uCloudCover.value +=
    (weather.targetCloud - weatherUniforms.uCloudCover.value) * cloudBlend;

  const rainK = weather.targetRain > weatherUniforms.uRainIntensity.value ? 0.14 : 0.18;
  const rainBlend = 1 - Math.exp(-rainK * safeDt);
  weatherUniforms.uRainIntensity.value +=
    (weather.targetRain - weatherUniforms.uRainIntensity.value) * rainBlend;

  const rain = weatherUniforms.uRainIntensity.value;
  rainMist.value = rain;

  // Surface soaking & drying hysteresis
  if (rain > 0.05) {
    const soakSpeed = (0.035 + rain * 0.045) * safeDt;
    weatherUniforms.uWetness.value = Math.min(1, weatherUniforms.uWetness.value + soakSpeed);
  } else {
    const drySpeed = 0.015 * safeDt;
    weatherUniforms.uWetness.value = Math.max(0, weatherUniforms.uWetness.value - drySpeed);
  }

  const wet = weatherUniforms.uWetness.value;
  if (rain > 0.15 && wet > 0.45) {
    const poolSpeed = (rain * 0.045) * safeDt;
    weatherUniforms.uPuddleLevel.value = Math.min(1, weatherUniforms.uPuddleLevel.value + poolSpeed);
  } else {
    const drainSpeed = 0.028 * safeDt;
    weatherUniforms.uPuddleLevel.value = Math.max(0, weatherUniforms.uPuddleLevel.value - drainSpeed);
  }

  // Sync sun direction (tracking low-horizon sun vector for cloud glow & backlit rain)
  if (sunLight && sunLight.target) {
    weatherUniforms.uSunDir.value
      .subVectors(sunLight.position, sunLight.target.position)
      .normalize();
  }
  const skySun = skyShaderMaterial?.uniforms?.sunPosition?.value;
  if (skySun && skySun.lengthSq() > 1e-4) {
    weather.sunDir.copy(skySun).normalize();
  } else {
    weather.sunDir.copy(weatherUniforms.uSunDir.value);
  }
  if (weather.canopyMat?.uniforms?.uCloudSunDir) {
    weather.canopyMat.uniforms.uCloudSunDir.value.copy(weather.sunDir);
  }
  if (weather.canopyMat?.uniforms?.uCloudWindOffset) {
    weather.canopyMat.uniforms.uCloudWindOffset.value
      .set(weatherUniforms.uWindDir.value.x, weatherUniforms.uWindDir.value.y)
      .multiplyScalar(elapsed * 0.022);
  }

  // Double-precision wrapped wind & fall advection (immune to float32 jitter)
  const targetGust = 2.6 + rain * 4.4 + Math.sin(elapsed * 0.55) * 1.1 + Math.sin(elapsed * 1.37) * 0.45;
  weather.windGust = Math.max(0.5, targetGust);
  const wx = weatherUniforms.uWindDir.value.x;
  const wz = weatherUniforms.uWindDir.value.y;
  weather.windTravelX = (((weather.windTravelX + wx * weather.windGust * safeDt) % RAIN_BOX_X) + RAIN_BOX_X) % RAIN_BOX_X;
  weather.windTravelZ = (((weather.windTravelZ + wz * weather.windGust * safeDt) % RAIN_BOX_Z) + RAIN_BOX_Z) % RAIN_BOX_Z;
  weather.fallBase = (((weather.fallBase + 18.0 * safeDt) % RAIN_FALL_WRAP) + RAIN_FALL_WRAP) % RAIN_FALL_WRAP;

  // Compute camera forward XZ once for both forward-shifted rain box and splash cone
  let hasFwd = false;
  let fwdX = 0, fwdZ = 1, camAng = Math.PI * 0.5;
  if (camera && typeof camera.getWorldDirection === 'function') {
    camera.getWorldDirection(_tmpDir);
    const hLenSq = _tmpDir.x * _tmpDir.x + _tmpDir.z * _tmpDir.z;
    if (hLenSq > 1e-4) {
      const hLen = Math.sqrt(hLenSq);
      fwdX = _tmpDir.x / hLen;
      fwdZ = _tmpDir.z / hLen;
      camAng = Math.atan2(fwdZ, fwdX);
      hasFwd = true;
      const shift = 7.0 * Math.min(1, hLen * 2.0);
      weather.rainBoxCenter.set(
        camera.position.x + fwdX * shift,
        camera.position.y,
        camera.position.z + fwdZ * shift
      );
    } else {
      weather.rainBoxCenter.copy(camera.position);
    }
  } else {
    weather.rainBoxCenter.copy(camera.position);
  }

  const gfxTier = gameState.settings?.graphics;
  const isLowRuntime = gfxTier === 'low';

  if (weather.canopyMesh) {
    weather.canopyMesh.visible = weatherUniforms.uCloudCover.value > 0.03;
  }

  // Scale active rain streak draw count proportionally to rainfall rate
  if (weather.rainMesh) {
    const showRain = rain > 0.01 && !indoorZone;
    weather.rainMesh.visible = showRain;
    if (showRain) {
      const maxRain = weather.rainMesh.userData.maxCount || 1650;
      const capRain = isLowRuntime ? Math.min(maxRain, 650) : maxRain;
      weather.rainMesh.count = Math.max(1, Math.min(capRain, Math.ceil(capRain * Math.min(1, rain))));
      weather.rainMat.uniforms.uRainGust.value = weather.windGust;
      weather.rainMat.uniforms.uRainFallBase.value = weather.fallBase;
      weather.rainMat.uniforms.uRainWindTravel.value.set(weather.windTravelX, weather.windTravelZ);
    }
  }

  // Distant wind-driven rain curtains (hidden on Low tier & indoors)
  if (weather.mistMesh) {
    const showMist = rain > 0.06 && !indoorZone && !isLowRuntime;
    weather.mistMesh.visible = showMist;
    if (showMist) {
      weather.mistMesh.position.set(camera.position.x, camera.position.y + 1.0, camera.position.z);
    }
  }

  // Forward-biased splashes with capped respawns per frame (shared buffer with crownMesh)
  if (weather.splashMesh && weather.splashAttr) {
    const maxSplashes = weather.splashMesh.userData.maxCount || weather.splashes.length;
    const capSplashes = isLowRuntime ? Math.min(maxSplashes, 64) : maxSplashes;
    const activeSplashes = indoorZone ? 0 : Math.floor(capSplashes * rain);
    weather.splashMesh.visible = activeSplashes > 0;
    weather.splashMesh.count = activeSplashes;
    if (weather.crownMesh) {
      const showCrowns = activeSplashes > 0 && !isLowRuntime;
      weather.crownMesh.visible = showCrowns;
      weather.crownMesh.count = showCrowns ? activeSplashes : 0;
    }
    if (activeSplashes > 0) {
      const px = camera.position.x;
      const pz = camera.position.z;
      const arr = weather.splashAttr.array;
      const maxRespawns = isLowRuntime ? 14 : 32;
      const start = weather.splashCursor % activeSplashes;
      let respawns = 0;
      let nextCursor = start;
      let dirtyAMin = Infinity;
      let dirtyAMax = -1;
      let dirtyBMin = Infinity;
      let dirtyBMax = -1;

      for (let step = 0; step < activeSplashes; step++) {
        const i = (start + step) % activeSplashes;
        const sp = weather.splashes[i];
        const age = elapsed - sp.birth;
        if (age < 0 || age >= sp.life || !(arr[i * 4 + 1] >= -500)) {
          let ang, rad;
          if (hasFwd && Math.random() < 0.78) {
            ang = camAng + (Math.random() - 0.5) * 2.35;
            rad = Math.sqrt(1.2 + Math.random() * 224.0);
          } else {
            ang = Math.random() * Math.PI * 2;
            rad = Math.sqrt(1.0 + Math.random() * 72.0);
          }
          const sx = px + Math.cos(ang) * rad;
          const sz = pz + Math.sin(ang) * rad;
          const stale = age < 0 || age > sp.life * 1.5 || !(arr[i * 4 + 1] >= -500);
          sp.birth = elapsed - Math.random() * (stale ? sp.life : 0.04);
          arr[i * 4 + 0] = sx;
          arr[i * 4 + 1] = terrainH(sx, sz) + 0.04;
          arr[i * 4 + 2] = sz;
          arr[i * 4 + 3] = sp.birth;
          if (i >= start) {
            if (i < dirtyAMin) dirtyAMin = i;
            if (i > dirtyAMax) dirtyAMax = i;
          } else {
            if (i < dirtyBMin) dirtyBMin = i;
            if (i > dirtyBMax) dirtyBMax = i;
          }
          nextCursor = (i + 1) % activeSplashes;
          if (++respawns >= maxRespawns) break;
        }
      }
      weather.splashCursor = nextCursor;
      if (dirtyAMax >= dirtyAMin || dirtyBMax >= dirtyBMin) {
        weather.splashAttr.clearUpdateRanges();
        if (dirtyAMax >= dirtyAMin) {
          weather.splashAttr.addUpdateRange(dirtyAMin * 4, (dirtyAMax - dirtyAMin + 1) * 4);
        }
        if (dirtyBMax >= dirtyBMin) {
          weather.splashAttr.addUpdateRange(dirtyBMin * 4, (dirtyBMax - dirtyBMin + 1) * 4);
        }
        weather.splashAttr.needsUpdate = true;
      }
    }
  }

  // Occasional double-pulse sheet lightning during heavy storms
  let lightningFlash = 0;
  if (rain > 0.72) {
    weather.lightningTimer -= safeDt;
    if (weather.lightningTimer <= 0) {
      weather.lightningAge = 0;
      weather.lightningTimer = 7 + Math.random() * 14;
    }
  }
  if (weather.lightningAge < 0.24) {
    const tL = weather.lightningAge;
    lightningFlash = tL < 0.07 ? 1.0 : (tL > 0.11 && tL < 0.19 ? 0.65 : 0.0);
    weather.lightningAge += safeDt;
  }
  weatherUniforms.uLightning.value = lightningFlash;

  // Overcast sky, fog, and sun modulation composed on top of the day/night cycle
  if (!AT.on) {
    const overcast = THREE.MathUtils.clamp((weatherUniforms.uCloudCover.value - 0.38) / 0.52, 0, 1);
    const dayF = timeUniforms.uDayFactor.value;
    _tmpStormTop.copy(_skyTopStorm).multiplyScalar(THREE.MathUtils.lerp(0.34, 1.0, dayF));
    _tmpStormHor.copy(_skyHorStorm).multiplyScalar(THREE.MathUtils.lerp(0.34, 1.0, dayF));
    _tmpStormHaze.copy(_skyHazeStorm).multiplyScalar(THREE.MathUtils.lerp(0.34, 1.0, dayF));
    _tmpStormBg.copy(_bgStorm).multiplyScalar(THREE.MathUtils.lerp(0.34, 1.0, dayF));

    if (skyShaderMaterial?.uniforms) {
      skyShaderMaterial.uniforms.topColor.value.copy(dayNightBase.skyTop).lerp(_tmpStormTop, overcast);
      skyShaderMaterial.uniforms.horizonColor.value.copy(dayNightBase.skyHorizon).lerp(_tmpStormHor, overcast);
      skyShaderMaterial.uniforms.hazeColor.value.copy(dayNightBase.skyHaze).lerp(_tmpStormHaze, overcast);
    }
    weatherUniforms.uPuddleSkyCol.value.copy(dayNightBase.skyHorizon).lerp(_tmpStormHor, overcast);
    if (lightningFlash > 0.01) {
      weatherUniforms.uPuddleSkyCol.value.r = Math.min(1.4, weatherUniforms.uPuddleSkyCol.value.r + lightningFlash * 0.55);
      weatherUniforms.uPuddleSkyCol.value.g = Math.min(1.4, weatherUniforms.uPuddleSkyCol.value.g + lightningFlash * 0.64);
      weatherUniforms.uPuddleSkyCol.value.b = Math.min(1.4, weatherUniforms.uPuddleSkyCol.value.b + lightningFlash * 0.80);
    }
    if (scene.background && scene.background.isColor) {
      scene.background.copy(dayNightBase.bgColor).lerp(_tmpStormBg, overcast);
    }
    if (scene.fog) {
      _tmpColor.copy(dayNightBase.bgColor).lerp(_tmpStormBg, overcast);
      scene.fog.color.lerp(_tmpColor, 1 - Math.exp(-1.5 * safeDt));
    }
    if (bio && Number.isFinite(bio.groundDensity)) {
      const targetDensity = THREE.MathUtils.lerp(0.00084, 0.0032, rain);
      bio.groundDensity = Math.min(0.02, Math.max(0, bio.groundDensity + (targetDensity - bio.groundDensity) * (1 - Math.exp(-0.5 * safeDt))));
    }
    if (scene.fog && scene.fog.isFogExp2 && (!Number.isFinite(scene.fog.density) || scene.fog.density < 0 || scene.fog.density > 0.02)) {
      scene.fog.density = Number.isFinite(scene.fog.density) ? THREE.MathUtils.clamp(scene.fog.density, 0, 0.02) : 0.00084;
    }
    const isHigh = gfxTier === 'high';
    if (sunLight) {
      const baseSun = dayNightBase.sunIntensity * (isHigh ? 1.08 : 0.95);
      sunLight.intensity = THREE.MathUtils.lerp(baseSun, dayNightBase.sunIntensity * 0.35, overcast);
    }
    if (hemiLight) {
      hemiLight.intensity = THREE.MathUtils.lerp(dayNightBase.hemiIntensity, dayNightBase.hemiIntensity * 1.15, overcast) + lightningFlash * 0.65;
    }
    if (rimLight) {
      const baseRim = isHigh ? dayNightBase.rimIntensity : 0;
      rimLight.intensity = THREE.MathUtils.lerp(baseRim, 0.08, overcast);
    }

    if (weather.canopyMat?.uniforms?.uSunHorizonCol) {
      weather.canopyMat.uniforms.uSunHorizonCol.value.copy(dayNightBase.skyHorizon);
    }
  }

  // Scene-matched rain, mist & backlit sun scatter colors (works even when AT.on is true)
  const refFog = (scene.fog && scene.fog.color && scene.fog.color.isColor)
    ? scene.fog.color
    : weatherUniforms.uPuddleSkyCol.value;
  weather.rainColor.copy(refFog).lerp(_tmpColor.setRGB(0.76, 0.82, 0.90), 0.30).multiplyScalar(1.12);
  weather.mistColor.copy(refFog).lerp(_tmpColor.setRGB(0.58, 0.64, 0.72), 0.18);
  if (lightningFlash > 0.01) {
    const fl = lightningFlash * 0.72;
    weather.rainColor.r = Math.min(1.0, weather.rainColor.r + fl * 0.78);
    weather.rainColor.g = Math.min(1.0, weather.rainColor.g + fl * 0.88);
    weather.rainColor.b = Math.min(1.0, weather.rainColor.b + fl);
    weather.mistColor.r = Math.min(1.0, weather.mistColor.r + fl * 0.45);
    weather.mistColor.g = Math.min(1.0, weather.mistColor.g + fl * 0.52);
    weather.mistColor.b = Math.min(1.0, weather.mistColor.b + fl * 0.64);
  }
  const sunLift = Math.max(0, Math.min(1, (weather.sunDir.y + 0.05) * 4.0)) * (1 - rain * 0.65);
  if (sunLight?.color) {
    weather.sunGlowCol.copy(sunLight.color).multiplyScalar(sunLift * 0.52);
  } else {
    weather.sunGlowCol.setRGB(sunLift * 0.45, sunLift * 0.42, sunLift * 0.34);
  }
}

export function disposeWeather() {
  if (weather.canopyMesh) {
    weather.canopyMesh.parent?.remove(weather.canopyMesh);
    weather.canopyMesh.geometry?.dispose();
    weather.canopyMat?.dispose();
  }
  if (weather.rainMesh) {
    weather.rainMesh.parent?.remove(weather.rainMesh);
    weather.rainMesh.geometry?.dispose();
    weather.rainMat?.dispose();
  }
  if (weather.mistMesh) {
    weather.mistMesh.parent?.remove(weather.mistMesh);
    weather.mistMesh.geometry?.dispose();
    weather.mistMat?.dispose();
  }
  if (weather.splashMesh) {
    weather.splashMesh.parent?.remove(weather.splashMesh);
    weather.splashMesh.geometry?.dispose();
    weather.splashMat?.dispose();
  }
  if (weather.crownMesh) {
    weather.crownMesh.parent?.remove(weather.crownMesh);
    weather.crownMesh.geometry?.dispose();
    weather.crownMat?.dispose();
  }
  weather.canopyMesh = null;
  weather.canopyMat = null;
  weather.rainMesh = null;
  weather.rainMat = null;
  weather.mistMesh = null;
  weather.mistMat = null;
  weather.splashMesh = null;
  weather.splashMat = null;
  weather.crownMesh = null;
  weather.crownMat = null;
  weather.splashAttr = null;
  weather.indoorZone = null;
  weather.splashes.length = 0;
  weather.lightningAge = 99;
  weather.windTravelX = 0;
  weather.windTravelZ = 0;
  weather.fallBase = 0;
  weather.splashCursor = 0;
  weather.biomeTimer = 0;
  weather.cachedSnowTarget = false;
  weather.initialized = false;
}
