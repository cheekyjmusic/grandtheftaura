import { TIGER_SPRINT_SPEED } from './state.js';
import { jetTrench, jetTrenchPower, updateJetWake } from './water/jetWake.js';
// ./water.js
import * as THREE from 'three';
import { GPU } from './gpu.js';
import { canUseHalfFloatRT, checkFboComplete, shaderMaterial, WaterTarget } from './water/gpu.js';
import { updateAlligator, resetAlligator } from './water/alligator.js';
import { oceanGrid, oceanDepthField } from './water/oceanGrid.js';
import { airFogUniforms, getCurrentEffectiveRD, rainMist } from './renderDistance.js';
import { withRefractionCull } from './perfCull.js';
import {
  camera,
  renderer as engineRenderer,
  scene,
  skyGroup,
  sunLight,
  worldRoot,
  onGraphicsTier
} from './engine.js';
import {
  collidesHorizontally,
  computeSupportFloor,
  gameState,
  hooks,
  keys,
  player,
  pushFeed,
  waterZones,
  terrainH
} from './state.js';
import { sfx } from './audio.js';
import { buildSurfboard, spawnParticles } from './items.js';
import { buildJetskiMesh } from './vehicleAssets.js';
import { vehicles } from './vehicles.js';

import {
  createWaterSpectrum,
  createPortableSpectrum,
  BAND0_HEADING
} from './water/spectrum.js';
import { createWaterAtlases } from './water/atlas.js';
import { createSunShafts } from './water/sunShafts.js';
import { syncWetLens, resetWetLens } from './water/wetLens.js';
import { createJetSpray } from './water/jetSpray.js';
import { createWakeSim, WAKE_WORLD_SIZE, WAKE_MAX_IMPULSES } from './water/wakeSim.js';
import { gerstnerHeight, swellHeight } from './water/swell.js';
import {
  OCEAN_HIGHLIGHT,
  OCEAN_SWELL_GAIN,
  oceanSwellFactor,
  WATER_VERTEX_SHADER,
  WATER_FRAGMENT_SHADER
} from './water/shaders.js';

export { OCEAN_HIGHLIGHT, OCEAN_SWELL_GAIN, oceanSwellFactor };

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

// Tier presets indexed by 0 (low), 1 (medium), 2 (high)
const TIER_CONFIG = [
  { quality: 0, fftSize: 0,   wakeSize: 0,   rtScale: 0.0, allowRefl: false, allowReflDepth: false },
  { quality: 1, fftSize: 64,  wakeSize: 128, rtScale: 0.0, allowRefl: false,  allowReflDepth: false },
  { quality: 2, fftSize: 128, wakeSize: 256, rtScale: 0.5, allowRefl: true,  allowReflDepth: true  }
];

let waterElapsed = 0;
let savedSurfaceFog = null;
let savedSurfaceBg = null;
let savedSkyVisible = null;
let underwaterActive = false, shafts;
let forcedQuality = null;
let windAngle = BAND0_HEADING;
let windBlend = 0.0;
let polarizer = 0.0;
let unsubTier = null;
let disposed = false;

// Sub-modules & GPU pre-pass state (lazily allocated once engineRenderer exists)
let spectrum = null;
let atlases = null;
let wakeSim = null;
let dummyBlack = null;
let dummyWhite = null;
let dummyDepth = null;

let refractionRT = null;
let reflectionRT = null;
let rtWidth = 0;
let rtHeight = 0;
let rtHasReflDepth = false;
let refrValid = false;
let reflValid = false;
let reflPlaneY = 0.20;
let reflectionAge = 0;
let configuredQuality = -1;
const reflectedFrom = new THREE.Vector3();
const reflectedRotation = new THREE.Quaternion();

const reflCam = new THREE.PerspectiveCamera();
const reflVP = new THREE.Matrix4();
const reflInvVP = new THREE.Matrix4();

const UNDERWATER_FOG_COLOR = new THREE.Color(0x074b6e);
const UNDERWATER_FOG_DENSITY = 0.046;

const _playerWakeVec = new THREE.Vector4(0, 0, 0, 0);
const _sunDirVec = new THREE.Vector3(0.44, 0.66, -0.61);
const _sunColorVec = new THREE.Color(1.0, 0.97, 0.90);
const _propWakeVecs = [
  new THREE.Vector4(0, 0, 1, 0),
  new THREE.Vector4(0, 0, 1, 0),
  new THREE.Vector4(0, 0, 1, 0),
  new THREE.Vector4(0, 0, 1, 0)
];
const _propWakeDists = [1e9, 1e9, 1e9, 1e9];
const _wakeBox = new THREE.Box3();
const _wakeSize = new THREE.Vector3();

// Wake emitter pool (updated in updateWater, stepped in frustum-gated renderWaterPrePasses)
const wakeActors = Array.from({ length: WAKE_MAX_IMPULSES }, () => ({
  x: 0, z: 0, vx: 0, vz: 0, radius: 1, foamPower: 0, waveKick: 0, kind: 0
}));
let activeActorCount = 0;
let pendingWakeDt = 0;
let lastFocusX = 0;
let lastFocusZ = 0;
let lastFlowX = 0;
let lastFlowZ = 0;

// Scratch objects (zero per-frame allocations in pre-passes)
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _invProj = new THREE.Matrix4();
const _invView = new THREE.Matrix4();
const _drawSize = new THREE.Vector2();
const _camPos = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _reflTarget = new THREE.Vector3();
const _plane = new THREE.Plane();
const _planeNormal = new THREE.Vector3(0, 1, 0);
const _clipVec = new THREE.Vector4();
const _qCorner = new THREE.Vector4();
const _cVec = new THREE.Vector4();
const _savedSkyPos = new THREE.Vector3();
const _matWorldTmp = new THREE.Matrix4();
const _boxTmp = new THREE.Box3();
const _buoyOut = { height: 0, gx: 0, gz: 0 };
const _savedBodyVis = [];
const lastCamPos = new THREE.Vector3();
let lastCamTime = 0, smoothCamSpeed = 0;
const _savedNearVis = [];

// Near-field high-resolution water patch parameters (zero-hitch strip-shifted grid)
const NEAR_SEGS = 80;
const NEAR_CELL = 2.5;
const NEAR_SIZE = NEAR_SEGS * NEAR_CELL; // 200 m square
const NEAR_HALF = NEAR_SIZE * 0.5;       // 100 m radius around camera
const NEAR_STEP_CELLS = 4;
const NEAR_STEP = NEAR_STEP_CELLS * NEAR_CELL; // 10 m snap step

