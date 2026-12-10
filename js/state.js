import { terrainHeightOffset } from './levelData.js';
import { querySolidBoxes } from './worldkit.js';

export const noop = () => {};

export const hooks = {
  syncEquippedMeshes: noop,
  applyPlayerDamage: noop,
  updateHUD: noop,
  cycleRightWeapon: noop,
  setScreen: noop,
  openInventoryModal: noop,
  closeInventoryModal: noop,
  renderInventoryModal: noop,
  closeSettingsModal: noop,
  openMapModal: noop,
  closeMapModal: noop,
  syncMobileControls: noop,
  persistMobilePreference: noop,
  decorateNpc: noop,
  drawMapOverlay: noop,
  drawAircraftMapOverlay: noop,
  setAircraftScreen: noop,
  onVehicleEnter: noop,
  damageNpc: noop,
  knockOverLamppost: noop,
  getRightMountWorldPosition: noop,
  recomputeWorldBounds: noop,

  updateWater: noop,
  resetWaterSystem: noop,
  getWaterHeightAt: () => null,
  getWaterDepthAt: () => 0,
  isSwimming: () => false,
  swimState: null,
  setWaterQuality: noop,
  buildWorld: noop,
  worldRuntimeStats: () => null,

  queryWorldBoxes: null,
  worldStreamRegister: null,

  mpActive: () => false,
  mpIsHost: () => false,
  mpIsGuest: () => false,
  mpLocalId: () => '1',
  mpTargets: () => [],
  mpHitPlayer: noop,
  mpAward: noop,
  mpWorldEvent: noop,
  mpVehicleImpact: noop,
  mpCarEnter: () => true,
  mpCarExit: noop,
  mpCarLocked: () => false,
  mpCarOwner: () => null,
  mpNpcLoot: () => 'local',
  mpGuestNpcFrame: noop,
  mpGuestCopFrame: noop,
  mpGuestRatFrame: noop,
  mpMeleeCop: noop,
  mpMeleeRat: noop,
  mpJetLocked: () => false,
  mpJetDigest: () => null,
  mpJetApplyRemote: noop,
  mpSpawnBomb: noop,
  mpFestivalLead: () => 70,
  mpSetFestivalLead: noop,
  mpAdoptTraffic: noop,
  mpDrawMap: noop,
  mpShutdown: noop
};

export function uprightFootprint(obj, halfX, halfZ, height) {
  const sx = Math.abs(obj.scale.x), sy = Math.abs(obj.scale.y), sz = Math.abs(obj.scale.z);
  const c = Math.abs(Math.cos(obj.rotation.y)), s = Math.abs(Math.sin(obj.rotation.y));
  const hx = halfX * sx, hz = halfZ * sz;
  const wx = c * hx + s * hz, wz = s * hx + c * hz;
  return {
    minX: obj.position.x - wx, maxX: obj.position.x + wx,
    minZ: obj.position.z - wz, maxZ: obj.position.z + wz,
    height: height * sy
  };
}

export const MAX_HOTDOG_AMMO = 60;

export const gameState = {
  screen: 'start',
  inventoryOpen: false,
  mapOpen: false,
  settingsOpen: false,
  thirdPerson: false,
  isAiming: false,
  hp: 100,
  maxHp: 100,
  stamina: 100,
  speedBoostTimer: 0,
  cash: 150,
  hotdogAmmo: MAX_HOTDOG_AMMO,
  grenadeAmmo: 0,
  rightWeapons: ['fists', 'bat'],
  activeRightWeapon: 'fists',
  leftHotbar: [
    { id: 'medkit', count: 1 },
    { id: 'flashlight', count: 1 },
    { id: 'soda', count: 1 },
    null,
    null
  ],
  activeLeftSlot: 0,
  inspectedLeftSlot: 0,
  flashlightOn: false,
  inCar: false,
  activeCarIndex: -1,
  zoneName: 'CENTRAL PLAZA',
  damageCooldown: 0,
  wheelTimer: 0,
  dialogueTimer: 0,
  settings: {
    sensitivity: 1.0,
    graphics: 'medium',
    renderDistance: 320,
    sfx: true,
    mobileControls: false
  }
};

export const player = {
  x: -11.5,
  y: 0.18,
  z: 18.5,
  vy: 0,
  pvx: 0,
  pvz: 0,
  radius: 0.42,
  height: 1.75,
  eyeHeight: 1.62,
  crouching: false,
  yaw: 0.22,
  pitch: -0.02,
  grounded: true,
  coyote: 0,
  peakAirY: 0.18,
  landingDip: 0,
  sprintCycle: 0,
  walkCycle: 0,
  punchCombo: 0,
  attackTimer: 0,
  attackDuration: 0.28,
  hitApplied: false,
  leftUseTimer: 0,
  mantle: {
    active: false,
    timer: 0,
    duration: 0.26,
    startX: 0, startY: 0, startZ: 0,
    endX: 0, endY: 0, endZ: 0
  }
};

export const meteorDrop = {
  active: false,
  timer: 0,
  maxDuration: 6.5,
  x: -12,
  y: 148,
  z: -18,
  vx: 0,
  vy: -34,
  vz: 0,
  cameraShake: 0,
  craterMesh: null,
  shockwaveMesh: null,
  shockwaveLife: 0
};

