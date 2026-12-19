import * as THREE from 'three';
import PLAN from './worldPlan.js';
import { camera, scene, skyGroup, sunLight, worldRoot } from './engine.js';
import {
  collidesHorizontally, computeSupportFloor, gameState, hooks, keys, player, pushFeed, waterZones, terrainH
} from './state.js';
import { sfx } from './audio.js';
import { buildSurfboard, spawnParticles } from './items.js';
import { buildJetskiMesh } from './vehicleModels.js';
import { vehicles } from './vehicles.js';

export const waterBodies = [];
export const floatingProps = [];

let ridingBoard;
export const swimState = {
  surfing: false,
  jet: false,
  active: false,
  submerged: false,
  wading: false,
  depth: 0,
  submersion: 0,
  oxygen: 100,
  maxOxygen: 100,
  y: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  yaw: 0,
  pitch: 0,
  strokePhase: 0,
  lastBodyId: null,
  drownTick: 0,
  drownWarned: false
};

let waterElapsed = 0;
let savedSurfaceFog = null;
let savedSurfaceBg = null;
let savedSkyVisible = null;
let underwaterActive = false;
let forcedQuality = null;

const UNDERWATER_FOG_COLOR = new THREE.Color(0x074b6e);
const UNDERWATER_FOG_DENSITY = 0.046;

const DEFAULT_SKY_COLOR = new THREE.Color(0x64a0de);
const DEFAULT_HORIZON_COLOR = new THREE.Color(0xb8d9ee);
const _playerWakeVec = new THREE.Vector4(0, 0, 0, 0);
const _fogColorVec = new THREE.Color(0xb8d9ee);
const _propWakeVecs = [
  new THREE.Vector4(0, 0, 1, 0),
  new THREE.Vector4(0, 0, 1, 0),
  new THREE.Vector4(0, 0, 1, 0),
  new THREE.Vector4(0, 0, 1, 0)
];
const _propWakeDists = [1e9, 1e9, 1e9, 1e9];
const _wakeBox = new THREE.Box3();
const _wakeSize = new THREE.Vector3();

// Near-field high-resolution water patch parameters (zero-hitch strip-shifted grid)
const NEAR_SEGS = 80;
const NEAR_CELL = 2.5;
const NEAR_SIZE = NEAR_SEGS * NEAR_CELL; // 200 m square
const NEAR_HALF = NEAR_SIZE * 0.5;       // 100 m radius around camera
const NEAR_STEP_CELLS = 4;
const NEAR_STEP = NEAR_STEP_CELLS * NEAR_CELL; // 10 m snap step

// Shared 5-wave Gerstner parameters (sum of q = 0.78 < 1.0 so crests pinch cleanly without folding)
// Kept 1:1 with GLSL evalGerstnerWave below.
const OCEAN_WAVES = [
  { dx: 0.8384, dz: 0.5450, k: 0.26, amp: 0.210, q: 0.26, spd: 1.45 },
  { dx: -0.4226, dz: 0.9063, k: 0.39, amp: 0.150, q: 0.20, spd: 1.78 },
  { dx: 0.6820, dz: -0.7314, k: 0.66, amp: 0.088, q: 0.15, spd: 2.28 },
  { dx: -0.8829, dz: -0.4695, k: 1.12, amp: 0.044, q: 0.10, spd: 2.92 },
  { dx: 0.2756, dz: -0.9613, k: 1.70, amp: 0.022, q: 0.07, spd: 3.55 }
];

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function resolveGraphicsTier() {
  const raw =
    forcedQuality ??
    gameState?.graphicsQuality ??
    gameState?.graphics ??
    gameState?.quality ??
    gameState?.gfx ??
    gameState?.settings?.graphics ??
    gameState?.settings?.quality;

  if (typeof raw === 'number') {
    if (raw <= 0) return 0;
    if (raw === 1) return 1;
    return 2;
  }
  if (typeof raw === 'string') {
    const s = raw.toLowerCase();
    if (s === 'low' || s === 'fast' || s === 'performance') return 0;
    if (s === 'med' || s === 'medium' || s === 'balanced') return 1;
    return 2;
  }
  return 2;
}

export function setWaterQuality(tier) {
  forcedQuality = tier ?? null;
  const q = resolveGraphicsTier();
  for (let i = 0; i < waterShaderUniforms.length; i++) {
    waterShaderUniforms[i].uQuality.value = q;
  }
  for (let i = 0; i < seabedShaderUniforms.length; i++) {
    seabedShaderUniforms[i].uQuality.value = q;
  }
}

// 5-wave Gerstner vertical profile synced with GPU vertex shader
export function sampleOceanWave(x, z, time = waterElapsed, scale = 1.0, depth = 99.0) {
  if (scale <= 0.001) return 0;
  const shoreAtten = depth < 1.4 ? smoothstep(0.0, 1.4, Math.max(0, depth)) : 1.0;
  if (shoreAtten <= 0.0001) return 0;

  const swell = 1 + 1.55 * smoothstep(1.6, 6.4, depth);
  let h = 0;
  for (let i = 0; i < OCEAN_WAVES.length; i++) {
    const w = OCEAN_WAVES[i];
    h += Math.sin((x * w.dx + z * w.dz) * w.k - time * w.spd) * w.amp * (i < 2 ? swell : 1);
  }
  return h * scale * shoreAtten;
}

const JAPAN_SHORE = { x0: 1060, x1: 1420, z0: 460, z1: 840 };
const MAINLAND_EAST_X = 562;

const OCEAN_SHORE_SEGMENTS = [
  [28, 168, 138, 168, 0.155],
  [28, 168, 28, 208, 0.155],
  [138, 168, 138, 208, 0.155],
  [-50, 208, 28, 208, 0.155],
  [138, 208, 164, 208, 0.155],
  [-50, 208, -50, 320, 0.155],
  [164, 208, 164, 220, -0.01],
  [164, 220, 368, 220, -0.01],
  [368, 220, 368, 320, 0.155],
  [368, 320, MAINLAND_EAST_X, 320, 0.155],
  [-260, 320, -50, 320, 0.155],
  [-260, 320, -260, 380, 0.155],
  [-260, 380, MAINLAND_EAST_X, 380, 0.155],
  [MAINLAND_EAST_X, 220, MAINLAND_EAST_X, 320, 0.155],
  [MAINLAND_EAST_X, 380, MAINLAND_EAST_X, 1060, 0.155],
  [JAPAN_SHORE.x0, JAPAN_SHORE.z0, JAPAN_SHORE.x1, JAPAN_SHORE.z0, 0.155],
  [JAPAN_SHORE.x0, JAPAN_SHORE.z1, JAPAN_SHORE.x1, JAPAN_SHORE.z1, 0.155],
  [JAPAN_SHORE.x0, JAPAN_SHORE.z0, JAPAN_SHORE.x0, JAPAN_SHORE.z1, 0.155],
  [JAPAN_SHORE.x1, JAPAN_SHORE.z0, JAPAN_SHORE.x1, JAPAN_SHORE.z1, 0.155]
];

const PRECOMPUTED_SHORE_SEGS = OCEAN_SHORE_SEGMENTS.map(([ax, az, bx, bz, topY]) => {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  return {
    ax,
    az,
    vx,
    vz,
    invLenSq: lenSq > 1e-6 ? 1.0 / lenSq : 0,
    topY
  };
});

// The seabed is part of the world heightfield (worldPlan), so the bed IS the terrain.
export function getOceanBedY(x, z) {
  return PLAN.planHeight(x, z);
}

const waterLevel = (wb, z) => wb.surfaceAtZ ? wb.surfaceAtZ(z) : wb.surfaceY;

export function getWaterBodyAt(x, z) {
  for (let i = waterBodies.length - 1; i >= 0; i--) {
    const wb = waterBodies[i];
    if (x >= wb.minX && x <= wb.maxX && z >= wb.minZ && z <= wb.maxZ) {
      if (wb.landAware && terrainH(x, z) >= wb.surfaceY - 0.015) continue;
      if (wb.contains && !wb.contains(x, z)) continue;
      return wb;
    }
  }
  return null;
}

export function getWaterHeightAt(x, z, time = waterElapsed) {
  const wb = getWaterBodyAt(x, z);
  if (!wb) return null;
  const bed = wb.bedFn ? wb.bedFn(x, z) : wb.bedY;
  const stillDepth = Math.max(0, waterLevel(wb, z) - bed);
  return waterLevel(wb, z) + sampleOceanWave(x, z, time, wb.waveScale, stillDepth);
}

export function getWaterBedAt(x, z) {
  const wb = getWaterBodyAt(x, z);
  if (!wb) return null;
  return wb.bedFn ? wb.bedFn(x, z) : wb.bedY;
}

export function getWaterDepthAt(x, z, time = waterElapsed) {
  const wb = getWaterBodyAt(x, z);
  if (!wb) return 0;
  const bed = wb.bedFn ? wb.bedFn(x, z) : wb.bedY;
  const stillDepth = Math.max(0, waterLevel(wb, z) - bed);
  const surf = waterLevel(wb, z) + sampleOceanWave(x, z, time, wb.waveScale, stillDepth);
  return Math.max(0, surf - bed);
}

export function isSwimming() {
  return swimState.active;
}

const waterShaderUniforms = [];
const seabedShaderUniforms = [];
const _sunDirVec = new THREE.Vector3(0.44, 0.66, -0.61);
const _sunColorVec = new THREE.Color(1.0, 0.97, 0.90);

