import * as THREE from 'three';
import * as Physics from './physics.js';
import PLAN from './worldPlan.js';
import { AIRFIELD, AO, addWorldBox, aura, collidesHorizontally, computeSupportFloor, flashEdge, gameState, hillsH, hooks, inputState, keys, meteorDrop, npcs, player, pushFeed, terrainH, worldBoxes } from './state.js';

function getRapierCtx() {
  const R = Physics.RAPIER || globalThis.RAPIER;
  const world = Physics.world || (typeof Physics.getWorld === 'function' ? Physics.getWorld() : null);
  return (R && world) ? { R, world } : null;
}

function getAircraftColliders() {
  const cols = [];
  for (const ac of aircraftFleet) {
    if (ac && ac._rapierCol) cols.push(ac._rapierCol);
  }
  return cols;
}

function syncAircraftRapierBody(ac, pos, q, alive) {
  if (!ac) return;
  const ctx = getRapierCtx();
  if (!ctx) return;
  const { R, world } = ctx;

  if (!alive) {
    removeAircraftRapierBody(ac);
    return;
  }

  const sp = ac.specs;
  const rot = { x: q.x, y: q.y, z: q.z, w: q.w };
  if (!ac._rapierRb) {
    const rb = world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(rot)
    );
    const col = world.createCollider(
      R.ColliderDesc.cuboid(sp.halfSpan * 0.72, sp.halfHeight, sp.halfLength * 0.85)
        .setFriction(0.5)
        .setRestitution(0.05),
      rb
    );
    ac._rapierRb = rb;
    ac._rapierCol = col;
  } else if (typeof ac._rapierRb.setNextKinematicTranslation === 'function') {
    ac._rapierRb.setNextKinematicTranslation({ x: pos.x, y: pos.y, z: pos.z });
    ac._rapierRb.setNextKinematicRotation(rot);
  } else {
    ac._rapierRb.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    ac._rapierRb.setRotation(rot, true);
  }
}

function removeAircraftRapierBody(ac) {
  if (!ac || !ac._rapierRb) return;
  const ctx = getRapierCtx();
  if (ctx) {
    try { ctx.world.removeRigidBody(ac._rapierRb); } catch (_) {}
  }
  ac._rapierRb = null;
  ac._rapierCol = null;
}
import { camera, canvas, fxFlashLight, scene, worldRoot } from './engine.js';
import { sfx } from './audio.js';
import { spawnParticles } from './items.js';
import { createNeonSign } from './world.js';
import { damageNpc, hurtCop } from './npcs.js';
import { enhancePerFrame, fpRoot, stepSimulation } from './player.js';
import { timeUniforms } from './timeCycle.js';

export { AIRFIELD };
const GEAR = 1.6, STALL = 0, ROTATE = 28, MAX_SPEED = 210, AFTERBURNER_SPEED = 315;
const BOEING_GEAR = 2.6;
const LAX_AIRPORT = { x: 336, z: 465, yaw: 0, minX: 180, maxX: 468, minZ: 435, maxZ: 695 };
const AIRSPACE = { minX: -900, maxX: 2900, minZ: -1100, maxZ: 1480, centerX: 1000, centerZ: 200, ceiling: 1100 };
const Z_FORWARD = new THREE.Vector3(0, 0, 1), X_LEFT = new THREE.Vector3(1, 0, 0), Y_UP = new THREE.Vector3(0, 1, 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const AIRCRAFT_SPECS = {
  jet: {
    id: 'jet',
    name: 'STRIKE JET',
    gearHeight: GEAR,
    stallSpeed: STALL,
    rotateSpeed: ROTATE,
    maxSpeed: MAX_SPEED,
    afterburnerSpeed: AFTERBURNER_SPEED,
    absMaxSpeed: 390,
    accelRate: 54,
    abAccelRate: 87,
    stallPitchDrop: 0,
    stallSinkRate: 0,
    pitchAuthority: 1.1,
    rollAuthority: 1.85,
    yawAuthority: 0.8,
    camDist: 15,
    camHeight: 5.0,
    cockpitOffset: [0, 1.1, 2.8],
    halfSpan: 2.5,
    halfLength: 7,
    halfHeight: 1.3,
    boardRadius: 7,
    hasWeapons: true,
    canStall: false,
    boostLabel: 'AB'
  },
  boeing: {
    id: 'boeing',
    name: 'BOEING AIRLINER',
    gearHeight: BOEING_GEAR,
    stallSpeed: 11,
    rotateSpeed: 22,
    maxSpeed: 92,
    afterburnerSpeed: 122,
    absMaxSpeed: 145,
    accelRate: 24,
    abAccelRate: 36,
    stallPitchDrop: 0.14,
    stallSinkRate: 4.2,
    pitchAuthority: 0.85,
    rollAuthority: 1.3,
    yawAuthority: 0.65,
    camDist: 25,
    camHeight: 7.5,
    cockpitOffset: [0, 2.05, 9.6],
    halfSpan: 5.2,
    halfLength: 16,
    halfHeight: 2.2,
    boardRadius: 10.5,
    hasWeapons: false,
    canStall: true,
    boostLabel: 'TOGA'
  }
};

const _vForward = new THREE.Vector3();
const _vLeft = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vCamPos = new THREE.Vector3();
const _vPassengerPos = new THREE.Vector3();
const _vCamFwd = new THREE.Vector3();
const _vCamUp = new THREE.Vector3();
const _vCamOffset = new THREE.Vector3();
const _vHudFwd = new THREE.Vector3();
const _vMapFwd = new THREE.Vector3();
const _vBombMove = new THREE.Vector3();
const _vBombDir = new THREE.Vector3();
const _vBombImpact = new THREE.Vector3();
const _vOrigin = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vStart = new THREE.Vector3();
const _vEnd = new THREE.Vector3();
const _vHitPos = new THREE.Vector3();
const _vCrashOffset = new THREE.Vector3();
const _q0 = new THREE.Quaternion();
const _e0 = new THREE.Euler();

let initialized = false;
let bunker = null;
let jet = null;
let boeing = null;
let activeAircraft = null;
const aircraftFleet = [];
let flameTextures = [];
let flameAspect = 2.05;
let lastFlameSwap = -1;
let chute = null;
let chuteActive = false;
let jetPassenger = false;
let passengerFlight = null;
let netSyncTimer = 0;
let previousAhHint = null;
let nvOn = false;
const nukeWaves = [];
// GOLD_JET_EASTER_EGG_V3
let flameTexturesBlue = [];
let goldJetActive = false;
let goldJetPressCount = 0;
let goldJetLastPressMs = 0;
const GOLD_JET_PRESSES = 2; // Set to 4 if you want four P presses (p-p-p-p)
const GOLD_JET_WINDOW_MS = 650;
let goldEnvMap = null;
let solidWhiteTex = null;
let goldFlash = null;

const NUKE_WAVE_POOL_SIZE = 3;
const nukeWavePool = [];
let nukeWaveCursor = 0;
let nukeFlashEl = null;
let nukeFlashOpacity = 0;
let nukeFlashTime = 0;
let nukeFlashLife = 2.2;
let nukeLightToken = -1;
let nukeLightPeak = 2800;
let nukeShakePower = 0;
let nukeShakeTime = 0;
let nukeShakeLife = 0;
let nukeShakeActive = false;

const missiles = [];
const MAX_MISSILES = 24;
let missileCooldown = 0;
let missileSide = 1;
let sharedMissileBodyGeo = null;
let sharedMissileConeGeo = null;
let sharedMissileExhaustGeo = null;
let sharedMissileBodyMat = null;
let sharedMissileConeMat = null;
let sharedMissileExhaustMat = null;
const _vMissileMove = new THREE.Vector3();
const _vMissileImpact = new THREE.Vector3();
const _vMissileOffset = new THREE.Vector3();
const _vLookTarget = new THREE.Vector3();

const SMOKE_POOL_SIZE = 96;
let smokeMesh = null;
let smokeCursor = 0;
let smokeActiveCount = 0;
let smokeEmitTimer = 0;
let smokeNozzleSide = 1;
const smokePx = new Float32Array(SMOKE_POOL_SIZE);
const smokePy = new Float32Array(SMOKE_POOL_SIZE);
const smokePz = new Float32Array(SMOKE_POOL_SIZE);
const smokeVx = new Float32Array(SMOKE_POOL_SIZE);
const smokeVy = new Float32Array(SMOKE_POOL_SIZE);
const smokeVz = new Float32Array(SMOKE_POOL_SIZE);
const smokeAge = new Float32Array(SMOKE_POOL_SIZE);
const smokeLife = new Float32Array(SMOKE_POOL_SIZE);
const smokeSize = new Float32Array(SMOKE_POOL_SIZE);
const smokeRx = new Float32Array(SMOKE_POOL_SIZE);
const smokeRy = new Float32Array(SMOKE_POOL_SIZE);
const smokeSpin = new Float32Array(SMOKE_POOL_SIZE);
const _smokeM4 = new THREE.Matrix4();
const _smokePos = new THREE.Vector3();
const _smokeScale = new THREE.Vector3();
const _smokeQuat = new THREE.Quaternion();
const _smokeEuler = new THREE.Euler();
const _smokeOffset = new THREE.Vector3();
const _smokeZero = new THREE.Matrix4().makeScale(0, 0, 0);

const hudEls = {};
const hudCache = {
  spd: '', alt: '', agl: '', hdg: '',
  thr: '', ab: -1, abText: '', hull: '', nuke: '', nukeVis: true,
  warn: '', warnOp: -1, help: false
};

let sharedExplosionGeo = null;
let sharedDebrisGeo = null;
let sharedFlameGeo = null;
let sharedBombBodyGeo = null;
let sharedBombConeGeo = null;
let sharedBombMat = null;
let debrisMats = null;

const TRACER_POOL_SIZE = 10;
const tracerPool = [];
let tracerCursor = 0;
let tracerMat = null;

const activeTimeouts = new Set();
const windowListeners = [];

function scheduleTimeout(fn, ms) {
  const id = setTimeout(() => {
    activeTimeouts.delete(id);
    fn();
  }, ms);
  activeTimeouts.add(id);
  return id;
}

function clearAllScheduledTimeouts() {
  for (const id of activeTimeouts) clearTimeout(id);
  activeTimeouts.clear();
}

function bindWindowEvent(type, handler, options) {
  window.addEventListener(type, handler, options);
  windowListeners.push({ type, handler, options });
}

const textureLoader = new THREE.TextureLoader();
let metalScratchTex = null;

function getMetalScratchTex() {
  if (!metalScratchTex) {
    metalScratchTex = textureLoader.load('assets/textures/metal.png');
    metalScratchTex.wrapS = THREE.RepeatWrapping;
    metalScratchTex.wrapT = THREE.RepeatWrapping;
    metalScratchTex.repeat.set(4, 4);
  }
  return metalScratchTex;
}

let jetShootBuffer = null;
let jetShootAudioRaw = null;
let isDecodingJetShoot = false;
const fallbackShootPool = [];
let fallbackShootIdx = 0;

function ensureFallbackShootPool() {
  if (fallbackShootPool.length || typeof window === 'undefined') return;
  for (let i = 0; i < 4; i++) {
    const a = new Audio('assets/audio/jetshoot.mp3');
    a.preload = 'auto';
    fallbackShootPool.push(a);
  }
}

function loadJetShootSFX() {
  if (typeof window === 'undefined' || jetShootBuffer || jetShootAudioRaw) return;
  fetch('assets/audio/jetshoot.mp3')
    .then(res => res.arrayBuffer())
    .then(arrayBuf => {
      jetShootAudioRaw = arrayBuf;
      if (sfx.ctx && sfx.ctx.state !== 'closed' && !isDecodingJetShoot) {
        isDecodingJetShoot = true;
        return sfx.ctx.decodeAudioData(arrayBuf.slice(0));
      }
      return null;
    })
    .then(buf => {
      if (buf) jetShootBuffer = buf;
    })
    .catch(() => {})
    .finally(() => { isDecodingJetShoot = false; });
}
loadJetShootSFX();

function playJetShootSound() {
  if (!sfx.enabled) return;
  const pitchShift = 0.93 + Math.random() * 0.14;

  if (sfx.ctx && !jetShootBuffer && jetShootAudioRaw && !isDecodingJetShoot) {
    isDecodingJetShoot = true;
    sfx.ctx.decodeAudioData(jetShootAudioRaw.slice(0))
      .then(buf => { jetShootBuffer = buf; })
      .catch(() => {})
      .finally(() => { isDecodingJetShoot = false; });
  }

  if (sfx.ctx && jetShootBuffer) {
    try {
      const src = sfx.ctx.createBufferSource();
      src.buffer = jetShootBuffer;
      src.playbackRate.value = pitchShift;
      const gain = sfx.ctx.createGain();
      gain.gain.value = 0.35;
      src.connect(gain);
      gain.connect(sfx.ctx.destination);
      src.onended = () => {
        try { src.disconnect(); } catch (_) {}
        try { gain.disconnect(); } catch (_) {}
      };
      src.start(0);
      return;
    } catch (_) {}
  }

  ensureFallbackShootPool();
  if (fallbackShootPool.length) {
    try {
      const audio = fallbackShootPool[fallbackShootIdx];
      fallbackShootIdx = (fallbackShootIdx + 1) % fallbackShootPool.length;
      audio.currentTime = 0;
      audio.playbackRate = pitchShift;
      audio.volume = 0.35;
      audio.play().catch(() => {});
      return;
    } catch (_) {}
  }

  sfx.tone(170 + Math.random() * 50, 70, 0.07, 'square', 0.045);
}

const jetState = {
  type: 'jet',
  specs: AIRCRAFT_SPECS.jet,
  flying: false, pos: new THREE.Vector3(-384, AIRFIELD.y + GEAR, AIRFIELD.rz),
  q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)),
  speed: 0, throttle: 0, afterburner: false, sink: 0, ground: true, gp: 0,
  hull: 100, nukes: 4, sx: 0, sy: 0, pitchRate: 0, rollRate: 0, yawRate: 0,
  inverted: false, cameraMode: 0, cameraQ: new THREE.Quaternion(), gunTimer: 0,
  nukeCooldown: 0, muzzle: 0, help: 0, dead: 0, warningTimer: 0, tipShown: false,
  warning: '', agl: 0, verticalSpeed: 0, au: null,
  crashCamTimer: 0, crashPos: new THREE.Vector3()
};
const keysJet = {};
const bombs = [];
const effects = [];
const debris = [];
const beaconMeshes = [];

const isUiBlocked = () => !!(gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen);

function clearJetKeys() {
  for (const k in keysJet) keysJet[k] = false;
}

function isWaterSurface(x, z) {
  if (x <= AIRFIELD.rx1 && x >= -412 && z >= -128 && z <= -84) return false;
  if (x >= 180 && x <= 468 && z >= 435 && z <= 695) return false;
  if (z > 208 && z < 380 && x >= -260 && x <= 500) return true;
  const th = terrainH(x, z);
  return Number.isFinite(th) && th <= 0.05;
}

function groundHeight(x, z, refY = null) {
  if (x <= AIRFIELD.rx1 && x >= -412 && z >= -128 && z <= -84) {
    const edge = Math.min(x + 412, z + 128, -84 - z);
    if (edge > 8) return AIRFIELD.y;
    const t = Math.max(0, edge) / 8;
    return AIRFIELD.y * t + hillsH(x, z) * (1 - t);
  }
  if (x >= 180 && x <= 468 && z >= 435 && z <= 695) return 0.24; // LAX apron

  const th = terrainH(x, z);
  const baseGround = Number.isFinite(th) ? Math.max(0.1, th) : 0.1;

  if (typeof Physics.raycastGround === 'function') {
    const probeStart = Number.isFinite(refY) ? Math.max(refY + 2.0, baseGround + 2.0) : (baseGround + 6.0);
    const maxDist = Math.max(8.0, probeStart - baseGround + 2.0);
    const excludeCol = activeAircraft && activeAircraft._rapierCol ? activeAircraft._rapierCol : null;
    const hit = Physics.raycastGround(x, probeStart, z, maxDist, excludeCol);
    if (hit && hit.normal && hit.normal.y > 0.45 && Number.isFinite(hit.distance)) {
      const hitY = probeStart - hit.distance;
      if (hitY >= baseGround - 0.15) return hitY;
    }
  }
  return baseGround;
}

function material(color, options = {}) {
  return new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.85 }, options));
}

function basic(color, options = {}) {
  return new THREE.MeshBasicMaterial(Object.assign({ color }, options));
}

function box(parent, mat, x, y, z, w, h, d) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addInstancedBoxes(parent, mat, items) {
  if (!items.length) return null;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  inst.frustumCulled = false;
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (let i = 0; i < items.length; i++) {
    const [x, y, z, w, h, d] = items[i];
    pos.set(x, y, z);
    scale.set(w, h, d);
    m.compose(pos, q, scale);
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  parent.add(inst);
  return inst;
}

function solid(x0, x1, y0, y1, z0, z1) {
  return addWorldBox(x0, x1, y0, y1, z0, z1, 'solid', false);
}

function getSolidWhiteTex() {
  if (!solidWhiteTex) {
    solidWhiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    solidWhiteTex.needsUpdate = true;
  }
  return solidWhiteTex;
}

function makeEnvFace(topHex, midHex, botHex, sunX, sunY) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0.0, topHex);
  g.addColorStop(0.42, midHex);
  g.addColorStop(0.50, '#fff7d6');
  g.addColorStop(0.57, '#8c723e');
  g.addColorStop(1.0, botHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  if (sunX !== null) {
    const sg = ctx.createRadialGradient(sunX, sunY, 1, sunX, sunY, 16);
    sg.addColorStop(0, 'rgba(255,253,238,1)');
    sg.addColorStop(0.4, 'rgba(255,222,125,0.6)');
    sg.addColorStop(1, 'rgba(255,222,125,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, 64, 64);
  }
  return c;
}

function getGoldEnvMap() {
  if (goldEnvMap) return goldEnvMap;
  const px = makeEnvFace('#2563eb', '#bae6fd', '#261d12', 42, 20);
  const nx = makeEnvFace('#2563eb', '#bae6fd', '#261d12', null, null);
  const py = makeEnvFace('#1d4ed8', '#60a5fa', '#e0f2fe', 32, 32);
  const ny = makeEnvFace('#3b2f1e', '#261d12', '#120e08', null, null);
  const pz = makeEnvFace('#2563eb', '#bae6fd', '#261d12', 24, 22);
  const nz = makeEnvFace('#2563eb', '#bae6fd', '#261d12', null, null);
  const cube = new THREE.CubeTexture([px, nx, py, ny, pz, nz]);
  if ('colorSpace' in cube && THREE.SRGBColorSpace) cube.colorSpace = THREE.SRGBColorSpace;
  cube.needsUpdate = true;
  goldEnvMap = cube;
  return goldEnvMap;
}

function createFallbackFlameTexture(blue = false) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 210, 8, 64, 150, 120);
  if (blue) {
    grad.addColorStop(0, 'rgba(210, 245, 255, 1)');
    grad.addColorStop(0.35, 'rgba(35, 175, 255, 0.9)');
    grad.addColorStop(0.75, 'rgba(15, 95, 245, 0.45)');
    grad.addColorStop(1, 'rgba(0, 30, 180, 0)');
  } else {
    grad.addColorStop(0, 'rgba(255, 252, 210, 1)');
    grad.addColorStop(0.35, 'rgba(255, 165, 35, 0.9)');
    grad.addColorStop(0.75, 'rgba(235, 65, 15, 0.45)');
    grad.addColorStop(1, 'rgba(180, 20, 0, 0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(c);
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function createBlueHueCanvas(img, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  try {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max === min) continue;
      const l = (max + min) * 0.5;
      const d = max - min;
      const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      let hue;
      if (max === r) hue = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) hue = (b - r) / d + 2;
      else hue = (r - g) / d + 4;
      hue = (hue / 6 + 0.5) % 1;
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      data[i] = Math.round(hue2rgb(p, q, hue + 1 / 3) * 255);
      data[i + 1] = Math.round(hue2rgb(p, q, hue) * 255);
      data[i + 2] = Math.round(hue2rgb(p, q, hue - 1 / 3) * 255);
    }
    ctx.putImageData(imgData, 0, 0);
  } catch (_) {
    ctx.clearRect(0, 0, w, h);
    ctx.filter = 'hue-rotate(180deg) saturate(1.2)';
    ctx.drawImage(img, 0, 0, w, h);
    ctx.filter = 'none';
  }
  return c;
}

