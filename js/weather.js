// =============================================================================
// weather.js — Volumetric-Style Flying Clouds & Physically-Based Rain / Soaking
//
// Features:
//   • Two-layer sky clouds inside skyGroup:
//       1. High-altitude wind-driven FBM cloud canopy with sun forward-scattering
//          (silver lining) and self-shadowing.
//       2. Low-altitude drifting 3D multi-puff cumulus clusters that travel
//          linearly with the wind and wrap seamlessly around the player.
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
import { gameState, player, terrainH } from './state.js';
import { dayNightBase, timeUniforms } from './timeCycle.js';

// Shared uniforms referenced directly by terrain, ground, and world materials.
export const weatherUniforms = {
  uTime:          { value: 0 },
  uRainIntensity: { value: 0 }, // 0..1 active falling rainfall rate
  uWetness:       { value: 0 }, // 0..1 absorbed surface moisture (slow soak & dry)
  uPuddleLevel:   { value: 0 }, // 0..1 standing water pooling on flat surfaces
  uCloudCover:    { value: 0.36 },
  uWindDir:       { value: new THREE.Vector2(0.82, 0.57).normalize() },
  uSunDir:        { value: new THREE.Vector3(0.42, 0.68, 0.59).normalize() }
};

// Per-material physical soaking characteristics:
//   darken:      albedo multiplier when 100% soaked (porous = low, waxy/metal = high)
//   wetRough:    target roughness when wet
//   puddleScale: 0 = no pooling (grass/steep), 1 = full flat-surface puddles
export const WETNESS_PROFILES = {
  // Porous mineral & paved surfaces (heavy pore darkening + standing puddles)
  asphalt:       { darken: 0.46, wetRough: 0.16, puddleScale: 1.0 },
  concrete:      { darken: 0.48, wetRough: 0.18, puddleScale: 1.0 },
  sidewalk:      { darken: 0.48, wetRough: 0.18, puddleScale: 1.0 },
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
  return WETNESS_PROFILES[String(type).toLowerCase()] || WETNESS_PROFILES.default;
}

/**
 * Injects physically-inspired wetness darkening, gloss, puddle pooling, and
 * animated raindrop ripples into any MeshStandardMaterial / MeshPhysicalMaterial.
 * Safe to chain on materials that already have a custom onBeforeCompile hook.
 */
