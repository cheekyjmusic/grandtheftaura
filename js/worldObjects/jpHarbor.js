// =============================================================================
// jpHarbor.js — Japanese Harbor & Coastal Prefab Builders
//
// Authentic harbor architecture for the Aura Hills coastal district.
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
function makeBoxBatcher(material) {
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

function flushInstances(parent, geometry, material, transforms, opts = {}) {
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
  // Concrete & stone
  concreteDark: { hex: 0x3d3d3d, texType: 'concrete', repeatX: 8, repeatY: 8, roughness: 0.85 },
  concreteWet:  { hex: 0x2a2a2a, texType: 'concrete', repeatX: 6, repeatY: 6, roughness: 0.7, metalness: 0.1 },
  seawallConcrete: { hex: 0x4a4a4a, texType: 'concrete', repeatX: 4, repeatY: 12, roughness: 0.8, bumpScale: 0.02 },
  stoneDark:    { hex: 0x3a3a3a, texType: 'stone', repeatX: 3, repeatY: 3, roughness: 0.9 },
  stoneMoss:    { hex: 0x4a5a3a, texType: 'stone', repeatX: 3, repeatY: 3, roughness: 0.95 },
  tetrapod:     { hex: 0x5a5a5a, texType: 'concrete', repeatX: 2, repeatY: 2, roughness: 0.85 },

  // Wood & decking
  deckWood:     { hex: 0x8b7355, texType: 'wood', repeatX: 20, repeatY: 2, roughness: 0.82 },
  deckWoodWet:  { hex: 0x6b5a45, texType: 'wood', repeatX: 20, repeatY: 2, roughness: 0.75, metalness: 0.1 },
  pierPiling:   { hex: 0x4a3a2a, texType: 'wood', repeatX: 1, repeatY: 8, roughness: 0.9 },
  fender:       { hex: 0x2a2a2a, texType: 'rubber', repeatX: 1, repeatY: 4, roughness: 0.9 },

  // Metals
  steelGalv:    { hex: 0x9ca3af, texType: 'brushedsteel', metalness: 0.8, roughness: 0.3 },
  steelRusted:  { hex: 0x8b4513, texType: 'brushedsteel', metalness: 0.6, roughness: 0.6 },
  steelPainted: { hex: 0xe0e0e0, texType: 'brushedsteel', metalness: 0.7, roughness: 0.35 },
  craneYellow:  { hex: 0xffd600, metalness: 0.3, roughness: 0.4 },
  craneRed:     { hex: 0xcc0000, metalness: 0.3, roughness: 0.4 },
  craneBlue:    { hex: 0x1e3a8a, metalness: 0.3, roughness: 0.4 },

  // Roofing
  roofMetal:    { hex: 0x666666, texType: 'corrugated', repeatX: 8, repeatY: 4, metalness: 0.7, roughness: 0.4 },
  roofTile:     { hex: 0x8b2a1a, texType: 'kawara', repeatX: 5, repeatY: 3, roughness: 0.7 },

  // Glass
  glassClear:   { hex: 0x88ccff, metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.25 },
  glassDark:    { hex: 0x1a1a2e, metalness: 0.85, roughness: 0.08, transparent: true, opacity: 0.3 },

  // Water & marine
  waterClear:   { hex: 0x2aa8d8, metalness: 0.05, roughness: 0.9, transparent: true, opacity: 0.6 },
  waterDeep:    { hex: 0x1a3a5a, metalness: 0.05, roughness: 0.9, transparent: true, opacity: 0.8 },
  waterShallow: { hex: 0x4ecdc4, metalness: 0.05, roughness: 0.9, transparent: true, opacity: 0.5 },

  // Marine life / details
  seaweedGreen: { hex: 0x2d6b2d, roughness: 0.9, flatShading: true },
  seaweedBrown: { hex: 0x5a4a2a, roughness: 0.9, flatShading: true },
  barnacle:     { hex: 0x6b6b6b, roughness: 1.0, flatShading: true },
  mussel:       { hex: 0x3a2a2a, roughness: 0.95, flatShading: true },
  coralPink:    { hex: 0xff6b6b, roughness: 0.85, flatShading: true },
  coralOrange:  { hex: 0xff8c4a, roughness: 0.85, flatShading: true },
  anemone:      { hex: 0xff69b4, roughness: 0.9, flatShading: true },
  starfish:     { hex: 0xff6b35, roughness: 0.9, flatShading: true },
  crabRed:      { hex: 0xcc3333, roughness: 0.9, flatShading: true },
  crabBlue:     { hex: 0x3366cc, roughness: 0.9, flatShading: true },

  // Sand & ground
  sandWet:      { hex: 0x8b7a5a, texType: 'sand', repeatX: 6, repeatY: 6, roughness: 0.96 },
  sandDry:      { hex: 0xe8d3a2, texType: 'sand', repeatX: 6, repeatY: 6, roughness: 0.96 },
  gravel:       { hex: 0xb8a898, texType: 'gravel', repeatX: 8, repeatY: 8, roughness: 0.95 },

  // Signage & safety
  signFrame:    { hex: 0x1a1a1a, roughness: 0.4 },
  signBack:     { hex: 0x0a0a0a, roughness: 0.9 },
  hazardYellow: { hex: 0xffcc00, emissive: 0xffcc00, emissiveIntensity: 0.5 },
  hazardRed:    { hex: 0xff3300, emissive: 0xff3300, emissiveIntensity: 0.5 },
  navGreen:     { hex: 0x00ff00, emissive: 0x00ff00, emissiveIntensity: 1.5 },
  navRed:       { hex: 0xff0000, emissive: 0xff0000, emissiveIntensity: 1.5 },
  navWhite:     { hex: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.0 },
  navYellow:    { hex: 0xffff00, emissive: 0xffff00, emissiveIntensity: 1.0 },

  // Boat colors
  boatWhite:    { hex: 0xf5f5f5, roughness: 0.3, metalness: 0.2 },
  boatBlue:     { hex: 0x1e3a8a, roughness: 0.3, metalness: 0.2 },
  boatRed:      { hex: 0x991b1b, roughness: 0.3, metalness: 0.2 },
  boatYellow:   { hex: 0xfbbf24, roughness: 0.3, metalness: 0.2 },
  boatGreen:    { hex: 0x166534, roughness: 0.3, metalness: 0.2 },
};

// Register materials
for (const [name, spec] of Object.entries(MATS)) {
  resolveMat(name, spec);
}

// --- Helper functions --------------------------------------------------------

function piling(k, x, y, z, h, mat = 'pierPiling', ry = 0) {
  const m = k.resolveMat(mat);
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Main piling
  k.makeBox(g, 0.4, h, 0.4, 0, h/2, 0, m, { cast: true });
  // Barnacles at waterline
  k.makeBox(g, 0.45, 0.3, 0.45, 0, 0.15, 0, k.resolveMat('barnacle'), { cast: true });
  // Mussel clusters
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    k.makeBox(g, 0.08, 0.4, 0.08, Math.cos(a) * 0.25, 0.2, Math.sin(a) * 0.25, k.resolveMat('mussel'), { cast: true });
  }
  return g;
}

function fenderPile(k, x, y, z, h, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Timber fender
  k.makeBox(g, 0.5, h, 0.3, 0, h/2, 0, k.resolveMat('fender'), { cast: true });
  // Steel bracket
  k.makeBox(g, 0.55, 0.2, 0.1, 0, h - 0.1, 0.15, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, 0.55, 0.2, 0.1, 0, 0.1, 0.15, k.resolveMat('steelGalv'), { cast: true });
  return g;
}