function initFlameTextures() {
  if (flameTextures.length) return;
  flameTextures = [createFallbackFlameTexture(false)];
  flameTexturesBlue = [createFallbackFlameTexture(true)];

  const img = new Image();
  img.onload = () => {
    if (!initialized && !flameTextures.length) return;
    const w = img.naturalWidth || img.width || 256;
    const h = img.naturalHeight || img.height || 512;
    flameAspect = h / Math.max(1, w);

    const buildVariant = drawFn => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      drawFn(ctx, w, h);
      const tex = new THREE.CanvasTexture(c);
      if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    };

    const makeVariantDrawers = (src) => [
      (ctx, cw, ch) => { ctx.drawImage(src, 0, 0, cw, ch); },
      (ctx, cw, ch) => {
        ctx.save();
        ctx.translate(cw, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(src, 0, 0, cw, ch);
        ctx.restore();
      },
      (ctx, cw, ch) => {
        const slices = 32, sh = ch / slices;
        for (let i = 0; i < slices; i++) {
          const sy = i * sh, tipFactor = 1 - i / slices;
          const shift = Math.sin(tipFactor * Math.PI * 2.6) * cw * 0.065 * tipFactor;
          ctx.drawImage(src, 0, sy, cw, sh + 1, shift, sy, cw, sh + 1);
        }
      },
      (ctx, cw, ch) => {
        const slices = 32, sh = ch / slices;
        for (let i = 0; i < slices; i++) {
          const sy = i * sh, tipFactor = 1 - i / slices;
          const shift = Math.cos(tipFactor * Math.PI * 2.4) * cw * 0.07 * tipFactor;
          ctx.save();
          ctx.translate(cw + shift, sy);
          ctx.scale(-1, 1);
          ctx.drawImage(src, 0, sy, cw, sh + 1, 0, 0, cw, sh + 1);
          ctx.restore();
        }
      },
      (ctx, cw, ch) => {
        const inset = cw * 0.07;
        ctx.drawImage(src, inset, 0, cw - inset * 2, ch);
      }
    ];

    const oldTextures = flameTextures;
    const oldBlueTextures = flameTexturesBlue;
    const blueSrc = createBlueHueCanvas(img, w, h);
    flameTextures = makeVariantDrawers(img).map(buildVariant);
    flameTexturesBlue = makeVariantDrawers(blueSrc).map(buildVariant);
    for (const ac of aircraftFleet) {
      const useBlue = ac.id === 'jet' && goldJetActive;
      const texSet = useBlue ? flameTexturesBlue : flameTextures;
      const blades = ac.mesh?.userData?.flameBlades || [];
      for (let i = 0; i < blades.length; i++) {
        const blade = blades[i];
        blade.texIdx = i % texSet.length;
        blade.mat.map = texSet[blade.texIdx];
      }
    }
    oldTextures.forEach(t => t.dispose());
    oldBlueTextures.forEach(t => t.dispose());
  };
  img.src = 'assets/textures/flame.png';
}

function buildBunker() {
  bunker = new THREE.Group();
  scene.add(bunker);
  const fy = AIRFIELD.y, rz = AIRFIELD.rz;
  const concrete = material(0x9a9da3, { roughness: 0.96 });
  const concreteDark = material(0x6a6d74, { roughness: 0.96 });
  const asphalt = material(0x2a2d32, { roughness: 0.93 });
  const paint = material(0xf3f4f6), yellow = material(0xf5c518);
  const floor = material(0x70757c, { roughness: 0.75 });
  const earth = material(0x587a3a, { roughness: 1 });
  const lamp = basic(0xfff4c8), red = basic(0xff2a2a);
  const rock = material(0x76705f, { roughness: 1, flatShading: true });

  box(bunker, asphalt, -281.5, fy + 0.15, rz, 147, 0.1, 24);
  box(bunker, asphalt, -349.5, fy + 0.15, rz, 14, 0.1, 40);
  box(bunker, floor, -382, fy + 0.15, rz, 48, 0.1, 38);

  const paintBoxes = [];
  const lampBoxes = [];
  for (let x = -342; x < -215; x += 14) paintBoxes.push([x, fy + 0.21, rz, 7, 0.02, 0.5]);
  for (const s of [-1, 1]) {
    paintBoxes.push([-281.5, fy + 0.21, rz + s * 11, 147, 0.02, 0.35]);
    for (let x = -345; x < -208; x += 18) lampBoxes.push([x, fy + 0.3, rz + s * 12.3, 0.4, 0.25, 0.4]);
  }
  for (let k = -4; k <= 4; k++) if (k) paintBoxes.push([-211, fy + 0.21, rz + k * 2.4 - Math.sign(k) * 1.2, 10, 0.02, 1.1]);
  addInstancedBoxes(bunker, paint, paintBoxes);

  addInstancedBoxes(bunker, yellow, [
    [-361, fy + 0.21, rz, 10, 0.02, 0.4],
    [-384, fy + 0.2, rz, 22, 0.02, 0.3],
    [-384, fy + 0.2, rz - 8, 22, 0.02, 0.3],
    [-384, fy + 0.2, rz + 8, 22, 0.02, 0.3]
  ]);

  const hx0 = AIRFIELD.hangerX0, hx1 = AIRFIELD.hangerX1, hz0 = AIRFIELD.hangerZ0, hz1 = AIRFIELD.hangerZ1;
  const wall = (x0, x1, z0, z1, y0, y1, mat = concrete) => {
    box(bunker, mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0);
    solid(x0, x1, y0, y1, z0, z1);
  };
  wall(hx0, hx1, hz0, hz0 + 2, fy, fy + 13);
  wall(hx0, hx1, hz1 - 2, hz1, fy, fy + 13);
  wall(hx1 - 2, hx1, hz0, -119, fy, fy + 13, concreteDark);
  wall(hx1 - 2, hx1, -93, hz1, fy, fy + 13, concreteDark);
  wall(hx0, hx0 + 2, hz0, hz1, fy, fy + 13, concreteDark);
  wall(hx0, hx1, hz0, hz1, fy + 11, fy + 12.6);
  box(bunker, earth, -382, fy + 13.1, rz, 46, 1, 40);

  const hiRocks = [];
  for (let i = 0; i < 12; i++) {
    const z = hz0 + 2 + i * (hz1 - hz0 - 4) / 11;
    const rad = 2.8 + (i % 3) * 0.55;
    hiRocks.push([-365 + (i % 2) * 7, fy + 11.5 + (i % 3) * 1.1, z, 1.3 * rad, 1.15 * rad, 1.05 * rad]);
  }
  for (const z of [-126, -121.5, -116.5, -95.5, -90.5, -86]) {
    const rad = 2.9;
    hiRocks.push([hx0 - 1.2, fy + (z < -116 || z > -96 ? 11.5 : 9.5), z, 1.2 * rad, 1.15 * rad, 1.15 * rad]);
  }
  for (let i = 0; i < 7; i++) {
    const rad = 2.2 + (i % 2) * 0.7;
    hiRocks.push([hx0 - 5 - (i % 3), fy + 13.4, -123 + i * 6.2, 1.35 * rad, 0.72 * rad, 1.25 * rad]);
  }
  const hiRockInst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), rock, hiRocks.length);
  hiRockInst.frustumCulled = false;
  const rm = new THREE.Matrix4(), rPos = new THREE.Vector3(), rScale = new THREE.Vector3(), rQuat = new THREE.Quaternion();
  for (let i = 0; i < hiRocks.length; i++) {
    const [x, y, z, sx, sy, sz] = hiRocks[i];
    rPos.set(x, y, z); rScale.set(sx, sy, sz);
    rm.compose(rPos, rQuat, rScale);
    hiRockInst.setMatrixAt(i, rm);
  }
  hiRockInst.instanceMatrix.needsUpdate = true;
  bunker.add(hiRockInst);

  const loRockInst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), rock, 9);
  loRockInst.frustumCulled = false;
  for (let i = 0; i < 9; i++) {
    const rad = 1.2 + (i % 3) * 0.7;
    rPos.set(-402 + i * 5.5, fy + 13.6, i % 2 ? -124 : -88);
    rScale.set(rad, 0.6 * rad, rad);
    rm.compose(rPos, rQuat, rScale);
    loRockInst.setMatrixAt(i, rm);
  }
  loRockInst.instanceMatrix.needsUpdate = true;
  bunker.add(loRockInst);

  const sign = new THREE.Group(); sign.position.set(hx1 + 0.15, fy + 12, rz); sign.rotation.y = Math.PI / 2;
  createNeonSign(sign, 'AURA AIR BUNKER', 0, 0, 0, '#111827', '#fcd34d', 16, 1.8); bunker.add(sign);
  const beaconGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const b1 = new THREE.Mesh(beaconGeo, red); b1.position.set(hx1 + 0.4, fy + 10.4, -119.6);
  const b2 = new THREE.Mesh(beaconGeo, red); b2.position.set(hx1 + 0.4, fy + 10.4, -92.4);
  bunker.add(b1, b2);
  beaconMeshes.push(b1, b2);
  for (const z of [-116, -106, -96]) lampBoxes.push([-382, fy + 10.8, z, 44, 0.15, 0.7]);
  addInstancedBoxes(bunker, lamp, lampBoxes);

  const hl1 = new THREE.PointLight(0xfff0d0, 320, 70, 2); hl1.position.set(-382, fy + 9, rz); bunker.add(hl1);
  const hl2 = new THREE.PointLight(0xfff0d0, 150, 50, 2); hl2.position.set(-365, fy + 8, rz); bunker.add(hl2);

  const crateMat = material(0x6b4a2f);
  for (const [x, z, s] of [[-362, -122, 4], [-362, -117, 3], [-362, -91, 4]]) {
    box(bunker, crateMat, x, fy + s / 2 + 0.1, z, s, s, s);
    solid(x - s / 2, x + s / 2, fy, fy + s, z - s / 2, z + s / 2);
  }
  const drumGeo = new THREE.CylinderGeometry(0.5, 0.5, 1.2, 10);
  const drumMats = [material(0xa23b2a), material(0x2f5d8c)];
  for (let i = 0; i < 5; i++) {
    const drum = new THREE.Mesh(drumGeo, drumMats[i % 2]);
    drum.position.set(-400 + i * 1.3, fy + 0.7, -124.5); bunker.add(drum);
  }
  return bunker;
}

function planform(points, depth) {
  return (side) => {
    const shape = new THREE.Shape(); points.forEach((p, i) => i ? shape.lineTo(side * p[0], p[1]) : shape.moveTo(side * p[0], p[1])); shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }); geo.rotateX(Math.PI / 2); geo.translate(0, depth / 2, 0); return geo;
  };
}

function getFlameGeo() {
  if (!sharedFlameGeo) {
    sharedFlameGeo = new THREE.PlaneGeometry(1, 1);
    sharedFlameGeo.translate(0, 0.5, 0);
  }
  return sharedFlameGeo;
}

function attachFlameBlades(parent, x, y, z, scale = 1, sideOffset = 0, bladesList) {
  const flameGeo = getFlameGeo();

  const starConfig = [
    { angle: 0, width: 1.18 * scale, lengthMult: 1.0 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffffff },
    { angle: Math.PI / 4, width: 1.18 * scale, lengthMult: 0.98 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffe6cc },
    { angle: Math.PI / 2, width: 1.18 * scale, lengthMult: 1.0 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffffff },
    { angle: (3 * Math.PI) / 4, width: 1.18 * scale, lengthMult: 0.98 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffe6cc },
    { angle: Math.PI / 8, width: 0.78 * scale, lengthMult: 0.78 * scale, minOp: 0.62, maxOp: 0.96, tint: 0xfff6d6 },
    { angle: (5 * Math.PI) / 8, width: 0.78 * scale, lengthMult: 0.78 * scale, minOp: 0.62, maxOp: 0.96, tint: 0xfff6d6 }
  ];

  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  pivot.rotation.x = -Math.PI / 2;
  parent.add(pivot);

  for (let k = 0; k < starConfig.length; k++) {
    const cfg = starConfig[k];
    const texIdx = (k + sideOffset) % flameTextures.length;
    const mat = new THREE.MeshBasicMaterial({
      map: flameTextures[texIdx],
      color: cfg.tint,
      transparent: true,
      opacity: cfg.maxOp,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(flameGeo, mat);
    mesh.rotation.y = cfg.angle;
    mesh.renderOrder = 2;
    pivot.add(mesh);
    bladesList.push({
      mesh,
      mat,
      origTint: cfg.tint,
      baseWidth: cfg.width,
      lengthMult: cfg.lengthMult,
      minOp: cfg.minOp,
      maxOp: cfg.maxOp,
      baseOpacity: (cfg.minOp + cfg.maxOp) * 0.5,
      flip: k % 2 ? -1 : 1,
      texIdx
    });
  }
}

function buildJet() {
  initFlameTextures();
  jet = new THREE.Group();
  const bladesList = [];
  const scratch = getMetalScratchTex();

  const body = material(0x4a535e, { metalness: 0.85, roughness: 0.25, roughnessMap: scratch, metalnessMap: scratch });
  const dark = material(0x1e2228, { metalness: 0.9, roughness: 0.2, roughnessMap: scratch, metalnessMap: scratch });
  const red = material(0xc92424, { metalness: 0.5, roughness: 0.3, roughnessMap: scratch, metalnessMap: scratch });
  // Avoid `transmission > 0` on MeshPhysicalMaterial so Three.js does not trigger an extra full-scene render pass
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xa8c5db,
    metalness: 0.1,
    roughness: 0.06,
    transparent: true,
    opacity: 0.38,
    ior: 1.5,
    reflectivity: 0.9,
    clearcoat: 1.0,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const double = material(0x3e454f, { metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide, roughnessMap: scratch, metalnessMap: scratch });

  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.25, 10.5, 16), body);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.z = -0.6;
  fuselage.scale.set(1.1, 0.75, 1.0);
  jet.add(fuselage);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.85, 5.8, 16), body);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 7.55;
  nose.scale.set(1.1, 0.75, 1.0);
  jet.add(nose);

  const intakeShape = new THREE.Shape();
  intakeShape.moveTo(0, 0); intakeShape.lineTo(0.6, 0); intakeShape.lineTo(0.5, 0.7); intakeShape.lineTo(0, 0.7); intakeShape.closePath();
  const intakeGeo = new THREE.ExtrudeGeometry(intakeShape, { depth: 3.8, bevelEnabled: false });
  for (const s of [-1, 1]) {
    const intake = new THREE.Mesh(intakeGeo, dark);
    intake.position.set(s * 0.75 - (s > 0 ? 0.6 : 0), -0.3, 0.8);
    jet.add(intake);
  }

  const cockpitGroup = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.1, 0.6), dark);
  seat.position.set(0, 0.35, 2.5);
  cockpitGroup.add(seat);

  const seatHeadrest = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.35, 0.3), red);
  seatHeadrest.position.set(0, 1.0, 2.3);
  cockpitGroup.add(seatHeadrest);

  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 0.5), dark);
  dash.position.set(0, 0.45, 3.2);
  dash.rotation.x = -0.3;
  cockpitGroup.add(dash);

  const hudDisplay = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.22), basic(0x00ff66, { transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
  hudDisplay.position.set(0, 0.75, 3.1);
  cockpitGroup.add(hudDisplay);

  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4), dark);
  stick.position.set(0, 0.35, 2.9);
  stick.rotation.x = 0.2;
  cockpitGroup.add(stick);

  jet.add(cockpitGroup);

  const can = new THREE.Mesh(new THREE.SphereGeometry(0.82, 20, 14), glassMat);
  can.position.set(0, 0.72, 2.8);
  can.scale.set(0.72, 0.58, 2.5);
  jet.add(can);
  jet.userData.can = can;

  const canFrame = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 8, 16), dark);
  canFrame.rotation.x = Math.PI / 2;
  canFrame.position.set(0, 0.72, 2.8);
  canFrame.scale.set(0.85, 2.5, 0.65);
  jet.add(canFrame);

  const wingShape = planform([[0.9, 3.8], [6.2, -2.2], [6.2, -4.2], [0.9, -5.2]], 0.18);
  const tailShape = planform([[0.9, -4.4], [3.8, -6.2], [3.8, -7.2], [0.9, -7.2]], 0.14);

  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0); finShape.lineTo(1.6, 3.0); finShape.lineTo(3.2, 3.0); finShape.lineTo(3.2, 0); finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.12, bevelEnabled: false });
  finGeo.rotateY(Math.PI / 2);

  const missileGeo = new THREE.CylinderGeometry(0.14, 0.14, 3.2, 8);
  const missileMat = material(0xe5e7eb);
  const nozzleGeo = new THREE.CylinderGeometry(0.64, 0.48, 2.0, 14);

  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(wingShape(s), double);
    wing.position.y = -0.15;
    jet.add(wing);

    jet.add(new THREE.Mesh(tailShape(s), double));

    const fin = new THREE.Mesh(finGeo, red);
    fin.position.set(s * 1.25 - (s > 0 ? 0.06 : 0.06), 0.55, -3.9);
    fin.rotation.z = -s * 0.34;
    jet.add(fin);

    const missile = new THREE.Mesh(missileGeo, missileMat);
    missile.rotation.x = Math.PI / 2;
    missile.position.set(s * 6.25, -0.1, -2.6);
    jet.add(missile);

    const nozzle = new THREE.Mesh(nozzleGeo, dark);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(s * 0.72, -0.05, -6.5);
    jet.add(nozzle);

    attachFlameBlades(jet, s * 0.72, -0.05, -7.45, 1.0, s > 0 ? 2 : 0, bladesList);
  }

  const gear = new THREE.Group();
  jet.add(gear);
  jet.userData.gear = gear;

  const strutGeo = new THREE.CylinderGeometry(0.07, 0.07, 1.1, 6);
  const tireMat = material(0x15171a);
  const mainWheelGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.26, 12);
  for (const [x, z, r] of [[0, 4.6, 0.32], [1.6, -1.4, 0.4], [-1.6, -1.4, 0.4]]) {
    const strut = new THREE.Mesh(strutGeo, dark);
    strut.position.set(x, -0.7, z);
    gear.add(strut);
    const wheelGeo = r === 0.4 ? mainWheelGeo : new THREE.CylinderGeometry(r, r, 0.26, 12);
    const wheel = new THREE.Mesh(wheelGeo, tireMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(x, -1.6 + r, z);
    gear.add(wheel);
  }

  const bombMount = new THREE.Group();
  bombMount.position.set(0, -1.05, 0.6);
  jet.add(bombMount);
  jet.userData.bomb = bombMount;

  const ol = material(0x3a4234, { metalness: 0.4, roughness: 0.5 });
  const bomb = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 2.6, 12), ol);
  bomb.rotation.x = Math.PI / 2;
  bombMount.add(bomb);

  const bombCone = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1, 12), ol);
  bombCone.rotation.x = Math.PI / 2;
  bombCone.position.z = 1.8;
  bombMount.add(bombCone);

  const muzzleMat = basic(0xffd24a, { transparent: true, opacity: 0.9 });
  const muzzleGeo = new THREE.SphereGeometry(0.3, 8, 6);
  jet.userData.muzzle = [];
  for (const x of [-1.15, 1.15]) {
    const m = new THREE.Mesh(muzzleGeo, muzzleMat);
    m.position.set(x, -0.15, 2.9);
    m.visible = false;
    jet.add(m);
    jet.userData.muzzle.push(m);
  }

  const whiteTex = getSolidWhiteTex();
  const localEnv = scene.environment ? null : getGoldEnvMap();
  const snapshotMat = (mat, hasMaps, goldOpts) => {
    if (localEnv) {
      mat.envMap = localEnv;
      mat.envMapIntensity = 0.28;
    }
    return {
      mat,
      hasMaps,
      origColor: mat.color.getHex(),
      origEmissive: mat.emissive ? mat.emissive.getHex() : 0x000000,
      origEmissiveIntensity: mat.emissiveIntensity ?? 1,
      origMetalness: mat.metalness,
      origRoughness: mat.roughness,
      origMetalnessMap: mat.metalnessMap || null,
      origRoughnessMap: mat.roughnessMap || null,
      origEnvMapIntensity: mat.envMapIntensity ?? 1,
      gold: goldOpts
    };
  };
  jet.userData.whiteTex = whiteTex;
  jet.userData.paintMats = [
    snapshotMat(body, true, { color: 0xffcf40, emissive: 0x3b2600, emissiveIntensity: 0.2, metalness: 1.0, roughness: 0.16, envMapIntensity: 2.1 }),
    snapshotMat(double, true, { color: 0xf4be2a, emissive: 0x332000, emissiveIntensity: 0.16, metalness: 1.0, roughness: 0.18, envMapIntensity: 2.0 }),
    snapshotMat(red, true, { color: 0xffa800, emissive: 0x3d2200, emissiveIntensity: 0.18, metalness: 0.96, roughness: 0.2, envMapIntensity: 1.9 }),
    snapshotMat(dark, true, { color: 0xa67c1e, emissive: 0x1e1400, emissiveIntensity: 0.12, metalness: 1.0, roughness: 0.22, envMapIntensity: 1.8 }),
    snapshotMat(missileMat, false, { color: 0xffe48a, emissive: 0x2e2100, emissiveIntensity: 0.14, metalness: 0.96, roughness: 0.16, envMapIntensity: 2.0 }),
    snapshotMat(glassMat, false, { color: 0x38bdf8, emissive: 0x082f49, emissiveIntensity: 0.28, metalness: 0.3, roughness: 0.04, envMapIntensity: 2.2 })
  ];
  jet.userData.flameBlades = bladesList;
  scene.add(jet);
}

