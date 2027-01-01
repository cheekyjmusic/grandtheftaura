import { prepareTerrainLod } from './terrainLod.js';
import { addMaterialEffect } from './gpu.js';
import { blendTerrain } from './gpuWorld/terrain.js';
import { microdepth } from './gpuWorld/surfaces.js';
import { loadTexture } from './assets.js';
import { finishRockGeometry, fractureTexture, stoneMaterial, stoneReliefGLSL } from './rock.js';
import { airFogUniforms, waterAir } from './renderDistance.js';
import { shaderMaterial } from './water/gpu.js';
import { clearCover, coverRect, roadAt } from './groundCover.js';
import * as THREE from 'three';
import { levelData, terrainHeightOffset } from './levelData.js';
import {
  AHC, I88, ahRz, fbm, hooks, mapShapes, riverX, roadC, sstep,
  hillsH, terrainBaseH, terrainH, terrainHRaw, waterZones
} from './state.js';
import { makeMat, scene, sunLight, worldRoot } from './engine.js';
import {
  OCEAN_HIGHLIGHT, buildOceanSeabed, createWaterSurface, getOceanBedY, registerFloatingProp, waterBodies
} from './water.js';
import {
  addSolidBox, addRamp, groundMat, groundTexture, makeBox, registerBuilder,
  resolveMat, rngFor
} from './worldkit.js';
import { spawnParticles } from './items.js';
import { barkMaterial } from './worldObjects/foliage.js';
import { plankMaterial } from './worldObjects/planks.js';
import { weatherUniforms } from './weather.js';
import PLAN from './worldPlan.js';

// ============================================================================
// Terrain height sampling cache (lazy, per-region tiles)
// ----------------------------------------------------------------------------
// terrainH() sits on the physics/AI hot path (support floors, horizontal
// collisions, animal footing, grass). The underlying fbm/ridge noise is costly,
// so all RUNTIME queries route through this tile cache while mesh generation
// and exact-height callers use terrainHRaw(). Tiles fill on first touch and are
// never invalidated (terrain is static); the cache is only cleared on rebuild.
// Near-flat city plates use a coarse 4 m grid; slope-heavy biomes use 1 m so
// bilinear interpolation never sinks feet on steep ground.
// ============================================================================

const TILE_SIZE = 64;            // metres covered by one cached tile
const TILE_STEEP_CELLS = 64;     // 1 m grid — slope-heavy terrain (foot safety)
const TILE_STD_CELLS = 32;       // 2 m grid — default
const TILE_FLAT_CELLS = 16;      // 4 m grid — near-flat city plates
const TILE_CACHE_MAX = 512;      // LRU cap so memory stays bounded
const TILE_KEY_BIAS = 32768;

const heightTileCache = new Map();   // key -> tile ; insertion order == LRU order

function tileKey(tx, tz) {
  return (tx + TILE_KEY_BIAS) * 65536 + (tz + TILE_KEY_BIAS);
}

// Pick grid resolution from the tile centre: flat city plates vs. steep ground.
function tileCellsAt(tx, tz) {
  const cx = tx * TILE_SIZE + TILE_SIZE * 0.5;
  const cz = tz * TILE_SIZE + TILE_SIZE * 0.5;
  if (PLAN.landSDF(cx, cz) < -70) return TILE_FLAT_CELLS;      // open sea
  if (cx > -620 && cx < 520 && ((cz < -180 && cz > -600) || cz > 1310 && cz < 1980)) return TILE_STEEP_CELLS;
  if (cx > -600 && cx < 150 && cz > -560 && cz < 150) return TILE_FLAT_CELLS; // Sunnyvale plain
  if (cx > -330 && cx < 880 && cz > 1290 && cz < 1860) return TILE_FLAT_CELLS;  // Los Aura plain
  if (cx > 100 && cx < 300 && cz > -585 && cz < 108) return TILE_STEEP_CELLS;
  if (cx > -196 && cx < 248 && cz > -172 && cz < 108) return TILE_FLAT_CELLS;
  const steep = (cx < -196 + PLAN.HILLS_DX && cx > -600 + PLAN.HILLS_DX && cz > -502 && cz < 172) ||
                cz <= -172 ||
                (cx >= -1180 + PLAN.HILLS_DX && cx <= -530 + PLAN.HILLS_DX && cz >= -637 && cz <= -410);
  return steep ? TILE_STEEP_CELLS : TILE_STD_CELLS;
}

function buildHeightTile(tx, tz) {
  const cells = tileCellsAt(tx, tz);
  const stride = cells + 1;
  const step = TILE_SIZE / cells;
  const originX = tx * TILE_SIZE;
  const originZ = tz * TILE_SIZE;
  const data = new Float32Array(stride * stride);
  // A single distant query used to force all 4225 vertices in a tile.
  data.fill(NaN);
  return { data, cells, stride, step, originX, originZ };
}

let lastTileKey, lastTile;
function getHeightTile(tx, tz) {
  const key = tileKey(tx, tz);
  if (key === lastTileKey) return lastTile;
  const hit = heightTileCache.get(key);
  if (hit !== undefined) {
    // Refresh LRU position (delete + reinsert moves it to the newest end).
    heightTileCache.delete(key);
    heightTileCache.set(key, hit);
    lastTileKey = key;
    return lastTile = hit;
  }
  const tile = buildHeightTile(tx, tz);
  heightTileCache.set(key, tile);
  if (heightTileCache.size > TILE_CACHE_MAX) {
    heightTileCache.delete(heightTileCache.keys().next().value);
  }
  lastTileKey = key;
  return lastTile = tile;
}

/** Cached terrain height with bilinear interpolation. Runtime hot path. */
export function sampleTerrainCached(x, z) {
  const tile = getHeightTile(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE));
  let fx = (x - tile.originX) / tile.step;
  let fz = (z - tile.originZ) / tile.step;
  if (fx < 0) fx = 0; else if (fx > tile.cells) fx = tile.cells;
  if (fz < 0) fz = 0; else if (fz > tile.cells) fz = tile.cells;
  const i = Math.min(tile.cells - 1, fx | 0);
  const j = Math.min(tile.cells - 1, fz | 0);
  const u = fx - i, v = fz - j;
  const s = tile.stride, d = tile.data;
  const at=j*s+i;
  if(Number.isNaN(d[at]))d[at]=terrainHRaw(tile.originX+i*tile.step,tile.originZ+j*tile.step);
  if(Number.isNaN(d[at+1]))d[at+1]=terrainHRaw(tile.originX+(i+1)*tile.step,tile.originZ+j*tile.step);
  if(Number.isNaN(d[at+s]))d[at+s]=terrainHRaw(tile.originX+i*tile.step,tile.originZ+(j+1)*tile.step);
  if(Number.isNaN(d[at+s+1]))d[at+s+1]=terrainHRaw(tile.originX+(i+1)*tile.step,tile.originZ+(j+1)*tile.step);
  const a=d[at], b=d[at+1], c=d[at+s], e=d[at+s+1];
  const top = a + (b - a) * u;
  const bot = c + (e - c) * u;
  return top + (bot - top) * v;
}

export function clearTerrainHeightCache() { heightTileCache.clear(); lastTileKey = lastTile = undefined; }

// ============================================================================
// AUTHORITATIVE BUILD-TIME GROUND SAMPLER FOR PROP/SCATTER PLACEMENT
// ----------------------------------------------------------------------------
// Prop placement can also encounter overlapping custom meshes. Keep the
// highest supporting triangle in those cases and sink the root slightly.
const PROP_SINK_EPS = 0.08;

// ---------------------------------------------------------------------------
// PERFORMANCE NOTE (boot-time hotspot)
// The original implementation ran THREE.Raycaster.intersectObject() against the
// whole terrain mesh for every height sample. Raycaster has no spatial index, so
// each sample tested every triangle of the mesh. The scatter expander takes 3-5
// samples per try and the mountain forest alone makes ~49,000 tries, which cost
// ~37 s of pure CPU during loading.
//
// A downward vertical ray against a heightfield is just "which triangle covers
// this (x,z), and what is the interpolated y?". We therefore index each terrain
// mesh ONCE (lazily, on first sample) into an XZ bucket grid and answer queries
// by testing only the 1-8 triangles in the bucket. Results are identical to the
// raycast, including front-face culling that follows material.side.
// The index is rebuilt automatically when the position attribute changes
// (terrain sculpting bumps attribute.version) or the mesh transform moves.
// ---------------------------------------------------------------------------
const _heightIndex = new WeakMap();
const _sigTmp = new Float64Array(10);
const BARY_EPS = 1e-7;

function meshSignature(mesh, out) {
  out[0] = mesh.position.x; out[1] = mesh.position.y; out[2] = mesh.position.z;
  out[3] = mesh.quaternion.x; out[4] = mesh.quaternion.y; out[5] = mesh.quaternion.z; out[6] = mesh.quaternion.w;
  out[7] = mesh.scale.x; out[8] = mesh.scale.y; out[9] = mesh.scale.z;
  return out;
}

function buildHeightIndex(mesh) {
  const geo = mesh.geometry;
  const pos = geo && geo.attributes && geo.attributes.position;
  if (!pos || pos.count < 3) return null;
  mesh.updateWorldMatrix(true, false);
  const m = mesh.matrixWorld.elements;
  const n = pos.count;
  const vx = new Float32Array(n), vy = new Float32Array(n), vz = new Float32Array(n);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
    vx[i] = wx; vy[i] = wy; vz[i] = wz;
    if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
    if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
  }
  const index = geo.index;
  const triCount = Math.floor((index ? index.count : n) / 3);
  if (!triCount) return null;
  const tri = new Uint32Array(triCount * 3);
  for (let t = 0; t < triCount * 3; t++) tri[t] = index ? index.getX(t) : t;

  const w = Math.max(1e-3, maxX - minX), d = Math.max(1e-3, maxZ - minZ);
  const cell = Math.min(32, Math.max(1.5, Math.sqrt((w * d) / Math.max(1, triCount / 4))));
  const nx = Math.floor(w / cell) + 1, nz = Math.floor(d / cell) + 1;
  const counts = new Uint32Array(nx * nz + 1);

  const range = (t, out) => {
    const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
    const x0 = Math.min(vx[a], vx[b], vx[c]), x1 = Math.max(vx[a], vx[b], vx[c]);
    const z0 = Math.min(vz[a], vz[b], vz[c]), z1 = Math.max(vz[a], vz[b], vz[c]);
    out[0] = Math.max(0, Math.floor((x0 - minX) / cell));
    out[1] = Math.min(nx - 1, Math.floor((x1 - minX) / cell));
    out[2] = Math.max(0, Math.floor((z0 - minZ) / cell));
    out[3] = Math.min(nz - 1, Math.floor((z1 - minZ) / cell));
  };
  const r = [0, 0, 0, 0];
  for (let t = 0; t < triCount; t++) {
    range(t, r);
    for (let cz = r[2]; cz <= r[3]; cz++) for (let cx = r[0]; cx <= r[1]; cx++) counts[cz * nx + cx + 1]++;
  }
  for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
  const start = counts;                       // CSR offsets
  const fill = new Uint32Array(nx * nz);
  const items = new Uint32Array(start[start.length - 1]);
  for (let t = 0; t < triCount; t++) {
    range(t, r);
    for (let cz = r[2]; cz <= r[3]; cz++) {
      for (let cx = r[0]; cx <= r[1]; cx++) {
        const c = cz * nx + cx;
        items[start[c] + fill[c]++] = t;
      }
    }
  }

  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return {
    version: pos.version, sig: meshSignature(mesh, new Float64Array(10)),
    vx, vy, vz, tri, start, items, minX, minZ, cell, nx, nz,
    side: mat ? mat.side : THREE.FrontSide
  };
}

function sampleHeightIndex(ix, x, z) {
  const cx = Math.floor((x - ix.minX) / ix.cell), cz = Math.floor((z - ix.minZ) / ix.cell);
  if (cx < 0 || cz < 0 || cx >= ix.nx || cz >= ix.nz) return null;
  const c = cz * ix.nx + cx;
  const { vx, vy, vz, tri, items, start, side } = ix;
  let best = null;
  for (let k = start[c], e = start[c + 1]; k < e; k++) {
    const t = items[k] * 3;
    const a = tri[t], b = tri[t + 1], cc = tri[t + 2];
    const ax = vx[a], az = vz[a], bx = vx[b], bz = vz[b], qx = vx[cc], qz = vz[cc];
    // Signed area (y component of (b-a)x(c-a)); sign decides facing for a down-ray.
    const ny = (bz - az) * (qx - ax) - (bx - ax) * (qz - az);
    if (ny === 0) continue;
    if (side === THREE.FrontSide) { if (ny <= 0) continue; }
    else if (side === THREE.BackSide) { if (ny >= 0) continue; }
    const l1 = ((bz - qz) * (x - qx) + (qx - bx) * (z - qz)) / ((bz - qz) * (ax - qx) + (qx - bx) * (az - qz));
    const l2 = ((qz - az) * (x - qx) + (ax - qx) * (z - qz)) / ((bz - qz) * (ax - qx) + (qx - bx) * (az - qz));
    const l3 = 1 - l1 - l2;
    if (l1 < -BARY_EPS || l2 < -BARY_EPS || l3 < -BARY_EPS) continue;
    const y = l1 * vy[a] + l2 * vy[b] + l3 * vy[cc];
    if (best === null || y > best) best = y;
  }
  return best;
}

const _propRay = new THREE.Raycaster();
const _propRayDir = new THREE.Vector3(0, -1, 0);
const _propRayOrigin = new THREE.Vector3();

function raycastFallbackY(mesh, x, z) {
  mesh.updateWorldMatrix(true, false);
  _propRayOrigin.set(x, 10000, z);
  _propRay.set(_propRayOrigin, _propRayDir);
  const hits = _propRay.intersectObject(mesh, false);
  return hits.length ? hits[0].point.y : null;
}

export function groundYForProp(x, z) {
  // Regular world tiles already have an exact triangle sampler. Avoid
  // building duplicate triangle indices and scanning every tile per prop.
  let best = sampleWorldTile(x, z);
  for (const mesh of customTerrain) {
    const tb = mesh.userData.terrainBounds;
    if (tb && (x < tb.minX || x > tb.maxX || z < tb.minZ || z > tb.maxZ)) continue;

    let ix = _heightIndex.get(mesh);
    const ver = mesh.geometry.attributes.position.version;
    if (ix === undefined || ix.version !== ver) {
      ix = buildHeightIndex(mesh) || { none: true, version: ver };
      _heightIndex.set(mesh, ix);
    } else if (!ix.none) {
      meshSignature(mesh, _sigTmp);
      for (let k = 0; k < 10; k++) {
        if (_sigTmp[k] !== ix.sig[k]) {
          ix = buildHeightIndex(mesh) || { none: true, version: ver };
          _heightIndex.set(mesh, ix);
          break;
        }
      }
    }

    const y = ix.none ? raycastFallbackY(mesh, x, z) : sampleHeightIndex(ix, x, z);
    if (y !== null && (best === null || y > best)) best = y;
  }
  if (best !== null) return best - PROP_SINK_EPS;
  return terrainHRaw(x, z) - PROP_SINK_EPS;
}

export const frostCreekX = PLAN.frostCreekX;

let sculptBoundsCache = null;
function sculptBounds() {
  if (sculptBoundsCache !== null) return sculptBoundsCache;
  const h = levelData?.terrain?.heights || {};
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const k of Object.keys(h)) {
    const parts = k.split(',');
    const gx = Number(parts[0]), gz = Number(parts[1]);
    if (!Number.isFinite(gx) || !Number.isFinite(gz)) continue;
    const x = gx * 2, z = gz * 2;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  sculptBoundsCache = Number.isFinite(x0) ? { x0, x1, z0, z1 } : false;
  return sculptBoundsCache;
}

const PATHS = {
  riverX:      (x, z) => riverX(z),
  frostCreekX: (x, z) => frostCreekX(z),
  roadC:       (x, z) => roadC(z),
  ahRz:        (x, z) => ahRz(x),
  'I88.x':     () => I88.x
};

const coordWarned = new Set();

export function coord(spec, x = 0, z = 0) {
  if (typeof spec === 'number') return Number.isFinite(spec) ? spec : 0;
  const s = String(spec ?? '').trim();
  const m = /^([A-Za-z][\w.]*)([+-]\d+(?:\.\d+)?)?$/.exec(s);
  if (m && PATHS[m[1]]) return PATHS[m[1]](x, z) + (m[2] ? Number(m[2]) : 0);
  const n = Number(s);
  if (Number.isFinite(n)) return n;
  if (!coordWarned.has(s)) {
    coordWarned.add(s);
    console.warn('[worldTerrain] unresolved coordinate:', s);
  }
  return 0;
}

export function resolveRowXZ(row) {
  const a = row.at || [0, 0];
  const xNum = typeof a[0] === 'number' ? a[0] : null;
  const zNum = typeof a[1] === 'number' ? a[1] : null;
  const x = xNum !== null ? xNum : coord(a[0], 0, zNum ?? 0);
  const z = zNum !== null ? zNum : coord(a[1], xNum ?? x, 0);
  return { x, z };
}

export function maxTerrainOver(x0, x1, z0, z1) {
  let m = -Infinity;
  for (const x of [x0, (x0 + x1) / 2, x1]) {
    for (const z of [z0, (z0 + z1) / 2, z1]) m = Math.max(m, terrainHRaw(x, z));
  }
  return m;
}

function keepout(x, z, r, tag) {
  if (typeof hooks.addScatterKeepout === 'function') hooks.addScatterKeepout(x, z, r, tag);
}

// Coarse surface lookup for runtime consumers (e.g. grass placement). Built once
// from the authored terrain_plane/ground_patch rows; never a per-sample scan.
const SURFACE_CELL = 8;
const SURFACE_GRID_MAX = 8192;
let surfaceGrid = null;

function surfaceKey(cx, cz) {
  return (cx + 32768) * 65536 + (cz + 32768);
}

function buildSurfaceGrid() {
  surfaceGrid = new Map();
  const rows = levelData?.terrain?.rows || levelData?.rows || [];
  const add = (x0, x1, z0, z1, tag) => {
    if (![x0, x1, z0, z1].every(Number.isFinite) || !tag) return;
    const cx0 = Math.floor(Math.min(x0, x1) / SURFACE_CELL);
    const cx1 = Math.floor(Math.max(x0, x1) / SURFACE_CELL);
    const cz0 = Math.floor(Math.min(z0, z1) / SURFACE_CELL);
    const cz1 = Math.floor(Math.max(z0, z1) / SURFACE_CELL);
    if ((cx1 - cx0 + 1) * (cz1 - cz0 + 1) > SURFACE_GRID_MAX) return;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        surfaceGrid.set(surfaceKey(cx, cz), tag);
      }
    }
  };
  for (const row of rows) {
    const kind = row.kind || row.type || row.builder;
    if (kind === 'terrain_plane') {
      const [x, , z] = row.at || [];
      add(x - row.w / 2, x + row.w / 2, z - row.d / 2, z + row.d / 2, row.surface || 'grass');
    } else if (kind === 'ground_patch') {
      const [x0, x1, z0, z1] = row.bounds || [];
      add(x0, x1, z0, z1, row.surface || row.mat || 'dirt');
    }
  }
}

/** Surface tag for the authored terrain covering x/z, or null when unauthored. */
export function surfaceAt(x, z) {
  if (!surfaceGrid) buildSurfaceGrid();
  return surfaceGrid.get(surfaceKey(Math.floor(x / SURFACE_CELL), Math.floor(z / SURFACE_CELL))) || null;
}

export const sculptableTerrainMeshes = [];

// Sample the actual PlaneGeometry triangle, including studio sculpting.
// Reuse the last tile for nearby feet, wheels, water queries and grass.
const worldTiles = new Map();
const customTerrain = new Set();
let lastWorldTile = null;
function indexWorldTile(mesh) {
  const b = mesh.userData.terrainBounds;
  for (let x = Math.floor(b.minX / TILE_SIZE); x <= Math.floor(b.maxX / TILE_SIZE); x++) {
    for (let z = Math.floor(b.minZ / TILE_SIZE); z <= Math.floor(b.maxZ / TILE_SIZE); z++) {
      const key = tileKey(x, z);
      if (!worldTiles.has(key)) worldTiles.set(key, []);
      worldTiles.get(key).push(mesh);
    }
  }
}
function covers(mesh, x, z) {
  const b = mesh.userData.terrainBounds;
  // Float32 plane vertices can leave a sub-millimetre gap at shared tile edges.
  const epsilon = .0001;
  return mesh.userData.terrainMode === 'world' && x >= b.minX-epsilon && x <= b.maxX+epsilon
    && z >= b.minZ-epsilon && z <= b.maxZ+epsilon;
}

// Conservative upper bound over a meadow chunk, including slopes on the
// other side of a tile boundary. Sculpting refreshes the same bounding boxes.
export function groundCeiling(x, z, size) {
  let top = -Infinity;
  for (let i = Math.floor(x/TILE_SIZE); i <= Math.floor((x+size)/TILE_SIZE); i++) {
    for (let j = Math.floor(z/TILE_SIZE); j <= Math.floor((z+size)/TILE_SIZE); j++) {
      const tiles = worldTiles.get(tileKey(i,j));
      if (!tiles) continue;
      for (const mesh of tiles) {
        const box = mesh.geometry.boundingBox;
        if (!box) return Infinity;
        top = Math.max(top, box.max.y + mesh.position.y);
      }
    }
  }
  return top;
}

function sampleWorldTile(x, z, out = null) {
  if (!lastWorldTile || !covers(lastWorldTile, x, z)) {
    const bucket = worldTiles.get(tileKey(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)));
    lastWorldTile = null;
    if (bucket) {
      for (const mesh of bucket) if (covers(mesh, x, z)) { lastWorldTile = mesh; break; }
    }
    if (!lastWorldTile) return null;
  }
  const { geometry, userData, position } = lastWorldTile;
  const { sx, sz, dx, dz } = geometry.userData.gridInfo;
  const { minX, minZ } = userData.terrainBounds;
  const u = Math.max(0, Math.min(sx, (x - minX) / dx));
  const v = Math.max(0, Math.min(sz, (z - minZ) / dz));
  const i = Math.min(sx - 1, Math.floor(u)), j = Math.min(sz - 1, Math.floor(v));
  const flip = u - i + v - j > 1;
  const k = j * (sx + 1) + i + (flip ? sx + 2 : 0);
  const dir = flip ? -1 : 1;
  const a = k + dir, b = k + dir * (sx + 1);
  const fx = flip ? i + 1 - u : u - i, fz = flip ? j + 1 - v : v - j;
  const { position: p, terrainSplat: w } = geometry.attributes;
  const y = p.getY(k), da = p.getY(a) - y, db = p.getY(b) - y;
  const height = position.y + y + da * fx + db * fz;
  if (!out) return height;
  out.y = height;
  out.cover = w.getX(k) * (1 - fx - fz) + w.getX(a) * fx + w.getX(b) * fz;
  const gx = -dir * da / dx, gz = -dir * db / dz;
  out.slope = Math.sqrt(gx * gx + gz * gz);
  out.ny = 1 / Math.sqrt(1 + gx * gx + gz * gz);
  out.nx = gx * out.ny;
  out.nz = gz * out.ny;
  return height;
}