function mooringBollard(k, x, y, z, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Base
  k.makeBox(g, 0.5, 0.3, 0.5, 0, 0.15, 0, k.resolveMat('steelGalv'), { cast: true });
  // Post
  k.makeBox(g, 0.25, 1.0, 0.25, 0, 0.8, 0, k.resolveMat('steelGalv'), { cast: true });
  // Horns
  for (const sx of [-1, 1]) {
    k.makeBox(g, 0.15, 0.4, 0.15, sx * 0.2, 1.1, 0, k.resolveMat('steelGalv'), { cast: true, r: [0, 0, sx * 0.3] });
  }
  return g;
}

function cleat(k, x, y, z, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  k.makeBox(g, 0.6, 0.15, 0.2, 0, 0.075, 0, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, 0.15, 0.25, 0.2, -0.225, 0.275, 0, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, 0.15, 0.25, 0.2, 0.225, 0.275, 0, k.resolveMat('steelGalv'), { cast: true });
  return g;
}

function lifeRing(k, x, y, z, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Ring
  const ringGeo = new THREE.TorusGeometry(0.35, 0.06, 8, 16);
  k.makeMesh(g, ringGeo, k.resolveMat('hazardRed'), 0, 0, 0, { cast: true });
  // White strips
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    k.makeBox(g, 0.08, 0.08, 0.12, Math.cos(a) * 0.35, Math.sin(a) * 0.35, 0, k.resolveMat('white'), { cast: true, r: [0, a, 0] });
  }
  // Rope
  k.makeBox(g, 0.03, 1.5, 0.03, 0.35, 0.75, 0, k.resolveMat('white'), { cast: true });
  return g;
}

function navigationLight(k, x, y, z, color = 'navGreen', ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Pole
  k.makeBox(g, 0.1, 3.0, 0.1, 0, 1.5, 0, k.resolveMat('steelGalv'), { cast: true });
  // Light housing
  k.makeBox(g, 0.4, 0.5, 0.4, 0, 3.25, 0, k.resolveMat('steelPainted'), { cast: true });
  // Lens
  k.makeMesh(g, new THREE.SphereGeometry(0.18, 12, 8), k.resolveMat(color), 0, 3.25, 0, { cast: false });
  // Day marker
  k.makeBox(g, 0.6, 0.6, 0.1, 0, 2.5, 0.25, k.resolveMat(color), { cast: false });
  return g;
}

function ladder(k, x, y, z, h, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Side rails
  k.makeBox(g, 0.05, h, 0.05, -0.2, h/2, 0, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, 0.05, h, 0.05, 0.2, h/2, 0, k.resolveMat('steelGalv'), { cast: true });
  // Rungs
  const rungCount = Math.floor(h / 0.4);
  for (let i = 0; i < rungCount; i++) {
    const ry = 0.2 + i * 0.4;
    k.makeBox(g, 0.4, 0.04, 0.04, 0, ry, 0, k.resolveMat('steelGalv'), { cast: true });
  }
  return g;
}

function warehouseDoor(k, x, y, z, w, h, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Door panels (sliding)
  k.makeBox(g, w, h, 0.15, 0, h/2, 0, k.resolveMat('steelPainted'), { cast: true });
  // Cross bracing
  k.makeBox(g, w * 0.9, 0.1, 0.05, 0, h * 0.3, 0.05, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, w * 0.9, 0.1, 0.05, 0, h * 0.7, 0.05, k.resolveMat('steelGalv'), { cast: true });
  // Track
  k.makeBox(g, w + 1, 0.2, 0.2, 0, h + 0.1, 0, k.resolveMat('steelGalv'), { cast: true });
  return g;
}

function craneBoom(k, x, y, z, length, angle, color = 'craneYellow', ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  const m = k.resolveMat(color);
  // Main boom
  k.makeBox(g, length, 1.2, 1.2, length/2, 0, 0, m, { cast: true, r: [0, 0, angle] });
  // Lattice bracing
  const segments = Math.floor(length / 3);
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const px = t * length;
    const py = Math.sin(angle) * t * length * 0.5;
    k.makeBox(g, 0.1, 0.1, 1.2, px, py, 0, m, { cast: true });
    k.makeBox(g, 0.1, 0.1, 1.2, px, -py, 0, m, { cast: true });
  }
  // Cable
  k.makeBox(g, 0.05, length * Math.sin(Math.abs(angle)) + 2, 0.05, length, -1, 0, k.resolveMat('steelGalv'), { cast: true });
  // Hook block
  k.makeBox(g, 0.8, 1.0, 0.8, length, -1.5, 0, k.resolveMat('steelRusted'), { cast: true });
  return g;
}

// --- Prefab Builders ---------------------------------------------------------

// Seawall (coastal protection wall)
export function seawall(row, k) {
  const { at, w = 2, d = 50, h = 4, ry = 0, name, variant = 'vertical' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Seawall';
  k.parent.add(g);

  const mConcrete = k.resolveMat('seawallConcrete');
  const mStone = k.resolveMat('stoneDark');
  const mMoss = k.resolveMat('stoneMoss');
  const mWet = k.resolveMat('concreteWet');

  if (variant === 'vertical') {
    // Vertical concrete wall with stepped face
    k.makeBox(g, w, h, d, 0, h/2, 0, mConcrete, { cast: true });
    // Cap
    k.makeBox(g, w + 0.4, 0.4, d + 0.4, 0, h + 0.2, 0, mConcrete, { cast: true });
    // Wet zone at base
    k.makeBox(g, w + 0.1, 1.5, d, 0, 0.75, 0, mWet, { cast: true });
    // Barnacle/moss line
    k.makeBox(g, w + 0.1, 0.2, d, 0, 1.5, 0, mMoss);
    // Weep holes
    for (let i = 0; i < Math.floor(d / 2); i++) {
      const sz = -d/2 + (i + 0.5) * 2;
      k.makeBox(g, 0.3, 0.3, w + 0.2, 0, 1.0, sz, k.resolveMat('carbon'), { cast: true });
    }
    // Ladder access points
    for (let i = 0; i < Math.floor(d / 10); i++) {
      const sz = -d/2 + 5 + i * 10;
      ladder(k, w/2 + 0.3, 0, sz, h + 0.5, ry);
    }
  } else if (variant === 'stepped') {
    // Stepped revetment (tetrapod/block armor)
    const steps = Math.floor(h / 1.0);
    for (let i = 0; i < steps; i++) {
      const stepY = i * 1.0;
      const stepW = w + (steps - i) * 0.8;
      k.makeBox(g, stepW, 1.0, d, 0, stepY + 0.5, 0, mConcrete, { cast: true });
      if (i === steps - 1) {
        k.makeBox(g, stepW + 0.4, 0.3, d + 0.4, 0, h + 0.15, 0, mConcrete, { cast: true });
      }
    }
    // Tetrapods at base
    const batcher = k.makeBoxBatcher(k.resolveMat('tetrapod'));
    for (let i = 0; i < Math.floor(d / 1.5); i++) {
      const sz = -d/2 + (i + 0.5) * 1.5;
      for (let row = 0; row < 3; row++) {
        const sx = (row - 1) * 1.2;
        batcher.add(sx, 0.6, sz, 1.0, 1.0, 1.0, k.rng() * Math.PI * 2);
      }
    }
    batcher.flush(g, { cast: true });
  } else {
    // Riprap / rock armor
    k.makeBox(g, w, h, d, 0, h/2, 0, mConcrete, { cast: true });
    const batcher = k.makeBoxBatcher(mStone);
    for (let i = 0; i < Math.floor(d / 1.2); i++) {
      const sz = -d/2 + (i + 0.5) * 1.2;
      for (let row = 0; row < 4; row++) {
        const sx = (row - 1.5) * 0.8;
        const sy = 0.5 + row * 0.8;
        batcher.add(sx, sy, sz, 0.7 + k.rng() * 0.5, 0.7 + k.rng() * 0.5, 0.7 + k.rng() * 0.5, k.rng() * Math.PI * 2);
      }
    }
    batcher.flush(g, { cast: true });
  }

  // Navigation lights on top
  for (let i = 0; i < Math.floor(d / 20); i++) {
    const sz = -d/2 + 10 + i * 20;
    navigationLight(k, 0, h + 0.5, sz, i % 2 === 0 ? 'navGreen' : 'navRed', ry);
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 0.5, z - d/2, z + d/2, 'seawall', true),
  ];
  return { object: g, boxes };
}

