// =============================================================================
// physics.js — Grand Theft Aura · RAPIER 3D WORLD & COLLIDER STREAMER
//
// Bridges worldkit.js / state.js static geometry into a fixed-timestep
// RAPIER.World without altering existing worldBoxes, ramps, or Three.js transforms.
// =============================================================================
import RAPIER from '@dimforge/rapier3d-compat';
import { CELL_SIZE, queryNearbyBoxes } from './worldkit.js';
import {
  driveableRamps, player, SFY, sRects, terrainH, WORLD_BOUNDS, worldBoxes
} from './state.js';

const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.1;
const MAX_SUBSTEPS = 4;

const CHUNK_SIZE = CELL_SIZE; // 32m — aligns 1:1 with worldkit.js spatial grid
const HF_SEGMENTS = 24;       // ~1.33m terrain sample resolution per chunk
const STREAM_RADIUS_CHUNKS = 2; // 5x5 chunks (160m x 160m) active around focus points

let rapierReadyPromise = null;
let world = null;
let eventQueue = null;
let accumulator = 0;
let renderAlpha = 1;
let lastSolidsSig = null;
let solidsDirtyForced = false;
const _neededChunks = new Set();

export function markWorldSolidsDirty() {
  solidsDirtyForced = true;
}

function computeSolidsSig() {
  let sig = (worldBoxes.length * 1315423911) ^ (driveableRamps.length * 2654435761);
  for (let i = 0; i < worldBoxes.length; i++) {
    const b = worldBoxes[i];
    if (!b || b.dead) {
      sig ^= (i + 1) * 97531;
    } else {
      sig = ((sig << 5) - sig + ((b.minX * 16) | 0) + ((b.minZ * 16) | 0)) | 0;
    }
  }
  return sig;
}

export function getPhysicsAlpha() {
  return renderAlpha;
}

// Active chunk tracking: key ("cx,cz") -> { cx, cz, hfCollider, boxes: Set<object>, ramps: Set<object> }
const activeChunks = new Map();

// Ref-counted static colliders so multi-chunk buildings are only built once
// Map<object, { collider: RAPIER.Collider, refs: number }>
const boxEntries = new Map();
const rampEntries = new Map();

// Sewer & world boundary static colliders
const sewerColliders = new Map(); // index in sRects -> RAPIER.Collider
let boundaryColliders = [];
let lastBoundsSig = '';

// Active dynamic bodies tracked for chunk streaming around vehicles/props
const trackedBodies = new Set();

// =============================================================================
// 1. BOOT & LIFECYCLE
// =============================================================================

/**
 * Initialize Rapier WASM and create the physics world.
 * Must be awaited before starting the main game loop.
 */
export async function initPhysics(gravityY = -24) {
  if (!rapierReadyPromise) {
    rapierReadyPromise = RAPIER.init();
  }
  await rapierReadyPromise;

  if (!world) {
    world = new RAPIER.World({ x: 0.0, y: gravityY, z: 0.0 });
    eventQueue = new RAPIER.EventQueue(true);
    syncWorldBoundaries(true);
    syncSewerFloors();
  }
  return getPhysicsContext();
}

export function isPhysicsReady() {
  return world !== null;
}

export function getPhysicsContext() {
  return { RAPIER, world, eventQueue };
}

/**
 * Tear down all streamed colliders and dynamic bodies on world rebuild.
 * Call right after resetWorldState().
 */
export function resetPhysics() {
  if (!world) return;

  for (const chunk of activeChunks.values()) {
    if (chunk.hfCollider) world.removeCollider(chunk.hfCollider, false);
  }
  activeChunks.clear();

  for (const entry of boxEntries.values()) {
    world.removeCollider(entry.collider, false);
  }
  boxEntries.clear();

  for (const entry of rampEntries.values()) {
    world.removeCollider(entry.collider, false);
  }
  rampEntries.clear();

  for (const col of sewerColliders.values()) {
    world.removeCollider(col, false);
  }
  sewerColliders.clear();

  for (const col of boundaryColliders) {
    world.removeCollider(col, false);
  }
  boundaryColliders.length = 0;
  lastBoundsSig = '';

  for (const handle of trackedBodies) {
    if (handle.body) world.removeRigidBody(handle.body);
  }
  trackedBodies.clear();

  accumulator = 0;
  lastSolidsSig = null;
  solidsDirtyForced = false;
  syncWorldBoundaries(true);
  syncSewerFloors();
}

