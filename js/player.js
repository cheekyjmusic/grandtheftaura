import * as THREE from 'three';
import PLAN from './worldPlan.js';
import { levelData } from './levelData.js';
import { MAX_HOTDOG_AMMO, SFY, WORLD_BOUNDS, aura, aviationBeacons, biomeAt, climb, collidesHorizontally, computeSupportFloor, enterableZones, flashEdge, gameState, hazardBarrels, hooks, inputState, isInWater, keys, lampPosts, manholeCovers, manholeOpen, manholes, meteorDrop, npcs, particleBursts, player, pushFeed, resolvePlayerOverlap, sausageRefillZones, sewerLights, skyscrapers, smashableCrates, surfaceGrip, terrainH, under, worldBoxes, worldPickups } from './state.js';
import { AT, SUN_OFFSET, camera, hemiLight, meteorCore, meteorGroup, meteorReticle, renderer, scene, skyGroup, sunLight, uLight, worldRoot } from './engine.js';
import { applyModelPreset, loadTexture } from './assets.js';
import { sfx } from './audio.js';
import { LEFT_ITEMS, RIGHT_WEAPONS, addLeftItemToBag, buildLeftItemMesh, buildRightWeaponMesh, destroyCrate, destroyBarrel, fireBallisticWiener, freeGeo, spawnParticles, spawnWorldPickup, tryCollectStoreStock, updateProjectileWieners } from './items.js';
import { GEAR_CAPS_MPH, exitCurrentCar, getNearestVehicle, stepVehicleDriving, suspFrame } from './vehicles.js';
import { forceChunkUpdateAt } from './physics.js';
import { knockOverLamppost, updateBiomeAtmosphere, updateBuildingLods, updateLampposts, updateSkyscraperInteriors } from './world.js';
import { clearWantedLevel, copFrame, pp, ratFrame, reviveRats, setFaceMood, updateNPCs, updatePickpocket } from './npcs.js';
import { getWaterBedAt, getWaterBodyAt, getWaterHeightAt, isSwimming, sampleOceanWave, swimState } from './water.js';
import { buildCharacterRig, buildPlayerRigMesh, createFirstPersonArm, makeClothMat, makeSkinMat } from './characterModels.js';

// Reusable meteor impact meshes (avoid GC/allocation stutter on landing)
const _craterGeo = new THREE.CircleGeometry(3.4, 24);
const _craterMat = new THREE.MeshBasicMaterial({ color: 0x1c1917 });
const _shockGeo = new THREE.RingGeometry(0.8, 1.4, 28);
const _shockMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.9 });

// Pre-create crater and shockwave meshes at startup
const _craterMesh = new THREE.Mesh(_craterGeo, _craterMat);
_craterMesh.rotation.x = -Math.PI / 2;
_craterMesh.visible = false;
worldRoot.add(_craterMesh);

const _shockwaveMesh = new THREE.Mesh(_shockGeo, _shockMat);
_shockwaveMesh.rotation.x = -Math.PI / 2;
_shockwaveMesh.visible = false;
worldRoot.add(_shockwaveMesh);

export { buildCharacterRig, buildPlayerRigMesh, createFirstPersonArm };

const _elCache = new Map();
function getEl(id) {
  let el = _elCache.get(id);
  if (!el || !el.isConnected) {
    el = document.getElementById(id);
    if (el) _elCache.set(id, el);
  }
  return el;
}