export function meadowSample(x, z, out) {
  return sampleWorldTile(x, z, out) !== null;
}

export function worldGround(x, z) {
  return sampleWorldTile(x, z) ?? terrainHRaw(x, z);
}

export function unregisterTerrainMesh(mesh) {
  const i = sculptableTerrainMeshes.indexOf(mesh);
  if (i !== -1) sculptableTerrainMeshes.splice(i, 1);
  if (customTerrain.delete(mesh)) return;
  if (lastWorldTile === mesh) lastWorldTile = null;
  for (const bucket of worldTiles.values()) {
    const index = bucket.indexOf(mesh);
    if (index !== -1) bucket.splice(index, 1);
  }
}

export function registerSculptableTerrain(mesh) {
  const positions = mesh.geometry.attributes.position;
  const baseY = new Float32Array(positions.count);
  for (let i = 0; i < positions.count; i++) {
    baseY[i] = positions.getY(i);
  }
  mesh.userData.terrainBaseY = baseY;
  const bounds = new THREE.Box3().setFromBufferAttribute(positions);
  mesh.userData.terrainBounds = {
    minX: bounds.min.x + mesh.position.x,
    maxX: bounds.max.x + mesh.position.x,
    minZ: bounds.min.z + mesh.position.z,
    maxZ: bounds.max.z + mesh.position.z
  };
  mesh.userData.sculptableTerrain = true;
  sculptableTerrainMeshes.push(mesh);
  if (mesh.userData.terrainMode === 'world') {
    indexWorldTile(mesh);
    hooks.sampleTerrainCached = worldGround;
  } else customTerrain.add(mesh);
  const sb = sculptBounds();
  const tb = mesh.userData.terrainBounds;
  if (sb && tb && sb.x0 <= tb.maxX && sb.x1 >= tb.minX && sb.z0 <= tb.maxZ && sb.z1 >= tb.minZ) {
    refreshTerrainSculpt(mesh.position.x, mesh.position.z, Infinity, mesh);
  }
  return mesh;
}

export function refreshTerrainSculpt(centerX = null, centerZ = null, radius = Infinity, onlyMesh = null) {
  sculptBoundsCache = null;
  const meshes = onlyMesh ? [onlyMesh] : sculptableTerrainMeshes;
  const partial = Number.isFinite(radius) && centerX !== null && centerZ !== null;
  const dirtyR = radius + 4;
  const r2 = dirtyR * dirtyR;

  for (const mesh of meshes) {
    const positions = mesh.geometry.attributes.position;
    const baseY = mesh.userData.terrainBaseY;
    if (!baseY) continue;
    const bounds = mesh.userData.terrainBounds;
    if (partial && bounds &&
        (centerX + dirtyR < bounds.minX || centerX - dirtyR > bounds.maxX ||
         centerZ + dirtyR < bounds.minZ || centerZ - dirtyR > bounds.maxZ)) {
      continue;
    }

    let changed = false;
    for (let i = 0; i < positions.count; i++) {
      const x = mesh.position.x + positions.getX(i);
      const z = mesh.position.z + positions.getZ(i);
      if (partial && ((x - centerX) ** 2 + (z - centerZ) ** 2) > r2) continue;
      positions.setY(i, baseY[i] + terrainHeightOffset(x, z));
      changed = true;
    }
    if (!changed) continue;

    positions.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();

    const dirtyOpts = partial ? { centerX, centerZ, radius: dirtyR } : null;
    if (mesh.userData.terrainMode && MODES[mesh.userData.terrainMode]?.color) {
      recolorHeightfieldVertices(mesh.geometry, MODES[mesh.userData.terrainMode], mesh.position.x, mesh.position.z, dirtyOpts);
    }
    if (mesh.userData.terrainSplatMode) {
      paintTerrainSplat(mesh.geometry, mesh.userData.terrainSplatMode, mesh.position.x, mesh.position.z, dirtyOpts);
    }
  }
}

// ============================================================================
// Auto-PBR Relief Maps, Strata LUT, Macro Normals & Instanced Cliff Rock Kits
// ============================================================================
const terrainClutterMeshes = [];
// Sample original full-res textures directly in GLSL (zero CPU readbacks/stalls)
let _strataLutTex = null;
let _macroNormalTex = null;
let _cliffSlabGeo = null;
let _boulderGeo = null;
let _reedTuftGeo = null;
let _cliffRockMat = null;
let _reedMat = null;

function setLinearDataTexParams(tex, repeat = true) {
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = repeat ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.generateMipmaps = repeat;
  tex.anisotropy = repeat ? 4 : 1;
  tex.flipY = false;
  if ('colorSpace' in tex && THREE.NoColorSpace !== undefined) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function hash2Proc(x, y, mask, seed) {
  let n = Math.imul(x & mask, 374761393) + Math.imul(y & mask, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothProc(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const mask = period - 1;
  const x0 = ix & mask, x1 = (ix + 1) & mask;
  const y0 = iy & mask, y1 = (iy + 1) & mask;
  const a = hash2Proc(x0, y0, mask, seed);
  const b = hash2Proc(x1, y0, mask, seed);
  const c = hash2Proc(x0, y1, mask, seed);
  const d = hash2Proc(x1, y1, mask, seed);
  return (a + (b - a) * sx) + (((c + (d - c) * sx) - (a + (b - a) * sx)) * sy);
}

function writeFastMacroNHO(outData, lum, w, h, slopeStrength = 2.6) {
  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const idx = y * w + x;
      const gx = ((lum[ym * w + xp] + 2 * lum[y * w + xp] + lum[yp * w + xp]) -
                  (lum[ym * w + xm] + 2 * lum[y * w + xm] + lum[yp * w + xm])) * 0.25 * slopeStrength;
      const gy = ((lum[yp * w + xm] + 2 * lum[yp * w + x] + lum[yp * w + xp]) -
                  (lum[ym * w + xm] + 2 * lum[ym * w + x] + lum[ym * w + xp])) * 0.25 * slopeStrength;
      const lap = (lum[y * w + xm] + lum[y * w + xp] + lum[ym * w + x] + lum[yp * w + x]) * 0.25 - lum[idx];
      const ao = Math.max(0.32, Math.min(1.0, 0.72 + (lum[idx] - 0.5) * 0.72 - lap * 2.2));
      const p = idx * 4;
      outData[p] = Math.max(0, Math.min(255, Math.round(128 + Math.max(-1, Math.min(1, gx)) * 127)));
      outData[p + 1] = Math.max(0, Math.min(255, Math.round(128 + Math.max(-1, Math.min(1, gy)) * 127)));
      outData[p + 2] = Math.max(0, Math.min(255, Math.round(lum[idx] * 255)));
      outData[p + 3] = Math.max(0, Math.min(255, Math.round(ao * 255)));
    }
  }
}

function getStrataLutTexture() {
  if (_strataLutTex) return _strataLutTex;
  const w = 256;
  const data = new Uint8Array(w * 4);
  const lum = new Float32Array(w);
  const palette = [
    [0.72, 0.68, 0.61],
    [0.98, 0.90, 0.77],
    [0.64, 0.59, 0.53],
    [1.10, 0.97, 0.80],
    [0.84, 0.74, 0.62],
    [0.54, 0.51, 0.48]
  ];
  const bands = [0, 14, 42, 54, 91, 118, 129, 166, 188, 210, 232, 256];
  const bandCol = [0, 1, 2, 3, 4, 5, 1, 0, 3, 5, 4];
  const rgb = new Float32Array(w * 3);
  for (let b = 0; b < bandCol.length; b++) {
    const c = palette[bandCol[b]];
    for (let x = bands[b]; x < bands[b + 1]; x++) {
      const micro = 0.93 + 0.14 * smoothProc(x / w, 0.25, 32, 83);
      const seam = (x === bands[b] || x === bands[b] + 1) ? 0.76 : 1.0;
      const r = c[0] * micro * seam;
      const g = c[1] * micro * seam;
      const bl = c[2] * micro * seam;
      rgb[x * 3] = r; rgb[x * 3 + 1] = g; rgb[x * 3 + 2] = bl;
      lum[x] = r * 0.299 + g * 0.587 + bl * 0.114;
    }
  }
  for (let x = 0; x < w; x++) {
    const xm = (x - 1 + w) % w;
    const xp = (x + 1) % w;
    const dY = Math.max(-1, Math.min(1, (lum[xp] - lum[xm]) * 4.5));
    const p = x * 4;
    data[p] = Math.max(0, Math.min(255, Math.round((rgb[x * 3] / 1.4) * 255)));
    data[p + 1] = Math.max(0, Math.min(255, Math.round((rgb[x * 3 + 1] / 1.4) * 255)));
    data[p + 2] = Math.max(0, Math.min(255, Math.round((rgb[x * 3 + 2] / 1.4) * 255)));
    data[p + 3] = Math.max(0, Math.min(255, Math.round(128 + dY * 127)));
  }
  _strataLutTex = new THREE.DataTexture(data, w, 1, THREE.RGBAFormat);
  _strataLutTex.wrapS = THREE.RepeatWrapping;
  _strataLutTex.wrapT = THREE.ClampToEdgeWrapping;
  _strataLutTex.magFilter = THREE.LinearFilter;
  _strataLutTex.minFilter = THREE.LinearFilter;
  _strataLutTex.generateMipmaps = false;
  _strataLutTex.flipY = false;
  if ('colorSpace' in _strataLutTex && THREE.NoColorSpace !== undefined) {
    _strataLutTex.colorSpace = THREE.NoColorSpace;
  }
  _strataLutTex.needsUpdate = true;
  return _strataLutTex;
}

// Periodic warped cell boundaries, baked once into the unused blue channel.
function soilFissure(u, v) {
  const x = u * 8 + .35 * smoothProc(u,v,32,51);
  const y = v * 8 + .35 * smoothProc(u,v,32,77);
  let first = Infinity, second = Infinity;
  for (let j = Math.floor(y)-1; j <= Math.floor(y)+1; j++) {
    for (let i = Math.floor(x)-1; i <= Math.floor(x)+1; i++) {
      const dx = i + .12 + .76 * hash2Proc(i,j,7,13) - x;
      const dy = j + .12 + .76 * hash2Proc(i,j,7,19) - y;
      const d = dx*dx + dy*dy;
      if (d < first) { second = first; first = d; }
      else if (d < second) second = d;
    }
  }
  return 1 - sstep(0, .12, Math.sqrt(second) - Math.sqrt(first));
}

function getMacroDetailTexture() {
  if (_macroNormalTex) return _macroNormalTex;
  const w = 256, h = 256;
  const lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const r1 = 1.0 - Math.abs(smoothProc(u, v, 4, 211) * 2.0 - 1.0);
      const r2 = 1.0 - Math.abs(smoothProc(u, v, 8, 223) * 2.0 - 1.0);
      const f3 = smoothProc(u, v, 16, 239);
      lum[y * w + x] = r1 * r1 * 0.48 + r2 * r2 * 0.34 + f3 * 0.18;
    }
  }
  const data = new Uint8Array(w * h * 4);
  writeFastMacroNHO(data, lum, w, h, 6.4);
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
    data[4*(y*w+x)+2] = Math.round(255 * soilFissure(x/w,y/h));
  }
  _macroNormalTex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  setLinearDataTexParams(_macroNormalTex, true);
  return _macroNormalTex;
}

function getSculptedRockGeo(variant = 'slab') {
  if (variant === 'slab' && _cliffSlabGeo) return _cliffSlabGeo;
  if (variant === 'boulder' && _boulderGeo) return _boulderGeo;
  const isSlab = variant === 'slab';
  const rng = rngFor(isSlab ? 'aura_cliff_slab_geo' : 'aura_boulder_geo');
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.attributes.position;
  const planes = [];
  const planeCount = isSlab ? 6 : 5;
  for (let p = 0; p < planeCount; p++) {
    const v = new THREE.Vector3(rng() * 2 - 1, (rng() * 2 - 1) * (isSlab ? 0.7 : 1.0), rng() * 2 - 1).normalize();
    planes.push({ n: v, d: 0.62 + rng() * 0.28 });
  }
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    x /= len; y /= len; z /= len;
    if (isSlab) {
      x *= 1.32;
      y *= 0.56;
      z *= 0.94;
      y += Math.round(y * 3.0) * 0.04;
    } else {
      x *= 1.08;
      y *= 0.72;
      z *= 0.96;
    }
    const nWarp = Math.sin(x * 3.2 + z * 2.1) * 0.07 + Math.cos(z * 4.1 - y * 3.7) * 0.05;
    x += x * nWarp; z += z * nWarp;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.n.x + y * pl.n.y + z * pl.n.z;
      if (dot > pl.d) {
        const push = (dot - pl.d) * 0.90;
        x -= pl.n.x * push;
        y -= pl.n.y * push;
        z -= pl.n.z * push;
      }
    }
    if (y < -0.45) y = -0.45 + (y + 0.45) * 0.25;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  finishRockGeometry(geo);
  if (isSlab) _cliffSlabGeo = geo;
  else _boulderGeo = geo;
  return geo;
}

function getReedTuftGeo() {
  if (_reedTuftGeo) return _reedTuftGeo;
  const positions = [];
  const colors = [];
  const rng = rngFor('aura_reed_tuft_geo');
  const blades = 5;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + (rng() - 0.5) * 0.4;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    const tx = -dz, tz = dx;
    const h = 0.85 + rng() * 0.55;
    const lean = 0.14 + rng() * 0.26;
    const r0 = 0.05 + rng() * 0.08;
    const w0 = 0.042;
    const segs = 2;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const bw0 = w0 * (1 - t0 * 0.78), bw1 = w0 * (1 - t1 * 0.92);
      const x0 = dx * (r0 + lean * t0 * t0), y0 = h * t0, z0 = dz * (r0 + lean * t0 * t0);
      const x1 = dx * (r0 + lean * t1 * t1), y1 = h * t1, z1 = dz * (r0 + lean * t1 * t1);
      const c0 = 0.42 + t0 * 0.58;
      const c1 = 0.42 + t1 * 0.58;
      const v0 = [x0 - tx * bw0, y0, z0 - tz * bw0];
      const v1 = [x0 + tx * bw0, y0, z0 + tz * bw0];
      const v2 = [x1 + tx * bw1, y1, z1 + tz * bw1];
      const v3 = [x1 - tx * bw1, y1, z1 - tz * bw1];
      positions.push(...v0, ...v1, ...v2, ...v0, ...v2, ...v3);
      colors.push(
        0.22 * c0, 0.36 * c0, 0.09 * c0,
        0.22 * c0, 0.36 * c0, 0.09 * c0,
        0.38 * c1, 0.48 * c1, 0.15 * c1,
        0.22 * c0, 0.36 * c0, 0.09 * c0,
        0.38 * c1, 0.48 * c1, 0.15 * c1,
        0.38 * c1, 0.48 * c1, 0.15 * c1
      );
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  _reedTuftGeo = geo;
  return geo;
}

function getCliffRockMaterial() {
  return _cliffRockMat ||= stoneMaterial(0xffffff, groundTexture('rock'));
}

function getReedMaterial() {
  if (_reedMat) return _reedMat;
  _reedMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.14,
    side: THREE.DoubleSide
  });
  _reedMat.userData.shared = true;
  return _reedMat;
}

const cliffEye = new THREE.Vector3();
function selectCliffDetail(renderer,scene,camera) {
  if (!camera.isPerspectiveCamera) return;
  cliffEye.setFromMatrixPosition(camera.matrixWorld);
  this.worldToLocal(cliffEye);
  if (this.boundingSphere.distanceToPoint(cliffEye) > 250) this.count = this._slabCount;
}
function restoreCliffDetail() {
  this.count = this.instanceMatrix.count;
}