// =============================================================================
// 2. FIXED-TIMESTEP SIMULATION & STREAMING TICK
// =============================================================================

/**
 * Step the Rapier simulation using a fixed 60Hz accumulator and stream
 * nearby terrain + building colliders around the player and active vehicles.
 *
 * @param {number} dt Frame delta in seconds
 * @param {Array<{x: number, z: number}>} [extraFocusPoints] Optional vehicle/entity coords
 */
export function stepPhysics(dt, extraFocusPoints = []) {
  if (!world) return;

  syncWorldBoundaries(false);
  syncSewerFloors();
  updatePhysicsChunks(extraFocusPoints);

  const clampedDt = Math.min(Math.max(0, dt || 0), MAX_FRAME_DT);
  accumulator += clampedDt;

  let steps = 0;
  while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
    for (const handle of trackedBodies) {
      if (!handle.body || handle.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) continue;
      if (steps === 0) {
        const t = handle.body.translation();
        const y = quatToYaw(handle.body.rotation());
        handle.prev.x = t.x;
        handle.prev.y = t.y;
        handle.prev.z = t.z;
        handle.prev.yaw = y;
      } else {
        handle.prev.x = handle.curr.x;
        handle.prev.y = handle.curr.y;
        handle.prev.z = handle.curr.z;
        handle.prev.yaw = handle.curr.yaw;
      }
    }

    world.step(eventQueue);

    for (const handle of trackedBodies) {
      if (!handle.body || handle.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) continue;
      const t = handle.body.translation();
      const y = quatToYaw(handle.body.rotation());
      handle.curr.x = t.x;
      handle.curr.y = t.y;
      handle.curr.z = t.z;
      handle.curr.yaw = y;
    }

    accumulator -= FIXED_DT;
    steps++;
  }
  if (steps === MAX_SUBSTEPS) {
    accumulator = 0; // Prevent spiral of death after long tab switches
  }
  renderAlpha = Math.max(0, Math.min(1, accumulator / FIXED_DT));
}

// =============================================================================
// 3. CHUNKED TERRAIN & STATIC COLLIDER STREAMING
// =============================================================================

function chunkCoord(v) {
  return Math.floor(v / CHUNK_SIZE);
}

function chunkKey(cx, cz) {
  return ((cx + 32768) << 16) | ((cz + 32768) & 0xffff);
}

function updatePhysicsChunks(extraFocusPoints) {
  const needed = _neededChunks;
  needed.clear();

  const markAround = (x, z) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const ccx = chunkCoord(x);
    const ccz = chunkCoord(z);
    for (let dx = -STREAM_RADIUS_CHUNKS; dx <= STREAM_RADIUS_CHUNKS; dx++) {
      for (let dz = -STREAM_RADIUS_CHUNKS; dz <= STREAM_RADIUS_CHUNKS; dz++) {
        needed.add(chunkKey(ccx + dx, ccz + dz));
      }
    }
  };

  markAround(player.x, player.z);

  for (let i = 0; i < extraFocusPoints.length; i++) {
    const pt = extraFocusPoints[i];
    if (pt) markAround(pt.x, pt.z);
  }

  for (const handle of trackedBodies) {
    if (!handle.body || !handle.streamColliders) continue;
    const t = handle.body.translation();
    markAround(t.x, t.z);
  }

  // Unload chunks out of range
  for (const [key, chunk] of activeChunks.entries()) {
    if (!needed.has(key)) {
      unloadChunk(chunk);
      activeChunks.delete(key);
    }
  }

  const solidsSig = computeSolidsSig();
  const solidsDirty = solidsDirtyForced || solidsSig !== lastSolidsSig;
  lastSolidsSig = solidsSig;
  solidsDirtyForced = false;

  // Load new chunks or reconcile existing chunks when world solids change
  for (const key of needed) {
    let chunk = activeChunks.get(key);
    if (!chunk) {
      const cx = (key >>> 16) - 32768;
      const cz = (key & 0xffff) - 32768;
      chunk = loadChunk(cx, cz);
      activeChunks.set(key, chunk);
    } else if (solidsDirty) {
      reconcileChunkSolids(chunk);
    }
  }
}

