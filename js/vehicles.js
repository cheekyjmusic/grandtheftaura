import * as THREE from 'three';
import { levelData } from './levelData.js';
import {
  CAR_PTS, collidesHorizontally, computeSupportFloor, gameState, hooks, inputState,
  isInWater, keys, lampPosts, npcs, player, pushFeed, surfaceGrip, terrainH
} from './state.js';
import { camera, worldRoot } from './engine.js';
import { stepDynamics, getSpec, getDynState, resetDynState, RPM_LIMIT, G_TIRE } from './vehicleDynamics.js';
import { getWeatherState } from './weather.js';
import { sfx } from './audio.js';
import { spawnParticles } from './items.js';
import { querySolidBoxes } from './worldkit.js';
import {
  createVehicleBody,
  yawToQuat,
  quatToYaw,
  raycastGround,
  isPhysicsReady,
  computeVehicleHalfExtents,
  estimateVehicleMass
} from './physics.js';
import {
  BUS_DEFAULT_SCALE,
  BUS_SEAT_ANCHORS,
  DEFAULT_SCALE,
  TRUCK_DEFAULT_SCALE,
  TRAILER_DEFAULT_SCALE,
  buildBusMesh,
  buildEntryProxyMesh,
  buildSemiTruckMesh,
  buildSportsCarMesh,
  buildTrailerMesh,
  buildMotorcycleMesh,
  buildVehicleLodProxy
} from './vehicleModels.js';

export { buildBusMesh, buildSportsCarMesh, buildSemiTruckMesh, buildTrailerMesh } from './vehicleModels.js';

export const vehicles = [];

export const GEAR_LABELS = ['R', 'N', '1', '2', '3', '4', '5', '6'];
export const GEAR_CAPS_MPH = [36, 0, 39, 66, 95, 125, 154, 180];
export const BUS_GEAR_CAPS_MPH = [26, 0, 30, 50, 70, 88, 104, 118];
export const MOTORCYCLE_GEAR_CAPS_MPH = [30, 0, 45, 70, 95, 120, 145, 170];
export const GEAR_RATIO_MULT = [-0.55, 0, 1.0, 0.66, 0.46, 0.34, 0.26, 0.21];

let _gameTimeSeconds = null;
export function setGameTime(seconds) { _gameTimeSeconds = seconds; }
function isNightTime(t) {
  const clock = Number.isFinite(_gameTimeSeconds) ? _gameTimeSeconds : t;
  const hour = ((clock / 60) % 24);
  return hour >= 19 || hour <= 5;
}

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

// Distance-based vehicle LOD: keep full detail within 155m (with hysteresis),
// then swap to a lightweight multi-part silhouette until beyond render distance.
const VEHICLE_LOD_FULL_DISTANCE = 155;
const VEHICLE_LOD_HYSTERESIS = 14;
export const VEHICLE_LOD_FAR2 = 520 * 520;

// Vehicle damage, fire & explosion constants
const FIRE_HP_RATIO      = 0.30;
const FIRE_FUSE_SECONDS  = 4.8;
const EXPLOSION_RADIUS   = 9.5;
const FLAME_TEXTURE_PATH = 'assets/textures/flame.png';

let vehicleUid = 0;
const carCollisionCooldowns = new Map();

const paintMaterialCache = new Map();
const PAINT_VARIANT_DEFAULT = 'default';

function paintVariantKey(parts = {}) {
  if (parts.variant !== undefined) return String(parts.variant);
  if (parts.isSupercar) return 'supercar';
  if (parts.isCoupe !== undefined) return `coupe_${parts.isCoupe ? 1 : 0}`;
  return PAINT_VARIANT_DEFAULT;
}

function paintMaterialSet(bodyHex, accentHex, variant = PAINT_VARIANT_DEFAULT) {
  const key = `${bodyHex}|${accentHex}|${variant}`;
  let set = paintMaterialCache.get(key);
  if (set) return set;
  set = {
    body: new THREE.MeshPhysicalMaterial({
      color: bodyHex,
      metalness: 0.78,
      roughness: 0.26,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08
    }),
    accent: new THREE.MeshStandardMaterial({
      color: accentHex,
      metalness: 0.55,
      roughness: 0.42
    })
  };
  set.body.userData.shared = true;
  set.accent.userData.shared = true;
  paintMaterialCache.set(key, set);
  return set;
}

let _flameTexture = null;
let _flameMaterial = null;
let _flamePlaneGeo = null;
let _dentPatchGeo = null;
let _dentPatchMat = null;

function getFlameMaterial() {
  if (!_flameTexture) {
    const loader = new THREE.TextureLoader();
    _flameTexture = loader.load(FLAME_TEXTURE_PATH);
    _flameTexture.colorSpace = THREE.SRGBColorSpace;
  }
  if (!_flameMaterial) {
    _flameMaterial = new THREE.MeshBasicMaterial({
      map: _flameTexture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      color: 0xffffff
    });
  }
  return _flameMaterial;
}

function getFlamePlaneGeo() {
  if (!_flamePlaneGeo) {
    _flamePlaneGeo = new THREE.PlaneGeometry(1.35, 1.65);
    // Anchor bottom at y = 0 so flames scale upward from the hood/impact point
    _flamePlaneGeo.translate(0, 0.825, 0);
  }
  return _flamePlaneGeo;
}

function getDentPatchAssets() {
  if (!_dentPatchGeo) {
    _dentPatchGeo = new THREE.BoxGeometry(0.42, 0.32, 0.06);
  }
  if (!_dentPatchMat) {
    _dentPatchMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.92,
      metalness: 0.35
    });
  }
  return { geo: _dentPatchGeo, mat: _dentPatchMat };
}

// -----------------------------------------------------------------------------
// DRIFT MARKS (pooled, fading ground decals laid down while skidding)
// -----------------------------------------------------------------------------
const DRIFT_MARK_MAX = 180;
const DRIFT_MARK_LIFE = 6.5;
const driftMarks = [];
let driftMarkCursor = 0;
let _driftGeo = null;
let _driftBaseMat = null;

function ensureDriftAssets() {
  if (_driftGeo) return;
  _driftGeo = new THREE.PlaneGeometry(0.32, 0.95);
  _driftGeo.rotateX(-Math.PI / 2);
  _driftBaseMat = new THREE.MeshBasicMaterial({
    color: 0x0b0f14,
    transparent: true,
    opacity: 0.5,
    depthWrite: false
  });
}

function spawnDriftMark(x, y, z, yaw) {
  ensureDriftAssets();
  let mark;
  if (driftMarks.length < DRIFT_MARK_MAX) {
    mark = new THREE.Mesh(_driftGeo, _driftBaseMat.clone());
    mark.renderOrder = 2;
    worldRoot.add(mark);
    driftMarks.push(mark);
  } else {
    mark = driftMarks[driftMarkCursor];
    driftMarkCursor = (driftMarkCursor + 1) % DRIFT_MARK_MAX;
  }
  mark.position.set(x, y + 0.03, z);
  mark.rotation.y = yaw;
  mark.material.opacity = 0.5;
  mark.userData.life = DRIFT_MARK_LIFE;
  mark.visible = true;
}

function updateDriftMarks(dt) {
  for (const mark of driftMarks) {
    if (mark.userData.life <= 0) continue;
    mark.userData.life -= dt;
    if (mark.userData.life <= 0) {
      mark.visible = false;
      mark.material.opacity = 0;
    } else {
      mark.material.opacity = 0.5 * (mark.userData.life / DRIFT_MARK_LIFE);
    }
  }
}

function clearDriftMarks() {
  for (const mark of driftMarks) {
    mark.visible = false;
    mark.userData.life = 0;
    if (mark.parent) mark.parent.remove(mark);
    if (mark.material) mark.material.dispose();
  }
  driftMarks.length = 0;
  driftMarkCursor = 0;
}

function breakVehicleGlass(v, contact = null) {
  if (!v || v.glassBroken) return;
  const mat = v.windowMaterial;
  if (mat) {
    if (!v._glassOrig) {
      v._glassOrig = {
        color: mat.color ? mat.color.getHex() : 0xa5d8ff,
        opacity: mat.opacity,
        roughness: mat.roughness,
        metalness: mat.metalness
      };
    }
    if (mat.color) mat.color.setHex(0xdbeafe);
    mat.opacity = 0.07;
    mat.roughness = 0.92;
    mat.metalness = 0.15;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.needsUpdate = true;
  }
  v.glassBroken = true;
  if (contact) {
    spawnParticles(contact.x, contact.y, contact.z, 0xbae6fd, 14, 6.0);
  }
}

function wrapPi(a) {
  let x = a % (Math.PI * 2);
  if (x > Math.PI) x -= Math.PI * 2;
  if (x < -Math.PI) x += Math.PI * 2;
  return x;
}

let _gearCacheLevel = null;
const _gearCache = { car: null, bus: null, moto: null };

export function getGearCaps(v = null) {
  let veh = v;
  if (!veh && gameState.inCar && gameState.activeCarIndex >= 0) {
    veh = vehicles[gameState.activeCarIndex] || null;
  }
  const isBus = Boolean(veh && veh.isBus);
  const isMoto = Boolean(veh && veh.isMotorcycle);
  if (_gearCacheLevel === levelData) {
    if (isBus && _gearCache.bus) return _gearCache.bus;
    if (isMoto && _gearCache.moto) return _gearCache.moto;
    if (!isBus && !isMoto && _gearCache.car) return _gearCache.car;
  } else {
    _gearCacheLevel = levelData;
    _gearCache.car = null;
    _gearCache.bus = null;
    _gearCache.moto = null;
  }
  const out = (isBus ? BUS_GEAR_CAPS_MPH : isMoto ? MOTORCYCLE_GEAR_CAPS_MPH : GEAR_CAPS_MPH).slice();
  const src = isBus
    ? levelData?.params?.vehicles?.busGearCapsMph
    : isMoto
    ? levelData?.params?.vehicles?.motorcycleGearCapsMph
    : levelData?.params?.vehicles?.gearCapsMph;
  if (Array.isArray(src)) {
    for (let i = 0; i < out.length; i++) {
      const n = Number(src[i]);
      if (!Number.isFinite(n) || n < 0) continue;
      out[i] = i >= 2 ? Math.max(6, n) : n;
    }
  }
  for (let i = 3; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + 1);
  if (isBus) _gearCache.bus = out;
  else if (isMoto) _gearCache.moto = out;
  else _gearCache.car = out;
  return out;
}

