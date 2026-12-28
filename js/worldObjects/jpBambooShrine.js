// =============================================================================
// jpBambooShrine.js — Japanese Bamboo Forest & Shrine Prefab Builders
//
// Serene, grounded architecture for the Aura Hills bamboo district.
// Each builder receives (row, k) where k is the worldKit API:
//   k.makeBox(parent, w, h, d, x, y, z, mat, opts)
//   k.makeMesh(parent, geometry, material, x, y, z, opts)
//   k.makeBoxBatcher(material) -> { add(x,y,z,w,h,d,ry), flush(parent, opts) }
//   k.flushInstances(parent, geometry, material, transforms, opts)
//   k.addSolidBox(x0,x1,y0,y1,z0,z1, tag, climbable)
//   k.resolveMat(nameOrSpec) -> Material
//   k.THREE, k.parent, k.rng
// =============================================================================
import { terrainH } from '../state.js';

// --- Shared Geometry Cache & Batching Utilities ------------------------------

const _geoCache = new WeakMap();

function getSharedGeos(THREE) {
  let geos = _geoCache.get(THREE);
  if (!geos) {
    geos = {
      culmTapered: new THREE.CylinderGeometry(0.42, 0.5, 1, 6),
      unitCyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
      unitCyl8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
      kasugaRoof: new THREE.CylinderGeometry(0.3, 0.35, 0.15, 6),
      yukimiRoof: new THREE.CylinderGeometry(0.4, 0.5, 0.12, 6),
      unitSphere: new THREE.SphereGeometry(1, 8, 6),
      unitCone: new THREE.ConeGeometry(0.5, 1, 6),
      unitIco: new THREE.IcosahedronGeometry(1, 1),
    };
    _geoCache.set(THREE, geos);
  }
  return geos;
}

/**
 * Per-prefab batching context:
 * - Groups all boxes by (materialKey, castShadow) into k.makeBoxBatcher instances.
 * - Groups all repeated non-box meshes by (geoKey, materialKey, castShadow) into InstancedMeshes.
 * - Flushes everything as direct children of `parent` in local prefab space.
 */
