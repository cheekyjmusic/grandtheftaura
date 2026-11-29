// =============================================================================
// jpHillTown.js — Japanese Hill Town Prefab Builders
//
// Cozy, grounded architecture for the Aura Hills district.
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
  // Woods
  hinoki:      { hex: 0xc9b896, texType: 'wood', repeatX: 2, repeatY: 4, roughness: 0.7 },
  sugi:        { hex: 0xb8956a, texType: 'wood', repeatX: 2, repeatY: 3, roughness: 0.75 },
  kiri:        { hex: 0xd4c4a8, texType: 'wood', repeatX: 3, repeatY: 2, roughness: 0.8 },
  bamboo:      { hex: 0x8fbc8f, texType: 'bamboo', repeatX: 1, repeatY: 6, roughness: 0.6 },
  bambooDark:  { hex: 0x5a7d5a, texType: 'bamboo', repeatX: 1, repeatY: 6, roughness: 0.65 },
  tatami:      { hex: 0xc8b99c, texType: 'tatami', repeatX: 4, repeatY: 4, roughness: 0.9 },
  shojiPaper:  { hex: 0xf5f0e1, texType: 'shoji', repeatX: 1, repeatY: 1, roughness: 0.95, transparent: true, opacity: 0.85 },
  shojiFrame:  { hex: 0x8b7355, texType: 'wood', repeatX: 1, repeatY: 8, roughness: 0.7 },

  // Roof tiles
  kawara:      { hex: 0x8b3a2a, texType: 'kawara', repeatX: 4, repeatY: 2, roughness: 0.6, bumpScale: 0.03 },
  kawaraDark:  { hex: 0x5c2a1a, texType: 'kawara', repeatX: 4, repeatY: 2, roughness: 0.65, bumpScale: 0.03 },
  kawaraGlazed:{ hex: 0x2d5a27, texType: 'kawara', repeatX: 4, repeatY: 2, roughness: 0.4, metalness: 0.2, bumpScale: 0.03 },
  hiwada:      { hex: 0x6b4423, texType: 'hiwada', repeatX: 3, repeatY: 1, roughness: 0.8 },

  // Walls & plaster
  shikkui:     { hex: 0xf0ebe0, texType: 'plaster', repeatX: 6, repeatY: 4, roughness: 0.9 },
  shikkuiDark: { hex: 0xd8d0c0, texType: 'plaster', repeatX: 6, repeatY: 4, roughness: 0.85 },
  tsuchikabe:  { hex: 0xb8956a, texType: 'earth', repeatX: 4, repeatY: 3, roughness: 0.95 },
  namako:      { hex: 0x3d4a3d, texType: 'namako', repeatX: 8, repeatY: 2, roughness: 0.7 },

  // Stone & ground
  ishi:        { hex: 0x6b6b6b, texType: 'stone', repeatX: 3, repeatY: 3, roughness: 0.9 },
  ishiMoss:    { hex: 0x5a6b4a, texType: 'stone', repeatX: 3, repeatY: 3, roughness: 0.95 },
  gravel:      { hex: 0xb8a898, texType: 'gravel', repeatX: 8, repeatY: 8, roughness: 0.95 },
  steppingStone:{ hex: 0x7a7a7a, texType: 'stone', repeatX: 2, repeatY: 2, roughness: 0.9 },

  // Accents
  vermillion:  { hex: 0xe6392e, roughness: 0.5 },
  vermillionDark:{ hex: 0xb82a1e, roughness: 0.55 },
  goldLeaf:    { hex: 0xffd700, metalness: 0.8, roughness: 0.2 },
  copper:      { hex: 0xb87333, metalness: 0.7, roughness: 0.35 },
  copperPatina:{ hex: 0x5a8a7a, metalness: 0.4, roughness: 0.5 },
  norenRed:    { hex: 0xc41e3a, texType: 'fabric', roughness: 0.9 },
  norenBlue:   { hex: 0x2a4a8c, texType: 'fabric', roughness: 0.9 },
  norenIndigo: { hex: 0x1a2a5a, texType: 'fabric', roughness: 0.92 },

  // Nature
  cherryLeaf:  { hex: 0xffb7c5, roughness: 0.85, flatShading: true },
  cherryLeafDark:{ hex: 0xff8fa3, roughness: 0.85, flatShading: true },
  mapleLeaf:   { hex: 0xd94a2b, roughness: 0.85, flatShading: true },
  mapleLeafAutumn:{ hex: 0xff6b1a, roughness: 0.85, flatShading: true },
  gingkoLeaf:  { hex: 0xf0d840, roughness: 0.85, flatShading: true },
  zelkovaLeaf: { hex: 0x6ab04c, roughness: 0.85, flatShading: true },
  moss:        { hex: 0x4a6b3a, roughness: 0.98, flatShading: true },
  koiOrange:   { hex: 0xff6b2a, roughness: 0.3, metalness: 0.1 },
  koiWhite:    { hex: 0xfafafa, roughness: 0.3, metalness: 0.1 },
  koiBlack:    { hex: 0x1a1a1a, roughness: 0.3, metalness: 0.1 },
  waterKoi:    { hex: 0x1a3a4a, metalness: 0.05, roughness: 0.9, transparent: true, opacity: 0.6 },
  lanternStone:{ hex: 0x5a5a5a, texType: 'stone', repeatX: 1, repeatY: 2, roughness: 0.9 },
  lanternFire: { hex: 0xffaa00, emissive: 0xff6600, emissiveIntensity: 1.2 },
};

// Register materials
for (const [name, spec] of Object.entries(MATS)) {
  resolveMat(name, spec);
}

// --- Helper functions --------------------------------------------------------
function torii(k, x, y, z, scale = 1, color = 'vermillion') {
  const m = k.resolveMat(color);
  const w = 3.2 * scale, h = 3.8 * scale, d = 0.3 * scale;
  const hashira = 0.35 * scale, kasagi = 0.45 * scale, nuki = 0.25 * scale;
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  k.parent.add(g);

  // Hashira (pillars)
  for (const sx of [-1, 1]) {
    k.makeBox(g, hashira, h, hashira, sx * w / 2, h / 2, 0, m, { cast: true });
  }
  // Kasagi (top lintel)
  k.makeBox(g, w + hashira * 2, kasagi, d + hashira, 0, h, 0, m, { cast: true });
  // Nuki (second lintel)
  k.makeBox(g, w + hashira, nuki, d, 0, h * 0.72, 0, m, { cast: true });
  // Shimaki (tie beam)
  k.makeBox(g, w, nuki * 0.7, d, 0, h * 0.55, 0, m, { cast: true });

  return g;
}