function buildBoeing() {
  initFlameTextures();
  boeing = new THREE.Group();
  const bladesList = [];
  const scratch = getMetalScratchTex();

  const white = material(0xf4f6f9, { metalness: 0.35, roughness: 0.32, roughnessMap: scratch, metalnessMap: scratch });
  const silver = material(0xcbd5e1, { metalness: 0.7, roughness: 0.28, roughnessMap: scratch, metalnessMap: scratch });
  const wingMat = material(0xd8dee6, { metalness: 0.55, roughness: 0.38, side: THREE.DoubleSide, roughnessMap: scratch, metalnessMap: scratch });
  const liveryBlue = material(0x1d4ed8, { metalness: 0.45, roughness: 0.35 });
  const liverySky = material(0x38bdf8, { metalness: 0.45, roughness: 0.35 });
  const darkMetal = material(0x272c34, { metalness: 0.85, roughness: 0.25 });
  const glass = material(0x0b192c, { metalness: 0.92, roughness: 0.08, emissive: 0x06101e });
  const tireMat = material(0x15171a, { roughness: 0.9 });

  const cabin = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 18.5, 20), white);
  cabin.rotation.x = Math.PI / 2;
  cabin.position.set(0, 0.25, 0.2);
  boeing.add(cabin);

  const belly = new THREE.Mesh(new THREE.CylinderGeometry(1.86, 1.86, 18.2, 20, 1, false, Math.PI * 0.65, Math.PI * 0.7), silver);
  belly.rotation.x = Math.PI / 2;
  belly.position.set(0, 0.24, 0.2);
  boeing.add(belly);

  const stripeMain = new THREE.Mesh(new THREE.CylinderGeometry(1.87, 1.87, 18.4, 20, 1, true), liveryBlue);
  stripeMain.rotation.x = Math.PI / 2;
  stripeMain.scale.set(1, 1, 0.016);
  stripeMain.position.set(0, 0.12, 0.2);
  boeing.add(stripeMain);

  const stripeAccent = new THREE.Mesh(new THREE.CylinderGeometry(1.872, 1.872, 18.4, 20, 1, true), liverySky);
  stripeAccent.rotation.x = Math.PI / 2;
  stripeAccent.scale.set(1, 1, 0.008);
  stripeAccent.position.set(0, -0.04, 0.2);
  boeing.add(stripeAccent);

  const forwardNose = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.85, 4.0, 20), white);
  forwardNose.rotation.x = Math.PI / 2;
  forwardNose.position.set(0, 0.12, 11.45);
  boeing.add(forwardNose);

  const radome = new THREE.Mesh(new THREE.SphereGeometry(1.12, 18, 14), white);
  radome.scale.set(1.0, 0.92, 1.75);
  radome.position.set(0, 0.05, 13.35);
  boeing.add(radome);

  const cockpitGlass = new THREE.Mesh(new THREE.SphereGeometry(1.26, 16, 12), glass);
  cockpitGlass.scale.set(0.96, 0.56, 1.15);
  cockpitGlass.position.set(0, 0.88, 11.4);
  boeing.add(cockpitGlass);
  boeing.userData.can = cockpitGlass;

  const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 0.48, 7.2, 20), white);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.set(0, 0.42, -12.65);
  boeing.add(tailCone);

  const winItems = [];
  for (let i = 0; i < 18; i++) {
    const wz = -7.6 + i * 0.92;
    winItems.push([-1.81, 0.58, wz, 0.12, 0.26, 0.22]);
    winItems.push([1.81, 0.58, wz, 0.12, 0.26, 0.22]);
  }
  addInstancedBoxes(boeing, glass, winItems);

  const mainWingShape = planform([[1.4, 3.8], [13.6, -3.4], [13.6, -5.2], [1.4, -3.5]], 0.28);
  const hStabShape = planform([[0.35, -11.8], [5.2, -14.5], [5.2, -15.6], [0.35, -15.0]], 0.18);

  const pylonGeo = new THREE.BoxGeometry(0.34, 0.95, 2.7);
  const wingletGeo = new THREE.BoxGeometry(0.16, 1.75, 1.35);
  const nacGeo = new THREE.CylinderGeometry(0.88, 0.8, 3.4, 18);
  const intakeRingGeo = new THREE.TorusGeometry(0.84, 0.08, 10, 20);
  const fanGeo = new THREE.CylinderGeometry(0.78, 0.78, 0.12, 16);
  const spinGeo = new THREE.ConeGeometry(0.22, 0.52, 12);
  const exhGeo = new THREE.CylinderGeometry(0.58, 0.72, 0.85, 16);

  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(mainWingShape(s), wingMat);
    wing.position.set(0, -0.42, 0);
    boeing.add(wing);

    const winglet = new THREE.Mesh(wingletGeo, liveryBlue);
    winglet.position.set(s * 13.55, 0.42, -4.35);
    winglet.rotation.z = -s * 0.26;
    boeing.add(winglet);

    const hStab = new THREE.Mesh(hStabShape(s), wingMat);
    hStab.position.set(0, 0.55, 0);
    boeing.add(hStab);

    const ex = s * 5.35, ey = -1.42, ez = 1.25;
    const pylon = new THREE.Mesh(pylonGeo, silver);
    pylon.position.set(ex, -0.82, ez + 0.3);
    boeing.add(pylon);

    const nacelle = new THREE.Mesh(nacGeo, white);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(ex, ey, ez);
    boeing.add(nacelle);

    const intakeRing = new THREE.Mesh(intakeRingGeo, silver);
    intakeRing.position.set(ex, ey, ez + 1.7);
    boeing.add(intakeRing);

    const fanDisk = new THREE.Mesh(fanGeo, darkMetal);
    fanDisk.rotation.x = Math.PI / 2;
    fanDisk.position.set(ex, ey, ez + 1.55);
    boeing.add(fanDisk);

    const spinner = new THREE.Mesh(spinGeo, silver);
    spinner.rotation.x = Math.PI / 2;
    spinner.position.set(ex, ey, ez + 1.75);
    boeing.add(spinner);

    const exhaust = new THREE.Mesh(exhGeo, darkMetal);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(ex, ey, ez - 1.95);
    boeing.add(exhaust);

    attachFlameBlades(boeing, ex, ey, ez - 2.38, 0.55, s > 0 ? 2 : 0, bladesList);
  }

  const vFinShape = new THREE.Shape();
  vFinShape.moveTo(0, 0);
  vFinShape.lineTo(3.4, 5.4);
  vFinShape.lineTo(5.6, 5.4);
  vFinShape.lineTo(5.1, 0);
  vFinShape.closePath();
  const vFinGeo = new THREE.ExtrudeGeometry(vFinShape, { depth: 0.24, bevelEnabled: false });
  vFinGeo.rotateY(Math.PI / 2);
  const vFin = new THREE.Mesh(vFinGeo, liveryBlue);
  vFin.position.set(-0.12, 1.35, -10.4);
  boeing.add(vFin);

  const navLightGeo = new THREE.BoxGeometry(0.25, 0.25, 0.32);
  const navRed = new THREE.Mesh(navLightGeo, basic(0xff2a2a));
  navRed.position.set(-13.6, -0.25, -4.1);
  const navGreen = new THREE.Mesh(navLightGeo, basic(0x22c55e));
  navGreen.position.set(13.6, -0.25, -4.1);
  const navWhite = new THREE.Mesh(navLightGeo, basic(0xffffff));
  navWhite.position.set(0, 0.55, -16.25);
  boeing.add(navRed, navGreen, navWhite);

  const gear = new THREE.Group();
  boeing.add(gear);
  boeing.userData.gear = gear;

  const noseStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.8, 8), silver);
  noseStrut.position.set(0, -1.45, 10.6);
  gear.add(noseStrut);
  const noseWheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.22, 14);
  for (const wx of [-0.24, 0.24]) {
    const nw = new THREE.Mesh(noseWheelGeo, tireMat);
    nw.rotation.z = Math.PI / 2;
    nw.position.set(wx, -BOEING_GEAR + 0.42, 10.6);
    gear.add(nw);
  }

  const mainStrutGeo = new THREE.CylinderGeometry(0.15, 0.15, 1.9, 8);
  const mainWheelGeo = new THREE.CylinderGeometry(0.54, 0.54, 0.28, 14);
  for (const s of [-1, 1]) {
    const mx = s * 2.85, mz = -1.1;
    const mainStrut = new THREE.Mesh(mainStrutGeo, silver);
    mainStrut.position.set(mx, -1.35, mz);
    gear.add(mainStrut);
    for (const wx of [-0.3, 0.3]) {
      const mw = new THREE.Mesh(mainWheelGeo, tireMat);
      mw.rotation.z = Math.PI / 2;
      mw.position.set(mx + wx, -BOEING_GEAR + 0.54, mz);
      gear.add(mw);
    }
  }

  boeing.userData.bomb = null;
  boeing.userData.muzzle = [];
  boeing.userData.flameBlades = bladesList;
  scene.add(boeing);
}

function updateAircraftFlame(ac, throttle, afterburner, active, elapsed) {
  const blades = ac?.mesh?.userData?.flameBlades;
  if (!blades || !blades.length) return;
  const t = clamp(throttle || 0, 0, 1);

  if (!active && t <= 0.001) {
    for (let i = 0; i < blades.length; i++) {
      const blade = blades[i];
      const width = blade.baseWidth * 0.65;
      const height = Math.max(0.05, blade.baseWidth * flameAspect * 0.04 * blade.lengthMult);
      blade.mesh.scale.set(width * blade.flip, height, 1);
      blade.mat.opacity = 0.2;
    }
    return;
  }

  const shouldSwap = elapsed < lastFlameSwap || elapsed - lastFlameSwap >= 0.04;
  if (shouldSwap) {
    lastFlameSwap = elapsed;
    for (const fleetAc of aircraftFleet) {
      const useBlue = fleetAc.id === 'jet' && goldJetActive && flameTexturesBlue.length > 0;
      const texSet = useBlue ? flameTexturesBlue : flameTextures;
      const count = texSet.length;
      const acBlades = fleetAc.mesh?.userData?.flameBlades || [];
      for (let i = 0; i < acBlades.length; i++) {
        const blade = acBlades[i];
        if (count > 1) {
          let nextIdx = Math.floor(Math.random() * count);
          if (nextIdx === blade.texIdx) nextIdx = (nextIdx + 1) % count;
          blade.texIdx = nextIdx;
          blade.mat.map = texSet[nextIdx];
        } else if (count === 1) {
          blade.texIdx = 0;
          blade.mat.map = texSet[0];
        }
        blade.flip = Math.random() < 0.5 ? -1 : 1;
        blade.baseOpacity = blade.minOp + Math.random() * (blade.maxOp - blade.minOp);
      }
    }
  }

  const stretch = active
    ? (0.22 + t * 0.78 + (afterburner ? 0.34 : 0))
    : 0.04;

  const throttleAlpha = active ? (0.45 + t * 0.55) : 0.2;

  for (let i = 0; i < blades.length; i++) {
    const blade = blades[i];
    const wJitter = active ? (0.94 + Math.random() * 0.12) : 0.65;
    const hJitter = active ? (0.93 + Math.random() * 0.14) : 1.0;
    const width = blade.baseWidth * wJitter;
    const naturalHeight = blade.baseWidth * flameAspect;
    const height = Math.max(0.05, naturalHeight * stretch * blade.lengthMult * hJitter);

    blade.mesh.scale.set(width * blade.flip, height, 1);
    blade.mat.opacity = clamp(
      blade.baseOpacity * throttleAlpha * (0.86 + Math.random() * 0.26),
      0.08,
      1.0
    );
  }
}

function findClearLaxRunwaySpot() {
  const candidates = [
    [336, 465], [336, 500], [336, 540], [336, 580], [336, 620], [336, 650],
    [394, 465], [394, 500], [394, 540], [394, 580], [394, 620], [394, 650]
  ];
  const halfExtent = 14;
  for (const [cx, cz] of candidates) {
    let blocked = false;
    for (const b of worldBoxes) {
      if ((b.type && b.type !== 'solid') || b.solid === false) continue;
      if (b.maxY - b.minY < 1.5) continue;
      if (cx + halfExtent >= b.minX && cx - halfExtent <= b.maxX && cz + halfExtent >= b.minZ && cz - halfExtent <= b.maxZ) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return { x: cx, z: cz };
  }
  return { x: LAX_AIRPORT.x, z: LAX_AIRPORT.z };
}

function createAircraftRecord(specs, mesh, spawn) {
  const gy = groundHeight(spawn.x, spawn.z);
  return {
    id: specs.id,
    specs,
    mesh,
    spawn: { ...spawn },
    spawnVerified: specs.id === 'jet',
    pos: new THREE.Vector3(spawn.x, gy + specs.gearHeight, spawn.z),
    q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spawn.yaw, 0)),
    ground: true,
    hull: 100,
    nukes: specs.hasWeapons ? 4 : 0,
    dead: 0
  };
}

function saveActiveToRecord() {
  if (!activeAircraft) return;
  activeAircraft.pos.copy(jetState.pos);
  activeAircraft.q.copy(jetState.q);
  activeAircraft.ground = jetState.ground;
  activeAircraft.hull = jetState.hull;
  activeAircraft.nukes = jetState.nukes;
  activeAircraft.dead = jetState.dead;
}

function loadRecordToJetState(ac) {
  activeAircraft = ac;
  jetState.type = ac.id;
  jetState.specs = ac.specs;
  jetState.pos.copy(ac.pos);
  jetState.q.copy(ac.q);
  jetState.ground = ac.ground;
  jetState.hull = ac.hull;
  jetState.nukes = ac.nukes;
  jetState.dead = ac.dead;
  jetState.speed = 0;
  jetState.throttle = 0;
  jetState.afterburner = false;
  jetState.sink = 0;
  jetState.gp = 0;
  jetState.pitchRate = 0;
  jetState.rollRate = 0;
  jetState.yawRate = 0;
  jetState.sx = 0;
  jetState.sy = 0;
  jetState.agl = Math.max(0, jetState.pos.y - ac.specs.gearHeight - groundHeight(jetState.pos.x, jetState.pos.z));
  jetState.verticalSpeed = 0;
  jetState.nukeCooldown = 0;
  jetState.muzzle = 0;
}

function resetAircraft(ac) {
  if (!ac) return;
  if (ac.id === 'boeing') {
    const spot = findClearLaxRunwaySpot();
    ac.spawn.x = spot.x;
    ac.spawn.z = spot.z;
    ac.spawnVerified = worldBoxes.length > 0;
  }
  const gy = ac.id === 'jet' ? AIRFIELD.y : groundHeight(ac.spawn.x, ac.spawn.z);
  ac.pos.set(ac.spawn.x, gy + ac.specs.gearHeight, ac.spawn.z);
  ac.q.setFromEuler(new THREE.Euler(0, ac.spawn.yaw, 0));
  ac.ground = true;
  ac.hull = 100;
  ac.nukes = ac.specs.hasWeapons ? 4 : 0;
  ac.dead = 0;
  ac.mesh.visible = true;

  if (activeAircraft === ac) {
    loadRecordToJetState(ac);
    jetState.crashCamTimer = 0;
  }
  if (ac.id === 'jet') {
    clearParachute();
    setJetGold(false, false);
    missileCooldown = 0;
  }
}

function placePlayerAt(x, z, fx, fz) {
  let placed = false;
  for (const [ox, oz] of [[0,0],[2,0],[-2,0],[0,2],[0,-2],[4,4],[-4,-4],[6,0],[0,6],[-6,0],[0,-6]]) {
    const px = x + ox, pz = z + oz, g = groundHeight(px, pz), y = computeSupportFloor(px, pz, g + 0.5, 0.42);
    if (!collidesHorizontally(px, pz, y, 1.75, 0.42)) {
      player.x = px; player.y = y; player.z = pz;
      placed = true;
      break;
    }
  }
  if (!placed) {
    const g = groundHeight(x, z);
    player.x = x;
    player.y = computeSupportFloor(x, z, g + 0.5, 0.42);
    player.z = z;
  }
  player.vy = 0; player.pvx = 0; player.pvz = 0; player.grounded = true; player.peakAirY = player.y; player.pitch = 0;
  player.yaw = Math.atan2(-fx, -fz);
}

function hangarSpawn() { placePlayerAt(-395, -106, 1, 0); }

function clearParachute() {
  chuteActive = false;
  if (chute) chute.visible = false;
}

function findNearestBoardableAircraft() {
  if (jetState.flying || jetPassenger || gameState.inCar || meteorDrop.active) return null;
  let best = null;
  let bestDist = Infinity;
  for (const ac of aircraftFleet) {
    if (ac.dead > 0) continue;
    const dist = Math.hypot(player.x - ac.pos.x, player.z - ac.pos.z);
    if (dist < ac.specs.boardRadius && Math.abs(player.y - (ac.pos.y - ac.specs.gearHeight)) < 4.5 && dist < bestDist) {
      best = ac;
      bestDist = dist;
    }
  }
  return best;
}

function nearJet() {
  return !!findNearestBoardableAircraft();
}

export function isJetFlying() { return jetState.flying; }
export function isNearJet() { return nearJet(); }
export function getJetState() { return jetState; }
export function warpToAirBunker() {
  if (gameState.inCar || meteorDrop.active || jetState.flying) return false;
  clearParachute();
  hangarSpawn(); pushFeed('WARPED TO THE AURA AIR BUNKER — FACE THE HANGAR AND GO IN', 'border-l-sky-400'); return true;
}

function stopEngineAudio() {
  const a = jetState.au;
  if (!a) return;
  jetState.au = null;
  try { a.o1.stop(); } catch (_) {}
  try { a.o2.stop(); } catch (_) {}
  try { a.source.stop(); } catch (_) {}
  try { a.o1.disconnect(); } catch (_) {}
  try { a.o2.disconnect(); } catch (_) {}
  try { a.filter.disconnect(); } catch (_) {}
  try { a.gain.disconnect(); } catch (_) {}
  try { a.source.disconnect(); } catch (_) {}
  try { a.noiseFilter.disconnect(); } catch (_) {}
  try { a.noiseGain.disconnect(); } catch (_) {}
}

function startEngineAudio() {
  if (!sfx.ctx || sfx.ctx.state === 'closed') return;
  if (jetState.au && jetState.au.ctx !== sfx.ctx) stopEngineAudio();
  if (jetState.au) return;
  const c = sfx.ctx;
  const o1 = c.createOscillator(), o2 = c.createOscillator(), filter = c.createBiquadFilter(), gain = c.createGain();
  const noise = c.createBuffer(1, c.sampleRate, c.sampleRate), data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = c.createBufferSource(); source.buffer = noise; source.loop = true;
  const noiseFilter = c.createBiquadFilter(), noiseGain = c.createGain();
  o1.type = 'sawtooth'; o2.type = 'square'; filter.type = 'lowpass'; noiseFilter.type = 'bandpass';
  gain.gain.value = noiseGain.gain.value = 0.0001;
  o1.connect(filter); o2.connect(filter); filter.connect(gain); gain.connect(c.destination);
  source.connect(noiseFilter); noiseFilter.connect(noiseGain); noiseGain.connect(c.destination);
  o1.start(); o2.start(); source.start();
  jetState.au = { o1, o2, filter, gain, source, noiseFilter, noiseGain, ctx: c };
}

