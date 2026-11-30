import * as THREE from 'three';
import { levelData } from './levelData.js';
import {
  CAR_PTS, collidesHorizontally, computeSupportFloor, gameState, hooks, inputState,
  isInWater, keys, lampPosts, npcs, player, pushFeed, surfaceGrip, terrainH
} from './state.js';
import { camera, worldRoot } from './engine.js';
import { sfx } from './audio.js';
import { spawnParticles } from './items.js';
import {
  BUS_DEFAULT_SCALE,
  BUS_SEAT_ANCHORS,
  DEFAULT_SCALE,
  buildBusMesh,
  buildEntryProxyMesh,
  buildSportsCarMesh
} from './vehicleModels.js';

export { buildBusMesh, buildSportsCarMesh } from './vehicleModels.js';

export const vehicles = [];

export const GEAR_LABELS = ['R', 'N', '1', '2', '3', '4', '5', '6'];
export const GEAR_CAPS_MPH = [36, 0, 39, 66, 95, 125, 154, 180];
export const BUS_GEAR_CAPS_MPH = [26, 0, 30, 50, 70, 88, 104, 118];
export const GEAR_RATIO_MULT = [-0.55, 0, 1.0, 0.66, 0.46, 0.34, 0.26, 0.21];

export const BUS_SEAT_COUNT = BUS_SEAT_ANCHORS.length;

const STEP_HEIGHT = 0.55;
const NPC_HIT_RADIUS = 0.5;
const NPC_MIN_SPEED = 1.2;
const NPC_HIT_COOLDOWN = 900;

const WATER_CONTACT_EPS  = 0.06;
const WATER_MIN_DEPTH    = 0.34;
const WATER_AWASH_DEPTH  = 0.55;
const WATER_FLOOD_DEPTH  = 0.85;
const WATER_DEEP_DEPTH   = 2.10;
const WATER_SINK_GRAVITY = 5.6;
const WATER_MAX_SINK_SPD = 2.8;
const WATER_DRAG         = 3.2;
const WATER_DPS          = 6;

const ROLL_TIP_START     = 0.78;
const ROLL_CONTACT_BLEND = 0.55;
const ROOF_DOWN_FACTOR   = 0.30;
const ROOF_SCRAPE_DRAG   = 3.6;
const ROOF_RIGHT_SPEED   = 1.5;

let vehicleUid = 0;
const carCollisionCooldowns = new Map();

function wrapPi(a) {
  let x = a % (Math.PI * 2);
  if (x > Math.PI) x -= Math.PI * 2;
  if (x < -Math.PI) x += Math.PI * 2;
  return x;
}

export function getGearCaps(v = null) {
  let veh = v;
  if (!veh && gameState.inCar && gameState.activeCarIndex >= 0) {
    veh = vehicles[gameState.activeCarIndex] || null;
  }
  const isBus = Boolean(veh && veh.isBus);
  const out = (isBus ? BUS_GEAR_CAPS_MPH : GEAR_CAPS_MPH).slice();
  const src = isBus
    ? levelData?.params?.vehicles?.busGearCapsMph
    : levelData?.params?.vehicles?.gearCapsMph;
  if (Array.isArray(src)) {
    for (let i = 0; i < out.length; i++) {
      const n = Number(src[i]);
      if (!Number.isFinite(n) || n < 0) continue;
      out[i] = i >= 2 ? Math.max(6, n) : n;
    }
  }
  for (let i = 3; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + 1);
  return out;
}

