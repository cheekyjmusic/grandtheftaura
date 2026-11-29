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
import {
  makeMat, makeBox, makeMesh,
  addSolidBox, resolveMat, groundMat
} from '../worldkit.js';

const colorToHex = (c) => typeof c === 'number' ? c : parseInt(String(c).replace('#', ''), 16) || 0x888888;

// Local batching helpers (worldkit.js doesn't export these)
function makeBoxBatcher(THREE, material) {
  const matrices = [];
  return {
    add(x, y, z, w, h, d, ry = 0) {
      const m = new THREE.Matrix4();
      m.compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
        new THREE.Vector3(w, h, d)
      );
      matrices.push(m);
    },
    flush(parent, opts = {}) {
      if (!matrices.length) return null;
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mesh = new THREE.InstancedMesh(geo, material, matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = !!opts.cast;
      mesh.receiveShadow = !!opts.recv;
      if (opts.name) mesh.userData.studioName = opts.name;
      parent.add(mesh);
      matrices.length = 0;
      return mesh;
    }
  };
}

function flushInstances(THREE, parent, geometry, material, transforms, opts = {}) {
  if (!transforms.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
  transforms.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = !!opts.cast;
  mesh.receiveShadow = !!opts.recv;
  if (opts.name) mesh.userData.studioName = opts.name;
  parent.add(mesh);
  return mesh;
}

import { terrainH } from '../state.js';

// --- Material palette (cached by worldKit via resolveMat) --------------------
const MATS = {
  // Bamboo
  bamboo:       { hex: 0x8fbc8f, texType: 'bamboo', repeatX: 1, repeatY: 6, roughness: 0.6 },
  bambooDark:   { hex: 0x5a7d5a, texType: 'bamboo', repeatX: 1, repeatY: 6, roughness: 0.65 },
  bambooYoung:  { hex: 0xa8d5a8, texType: 'bamboo', repeatX: 1, repeatY: 8, roughness: 0.55 },
  bambooDead:   { hex: 0x8a7d5a, texType: 'bamboo', repeatX: 1, repeatY: 4, roughness: 0.7 },

  // Wood
  hinoki:       { hex: 0xc9b896, texType: 'wood', repeatX: 2, repeatY: 4, roughness: 0.7 },
  sugi:         { hex: 0xb8956a, texType: 'wood', repeatX: 2, repeatY: 3, roughness: 0.75 },
  kiri:         { hex: 0xd4c4a8, texType: 'wood', repeatX: 3, repeatY: 2, roughness: 0.8 },
  cedar:        { hex: 0x8b6b4a, texType: 'wood', repeatX: 2, repeatY: 3, roughness: 0.7 },

  // Roof
  kawara:       { hex: 0x8b3a2a, texType: 'kawara', repeatX: 4, repeatY: 2, roughness: 0.6, bumpScale: 0.03 },
  kawaraDark:   { hex: 0x5c2a1a, texType: 'kawara', repeatX: 4, repeatY: 2, roughness: 0.65, bumpScale: 0.03 },
  kawaraGlazed: { hex: 0x2d5a27, texType: 'kawara', repeatX: 4, repeatY: 2, roughness: 0.4, metalness: 0.2, bumpScale: 0.03 },
  hiwada:       { hex: 0x6b4423, texType: 'hiwada', repeatX: 3, repeatY: 1, roughness: 0.8 },
  kaya:         { hex: 0x8a7d4a, texType: 'thatch', repeatX: 4, repeatY: 2, roughness: 0.9 },

  // Stone
  ishi:         { hex: 0x6b6b6b, texType: 'stone', repeatX: 3, repeatY: 3, roughness: 0.9 },
  ishiMoss:     { hex: 0x5a6b4a, texType: 'stone', repeatX: 3, repeatY: 3, roughness: 0.95 },
  ishiWeathered:{ hex: 0x7a7a7a, texType: 'stone', repeatX: 2, repeatY: 2, roughness: 0.9 },
  steppingStone:{ hex: 0x7a7a7a, texType: 'stone', repeatX: 2, repeatY: 2, roughness: 0.9 },
  lanternStone: { hex: 0x5a5a5a, texType: 'stone', repeatX: 1, repeatY: 2, roughness: 0.9 },

  // Walls & plaster
  shikkui:      { hex: 0xf0ebe0, texType: 'plaster', repeatX: 6, repeatY: 4, roughness: 0.9 },
  shikkuiDark:  { hex: 0xd8d0c0, texType: 'plaster', repeatX: 6, repeatY: 4, roughness: 0.85 },
  tsuchikabe:   { hex: 0xb8956a, texType: 'earth', repeatX: 4, repeatY: 3, roughness: 0.95 },
  namako:       { hex: 0x3d4a3d, texType: 'namako', repeatX: 8, repeatY: 2, roughness: 0.7 },

  // Accents
  vermillion:   { hex: 0xe6392e, roughness: 0.5 },
  vermillionDark:{ hex: 0xb82a1e, roughness: 0.55 },
  goldLeaf:     { hex: 0xffd700, metalness: 0.8, roughness: 0.2 },
  copper:       { hex: 0xb87333, metalness: 0.7, roughness: 0.35 },
  copperPatina: { hex: 0x5a8a7a, metalness: 0.4, roughness: 0.5 },

  // Nature
  moss:         { hex: 0x4a6b3a, roughness: 0.98, flatShading: true },
  fern:         { hex: 0x2d6b2d, roughness: 0.9, flatShading: true },
  bambooLeaf:   { hex: 0x6ab04c, roughness: 0.85, flatShading: true },
  bambooLeafDark:{ hex: 0x4a7d4a, roughness: 0.85, flatShading: true },

  // Water
  waterClear:   { hex: 0x2aa8d8, metalness: 0.05, roughness: 0.9, transparent: true, opacity: 0.6 },
  waterDeep:    { hex: 0x1a3a5a, metalness: 0.05, roughness: 0.9, transparent: true, opacity: 0.8 },
  waterfall:    { hex: 0xe0f0ff, metalness: 0.1, roughness: 0.8, transparent: true, opacity: 0.7, emissive: 0x88ccff, emissiveIntensity: 0.3 },

  // Ground
  gravel:       { hex: 0xb8a898, texType: 'gravel', repeatX: 8, repeatY: 8, roughness: 0.95 },
  sand:         { hex: 0xe8d3a2, texType: 'sand', repeatX: 6, repeatY: 6, roughness: 0.96 },
  dirt:         { hex: 0x8a7a58, texType: 'dirt', repeatX: 4, repeatY: 4, roughness: 0.95 },

  // Paper & fabric
  shojiPaper:   { hex: 0xf5f0e1, texType: 'shoji', repeatX: 1, repeatY: 1, roughness: 0.95, transparent: true, opacity: 0.85 },
  shojiFrame:   { hex: 0x8b7355, texType: 'wood', repeatX: 1, repeatY: 8, roughness: 0.7 },
  norenWhite:   { hex: 0xf5f0e1, texType: 'fabric', roughness: 0.9 },
  norenIndigo:  { hex: 0x1a2a5a, texType: 'fabric', roughness: 0.92 },

  // Lantern fire
  lanternFire:  { hex: 0xffaa00, emissive: 0xff6600, emissiveIntensity: 1.2 },
};

// Register materials
for (const [name, spec] of Object.entries(MATS)) {
  resolveMat(name, spec);
}

// --- Helper functions --------------------------------------------------------

function torii(k, x, y, z, scale = 1, color = 'vermillion', ry = 0) {
  const m = k.resolveMat(color);
  const w = 3.2 * scale, h = 3.8 * scale, d = 0.3 * scale;
  const hashira = 0.35 * scale, kasagi = 0.45 * scale, nuki = 0.25 * scale;
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);

  // Hashira (pillars) - slightly tapered
  for (const sx of [-1, 1]) {
    k.makeBox(g, hashira, h, hashira, sx * w / 2, h / 2, 0, m, { cast: true });
    // Base stone (kamebara)
    k.makeBox(g, hashira * 1.6, 0.3 * scale, hashira * 1.6, sx * w / 2, 0.15 * scale, 0, k.resolveMat('ishi'), { cast: true });
  }
  // Kasagi (top lintel) - curved ends
  k.makeBox(g, w + hashira * 2, kasagi, d + hashira, 0, h, 0, m, { cast: true });
  // Nuki (second lintel)
  k.makeBox(g, w + hashira, nuki, d, 0, h * 0.72, 0, m, { cast: true });
  // Shimaki (tie beam)
  k.makeBox(g, w, nuki * 0.7, d, 0, h * 0.55, 0, m, { cast: true });
  // Gakuzuka (name plate area)
  k.makeBox(g, w * 0.6, 0.4 * scale, 0.05, 0, h * 0.85, d / 2 + 0.03, k.resolveMat('goldLeaf'));

  return g;
}