let _waterDetailTex = null;
function getWaterDetailTexture() {
  if (_waterDetailTex) return _waterDetailTex;
  const size = 256;
  const mask = size - 1;
  const data = new Uint8Array(size * size * 4);

  const hash = (x, y, seed) => {
    let n = Math.imul(x & mask, 374761393) + Math.imul(y & mask, 668265263) + Math.imul(seed, 1442695041);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };

  const smoothNoise = (u, v, period, seed) => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const pMask = period - 1;
    const x0 = ix & pMask, x1 = (ix + 1) & pMask;
    const y0 = iy & pMask, y1 = (iy + 1) & pMask;
    const a = hash(x0, y0, seed);
    const b = hash(x1, y0, seed);
    const c = hash(x0, y1, seed);
    const d = hash(x1, y1, seed);
    const ab = a + (b - a) * sx;
    return ab + ((c + (d - c) * sx) - ab) * sy;
  };

  const ridgedNoise = (u, v, period, seed) => {
    const n = smoothNoise(u, v, period, seed) * 2.0 - 1.0;
    const r = 1.0 - Math.abs(n);
    return r * r;
  };

  const voronoiCaustic = (u, v, cells, seed) => {
    const x = u * cells;
    const y = v * cells;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const cMask = cells - 1;
    let d1Sq = 8.0, d2Sq = 8.0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = (ix + ox) & cMask;
        const cy = (iy + oy) & cMask;
        const px = ox + hash(cx, cy, seed) - fx;
        const py = oy + hash(cx, cy, seed + 97) - fy;
        const dSq = px * px + py * py;
        if (dSq < d1Sq) { d2Sq = d1Sq; d1Sq = dSq; }
        else if (dSq < d2Sq) { d2Sq = dSq; }
      }
    }
    const edge = Math.max(0, 1.0 - Math.min(1.0, (Math.sqrt(d2Sq) - Math.sqrt(d1Sq)) * 2.7));
    return Math.pow(edge, 2.6);
  };

  const rippleH = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      // R: 5-octave lacy organic noise (blended with ridged veins) for seafoam breakup & cloud wisps
      const fBase = smoothNoise(u, v, 4, 7) * 0.36
        + smoothNoise(u, v, 8, 11) * 0.25
        + smoothNoise(u, v, 16, 23) * 0.17
        + smoothNoise(u, v, 32, 37) * 0.13
        + smoothNoise(u, v, 64, 43) * 0.09;
      const fVein = ridgedNoise(u + 0.13, v + 0.27, 8, 59) * 0.55
        + ridgedNoise(u, v, 16, 73) * 0.45;
      const foam = Math.min(1.0, fBase * 0.62 + fVein * 0.44);

      // G: crisp dual-scale Voronoi cellular caustic web
      const caust = Math.min(
        1.0,
        voronoiCaustic(u, v, 8, 53) * 0.68 + voronoiCaustic(u + 0.37, v + 0.19, 16, 71) * 0.48
      );
      data[idx * 4] = Math.round(foam * 255);
      data[idx * 4 + 1] = Math.round(caust * 255);

      // Tileable mixed smooth + ridged wind-wavelet heightfield for crisp BA normal gradients
      rippleH[idx] = smoothNoise(u, v, 4, 97) * 0.24
        + ridgedNoise(u, v, 8, 109) * 0.30
        + smoothNoise(u, v, 16, 131) * 0.22
        + ridgedNoise(u + 0.21, v + 0.43, 32, 163) * 0.16
        + smoothNoise(u, v, 64, 197) * 0.08;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask, yp = (y + 1) & mask;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask, xp = (x + 1) & mask;
      const idx = y * size + x;
      const dx = (rippleH[y * size + xp] - rippleH[y * size + xm]) * 6.8;
      const dz = (rippleH[yp * size + x] - rippleH[ym * size + x]) * 6.8;
      data[idx * 4 + 2] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
      data[idx * 4 + 3] = Math.max(0, Math.min(255, Math.round(128 + dz * 127)));
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _waterDetailTex = tex;
  return tex;
}

const WATER_VERTEX_SHADER = `
uniform float uTime;
uniform float uWaveScale;
attribute float aDepth;

varying float vDepth;
varying float vShoreAtten;
varying float vWaveDisp;
varying float vCrestPinch;
varying vec3 vWorldPosW;
varying vec3 vWorldMacroNormal;
varying vec3 vToCam;

void addGerstnerWave(
  vec2 p,
  float t,
  vec2 dir,
  float k,
  float amp,
  float q,
  float spd,
  float weight,
  inout vec3 disp,
  inout vec3 dPdx,
  inout vec3 dPdz
) {
  if (weight <= 0.0001) return;
  float a = amp * weight;
  float qw = q * weight;
  float hAmp = qw / k;
  float phase = dot(p, dir) * k - t * spd;
  float s = sin(phase);
  float c = cos(phase);

  disp.x += dir.x * (hAmp * c);
  disp.y += a * s;
  disp.z += dir.y * (hAmp * c);

  float ka = k * a;
  dPdx += vec3(-qw * dir.x * dir.x * s, ka * dir.x * c, -qw * dir.x * dir.y * s);
  dPdz += vec3(-qw * dir.x * dir.y * s, ka * dir.y * c, -qw * dir.y * dir.y * s);
}

void main() {
  vec4 baseWorld = modelMatrix * vec4(position, 1.0);
  float shoreAtten = smoothstep(0.0, 1.4, max(aDepth, 0.0));
  float s = clamp(uWaveScale, 0.0, 1.6) * shoreAtten;

  // Fade the two shortest chop waves smoothly before the 100 m near-mesh seam
  // so nearMesh and baseMesh match identically along their boundary.
  float camDistXZ = length(baseWorld.xz - cameraPosition.xz);
  float fineFade = 1.0 - smoothstep(55.0, 88.0, camDistXZ);

  vec3 disp = vec3(0.0);
  vec3 dPdx = vec3(1.0, 0.0, 0.0);
  vec3 dPdz = vec3(0.0, 0.0, 1.0);

  if (s > 0.001) {
    float swell = s * (1.0 + 1.55 * smoothstep(1.6, 6.4, aDepth));
    addGerstnerWave(baseWorld.xz, uTime, vec2(0.8384, 0.5450), 0.26, 0.210, 0.26, 1.45, swell, disp, dPdx, dPdz);
    addGerstnerWave(baseWorld.xz, uTime, vec2(-0.4226, 0.9063), 0.39, 0.150, 0.20, 1.78, swell, disp, dPdx, dPdz);
    addGerstnerWave(baseWorld.xz, uTime, vec2(0.6820, -0.7314), 0.66, 0.088, 0.15, 2.28, s, disp, dPdx, dPdz);
    addGerstnerWave(baseWorld.xz, uTime, vec2(-0.8829, -0.4695), 1.12, 0.044, 0.10, 2.92, s * fineFade, disp, dPdx, dPdz);
    addGerstnerWave(baseWorld.xz, uTime, vec2(0.2756, -0.9613), 1.70, 0.022, 0.07, 3.55, s * fineFade, disp, dPdx, dPdz);
  }

  vec3 worldPos = baseWorld.xyz + disp;
  vec3 macroN = normalize(cross(dPdz, dPdx));
  // Jacobian horizontal compression: < 1.0 at pinched crests, > 1.0 in broad troughs
  float jacobian = dPdx.x * dPdz.z - dPdx.z * dPdz.x;
  float pinch = clamp((0.92 - jacobian) * 1.65, 0.0, 1.0) * smoothstep(-0.08, 0.18, disp.y);

  vDepth = aDepth;
  vShoreAtten = shoreAtten;
  vWaveDisp = disp.y;
  vCrestPinch = pinch;
  vWorldPosW = worldPos;
  vWorldMacroNormal = macroN;
  vToCam = cameraPosition - worldPos;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

export const OCEAN_HIGHLIGHT = `
float oceanHighlight(vec3 normalDir, vec3 viewDir, vec3 activeLightDir, float NdotV, float distanceToEye) {
    // GGX distribution with a grazing-angle visibility term. Broaden
    // unresolved highlights in the distance to suppress pixel shimmer.
    vec3 H_w = normalize(activeLightDir + viewDir);
    float nh = clamp(dot(normalDir, H_w), 0.0, 1.0);
    float nl = max(dot(normalDir, activeLightDir), 0.0);
    float a2 = mix(0.0016, 0.009, smoothstep(24.0, 245.0, distanceToEye));
    float denom = nh * nh * (a2 - 1.0) + 1.0;
    float distribution = a2 / (3.141593 * denom * denom);
    float visibility = nl / max(0.08, 2.0 * (NdotV + nl));
    float vh = clamp(1.0 - dot(viewDir, H_w), 0.0, 1.0);
    float reflectance = 0.0204 + 0.9796 * vh * vh * vh * vh * vh;
    return min(1.65, distribution * visibility * reflectance * 2.5);
}
`;

const WATER_FRAGMENT_SHADER = `
uniform float uTime;
uniform float uWaveScale;
uniform float uQuality;
uniform sampler2D uDetailMap;
uniform vec3 uShallowColor;
uniform vec3 uDeepColor;
uniform vec3 uFoamColor;
uniform vec3 uSkyColor;
uniform vec3 uHorizonColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec4 uPlayerWake;
uniform vec4 uPropWakes[4];
uniform vec4 uFlow;
uniform vec4 uBodyBounds;
uniform vec4 uNearHole;
uniform float uUseNearHole;
uniform float uClipBody;
uniform float uFogMode;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uFogNear;
uniform float uFogFar;

varying float vDepth;
varying float vShoreAtten;
varying float vWaveDisp;
varying float vCrestPinch;
varying vec3 vWorldPosW;
varying vec3 vWorldMacroNormal;
varying vec3 vToCam;