function engineAudio(on) {
  if (!on || !sfx.enabled) {
    stopEngineAudio();
    return;
  }
  const a = jetState.au;
  if (!a) return;
  const t = a.ctx.currentTime;
  const isBoeing = jetState.type === 'boeing';
  const basePitch = isBoeing ? 30 : 40;
  const fr = basePitch + jetState.throttle * (isBoeing ? 44 : 60) + (jetState.afterburner ? 16 : 0);
  a.o1.frequency.setTargetAtTime(fr, t, 0.08); a.o2.frequency.setTargetAtTime(fr * 0.5, t, 0.08);
  a.filter.frequency.setTargetAtTime(200 + jetState.throttle * (isBoeing ? 520 : 700), t, 0.1);
  a.gain.gain.setTargetAtTime(0.03 + jetState.throttle * 0.05, t, 0.1);
  a.noiseFilter.frequency.setTargetAtTime(520 + jetState.speed * 5, t, 0.1);
  a.noiseGain.gain.setTargetAtTime(0.01 + jetState.throttle * 0.05 + jetState.speed * 0.0002 + (jetState.afterburner ? 0.04 : 0), t, 0.1);
}

export function boardJet() {
  const targetAc = findNearestBoardableAircraft();
  if (!targetAc) return false;
  if (targetAc.id === 'jet' && hooks.mpJetLocked()) {
    const flight = hooks.mpJetRemoteState();
    if (!flight?.flying || flight.dead) {
      pushFeed('STRIKE JET IS IN USE BY ANOTHER PLAYER', 'border-l-rose-500');
      return false;
    }
    jetPassenger = true;
    passengerFlight = flight;
    gameState.inCar = true;
    gameState.activeCarIndex = -2;
    clearParachute();
    const crosshair = hudEls.crosshair || document.getElementById('crosshair');
    if (crosshair) crosshair.style.display = 'none';
    pushFeed('BOARDED AS A PASSENGER — PRESS [F] TO EXIT / EJECT', 'border-l-sky-400');
    return true;
  }
  clearParachute();
  loadRecordToJetState(targetAc);
  jetState.flying = true; inputState.isPrimaryFireHeld = false; gameState.isAiming = false; player.crouching = false;
  jetState.sx = jetState.sy = 0; jetState.cameraMode = 0; jetState.cameraQ.copy(jetState.q); jetState.help = 14;
  netSyncTimer = 0;

  const atBunker = jetState.pos.x > -425 && jetState.pos.x < -356 && Math.abs(jetState.pos.z - AIRFIELD.rz) < 22;
  const atLax = jetState.pos.x >= LAX_AIRPORT.minX && jetState.pos.x <= LAX_AIRPORT.maxX && jetState.pos.z >= LAX_AIRPORT.minZ && jetState.pos.z <= LAX_AIRPORT.maxZ;
  if ((atBunker || atLax) && ((targetAc.specs.hasWeapons && jetState.nukes < 4) || jetState.hull < 100)) {
    jetState.nukes = targetAc.specs.hasWeapons ? 4 : 0;
    jetState.hull = 100;
    saveActiveToRecord();
    pushFeed(targetAc.specs.hasWeapons ? 'JET REARMED, REPAIRED & REFUELED' : 'AIRLINER REPAIRED & REFUELED', 'border-l-emerald-400');
  }

  sfx.unlock(); startEngineAudio();
  const hud = hudEls.root || document.getElementById('jet-hud'); if (hud) hud.style.display = 'block';
  const crosshair = hudEls.crosshair || document.getElementById('crosshair'); if (crosshair) crosshair.style.display = 'none';
  pushFeed(`${targetAc.specs.name} READY — W/S THROTTLE, MOUSE DOWN = PITCH UP, A/D ROLL`, 'border-l-sky-400');
  if (targetAc.id === 'jet') hooks.mpWorldEvent({ t: 'jet_board' });
  return true;
}

export function isAircraftFlying() { return jetState.flying || jetPassenger; }

function getPassengerJetState() {
  if (!jetPassenger) return null;
  const flight = hooks.mpJetRemoteState();
  return flight?.flying && !flight.dead ? { ...flight, passenger: true, seat: 1 } : null;
}

function followPassengerJet(flight) {
  passengerFlight = flight;
  player.x = flight.x;
  player.y = flight.y;
  player.z = flight.z;
  player.vy = 0;
  player.pvx = 0;
  player.pvz = 0;
  player.grounded = true;
  player.peakAirY = player.y;
  const q = _q0.set(flight.qx || 0, flight.qy || 0, flight.qz || 0, flight.qw || 1);
  _vPassengerPos.set(flight.x, flight.y, flight.z);
  _vCamPos.set(0, 1.35, -1.5).applyQuaternion(q).add(_vPassengerPos);
  _vForward.set(0, 0, 1).applyQuaternion(q);
  camera.up.set(0, 1, 0);
  camera.position.copy(_vCamPos);
  camera.lookAt(flight.x + _vForward.x * 26, flight.y + 1.2 + _vForward.y * 26, flight.z + _vForward.z * 26);
  camera.fov = 72;
  camera.near = 0.14;
  camera.far = 760;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  fpRoot.visible = false;
}

export function endJetFlight() {
  saveActiveToRecord();
  jetState.flying = false;
  setNightVision(false);
  stopEngineAudio();
  clearJetKeys();
  gunTimerInternal = 0;
  const hud = hudEls.root || document.getElementById('jet-hud'); if (hud) hud.style.display = 'none';
  const crosshair = hudEls.crosshair || document.getElementById('crosshair'); if (crosshair) crosshair.style.display = '';
  camera.up.set(0, 1, 0); camera.rotation.z = 0; camera.fov = 72; camera.near = 0.14; camera.far = 760; camera.updateProjectionMatrix();
  for (const ac of aircraftFleet) {
    if (ac.mesh?.userData?.can) ac.mesh.userData.can.visible = true;
  }
}

function buildParachute() {
  const group = new THREE.Group();
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.75, side: THREE.DoubleSide, emissive: 0x0a1d4d, emissiveIntensity: 0.18 });
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(3.2, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.48), canopyMat);
  canopy.scale.y = 0.48;
  canopy.position.y = 4.2;
  group.add(canopy);

  const ropeMat = new THREE.LineBasicMaterial({ color: 0xf1f5f9, transparent: true, opacity: 0.78 });
  const ropePts = [];
  for (const sx of [-2.2, 2.2]) {
    for (const sz of [-2.2, 2.2]) {
      ropePts.push(new THREE.Vector3(sx, 3.7, sz), new THREE.Vector3(sx * 0.18, 0.15, sz * 0.18));
    }
  }
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ropePts), ropeMat));
  scene.add(group);
  return group;
}

export function leaveJet() {
  if (jetPassenger) {
    const flight = hooks.mpJetRemoteState() || passengerFlight;
    jetPassenger = false;
    gameState.inCar = false;
    gameState.activeCarIndex = -1;
    if (flight && flight.ground && (flight.speed || 0) < 12) {
      _vLeft.set(1, 0, 0).applyQuaternion(_q0.set(flight.qx || 0, flight.qy || 0, flight.qz || 0, flight.qw || 1));
      placePlayerAt(flight.x + _vLeft.x * 7, flight.z + _vLeft.z * 7, -_vLeft.x, -_vLeft.z);
      pushFeed('EXITED THE STRIKE JET', 'border-l-sky-400');
    } else if (flight) {
      chute = chute || buildParachute();
      chute.visible = true;
      chuteActive = true;
      player.x = flight.x;
      player.y = flight.y;
      player.z = flight.z;
      player.vy = -4;
      player.pvx = 0;
      player.pvz = 0;
      player.grounded = false;
      player.peakAirY = player.y;
      pushFeed('EJECTED — PARACHUTE DEPLOYED', 'border-l-sky-400');
    }
    passengerFlight = null;
    camera.up.set(0, 1, 0);
    camera.fov = 72;
    camera.near = 0.14;
    camera.far = 760;
    camera.updateProjectionMatrix();
    const crosshair = hudEls.crosshair || document.getElementById('crosshair');
    if (crosshair) crosshair.style.display = '';
    return;
  }
  const ac = activeAircraft || aircraftFleet[0];
  const exitOffset = ac.id === 'boeing' ? 9.5 : 7;
  if (jetState.ground && jetState.speed < 12) {
    endJetFlight(); jetState.speed = 0; jetState.throttle = 0;
    _vLeft.copy(X_LEFT).applyQuaternion(jetState.q);
    placePlayerAt(jetState.pos.x + _vLeft.x * exitOffset, jetState.pos.z + _vLeft.z * exitOffset, -_vLeft.x, -_vLeft.z);
    pushFeed(`EXITED THE ${ac.specs.name}`, 'border-l-sky-400');
    if (ac.id === 'jet') hooks.mpWorldEvent({ t: 'jet_exit', eject: false, x: jetState.pos.x, y: jetState.pos.y, z: jetState.pos.z });
  } else {
    boom(jetState.pos, 0.5);
    endJetFlight();
    ac.mesh.visible = false;
    ac.dead = 5;
    jetState.dead = 5;
    chute = chute || buildParachute(); chute.visible = true; chuteActive = true;
    player.x = jetState.pos.x; player.z = jetState.pos.z; player.y = jetState.pos.y; player.vy = -4; player.pvx = player.pvz = 0; player.grounded = false; player.peakAirY = player.y;
    jetState.speed = 0; jetState.throttle = 0; pushFeed('EJECTED — PARACHUTE DEPLOYED', 'border-l-sky-400');
    if (ac.id === 'jet') hooks.mpWorldEvent({ t: 'jet_exit', eject: true, x: jetState.pos.x, y: jetState.pos.y, z: jetState.pos.z });
  }
}

function getExplosionGeo() {
  if (!sharedExplosionGeo) sharedExplosionGeo = new THREE.SphereGeometry(1, 16, 12);
  return sharedExplosionGeo;
}

function getDebrisGeo() {
  if (!sharedDebrisGeo) sharedDebrisGeo = new THREE.BoxGeometry(1, 1, 1);
  return sharedDebrisGeo;
}

function getDebrisMats() {
  if (!debrisMats) {
    debrisMats = [
      material(0x4b5563, { metalness: 0.6, roughness: 0.4 }),
      material(0x1f2937),
      material(0xd92b2b)
    ];
  }
  return debrisMats;
}

function crashExplosion(position) {
  boom(position, 2.6);
  const expGeo = getExplosionGeo();
  for (let i = 0; i < 3; i++) {
    const offset = new THREE.Vector3((Math.random() - 0.5) * 9, Math.random() * 4.5, (Math.random() - 0.5) * 9);
    const p = position.clone().add(offset);
    scheduleTimeout(() => {
      const sub = new THREE.Mesh(expGeo, basic(i % 2 ? 0xff6a00 : 0xffbe3b, { transparent: true, opacity: 0.92, depthWrite: false }));
      sub.position.copy(p);
      scene.add(sub);
      effects.push({ mesh: sub, time: 0, life: 1.45, scale: 1.85 + Math.random() * 0.6 });
      [0xf97316, 0xef4444, 0x1f2937, 0x374151].forEach(c => spawnParticles(p.x, p.y, p.z, c, 14, 20));
      sfx.tone(95 - i * 15, 22, 1.1, 'sawtooth', 0.28);
    }, i * 140);
  }
  [0xf97316, 0xfacc15, 0xef4444, 0x1f2937, 0x111827].forEach(c => spawnParticles(position.x, position.y + 0.6, position.z, c, 22, 24));
  if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.origColor !== undefined) fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
  fxFlashLight.position.set(position.x, position.y + 3, position.z);
  fxFlashLight.intensity = fxFlashLight.userData.baseIntensity;
  const flashToken = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
  scheduleTimeout(() => { if (fxFlashLight.userData.flashToken === flashToken) fxFlashLight.intensity = 0; }, 420);

  const chunkGeo = getDebrisGeo();
  const chunkMats = getDebrisMats();
  for (let i = 0; i < 12; i++) {
    const chunk = new THREE.Mesh(chunkGeo, chunkMats[i % chunkMats.length]);
    chunk.scale.set(0.5 + Math.random() * 1.1, 0.25 + Math.random() * 0.4, 0.6 + Math.random() * 1.3);
    chunk.position.set(position.x + (Math.random() - 0.5) * 3, position.y + 1 + Math.random() * 2, position.z + (Math.random() - 0.5) * 3);
    const ang = Math.random() * Math.PI * 2;
    const spd = 10 + Math.random() * 22;
    const vel = new THREE.Vector3(Math.cos(ang) * spd, 10 + Math.random() * 18, Math.sin(ang) * spd);
    const rotVel = new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    scene.add(chunk);
    debris.push({ mesh: chunk, vel, rotVel, life: 2.6 + Math.random() * 0.8, smokeTimer: 0 });
  }
  sfx.tone(110, 20, 1.5, 'sawtooth', 0.36);
  sfx.tone(55, 16, 1.9, 'sine', 0.42);
  flashEdge('rgba(239,68,68,.65)');
}

function crash(message) {
  if (!jetState.flying) return;
  const ac = activeAircraft || aircraftFleet[0];
  const crashSite = jetState.pos.clone();
  crashExplosion(crashSite);
  endJetFlight();
  ac.mesh.visible = false;
  ac.dead = 6;
  jetState.dead = 6;
  jetState.crashPos.copy(crashSite);
  jetState.crashCamTimer = 2.2;
  if (ac.id === 'boeing') {
    placePlayerAt(ac.spawn.x - 16, ac.spawn.z, 1, 0);
    pushFeed(`${message} — AIRLINER CRASHED! NEW AIRLINER WILL ARRIVE AT LAX.`, 'border-l-rose-500');
  } else {
    hangarSpawn();
    pushFeed(`${message} — JET EXPLODED! NEW JET WILL BE READY AT THE BUNKER.`, 'border-l-rose-500');
    hooks.mpWorldEvent({ t: 'jet_crash', x: crashSite.x, y: crashSite.y, z: crashSite.z });
  }
}

export function damageJet(amount) {
  if (!jetState.flying) return;
  jetState.hull = Math.max(0, jetState.hull - amount * 0.8);
  flashEdge('rgba(239,68,68,.48)');
  if (jetState.hull <= 0) crash(`${jetState.specs.name} DESTROYED`);
}

function rayHit(origin, direction, maxDistance, hitEntities = false) {
  let best = maxDistance;

  const ctx = getRapierCtx();
  if (ctx && typeof ctx.world.castRay === 'function') {
    try {
      const ray = new ctx.R.Ray(
        { x: origin.x, y: origin.y, z: origin.z },
        { x: direction.x, y: direction.y, z: direction.z }
      );
      const excludeCol = activeAircraft && activeAircraft._rapierCol ? activeAircraft._rapierCol : undefined;
      const rHit = ctx.world.castRay(ray, best, true, undefined, undefined, excludeCol);
      const toi = rHit ? (rHit.timeOfImpact ?? rHit.toi) : null;
      if (Number.isFinite(toi) && toi > 0.05 && toi < best) {
        best = toi;
      }
    } catch (_) {}
  }

  for (const b of worldBoxes) {
    if ((b.type && b.type !== 'solid') || b.solid === false) continue;
    if (b.maxY - b.minY < 1.5) continue;
    let t0 = 0, t1 = best, ok = true;
    for (let k = 0; k < 3 && ok; k++) {
      const o = k === 0 ? origin.x : k === 1 ? origin.y : origin.z, d = k === 0 ? direction.x : k === 1 ? direction.y : direction.z;
      const lo = k === 0 ? b.minX : k === 1 ? b.minY : b.minZ, hi = k === 0 ? b.maxX : k === 1 ? b.maxY : b.maxZ;
      if (Math.abs(d) < 1e-8) { if (o < lo || o > hi) ok = false; }
      else { let a = (lo - o) / d, c = (hi - o) / d; if (a > c) [a, c] = [c, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, c); if (t0 > t1) ok = false; }
    }
    if (ok && t0 < best) best = t0;
  }

  if (hitEntities) {
    const checkEntitySphere = (ex, ey, ez, radius) => {
      const dx = ex - origin.x, dy = ey - origin.y, dz = ez - origin.z;
      const proj = dx * direction.x + dy * direction.y + dz * direction.z;
      if (proj <= 0 || proj >= best) return;
      const distSq = (dx * dx + dy * dy + dz * dz) - proj * proj;
      if (distSq <= radius * radius) best = proj;
    };
    for (const n of npcs) {
      if (n.spawned === false) continue;
      const ey = (typeof n.y === 'number' ? n.y : groundHeight(n.x, n.z)) + 1.0;
      checkEntitySphere(n.x, ey, n.z, 1.3);
    }
    for (const c of AO.cops) {
      if (c.hp <= 0) continue;
      const ey = (typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z)) + 1.0;
      checkEntitySphere(c.x, ey, c.z, 1.3);
    }
    for (const c of AO.cars) {
      if (c.hp <= 0) continue;
      const ey = (typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z)) + 1.1;
      checkEntitySphere(c.x, ey, c.z, 2.6);
    }
  }

  let previous = 0;
  for (let s = 6; s <= best + 6; s += 6) {
    const end = Math.min(s, best);
    if (origin.y + direction.y * end < groundHeight(origin.x + direction.x * end, origin.z + direction.z * end)) {
      let lo = previous, hi = end;
      for (let i = 0; i < 6; i++) {
        const m = (lo + hi) / 2;
        if (origin.y + direction.y * m < groundHeight(origin.x + direction.x * m, origin.z + direction.z * m)) hi = m;
        else lo = m;
      }
      return hi;
    }
    previous = end;
    if (end >= best) break;
  }
  return best;
}

function impact(x, y, z) {
  spawnParticles(x, y + 0.3, z, 0xffb347, 4, 6);
  if (Math.random() < 0.3) spawnParticles(x, y + 0.2, z, 0x8a7a66, 3, 4);
  for (const n of npcs) {
    if (n.spawned === false) continue;
    const ny = typeof n.y === 'number' ? n.y : groundHeight(n.x, n.z);
    if (Math.hypot(n.x - x, n.z - z) < 3.4 && Math.abs(ny - y) < 6) {
      damageNpc(n, 30, Math.atan2(n.x - x, n.z - z));
    }
  }
  for (const c of AO.cops.slice()) {
    if (c.hp <= 0) continue;
    const cy = typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z);
    if (Math.hypot(c.x - x, c.z - z) < 3.4 && Math.abs(cy - y) < 6) hurtCop(c, 34);
  }
  for (const c of AO.cars) {
    if (c.hp <= 0) continue;
    const cy = typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z);
    if (Math.hypot(c.x - x, c.z - z) < 4.5 && Math.abs(cy - y) < 6) {
      c.hp -= 40;
      spawnParticles(c.x, cy + 1, c.z, 0xf97316, 5, 6);
    }
  }
  if (typeof hooks.damageVehicle === 'function') {
    hooks.damageVehicle(x, y, z, 4.5, 35);
  }
}

function getTracer() {
  if (!tracerMat) {
    tracerMat = new THREE.LineBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.9 });
    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      const positions = new Float32Array(6);
      const geo = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(positions, 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', attr);
      const line = new THREE.Line(geo, tracerMat);
      line.visible = false;
      line.frustumCulled = false;
      worldRoot.add(line);
      tracerPool.push({ line, geo, attr, positions, life: 0 });
    }
  }
  const item = tracerPool[tracerCursor];
  tracerCursor = (tracerCursor + 1) % TRACER_POOL_SIZE;
  return item;
}

