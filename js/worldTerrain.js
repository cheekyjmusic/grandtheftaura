import * as THREE from 'three';
import { levelData, terrainHeightOffset } from './levelData.js';
import {
  AHC, I88, ahRz, fbm, hooks, mapShapes, riverX, roadC, sstep,
  hillsH, terrainBaseH, terrainH, terrainHRaw, waterZones
} from './state.js';
import { makeMat, worldRoot } from './engine.js';
import {
  buildOceanSeabed, createWaterSurface, getOceanBedY, registerFloatingProp, waterBodies
} from './water.js';
import {
  addSolidBox, addRamp, groundMat, groundTexture, makeBox, registerBuilder,
  resolveMat, rngFor
} from './worldkit.js';
import { spawnParticles } from './items.js';
import { barkMaterial } from './worldObjects/foliage.js';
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
  if (cx > -460 && cx < 150 && cz > -560 && cz < 150) return TILE_FLAT_CELLS; // Sunnyvale plain
  if (cx > -330 && cx < 880 && cz > 390 && cz < 960) return TILE_FLAT_CELLS;  // Los Aura plain
  if (cx > 100 && cx < 300 && cz > -585 && cz < 108) return TILE_STEEP_CELLS;
  if (cx > -196 && cx < 248 && cz > -172 && cz < 108) return TILE_FLAT_CELLS;
  const steep = (cx < -196 && cx > -600 && cz > -502 && cz < 172) ||
                cz <= -172 ||
                (cx >= -700 && cx <= -50 && cz >= 108 && cz <= 320);
  return steep ? TILE_STEEP_CELLS : TILE_STD_CELLS;
}

function buildHeightTile(tx, tz) {
  const cells = tileCellsAt(tx, tz);
  const stride = cells + 1;
  const step = TILE_SIZE / cells;
  const originX = tx * TILE_SIZE;
  const originZ = tz * TILE_SIZE;
  const data = new Float32Array(stride * stride);
  for (let j = 0; j <= cells; j++) {
    const z = originZ + j * step;
    const row = j * stride;
    for (let i = 0; i <= cells; i++) {
      data[row + i] = terrainHRaw(originX + i * step, z);
    }
  }
  return { data, cells, stride, step, originX, originZ };
}

function getHeightTile(tx, tz) {
  const key = tileKey(tx, tz);
  const hit = heightTileCache.get(key);
  if (hit !== undefined) {
    // Refresh LRU position (delete + reinsert moves it to the newest end).
    heightTileCache.delete(key);
    heightTileCache.set(key, hit);
    return hit;
  }
  const tile = buildHeightTile(tx, tz);
  heightTileCache.set(key, tile);
  if (heightTileCache.size > TILE_CACHE_MAX) {
    heightTileCache.delete(heightTileCache.keys().next().value);
  }
  return tile;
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
  const a = d[j * s + i], b = d[j * s + i + 1];
  const c = d[(j + 1) * s + i], e = d[(j + 1) * s + i + 1];
  const top = a + (b - a) * u;
  const bot = c + (e - c) * u;
  return top + (bot - top) * v;
}

export function clearTerrainHeightCache() { heightTileCache.clear(); }