function stoneLantern(k, x, y, z, scale = 1, lit = true) {
  const mStone = k.resolveMat('lanternStone');
  const mFire = k.resolveMat('lanternFire');
  const s = scale;
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  k.parent.add(g);

  // Base (kiso)
  k.makeBox(g, 0.6 * s, 0.2 * s, 0.6 * s, 0, 0.1 * s, 0, mStone, { cast: true });
  // Post (sao)
  k.makeBox(g, 0.15 * s, 1.2 * s, 0.15 * s, 0, 0.8 * s, 0, mStone, { cast: true });
  // Platform (chudai)
  k.makeBox(g, 0.5 * s, 0.1 * s, 0.5 * s, 0, 1.4 * s, 0, mStone, { cast: true });
  // Fire box (hibukuro)
  k.makeBox(g, 0.35 * s, 0.4 * s, 0.35 * s, 0, 1.7 * s, 0, mStone, { cast: true });
  // Openings
  for (const [rx, rz] of [[0.18, 0], [-0.18, 0], [0, 0.18], [0, -0.18]]) {
    k.makeBox(g, 0.08 * s, 0.25 * s, 0.08 * s, rx * s, 1.7 * s, rz * s, lit ? mFire : mStone);
  }
  // Roof (kasa)
  k.makeBox(g, 0.55 * s, 0.12 * s, 0.55 * s, 0, 2.0 * s, 0, mStone, { cast: true });
  // Jewel (houju)
  k.makeMesh(g, new k.THREE.SphereGeometry(0.08 * s, 8, 6), mStone, 0, 2.15 * s, 0, { cast: true });

  return g;
}

function noren(k, x, y, z, w, h, color = 'norenRed', ry = 0) {
  const m = k.resolveMat(color);
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);

  const strips = 5;
  for (let i = 0; i < strips; i++) {
    const sx = (i - (strips - 1) / 2) * (w / strips);
    k.makeBox(g, w / strips * 0.9, h, 0.04, sx, h / 2, 0, m, { cast: true });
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
    // Main tile row
    k.makeBox(g, w + 0.4, 0.12, segD + 0.1, 0, avgY, (z0 + z1) / 2, m, { cast: true });
    // Ridge tiles every few segments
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

// --- Prefab Builders ---------------------------------------------------------

// Machiya (traditional townhouse)
export function machiya(row, k) {
  const { at, w = 6, d = 12, h = 6.5, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.15;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Machiya';
  k.parent.add(g);

  const mWall = k.resolveMat('tsuchikabe');
  const mFrame = k.resolveMat('sugi');
  const mFloor = k.resolveMat('tatami');
  const mEngawa = k.resolveMat('hinoki');

  // Foundation stones
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 6; j++) {
      const sx = -w/2 + 0.4 + i * (w - 0.8) / 3;
      const sz = -d/2 + 0.4 + j * (d - 0.8) / 5;
      k.makeBox(g, 0.35, 0.25, 0.35, sx, 0.12, sz, k.resolveMat('ishi'), { cast: true });
    }
  }

  // Ground floor
  k.makeBox(g, w - 0.4, 0.1, d - 0.4, 0, 0.3, 0, mFloor, { recv: true });
  // Engawa (veranda) on front
  engawa(k, 0, 0.3, d/2 - 0.2, w - 0.8, 1.8, 0);
  // Posts
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    for (const sz of [-d/2 + 0.3, -0.5, d/2 - 2.1]) {
      k.makeBox(g, 0.15, 3.0, 0.15, sx, 1.65, sz, mFrame, { cast: true });
    }
  }
  // Beams
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 3.15, -d/2 + 0.4, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 3.15, -0.5, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 3.15, d/2 - 2.0, mFrame, { cast: true });

  // Shoji screens on front (engawa side)
  shojiScreen(k, 0, 0.3, d/2 - 1.1, w - 1.2, 2.8, 0);

  // Second floor
  k.makeBox(g, w - 0.6, 0.1, d - 2.5, 0, 3.3, -0.8, mFloor, { recv: true });
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    k.makeBox(g, 0.15, 2.8, 0.15, sx, 4.7, -0.8, mFrame, { cast: true });
  }
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 6.0, -0.8, mFrame, { cast: true });
  shojiScreen(k, 0, 3.3, -0.8, w - 1.2, 2.7, 0);

  // Roof
  kawaraRoof(k, 0, 6.2, -0.8, w + 0.4, d - 1.5, 1.8, 0);

  // Noren curtain at entrance
  noren(k, 0, 0.3, d/2 - 1.05, 1.2, 1.6, 'norenIndigo', 0);

  // Solids
  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 3.2, z - d/2, z + d/2 - 1.5, 'machiya_1f', true),
    k.addSolidBox(x - w/2, x + w/2, baseY + 3.2, baseY + 6.2, z - d/2, z - 0.5, 'machiya_2f', true),
  ];

  return { object: g, boxes };
}

// Kominka (traditional folk house with thatched/hipped roof)
export function kominka(row, k) {
  const { at, w = 8, d = 10, h = 7, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.2;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Kominka';
  k.parent.add(g);

  const mWall = k.resolveMat('tsuchikabe');
  const mFrame = k.resolveMat('sugi');
  const mFloor = k.resolveMat('tatami');
  const mRoof = k.resolveMat('hiwada');

  // Foundation
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      const sx = -w/2 + 0.5 + i * (w - 1) / 2;
      const sz = -d/2 + 0.5 + j * (d - 1) / 3;
      k.makeBox(g, 0.4, 0.3, 0.4, sx, 0.15, sz, k.resolveMat('ishi'), { cast: true });
    }
  }

  // Doma (earth floor entrance)
  k.makeBox(g, w - 1, 0.1, d/2 - 0.5, 0, 0.35, -d/4, k.resolveMat('gravel'), { recv: true });
  // Raised floor area
  k.makeBox(g, w - 1, 0.1, d/2 - 0.5, 0, 0.45, d/4, mFloor, { recv: true });

  // Main posts (through both floors)
  for (const sx of [-w/2 + 0.4, w/2 - 0.4]) {
    for (const sz of [-d/2 + 0.4, d/2 - 0.4]) {
      k.makeBox(g, 0.2, 6.0, 0.2, sx, 3.15, sz, mFrame, { cast: true });
    }
  }
  // Center posts for roof support
  k.makeBox(g, 0.25, 6.0, 0.25, 0, 3.15, 0, mFrame, { cast: true });

  // Beams
  k.makeBox(g, w - 0.8, 0.2, 0.2, 0, 3.3, -d/2 + 0.5, mFrame, { cast: true });
  k.makeBox(g, w - 0.8, 0.2, 0.2, 0, 3.3, d/2 - 0.5, mFrame, { cast: true });
  k.makeBox(g, 0.2, 0.2, d - 1, 0, 3.3, 0, mFrame, { cast: true });

  // Second floor joists
  k.makeBox(g, w - 1, 0.1, d - 1, 0, 3.5, 0, mFloor, { recv: true });

  // Walls (tsuchikabe plaster on bamboo lattice)
  for (const [sx, sz, rw, rd] of [
    [-w/2, 0, 0.12, d - 1], [w/2, 0, 0.12, d - 1],
    [0, -d/2, w - 1, 0.12], [0, d/2 - 1.5, w - 1, 0.12]
  ]) {
    k.makeBox(g, rw, 3.0, rd, sx, 1.65, sz, mWall, { cast: true });
  }

  // Shoji on raised floor side
  shojiScreen(k, 0, 0.45, d/2 - 0.8, w - 1.5, 2.8, 0);

  // Irori (hearth) in center of doma
  k.makeBox(g, 1.0, 0.3, 1.0, 0, 0.5, -d/4, k.resolveMat('carbon'), { cast: true });
  k.makeBox(g, 0.8, 0.05, 0.8, 0, 0.8, -d/4, k.resolveMat('steelDull'));
  // Hook above irori
  k.makeBox(g, 0.04, 1.5, 0.04, 0, 1.55, -d/4, k.resolveMat('steelDull'));
  k.makeBox(g, 0.6, 0.04, 0.04, 0, 2.3, -d/4, k.resolveMat('steelDull'));

  // Hipped roof (yosemune)
  const roofH = 2.5;
  const ridgeL = w * 0.4;
  // Main ridge
  k.makeBox(g, ridgeL, 0.3, 0.4, 0, 6.2, 0, mRoof, { cast: true });
  // Sloping sides
  for (let i = 0; i < 8; i++) {
    const t = i / 8;
    const zw = d/2 * (1 - t) + 0.3;
    const y = 3.5 + roofH * t;
    k.makeBox(g, w * (1 - t * 0.5) + 0.4, 0.15, 0.15, 0, y, zw, mRoof, { cast: true });
    k.makeBox(g, w * (1 - t * 0.5) + 0.4, 0.15, 0.15, 0, y, -zw, mRoof, { cast: true });
    const xw = w/2 * (1 - t) + 0.2;
    k.makeBox(g, 0.15, 0.15, d * (1 - t * 0.3) + 0.4, xw, y, 0, mRoof, { cast: true });
    k.makeBox(g, 0.15, 0.15, d * (1 - t * 0.3) + 0.4, -xw, y, 0, mRoof, { cast: true });
  }
  // Ridge ornaments
  for (const sx of [-1, 1]) {
    k.makeMesh(g, new k.THREE.ConeGeometry(0.3, 0.8, 6), mRoof, sx * ridgeL/2, 6.5, 0, { cast: true, r: [-Math.PI/2, 0, 0] });
  }

  // Solids
  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 3.5, z - d/2, z + d/2, 'kominka_1f', true),
    k.addSolidBox(x - w/2, x + w/2, baseY + 3.5, baseY + 6.5, z - d/2, z + d/2, 'kominka_2f', true),
  ];

  return { object: g, boxes };
}