let gunTimerInternal = 0;
function fireCannon(dt) {
  if (!jetState.specs.hasWeapons) return;
  gunTimerInternal -= dt;
  if (gunTimerInternal > 0) return;
  gunTimerInternal = 1 / 17;
  jetState.muzzle = 0.05;
  for (const s of [-1, 1]) {
    _vOrigin.set(s * 1.15, -0.15, 2.8).applyQuaternion(jetState.q).add(jetState.pos);
    _vDir.copy(Z_FORWARD).applyQuaternion(jetState.q);
    _vDir.x += (Math.random() - 0.5) * 0.008;
    _vDir.y += (Math.random() - 0.5) * 0.008;
    _vDir.normalize();
    const distance = rayHit(_vOrigin, _vDir, 900, true);
    _vStart.copy(_vOrigin).addScaledVector(_vDir, Math.min(14, distance));
    _vEnd.copy(_vOrigin).addScaledVector(_vDir, Math.min(distance, 170));
    const tr = getTracer();
    const p = tr.positions;
    p[0] = _vStart.x; p[1] = _vStart.y; p[2] = _vStart.z;
    p[3] = _vEnd.x;   p[4] = _vEnd.y;   p[5] = _vEnd.z;
    tr.attr.needsUpdate = true;
    tr.line.visible = true;
    tr.life = 0.07;
    if (distance < 900) {
      _vHitPos.copy(_vOrigin).addScaledVector(_vDir, distance);
      impact(_vHitPos.x, _vHitPos.y, _vHitPos.z);
    }
  }
  playJetShootSound();
}

function makeBombMesh() {
  if (!sharedBombMat) {
    sharedBombMat = material(0x3a4234, { metalness: 0.4, roughness: 0.5 });
    sharedBombBodyGeo = new THREE.CylinderGeometry(0.38, 0.38, 2.6, 12);
    sharedBombBodyGeo.rotateX(Math.PI / 2);
    sharedBombConeGeo = new THREE.ConeGeometry(0.38, 1, 12);
    sharedBombConeGeo.rotateX(Math.PI / 2);
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(sharedBombBodyGeo, sharedBombMat));
  const cone = new THREE.Mesh(sharedBombConeGeo, sharedBombMat);
  cone.position.z = 1.8;
  group.add(cone);
  return group;
}

export function spawnNetBomb(x, y, z, vx, vy, vz) {
  const group = makeBombMesh();
  const position = new THREE.Vector3(x, y, z), velocity = new THREE.Vector3(vx, vy, vz);
  group.position.copy(position);
  scene.add(group);
  bombs.push({ mesh: group, position, velocity, life: 0 });
}

export function dropNuke() {
  if (!jetState.flying) return false;
  if (!jetState.specs.hasWeapons) {
    pushFeed('COMMERCIAL AIRLINER IS NOT EQUIPPED WITH WEAPONS', 'border-l-amber-400');
    return false;
  }
  if (jetState.nukes <= 0) { pushFeed('OUT OF NUKES — LAND AT THE AURA AIR BUNKER OR LAX TO REARM', 'border-l-amber-400'); return false; }
  if (jetState.nukeCooldown > 0) return false;
  jetState.nukes--; jetState.nukeCooldown = 1.5;
  _vOrigin.set(0, -1.9, 0.6).applyQuaternion(jetState.q).add(jetState.pos);
  _vDir.copy(Z_FORWARD).applyQuaternion(jetState.q).multiplyScalar(jetState.speed);
  spawnNetBomb(_vOrigin.x, _vOrigin.y, _vOrigin.z, _vDir.x, _vDir.y, _vDir.z);
  hooks.mpWorldEvent({ t: 'nuke', x: _vOrigin.x, y: _vOrigin.y, z: _vOrigin.z, vx: _vDir.x, vy: _vDir.y, vz: _vDir.z });
  sfx.tone(1700, 400, 3, 'sine', 0.05); pushFeed('☢ NUKE AWAY — GET CLEAR!', 'border-l-red-500'); return true;
}

function boom(position, scale, particleCount = 8) {
  while (effects.length >= 24) {
    const oldFx = effects.shift();
    scene.remove(oldFx.mesh);
    if (oldFx.mesh.material) oldFx.mesh.material.dispose();
  }
  const mesh = new THREE.Mesh(getExplosionGeo(), basic(0xff9a2a, { transparent: true, opacity: 0.95, depthWrite: false }));
  mesh.position.copy(position);
  scene.add(mesh);
  effects.push({ mesh, time: 0, life: 1.3, scale });
  if (typeof spawnParticles === 'function' && particleCount > 0) {
    [0xf97316, 0xfacc15, 0xef4444, 0x4b5563].forEach(c => spawnParticles(position.x, position.y, position.z, c, particleCount, 16));
  }
  if (sfx && typeof sfx.tone === 'function') {
    sfx.tone(130, 25, 1.2, 'sawtooth', 0.3);
    sfx.tone(70, 20, 1.6, 'sine', 0.35);
  }
}

function setNightVision(on) {
  if (nvOn === on) return;
  nvOn = on;
  if (canvas && canvas.style) {
    canvas.style.filter = on ? 'grayscale(1) brightness(2.2) contrast(1.12)' : '';
  }
}

function triggerWorldShake(power, duration) {
  const cur = nukeShakeActive && nukeShakeLife > 0
    ? nukeShakePower * Math.max(0, 1 - nukeShakeTime / nukeShakeLife)
    : 0;
  nukeShakePower = Math.max(cur, power);
  nukeShakeLife = Math.max(nukeShakeActive ? Math.max(0, nukeShakeLife - nukeShakeTime) : 0, duration);
  nukeShakeTime = 0;
  nukeShakeActive = true;
}

function getCurrentShake() {
  if (!nukeShakeActive || nukeShakeLife <= 0) return 0;
  const k = Math.max(0, 1 - nukeShakeTime / nukeShakeLife);
  return nukeShakePower * Math.pow(k, 1.35);
}

function ensureNukePool() {
  if (nukeWavePool.length === 0) {
    for (let i = 0; i < NUKE_WAVE_POOL_SIZE; i++) {
      const domeGeo = new THREE.SphereGeometry(1, 20, 12);
      const domeMat = new THREE.MeshBasicMaterial({
        color: 0xfff6d1,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false
      });
      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.frustumCulled = false;
      dome.scale.setScalar(0.1);
      dome.renderOrder = 12;
      dome.visible = true; // Pre-warm shader once at load
      scene.add(dome);

      const ringGeo = new THREE.RingGeometry(0.72, 1.0, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd266,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.frustumCulled = false;
      ring.scale.setScalar(0.1);
      ring.renderOrder = 11;
      ring.visible = true;
      scene.add(ring);

      nukeWavePool.push({
        dome, domeGeo, domeMat,
        ring, ringGeo, ringMat,
        active: false,
        warmupFrames: 2,
        time: 0,
        life: 2.6
      });
    }
  }
  if (!nukeFlashEl && typeof document !== 'undefined' && document.body) {
    nukeFlashEl = document.createElement('div');
    nukeFlashEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:35;display:none;opacity:0;background:radial-gradient(circle,#ffffff 0%,#fff6cc 45%,#ffd266 100%);will-change:opacity;';
    document.body.appendChild(nukeFlashEl);
  }
}

function hideNukeEffects() {
  for (const w of nukeWavePool) {
    w.active = false;
    w.time = 0;
    w.dome.visible = false;
    w.domeMat.opacity = 0;
    w.ring.visible = false;
    w.ringMat.opacity = 0;
  }
  nukeFlashOpacity = 0;
  nukeFlashTime = 0;
  if (nukeFlashEl) {
    nukeFlashEl.style.opacity = '0';
    nukeFlashEl.style.display = 'none';
  }
  nukeShakeActive = false;
  nukeShakePower = 0;
  nukeShakeTime = 0;
  nukeShakeLife = 0;
  if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === nukeLightToken) {
    fxFlashLight.intensity = 0;
    if (fxFlashLight.userData.origColor !== undefined) {
      fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
    }
  }
}

function spawnNukeWave(position) {
  ensureNukePool();
  const w = nukeWavePool[nukeWaveCursor];
  nukeWaveCursor = (nukeWaveCursor + 1) % nukeWavePool.length;
  w.active = true;
  w.warmupFrames = 0;
  w.time = 0;
  w.life = 2.6;
  w.dome.position.copy(position);
  w.dome.scale.setScalar(20);
  w.domeMat.opacity = 0.9;
  w.dome.visible = true;
  const ry = Math.max(position.y, groundHeight(position.x, position.z) + 1.5);
  w.ring.position.set(position.x, ry, position.z);
  w.ring.scale.setScalar(24);
  w.ringMat.opacity = 0.85;
  w.ring.visible = true;

  // Full-viewport white-gold flash overlay
  nukeFlashTime = 0;
  nukeFlashLife = 2.2;
  nukeFlashOpacity = 0.96;
  if (nukeFlashEl) {
    nukeFlashEl.style.display = 'block';
    nukeFlashEl.style.opacity = '0.96';
  }

  // Reuse existing fxFlashLight instead of adding a new PointLight (avoids shader recompile crash)
  if (fxFlashLight) {
    if (!fxFlashLight.userData) fxFlashLight.userData = {};
    if (fxFlashLight.userData.origColor === undefined) {
      fxFlashLight.userData.origColor = fxFlashLight.color.getHex();
    }
    fxFlashLight.color.setHex(0xfff5d6);
    fxFlashLight.position.set(position.x, position.y + 30, position.z);
    nukeLightPeak = Math.max(fxFlashLight.userData.baseIntensity || 2800, 2800);
    fxFlashLight.intensity = nukeLightPeak;
    nukeLightToken = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
  }

  triggerWorldShake(1.0, 2.8);
  if (typeof flashEdge === 'function') flashEdge('rgba(255,255,255,.95)');
  if (sfx && typeof sfx.tone === 'function') {
    sfx.tone(64, 16, 2.4, 'sine', 0.5);
    sfx.tone(110, 24, 1.8, 'sawtooth', 0.25);
  }
}

function updateNukeEffects(dt) {
  for (const w of nukeWavePool) {
    if (w.warmupFrames > 0) {
      w.warmupFrames--;
      if (w.warmupFrames <= 0 && !w.active) {
        w.dome.visible = false;
        w.ring.visible = false;
      }
      continue;
    }
    if (!w.active) continue;
    w.time += dt;
    const k = Math.min(1, w.time / w.life);
    const ease = 1 - Math.pow(1 - k, 2.1);
    w.dome.scale.setScalar(20 + 1630 * ease);
    w.domeMat.opacity = Math.max(0, 0.9 * (1 - k * k));
    w.ring.scale.setScalar(24 + 1780 * ease);
    w.ringMat.opacity = Math.max(0, 0.85 * (1 - k));
    if (k >= 1) {
      w.active = false;
      w.dome.visible = false;
      w.ring.visible = false;
    }
  }

  if (nukeFlashOpacity > 0) {
    nukeFlashTime += dt;
    const fk = Math.min(1, nukeFlashTime / nukeFlashLife);
    nukeFlashOpacity = Math.max(0, 0.96 * Math.pow(1 - fk, 1.8));
    if (nukeFlashEl) {
      nukeFlashEl.style.opacity = String(nukeFlashOpacity);
      if (nukeFlashOpacity <= 0.002) {
        nukeFlashEl.style.display = 'none';
        nukeFlashOpacity = 0;
      }
    }
    if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === nukeLightToken) {
      fxFlashLight.intensity = Math.max(0, nukeLightPeak * Math.max(0, 1 - fk));
      if (fk >= 1 && fxFlashLight.userData.origColor !== undefined) {
        fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
      }
    }
  }

  if (nukeShakeActive) {
    nukeShakeTime += dt;
    if (nukeShakeTime >= nukeShakeLife) {
      nukeShakeActive = false;
      nukeShakePower = 0;
      nukeShakeTime = 0;
      nukeShakeLife = 0;
    }
  }
}

function detonateBomb(position) {
  const radius = 280;
  try { boom(position, 2.4, 8); } catch (_) {}
  try { spawnNukeWave(position); } catch (_) {}
  if (Array.isArray(npcs)) {
    for (const n of npcs.slice()) {
      if (!n || n.spawned === false || !Number.isFinite(n.x) || !Number.isFinite(n.z)) continue;
      const ny = typeof n.y === 'number' && Number.isFinite(n.y) ? n.y : groundHeight(n.x, n.z);
      if (Math.hypot(n.x - position.x, ny - position.y, n.z - position.z) < radius) {
        try { damageNpc(n, 1000, Math.atan2(n.x - position.x, n.z - position.z)); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cops)) {
    for (const c of AO.cops.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - position.x, cy - position.y, c.z - position.z) < radius) {
        try { hurtCop(c, 1000); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cars)) {
    for (const c of AO.cars.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - position.x, cy - position.y, c.z - position.z) < radius) {
        c.hp = 0;
      }
    }
  }
  // Kill any player caught in the blast. The pilot is airborne, but an ejected
  // or on-foot player inside the radius is not spared; remote players are
  // resolved by the multiplayer layer from the broadcast nuke event.
  if (!jetState.flying && player && player.y > -1.2 &&
      Math.hypot(player.x - position.x, player.y - position.y, player.z - position.z) < radius) {
    try { if (typeof hooks.hurtPlayer === 'function') hooks.hurtPlayer(1000); } catch (_) {}
    try { if (typeof hooks.killPlayer === 'function') hooks.killPlayer(); } catch (_) {}
  }
}

function ensureMissileAssets() {
  if (sharedMissileBodyGeo) return;
  sharedMissileBodyGeo = new THREE.CylinderGeometry(0.16, 0.16, 3.0, 8);
  sharedMissileBodyGeo.rotateX(Math.PI / 2);
  sharedMissileConeGeo = new THREE.ConeGeometry(0.16, 0.9, 8);
  sharedMissileConeGeo.rotateX(Math.PI / 2);
  sharedMissileExhaustGeo = new THREE.ConeGeometry(0.22, 1.8, 8);
  sharedMissileExhaustGeo.rotateX(-Math.PI / 2);
  sharedMissileBodyMat = material(0xe5e7eb, { metalness: 0.5, roughness: 0.35 });
  sharedMissileConeMat = material(0xdc2626, { metalness: 0.35, roughness: 0.4 });
  sharedMissileExhaustMat = basic(0xffa033, { transparent: true, opacity: 0.9, depthWrite: false });
}

function makeMissileMesh() {
  ensureMissileAssets();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(sharedMissileBodyGeo, sharedMissileBodyMat));
  const cone = new THREE.Mesh(sharedMissileConeGeo, sharedMissileConeMat);
  cone.position.z = 1.95;
  group.add(cone);
  const flame = new THREE.Mesh(sharedMissileExhaustGeo, sharedMissileExhaustMat);
  flame.position.z = -2.4;
  group.add(flame);
  return group;
}

function detonateMissile(pos) {
  const radius = 22;
  try { boom(pos, 1.35, 5); } catch (_) {}
  if (fxFlashLight && nukeFlashOpacity <= 0.08) {
    if (!fxFlashLight.userData) fxFlashLight.userData = {};
    if (fxFlashLight.userData.origColor === undefined) {
      fxFlashLight.userData.origColor = fxFlashLight.color.getHex();
    }
    fxFlashLight.color.setHex(0xffb347);
    fxFlashLight.position.set(pos.x, pos.y + 4, pos.z);
    fxFlashLight.intensity = fxFlashLight.userData.baseIntensity || 1600;
    const tok = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
    scheduleTimeout(() => {
      if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === tok) {
        fxFlashLight.intensity = 0;
        if (fxFlashLight.userData.origColor !== undefined) {
          fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
        }
      }
    }, 180);
  }
  triggerWorldShake(0.32, 0.45);
  if (Array.isArray(npcs)) {
    for (const n of npcs.slice()) {
      if (!n || n.spawned === false || !Number.isFinite(n.x) || !Number.isFinite(n.z)) continue;
      const ny = typeof n.y === 'number' && Number.isFinite(n.y) ? n.y : groundHeight(n.x, n.z);
      if (Math.hypot(n.x - pos.x, ny - pos.y, n.z - pos.z) < radius) {
        try { damageNpc(n, 250, Math.atan2(n.x - pos.x, n.z - pos.z)); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cops)) {
    for (const c of AO.cops.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - pos.x, cy - pos.y, c.z - pos.z) < radius) {
        try { hurtCop(c, 250); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cars)) {
    for (const c of AO.cars.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - pos.x, cy - pos.y, c.z - pos.z) < radius) {
        c.hp = Math.max(0, c.hp - 250);
      }
    }
  }
  if (typeof hooks.damageVehicle === 'function') {
    try { hooks.damageVehicle(pos.x, pos.y, pos.z, radius, 250); } catch (_) {}
  }
}

export function fireMissile() {
  if (!jetState.flying) return false;
  if (!jetState.specs.hasWeapons) {
    pushFeed('COMMERCIAL AIRLINER IS NOT EQUIPPED WITH WEAPONS', 'border-l-amber-400');
    return false;
  }
  if (missileCooldown > 0) return false;
  missileCooldown = 0.22;
  missileSide = -missileSide;

  while (missiles.length >= MAX_MISSILES) {
    const oldest = missiles.shift();
    scene.remove(oldest.mesh);
  }

  _vMissileOffset.set(missileSide * 6.25, -0.15, 2.8).applyQuaternion(jetState.q).add(jetState.pos);
  const pos = _vMissileOffset.clone();
  const dir = Z_FORWARD.clone().applyQuaternion(jetState.q).normalize();
  const speed = Math.max(280, jetState.speed + 240);

  const mesh = makeMissileMesh();
  mesh.position.copy(pos);
  mesh.quaternion.setFromUnitVectors(Z_FORWARD, dir);
  scene.add(mesh);

  missiles.push({ mesh, pos, dir, speed, life: 0, maxLife: 3.0, smokeTimer: 0 });
  if (sfx && typeof sfx.tone === 'function') {
    sfx.tone(950, 260, 0.35, 'sawtooth', 0.14);
    sfx.tone(420, 120, 0.42, 'triangle', 0.12);
  }
  return true;
}

function updateMissiles(dt) {
  for (let i = missiles.length - 1; i >= 0; i--) {
    const m = missiles[i];
    m.life += dt;
    if (!Number.isFinite(m.pos.x) || !Number.isFinite(m.pos.y) || !Number.isFinite(m.pos.z) || m.pos.y < -150) {
      scene.remove(m.mesh);
      missiles.splice(i, 1);
      continue;
    }
    const stepDist = m.speed * dt;
    if (stepDist > 0) {
      const hit = rayHit(m.pos, m.dir, stepDist, true);
      if (hit < stepDist) {
        _vMissileImpact.copy(m.pos).addScaledVector(m.dir, hit);
        const impactPos = _vMissileImpact.clone();
        scene.remove(m.mesh);
        missiles.splice(i, 1);
        detonateMissile(impactPos);
        continue;
      }
      _vMissileMove.copy(m.dir).multiplyScalar(stepDist);
      m.pos.add(_vMissileMove);
      m.mesh.position.copy(m.pos);
    }
    m.smokeTimer -= dt;
    if (m.smokeTimer <= 0) {
      m.smokeTimer = 0.045;
      if (typeof spawnParticles === 'function') {
        spawnParticles(m.pos.x, m.pos.y, m.pos.z, Math.random() < 0.35 ? 0xffa033 : 0xd1d5db, 1, 2);
      }
    }
    if (m.life >= m.maxLife) {
      const endPos = m.pos.clone();
      scene.remove(m.mesh);
      missiles.splice(i, 1);
      detonateMissile(endPos);
    }
  }
}

function ensureGoldFlashPool() {
  if (goldFlash) return goldFlash;
  const sphereGeo = new THREE.SphereGeometry(1, 18, 10);
  const sphereMat = new THREE.MeshBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.BackSide,
    fog: false
  });
  const sphere = new THREE.Mesh(sphereGeo, sphereMat);
  sphere.frustumCulled = false;
  sphere.scale.setScalar(0.1);
  sphere.renderOrder = 10;
  sphere.visible = true;
  scene.add(sphere);

  const ringGeo = new THREE.CylinderGeometry(1, 1, 120, 24, 1, true);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x60a5fa,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
    fog: false
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.frustumCulled = false;
  ring.scale.set(0.1, 1, 0.1);
  ring.renderOrder = 9;
  ring.visible = true;
  scene.add(ring);

  let flashEl = null;
  if (typeof document !== 'undefined' && document.body) {
    flashEl = document.createElement('div');
    flashEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:30;display:none;opacity:0;background:#ffe89e;will-change:opacity;';
    document.body.appendChild(flashEl);
  }

  goldFlash = {
    sphere, sphereGeo, sphereMat,
    ring, ringGeo, ringMat,
    flashEl,
    active: false,
    warmupFrames: 2,
    time: 0,
    life: 1.35,
    lightToken: -1,
    lightPeak: 1600
  };
  return goldFlash;
}