function tune(key, fallback = 1) {
  const n = Number(levelData?.params?.vehicles?.[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function footprintScale(v) {
  return (v.carScale || DEFAULT_SCALE) * (v.isTank ? 1.28 : 1);
}
function wheelHalfX(v) {
  if (v.isBus) return 1.08 * (v.carScale || BUS_DEFAULT_SCALE);
  return (v.isTank ? 1.55 : 0.98) * (v.carScale || DEFAULT_SCALE);
}
function wheelHalfZ(v) {
  if (v.isBus) return 2.80 * (v.carScale || BUS_DEFAULT_SCALE);
  return (v.isTank ? 2.05 : 1.38) * (v.carScale || DEFAULT_SCALE);
}
function wheelRadius(v) { return v.wheelRadius || 0.38; }
function chaseDistance(v) {
  return 11.4 * (v.carScale || DEFAULT_SCALE) * (v.isBus ? 1.45 : 1);
}
function chaseLookHeight(v) { return v.isBus ? 1.70 : 0.95; }

function footprintLayout(v) {
  const scale = footprintScale(v);
  if (v.isBus) return { d: 2.90 * scale, r: 1.20 * scale, offsets: [1, 0, -1] };
  return { d: 0.95 * scale, r: 0.92 * scale, offsets: [1, -1] };
}

function roofTopLocal(v) {
  if (v.isBus) return 3.05;
  if (v.isTank) return 1.90;
  return v.isSupercar ? 1.29 : 1.65;
}
function roofHeight(v) { return roofTopLocal(v) * (v.carScale || DEFAULT_SCALE); }
function bodyHalfWidth(v) {
  const s = v.carScale || DEFAULT_SCALE;
  return (v.isBus ? 1.20 : v.isTank ? 1.62 : 1.06) * s;
}
function bodyHalfLength(v) {
  const s = v.carScale || DEFAULT_SCALE;
  return (v.isBus ? 4.40 : v.isTank ? 2.90 : 2.30) * s;
}

function roofDownFactor(v) {
  const up = Math.cos(v.roll || 0) * Math.cos(v.pitch || 0);
  return Math.max(0, -up);
}

function bodySupportOffset(v) {
  const roll = wrapPi(v.roll || 0);
  const pitch = wrapPi(v.pitch || 0);
  const hw = bodyHalfWidth(v);
  const hl = bodyHalfLength(v);
  const ht = roofHeight(v);

  let rollOffset = 0;
  const aRoll = Math.abs(roll);
  if (aRoll > ROLL_TIP_START) {
    const cr = Math.cos(roll);
    const full = hw * Math.abs(Math.sin(roll)) + (cr < 0 ? -ht * cr : 0);
    rollOffset = full * Math.min(1, (aRoll - ROLL_TIP_START) / ROLL_CONTACT_BLEND);
  }

  let pitchOffset = 0;
  const aPitch = Math.abs(pitch);
  if (aPitch > 1.10) {
    const cp = Math.cos(pitch);
    const full = hl * Math.abs(Math.sin(pitch)) + (cp < 0 ? -ht * cp : 0);
    pitchOffset = full * Math.min(1, (aPitch - 1.10) / 0.5);
  }

  return Math.max(rollOffset, pitchOffset);
}

function bodyTopOffset(v) {
  const roll = wrapPi(v.roll || 0);
  const ht = roofHeight(v);
  const hw = bodyHalfWidth(v);
  return Math.max(ht * Math.max(0, Math.cos(roll)), hw * Math.abs(Math.sin(roll))) + 0.35;
}

function waterLevelFallback() {
  const w = levelData?.params?.water;
  const cands = [w?.surfaceY, w?.level, w?.y, w?.height, levelData?.params?.seaLevel, levelData?.seaLevel];
  for (const c of cands) {
    const n = Number(c);
    if (Number.isFinite(n)) return n;
  }
  return 0.20;
}

export function waterSurfaceY(x, z) {
  if (typeof hooks.getWaterHeightAt === 'function') {
    const n = Number(hooks.getWaterHeightAt(x, z));
    if (Number.isFinite(n)) return n;
  }
  if (typeof hooks.waterSurfaceY === 'function') {
    const n = Number(hooks.waterSurfaceY(x, z));
    if (Number.isFinite(n)) return n;
  }
  if (!isInWater(x, z)) return null;
  return waterLevelFallback();
}

function waterBedY(x, z, surf) {
  if (typeof hooks.getWaterDepthAt === 'function' && Number.isFinite(surf)) {
    const d = Number(hooks.getWaterDepthAt(x, z));
    if (Number.isFinite(d) && d > 0) return surf - d;
  }
  return surf - 6.80;
}

function getVehicleSupportY(x, z, footY, radius) {
  const surf = waterSurfaceY(x, z);
  const rawSupport = computeSupportFloor(x, z, footY, radius);
  if (surf === null) return rawSupport;

  const bed = waterBedY(x, z, surf);
  if (rawSupport > surf - 0.3) {
    return rawSupport;
  }
  return bed;
}

function updateVehicleWater(v, dt) {
  const w = v.water || (v.water = {
    active: false, wasActive: false, surfaceY: null, bedY: null,
    depth: 0, awash: false, flooded: false, floodLatch: false, deep: false, t: 0
  });

  const surf = waterSurfaceY(v.x, v.z);
  let active = false;
  let contactY = v.y;
  let bed = null;

  if (surf !== null) {
    contactY = v.y - bodySupportOffset(v);
    bed = waterBedY(v.x, v.z, surf);
    const waterColumnDepth = Math.max(0, surf - bed);
    const support = computeSupportFloor(v.x, v.z, v.y + 0.55, v.isBus ? 1.3 : 0.8);
    const standingOnDeck = support > surf + 0.14 && contactY >= support - 0.35;
    active = !standingOnDeck
      && waterColumnDepth >= WATER_MIN_DEPTH
      && (contactY <= surf - WATER_CONTACT_EPS);
  }

  w.surfaceY = surf;
  w.bedY     = bed;
  w.active   = active;
  w.depth    = active ? Math.max(0, surf - contactY) : 0;
  w.awash    = active && w.depth < WATER_AWASH_DEPTH;
  w.flooded  = active && w.depth >= WATER_FLOOD_DEPTH;
  w.deep     = active && w.depth >= WATER_DEEP_DEPTH;
  w.t        = active ? w.t + dt : 0;
  if (w.flooded && !w.floodLatch) {
    w.floodLatch = true;
    if (gameState.inCar && vehicles[gameState.activeCarIndex] === v) {
      pushFeed('ENGINE FLOODED — VEHICLE SINKING • [F] EXIT', 'border-l-rose-500');
    }
  }
  if (!active) w.floodLatch = false;
  v._inWater = active;

  if (active && !w.wasActive) {
    spawnParticles(v.x, surf + 0.15, v.z, 0xbae6fd, 22, 7.0);
    if (sfx.splash) sfx.splash();
    else sfx.hit();
    if (gameState.inCar && vehicles[gameState.activeCarIndex] === v) {
      pushFeed('VEHICLE IN WATER — IT IS SINKING • [F] EXIT', 'border-l-sky-400');
    }
  }
  w.wasActive = active;
  return w;
}

function stepVehicleSinking(v, dt, w) {
  const offset = bodySupportOffset(v);
  const bed = Number.isFinite(w.bedY) ? w.bedY : waterBedY(v.x, v.z, w.surfaceY ?? 0.20);
  const deckSupport = computeSupportFloor(v.x, v.z, v.y + 0.35, v.isBus ? 1.3 : 0.9);
  const floorY = (w.surfaceY !== null && deckSupport > w.surfaceY + 0.14) ? deckSupport : bed;
  const seabed = floorY + offset;

  const sinkAccel = WATER_SINK_GRAVITY * (w.awash && w.t < 0.85 ? 0.32 : 1.0);
  v.vy = Math.max(-WATER_MAX_SINK_SPD, (v.vy || 0) - sinkAccel * dt);
  v.y += v.vy * dt;

  const onBottom = v.y <= seabed + 0.04;
  if (v.y <= seabed) {
    v.y = seabed;
    v.vy = 0;
  }

  const roll = wrapPi(v.roll || 0);
  const restRoll = Math.abs(roll) > ROLL_TIP_START ? (roll >= 0 ? Math.PI : -Math.PI) : 0;
  const targetSinkPitch = onBottom ? 0.05 : (v.isBus || v.isTank ? 0.22 : 0.36);
  v.pitch = (v.pitch || 0) + (targetSinkPitch - (v.pitch || 0)) * Math.min(1, dt * (onBottom ? 2.4 : 1.6));
  v.roll = (v.roll || 0) + (restRoll - (v.roll || 0)) * Math.min(1, dt * 1.4);

  const drag = Math.max(0, 1 - (onBottom ? WATER_DRAG * 2.5 : WATER_DRAG) * dt);
  v.speed *= drag;
  v.velX = (v.velX || 0) * drag;
  v.velZ = (v.velZ || 0) * drag;

  if (!onBottom && Math.random() < dt * 16) {
    const bubbleY = Math.min((w.surfaceY ?? v.y + 1.2) - 0.04, v.y + 0.95);
    spawnParticles(
      v.x + (Math.random() - 0.5) * 1.1,
      bubbleY,
      v.z + (Math.random() - 0.5) * 1.4,
      0xe0f2fe,
      1,
      1.6
    );
  }
}

export function seatCapacity(v) {
  if (!v) return 0;
  if (v.isBus) return BUS_SEAT_COUNT;
  if (v.isTank) return 2;
  if (v.isSupercar) return 2;
  return v.isCoupe === false ? 4 : 2;
}

function localPlayerId() {
  return (hooks.mpLocalId && hooks.mpLocalId()) || 'local';
}

const _seatTmp = new THREE.Vector3();
const _eaAnchor = new THREE.Vector3(), _eaSeatW = new THREE.Vector3(), _eaFloorW = new THREE.Vector3(),
  _eaCur = new THREE.Vector3(), _eaTgt = new THREE.Vector3(), _eaLook = new THREE.Vector3(),
  _eaEnd = new THREE.Vector3(), _eaExit = new THREE.Vector3(), _eaMid = new THREE.Vector3(),
  _eaUp = new THREE.Vector3(0, 1, 0), _eaMat = new THREE.Matrix4(), _eaQuat = new THREE.Quaternion();

function seatLocalPos(v, seatIndex, out = _seatTmp) {
  if (v.isBus) {
    const a = BUS_SEAT_ANCHORS[Math.max(0, Math.min(BUS_SEAT_ANCHORS.length - 1, seatIndex))];
    return out.set(a[0], a[1], a[2]);
  }
  const y = v.isSupercar ? 1.02 : 1.30;
  switch (seatIndex) {
    case 0: return out.set(-0.38, y, 0.12);
    case 1: return out.set(0.38, y, 0.12);
    case 2: return out.set(-0.38, y - 0.06, -0.78);
    default: return out.set(0.38, y - 0.06, -0.78);
  }
}

function seatSideSign(seatIndex, v = null) {
  if (v && v.isBus) return seatIndex === 0 ? -1 : 1;
  return (seatIndex % 2 === 0) ? -1 : 1;
}

function firstFreeSeat(v) {
  const cap = seatCapacity(v);
  for (let s = 0; s < cap; s++) {
    if (!v.occupants.some((o) => o.seat === s)) return s;
  }
  return -1;
}
function occupantBySeat(v, seat) { return v.occupants.find((o) => o.seat === seat) || null; }
function localOccupant(v) { return v.occupants.find((o) => o.local) || null; }

function broadcastSeat(t, v, id, seat) {
  if (hooks.mpWorldEvent) hooks.mpWorldEvent({ t, car: v.uid, id, seat });
}

export function applyRemoteCarSeatEvent(evt) {
  if (!evt) return;
  const v = vehicles.find((c) => c.uid === evt.car);
  if (!v) return;
  const me = localPlayerId();
  if (evt.t === 'car_seat_enter') {
    if (evt.id === me) return;
    if (!v.occupants.some((o) => o.id === evt.id)) {
      v.occupants.push({ id: evt.id, seat: evt.seat, local: false });
    }
  } else if (evt.t === 'car_seat_exit') {
    v.occupants = v.occupants.filter((o) => o.id !== evt.id);
  } else if (evt.t === 'car_seat_promote') {
    const o = v.occupants.find((c) => c.id === evt.id);
    if (o) {
      o.seat = 0;
      if (o.local) {
        gameState.isPassenger = false;
        v.localSeat = 0;
        pushFeed('YOU ARE NOW DRIVING', 'border-l-amber-400');
      }
    }
  }
}

export function isLocalPassenger() {
  return Boolean(gameState.inCar && gameState.isPassenger);
}

export function getVehicleSeatInfo(idx) {
  const v = vehicles[idx];
  if (!v) return null;
  return {
    capacity: seatCapacity(v),
    occupants: v.occupants.map((o) => ({ id: o.id, seat: o.seat, local: o.local })),
    freeSeat: firstFreeSeat(v)
  };
}

function createVehicleRecord(cfg, parts, spawnY) {
  const { name, x, z, yaw } = cfg;
  const carObj = {
    uid: ++vehicleUid,
    name,
    isSupercar: Boolean(parts.isSupercar),
    isCoupe: parts.isCoupe,
    isBus: Boolean(parts.isBus),
    isTank: Boolean(cfg.isTank),
    x,
    y: spawnY,
    z,
    yaw,
    vy: 0,
    pitch: 0,
    roll: 0,
    pitchSway: 0,
    rollSway: 0,
    speed: 0,
    velX: 0,
    velZ: 0,
    gearIndex: 2,
    rpm: 900,
    steerAngle: 0,
    pitchAngle: 0,
    rollAngle: 0,
    flameTimer: 0,
    flameL: parts.flameL,
    flameR: parts.flameR,
    windowMaterial: parts.windowMaterial,
    root: parts.root,
    chassis: parts.chassis,
    doorLeftPivot: parts.doorLeftPivot,
    doorRightPivot: parts.doorRightPivot,
    doorOpenL: 0,
    doorOpenR: 0,
    doorTargetL: 0,
    doorTargetR: 0,
    doorAutoCloseTimer: 0,
    entryAnim: null,
    carScale: parts.carScale,
    wheelRadius: parts.wheelRadius || 0.38,
    cameraSeat: parts.cameraSeat,
    cameraYaw: parts.cameraYaw,
    cameraPitch: parts.cameraPitch,
    cameraLookIdle: parts.cameraLookIdle,
    lastCameraYaw: parts.lastCameraYaw,
    steeringPivot: parts.steeringPivot,
    wheelPivots: parts.wheelPivots,
    wheelSpinners: parts.wheelSpinners,
    water: null,
    _inWater: false,
    _roofWasDown: false,
    _rightTimer: 0,
    _roofScrapeT: 0,
    occupants: [],
    localSeat: -1
  };
  parts.root.userData.vehicleUid = carObj.uid;
  vehicles.push(carObj);
  return carObj;
}

export function buildSportsCar(cfg) {
  const wantsBus = cfg && (cfg.isBus === true || cfg.type === 'bus' || /\b(bus|coach)\b/i.test(cfg.name || ''));
  if (wantsBus) return buildBus(cfg);

  const { x, z } = cfg;
  const spawnY = Number.isFinite(cfg.y) ? cfg.y : getVehicleSupportY(x, z, 1.2, 0.9) + 0.02;
  const parts = buildSportsCarMesh({ ...cfg, y: spawnY });
  worldRoot.add(parts.root);
  return createVehicleRecord(cfg, parts, spawnY);
}

export function buildBus(cfg = {}) {
  const merged = { name: 'CITY BUS', scale: BUS_DEFAULT_SCALE, ...cfg, isBus: true };
  const { x = 0, z = 0 } = merged;
  const spawnY = Number.isFinite(merged.y) ? merged.y : getVehicleSupportY(x, z, 1.6, 1.4) + 0.02;
  const parts = buildBusMesh({ ...merged, y: spawnY });
  worldRoot.add(parts.root);
  return createVehicleRecord(merged, parts, spawnY);
}

export function buildVehicle(cfg = {}) {
  const t = String(cfg.type || '').toLowerCase();
  if (t === 'bus' || cfg.isBus || /\b(bus|coach)\b/i.test(cfg.name || '')) return buildBus(cfg);
  return buildSportsCar(cfg);
}

export function resetVehicles() {
  for (const v of vehicles) {
    if (v.entryAnim) disposeEntryProxy(v.entryAnim);
    if (v.root && v.root.parent) v.root.parent.remove(v.root);
  }
  vehicles.length = 0;
  carCollisionCooldowns.clear();
}

function disposeEntryProxy(anim) {
  if (!anim || !anim.proxy) return;
  worldRoot.remove(anim.proxy.rig);
  anim.proxy = null;
}

function computeVehicleExitSpot(v, seatIndex = 0) {
  const sideSign = seatSideSign(seatIndex, v);

  const surf = waterSurfaceY(v.x, v.z);
  if (surf !== null && v.y - bodySupportOffset(v) < surf - 0.12) {
    const sx = Math.cos(v.yaw) * sideSign;
    const sz = -Math.sin(v.yaw) * sideSign;
    const d = (v.isBus ? 3.0 : 2.6) * footprintScale(v) / (v.carScale || DEFAULT_SCALE);
    const exitX = v.x + sx * d;
    const exitZ = v.z + sz * d;
    const bed = waterBedY(exitX, exitZ, surf);
    const swimY = Math.max(bed + 0.12, Math.min(surf - 0.86, v.y + 0.25));
    return { x: exitX, y: swimY, z: exitZ };
  }

  const exitDistance = (v.isBus ? 2.4 : 2.1) * footprintScale(v);
  const alongDistance = v.isBus ? bodyHalfLength(v) + 1.2 : exitDistance;
  const forwardX = Math.sin(v.yaw);
  const forwardZ = Math.cos(v.yaw);
  const sideX = Math.cos(v.yaw) * sideSign;
  const sideZ = -Math.sin(v.yaw) * sideSign;
  const rearOffset = v.isBus ? (seatIndex === 0 ? 3.2 : 2.6) : (seatIndex >= 2 ? -0.9 : 0.2);

  const candidates = [
    { x: v.x + sideX * exitDistance + forwardX * rearOffset, z: v.z + sideZ * exitDistance + forwardZ * rearOffset },
    { x: v.x - sideX * exitDistance, z: v.z - sideZ * exitDistance },
    { x: v.x - forwardX * alongDistance, z: v.z - forwardZ * alongDistance },
    { x: v.x, y: v.y + 3, z: v.z }
  ];

  for (const candidate of candidates) {
    const candidateY = candidate.y ?? Math.max(0.18, v.y + 0.06);
    const floorY = computeSupportFloor(candidate.x, candidate.z, candidateY + 0.4, player.radius);
    if (!collidesHorizontally(candidate.x, candidate.z, floorY, player.height, player.radius)) {
      return { x: candidate.x, y: candidate.y ?? Math.max(floorY, v.y + 0.06), z: candidate.z };
    }
  }
  return { x: v.x, y: Math.max(0.18, v.y + 0.06), z: v.z };
}

function releaseLocalSeat(idx, v) {
  if (!v) return;
  const mine = localOccupant(v);
  if (!mine) return;
  const wasDriver = mine.seat === 0;
  v.occupants = v.occupants.filter((o) => o !== mine);
  v.localSeat = -1;

  if (wasDriver) {
    if (hooks.mpCarExit) hooks.mpCarExit(idx);
    broadcastSeat('car_seat_exit', v, mine.id, 0);
    const next = v.occupants.slice().sort((a, b) => a.seat - b.seat)[0];
    if (next) {
      next.seat = 0;
      broadcastSeat('car_seat_promote', v, next.id, 0);
      if (next.local) {
        v.localSeat = 0;
        gameState.isPassenger = false;
      }
    }
  } else {
    if (hooks.mpCarExitSeat) hooks.mpCarExitSeat(idx, mine.seat);
    broadcastSeat('car_seat_exit', v, mine.id, mine.seat);
  }
}

function finalizeExitCar(idx, v, exitSpot, silent = false) {
  const wasPassenger = Boolean(gameState.isPassenger);
  gameState.inCar = false;
  gameState.isPassenger = false;
  gameState.activeCarIndex = -1;

  if (v) {
    releaseLocalSeat(idx, v);
    v.flameL.visible = false;
    v.flameR.visible = false;
    v.doorTargetL = 0;
    v.doorTargetR = 0;
    v.doorAutoCloseTimer = 0;
    if (v.entryAnim) {
      disposeEntryProxy(v.entryAnim);
      v.entryAnim = null;
    }
    player.yaw = v.yaw + Math.PI;
  } else if (hooks.mpCarExit) {
    hooks.mpCarExit(idx);
  }

  player.x = exitSpot.x;
  player.y = exitSpot.y;
  player.z = exitSpot.z;
  player.vy = 0;
  const surf = waterSurfaceY(player.x, player.z);
  player.grounded = !(surf !== null && player.y < surf - 0.15);
  player.peakAirY = player.y;
  player.pitch = 0;

  sfx.updateEngine(false, 0, false);
  if (!silent) pushFeed(wasPassenger ? 'LEFT VEHICLE (PASSENGER)' : 'EXITED VEHICLE', 'border-l-slate-400');
  if (hooks.syncMobileControls) hooks.syncMobileControls(true);
  if (hooks.updateHUD) hooks.updateHUD();
}

export function getNearestVehicle(maxDist = 5.2) {
  let best = null;
  let bestDist = maxDist;
  vehicles.forEach((v, idx) => {
    if (v.entryAnim) return;
    if (gameState.inCar && gameState.activeCarIndex === idx) return;
    if (v.water && v.water.floodLatch) return;
    const freeSeat = firstFreeSeat(v);
    const locked = hooks.mpCarLocked ? hooks.mpCarLocked(idx) : false;
    if (locked && freeSeat <= 0) return;
    if (freeSeat < 0) return;
    const reach = maxDist + (v.isBus ? 1.8 : 0);
    const d = Math.hypot(player.x - v.x, player.z - v.z);
    if (d < reach && d < bestDist + (v.isBus ? 1.8 : 0) && Math.abs(player.y - v.y) < 2.8) {
      bestDist = d;
      best = { v, idx };
    }
  });
  return best;
}

export function enterVehicle(idx) {
  const v = vehicles[idx];
  if (!v || v.entryAnim || gameState.inCar) return;
  if (v.water && v.water.floodLatch) {
    pushFeed(`${v.name} IS FLOODED`, 'border-l-sky-400');
    sfx.uiClick();
    return;
  }
  const seat = firstFreeSeat(v);
  if (seat < 0) {
    pushFeed(`${v.name} IS FULL`, 'border-l-rose-500');
    sfx.uiClick();
    return;
  }

  const me = localPlayerId();
  const takingDriverSeat = seat === 0;
  if (takingDriverSeat) {
    if (hooks.mpCarEnter && !hooks.mpCarEnter(idx)) return;
  } else {
    if (hooks.mpCarEnterSeat && !hooks.mpCarEnterSeat(idx, seat)) {
      pushFeed('COULD NOT TAKE A SEAT', 'border-l-rose-500');
      return;
    }
  }
  if (hooks.onVehicleEnter) hooks.onVehicleEnter(v);

  v.occupants.push({ id: me, seat, local: true });
  v.localSeat = seat;
  gameState.isPassenger = !takingDriverSeat;
  broadcastSeat('car_seat_enter', v, me, seat);

  const sideSign = seatSideSign(seat, v);
  const side = sideSign > 0 ? 'R' : 'L';
  if (side === 'R') {
    v.doorTargetR = 1;
    v.doorTargetL = 0;
  } else {
    v.doorTargetL = 1;
    v.doorTargetR = 0;
  }
  v.doorAutoCloseTimer = 0;

  const doorZ = v.isBus ? (seat === 0 ? 3.45 : 3.55) : (seat >= 2 ? -0.8 : 0.05);
  const doorwayLocal = new THREE.Vector3(sideSign * (v.isBus ? 1.62 : 1.48), 0.05, doorZ);
  const outsideWorld = v.root.localToWorld(doorwayLocal);
  outsideWorld.y = Math.max(player.y, v.y + 0.04);

  const proxy = buildEntryProxyMesh();
  proxy.rig.position.set(player.x, player.y, player.z);
  proxy.rig.rotation.y = v.yaw + (sideSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
  proxy.rig.visible = Boolean(gameState.thirdPerson);
  worldRoot.add(proxy.rig);

  v.entryAnim = {
    type: 'enter',
    timer: 0,
    duration: 0.72,
    side,
    sideSign,
    seat,
    carIdx: idx,
    startPlayerPos: new THREE.Vector3(player.x, player.y, player.z),
    outsidePos: outsideWorld,
    startCamPos: camera.position.clone(),
    startCamQuat: camera.quaternion.clone(),
    proxy,
    weightDropped: false,
    doorClosedSound: false
  };

  gameState.inCar = true;
  gameState.activeCarIndex = idx;
  gameState.isAiming = false;
  inputState.isPrimaryFireHeld = false;
  player.crouching = false;
  player.yaw = v.yaw + Math.PI;
  player.pitch = 0;
  v.lastCameraYaw = v.yaw;
  v.cameraYaw = v.yaw + Math.PI;
  v.cameraPitch = 0.25;
  v.cameraLookIdle = 2;

  if (takingDriverSeat) {
    v.gearIndex = 2;
    v.rpm = 1100;
  }
  sfx.shift();

  if (takingDriverSeat) {
    pushFeed(`ENTERED ${v.name} — [I] UPSHIFT • [K] DOWNSHIFT`, 'border-l-amber-400');
  } else {
    const others = v.occupants.length - 1;
    pushFeed(
      `RIDING IN ${v.name} — PASSENGER SEAT ${seat + 1} (${others} OTHER${others === 1 ? '' : 'S'} ABOARD) • [F] EXIT`,
      'border-l-sky-400'
    );
  }
  if (hooks.syncMobileControls) hooks.syncMobileControls(true);
  if (hooks.updateHUD) hooks.updateHUD();
}

export function exitCurrentCar(silent = false) {
  if (!gameState.inCar) return;
  const idx = gameState.activeCarIndex;
  const v = vehicles[idx];
  if (!v) {
    finalizeExitCar(idx, null, { x: player.x, y: player.y, z: player.z }, silent);
    return;
  }
  const mine = localOccupant(v);
  const seat = mine ? mine.seat : 0;
  const exitSpot = computeVehicleExitSpot(v, seat);

  if (silent || (v.water && v.water.active)) {
    finalizeExitCar(idx, v, exitSpot, silent);
    return;
  }
  if (v.entryAnim) return;

  const sideSign = seatSideSign(seat, v);
  const side = sideSign > 0 ? 'R' : 'L';
  if (side === 'R') {
    v.doorTargetR = 1;
    v.doorTargetL = 0;
  } else {
    v.doorTargetL = 1;
    v.doorTargetR = 0;
  }
  v.doorAutoCloseTimer = 0;

  const seatWorld = v.root.localToWorld(seatLocalPos(v, seat, new THREE.Vector3()).setY(0.25));
  const proxy = buildEntryProxyMesh();
  proxy.rig.position.copy(seatWorld);
  proxy.rig.rotation.y = v.yaw;
  proxy.rig.visible = Boolean(gameState.thirdPerson);
  worldRoot.add(proxy.rig);

  v.entryAnim = {
    type: 'exit',
    timer: 0,
    duration: 0.68,
    side,
    sideSign,
    seat,
    carIdx: idx,
    exitSpot,
    seatWorld,
    startCamPos: camera.position.clone(),
    startCamQuat: camera.quaternion.clone(),
    proxy,
    doorClosedSound: false
  };
}

function stepVehicleEntryExitAnim(v, dt) {
  const anim = v.entryAnim;
  if (!anim) return false;
  anim.timer += dt;
  const rawT = Math.min(1, anim.timer / anim.duration);
  const ease = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
  const duckDip = Math.sin(rawT * Math.PI) * 0.22;

  const seatAnchor = seatLocalPos(v, anim.seat || 0, _eaAnchor);
  const seatWorld = v.root.localToWorld(_eaSeatW.copy(seatAnchor));
  const seatFloorWorld = v.root.localToWorld(_eaFloorW.copy(seatAnchor).setY(0.24));

  if (anim.type === 'enter') {
    if (rawT >= 0.62) {
      v.doorTargetL = 0;
      v.doorTargetR = 0;
      if (!anim.doorClosedSound) {
        anim.doorClosedSound = true;
        sfx.shift();
      }
    }
    if (rawT >= 0.55 && !anim.weightDropped && v.sus) {
      anim.weightDropped = true;
      v.sus.hv -= 1.6;
    }

    if (anim.proxy) {
      anim.proxy.rig.visible = Boolean(gameState.thirdPerson);
      const stepT = Math.min(1, ease / 0.42);
      const sitT = Math.max(0, (ease - 0.35) / 0.65);
      const curPos = _eaCur.lerpVectors(anim.startPlayerPos, anim.outsidePos, stepT);
      curPos.lerp(seatFloorWorld, sitT);
      curPos.y -= duckDip * 0.6;
      anim.proxy.rig.position.copy(curPos);
      const startYaw = v.yaw + (anim.sideSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
      anim.proxy.rig.rotation.y = startYaw + (v.yaw - startYaw) * sitT;
      anim.proxy.hip.position.y = 0.88 - sitT * 0.34;
      anim.proxy.legL.rotation.x = -sitT * 1.15;
      anim.proxy.legR.rotation.x = -sitT * 1.15;
    }

    if (!gameState.thirdPerson) {
      const targetCamPos = _eaTgt.copy(seatWorld);
      targetCamPos.y -= duckDip;
      camera.position.lerpVectors(anim.startCamPos, targetCamPos, ease);
      const lookTarget = v.root.localToWorld(_eaLook.set(
        seatAnchor.x * (1 - ease),
        seatAnchor.y + 0.05,
        seatAnchor.z + 4.5
      ));
      const endMat = _eaMat.lookAt(camera.position, lookTarget, _eaUp);
      const endQuat = _eaQuat.setFromRotationMatrix(endMat);
      camera.quaternion.slerpQuaternions(anim.startCamQuat, endQuat, ease);
    } else {
      const aerialDist = chaseDistance(v);
      const horizontalDist = aerialDist * Math.cos(v.cameraPitch);
      const endCamPos = _eaEnd.set(
        v.x + Math.sin(v.cameraYaw) * horizontalDist,
        Math.max(v.y + 1.15 + Math.sin(v.cameraPitch) * aerialDist, terrainH(v.x, v.z) + 3.0, 2.4),
        v.z + Math.cos(v.cameraYaw) * horizontalDist
      );
      camera.position.lerpVectors(anim.startCamPos, endCamPos, ease);
      const lookAtPos = _eaLook.set(v.x, v.y + chaseLookHeight(v), v.z);
      const endMat = _eaMat.lookAt(camera.position, lookAtPos, _eaUp);
      const endQuat = _eaQuat.setFromRotationMatrix(endMat);
      camera.quaternion.slerpQuaternions(anim.startCamQuat, endQuat, ease);
    }

    if (rawT >= 1) {
      disposeEntryProxy(anim);
      v.entryAnim = null;
      player.yaw = v.yaw + Math.PI;
      player.pitch = 0;
      v.lastCameraYaw = v.yaw;
    }
  } else if (anim.type === 'exit') {
    const exitPos = _eaExit.set(anim.exitSpot.x, anim.exitSpot.y, anim.exitSpot.z);
    if (rawT >= 0.72) {
      v.doorTargetL = 0;
      v.doorTargetR = 0;
      if (!anim.doorClosedSound) {
        anim.doorClosedSound = true;
        sfx.shift();
      }
    }
    if (anim.proxy) {
      anim.proxy.rig.visible = Boolean(gameState.thirdPerson);
      const standT = Math.min(1, ease / 0.75);
      const curPos = _eaCur.lerpVectors(seatFloorWorld, exitPos, ease);
      curPos.y -= duckDip * 0.5;
      anim.proxy.rig.position.copy(curPos);
      const outYaw = v.yaw + (anim.sideSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
      anim.proxy.rig.rotation.y = v.yaw + (outYaw - v.yaw) * standT;
      anim.proxy.hip.position.y = 0.54 + standT * 0.34;
      anim.proxy.legL.rotation.x = -(1 - standT) * 1.15;
      anim.proxy.legR.rotation.x = -(1 - standT) * 1.15;
    }

    const eyeH = player.eyeHeight || 1.62;
    if (!gameState.thirdPerson) {
      const endCamPos = _eaEnd.set(exitPos.x, exitPos.y + eyeH, exitPos.z);
      const midCamPos = _eaMid.lerpVectors(seatWorld, endCamPos, ease);
      midCamPos.y -= duckDip;
      camera.position.copy(midCamPos);
      const exitYaw = v.yaw + Math.PI;
      const lookTarget = _eaLook.set(
        camera.position.x - Math.sin(exitYaw) * 4,
        camera.position.y,
        camera.position.z - Math.cos(exitYaw) * 4
      );
      const endMat = _eaMat.lookAt(camera.position, lookTarget, _eaUp);
      const endQuat = _eaQuat.setFromRotationMatrix(endMat);
      camera.quaternion.slerpQuaternions(anim.startCamQuat, endQuat, ease);
    } else {
      const exitYaw = v.yaw + Math.PI;
      const pivotY = exitPos.y + 1.56;
      const camDist = 3.65;
      const endCamPos = _eaEnd.set(
        exitPos.x + Math.sin(exitYaw) * camDist,
        Math.max(terrainH(exitPos.x, exitPos.z) + 0.7, pivotY + 0.35),
        exitPos.z + Math.cos(exitYaw) * camDist
      );
      camera.position.lerpVectors(anim.startCamPos, endCamPos, ease);
      const lookAtPos = _eaLook.set(exitPos.x, pivotY, exitPos.z);
      const endMat = _eaMat.lookAt(camera.position, lookAtPos, _eaUp);
      const endQuat = _eaQuat.setFromRotationMatrix(endMat);
      camera.quaternion.slerpQuaternions(anim.startCamQuat, endQuat, ease);
    }

    if (rawT >= 1) {
      finalizeExitCar(anim.carIdx, v, anim.exitSpot, false);
      return true;
    }
  }
  return true;
}

export function shiftVehicleGear(delta) {
  if (!gameState.inCar || gameState.isPassenger) return;
  const v = vehicles[gameState.activeCarIndex];
  if (!v) return;
  if (v.water && v.water.floodLatch) {
    pushFeed('ENGINE FLOODED', 'border-l-sky-400');
    sfx.uiClick();
    return;
  }
  const next = Math.max(0, Math.min(GEAR_LABELS.length - 1, v.gearIndex + delta));
  if (next !== v.gearIndex) {
    const prevGear = v.gearIndex;
    v.gearIndex = next;
    sfx.shift();
    if (delta > 0 && next >= 2) {
      v.rpm = Math.max(1400, v.rpm * 0.68);
    } else if (delta < 0 && next >= 2) {
      v.rpm = Math.min(7950, v.rpm * 1.38 + 900);
      if ((v.isSupercar || prevGear >= 4) && !v.isBus) {
        v.flameTimer = v.isSupercar ? 0.52 : 0.28;
        sfx.backfire();
        spawnParticles(
          v.x - Math.sin(v.yaw) * 2.4,
          v.y + 0.36,
          v.z - Math.cos(v.yaw) * 2.4,
          0xf97316,
          v.isSupercar ? 10 : 5,
          4.5
        );
      }
    }
    pushFeed(`SHIFTED TO GEAR ${GEAR_LABELS[v.gearIndex]}`, 'border-l-amber-400');
  }
}

function getCarCircles(v) {
  const { d, r, offsets } = footprintLayout(v);
  const fx = Math.sin(v.yaw);
  const fz = Math.cos(v.yaw);
  return offsets.map((o) => ({
    x: v.x + fx * d * o,
    z: v.z + fz * d * o,
    r,
    isFront: o > 0
  }));
}

function sweptFootprintHit(v, fromX, fromZ, toX, toZ, tx, tz, extraRadius) {
  const { d, r, offsets } = footprintLayout(v);
  const rr = r + extraRadius;
  const fx = Math.sin(v.yaw) * d;
  const fz = Math.cos(v.yaw) * d;
  const travel = Math.hypot(toX - fromX, toZ - fromZ);
  const steps = Math.max(1, Math.ceil(travel / 0.55));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = fromX + (toX - fromX) * t;
    const pz = fromZ + (toZ - fromZ) * t;
    for (const o of offsets) {
      if (Math.hypot(px + fx * o - tx, pz + fz * o - tz) < rr) return true;
    }
  }
  return false;
}

function vehicleMass(v) {
  if (v.isTank) return 3.5;
  if (v.isBus) return 3.2;
  return v.carScale || DEFAULT_SCALE;
}

function resolveVehicleCollisions(dt) {
  const now = performance.now();
  const numCars = vehicles.length;
  if (numCars < 2) return;

  if (carCollisionCooldowns.size > 256) {
    for (const [key, stamp] of carCollisionCooldowns) {
      if (now - stamp > 4000) carCollisionCooldowns.delete(key);
    }
  }

  for (let i = 0; i < numCars; i++) {
    const v1 = vehicles[i];
    if (!v1) continue;
    for (let j = i + 1; j < numCars; j++) {
      const v2 = vehicles[j];
      if (!v2) continue;

      const y1 = v1.y - bodySupportOffset(v1) * 0.5;
      const y2 = v2.y - bodySupportOffset(v2) * 0.5;
      if (Math.abs(y1 - y2) > 2.4) continue;

      const dx = v2.x - v1.x;
      const dz = v2.z - v1.z;
      const dist = Math.hypot(dx, dz);
      const l1 = footprintLayout(v1);
      const l2 = footprintLayout(v2);
      const reach = (l1.d + l1.r) + (l2.d + l2.r);
      if (dist > reach || dist < 0.0001) continue;

      const circles1 = getCarCircles(v1);
      const circles2 = getCarCircles(v2);
      let maxOverlap = 0;
      let colNormalX = 0;
      let colNormalZ = 0;
      let contactX = 0;
      let contactZ = 0;

      for (const c1 of circles1) {
        for (const c2 of circles2) {
          const cdx = c2.x - c1.x;
          const cdz = c2.z - c1.z;
          const cDist = Math.hypot(cdx, cdz);
          const minCDist = c1.r + c2.r;
          if (cDist < minCDist) {
            const overlap = minCDist - (cDist || 0.001);
            if (overlap > maxOverlap) {
              maxOverlap = overlap;
              colNormalX = cDist > 0.0001 ? cdx / cDist : 1;
              colNormalZ = cDist > 0.0001 ? cdz / cDist : 0;
              contactX = c1.x + colNormalX * c1.r;
              contactZ = c1.z + colNormalZ * c1.r;
            }
          }
        }
      }
      if (maxOverlap <= 0) continue;

      const m1 = vehicleMass(v1);
      const m2 = vehicleMass(v2);
      const totalMass = m1 + m2;
      const owner1 = hooks.mpCarOwner ? hooks.mpCarOwner(i) : null;
      const owner2 = hooks.mpCarOwner ? hooks.mpCarOwner(j) : null;
      const isDriven1 = gameState.inCar && gameState.activeCarIndex === i;
      const isDriven2 = gameState.inCar && gameState.activeCarIndex === j;
      const w1 = m2 / totalMass;
      const w2 = m1 / totalMass;

      v1.x -= colNormalX * maxOverlap * w1;
      v1.z -= colNormalZ * maxOverlap * w1;
      v2.x += colNormalX * maxOverlap * w2;
      v2.z += colNormalZ * maxOverlap * w2;

      const vx1 = v1.velX || (Math.sin(v1.yaw) * v1.speed);
      const vz1 = v1.velZ || (Math.cos(v1.yaw) * v1.speed);
      const vx2 = v2.velX || (Math.sin(v2.yaw) * v2.speed);
      const vz2 = v2.velZ || (Math.cos(v2.yaw) * v2.speed);
      const rvx = vx1 - vx2;
      const rvz = vz1 - vz2;
      const velAlongNormal = rvx * colNormalX + rvz * colNormalZ;

      if (velAlongNormal > 0) {
        const restitution = 0.35;
        const impulseMag = ((1 + restitution) * velAlongNormal) / (1 / m1 + 1 / m2);
        const impulseX = impulseMag * colNormalX;
        const impulseZ = impulseMag * colNormalZ;

        v1.velX = vx1 - impulseX / m1;
        v1.velZ = vz1 - impulseZ / m1;
        v2.velX = vx2 + impulseX / m2;
        v2.velZ = vz2 + impulseZ / m2;

        const f1x = Math.sin(v1.yaw), f1z = Math.cos(v1.yaw);
        const f2x = Math.sin(v2.yaw), f2z = Math.cos(v2.yaw);
        v1.speed = v1.velX * f1x + v1.velZ * f1z;
        v2.speed = v2.velX * f2x + v2.velZ * f2z;

        const rx1 = contactX - v1.x;
        const rz1 = contactZ - v1.z;
        const rx2 = contactX - v2.x;
        const rz2 = contactZ - v2.z;
        const torque1 = rx1 * (-impulseZ) - rz1 * (-impulseX);
        const torque2 = rx2 * impulseZ - rz2 * impulseX;
        const inertia1 = m1 * (v1.isBus ? 4.2 : 1.8);
        const inertia2 = m2 * (v2.isBus ? 4.2 : 1.8);
        const yawImpulse1 = torque1 / inertia1;
        const yawImpulse2 = torque2 / inertia2;
        v1.yaw += yawImpulse1 * 0.45;
        v2.yaw += yawImpulse2 * 0.45;

        const pairKey = `${v1.uid}_${v2.uid}`;
        const lastHit = carCollisionCooldowns.get(pairKey) || 0;
        const impactSpeed = Math.abs(velAlongNormal);
        if (now - lastHit > 250 && impactSpeed > 1.8) {
          carCollisionCooldowns.set(pairKey, now);
          sfx.hit();
          const pCount = Math.min(14, Math.max(4, Math.floor(impactSpeed * 1.5)));
          spawnParticles(contactX, (v1.y + v2.y) * 0.5 + 0.4, contactZ, 0xfbbf24, pCount, 4.5);
          if ((isDriven1 || isDriven2) && impactSpeed > 7.0 && hooks.applyPlayerDamage) {
            hooks.applyPlayerDamage(Math.min(30, (impactSpeed - 7.0) * 1.6), 'VEHICLE COLLISION');
          }
        }

        if (hooks.mpActive && hooks.mpActive()) {
          if (isDriven1 && owner2 && owner2 !== hooks.mpLocalId()) {
            if (hooks.mpVehicleImpact) hooks.mpVehicleImpact(j, impulseX, impulseZ, yawImpulse2);
          } else if (isDriven2 && owner1 && owner1 !== hooks.mpLocalId()) {
            if (hooks.mpVehicleImpact) hooks.mpVehicleImpact(i, -impulseX, -impulseZ, yawImpulse1);
          }
        }
      }
    }
  }
}

function resolveWorldStrikes(v, fromX, fromZ, speedMag) {
  const now = performance.now();

  for (const lp of lampPosts) {
    if (lp.state !== 'standing') continue;
    const lpY = lp.pivot ? lp.pivot.position.y : 0.18;
    if (Math.abs(v.y - lpY) > 2.6 + (v.isBus ? 1.2 : 0)) continue;
    if (sweptFootprintHit(v, fromX, fromZ, v.x, v.z, lp.x, lp.z, 0.2)) {
      if (hooks.knockOverLamppost) hooks.knockOverLamppost(lp, v.yaw, Math.abs(v.speed));
      v.speed *= v.isBus ? 0.97 : 0.88;
    }
  }

  if (speedMag < NPC_MIN_SPEED) return;

  for (const npc of npcs) {
    if (!npc.spawned) continue;
    if (npc._carHitT && now - npc._carHitT < NPC_HIT_COOLDOWN) continue;
    const npcY = Number.isFinite(npc.y) ? npc.y : (npc.mesh ? npc.mesh.position.y : 0.18);
    if (Math.abs(v.y - npcY) > 3.0) continue;
    if (!sweptFootprintHit(v, fromX, fromZ, v.x, v.z, npc.x, npc.z, NPC_HIT_RADIUS)) continue;
    npc._carHitT = now;
    if (npc.asleep) npc.asleep = false;
    if (hooks.damageNpc) hooks.damageNpc(npc, Math.max(18, speedMag * 4.5), v.yaw);
    sfx.hit();
    spawnParticles(npc.x, npcY + 1.0, npc.z, 0xfacc15, 7, 5.0);
    v.speed *= v.isBus ? 0.96 : 0.85;
  }

  if (hooks.mpActive && hooks.mpActive() && speedMag > 3 && hooks.mpTargets) {
    for (const tp of hooks.mpTargets()) {
      if (tp.inCar) continue;
      if (!sweptFootprintHit(v, fromX, fromZ, v.x, v.z, tp.x, tp.z, 0.45)) continue;
      if (Math.abs(v.y - tp.y) > 2.6) continue;
      if (hooks.mpHitPlayer) hooks.mpHitPlayer(tp.id, speedMag * 3.5, 'VEHICLE IMPACT');
      spawnParticles(tp.x, tp.y + 1, tp.z, 0xfacc15, 7, 5.0);
      v.speed *= 0.8;
    }
  }
}

function stepPassengerRiding(v, dt, elapsed) {
  const mine = localOccupant(v);
  const seat = mine ? mine.seat : 1;
  v.localSeat = seat;
  gameState.isPassenger = true;

  player.x = v.x;
  player.y = v.y + 0.06;
  player.z = v.z;
  player.grounded = true;
  player.vy = 0;

  if (v.entryAnim && stepVehicleEntryExitAnim(v, dt)) return;

  const w = v.water;
  if (w && w.deep && hooks.applyPlayerDamage) {
    hooks.applyPlayerDamage(WATER_DPS * dt, 'DROWNING');
  }

  const dead = Boolean(w && w.floodLatch);
  sfx.updateEngine(!dead, dead ? 0 : (v.rpm || 900), false, false);

  if (!gameState.thirdPerson) {
    let yawStep = v.yaw - (v.lastCameraYaw === undefined ? v.yaw : v.lastCameraYaw);
    while (yawStep > Math.PI) yawStep -= Math.PI * 2;
    while (yawStep < -Math.PI) yawStep += Math.PI * 2;
    player.yaw += yawStep;
    v.lastCameraYaw = v.yaw;
    camera.position.copy(v.root.localToWorld(seatLocalPos(v, seat)));
    camera.rotation.y = player.yaw;
    camera.rotation.x = player.pitch;
  } else {
    v.cameraLookIdle = (v.cameraLookIdle || 0) + dt;
    if (v.cameraLookIdle > 2) {
      const followYaw = v.yaw + Math.PI;
      const yawDelta = Math.atan2(Math.sin(followYaw - v.cameraYaw), Math.cos(followYaw - v.cameraYaw));
      const followBlend = 1 - Math.exp(-dt * 1.8);
      v.cameraYaw += yawDelta * followBlend;
      v.cameraPitch += (0.25 - v.cameraPitch) * followBlend;
    }
    const aerialDist = chaseDistance(v) + Math.min(5.0, Math.abs(v.speed) * 0.085);
    const horizontalDist = aerialDist * Math.cos(v.cameraPitch);
    const camX = v.x + Math.sin(v.cameraYaw) * horizontalDist;
    const camZ = v.z + Math.cos(v.cameraYaw) * horizontalDist;
    const camY = Math.max(v.y + 1.15 + Math.sin(v.cameraPitch) * aerialDist, terrainH(camX, camZ) + 3.0, 2.4);
    camera.position.set(camX, camY, camZ);
    camera.lookAt(v.x, v.y + chaseLookHeight(v), v.z);
  }
}

export function stepVehicleDriving(dt, elapsed) {
  resolveVehicleCollisions(dt);
  if (!gameState.inCar) return;
  const v = vehicles[gameState.activeCarIndex];
  if (!v) return;

  if (gameState.isPassenger || v.localSeat > 0) {
    stepPassengerRiding(v, dt, elapsed);
    return;
  }

  const water = updateVehicleWater(v, dt);
  const engineDead = water.floodLatch;
  const roofDown = roofDownFactor(v) > 0.35;
  const driveEnabled = !water.active && !roofDown;

  const animLock = Boolean(v.entryAnim);
  const throttleInput = (animLock || engineDead || water.active) ? 0 : (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0);
  const brakeInput = animLock ? 1 : (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
  const steerInput = animLock ? 0 : ((keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0) - (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0));
  const handbrake = animLock ? 0 : (keys['Space'] ? 1 : 0);

  const accelMul = tune('accelMultiplier') * (v.isBus ? 0.55 : 1);
  const brakeMul = tune('brakeMultiplier') * (v.isBus ? 0.74 : 1);
  const steerMul = tune('steerMultiplier') * (v.isBus ? 0.66 : 1);
  const gripMulData = tune('gripMultiplier');

  const gIdx = v.gearIndex;
  const gearCapMps = getGearCaps(v)[gIdx] / 2.237 * (v.isTank ? 0.48 : 1);
  const gearRatio = GEAR_RATIO_MULT[gIdx];
  const prevSpeed = v.speed;

  if (v.flameTimer > 0 && !water.active) {
    v.flameTimer -= dt;
    const flOn = v.flameTimer > 0 && Math.sin(elapsed * 65) > -0.35;
    v.flameL.visible = flOn;
    v.flameR.visible = flOn;
    if (flOn) {
      const s = 0.8 + Math.random() * 0.65;
      v.flameL.scale.set(1, 1, s);
      v.flameR.scale.set(1, 1, s);
    }
  } else {
    v.flameTimer = water.active ? 0 : v.flameTimer;
    v.flameL.visible = false;
    v.flameR.visible = false;
  }

  let onLimiter = false;
  if (gIdx === 1) {
    if (throttleInput) v.rpm = Math.min(7900, v.rpm + 6400 * dt);
    else v.rpm = Math.max(880, v.rpm - 4400 * dt);
    v.speed *= Math.max(0, 1 - 0.45 * dt);
  } else if (gIdx === 0) {
    const targetRpm = 900 + (Math.abs(v.speed) / Math.max(1, gearCapMps)) * 6600;
    v.rpm += (targetRpm - v.rpm) * Math.min(1, dt * 10);
    if (throttleInput && driveEnabled) {
      v.speed = Math.max(-gearCapMps, v.speed - 14.5 * (v.isBus ? 0.55 : 1) * dt);
    } else {
      v.speed *= Math.max(0, 1 - 1.5 * dt);
    }
  } else {
    const speedRatio = Math.max(0, v.speed / Math.max(1, gearCapMps));
    const rawRpm = 900 + speedRatio * 6950;
    v.rpm += (Math.min(8000, rawRpm) - v.rpm) * Math.min(1, dt * 11);
    const normRpm = v.rpm / 8000;
    const torqueCurve = Math.max(0.32, 1 - Math.pow((normRpm - 0.62) / 0.65, 2));
    const superMult = v.isTank ? 0.62 : v.isBus ? 0.70 : v.isSupercar ? 1.32 : 1.0;
    const driveAccel = 23.0 * superMult * gearRatio * torqueCurve * accelMul;
    if (throttleInput && driveEnabled) {
      if (v.speed < gearCapMps) {
        v.speed = Math.min(gearCapMps, v.speed + driveAccel * dt);
      } else {
        onLimiter = true;
        v.rpm = 7750 + Math.sin(elapsed * 55) * 240;
        v.speed -= 4.0 * dt;
      }
    } else if (engineDead || water.active) {
      v.rpm = Math.max(0, v.rpm - 5200 * dt);
    } else {
      const engineBrake = (2.4 + (1.45 / Math.max(0.2, gearRatio)) * 0.55) * (v.isBus ? 1.25 : 1);
      v.speed = Math.max(0, v.speed - engineBrake * dt);
    }
  }

  if (brakeInput && !water.active) {
    const brakeForce = 36.0 * brakeMul;
    if (v.speed > 0.2) v.speed = Math.max(0, v.speed - brakeForce * dt);
    else if (v.speed < -0.2) v.speed = Math.min(0, v.speed + brakeForce * dt);
    else v.speed = 0;
  }
  if (handbrake && !water.active) {
    v.speed *= Math.max(0, 1 - (v.isBus ? 1.6 : v.isSupercar ? 2.1 : 3.2) * dt);
  }

  const targetSteer = steerInput * (v.isBus ? 0.40 : v.isSupercar ? 0.54 : 0.46) * steerMul;
  v.steerAngle += (targetSteer - v.steerAngle) * Math.min(1, dt * (v.isBus ? 7.5 : 11));
  const speedFactor = Math.min(1, Math.abs(v.speed) / (v.isBus ? 6.0 : 4.2));
  const dirSign = v.speed >= 0 ? 1 : -1;
  const driftYawMult = handbrake ? (v.isSupercar ? 1.55 : 1.32) : 1.0;
  const yawRate = (water.active ? 0.35 : 1.0) * (v.isBus ? 1.55 : 2.45);
  v.yaw += v.steerAngle * yawRate * speedFactor * dirSign * driftYawMult * dt;

  const headX = Math.sin(v.yaw);
  const headZ = Math.cos(v.yaw);
  const sideX = Math.cos(v.yaw);
  const sideZ = -Math.sin(v.yaw);
  const targetVx = headX * v.speed;
  const targetVz = headZ * v.speed;

  const isTipping = Math.abs(wrapPi(v.roll || 0)) > ROLL_TIP_START;
  const lateralGrip = water.active ? 0.45
    : isTipping ? 0.8
    : (handbrake ? (v.isSupercar ? 1.35 : 1.8) : (v.isBus ? 5.4 : v.isSupercar ? 8.2 : 6.8));

  const rawGrip = water.active ? 3 : surfaceGrip(v.x, v.z);
  const gripMul = Math.min(1, rawGrip / 14 + 0.12) * gripMulData;

  if (water.active) {
    const drag = WATER_DRAG * (water.awash ? 0.65 : 1.1);
    const k = Math.max(0, 1 - drag * dt);
    v.speed *= k;
    v.velX *= k;
    v.velZ *= k;
    v.rpm = Math.max(0, v.rpm - 5200 * dt);
  }

  v.velX += (targetVx - v.velX) * Math.min(1, lateralGrip * gripMul * dt);
  v.velZ += (targetVz - v.velZ) * Math.min(1, lateralGrip * gripMul * dt);

  const slipSpeed = Math.hypot(v.velX - targetVx, v.velZ - targetVz);
  const isSkidding = !water.active && !roofDown && (
    (handbrake && Math.abs(v.speed) > 4.5)
    || (slipSpeed > 3.6 && Math.abs(v.speed) > 6.5)
    || (brakeInput && Math.abs(v.speed) > 12)
  );
  if (isSkidding) {
    sfx.skid(dt);
    const rWheelX = v.x - headX * wheelHalfZ(v) * 0.75;
    const rWheelZ = v.z - headZ * wheelHalfZ(v) * 0.75;
    spawnParticles(rWheelX, v.y + 0.14, rWheelZ, handbrake && v.isSupercar ? 0xf8fafc : 0xcbd5e1, 1, 1.8);
  }

  const nextX = v.x + v.velX * dt;
  const nextZ = v.z + v.velZ * dt;
  const cfx = headX, cfz = headZ;
  const crx = sideX, crz = sideZ;
  const wheelZ = wheelHalfZ(v);
  const wheelX = wheelHalfX(v);

  const probeReachY = v.y + STEP_HEIGHT + 0.35;
  const getWheelY = (forwardSign, sideSign) => getVehicleSupportY(
    nextX + cfx * (forwardSign * wheelZ) + crx * (sideSign * wheelX),
    nextZ + cfz * (forwardSign * wheelZ) + crz * (sideSign * wheelX),
    probeReachY,
    0.42
  );

  v.vy = v.vy || 0;
  v.pitch = v.pitch || 0;
  v.roll = v.roll || 0;

  let groundY = v.y;
  let roofContact = false;

  if (water.active) {
    stepVehicleSinking(v, dt, water);
    v.pitchSway = (v.pitchSway || 0) * Math.max(0, 1 - dt * 4);
    v.rollSway = (v.rollSway || 0) * Math.max(0, 1 - dt * 4);
    groundY = v.y;
    if (water.deep && hooks.applyPlayerDamage) {
      hooks.applyPlayerDamage(WATER_DPS * dt, 'DROWNING');
    }
  } else {
    const frontLeftY = getWheelY(1, -1);
    const frontRightY = getWheelY(1, 1);
    const rearLeftY = getWheelY(-1, -1);
    const rearRightY = getWheelY(-1, 1);
    const centerY = getVehicleSupportY(nextX, nextZ, probeReachY, v.isBus ? 1.2 : 0.8);
    const wheelAvgY = (frontLeftY + frontRightY + rearLeftY + rearRightY) * 0.25;
    const groundSupportY = Math.max(centerY, Math.min(wheelAvgY, centerY + 1.25));

    const bodyOffset = bodySupportOffset(v);
    groundY = groundSupportY + 0.02 + bodyOffset;

    if (groundY > v.y + 0.02) {
      v.vy = Math.max(0, v.vy);
      v.y = groundY;
    } else if (groundY < v.y) {
      v.vy -= 19.5 * dt;
      v.y += v.vy * dt;
      if (v.y <= groundY) {
        v.y = groundY;
        v.vy = 0;
      }
    } else {
      v.vy = 0;
      v.y = groundY;
    }

    const shallowSurf = waterSurfaceY(nextX, nextZ);
    if (shallowSurf !== null && v.y < shallowSurf + 0.12 && Math.abs(v.speed) > 1.2 && Math.random() < dt * 14) {
      spawnParticles(nextX, shallowSurf + 0.05, nextZ, 0x7dd3fc, 2, 2.8);
    }

    const frontAvgY = (frontLeftY + frontRightY) * 0.5;
    const rearAvgY = (rearLeftY + rearRightY) * 0.5;
    const leftAvgY = (frontLeftY + rearLeftY) * 0.5;
    const rightAvgY = (frontRightY + rearRightY) * 0.5;
    const slopeForward = (frontAvgY - rearAvgY) / (wheelZ * 2);
    const slopeSide = (rightAvgY - leftAvgY) / (wheelX * 2);

    v.speed += -19.5 * slopeForward * dt;
    const lateralGravityMag = -19.5 * slopeSide * dt;
    v.velX += sideX * lateralGravityMag;
    v.velZ += sideZ * lateralGravityMag;

    if (throttleInput > 0 && driveEnabled && slopeForward > 0.05 && !isTipping) {
      const climbAssist = 19.5 * Math.min(slopeForward, 0.85) * (v.isSupercar ? 1.0 : 0.85);
      v.speed += climbAssist * dt;
    }

    const rawPitch = -Math.atan(slopeForward);
    const rawRoll = Math.atan(slopeSide);
    const accelDelta = (v.speed - prevSpeed) / Math.max(0.008, dt);
    const targetPitchSway = Math.max(-0.06, Math.min(0.06, -accelDelta * 0.0022));
    const targetRollSway = Math.max(-0.08, Math.min(0.08, v.steerAngle * (v.speed / 28) * 0.14));
    v.pitchSway = (v.pitchSway || 0) + (targetPitchSway - (v.pitchSway || 0)) * Math.min(1, dt * 5.5);
    v.rollSway = (v.rollSway || 0) + (targetRollSway - (v.rollSway || 0)) * Math.min(1, dt * 5.5);

    const grounded = v.y <= groundY + 0.10;
    roofContact = roofDownFactor(v) > ROOF_DOWN_FACTOR && grounded;

    if (v.vy > 0.2 || roofDownFactor(v) > 0.2) {
      const topY = v.y + bodyTopOffset(v);
      if (collidesHorizontally(v.x, v.z, topY - 0.25, 0.35, 0.45)) {
        v.vy = Math.min(v.vy, 0);
        v.y -= 0.04;
      }
    }

    if (roofContact) {
      const wrapped = wrapPi(v.roll);
      const restRoll = wrapped >= 0 ? Math.PI : -Math.PI;
      v.roll += wrapPi(restRoll - v.roll) * Math.min(1, dt * 3.0);
      v.pitch += (0 - v.pitch) * Math.min(1, dt * 2.0);

      if (handbrake && throttleInput && Math.abs(v.speed) < ROOF_RIGHT_SPEED) {
        v._rightTimer = (v._rightTimer || 0) + dt;
        if (v._rightTimer > 0.35) {
          v.roll += wrapPi(0 - v.roll) * Math.min(1, dt * 1.9);
          if (Math.abs(wrapPi(v.roll)) < 0.30) {
            v.roll = 0;
            v.pitch = 0;
            v._rightTimer = 0;
            v.speed = 0;
            v.velX = 0;
            v.velZ = 0;
            pushFeed('VEHICLE RIGHTED', 'border-l-emerald-400');
            sfx.shift();
          }
        }
      } else {
        v._rightTimer = 0;
      }
    } else {
      v._rightTimer = 0;
      v.pitch += (rawPitch - v.pitch) * Math.min(1, dt * 10);
      const wrapped = wrapPi(v.roll);
      if (Math.abs(wrapped) > ROLL_TIP_START || Math.abs(rawRoll) > ROLL_TIP_START) {
        const rollDir = Math.sign(wrapped || rawRoll || 1);
        v.roll += rollDir * 4.5 * dt;
        if (v.roll > Math.PI * 2) v.roll -= Math.PI * 2;
        if (v.roll < -Math.PI * 2) v.roll += Math.PI * 2;
      } else {
        v.roll += (rawRoll - v.roll) * Math.min(1, dt * 10);
      }
    }

    if (roofContact) {
      const scrapeSpeed = Math.hypot(v.velX, v.velZ);
      if (!v._roofWasDown) {
        v._roofWasDown = true;
        if (scrapeSpeed > 6) {
          sfx.hit();
          spawnParticles(v.x, v.y - bodySupportOffset(v) + 0.15, v.z, 0xfbbf24, 10, 5.0);
          if (hooks.applyPlayerDamage) {
            hooks.applyPlayerDamage(Math.min(28, (scrapeSpeed - 6) * 1.8), 'ROLLOVER');
          }
        }
        pushFeed('VEHICLE ROLLED — HOLD [SPACE] + [W] TO RIGHT IT', 'border-l-rose-500');
      }
      const k = Math.max(0, 1 - ROOF_SCRAPE_DRAG * dt);
      v.speed *= k;
      v.velX *= k;
      v.velZ *= k;
      if (scrapeSpeed > 2.5) {
        v._roofScrapeT = (v._roofScrapeT || 0) + dt;
        sfx.skid(dt);
        if (v._roofScrapeT > 0.06) {
          v._roofScrapeT = 0;
          spawnParticles(
            v.x + (Math.random() - 0.5) * 1.4,
            v.y - bodySupportOffset(v) + 0.08,
            v.z + (Math.random() - 0.5) * 1.4,
            0xfbbf24, 2, 3.2
          );
        }
        if (scrapeSpeed > 9 && hooks.applyPlayerDamage) {
          hooks.applyPlayerDamage(Math.min(12, (scrapeSpeed - 9) * 0.9) * dt * 4, 'ROOF SCRAPE');
        }
      }
    } else {
      v._roofWasDown = false;
    }
  }

  const isTraversableSlope = (px, pz) => {
    const dzX = (terrainH(px + 0.4, pz) - terrainH(px - 0.4, pz)) / 0.8;
    const dzZ = (terrainH(px, pz + 0.4) - terrainH(px, pz - 0.4)) / 0.8;
    return Math.hypot(dzX, dzZ) < 2.2;
  };
  const ptScale = ((v.carScale || DEFAULT_SCALE) / DEFAULT_SCALE)
    * (v.isTank ? 1.3 : 1)
    * (v.isBus ? 2.1 : 1);

  const rolledBody = roofDownFactor(v) > 0.2 || Math.abs(Math.sin(wrapPi(v.roll || 0))) > 0.5;
  const bodyOffsetNow = bodySupportOffset(v);

  const carHit = (px, pz) => {
    const probeBottom = rolledBody
      ? v.y - bodyOffsetNow + 0.12
      : v.y + STEP_HEIGHT;
    const probeHeight = rolledBody ? Math.max(1.0, bodyOffsetNow + 0.9) : 1.2;

    for (let q = 0; q < CAR_PTS.length; q++) {
      const ptX = px + (cfx * CAR_PTS[q][0] + crx * CAR_PTS[q][1]) * ptScale;
      const ptZ = pz + (cfz * CAR_PTS[q][0] + crz * CAR_PTS[q][1]) * ptScale;
      if (collidesHorizontally(ptX, ptZ, probeBottom, probeHeight, 0.28)) {
        const isStructure = collidesHorizontally(ptX, ptZ, terrainH(ptX, ptZ) + 4.0, 1.3, 0.28);
        if (isStructure || !isTraversableSlope(ptX, ptZ)) {
          return true;
        }
      }
    }
    return false;
  };

  const fromX = v.x, fromZ = v.z;
  let okX = true, okZ = true;
  const nSub = Math.max(1, Math.ceil(Math.hypot(nextX - v.x, nextZ - v.z) / 0.45));
  const stX = (nextX - v.x) / nSub, stZ = (nextZ - v.z) / nSub;
  for (let si = 0; si < nSub && (okX || okZ); si++) {
    if (okX) { if (carHit(v.x + stX, v.z)) okX = false; else v.x += stX; }
    if (okZ) { if (carHit(v.x, v.z + stZ)) okZ = false; else v.z += stZ; }
  }
  if (!okX) v.velX *= -0.28;
  if (!okZ) v.velZ *= -0.28;
  if (!okX || !okZ) {
    const impact = Math.abs(v.speed);
    v.speed *= (okX || okZ) ? 0.82 : -0.3;
    if (impact > 5) {
      sfx.hit();
      spawnParticles(v.x, v.y + 0.7, v.z, 0xfbbf24, 6, 4);
      if (impact > 14 && hooks.applyPlayerDamage) {
        hooks.applyPlayerDamage(Math.min(30, (impact - 14) * 1.6), 'CRASH IMPACT');
      }
    }
  }

  resolveWorldStrikes(v, fromX, fromZ, Math.abs(prevSpeed));

  v.root.position.set(v.x, v.y, v.z);
  v.root.rotation.order = 'YXZ';
  v.root.rotation.y = v.yaw;
  v.root.rotation.x = v.pitch;
  v.root.rotation.z = v.roll;
  v.chassis.rotation.x = v.pitchSway;
  v.chassis.rotation.z = v.rollSway;
  v.wheelPivots[0].rotation.y = v.steerAngle;
  v.wheelPivots[1].rotation.y = v.steerAngle;
  const wheelRot = water.active ? 0 : (v.speed * dt) / wheelRadius(v);
  v.wheelSpinners.forEach((ws) => { ws.rotation.x += wheelRot; });

  sfx.updateEngine(!engineDead && !water.active, (engineDead || water.active) ? 0 : v.rpm, Boolean(throttleInput) && driveEnabled, onLimiter);

  player.x = v.x;
  player.y = v.y + 0.06;
  player.z = v.z;

  if (v.entryAnim && stepVehicleEntryExitAnim(v, dt)) {
    return;
  }

  if (!gameState.thirdPerson) {
    let yawStep = v.yaw - (v.lastCameraYaw === undefined ? v.yaw : v.lastCameraYaw);
    while (yawStep > Math.PI) yawStep -= Math.PI * 2;
    while (yawStep < -Math.PI) yawStep += Math.PI * 2;
    player.yaw += yawStep;
    v.lastCameraYaw = v.yaw;
    camera.position.copy(v.root.localToWorld(seatLocalPos(v, 0)));
    camera.rotation.y = player.yaw;
    camera.rotation.x = player.pitch;
    v.steeringPivot.rotation.z = -v.steerAngle * 1.7;
  } else {
    v.cameraLookIdle = (v.cameraLookIdle || 0) + dt;
    if (v.cameraLookIdle > 2) {
      const followYaw = v.yaw + Math.PI;
      const yawDelta = Math.atan2(Math.sin(followYaw - v.cameraYaw), Math.cos(followYaw - v.cameraYaw));
      const followBlend = 1 - Math.exp(-dt * 1.8);
      v.cameraYaw += yawDelta * followBlend;
      v.cameraPitch += (0.25 - v.cameraPitch) * followBlend;
    }
    const aerialDist = chaseDistance(v) + Math.min(5.0, Math.abs(v.speed) * 0.085);
    const horizontalDist = aerialDist * Math.cos(v.cameraPitch);
    const camX = v.x + Math.sin(v.cameraYaw) * horizontalDist;
    const camZ = v.z + Math.cos(v.cameraYaw) * horizontalDist;
    const camY = Math.max(
      v.y + 1.15 + Math.sin(v.cameraPitch) * aerialDist,
      terrainH(camX, camZ) + 3.0,
      2.4
    );
    camera.position.set(camX, camY, camZ);
    camera.lookAt(v.x, v.y + chaseLookHeight(v), v.z);
  }
}

function settleParkedCar(v, dt) {
  const rest = getVehicleSupportY(v.x, v.z, v.y + 0.65, v.isBus ? 1.3 : 0.85) + 0.02 + bodySupportOffset(v);
  v.vy = v.vy || 0;
  if (rest > v.y + 0.08) {
    v.y = rest;
    v.vy = 0;
  } else if (v.y - rest > 0.35) {
    v.vy -= 19.5 * dt;
    v.y += v.vy * dt;
    if (v.y <= rest) {
      v.y = rest;
      v.vy = 0;
    }
  } else {
    v.vy = 0;
  }
}

export function suspFrame(dt, t) {
  if (!gameState.inCar) {
    resolveVehicleCollisions(dt);
  }

  for (let vi = 0; vi < vehicles.length; vi++) {
    const v = vehicles[vi];
    const ch = v.chassis;
    if (!ch) continue;

    const S = v.sus || (v.sus = { hy: 0, hv: 0, p: 0, pv: 0, r: 0, rv: 0, pa: 0, ps: v.speed || 0, lat: 0 });
    const driven = gameState.inCar && gameState.activeCarIndex === vi && !gameState.isPassenger;
    const owner = hooks.mpCarOwner ? hooks.mpCarOwner(vi) : null;
    const remoteDriven = !!owner && owner !== (hooks.mpLocalId ? hooks.mpLocalId() : 'local');

    if (v.doorLeftPivot && v.doorRightPivot) {
      if (v.doorAutoCloseTimer > 0) {
        v.doorAutoCloseTimer -= dt;
        if (v.doorAutoCloseTimer <= 0) {
          v.doorTargetL = 0;
          v.doorTargetR = 0;
        }
      }
      if (!v.entryAnim && Math.abs(v.speed || 0) > 2.5) {
        v.doorTargetL = 0;
        v.doorTargetR = 0;
      }
      const doorLerp = Math.min(1, dt * 11.5);
      v.doorOpenL += ((v.doorTargetL || 0) - v.doorOpenL) * doorLerp;
      v.doorOpenR += ((v.doorTargetR || 0) - v.doorOpenR) * doorLerp;
      v.doorLeftPivot.rotation.y = v.doorOpenL * 1.08;
      v.doorRightPivot.rotation.y = -v.doorOpenR * 1.08;
    }

    const acc = (v.speed - S.ps) / Math.max(dt, 0.001);
    S.ps = v.speed;
    const lat = -(v.steerAngle || 0) * v.speed * Math.abs(v.speed) * 0.03;
    const bump = (Math.sin(v.x * 1.7 + v.z * 1.3) * 0.5 + Math.sin(v.x * 0.37) * 0.5)
      * Math.min(1, Math.abs(v.speed) / 12) * 0.35;
    const k = 70, c = 9;
    S.hv += (-k * S.hy - c * S.hv + bump * 30) * dt;
    S.hy += S.hv * dt;
    S.pv += (-k * 0.9 * S.p - c * 0.8 * S.pv - Math.max(-14, Math.min(14, acc)) * 0.07 * k * 0.25) * dt;
    S.p += S.pv * dt;
    S.rv += (-k * 0.9 * S.r - c * 0.8 * S.rv + Math.max(-14, Math.min(14, lat)) * 0.02 * k) * dt;
    S.r += S.rv * dt;
    ch.position.y = S.hy * 0.35;

    if (!driven && !remoteDriven) {
      const water = updateVehicleWater(v, dt);
      if (water.active) {
        stepVehicleSinking(v, dt, water);
        v.root.position.set(v.x, v.y, v.z);
        v.root.rotation.order = 'YXZ';
        v.root.rotation.y = v.yaw;
        v.root.rotation.x = v.pitch;
        v.root.rotation.z = v.roll;
        continue;
      }

      settleParkedCar(v, dt);
      v.pitch = v.pitch || 0;
      v.roll = v.roll || 0;

      const cfx = Math.sin(v.yaw), cfz = Math.cos(v.yaw);
      const crx = Math.cos(v.yaw), crz = -Math.sin(v.yaw);
      const wheelZ = wheelHalfZ(v);
      const wheelX = wheelHalfX(v);
      const getWheelY = (f, s) => getVehicleSupportY(
        v.x + cfx * (f * wheelZ) + crx * (s * wheelX),
        v.z + cfz * (f * wheelZ) + crz * (s * wheelX),
        v.y + STEP_HEIGHT + 0.35,
        0.42
      );
      const fLY = getWheelY(1, -1), fRY = getWheelY(1, 1), rLY = getWheelY(-1, -1), rRY = getWheelY(-1, 1);
      const fAvg = (fLY + fRY) * 0.5, rAvg = (rLY + rRY) * 0.5;
      const lAvg = (fLY + rLY) * 0.5, riAvg = (fRY + rRY) * 0.5;
      const sFwd = (fAvg - rAvg) / (wheelZ * 2);
      const sSd = (riAvg - lAvg) / (wheelX * 2);

      if (roofDownFactor(v) > ROOF_DOWN_FACTOR) {
        const wrapped = wrapPi(v.roll);
        const restRoll = wrapped >= 0 ? Math.PI : -Math.PI;
        v.roll += wrapPi(restRoll - v.roll) * Math.min(1, dt * 2.5);
        v.pitch += (0 - v.pitch) * Math.min(1, dt * 2.5);
      } else {
        v.pitch += (-Math.atan(sFwd) - v.pitch) * Math.min(1, dt * 8);
        v.roll += (Math.atan(sSd) - v.roll) * Math.min(1, dt * 8);
      }

      v.root.position.set(v.x, v.y, v.z);
      v.root.rotation.order = 'YXZ';
      v.root.rotation.y = v.yaw;
      v.root.rotation.x = v.pitch + S.p * 0.2;
      v.root.rotation.z = v.roll + S.r * 0.2;
    }
  }
}