function createBatcher(k, parent) {
  const { THREE } = k;
  const geos = getSharedGeos(THREE);
  const mats = new Map();
  const boxBatches = new Map();
  const instBatches = new Map();

  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);
  const dirVec = new THREE.Vector3();

  function mat(keyOrSpec) {
    if (typeof keyOrSpec === 'string') {
      let m = mats.get(keyOrSpec);
      if (!m) {
        m = k.resolveMat(keyOrSpec);
        mats.set(keyOrSpec, m);
      }
      return m;
    }
    return k.resolveMat(keyOrSpec);
  }

  function box(matKey, x, y, z, w, h, d, ry = 0, cast = true) {
    const id = typeof matKey === 'string' ? `${matKey}:${cast ? 1 : 0}` : null;
    if (!id) {
      // Custom material spec object (rare): emit single mesh directly
      k.makeBox(parent, w, h, d, x, y, z, mat(matKey), { cast, ry });
      return;
    }
    let entry = boxBatches.get(id);
    if (!entry) {
      entry = { batcher: k.makeBoxBatcher(mat(matKey)), cast };
      boxBatches.set(id, entry);
    }
    entry.batcher.add(x, y, z, w, h, d, ry);
  }

  function instanceMatrix(geoKey, matKey, matrix, cast = true) {
    const id = `${geoKey}:${matKey}:${cast ? 1 : 0}`;
    let entry = instBatches.get(id);
    if (!entry) {
      entry = { geo: geos[geoKey], mat: mat(matKey), matrices: [], cast };
      instBatches.set(id, entry);
    }
    entry.matrices.push(matrix.clone());
  }

  function instance(geoKey, matKey, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0, cast = true) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    instanceMatrix(geoKey, matKey, dummy.matrix, cast);
  }

  function segment(geoKey, matKey, x0, y0, z0, x1, y1, z1, radius, cast = true) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    dirVec.set(dx, dy, dz).divideScalar(len);
    dummy.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    dummy.quaternion.setFromUnitVectors(upVec, dirVec);
    dummy.scale.set(radius * 2, len, radius * 2);
    dummy.updateMatrix();
    instanceMatrix(geoKey, matKey, dummy.matrix, cast);
  }

  function flush(opts = {}) {
    const recv = opts.recv !== undefined ? opts.recv : true;
    for (const { batcher, cast } of boxBatches.values()) {
      batcher.flush(parent, { cast, recv });
    }
    for (const { geo, mat: m, matrices, cast } of instBatches.values()) {
      const count = matrices.length;
      if (count === 0) continue;
      const im = new THREE.InstancedMesh(geo, m, count);
      for (let i = 0; i < count; i++) {
        im.setMatrixAt(i, matrices[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = cast;
      im.receiveShadow = recv;
      im.computeBoundingSphere();
      parent.add(im);
    }
    boxBatches.clear();
    instBatches.clear();
  }

  return { box, instance, segment, flush };
}

/**
 * Adds a world-space AABB collision box derived from a rotated local rectangle
 * [lx0, lx1] x [lz0, lz1] around world pivot (wx, wz) with Y-rotation `ry`.
 */
function addRotatedSolidBox(k, wx, wz, ry, lx0, lx1, y0, y1, lz0, lz1, tag, climbable = false) {
  const lcx = (lx0 + lx1) * 0.5;
  const lcz = (lz0 + lz1) * 0.5;
  const hw = (lx1 - lx0) * 0.5;
  const hd = (lz1 - lz0) * 0.5;
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const wcx = wx + lcx * cos + lcz * sin;
  const wcz = wz - lcx * sin + lcz * cos;
  const ehw = Math.abs(cos) * hw + Math.abs(sin) * hd;
  const ehd = Math.abs(sin) * hw + Math.abs(cos) * hd;
  return k.addSolidBox(wcx - ehw, wcx + ehw, y0, y1, wcz - ehd, wcz + ehd, tag, climbable);
}

// --- Architectural & Foliage Sub-Builders (Local Coordinates into Batcher) ---

function addTorii(b, x, y, z, scale = 1, color = 'vermillion') {
  const w = 3.2 * scale;
  const h = 3.8 * scale;
  const d = 0.3 * scale;
  const hashira = 0.35 * scale;
  const kasagi = 0.45 * scale;
  const nuki = 0.25 * scale;

  for (const sx of [-1, 1]) {
    const px = x + (sx * w) / 2;
    b.box(color, px, y + h / 2, z, hashira, h, hashira, 0, true);
    b.box('ishi', px, y + 0.15 * scale, z, hashira * 1.6, 0.3 * scale, hashira * 1.6, 0, true);
  }
  b.box(color, x, y + h, z, w + hashira * 2, kasagi, d + hashira, 0, true);
  b.box(color, x, y + h * 0.72, z, w + hashira, nuki, d, 0, true);
  b.box(color, x, y + h * 0.55, z, w, nuki * 0.7, d, 0, true);
  b.box('goldLeaf', x, y + h * 0.85, z + d / 2 + 0.03, w * 0.6, 0.4 * scale, 0.05, 0, false);
}

function addStoneLantern(b, x, y, z, scale = 1, lit = true, style = 'kasuga') {
  const fireMat = lit ? 'lanternFire' : 'lanternStone';
  const s = scale;

  if (style === 'kasuga') {
    b.box('lanternStone', x, y + 0.125 * s, z, 0.6 * s, 0.25 * s, 0.6 * s, 0, true);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      b.box(
        'lanternStone',
        x + Math.cos(a) * 0.15 * s,
        y + 0.9 * s,
        z + Math.sin(a) * 0.15 * s,
        0.08 * s,
        1.3 * s,
        0.08 * s,
        a,
        true
      );
    }
    b.box('lanternStone', x, y + 1.55 * s, z, 0.55 * s, 0.1 * s, 0.55 * s, 0, true);
    b.box('lanternStone', x, y + 1.85 * s, z, 0.35 * s, 0.45 * s, 0.35 * s, 0, true);
    for (const [rx, rz] of [[0.18, 0], [-0.18, 0], [0, 0.18], [0, -0.18]]) {
      b.box(fireMat, x + rx * s, y + 1.85 * s, z + rz * s, 0.08 * s, 0.3 * s, 0.08 * s, 0, false);
    }
    b.instance('kasugaRoof', 'lanternStone', x, y + 2.15 * s, z, s, s, s, 0, 0, 0, true);
    b.instance('unitSphere', 'lanternStone', x, y + 2.28 * s, z, 0.08 * s, 0.08 * s, 0.08 * s, 0, 0, 0, false);
  } else if (style === 'yukimi') {
    b.box('lanternStone', x, y + 0.1 * s, z, 0.5 * s, 0.2 * s, 0.5 * s, 0, true);
    b.box('lanternStone', x, y + 0.5 * s, z, 0.12 * s, 0.8 * s, 0.12 * s, 0, true);
    b.box('lanternStone', x, y + 0.95 * s, z, 0.4 * s, 0.08 * s, 0.4 * s, 0, true);
    b.box('lanternStone', x, y + 1.2 * s, z, 0.3 * s, 0.35 * s, 0.3 * s, 0, true);
    for (const [rx, rz] of [[0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]]) {
      b.box(fireMat, x + rx * s, y + 1.2 * s, z + rz * s, 0.06 * s, 0.2 * s, 0.06 * s, 0, false);
    }
    b.instance('yukimiRoof', 'lanternStone', x, y + 1.45 * s, z, s, s, s, 0, 0, 0, true);
    b.instance('unitSphere', 'lanternStone', x, y + 1.55 * s, z, 0.06 * s, 0.06 * s, 0.06 * s, 0, 0, 0, false);
  } else {
    // Oribe-doro
    b.box('lanternStone', x, y + 0.5 * s, z, 0.15 * s, 1.0 * s, 0.15 * s, 0, true);
    b.box('lanternStone', x, y + 1.1 * s, z, 0.35 * s, 0.4 * s, 0.35 * s, 0, true);
    for (const [rx, rz] of [[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]]) {
      b.box(fireMat, x + rx * s, y + 1.1 * s, z + rz * s, 0.07 * s, 0.25 * s, 0.07 * s, 0, false);
    }
    b.box('lanternStone', x, y + 1.35 * s, z, 0.45 * s, 0.1 * s, 0.45 * s, 0, true);
    b.instance('unitSphere', 'lanternStone', x, y + 1.45 * s, z, 0.07 * s, 0.07 * s, 0.07 * s, 0, 0, 0, false);
  }
}

function addShojiScreen(b, x, y, z, w, h) {
  const grid = 4;
  const pw = w / grid;
  const ph = h / grid;

  for (let i = 0; i <= grid; i++) {
    const sx = x + (i - grid / 2) * pw;
    b.box('shojiFrame', sx, y + h / 2, z, 0.04, h, 0.04, 0, true);
  }
  for (let j = 0; j <= grid; j++) {
    const sy = y + j * ph;
    b.box('shojiFrame', x, sy, z, w, 0.04, 0.04, 0, true);
  }
  for (let i = 0; i < grid; i++) {
    for (let j = 0; j < grid; j++) {
      const sx = x + (i - grid / 2 + 0.5) * pw;
      const sy = y + (j + 0.5) * ph;
      b.box('shojiPaper', sx, sy, z, pw * 0.9, ph * 0.9, 0.02, 0, false);
    }
  }
}

function addEngawa(b, x, y, z, w, d) {
  b.box('deckWood', x, y + 0.03, z, w, 0.06, d, 0, true);
  for (const sx of [-w / 2 + 0.3, w / 2 - 0.3]) {
    b.box('sugi', x + sx, y - 0.15, z, 0.12, 0.3, d, 0, true);
  }
}

function addKawaraRoof(b, x, y, z, w, d, h, glazed = false) {
  const tileMat = glazed ? 'kawaraGlazed' : 'kawara';
  const ridgeMat = glazed ? 'kawaraGlazed' : 'kawaraDark';
  const slope = h / (d / 2);
  const segments = Math.max(4, Math.round(d / 0.6));
  const segD = d / segments;

  for (let i = 0; i < segments; i++) {
    const z0 = -d / 2 + i * segD;
    const z1 = z0 + segD;
    const midZ = (z0 + z1) / 2;
    const avgY = slope * (d / 2 - Math.abs(midZ));
    b.box(tileMat, x, y + avgY, z + midZ, w + 0.4, 0.12, segD + 0.1, 0, true);
    if (i % 3 === 0) {
      b.box(ridgeMat, x, y + avgY + 0.1, z + midZ, w + 0.5, 0.18, 0.18, 0, true);
    }
  }
  b.box(ridgeMat, x, y + h + 0.15, z, w + 0.6, 0.25, 0.35, 0, true);
  for (const sx of [-1, 1]) {
    b.instance(
      'unitCone',
      ridgeMat,
      x + sx * (w / 2 + 0.3),
      y + h + 0.4,
      z,
      0.5,
      0.6,
      0.5,
      -Math.PI / 2,
      0,
      0,
      false
    );
  }
}

function addThatchRoof(b, x, y, z, w, d, h) {
  const layers = Math.max(5, Math.round(h / 0.25));
  for (let layer = 0; layer < layers; layer++) {
    const t = layer / layers;
    const layerY = t * h;
    const layerD = d * (1 - t * 0.3);
    const layerW = w * (1 - t * 0.2);
    b.box('kaya', x, y + layerY, z, layerW + 0.3, 0.15, layerD + 0.3, 0, true);
  }
  b.box('bambooDark', x, y + h + 0.2, z, w + 0.5, 0.3, 0.4, 0, true);
  for (const sx of [-1, 1]) {
    b.instance(
      'unitCone',
      'bambooDark',
      x + sx * (w / 2 + 0.25),
      y + h + 0.4,
      z,
      0.4,
      0.5,
      0.4,
      -Math.PI / 2,
      0,
      0,
      false
    );
  }
}

function addBambooCulm(b, k, x, y, z, h, radius, variant = 'normal') {
  const culmMat =
    variant === 'dark' ? 'bambooDark' : variant === 'young' ? 'bambooYoung' : 'bamboo';
  const leafMat = variant === 'dark' ? 'bambooLeafDark' : 'bambooLeaf';

  // Single tapered hexagonal culm + periodic node rings (replaces 15-30 stacked boxes)
  b.instance('culmTapered', culmMat, x, y + h * 0.5, z, radius * 2, h, radius * 2, 0, k.rng() * Math.PI, 0, true);

  const nodeCount = Math.max(2, Math.floor(h / 1.2));
  for (let n = 1; n < nodeCount; n++) {
    const t = n / nodeCount;
    const ny = y + t * h;
    const nr = radius * (1 - t * 0.16) * 1.25;
    b.instance('unitCyl6', 'bambooDark', x, ny, z, nr * 2, 0.04, nr * 2, 0, 0, 0, false);
  }

  // Outward-angled branches connected cleanly from stalk node to foliage cluster
  const branchCount = 2 + Math.floor(k.rng() * 3);
  for (let br = 0; br < branchCount; br++) {
    const by = y + h * (0.38 + k.rng() * 0.45);
    const blen = (0.65 + k.rng() * 0.9) * (radius / 0.08);
    const ba = k.rng() * Math.PI * 2;
    const rise = blen * (0.25 + k.rng() * 0.35);
    const tipX = x + Math.cos(ba) * blen;
    const tipY = by + rise;
    const tipZ = z + Math.sin(ba) * blen;

    b.segment('unitCyl6', culmMat, x, by, z, tipX, tipY, tipZ, radius * 0.25, false);
    const leafR = (0.45 + k.rng() * 0.2) * (radius / 0.08);
    b.instance('unitIco', leafMat, tipX, tipY, tipZ, leafR, leafR * 0.75, leafR, 0, ba, 0, false);
  }

  // Canopy crown foliage (shadow-casting)
  const crownR = (0.75 + k.rng() * 0.25) * (radius / 0.08);
  b.instance('unitIco', leafMat, x, y + h + crownR * 0.45, z, crownR, crownR * 0.8, crownR, 0, k.rng() * Math.PI, 0, true);
}

function addGroundFerns(b, k, count, minR, maxR, scale = 1, rectW = 0, rectD = 0) {
  for (let i = 0; i < count; i++) {
    let fx;
    let fz;
    if (rectW > 0 && rectD > 0) {
      fx = (k.rng() - 0.5) * rectW;
      fz = (k.rng() - 0.5) * rectD;
    } else {
      const a = k.rng() * Math.PI * 2;
      const r = minR + k.rng() * (maxR - minR);
      fx = Math.cos(a) * r;
      fz = Math.sin(a) * r;
    }
    const fh = (0.3 + k.rng() * 0.35) * scale;
    const fw = (0.55 + k.rng() * 0.25) * scale;
    b.instance('unitCone', 'fern', fx, fh * 0.5, fz, fw, fh, fw, 0, k.rng() * Math.PI * 2, 0, false);
  }
}

// --- Prefab Builders ---------------------------------------------------------

export function prop_bamboo(row, k) {
  const { at, s = 1, ry = 0, variant = 'normal' } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Bamboo Cluster';
  k.parent.add(g);

  const b = createBatcher(k, g);
  const culmCount = 3 + Math.floor(k.rng() * 3);
  for (let i = 0; i < culmCount; i++) {
    const angle = (i / culmCount) * Math.PI * 2 + k.rng() * 0.3;
    const offset = (0.3 + k.rng() * 0.2) * s;
    const h = (4 + k.rng() * 3) * s;
    const radius = (0.04 + k.rng() * 0.015) * s;
    addBambooCulm(b, k, Math.cos(angle) * offset, 0, Math.sin(angle) * offset, h, radius, variant);
  }

  addGroundFerns(b, k, 5, 0.4 * s, 1.0 * s, s);
  b.flush();

  const boxes = [
    k.addSolidBox(x - 0.8 * s, x + 0.8 * s, baseY, baseY + 2.0 * s, z - 0.8 * s, z + 0.8 * s, 'bamboo_cluster', false),
  ];
  return { object: g, boxes };
}

export function bamboo_walk(row, k) {
  const { at, w = 3, d = 20, ry = 0, name } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Bamboo Walk';
  k.parent.add(g);

  const b = createBatcher(k, g);

  // Stepping stones & moss
  const stoneCount = Math.max(5, Math.round(d / 1.5));
  for (let i = 0; i < stoneCount; i++) {
    const t = (i + 0.5) / stoneCount;
    const sz = -d / 2 + t * d;
    const sx = (k.rng() - 0.5) * 0.3;
    const sw = 0.6 + k.rng() * 0.3;
    const sd = 0.4 + k.rng() * 0.2;
    b.box('steppingStone', sx, 0.06, sz, sw, 0.12, sd, 0, true);
    if (k.rng() > 0.6) {
      b.box('moss', sx, 0.125, sz, sw * 0.8, 0.02, sd * 0.8, 0, false);
    }
  }

  // Gravel bed
  b.box('gravel', 0, 0.02, 0, w + 1, 0.05, d, 0, false);

  // Bamboo lining both sides
  const lineCount = Math.max(8, Math.round(d / 2));
  for (const side of [-1, 1]) {
    for (let i = 0; i < lineCount; i++) {
      const t = (i + 0.5) / lineCount;
      const sz = -d / 2 + t * d;
      const sx = side * (w / 2 + 0.8 + k.rng() * 0.6);
      const h = 5 + k.rng() * 3;
      const variant = k.rng() > 0.8 ? 'dark' : 'normal';
      addBambooCulm(b, k, sx, 0, sz, h, 0.045 + k.rng() * 0.015, variant);
    }
  }

  // Yukimi stone lanterns along path
  for (let i = 0; i < 3; i++) {
    const t = (i + 1) / 4;
    const sz = -d / 2 + t * d;
    const side = i % 2 === 0 ? -1 : 1;
    addStoneLantern(b, side * (w / 2 + 1.5), 0.05, sz, 0.8, true, 'yukimi');
  }

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -w / 2 - 1, w / 2 + 1, baseY, baseY + 0.2, -d / 2, d / 2, 'bamboo_walk', true),
  ];
  return { object: g, boxes };
}