${OCEAN_HIGHLIGHT}
void main() {
  // Seamless clip between base ocean mesh and high-density camera-following near patch
  if (uClipBody > 0.5) {
    if (
      vWorldPosW.x < uBodyBounds.x || vWorldPosW.x > uBodyBounds.z ||
      vWorldPosW.z < uBodyBounds.y || vWorldPosW.z > uBodyBounds.w
    ) discard;
  }
  if (uUseNearHole > 0.5) {
    if (
      vWorldPosW.x > uNearHole.x && vWorldPosW.x < uNearHole.z &&
      vWorldPosW.z > uNearHole.y && vWorldPosW.z < uNearHole.w
    ) discard;
  }

  float viewDistW = length(vToCam);
  vec3 V_w = vToCam / max(viewDistW, 1e-4);
  float vDepthPos = max(vDepth, 0.0);

  vec3 rawSun = normalize(uSunDir);
  float dayAmt = smoothstep(-0.08, 0.16, rawSun.y);
  float sunsetBand = (1.0 - smoothstep(0.08, 0.34, abs(rawSun.y - 0.11))) * smoothstep(-0.06, 0.05, rawSun.y);
  vec3 activeLightDir = dayAmt > 0.01
    ? normalize(vec3(rawSun.x, max(rawSun.y, 0.05), rawSun.z))
    : normalize(vec3(-rawSun.x, 0.38, -rawSun.z));
  vec3 activeLightCol = mix(vec3(0.22, 0.34, 0.58), uSunColor, dayAmt);

  // Tight world-space multi-octave ripple UVs (~14 m, 6.0 m, 2.4 m)
  vec2 uvDet1;
  vec2 uvDet2;
  vec2 uvDet3;
  if (uFlow.w > 0.01) {
    vec2 fDir = uFlow.xy;
    vec2 fPerp = vec2(-fDir.y, fDir.x);
    vec2 fc = vec2(dot(vWorldPosW.xz, fPerp), dot(vWorldPosW.xz, fDir));
    float fSpd = max(0.35, uFlow.z);
    uvDet1 = vec2(fc.x * 0.095, fc.y * 0.048 - uTime * fSpd * 0.11);
    uvDet2 = vec2(fc.x * 0.185 + 0.37, fc.y * 0.105 - uTime * fSpd * 0.19);
    uvDet3 = vec2(fc.x * 0.420 - 0.19, fc.y * 0.280 - uTime * fSpd * 0.32);
  } else {
    vec2 drift = uFlow.xy * (uTime * uFlow.z * 0.018);
    // Layer 1 (~14 m wind swells)
    uvDet1 = vWorldPosW.xz * 0.072 + vec2(uTime * 0.026, uTime * 0.017) + drift;
    // Layer 2 (~6.0 m medium wavelets, rotated ~37 deg)
    uvDet2 = vec2(
      vWorldPosW.x * 0.132 - vWorldPosW.z * 0.099,
      vWorldPosW.x * 0.099 + vWorldPosW.z * 0.132
    ) + vec2(-uTime * 0.031, uTime * 0.041) + drift * 0.6;
    // Layer 3 (~2.4 m crisp close-up chop, rotated ~-58 deg)
    uvDet3 = vec2(
      vWorldPosW.x * 0.220 + vWorldPosW.z * 0.352,
      -vWorldPosW.x * 0.352 + vWorldPosW.z * 0.220
    ) + vec2(uTime * 0.048, -uTime * 0.039);
  }

  // Always keep at least 2 ripple layers active on all quality tiers
  vec4 det1 = texture2D(uDetailMap, uvDet1);
  vec4 det2 = texture2D(uDetailMap, uvDet2);
  vec4 det3 = vec4(0.5, 0.5, 0.5, 0.5);
  if (uQuality > 0.5) {
    det3 = texture2D(uDetailMap, uvDet3);
  }

  // Reconstruct multi-scale ripple gradient in world XZ
  float fade1 = smoothstep(320.0, 22.0, viewDistW);
  float fade2 = smoothstep(185.0, 12.0, viewDistW);
  float fade3 = smoothstep(80.0, 5.0, viewDistW);
  float ripScale = mix(0.45, 1.0, clamp(uWaveScale, 0.0, 1.2)) * (0.42 + 0.58 * vShoreAtten);

  vec2 n1 = det1.ba * 2.0 - 1.0;
  vec2 n2 = det2.ba * 2.0 - 1.0;
  vec2 n3 = det3.ba * 2.0 - 1.0;
  vec2 capGrad;
  if (uFlow.w > 0.01) {
    vec2 fDirN = uFlow.xy;
    vec2 fPerpN = vec2(-fDirN.y, fDirN.x);
    vec2 loc = n1 * (0.40 * fade1)
      + n2 * (0.34 * fade2)
      + n3 * (0.26 * fade3 * step(0.5, uQuality));
    capGrad = (fPerpN * loc.x + fDirN * loc.y) * ripScale;
  } else {
    vec2 g1 = n1 * (0.42 * fade1);
    vec2 g2 = vec2(n2.x * 0.80 + n2.y * 0.60, -n2.x * 0.60 + n2.y * 0.80) * (0.36 * fade2);
    vec2 g3 = vec2(n3.x * 0.53 - n3.y * 0.85, n3.x * 0.85 + n3.y * 0.53) * (0.26 * fade3 * step(0.5, uQuality));
    capGrad = (g1 + g2 + g3) * ripScale;
  }

  if (uQuality > 1.5) {
    vec2 rp = vWorldPosW.xz;
    float fs = uFlow.w * uTime * uFlow.z * 0.7;
    vec2 micro = vec2(0.0);
    micro += vec2(3.4, 1.9) * cos(dot(rp, vec2(3.4, 1.9)) + uTime * 2.2 + fs) * 0.014;
    micro += vec2(-2.6, 4.1) * cos(dot(rp, vec2(-2.6, 4.1)) - uTime * 2.7 + 1.3 - fs) * 0.011;
    capGrad += micro * smoothstep(75.0, 3.5, viewDistW) * (0.45 + 0.55 * vShoreAtten);
  }

  // Player swimming/wading wake ring normal + foam
  float wakeFoam = 0.0;
  if (uPlayerWake.z > 0.01) {
    vec2 toP = vWorldPosW.xz - uPlayerWake.xy;
    float pDist = length(toP);
    if (pDist < 7.5) {
      float env = exp(-pDist * 0.52) * smoothstep(0.08, 0.42, pDist);
      float rings = sin(pDist * 7.2 - uTime * 7.8) * 0.5 + 0.5;
      float collar = exp(-(pDist - 0.55) * (pDist - 0.55) * 3.8);
      wakeFoam = clamp(
        (env * pow(max(rings, 1e-5), 1.8) * 0.78 + collar * 0.72) * uPlayerWake.z * (0.55 + 0.45 * det2.r),
        0.0,
        1.0
      );
      if (pDist > 0.06) {
        float wSlope = cos(pDist * 7.2 - uTime * 7.8) * env * uPlayerWake.z * 0.24;
        capGrad += (toP / pDist) * wSlope;
      }
    }
  }

  // Nearby floating prop (boat / buoy) contact foam collars (zero extra draw calls)
  float propFoam = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 pw = uPropWakes[i];
    if (pw.w > 0.01) {
      vec2 d = vWorldPosW.xz - pw.xy;
      float distSq = dot(d, d);
      float maxR = pw.z + 3.4;
      if (distSq < maxR * maxR) {
        float dist = sqrt(distSq);
        float collar = exp(-pow(abs(dist - pw.z * 0.85), 2.0) * 1.65);
        float trail = exp(-max(dist - pw.z, 0.0) * 0.85) * smoothstep(pw.z * 0.35, pw.z, dist);
        float ripple = sin(dist * 5.8 - uTime * 3.6 + float(i) * 1.7) * 0.5 + 0.5;
        float pf = (collar * 0.82 + trail * ripple * 0.36) * pw.w * (0.52 + 0.58 * det2.r);
        propFoam = max(propFoam, pf);
      }
    }
  }

  // Normalized height & foam lace pattern
  float effScale = max(uWaveScale, 0.22);
  float waveHNorm = smoothstep(-0.24, 0.30, vWaveDisp / effScale);
  float lace = uQuality > 0.5
    ? (det1.r * 0.44 + det2.r * 0.36 + det3.r * 0.32)
    : (det1.r * 0.58 + det2.r * 0.48);

  // Organic shoreline / riverbank foam
  float swash = (
    sin(uTime * 1.75 + det1.r * 4.2 + vWorldPosW.x * 0.06) * 0.06 +
    cos(uTime * 1.15 - det2.r * 3.4 + vWorldPosW.z * 0.07) * 0.035
  ) * (1.0 - uFlow.w * 0.72);
  float effDepth = max(0.0, vDepth + swash);

  float shoreFoam = 0.0;
  if (uFlow.w > 0.01) {
    float bankZone = 1.0 - smoothstep(0.04, 0.90, effDepth);
    float streak = smoothstep(0.45, 0.84, det1.r * 0.42 + det2.r * 0.65 + bankZone * 0.22);
    float bankEdge = (1.0 - smoothstep(0.0, 0.24, effDepth)) * smoothstep(0.28, 0.78, lace);
    float riffle = smoothstep(0.60, 0.90, det2.r * 0.55 + det3.r * 0.55)
      * (1.0 - smoothstep(0.15, 1.4, effDepth)) * 0.42;
    shoreFoam = clamp(bankZone * streak * 0.70 + bankEdge * 0.52 + riffle, 0.0, 1.0);
  } else {
    float warpedDepth = effDepth + (lace - 0.52) * 0.52;
    float surfMask = 1.0 - smoothstep(0.02, 1.65, effDepth);
    float lapA = sin(warpedDepth * 10.5 - uTime * 2.35 + det1.r * 2.8) * 0.5 + 0.5;
    float lapB = cos(warpedDepth * 6.5 - uTime * 1.55 - det2.r * 3.2) * 0.5 + 0.5;
    float surfWeb = smoothstep(0.55, 0.88, lapA * 0.46 + lapB * 0.26 + lace * 0.56);
    float contactEdge = (1.0 - smoothstep(0.0, 0.26, effDepth))
      * smoothstep(0.26, 0.78, lace * 0.75 + det2.r * 0.42);
    shoreFoam = clamp((surfMask * surfWeb * 0.78 + contactEdge * 0.62) * clamp(0.48 + uWaveScale * 0.52, 0.48, 1.0), 0.0, 1.0);
  }

  // Steepness/Jacobian-driven wispy foam streaks along pinched crests & wave ridges
  float crestMask = smoothstep(0.14, 0.58, vCrestPinch + waveHNorm * 0.22)
    * smoothstep(0.45, 2.1, vDepthPos)
    * clamp(uWaveScale, 0.0, 1.0)
    * (1.0 - uFlow.w);
  float crestFoam = crestMask * smoothstep(0.56, 0.88, lace * 0.82 + det2.r * 0.34) * 0.82;
  float ridgeVeins = smoothstep(0.42, 0.88, waveHNorm)
    * smoothstep(0.72, 0.94, det1.r * 0.48 + det2.r * 0.58)
    * smoothstep(0.8, 3.0, vDepthPos)
    * (1.0 - uFlow.w)
    * 0.34;

  float totalFoam = clamp(shoreFoam * 0.92 + crestFoam + ridgeVeins + wakeFoam + propFoam, 0.0, 1.0);

  // World-space perturbed normal (smoothed under thick aerated foam)
  float faceSign = gl_FrontFacing ? 1.0 : -1.0;
  vec3 macroN = normalize(vWorldMacroNormal) * faceSign;
  capGrad *= (1.0 - totalFoam * 0.58);
  vec3 wNorm = normalize(vec3(
    macroN.x - capGrad.x * 0.88 * faceSign,
    macroN.y,
    macroN.z - capGrad.y * 0.88 * faceSign
  ));

  // Beer-Lambert depth absorption: natural sandy-teal shallows -> rich slate-navy deep troughs
  vec3 wetSand = mix(vec3(0.16, 0.16, 0.11), uShallowColor, 0.48);
  // Gently rein in overly bright neon caller hexes toward realistic coastal teal
  vec3 shallowRich = mix(vec3(0.012, 0.295, 0.305), uShallowColor, 0.58);
  vec3 deepRich = mix(vec3(0.004, 0.029, 0.062), uDeepColor, 0.62);

  float shoreBlend = smoothstep(0.02, 0.62, vDepthPos);
  float dAbs = max(vDepthPos - 0.12, 0.0);
  vec3 transmittance = exp(-vec3(1.32, 0.50, 0.26) * dAbs);
  vec3 baseWater = mix(deepRich, mix(wetSand, shallowRich, shoreBlend), clamp(transmittance, vec3(0.0), vec3(1.0)));

  // Subtle sunlit caustics strictly in shallow zones
  float causticFade = smoothstep(0.08, 0.40, vDepthPos) * (1.0 - smoothstep(1.25, 3.8, vDepthPos));
  float causticDist = smoothstep(140.0, 12.0, viewDistW);
  float caustNet = pow(max(det1.g * det2.g * 2.1, 1e-5), 1.8);
  baseWater += vec3(0.055, 0.125, 0.125) * caustNet * causticFade * causticDist * (0.28 + 0.72 * dayAmt);

  // Trough darkening vs crest brightening for crisp 3D swell contrast
  float ndl = max(dot(wNorm, activeLightDir), 0.0);
  baseWater *= mix(0.66, 1.08, waveHNorm) * (0.72 + 0.42 * ndl) * mix(0.28, 1.0, dayAmt);

  // Vivid backlit emerald-aqua subsurface scattering inside thin wave crests (visible on all tiers)
  float crestThinness = smoothstep(0.22, 0.88, waveHNorm) * (0.42 + 0.58 * vCrestPinch);
  float backDot = max(dot(V_w, -activeLightDir + wNorm * 0.58), 0.0);
  float backScatter = pow(max(backDot, 1e-5), 2.3);
  float ambientCrest = (0.36 + 0.64 * (dot(wNorm, activeLightDir) * 0.5 + 0.5)) * crestThinness;
  float depthMaskSSS = smoothstep(0.22, 1.8, vDepthPos);
  vec3 sssTint = mix(vec3(0.014, 0.34, 0.32), vec3(0.06, 0.52, 0.44), crestThinness);
  vec3 sssCol = sssTint * (ambientCrest * 0.68 + backScatter * crestThinness * 0.92)
    * mix(vec3(0.35, 0.52, 0.68), activeLightCol, 0.78) * depthMaskSSS * (0.25 + 0.85 * dayAmt);

  // Diffuse foam shaded by sun + sky ambient (matte, no mirror glare)
  vec3 foamLit = uFoamColor * mix(vec3(0.28, 0.36, 0.48), vec3(0.95, 0.97, 1.0), 0.25 + 0.75 * max(ndl, 0.25))
    * mix(0.38, 1.0, dayAmt);
  foamLit = mix(mix(shallowRich * 1.4, foamLit, 0.65), foamLit, smoothstep(0.28, 0.80, totalFoam));

  vec3 waterCol = baseWater + sssCol * (1.0 - totalFoam * 0.75);
  waterCol = mix(waterCol, foamLit, totalFoam);

  float alpha;
  vec3 finalCol;

  if (gl_FrontFacing) {
    float NdotV = max(dot(wNorm, V_w), 0.0);
    // Balanced Schlick Fresnel capped at 0.62 so swimming-height views keep ocean teal/blue color
    float fresnel = 0.025 + 0.975 * pow(max(1.0 - NdotV, 1e-5), 4.6);
    float reflStrength = clamp(0.06 + 0.56 * fresnel, 0.06, 0.62)
      * smoothstep(0.02, 0.32, vDepthPos)
      * (1.0 - totalFoam * 0.85);

    vec3 R_w = reflect(-V_w, wNorm);
    float reflUp = clamp(R_w.y, 0.0, 1.0);

    // Gently mute extreme orange/brown sunset fog so water never looks like flat brown metal
    float lumSky = dot(uSkyColor, vec3(0.2126, 0.7152, 0.0722));
    float lumHor = dot(uHorizonColor, vec3(0.2126, 0.7152, 0.0722));
    vec3 coolZenith = vec3(0.09, 0.24, 0.46) * max(lumSky * 1.35, 0.35);
    vec3 coolHorizon = vec3(0.26, 0.39, 0.52) * max(lumHor * 1.15, 0.40);
    vec3 refZenith = mix(vec3(0.015, 0.035, 0.09), mix(uSkyColor, coolZenith, 0.48), dayAmt);
    vec3 refHorizon = mix(vec3(0.04, 0.07, 0.14), mix(uHorizonColor, coolHorizon, 0.52), max(dayAmt, 0.28));

    // Subtle warm sunset glow ONLY in the reflected azimuth toward the sun
    vec2 rXZ = normalize(vec2(R_w.x, R_w.z) + vec2(1e-5));
    vec2 lXZ = normalize(vec2(activeLightDir.x, activeLightDir.z) + vec2(1e-5));
    float sunAz = pow(max(dot(rXZ, lXZ), 0.0), 4.5);
    refHorizon += activeLightCol * sunsetBand * sunAz * 0.22;

    vec3 skyRefl = mix(refHorizon, refZenith, pow(max(reflUp, 1e-5), 0.52));

    // Soft wispy procedural clouds reflected across ripples (reuses uDetailMap, 1 cheap tap)
    vec2 cloudUV = (R_w.xz / (reflUp + 0.24)) * 0.19 + vec2(uTime * 0.0025, -uTime * 0.0018);
    float cloudMask = smoothstep(0.50, 0.84, texture2D(uDetailMap, cloudUV).r) * smoothstep(0.03, 0.28, reflUp);
    vec3 cloudCol = mix(vec3(0.16, 0.20, 0.30), mix(vec3(0.76, 0.82, 0.88), vec3(0.92, 0.82, 0.72), sunsetBand * 0.5), dayAmt);
    skyRefl = mix(skyRefl, cloudCol, cloudMask * 0.45);

    finalCol = mix(waterCol, skyRefl, reflStrength);

    vec3 sunGlint = activeLightCol * oceanHighlight(wNorm, V_w, activeLightDir, NdotV, viewDistW);
    finalCol += sunGlint * (1.0 - totalFoam * 0.90) * smoothstep(0.05, 0.25, vDepthPos);

    float edgeAlpha = smoothstep(0.004, 0.20, effDepth);
    float depthAlpha = mix(0.42, 0.93, 1.0 - exp(-max(effDepth, 0.0) * 1.15));
    alpha = clamp(max(mix(depthAlpha, 0.96, fresnel * 0.65), totalFoam * 0.95) * edgeAlpha, 0.0, 1.0);
  } else {
    // Underwater Snell's window & internal reflection when looking up from beneath the surface
    float NdotV = max(dot(wNorm, V_w), 0.0);
    float snellWindow = smoothstep(0.32, 0.78, NdotV);
    vec3 underwaterTint = vec3(0.015, 0.14, 0.22);
    vec3 snellSky = mix(shallowRich, uSkyColor, 0.50) * (0.35 + 0.65 * dayAmt);
    finalCol = mix(underwaterTint, snellSky, snellWindow * 0.75);
    alpha = 0.96;
  }

  // Apply scene fog manually (supports linear Fog, FogExp2, and underwater fog)
  if (uFogMode > 1.5) {
    float f = 1.0 - exp(-uFogDensity * uFogDensity * viewDistW * viewDistW);
    finalCol = mix(finalCol, uFogColor, clamp(f, 0.0, 1.0));
  } else if (uFogMode > 0.5) {
    float f = smoothstep(uFogNear, uFogFar, viewDistW);
    finalCol = mix(finalCol, uFogColor, clamp(f, 0.0, 1.0));
  }

  // Sanitize NaN/Inf and keep peak values below bloom smear threshold
  if (any(isnan(finalCol)) || any(isinf(finalCol))) finalCol = vec3(0.01, 0.08, 0.16);
  finalCol = clamp(finalCol, vec3(0.0), vec3(1.85));

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function createOceanWaterMaterial({
  shallowColor = 0x1a9ea3,
  deepColor = 0x06293f,
  foamColor = 0xeaf4f8,
  waveScale = 1.0,
  currentX = 0,
  currentZ = 0,
  isOcean = false,
  minX = -1e9,
  maxX = 1e9,
  minZ = -1e9,
  maxZ = 1e9,
  useNearHole = false,
  clipBody = false
} = {}) {
  const flowSpeed = Math.hypot(currentX, currentZ);
  const flowDirX = flowSpeed > 0.001 ? currentX / flowSpeed : 0.0;
  const flowDirZ = flowSpeed > 0.001 ? currentZ / flowSpeed : 1.0;
  const isFlowing = !isOcean && flowSpeed > 0.02 ? 1.0 : 0.0;

  const uniforms = {
    uTime: { value: 0 },
    uWaveScale: { value: waveScale },
    uQuality: { value: resolveGraphicsTier() },
    uDetailMap: { value: getWaterDetailTexture() },
    uShallowColor: { value: new THREE.Color(shallowColor) },
    uDeepColor: { value: new THREE.Color(deepColor) },
    uFoamColor: { value: new THREE.Color(foamColor) },
    uSkyColor: { value: DEFAULT_SKY_COLOR.clone() },
    uHorizonColor: { value: DEFAULT_HORIZON_COLOR.clone() },
    uSunDir: { value: _sunDirVec.clone() },
    uSunColor: { value: _sunColorVec.clone() },
    uPlayerWake: { value: _playerWakeVec.clone() },
    uPropWakes: { value: _propWakeVecs },
    uFlow: { value: new THREE.Vector4(flowDirX, flowDirZ, flowSpeed, isFlowing) },
    uBodyBounds: { value: new THREE.Vector4(minX, minZ, maxX, maxZ) },
    uNearHole: { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) },
    uUseNearHole: { value: useNearHole ? 1.0 : 0.0 },
    uClipBody: { value: clipBody ? 1.0 : 0.0 },
    uFogMode: { value: 0.0 },
    uFogColor: { value: _fogColorVec.clone() },
    uFogDensity: { value: 0.0 },
    uFogNear: { value: 100.0 },
    uFogFar: { value: 1000.0 }
  };
  waterShaderUniforms.push(uniforms);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false
  });

  return { mat, uniforms };
}