function loadChunk(cx, cz) {
  const chunk = {
    cx,
    cz,
    hfCollider: buildTerrainChunkCollider(cx, cz),
    boxes: new Set(),
    ramps: new Set()
  };
  reconcileChunkSolids(chunk);
  return chunk;
}

function unloadChunk(chunk) {
  if (chunk.hfCollider) {
    world.removeCollider(chunk.hfCollider, false);
    chunk.hfCollider = null;
  }
  for (const box of chunk.boxes) releaseBoxRef(box);
  chunk.boxes.clear();

  for (const ramp of chunk.ramps) releaseRampRef(ramp);
  chunk.ramps.clear();
}

/**
 * Keeps Rapier static colliders in sync with worldBoxes and driveableRamps,
 * including interiors dynamically streamed in/out by updateWorldStreaming().
 */
function reconcileChunkSolids(chunk) {
  const minX = chunk.cx * CHUNK_SIZE;
  const maxX = minX + CHUNK_SIZE;
  const minZ = chunk.cz * CHUNK_SIZE;
  const maxZ = minZ + CHUNK_SIZE;
  const centerX = minX + CHUNK_SIZE * 0.5;
  const centerZ = minZ + CHUNK_SIZE * 0.5;

  // 1. Reconcile worldBoxes overlapping this chunk
  const candidates = queryNearbyBoxes(centerX, centerZ, CHUNK_SIZE * 1.25);
  const currentBoxes = new Set();

  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    if (!b || b.dead || b.lampPost) continue;
    if (b.maxX <= minX || b.minX >= maxX || b.maxZ <= minZ || b.minZ >= maxZ) continue;
    currentBoxes.add(b);
    if (!chunk.boxes.has(b)) {
      chunk.boxes.add(b);
      acquireBoxRef(b);
    }
  }

  for (const b of chunk.boxes) {
    if (!currentBoxes.has(b) || b.dead) {
      chunk.boxes.delete(b);
      releaseBoxRef(b);
    }
  }

  // 2. Reconcile standalone driveableRamps overlapping this chunk
  const currentRamps = new Set();
  for (let i = 0; i < driveableRamps.length; i++) {
    const r = driveableRamps[i];
    if (!r) continue;
    if (r.maxX <= minX || r.minX >= maxX || r.maxZ <= minZ || r.minZ >= maxZ) continue;
    currentRamps.add(r);
    if (!chunk.ramps.has(r)) {
      chunk.ramps.add(r);
      acquireRampRef(r);
    }
  }

  for (const r of chunk.ramps) {
    if (!currentRamps.has(r)) {
      chunk.ramps.delete(r);
      releaseRampRef(r);
    }
  }
}

function acquireBoxRef(box) {
  let entry = boxEntries.get(box);
  if (entry) {
    entry.refs++;
    return;
  }
  const collider = createStaticBoxOrRampCollider(box);
  if (collider) {
    boxEntries.set(box, { collider, refs: 1 });
  }
}

function releaseBoxRef(box) {
  const entry = boxEntries.get(box);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    world.removeCollider(entry.collider, false);
    boxEntries.delete(box);
  }
}

function acquireRampRef(ramp) {
  let entry = rampEntries.get(ramp);
  if (entry) {
    entry.refs++;
    return;
  }
  const collider = createRampWedgeCollider(ramp);
  if (collider) {
    rampEntries.set(ramp, { collider, refs: 1 });
  }
}

function releaseRampRef(ramp) {
  const entry = rampEntries.get(ramp);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    world.removeCollider(entry.collider, false);
    rampEntries.delete(ramp);
  }
}

// =============================================================================
// 4. COLLIDER BUILDERS (HEIGHTFIELD, BOXES, RAMP WEDGES, BOUNDS)
// =============================================================================