export const worldBoxes = [];
export const driveableRamps = [];
export const mapShapes = [];
export const enterableZones = [];
export const smashableCrates = [];
export const hazardBarrels = [];
export const worldPickups = [];
export const particleBursts = [];
export const projectileWieners = [];
export const lampPosts = [];
export const aviationBeacons = [];
export const npcs = [];
export const buildingLods = [];
export const skyscrapers = [];
export const sausageRefillZones = [];
export const waterZones = [];
export const iceZones = [];

const boxCandidates = (x, z, r) => {
  const candidates = querySolidBoxes(x - r, x + r, z - r, z + r);
  return candidates.length ? candidates : (hooks.queryWorldBoxes ? hooks.queryWorldBoxes(x, z, r) : worldBoxes);
};

export const I88 = Object.freeze({
  x: 152,
  halfW: 11,
  deckHalfW: 10,
  groundY: 0.06,
  deckY: 5.0,
  bridgeY: 14.0,
  northY: 0.26,
  southEnd: -190,
  rampUpStart: 52,
  rampUpEnd: 80,
  deckStart: 80,
  deckEnd: 186,
  bridgeRampStart: 186,
  bridgeRampEnd: 216,
  bridgeStart: 216,
  bridgeEnd: 364,
  rampDownStart: 364,
  rampDownEnd: 394,
  northEnd: 910,
  westOpenings: [-24, 72, 428, 468, 564, 660, 738],
  eastOpenings: [40, 564],
  openingHalf: 10
});

export function onFreeway(x, z, pad = 0) {
  return Math.abs(x - I88.x) <= I88.halfW + pad
    && z >= I88.southEnd - pad && z <= I88.northEnd + pad;
}

const WORLD_BOUNDS_PAD = 24;
const BASE_WORLD_BOUNDS = { minX: -260, maxX: 260, minZ: -260, maxZ: 260 };
const TERRAIN_EDGE_MIN_X = -760;
const TERRAIN_EDGE_MIN_Z = -1040;

export const WORLD_BOUNDS = {
  minX: BASE_WORLD_BOUNDS.minX,
  maxX: BASE_WORLD_BOUNDS.maxX,
  minZ: BASE_WORLD_BOUNDS.minZ,
  maxZ: BASE_WORLD_BOUNDS.maxZ
};

export const WORLD_LIMITS = { minX: -Infinity, maxX: Infinity, minZ: -Infinity, maxZ: Infinity };
export function setWorldLimits(l = {}) {
  for (const k of ['minX', 'maxX', 'minZ', 'maxZ']) if (Number.isFinite(l[k])) WORLD_LIMITS[k] = l[k];
}
function applyWorldLimits() {
  WORLD_BOUNDS.minX = Math.max(WORLD_LIMITS.minX, WORLD_BOUNDS.minX);
  WORLD_BOUNDS.maxX = Math.min(WORLD_LIMITS.maxX, WORLD_BOUNDS.maxX);
  WORLD_BOUNDS.minZ = Math.max(WORLD_LIMITS.minZ, WORLD_BOUNDS.minZ);
  WORLD_BOUNDS.maxZ = Math.min(WORLD_LIMITS.maxZ, WORLD_BOUNDS.maxZ);
}

export function expandWorldBounds(minX, maxX, minZ, maxZ, pad = WORLD_BOUNDS_PAD) {
  if (Number.isFinite(minX)) WORLD_BOUNDS.minX = Math.max(TERRAIN_EDGE_MIN_X, Math.min(WORLD_BOUNDS.minX, minX - pad));
  if (Number.isFinite(maxX)) WORLD_BOUNDS.maxX = Math.max(WORLD_BOUNDS.maxX, maxX + pad);
  if (Number.isFinite(minZ)) WORLD_BOUNDS.minZ = Math.max(TERRAIN_EDGE_MIN_Z, Math.min(WORLD_BOUNDS.minZ, minZ - pad));
  if (Number.isFinite(maxZ)) WORLD_BOUNDS.maxZ = Math.max(WORLD_BOUNDS.maxZ, maxZ + pad);
  applyWorldLimits();
}

export function resetWorldBounds() {
  WORLD_BOUNDS.minX = BASE_WORLD_BOUNDS.minX;
  WORLD_BOUNDS.maxX = BASE_WORLD_BOUNDS.maxX;
  WORLD_BOUNDS.minZ = BASE_WORLD_BOUNDS.minZ;
  WORLD_BOUNDS.maxZ = BASE_WORLD_BOUNDS.maxZ;
  _boundsLens.fill(-1);
  _lastBoundsSync = -Infinity;
}