const waterShaderUniforms = [];

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function parseTierValue(raw) {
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

function resolveGraphicsTier() {
  const raw =
    forcedQuality ??
    gameState?.graphicsQuality ??
    gameState?.graphics ??
    gameState?.quality ??
    gameState?.gfx ??
    gameState?.settings?.graphics ??
    gameState?.settings?.quality;
  return parseTierValue(raw);
}

function activeTierConfig() {
  return TIER_CONFIG[resolveGraphicsTier()] || TIER_CONFIG[2];
}

function ensureDummyTextures() {
  if (dummyBlack) return;
  dummyBlack = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  dummyBlack.minFilter = THREE.NearestFilter;
  dummyBlack.magFilter = THREE.NearestFilter;
  dummyBlack.generateMipmaps = false;
  dummyBlack.needsUpdate = true;

  dummyWhite = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  dummyWhite.minFilter = THREE.NearestFilter;
  dummyWhite.magFilter = THREE.NearestFilter;
  dummyWhite.generateMipmaps = false;
  dummyWhite.needsUpdate = true;

  dummyDepth = new THREE.DepthTexture(1, 1);
  dummyDepth.format = THREE.DepthFormat;
  dummyDepth.type = THREE.UnsignedIntType;
  dummyDepth.minFilter = THREE.NearestFilter;
  dummyDepth.magFilter = THREE.NearestFilter;
  dummyDepth.generateMipmaps = false;
}

function createPrePassRT(width, height, colorType, withDepth) {
  const opts = {
    format: THREE.RGBAFormat,
    type: colorType,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false
  };
  if (withDepth) {
    const dt = new THREE.DepthTexture(width, height);
    dt.format = THREE.DepthFormat;
    dt.type = THREE.UnsignedIntType;
    dt.minFilter = THREE.NearestFilter;
    dt.magFilter = THREE.NearestFilter;
    dt.generateMipmaps = false;
    opts.depthTexture = dt;
  }
  return new WaterTarget(width, height, opts);
}

function disposePrePassRTs() {
  if (refractionRT) {
    refractionRT.depthTexture?.dispose();
    refractionRT.dispose();
    refractionRT = null;
  }
  if (reflectionRT) {
    reflectionRT.depthTexture?.dispose();
    reflectionRT.dispose();
    reflectionRT = null;
  }
  rtWidth = 0;
  rtHeight = 0;
  rtHasReflDepth = false;
  refrValid = false;
  reflValid = false;
}

function ensurePrePassRTs(renderer) {
  const cfg = activeTierConfig();
  if (!renderer || cfg.rtScale <= 0) {
    disposePrePassRTs();
    return false;
  }

  // Use a stable size across dynamic-resolution changes to avoid synchronous
  // framebuffer validation on approach or whenever the governor steps.
  renderer.getSize(_drawSize);
  const scale = Math.min(cfg.rtScale, 512 / Math.max(1,_drawSize.x));
  const targetW = Math.max(64, Math.floor(_drawSize.x * scale));
  const targetH = Math.max(64, Math.floor(_drawSize.y * scale));

  if (
    refractionRT &&
    rtWidth === targetW &&
    rtHeight === targetH
  ) {
    return true;
  }

  disposePrePassRTs();

  const candidates = canUseHalfFloatRT(renderer)
    ? [THREE.HalfFloatType, THREE.UnsignedByteType]
    : [THREE.UnsignedByteType];

  for (let i = 0; i < candidates.length; i++) {
    const cType = candidates[i];
    const refr = createPrePassRT(targetW, targetH, cType, true);
    if (!checkFboComplete(renderer, refr)) {
      refr.depthTexture?.dispose();
      refr.dispose();
      continue;
    }

    let refl = null;
    let hasReflDepth = false;
    if (cfg.allowRefl) {
      refl = createPrePassRT(targetW, targetH, cType, cfg.allowReflDepth);
      if (checkFboComplete(renderer, refl)) {
        hasReflDepth = cfg.allowReflDepth;
      } else {
        refl.depthTexture?.dispose();
        refl.dispose();
        refl = createPrePassRT(targetW, targetH, cType, false);
        if (!checkFboComplete(renderer, refl)) {
          refl.dispose();
          refl = null;
        }
      }
    }

    refractionRT = refr;
    reflectionRT = refl;
    rtWidth = targetW;
    rtHeight = targetH;
    rtHasReflDepth = hasReflDepth;
    return true;
  }
  return false;
}

function ensureSubmodules(renderer) {
  if (!renderer || disposed) return;
  ensureDummyTextures();

  if (!atlases) {
    atlases = createWaterAtlases(renderer);
  }

  const cfg = activeTierConfig();
  // Failed GPU allocations keep the portable path until a tier change.
  if (configuredQuality === cfg.quality) return;
  configuredQuality = cfg.quality;
  if (!spectrum) {
    spectrum = cfg.fftSize > 0
      ? createWaterSpectrum(renderer, { size: cfg.fftSize, windBlend })
      : createPortableSpectrum();
    spectrum.setWindBlend(windBlend);
  } else if (cfg.fftSize > 0) {
    if (!spectrum.isFFT && spectrum.size === 0) {
      spectrum.dispose?.();
      spectrum = createWaterSpectrum(renderer, { size: cfg.fftSize, windBlend });
    } else if (spectrum.size !== cfg.fftSize) {
      spectrum.setSize(renderer, cfg.fftSize);
    }
  } else if (spectrum.isFFT) {
    spectrum.setSize(renderer, 0);
  }

  if (!wakeSim && cfg.wakeSize > 0) {
    wakeSim = createWakeSim(renderer, { size: cfg.wakeSize, worldSize: WAKE_WORLD_SIZE });
  } else if (wakeSim) {
    wakeSim.setSize(renderer, cfg.wakeSize);
  }
}

function syncMaterialStaticUniforms() {
  ensureDummyTextures();
  const cfg = activeTierConfig();
  const useFFT = spectrum?.isFFT ? 1.0 : 0.0;
  const hTex = spectrum?.heightTex || dummyBlack;
  const gTex = spectrum?.gradTex || dummyBlack;
  const sAtlas = atlases?.surfaceAtlas || dummyWhite;
  const fMap = atlases?.frothMap || dummyWhite;
  const wakeActive = Boolean(wakeSim?.isActive && cfg.wakeSize > 0);
  const wTex = wakeActive ? wakeSim.texture : dummyBlack;

  for (let i = 0; i < waterShaderUniforms.length; i++) {
    const u = waterShaderUniforms[i];
    u.uQuality.value = cfg.quality;
    u.uUseFFT.value = useFFT;
    u.uHalfTexel.value = useFFT ? 0.5 / spectrum.size : 0;
    u.uHeightTex.value = hTex;
    u.uGradTex.value = gTex;
    u.uSurfaceAtlas.value = sAtlas;
    u.uFrothMap.value = fMap;
    u.uWakeTex.value = wTex;
    u.uWakeTexel.value = wakeActive ? wakeSim.texelSize : 1.0 / 256.0;
    if (wakeActive) {
      u.uWakeBounds.value.copy(wakeSim.bounds);
    } else {
      u.uWakeBounds.value.set(0, 0, WAKE_WORLD_SIZE, 0);
    }
  }
}

export function setPolarizer(enabled) {
  polarizer = enabled ? 1.0 : 0.0;
}

export function addWaterBurst(x, z, radius = 1.6, foamPower = 0.9, waveKick = 1.4) {
  wakeSim?.addBurst(x, z, radius, foamPower, waveKick);
}

export function setWaterQuality(tier) {
  forcedQuality = tier ?? null;
  if (engineRenderer && !disposed) {
    ensureSubmodules(engineRenderer);
    ensurePrePassRTs(engineRenderer);
  }
  syncMaterialStaticUniforms();
}

function handleEngineTierChange() {
  if (forcedQuality !== null || disposed) return;
  if (engineRenderer) {
    ensureSubmodules(engineRenderer);
    ensurePrePassRTs(engineRenderer);
  }
  syncMaterialStaticUniforms();
}

if (typeof onGraphicsTier === 'function') {
  unsubTier = onGraphicsTier(handleEngineTierChange);
}

// Match the rendered long waves and Band 0 orbit. Capillary detail and
// self-generated wakes affect shading, not the pilot's buoyancy.
const buoyOptions = { orbitScale: 1 };
function seaScale(scale) {
  return Math.min(1.6, scale * (1 + 0.5 * rainMist.value));
}
export function sampleOceanWave(x, z, time = waterElapsed, scale = 1.0, depth = 99.0, ocean = true, viewDistance = 0) {
  if (scale <= 0.001) return 0;
  const gain = ocean ? seaScale(scale) : Math.min(1.6, scale);
  const strength = gain * smoothstep(0, 1.4, depth) * (1 - smoothstep(65, 92, viewDistance));
  const sea = ocean ? swellHeight(x, z, time, depth, gain, viewDistance) : depth > 4
    ? strength * 0.22 * smoothstep(4, 12, depth) * Math.sin(0.47*x - 0.31*z - 2.35*time) : 0;
  if (strength <= 0.001) return sea;
  const swell = oceanSwellFactor(depth);
  if (!spectrum?.isFFT) return sea + gerstnerHeight(x, z, time, strength, swell);
  buoyOptions.orbitScale = strength;
  spectrum.sampleBuoyancy(x, z, time, _buoyOut, buoyOptions);
  return sea + _buoyOut.height * strength * swell;
}

// The seabed is part of the world heightfield (worldPlan), so the bed IS the terrain.
export function getOceanBedY(x, z) {
  return terrainH(x, z);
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
  return waterLevel(wb, z) + sampleOceanWave(x, z, time, wb.waveScale, stillDepth, !!wb.field);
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
  const surf = waterLevel(wb, z) + sampleOceanWave(x, z, time, wb.waveScale, stillDepth, !!wb.field);
  return Math.max(0, surf - bed);
}

export function isSwimming() {
  return swimState.active;
}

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
  oceanGrid = false,
  clipBody = false
} = {}) {
  ensureDummyTextures();
  const flowSpeed = Math.hypot(currentX, currentZ);
  const flowDirX = flowSpeed > 0.001 ? currentX / flowSpeed : 0.0;
  const flowDirZ = flowSpeed > 0.001 ? currentZ / flowSpeed : 1.0;
  const isFlowing = !isOcean && flowSpeed > 0.02 ? 1.0 : 0.0;
  const cfg = activeTierConfig();

  const uniforms = {
    uTime: { value: waterElapsed },
    uWaveScale: { value: waveScale },
    uQuality: { value: cfg.quality },
    uOceanDepth: { value: dummyBlack },
    uDepthTransform: { value: new THREE.Vector4(0,0,0,0) },
    uPlanarWeight: { value: 0 },
    uUseFFT: { value: spectrum?.isFFT ? 1.0 : 0.0 },
    uHalfTexel: { value: spectrum?.size ? 0.5 / spectrum.size : 0 },
    uWindBlend: { value: windBlend },
    uWindDir: { value: new THREE.Vector2(Math.cos(windAngle), Math.sin(windAngle)) },
    uPolarizer: { value: polarizer },

    uHeightTex: { value: spectrum?.heightTex || dummyBlack },
    uGradTex: { value: spectrum?.gradTex || dummyBlack },
    uSurfaceAtlas: { value: atlases?.surfaceAtlas || dummyWhite },
    uFrothMap: { value: atlases?.frothMap || dummyWhite },
    uWakeTex: { value: wakeSim?.isActive ? wakeSim.texture : dummyBlack },
    uJetTrench: jetTrench,
    uJetPower: jetTrenchPower,
    uWakeBounds: { value: new THREE.Vector4(0, 0, WAKE_WORLD_SIZE, 0) },
    uWakeTexel: { value: wakeSim?.isActive ? wakeSim.texelSize : 1.0 / 256.0 },

    uRefractionTex: { value: dummyBlack },
    uRefractionDepth: { value: dummyDepth },
    uUseRefraction: { value: 0.0 },
    uReflectionTex: { value: dummyBlack },
    uReflectionDepth: { value: dummyDepth },
    uUseReflection: { value: 0.0 },
    uUseReflDepth: { value: 0.0 },
    uReflVP: { value: new THREE.Matrix4() },
    uReflInvVP: { value: new THREE.Matrix4() },
    uReflPlaneY: { value: 0.20 },

    uResolution: { value: new THREE.Vector2(1280, 720) },
    uCameraNear: { value: 0.1 },
    uCameraFar: { value: 1200.0 },
    uInvProj: { value: new THREE.Matrix4() },
    uInvView: { value: new THREE.Matrix4() },

    uUseShadowMap: { value: 0.0 },
    uShadowMap: { value: GPU ? dummyDepth : dummyWhite },
    uShadowTexel: { value: 1.0 / 2048.0 },
    uShadowMatrix: { value: new THREE.Matrix4() },

    uShallowColor: { value: new THREE.Color(shallowColor) },
    uDeepColor: { value: new THREE.Color(deepColor) },
    uFoamColor: { value: new THREE.Color(foamColor) },
    ...airFogUniforms,
    uSunDir: { value: _sunDirVec.clone() },
    uSunColor: { value: _sunColorVec.clone() },

    uPlayerWake: { value: _playerWakeVec.clone() },
    uPropWakes: { value: _propWakeVecs },
    uSea: { value: isOcean ? 1 : 0 },
    uMarsh: { value: 0 },
    uFlow: { value: new THREE.Vector4(flowDirX, flowDirZ, flowSpeed, isFlowing) },
    uBodyBounds: { value: new THREE.Vector4(minX, minZ, maxX, maxZ) },
    uNearHole: { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) },
    uUseNearHole: { value: useNearHole ? 1.0 : 0.0 },
    uClipBody: { value: clipBody ? 1.0 : 0.0 },

    uFogMode: { value: 0.0 },
    uFogDensity: { value: 0.0 },
    uFogNear: { value: 100.0 },
    uFogFar: { value: 1000.0 }
  };
  waterShaderUniforms.push(uniforms);

  const mat = shaderMaterial({
    defines: oceanGrid ? {OCEAN_GRID: 1} : {},
    uniforms,
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false
  });

  mat.forceSinglePass = true;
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
  const indices = new Uint16Array(NEAR_SEGS * NEAR_SEGS * 6);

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
  mesh.userData.noDetailCull = true;
  mesh.userData.studioName = `Water Near: ${body.id}`;
  mesh.visible = false;

  body._nearTmpDepth = new Float32Array(count);
  body._nearCx = NaN;
  body._nearCz = NaN;
  body.nearMesh = mesh;
  return mesh;
}