function wrapAngleDiff(a, b) {
  const diff = a - b;
  if (!Number.isFinite(diff)) return 0;
  const twoPi = Math.PI * 2;
  return ((((diff + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

const _meteorPosOut = { x: 0, z: 0 };
function clampMeteorPosition(x, z, out = _meteorPosOut) {
  out.x = Math.max(WORLD_BOUNDS.minX + player.radius, Math.min(WORLD_BOUNDS.maxX - player.radius, x));
  out.z = Math.max(WORLD_BOUNDS.minZ + player.radius, Math.min(WORLD_BOUNDS.maxZ - player.radius, z));
  return out;
}

function makeSfxPool(src, size = 3, volume = 0.8) {
  const pool = [];
  for (let i = 0; i < size; i++) {
    const a = new Audio(src);
    a.preload = 'auto';
    a.volume = volume;
    pool.push(a);
  }
  let cursor = 0;
  return () => {
    if (gameState.settings && gameState.settings.muted) return;
    const a = pool[cursor++ % pool.length];
    try {
      a.currentTime = 0;
      const p = a.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
  };
}

const punchSfx = [
  makeSfxPool('assets/audio/punch1.mp3', 2, 0.85),
  makeSfxPool('assets/audio/punch2.mp3', 2, 0.85),
  makeSfxPool('assets/audio/punch3.mp3', 2, 0.85)
];
let punchSfxCursor = 0;
function playPunchSfx() { punchSfx[punchSfxCursor++ % punchSfx.length](); }
const playHurtSfx = makeSfxPool('assets/audio/hurt.mp3', 2, 0.9);

const flameTexture = loadTexture('assets/textures/flame.png');
flameTexture.colorSpace = THREE.SRGBColorSpace;
flameTexture.wrapS = THREE.ClampToEdgeWrapping;
flameTexture.wrapT = THREE.ClampToEdgeWrapping;
const flameMat = new THREE.MeshBasicMaterial({
  map: flameTexture, transparent: true, opacity: 0.95,
  depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
});
const meteorFlame = new THREE.Group();
const meteorFlamePlanes = [];
{
  const FW = 1.65, FL = 5.4;
  const flameGeo = new THREE.PlaneGeometry(FW, FL);
  flameGeo.translate(0, FL / 2, 0);
  for (const spin of [0, Math.PI / 2]) {
    const wrap = new THREE.Group();
    wrap.rotation.x = -Math.PI / 2;
    const plane = new THREE.Mesh(flameGeo, flameMat);
    plane.rotation.y = spin;
    plane.renderOrder = 5;
    wrap.add(plane);
    meteorFlame.add(wrap);
    meteorFlamePlanes.push(plane);
  }
  meteorFlame.position.set(0, 0, -0.22);
  meteorGroup.add(meteorFlame);
}

// Pooled world-space flame trail sprites using flame.png
const SKYDIVE_TRAIL_COUNT = 28;
const _skydiveTrailGeo = new THREE.PlaneGeometry(1.75, 2.35);
const _skydiveTrailPool = Array.from({ length: SKYDIVE_TRAIL_COUNT }, () => {
  const mat = new THREE.MeshBasicMaterial({
    map: flameTexture, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(_skydiveTrailGeo, mat);
  mesh.visible = false;
  mesh.renderOrder = 4;
  worldRoot.add(mesh);
  return { mesh, mat, life: 0, maxLife: 0.48, vx: 0, vy: 0, vz: 0, baseScale: 1, spin: 0 };
});
let _skydiveTrailCursor = 0;
let _skydiveTrailAccum = 0;
let _skydiveDiveBlend = 0;

function resetSkydiveFlameTrail() {
  _skydiveTrailAccum = 0;
  _skydiveDiveBlend = 0;
  for (let i = 0; i < _skydiveTrailPool.length; i++) {
    const p = _skydiveTrailPool[i];
    p.life = 0;
    p.mesh.visible = false;
  }
}

function spawnSkydiveFlameNode(x, y, z, vx, vy, vz, fastDive) {
  const p = _skydiveTrailPool[_skydiveTrailCursor++ % _skydiveTrailPool.length];
  p.maxLife = fastDive ? 0.56 : 0.44;
  p.life = p.maxLife;
  p.mesh.position.set(
    x + (Math.random() - 0.5) * 0.34,
    y + (Math.random() - 0.5) * 0.28,
    z + (Math.random() - 0.5) * 0.34
  );
  p.vx = vx * 0.14 + (Math.random() - 0.5) * 1.4;
  p.vy = Math.max(1.2, -vy * 0.08) + Math.random() * 1.6;
  p.vz = vz * 0.14 + (Math.random() - 0.5) * 1.4;
  p.baseScale = (fastDive ? 1.25 : 0.95) * (0.85 + Math.random() * 0.35);
  p.spin = Math.random() * Math.PI * 2;
  p.mat.opacity = 0.9;
  p.mesh.scale.setScalar(p.baseScale * 0.65);
  p.mesh.visible = true;
}

function stepSkydiveFlameTrail(dt) {
  for (let i = 0; i < _skydiveTrailPool.length; i++) {
    const p = _skydiveTrailPool[i];
    if (!p.mesh.visible) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.mesh.visible = false;
      continue;
    }
    const age = 1 - p.life / p.maxLife;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    p.mesh.quaternion.copy(camera.quaternion);
    p.mesh.rotateZ(p.spin + age * 1.4);
    const expand = p.baseScale * (0.65 + age * 1.15);
    p.mesh.scale.set(expand, expand * (1 + age * 0.45), 1);
    p.mat.opacity = Math.max(0, (1 - age) * (1 - age) * 0.92);
  }
}

const initialPlayerParams = levelData?.params?.player || {};
export const fpRoot = new THREE.Group();
camera.add(fpRoot);
export const skinMat = makeSkinMat(initialPlayerParams.skinColor ?? 0xe2a87e);
export const sleeveMat = makeClothMat(initialPlayerParams.bodyColor ?? 0x1e293b);

export const fpRight = createFirstPersonArm(1, { parent: fpRoot, skinMat, sleeveMat });
export const fpLeft = createFirstPersonArm(-1, { parent: fpRoot, skinMat, sleeveMat });

const FLASHLIGHT_INTENSITY = 3.6;
export const spotLight = new THREE.SpotLight(0xfef9c3, 0, 36, Math.PI / 5.5, 0.42, 1.1);
spotLight.position.set(-0.32, -0.24, -0.64);
spotLight.target.position.set(-0.32, -0.24, -10.64);
// Always "visible" (intensity 0 when off): toggling .visible changes the scene light count, which
// forces every lit material to recompile (a multi-second freeze when switching the flashlight).
spotLight.visible = true;
camera.add(spotLight);
camera.add(spotLight.target);

function refreshFlashlightBeam() {
  const lSlot = gameState.leftHotbar[gameState.activeLeftSlot];
  const on = Boolean(gameState.flashlightOn && lSlot && lSlot.id === 'flashlight' && fpRoot.visible && fpLeft.pivot.visible);
  const target = on ? FLASHLIGHT_INTENSITY : 0;
  if (spotLight.intensity !== target) spotLight.intensity = target;
}

export const playerRig = buildPlayerRigMesh(initialPlayerParams);
export const { tpRig, tpHip, tpTorso, tpHead, tpHair, tpArmL, tpArmR, tpElbowL, tpElbowR, tpLegL, tpLegR, tpKneeL, tpKneeR } = playerRig;
worldRoot.add(tpRig);

export function syncEquippedMeshes() {
  while (fpRight.itemMount.children.length > 0) {
    const child = fpRight.itemMount.children[0];
    fpRight.itemMount.remove(child);
    freeGeo(child);
  }
  const rId = gameState.activeRightWeapon;
  if (rId !== 'fists') {
    const wm = buildRightWeaponMesh(rId);
    applyModelPreset(rId, wm);
    fpRight.itemMount.add(wm);
  }
  while (fpLeft.itemMount.children.length > 0) {
    const child = fpLeft.itemMount.children[0];
    fpLeft.itemMount.remove(child);
    freeGeo(child);
  }
  const lSlot = gameState.leftHotbar[gameState.activeLeftSlot];
  if (lSlot && LEFT_ITEMS[lSlot.id]) {
    fpLeft.itemMount.add(buildLeftItemMesh(lSlot.id));
  }
  refreshFlashlightBeam();
}

function disposeMeteorMesh(m) {
  if (!m) return;
  worldRoot.remove(m);
  // Note: crater/shockwave meshes now use shared geometries/materials, so don't dispose them here.
  // Only dispose if it's a unique mesh (e.g., meteorCore).
  if (m.userData?.uniqueGeometry && m.geometry) m.geometry.dispose();
  if (m.userData?.uniqueMaterial && m.material) m.material.dispose();
}

const LEG_BREAK_FALL = 7.6;
const legBreak = { active: false, t: 0, dur: 3.6, severity: 0.5 };
const _legPoseOut = { k: 0, phase: 'down', riseK: 0 };

function triggerLegBreak(fallDist) {
  legBreak.active = true;
  legBreak.t = 0;
  legBreak.dur = THREE.MathUtils.clamp(2.6 + (fallDist - LEG_BREAK_FALL) * 0.12, 2.6, 5.2);
  legBreak.severity = THREE.MathUtils.clamp(0.4 + (fallDist - LEG_BREAK_FALL) / 12, 0.4, 1);
  player.pvx = 0;
  player.pvz = 0;
  player.slideTimer = 0;
  player.airSlideReady = false;
  player.crouching = false;
  player.coyote = 0;
  sfx.hit();
  flashEdge('rgba(239, 68, 68, 0.55)');
  spawnParticles(player.x, player.y + 0.12, player.z, 0xd1d5db, 12, 5.0);
  pushFeed('LEGS GAVE OUT ON IMPACT — GIVE THEM A SECOND', 'border-l-rose-500');
}

function clearLegBreak() {
  legBreak.active = false;
  legBreak.t = 0;
}

function legBreakPose(out = _legPoseOut) {
  const t = legBreak.t, d = legBreak.dur;
  const downT = 0.4, riseLen = 1.5, riseStart = d - riseLen;
  if (t < downT) {
    out.k = t / downT;
    out.phase = 'down';
    out.riseK = 0;
    return out;
  }
  if (t < riseStart) {
    out.k = 1;
    out.phase = 'hold';
    out.riseK = 0;
    return out;
  }
  const r = THREE.MathUtils.clamp((t - riseStart) / riseLen, 0, 1);
  const ease = r * r * (3 - 2 * r);
  out.k = 1 - ease;
  out.phase = 'rise';
  out.riseK = ease;
  return out;
}

const _idleOut = {
  armLx: 0, armLz: 0, armRx: 0, armRz: 0,
  elbowL: 0, elbowR: 0, torsoX: 0, torsoY: 0,
  headX: 0, headY: 0, hipY: 0
};
// Natural standing idle: quiet breathing most of the time, with an occasional
// watch-check (right wrist up, head dips to look) or an overhead stretch.
function idlePoseTargets(elapsed, out = _idleOut) {
  out.armLx = 0; out.armLz = 0; out.armRx = 0; out.armRz = 0;
  out.elbowL = 0; out.elbowR = 0; out.torsoX = 0; out.torsoY = 0;
  out.headX = 0; out.headY = 0; out.hipY = 0;

  const breath = Math.sin(elapsed * 1.5);
  out.torsoX = breath * 0.02;
  out.hipY = breath * 0.012;
  out.armLz = 0.03 + breath * 0.02;
  out.armRz = -0.03 - breath * 0.02;

  const cycle = 14.0;
  const phase = elapsed % cycle;
  const mode = Math.floor(elapsed / cycle) % 3;
  if (mode === 1 && phase < 3.2) {
    const k = Math.sin((phase / 3.2) * Math.PI);
    out.armRx = -1.15 * k;
    out.armRz = -0.35 * k;
    out.elbowR = -1.35 * k;
    out.headX = 0.28 * k;
    out.headY = -0.12 * k;
  } else if (mode === 2 && phase < 4.0) {
    const k = Math.sin((phase / 4.0) * Math.PI);
    out.armLx = -2.4 * k;
    out.armRx = -2.4 * k;
    out.armLz = 0.5 * k;
    out.armRz = -0.5 * k;
    out.elbowL = -0.4 * k;
    out.elbowR = -0.4 * k;
    out.torsoX = -0.18 * k;
    out.headX = -0.22 * k;
  }
  return out;
}

let wasSwimming = false;
let swimO2Warned = false;
let swimDrownT = 0;

// Only the nearest few sewer fixtures run as real PointLights; every fixture keeps
// its emissive mesh so the tunnel looks identical. We keep EXACTLY
// SEWER_LIGHT_COUNT roaming PointLights visible at all times (constant light count
// -> no shader recompiles), re-sorted at 5 Hz with hysteresis, and fade intensity
// over ~0.2 s when a slot retires/claims a fixture so swaps never pop.
const SEWER_LIGHT_COUNT = 4;
const SEWER_LIGHT_FADE = 0.2;
const SEWER_LIGHT_BASE = 30;
const sewerLightSlots = Array.from({ length: SEWER_LIGHT_COUNT }, () => ({
  light: null, fixture: null, fade: 0, target: 0
}));
let sewerLightSortT = 0;

function initSewerLightSlots() {
  for (let s = 0; s < sewerLightSlots.length; s++) {
    const slot = sewerLightSlots[s];
    if (!slot.light) {
      const l = new THREE.PointLight(0xffd27a, 0, 20, 2);
      l.visible = true; // stays visible forever; only intensity animates
      l.userData.baseIntensity = SEWER_LIGHT_BASE;
      scene.add(l);
      slot.light = l;
    }
  }
}

// Per-fixture flicker, identical in feel to the original first-10 loop.
function sewerFlicker(fixture, dt) {
  const chance = 1 - Math.pow(0.99, dt * 60);
  const lerp = 1 - Math.pow(0.9, dt * 60);
  let f = fixture.userData._flick;
  if (f === undefined) f = fixture.userData._flick = SEWER_LIGHT_BASE;
  if (Math.random() < chance) f = 10 + Math.random() * 30;
  else f += (SEWER_LIGHT_BASE - f) * lerp;
  fixture.userData._flick = f;
  return f;
}

function updateSewerLights(dt, elapsed, active) {
  const n = sewerLights.length;
  const step = dt / SEWER_LIGHT_FADE;

  if (!active || n === 0) {
    for (let s = 0; s < sewerLightSlots.length; s++) {
      const slot = sewerLightSlots[s];
      slot.target = 0;
      slot.fade = Math.max(0, slot.fade - step);
      if (slot.light) slot.light.intensity = SEWER_LIGHT_BASE * slot.fade;
    }
    sewerLightSortT = 0;
    return;
  }

  sewerLightSortT -= dt;
  if (sewerLightSortT <= 0) {
    sewerLightSortT = 0.2; // 5 Hz
    const order = [];
    for (let i = 0; i < n; i++) {
      const l = sewerLights[i];
      const dx = l.position.x - player.x, dz = l.position.z - player.z;
      order.push([i, dx * dx + dz * dz]);
    }
    order.sort((a, b) => a[1] - b[1]);

    const desired = new Set();
    for (let k = 0; k < SEWER_LIGHT_COUNT && k < order.length; k++) desired.add(order[k][0]);
    // Hysteresis: keep a held fixture unless it fell out of the nearest (count + 2).
    const keep = new Set();
    for (let k = 0; k < SEWER_LIGHT_COUNT + 2 && k < order.length; k++) keep.add(order[k][0]);
    const held = new Set();
    for (let s = 0; s < sewerLightSlots.length; s++) {
      const fx = sewerLightSlots[s].fixture;
      if (fx) {
        held.add(fx.userData.sewerIndex);
        if (keep.has(fx.userData.sewerIndex)) desired.add(fx.userData.sewerIndex);
      }
    }
    for (let s = 0; s < sewerLightSlots.length; s++) {
      const slot = sewerLightSlots[s];
      if (slot.fixture && !desired.has(slot.fixture.userData.sewerIndex)) slot.target = 0;
    }
    for (const idx of desired) {
      if (held.has(idx)) continue;
      let free = null;
      for (let s = 0; s < sewerLightSlots.length; s++) {
        const slot = sewerLightSlots[s];
        if (!slot.fixture && slot.fade <= 0) { free = slot; break; }
      }
      if (!free) break;
      const l = sewerLights[idx];
      l.userData.sewerIndex = idx;
      free.fixture = l;
      free.fade = 0;
      free.target = 1;
      free.light.position.copy(l.position);
      held.add(idx);
    }
  }

  for (let s = 0; s < sewerLightSlots.length; s++) {
    const slot = sewerLightSlots[s];
    if (slot.fade < slot.target) slot.fade = Math.min(slot.target, slot.fade + step);
    else if (slot.fade > slot.target) slot.fade = Math.max(slot.target, slot.fade - step);
    if (slot.fixture && slot.fade <= 0 && slot.target === 0) slot.fixture = null;
    if (slot.light) {
      if (slot.fixture) {
        slot.light.position.copy(slot.fixture.position);
        slot.light.intensity = sewerFlicker(slot.fixture, dt) * slot.fade;
      } else {
        slot.light.intensity = 0;
      }
    }
  }
}

function swimInputActive() {
  return Boolean(keys['KeyW'] || keys['KeyA'] || keys['KeyS'] || keys['KeyD']
    || keys['ArrowUp'] || keys['ArrowDown'] || keys['ArrowLeft'] || keys['ArrowRight']);
}
function swimDiveHeld() {
  return Boolean(keys['KeyC'] || keys['ControlLeft'] || keys['ControlRight']);
}
function swimSprintHeld() {
  return Boolean(keys['ShiftLeft'] || keys['ShiftRight']);
}

function clearSwimPosture() {
  swimState.active = false;
  swimState.submerged = false;
  swimState.wading = false;
  swimState.vx = 0;
  swimState.vy = 0;
  swimState.vz = 0;
  swimState.oxygen = swimState.maxOxygen;
  swimState.drownTick = 0;
  swimState.lastBodyId = null;
  swimO2Warned = false;
  swimDrownT = 0;
  wasSwimming = false;
  tpHip.rotation.set(0, 0, 0);
  tpHead.rotation.set(0, 0, 0);
  tpTorso.rotation.set(0, 0, 0);
  camera.rotation.z = 0;
}

function animateSwimRig(dt, elapsed) {
  const wb = getWaterBodyAt(player.x, player.z);
  const wave = wb ? sampleOceanWave(player.x, player.z, elapsed, wb.waveScale) : 0;
  const ph = swimState.strokePhase;
  const moving = swimInputActive();
  const sprinting = moving && swimSprintHeld();
  const lookPitch = THREE.MathUtils.clamp(swimState.pitch || 0, -1.2, 1.2);
  const descending = swimState.vy < -1.1 || swimDiveHeld();
  const diving = swimState.submerged && descending;
  const ascending = swimState.vy > 1.2 || Boolean(keys['Space']);
  const amp = moving ? (sprinting ? 1.3 : 1.0) : 0.55;
  const blend = Math.min(1, dt * 11);

  tpRig.position.set(
    player.x,
    player.y - 0.14 + wave * 0.45 + Math.sin(ph * 2) * 0.03 * amp,
    player.z
  );
  tpRig.rotation.y = swimState.yaw;

  let targetPitch;
  if (diving) {
    targetPitch = THREE.MathUtils.clamp(-1.54 + Math.min(-0.25, lookPitch * 0.8), -2.25, -1.65);
  } else if (swimState.submerged && moving) {
    targetPitch = THREE.MathUtils.clamp(-1.54 + lookPitch * 0.85, -2.25, -0.75);
  } else if (ascending) {
    targetPitch = -1.18;
  } else if (moving) {
    targetPitch = -1.52;
  } else {
    targetPitch = -1.22;
  }

  tpHip.rotation.x += (targetPitch - tpHip.rotation.x) * blend;
  tpHip.rotation.z = Math.sin(ph) * 0.16 * amp;
  tpHip.position.y = 0.88;
  tpHip.scale.y = 1;
  tpTorso.rotation.y = Math.sin(ph) * 0.14 * amp;

  tpHead.rotation.y = (!swimState.submerged && moving) ? Math.sin(ph) * 0.34 : 0;
  tpHead.rotation.x = 0.55;

  if (diving) {
    const kick = Math.sin(ph * 1.4);
    tpArmL.rotation.set(2.25 + kick * 0.12, 0, -0.12);
    tpArmR.rotation.set(2.25 - kick * 0.12, 0, 0.12);
    tpElbowL.rotation.x = 0.12;
    tpElbowR.rotation.x = 0.12;
    tpLegL.rotation.x = kick * 0.25;
    tpLegR.rotation.x = -kick * 0.25;
    tpKneeL.rotation.x = 0.18 + Math.max(0, -kick) * 0.2;
    tpKneeR.rotation.x = 0.18 + Math.max(0, kick) * 0.2;
  } else if (moving) {
    const l = Math.sin(ph), r = Math.sin(ph + Math.PI);
    tpArmL.rotation.set(1.35 + l * 1.55 * amp, 0, -0.18 - Math.max(0, l) * 0.42);
    tpArmR.rotation.set(1.35 + r * 1.55 * amp, 0, 0.18 + Math.max(0, r) * 0.42);
    tpElbowL.rotation.x = 0.35 + Math.max(0, Math.sin(ph + 0.7)) * 1.0;
    tpElbowR.rotation.x = 0.35 + Math.max(0, Math.sin(ph + Math.PI + 0.7)) * 1.0;
    tpLegL.rotation.x = l * 0.45 * amp;
    tpLegR.rotation.x = r * 0.45 * amp;
    tpKneeL.rotation.x = 0.12 + Math.max(0, -l) * 0.38;
    tpKneeR.rotation.x = 0.12 + Math.max(0, -r) * 0.38;
  } else {
    const s = Math.sin(ph * 0.8), c = Math.cos(ph * 0.8);
    tpArmL.rotation.set(0.85 + s * 0.24, 0, -0.85 - c * 0.18);
    tpArmR.rotation.set(0.85 - s * 0.24, 0, 0.85 + c * 0.18);
    tpElbowL.rotation.x = 0.55 + s * 0.2;
    tpElbowR.rotation.x = 0.55 - s * 0.2;
    tpLegL.rotation.x = s * 0.32;
    tpLegR.rotation.x = -s * 0.32;
    tpKneeL.rotation.x = 0.45 + Math.max(0, s) * 0.3;
    tpKneeR.rotation.x = 0.45 + Math.max(0, -s) * 0.3;
  }
}

function animateSwimFirstPerson() {
  const ph = swimState.strokePhase;
  const descending = swimState.vy < -1.1 || swimDiveHeld();
  const diving = swimState.submerged && descending;
  fpRight.pivot.visible = true;
  fpLeft.pivot.visible = true;
  if (diving) {
    fpRight.pivot.position.set(0.17, -0.20, -0.52);
    fpLeft.pivot.position.set(-0.17, -0.20, -0.52);
    fpRight.pivot.rotation.set(1.15, 0, 0.10);
    fpLeft.pivot.rotation.set(1.15, 0, -0.10);
    return;
  }
  const l = Math.sin(ph), r = Math.sin(ph + Math.PI);
  fpRight.pivot.position.set(0.30 + r * 0.06, -0.24 + Math.max(0, r) * 0.10, -0.34 - Math.max(0, r) * 0.30);
  fpRight.pivot.rotation.set(0.45 + r * 0.85, r * 0.12, r * 0.18);
  fpLeft.pivot.position.set(-0.30 + l * 0.06, -0.24 + Math.max(0, l) * 0.10, -0.34 - Math.max(0, l) * 0.30);
  fpLeft.pivot.rotation.set(0.45 + l * 0.85, l * 0.12, -l * 0.18);
}

function updateSwimFeedback(dt) {
  const sprinting = swimInputActive() && swimSprintHeld();
  gameState.stamina = Math.max(0, Math.min(100, gameState.stamina + (sprinting ? -6 : 12) * dt));
  if (swimState.submerged) {
    swimState.oxygen = Math.max(0, swimState.oxygen - (sprinting ? 8.5 : 5.5) * dt);
    if (swimState.oxygen <= 25 && !swimO2Warned) {
      swimO2Warned = true;
      pushFeed('LOW OXYGEN — SURFACE FOR AIR!', 'border-l-amber-400');
    }
    if (swimState.oxygen <= 0) {
      swimDrownT += dt;
      if (swimDrownT >= 1.0) {
        swimDrownT = 0;
        applyPlayerDamage(12, 'DROWNING');
      }
    }
  } else {
    swimState.oxygen = Math.min(swimState.maxOxygen, swimState.oxygen + 22 * dt);
    if (swimState.oxygen > 35) swimO2Warned = false;
    swimDrownT = 0;
  }
}

export function findMantleTarget() {
  if (gameState.inCar || player.mantle.active || meteorDrop.active || legBreak.active || player.ragdoll) return null;
  if (swimState.active && swimState.submerged) return null;
  const fwdX = -Math.sin(player.yaw);
  const fwdZ = -Math.cos(player.yaw);
  const probeX = player.x + fwdX * 0.95;
  const probeZ = player.z + fwdZ * 0.95;
  const landX = player.x + fwdX * 1.48;
  const landZ = player.z + fwdZ * 1.48;
  const landMinX = landX - 0.3, landMaxX = landX + 0.3;
  const landMinZ = landZ - 0.3, landMaxZ = landZ + 0.3;
  const query = hooks.queryWorldBoxes;
  let bestTop = null;
  const probeCands = query ? query(probeX, probeZ, 1.0) : worldBoxes;
  for (let i = 0; i < probeCands.length; i++) {
    const b = probeCands[i];
    if (!b.climbable) continue;
    if (probeX < b.minX - 0.35 || probeX > b.maxX + 0.35 || probeZ < b.minZ - 0.35 || probeZ > b.maxZ + 0.35) continue;
    const rise = b.maxY - player.y;
    if (rise >= 0.45 && rise <= 2.38 && (bestTop === null || b.maxY > bestTop)) {
      let blockedAbove = false;
      const landCands = query ? query(landX, landZ, 0.5) : worldBoxes;
      for (let j = 0; j < landCands.length; j++) {
        const ob = landCands[j];
        if (ob === b) continue;
        if (landMaxX > ob.minX && landMinX < ob.maxX && landMaxZ > ob.minZ && landMinZ < ob.maxZ) {
          if (ob.maxY > b.maxY + 0.1 && ob.minY < b.maxY + 1.55) {
            blockedAbove = true;
            break;
          }
        }
      }
      if (!blockedAbove) bestTop = b.maxY;
    }
  }
  if (bestTop === null) return null;
  return { x: landX, y: bestTop, z: landZ };
}

export function getNearestElevatorPad() {
  if (gameState.inCar || meteorDrop.active || legBreak.active) return null;
  for (let i = 0; i < skyscrapers.length; i++) {
    const sk = skyscrapers[i];
    const lobbyDx = player.x - sk.lobbyPad.x, lobbyDz = player.z - sk.lobbyPad.z;
    if (lobbyDx * lobbyDx + lobbyDz * lobbyDz < 4.84 && Math.abs(player.y - sk.lobbyPad.y) < 1.5) {
      return { sk, toRoof: true, dest: sk.roofPad };
    }
    const roofDx = player.x - sk.roofPad.x, roofDz = player.z - sk.roofPad.z;
    if (roofDx * roofDx + roofDz * roofDz < 5.76 && Math.abs(player.y - sk.roofPad.y) < 1.8) {
      return { sk, toRoof: false, dest: sk.lobbyPad };
    }
  }
  return null;
}

export function triggerRightHandAttack() {
  if (gameState.inCar || player.attackTimer > 0 || meteorDrop.active || legBreak.active) return;
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  if (!w.isRanged && tryCollectStoreStock()) return;
  player.attackDuration = w.cooldown;
  player.attackTimer = w.cooldown;
  player.hitApplied = false;
  player._copHit = false;
  if (w.isRanged) {
    if (w.id === 'hotdog_shooter') fireBallisticWiener();
    player.hitApplied = true;
  } else {
    if (w.id === 'fists') {
      player.punchCombo = (player.punchCombo + 1) % 2;
      playPunchSfx();
    } else {
      sfx.swing();
    }
  }
}

export function evaluateMeleeHit() {
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  if (w.isRanged) return;
  const fwdX = -Math.sin(player.yaw);
  const fwdZ = -Math.cos(player.yaw);
  const reach = w.reach;
  const guest = hooks.mpIsGuest();

  for (let i = smashableCrates.length - 1; i >= 0; i--) {
    const c = smashableCrates[i];
    const dx = c.x - player.x;
    const dz = c.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= reach && Math.abs(c.y - player.y) < 1.6) {
      const dot = dist > 0.01 ? (dx * fwdX + dz * fwdZ) / dist : 1;
      if (dot > 0.45) {
        sfx.hit();
        spawnParticles(c.x, c.y + 0.55, c.z, 0xd97706, 8, 4.5);
        if (guest) {
          hooks.mpWorldEvent({ t: 'crate_hit', netId: c.netId, a: w.damage });
        } else {
          c.hp -= w.damage;
          if (c.hp <= 0) {
            sfx.smash();
            spawnParticles(c.x, c.y + 0.55, c.z, 0x92400e, 14, 6.5);
            const lootRec = destroyCrate(c, true);
            hooks.mpWorldEvent({
              t: 'crate_dead', netId: c.netId, x: c.x, y: c.y, z: c.z,
              loot: lootRec ? { netId: lootRec.netId, type: lootRec.type, id: lootRec.id, x: lootRec.x, y: lootRec.y, z: lootRec.z } : null
            });
            pushFeed('CRATE SMASHED!', 'border-l-amber-400');
          }
        }
        return;
      }
    }
  }

  for (let i = hazardBarrels.length - 1; i >= 0; i--) {
    const b = hazardBarrels[i];
    const dx = b.x - player.x;
    const dz = b.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= reach && Math.abs(b.y - player.y) < 1.6) {
      const dot = dist > 0.01 ? (dx * fwdX + dz * fwdZ) / dist : 1;
      if (dot > 0.45) {
        sfx.hit();
        destroyBarrel(b);
        return;
      }
    }
  }

}

export function applyPlayerDamage(amount, sourceLabel) {
  if (cinematicRespawnActive) return;
  if (gameState.damageCooldown > 0) return;
  gameState.damageCooldown = 0.45;
  gameState.hp = Math.max(0, gameState.hp - amount);
  playHurtSfx();
  flashEdge('rgba(239, 68, 68, 0.48)');
  pushFeed(`-${Math.round(amount)} HP (${sourceLabel})`, 'border-l-rose-500');
  if (gameState.hp <= 0) {
    if (gameState.inCar) exitCurrentCar(true);
    if (hooks.mpIsGuest()) {
      hooks.mpWorldEvent({ t: 'died' });
      gameState.hp = gameState.maxHp;
      gameState.stamina = 100;
      gameState.cash = Math.max(0, gameState.cash - 50);
      climb.on = false;
      clearSwimPosture();
      clearLegBreak();
      player.ragdoll = false;
      player.x = aura.hospitalSpawn ? aura.hospitalSpawn.x : -11.5;
      player.y = 0.18;
      player.z = aura.hospitalSpawn ? aura.hospitalSpawn.z : 18.5;
      player.vy = 0;
      player.pvx = 0;
      player.pvz = 0;
      player.grounded = true;
      player.peakAirY = 0.18;
      player.slideTimer = 0;
      player.airSlideReady = false;
    } else {
      // Play the full zoom-out / black & white cardiac sequence before respawning.
      clearWantedLevel();
      hooks.mpWorldEvent({ t: 'player_died' });
      triggerCinematicRespawn();
    }
    const wasted = getEl('wasted-screen');
    if (wasted) {
      const cause = getEl('wasted-cause');
      if (cause) cause.textContent = sourceLabel;
      wasted.style.display = 'flex';
      clearTimeout(wasted._t);
      wasted._t = setTimeout(() => { wasted.style.display = 'none'; }, 2600);
    }
    pushFeed(aura.hospitalSpawn ? 'REVIVED AT AURA GENERAL HOSPITAL (-$50 MEDICAL FEE)' : 'REVIVED AT CENTRAL PLAZA (-$50 MEDICAL FEE)', 'border-l-rose-500');
  }
  hooks.updateHUD();
}

export function triggerMeteorLanding(targetX, targetZ, startAlt = 260) {
  let rawX = player.x;
  let rawZ = player.z;
  let alt = startAlt;

  if (targetX && typeof targetX === 'object') {
    if (Number.isFinite(targetX.x)) rawX = targetX.x;
    if (Number.isFinite(targetX.z)) rawZ = targetX.z;
    if (Number.isFinite(targetX.altitude)) alt = targetX.altitude;
  } else {
    if (Number.isFinite(targetX)) rawX = targetX;
    if (Number.isFinite(targetZ)) rawZ = targetZ;
  }

  if (gameState.inCar) exitCurrentCar(true);

  climb.on = false;
  player.attackTimer = 0;
  player.mantle.active = false;
  player.slideTimer = 0;
  player.airSlideReady = false;
  player.crouching = false;
  player.coyote = 0;
  player.ragdoll = false;
  inputState.isPrimaryFireHeld = false;
  gameState.isAiming = false;
  clearLegBreak();
  clearSwimPosture();

  const clamped = clampMeteorPosition(rawX, rawZ);
  const floorY = computeSupportFloor(clamped.x, clamped.z, 300, 0.5);
  const spawnY = Math.max(alt, floorY + 180);

  meteorDrop.active = true;
  meteorDrop.timer = 0;
  meteorDrop.x = clamped.x;
  meteorDrop.y = spawnY;
  meteorDrop.z = clamped.z;
  meteorDrop.vx = 0;
  meteorDrop.vy = -31;
  meteorDrop.vz = 0;
  meteorDrop.cameraShake = 0;

  player.x = clamped.x;
  player.y = spawnY;
  player.z = clamped.z;
  player.vy = 0;
  player.pvx = 0;
  player.pvz = 0;
  player.grounded = false;
  player.peakAirY = spawnY;

  resetSkydiveFlameTrail();
  fpRoot.visible = false;
  tpRig.visible = true;
  tpRig.position.set(player.x, player.y, player.z);
  tpRig.rotation.set(0, player.yaw, 0);
  meteorCore.visible = false;
  meteorGroup.visible = true;
  meteorGroup.position.set(player.x, player.y + 0.9, player.z);
  meteorReticle.visible = true;

  const banner = getEl('meteor-aim-banner');
  if (banner) banner.style.display = 'flex';

  if (typeof sfx.meteorDive === 'function') sfx.meteorDive();
  pushFeed('SKYDIVE DROP INBOUND — STEER WITH [WASD] • [SHIFT] FAST DIVE', 'border-l-amber-400');
  updateZoneAndPrompts(true);
}

let cinematicRespawnActive = false;
let cinematicRespawnPhase = 0;
let cinematicRespawnTimer = 0;
let savedThirdPerson = 0;
let savedFogColor = null;
let savedFogDensity = 0.0015;

export function triggerCinematicRespawn() {
  if (cinematicRespawnActive) return;
  cinematicRespawnActive = true;
  cinematicRespawnPhase = 0;
  cinematicRespawnTimer = 0;
  savedThirdPerson = gameState.thirdPerson || 0;
  if (scene.fog) {
    savedFogColor = scene.fog.color ? scene.fog.color.clone() : null;
    savedFogDensity = scene.fog.density ?? 0.0015;
  }

  if (gameState.inCar) exitCurrentCar(true);

  climb.on = false;
  player.attackTimer = 0;
  player.mantle.active = false;
  player.slideTimer = 0;
  player.airSlideReady = false;
  player.crouching = false;
  player.coyote = 0;
  player.ragdoll = false;
  clearLegBreak();
  clearSwimPosture();

  inputState.isPrimaryFireHeld = false;
  gameState.isAiming = false;

  const hudEl = getEl('hud');
  if (hudEl) hudEl.style.display = 'none';
  const pauseEl = getEl('pause-menu');
  if (pauseEl) pauseEl.style.display = 'none';
  const radialEl = getEl('radial-menu');
  if (radialEl) radialEl.style.display = 'none';

  sfx.hit();
  flashEdge('rgba(239, 68, 68, 0.8)');
  pushFeed('CARDIAC EVENT DETECTED — INITIATING ORBITAL RESPAWN', 'border-l-rose-500');

  gameState.thirdPerson = 1;
  fpRoot.visible = false;
  tpRig.visible = true;
}

function updateCinematicRespawn(dt) {
  if (!cinematicRespawnActive) return;

  cinematicRespawnTimer += dt;

  // Keep the collapse animation anchored to the player's real location so it
  // never plays at a stale/origin transform left over from first-person play.
  tpRig.position.set(player.x, player.y, player.z);
  tpRig.rotation.y = player.yaw;

  // Phase 0: Heart attack collapse (0-2.5s)
  if (cinematicRespawnPhase === 0) {
    const t = Math.min(1, cinematicRespawnTimer / 2.6);
    // Hands fly up to clutch the chest over the heart, then the body gives out.
    const clutch = Math.min(1, t / 0.32);
    const clutchEase = clutch * clutch * (3 - 2 * clutch);
    const fallT = t < 0.42 ? 0 : (t - 0.42) / 0.58;
    const fall = fallT * fallT * (3 - 2 * fallT);

    tpArmL.rotation.set(1.25 * clutchEase - 0.4 * fall, 0, -0.55 * clutchEase);
    tpArmR.rotation.set(1.25 * clutchEase - 0.4 * fall, 0, 0.55 * clutchEase);
    tpElbowL.rotation.x = 1.6 * clutchEase;
    tpElbowR.rotation.x = 1.6 * clutchEase;
    tpTorso.rotation.x = -0.25 * clutchEase - 0.55 * fall;
    tpHead.rotation.x = -0.15 * clutchEase + 0.55 * fall;
    tpHip.rotation.x = -1.5 * fall;
    tpHip.position.y = 0.90 - 0.62 * fall;
    tpLegL.rotation.x = 0.7 * fall;
    tpLegR.rotation.x = 0.7 * fall;
    tpKneeL.rotation.x = 0.9 * fall;
    tpKneeR.rotation.x = 0.9 * fall;

    // Camera pushes IN on the face, then eases back a touch as they collapse.
    const camDist = 3.65 - 2.55 * clutchEase + 1.1 * fall;
    const faceY = player.y + 1.42 - 0.9 * fall;
    const cosP = Math.cos(player.pitch);
    const camX = player.x + Math.sin(player.yaw) * cosP * camDist;
    const camY = player.y + 1.56 + 0.25 * clutchEase - 0.5 * fall;
    const camZ = player.z + Math.cos(player.yaw) * cosP * camDist;
    camera.position.set(camX, camY, camZ);
    camera.lookAt(player.x, faceY, player.z);

    // Fade toward black & white as the heart gives out.
    if (clutchEase > 0.25 && scene.fog) {
      const bwFactor = (clutchEase - 0.25) / 0.75;
      if (scene.fog.color) scene.fog.color.setRGB(0.5, 0.5, 0.5);
      if ('density' in scene.fog) scene.fog.density = 0.008 + bwFactor * 0.018;
    }

    if (t >= 1) {
      cinematicRespawnPhase = 1;
      cinematicRespawnTimer = 0;
      flashEdge('rgba(0, 0, 0, 0.85)');
      if (typeof sfx.meteorDive === 'function') sfx.meteorDive();
    }
  }
  // Phase 1: White flash hold / transition (2.5-3.5s)
  else if (cinematicRespawnPhase === 1) {
    const t = Math.min(1, cinematicRespawnTimer / 1.2);
    // Zoom back out while the world drains to black & white, then to black.
    flashEdge(`rgba(0, 0, 0, ${t})`);

    const zoomFactor = 1 + t * 6;
    const camDist = 3.65 * zoomFactor;
    const cosP = Math.cos(player.pitch);
    const camX = player.x + Math.sin(player.yaw) * cosP * camDist;
    const camY = player.y + 1.0 + camDist * 0.6;
    const camZ = player.z + Math.cos(player.yaw) * cosP * camDist;
    camera.position.set(camX, camY, camZ);
    camera.lookAt(player.x, player.y + 0.5, player.z);
    if (scene.fog) {
      if (scene.fog.color) scene.fog.color.setRGB(0.5, 0.5, 0.5);
      if ('density' in scene.fog) scene.fog.density = 0.03;
    }

    if (t >= 1) {
      cinematicRespawnPhase = 2;
      cinematicRespawnTimer = 0;
      if (scene.fog) {
        if (scene.fog.color) {
          if (savedFogColor) scene.fog.color.copy(savedFogColor);
          else scene.fog.color.set(0x87ceeb);
        }
        if ('density' in scene.fog) scene.fog.density = savedFogDensity;
      }
      triggerMeteorLanding();
    }
  }
  // Phase 2: Meteor descent (handled by meteorDrop.active in stepSimulation)
  else if (cinematicRespawnPhase === 2) {
    if (!meteorDrop.active) {
      cinematicRespawnPhase = 3;
      cinematicRespawnTimer = 0;
      gameState.hp = gameState.maxHp;
      gameState.stamina = 100;
      gameState.cash = Math.max(0, gameState.cash - 50);
    }
  }
  // Phase 3: Post-landing recovery
  else if (cinematicRespawnPhase === 3) {
    const t = Math.min(1, cinematicRespawnTimer / 2.0);

    const targetFov = 72;
    if (Math.abs(camera.fov - targetFov) > 0.1) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5);
      camera.updateProjectionMatrix();
    }

    if (t >= 1) {
      cinematicRespawnActive = false;
      cinematicRespawnPhase = 0;
      cinematicRespawnTimer = 0;
      gameState.thirdPerson = savedThirdPerson;
      fpRoot.visible = !gameState.thirdPerson;
      tpRig.visible = Boolean(gameState.thirdPerson);
      const hudEl = getEl('hud');
      if (hudEl) hudEl.style.display = 'block';
      pushFeed('REVIVED VIA SKYDIVE DROP (-$50 MEDICAL FEE)', 'border-l-emerald-400');
      hooks.updateHUD();
    }
  }
}

let _promptT = 0;
const _pTxt = new WeakMap(), _pCls = new WeakMap();
function pText(el, v) { if (el && _pTxt.get(el) !== v) { _pTxt.set(el, v); el.textContent = v; } }
function pShow(el, on) { if (el && _pCls.get(el) !== on) { _pCls.set(el, on); el.classList.toggle('hidden', !on); } }

const BIOME_LABELS = {
  alpine: 'FROSTPINE ALPINE',
  woods: 'EMERALD WOODS',
  cove: 'SUNSET COVE',
  jungle: 'VERDANT JUNGLE',
  desert: 'REDROCK DESERT',
  japan: 'JAPAN - AURAFUJI ISLAND',
  hills: 'AURA HILLS',
  mountains: 'SOUTHERN RANGE',
  highland: 'AURA HEIGHTS',
  sea: 'OPEN WATER'
};

export function updateZoneAndPrompts(force = false) {
  const now = performance.now();
  if (!force && now - _promptT < 100) return;
  _promptT = now;
  let zone = 'SUNNYVALE CITY';
  for (let i = 0; i < enterableZones.length; i++) {
    const ez = enterableZones[i];
    if (player.x >= ez.minX && player.x <= ez.maxX && player.z >= ez.minZ && player.z <= ez.maxZ && player.y < 5.0) {
      zone = ez.name;
      break;
    }
  }
  if (zone === 'SUNNYVALE CITY') {
    const b = biomeAt(player.x, player.z);
    const pz = PLAN.planZone(player.x, player.z);
    const onI88 = (player.x >= 140 && player.x <= 164 && player.z > -200 && player.z < 920) || (player.z >= 87 && player.z <= 109 && player.y > 2.2);
    if (onI88) zone = 'I-88 INTERSTATE FREEWAY';
    else if (pz) zone = pz;
    else if (b !== 'city') zone = BIOME_LABELS[b] || 'SUNNYVALE CITY';
    else if (player.z > 380) zone = player.z < 450 ? 'SANTA AURA BOARDWALK' : 'LOS AURA';
    else if (Math.abs(player.x) < 17 && Math.abs(player.z) < 17) zone = 'CENTRAL PLAZA';
    else if (player.z < -72) zone = player.z < -192 ? 'SUNNYVALE' : 'DOWNTOWN SKYSCRAPER DISTRICT';
    else if (player.x < -22 && player.z < -22) zone = 'COMMERCIAL DISTRICT';
    else if (player.x > 22 && player.z < -22) zone = 'BRICKWOOD APARTMENTS';
    else if (player.x > 22 && player.z > 22) zone = 'HARBOR CONTAINER YARD';
    else zone = 'SUBURBAN NEIGHBORHOOD';
  }
  if (swimState.active) {
    const wb = getWaterBodyAt(player.x, player.z);
    zone = wb && wb.isOcean ? 'OPEN WATER' : 'RIVER SWIM';
  }
  gameState.zoneName = zone;
  const promptEl = getEl('interact-prompt');
  const mantleEl = getEl('mantle-prompt');
  const keyEl = getEl('interact-key');
  const textEl = getEl('interact-text');
  if (meteorDrop.active) { pShow(promptEl, false); pShow(mantleEl, false); return; }
  if (gameState.inCar) { pShow(promptEl, true); pText(keyEl, 'F'); pText(textEl, 'EXIT VEHICLE'); pShow(mantleEl, false); return; }
  let nearRefill = null;
  for (let i = 0; i < sausageRefillZones.length; i++) {
    const zoneObj = sausageRefillZones[i];
    const rdx = player.x - zoneObj.x, rdz = player.z - zoneObj.z;
    if (rdx * rdx + rdz * rdz < 9.61 && Math.abs(player.y - zoneObj.y) < 1.8) { nearRefill = zoneObj; break; }
  }
  if (nearRefill) {
    pShow(promptEl, true); pText(keyEl, 'E'); pText(textEl, `REFILL SAUSAGES (${gameState.hotdogAmmo}/${MAX_HOTDOG_AMMO})`);
  } else {
    const elev = getNearestElevatorPad();
    if (elev) {
      pShow(promptEl, true); pText(keyEl, 'F');
      pText(textEl, elev.toRoof ? `RIDE ELEVATOR TO ROOF (${elev.sk.name})` : 'RIDE ELEVATOR TO LOBBY');
    } else {
      const nearCar = swimState.active ? null : getNearestVehicle(4.2);
      let nearNpc = null;
      if (!swimState.active) {
        for (let i = 0; i < npcs.length; i++) {
          const npc = npcs[i];
          if (!npc.spawned || npc.asleep) continue;
          const ndx = player.x - npc.x, ndz = player.z - npc.z;
          if (ndx * ndx + ndz * ndz < 6.25 && Math.abs(player.y - (npc.y ?? 0.18)) < 1.8) { nearNpc = npc; break; }
        }
      }
      if (nearCar) { pShow(promptEl, true); pText(keyEl, 'F'); pText(textEl, `DRIVE ${nearCar.v.name}`); }
      else if (nearNpc) { pShow(promptEl, true); pText(keyEl, 'E'); pText(textEl, `TALK TO ${nearNpc.name}`); }
      else { pShow(promptEl, false); }
    }
  }
  pShow(mantleEl, !!findMantleTarget());
}

function stepParticles(dt) {
  let i = particleBursts.length - 1;
  while (i >= 0) {
    const pt = particleBursts[i];
    pt.life -= dt;
    if (pt.life <= 0) {
      worldRoot.remove(pt.mesh);
      const last = particleBursts.length - 1;
      if (i !== last) particleBursts[i] = particleBursts[last];
      particleBursts.pop();
    } else {
      pt.vy -= 14 * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y += pt.vy * dt;
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.scale.setScalar(Math.max(0.01, pt.life));
    }
    i--;
  }
}

const _predPosOut = { x: 0, z: 0 };
let meteorReticleSurfaceTimer = 0;
let meteorReticleSurfaceX = NaN;
let meteorReticleSurfaceZ = NaN;
let meteorReticleSurfaceY = 0;

// --- Camera solid/terrain clearance -----------------------------------------
// After the camera is placed each frame, make sure it never sits inside opaque
// world geometry (bridges, overpasses, roofs, walls) or below the terrain.
// Non-opaque / water / trigger volumes are ignored so the camera passes through
// them exactly like the player can.
const CAM_NONOPAQUE_TAG = /water|trigger|zone|non.?solid|nosolid|decor|foliage|grass|canopy|cloud|smoke|glass|window/i;
function cameraSolidBlocks(b) {
  if (!b || b.dead) return false;
  if (b.noCameraClip || b.trigger || b.water || b.nonOpaque || b.opaque === false) return false;
  return !CAM_NONOPAQUE_TAG.test(String(b.tag || ''));
}

function isPlayerUnderground() {
  if (!under() || swimState.active) return false;
  const th = terrainH(player.x, player.z);
  if (th > -90 && player.y >= th - 0.6) return false;
  return true;
}

function enforceCameraClearance() {
  const cam = camera.position;
  // Never sink below the terrain while above ground.
  if (!isPlayerUnderground()) {
    const th = terrainH(cam.x, cam.z);
    if (th > -90 && cam.y < th + 0.25) cam.y = th + 0.25;
  }
  const query = hooks.queryWorldBoxes;
  if (!query) return;
  const px = player.x;
  const py = player.y + (player.eyeHeight || 1.62);
  const pz = player.z;
  let cx = cam.x, cy = cam.y, cz = cam.z;
  for (let guard = 0; guard < 12; guard++) {
    const cands = query(cx, cz, 0.3);
    let inside = null;
    for (let i = 0; i < cands.length; i++) {
      const b = cands[i];
      if (!cameraSolidBlocks(b)) continue;
      if (cx > b.minX - 0.2 && cx < b.maxX + 0.2 &&
          cy > b.minY - 0.2 && cy < b.maxY + 0.2 &&
          cz > b.minZ - 0.2 && cz < b.maxZ + 0.2) {
        inside = b;
        break;
      }
    }
    if (!inside) break;
    const dx = px - cx, dy = py - cy, dz = pz - cz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.5) break;
    const step = Math.min(0.35, dist);
    cx += (dx / dist) * step;
    cy += (dy / dist) * step;
    cz += (dz / dist) * step;
  }
  cam.set(cx, cy, cz);
}

export function stepSimulation(dt, elapsed) {
  if (gameState.damageCooldown > 0) gameState.damageCooldown -= dt;
  if (gameState.speedBoostTimer > 0) gameState.speedBoostTimer -= dt;
  if (gameState.hp > 0 && gameState.hp < gameState.maxHp && gameState.damageCooldown <= 0) {
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 3.5 * dt);
  }
  if (meteorDrop.active) {
    wasSwimming = false;
    fpRoot.visible = false;
    tpRig.visible = true;
    meteorCore.visible = false;
    meteorDrop.timer += dt;
    const moveFwd = (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
    const moveRight = (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
    const fastDive = Boolean(keys['ShiftLeft'] || keys['ShiftRight'] || keys['Space']);
    const sinYaw = Math.sin(player.yaw);
    const cosYaw = Math.cos(player.yaw);
    const sinPitch = Math.sin(player.pitch);
    const cosPitch = Math.cos(player.pitch);
    const fwdX = -sinYaw;
    const fwdZ = -cosYaw;
    const rightX = cosYaw;
    const rightZ = -sinYaw;
    const aimHorizMag = Math.max(0, cosPitch) * 46;
    const targetVx = (fwdX * moveFwd + rightX * moveRight) * 68 + fwdX * aimHorizMag * 0.72;
    const targetVz = (fwdZ * moveFwd + rightZ * moveRight) * 68 + fwdZ * aimHorizMag * 0.72;
    const targetVy = fastDive ? -74 : -31;
    const steerBlend = Math.min(1, dt * 6.5);
    meteorDrop.vx += (targetVx - meteorDrop.vx) * steerBlend;
    meteorDrop.vz += (targetVz - meteorDrop.vz) * steerBlend;
    meteorDrop.vy += (targetVy - meteorDrop.vy) * steerBlend;
    const meteorPosition = clampMeteorPosition(meteorDrop.x + meteorDrop.vx * dt, meteorDrop.z + meteorDrop.vz * dt);
    meteorDrop.x = meteorPosition.x;
    meteorDrop.z = meteorPosition.z;
    const prevMeteorY = meteorDrop.y;
    meteorDrop.y += meteorDrop.vy * dt;
    player.x = meteorDrop.x;
    player.y = meteorDrop.y;
    player.z = meteorDrop.z;

    // Pose the third-person player rig in a belly-to-earth skydive arch (or head-first fast dive)
    _skydiveDiveBlend += ((fastDive ? 1 : 0) - _skydiveDiveBlend) * Math.min(1, dt * 8);
    const db = _skydiveDiveBlend;
    const horizSpd = Math.hypot(meteorDrop.vx, meteorDrop.vz);
    const desiredSkyYaw = horizSpd > 3.5 ? Math.atan2(-meteorDrop.vx, -meteorDrop.vz) : player.yaw;
    if (typeof player.bodyYaw !== 'number') player.bodyYaw = player.yaw;
    player.bodyYaw += wrapAngleDiff(desiredSkyYaw, player.bodyYaw) * Math.min(1, dt * 8);

    const flutterFreq = fastDive ? 26 : 16;
    const flutterAmp = fastDive ? 0.06 : 0.14;
    const wL = Math.sin(elapsed * flutterFreq) * flutterAmp;
    const wR = Math.sin(elapsed * flutterFreq + 1.9) * flutterAmp;

    tpRig.position.set(player.x, player.y + 0.35, player.z);
    tpRig.rotation.set(0, player.bodyYaw, 0);
    tpHip.scale.y = 1;
    tpHip.position.y = 0.90;
    tpHip.rotation.x = THREE.MathUtils.lerp(-1.38, -2.52, db);
    tpHip.rotation.z = THREE.MathUtils.clamp(-moveRight * 0.28, -0.35, 0.35);
    tpTorso.rotation.set(THREE.MathUtils.lerp(-0.22, 0.06, db), 0, 0);
    tpHead.rotation.set(THREE.MathUtils.lerp(0.68, 0.85, db), 0, 0);

    tpArmL.rotation.set(
      THREE.MathUtils.lerp(1.25 + wL, -0.25 + wL * 0.5, db),
      0,
      THREE.MathUtils.lerp(-0.98, -0.16, db)
    );
    tpArmR.rotation.set(
      THREE.MathUtils.lerp(1.25 + wR, -0.25 + wR * 0.5, db),
      0,
      THREE.MathUtils.lerp(0.98, 0.16, db)
    );
    tpElbowL.rotation.x = THREE.MathUtils.lerp(0.85 + wL * 0.5, 0.16, db);
    tpElbowR.rotation.x = THREE.MathUtils.lerp(0.85 + wR * 0.5, 0.16, db);

    tpLegL.rotation.set(
      THREE.MathUtils.lerp(-0.36 + wR * 0.45, -0.06, db),
      0,
      THREE.MathUtils.lerp(-0.18, -0.04, db)
    );
    tpLegR.rotation.set(
      THREE.MathUtils.lerp(-0.36 + wL * 0.45, -0.06, db),
      0,
      THREE.MathUtils.lerp(0.18, 0.04, db)
    );
    tpKneeL.rotation.x = THREE.MathUtils.lerp(0.74, 0.10, db);
    tpKneeR.rotation.x = THREE.MathUtils.lerp(0.74, 0.10, db);

    const timeToImpact = Math.max(0.05, (meteorDrop.y - 0.18) / Math.max(12, Math.abs(meteorDrop.vy)));
    const predictedPosition = clampMeteorPosition(
      meteorDrop.x + meteorDrop.vx * timeToImpact * 0.55,
      meteorDrop.z + meteorDrop.vz * timeToImpact * 0.55,
      _predPosOut
    );
    const predX = predictedPosition.x;
    const predZ = predictedPosition.z;
    meteorReticleSurfaceTimer -= dt;
    const targetDx = predX - meteorReticleSurfaceX;
    const targetDz = predZ - meteorReticleSurfaceZ;
    if (meteorReticleSurfaceTimer <= 0 || targetDx * targetDx + targetDz * targetDz > 4) {
      meteorReticleSurfaceY = computeSupportFloor(predX, predZ, 90, 0.5);
      meteorReticleSurfaceX = predX;
      meteorReticleSurfaceZ = predZ;
      meteorReticleSurfaceTimer = 0.1;
    }
    meteorReticle.visible = true;
    meteorReticle.position.set(predX, meteorReticleSurfaceY + 0.08, predZ);
    meteorReticle.rotation.y += dt * 2.5;
    const pulseScale = 1 + Math.sin(elapsed * 10) * 0.12;
    if (meteorReticle.children[0]) meteorReticle.children[0].scale.setScalar(pulseScale);
    const targetLabelEl = getEl('meteor-target-label');
    if (targetLabelEl) {
      const locTag = predX >= 164 ? 'REDROCK DESERT'
        : predZ < -72 ? 'DOWNTOWN SKYSCRAPERS'
        : (predX >= 140 || (predZ >= 87 && predZ <= 109)) ? 'I-88 FREEWAY'
        : 'SUNNYVALE CITY';
      targetLabelEl.textContent = `TARGET: ${locTag} (${Math.round(predX)}, ${Math.round(predZ)}) • ALT ${Math.max(0, Math.round(meteorDrop.y))}M`;
    }

    // Stream the flame.png wake and world-space flame trail behind the skydiver
    meteorGroup.visible = true;
    meteorGroup.position.set(player.x, player.y + 0.95, player.z);
    meteorGroup.lookAt(
      player.x + meteorDrop.vx * 0.25,
      player.y + 0.95 + meteorDrop.vy * 0.25,
      player.z + meteorDrop.vz * 0.25
    );
    const flamePulse = 1 + Math.sin(elapsed * 31) * 0.12 + Math.random() * 0.08;
    const flameStretch = (fastDive ? 1.55 : 0.95) * flamePulse;
    for (let i = 0; i < meteorFlame.children.length; i++) {
      meteorFlame.children[i].scale.set(1, flameStretch, 1);
      meteorFlamePlanes[i].rotation.y += dt * (2.6 + i * 1.9);
    }
    flameMat.opacity = 0.84 + Math.sin(elapsed * 23) * 0.12;

    const velLen = Math.hypot(meteorDrop.vx, meteorDrop.vy, meteorDrop.vz) || 1;
    const trailRate = fastDive ? 55 : 38;
    _skydiveTrailAccum += dt * trailRate;
    while (_skydiveTrailAccum >= 1) {
      _skydiveTrailAccum -= 1;
      spawnSkydiveFlameNode(
        player.x - (meteorDrop.vx / velLen) * 0.75,
        player.y + 0.95 - (meteorDrop.vy / velLen) * 0.75,
        player.z - (meteorDrop.vz / velLen) * 0.75,
        meteorDrop.vx,
        meteorDrop.vy,
        meteorDrop.vz,
        fastDive
      );
    }
    stepSkydiveFlameTrail(dt);

    const diveFov = fastDive ? 90 : 76;
    if (Math.abs(camera.fov - diveFov) > 0.2) {
      camera.fov += (diveFov - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
    }
    const camBackDist = 6.2;
    const camOffsetX = sinYaw * cosPitch * camBackDist;
    const camOffsetY = -sinPitch * camBackDist + 2.1;
    const camOffsetZ = cosYaw * cosPitch * camBackDist;
    camera.position.set(player.x + camOffsetX, player.y + camOffsetY, player.z + camOffsetZ);
    camera.lookAt(
      player.x - sinYaw * 12,
      Math.max(0.2, player.y + sinPitch * 12 - 3.2),
      player.z - cosYaw * 12
    );
    // Probe from the previous (higher) altitude so a fast dive can't tunnel
    // through the ground between frames.
    const surfaceAtMeteor = computeSupportFloor(
      player.x,
      player.z,
      Math.max(prevMeteorY, player.y) + 1.2,
      0.5
    );
    if (player.y <= surfaceAtMeteor + 0.2) {
      meteorDrop.active = false;
      meteorGroup.visible = false;
      meteorCore.visible = true;
      meteorReticle.visible = false;
      tpHip.rotation.set(0, 0, 0);
      tpTorso.rotation.set(0, 0, 0);
      tpHead.rotation.set(0, 0, 0);
      tpLegL.rotation.z = 0;
      tpLegR.rotation.z = 0;
      fpRoot.visible = !gameState.thirdPerson;
      tpRig.visible = Boolean(gameState.thirdPerson);
      const aimBanner = getEl('meteor-aim-banner');
      if (aimBanner) aimBanner.style.display = 'none';
      player.y = surfaceAtMeteor;
      player.vy = 0;
      player.grounded = true;
      player.peakAirY = surfaceAtMeteor;
      player._airTime = 0;
      player.lastSafe = { x: player.x, y: player.y, z: player.z };
      player.pitch = -0.04;
      camera.fov = 72;
      camera.updateProjectionMatrix();
      sfx.meteorImpact();
      // Prime physics chunks at new position to avoid streaming spike next frame
      forceChunkUpdateAt(player.x, player.z);
      meteorDrop.cameraShake = 0.72;
      flashEdge('rgba(249, 115, 22, 0.65)');
      const impactWb = getWaterBodyAt(player.x, player.z);
      const impactSurf = impactWb ? getWaterHeightAt(player.x, player.z, elapsed) : null;
      const waterImpact = impactWb && impactSurf !== null && surfaceAtMeteor < impactSurf - 0.25;
      spawnParticles(player.x, player.y + 0.4, player.z, 0xf97316, 10, 14.0);
      spawnParticles(player.x, player.y + 0.4, player.z, 0xfacc15, 7, 12.0);
      spawnParticles(player.x, player.y + 0.4, player.z, 0x44403c, 6, 10.0);
      if (waterImpact) {
        player.y = impactSurf - 0.86;
        player.vy = -1.2;
        player.grounded = false;
        player.peakAirY = player.y;
        spawnParticles(player.x, impactSurf + 0.25, player.z, 0xe0f2fe, 10, 13.0);
        spawnParticles(player.x, impactSurf + 0.1, player.z, 0x38bdf8, 7, 9.0);
        pushFeed('SKYDIVE SPLASHDOWN — RIGHT INTO THE WATER', 'border-l-cyan-400');
      } else {
        // Reuse pre-created crater mesh (permanent mark)
        _craterMesh.position.set(player.x, player.y + 0.035, player.z);
        _craterMesh.visible = true;
        pushFeed('SKYDIVE TOUCHDOWN — LANDED AT YOUR TARGET!', 'border-l-amber-400');
      }
      // Reuse pre-created shockwave mesh (temporary effect)
      _shockwaveMesh.position.set(player.x, (waterImpact ? impactSurf : player.y) + 0.06, player.z);
      _shockwaveMesh.scale.set(1, 1, 1);
      _shockwaveMesh.material.opacity = 0.9;
      _shockwaveMesh.visible = true;
      meteorDrop.shockwaveLife = 0.65;
      for (let i = 0; i < lampPosts.length; i++) {
        const lp = lampPosts[i];
        const ldx = lp.x - player.x, ldz = lp.z - player.z;
        if (lp.state === 'standing' && ldx * ldx + ldz * ldz < 132.25) {
          knockOverLamppost(lp, Math.atan2(ldx, ldz), 4.2);
        }
      }
    }
    stepParticles(dt);
    updateZoneAndPrompts();
    hooks.updateHUD();
    return;
  }
  stepSkydiveFlameTrail(dt);
  if (_shockwaveMesh.visible) {
    meteorDrop.shockwaveLife -= dt;
    const sc = 1 + (0.65 - meteorDrop.shockwaveLife) * 26;
    _shockwaveMesh.scale.set(sc, sc, 1);
    _shockwaveMesh.material.opacity = Math.max(0, meteorDrop.shockwaveLife / 0.65);
    if (meteorDrop.shockwaveLife <= 0) {
      _shockwaveMesh.visible = false;
    }
  }
  if (meteorDrop.cameraShake > 0) {
    meteorDrop.cameraShake = Math.max(0, meteorDrop.cameraShake - dt);
  }
  if (gameState.wheelTimer > 0) {
    gameState.wheelTimer -= dt;
    if (gameState.wheelTimer <= 0) {
      const radialEl = getEl('radial-menu');
      if (radialEl) radialEl.style.display = 'none';
    }
  }
  if (gameState.dialogueTimer > 0) {
    gameState.dialogueTimer -= dt;
    if (gameState.dialogueTimer <= 0) {
      const dlgEl = getEl('npc-dialogue');
      if (dlgEl) dlgEl.style.display = 'none';
    }
  }
  if (legBreak.active) {
    legBreak.t += dt;
    if (legBreak.t >= legBreak.dur) {
      clearLegBreak();
      pushFeed('BACK ON YOUR FEET — WALK IT OFF', 'border-l-emerald-400');
    }
  }
  if (cinematicRespawnActive) {
    updateCinematicRespawn(dt);
    stepParticles(dt);
    updateZoneAndPrompts();
    hooks.updateHUD();
    return;
  }
  if (
    inputState.isPrimaryFireHeld &&
    !gameState.inCar &&
    player.attackTimer <= 0 &&
    gameState.activeRightWeapon === 'hotdog_shooter' &&
    !gameState.inventoryOpen &&
    !gameState.mapOpen &&
    !gameState.settingsOpen &&
    !legBreak.active
  ) {
    if (gameState.hotdogAmmo > 0) {
      triggerRightHandAttack();
    } else {
      inputState.isPrimaryFireHeld = false;
      sfx.uiClick();
      pushFeed('OUT OF SAUSAGES! REFILL AT AURA HOTDOGS OR PLAZA CART', 'border-l-rose-500');
    }
  }
  if (player.attackTimer > 0) {
    player.attackTimer = Math.max(0, player.attackTimer - dt);
    const progress = 1 - player.attackTimer / player.attackDuration;
    if (!player.hitApplied && progress >= 0.42) {
      player.hitApplied = true;
      evaluateMeleeHit();
    }
  }
  if (player.leftUseTimer > 0) {
    player.leftUseTimer = Math.max(0, player.leftUseTimer - dt);
  }
  const aimingWeapon = RIGHT_WEAPONS[gameState.activeRightWeapon];
  const targetFov = (!gameState.inCar && gameState.isAiming && aimingWeapon?.isRanged)
    ? (gameState.activeRightWeapon === 'hotdog_shooter' ? 34 : gameState.activeRightWeapon === 'ak47' ? 46 : 52)
    : (gameState.inCar ? 76 : 72);
  if (Math.abs(camera.fov - targetFov) > 0.15) {
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 12);
    camera.updateProjectionMatrix();
  }

  if (gameState.inCar) {
    wasSwimming = false;
    fpRoot.visible = false;
    tpRig.visible = false;
    stepVehicleDriving(dt, elapsed);
  } else {
    sfx.updateEngine(false, 0, false);
    if (swimState.active && !wasSwimming) {
      player.landingDip = 0.15;
      player.crouching = false;
      player.slideTimer = 0;
      player.airSlideReady = false;
    }
    wasSwimming = swimState.active;
    if (player.mantle.active) {
      player.mantle.timer += dt;
      const duration = player.mantle.duration || 0.45;
      const t = Math.min(1, player.mantle.timer / duration);
      const ease = t * t * (3 - 2 * t);
      player.x = player.mantle.startX + (player.mantle.endX - player.mantle.startX) * ease;
      player.z = player.mantle.startZ + (player.mantle.endZ - player.mantle.startZ) * ease;
      player.y = player.mantle.startY + (player.mantle.endY - player.mantle.startY) * ease + Math.sin(t * Math.PI) * 0.42;
      if (t >= 1) {
        player.mantle.active = false;
        player.y = player.mantle.endY;
        player.grounded = true;
        player.peakAirY = player.y;
      }
    } else if (swimState.active) {
      player.crouching = false;
      player.slideTimer = 0;
      player.airSlideReady = false;
      player.ragdoll = false;
      player.grounded = false;
      player.coyote = 0;
      player.pvx = swimState.vx;
      player.pvz = swimState.vz;
      player.peakAirY = player.y;
      player.walkCycle = swimState.strokePhase;
    } else {
      // Track genuine airtime so a spawn/teleport settle is never mistaken for a fall.
      if (player.grounded) player._airTime = 0;
      else player._airTime = (player._airTime || 0) + dt;
      // Big, fast drops send the player into a mid-air ragdoll until they hit the floor.
      player.ragdoll = !player.grounded && !legBreak.active
        && player.vy < -6.5 && (player.peakAirY - player.y) > 4.5;
      const locked = legBreak.active || player.ragdoll;
      const realFall = (player._airTime || 0) > 0.2;
      const crouchInput = !locked && Boolean(keys['KeyC'] || keys['ControlLeft']);
      const canStand = !collidesHorizontally(player.x, player.z, player.y, player.height, player.radius);
      if (!crouchInput) {
        player.crouchJumped = false;
      }
      if (!locked && keys['Space'] && (player.grounded || player.coyote > 0) && !player.mantle?.active) {
        player.vy = 7.5;
        player.grounded = false;
        player.coyote = 0;
        if (player.crouching || player.slideTimer > 0) {
          if (canStand) player.crouching = false;
          player.crouchJumped = true;
          player.slideTimer = 0;
        }
      } else if (crouchInput && !player.crouchJumped) {
        player.crouching = true;
      } else if (!crouchInput && canStand) {
        player.crouching = false;
      }
      const moveFwd = locked ? 0 : (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
      const moveRight = locked ? 0 : (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
      const shiftHeld = Boolean(keys['ShiftLeft'] || keys['ShiftRight']);
      if (!shiftHeld) {
        player.sprintExhausted = false;
      }
      const wantsSprint = !locked && shiftHeld && !player.sprintExhausted && moveFwd > 0 && !player.crouching && !gameState.isAiming && gameState.stamina > 0;
      if (wantsSprint) {
        gameState.stamina = Math.max(0, gameState.stamina - 8.5 * dt);
        if (gameState.stamina <= 0) {
          player.sprintExhausted = true;
        }
        player.sprintCycle += dt * 15.5;
      } else {
        const regenRate = player.crouching ? 48.0 : 16.0;
        gameState.stamina = Math.min(100, gameState.stamina + regenRate * dt);
        player.sprintCycle = 0;
      }
      const wbHere = getWaterBodyAt(player.x, player.z);
      const waterSurf = wbHere ? getWaterHeightAt(player.x, player.z, elapsed) : null;
      const wadeDepth = (wbHere && waterSurf !== null) ? Math.max(0, waterSurf - player.y) : 0;
      const wadeFactor = wbHere ? (1 - Math.min(1, wadeDepth / 0.85) * 0.25) : 1;
      const boost = gameState.speedBoostTimer > 0 ? 1.25 : 1.0;
      const pp_ = levelData?.params?.player || { moveSpeed: 4.7, sprintMultiplier: 1.5 };
      const msScale = pp_.moveSpeed / 4.7;
      const speed = locked ? 0 : (player.crouching ? 2.6 * msScale : gameState.isAiming ? 3.2 * msScale : wantsSprint ? pp_.moveSpeed * pp_.sprintMultiplier : pp_.moveSpeed) * boost * wadeFactor;
      const sinYaw = Math.sin(player.yaw);
      const cosYaw = Math.cos(player.yaw);
      const fwdX = -sinYaw;
      const fwdZ = -cosYaw;
      const rightX = cosYaw;
      const rightZ = -sinYaw;
      let vx = fwdX * moveFwd + rightX * moveRight;
      let vz = fwdZ * moveFwd + rightZ * moveRight;
      const len = Math.hypot(vx, vz);
      let tvx = 0, tvz = 0;
      if (len > 0.001) {
        tvx = (vx / len) * speed;
        tvz = (vz / len) * speed;
        player.walkCycle += dt * (wantsSprint ? 15.5 : 8.5);
      }
      const grip = player.grounded ? surfaceGrip(player.x, player.z) * (len > 0.001 ? 1 : 1.25) : (len > 0.001 ? 2.2 : 0.4);
      const gripAlpha = Math.min(1, grip * dt);
      player.pvx = (player.pvx || 0) + (tvx - (player.pvx || 0)) * gripAlpha;
      player.pvz = (player.pvz || 0) + (tvz - (player.pvz || 0)) * gripAlpha;
      if (locked) { player.pvx = 0; player.pvz = 0; }
      const horizSpeed = Math.hypot(player.pvx || 0, player.pvz || 0);
      if (!player.grounded) {
        if (!locked && player.crouching && horizSpeed > 1.8) {
          player.airSlideReady = true;
          player.airSlideSpeed = Math.max(horizSpeed * 1.3, 7.5);
          player.airSlideDirX = (player.pvx || 0) / horizSpeed;
          player.airSlideDirZ = (player.pvz || 0) / horizSpeed;
        }
      } else {
        if (!locked && player.crouching && player.airSlideReady) {
          player.slideTimer = 0.65;
          player.slideVx = player.airSlideDirX * player.airSlideSpeed;
          player.slideVz = player.airSlideDirZ * player.airSlideSpeed;
          player.airSlideReady = false;
          sfx.mantle();
          spawnParticles(player.x, player.y + 0.1, player.z, 0xd1d5db, 10, 4.0);
        } else if (!player.crouching) {
          player.airSlideReady = false;
        }
      }
      if (player.slideTimer > 0) {
        player.slideTimer -= dt;
        player.pvx = player.slideVx;
        player.pvz = player.slideVz;
        const slideDecay = Math.exp(-2.2 * dt);
        player.slideVx *= slideDecay;
        player.slideVz *= slideDecay;
        if (player.grounded && Math.random() < 0.35) {
          spawnParticles(player.x, player.y + 0.05, player.z, 0x9ca3af, 2, 1.5);
        }
      }
      vx = player.pvx; vz = player.pvz;
      const bodyH = player.crouching ? 1.22 : player.height;
      resolvePlayerOverlap(player, bodyH, player.radius);
      const nextX = player.x + vx * dt;
      const nextZ = player.z + vz * dt;
      const stepH = 0.42;
      if (!collidesHorizontally(nextX, player.z, player.y, bodyH, player.radius)) {
        player.x = nextX;
      } else if (player.grounded && !collidesHorizontally(nextX, player.z, player.y + stepH, bodyH - stepH, player.radius)) {
        player.x = nextX;
        player.y = Math.max(player.y, computeSupportFloor(player.x, player.z, player.y + stepH, player.radius));
        player.vy = 0;
      } else {
        player.pvx = 0;
      }
      if (!collidesHorizontally(player.x, nextZ, player.y, bodyH, player.radius)) {
        player.z = nextZ;
      } else if (player.grounded && !collidesHorizontally(player.x, nextZ, player.y + stepH, bodyH - stepH, player.radius)) {
        player.z = nextZ;
        player.y = Math.max(player.y, computeSupportFloor(player.x, player.z, player.y + stepH, player.radius));
        player.vy = 0;
      } else {
        player.pvz = 0;
      }
      // Snap to terrain height when grounded so player.y follows hills/dunes
      // without lagging behind and causing false wall blocks next frame.
      if (player.grounded) {
        const groundY = terrainH(player.x, player.z);
        if (groundY > -90 && player.y < groundY) {
          player.y = groundY;
          player.vy = 0;
        }
      }
      if (wbHere && swimState.wading) {
        const driftX = wbHere.currentX * dt * 0.2;
        const driftZ = wbHere.currentZ * dt * 0.2;
        if (!collidesHorizontally(player.x + driftX, player.z, player.y, bodyH, player.radius)) player.x += driftX;
        if (!collidesHorizontally(player.x, player.z + driftZ, player.y, bodyH, player.radius)) player.z += driftZ;
      }
      const previousY = player.y;
      const bedHere = wbHere ? getWaterBedAt(player.x, player.z) : null;
      const inWaterColumn = wbHere !== null && waterSurf !== null && bedHere !== null
        && (waterSurf - bedHere) > 0.22
        && player.y <= waterSurf + 0.15;
      player.vy -= 19.5 * dt * (player.vy < 0 ? 1.28 : (keys['Space'] ? 1 : 1.9));
      if (inWaterColumn && player.y < waterSurf) {
        player.vy = Math.max(player.vy, -4.5);
        player.vy *= Math.pow(0.45, dt);
      }
      player.y += player.vy * dt;
      if (!player.grounded && player.y > player.peakAirY) player.peakAirY = player.y;
      const wasGrounded = player.grounded;
      let supportY = computeSupportFloor(player.x, player.z, previousY, player.radius);
      if (inWaterColumn && bedHere < supportY) {
        supportY = bedHere;
      }
      if (player.y <= supportY && player.vy <= 0) {
        if (!player.grounded) {
          const fallDist = player.peakAirY - supportY;
          if (fallDist > 3.6 && !inWaterColumn && realFall) {
            const fallDmg = Math.min(65, (fallDist - 3.6) * 8.5);
            const survived = gameState.hp > fallDmg;
            applyPlayerDamage(fallDmg, 'FALL IMPACT');
            if (survived && gameState.hp > 0 && fallDist > LEG_BREAK_FALL && realFall) {
              triggerLegBreak(fallDist);
            }
          }
          player.landingDip = Math.min(0.24, Math.max(0.06, fallDist * 0.04));
          if (inWaterColumn) {
            spawnParticles(player.x, waterSurf + 0.08, player.z, 0xe0f2fe, 10, 4.5);
          }
        }
        player.y = supportY;
        player.vy = 0;
        player.grounded = true;
        player.peakAirY = supportY;
        player.ragdoll = false;
        player._airTime = 0;
      } else {
        player.grounded = false;
      }
      if (wasGrounded && !keys['Space'] && player.vy <= 0 && player.y > supportY && player.y - supportY <= 0.35) {
        player.y = supportY;
        player.vy = 0;
        player.grounded = true;
        player.peakAirY = supportY;
      }
    }
    if (player.landingDip > 0) player.landingDip = Math.max(0, player.landingDip - dt * 1.4);
    player.coyote = player.grounded ? 0.12 : Math.max(0, (player.coyote || 0) - dt);
    // Void safety net: recover if a fall/teleport ever strands the player below the
    // authored terrain instead of leaving them stuck on invisible ground.
    if (!swimState.active) {
      const hereGroundH = terrainH(player.x, player.z);
      if (player.grounded && hereGroundH > -90 && !isPlayerUnderground()) {
        if (!player.lastSafe) player.lastSafe = { x: 0, y: 0, z: 0 };
        player.lastSafe.x = player.x;
        player.lastSafe.y = player.y;
        player.lastSafe.z = player.z;
      }
      if (player.y < -60 || (hereGroundH <= -90 && player.y < -20)) {
        const safe = player.lastSafe;
        if (safe) {
          player.x = safe.x; player.y = safe.y; player.z = safe.z;
        } else {
          player.x = aura.hospitalSpawn ? aura.hospitalSpawn.x : -11.5;
          player.y = 0.18;
          player.z = aura.hospitalSpawn ? aura.hospitalSpawn.z : 18.5;
        }
        player.vy = 0; player.pvx = 0; player.pvz = 0;
        player.grounded = true; player.peakAirY = player.y;
        player.slideTimer = 0; player.airSlideReady = false;
        player.ragdoll = false;
        clearLegBreak();
        pushFeed('RECOVERED FROM THE VOID — RETURNED TO SAFE GROUND', 'border-l-amber-400');
      }
    }
    const lbPose = legBreak.active ? legBreakPose() : null;
    const targetEye = legBreak.active
      ? (0.42 + (1 - lbPose.k) * 1.2)
      : swimState.active
      ? (swimState.submerged ? 1.12 : 1.28)
      : (player.crouching ? 1.12 : 1.62);
    player.eyeHeight += (targetEye - player.eyeHeight) * Math.min(1, dt * (legBreak.active ? 6 : 14));
    const movingSpeed = !legBreak.active && (keys['KeyW'] || keys['KeyS'] || keys['KeyA'] || keys['KeyD']) && player.grounded && !swimState.active;
    const isSprintingNow = (keys['ShiftLeft'] || keys['ShiftRight']) && (keys['KeyW'] || keys['ArrowUp']) && !player.crouching && !gameState.isAiming && gameState.stamina > 0 && movingSpeed && !player.sprintExhausted;
    const bobY = movingSpeed ? Math.abs(Math.sin(player.walkCycle)) * (isSprintingNow ? 0.085 : 0.045) : 0;
    const swimBob = swimState.active ? Math.sin(swimState.strokePhase * 2) * 0.03 : 0;
    const isStepping = movingSpeed && player.slideTimer <= 0 && !player.mantle.active;
    const biome = biomeAt(player.x, player.z);
    const stepSurface = under() ? 'metal'
      : (player.x >= 164 || biome === 'cove' || swimState.wading) ? 'sand'
      : (biome === 'woods' || biome === 'alpine') ? 'grass'
      : 'concrete';
    sfx.updateFootsteps(dt, isStepping, isSprintingNow, player.grounded, stepSurface);
    let swingPitch = 0;
    let punchZ = 0;
    let punchSwingX = 0;
    let punchYaw = 0;
    let punchRoll = 0;
    let recoilZ = 0;
    if (player.attackTimer > 0) {
      const t = 1 - player.attackTimer / player.attackDuration;
      const curve = Math.sin(t * Math.PI);
      if (RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged) {
        recoilZ = curve * 0.11;
        swingPitch = curve * 0.10;
      } else if (gameState.activeRightWeapon === 'fists') {
        punchZ = curve * 0.34;
        punchSwingX = curve * 0.22;
        punchYaw = curve * 0.68;
        punchRoll = curve * 0.45;
        swingPitch = curve * 0.18;
      } else {
        swingPitch = -curve * 1.15;
      }
    }
    const leftRaise = player.leftUseTimer > 0 ? Math.sin((1 - player.leftUseTimer / 0.32) * Math.PI) * 0.22 : 0;
    if (legBreak.active) {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const hurt = lbPose.k;
      const rise = lbPose.riseK;
      fpRight.pivot.position.set(0.34, -0.34 + hurt * 0.06, -0.30);
      fpRight.pivot.rotation.set(0.55 * hurt, 0, -0.25 * hurt);
      fpLeft.pivot.position.set(-0.20 + rise * 0.04, -0.10 + rise * 0.06, -0.24);
      fpLeft.pivot.rotation.set(1.85 * rise + 0.4 * hurt, 0.35 * rise, 0.55 * rise);
    } else if (player.mantle.active) {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const mProgress = Math.min(1, player.mantle.timer / (player.mantle.duration || 0.45));
      const mArc = Math.sin(mProgress * Math.PI);
      fpRight.pivot.position.set(0.28, -0.15 + mArc * 0.12, -0.28 - mArc * 0.15);
      fpRight.pivot.rotation.set(0.85 * mArc, 0, -0.20 * mArc);
      fpLeft.pivot.position.set(-0.28, -0.15 + mArc * 0.12, -0.28 - mArc * 0.15);
      fpLeft.pivot.rotation.set(0.85 * mArc, 0, 0.20 * mArc);
    } else if (swimState.active) {
      animateSwimFirstPerson();
    } else if (gameState.isAiming && RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged) {
      fpRight.pivot.visible = false;
      fpLeft.pivot.visible = false;
    } else if (player.ragdoll) {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const tumble = elapsed * 6.5;
      fpRight.pivot.position.set(0.30 + Math.sin(tumble) * 0.05, -0.20 + Math.cos(tumble) * 0.06, -0.30);
      fpRight.pivot.rotation.set(1.2 + Math.sin(tumble) * 0.7, 0, 0.3 + Math.cos(tumble) * 0.3);
      fpLeft.pivot.position.set(-0.30 + Math.cos(tumble) * 0.05, -0.20 + Math.sin(tumble) * 0.06, -0.30);
      fpLeft.pivot.rotation.set(1.2 + Math.cos(tumble) * 0.7, 0, -0.3 - Math.sin(tumble) * 0.3);
    } else {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const isRightHook = gameState.activeRightWeapon === 'fists' && player.punchCombo === 0 && player.attackTimer > 0;
      const isLeftHook = gameState.activeRightWeapon === 'fists' && player.punchCombo === 1 && player.attackTimer > 0;

      // Smooth walk/sprint gait blend for first-person viewmodel arms
      const fpHorizSpd = Math.hypot(player.pvx || 0, player.pvz || 0);
      const fpMoveInput = Boolean(
        keys['KeyW'] || keys['KeyS'] || keys['KeyA'] || keys['KeyD'] ||
        keys['ArrowUp'] || keys['ArrowDown'] || keys['ArrowLeft'] || keys['ArrowRight']
      );
      const fpMoving = !legBreak.active && !swimState.active && player.grounded && (fpMoveInput || fpHorizSpd > 0.35);
      const fpTargetGait = fpMoving ? Math.min(1, Math.max(fpMoveInput ? 0.65 : 0, fpHorizSpd / 4.5)) : 0;
      player._fpGaitBlend = (player._fpGaitBlend || 0) + (fpTargetGait - (player._fpGaitBlend || 0)) * Math.min(1, dt * 12);
      player._fpSprintBlend = (player._fpSprintBlend || 0) + ((isSprintingNow ? 1 : 0) - (player._fpSprintBlend || 0)) * Math.min(1, dt * 10);

      const g = player._fpGaitBlend;
      const s = player._fpSprintBlend;
      const rWave = -Math.sin(player.walkCycle);
      const lWave = Math.sin(player.walkCycle);
      const bounce = Math.cos(player.walkCycle * 2);
      const sway = Math.cos(player.walkCycle);

      // Item-aware swing scaling and carry posture
      const rWeaponId = gameState.activeRightWeapon || 'fists';
      const rWeaponDef = RIGHT_WEAPONS[rWeaponId];
      const hasRightItem = rWeaponId !== 'fists' && Boolean(rWeaponDef);
      const isRangedRight = Boolean(rWeaponDef?.isRanged);
      const rAttackEase = player.attackTimer > 0 ? 0.15 : 1.0;
      const rScale = (isRangedRight ? 0.26 : hasRightItem ? 0.48 : 1.0) * rAttackEase;

      const lSlot = gameState.leftHotbar?.[gameState.activeLeftSlot];
      const hasLeftItem = Boolean(lSlot && LEFT_ITEMS[lSlot.id]);
      const isActiveFlashlight = Boolean(hasLeftItem && lSlot.id === 'flashlight' && gameState.flashlightOn);
      const lBusyEase = (player.leftUseTimer > 0 || isLeftHook) ? 0.15 : 1.0;
      const lScale = (isActiveFlashlight ? 0.22 : hasLeftItem ? 0.42 : 1.0) * lBusyEase;

      // Right arm swing & carry pose
      const rFwd = Math.max(0, rWave);
      const rSwingX = (sway * 0.008 + rFwd * (0.014 + 0.026 * s)) * g * rScale;
      const rSwingY = (-bobY * 0.35 + (rFwd * (0.018 + 0.032 * s) - bounce * (0.007 + 0.009 * s)) * rScale) * g;
      const rSwingZ = -(rWave * (0.045 + 0.055 * s)) * g * rScale;
      const rSwingPitch = (rWave * (0.14 + 0.20 * s) + 0.06 * s) * g * rScale;
      const rSwingYaw = (rFwd * (0.08 + 0.14 * s)) * g * rScale;
      const rSwingRoll = (rWave * (0.06 + 0.10 * s)) * g * rScale;

      const rCarryY = isRangedRight ? (-0.012 * s * g) : hasRightItem ? (0.014 * g) : 0;
      const rCarryZ = isRangedRight ? (0.02 * s * g) : hasRightItem ? (-0.018 * g) : 0;
      const rCarryPitch = isRangedRight ? (-0.04 * s * g) : hasRightItem ? ((0.08 + 0.06 * s) * g) : 0;
      const rCarryRoll = isRangedRight ? (0.15 * s * g) : hasRightItem ? ((0.06 + 0.08 * s) * g) : 0;

      // Left arm swing & carry pose
      const lFwd = Math.max(0, lWave);
      const lSwingX = (-sway * 0.008 + lFwd * (0.014 + 0.026 * s)) * g * lScale;
      const lSwingY = (-bobY * 0.35 + (lFwd * (0.018 + 0.032 * s) - bounce * (0.007 + 0.009 * s)) * lScale) * g;
      const lSwingZ = -(lWave * (0.045 + 0.055 * s)) * g * lScale;
      const lSwingPitch = (lWave * (0.14 + 0.20 * s) + 0.06 * s) * g * lScale;
      const lSwingYaw = -(lFwd * (0.08 + 0.14 * s)) * g * lScale;
      const lSwingRoll = -(lWave * (0.06 + 0.10 * s)) * g * lScale;

      const lCarryY = isActiveFlashlight ? (0.01 * g) : hasLeftItem ? (0.014 * g) : 0;
      const lCarryZ = isActiveFlashlight ? (-0.025 * g) : hasLeftItem ? (-0.018 * g) : 0;
      const lCarryPitch = isActiveFlashlight ? (0.03 * g) : hasLeftItem ? (0.06 * g) : 0;
      const lCarryRoll = isActiveFlashlight ? 0 : hasLeftItem ? (-0.05 * g) : 0;

      fpRight.pivot.position.set(
        0.32 - rSwingX - (isRightHook ? punchSwingX : 0),
        -0.26 + rSwingY + rCarryY + (isRightHook ? 0.05 : 0),
        -0.34 + rSwingZ + rCarryZ - (isRightHook ? punchZ : 0) + recoilZ
      );
      fpRight.pivot.rotation.set(
        swingPitch + rSwingPitch + rCarryPitch,
        rSwingYaw + (isRightHook ? punchYaw : 0),
        rSwingRoll + rCarryRoll + (isRightHook ? punchRoll : 0)
      );
      fpLeft.pivot.position.set(
        -0.32 + lSwingX + (isLeftHook ? punchSwingX : 0),
        -0.26 + lSwingY + lCarryY + leftRaise + (isLeftHook ? 0.05 : 0),
        -0.34 + lSwingZ + lCarryZ - (isLeftHook ? punchZ : 0)
      );
      fpLeft.pivot.rotation.set(
        lSwingPitch + lCarryPitch + (isLeftHook ? swingPitch : 0),
        lSwingYaw + (isLeftHook ? -punchYaw : 0),
        lSwingRoll + lCarryRoll + (isLeftHook ? -punchRoll : 0)
      );
    }

    if (gameState.thirdPerson) {
      fpRoot.visible = false;
      tpRig.visible = true;
      tpRig.position.set(player.x, player.y + bobY - player.landingDip, player.z);

      if (typeof player.bodyYaw !== 'number') player.bodyYaw = player.yaw;
      const isMoving = movingSpeed || Math.hypot(player.pvx || 0, player.pvz || 0) > 0.15 || player.attackTimer > 0 || player.mantle.active || player.slideTimer > 0;
      if (isMoving || !gameState.thirdPerson) {
        player.bodyYaw += wrapAngleDiff(player.yaw, player.bodyYaw) * Math.min(1, dt * 18);
      } else {
        // Standing still: the head tracks the camera up to a limit, then the body turns
        // in place to follow (otherwise the head ends up wrenched sideways on a fixed torso).
        const idleDiff = wrapAngleDiff(player.yaw, player.bodyYaw);
        const LIM = 0.6;
        if (Math.abs(idleDiff) > LIM) player.bodyYaw += (idleDiff - Math.sign(idleDiff) * LIM) * Math.min(1, dt * 9);
      }
      tpRig.rotation.y = player.bodyYaw;

      tpHip.rotation.x = 0;
      tpHip.rotation.z = 0;
      tpTorso.rotation.set(0, 0, 0);
      tpHead.rotation.set(0, 0, 0);
      tpArmL.rotation.set(0, 0, 0);
      tpArmR.rotation.set(0, 0, 0);
      tpElbowL.rotation.x = 0;
      tpElbowR.rotation.x = 0;
      tpLegL.rotation.set(0, 0, 0);
      tpLegR.rotation.set(0, 0, 0);
      tpKneeL.rotation.x = 0;
      tpKneeR.rotation.x = 0;

      tpHead.rotation.y = THREE.MathUtils.clamp(wrapAngleDiff(player.yaw, player.bodyYaw), -0.85, 0.85);

      if (legBreak.active) {
        const { k, riseK } = lbPose;
        const sev = legBreak.severity;
        tpRig.position.y = player.y + 0.06;
        tpHip.position.y = 0.26 + (1 - k) * 0.64;
        tpHip.rotation.x = -1.44 * k;
        tpHip.rotation.z = Math.sin(elapsed * 1.9) * 0.06 * k;
        tpTorso.rotation.y = Math.sin(elapsed * 2.6) * 0.10 * k;
        tpLegL.rotation.x = (0.55 + Math.sin(elapsed * 3.1) * 0.12 * sev) * k;
        tpKneeL.rotation.x = (0.85 + Math.max(0, Math.sin(elapsed * 4.2)) * 0.3 * sev) * k;
        tpLegR.rotation.x = (0.25 - Math.sin(elapsed * 2.7) * 0.10 * sev) * k;
        tpKneeR.rotation.x = (0.45 + Math.max(0, -Math.sin(elapsed * 3.6)) * 0.25 * sev) * k;
        tpArmL.rotation.set(0.95 * k, 0, -0.35 * k);
        tpElbowL.rotation.x = 0.45 * k;
        tpArmR.rotation.set(0.35 * k + 2.45 * riseK, 0, -0.55 * riseK);
        tpElbowR.rotation.x = 0.30 * k + 1.95 * riseK;
        tpHead.rotation.x = 0.4 * k + 0.3 * riseK;
        tpHead.rotation.z = Math.sin(elapsed * 16) * 0.30 * riseK;
        tpHip.scale.y = 1;
      } else if (player.mantle.active) {
        const mProgress = Math.min(1, player.mantle.timer / (player.mantle.duration || 0.45));
        const pullPhase = Math.sin(mProgress * Math.PI);
        const armReach = mProgress < 0.5 ? (mProgress * 2) : (1 - (mProgress - 0.5) * 2);
        tpHip.position.y = 0.90 + pullPhase * 0.15;
        tpHip.rotation.x = -0.35 * pullPhase;
        tpArmL.rotation.set(1.8 * armReach + 0.3, 0, -0.15);
        tpElbowL.rotation.x = 1.1 * armReach + 0.2;
        tpArmR.rotation.set(1.8 * armReach + 0.3, 0, 0.15);
        tpElbowR.rotation.x = 1.1 * armReach + 0.2;
        tpLegL.rotation.x = 0.9 * pullPhase;
        tpKneeL.rotation.x = 1.1 * pullPhase;
        tpLegR.rotation.x = -0.3 * pullPhase;
        tpKneeR.rotation.x = 0.4 * pullPhase;
      } else if (swimState.active) {
        animateSwimRig(dt, elapsed);
      } else if (player.slideTimer > 0) {
        tpHip.rotation.x = -0.48;
        tpLegL.rotation.x = 0.85;
        tpKneeL.rotation.x = 0.12;
        tpLegR.rotation.x = -0.65;
        tpKneeR.rotation.x = 0.95;
        tpArmL.rotation.x = -0.45;
        tpElbowL.rotation.x = 0.22;
        tpArmR.rotation.x = -0.45;
        tpElbowR.rotation.x = 0.22;
      } else if (player.ragdoll) {
        const tumble = elapsed * 6.5;
        tpHip.rotation.x = -0.5 + Math.sin(tumble) * 0.4;
        tpHip.rotation.z = Math.cos(tumble * 0.8) * 0.3;
        tpTorso.rotation.y = Math.sin(tumble * 1.1) * 0.25;
        tpHead.rotation.x = 0.3 + Math.sin(tumble * 1.3) * 0.25;
        tpArmL.rotation.set(1.4 + Math.sin(tumble) * 0.9, 0, -0.9 - Math.cos(tumble) * 0.4);
        tpArmR.rotation.set(1.4 + Math.sin(tumble + 2.1) * 0.9, 0, 0.9 + Math.cos(tumble + 2.1) * 0.4);
        tpElbowL.rotation.x = 0.7 + Math.abs(Math.sin(tumble)) * 0.6;
        tpElbowR.rotation.x = 0.7 + Math.abs(Math.cos(tumble)) * 0.6;
        tpLegL.rotation.x = Math.sin(tumble * 1.2) * 0.8;
        tpLegR.rotation.x = Math.sin(tumble * 1.2 + Math.PI) * 0.8;
        tpKneeL.rotation.x = 0.6 + Math.max(0, Math.sin(tumble)) * 0.7;
        tpKneeR.rotation.x = 0.6 + Math.max(0, -Math.sin(tumble)) * 0.7;
      } else if (!player.grounded) {
        const airBlend = Math.max(-1, Math.min(1, player.vy / 6.5));
        if (airBlend > 0.1) {
          tpHip.rotation.x = -0.14 * airBlend;
          tpLegL.rotation.x = -0.82 * airBlend;
          tpKneeL.rotation.x = 0.95 * airBlend;
          tpLegR.rotation.x = 0.42 * airBlend;
          tpKneeR.rotation.x = 0.25 * airBlend;
          tpArmL.rotation.x = 0.95 * airBlend;
          tpArmL.rotation.z = -0.22 * airBlend;
          tpElbowL.rotation.x = 0.45 * airBlend;
          tpArmR.rotation.x = -0.52 * airBlend;
          tpArmR.rotation.z = 0.22 * airBlend;
          tpElbowR.rotation.x = 0.45 * airBlend;
        } else {
          tpHip.rotation.x = -0.08;
          tpLegL.rotation.x = -0.34;
          tpKneeL.rotation.x = 0.42;
          tpLegR.rotation.x = -0.18;
          tpKneeR.rotation.x = 0.30;
          tpArmL.rotation.x = 0.48;
          tpArmL.rotation.z = -0.38;
          tpElbowL.rotation.x = 0.35;
          tpArmR.rotation.x = 0.48;
          tpArmR.rotation.z = 0.38;
          tpElbowR.rotation.x = 0.35;
        }
      } else {
        const groundSpd = Math.hypot(player.pvx || 0, player.pvz || 0);
        const activeMove = movingSpeed || groundSpd > 0.35;
        const targetGait = activeMove ? Math.min(1, Math.max(movingSpeed ? 0.65 : 0, groundSpd / 4.5)) : 0;
        player._gaitBlend = (player._gaitBlend || 0) + (targetGait - (player._gaitBlend || 0)) * Math.min(1, dt * 12);
        player._sprintBlend = (player._sprintBlend || 0) + ((isSprintingNow ? 1 : 0) - (player._sprintBlend || 0)) * Math.min(1, dt * 10);

        const gb = player._gaitBlend;
        const sb = player._sprintBlend;
        const bodyFwdX = -Math.sin(player.bodyYaw);
        const bodyFwdZ = -Math.cos(player.bodyYaw);
        const fwdDot = (player.pvx || 0) * bodyFwdX + (player.pvz || 0) * bodyFwdZ;
        const dirSign = fwdDot < -0.25 ? -1 : 1;

        const phase = player.walkCycle;
        const stride = Math.sin(phase) * dirSign;
        const oppStride = -stride;
        const fwdL = Math.max(0, stride);
        const backL = Math.max(0, -stride);
        const fwdR = Math.max(0, oppStride);
        const backR = Math.max(0, -oppStride);
        const armFwdL = Math.max(0, -stride);
        const armBackL = Math.max(0, stride);
        const armFwdR = Math.max(0, stride);
        const armBackR = Math.max(0, -stride);
        const wade = swimState.wading && activeMove;

        // Pelvic lean, roll, and double-step vertical bounce
        tpHip.rotation.x = -(0.04 + 0.18 * sb) * gb - (wade ? 0.10 : 0);
        tpHip.rotation.z = stride * (0.045 + 0.03 * sb) * gb;

        // Upper torso counter-twist & shoulder roll opposing hip swing
        tpTorso.rotation.x = (0.04 + 0.12 * sb) * gb;
        tpTorso.rotation.y = -stride * (0.11 + 0.13 * sb) * gb;
        tpTorso.rotation.z = -stride * (0.035 + 0.035 * sb) * gb;

        // Stabilize head forward against torso twist and lean
        tpHead.rotation.y += stride * (0.06 + 0.08 * sb) * gb;
        tpHead.rotation.x += (0.02 + 0.12 * sb) * gb;

        // Legs & dynamic knee lift / recovery fold
        const legAmp = (0.62 + 0.50 * sb) * gb * (wade ? 1.2 : 1);
        tpLegL.rotation.x = stride * legAmp;
        tpLegR.rotation.x = oppStride * legAmp;
        tpKneeL.rotation.x = (0.08 + fwdL * (0.28 + 0.32 * sb) + backL * (0.48 + 0.65 * sb)) * gb + (wade ? 0.28 : 0);
        tpKneeR.rotation.x = (0.08 + fwdR * (0.28 + 0.32 * sb) + backR * (0.48 + 0.65 * sb)) * gb + (wade ? 0.28 : 0);

        // Natural counter-swinging arms with inward cross-body sweep and dynamic elbow pump
        tpArmL.rotation.x = (armFwdL * (0.72 + 0.56 * sb) - armBackL * (0.54 + 0.44 * sb) + 0.12 * sb) * gb + leftRaise * 3.5;
        tpArmL.rotation.y = -armFwdL * (0.10 + 0.12 * sb) * gb;
        tpArmL.rotation.z = (-0.07 - 0.03 * sb + (armFwdL * (0.14 + 0.12 * sb) - armBackL * 0.05) * gb) + (wade ? -0.20 : 0);
        tpElbowL.rotation.x = 0.12 * (1 - gb) + (0.16 + 0.89 * sb + armFwdL * (0.42 + 0.35 * sb)) * gb;

        tpArmR.rotation.x = (armFwdR * (0.72 + 0.56 * sb) - armBackR * (0.54 + 0.44 * sb) + 0.12 * sb) * gb;
        tpArmR.rotation.y = armFwdR * (0.10 + 0.12 * sb) * gb;
        tpArmR.rotation.z = (0.07 + 0.03 * sb - (armFwdR * (0.14 + 0.12 * sb) - armBackR * 0.05) * gb) + (wade ? 0.20 : 0);
        tpElbowR.rotation.x = 0.12 * (1 - gb) + (0.16 + 0.89 * sb + armFwdR * (0.42 + 0.35 * sb)) * gb;
      }
      if (!swimState.active && !legBreak.active && !player.mantle.active) {
        if (RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged) {
          tpArmR.rotation.set(1.48 + swingPitch, 0, 0);
          tpElbowR.rotation.x = 0.18;
        } else if (player.attackTimer > 0) {
          const t = 1 - player.attackTimer / player.attackDuration;
          const hookArc = Math.sin(t * Math.PI);
          if (gameState.activeRightWeapon === 'fists') {
            if (player.punchCombo === 0) {
              tpArmR.rotation.set(1.35 * hookArc, 0, -0.78 * hookArc);
              tpElbowR.rotation.x = 0.85 * hookArc;
              tpTorso.rotation.y = 0.48 * hookArc;
            } else {
              tpArmL.rotation.set(1.35 * hookArc, 0, 0.78 * hookArc);
              tpElbowL.rotation.x = 0.85 * hookArc;
              tpTorso.rotation.y = -0.48 * hookArc;
            }
          } else {
            tpArmR.rotation.x = -swingPitch * 1.4;
            tpElbowR.rotation.x = 0.35;
          }
        }
      }
      if (!legBreak.active && !player.mantle.active) {
        // Crouch is a real pose—bent knees, lowered hips and a slight forward
        // lean—blended in and out, rather than a vertical squash of the whole rig.
        const targetCrouch = player.crouching ? 1 : 0;
        player.crouchBlend = (player.crouchBlend || 0)
          + (targetCrouch - (player.crouchBlend || 0)) * Math.min(1, dt * 12);
        const cb = player.crouchBlend;
        tpHip.scale.y = 1;
        tpHip.position.y = 0.90 - 0.30 * cb;
        tpHip.rotation.x += -0.28 * cb;
        tpTorso.rotation.x += 0.16 * cb;
        tpHead.rotation.x += -0.08 * cb;
        tpLegL.rotation.x += 0.5 * cb;
        tpLegR.rotation.x += 0.5 * cb;
        tpKneeL.rotation.x += 1.15 * cb;
        tpKneeR.rotation.x += 1.15 * cb;

        if (!movingSpeed && player.grounded && !player.crouching && !swimState.active
          && player.attackTimer <= 0 && player.slideTimer <= 0 && !player.ragdoll
          && !(gameState.isAiming && RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged)) {
          const ip = idlePoseTargets(elapsed);
          tpArmL.rotation.x += ip.armLx;
          tpArmL.rotation.z += ip.armLz;
          tpArmR.rotation.x += ip.armRx;
          tpArmR.rotation.z += ip.armRz;
          tpElbowL.rotation.x += ip.elbowL;
          tpElbowR.rotation.x += ip.elbowR;
          tpTorso.rotation.y += ip.torsoY;
          tpTorso.rotation.x += ip.torsoX;
          tpHead.rotation.x += ip.headX;
          tpHead.rotation.y += ip.headY;
          tpHip.position.y += ip.hipY;
        }
      }

      const isFrontCam = gameState.thirdPerson === 2 || gameState.thirdPersonFront === true;
      const camSign = isFrontCam ? -1 : 1;
      const pivotY = legBreak.active
        ? player.y + 0.55 + (1 - lbPose.k) * 0.9
        : swimState.active ? player.y + 0.90 : player.y + (player.crouching ? 1.15 : 1.56);
      const camDist = 6.5;  // Increased from 3.65 for proper 3rd person view
      const sinYaw = Math.sin(player.yaw);
      const cosYaw = Math.cos(player.yaw);
      const sinPitch = Math.sin(player.pitch);
      const cosPitch = Math.cos(player.pitch);
      const idealX = player.x + camSign * sinYaw * cosPitch * camDist;
      const idealY = pivotY - camSign * sinPitch * camDist + 0.35;
      const idealZ = player.z + camSign * cosYaw * cosPitch * camDist;
      let safeDist = camDist;
      // Check camera path for collisions with solids and terrain
      for (let s = 0.1; s <= 1.0; s += 0.1) {
        const tx = player.x + (idealX - player.x) * s;
        const tz = player.z + (idealZ - player.z) * s;
        const ty = pivotY + (idealY - pivotY) * s;
        // Check both solid collision and terrain
        if (collidesHorizontally(tx, tz, ty - 0.3, 0.5, 0.25)) {
          safeDist = Math.max(1.0, camDist * (s - 0.08));
          break;
        }
        // Also check terrain height at camera position
        const th = terrainH(tx, tz);
        if (th > -90 && ty < th + 0.5) {
          safeDist = Math.max(1.0, camDist * (s - 0.08));
          break;
        }
      }
      const ratio = safeDist / camDist;
      const shakeX = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      const shakeY = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      let camX = player.x + (idealX - player.x) * ratio + shakeX;
      let camZ = player.z + (idealZ - player.z) * ratio;
      let camY = pivotY + (idealY - pivotY) * ratio + shakeY;
      if (swimState.active) {
        const bed = getWaterBedAt(camX, camZ);
        camY = Math.max(bed !== null ? bed + 0.3 : 0.3, camY);
      } else {
        camY = Math.max(0.55, terrainH(camX, camZ) + 0.7, camY);
      }
      // De-penetrate: if the camera ends up inside a solid, walk it back toward
      // the player in 0.25 m steps until it's clear (or too close to bother).
      for (let guard = 0; guard < 24; guard++) {
        const dx = player.x - camX;
        const dz = player.z - camZ;
        const distToPlayer = Math.hypot(dx, dz);
        if (distToPlayer <= 1.0 || !collidesHorizontally(camX, camZ, camY - 0.3, 0.6, 0.3)) break;
        camX += (dx / distToPlayer) * 0.25;
        camZ += (dz / distToPlayer) * 0.25;
      }
      // Also ensure camera doesn't go below terrain
      if (!swimState.active) {
        const th = terrainH(camX, camZ);
        if (th > -90 && camY < th + 0.5) camY = th + 0.5;
      }
      if (swimState.active) {
        const bed = getWaterBedAt(camX, camZ);
        camY = Math.max(bed !== null ? bed + 0.3 : 0.3, camY);
      } else {
        camY = Math.max(0.55, terrainH(camX, camZ) + 0.7, camY);
      }
      camera.position.set(camX, camY, camZ);
      camera.rotation.z = legBreak.active ? Math.sin(elapsed * 2.3) * 0.035 * lbPose.k : 0;
      if (isFrontCam) {
        camera.lookAt(player.x + sinYaw * 4, pivotY - sinPitch * 4, player.z + cosYaw * 4);
      } else {
        camera.lookAt(player.x - sinYaw * 4, pivotY + sinPitch * 4, player.z - cosYaw * 4);
      }
    } else {
      fpRoot.visible = true;
      tpRig.visible = false;
      const shakeX = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      const shakeY = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      camera.position.set(player.x + shakeX, player.y + player.eyeHeight + bobY + swimBob - player.landingDip + shakeY, player.z);
      camera.rotation.y = player.yaw;
      camera.rotation.x = player.pitch;
      camera.rotation.z = swimState.active
        ? Math.sin(swimState.strokePhase) * 0.045 + (swimState.submerged ? Math.sin(elapsed * 1.3) * 0.015 : 0)
        : legBreak.active
        ? Math.sin(elapsed * 2.2) * 0.03 + lbPose.k * 0.14
        : 0;
    }
    // Ensure camera never clips through terrain in first person either
    if (!swimState.active && !gameState.inCar) {
      const th = terrainH(camera.position.x, camera.position.z);
      if (th > -90 && camera.position.y < th + 0.3) {
        camera.position.y = th + 0.3;
      }
    }
  }
  for (let i = worldPickups.length - 1; i >= 0; i--) {
    const p = worldPickups[i];
    p.phase += dt * 2.8;
    p.group.rotation.y += dt * 1.8;
    p.group.position.y = p.baseY + Math.sin(p.phase) * 0.12;
    const pdx = player.x - p.x, pdz = player.z - p.z;
    if (pdx * pdx + pdz * pdz < 1.8225 && Math.abs(player.y - p.y) < 1.8) {
      if (hooks.mpIsGuest()) {
        if (!p.asked) { p.asked = true; hooks.mpWorldEvent({ t: 'pickup_take', netId: p.netId }); }
        continue;
      }
      if (p.type === 'right') {
        if (!gameState.rightWeapons.includes(p.id)) gameState.rightWeapons.push(p.id);
        gameState.activeRightWeapon = p.id;
        if (p.id === 'hotdog_shooter') gameState.hotdogAmmo = MAX_HOTDOG_AMMO;
        sfx.pickup();
        syncEquippedMeshes();
        pushFeed(`EQUIPPED ${RIGHT_WEAPONS[p.id].name.toUpperCase()}`, 'border-l-amber-400');
        hooks.mpWorldEvent({ t: 'pickup_taken', netId: p.netId });
        worldRoot.remove(p.group);
        freeGeo(p.group);
        worldPickups.splice(i, 1);
      } else if (addLeftItemToBag(p.id, 1)) {
        sfx.pickup();
        syncEquippedMeshes();
        pushFeed(`COLLECTED ${LEFT_ITEMS[p.id].name.toUpperCase()}`, 'border-l-sky-400');
        hooks.mpWorldEvent({ t: 'pickup_taken', netId: p.netId });
        worldRoot.remove(p.group);
        freeGeo(p.group);
        worldPickups.splice(i, 1);
      }
    }
  }
  stepParticles(dt);
  for (let i = 0; i < aviationBeacons.length; i++) {
    const pulse = Math.sin(elapsed * 4.5 + i * 1.4) > 0.25;
    aviationBeacons[i].visible = pulse;
  }
  updateProjectileWieners(dt);
  updateLampposts(dt, elapsed);
  updateBuildingLods();
  updateSkyscraperInteriors();
  updateNPCs(dt, elapsed);
  const SH_CELL = 6;
  const sunY = Math.max(0, player.y);
  const sqx = Math.round(player.x / SH_CELL) * SH_CELL;
  const sqz = Math.round(player.z / SH_CELL) * SH_CELL;
  const sqy = Math.round(sunY / SH_CELL) * SH_CELL;
  const sh = aura._shadowAt || (aura._shadowAt = { x: NaN, y: NaN, z: NaN });
  const cellChanged = sh.x !== sqx || sh.z !== sqz || sh.y !== sqy;
  if (cellChanged) {
    sunLight.target.position.set(sqx, sqy, sqz);
    sunLight.target.updateMatrixWorld();
    sh.x = sqx; sh.y = sqy; sh.z = sqz;
    // Underground the sun is forced to intensity 0, so re-rendering the shadow map is wasted GPU
    // work (and extra depth-shader compiles). It resumes within ~450ms of surfacing.
    if (!under()) renderer.shadowMap.needsUpdate = true;
  }
  // Keep the light on the day/night arc (SUN_OFFSET is driven by timeCycle). This used to be a
  // hard-coded (78,130,52) applied only on cell change, which froze light + shadow direction while
  // timeCycle kept invalidating the shadow map for a light that never moved. Setting a position is
  // free; the expensive shadow re-render is still gated by the cell change / timeCycle invalidation.
  if (sh.x === sh.x) sunLight.position.set(sh.x + SUN_OFFSET.x, sh.y + SUN_OFFSET.y, sh.z + SUN_OFFSET.z);
  enforceCameraClearance();
  updateZoneAndPrompts();
  hooks.updateHUD();
}

export function enhancePerFrame(dt, elapsed) {
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
    if (!n.spawned || !n.mesh || !n.mesh.visible || !n.mesh.userData?.face) continue;
    const dx = n.x - camera.position.x, dz = n.z - camera.position.z;
    if (dx * dx + dz * dz > 32 * 32) continue;
    const bl = n.asleep || ((elapsed * 0.8 + n.id * 1.37) % 3.6) < 0.13;
    setFaceMood(n.mesh.userData.face, n.asleep ? 'neutral' : n.hostile ? 'angry' : n.fleeTimer > 0 ? 'scared' : (n.age === 'child' ? 'happy' : 'neutral'), bl);
  }
  // 10 Hz cadence for the pickpocket scan and flashlight-beam refresh: these do
  // not need per-frame precision, and running them every frame wasted CPU/GPU.
  const nowMs = performance.now();
  enhancePerFrame._auxAcc = (enhancePerFrame._auxAcc || 0) + dt;
  if (nowMs - (enhancePerFrame._auxT || 0) >= 100) {
    enhancePerFrame._auxT = nowMs;
    updatePickpocket(enhancePerFrame._auxAcc);
    enhancePerFrame._auxAcc = 0;
    refreshFlashlightBeam();
  }
  swimState.pitch = player.pitch;
  updateBiomeAtmosphere(dt, elapsed);
  if (typeof hooks.updateWater === 'function') hooks.updateWater(dt, elapsed);
  if (swimState.active) {
    updateSwimFeedback(dt);
  } else {
    swimO2Warned = false;
    swimDrownT = 0;
  }
  auraFrame(dt, elapsed);
  if (!pp.hinted && elapsed > 6) { pp.hinted = true; pushFeed('TIP: SNEAK BEHIND A CITIZEN & HOLD [G] TO PICKPOCKET', 'border-l-emerald-400'); }
}

export function nearestManhole(r) {
  const r2 = r * r;
  for (let i = 0; i < manholes.length; i++) {
    const dx = player.x - manholes[i][0], dz = player.z - manholes[i][1];
    if (dx * dx + dz * dz < r2) return i;
  }
  return -1;
}

export function startClimb(dir, i) {
  climb.on = true; climb.dir = dir; if (dir < 0) reviveRats(); climb.t = 0; climb.i = i; sfx.mantle();
  clearLegBreak();
  pushFeed(dir < 0 ? 'CLIMBING DOWN INTO THE SEWERS' : 'CLIMBING OUT', dir < 0 ? 'border-l-emerald-400' : 'border-l-sky-400');
}

export function climbFrame(dt) {
  if (!climb.on) return;
  climb.t = Math.min(1, climb.t + dt / 2.2);
  const e = climb.t * climb.t * (3 - 2 * climb.t), top = 0.18, bot = SFY + 0.02, m = manholes[climb.i];
  player.x = m[0]; player.z = m[1]; player.vy = 0; player.grounded = true;
  player.y = climb.dir < 0 ? top + (bot - top) * e : bot + (top - bot) * e; player.peakAirY = player.y;
  if (climb.t >= 1) { climb.on = false; manholeCovers[climb.i].visible = true; }
}

export const hazeC = new THREE.Color(0xb8d4ea);
const UNDER_BG = new THREE.Color(0x070a09);
const ABOVE_FOG_MAX = 0.02;

// ?debugVoid overlay (allocation-free after first init; text refreshed at ~10 Hz).
const DEBUG_VOID = typeof location !== 'undefined' && /[?&]debugVoid\b/.test(location.search);
let _dbgVoidEl = null;
function initDebugVoid() {
  if (!DEBUG_VOID || _dbgVoidEl || typeof document === 'undefined') return;
  const el = document.createElement('div');
  el.id = 'debug-void';
  el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;padding:6px 8px;font:12px monospace;color:#0f0;background:rgba(0,0,0,0.7);white-space:pre;pointer-events:none;border:1px solid #0f0';
  (document.body || document.documentElement).appendChild(el);
  _dbgVoidEl = el;
}

const COMPASS_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function setTextCached(el, text) {
  if (el._txt === text) return;
  el._txt = text;
  el.textContent = text;
}

export function auraFrame(dt, t) {
  climbFrame(dt); ratFrame(dt, t); if (aura.ahCull) aura.ahCull(dt);
  const u = isPlayerUnderground();

  // Idempotent, allocation-free backdrop assertion EVERY frame: if a transition
  // throws part-way (or a stray write leaves the sewer colour / hidden sky), the
  // next frame restores the above-ground backdrop instead of staying black forever.
  if (u) {
    if (scene.background !== UNDER_BG) scene.background = UNDER_BG;
    if (skyGroup.visible) skyGroup.visible = false;
  } else {
    if (scene.background === UNDER_BG) scene.background = AT.bg;
    if (!skyGroup.visible) skyGroup.visible = true;
  }

  if (u !== AT.on) {
    AT.on = u;
    for (let i = 0; i < sewerLights.length; i++) {
      const l = sewerLights[i];
      if (l.userData.baseIntensity === undefined) l.userData.baseIntensity = l.intensity;
      // Fixture PointLights stay dark; their emissive meshes remain lit. The nearest
      // few are driven by the roaming slot lights in updateSewerLights().
      l.visible = false;
      l.intensity = 0;
    }
    initSewerLightSlots();
    if (uLight.userData.baseIntensity === undefined) uLight.userData.baseIntensity = uLight.intensity;
    uLight.visible = true;
    uLight.intensity = u ? uLight.userData.baseIntensity : 0;
    if (!u) {
      const hiExit = gameState.settings.graphics === 'high';
      sunLight.intensity = Math.max(0.25, hiExit ? 1.65 : 1.45);
      hemiLight.intensity = Math.max(0.2, hiExit ? 0.62 : 0.55);
    }
  }
  if (u) {
    if (scene.fog) { scene.fog.color.set(0x0a100d); if ('density' in scene.fog) scene.fog.density = 0.016; }
    sunLight.intensity = 0; hemiLight.intensity = 0.22; uLight.position.set(player.x, player.y + 2.2, player.z);
  } else {
    if (player.z < -175 && scene.fog) {
      scene.fog.color.lerp(hazeC, 0.02);
    }
  }
  if (!u && scene.fog && Number.isFinite(scene.fog.density)) {
    // Above ground never allow a fully-opaque fog, even if the camera dips below
    // the terrain and a height-fog term would otherwise spike the density.
    const d = scene.fog.density;
    scene.fog.density = d < 0 ? 0 : (d > ABOVE_FOG_MAX ? ABOVE_FOG_MAX : d);
  }
  updateSewerLights(dt, t, u);
  copFrame(dt, t); suspFrame(dt, t);
  {
    let wantDeep = u || climb.on;
    if (!wantDeep && !gameState.inCar) {
      for (let i = 0; i < manholes.length; i++) {
        if (!manholeOpen[i]) continue;
        const dx = player.x - manholes[i][0], dz = player.z - manholes[i][1];
        if (dx * dx + dz * dz < 1600) { wantDeep = true; break; }
      }
    }
    if (hooks.setSewerDeepVisible) hooks.setSewerDeepVisible(wantDeep);
  }
  const cp = getEl('ao-compass');
  if (cp) {
    if (swimState.active) {
      const surf = getWaterHeightAt(player.x, player.z, t);
      const depth = Math.max(0, (surf !== null ? surf : 0.2) - player.y);
      setTextCached(cp, swimState.submerged
        ? `O₂ ${Math.round(swimState.oxygen)}% · DEPTH ${depth.toFixed(1)}M`
        : `SWIMMING · O₂ ${Math.round(swimState.oxygen)}%`);
    } else {
      const twoPi = Math.PI * 2;
      const d = COMPASS_DIRS[((Math.round((((-player.yaw % twoPi) + twoPi) % twoPi) / (Math.PI / 4))) + 4) % 8];
      setTextCached(cp, u ? `SEWERS · DEPTH ${Math.round(-player.y)}m` : `${d} · ALT ${Math.max(0, Math.round(player.y))}m`);
    }
  }
  const tp = getEl('ao-tip'); let msg = '';
  if (legBreak.active) {
    msg = legBreakPose().phase === 'rise' ? 'GETTING BACK UP…' : 'LEGS BUCKLED — CATCH YOUR BREATH';
  } else if (swimState.active) {
    msg = swimState.submerged
      ? '[WASD] SWIM · LOOK ↑↓ TO AIM · [SPACE] UP · [C] DOWN · [SHIFT] FAST'
      : '[WASD] SWIM · [SPACE] UP / HOP OUT · [C] OR LOOK DOWN TO DIVE · [SHIFT] FAST';
  } else if (!gameState.inCar) {
    if (u) {
      for (let i = 0; i < manholes.length; i++) {
        const dx = player.x - manholes[i][0], dz = player.z - manholes[i][1];
        if (dx * dx + dz * dz < 10.24) { msg = '[F] CLIMB LADDER TO SURFACE'; break; }
      }
    } else {
      const i = nearestManhole(2.4);
      if (i >= 0) msg = manholeOpen[i] ? '[F] CLIMB DOWN' : '[F] OPEN MANHOLE';
      else if (aura.ahHint) { const h2 = aura.ahHint(); if (h2) msg = h2; }
    }
  }
  if (tp) {
    const disp = msg ? 'block' : 'none';
    if (tp._disp !== disp) { tp._disp = disp; tp.style.display = disp; }
    setTextCached(tp, msg);
  }
  if (DEBUG_VOID) {
    initDebugVoid();
    const dn = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (_dbgVoidEl && dn - (auraFrame._dbgT || 0) > 100) {
      auraFrame._dbgT = dn;
      const th = terrainH(player.x, player.z);
      const fogD = scene.fog && Number.isFinite(scene.fog.density) ? scene.fog.density : -1;
      const bg = scene.background && scene.background.getHex ? scene.background.getHex() : -1;
      _dbgVoidEl.textContent =
        'y ' + player.y.toFixed(2) + '  th ' + th.toFixed(2) + '\n' +
        'under ' + u + '  fog ' + fogD.toFixed(4) + '\n' +
        'bg #' + (bg >>> 0).toString(16).padStart(6, '0');
    }
  }
}

hooks.getRightMountWorldPosition = (out) => fpRight.itemMount.getWorldPosition(out);

export function applyLevelParams(data = levelData) {
  const p = data?.params;
  if (!p) return;
  for (const id of Object.keys(p.weapons || {})) {
    if (RIGHT_WEAPONS[id]) {
      const w = p.weapons[id];
      if (Number.isFinite(w.damage)) RIGHT_WEAPONS[id].damage = w.damage;
      if (Number.isFinite(w.cooldown)) RIGHT_WEAPONS[id].cooldown = w.cooldown;
      if (Number.isFinite(w.reach)) RIGHT_WEAPONS[id].reach = w.reach;
    }
  }
  if (p.player) {
    if (Number.isFinite(p.player.maxHp)) {
      gameState.maxHp = p.player.maxHp;
      gameState.hp = gameState.maxHp;
    }
    if (Number.isFinite(p.player.startCash)) {
      gameState.cash = p.player.startCash;
    }
  }
  (p.vehicles?.gearCapsMph || []).forEach((mph, i) => {
    if (i < GEAR_CAPS_MPH.length && Number.isFinite(mph)) GEAR_CAPS_MPH[i] = mph;
  });
}

Object.assign(hooks, { syncEquippedMeshes, applyPlayerDamage, triggerMeteorLanding, triggerCinematicRespawn });