// ============================================================================
// AUTHORITATIVE BUILD-TIME GROUND SAMPLER FOR PROP/SCATTER PLACEMENT
// ----------------------------------------------------------------------------
// Runtime terrainH() is a coarse bilinear cache; the GPU draws the sculpted
// triangle mesh. Placing props against the cache floats/sinks them. This sampler
// is the ONE source of truth at build time: it raycasts straight down against
// the already-built sculptable terrain meshes (build-time only, cost is fine),
// restricted to the mesh whose authored bounds contain (x,z). Highest hit wins
// so ground patches layered over a heightfield resolve to the visible surface.
// Falls back to the exact terrainHRaw() (what the mesh vertices use) when no
// mesh is present yet. A small sink epsilon keeps roots from floating on
// convex slopes.
// ============================================================================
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
  let best = null;
  for (let i = 0; i < sculptableTerrainMeshes.length; i++) {
    const mesh = sculptableTerrainMeshes[i];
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

export const frostCreekX = (z) =>
  -420 + Math.sin(z * 0.05) * 30 + Math.sin(z * 0.017 + 1.3) * 18;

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

const blendCache = new Map();

export function makeTerrainBlendMaterial({ roughness = 1, metalness = 0 } = {}) {
  const key = `${roughness}|${metalness}`;
  if (blendCache.has(key)) return blendCache.get(key);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness, metalness
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrass = { value: groundTexture('grass') };
    shader.uniforms.uDirt = { value: groundTexture('dirt') };
    shader.uniforms.uRock = { value: groundTexture('rock') };
    shader.uniforms.uSand = { value: groundTexture('sand') };
    shader.uniforms.uConcrete = { value: groundTexture('concrete') };
    shader.uniforms.uGrassScale = { value: new THREE.Vector2(0.12, 0.12) };
    shader.uniforms.uDirtScale = { value: new THREE.Vector2(0.10, 0.10) };
    shader.uniforms.uRockScale = { value: new THREE.Vector2(0.06, 0.06) };
    shader.uniforms.uSandScale = { value: new THREE.Vector2(0.14, 0.14) };
    shader.uniforms.uConcreteScale = { value: new THREE.Vector2(0.08, 0.08) };
    shader.uniforms.uMicroDepth = { value: 0.065 };
    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uPuddleLevel = weatherUniforms.uPuddleLevel;
    shader.uniforms.uRainIntensity = weatherUniforms.uRainIntensity;
    shader.uniforms.uWeatherTime = weatherUniforms.uTime;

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

        const vec3 LUMA_W = vec3(0.299, 0.587, 0.114);

        vec3 sampleAntiTile(sampler2D tex, vec2 uv) {
          vec3 colA = texture2D(tex, uv).rgb;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 colB = texture2D(tex, rot * uv * 0.23 + vec2(0.37, 0.71)).rgb;
          float macroBlend = sin(uv.x * 0.45 + cos(uv.y * 0.38) * 1.4) * 0.5 + 0.5;
          return mix(colA, colB, macroBlend * 0.42);
        }

        vec3 sampleTriplanarRock(sampler2D tex, vec3 worldPos, vec3 worldNorm, vec2 scale) {
          vec3 an = pow(max(abs(normalize(worldNorm)), vec3(0.001)), vec3(4.0));
          an /= (an.x + an.y + an.z);
          vec3 cx = sampleAntiTile(tex, worldPos.zy * scale);
          vec3 cy = sampleAntiTile(tex, worldPos.xz * scale);
          vec3 cz = sampleAntiTile(tex, worldPos.xy * scale);
          return cx * an.x + cy * an.y + cz * an.z;
        }

        // Fast luminance height sample from active PNG channels for parallax & bump relief
        float evalMicroHeightFast(vec2 xz, vec4 wSplat, float wConc, float steepMask) {
          float h = 0.0;
          if (wSplat.x > 0.02) {
            h += dot(texture2D(uGrass, xz * uGrassScale).rgb, LUMA_W) * wSplat.x * 0.65;
          }
          if (wSplat.y > 0.02) {
            h += dot(texture2D(uDirt, xz * uDirtScale).rgb, LUMA_W) * wSplat.y * 0.85;
          }
          if (wSplat.z > 0.02) {
            vec2 rUv = mix(xz, vec2(xz.x + vGroundPosW.y * 0.7, xz.y + vGroundPosW.y * 0.7), steepMask) * uRockScale;
            h += dot(texture2D(uRock, rUv).rgb, LUMA_W) * wSplat.z * 1.25;
          }
          if (wSplat.w > 0.02) {
            h += dot(texture2D(uSand, xz * uSandScale).rgb, LUMA_W) * wSplat.w * 0.65;
          }
          if (wConc > 0.02) {
            h += dot(texture2D(uConcrete, xz * uConcreteScale).rgb, LUMA_W) * wConc * 0.35;
          }
          return clamp(h, 0.0, 1.25);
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
        float totalW = vSplat.x + vSplat.y + vSplat.z + vSplat.w + vConcrete + 0.0001;
        vec4 wNormSplat = vSplat / totalW;
        float wConc = vConcrete / totalW;

        vec3 wNormBase = normalize(vGroundNormW);
        float steepSlope = 1.0 - clamp(wNormBase.y, 0.0, 1.0);
        float camDist = length(vGroundToCam);
        float microFade = smoothstep(55.0, 10.0, camDist);

        // View-angle parallax occlusion offset from PNG texture lightness/darkness
        vec2 parallaxXZ = vec2(0.0);
        if (microFade > 0.01) {
          vec3 V_w = vGroundToCam / max(camDist, 0.001);
          vec2 viewSlopeXZ = V_w.xz / max(abs(V_w.y), 0.28);
          float maxParallax = uMicroDepth * microFade * (1.0 - steepSlope * 0.65);
          vec2 stepUV = viewSlopeXZ * (maxParallax / 4.0);
          vec2 curUV = vGroundPosW.xz;
          float layerH = 1.0;
          float prevH = evalMicroHeightFast(curUV, wNormSplat, wConc, steepSlope);
          for (int stepIdx = 0; stepIdx < 4; stepIdx++) {
            layerH -= 0.25;
            curUV -= stepUV;
            float curH = evalMicroHeightFast(curUV, wNormSplat, wConc, steepSlope);
            if (curH >= layerH) {
              float denom = max((curH - prevH) + 0.25, 0.001);
              float frac = clamp((curH - layerH) / denom, 0.0, 1.0);
              curUV += stepUV * frac;
              break;
            }
            prevH = curH;
          }
          parallaxXZ = curUV - vGroundPosW.xz;
        }

        vec2 groundUV = vGroundPosW.xz + parallaxXZ;
        vec3 shiftedWorldPos = vec3(groundUV.x, vGroundPosW.y, groundUV.y);

        vec3 grassCol = sampleAntiTile(uGrass, groundUV * uGrassScale);
        vec3 dirtCol  = sampleAntiTile(uDirt,  groundUV * uDirtScale);
        vec3 rockCol  = sampleTriplanarRock(uRock, shiftedWorldPos, wNormBase, uRockScale);
        vec3 sandCol  = sampleAntiTile(uSand,  groundUV * uSandScale);
        vec3 concCol  = sampleAntiTile(uConcrete, groundUV * uConcreteScale);

        vec3 blendedGround = grassCol * wNormSplat.x
                           + dirtCol  * wNormSplat.y
                           + rockCol  * wNormSplat.z
                           + sandCol  * wNormSplat.w
                           + concCol  * wConc;

        // Compute 3D microheight & finite-difference slopes from texture lightness/darkness
        float hCenter = (
          dot(grassCol, LUMA_W) * wNormSplat.x * 0.65 +
          dot(dirtCol,  LUMA_W) * wNormSplat.y * 0.85 +
          dot(rockCol,  LUMA_W) * wNormSplat.z * 1.25 +
          dot(sandCol,  LUMA_W) * wNormSplat.w * 0.65 +
          dot(concCol,  LUMA_W) * wConc        * 0.35
        );

        // Material-aware rain soaking: porous soils darken far more than waxy grass.
        float rainSoak = uWetness * (1.0 - steepSlope * 0.35);
        float wetDarken = wNormSplat.x * 0.84
                        + wNormSplat.y * 0.44
                        + wNormSplat.z * 0.50
                        + wNormSplat.w * 0.42
                        + wConc        * 0.48;
        blendedGround *= mix(1.0, wetDarken, rainSoak);

        // Standing puddles pool on flat, low, non-grass surfaces.
        float rainPuddle = smoothstep(0.90, 0.98, wNormBase.y) * smoothstep(0.62, 0.25, hCenter) * uPuddleLevel * clamp(wConc + wNormSplat.z * 0.8 + wNormSplat.y * 0.6 + wNormSplat.w * 0.35, 0.0, 1.0);
        blendedGround *= mix(1.0, 0.80, rainPuddle);

        vec2 microSlopeXZ = vec2(0.0);
        if (microFade > 0.01) {
          float eps = 0.045;
          float hX = evalMicroHeightFast(groundUV + vec2(eps, 0.0), wNormSplat, wConc, steepSlope);
          float hZ = evalMicroHeightFast(groundUV + vec2(0.0, eps), wNormSplat, wConc, steepSlope);
          float bumpGain = uMicroDepth * 14.0 * microFade;
          microSlopeXZ = vec2((hX - hCenter) / eps, (hZ - hCenter) / eps) * bumpGain;
        }

        // Micro-cavity ambient occlusion (recessed dark pixels look shadowed, bright ridges pop)
        float cavityAO = mix(1.0, mix(0.74, 1.08, clamp(hCenter, 0.0, 1.0)), microFade * 0.85);
        blendedGround *= cavityAO;

        // Shoreline & riverbank wetness darkening
        float shoreWetMask = smoothstep(0.55, 0.14, vGroundPosW.y) * smoothstep(-1.2, 0.02, vGroundPosW.y);
        float wetSurface = shoreWetMask * clamp(wNormSplat.w + wNormSplat.y * 0.75 + wNormSplat.z * 0.45, 0.0, 1.0);
        blendedGround *= mix(1.0, 0.56, wetSurface);

        diffuseColor.rgb *= blendedGround;`)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float baseMatRough = wNormSplat.x * 0.92
                           + wNormSplat.y * 0.95
                           + wNormSplat.z * 0.82
                           + wNormSplat.w * 0.88
                           + wConc * 0.78;
        float ridgeRoughOffset = (0.5 - clamp(hCenter, 0.0, 1.0)) * 0.14 * microFade;
        roughnessFactor = clamp(mix(roughnessFactor * baseMatRough + ridgeRoughOffset, 0.22, wetSurface), 0.16, 1.0);
        float wetRough = wNormSplat.x * 0.28
                       + wNormSplat.y * 0.46
                       + wNormSplat.z * 0.20
                       + wNormSplat.w * 0.42
                       + wConc        * 0.18;
        roughnessFactor = mix(roughnessFactor, wetRough, clamp(max(wetSurface, rainSoak), 0.0, 1.0));
        if (rainPuddle > 0.0) {
          roughnessFactor = mix(roughnessFactor, 0.04, rainPuddle);
        }`)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        if (microFade > 0.01) {
          vec3 viewMicroPerturb = (viewMatrix * vec4(-microSlopeXZ.x, 0.0, -microSlopeXZ.y, 0.0)).xyz;
          normal = normalize(normal + viewMicroPerturb);
        }
        if (rainPuddle > 0.01) {
          vec3 worldUpView = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          normal = normalize(mix(normal, worldUpView, rainPuddle * 0.85));
          float puddleCamDist = length(cameraPosition - vGroundPosW);
          if (uRainIntensity > 0.02 && puddleCamDist < 42.0) {
            float puddleFade = smoothstep(42.0, 8.0, puddleCamDist) * uRainIntensity;
            vec2 rGrad = wetTerrainRipples(vGroundPosW.xz, uWeatherTime) * (0.14 * puddleFade);
            vec3 viewRipple = normalize((viewMatrix * vec4(rGrad.x, 1.0, rGrad.y, 0.0)).xyz);
            normal = normalize(mix(normal, viewRipple, rainPuddle * 0.88));
          }
        }`);
  };
  mat.customProgramCacheKey = () => 'aura-terrain-blend-v4';
  mat.userData.noBump = true;   // terrain splat already derives bump/parallax from texture brightness
  mat.userData.shared = true;
  blendCache.set(key, mat);
  return mat;
}

const singleTexMicroCache = new WeakMap();
const singleTexMicroClones = new Set();

function applyTextureMicrodepth(mat, depthScale = 0.045) {
  if (!mat || !mat.map || mat.bumpMap || !mat.isMeshStandardMaterial) return mat;
  if (singleTexMicroCache.has(mat)) return singleTexMicroCache.get(mat);

  const m = mat.clone();
  m.userData.shared = false;
  m.userData.noBump = true;   // has its own brightness micro-relief shader
  m.customProgramCacheKey = () => `aura-single-microdepth-v1-${depthScale}`;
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
            normal = normalize(abs(det) * normal - (uMicroDepth * 0.035 * sMicroFade) * surfGrad);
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
    return Math.abs(pos.getY(ir) - pos.getY(il)) / spanX +
           Math.abs(pos.getY(id) - pos.getY(iu)) / spanZ;
  }
  if (!fallbackSample) return 0;
  return (
    Math.abs(terrainBaseH(x + 3, z) - terrainBaseH(x - 3, z)) / 6 +
    Math.abs(terrainBaseH(x, z + 3) - terrainBaseH(x, z - 3)) / 6
  );
}

export function paintTerrainSplat(geometry, mode, offsetX = 0, offsetZ = 0, dirtyOpts = null) {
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
      const R = PLAN.regionWeights(x, z);
      const nearSea = 1 - sstep(0.15, 1.6, h);
      const rockSlope = sstep(0.38, 0.8, slope);
      grass = R.jungle * 1.0 + R.jp * (1 - sstep(70, 120, h)) + R.north * 0.85 + R.hills * (1 - sstep(45, 85, h)) + R.alpine * (1 - sstep(5, 9, h)) + R.mountains * (1 - sstep(55, 105, h)) + (1 - R.desert) * 0.35 * (1 - R.jungle);
      sand = R.desert * 1.0 + nearSea * 1.4 + (h < 0.0 ? 1 : 0);
      dirt = R.desert * 0.18 + sstep(0.2, 0.5, slope) * 0.45 + R.jungle * 0.12;
      rock = rockSlope * 0.9 + sstep(95, 150, h) * (R.mountains + R.hills + R.jp) + R.desert * sstep(10, 40, h) * 0.5;
      if (h < -0.5) { sand = 1.6; grass *= 0.0; rock *= 0.3; }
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
      const roadDist = Math.abs(x - roadC(z));
      const hwyDist = Math.abs(x - I88.x);
      const roadVerge = (1 - sstep(3.8, 6.2, roadDist)) * 0.65;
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

const MODES = {
  mountains: {
    sample: true, sink: 0.1, splat: 'mountains', blend: true, sculpt: true,
    color(c, { x, z, h, sl }) {
      const n = fbm(x * 0.08, z * 0.08, 3);
      const n2 = fbm(x * 0.02 + 7, z * 0.02, 3);
      const snowLine = 150 + n * 30;
      c.set(0x547a3a).lerp(_c2.set(0x6e8a45), n);
      c.lerp(_c2.set(0x34502f), sstep(35, 70, h));
      c.lerp(_c2.set(0x8a8070), sstep(95, 140, h));
      c.lerp(_c2.set(0x6d655b).lerp(SCREE, n), sstep(0.4, 0.85, sl));
      if (sl > 0.4) c.multiplyScalar(0.92 + 0.08 * Math.sin(h * 0.45 + n * 6));
      c.lerp(_c2.set(0xf2f6fa), sstep(snowLine - 12, snowLine + 8, h) * (1 - sstep(0.7, 1.0, sl)));
      c.multiplyScalar(0.9 + 0.2 * n2);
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
      const n = fbm(x * 0.06, z * 0.06, 3);
      c.set(0x5b7d3c).lerp(_c2.set(0x8a8f52), n);
      c.lerp(_c2.set(0xa59a76), sstep(40, 85, h));
      c.lerp(_c2.set(0x4f8a3f), 1 - sstep(66, 100, Math.hypot(x - AHC.px, z - AHC.pz)));
      c.lerp(_c2.set(0x76705f), sstep(0.35, 0.75, sl));
      c.multiplyScalar(0.9 + 0.2 * n);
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
    color(c, { x, z, h, sl }) {
      const R = PLAN.regionWeights(x, z);
      const n = fbm(x * 0.035, z * 0.035, 3), n2 = fbm(x * 0.008 + 5, z * 0.008, 3);
      // base: lowland green-grey (city plain / north plain)
      c.set(0x6f8a58).lerp(_c2.set(0x84945c), n);
      // desert
      if (R.desert > 0.01) {
        _c3.set(0xd9b878).lerp(_c2.set(0xcfa465), n).lerp(_c2.set(0xe6cf9a), n2 * 0.6);
        _c3.lerp(_c2.set(0xa8603a), sstep(8, 38, h) * 0.8 + sstep(0.45, 0.9, sl) * 0.5);
        c.lerp(_c3, R.desert);
      }
      if (R.jungle > 0.01) {
        _c3.set(0x2f6b2c).lerp(_c2.set(0x3f8a38), n).lerp(_c2.set(0x23521f), n2);
        _c3.lerp(_c2.set(0x5a4a34), sstep(0.5, 0.95, sl) * 0.8);
        _c3.lerp(_c2.set(0x6e6e66), sstep(55, 95, h));
        c.lerp(_c3, R.jungle);
      }
      if (R.north > 0.01) {
        _c3.set(0x7c8a58).lerp(_c2.set(0x9a9560), n);
        _c3.lerp(_c2.set(0x8a7f68), sstep(25, 90, h)).lerp(_c2.set(0x6a6358), sstep(0.45, 0.9, sl));
        c.lerp(_c3, R.north);
      }
      if (R.jp > 0.01) {
        _c3.set(0x5f9a45).lerp(_c2.set(0x7dae55), n).lerp(_c2.set(0x3e7a3a), sstep(10, 50, h) * n2);
        _c3.lerp(_c2.set(0x77705f), sstep(0.5, 0.95, sl) * 0.8);
        _c3.lerp(_c2.set(0x6c6a64), sstep(80, 112, h));
        _c3.lerp(_c2.set(0xf2f6fa), sstep(104, 124, h) * (1 - sstep(0.75, 1.0, sl)));
        c.lerp(_c3, R.jp);
      }
      if (R.mountains > 0.01) {
        _c3.set(0x547a3a).lerp(_c2.set(0x6e8a45), n).lerp(_c2.set(0x34502f), sstep(35, 70, h));
        _c3.lerp(_c2.set(0x8a8070), sstep(95, 140, h)).lerp(_c2.set(0x6d655b), sstep(0.4, 0.85, sl));
        _c3.lerp(_c2.set(0xf2f6fa), sstep(150, 175, h) * (1 - sstep(0.7, 1.0, sl)));
        c.lerp(_c3, R.mountains);
      }
      if (R.hills > 0.01) {
        _c3.set(0x5b7d3c).lerp(_c2.set(0x8a8f52), n).lerp(_c2.set(0xa59a76), sstep(40, 85, h));
        _c3.lerp(_c2.set(0x76705f), sstep(0.35, 0.75, sl));
        c.lerp(_c3, R.hills);
      }
      if (R.alpine > 0.01) {
        _c3.set(0x6b7a5c).lerp(_c2.set(0x8a9a6b), sstep(3, 6, h)).lerp(_c2.set(0xb3b380), sstep(4, 8, h));
        _c3.lerp(_c2.set(0xffffff), sstep(7, 10, h));
        c.lerp(_c3, R.alpine);
      }
      // shoreline: wet sand ring, then the seabed fades sand -> silt
      const beachW = 1 - sstep(0.1, 1.5, h);
      if (beachW > 0) c.lerp(_c2.set(0xe5d3a1), beachW * 0.9);
      if (h < 0.1) {
        const dep = sstep(0.0, 5.5, -h);
        c.set(0xcdb98a).lerp(_c2.set(0xa6926c), sstep(-0.1, 0.4, -h)).lerp(_c2.set(0x2b5b49), sstep(1.2, 2.8, -h) * 0.5 * n2)
          .lerp(_c2.set(0x163242), dep);
      }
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

const outerOceanState = {
  autoMinX: Infinity,
  autoMaxX: -Infinity,
  autoMinZ: Infinity,
  autoMaxZ: -Infinity,
  manualBounds: null,
  surfaceY: OUTER_OCEAN_DEFAULT_Y,
  extent: OUTER_OCEAN_EXTENT,
  shallowColor: 0x38bdf8,
  deepColor: 0x062c49,
  foamColor: 0xe0f2fe,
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

function createOuterOceanShaderMaterial({
  shallowColor = 0x38bdf8,
  deepColor = 0x062c49,
  foamColor = 0xe0f2fe
} = {}) {
  const baseMat = makeMat(0xffffff, {
    texType: 'water',
    repeatX: 1,
    repeatY: 1,
    roughness: 0.12,
    metalness: 0.16,
    transparent: true,
    opacity: 0.92,
    flatShading: false
  });
  const mat = baseMat.clone();
  mat.side = THREE.DoubleSide;
  mat.depthWrite = false;
  mat.fog = true;

  let clonedMap = null;
  if (mat.map) {
    clonedMap = mat.map.clone();
    clonedMap.needsUpdate = true;
    clonedMap.wrapS = clonedMap.wrapT = THREE.RepeatWrapping;
    mat.map = clonedMap;
  }

  const uniforms = {
    uTime: { value: riverElapsed },
    uMapBounds: { value: new THREE.Vector4(-500, 500, -500, 500) },
    uShallowColor: { value: new THREE.Color(shallowColor) },
    uDeepColor: { value: new THREE.Color(deepColor) },
    uFoamColor: { value: new THREE.Color(foamColor) },
    uSkyColor: { value: new THREE.Color(0x60a5fa) },
    uHorizonColor: { value: new THREE.Color(0xbbe6fb) }
  };

  mat.customProgramCacheKey = () => 'aura-outer-ocean-v1';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec4 uMapBounds;
        varying vec3 vWorldPosO;
        varying vec3 vWorldNormO;
        varying vec3 vToCamO;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wpO0 = modelMatrix * vec4(transformed, 1.0);
        vec2 clampedXZ0 = clamp(wpO0.xz, vec2(uMapBounds.x, uMapBounds.z), vec2(uMapBounds.y, uMapBounds.w));
        float dShore0 = length(wpO0.xz - clampedXZ0);
        float waveAtten = exp(-dShore0 * 0.0035) * smoothstep(0.0, 3.0, dShore0);
        float swell = (
          sin(wpO0.x * 0.045 + uTime * 1.15) * 0.12 +
          cos(wpO0.z * 0.038 + uTime * 0.92) * 0.12 +
          sin((wpO0.x + wpO0.z) * 0.025 - uTime * 0.75) * 0.08
        ) * waveAtten;
        transformed.y += swell;
        vec4 wpO = modelMatrix * vec4(transformed, 1.0);
        vWorldPosO = wpO.xyz;
        vWorldNormO = normalize(mat3(modelMatrix) * objectNormal);
        vToCamO = cameraPosition - wpO.xyz;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec4 uMapBounds;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFoamColor;
        uniform vec3 uSkyColor;
        uniform vec3 uHorizonColor;
        varying vec3 vWorldPosO;
        varying vec3 vWorldNormO;
        varying vec3 vToCamO;`)
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec2 oceanUv = vWorldPosO.xz * 0.022 + vec2(uTime * 0.014, -uTime * 0.011);
          diffuseColor *= texture2D(map, oceanUv);
        #endif`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 clampedXZ = clamp(vWorldPosO.xz, vec2(uMapBounds.x, uMapBounds.z), vec2(uMapBounds.y, uMapBounds.w));
        float dShore = length(vWorldPosO.xz - clampedXZ);
        float camDistO = length(vToCamO);
        float detailFade = smoothstep(950.0, 120.0, camDistO);

        float depthFactor = smoothstep(0.0, 52.0, dShore);
        vec3 baseOcean = mix(uShallowColor, uDeepColor, depthFactor);

        // Multi-scale world-space ocean swells
        float w1 = sin(vWorldPosO.x * 0.09 + sin(vWorldPosO.z * 0.06 + uTime * 0.9) * 1.6 + uTime * 1.2) * 0.5 + 0.5;
        float w2 = cos(vWorldPosO.z * 0.11 - cos(vWorldPosO.x * 0.07 - uTime * 0.75) * 1.4 - uTime * 1.05) * 0.5 + 0.5;
        float w3 = sin((vWorldPosO.x - vWorldPosO.z) * 0.24 + uTime * 1.7) * 0.5 + 0.5;
        float waveCrest = pow(w1 * w2, 1.35) * detailFade;

        // Animated shoreline surf where the outer ocean meets the map coast
        float surfBand = 1.0 - smoothstep(0.0, 7.5, dShore);
        float surfRoll = sin(dShore * 1.6 - uTime * 2.4 + w1 * 2.2) * 0.5 + 0.5;
        float shoreFoam = surfBand * smoothstep(0.42, 0.92, surfRoll + (1.0 - smoothstep(0.0, 1.8, dShore)) * 0.55) * 0.85;
        float openCap = smoothstep(0.76, 0.98, waveCrest * 0.75 + w3 * 0.35 * detailFade) * 0.24;
        float totalFoamO = clamp(shoreFoam + openCap, 0.0, 1.0);

        baseOcean += vec3(0.05, 0.11, 0.15) * waveCrest;
        baseOcean = mix(baseOcean, uFoamColor, totalFoamO);

        diffuseColor.rgb *= baseOcean;
        diffuseColor.a = mix(0.84, 0.98, depthFactor);
        diffuseColor.a = max(diffuseColor.a, totalFoamO * 0.94);`)
      .replace('#include <opaque_fragment>', `
        vec3 V_o = normalize(vToCamO);
        vec3 N_o = normalize(vWorldNormO * (gl_FrontFacing ? 1.0 : -1.0));
        float oNdotV = max(dot(N_o, V_o), 0.0);
        float oFresnel = 0.03 + 0.97 * pow(max(1.0 - oNdotV, 0.0), 4.2);
        vec3 R_o = reflect(-V_o, N_o);
        vec3 skyReflO = mix(uHorizonColor, uSkyColor, pow(clamp(R_o.y, 0.0, 1.0), 0.55));

        vec3 sunDirO = normalize(vec3(0.44, 0.66, -0.61));
        float specO = pow(max(dot(R_o, sunDirO), 0.0), 190.0) * 1.4;
        outgoingLight = mix(outgoingLight, skyReflO, clamp(oFresnel * 0.62, 0.0, 0.85));
        outgoingLight += vec3(1.0, 0.97, 0.90) * specO;

        vec3 oCol = outgoingLight.rgb;
        if (any(isnan(oCol)) || any(isinf(oCol))) oCol = vec3(0.03, 0.18, 0.30);
        outgoingLight.rgb = clamp(oCol, vec3(0.0), vec3(8.0));
        #include <opaque_fragment>`);
  };

  return { mat, map: clonedMap, uniforms };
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
    const waterGeo = new THREE.PlaneGeometry(1, 1, 32, 32);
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
  shallow = 0x38bdf8,
  deep = 0x062c49,
  foam = 0xe0f2fe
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

  const thick = row.colliderThick ?? 1.0;
  addSolidBox(x - w / 2, x + w / 2, y - thick, y, z - d / 2, z + d / 2,
    row.colliderTag || 'terrain_plane', true);

  registerSculptableTerrain(mesh);
  if (row.splat) paintMeshTerrainSplat(mesh, row.splat);
  expandMapBounds(x - w / 2, x + w / 2, z - d / 2, z + d / 2);
  return mesh;
}