function spawnGoldWorldFlash(position) {
  const gf = ensureGoldFlashPool();
  gf.active = true;
  gf.warmupFrames = 0;
  gf.time = 0;
  gf.sphere.position.copy(position);
  gf.sphere.scale.setScalar(12);
  gf.sphereMat.opacity = 0.52;
  gf.sphere.visible = true;
  gf.ring.position.copy(position);
  gf.ring.scale.set(16, 1, 16);
  gf.ringMat.opacity = 0.45;
  gf.ring.visible = true;
  if (gf.flashEl) {
    gf.flashEl.style.display = 'block';
    gf.flashEl.style.opacity = '0.55';
  }
  if (fxFlashLight) {
    if (!fxFlashLight.userData) fxFlashLight.userData = {};
    if (fxFlashLight.userData.origColor === undefined) {
      fxFlashLight.userData.origColor = fxFlashLight.color.getHex();
    }
    fxFlashLight.color.setHex(0xffdf70);
    fxFlashLight.position.copy(position);
    gf.lightPeak = Math.max(fxFlashLight.userData.baseIntensity || 1600, 1600);
    fxFlashLight.intensity = gf.lightPeak;
    gf.lightToken = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
  }
  flashEdge('rgba(255,215,64,.8)');
}

function hideGoldFlash() {
  if (!goldFlash) return;
  goldFlash.active = false;
  goldFlash.time = 0;
  goldFlash.sphere.visible = false;
  goldFlash.sphereMat.opacity = 0;
  goldFlash.ring.visible = false;
  goldFlash.ringMat.opacity = 0;
  if (goldFlash.flashEl) {
    goldFlash.flashEl.style.opacity = '0';
    goldFlash.flashEl.style.display = 'none';
  }
  if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === goldFlash.lightToken) {
    fxFlashLight.intensity = 0;
    if (fxFlashLight.userData.origColor !== undefined) {
      fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
    }
  }
}

function updateGoldFlash(dt) {
  if (!goldFlash) return;
  if (goldFlash.warmupFrames > 0) {
    goldFlash.warmupFrames--;
    if (goldFlash.warmupFrames <= 0 && !goldFlash.active) {
      goldFlash.sphere.visible = false;
      goldFlash.ring.visible = false;
    }
    return;
  }
  if (!goldFlash.active) return;
  goldFlash.time += dt;
  const k = Math.min(1, goldFlash.time / goldFlash.life);
  const easeOut = 1 - Math.pow(1 - k, 2.2);
  goldFlash.sphere.scale.setScalar(12 + 2800 * easeOut);
  goldFlash.sphereMat.opacity = Math.max(0, 0.52 * (1 - k));
  const rr = 16 + 3000 * easeOut;
  goldFlash.ring.scale.set(rr, 1, rr);
  goldFlash.ringMat.opacity = Math.max(0, 0.45 * (1 - k));
  if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === goldFlash.lightToken) {
    fxFlashLight.intensity = Math.max(0, goldFlash.lightPeak * (1 - Math.min(1, k * 2.0)));
  }
  if (goldFlash.flashEl) {
    const op = Math.max(0, 0.55 * (1 - Math.min(1, k * 3.6)));
    goldFlash.flashEl.style.opacity = String(op);
    if (op <= 0.001) goldFlash.flashEl.style.display = 'none';
  }
  if (k >= 1) hideGoldFlash();
}

function setJetGold(on, withFlash = true) {
  goldJetActive = !!on;
  const paintMats = jet && jet.userData ? jet.userData.paintMats : null;
  const whiteTex = jet && jet.userData ? jet.userData.whiteTex : null;
  if (paintMats) {
    for (const entry of paintMats) {
      const m = entry.mat;
      if (goldJetActive) {
        m.color.setHex(entry.gold.color);
        if (m.emissive) m.emissive.setHex(entry.gold.emissive);
        if ('emissiveIntensity' in m) m.emissiveIntensity = entry.gold.emissiveIntensity;
        m.metalness = entry.gold.metalness;
        m.roughness = entry.gold.roughness;
        if (entry.hasMaps && whiteTex) {
          m.metalnessMap = whiteTex;
          m.roughnessMap = whiteTex;
        }
        if ('envMapIntensity' in m) m.envMapIntensity = entry.gold.envMapIntensity;
      } else {
        m.color.setHex(entry.origColor);
        if (m.emissive) m.emissive.setHex(entry.origEmissive);
        if ('emissiveIntensity' in m) m.emissiveIntensity = entry.origEmissiveIntensity;
        m.metalness = entry.origMetalness;
        m.roughness = entry.origRoughness;
        if (entry.hasMaps) {
          m.metalnessMap = entry.origMetalnessMap;
          m.roughnessMap = entry.origRoughnessMap;
        }
        if ('envMapIntensity' in m) m.envMapIntensity = entry.origEnvMapIntensity;
      }
    }
  }
  const blades = jet && jet.userData ? jet.userData.flameBlades : null;
  if (blades && blades.length) {
    const useBlue = goldJetActive && flameTexturesBlue.length > 0;
    const texSet = useBlue ? flameTexturesBlue : flameTextures;
    const blueTints = [0xffffff, 0x93c5fd, 0xdbeafe];
    for (let i = 0; i < blades.length; i++) {
      const blade = blades[i];
      if (texSet.length) {
        blade.texIdx = i % texSet.length;
        blade.mat.map = texSet[blade.texIdx];
      }
      blade.mat.color.setHex(goldJetActive ? blueTints[i % blueTints.length] : (blade.origTint ?? 0xffffff));
    }
  }
  if (withFlash) {
    if (goldJetActive) {
      spawnGoldWorldFlash(jetState.pos);
      [0xffd700, 0xfacc15, 0x38bdf8, 0x60a5fa].forEach(c => spawnParticles(jetState.pos.x, jetState.pos.y, jetState.pos.z, c, 4, 20));
      sfx.tone(523.25, 1046.5, 0.55, 'triangle', 0.22);
      sfx.tone(783.99, 1567.98, 0.75, 'sine', 0.16);
      pushFeed('METALLIC GOLD JET \u2014 BLUE THRUSTERS ENGAGED', 'border-l-amber-400');
    } else {
      sfx.tone(440, 220, 0.28, 'sine', 0.12);
      pushFeed('STANDARD STEALTH LIVERY RESTORED', 'border-l-sky-400');
    }
  }
}

function initJetSmoke() {
  if (smokeMesh) return smokeMesh;
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x101116,
    transparent: true,
    opacity: 0.48,
    depthWrite: false
  });
  smokeMesh = new THREE.InstancedMesh(geo, mat, SMOKE_POOL_SIZE);
  smokeMesh.frustumCulled = false;
  smokeMesh.castShadow = false;
  smokeMesh.receiveShadow = false;
  smokeMesh.renderOrder = 1;
  for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
    smokeMesh.setMatrixAt(i, _smokeZero);
    smokeLife[i] = 0;
    smokeAge[i] = 0;
  }
  smokeMesh.instanceMatrix.needsUpdate = true;
  smokeActiveCount = 0;
  smokeCursor = 0;
  smokeEmitTimer = 0;
  scene.add(smokeMesh);
  return smokeMesh;
}

function resetJetSmoke() {
  smokeActiveCount = 0;
  smokeCursor = 0;
  smokeEmitTimer = 0;
  if (!smokeMesh) return;
  for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
    smokeLife[i] = 0;
    smokeAge[i] = 0;
    smokeMesh.setMatrixAt(i, _smokeZero);
  }
  smokeMesh.instanceMatrix.needsUpdate = true;
}

function spawnJetSmokePuff(hovering) {
  const i = smokeCursor;
  smokeCursor = (smokeCursor + 1) % SMOKE_POOL_SIZE;
  if (smokeLife[i] <= 0) smokeActiveCount++;
  smokeNozzleSide = -smokeNozzleSide;
  _smokeOffset.set(
    smokeNozzleSide * 0.72 + (Math.random() - 0.5) * 0.35,
    -0.05 + (Math.random() - 0.5) * 0.25,
    -8.8
  ).applyQuaternion(jetState.q);
  smokePx[i] = jetState.pos.x + _smokeOffset.x;
  smokePy[i] = jetState.pos.y + _smokeOffset.y;
  smokePz[i] = jetState.pos.z + _smokeOffset.z;
  smokeVx[i] = (Math.random() - 0.5) * 2.0;
  smokeVy[i] = hovering ? (1.8 + Math.random() * 1.4) : (0.6 + Math.random() * 1.2);
  smokeVz[i] = (Math.random() - 0.5) * 2.0;
  smokeAge[i] = 0;
  smokeLife[i] = hovering ? 2.5 : 2.3;
  smokeSize[i] = (hovering ? 0.95 : 1.15) + Math.random() * 0.35;
  smokeRx[i] = Math.random() * Math.PI * 2;
  smokeRy[i] = Math.random() * Math.PI * 2;
  smokeSpin[i] = (Math.random() - 0.5) * 1.4;
}

function updateJetSmoke(dt, emitting) {
  if (!smokeMesh) return;
  let dirty = false;
  if (emitting) {
    const moving = jetState.speed > 12;
    const airborneHover = !jetState.ground && !moving;
    const groundIdle = jetState.ground && jetState.speed < 2 && jetState.throttle < 0.03;
    if (!groundIdle) {
      smokeEmitTimer -= dt;
      const interval = moving ? 0.026 : (airborneHover ? 0.14 : 0.09);
      if (smokeEmitTimer <= 0) {
        smokeEmitTimer = interval;
        spawnJetSmokePuff(!moving);
        dirty = true;
      }
    }
  }
  if (smokeActiveCount === 0 && !dirty) return;
  for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
    const life = smokeLife[i];
    if (life <= 0) continue;
    const age = smokeAge[i] + dt;
    if (age >= life) {
      smokeLife[i] = 0;
      smokeAge[i] = 0;
      smokeActiveCount = Math.max(0, smokeActiveCount - 1);
      smokeMesh.setMatrixAt(i, _smokeZero);
      dirty = true;
      continue;
    }
    smokeAge[i] = age;
    smokePx[i] += smokeVx[i] * dt;
    smokePy[i] += smokeVy[i] * dt;
    smokePz[i] += smokeVz[i] * dt;
    smokeRx[i] += smokeSpin[i] * dt;
    smokeRy[i] += smokeSpin[i] * 0.7 * dt;
    const k = age / life;
    let mult;
    if (k < 0.14) mult = 0.5 + (k / 0.14) * 0.5;
    else if (k < 0.65) mult = 1.0 + ((k - 0.14) / 0.51) * 1.15;
    else mult = 2.15 * Math.max(0, 1 - (k - 0.65) / 0.35);
    const s = smokeSize[i] * mult;
    _smokePos.set(smokePx[i], smokePy[i], smokePz[i]);
    _smokeEuler.set(smokeRx[i], smokeRy[i], 0);
    _smokeQuat.setFromEuler(_smokeEuler);
    _smokeScale.setScalar(s);
    _smokeM4.compose(_smokePos, _smokeQuat, _smokeScale);
    smokeMesh.setMatrixAt(i, _smokeM4);
    dirty = true;
  }
  if (dirty) smokeMesh.instanceMatrix.needsUpdate = true;
}

function clearTransientEntities() {
  clearAllScheduledTimeouts();
  for (let i = bombs.length - 1; i >= 0; i--) {
    scene.remove(bombs[i].mesh);
  }
  bombs.length = 0;

  for (let i = effects.length - 1; i >= 0; i--) {
    scene.remove(effects[i].mesh);
    effects[i].mesh.material.dispose();
  }
  effects.length = 0;

  for (let i = debris.length - 1; i >= 0; i--) {
    scene.remove(debris[i].mesh);
  }
  debris.length = 0;

  for (let i = nukeWaves.length - 1; i >= 0; i--) {
    const w = nukeWaves[i];
    scene.remove(w.mesh);
    scene.remove(w.light);
    w.geo.dispose();
    w.mat.dispose();
  }
  nukeWaves.length = 0;
  for (let i = missiles.length - 1; i >= 0; i--) {
    scene.remove(missiles[i].mesh);
  }
  missiles.length = 0;
  missileCooldown = 0;
  hideNukeEffects();
  hideGoldFlash();
  resetJetSmoke();

  for (let i = 0; i < tracerPool.length; i++) {
    tracerPool[i].life = 0;
    tracerPool[i].line.visible = false;
  }
}

function updateBombs(dt) {
  const authority = typeof hooks.mpIsGuest === 'function' ? !hooks.mpIsGuest() : true;
  for (let i = bombs.length - 1; i >= 0; i--) {
    const bomb = bombs[i];
    bomb.life = (bomb.life || 0) + dt;
    if (bomb.life > 25 || !Number.isFinite(bomb.position.x) || !Number.isFinite(bomb.position.y) || !Number.isFinite(bomb.position.z) || bomb.position.y < -150) {
      scene.remove(bomb.mesh);
      bombs.splice(i, 1);
      continue;
    }
    bomb.velocity.y -= 18 * dt;
    _vBombMove.copy(bomb.velocity).multiplyScalar(dt);
    const length = _vBombMove.length();
    if (length > 0) {
      _vBombDir.copy(_vBombMove).divideScalar(length);
      const hit = rayHit(bomb.position, _vBombDir, length);
      if (hit < length) {
        _vBombImpact.copy(bomb.position).addScaledVector(_vBombDir, hit);
        const impactPos = _vBombImpact.clone();
        scene.remove(bomb.mesh);
        bombs.splice(i, 1);
        try {
          if (authority) {
            detonateBomb(impactPos);
          } else {
            boom(impactPos, 2.4, 8);
            spawnNukeWave(impactPos);
          }
        } catch (err) {
          console.error('[aircraft] nuke detonate error:', err);
        }
        continue;
      }
      bomb.mesh.quaternion.setFromUnitVectors(Z_FORWARD, _vBombDir);
    }
    bomb.position.add(_vBombMove);
    bomb.mesh.position.copy(bomb.position);
  }
  for (let i = effects.length - 1; i >= 0; i--) {
    const fx = effects[i];
    fx.time += dt;
    const k = fx.time / fx.life;
    fx.mesh.scale.setScalar(2 + 22 * fx.scale * Math.min(1, k * 1.6));
    fx.mesh.material.opacity = Math.max(0, 0.95 * (1 - k));
    if (k >= 1) {
      scene.remove(fx.mesh);
      fx.mesh.material.dispose();
      effects.splice(i, 1);
    }
  }
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i];
    d.life -= dt;
    d.vel.y -= 24 * dt;
    d.mesh.position.addScaledVector(d.vel, dt);
    d.mesh.rotation.x += d.rotVel.x * dt;
    d.mesh.rotation.y += d.rotVel.y * dt;
    d.mesh.rotation.z += d.rotVel.z * dt;
    const gh = groundHeight(d.mesh.position.x, d.mesh.position.z);
    if (d.mesh.position.y < gh + 0.25) {
      d.mesh.position.y = gh + 0.25;
      d.vel.y = Math.abs(d.vel.y) * 0.35;
      d.vel.x *= 0.65;
      d.vel.z *= 0.65;
    }
    d.smokeTimer -= dt;
    if (d.smokeTimer <= 0 && d.life > 0.4) {
      d.smokeTimer = 0.14;
      spawnParticles(d.mesh.position.x, d.mesh.position.y, d.mesh.position.z, Math.random() < 0.4 ? 0xf97316 : 0x374151, 2, 4);
    }
    if (d.life <= 0) {
      scene.remove(d.mesh);
      debris.splice(i, 1);
    }
  }
  for (let i = nukeWaves.length - 1; i >= 0; i--) {
    const w = nukeWaves[i];
    w.time += dt;
    const k = w.time / w.life;
    const radius = 20 + 640 * Math.min(1, k * 1.35);
    w.mesh.scale.setScalar(radius);
    w.mat.opacity = Math.max(0, 0.92 * (1 - k * k));
    w.light.intensity = Math.max(0, 1600 * (1 - k));
    if (k >= 1) {
      scene.remove(w.mesh);
      scene.remove(w.light);
      w.geo.dispose();
      w.mat.dispose();
      nukeWaves.splice(i, 1);
    }
  }
  for (let i = 0; i < tracerPool.length; i++) {
    const tr = tracerPool[i];
    if (tr.life > 0) {
      tr.life -= dt;
      if (tr.life <= 0) tr.line.visible = false;
    }
  }
}