export function recomputeWorldBounds() {
  let minX = BASE_WORLD_BOUNDS.minX;
  let maxX = BASE_WORLD_BOUNDS.maxX;
  let minZ = BASE_WORLD_BOUNDS.minZ;
  let maxZ = BASE_WORLD_BOUNDS.maxZ;

  const includeRect = (x0, x1, z0, z1, pad = WORLD_BOUNDS_PAD) => {
    if (Number.isFinite(x0) && x0 - pad < minX) minX = x0 - pad;
    if (Number.isFinite(x1) && x1 + pad > maxX) maxX = x1 + pad;
    if (Number.isFinite(z0) && z0 - pad < minZ) minZ = z0 - pad;
    if (Number.isFinite(z1) && z1 + pad > maxZ) maxZ = z1 + pad;
  };
  const includePoint = (x, z, pad = WORLD_BOUNDS_PAD) => {
    if (Number.isFinite(x)) {
      if (x - pad < minX) minX = x - pad;
      if (x + pad > maxX) maxX = x + pad;
    }
    if (Number.isFinite(z)) {
      if (z - pad < minZ) minZ = z - pad;
      if (z + pad > maxZ) maxZ = z + pad;
    }
  };

  for (let i = 0; i < worldBoxes.length; i++) {
    const b = worldBoxes[i];
    includeRect(b.minX, b.maxX, b.minZ, b.maxZ);
  }
  for (let i = 0; i < driveableRamps.length; i++) {
    const r = driveableRamps[i];
    includeRect(r.minX, r.maxX, r.minZ, r.maxZ);
  }
  for (let i = 0; i < enterableZones.length; i++) {
    const z = enterableZones[i];
    includeRect(z.minX, z.maxX, z.minZ, z.maxZ);
  }
  for (let i = 0; i < waterZones.length; i++) {
    const w = waterZones[i];
    includeRect(w.minX, w.maxX, w.minZ, w.maxZ);
  }
  for (let i = 0; i < mapShapes.length; i++) {
    const s = mapShapes[i];
    const hw = (s.w || 0) * 0.5;
    const hd = (s.d || 0) * 0.5;
    includeRect(s.x - hw, s.x + hw, s.z - hd, s.z + hd);
  }
  for (let i = 0; i < iceZones.length; i++) {
    const ic = iceZones[i];
    const r = ic.r || 0;
    includeRect(ic.x - r, ic.x + r, ic.z - r, ic.z + r);
  }
  for (let i = 0; i < lampPosts.length; i++) includePoint(lampPosts[i].x, lampPosts[i].z);
  for (let i = 0; i < buildingLods.length; i++) includePoint(buildingLods[i].x, buildingLods[i].z);
  for (let i = 0; i < skyscrapers.length; i++) {
    const sk = skyscrapers[i];
    if (sk.lobbyPad) includePoint(sk.lobbyPad.x, sk.lobbyPad.z);
    if (sk.roofPad) includePoint(sk.roofPad.x, sk.roofPad.z);
  }
  for (let i = 0; i < sausageRefillZones.length; i++) {
    includePoint(sausageRefillZones[i].x, sausageRefillZones[i].z);
  }
  for (let i = 0; i < worldPickups.length; i++) includePoint(worldPickups[i].x, worldPickups[i].z);
  for (let i = 0; i < smashableCrates.length; i++) includePoint(smashableCrates[i].x, smashableCrates[i].z);
  for (let i = 0; i < hazardBarrels.length; i++) includePoint(hazardBarrels[i].x, hazardBarrels[i].z);

  WORLD_BOUNDS.minX = Math.max(TERRAIN_EDGE_MIN_X, minX);
  WORLD_BOUNDS.maxX = maxX;
  WORLD_BOUNDS.minZ = Math.max(TERRAIN_EDGE_MIN_Z, minZ);
  WORLD_BOUNDS.maxZ = maxZ;
  applyWorldLimits();
  markBoundsClean();
  _lastBoundsSync = now();
  return WORLD_BOUNDS;
}

const BOUNDS_SOURCES = [
  worldBoxes, driveableRamps, mapShapes, enterableZones, waterZones, iceZones,
  lampPosts, buildingLods, skyscrapers, sausageRefillZones, worldPickups,
  smashableCrates, hazardBarrels
];
const _boundsLens = new Int32Array(BOUNDS_SOURCES.length).fill(-1);
let _lastBoundsSync = -Infinity;
const BOUNDS_SYNC_MS = 250;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function boundsChanged() {
  for (let i = 0; i < BOUNDS_SOURCES.length; i++) {
    if (BOUNDS_SOURCES[i].length !== _boundsLens[i]) return true;
  }
  return false;
}
function markBoundsClean() {
  for (let i = 0; i < BOUNDS_SOURCES.length; i++) _boundsLens[i] = BOUNDS_SOURCES[i].length;
}

function syncWorldBounds() {
  if (!boundsChanged()) return;
  const t = now();
  if (t - _lastBoundsSync < BOUNDS_SYNC_MS) return;
  recomputeWorldBounds();
}

function hasDetectedMapRegionAt(x, z, pad = 28) {
  for (let i = 0; i < enterableZones.length; i++) {
    const ez = enterableZones[i];
    if (x >= ez.minX - pad && x <= ez.maxX + pad && z >= ez.minZ - pad && z <= ez.maxZ + pad) return true;
  }
  for (let i = 0; i < mapShapes.length; i++) {
    const s = mapShapes[i];
    const hw = (s.w || 0) * 0.5 + pad;
    const hd = (s.d || 0) * 0.5 + pad;
    if (x >= s.x - hw && x <= s.x + hw && z >= s.z - hd && z <= s.z + hd) return true;
  }
  for (let i = 0; i < driveableRamps.length; i++) {
    const r = driveableRamps[i];
    if (x >= r.minX - pad && x <= r.maxX + pad && z >= r.minZ - pad && z <= r.maxZ + pad) return true;
  }
  const cands = boxCandidates(x, z, pad);
  for (let i = 0; i < cands.length; i++) {
    const b = cands[i];
    if (x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad) return true;
  }
  return false;
}