function tune(key, fallback = 1) {
  const n = Number(levelData?.params?.vehicles?.[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function footprintScale(v) {
  return (v.carScale || DEFAULT_SCALE) * (v.isTank ? 1.28 : v.isSemiTruck ? 1.5 : v.isTrailer ? 1.6 : v.isMotorcycle ? 0.55 : 1);
}
function wheelHalfX(v) {
  if (v.isBus) return 1.08 * (v.carScale || BUS_DEFAULT_SCALE);
  if (v.isSemiTruck) return 1.22 * (v.carScale || TRUCK_DEFAULT_SCALE);
  if (v.isTrailer) return 1.22 * (v.carScale || TRAILER_DEFAULT_SCALE);
  if (v.isMotorcycle) return 0.35 * (v.carScale || DEFAULT_SCALE);
  return (v.isTank ? 1.55 : 0.98) * (v.carScale || DEFAULT_SCALE);
}
function wheelHalfZ(v) {
  if (v.isBus) return 2.80 * (v.carScale || BUS_DEFAULT_SCALE);
  if (v.isSemiTruck) return 3.35 * (v.carScale || TRUCK_DEFAULT_SCALE);
  if (v.isTrailer) return 5.55 * (v.carScale || TRAILER_DEFAULT_SCALE);
  if (v.isMotorcycle) return 1.10 * (v.carScale || DEFAULT_SCALE);
  return (v.isTank ? 2.05 : 1.38) * (v.carScale || DEFAULT_SCALE);
}
function wheelRadius(v) { return v.wheelRadius || 0.38; }
function chaseDistance(v) {
  return 11.4 * (v.carScale || DEFAULT_SCALE) * (v.isBus ? 1.45 : v.isSemiTruck || v.isTrailer ? 1.7 : v.isMotorcycle ? 0.85 : 1);
}
function chaseLookHeight(v) { return v.isBus ? 1.70 : (v.isSemiTruck ? 2.30 : v.isMotorcycle ? 1.10 : 0.95); }

function footprintLayout(v) {
  const scale = footprintScale(v);
  if (v.isBus) return { d: 2.35 * scale, r: 1.18 * scale, offsets: [1.35, 0.45, -0.45, -1.35] };
  if (v.isSemiTruck) return { d: 3.0 * scale, r: 1.2 * scale, offsets: [1.6, 0.5, -0.6, -1.7] };
  if (v.isTrailer) return { d: 3.4 * scale, r: 1.2 * scale, offsets: [1.8, 0.6, -0.6, -1.8] };
  if (v.isMotorcycle) return { d: 0.62 * scale, r: 0.42 * scale, offsets: [0.85, 0, -0.85] };
  return { d: 1.02 * scale, r: 0.96 * scale, offsets: [1.15, 0, -1.15] };
}

function roofTopLocal(v) {
  if (v.isBus) return 3.05;
  if (v.isSemiTruck) return 3.60;
  if (v.isTrailer) return 3.94;
  if (v.isTank) return 1.90;
  if (v.isMotorcycle) return 1.10;
  return v.isSupercar ? 1.29 : 1.65;
}
function roofHeight(v) { return roofTopLocal(v) * (v.carScale || DEFAULT_SCALE); }
function bodyHalfWidth(v) {
  const s = v.carScale || DEFAULT_SCALE;
  if (v.isMotorcycle) return 0.45 * s;
  return (v.isBus ? 1.20 : v.isTank ? 1.62 : (v.isSemiTruck || v.isTrailer) ? 1.26 : 1.06) * s;
}
function bodyHalfLength(v) {
  const s = v.carScale || DEFAULT_SCALE;
  if (v.isMotorcycle) return 1.10 * s;
  return (v.isBus ? 4.40 : v.isTank ? 2.90 : v.isSemiTruck ? 4.20 : v.isTrailer ? 6.30 : 2.30) * s;
}

function defaultVehicleMaxHp(v) {
  if (v.isTank) return 900;
  if (v.isTrailer) return 520;
  if (v.isSemiTruck) return 720;
  if (v.isBus) return 520;
  if (v.isMotorcycle) return 110;
  if (v.isSupercar) return 260;
  return 320;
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

// -----------------------------------------------------------------------------
// LOCALIZED CRASH DAMAGE, FIRE (assets/textures/flame.png) & EXPLOSION SYSTEM
// -----------------------------------------------------------------------------
const _defChassisInv = new THREE.Matrix4();
const _defMeshInv = new THREE.Matrix4();
const _defLocalHit = new THREE.Vector3();
const _defLocalDir = new THREE.Vector3();
const _defCenterDir = new THREE.Vector3();
const _defMeshHit = new THREE.Vector3();
const _defMeshDir = new THREE.Vector3();
const _defCamLocal = new THREE.Vector3();

function buildVehicleFireGroup(v) {
  const fireGroup = new THREE.Group();
  const mat = getFlameMaterial();
  const geo = getFlamePlaneGeo();
  const scale = v.carScale || DEFAULT_SCALE;

  const hl = bodyHalfLength(v);
  const engineZ = v.isBus ? -hl * 0.78 : hl * 0.56;
  const engineY = v.isBus ? 1.15 * scale : roofHeight(v) * 0.58;
  fireGroup.position.set(0, engineY, engineZ);

  const planes = [];
  const specs = [
    { x: 0, y: 0, z: 0, rotY: 0, sx: 1.15 * scale, sy: 1.25 * scale, billboard: true },
    { x: -0.26 * scale, y: -0.05 * scale, z: 0.14 * scale, rotY: Math.PI * 0.35, sx: 0.92 * scale, sy: 1.05 * scale, billboard: false },
    { x: 0.28 * scale, y: -0.04 * scale, z: -0.12 * scale, rotY: -Math.PI * 0.35, sx: 0.95 * scale, sy: 1.10 * scale, billboard: false }
  ];

  for (const sp of specs) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(sp.x, sp.y, sp.z);
    m.rotation.y = sp.rotY;
    m.scale.set(sp.sx, sp.sy, sp.sx);
    m.userData.baseScaleX = sp.sx;
    m.userData.baseScaleY = sp.sy;
    m.userData.billboard = sp.billboard;
    m.renderOrder = 12;
    fireGroup.add(m);
    planes.push(m);
  }

  fireGroup.visible = false;
  v.chassis.add(fireGroup);
  v.fireGroup = fireGroup;
  v.firePlanes = planes;
}

function isWheelMesh(v, obj) {
  let cur = obj;
  while (cur && cur !== v.root) {
    if (v.wheelSpinners && v.wheelSpinners.includes(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

function deformVehicleAtPoint(v, worldContact, worldInwardNormal, severity) {
  if (!v || !v.chassis || !worldContact) return;
  const clampedSev = Math.max(0.12, Math.min(1.5, severity));
  const scale = v.carScale || DEFAULT_SCALE;

  v.root.updateMatrixWorld(true);
  _defChassisInv.copy(v.chassis.matrixWorld).invert();

  _defLocalHit.copy(worldContact).applyMatrix4(_defChassisInv);
  // Clamp hit point onto the vehicle's physical outer envelope so nearby grazes still dent panels
  const hw = bodyHalfWidth(v);
  const hl = bodyHalfLength(v);
  const ht = roofHeight(v);
  _defLocalHit.x = Math.max(-hw * 1.05, Math.min(hw * 1.05, _defLocalHit.x));
  _defLocalHit.y = Math.max(0.15 * scale, Math.min(ht * 1.05, _defLocalHit.y));
  _defLocalHit.z = Math.max(-hl * 1.05, Math.min(hl * 1.05, _defLocalHit.z));
  v.lastImpactLocal = _defLocalHit.clone();

  // Compute inward crumple direction in chassis space
  _defCenterDir.set(-_defLocalHit.x, -(_defLocalHit.y - ht * 0.45) * 0.35, -_defLocalHit.z);
  if (_defCenterDir.lengthSq() > 0.0001) _defCenterDir.normalize();
  else _defCenterDir.set(0, 0, -1);

  if (worldInwardNormal && worldInwardNormal.lengthSq() > 0.0001) {
    _defLocalDir.copy(worldInwardNormal).transformDirection(_defChassisInv).normalize();
    _defLocalDir.lerp(_defCenterDir, 0.38).normalize();
  } else {
    _defLocalDir.copy(_defCenterDir);
  }

  // Pop door latch slightly if side impact hits the cabin doors
  if (Math.abs(_defLocalHit.z) < hl * 0.55 && Math.abs(_defLocalHit.x) > hw * 0.72 && clampedSev > 0.32) {
    if (_defLocalHit.x < 0 && v.doorLeftPivot) {
      v.doorTargetL = Math.max(v.doorTargetL || 0, Math.min(0.42, clampedSev * 0.35));
    } else if (_defLocalHit.x > 0 && v.doorRightPivot) {
      v.doorTargetR = Math.max(v.doorTargetR || 0, Math.min(0.42, clampedSev * 0.35));
    }
  }

  const radius = Math.min(2.35, (0.85 + clampedSev * 0.72) * scale);
  const maxDepth = Math.min(0.44, (0.09 + clampedSev * 0.24) * scale);
  const maxTotalDisp = 0.54 * scale;

  v.chassis.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    if (obj === v.flameL || obj === v.flameR) return;
    if (v.fireGroup && (obj === v.fireGroup || obj.parent === v.fireGroup)) return;
    if (obj.userData && obj.userData._isDentPatch) return;
    if (isWheelMesh(v, obj)) return;

    // Subdivide low-segment procedural boxes once so dents cave in at the exact impact spot
    if (obj.geometry.type === 'BoxGeometry' && !obj.userData._subdividedBox) {
      const p = obj.geometry.parameters;
      if (p && (p.widthSegments || 1) <= 2 && (p.heightSegments || 1) <= 2 && (p.depthSegments || 1) <= 2) {
        const subGeo = new THREE.BoxGeometry(p.width, p.height, p.depth, 4, 3, 4);
        if (obj.userData._deformCloned && obj.geometry) obj.geometry.dispose();
        obj.geometry = subGeo;
        obj.userData._subdividedBox = true;
        obj.userData._deformCloned = true;
      }
    }

    obj.updateMatrixWorld(true);
    _defMeshInv.copy(obj.matrixWorld).invert();
    _defMeshHit.copy(worldContact).applyMatrix4(_defMeshInv);
    _defMeshDir.copy(_defLocalDir).transformDirection(v.chassis.matrixWorld).transformDirection(_defMeshInv);
    if (_defMeshDir.lengthSq() > 0.0001) _defMeshDir.normalize();

    const sx = Math.abs(obj.scale.x) || 1;
    const sy = Math.abs(obj.scale.y) || 1;
    const sz = Math.abs(obj.scale.z) || 1;
    const avgScale = (sx + sy + sz) / 3;
    const mRadius = radius / avgScale;
    const mDepth = maxDepth / avgScale;
    const mMaxDisp = maxTotalDisp / avgScale;

    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    const bb = obj.geometry.boundingBox;
    if (bb) {
      if (
        _defMeshHit.x < bb.min.x - mRadius || _defMeshHit.x > bb.max.x + mRadius ||
        _defMeshHit.y < bb.min.y - mRadius || _defMeshHit.y > bb.max.y + mRadius ||
        _defMeshHit.z < bb.min.z - mRadius || _defMeshHit.z > bb.max.z + mRadius
      ) {
        return;
      }
    }

    if (!obj.userData._deformCloned) {
      obj.geometry = obj.geometry.clone();
      obj.userData._deformCloned = true;
    }

    const pos = obj.geometry.attributes.position;
    if (!pos) return;
    if (!obj.userData._origPos) {
      obj.userData._origPos = new Float32Array(pos.array);
    }
    const orig = obj.userData._origPos;
    let modified = false;

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const dx = vx - _defMeshHit.x;
      const dy = vy - _defMeshHit.y;
      const dz = vz - _defMeshHit.z;
      const dist = Math.hypot(dx, dy, dz);

      if (dist < mRadius) {
        const t = 1 - dist / mRadius;
        const falloff = t * t * (3 - 2 * t);
        const ox = orig[i * 3];
        const oy = orig[i * 3 + 1];
        const oz = orig[i * 3 + 2];
        const crinkle = 1 + 0.34 * Math.sin(ox * 19.3 + oy * 27.1 + oz * 13.7);
        const push = falloff * mDepth * crinkle;

        let nx = vx + _defMeshDir.x * push;
        let ny = vy + _defMeshDir.y * push;
        let nz = vz + _defMeshDir.z * push;

        const totDx = nx - ox;
        const totDy = ny - oy;
        const totDz = nz - oz;
        const totDist = Math.hypot(totDx, totDy, totDz);
        if (totDist > mMaxDisp && totDist > 0.0001) {
          const clampRatio = mMaxDisp / totDist;
          nx = ox + totDx * clampRatio;
          ny = oy + totDy * clampRatio;
          nz = oz + totDz * clampRatio;
        }

        pos.setXYZ(i, nx, ny, nz);
        modified = true;
      }
    }

    if (modified) {
      pos.needsUpdate = true;
      obj.geometry.computeVertexNormals();
      obj.geometry.computeBoundingSphere();
    }
  });

}

export function igniteVehicle(v, shortFuse = false) {
  if (!v || v.destroyed) return;
  if (v.water && v.water.active) return;
  if (!v.onFire) {
    if (!v.fireGroup) buildVehicleFireGroup(v);
    v.onFire = true;
    v.fireTimer = shortFuse ? 0.55 : FIRE_FUSE_SECONDS;
    if (v.fireGroup) v.fireGroup.visible = true;
    const isLocalCar = gameState.inCar && vehicles[gameState.activeCarIndex] === v;
    if (isLocalCar) {
      pushFeed('VEHICLE ON FIRE — BAIL OUT! • [F] EXIT', 'border-l-rose-500');
    }
  } else if (shortFuse && v.fireTimer > 0.55) {
    v.fireTimer = 0.55;
  }
}

export function explodeVehicle(v) {
  if (!v || v.destroyed) return;
  v.destroyed = true;
  v.onFire = false;
  v.hp = 0;
  v.speed = 0;
  v.velX = 0;
  v.velZ = 0;
  v.rpm = 0;

  if (v.fireGroup) v.fireGroup.visible = false;
  if (v.flameL) v.flameL.visible = false;
  if (v.flameR) v.flameR.visible = false;

  // Blast particles (fireball + dark smoke + sparks)
  spawnParticles(v.x, v.y + 1.0, v.z, 0xf97316, 28, 11.5);
  spawnParticles(v.x, v.y + 1.3, v.z, 0xfacc15, 18, 9.5);
  spawnParticles(v.x, v.y + 1.6, v.z, 0x1e293b, 22, 7.0);

  if (sfx.explosion) sfx.explosion();
  else sfx.hit();

  // Char and warp the vehicle chassis into a burnt-out wreck
  const charredMats = new Set();
  v.chassis.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (isWheelMesh(v, obj)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach((m, idx) => {
      if (!m || charredMats.has(m)) return;
      const cloned = m.clone();
      if (cloned.color) cloned.color.setHex(0x18181b);
      if ('roughness' in cloned) cloned.roughness = 0.96;
      if ('metalness' in cloned) cloned.metalness = 0.15;
      if ('emissive' in cloned) {
        cloned.emissive.setHex(0x7c2d12);
        cloned.emissiveIntensity = 0.15;
      }
      charredMats.add(cloned);
      if (Array.isArray(obj.material)) obj.material[idx] = cloned;
      else obj.material = cloned;
      v._charredMaterials = v._charredMaterials || [];
      v._charredMaterials.push(cloned);
    });
  });

  // Pop doors open & hop the wreck upward
  if (v.doorLeftPivot) v.doorTargetL = 0.95;
  if (v.doorRightPivot) v.doorTargetR = 0.95;
  v.vy = Math.max(v.vy || 0, v.isBus ? 3.2 : 6.4);
  v.y += 0.12;
  v.roll = (v.roll || 0) + (Math.random() - 0.5) * 0.45;
  v.pitch = (v.pitch || 0) + (Math.random() - 0.5) * 0.32;

  // Eject & damage local player if inside this vehicle
  const activeIdx = vehicles.indexOf(v);
  if (gameState.inCar && gameState.activeCarIndex === activeIdx) {
    const mine = localOccupant(v);
    const seat = mine ? mine.seat : 0;
    const exitSpot = computeVehicleExitSpot(v, seat);
    exitSpot.y += 0.6;
    finalizeExitCar(activeIdx, v, exitSpot, true);
    pushFeed(`${v.name} EXPLODED!`, 'border-l-rose-600');
    if (hooks.applyPlayerDamage) {
      hooks.applyPlayerDamage(78, 'VEHICLE EXPLOSION');
    }
  } else if (!gameState.inCar) {
    // Blast damage to player on foot nearby
    const pDist = Math.hypot(player.x - v.x, player.z - v.z);
    if (pDist < EXPLOSION_RADIUS && Math.abs(player.y - v.y) < 4.5 && hooks.applyPlayerDamage) {
      const falloff = 1 - pDist / EXPLOSION_RADIUS;
      hooks.applyPlayerDamage(Math.max(12, falloff * 75), 'VEHICLE EXPLOSION');
    }
  }

  // Damage nearby NPCs
  for (const npc of npcs) {
    if (!npc.spawned) continue;
    const npcY = Number.isFinite(npc.y) ? npc.y : (npc.mesh ? npc.mesh.position.y : 0.18);
    const d = Math.hypot(npc.x - v.x, npc.z - v.z);
    if (d < EXPLOSION_RADIUS && Math.abs(npcY - v.y) < 4.5) {
      if (npc.asleep) npc.asleep = false;
      if (hooks.damageNpc) {
        const blastYaw = Math.atan2(npc.x - v.x, npc.z - v.z);
        hooks.damageNpc(npc, (1 - d / EXPLOSION_RADIUS) * 140, blastYaw);
      }
    }
  }

  // Blast impulse to nearby vehicles
  for (const other of vehicles) {
    if (!other || other === v) continue;
    const dx = other.x - v.x;
    const dz = other.z - v.z;
    const dist = Math.hypot(dx, dz);
    if (dist < EXPLOSION_RADIUS * 1.2 && dist > 0.05 && Math.abs(other.y - v.y) < 4.5) {
      const nx = dx / dist;
      const nz = dz / dist;
      const push = (1 - dist / (EXPLOSION_RADIUS * 1.2)) * (14 / vehicleMass(other));
      other.velX = (other.velX || 0) + nx * push;
      other.velZ = (other.velZ || 0) + nz * push;
      other.speed += (nx * Math.sin(other.yaw) + nz * Math.cos(other.yaw)) * push;
      damageVehicle(
        other,
        (1 - dist / (EXPLOSION_RADIUS * 1.2)) * 45,
        new THREE.Vector3(other.x - nx * bodyHalfWidth(other), other.y + 0.7, other.z - nz * bodyHalfWidth(other)),
        new THREE.Vector3(nx, 0, nz)
      );
    }
  }
}

function segmentAabbFraction(x0, y0, z0, x1, y1, z1, minX, maxX, minY, maxY, minZ, maxZ) {
  let enter = 0, exit = 1;
  for (const [start, end, min, max] of [[x0, x1, minX, maxX], [y0, y1, minY, maxY], [z0, z1, minZ, maxZ]]) {
    const delta = end - start;
    if (Math.abs(delta) < 1e-8) {
      if (start < min || start > max) return null;
      continue;
    }
    let a = (min - start) / delta, b = (max - start) / delta;
    if (a > b) [a, b] = [b, a];
    enter = Math.max(enter, a);
    exit = Math.min(exit, b);
    if (enter > exit) return null;
  }
  return enter >= 0 && enter <= 1 ? enter : null;
}

function segmentPointDistanceSq(x0, y0, z0, x1, y1, z1, px, py, pz) {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  const lengthSq = dx * dx + dy * dy + dz * dz;
  const t = lengthSq > 1e-8 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy + (pz - z0) * dz) / lengthSq)) : 0;
  const ox = x0 + dx * t - px, oy = y0 + dy * t - py, oz = z0 + dz * t - pz;
  return { t, distanceSq: ox * ox + oy * oy + oz * oz };
}