export function stone_stepping_path(row, k) {
  const { at, w = 1.2, d = 15, ry = 0, name, variant = 'ishi' } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Stepping Path';
  k.parent.add(g);

  const b = createBatcher(k, g);
  const stoneMat = variant === 'moss' ? 'ishiMoss' : 'steppingStone';

  b.box('gravel', 0, 0.02, 0, w + 0.5, 0.05, d, 0, false);

  const stoneCount = Math.max(6, Math.round(d / 1.2));
  for (let i = 0; i < stoneCount; i++) {
    const t = (i + 0.5) / stoneCount;
    const sz = -d / 2 + t * d;
    const sx = (k.rng() - 0.5) * 0.2;
    const sw = 0.5 + k.rng() * 0.3;
    const sd = 0.35 + k.rng() * 0.2;
    const rot = (k.rng() - 0.5) * 0.5;
    b.box(stoneMat, sx, 0.05, sz, sw, 0.1, sd, rot, true);
    if (k.rng() > 0.5) {
      b.box('moss', sx, 0.105, sz, sw * 0.8, 0.02, sd * 0.8, rot, false);
    }
  }

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -w / 2 - 0.3, w / 2 + 0.3, baseY, baseY + 0.15, -d / 2, d / 2, 'stepping_path', true),
  ];
  return { object: g, boxes };
}