// Retaining Wall (for terraced harbor areas)
export function retaining_wall(row, k) {
  const { at, w = 1.5, d = 30, h = 5, ry = 0, name, batter = 0.1 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Retaining Wall';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteDark');
  const mStone = k.resolveMat('stoneDark');
  const mMoss = k.resolveMat('stoneMoss');
  const mDrain = k.resolveMat('carbon');

  // Main wall with batter (slope)
  const segments = Math.max(5, Math.floor(h / 1.0));
  for (let i = 0; i < segments; i++) {
    const t = i / segments;
    const segY = t * h;
    const segH = h / segments;
    const offset = batter * (1 - t) * h;
    k.makeBox(g, w + offset * 2, segH, d, 0, segY + segH/2, 0, mConcrete, { cast: true });
  }
  // Cap
  k.makeBox(g, w + batter * h * 2 + 0.3, 0.3, d + 0.3, 0, h + 0.15, 0, mConcrete, { cast: true });
  // Drainage weep holes
  for (let i = 0; i < Math.floor(d / 1.5); i++) {
    const sz = -d/2 + (i + 0.5) * 1.5;
    k.makeBox(g, 0.2, 0.2, w + 0.2, 0, 1.0, sz, mDrain, { cast: true });
  }
  // Moss at base
  k.makeBox(g, w + 0.2, 0.5, d, 0, 0.25, 0, mMoss);
  // Guardrail on top
  k.makeBox(g, 0.1, 1.0, d, -w/2 - batter * h - 0.15, h + 0.5, 0, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, 0.1, 1.0, d, w/2 + batter * h + 0.15, h + 0.5, 0, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, w + batter * h * 2 + 0.3, 0.1, 0.1, 0, h + 1.0, -d/2, k.resolveMat('steelGalv'), { cast: true });
  k.makeBox(g, w + batter * h * 2 + 0.3, 0.1, 0.1, 0, h + 1.0, d/2, k.resolveMat('steelGalv'), { cast: true });

  const boxes = [
    k.addSolidBox(x - w/2 - batter * h, x + w/2 + batter * h, baseY, baseY + h + 1, z - d/2, z + d/2, 'retaining_wall', true),
  ];
  return { object: g, boxes };
}

// Boat Slips (marina berths with finger piers)
export function boat_slips(row, k) {
  const { at, w = 40, d = 60, slipCount = 10, slipWidth = 4, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Boat Slips';
  k.parent.add(g);

  const mDeck = k.resolveMat('deckWood');
  const mDeckWet = k.resolveMat('deckWoodWet');
  const mPiling = k.resolveMat('pierPiling');
  const mFender = k.resolveMat('fender');
  const mFloat = k.resolveMat('steelGalv');
  const mWater = k.resolveMat('waterShallow');
  const mCleat = k.resolveMat('steelGalv');

  const mainWalkW = 3;
  const fingerL = d * 0.8;
  const slipSpacing = w / slipCount;

  // Main walkway
  k.makeBox(g, w, 0.2, mainWalkW, 0, 0.1, -d/2 + mainWalkW/2 + fingerL, mDeck, { cast: true, recv: true });
  // Main walkway pilings
  for (let i = 0; i <= slipCount; i++) {
    const sx = -w/2 + i * slipSpacing;
    piling(k, sx, 0, -d/2 + mainWalkW/2 + fingerL, 3, 'pierPiling', ry);
    piling(k, sx, 0, -d/2 - mainWalkW/2, 3, 'pierPiling', ry);
  }

  // Finger piers
  for (let i = 0; i < slipCount; i++) {
    const sx = -w/2 + (i + 0.5) * slipSpacing;
    const fingerW = slipWidth * 0.8;
    // Finger deck
    k.makeBox(g, fingerW, 0.15, fingerL, sx, 0.075, -d/2 + mainWalkW + fingerL/2, mDeck, { cast: true, recv: true });
    // Finger pilings
    piling(k, sx - fingerW/2, 0, -d/2 + mainWalkW + fingerL, 3, 'pierPiling', ry);
    piling(k, sx + fingerW/2, 0, -d/2 + mainWalkW + fingerL, 3, 'pierPiling', ry);
    // Fenders along finger
    for (let j = 0; j < 3; j++) {
      const fz = -d/2 + mainWalkW + (j + 0.5) * fingerL / 3;
      fenderPile(k, sx - fingerW/2 - 0.1, 0, fz, 1.5, ry);
      fenderPile(k, sx + fingerW/2 + 0.1, 0, fz, 1.5, ry);
    }
    // Cleats
    cleat(k, sx - fingerW/2 + 0.3, 0.1, -d/2 + mainWalkW + 1, ry);
    cleat(k, sx + fingerW/2 - 0.3, 0.1, -d/2 + mainWalkW + 1, ry);
    cleat(k, sx - fingerW/2 + 0.3, 0.1, -d/2 + mainWalkW + fingerL - 1, ry);
    cleat(k, sx + fingerW/2 - 0.3, 0.1, -d/2 + mainWalkW + fingerL - 1, ry);
  }

  // Water in slips
  for (let i = 0; i < slipCount; i++) {
    const sx = -w/2 + (i + 0.5) * slipSpacing;
    const slipW = slipWidth * 0.7;
    k.makeBox(g, slipW, 1.0, fingerL - 2, sx, 0.5, -d/2 + mainWalkW + 1 + (fingerL - 2)/2, mWater, { recv: true });
  }

  // Life rings on main walkway
  for (let i = 0; i < Math.floor(w / 15); i++) {
    const sx = -w/2 + 7.5 + i * 15;
    lifeRing(k, sx, 0.5, -d/2 + mainWalkW/2 + fingerL + 1, ry);
  }

  // Power/water pedestals
  for (let i = 0; i < slipCount; i += 2) {
    const sx = -w/2 + (i + 0.5) * slipSpacing;
    k.makeBox(g, 0.4, 1.0, 0.4, sx, 0.5, -d/2 + mainWalkW/2 + fingerL - 1, k.resolveMat('steelPainted'), { cast: true });
    k.makeBox(g, 0.1, 0.2, 0.1, sx, 1.2, -d/2 + mainWalkW/2 + fingerL - 1, k.resolveMat('hazardYellow'), { cast: false });
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 1, z - d/2, z + d/2, 'boat_slips', true),
  ];
  return { object: g, boxes };
}