function stoneLantern(k, x, y, z, scale = 1, lit = true, style = 'kasuga') {
  const mStone = k.resolveMat('lanternStone');
  const mFire = k.resolveMat('lanternFire');
  const s = scale;
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  k.parent.add(g);

  if (style === 'kasuga') {
    // Kasuga-doro (pedestal lantern)
    // Base (kiso)
    k.makeBox(g, 0.6 * s, 0.25 * s, 0.6 * s, 0, 0.125 * s, 0, mStone, { cast: true });
    // Post (sao) - hexagonal
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      k.makeBox(g, 0.08 * s, 1.3 * s, 0.08 * s, Math.cos(a) * 0.15 * s, 0.9 * s, Math.sin(a) * 0.15 * s, mStone, { cast: true, r: [0, a, 0] });
    }
    // Platform (chudai)
    k.makeBox(g, 0.55 * s, 0.1 * s, 0.55 * s, 0, 1.55 * s, 0, mStone, { cast: true });
    // Fire box (hibukuro)
    k.makeBox(g, 0.35 * s, 0.45 * s, 0.35 * s, 0, 1.85 * s, 0, mStone, { cast: true });
    // Openings
    for (const [rx, rz] of [[0.18, 0], [-0.18, 0], [0, 0.18], [0, -0.18]]) {
      k.makeBox(g, 0.08 * s, 0.3 * s, 0.08 * s, rx * s, 1.85 * s, rz * s, lit ? mFire : mStone);
    }
    // Roof (kasa) - hexagonal
    k.makeMesh(g, new k.THREE.CylinderGeometry(0.3 * s, 0.35 * s, 0.15 * s, 6), mStone, 0, 2.15 * s, 0, { cast: true });
    // Jewel (houju)
    k.makeMesh(g, new k.THREE.SphereGeometry(0.08 * s, 8, 6), mStone, 0, 2.28 * s, 0, { cast: true });
  } else if (style === 'yukimi') {
    // Yukimi-doro (snow-viewing lantern) - low, wide roof
    k.makeBox(g, 0.5 * s, 0.2 * s, 0.5 * s, 0, 0.1 * s, 0, mStone, { cast: true });
    k.makeBox(g, 0.12 * s, 0.8 * s, 0.12 * s, 0, 0.5 * s, 0, mStone, { cast: true });
    k.makeBox(g, 0.4 * s, 0.08 * s, 0.4 * s, 0, 0.95 * s, 0, mStone, { cast: true });
    k.makeBox(g, 0.3 * s, 0.35 * s, 0.3 * s, 0, 1.2 * s, 0, mStone, { cast: true });
    for (const [rx, rz] of [[0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]]) {
      k.makeBox(g, 0.06 * s, 0.2 * s, 0.06 * s, rx * s, 1.2 * s, rz * s, lit ? mFire : mStone);
    }
    k.makeMesh(g, new k.THREE.CylinderGeometry(0.4 * s, 0.5 * s, 0.12 * s, 6), mStone, 0, 1.45 * s, 0, { cast: true });
    k.makeMesh(g, new k.THREE.SphereGeometry(0.06 * s, 8, 6), mStone, 0, 1.55 * s, 0, { cast: true });
  } else {
    // Oribe-doro (buried lantern) - no base
    k.makeBox(g, 0.15 * s, 1.0 * s, 0.15 * s, 0, 0.5 * s, 0, mStone, { cast: true });
    k.makeBox(g, 0.35 * s, 0.4 * s, 0.35 * s, 0, 1.1 * s, 0, mStone, { cast: true });
    for (const [rx, rz] of [[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]]) {
      k.makeBox(g, 0.07 * s, 0.25 * s, 0.07 * s, rx * s, 1.1 * s, rz * s, lit ? mFire : mStone);
    }
    k.makeBox(g, 0.45 * s, 0.1 * s, 0.45 * s, 0, 1.35 * s, 0, mStone, { cast: true });
    k.makeMesh(g, new k.THREE.SphereGeometry(0.07 * s, 8, 6), mStone, 0, 1.45 * s, 0, { cast: true });
  }

  return g;
}

function noren(k, x, y, z, w, h, color = 'norenWhite', ry = 0) {
  const m = k.resolveMat(color);
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);

  const strips = 5;
  for (let i = 0; i < strips; i++) {
    const sx = (i - (strips - 1) / 2) * (w / strips);
    const stripH = h * (0.85 + k.rng() * 0.15);
    k.makeBox(g, w / strips * 0.9, stripH, 0.04, sx, stripH / 2, 0, m, { cast: true });
  }
  // Rod
  k.makeBox(g, w, 0.04, 0.04, 0, h + 0.08, 0, k.resolveMat('bambooDark'), { cast: true });
  return g;
}

function shojiScreen(k, x, y, z, w, h, ry = 0) {
  const mFrame = k.resolveMat('shojiFrame');
  const mPaper = k.resolveMat('shojiPaper');
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);

  const grid = 4;
  const pw = w / grid, ph = h / grid;
  // Frame grid
  for (let i = 0; i <= grid; i++) {
    const sx = (i - grid / 2) * pw;
    k.makeBox(g, 0.04, h, 0.04, sx, h / 2, 0, mFrame);
  }
  for (let j = 0; j <= grid; j++) {
    const sy = j * ph;
    k.makeBox(g, w, 0.04, 0.04, 0, sy, 0, mFrame);
  }
  // Paper panels
  for (let i = 0; i < grid; i++) {
    for (let j = 0; j < grid; j++) {
      const sx = (i - grid / 2 + 0.5) * pw;
      const sy = (j + 0.5) * ph;
      k.makeBox(g, pw * 0.9, ph * 0.9, 0.02, sx, sy, 0, mPaper);
    }
  }
  return g;
}

function engawa(k, x, y, z, w, d, ry = 0) {
  const m = k.resolveMat('sugi');
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Deck boards
  k.makeBox(g, w, 0.06, d, 0, 0.03, 0, m, { cast: true, recv: true });
  // Support beams
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    k.makeBox(g, 0.12, 0.3, d, sx, 0.15, 0, m, { cast: true });
  }
  return g;
}

function kawaraRoof(k, x, y, z, w, d, h, ry = 0, glazed = false) {
  const m = k.resolveMat(glazed ? 'kawaraGlazed' : 'kawara');
  const mRidge = k.resolveMat(glazed ? 'kawaraGlazed' : 'kawaraDark');
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);

  const slope = h / (d / 2);
  const segments = Math.max(4, Math.round(d / 0.6));
  const segD = d / segments;

  for (let i = 0; i < segments; i++) {
    const z0 = -d / 2 + i * segD;
    const z1 = z0 + segD;
    const y0 = slope * (d / 2 - Math.abs(z0 + segD / 2));
    const y1 = slope * (d / 2 - Math.abs(z1 - segD / 2));
    const avgY = (y0 + y1) / 2;
    k.makeBox(g, w + 0.4, 0.12, segD + 0.1, 0, avgY, (z0 + z1) / 2, m, { cast: true });
    if (i % 3 === 0) {
      k.makeBox(g, w + 0.5, 0.18, 0.18, 0, avgY + 0.1, (z0 + z1) / 2, mRidge, { cast: true });
    }
  }
  // Ridge cap
  k.makeBox(g, w + 0.6, 0.25, 0.35, 0, h + 0.15, 0, mRidge, { cast: true });
  // Onigawara (ridge-end ornaments)
  for (const sx of [-1, 1]) {
    k.makeMesh(g, new k.THREE.ConeGeometry(0.25, 0.6, 6), mRidge, sx * (w / 2 + 0.3), h + 0.4, 0, { cast: true, r: [-Math.PI/2, 0, 0] });
  }

  return g;
}