// Shop Cafe
export function shop_cafe(row, k) {
  const { at, w = 7, d = 9, h = 5.5, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.15;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Cafe';
  k.parent.add(g);

  const mWall = k.resolveMat('shikkui');
  const mFrame = k.resolveMat('hinoki');
  const mFloor = k.resolveMat('woodLight');
  const mAccent = k.resolveMat('vermillion');

  // Foundation
  k.makeBox(g, w, 0.2, d, 0, 0.1, 0, k.resolveMat('concrete'), { recv: true, cast: true });

  // Floor
  k.makeBox(g, w - 0.4, 0.1, d - 0.4, 0, 0.3, 0, mFloor, { recv: true });

  // Posts & beams
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    for (const sz of [-d/2 + 0.3, d/2 - 0.3]) {
      k.makeBox(g, 0.15, 4.8, 0.15, sx, 2.55, sz, mFrame, { cast: true });
    }
  }
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.0, -d/2 + 0.4, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.0, d/2 - 0.4, mFrame, { cast: true });
  k.makeBox(g, 0.18, 0.18, d - 0.8, 0, 5.0, 0, mFrame, { cast: true });

  // Large front windows (glass)
  const mGlass = k.resolveMat('glass');
  k.makeBox(g, w - 1.2, 2.5, 0.08, 0, 1.5, d/2 - 0.1, mGlass);
  // Entry door
  shojiScreen(k, -1.2, 0.3, d/2 - 0.1, 1.0, 2.2, 0);

  // Side walls
  k.makeBox(g, 0.12, 3.0, d - 1.5, -w/2 + 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, 0.12, 3.0, d - 1.5, w/2 - 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, w - 0.4, 3.0, 0.12, 0, 1.5, -d/2 + 0.06, mWall, { cast: true });

  // Counter inside
  k.makeBox(g, w - 2, 1.1, 0.6, 0, 0.55, -d/2 + 2.0, k.resolveMat('wood'), { cast: true });
  k.makeBox(g, w - 2, 0.08, 0.7, 0, 1.18, -d/2 + 2.0, k.resolveMat('granite'));
  // Stools
  for (let i = 0; i < 3; i++) {
    const sx = -1.5 + i * 1.5;
    k.makeBox(g, 0.4, 0.6, 0.4, sx, 0.3, -d/2 + 2.8, k.resolveMat('chairGrey'), { cast: true });
  }

  // Menu board
  k.makeBox(g, 1.2, 1.6, 0.05, -w/2 + 1.5, 1.5, d/2 - 0.15, k.resolveMat('woodDark'));
  k.makeBox(g, 0.05, 1.6, 0.05, -w/2 + 0.9, 1.5, d/2 - 0.15, mAccent);

  // Roof (gentle slope)
  kawaraRoof(k, 0, 5.1, 0, w + 0.3, d + 0.3, 1.2, 0);

  // Noren
  noren(k, -1.2, 0.3, d/2 - 0.1, 1.0, 1.8, 'norenBlue', 0);

  // Lantern by entrance
  stoneLantern(k, -w/2 + 1.0, 0.3, d/2 - 1.5, 0.8, true);

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 5.2, z - d/2, z + d/2, 'shop_cafe', true),
  ];
  return { object: g, boxes };
}