function buildCliffRockKit(mesh, row, parent, suffix = '') {
  const geo = mesh.geometry;
  const gridInfo = geo.userData && geo.userData.gridInfo;
  if (!gridInfo) return null;
  const { sx, sz, dx, dz } = gridInfo;
  const stride = sx + 1;
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const colAttr = geo.attributes.color;
  const rng = rngFor((row.id || row.mode || 'cliff') + suffix + '_rockkit');
  const fragments = [], fragmentTints = [];
  const maxSlabs = Math.min(48, row.maxRockSlabs || 28);
  const stepX = Math.max(3, Math.round(10 / Math.max(0.5, dx)));
  const stepZ = Math.max(3, Math.round(10 / Math.max(0.5, dz)));
  const usedCells = new Set();
  const cellSize = 20;
  const mats = [];
  const tints = [];
  const dummy = new THREE.Object3D();
  const tmpCol = new THREE.Color();

  for (let gz = stepZ; gz < sz - stepZ && usedCells.size < maxSlabs; gz += stepZ) {
    for (let gx = stepX; gx < sx - stepX && usedCells.size < maxSlabs; gx += stepX) {
      const i = gz * stride + gx;
      const ny = norm ? norm.getY(i) : 1;
      const steep = 1 - ny;
      if (steep < 0.20 || steep > 0.68) continue;
      const wx = mesh.position.x + pos.getX(i);
      const wy = mesh.position.y + pos.getY(i);
      const wz = mesh.position.z + pos.getZ(i);
      if (wy < 1.8 || roadAt(wx,wz,6)) continue;
      const cellKey = ((Math.floor(wx / cellSize) + 4096) * 8192) + (Math.floor(wz / cellSize) + 4096);
      if (usedCells.has(cellKey)) continue;
      if (wz >= PLAN.mountainRoad.to && wz <= PLAN.mountainRoad.from && Math.abs(wx - roadC(wz)) < 32) continue;
      if (wz >= I88.southEnd && wz <= I88.northEnd && Math.abs(wx - I88.x) < 16) continue;
      if (Math.abs(wx - riverX(wz)) < 11) continue;
      if (rng() > 0.36) continue;
      usedCells.add(cellKey);

      const scaleBase = 1.6 + rng() * 3.4;
      const sxS = scaleBase * (0.85 + rng() * 0.55);
      const syS = scaleBase * (0.65 + rng() * 0.65);
      const szS = scaleBase * (0.85 + rng() * 0.55);
      dummy.position.set(wx, wy - syS * 0.34, wz);
      const nx = norm ? norm.getX(i) : 0;
      const nz = norm ? norm.getZ(i) : 0;
      dummy.rotation.set(
        (rng() - 0.5) * 0.35 + nz * 0.25,
        Math.atan2(nx, nz) + (rng() - 0.5) * 1.4,
        (rng() - 0.5) * 0.35 - nx * 0.25
      );
      dummy.scale.set(sxS, syS, szS);
      dummy.updateMatrix();
      mats.push(dummy.matrix.clone());

      if (colAttr) {
        tmpCol.setRGB(colAttr.getX(i), colAttr.getY(i), colAttr.getZ(i));
        tmpCol.lerp(SCREE, 0.58);
      } else {
        tmpCol.copy(SCREE);
      }
      tmpCol.multiplyScalar(0.84 + rng() * 0.30);
      tints.push(tmpCol.clone());

      // Share the slab draw call. Scatter fragments downslope on actual triangles.
      if (row.mode !== 'world') continue;
      const count = 2 + Math.floor(rng()*4);
      for (let n=0; n<count; n++) {
        const run = scaleBase + rng()*4, side = (rng()-.5)*6;
        const x = wx + nx*run - nz*side, z = wz + nz*run + nx*side;
        const y = sampleWorldTile(x,z);
        if (roadAt(x,z,1) || y == null || y < 1 || y >= wy || Math.abs(x-riverX(z)) < 11) continue;
        if (z >= PLAN.mountainRoad.to && z <= PLAN.mountainRoad.from && Math.abs(x-roadC(z)) < 32) continue;
        if (z >= I88.southEnd && z <= I88.northEnd && Math.abs(x-I88.x) < 16) continue;
        const size = .13 + .65*rng()**2;
        dummy.position.set(x,y-size*.14,z);
        dummy.rotation.set(rng()-.5,rng()*6.28,rng()-.5);
        dummy.scale.set(size,size*(.65+rng()),size*(.55+rng()));
        dummy.updateMatrix();
        fragments.push(dummy.matrix.clone());
        fragmentTints.push(tmpCol.clone().multiplyScalar(.82+.36*rng()));
      }
    }
  }

  if (!mats.length) return null;
  // Keep slabs first so distant tiles can skip sub-metre debris in one draw.
  const slabCount = mats.length;
  mats.push(...fragments);
  tints.push(...fragmentTints);
  const inst = new THREE.InstancedMesh(getSculptedRockGeo('slab'), getCliffRockMaterial(), mats.length);
  if (fragments.length) {
    inst._slabCount = slabCount;
    inst.onBeforeRender = selectCliffDetail;
    inst.onAfterRender = restoreCliffDetail;
  }
  for (let i = 0; i < mats.length; i++) {
    inst.setMatrixAt(i, mats[i]);
    inst.setColorAt(i, tints[i]);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  if (typeof inst.computeBoundingSphere === 'function') inst.computeBoundingSphere();
  inst.castShadow = !!row.castRockShadows;
  inst.receiveShadow = true;
  inst.userData.terrainClutter = true;
  inst.userData.studioSelectable = false;
  inst.userData.studioName = 'Cliff rock kit' + suffix;
  parent.add(inst);
  terrainClutterMeshes.push(inst);
  return inst;
}

const blendCache = new Map();

export function makeTerrainBlendMaterial({ roughness = 1, metalness = 0 } = {}) {
  const key = `${roughness}|${metalness}`;
  if (blendCache.has(key)) return blendCache.get(key);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness, metalness, envMapIntensity: 0.16
  });

  mat.onBeforeCompile = (shader) => {
    const gTex = groundTexture('grass');
    const dTex = groundTexture('dirt');
    const rTex = groundTexture('rock');
    const sTex = groundTexture('sand');
    const cTex = groundTexture('concrete');
    shader.uniforms.uGrass = { value: gTex };
    shader.uniforms.uDirt = { value: dTex };
    shader.uniforms.uRock = { value: rTex };
    shader.uniforms.uSand = { value: sTex };
    shader.uniforms.uConcrete = { value: cTex };
    shader.uniforms.uGroundSlopes = { value: loadTexture('assets/textures/ground_slopes.png', { colorSpace: THREE.NoColorSpace }) };
    shader.uniforms.uFracture = { value: fractureTexture() };
    shader.uniforms.uStrataLUT = { value: getStrataLutTexture() };
    shader.uniforms.uMacroDetail = { value: getMacroDetailTexture() };
    shader.uniforms.uGrassScale = { value: new THREE.Vector2(0.12, 0.12) };
    shader.uniforms.uDirtScale = { value: new THREE.Vector2(0.10, 0.10) };
    shader.uniforms.uRockScale = { value: new THREE.Vector2(0.055, 0.055) };
    shader.uniforms.uSandScale = { value: new THREE.Vector2(0.14, 0.14) };
    shader.uniforms.uConcreteScale = { value: new THREE.Vector2(0.08, 0.08) };
    shader.uniforms.uMicroDepth = { value: 0.065 };
    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uPuddleLevel = weatherUniforms.uPuddleLevel;
    shader.uniforms.uRainIntensity = weatherUniforms.uRainIntensity;
    shader.uniforms.uWeatherTime = weatherUniforms.uTime;
    shader.uniforms.uSunDir = weatherUniforms.uSunDir;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 terrainSplat;
        attribute float terrainConcrete;
        varying vec4 vSplat;
        varying float vConcrete;
        varying vec3 vGroundPosW;
        varying vec3 vGroundNormW;
        varying vec3 vGroundToCam;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSplat = terrainSplat;
        vConcrete = terrainConcrete;
        vec4 groundWorld4 = modelMatrix * vec4(transformed, 1.0);
        vGroundPosW = groundWorld4.xyz;
        vGroundNormW = normalize(mat3(modelMatrix) * objectNormal);
        vGroundToCam = cameraPosition - vGroundPosW;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uGrass;
        uniform sampler2D uDirt;
        uniform sampler2D uRock;
        uniform sampler2D uSand;
        uniform sampler2D uConcrete;
        uniform sampler2D uGroundSlopes;
        ${stoneReliefGLSL}
        uniform sampler2D uStrataLUT;
        uniform sampler2D uMacroDetail;
        uniform vec2 uGrassScale;
        uniform vec2 uDirtScale;
        uniform vec2 uRockScale;
        uniform vec2 uSandScale;
        uniform vec2 uConcreteScale;
        uniform float uMicroDepth;
        varying vec4 vSplat;
        varying float vConcrete;
        varying vec3 vGroundPosW;
        varying vec3 vGroundNormW;
        varying vec3 vGroundToCam;

        uniform float uWetness;
        uniform float uPuddleLevel;
        uniform float uRainIntensity;
        uniform float uWeatherTime;
        uniform vec3 uSunDir;
        const vec3 LUMA_W = vec3(0.299, 0.587, 0.114);

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        float fbm2(vec2 p) {
          return vnoise(p) * 0.65 + vnoise(p * 2.13 + vec2(11.7, 5.3)) * 0.35;
        }

        vec3 sampleAntiTile(sampler2D tex, vec2 uv, vec2 dx, vec2 dy, float antiAmt) {
          vec3 colA = textureGrad(tex, uv, dx, dy).rgb;
          if (antiAmt <= 0.04) return colA;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 colB = textureGrad(tex, rot * uv * .29 + vec2(.37, .71), rot * dx * .29, rot * dy * .29).rgb;
          return mix(colA, colB, antiAmt);
        }

        vec3 sampleTriplanarRock(vec3 p, vec3 dx, vec3 dy, vec3 w, float antiAmt) {
          vec3 col = vec3(0.0);
          if (w.x > 0.) col += sampleAntiTile(uRock, p.zy, dx.zy, dy.zy, antiAmt) * w.x;
          if (w.y > 0.) col += sampleAntiTile(uRock, p.xz, dx.xz, dy.xz, antiAmt) * w.y;
          if (w.z > 0.) col += sampleAntiTile(uRock, p.xy, dx.xy, dy.xy, antiAmt) * w.z;
          return col;
        }

        // Ground tiles have 16 wrapped guard texels on each side. Take
        // derivatives before fract() and branches to keep mip selection stable.
        vec3 groundRelief(vec2 p, vec2 dx, vec2 dy, vec2 scale, vec2 cell) {
          vec2 uv = cell * .5 + (16. + 480. * fract(p * scale)) / 1024.;
          vec2 s = scale * (480. / 1024.);
          return textureGrad(uGroundSlopes, uv, dx * s, dy * s).rgb;
        }

        // Parallax is limited to shallow slopes, so a horizontal projection
        // suffices here. Reuse the same heights that produce the normals.
        float groundHeight(vec2 p, vec2 dx, vec2 dy, vec4 w, float concrete) {
          float h = .5;
          if (w.x > .02) h += (groundRelief(p, dx, dy, uGrassScale, vec2(0,0)).b - .5) * w.x;
          if (w.y > .02) h += (groundRelief(p, dx, dy, uDirtScale, vec2(1,0)).b - .5) * w.y;
          if (w.z > .02) h += (textureGrad(uFracture, p * .235, dx * .235, dy * .235).b - .5) * w.z;
          if (w.w > .02) h += (groundRelief(p, dx, dy, uSandScale, vec2(0,1)).b - .5) * w.w * .45;
          if (concrete > .02) h += (groundRelief(p, dx, dy, uConcreteScale, vec2(1,1)).b - .5) * concrete * .28;
          return h;
        }

        vec2 wetTerrainRipples(vec2 xz, float t) {
          vec2 grad = vec2(0.0);
          for (int i = 0; i < 2; i++) {
            float fi = float(i);
            vec2 uv = xz * (1.85 + fi * 0.65) + vec2(fi * 17.3, fi * 29.1);
            vec2 cell = floor(uv);
            vec2 f = fract(uv) - 0.5;
            float rnd = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
            float phase = fract(t * (1.35 + rnd * 0.45) + rnd * 7.0);
            vec2 center = (vec2(rnd, fract(rnd * 7.13)) - 0.5) * 0.52;
            vec2 d = f - center;
            float dist = length(d);
            float radius = phase * 0.44;
            float ring = exp(-abs(dist - radius) * 28.0) * sin((dist - radius) * 52.0);
            float fade = (1.0 - phase) * smoothstep(0.0, 0.08, phase);
            grad += normalize(d + 1e-4) * ring * fade;
          }
          return grad;
        }`)
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        vec3 wNormBase = normalize(vGroundNormW);
        vec3 dpX = dFdx(vGroundPosW), dpY = dFdy(vGroundPosW);
        vec2 dx = dpX.xz, dy = dpY.xz;
        float steepSlope = 1.0 - clamp(wNormBase.y, 0.0, 1.0);
        float camDist = length(vGroundToCam);
        vec3 V_w = vGroundToCam / max(camDist, 0.001);
        float microFade = (1.0 - smoothstep(12.0, 52.0, camDist));
        float parallaxFade = (1.0 - smoothstep(6.0, 26.0, camDist));
        float antiTileAmt = (1.0 - smoothstep(24.0, 180.0, camDist));
        float macroFade = (1.0 - smoothstep(80.0, 950.0, camDist));
        float macroDetailFade = smoothstep(18.0, 90.0, camDist) * (1.0 - smoothstep(260.0, 980.0, camDist));

        // Multi-scale world noise (breaks up vertex transitions & distant tiling)
        float macroN = fbm2(vGroundPosW.xz * 0.011);
        float detailN = vnoise(vGroundPosW.xz * 0.065);
        float fineN = vnoise(vGroundPosW.xz * 0.24);
        // One continuous mask shared by all layers, including cliff axes.
        antiTileAmt *= .43 * smoothstep(.28, .72, macroN * .74 + detailN * .26);
        float coarseMip = max(dot(dx, dx), dot(dy, dy));
        float reliefFade = microFade * (1. - smoothstep(.012, .055, coarseMip));
        parallaxFade *= reliefFade;
        float edgeWarp = (detailN - 0.5) * 0.14 + (macroN - 0.5) * 0.08;

        float totalW = vSplat.x + vSplat.y + vSplat.z + vSplat.w + vConcrete + 0.0001;
        vec4 wNormSplat = max(vSplat / totalW, vec4(0.0));
        float wConc = max(vConcrete / totalW, 0.0);

        // Organic break-up along vertex-based biome & road edges
        wNormSplat.y = max(wNormSplat.y, wNormSplat.x * smoothstep(0.56, 0.86, detailN) * 0.22);
        if (wConc > 0.02) wConc = clamp(wConc + (detailN - 0.5) * 0.16, 0.0, 1.0);

        // Per-pixel angle-of-repose rock exposure (~33-52 deg), warped by noise
        float dryHeightMask = smoothstep(0.6, 3.0, vGroundPosW.y);
        float cliffMask = smoothstep(0.14, 0.34, steepSlope + edgeWarp * 0.72)
                          * (1.0 - wConc) * dryHeightMask;
        wNormSplat.z = max(wNormSplat.z, cliffMask * 1.45);
        // Dusty dirt scree collar around cliff transitions
        float screeCollar = smoothstep(0.08, 0.18, steepSlope + (detailN - 0.5) * 0.07)
                          * (1.0 - cliffMask) * dryHeightMask;
        wNormSplat.y = max(wNormSplat.y, screeCollar * 0.75);
        float reSum = wNormSplat.x + wNormSplat.y + wNormSplat.z + wNormSplat.w + wConc + 0.0001;
        wNormSplat /= reSum;
        wConc /= reSum;

        // Lightweight 3-step view-angle parallax close up (flat/gentle surfaces)
        vec2 parallaxXZ = vec2(0.0);
        if (parallaxFade > 0.02 && steepSlope < 0.45) {
          vec2 viewSlopeXZ = V_w.xz / max(abs(V_w.y), 0.32);
          float maxP = min(uMicroDepth, 0.055) * parallaxFade * (1.0 - steepSlope * 0.8);
          vec2 stepUV = viewSlopeXZ * (maxP / 3.0);
          vec2 curUV = vGroundPosW.xz;
          float layerH = 1.0;
          float prevH = groundHeight(curUV, dx, dy, wNormSplat, wConc);
          for (int stepIdx = 0; stepIdx < 3; stepIdx++) {
            layerH -= 0.333;
            curUV -= stepUV;
            float curH = groundHeight(curUV, dx, dy, wNormSplat, wConc);
            if (curH >= layerH) {
              float denom = max((curH - prevH) + 0.333, 0.001);
              curUV += stepUV * clamp((curH - layerH) / denom, 0.0, 1.0);
              break;
            }
            prevH = curH;
          }
          parallaxXZ = curUV - vGroundPosW.xz;
        }

        vec3 shiftedPos = vec3(vGroundPosW.x + parallaxXZ.x, vGroundPosW.y, vGroundPosW.z + parallaxXZ.y);
        vec2 groundUV = shiftedPos.xz;

        // Weight-gated native full-res texture fetches
        vec3 grassCol = vec3(0.0), dirtCol = vec3(0.0), rockCol = vec3(0.0), sandCol = vec3(0.0), concCol = vec3(0.0);
        vec3 gDetail = vec3(.5), dDetail = vec3(.5), sDetail = vec3(.5), cDetail = vec3(.5);
        vec4 fracture = vec4(0., 0., 0., .5);
        if (wNormSplat.x > 0.015) {
          grassCol = sampleAntiTile(uGrass, groundUV * uGrassScale, dx * uGrassScale, dy * uGrassScale, antiTileAmt);
          if (reliefFade > .01) gDetail = groundRelief(groundUV, dx, dy, uGrassScale, vec2(0,0));
          // Crisp underfoot blade & clump micro-contrast
          grassCol *= mix(0.86, 1.12, vnoise(groundUV * 2.15) * microFade + 0.5 * (1.0 - microFade));
        }
        if (wNormSplat.y > 0.015) {
          dirtCol = sampleAntiTile(uDirt, groundUV * uDirtScale, dx * uDirtScale, dy * uDirtScale, antiTileAmt);
          if (reliefFade > .01) dDetail = groundRelief(groundUV, dx, dy, uDirtScale, vec2(1,0));
          // Fine pebble/soil grit break-up
          dirtCol *= mix(0.84, 1.14, vnoise(groundUV * 2.85) * microFade + 0.5 * (1.0 - microFade));
        }
        if (wNormSplat.z > 0.015) {
          vec3 axes = stoneWeights(wNormBase);
          float scale = uRockScale.x;
          rockCol = sampleTriplanarRock(shiftedPos * scale, dpX * scale, dpY * scale, axes, antiTileAmt);
          // Broad scree still reads from a distance. Fracture depth replaces
          // the third albedo octave on close slopes.
          scale *= .34;
          vec3 rBroad = sampleTriplanarRock(shiftedPos * scale, dpX * scale, dpY * scale, axes, 0.);
          rockCol *= .91 + .64 * dot(rBroad, LUMA_W);
          if (microFade > .01)
            fracture = stoneRelief(shiftedPos * .235, dpX * .235, dpY * .235, axes);
        }
        if (wNormSplat.w > 0.015) {
          sandCol = sampleAntiTile(uSand, groundUV * uSandScale, dx * uSandScale, dy * uSandScale, antiTileAmt);
          if (reliefFade > .01) sDetail = groundRelief(groundUV, dx, dy, uSandScale, vec2(0,1));
          sandCol *= mix(0.90, 1.10, fineN);
        }
        if (wConc > 0.015) {
          concCol = sampleAntiTile(uConcrete, groundUV * uConcreteScale, dx * uConcreteScale, dy * uConcreteScale, antiTileAmt)
                  * mix(0.86, 1.08, detailN);
          if (reliefFade > .01) cDetail = groundRelief(groundUV, dx, dy, uConcreteScale, vec2(1,1));
        }

        // Clumpy golden dry chaparral mixed with olive scrub (live sun direction)
        vec2 sunXZ = normalize(uSunDir.xz + vec2(1e-5));
        vec2 xzDir = length(wNormBase.xz) > 1e-4 ? normalize(wNormBase.xz) : vec2(0.0, 1.0);
        float sunDotXZ = dot(xzDir, sunXZ);
        float sunFacing = clamp(sunDotXZ * 0.5 + 0.5, 0.0, 1.0) * smoothstep(0.02, 0.16, steepSlope);
        float dryPatch = smoothstep(0.32, 0.78, macroN * 0.65 + detailN * 0.35 + sunFacing * 0.35);
        vec3 dryGrassTint = mix(vec3(0.74, 0.80, 0.66), vec3(1.12, 0.99, 0.70), dryPatch * 0.78);
        grassCol *= dryGrassTint;

        // Sedimentary rock strata (1D LUT + triplanar warp) + shaded moss/lichen + sunlit crests
        float strataNoise = macroN * 0.55 + fbm2(vGroundPosW.xy * 0.020) * 0.30 + detailN * 0.15;
        float beds = vGroundPosW.y * 0.095 + strataNoise * 0.42 + dot(vGroundPosW.xz, vec2(.004,-.002));
        float strataU = fract(beds);
        float bedding = 6.283185 * (beds * 9.0 + detailN * .38);
        float ledge = (1.0 - smoothstep(.6, 2.8, fwidth(bedding))) * cliffMask;
        vec4 strataSample = texture2D(uStrataLUT, vec2(strataU, 0.5));
        vec3 strataTint = strataSample.rgb * 1.40;
        float streak = fbm2(vec2((vGroundPosW.x + vGroundPosW.z) * 0.075, vGroundPosW.y * 0.022));
        strataTint *= 1.0 - ledge * 0.32 * pow(0.5 + 0.5*cos(bedding), 6.0);
        strataTint *= mix(0.76, 1.08, smoothstep(0.28, 0.76, streak));
        float rockMask = clamp(cliffMask + wNormSplat.z * 0.55, 0.0, 1.0);
        rockCol *= mix(vec3(1.0), strataTint, rockMask * 0.92);
        float shadeFace = smoothstep(-0.05, 0.45, -sunDotXZ) * smoothstep(0.30, 0.78, macroN);
        vec3 mossCol = vec3(0.34, 0.42, 0.25);
        rockCol = mix(rockCol, mossCol * (0.7 + 0.5 * dot(rockCol, LUMA_W)), shadeFace * rockMask * 0.24 * (1.0 - smoothstep(0.42, 0.70, steepSlope)));
        rockCol *= mix(vec3(1.0), vec3(1.08, 1.02, 0.92), sunFacing * rockMask * 0.24 * smoothstep(.02,.3,uSunDir.y));
        float redBasin = smoothstep(415.,670.,vGroundPosW.x) * (1.-smoothstep(-960.,-690.,vGroundPosW.z));
        float sandstone = smoothstep(.30,.57, sin(beds*1.7) + .37*cos(beds*5.3));
        rockCol *= mix(vec3(1.),mix(vec3(1.65,.69,.38),vec3(1.8,1.18,.78),sandstone),redBasin);
        float dStrataY = (strataSample.a * 2.0 - 1.0) * 0.72 + ledge * .34 * sin(bedding);

        // Relief interrupts the biome boundaries and deepens puddles in joints.
        float hG = dot(grassCol, LUMA_W) * .92 + (gDetail.b - .5) * reliefFade * .45;
        float hD = dot(dirtCol,  LUMA_W) * .88 + (dDetail.b - .5) * reliefFade * .54;
        float hR = dot(rockCol,  LUMA_W) * 1.22 + (fracture.a - .5) * microFade * .78;
        float hS = dot(sandCol,  LUMA_W) * .82 + (sDetail.b - .5) * reliefFade * .22;
        float hC = dot(concCol,  LUMA_W) * .72 + (cDetail.b - .5) * reliefFade * .17;

        float blendDepth = 0.28;
        float mG = wNormSplat.x > 0.015 ? (wNormSplat.x + hG * 0.72) : -10.0;
        float mD = wNormSplat.y > 0.015 ? (wNormSplat.y + hD * 0.78) : -10.0;
        float mR = wNormSplat.z > 0.015 ? (wNormSplat.z + hR * 0.90) : -10.0;
        float mS = wNormSplat.w > 0.015 ? (wNormSplat.w + hS * 0.68) : -10.0;
        float mC = wConc        > 0.015 ? (wConc        + hC * 0.58) : -10.0;
        float maxM = max(max(max(mG, mD), max(mR, mS)), mC);
        float bG = max(mG - (maxM - blendDepth), 0.0);
        float bD = max(mD - (maxM - blendDepth), 0.0);
        float bR = max(mR - (maxM - blendDepth), 0.0);
        float bS = max(mS - (maxM - blendDepth), 0.0);
        float bC = max(mC - (maxM - blendDepth), 0.0);
        float bSum = bG + bD + bR + bS + bC + 0.0001;
        bG /= bSum; bD /= bSum; bR /= bSum; bS /= bSum; bC /= bSum;

        // Counter the double tint of the scree photograph and the biome
        // vertex colors without losing the lit strata or alpine snow tint.
        rockCol = rockCol * 1.42 + vec3(.041, .038, .034);
        vec3 blendedGround = grassCol * bG + dirtCol * bD + rockCol * bR + sandCol * bS + concCol * bC;
        // Let the distant grass texture converge with the meadow card albedo.
        // Far grass: a flat turf layer wherever tufts can grow, at any distance.
        // It takes over as the real blades thin out, so meadows never vanish.
        float turfCover = max(bG, smoothstep(0.07, 0.63, wNormSplat.x)) * smoothstep(-0.08, 0.3, vGroundPosW.y);
        float meadowFade = turfCover * smoothstep(36.0, 130.0, camDist);
        float turf = mix(vec3(0.052, 0.108, 0.022), vec3(0.102, 0.146, 0.034), smoothstep(0.25, 0.75, macroN));
        // Painted clumps keep far hills grassy. Each octave fades before it can shimmer.
        float px = max(length(dx), length(dy));
        float tuft = (vnoise(vGroundPosW.xz * 0.9) - 0.5) * (1.0 - smoothstep(0.4, 1.4, px));
        float clump = (vnoise(vGroundPosW.xz * 0.28) - 0.5) * (1.0 - smoothstep(1.2, 4.5, px));
        float stand = (vnoise(vGroundPosW.xz * 0.075) - 0.5) * (1.0 - smoothstep(5.0, 16.0, px));
        blendedGround = mix(blendedGround, turf * (1.0 + tuft * 0.6 + clump * 0.5 + stand * 0.4), meadowFade * 0.86);
        // Multi-scale broad patch tonal break-up across hillsides
        blendedGround *= mix(0.84, 1.13, macroN) * mix(0.93, 1.07, detailN);

        // Darken contact seam slightly where rock cuts into grass/dirt/sand
        float secondM = max(max(mG, mD), max(mS, mC));
        float rockContactAO = 1.0 - smoothstep(0.0, 0.20, abs(mR - secondM)) * 0.14 * rockMask * step(0.05, bG + bD + bS);
        blendedGround *= rockContactAO;

        float hCenter = hG * bG + hD * bD + hR * bR + hS * bS + hC * bC;

        // Dual-scale macro rock/ridge normal & broad crevice AO beyond 18 m
        vec3 macroGradW = vec3(0.0);
        if (macroDetailFade > 0.01) {
          vec4 md = texture2D(uMacroDetail, vGroundPosW.xz * 0.024);
          vec2 mg = (md.rg * 2.0 - 1.0) * (1.25 * macroDetailFade);
          macroGradW = vec3(mg.x, 0.0, mg.y);
          macroGradW -= wNormBase * dot(macroGradW, wNormBase);
          blendedGround *= mix(1.0, mix(0.76, 1.10, md.a), macroDetailFade * 0.65);
        }

        // Material-aware rain soaking (moderate darkening)
        float rainSoak = uWetness * (1.0 - steepSlope * 0.35);
        float wetDarken = bG * 0.86 + bD * 0.56 + bR * 0.60 + bS * 0.54 + bC * 0.58;
        blendedGround *= mix(1.0, wetDarken, rainSoak);

        // Standing puddles pool strictly on flat, low, non-grass surfaces during rain/puddle state
        float rainPuddle = smoothstep(0.92, 0.98, wNormBase.y) * (1.0 - smoothstep(0.24, 0.58, hCenter))
                         * uPuddleLevel * clamp(bC + bR * 0.8 + bD * 0.6 + bS * 0.35, 0.0, 1.0);
        blendedGround *= mix(1.0, 0.80, rainPuddle);

        // A single filtered gradient per visible layer replaces three or four
        // full height evaluations. Blend by the final height-tested coverage.
        vec3 layerDetail = (gDetail - .5) * bG + (dDetail - .5) * bD
                         + (sDetail - .5) * bS + (cDetail - .5) * bC;
        vec3 microGradW = vec3(layerDetail.r, 0., layerDetail.g) * 1.85 * reliefFade
                        + fracture.xyz * (.93 * bR * microFade);
        microGradW -= wNormBase * dot(microGradW, wNormBase);
        float soil = (bD + .63*bC + .16*bG) * (1.0 - smoothstep(7.0, 30.0, camDist));
        vec2 soilUV = groundUV * .34 + vec2(fineN, detailN) * .46;
        vec2 soilDx = dFdx(soilUV), soilDy = dFdy(soilUV);
        vec3 fissureGrad = vec3(0.0);
        if (soil > 0.015) {
          float crack = textureGrad(uMacroDetail, soilUV, soilDx, soilDy).b;
          float cx = textureGradOffset(uMacroDetail, soilUV, soilDx, soilDy, ivec2(1,0)).b;
          float cz = textureGradOffset(uMacroDetail, soilUV, soilDx, soilDy, ivec2(0,1)).b;
          float strength = soil * smoothstep(0.15, 0.66, fineN);
          blendedGround *= 1.0 - 0.62 * crack * strength;
          fissureGrad = vec3(crack-cx, 0.0, crack-cz) * strength * 0.55;
          fissureGrad -= wNormBase * dot(fissureGrad, wNormBase);
        }

        // Subtle wind-blown ripples on flat sandy beaches & dunes
        if (bS > 0.15 && microFade > 0.02) {
          float ripPhase = dot(groundUV, vec2(0.86, 0.50)) * 5.2 + macroN * 4.5 + fineN * 0.9;
          float ripD = cos(ripPhase) * 0.22 * bS * microFade * smoothstep(0.80, 0.98, wNormBase.y);
          microGradW += vec3(0.86, 0.0, 0.50) * ripD;
          blendedGround *= mix(1.0, 0.95 + 0.09 * (sin(ripPhase) * 0.5 + 0.5), bS * microFade);
        }

        // Micro-cavity AO + distant strata ledge darkening
        float cavityAO = mix(1.0, mix(0.68, 1.08, clamp(hCenter, 0.0, 1.0)), microFade * 0.90);
        blendedGround *= cavityAO * mix(1.0, mix(0.82, 1.06, dot(strataTint, LUMA_W)), cliffMask * macroFade);

        // Tight shoreline wetness strictly at the waterline (keeps y >= 0.14 plateaus dry & matte)
        float shoreWetMask = (1.0 - smoothstep(0.03, 0.14, vGroundPosW.y)) * smoothstep(-1.2, -0.02, vGroundPosW.y);
        float wetSurface = shoreWetMask * clamp(bS + bD * 0.75 + bR * 0.45, 0.0, 1.0);
        wetSurface *= 1.0 - redBasin;
        blendedGround *= mix(1.0, 0.64, wetSurface);
        // Light sandstone dust catches the sun even on the darker rock texture.
        blendedGround += redBasin * (1.-wConc) * (.65+.6*macroN+.26*detailN)
          * mix(vec3(.26,.235,.17),vec3(.22,.155,.112)*(.6+sandstone),cliffMask);
        float jointShade = mix(.26, 1., smoothstep(.055, .49, fracture.a));
        blendedGround *= mix(1., jointShade * (.60 + .8 * fracture.a), bR * microFade);

        // Preserve rich original biome vertex-color contrast (no sqrt washout)
        float ventDist = distance(vGroundPosW.xz, vec2(${PLAN.VOLCANO.x.toFixed(1)}, ${PLAN.VOLCANO.z.toFixed(1)}));
        float basalt = 1.0 - smoothstep(48.0, 195.0, ventDist + 26.0 * macroN);
        diffuseColor.rgb *= blendedGround * (1.0 - 0.72 * basalt);
        float lava = 1.0 - smoothstep(14.0, 18.0, ventDist + 3.0 * fineN);
        totalEmissiveRadiance += lava * vec3(2.8, 0.32, 0.012) * (0.35 + 1.7 * detailN + fineN);`)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float baseMatRough = bG * .94 + bD * .92 + bR * .82 + bS * .91 + bC * .80;
        float ridgeRoughOffset = -layerDetail.b * .37 * reliefFade + (.5 - fracture.a) * .55 * bR * microFade;
        float distRoughLift = smoothstep(45.0, 260.0, camDist) * 0.06;
        float dryRough = clamp(max(roughnessFactor, .92) * baseMatRough + ridgeRoughOffset + distRoughLift, .58, 1.);
        float wetRough = bG * .76 + bD * .61 + bR * .40 + bS * .54 + bC * .43 + ridgeRoughOffset * .38;
        float wetAmt = clamp(max(wetSurface * 0.85, rainSoak), 0.0, 1.0);
        roughnessFactor = mix(dryRough, wetRough, wetAmt);
        if (rainPuddle > 0.02) {
          roughnessFactor = mix(roughnessFactor, 0.12, rainPuddle * 0.85);
        }`)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 strataGradW = vec3(0.0, dStrataY * cliffMask * 0.78 * macroFade, 0.0);
        strataGradW -= wNormBase * dot(strataGradW, wNormBase);
        vec3 totalGradW = microGradW + macroGradW + strataGradW + fissureGrad;
        if (dot(totalGradW, totalGradW) > 1e-6) {
          vec3 viewPerturb = (viewMatrix * vec4(-totalGradW, 0.0)).xyz;
          normal = normalize(normal + viewPerturb);
        }
        if (rainPuddle > 0.02) {
          vec3 worldUpView = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          normal = normalize(mix(normal, worldUpView, rainPuddle * 0.85));
          if (uRainIntensity > 0.02 && camDist < 42.0) {
            float puddleFade = (1.0 - smoothstep(8.0, 42.0, camDist)) * uRainIntensity;
            vec2 rGrad = wetTerrainRipples(vGroundPosW.xz, uWeatherTime) * (0.14 * puddleFade);
            vec3 viewRipple = normalize((viewMatrix * vec4(rGrad.x, 1.0, rGrad.y, 0.0)).xyz);
            normal = normalize(mix(normal, viewRipple, rainPuddle * 0.88));
          }
        }`)
      .replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        float drySpecKeep = mix(.38 + .36 * (bR + bC), 1., clamp(rainPuddle + wetAmt * .70, 0., 1.));
        reflectedLight.directSpecular *= drySpecKeep;
        reflectedLight.indirectSpecular *= mix(.34, .89, clamp(rainPuddle + wetAmt * .80, 0., 1.));
        if (rainPuddle > 0.04) {
          vec3 reflV = reflect(-normalize(vViewPosition), normal);
          vec3 reflW = normalize(vec3(
            dot(viewMatrix[0].xyz, reflV),
            dot(viewMatrix[1].xyz, reflV),
            dot(viewMatrix[2].xyz, reflV)
          ));
          vec3 skyEnv = skyRadiance(reflW) * (0.20 + 0.55 * uAirDay);
          float wetF = pow(max(1.0 - max(dot(normalize(vViewPosition), normal), 0.0), 0.0001), 4.5);
          reflectedLight.indirectSpecular += skyEnv * (rainPuddle * (0.04 + 0.20 * wetF));
        }`);
  };
  mat.customProgramCacheKey = () => 'aura-terrain-blend-v9';
  if (THREE.WebGPURenderer) {
    // Fetch maps with the other world assets, before shader compilation.
    // Every tile must bind the final slope maps, including streamed tiles.
    const maps = [
      ...['grass','dirt','rock','sand','concrete'].map(groundTexture),
      loadTexture('assets/textures/ground_slopes.png', {colorSpace:THREE.NoColorSpace}),
      fractureTexture(), getStrataLutTexture(), getMacroDetailTexture()
    ];
    addMaterialEffect(mat, node => blendTerrain(node, maps, weatherUniforms, airFogUniforms, PLAN.VOLCANO), 'terrain');
  }
  mat.userData.noBump = true;   // terrain splat computes full-res parallax & micro-relief
  mat.userData.shared = true;
  blendCache.set(key, mat);
  return mat;
}

const singleTexMicroCache = new WeakMap();
const singleTexMicroClones = new Set();

function applyTextureMicrodepth(mat, depthScale = 0.045) {
  if (!mat || !mat.map || mat.bumpMap || mat.normalMap || !mat.isMeshStandardMaterial) return mat;
  if (singleTexMicroCache.has(mat)) return singleTexMicroCache.get(mat);

  const m = mat.clone();
  m.roughness = Math.max(m.roughness ?? 0.95, 0.95);
  m.userData.authoredPBR = true;
  m.metalness = 0.0;
  m.envMapIntensity = 0.16;
  m.userData.shared = false;
  m.userData.noBump = true;   // crisp native-UV micro-relief shader
  m.customProgramCacheKey = () => `aura-single-microdepth-v2-${depthScale}`;
  addMaterialEffect(m, node => microdepth(node, depthScale), 'microdepth:' + depthScale);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uMicroDepth = { value: depthScale };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSingleWorldPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSingleWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uMicroDepth;
        varying vec3 vSingleWorldPos;`)
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        float sMicroFade = smoothstep(50.0, 8.0, length(cameraPosition - vSingleWorldPos));
        float dHdu = 0.0;
        float dHdv = 0.0;
        #ifdef USE_MAP
          if (sMicroFade > 0.01) {
            float h0 = dot(sampledDiffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            float uvStep = 0.004;
            float hu = dot(texture2D(map, vMapUv + vec2(uvStep, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
            float hv = dot(texture2D(map, vMapUv + vec2(0.0, uvStep)).rgb, vec3(0.299, 0.587, 0.114));
            dHdu = (hu - h0) / uvStep;
            dHdv = (hv - h0) / uvStep;
            diffuseColor.rgb *= mix(1.0, mix(0.80, 1.07, h0), sMicroFade * 0.8);
          }
        #endif`)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        #ifdef USE_MAP
          if (sMicroFade > 0.01) {
            vec3 dPosX = dFdx(vViewPosition);
            vec3 dPosY = dFdy(vViewPosition);
            vec2 dUvX = dFdx(vMapUv);
            vec2 dUvY = dFdy(vMapUv);
            float dHdx = dHdu * dUvX.x + dHdv * dUvX.y;
            float dHdy = dHdu * dUvY.x + dHdv * dUvY.y;
            vec3 r1 = cross(dPosY, normal);
            vec3 r2 = cross(normal, dPosX);
            float det = dot(dPosX, r1);
            vec3 surfGrad = sign(det) * (dHdx * r1 + dHdy * r2);
            if (abs(det) > 1e-6) {
              normal = normalize(abs(det) * normal - (uMicroDepth * 0.075 * sMicroFade) * surfGrad);
            }
          }
        #endif`);
  };

  singleTexMicroCache.set(mat, m);
  singleTexMicroClones.add(m);
  return m;
}

function computeMeshVertexSlope(pos, i, gridInfo, fallbackSample, x, z) {
  if (gridInfo) {
    const { sx, sz, dx, dz } = gridInfo;
    const stride = sx + 1;
    const gx = i % stride;
    const gz = (i / stride) | 0;
    const il = gx > 0 ? i - 1 : i;
    const ir = gx < sx ? i + 1 : i;
    const iu = gz > 0 ? i - stride : i;
    const id = gz < sz ? i + stride : i;
    const spanX = (gx > 0 && gx < sx ? 2 : 1) * dx;
    const spanZ = (gz > 0 && gz < sz ? 2 : 1) * dz;
    return Math.hypot(
      (pos.getY(ir) - pos.getY(il)) / spanX,
      (pos.getY(id) - pos.getY(iu)) / spanZ
    );
  }
  if (!fallbackSample) return 0;
  return Math.hypot(
    (terrainBaseH(x + 3, z) - terrainBaseH(x - 3, z)) / 6,
    (terrainBaseH(x, z + 3) - terrainBaseH(x, z - 3)) / 6
  );
}

export function paintTerrainSplat(geometry, mode, offsetX = 0, offsetZ = 0, dirtyOpts = null, colorize = false) {
  const pos = geometry.attributes.position;
  const count = pos.count;
  const existingSplat = geometry.attributes.terrainSplat;
  const existingConc = geometry.attributes.terrainConcrete;
  const splat = existingSplat ? existingSplat.array : new Float32Array(count * 4);
  const concrete = existingConc ? existingConc.array : new Float32Array(count);

  if (!geometry.attributes.color) {
    const white = new Float32Array(count * 3);
    white.fill(1);
    geometry.setAttribute('color', new THREE.BufferAttribute(white, 3));
  }

  const colors = colorize ? geometry.attributes.color.array : null;
  const modeDef = MODES[mode];
  const sink = modeDef?.sink || 0;
  const gridInfo = geometry.userData.gridInfo || null;
  const partial = dirtyOpts && Number.isFinite(dirtyOpts.radius);
  const r2 = partial ? dirtyOpts.radius * dirtyOpts.radius : Infinity;

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i) + offsetX;
    const z = pos.getZ(i) + offsetZ;
    if (partial && ((x - dirtyOpts.centerX) ** 2 + (z - dirtyOpts.centerZ) ** 2) > r2) continue;

    const h = pos.getY(i) + sink;
    const slope = computeMeshVertexSlope(pos, i, gridInfo, !!modeDef?.sample, x, z);

    let grass = 0, dirt = 0, rock = 0, sand = 0, conc = 0;

    if (mode === 'world') {
      const R = PLAN.regionWeights(x, z, h);
      if (colors) {
        modeDef.color(_c, {x, z, h, sl: slope}, R);
        _c.toArray(colors, i * 3);
      }
      const shore = R.shore;
      const exposed = sstep(.44, .98, slope);
      const summit = sstep(126, 186, h + R.drift * .24);
      grass = (1 - R.desert) * (1 - shore) * (1 - exposed) * (1 - summit);
      sand = R.desert + shore * 1.25;
      dirt = .09 + R.desert * .14 + sstep(.24, .68, slope) * .33 + R.jungle * .09;
      rock = exposed + summit + R.desert * sstep(10, 40, h) * .5;
      // Broken bands of scrub and scree between the dry basin, meadow and
      // snow line. The grass system samples this same normalized field.
      const scrub = 4 * R.desert * (1 - R.desert) * (1 - shore);
      const scree = 4 * R.alpine * (1 - R.alpine);
      const exposure = .5 + .25 * Math.sin(x*.097 + z*.039) + .25 * Math.sin(z*.143 - x*.066);
      grass *= 1 - scrub * exposure * .58 - scree * .24;
      dirt += scrub * (.19 + .37 * exposure) + scree * .19;
      rock += scree * (.12 + slope * .55) + scrub * exposed * .32;
      if (h < -.5) { sand = 1.6; grass = 0; rock *= .3; }
      if (R.bank) {
        grass *= 1 - R.bank;
        dirt += R.bank * .86;
        rock += R.bank * .48;
        sand *= 1 - R.bank;
      }
    } else if (mode === 'mountains') {
      const riverBed = 1 - sstep(4, 14, Math.abs(x - riverX(z)));
      grass = 1 - sstep(55, 105, h);
      dirt = sstep(35, 85, h) * (1 - sstep(105, 150, h));
      rock = sstep(95, 150, h) + sstep(0.35, 0.75, slope);
      sand = riverBed * 0.8;
    } else if (mode === 'hills') {
      grass = 1 - sstep(45, 85, h);
      dirt = sstep(30, 70, h) * 0.5;
      rock = sstep(60, 100, h) + sstep(0.4, 0.8, slope);
    } else if (mode === 'alpine') {
      const creekBed = 1 - sstep(3, 9, Math.abs(x - frostCreekX(z)));
      grass = 1 - sstep(5, 9, h);
      dirt = sstep(4, 8, h) * 0.4;
      rock = sstep(7, 11, h) + sstep(0.35, 0.7, slope);
      sand = creekBed * 0.7;
    } else if (mode === 'jungle') {
      grass = 1;
      dirt = sstep(0.2, 0.5, slope) * 0.4;
      rock = sstep(0.45, 0.85, slope) * 0.6;
    } else if (mode === 'woods') {
      grass = 1;
      dirt = (1 - sstep(3, 8, Math.abs(z - 150))) * 0.6 + sstep(0.25, 0.6, slope) * 0.35;
    } else if (mode === 'desert') {
      sand = 1;
      rock = sstep(0.35, 0.7, slope) * 0.7;
      dirt = sstep(20, 70, h) * 0.25;
    } else if (mode === 'cove') {
      sand = 1;
      rock = sstep(0.4, 0.8, slope) * 0.5;
    } else if (mode === 'north') {
      grass = 1;
      dirt = sstep(0.25, 0.6, slope) * 0.35;
    } else {
      grass = 1;
      dirt = sstep(0.22, 0.55, slope) * 0.5;
      rock = sstep(0.45, 0.85, slope) * 0.7;
    }

    // Road & highway gravel/concrete verge blending (uses 5th splat channel)
    if (slope < 0.38 && h > 0.15 && h < 42) {
      const roadDist = z >= PLAN.mountainRoad.to && z <= PLAN.mountainRoad.from ? Math.abs(x - roadC(z)) : Infinity;
      const hwyDist = z >= I88.southEnd && z <= I88.northEnd ? Math.abs(x - I88.x) : Infinity;
      const roadVerge = (1 - sstep(9, 12, roadDist)) * 0.65;
      const hwyVerge = (1 - sstep(7.5, 11.0, hwyDist)) * 0.75;
      conc = Math.max(roadVerge, hwyVerge);
      if (conc > 0.05) {
        dirt += conc * 0.35;
      }
    }

    const sum = grass + dirt + rock + sand + conc || 1;
    splat[i * 4 + 0] = grass / sum;
    splat[i * 4 + 1] = dirt / sum;
    splat[i * 4 + 2] = rock / sum;
    splat[i * 4 + 3] = sand / sum;
    concrete[i] = conc / sum;
  }

  if (!existingSplat) {
    geometry.setAttribute('terrainSplat', new THREE.BufferAttribute(splat, 4));
  } else {
    existingSplat.needsUpdate = true;
  }
  if (!existingConc) {
    geometry.setAttribute('terrainConcrete', new THREE.BufferAttribute(concrete, 1));
  } else {
    existingConc.needsUpdate = true;
  }
  geometry.userData.terrainSplatMode = mode;
}