function thatchRoof(k, x, y, z, w, d, h, ry = 0) {
  const m = k.resolveMat('kaya');
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);

  const slope = h / (d / 2);
  const layers = Math.max(5, Math.round(h / 0.25));
  
  for (let layer = 0; layer < layers; layer++) {
    const layerY = (layer / layers) * h;
    const layerD = d * (1 - layer / layers * 0.3);
    const layerW = w * (1 - layer / layers * 0.2);
    k.makeBox(g, layerW + 0.3, 0.15, layerD + 0.3, 0, layerY, 0, m, { cast: true });
  }
  // Ridge
  k.makeBox(g, w + 0.5, 0.3, 0.4, 0, h + 0.2, 0, k.resolveMat('bambooDark'), { cast: true });
  // Ridge ornaments
  for (const sx of [-1, 1]) {
    k.makeMesh(g, new k.THREE.ConeGeometry(0.2, 0.5, 6), k.resolveMat('bambooDark'), sx * (w / 2 + 0.25), h + 0.4, 0, { cast: true, r: [-Math.PI/2, 0, 0] });
  }

  return g;
}

function bambooGrove(k, centerX, centerZ, radius, count, heightRange, k_ref) {
  const parts = [];
  const mBamboo = k_ref.resolveMat('bamboo');
  const mBambooDark = k_ref.resolveMat('bambooDark');
  const mLeaf = k_ref.resolveMat('bambooLeaf');
  const mLeafDark = k_ref.resolveMat('bambooLeafDark');
  
  for (let i = 0; i < count; i++) {
    const angle = k_ref.rng() * Math.PI * 2;
    const r = k_ref.rng() * radius;
    const x = centerX + Math.cos(angle) * r;
    const z = centerZ + Math.sin(angle) * r;
    const h = heightRange[0] + k_ref.rng() * (heightRange[1] - heightRange[0]);
    const variant = k_ref.rng() > 0.7 ? 'dark' : 'normal';
    const mat = variant === 'dark' ? mBambooDark : mBamboo;
    const leafMat = variant === 'dark' ? mLeafDark : mLeaf;
    
    // Main culm
    parts.push({ g: 'cyl', m: mat, p: [x, h/2, z], s: [0.08 + k_ref.rng() * 0.04, h, 0.08 + k_ref.rng() * 0.04], cast: true });
    
    // Branches with leaves
    const branchCount = Math.floor(3 + k_ref.rng() * 3);
    for (let b = 0; b < branchCount; b++) {
      const by = h * (0.3 + k_ref.rng() * 0.5);
      const blen = 0.5 + k_ref.rng() * 1.0;
      const ba = k_ref.rng() * Math.PI * 2;
      parts.push({ g: 'cyl', m: mat, p: [x + Math.cos(ba) * blen/2, by, z + Math.sin(ba) * blen/2], s: [0.04, blen, 0.04], r: [0, ba, -0.3 - k_ref.rng() * 0.4], cast: true });
      // Leaf cluster at branch end
      parts.push({ g: 'ico', m: leafMat, p: [x + Math.cos(ba) * blen, by, z + Math.sin(ba) * blen], s: [0.6, 0.6, 0.6], cast: true });
    }
    
    // Top leaf cluster
    parts.push({ g: 'ico', m: leafMat, p: [x, h + 0.5, z], s: [1.2, 1.2, 1.2], cast: true });
  }
  
  return parts;
}

// --- Prefab Builders ---------------------------------------------------------