export function popVehicleTire(v, index, contact = null) {
  if (!v || v.destroyed || v.isTank || v.isTrailer || !Number.isInteger(index)) return false;
  if (!v.poppedTires) v.poppedTires = new Set();
  if (v.poppedTires.has(index)) return false;
  v.poppedTires.add(index);
  const tire = v.wheelSpinners?.[index]?.children?.[0];
  if (tire?.material) {
    tire.userData._poppedTireMaterial = tire.material;
    tire.material = tire.material.clone();
    if (tire.material.color) tire.material.color.setHex(0x57534e);
    tire.material.roughness = 1;
  }
  if (contact) spawnParticles(contact.x, contact.y, contact.z, 0x94a3b8, 8, 4.5);
  pushFeed('TIRE POPPED — VEHICLE HANDLING DAMAGED', 'border-l-rose-500');
  return true;
}

function hitVehicleWithProjectile(x0, y0, z0, x1, y1, z1, damage, maxT = 1) {
  let closest = null;
  for (const v of vehicles) {
    if (!v || v.destroyed || v === vehicles[gameState.activeCarIndex] && gameState.inCar) continue;
    const root = v.root;
    if (!root) continue;
    root.updateMatrixWorld(true);
    for (let i = 0; i < (v.wheelPivots?.length || 0); i++) {
      if (v.poppedTires?.has(i)) continue;
      const p = v.wheelPivots[i].getWorldPosition(new THREE.Vector3());
      const hit = segmentPointDistanceSq(x0, y0, z0, x1, y1, z1, p.x, p.y, p.z);
      if (hit.t > maxT || hit.distanceSq > (0.34 * (v.carScale || 1)) ** 2) continue;
      if (!closest || hit.t < closest.t) closest = { v, t: hit.t, wheel: i, point: p };
    }
    const cos = Math.cos(v.yaw), sin = Math.sin(v.yaw);
    const localX0 = (x0 - v.x) * cos - (z0 - v.z) * sin;
    const localZ0 = (x0 - v.x) * sin + (z0 - v.z) * cos;
    const localX1 = (x1 - v.x) * cos - (z1 - v.z) * sin;
    const localZ1 = (x1 - v.x) * sin + (z1 - v.z) * cos;
    const t = segmentAabbFraction(localX0, y0, localZ0, localX1, y1, localZ1,
      -bodyHalfWidth(v) - 0.18, bodyHalfWidth(v) + 0.18,
      v.y + 0.16, v.y + roofHeight(v),
      -bodyHalfLength(v) - 0.18, bodyHalfLength(v) + 0.18);
    if (t !== null && t <= maxT && (!closest || t < closest.t)) closest = { v, t, wheel: -1 };
  }
  if (!closest) return false;
  const x = x0 + (x1 - x0) * closest.t;
  const y = y0 + (y1 - y0) * closest.t;
  const z = z0 + (z1 - z0) * closest.t;
  const contact = new THREE.Vector3(x, y, z);
  if (hooks.mpIsGuest?.()) return true;
  if (closest.wheel >= 0) popVehicleTire(closest.v, closest.wheel, contact);
  damageVehicle(closest.v, closest.wheel >= 0 ? damage * 0.5 : damage,
    y > closest.v.y + 0.78 ? contact : null, null);
  return true;
}

hooks.hitVehicleWithProjectile = hitVehicleWithProjectile;

export function damageVehicle(v, amount, worldContact = null, worldInwardNormal = null) {
  if (!v || v.destroyed || !Number.isFinite(amount) || amount <= 0) return;

  const resistance = v.isTank ? 0.30 : v.isSemiTruck ? 0.50 : v.isTrailer ? 0.70 : v.isBus ? 0.55 : v.isMotorcycle ? 0.92 : 0.85;
  const dmg = amount * resistance;
  v.hp = Math.max(0, (v.hp ?? v.maxHp) - dmg);

  if (worldContact) {
    const severity = Math.min(1.5, Math.max(0.15, dmg / 26));
    deformVehicleAtPoint(v, worldContact, worldInwardNormal, severity);
    if (severity > 0.5) {
      breakVehicleGlass(v, worldContact);
    }
  }

  if (v.hp <= 0) {
    if (!v.onFire && !(v.water && v.water.active)) {
      igniteVehicle(v, true);
    } else {
      explodeVehicle(v);
    }
  } else if (v.hp <= v.maxHp * FIRE_HP_RATIO && !v.onFire) {
    igniteVehicle(v, false);
  }
}

export function repairVehicle(v) {
  if (!v) return;
  v.hp = v.maxHp;
  v.onFire = false;
  v.fireTimer = 0;
  for (const index of v.poppedTires || []) {
    const tire = v.wheelSpinners?.[index]?.children?.[0];
    if (tire?.userData?._poppedTireMaterial) {
      tire.material.dispose();
      tire.material = tire.userData._poppedTireMaterial;
      delete tire.userData._poppedTireMaterial;
    }
  }
  v.poppedTires?.clear();
  if (v.fireGroup) v.fireGroup.visible = false;
  if (v.glassBroken && v.windowMaterial && v._glassOrig) {
    const mat = v.windowMaterial;
    if (mat.color) mat.color.setHex(v._glassOrig.color);
    mat.opacity = v._glassOrig.opacity;
    mat.roughness = v._glassOrig.roughness;
    mat.metalness = v._glassOrig.metalness;
    mat.needsUpdate = true;
    v.glassBroken = false;
  }
  if (v.chassis) {
    v.chassis.traverse((obj) => {
      if (obj.isMesh && obj.userData && obj.userData._origPos && obj.geometry?.attributes?.position) {
        obj.geometry.attributes.position.array.set(obj.userData._origPos);
        obj.geometry.attributes.position.needsUpdate = true;
        obj.geometry.computeVertexNormals();
      }
    });
  }
}

// -----------------------------------------------------------------------------
// WATER HELPERS
// -----------------------------------------------------------------------------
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
  // Use larger stepUp (0.6) for vehicles to climb ramps smoothly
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
    // Use vehicle stepUp (0.6) for support check so bridge decks above water count as ground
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

  // Water extinguishes active vehicle fire
  if (active && v.onFire) {
    v.onFire = false;
    v.fireTimer = 0;
    if (v.fireGroup) v.fireGroup.visible = false;
    spawnParticles(v.x, surf + 0.3, v.z, 0xe2e8f0, 14, 4.0);
  }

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

  if (v._phys) {
    const halfExtents = computeVehicleHalfExtents(v);
    if (v._phys.body.bodyType() !== 2) {
      v._phys.setKinematic(true);
      v._physOwned = false;
    }
    v._phys.body.setNextKinematicTranslation({ x: v.x, y: v.y + halfExtents.y, z: v.z }, true);
    v._phys.body.setNextKinematicRotation(yawToQuat(v.yaw), true);
  }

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
  if (v.isTrailer) return 0;
  if (v.isBus) return BUS_SEAT_COUNT;
  if (v.isMotorcycle) return 2;
  if (v.isTank) return 2;
  if (v.isSemiTruck) return 2;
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
  if (v.isSemiTruck) {
    return seatIndex === 0 ? out.set(-0.58, 2.26, 0.62) : out.set(0.58, 2.26, 0.62);
  }
  if (v.isMotorcycle) {
    return seatIndex === 0 ? out.set(0, 1.18, -0.05) : out.set(0, 1.15, 0.55);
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
    isMotorcycle: Boolean(parts.isMotorcycle),
    isTank: Boolean(cfg.isTank),
    isSemiTruck: Boolean(parts.isSemiTruck),
    isTrailer: Boolean(parts.isTrailer),
    x,
    y: spawnY,
    z,
    yaw,
    yawVel: 0,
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
    headlightL: parts.headlightL || null,
    headlightR: parts.headlightR || null,
    water: null,
    _inWater: false,
    _roofWasDown: false,
    _rightTimer: 0,
    _roofScrapeT: 0,
    occupants: [],
    localSeat: -1,
    maxHp: 135,
    hp: 135,
    onFire: false,
    fireTimer: 0,
    destroyed: false,
    fireGroup: null,
    firePlanes: [],
    lastImpactLocal: null,
    dentPatchCount: 0,
    _phys: null,
    _physOwned: true
  };
  carObj._lodProxyCfg = { bodyHex: cfg.bodyHex, accentHex: cfg.accentHex };
  const maxHp = Number.isFinite(cfg.hp) ? cfg.hp : defaultVehicleMaxHp(carObj);
  carObj.maxHp = maxHp;
  carObj.hp = maxHp;
  const maxFuel = Number.isFinite(cfg.fuel) ? cfg.fuel : defaultFuelCapacity(carObj);
  carObj.maxFuel = maxFuel;
  carObj.fuel = Number.isFinite(cfg.fuelRatio)
    ? Math.max(0, Math.min(1, cfg.fuelRatio)) * maxFuel
    : maxFuel;
  carObj._lowFuel = false;
  if (carObj.isMotorcycle) {
    carObj.lean = 0;
  }

  // Attach Rapier rigid body (lazily created on first physics step)
  carObj._phys = null;
  carObj._physOwned = true;

  parts.root.userData.vehicleUid = carObj.uid;
  vehicles.push(carObj);
  return carObj;
}

/** Ensure the vehicle has a Rapier body attached. */
function ensureVehicleBody(v) {
  if (v._phys) return v._phys;
  if (!isPhysicsReady()) return null;

  const halfExtents = computeVehicleHalfExtents(v);
  const mass = estimateVehicleMass(v);
  // Body origin at wheel/ground level (v.y). Collider extends halfExtents.y upward.
  // Only stream colliders and run dynamic physics for the locally-driven vehicle.
  const isDriven = gameState.inCar && gameState.activeCarIndex === vehicles.indexOf(v);
  const body = createVehicleBody({
    x: v.x,
    y: v.y + halfExtents.y,
    z: v.z,
    yaw: v.yaw,
    halfExtents,
    mass,
    kinematic: !isDriven,
    streamColliders: isDriven
  });
  v._phys = body;
  v._physOwned = isDriven;
  return body;
}