export function paintMeshTerrainSplat(mesh, mode) {
  paintTerrainSplat(mesh.geometry, mode, mesh.position.x, mesh.position.z);
  mesh.userData.terrainSplatMode = mode;
}

const _c = new THREE.Color();
const _c2 = new THREE.Color();
const _c3 = new THREE.Color();
const SCREE = new THREE.Color(0x8a8175);

// Convert constant sRGB swatches once, outside the vertex loop.
const groundPalette = {
  c163242: new THREE.Color(0x163242),
  c6f8a58: new THREE.Color(0x6f8a58),
  c84945c: new THREE.Color(0x84945c),
  cd9b878: new THREE.Color(0xd9b878),
  ccfa465: new THREE.Color(0xcfa465),
  ce6cf9a: new THREE.Color(0xe6cf9a),
  ca8603a: new THREE.Color(0xa8603a),
  c2f6b2c: new THREE.Color(0x2f6b2c),
  c3f8a38: new THREE.Color(0x3f8a38),
  c23521f: new THREE.Color(0x23521f),
  c5a4a34: new THREE.Color(0x5a4a34),
  c6e6e66: new THREE.Color(0x6e6e66),
  c7c8a58: new THREE.Color(0x7c8a58),
  c9a9560: new THREE.Color(0x9a9560),
  c8a7f68: new THREE.Color(0x8a7f68),
  c6a6358: new THREE.Color(0x6a6358),
  c5f9a45: new THREE.Color(0x5f9a45),
  c7dae55: new THREE.Color(0x7dae55),
  c3e7a3a: new THREE.Color(0x3e7a3a),
  c77705f: new THREE.Color(0x77705f),
  c6c6a64: new THREE.Color(0x6c6a64),
  cf2f6fa: new THREE.Color(0xf2f6fa),
  c646b42: new THREE.Color(0x646b42),
  c8e8658: new THREE.Color(0x8e8658),
  c4c5439: new THREE.Color(0x4c5439),
  c8d816f: new THREE.Color(0x8d816f),
  c6d6459: new THREE.Color(0x6d6459),
  c6f7545: new THREE.Color(0x6f7545),
  ca49664: new THREE.Color(0xa49664),
  c9b8e72: new THREE.Color(0x9b8e72),
  c756c5e: new THREE.Color(0x756c5e),
  c6b7a5c: new THREE.Color(0x6b7a5c),
  c8a9a6b: new THREE.Color(0x8a9a6b),
  cb3b380: new THREE.Color(0xb3b380),
  cffffff: new THREE.Color(0xffffff),
  ce5d3a1: new THREE.Color(0xe5d3a1),
  ccdb98a: new THREE.Color(0xcdb98a),
  ca6926c: new THREE.Color(0xa6926c),
  c2b5b49: new THREE.Color(0x2b5b49),
};