// Shop Kimono
export function shop_kimono(row, k) {
  const { at, w = 6, d = 10, h = 6, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.15;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Kimono Shop';
  k.parent.add(g);

  const mWall = k.resolveMat('shikkui');
  const mFrame = k.resolveMat('kiri');
  const mFloor = k.resolveMat('tatami');
  const mAccent = k.resolveMat('vermillion');

  // Foundation
  k.makeBox(g, w, 0.2, d, 0, 0.1, 0, k.resolveMat('concrete'), { recv: true, cast: true });
  k.makeBox(g, w - 0.4, 0.1, d - 0.4, 0, 0.3, 0, mFloor, { recv: true });

  // Posts
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    for (const sz of [-d/2 + 0.3, -0.2, d/2 - 0.3]) {
      k.makeBox(g, 0.15, 5.5, 0.15, sx, 2.9, sz, mFrame, { cast: true });
    }
  }
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.7, -d/2 + 0.4, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.7, -0.2, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.7, d/2 - 0.4, mFrame, { cast: true });

  // Front display windows
  const mGlass = k.resolveMat('glass');
  k.makeBox(g, w - 1, 2.2, 0.08, 0, 1.4, d/2 - 0.1, mGlass);
  // Kimono display stands
  for (let i = 0; i < 3; i++) {
    const sx = -1.5 + i * 1.5;
    k.makeBox(g, 0.3, 1.8, 0.3, sx, 1.2, d/2 - 1.0, k.resolveMat('bambooDark'), { cast: true });
    k.makeBox(g, 0.8, 1.2, 0.04, sx, 1.2, d/2 - 1.3, k.resolveMat('norenRed'));
  }

  // Entry
  shojiScreen(k, 0, 0.3, d/2 - 0.1, 1.2, 2.2, 0);
  noren(k, 0, 0.3, d/2 - 0.1, 1.2, 1.8, 'norenRed', 0);

  // Side walls
  k.makeBox(g, 0.12, 3.0, d - 1.5, -w/2 + 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, 0.12, 3.0, d - 1.5, w/2 - 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, w - 0.4, 3.0, 0.12, 0, 1.5, -d/2 + 0.06, mWall, { cast: true });

  // Interior: tatami rooms with kimono racks
  k.makeBox(g, w - 1, 0.1, d - 3, 0, 3.5, -0.5, mFloor, { recv: true });
  for (const sz of [-1.5, 1.5]) {
    k.makeBox(g, w - 2, 1.8, 0.15, 0, 4.4, sz, k.resolveMat('bambooDark'), { cast: true });
    // Hanging kimono
    for (let i = 0; i < 4; i++) {
      const sx = -1.5 + i * 1.0;
      k.makeBox(g, 0.6, 1.4, 0.03, sx, 4.4, sz + 0.1, k.resolveMat(i % 2 ? 'norenBlue' : 'norenRed'));
    }
  }

  // Roof
  kawaraRoof(k, 0, 5.8, 0, w + 0.3, d + 0.3, 1.5, 0);

  // Lanterns
  stoneLantern(k, -w/2 + 0.8, 0.3, d/2 - 1.2, 0.7, true);
  stoneLantern(k, w/2 - 0.8, 0.3, d/2 - 1.2, 0.7, true);

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 5.8, z - d/2, z + d/2, 'shop_kimono', true),
  ];
  return { object: g, boxes };
}

// Shop Pottery
export function shop_pottery(row, k) {
  const { at, w = 7, d = 9, h = 5.5, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.15;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Pottery Shop';
  k.parent.add(g);

  const mWall = k.resolveMat('tsuchikabe');
  const mFrame = k.resolveMat('sugi');
  const mFloor = k.resolveMat('gravel');
  const mShelf = k.resolveMat('wood');

  // Foundation
  k.makeBox(g, w, 0.2, d, 0, 0.1, 0, k.resolveMat('concrete'), { recv: true, cast: true });
  k.makeBox(g, w - 0.4, 0.1, d - 0.4, 0, 0.3, 0, mFloor, { recv: true });

  // Posts
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    for (const sz of [-d/2 + 0.3, d/2 - 0.3]) {
      k.makeBox(g, 0.15, 5.0, 0.15, sx, 2.65, sz, mFrame, { cast: true });
    }
  }
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.2, -d/2 + 0.4, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.2, d/2 - 0.4, mFrame, { cast: true });
  k.makeBox(g, 0.18, 0.18, d - 0.8, 0, 5.2, 0, mFrame, { cast: true });

  // Front: open with low wall
  k.makeBox(g, w - 1, 0.8, 0.12, 0, 0.4, d/2 - 0.06, mWall, { cast: true });
  // Pottery display on low wall
  const rng = k.rng || Math.random;
  for (let i = 0; i < 8; i++) {
    const sx = -w/2 + 1.0 + i * (w - 2) / 7;
    const h = 0.3 + rng() * 0.4;
    k.makeMesh(g, new k.THREE.CylinderGeometry(0.15, 0.12, h, 12), k.resolveMat('redrock'), sx, 0.8 + h/2, d/2 - 0.5, { cast: true });
  }

  // Side walls
  k.makeBox(g, 0.12, 3.0, d - 1, -w/2 + 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, 0.12, 3.0, d - 1, w/2 - 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, w - 0.4, 3.0, 0.12, 0, 1.5, -d/2 + 0.06, mWall, { cast: true });

  // Interior shelves with pottery
  for (let row = 0; row < 3; row++) {
    const sy = 0.8 + row * 1.2;
    k.makeBox(g, w - 1.5, 0.08, 0.5, 0, sy, -d/2 + 1.5, mShelf, { cast: true });
    for (let i = 0; i < 5; i++) {
      const sx = -w/2 + 1.2 + i * (w - 2.4) / 4;
      const h = 0.25 + rng() * 0.3;
      k.makeMesh(g, new k.THREE.CylinderGeometry(0.1, 0.08, h, 10), k.resolveMat('redrock'), sx, sy + h/2, -d/2 + 1.2, { cast: true });
    }
  }

  // Kiln visible at back
  k.makeBox(g, 1.8, 1.5, 1.8, 0, 0.75, -d/2 + 1.2, k.resolveMat('brick'), { cast: true });
  k.makeBox(g, 0.6, 0.6, 0.6, 0, 1.8, -d/2 + 0.6, k.resolveMat('carbon'), { cast: true });

  // Roof
  kawaraRoof(k, 0, 5.2, 0, w + 0.3, d + 0.3, 1.2, 0);

  // Noren
  noren(k, 0, 0.3, d/2 - 0.1, 1.5, 1.6, 'norenIndigo', 0);

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 5.5, z - d/2, z + d/2, 'shop_pottery', true),
  ];
  return { object: g, boxes };
}