// Shop Marina (marina office, store, fuel dock)
export function shop_marina(row, k) {
  const { at, w = 12, d = 10, h = 5, ry = 0, name, hasFuel = true } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.2;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Marina Office';
  k.parent.add(g);

  const mWall = k.resolveMat('concreteLight');
  const mFrame = k.resolveMat('steelPainted');
  const mRoof = k.resolveMat('roofMetal');
  const mGlass = k.resolveMat('glassClear');
  const mDeck = k.resolveMat('deckWood');
  const mSign = k.resolveMat('signFrame');
  const mFuel = k.resolveMat('hazardRed');

  // Building on pilings
  const pilingH = 2.5;
  for (const sx of [-w/2 + 0.5, w/2 - 0.5]) {
    for (const sz of [-d/2 + 0.5, d/2 - 0.5]) {
      piling(k, sx, 0, sz, pilingH, 'pierPiling', ry);
    }
  }
  // Floor deck
  k.makeBox(g, w - 1, 0.2, d - 1, 0, pilingH + 0.1, 0, mDeck, { cast: true, recv: true });
  // Walls
  k.makeBox(g, w - 1, h, 0.15, 0, pilingH + h/2, -d/2 + 0.5, mWall, { cast: true });
  k.makeBox(g, w - 1, h, 0.15, 0, pilingH + h/2, d/2 - 0.5, mWall, { cast: true });
  k.makeBox(g, 0.15, h, d - 1.3, -w/2 + 0.5, pilingH + h/2, 0, mWall, { cast: true });
  k.makeBox(g, 0.15, h, d - 1.3, w/2 - 0.5, pilingH + h/2, 0, mWall, { cast: true });
  // Windows
  for (let i = 0; i < 3; i++) {
    const wx = -w/2 + 1.5 + i * (w - 3) / 2;
    k.makeBox(g, 1.2, 1.0, 0.08, wx, pilingH + 1.5, d/2 - 0.55, mGlass, { cast: true });
    k.makeBox(g, 1.2, 1.0, 0.08, wx, pilingH + 1.5, -d/2 + 0.55, mGlass, { cast: true });
  }
  // Door
  k.makeBox(g, 1.0, 2.1, 0.1, 0, pilingH + 1.05, -d/2 + 0.55, mFrame, { cast: true });
  k.makeBox(g, 0.9, 2.0, 0.05, 0, pilingH + 1.05, -d/2 + 0.58, mGlass, { cast: true });
  // Roof
  k.makeBox(g, w + 0.5, 0.2, d + 0.5, 0, pilingH + h + 0.1, 0, mRoof, { cast: true });
  // Roof overhang
  k.makeBox(g, w + 1.5, 0.15, d + 1.5, 0, pilingH + h + 0.05, 0, mRoof, { cast: true });

  // Sign
  k.makeBox(g, 3.0, 1.0, 0.2, 0, pilingH + h + 1.5, d/2 - 0.5, mSign, { cast: true });
  k.makeBox(g, 2.8, 0.8, 0.1, 0, pilingH + h + 1.5, d/2 - 0.4, k.resolveMat('neonBlue'), { cast: false });

  // Fuel dock
  if (hasFuel) {
    const fuelX = w/2 + 3;
    // Fuel pier
    k.makeBox(g, 4, 0.2, 6, fuelX, pilingH + 0.1, 0, mDeck, { cast: true, recv: true });
    for (const sx of [fuelX - 1.5, fuelX + 1.5]) {
      for (const sz of [-2.5, 2.5]) {
        piling(k, sx, 0, sz, pilingH, 'pierPiling', ry);
      }
    }
    // Fuel tanks
    for (let i = 0; i < 2; i++) {
      const tx = fuelX + (i - 0.5) * 2.5;
      k.makeMesh(g, new THREE.CylinderGeometry(0.8, 0.8, 2.5, 12), mFuel, tx, pilingH + 1.25, 0, { cast: true });
      k.makeBox(g, 0.3, 0.3, 0.3, tx, pilingH + 2.65, 0, k.resolveMat('steelGalv'), { cast: true });
    }
    // Pump
    k.makeBox(g, 0.6, 1.2, 0.4, fuelX - 1.5, pilingH + 0.6, -1.5, k.resolveMat('steelPainted'), { cast: true });
    k.makeBox(g, 0.1, 0.8, 0.1, fuelX - 1.5, pilingH + 1.6, -1.5, k.resolveMat('hazardYellow'), { cast: false });
    // Hose
    k.makeBox(g, 0.05, 2.0, 0.05, fuelX - 1.5, pilingH + 1.0, -1.5, k.resolveMat('steelGalv'), { cast: true });
  }

  // Life ring
  lifeRing(k, -w/2 - 1, pilingH + 0.5, 0, ry);

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2 + (hasFuel ? 5 : 0), baseY, baseY + pilingH + h + 1, z - d/2, z + d/2, 'shop_marina', true),
  ];
  return { object: g, boxes };
}

// Harbor Crane (container/gantry crane)
export function prop_harbor_crane(row, k) {
  const { at, h = 40, boomL = 50, ry = 0, name, color = 'craneYellow', type = 'gantry' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Harbor Crane';
  k.parent.add(g);

  const mCrane = k.resolveMat(color);
  const mSteel = k.resolveMat('steelGalv');
  const mCab = k.resolveMat('glassDark');
  const mRail = k.resolveMat('steelRusted');

  if (type === 'gantry') {
    // Gantry legs
    const legSpread = 18;
    for (const sx of [-1, 1]) {
      const lx = sx * legSpread;
      // Main leg (lattice)
      for (let seg = 0; seg < 10; seg++) {
        const t = seg / 10;
        const segY = t * h;
        const segH = h / 10;
        const taper = 1 - t * 0.3;
        const legW = 2.0 * taper;
        k.makeBox(g, legW, segH, legW, lx, segY + segH/2, 0, mCrane, { cast: true });
        // Cross bracing
        if (seg % 2 === 0) {
          k.makeBox(g, legSpread * 2 * 0.9, 0.2, 0.2, 0, segY + segH, 0, mCrane, { cast: true });
          k.makeBox(g, 0.2, 0.2, legSpread * 2 * 0.9, 0, segY + segH, 0, mCrane, { cast: true });
        }
      }
      // Rail base
      k.makeBox(g, 1.5, 0.5, 2.0, lx, 0.25, -1, mRail, { cast: true });
      k.makeBox(g, 1.5, 0.5, 2.0, lx, 0.25, 1, mRail, { cast: true });
    }
    // Gantry beam
    k.makeBox(g, legSpread * 2 + 2, 2.0, 3.0, 0, h, 0, mCrane, { cast: true });
    // Operator cab
    k.makeBox(g, 4, 3, 3, -legSpread - 2, h + 1.5, 0, mCab, { cast: true });
    k.makeBox(g, 4, 0.3, 3, -legSpread - 2, h + 3.15, 0, mCrane, { cast: true });
    // Boom
    craneBoom(k, -legSpread - 2, h + 1.5, 0, boomL, -0.3, color, 0);
    // Counterweight
    k.makeBox(g, 3, 4, 3, legSpread + 1, h - 2, 0, mSteel, { cast: true });
    // Hoist machinery
    k.makeBox(g, 2, 2, 2, -legSpread - 2, h + 1.5, 2, mSteel, { cast: true });
    // Cable to hook
    k.makeBox(g, 0.05, 20, 0.05, -legSpread - 2 + boomL * 0.8, -8, 0, mSteel, { cast: true });
    k.makeBox(g, 1.0, 1.5, 1.0, -legSpread - 2 + boomL * 0.8, -9.5, 0, mSteel, { cast: true });
  } else {
    // Mobile harbor crane (single column)
    // Base
    k.makeBox(g, 6, 2, 6, 0, 1, 0, mSteel, { cast: true });
    // Tower
    for (let seg = 0; seg < 8; seg++) {
      const t = seg / 8;
      const segY = 2 + t * (h - 2);
      const segH = (h - 2) / 8;
      const taper = 1 - t * 0.4;
      k.makeBox(g, 3 * taper, segH, 3 * taper, 0, segY + segH/2, 0, mCrane, { cast: true });
    }
    // Cab
    k.makeBox(g, 3, 3, 3, 0, h + 1.5, 2, mCab, { cast: true });
    // Boom (luffing)
    craneBoom(k, 0, h + 1.5, 2, boomL, -0.4, color, 0);
    // Counterweight
    k.makeBox(g, 4, 3, 4, 0, h - 1, -3, mSteel, { cast: true });
    // Outriggers
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        k.makeBox(g, 1.5, 0.5, 8, sx * 4, 0.25, sz * 4, mSteel, { cast: true });
      }
    }
  }

  // Navigation lights
  navigationLight(k, 0, h + 2, 0, 'navWhite', ry);
  navigationLight(k, 0, h + 2, 2, 'navWhite', ry);

  const boxes = [
    k.addSolidBox(x - 10, x + 10, baseY, baseY + h + 5, z - boomL - 5, z + 5, 'harbor_crane', false),
  ];
  return { object: g, boxes };
}