const MODES = {
  mountains: {
    sample: true, sink: 0.1, splat: 'mountains', blend: true, sculpt: true,
    color(c, { x, z, h, sl }) {
      const n = fbm(x * 0.04, z * 0.04, 3);
      const n2 = fbm(x * 0.012 + 7, z * 0.012, 3);
      // Dry olive chaparral -> sun-bleached sage -> warm granite/ochre
      c.set(0x646b42).lerp(_c2.set(0x8e8658), n);
      c.lerp(_c2.set(0x4c5439), sstep(25, 65, h) * (1 - n2 * 0.4));
      c.lerp(_c2.set(0x8d816f), sstep(75, 130, h));
      c.lerp(_c2.set(0x6d6459).lerp(SCREE, n), sstep(0.32, 0.72, sl));
      c.multiplyScalar(0.90 + 0.18 * n2);
      const rd = Math.abs(x - riverX(z));
      if (rd < 7.5) c.lerp(_c2.set(0x3a4a52), (1 - rd / 7.5) * 0.85);
    }
  },
  alpine: {
    sample: true, sink: 0, splat: 'alpine', blend: true, sculpt: true,
    color(c, { x, z, h }) {
      const snowLine = 6.5 + fbm(x * 0.05, z * 0.05, 2) * 2;
      c.set(0x6b7a5c);
      c.lerp(_c2.set(0x8a9a6b), sstep(3, 6, h));
      c.lerp(_c2.set(0xb3b380), sstep(snowLine - 3, snowLine + 2, h));
      c.lerp(_c2.set(0xffffff), sstep(snowLine, snowLine + 3, h));
      if (z > 132 && z < 316) {
        const cd = Math.abs(x - frostCreekX(z));
        if (cd < 7) c.lerp(_c2.set(0x4b5563), (1 - cd / 7) * 0.8);
      }
    }
  },
  hills: {
    sample: true, sink: 0.1, splat: 'hills', blend: true, sculpt: true,
    color(c, { x, z, h, sl }) {
      const n = fbm(x * 0.035, z * 0.035, 3);
      c.set(0x6f7545).lerp(_c2.set(0xa49664), n);
      c.lerp(_c2.set(0x9b8e72), sstep(38, 85, h));
      c.lerp(_c2.set(0x55753c), 1 - sstep(66, 100, Math.hypot(x - AHC.px, z - AHC.pz)));
      c.lerp(_c2.set(0x756c5e), sstep(0.32, 0.68, sl));
      c.multiplyScalar(0.90 + 0.18 * n);
    }
  },
  // sample:false => the mesh is a FLAT plateau at its row's y (jungle cy=1.5,
  // woods/cove 0.17, north 0.18). terrainBaseH() returns those exact heights so
  // terrainH() matches the rendered surface. Do NOT set sample:true here without
  // zeroing the row's at.y, or the plateau height is counted twice (trees float).
  jungle: { sample: false, sink: 0, splat: 'jungle', blend: true, sculpt: true },
  woods:  { sample: false, sink: 0, splat: 'woods',  blend: true, sculpt: true },
  cove:   { sample: false, sink: 0, splat: 'cove',   blend: true, sculpt: true },
  desert: { sample: false, sink: 0, splat: 'desert', blend: true, sculpt: true },
  north:  { sample: false, sink: 0, splat: 'north',  blend: true, sculpt: true },

  world: {
    sample: true, sink: 0, splat: 'world', blend: true, sculpt: true,
    color(c, { x, z, h, sl }, R = PLAN.regionWeights(x, z, h)) {
      const n = fbm(x * 0.035, z * 0.035, 3);
      if (h <= -5.5) {
        c.copy(groundPalette.c163242).multiplyScalar(0.92 + 0.16 * n);
        return;
      }
      const n2 = fbm(x * 0.008 + 5, z * 0.008, 3);
      // base: lowland green-grey (city plain / north plain)
      c.copy(groundPalette.c6f8a58).lerp(_c2.copy(groundPalette.c84945c), n);
      // desert
      if (R.desert > 0.01) {
        _c3.copy(groundPalette.cd9b878).lerp(_c2.copy(groundPalette.ccfa465), n).lerp(_c2.copy(groundPalette.ce6cf9a), n2 * 0.6);
        _c3.lerp(_c2.copy(groundPalette.ca8603a), sstep(8, 38, h) * 0.28 + sstep(0.45, 0.9, sl) * 0.52);
        c.lerp(_c3, R.desert);
      }
      if (R.jungle > 0.01) {
        _c3.copy(groundPalette.c2f6b2c).lerp(_c2.copy(groundPalette.c3f8a38), n).lerp(_c2.copy(groundPalette.c23521f), n2);
        _c3.lerp(_c2.copy(groundPalette.c5a4a34), sstep(0.5, 0.95, sl) * 0.8);
        _c3.lerp(_c2.copy(groundPalette.c6e6e66), sstep(55, 95, h));
        _c3.multiplyScalar(1-.62*PLAN.jungleCover(x,z));
        c.lerp(_c3, R.jungle);
      }
      if (R.north > 0.01) {
        _c3.copy(groundPalette.c7c8a58).lerp(_c2.copy(groundPalette.c9a9560), n);
        _c3.lerp(_c2.copy(groundPalette.c8a7f68), sstep(25, 90, h)).lerp(_c2.copy(groundPalette.c6a6358), sstep(0.45, 0.9, sl));
        c.lerp(_c3, R.north);
      }
      if (R.jp > 0.01) {
        _c3.copy(groundPalette.c5f9a45).lerp(_c2.copy(groundPalette.c7dae55), n).lerp(_c2.copy(groundPalette.c3e7a3a), sstep(10, 50, h) * n2);
        _c3.lerp(_c2.copy(groundPalette.c77705f), sstep(0.5, 0.95, sl) * 0.8);
        _c3.lerp(_c2.copy(groundPalette.c6c6a64), sstep(80, 112, h));
        _c3.lerp(_c2.copy(groundPalette.cf2f6fa), sstep(104, 124, h) * (1 - sstep(0.75, 1.0, sl)));
        c.lerp(_c3, R.jp);
      }
      if (R.mountains > 0.01) {
        const altitude = h + R.drift * .24;
        _c3.copy(groundPalette.c6f8a58).lerp(_c2.copy(groundPalette.c84945c), n2);
        _c3.lerp(_c2.copy(groundPalette.c4c5439), .52 * sstep(30, 125, altitude));
        _c3.lerp(_c2.copy(groundPalette.c8d816f), sstep(122, 178, altitude));
        _c3.lerp(_c2.copy(groundPalette.c6d6459), sstep(.45, .98, sl));
        _c3.lerp(_c2.copy(groundPalette.cf2f6fa), sstep(164, 202, altitude) * (1 - sstep(.6, 1.32, sl)));
        c.lerp(_c3, R.mountains);
      }
      if (R.hills > 0.01) {
        _c3.copy(groundPalette.c6f7545).lerp(_c2.copy(groundPalette.ca49664), n);
        _c3.lerp(_c2.copy(groundPalette.c9b8e72), sstep(38, 85, h));
        _c3.lerp(_c2.copy(groundPalette.c756c5e), sstep(0.32, 0.68, sl));
        c.lerp(_c3, R.hills);
      }
      if (R.alpine > 0.01) {
        _c3.copy(groundPalette.c6b7a5c).lerp(_c2.copy(groundPalette.c8a9a6b), sstep(3, 6, h)).lerp(_c2.copy(groundPalette.cb3b380), sstep(4, 8, h));
        _c3.lerp(_c2.copy(groundPalette.cffffff), sstep(8, 14, h) * .52);
        c.lerp(_c3, R.alpine);
      }
      // shoreline: wet sand ring, then the seabed fades sand -> silt
      const beachW = R.shore;
      if (beachW > 0) c.lerp(_c2.copy(groundPalette.ce5d3a1), beachW * 0.9);
      if (h < 0.1 && beachW > .5) {
        const dep = sstep(0.0, 5.5, -h);
        c.copy(groundPalette.ccdb98a).lerp(_c2.copy(groundPalette.ca6926c), sstep(-0.1, 0.4, -h)).lerp(_c2.copy(groundPalette.c2b5b49), sstep(1.2, 2.8, -h) * 0.5 * n2)
          .lerp(_c2.copy(groundPalette.c163242), dep);
      }
      if (R.bank) c.lerp(_c2.copy(groundPalette.c5a4a34).lerp(SCREE, n), R.bank);
      c.multiplyScalar(0.92 + 0.16 * n);
    }
  },

  range: {
    sample: true, sink: 0.1, splat: null, blend: false, sculpt: false,
    color(c, { x, z, h }) {
      const n = fbm(x * 0.05, z * 0.05, 3);
      c.set(0x547a3a).lerp(_c2.set(0x6e8a45), n);
      c.lerp(_c2.set(0x8a8070), sstep(95, 150, h));
      c.lerp(_c2.set(0xf2f6fa), sstep(150, 178, h));
    }
  },
  plain: { sample: false, sink: 0, splat: null, blend: true, sculpt: true }
};

function recolorHeightfieldVertices(geometry, mode, cx, cz, dirtyOpts = null) {
  if (!mode?.color) return;
  const pos = geometry.attributes.position;
  const count = pos.count;
  const existingCol = geometry.attributes.color;
  const col = existingCol ? existingCol.array : new Float32Array(count * 3);
  const gridInfo = geometry.userData.gridInfo || null;
  const sink = mode.sink || 0;
  const partial = dirtyOpts && Number.isFinite(dirtyOpts.radius);
  const r2 = partial ? dirtyOpts.radius * dirtyOpts.radius : Infinity;

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i) + cx;
    const z = pos.getZ(i) + cz;
    if (partial && ((x - dirtyOpts.centerX) ** 2 + (z - dirtyOpts.centerZ) ** 2) > r2) continue;

    const h = pos.getY(i) + sink;
    const sl = computeMeshVertexSlope(pos, i, gridInfo, !!mode.sample, x, z);
    mode.color(_c, { x, z, h, sl });

    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }

  if (!existingCol) {
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  } else {
    existingCol.needsUpdate = true;
  }
}

let plainVertexMat = null;
function vertexOnlyMat() {
  if (!plainVertexMat) {
    plainVertexMat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 1, flatShading: true
    });
    plainVertexMat.userData.shared = true;
  }
  return plainVertexMat;
}

function ensureVertexColors(geo) {
  if (geo.attributes.color) return;
  const white = new Float32Array(geo.attributes.position.count * 3);
  white.fill(1);
  geo.setAttribute('color', new THREE.BufferAttribute(white, 3));
}

// ============================================================================
// Surrounding Out-of-Bounds Ocean (eliminates void past map edges)
// ============================================================================

const OUTER_OCEAN_EXTENT = 16000;
const OUTER_OCEAN_DEFAULT_Y = 0.20;
const OUTER_OCEAN_BED_Y = -18;

// [PATCHED: terrain-water-helpers-v2]
const _twSunDir = new THREE.Vector3(0.44, 0.66, -0.61);
const _twSunColor = new THREE.Color(1.0, 0.97, 0.90);
let _twFogMode = 0.0;
let _twFogDensity = 0.0;
let _twFogNear = 100.0;
let _twFogFar = 1000.0;
let _terrainWaterDetailTex = null;

function getTerrainWaterDetailTexture() {
  if (_terrainWaterDetailTex) return _terrainWaterDetailTex;
  const size = 256;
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
    const ab = a + (b - a) * sx;
    return ab + ((c + (d - c) * sx) - ab) * sy;
  };

  const ridgedNoise = (u, v, period, seed) => {
    const n = smoothNoise(u, v, period, seed) * 2.0 - 1.0;
    const r = 1.0 - Math.abs(n);
    return r * r;
  };

  const voronoiCaustic = (u, v, cells, seed) => {
    const x = u * cells;
    const y = v * cells;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const cMask = cells - 1;
    let d1Sq = 8.0, d2Sq = 8.0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = (ix + ox) & cMask;
        const cy = (iy + oy) & cMask;
        const px = ox + hash(cx, cy, seed) - fx;
        const py = oy + hash(cx, cy, seed + 97) - fy;
        const dSq = px * px + py * py;
        if (dSq < d1Sq) { d2Sq = d1Sq; d1Sq = dSq; }
        else if (dSq < d2Sq) { d2Sq = dSq; }
      }
    }
    const edge = Math.max(0, 1.0 - Math.min(1.0, (Math.sqrt(d2Sq) - Math.sqrt(d1Sq)) * 2.7));
    return Math.pow(edge, 2.6);
  };

  const rippleH = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const fBase = smoothNoise(u, v, 4, 7) * 0.36
        + smoothNoise(u, v, 8, 11) * 0.25
        + smoothNoise(u, v, 16, 23) * 0.17
        + smoothNoise(u, v, 32, 37) * 0.13
        + smoothNoise(u, v, 64, 43) * 0.09;
      const fVein = ridgedNoise(u + 0.13, v + 0.27, 8, 59) * 0.55
        + ridgedNoise(u, v, 16, 73) * 0.45;
      const foam = Math.min(1.0, fBase * 0.62 + fVein * 0.44);
      const caust = Math.min(
        1.0,
        voronoiCaustic(u, v, 8, 53) * 0.68 + voronoiCaustic(u + 0.37, v + 0.19, 16, 71) * 0.48
      );
      data[idx * 4] = Math.round(foam * 255);
      data[idx * 4 + 1] = Math.round(caust * 255);
      rippleH[idx] = smoothNoise(u, v, 4, 97) * 0.24
        + ridgedNoise(u, v, 8, 109) * 0.30
        + smoothNoise(u, v, 16, 131) * 0.22
        + ridgedNoise(u + 0.21, v + 0.43, 32, 163) * 0.16
        + smoothNoise(u, v, 64, 197) * 0.08;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask, yp = (y + 1) & mask;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask, xp = (x + 1) & mask;
      const idx = y * size + x;
      const dx = (rippleH[y * size + xp] - rippleH[y * size + xm]) * 6.8;
      const dz = (rippleH[yp * size + x] - rippleH[ym * size + x]) * 6.8;
      data[idx * 4 + 2] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
      data[idx * 4 + 3] = Math.max(0, Math.min(255, Math.round(128 + dz * 127)));
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _terrainWaterDetailTex = tex;
  return tex;
}

function syncTerrainWaterAtmosphere() {
  _twFogMode = 0.0;
  _twFogDensity = 0.0;
  _twFogNear = 100.0;
  _twFogFar = 1000.0;
  if (scene && scene.fog) {
    if (scene.fog.isFogExp2 || ('density' in scene.fog && !('near' in scene.fog))) {
      _twFogMode = 2.0;
      _twFogDensity = scene.fog.density ?? 0.0;
    } else if (scene.fog.isFog || ('near' in scene.fog && 'far' in scene.fog)) {
      _twFogMode = 1.0;
      _twFogNear = scene.fog.near ?? 100.0;
      _twFogFar = scene.fog.far ?? 1000.0;
    }
  }

  if (sunLight && sunLight.target) {
    _twSunDir.subVectors(sunLight.position, sunLight.target.position);
    if (_twSunDir.lengthSq() > 1e-4) _twSunDir.normalize();
    else _twSunDir.set(0.44, 0.66, -0.61);
    const sInt = Math.min(1.25, Math.max(0, sunLight.intensity ?? 1));
    _twSunColor.copy(sunLight.color).multiplyScalar(sInt);
  }
}

function applyTerrainWaterAtmosphere(uniforms) {
  if (!uniforms) return;
  uniforms.uSunDir.value.copy(_twSunDir);
  uniforms.uSunColor.value.copy(_twSunColor);
  uniforms.uFogMode.value = _twFogMode;
  uniforms.uFogDensity.value = _twFogDensity;
  uniforms.uFogNear.value = _twFogNear;
  uniforms.uFogFar.value = _twFogFar;
}

const outerOceanState = {
  autoMinX: Infinity,
  autoMaxX: -Infinity,
  autoMinZ: Infinity,
  autoMaxZ: -Infinity,
  manualBounds: null,
  surfaceY: OUTER_OCEAN_DEFAULT_Y,
  extent: OUTER_OCEAN_EXTENT,
  shallowColor: 0x1a9ea3,
  deepColor: 0x06293f,
  foamColor: 0xeaf4f8,
  group: null,
  mat: null,
  map: null,
  uniforms: null,
  seabedMat: null,
  skirtMat: null,
  strips: [],
  seabeds: [],
  skirts: [],
  bodies: [],
  zones: []
};

// [PATCHED: outer-ocean-shader-v2]
function createOuterOceanShaderMaterial({
  shallowColor = 0x1a9ea3,
  deepColor = 0x06293f,
  foamColor = 0xeaf4f8
} = {}) {
  syncTerrainWaterAtmosphere();

  const uniforms = {
    uTime: { value: riverElapsed },
    uMapBounds: { value: new THREE.Vector4(-500, 500, -500, 500) },
    uDetailMap: { value: getTerrainWaterDetailTexture() },
    uShallowColor: { value: new THREE.Color(shallowColor) },
    uDeepColor: { value: new THREE.Color(deepColor) },
    uFoamColor: { value: new THREE.Color(foamColor) },
    ...airFogUniforms,
    uSunDir: { value: _twSunDir.clone() },
    uSunColor: { value: _twSunColor.clone() },
    uFogMode: { value: _twFogMode },
    uFogDensity: { value: _twFogDensity },
    uFogNear: { value: _twFogNear },
    uFogFar: { value: _twFogFar }
  };

  const vertexShader = `
uniform float uTime;
uniform vec4 uMapBounds;

varying vec3 vWorldPosO;
varying vec3 vToCamO;
varying float vShoreDistO;

void main() {
  vec4 wp0 = modelMatrix * vec4(position, 1.0);
  vec2 clampedXZ0 = clamp(wp0.xz, vec2(uMapBounds.x, uMapBounds.z), vec2(uMapBounds.y, uMapBounds.w));
  float dShore0 = length(wp0.xz - clampedXZ0);

  // Subtle long-period swells far from the map boundary; zero at the skirt seam
  float waveAtten = exp(-dShore0 * 0.0028) * smoothstep(0.0, 24.0, dShore0);
  float swell = (
    sin(dot(wp0.xz, vec2(0.8384, 0.5450)) * 0.26 - uTime * 1.45) * 0.14 +
    sin(dot(wp0.xz, vec2(-0.4226, 0.9063)) * 0.39 - uTime * 1.78) * 0.08
  ) * waveAtten;

  vec3 wp = wp0.xyz + vec3(0.0, swell, 0.0);
  vWorldPosO = wp;
  vToCamO = cameraPosition - wp;
  vShoreDistO = dShore0;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

  const fragmentShader = `
uniform float uTime;
uniform vec4 uMapBounds;
uniform sampler2D uDetailMap;
uniform vec3 uShallowColor;
uniform vec3 uDeepColor;
uniform vec3 uFoamColor;
${waterAir}
uniform vec3 uSunDir;
uniform vec3 uSunColor;

varying vec3 vWorldPosO;
varying vec3 vToCamO;
varying float vShoreDistO;

${OCEAN_HIGHLIGHT}
void addFragWave(vec2 p, float t, vec2 dir, float k, float amp, float q, float spd, float w, inout float h, inout vec2 grad, inout float pinch) {
  float phase = dot(p, dir) * k - t * spd;
  float s = sin(phase);
  float c = cos(phase);
  float a = amp * w;
  h += a * s;
  grad += dir * (k * a * c);
  pinch += q * w * s;
}

void main() {
  vec2 clampedXZ = clamp(vWorldPosO.xz, vec2(uMapBounds.x, uMapBounds.z), vec2(uMapBounds.y, uMapBounds.w));
  float dShoreRaw = length(vWorldPosO.xz - clampedXZ);
  float coastWarp = (sin(vWorldPosO.x * 0.017 + vWorldPosO.z * 0.011) * 0.55
                   + sin(vWorldPosO.z * 0.023 - vWorldPosO.x * 0.013) * 0.45)
                  * smoothstep(1.5, 42.0, dShoreRaw) * 8.5;
  float dShore = max(0.0, dShoreRaw + coastWarp);
  float viewDistO = length(vToCamO);
  vec3 V_o = vToCamO / max(viewDistO, 1e-4);

  float dayAmt = uAirDay;
  vec3 activeLightDir = normalize(uSunDir);
  vec3 activeLightCol = uSunColor;

  // Per-pixel Gerstner-synced swells (zero coarse-mesh aliasing across 16 km strips)
  float fragH = 0.0;
  vec2 waveGrad = vec2(0.0);
  float pinchSum = 0.0;
  float w1Fade = (1.0 - smoothstep(260.0, 950.0, viewDistO)) * 1.15;
  float w2Fade = (1.0 - smoothstep(150.0, 550.0, viewDistO)) * 1.15;
  float w3Fade = smoothstep(280.0, 80.0, viewDistO) * 0.85;
  addFragWave(vWorldPosO.xz, uTime, vec2(0.8384, 0.5450), 0.26, 0.210, 0.26, 1.45, w1Fade, fragH, waveGrad, pinchSum);
  addFragWave(vWorldPosO.xz, uTime, vec2(-0.4226, 0.9063), 0.39, 0.150, 0.20, 1.78, w2Fade, fragH, waveGrad, pinchSum);
  addFragWave(vWorldPosO.xz, uTime, vec2(0.6820, -0.7314), 0.66, 0.088, 0.15, 2.28, w3Fade, fragH, waveGrad, pinchSum);

  float waveHNorm = smoothstep(-0.24, 0.30, fragH / 0.85);
  float pinch = clamp((pinchSum - 0.08) * 1.65, 0.0, 1.0) * smoothstep(-0.08, 0.18, fragH);

  // Tight world-space ripple UVs synced with water.js (~14 m, 6.0 m, 2.4 m)
  vec2 uvDet1 = vWorldPosO.xz * 0.072 + vec2(uTime * 0.026, uTime * 0.017);
  vec2 uvDet2 = vec2(
    vWorldPosO.x * 0.132 - vWorldPosO.z * 0.099,
    vWorldPosO.x * 0.099 + vWorldPosO.z * 0.132
  ) + vec2(-uTime * 0.031, uTime * 0.041);
  vec2 uvDet3 = vec2(
    vWorldPosO.x * 0.220 + vWorldPosO.z * 0.352,
    -vWorldPosO.x * 0.352 + vWorldPosO.z * 0.220
  ) + vec2(uTime * 0.048, -uTime * 0.039);

  vec4 det1 = texture2D(uDetailMap, uvDet1);
  vec4 det2 = texture2D(uDetailMap, uvDet2);
  vec4 det3 = texture2D(uDetailMap, uvDet3);

  float fade1 = smoothstep(320.0, 22.0, viewDistO);
  float fade2 = smoothstep(185.0, 12.0, viewDistO);
  float fade3 = smoothstep(80.0, 5.0, viewDistO);
  vec2 n1 = det1.ba * 2.0 - 1.0;
  vec2 n2 = det2.ba * 2.0 - 1.0;
  vec2 n3 = det3.ba * 2.0 - 1.0;
  vec2 g1 = n1 * (0.42 * fade1);
  vec2 g2 = vec2(n2.x * 0.80 + n2.y * 0.60, -n2.x * 0.60 + n2.y * 0.80) * (0.36 * fade2);
  vec2 g3 = vec2(n3.x * 0.53 - n3.y * 0.85, n3.x * 0.85 + n3.y * 0.53) * (0.26 * fade3);
  vec2 capGrad = g1 + g2 + g3;

  // Lacy organic coastal surf + open-ocean crest foam
  float lace = det1.r * 0.44 + det2.r * 0.36 + det3.r * 0.32;
  float surfBand = 1.0 - smoothstep(0.0, 7.5, dShore);
  float surfRoll = sin(dShore * 1.45 - uTime * 2.25 + det1.r * 3.0) * 0.5 + 0.5;
  float shoreFoam = surfBand * smoothstep(0.50, 0.90, surfRoll * 0.55 + lace * 0.65) * 0.68;

  float crestMask = smoothstep(0.14, 0.58, pinch + waveHNorm * 0.22) * smoothstep(650.0, 90.0, viewDistO);
  float crestFoam = crestMask * smoothstep(0.56, 0.88, lace * 0.82 + det2.r * 0.34) * 0.78;
  float ridgeVeins = smoothstep(0.42, 0.88, waveHNorm)
    * smoothstep(0.72, 0.94, det1.r * 0.48 + det2.r * 0.58)
    * smoothstep(500.0, 80.0, viewDistO) * 0.30;
  float totalFoamO = clamp(shoreFoam + crestFoam + ridgeVeins, 0.0, 1.0);

  float faceSign = gl_FrontFacing ? 1.0 : -1.0;
  capGrad *= (1.0 - totalFoamO * 0.58);
  vec3 N_o = normalize(vec3(
    -waveGrad.x - capGrad.x * 0.88,
    1.0,
    -waveGrad.y - capGrad.y * 0.88
  )) * faceSign;

  // Depth absorption matching water.js coastal teal -> deep slate-navy
  vec3 shallowRich = mix(vec3(0.012, 0.295, 0.305), uShallowColor, 0.58);
  vec3 deepRich = vec3(.005,.026,.052);
  float effDepth = clamp(dShore * 0.28, 0.0, 22.0);
  vec3 transmittance = exp(-vec3(1.32, 0.50, 0.26) * effDepth);
  vec3 baseOcean = mix(deepRich, shallowRich, clamp(transmittance, vec3(0.0), vec3(1.0)));

  float ndl = max(dot(N_o, activeLightDir), 0.0);
  baseOcean *= mix(0.66, 1.08, waveHNorm) * (0.72 + 0.42 * ndl) * mix(0.28, 1.0, dayAmt);

  // Backlit emerald-aqua SSS on swells
  float crestThinness = smoothstep(0.22, 0.88, waveHNorm) * (0.42 + 0.58 * pinch);
  float backDot = max(dot(V_o, -activeLightDir + N_o * 0.58), 0.0);
  float backScatter = pow(max(backDot, 1e-5), 2.3);
  float ambientCrest = (0.36 + 0.64 * (dot(N_o, activeLightDir) * 0.5 + 0.5)) * crestThinness;
  vec3 sssTint = mix(vec3(.011,.075,.10), vec3(.034,.15,.18), crestThinness);
  vec3 sssCol = sssTint * (ambientCrest * 0.68 + backScatter * crestThinness * 0.92)
    * mix(vec3(0.35, 0.52, 0.68), activeLightCol, 0.78) * (0.25 + 0.85 * dayAmt)
    * smoothstep(750.0, 140.0, viewDistO);

  vec3 foamLit = uFoamColor * mix(vec3(0.28, 0.36, 0.48), vec3(0.95, 0.97, 1.0), 0.25 + 0.75 * max(ndl, 0.25))
    * mix(0.38, 1.0, dayAmt);
  vec3 waterCol = baseOcean + sssCol * (1.0 - totalFoamO * 0.75);
  waterCol = mix(waterCol, foamLit, totalFoamO);

  vec3 finalCol;
  float alpha;
  if (gl_FrontFacing) {
    float NdotV = max(dot(N_o, V_o), 0.0);
    float fresnel = 0.025 + 0.975 * pow(max(1.0 - NdotV, 1e-5), 4.6);
    float reflStrength = clamp(0.06 + 0.56 * fresnel, 0.06, 0.62) * (1.0 - totalFoamO * 0.85);

    vec3 R_o = reflect(-V_o, N_o);
    float reflUp = clamp(R_o.y, 0.0, 1.0);

    vec3 skyReflO = skyRadiance(R_o);
    vec2 cloudUV = (R_o.xz / (reflUp + 1.0)) * 0.48 + vec2(uTime * 0.0025, -uTime * 0.0018);
    float cloudMask = smoothstep(0.50, 0.84, texture2D(uDetailMap, cloudUV).r) * smoothstep(0.03, 0.28, reflUp);
    vec3 cloudCol = uAirHaze * 0.65 + uAirGlow * 0.28;
    skyReflO = mix(skyReflO, cloudCol, cloudMask * 0.45);

    finalCol = mix(waterCol, skyReflO, reflStrength);

    vec3 sunGlint = activeLightCol * oceanHighlight(N_o, V_o, activeLightDir, NdotV, viewDistO);
    finalCol += sunGlint * (1.0 - totalFoamO * 0.90);

    float depthAlpha = mix(0.84, 0.98, smoothstep(0.0, 38.0, dShore));
    alpha = clamp(max(depthAlpha, totalFoamO * 0.94), 0.0, 1.0);
  } else {
    float NdotV = max(dot(N_o, V_o), 0.0);
    float snellWindow = smoothstep(0.32, 0.78, NdotV);
    vec3 underwaterTint = vec3(0.015, 0.14, 0.22);
    vec3 snellSky = mix(shallowRich, uAirTop, 0.50) * (0.35 + 0.65 * dayAmt);
    finalCol = mix(underwaterTint, snellSky, snellWindow * 0.75);
    alpha = 0.96;
  }

  finalCol = waterAtmosphere(finalCol, -vToCamO);

  if (any(isnan(finalCol)) || any(isinf(finalCol))) finalCol = vec3(0.01, 0.08, 0.16);
  finalCol = clamp(finalCol, vec3(0.0), vec3(1.85));

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

  const mat = shaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false
  });

  return { mat, map: null, uniforms };
}