export function prop_waterfall(row, k) {
  const { at, w = 4, h = 8, d = 2, ry = 0, name, flow = 1 } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Waterfall';
  k.parent.add(g);

  const b = createBatcher(k, g);

  // Rock face
  const rockLayers = Math.max(4, Math.round(h / 1.5));
  for (let layer = 0; layer < rockLayers; layer++) {
    const layerY = (layer / rockLayers) * h;
    const layerH = h / rockLayers;
    const layerW = w * (0.8 + k.rng() * 0.4);
    const layerD = d * (0.8 + k.rng() * 0.4);
    b.box('ishiMoss', 0, layerY + layerH / 2, 0, layerW, layerH, layerD, 0, true);
    if (k.rng() > 0.6) {
      b.box('moss', 0, layerY + layerH * 0.9, 0, layerW * 0.9, 0.05, layerD * 0.9, 0, false);
    }
  }

  // Waterfall streams & mist
  const mistMat = k.resolveMat({ hex: 0xe0f0ff, transparent: true, opacity: 0.3 });
  const streamCount = Math.max(2, Math.round((w / 1.5) * Math.max(0.5, flow)));
  for (let i = 0; i < streamCount; i++) {
    const sx = -w / 2 + (i + 0.5) * (w / streamCount) + (k.rng() - 0.5) * 0.5;
    const streamW = (0.3 + k.rng() * 0.2) * Math.sqrt(Math.max(0.25, flow));
    b.box('waterfall', sx, h / 2, d * 0.35, streamW, h, 0.2, 0, false);
    k.makeBox(g, streamW * 3, 1.5, 1.5, sx, 0.75, d * 0.5, mistMat, { cast: false });
  }

  // Pool at bottom
  const poolW = w + 2;
  const poolD = d + 3;
  b.box('waterDeep', 0, 0.3, d / 2 + 1, poolW, 0.6, poolD, 0, false);

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rx = Math.cos(a) * (poolW * 0.5 + 0.2);
    const rz = d / 2 + 1 + Math.sin(a) * (poolD * 0.5 + 0.2);
    b.box('ishiMoss', rx, 0.2, rz, 0.5 + k.rng() * 0.3, 0.3, 0.4 + k.rng() * 0.2, a + Math.PI / 2, true);
    if (k.rng() > 0.5) {
      b.box('moss', rx, 0.38, rz, 0.4, 0.04, 0.3, a + Math.PI / 2, false);
    }
  }

  for (let i = 0; i < 5; i++) {
    const sx = -poolW / 2 + 1 + k.rng() * (poolW - 2);
    const sz = d / 2 + 1 + k.rng() * (poolD - 2);
    b.box('ishiMoss', sx, 0.2, sz, 0.4 + k.rng() * 0.4, 0.4, 0.4 + k.rng() * 0.4, k.rng() * Math.PI, true);
  }

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -w / 2 - 1, w / 2 + 1, baseY, baseY + h + 1, -d / 2 - 1, d / 2 + 2, 'waterfall', false),
  ];
  return { object: g, boxes };
}

