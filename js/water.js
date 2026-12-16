import * as THREE from 'three';
import PLAN from './worldPlan.js';
import { camera, scene, skyGroup, sunLight, worldRoot } from './engine.js';
import {
  collidesHorizontally, computeSupportFloor, gameState, hooks, keys, player, pushFeed, waterZones, terrainH
} from './state.js';
import { sfx } from './audio.js';
import { spawnParticles } from './items.js';
import { vehicles } from './vehicles.js';

export const waterBodies = [];
export const floatingProps = [];

export const swimState = {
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

const DEFAULT_SKY_COLOR = new THREE.Color(0x60a5fa);
const DEFAULT_HORIZON_COLOR = new THREE.Color(0xbbe6fb);
const _playerWakeVec = new THREE.Vector4(0, 0, 0, 0);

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

// 5-octave directional Stokes wave matching GPU vertex displacement
export function sampleOceanWave(x, z, time = waterElapsed, scale = 1.0, depth = 99.0) {
  if (scale <= 0.001) return 0;
  const shoreAtten = depth < 0.85 ? smoothstep(0.0, 0.85, Math.max(0, depth)) : 1.0;
  if (shoreAtten <= 0.0001) return 0;

  const s1 = Math.sin(x * 0.115 + z * 0.075 + time * 1.65);
  const w1 = (s1 + 0.36 * s1 * s1 - 0.18) * 0.145;

  const s2 = Math.sin(-x * 0.065 + z * 0.155 + time * 1.32);
  const w2 = (s2 + 0.36 * s2 * s2 - 0.18) * 0.110;

  const s3 = Math.sin(x * 0.21 - z * 0.18 - time * 2.15);
  const w3 = (s3 + 0.32 * s3 * s3 - 0.16) * 0.058;

  const s4 = Math.sin(x * 0.34 + z * 0.29 + time * 2.85);
  const w4 = (s4 + 0.28 * s4 * s4 - 0.14) * 0.028;

  const s5 = Math.sin(-x * 0.52 + z * 0.44 - time * 3.60);
  const w5 = s5 * 0.013;

  return (w1 + w2 + w3 + w4 + w5) * scale * shoreAtten;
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
  // Direct plan lookup: cheap (no height-tile cache), identical to the terrain mesh at sea.
  return PLAN.planHeight(x, z);
}

export function getWaterBodyAt(x, z) {
  for (let i = waterBodies.length - 1; i >= 0; i--) {
    const wb = waterBodies[i];
    if (x >= wb.minX && x <= wb.maxX && z >= wb.minZ && z <= wb.maxZ) {
      // Sea / lake rectangles overlap the land; only the part below the surface is water.
      if (wb.landAware && terrainH(x, z) >= wb.surfaceY - 0.015) continue;
      // River segments are axis-aligned boxes that also cover the banks. On mountain
      // slopes the bank can sit BELOW the river surface, which used to flip the camera
      // into dense underwater fog (and swimming) while standing on dry land. Only count
      // the point as water where the carved channel bed is actually near the surface.
      if (wb.drop !== undefined && wb.bedFn) {
        const bed = wb.bedFn(x, z);
        const half = wb.drop * 0.5;
        if (bed < wb.surfaceY - half - 1.6 || bed > wb.surfaceY + half + 0.3) continue;
      }
      return wb;
    }
  }
  return null;
}

export function getWaterHeightAt(x, z, time = waterElapsed) {
  const wb = getWaterBodyAt(x, z);
  if (!wb) return null;
  const bed = wb.bedFn ? wb.bedFn(x, z) : wb.bedY;
  const stillDepth = Math.max(0, wb.surfaceY - bed);
  return wb.surfaceY + sampleOceanWave(x, z, time, wb.waveScale, stillDepth);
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
  const stillDepth = Math.max(0, wb.surfaceY - bed);
  const surf = wb.surfaceY + sampleOceanWave(x, z, time, wb.waveScale, stillDepth);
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
  const size = 128;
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
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
  };

  const voronoiCaustic = (u, v, cells, seed) => {
    const x = u * cells;
    const y = v * cells;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const cMask = cells - 1;
    let d1 = 8.0, d2 = 8.0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = (ix + ox) & cMask;
        const cy = (iy + oy) & cMask;
        const px = ox + hash(cx, cy, seed) - fx;
        const py = oy + hash(cx, cy, seed + 97) - fy;
        const d = Math.hypot(px, py);
        if (d < d1) { d2 = d1; d1 = d; }
        else if (d < d2) { d2 = d; }
      }
    }
    const edge = Math.max(0, 1.0 - Math.min(1.0, (d2 - d1) * 2.4));
    return Math.pow(edge, 2.2);
  };

  const rippleH = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      // R: 3-octave organic noise for shoreline foam & whitecap breakup
      const foam = smoothNoise(u, v, 8, 11) * 0.55
        + smoothNoise(u, v, 16, 23) * 0.30
        + smoothNoise(u, v, 32, 37) * 0.15;
      // G: crisp Voronoi cellular caustic web
      const caust = Math.min(1.0, voronoiCaustic(u, v, 8, 53) * 0.72 + voronoiCaustic(u + 0.37, v + 0.19, 16, 71) * 0.45);
      data[idx * 4] = Math.round(foam * 255);
      data[idx * 4 + 1] = Math.round(caust * 255);
      // Tileable wave micro-heightfield for BA normal gradient
      rippleH[idx] = smoothNoise(u, v, 8, 101) * 0.50
        + smoothNoise(u, v, 16, 131) * 0.32
        + smoothNoise(u, v, 32, 163) * 0.18;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask, yp = (y + 1) & mask;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask, xp = (x + 1) & mask;
      const idx = y * size + x;
      const dx = (rippleH[y * size + xp] - rippleH[y * size + xm]) * 2.6;
      const dz = (rippleH[yp * size + x] - rippleH[ym * size + x]) * 2.6;
      data[idx * 4 + 2] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
      data[idx * 4 + 3] = Math.max(0, Math.min(255, Math.round(128 + dz * 127)));
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _waterDetailTex = tex;
  return tex;
}