let _badBoxWarned = 0;
export function addWorldBox(minX, maxX, minY, maxY, minZ, maxZ, tag = 'solid', climbable = true) {
  if (!(Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minY) && Number.isFinite(maxY) && Number.isFinite(minZ) && Number.isFinite(maxZ))) {
    // A NaN/Infinity bound fails every AABB comparison and behaves like an infinite invisible wall.
    if (_badBoxWarned++ < 8) console.warn('[collision] rejected non-finite box', tag, minX, maxX, minY, maxY, minZ, maxZ);
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, tag, climbable: false, dead: true };
  }
  if (minX > maxX) { const t = minX; minX = maxX; maxX = t; }
  if (minY > maxY) { const t = minY; minY = maxY; maxY = t; }
  if (minZ > maxZ) { const t = minZ; minZ = maxZ; maxZ = t; }
  const box = { minX, maxX, minY, maxY, minZ, maxZ, tag, climbable };
  worldBoxes.push(box);
  // Do NOT expand WORLD_BOUNDS here: a tall thin prop (lamp, mast, tower) would
  // push the invisible playable boundary far past anything the player can see.
  // recomputeWorldBounds() is the single authority and pads by WORLD_BOUNDS_PAD.
  return box;
}

export function addDriveableRamp({ minX, maxX, minZ, maxZ, startY, endY, axis = 'z', dir = 1 }) {
  if (minX > maxX) { const t = minX; minX = maxX; maxX = t; }
  if (minZ > maxZ) { const t = minZ; minZ = maxZ; maxZ = t; }
  const ramp = { minX, maxX, minZ, maxZ, startY, endY, axis, dir };
  // Add slope metadata for precise collision
  ramp.ramp = true;
  ramp.x0 = minX; ramp.x1 = maxX; ramp.z0 = minZ; ramp.z1 = maxZ;
  ramp.y0 = startY; ramp.y1 = endY;
  ramp.heightAt = (x, z) => {
    const t = axis === 'z'
      ? Math.max(0, Math.min(1, (z - minZ) / (maxZ - minZ)))
      : Math.max(0, Math.min(1, (x - minX) / (maxX - minX)));
    return startY + (endY - startY) * t;
  };
  driveableRamps.push(ramp);
  expandWorldBounds(minX, maxX, minZ, maxZ);
  return ramp;
}

export function registerBuildingLod(x, z, lodGroup, r = 54, off = null, proxyGroup = null) {
  lodGroup.visible = false;
  if (proxyGroup) proxyGroup.visible = true;
  buildingLods.push({ x, z, group: lodGroup, proxyGroup, active: false, r, off });
  expandWorldBounds(x, x, z, z);
}

export function flashEdge(cssColor) {
  const el = document.getElementById('screen-flash');
  if (!el) return;
  el.style.background = `radial-gradient(circle, transparent 52%, ${cssColor} 100%)`;
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.opacity = '0'; }, 190);
}

export function pushFeed(text, borderClass = 'border-l-amber-400') {
  const container = document.getElementById('feed-container');
  if (!container) return;
  const div = document.createElement('div');
  div.className = `toast-item glass-panel px-3 py-1 text-[11px] font-tactical font-bold uppercase text-white border-l-2 ${borderClass}`;
  div.textContent = text;
  container.appendChild(div);
  while (container.children.length > 4) container.removeChild(container.firstChild);
  setTimeout(() => { if (div.parentNode) div.remove(); }, 2000);
}

export const keys = {};
export const inputState = { isDraggingLook: false, isPrimaryFireHeld: false, lastMouseX: 0, lastMouseY: 0 };