/** Destroy and detach the vehicle's Rapier body. */
function destroyVehicleBody(v) {
  if (v._phys) {
    v._phys.destroy();
    v._phys = null;
  }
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

export function buildSemiTruck(cfg = {}) {
  const merged = { name: '18-WHEELER TRACTOR', scale: TRUCK_DEFAULT_SCALE, ...cfg, isSemiTruck: true };
  const { x = 0, z = 0 } = merged;
  const spawnY = Number.isFinite(merged.y) ? merged.y : getVehicleSupportY(x, z, 1.9, 1.6) + 0.02;
  const parts = buildSemiTruckMesh({ ...merged, y: spawnY });
  worldRoot.add(parts.root);
  return createVehicleRecord(merged, parts, spawnY);
}

export function buildTrailer(cfg = {}) {
  const merged = { name: 'SEMI TRAILER', scale: TRAILER_DEFAULT_SCALE, ...cfg, isTrailer: true };
  const { x = 0, z = 0 } = merged;
  const spawnY = Number.isFinite(merged.y) ? merged.y : getVehicleSupportY(x, z, 1.6, 1.5) + 0.02;
  const parts = buildTrailerMesh({ ...merged, y: spawnY });
  worldRoot.add(parts.root);
  return createVehicleRecord(merged, parts, spawnY);
}

export function buildMotorcycle(cfg = {}) {
  const merged = { name: 'MOTORBIKE', scale: DEFAULT_SCALE, ...cfg, isMotorcycle: true };
  const { x = 0, z = 0 } = merged;
  const spawnY = Number.isFinite(merged.y) ? merged.y : getVehicleSupportY(x, z, 0.55, 0.45) + 0.02;
  const parts = buildMotorcycleMesh({ ...merged, y: spawnY });
  worldRoot.add(parts.root);
  return createVehicleRecord(merged, parts, spawnY);
}

export function buildVehicle(cfg = {}) {
  const t = String(cfg.type || '').toLowerCase();
  if (t === 'trailer' || cfg.isTrailer) return buildTrailer(cfg);
  if (t === 'semi' || t === 'truck' || t === 'semi_truck' || cfg.isSemiTruck || /\b(18[\s-]?wheeler|semi|tractor)\b/i.test(cfg.name || '')) return buildSemiTruck(cfg);
  if (t === 'bus' || cfg.isBus || /\b(bus|coach)\b/i.test(cfg.name || '')) return buildBus(cfg);
  if (t === 'motorcycle' || t === 'motorbike' || cfg.isMotorcycle || /\b(motorcycle|motorbike|bike)\b/i.test(cfg.name || '')) return buildMotorcycle(cfg);
  return buildSportsCar(cfg);
}

export function resetVehicles() {
  for (const v of vehicles) {
    if (v.entryAnim) disposeEntryProxy(v.entryAnim);
    if (v.chassis) {
      v.chassis.traverse((obj) => {
        if (obj.isMesh && obj.userData && obj.userData._deformCloned && obj.geometry) {
          obj.geometry.dispose();
        }
      });
    }
    if (v._charredMaterials) {
      for (const m of v._charredMaterials) m.dispose();
    }
    destroyVehicleBody(v);
    if (v.root && v.root.parent) v.root.parent.remove(v.root);
  }
  vehicles.length = 0;
  carCollisionCooldowns.clear();
  clearDriftMarks();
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
    if (v.flameL) v.flameL.visible = false;
    if (v.flameR) v.flameR.visible = false;
    if (!v.destroyed) {
      v.doorTargetL = 0;
      v.doorTargetR = 0;
    }
    v.doorAutoCloseTimer = 0;
    if (v.entryAnim) {
      disposeEntryProxy(v.entryAnim);
      v.entryAnim = null;
    }
    player.yaw = v.yaw + Math.PI;

    // Sync physics body to exit position (vehicle stays where it is)
    const body = v._phys;
    if (body) {
      const halfExtents = computeVehicleHalfExtents(v);
      body.body.setTranslation({ x: v.x, y: v.y + halfExtents.y, z: v.z });
      body.body.setRotation(yawToQuat(v.yaw), true);
      // Vehicle becomes unowned (traffic/parked)
      body.setKinematic(true);
      body.streamColliders = false;
      v._physOwned = false;
    }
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
  // Clear any stale locomotion state so the player can move/drive right after
  // exiting (otherwise mantle/slide/crouch flags can leave movement locked).
  player.pvx = 0;
  player.pvz = 0;
  player.mantle.active = false;
  player.slideTimer = 0;
  player.airSlideReady = false;
  player.crouching = false;
  player.crouchJumped = false;

  sfx.updateEngine(false, 0, false);
  if (!silent) pushFeed(wasPassenger ? 'LEFT VEHICLE (PASSENGER)' : 'EXITED VEHICLE', 'border-l-slate-400');
  if (hooks.updateHUD) hooks.updateHUD();
}

// -----------------------------------------------------------------------------
// GAS STATION PUMPS, REFUELING & FUEL-CAN INTERACTION
// -----------------------------------------------------------------------------
// Generous tank: a full tank comfortably drives end-to-end across the world a
// couple of times before the engine dies.
const FUEL_TANK_GALLONS = 26;
const FUEL_LOW_RATIO    = 0.15;
const GAS_CAN_GALLONS   = 6;
const PUMP_REACH        = 3.4;

const gasPumpPoints = [];
export const GAS_CAN_SIZE = GAS_CAN_GALLONS;

// Shared pump-handle state machine. `held` = player is carrying the handle,
// `connectedUid` = the vehicle uid the handle is snapped into (null when free).
export const fuelPump = {
  held: false, stationPump: null, connectedUid: null, paid: false, theft: false
};

export function registerGasPumps(points) {
  gasPumpPoints.length = 0;
  for (const p of (points || [])) {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) gasPumpPoints.push(p);
  }
}

export function getNearbyGasPump(maxDist = PUMP_REACH) {
  let best = null, bestD = maxDist;
  for (const p of gasPumpPoints) {
    const d = Math.hypot(player.x - p.x, player.z - p.z);
    if (d < bestD && Math.abs(player.y - (p.y ?? player.y)) < 2.6) { bestD = d; best = p; }
  }
  return best;
}

export function isPumpHeld() { return fuelPump.held; }
export function isPumpConnectedTo(uid) { return fuelPump.connectedUid === uid; }

function defaultFuelCapacity(v) {
  if (v.isTank) return 60;
  if (v.isSemiTruck || v.isBus || v.isTrailer) return 40;
  if (v.isMotorcycle) return 5;
  return FUEL_TANK_GALLONS;
}

export function getFuelRatio(v) {
  if (!v) return 0;
  const max = v.maxFuel || defaultFuelCapacity(v);
  return max > 0 ? Math.max(0, Math.min(1, (v.fuel ?? max) / max)) : 0;
}

export function refuelVehicle(v, gallons) {
  if (!v || !Number.isFinite(gallons) || gallons <= 0) return 0;
  const max = v.maxFuel || defaultFuelCapacity(v);
  const before = v.fuel ?? max;
  v.fuel = Math.min(max, before + gallons);
  if (v.fuel > max * FUEL_LOW_RATIO) v._lowFuel = false;
  return v.fuel - before;
}

// F while on foot near a pump / while carrying the handle. Returns true when the
// press was consumed here, so the caller must NOT also run enter/exit-vehicle F
// handlers (this is what keeps the F triggers from overlapping at the pump).
export function handlePumpF() {
  if (gameState.inCar) return false;

  if (fuelPump.held) {
    if (fuelPump.connectedUid === null && tryConnectPumpToNearbyCar()) return true;
    if (fuelPump.connectedUid !== null) {
      // Disconnect from the car, then set the handle down completely.
      fuelPump.connectedUid = null;
      fuelPump.held = false;
      fuelPump.stationPump = null;
      pushFeed('PUMP DISCONNECTED', 'border-l-slate-400');
    } else {
      fuelPump.held = false;
      fuelPump.stationPump = null;
      pushFeed('SET DOWN PUMP HANDLE', 'border-l-slate-400');
    }
    return true;
  }

  const pump = getNearbyGasPump();
  if (pump) {
    fuelPump.held = true;
    fuelPump.stationPump = pump;
    fuelPump.paid = false;
    fuelPump.theft = false;
    pushFeed('PUMP IN HAND — PRESS [F] NEAR YOUR CAR TO CONNECT', 'border-l-amber-400');
    return true;
  }
  return false;
}

// F while on foot, carrying the handle, standing near the car: snap it in & fill.
export function tryConnectPumpToNearbyCar() {
  if (!fuelPump.held || fuelPump.connectedUid !== null) return false;
  const near = getNearestVehicle(4.2);
  if (!near) return false;
  fuelPump.connectedUid = near.v.uid;
  refuelVehicle(near.v, near.v.maxFuel);
  pushFeed(`PUMP CONNECTED TO ${near.v.name} — REFUELING`, 'border-l-emerald-400');
  return true;
}

// Optional: settle the bill. Not required to leave.
export function payForFuel() {
  if (!fuelPump.held || fuelPump.paid) return;
  fuelPump.paid = true;
  fuelPump.theft = false;
  if (sfx.pickup) sfx.pickup();
  pushFeed('PAID FOR FUEL', 'border-l-emerald-400');
}

// Driving off with the handle still connected & unpaid = theft (2 stars).
export function flagFuelTheft() {
  if (!fuelPump.held || fuelPump.paid || fuelPump.theft) return;
  fuelPump.theft = true;
  if (hooks.addWantedLevel) hooks.addWantedLevel(2);
  else if (hooks.applyCrime) hooks.applyCrime(2);
  pushFeed('DROVE OFF WITHOUT PAYING — 2 STARS', 'border-l-rose-500');
}

// Fill a carried gas can from the connected pump. Returns gallons dispensed.
export function fillGasCanFromPump() {
  if (!fuelPump.held) return 0;
  return GAS_CAN_GALLONS;
}