function jetUpdate(dt) {
  const sp = jetState.specs;
  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  _vLeft.copy(X_LEFT).applyQuaternion(jetState.q);
  _vUp.copy(Y_UP).applyQuaternion(jetState.q);
  const key = c => keysJet[c] ? 1 : 0;

  const keyPitch = (key('ArrowUp') - key('ArrowDown'));
  const rawPitch = clamp(keyPitch + jetState.sy, -1, 1);
  const rawRoll = clamp(key('KeyD') - key('KeyA') + jetState.sx, -1, 1);
  const rawYaw = key('KeyE') - key('KeyQ') + (key('ArrowRight') - key('ArrowLeft')) * 0.45;

  const ease = 1 - Math.exp(-dt * 9.5);
  jetState.pitchRate += (rawPitch - jetState.pitchRate) * ease;
  jetState.rollRate += (rawRoll - jetState.rollRate) * ease;
  jetState.yawRate += (clamp(rawYaw, -1, 1) - jetState.yawRate) * ease;

  jetState.sx *= Math.exp(-dt * 5.5);
  jetState.sy *= Math.exp(-dt * 5.5);

  const throttleTarget = key('KeyW') - key('KeyS');
  jetState.throttle = clamp(jetState.throttle + (throttleTarget > 0 ? 0.55 : throttleTarget < 0 ? -0.55 : 0) * dt, 0, 1);
  jetState.afterburner = (keysJet.ShiftLeft || keysJet.ShiftRight) && jetState.throttle > 0.65;

  const isJetHoverCapable = sp.canStall === false;
  const target = jetState.throttle * sp.maxSpeed + (jetState.afterburner ? sp.afterburnerSpeed - sp.maxSpeed : 0);
  const deceleration = jetState.ground ? (key('KeyS') && jetState.throttle < 0.02 ? 72 : 4) : (isJetHoverCapable && key('KeyS') ? 65 : 7);
  const climbDrag = (isJetHoverCapable && jetState.throttle <= 0.01 && jetState.speed < 2) ? 0 : (_vForward.y * 9 * dt);
  jetState.speed = clamp(jetState.speed + clamp(target - jetState.speed, -deceleration * dt, (jetState.afterburner ? sp.abAccelRate : sp.accelRate) * dt) - climbDrag, 0, sp.absMaxSpeed);
  if (isJetHoverCapable && jetState.throttle <= 0.01 && key('KeyS') && jetState.speed < 1.5) jetState.speed = 0;

  const authority = sp.canStall === false ? Math.min(1, 0.8 + jetState.speed / 50) : Math.min(1, 0.55 + jetState.speed / 50);
  const px = jetState.pos.x, py = jetState.pos.y, pz = jetState.pos.z;
  const prevGroundY = py - sp.gearHeight;
  jetState.warning = '';

  if (!jetState.ground) {
    const roll = Math.atan2(_vLeft.y, _vUp.y);
    let pitch = jetState.pitchRate * sp.pitchAuthority * authority;
    let rollInput = jetState.rollRate * sp.rollAuthority * authority;
    let yaw = (jetState.yawRate * sp.yawAuthority + _vLeft.y * 0.65) * authority;

    if (Math.abs(jetState.rollRate) < 0.06) {
      rollInput -= clamp(roll, -1.4, 1.4) * 1.45 * (1 - 0.55 * Math.abs(jetState.pitchRate));
    }
    if (Math.abs(jetState.pitchRate) < 0.05 && _vForward.y < -0.12 && _vForward.y > -0.75) {
      pitch += clamp(-_vForward.y * 0.45, 0, 0.25);
    }

    if (sp.canStall === false) {
      jetState.sink = 0;
    } else if (sp.stallSpeed > 0 && jetState.speed < sp.stallSpeed) {
      const stallRatio = 1 - jetState.speed / sp.stallSpeed;
      pitch -= sp.stallPitchDrop * stallRatio;
      jetState.sink = Math.min(50, jetState.sink + sp.stallSinkRate * stallRatio * dt);
      jetState.warning = 'STALL — THROTTLE UP [W]';
    } else {
      jetState.sink *= Math.exp(-dt * 5);
    }

    if (jetState.pos.y > AIRSPACE.ceiling) pitch -= ((jetState.pos.y - AIRSPACE.ceiling) * 0.004);

    _e0.set(-pitch * dt, -yaw * dt, rollInput * dt, 'XYZ');
    _q0.setFromEuler(_e0);
    jetState.q.multiply(_q0).normalize();

    if (jetState.pos.x < AIRSPACE.minX || jetState.pos.x > AIRSPACE.maxX || jetState.pos.z < AIRSPACE.minZ || jetState.pos.z > AIRSPACE.maxZ) {
      const tx = AIRSPACE.centerX - jetState.pos.x;
      const tz = AIRSPACE.centerZ - jetState.pos.z;
      const targetYaw = Math.atan2(tx, tz);
      _e0.set(0, targetYaw, 0, 'YXZ');
      _q0.setFromEuler(_e0);
      jetState.q.slerp(_q0, 1 - Math.exp(-dt * 1.8));
      jetState.warning = 'LEAVING AURA / JAPAN AIRSPACE — TURN BACK';
    }
  } else {
    const steer = clamp(jetState.rollRate + jetState.yawRate, -1, 1) * 1.15 * Math.min(1, jetState.speed / 12);
    const heading = Math.atan2(_vForward.x, _vForward.z) - steer * dt;
    const slopes = Math.atan((groundHeight(jetState.pos.x + _vForward.x * 5, jetState.pos.z + _vForward.z * 5) - groundHeight(jetState.pos.x - _vForward.x * 5, jetState.pos.z - _vForward.z * 5)) / 10);
    if (jetState.speed >= sp.rotateSpeed) {
      jetState.gp = clamp(jetState.gp + (jetState.pitchRate * 0.95 + (jetState.speed > sp.rotateSpeed + 25 ? 0.32 : 0)) * dt, 0, 0.5);
    } else {
      jetState.gp = Math.max(0, jetState.gp - dt);
    }
    _e0.set(-(slopes + jetState.gp), heading, 0, 'YXZ');
    _q0.setFromEuler(_e0);
    jetState.q.slerp(_q0, 1 - Math.exp(-dt * 9));
    if (jetState.gp > 0.06 && jetState.speed >= sp.rotateSpeed) {
      jetState.ground = false;
      jetState.sink = 0;
    }
  }

  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  _vUp.copy(Y_UP).applyQuaternion(jetState.q);
  jetState.pos.addScaledVector(_vForward, jetState.speed * dt);
  if (!jetState.ground) jetState.pos.y -= jetState.sink * dt;

  const gh = groundHeight(jetState.pos.x, jetState.pos.z, prevGroundY);
  jetState.agl = jetState.pos.y - sp.gearHeight - gh;
  jetState.verticalSpeed = _vForward.y * jetState.speed - jetState.sink;

  if (jetState.ground) {
    if (prevGroundY - gh > 1.2 && jetState.speed > 10) {
      jetState.ground = false;
      jetState.gp = 0;
      jetState.sink = 2;
    } else {
      const targetGroundY = gh + sp.gearHeight;
      jetState.pos.y += (targetGroundY - jetState.pos.y) * Math.min(1, dt * 18);
    }
  } else if (jetState.agl <= 0 && (jetState.verticalSpeed <= 0.2 || jetState.agl < -2.2)) {
    const ahead = (groundHeight(jetState.pos.x + _vForward.x * 6, jetState.pos.z + _vForward.z * 6, gh) - gh) / 6;
    const overOcean = isWaterSurface(jetState.pos.x, jetState.pos.z);
    if (!overOcean && _vUp.y > 0.65 && jetState.verticalSpeed > -24 && _vForward.y > -0.35 && _vForward.y < 0.55 && ahead < 0.35 && jetState.speed < 75 && jetState.agl > -2.5) {
      jetState.ground = true;
      jetState.gp = 0;
      jetState.sink = 0;
      jetState.pos.y = gh + sp.gearHeight;
      pushFeed('TOUCHDOWN', 'border-l-emerald-400');
    } else {
      return crash(overOcean ? 'CRASHED INTO THE OCEAN' : 'CRASHED');
    }
  } else if (jetState.agl < 110 && jetState.verticalSpeed < -30) {
    jetState.warning = 'PULL UP (MOVE MOUSE DOWN)';
  }

  // Oriented collision extents: project the aircraft's length and span onto the
  // world axes so the hitbox matches the jet's heading instead of a fixed
  // half-span square (which mis-reported collisions whenever the jet was yawed).
  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  _vLeft.copy(X_LEFT).applyQuaternion(jetState.q);
  const exX = Math.abs(_vForward.x) * sp.halfLength + Math.abs(_vLeft.x) * sp.halfSpan;
  const exZ = Math.abs(_vForward.z) * sp.halfLength + Math.abs(_vLeft.z) * sp.halfSpan;
  for (const b of worldBoxes) {
    if ((b.type && b.type !== 'solid') || b.solid === false) continue;
    // Sea-boundary walls keep people and boats in; aircraft are not stopped by them (invisible wall).
    if (b.tag === 'ocean_wall') continue;
    if (b.maxY - b.minY < 2.2 || jetState.pos.x + exX < b.minX || jetState.pos.x - exX > b.maxX || jetState.pos.z + exZ < b.minZ || jetState.pos.z - exZ > b.maxZ || jetState.pos.y + sp.halfHeight < b.minY || jetState.pos.y - (sp.gearHeight - 0.5) > b.maxY) continue;
    if (jetState.ground && jetState.speed < 24) {
      jetState.pos.set(px, py, pz);
      jetState.speed *= 0.2;
      break;
    }
    return crash('COLLISION');
  }

  jetState.nukeCooldown = Math.max(0, jetState.nukeCooldown - dt);
  missileCooldown = Math.max(0, missileCooldown - dt);
  jetState.muzzle = Math.max(0, jetState.muzzle - dt);
  if ((keysJet.M0 || keysJet.Space) && !isUiBlocked()) fireCannon(dt);
}

function buildHUD() {
  if (document.getElementById('jet-hud')) return;
  const hud = document.createElement('div');
  hud.id = 'jet-hud';
  hud.innerHTML = '<div id="jh-ret"></div><div class="p" style="top:14px;left:50%;transform:translateX(-50%)">HDG <span id="jh-hdg">N</span></div><div id="jh-warn"></div><div class="p" style="left:24px;top:50%;transform:translateY(-50%)"><b id="jh-spd">0</b>KM/H</div><div class="p" style="right:24px;top:50%;transform:translateY(-50%)"><b id="jh-alt">0</b>ALT M · AGL <span id="jh-agl">0</span></div><div class="p" style="bottom:22px;left:50%;transform:translateX(-50%);display:flex;gap:18px;align-items:center"><div>THROTTLE <span id="jh-ab">AB</span><div class="jbar"><i id="jh-thr"></i></div></div><div>HULL<div class="jbar"><i id="jh-hull"></i></div></div><div id="jh-nuke-box">NUKES <span id="jh-nuke"></span></div></div><div class="p" id="jh-help" style="left:24px;bottom:22px;text-align:left;line-height:1.55;font-size:11px">W/S THROTTLE · SHIFT AFTERBURNER · MOUSE DOWN = UP / MOUSE UP = DOWN<br>A/D ROLL · Q/E RUDDER · LMB/SPACE CANNON · N NUKE / M MISSILE · V CAMERA · Y INVERT · F EXIT</div>';
  document.body.appendChild(hud);
  const style = document.createElement('style');
  style.id = 'jet-hud-style';
  style.textContent = '#jet-hud{position:fixed;inset:0;display:none;pointer-events:none;z-index:24;font:700 13px Rajdhani,Inter,sans-serif;letter-spacing:.1em;color:#a7ffc8;text-shadow:0 0 6px rgba(80,255,150,.6)}#jet-hud .p{position:absolute;padding:6px 12px;background:rgba(6,16,12,.55);border:1px solid rgba(120,255,180,.35);border-radius:8px;text-align:center}#jet-hud b{font-size:26px;display:block;line-height:1}#jh-ret{position:absolute;top:50%;left:50%;width:54px;height:54px;margin:-27px 0 0 -27px;border:2px solid #a7ffc8;border-radius:50%;opacity:.75}#jh-warn{position:absolute;top:70px;left:50%;transform:translateX(-50%);font-size:24px;color:#fca5a5}.jbar{width:150px;height:8px;background:rgba(255,255,255,.15);border-radius:4px;overflow:hidden;margin-top:4px}.jbar i{display:block;height:100%}';
  document.head.appendChild(style);

  hudEls.root = hud;
  hudEls.style = style;
  hudEls.spd = document.getElementById('jh-spd');
  hudEls.alt = document.getElementById('jh-alt');
  hudEls.agl = document.getElementById('jh-agl');
  hudEls.hdg = document.getElementById('jh-hdg');
  hudEls.thr = document.getElementById('jh-thr');
  hudEls.ab = document.getElementById('jh-ab');
  hudEls.hull = document.getElementById('jh-hull');
  hudEls.nuke = document.getElementById('jh-nuke');
  hudEls.nukeBox = document.getElementById('jh-nuke-box');
  hudEls.warn = document.getElementById('jh-warn');
  hudEls.help = document.getElementById('jh-help');
  hudEls.crosshair = document.getElementById('crosshair');
}