// Lighthouse
export function prop_lighthouse(row, k) {
  const { at, h = 25, ry = 0, name, color = 'white', daymark = 'red' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Lighthouse';
  k.parent.add(g);

  const mTower = k.resolveMat(color === 'white' ? 'white' : 'concreteLight');
  const mDaymark = k.resolveMat(daymark === 'red' ? 'hazardRed' : 'hazardYellow');
  const mLantern = k.resolveMat('glassClear');
  const mRoof = k.resolveMat('steelPainted');
  const mLight = k.resolveMat('navWhite');
  const mRail = k.resolveMat('steelGalv');

  // Tower (tapered)
  const segments = Math.floor(h / 2);
  for (let i = 0; i < segments; i++) {
    const t = i / segments;
    const segY = t * (h - 4);
    const segH = (h - 4) / segments;
    const radius = 2.5 * (1 - t * 0.4);
    k.makeMesh(g, new THREE.CylinderGeometry(radius, radius * 0.98, segH, 12), mTower, 0, segY + segH/2, 0, { cast: true });
    // Daymark bands
    if (i % 3 === 1) {
      k.makeMesh(g, new THREE.CylinderGeometry(radius + 0.05, radius * 0.98 + 0.05, segH, 12), mDaymark, 0, segY + segH/2, 0, { cast: true });
    }
  }
  // Lantern room
  k.makeMesh(g, new THREE.CylinderGeometry(1.5, 1.5, 3, 12), mTower, 0, h - 2.5, 0, { cast: true });
  // Lantern glass
  k.makeMesh(g, new THREE.CylinderGeometry(1.4, 1.4, 2.5, 12), mLantern, 0, h - 2.5, 0, { cast: false });
  // Lantern roof
  k.makeMesh(g, new THREE.ConeGeometry(1.8, 1.5, 12), mRoof, 0, h - 0.25, 0, { cast: true });
  // Vent ball
  k.makeMesh(g, new THREE.SphereGeometry(0.2, 8, 6), mRoof, 0, h + 0.5, 0, { cast: true });
  // Gallery rail
  k.makeMesh(g, new THREE.TorusGeometry(1.6, 0.05, 8, 32), mRail, 0, h - 1.25, 0, { cast: true });
  // Light
  const L = new THREE.PointLight(0xffffee, 50, 200, 2);
  L.position.set(0, h - 1.5, 0);
  g.add(L);
  // Fresnel lens representation
  k.makeMesh(g, new THREE.CylinderGeometry(0.8, 0.8, 1.5, 12), k.resolveMat({ hex: 0xffffee, emissive: 0xffffee, emissiveIntensity: 3 }), 0, h - 2.5, 0, { cast: false });
  // Entry door at base
  k.makeBox(g, 1.2, 2.2, 0.1, 0, 1.1, 2.6, mRail, { cast: true });
  // Windows up the tower
  for (let i = 0; i < 6; i++) {
    const wy = 3 + i * 3.5;
    k.makeBox(g, 0.6, 0.6, 0.1, 0, wy, 2.6, mLantern, { cast: true });
  }

  const boxes = [
    k.addSolidBox(x - 3, x + 3, baseY, baseY + h + 1, z - 3, z + 3, 'lighthouse', false),
  ];
  return { object: g, boxes };
}

// Tide Pool (rocky shore with pools)
export function prop_tidepool(row, k) {
  const { at, w = 8, d = 6, ry = 0, name, poolCount = 3 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Tide Pools';
  k.parent.add(g);

  const mRock = k.resolveMat('stoneDark');
  const mMoss = k.resolveMat('stoneMoss');
  const mWater = k.resolveMat('waterClear');
  const mBarnacle = k.resolveMat('barnacle');
  const mMussel = k.resolveMat('mussel');
  const mAnemone = k.resolveMat('anemone');
  const mStarfish = k.resolveMat('starfish');
  const mCrab = k.resolveMat('crabRed');
  const mSeaweed = k.resolveMat('seaweedGreen');

  // Base rock platform
  k.makeBox(g, w, 0.5, d, 0, 0.25, 0, mRock, { cast: true, recv: true });
  // Rock formations
  const rockCount = 8 + Math.floor(k.rng() * 6);
  for (let i = 0; i < rockCount; i++) {
    const rx = (k.rng() - 0.5) * w * 0.9;
    const rz = (k.rng() - 0.5) * d * 0.9;
    const rh = 0.3 + k.rng() * 0.8;
    const rw = 0.5 + k.rng() * 1.0;
    const rd = 0.5 + k.rng() * 1.0;
    k.makeBox(g, rw, rh, rd, rx, rh/2, rz, mRock, { cast: true, r: [0, k.rng() * Math.PI * 2, 0] });
    // Moss on top
    if (k.rng() > 0.5) {
      k.makeBox(g, rw * 0.8, 0.05, rd * 0.8, rx, rh + 0.025, rz, mMoss);
    }
    // Barnacles on sides
    if (k.rng() > 0.6) {
      k.makeBox(g, rw * 1.1, 0.1, rd * 1.1, rx, 0.15, rz, mBarnacle);
    }
  }

  // Tide pools (depressions in rock)
  for (let i = 0; i < poolCount; i++) {
    const px = (k.rng() - 0.5) * w * 0.6;
    const pz = (k.rng() - 0.5) * d * 0.6;
    const pw = 1.0 + k.rng() * 1.5;
    const pd = 1.0 + k.rng() * 1.5;
    const ph = 0.2 + k.rng() * 0.2;
    // Pool basin
    k.makeBox(g, pw, ph, pd, px, ph/2, pz, mWater, { recv: true });
    // Pool rim
    k.makeBox(g, pw + 0.2, 0.1, pd + 0.2, px, 0.05, pz, mRock, { cast: true });
    // Marine life in pool
    const lifeCount = 3 + Math.floor(k.rng() * 4);
    for (let j = 0; j < lifeCount; j++) {
      const lx = px + (k.rng() - 0.5) * pw * 0.7;
      const lz = pz + (k.rng() - 0.5) * pd * 0.7;
      const type = k.rng();
      if (type < 0.3) {
        // Anemone
        k.makeMesh(g, new THREE.ConeGeometry(0.15, 0.3, 8), mAnemone, lx, ph + 0.15, lz, { cast: true, r: [-Math.PI/2, 0, 0] });
      } else if (type < 0.5) {
        // Starfish - using CircleGeometry with 5 sides for star shape
        k.makeMesh(g, new THREE.CircleGeometry(0.2, 5), mStarfish, lx, ph + 0.05, lz, { cast: true, r: [-Math.PI/2, 0, k.rng() * Math.PI * 2] });
      } else if (type < 0.7) {
        // Crab
        k.makeBox(g, 0.3, 0.15, 0.2, lx, ph + 0.075, lz, mCrab, { cast: true });
      } else {
        // Small fish (simple box)
        k.makeBox(g, 0.4, 0.1, 0.1, lx, ph + 0.1, lz, k.resolveMat('white'), { cast: true });
      }
    }
    // Seaweed in pool
    for (let j = 0; j < 3; j++) {
      const lx = px + (k.rng() - 0.5) * pw * 0.8;
      const lz = pz + (k.rng() - 0.5) * pd * 0.8;
      k.makeMesh(g, new THREE.ConeGeometry(0.1, 0.4, 6), mSeaweed, lx, ph + 0.2, lz, { cast: true, r: [-Math.PI/2, 0, 0] });
    }
  }

  // Mussel beds on rocks
  for (let i = 0; i < 10; i++) {
    const mx = (k.rng() - 0.5) * w * 0.9;
    const mz = (k.rng() - 0.5) * d * 0.9;
    k.makeBox(g, 0.4, 0.1, 0.4, mx, 0.3, mz, mMussel, { cast: true });
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 1, z - d/2, z + d/2, 'tidepool', false),
  ];
  return { object: g, boxes };
}

// Seaweed (kelp forest / seaweed beds)
export function prop_seaweed(row, k) {
  const { at, w = 10, d = 10, ry = 0, name, density = 1, variant = 'kelp' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Seaweed Bed';
  k.parent.add(g);

  const mKelp = k.resolveMat('seaweedGreen');
  const mBrown = k.resolveMat('seaweedBrown');
  const mRock = k.resolveMat('stoneDark');
  const mMussel = k.resolveMat('mussel');

  const count = Math.round(50 * density);
  const batcherKelp = k.makeBoxBatcher(mKelp);
  const batcherBrown = k.makeBoxBatcher(mBrown);

  for (let i = 0; i < count; i++) {
    const sx = (k.rng() - 0.5) * w;
    const sz = (k.rng() - 0.5) * d;
    const isKelp = variant === 'kelp' || k.rng() > 0.5;
    const mat = isKelp ? mKelp : mBrown;
    const batcher = isKelp ? batcherKelp : batcherBrown;
    const h = isKelp ? 3 + k.rng() * 4 : 0.5 + k.rng() * 1.0;
    const w_ = isKelp ? 0.3 : 0.5 + k.rng() * 0.5;

    // Stipe (stem)
    batcher.add(sx, h/2, sz, w_, h, w_, 0);
    // Blades/fronds
    const frondCount = isKelp ? 5 + Math.floor(k.rng() * 5) : 3 + Math.floor(k.rng() * 3);
    for (let j = 0; j < frondCount; j++) {
      const fy = k.rng() * h * 0.8;
      const flen = isKelp ? 1 + k.rng() * 2 : 0.5 + k.rng() * 1.0;
      const fa = k.rng() * Math.PI * 2;
      batcher.add(
        sx + Math.cos(fa) * flen/2, fy, sz + Math.sin(fa) * flen/2,
        0.1, flen, 0.1, fa
      );
    }
    // Holdfast (root)
    k.makeBox(g, 0.5, 0.2, 0.5, sx, 0.1, sz, mRock, { cast: true });
  }

  batcherKelp.flush(g, { cast: true });
  batcherBrown.flush(g, { cast: true });

  // Rocks with mussels
  for (let i = 0; i < 8 * density; i++) {
    const rx = (k.rng() - 0.5) * w * 0.9;
    const rz = (k.rng() - 0.5) * d * 0.9;
    k.makeBox(g, 0.8, 0.4, 0.8, rx, 0.2, rz, mRock, { cast: true });
    k.makeBox(g, 0.6, 0.1, 0.6, rx, 0.5, rz, mMussel, { cast: true });
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 5, z - d/2, z + d/2, 'seaweed', false),
  ];
  return { object: g, boxes };
}

// Harbor Warehouse
export function prop_harbor_warehouse(row, k) {
  const { at, w = 30, d = 50, h = 12, ry = 0, name, doors = 4 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Harbor Warehouse';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteDark');
  const mWall = k.resolveMat('concreteLight');
  const mRoof = k.resolveMat('roofMetal');
  const mFrame = k.resolveMat('steelPainted');
  const mDoor = k.resolveMat('steelPainted');
  const mGlass = k.resolveMat('glassDark');
  const mSign = k.resolveMat('signFrame');

  // Foundation
  k.makeBox(g, w, 0.5, d, 0, 0.25, 0, mConcrete, { recv: true, cast: true });

  // Main structure - steel frame
  const bayW = w / 3;
  for (let i = 0; i <= 3; i++) {
    const fx = -w/2 + i * bayW;
    k.makeBox(g, 0.5, h, 0.5, fx, h/2, -d/2, mFrame, { cast: true });
    k.makeBox(g, 0.5, h, 0.5, fx, h/2, d/2, mFrame, { cast: true });
    k.makeBox(g, bayW, 0.5, 0.5, fx + bayW/2, h, -d/2, mFrame, { cast: true });
    k.makeBox(g, bayW, 0.5, 0.5, fx + bayW/2, h, d/2, mFrame, { cast: true });
  }
  k.makeBox(g, w, 0.5, 0.5, 0, h, -d/2, mFrame, { cast: true });
  k.makeBox(g, w, 0.5, 0.5, 0, h, d/2, mFrame, { cast: true });

  // Roof
  k.makeBox(g, w + 2, 0.4, d + 2, 0, h + 0.2, 0, mRoof, { cast: true });
  // Roof vents
  for (let i = 0; i < 6; i++) {
    const vx = -w/2 + 3 + i * (w - 6) / 5;
    k.makeBox(g, 1.5, 0.8, 1.5, vx, h + 0.6, 0, mRoof, { cast: true });
  }

  // Walls (corrugated metal)
  k.makeBox(g, w, h, 0.3, 0, h/2, -d/2, mWall, { cast: true });
  k.makeBox(g, w, h, 0.3, 0, h/2, d/2, mWall, { cast: true });
  k.makeBox(g, 0.3, h, d, -w/2, h/2, 0, mWall, { cast: true });

  // Front wall with roller doors
  const doorW = (w - 6) / doors;
  for (let i = 0; i < doors; i++) {
    const dx = -w/2 + 3 + i * (doorW + 2) + doorW/2;
    warehouseDoor(k, dx, h/2, d/2 + 0.15, doorW, h - 1, ry);
  }
  // Door header
  k.makeBox(g, w, 1, 0.3, 0, h - 0.5, d/2, mFrame, { cast: true });

  // Office at corner
  k.makeBox(g, 8, 6, 8, -w/2 - 4, 3, -d/2 - 4, mConcrete, { cast: true });
  for (let i = 0; i < 2; i++) {
    k.makeBox(g, 1.5, 1.2, 0.1, -w/2 - 4 + (i - 0.5) * 3, 3, -d/2 - 4.05, mGlass, { cast: true });
  }

  // Loading dock
  k.makeBox(g, w, 1.2, 4, 0, 0.6, d/2 + 2, mConcrete, { cast: true, recv: true });
  for (let i = 0; i < doors; i++) {
    const dx = -w/2 + 3 + i * (doorW + 2) + doorW/2;
    k.makeBox(g, doorW, 0.1, 2, dx, 1.25, d/2 + 2, mFrame, { cast: true });
  }

  // Sign
  k.makeBox(g, 6, 2, 0.3, 0, h + 3, -d/2 - 5, mSign, { cast: true });
  k.makeBox(g, 5.5, 1.5, 0.1, 0, h + 3, -d/2 - 4.9, k.resolveMat('neonBlue'), { cast: false });

  // Flood lights
  for (let i = 0; i < 4; i++) {
    const fx = -w/2 + (i + 0.5) * bayW;
    k.makeBox(g, 0.5, 0.5, 0.5, fx, h + 0.5, -d/2 - 1, k.resolveMat('lightHead'), { cast: false });
    const L = new THREE.PointLight(0xffffee, 5, 30, 2);
    L.position.set(fx, h + 0.5, -d/2 - 1);
    g.add(L);
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 1, z - d/2, z + d/2 + 4, 'harbor_warehouse', true),
  ];
  return { object: g, boxes };
}