function getActiveMapBounds() {
  if (outerOceanState.manualBounds) {
    const [minX, maxX, minZ, maxZ] = outerOceanState.manualBounds;
    return {
      minX: Math.min(minX, maxX),
      maxX: Math.max(minX, maxX),
      minZ: Math.min(minZ, maxZ),
      maxZ: Math.max(minZ, maxZ)
    };
  }
  if (!Number.isFinite(outerOceanState.autoMinX) ||
      !Number.isFinite(outerOceanState.autoMaxX) ||
      !Number.isFinite(outerOceanState.autoMinZ) ||
      !Number.isFinite(outerOceanState.autoMaxZ)) {
    return null;
  }
  return {
    minX: outerOceanState.autoMinX,
    maxX: outerOceanState.autoMaxX,
    minZ: outerOceanState.autoMinZ,
    maxZ: outerOceanState.autoMaxZ
  };
}

function ensureOuterOceanObjects(parent = worldRoot) {
  if (outerOceanState.group) return;

  const grp = new THREE.Group();
  grp.userData.studioName = 'Surrounding ocean';
  grp.userData.studioSelectable = false;
  parent.add(grp);

  const { mat, map, uniforms } = createOuterOceanShaderMaterial({
    shallowColor: outerOceanState.shallowColor,
    deepColor: outerOceanState.deepColor,
    foamColor: outerOceanState.foamColor
  });

  const seabedMat = new THREE.MeshStandardMaterial({
    color: 0x072438,
    roughness: 1,
    metalness: 0,
    fog: true
  });
  seabedMat.userData.studioSelectable = false;

  const skirtMat = resolveMat('redrock');

  const strips = [];
  const seabeds = [];
  const skirts = [];
  const bodies = [];
  const zones = [];

  for (let i = 0; i < 4; i++) {
    const waterGeo = new THREE.PlaneGeometry(1, 1, 24, 24);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(waterGeo, mat);
    waterMesh.renderOrder = 1;
    waterMesh.userData.studioName = `Outer ocean [${i}]`;
    waterMesh.userData.studioSelectable = false;
    grp.add(waterMesh);
    strips.push(waterMesh);

    const bedGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMesh = new THREE.Mesh(bedGeo, seabedMat);
    bedMesh.renderOrder = -2;
    bedMesh.userData.studioName = `Outer seabed [${i}]`;
    bedMesh.userData.studioSelectable = false;
    grp.add(bedMesh);
    seabeds.push(bedMesh);

    const skirtGeo = new THREE.BoxGeometry(1, 1, 1);
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.receiveShadow = true;
    skirtMesh.userData.studioName = `Coastal shelf [${i}]`;
    skirtMesh.userData.studioSelectable = false;
    grp.add(skirtMesh);
    skirts.push(skirtMesh);

    const body = {
      id: `outer_ocean_${i}`,
      minX: 0,
      maxX: 0,
      minZ: 0,
      maxZ: 0,
      surfaceY: outerOceanState.surfaceY,
      bedY: OUTER_OCEAN_BED_Y,
      bedFn: () => OUTER_OCEAN_BED_Y,
      waveScale: 0.45,
      currentX: 0,
      currentZ: 0,
      isOcean: true,
      mesh: waterMesh
    };
    const zone = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
    waterBodies.push(body);
    waterZones.push(zone);
    bodies.push(body);
    zones.push(zone);
  }

  outerOceanState.group = grp;
  outerOceanState.mat = mat;
  outerOceanState.map = map;
  outerOceanState.uniforms = uniforms;
  outerOceanState.seabedMat = seabedMat;
  outerOceanState.skirtMat = skirtMat;
  outerOceanState.strips = strips;
  outerOceanState.seabeds = seabeds;
  outerOceanState.skirts = skirts;
  outerOceanState.bodies = bodies;
  outerOceanState.zones = zones;
}

function syncSurroundingOcean() {
  const b = getActiveMapBounds();
  if (!b || b.maxX - b.minX < 1 || b.maxZ - b.minZ < 1) return;

  ensureOuterOceanObjects(worldRoot);

  const { minX, maxX, minZ, maxZ } = b;
  const ext = outerOceanState.extent;
  const seaY = outerOceanState.surfaceY;
  const bedY = OUTER_OCEAN_BED_Y;
  const mapW = maxX - minX;
  const mapD = maxZ - minZ;
  const fullD = mapD + ext * 2;

  outerOceanState.uniforms.uMapBounds.value.set(minX, maxX, minZ, maxZ);
  outerOceanState.uniforms.uShallowColor.value.set(outerOceanState.shallowColor);
  outerOceanState.uniforms.uDeepColor.value.set(outerOceanState.deepColor);
  outerOceanState.uniforms.uFoamColor.value.set(outerOceanState.foamColor);

  // 4 non-overlapping ocean quadrants surrounding [minX, maxX, minZ, maxZ]:
  // 0: West, 1: East, 2: North, 3: South
  const rects = [
    [minX - ext, minX,       minZ - ext, maxZ + ext],
    [maxX,       maxX + ext, minZ - ext, maxZ + ext],
    [minX,       maxX,       minZ - ext, minZ],
    [minX,       maxX,       maxZ,       maxZ + ext]
  ];

  // Underwater coastal skirts sealing the perimeter from just below seaY down to bedY
  const skirtTop = seaY - 0.04;
  const skirtH = skirtTop - bedY;
  const skirtMidY = (skirtTop + bedY) * 0.5;
  const skirtThick = 3.0;
  const skirtSpecs = [
    [minX - skirtThick * 0.5, skirtMidY, (minZ + maxZ) * 0.5, skirtThick, skirtH, mapD + skirtThick * 2],
    [maxX + skirtThick * 0.5, skirtMidY, (minZ + maxZ) * 0.5, skirtThick, skirtH, mapD + skirtThick * 2],
    [(minX + maxX) * 0.5, skirtMidY, minZ - skirtThick * 0.5, mapW, skirtH, skirtThick],
    [(minX + maxX) * 0.5, skirtMidY, maxZ + skirtThick * 0.5, mapW, skirtH, skirtThick]
  ];

  for (let i = 0; i < 4; i++) {
    const [x0, x1, z0, z1] = rects[i];
    const w = Math.max(1, x1 - x0);
    const d = Math.max(1, z1 - z0);
    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;

    const strip = outerOceanState.strips[i];
    strip.position.set(cx, seaY, cz);
    strip.scale.set(w, 1, d);

    const bed = outerOceanState.seabeds[i];
    bed.position.set(cx, bedY, cz);
    bed.scale.set(w, 1, d);

    const [sx, sy, sz, sw, sh, sd] = skirtSpecs[i];
    const skirt = outerOceanState.skirts[i];
    skirt.position.set(sx, sy, sz);
    skirt.scale.set(sw, sh, sd);

    const body = outerOceanState.bodies[i];
    body.minX = x0;
    body.maxX = x1;
    body.minZ = z0;
    body.maxZ = z1;
    body.surfaceY = seaY;

    const zone = outerOceanState.zones[i];
    zone.minX = x0;
    zone.maxX = x1;
    zone.minZ = z0;
    zone.maxZ = z1;
  }

  // Keep fullD referenced to silence unused-var linters if any
  void fullD;
}

function expandMapBounds(x0, x1, z0, z1) {
  if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(z0) || !Number.isFinite(z1)) return;
  const loX = Math.min(x0, x1);
  const hiX = Math.max(x0, x1);
  const loZ = Math.min(z0, z1);
  const hiZ = Math.max(z0, z1);
  if (hiX - loX < 1 || hiZ - loZ < 1) return;

  const changed =
    loX < outerOceanState.autoMinX ||
    hiX > outerOceanState.autoMaxX ||
    loZ < outerOceanState.autoMinZ ||
    hiZ > outerOceanState.autoMaxZ;

  if (changed) {
    outerOceanState.autoMinX = Math.min(outerOceanState.autoMinX, loX);
    outerOceanState.autoMaxX = Math.max(outerOceanState.autoMaxX, hiX);
    outerOceanState.autoMinZ = Math.min(outerOceanState.autoMinZ, loZ);
    outerOceanState.autoMaxZ = Math.max(outerOceanState.autoMaxZ, hiZ);
  }
  if (!outerOceanState.manualBounds && (changed || !outerOceanState.group)) {
    syncSurroundingOcean();
  }
}

export function buildSurroundingOcean({
  bounds = null,
  y = OUTER_OCEAN_DEFAULT_Y,
  extent = OUTER_OCEAN_EXTENT,
  shallow = 0x1a9ea3,
  deep = 0x06293f,
  foam = 0xeaf4f8
} = {}) {
  if (Array.isArray(bounds) && bounds.length === 4) {
    outerOceanState.manualBounds = [bounds[0], bounds[1], bounds[2], bounds[3]];
  }
  outerOceanState.surfaceY = y;
  outerOceanState.extent = Math.max(500, extent);
  outerOceanState.shallowColor = shallow;
  outerOceanState.deepColor = deep;
  outerOceanState.foamColor = foam;
  syncSurroundingOcean();
  return outerOceanState.group;
}

export function buildTerrainPlane(row) {
  const [x, y, z] = row.at;
  const w = row.w, d = row.d;
  const sx = row.seg?.[0] ?? Math.max(1, Math.ceil(w / 2));
  const sz = row.seg?.[1] ?? Math.max(1, Math.ceil(d / 2));

  const geo = new THREE.PlaneGeometry(w, d, sx, sz);
  geo.rotateX(-Math.PI / 2);
  geo.userData.gridInfo = { sx, sz, dx: w / sx, dz: d / sz };

  const baseMat = groundMat(row.surface || 'grass', {
    color: row.color ?? 0xffffff,
    repeatX: (row.repeat || [1, 1])[0],
    repeatY: (row.repeat || [1, 1])[1],
    roughness: row.roughness ?? 0.95,
    metalness: row.metalness ?? 0
  });
  const mat = applyTextureMicrodepth(baseMat, row.microDepth ?? 0.05);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  mesh.userData.studioName = row.name || row.id || 'Ground';
  if (row.mode) mesh.userData.terrainMode = row.mode;
  (row.parent || worldRoot).add(mesh);

  coverRect(x,z,w,d,y,(row.surface || 'grass') === 'grass');
  const thick = row.colliderThick ?? 1.0;
  addSolidBox(x - w / 2, x + w / 2, y - thick, y, z - d / 2, z + d / 2,
    row.colliderTag || 'terrain_plane', true);

  registerSculptableTerrain(mesh);
  if (row.splat) paintMeshTerrainSplat(mesh, row.splat);
  expandMapBounds(x - w / 2, x + w / 2, z - d / 2, z + d / 2);
  return mesh;
}

// Optional baked Float32 heights. Studio edits, material weights, colliders
// and runtime sampling still run through the original live pipeline.
let tileData=null, tileIndex=null;
export const terrainReady=fetch(new URL('../assets/terrain.bin?v=sunnyvale-strand',import.meta.url))
  .then(r=>{if(!r.ok) throw Error(r.status);return r.arrayBuffer();})
  .then(buf=>{
    const size=new DataView(buf).getUint32(0,true);
    if(size<8 || size>250000 || size%4)throw Error('invalid header');
    tileIndex=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,size-4)));
    tileData=new Float32Array(buf,size);
  }).catch(err=>console.warn('Using procedural terrain',err));
function buildSingleHeightfieldTile({ row, mode, cx, cy, cz, w, d, sx, sz, parent, suffix = '' }) {
  const geo = new THREE.PlaneGeometry(w, d, sx, sz);
  geo.rotateX(-Math.PI / 2);
  geo.userData.gridInfo = { sx, sz, dx: w / sx, dz: d / sz };

  const pos = geo.attributes.position;
  const count = pos.count;
  const rec=row.mode==='world' && tileData && tileIndex[[row.id,sx,sz,cx,cy,cz,w,d].join('|')];
  const baked=rec && rec[1]===count && rec[0]+count<=tileData.length ? rec : null;
  if(baked)geo.userData.baked=true;

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i) + cx;
    const z = pos.getZ(i) + cz;
    let h = baked ? tileData[baked[0]+i] : mode.sample ? terrainBaseH(x, z) : 0;
    if (row.mode === 'hills' && h < -90 && Math.abs(x + 196) < 0.01 && z > -172 && z < 108) {
      h = hillsH(x, z);
    }
    pos.setY(i, h - (mode.sink || 0));
  }
  pos.needsUpdate = true;

  // Odd vertices on a fine tile must lie on the neighboring coarse edge.
  if (row.matchEdges) {
    const [left, right, top, bottom] = row.matchEdges;
    const stitch = (start, stride, cells, step) => {
      for (let j = 0; j < cells; j += step) {
        const k = start + j * stride;
        const a=pos.getY(k), b=pos.getY(k+step*stride);
        for(let i=1;i<step;i++) pos.setY(k+i*stride,a+(b-a)*i/step);
      }
    };
    if (left) stitch(0, sx + 1, sz, left);
    if (right) stitch(sx, sx + 1, sz, right);
    if (top) stitch(0, 1, sx, top);
    if (bottom) stitch(sz * (sx + 1), 1, sx, bottom);
  }

  if (mode.color && mode !== MODES.world) {
    recolorHeightfieldVertices(geo, mode, cx, cz);
  }

  if (mode.sample) {
    const e = Math.max(0.5, Math.min(w / sx, d / sz));
    const sampleBase = (px, pz) => {
      let y = terrainBaseH(px, pz);
      if (row.mode === 'hills' && y < -90 && pz > -172 && pz < 108 && Math.abs(px + 196) < e + 0.05) {
        y = hillsH(px, pz);
      }
      return y;
    };
    const norm = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const x = pos.getX(i) + cx;
      const z = pos.getZ(i) + cz;
      // Use already evaluated vertex heights within each tile. Keep exact
      // centered cross-border samples along shared edges.
      const stride=sx+1, column=i%stride, rowNo=(i/stride)|0;
      const dxStep=w/sx, dzStep=d/sz;
      const hc=pos.getY(i)+(mode.sink||0);
      const inside=column>0 && column<sx && rowNo>0 && rowNo<sz && row.mode==='world';
      const hl=inside?pos.getY(i-1):sampleBase(x-e,z);
      const hr=inside?pos.getY(i+1):sampleBase(x+e,z);
      const hu=inside?pos.getY(i-stride):sampleBase(x,z-e);
      const hd=inside?pos.getY(i+stride):sampleBase(x,z+e);
      const validL = !(hc > -50 && hl < -90);
      const validR = !(hc > -50 && hr < -90);
      const validU = !(hc > -50 && hu < -90);
      const validD = !(hc > -50 && hd < -90);
      const dx = validL && validR ? (hl - hr) / (2 * (inside?dxStep:e))
               : validL ? (hl - hc) / e
               : validR ? (hc - hr) / e : 0;
      const dz = validU && validD ? (hu - hd) / (2 * (inside?dzStep:e))
               : validU ? (hu - hc) / e
               : validD ? (hc - hd) / e : 0;
      const len = Math.hypot(dx, 1, dz) || 1;
      norm[i * 3] = dx / len;
      norm[i * 3 + 1] = 1 / len;
      norm[i * 3 + 2] = dz / len;
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  } else {
    geo.computeVertexNormals();
  }

  const mat = mode.blend === false
    ? vertexOnlyMat()
    : makeTerrainBlendMaterial({ roughness: row.roughness ?? 1 });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, cy, cz);
  mesh.receiveShadow = true;
  mesh.castShadow = !!row.cast;
  mesh.userData.studioName = (row.name || row.id || `Terrain ${row.mode}`) + suffix;
  mesh.userData.terrainMode = row.mode || 'plain';
  parent.add(mesh);

  if (mode === MODES.world) {
    // Share slopes and biome weights between the two initial paint passes.
    paintTerrainSplat(geo, 'world', cx, cz, null, true);
    mesh.userData.terrainSplatMode = 'world';
    // Let buildings and streets fill depth before the terrain splat shader.
    mesh.renderOrder = .5;
    prepareTerrainLod(mesh, sx, sz);
  } else if (mode.splat) paintMeshTerrainSplat(mesh, mode.splat);
  else ensureVertexColors(geo);

  if (mode.sculpt) registerSculptableTerrain(mesh);
  if (row.rockKit !== false && (row.mode === 'world' || row.mode === 'mountains' || row.mode === 'hills' || row.mode === 'alpine' || row.mode === 'desert')) {
    buildCliffRockKit(mesh, row, parent, suffix);
  }
  return mesh;
}

export function buildHeightfield(row) {
  const [cx, cy, cz] = row.at;
  const w = row.w, d = row.d;
  const sx = row.seg?.[0] ?? Math.max(1, Math.ceil(w / 2));
  const sz = row.seg?.[1] ?? Math.max(1, Math.ceil(d / 2));
  const mode = MODES[row.mode] || MODES.plain;
  const parent = row.parent || worldRoot;

  if (row.chunks && (row.chunks[0] > 1 || row.chunks[1] > 1)) {
    const [nx, nz] = row.chunks;
    const grp = new THREE.Group();
    grp.userData.studioName = row.name || row.id || `Terrain ${row.mode}`;
    parent.add(grp);

    const tileW = w / nx;
    const tileD = d / nz;
    const tileSx = Math.max(2, Math.round(sx / nx));
    const tileSz = Math.max(2, Math.round(sz / nz));

    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        const tx = cx - w * 0.5 + tileW * (ix + 0.5);
        const tz = cz - d * 0.5 + tileD * (iz + 0.5);
        buildSingleHeightfieldTile({
          row,
          mode,
          cx: tx,
          cy,
          cz: tz,
          w: tileW,
          d: tileD,
          sx: tileSx,
          sz: tileSz,
          parent: grp,
          suffix: ` [${ix},${iz}]`
        });
      }
    }
    expandMapBounds(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2);
    return grp;
  }

  const mesh = buildSingleHeightfieldTile({ row, mode, cx, cy, cz, w, d, sx, sz, parent });
  expandMapBounds(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2);
  return mesh;
}