export function applyWetnessShader(mat, surfaceType = 'default', opts = {}) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  if (mat.userData?._wetnessHooked) return mat;

  const prof = getWetnessProfile(surfaceType, opts);
  const bucketKey = `${prof.darken.toFixed(1)}_${prof.wetRough.toFixed(1)}_${prof.puddleScale.toFixed(1)}`;
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = typeof mat.customProgramCacheKey === 'function'
    ? mat.customProgramCacheKey.bind(mat)
    : null;

  mat.customProgramCacheKey = () => {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}|wet-${bucketKey}`;
  };

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);

    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uPuddleLevel = weatherUniforms.uPuddleLevel;
    shader.uniforms.uRainIntensity = weatherUniforms.uRainIntensity;
    shader.uniforms.uWetTime = weatherUniforms.uTime;
    shader.uniforms.uWetDarken = { value: prof.darken };
    shader.uniforms.uWetRough = { value: prof.wetRough };
    shader.uniforms.uWetPuddleScale = { value: prof.puddleScale };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWetWorldPos;
        varying vec3 vWetWorldNorm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wetWp4 = modelMatrix * vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wetWp4 = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #endif
        vWetWorldPos = wetWp4.xyz;
        mat3 wetNMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wetNMat = wetNMat * mat3(instanceMatrix);
        #endif
        vWetWorldNorm = normalize(wetNMat * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWetness;
        uniform float uPuddleLevel;
        uniform float uRainIntensity;
        uniform float uWetTime;
        uniform float uWetDarken;
        uniform float uWetRough;
        uniform float uWetPuddleScale;
        varying vec3 vWetWorldPos;
        varying vec3 vWetWorldNorm;

        float wetHash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        vec2 wetRainRipples(vec2 xz, float t) {
          vec2 grad = vec2(0.0);
          for (int i = 0; i < 2; i++) {
            float fi = float(i);
            vec2 uv = xz * (1.85 + fi * 0.65) + vec2(fi * 17.3, fi * 29.1);
            vec2 cell = floor(uv);
            vec2 f = fract(uv) - 0.5;
            float rnd = wetHash21(cell);
            float phase = fract(t * (1.35 + rnd * 0.45) + rnd * 7.0);
            vec2 center = (vec2(wetHash21(cell + 1.7), wetHash21(cell + 8.3)) - 0.5) * 0.52;
            vec2 d = f - center;
            float dist = length(d);
            float radius = phase * 0.44;
            float ring = exp(-abs(dist - radius) * 28.0) * sin((dist - radius) * 52.0);
            float fade = (1.0 - phase) * smoothstep(0.0, 0.08, phase);
            grad += normalize(d + 1e-4) * ring * fade;
          }
          return grad;
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float wetUpMask = clamp(vWetWorldNorm.y, 0.0, 1.0);
        // Horizontal roofs/roads soak 100%; vertical walls get ~38% wind-driven dampness
        float wetExposure = mix(0.38, 1.0, smoothstep(0.15, 0.85, wetUpMask));
        float wetAmount = uWetness * wetExposure;

        float wetPuddle = 0.0;
        if (uWetPuddleScale > 0.01 && uPuddleLevel > 0.001 && wetUpMask > 0.90) {
          float pMacro = sin(vWetWorldPos.x * 0.14 + cos(vWetWorldPos.z * 0.11) * 1.3) * 0.5 + 0.5;
          float pDetail = sin(vWetWorldPos.x * 0.47 - vWetWorldPos.z * 0.41) * 0.5 + 0.5;
          float pMask = pMacro * 0.72 + pDetail * 0.28;
          wetPuddle = smoothstep(0.90, 0.98, wetUpMask)
                    * smoothstep(0.56, 0.80, pMask)
                    * uPuddleLevel * uWetPuddleScale;
        }

        float soakFactor = mix(1.0, uWetDarken, wetAmount);
        // Standing puddles deepen the underlying substrate slightly
        soakFactor *= mix(1.0, 0.78, wetPuddle);
        diffuseColor.rgb *= soakFactor;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (wetAmount > 0.001) {
          roughnessFactor = mix(roughnessFactor, min(roughnessFactor, uWetRough), wetAmount);
        }
        if (wetPuddle > 0.001) {
          roughnessFactor = mix(roughnessFactor, 0.04, wetPuddle);
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (wetPuddle > 0.03 && uRainIntensity > 0.03) {
          vec2 rippleGrad = vec2(0.0);
          float camDistW = length(cameraPosition - vWetWorldPos);
          if (camDistW < 26.0) {
            float rFade = smoothstep(26.0, 8.0, camDistW) * uRainIntensity;
            rippleGrad = wetRainRipples(vWetWorldPos.xz, uWetTime) * (0.14 * rFade);
          }
          vec3 viewRippleNorm = normalize((viewMatrix * vec4(rippleGrad.x, 1.0, rippleGrad.y, 0.0)).xyz);
          normal = normalize(mix(normal, viewRippleNorm, wetPuddle * 0.88));
        }`);
  };

  mat.userData._wetnessHooked = true;
  return mat;
}