export function computeSupportFloor(x, z, footY, radius) {
  if (footY < -1.0 && !isInWater(x, z)) return sewerFloor(x, z);

  const inJungle = x >= 368 && x <= 533 && z >= -180 && z <= 240;
  const inNorth = x >= -250 && x <= 490 && z >= 380 && z <= 930;
  const base = inJungle ? 1.5 : (inNorth ? 0.18 : (inJapanIsland(x, z) ? 0.2 : (x >= 164 ? 0.02 : 0.18)));
  let highest = base + terrainHeightOffset(x, z);
  const groundH = terrainH(x, z);
  if (groundH > -90) highest = Math.max(highest, groundH);

  // Check driveable ramps with precise slope height
  for (let r = 0; r < driveableRamps.length; r++) {
    const rm = driveableRamps[r];
    if (x + radius > rm.minX && x - radius < rm.maxX && z + radius > rm.minZ && z - radius < rm.maxZ) {
      const surfaceY = rm.heightAt ? rm.heightAt(x, z) : (rm.axis === 'z'
        ? rm.startY + (rm.endY - rm.startY) * Math.max(0, Math.min(1, (z - rm.minZ) / (rm.maxZ - rm.minZ)))
        : rm.startY + (rm.endY - rm.startY) * Math.max(0, Math.min(1, (x - rm.minX) / (rm.maxX - rm.minX))));
      // Accept ramp surface if within step-up range (0.85 for vehicles/player ascent)
      if (surfaceY <= footY + 0.85 && surfaceY > highest) highest = surfaceY;
    }
  }

  const cands = boxCandidates(x, z, radius);
  for (let i = 0; i < cands.length; i++) {
    const b = cands[i];
    if (x + radius > b.minX && x - radius < b.maxX && z + radius > b.minZ && z - radius < b.maxZ) {
      // For ramp-tagged boxes, use precise surface height instead of AABB maxY
      let surfaceY = b.maxY;
      if (b.ramp && b.heightAt) {
        surfaceY = b.heightAt(x, z);
      }
      // Accept surface if within step-up range (0.42 for player, 0.85 for ramps)
      const stepUp = b.ramp ? 0.85 : 0.42;
      if (surfaceY <= footY + stepUp && surfaceY > highest) highest = surfaceY;
    }
  }
  return highest;
}

export function collidesHorizontally(nx, nz, footY, bodyH, radius, stepUp = 0.42) {
  syncWorldBounds();

  if (nx < WORLD_BOUNDS.minX + radius || nx > WORLD_BOUNDS.maxX - radius
    || nz < WORLD_BOUNDS.minZ + radius || nz > WORLD_BOUNDS.maxZ - radius) return true;

  // Only block the Aura Hills interior where nothing has been built yet.
  // hasDetectedMapRegionAt() is true for any road/box/zone/ramp, so this no
  // longer walls off areas the world compiler actually filled (invisible wall).
  if (nx < HILLS_BOUNDS.maxX && nx > HILLS_BOUNDS.minX
    && (nz < HILLS_BOUNDS.minZ + radius || nz > HILLS_BOUNDS.maxZ - radius)
    && !(nx >= -700 && nx <= -50 && nz >= 108 && nz <= 320)
    && !hasDetectedMapRegionAt(nx, nz, 40)) return true;

  if (footY < -1.0 && !isInWater(nx, nz) && !sewerOK(nx, nz, radius)) return true;

  if (footY > -0.5) {
    const th = terrainH(nx, nz);
    if (th <= -90) {
      // Void cell: walkable only where an authored solid (slab / patch / deck)
      // supplies the floor. Otherwise it is a wall so the player can never leave
      // the authored terrain and fall into the black abyss.
      const vc = boxCandidates(nx, nz, radius);
      let authored = false;
      for (let i = 0; i < vc.length; i++) {
        const b = vc[i];
        // For ramp boxes, use precise surface height
        let surfaceY = b.maxY;
        if (b.ramp && b.heightAt) surfaceY = b.heightAt(nx, nz);
        if (surfaceY <= footY + 0.6 && surfaceY >= footY - 1.5
          && nx + radius > b.minX && nx - radius < b.maxX
          && nz + radius > b.minZ && nz - radius < b.maxZ) { authored = true; break; }
      }
      if (!authored) return true;
    } else {
      // Allow walking up terrain slopes within step-up threshold.
      // Compare against support floor at new position (which includes terrain height).
      const supportAtNew = computeSupportFloor(nx, nz, footY, radius);
      // Only block if terrain rises ABOVE what we can step up AND there's no solid surface there
      if (th - footY > stepUp && th > supportAtNew + 0.1) return true;
      // Smooth heightfield hills (desert dunes, etc.) are walkable if the local
      // terrain slope is gentle enough (~55-60 deg / rise-over-run <= 1.5).
      // Near-vertical cliffs still block because their slope exceeds the limit.
      const eps = 0.5;
      const slopeX = Math.abs(terrainH(nx + eps, nz) - th) / eps;
      const slopeZ = Math.abs(terrainH(nx, nz + eps) - th) / eps;
      if (Math.max(slopeX, slopeZ) > 1.5 && th - footY > stepUp) return true;
    }
  }

  const cands = boxCandidates(nx, nz, radius);
  for (let i = 0; i < cands.length; i++) {
    const b = cands[i];
    // For ramp-tagged boxes, compute precise surface height at (nx, nz)
    let surfaceY = b.maxY;
    let bottomY = b.minY;
    if (b.ramp && b.heightAt) {
      surfaceY = b.heightAt(nx, nz);
      // Ramp bottom follows the slope too (approximate)
      bottomY = surfaceY - (b.maxY - b.minY);
    }
    // Block only if surface is above step-up threshold OR head clearance fails
    const rampStepUp = b.ramp ? 0.85 : stepUp;
    if (surfaceY <= footY + rampStepUp || bottomY >= footY + bodyH - 0.08) continue;
    if (nx + radius > b.minX && nx - radius < b.maxX && nz + radius > b.minZ && nz - radius < b.maxZ) {
      return true;
    }
  }
  return false;
}