// Fish Market
export function prop_fish_market(row, k) {
  const { at, w = 20, d = 30, h = 8, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + 0.2;
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Fish Market';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteLight');
  const mTile = k.resolveMat({ hex: 0x2a5a7a, texType: 'tile', repeatX: 6, repeatY: 6, roughness: 0.3 });
  const mRoof = k.resolveMat('roofTile');
  const mFrame = k.resolveMat('steelPainted');
  const mWood = k.resolveMat('deckWood');
  const mIce = k.resolveMat({ hex: 0xffffff, transparent: true, opacity: 0.3, emissive: 0x88ccff, emissiveIntensity: 0.5 });
  const mSign = k.resolveMat('signFrame');
  const mCanvas = k.resolveMat({ hex: 0xd4c4a8, texType: 'fabric', roughness: 0.9 });

  // Foundation on pilings
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 5; j++) {
      const sx = -w/2 + 0.5 + i * (w - 1) / 3;
      const sz = -d/2 + 0.5 + j * (d - 1) / 4;
      piling(k, sx, 0, sz, 2, 'pierPiling', ry);
    }
  }
  // Raised floor
  k.makeBox(g, w - 1, 0.2, d - 1, 0, 2.1, 0, mWood, { cast: true, recv: true });

  // Posts
  for (const sx of [-w/2 + 0.5, w/2 - 0.5]) {
    for (const sz of [-d/2 + 0.5, 0, d/2 - 0.5]) {
      k.makeBox(g, 0.2, 6, 0.2, sx, 5, sz, mFrame, { cast: true });
    }
  }
  // Beams
  k.makeBox(g, w - 1, 0.3, 0.3, 0, 8, -d/2 + 0.5, mFrame, { cast: true });
  k.makeBox(g, w - 1, 0.3, 0.3, 0, 8, 0, mFrame, { cast: true });
  k.makeBox(g, w - 1, 0.3, 0.3, 0, 8, d/2 - 0.5, mFrame, { cast: true });

  // Auction hall floor (tiled)
  k.makeBox(g, w - 2, 0.15, d - 6, 0, 2.2, -1, mTile, { recv: true });
  // Auctioneer platform
  k.makeBox(g, 3, 0.3, 2, 0, 2.35, -d/2 + 2, mWood, { cast: true });
  k.makeBox(g, 1, 1.5, 0.1, 0, 3.1, -d/2 + 1, mFrame, { cast: true });

  // Vendor stalls
  for (let i = 0; i < 6; i++) {
    const sx = -w/2 + 2 + i * (w - 4) / 5;
    // Stall table
    k.makeBox(g, 2.5, 0.9, 1.2, sx, 0.45, d/2 - 2, mWood, { cast: true });
    // Ice display
    k.makeBox(g, 2.3, 0.3, 1.0, sx, 1.05, d/2 - 1.9, mIce, { cast: true });
    // Canvas awning
    k.makeBox(g, 2.8, 0.1, 1.5, sx, 2.5, d/2 - 1.5, mCanvas, { cast: true });
    k.makeBox(g, 2.8, 0.1, 1.5, sx, 2.5, d/2 - 2.5, mCanvas, { cast: true });
  }

  // Roof (traditional tile)
  const roofH = 2.5;
  k.makeBox(g, w + 1, 0.2, d + 1, 0, h + 0.1, 0, mRoof, { cast: true });
  // Roof ridge
  k.makeBox(g, w + 1.2, 0.3, 0.4, 0, h + roofH + 0.15, 0, k.resolveMat('kawaraDark'), { cast: true });
  // Onigawara
  for (const sx of [-1, 1]) {
    k.makeMesh(g, new THREE.ConeGeometry(0.3, 0.8, 6), k.resolveMat('kawaraDark'), sx * (w/2 + 0.5), h + roofH + 0.4, 0, { cast: true, r: [-Math.PI/2, 0, 0] });
  }

  // Sign
  k.makeBox(g, 4, 1.5, 0.3, 0, h + 2, -d/2 - 2, mSign, { cast: true });
  k.makeBox(g, 3.5, 1.0, 0.1, 0, h + 2, -d/2 - 1.9, k.resolveMat('neonRed'), { cast: false });

  // Cold storage building at back
  k.makeBox(g, 10, 8, 8, 0, 4, -d/2 - 6, mConcrete, { cast: true });
  warehouseDoor(k, 0, 4, -d/2 - 6 + 4, 4, 7, ry);

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 1, z - d/2, z + d/2 + 2, 'fish_market', true),
  ];
  return { object: g, boxes };
}