function jetCamera(dt) {
  const sp = jetState.specs;
  jetState.cameraQ.slerp(jetState.q, 1 - Math.exp(-dt * 7.5));
  const q = jetState.cameraMode ? jetState.q : jetState.cameraQ;
  _vCamUp.copy(Y_UP).applyQuaternion(q);
  _vCamFwd.copy(Z_FORWARD).applyQuaternion(jetState.q);

  if (jetState.cameraMode) {
    const [cx, cy, cz] = sp.cockpitOffset;
    _vCamPos.set(cx, cy, cz).applyQuaternion(jetState.q).add(jetState.pos);
  } else {
    _vCamOffset.copy(Z_FORWARD).applyQuaternion(q);
    _vCamPos.copy(jetState.pos)
      .addScaledVector(_vCamOffset, -(sp.camDist + jetState.speed * 0.035))
      .addScaledVector(_vCamUp, sp.camHeight);
  }
  const worldShake = getCurrentShake();
  const shake = (jetState.muzzle > 0 ? 0.05 : 0) + (jetState.afterburner ? 0.05 : 0);
  if (shake) {
    _vCamPos.x += (Math.random() - 0.5) * shake * 3;
    _vCamPos.y += (Math.random() - 0.5) * shake * 3;
  }
  if (worldShake > 0.001) {
    _vCamPos.x += (Math.random() - 0.5) * worldShake * 4.5;
    _vCamPos.y += (Math.random() - 0.5) * worldShake * 4.5;
    _vCamPos.z += (Math.random() - 0.5) * worldShake * 4.5;
    _vCamUp.x += (Math.random() - 0.5) * worldShake * 0.16;
    _vCamUp.normalize();
  }
  _vCamPos.y = Math.max(_vCamPos.y, groundHeight(_vCamPos.x, _vCamPos.z) + 1.5);
  camera.up.copy(_vCamUp);
  camera.position.copy(_vCamPos);
  _vLookTarget.set(
    jetState.cameraMode ? _vCamPos.x + _vCamFwd.x * 50 : jetState.pos.x + _vCamFwd.x * 35,
    jetState.cameraMode ? _vCamPos.y + _vCamFwd.y * 50 : jetState.pos.y + _vCamFwd.y * 35,
    jetState.cameraMode ? _vCamPos.z + _vCamFwd.z * 50 : jetState.pos.z + _vCamFwd.z * 35
  );
  if (worldShake > 0.001) {
    _vLookTarget.x += (Math.random() - 0.5) * worldShake * 6.5;
    _vLookTarget.y += (Math.random() - 0.5) * worldShake * 6.5;
  }
  camera.lookAt(_vLookTarget);
  const fovRef = jetState.type === 'jet' ? 315 : 210;
  const targetFov = 70 + (jetState.speed / fovRef) * 15 + (jetState.afterburner ? 4 : 0) + worldShake * 6;
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
  camera.near = 0.4;
  camera.far = 1800;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

const COMPASS_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function jetHUD(elapsed) {
  const spdStr = String(Math.round(jetState.speed * 3.6));
  if (hudEls.spd && hudCache.spd !== spdStr) { hudEls.spd.textContent = spdStr; hudCache.spd = spdStr; }

  const altStr = String(Math.round(jetState.pos.y));
  if (hudEls.alt && hudCache.alt !== altStr) { hudEls.alt.textContent = altStr; hudCache.alt = altStr; }

  const aglStr = String(Math.max(0, Math.round(jetState.agl || 0)));
  if (hudEls.agl && hudCache.agl !== aglStr) { hudEls.agl.textContent = aglStr; hudCache.agl = aglStr; }

  _vHudFwd.copy(Z_FORWARD).applyQuaternion(jetState.q);
  const deg = (Math.round(THREE.MathUtils.radToDeg(Math.atan2(_vHudFwd.x, _vHudFwd.z))) + 360) % 360;
  const hdgStr = `${COMPASS_DIRS[Math.round(deg / 45) % 8]} ${String(deg).padStart(3, '0')}°`;
  if (hudEls.hdg && hudCache.hdg !== hdgStr) { hudEls.hdg.textContent = hdgStr; hudCache.hdg = hdgStr; }

  const thrStr = (jetState.throttle * 100).toFixed(1) + '%';
  if (hudEls.thr && hudCache.thr !== thrStr) { hudEls.thr.style.width = thrStr; hudCache.thr = thrStr; }

  if (hudEls.ab) {
    const abText = jetState.specs.boostLabel;
    if (hudCache.abText !== abText) { hudEls.ab.textContent = abText; hudCache.abText = abText; }
    const abOp = jetState.afterburner ? 1 : 0.25;
    if (hudCache.ab !== abOp) { hudEls.ab.style.opacity = abOp; hudCache.ab = abOp; }
  }

  const hullStr = jetState.hull.toFixed(1) + '%';
  if (hudEls.hull && hudCache.hull !== hullStr) { hudEls.hull.style.width = hullStr; hudCache.hull = hullStr; }

  const hasWeapons = jetState.specs.hasWeapons;
  if (hudEls.nukeBox && hudCache.nukeVis !== hasWeapons) {
    hudEls.nukeBox.style.display = hasWeapons ? '' : 'none';
    hudCache.nukeVis = hasWeapons;
  }
  if (hasWeapons) {
    const nukeStr = '☢'.repeat(jetState.nukes) || '—';
    if (hudEls.nuke && hudCache.nuke !== nukeStr) { hudEls.nuke.textContent = nukeStr; hudCache.nuke = nukeStr; }
  }

  if (hudEls.warn) {
    const wText = jetState.warning || '';
    if (hudCache.warn !== wText) { hudEls.warn.textContent = wText; hudCache.warn = wText; }
    const wOp = wText && Math.sin(elapsed * 14) > -0.3 ? 1 : 0;
    if (hudCache.warnOp !== wOp) { hudEls.warn.style.opacity = wOp; hudCache.warnOp = wOp; }
  }

  const helpVisible = jetState.help > 0;
  if (hudEls.help && hudCache.help !== helpVisible) {
    hudEls.help.style.display = helpVisible ? 'block' : 'none';
    hudCache.help = helpVisible;
  }
}

function syncAircraftVisuals(ac, elapsed) {
  if (!ac || !ac.mesh) return;
  const isFlown = jetState.flying && activeAircraft === ac;
  const pos = isFlown ? jetState.pos : ac.pos;
  const q = isFlown ? jetState.q : ac.q;
  const ground = isFlown ? jetState.ground : ac.ground;
  const agl = isFlown ? (jetState.agl || 99) : 0;
  const speed = isFlown ? jetState.speed : 0;
  const throttle = isFlown ? jetState.throttle : 0;
  const ab = isFlown ? jetState.afterburner : false;
  const nukes = isFlown ? jetState.nukes : ac.nukes;

  ac.mesh.position.copy(pos);
  ac.mesh.quaternion.copy(q);
  syncAircraftRapierBody(ac, pos, q, ac.dead <= 0 && ac.mesh.visible);
  if (ac.mesh.userData.gear) ac.mesh.userData.gear.visible = ground || (agl < 16 && speed < 95);
  if (ac.mesh.userData.bomb) ac.mesh.userData.bomb.visible = nukes > 0;
  if (ac.mesh.userData.can) ac.mesh.userData.can.visible = !(isFlown && jetState.cameraMode);

  const flameActive = isFlown || throttle > 0.01;
  updateAircraftFlame(ac, throttle, ab, flameActive, elapsed);
  for (const m of ac.mesh.userData.muzzle) m.visible = isFlown && jetState.muzzle > 0;
}

function jetVisuals(elapsed) {
  for (const ac of aircraftFleet) {
    if (ac.id === 'jet' && !jetState.flying && hooks.mpJetRenderRemote()) continue;
    syncAircraftVisuals(ac, elapsed);
  }
}

export function getAircraftInteractionHint() {
  if (jetPassenger) return '[F] EXIT AIRCRAFT';
  if (jetState.flying) return '';
  const nearest = findNearestBoardableAircraft();
  if (nearest) return `[F] BOARD ${nearest.specs.name}`;
  return '';
}

export function applyJetLookDelta(dx, dy) {
  if (!jetState.flying || isUiBlocked()) return;
  jetState.sx = clamp(jetState.sx + dx * 0.0018, -1, 1);
  jetState.sy = clamp(jetState.sy + dy * 0.0018 * (jetState.inverted ? -1 : 1), -1, 1);
}

export function initAircraft() {
  if (initialized) return jetState;
  initialized = true;
  buildBunker();
  buildJet();
  buildBoeing();
  ensureGoldFlashPool();
  initJetSmoke();
  ensureNukePool();
  ensureMissileAssets();

  const strikeJetRecord = createAircraftRecord(AIRCRAFT_SPECS.jet, jet, { x: -384, z: AIRFIELD.rz, yaw: Math.PI / 2 });
  const boeingRecord = createAircraftRecord(AIRCRAFT_SPECS.boeing, boeing, { x: LAX_AIRPORT.x, z: LAX_AIRPORT.z, yaw: LAX_AIRPORT.yaw });
  aircraftFleet.push(strikeJetRecord, boeingRecord);
  loadRecordToJetState(strikeJetRecord);

  buildHUD();
  resetAircraft(strikeJetRecord);
  resetAircraft(boeingRecord);
  jetVisuals(0);

  previousAhHint = aura.ahHint;
  aura.ahHint = () => getAircraftInteractionHint() || (previousAhHint ? previousAhHint() : '');
  hooks.drawAircraftMapOverlay = drawAircraftMapOverlay;
  hooks.setAircraftScreen = setAircraftScreen;

  bindWindowEvent('keydown', event => {
    if (gameState.screen !== 'playing') return;
    if (isUiBlocked()) return;
    keysJet[event.code] = true;
    if (event.code === 'KeyF') {
      if (jetState.flying || jetPassenger) { event.stopImmediatePropagation(); event.preventDefault(); if (!event.repeat) leaveJet(); }
      else if (nearJet()) { event.stopImmediatePropagation(); if (!event.repeat) boardJet(); }
      return;
    }
    if (jetPassenger) {
      if (event.code !== 'Tab' && event.code !== 'Escape') {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
      return;
    }
    if (event.code === 'KeyJ' && !jetState.flying && !gameState.inCar && !meteorDrop.active && !event.repeat) {
      event.stopImmediatePropagation(); event.preventDefault(); warpToAirBunker(); return;
    }
    if (!jetState.flying) return;
    if (event.code === 'KeyH' && !event.repeat) jetState.help = jetState.help > 0 ? 0 : 999;
    else if (event.code === 'KeyY' && !event.repeat) {
      jetState.inverted = !jetState.inverted;
      pushFeed(jetState.inverted ? 'MOUSE PITCH: MOUSE UP = UP' : 'MOUSE PITCH: MOUSE DOWN = UP', 'border-l-sky-400');
    }
    else if (event.code === 'KeyP' && !event.repeat && jetState.type === 'jet') {
      event.stopImmediatePropagation();
      event.preventDefault();
      const now = performance.now();
      if (now - goldJetLastPressMs <= GOLD_JET_WINDOW_MS) {
        goldJetPressCount++;
      } else {
        goldJetPressCount = 1;
      }
      goldJetLastPressMs = now;
      if (goldJetPressCount >= GOLD_JET_PRESSES) {
        goldJetPressCount = 0;
        goldJetLastPressMs = 0;
        setJetGold(!goldJetActive, true);
      }
    }
    if (['KeyE', 'KeyQ', 'KeyB', 'KeyN', 'KeyV', 'KeyC', 'KeyU', 'KeyI', 'KeyK', 'KeyM', 'KeyG', 'KeyJ', 'Space', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(event.code)) {
      event.stopImmediatePropagation(); event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'KeyN') dropNuke();
      else if (event.code === 'KeyM') fireMissile();
      else if (event.code === 'KeyV') jetState.cameraMode ^= 1;
    }
  }, true);
  bindWindowEvent('keyup', event => { keysJet[event.code] = false; }, true);
  bindWindowEvent('blur', () => { clearJetKeys(); });
  bindWindowEvent('mousedown', event => {
    if (jetPassenger && gameState.screen === 'playing' && !isUiBlocked()) {
      event.stopImmediatePropagation();
      event.preventDefault();
      return;
    }
    if (!jetState.flying || gameState.screen !== 'playing' || isUiBlocked()) return;
    event.stopImmediatePropagation();
    if (event.button === 0) { keysJet.M0 = true; if (canvas && canvas.requestPointerLock) try { canvas.requestPointerLock(); } catch (_) {} }
    if (event.button === 2) event.preventDefault();
  }, true);
  bindWindowEvent('mouseup', event => { if (event.button === 0) keysJet.M0 = false; }, true);
  bindWindowEvent('mousemove', event => {
    if (jetPassenger && gameState.screen === 'playing' && !isUiBlocked()) {
      event.stopImmediatePropagation();
      return;
    }
    if (!jetState.flying || gameState.screen !== 'playing' || isUiBlocked()) return;
    event.stopImmediatePropagation();
    if (document.pointerLockElement === canvas) {
      jetState.sx = clamp(jetState.sx + (event.movementX || 0) * 0.0018, -1, 1);
      jetState.sy = clamp(jetState.sy + (event.movementY || 0) * 0.0018 * (jetState.inverted ? -1 : 1), -1, 1);
    }
  }, true);
  bindWindowEvent('wheel', event => {
    if (!jetState.flying || gameState.screen !== 'playing' || isUiBlocked()) return;
    event.stopImmediatePropagation();
    jetState.throttle = clamp(jetState.throttle - Math.sign(event.deltaY) * 0.1, 0, 1);
  }, { capture: true, passive: true });

  Object.assign(hooks, {
    mpJetDigest: jetDigest,
    mpJetPassengerState: getPassengerJetState,
    mpJetLeavePassenger: () => { if (jetPassenger) leaveJet(); },
    mpJetApplyRemote: applyRemoteJet,
    mpSpawnBomb: spawnNetBomb,
  });
  return jetState;
}

function updateCrashCamera(dt, elapsed, stepPlayer) {
  jetState.crashCamTimer -= dt;
  if (stepPlayer) enhancePerFrame(dt, elapsed);
  fpRoot.visible = false;
  const shake = Math.max(0, jetState.crashCamTimer / 2.2) * 1.4;
  _vCrashOffset.set(
    24 + (Math.random() - 0.5) * shake,
    16 + (Math.random() - 0.5) * shake,
    26 + (Math.random() - 0.5) * shake
  );
  _vCamPos.copy(jetState.crashPos).add(_vCrashOffset);
  _vCamPos.y = Math.max(_vCamPos.y, groundHeight(_vCamPos.x, _vCamPos.z) + 4);
  camera.up.set(0, 1, 0);
  camera.position.copy(_vCamPos);
  camera.lookAt(jetState.crashPos.x, jetState.crashPos.y + 2, jetState.crashPos.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

export function updateAircraft(dt, elapsed, { stepPlayer = true } = {}) {
  if (!initialized) initAircraft();
  dt = clamp(dt || 0, 0, 0.1);

  const nvNight = (timeUniforms && timeUniforms.uNightFactor ? timeUniforms.uNightFactor.value : 0) > 0.5;
  setNightVision(jetState.flying && jetState.type === 'jet' && nvNight && !goldJetActive);

  const boeingAc = aircraftFleet[1];
  if (boeingAc && !boeingAc.spawnVerified && worldBoxes.length > 0 && !(jetState.flying && activeAircraft === boeingAc)) {
    resetAircraft(boeingAc);
  }

  updateBombs(dt);
  updateMissiles(dt);
  updateNukeEffects(dt);
  updateGoldFlash(dt);
  updateJetSmoke(dt, jetState.flying && jetState.type === 'jet');
  for (const beacon of beaconMeshes) beacon.visible = Math.sin(elapsed * 6) > 0;

  if (chuteActive) {
    if (chute) {
      chute.visible = true;
      chute.position.set(player.x, player.y, player.z);
    }
    player.vy = Math.max(player.vy, -5.5);
    player.peakAirY = player.y;
    const gh = Math.max(
      groundHeight(player.x, player.z, player.y),
      computeSupportFloor(player.x, player.z, player.y + 0.6, 0.42)
    );
    if (player.grounded || player.y <= gh + 0.4) {
      clearParachute();
      player.vy = 0;
      player.grounded = true;
      player.y = Math.max(player.y, gh);
    }
  }

  for (const ac of aircraftFleet) {
    if (ac.dead > 0) {
      ac.dead -= dt;
      if (activeAircraft === ac) jetState.dead = ac.dead;
      if (ac.dead <= 0) {
        resetAircraft(ac);
        if (ac.id === 'boeing') {
          pushFeed('A NEW BOEING AIRLINER ARRIVED AT LAX', 'border-l-sky-400');
        } else {
          pushFeed('A NEW STRIKE JET WAS WHEELED OUT AT THE AURA AIR BUNKER', 'border-l-sky-400');
        }
      }
    }
  }
  if (!jetState.tipShown && elapsed > 8) {
    jetState.tipShown = true;
    pushFeed('NEW: PRESS [J] TO WARP TO THE AURA AIR BUNKER (OR FLY THE BOEING AT LAX)', 'border-l-sky-400');
  }

  if (jetPassenger) {
    const flight = hooks.mpJetRemoteState();
    if (!flight?.flying || flight.dead) {
      leaveJet();
      if (stepPlayer) stepSimulation(dt, elapsed);
      jetVisuals(elapsed);
      return false;
    }
    followPassengerJet(flight);
    jetVisuals(elapsed);
    if (stepPlayer && !meteorDrop.active) enhancePerFrame(dt, elapsed);
    return true;
  }
  if (!jetState.flying && jetState.crashCamTimer > 0) {
    updateCrashCamera(dt, elapsed, stepPlayer);
    return true;
  }
  if (!jetState.flying) {
    if (stepPlayer) stepSimulation(dt, elapsed);
    jetVisuals(elapsed);
    if (stepPlayer && !meteorDrop.active) enhancePerFrame(dt, elapsed);
    const ws = getCurrentShake();
    if (ws > 0.001 && camera) {
      camera.position.x += (Math.random() - 0.5) * ws * 2.2;
      camera.position.y += (Math.random() - 0.5) * ws * 2.2;
      camera.position.z += (Math.random() - 0.5) * ws * 2.2;
      camera.rotation.z += (Math.random() - 0.5) * ws * 0.06;
      camera.updateMatrixWorld();
    }
    return false;
  }

  if (isUiBlocked()) clearJetKeys();
  if (jetState.help > 0 && jetState.help < 900) jetState.help -= dt;
  jetUpdate(dt);

  if (!jetState.flying) {
    if (jetState.crashCamTimer > 0) {
      updateCrashCamera(dt, elapsed, stepPlayer);
      return true;
    }
    if (stepPlayer) stepSimulation(dt, elapsed);
    jetVisuals(elapsed);
    return false;
  }

  saveActiveToRecord();
  player.x = jetState.pos.x;
  player.y = jetState.pos.y;
  player.z = jetState.pos.z;
  player.vy = 0;
  player.pvx = 0;
  player.pvz = 0;
  player.grounded = true;
  player.peakAirY = player.y;
  player.mantle.active = false;
  inputState.isPrimaryFireHeld = false;
  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  player.yaw = Math.atan2(-_vForward.x, -_vForward.z);
  player.pitch = 0;
  fpRoot.visible = false;

  jetVisuals(elapsed);
  jetCamera(dt);
  jetHUD(elapsed);
  engineAudio(true);

  if (jetState.type === 'jet') {
    netSyncTimer += dt;
    if (netSyncTimer >= 0.04) {
      netSyncTimer = 0;
      hooks.mpWorldEvent({
        t: 'jet_xform', x: jetState.pos.x, y: jetState.pos.y, z: jetState.pos.z,
        qx: jetState.q.x, qy: jetState.q.y, qz: jetState.q.z, qw: jetState.q.w,
        speed: jetState.speed, throttle: jetState.throttle, ground: jetState.ground, dead: jetState.dead > 0, nukes: jetState.nukes, ab: jetState.afterburner, gold: goldJetActive
      });
    }
  }
  if (stepPlayer) enhancePerFrame(dt, elapsed);
  return true;
}

export function applyRemoteJet(d) {
  const strikeAc = aircraftFleet[0];
  if (!initialized || (jetState.flying && jetState.type === 'jet') || !strikeAc) return false;
  if (!d) {
    if (strikeAc.dead <= 0) {
      jet.visible = true;
      jet.position.copy(strikeAc.pos);
      jet.quaternion.copy(strikeAc.q);
    }
    return false;
  }
  if (d.dead) {
    jet.visible = false;
    strikeAc.dead = Math.max(strikeAc.dead, 1);
    removeAircraftRapierBody(strikeAc);
    return true;
  }
  strikeAc.dead = 0;
  strikeAc.pos.set(d.x, d.y, d.z);
  strikeAc.q.set(d.qx, d.qy, d.qz, d.qw);
  strikeAc.ground = !!d.ground;
  strikeAc.nukes = d.nukes ?? strikeAc.nukes;
  jet.visible = true;
  jet.position.copy(strikeAc.pos);
  jet.quaternion.copy(strikeAc.q);
  syncAircraftRapierBody(strikeAc, strikeAc.pos, strikeAc.q, true);
  jet.userData.gear.visible = d.ground || (d.y < 60 && d.speed < 95);
  jet.userData.bomb.visible = (d.nukes ?? 0) > 0;
  if (jet.userData.can) jet.userData.can.visible = true;
  if (typeof d.gold === 'boolean' && d.gold !== goldJetActive) setJetGold(d.gold, false);
  updateAircraftFlame(strikeAc, d.throttle || 0, !!d.ab, true, performance.now() * 0.001);
  for (const m of jet.userData.muzzle) m.visible = false;
  return true;
}

export function jetDigest() {
  const strikeAc = aircraftFleet[0];
  const isJetActive = jetState.flying && jetState.type === 'jet';
  const pos = isJetActive ? jetState.pos : (strikeAc ? strikeAc.pos : jetState.pos);
  const q = isJetActive ? jetState.q : (strikeAc ? strikeAc.q : jetState.q);
  const dead = isJetActive ? jetState.dead > 0 : (strikeAc ? strikeAc.dead > 0 : false);
  return { owner: hooks.mpLocalId(), flying: isJetActive, dead,
    x: pos.x, y: pos.y, z: pos.z,
    qx: q.x, qy: q.y, qz: q.z, qw: q.w,
    speed: isJetActive ? jetState.speed : 0,
    throttle: isJetActive ? jetState.throttle : 0,
    ground: isJetActive ? jetState.ground : (strikeAc ? strikeAc.ground : true),
    nukes: isJetActive ? jetState.nukes : (strikeAc ? strikeAc.nukes : 4),
    ab: isJetActive ? jetState.afterburner : false, gold: isJetActive ? goldJetActive : false };
}

export function drawAircraftMapOverlay(canvas, centerOnPlayer) {
  if (!canvas) return;
  if (player.y < -1.2) return;
  const ctx = canvas.getContext('2d'), fm = centerOnPlayer ? null : PLAN.fullMapTransform(canvas.width, canvas.height), scale = centerOnPlayer ? 0.65 : fm.scale, rx = centerOnPlayer ? player.x : fm.refX, rz = centerOnPlayer ? player.z : fm.refZ, X = w => canvas.width / 2 + (w - rx) * scale, Y = w => canvas.height / 2 + (w - rz) * scale;
  ctx.save();

  ctx.fillStyle = 'rgba(55,60,68,.9)';
  ctx.fillRect(X(AIRFIELD.rx0), Y(AIRFIELD.rz - 12), (AIRFIELD.rx1 - AIRFIELD.rx0) * scale, 24 * scale);
  ctx.fillStyle = '#64748b';
  ctx.fillRect(X(AIRFIELD.hangerX0), Y(AIRFIELD.hangerZ0), (AIRFIELD.hangerX1 - AIRFIELD.hangerX0) * scale, (AIRFIELD.hangerZ1 - AIRFIELD.hangerZ0) * scale);
  ctx.fillStyle = '#fcd34d';
  ctx.font = 'bold 10px sans-serif';
  ctx.fillText('AIR BUNKER', X(AIRFIELD.hangerX0), Y(AIRFIELD.hangerZ0 - 6));

  ctx.fillStyle = '#38bdf8';
  ctx.fillText('LAX', X(365), Y(448));

  for (const ac of aircraftFleet) {
    if (ac.dead > 0) continue;
    const isFlown = jetState.flying && activeAircraft === ac;
    const pos = isFlown ? jetState.pos : ac.pos;
    const q = isFlown ? jetState.q : ac.q;
    ctx.fillStyle = ac.id === 'boeing' ? '#38bdf8' : '#a7ffc8';
    if (isFlown) {
      _vMapFwd.copy(Z_FORWARD).applyQuaternion(q);
      ctx.save();
      ctx.translate(X(pos.x), Y(pos.z));
      ctx.rotate(Math.atan2(_vMapFwd.z, _vMapFwd.x));
      ctx.beginPath();
      ctx.moveTo(ac.id === 'boeing' ? 10 : 8, 0);
      ctx.lineTo(-5, ac.id === 'boeing' ? 5.5 : 4.5);
      ctx.lineTo(-5, ac.id === 'boeing' ? -5.5 : -4.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(X(pos.x), Y(pos.z), ac.id === 'boeing' ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function setAircraftScreen(screen) {
  if (screen === 'start') {
    if (jetState.flying) endJetFlight();
    clearTransientEntities();
    clearParachute();
    jetState.crashCamTimer = 0;
    for (const ac of aircraftFleet) resetAircraft(ac);
  }
  const hud = hudEls.root || document.getElementById('jet-hud');
  if (hud) hud.style.display = jetState.flying && screen === 'playing' ? 'block' : 'none';
  if (screen !== 'playing') { stopEngineAudio(); setNightVision(false); }
}

function disposeObjectTree(root) {
  if (!root) return;
  const geos = new Set();
  const mats = new Set();
  root.traverse(obj => {
    if (obj.geometry) geos.add(obj.geometry);
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (m) mats.add(m);
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  if (root.parent) root.parent.remove(root);
}

export function disposeAircraft() {
  if (jetState.flying) endJetFlight();
  stopEngineAudio();
  clearTransientEntities();

  for (const { type, handler, options } of windowListeners) {
    window.removeEventListener(type, handler, options);
  }
  windowListeners.length = 0;

  for (const ac of aircraftFleet) removeAircraftRapierBody(ac);
  disposeObjectTree(bunker);
  disposeObjectTree(jet);
  disposeObjectTree(boeing);
  disposeObjectTree(chute);
  bunker = null;
  jet = null;
  boeing = null;
  chute = null;
  chuteActive = false;

  for (const tr of tracerPool) {
    if (tr.line.parent) tr.line.parent.remove(tr.line);
    tr.geo.dispose();
  }
  tracerPool.length = 0;
  tracerCursor = 0;
  if (tracerMat) { tracerMat.dispose(); tracerMat = null; }

  if (sharedExplosionGeo) { sharedExplosionGeo.dispose(); sharedExplosionGeo = null; }
  if (sharedDebrisGeo) { sharedDebrisGeo.dispose(); sharedDebrisGeo = null; }
  if (sharedFlameGeo) { sharedFlameGeo.dispose(); sharedFlameGeo = null; }
  if (sharedBombBodyGeo) { sharedBombBodyGeo.dispose(); sharedBombBodyGeo = null; }
  if (sharedBombConeGeo) { sharedBombConeGeo.dispose(); sharedBombConeGeo = null; }
  if (sharedBombMat) { sharedBombMat.dispose(); sharedBombMat = null; }
  if (debrisMats) { debrisMats.forEach(m => m.dispose()); debrisMats = null; }

  flameTextures.forEach(t => t.dispose());
  flameTextures = [];
  flameTexturesBlue.forEach(t => t.dispose());
  flameTexturesBlue = [];
  hideNukeEffects();
  for (const w of nukeWavePool) {
    if (w.dome.parent) w.dome.parent.remove(w.dome);
    if (w.ring.parent) w.ring.parent.remove(w.ring);
    w.domeGeo.dispose();
    w.domeMat.dispose();
    w.ringGeo.dispose();
    w.ringMat.dispose();
  }
  nukeWavePool.length = 0;
  nukeWaveCursor = 0;
  if (nukeFlashEl && nukeFlashEl.parentNode) nukeFlashEl.parentNode.removeChild(nukeFlashEl);
  nukeFlashEl = null;
  if (sharedMissileBodyGeo) { sharedMissileBodyGeo.dispose(); sharedMissileBodyGeo = null; }
  if (sharedMissileConeGeo) { sharedMissileConeGeo.dispose(); sharedMissileConeGeo = null; }
  if (sharedMissileExhaustGeo) { sharedMissileExhaustGeo.dispose(); sharedMissileExhaustGeo = null; }
  if (sharedMissileBodyMat) { sharedMissileBodyMat.dispose(); sharedMissileBodyMat = null; }
  if (sharedMissileConeMat) { sharedMissileConeMat.dispose(); sharedMissileConeMat = null; }
  if (sharedMissileExhaustMat) { sharedMissileExhaustMat.dispose(); sharedMissileExhaustMat = null; }
  if (goldFlash) {
    hideGoldFlash();
    if (goldFlash.sphere.parent) goldFlash.sphere.parent.remove(goldFlash.sphere);
    if (goldFlash.ring.parent) goldFlash.ring.parent.remove(goldFlash.ring);
    if (goldFlash.flashEl && goldFlash.flashEl.parentNode) goldFlash.flashEl.parentNode.removeChild(goldFlash.flashEl);
    goldFlash.sphereGeo.dispose();
    goldFlash.sphereMat.dispose();
    goldFlash.ringGeo.dispose();
    goldFlash.ringMat.dispose();
    goldFlash = null;
  }
  if (smokeMesh) {
    if (smokeMesh.parent) smokeMesh.parent.remove(smokeMesh);
    smokeMesh.geometry.dispose();
    smokeMesh.material.dispose();
    smokeMesh = null;
    smokeActiveCount = 0;
  }
  if (goldEnvMap) { goldEnvMap.dispose(); goldEnvMap = null; }
  if (solidWhiteTex) { solidWhiteTex.dispose(); solidWhiteTex = null; }
  goldJetActive = false;
  goldJetPressCount = 0;
  goldJetLastPressMs = 0;
  lastFlameSwap = -1;

  if (metalScratchTex) { metalScratchTex.dispose(); metalScratchTex = null; }

  if (hudEls.root) hudEls.root.remove();
  if (hudEls.style) hudEls.style.remove();
  for (const k in hudEls) delete hudEls[k];

  if (previousAhHint !== null) {
    aura.ahHint = previousAhHint;
    previousAhHint = null;
  }

  aircraftFleet.length = 0;
  beaconMeshes.length = 0;
  activeAircraft = null;
  initialized = false;
}

export const aircraftAPI = Object.freeze({ initAircraft, updateAircraft, boardJet, leaveJet, endJetFlight, warpToAirBunker, dropNuke, fireMissile, damageJet, isJetFlying, isNearJet, getJetState, getAircraftInteractionHint, drawAircraftMapOverlay, setAircraftScreen, applyJetLookDelta, disposeAircraft });