/** Push a player cylinder out of any solid it is embedded in. */
export function resolvePlayerOverlap(pos, bodyH, radius) {
  const candidates = boxCandidates(pos.x, pos.z, radius + 0.25);
  const minX = pos.x - radius, maxX = pos.x + radius;
  const minZ = pos.z - radius, maxZ = pos.z + radius;
  const minY = pos.y + 0.42, maxY = pos.y + bodyH - 0.08;

  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    // For ramp boxes, use precise surface height at player position
    let boxMaxY = b.maxY;
    let boxMinY = b.minY;
    if (b.ramp && b.heightAt) {
      boxMaxY = b.heightAt(pos.x, pos.z);
      boxMinY = boxMaxY - (b.maxY - b.minY);
    }
    if (boxMaxY <= minY || boxMinY >= maxY) continue;
    if (maxX <= b.minX || minX >= b.maxX || maxZ <= b.minZ || minZ >= b.maxZ) continue;

    const pushLeft = b.minX - maxX;
    const pushRight = b.maxX - minX;
    const pushBack = b.minZ - maxZ;
    const pushFront = b.maxZ - minZ;
    const pushX = Math.abs(pushLeft) < Math.abs(pushRight) ? pushLeft : pushRight;
    const pushZ = Math.abs(pushBack) < Math.abs(pushFront) ? pushBack : pushFront;

    if (Math.abs(pushX) <= Math.abs(pushZ)) {
      pos.x += Math.max(-0.6, Math.min(0.6, pushX));
    } else {
      pos.z += Math.max(-0.6, Math.min(0.6, pushZ));
    }
    break;
  }

  pos.x = Math.max(WORLD_BOUNDS.minX + radius, Math.min(WORLD_BOUNDS.maxX - radius, pos.x));
  pos.z = Math.max(WORLD_BOUNDS.minZ + radius, Math.min(WORLD_BOUNDS.maxZ - radius, pos.z));
}

export let _seed = 1337;
export const rnd = () => { _seed = (_seed * 1664525 + 1013904223) >>> 0; return _seed / 4294967296; };
export const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

export function biomeAt(x, z) {
  if (x >= 368 && x <= 533 && z >= -180 && z <= 240) return 'jungle';
  if (x >= -700 && x <= -50 && z >= 108 && z <= 320) return 'alpine';
  if (z >= 108 && z <= 208) {
    if (x >= -52 && x < 28) return 'woods';
    if (x >= 28 && x <= 138) return 'cove';
  }
  return 'city';
}

export const JAPAN_ISLAND = Object.freeze({ minX: 1060, maxX: 1420, minZ: 460, maxZ: 840 });
export const inJapanIsland = (x, z) =>
  x >= JAPAN_ISLAND.minX && x <= JAPAN_ISLAND.maxX && z >= JAPAN_ISLAND.minZ && z <= JAPAN_ISLAND.maxZ;

export function isInWater(x, z) {
  if (inJapanIsland(x, z)) return false;
  for (const w of waterZones) if (x >= w.minX && x <= w.maxX && z >= w.minZ && z <= w.maxZ) return true;
  return false;
}

export function surfaceGrip(x, z) {
  for (const ic of iceZones) if (Math.hypot(x - ic.x, z - ic.z) < ic.r) return 1.5;
  if (isInWater(x, z)) return 7;
  if (onFreeway(x, z, 1)) return 14;
  const b = biomeAt(x, z);
  if (b === 'alpine') return 3.6;
  if (b === 'jungle') return (Math.abs(z - 40) < 6 && x < 478) ? 13 : 9;
  if (b === 'woods') return Math.abs(x + 24) < 6 ? 14 : 11;
  if (b === 'cove') return Math.abs(x - 72) < 6 ? 14 : 10;
  return 14;
}

export function sstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function hsh(i, j) {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export function vnoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return hsh(i, j) * (1 - u) * (1 - v)
    + hsh(i + 1, j) * u * (1 - v)
    + hsh(i, j + 1) * (1 - u) * v
    + hsh(i + 1, j + 1) * u * v;
}

export function fbm(x, z, o) {
  let a = .5, f = 1, s = 0;
  for (let k = 0; k < (o || 5); k++) { s += a * vnoise(x * f, z * f); f = 2.03; a *= .5; }
  return s;
}

export function ridge(x, z, o) {
  let a = .5, f = 1, s = 0;
  for (let k = 0; k < (o || 5); k++) { s += a * (1 - Math.abs(vnoise(x * f, z * f) * 2 - 1)); f = 2.1; a *= .5; }
  return s;
}

export function roadC(z) { const t = -585 - z; return 116 + 64 * Math.sin(t * 0.019) + 24 * Math.sin(t * 0.052 + 1); }
export function roadH(z) { return 0.2 + Math.min(82, Math.max(0, -585 - z) * 0.16); }

export const AHC = { px: -480, pz: -45 };
export const CAR_PTS = [[2.2, 0], [2.1, .9], [2.1, -.9], [0, .95], [0, -.95], [-2.1, .9], [-2.1, -.9], [-2.2, 0]];

export const ahRz = x => 45 * Math.sin(Math.min(-196 - x, 236) * .02);
export const ahRzD = x => (-196 - x) < 236 ? .9 * Math.cos((-196 - x) * .02) : 0;
export const ahRy = x => 38 * sstep(0, 230, -196 - x);