// =============================================================================
// 3D CUMULUS CLOUD GEOMETRY BUILDER (MERGED SOFT PUFF CLUSTERS)
// =============================================================================
function createCumulusClusterGeometry() {
  const puffs = [
    { x:  0.0, y:  0.4, z:  0.0, sx: 15.0, sy: 5.4, sz: 12.0 },
    { x: -8.5, y: -0.6, z:  1.8, sx: 11.5, sy: 4.0, sz: 9.5  },
    { x:  8.8, y: -0.4, z: -1.4, sx: 12.0, sy: 4.2, sz: 10.0 },
    { x:  2.2, y:  2.1, z:  2.0, sx: 9.5,  sy: 4.4, sz: 8.5  },
    { x: -3.4, y:  1.6, z: -2.6, sx: 9.0,  sy: 3.8, sz: 8.0  }
  ];

  const base = new THREE.IcosahedronGeometry(1, 1);
  const nonIdx = base.index ? base.toNonIndexed() : base;
  if (nonIdx !== base) base.dispose();

  const bPos = nonIdx.attributes.position;
  const bNorm = nonIdx.attributes.normal;
  const vPerPuff = bPos.count;
  const totalVerts = vPerPuff * puffs.length;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const puffHeights = new Float32Array(totalVerts);

  let ptr = 0;
  for (let p = 0; p < puffs.length; p++) {
    const pf = puffs[p];
    for (let i = 0; i < vPerPuff; i++) {
      const lx = bPos.getX(i);
      const ly = bPos.getY(i);
      const lz = bPos.getZ(i);

      // Flatten cloud bottoms slightly like real condensation level bases
      const flatY = ly < 0 ? ly * 0.45 : ly;

      positions[ptr * 3 + 0] = lx * pf.sx + pf.x;
      positions[ptr * 3 + 1] = flatY * pf.sy + pf.y;
      positions[ptr * 3 + 2] = lz * pf.sz + pf.z;

      const nx = bNorm.getX(i) / pf.sx;
      const ny = bNorm.getY(i) / pf.sy;
      const nz = bNorm.getZ(i) / pf.sz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals[ptr * 3 + 0] = nx / nl;
      normals[ptr * 3 + 1] = ny / nl;
      normals[ptr * 3 + 2] = nz / nl;

      puffHeights[ptr] = THREE.MathUtils.clamp((flatY * pf.sy + pf.y + 3.0) / 8.5, 0, 1);
      ptr++;
    }
  }

  nonIdx.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('aPuffH', new THREE.BufferAttribute(puffHeights, 1));
  geo.computeBoundingSphere();
  return geo;
}

// =============================================================================
// WEATHER RUNTIME STATE
// =============================================================================
const CUMULUS_COUNT = 44;
const CUMULUS_SPAN = 780;
const CUMULUS_HALF = CUMULUS_SPAN * 0.5;

const weather = {
  initialized: false,
  mode: 'auto',          // 'auto' | 'clear' | 'cloudy' | 'rain' | 'storm'
  phase: 'clear',
  phaseTimer: 38,
  targetRain: 0,
  targetCloud: 0.34,
  windSpeed: 7.5,

  canopyMesh: null,
  canopyMat: null,
  cumulusMesh: null,
  cumulusMat: null,
  cumulusSeeds: [],

  rainMesh: null,
  rainMat: null,
  splashMesh: null,
  splashMat: null,
  splashes: []
};

const _dummy = new THREE.Object3D();
const _skyTopClear = new THREE.Color(0x1a3680);
const _skyHorClear = new THREE.Color(0xf57c1a);
const _skyHazeClear = new THREE.Color(0xfde68a);
const _bgClear = new THREE.Color(0xd6a374);

const _skyTopStorm = new THREE.Color(0x263140);
const _skyHorStorm = new THREE.Color(0x526070);
const _skyHazeStorm = new THREE.Color(0x6b7888);
const _bgStorm = new THREE.Color(0x5a6878);

const _tmpColor = new THREE.Color();
const _tmpStormTop = new THREE.Color();
const _tmpStormHor = new THREE.Color();
const _tmpStormHaze = new THREE.Color();
const _tmpStormBg = new THREE.Color();