// Shop Izakaya
export function shop_izakaya(row, k) {
  const { at, w = 8, d = 10, h = 6, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.15;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Izakaya';
  k.parent.add(g);

  const mWall = k.resolveMat('shikkuiDark');
  const mFrame = k.resolveMat('sugi');
  const mFloor = k.resolveMat('wood');
  const mAccent = k.resolveMat('vermillion');
  const mLantern = k.resolveMat('norenRed');

  // Foundation
  k.makeBox(g, w, 0.2, d, 0, 0.1, 0, k.resolveMat('concrete'), { recv: true, cast: true });
  k.makeBox(g, w - 0.4, 0.1, d - 0.4, 0, 0.3, 0, mFloor, { recv: true });

  // Posts
  for (const sx of [-w/2 + 0.3, w/2 - 0.3]) {
    for (const sz of [-d/2 + 0.3, 0, d/2 - 0.3]) {
      k.makeBox(g, 0.15, 5.5, 0.15, sx, 2.9, sz, mFrame, { cast: true });
    }
  }
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.7, -d/2 + 0.4, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.7, 0, mFrame, { cast: true });
  k.makeBox(g, w - 0.6, 0.18, 0.18, 0, 5.7, d/2 - 0.4, mFrame, { cast: true });

  // Front: large opening with noren
  shojiScreen(k, -2, 0.3, d/2 - 0.1, 1.5, 2.2, 0);
  shojiScreen(k, 2, 0.3, d/2 - 0.1, 1.5, 2.2, 0);
  noren(k, 0, 0.3, d/2 - 0.1, 3.5, 1.8, 'norenRed', 0);

  // Red lanterns (chochin) at entrance
  for (const sx of [-1.5, 1.5]) {
    const lg = new k.THREE.Group();
    lg.position.set(sx, 2.5, d/2 - 0.5);
    k.parent.add(lg);
    k.makeMesh(lg, new k.THREE.CylinderGeometry(0.25, 0.25, 0.5, 12), mLantern, 0, 0, 0, { cast: true });
    k.makeMesh(lg, new k.THREE.SphereGeometry(0.15, 8, 6), k.resolveMat('goldLeaf'), 0, 0.35, 0);
    k.makeMesh(lg, new k.THREE.SphereGeometry(0.15, 8, 6), k.resolveMat('goldLeaf'), 0, -0.35, 0);
    // Text on lantern
    k.makeBox(lg, 0.3, 0.05, 0.02, 0, 0, 0.26, k.resolveMat('goldLeaf'));
  }

  // Side walls
  k.makeBox(g, 0.12, 3.0, d - 1.5, -w/2 + 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, 0.12, 3.0, d - 1.5, w/2 - 0.06, 1.5, 0, mWall, { cast: true });
  k.makeBox(g, w - 0.4, 3.0, 0.12, 0, 1.5, -d/2 + 0.06, mWall, { cast: true });

  // Interior: counter and tables
  k.makeBox(g, w - 2, 1.1, 0.7, 0, 0.55, -d/2 + 2.0, k.resolveMat('wood'), { cast: true });
  k.makeBox(g, w - 2, 0.08, 0.8, 0, 1.18, -d/2 + 2.0, k.resolveMat('granite'));
  // Bar stools
  for (let i = 0; i < 4; i++) {
    const sx = -2.5 + i * 1.7;
    k.makeBox(g, 0.35, 0.65, 0.35, sx, 0.32, -d/2 + 2.8, k.resolveMat('chairGrey'), { cast: true });
  }
  // Low tables with zabuton
  for (const sz of [-0.5, 1.5]) {
    k.makeBox(g, 1.2, 0.3, 1.2, -1.8, 0.15, sz, k.resolveMat('woodLight'), { cast: true });
    k.makeBox(g, 1.2, 0.3, 1.2, 1.8, 0.15, sz, k.resolveMat('woodLight'), { cast: true });
    for (const [sx, ssz] of [[-1.8, sz], [1.8, sz]]) {
      for (const dx of [-0.5, 0.5]) {
        k.makeBox(g, 0.5, 0.08, 0.5, sx + dx, 0.45, ssz, k.resolveMat('norenBlue'));
      }
    }
  }

  // Second floor seating
  k.makeBox(g, w - 1, 0.1, d - 2, 0, 3.5, -0.5, mFloor, { recv: true });
  k.makeBox(g, 0.12, 2.0, d - 2.5, -w/2 + 0.06, 4.5, -0.5, mWall, { cast: true });
  k.makeBox(g, 0.12, 2.0, d - 2.5, w/2 - 0.06, 4.5, -0.5, mWall, { cast: true });
  shojiScreen(k, 0, 3.5, -0.5, w - 1.5, 2.0, 0);

  // Roof
  kawaraRoof(k, 0, 5.8, 0, w + 0.3, d + 0.3, 1.5, 0);

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 5.8, z - d/2, z + d/2, 'shop_izakaya', true),
  ];
  return { object: g, boxes };
}

// Japanese Garden
export function japanese_garden(row, k) {
  const { at, w = 16, d = 16, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.1;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Japanese Garden';
  k.parent.add(g);

  const mStone = k.resolveMat('ishi');
  const mMoss = k.resolveMat('moss');
  const mGravel = k.resolveMat('gravel');
  const mBamboo = k.resolveMat('bamboo');
  const mWater = k.resolveMat('waterKoi');

  // Gravel base (karesansui style)
  k.makeBox(g, w, 0.1, d, 0, 0.05, 0, mGravel, { recv: true });

  // Stepping stones path
  const pathPoints = [
    [-w/2 + 2, -d/2 + 2], [-w/2 + 4, -d/2 + 5], [-w/2 + 5, -d/2 + 9],
    [-1, -2], [1, 2], [3, 5], [w/2 - 4, d/2 - 5], [w/2 - 2, d/2 - 2]
  ];
  for (const [px, pz] of pathPoints) {
    k.makeBox(g, 0.7 + k.rng() * 0.4, 0.12, 0.5 + k.rng() * 0.3, px, 0.11, pz, mStone, { cast: true, recv: true });
    // Moss around stones
    if (k.rng() > 0.5) {
      k.makeBox(g, 0.9, 0.03, 0.7, px, 0.14, pz, mMoss);
    }
  }

  // Koi pond (center)
  const pondW = w * 0.45, pondD = d * 0.4;
  k.makeBox(g, pondW, 0.6, pondD, 0, 0.2, 0, mWater, { recv: true });
  // Pond edge stones
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = Math.max(pondW, pondD) / 2 + 0.2;
    k.makeBox(g, 0.6, 0.25, 0.4, Math.cos(a) * r, 0.15, Math.sin(a) * r, mStone, { cast: true, r: [0, a, 0] });
  }
  // Koi fish
  for (let i = 0; i < 5; i++) {
    const a = k.rng() * Math.PI * 2;
    const r = k.rng() * (Math.min(pondW, pondD) / 2 - 0.5);
    const fish = new k.THREE.Group();
    fish.position.set(Math.cos(a) * r, 0.35, Math.sin(a) * r);
    fish.rotation.y = a + Math.PI / 2;
    g.add(fish);
    const colors = ['koiOrange', 'koiWhite', 'koiBlack'];
    k.makeMesh(fish, new k.THREE.ConeGeometry(0.08, 0.5, 6), k.resolveMat(colors[i % 3]), 0, 0, 0, { cast: true, r: [0, 0, -Math.PI/2] });
    k.makeMesh(fish, new k.THREE.ConeGeometry(0.12, 0.2, 6), k.resolveMat(colors[i % 3]), 0, 0, -0.25, { cast: true, r: [0, 0, Math.PI/2] });
  }

  // Bamboo grove (back)
  for (let i = 0; i < 12; i++) {
    const sx = -w/2 + 1.5 + i * (w - 3) / 11;
    const sz = d/2 - 2.5;
    const h = 4 + k.rng() * 2;
    k.makeBox(g, 0.12, h, 0.12, sx, h/2, sz, mBamboo, { cast: true });
    // Branches
    for (let j = 0; j < 3; j++) {
      k.makeBox(g, 0.06, 0.06, 1.2, sx, h * (0.4 + j * 0.2), sz + 0.6, mBamboo, { r: [0, 0, -0.3] });
    }
  }

  // Maple tree (front left)
  const mapleMat = k.resolveMat('mapleLeaf');
  const mapleTrunk = k.resolveMat('bark');
  k.makeBox(g, 0.4, 2.5, 0.4, -w/2 + 2.5, 1.25, -d/2 + 3, mapleTrunk, { cast: true });
  for (let i = 0; i < 4; i++) {
    k.makeMesh(g, new k.THREE.SphereGeometry(1.2 - i * 0.2, 8, 6), mapleMat, -w/2 + 2.5, 3.0 + i * 0.5, -d/2 + 3, { cast: true });
  }

  // Cherry tree (front right)
  const cherryMat = k.resolveMat('cherryLeaf');
  const cherryTrunk = k.resolveMat('bark');
  k.makeBox(g, 0.35, 2.2, 0.35, w/2 - 2.5, 1.1, -d/2 + 3, cherryTrunk, { cast: true });
  for (let i = 0; i < 3; i++) {
    k.makeMesh(g, new k.THREE.SphereGeometry(1.0 - i * 0.15, 8, 6), cherryMat, w/2 - 2.5, 2.8 + i * 0.4, -d/2 + 3, { cast: true });
  }

  // Stone lanterns
  stoneLantern(k, -w/2 + 3, 0.1, -d/2 + 5, 0.9, true);
  stoneLantern(k, w/2 - 3, 0.1, d/2 - 5, 0.9, true);
  stoneLantern(k, 0, 0.1, 0, 1.0, true);

  // Tsukubai (water basin)
  k.makeBox(g, 0.8, 0.3, 0.8, -2, 0.15, -2, mStone, { cast: true });
  k.makeBox(g, 0.5, 0.15, 0.5, -2, 0.45, -2, mWater);
  // Bamboo pipe
  k.makeBox(g, 0.08, 0.8, 0.08, -2.4, 0.8, -2, mBamboo, { cast: true });
  k.makeBox(g, 0.4, 0.08, 0.08, -2.2, 1.2, -2, mBamboo, { cast: true });

  // Raked gravel patterns (visual)
  const rakeMat = k.resolveMat({ hex: 0xa89888, texType: 'gravel', repeatX: 20, repeatY: 20, roughness: 0.95 });
  for (let i = 0; i < 5; i++) {
    const sz = -d/2 + 3 + i * 2.5;
    k.makeBox(g, w - 4, 0.02, 0.8, 0, 0.12, sz, rakeMat);
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 0.5, z - d/2, z + d/2, 'japanese_garden', false),
  ];
  return { object: g, boxes };
}