function buildTerrainChunkCollider(cx, cz) {
  const nrows = HF_SEGMENTS;
  const ncols = HF_SEGMENTS;
  const heights = new Float32Array((nrows + 1) * (ncols + 1));

  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;
  const step = CHUNK_SIZE / HF_SEGMENTS;

  let hasValidLand = false;

  // Rapier heightfields expect column-major layout: col * (nrows + 1) + row
  // where col runs along X and row runs along Z.
  for (let col = 0; col <= ncols; col++) {
    const wx = originX + col * step;
    for (let row = 0; row <= nrows; row++) {
      const wz = originZ + row * step;
      const h = terrainH(wx, wz);
      if (h > -90) {
        hasValidLand = true;
        heights[col * (nrows + 1) + row] = h;
      } else {
        heights[col * (nrows + 1) + row] = -99.0;
      }
    }
  }

  if (!hasValidLand) return null;

  const desc = RAPIER.ColliderDesc.heightfield(
    nrows,
    ncols,
    heights,
    { x: CHUNK_SIZE, y: 1.0, z: CHUNK_SIZE }
  )
    .setTranslation(originX + CHUNK_SIZE * 0.5, 0.0, originZ + CHUNK_SIZE * 0.5)
    .setFriction(0.85)
    .setRestitution(0.0);

  return world.createCollider(desc);
}

function createStaticBoxOrRampCollider(b) {
  if (b.ramp) {
    return createRampWedgeCollider(b);
  }

  const hx = (b.maxX - b.minX) * 0.5;
  const hy = (b.maxY - b.minY) * 0.5;
  const hz = (b.maxZ - b.minZ) * 0.5;
  if (hx <= 1e-4 || hy <= 1e-4 || hz <= 1e-4) return null;

  const cx = (b.minX + b.maxX) * 0.5;
  const cy = (b.minY + b.maxY) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;

  const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
    .setTranslation(cx, cy, cz)
    .setFriction(0.7)
    .setRestitution(0.0);

  return world.createCollider(desc);
}

/**
 * Builds an 8-vertex convex wedge prism for driveableRamps and ramp-tagged boxes
 * so vehicles smoothly ascend/descend instead of hitting an AABB wall.
 */
function createRampWedgeCollider(r) {
  const x0 = r.x0 ?? r.minX;
  const x1 = r.x1 ?? r.maxX;
  const z0 = r.z0 ?? r.minZ;
  const z1 = r.z1 ?? r.maxZ;
  const y0 = r.y0 ?? r.startY ?? r.minY ?? 0;
  const y1 = r.y1 ?? r.endY ?? r.maxY ?? 0;

  if (Math.abs(x1 - x0) <= 1e-4 || Math.abs(z1 - z0) <= 1e-4) return null;

  const baseY = Math.min(r.minY ?? Math.min(y0, y1), y0, y1) - 0.35;
  const axis = r.axis || 'z';

  let verts;
  if (axis === 'z') {
    verts = new Float32Array([
      x0, baseY, z0,
      x1, baseY, z0,
      x0, baseY, z1,
      x1, baseY, z1,
      x0, y0,    z0,
      x1, y0,    z0,
      x0, y1,    z1,
      x1, y1,    z1
    ]);
  } else {
    verts = new Float32Array([
      x0, baseY, z0,
      x0, baseY, z1,
      x1, baseY, z0,
      x1, baseY, z1,
      x0, y0,    z0,
      x0, y0,    z1,
      x1, y1,    z0,
      x1, y1,    z1
    ]);
  }

  const desc = RAPIER.ColliderDesc.convexHull(verts);
  if (!desc) return null;

  desc.setFriction(0.9).setRestitution(0.0);
  return world.createCollider(desc);
}

function syncSewerFloors() {
  if (!world || sewerColliders.size === sRects.length) return;
  for (let i = sewerColliders.size; i < sRects.length; i++) {
    const q = sRects[i];
    const hx = (q[1] - q[0]) * 0.5;
    const hz = (q[3] - q[2]) * 0.5;
    if (hx <= 0 || hz <= 0) continue;
    const desc = RAPIER.ColliderDesc.cuboid(hx, 0.25, hz)
      .setTranslation((q[0] + q[1]) * 0.5, SFY - 0.25, (q[2] + q[3]) * 0.5)
      .setFriction(0.8)
      .setRestitution(0.0);
    sewerColliders.set(i, world.createCollider(desc));
  }
}