export function shrine(row, k) {
  const { at, w = 8, d = 10, h = 6, ry = 0, name } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z) + 0.2;

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Shinto Shrine';
  k.parent.add(g);

  const b = createBatcher(k, g);

  // Foundation stones
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 5; j++) {
      const sx = -w / 2 + 0.5 + (i * (w - 1)) / 3;
      const sz = -d / 2 + 0.5 + (j * (d - 1)) / 4;
      b.box('ishi', sx, 0.12, sz, 0.35, 0.25, 0.35, 0, true);
    }
  }

  // Raised floor & joists
  b.box('oakFloor', 0, 0.4, 0, w - 0.5, 0.15, d - 0.5, 0, true);
  for (let i = 0; i < 4; i++) {
    const sz = -d / 2 + 0.5 + (i * (d - 1)) / 3;
    b.box('sugi', 0, 0.32, sz, w - 0.5, 0.15, 0.12, 0, true);
  }

  // Main posts & beams
  for (const sx of [-w / 2 + 0.4, w / 2 - 0.4]) {
    for (const sz of [-d / 2 + 0.4, d / 2 - 0.4]) {
      b.box('hinoki', sx, (h + 0.5) / 2 + 0.4, sz, 0.18, h + 0.5, 0.18, 0, true);
    }
  }
  b.box('hinoki', 0, h + 0.5, -d / 2 + 0.5, w - 0.8, 0.2, 0.2, 0, true);
  b.box('hinoki', 0, h + 0.5, d / 2 - 0.5, w - 0.8, 0.2, 0.2, 0, true);
  b.box('hinoki', 0, h + 0.5, 0, 0.2, 0.2, d - 1, 0, true);

  // Walls (open front haiden)
  b.box('shikkui', 0, h / 2 + 0.4, -d / 2 + 0.5, w - 0.8, h - 0.5, 0.12, 0, true);
  b.box('shikkui', -w / 2 + 0.06, (h - 0.5) / 4 + 0.4, 0, 0.12, (h - 0.5) / 2, d - 2, 0, true);
  b.box('shikkui', w / 2 - 0.06, (h - 0.5) / 4 + 0.4, 0, 0.12, (h - 0.5) / 2, d - 2, 0, true);

  // Honden (inner sanctuary) & sacred mirror
  b.box('oakFloor', 0, 0.6, -d / 2 + 1.5, w - 2, 0.2, 2, 0, true);
  b.box('shikkui', 0, 1.35, -d / 2 + 1.5, w - 2.5, 1.5, 1.5, 0, true);
  b.box('goldLeaf', 0, 1.35, -d / 2 + 0.72, 0.6, 0.8, 0.05, 0, false);

  // Roof & extended front hisashi
  const roofH = 2.0;
  const roofW = w + 1.0;
  const roofD = d + 1.0;
  addKawaraRoof(b, 0, h + 0.5, 0, roofW, roofD, roofH, false);
  b.box('kawara', 0, h + 0.5 + roofH * 0.3, d / 2 - roofD * 0.2, roofW, 0.15, roofD * 0.4, 0, true);

  // Chigi (forked roof finials) & Katsuogi (ridge logs)
  for (const sx of [-1, 1]) {
    b.instance('unitCyl6', 'kawaraDark', sx * (roofW / 2 + 0.1), h + 0.5 + roofH + 0.2, -d / 2 + 0.5, 0.1, 0.8, 0.1, 0, 0, (Math.PI / 6) * sx, true);
    b.instance('unitCyl6', 'kawaraDark', sx * (roofW / 2 + 0.1), h + 0.5 + roofH + 0.2, d / 2 - 0.5, 0.1, 0.8, 0.1, 0, 0, (-Math.PI / 6) * sx, true);
  }
  for (let i = 0; i < 5; i++) {
    const sx = -roofW / 2 + 0.5 + (i * (roofW - 1)) / 4;
    b.box('kawaraDark', sx, h + 0.5 + roofH + 0.15, 0, 0.15, 0.15, roofD + 0.2, 0, true);
  }

  // Shimenawa & shide
  b.box('bambooDark', 0, h + 1.0, d / 2 - 0.3, w - 1, 0.08, 0.08, 0, false);
  for (let i = 0; i < 5; i++) {
    const sx = -w / 2 + 1 + (i * (w - 2)) / 4;
    b.box('shojiPaper', sx, h + 0.85, d / 2 - 0.3, 0.04, 0.3, 0.04, 0, false);
  }

  // Corner stone lanterns (now properly local to shrine group)
  addStoneLantern(b, -w / 2 + 1, 0.45, -d / 2 + 1.5, 0.9, true, 'kasuga');
  addStoneLantern(b, w / 2 - 1, 0.45, -d / 2 + 1.5, 0.9, true, 'kasuga');
  addStoneLantern(b, -w / 2 + 1, 0.45, d / 2 - 1.5, 0.9, true, 'yukimi');
  addStoneLantern(b, w / 2 - 1, 0.45, d / 2 - 1.5, 0.9, true, 'yukimi');

  // Offering box (saisenbako)
  b.box('wood', 0, 0.72, d / 2 - 1.8, 0.8, 0.5, 0.6, 0, true);
  b.box('goldLeaf', 0, 0.98, d / 2 - 1.8, 0.3, 0.04, 0.2, 0, false);

  b.flush();

  // Separate solid boxes so the open haiden floor is walkable
  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -w / 2, w / 2, baseY, baseY + 0.48, -d / 2, d / 2, 'shrine_floor', true),
    addRotatedSolidBox(k, x, z, ry, -w / 2, w / 2, baseY + 0.48, baseY + h + 2.5, -d / 2, -d / 2 + 2.3, 'shrine_honden', false),
    addRotatedSolidBox(k, x, z, ry, -w / 2, -w / 2 + 0.3, baseY + 0.48, baseY + h + 0.5, -d / 2, d / 2, 'shrine_wall', false),
    addRotatedSolidBox(k, x, z, ry, w / 2 - 0.3, w / 2, baseY + 0.48, baseY + h + 0.5, -d / 2, d / 2, 'shrine_wall', false),
  ];
  return { object: g, boxes };
}