export const AIRFIELD = Object.freeze({
  y: 38,
  rx0: -355, rx1: -208, rz: -106, rh: 13,
  hx0: -407, hx1: -356, hz0: -129, hz1: -83,
  hangerX0: -406.5, hangerX1: -356.5, hangerZ0: -129, hangerZ1: -83
});

function distanceToRect(x, z, x0, x1, z0, z1) {
  return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
}

function airfieldMask(x, z) {
  const runway = 1 - sstep(0, 11, distanceToRect(x, z, AIRFIELD.rx0, AIRFIELD.rx1, AIRFIELD.rz - AIRFIELD.rh, AIRFIELD.rz + AIRFIELD.rh));
  const hangar = 1 - sstep(0, 6, distanceToRect(x, z, AIRFIELD.hx0, AIRFIELD.hx1, AIRFIELD.hz0, AIRFIELD.hz1));
  return Math.max(runway, hangar);
}

export function hillsH(x, z) {
  const env = sstep(0, 110, -196 - x);
  const hm = env * (6 + fbm(x * .007 + 20, z * .007, 4) * 85 + fbm(x * .03, z * .03, 3) * 7);
  const pl = 1 - sstep(70, 118, Math.hypot(x - AHC.px, z - AHC.pz));
  let h = hm * (1 - pl) + 38 * pl;

  const s = -196 - x;
  if (s >= 0 && s < 300) {
    const w = sstep(7, 28, Math.abs(z - ahRz(x)) / Math.hypot(1, ahRzD(x)));
    h = ahRy(x) * (1 - w) + h * w;
  }

  const townEdge = Math.hypot(Math.max(Math.abs(x + 285) - 62, 0), Math.max(Math.abs(z) - 94, 0));
  const town = 1 - sstep(0, 34, townEdge);
  const townRoad = sstep(13, 25, Math.abs(z - ahRz(x)) / Math.hypot(1, ahRzD(x)));
  const townBlend = town * townRoad;
  if (townBlend > 0) h = h * (1 - townBlend) + (ahRy(x) + 9) * townBlend;

  const field = airfieldMask(x, z);
  if (field > 0) h = h * (1 - field) + AIRFIELD.y * field;
  return h;
}

export function riverX(z) { return roadC(z) - 72 + 14 * Math.sin(z * .04); }

export function alpineH(x, z) {
  return 0.02 + Math.max(0, 8 + Math.sin(x * 0.02) * 3 + Math.cos(z * 0.03) * 2);
}

// Single source of truth for the Aura Hills authored footprint. terrainBaseH()
// and the player collision guard MUST use these same numbers or the player can
// walk off the heightfield into the -99 void.
export const HILLS_BOUNDS = Object.freeze({ minX: -600, maxX: 248, minZ: -502, maxZ: 320 });

export function terrainBaseH(x, z) {
  if (x >= -700 && x <= -50 && z >= 108 && z <= 320) return alpineH(x, z);

  // Verdant Jungle: a FLAT raised table at y=1.5. The jungle heightfields render
  // this plateau (MODES.jungle, sculpt:true), so terrainH() must return the SAME
  // 1.5 (+ terrainHeightOffset) — otherwise every scatter/slope/footprint test
  // runs against a phantom -99 void and rejects all trees. Keep in lockstep with
  // MODES.jungle in worldTerrain.js.
  if (x >= 336 && x <= 533 && z >= -180 && z <= 240) return 1.5;

  // Emerald Woods + Sunset Cove lowland: flat sand/grass shelf at y=0.17,
  // rendered by the woods/cove terrain planes. Sampling must match so trees root
  // on the visible surface instead of the -99 void.
  if (x >= -92 && x <= 330 && z >= 108 && z <= 208) return 0.17;

  // Northern lowland plain (Northland) at y=0.18.
  if (x >= -260 && x <= 500 && z >= 380 && z <= 940) return 0.18;

  // Aura Hills continues south and east into the Emerald Woods (no cliff / void):
  // full hills height in the core, easing down to the forest floor to the south.
  if (x < HILLS_BOUNDS.maxX && x > HILLS_BOUNDS.minX && z > HILLS_BOUNDS.minZ && z < HILLS_BOUNDS.maxZ) {
    const core = hillsH(x, z);
    if (z >= -172) return core;
    const t = Math.min(1, (-172 - z) / 300);
    const s = t * t * (3 - 2 * t);
    return core * (1 - s) + 0.17 * s;
  }
  if (x >= -196 && x < 248 && z > -502 && z < -172) {
    const t = Math.min(1, (-172 - z) / 300);
    const s = t * t * (3 - 2 * t);
    return 0.18 + (0.17 - 0.18) * s;
  }
  const t = Math.max(0, -585 - z), env = sstep(0, 120, t);
  const wx = x + (fbm(x * .006 + 9, z * .006) - .5) * 90;
  const wz = z + (fbm(x * .006, z * .006 + 4) - .5) * 90;
  const rise = .3 + .7 * sstep(30, 320, t);
  const mass = fbm(wx * .0042, wz * .0042, 4);
  const pk = Math.pow(fbm(wx * .0036 + 3, wz * .0036, 5), 3);

  let m = env * (8
    + (mass * mass * 60 + pk * 300) * rise
    + fbm(x * .025, z * .025, 4) * 9
    + ridge(x * .018, z * .018, 3) * 8 * sstep(40, 120, t));
  m = Math.max(m, roadH(z) * .85);

  const w = sstep(8, 64, Math.abs(x - roadC(z)));
  const hh = roadH(z) * (1 - w) + (0.2 + m) * w;
  const cv = 5 * (1 - sstep(3, 18, Math.abs(x - riverX(z)))) * sstep(20, 120, t);
  return cv > 0.01 ? Math.max(.3, hh - cv) : hh;
}