// Onsen (hot spring bathhouse)
export function onsen(row, k) {
  const { at, w = 12, d = 14, h = 6, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.15;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Onsen';
  k.parent.add(g);

  const mWall = k.resolveMat('shikkui');
  const mFrame = k.resolveMat('hinoki');
  const mFloor = k.resolveMat('woodLight');
  const mTile = k.resolveMat({ hex: 0x2a5a7a, texType: 'tile', repeatX: 6, repeatY: 6, roughness: 0.3 });
  const mWater = k.resolveMat({ hex: 0x4aa8d8, metalness: 0.05, roughness: 0.9, transparent: true, opacity: 0.7, emissive: 0x2a5a7a, emissiveIntensity: 0.3 });
  const mSteam = k.resolveMat({ hex: 0xe0e8f0, transparent: true, opacity: 0.15 });

  // Foundation
  k.makeBox(g, w, 0.2, d, 0, 0.1, 0, k.resolveMat('concrete'), { recv: true, cast: true });

  // Genkan (entrance)
  k.makeBox(g, 3, 0.1, 2.5, 0, 0.3, d/2 - 1.25, mFloor, { recv: true });
  // Shoe shelves
  k.makeBox(g, 2.5, 0.3, 0.4, 0, 0.15, d/2 - 0.2, k.resolveMat('wood'), { cast: true });
  k.makeBox(g, 2.5, 0.3, 0.4, 0, 0.45, d/2 - 0.2, k.resolveMat('wood'), { cast: true });

  // Noren at entrance
  noren(k, 0, 0.3, d/2 - 1.2, 2.5, 1.6, 'norenBlue', 0);

  // Main posts
  for (const sx of [-w/2 + 0.4, w/2 - 0.4]) {
    for (const sz of [-d/2 + 0.4, 0, d/2 - 2.5]) {
      k.makeBox(g, 0.18, 5.5, 0.18, sx, 2.9, sz, mFrame, { cast: true });
    }
  }
  k.makeBox(g, w - 0.8, 0.2, 0.2, 0, 5.7, -d/2 + 0.5, mFrame, { cast: true });
  k.makeBox(g, w - 0.8, 0.2, 0.2, 0, 5.7, 0, mFrame, { cast: true });
  k.makeBox(g, w - 0.8, 0.2, 0.2, 0, 5.7, d/2 - 2.5, mFrame, { cast: true });

  // Changing rooms (left and right of entrance)
  for (const sx of [-w/2 + 1.5, w/2 - 1.5]) {
    k.makeBox(g, 2.5, 0.1, 2.5, sx, 0.3, d/2 - 3.75, mFloor, { recv: true });
    k.makeBox(g, 0.12, 2.0, 2.5, sx - 1.25, 1.0, d/2 - 3.75, mWall, { cast: true });
    k.makeBox(g, 0.12, 2.0, 2.5, sx + 1.25, 1.0, d/2 - 3.75, mWall, { cast: true });
    // Lockers
    k.makeBox(g, 2.0, 1.8, 0.4, sx, 0.9, d/2 - 2.5, k.resolveMat('wood'), { cast: true });
  }

  // Bathing area (large tiled room)
  k.makeBox(g, w - 1, 0.1, d - 6, 0, 0.3, -1, mTile, { recv: true });
  // Washing stations
  for (let i = 0; i < 4; i++) {
    const sx = -w/2 + 2 + i * (w - 4) / 3;
    k.makeBox(g, 0.8, 0.9, 0.8, sx, 0.45, -1.5, k.resolveMat('wood'), { cast: true });
    k.makeBox(g, 0.1, 1.2, 0.1, sx, 1.3, -1.5, k.resolveMat('bamboo'), { cast: true });
    k.makeBox(g, 0.4, 0.08, 0.4, sx, 1.5, -1.5, k.resolveMat('woodLight'));
  }

  // Indoor bath (ofuro)
  const bathW = w - 3, bathD = d - 8;
  k.makeBox(g, bathW, 0.6, bathD, 0, 0.3, -d/2 + 3.5, mTile, { cast: true, recv: true });
  k.makeBox(g, bathW - 0.4, 0.5, bathD - 0.4, 0, 0.55, -d/2 + 3.5, mWater, { recv: true });
  // Steam
  k.makeBox(g, bathW - 0.8, 1.5, bathD - 0.8, 0, 1.3, -d/2 + 3.5, mSteam);

  // Outdoor bath (rotenburo) - attached to back
  const outW = 5, outD = 4;
  k.makeBox(g, outW, 0.6, outD, 0, 0.3, -d/2 - 1.5, k.resolveMat('ishiMoss'), { cast: true, recv: true });
  k.makeBox(g, outW - 0.4, 0.5, outD - 0.4, 0, 0.55, -d/2 - 1.5, mWater, { recv: true });
  k.makeBox(g, outW - 0.8, 1.5, outD - 0.8, 0, 1.3, -d/2 - 1.5, mSteam);
  // Natural rocks around outdoor bath
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const r = Math.max(outW, outD) / 2 + 0.3;
    k.makeBox(g, 0.7, 0.5, 0.5, Math.cos(a) * r, 0.25, -d/2 - 1.5 + Math.sin(a) * r, k.resolveMat('ishiMoss'), { cast: true, r: [0, a, 0] });
  }

  // Walls
  k.makeBox(g, 0.12, 3.0, d - 6.5, -w/2 + 0.06, 1.5, -1.5, mWall, { cast: true });
  k.makeBox(g, 0.12, 3.0, d - 6.5, w/2 - 0.06, 1.5, -1.5, mWall, { cast: true });
  k.makeBox(g, w - 0.4, 3.0, 0.12, 0, 1.5, -d/2 + 0.06, mWall, { cast: true });
  // Back wall with window to nature
  const mGlass = k.resolveMat('glass');
  k.makeBox(g, w - 2, 1.5, 0.08, 0, 1.5, -d/2 + 3.5 - bathD/2, mGlass);

  // Roof
  kawaraRoof(k, 0, 5.8, -1, w + 0.3, d - 3, 1.5, 0);
  // Outdoor bath roof (small)
  kawaraRoof(k, 0, 5.8, -d/2 - 1.5, outW + 0.3, outD + 0.3, 1.0, 0);

  // Stone lanterns at entrance
  stoneLantern(k, -2, 0.3, d/2 - 0.5, 0.8, true);
  stoneLantern(k, 2, 0.3, d/2 - 0.5, 0.8, true);

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 5.8, z - d/2, z + d/2, 'onsen', true),
  ];
  return { object: g, boxes };
}