export function buildTerrainBed(row) {
  const { x: cx, z: cz } = resolveRowXZ(row);
  const w = row.w, d = row.d;
  const sx = row.seg?.[0] ?? Math.max(2, Math.round(w / 2));
  const sz = row.seg?.[1] ?? Math.max(2, Math.round(d / 2));
  const top = row.top ?? 0.17, depth = row.depth ?? 0.58;
  const acrossX = w < d;

  const geo = new THREE.PlaneGeometry(w, d, sx, sz);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const half = (acrossX ? w : d) / 2;
  for (let i = 0; i < pos.count; i++) {
    const t = (acrossX ? pos.getX(i) : pos.getZ(i)) / half;
    pos.setY(i, top - depth * Math.max(0, 1 - t * t));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const rep = row.repeat || [Math.max(1, Math.round(w / 8)), Math.max(1, Math.round(d / 8))];
  const baseMat = groundMat(row.surface || 'dirt', {
    color: row.color ?? 0xffffff, repeatX: rep[0], repeatY: rep[1], roughness: 0.95
  });
  const mesh = new THREE.Mesh(geo, applyTextureMicrodepth(baseMat, 0.055));
  mesh.position.set(cx, 0, cz);
  mesh.receiveShadow = true;
  mesh.userData.studioName = row.name || row.id || 'Stream bed';
  (row.parent || worldRoot).add(mesh);
  return mesh;
}

export function buildTerrainSkirt(row) {
  const { x, z } = resolveRowXZ(row);
  const top = row.top ?? 0, bottom = row.bottom ?? -0.6;
  const h = top - bottom;
  return makeBox(row.parent || worldRoot, row.w, h, row.d, x, (top + bottom) / 2, z,
    resolveMat(row.mat || 'redrock'),
    { cast: true, recv: true, name: row.name || 'Terrain skirt' });
}

export function buildGroundPatch(row) {
  const [x0, x1, z0, z1] = row.bounds;
  const y = row.y ?? 0.17, thick = row.thick ?? 0.4;
  const w = x1 - x0, d = z1 - z0;
  coverRect((x0+x1)/2,(z0+z1)/2,w,d,y,row.surface === 'grass');
  const mat = row.surface
    ? applyTextureMicrodepth(groundMat(row.surface, {
        color: row.color ?? 0xffffff,
        repeatX: row.repeat?.[0] ?? 6, repeatY: row.repeat?.[1] ?? 6, roughness: 0.96
      }), 0.045)
    : resolveMat(row.mat || 'sand');
  const m = makeBox(row.parent || worldRoot, w, thick, d,
    (x0 + x1) / 2, y - thick / 2, (z0 + z1) / 2, mat,
    { recv: true, name: row.name || 'Ground patch' });
  const box = addSolidBox(x0, x1, y - thick, y, z0, z1, row.tag || 'ground_patch', true);
  expandMapBounds(x0, x1, z0, z1);
  return { object: m, boxes: [box] };
}

export function buildBackstop(row) {
  const [x0, x1, z0, z1] = row.bounds;
  const mat = new THREE.MeshStandardMaterial({ color: row.color ?? 0x2b3129, roughness: 1 });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set((x0 + x1) / 2, row.y ?? -0.55, (z0 + z1) / 2);
  m.renderOrder = -1;
  m.userData.studioName = row.name || 'Backstop';
  m.userData.studioSelectable = false;
  (row.parent || worldRoot).add(m);
  return m;
}

export function ribbonGeometry(pts, halfWidth, yAt,
  { cols = [-1, 1], offset = 0, uvScale = 8, colorAt = null, bankAttr = false, rapidAttr = false, alongX = false } = {}) {
  const pos = [], uv = [], col = [], bank = [], rapid = [], idx = [];
  const c = new THREE.Color();
  let dist = 0;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next.x - prev.x, tz = next.z - prev.z;
    const l = Math.hypot(tx, tz) || 1;
    const nx = alongX ? 1 : tz / l, nz = alongX ? 0 : -tx / l;
    if (i > 0) dist += Math.hypot(p.x - prev.x, p.z - prev.z);

    for (const s of cols) {
      pos.push(p.x + nx * (offset + halfWidth * s), yAt(p, s), p.z + nz * (offset + halfWidth * s));
      uv.push((s + 1) * 0.5, dist / uvScale);
      if (colorAt) { colorAt(c, s, p); col.push(c.r, c.g, c.b); }
      if (bankAttr) bank.push(s);
      if (rapidAttr) rapid.push(p.rapid ?? 0);
    }
    if (i > 0) {
      const a = (i - 1) * cols.length;
      for (let j = 0; j < cols.length - 1; j++) {
        idx.push(a + j, a + j + cols.length, a + j + 1,
                 a + j + 1, a + j + cols.length, a + j + cols.length + 1);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (colorAt) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (bankAttr) g.setAttribute('aBank', new THREE.Float32BufferAttribute(bank, 1));
  if (rapidAttr) g.setAttribute('aRapid', new THREE.Float32BufferAttribute(rapid, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function loopNormals(pts) {
  return (i) => {
    const n = pts.length;
    const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
    const tx = next.x - prev.x, tz = next.z - prev.z, l = Math.hypot(tx, tz) || 1;
    return { nx: tz / l, nz: -tx / l, yaw: Math.atan2(tx, tz) };
  };
}

const riverFlowMats = [];
const riverById = new Map();
let lastRiver = null;
let riverElapsed = 0;

export function riverSurfaceAt(id, z) {
  const r = id ? riverById.get(id) : lastRiver;
  return r ? r.surfAt(z) : 0.26;
}

export function updateRiverFlow(dt) {
  riverElapsed += dt;
  syncTerrainWaterAtmosphere();
  if (outerOceanState.uniforms) {
    outerOceanState.uniforms.uTime.value = riverElapsed;
    applyTerrainWaterAtmosphere(outerOceanState.uniforms);
  }
  for (const r of riverFlowMats) {
    if (r.map) r.map.offset.y = (r.map.offset.y - dt * r.speed) % 1;
    if (r.uniforms) {
      r.uniforms.uTime.value = riverElapsed;
      applyTerrainWaterAtmosphere(r.uniforms);
    }

    if (r.rapidSpots && r.rapidSpots.length > 0 && typeof spawnParticles === 'function') {
      for (let i = 0; i < r.rapidSpots.length; i++) {
        const spot = r.rapidSpots[i];
        if (Math.random() < dt * (2.5 + spot.rapid * 5.0)) {
          spawnParticles(
            spot.x + (Math.random() - 0.5) * spot.halfW * 1.4,
            spot.y + 0.12,
            spot.z + (Math.random() - 0.5) * 2.0,
            0xe0f2fe,
            2,
            2.4
          );
        }
      }
    }
  }
}

// [PATCHED: river-shader-v2]
function createRiverShaderMaterial({ flowSpeed = 0.4, foamColor = 0xeaf4f8 } = {}) {
  syncTerrainWaterAtmosphere();

  const uniforms = {
    uTime: { value: riverElapsed },
    uFlowSpeed: { value: flowSpeed },
    uDetailMap: { value: getTerrainWaterDetailTexture() },
    uFoamColor: { value: new THREE.Color(foamColor) },
    ...airFogUniforms,
    uSunDir: { value: _twSunDir.clone() },
    uSunColor: { value: _twSunColor.clone() },
    uFogMode: { value: _twFogMode },
    uFogDensity: { value: _twFogDensity },
    uFogNear: { value: _twFogNear },
    uFogFar: { value: _twFogFar }
  };

  const vertexShader = `
attribute float aBank;
attribute float aRapid;

varying float vBank;
varying float vRapid;
varying vec2 vRiverUv;
varying vec3 vRiverColor;
varying vec3 vWorldPosR;
varying vec3 vWorldNormR;
varying vec3 vToCamR;

void main() {
  vBank = aBank;
  vRapid = aRapid;
  vRiverUv = uv;
  #if defined( USE_COLOR_ALPHA )
    vRiverColor = color.rgb;
  #elif defined( USE_COLOR )
    vRiverColor = color;
  #else
    vRiverColor = vec3(0.06, 0.36, 0.44);
  #endif
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPosR = wp.xyz;
  vWorldNormR = normalize(mat3(modelMatrix) * normal);
  vToCamR = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const fragmentShader = `
uniform float uTime;
uniform float uFlowSpeed;
uniform sampler2D uDetailMap;
uniform vec3 uFoamColor;
${waterAir}
uniform vec3 uSunDir;
uniform vec3 uSunColor;

varying float vBank;
varying float vRapid;
varying vec2 vRiverUv;
varying vec3 vRiverColor;
varying vec3 vWorldPosR;
varying vec3 vWorldNormR;
varying vec3 vToCamR;

void main() {
  float viewDistR = length(vToCamR);
  vec3 V_r = vToCamR / max(viewDistR, 1e-4);

  float dayAmt = uAirDay;
  vec3 activeLightDir = normalize(uSunDir);
  vec3 activeLightCol = uSunColor;

  // 3-layer downstream flowing ripples following ribbon UVs around bends
  float fSpd = max(0.28, uFlowSpeed) * (1.0 + vRapid * 0.95);
  vec2 uv1 = vec2(vRiverUv.x * 1.15, vRiverUv.y * 0.72 - uTime * fSpd * 0.28);
  vec2 uv2 = vec2(vRiverUv.x * 2.25 + 0.37, vRiverUv.y * 1.48 - uTime * fSpd * 0.44);
  vec2 uv3 = vec2(vRiverUv.x * 4.10 - 0.19, vRiverUv.y * 2.90 - uTime * fSpd * 0.68);
  vec4 det1 = texture2D(uDetailMap, uv1);
  vec4 det2 = texture2D(uDetailMap, uv2);
  vec4 det3 = texture2D(uDetailMap, uv3);

  float fade1 = smoothstep(280.0, 20.0, viewDistR);
  float fade2 = smoothstep(160.0, 10.0, viewDistR);
  float fade3 = smoothstep(70.0, 4.0, viewDistR);
  vec2 n1 = det1.ba * 2.0 - 1.0;
  vec2 n2 = det2.ba * 2.0 - 1.0;
  vec2 n3 = det3.ba * 2.0 - 1.0;
  vec2 locGrad = (n1 * (0.40 * fade1) + n2 * (0.34 * fade2) + n3 * (0.26 * fade3))
    * (0.82 + vRapid * 0.55);

  vec3 dPosX = dFdx(vWorldPosR);
  vec3 dPosY = dFdy(vWorldPosR);
  vec2 dUvX = dFdx(vRiverUv);
  vec2 dUvY = dFdy(vRiverUv);
  float detUV = dUvX.x * dUvY.y - dUvX.y * dUvY.x;
  vec2 worldGrad = locGrad;
  vec3 rawTU = sign(detUV) * (dPosX * dUvY.y - dPosY * dUvX.y);
  vec3 rawTV = sign(detUV) * (-dPosX * dUvY.x + dPosY * dUvX.x);
  if (abs(detUV) > 1e-6 && dot(rawTU, rawTU) > 1e-8 && dot(rawTV, rawTV) > 1e-8) {
    worldGrad = normalize(rawTU).xz * locGrad.x + normalize(rawTV).xz * locGrad.y;
  }

  // Organic lacy bank foam & rushing whitewater rapids
  float bankEdge = abs(vBank);
  float lace = det1.r * 0.44 + det2.r * 0.36 + det3.r * 0.30;
  float bankZone = smoothstep(0.60, 0.99, bankEdge);
  float bankFoam = bankZone * smoothstep(0.42, 0.84, lace * 0.85 + det2.r * 0.28) * 0.78;
  float rapidFoam = vRapid * smoothstep(0.32, 0.80, lace * 0.72 + det2.r * 0.46) * 0.92;
  float riffleFoam = smoothstep(0.68, 0.94, det2.r * 0.52 + det3.r * 0.56)
    * (1.0 - smoothstep(0.25, 0.88, bankEdge)) * 0.28;
  float totalFoam = clamp(bankFoam + rapidFoam + riffleFoam, 0.0, 1.0);

  float faceSign = gl_FrontFacing ? 1.0 : -1.0;
  vec3 macroN = normalize(vWorldNormR) * faceSign;
  worldGrad *= (1.0 - totalFoam * 0.55);
  vec3 N_r = normalize(vec3(
    macroN.x - worldGrad.x * 0.82 * faceSign,
    macroN.y,
    macroN.z - worldGrad.y * 0.82 * faceSign
  ));

  // Richer river teal-slate base (softening neon cyan vertex colors)
  vec3 naturalRiver = mix(vec3(0.015, 0.255, 0.275), vec3(0.008, 0.068, 0.115), max(0.0, 1.0 - bankEdge * bankEdge));
  vec3 baseRiver = mix(naturalRiver, vRiverColor, 0.52);

  // Subtle flowing Voronoi caustics near shallow banks
  float shallowMask = smoothstep(0.35, 0.90, bankEdge) * (1.0 - smoothstep(0.92, 1.0, bankEdge));
  float caustNet = pow(max(det1.g * det2.g * 2.1, 1e-5), 1.8);
  baseRiver += vec3(0.06, 0.14, 0.14) * caustNet * shallowMask * smoothstep(120.0, 10.0, viewDistR) * (0.28 + 0.72 * dayAmt);

  // Rapid aeration + subtle backlit emerald SSS
  float ndl = max(dot(N_r, activeLightDir), 0.0);
  baseRiver = mix(baseRiver, vec3(0.05, 0.34, 0.36), vRapid * 0.38);
  baseRiver *= (0.72 + 0.42 * ndl) * mix(0.28, 1.0, dayAmt);
  float backDot = max(dot(V_r, -activeLightDir + N_r * 0.55), 0.0);
  vec3 sssCol = vec3(0.02, 0.36, 0.33) * pow(max(backDot, 1e-5), 2.4) * (0.25 + 0.75 * vRapid) * activeLightCol * (0.25 + 0.75 * dayAmt);

  vec3 foamLit = uFoamColor * mix(vec3(0.28, 0.36, 0.48), vec3(0.95, 0.97, 1.0), 0.25 + 0.75 * max(ndl, 0.25))
    * mix(0.38, 1.0, dayAmt);
  vec3 waterCol = mix(baseRiver + sssCol * (1.0 - totalFoam * 0.7), foamLit, totalFoam);

  vec3 finalCol;
  float alpha;
  if (gl_FrontFacing) {
    float NdotV = max(dot(N_r, V_r), 0.0);
    float fresnel = 0.025 + 0.975 * pow(max(1.0 - NdotV, 1e-5), 4.6);
    float reflStrength = clamp(0.05 + 0.51 * fresnel, 0.05, 0.56) * (1.0 - totalFoam * 0.85);

    vec3 R_r = reflect(-V_r, N_r);
    float reflUp = clamp(R_r.y, 0.0, 1.0);

    vec3 skyReflR = skyRadiance(R_r);
    vec2 cloudUV = (R_r.xz / (reflUp + 1.0)) * 0.48 + vec2(uTime * 0.0025, -uTime * 0.0018);
    float cloudMask = smoothstep(0.50, 0.84, texture2D(uDetailMap, cloudUV).r) * smoothstep(0.03, 0.28, reflUp);
    vec3 cloudCol = uAirHaze * 0.65 + uAirGlow * 0.28;
    skyReflR = mix(skyReflR, cloudCol, cloudMask * 0.42);

    finalCol = mix(waterCol, skyReflR, reflStrength);

    vec3 H_r = normalize(activeLightDir + V_r);
    float NdotH = max(dot(N_r, H_r), 0.0);
    float RdotL = max(dot(R_r, activeLightDir), 0.0);
    float distRelax = smoothstep(25.0, 200.0, viewDistR);
    float sharpExp = mix(560.0, 220.0, distRelax);
    float tightExp = mix(260.0, 120.0, distRelax);
    vec3 sunGlint = min(activeLightCol * (pow(max(NdotH, 1e-5), sharpExp) * 1.6 + pow(max(RdotL, 1e-5), tightExp) * 0.80), vec3(0.95));
    finalCol += sunGlint * (1.0 - totalFoam * 0.90);

    float edgeFade = 1.0 - smoothstep(0.86, 1.0, bankEdge) * 0.56;
    // Clear gravel shallows give way to stronger reflections at grazing angles.
    float tint = mix(.39, .17, bankEdge) + .36 * fresnel + .12 * smoothstep(35.0,120.0,viewDistR);
    alpha = max(tint, totalFoam * .94) * edgeFade;
  } else {
    float NdotV = max(dot(N_r, V_r), 0.0);
    vec3 snellSky = mix(naturalRiver, uAirTop, 0.50) * (0.35 + 0.65 * dayAmt);
    finalCol = mix(vec3(0.015, 0.14, 0.22), snellSky, smoothstep(0.32, 0.78, NdotV) * 0.75);
    alpha = 0.94;
  }

  finalCol = waterAtmosphere(finalCol, -vToCamR);

  if (any(isnan(finalCol)) || any(isinf(finalCol))) finalCol = vec3(0.02, 0.14, 0.22);
  finalCol = clamp(finalCol, vec3(0.0), vec3(1.85));

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

  const mat = shaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false
  });

  return { mat, map: null, uniforms };
}

export function buildRiverSystem({
  id, parent = worldRoot, centerX, profile = null, z0, z1, halfWidth = 5, step = 3, lift = 0.24,
  waveScale = 0.14, currentX = 0, currentZ = 0.8,
  shallowColor = 0x2aa8ac, deepColor = 0x0a3c52, foamColor = 0xeaf4f8,
  flowSpeed = 0.4, segment = 8, mapStep = 0, keepoutStep = 12
}) {
  if (z1 < z0) [z0, z1] = [z1, z0];

  const river = PLAN.channels[profile];
  const pts = [];
  const intervals = Math.ceil((z1 - z0) / step);
  step = (z1 - z0) / intervals;
  for (let i = 0; i <= intervals; i++) {
    const z = z0 + i * step, x = centerX(z);
    const y = river ? river.level(z) : Math.max(terrainHRaw(x, z), .26) + lift;
    pts.push({ x, y, z, rapid: 0 });
  }
  if (!river) {
    const sm = pts.map((p, i) =>
      (pts[Math.max(0, i - 1)].y + p.y * 2 + pts[Math.min(intervals, i + 1)].y) / 4);
    pts.forEach((p, i) => { p.y = sm[i]; });
  }

  const rapidSpots = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dz = Math.max(0.1, next.z - prev.z);
    const dropSlope = Math.max(0, (prev.y - next.y) / dz);
    const rapid = THREE.MathUtils.clamp((dropSlope - 0.035) * 6.5, 0, 1);
    pts[i].rapid = rapid;
    if (rapid > 0.35 && i % 3 === 0) {
      rapidSpots.push({ x: pts[i].x, y: pts[i].y, z: pts[i].z, rapid, halfW: halfWidth });
    }
  }

  const surfAt = (z) => {
    const t = THREE.MathUtils.clamp((z - z0) / step, 0, pts.length - 1);
    const i = Math.floor(t), f = t - i;
    const a = pts[i], b = pts[Math.min(pts.length - 1, i + 1)];
    return a.y + (b.y - a.y) * f;
  };

  const cShallow = new THREE.Color(shallowColor), cDeep = new THREE.Color(deepColor);
  const geo = ribbonGeometry(pts, halfWidth, (p, s) => p.y - 0.03 * Math.abs(s), {
    cols: [-1, -0.42, 0.42, 1],
    uvScale: 7,
    bankAttr: true,
    rapidAttr: true, alongX: !!river,
    colorAt: (c, s) => { c.copy(cShallow).lerp(cDeep, Math.max(0, 1 - s * s)); }
  });

  const { mat, map, uniforms } = createRiverShaderMaterial({ flowSpeed, foamColor });
  riverFlowMats.push({ mat, map, uniforms, speed: flowSpeed, rapidSpots });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.userData.studioName = `River: ${id}`;
  parent.add(mesh);

  const contains = (x, z) => Math.abs(x - centerX(z)) <= halfWidth && terrainH(x, z) < surfAt(z) - .015;
  let za = z0;
  let segIndex = 0;
  while (za < z1 - 0.5) {
    let zb = Math.min(z1, za + segment);
    let minX = Infinity, maxX = -Infinity;
    for (let z = za; z <= zb + 0.001; z += step) {
      const cx = centerX(z);
      minX = Math.min(minX, cx);
      maxX = Math.max(maxX, cx);
    }

    const maxMergedSpan = segment * 4;
    while (zb < z1 - 0.5 && (zb - za) < maxMergedSpan) {
      const nextZb = Math.min(z1, zb + segment);
      let nextMinX = minX, nextMaxX = maxX;
      for (let z = zb; z <= nextZb + 0.001; z += step) {
        const cx = centerX(z);
        nextMinX = Math.min(nextMinX, cx);
        nextMaxX = Math.max(nextMaxX, cx);
      }
      if ((nextMaxX - nextMinX) > 2.2) break;
      zb = nextZb;
      minX = nextMinX;
      maxX = nextMaxX;
    }

    const midZ = (za + zb) / 2;
    minX = Math.min(minX, centerX(zb));
    maxX = Math.max(maxX, centerX(zb));
    const sy = surfAt(midZ);
    const localRapid = pts[Math.min(pts.length - 1, Math.max(0, Math.round((midZ - z0) / step)))]?.rapid ?? 0;
    const bx0 = minX - halfWidth - 0.4, bx1 = maxX + halfWidth + 0.4;

    const slope = (centerX(midZ + 1) - centerX(midZ - 1)) * 0.5;
    const downstream = currentZ * (1 + localRapid * 1.4) / Math.hypot(1, slope);
    waterBodies.push({
      id: `${id}_${segIndex++}`,
      minX: bx0,
      maxX: bx1,
      minZ: za,
      maxZ: zb,
      surfaceY: sy,
      bedY: sy - (river?.depth ?? .6),
      bedFn: terrainH, surfaceAtZ: surfAt, contains,
      waveScale: waveScale * (1 + localRapid * 0.8),
      currentX: currentX + slope * downstream,
      currentZ: downstream,
      isOcean: false,
      mesh: null
    });
    waterZones.push({ minX: bx0, maxX: bx1, minZ: za, maxZ: zb, contains });
    za = zb;
  }

  if (keepoutStep > 0) {
    for (let z = z0; z <= z1; z += keepoutStep) keepout(centerX(z), z, halfWidth + 3.8, 'river');
  }

  if (mapStep > 0) {
    for (let z = z0; z < z1; z += mapStep) {
      const zc = Math.min(z1, z + mapStep / 2);
      mapShapes.push({
        x: centerX(zc), z: zc, w: halfWidth * 2 + 4, d: Math.min(mapStep, z1 - z),
        color: '#38bdf8', border: '#0ea5e9', enterable: false
      });
    }
  }

  const rec = { id, pts, surfAt, mesh, halfWidth, z0, z1 };
  riverById.set(id, rec);
  lastRiver = rec;
  return rec;
}

const BED_PRESETS = {
  ocean: () => getOceanBedY,
  woods: () => terrainH,
  jungle: () => (x) => { const d = (x - 418) / 6; return 1.5 - 1.48 * Math.max(0, 1 - d * d); }
};

function resolveBed(spec) {
  if (typeof spec === 'function') return spec;
  if (typeof spec === 'number') return () => spec;
  if (spec && typeof spec === 'object') {
    const { top = 0.17, depth = 0.6, axis = 'z', center = 0, halfW = 3 } = spec;
    return (x, z) => {
      const t = ((axis === 'x' ? x : z) - center) / halfW;
      return top - depth * Math.max(0, 1 - t * t);
    };
  }
  const preset = BED_PRESETS[spec];
  return preset ? preset() : getOceanBedY;
}

export function buildWaterSurfaceRow(row) {
  const [minX, maxX, minZ, maxZ] = row.bounds;
  expandMapBounds(minX, maxX, minZ, maxZ);
  return createWaterSurface({
    id: row.id, parent: row.parent || worldRoot,
    minX, maxX, minZ, maxZ,
    surfaceY: row.y ?? 0.20,
    bedFn: resolveBed(row.bed),
    waveScale: row.wave ?? 0.4,
    currentX: (row.current || [0, 0])[0],
    currentZ: (row.current || [0, 0])[1],
    isOcean: !!row.ocean,
    landAware: row.landAware ?? !!row.ocean,
    shallowColor: row.shallow, deepColor: row.deep, foamColor: row.foam,
    segmentSize: row.seg ?? 4
  });
}

export function buildRiverRow(row) {
  const centerFn = row.center === 'frostCreekX' ? frostCreekX
    : row.center === 'roadC' ? roadC
    : PLAN.channels[row.center] ? PLAN.channels[row.center].x
    : typeof row.center === 'function' ? row.center : riverX;
  return buildRiverSystem({
    id: row.id, parent: row.parent || worldRoot, centerX: centerFn, profile: row.center,
    z0: row.z[0], z1: row.z[1],
    halfWidth: (row.halfW ?? 5) + (PLAN.channels[row.center] ? 2 : 0), step: row.step ?? 3, lift: row.lift ?? 0.24,
    waveScale: row.wave ?? 0.14,
    currentX: (row.current || [0, 0])[0], currentZ: (row.current || [0, 0])[1],
    flowSpeed: row.flow ?? 0.5, segment: row.segment ?? 8,
    shallowColor: row.shallow, deepColor: row.deep, foamColor: row.foam,
    mapStep: row.mapStep ?? (row.center === 'riverX' ? 60 : 0),
    keepoutStep: row.keepoutStep ?? 12
  });
}

export function buildRiverBridge(parent, cx, z, deckY, span, { stone = false, deckW = 4.4 } = {}) {
  const mat = stone
    ? makeMat(0x9aa0a6, { texType: 'cobblestone', repeatX: 5, repeatY: 2, roughness: 0.9 })
    : plankMaterial('aged');

  makeBox(parent, span, 0.26, deckW, cx, deckY - 0.13, z, mat, {
    cast: true, recv: true, name: stone ? 'Stone arch bridge' : 'River footbridge',
    box: [cx - span / 2, cx + span / 2, deckY - 0.26, deckY,
          z - deckW / 2, z + deckW / 2, stone ? 'stone_bridge' : 'river_bridge', true]
  });

  for (const s of [-1, 1]) {
    const rz = z + s * (deckW / 2 - 0.1);
    makeBox(parent, span, 0.8, 0.2, cx, deckY + 0.4, rz, mat, {
      cast: true,
      box: [cx - span / 2, cx + span / 2, deckY, deckY + 0.8,
            rz - 0.1, rz + 0.1, 'bridge_rail', true]
    });
  }

  if (stone) {
    for (const s of [-1, 1]) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(span * 0.28, 0.35, 8, 18, Math.PI), mat);
      arch.position.set(cx, deckY - 0.28, z + s * deckW * 0.32);
      arch.castShadow = true;
      parent.add(arch);
    }
  } else {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.6, 12), resolveMat('pierPiling'));
      post.position.set(cx + sx * span * 0.33, deckY - 0.8, z + sz * (deckW / 2 - 0.3));
      parent.add(post);
    }
  }

  mapShapes.push({
    x: cx, z, w: span, d: deckW,
    color: stone ? '#9aa0a6' : '#78350f', border: '#fcd34d', enterable: false
  });
  keepout(cx, z, Math.max(span, deckW) / 2 + 2, 'bridge');
  return { cx, z, deckY, span, deckW };
}