export function tea_house(row, k) {
  const { at, w = 5, d = 6, h = 4, ry = 0, name } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z) + 0.15;

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Tea House';
  k.parent.add(g);

  const b = createBatcher(k, g);

  // Foundation
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      const sx = -w / 2 + 0.4 + (i * (w - 0.8)) / 2;
      const sz = -d / 2 + 0.4 + (j * (d - 0.8)) / 3;
      b.box('ishi', sx, 0.1, sz, 0.3, 0.2, 0.3, 0, true);
    }
  }

  // Tatami floor & grid lines
  b.box('tatami', 0, 0.3, 0, w - 0.4, 0.08, d - 0.4, 0, false);
  const tatamiW = (w - 0.4) / 3;
  const tatamiD = (d - 0.4) / 3;
  for (let i = 1; i < 3; i++) {
    const sx = -w / 2 + 0.2 + i * tatamiW;
    b.box('bambooDark', sx, 0.345, 0, 0.02, 0.01, d - 0.4, 0, false);
  }
  for (let j = 1; j < 3; j++) {
    const sz = -d / 2 + 0.2 + j * tatamiD;
    b.box('bambooDark', 0, 0.345, sz, w - 0.4, 0.01, 0.02, 0, false);
  }

  // Posts & beams
  for (const sx of [-w / 2 + 0.3, w / 2 - 0.3]) {
    for (const sz of [-d / 2 + 0.3, d / 2 - 0.3]) {
      b.box('sugi', sx, (h + 0.3) / 2 + 0.3, sz, 0.12, h + 0.3, 0.12, 0, true);
    }
  }
  b.box('sugi', 0, h + 0.3, -d / 2 + 0.4, w - 0.6, 0.15, 0.15, 0, true);
  b.box('sugi', 0, h + 0.3, d / 2 - 0.4, w - 0.6, 0.15, 0.15, 0, true);
  b.box('sugi', 0, h + 0.3, 0, 0.15, 0.15, d - 0.8, 0, true);

  // Back & side tsuchikabe walls + upper bamboo lattice
  b.box('tsuchikabe', 0, h / 2 + 0.3, -d / 2 + 0.4, w - 0.6, h - 0.3, 0.1, 0, true);
  for (let i = 0; i < 5; i++) {
    const sx = -w / 2 + 0.5 + (i * (w - 1)) / 4;
    b.box('bambooDark', sx, h - 0.5, -d / 2 + 0.46, 0.03, h - 1.5, 0.03, 0, false);
  }
  for (let j = 0; j < 3; j++) {
    const sy = h - 1.2 + j * 0.4;
    b.box('bambooDark', 0, sy, -d / 2 + 0.46, w - 1, 0.03, 0.03, 0, false);
  }
  b.box('tsuchikabe', -w / 2 + 0.35, h / 2 + 0.3, 0, 0.1, h - 0.3, d - 0.8, 0, true);
  b.box('tsuchikabe', w / 2 - 0.35, h / 2 + 0.3, 0, 0.1, h - 0.3, d - 0.8, 0, true);

  // Front shoji screens flanking central nijiriguchi crawling entrance without Z-fighting
  const doorW = 0.75;
  const sideScreenW = Math.max(0.8, (w - 0.8 - doorW) * 0.5);
  const screenOffsetX = (doorW + sideScreenW) * 0.5 + 0.04;
  addShojiScreen(b, -screenOffsetX, 0.34, d / 2 - 0.25, sideScreenW, h - 0.45);
  addShojiScreen(b, screenOffsetX, 0.34, d / 2 - 0.25, sideScreenW, h - 0.45);

  // Nijiriguchi crawling door
  b.box('sugi', 0, 0.34 + 0.38, d / 2 - 0.25, doorW, 0.76, 0.08, 0, true);
  b.box('tsuchikabe', 0, 0.34 + 0.38, d / 2 - 0.25, doorW - 0.12, 0.64, 0.09, 0, false);
  b.box('tsuchikabe', 0, 0.34 + 0.76 + (h - 1.21) * 0.5, d / 2 - 0.25, doorW, h - 1.21, 0.08, 0, true);

  // Front engawa veranda projecting outside the front wall
  addEngawa(b, 0, 0.3, d / 2 + 0.45, w - 0.4, 1.1);

  // Thatched roof
  addThatchRoof(b, 0, h + 0.3, 0.2, w + 0.6, d + 1.2, 1.8);

  // Tokonoma alcove, scroll & ikebana flower arrangement
  b.box('woodLight', 0, 0.34 + 0.75, -d / 2 + 0.55, 1.2, 1.5, 0.15, 0, true);
  b.box('shojiPaper', 0, 0.34 + 0.85, -d / 2 + 0.64, 0.6, 1.0, 0.02, 0, false);
  b.instance('unitCyl8', 'bambooDark', 0.38, 0.34 + 0.22, -d / 2 + 0.68, 0.14, 0.4, 0.14, 0, 0, 0, false);
  k.makeMesh(
    g,
    getSharedGeos(k.THREE).unitSphere,
    k.resolveMat({ hex: 0xffb7c5, roughness: 0.8 }),
    0.38,
    0.34 + 0.48,
    -d / 2 + 0.68,
    { s: 0.12 }
  );

  // Sunken hearth (ro)
  b.box('carbon', 0, 0.345, 0, 0.6, 0.03, 0.6, 0, false);
  b.box('steelDull', 0, 0.365, 0, 0.4, 0.02, 0.4, 0, false);

  // Oribe lantern & tsukubai basin outside entrance
  addStoneLantern(b, -w / 2 + 0.6, 0, d / 2 + 1.3, 0.7, true, 'oribe');
  b.box('ishi', w / 2 - 0.8, 0.12, d / 2 + 1.3, 0.6, 0.25, 0.6, 0, true);
  b.box('waterClear', w / 2 - 0.8, 0.26, d / 2 + 1.3, 0.35, 0.06, 0.35, 0, false);
  b.box('bamboo', w / 2 - 1.1, 0.45, d / 2 + 1.3, 0.06, 0.6, 0.06, 0, true);
  b.box('bamboo', w / 2 - 0.95, 0.75, d / 2 + 1.3, 0.3, 0.06, 0.06, 0, true);

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -w / 2, w / 2, baseY, baseY + 0.36, -d / 2, d / 2 + 1.0, 'tea_house_floor', true),
    addRotatedSolidBox(k, x, z, ry, -w / 2, w / 2, baseY + 0.36, baseY + h + 2, -d / 2, d / 2 - 0.2, 'tea_house', false),
  ];
  return { object: g, boxes };
}

export function prop_torii(row, k) {
  const { at, s = 1, ry = 0, color = 'vermillion' } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Torii Gate';
  k.parent.add(g);

  const b = createBatcher(k, g);
  addTorii(b, 0, 0, 0, s, color);
  b.flush();

  // Solid boxes only on the two pillars and top lintel so players can pass through the gate
  const halfSpan = 1.6 * s;
  const pillarHalf = 0.3 * s;
  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -halfSpan - pillarHalf, -halfSpan + pillarHalf, baseY, baseY + 4.0 * s, -0.4 * s, 0.4 * s, 'torii_pillar', false),
    addRotatedSolidBox(k, x, z, ry, halfSpan - pillarHalf, halfSpan + pillarHalf, baseY, baseY + 4.0 * s, -0.4 * s, 0.4 * s, 'torii_pillar', false),
    addRotatedSolidBox(k, x, z, ry, -2.0 * s, 2.0 * s, baseY + 2.6 * s, baseY + 4.05 * s, -0.4 * s, 0.4 * s, 'torii_lintel', false),
  ];
  return { object: g, boxes };
}

export function prop_stone_lantern(row, k) {
  const { at, s = 1, ry = 0, lit = true, style = 'kasuga' } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Stone Lantern';
  k.parent.add(g);

  const b = createBatcher(k, g);
  addStoneLantern(b, 0, 0, 0, s, lit, style);
  b.flush();

  const boxes = [
    k.addSolidBox(x - 0.4 * s, x + 0.4 * s, baseY, baseY + 2.4 * s, z - 0.4 * s, z + 0.4 * s, 'stone_lantern', false),
  ];
  return { object: g, boxes };
}

