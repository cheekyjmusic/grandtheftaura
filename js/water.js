import * as THREE from 'three';
import { camera, scene, skyGroup, worldRoot } from './engine.js';
import {
  collidesHorizontally, computeSupportFloor, gameState, hooks, keys, player, pushFeed, waterZones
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

export function getOceanBedY(x, z) {
  let minDistSq = 999999;
  let weightedTopY = 0;
  let totalWeight = 0;

  for (let i = 0; i < PRECOMPUTED_SHORE_SEGS.length; i++) {
    const seg = PRECOMPUTED_SHORE_SEGS[i];
    const wx = x - seg.ax;
    const wz = z - seg.az;
    const rawT = (wx * seg.vx + wz * seg.vz) * seg.invLenSq;
    const t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
    const dx = x - (seg.ax + t * seg.vx);
    const dz = z - (seg.az + t * seg.vz);
    const dSq = dx * dx + dz * dz;

    if (dSq < minDistSq) {
      minDistSq = dSq;
    }
    if (dSq < 1296.0) {
      const w = 1.0 / (dSq + 0.25);
      weightedTopY += seg.topY * w;
      totalWeight += w;
    }
  }

  let baseDepthY;
  let smooth;
  if (minDistSq >= 1296.0) {
    baseDepthY = -6.80;
    smooth = 1.0;
  } else {
    const shoreStartY = totalWeight > 0 ? weightedTopY / totalWeight : 0.155;
    const minDist = Math.sqrt(Math.max(0, minDistSq));
    const t = Math.min(1, minDist / 18.0);
    smooth = t * t * (3 - 2 * t);
    baseDepthY = THREE.MathUtils.lerp(shoreStartY, -6.80, smooth);
  }

  const microUndulation =
    (Math.sin(x * 0.08) * Math.cos(z * 0.08) * 0.18 +
      Math.sin(x * 0.19 + z * 0.15) * 0.05) *
    smooth;

  return baseDepthY + microUndulation;
}

export function getWaterBodyAt(x, z) {
  for (let i = waterBodies.length - 1; i >= 0; i--) {
    const wb = waterBodies[i];
    if (x >= wb.minX && x <= wb.maxX && z >= wb.minZ && z <= wb.maxZ) {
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

function createOceanWaterMaterial({
  shallowColor = 0x22d3ee,
  deepColor = 0x054f7a,
  foamColor = 0xf0f9ff,
  waveScale = 1.0
} = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.10,
    metalness: 0.16,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  const uniforms = {
    uTime: { value: 0 },
    uWaveScale: { value: waveScale },
    uQuality: { value: resolveGraphicsTier() },
    uShallowColor: { value: new THREE.Color(shallowColor) },
    uDeepColor: { value: new THREE.Color(deepColor) },
    uFoamColor: { value: new THREE.Color(foamColor) },
    uSkyColor: { value: DEFAULT_SKY_COLOR.clone() },
    uHorizonColor: { value: DEFAULT_HORIZON_COLOR.clone() },
    uPlayerWake: { value: _playerWakeVec.clone() }
  };
  waterShaderUniforms.push(uniforms);

  mat.customProgramCacheKey = () => 'aura-ocean-water-v3';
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
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFoamColor;
        uniform vec3 uSkyColor;
        uniform vec3 uHorizonColor;
        uniform vec4 uPlayerWake;
        varying float vDepth;
        varying float vShoreAtten;
        varying float vWaveCrest;
        varying vec3 vWorldPosW;
        varying vec3 vWorldMacroNormal;
        varying vec3 vToCam;

        vec2 evalCapillaryGrad(vec2 p, float t, float strength, float q) {
          if (strength <= 0.001) return vec2(0.0);
          vec2 g = vec2(0.0);

          float ph1 = p.x * 1.18 + p.y * 0.84 + t * 2.35;
          g += vec2(1.18, 0.84) * (cos(ph1) * 0.048);

          if (q > 0.5) {
            float ph2 = -p.x * 0.94 + p.y * 1.52 - t * 2.05;
            g += vec2(-0.94, 1.52) * (cos(ph2) * 0.040);

            float ph3 = p.x * 2.45 - p.y * 1.95 + t * 3.15;
            g += vec2(2.45, -1.95) * (cos(ph3) * 0.024);
          }

          if (q > 1.5) {
            float ph4 = p.x * 4.15 + p.y * 3.65 - t * 4.25;
            g += vec2(4.15, 3.65) * (cos(ph4) * 0.015);

            float ph5 = -p.x * 6.40 + p.y * 5.80 + t * 5.10;
            g += vec2(-6.40, 5.80) * (cos(ph5) * 0.009);
          }

          return g * strength;
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float viewDistC = length(vToCam);
        float detailFadeC = smoothstep(230.0, 18.0, viewDistC);

        // Refracted dual-layer caustics in shallow water
        vec2 uvA = vWorldPosW.xz * 0.28 + vec2(uTime * 0.095, uTime * 0.065);
        vec2 uvB = vWorldPosW.xz * 0.46 - vec2(uTime * 0.075, -uTime * 0.105);
        float cWebA = 1.0 - abs(sin(uvA.x * 5.2 + sin(uvA.y * 4.3)));
        float cWebB = 1.0 - abs(cos(uvB.y * 5.2 + cos(uvB.x * 4.3)));
        float shimmer = pow(max(cWebA * cWebB, 0.0), 2.4) * detailFadeC;

        // Beer-Lambert exponential depth absorption
        vec3 warmSandTint = mix(vec3(0.82, 0.86, 0.76), uShallowColor, 0.48);
        float shoreBlend = smoothstep(0.015, 0.48, vDepth);
        float beerFactor = 1.0 - exp(-max(vDepth - 0.15, 0.0) * 0.62);
        vec3 baseWater = mix(warmSandTint, uShallowColor, shoreBlend);
        baseWater = mix(baseWater, uDeepColor, clamp(beerFactor, 0.0, 1.0));

        float causticWeight = (1.0 - smoothstep(0.45, 4.6, vDepth)) * (0.45 + 0.55 * step(0.5, uQuality));
        baseWater += vec3(0.14, 0.25, 0.28) * shimmer * causticWeight;

        // Subtle crest brightening and trough shading
        baseWater *= 1.0 + clamp(vWaveCrest * 0.42, -0.09, 0.14);

        // Cellular domain-warped shoreline surf & crest whitecaps
        vec2 fUv = vWorldPosW.xz;
        float warp = sin(fUv.x * 0.42 + uTime * 1.1) * cos(fUv.y * 0.42 - uTime * 0.9);
        float cell1 = sin((fUv.x + warp * 1.4) * 1.35 + uTime * 1.6) * cos((fUv.y - warp * 1.4) * 1.35 - uTime * 1.3) * 0.5 + 0.5;
        float cell2 = sin(fUv.x * 2.9 - uTime * 2.2) * cos(fUv.y * 2.9 + uTime * 1.9) * 0.5 + 0.5;
        float lacePattern = mix(cell1, cell1 * 0.65 + cell2 * 0.45, step(0.5, uQuality));

        float swashPhase = sin(uTime * 2.2 + warp * 1.2) * 0.06;
        float effDepth = max(0.0, vDepth + swashPhase);
        float surfWave1 = sin(effDepth * 12.0 - uTime * 3.1 + warp * 2.0) * 0.5 + 0.5;
        float shoreMask = 1.0 - smoothstep(0.02, 1.25, effDepth);
        float edgeLap = 1.0 - smoothstep(0.0, 0.18, effDepth);
        float shoreFoam = clamp(
          shoreMask * smoothstep(0.42, 0.88, surfWave1 * 0.65 + lacePattern * 0.55 + shoreMask * 0.30) + edgeLap * 0.62,
          0.0,
          1.0
        );

        float crestFoam = smoothstep(0.14, 0.30, vWaveCrest) * smoothstep(0.6, 2.2, vDepth) * smoothstep(0.32, 0.85, lacePattern);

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

        float totalFoam = clamp(shoreFoam * 0.90 + crestFoam + wakeFoam, 0.0, 1.0);
        diffuseColor.rgb = mix(baseWater, uFoamColor, totalFoam);

        float edgeAlpha = smoothstep(0.004, 0.24, effDepth);
        float depthAlpha = mix(0.48, 0.94, 1.0 - exp(-max(effDepth, 0.0) * 1.15));
        diffuseColor.a = max(depthAlpha, totalFoam * 0.95) * edgeAlpha;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float viewDistN = length(vToCam);
        float detailFadeN = smoothstep(240.0, 14.0, viewDistN);
        float capStrength = clamp(uWaveScale, 0.25, 1.25) * detailFadeN * (0.25 + 0.75 * vShoreAtten);
        vec2 capGrad = evalCapillaryGrad(vWorldPosW.xz, uTime, capStrength, uQuality);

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
          macroN.x - capGrad.x * 0.55 * faceSign,
          macroN.y,
          macroN.z - capGrad.y * 0.55 * faceSign
        ));

        float NdotV = max(dot(wNorm, V_w), 0.0);
        float fresnel = 0.025 + 0.975 * pow(max(1.0 - NdotV, 0.0), 4.6);
        vec3 sunDir = normalize(vec3(0.44, 0.66, -0.61));

        if (gl_FrontFacing) {
          vec3 R_w = reflect(-V_w, wNorm);
          float reflUp = clamp(R_w.y, 0.0, 1.0);
          vec3 skyRefl = mix(uHorizonColor, uSkyColor, pow(max(reflUp, 0.0), 0.55));

          float RdotL = max(dot(R_w, sunDir), 0.0);
          float specTight = pow(max(RdotL, 0.0), mix(160.0, 360.0, step(1.5, uQuality))) * mix(1.2, 2.0, step(1.5, uQuality));
          float specBroad = pow(max(RdotL, 0.0), 32.0) * 0.24;
          vec3 sunGlint = vec3(1.0, 0.97, 0.90) * (specTight + specBroad);

          // Wave-crest subsurface scattering (emerald-turquoise backlit glow)
          float sssTerm = pow(max(clamp(dot(V_w, -sunDir + wNorm * 0.58), 0.0, 1.0), 0.0), 3.6);
          float crestMask = smoothstep(-0.01, 0.22, vWaveCrest) * smoothstep(0.25, 2.2, vDepth);
          vec3 sssGlow = vec3(0.06, 0.84, 0.78) * sssTerm * crestMask * 0.58 * step(0.5, uQuality);

          float reflStrength = fresnel * mix(0.50, 0.76, step(1.5, uQuality)) * smoothstep(0.02, 0.42, vDepth);
          outgoingLight = mix(outgoingLight, skyRefl, reflStrength);
          outgoingLight += sssGlow + sunGlint;

          // Smooth distant horizon atmospheric blend
          float horizonHaze = smoothstep(220.0, 680.0, viewDistO);
          outgoingLight = mix(outgoingLight, uHorizonColor, horizonHaze * 0.78);
        } else {
          // Underwater Snell's window & internal reflection when looking up from below
          float snellWindow = smoothstep(0.32, 0.78, NdotV);
          vec3 underwaterTint = vec3(0.03, 0.26, 0.38);
          vec3 snellSky = mix(uShallowColor, uSkyColor, 0.55) * 1.15;
          outgoingLight = mix(underwaterTint, snellSky, snellWindow * 0.72);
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
  segmentSize = 3.0
}) {
  const tier = resolveGraphicsTier();
  const effectiveSegSize = tier >= 2 ? segmentSize * 0.8 : tier === 1 ? segmentSize : segmentSize * 1.35;
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const segX = Math.max(4, Math.min(300, Math.ceil(width / effectiveSegSize)));
  const segZ = Math.max(4, Math.min(160, Math.ceil(depth / effectiveSegSize)));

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
  mesh.receiveShadow = true;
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
    mesh
  };
  waterBodies.push(body);

  if (registerZone) {
    waterZones.push({ minX, maxX, minZ, maxZ });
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
  const grp = new THREE.Group();
  grp.userData.studioName = 'Ocean Seabed';
  parent.add(grp);

  const cDryBeachSand = new THREE.Color(0xead196);
  const cWetSand = new THREE.Color(0xa6926c);
  const cSeagrass = new THREE.Color(0x2b5b49);
  const cDeepSilt = new THREE.Color(0x163242);
  const tmpColor = new THREE.Color();
  const seabedMat = createSeabedMaterial();

  const buildBedPatch = (x0, x1, z0, z1, step = 3.2) => {
    const w = x1 - x0;
    const d = z1 - z0;
    const sx = Math.max(4, Math.ceil(w / step));
    const sz = Math.max(4, Math.ceil(d / step));
    const geo = new THREE.PlaneGeometry(w, d, sx, sz);
    geo.rotateX(-Math.PI / 2);

    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const wx = cx + pos.getX(i);
      const wz = cz + pos.getZ(i);
      const by = getOceanBedY(wx, wz);
      pos.setY(i, by);

      const waterDepth = Math.max(0, 0.20 - by);
      const patchNoise = Math.sin(wx * 0.06) * Math.cos(wz * 0.06) * 0.5 + 0.5;
      tmpColor.copy(cDryBeachSand);
      tmpColor.lerp(cWetSand, THREE.MathUtils.smoothstep(waterDepth, 0.0, 1.35));
      if (waterDepth > 1.4 && patchNoise > 0.56) {
        tmpColor.lerp(cSeagrass, (patchNoise - 0.56) * 1.65);
      }
      tmpColor.lerp(cDeepSilt, THREE.MathUtils.smoothstep(waterDepth, 2.4, 6.3));

      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }

    pos.needsUpdate = true;
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, seabedMat);
    mesh.position.set(cx, 0, cz);
    mesh.receiveShadow = true;
    grp.add(mesh);
    return mesh;
  };

  buildBedPatch(26, 140, 166.0, 208, 2.5);
  buildBedPatch(-50, 164, 206.0, 320, 3.5);
  buildBedPatch(164, 368, 218.0, 320, 3.5);
  buildBedPatch(-260, MAINLAND_EAST_X, 320, 382.0, 3.5);

  buildBedPatch(MAINLAND_EAST_X, 1060, 220, 1060, 7);
  buildBedPatch(1060, 1560, 220, 460, 7);
  buildBedPatch(1060, 1560, 840, 1060, 7);
  buildBedPatch(1420, 1560, 460, 840, 7);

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

  for (let i = 0; i < waterShaderUniforms.length; i++) {
    const u = waterShaderUniforms[i];
    u.uTime.value = elapsed;
    u.uQuality.value = quality;
    u.uSkyColor.value.copy(skyCol);
    u.uHorizonColor.value.copy(horizonCol);
    u.uPlayerWake.value.copy(_playerWakeVec);
  }

  for (let i = 0; i < seabedShaderUniforms.length; i++) {
    const u = seabedShaderUniforms[i];
    u.uTime.value = elapsed;
    u.uQuality.value = quality;
  }

  updateFloatingProps(elapsed);
  updateVehicleWaterPhysics(dt, elapsed);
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