// Prop Cherry Tree
export function prop_cherry(row, k) {
  const { at, s = 1, ry = 0, variant = 'spring' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Cherry Tree';
  k.parent.add(g);

  const scale = s;
  const trunkMat = k.resolveMat('bark');
  const leafMat = k.resolveMat(variant === 'autumn' ? 'cherryLeafDark' : 'cherryLeaf');

  // Trunk
  k.makeBox(g, 0.4 * scale, 2.0 * scale, 0.4 * scale, 0, 1.0 * scale, 0, trunkMat, { cast: true });
  // Main branches
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const len = 1.5 * scale;
    k.makeBox(g, 0.15 * scale, 0.15 * scale, len, Math.cos(a) * len/2, 2.2 * scale, Math.sin(a) * len/2, trunkMat, { cast: true, r: [0, a, -0.3] });
  }
  // Canopy clusters
  const canopyColor = variant === 'autumn' ? 0xff8fa3 : 0xffb7c5;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const r = 1.8 * scale;
    const h = 3.0 * scale + k.rng() * 0.5 * scale;
    k.makeMesh(g, new k.THREE.SphereGeometry(1.2 * scale, 8, 6), leafMat, Math.cos(a) * r, h, Math.sin(a) * r, { cast: true });
  }
  // Top cluster
  k.makeMesh(g, new k.THREE.SphereGeometry(1.5 * scale, 8, 6), leafMat, 0, 4.0 * scale, 0, { cast: true });

  // Falling petals (visual particles - represented as small planes)
  if (variant === 'spring') {
    const petalMat = k.resolveMat({ hex: 0xffd0dc, transparent: true, opacity: 0.7, side: 2 });
    for (let i = 0; i < 20; i++) {
      const a = k.rng() * Math.PI * 2;
      const r = k.rng() * 3 * scale;
      const h = k.rng() * 4 * scale;
      k.makeMesh(g, new k.THREE.PlaneGeometry(0.1 * scale, 0.1 * scale), petalMat, Math.cos(a) * r, h, Math.sin(a) * r, { cast: false, r: [k.rng() * Math.PI, 0, k.rng() * Math.PI] });
    }
  }

  const boxes = [
    k.addSolidBox(x - 0.5 * scale, x + 0.5 * scale, baseY, baseY + 2.5 * scale, z - 0.5 * scale, z + 0.5 * scale, 'cherry_trunk', false),
  ];
  return { object: g, boxes };
}

// Prop Maple Tree
export function prop_maple(row, k) {
  const { at, s = 1, ry = 0, variant = 'autumn' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Maple Tree';
  k.parent.add(g);

  const scale = s;
  const trunkMat = k.resolveMat('bark');
  const leafMat = k.resolveMat(variant === 'spring' ? 'mapleLeaf' : 'mapleLeafAutumn');

  // Trunk (often multi-trunk for maple)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    k.makeBox(g, 0.25 * scale, 1.8 * scale, 0.25 * scale, Math.cos(a) * 0.2 * scale, 0.9 * scale, Math.sin(a) * 0.2 * scale, trunkMat, { cast: true });
  }
  // Canopy - layered
  for (let layer = 0; layer < 3; layer++) {
    const h = 2.2 * scale + layer * 0.8 * scale;
    const r = 1.5 * scale - layer * 0.2 * scale;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + layer * 0.2;
      k.makeMesh(g, new k.THREE.SphereGeometry(r, 8, 6), leafMat, Math.cos(a) * r * 0.7, h, Math.sin(a) * r * 0.7, { cast: true });
    }
  }
  // Top
  k.makeMesh(g, new k.THREE.SphereGeometry(1.2 * scale, 8, 6), leafMat, 0, 4.2 * scale, 0, { cast: true });

  const boxes = [
    k.addSolidBox(x - 0.4 * scale, x + 0.4 * scale, baseY, baseY + 2.0 * scale, z - 0.4 * scale, z + 0.4 * scale, 'maple_trunk', false),
  ];
  return { object: g, boxes };
}

// Prop Gingko Tree
export function prop_gingko(row, k) {
  const { at, s = 1, ry = 0, variant = 'autumn' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Gingko Tree';
  k.parent.add(g);

  const scale = s;
  const trunkMat = k.resolveMat('bark');
  const leafMat = k.resolveMat('gingkoLeaf');

  // Straight trunk
  k.makeBox(g, 0.5 * scale, 3.0 * scale, 0.5 * scale, 0, 1.5 * scale, 0, trunkMat, { cast: true });
  // Distinctive fan-shaped canopy (more conical)
  for (let layer = 0; layer < 4; layer++) {
    const h = 2.5 * scale + layer * 1.0 * scale;
    const r = 1.0 * scale + layer * 0.4 * scale;
    const count = 4 + layer * 2;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      k.makeMesh(g, new k.THREE.ConeGeometry(0.6 * scale, 0.8 * scale, 6), leafMat, Math.cos(a) * r * 0.5, h, Math.sin(a) * r * 0.5, { cast: true, r: [-Math.PI/2, 0, 0] });
    }
  }
  // Top cone
  k.makeMesh(g, new k.THREE.ConeGeometry(1.2 * scale, 1.5 * scale, 8), leafMat, 0, 6.0 * scale, 0, { cast: true, r: [-Math.PI/2, 0, 0] });

  // Fallen leaves on ground (autumn)
  if (variant === 'autumn') {
    const fallenMat = k.resolveMat({ hex: 0xf0d840, transparent: true, opacity: 0.6, side: 2 });
    for (let i = 0; i < 30; i++) {
      const a = k.rng() * Math.PI * 2;
      const r = k.rng() * 2.5 * scale;
      k.makeMesh(g, new k.THREE.PlaneGeometry(0.12 * scale, 0.12 * scale), fallenMat, Math.cos(a) * r, 0.05, Math.sin(a) * r, { r: [-Math.PI/2, 0, k.rng() * Math.PI] });
    }
  }

  const boxes = [
    k.addSolidBox(x - 0.5 * scale, x + 0.5 * scale, baseY, baseY + 3.5 * scale, z - 0.5 * scale, z + 0.5 * scale, 'gingko_trunk', false),
  ];
  return { object: g, boxes };
}