// Breakwater (offshore wave barrier)
export function prop_breakwater(row, k) {
  const { at, w = 8, d = 100, h = 6, ry = 0, name, type = 'rubble_mound' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Breakwater';
  k.parent.add(g);

  const mConcrete = k.resolveMat('seawallConcrete');
  const mRock = k.resolveMat('stoneDark');
  const mTetrapod = k.resolveMat('tetrapod');
  const mNav = k.resolveMat('navGreen');

  if (type === 'rubble_mound') {
    // Rubble mound with armor layer
    // Core
    k.makeBox(g, w, h, d, 0, h/2, 0, mRock, { cast: true });
    // Filter layer
    k.makeBox(g, w + 1, h, d, 0, h/2, 0, mRock, { cast: true });
    // Armor layer (tetrapods/accropodes)
    const batcher = k.makeBoxBatcher(mTetrapod);
    const rows = Math.floor(d / 2);
    const cols = Math.floor((w + 2) / 1.5);
    for (let row = 0; row < rows; row++) {
      const sz = -d/2 + (row + 0.5) * 2;
      for (let col = 0; col < cols; col++) {
        const sx = -w/2 - 0.5 + col * 1.5;
        for (let layer = 0; layer < 3; layer++) {
          const sy = 0.7 + layer * 1.2;
          batcher.add(sx + (k.rng() - 0.5) * 0.3, sy, sz + (k.rng() - 0.5) * 0.3, 1.0, 1.0, 1.0, k.rng() * Math.PI * 2);
        }
      }
    }
    batcher.flush(g, { cast: true });
    // Cap
    k.makeBox(g, w + 2, 0.5, d, 0, h + 0.25, 0, mConcrete, { cast: true });
  } else if (type === 'caisson') {
    // Concrete caisson
    k.makeBox(g, w, h, d, 0, h/2, 0, mConcrete, { cast: true });
    // Cells
    for (let i = 0; i < Math.floor(d / 10); i++) {
      const sz = -d/2 + 5 + i * 10;
      k.makeBox(g, w - 1, h - 1, 8, 0, (h - 1)/2, sz, mConcrete, { cast: true });
    }
    // Cap with parapet
    k.makeBox(g, w + 1, 1.0, d + 1, 0, h + 0.5, 0, mConcrete, { cast: true });
    k.makeBox(g, 0.5, 1.5, d + 1, -w/2 - 0.25, h + 1.25, 0, mConcrete, { cast: true });
    k.makeBox(g, 0.5, 1.5, d + 1, w/2 + 0.25, h + 1.25, 0, mConcrete, { cast: true });
  } else {
    // Vertical wall
    k.makeBox(g, w, h, d, 0, h/2, 0, mConcrete, { cast: true });
    k.makeBox(g, w + 1, 0.5, d + 1, 0, h + 0.25, 0, mConcrete, { cast: true });
  }

  // Navigation lights
  for (let i = 0; i < Math.floor(d / 30); i++) {
    const sz = -d/2 + 15 + i * 30;
    navigationLight(k, w/2 + 1, h + 1, sz, i % 2 === 0 ? 'navGreen' : 'navRed', ry);
    navigationLight(k, -w/2 - 1, h + 1, sz, i % 2 === 0 ? 'navRed' : 'navGreen', ry);
  }

  // Ladders
  for (let i = 0; i < Math.floor(d / 20); i++) {
    const sz = -d/2 + 10 + i * 20;
    ladder(k, w/2 + 0.5, 0, sz, h + 1, ry);
    ladder(k, -w/2 - 0.5, 0, sz, h + 1, ry);
  }

  const boxes = [
    k.addSolidBox(x - w/2 - 1, x + w/2 + 1, baseY, baseY + h + 2, z - d/2, z + d/2, 'breakwater', true),
  ];
  return { object: g, boxes };
}

// Pier (fishing pier / promenade pier)
export function prop_pier(row, k) {
  const { at, w = 8, d = 60, h = 3, ry = 0, name, hasBuilding = false } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Pier';
  k.parent.add(g);

  const mDeck = k.resolveMat('deckWood');
  const mDeckWet = k.resolveMat('deckWoodWet');
  const mPiling = k.resolveMat('pierPiling');
  const mRail = k.resolveMat('steelGalv');
  const mBench = k.resolveMat('woodLight');
  const mLight = k.resolveMat('lightHead');
  const mBait = k.resolveMat('steelPainted');

  const pilingH = h + 2;
  const bentSpacing = 4;

  // Piling bents
  for (let i = 0; i <= Math.floor(d / bentSpacing); i++) {
    const sz = i * bentSpacing - d/2;
    // Outer pilings
    for (const sx of [-w/2, w/2]) {
      piling(k, sx, 0, sz, pilingH, 'pierPiling', ry);
    }
    // Inner pilings (for wider piers)
    if (w > 6) {
      for (const sx of [-w/4, w/4]) {
        piling(k, sx, 0, sz, pilingH, 'pierPiling', ry);
      }
    }
    // Cross bracing
    k.makeBox(g, w, 0.3, 0.3, 0, 1.5, sz, mPiling, { cast: true });
    k.makeBox(g, w, 0.3, 0.3, 0, 3.0, sz, mPiling, { cast: true });
  }

  // Deck
  k.makeBox(g, w, 0.3, d, 0, h + 0.15, 0, mDeck, { cast: true, recv: true });
  // Wet section at end
  k.makeBox(g, w, 0.3, 10, 0, h + 0.15, d/2 - 5, mDeckWet, { cast: true, recv: true });

  // Railings
  k.makeBox(g, w - 0.5, 1.0, 0.1, 0, h + 0.8, -d/2 + 0.5, mRail, { cast: true });
  k.makeBox(g, w - 0.5, 1.0, 0.1, 0, h + 0.8, d/2 - 0.5, mRail, { cast: true });
  k.makeBox(g, 0.1, 1.0, d - 1, -w/2 + 0.25, h + 0.8, 0, mRail, { cast: true });
  k.makeBox(g, 0.1, 1.0, d - 1, w/2 - 0.25, h + 0.8, 0, mRail, { cast: true });
  // Mid rail
  k.makeBox(g, w - 0.5, 0.1, 0.1, 0, h + 0.5, -d/2 + 0.5, mRail, { cast: true });
  k.makeBox(g, w - 0.5, 0.1, 0.1, 0, h + 0.5, d/2 - 0.5, mRail, { cast: true });

  // Benches
  for (let i = 0; i < Math.floor(d / 12); i++) {
    const sz = -d/2 + 6 + i * 12;
    k.makeBox(g, 2, 0.1, 0.5, -1.5, h + 0.4, sz, mBench, { cast: true });
    k.makeBox(g, 2, 0.4, 0.1, -1.5, h + 0.6, sz - 0.3, mBench, { cast: true });
    k.makeBox(g, 2, 0.1, 0.5, 1.5, h + 0.4, sz, mBench, { cast: true });
    k.makeBox(g, 2, 0.4, 0.1, 1.5, h + 0.6, sz - 0.3, mBench, { cast: true });
  }

  // Light poles
  for (let i = 0; i < Math.floor(d / 20); i++) {
    const sz = -d/2 + 10 + i * 20;
    k.makeBox(g, 0.15, 4, 0.15, w/2 - 1, h + 2, sz, mRail, { cast: true });
    k.makeBox(g, 0.4, 0.3, 0.4, w/2 - 1, h + 4, sz, mLight, { cast: false });
    const L = new THREE.PointLight(0xfff8e0, 3, 20, 2);
    L.position.set(w/2 - 1, h + 4, sz);
    g.add(L);
  }

  // Bait shop at entrance
  k.makeBox(g, 3, 2.5, 3, 0, h + 1.25, -d/2 + 2.5, mBait, { cast: true });
  k.makeBox(g, 1.5, 1.5, 0.1, 0, h + 2.5, -d/2 + 1, mBait, { cast: true });
  k.makeBox(g, 0.8, 1.0, 0.05, 0, h + 2.5, -d/2 + 1.05, k.resolveMat('glassClear'), { cast: true });

  // Fish cleaning station at end
  k.makeBox(g, 2, 0.9, 1.5, 0, h + 0.45, d/2 - 3, mTile, { cast: true });
  k.makeBox(g, 0.1, 0.5, 0.1, -0.95, h + 1.15, d/2 - 3, mRail, { cast: true });
  k.makeBox(g, 0.1, 0.5, 0.1, 0.95, h + 1.15, d/2 - 3, mRail, { cast: true });

  // Life rings
  for (let i = 0; i < 3; i++) {
    const sz = -d/2 + 10 + i * 20;
    lifeRing(k, w/2 + 0.5, h + 0.5, sz, ry);
  }

  // Building at end (optional)
  if (hasBuilding) {
    k.makeBox(g, 6, 4, 6, 0, h + 2, d/2 - 4, mBait, { cast: true });
    for (let i = 0; i < 2; i++) {
      k.makeBox(g, 1.5, 1.5, 0.1, (i - 0.5) * 3, h + 2, d/2 - 4.05, k.resolveMat('glassClear'), { cast: true });
    }
    k.makeBox(g, 6.5, 0.3, 6.5, 0, h + 4.15, d/2 - 4, k.resolveMat('roofMetal'), { cast: true });
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 1, z - d/2, z + d/2, 'pier', true),
  ];
  return { object: g, boxes };
}

// Export all builders
export const JP_HARBOR_BUILDERS = {
  seawall,
  retaining_wall,
  boat_slips,
  shop_marina,
  prop_harbor_crane,
  prop_lighthouse,
  prop_tidepool,
  prop_seaweed,
  prop_harbor_warehouse,
  prop_fish_market,
  prop_breakwater,
  prop_pier,
};

export default JP_HARBOR_BUILDERS;