function buildSingleHeightfieldTile({ row, mode, cx, cy, cz, w, d, sx, sz, parent, suffix = '' }) {
  const geo = new THREE.PlaneGeometry(w, d, sx, sz);
  geo.rotateX(-Math.PI / 2);
  geo.userData.gridInfo = { sx, sz, dx: w / sx, dz: d / sz };

  const pos = geo.attributes.position;
  const count = pos.count;

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i) + cx;
    const z = pos.getZ(i) + cz;
    let h = mode.sample ? terrainBaseH(x, z) : 0;
    if (row.mode === 'hills' && h < -90 && Math.abs(x + 196) < 0.01 && z > -172 && z < 108) {
      h = hillsH(x, z);
    }
    pos.setY(i, h - (mode.sink || 0));
  }
  pos.needsUpdate = true;

  if (mode.color) {
    recolorHeightfieldVertices(geo, mode, cx, cz);
  }

  geo.computeVertexNormals();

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

  if (mode.splat) paintMeshTerrainSplat(mesh, mode.splat);
  else ensureVertexColors(geo);

  if (mode.sculpt) registerSculptableTerrain(mesh);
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
  { cols = [-1, 1], offset = 0, uvScale = 8, colorAt = null, bankAttr = false, rapidAttr = false } = {}) {
  const pos = [], uv = [], col = [], bank = [], rapid = [], idx = [];
  const c = new THREE.Color();
  let dist = 0;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next.x - prev.x, tz = next.z - prev.z;
    const l = Math.hypot(tx, tz) || 1;
    const nx = tz / l, nz = -tx / l;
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
  if (outerOceanState.uniforms) {
    outerOceanState.uniforms.uTime.value = riverElapsed;
  }
  for (const r of riverFlowMats) {
    if (r.map) r.map.offset.y = (r.map.offset.y - dt * r.speed) % 1;
    if (r.uniforms) r.uniforms.uTime.value = riverElapsed;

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

function createRiverShaderMaterial({ flowSpeed = 0.4, foamColor = 0xe0f2fe } = {}) {
  const baseMat = makeMat(0xffffff, {
    texType: 'water',
    repeatX: 2,
    repeatY: 1,
    roughness: 0.10,
    metalness: 0.18,
    transparent: true,
    opacity: 0.86,
    flatShading: false
  });
  const mat = baseMat.clone();
  mat.vertexColors = true;
  mat.side = THREE.DoubleSide;
  mat.depthWrite = false;

  let clonedMap = null;
  if (mat.map) {
    clonedMap = mat.map.clone();
    clonedMap.needsUpdate = true;
    clonedMap.wrapS = clonedMap.wrapT = THREE.RepeatWrapping;
    mat.map = clonedMap;
  }

  const uniforms = {
    uTime: { value: riverElapsed },
    uFlowSpeed: { value: flowSpeed },
    uFoamColor: { value: new THREE.Color(foamColor) },
    uSkyColor: { value: new THREE.Color(0x60a5fa) },
    uHorizonColor: { value: new THREE.Color(0xbbe6fb) }
  };

  mat.customProgramCacheKey = () => 'aura-river-water-v1';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aBank;
        attribute float aRapid;
        varying float vBank;
        varying float vRapid;
        varying vec2 vRiverUv;
        varying vec3 vWorldPosR;
        varying vec3 vWorldNormR;
        varying vec3 vToCamR;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vBank = aBank;
        vRapid = aRapid;
        vRiverUv = uv;
        vec4 wpR = modelMatrix * vec4(transformed, 1.0);
        vWorldPosR = wpR.xyz;
        vWorldNormR = normalize(mat3(modelMatrix) * objectNormal);
        vToCamR = cameraPosition - wpR.xyz;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform float uFlowSpeed;
        uniform vec3 uFoamColor;
        uniform vec3 uSkyColor;
        uniform vec3 uHorizonColor;
        varying float vBank;
        varying float vRapid;
        varying vec2 vRiverUv;
        varying vec3 vWorldPosR;
        varying vec3 vWorldNormR;
        varying vec3 vToCamR;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float flowShift = uTime * uFlowSpeed * (1.0 + vRapid * 1.5);
        float rWaveA = sin(vRiverUv.x * 18.0 + sin(vRiverUv.y * 9.0 - flowShift * 6.2) * 1.4) * 0.5 + 0.5;
        float rWaveB = cos(vRiverUv.y * 14.0 - flowShift * 8.4 + vRiverUv.x * 11.0) * 0.5 + 0.5;
        float streamStreak = pow(rWaveA * rWaveB, 1.4);

        float bankEdge = abs(vBank);
        float bankNoise = sin(vRiverUv.y * 22.0 - flowShift * 5.0) * 0.5 + 0.5;
        float bankFoam = smoothstep(0.68, 0.98, bankEdge + bankNoise * 0.16) * 0.72;
        float rapidFoam = vRapid * smoothstep(0.32, 0.85, streamStreak + rWaveB * 0.35) * 0.92;
        float totalFoam = clamp(bankFoam + rapidFoam, 0.0, 1.0);

        diffuseColor.rgb += vec3(0.08, 0.16, 0.20) * streamStreak * (1.0 - bankEdge * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, uFoamColor, totalFoam);

        float edgeFade = 1.0 - smoothstep(0.86, 1.0, bankEdge) * 0.52;
        diffuseColor.a = max(diffuseColor.a, totalFoam * 0.92) * edgeFade;`)
      .replace('#include <opaque_fragment>', `
        vec3 V_r = normalize(vToCamR);
        vec3 N_r = normalize(vWorldNormR * (gl_FrontFacing ? 1.0 : -1.0));
        float rNdotV = max(dot(N_r, V_r), 0.0);
        float rFresnel = 0.03 + 0.97 * pow(max(1.0 - rNdotV, 0.0), 4.4);
        vec3 R_r = reflect(-V_r, N_r);
        vec3 skyReflR = mix(uHorizonColor, uSkyColor, pow(clamp(R_r.y, 0.0, 1.0), 0.58));

        vec3 sunDirR = normalize(vec3(0.44, 0.66, -0.61));
        float specR = pow(max(dot(R_r, sunDirR), 0.0), 180.0) * 1.35;
        outgoingLight = mix(outgoingLight, skyReflR, rFresnel * 0.52);
        outgoingLight += vec3(1.0, 0.97, 0.90) * specR;

        vec3 rCol = outgoingLight.rgb;
        if (any(isnan(rCol)) || any(isinf(rCol))) rCol = vec3(0.04, 0.22, 0.34);
        outgoingLight.rgb = clamp(rCol, vec3(0.0), vec3(8.0));
        #include <opaque_fragment>`);
  };

  return { mat, map: clonedMap, uniforms };
}

export function buildRiverSystem({
  id, parent = worldRoot, centerX, z0, z1, halfWidth = 5, step = 3, lift = 0.24,
  waveScale = 0.14, currentX = 0, currentZ = 0.8,
  shallowColor = 0x67e8f9, deepColor = 0x0c4a6e, foamColor = 0xe0f2fe,
  flowSpeed = 0.4, segment = 8, mapStep = 0, keepoutStep = 12
}) {
  if (z1 < z0) [z0, z1] = [z1, z0];

  const pts = [];
  for (let z = z0; z <= z1 + 0.001; z += step) {
    const cx = centerX(z);
    pts.push({ x: cx, y: Math.max(terrainHRaw(cx, z), 0.26) + lift, z, rapid: 0 });
  }
  const sm = pts.map((p, i) =>
    (pts[Math.max(0, i - 1)].y + p.y * 2 + pts[Math.min(pts.length - 1, i + 1)].y) / 4);
  pts.forEach((p, i) => { p.y = sm[i]; });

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
    rapidAttr: true,
    colorAt: (c, s) => { c.copy(cShallow).lerp(cDeep, Math.max(0, 1 - s * s)); }
  });

  const { mat, map, uniforms } = createRiverShaderMaterial({ flowSpeed, foamColor });
  riverFlowMats.push({ mat, map, uniforms, speed: flowSpeed, rapidSpots });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.userData.studioName = `River: ${id}`;
  parent.add(mesh);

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
    const sy = surfAt(midZ) + 0.06;
    const localRapid = pts[Math.min(pts.length - 1, Math.max(0, Math.round((midZ - z0) / step)))]?.rapid ?? 0;
    const bx0 = minX - halfWidth - 0.4, bx1 = maxX + halfWidth + 0.4;

    waterBodies.push({
      id: `${id}_${segIndex++}`,
      minX: bx0,
      maxX: bx1,
      minZ: za,
      maxZ: zb,
      surfaceY: sy,
      bedY: sy - 0.6,
      bedFn: (x, z) => terrainHRaw(x, z),
      // Segment AABBs include the banks; `drop` lets getWaterBodyAt() tell channel from dry land.
      drop: Math.abs(surfAt(za) - surfAt(zb)),
      waveScale: waveScale * (1 + localRapid * 0.8),
      currentX,
      currentZ: currentZ * (1 + localRapid * 1.4),
      isOcean: false,
      mesh: null
    });
    waterZones.push({ minX: bx0, maxX: bx1, minZ: za, maxZ: zb });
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
  woods: () => (x, z) => 0.17 - 0.58 * Math.max(0, 1 - ((z - 150) / 3.1) ** 2),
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
    : row.center === 'jungleRiverX' ? PLAN.jungleRiverX
    : typeof row.center === 'function' ? row.center : riverX;
  return buildRiverSystem({
    id: row.id, parent: row.parent || worldRoot, centerX: centerFn,
    z0: row.z[0], z1: row.z[1],
    halfWidth: row.halfW ?? 5, step: row.step ?? 3, lift: row.lift ?? 0.24,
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
    : makeMat(0x78350f, { texType: 'wood', repeatX: 5, repeatY: 2 });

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
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.6, 7), mat);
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

  const rockMat = resolveMat('redrock');
  const reedMat = makeMat(0x3f6212, { roughness: 0.85 });
  const rockGeo = new THREE.DodecahedronGeometry(0.55, 0);
  const reedGeo = new THREE.ConeGeometry(0.07, 1.15, 4);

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
        const boulder = new THREE.Mesh(rockGeo, rockMat);
        const sx = 0.6 + rng() * 1.1;
        const sy = 0.45 + rng() * 0.65;
        const sz = 0.6 + rng() * 1.1;
        boulder.scale.set(sx, sy, sz);
        boulder.position.set(bx, gy + sy * 0.28, bz);
        boulder.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
        boulder.castShadow = true;
        boulder.receiveShadow = true;
        grp.add(boulder);
        keepout(bx, bz, Math.max(sx, sz) * 0.75, 'shore_boulder');
      } else {
        const count = 3 + Math.floor(rng() * 4);
        for (let k = 0; k < count; k++) {
          const rx = bx + (rng() - 0.5) * 0.75;
          const rz = bz + (rng() - 0.5) * 0.75;
          const reed = new THREE.Mesh(reedGeo, reedMat);
          const hScale = 0.75 + rng() * 0.65;
          reed.scale.set(1, hScale, 1);
          reed.position.set(rx, gy + 0.45 * hScale, rz);
          reed.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI, (rng() - 0.5) * 0.25);
          grp.add(reed);
        }
      }
    }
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

  sculptableTerrainMeshes.length = 0;
  surfaceGrid = null;
  sculptBoundsCache = null;
  heightTileCache.clear();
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
  if (plainVertexMat) { plainVertexMat.dispose(); plainVertexMat = null; }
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