export function getNearestVehicle(maxDist = 5.2) {
  let best = null;
  let bestDist = maxDist;
  vehicles.forEach((v, idx) => {
    if (v.entryAnim || v.destroyed) return;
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

export function enterVehicle(idx, requestedSeat = null) {
  const v = vehicles[idx];
  if (!v || v.entryAnim || gameState.inCar) return;
  if (v.destroyed) {
    pushFeed(`${v.name} IS WRECKED`, 'border-l-rose-500');
    sfx.uiClick();
    return;
  }
  if (v.water && v.water.floodLatch) {
    pushFeed(`${v.name} IS FLOODED`, 'border-l-sky-400');
    sfx.uiClick();
    return;
  }
  const seat = Number.isInteger(requestedSeat) ? requestedSeat : firstFreeSeat(v);
  if (seat < 0 || seat >= seatCapacity(v) || v.occupants.some(occupant => occupant.seat === seat)) {
    pushFeed(`${v.name} IS FULL`, 'border-l-rose-500');
    sfx.uiClick();
    return;
  }

  const me = localPlayerId();
  const takingDriverSeat = seat === 0;
  if (takingDriverSeat) {
    if (hooks.mpCarEnter && !hooks.mpCarEnter(idx)) return;
  } else {
    const seatAdmission = hooks.mpCarEnterSeat?.(idx, seat);
    if (seatAdmission === 'pending') return;
    if (seatAdmission === false) {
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
  if (!v.isMotorcycle) {
    if (side === 'R') {
      v.doorTargetR = 1;
      v.doorTargetL = 0;
    } else {
      v.doorTargetL = 1;
      v.doorTargetR = 0;
    }
    v.doorAutoCloseTimer = 0;
  }

  const doorZ = v.isBus ? (seat === 0 ? 3.45 : 3.55) : v.isMotorcycle ? 0 : (seat >= 2 ? -0.8 : 0.05);
  const doorwayLocal = new THREE.Vector3(sideSign * (v.isBus ? 1.62 : v.isMotorcycle ? 0.3 : 1.48), 0.05, doorZ);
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

  // Ensure physics body exists and sync it to current transform
  const body = ensureVehicleBody(v);
  if (body) {
    const halfExtents = computeVehicleHalfExtents(v);
    body.body.setTranslation({ x: v.x, y: v.y + halfExtents.y, z: v.z }, true);
    body.body.setRotation(yawToQuat(v.yaw), true);
    body.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    // Local player takes ownership
    body.setKinematic(false);
    v._physOwned = true;
  }

  if (v.onFire) {
    pushFeed('WARNING: VEHICLE ON FIRE — BAIL OUT!', 'border-l-rose-500');
  } else if (takingDriverSeat) {
    pushFeed(`ENTERED ${v.name} — [I] UPSHIFT • [K] DOWNSHIFT`, 'border-l-amber-400');
  } else {
    const others = v.occupants.length - 1;
    pushFeed(
      `RIDING IN ${v.name} — PASSENGER SEAT ${seat + 1} (${others} OTHER${others === 1 ? '' : 'S'} ABOARD) • [F] EXIT`,
      'border-l-sky-400'
    );
  }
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

  if (silent || v.destroyed || v.onFire || (v.water && v.water.active)) {
    finalizeExitCar(idx, v, exitSpot, silent);
    return;
  }
  if (v.entryAnim) return;

  const sideSign = seatSideSign(seat, v);
  const side = sideSign > 0 ? 'R' : 'L';
  if (!v.isMotorcycle) {
    if (side === 'R') {
      v.doorTargetR = 1;
      v.doorTargetL = 0;
    } else {
      v.doorTargetL = 1;
      v.doorTargetR = 0;
    }
    v.doorAutoCloseTimer = 0;
  }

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
    if (!v.isMotorcycle && rawT >= 0.62) {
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
    if (!v.isMotorcycle && rawT >= 0.72) {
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
  if (!v || v.destroyed) return;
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

function getCarCircles(v, layout = footprintLayout(v)) {
  const { d, r, offsets } = layout;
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
  if (v.isTank) return 3.6;
  if (v.isSemiTruck) return 4.4;
  if (v.isTrailer) return 4.0;
  if (v.isBus) return 3.2;
  if (v.isMotorcycle) return 0.45;
  return v.carScale || DEFAULT_SCALE;
}

const carCollisionLayouts = [];
const carCollisionSupportYs = [];

function resolveVehicleCollisions(dt) {
  const now = performance.now();
  const numCars = vehicles.length;
  if (numCars < 2) return;

  carCollisionLayouts.length = numCars;
  carCollisionSupportYs.length = numCars;
  for (let i = 0; i < numCars; i++) {
    const v = vehicles[i];
    carCollisionLayouts[i] = v ? footprintLayout(v) : null;
    if (v) carCollisionSupportYs[i] = v.y - bodySupportOffset(v) * 0.5;
  }

  if (carCollisionCooldowns.size > 256) {
    for (const [key, stamp] of carCollisionCooldowns) {
      if (now - stamp > 4000) carCollisionCooldowns.delete(key);
    }
  }

  // Two solver iterations for solid, non-overlapping vehicle-to-vehicle physics
  const iterations = 2;
  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 0; i < numCars; i++) {
      const v1 = vehicles[i];
      const l1 = carCollisionLayouts[i];
      if (!v1 || !l1) continue;
      for (let j = i + 1; j < numCars; j++) {
        const v2 = vehicles[j];
        const l2 = carCollisionLayouts[j];
        if (!v2 || !l2) continue;

        const dx = v2.x - v1.x;
        const dz = v2.z - v1.z;
        const reach = (l1.d * 1.4 + l1.r) + (l2.d * 1.4 + l2.r);
        if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
        if (Math.abs(carCollisionSupportYs[i] - carCollisionSupportYs[j]) > 2.4) continue;
        const distSq = dx * dx + dz * dz;
        if (distSq > reach * reach || distSq < 1e-8) continue;

        const circles1 = getCarCircles(v1, l1);
        const circles2 = getCarCircles(v2, l2);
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
                const midRatio = c1.r / (c1.r + c2.r);
                contactX = c1.x + cdx * midRatio;
                contactZ = c1.z + cdz * midRatio;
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

        // Positional separation
        const sep = maxOverlap * 0.85;
        v1.x -= colNormalX * sep * w1;
        v1.z -= colNormalZ * sep * w1;
        v2.x += colNormalX * sep * w2;
        v2.z += colNormalZ * sep * w2;

        if (iter > 0) continue;

        const vx1 = v1.velX || (Math.sin(v1.yaw) * v1.speed);
        const vz1 = v1.velZ || (Math.cos(v1.yaw) * v1.speed);
        const vx2 = v2.velX || (Math.sin(v2.yaw) * v2.speed);
        const vz2 = v2.velZ || (Math.cos(v2.yaw) * v2.speed);
        const rvx = vx1 - vx2;
        const rvz = vz1 - vz2;
        const velAlongNormal = rvx * colNormalX + rvz * colNormalZ;

        if (velAlongNormal > 0) {
          const restitution = 0.28;
          const impulseMag = ((1 + restitution) * velAlongNormal) / (1 / m1 + 1 / m2);
          const impulseX = impulseMag * colNormalX;
          const impulseZ = impulseMag * colNormalZ;

          // Tangential scraping friction
          const tangX = -colNormalZ;
          const tangZ = colNormalX;
          const velAlongTang = rvx * tangX + rvz * tangZ;
          const frictionMag = Math.max(-impulseMag * 0.28, Math.min(impulseMag * 0.28, velAlongTang / (1 / m1 + 1 / m2)));

          const totalImpX = impulseX + tangX * frictionMag;
          const totalImpZ = impulseZ + tangZ * frictionMag;

          v1.velX = vx1 - totalImpX / m1;
          v1.velZ = vz1 - totalImpZ / m1;
          v2.velX = vx2 + totalImpX / m2;
          v2.velZ = vz2 + totalImpZ / m2;

          const f1x = Math.sin(v1.yaw), f1z = Math.cos(v1.yaw);
          const f2x = Math.sin(v2.yaw), f2z = Math.cos(v2.yaw);
          v1.speed = v1.velX * f1x + v1.velZ * f1z;
          v2.speed = v2.velX * f2x + v2.velZ * f2z;

          // Rotational torque impulse into smooth yawVel
          const rx1 = contactX - v1.x;
          const rz1 = contactZ - v1.z;
          const rx2 = contactX - v2.x;
          const rz2 = contactZ - v2.z;
          const torque1 = rx1 * (-totalImpZ) - rz1 * (-totalImpX);
          const torque2 = rx2 * totalImpZ - rz2 * totalImpX;
          const inertia1 = m1 * (v1.isBus ? 4.8 : 2.1);
          const inertia2 = m2 * (v2.isBus ? 4.8 : 2.1);
          const yawImpulse1 = torque1 / inertia1;
          const yawImpulse2 = torque2 / inertia2;
          v1.yawVel = (v1.yawVel || 0) + yawImpulse1 * 1.85;
          v2.yawVel = (v2.yawVel || 0) + yawImpulse2 * 1.85;

          const pairKey = `${v1.uid}_${v2.uid}`;
          const lastHit = carCollisionCooldowns.get(pairKey) || 0;
          const impactSpeed = Math.abs(velAlongNormal);
          const contactY = (v1.y + v2.y) * 0.5 + 0.58;

          if (now - lastHit > 220 && impactSpeed > 1.8) {
            carCollisionCooldowns.set(pairKey, now);
            sfx.hit();
            const pCount = Math.min(16, Math.max(5, Math.floor(impactSpeed * 1.6)));
            spawnParticles(contactX, contactY, contactZ, 0xfbbf24, pCount, 4.8);

            // Apply localized impact damage to both vehicles at the exact contact point
            const baseCrashDmg = Math.max(3, (impactSpeed - 1.6) * 2.6);
            const contactVec = new THREE.Vector3(contactX, contactY, contactZ);
            damageVehicle(v1, baseCrashDmg * (m2 / m1), contactVec, new THREE.Vector3(-colNormalX, 0, -colNormalZ));
            damageVehicle(v2, baseCrashDmg * (m1 / m2), contactVec, new THREE.Vector3(colNormalX, 0, colNormalZ));

            if ((isDriven1 || isDriven2) && impactSpeed > 7.5 && hooks.applyPlayerDamage) {
              hooks.applyPlayerDamage(Math.min(28, (impactSpeed - 7.5) * 1.5), 'VEHICLE COLLISION');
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
}

function resolveWorldStrikes(v, fromX, fromZ, speedMag) {
  const now = performance.now();
  const strikeReach = Math.max(Math.abs(v.x - fromX), Math.abs(v.z - fromZ)) + bodyHalfLength(v) + 1.0;
  const lampCandidates = querySolidBoxes(
    Math.min(fromX, v.x) - strikeReach,
    Math.max(fromX, v.x) + strikeReach,
    Math.min(fromZ, v.z) - strikeReach,
    Math.max(fromZ, v.z) + strikeReach
  );
  const lampCandidatesByRef = new Set();
  for (let li = 0; li < lampCandidates.length; li++) {
    const box = lampCandidates[li];
    if (box && box.lampPost) lampCandidatesByRef.add(box.lampPost);
  }

  for (const lp of (lampCandidatesByRef.size ? lampCandidatesByRef : lampPosts)) {
    if (lp.state !== 'standing') continue;
    const lpY = lp.pivot ? lp.pivot.position.y : 0.18;
    if (Math.abs(v.y - lpY) > 2.6 + (v.isBus ? 1.2 : 0)) continue;
    if (sweptFootprintHit(v, fromX, fromZ, v.x, v.z, lp.x, lp.z, 0.2)) {
      if (hooks.knockOverLamppost) hooks.knockOverLamppost(lp, v.yaw, Math.abs(v.speed));
      if (speedMag > 3.5) {
        damageVehicle(
          v,
          Math.min(10, speedMag * 0.35),
          new THREE.Vector3(lp.x, v.y + 0.65, lp.z),
          new THREE.Vector3(v.x - lp.x, 0, v.z - lp.z)
        );
      }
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

// Ramp-aware collision check for vehicles - uses larger stepUp (0.6)
function vehicleCollidesHorizontally(nx, nz, footY, bodyH, radius) {
  return collidesHorizontally(nx, nz, footY, bodyH, radius, 0.6);
}

// Probe all 4 wheel corners in Rapier to get true slope pitch/roll, surface normal & grounding
function sampleVehicleGround(v, excludeCollider = null) {
  const sinY = Math.sin(v.yaw);
  const cosY = Math.cos(v.yaw);
  const wx = wheelHalfX(v) * 0.88;
  const wz = wheelHalfZ(v) * 0.88;
  const probeOriginY = v.y + 1.25;
  const maxProbeDist = 3.50;
  const maxWheelReach = 2.40; // up to 1.15m wheel droop over hill crests

  const corners = [
    { lx: -wx, lz:  wz }, // FL
    { lx:  wx, lz:  wz }, // FR
    { lx: -wx, lz: -wz }, // RL
    { lx:  wx, lz: -wz }  // RR
  ];

  let contacts = 0;
  let nxSum = 0;
  let nySum = 0;
  let nzSum = 0;
  const ys = [null, null, null, null];

  for (let i = 0; i < 4; i++) {
    const { lx, lz } = corners[i];
    const px = v.x + sinY * lz + cosY * lx;
    const pz = v.z + cosY * lz - sinY * lx;
    const hit = raycastGround(px, probeOriginY, pz, maxProbeDist, excludeCollider);
    const hitVehicle = hit && vehicles.some((other) => other._phys && other._phys.collider === hit.collider);
    if (hit && !hitVehicle && hit.distance <= maxWheelReach && hit.normal && hit.normal.y > 0.25) {
      contacts++;
      nxSum += hit.normal.x;
      nySum += hit.normal.y;
      nzSum += hit.normal.z;
      ys[i] = hit.y;
    }
  }

  if (contacts === 0) {
    const centerHit = raycastGround(v.x, probeOriginY, v.z, maxProbeDist, excludeCollider);
    if (centerHit && centerHit.distance <= maxWheelReach && centerHit.normal && centerHit.normal.y > 0.25) {
      contacts = 1;
      nxSum = centerHit.normal.x;
      nySum = centerHit.normal.y;
      nzSum = centerHit.normal.z;
    }
  }

  if (contacts === 0) {
    return {
      grounded: false,
      contacts: 0,
      normal: { x: 0, y: 1, z: 0 },
      targetPitch: 0,
      targetRoll: 0
    };
  }

  const invLen = 1 / Math.hypot(nxSum, nySum, nzSum);
  const nx = nxSum * invLen;
  const ny = nySum * invLen;
  const nz = nzSum * invLen;

  // Project averaged surface normal into vehicle-local forward (+Z) and side (+X) axes
  const fwdNormal = nx * sinY + nz * cosY;
  const sideNormal = nx * cosY - nz * sinY;
  const normalPitch = Math.atan2(fwdNormal, ny);
  const normalRoll = Math.atan2(-sideNormal, ny);

  // Combine with direct 4-wheel height plane so hill crests & ramp transitions tilt smoothly
  let geomPitch = normalPitch;
  if (ys[0] !== null && ys[1] !== null && ys[2] !== null && ys[3] !== null) {
    const frontY = (ys[0] + ys[1]) * 0.5;
    const rearY = (ys[2] + ys[3]) * 0.5;
    geomPitch = -Math.atan2(frontY - rearY, Math.max(0.4, wz * 2));
  }

  let geomRoll = normalRoll;
  if (ys[0] !== null && ys[1] !== null && ys[2] !== null && ys[3] !== null) {
    const posXY = (ys[1] + ys[3]) * 0.5;
    const negXY = (ys[0] + ys[2]) * 0.5;
    geomRoll = Math.atan2(posXY - negXY, Math.max(0.3, wx * 2));
  }

  const maxTilt = 0.96; // ~55 deg visual clamp
  const targetPitch = Math.max(-maxTilt, Math.min(maxTilt, normalPitch * 0.45 + geomPitch * 0.55));
  const targetRoll = Math.max(-maxTilt, Math.min(maxTilt, normalRoll * 0.45 + geomRoll * 0.55));

  return {
    grounded: contacts >= (v.isMotorcycle ? 1 : 2),
    contacts,
    normal: { x: nx, y: ny, z: nz },
    targetPitch,
    targetRoll
  };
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

  const dead = Boolean((w && w.floodLatch) || v.destroyed);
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

let _wetStamp = 0, _wetCache = 0;
const _dynInp = { throttle: 0, brake: 0, handbrake: 0, steer: 0, gear: 2, capsMph: null, speedScale: 1, engineOn: true, driveEnabled: true, powerMul: 1, brakeMul: 1, steerMul: 1, gripMul: 1, absOn: true };
const _dynEnv = { grounded: true, mu: 1, fwdSlope: 0, sideSlope: 0, slopeCos: 1, inWater: false, rollRes: 1 };

export function stepVehicleDriving(dt, elapsed) {
  // Ensure physics body exists for the driven vehicle
  if (gameState.inCar) {
    const v = vehicles[gameState.activeCarIndex];
    if (v) {
      const body = ensureVehicleBody(v);
      if (!body) return; // Physics not ready yet
      // Handle multiplayer ownership: switch to kinematic if remotely owned
      const mpActive = hooks.mpActive && hooks.mpActive();
      const isRemote = mpActive && (hooks.mpCarOwner && hooks.mpCarOwner(gameState.activeCarIndex) !== (hooks.mpLocalId && hooks.mpLocalId()));
      const isSinking = Boolean(v.water && v.water.active);
      const shouldOwn = !isRemote && !isSinking;
      if (shouldOwn !== v._physOwned) {
        v._phys.setKinematic(!shouldOwn);
        v._phys.streamColliders = shouldOwn;
        v._physOwned = shouldOwn;
      }
    }
  }

  // Still run vehicle-vehicle collision for non-driven vehicles
  resolveVehicleCollisions(dt);

  if (!gameState.inCar) return;
  const v = vehicles[gameState.activeCarIndex];
  if (!v) return;

  if (gameState.isPassenger || v.localSeat > 0) {
    stepPassengerRiding(v, dt, elapsed);
    return;
  }

  const body = v._phys;
  if (!body) return;

  const water = updateVehicleWater(v, dt);
  const engineDead = water.floodLatch || v.destroyed || (v.fuel ?? v.maxFuel) <= 0;
  const roofDown = v.isMotorcycle ? 0 : roofDownFactor(v);
  let roofContact = roofDown > ROOF_DOWN_FACTOR;
  const driveEnabled = !water.active && !roofDown && !v.destroyed;

  const animLock = Boolean(v.entryAnim);
  const throttleInput = (animLock || engineDead || water.active) ? 0 : (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0);
  const brakeInput = animLock ? 1 : (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
  const steerInput = animLock ? 0 : ((keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0) - (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0));
  const handbrake = animLock ? 0 : (keys['Space'] ? 1 : 0);

  // Fuel burn (generous tank; the engine dies at empty).
  if (!engineDead && !water.active) {
    const burn = (0.006 + (throttleInput ? 0.05 : 0) + Math.abs(v.speed) * 0.0009) * dt;
    v.fuel = Math.max(0, (v.fuel ?? v.maxFuel) - burn);
  }
  v._lowFuel = (v.fuel ?? v.maxFuel) > 0
    && ((v.fuel ?? v.maxFuel) / (v.maxFuel || 1)) <= FUEL_LOW_RATIO;

  // Driving away with the pump still connected & unpaid triggers the theft flag.
  if (fuelPump.connectedUid === v.uid && Math.abs(v.speed) > 1.2) {
    flagFuelTheft();
    fuelPump.connectedUid = null;
    fuelPump.held = false;
    fuelPump.stationPump = null;
  }

  const accelMul = tune('accelMultiplier') * (v.isBus ? 0.55 : 1);
  const brakeMul = tune('brakeMultiplier') * (v.isBus ? 0.74 : 1);
  const steerMul = tune('steerMultiplier') * (v.isBus ? 0.66 : 1);
  const gripMulData = tune('gripMultiplier');

  const gIdx = v.gearIndex;
  const gearCapMps = getGearCaps(v)[gIdx] / 2.237 * (v.isTank ? 0.48 : 1);
  const gearRatio = GEAR_RATIO_MULT[gIdx];
  const prevSpeed = v.speed;

  if (v.flameTimer > 0 && !water.active && !v.destroyed) {
    v.flameTimer -= dt;
    const flOn = v.flameTimer > 0 && Math.sin(elapsed * 65) > -0.35;
    if (v.flameL) v.flameL.visible = flOn;
    if (v.flameR) v.flameR.visible = flOn;
    if (flOn) {
      const s = 0.8 + Math.random() * 0.65;
      if (v.flameL) v.flameL.scale.set(1, 1, s);
      if (v.flameR) v.flameR.scale.set(1, 1, s);
    }
  } else {
    v.flameTimer = water.active ? 0 : v.flameTimer;
    if (v.flameL) v.flameL.visible = false;
    if (v.flameR) v.flameR.visible = false;
  }

  let onLimiter = false;
  // REALISM UPDATE: the tyre/engine model in vehicleDynamics.js owns grounded driving. The legacy
  // arcade model below is kept only for the in-water and upside-down states.
  const dynMode = !water.active && !roofDown;
  if (dynMode) {
    // decompose with the body's true (non-interpolated) heading so slip angles are exact
    v.yaw = quatToYaw(body.body.rotation());
  }
  if (!dynMode) {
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
  } // end legacy (non-dynamics) engine block

  // Probe ground under all 4 wheels before applying slope gravity & traction
  const groundInfo = water.active
    ? { grounded: false, contacts: 0, normal: { x: 0, y: 1, z: 0 }, targetPitch: 0, targetRoll: 0 }
    : sampleVehicleGround(v, body.collider);
  const grounded = groundInfo.grounded;
  const wasGrounded = v._wasGrounded !== false;

  if (!dynMode) {
    const targetSteer = steerInput * (v.isBus ? 0.40 : v.isSupercar ? 0.54 : v.isMotorcycle ? 0.62 : 0.46) * steerMul;
    v.steerAngle += (targetSteer - v.steerAngle) * Math.min(1, dt * (v.isBus ? 7.5 : v.isMotorcycle ? 14 : 11));
  }
  const headX = Math.sin(v.yaw);
  const headZ = Math.cos(v.yaw);
  const sideX = Math.cos(v.yaw);
  const sideZ = -Math.sin(v.yaw);

  // Smooth ground normal across terrain triangle seams to prevent high-frequency jitter
  const rawNormal = groundInfo.normal;
  if (!v._smoothNormal) {
    v._smoothNormal = { x: rawNormal.x, y: rawNormal.y, z: rawNormal.z };
  } else {
    const nBlend = Math.min(1, dt * (grounded ? 12 : 5));
    v._smoothNormal.x += (rawNormal.x - v._smoothNormal.x) * nBlend;
    v._smoothNormal.y += (rawNormal.y - v._smoothNormal.y) * nBlend;
    v._smoothNormal.z += (rawNormal.z - v._smoothNormal.z) * nBlend;
    const nLen = Math.hypot(v._smoothNormal.x, v._smoothNormal.y, v._smoothNormal.z) || 1;
    v._smoothNormal.x /= nLen;
    v._smoothNormal.y /= nLen;
    v._smoothNormal.z /= nLen;
  }

  // Decompose velocity into vehicle-local forward and lateral components so momentum drifts naturally
  const gNormal = v._smoothNormal;
  const slopeCos = Math.max(0.25, Math.min(1, gNormal.y));
  const fwdSlope = gNormal.x * headX + gNormal.z * headZ;   // < 0 uphill, > 0 downhill
  const sideSlope = gNormal.x * sideX + gNormal.z * sideZ;  // lateral tilt
  const GRAVITY_ACCEL = 24.0;

  let vForward = v.velX * headX + v.velZ * headZ;
  let vLateral = v.velX * sideX + v.velZ * sideZ;
  const engineDelta = v.speed - prevSpeed;
  let dyn = null;

  if (water.active) {
    const drag = WATER_DRAG * (water.awash ? 0.65 : 1.1);
    const k = Math.max(0, 1 - drag * dt);
    vForward = (vForward + engineDelta) * k;
    vLateral *= k;
    v.speed = vForward;
    v.rpm = Math.max(0, v.rpm - 5200 * dt);
  } else if (roofDown) {
    vForward *= Math.max(0, 1 - 2.0 * dt);
    vLateral *= Math.max(0, 1 - 2.0 * dt);
    v.speed = vForward;
  } else if (dynMode) {
    const spec = getSpec(v, { halfZ: wheelHalfZ(v), halfX: wheelHalfX(v), wheelR: wheelRadius(v) * (v.carScale || 1) });
    const dd = getDynState(v);
    if (!dd.init) {
      dd.init = true;
      dd.wF = dd.wR = vForward / spec.R;
      dd.lastSpeedOut = vForward;
      dd.r = 0;
    }
    // ---- wall / world impacts: Rapier resolves contacts, we adopt the post-impact velocity -----
    const lvA = body.body.linvel();
    const avA = body.body.angvel();
    const cmd = v._cmd;
    if (cmd && body.body.bodyType() === 0) {
      const dvx = lvA.x - cmd.x, dvz = lvA.z - cmd.z;
      const dmag = Math.hypot(dvx, dvz);
      const opposingMotion = (dvx * cmd.x + dvz * cmd.z) < 0;
      if (dmag > 3.2 && opposingMotion) {
        v.velX = lvA.x; v.velZ = lvA.z;
        vForward = v.velX * headX + v.velZ * headZ;
        vLateral = v.velX * sideX + v.velZ * sideZ;
        dd.wF = dd.wR = vForward / spec.R;
        if (Math.abs(avA.y - cmd.r) > 0.4) dd.r = avA.y;
        const nowMs = performance.now();
        if (nowMs - (v._wallHitT || 0) > 280) {
          v._wallHitT = nowMs;
          const nx = dvx / dmag, nz = dvz / dmag;
          sfx.hit();
          spawnParticles(v.x - nx * 1.5, v.y + 0.6, v.z - nz * 1.5, 0xfbbf24, Math.min(16, 4 + Math.floor(dmag * 1.2)), 4.5);
          damageVehicle(v, Math.max(2, (dmag - 2.4) * 2.4), new THREE.Vector3(v.x - nx * 1.5, v.y + 0.6, v.z - nz * 1.5), new THREE.Vector3(nx, 0, nz));
          if (dmag > 9 && hooks.applyPlayerDamage) hooks.applyPlayerDamage(Math.min(30, (dmag - 9) * 1.8), 'VEHICLE COLLISION');
        }
      }
    }
    // ---- surface + weather grip ----------------------------------------------------------------
    const nowW = performance.now();
    if (nowW - _wetStamp > 500) { _wetStamp = nowW; try { _wetCache = getWeatherState().wetness || 0; } catch (_) { _wetCache = 0; } }
    const rawG = surfaceGrip(v.x, v.z);
    const normG = rawG <= 2.0 ? rawG : rawG / 14;
    let muSurf = Math.max(0.25, Math.min(1.15, Math.pow(Math.max(0, normG), 1.05)));
    muSurf *= 1 - (normG >= 0.85 ? 0.22 : 0.10) * _wetCache;
    const rollRes = 1 + Math.max(0, 1 - normG) * 1.4;
    _dynInp.throttle = throttleInput;
    _dynInp.brake = brakeInput;
    _dynInp.handbrake = handbrake;
    _dynInp.steer = steerInput;
    _dynInp.gear = gIdx;
    _dynInp.capsMph = getGearCaps(v);
    _dynInp.speedScale = v.isTank ? 0.48 : 1;
    _dynInp.engineOn = !engineDead && !water.active;
    _dynInp.driveEnabled = driveEnabled;
    _dynInp.powerMul = accelMul;
    _dynInp.brakeMul = brakeMul;
    _dynInp.steerMul = steerMul;
    _dynInp.gripMul = gripMulData * (1 - Math.min(0.72, (v.poppedTires?.size || 0) * 0.24));
    _dynInp.absOn = true;
    _dynEnv.grounded = grounded;
    _dynEnv.mu = muSurf;
    _dynEnv.fwdSlope = fwdSlope;
    _dynEnv.sideSlope = sideSlope;
    _dynEnv.slopeCos = slopeCos;
    _dynEnv.inWater = false;
    _dynEnv.rollRes = rollRes;
    dyn = stepDynamics(v, spec, _dynInp, _dynEnv, vForward, vLateral, dt);
    vForward = dyn.vx;
    vLateral = dyn.vy;
    v.speed = dyn.vx;
    v.rpm = dyn.rpm;
    onLimiter = dyn.onLimiter;
    v.steerAngle = dyn.steerAngle;
  } else if (grounded) {
    vForward += engineDelta;

    // Longitudinal gravity along slope (slows climbs, pulls back on hills, accelerates descents)
    const slopeLongAccel = GRAVITY_ACCEL * fwdSlope;
    const holdingBrakes = (brakeInput > 0 || handbrake > 0) && Math.abs(vForward) < 1.2 && Math.abs(fwdSlope) < 0.34;
    const idleParkHold = !throttleInput && Math.abs(vForward) < 0.35 && Math.abs(fwdSlope) < 0.14;
    if (!holdingBrakes && !idleParkHold) {
      vForward += slopeLongAccel * dt;
    }

    // Lateral gravity pull on steep side-slopes
    const sidePull = GRAVITY_ACCEL * sideSlope * (handbrake ? 0.90 : (1.05 - slopeCos * 0.70));
    vLateral += sidePull * dt;
    v.speed = vForward;
  } else {
    // Airborne: preserve ballistic momentum without mid-air wheel thrust
    const airDrag = Math.max(0, 1 - 0.10 * dt);
    vForward *= airDrag;
    vLateral *= airDrag;
    v.speed = vForward;
    if (throttleInput && driveEnabled && gIdx >= 2) {
      v.rpm = Math.min(8000, v.rpm + 4800 * dt);
    }
  }

  // Progressive tire lateral friction: responsive at low slip, breaks traction smoothly into drifts
  const horizSpd = Math.hypot(vForward, vLateral);
  const slipRatio = horizSpd > 1.5 ? Math.abs(vLateral) / horizSpd : 0;
  const isTipping = Math.abs(wrapPi(v.roll || 0)) > ROLL_TIP_START;
  const baseLatGrip = water.active ? 0.45
    : !grounded ? 0.08
    : isTipping ? 0.75
    : handbrake ? (v.isSupercar ? 0.95 : 1.25)
    : (v.isBus ? 3.5 : v.isSupercar ? 4.8 : v.isMotorcycle ? 5.2 : 4.1);

  const slipFalloff = (!handbrake && grounded) ? (1 / (1 + slipRatio * 2.5)) : 1.0;
  const rawGrip = water.active ? 0.22 : surfaceGrip(v.x, v.z);
  const normGrip = rawGrip <= 2.0 ? rawGrip : rawGrip / 14;
  const slopeTraction = grounded ? Math.pow(slopeCos, 0.7) : 0.1;
  const tireGrip = 1 - Math.min(0.72, (v.poppedTires?.size || 0) * 0.24);
  const gripMul = Math.min(1, normGrip + 0.14) * gripMulData * tireGrip * slopeTraction;

  const latDecay = Math.exp(-baseLatGrip * slipFalloff * gripMul * dt);
  const nextLateral = dynMode ? vLateral : vLateral * latDecay;
  const scrubbedLateral = Math.abs(vLateral - nextLateral);

  // Sliding sideways scrubs a natural fraction of forward momentum
  if (grounded && !water.active && scrubbedLateral > 0.001) {
    const scrubDrag = Math.min(Math.abs(vForward), scrubbedLateral * 0.22);
    vForward -= Math.sign(vForward || 1) * scrubDrag;
    v.speed = vForward;
  }
  vLateral = nextLateral;

  // Motorcycle lean into turns (single-track vehicle dynamics)
  if (v.isMotorcycle && !water.active) {
    // lean follows the real lateral acceleration (tan(lean) = a_y / g), into the corner
    const leanTarget = dyn
      ? Math.max(-0.85, Math.min(0.85, -Math.atan2(dyn.ay, G_TIRE) * 0.9))
      : v.steerAngle * Math.min(1, Math.abs(v.speed) / 12) * 0.55;
    v.roll += (leanTarget - v.roll) * Math.min(1, dt * (dyn ? 6 : 8));
    if (Math.abs(v.speed) < 1.5) {
      v.roll *= Math.max(0, 1 - dt * 3);
    }
  }

  const slipSpeed = Math.abs(vLateral);
  const isSkidding = grounded && !water.active && !roofDown && !v.destroyed && (dyn
    ? (horizSpd > 3.5 && (dyn.skid > 0.12 || (dyn.lockedR && Math.abs(v.speed) > 4.0)))
    : (
      (handbrake && Math.abs(v.speed) > 4.0)
      || (slipSpeed > 2.4 && horizSpd > 5.5)
      || (brakeInput && Math.abs(v.speed) > 12)
    ));
  if (isSkidding) {
    sfx.skid(dt);
    const rWheelX = v.x - headX * wheelHalfZ(v) * 0.75;
    const rWheelZ = v.z - headZ * wheelHalfZ(v) * 0.75;
    spawnParticles(rWheelX, v.y + 0.14, rWheelZ, handbrake && v.isSupercar ? 0xf8fafc : 0xcbd5e1, 1, 1.8);

    // Lay fading drift marks at both rear tires (throttled so the pool isn't flooded).
    v._driftMarkT = (v._driftMarkT || 0) - dt;
    if (v._driftMarkT <= 0) {
      v._driftMarkT = 0.045;
      const halfTrack = wheelHalfX(v) * 0.92;
      const markY = v.y + 0.02;
      spawnDriftMark(rWheelX + sideX * halfTrack, markY, rWheelZ + sideZ * halfTrack, v.yaw);
      spawnDriftMark(rWheelX - sideX * halfTrack, markY, rWheelZ - sideZ * halfTrack, v.yaw);
    }
  }

  // --- Rapier body control ---
  const linvel = body.body.linvel();
  const currentVy = linvel.y;

  // Capture position before physics step for world strike sweep
  const fromX = v.x;
  const fromZ = v.z;

  // Steering yaw rate with smooth drift oversteer & counter-steer stability
  const speedFactor = Math.min(1, horizSpd / (v.isBus ? 6.0 : v.isMotorcycle ? 5.0 : 4.2));
  const dirSign = vForward >= -0.2 ? 1 : -1;
  const isDrifting = grounded && (handbrake || slipRatio > 0.22);
  const driftYawMult = isDrifting ? (v.isSupercar ? 1.38 : v.isMotorcycle ? 1.32 : 1.24) : 1.0;
  const airSteerMult = grounded ? 1.0 : 0.14;
  const yawRate = (water.active ? 0.35 : 1.0) * (v.isBus ? 1.55 : v.isMotorcycle ? 3.10 : 2.35);
  const steerYawRate = v.steerAngle * yawRate * speedFactor * dirSign * driftYawMult * airSteerMult;

  // Rotate velocity smoothly with yaw so drifting carries momentum cleanly, then rebuild world vel
  const yawStep = dyn ? dyn.yawStep : (steerYawRate + (v.yawVel || 0)) * dt;
  const vHeadingX = Math.sin(v.yaw + yawStep);
  const vHeadingZ = Math.cos(v.yaw + yawStep);
  const vSideX = Math.cos(v.yaw + yawStep);
  const vSideZ = -Math.sin(v.yaw + yawStep);
  v.velX = vHeadingX * vForward + vSideX * vLateral;
  v.velZ = vHeadingZ * vForward + vSideZ * vLateral;

  // Suppress terrain triangle-seam upward hops while grounded; keep full launch on steep ramps
  let targetVy = currentVy;
  if (!water.active && !roofDown) {
    if (grounded) {
      const slopeFollowVy = -(v.velX * gNormal.x + v.velZ * gNormal.z) / Math.max(0.55, gNormal.y);
      if (slopeFollowVy > 0 && targetVy < slopeFollowVy) {
        targetVy = slopeFollowVy;
      }
      const steepLaunchRamp = fwdSlope <= -0.38 && horizSpd > 10.0;
      if (!steepLaunchRamp) {
        const maxClimbVy = Math.max(0.35, slopeFollowVy + 0.45);
        if (targetVy > maxClimbVy) {
          targetVy = maxClimbVy;
        }
      }
      if (slopeFollowVy < -0.25 && targetVy > slopeFollowVy) {
        targetVy = Math.max(slopeFollowVy * 0.9, targetVy - 22.0 * dt);
      }
    } else if (targetVy > 13.5) {
      targetVy = 13.5;
    }
  }

  body.body.setLinvel({ x: v.velX, y: targetVy, z: v.velZ }, true);
  body.body.setAngvel({ x: 0, y: dyn ? dyn.r : steerYawRate + (v.yawVel || 0), z: 0 }, true);
  if (!v._cmd) v._cmd = { x: 0, z: 0, r: 0 };
  v._cmd.x = v.velX; v._cmd.z = v.velZ; v._cmd.r = dyn ? dyn.r : steerYawRate + (v.yawVel || 0);

  // Integrate yaw using the same steerYawRate for consistency
  v.yaw += yawStep;
  v.yawVel = (v.yawVel || 0) * Math.max(0, 1 - 6.5 * dt);

  // If kinematic (remote), drive with next kinematic transform
  if (body.body.bodyType() === 2) { // KinematicPositionBased
    body.body.setNextKinematicTranslation({ x: v.x + v.velX * dt, y: v.y + currentVy * dt, z: v.z + v.velZ * dt }, true);
    body.body.setNextKinematicRotation(yawToQuat(v.yaw), true);
  }

  // Sync position and rotation from interpolated physics pose
  const pose = body.getInterpolatedPose ? body.getInterpolatedPose() : null;
  const pos = pose || body.body.translation();
  const halfExtents = computeVehicleHalfExtents(v);
  v.x = pos.x;
  v.y = pos.y - halfExtents.y; // body origin is at center, v.y is wheel level
  v.z = pos.z;
  v.yaw = pose ? pose.yaw : quatToYaw(body.body.rotation());

  // True anti-tunneling floor check using center terrain height (never uphill disk max)
  if (!water.active) {
    const centerTerrainY = terrainH(v.x, v.z);
    if (Number.isFinite(centerTerrainY) && centerTerrainY > -90 && v.y < centerTerrainY - 0.28) {
      v.y = centerTerrainY + 0.02;
      const safeVy = Math.max(0, body.body.linvel().y);
      body.body.setTranslation({ x: v.x, y: v.y + halfExtents.y, z: v.z }, true);
      body.body.setLinvel({ x: v.velX, y: safeVy, z: v.velZ }, true);
    }
  }

  // Full 4-wheel slope pitch & roll alignment (plus natural airborne pitch arc)
  if (!water.active && !roofDown) {
    if (grounded) {
      const tiltBlend = Math.min(1, dt * 11);
      v.pitch += (groundInfo.targetPitch - v.pitch) * tiltBlend;
      if (!v.isMotorcycle) {
        v.roll += (groundInfo.targetRoll - v.roll) * tiltBlend;
      }
      if (!wasGrounded && v.sus && currentVy < -3.0) {
        v.sus.hv -= Math.min(14, Math.abs(currentVy) * 1.4);
      }
    } else {
      const airPitchTarget = Math.max(-0.35, Math.min(0.45, -currentVy * 0.022));
      v.pitch += (airPitchTarget - v.pitch) * Math.min(1, dt * 2.4);
      if (!v.isMotorcycle) {
        v.roll += (0 - v.roll) * Math.min(1, dt * 2.0);
      }
    }
  }
  v._wasGrounded = grounded;

  // Water sinking handled by physics body gravity + buoyancy (simplified)
  if (water.active) {
    stepVehicleSinking(v, dt, water);
    v.pitchSway = (v.pitchSway || 0) * Math.max(0, 1 - dt * 4);
    v.rollSway = (v.rollSway || 0) * Math.max(0, 1 - dt * 4);
    if (water.deep && hooks.applyPlayerDamage) {
      hooks.applyPlayerDamage(WATER_DPS * dt, 'DROWNING');
    }
  } else {
    // Suspension sway (visual only, physics handles actual ground contact)
    const accelDelta = (v.speed - prevSpeed) / Math.max(0.008, dt);
    const targetPitchSway = dyn
      ? Math.max(-0.075, Math.min(0.075, -dyn.ax * 0.0046))
      : Math.max(-0.06, Math.min(0.06, -accelDelta * 0.0022));
    const targetRollSway = dyn
      ? (v.isMotorcycle ? 0 : Math.max(-0.10, Math.min(0.10, dyn.ay * 0.0046)))
      : Math.max(-0.08, Math.min(0.08, v.steerAngle * (v.speed / 28) * 0.14));
    v.pitchSway = (v.pitchSway || 0) + (targetPitchSway - (v.pitchSway || 0)) * Math.min(1, dt * 5.5);
    v.rollSway = (v.rollSway || 0) + (targetRollSway - (v.rollSway || 0)) * Math.min(1, dt * 5.5);

    // Roof contact / rollover logic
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

      if (handbrake && throttleInput && Math.abs(v.speed) < ROOF_RIGHT_SPEED && !v.destroyed) {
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
    }

    if (roofContact) {
      const scrapeSpeed = Math.hypot(v.velX, v.velZ);
      if (!v._roofWasDown) {
        v._roofWasDown = true;
        if (scrapeSpeed > 5) {
          sfx.hit();
          const roofContactPt = new THREE.Vector3(v.x, v.y - bodySupportOffset(v) + 0.15, v.z);
          spawnParticles(roofContactPt.x, roofContactPt.y, roofContactPt.z, 0xfbbf24, 10, 5.0);
          damageVehicle(v, (scrapeSpeed - 4) * 2.5, roofContactPt, new THREE.Vector3(0, -1, 0));
          if (hooks.applyPlayerDamage) {
            hooks.applyPlayerDamage(Math.min(28, (scrapeSpeed - 6) * 1.8), 'ROLLOVER');
          }
        }
        if (!v.destroyed) {
          pushFeed('VEHICLE ROLLED — HOLD [SPACE] + [W] TO RIGHT IT', 'border-l-rose-500');
        }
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

  // World collision damage from Rapier contacts (handled via event queue in physics step)
  // We keep the existing wall-strike damage for lamps/NPCs/players
  resolveWorldStrikes(v, fromX, fromZ, Math.abs(prevSpeed));

  // Update Three.js transforms
  v.root.position.set(v.x, v.y, v.z);
  v.root.rotation.order = 'YXZ';
  v.root.rotation.y = v.yaw;
  v.root.rotation.x = v.pitch;
  v.root.rotation.z = v.roll;
  v.chassis.rotation.x = v.pitchSway;
  v.chassis.rotation.z = v.rollSway;
  if (v.wheelPivots && v.wheelPivots[0]) v.wheelPivots[0].rotation.y = v.steerAngle;
  if (v.wheelPivots && v.wheelPivots[1]) v.wheelPivots[1].rotation.y = v.steerAngle;
  if (dyn) {
    // per-axle wheel speed: wheelspin under power, locked rear wheels on the handbrake, ABS flutter
    const rotF = dyn.wF * dt, rotR = dyn.wR * dt;
    const sp = v.wheelSpinners;
    for (let wi = 0; wi < sp.length; wi++) sp[wi].rotation.x += (wi < (v.isMotorcycle ? 1 : 2)) ? rotF : rotR;
  } else {
    const wheelRot = water.active ? 0 : (v.speed * dt) / (wheelRadius(v) * (v.carScale || 1));
    v.wheelSpinners.forEach((ws) => { ws.rotation.x += wheelRot; });
  }

  if (dyn && onLimiter) v.rpm = RPM_LIMIT - 100 + Math.sin(elapsed * 55) * 240;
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
    if (!v.isMotorcycle) v.steeringPivot.rotation.z = dyn ? -dyn.steerCmd * 0.80 : -v.steerAngle * 1.7;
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

function stepVehicleFire(v, dt, t) {
  if (!v.onFire || v.destroyed) return;

  v.fireTimer -= dt;
  if (v.fireGroup) {
    v.fireGroup.visible = true;
    v.chassis.updateMatrixWorld(true);
    _defCamLocal.copy(camera.position).applyMatrix4(_defChassisInv.copy(v.chassis.matrixWorld).invert());

    for (let i = 0; i < v.firePlanes.length; i++) {
      const fp = v.firePlanes[i];
      const pulse = 0.88 + 0.34 * Math.sin(t * 23 + i * 2.17);
      const sway = Math.sin(t * 17 + i * 1.4) * 0.09;
      fp.scale.set(
        fp.userData.baseScaleX * (0.92 + 0.18 * Math.cos(t * 19 + i)),
        fp.userData.baseScaleY * pulse,
        fp.userData.baseScaleX
      );
      fp.rotation.z = sway;
      if (fp.userData.billboard) {
        fp.rotation.y = Math.atan2(_defCamLocal.x - fp.position.x, _defCamLocal.z - fp.position.z);
      }
    }
  }

  // Rising black smoke & orange embers
  if (Math.random() < dt * 22) {
    const hl = bodyHalfLength(v);
    const engineOffset = v.isBus ? -hl * 0.78 : hl * 0.56;
    const fx = v.x + Math.sin(v.yaw) * engineOffset + (Math.random() - 0.5) * 0.7;
    const fz = v.z + Math.cos(v.yaw) * engineOffset + (Math.random() - 0.5) * 0.7;
    spawnParticles(fx, v.y + roofHeight(v) * 0.85, fz, Math.random() < 0.72 ? 0x1f2937 : 0xf97316, 1, 2.8);
  }

  if (v.fireTimer <= 0) {
    explodeVehicle(v);
  }
}

let _lodSharedAssets = null;
function getLodSharedAssets() {
  if (_lodSharedAssets) return _lodSharedAssets;
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const wheelGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  _lodSharedAssets = {
    boxGeo,
    wheelGeo,
    tireMat: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9, metalness: 0.1 }),
    glassMat: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.18, metalness: 0.78 }),
    trimMat: new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.7, metalness: 0.45 }),
    headlightMat: new THREE.MeshBasicMaterial({ color: 0xfef9c3 }),
    taillightMat: new THREE.MeshBasicMaterial({ color: 0xdc2626 })
  };
  return _lodSharedAssets;
}

function ensureVehicleLodCache(v) {
  if (v._lodFull) return;
  const full = [];
  if (v.chassis) full.push(v.chassis);
  if (Array.isArray(v.wheelPivots)) for (const w of v.wheelPivots) full.push(w);
  v._lodFull = full;
  v._lodProxy = null;
  v._lodShadow = null;
  v._lodUsingProxy = false;
}

function buildVehicleProxy(v) {
  const c = v._lodProxyCfg || {};
  const bodyHex = c.bodyHex ?? 0x3b82f6;
  const accentHex = c.accentHex ?? 0x1e293b;
  const paint = paintMaterialSet(bodyHex, accentHex, paintVariantKey(v));
  const { boxGeo, wheelGeo, tireMat, glassMat, trimMat, headlightMat, taillightMat } = getLodSharedAssets();

  const proxy = new THREE.Group();
  const addBox = (mat, w, h, l, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(boxGeo, mat);
    m.scale.set(w, h, l);
    m.position.set(x, y, z);
    if (rx) m.rotation.x = rx;
    m.castShadow = false;
    m.receiveShadow = false;
    proxy.add(m);
    return m;
  };
  const addWheel = (x, y, z, r, width) => {
    const m = new THREE.Mesh(wheelGeo, tireMat);
    m.scale.set(r, width, r);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = false;
    proxy.add(m);
    return m;
  };

  const s = v.carScale || DEFAULT_SCALE;
  const hw = bodyHalfWidth(v);
  const hl = bodyHalfLength(v);
  const ht = roofHeight(v);
  const wx = wheelHalfX(v);
  const wz = wheelHalfZ(v);
  const wr = wheelRadius(v);

  if (v.isSemiTruck) {
    // 6 wheels (front steer + tandem rear drive axles)
    const tireW = 0.34 * s;
    for (const sx of [-1, 1]) {
      addWheel(sx * wx, wr, wz, wr, tireW);
      addWheel(sx * wx, wr, -wz * 0.68, wr, tireW * 1.35);
      addWheel(sx * wx, wr, -wz * 1.05, wr, tireW * 1.35);
    }
    // Chassis frame + fifth-wheel hitch plate
    addBox(trimMat, hw * 1.45, wr * 0.65, hl * 1.92, 0, wr * 0.95, -hl * 0.02);
    addBox(trimMat, hw * 1.25, 0.16 * s, hl * 0.36, 0, wr * 1.38, -hl * 0.56);
    // Tall front tractor cab + wraparound glass + grille
    const cabL = hl * 0.78;
    const cabZ = hl * 0.44;
    const cabBaseY = wr * 1.25;
    const cabH = ht - cabBaseY;
    addBox(paint.body, hw * 1.94, cabH * 0.54, cabL, 0, cabBaseY + cabH * 0.27, cabZ);
    addBox(glassMat, hw * 1.84, cabH * 0.32, cabL * 0.92, 0, cabBaseY + cabH * 0.68, cabZ + cabL * 0.02);
    addBox(paint.body, hw * 1.90, cabH * 0.16, cabL * 0.96, 0, cabBaseY + cabH * 0.92, cabZ);
    addBox(paint.accent, hw * 1.20, cabH * 0.38, 0.12 * s, 0, cabBaseY + cabH * 0.24, cabZ + cabL * 0.51);
    addBox(headlightMat, hw * 1.65, 0.16 * s, 0.08 * s, 0, cabBaseY + 0.16 * s, cabZ + cabL * 0.51);
    addBox(taillightMat, hw * 1.35, 0.14 * s, 0.08 * s, 0, wr * 0.95, -hl * 0.98);
  } else if (v.isTrailer) {
    // Tandem rear axles + landing gear + undercarriage + cargo container with accent stripe
    const tireW = 0.36 * s;
    for (const sx of [-1, 1]) {
      addWheel(sx * wx, wr, -wz * 0.72, wr, tireW * 1.35);
      addWheel(sx * wx, wr, -wz * 0.96, wr, tireW * 1.35);
      addBox(trimMat, 0.16 * s, wr * 1.4, 0.18 * s, sx * hw * 0.72, wr * 0.75, hl * 0.52);
    }
    const bedY = wr * 1.52;
    const boxH = Math.max(1.2, ht - bedY);
    addBox(trimMat, hw * 1.72, wr * 0.55, hl * 1.94, 0, bedY - wr * 0.25, 0);
    addBox(paint.body, hw * 1.96, boxH, hl * 1.98, 0, bedY + boxH * 0.5, 0);
    addBox(paint.accent, hw * 2.00, boxH * 0.14, hl * 1.99, 0, bedY + boxH * 0.22, 0);
    addBox(taillightMat, hw * 1.65, 0.16 * s, 0.08 * s, 0, bedY + 0.12 * s, -hl * 0.99);
  } else if (v.isBus) {
    const tireW = 0.32 * s;
    for (const sx of [-1, 1]) {
      addWheel(sx * wx, wr, wz * 1.05, wr, tireW);
      addWheel(sx * wx, wr, -wz * 1.02, wr, tireW);
    }
    const base = wr * 0.72;
    const bodyH = ht - base;
    addBox(paint.body, hw * 1.96, bodyH * 0.44, hl * 1.98, 0, base + bodyH * 0.22, 0);
    addBox(glassMat, hw * 1.90, bodyH * 0.38, hl * 1.94, 0, base + bodyH * 0.62, 0);
    addBox(paint.body, hw * 1.94, bodyH * 0.18, hl * 1.98, 0, base + bodyH * 0.91, 0);
    addBox(headlightMat, hw * 1.62, 0.18 * s, 0.08 * s, 0, base + 0.24 * s, hl * 0.99);
    addBox(taillightMat, hw * 1.62, 0.18 * s, 0.08 * s, 0, base + 0.28 * s, -hl * 0.99);
  } else if (v.isTank) {
    addBox(trimMat, hw * 0.46, wr * 1.45, hl * 1.95, -hw * 0.78, wr * 0.75, 0);
    addBox(trimMat, hw * 0.46, wr * 1.45, hl * 1.95, hw * 0.78, wr * 0.75, 0);
    addBox(paint.body, hw * 1.78, ht * 0.44, hl * 1.88, 0, wr * 1.15, 0);
    addBox(paint.accent, hw * 1.12, ht * 0.34, hl * 0.86, 0, wr * 1.15 + ht * 0.38, -hl * 0.08);
    addBox(paint.accent, 0.18 * s, 0.18 * s, hl * 1.15, 0, wr * 1.15 + ht * 0.38, hl * 0.85);
  } else if (v.isMotorcycle) {
    addWheel(0, wr, wz * 0.92, wr, 0.16 * s);
    addWheel(0, wr, -wz * 0.92, wr, 0.18 * s);
    addBox(paint.body, hw * 0.75, ht * 0.42, hl * 1.25, 0, wr * 1.25, 0);
    addBox(trimMat, hw * 1.45, 0.10 * s, 0.12 * s, 0, ht * 0.92, hl * 0.36);
  } else {
    // Sports car / coupe / sedan: 4 wheels + sculpted lower body + dark glass cabin + lights
    const tireW = 0.27 * s;
    for (const sx of [-1, 1]) {
      addWheel(sx * wx, wr, wz, wr, tireW);
      addWheel(sx * wx, wr, -wz, wr, tireW);
    }
    const base = wr * 0.62;
    const beltH = (v.isSupercar ? 0.48 : 0.54) * ht;
    const cabinH = Math.max(0.32 * s, ht - base - beltH);
    const cabinL = hl * (v.isCoupe === false ? 1.14 : 0.94);
    const cabinZ = -hl * 0.13;

    // Lower body + subtle accent skirt
    addBox(paint.body, hw * 1.96, beltH, hl * 1.98, 0, base + beltH * 0.5, 0);
    addBox(paint.accent, hw * 1.99, beltH * 0.22, hl * 1.99, 0, base + beltH * 0.12, 0);
    // Tinted glass greenhouse + painted roof cap
    addBox(glassMat, hw * 1.66, cabinH * 0.84, cabinL, 0, base + beltH + cabinH * 0.40, cabinZ);
    addBox(paint.body, hw * 1.56, cabinH * 0.24, cabinL * 0.82, 0, base + beltH + cabinH * 0.88, cabinZ - cabinL * 0.04);
    if (v.isSupercar) {
      addBox(paint.accent, hw * 1.78, 0.08 * s, 0.24 * s, 0, base + beltH + 0.20 * s, -hl * 0.88);
    }
    // Headlights & taillights
    addBox(headlightMat, hw * 1.58, 0.14 * s, 0.08 * s, 0, base + beltH * 0.58, hl * 0.99);
    addBox(taillightMat, hw * 1.62, 0.14 * s, 0.08 * s, 0, base + beltH * 0.66, -hl * 0.99);
  }

  proxy.visible = false;
  v.root.add(proxy);
  v._lodProxy = proxy;
}

function setVehicleFullVisible(v, on) {
  for (const n of v._lodFull) n.visible = on;
}

function setVehicleShadows(v, on) {
  for (const n of v._lodFull) n.traverse((o) => { if (o.isMesh) o.castShadow = on; });
  v._lodShadow = on;
}

function updateVehicleLod(v, activeHere) {
  ensureVehicleLodCache(v);
  // Measure from the closer of camera or player so 3rd-person camera offset never downgrades nearby cars
  const camD2 = (v.x - camera.position.x) ** 2 + (v.y - camera.position.y) ** 2 + (v.z - camera.position.z) ** 2;
  const plyD2 = (v.x - player.x) ** 2 + (v.y - player.y) ** 2 + (v.z - player.z) ** 2;
  const d2 = Math.min(camD2, plyD2);

  const baseFullDist = Number.isFinite(v.lodFullDistance)
    ? Math.max(VEHICLE_LOD_FULL_DISTANCE, v.lodFullDistance)
    : VEHICLE_LOD_FULL_DISTANCE;
  const effectiveDist = v._lodUsingProxy ? baseFullDist : (baseFullDist + VEHICLE_LOD_HYSTERESIS);

  if (activeHere || v.entryAnim || d2 < effectiveDist * effectiveDist) {
    v._lodUsingProxy = false;
    setVehicleFullVisible(v, true);
    if (v._lodProxy) v._lodProxy.visible = false;
    if (v._lodShadow !== true) setVehicleShadows(v, true);
    return;
  }

  if (d2 >= VEHICLE_LOD_FAR2) {
    v._lodUsingProxy = true;
    setVehicleFullVisible(v, false);
    if (v._lodProxy) v._lodProxy.visible = false;
    return;
  }

  // Far band (155m - 520m): swap to recognizable multi-part silhouette and skip its shadow pass.
  v._lodUsingProxy = true;
  if (!v._lodProxy) buildVehicleProxy(v);
  setVehicleFullVisible(v, false);
  v._lodProxy.visible = true;
  if (v._lodShadow !== false) setVehicleShadows(v, false);
}

export function suspFrame(dt, t) {
  updateDriftMarks(dt);
  if (!gameState.inCar) {
    resolveVehicleCollisions(dt);
  }

  for (let vi = 0; vi < vehicles.length; vi++) {
    const v = vehicles[vi];
    const ch = v.chassis;
    if (!ch) continue;

    updateVehicleLod(v, gameState.inCar && gameState.activeCarIndex === vi);

    stepVehicleFire(v, dt, t);

    // Auto headlights at night
    const lightsOn = isNightTime(t);
    if (v.headlightL) v.headlightL.visible = lightsOn;
    if (v.headlightR) v.headlightR.visible = lightsOn;

    if (gameState.inCar && gameState.activeCarIndex === vi && !gameState.isPassenger && v._phys && v._phys.getInterpolatedPose && !(v.water && v.water.active)) {
      const pose = v._phys.getInterpolatedPose();
      const halfExtents = computeVehicleHalfExtents(v);
      v.x = pose.x;
      v.y = pose.y - halfExtents.y;
      v.z = pose.z;
      v.yaw = pose.yaw;
    }

    if (v.isMotorcycle) {
      ensureVehicleBody(v);
      const motoDriven = gameState.inCar && gameState.activeCarIndex === vi && !gameState.isPassenger;
      if (!motoDriven) {
        settleParkedCar(v, dt);
      }
      v.root.position.set(v.x, v.y, v.z);
      v.root.rotation.order = 'YXZ';
      v.root.rotation.y = v.yaw;
      v.root.rotation.x = v.pitch;
      v.root.rotation.z = v.roll;
      v.chassis.rotation.x = v.pitchSway || 0;
      v.chassis.rotation.z = v.rollSway || 0;
      if (v.wheelPivots && v.wheelPivots[0]) v.wheelPivots[0].rotation.y = v.steerAngle;
      if (v.wheelPivots && v.wheelPivots[1]) v.wheelPivots[1].rotation.y = v.steerAngle;
      if (!motoDriven) {
        const wheelRot = (v.speed * dt) / (v.wheelRadius * (v.carScale || 1));
        v.wheelSpinners.forEach((ws) => { ws.rotation.x += wheelRot; });
        if (v._dyn) resetDynState(v);
      }
      continue;
    }

    // Ensure physics body exists for all vehicles
    const body = ensureVehicleBody(v);
    const driven = gameState.inCar && gameState.activeCarIndex === vi && !gameState.isPassenger;
    const owner = hooks.mpCarOwner ? hooks.mpCarOwner(vi) : null;
    const remoteDriven = !!owner && owner !== (hooks.mpLocalId ? hooks.mpLocalId() : 'local');

    // Suspension state (used for visual spring/damper effects on all vehicles)
    const S = v.sus || (v.sus = { hy: 0, hv: 0, p: 0, pv: 0, r: 0, rv: 0, pa: 0, ps: v.speed || 0, lat: 0 });

    if (!driven && v._dyn) resetDynState(v);
    // Non-driven vehicles are driven by traffic/parked logic; keep Rapier body kinematic
    if (!driven && body) {
      if (v._physOwned || body.body.bodyType() !== 2) {
        body.setKinematic(true);
        body.streamColliders = false;
        v._physOwned = false;
      }
    }

    if (!v.isMotorcycle && v.doorLeftPivot && v.doorRightPivot) {
      if (v.doorAutoCloseTimer > 0) {
        v.doorAutoCloseTimer -= dt;
        if (v.doorAutoCloseTimer <= 0 && !v.destroyed) {
          v.doorTargetL = 0;
          v.doorTargetR = 0;
        }
      }
      if (!v.entryAnim && !v.destroyed && Math.abs(v.speed || 0) > 2.5) {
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
        // Sync physics body to sinking position - switch to kinematic for direct control
        if (body) {
          const halfExtents = computeVehicleHalfExtents(v);
          if (body.body.bodyType() !== 2) {
            body.setKinematic(true);
            v._physOwned = false;
          }
          body.body.setNextKinematicTranslation({ x: v.x, y: v.y + halfExtents.y, z: v.z }, true);
          body.body.setNextKinematicRotation(yawToQuat(v.yaw), true);
        }
        v.root.position.set(v.x, v.y, v.z);
        v.root.rotation.order = 'YXZ';
        v.root.rotation.y = v.yaw;
        v.root.rotation.x = v.pitch;
        v.root.rotation.z = v.roll;
        continue;
      }

      // Apply residual momentum & yaw spin to unpiloted/knocked vehicles via physics body
      if (body && (Math.hypot(v.velX || 0, v.velZ || 0) > 0.05 || Math.abs(v.yawVel || 0) > 0.01)) {
        const linvel = body.body.linvel();
        // Let physics handle momentum decay, just sync our velocity targets
        body.body.setLinvel({ x: v.velX, y: linvel.y, z: v.velZ }, true);
        body.body.setAngvel({ x: 0, y: v.yawVel || 0, z: 0 }, true);

        const damp = Math.max(0, 1 - 4.2 * dt);
        v.velX *= damp;
        v.velZ *= damp;
        v.speed *= damp;
        v.yawVel = (v.yawVel || 0) * Math.max(0, 1 - 5.5 * dt);
      }

      settleParkedCar(v, dt);
      v.pitch = v.pitch || 0;
      v.roll = v.roll || 0;

      // 4-wheel slope pitch/roll alignment for parked & unpiloted vehicles
      if (body) {
        const gInfo = sampleVehicleGround(v, body.collider);
        if (gInfo.grounded) {
          v.pitch += (gInfo.targetPitch - v.pitch) * Math.min(1, dt * 9);
          v.roll += (gInfo.targetRoll - v.roll) * Math.min(1, dt * 9);
        }
      }

      // Sync kinematic collider to non-driven vehicle transform
      if (body) {
        const halfExtents = computeVehicleHalfExtents(v);
        body.body.setNextKinematicTranslation({ x: v.x, y: v.y + halfExtents.y, z: v.z }, true);
        body.body.setNextKinematicRotation(yawToQuat(v.yaw), true);
      }

      v.root.position.set(v.x, v.y, v.z);
      v.root.rotation.order = 'YXZ';
      v.root.rotation.y = v.yaw;
      v.root.rotation.x = v.pitch;
      v.root.rotation.z = v.roll;
    }
  }
}