// Prop Bamboo (single bamboo cluster)
export function prop_bamboo(row, k) {
  const { at, s = 1, ry = 0, variant = 'normal' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Bamboo Cluster';
  k.parent.add(g);

  const scale = s;
  const mBamboo = k.resolveMat(variant === 'dark' ? 'bambooDark' : 'bamboo');
  const mLeaf = k.resolveMat(variant === 'dark' ? 'bambooLeafDark' : 'bambooLeaf');
  const mYoung = k.resolveMat('bambooYoung');

  // Main culms (3-5 per cluster)
  const culmCount = 3 + Math.floor(k.rng() * 3);
  for (let i = 0; i < culmCount; i++) {
    const angle = (i / culmCount) * Math.PI * 2 + k.rng() * 0.3;
    const offset = 0.3 * scale + k.rng() * 0.2 * scale;
    const cx = Math.cos(angle) * offset;
    const cz = Math.sin(angle) * offset;
    const h = (4 + k.rng() * 3) * scale;
    const thickness = (0.07 + k.rng() * 0.03) * scale;
    
    // Culm with nodes
    const segments = Math.floor(h / 0.5);
    for (let seg = 0; seg < segments; seg++) {
      const segY = (seg / segments) * h;
      const segH = h / segments;
      const taper = 1 - seg / segments * 0.15;
      k.makeBox(g, thickness * taper, segH, thickness * taper, cx, segY + segH/2, cz, mBamboo, { cast: true });
      // Node ring
      if (seg < segments - 1) {
        k.makeBox(g, thickness * taper * 1.3, 0.04, thickness * taper * 1.3, cx, (seg + 1) * segH, cz, k.resolveMat('bambooDark'), { cast: true });
      }
    }
    
    // Branches
    const branchCount = 2 + Math.floor(k.rng() * 3);
    for (let b = 0; b < branchCount; b++) {
      const by = h * (0.4 + k.rng() * 0.4);
      const blen = (0.8 + k.rng() * 1.2) * scale;
      const ba = k.rng() * Math.PI * 2;
      const bp = -0.3 - k.rng() * 0.4;
      k.makeBox(g, 0.03 * scale, blen, 0.03 * scale, cx + Math.cos(ba) * blen/2, by, cz + Math.sin(ba) * blen/2, mBamboo, { cast: true, r: [0, ba, bp] });
      // Leaf cluster
      k.makeMesh(g, new k.THREE.IcosahedronGeometry(0.5 * scale, 1), mLeaf, cx + Math.cos(ba) * blen, by, cz + Math.sin(ba) * blen, { cast: true });
    }
    
    // Top foliage
    k.makeMesh(g, new k.THREE.IcosahedronGeometry(0.8 * scale, 1), mLeaf, cx, h + 0.5 * scale, cz, { cast: true });
  }

  // Ground foliage
  for (let i = 0; i < 5; i++) {
    const a = k.rng() * Math.PI * 2;
    const r = 0.5 * scale + k.rng() * 0.5 * scale;
    k.makeMesh(g, new k.THREE.ConeGeometry(0.3 * scale, 0.4 * scale, 6), k.resolveMat('fern'), Math.cos(a) * r, 0.2 * scale, Math.sin(a) * r, { cast: true, r: [-Math.PI/2, 0, 0] });
  }

  const boxes = [
    k.addSolidBox(x - 0.8 * scale, x + 0.8 * scale, baseY, baseY + 2.0 * scale, z - 0.8 * scale, z + 0.8 * scale, 'bamboo_cluster', false),
  ];
  return { object: g, boxes };
}

// Bamboo Walk (path through bamboo grove)
export function bamboo_walk(row, k) {
  const { at, w = 3, d = 20, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Bamboo Walk';
  k.parent.add(g);

  const mStone = k.resolveMat('steppingStone');
  const mBamboo = k.resolveMat('bamboo');
  const mBambooDark = k.resolveMat('bambooDark');
  const mLeaf = k.resolveMat('bambooLeaf');
  const mGravel = k.resolveMat('gravel');
  const mMoss = k.resolveMat('moss');

  // Path - stepping stones
  const stoneCount = Math.max(5, Math.round(d / 1.5));
  for (let i = 0; i < stoneCount; i++) {
    const t = (i + 0.5) / stoneCount;
    const sz = -d/2 + t * d;
    const sx = (k.rng() - 0.5) * 0.3;
    const sw = 0.6 + k.rng() * 0.3;
    const sd = 0.4 + k.rng() * 0.2;
    k.makeBox(g, sw, 0.12, sd, sx, 0.06, sz, mStone, { cast: true, recv: true });
    // Moss on stones
    if (k.rng() > 0.6) {
      k.makeBox(g, sw * 0.8, 0.03, sd * 0.8, sx, 0.1, sz, mMoss);
    }
  }

  // Gravel beside path
  k.makeBox(g, w + 1, 0.05, d, 0, 0.02, 0, mGravel, { recv: true });

  // Bamboo lining the path (both sides)
  const lineCount = Math.max(8, Math.round(d / 2));
  for (let side of [-1, 1]) {
    for (let i = 0; i < lineCount; i++) {
      const t = (i + 0.5) / lineCount;
      const sz = -d/2 + t * d;
      const sx = side * (w/2 + 0.8 + k.rng() * 0.6);
      const h = 5 + k.rng() * 3;
      const variant = k.rng() > 0.8 ? 'dark' : 'normal';
      const mat = k.resolveMat(variant === 'dark' ? 'bambooDark' : 'bamboo');
      const leafMat = k.resolveMat(variant === 'dark' ? 'bambooLeafDark' : 'bambooLeaf');
      
      // Culm
      for (let seg = 0; seg < 10; seg++) {
        const segY = (seg / 10) * h;
        const segH = h / 10;
        const taper = 1 - seg / 10 * 0.1;
        k.makeBox(g, 0.08 * taper, segH, 0.08 * taper, sx, segY + segH/2, sz, mat, { cast: true });
        if (seg < 9) {
          k.makeBox(g, 0.1 * taper, 0.04, 0.1 * taper, sx, (seg + 1) * segH, sz, k.resolveMat('bambooDark'), { cast: true });
        }
      }
      // Branches
      for (let b = 0; b < 3; b++) {
        const by = h * (0.3 + k.rng() * 0.5);
        const blen = 0.5 + k.rng() * 1.0;
        const ba = k.rng() * Math.PI * 2;
        k.makeBox(g, 0.03, blen, 0.03, sx + Math.cos(ba) * blen/2, by, sz + Math.sin(ba) * blen/2, mat, { cast: true, r: [0, ba, -0.3 - k.rng() * 0.4] });
        k.makeMesh(g, new k.THREE.IcosahedronGeometry(0.5, 1), leafMat, sx + Math.cos(ba) * blen, by, sz + Math.sin(ba) * blen, { cast: true });
      }
      k.makeMesh(g, new k.THREE.IcosahedronGeometry(0.8, 1), leafMat, sx, h + 0.5, sz, { cast: true });
    }
  }

  // Stone lanterns along path
  for (let i = 0; i < 3; i++) {
    const t = (i + 1) / 4;
    const sz = -d/2 + t * d;
    const side = i % 2 === 0 ? -1 : 1;
    stoneLantern(k, side * (w/2 + 1.5), 0.1, sz, 0.8, true, 'yukimi');
  }

  const boxes = [
    k.addSolidBox(x - w/2 - 1, x + w/2 + 1, baseY, baseY + 0.2, z - d/2, z + d/2, 'bamboo_walk', true),
  ];
  return { object: g, boxes };
}

// Stone Stepping Path
export function stone_stepping_path(row, k) {
  const { at, w = 1.2, d = 15, ry = 0, name, variant = 'ishi' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Stepping Path';
  k.parent.add(g);

  const mStone = k.resolveMat(variant === 'moss' ? 'ishiMoss' : 'steppingStone');
  const mMoss = k.resolveMat('moss');
  const mGravel = k.resolveMat('gravel');

  // Gravel base
  k.makeBox(g, w + 0.5, 0.05, d, 0, 0.02, 0, mGravel, { recv: true });

  // Stepping stones
  const stoneCount = Math.max(6, Math.round(d / 1.2));
  for (let i = 0; i < stoneCount; i++) {
    const t = (i + 0.5) / stoneCount;
    const sz = -d/2 + t * d;
    const sx = (k.rng() - 0.5) * 0.2;
    const sw = 0.5 + k.rng() * 0.3;
    const sd = 0.35 + k.rng() * 0.2;
    const rot = (k.rng() - 0.5) * 0.5;
    k.makeBox(g, sw, 0.1, sd, sx, 0.05, sz, mStone, { cast: true, recv: true, r: [0, rot, 0] });
    if (k.rng() > 0.5) {
      k.makeBox(g, sw * 0.8, 0.02, sd * 0.8, sx, 0.08, sz, mMoss, { r: [0, rot, 0] });
    }
  }

  const boxes = [
    k.addSolidBox(x - w/2 - 0.3, x + w/2 + 0.3, baseY, baseY + 0.15, z - d/2, z + d/2, 'stepping_path', true),
  ];
  return { object: g, boxes };
}

// Prop Waterfall
export function prop_waterfall(row, k) {
  const { at, w = 4, h = 8, d = 2, ry = 0, name, flow = 1 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Waterfall';
  k.parent.add(g);

  const mWater = k.resolveMat('waterfall');
  const mRock = k.resolveMat('ishiMoss');
  const mMoss = k.resolveMat('moss');
  const mWaterDeep = k.resolveMat('waterDeep');

  // Rock face behind waterfall
  const rockLayers = Math.max(4, Math.round(h / 1.5));
  for (let layer = 0; layer < rockLayers; layer++) {
    const layerY = (layer / rockLayers) * h;
    const layerH = h / rockLayers;
    const layerW = w * (0.8 + k.rng() * 0.4);
    const layerD = d * (0.8 + k.rng() * 0.4);
    k.makeBox(g, layerW, layerH, layerD, 0, layerY + layerH/2, 0, mRock, { cast: true });
    if (k.rng() > 0.6) {
      k.makeBox(g, layerW * 0.9, 0.05, layerD * 0.9, 0, layerY + layerH * 0.8, 0, mMoss);
    }
  }

  // Waterfall streams
  const streamCount = Math.max(2, Math.round(w / 1.5));
  for (let i = 0; i < streamCount; i++) {
    const sx = -w/2 + (i + 0.5) * (w / streamCount) + (k.rng() - 0.5) * 0.5;
    const streamW = 0.3 + k.rng() * 0.2;
    // Main fall
    k.makeBox(g, streamW, h, 0.2, sx, h/2, 0, mWater, { cast: false });
    // Mist at bottom
    k.makeBox(g, streamW * 3, 1.5, 1.5, sx, 0.75, 0, k.resolveMat({ hex: 0xe0f0ff, transparent: true, opacity: 0.3 }));
  }

  // Pool at bottom
  const poolW = w + 2, poolD = d + 3;
  k.makeBox(g, poolW, 0.6, poolD, 0, 0.3, d/2 + 1, mWaterDeep, { recv: true });
  // Pool edge rocks
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = Math.max(poolW, poolD) / 2 + 0.2;
    k.makeBox(g, 0.5 + k.rng() * 0.3, 0.3, 0.4 + k.rng() * 0.2, Math.cos(a) * r, 0.2, Math.sin(a) * r, mRock, { cast: true, r: [0, a + Math.PI/2, 0] });
    if (k.rng() > 0.5) {
      k.makeBox(g, 0.4, 0.05, 0.3, Math.cos(a) * r, 0.45, Math.sin(a) * r, mMoss);
    }
  }

  // Rocks in stream
  for (let i = 0; i < 5; i++) {
    const sx = -poolW/2 + 1 + k.rng() * (poolW - 2);
    const sz = d/2 + 1 + k.rng() * (poolD - 2);
    k.makeBox(g, 0.4 + k.rng() * 0.4, 0.4, 0.4 + k.rng() * 0.4, sx, 0.2, sz, mRock, { cast: true });
  }

  const boxes = [
    k.addSolidBox(x - w/2 - 1, x + w/2 + 1, baseY, baseY + h + 1, z - d/2 - 1, z + d/2 + 2, 'waterfall', false),
  ];
  return { object: g, boxes };
}

// Shrine (Shinto shrine complex)
export function shrine(row, k) {
  const { at, w = 8, d = 10, h = 6, ry = 0, name, style = 'nagare' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.2;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Shinto Shrine';
  k.parent.add(g);

  const mWall = k.resolveMat('shikkui');
  const mFrame = k.resolveMat('hinoki');
  const mFloor = k.resolveMat('woodLight');
  const mRoof = k.resolveMat('kawara');
  const mRoofDark = k.resolveMat('kawaraDark');
  const mAccent = k.resolveMat('vermillion');
  const mGold = k.resolveMat('goldLeaf');

  // Foundation stones
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 5; j++) {
      const sx = -w/2 + 0.5 + i * (w - 1) / 3;
      const sz = -d/2 + 0.5 + j * (d - 1) / 4;
      k.makeBox(g, 0.35, 0.25, 0.35, sx, 0.12, sz, k.resolveMat('ishi'), { cast: true });
    }
  }

  // Raised floor
  k.makeBox(g, w - 0.5, 0.15, d - 0.5, 0, 0.4, 0, mFloor, { recv: true, cast: true });
  // Floor joists
  for (let i = 0; i < 4; i++) {
    const sz = -d/2 + 0.5 + i * (d - 1) / 3;
    k.makeBox(g, w - 0.5, 0.15, 0.12, 0, 0.32, sz, k.resolveMat('sugi'), { cast: true });
  }

  // Main posts
  for (const sx of [-w/2 + 0.4, w/2 - 0.4]) {
    for (const sz of [-d/2 + 0.4, d/2 - 0.4]) {
      k.makeBox(g, 0.18, h + 0.5, 0.18, sx, (h + 0.5)/2 + 0.4, sz, mFrame, { cast: true });
    }
  }

  // Beams
  k.makeBox(g, w - 0.8, 0.2, 0.2, 0, h + 0.5, -d/2 + 0.5, mFrame, { cast: true });
  k.makeBox(g, w - 0.8, 0.2, 0.2, 0, h + 0.5, d/2 - 0.5, mFrame, { cast: true });
  k.makeBox(g, 0.2, 0.2, d - 1, 0, h + 0.5, 0, mFrame, { cast: true });

  // Walls (partial - open front for haiden)
  // Back wall
  k.makeBox(g, w - 0.8, h - 0.5, 0.12, 0, h/2 + 0.4, -d/2 + 0.5, mWall, { cast: true });
  // Side walls (lower half)
  k.makeBox(g, 0.12, (h - 0.5)/2, d - 2, -w/2 + 0.06, (h - 0.5)/4 + 0.4, 0, mWall, { cast: true });
  k.makeBox(g, 0.12, (h - 0.5)/2, d - 2, w/2 - 0.06, (h - 0.5)/4 + 0.4, 0, mWall, { cast: true });

  // Honden (inner sanctuary) - raised platform at back
  k.makeBox(g, w - 2, 0.2, 2, 0, 0.6, -d/2 + 1.5, mFloor, { cast: true });
  k.makeBox(g, w - 2.5, 1.5, 1.5, 0, 1.35, -d/2 + 1.5, mWall, { cast: true });
  // Sacred mirror representation
  k.makeBox(g, 0.6, 0.8, 0.05, 0, 1.35, -d/2 + 0.8, mGold);

  // Roof (nagare-zukuri style - asymmetrical gabled)
  const roofH = 2.0;
  const roofW = w + 1.0;
  const roofD = d + 1.0;
  // Main roof slope
  kawaraRoof(k, 0, h + 0.5, 0, roofW, roofD, roofH, 0);
  // Extended front slope (hisashi)
  k.makeBox(g, roofW, 0.15, roofD * 0.4, 0, h + 0.5 + roofH * 0.3, d/2 - roofD * 0.2, mRoof, { cast: true });

  // Chigi (forked roof finials)
  for (const sx of [-1, 1]) {
    k.makeBox(g, 0.1, 0.8, 0.1, sx * (roofW/2 + 0.1), h + 0.5 + roofH + 0.2, -d/2 + 0.5, mRoofDark, { cast: true, r: [0, 0, Math.PI/6 * sx] });
    k.makeBox(g, 0.1, 0.8, 0.1, sx * (roofW/2 + 0.1), h + 0.5 + roofH + 0.2, d/2 - 0.5, mRoofDark, { cast: true, r: [0, 0, -Math.PI/6 * sx] });
  }
  // Katsuogi (log ridge ornaments)
  for (let i = 0; i < 5; i++) {
    const sx = -roofW/2 + 0.5 + i * (roofW - 1) / 4;
    k.makeBox(g, 0.15, 0.15, roofD + 0.2, sx, h + 0.5 + roofH + 0.15, 0, mRoofDark, { cast: true });
  }

  // Shimenawa (sacred rope) across front
  k.makeBox(g, w - 1, 0.08, 0.08, 0, h + 0.5 + 0.5, d/2 - 0.3, k.resolveMat('bambooDark'), { cast: true });
  // Shide (paper zigzags)
  for (let i = 0; i < 5; i++) {
    const sx = -w/2 + 1 + i * (w - 2) / 4;
    k.makeBox(g, 0.04, 0.3, 0.04, sx, h + 0.5 + 0.35, d/2 - 0.3, k.resolveMat('shojiPaper'), { cast: true });
  }

  // Torii at entrance (handled by separate prop_torii prefab, but we add a small one here)
  // torii(k, 0, 0.1, d/2 + 1.5, 0.8, 'vermillion', 0);

  // Stone lanterns at corners
  stoneLantern(k, -w/2 + 1, 0.4, -d/2 + 1.5, 0.9, true, 'kasuga');
  stoneLantern(k, w/2 - 1, 0.4, -d/2 + 1.5, 0.9, true, 'kasuga');
  stoneLantern(k, -w/2 + 1, 0.4, d/2 - 1.5, 0.9, true, 'yukimi');
  stoneLantern(k, w/2 - 1, 0.4, d/2 - 1.5, 0.9, true, 'yukimi');

  // Offering box (saisenbako)
  k.makeBox(g, 0.8, 0.5, 0.6, 0, 0.25, d/2 - 1.8, k.resolveMat('wood'), { cast: true });
  k.makeBox(g, 0.3, 0.05, 0.2, 0, 0.75, d/2 - 1.5, k.resolveMat('goldLeaf'));

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 2.5, z - d/2, z + d/2, 'shrine', true),
  ];
  return { object: g, boxes };
}