export function buildBridgeApproaches(parent, cx, z, deckY, span, deckW, roadDY = 0.12) {
  const run = 3.2;
  const mat = makeMat(0x8a8f94, { texType: 'cobblestone', repeatX: 1, repeatY: 2, roughness: 0.9 });
  for (const s of [-1, 1]) {
    const toeX = cx + s * (span / 2 + run);
    const gy = terrainHRaw(toeX, z) + roadDY;
    const rise = deckY - gy;
    makeBox(parent, run, 0.24, deckW, cx + s * (span / 2 + run / 2), (deckY + gy) / 2 - 0.12, z, mat,
      { recv: true, rz: -s * Math.atan2(rise, run) });
    addRamp({
      minX: s < 0 ? cx - span / 2 - run : cx + span / 2,
      maxX: s < 0 ? cx - span / 2 : cx + span / 2 + run,
      minZ: z - deckW / 2,
      maxZ: z + deckW / 2,
      startY: s < 0 ? gy : deckY,
      endY: s < 0 ? deckY : gy,
      axis: 'x',
      dir: 1
    });
    keepout(cx + s * (span / 2 + run / 2), z, run, 'bridge_ramp');
  }
}

function barkMat() { return barkMaterial(); }

export function spawnRiverLog(parent, x, z, seed = null, floating = true) {
  const rng = seed ? rngFor(seed) : Math.random;
  const log = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 3.6, 7), barkMat());
  log.rotation.z = Math.PI / 2;
  log.rotation.y = rng() * Math.PI;
  log.castShadow = true;
  log.userData.studioName = floating ? 'Drifting log' : 'Fallen log';

  if (floating) {
    log.position.set(x, 0.4, z);
    parent.add(log);
    registerFloatingProp(log, x, z, 0.02, 0.5);
  } else {
    const gy = terrainHRaw(x, z);
    log.position.set(x, gy + 0.24, z);
    parent.add(log);
    addSolidBox(x - 1.6, x + 1.6, gy, gy + 0.52, z - 0.32, z + 0.32, 'fallen_log', true);
    keepout(x, z, 2.2, 'fallen_log');
  }
  return log;
}

export function buildChannelBuoy(parent, x, z, hex = 0xdc2626) {
  const g = new THREE.Group();
  g.position.set(x, 0.3, z);
  g.userData.studioName = 'Channel buoy';
  const bodyMat = makeMat(hex, { roughness: 0.5, metalness: 0.4 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 0.5, 10), bodyMat);
  base.position.y = 0.25; base.castShadow = true;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.9, 10), bodyMat);
  cone.position.y = 0.95;
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  light.position.y = 1.5;
  g.add(base, cone, light);
  parent.add(g);
  registerFloatingProp(g, x, z, 0.02, 1.1);
  keepout(x, z, 1.4, 'buoy');
  return g;
}

export function buildRowboat(parent, x, z, hullHex = 0x926c44, seed = null) {
  const rng = seed ? rngFor(seed) : Math.random;
  const g = new THREE.Group();
  g.position.set(x, 0.3, z);
  g.rotation.y = rng() * Math.PI * 2;
  g.userData.studioName = 'Rowboat';
  makeBox(g, 1.3, 0.5, 3.2, 0, 0, 0,
    makeMat(hullHex, { texType: 'wood', repeatX: 1, repeatY: 3 }), { cast: true, recv: true });
  makeBox(g, 1.5, 0.12, 3.4, 0, 0.28, 0, makeMat(0x57534e), { recv: true });
  const seatMat = makeMat(0xb45309, { texType: 'wood' });
  makeBox(g, 1.1, 0.08, 0.4, 0, 0.22, 0.7, seatMat);
  makeBox(g, 1.1, 0.08, 0.4, 0, 0.22, -0.7, seatMat);
  parent.add(g);
  registerFloatingProp(g, x, z, 0.12, 0.95);
  keepout(x, z, 2.6, 'rowboat');
  return g;
}

export function buildSailboat(parent, x, z, ry = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0.3, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Cove sailboat';
  makeBox(g, 1.6, 0.7, 4.8, 0, 0, 0, makeMat(0xf8fafc), { cast: true, recv: true });
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 5, 5), makeMat(0x57534e));
  mast.position.y = 2.8;
  const sail = new THREE.Mesh(new THREE.ConeGeometry(1.3, 4.2, 3), makeMat(0xfef3c7));
  sail.position.set(0, 2.9, 0.3);
  sail.scale.z = 0.12;
  g.add(mast, sail);
  parent.add(g);
  registerFloatingProp(g, x, z, 0.15, 0.9);
  keepout(x, z, 3.6, 'sailboat');
  return g;
}

export function scatterShorelineClutter({
  parent = worldRoot,
  centerFn = riverX,
  z0 = -200,
  z1 = 200,
  halfWidth = 5,
  step = 14,
  seed = 'shore_clutter'
} = {}) {
  const rng = rngFor(seed);
  const grp = new THREE.Group();
  grp.userData.studioName = 'Shoreline clutter';
  parent.add(grp);

  const boulderMats = [];
  const boulderColors = [];
  const reedMats = [];
  const reedColors = [];
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  for (let z = z0; z <= z1; z += step) {
    const cx = centerFn(z);
    for (const side of [-1, 1]) {
      if (rng() < 0.35) continue;
      const offset = halfWidth + 0.5 + rng() * 2.4;
      const bx = cx + side * offset;
      const bz = z + (rng() - 0.5) * step * 0.6;
      const gy = terrainHRaw(bx, bz);
      if (gy < -0.4 || gy > 4.5) continue;

      if (rng() < 0.6) {
        const sx = 0.52 + rng() * 0.95;
        const sy = 0.38 + rng() * 0.58;
        const sz = 0.52 + rng() * 0.95;
        dummy.position.set(bx, gy + sy * 0.14, bz);
        dummy.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        boulderMats.push(dummy.matrix.clone());
        boulderColors.push(cTmp.copy(SCREE).multiplyScalar(0.80 + rng() * 0.34).clone());
        keepout(bx, bz, Math.max(sx, sz) * 0.75, 'shore_boulder');
      } else {
        const count = 2 + Math.floor(rng() * 3);
        for (let k = 0; k < count; k++) {
          const rx = bx + (rng() - 0.5) * 0.85;
          const rz = bz + (rng() - 0.5) * 0.85;
          const hScale = 0.75 + rng() * 0.65;
          dummy.position.set(rx, gy - 0.04, rz);
          dummy.rotation.set((rng() - 0.5) * 0.18, rng() * Math.PI * 2, (rng() - 0.5) * 0.18);
          dummy.scale.set(0.85 + rng() * 0.4, hScale, 0.85 + rng() * 0.4);
          dummy.updateMatrix();
          reedMats.push(dummy.matrix.clone());
          reedColors.push(cTmp.setRGB(0.88 + rng() * 0.24, 0.90 + rng() * 0.20, 0.80 + rng() * 0.16).clone());
        }
      }
    }
  }

  if (boulderMats.length) {
    const bInst = new THREE.InstancedMesh(getSculptedRockGeo('boulder'), getCliffRockMaterial(), boulderMats.length);
    for (let i = 0; i < boulderMats.length; i++) {
      bInst.setMatrixAt(i, boulderMats[i]);
      bInst.setColorAt(i, boulderColors[i]);
    }
    bInst.instanceMatrix.needsUpdate = true;
    if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
    if (typeof bInst.computeBoundingSphere === 'function') bInst.computeBoundingSphere();
    bInst.receiveShadow = true;
    bInst.userData.terrainClutter = true;
    bInst.userData.studioSelectable = false;
    grp.add(bInst);
    terrainClutterMeshes.push(bInst);
  }
  if (reedMats.length) {
    const rInst = new THREE.InstancedMesh(getReedTuftGeo(), getReedMaterial(), reedMats.length);
    for (let i = 0; i < reedMats.length; i++) {
      rInst.setMatrixAt(i, reedMats[i]);
      rInst.setColorAt(i, reedColors[i]);
    }
    rInst.instanceMatrix.needsUpdate = true;
    if (rInst.instanceColor) rInst.instanceColor.needsUpdate = true;
    if (typeof rInst.computeBoundingSphere === 'function') rInst.computeBoundingSphere();
    rInst.userData.terrainClutter = true;
    rInst.userData.studioSelectable = false;
    grp.add(rInst);
    terrainClutterMeshes.push(rInst);
  }
  return grp;
}

/**
 * TEMPORARY diagnostics — enable with ?debugScatter. Samples terrainH() vs the
 * exact terrainHRaw() at several points per biome and logs the worst cache
 * deviation. Parity must be < 0.1 m or scatter buries/floats trees. Remove or
 * keep gated once the vegetation pipeline is confirmed.
 */
export function debugTerrainParity() {
  if (typeof location === 'undefined' || !/[?&]debugScatter\b/.test(location.search)) return null;
  const probes = {
    jungle: [[380, -60], [420, 40], [480, 150]],
    woods:  [[250, 130], [280, 180], [300, 150]],
    cove:   [[60, 140], [100, 150], [40, 160]],
    hills:  [[-420, -60], [-470, -20], [-380, -100]],
    alpine: [[-300, 200], [-500, 260], [-650, 180]],
    north:  [[0, 500], [200, 700], [-150, 850]]
  };
  let worst = 0;
  for (const [name, pts] of Object.entries(probes)) {
    let maxDev = 0;
    const hs = pts.map(([x, z]) => {
      const a = terrainH(x, z), b = terrainHRaw(x, z);
      maxDev = Math.max(maxDev, Math.abs(a - b));
      return `${x},${z}=${a.toFixed(2)}`;
    });
    worst = Math.max(worst, maxDev);
    console.log(`[terrainParity] ${name.padEnd(7)} ${hs.join('  ')}  cacheΔ=${maxDev.toFixed(3)}`);
  }
  console.log(`[terrainParity] worst cache deviation ${worst.toFixed(3)} (must be < 0.1)`);
  return worst;
}

export function buildGroundIntegrity(spec = {}, parent = worldRoot) {
  const grp = new THREE.Group();
  grp.userData.studioName = 'Ground integrity';
  grp.userData.studioSelectable = false;
  parent.add(grp);

  for (const p of spec.panels || []) {
    const [x0, x1, z0, z1] = p.bounds;
    buildHeightfield({
      id: p.id || `panel_${x0}_${z0}`, parent: grp, mode: p.mode || 'range',
      at: [(x0 + x1) / 2, 0, (z0 + z1) / 2],
      w: Math.abs(x1 - x0), d: Math.abs(z1 - z0), seg: p.seg, name: p.name
    });
  }
  for (const p of spec.patches || []) {
    buildGroundPatch({ ...p, parent: grp, thick: 0.4, tag: 'ground_patch' });
  }
  for (const l of spec.lips || []) {
    makeBox(grp, l.w, l.h, l.d, l.at[0], l.h / 2 + 0.1, l.at[1],
      resolveMat(l.mat || 'redrock'), { recv: true, name: 'Shore lip' });
  }
  for (const b of spec.backstops || []) {
    buildBackstop({ ...b, parent: grp });
  }
  syncSurroundingOcean();
  debugTerrainParity();
  return grp;
}

export function registerTerrainPrefabs() {
  const P = (row) => row.parent || worldRoot;

  registerBuilder('terrain_plane', (row) => buildTerrainPlane(row), {
    params: ['at', 'w', 'd', 'seg', 'surface', 'repeat', 'color', 'roughness', 'splat', 'microDepth'],
    doc: 'Flat tiled ground, sculptable.'
  });
  registerBuilder('terrain_heightfield', (row) => buildHeightfield(row), {
    params: ['at', 'w', 'd', 'seg', 'mode', 'cast', 'roughness', 'chunks'],
    doc: 'mode: mountains|alpine|hills|jungle|woods|cove|desert|north|range'
  });
  registerBuilder('terrain_bed', (row) => buildTerrainBed(row), {
    params: ['at', 'w', 'd', 'seg', 'depth', 'top', 'surface', 'color'],
    doc: 'Parabolic channel bed across the narrow axis.'
  });
  registerBuilder('terrain_skirt', (row) => buildTerrainSkirt(row), {
    params: ['at', 'w', 'd', 'top', 'bottom', 'mat']
  });
  registerBuilder('ground_patch', (row) => buildGroundPatch(row), {
    params: ['bounds', 'y', 'surface', 'thick', 'tag'], doc: 'Solid shore / gap patch.'
  });
  registerBuilder('backstop', (row) => buildBackstop(row), {
    params: ['bounds', 'y', 'color'], doc: 'Visual-only void guarantee.'
  });
  registerBuilder('water_surface', (row) => buildWaterSurfaceRow(row), {
    params: ['bounds', 'y', 'bed', 'wave', 'current', 'ocean', 'seg', 'shallow', 'deep', 'foam'],
    doc: 'bed: ocean|woods|jungle | {top,depth,axis,center,halfW} | fn'
  });
  registerBuilder('river_system', (row) => buildRiverRow(row), {
    params: ['center', 'z', 'halfW', 'lift', 'wave', 'current', 'flow', 'step', 'segment', 'mapStep', 'keepoutStep'],
    doc: 'center: riverX|frostCreekX|roadC|fn'
  });
  registerBuilder('ocean_seabed', (row) => buildOceanSeabed(P(row)), { params: [] });
  registerBuilder('surrounding_ocean', (row) => buildSurroundingOcean(row), {
    params: ['bounds', 'y', 'extent', 'shallow', 'deep', 'foam'],
    doc: 'Infinite horizon ocean surrounding out-of-bounds map edges.'
  });

  registerBuilder('bridge_river', (row) => {
    const { x, z } = resolveRowXZ(row);
    let deckY = row.deckY;
    if (typeof deckY === 'string') {
      const m = /^river([+-]\d+(?:\.\d+)?)?$/.exec(deckY.trim());
      deckY = riverSurfaceAt(row.river, z) + (m && m[1] ? Number(m[1]) : 0.3);
    }
    if (!Number.isFinite(deckY)) deckY = Math.max(terrainHRaw(x, z), 0.26) + 0.5;
    const span = row.span ?? 16, deckW = row.deckW ?? 4.4;
    const rec = buildRiverBridge(P(row), x, z, deckY, span, { stone: !!row.stone, deckW });
    if (row.approachRamps) buildBridgeApproaches(P(row), x, z, deckY, span, deckW);
    return { object: null, boxes: [], anchors: { deck: [x, deckY, z] }, ...rec };
  }, { params: ['at', 'deckY', 'span', 'deckW', 'stone', 'approachRamps'] });

  registerBuilder('prop_log', (row) => {
    const { x, z } = resolveRowXZ(row);
    return spawnRiverLog(P(row), x, z, row.id, row.floating !== false);
  }, { params: ['at', 'floating'] });

  registerBuilder('prop_buoy', (row) => {
    const { x, z } = resolveRowXZ(row);
    return buildChannelBuoy(P(row), x, z, row.color ?? 0xdc2626);
  }, { params: ['at', 'color'] });

  registerBuilder('prop_rowboat', (row) => {
    const { x, z } = resolveRowXZ(row);
    return buildRowboat(P(row), x, z, row.hull ?? 0x926c44, row.id);
  }, { params: ['at', 'hull'] });

  registerBuilder('prop_sailboat', (row) => {
    const { x, z } = resolveRowXZ(row);
    return buildSailboat(P(row), x, z, row.ry ?? 0);
  }, { params: ['at', 'ry'] });

  registerBuilder('shore_clutter', (row) => {
    const centerFn = row.center === 'frostCreekX' ? frostCreekX
      : typeof row.center === 'function' ? row.center : riverX;
    return scatterShorelineClutter({
      parent: P(row),
      centerFn,
      z0: row.z?.[0] ?? -200,
      z1: row.z?.[1] ?? 200,
      halfWidth: row.halfW ?? 5,
      step: row.step ?? 14,
      seed: row.id || 'shore_clutter'
    });
  }, { params: ['center', 'z', 'halfW', 'step'] });

  return 16;
}

export function resetTerrain() {
  clearCover();
  customTerrain.clear();
  worldTiles.clear();
  lastWorldTile = null;
  if (hooks.sampleTerrainCached === worldGround) hooks.sampleTerrainCached = null;
  for (let i = 0; i < riverFlowMats.length; i++) {
    const r = riverFlowMats[i];
    if (r.map) r.map.dispose();
    if (r.mat && !r.mat.userData?.shared) r.mat.dispose();
  }
  for (const rec of riverById.values()) {
    if (rec.mesh) {
      if (rec.mesh.parent) rec.mesh.parent.remove(rec.mesh);
      if (rec.mesh.geometry) rec.mesh.geometry.dispose();
    }
  }
  if (outerOceanState.group) {
    if (outerOceanState.group.parent) outerOceanState.group.parent.remove(outerOceanState.group);
    for (const m of outerOceanState.strips) m.geometry?.dispose();
    for (const m of outerOceanState.seabeds) m.geometry?.dispose();
    for (const m of outerOceanState.skirts) m.geometry?.dispose();
  }
  if (outerOceanState.map) outerOceanState.map.dispose();
  if (outerOceanState.mat) outerOceanState.mat.dispose();
  if (outerOceanState.seabedMat) outerOceanState.seabedMat.dispose();

  outerOceanState.autoMinX = Infinity;
  outerOceanState.autoMaxX = -Infinity;
  outerOceanState.autoMinZ = Infinity;
  outerOceanState.autoMaxZ = -Infinity;
  outerOceanState.manualBounds = null;
  outerOceanState.surfaceY = OUTER_OCEAN_DEFAULT_Y;
  outerOceanState.extent = OUTER_OCEAN_EXTENT;
  outerOceanState.group = null;
  outerOceanState.mat = null;
  outerOceanState.map = null;
  outerOceanState.uniforms = null;
  outerOceanState.seabedMat = null;
  outerOceanState.skirtMat = null;
  outerOceanState.strips.length = 0;
  outerOceanState.seabeds.length = 0;
  outerOceanState.skirts.length = 0;
  outerOceanState.bodies.length = 0;
  outerOceanState.zones.length = 0;

  for (let i = 0; i < terrainClutterMeshes.length; i++) {
    const cm = terrainClutterMeshes[i];
    if (cm && cm.parent) cm.parent.remove(cm);
  }
  terrainClutterMeshes.length = 0;

  sculptableTerrainMeshes.length = 0;
  surfaceGrid = null;
  sculptBoundsCache = null;
  clearTerrainHeightCache();
  riverFlowMats.length = 0;
  riverById.clear();
  lastRiver = null;
  riverElapsed = 0;
  coordWarned.clear();
}

export function disposeTerrain() {
  resetTerrain();
  for (const m of blendCache.values()) m.dispose();
  blendCache.clear();
  for (const m of singleTexMicroClones) m.dispose();
  singleTexMicroClones.clear();
  // No derived NHO/normal textures to dispose
  if (_strataLutTex) { _strataLutTex.dispose(); _strataLutTex = null; }
  if (_macroNormalTex) { _macroNormalTex.dispose(); _macroNormalTex = null; }
  if (_cliffSlabGeo) { _cliffSlabGeo.dispose(); _cliffSlabGeo = null; }
  if (_boulderGeo) { _boulderGeo.dispose(); _boulderGeo = null; }
  if (_reedTuftGeo) { _reedTuftGeo.dispose(); _reedTuftGeo = null; }
  if (_cliffRockMat) { _cliffRockMat.dispose(); _cliffRockMat = null; }
  if (_reedMat) { _reedMat.dispose(); _reedMat = null; }
  if (plainVertexMat) { plainVertexMat.dispose(); plainVertexMat = null; }
  if (_terrainWaterDetailTex) { _terrainWaterDetailTex.dispose(); _terrainWaterDetailTex = null; }
}

Object.assign(hooks, {
  refreshTerrainSculpt,
  updateRiverFlow,
  sampleTerrainCached,
  clearTerrainHeightCache
});

export default {
  frostCreekX, coord, resolveRowXZ, maxTerrainOver,
  sculptableTerrainMeshes, registerSculptableTerrain, refreshTerrainSculpt,
  makeTerrainBlendMaterial, paintTerrainSplat, paintMeshTerrainSplat,
  buildSurroundingOcean,
  buildTerrainPlane, buildHeightfield, buildTerrainBed, buildTerrainSkirt,
  buildGroundPatch, buildBackstop,
  ribbonGeometry, loopNormals,
  buildRiverSystem, riverSurfaceAt, updateRiverFlow,
  buildWaterSurfaceRow, buildRiverRow,
  buildRiverBridge, buildBridgeApproaches,
  spawnRiverLog, buildChannelBuoy, buildRowboat, buildSailboat,
  scatterShorelineClutter,
  buildGroundIntegrity, registerTerrainPrefabs, resetTerrain, disposeTerrain
};
