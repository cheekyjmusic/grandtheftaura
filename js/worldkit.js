import { makeSlicer } from './yield.js';
// =============================================================================
// worldkit.js — Grand Theft Aura · WORLD COMPILER
//
// The only module that turns world DATA into world GEOMETRY.
//
//   worldData.js      layout rows (what goes where)
//   worldObjects/     prefab definitions (what a thing is)
//   worldkit.js       <-- THIS FILE
//   worldRuntime.js   boot order + public API
//
// DESIGN RULES
//   • Colliders are ALWAYS explicit data. Never inferred from geometry.
//   • One shared unit geometry per primitive; everything else is scale.
//   • Static geometry batches into ONE InstancedMesh per
//     (geometry, material, shadow-policy, tier, chunk).
//   • Per-placement RNG is seeded from hash(id), never the global rnd() stream.
//   • Solids snap to 90° yaw. Decor may rotate freely.
//   • Bad rows are logged and skipped. A malformed row never kills the build.
//
// PREFAB KINDS
//   fixed shape        -> data prefab, batched into InstancedMeshes
//   needs the row      -> data prefab with build(ctx) returning a spec
//   owns runtime state -> registerBuilder (lampPosts, iceZones, vehicles…)
// =============================================================================
import * as THREE from 'three';
import { colorToHex } from './levelData.js';
import {
  addDriveableRamp, addWorldBox, collidesHorizontally, driveableRamps, hooks,
  manholes, player, terrainH, worldBoxes
} from './state.js';
import { makeMat, worldRoot } from './engine.js';
import { loadTexture, onTextureUpgrade, syncBrightnessBump } from './assets.js';
import { chamferBox } from './trimGeometry.js';
import { applyWetnessShader } from './weather.js';
import { registerDoors, resetDoors } from './doors.js';
import { registerMirrorSurface, unregisterMirrorSurface, resetBathroomMirrors } from './bathroomMirrors.js';
import { TreeBatches } from './worldObjects/treeBatches.js';


// =============================================================================
// SECTION 1 — BUILD SESSION STATE
// =============================================================================
const KIT = {
  building: false,
  chunkSize: 128,
  spawn: [-11.5, 18.5],
  spawnKeepout: 26,
  maxDepth: 8,
  warnLimit: 40
};

let warnings = [];
const seenIds = new Set();
const placements = new Map();
const anchorsById = new Map();
const streamCells = [];
const reservations = [];
const rngCache = new Map();

function warn(msg, ...rest) {
  if (warnings.length < KIT.warnLimit) warnings.push(msg);
  console.warn('[worldKit]', msg, ...rest);
}

/** Reset every per-build accumulator. Call AFTER resetWorldState(). */
export function beginBuild(opts = {}) {
  if (opts.chunkSize) KIT.chunkSize = opts.chunkSize;
  if (opts.spawn) KIT.spawn = opts.spawn;
  if (Number.isFinite(opts.spawnKeepout)) KIT.spawnKeepout = opts.spawnKeepout;
  KIT.building = true;
  warnings = [];
  seenIds.clear();
  placements.clear();
  anchorsById.clear();
  streamCells.length = 0;
  reservations.length = 0;
  rngCache.clear();
  batches.clear();
  chunkGroups.clear();
  index.clear();
  indexedBoxes.clear();
  yawWarned.clear();
  hooks.queryWorldBoxes = queryBoxes;
  hooks.indexAddedSolid = indexBoxBroadphase;
  return KIT;
}

export function kitStats() {
  let instances = 0;
  for (const b of batches.values()) instances += b.count;
  return {
    prefabs: PREFABS.size,
    builders: BUILDERS.size,
    placements: placements.size,
    batches: batches.size,
    instances,
    indexedSolids: indexedBoxes.size,
    indexCells: index.size,
    streamCells: streamCells.length,
    reservations: reservations.length,
    warnings: warnings.slice()
  };
}

// =============================================================================
// SECTION 2 — SHARED GEOMETRY & STATIC BATCHING
// =============================================================================
export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
UNIT_BOX.userData.shared = true;
UNIT_BOX.userData.solidUnitBox = true;

const geoCache = new Map();
const ownedGeos = [];

export function defineGeo(key, factory) {
  if (geoCache.has(key)) return geoCache.get(key);
  const g = factory();
  g.userData.shared = true;
  geoCache.set(key, g);
  ownedGeos.push(g);
  return g;
}

export function geo(key) {
  const g = geoCache.get(key);
  if (!g) { warn(`unknown geometry "${key}" — falling back to box`); return UNIT_BOX; }
  return g;
}

defineGeo('box',     () => UNIT_BOX);
defineGeo('trimBox', () => chamferBox(1,1,1,.012));
defineGeo('plane',   () => new THREE.PlaneGeometry(1, 1));
defineGeo('cyl',     () => new THREE.CylinderGeometry(0.5, 0.5, 1, 12));
defineGeo('cone',    () => new THREE.ConeGeometry(0.5, 1, 12));
defineGeo('sphere',  () => new THREE.SphereGeometry(0.5, 12, 8));
defineGeo('dodeca',  () => new THREE.DodecahedronGeometry(0.5, 0));
defineGeo('ico',     () => new THREE.IcosahedronGeometry(0.5, 0));
defineGeo('octa',    () => new THREE.OctahedronGeometry(0.5, 0));
defineGeo('torus',   () => new THREE.TorusGeometry(0.5, 0.07, 8, 20));
defineGeo('ring',    () => new THREE.RingGeometry(0.36, 0.5, 24));
defineGeo('capsule', () => new THREE.CapsuleGeometry(0.25, 0.5, 6, 10));