/** Exact (uncached) terrain height — mesh generation & exact-placement callers. */
export function terrainHRaw(x, z) {
  return terrainBaseH(x, z) + terrainHeightOffset(x, z);
}

/**
 * Runtime terrain height. Routes through the worldTerrain tile cache once that
 * module is loaded (physics/AI/grass hot path); falls back to the exact value
 * during early boot before the cache hook is registered.
 */
export function terrainH(x, z) {
  return hooks.sampleTerrainCached ? hooks.sampleTerrainCached(x, z) : terrainHRaw(x, z);
}

export const SCX = 20, SCZ = -30, SFY = -9;
export function sewerFloor() { return SFY; }

export const manholes = [[-4, 24], [48, -16], [-40, -30], [20, -66]];
export const sewerLights = [];
export const manholeCovers = [];
export const manholeOpen = [];
export const manholeHoles = [];
export const sRects = [];

export const aura = {
  ahCull: null, ahF: null, ahHint: null,
  hospitalSpawn: null, culls: [], estates: null
};

export function sewerOK(x, z, r) {
  for (let i = 0; i < sRects.length; i++) {
    const q = sRects[i];
    if (x >= q[0] + r && x <= q[1] - r && z >= q[2] + r && z <= q[3] - r) return true;
  }
  return false;
}

// "Underground" (black sky, no sun, sewer fog) only when something is actually overhead.
// Previously any dry spot below y=-1.2 blacked out the whole screen, e.g. on a low shoreline
// or seabed that a water zone didn't quite cover.
let _underState = false;
let _underCandidateSince = 0;
const UNDER_ENTER_HYSTERESIS = 400;
const UNDER_EXIT_HYSTERESIS = 400;
// Sewer interior ceiling: tunnels are ~4.6 m tall above the SFY floor.
const SEWER_CEILING = SFY + 4.6;

export function under() {
  const t = now();
  // Containment, not just altitude: below the sewer ceiling AND inside the sewer
  // footprint. A fall into the void must never enable sewer rendering.
  const belowSewer = player.y < SEWER_CEILING && sewerOK(player.x, player.z, 0.2);
  if (belowSewer) {
    if (!_underState) {
      if (!_underCandidateSince) _underCandidateSince = t;
      if (t - _underCandidateSince >= UNDER_ENTER_HYSTERESIS) {
        _underState = true;
        _underCandidateSince = 0;
      }
    } else {
      _underCandidateSince = 0;
    }
  } else if (_underState) {
    if (!_underCandidateSince) _underCandidateSince = t;
    if (t - _underCandidateSince >= UNDER_EXIT_HYSTERESIS) {
      _underState = false;
      _underCandidateSince = 0;
    }
  } else {
    _underCandidateSince = 0;
  }
  return _underState;
}
export const climb = { on: false, dir: 0, t: 0, i: 0 };

export const AO = { heat: 0, calm: 0, cops: [], cars: [], spawnT: 0, shotT: 0, lastAtk: 0 };
export const stars = () => Math.min(5, Math.ceil(AO.heat - .001));

export function crime(a) {
  if (under()) return;
  const s0 = stars();
  AO.heat = Math.min(5, AO.heat + a);
  AO.calm = 0;
  if (stars() > s0) pushFeed('WANTED LEVEL ' + stars() + ' — POLICE DISPATCHED', 'border-l-blue-500');
}

export function resetWorldState() {
  worldBoxes.length = 0;
  driveableRamps.length = 0;
  mapShapes.length = 0;
  enterableZones.length = 0;
  smashableCrates.length = 0;
  hazardBarrels.length = 0;
  worldPickups.length = 0;
  particleBursts.length = 0;
  projectileWieners.length = 0;
  lampPosts.length = 0;
  aviationBeacons.length = 0;
  buildingLods.length = 0;
  skyscrapers.length = 0;
  sausageRefillZones.length = 0;
  waterZones.length = 0;
  iceZones.length = 0;
  sewerLights.length = 0;
  manholeCovers.length = 0;
  manholeOpen.length = 0;
  manholeHoles.length = 0;
  sRects.length = 0;

  manholes.length = 0;
  manholes.push([-4, 24], [48, -16], [-40, -30], [20, -66]);

  aura.ahCull = null;
  aura.ahF = null;
  aura.ahHint = null;
  aura.hospitalSpawn = null;
  aura.culls = [];
  aura.estates = null;

  _seed = 1337;

  if (hooks.clearTerrainHeightCache) hooks.clearTerrainHeightCache();
  resetWorldBounds();
}

Object.assign(hooks, { recomputeWorldBounds });