function syncWorldBoundaries(force) {
  if (!world) return;
  const sig = `${WORLD_BOUNDS.minX}|${WORLD_BOUNDS.maxX}|${WORLD_BOUNDS.minZ}|${WORLD_BOUNDS.maxZ}`;
  if (!force && sig === lastBoundsSig) return;
  lastBoundsSig = sig;

  for (const col of boundaryColliders) {
    world.removeCollider(col, false);
  }
  boundaryColliders.length = 0;

  const { minX, maxX, minZ, maxZ } = WORLD_BOUNDS;
  const spanX = (maxX - minX) * 0.5 + 32;
  const spanZ = (maxZ - minZ) * 0.5 + 32;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const wallH = 120;
  const wallT = 8;

  const walls = [
    [minX - wallT, 40, cz, wallT, wallH, spanZ], // West
    [maxX + wallT, 40, cz, wallT, wallH, spanZ], // East
    [cx, 40, minZ - wallT, spanX, wallH, wallT], // North
    [cx, 40, maxZ + wallT, spanX, wallH, wallT]  // South
  ];

  for (const [wx, wy, wz, hx, hy, hz] of walls) {
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(wx, wy, wz)
      .setFriction(0.1)
      .setRestitution(0.15);
    boundaryColliders.push(world.createCollider(desc));
  }
}

// =============================================================================
// 5. VEHICLE & RIGID BODY HELPERS (FOR STEP 2: vehicles.js)
// =============================================================================

/** Convert Y-axis yaw (radians, matching worldkit.js / Three.js) to Rapier quaternion. */
export function yawToQuat(yaw) {
  const half = yaw * 0.5;
  return { x: 0.0, y: Math.sin(half), z: 0.0, w: Math.cos(half) };
}

/** Extract Y-axis yaw (radians) from a Rapier rotation quaternion. */
export function quatToYaw(q) {
  return Math.atan2(
    2.0 * (q.w * q.y + q.x * q.z),
    1.0 - 2.0 * (q.y * q.y + q.z * q.z)
  );
}

/**
 * Create a hybrid arcade-ready vehicle rigid body:
 * - Zero friction/restitution so lateral drift velocity is never damped by walls/ground
 * - Pitch/roll locked so sidewalks never flip the vehicle
 * - Supports switching between Dynamic (local/host) and KinematicPositionBased (remote MP)
 */
export function createVehicleBody({
  x = 0,
  y = 1,
  z = 0,
  yaw = 0,
  halfExtents = { x: 0.95, y: 0.55, z: 2.2 },
  mass = 1200,
  kinematic = false,
  streamColliders = true
} = {}) {
  if (!world) throw new Error('[physics] initPhysics() must resolve before creating bodies');

  const bodyDesc = (kinematic
    ? RAPIER.RigidBodyDesc.kinematicPositionBased()
    : RAPIER.RigidBodyDesc.dynamic()
  )
    .setTranslation(x, y, z)
    .setRotation(yawToQuat(yaw))
    .setLinearDamping(0.05)
    .setAngularDamping(2.5)
    .setCcdEnabled(true)
    .setCanSleep(false);

  const body = world.createRigidBody(bodyDesc);
  body.setEnabledRotations(false, true, false, true); // Yaw only — prevents curb flips

  const hx = halfExtents.x;
  const hy = halfExtents.y;
  const hz = halfExtents.z;
  const b1 = Math.min(hy * 0.24, 0.22);
  const b2 = Math.min(hy * 0.58, 0.52);
  const kx = Math.max(0.08, hx * 0.46);
  const kz = Math.max(0.08, hz * 0.44);
  const mx = Math.max(kx + 0.04, hx * 0.84);
  const mz = Math.max(kz + 0.04, hz * 0.80);
  const yBot = -hy;
  const yLow = -hy + b1;
  const yMid = -hy + b2;
  const yTop = hy;

  // 4-tier rounded keel hull glides over heightfield triangle seams without snagging
  const sledVerts = new Float32Array([
    -kx, yBot, -kz,
     kx, yBot, -kz,
    -kx, yBot,  kz,
     kx, yBot,  kz,
    -mx, yLow, -mz,
     mx, yLow, -mz,
    -mx, yLow,  mz,
     mx, yLow,  mz,
    -hx, yMid, -hz,
     hx, yMid, -hz,
    -hx, yMid,  hz,
     hx, yMid,  hz,
    -hx, yTop, -hz,
     hx, yTop, -hz,
    -hx, yTop,  hz,
     hx, yTop,  hz
  ]);

  const colliderDesc = (RAPIER.ColliderDesc.convexHull(sledVerts)
    || RAPIER.ColliderDesc.cuboid(hx, hy, hz))
    .setMass(mass)
    .setFriction(0.0)
    .setRestitution(0.0)
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

  const collider = world.createCollider(colliderDesc, body);

  const initYaw = quatToYaw(yawToQuat(yaw));
  const handle = {
    body,
    collider,
    streamColliders,
    prev: { x, y, z, yaw: initYaw },
    curr: { x, y, z, yaw: initYaw },
    _interp: { x, y, z, yaw: initYaw },
    getInterpolatedPose() {
      const t = body.translation();
      const rawYaw = quatToYaw(body.rotation());
      if (body.bodyType() !== RAPIER.RigidBodyType.Dynamic) {
        this._interp.x = t.x;
        this._interp.y = t.y;
        this._interp.z = t.z;
        this._interp.yaw = rawYaw;
        return this._interp;
      }
      const a = renderAlpha;
      this._interp.x = this.prev.x + (this.curr.x - this.prev.x) * a;
      this._interp.y = this.prev.y + (this.curr.y - this.prev.y) * a;
      this._interp.z = this.prev.z + (this.curr.z - this.prev.z) * a;
      let dy = this.curr.yaw - this.prev.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      this._interp.yaw = this.prev.yaw + dy * a;
      return this._interp;
    },
    setKinematic(isKin) {
      const targetType = isKin
        ? RAPIER.RigidBodyType.KinematicPositionBased
        : RAPIER.RigidBodyType.Dynamic;
      if (body.bodyType() !== targetType) {
        body.setBodyType(targetType, true);
        if (!isKin) body.setEnabledRotations(false, true, false, true);
      }
    },
    destroy() {
      trackedBodies.delete(handle);
      if (world && body) {
        world.removeRigidBody(body);
      }
    }
  };

  trackedBodies.add(handle);
  return handle;
}

