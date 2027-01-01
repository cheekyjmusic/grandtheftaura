// =============================================================================
// physics.js — Grand Theft Aura · RAPIER 3D WORLD & COLLIDER STREAMER
//
// Bridges worldkit.js / state.js static geometry into a fixed-timestep
// RAPIER.World without altering existing worldBoxes, ramps, or Three.js transforms.
// =============================================================================
import RAPIER from '@dimforge/rapier3d-compat';
import { CELL_SIZE, colliderCell } from './worldkit.js';
import {
  driveableRamps, player, SFY, sRects, terrainH, WORLD_BOUNDS
} from './state.js';

const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.1;
const MAX_SUBSTEPS = 4;

const CHUNK_SIZE = CELL_SIZE; // 32m — aligns 1:1 with worldkit.js spatial grid
const HF_SEGMENTS = 24;       // ~1.33m terrain sample resolution per chunk
const STREAM_RADIUS_CHUNKS = 2; // 5x5 chunks (160m x 160m) active around focus points
const MAX_NEW_CHUNKS_PER_STEP = 4;

let rapierReadyPromise = null;
let world = null;
let eventQueue = null;
let accumulator = 0;
let renderAlpha = 1;
let lastSolidsSig = null;
let solidsDirtyForced = false;
const _neededChunks = new Set();
const _currentBoxes = new Set();
const _currentRamps = new Set();
const _hfHeights = new Float32Array((HF_SEGMENTS + 1) * (HF_SEGMENTS + 1));

export function markWorldSolidsDirty() {
  solidsDirtyForced = true;
}

function rampGeomSig(r) {
  let s = r.axis === 'x' ? 0x33cc : 0xcc33;
  s = ((s << 5) - s + (((r.x0 ?? r.minX ?? 0) * 16) | 0)) | 0;
  s = ((s << 5) - s + (((r.x1 ?? r.maxX ?? 0) * 16) | 0)) | 0;
  s = ((s << 5) - s + (((r.z0 ?? r.minZ ?? 0) * 16) | 0)) | 0;
  s = ((s << 5) - s + (((r.z1 ?? r.maxZ ?? 0) * 16) | 0)) | 0;
  s = ((s << 5) - s + (((r.y0 ?? r.startY ?? r.minY ?? 0) * 16) | 0)) | 0;
  s = ((s << 5) - s + (((r.y1 ?? r.endY ?? r.maxY ?? 0) * 16) | 0)) | 0;
  return s;
}

function boxGeomSig(b) {
  let s = (b.ramp ? 73856093 : 0) ^ (b.lampPost ? 19349663 : 0);
  s = ((s << 5) - s + ((b.minX * 16) | 0)) | 0;
  s = ((s << 5) - s + ((b.maxX * 16) | 0)) | 0;
  s = ((s << 5) - s + ((b.minY * 16) | 0)) | 0;
  s = ((s << 5) - s + ((b.maxY * 16) | 0)) | 0;
  s = ((s << 5) - s + ((b.minZ * 16) | 0)) | 0;
  s = ((s << 5) - s + ((b.maxZ * 16) | 0)) | 0;
  if (b.ramp) {
    s = ((s << 5) - s + rampGeomSig(b)) | 0;
  }
  return s;
}

// Check mutable geometry only where physics bodies can interact with it.
// Newly streamed cells reconcile from current data on first load.
function cellSignature(boxes) {
  let sig = boxes.length;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    const value = box.dead || box.lampPost ? 0 : boxGeomSig(box);
    sig = (Math.imul(sig, 31) + value + (box.order || 0)) | 0;
  }
  return sig;
}