function sampleBodyDepth(body, wx, wz) {
  const cx = Math.max(body.minX, Math.min(body.maxX, wx));
  const cz = Math.max(body.minZ, Math.min(body.maxZ, wz));
  const rawBed = body.bedFn ? body.bedFn(cx, cz) : body.bedY;
  const localBed = Number.isFinite(rawBed) ? rawBed : body.bedY;
  return Math.max(-3.5, body.surfaceY - localBed);
}

function buildNearFieldPatch(body, mat) {
  const stride = NEAR_SEGS + 1;
  const count = stride * stride;
  const positions = new Float32Array(count * 3);
  const depths = new Float32Array(count);
  const indices = new Uint32Array(NEAR_SEGS * NEAR_SEGS * 6);

  for (let iz = 0; iz <= NEAR_SEGS; iz++) {
    const z = -NEAR_HALF + iz * NEAR_CELL;
    for (let ix = 0; ix <= NEAR_SEGS; ix++) {
      const x = -NEAR_HALF + ix * NEAR_CELL;
      const v = (iz * stride + ix) * 3;
      positions[v] = x;
      positions[v + 1] = 0;
      positions[v + 2] = z;
    }
  }

  let p = 0;
  for (let iz = 0; iz < NEAR_SEGS; iz++) {
    for (let ix = 0; ix < NEAR_SEGS; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices[p++] = a;
      indices[p++] = c;
      indices[p++] = b;
      indices[p++] = b;
      indices[p++] = c;
      indices[p++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), NEAR_HALF * 1.5);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  mesh.userData.studioName = `Water Near: ${body.id}`;
  mesh.visible = false;

  body._nearTmpDepth = new Float32Array(count);
  body._nearCx = NaN;
  body._nearCz = NaN;
  body.nearMesh = mesh;
  return mesh;
}

function updateNearFieldPatch(body, camX, camZ) {
  const nearMesh = body.nearMesh;
  if (!nearMesh || !body._nearUniforms || !body._baseUniforms) return;

  const snapCx = Math.round(camX / NEAR_STEP) * NEAR_STEP;
  const snapCz = Math.round(camZ / NEAR_STEP) * NEAR_STEP;
  const nMinX = snapCx - NEAR_HALF;
  const nMaxX = snapCx + NEAR_HALF;
  const nMinZ = snapCz - NEAR_HALF;
  const nMaxZ = snapCz + NEAR_HALF;

  const overlaps = nMaxX > body.minX && nMinX < body.maxX && nMaxZ > body.minZ && nMinZ < body.maxZ;
  if (!overlaps) {
    nearMesh.visible = false;
    body._baseUniforms.uNearHole.value.set(1e9, 1e9, -1e9, -1e9);
    return;
  }

  nearMesh.visible = true;
  nearMesh.position.set(snapCx, body.surfaceY, snapCz);
  // Tiny 0.08 m inward margin avoids any hairline crack along the fragment-discard seam
  body._baseUniforms.uNearHole.value.set(nMinX + 0.08, nMinZ + 0.08, nMaxX - 0.08, nMaxZ - 0.08);

  if (snapCx === body._nearCx && snapCz === body._nearCz) return;

  const attr = nearMesh.geometry.attributes.aDepth;
  const cur = attr.array;
  const tmp = body._nearTmpDepth;
  const stride = NEAR_SEGS + 1;
  const hasPrev = Number.isFinite(body._nearCx) && Number.isFinite(body._nearCz);
  const dxCells = hasPrev ? Math.round((snapCx - body._nearCx) / NEAR_CELL) : stride;
  const dzCells = hasPrev ? Math.round((snapCz - body._nearCz) / NEAR_CELL) : stride;

  // Strip-shift cached depths so moving cameras only evaluate newly uncovered edge rows
  if (hasPrev && Math.abs(dxCells) < stride && Math.abs(dzCells) < stride) {
    for (let iz = 0; iz <= NEAR_SEGS; iz++) {
      const srcZ = iz + dzCells;
      const wz = nMinZ + iz * NEAR_CELL;
      const rowOff = iz * stride;
      if (srcZ >= 0 && srcZ <= NEAR_SEGS) {
        const srcRowOff = srcZ * stride;
        for (let ix = 0; ix <= NEAR_SEGS; ix++) {
          const srcX = ix + dxCells;
          if (srcX >= 0 && srcX <= NEAR_SEGS) {
            tmp[rowOff + ix] = cur[srcRowOff + srcX];
          } else {
            tmp[rowOff + ix] = sampleBodyDepth(body, nMinX + ix * NEAR_CELL, wz);
          }
        }
      } else {
        for (let ix = 0; ix <= NEAR_SEGS; ix++) {
          tmp[rowOff + ix] = sampleBodyDepth(body, nMinX + ix * NEAR_CELL, wz);
        }
      }
    }
  } else {
    for (let iz = 0; iz <= NEAR_SEGS; iz++) {
      const wz = nMinZ + iz * NEAR_CELL;
      const rowOff = iz * stride;
      for (let ix = 0; ix <= NEAR_SEGS; ix++) {
        tmp[rowOff + ix] = sampleBodyDepth(body, nMinX + ix * NEAR_CELL, wz);
      }
    }
  }

  cur.set(tmp);
  attr.needsUpdate = true;
  body._nearCx = snapCx;
  body._nearCz = snapCz;
}

export function createWaterSurface({
  id = 'water',
  parent = worldRoot,
  minX,
  maxX,
  minZ,
  maxZ,
  surfaceY = 0.20,
  bedY = -4.0,
  bedFn = null,
  waveScale = 1.0,
  currentX = 0,
  currentZ = 0,
  shallowColor = 0x1a9ea3,
  deepColor = 0x06293f,
  foamColor = 0xeaf4f8,
  isOcean = false,
  registerZone = true,
  landAware = false,
  segmentSize = 3.0
}) {
  const tier = resolveGraphicsTier();
  const effectiveSegSize = tier >= 2 ? segmentSize * 1.15 : tier === 1 ? segmentSize * 1.45 : segmentSize * 1.9;
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const useNearPatch = isOcean || (width > 180 && depth > 180);

  const segX = Math.max(4, Math.min(useNearPatch ? 180 : 220, Math.ceil(width / (useNearPatch ? effectiveSegSize * 1.3 : effectiveSegSize))));
  const segZ = Math.max(4, Math.min(useNearPatch ? 120 : 120, Math.ceil(depth / (useNearPatch ? effectiveSegSize * 1.3 : effectiveSegSize))));

  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const pos = geo.attributes.position;
  const depths = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const wx = cx + pos.getX(i);
    const wz = cz + pos.getZ(i);
    const rawBed = bedFn ? bedFn(wx, wz) : bedY;
    const localBed = Number.isFinite(rawBed) ? rawBed : bedY;
    depths[i] = Math.max(-3.5, surfaceY - localBed);
  }
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

  const { mat: baseMat, uniforms: baseUniforms } = createOceanWaterMaterial({
    shallowColor,
    deepColor,
    foamColor,
    waveScale,
    currentX,
    currentZ,
    isOcean,
    minX,
    maxX,
    minZ,
    maxZ,
    useNearHole: useNearPatch,
    clipBody: false
  });
  const mesh = new THREE.Mesh(geo, baseMat);
  mesh.position.set(cx, surfaceY, cz);
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  mesh.userData.studioName = `Water: ${id}`;
  parent.add(mesh);

  const body = {
    id,
    minX,
    maxX,
    minZ,
    maxZ,
    surfaceY,
    bedY,
    bedFn,
    waveScale,
    currentX,
    currentZ,
    isOcean,
    landAware: !!landAware,
    mesh,
    nearMesh: null,
    _baseUniforms: baseUniforms,
    _nearUniforms: null,
    _nearTmpDepth: null,
    _nearCx: NaN,
    _nearCz: NaN
  };

  if (useNearPatch) {
    const { mat: nearMat, uniforms: nearUniforms } = createOceanWaterMaterial({
      shallowColor,
      deepColor,
      foamColor,
      waveScale,
      currentX,
      currentZ,
      isOcean,
      minX,
      maxX,
      minZ,
      maxZ,
      useNearHole: false,
      clipBody: true
    });
    body._nearUniforms = nearUniforms;
    const nearMesh = buildNearFieldPatch(body, nearMat);
    parent.add(nearMesh);
    updateNearFieldPatch(body, camera.position.x, camera.position.z);
  }

  waterBodies.push(body);

  if (registerZone) {
    waterZones.push({ minX, maxX, minZ, maxZ, surfaceY, landAware: !!landAware });
  }

  return body;
}

function createSeabedMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.03,
    flatShading: false
  });

  const uniforms = {
    uTime: { value: 0 },
    uQuality: { value: resolveGraphicsTier() }
  };
  seabedShaderUniforms.push(uniforms);

  mat.customProgramCacheKey = () => 'aura-ocean-seabed-v3';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vBedWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBedWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uQuality;
        varying vec3 vBedWorldPos;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float sandRipple = sin(vBedWorldPos.x * 1.7 + sin(vBedWorldPos.z * 0.75) * 1.6) * 0.04;
        diffuseColor.rgb *= 1.0 + sandRipple;

        if (uQuality > 0.5 && vBedWorldPos.y < 0.16) {
          float depthSub = max(0.0, 0.20 - vBedWorldPos.y);
          float causticFade = smoothstep(0.08, 0.45, depthSub) * (1.0 - smoothstep(1.6, 4.2, depthSub));
          vec2 cUv1 = vBedWorldPos.xz * 0.36 + vec2(uTime * 0.11, uTime * 0.075);
          vec2 cUv2 = vBedWorldPos.xz * 0.54 - vec2(uTime * 0.085, -uTime * 0.12);
          float cA = abs(sin(cUv1.x * 4.6 + cos(cUv1.y * 4.1)));
          float cB = abs(cos(cUv2.y * 4.6 + sin(cUv2.x * 4.1)));
          float causticNet = pow(max(1.0 - min(cA, cB), 1e-5), 4.4);
          diffuseColor.rgb += vec3(0.14, 0.24, 0.25) * causticNet * causticFade;
        }`
      );
  };

  return mat;
}

export function buildOceanSeabed(parent = worldRoot) {
  const grp = new THREE.Group();
  grp.userData.studioName = 'Ocean Seabed (merged into terrain)';
  parent.add(grp);
  return grp;
}

export function registerFloatingProp(object, x, z, baseOffset = 0, pitchScale = 0.85) {
  let wakeRadius = 2.0;
  try {
    if (object) {
      _wakeBox.setFromObject(object);
      if (!_wakeBox.isEmpty()) {
        _wakeBox.getSize(_wakeSize);
        wakeRadius = Math.max(1.2, Math.min(4.4, Math.max(_wakeSize.x, _wakeSize.z) * 0.52));
      }
    }
  } catch {
    wakeRadius = 2.0;
  }
  floatingProps.push({ object, x, z, baseOffset, pitchScale, wakeRadius });
}

function setUnderwaterFogState(active) {
  if (active) {
    if (scene.fog) {
      if (!savedSurfaceFog) {
        savedSurfaceFog = {
          color: scene.fog.color.clone(),
          density: scene.fog.density,
          near: scene.fog.near,
          far: scene.fog.far
        };
      }
      scene.fog.color.copy(UNDERWATER_FOG_COLOR);
      if ('density' in scene.fog) scene.fog.density = UNDERWATER_FOG_DENSITY;
      if ('near' in scene.fog) scene.fog.near = 1.5;
      if ('far' in scene.fog) scene.fog.far = 42.0;
    }
    if (scene.background && scene.background.isColor) {
      if (!savedSurfaceBg) savedSurfaceBg = scene.background.clone();
      scene.background.copy(UNDERWATER_FOG_COLOR);
    }
    if (skyGroup && savedSkyVisible === null) {
      savedSkyVisible = skyGroup.visible;
      skyGroup.visible = false;
    }
  } else {
    if (scene.fog && savedSurfaceFog) {
      scene.fog.color.copy(savedSurfaceFog.color);
      if ('density' in scene.fog && savedSurfaceFog.density !== undefined) {
        scene.fog.density = savedSurfaceFog.density;
      }
      if ('near' in scene.fog && savedSurfaceFog.near !== undefined) {
        scene.fog.near = savedSurfaceFog.near;
      }
      if ('far' in scene.fog && savedSurfaceFog.far !== undefined) {
        scene.fog.far = savedSurfaceFog.far;
      }
    }
    if (scene.background && scene.background.isColor && savedSurfaceBg) {
      scene.background.copy(savedSurfaceBg);
    }
    if (skyGroup && savedSkyVisible !== null) {
      skyGroup.visible = savedSkyVisible;
    }
    savedSurfaceFog = null;
    savedSurfaceBg = null;
    savedSkyVisible = null;
  }
}

function updateUnderwaterAtmosphere(dt, elapsed) {
  const camWaterY = getWaterHeightAt(camera.position.x, camera.position.z, elapsed);
  const cameraUnderwater = camWaterY !== null && camera.position.y < camWaterY - 0.04;

  if (cameraUnderwater) {
    underwaterActive = true;
    setUnderwaterFogState(true);
  } else if (underwaterActive) {
    underwaterActive = false;
    setUnderwaterFogState(false);
  }

  if (swimState.submerged && Math.random() < dt * 7) {
    spawnParticles(
      player.x + (Math.random() - 0.5) * 0.5,
      player.y + 1.15,
      player.z + (Math.random() - 0.5) * 0.5,
      0xbae6fd,
      2,
      1.6
    );
  }
}

function stopSurfing() {
  if (!swimState.surfing) return;
  swimState.surfing = false;
  if (ridingBoard) ridingBoard.visible = false;
}

function exitSwimmingState() {
  stopSurfing();
  if (!swimState.active && !swimState.wading) return;
  swimState.active = false;
  swimState.submerged = false;
  swimState.wading = false;
  swimState.vx = 0;
  swimState.vy = 0;
  swimState.vz = 0;
  swimState.lastBodyId = null;
  swimState.drownTick = 0;
  swimState.drownWarned = false;
}

// Positive local Z is the bow. The jetty extends east from the cove pier.
const ski = { model: null, x: 105, z: 163.8, yaw: 0, speed: 0, steer: 0 };
export function jetPrompt() {
  if (swimState.jet) return 'EXIT JET SKI';
  if (!ski.model || gameState.inCar || player.mantle?.active) return null;
  const dx = player.x - ski.x, dz = player.z - ski.z;
  return dx*dx + dz*dz < 16 && Math.abs(player.y - ski.model.root.position.y) < 2.4
    ? 'RIDE JET SKI' : null;
}

export function toggleJet() {
  if (!jetPrompt()) return false;
  if (swimState.jet) {
    const docked = Math.hypot(ski.x-105, ski.z-163.8) < 2.6;
    let x = 105, z = 160.75;
    if (!docked) {
      let clear = false;
      for (const side of [1, -1]) {
        x = ski.x + Math.cos(ski.yaw)*1.55*side;
        z = ski.z - Math.sin(ski.yaw)*1.55*side;
        if (getWaterBodyAt(x,z) && !collidesHorizontally(x,z,player.y-0.4,1.8,0.4,0)) {
          clear = true;
          break;
        }
      }
      if (!clear) {
        pushFeed('MOVE TO OPEN WATER TO DISMOUNT', 'border-l-amber-400');
        return true;
      }
    }
    if (docked) Object.assign(ski, { x: 105, z: 163.8, yaw: 0 });
    swimState.jet = false;
    exitSwimmingState();
    ski.speed = ski.steer = 0;
    player.x = x;
    player.z = z;
    player.y = docked ? 0.55 : (getWaterHeightAt(x,z) ?? 0) - 0.83;
    player.grounded = docked;
    player.vy = player.pvx = player.pvz = 0;
    player.peakAirY = player.y;
  } else {
    stopSurfing();
    gameState.boardReady = gameState.isAiming = false;
    swimState.active = swimState.jet = true;
    swimState.wading = swimState.submerged = false;
    player.yaw = swimState.yaw = ski.yaw + Math.PI;
    player.pitch = -0.12;
    player.grounded = false;
  }
  sfx.uiClick();
  return true;
}

function skiPassable(x,z) {
  const wb = getWaterBodyAt(x,z);
  if (!wb?.isOcean) return false;
  const bed = wb.bedFn ? wb.bedFn(x,z) : wb.bedY;
  return wb.surfaceY - bed > 0.48 && !collidesHorizontally(x,z,wb.surfaceY-0.16,1.65,0.74,0);
}

function updateJet(dt, elapsed) {
  const dx = player.x-ski.x, dz = player.z-ski.z;
  if (swimState.jet && (!swimState.active || gameState.inCar || dx*dx+dz*dz > 36)) {
    swimState.jet = false;
    ski.speed = 0;
  }
  if (dx*dx+dz*dz > 160*160) {
    if (ski.model) ski.model.root.visible = false;
    return;
  }
  if (!ski.model) {
    ski.model = buildJetskiMesh({ name: 'HIGH TIDE' });
    scene.add(ski.model.root);
  }
  const { root, steeringPivot, jetNozzlePivot } = ski.model;
  root.visible = true;
  if (swimState.jet) {
    const throttle = Number(!!(keys.KeyW || keys.ArrowUp)) - Number(!!(keys.KeyS || keys.ArrowDown));
    const input = Number(!!(keys.KeyA || keys.ArrowLeft)) - Number(!!(keys.KeyD || keys.ArrowRight));
    const h = Math.min(dt, 0.06);
    ski.steer += (input - ski.steer) * (1 - Math.exp(-8*h));
    ski.speed += (throttle * (throttle < 0 && ski.speed > 0 ? 19 : 12)
      - ski.speed * (0.32 + 0.009*Math.abs(ski.speed) + (throttle ? 0 : 0.42))) * h;
    ski.speed = Math.max(-5, ski.speed);
    const turn = ski.steer * Math.tanh(ski.speed*0.32) * h * 1.65;
    ski.yaw += turn;
    player.yaw += turn;
    const sx = Math.sin(ski.yaw), sz = Math.cos(ski.yaw);
    const n = Math.max(1, Math.ceil(Math.abs(ski.speed)*h/0.65));
    for (let i = 0; i < n; i++) {
      const step = ski.speed*h/n;
      const x = ski.x + sx*step, z = ski.z + sz*step;
      const lead = Math.sign(step)*1.32;
      if (!skiPassable(x+sx*lead,z+sz*lead) || !skiPassable(x,z)) {
        ski.speed = 0;
        break;
      }
      ski.x = x;
      ski.z = z;
    }
    swimState.vx = ski.speed*sx;
    swimState.vz = ski.speed*sz;
    swimState.yaw = ski.yaw + Math.PI;
    swimState.oxygen = swimState.maxOxygen;
    swimState.vy = player.vy = 0;
    player.x = ski.x;
    player.z = ski.z;
  }
  const surface = getWaterHeightAt(ski.x,ski.z,elapsed) ?? 0;
  const bow = getWaterHeightAt(ski.x+Math.sin(ski.yaw)*1.6,ski.z+Math.cos(ski.yaw)*1.6,elapsed) ?? surface;
  const bank = ski.steer * Math.min(1,Math.abs(ski.speed)/12);
  root.position.set(ski.x, surface - ski.model.waterlineOffset*ski.model.carScale, ski.z);
  root.rotation.set((surface-bow)/1.6 - Math.abs(ski.speed)*0.004, ski.yaw, -bank*0.27, 'YXZ');
  steeringPivot.rotation.y = ski.steer*0.5;
  jetNozzlePivot.rotation.y = -ski.steer*0.32;
  if (swimState.jet) {
    player.y = swimState.y = surface - 0.08;
    player.peakAirY = player.y;
  }
}

function updatePlayerSwimming(dt, elapsed) {
  if (gameState.leftHotbar[gameState.activeLeftSlot]?.id !== 'surfboard') gameState.boardReady = false;
  if (gameState.inCar || player.mantle?.active) {
    exitSwimmingState();
    swimState.oxygen = Math.min(swimState.maxOxygen, swimState.oxygen + dt * 28);
    return;
  }

  const wb = getWaterBodyAt(player.x, player.z);
  if (!wb) {
    exitSwimmingState();
    swimState.oxygen = Math.min(swimState.maxOxygen, swimState.oxygen + dt * 28);
    return;
  }

  const bedY = wb.bedFn ? wb.bedFn(player.x, player.z) : wb.bedY;
  const stillDepth = Math.max(0, waterLevel(wb, player.z) - bedY);
  const surfaceY = waterLevel(wb, player.z) + sampleOceanWave(player.x, player.z, elapsed, wb.waveScale, stillDepth);

  const totalWaterDepth = Math.max(0, surfaceY - bedY);
  let submersion = surfaceY - player.y;

  swimState.depth = totalWaterDepth;
  swimState.submersion = submersion;

  // Keep the board afloat across wave troughs. Stowing offshore returns
  // directly to swimming instead of alternating between walking and swimming.
  const riding = gameState.boardReady;
  if (swimState.surfing && !riding) {
    stopSurfing();
    swimState.y = player.y = Math.max(bedY, surfaceY - 0.86);
    swimState.submersion = submersion = surfaceY - player.y;
  }
  const enterDepth = 0.85;
  const exitDepth = 0.55;
  const enterSubmersion = 0.72;
  const exitSubmersion = 0.42;

  const shouldSwim = riding
    ? stillDepth > (swimState.surfing ? 0.15 : 0.3) && (swimState.active || submersion > -0.05)
    : swimState.active
      ? totalWaterDepth >= exitDepth && submersion >= exitSubmersion
      : totalWaterDepth >= enterDepth && submersion >= enterSubmersion;

  if (!shouldSwim) {
    if (swimState.active) {
      exitSwimmingState();
    }
    swimState.wading = submersion > 0.12 && totalWaterDepth > 0.12;
    swimState.oxygen = Math.min(swimState.maxOxygen, swimState.oxygen + dt * 28);
    swimState.drownTick = 0;
    swimState.drownWarned = false;

    const moving = keys['KeyW'] || keys['KeyA'] || keys['KeyS'] || keys['KeyD'] ||
      keys['ArrowUp'] || keys['ArrowDown'] || keys['ArrowLeft'] || keys['ArrowRight'];
    if (swimState.wading && moving && Math.random() < dt * 10) {
      spawnParticles(player.x, surfaceY + 0.04, player.z, 0x7dd3fc, 2, 2.2);
    }
    return;
  }

  if (!swimState.active) {
    swimState.active = true;
    swimState.y = Math.max(bedY, Math.min(surfaceY - 0.86, player.y));
    swimState.vx = player.pvx || 0;
    swimState.vz = player.pvz || 0;
    swimState.vy = Math.max(-2.0, (player.vy || 0) * 0.25);
    swimState.yaw = player.yaw || 0;
    spawnParticles(player.x, surfaceY + 0.08, player.z, 0xe0f2fe, 10, 3.8);
    if (sfx && typeof sfx.hit === 'function') sfx.hit();
    if (!riding && wb.isOcean && swimState.lastBodyId !== wb.id) {
      swimState.lastBodyId = wb.id;
      pushFeed('SWIMMING — LOOK TO STEER • [WASD] MOVE • [SPACE] UP • [C] DOWN', 'border-l-cyan-400');
    }
  }

  if (riding && !swimState.surfing) {
    if (!ridingBoard) {
      ridingBoard = buildSurfboard();
      scene.add(ridingBoard);
    }
    ridingBoard.visible = swimState.surfing = true;
    swimState.y = surfaceY + 0.1;
    pushFeed('SURFING  |  [WASD] STEER  |  [RMB] DISMOUNT', 'border-l-cyan-400');
  }

  let moveForward = 0;
  let moveRight = 0;
  if (keys['KeyW'] || keys['ArrowUp']) moveForward += 1;
  if (keys['KeyS'] || keys['ArrowDown']) moveForward -= 1;
  if (keys['KeyD'] || keys['ArrowRight']) moveRight += 1;
  if (keys['KeyA'] || keys['ArrowLeft']) moveRight -= 1;

  const inputLen = Math.hypot(moveForward, moveRight);
  if (inputLen > 1) {
    moveForward /= inputLen;
    moveRight /= inputLen;
  }

  const sprinting = Boolean(keys['ShiftLeft'] || keys['ShiftRight']) && inputLen > 0.05 && (gameState.stamina ?? 100) > 0;
  const swimUpHeld = Boolean(keys['Space']);
  const swimDownHeld = Boolean(keys['KeyC'] || keys['ControlLeft'] || keys['ControlRight']);
  const yaw = player.yaw || 0;
  const pitch = player.pitch || 0;

  const cosPitch = Math.cos(pitch);
  const flatFwdX = -Math.sin(yaw);
  const flatFwdZ = -Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);

  const surfaceFloatY = surfaceY - 0.86;
  const isUnderSurface = (swimState.y + 1.18) < surfaceY - 0.04;
  const divingByLook = moveForward > 0.05 && pitch < -0.08;
  const steering3D = isUnderSurface || divingByLook || (moveForward < -0.05 && pitch > 0.08);

  const baseSpeed = riding ? (sprinting ? 17 : 12) : (sprinting ? 10.2 : 6.4);

  const horizPitchScale = !riding && steering3D ? Math.max(0.28, cosPitch) : 1.0;
  const targetVx = (flatFwdX * moveForward * horizPitchScale + rightX * moveRight) * baseSpeed + wb.currentX * 0.2;
  const targetVz = (flatFwdZ * moveForward * horizPitchScale + rightZ * moveRight) * baseSpeed + wb.currentZ * 0.2;

  const horizAccel = riding ? 1 - Math.exp(-dt * (inputLen ? 3.8 : 1.15)) : Math.min(1, dt * 12.0);
  swimState.vx += (targetVx - swimState.vx) * horizAccel;
  swimState.vz += (targetVz - swimState.vz) * horizAccel;

  let targetVy = 0;

  if (riding) {
    swimState.vy = 0;
  } else if (swimUpHeld && !swimDownHeld) {
    if (swimState.y >= surfaceY - 1.15) {
      const probeX = player.x + flatFwdX * 0.95;
      const probeZ = player.z + flatFwdZ * 0.95;
      const aheadFloor = computeSupportFloor(probeX, probeZ, surfaceY + 1.1, 0.35);
      const blockedLow = collidesHorizontally(probeX, probeZ, surfaceY - 0.15, 0.75, 0.40);
      const blockedHigh = collidesHorizontally(probeX, probeZ, surfaceY + 0.95, 1.4, 0.40);

      if ((aheadFloor > surfaceY + 0.02 && aheadFloor <= surfaceY + 1.05) || (blockedLow && !blockedHigh)) {
        exitSwimmingState();
        player.x += flatFwdX * 0.38;
        player.z += flatFwdZ * 0.38;
        player.y = Math.max(player.y, surfaceY + 0.14);
        player.vy = 6.8;
        player.pvx = flatFwdX * 4.2;
        player.pvz = flatFwdZ * 4.2;
        player.grounded = false;
        player.peakAirY = player.y;
        spawnParticles(player.x, surfaceY + 0.1, player.z, 0xe0f2fe, 8, 3.2);
        return;
      }
    }

    if (swimState.y < surfaceFloatY + 0.06) {
      targetVy = 5.6;
    } else {
      targetVy = (surfaceFloatY + 0.06 - swimState.y) * 9.0;
    }
  } else if (swimDownHeld && !swimUpHeld) {
    targetVy = sprinting ? -7.2 : -5.4;
  } else if (Math.abs(moveForward) > 0.05 && steering3D) {
    targetVy = Math.sin(pitch) * moveForward * baseSpeed * 1.15;
    if (!isUnderSurface && targetVy > 0 && swimState.y >= surfaceFloatY) {
      targetVy = (surfaceFloatY - swimState.y) * 9.0;
    }
  } else if (!isUnderSurface || swimState.y > surfaceY - 1.20) {
    targetVy = (surfaceFloatY - swimState.y) * 9.0;
  } else {
    targetVy = 0;
  }

  const vertAccel = Math.min(1, dt * 12.0);
  swimState.vy += (targetVy - swimState.vy) * vertAccel;

  const nextX = player.x + swimState.vx * dt;
  const nextZ = player.z + swimState.vz * dt;
  const swimBodyH = riding ? 1.72 : 1.15;
  const collisionY = riding ? swimState.y - 0.12 : swimState.y + 0.35;
  const r = player.radius || 0.35;

  if (!collidesHorizontally(nextX, player.z, collisionY, swimBodyH, r, riding ? 0.08 : 0.42)) {
    player.x = nextX;
  } else {
    swimState.vx = 0;
  }
  if (!collidesHorizontally(player.x, nextZ, collisionY, swimBodyH, r, riding ? 0.08 : 0.42)) {
    player.z = nextZ;
  } else {
    swimState.vz = 0;
  }

  swimState.y += swimState.vy * dt;

  const newBedY = wb.bedFn ? wb.bedFn(player.x, player.z) : wb.bedY;
  const newStillDepth = Math.max(0, waterLevel(wb, player.z) - newBedY);
  const newSurfaceY = waterLevel(wb, player.z) + sampleOceanWave(player.x, player.z, elapsed, wb.waveScale, newStillDepth);

  if (swimState.y < newBedY) {
    swimState.y = newBedY;
    swimState.vy = Math.max(0, swimState.vy);
  }
  const maxSurfaceY = newSurfaceY - 0.78;
  if (riding) {
    swimState.y = newSurfaceY + 0.1;
  } else if (swimState.y > maxSurfaceY) {
    swimState.y = maxSurfaceY;
    if (swimState.vy > 0) swimState.vy = 0;
  }

  player.y = swimState.y;
  player.vy = swimState.vy;
  player.grounded = false;

  const strokeRate = inputLen > 0.05 ? (sprinting ? 9.5 : 6.2) : 2.2;
  swimState.strokePhase += dt * strokeRate;
  swimState.pitch = pitch;

  const horizSpeed = Math.hypot(swimState.vx, swimState.vz);
  if (horizSpeed > 0.25) {
    const targetRigYaw = Math.atan2(-swimState.vx, -swimState.vz);
    let diff = targetRigYaw - swimState.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    swimState.yaw += diff * Math.min(1, dt * 14);
  } else {
    swimState.yaw = yaw;
  }

  if (riding) {
    const angle = swimState.yaw;
    const nose = sampleOceanWave(player.x - Math.sin(angle), player.z - Math.cos(angle), elapsed, wb.waveScale, newStillDepth);
    const tilt = nose - (newSurfaceY - waterLevel(wb, player.z));
    ridingBoard.position.set(player.x, newSurfaceY + 0.035, player.z);
    ridingBoard.rotation.set(Math.max(-0.24, Math.min(0.24, tilt)), angle, -moveRight * 0.12, 'YXZ');
  }
  swimState.submerged = (swimState.y + 1.18) < newSurfaceY - 0.04;
  if (swimState.submerged) {
    swimState.oxygen = Math.max(0, swimState.oxygen - dt * 6.5);
    if (swimState.oxygen <= 0) {
      if (!swimState.drownWarned) {
        swimState.drownWarned = true;
        pushFeed('OUT OF OXYGEN — SURFACE IMMEDIATELY!', 'border-l-rose-500');
      }
      swimState.drownTick += dt;
      if (swimState.drownTick >= 0.85) {
        swimState.drownTick -= 0.85;
        if (typeof gameState.hp === 'number' && gameState.hp > 0) {
          gameState.hp = Math.max(0, gameState.hp - 8);
          if (hooks.updateHUD) hooks.updateHUD(true);
        }
        if (sfx && typeof sfx.hit === 'function') sfx.hit();
        spawnParticles(player.x, player.y + 1.25, player.z, 0xe0f2fe, 5, 2.4);
      }
    }
  } else {
    swimState.oxygen = Math.min(swimState.maxOxygen, swimState.oxygen + dt * 26);
    swimState.drownTick = 0;
    swimState.drownWarned = false;
  }

  if (!swimState.submerged && inputLen > 0.05) {
    const rate = sprinting ? 16 : 9;
    if (Math.random() < dt * rate) {
      spawnParticles(
        player.x + (Math.random() - 0.5) * 0.65,
        newSurfaceY + 0.05,
        player.z + (Math.random() - 0.5) * 0.65,
        sprinting ? 0xf0f9ff : 0x7dd3fc,
        sprinting ? 3 : 2,
        sprinting ? 3.2 : 2.0
      );
    }
  }
}

function updateVehicleWaterPhysics(dt, elapsed) {
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    const wb = getWaterBodyAt(v.x, v.z);
    if (!wb) {
      if (v._inWater) {
        v._inWater = false;
        v._flood = 0;
        if (v.root) { v.root.rotation.x = 0; v.root.rotation.z = 0; }
      }
      continue;
    }

    const bedY = wb.bedFn ? wb.bedFn(v.x, v.z) : wb.bedY;
    const stillDepth = Math.max(0, waterLevel(wb, v.z) - bedY);
    const surfaceY = waterLevel(wb, v.z) + sampleOceanWave(v.x, v.z, elapsed, wb.waveScale, stillDepth);
    const submersion = surfaceY - v.y;

    if (submersion <= 0.15) {
      if (v._inWater) {
        v._inWater = false;
        v._flood = 0;
        if (v.root) { v.root.rotation.x = 0; v.root.rotation.z = 0; }
      }
      continue;
    }

    if (!v._inWater) {
      v._inWater = true;
      v._flood = 0;
      spawnParticles(v.x, surfaceY + 0.15, v.z, 0xe0f2fe, 16, 5.5);
      if (sfx && typeof sfx.hit === 'function') sfx.hit();
    }

    if (typeof v.speed === 'number') {
      v.speed *= Math.pow(0.18, dt);
    }

    v._flood = Math.min(1, (v._flood || 0) + dt * (v.isTank ? 0.55 : 0.28));
    const floatTargetY = THREE.MathUtils.lerp(surfaceY - 0.45, bedY, v._flood * v._flood);

    if (v.y > floatTargetY) {
      const sinkRate = v._flood < 0.35 ? 0.45 : 1.85;
      v.y = Math.max(floatTargetY, v.y - sinkRate * dt);
    } else {
      v.y += (floatTargetY - v.y) * Math.min(1, dt * 4.0);
    }

    if (v._flood < 0.85) {
      v.x += wb.currentX * dt * 0.6;
      v.z += wb.currentZ * dt * 0.6;
    }

    if (v.root) {
      v.root.position.set(v.x, v.y, v.z);
      v.root.rotation.order = 'YXZ';
      if (typeof v.yaw === 'number') v.root.rotation.y = v.yaw;
      const waveRoll = Math.sin(elapsed * 2.1 + i) * 0.06 * (1 - v._flood);
      const floodPitch = v._flood * 0.18;
      v.root.rotation.z = waveRoll;
      v.root.rotation.x = floodPitch;
    }

    if (v._flood < 0.95 && Math.random() < dt * 6) {
      spawnParticles(
        v.x + (Math.random() - 0.5) * 1.4,
        surfaceY + 0.05,
        v.z + (Math.random() - 0.5) * 2.2,
        0xbae6fd,
        2,
        2.0
      );
    }
  }
}

function updateFloatingProps(elapsed) {
  const camX = camera.position.x;
  const camZ = camera.position.z;

  for (let w = 0; w < 4; w++) {
    _propWakeDists[w] = 1e9;
    _propWakeVecs[w].w = 0.0;
  }

  for (let i = 0; i < floatingProps.length; i++) {
    const fp = floatingProps[i];
    if (!fp.object) continue;
    const dx = fp.x - camX;
    const dz = fp.z - camZ;
    const distSq = dx * dx + dz * dz;
    if (distSq > 25600) continue;

    const wb = getWaterBodyAt(fp.x, fp.z);
    const baseY = wb ? waterLevel(wb, fp.z) : 0.20;
    const scale = wb ? wb.waveScale : 1.0;

    const hC = sampleOceanWave(fp.x, fp.z, elapsed, scale);
    const hX = sampleOceanWave(fp.x + 1.2, fp.z, elapsed, scale);
    const hZ = sampleOceanWave(fp.x, fp.z + 1.2, elapsed, scale);

    fp.object.position.y = baseY + fp.baseOffset + hC;
    fp.object.rotation.z = Math.atan2(hC - hX, 1.2) * fp.pitchScale;
    fp.object.rotation.x = Math.atan2(hZ - hC, 1.2) * fp.pitchScale;

    if (wb && distSq < 1800) {
      let worstIdx = -1;
      let worstDist = -1;
      for (let w = 0; w < 4; w++) {
        if (_propWakeDists[w] > worstDist) {
          worstDist = _propWakeDists[w];
          worstIdx = w;
        }
      }
      if (worstIdx >= 0 && distSq < worstDist) {
        _propWakeDists[worstIdx] = distSq;
        const fade = smoothstep(1800, 900, distSq);
        _propWakeVecs[worstIdx].set(fp.x, fp.z, fp.wakeRadius || 2.0, 0.88 * fade);
      }
    }
  }
}

export function updateWater(dt, elapsed) {
  waterElapsed = elapsed;
  const quality = resolveGraphicsTier();
  const skyCol = !underwaterActive && scene.background && scene.background.isColor
    ? scene.background
    : DEFAULT_SKY_COLOR;
  const horizonCol = !underwaterActive && scene.fog
    ? scene.fog.color
    : DEFAULT_HORIZON_COLOR;

  let fogMode = 0.0;
  let fogDensity = 0.0;
  let fogNear = 100.0;
  let fogFar = 1000.0;
  if (scene.fog) {
    _fogColorVec.copy(scene.fog.color);
    if (scene.fog.isFogExp2 || ('density' in scene.fog && !('near' in scene.fog))) {
      fogMode = 2.0;
      fogDensity = scene.fog.density ?? 0.0;
    } else if (scene.fog.isFog || ('near' in scene.fog && 'far' in scene.fog)) {
      fogMode = 1.0;
      fogNear = scene.fog.near ?? 100.0;
      fogFar = scene.fog.far ?? 1000.0;
    }
  }

  const wakeActive = swimState.active || swimState.wading;
  const speed = Math.hypot(swimState.vx, swimState.vz);
  const targetWake = wakeActive ? Math.min(1.0, 0.42 + speed * 0.14) : 0.0;
  _playerWakeVec.x = player.x;
  _playerWakeVec.y = player.z;
  _playerWakeVec.z += (targetWake - _playerWakeVec.z) * Math.min(1, dt * 6.0);
  _playerWakeVec.w = speed;

  if (sunLight && sunLight.target) {
    _sunDirVec.subVectors(sunLight.position, sunLight.target.position);
    if (_sunDirVec.lengthSq() > 1e-4) _sunDirVec.normalize();
    else _sunDirVec.set(0.44, 0.66, -0.61);
    const sInt = Math.min(1.25, Math.max(0, sunLight.intensity ?? 1));
    _sunColorVec.copy(sunLight.color).multiplyScalar(sInt);
  }

  updateFloatingProps(elapsed);

  const camX = camera.position.x;
  const camZ = camera.position.z;
  for (let i = 0; i < waterBodies.length; i++) {
    const wb = waterBodies[i];
    if (wb.nearMesh) updateNearFieldPatch(wb, camX, camZ);
  }

  for (let i = 0; i < waterShaderUniforms.length; i++) {
    const u = waterShaderUniforms[i];
    u.uTime.value = elapsed;
    u.uQuality.value = quality;
    u.uSkyColor.value.copy(skyCol);
    u.uHorizonColor.value.copy(horizonCol);
    u.uSunDir.value.copy(_sunDirVec);
    u.uSunColor.value.copy(_sunColorVec);
    u.uPlayerWake.value.copy(_playerWakeVec);
    u.uFogMode.value = fogMode;
    u.uFogColor.value.copy(_fogColorVec);
    u.uFogDensity.value = fogDensity;
    u.uFogNear.value = fogNear;
    u.uFogFar.value = fogFar;
  }

  for (let i = 0; i < seabedShaderUniforms.length; i++) {
    const u = seabedShaderUniforms[i];
    u.uTime.value = elapsed;
    u.uQuality.value = quality;
  }

  updateJet(dt, elapsed);
  if (!swimState.jet) updatePlayerSwimming(dt, elapsed);
  updateUnderwaterAtmosphere(dt, elapsed);
}

export function resetWaterSystem() {
  swimState.jet = false;
  if (ski.model) ski.model.root.visible = false;
  Object.assign(ski, { x: 105, z: 163.8, yaw: 0, speed: 0, steer: 0 });
  gameState.boardReady = false;
  stopSurfing();
  for (let i = 0; i < waterBodies.length; i++) {
    const wb = waterBodies[i];
    if (wb.mesh) {
      if (wb.mesh.parent) wb.mesh.parent.remove(wb.mesh);
      if (wb.mesh.geometry) wb.mesh.geometry.dispose();
      if (wb.mesh.material) wb.mesh.material.dispose();
    }
    if (wb.nearMesh) {
      if (wb.nearMesh.parent) wb.nearMesh.parent.remove(wb.nearMesh);
      if (wb.nearMesh.geometry) wb.nearMesh.geometry.dispose();
      if (wb.nearMesh.material) wb.nearMesh.material.dispose();
    }
  }
  waterBodies.length = 0;
  floatingProps.length = 0;
  waterShaderUniforms.length = 0;
  seabedShaderUniforms.length = 0;
  exitSwimmingState();
  swimState.oxygen = swimState.maxOxygen;
  _playerWakeVec.set(0, 0, 0, 0);
  for (let w = 0; w < 4; w++) {
    _propWakeVecs[w].set(0, 0, 1, 0);
    _propWakeDists[w] = 1e9;
  }

  if (underwaterActive) {
    underwaterActive = false;
    setUnderwaterFogState(false);
  }
}

Object.assign(hooks, {
  updateWater,
  resetWaterSystem,
  getWaterHeightAt,
  getWaterDepthAt,
  isSwimming,
  swimState,
  setWaterQuality
});