export function initWeather() {
  if (weather.initialized) return;
  weather.initialized = true;

  const isLow = gameState.settings?.graphics === 'low';

  // 1. Replace legacy box cloudInstancedMesh at skyGroup.children[2] with 3D cumulus clusters
  const legacyClouds = skyGroup.children[2];
  const cumulusGeo = createCumulusClusterGeometry();
  const cumulusMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: weatherUniforms.uTime,
      uCloudOffset: { value: new THREE.Vector2() },
      uCloudCover: weatherUniforms.uCloudCover,
      uRainIntensity: weatherUniforms.uRainIntensity,
      uSunDir: weatherUniforms.uSunDir,
      uTopColor: { value: new THREE.Color(0xfff5e8) },
      uBaseColor: { value: new THREE.Color(0x94a3b8) }
    },
    vertexShader: `
      attribute float aPuffH;
      attribute float aSpeedMul;
      uniform vec2 uCloudOffset;
      uniform float uRainIntensity; // was only declared in the fragment stage -> vertex compile error
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vPuffH;
      void main() {
        vPuffH = aPuffH;
        vec4 wp = vec4(position, 1.0);
        mat3 nMat = mat3(1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          nMat = mat3(instanceMatrix);
        #endif
        // GPU drift: advance by wind * speed mul, wrap around cloud span
        wp.xz += uCloudOffset * aSpeedMul;
        // NB: 'half' is a reserved word in GLSL ES 3.00 (WebGL2) - using it as an identifier makes this
        // whole program fail to compile, so the cumulus clouds never drew and three.js re-bound an
        // invalid program every frame.
        float wrapHalf = 780.0 * 0.5;
        if (wp.x > wrapHalf) wp.x -= 780.0;
        else if (wp.x < -wrapHalf) wp.x += 780.0;
        if (wp.z > wrapHalf) wp.z -= 780.0;
        else if (wp.z < -wrapHalf) wp.z += 780.0;
        // Scale height by rain cover
        wp.y *= (0.85 + uRainIntensity * 0.35);
        vec4 worldPos = modelMatrix * wp;
        vWorldPos = worldPos.xyz;
        vNormalW = normalize(mat3(modelMatrix) * (nMat * normal));
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uCloudCover;
      uniform float uRainIntensity;
      uniform vec3 uSunDir;
      uniform vec3 uTopColor;
      uniform vec3 uBaseColor;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vPuffH;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float vnoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
              mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
              mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        float billow = vnoise(vWorldPos * 0.085 + vec3(uTime * 0.04, 0.0, uTime * 0.03));
        float NdotL = dot(N, L) * 0.5 + 0.5;
        float sunForward = pow(max(dot(-V, L), 0.0), 4.0);

        // Self-shadowed cloud base vs sunlit top + silver lining
        float lightMix = clamp(vPuffH * 0.65 + NdotL * 0.35 + billow * 0.18, 0.0, 1.0);
        vec3 litTop = mix(uTopColor, vec3(0.68, 0.73, 0.80), uRainIntensity * 0.75);
        vec3 darkBase = mix(uBaseColor, vec3(0.24, 0.28, 0.35), uRainIntensity * 0.82);
        vec3 col = mix(darkBase, litTop, lightMix);
        col += vec3(1.0, 0.90, 0.72) * sunForward * (1.0 - uRainIntensity * 0.85) * 0.32;

        float rim = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 0.75);
        float distFade = 1.0 - smoothstep(230.0, 360.0, length(vWorldPos.xz - cameraPosition.xz));
        float coverBoost = smoothstep(0.18, 0.75, uCloudCover);
        float alpha = clamp(rim * (0.55 + billow * 0.45) * distFade * (0.45 + coverBoost * 0.55), 0.0, 0.88);
        if (alpha < 0.02) discard;

        gl_FragColor = vec4(col, alpha);
      }
    `
  });

  const cumulusMesh = new THREE.InstancedMesh(cumulusGeo, cumulusMat, CUMULUS_COUNT);
  cumulusMesh.frustumCulled = false;
  cumulusMesh.renderOrder = 0;
  cumulusMesh.userData.noDetailCull = true;

  weather.cumulusSeeds.length = 0;
  for (let i = 0; i < CUMULUS_COUNT; i++) {
    const s = {
      x: (((i * 197.3) % CUMULUS_SPAN) - CUMULUS_HALF),
      y: 96 + (i % 5) * 9.5 + Math.sin(i * 2.1) * 4,
      z: (((i * 311.7) % CUMULUS_SPAN) - CUMULUS_HALF),
      sx: 0.85 + (i % 4) * 0.28,
      sy: 0.75 + (i % 3) * 0.25,
      sz: 0.85 + ((i + 2) % 4) * 0.26,
      rotY: (i * 1.17) % (Math.PI * 2),
      speedMul: 0.82 + (i % 5) * 0.09
    };
    weather.cumulusSeeds.push(s);
    _dummy.position.set(s.x, s.y, s.z);
    _dummy.rotation.set(0, s.rotY, 0);
    _dummy.scale.set(s.sx, s.sy, s.sz);
    _dummy.updateMatrix();
    cumulusMesh.setMatrixAt(i, _dummy.matrix);
  }
  cumulusMesh.instanceMatrix.needsUpdate = true;

  // Per-instance speed multiplier for GPU drift
  const aSpeedMuls = new Float32Array(CUMULUS_COUNT);
  for (let i = 0; i < CUMULUS_COUNT; i++) {
    aSpeedMuls[i] = weather.cumulusSeeds[i].speedMul;
  }
  cumulusGeo.setAttribute('aSpeedMul', new THREE.BufferAttribute(aSpeedMuls, 1));

  if (legacyClouds && legacyClouds.isInstancedMesh) {
    skyGroup.remove(legacyClouds);
    legacyClouds.geometry?.dispose();
    skyGroup.children.splice(2, 0, cumulusMesh);
    cumulusMesh.parent = skyGroup;
  } else {
    skyGroup.add(cumulusMesh);
  }

  // 2. High-altitude wind-driven FBM cloud canopy inside skyDome (radius 348 < 380)
  const canopyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: weatherUniforms.uTime,
      uCloudCover: weatherUniforms.uCloudCover,
      uRainIntensity: weatherUniforms.uRainIntensity,
      uWindDir: weatherUniforms.uWindDir,
      uSunDir: weatherUniforms.uSunDir
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uCloudCover;
      uniform float uRainIntensity;
      uniform vec2 uWindDir;
      uniform vec3 uSunDir;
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

      float fbmCloud(vec2 p) {
        float v = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += amp * noise2D(p);
          p = rot * p * 2.04 + vec2(1.7, 9.2);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        if (dir.y <= 0.01) discard;

        // Project sky ray onto curved cloud deck
        vec2 skyUV = dir.xz / (dir.y + 0.18);
        vec2 windOffset = uWindDir * (uTime * 0.022);
        vec2 warp = vec2(
          fbmCloud(skyUV * 1.15 + windOffset * 0.6),
          fbmCloud(skyUV * 1.15 - windOffset * 0.4 + vec2(5.2, 1.3))
        );
        float n = fbmCloud(skyUV * 1.85 + windOffset + warp * 0.65);

        // Directional self-shadowing sample toward sun
        vec3 sunD = normalize(uSunDir);
        vec2 sunStep = sunD.xz * 0.14;
        float nSun = fbmCloud((skyUV + sunStep) * 1.85 + windOffset + warp * 0.65);

        float threshold = mix(0.68, 0.24, clamp(uCloudCover, 0.0, 1.0));
        float density = smoothstep(threshold, threshold + 0.26, n);
        float horizonFade = smoothstep(0.01, 0.22, dir.y);
        float alpha = density * horizonFade * mix(0.78, 0.96, uRainIntensity);
        if (alpha < 0.01) discard;

        float shadow = clamp((n - nSun) * 3.2 + 0.55, 0.0, 1.0);
        float sunHalo = pow(max(dot(dir, sunD), 0.0), 8.0) * (1.0 - uRainIntensity * 0.85);

        vec3 brightCloud = mix(vec3(1.0, 0.96, 0.90), vec3(0.64, 0.70, 0.78), uRainIntensity * 0.8);
        vec3 darkCloud   = mix(vec3(0.56, 0.62, 0.72), vec3(0.22, 0.26, 0.33), uRainIntensity * 0.85);
        vec3 col = mix(darkCloud, brightCloud, shadow);
        col += vec3(1.0, 0.86, 0.62) * sunHalo * (1.0 - density * 0.55) * 0.45;

        gl_FragColor = vec4(col, alpha);
      }
    `
  });

  const canopyMesh = new THREE.Mesh(new THREE.SphereGeometry(348, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), canopyMat);
  canopyMesh.renderOrder = -1;
  canopyMesh.userData.noDetailCull = true;
  skyGroup.add(canopyMesh);

  // 3. GPU-wrapped falling rain streaks around camera
  const rainCount = isLow ? 900 : 2200;
  const rainGeo = new THREE.PlaneGeometry(0.032, 1.35);
  const aOffsets = new Float32Array(rainCount * 3);
  const aSeeds = new Float32Array(rainCount);
  for (let i = 0; i < rainCount; i++) {
    aOffsets[i * 3 + 0] = (Math.random() - 0.5) * 38.0;
    aOffsets[i * 3 + 1] = Math.random() * 24.0;
    aOffsets[i * 3 + 2] = (Math.random() - 0.5) * 38.0;
    aSeeds[i] = Math.random();
  }
  rainGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(aOffsets, 3));
  rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeeds, 1));

  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: weatherUniforms.uTime,
      uRainIntensity: weatherUniforms.uRainIntensity,
      uWindDir: weatherUniforms.uWindDir
    },
    vertexShader: `
      attribute vec3 aOffset;
      attribute float aSeed;
      uniform float uTime;
      uniform float uRainIntensity;
      uniform vec2 uWindDir;
      varying float vAlpha;
      varying float vUvY;
      void main() {
        vUvY = uv.y;
        float rainActive = step(aSeed, uRainIntensity); // ('active' is reserved in GLSL ES 3.00)
        vec3 boxSize = vec3(38.0, 24.0, 38.0);
        float fallSpeed = 24.0 + aSeed * 10.0;
        vec3 windVel = vec3(uWindDir.x * 4.5, -fallSpeed, uWindDir.y * 4.5);

        vec3 rel = aOffset + windVel * uTime;
        vec3 wrapped = mod(rel - cameraPosition + boxSize * 0.5, boxSize) - boxSize * 0.5;
        vec3 worldCenter = cameraPosition + wrapped;

        // Billboard around the streak's velocity axis toward the camera
        vec3 axis = normalize(windVel);
        vec3 toCam = normalize(cameraPosition - worldCenter);
        vec3 right = normalize(cross(axis, toCam));
        vec3 localPos = right * position.x + (-axis) * position.y * (0.75 + uRainIntensity * 0.65);

        vec3 wp = worldCenter + localPos;
        float distFade = 1.0 - smoothstep(11.0, 19.0, length(wrapped.xz));
        vAlpha = rainActive * distFade * (0.22 + uRainIntensity * 0.32);

        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      varying float vUvY;
      void main() {
        if (vAlpha <= 0.005) discard;
        float taper = sin(vUvY * 3.14159265);
        gl_FragColor = vec4(0.84, 0.90, 0.97, vAlpha * taper);
      }
    `
  });

  const rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 6;
  rainMesh.userData.noDetailCull = true;
  rainMesh.visible = false;
  scene.add(rainMesh);

  // 4. Surface raindrop splash rings on terrain, roads, and roofs
  const splashCount = isLow ? 60 : 180;
  const splashGeo = new THREE.RingGeometry(0.06, 0.14, 12);
  splashGeo.rotateX(-Math.PI / 2);
  const splashMat = new THREE.MeshBasicMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  const splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, splashCount);
  splashMesh.frustumCulled = false;
  splashMesh.renderOrder = 5;
  splashMesh.userData.noDetailCull = true;
  splashMesh.visible = false;
  scene.add(splashMesh);

  weather.splashes.length = 0;
  for (let i = 0; i < splashCount; i++) {
    weather.splashes.push({
      x: 0, y: -999, z: 0,
      age: Math.random(),
      life: 0.24 + Math.random() * 0.18
    });
    _dummy.position.set(0, -999, 0);
    _dummy.scale.setScalar(0.001);
    _dummy.updateMatrix();
    splashMesh.setMatrixAt(i, _dummy.matrix);
  }
  splashMesh.instanceMatrix.needsUpdate = true;

  weather.canopyMesh = canopyMesh;
  weather.canopyMat = canopyMat;
  weather.cumulusMesh = cumulusMesh;
  weather.cumulusMat = cumulusMat;
  weather.rainMesh = rainMesh;
  weather.rainMat = rainMat;
  weather.splashMesh = splashMesh;
  weather.splashMat = splashMat;
  weather.splashBufferCleared = false;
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
  } else {
    weather.phase = 'clearing';
    weather.phaseTimer = 30 + Math.random() * 20;
    weather.targetCloud = 0.48;
    weather.targetRain = 0.0;
  }
}

export function setWeather(preset, { instant = false } = {}) {
  if (preset === 'auto') {
    weather.mode = 'auto';
    weather.phaseTimer = 1;
    return;
  }
  weather.mode = preset;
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
  }
  if (instant) {
    weatherUniforms.uCloudCover.value = weather.targetCloud;
    weatherUniforms.uRainIntensity.value = weather.targetRain;
    weatherUniforms.uWetness.value = weather.targetRain > 0 ? 1.0 : 0.0;
    weatherUniforms.uPuddleLevel.value = weather.targetRain > 0.3 ? 0.9 : 0.0;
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

export function updateWeather(dt, elapsed, { bio = null } = {}) {
  if (!weather.initialized) initWeather();

  weatherUniforms.uTime.value = elapsed;

  if (weather.mode === 'auto') {
    advanceAutoWeather(dt);
  }

  // Smooth cloud build-up and rain rate transitions
  const cloudRate = dt * 0.08;
  weatherUniforms.uCloudCover.value +=
    (weather.targetCloud - weatherUniforms.uCloudCover.value) * Math.min(1, cloudRate);

  const rainRate = weather.targetRain > weatherUniforms.uRainIntensity.value ? dt * 0.14 : dt * 0.18;
  weatherUniforms.uRainIntensity.value +=
    (weather.targetRain - weatherUniforms.uRainIntensity.value) * Math.min(1, rainRate);

  const rain = weatherUniforms.uRainIntensity.value;

  // Surface soaking & drying hysteresis:
  // Surfaces soak in ~18s of rain and dry out gradually over ~65s after rain stops.
  if (rain > 0.05) {
    const soakSpeed = (0.035 + rain * 0.045) * dt;
    weatherUniforms.uWetness.value = Math.min(1, weatherUniforms.uWetness.value + soakSpeed);
  } else {
    const drySpeed = 0.015 * dt;
    weatherUniforms.uWetness.value = Math.max(0, weatherUniforms.uWetness.value - drySpeed);
  }

  // Standing puddles form only after surfaces are saturated (> 0.45) and drain first
  const wet = weatherUniforms.uWetness.value;
  if (rain > 0.15 && wet > 0.45) {
    const poolSpeed = (rain * 0.045) * dt;
    weatherUniforms.uPuddleLevel.value = Math.min(1, weatherUniforms.uPuddleLevel.value + poolSpeed);
  } else {
    const drainSpeed = 0.028 * dt;
    weatherUniforms.uPuddleLevel.value = Math.max(0, weatherUniforms.uPuddleLevel.value - drainSpeed);
  }

  // Sync sun direction for cloud lighting
  if (sunLight && sunLight.target) {
    weatherUniforms.uSunDir.value
      .subVectors(sunLight.position, sunLight.target.position)
      .normalize();
  }

  // Advance GPU cloud offset uniform; vertex shader wraps per-instance positions
  if (weather.cumulusMat) {
    const wx = weatherUniforms.uWindDir.value.x * weather.windSpeed * dt;
    const wz = weatherUniforms.uWindDir.value.y * weather.windSpeed * dt;
    weather.cumulusMat.uniforms.uCloudOffset.value.x += wx;
    weather.cumulusMat.uniforms.uCloudOffset.value.y += wz;
  }

  // The cumulus puffs are ~17k transparent triangles of sky overdraw. They were silently broken (shader
  // compile error) and are now live, so keep them off the low tier where fill-rate is scarcest.
  if (weather.cumulusMesh) {
    const showCumulus = gameState.settings?.graphics !== 'low';
    if (weather.cumulusMesh.visible !== showCumulus) weather.cumulusMesh.visible = showCumulus;
  }

  // Toggle rain particles & animate ground splashes
  if (weather.rainMesh) {
    weather.rainMesh.visible = rain > 0.01;
  }

  if (weather.splashMesh) {
    const activeSplashes = Math.floor(weather.splashes.length * rain);
    weather.splashMesh.visible = activeSplashes > 0;
    if (activeSplashes > 0) {
      const px = camera.position.x;
      const pz = camera.position.z;
      const m = weather.splashMesh.instanceMatrix.array;

      for (let i = 0; i < weather.splashes.length; i++) {
        const sp = weather.splashes[i];
        const base = i * 16;
        if (i >= activeSplashes) {
          m[base + 12] = 0;
          m[base + 13] = -999;
          m[base + 14] = 0;
          m[base + 0] = 0.001; m[base + 5] = 0.001; m[base + 10] = 0.001;
          m[base + 15] = 1;
          continue;
        }

        sp.age += dt / sp.life;
        if (sp.age >= 1.0 || sp.y < -500) {
          sp.age = sp.age % 1.0;
          const ang = Math.random() * Math.PI * 2;
          const rad = 1.5 + Math.random() * 17.5;
          sp.x = px + Math.cos(ang) * rad;
          sp.z = pz + Math.sin(ang) * rad;
          sp.y = terrainH(sp.x, sp.z) + 0.03;
        }

        const scale = 0.35 + sp.age * 1.45;
        m[base + 12] = sp.x;
        m[base + 13] = sp.y;
        m[base + 14] = sp.z;
        m[base + 0] = scale; m[base + 5] = scale; m[base + 10] = scale;
        m[base + 15] = 1;
      }
      weather.splashMesh.instanceMatrix.needsUpdate = true;
      weather.splashBufferCleared = false;
    } else if (!weather.splashBufferCleared) {
      const m = weather.splashMesh.instanceMatrix.array;
      for (let i = 0; i < weather.splashes.length; i++) {
        const base = i * 16;
        m[base + 12] = 0;
        m[base + 13] = -999;
        m[base + 14] = 0;
        m[base + 0] = 0.001; m[base + 5] = 0.001; m[base + 10] = 0.001;
        m[base + 15] = 1;
      }
      weather.splashMesh.instanceMatrix.needsUpdate = true;
      weather.splashBufferCleared = true;
    }
  }

  // Overcast sky, fog, and sun modulation composed on top of the day/night cycle
  // (when atmosphere override AT.on is not active).
  if (!AT.on) {
    const overcast = THREE.MathUtils.clamp((weatherUniforms.uCloudCover.value - 0.38) / 0.52, 0, 1);
    // Storm targets darken to slate at night and lighten to cool gray by day.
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
    if (scene.background && scene.background.isColor) {
      scene.background.copy(dayNightBase.bgColor).lerp(_tmpStormBg, overcast);
    }
    if (scene.fog) {
      _tmpColor.copy(dayNightBase.bgColor).lerp(_tmpStormBg, overcast);
      scene.fog.color.lerp(_tmpColor, Math.min(1, dt * 1.5));
    }
    if (bio && Number.isFinite(bio.groundDensity)) {
      const targetDensity = THREE.MathUtils.lerp(0.0028, 0.0068, rain);
      bio.groundDensity = Math.min(0.02, Math.max(0, bio.groundDensity + (targetDensity - bio.groundDensity) * Math.min(1, dt * 0.5)));
    }
    if (scene.fog && (!Number.isFinite(scene.fog.density) || scene.fog.density < 0 || scene.fog.density > 0.02)) {
      scene.fog.density = Number.isFinite(scene.fog.density) ? THREE.MathUtils.clamp(scene.fog.density, 0, 0.02) : 0.0028;
    }
    const isHigh = gameState.settings?.graphics === 'high';
    if (sunLight) {
      const baseSun = dayNightBase.sunIntensity * (isHigh ? 1.08 : 0.95);
      sunLight.intensity = THREE.MathUtils.lerp(baseSun, dayNightBase.sunIntensity * 0.35, overcast);
    }
    if (hemiLight) {
      hemiLight.intensity = THREE.MathUtils.lerp(dayNightBase.hemiIntensity, dayNightBase.hemiIntensity * 1.15, overcast);
    }
    if (rimLight) {
      const baseRim = isHigh ? dayNightBase.rimIntensity : 0;
      rimLight.intensity = THREE.MathUtils.lerp(baseRim, 0.08, overcast);
    }

    // Tint cumulus clouds: warm sunlit tops by day/sunset, moonlit slate at night.
    if (weather.cumulusMat?.uniforms) {
      weather.cumulusMat.uniforms.uTopColor.value
        .copy(timeUniforms.uSunLightCol.value)
        .lerp(_tmpColor.setRGB(0.68, 0.73, 0.80), rain * 0.75);
      weather.cumulusMat.uniforms.uBaseColor.value
        .copy(dayNightBase.skyHorizon)
        .lerp(_tmpColor.setRGB(0.24, 0.28, 0.35), rain * 0.82);
    }
  }
}

export function disposeWeather() {
  if (weather.canopyMesh) {
    weather.canopyMesh.parent?.remove(weather.canopyMesh);
    weather.canopyMesh.geometry?.dispose();
    weather.canopyMat?.dispose();
  }
  if (weather.cumulusMesh) {
    weather.cumulusMesh.parent?.remove(weather.cumulusMesh);
    weather.cumulusMesh.geometry?.dispose();
    weather.cumulusMat?.dispose();
  }
  if (weather.rainMesh) {
    weather.rainMesh.parent?.remove(weather.rainMesh);
    weather.rainMesh.geometry?.dispose();
    weather.rainMat?.dispose();
  }
  if (weather.splashMesh) {
    weather.splashMesh.parent?.remove(weather.splashMesh);
    weather.splashMesh.geometry?.dispose();
    weather.splashMat?.dispose();
  }
  weather.initialized = false;
}