// Tea House (Chashitsu)
export function tea_house(row, k) {
  const { at, w = 5, d = 6, h = 4, ry = 0, name, style = 'sukiya' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.15;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Tea House';
  k.parent.add(g);

  const mWall = k.resolveMat('tsuchikabe');
  const mFrame = k.resolveMat('sugi');
  const mFloor = k.resolveMat('tatami');
  const mBamboo = k.resolveMat('bamboo');
  const mBambooDark = k.resolveMat('bambooDark');
  const mRoof = k.resolveMat('kaya'); // thatch roof for tea house
  const mStone = k.resolveMat('ishi');

  // Foundation
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      const sx = -w/2 + 0.4 + i * (w - 0.8) / 2;
      const sz = -d/2 + 0.4 + j * (d - 0.8) / 3;
      k.makeBox(g, 0.3, 0.2, 0.3, sx, 0.1, sz, mStone, { cast: true });
    }
  }

  // Tatami floor (4.5 jo standard)
  k.makeBox(g, w - 0.4, 0.08, d - 0.4, 0, 0.3, 0, mFloor, { recv: true });
  // Tatami grid lines (visual)
  const tatamiW = (w - 0.4) / 3, tatamiD = (d - 0.4) / 3;
  for (let i = 1; i < 3; i++) {
    const sx = -w/2 + 0.2 + i * tatamiW;
    k.makeBox(g, 0.02, 0.02, d - 0.4, sx, 0.31, 0, k.resolveMat('bambooDark'));
  }
  for (let j = 1; j < 3; j++) {
    const sz = -d/2 + 0.2 + j * tatamiD;
    k.makeBox(g, w - 0.4, 0.02, 0.02, 0, 0.31, sz, k.resolveMat('bambooDark'));
  }

  // Posts
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    for (const sz of [-d/2 + 0.3, d/2 - 0.3]) {
      k.makeBox(g, 0.12, h + 0.3, 0.12, sx, (h + 0.3)/2 + 0.3, sz, mFrame, { cast: true });
    }
  }

  // Beams
  k.makeBox(g, w - 0.6, 0.15, 0.15, 0, h + 0.3, -d/2 + 0.4, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.15, 0.15, 0, h + 0.3, d/2 - 0.4, mFrame, { cast: true });
  k.makeBox(g, 0.15, 0.15, d - 0.8, 0, h + 0.3, 0, mFrame, { cast: true });

  // Walls - tsuchikabe (earth plaster) with bamboo lattice visible at top
  // Back wall
  k.makeBox(g, w - 0.6, h - 0.3, 0.1, 0, h/2 + 0.3, -d/2 + 0.4, mWall, { cast: true });
  // Bamboo lattice upper section
  for (let i = 0; i < 5; i++) {
    const sx = -w/2 + 0.5 + i * (w - 1) / 4;
    k.makeBox(g, 0.03, h - 1.5, 0.03, sx, h - 0.5, -d/2 + 0.4, mBambooDark, { cast: true });
  }
  for (let j = 0; j < 3; j++) {
    const sy = h - 1.2 + j * 0.4;
    k.makeBox(g, w - 1, 0.03, 0.03, 0, sy, -d/2 + 0.4, mBambooDark, { cast: true });
  }

  // Side walls (partial)
  k.makeBox(g, 0.1, h - 0.3, d - 1.5, -w/2 + 0.35, h/2 + 0.3, 0, mWall, { cast: true });
  k.makeBox(g, 0.1, h - 0.3, d - 1.5, w/2 - 0.35, h/2 + 0.3, 0, mWall, { cast: true });

  // Front - shoji screens
  shojiScreen(k, -1, 0.3, d/2 - 0.1, 1.5, h - 0.5, 0);
  shojiScreen(k, 1, 0.3, d/2 - 0.1, 1.5, h - 0.5, 0);
  // Nijiriguchi (crawling entrance) - small door
  k.makeBox(g, 0.7, 0.7, 0.08, 0, 0.35, d/2 - 0.05, mFrame, { cast: true });
  k.makeBox(g, 0.6, 0.6, 0.04, 0, 0.35, d/2 - 0.09, mWall);

  // Engawa (veranda) on front
  engawa(k, 0, 0.3, d/2 - 0.8, w - 0.6, 1.2, 0);

  // Roof (thatched - kaya)
  thatchRoof(k, 0, h + 0.3, 0, w + 0.5, d + 0.5, 1.8, 0);

  // Tokonoma (alcove) in back wall
  k.makeBox(g, 1.2, 1.5, 0.15, 0, 0.75, -d/2 + 0.55, k.resolveMat('woodLight'), { cast: true });
  // Scroll
  k.makeBox(g, 0.6, 1.0, 0.02, 0, 0.75, -d/2 + 0.5, k.resolveMat('shojiPaper'));
  // Flower arrangement
  k.makeMesh(g, new k.THREE.CylinderGeometry(0.08, 0.06, 0.4, 8), k.resolveMat('bambooDark'), 0.4, 1.2, -d/2 + 0.48, { cast: true });
  k.makeMesh(g, new k.THREE.SphereGeometry(0.12, 6, 4), k.resolveMat({ hex: 0xffb7c5, roughness: 0.8 }), 0.4, 1.4, -d/2 + 0.48, { cast: true });

  // Hearth (ro) in floor
  k.makeBox(g, 0.6, 0.1, 0.6, 0, 0.31, 0, k.resolveMat('carbon'), { cast: true });
  k.makeBox(g, 0.4, 0.05, 0.4, 0, 0.36, 0, k.resolveMat('steelDull'));

  // Stone lantern near entrance
  stoneLantern(k, -w/2 + 1, 0.3, d/2 - 1.2, 0.7, true, 'oribe');

  // Tsukubai (water basin) near entrance
  k.makeBox(g, 0.6, 0.25, 0.6, w/2 - 1.2, 0.12, d/2 - 1.5, mStone, { cast: true });
  k.makeBox(g, 0.35, 0.1, 0.35, w/2 - 1.2, 0.37, d/2 - 1.5, k.resolveMat('waterClear'));
  // Bamboo pipe
  k.makeBox(g, 0.06, 0.6, 0.06, w/2 - 1.5, 0.6, d/2 - 1.5, mBamboo, { cast: true });
  k.makeBox(g, 0.3, 0.06, 0.06, w/2 - 1.35, 0.9, d/2 - 1.5, mBamboo, { cast: true });

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 2, z - d/2, z + d/2, 'tea_house', true),
  ];
  return { object: g, boxes };
}