export function bamboo_fence(row, k) {
  const { at, w = 8, h = 1.8, ry = 0, name, style = 'takeyarai' } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Bamboo Fence';
  k.parent.add(g);

  const b = createBatcher(k, g);

  if (style === 'takeyarai') {
    const postCount = Math.max(4, Math.round(w / 1.5));
    const spanW = w / postCount;
    for (let i = 0; i <= postCount; i++) {
      const sx = -w / 2 + i * spanW;
      b.box('bambooDark', sx, (h + 0.3) / 2, 0, 0.1, h + 0.3, 0.1, 0, true);
      if (i < postCount) {
        const slatCount = Math.max(4, Math.round(spanW / 0.08));
        for (let sIdx = 0; sIdx < slatCount; sIdx++) {
          const bx = sx + ((sIdx + 0.5) * spanW) / slatCount;
          b.box('bamboo', bx, h / 2, 0, 0.06, h, 0.04, 0, true);
        }
      }
    }
    for (let r = 0; r < 3; r++) {
      const ropeY = h * (0.2 + r * 0.3);
      b.box('bambooDark', 0, ropeY, 0, w, 0.04, 0.06, 0, false);
    }
  } else if (style === 'kenninji') {
    const panelCount = Math.max(3, Math.round(w / 2));
    const cellW = w / panelCount;
    const panelW = cellW * 0.9;
    for (let i = 0; i < panelCount; i++) {
      const sx = -w / 2 + (i + 0.5) * cellW;
      for (let v = 0; v < 8; v++) {
        const vy = ((v + 0.5) * h) / 8;
        b.box('bamboo', sx, vy, 0, panelW, 0.04, 0.04, 0, true);
      }
      for (let v = 0; v < 6; v++) {
        const vx = -panelW / 2 + ((v + 0.5) * panelW) / 6;
        b.box('bamboo', sx + vx, h / 2, 0, 0.04, h, 0.04, 0, true);
      }
      b.box('bambooDark', sx, 0.04, 0, panelW + 0.1, 0.08, 0.08, 0, true);
      b.box('bambooDark', sx, h, 0, panelW + 0.1, 0.08, 0.08, 0, true);
      b.box('bambooDark', sx - panelW / 2, h / 2, 0, 0.08, h, 0.08, 0, true);
      b.box('bambooDark', sx + panelW / 2, h / 2, 0, 0.08, h, 0.08, 0, true);
    }
  } else {
    // Yotsume-gaki (four-eye lattice fence)
    const postCount = Math.max(3, Math.round(w / 2));
    for (let i = 0; i <= postCount; i++) {
      const sx = -w / 2 + (i * w) / postCount;
      b.box('bambooDark', sx, (h + 0.4) / 2, 0, 0.12, h + 0.4, 0.12, 0, true);
    }
    b.box('bambooDark', 0, 0.3, 0, w, 0.08, 0.08, 0, true);
    b.box('bambooDark', 0, h / 2, 0, w, 0.08, 0.08, 0, true);
    b.box('bambooDark', 0, h - 0.3, 0, w, 0.08, 0.08, 0, true);

    const battenCount = Math.max(4, Math.round(w / 0.15));
    for (let i = 0; i < battenCount; i++) {
      const sx = -w / 2 + ((i + 0.5) * w) / battenCount;
      b.box('bamboo', sx, h / 2, 0, 0.04, h - 0.6, 0.04, 0, true);
    }
  }

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -w / 2, w / 2, baseY, baseY + h + 0.2, -0.2, 0.2, 'bamboo_fence', true),
  ];
  return { object: g, boxes };
}

export function prop_tsukubai(row, k) {
  const { at, s = 1, ry = 0 } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Tsukubai';
  k.parent.add(g);

  const b = createBatcher(k, g);

  // Basin & water
  b.box('ishi', 0, 0.15 * s, 0, 0.8 * s, 0.3 * s, 0.8 * s, 0, true);
  b.box('waterClear', 0, 0.32 * s, 0, 0.5 * s, 0.06 * s, 0.5 * s, 0, false);
  if (k.rng() > 0.5) {
    b.box('moss', 0, 0.355 * s, 0, 0.4 * s, 0.02 * s, 0.4 * s, 0, false);
  }

  // Surrounding stones (mae-ishi, yoko-ishi, ushiro-ishi)
  b.box('ishi', 0, 0.05 * s, 0.9 * s, 0.5 * s, 0.1 * s, 0.4 * s, 0, true);
  b.box('ishi', -0.8 * s, 0.05 * s, 0.3 * s, 0.4 * s, 0.1 * s, 0.3 * s, 0, true);
  b.box('ishi', 0.8 * s, 0.05 * s, 0.3 * s, 0.4 * s, 0.1 * s, 0.3 * s, 0, true);
  b.box('ishi', 0, 0.05 * s, -0.9 * s, 0.5 * s, 0.1 * s, 0.4 * s, 0, true);

  // Kakei bamboo pipe & hishaku ladle
  b.box('bamboo', -0.5 * s, 0.5 * s, -0.3 * s, 0.06 * s, 0.8 * s, 0.06 * s, 0, true);
  b.box('bamboo', -0.35 * s, 0.9 * s, -0.3 * s, 0.3 * s, 0.06 * s, 0.06 * s, 0, true);
  b.box('bambooDark', -0.35 * s, 0.9 * s, -0.22 * s, 0.04 * s, 0.04 * s, 0.2 * s, 0, false);

  b.box('bamboo', 0.25 * s, 0.36 * s, 0.1 * s, 0.04 * s, 0.04 * s, 0.45 * s, 0.2, false);
  b.instance('unitCyl8', 'bamboo', 0.29 * s, 0.38 * s, 0.3 * s, 0.12 * s, 0.08 * s, 0.12 * s, 0, 0, 0, false);

  // Stone lantern behind basin (toro-ishi)
  addStoneLantern(b, 0, 0, -1.5 * s, 0.7 * s, true, 'yukimi');

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -1.0 * s, 1.0 * s, baseY, baseY + 1.2 * s, -1.9 * s, 1.15 * s, 'tsukubai', false),
  ];
  return { object: g, boxes };
}