// ---- REALISM UPDATE: HIGH-tier organic geometries (trees / palms) ---------------------------------
// Only ever referenced by prefabs when the HIGH tier is active at build time, so LOW/MEDIUM pay nothing.
function _fixSeam(geo, radial, rows) {
  const n = geo.attributes.normal;
  for (let r = 0; r <= rows; r++) {
    const a = r * (radial + 1), b = a + radial;
    const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
}
function _taperedTrunk(radial, rows, topK, ridge, flare, ring, bend) {
  const g = new THREE.CylinderGeometry(0.5 * topK, 0.5, 1, radial, rows, true);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const yn = y + 0.5, th = Math.atan2(z, x);
    let k = 1 + flare * Math.exp(-yn * 9);
    k *= 1 + ridge * Math.sin(th * 9 + yn * 3.0) + ridge * 0.6 * Math.sin(th * 5 - yn * 5.0 + 1.3);
    if (ring) k *= 1 + ring * Math.sin(yn * Math.PI * 2 * 17);
    x *= k; z *= k;
    x += bend * yn * yn;
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  _fixSeam(g, radial, rows);
  return g;
}
defineGeo('htrunk',     () => _taperedTrunk(16, 7, 0.78, 0.035, 0.45, 0, 0));
defineGeo('hpalmtrunk', () => _taperedTrunk(14, 16, 0.70, 0.012, 0.55, 0.045, 1.5));

// lumpy, smooth-lit canopy blob (unit diameter 1, like 'ico')
defineGeo('hcanopy', () => {
  const g = new THREE.IcosahedronGeometry(0.5, 2);
  const pos = g.attributes.position;
  const nor = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    const dx = x / l, dy = y / l, dz = z / l;
    const n1 = Math.sin(dx * 6.1 + 1.7) * Math.sin(dy * 5.3 + 0.4) * Math.sin(dz * 6.7 + 2.9);
    const n2 = Math.sin(dx * 13 + dy * 11) * Math.cos(dz * 12 - dx * 7);
    const k = 1 + 0.16 * n1 + 0.06 * n2;
    pos.setXYZ(i, dx * 0.5 * k, dy * 0.5 * k * 0.92, dz * 0.5 * k);
    // slightly flattened-bottom, radial-ish normals give a soft, rounded foliage mass
    const ny = dy * 1.0 - 0.10;
    const nl = Math.hypot(dx, ny, dz) || 1;
    nor[i * 3] = dx / nl; nor[i * 3 + 1] = ny / nl; nor[i * 3 + 2] = dz / nl;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
});

// layered conifer cone: scalloped skirt + droop, smooth normals
defineGeo('hcone', () => {
  const radial = 20, rows = 5;
  const g = new THREE.ConeGeometry(0.5, 1, radial, rows, false);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const yn = y + 0.5, th = Math.atan2(z, x);
    if (Math.hypot(x, z) > 1e-4) {
      const scallop = 1 + 0.10 * Math.sin(th * 7 + yn * 5) * (1 - yn) + 0.07 * Math.sin(th * 13) * (1 - yn);
      const tier = 1 + 0.12 * Math.max(0, Math.sin(yn * Math.PI * 3.0));
      x *= scallop * tier; z *= scallop * tier;
      y -= 0.05 * Math.sin(th * 3.0 + 1.0) * (1 - yn);
    }
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  _fixSeam(g, radial, rows);
  return g;
});

// palm frond: arching rachis with individual drooping leaflets (feathery silhouette). Length 1 along +X.
defineGeo('hfrond', () => {
  const P = [], N = [], UV = [], IDX = [];
  const pushV = (x, y, z, nx, ny, nz, u, v) => { P.push(x, y, z); N.push(nx, ny, nz); UV.push(u, v); return P.length / 3 - 1; };
  const arch = (t) => ({ y: 0.20 * t - 0.62 * t * t, dy: 0.20 - 1.24 * t });
  const tri = (a, b, c) => { IDX.push(a, b, c); };   // leaf material is DoubleSide: one winding, three flips the normal for us
  // rachis ribbon
  const seg = 12;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, a = arch(t), w = 0.018 * (1 - t * 0.7);
    const nl = Math.hypot(a.dy, 1);
    pushV(t, a.y, -w, -a.dy / nl, 1 / nl, 0, 0.5, t);
    pushV(t, a.y, w, -a.dy / nl, 1 / nl, 0, 0.5, t);
  }
  for (let i = 0; i < seg; i++) { const a = i * 2; IDX.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  // leaflets
  const L = 15;
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < L; i++) {
      const t = 0.07 + 0.90 * i / (L - 1);
      const a = arch(t);
      const len = 0.30 * Math.sin(Math.PI * Math.min(1, 0.18 + 0.92 * (1 - t) * 1.15 + 0.1 * Math.sin(i))) + 0.04;
      const sweep = 0.55 + 0.25 * t;                // leaflets angle forward towards the tip
      const dirX = Math.sin(sweep) * 0.9, dirZ = side * Math.cos(sweep) * 0.9;
      const droop = -0.28 - 0.25 * t;
      const bx = t, by = a.y, bz = 0;
      const half = 0.030;
      const tipX = bx + dirX * len, tipY = by + droop * len, tipZ = dirZ * len;
      // facet normal (up-facing)
      const e1 = [tipX - bx, tipY - by, tipZ - bz], e2 = [2 * half, 0, 0];
      let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const v0 = pushV(bx - half, by, bz, nx, ny, nz, 0.2, t);
      const v1 = pushV(bx + half, by, bz, nx, ny, nz, 0.8, t);
      const v2 = pushV(tipX, tipY, tipZ, nx, ny, nz, 0.5, Math.min(1, t + 0.08));
      if (side > 0) tri(v0, v2, v1); else tri(v0, v1, v2);   // wind so the front face is the lit top side
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(IDX);
  return g;
});


/**
 * Canonicalise a caller-built BufferGeometry. Identical (type, parameters)
 * collapse onto ONE kit-owned geometry, so builders that write
 * `new THREE.SphereGeometry(0.18, 12, 8)` inline no longer mint a fresh GPU
 * buffer (and a fresh batch key) per call.
 */
const canonGeoCache = new Map();
function canonGeo(g) {
  if (!g || !g.isBufferGeometry) return null;
  if (g.userData.shared) return g;
  const p = g.parameters;
  if (!p) { g.userData.shared = true; ownedGeos.push(g); return g; }
  const key = g.type + ':' + JSON.stringify(p);
  const hit = canonGeoCache.get(key);
  if (hit) { if (hit !== g) g.dispose(); return hit; }
  g.userData.shared = true;
  canonGeoCache.set(key, g);
  ownedGeos.push(g);
  return g;
}

const _batchInvGroup = new THREE.Matrix4();
const _batchLocalMat = new THREE.Matrix4();

function isExcludedFromBatch(obj, stopAt) {
  for (let p = obj; p && p !== stopAt; p = p.parent) {
    const ud = p.userData;
    if (ud && (ud.noBatch || ud.noBake || ud.animated || ud.isAnimated || ud.dynamic)) return true;
    if (p.visible === false) return true;
  }
  return false;
}

function mergeNormalizedGeometries(entries) {
  const prepared = [];
  let totalVertices = 0, totalIndices = 0;

  for (let i = 0; i < entries.length; i++) {
    const { geometry, matrix } = entries[i];
    let g = geometry.clone();
    g.applyMatrix4(matrix);
    if (!g.attributes.normal) {
      // Keep face normals on unshaded input, as in the unindexed path.
      if (g.index) g = g.toNonIndexed();
      g.computeVertexNormals();
    }
    const pos = g.attributes.position;
    if (!pos || pos.count === 0) {
      g.dispose();
      continue;
    }
    prepared.push(g);
    totalVertices += pos.count;
    totalIndices += g.index?.count ?? pos.count;
  }

  if (!prepared.length || totalVertices === 0) return null;

  // Determine consistent attribute set across all geometries in this bucket.
  const commonZeroFill = new Set(['uv', 'uv1', 'uv2', 'color']);
  const attrMeta = new Map();

  for (let i = 0; i < prepared.length; i++) {
    const attrs = prepared[i].attributes;
    for (const name of Object.keys(attrs)) {
      if (!attrMeta.has(name)) {
        attrMeta.set(name, {
          itemSize: attrs[name].itemSize,
          normalized: !!attrs[name].normalized,
          presentCount: 1
        });
      } else {
        const meta = attrMeta.get(name);
        if (meta.itemSize === attrs[name].itemSize) {
          meta.presentCount++;
        }
      }
    }
  }

  const finalAttrs = [];
  for (const [name, meta] of attrMeta.entries()) {
    if (meta.presentCount === prepared.length || commonZeroFill.has(name)) {
      finalAttrs.push({ name, itemSize: meta.itemSize, normalized: meta.normalized });
    }
  }

  const merged = new THREE.BufferGeometry();
  // Retain shared vertices and UV seams when batching. For instance a box
  // still transforms 24 vertices, and a chamfered one avoids expanding to 132.
  if (prepared.some(g => g.index)) {
    const indices = totalVertices >= 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
    let start = 0, offset = 0;
    for (const g of prepared) {
      const count = g.index?.count ?? g.attributes.position.count;
      for (let j=0;j<count;j++) indices[offset++] = start + (g.index ? g.index.getX(j) : j);
      start += g.attributes.position.count;
    }
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
  }

  for (const { name, itemSize, normalized } of finalAttrs) {
    const outArray = new Float32Array(totalVertices * itemSize);
    let offset = 0;

    for (let i = 0; i < prepared.length; i++) {
      const g = prepared[i];
      const vCount = g.attributes.position.count;
      const attr = g.attributes[name];
      const span = vCount * itemSize;

      if (attr && attr.itemSize === itemSize) {
        const src = attr.array;
        if (src.length === span) {
          outArray.set(src, offset);
        } else {
          for (let v = 0; v < vCount; v++) {
            for (let k = 0; k < itemSize; k++) {
              outArray[offset + v * itemSize + k] = attr.getComponent(v, k);
            }
          }
        }
      }
      offset += span;
    }

    merged.setAttribute(name, new THREE.BufferAttribute(outArray, itemSize, normalized));
  }

  for (let i = 0; i < prepared.length; i++) {
    prepared[i].dispose();
  }

  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Traverse a THREE.Group, collect static child THREE.Mesh objects (ignoring
 * animated/tagged meshes or objects with `userData.noBatch = true`), group them
 * by `material` + `castShadow` + `receiveShadow`, merge their transformed
 * BufferGeometries, and replace individual child meshes with one merged mesh
 * per material group.
 */
export function batchStaticGroup(group) {
  if (!group || !group.isObject3D) return group;

  group.updateMatrixWorld(true);
  _batchInvGroup.copy(group.matrixWorld).invert();

  const buckets = new Map();

  group.traverse((obj) => {
    if (obj === group || !obj.isMesh) return;
    // The normalized merge only retains position, normal and UV.
    if (obj.isInstancedMesh || obj.isSkinnedMesh || obj.material?.vertexColors) return;
    if (!obj.geometry || !obj.material || Array.isArray(obj.material) || obj.material.userData.mirrorSurface) return;
    if (obj.morphTargetInfluences || (Array.isArray(obj.animations) && obj.animations.length > 0)) return;
    if (isExcludedFromBatch(obj, group)) return;

    const cast = !!obj.castShadow;
    const recv = !!obj.receiveShadow;
    const key = `${idOf(obj.material)}|${cast ? 1 : 0}|${recv ? 1 : 0}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: obj.material,
        castShadow: cast,
        receiveShadow: recv,
        items: []
      };
      buckets.set(key, bucket);
    }

    const localMat = new THREE.Matrix4().multiplyMatrices(_batchInvGroup, obj.matrixWorld);
    bucket.items.push({ mesh: obj, geometry: obj.geometry, matrix: localMat });
  });

  const removedParents = new Set();

  for (const bucket of buckets.values()) {
    if (bucket.items.length < 2) continue;

    const mergedGeo = mergeNormalizedGeometries(bucket.items);
    if (!mergedGeo) continue;

    const mergedMesh = new THREE.Mesh(mergedGeo, bucket.material);
    mergedMesh.castShadow = bucket.castShadow;
    mergedMesh.receiveShadow = bucket.receiveShadow;
    mergedMesh.userData.batched = true;

    for (let i = 0; i < bucket.items.length; i++) {
      const m = bucket.items[i].mesh;
      if (m.parent) {
        if (m.parent !== group) removedParents.add(m.parent);
        m.parent.remove(m);
      }
    }

    group.add(mergedMesh);
  }

  // Prune any intermediate groups that became completely empty after merging.
  for (const p of removedParents) {
    let cur = p;
    while (cur && cur !== group && cur.children.length === 0 && !cur.isLight && !cur.isCamera) {
      const parent = cur.parent;
      if (parent) parent.remove(cur);
      cur = parent;
    }
  }

  return group;
}

// =============================================================================
// SECTION 3 — MATERIALS
// =============================================================================
const matCache = new Map();
const ownedMats = [];
const PALETTE = new Map();

export function definePalette(entries, { override = false } = {}) {
  for (const [name, spec] of Object.entries(entries)) {
    const prev = PALETTE.get(name);
    if (!override && prev && JSON.stringify(prev) !== JSON.stringify(spec)) {
      warn(`palette "${name}" redefined with different values — later definition wins`);
    }
    matCache.delete('p:' + name);   // never keep a material built from a superseded entry
    PALETTE.set(name, spec);
  }
}

/** Named material instances — resolveMat returns these before palette lookup. */
const NAMED_MATERIALS = new Map();
export function defineMaterial(name, material) {
  material.userData.shared = true;
  NAMED_MATERIALS.set(name, material);
  return material;
}

function ownMat(m) {
  m.userData.shared = true;
  ownedMats.push(m);
  return m;
}

/**
 * Resolve a prefab `m` field:
 *   'asphalt'                 -> palette entry
 *   0x313946                  -> plain cached colour
 *   { hex, texType, ...opts } -> cached makeMat
 *   THREE.Material            -> passthrough
 */
export function resolveMat(spec, fallback = 0x94a3b8) {
  if (spec && spec.isMaterial) return spec;
  if (typeof spec === 'string') {
    const named = NAMED_MATERIALS.get(spec);
    if (named) return named;
    const ck = 'p:' + spec;
    if (matCache.has(ck)) return matCache.get(ck);
    const entry = PALETTE.get(spec);
    if (!entry) { warn(`unknown palette material "${spec}"`); return resolveMat(fallback); }
    const m = ownMat(makeMat(colorToHex(entry.hex ?? entry.color, fallback), entry.opts || entry));
    matCache.set(ck, m);
    return m;
  }
  const hex = colorToHex(spec?.hex ?? spec, fallback);
  const opts = (spec && typeof spec === 'object' && !Array.isArray(spec)) ? spec : {};
  const key = 'm:' + hex + ':' + JSON.stringify(opts);
  if (matCache.has(key)) return matCache.get(key);
  const m = ownMat(makeMat(hex, opts));
  matCache.set(key, m);
  return m;
}


// Minimal built-in palette so the kit works before worldObjects loads.
definePalette({
  asphalt:   { hex: 0x313946, texType: 'asphalt', repeatX: 2, repeatY: 24, roughness: 0.86, bumpScale: 0.015 },
  concrete:  { hex: 0xcbd5e1, texType: 'concrete', repeatX: 12, repeatY: 12, roughness: 0.85 },
  sidewalk:  { hex: 0xcbd5e1, texType: 'sidewalk', repeatX: 8, repeatY: 8, roughness: 0.85 },
  plaza:     { hex: 0x94a3b8, texType: 'concrete', repeatX: 14, repeatY: 14, roughness: 0.82 },
  cobble:    { hex: 0xa8a29e, texType: 'cobblestone', repeatX: 6, repeatY: 6, roughness: 0.78 },
  marble:    { hex: 0xf8fafc, texType: 'marble', repeatX: 5, repeatY: 5, roughness: 0.18, clearcoat: 0.85, flatShading: false },
  granite:   { hex: 0x1e293b, texType: 'granite', repeatX: 3, repeatY: 1, roughness: 0.25, flatShading: false },
  steel:     { hex: 0xe2e8f0, texType: 'brushedsteel', metalness: 0.92, roughness: 0.18, flatShading: false },
  chrome:    { hex: 0xf8fafc, texType: 'brushedsteel', metalness: 0.94, roughness: 0.15, flatShading: false },
  dark:      { hex: 0x0f172a, roughness: 0.45, metalness: 0.35 },
  carbon:    { hex: 0x1c1917, roughness: 0.6 },
  wood:      { hex: 0x78350f, texType: 'wood', repeatX: 2, repeatY: 2 },
  woodLight: { hex: 0xb45309, texType: 'wood', repeatX: 2, repeatY: 2 },
  brick:     { hex: 0xb45309, texType: 'brick', repeatX: 4, repeatY: 2, bumpScale: 0.02 },
  siding:    { hex: 0xe2e8f0, texType: 'siding', repeatX: 3, repeatY: 2 },
  fabric:    { hex: 0x334155, texType: 'fabric', roughness: 0.92 },
  gold:      { hex: 0xfbbf24, metalness: 0.94, roughness: 0.15, flatShading: false },
  red:       { hex: 0xdc2626, roughness: 0.5 },
  white:     { hex: 0xf8fafc, roughness: 0.55 },
  glass:     { hex: 0x38bdf8, metalness: 0.85, roughness: 0.08, transparent: true, opacity: 0.26, flatShading: false },
  foliage:   { hex: 0x16a34a, roughness: 0.88 },
  bark:      { hex: 0x78350f, roughness: 0.92 },
  rock:      { hex: 0x5a554d, roughness: 1, flatShading: true },
  redrock:   { hex: 0x9a3412, texType: 'redrock', repeatX: 3, repeatY: 2, roughness: 0.92 },
  sand:      { hex: 0xe8d3a2, texType: 'sand', repeatX: 6, repeatY: 6, roughness: 0.96, bumpScale: 0.05 }
});

// --- Tiled ground materials --------------------------------------------------
const GROUND_TEXTURES = {
  grass:    loadTexture('assets/textures/grass.png',    { repeatX: 1, repeatY: 1 }),
  dirt:     loadTexture('assets/textures/dirt.png',     { repeatX: 1, repeatY: 1 }),
  rock:     loadTexture('assets/textures/rock.png',     { repeatX: 1, repeatY: 1 }),
  sand:     loadTexture('assets/textures/sand.png',     { repeatX: 1, repeatY: 1 }),
  concrete: loadTexture('assets/textures/concrete.png', { repeatX: 1, repeatY: 1 })
};
for (const tex of Object.values(GROUND_TEXTURES)) {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
}
export function groundTexture(kind) { return GROUND_TEXTURES[kind] || GROUND_TEXTURES.concrete; }

const groundMatCache = new Map();
export function groundMat(kind, { color = 0xffffff, repeatX = 1, repeatY = 1, roughness = 0.95, metalness = 0, bumpScale = 0.05 } = {}) {
  const key = `${kind}|${color}|${repeatX}|${repeatY}|${roughness}|${metalness}|${bumpScale}`;
  if (groundMatCache.has(key)) return groundMatCache.get(key);
  const base = groundTexture(kind);
  const tex = base.clone();
  tex.needsUpdate = true;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  const m = new THREE.MeshStandardMaterial({ color, map: tex, roughness, metalness, bumpScale });
  m.userData.authoredPBR = true;
  applyWetnessShader(m, kind);
  syncBrightnessBump(m);
  m.userData.shared = true;
  groundMatCache.set(key, m);

  // Subscribe to progressive upgrades of the base texture
  // NOTE: base.clone() shares base's THREE.Source, so `tex.image = img` here only repoints the
  // shared source. The clones are what actually get rendered, and WebGL storage is only freed
  // once EVERY texture sharing that source has been disposed -- so each clone must dispose too.
  onTextureUpgrade(base, (img, realloc) => {
    tex.image = img;
    tex.flipY = base.flipY; // clone kept its old flipY; keep it in sync (ImageBitmap => false)
    if (realloc) tex.dispose();
    tex.needsUpdate = true;
  });

  return m;
}

// --- Neon signs (cached by text + colours, kit-owned) ------------------------
const signCache = new Map();
export function signMaterials(text, bgHex, textHex) {
  const key = `${text}|${bgHex}|${textHex}`;
  if (signCache.has(key)) return signCache.get(key);
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = textHex;
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let fontSize = 42;
  for (;;) {
    ctx.font = `bold ${fontSize}px Oswald, sans-serif`;
    if (ctx.measureText(text).width <= 476 || fontSize <= 14) break;
    fontSize -= 2;
  }
  ctx.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const faceMat = new THREE.MeshStandardMaterial({
    map: tex, emissive: new THREE.Color(textHex), emissiveMap: tex,
    emissiveIntensity: 0.75, roughness: 0.25, metalness: 0.4
  });
  const sideMat = makeMat(colorToHex(bgHex, 0x0f172a), { roughness: 0.4, metalness: 0.5 });
  faceMat.userData.shared = true;
  sideMat.userData.shared = true;
  const entry = { faceMat, sideMat, tex };
  signCache.set(key, entry);
  return entry;
}

/** Six-material array for a sign box: sides, then +Z / -Z faces. */
export function signBoxMaterials(text, bgHex, textHex) {
  const { faceMat, sideMat } = signMaterials(text, bgHex, textHex);
  return [sideMat, sideMat, sideMat, sideMat, faceMat, faceMat];
}

// =============================================================================
// SECTION 4 — MESH PRIMITIVES
// =============================================================================
/**
 * makeBox(parent, w, h, d, x, y, z, material, opts)
 * opts: { cast, castShadow, recv, receiveShadow, rx, ry, rz, order, name,
 *         box: ['tag', climbable] | [x0,x1,y0,y1,z0,z1,'tag',climbable] }
 * Colliders are ALWAYS explicit; nothing is derived from the geometry.
 */
export function makeBox(parent, w, h, d, x, y, z, material, o = {}) {
  const m = new THREE.Mesh(UNIT_BOX, material);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  if (o.rx) m.rotation.x = o.rx;
  if (o.ry) m.rotation.y = o.ry;
  if (o.rz) m.rotation.z = o.rz;
  if (o.r) m.rotation.set(o.r[0] || 0, o.r[1] || 0, o.r[2] || 0);
  m.castShadow = o.castShadow !== undefined ? !!o.castShadow : !!o.cast;
  m.receiveShadow = o.receiveShadow !== undefined ? !!o.receiveShadow : !!o.recv;
  if (o.order !== undefined) m.renderOrder = o.order;
  if (o.name) m.userData.studioName = o.name;
  parent.add(m);
  registerMirrorSurface(m);
  if (o.box) {
    const b = o.box;
    if (b.length === 2) {
      addSolidBox(x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - d / 2, z + d / 2, b[0], b[1]);
    } else {
      addSolidBox(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]);
    }
  }
  return m;
}

/**
 * Generic shared-geometry mesh with the same explicit-collider contract.
 *   makeMesh(parent, 'sphere' | BufferGeometry, material, { p, s, r, cast, castShadow, recv, receiveShadow, box })
 *   makeMesh(parent, 'sphere' | BufferGeometry, material, x, y, z, { s, r, cast, castShadow, recv, receiveShadow })
 * A BufferGeometry argument is canonicalised (see canonGeo) so repeated
 * identical shapes share one buffer.
 */
export function makeMesh(parent, geoSpec, material, a, b, c, d) {
  let o, pos = null;
  if (typeof a === 'number') { pos = [a, b || 0, c || 0]; o = d || {}; } else { o = a || {}; }
  let g;
  if (typeof geoSpec === 'string') g = geo(geoSpec);
  else g = canonGeo(geoSpec) || (warn('makeMesh: bad geometry — falling back to box'), UNIT_BOX);
  const m = new THREE.Mesh(g, material);
  const p = pos || o.p || [0, 0, 0], s = o.s || [1, 1, 1], r = o.r || [0, 0, 0];
  m.position.set(p[0], p[1], p[2]);
  m.scale.set(s[0], s[1], s[2]);
  m.rotation.set(r[0], r[1], r[2]);
  m.castShadow = o.castShadow !== undefined ? !!o.castShadow : !!o.cast;
  m.receiveShadow = o.receiveShadow !== undefined ? !!o.receiveShadow : !!o.recv;
  if (o.order !== undefined) m.renderOrder = o.order;
  if (o.name) m.userData.studioName = o.name;
  parent.add(m);
  registerMirrorSurface(m);
  if (o.box) {
    const b = o.box;
    if (b.length === 2) {
      addSolidBox(p[0] - s[0] / 2, p[0] + s[0] / 2,
                  p[1] - s[1] / 2, p[1] + s[1] / 2,
                  p[2] - s[2] / 2, p[2] + s[2] / 2, b[0], b[1]);
    } else {
      addSolidBox(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]);
    }
  }
  return m;
}

/** Compound builder. parts: [w,h,d, dx,dy,dz, material, opts?]. */
export function buildCompound(parent, bx, bz, parts, by = 0) {
  const out = [];
  for (const p of parts) {
    out.push(makeBox(parent, p[0], p[1], p[2], bx + p[3], by + p[4], bz + p[5], p[6], p[7] || {}));
  }
  return out;
}

// Reusable scratch math objects to eliminate per-instance allocations.
const _scratchPos = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _scratchScale = new THREE.Vector3();
const _scratchEuler = new THREE.Euler();
const _scratchMat4 = new THREE.Matrix4();

export function xform(list, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  _scratchPos.set(x, y, z);
  _scratchEuler.set(rx, ry, rz);
  _scratchQuat.setFromEuler(_scratchEuler);
  _scratchScale.set(sx, sy, sz);
  _scratchMat4.compose(_scratchPos, _scratchQuat, _scratchScale);
  list.push(_scratchMat4.clone());
}

export function flushInstances(parent, geometry, material, transforms, opts = {}) {
  if (!transforms || !transforms.length) return null;
  const isFlat = typeof transforms[0] === 'number';
  const count = isFlat ? (transforms.length >> 4) : transforms.length;
  if (!count) return null;

  const im = new THREE.InstancedMesh(geometry, material, count);
  if (isFlat) {
    im.instanceMatrix.array.set(transforms);
  } else {
    for (let i = 0; i < count; i++) im.setMatrixAt(i, transforms[i]);
  }
  im.instanceMatrix.needsUpdate = true;
  geometry.prepareBatch?.(im);
  if (geometry.distant) im.nearGeometry = geometry;
  im.castShadow = opts.castShadow !== undefined ? !!opts.castShadow : !!opts.cast;
  im.receiveShadow = opts.receiveShadow !== undefined ? !!opts.receiveShadow : !!opts.recv;
  if (opts.name) im.userData.studioName = opts.name;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!opts.batchBounds && im.computeBoundingSphere) {
    im.computeBoundingSphere();
    // A facade's overall radius is a poor estimate of individual trim size.
    // Record the largest member while the source transforms are still hot.
    if (geometry === UNIT_BOX && !material.transparent && !material.displacementMap) {
      im.computeBoundingBox();
      const e = im.instanceMatrix.array;
      let maxSq = 0;
      for (let i=0; i<e.length; i+=16) {
        let sizeSq = 0;
        for (let j=i; j<i+12; j+=4) sizeSq += e[j]**2 + e[j+1]**2 + e[j+2]**2;
        maxSq = Math.max(maxSq, sizeSq);
      }
      im._trimRadiusSq = maxSq * .25;
      im._trimVersion = im.instanceMatrix.version;
    }
  }
  parent.add(im);
  registerMirrorSurface(im);
  return im;
}

/** Squared planar distance — hot-loop threshold checks (no sqrt). */
export function dist2(ax, az, bx, bz) { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }

// =============================================================================
// SECTION 5 — CHUNKED INSTANCE BATCHING
// =============================================================================
const _batchBox = new THREE.Box3();
const _instanceSphere = new THREE.Sphere();
const _instanceMatrix = new THREE.Matrix4();
const batches = new Map();
const chunkGroups = new Map();
let objIds = new WeakMap();
let nextObjId = 1;

function idOf(o) {
  let id = objIds.get(o);
  if (id === undefined) { id = nextObjId++; objIds.set(o, id); }
  return id;
}

// These groups contain only static batches with world-space instance transforms.
function updateBatchMatrices(force) {
  const cache = this._batchCache;
  this.updateMatrix();
  if (this.parent && cache.count === this.children.length &&
      cache.parent.equals(this.parent.matrixWorld) && cache.local.equals(this.matrix)) {
    this.matrixWorldNeedsUpdate = false;
    return;
  }
  THREE.Group.prototype.updateMatrixWorld.call(this, true);
  cache.count = this.parent ? this.children.length : -1;
  if (this.parent) cache.parent.copy(this.parent.matrixWorld);
  cache.local.copy(this.matrix);
}

function chunkGroup(cx, cz, tier) {
  const key = `${cx}|${cz}|${tier}`;
  let g = chunkGroups.get(key);
  if (g) return g;
  g = new THREE.Group();
  g.userData.studioName = `chunk ${cx},${cz}${tier === 'base' ? '' : ' [' + tier + ']'}`;
  g.userData.studioSelectable = false;
  g.userData.worldBuilt = true;
  g._batchCache = { count: -1, parent: new THREE.Matrix4(), local: new THREE.Matrix4(), bounds: new THREE.Box3() };
  g.updateMatrixWorld = updateBatchMatrices;
  chunkGroups.set(key, g);
  return g;
}

/** Append an already-composed world matrix to its (geometry, material, chunk) batch. */
function pushBatch(geometry, material, matrix, x, z, o = {}) {
  const cast = o.castShadow !== undefined ? !!o.castShadow : !!o.cast;
  const recv = o.receiveShadow !== undefined ? !!o.receiveShadow : !!o.recv;
  const tier = o.tier || 'base';
  // Detail cells should retire with their own block, not an entire district.
  const cell = tier === 'detail' ? 48 : geometry.distant ? 64 : KIT.chunkSize;
  const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
  const key = `${idOf(geometry)}|${idOf(material)}|${cast ? 1 : 0}${recv ? 1 : 0}|${tier}|${cx}|${cz}`;
  let b = batches.get(key);
  if (!b) {
    b = {
      geometry, material, cast, recv, tier, cx, cz,
      elements: [],
      count: 0,
      minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity
    };
    batches.set(key, b);
  }
  const e = matrix.elements;
  b.elements.push(
    e[0], e[1], e[2], e[3],
    e[4], e[5], e[6], e[7],
    e[8], e[9], e[10], e[11],
    e[12], e[13], e[14], e[15]
  );
  // Keep ownership parallel to transforms. An explosion can retire one
  // building without splitting the shared city batches or shifting glass IDs.
  if (o.structure) (b.owners ??= [])[b.count] = o.structure;
  b.count++;
  if (x < b.minX) b.minX = x;
  if (x > b.maxX) b.maxX = x;
  if (z < b.minZ) b.minZ = z;
  if (z > b.maxZ) b.maxZ = z;
}

/** Queue one static instance into the world batch. */
export function inst(geometry, material, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0, o = {}) {
  _scratchPos.set(x, y, z);
  _scratchEuler.set(rx, ry, rz);
  _scratchQuat.setFromEuler(_scratchEuler);
  _scratchScale.set(sx, sy, sz);
  _scratchMat4.compose(_scratchPos, _scratchQuat, _scratchScale);
  pushBatch(geometry, material, _scratchMat4, x, z, o);
}

/** Same, but from an already-composed world matrix (no Euler round-trip). */
export function instMatrix(geometry, material, matrix, o = {}) {
  pushBatch(geometry, material, matrix, matrix.elements[12], matrix.elements[14], o);
}

/**
 * Box batcher for builders: add() boxes sharing one material, flush() once.
 * Uses the kit's single UNIT_BOX, so it never allocates geometry.
 */
export function makeBoxBatcher(material) {
  const elements = [];
  return {
    add(x, y, z, w, h, d, ry = 0, rx = 0, rz = 0) {
      _scratchPos.set(x, y, z);
      _scratchEuler.set(rx, ry, rz);
      _scratchQuat.setFromEuler(_scratchEuler);
      _scratchScale.set(w, h, d);
      _scratchMat4.compose(_scratchPos, _scratchQuat, _scratchScale);
      const e = _scratchMat4.elements;
      elements.push(
        e[0], e[1], e[2], e[3],
        e[4], e[5], e[6], e[7],
        e[8], e[9], e[10], e[11],
        e[12], e[13], e[14], e[15]
      );
    },
    get count() { return elements.length >> 4; },
    flush(parent, o = {}) {
      const im = flushInstances(parent, UNIT_BOX, material, elements, o);
      elements.length = 0;
      return im;
    }
  };
}

const _bakeM = new THREE.Matrix4(), _bakeI = new THREE.Matrix4();
/**
 * Fold a finished, STATIC builder subtree into the chunked world batches.
 * Every plain Mesh (and every InstancedMesh instance) becomes one instance in
 * a (geometry, material, chunk) batch; lights are dropped (a scene-wide light
 * budget matters more than a decorative point light). The root group is kept
 * (empty) so placement records and Studio selection still resolve.
 * Never bake anything animated, skinned, or with per-object runtime handles.
 */
export function bakeStatic(root, { stripLights = true } = {}) {
  const out = { meshes: 0, instances: 0, lights: 0 };
  if (!root) return out;
  root.updateMatrixWorld(true);
  const doomed = [];
  root.traverse((o) => {
    if (o.isLight) { if (stripLights) { doomed.push(o); out.lights++; } return; }
    if (!o.isMesh || o.isSkinnedMesh || o.userData.noBake || Array.isArray(o.material)) return;
    for (let p = o; p; p = p.parent) if (p.visible === false) { doomed.push(o); return; }
    const opt = { cast: o.castShadow, recv: o.receiveShadow };
    if (o.isInstancedMesh) {
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, _bakeI);
        _bakeM.multiplyMatrices(o.matrixWorld, _bakeI);
        pushBatch(o.geometry, o.material, _bakeM, _bakeM.elements[12], _bakeM.elements[14], opt);
        out.instances++;
      }
    } else {
      const e = o.matrixWorld.elements;
      pushBatch(o.geometry, o.material, o.matrixWorld, e[12], e[14], opt);
      out.instances++;
    }
    out.meshes++;
    doomed.push(o);
  });
  for (const o of doomed) if (o.parent) { unregisterMirrorSurface(o); o.parent.remove(o); }
  return out;
}

/**
 * Builder scope. Japan/Tokyo helpers do `k.parent.add(group)` with
 * BUILDER-LOCAL coordinates. Handing them the real world root parked every
 * sign, billboard and vending machine near world origin. This proxy sends the
 * FIRST add (the builder's own root group) to the real parent and every later
 * add into that root, so helper groups inherit the builder's transform.
 */
function scopeCtx(ctx) {
  const real = ctx.parent;
  const scope = { root: null, ctx: null };
  const proxy = {
    add(o) { if (!scope.root) { scope.root = o; real.add(o); } else scope.root.add(o); return proxy; }
  };
  scope.ctx = Object.assign(Object.create(ctx), { parent: proxy });
  return scope;
}

/** Materialise every queued batch. Call once at the end of the static pass. */
export function flushWorld(parent = worldRoot) {
  const batches = flushBatches(parent);
  let step;
  do { step = batches.next(); } while (!step.done);
  return step.value;
}

export async function flushWorldAsync(parent = worldRoot) {
  const slice = makeSlicer(7);
  const batches = flushBatches(parent);
  for (;;) {
    const step = batches.next();
    if (step.done) return step.value;
    await slice();
  }
}

// Mixed static batches can contain a tower and hundreds of its tiny trim
// pieces. Sort once, before publishing instance IDs, for prefix-only draws.
function orderBoxes(batch) {
  const { elements, count } = batch;
  const sizes = new Float32Array(count);
  const order = new Uint32Array(count);
  for (let i=0; i<count; i++) {
    const k = i*16;
    let diagonalSq = 0;
    for (let j=k; j<k+12; j+=4) {
      diagonalSq += elements[j]**2 + elements[j+1]**2 + elements[j+2]**2;
    }
    sizes[i] = diagonalSq * .25;
    order[i] = i;
  }
  order.sort((a,b) => sizes[b]-sizes[a]);
  if (sizes[order[0]] === sizes[order[count-1]]) return null;
  const sorted = new Float32Array(elements.length);
  for (let i=0; i<count; i++) {
    const offset = order[i]*16;
    for (let j=0; j<16; j++) sorted[i*16+j] = elements[offset+j];
  }
  if (batch.owners) batch.owners = Array.from(order, i => batch.owners[i]);
  batch.elements = sorted;
  return sizes.sort().reverse();
}

function* flushBatches(parent) {
  let meshes = 0, instances = 0;
  const tiered = new Map();
  const trees = parent._treeBatches ?? new TreeBatches();

  for (const b of batches.values()) {
    yield;
    if (!b.count) continue;
    // Only tree stands can substitute a combined distant draw. Keep hedges
    // and rocks that also have a .distant geometry in independent chunks.
    const tree = b.geometry.farTree && b.tier === 'base';
    const g = chunkGroup(tree ? 'forest'+b.cx : b.geometry.distant ? 'tree'+b.cx : b.cx, b.cz, b.tier);
    if (!g.parent) parent.add(g);
    const sizes = THREE.WebGPURenderer && b.geometry === UNIT_BOX && b.count >= 8 &&
      !b.material.transparent && !b.material.displacementMap && orderBoxes(b);
    const im = flushInstances(g, b.geometry, b.material, b.elements, { cast: b.cast, recv: b.recv, batchBounds: true });
    if (im) {
      if (b.owners) {
        im.structureOwners = b.owners;
        for (const owner of b.owners) {
          if (owner && owner.damageMeshes.at(-1) !== im) owner.damageMeshes.push(im);
        }
      }
      if (sizes) {
        im._boxSizes = sizes;
        im._boxVersion = im.instanceMatrix.version;
      }
      meshes++; instances += b.count;
      if (im.geometry.boundingSphere) {
        // Tight bounds and largest member radius, independent of instance order.
        const box = new THREE.Box3();
        let radius = 0;
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, _instanceMatrix);
          _instanceSphere.copy(im.geometry.boundingSphere).applyMatrix4(_instanceMatrix);
          if (im.geometry === UNIT_BOX) {
            // A long wall's bounding sphere extends far behind the camera.
            if (!UNIT_BOX.boundingBox) UNIT_BOX.computeBoundingBox();
            box.union(_batchBox.copy(UNIT_BOX.boundingBox).applyMatrix4(_instanceMatrix));
          } else box.union(_instanceSphere.getBoundingBox(_batchBox));
          radius = Math.max(radius, _instanceSphere.radius);
        }
        im.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
        im._batchBox = box;
        im._memberRadius = radius;
        g._batchCache.bounds.union(box);
        if (tree) trees.register(g, im);
      } else g._batchCache.uncullable = true;
    }

    if (b.tier !== 'base') {
      const key = `${b.cx}|${b.cz}|${b.tier}`;
      let t = tiered.get(key);
      if (!t) {
        t = { cx: b.cx, cz: b.cz, tier: b.tier, group: g,
              minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        tiered.set(key, t);
      }
      t.minX = Math.min(t.minX, b.minX); t.maxX = Math.max(t.maxX, b.maxX);
      t.minZ = Math.min(t.minZ, b.minZ); t.maxZ = Math.max(t.maxZ, b.maxZ);
    }
  }

  // ONE cell per (chunk, tier) — never one per material, or they fight over
  // the same group's visibility.
  for (const t of tiered.values()) {
    registerStreamCell({
      id: `chunk:${t.cx},${t.cz}:${t.tier}`,
      x: (t.minX + t.maxX) / 2, z: (t.minZ + t.maxZ) / 2, y: 0,
      r: Math.max(48, Math.hypot(t.maxX - t.minX, t.maxZ - t.minZ) / 2 + 32),
      mode: 'lod', group: t.group, boxes: [], tier: t.tier
    });
  }

  trees.install(parent);
  batches.clear();
  return { meshes, instances };
}

// =============================================================================
// SECTION 6 — 2D SPATIAL HASH GRID FOR WORLDBOXES COLLISIONS
// =============================================================================
export const CELL_SIZE = 32;
const index = new Map();
const indexedBoxes = new Set();
const boxCells = new WeakMap();

const BROADPHASE_CELL_SIZE = 8;
const BROADPHASE_XZ_STRIDE = 65536;
const BROADPHASE_XZ_BIAS = 32768;
const broadphase = new Map();
let broadphaseCells = new WeakMap();
const querySolidBoxesScratch = [];

function broadphaseCellKey(cx, cz) {
  return (cx + BROADPHASE_XZ_BIAS) * BROADPHASE_XZ_STRIDE + (cz + BROADPHASE_XZ_BIAS);
}

function broadphaseCellRange(minX, maxX, minZ, maxZ) {
  return {
    cx0: Math.floor(minX / BROADPHASE_CELL_SIZE),
    cx1: Math.floor(maxX / BROADPHASE_CELL_SIZE),
    cz0: Math.floor(minZ / BROADPHASE_CELL_SIZE),
    cz1: Math.floor(maxZ / BROADPHASE_CELL_SIZE)
  };
}

function indexBoxBroadphase(box) {
  if (!box || broadphaseCells.has(box)) return box;
  const { cx0, cx1, cz0, cz1 } = broadphaseCellRange(box.minX, box.maxX, box.minZ, box.maxZ);
  const keys = [];
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const key = broadphaseCellKey(cx, cz);
      let arr = broadphase.get(key);
      if (!arr) { arr = []; broadphase.set(key, arr); }
      arr.push(box);
      keys.push(key);
    }
  }
  broadphaseCells.set(box, keys);
  return box;
}

function unindexBoxBroadphase(box) {
  const keys = broadphaseCells.get(box);
  if (keys) {
    for (let i = 0; i < keys.length; i++) {
      const arr = broadphase.get(keys[i]);
      if (!arr) continue;
      const idx = arr.indexOf(box);
      if (idx !== -1) arr.splice(idx, 1);
      if (!arr.length) broadphase.delete(keys[i]);
    }
    broadphaseCells.delete(box);
  }
}

/** Deduplicated broadphase candidates overlapping an XZ AABB. Reused scratch array. */
export function querySolidBoxes(minX, maxX, minZ, maxZ, out = querySolidBoxesScratch) {
  out.length = 0;
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
    return out;
  }
  if (minX > maxX) { const t = minX; minX = maxX; maxX = t; }
  if (minZ > maxZ) { const t = minZ; minZ = maxZ; maxZ = t; }

  const { cx0, cx1, cz0, cz1 } = broadphaseCellRange(minX, maxX, minZ, maxZ);
  let stamp = _querySolidBoxesStamp + 1;
  if (!stamp) {
    stamp = _querySolidBoxesStamp = 1;
  } else {
    _querySolidBoxesStamp = stamp;
  }

  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const arr = broadphase.get(broadphaseCellKey(cx, cz));
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const box = arr[i];
        if (box._broadphaseStamp !== stamp) {
          box._broadphaseStamp = stamp;
          out.push(box);
        }
      }
    }
  }
  return out;
}

let _querySolidBoxesStamp = 0;

function boxBroadphaseOverlaps(box, minX, maxX, minZ, maxZ) {
  return box.minX < maxX && box.maxX > minX && box.minZ < maxZ && box.maxZ > minZ;
}

function cellKey(cx, cz) { return `${cx},${cz}`; }

// Read-only bucket for the aligned Rapier grid. Never mutate the returned list.
const emptyCell = Object.freeze([]);
export function colliderCell(cx, cz) {
  return index.get(cellKey(cx, cz)) || emptyCell;
}

/** Register a solid box in worldBoxes and index it into the 2D spatial hash grid. */
export function addSolidBox(x0, x1, y0, y1, z0, z1, tag, climbable) {
  const box = addWorldBox(x0, x1, y0, y1, z0, z1, tag, climbable);
  if (box.dead) return box;
  indexBox(box);
  indexBoxBroadphase(box);
  return box;
}

/** Alias for addSolidBox. */
export function worldBox(x0, x1, y0, y1, z0, z1, tag, climbable) {
  return addSolidBox(x0, x1, y0, y1, z0, z1, tag, climbable);
}

/** Register an existing box in worldBoxes and all overlapping spatial grid cells. */
export function registerBox(box) {
  if (!box) return null;
  if (!indexedBoxes.has(box)) {
    if (worldBoxes.indexOf(box) === -1) worldBoxes.push(box);
    indexBox(box);
    indexBoxBroadphase(box);
  }
  return box;
}

export function indexBox(box) {
  if (!box || indexedBoxes.has(box)) return box;
  const cx0 = Math.floor(box.minX / CELL_SIZE), cx1 = Math.floor(box.maxX / CELL_SIZE);
  const cz0 = Math.floor(box.minZ / CELL_SIZE), cz1 = Math.floor(box.maxZ / CELL_SIZE);
  const keys = [];
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const k = cellKey(cx, cz);
      let arr = index.get(k);
      if (!arr) { arr = []; index.set(k, arr); }
      arr.push(box);
      keys.push(k);
    }
  }
  boxCells.set(box, keys);
  indexedBoxes.add(box);
  return box;
}

/** Index anything already in worldBoxes (legacy builders, entities). */
export function reindexAll() {
  index.clear();
  indexedBoxes.clear();
  broadphase.clear();
  broadphaseCells = new WeakMap();
  for (const b of worldBoxes) {
    indexBox(b);
    indexBoxBroadphase(b);
  }
  return indexedBoxes.size;
}

export function isIndexedBox(box) { return broadphaseCells.has(box); }

export function unindexBox(box) {
  const keys = boxCells.get(box);
  if (keys) {
    for (const k of keys) {
      const arr = index.get(k);
      if (!arr) continue;
      const i = arr.indexOf(box);
      if (i !== -1) arr.splice(i, 1);
      if (!arr.length) index.delete(k);
    }
    boxCells.delete(box);
  }
  unindexBoxBroadphase(box);
  indexedBoxes.delete(box);
}

/** Remove a solid from worldBoxes AND the index. Always use this, never splice. */
export function removeSolidBox(box) {
  if (!box) return;
  const i = worldBoxes.indexOf(box);
  if (i !== -1) worldBoxes.splice(i, 1);
  unindexBox(box);
}

export function removeSolidBoxes(boxes) {
  if (!boxes) return;
  if (boxes.length < 24) {
    for (const b of boxes) removeSolidBox(b);
  } else {
    // Compact once for large interiors rather than splicing for every wall.
    const retired = new Set(boxes);
    let n = 0;
    for (const b of worldBoxes) {
      if (retired.has(b)) unindexBox(b);
      else worldBoxes[n++] = b;
    }
    worldBoxes.length = n;
  }
  boxes.length = 0;
}

const _qout = [];
/**
 * Candidate solids overlapping the XZ box around (x,z) with radius r.
 * May contain duplicates for multi-cell boxes — harmless for overlap tests
 * and max-height queries, and cheaper than de-duplicating.
 *
 * RETURNS A REUSED SCRATCH ARRAY. Never hold it across another query.
 * THE CALLER STILL APPLIES ITS OWN EXACT TEST.
 */
export function queryBoxes(x, z, r) {
  _qout.length = 0;
  const cx0 = Math.floor((x - r) / CELL_SIZE), cx1 = Math.floor((x + r) / CELL_SIZE);
  const cz0 = Math.floor((z - r) / CELL_SIZE), cz1 = Math.floor((z + r) / CELL_SIZE);
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const arr = index.get(cellKey(cx, cz));
      if (arr) for (let i = 0; i < arr.length; i++) _qout.push(arr[i]);
    }
  }
  return _qout;
}

let _queryStamp = 0;
/**
 * Return unique worldBoxes in spatial hash grid cells within `radius` of (x, z).
 */
export function queryNearbyBoxes(x, z, radius = 32) {
  const out = [];
  const stamp = (++_queryStamp) || (_queryStamp = 1);
  const cx0 = Math.floor((x - radius) / CELL_SIZE);
  const cx1 = Math.floor((x + radius) / CELL_SIZE);
  const cz0 = Math.floor((z - radius) / CELL_SIZE);
  const cz1 = Math.floor((z + radius) / CELL_SIZE);

  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const arr = index.get(cellKey(cx, cz));
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (b._qStamp !== stamp) {
          b._qStamp = stamp;
          out.push(b);
        }
      }
    }
  }
  return out;
}

/** Reference overlap test — mirrors state.js semantics. */
export function collidesAt(x, z, y, h, r) {
  const y1 = y + h;
  const candidates = queryBoxes(x, z, r);
  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    if (b.minX < x + r && b.maxX > x - r &&
        b.minZ < z + r && b.maxZ > z - r &&
        b.minY < y1 && b.maxY > y) return true;
  }
  return false;
}

/** Reference support query — highest top at or below maxY under (x,z). */
export function supportFloorAt(x, z, maxY, r) {
  let best = 0;
  const candidates = queryBoxes(x, z, r);
  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    if (b.maxY > maxY) continue;
    if (b.minX < x + r && b.maxX > x - r && b.minZ < z + r && b.maxZ > z - r) {
      if (b.maxY > best) best = b.maxY;
    }
  }
  return best;
}

/** Publish the candidate query so state.js opts in without a static import. */
export function installColliderIndex() {
  hooks.queryWorldBoxes = queryBoxes;
  hooks.indexAddedSolid = indexBoxBroadphase;
  reindexAll();
  return indexedBoxes.size;
}

// =============================================================================
// SECTION 7 — RESERVED FOOTPRINTS & PLACEMENT VALIDATION
// =============================================================================
export function reserveFootprint(minX, maxX, minZ, maxZ, tag = 'reserved') {
  reservations.push({ minX, maxX, minZ, maxZ, tag });
}
export function clearReservations() { reservations.length = 0; }

/** True when a w×d footprint at (cx,cz) is clear of roads, props and the spawn. */
export function footprintClear(cx, cz, w, d, pad = 2.5) {
  const x0 = cx - w / 2 - pad, x1 = cx + w / 2 + pad;
  const z0 = cz - d / 2 - pad, z1 = cz + d / 2 + pad;
  for (let i = 0; i < reservations.length; i++) {
    const r = reservations[i];
    if (x0 < r.maxX && x1 > r.minX && z0 < r.maxZ && z1 > r.minZ) return false;
  }
  const stepX = Math.max(2, w / Math.max(1, Math.ceil(w / 4)));
  const stepZ = Math.max(2, d / Math.max(1, Math.ceil(d / 4)));
  for (let a = -w / 2; a <= w / 2 + 0.01; a += stepX) {
    for (let b = -d / 2; b <= d / 2 + 0.01; b += stepZ) {
      if (collidesHorizontally(cx + a, cz + b, 0.2, 1.8, 1.2)) return false;
    }
  }
  const mr = Math.max(w, d);
  for (const m of manholes) if (dist2(cx, cz, m[0], m[1]) < mr * mr) return false;
  if (dist2(cx, cz, KIT.spawn[0], KIT.spawn[1]) < KIT.spawnKeepout * KIT.spawnKeepout) return false;
  return true;
}

const HALF_PI = Math.PI / 2;

function isSnappedYaw(ry) {
  const q = Math.abs(ry / HALF_PI);
  return Math.abs(q - Math.round(q)) < 1e-4;
}

function snapYaw90(ry) {
  return Math.round(ry / HALF_PI) * HALF_PI || 0;
}

function isCompactSquareSolid(b, sp) {
  if (sp?.snapYaw !== undefined) return !!sp.snapYaw;
  const sx = Math.abs(b[1] - b[0]);
  const sz = Math.abs(b[5] - b[4]);
  return Math.abs(sx - sz) <= 0.25 && Math.max(sx, sz) <= 3.0;
}

function needsPlacementYawSnap(solids) {
  if (!Array.isArray(solids) || !solids.length) return false;
  return solids.some((sp) => sp?.snapYaw !== false && !isCompactSquareSolid(solidLocalAABB(sp), sp));
}

const yawWarned = new Set();
function checkYaw(id, ry, solids, prefabId = id, solidDisabled = false) {
  if (solidDisabled || !ry || !solids || !solids.length) return true;
  if (isSnappedYaw(ry)) return true;

  const hasInflatableSolid = solids.some((sp) => !isCompactSquareSolid(solidLocalAABB(sp), sp));
  if (!hasInflatableSolid) return true;

  if (!yawWarned.has(prefabId)) {
    yawWarned.add(prefabId);
    warn(`"${prefabId}" (e.g. "${id}") has elongated solids at a non-90° yaw — collider AABB will be inflated. Snap solids, rotate decor only.`);
  }
  return false;
}

// =============================================================================
// SECTION 8 — DETERMINISTIC PER-PLACEMENT RNG
// =============================================================================
function hashStr(s) {
  let h = 2166136261 >>> 0;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Stable RNG for a placement id. Adding content elsewhere never perturbs it. */
export function rngFor(id) {
  if (rngCache.has(id)) return rngCache.get(id);
  const r = mulberry32(hashStr(id));
  rngCache.set(id, r);
  return r;
}
export function pickFrom(rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length]; }
export function rangeFrom(rng, a, b) { return a + rng() * (b - a); }

// =============================================================================
// SECTION 9 — TRANSFORMS
// =============================================================================
/** Placement transform: uniform scale + yaw only. Solids stay axis-aligned. */
export function xfFromRow(row) {
  const at = row.at || [0, 0, 0];
  const x = Number(at[0]) || 0;
  const z = Number(at[1]) || 0;
  const y = Number.isFinite(at[2]) ? at[2]
    : Number.isFinite(row.y) ? row.y
    : Number.isFinite(row.baseY) ? row.baseY : 0;
  return { x, y, z, ry: Number(row.ry) || 0, s: Number(row.s ?? row.scale) || 1 };
}

export function composeXf(parent, local) {
  const c = Math.cos(parent.ry), s = Math.sin(parent.ry);
  const lx = (local.x || 0) * parent.s, lz = (local.z || 0) * parent.s;
  return {
    x: parent.x + lx * c + lz * s,
    y: parent.y + (local.y || 0) * parent.s,
    z: parent.z - lx * s + lz * c,
    ry: parent.ry + (local.ry || 0),
    s: parent.s * (local.s ?? 1)
  };
}

/** Local point -> world point under a placement transform. */
export function xfPoint(xf, p) {
  const c = Math.cos(xf.ry), s = Math.sin(xf.ry);
  const lx = (p[0] || 0) * xf.s, ly = (p[1] || 0) * xf.s, lz = (p[2] || 0) * xf.s;
  return [xf.x + lx * c + lz * s, xf.y + ly, xf.z - lx * s + lz * c];
}

/** World point -> local point (inverse of xfPoint). */
export function xfInversePoint(xf, p) {
  const dx = p[0] - xf.x, dy = p[1] - xf.y, dz = p[2] - xf.z;
  const c = Math.cos(xf.ry), s = Math.sin(xf.ry);
  return [(dx * c - dz * s) / xf.s, dy / xf.s, (dx * s + dz * c) / xf.s];
}

/** Local AABB -> world AABB (exact at 90° yaw; compact square solids auto-snap). */
function xfBox(xf, b, snap = false) {
  const ex = (Math.abs(b[1] - b[0]) / 2) * xf.s;
  const ez = (Math.abs(b[5] - b[4]) / 2) * xf.s;
  const mx = (b[0] + b[1]) / 2, mz = (b[4] + b[5]) / 2;
  const w = xfPoint(xf, [mx, 0, mz]);
  let hx, hz;
  if (snap || isSnappedYaw(xf.ry)) {
    const swap = Math.abs(Math.round(xf.ry / HALF_PI)) % 2 === 1;
    hx = swap ? ez : ex;
    hz = swap ? ex : ez;
  } else {
    const c = Math.cos(xf.ry), s = Math.sin(xf.ry);
    hx = ex * Math.abs(c) + ez * Math.abs(s);
    hz = ex * Math.abs(s) + ez * Math.abs(c);
  }
  const y0 = xf.y + Math.min(b[2], b[3]) * xf.s;
  const y1 = xf.y + Math.max(b[2], b[3]) * xf.s;
  return [w[0] - hx, w[0] + hx, y0, y1, w[2] - hz, w[2] + hz];
}

/** Normalise a solid spec ({p,s} or {b}) into a local AABB. */
function solidLocalAABB(sp) {
  if (sp.b) return sp.b;
  const p = sp.p || [0, 0, 0], s = sp.s || [1, 1, 1];
  return [p[0] - s[0] / 2, p[0] + s[0] / 2,
          p[1] - s[1] / 2, p[1] + s[1] / 2,
          p[2] - s[2] / 2, p[2] + s[2] / 2];
}

// =============================================================================
// SECTION 10 — PREFAB REGISTRY
// =============================================================================
const PREFABS = new Map();
const BUILDERS = new Map();

/**
 * def = {
 *   kind: 'prop'|'building'|'interior'|'surface',
 *   footprint: [w,d] | (row) => [w,d],
 *   validate: bool, selectable: bool, castShadow: bool,
 *   parts:    [{ g, m, p:[x,y,z], s:[w,h,d], r:[rx,ry,rz], cast, castShadow, recv, receiveShadow, tier, name }],
 *   solids:   [{ b:[x0,x1,y0,y1,z0,z1] | p,s, tag, climb }],
 *   repeat:   [{ ref, from, step, count, ry, ryStep, s, jitter }],
 *   instances:[{ ref, at, ry, s }],
 *   anchors:  { name:[x,y,z] },
 *   stream:   { r, band },
 *   build:    (ctx) => spec     // PARAMETRIC: ctx carries the whole row + w/d/rng/xf
 * }
 */
export function definePrefab(id, def) {
  if (PREFABS.has(id)) warn(`prefab "${id}" redefined`);
  PREFABS.set(id, { id, ...def });
  return PREFABS.get(id);
}
export function definePrefabs(map) {
  for (const [id, def] of Object.entries(map)) definePrefab(id, def);
}
export function getPrefab(id) { return PREFABS.get(id) || null; }
export function hasPrefab(id) { return PREFABS.has(id) || BUILDERS.has(id); }

/**
 * Register a builder as a prefab. fn(row, ctx) where ctx carries the kit.
 * Return a THREE.Object3D, or { object, boxes, anchors, ...extra }.
 * Extra fields are preserved on record.data for worldSystems to consume.
 */
export function registerBuilder(id, fn, meta = {}) {
  BUILDERS.set(id, { id, fn, ...meta });
}
export function getBuilder(id) { return BUILDERS.get(id) || null; }

// =============================================================================
// SECTION 11 — THE COMPILER
// =============================================================================
function expandRepeat(rep, rng) {
  const out = [];
  const n = Math.max(0, Math.floor(rep.count || 0));
  const from = rep.from || [0, 0, 0];
  const step = rep.step || [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const j = rep.jitter || 0;
    out.push({
      ref: rep.ref,
      at: [
        from[0] + step[0] * i + (j ? (rng() - 0.5) * j : 0),
        from[1] + step[1] * i,
        from[2] + step[2] * i + (j ? (rng() - 0.5) * j : 0)
      ],
      ry: (rep.ry || 0) + (rep.ryStep || 0) * i,
      s: rep.s ?? 1
    });
  }
  return out;
}

/**
 * Flatten a prefab into world-space parts / solids / anchors.
 * `row` is the layout row (or a {w,d} shim from the streamer). Parametric
 * prefabs receive it through build(ctx); fixed prefabs ignore it.
 */
export function compilePrefab(id, xf, out, rng, depth = 0, selectable = false, row = null) {
  if (depth > KIT.maxDepth) { warn(`prefab recursion cap hit at "${id}"`); return out; }
  const def = PREFABS.get(id);
  if (!def) { warn(`unknown prefab "${id}"`); return out; }

  // Parametric prefabs describe themselves per row; fixed ones ARE the spec.
  let spec = def;
  if (typeof def.build === 'function') {
    spec = def.build({
      ...(row || {}), id, xf, rng, s: xf.s,
      w: row?.w ?? def.w ?? 16,
      d: row?.d ?? def.d ?? 16,
      geo, resolveMat, pickFrom, rangeFrom
    }) || def;
  }

  // Snap placements with elongated solids to 90° yaw so visuals and AABBs stay
  // aligned without inflating colliders (handles parametric & nested prefabs).
  let buildXf = xf;
  if (!def.oriented && row?.solid !== false && spec.solids?.length && !isSnappedYaw(xf.ry) &&
      needsPlacementYawSnap(spec.solids)) {
    buildXf = { ...xf, ry: snapYaw90(xf.ry) };
    if (depth === 0) out.ry = buildXf.ry;
  }

  const disableShadows = row?.castShadow === false || row?.cast === false ||
                         def.castShadow === false || def.cast === false ||
                         spec.castShadow === false || spec.cast === false;

  // --- parts ---------------------------------------------------------------
  for (const part of spec.parts || []) {
    const w = xfPoint(buildXf, part.p || [0, 0, 0]);
    const s = part.s || [1, 1, 1];
    const r = part.r || [0, 0, 0];
    const partCast = part.castShadow !== undefined ? !!part.castShadow : !!part.cast;
    const partRecv = part.receiveShadow !== undefined ? !!part.receiveShadow : !!part.recv;
    out.parts.push({
      geometry: part.geometry ?? geo(part.g || 'box'),
      material: resolveMat(part.m),
      x: w[0], y: w[1], z: w[2],
      sx: s[0] * buildXf.s, sy: s[1] * buildXf.s, sz: s[2] * buildXf.s,
      rx: r[0], ry: buildXf.ry + r[1], rz: r[2],
      cast: disableShadows ? false : partCast,
      recv: partRecv,
      tier: row?.tier || part.tier || 'base',
      name: part.name || null
    });
  }

  // --- solids (row.solid === false opts the whole placement out) -----------
  if (row?.solid !== false) {
    const solids = spec.solids || [];
    if (!def.oriented && typeof def.build === 'function' && solids.length) {
      checkYaw(row?.id || id, buildXf.ry, solids, id, false);
    }
    for (const sp of solids) {
      const b = solidLocalAABB(sp);
      const rotated = def.oriented && !isSnappedYaw(buildXf.ry);
      const solid = {
        b: xfBox(buildXf, b, !rotated && isCompactSquareSolid(b, sp)),
        tag: sp.tag || 'prefab_solid',
        climb: sp.climb !== false
      };
      if (rotated) solid.oriented = {
        c: Math.cos(buildXf.ry), s: Math.sin(buildXf.ry),
        hx: (b[1]-b[0])*buildXf.s/2, hz: (b[5]-b[4])*buildXf.s/2
      };
      out.solids.push(solid);
    }
  }

  // --- doors (openable, see doors.js) ----------------------------------------
  if (row?.doors !== false) {
    for (const dr of spec.doors || []) {
      const wp = xfPoint(buildXf, dr.p || [0, 0, 0]);
      (out.doors || (out.doors = [])).push({
        x: wp[0], y: wp[1], z: wp[2],
        yaw: buildXf.ry + (dr.ry || 0),
        w: dr.w * buildXf.s, h: dr.h * buildXf.s,
        kind: dr.kind, style: dr.style, color: dr.color, hinge: dr.hinge, locked: dr.locked
      });
    }
  }

  // --- anchors -------------------------------------------------------------
  for (const [name, p] of Object.entries(spec.anchors || {})) {
    out.anchors[name] = xfPoint(buildXf, p);
  }

  // --- nested instances (children are fixed kits — never forward the row) --
  const children = [...(spec.instances || [])];
  for (const rep of spec.repeat || []) children.push(...expandRepeat(rep, rng));
  for (const child of children) {
    if (!child.ref) continue;
    const a = child.at || [0, 0, 0];
    const childXf = composeXf(buildXf, { x: a[0], y: a[1], z: a[2], ry: child.ry || 0, s: child.s ?? 1 });
    if (BUILDERS.get(child.ref)) { out.nested.push({ id: child.ref, xf: childXf }); continue; }
    compilePrefab(child.ref, childXf, out, rng, depth + 1, selectable, null);
  }
  return out;
}

function newOut() { return { parts: [], solids: [], doors: [], anchors: {}, nested: [] }; }

// =============================================================================
// SECTION 12 — PLACEMENT & STREAMING PIPELINE
// =============================================================================
export function registerStreamCell(cell) {
  streamCells.push(cell);
  if (hooks.worldStreamRegister) hooks.worldStreamRegister(cell);
  return cell;
}
export function getStreamCells() { return streamCells; }

// Module-level scratch variables so per-frame streaming checks create zero GC allocations.
let _wsCell = null;
let _wsDx = 0;
let _wsDz = 0;
let _wsDistSq = 0;
let _wsBaseR = 0;
let _wsRadius = 0;
let _wsRadiusSq = 0;
let _wsShouldShow = false;
let _wsWasShown = false;
let _wsBoxes = null;

/**
 * Update chunk/interior streaming visibility & colliders around player (px, pz).
 * Reuses module-level temporary variables for zero per-frame allocations.
 */
export function updateWorldStreaming(px, pz, opts = {}) {
  const lodPad = opts.lodPad ?? 140;
  const streamPad = opts.streamPad ?? 48;
  const hysteresis = opts.hysteresis ?? 16;
  const targetParent = opts.parent || worldRoot;

  for (let i = 0, len = streamCells.length; i < len; i++) {
    _wsCell = streamCells[i];
    _wsDx = px - _wsCell.x;
    _wsDz = pz - _wsCell.z;
    _wsDistSq = _wsDx * _wsDx + _wsDz * _wsDz;

    _wsBaseR = _wsCell.r || 56;
    if (_wsCell.mode === 'lod') {
      _wsWasShown = _wsCell.group ? _wsCell.group.visible : true;
      _wsRadius = _wsBaseR + lodPad + (_wsWasShown ? hysteresis : 0);
      _wsRadiusSq = _wsRadius * _wsRadius;
      _wsShouldShow = _wsDistSq <= _wsRadiusSq;
      if (_wsCell.group && _wsCell.group.visible !== _wsShouldShow) {
        _wsCell.group.visible = _wsShouldShow;
      }
    } else {
      _wsWasShown = !!_wsCell._loaded;
      _wsRadius = _wsBaseR + streamPad + (_wsWasShown ? hysteresis : 0);
      _wsRadiusSq = _wsRadius * _wsRadius;
      _wsShouldShow = _wsDistSq <= _wsRadiusSq;
      if (_wsShouldShow !== _wsWasShown) {
        _wsCell._loaded = _wsShouldShow;
        if (_wsCell.group) {
          if (_wsShouldShow) {
            if (!_wsCell.group.parent) targetParent.add(_wsCell.group);
            _wsCell.group.visible = true;
          } else if (_wsCell.group.parent) {
            _wsCell.group.parent.remove(_wsCell.group);
          }
        }
        _wsBoxes = _wsCell.boxes;
        if (_wsBoxes) {
          for (let j = 0, bLen = _wsBoxes.length; j < bLen; j++) {
            if (_wsShouldShow) {
              const b = _wsBoxes[j];
              registerBox(b);
              if (player.y + 0.42 < b.maxY && player.y + 1.75 > b.minY &&
                  player.x + player.radius > b.minX && player.x - player.radius < b.maxX &&
                  player.z + player.radius > b.minZ && player.z - player.radius < b.maxZ) {
                const pushLeft = b.minX - (player.x + player.radius);
                const pushRight = b.maxX - (player.x - player.radius);
                const pushBack = b.minZ - (player.z + player.radius);
                const pushFront = b.maxZ - (player.z - player.radius);
                const pushX = Math.abs(pushLeft) < Math.abs(pushRight) ? pushLeft : pushRight;
                const pushZ = Math.abs(pushBack) < Math.abs(pushFront) ? pushBack : pushFront;
                if (Math.abs(pushX) <= Math.abs(pushZ)) player.x += Math.max(-0.6, Math.min(0.6, pushX));
                else player.z += Math.max(-0.6, Math.min(0.6, pushZ));
              }
            } else {
              removeSolidBox(_wsBoxes[j]);
            }
          }
        }
      }
    }
  }
}

function shouldValidate(row, def) {
  if (row.validate === false) return false;
  if (row.validate === true) return true;
  if (def?.validate !== undefined) return def.validate;
  return def?.kind === 'building';
}

function resolveFootprint(row, def, builder) {
  if (row.footprint) return row.footprint;
  const fp = def?.footprint ?? builder?.footprint;
  return typeof fp === 'function' ? fp(row) : fp;
}

/** Full builder context. `parent` is the group/world root the row places into. */
function builderCtx(row, id, xf, rng, parent) {
  return {
    rng, xf, row, id, parent, THREE,
    place, compile: compilePrefab,
    makeBox, makeMesh, makeBoxBatcher, bakeStatic, batchStaticGroup, buildCompound, inst, instMatrix, xform, flushInstances,
    addSolidBox, worldBox, registerBox, removeSolidBox, removeSolidBoxes, queryNearbyBoxes, addRamp, removeRamp,
    reserveFootprint, footprintClear,
    resolveMat, groundMat, geo, signBoxMaterials, signMaterials,
    dist2, pickFrom, rangeFrom
  };
}

/**
 * Place one layout row. Returns a record, or null if the row was rejected.
 * Never throws — a malformed row is logged and skipped.
 */
export function place(row, parent = worldRoot, opts = {}) {
  try {
    if (!row || !row.prefab) { warn('row without prefab', row); return null; }
    const id = row.id || `${row.prefab}@${(row.at || []).join(',')}`;
    if (seenIds.has(id)) { warn(`duplicate placement id "${id}" — skipped`); return null; }

    const def = PREFABS.get(row.prefab);
    const builder = BUILDERS.get(row.prefab);
    if (!def && !builder) { warn(`unknown prefab "${row.prefab}" (id "${id}")`); return null; }

    const xf = xfFromRow(row);
    if (!Number.isFinite(xf.x) || !Number.isFinite(xf.z)) { warn(`bad coords on "${id}"`); return null; }

    // Snap placements with elongated solids to 90° yaw before validation so
    // footprint checks, visuals, and colliders agree without AABB inflation.
    if (row.solid !== false && def?.solids?.length && !isSnappedYaw(xf.ry) &&
        needsPlacementYawSnap(def.solids)) {
      xf.ry = snapYaw90(xf.ry);
    }

    // --- validation --------------------------------------------------------
    const fp = resolveFootprint(row, def, builder);
    if (fp && shouldValidate(row, def || builder)) {
      const c = Math.abs(Math.cos(xf.ry)), s = Math.abs(Math.sin(xf.ry));
      const w = (fp[0] * c + fp[1] * s) * xf.s;
      const d = (fp[0] * s + fp[1] * c) * xf.s;
      if (!footprintClear(xf.x, xf.z, w, d, row.pad ?? 2.5)) {
        warn(`lot rejected (blocked): ${id} @ ${xf.x},${xf.z}`);
        return null;
      }
    }
    checkYaw(id, xf.ry, def?.solids, row.prefab, row.solid === false);

    seenIds.add(id);
    const rng = rngFor(id);
    const rec = { id, prefab: row.prefab, xf, row, object: null, boxes: [], anchors: {}, instances: 0, data: null };

    const destructible = !row.kingpinTarget && !row.kingpinHideout &&
      /^(tower|westside_tower|house_walkin|house_suburban|estate_house|bld_house|bld_manor|palm_house|la_home|bld_block|la_apartments|penthouse|bld_warehouse|bld_strip|bld_adobe)$/.test(row.prefab);
    if (destructible) rec.damageMeshes = [];

    // --- builder path ------------------------------------------------------
    if (builder) {
      const ctx = builderCtx(row, id, xf, rng, parent);
      const scope = builder.scoped ? scopeCtx(ctx) : null;
      const result = builder.fn(row, scope ? scope.ctx : ctx);
      if (scope && builder.bake && scope.root) {
        rec.bake = bakeStatic(scope.root);
        rec.instances += rec.bake.instances;
      }
      if (result && result.isObject3D) {
        rec.object = result;
      } else if (result) {
        rec.object = result.object || null;
        rec.boxes = result.boxes || [];
        rec.anchors = result.anchors || {};
        rec.data = result;   // runtime handles for worldSystems/*
      }
      if (rec.object) {
        rec.object.userData.studioKey = `static:${id}`;
        rec.object.userData.studioName = rec.object.userData.studioName || row.name || id;
        // Static shells include their hidden interiors. Leave lights in the
        // scene graph so looking away cannot change the shader light count.
        if (/^(cathedral|estate_house|hospital|gas_station|concert_hall|tower|penthouse|house_walkin|house_suburban|shop_.*|road_grid|road_run|road_ribbon)$/.test(row.prefab)) {
          let lit = false;
          rec.object.traverse(o => { if (o.isLight) lit = true; });
          if (!lit) {
            const bounds = new THREE.Box3().setFromObject(rec.object);
            if (!bounds.isEmpty()) {
              rec.object._viewBounds = bounds.expandByScalar(4);
              rec.object._viewMatrix = rec.object.matrixWorld.clone();
            }
          }
        }
      }
      if (destructible) for (const box of rec.boxes) box.structure = rec;
      placements.set(id, rec);
      if (Object.keys(rec.anchors).length) anchorsById.set(id, rec.anchors);
      return rec;
    }

    // --- data prefab path --------------------------------------------------
    const selectable = row.selectable === true || def.selectable === true || def.kind === 'interior';
    const out = compilePrefab(row.prefab, xf, newOut(), rng, 0, selectable, row);
    if (Number.isFinite(out.ry)) xf.ry = out.ry;

    if (selectable) {
      // Real meshes so Studio can grab this placement individually.
      const g = new THREE.Group();
      g.position.set(xf.x, xf.y, xf.z);
      g.rotation.y = xf.ry;
      g.userData.studioName = row.name || id;
      g.userData.studioKey = `static:${id}`;
      for (const p of out.parts) {
        const lp = xfInversePoint(xf, [p.x, p.y, p.z]);
        let geometry = p.geometry;
        if (geometry.fitSingle) {
          const matrix = new THREE.Matrix4().makeRotationY(p.ry)
            .scale(new THREE.Vector3(p.sx,p.sy,p.sz)).setPosition(p.x,p.y,p.z);
          geometry = geometry.fitSingle(matrix);
        }
        const m = new THREE.Mesh(geometry, p.material);
        m.position.set(lp[0], lp[1], lp[2]);
        m.scale.set(p.sx / xf.s, p.sy / xf.s, p.sz / xf.s);
        m.rotation.set(p.rx, p.ry - xf.ry, p.rz);
        m.castShadow = p.cast;
        m.receiveShadow = p.recv;
        if (p.name) m.userData.studioName = p.name;
        g.add(m);
        registerMirrorSurface(m);
      }
      if (opts.batch !== false && row.batch !== false && def.batch !== false && !def.animated) {
        batchStaticGroup(g);
      }
      parent.add(g);
      rec.object = g;
    } else {
      for (const p of out.parts) {
        inst(p.geometry, p.material, p.x, p.y, p.z, p.sx, p.sy, p.sz, p.rx, p.ry, p.rz,
             { cast: p.cast, recv: p.recv, tier: p.tier, structure: destructible ? rec : null });
        rec.instances++;
      }
    }

    for (const sp of out.solids) {
      const box = addSolidBox(sp.b[0], sp.b[1], sp.b[2], sp.b[3], sp.b[4], sp.b[5], sp.tag, sp.climb);
      if (destructible && (sp.tag === 'building_floor' || sp.tag === 'building_wall' || sp.tag === 'building')) box.structure = rec;
      if (sp.oriented) box.oriented = sp.oriented;
      rec.boxes.push(box);
    }
    if (out.doors.length) registerDoors(out.doors, id);
    rec.anchors = out.anchors;
    if (Object.keys(out.anchors).length) anchorsById.set(id, out.anchors);

    // Nested builders discovered inside the data prefab.
    for (const n of out.nested) {
      const nb = BUILDERS.get(n.id);
      if (!nb) { warn(`unknown nested builder "${n.id}"`); continue; }
      const nrow = { ...row, id: `${id}/${n.id}`, at: [n.xf.x, n.xf.z], y: n.xf.y, ry: n.xf.ry, s: n.xf.s };
      nb.fn(nrow, builderCtx(nrow, nrow.id, n.xf, rng, parent));
    }

    // --- interiors become stream cells, not always-resident geometry -------
    if (def.stream || def.kind === 'interior') {
      // Hand collider ownership to the streamer: detach here so neither the
      // old nor the new worldStream can double-register them on first load.
      const handover = rec.boxes.slice();
      removeSolidBoxes(rec.boxes);
      if (rec.object && rec.object.parent) rec.object.parent.remove(rec.object);
      registerStreamCell({
        id, x: xf.x, y: xf.y, z: xf.z,
        r: def.stream?.r ?? 56,
        band: def.stream?.band ?? 0,
        mode: 'stream', tier: 'interior',
        group: rec.object, boxes: handover
      });
    }

    placements.set(id, rec);
    return rec;
  } catch (err) {
    console.error('[worldKit] placement failed:', row && row.id, err);
    return null;
  }
}

export function placeAll(rows, parent = worldRoot, opts = {}) {
  let built = 0;
  for (const row of rows || []) if (place(row, parent, opts)) built++;
  return { built, total: (rows || []).length, rejected: (rows || []).length - built };
}

export function getPlacement(id) { return placements.get(id) || null; }
export function allPlacements() { return placements; }

/** World position of a named anchor on a placed prefab. */
export function anchor(id, name) {
  const a = anchorsById.get(id);
  return a ? (a[name] || null) : null;
}

// =============================================================================
// SECTION 13 — DRIVEABLE RAMPS
// =============================================================================
export function addRamp(spec) { return addDriveableRamp(spec); }
export function removeRamp(ref) {
  const i = driveableRamps.indexOf(ref);
  if (i !== -1) driveableRamps.splice(i, 1);
}

// Add a solid box with optional ramp metadata for sloped surfaces
export function addSolidBoxWithRamp(x0, x1, y0, y1, z0, z1, tag, climbable, rampMeta = null) {
  const box = addSolidBox(x0, x1, y0, y1, z0, z1, tag, climbable);
  if (rampMeta) {
    box.ramp = true;
    box.x0 = rampMeta.x0; box.x1 = rampMeta.x1;
    box.z0 = rampMeta.z0; box.z1 = rampMeta.z1;
    box.y0 = rampMeta.y0; box.y1 = rampMeta.y1;
    box.axis = rampMeta.axis;
    box.heightAt = (x, z) => {
      const t = rampMeta.axis === 'z'
        ? Math.max(0, Math.min(1, (z - rampMeta.z0) / (rampMeta.z1 - rampMeta.z0)))
        : Math.max(0, Math.min(1, (x - rampMeta.x0) / (rampMeta.x1 - rampMeta.x0)));
      return rampMeta.y0 + (rampMeta.y1 - rampMeta.y0) * t;
    };
    // Register as a driveable ramp so computeSupportFloor picks it up with slope metadata
    addDriveableRamp({
      minX: rampMeta.x0, maxX: rampMeta.x1,
      minZ: rampMeta.z0, maxZ: rampMeta.z1,
      startY: rampMeta.y0, endY: rampMeta.y1,
      axis: rampMeta.axis, dir: 1
    });
  }
  return box;
}

// =============================================================================
// SECTION 14 — DISPOSAL
// =============================================================================
/** Dispose a subtree, skipping kit-owned shared geometry/materials. */
export function disposeTree(root) {
  if (!root) return;
  const seenGeo = new Set(), seenMat = new Set();
  root.traverse((o) => {
    unregisterMirrorSurface(o);
    if (o.geometry && !o.geometry.userData.shared && !seenGeo.has(o.geometry)) {
      seenGeo.add(o.geometry);
      o.geometry.dispose();
    }
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      if (!m || m.userData.shared || seenMat.has(m)) continue;
      seenMat.add(m);
      if (m.map && m.map.isCanvasTexture) m.map.dispose();
      if (m.emissiveMap && m.emissiveMap.isCanvasTexture && m.emissiveMap !== m.map) m.emissiveMap.dispose();
      m.dispose();
    }
  });
}

/** Release everything the kit owns. Full teardown only, not per rebuild. */
export function disposeKit() {
  for (const g of ownedGeos) if (g !== UNIT_BOX) g.dispose();
  ownedGeos.length = 0;
  geoCache.clear();
  canonGeoCache.clear();
  defineGeo('box', () => UNIT_BOX);

  for (const m of ownedMats) {
    if (m.map && m.map.isCanvasTexture) m.map.dispose();
    m.dispose();
  }
  ownedMats.length = 0;
  matCache.clear();
  PALETTE.clear();
  NAMED_MATERIALS.clear();


  for (const m of groundMatCache.values()) { if (m.map) m.map.dispose(); if (m.bumpMap) m.bumpMap.dispose(); m.dispose(); }
  groundMatCache.clear();

  for (const { faceMat, sideMat, tex } of signCache.values()) {
    tex.dispose(); faceMat.dispose(); sideMat.dispose();
  }
  signCache.clear();

  batches.clear();
  chunkGroups.clear();
  index.clear();
  indexedBoxes.clear();
  broadphase.clear();
  broadphaseCells = new WeakMap();
  querySolidBoxesScratch.length = 0;
  _querySolidBoxesStamp = 0;
  objIds = new WeakMap();
  nextObjId = 1;
}

/** Per-rebuild reset that keeps cached materials (reused every build). */
export function resetKitSession() {
  resetBathroomMirrors();
  resetDoors();
  batches.clear();
  chunkGroups.clear();
  index.clear();
  indexedBoxes.clear();
  broadphase.clear();
  broadphaseCells = new WeakMap();
  placements.clear();
  anchorsById.clear();
  seenIds.clear();
  streamCells.length = 0;
  reservations.length = 0;
  rngCache.clear();
  yawWarned.clear();
  warnings = [];
}

// =============================================================================
// SECTION 15 — CATALOG GENERATION
// =============================================================================
/**
 * Regenerate the <catalog> block at the top of worldData.js so the vocabulary
 * an AI reads can never drift from what the compiler actually accepts.
 */
export function generateCatalog() {
  const lines = [];
  lines.push('// <catalog generated="true">  DO NOT EDIT — regenerate with `npm run catalog`');
  lines.push('// -----------------------------------------------------------------------------');

  const groups = new Map();
  for (const def of PREFABS.values()) {
    const kind = (def.kind || 'misc').toUpperCase();
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(def);
  }
  for (const [kind, defs] of [...groups.entries()].sort()) {
    lines.push(`// ${kind}`);
    for (const def of defs.sort((a, b) => a.id.localeCompare(b.id))) {
      const params = (def.params || []).join(', ');
      const fp = Array.isArray(def.footprint) ? ` ${def.footprint[0]}×${def.footprint[1]}` : '';
      const flags = [];
      if (def.solids?.length) flags.push('solid');
      if (def.build) flags.push('parametric');
      if (def.selectable) flags.push('selectable');
      if (def.kind === 'interior') flags.push('streamed');
      if (def.anchors && Object.keys(def.anchors).length) flags.push('anchors: ' + Object.keys(def.anchors).join('|'));
      lines.push(`//   ${def.id.padEnd(20)} { ${params} }${fp}${flags.length ? ' · ' + flags.join(' · ') : ''}`);
      if (def.doc) lines.push(`//     ${def.doc}`);
    }
    lines.push('//');
  }

  if (BUILDERS.size) {
    lines.push('// BUILDER-BACKED');
    for (const b of [...BUILDERS.values()].sort((a, b2) => a.id.localeCompare(b2.id))) {
      const params = (b.params || []).join(', ');
      const fp = Array.isArray(b.footprint) ? ` ${b.footprint[0]}×${b.footprint[1]}` : '';
      lines.push(`//   ${b.id.padEnd(20)} { ${params} }${fp}`);
      if (b.doc) lines.push(`//     ${b.doc}`);
    }
    lines.push('//');
  }

  lines.push('// RULES: every placement is validated against reserved footprints + colliders.');
  lines.push('//        ids must be unique and stable. ry snaps to 90° for solids.');
  lines.push('//        scatter/avoid bounds are [x0,z0,x1,z1]; water/patch/panel are [x0,x1,z0,z1].');
  lines.push('// </catalog>');
  return lines.join('\n');
}

// =============================================================================
// SECTION 16 — CONVENIENCE RE-EXPORTS
// =============================================================================
export { THREE, worldRoot, makeMat, terrainH };

export const kit = {
  beginBuild, flushWorld, resetKitSession, disposeKit, kitStats,
  place, placeAll, anchor, getPlacement, allPlacements,
  definePrefab, definePrefabs, getPrefab, hasPrefab, registerBuilder, getBuilder,
  definePalette, defineGeo, geo,
  makeBox, makeMesh, makeBoxBatcher, bakeStatic, batchStaticGroup, buildCompound, xform, flushInstances, inst, instMatrix,
  CELL_SIZE, addSolidBox, worldBox, registerBox, removeSolidBox, removeSolidBoxes, queryBoxes, queryNearbyBoxes, reindexAll, installColliderIndex,
  reserveFootprint, footprintClear, rngFor, pickFrom, rangeFrom, generateCatalog,
  groundMat, groundTexture, resolveMat, signMaterials, signBoxMaterials, disposeTree,
  addRamp, removeRamp, registerStreamCell, getStreamCells, updateWorldStreaming
};

export default kit;