/**
 * Force physics chunk streaming around a position (for teleports/meteor landing).
 * Call after instantly moving the player/vehicle to avoid a frame of missing colliders.
 */
export function forceChunkUpdateAt(x, z) {
  if (!world) return;
  updatePhysicsChunks([{ x, z }]);
}

/**
 * Cast a downward ray to probe exact Rapier surface height and normal
 * (useful for wheel ground contact, slope pitch/roll visuals, and shadow drop).
 */
let _groundRay = null;
export function raycastGround(x, y, z, maxDist = 4.0, excludeCollider = null) {
  if (!world) return null;
  // one reusable Ray: this runs several times per driven vehicle every frame (no per-call allocation)
  if (!_groundRay) _groundRay = new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 });
  const ray = _groundRay;
  ray.origin.x = x; ray.origin.y = y; ray.origin.z = z;
  const hit = world.castRayAndGetNormal(
    ray,
    maxDist,
    true,
    undefined,
    undefined,
    excludeCollider || undefined
  );
  if (!hit) return null;
  return {
    distance: hit.timeOfImpact,
    y: y - hit.timeOfImpact,
    normal: hit.normal,
    collider: hit.collider
  };
}

/**
 * Compute half-extents for a vehicle collider from its dimensions.
 * The collider is a cuboid centered at the body origin.
 * We position the body so its bottom sits at wheel/ground level (v.y).
 */
export function computeVehicleHalfExtents(v) {
  const scale = v.carScale || 1;
  const hw = (v.isBus ? 1.20 : v.isTank ? 1.62 : (v.isSemiTruck || v.isTrailer) ? 1.26 : v.isMotorcycle ? 0.45 : 1.06) * scale;
  const hl = (v.isBus ? 4.40 : v.isTank ? 2.90 : v.isSemiTruck ? 4.20 : v.isTrailer ? 6.30 : v.isMotorcycle ? 1.10 : 2.30) * scale;
  const hh = (v.isBus ? 1.55 : v.isTank ? 1.10 : v.isSemiTruck ? 1.80 : v.isTrailer ? 2.00 : v.isMotorcycle ? 0.65 : 0.95) * scale;
  return { x: hw, y: hh, z: hl };
}

/**
 * Estimate vehicle mass for physics from its type and scale.
 */
export function estimateVehicleMass(v) {
  if (v.isTank) return 19000;
  if (v.isSemiTruck) return 9500;
  if (v.isTrailer) return 8500;
  if (v.isBus) return 11500;
  if (v.isMotorcycle) return 330;
  if (v.isSupercar) return 1480;
  return 1580;
}