function updateNearFieldPatch(body, camX, camZ) {
  const snapCx = Math.round(camX / NEAR_STEP) * NEAR_STEP;
  const snapCz = Math.round(camZ / NEAR_STEP) * NEAR_STEP;
  const nMinX = snapCx - NEAR_HALF;
  const nMaxX = snapCx + NEAR_HALF;
  const nMinZ = snapCz - NEAR_HALF;
  const nMaxZ = snapCz + NEAR_HALF;

  const overlaps = nMaxX > body.minX && nMinX < body.maxX && nMaxZ > body.minZ && nMinZ < body.maxZ;
  if (!overlaps) {
    if (body.nearMesh) body.nearMesh.visible = false;
    body._baseUniforms.uNearHole.value.set(1e9, 1e9, -1e9, -1e9);
    return;
  }

  if (!body.nearMesh) {
    body._buildPatch();
    body._buildPatch = null;
  }
  const nearMesh = body.nearMesh;
  nearMesh.visible = true;
  nearMesh.position.set(snapCx, body.surfaceY, snapCz);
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
  const ocean = isOcean && landAware && bedFn && id === 'wat/sea_world';
  const useNearPatch = !ocean && (isOcean || (width > 180 && depth > 180));

  const segX = Math.max(4, Math.min(useNearPatch ? 180 : 220, Math.ceil(width / (useNearPatch ? effectiveSegSize * 1.3 : effectiveSegSize))));
  const segZ = Math.max(4, Math.min(useNearPatch ? 120 : 120, Math.ceil(depth / (useNearPatch ? effectiveSegSize * 1.3 : effectiveSegSize))));

  const geo = ocean ? oceanGrid() : new THREE.PlaneGeometry(width, depth, segX, segZ).rotateX(-Math.PI / 2);

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  if (!ocean) {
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
  }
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
    oceanGrid: ocean,
    clipBody: false
  });
  if (id === 'wat/marsh') baseUniforms.uMarsh.value = 1;
  const mesh = new THREE.Mesh(geo, baseMat);
  mesh.position.set(cx, surfaceY, cz);
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  mesh.userData.noDetailCull = true;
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
    worldBox: new THREE.Box3(
      new THREE.Vector3(minX, surfaceY - 4.0, minZ),
      new THREE.Vector3(maxX, surfaceY + 4.0, maxZ)
    ),
    _baseUniforms: baseUniforms,
    _nearUniforms: null,
    _nearTmpDepth: null,
    _nearCx: NaN,
    _nearCz: NaN
  };

  if (ocean) {
    const field = body.field = oceanDepthField(body);
    mesh.frustumCulled = false;
    baseUniforms.uOceanDepth.value = field.texture;
    baseUniforms.uDepthTransform.value.copy(field.transform);
    baseUniforms.uClipBody.value = 1;
  } else if (parent === worldRoot) {
    // Local ponds bypass small-object culling to preserve their shoreline,
    // but a wide jet camera can see miles beyond the horizontal fog limit.
    mesh.updateMatrix();
    mesh._viewBounds = body.worldBox.clone().expandByScalar(2);
    mesh._viewMatrix = mesh.matrix.clone();
  }

  if (useNearPatch) {
    body._buildPatch = () => {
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
    };
    updateNearFieldPatch(body, camera.position.x, camera.position.z);
  }

  waterBodies.push(body);

  if (registerZone) {
    waterZones.push({ minX, maxX, minZ, maxZ, surfaceY, landAware: !!landAware });
  }

  return body;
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