// Prop Torii
export function prop_torii(row, k) {
  const { at, s = 1, ry = 0, color = 'vermillion', style = 'myojin' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Torii Gate';
  k.parent.add(g);

  const scale = s;
  torii(k, 0, 0, 0, scale, color, 0);

  const boxes = [
    k.addSolidBox(x - 1.8 * scale, x + 1.8 * scale, baseY, baseY + 4.0 * scale, z - 0.5 * scale, z + 0.5 * scale, 'torii', false),
  ];
  return { object: g, boxes };
}

// Prop Stone Lantern
export function prop_stone_lantern(row, k) {
  const { at, s = 1, ry = 0, lit = true, style = 'kasuga' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Stone Lantern';
  k.parent.add(g);

  stoneLantern(k, 0, 0, 0, s, lit, style);

  const boxes = [
    k.addSolidBox(x - 0.4 * s, x + 0.4 * s, baseY, baseY + 2.5 * s, z - 0.4 * s, z + 0.4 * s, 'stone_lantern', false),
  ];
  return { object: g, boxes };
}

// Bamboo Fence
export function bamboo_fence(row, k) {
  const { at, w = 8, h = 1.8, ry = 0, name, style = 'takeyarai' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Bamboo Fence';
  k.parent.add(g);

  const mBamboo = k.resolveMat('bamboo');
  const mBambooDark = k.resolveMat('bambooDark');
  const mRope = k.resolveMat('bambooDark');

  if (style === 'takeyarai') {
    // Takeyarai (bamboo palisade) - vertical split bamboo
    const postCount = Math.max(4, Math.round(w / 1.5));
    for (let i = 0; i <= postCount; i++) {
      const sx = -w/2 + i * (w / postCount);
      // Post
      k.makeBox(g, 0.1, h + 0.3, 0.1, sx, (h + 0.3)/2, 0, mBambooDark, { cast: true });
      // Vertical split bamboo between posts
      if (i < postCount) {
        const bambooCount = Math.round(w / postCount / 0.08);
        for (let b = 0; b < bambooCount; b++) {
          const bx = sx + (b + 0.5) * (w / postCount / bambooCount);
          k.makeBox(g, 0.06, h, 0.04, bx, h/2, 0, mBamboo, { cast: true });
        }
      }
    }
    // Horizontal binding ropes
    for (let r = 0; r < 3; r++) {
      const ry = h * (0.2 + r * 0.3);
      k.makeBox(g, w, 0.04, 0.04, 0, ry, 0, mRope, { cast: true });
    }
  } else if (style === 'kenninji') {
    // Kenninji-gaki (woven bamboo fence)
    const panelCount = Math.max(3, Math.round(w / 2));
    for (let i = 0; i < panelCount; i++) {
      const sx = -w/2 + (i + 0.5) * (w / panelCount);
      const panelW = w / panelCount * 0.9;
      // Woven pattern
      for (let v = 0; v < 8; v++) {
        const vy = (v + 0.5) * (h / 8);
        k.makeBox(g, panelW, 0.04, 0.04, sx, vy, 0, mBamboo, { cast: true });
      }
      for (let v = 0; v < 6; v++) {
        const vx = -panelW/2 + (v + 0.5) * (panelW / 6);
        k.makeBox(g, 0.04, h, 0.04, sx + vx, h/2, 0, mBamboo, { cast: true });
      }
      // Frame
      k.makeBox(g, panelW + 0.1, 0.08, 0.08, sx, 0.04, 0, mBambooDark, { cast: true });
      k.makeBox(g, panelW + 0.1, 0.08, 0.08, sx, h, 0, mBambooDark, { cast: true });
      k.makeBox(g, 0.08, h, 0.08, sx - panelW/2, h/2, 0, mBambooDark, { cast: true });
      k.makeBox(g, 0.08, h, 0.08, sx + panelW/2, h/2, 0, mBambooDark, { cast: true });
    }
  } else {
    // Simple four-eye fence (yotsume-gaki)
    const postCount = Math.max(3, Math.round(w / 2));
    for (let i = 0; i <= postCount; i++) {
      const sx = -w/2 + i * (w / postCount);
      k.makeBox(g, 0.12, h + 0.4, 0.12, sx, (h + 0.4)/2, 0, mBambooDark, { cast: true });
    }
    // Horizontal rails
    k.makeBox(g, w, 0.08, 0.08, 0, 0.3, 0, mBambooDark, { cast: true });
    k.makeBox(g, w, 0.08, 0.08, 0, h/2, 0, mBambooDark, { cast: true });
    k.makeBox(g, w, 0.08, 0.08, 0, h - 0.3, 0, mBambooDark, { cast: true });
    // Vertical battens
    const battenCount = Math.round(w / 0.15);
    for (let i = 0; i < battenCount; i++) {
      const sx = -w/2 + (i + 0.5) * (w / battenCount);
      k.makeBox(g, 0.04, h - 0.6, 0.04, sx, h/2, 0, mBamboo, { cast: true });
    }
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 0.2, z - 0.2, z + 0.2, 'bamboo_fence', true),
  ];
  return { object: g, boxes };
}

// Prop Tsukubai (Water Basin)
export function prop_tsukubai(row, k) {
  const { at, s = 1, ry = 0, style = 'standard' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Tsukubai';
  k.parent.add(g);

  const scale = s;
  const mStone = k.resolveMat('ishi');
  const mMoss = k.resolveMat('moss');
  const mWater = k.resolveMat('waterClear');
  const mBamboo = k.resolveMat('bamboo');
  const mBambooDark = k.resolveMat('bambooDark');

  // Basin stone
  k.makeBox(g, 0.8 * scale, 0.3 * scale, 0.8 * scale, 0, 0.15 * scale, 0, mStone, { cast: true });
  k.makeBox(g, 0.5 * scale, 0.15 * scale, 0.5 * scale, 0, 0.4 * scale, 0, mWater);
  // Moss on basin
  if (k.rng() > 0.5) {
    k.makeBox(g, 0.4 * scale, 0.03 * scale, 0.4 * scale, 0, 0.45 * scale, 0, mMoss);
  }

  // Front stepping stone (mae-ishi)
  k.makeBox(g, 0.5 * scale, 0.1 * scale, 0.4 * scale, 0, 0.05 * scale, 0.9 * scale, mStone, { cast: true, recv: true });
  // Side stones (yoko-ishi)
  k.makeBox(g, 0.4 * scale, 0.1 * scale, 0.3 * scale, -0.8 * scale, 0.05 * scale, 0.3 * scale, mStone, { cast: true, recv: true });
  k.makeBox(g, 0.4 * scale, 0.1 * scale, 0.3 * scale, 0.8 * scale, 0.05 * scale, 0.3 * scale, mStone, { cast: true, recv: true });
  // Back stone (ushiro-ishi)
  k.makeBox(g, 0.5 * scale, 0.1 * scale, 0.4 * scale, 0, 0.05 * scale, -0.9 * scale, mStone, { cast: true, recv: true });

  // Bamboo pipe (kakei)
  k.makeBox(g, 0.06 * scale, 0.8 * scale, 0.06 * scale, -0.5 * scale, 0.6 * scale, -0.3 * scale, mBamboo, { cast: true });
  k.makeBox(g, 0.3 * scale, 0.06 * scale, 0.06 * scale, -0.35 * scale, 1.0 * scale, -0.3 * scale, mBamboo, { cast: true });
  // Water spout
  k.makeBox(g, 0.04 * scale, 0.04 * scale, 0.2 * scale, -0.35 * scale, 1.0 * scale, -0.3 * scale, mBambooDark, { cast: true });

  // Bamboo ladle (hishaku) resting on basin
  k.makeBox(g, 0.04 * scale, 0.04 * scale, 0.4 * scale, 0.3 * scale, 0.45 * scale, 0.1 * scale, mBamboo, { cast: true, r: [0, 0, -0.3] });
  k.makeMesh(g, new k.THREE.SphereGeometry(0.08 * scale, 6, 4), mBamboo, 0.3 * scale, 0.45 * scale, 0.3 * scale, { cast: true });

  // Stone lantern behind (toro-ishi)
  stoneLantern(k, 0, 0, -1.5 * scale, 0.7 * scale, true, 'yukimi');

  const boxes = [
    k.addSolidBox(x - 0.6 * scale, x + 0.6 * scale, baseY, baseY + 1.2 * scale, z - 1.2 * scale, z + 1.0 * scale, 'tsukubai', false),
  ];
  return { object: g, boxes };
}

// Prop Shishi-odoshi (Deer Scarer)
export function prop_shishi_odoshi(row, k) {
  const { at, s = 1, ry = 0 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Shishi-odoshi';
  k.parent.add(g);

  const scale = s;
  const mBamboo = k.resolveMat('bamboo');
  const mBambooDark = k.resolveMat('bambooDark');
  const mStone = k.resolveMat('ishi');
  const mWater = k.resolveMat('waterClear');

  // Post
  k.makeBox(g, 0.1 * scale, 1.5 * scale, 0.1 * scale, 0, 0.75 * scale, 0, mBambooDark, { cast: true });
  // Pivot arm
  const armL = 1.2 * scale;
  k.makeBox(g, 0.08 * scale, 0.08 * scale, armL, 0, 1.0 * scale, armL/2, mBamboo, { cast: true, r: [0, 0, -0.1] });
  // Water scoop at end
  k.makeMesh(g, new k.THREE.CylinderGeometry(0.12 * scale, 0.08 * scale, 0.3 * scale, 8), mBamboo, 0, 1.0 * scale, armL + 0.15 * scale, { cast: true, r: [Math.PI/2, 0, 0] });
  // Counterweight
  k.makeBox(g, 0.15 * scale, 0.15 * scale, 0.15 * scale, 0, 1.0 * scale, -0.3 * scale, mStone, { cast: true });
  // Water supply pipe
  k.makeBox(g, 0.05 * scale, 0.8 * scale, 0.05 * scale, -0.4 * scale, 0.6 * scale, -0.2 * scale, mBambooDark, { cast: true });
  k.makeBox(g, 0.3 * scale, 0.05 * scale, 0.05 * scale, -0.25 * scale, 1.0 * scale, -0.2 * scale, mBambooDark, { cast: true });
  // Receiving stone basin
  k.makeBox(g, 0.5 * scale, 0.2 * scale, 0.5 * scale, 0, 0.1 * scale, armL + 0.3 * scale, mStone, { cast: true });
  k.makeBox(g, 0.3 * scale, 0.1 * scale, 0.3 * scale, 0, 0.3 * scale, armL + 0.3 * scale, mWater);
  // Resting stone (where arm hits)
  k.makeBox(g, 0.2 * scale, 0.15 * scale, 0.2 * scale, 0, 0.1 * scale, armL + 0.1 * scale, mStone, { cast: true });

  const boxes = [
    k.addSolidBox(x - 0.5 * scale, x + 0.5 * scale, baseY, baseY + 1.5 * scale, z - 0.5 * scale, z + 1.5 * scale, 'shishi_odoshi', false),
  ];
  return { object: g, boxes };
}

// Bamboo Forest (large grove)
export function bamboo_forest(row, k) {
  const { at, w = 30, d = 30, ry = 0, name, density = 1 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Bamboo Forest';
  k.parent.add(g);

  const mBamboo = k.resolveMat('bamboo');
  const mBambooDark = k.resolveMat('bambooDark');
  const mBambooYoung = k.resolveMat('bambooYoung');
  const mLeaf = k.resolveMat('bambooLeaf');
  const mLeafDark = k.resolveMat('bambooLeafDark');
  const mMoss = k.resolveMat('moss');
  const mFern = k.resolveMat('fern');
  const mGravel = k.resolveMat('gravel');

  // Ground cover
  k.makeBox(g, w, 0.05, d, 0, 0.02, 0, mGravel, { recv: true });

  // Bamboo clusters using batching for performance
  const clusterCount = Math.round(20 * density);
  const batcher = makeBoxBatcher(k.THREE, mBamboo);
  const batcherDark = makeBoxBatcher(k.THREE, mBambooDark);
  const batcherYoung = makeBoxBatcher(k.THREE, mBambooYoung);
  const leafBatcher = makeBoxBatcher(k.THREE, mLeaf);
  const leafDarkBatcher = makeBoxBatcher(k.THREE, mLeafDark);

  for (let c = 0; c < clusterCount; c++) {
    const cx = (k.rng() - 0.5) * w * 0.9;
    const cz = (k.rng() - 0.5) * d * 0.9;
    const culmCount = 4 + Math.floor(k.rng() * 5);
    const variant = k.rng() > 0.85 ? 'dark' : (k.rng() > 0.95 ? 'young' : 'normal');
    const mat = variant === 'dark' ? mBambooDark : (variant === 'young' ? mBambooYoung : mBamboo);
    const leafMat = variant === 'dark' ? mLeafDark : mLeaf;
    const batcherToUse = variant === 'dark' ? batcherDark : (variant === 'young' ? batcherYoung : batcher);
    const leafBatcherToUse = variant === 'dark' ? leafDarkBatcher : leafBatcher;

    for (let i = 0; i < culmCount; i++) {
      const angle = (i / culmCount) * Math.PI * 2 + k.rng() * 0.4;
      const offset = 0.25 + k.rng() * 0.3;
      const bx = cx + Math.cos(angle) * offset;
      const bz = cz + Math.sin(angle) * offset;
      const h = 6 + k.rng() * 5;
      const thickness = 0.07 + k.rng() * 0.03;

      // Culm segments
      const segments = Math.floor(h / 0.5);
      for (let seg = 0; seg < segments; seg++) {
        const segY = (seg / segments) * h;
        const segH = h / segments;
        const taper = 1 - seg / segments * 0.12;
        batcherToUse.add(bx, segY + segH/2, bz, thickness * taper, segH, thickness * taper, 0);
        if (seg < segments - 1 && seg % 3 === 0) {
          // Node ring
          batcherDark.add(bx, (seg + 1) * segH, bz, thickness * taper * 1.3, 0.04, thickness * taper * 1.3, 0);
        }
      }

      // Branches with leaves
      const branchCount = 2 + Math.floor(k.rng() * 3);
      for (let b = 0; b < branchCount; b++) {
        const by = h * (0.35 + k.rng() * 0.45);
        const blen = 0.6 + k.rng() * 1.0;
        const ba = k.rng() * Math.PI * 2;
        const bp = -0.3 - k.rng() * 0.4;
        batcherToUse.add(
          bx + Math.cos(ba) * blen/2, by, bz + Math.sin(ba) * blen/2,
          0.03, blen, 0.03, ba
        );
        // Leaf cluster at branch end
        leafBatcherToUse.add(
          bx + Math.cos(ba) * blen, by, bz + Math.sin(ba) * blen,
          0.6, 0.6, 0.6, 0
        );
      }

      // Top foliage
      leafBatcherToUse.add(bx, h + 0.5, bz, 1.0, 1.0, 1.0, 0);
    }
  }

  // Flush all batches
  batcher.flush(g, { cast: true });
  batcherDark.flush(g, { cast: true });
  batcherYoung.flush(g, { cast: true });
  leafBatcher.flush(g, { cast: true });
  leafDarkBatcher.flush(g, { cast: true });

  // Ground foliage - ferns and moss
  const fernCount = Math.round(30 * density);
  for (let i = 0; i < fernCount; i++) {
    const fx = (k.rng() - 0.5) * w * 0.95;
    const fz = (k.rng() - 0.5) * d * 0.95;
    const fh = 0.3 + k.rng() * 0.4;
    k.makeMesh(g, new k.THREE.ConeGeometry(0.4, fh, 6), mFern, fx, fh/2, fz, { cast: true, r: [-Math.PI/2, 0, 0] });
  }

  // Moss patches
  const mossCount = Math.round(15 * density);
  for (let i = 0; i < mossCount; i++) {
    const mx = (k.rng() - 0.5) * w * 0.9;
    const mz = (k.rng() - 0.5) * d * 0.9;
    const mw = 0.5 + k.rng() * 1.0;
    const md = 0.5 + k.rng() * 1.0;
    k.makeBox(g, mw, 0.03, md, mx, 0.03, mz, mMoss);
  }

  // Stone lanterns scattered
  for (let i = 0; i < Math.round(3 * density); i++) {
    const lx = (k.rng() - 0.5) * w * 0.8;
    const lz = (k.rng() - 0.5) * d * 0.8;
    stoneLantern(k, lx, 0.1, lz, 0.7 + k.rng() * 0.3, true, k.rng() > 0.5 ? 'kasuga' : 'yukimi');
  }

  // Small shrine in clearing
  if (density > 0.8 && k.rng() > 0.7) {
    const sx = (k.rng() - 0.5) * w * 0.3;
    const sz = (k.rng() - 0.5) * d * 0.3;
    // Mini hokora
    k.makeBox(g, 1.2, 1.5, 1.2, sx, 0.75, sz, k.resolveMat('shikkui'), { cast: true });
    kawaraRoof(k, sx, 1.5, sz, 1.5, 1.5, 0.8, 0);
    stoneLantern(k, sx - 0.8, 0.1, sz, 0.6, true, 'oribe');
    stoneLantern(k, sx + 0.8, 0.1, sz, 0.6, true, 'oribe');
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 0.5, z - d/2, z + d/2, 'bamboo_forest', false),
  ];
  return { object: g, boxes };
}

// Bamboo Cluster (smaller group)
export function bamboo_cluster(row, k) {
  const { at, s = 1, ry = 0, count = 5 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Bamboo Cluster';
  k.parent.add(g);

  const scale = s;
  const mBamboo = k.resolveMat('bamboo');
  const mBambooDark = k.resolveMat('bambooDark');
  const mLeaf = k.resolveMat('bambooLeaf');
  const mLeafDark = k.resolveMat('bambooLeafDark');
  const mFern = k.resolveMat('fern');

  const culmCount = Math.max(3, Math.round(count));
  
  for (let i = 0; i < culmCount; i++) {
    const angle = (i / culmCount) * Math.PI * 2 + k.rng() * 0.3;
    const offset = 0.3 * scale + k.rng() * 0.2 * scale;
    const cx = Math.cos(angle) * offset;
    const cz = Math.sin(angle) * offset;
    const h = (5 + k.rng() * 4) * scale;
    const variant = k.rng() > 0.8 ? 'dark' : 'normal';
    const mat = k.resolveMat(variant === 'dark' ? 'bambooDark' : 'bamboo');
    const leafMat = k.resolveMat(variant === 'dark' ? 'bambooLeafDark' : 'bambooLeaf');
    const thickness = (0.07 + k.rng() * 0.03) * scale;

    // Culm with nodes
    const segments = Math.floor(h / 0.5);
    for (let seg = 0; seg < segments; seg++) {
      const segY = (seg / segments) * h;
      const segH = h / segments;
      const taper = 1 - seg / segments * 0.15;
      k.makeBox(g, thickness * taper, segH, thickness * taper, cx, segY + segH/2, cz, mat, { cast: true });
      if (seg < segments - 1) {
        k.makeBox(g, thickness * taper * 1.3, 0.04, thickness * taper * 1.3, cx, (seg + 1) * segH, cz, mBambooDark, { cast: true });
      }
    }

    // Branches
    const branchCount = 2 + Math.floor(k.rng() * 3);
    for (let b = 0; b < branchCount; b++) {
      const by = h * (0.35 + k.rng() * 0.45);
      const blen = (0.6 + k.rng() * 1.0) * scale;
      const ba = k.rng() * Math.PI * 2;
      const bp = -0.3 - k.rng() * 0.4;
      k.makeBox(g, 0.03 * scale, blen, 0.03 * scale, cx + Math.cos(ba) * blen/2, by, cz + Math.sin(ba) * blen/2, mat, { cast: true, r: [0, ba, bp] });
      k.makeMesh(g, new k.THREE.IcosahedronGeometry(0.5 * scale, 1), leafMat, cx + Math.cos(ba) * blen, by, cz + Math.sin(ba) * blen, { cast: true });
    }

    // Top foliage
    k.makeMesh(g, new k.THREE.IcosahedronGeometry(0.9 * scale, 1), leafMat, cx, h + 0.5 * scale, cz, { cast: true });
  }

  // Ground ferns
  for (let i = 0; i < 4; i++) {
    const a = k.rng() * Math.PI * 2;
    const r = 0.6 * scale + k.rng() * 0.5 * scale;
    k.makeMesh(g, new k.THREE.ConeGeometry(0.3 * scale, 0.4 * scale, 6), mFern, Math.cos(a) * r, 0.2 * scale, Math.sin(a) * r, { cast: true, r: [-Math.PI/2, 0, 0] });
  }

  const boxes = [
    k.addSolidBox(x - 1.0 * scale, x + 1.0 * scale, baseY, baseY + 2.5 * scale, z - 1.0 * scale, z + 1.0 * scale, 'bamboo_cluster', false),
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