function computeSolidsSig() {
  let sig = driveableRamps.length;
  for (let i = 0; i < driveableRamps.length; i++) {
    const r = driveableRamps[i];
    if (!r || r.dead) {
      sig ^= (i + 1) * 19349663;
    } else {
      sig = ((sig << 5) - sig + rampGeomSig(r)) | 0;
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
let lastSewerSig = null;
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
    rapierReadyPromise = RAPIER.init().catch((err) => {
      rapierReadyPromise = null;
      throw err;
    });
  }
  await rapierReadyPromise;

  if (!world) {
    const safeGrav = Number.isFinite(gravityY) ? gravityY : -24;
    world = new RAPIER.World({ x: 0.0, y: safeGrav, z: 0.0 });
    eventQueue = new RAPIER.EventQueue(true);
    syncWorldBoundaries(true);
    syncSewerFloors(true);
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
  lastSewerSig = null;

  for (const col of boundaryColliders) {
    world.removeCollider(col, false);
  }
  boundaryColliders.length = 0;
  lastBoundsSig = '';

  for (const handle of trackedBodies) {
    if (handle.body) world.removeRigidBody(handle.body);
    handle.destroyed = true;
    handle.body = null;
    handle.collider = null;
  }
  trackedBodies.clear();
  _neededChunks.clear();
  _currentBoxes.clear();
  _currentRamps.clear();
  eventQueue?.clear?.();

  accumulator = 0;
  renderAlpha = 1;
  lastSolidsSig = null;
  solidsDirtyForced = false;
  syncWorldBoundaries(true);
  syncSewerFloors(true);
}

/**
 * Dispose the Rapier WASM world and event queue cleanly on teardown/HMR.
 */
export function disposePhysics() {
  if (!world) return;
  for (const handle of trackedBodies) {
    handle.destroyed = true;
    handle.body = null;
    handle.collider = null;
  }
  trackedBodies.clear();
  activeChunks.clear();
  boxEntries.clear();
  rampEntries.clear();
  sewerColliders.clear();
  boundaryColliders.length = 0;
  _neededChunks.clear();
  _currentBoxes.clear();
  _currentRamps.clear();
  lastSewerSig = null;
  lastBoundsSig = '';
  lastSolidsSig = null;
  solidsDirtyForced = false;
  accumulator = 0;
  renderAlpha = 1;
  try { eventQueue?.free?.(); } catch { /* ignore */ }
  eventQueue = null;
  try { world.free?.(); } catch { /* ignore */ }
  world = null;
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
  syncSewerFloors(false);
  updatePhysicsChunks(extraFocusPoints, MAX_NEW_CHUNKS_PER_STEP);

  const clampedDt = Math.min(Math.max(0, dt || 0), MAX_FRAME_DT);
  accumulator += clampedDt;

  let steps = 0;
  while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
    for (const handle of trackedBodies) {
      if (handle.destroyed || !handle.body || handle.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) continue;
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
      if (handle.destroyed || !handle.body || handle.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) continue;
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
  if (steps === MAX_SUBSTEPS && accumulator >= FIXED_DT) {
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

function updatePhysicsChunks(extraFocusPoints, maxNewChunks = Infinity, sortX = player?.x, sortZ = player?.z, focus = player) {
  const needed = _neededChunks;
  needed.clear();

  const markAround = (x, z) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const ccx = chunkCoord(x);
    const ccz = chunkCoord(z);
    if (Math.abs(ccx) > 32760 || Math.abs(ccz) > 32760) return;
    for (let dx = -STREAM_RADIUS_CHUNKS; dx <= STREAM_RADIUS_CHUNKS; dx++) {
      for (let dz = -STREAM_RADIUS_CHUNKS; dz <= STREAM_RADIUS_CHUNKS; dz++) {
        needed.add(chunkKey(ccx + dx, ccz + dz));
      }
    }
  };

  markAround(focus?.x, focus?.z);

  if (Array.isArray(extraFocusPoints)) {
    for (let i = 0; i < extraFocusPoints.length; i++) {
      const pt = extraFocusPoints[i];
      if (pt) markAround(pt.x, pt.z);
    }
  }

  for (const handle of trackedBodies) {
    if (handle.destroyed || !handle.body || !handle.streamColliders) continue;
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

  // Reconcile loaded chunks now; build missing terrain colliders in bounded batches.
  const missing = [];
  for (const key of needed) {
    const chunk = activeChunks.get(key);
    if (!chunk) {
      missing.push(key);
    } else {
      const boxes = colliderCell(chunk.cx, chunk.cz);
      const sig = cellSignature(boxes);
      if (solidsDirty || sig !== chunk.boxSig || boxes !== chunk.bucket) {
        reconcileChunkSolids(chunk, boxes, sig);
      }
    }
  }

  if (missing.length > maxNewChunks && Number.isFinite(sortX) && Number.isFinite(sortZ)) {
    missing.sort((a, b) => {
      const ax = ((a >>> 16) - 32768 + 0.5) * CHUNK_SIZE - sortX;
      const az = ((a & 0xffff) - 32768 + 0.5) * CHUNK_SIZE - sortZ;
      const bx = ((b >>> 16) - 32768 + 0.5) * CHUNK_SIZE - sortX;
      const bz = ((b & 0xffff) - 32768 + 0.5) * CHUNK_SIZE - sortZ;
      return ax * ax + az * az - (bx * bx + bz * bz);
    });
  }

  const loadCount = Math.min(missing.length, maxNewChunks);
  for (let i = 0; i < loadCount; i++) {
    const key = missing[i];
    const cx = (key >>> 16) - 32768;
    const cz = (key & 0xffff) - 32768;
    activeChunks.set(key, loadChunk(cx, cz));
  }
}

// Cover the initial player neighborhood incrementally before gameplay.
// Avoid stepping Rapier or advancing timers during the loading screen.
export async function prepareSpawnPhysics(slice, focus = player) {
  if (!world) return;
  syncWorldBoundaries(false);
  syncSewerFloors(false);
  const total = (2 * STREAM_RADIUS_CHUNKS + 1) ** 2;
  for (let i = 0; i < total; i += MAX_NEW_CHUNKS_PER_STEP) {
    updatePhysicsChunks([], MAX_NEW_CHUNKS_PER_STEP, focus.x, focus.z, focus);
    await slice();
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
function reconcileChunkSolids(chunk, candidates = colliderCell(chunk.cx, chunk.cz), sig = cellSignature(candidates)) {
  chunk.bucket = candidates;
  chunk.boxSig = sig;
  const minX = chunk.cx * CHUNK_SIZE;
  const maxX = minX + CHUNK_SIZE;
  const minZ = chunk.cz * CHUNK_SIZE;
  const maxZ = minZ + CHUNK_SIZE;
  const currentBoxes = _currentBoxes;
  currentBoxes.clear();

  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    if (!b || b.dead || b.lampPost) continue;
    if (b.maxX <= minX || b.minX >= maxX || b.maxZ <= minZ || b.minZ >= maxZ) continue;
    currentBoxes.add(b.physicsSurface ?? b);
  }

  // 2. Reconcile standalone driveableRamps overlapping this chunk
  const currentRamps = _currentRamps;
  currentRamps.clear();

  for (let i = 0; i < driveableRamps.length; i++) {
    const r = driveableRamps[i];
    if (!r || r.dead) continue;
    const rx0 = r.x0 ?? r.minX;
    const rx1 = r.x1 ?? r.maxX;
    const rz0 = r.z0 ?? r.minZ;
    const rz1 = r.z1 ?? r.maxZ;
    if (!(Number.isFinite(rx0) && Number.isFinite(rx1) && Number.isFinite(rz0) && Number.isFinite(rz1))) continue;
    const rMinX = Math.min(rx0, rx1);
    const rMaxX = Math.max(rx0, rx1);
    const rMinZ = Math.min(rz0, rz1);
    const rMaxZ = Math.max(rz0, rz1);
    if (rMaxX <= minX || rMinX >= maxX || rMaxZ <= minZ || rMinZ >= maxZ) continue;
    if (r.physicsSurface) {
      currentBoxes.add(r.physicsSurface);
      continue;
    }
    const rSig = rampGeomSig(r);
    currentRamps.add(r);
    if (!chunk.ramps.has(r)) {
      chunk.ramps.add(r);
      acquireRampRef(r, rSig);
    } else {
      refreshRampEntry(r, rSig);
    }
  }

  // A deck may span several cells and include both ramps and boxes.
  for (const b of currentBoxes) {
    if (!chunk.boxes.has(b)) {
      chunk.boxes.add(b);
      acquireBoxRef(b);
    } else {
      refreshBoxEntry(b, boxGeomSig(b));
    }
  }
  for (const b of chunk.boxes) {
    if (!currentBoxes.has(b) || b.dead) {
      chunk.boxes.delete(b);
      releaseBoxRef(b);
    }
  }
  currentBoxes.clear();

  for (const r of chunk.ramps) {
    if (!currentRamps.has(r) || r.dead) {
      chunk.ramps.delete(r);
      releaseRampRef(r);
    }
  }
  currentRamps.clear();
}

function acquireBoxRef(box, sig = boxGeomSig(box)) {
  const entry = boxEntries.get(box);
  if (entry) {
    entry.refs++;
    return;
  }
  const collider = createStaticBoxOrRampCollider(box);
  if (collider) {
    boxEntries.set(box, { collider, refs: 1, sig });
  }
}

function refreshBoxEntry(box, sig) {
  const entry = boxEntries.get(box);
  if (!entry || entry.sig === sig) return;
  if (entry.collider) world.removeCollider(entry.collider, false);
  entry.collider = createStaticBoxOrRampCollider(box);
  entry.sig = sig;
}

function releaseBoxRef(box) {
  const entry = boxEntries.get(box);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    if (entry.collider) world.removeCollider(entry.collider, false);
    boxEntries.delete(box);
  }
}

function acquireRampRef(ramp, sig = rampGeomSig(ramp)) {
  const entry = rampEntries.get(ramp);
  if (entry) {
    entry.refs++;
    return;
  }
  const collider = createRampWedgeCollider(ramp);
  if (collider) {
    rampEntries.set(ramp, { collider, refs: 1, sig });
  }
}

function refreshRampEntry(ramp, sig) {
  const entry = rampEntries.get(ramp);
  if (!entry || entry.sig === sig) return;
  if (entry.collider) world.removeCollider(entry.collider, false);
  entry.collider = createRampWedgeCollider(ramp);
  entry.sig = sig;
}

function releaseRampRef(ramp) {
  const entry = rampEntries.get(ramp);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    if (entry.collider) world.removeCollider(entry.collider, false);
    rampEntries.delete(ramp);
  }
}

// =============================================================================
// 4. COLLIDER BUILDERS (HEIGHTFIELD, BOXES, RAMP WEDGES, BOUNDS)
// =============================================================================

function buildTerrainChunkCollider(cx, cz) {
  const nrows = HF_SEGMENTS;
  const ncols = HF_SEGMENTS;
  const heights = _hfHeights;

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
      if (Number.isFinite(h) && h > -90) {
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
    { x: CHUNK_SIZE, y: 1.0, z: CHUNK_SIZE },
    RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES
  )
    .setTranslation(originX + CHUNK_SIZE * 0.5, 0.0, originZ + CHUNK_SIZE * 0.5)
    .setFriction(0.85)
    .setRestitution(0.0);

  return world.createCollider(desc);
}

function createStaticBoxOrRampCollider(b) {
  if (b.vertices && b.indices) {
    // Long, thin cuboids can generate spurious lateral impulses at speed.
    const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(b.vertices),
      new Uint32Array(b.indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
    return world.createCollider(desc.setFriction(.7).setRestitution(0));
  }
  if (b.ramp) {
    return createRampWedgeCollider(b);
  }

  if (!(Number.isFinite(b.minX) && Number.isFinite(b.maxX)
    && Number.isFinite(b.minY) && Number.isFinite(b.maxY)
    && Number.isFinite(b.minZ) && Number.isFinite(b.maxZ))) return null;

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

  if (!(Number.isFinite(x0) && Number.isFinite(x1) && Number.isFinite(z0) && Number.isFinite(z1)
    && Number.isFinite(y0) && Number.isFinite(y1))) return null;
  if (Math.abs(x1 - x0) <= 1e-4 || Math.abs(z1 - z0) <= 1e-4) return null;

  const rawMinY = Number.isFinite(r.minY) ? r.minY : Math.min(y0, y1);
  const baseY = Math.min(rawMinY, y0, y1) - 0.35;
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

function syncSewerFloors(force = false) {
  if (!world) return;
  let sig = sRects.length | 0;
  for (let i = 0; i < sRects.length; i++) {
    const q = sRects[i];
    if (!q || q.length < 4) {
      sig ^= (i + 1) * 40503;
      continue;
    }
    sig = ((sig << 5) - sig + ((q[0] * 16) | 0)) | 0;
    sig = ((sig << 5) - sig + ((q[1] * 16) | 0)) | 0;
    sig = ((sig << 5) - sig + ((q[2] * 16) | 0)) | 0;
    sig = ((sig << 5) - sig + ((q[3] * 16) | 0)) | 0;
  }
  if (!force && sig === lastSewerSig) return;
  lastSewerSig = sig;

  for (const col of sewerColliders.values()) {
    world.removeCollider(col, false);
  }
  sewerColliders.clear();

  for (let i = 0; i < sRects.length; i++) {
    const q = sRects[i];
    if (!q || q.length < 4) continue;
    if (!(Number.isFinite(q[0]) && Number.isFinite(q[1]) && Number.isFinite(q[2]) && Number.isFinite(q[3]))) continue;
    const minX = Math.min(q[0], q[1]);
    const maxX = Math.max(q[0], q[1]);
    const minZ = Math.min(q[2], q[3]);
    const maxZ = Math.max(q[2], q[3]);
    const hx = (maxX - minX) * 0.5;
    const hz = (maxZ - minZ) * 0.5;
    if (hx <= 1e-4 || hz <= 1e-4) continue;
    const desc = RAPIER.ColliderDesc.cuboid(hx, 0.25, hz)
      .setTranslation((minX + maxX) * 0.5, SFY - 0.25, (minZ + maxZ) * 0.5)
      .setFriction(0.8)
      .setRestitution(0.0);
    sewerColliders.set(i, world.createCollider(desc));
  }
}

function syncWorldBoundaries(force) {
  if (!world) return;
  const { minX, maxX, minZ, maxZ } = WORLD_BOUNDS;
  if (!(Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minZ) && Number.isFinite(maxZ)
    && maxX > minX && maxZ > minZ)) return;
  const sig = `${minX}|${maxX}|${minZ}|${maxZ}`;
  if (!force && sig === lastBoundsSig) return;
  lastBoundsSig = sig;

  for (const col of boundaryColliders) {
    world.removeCollider(col, false);
  }
  boundaryColliders.length = 0;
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

  const sx = Number.isFinite(x) ? x : 0;
  const sy = Number.isFinite(y) ? y : 1;
  const sz = Number.isFinite(z) ? z : 0;
  const syaw = Number.isFinite(yaw) ? yaw : 0;
  const hx = Math.max(0.05, Number.isFinite(halfExtents?.x) ? halfExtents.x : 0.95);
  const hy = Math.max(0.05, Number.isFinite(halfExtents?.y) ? halfExtents.y : 0.55);
  const hz = Math.max(0.05, Number.isFinite(halfExtents?.z) ? halfExtents.z : 2.2);
  const safeMass = Math.max(1, Number.isFinite(mass) ? mass : 1200);

  const bodyDesc = (kinematic
    ? RAPIER.RigidBodyDesc.kinematicPositionBased()
    : RAPIER.RigidBodyDesc.dynamic()
  )
    .setTranslation(sx, sy, sz)
    .setRotation(yawToQuat(syaw))
    .setLinearDamping(0.05)
    .setAngularDamping(2.5)
    .setCcdEnabled(true)
    .setCanSleep(false);

  const body = world.createRigidBody(bodyDesc);
  body.setEnabledRotations(false, true, false, true); // Yaw only — prevents curb flips

  const b1 = Math.min(hy * 0.24, 0.22);
  const b2 = Math.min(hy * 0.58, 0.52);
  const kx = Math.min(hx * 0.72, Math.max(0.04, hx * 0.46));
  const kz = Math.min(hz * 0.72, Math.max(0.04, hz * 0.44));
  const mx = Math.min(hx * 0.96, Math.max(kx + Math.min(0.04, hx * 0.15), hx * 0.84));
  const mz = Math.min(hz * 0.96, Math.max(kz + Math.min(0.04, hz * 0.15), hz * 0.80));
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
    .setMass(safeMass)
    .setFriction(0.0)
    // Tire forces already supply grip. The default average adds road drag twice.
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
    .setRestitution(0.0)
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

  const collider = world.createCollider(colliderDesc, body);

  const initYaw = quatToYaw(yawToQuat(syaw));
  const handle = {
    body,
    collider,
    destroyed: false,
    streamColliders,
    prev: { x: sx, y: sy, z: sz, yaw: initYaw },
    curr: { x: sx, y: sy, z: sz, yaw: initYaw },
    _interp: { x: sx, y: sy, z: sz, yaw: initYaw },
    syncPose() {
      if (handle.destroyed || !handle.body) return handle._interp;
      const t = handle.body.translation();
      const yNow = quatToYaw(handle.body.rotation());
      handle.prev.x = handle.curr.x = handle._interp.x = t.x;
      handle.prev.y = handle.curr.y = handle._interp.y = t.y;
      handle.prev.z = handle.curr.z = handle._interp.z = t.z;
      handle.prev.yaw = handle.curr.yaw = handle._interp.yaw = yNow;
      return handle._interp;
    },
    getInterpolatedPose() {
      if (handle.destroyed || !handle.body) return handle._interp;
      if (handle.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) {
        const t = handle.body.translation();
        handle._interp.x = t.x;
        handle._interp.y = t.y;
        handle._interp.z = t.z;
        handle._interp.yaw = quatToYaw(handle.body.rotation());
        return handle._interp;
      }
      const a = renderAlpha;
      handle._interp.x = handle.prev.x + (handle.curr.x - handle.prev.x) * a;
      handle._interp.y = handle.prev.y + (handle.curr.y - handle.prev.y) * a;
      handle._interp.z = handle.prev.z + (handle.curr.z - handle.prev.z) * a;
      let dy = handle.curr.yaw - handle.prev.yaw;
      dy = Number.isFinite(dy) ? dy % (2 * Math.PI) : 0;
      if (dy > Math.PI) dy -= Math.PI * 2;
      if (dy < -Math.PI) dy += Math.PI * 2;
      handle._interp.yaw = handle.prev.yaw + dy * a;
      return handle._interp;
    },
    setKinematic(isKin) {
      if (handle.destroyed || !handle.body) return;
      const targetType = isKin
        ? RAPIER.RigidBodyType.KinematicPositionBased
        : RAPIER.RigidBodyType.Dynamic;
      if (handle.body.bodyType() !== targetType) {
        handle.body.setBodyType(targetType, true);
        if (!isKin) {
          handle.body.setEnabledRotations(false, true, false, true);
          handle.syncPose();
        }
      }
    },
    destroy() {
      if (handle.destroyed) return;
      handle.destroyed = true;
      trackedBodies.delete(handle);
      if (world && handle.body) {
        world.removeRigidBody(handle.body);
      }
      handle.body = null;
      handle.collider = null;
    }
  };

  trackedBodies.add(handle);
  return handle;
}

/**
 * Force physics chunk streaming around a position (for teleports/meteor landing).
 * Call after instantly moving the player/vehicle to avoid a frame of missing colliders.
 */
export function forceChunkUpdateAt(x, z, maxNewChunks = 25) {
  if (!world || !Number.isFinite(x) || !Number.isFinite(z)) return;
  const limit = (Number.isFinite(maxNewChunks) && maxNewChunks > 0) ? maxNewChunks : 25;
  updatePhysicsChunks([{ x, z }], limit, x, z);
}

/**
 * Cast a downward ray to probe exact Rapier surface height and normal
 * (useful for wheel ground contact, slope pitch/roll visuals, and shadow drop).
 */
let _groundRay = null;
export function raycastGround(x, y, z, maxDist = 4.0, excludeCollider = null) {
  if (!world || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
    || !Number.isFinite(maxDist) || maxDist <= 0) return null;
  // one reusable Ray: this runs several times per driven vehicle every frame (no per-call allocation)
  if (!_groundRay) _groundRay = new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 });
  const ray = _groundRay;
  ray.origin.x = x; ray.origin.y = y; ray.origin.z = z;
  ray.dir.x = 0; ray.dir.y = -1; ray.dir.z = 0;
  const filterFlags = RAPIER.QueryFilterFlags ? RAPIER.QueryFilterFlags.EXCLUDE_SENSORS : undefined;
  const hit = world.castRayAndGetNormal(
    ray,
    maxDist,
    true,
    filterFlags,
    undefined,
    excludeCollider || undefined
  );
  if (!hit) return null;
  const rawN = hit.normal;
  const nLenSq = rawN ? (rawN.x * rawN.x + rawN.y * rawN.y + rawN.z * rawN.z) : 0;
  let normal;
  if (nLenSq > 1e-6 && Number.isFinite(nLenSq)) {
    const inv = 1 / Math.sqrt(nLenSq);
    normal = { x: rawN.x * inv, y: rawN.y * inv, z: rawN.z * inv };
  } else {
    normal = { x: 0, y: 1, z: 0 };
  }
  return {
    distance: hit.timeOfImpact,
    y: y - hit.timeOfImpact,
    normal,
    collider: hit.collider
  };
}

/**
 * Compute half-extents for a vehicle collider from its dimensions.
 * The collider is a cuboid centered at the body origin.
 * We position the body so its bottom sits at wheel/ground level (v.y).
 */
export function computeVehicleHalfExtents(v) {
  if (v?.model === 'ambulance') return { x: 1.18, y: 1.32, z: 3.36 };
  const safe = v || {};
  const scale = (Number.isFinite(safe.carScale) && safe.carScale > 0) ? safe.carScale : 1;
  const hw = (safe.isBicycle ? 0.16 : safe.isBus ? 1.20 : safe.isTank ? 1.62 : (safe.isSemiTruck || safe.isTrailer) ? 1.26 : safe.isMotorcycle ? 0.45 : 1.06) * scale;
  const hl = (safe.isBicycle ? 0.72 : safe.isBus ? 4.40 : safe.isTank ? 2.90 : safe.isSemiTruck ? 4.20 : safe.isTrailer ? 6.30 : safe.isMotorcycle ? 1.10 : 2.30) * scale;
  const hh = (safe.isBicycle ? 0.20 : safe.isBus ? 1.55 : safe.isTank ? 1.10 : safe.isSemiTruck ? 1.80 : safe.isTrailer ? 2.00 : safe.isMotorcycle ? 0.65 : 0.95) * scale;
  return { x: hw, y: hh, z: hl };
}

/**
 * Estimate vehicle mass for physics from its type and scale.
 */
export function estimateVehicleMass(v) {
  if (v?.model === 'ambulance') return 3400;
  const scale = (Number.isFinite(v?.carScale) && v.carScale > 0)
    ? Math.min(Math.max(v.carScale, 0.25), 4)
    : 1;
  const scaleMul = scale * scale * scale;
  let base = 1580;
  if (v?.isTank) base = 19000;
  else if (v?.isSemiTruck) base = 9500;
  else if (v?.isTrailer) base = 8500;
  else if (v?.isBus) base = 11500;
  else if (v?.isMotorcycle) base = 330;
  else if (v?.isSupercar) base = 1480;
  return Math.round(base * scaleMul);
}