// Prop Zelkova Tree (Keyaki)
export function prop_zelkova(row, k) {
  const { at, s = 1, ry = 0 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = 'Zelkova Tree';
  k.parent.add(g);

  const scale = s;
  const trunkMat = k.resolveMat('bark');
  const leafMat = k.resolveMat('zelkovaLeaf');

  // Majestic trunk with buttress roots
  k.makeBox(g, 0.7 * scale, 2.5 * scale, 0.7 * scale, 0, 1.25 * scale, 0, trunkMat, { cast: true });
  // Buttress roots
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    k.makeBox(g, 0.15 * scale, 0.15 * scale, 1.2 * scale, Math.cos(a) * 0.8 * scale, 0.1, Math.sin(a) * 0.8 * scale, trunkMat, { cast: true, r: [0, a, 0] });
  }
  // Broad spreading canopy (vase-shaped)
  for (let layer = 0; layer < 5; layer++) {
    const h = 2.5 * scale + layer * 0.7 * scale;
    const r = 1.2 * scale + layer * 0.5 * scale;
    const count = 6 + layer * 2;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      k.makeMesh(g, new k.THREE.SphereGeometry(0.7 * scale, 8, 6), leafMat, Math.cos(a) * r * 0.6, h, Math.sin(a) * r * 0.6, { cast: true });
    }
  }
  // Upper canopy
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    k.makeMesh(g, new k.THREE.SphereGeometry(1.0 * scale, 8, 6), leafMat, Math.cos(a) * 2.5 * scale, 5.5 * scale, Math.sin(a) * 2.5 * scale, { cast: true });
  }
  k.makeMesh(g, new k.THREE.SphereGeometry(1.5 * scale, 8, 6), leafMat, 0, 6.0 * scale, 0, { cast: true });

  const boxes = [
    k.addSolidBox(x - 0.8 * scale, x + 0.8 * scale, baseY, baseY + 3.0 * scale, z - 0.8 * scale, z + 0.8 * scale, 'zelkova_trunk', false),
  ];
  return { object: g, boxes };
}

// Prop Koi Pond
export function prop_koi_pond(row, k) {
  const { at, w = 6, d = 4, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Koi Pond';
  k.parent.add(g);

  const mWater = k.resolveMat('waterKoi');
  const mStone = k.resolveMat('ishi');
  const mMoss = k.resolveMat('moss');
  const mGravel = k.resolveMat('gravel');

  // Pond basin
  k.makeBox(g, w, 0.8, d, 0, 0.3, 0, mWater, { recv: true });
  // Pond bottom texture
  k.makeBox(g, w - 0.4, 0.02, d - 0.4, 0, 0.01, 0, k.resolveMat({ hex: 0x1a2a3a, roughness: 0.9 }));

  // Edge stones
  const stones = 14;
  for (let i = 0; i < stones; i++) {
    const a = (i / stones) * Math.PI * 2;
    const rw = w/2 + 0.15, rd = d/2 + 0.15;
    const sx = Math.cos(a) * rw, sz = Math.sin(a) * rd;
    k.makeBox(g, 0.5 + k.rng() * 0.3, 0.3, 0.4 + k.rng() * 0.2, sx, 0.2, sz, mStone, { cast: true, r: [0, a + Math.PI/2, 0] });
    // Moss on some stones
    if (k.rng() > 0.6) {
      k.makeBox(g, 0.4, 0.05, 0.3, sx, 0.45, sz, mMoss);
    }
  }

  // Stepping stones across
  for (let i = 0; i < 3; i++) {
    const t = (i + 1) / 4;
    const sz = -d/2 + t * d;
    k.makeBox(g, 0.6, 0.12, 0.4, 0, 0.35, sz, mStone, { cast: true, recv: true });
  }

  // Koi fish
  const koiColors = ['koiOrange', 'koiWhite', 'koiBlack', 'koiOrange', 'koiWhite'];
  for (let i = 0; i < 6; i++) {
    const fish = new k.THREE.Group();
    const a = k.rng() * Math.PI * 2;
    const r = k.rng() * Math.min(w, d) / 2 * 0.7;
    fish.position.set(Math.cos(a) * r, 0.4, Math.sin(a) * r);
    fish.rotation.y = a + Math.PI / 2 + (k.rng() - 0.5) * 0.5;
    g.add(fish);
    const len = 0.35 + k.rng() * 0.15;
    k.makeMesh(fish, new k.THREE.ConeGeometry(0.06, len, 6), k.resolveMat(koiColors[i % koiColors.length]), 0, 0, 0, { cast: true, r: [0, 0, -Math.PI/2] });
    k.makeMesh(fish, new k.THREE.ConeGeometry(0.08, 0.15, 6), k.resolveMat(koiColors[i % koiColors.length]), 0, 0, -len * 0.6, { cast: true, r: [0, 0, Math.PI/2] });
  }

  // Water lilies
  for (let i = 0; i < 4; i++) {
    const a = k.rng() * Math.PI * 2;
    const r = k.rng() * Math.min(w, d) / 2 * 0.6;
    k.makeMesh(g, new k.THREE.CylinderGeometry(0.3, 0.3, 0.04, 8), k.resolveMat('foliageDark'), Math.cos(a) * r, 0.42, Math.sin(a) * r, { cast: true });
    // Flower
    if (k.rng() > 0.5) {
      k.makeMesh(g, new k.THREE.SphereGeometry(0.12, 6, 4), k.resolveMat({ hex: 0xffb6c1, emissive: 0xffb6c1, emissiveIntensity: 0.3 }), Math.cos(a) * r, 0.5, Math.sin(a) * r);
    }
  }

  // Surrounding gravel
  k.makeBox(g, w + 2, 0.05, d + 2, 0, 0.55, 0, mGravel, { recv: true });

  // Stone lantern at corner
  stoneLantern(k, w/2 + 0.8, 0.3, d/2 + 0.8, 0.8, true);

  const boxes = [
    k.addSolidBox(x - w/2 - 0.5, x + w/2 + 0.5, baseY, baseY + 0.8, z - d/2 - 0.5, z + d/2 + 0.5, 'koi_pond', false),
  ];
  return { object: g, boxes };
}

// Export all builders
export const JP_HILLTOWN_BUILDERS = {
  machiya,
  kominka,
  shop_cafe,
  shop_kimono,
  shop_pottery,
  shop_izakaya,
  japanese_garden,
  onsen,
  prop_cherry,
  prop_maple,
  prop_gingko,
  prop_zelkova,
  prop_koi_pond,
};

export default JP_HILLTOWN_BUILDERS;