function updateSwimBubbles(dt) {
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

// Two world-space patches keep the water wide out at sea. On the bank the
// nearest wet point pulls them toward the shoreline, even when looking away.
const waterSources = [
  { key: 'shoreA', x: 0, y: 0, z: 0, gain: 0, pitch: 1 },
  { key: 'shoreB', x: 0, y: 0, z: 0, gain: 0, pitch: 1 }
];
const shoreDirections = Array.from({ length: 8 }, (_, i) => {
  const a = i * Math.PI / 4;
  return [Math.cos(a), Math.sin(a)];
});
const shoreRadii = [0, 3, 7, 14, 23];
const lastShoreEye = new THREE.Vector3();
const wakeSound = new THREE.Vector3();
let nextShoreScan = 0;

function findWaterSource(source, x, z) {
  let nearest = 28 * 28;
  source.gain = 0;
  for (const body of waterBodies) {
    if (body.shoreDistance > 44 || x < body.minX - 28 || x > body.maxX + 28 ||
        z < body.minZ - 28 || z > body.maxZ + 28) continue;
    // A river's bounding box extends onto the bank. The world ocean bounds
    // include all dry land. Check actual wet locations within those bounds.
    const bx = clamp(x, body.minX, body.maxX), bz = clamp(z, body.minZ, body.maxZ);
    for (const radius of shoreRadii) {
      if (radius * radius >= nearest || (radius && !body.contains && !body.landAware)) break;
      for (let i = 0; i < (radius ? 8 : 1); i++) {
        const px = bx + radius * shoreDirections[i][0], pz = bz + radius * shoreDirections[i][1];
        if (px < body.minX || px > body.maxX || pz < body.minZ || pz > body.maxZ) continue;
        const y = waterLevel(body, pz);
        const d2 = (px - x) ** 2 + (pz - z) ** 2 + (y - camera.position.y) ** 2;
        if (d2 >= nearest || (body.contains && !body.contains(px, pz)) ||
            (body.landAware && terrainH(px, pz) >= y - 0.015)) continue;
        nearest = d2;
        source.x = px;
        source.y = y;
        source.z = pz;
        source.gain = body.isOcean ? 0.36 : body.contains ? 0.28 : 0.16;
        source.pitch = body.isOcean ? 0.89 : body.contains ? 1.14 : 1;
      }
    }
  }
}

function updateWaterSound(elapsed) {
  if (!sfx.enabled || !sfx.ctx || gameState.screen !== 'playing') return;
  const { x, z } = camera.position;
  const [a, b] = waterSources;
  if (elapsed >= nextShoreScan || lastShoreEye.distanceToSquared(camera.position) > 16) {
    nextShoreScan = elapsed + 0.16;
    lastShoreEye.copy(camera.position);
    findWaterSource(a, x - 3.5, z - 2);
    findWaterSource(b, x + 3.5, z + 2);
  }
  sfx.loopAt(a.key, 'water', a, a.gain, a.pitch);
  sfx.loopAt(b.key, 'water', b, b.gain, b.pitch * 1.09);

  const { jet, surfing, active, wading, submerged, vx, vy, vz, strokePhase } = swimState;
  const speed = wading ? Math.hypot(player.pvx || 0, player.pvz || 0) : Math.hypot(vx, vy, vz);
  const amount = active || wading ? smoothstep(0.3, jet ? 26 : surfing ? 14 : wading ? 4 : 8, speed) : 0;
  const pulse = jet || surfing ? 0.64 : wading ? 0.22 + 0.18 * Math.abs(Math.cos(player.walkCycle || 0))
    : 0.38 + 0.12 * Math.sin(strokePhase * 2);
  const wake = wakeSound.set(player.x, player.y + (jet || surfing ? 0 : wading ? 0.2 : 0.85), player.z);
  if (jet || surfing) {
    wake.x -= vx / Math.max(1, speed);
    wake.z -= vz / Math.max(1, speed);
  }
  sfx.loopAt('wake', 'swim', wake, amount * pulse, submerged ? 0.69 : 0.86 + amount * 0.32);
}

function pushFogUniformsToShaders() {
  let fogMode = 0.0;
  let fogDensity = 0.0;
  let fogNear = 100.0;
  let fogFar = 1000.0;
  if (scene.fog) {
    if (scene.fog.isFogExp2 || ('density' in scene.fog && !('near' in scene.fog))) {
      fogMode = 2.0;
      fogDensity = scene.fog.density ?? 0.0;
    } else if (scene.fog.isFog || ('near' in scene.fog && 'far' in scene.fog)) {
      fogMode = 1.0;
      fogNear = scene.fog.near ?? 100.0;
      fogFar = scene.fog.far ?? 1000.0;
    }
  }

  for (let i = 0; i < waterShaderUniforms.length; i++) {
    const u = waterShaderUniforms[i];
    u.uFogMode.value = fogMode;
    u.uFogDensity.value = fogDensity;
    u.uFogNear.value = fogNear;
    u.uFogFar.value = fogFar;
  }
}

// Call immediately AFTER updateHeightFog() in main.js so underwater fog & skyGroup win
export function syncWaterAtmosphere(elapsed = waterElapsed) {
  waterElapsed = elapsed;
  const quality = resolveGraphicsTier();
  // Add lazy meshes before beginWorldView temporarily replaces root.children.
  // Follow the final render camera, including menu orbits and paused views.
  for (const wb of waterBodies) {
    if (wb.field) {
      const { x,z } = camera.position;
      wb.mesh.position.set(Math.round(x/1.5)*1.5, wb.surfaceY, Math.round(z/1.5)*1.5);
      wb._baseUniforms.uWaveScale.value = seaScale(wb.waveScale);
      wb.shoreDistance = wb.field.range(x,z);
      wb.mesh.geometry.selectOceanGrid(wb.shoreDistance, camera.position.y - wb.surfaceY);
      wb.mesh.visible = wb.shoreDistance < getCurrentEffectiveRD()*1.15+60;
    }
    if (wb.nearMesh || wb._buildPatch) updateNearFieldPatch(wb, camera.position.x, camera.position.z);
  }
  const camWaterY = getWaterHeightAt(camera.position.x, camera.position.z, waterElapsed);
  const cameraUnderwater = camWaterY !== null && camera.position.y < camWaterY - 0.04;
  syncWetLens(cameraUnderwater);
  sfx.underwater = cameraUnderwater && gameState.screen === 'playing';
  updateWaterSound(elapsed);

  if (cameraUnderwater) {
    underwaterActive = true;
    setUnderwaterFogState(true);
  } else if (underwaterActive) {
    underwaterActive = false;
    setUnderwaterFogState(false);
  }
  if (sunLight && sunLight.target) {
    _sunDirVec.subVectors(sunLight.position, sunLight.target.position);
    if (_sunDirVec.lengthSq() > 1e-4) _sunDirVec.normalize();
    else _sunDirVec.set(0.44, 0.66, -0.61);
    const sInt = Math.min(1.25, Math.max(0, sunLight.intensity ?? 1));
    _sunColorVec.copy(sunLight.color).multiplyScalar(sInt);
  }

  if (cameraUnderwater) shafts ??= createSunShafts(scene, _sunDirVec);
  shafts?.update(camera, cameraUnderwater ? camWaterY : null, elapsed, sunLight?.intensity ?? 1);
  pushFogUniformsToShaders();
  const wx = Math.cos(windAngle);
  const wz = Math.sin(windAngle);
  for (let i = 0; i < waterShaderUniforms.length; i++) {
    const u = waterShaderUniforms[i];
    u.uTime.value = elapsed;
    u.uQuality.value = quality;
    u.uWindBlend.value = windBlend;
    u.uWindDir.value.set(wx, wz);
    u.uPolarizer.value = polarizer;
    u.uSunDir.value.copy(_sunDirVec);
    u.uSunColor.value.copy(_sunColorVec);
    u.uPlayerWake.value.copy(_playerWakeVec);
  }
}

function stopSurfing() {
  if (!swimState.surfing) return;
  swimState.surfing = false;
  if (ridingBoard) ridingBoard.visible = false;
}

export function exitSwimmingState() {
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
export const ski = { model: null, x: 105, z: 163.8, yaw: 0, speed: 0, steer: 0 };
export function jetPrompt() {
  if (swimState.jet || !ski.model || gameState.inCar || player.mantle?.active) return null;
  const dx = player.x - ski.x, dz = player.z - ski.z;
  return dx * dx + dz * dz < 16 && Math.abs(player.y - ski.model.root.position.y) < 2.4
    ? 'DRIVE' : null;
}

export function toggleJet() {
  if (!swimState.jet && !jetPrompt()) return false;
  if (swimState.jet) {
    const docked = Math.hypot(ski.x - 105, ski.z - 163.8) < 2.6;
    let x = 105, z = 160.75;
    if (!docked) {
      let clear = false;
      for (const side of [1, -1]) {
        x = ski.x + Math.cos(ski.yaw) * 1.55 * side;
        z = ski.z - Math.sin(ski.yaw) * 1.55 * side;
        if (getWaterBodyAt(x, z) && !collidesHorizontally(x, z, player.y - 0.4, 1.8, 0.4, 0)) {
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
    ski.turbo = false;
    player.x = x;
    player.z = z;
    player.y = docked ? 0.55 : (getWaterHeightAt(x, z) ?? 0) - 0.83;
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

function skiPassable(x, z) {
  if (hooks.blocksSki?.(x,z)) return false;
  const wb = getWaterBodyAt(x, z);
  if (!wb?.isOcean) return false;
  const bed = wb.bedFn ? wb.bedFn(x, z) : wb.bedY;
  return wb.surfaceY - bed > 0.48 && !collidesHorizontally(x, z, wb.surfaceY - 0.16, 1.65, 0.74, 0);
}

let jetSpray, jetFrame = -1;
export function advanceJet(dt, elapsed) {
  if (jetFrame === elapsed) return;
  jetFrame = elapsed;
  updateJet(Math.min(.1, dt), elapsed);
}
function updateJet(dt, elapsed) {
  const dx = player.x - ski.x, dz = player.z - ski.z;
  if (swimState.jet && (!swimState.active || gameState.inCar || dx * dx + dz * dz > 36)) {
    swimState.jet = false;
    ski.speed = 0;
  }
  if (dx * dx + dz * dz > 160 * 160) {
    if (ski.model) ski.model.root.visible = false;
    jetSpray?.update(dt, ski, 0, false);
    return;
  }
  if (!ski.model) {
    ski.model = buildJetskiMesh({ name: 'HIGH TIDE' });
    scene.add(ski.model.root);
  }
  const { root, steeringPivot, jetNozzlePivot } = ski.model;
  root.visible = true;
  if (swimState.jet) {
    ski.turbo = !!(keys.ShiftLeft || keys.ShiftRight) && !keys.KeyS && !keys.ArrowDown;
    const throttle = Number(!!(ski.turbo || keys.KeyW || keys.ArrowUp)) - Number(!!(keys.KeyS || keys.ArrowDown));
    const input = Number(!!(keys.KeyA || keys.ArrowLeft)) - Number(!!(keys.KeyD || keys.ArrowRight));
    const h = Math.min(dt, 0.06);
    ski.steer += (input - ski.steer) * (1 - Math.exp(-8 * h));
    ski.speed += (throttle * (throttle < 0 && ski.speed > 0 ? 19 : ski.turbo ? 29 : 12)
      - ski.speed * (0.32 + 0.009 * Math.abs(ski.speed) + (throttle ? 0 : 0.42))) * h;
    ski.speed = Math.max(-5, ski.speed);
    const turn = ski.steer * Math.tanh(ski.speed * 0.32) * h * 1.65;
    ski.yaw += turn;
    player.yaw += turn;
    const sx = Math.sin(ski.yaw), sz = Math.cos(ski.yaw);
    const n = Math.max(1, Math.ceil(Math.abs(ski.speed) * h / 0.65));
    for (let i = 0; i < n; i++) {
      const step = ski.speed * h / n;
      const x = ski.x + sx * step, z = ski.z + sz * step;
      const lead = Math.sign(step) * 1.32;
      if (!skiPassable(x + sx * lead, z + sz * lead) || !skiPassable(x, z)) {
        ski.speed = 0;
        break;
      }
      ski.x = x;
      ski.z = z;
    }
    swimState.vx = ski.speed * sx;
    swimState.vz = ski.speed * sz;
    swimState.yaw = ski.yaw + Math.PI;
    swimState.oxygen = swimState.maxOxygen;
    swimState.vy = player.vy = 0;
    player.x = ski.x;
    player.z = ski.z;
  }
  // Average the waterplane over the hull, then resolve pitch and roll from
  // opposite contact points. A single bow sample cannot feel a beam sea.
  const sx = Math.sin(ski.yaw), sz = Math.cos(ski.yaw);
  const centre = getWaterHeightAt(ski.x, ski.z, elapsed) ?? 0;
  const bow = getWaterHeightAt(ski.x + sx * 1.3, ski.z + sz * 1.3, elapsed) ?? centre;
  const stern = getWaterHeightAt(ski.x - sx * 1.3, ski.z - sz * 1.3, elapsed) ?? centre;
  const right = getWaterHeightAt(ski.x + sz * .55, ski.z - sx * .55, elapsed) ?? centre;
  const left = getWaterHeightAt(ski.x - sz * .55, ski.z + sx * .55, elapsed) ?? centre;
  const wave = centre * .5 + (bow + stern + right + left) * .125;
  // Filter short chop equally for the hull, rider and camera at planing speed.
  const surface = ski.speed > 5 && ski.heave != null
    ? THREE.MathUtils.lerp(ski.heave, wave, 1 - Math.exp(-18 * dt)) : wave;
  ski.heave = surface;
  if (swimState.jet && ski.speed > 0.8) jetSpray ??= createJetSpray(scene);
  const bank = ski.steer * Math.min(1, Math.abs(ski.speed) / 12);
  root.position.set(ski.x, surface - ski.model.waterlineOffset * ski.model.carScale, ski.z);
  const response = 1 - Math.exp(-14 * dt);
  const pitch = Math.atan2(stern - bow, 2.6) - Math.min(.105, Math.abs(ski.speed) * .004);
  const roll = clamp(Math.atan2(right - left, 1.1), -.24, .24) - bank * .27;
  root.rotation.set(THREE.MathUtils.lerp(root.rotation.x, pitch, response), ski.yaw,
    THREE.MathUtils.lerp(root.rotation.z, roll, response), 'YXZ');
  steeringPivot.rotation.y = ski.steer * 0.5;
  jetNozzlePivot.rotation.y = -ski.steer * 0.32;
  jetSpray?.update(dt, ski, surface, swimState.jet);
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
  const surfaceY = waterLevel(wb, player.z) + sampleOceanWave(player.x, player.z, elapsed, wb.waveScale, stillDepth, !!wb.field);

  const totalWaterDepth = Math.max(0, surfaceY - bedY);
  let submersion = surfaceY - player.y;

  swimState.depth = totalWaterDepth;
  swimState.submersion = submersion;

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
    wakeSim?.addBurst(player.x, player.z, 1.35, 0.90, 1.35);
    spawnParticles(player.x, surfaceY + 0.08, player.z, 0xe0f2fe, 10, 3.8);
    sfx.splash({ x: player.x, y: surfaceY, z: player.z }, 0.52 + 0.48 * smoothstep(0, 12, -(player.vy || 0)));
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
    pushFeed('SURFING  |  [WASD] STEER  |  [U] DISMOUNT', 'border-l-cyan-400');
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

  const baseSpeed = riding ? (sprinting ? 17 : 12) : gameState.tigerForm ? (sprinting ? TIGER_SPRINT_SPEED : 10) : (sprinting ? 10.2 : 6.4);

  const horizPitchScale = !riding && steering3D ? Math.max(0.28, cosPitch) : 1.0;
  const currentGain = wb.isOcean ? 1 : 2.25;
  const targetVx = (flatFwdX * moveForward * horizPitchScale + rightX * moveRight) * baseSpeed + wb.currentX * currentGain;
  const targetVz = (flatFwdZ * moveForward * horizPitchScale + rightZ * moveRight) * baseSpeed + wb.currentZ * currentGain;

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
        sfx.splash({ x: player.x, y: surfaceY, z: player.z }, 0.43);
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
  const newSurfaceY = waterLevel(wb, player.z) + sampleOceanWave(player.x, player.z, elapsed, wb.waveScale, newStillDepth, !!wb.field);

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

  const strokeRate = inputLen > 0.05 ? (sprinting ? 6.8 : 4.8) : 2.2;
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
    const nose = sampleOceanWave(player.x - Math.sin(angle), player.z - Math.cos(angle), elapsed, wb.waveScale, newStillDepth, !!wb.field);
    const tilt = nose - (newSurfaceY - waterLevel(wb, player.z));
    ridingBoard.position.set(player.x, newSurfaceY + 0.035, player.z);
    ridingBoard.rotation.set(Math.max(-0.24, Math.min(0.24, tilt)), angle, -moveRight * 0.12, 'YXZ');
  }
  const submerged = (swimState.y + 1.18) < newSurfaceY - 0.04;
  if (swimState.submerged && !submerged && swimState.vy > 1.2) {
    sfx.splash({ x: player.x, y: newSurfaceY, z: player.z }, 0.4);
  }
  swimState.submerged = submerged;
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

// Kept verbatim from original water.js (currently unused by updateWater)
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
    const surfaceY = waterLevel(wb, v.z) + sampleOceanWave(v.x, v.z, elapsed, wb.waveScale, stillDepth, !!wb.field);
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
      wakeSim?.addBurst(v.x, v.z, 2.1, 0.95, 1.45);
      spawnParticles(v.x, surfaceY + 0.15, v.z, 0xe0f2fe, 16, 5.5);
      sfx.splash({ x: v.x, y: surfaceY, z: v.z });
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

function pushWakeActor(x, z, vx, vz, radius, foamPower, waveKick, kind) {
  if (activeActorCount >= WAKE_MAX_IMPULSES) return;
  const s = wakeActors[activeActorCount++];
  s.x = x;
  s.z = z;
  s.vx = vx;
  s.vz = vz;
  s.radius = radius;
  s.foamPower = foamPower;
  s.waveKick = waveKick;
  s.kind = kind;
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
    if (distSq > 180 * 180) continue;

    const wb = getWaterBodyAt(fp.x, fp.z);
    const baseY = wb ? waterLevel(wb, fp.z) : 0.20;
    const scale = wb ? wb.waveScale : 1.0;

    const depth = wb ? baseY - (wb.bedFn ? wb.bedFn(fp.x, fp.z) : wb.bedY) : 99;
    const distance = Math.sqrt(distSq + (camera.position.y - baseY) ** 2);
    const hC = sampleOceanWave(fp.x, fp.z, elapsed, scale, depth, !!wb?.field, distance);
    const hX = sampleOceanWave(fp.x + 1.2, fp.z, elapsed, scale, depth, !!wb?.field, distance);
    const hZ = sampleOceanWave(fp.x, fp.z + 1.2, elapsed, scale, depth, !!wb?.field, distance);

    fp.object.position.y = baseY + fp.baseOffset + hC;
    fp.object.rotation.z = Math.atan2(hX - hC, 1.2) * fp.pitchScale;
    fp.object.rotation.x = Math.atan2(hC - hZ, 1.2) * fp.pitchScale;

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

function collectWakeActors() {
  activeActorCount = 0;

  // Kind 2: Jet ski motorized stern wash (or gentle collar while idling)
  if (ski.model?.root?.visible) {
    const absSpd = Math.abs(ski.speed);
    if (absSpd > 0.25) {
      const vx = Math.sin(ski.yaw) * ski.speed;
      const vz = Math.cos(ski.yaw) * ski.speed;
      pushWakeActor(
        ski.x, ski.z, vx, vz, 1.35,
        clamp(0.32 + absSpd * 0.08, 0.30, 1.0),
        clamp(0.35 + absSpd * 0.08, 0.30, 1.2),
        2
      );
    } else {
      pushWakeActor(ski.x, ski.z, 0, 0, 1.25, 0.20, 0.16, 0);
    }
  }

  // Kind 1: Surfboard V-wake
  if (swimState.surfing && ridingBoard?.visible) {
    const spd = Math.hypot(swimState.vx, swimState.vz);
    pushWakeActor(
      player.x, player.z, swimState.vx, swimState.vz, 1.15,
      clamp(0.20 + spd * 0.07, 0.18, 0.88),
      clamp(0.22 + spd * 0.06, 0.18, 0.85),
      1
    );
  } else if ((swimState.active || swimState.wading) && !swimState.jet) {
    // Kind 0: Swimmer / wading collar
    const spd = Math.hypot(swimState.vx, swimState.vz);
    pushWakeActor(
      player.x, player.z, swimState.vx, swimState.vz, 0.85,
      clamp(0.28 + spd * 0.12, 0.28, 0.92),
      clamp(0.25 + spd * 0.10, 0.22, 0.82),
      0
    );
  }

  // Remaining slots: closest floating props (kind 0 collar)
  for (let w = 0; w < 4 && activeActorCount < WAKE_MAX_IMPULSES; w++) {
    const pw = _propWakeVecs[w];
    if (pw.w > 0.05) {
      pushWakeActor(pw.x, pw.y, 0, 0, Math.min(2.6, pw.z * 0.72), pw.w * 0.28, 0.14 * pw.w, 0);
    }
  }
}

export function updateWater(dt, elapsed) {
  waterElapsed = elapsed;
  const safeDt = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
  const wakeActive = swimState.active || swimState.wading;
  const speed = Math.hypot(swimState.vx, swimState.vz);
  const targetWake = wakeActive ? Math.min(1.0, 0.42 + speed * 0.14) : 0.0;
  _playerWakeVec.x = player.x;
  _playerWakeVec.y = player.z;
  _playerWakeVec.z += (targetWake - _playerWakeVec.z) * Math.min(1, safeDt * 6.0);
  _playerWakeVec.w = speed;

  updateFloatingProps(elapsed);
  updateJetWake(safeDt, camera);

  const camX = camera.position.x;
  const camZ = camera.position.z;

  advanceJet(safeDt, elapsed);
  if (!swimState.jet) updatePlayerSwimming(safeDt, elapsed);
  updateSwimBubbles(safeDt);

  collectWakeActors();
  updateAlligator(elapsed, camera.position, worldRoot, pushWakeActor, _propWakeVecs);
  pendingWakeDt = Math.min(0.1, pendingWakeDt + safeDt);
  lastFocusX = camX;
  lastFocusZ = camZ;
  const curBody = getWaterBodyAt(camX, camZ);
  lastFlowX = curBody ? curBody.currentX : 0;
  lastFlowZ = curBody ? curBody.currentZ : 0;
}

// Right-handed mirrored reflection camera (det = +1, zero winding flip)
function setupReflectionCamera(mainCam, rCam, planeY) {
  mainCam.updateMatrixWorld();
  mainCam.getWorldPosition(_camPos);
  mainCam.getWorldDirection(_camForward);
  _camUp.set(0, 1, 0).applyQuaternion(mainCam.quaternion).normalize();

  rCam.fov = mainCam.fov;
  rCam.coordinateSystem = mainCam.coordinateSystem;
  rCam.aspect = mainCam.aspect;
  rCam.near = mainCam.near;
  rCam.far = mainCam.far;

  rCam.position.set(_camPos.x, 2.0 * planeY - _camPos.y, _camPos.z);
  _camForward.y = -_camForward.y;
  _reflTarget.copy(rCam.position).add(_camForward);

  rCam.up.set(-_camUp.x, _camUp.y, -_camUp.z).normalize();
  rCam.lookAt(_reflTarget);
  rCam.updateMatrixWorld();
  rCam.projectionMatrix.copy(mainCam.projectionMatrix);
  rCam.projectionMatrixInverse.copy(mainCam.projectionMatrixInverse);
}

// Eric Lengyel oblique near-plane clip on reflCam.projectionMatrix (zero shader recompile)
function applyObliqueNearClip(rCam, planeY, clipBias = 0.03) {
  _planeNormal.set(0, 1, 0);
  _plane.set(_planeNormal, -(planeY - clipBias));
  _plane.applyMatrix4(rCam.matrixWorldInverse);

  _clipVec.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
  const e = rCam.projectionMatrix.elements;

  _qCorner.set(
    (Math.sign(_clipVec.x) + e[8]) / e[0],
    (Math.sign(_clipVec.y) + e[9]) / e[5],
    -1.0,
    (1.0 + e[10]) / e[14]
  );

  const dot = _clipVec.dot(_qCorner);
  if (!Number.isFinite(dot) || dot <= 1e-4) return false;

  // WebGPU clips at z = 0, WebGL at z = -w.
  const zeroToOne = rCam.coordinateSystem === THREE.WebGPUCoordinateSystem;
  _cVec.copy(_clipVec).multiplyScalar((zeroToOne ? 1.0 : 2.0) / dot);
  e[2] = _cVec.x;
  e[6] = _cVec.y;
  e[10] = _cVec.z + (zeroToOne ? 0.0 : 1.0);
  e[14] = _cVec.w;
  rCam.projectionMatrixInverse.copy(rCam.projectionMatrix).invert();
  return true;
}

function findNearestVisibleBody(activeCam) {
  if (!activeCam || waterBodies.length === 0) return null;
  activeCam.updateMatrixWorld();
  _projScreen.multiplyMatrices(activeCam.projectionMatrix, activeCam.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_projScreen, activeCam.coordinateSystem);

  let nearest = null;
  let nearestDistSq = Infinity;
  const rangeSq = (getCurrentEffectiveRD()*1.03+2)**2;
  for (let i = 0; i < waterBodies.length; i++) {
    const wb = waterBodies[i];
    if (!wb.mesh?.visible && !wb.nearMesh?.visible) continue;
    if (wb.worldBox) {
      _boxTmp.copy(wb.worldBox);
    } else if (
      Number.isFinite(wb.minX) && Number.isFinite(wb.maxX) &&
      Number.isFinite(wb.minZ) && Number.isFinite(wb.maxZ) &&
      Number.isFinite(wb.surfaceY)
    ) {
      _boxTmp.min.set(wb.minX, wb.surfaceY - 4.0, wb.minZ);
      _boxTmp.max.set(wb.maxX, wb.surfaceY + 4.0, wb.maxZ);
    } else {
      continue;
    }
    if (_frustum.intersectsBox(_boxTmp)) {
      const cx = clamp(activeCam.position.x, wb.minX, wb.maxX);
      const cz = clamp(activeCam.position.z, wb.minZ, wb.maxZ);
      const dx = activeCam.position.x - cx;
      const dz = activeCam.position.z - cz;
      if (dx*dx+dz*dz > rangeSq) continue;
      const dy = activeCam.position.y - wb.surfaceY;
      const dSq = dx * dx + dy * dy + dz * dz + (wb.shoreDistance || 0) ** 2;
      if (dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearest = wb;
      }
    }
  }
  return nearest;
}

let planarWeight = 0, refrAge = 0;
const refrFrom = new THREE.Vector3(), refrRotation = new THREE.Quaternion();
function bindLiveCameraAndShadowUniforms(renderer, activeCam) {
  renderer.getDrawingBufferSize(_drawSize);
  _invProj.copy(activeCam.projectionMatrixInverse);
  _invView.copy(activeCam.matrixWorld);

  const shadowMap = sunLight?.shadow?.map || null;
  const scalarDepthTex = shadowMap?.depthTexture || null;
  const useShadow = Boolean(renderer.shadowMap?.enabled && scalarDepthTex && sunLight.shadow.matrix);
  const mapW = sunLight?.shadow?.mapSize?.x || 2048;

  const rRT = refrValid ? refractionRT : null;
  const rfRT = reflValid ? reflectionRT : null;

  for (let i = 0; i < waterShaderUniforms.length; i++) {
    const u = waterShaderUniforms[i];
    u.uResolution.value.set(Math.max(1, _drawSize.x), Math.max(1, _drawSize.y));
    u.uCameraNear.value = activeCam.near;
    u.uCameraFar.value = activeCam.far;
    u.uInvProj.value.copy(_invProj);
    u.uInvView.value.copy(_invView);

    u.uPlanarWeight.value = planarWeight;
    u.uUseRefraction.value = rRT ? 1.0 : 0.0;
    u.uRefractionTex.value = rRT ? rRT.texture : dummyBlack;
    u.uRefractionDepth.value = rRT?.depthTexture ? rRT.depthTexture : dummyDepth;

    u.uUseReflection.value = rfRT ? 1.0 : 0.0;
    u.uUseReflDepth.value = (rfRT && rtHasReflDepth && rfRT.depthTexture) ? 1.0 : 0.0;
    u.uReflectionTex.value = rfRT ? rfRT.texture : dummyBlack;
    u.uReflectionDepth.value = rfRT?.depthTexture ? rfRT.depthTexture : dummyDepth;
    u.uReflVP.value.copy(reflVP);
    u.uReflInvVP.value.copy(reflInvVP);
    u.uReflPlaneY.value = reflPlaneY;

    u.uUseShadowMap.value = useShadow ? 1.0 : 0.0;
    u.uShadowMap.value = useShadow ? scalarDepthTex : GPU ? dummyDepth : dummyWhite;
    u.uShadowTexel.value = 1.0 / mapW;
    if (useShadow) {
      u.uShadowMatrix.value.copy(sunLight.shadow.matrix);
    }
  }
}

// Primary pre-pass hook called from main.js animate() right after beginWorldView(...)
export function renderWaterPrePasses(
  renderer = engineRenderer,
  activeScene = scene,
  activeCam = camera,
  { waterLayerOnly = false, allowReflection = true, beginWorldView = null, endWorldView = null, shadowLight = null } = {}
) {
  if (disposed || !renderer || !activeScene || !activeCam) return false;

  const cfg = activeTierConfig();
  if (cfg.quality <= 0) {
    refrValid = false;
    reflValid = false;
    syncMaterialStaticUniforms();
    bindLiveCameraAndShadowUniforms(renderer, activeCam);
    return false;
  }

  // Frustum gate: skip FFT, wake sim, refraction, and reflection when no water is visible
  const nearestBody = findNearestVisibleBody(activeCam);
  if (!nearestBody) {
    refrValid = false;
    reflValid = false;
    planarWeight = 0;
    bindLiveCameraAndShadowUniforms(renderer, activeCam);
    return false;
  }

  ensureSubmodules(renderer);
  // Only local reflections need a scene capture. The same spectral surface,
  // foam and sky run continuously, with a smooth overlap out to the horizon.
  const pos = activeCam.position;
  const distance = Math.hypot(nearestBody.shoreDistance ?? Math.hypot(
    Math.max(0, nearestBody.minX-pos.x, pos.x-nearestBody.maxX),
    Math.max(0, nearestBody.minZ-pos.z, pos.z-nearestBody.maxZ)), pos.y-nearestBody.surfaceY);
  planarWeight = 1 - smoothstep(32, 90, distance);
  // Scene re-renders for reflections are costly and unreadable at jet speed.
  const now = performance.now(), span = Math.max(1, now - lastCamTime) / 1000;
  const camSpeed = lastCamPos.distanceTo(pos) / span;
  lastCamPos.copy(pos);
  lastCamTime = now;
  smoothCamSpeed += (Math.min(camSpeed, 300) - smoothCamSpeed) * Math.min(1, span * 4);
  planarWeight *= 1 - smoothstep(30, 55, smoothCamSpeed);
  // The shader fades the bed out at 95m and the planar mirror at 130m.
  // Keep the spectral surface running for distant water. A second visible
  // body may share these captures even when the ocean itself is behind us.
  if (planarWeight > 0 && nearestBody.field &&
      !nearestBody.field.visibleNear(_frustum, pos.x, pos.z, 130)) {
    const otherWater = waterBodies.some(body => body !== nearestBody &&
      (body.mesh?.visible || body.nearMesh?.visible) && body.worldBox &&
      body.worldBox.distanceToPoint(pos) <= 135 && _frustum.intersectsBox(body.worldBox));
    if (!otherWater) planarWeight = 0;
  }
  const rtsReady = planarWeight > 0 && !waterLayerOnly && !underwaterActive && ensurePrePassRTs(renderer);

  if (spectrum?.isFFT) {
    // Above the geometric band and capillary detail, only the mip-filtered
    // gradient field remains. Keep its phase tied to absolute simulation time.
    spectrum.update(renderer, waterElapsed, { windBlend, distant: distance > 300 });
  }
  if (wakeSim?.isActive && pendingWakeDt > 0) {
    wakeSim.update(renderer, pendingWakeDt, lastFocusX, lastFocusZ, {
      actors: wakeActors,
      actorCount: activeActorCount,
      flowX: lastFlowX,
      flowZ: lastFlowZ
    });
    pendingWakeDt = 0;
  }

  syncMaterialStaticUniforms();

  if (!rtsReady || waterLayerOnly || underwaterActive) {
    refrValid = false;
    reflValid = false;
    bindLiveCameraAndShadowUniforms(renderer, activeCam);
    return true;
  }

  const prevRT = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevShadowNeedsUpdate = renderer.shadowMap.needsUpdate;
  const prevSkyVis = skyGroup ? skyGroup.visible : true;
  if (skyGroup) _savedSkyPos.copy(skyGroup.position);
  const bwv = beginWorldView || hooks.beginWorldView || null;
  const ewv = endWorldView || hooks.endWorldView || null;

  _savedBodyVis.length = waterBodies.length;
  _savedNearVis.length = waterBodies.length;
  for (let i = 0; i < waterBodies.length; i++) {
    const wb = waterBodies[i];
    if (!wb.mesh) continue; // River physics segments have no render mesh.
    _savedBodyVis[i] = wb.mesh.visible;
    _savedNearVis[i] = wb.nearMesh ? wb.nearMesh.visible : false;
    wb.mesh.visible = false;
    if (wb.nearMesh) wb.nearMesh.visible = false;
  }

  const reuseBed = refrValid && refrAge < 3 &&
    refrFrom.distanceToSquared(activeCam.position) < .0004 &&
    Math.abs(refrRotation.dot(activeCam.quaternion)) > .999999;
  refrValid = false;
  // The shader reprojects world positions using the cached mirror VP.
  // Refresh sooner on camera cuts, water-level changes and rapid rotation.
  const reuseMirror = reflValid && allowReflection && reflectionRT &&
    nearestBody.surfaceY === reflPlaneY && activeCam.position.y > reflPlaneY + 0.08 &&
    reflectionAge < (refrAge === 3 ? 4 : 3) && reflectedFrom.distanceToSquared(activeCam.position) < 1 &&
    Math.abs(reflectedRotation.dot(activeCam.quaternion)) > 0.999;
  reflValid = Boolean(reuseMirror);
  let restoreMainView = false;

  try {
    // 1. Half-res Refraction + Depth pass FIRST (lets Three.js refresh sun shadow map once)
    renderer.autoClear = true;
    if (reuseBed) {
      refrAge++;
    } else {
      renderer.setRenderTarget(refractionRT);
      withRefractionCull(nearestBody.surfaceY, () => renderer.render(activeScene, activeCam));
      refrFrom.copy(activeCam.position);
      refrRotation.copy(activeCam.quaternion);
      refrAge = 0;
    }
    refrValid = true;

    // 2. Half-res Oblique Planar Reflection pass SECOND (shadow map frozen)
    const planeY = nearestBody.surfaceY;
    const canReflect =
      allowReflection &&
      cfg.allowRefl &&
      reflectionRT &&
      activeCam.position.y > planeY + 0.08;

    if (reuseMirror) {
      reflectionAge++;
    } else if (canReflect) {
      renderer.shadowMap.needsUpdate = false;
      reflPlaneY = planeY;
      setupReflectionCamera(activeCam, reflCam, planeY);

      const canRecull = typeof bwv === 'function' && typeof ewv === 'function' && Boolean(worldRoot);
      if (canRecull) {
        ewv(worldRoot);
        restoreMainView = true;
        bwv(worldRoot, reflCam, null);
        for (let i = 0; i < waterBodies.length; i++) {
          const wb = waterBodies[i];
          if (!wb.mesh) continue;
          wb.mesh.visible = false;
          if (wb.nearMesh) wb.nearMesh.visible = false;
        }
      }

      try {
        renderer.setRenderTarget(reflectionRT);
        renderer.autoClear = true;
        renderer.clear(true, true, false);

      // Draw un-clipped skyGroup first (centered at reflCam), supporting either scene or worldRoot parenting
      if (skyGroup && prevSkyVis) {
        skyGroup.position.copy(reflCam.position);
        skyGroup.updateMatrixWorld();
        skyGroup.visible = true;

        // This group contains only the unlit sky, sun and clouds. Rendering
        // the entire scene here also updated all hidden world transforms.
        renderer.render(skyGroup, reflCam);
        renderer.clearDepth();
      }

      if (skyGroup) skyGroup.visible = false;
      if (applyObliqueNearClip(reflCam, planeY, 0.03)) {
        renderer.autoClear = false;
        renderer.render(activeScene, reflCam);

        _matWorldTmp.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse);
        reflVP.copy(_matWorldTmp);
        reflInvVP.copy(_matWorldTmp).invert();
        reflectedFrom.copy(activeCam.position);
        reflectedRotation.copy(activeCam.quaternion);
        reflectionAge = 0;
        reflValid = true;
      }

      } finally {
        if (canRecull) {
          ewv(worldRoot);
        }
      }
    }
  } finally {
    if (skyGroup) {
      skyGroup.position.copy(_savedSkyPos);
      skyGroup.visible = prevSkyVis;
      skyGroup.updateMatrixWorld();
    }
    for (let i = 0; i < waterBodies.length; i++) {
      const wb = waterBodies[i];
      if (!wb.mesh) continue;
      wb.mesh.visible = _savedBodyVis[i];
      if (wb.nearMesh) wb.nearMesh.visible = _savedNearVis[i];
    }
    // Rebuild the main draw list only after restoring water visibility.
    if (restoreMainView) bwv(worldRoot, activeCam, shadowLight);
    renderer.shadowMap.needsUpdate = prevShadowNeedsUpdate && (reuseBed || !refrValid);
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevRT);
  }

  bindLiveCameraAndShadowUniforms(renderer, activeCam);
  return true;
}

// Exercise the native pipeline with the actual depth and wave textures. The
// water shader supplies its own lighting, so the final draw needs only the
// sea mesh. Only the high tier needs the city's reflected and refracted views.
export function primeWaterView(renderer, activeScene, activeCam, beginWorldView, endWorldView) {
  const ocean = waterBodies.find(body => body.field);
  if (!ocean) return;
  if (activeTierConfig().rtScale > 0) {
    beginWorldView(worldRoot, activeCam, null);
    try {
      renderWaterPrePasses(renderer, activeScene, activeCam, {beginWorldView, endWorldView});
    } finally {
      endWorldView(worldRoot);
    }
  } else {
    renderWaterPrePasses(renderer, activeScene, activeCam, {waterLayerOnly:true});
  }
  renderer.render(ocean.mesh, activeCam);
  // Ponds and rice paddies have a separate depth attribute and shader.
  // Warm it with live textures before the first fast crossing of the coast.
  const pond = waterBodies.find(body => !body.field && body._baseUniforms);
  if (pond) {
    const sample = new THREE.Mesh(pond.mesh.geometry, pond.mesh.material);
    sample.frustumCulled = false;
    sample.position.copy(pond.mesh.position);
    renderer.render(sample, activeCam);
  }
}

export async function warmupWater(renderer = engineRenderer, activeCam = camera, activeScene = scene) {
  if (disposed || !renderer) return;
  ensureSubmodules(renderer);
  ensurePrePassRTs(renderer);

  if (spectrum?.isFFT) {
    spectrum.warmup(renderer);
  }
  await atlases.ready;
  if (disposed) return;

  if (wakeSim?.isActive) {
    wakeSim.warmup(renderer);
  }
  syncMaterialStaticUniforms();

  for (const wb of waterBodies) if (wb.field) renderer.initTexture(wb.field.texture);
  // On WebGPU the opening view and primeWaterView already draw this mesh.
  // Avoid walking the full scene for lights and waiting on a duplicate compile.
  if (GPU) return;
  if (activeScene && activeCam && waterBodies.length > 0) {
    const sampleMesh = waterBodies.find(body => body._baseUniforms)?.mesh;
    if (!sampleMesh) return;
    if (typeof renderer.compileAsync === 'function') {
      try {
        await renderer.compileAsync(sampleMesh, activeCam, activeScene);
      } catch {
        renderer.compile(sampleMesh, activeCam);
      }
    } else {
      renderer.compile(sampleMesh, activeCam);
    }
  }
}

export function resetWaterSystem() {
  nextShoreScan = 0;
  sfx.underwater = false;
  for (const source of waterSources) sfx.loopAt(source.key, 'water', source, 0);
  sfx.loopAt('wake', 'swim', wakeSound, 0);
  resetAlligator();
  jetFrame = -1;
  ski.heave = null;
  ski.turbo = false;
  shafts?.dispose();
  shafts = null;
  resetWetLens();
  jetSpray?.dispose();
  jetSpray = null;
  swimState.jet = false;
  if (ski.model) ski.model.root.visible = false;
  Object.assign(ski, { x: 105, z: 163.8, yaw: 0, speed: 0, steer: 0 });
  gameState.boardReady = false;
  stopSurfing();

  for (let i = 0; i < waterBodies.length; i++) {
    const wb = waterBodies[i];
    wb.field?.texture.dispose();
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
  exitSwimmingState();
  swimState.oxygen = swimState.maxOxygen;
  pendingWakeDt = 0;
  activeActorCount = 0;
  _playerWakeVec.set(0, 0, 0, 0);
  for (let w = 0; w < 4; w++) {
    _propWakeVecs[w].set(0, 0, 1, 0);
    _propWakeDists[w] = 1e9;
  }

  wakeSim?.clear(engineRenderer);

  if (underwaterActive) {
    underwaterActive = false;
    setUnderwaterFogState(false);
  }
}

export function disposeWaterSystem() {
  if (disposed) return;
  disposed = true;
  if (unsubTier) {
    unsubTier();
    unsubTier = null;
  }
  resetWaterSystem();
  disposePrePassRTs();

  spectrum?.dispose();
  atlases?.dispose();
  wakeSim?.dispose();
  spectrum = null;
  atlases = null;
  wakeSim = null;

  dummyBlack?.dispose();
  dummyWhite?.dispose();
  dummyDepth?.dispose();
  dummyBlack = null;
  dummyWhite = null;
  dummyDepth = null;
}

Object.assign(hooks, {
  updateWater,
  resetWaterSystem,
  getWaterHeightAt,
  getWaterDepthAt,
  isSwimming,
  swimState,
  setWaterQuality,
  syncWaterAtmosphere
});