function createOceanWaterMaterial({
  shallowColor = 0x22d3ee,
  deepColor = 0x054f7a,
  foamColor = 0xf0f9ff,
  waveScale = 1.0
} = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.12,
    metalness: 0.05,
    envMapIntensity: 0.0,
    transparent: true,
    opacity: 0.94,
    side: THREE.FrontSide,
    depthWrite: false
  });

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
    uPlayerWake: { value: _playerWakeVec.clone() }
  };
  waterShaderUniforms.push(uniforms);

  mat.customProgramCacheKey = () => 'aura-ocean-water-v4';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWaveScale;
        attribute float aDepth;
        varying float vDepth;
        varying float vShoreAtten;
        varying float vWaveCrest;
        varying vec3 vWorldPosW;
        varying vec3 vWorldMacroNormal;
        varying vec3 vToCam;

        // Returns vec3(dh/dx, height, dh/dz) in a single pass
        vec3 evalOceanWaveAndGrad(vec2 p, float t, float s) {
          if (s <= 0.001) return vec3(0.0);
          float h = 0.0;
          vec2 g = vec2(0.0);

          float ph1 = p.x * 0.115 + p.y * 0.075 + t * 1.65;
          float s1 = sin(ph1);
          float c1 = cos(ph1);
          h += (s1 + 0.36 * s1 * s1 - 0.18) * 0.145;
          g += vec2(0.115, 0.075) * (c1 * (1.0 + 0.72 * s1) * 0.145);

          float ph2 = -p.x * 0.065 + p.y * 0.155 + t * 1.32;
          float s2 = sin(ph2);
          float c2 = cos(ph2);
          h += (s2 + 0.36 * s2 * s2 - 0.18) * 0.110;
          g += vec2(-0.065, 0.155) * (c2 * (1.0 + 0.72 * s2) * 0.110);

          float ph3 = p.x * 0.21 - p.y * 0.18 - t * 2.15;
          float s3 = sin(ph3);
          float c3 = cos(ph3);
          h += (s3 + 0.32 * s3 * s3 - 0.16) * 0.058;
          g += vec2(0.21, -0.18) * (c3 * (1.0 + 0.64 * s3) * 0.058);

          float ph4 = p.x * 0.34 + p.y * 0.29 + t * 2.85;
          float s4 = sin(ph4);
          float c4 = cos(ph4);
          h += (s4 + 0.28 * s4 * s4 - 0.14) * 0.028;
          g += vec2(0.34, 0.29) * (c4 * (1.0 + 0.56 * s4) * 0.028);

          float ph5 = -p.x * 0.52 + p.y * 0.44 - t * 3.60;
          float s5 = sin(ph5);
          float c5 = cos(ph5);
          h += s5 * 0.013;
          g += vec2(-0.52, 0.44) * (c5 * 0.013);

          return vec3(g.x * s, h * s, g.y * s);
        }`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec4 wpN = modelMatrix * vec4(position, 1.0);
        float shoreAtten = smoothstep(0.0, 0.85, aDepth);
        vec3 waveData = evalOceanWaveAndGrad(wpN.xz, uTime, uWaveScale) * shoreAtten;
        float waveDispY = waveData.y;
        objectNormal = normalize(vec3(-waveData.x, 1.0, -waveData.z));`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        // Gerstner horizontal chop sharpens wave crests and widens troughs at zero extra ALU cost
        transformed.xz -= vec2(waveData.x, waveData.z) * 0.46 * shoreAtten;
        transformed.y += waveDispY;
        vec4 finalWorldW = modelMatrix * vec4(transformed, 1.0);
        vDepth = aDepth;
        vShoreAtten = shoreAtten;
        vWaveCrest = waveDispY;
        vWorldPosW = finalWorldW.xyz;
        vWorldMacroNormal = normalize(mat3(modelMatrix) * objectNormal);
        vToCam = cameraPosition - finalWorldW.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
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
        varying float vDepth;
        varying float vShoreAtten;
        varying float vWaveCrest;
        varying vec3 vWorldPosW;
        varying vec3 vWorldMacroNormal;
        varying vec3 vToCam;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Two rotated, dual-speed texture taps provide mipmapped ripples, Voronoi caustics, and organic foam
        vec2 uvDet1 = vWorldPosW.xz * 0.055 + vec2(uTime * 0.022, uTime * 0.015);
        vec2 uvDet2 = vec2(vWorldPosW.x * 0.072 - vWorldPosW.z * 0.058, vWorldPosW.x * 0.058 + vWorldPosW.z * 0.072)
          + vec2(-uTime * 0.018, uTime * 0.026);
        vec4 det1 = texture2D(uDetailMap, uvDet1);
        vec4 det2 = texture2D(uDetailMap, uvDet2);

        float viewDistC = length(vToCam);
        float detailFadeC = smoothstep(230.0, 18.0, viewDistC);

        // Refracted dual-layer Voronoi caustics in shallow water
        float shimmer = pow(max(det1.g * det2.g * 1.65, 0.0), 1.6) * detailFadeC;

        // Channel-specific Beer-Lambert depth absorption (red absorbs fastest, blue deepest)
        vec3 wetSandTint = mix(vec3(0.56, 0.58, 0.50), uShallowColor, 0.36);
        float shoreBlend = smoothstep(0.01, 0.42, vDepth);
        float dAbs = max(vDepth - 0.12, 0.0);
        vec3 transmittance = exp(-vec3(1.18, 0.56, 0.34) * dAbs);
        vec3 baseWater = mix(wetSandTint, uShallowColor, shoreBlend);
        baseWater = mix(uDeepColor, baseWater, clamp(transmittance, vec3(0.0), vec3(1.0)));

        float causticWeight = (1.0 - smoothstep(0.45, 4.8, vDepth)) * (0.45 + 0.55 * step(0.5, uQuality));
        baseWater += vec3(0.16, 0.28, 0.30) * shimmer * causticWeight;

        // Crest brightening & trough self-shadowing
        baseWater *= 1.0 + clamp(vWaveCrest * 0.48, -0.10, 0.16);

        // Organic lacy shoreline surf & wave-crest whitecaps from detail noise
        float lacePattern = mix(det1.r, det1.r * 0.58 + det2.r * 0.52, step(0.5, uQuality));
        float swashPhase = sin(uTime * 2.1 + det1.r * 3.2) * 0.055;
        float effDepth = max(0.0, vDepth + swashPhase);
        float surfLines = sin(effDepth * 13.5 - uTime * 3.0 + det1.r * 2.4) * 0.5 + 0.5;
        float shoreMask = 1.0 - smoothstep(0.02, 1.30, effDepth);
        float edgeLap = 1.0 - smoothstep(0.0, 0.16, effDepth);
        float shoreFoam = clamp(
          shoreMask * smoothstep(0.44, 0.86, surfLines * 0.58 + lacePattern * 0.62 + shoreMask * 0.26) + edgeLap * 0.68,
          0.0,
          1.0
        );

        float crestFoam = smoothstep(0.13, 0.28, vWaveCrest) * smoothstep(0.55, 2.1, vDepth) * smoothstep(0.36, 0.82, lacePattern);

        // Player swimming/wading wake ring foam
        float wakeFoam = 0.0;
        if (uPlayerWake.z > 0.01) {
          float pDist = length(vWorldPosW.xz - uPlayerWake.xy);
          if (pDist < 7.5) {
            float ringEnv = exp(-pDist * 0.55) * smoothstep(0.12, 0.55, pDist);
            float rings = sin(pDist * 6.5 - uTime * 7.5) * 0.5 + 0.5;
            wakeFoam = ringEnv * pow(rings, 2.0) * uPlayerWake.z * 0.72;
          }
        }

        float totalFoam = clamp(shoreFoam * 0.92 + crestFoam + wakeFoam, 0.0, 1.0);
        diffuseColor.rgb = mix(baseWater, uFoamColor, totalFoam);

        float edgeAlpha = smoothstep(0.003, 0.20, effDepth);
        float depthAlpha = mix(0.44, 0.95, 1.0 - exp(-max(effDepth, 0.0) * 1.25));
        diffuseColor.a = max(depthAlpha, totalFoam * 0.96) * edgeAlpha;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float viewDistN = length(vToCam);
        float detailFadeN = smoothstep(260.0, 14.0, viewDistN);
        float capStrength = clamp(uWaveScale, 0.25, 1.25) * detailFadeN * (0.28 + 0.72 * vShoreAtten);
        vec2 n1 = det1.ba * 2.0 - 1.0;
        vec2 n2 = det2.ba * 2.0 - 1.0;
        vec2 capGrad = (n1 * 0.24 + n2 * 0.19 * step(0.5, uQuality)) * capStrength;
        if (uQuality > 1.5) {
          // REALISM UPDATE: three travelling capillary-wave trains break up texture tiling and add fine
          // moving glints. Analytic gradients, faded with distance so nothing shimmers at the horizon.
          vec2 rp = vWorldPosW.xz;
          vec2 rip = vec2(0.0);
          rip += vec2(2.9, 1.7) * cos(dot(rp, vec2(2.9, 1.7)) + uTime * 1.9) * 0.0062;
          rip += vec2(-2.1, 3.6) * cos(dot(rp, vec2(-2.1, 3.6)) - uTime * 2.4 + 1.3) * 0.0050;
          rip += vec2(4.8, -1.2) * cos(dot(rp, vec2(4.8, -1.2)) + uTime * 3.1 + 2.1) * 0.0034;
          capGrad += rip * smoothstep(170.0, 8.0, viewDistN) * (0.35 + 0.65 * vShoreAtten);
        }

        if (uPlayerWake.z > 0.01) {
          vec2 toP = vWorldPosW.xz - uPlayerWake.xy;
          float pDistN = length(toP);
          if (pDistN > 0.08 && pDistN < 7.5) {
            float wSlope = cos(pDistN * 6.5 - uTime * 7.5) * exp(-pDistN * 0.55) * uPlayerWake.z * 0.14;
            capGrad += (toP / pDistN) * wSlope;
          }
        }

        vec3 viewPerturb = (viewMatrix * vec4(-capGrad.x, 0.0, -capGrad.y, 0.0)).xyz;
        normal = normalize(normal + viewPerturb);`
      )
      .replace(
        '#include <opaque_fragment>',
        `
        vec3 V_w = normalize(vToCam);
        float viewDistO = length(vToCam);
        float faceSign = gl_FrontFacing ? 1.0 : -1.0;
        vec3 macroN = normalize(vWorldMacroNormal) * faceSign;
        vec3 wNorm = normalize(vec3(
          macroN.x - capGrad.x * 0.65 * faceSign,
          macroN.y,
          macroN.z - capGrad.y * 0.65 * faceSign
        ));

        float NdotV = max(dot(wNorm, V_w), 0.0);
        // Physically-based Schlick Fresnel (F0 = 0.02 for water)
        float fresnel = 0.02 + 0.98 * pow(max(1.0 - NdotV, 0.0), 5.0);

        vec3 rawSun = normalize(uSunDir);
        float dayAmount = smoothstep(-0.08, 0.16, rawSun.y);
        vec3 activeLightDir = dayAmount > 0.01
          ? normalize(vec3(rawSun.x, max(rawSun.y, 0.04), rawSun.z))
          : normalize(vec3(-rawSun.x, 0.35, -rawSun.z));
        vec3 activeLightCol = mix(vec3(0.28, 0.42, 0.68), uSunColor, dayAmount);

        if (gl_FrontFacing) {
          vec3 R_w = reflect(-V_w, wNorm);
          float reflUp = clamp(R_w.y, 0.0, 1.0);
          // Sky gradient + bright atmospheric horizon band
          float horizonBand = pow(1.0 - reflUp, 6.0);
          vec3 skyRefl = mix(uHorizonColor, uSkyColor, pow(max(reflUp, 0.0), 0.48));
          skyRefl += activeLightCol * horizonBand * 0.18 * dayAmount;
          skyRefl = mix(skyRefl, skyRefl * vec3(0.64, 0.76, 1.0), smoothstep(0.5, 1.0, reflUp) * step(1.5, uQuality));

          // Dual-lobe micro-facet sun/moon glitter sparkle
          float RdotL = max(dot(R_w, activeLightDir), 0.0);
          // exponent relaxes with distance: sparkle widens into a glittering path instead of aliasing
          float sparkExp = mix(mix(180.0, 420.0, step(1.5, uQuality)), 55.0, smoothstep(50.0, 420.0, viewDistO));
          float specSparkle = pow(max(RdotL, 0.0), sparkExp) * mix(1.3, 2.4, step(1.5, uQuality));
          float specSheen = pow(max(RdotL, 0.0), 28.0) * 0.22;
          vec3 sunGlint = activeLightCol * (specSparkle + specSheen);
          // broad low-angle sun path + soft halo (HIGH)
          sunGlint += activeLightCol * (pow(RdotL, 7.0) * 0.050 * (1.0 - NdotV) + pow(RdotL, 2.4) * 0.010) * dayAmount * step(1.5, uQuality);

          // Wave-crest subsurface scattering (emerald-turquoise backlit glow)
          float sssTerm = pow(max(clamp(dot(V_w, -activeLightDir + wNorm * 0.62), 0.0, 1.0), 0.0), 3.4);
          float crestMask = smoothstep(-0.01, 0.22, vWaveCrest) * smoothstep(0.25, 2.2, vDepth);
          vec3 sssGlow = vec3(0.05, 0.86, 0.78) * activeLightCol * sssTerm * crestMask * 0.62 * step(0.5, uQuality);

          float reflStrength = clamp(fresnel * mix(0.68, 0.94, step(1.5, uQuality)), 0.0, 0.94) * smoothstep(0.015, 0.38, vDepth);
          outgoingLight = mix(outgoingLight, skyRefl, reflStrength);
          outgoingLight += (sssGlow + sunGlint) * (1.0 - totalFoam * 0.75);

          // Smooth distant horizon atmospheric blend
          float horizonHaze = smoothstep(220.0, 680.0, viewDistO);
          outgoingLight = mix(outgoingLight, uHorizonColor, horizonHaze * 0.80);
        } else {
          // Underwater Snell's window & internal reflection when looking up from below
          float snellWindow = smoothstep(0.32, 0.78, NdotV);
          vec3 underwaterTint = vec3(0.03, 0.26, 0.38);
          vec3 snellSky = mix(uShallowColor, uSkyColor, 0.55) * (0.45 + 0.70 * dayAmount);
          outgoingLight = mix(underwaterTint, snellSky, snellWindow * 0.75);
        }

        // Sanitize NaN/Inf and clamp HDR spikes before output
        vec3 col = outgoingLight.rgb;
        if (any(isnan(col)) || any(isinf(col))) col = vec3(0.02, 0.14, 0.28);
        col = clamp(col, vec3(0.0), vec3(8.0));
        outgoingLight.rgb = col;
        #include <opaque_fragment>`
      );
  };

  return mat;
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
  shallowColor = 0x22d3ee,
  deepColor = 0x054f7a,
  foamColor = 0xf0f9ff,
  isOcean = false,
  registerZone = true,
  landAware = false,
  segmentSize = 3.0
}) {
  const tier = resolveGraphicsTier();
  const effectiveSegSize = tier >= 2 ? segmentSize * 1.15 : tier === 1 ? segmentSize * 1.45 : segmentSize * 1.9;
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const segX = Math.max(4, Math.min(220, Math.ceil(width / effectiveSegSize)));
  const segZ = Math.max(4, Math.min(120, Math.ceil(depth / effectiveSegSize)));

  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const pos = geo.attributes.position;
  const depths = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const wx = cx + pos.getX(i);
    const wz = cz + pos.getZ(i);
    const localBed = bedFn ? bedFn(wx, wz) : bedY;
    depths[i] = Math.max(0.0, surfaceY - localBed);
  }
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

  const mat = createOceanWaterMaterial({ shallowColor, deepColor, foamColor, waveScale });
  const mesh = new THREE.Mesh(geo, mat);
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
    mesh
  };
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

  mat.customProgramCacheKey = () => 'aura-ocean-seabed-v2';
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
          float causticFade = smoothstep(0.02, 0.42, depthSub) * (1.0 - smoothstep(2.4, 6.4, depthSub));
          vec2 cUv1 = vBedWorldPos.xz * 0.36 + vec2(uTime * 0.11, uTime * 0.075);
          vec2 cUv2 = vBedWorldPos.xz * 0.54 - vec2(uTime * 0.085, -uTime * 0.12);
          float cA = abs(sin(cUv1.x * 4.6 + cos(cUv1.y * 4.1)));
          float cB = abs(cos(cUv2.y * 4.6 + sin(cUv2.x * 4.1)));
          float causticNet = pow(max(1.0 - min(cA, cB), 0.0), 4.2);
          diffuseColor.rgb += vec3(0.22, 0.36, 0.38) * causticNet * causticFade;
        }`
      );
  };

  return mat;
}

export function buildOceanSeabed(parent = worldRoot) {
  // Retired: the seabed is now part of the continuous world heightfield.
  const grp = new THREE.Group();
  grp.userData.studioName = 'Ocean Seabed (merged into terrain)';
  parent.add(grp);
  return grp;
}

export function registerFloatingProp(object, x, z, baseOffset = 0, pitchScale = 0.85) {
  floatingProps.push({ object, x, z, baseOffset, pitchScale });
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

function exitSwimmingState() {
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

function updatePlayerSwimming(dt, elapsed) {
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
  const stillDepth = Math.max(0, wb.surfaceY - bedY);
  const surfaceY = wb.surfaceY + sampleOceanWave(player.x, player.z, elapsed, wb.waveScale, stillDepth);

  const totalWaterDepth = Math.max(0, surfaceY - bedY);
  const submersion = surfaceY - player.y;

  swimState.depth = totalWaterDepth;
  swimState.submersion = submersion;

  const enterDepth = 0.85;
  const exitDepth = 0.55;
  const enterSubmersion = 0.72;
  const exitSubmersion = 0.42;

  const shouldSwim = swimState.active
    ? (totalWaterDepth >= exitDepth && submersion >= exitSubmersion)
    : (totalWaterDepth >= enterDepth && submersion >= enterSubmersion);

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
    if (wb.isOcean && swimState.lastBodyId !== wb.id) {
      swimState.lastBodyId = wb.id;
      pushFeed('SWIMMING — LOOK TO STEER • [WASD] MOVE • [SPACE] UP • [C] DOWN', 'border-l-cyan-400');
    }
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

  const baseSpeed = sprinting ? 10.2 : 6.4;

  const horizPitchScale = steering3D ? Math.max(0.28, cosPitch) : 1.0;
  const targetVx = (flatFwdX * moveForward * horizPitchScale + rightX * moveRight) * baseSpeed + wb.currentX * 0.2;
  const targetVz = (flatFwdZ * moveForward * horizPitchScale + rightZ * moveRight) * baseSpeed + wb.currentZ * 0.2;

  const horizAccel = Math.min(1, dt * 12.0);
  swimState.vx += (targetVx - swimState.vx) * horizAccel;
  swimState.vz += (targetVz - swimState.vz) * horizAccel;

  let targetVy = 0;

  if (swimUpHeld && !swimDownHeld) {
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
  const swimBodyH = 1.15;
  const r = player.radius || 0.35;

  if (!collidesHorizontally(nextX, player.z, swimState.y + 0.35, swimBodyH, r)) {
    player.x = nextX;
  } else {
    swimState.vx = 0;
  }
  if (!collidesHorizontally(player.x, nextZ, swimState.y + 0.35, swimBodyH, r)) {
    player.z = nextZ;
  } else {
    swimState.vz = 0;
  }

  swimState.y += swimState.vy * dt;

  const newBedY = wb.bedFn ? wb.bedFn(player.x, player.z) : wb.bedY;
  const newStillDepth = Math.max(0, wb.surfaceY - newBedY);
  const newSurfaceY = wb.surfaceY + sampleOceanWave(player.x, player.z, elapsed, wb.waveScale, newStillDepth);

  if (swimState.y < newBedY) {
    swimState.y = newBedY;
    swimState.vy = Math.max(0, swimState.vy);
  }
  const maxSurfaceY = newSurfaceY - 0.78;
  if (swimState.y > maxSurfaceY) {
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
    const stillDepth = Math.max(0, wb.surfaceY - bedY);
    const surfaceY = wb.surfaceY + sampleOceanWave(v.x, v.z, elapsed, wb.waveScale, stillDepth);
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
  for (let i = 0; i < floatingProps.length; i++) {
    const fp = floatingProps[i];
    if (!fp.object) continue;
    const dx = fp.x - camX;
    const dz = fp.z - camZ;
    if (dx * dx + dz * dz > 25600) continue;

    const wb = getWaterBodyAt(fp.x, fp.z);
    const baseY = wb ? wb.surfaceY : 0.20;
    const scale = wb ? wb.waveScale : 1.0;

    const hC = sampleOceanWave(fp.x, fp.z, elapsed, scale);
    const hX = sampleOceanWave(fp.x + 1.2, fp.z, elapsed, scale);
    const hZ = sampleOceanWave(fp.x, fp.z + 1.2, elapsed, scale);

    fp.object.position.y = baseY + fp.baseOffset + hC;
    fp.object.rotation.z = Math.atan2(hC - hX, 1.2) * fp.pitchScale;
    fp.object.rotation.x = Math.atan2(hZ - hC, 1.2) * fp.pitchScale;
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

  const wakeActive = swimState.active || swimState.wading;
  const speed = Math.hypot(swimState.vx, swimState.vz);
  const targetWake = wakeActive ? Math.min(1.0, 0.32 + speed * 0.12) : 0.0;
  _playerWakeVec.x = player.x;
  _playerWakeVec.y = player.z;
  _playerWakeVec.z += (targetWake - _playerWakeVec.z) * Math.min(1, dt * 6.0);
  _playerWakeVec.w = speed;

  if (sunLight && sunLight.target) {
    _sunDirVec.subVectors(sunLight.position, sunLight.target.position);
    if (_sunDirVec.lengthSq() > 1e-4) _sunDirVec.normalize();
    else _sunDirVec.set(0.44, 0.66, -0.61);
    const sInt = Math.min(1.5, Math.max(0, sunLight.intensity ?? 1));
    _sunColorVec.copy(sunLight.color).multiplyScalar(sInt);
  }

  const camY = camera.position.y;
  for (let i = 0; i < waterBodies.length; i++) {
    const wb = waterBodies[i];
    const m = wb.mesh && wb.mesh.material;
    if (!m) continue;
    const dy = camY - wb.surfaceY;
    const desiredSide = Math.abs(dy) < 0.45 ? THREE.DoubleSide : (dy > 0 ? THREE.FrontSide : THREE.BackSide);
    if (m.side !== desiredSide) {
      m.side = desiredSide;
      m.needsUpdate = true;
    }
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
  }

  for (let i = 0; i < seabedShaderUniforms.length; i++) {
    const u = seabedShaderUniforms[i];
    u.uTime.value = elapsed;
    u.uQuality.value = quality;
  }

  updateFloatingProps(elapsed);
  updatePlayerSwimming(dt, elapsed);
  updateUnderwaterAtmosphere(dt, elapsed);
}

export function resetWaterSystem() {
  for (let i = 0; i < waterBodies.length; i++) {
    const mesh = waterBodies[i].mesh;
    if (mesh) {
      if (mesh.parent) mesh.parent.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) mesh.material.dispose();
    }
  }
  waterBodies.length = 0;
  floatingProps.length = 0;
  waterShaderUniforms.length = 0;
  seabedShaderUniforms.length = 0;
  exitSwimmingState();
  swimState.oxygen = swimState.maxOxygen;
  _playerWakeVec.set(0, 0, 0, 0);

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