export function prop_shishi_odoshi(row, k) {
  const { at, s = 1, ry = 0 } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Shishi-odoshi';
  k.parent.add(g);

  const b = createBatcher(k, g);
  const armL = 1.2 * s;

  b.box('bambooDark', 0, 0.75 * s, 0, 0.1 * s, 1.5 * s, 0.1 * s, 0, true);
  b.segment('unitCyl8', 'bamboo', 0, 1.05 * s, -0.3 * s, 0, 0.92 * s, armL, 0.045 * s, true);
  b.instance('unitCyl8', 'bamboo', 0, 0.92 * s, armL + 0.1 * s, 0.2 * s, 0.3 * s, 0.2 * s, Math.PI / 2 - 0.1, 0, 0, true);
  b.box('ishi', 0, 1.05 * s, -0.3 * s, 0.15 * s, 0.15 * s, 0.15 * s, 0, true);
  b.box('bambooDark', -0.4 * s, 0.6 * s, -0.2 * s, 0.05 * s, 0.8 * s, 0.05 * s, 0, true);
  b.box('bambooDark', -0.25 * s, 1.0 * s, -0.2 * s, 0.3 * s, 0.05 * s, 0.05 * s, 0, true);
  b.box('ishi', 0, 0.1 * s, armL + 0.3 * s, 0.5 * s, 0.2 * s, 0.5 * s, 0, true);
  b.box('waterClear', 0, 0.22 * s, armL + 0.3 * s, 0.3 * s, 0.05 * s, 0.3 * s, 0, false);
  b.box('ishi', 0, 0.08 * s, armL - 0.1 * s, 0.2 * s, 0.15 * s, 0.2 * s, 0, true);

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -0.5 * s, 0.5 * s, baseY, baseY + 1.5 * s, -0.5 * s, 1.8 * s, 'shishi_odoshi', false),
  ];
  return { object: g, boxes };
}

export function bamboo_forest(row, k) {
  const { at, w = 30, d = 30, ry = 0, name, density = 1 } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Bamboo Forest';
  k.parent.add(g);

  const b = createBatcher(k, g);

  // Ground cover
  b.box('gravel', 0, 0.02, 0, w, 0.05, d, 0, false);

  // Instanced bamboo grove
  const clusterCount = Math.round(20 * density);
  for (let c = 0; c < clusterCount; c++) {
    const cx = (k.rng() - 0.5) * w * 0.9;
    const cz = (k.rng() - 0.5) * d * 0.9;
    const culmCount = 4 + Math.floor(k.rng() * 5);
    const roll = k.rng();
    const variant = roll > 0.85 ? 'dark' : roll > 0.78 ? 'young' : 'normal';

    for (let i = 0; i < culmCount; i++) {
      const angle = (i / culmCount) * Math.PI * 2 + k.rng() * 0.4;
      const offset = 0.25 + k.rng() * 0.3;
      const bx = cx + Math.cos(angle) * offset;
      const bz = cz + Math.sin(angle) * offset;
      const h = 6 + k.rng() * 5;
      const radius = 0.04 + k.rng() * 0.015;
      addBambooCulm(b, k, bx, 0, bz, h, radius, variant);
    }
  }

  // Instanced ground ferns & batched moss patches
  addGroundFerns(b, k, Math.round(30 * density), 0, 0, 1.0, w * 0.95, d * 0.95);

  const mossCount = Math.round(15 * density);
  for (let i = 0; i < mossCount; i++) {
    const mx = (k.rng() - 0.5) * w * 0.9;
    const mz = (k.rng() - 0.5) * d * 0.9;
    b.box('moss', mx, 0.045, mz, 0.5 + k.rng() * 1.0, 0.02, 0.5 + k.rng() * 1.0, k.rng() * Math.PI, false);
  }

  // Scattered stone lanterns
  for (let i = 0; i < Math.round(3 * density); i++) {
    const lx = (k.rng() - 0.5) * w * 0.8;
    const lz = (k.rng() - 0.5) * d * 0.8;
    addStoneLantern(b, lx, 0.05, lz, 0.7 + k.rng() * 0.3, true, k.rng() > 0.5 ? 'kasuga' : 'yukimi');
  }

  // Optional small hokora shrine in clearing
  if (density > 0.8 && k.rng() > 0.7) {
    const sx = (k.rng() - 0.5) * w * 0.3;
    const sz = (k.rng() - 0.5) * d * 0.3;
    b.box('shikkui', sx, 0.75, sz, 1.2, 1.5, 1.2, 0, true);
    addKawaraRoof(b, sx, 1.5, sz, 1.5, 1.5, 0.8, false);
    addStoneLantern(b, sx - 0.9, 0.05, sz, 0.6, true, 'oribe');
    addStoneLantern(b, sx + 0.9, 0.05, sz, 0.6, true, 'oribe');
  }

  b.flush();

  const boxes = [
    addRotatedSolidBox(k, x, z, ry, -w / 2, w / 2, baseY, baseY + 0.5, -d / 2, d / 2, 'bamboo_forest', false),
  ];
  return { object: g, boxes };
}

export function bamboo_cluster(row, k) {
  const { at, s = 1, ry = 0, count = 5 } = row;
  const x = at[0];
  const z = at[1];
  const baseY = row.baseY !== undefined ? row.baseY : terrainH(x, z);

  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Bamboo Cluster';
  k.parent.add(g);

  const b = createBatcher(k, g);
  const culmCount = Math.max(3, Math.round(count));

  for (let i = 0; i < culmCount; i++) {
    const angle = (i / culmCount) * Math.PI * 2 + k.rng() * 0.3;
    const offset = (0.3 + k.rng() * 0.2) * s;
    const h = (5 + k.rng() * 4) * s;
    const variant = k.rng() > 0.8 ? 'dark' : 'normal';
    const radius = (0.04 + k.rng() * 0.015) * s;
    addBambooCulm(b, k, Math.cos(angle) * offset, 0, Math.sin(angle) * offset, h, radius, variant);
  }

  addGroundFerns(b, k, 4, 0.5 * s, 1.1 * s, s);
  b.flush();

  const boxes = [
    k.addSolidBox(x - 1.0 * s, x + 1.0 * s, baseY, baseY + 2.5 * s, z - 1.0 * s, z + 1.0 * s, 'bamboo_cluster', false),
  ];
  return { object: g, boxes };
}

// Export all builders
export const JP_BAMBOO_BUILDERS = {
  prop_bamboo,
  bamboo_walk,
  stone_stepping_path,
  prop_waterfall,
  shrine,
  tea_house,
  prop_torii,
  prop_stone_lantern,
  bamboo_fence,
  prop_tsukubai,
  prop_shishi_odoshi,
  bamboo_forest,
  bamboo_cluster,
};

export default JP_BAMBOO_BUILDERS;
