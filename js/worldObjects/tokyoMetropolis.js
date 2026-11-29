// =============================================================================
// tokyoMetropolis.js — Tokyo Metropolis & Coastal Airstrip Prefab Builders
//
// Dense urban architecture for the Tokyo district: neon canyons, scramble
// crossings, department stores, train stations, and coastal aviation facilities.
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
  addSolidBox, definePalette, groundMat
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

// --- Material palette (registered with worldKit via definePalette) --------------------
const MATS = {
  // Neon & signage
  neonPink:     { hex: 0xff00ff, emissive: 0xff00ff, emissiveIntensity: 2.0, transparent: true, opacity: 0.9 },
  neonBlue:     { hex: 0x00ffff, emissive: 0x00ffff, emissiveIntensity: 2.0, transparent: true, opacity: 0.9 },
  neonGreen:    { hex: 0x00ff00, emissive: 0x00ff00, emissiveIntensity: 1.8, transparent: true, opacity: 0.9 },
  neonRed:      { hex: 0xff3300, emissive: 0xff3300, emissiveIntensity: 2.0, transparent: true, opacity: 0.9 },
  neonYellow:   { hex: 0xffff00, emissive: 0xffff00, emissiveIntensity: 1.5, transparent: true, opacity: 0.9 },
  neonPurple:   { hex: 0xbf00ff, emissive: 0xbf00ff, emissiveIntensity: 2.0, transparent: true, opacity: 0.9 },
  neonOrange:   { hex: 0xff8800, emissive: 0xff8800, emissiveIntensity: 1.8, transparent: true, opacity: 0.9 },

  // Building materials
  concreteDark: { hex: 0x3d3d3d, texType: 'concrete', repeatX: 8, repeatY: 8, roughness: 0.85 },
  concreteLight:{ hex: 0x9e9e9e, texType: 'concrete', repeatX: 10, repeatY: 10, roughness: 0.8 },
  glassCurtain: { hex: 0x4488ff, metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.25 },
  glassDark:    { hex: 0x1a1a2e, metalness: 0.85, roughness: 0.08, transparent: true, opacity: 0.3 },
  glassReflect: { hex: 0x88ccff, metalness: 0.95, roughness: 0.02, transparent: true, opacity: 0.15 },
  metalPanel:   { hex: 0xcccccc, texType: 'brushedsteel', metalness: 0.8, roughness: 0.25 },
  metalDark:    { hex: 0x444444, texType: 'brushedsteel', metalness: 0.85, roughness: 0.3 },
  aluminum:     { hex: 0xd0d0d0, texType: 'brushedsteel', metalness: 0.9, roughness: 0.2 },
  tileWhite:    { hex: 0xf5f5f5, texType: 'tile', repeatX: 20, repeatY: 20, roughness: 0.7 },
  tileDark:     { hex: 0x2a2a2a, texType: 'tile', repeatX: 20, repeatY: 20, roughness: 0.75 },
  granite:      { hex: 0x3a3a3a, texType: 'granite', repeatX: 4, repeatY: 4, roughness: 0.6 },
  marble:       { hex: 0xf0f0f0, texType: 'marble', repeatX: 6, repeatY: 6, roughness: 0.2, clearcoat: 0.5 },

  // Structural
  steelBeam:    { hex: 0x555555, texType: 'brushedsteel', metalness: 0.9, roughness: 0.2 },
  steelPainted: { hex: 0xe0e0e0, texType: 'brushedsteel', metalness: 0.7, roughness: 0.35 },
  rebar:        { hex: 0x666666, metalness: 0.8, roughness: 0.4 },

  // Roofing
  roofMembrane: { hex: 0x1a1a1a, texType: 'roofing', repeatX: 10, repeatY: 10, roughness: 0.9 },
  roofTile:     { hex: 0x8b2a1a, texType: 'kawara', repeatX: 5, repeatY: 3, roughness: 0.7 },
  roofMetal:    { hex: 0x666666, texType: 'corrugated', repeatX: 8, repeatY: 4, metalness: 0.7, roughness: 0.4 },

  // Ground & pavement
  asphalt:      { hex: 0x2a2a2a, texType: 'asphalt', repeatX: 15, repeatY: 15, roughness: 0.9, bumpScale: 0.02 },
  crosswalk:    { hex: 0xffffff, texType: 'crosswalk', repeatX: 1, repeatY: 4, roughness: 0.85 },
  tactilePaving:{ hex: 0xffcc00, texType: 'tactile', repeatX: 4, repeatY: 2, roughness: 0.9 },
  sidewalk:     { hex: 0xcccccc, texType: 'sidewalk', repeatX: 8, repeatY: 8, roughness: 0.85 },

  // Details
  vendingBody:  { hex: 0xcc0000, texType: 'metal', roughness: 0.3, metalness: 0.7 },
  vendingGlass: { hex: 0x88ccff, metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.3 },
  signFrame:    { hex: 0x1a1a1a, roughness: 0.4 },
  signBack:     { hex: 0x0a0a0a, roughness: 0.9 },
  trafficLight: { hex: 0x1a1a1a, roughness: 0.3 },
  lightPole:    { hex: 0x333333, texType: 'brushedsteel', metalness: 0.7, roughness: 0.4 },
  lightHead:    { hex: 0xffffee, emissive: 0xffffcc, emissiveIntensity: 1.5 },
  railing:      { hex: 0x666666, metalness: 0.8, roughness: 0.3 },
  chainLink:    { hex: 0x888888, metalness: 0.9, roughness: 0.2 },

  // Airstrip
  runwayMark:   { hex: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5 },
  runwaySurface:{ hex: 0x3a3a3a, texType: 'asphalt', repeatX: 20, repeatY: 100, roughness: 0.85 },
  taxiwayMark:  { hex: 0xffff00, emissive: 0xffff00, emissiveIntensity: 0.4 },
  hangarDoor:   { hex: 0xcccccc, texType: 'corrugated', repeatX: 4, repeatY: 2, metalness: 0.6, roughness: 0.4 },
  helipadMark:  { hex: 0xff0000, emissive: 0xff0000, emissiveIntensity: 0.8 },
  helipadSurface:{ hex: 0x444444, texType: 'concrete', repeatX: 4, repeatY: 4, roughness: 0.8 },

  // Vegetation
  ginkgoLeaf:   { hex: 0xffeb3b, roughness: 0.85, flatShading: true },
  zelkovaLeaf:  { hex: 0x4caf50, roughness: 0.85, flatShading: true },
  cherryBlossom:{ hex: 0xffb7c5, roughness: 0.9, flatShading: true, transparent: true, opacity: 0.85 },
};

// Register materials with worldKit palette
definePalette(MATS);

// --- Helper functions --------------------------------------------------------

function neonTube(k, x, y, z, w, h, color, ry = 0) {
  const m = k.resolveMat(color);
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Glowing tube (local coordinates)
  k.makeBox(g, w, h, 0.08, 0, 0, 0, m, { cast: false });
  // Backing
  k.makeBox(g, w + 0.1, h + 0.1, 0.04, 0, 0, -0.06, k.resolveMat('signBack'));
  return g;
}

function neonText(k, x, y, z, text, color, scale = 1, ry = 0) {
  const m = k.resolveMat(color);
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  const charW = 0.6 * scale;
  const charH = 1.0 * scale;
  const spacing = 0.7 * scale;
  for (let i = 0; i < text.length; i++) {
    const cx = (i - (text.length - 1) / 2) * spacing;
    // Simplified character as glowing box (local coordinates)
    k.makeBox(g, charW * 0.8, charH, 0.08, cx, 0, 0, m, { cast: false });
  }
  return g;
}

function buildingWindowGrid(k, g, x, y, z, w, h, d, cols, rows, lit = true, ry = 0) {
  const mLit = k.resolveMat(lit ? 'glassCurtain' : 'glassDark');
  const mUnlit = k.resolveMat('glassDark');
  const mFrame = k.resolveMat('aluminum');
  const cw = w / cols;
  const ch = h / rows;
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) {
      const wx = x - w/2 + (col + 0.5) * cw;
      const wy = y + (row + 0.5) * ch;
      const isLit = lit && k.rng() > 0.3;
      k.makeBox(g, cw * 0.85, ch * 0.85, 0.06, wx, wy, z + d/2 + 0.03, isLit ? mLit : mUnlit, { r: [0, ry, 0] });
    }
  }
  // Window frames
  for (let col = 0; col <= cols; col++) {
    const wx = x - w/2 + col * cw;
    k.makeBox(g, 0.04, h, 0.06, wx, y + h/2, z + d/2 + 0.03, mFrame, { r: [0, ry, 0] });
  }
  for (let row = 0; row <= rows; row++) {
    const wy = y + row * ch;
    k.makeBox(g, w, 0.04, 0.06, x, wy, z + d/2 + 0.03, mFrame, { r: [0, ry, 0] });
  }
}

function vendingMachine(k, x, y, z, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  k.makeBox(g, 1.0, 2.0, 0.8, 0, 1.0, 0, k.resolveMat('vendingBody'), { cast: true });
  k.makeBox(g, 0.8, 1.2, 0.06, 0, 1.3, 0.43, k.resolveMat('vendingGlass'), { cast: true });
  k.makeBox(g, 0.3, 0.4, 0.1, 0, 0.5, 0.45, k.resolveMat('steelPainted'), { cast: true });
  // Side panels
  k.makeBox(g, 0.08, 2.0, 0.8, -0.54, 1.0, 0, k.resolveMat('vendingBody'), { cast: true });
  k.makeBox(g, 0.08, 2.0, 0.8, 0.54, 1.0, 0, k.resolveMat('vendingBody'), { cast: true });
  // Top
  k.makeBox(g, 1.0, 0.15, 0.8, 0, 2.075, 0, k.resolveMat('vendingBody'), { cast: true });
  // Neon accent
  k.makeBox(g, 0.8, 0.15, 0.04, 0, 1.8, 0.42, k.resolveMat('neonBlue'), { cast: false });
  return g;
}

function trafficLight(k, x, y, z, ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Pole
  k.makeBox(g, 0.15, 4.5, 0.15, 0, 2.25, 0, k.resolveMat('lightPole'), { cast: true });
  // Light box
  k.makeBox(g, 0.5, 1.4, 0.2, 0, 4.7, 0, k.resolveMat('trafficLight'), { cast: true });
  // Three lights
  const colors = ['neonRed', 'neonYellow', 'neonGreen'];
  for (let i = 0; i < 3; i++) {
    const ly = 4.7 - 0.35 + i * 0.35;
    k.makeMesh(g, new k.THREE.SphereGeometry(0.12, 16, 12), k.resolveMat(colors[i]), 0, ly, 0.11, { cast: false });
  }
  // Crosswalk signal
  k.makeBox(g, 0.3, 0.5, 0.1, 0.4, 2.5, 0, k.resolveMat('trafficLight'), { cast: true });
  k.makeMesh(g, new k.THREE.BoxGeometry(0.2, 0.3, 0.05), k.resolveMat('neonGreen'), 0.4, 2.5, 0.06, { cast: false });
  return g;
}

function streetLight(k, x, y, z, h = 8, ry = 0, style = 'modern') {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  if (style === 'modern') {
    // Curved arm
    k.makeBox(g, 0.1, h, 0.1, 0, h/2, 0, k.resolveMat('lightPole'), { cast: true });
    k.makeBox(g, 3.0, 0.1, 0.1, 1.5, h, 0, k.resolveMat('lightPole'), { cast: true, r: [0, 0, -0.1] });
    k.makeBox(g, 0.4, 0.3, 0.4, 3.0, h - 0.15, 0, k.resolveMat('lightHead'), { cast: false });
    // Light point
    const L = new k.THREE.PointLight(0xffffee, 3, 20, 2);
    L.position.set(3.0, h - 0.3, 0);
    g.add(L);
  } else {
    // Classic Tokyo style
    k.makeBox(g, 0.12, h, 0.12, 0, h/2, 0, k.resolveMat('lightPole'), { cast: true });
    k.makeBox(g, 0.12, 1.5, 0.12, 0.7, h - 0.75, 0, k.resolveMat('lightPole'), { cast: true, r: [0, 0, -0.5] });
    k.makeMesh(g, new k.THREE.CylinderGeometry(0.3, 0.4, 0.5, 8), k.resolveMat('lightHead'), 0.7, h - 0.25, 0, { cast: false });
    const L = new k.THREE.PointLight(0xfff8e0, 2.5, 18, 2);
    L.position.set(0.7, h - 0.5, 0);
    g.add(L);
  }
  return g;
}

function billboard(k, x, y, z, w, h, color, ry = 0, animated = false) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Frame (local coordinates)
  k.makeBox(g, w + 0.4, h + 0.4, 0.3, 0, 0, 0, k.resolveMat('signFrame'), { cast: true });
  // Back
  k.makeBox(g, w, h, 0.2, 0, 0, -0.05, k.resolveMat('signBack'), { cast: true });
  // Face - neon
  k.makeBox(g, w - 0.2, h - 0.2, 0.08, 0, 0, 0.11, k.resolveMat(color), { cast: false });
  // Support structure (local coordinates, relative to billboard center)
  const supportH = y + h/2;
  k.makeBox(g, 0.5, supportH, 0.5, -w/2 - 0.5, supportH/2, -1.5, k.resolveMat('steelBeam'), { cast: true });
  k.makeBox(g, 0.5, supportH, 0.5, w/2 + 0.5, supportH/2, -1.5, k.resolveMat('steelBeam'), { cast: true });
  return g;
}

function konbiniSign(k, x, y, z, brand = '7', ry = 0) {
  const g = new k.THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  k.parent.add(g);
  // Main sign box (local coordinates)
  k.makeBox(g, 3.0, 1.5, 0.3, 0, 0, 0, k.resolveMat('signFrame'), { cast: true });
  k.makeBox(g, 2.8, 1.3, 0.2, 0, 0, -0.05, k.resolveMat('signBack'));
  // Brand color
  const brandColors = { '7': 'neonGreen', 'F': 'neonBlue', 'L': 'neonRed', 'S': 'neonOrange' };
  k.makeBox(g, 2.6, 1.1, 0.08, 0, 0, 0.11, k.resolveMat(brandColors[brand] || 'neonGreen'), { cast: false });
  // "OPEN 24H" neon (local coordinates)
  k.makeBox(g, 2.0, 0.3, 0.06, 0, -0.7, 0.12, k.resolveMat('neonRed'), { cast: false });
  return g;
}

// --- Prefab Builders ---------------------------------------------------------

// Tokyo Tower
export function tokyo_tower(row, k) {
  const { at, s = 1, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Tokyo Tower';
  k.parent.add(g);

  const scale = s;
  const h = 333 * scale; // Tokyo Tower is 333m
  const mPaint = k.resolveMat('steelPainted');
  const mBeam = k.resolveMat('steelBeam');
  const mRed = k.resolveMat('neonRed');
  const mWhite = k.resolveMat('neonYellow');
  const mGlass = k.resolveMat('glassCurtain');

  // Four main legs (lattice)
  const legSpread = 15 * scale;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * legSpread;
      const lz = sz * legSpread;
      // Main leg - tapered
      for (let seg = 0; seg < 20; seg++) {
        const t = seg / 20;
        const segY = t * h;
        const segH = h / 20;
        const taper = 1 - t * 0.7;
        const legW = 1.2 * scale * taper;
        k.makeBox(g, legW, segH, legW, lx, segY + segH/2, lz, mPaint, { cast: true });
        // Cross bracing
        if (seg % 2 === 0) {
          k.makeBox(g, legSpread * 2 * 0.9, 0.3 * scale, 0.3 * scale, 0, segY + segH, 0, mBeam, { cast: true });
          k.makeBox(g, 0.3 * scale, 0.3 * scale, legSpread * 2 * 0.9, 0, segY + segH, 0, mBeam, { cast: true });
        }
      }
    }
  }

  // Main observation decks
  // First deck at ~150m
  const deck1Y = 150 * scale;
  k.makeBox(g, 30 * scale, 4 * scale, 30 * scale, 0, deck1Y + 2 * scale, 0, mPaint, { cast: true });
  buildingWindowGrid(k, g, 0, deck1Y + 1, 0, 28 * scale, 2 * scale, 28 * scale, 14, 1, true, 0);
  buildingWindowGrid(k, g, 0, deck1Y + 1, 0, 28 * scale, 2 * scale, 28 * scale, 14, 1, true, Math.PI/2);
  // Second deck at ~250m
  const deck2Y = 250 * scale;
  k.makeBox(g, 20 * scale, 3 * scale, 20 * scale, 0, deck2Y + 1.5 * scale, 0, mPaint, { cast: true });
  buildingWindowGrid(k, g, 0, deck2Y + 0.5, 0, 18 * scale, 2 * scale, 18 * scale, 9, 1, true, 0);
  buildingWindowGrid(k, g, 0, deck2Y + 0.5, 0, 18 * scale, 2 * scale, 18 * scale, 9, 1, true, Math.PI/2);

  // Top spire
  for (let i = 0; i < 10; i++) {
    const t = i / 10;
    const y = deck2Y + 3 * scale + t * (h - deck2Y - 3 * scale);
    const w = 20 * scale * (1 - t * 0.9);
    k.makeBox(g, w, (h - deck2Y - 3 * scale) / 10, w, 0, y, 0, mPaint, { cast: true });
  }
  // Antenna tip
  k.makeBox(g, 0.5 * scale, 10 * scale, 0.5 * scale, 0, h + 5 * scale, 0, mBeam, { cast: true });
  k.makeMesh(g, new k.THREE.SphereGeometry(0.5 * scale, 8, 6), mRed, 0, h + 10 * scale, 0, { cast: true });

  // Red/white paint bands (simplified as neon accents)
  for (let band = 0; band < 11; band++) {
    const by = band * 30 * scale;
    k.makeBox(g, legSpread * 2.2, 1.5 * scale, 0.2, 0, by, legSpread + 0.1, band % 2 === 0 ? mRed : mWhite, { cast: false });
    k.makeBox(g, 0.2, 1.5 * scale, legSpread * 2.2, legSpread + 0.1, by, 0, band % 2 === 0 ? mRed : mWhite, { cast: false });
    k.makeBox(g, legSpread * 2.2, 1.5 * scale, 0.2, 0, by, -legSpread - 0.1, band % 2 === 0 ? mRed : mWhite, { cast: false });
    k.makeBox(g, 0.2, 1.5 * scale, legSpread * 2.2, -legSpread - 0.1, by, 0, band % 2 === 0 ? mRed : mWhite, { cast: false });
  }

  // Base building
  k.makeBox(g, 40 * scale, 20 * scale, 40 * scale, 0, 10 * scale, 0, k.resolveMat('concreteLight'), { cast: true });
  buildingWindowGrid(k, g, 0, 10 * scale, 0, 38 * scale, 18 * scale, 38 * scale, 19, 9, true, 0);
  buildingWindowGrid(k, g, 0, 10 * scale, 0, 38 * scale, 18 * scale, 38 * scale, 19, 9, true, Math.PI/2);

  // Entrance
  k.makeBox(g, 12 * scale, 8 * scale, 4 * scale, 0, 4 * scale, 22 * scale, mGlass, { cast: true });

  const boxes = [
    k.addSolidBox(x - 20 * scale, x + 20 * scale, baseY, baseY + h + 10 * scale, z - 20 * scale, z + 20 * scale, 'tokyo_tower', false),
  ];
  return { object: g, boxes };
}

// Tokyo Tower Block (surrounding buildings)
export function tokyo_tower_block(row, k) {
  const { at, w = 40, d = 40, h = 60, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Tokyo Tower Block';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteDark');
  const mGlass = k.resolveMat('glassCurtain');
  const mMetal = k.resolveMat('metalPanel');
  const mFrame = k.resolveMat('aluminum');

  // Main building
  k.makeBox(g, w, h, d, 0, h/2, 0, mConcrete, { cast: true });
  // Curtain wall
  buildingWindowGrid(k, g, 0, h/2, d/2, w - 2, h - 4, 0.1, Math.floor(w/2), Math.floor(h/3), true, 0);
  buildingWindowGrid(k, g, 0, h/2, -d/2, w - 2, h - 4, 0.1, Math.floor(w/2), Math.floor(h/3), true, Math.PI);
  buildingWindowGrid(k, g, w/2, h/2, 0, 0.1, h - 4, d - 2, 1, Math.floor(h/3), true, Math.PI/2);
  buildingWindowGrid(k, g, -w/2, h/2, 0, 0.1, h - 4, d - 2, 1, Math.floor(h/3), true, -Math.PI/2);

  // Podium
  k.makeBox(g, w + 10, 15, d + 10, 0, 7.5, 0, mConcrete, { cast: true });
  buildingWindowGrid(k, g, 0, 7.5, (d+10)/2, w + 8, 13, 0.1, Math.floor(w/2), 6, true, 0);
  buildingWindowGrid(k, g, 0, 7.5, -(d+10)/2, w + 8, 13, 0.1, Math.floor(w/2), 6, true, Math.PI);

  // Roof details
  k.makeBox(g, w, 2, d, 0, h + 1, 0, k.resolveMat('roofMembrane'), { cast: true });
  // HVAC units
  for (let i = 0; i < 4; i++) {
    const sx = (i % 2 === 0 ? -1 : 1) * (w/2 - 4);
    const sz = (i < 2 ? -1 : 1) * (d/2 - 4);
    k.makeBox(g, 6, 3, 4, sx, h + 2.5, sz, k.resolveMat('steelPainted'), { cast: true });
  }

  const boxes = [
    k.addSolidBox(x - w/2 - 5, x + w/2 + 5, baseY, baseY + h + 5, z - d/2 - 5, z + d/2 + 5, 'tokyo_tower_block', true),
  ];
  return { object: g, boxes };
}

// Scramble Crossing (Shibuya-style)
export function scramble_crossing(row, k) {
  const { at, w = 30, d = 30, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Scramble Crossing';
  k.parent.add(g);

  const mAsphalt = k.resolveMat('asphalt');
  const mCrosswalk = k.resolveMat('crosswalk');
  const mTactile = k.resolveMat('tactilePaving');
  const mSidewalk = k.resolveMat('sidewalk');
  const mConcrete = k.resolveMat('concreteLight');
  const mLight = k.resolveMat('lightPole');

  // Road surface
  k.makeBox(g, w, 0.1, d, 0, 0.05, 0, mAsphalt, { recv: true });

  // Crosswalks (all four directions + diagonal)
  const cw = 4; // crosswalk width
  // N-S
  k.makeBox(g, w, 0.06, cw, 0, 0.08, 0, mCrosswalk, { recv: true });
  // E-W
  k.makeBox(g, cw, 0.06, d, 0, 0.08, 0, mCrosswalk, { recv: true });
  // Diagonals
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI / 2) + Math.PI / 4;
    const len = Math.sqrt(w*w + d*d) / 2;
    k.makeBox(g, len, 0.06, cw, 0, 0.08, 0, mCrosswalk, { recv: true, r: [0, angle, 0] });
  }

  // Tactile paving at corners
  const cornerOffset = w/2 - 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.makeBox(g, 4, 0.06, 2, sx * cornerOffset, 0.08, sz * cornerOffset, mTactile, { recv: true });
      k.makeBox(g, 2, 0.06, 4, sx * cornerOffset, 0.08, sz * cornerOffset, mTactile, { recv: true });
    }
  }

  // Sidewalks
  const sw = 6; // sidewalk width
  k.makeBox(g, w + sw*2, 0.15, sw, 0, 0.075, d/2 + sw/2, mSidewalk, { recv: true, cast: true });
  k.makeBox(g, w + sw*2, 0.15, sw, 0, 0.075, -d/2 - sw/2, mSidewalk, { recv: true, cast: true });
  k.makeBox(g, sw, 0.15, d + sw*2, w/2 + sw/2, 0.075, 0, mSidewalk, { recv: true, cast: true });
  k.makeBox(g, sw, 0.15, d + sw*2, -w/2 - sw/2, 0.075, 0, mSidewalk, { recv: true, cast: true });

  // Corner buildings (simplified)
  const bh = 40;
  const bw = 20;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bx = sx * (w/2 + sw + bw/2);
      const bz = sz * (d/2 + sw + bw/2);
      k.makeBox(g, bw, bh, bw, bx, bh/2, bz, mConcrete, { cast: true });
      buildingWindowGrid(k, g, bx, bh/2, bz + bw/2, bw - 2, bh - 4, 0.1, Math.floor(bw/2), Math.floor(bh/3), true, sz * Math.PI/2);
      buildingWindowGrid(k, g, bx, bh/2, bz - bw/2, bw - 2, bh - 4, 0.1, Math.floor(bw/2), Math.floor(bh/3), true, sz * Math.PI/2);
      buildingWindowGrid(k, g, bx + bw/2, bh/2, bz, 0.1, bh - 4, bw - 2, 1, Math.floor(bh/3), true, sx * Math.PI/2);
      buildingWindowGrid(k, g, bx - bw/2, bh/2, bz, 0.1, bh - 4, bw - 2, 1, Math.floor(bh/3), true, sx * Math.PI/2);
      // Neon signs on buildings
      billboard(k, bx, bh + 5, bz + bw/2 + 1, 8, 4, k.rng() > 0.5 ? 'neonPink' : 'neonBlue', sz * Math.PI/2);
    }
  }

  // Traffic lights
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      trafficLight(k, sx * (w/2 + sw + 1), 0, sz * (d/2 + sw + 1), (sx === 1 ? 0 : Math.PI) + (sz === 1 ? 0 : 0));
    }
  }

  // Street lights
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      streetLight(k, sx * (w/2 + sw + 4), 0, sz * (d/2 + sw + 4), 10, 0, 'modern');
    }
  }

  // Center monument (Hachiko-style)
  k.makeBox(g, 2, 3, 2, 0, 1.5, 0, k.resolveMat('granite'), { cast: true });
  k.makeMesh(g, new k.THREE.BoxGeometry(1.5, 2, 1), k.resolveMat('bronze'), 0, 4, 0, { cast: true });

  const boxes = [
    k.addSolidBox(x - w/2 - sw, x + w/2 + sw, baseY, baseY + 0.5, z - d/2 - sw, z + d/2 + sw, 'scramble_crossing', true),
  ];
  return { object: g, boxes };
}

// Neon Billboard Forest
export function neon_billboard_forest(row, k) {
  const { at, w = 50, d = 50, density = 1, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Neon Billboard Forest';
  k.parent.add(g);

  const colors = ['neonPink', 'neonBlue', 'neonGreen', 'neonRed', 'neonYellow', 'neonPurple', 'neonOrange'];
  const count = Math.round(30 * density);

  for (let i = 0; i < count; i++) {
    // Local coordinates relative to group center
    const bx = (k.rng() - 0.5) * w;
    const bz = (k.rng() - 0.5) * d;
    const bw = 4 + k.rng() * 8;
    const bh = 6 + k.rng() * 12;
    const by = 10 + k.rng() * 20;
    const color = colors[Math.floor(k.rng() * colors.length)];
    const rot = k.rng() * Math.PI * 2;

    billboard(k, bx, by, bz, bw, bh, color, rot, true);

    // Support structure (local coordinates)
    k.makeBox(g, 0.4, by + bh/2, 0.4, bx - bw/2 - 0.5, (by + bh/2)/2, bz, k.resolveMat('steelBeam'), { cast: true });
    k.makeBox(g, 0.4, by + bh/2, 0.4, bx + bw/2 + 0.5, (by + bh/2)/2, bz, k.resolveMat('steelBeam'), { cast: true });
  }

  // Ground level neon signs (storefronts) - local coordinates
  for (let i = 0; i < 20 * density; i++) {
    const bx = (k.rng() - 0.5) * w * 0.8;
    const bz = (k.rng() - 0.5) * d * 0.8;
    const color = colors[Math.floor(k.rng() * colors.length)];
    neonTube(k, bx, 3 + k.rng() * 4, bz, 2 + k.rng() * 3, 0.5 + k.rng() * 1, color, k.rng() * Math.PI * 2);
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 50, z - d/2, z + d/2, 'neon_billboard_forest', false),
  ];
  return { object: g, boxes };
}

// Department Store (Japanese style - multi-floor, connected to station)
export function department_store(row, k) {
  const { at, w = 40, d = 60, h = 80, floors = 10, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Department Store';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mStone = k.resolveMat('granite');
  const mMetal = k.resolveMat('metalPanel');
  const mNeon = k.resolveMat('neonRed');

  const floorH = h / floors;

  // Base podium (3 floors)
  const podiumH = 3 * floorH;
  k.makeBox(g, w + 4, podiumH, d + 4, 0, podiumH/2, 0, mStone, { cast: true });
  buildingWindowGrid(k, g, 0, podiumH/2, (d+4)/2, w + 2, podiumH - 2, 0.1, Math.floor(w/2), 3, true, 0);
  buildingWindowGrid(k, g, 0, podiumH/2, -(d+4)/2, w + 2, podiumH - 2, 0.1, Math.floor(w/2), 3, true, Math.PI);
  buildingWindowGrid(k, g, (w+4)/2, podiumH/2, 0, 0.1, podiumH - 2, d + 2, 1, 3, true, Math.PI/2);
  buildingWindowGrid(k, g, -(w+4)/2, podiumH/2, 0, 0.1, podiumH - 2, d + 2, 1, 3, true, -Math.PI/2);

  // Grand entrance
  k.makeBox(g, 12, podiumH - 2, 0.2, 0, podiumH/2, (d+4)/2 + 0.1, mGlass, { cast: true });
  k.makeBox(g, 0.2, podiumH - 2, 8, -6, podiumH/2, (d+4)/2 - 3, mFrame, { cast: true });
  k.makeBox(g, 0.2, podiumH - 2, 8, 6, podiumH/2, (d+4)/2 - 3, mFrame, { cast: true });

  // Tower floors
  for (let f = 3; f < floors; f++) {
    const fy = podiumH + (f - 3) * floorH + floorH/2;
    const fw = w * (1 - (f - 3) * 0.01); // Slight taper
    const fd = d * (1 - (f - 3) * 0.01);
    k.makeBox(g, fw, floorH, fd, 0, fy, 0, mConcrete, { cast: true });
    buildingWindowGrid(k, g, 0, fy, fd/2, fw - 2, floorH - 1, 0.1, Math.floor(fw/2), 1, true, 0);
    buildingWindowGrid(k, g, 0, fy, -fd/2, fw - 2, floorH - 1, 0.1, Math.floor(fw/2), 1, true, Math.PI);
    buildingWindowGrid(k, g, fw/2, fy, 0, 0.1, floorH - 1, fd - 2, 1, 1, true, Math.PI/2);
    buildingWindowGrid(k, g, -fw/2, fy, 0, 0.1, floorH - 1, fd - 2, 1, 1, true, -Math.PI/2);
  }

  // Roof
  k.makeBox(g, w * 0.7, 3, d * 0.7, 0, h + 1.5, 0, k.resolveMat('roofMembrane'), { cast: true });
  // Roof sign
  billboard(k, 0, h + 10, d * 0.35, 15, 5, 'neonRed', 0);
  billboard(k, 0, h + 10, -d * 0.35, 15, 5, 'neonBlue', Math.PI);

  // Neon bands on podium corners
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    const cx = Math.cos(angle) * (w/2 + 3);
    const cz = Math.sin(angle) * (d/2 + 3);
    neonTube(k, cx, podiumH/2, cz, 2, podiumH - 2, 'neonPink', angle);
  }

  // Taxi stand / bus stop at front
  k.makeBox(g, 15, 0.1, 4, 0, 0.05, d/2 + 6, k.resolveMat('asphalt'), { recv: true });
  for (let i = 0; i < 3; i++) {
    streetLight(k, -6 + i * 6, 0, d/2 + 8, 6, 0, 'modern');
  }

  const boxes = [
    k.addSolidBox(x - w/2 - 2, x + w/2 + 2, baseY, baseY + h + 5, z - d/2 - 2, z + d/2 + 2, 'department_store', true),
  ];
  return { object: g, boxes };
}

// Train Station (Major hub like Tokyo/Shinjuku/Shibuya)
export function train_station(row, k) {
  const { at, w = 80, d = 120, h = 25, platforms = 8, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Train Station';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteDark');
  const mConcreteLight = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mTile = k.resolveMat('tileDark');
  const mSteel = k.resolveMat('steelBeam');
  const mYellow = k.resolveMat('neonYellow');
  const mBlue = k.resolveMat('neonBlue');

  // Underground platforms (suggested by lower level)
  const platformW = w / platforms;
  for (let p = 0; p < platforms; p++) {
    const px = -w/2 + (p + 0.5) * platformW;
    // Platform
    k.makeBox(g, platformW * 0.9, 0.3, d, px, 0.15, 0, mTile, { recv: true, cast: true });
    // Tactile edge
    k.makeBox(g, platformW * 0.9, 0.1, 0.6, px, 0.3, d/2 - 0.3, mYellow, { recv: true });
    k.makeBox(g, platformW * 0.9, 0.1, 0.6, px, 0.3, -d/2 + 0.3, mYellow, { recv: true });
    // Platform roof
    k.makeBox(g, platformW * 0.9, 0.2, d * 0.8, px, 4, 0, mSteel, { cast: true });
    // Columns
    for (let i = 0; i < 5; i++) {
      const pz = -d/2 * 0.8 + (i + 0.5) * (d * 0.8 / 5);
      k.makeBox(g, 0.5, 4, 0.5, px - platformW * 0.4, 2, pz, mSteel, { cast: true });
      k.makeBox(g, 0.5, 4, 0.5, px + platformW * 0.4, 2, pz, mSteel, { cast: true });
    }
  }

  // Concourse level (ground)
  k.makeBox(g, w, 3, d, 0, 1.5, 0, mConcreteLight, { cast: true, recv: true });
  // Ticket gates
  for (let i = 0; i < 6; i++) {
    const gx = -w/2 + 5 + i * (w - 10) / 5;
    k.makeBox(g, 1.5, 2.2, 0.3, gx, 2.6, -d/2 + 3, k.resolveMat('steelPainted'), { cast: true });
    k.makeBox(g, 0.1, 1.8, 0.1, gx - 0.7, 2.4, -d/2 + 3, mBlue, { cast: false });
    k.makeBox(g, 0.1, 1.8, 0.1, gx + 0.7, 2.4, -d/2 + 3, mBlue, { cast: false });
  }

  // Station building above concourse
  const buildingFloors = 5;
  const buildingH = buildingFloors * 4;
  for (let f = 0; f < buildingFloors; f++) {
    const fy = 3 + f * 4 + 2;
    k.makeBox(g, w - 4, 4, d - 4, 0, fy, 0, mConcreteLight, { cast: true });
    buildingWindowGrid(k, g, 0, fy, (d-4)/2, w - 6, 3, 0.1, Math.floor(w/3), 1, true, 0);
    buildingWindowGrid(k, g, 0, fy, -(d-4)/2, w - 6, 3, 0.1, Math.floor(w/3), 1, true, Math.PI);
  }

  // Roof
  k.makeBox(g, w, 2, d, 0, 3 + buildingH + 1, 0, k.resolveMat('roofMembrane'), { cast: true });
  // Station name sign
  billboard(k, 0, 3 + buildingH + 10, -d/2 - 5, 20, 4, 'neonBlue', 0);
  billboard(k, 0, 3 + buildingH + 10, d/2 + 5, 20, 4, 'neonBlue', Math.PI);

  // Department store connection (bridge)
  k.makeBox(g, 10, 4, 15, w/2 + 5, 5, -d/4, mGlass, { cast: true });
  buildingWindowGrid(k, g, w/2 + 5, 5, -d/4, 8, 3, 0.1, 4, 1, true, Math.PI/2);

  // Plaza in front
  k.makeBox(g, w + 20, 0.15, 30, 0, 0.075, -d/2 - 15, mTile, { recv: true });
  // Fountain
  k.makeMesh(g, new k.THREE.CylinderGeometry(4, 4, 0.5, 16), k.resolveMat('waterClear'), 0, 0.25, -d/2 - 15, { recv: true });
  k.makeMesh(g, new k.THREE.CylinderGeometry(3, 2, 2, 16), k.resolveMat('waterfall'), 0, 1.5, -d/2 - 15, { cast: false });

  // Station forecourt lights
  for (let i = 0; i < 8; i++) {
    const lx = -w/2 - 5 + i * (w + 10) / 7;
    streetLight(k, lx, 0, -d/2 - 30, 12, 0, 'modern');
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 5, z - d/2, z + d/2, 'train_station', true),
  ];
  return { object: g, boxes };
}

// Airstrip Terminal (Coastal/small airport)
export function airstrip_terminal(row, k) {
  const { at, w = 60, d = 40, h = 12, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Airstrip Terminal';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mMetal = k.resolveMat('metalPanel');
  const mRoof = k.resolveMat('roofMetal');
  const mYellow = k.resolveMat('neonYellow');
  const mBlue = k.resolveMat('neonBlue');

  // Main terminal building
  k.makeBox(g, w, h, d, 0, h/2, 0, mConcrete, { cast: true });
  // Curtain walls (airside and landside)
  buildingWindowGrid(k, g, 0, h/2, d/2, w - 4, h - 2, 0.1, Math.floor(w/3), Math.floor(h/2.5), true, 0);
  buildingWindowGrid(k, g, 0, h/2, -d/2, w - 4, h - 2, 0.1, Math.floor(w/3), Math.floor(h/2.5), true, Math.PI);
  buildingWindowGrid(k, g, w/2, h/2, 0, 0.1, h - 2, d - 4, 1, Math.floor(h/2.5), true, Math.PI/2);
  buildingWindowGrid(k, g, -w/2, h/2, 0, 0.1, h - 2, d - 4, 1, Math.floor(h/2.5), true, -Math.PI/2);

  // Entrance canopy
  k.makeBox(g, 20, 0.5, 15, 0, h + 0.25, -d/2 - 7.5, mMetal, { cast: true });
  for (let i = 0; i < 4; i++) {
    const cx = -9 + i * 6;
    k.makeBox(g, 0.3, h + 2, 0.3, cx, (h + 2)/2, -d/2 - 7.5, mFrame, { cast: true });
  }
  // Canopy lights
  for (let i = 0; i < 5; i++) {
    const cx = -9 + i * 4.5;
    k.makeBox(g, 0.5, 0.3, 0.5, cx, h + 0.5, -d/2 - 7.5, mYellow, { cast: false });
  }

  // Control tower
  const towerH = 25;
  k.makeBox(g, 6, towerH, 6, w/2 + 10, towerH/2, 0, mConcrete, { cast: true });
  buildingWindowGrid(k, g, w/2 + 10, towerH/2, 0, 4, towerH - 2, 0.1, 2, Math.floor(towerH/3), true, 0);
  buildingWindowGrid(k, g, w/2 + 10, towerH/2, 0, 4, towerH - 2, 0.1, 2, Math.floor(towerH/3), true, Math.PI/2);
  // Cab
  k.makeBox(g, 8, 3, 8, w/2 + 10, towerH + 1.5, 0, mGlass, { cast: true });
  k.makeBox(g, 8, 0.5, 8, w/2 + 10, towerH + 3.25, 0, mRoof, { cast: true });
  // Antenna
  k.makeBox(g, 0.2, 8, 0.2, w/2 + 10, towerH + 7, 0, k.resolveMat('steelBeam'), { cast: true });
  k.makeMesh(g, new k.THREE.SphereGeometry(0.3, 8, 6), mBlue, w/2 + 10, towerH + 11, 0, { cast: true });

  // Baggage handling / service area
  k.makeBox(g, 30, 8, 20, -w/2 - 15, 4, d/2 + 10, mMetal, { cast: true });
  // Roller doors
  for (let i = 0; i < 4; i++) {
    const dx = -w/2 - 15 + 5 + i * 6;
    k.makeBox(g, 4, 5, 0.2, dx, 2.5, d/2 + 20, mFrame, { cast: true });
  }

  // Parking lot
  k.makeBox(g, 80, 0.1, 50, 0, 0.05, -d/2 - 40, k.resolveMat('asphalt'), { recv: true });
  // Parking lines
  for (let i = 0; i < 20; i++) {
    const px = -38 + i * 4;
    k.makeBox(g, 0.15, 0.05, 50, px, 0.075, -d/2 - 15, mYellow, { recv: true });
  }

  // Windsock
  k.makeBox(g, 0.15, 6, 0.15, w/2 + 20, 3, d/2 + 15, k.resolveMat('steelBeam'), { cast: true });
  k.makeMesh(g, new k.THREE.ConeGeometry(0.8, 3, 8), mYellow, w/2 + 20, 6, d/2 + 15, { cast: true, r: [-Math.PI/2, 0, 0] });

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2 + 20, baseY, baseY + h + 5, z - d/2, z + d/2 + 20, 'airstrip_terminal', true),
  ];
  return { object: g, boxes };
}

// Helipad
export function helipad(row, k) {
  const { at, s = 1, ry = 0, name, lit = true } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Helipad';
  k.parent.add(g);

  const scale = s;
  const size = 12 * scale;
  const mSurface = k.resolveMat('helipadSurface');
  const mMark = k.resolveMat('helipadMark');
  const mLight = k.resolveMat('neonWhite');
  const mBlue = k.resolveMat('neonBlue');
  const mGreen = k.resolveMat('neonGreen');

  // Landing pad surface
  k.makeBox(g, size, 0.2, size, 0, 0.1, 0, mSurface, { recv: true, cast: true });

  // H marking
  k.makeBox(g, size * 0.7, 0.15, size * 0.1, 0, 0.18, 0, mMark, { cast: false });
  k.makeBox(g, size * 0.1, 0.15, size * 0.5, -size * 0.3, 0.18, 0, mMark, { cast: false });
  k.makeBox(g, size * 0.1, 0.15, size * 0.5, size * 0.3, 0.18, 0, mMark, { cast: false });

  // Perimeter lights
  if (lit) {
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const lx = Math.cos(angle) * (size/2 + 0.5);
      const lz = Math.sin(angle) * (size/2 + 0.5);
      const color = (i % 4 === 0) ? mBlue : (i % 2 === 0 ? mGreen : mLight);
      k.makeBox(g, 0.4, 0.4, 0.4, lx, 0.2, lz, color, { cast: false });
      const L = new k.THREE.PointLight(color.emissive || 0xffffff, 1, 10, 2);
      L.position.set(lx, 0.4, lz);
      g.add(L);
    }
  }

  // Approach lights
  for (let i = 0; i < 5; i++) {
    const dz = -(size/2 + 2 + i * 4);
    k.makeBox(g, 3, 0.3, 0.3, 0, 0.15, dz, mGreen, { cast: false });
    k.makeBox(g, 3, 0.3, 0.3, 0, 0.15, -dz, mGreen, { cast: false });
  }

  // Fire fighting equipment
  k.makeBox(g, 3, 2, 2, size/2 + 3, 1, size/2 + 3, k.resolveMat('steelPainted'), { cast: true });
  k.makeBox(g, 0.5, 1.5, 0.5, size/2 + 4, 1.75, size/2 + 3.5, mMark, { cast: true });

  const boxes = [
    k.addSolidBox(x - size/2 - 2, x + size/2 + 2, baseY, baseY + 1, z - size/2 - 2, z + size/2 + 2, 'helipad', true),
  ];
  return { object: g, boxes };
}

// Hangar
export function hangar(row, k) {
  const { at, w = 40, d = 50, h = 15, ry = 0, name, doors = 2 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Hangar';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteDark');
  const mMetal = k.resolveMat('hangarDoor');
  const mFrame = k.resolveMat('steelBeam');
  const mRoof = k.resolveMat('roofMetal');
  const mGlass = k.resolveMat('glassDark');
  const mYellow = k.resolveMat('neonYellow');

  // Foundation
  k.makeBox(g, w, 0.5, d, 0, 0.25, 0, mConcrete, { recv: true, cast: true });

  // Main structure - steel frame
  const bayW = w / 4;
  for (let i = 0; i <= 4; i++) {
    const fx = -w/2 + i * bayW;
    // Columns
    k.makeBox(g, 0.6, h, 0.6, fx, h/2, -d/2, mFrame, { cast: true });
    k.makeBox(g, 0.6, h, 0.6, fx, h/2, d/2, mFrame, { cast: true });
    // Roof beams
    k.makeBox(g, bayW, 0.6, 0.6, fx + bayW/2, h, -d/2, mFrame, { cast: true });
    k.makeBox(g, bayW, 0.6, 0.6, fx + bayW/2, h, d/2, mFrame, { cast: true });
  }
  // Longitudinal beams
  k.makeBox(g, w, 0.6, 0.6, 0, h, -d/2, mFrame, { cast: true });
  k.makeBox(g, w, 0.6, 0.6, 0, h, d/2, mFrame, { cast: true });
  // Cross bracing
  for (let i = 0; i < 4; i++) {
    const fx = -w/2 + (i + 0.5) * bayW;
    k.makeBox(g, bayW * 1.4, 0.3, 0.3, fx, h/2, 0, mFrame, { cast: true, r: [0, 0, Math.PI/4] });
  }

  // Roof
  k.makeBox(g, w + 2, 0.4, d + 2, 0, h + 0.2, 0, mRoof, { cast: true });

  // Walls (corrugated metal)
  // Side walls
  k.makeBox(g, w, h, 0.3, 0, h/2, -d/2, mMetal, { cast: true });
  k.makeBox(g, w, h, 0.3, 0, h/2, d/2, mMetal, { cast: true });
  // Back wall
  k.makeBox(g, 0.3, h, d, -w/2, h/2, 0, mMetal, { cast: true });
  // Front wall with doors
  const doorW = (w - 4) / doors;
  for (let i = 0; i < doors; i++) {
    const dx = -w/2 + 2 + i * (doorW + 2) + doorW/2;
    // Door panels (sliding)
    k.makeBox(g, doorW, h - 1, 0.3, dx, (h - 1)/2 + 0.5, d/2, mMetal, { cast: true });
    // Door track
    k.makeBox(g, doorW + 1, 0.5, 0.5, dx, h + 0.25, d/2, mFrame, { cast: true });
  }
  // Door header
  k.makeBox(g, w, 1, 0.3, 0, h - 0.5, d/2, mFrame, { cast: true });

  // Office annex
  k.makeBox(g, 12, 8, 10, -w/2 - 6, 4, -d/2 - 5, mConcrete, { cast: true });
  buildingWindowGrid(k, g, -w/2 - 6, 4, -d/2 - 5 + 5, 10, 6, 0.1, 5, 3, true, Math.PI/2);
  buildingWindowGrid(k, g, -w/2 - 6 + 6, 4, -d/2 - 5, 0.1, 6, 8, 1, 3, true, 0);

  // Apron markings
  k.makeBox(g, w + 10, 0.05, 20, 0, 0.275, d/2 + 10, mYellow, { recv: true });
  for (let i = 0; i < doors; i++) {
    const dx = -w/2 + 2 + i * (doorW + 2) + doorW/2;
    k.makeBox(g, doorW, 0.1, 10, dx, 0.3, d/2 + 5, mYellow, { recv: true });
  }

  // Flood lights
  for (let i = 0; i < 4; i++) {
    const fx = -w/2 + (i + 0.5) * bayW;
    k.makeBox(g, 0.5, 0.5, 0.5, fx, h + 0.5, -d/2 - 1, k.resolveMat('lightHead'), { cast: false });
    const L = new k.THREE.PointLight(0xffffee, 5, 30, 2);
    L.position.set(fx, h + 0.5, -d/2 - 1);
    g.add(L);
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 1, z - d/2, z + d/2 + 10, 'hangar', true),
  ];
  return { object: g, boxes };
}

// Konbini (Japanese Convenience Store)
export function konbini(row, k) {
  const { at, w = 12, d = 18, h = 6, ry = 0, name, brand = '7' } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Konbini';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mTile = k.resolveMat('tileWhite');
  const mRoof = k.resolveMat('roofMembrane');
  const mSign = k.resolveMat('signFrame');

  // Building
  k.makeBox(g, w, h, d, 0, h/2, 0, mConcrete, { cast: true });

  // Full glass front
  buildingWindowGrid(k, g, 0, h/2, d/2, w - 1, h - 1, 0.1, Math.floor(w/1.5), Math.floor(h/1.5), true, 0);
  // Side windows
  buildingWindowGrid(k, g, w/2, h/2, 0, 0.1, h - 1, d - 2, 1, Math.floor(h/1.5), true, Math.PI/2);
  buildingWindowGrid(k, g, -w/2, h/2, 0, 0.1, h - 1, d - 2, 1, Math.floor(h/1.5), true, -Math.PI/2);
  // Back wall (solid with small windows)
  k.makeBox(g, w - 2, 1, 0.2, 0, h - 0.5, -d/2, mConcrete, { cast: true });
  k.makeBox(g, w - 2, 1, 0.2, 0, 1.5, -d/2, mConcrete, { cast: true });
  for (let i = 0; i < 3; i++) {
    const wx = -w/2 + 2 + i * (w - 4) / 2;
    k.makeBox(g, 1, 1, 0.1, wx, h - 0.5, -d/2 + 0.1, mGlass, { cast: true });
    k.makeBox(g, 1, 1, 0.1, wx, 1.5, -d/2 + 0.1, mGlass, { cast: true });
  }

  // Roof
  k.makeBox(g, w + 1, 0.3, d + 1, 0, h + 0.15, 0, mRoof, { cast: true });
  // AC units
  for (let i = 0; i < 2; i++) {
    const rx = (i === 0 ? -1 : 1) * (w/2 - 1.5);
    k.makeBox(g, 2, 1, 3, rx, h + 0.5, 0, k.resolveMat('steelPainted'), { cast: true });
  }

  // Sign pole
  konbiniSign(k, 0, h + 4, d/2 + 2, brand, ry);

  // Entrance vestibule
  k.makeBox(g, 4, 3, 2, 0, 1.5, d/2 + 1, mGlass, { cast: true });
  // Automatic doors
  k.makeBox(g, 2.5, 2.2, 0.1, 0, 1.1, d/2 + 2, mFrame, { cast: true });
  k.makeBox(g, 2.5, 2.2, 0.1, 0, 1.1, d/2 + 1.9, mFrame, { cast: true });

  // Parking
  k.makeBox(g, w + 4, 0.1, 8, 0, 0.05, d/2 + 5, k.resolveMat('asphalt'), { recv: true });
  // Parking lines
  for (let i = 0; i < 3; i++) {
    const px = -w/2 - 1 + (i + 0.5) * (w + 2) / 3;
    k.makeBox(g, 0.1, 0.05, 5, px, 0.075, d/2 + 5, k.resolveMat('neonYellow'), { recv: true });
  }

  // Vending machines
  vendingMachine(k, w/2 + 1.5, 0, d/2 + 1, ry);
  vendingMachine(k, w/2 + 1.5, 0, d/2 + 3, ry);

  // Trash/recycling area
  k.makeBox(g, 3, 1.5, 2, -w/2 - 2, 0.75, -d/2 - 1, k.resolveMat('steelPainted'), { cast: true });

  // ATM corner
  k.makeBox(g, 1.5, 2, 1, w/2 - 0.75, 1, d/2 - 1, k.resolveMat('steelPainted'), { cast: true });
  k.makeBox(g, 1, 1.2, 0.1, w/2 - 0.75, 1.6, d/2 - 1.05, k.resolveMat('neonBlue'), { cast: false });

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + h + 1, z - d/2, z + d/2 + 6, 'konbini', true),
  ];
  return { object: g, boxes };
}

// Neon Sign Prop
export function prop_neon_sign(row, k) {
  const { at, w = 4, h = 2, ry = 0, color = 'neonPink', text = '', name, y = 3 } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z) + (y || 0);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Neon Sign';
  k.parent.add(g);

  const mNeon = k.resolveMat(color);
  const mFrame = k.resolveMat('signFrame');
  const mBack = k.resolveMat('signBack');

  // Sign box (local coordinates relative to group)
  k.makeBox(g, w, h, 0.3, 0, h/2, 0, mFrame, { cast: true });
  k.makeBox(g, w - 0.2, h - 0.2, 0.2, 0, h/2, -0.05, mBack, { cast: true });
  k.makeBox(g, w - 0.4, h - 0.4, 0.08, 0, h/2, 0.11, mNeon, { cast: false });

  // Text (simplified) - local coordinates
  if (text) {
    neonText(k, 0, h/2, 0.15, text, color, 0.5, 0);
  }

  // Mounting bracket - local coordinates
  k.makeBox(g, 0.3, 3.5, 0.3, 0, 1.75 + h/2, -1, mFrame, { cast: true });
  k.makeBox(g, 0.3, 0.3, 1.5, 0, h + 3.5, -0.25, mFrame, { cast: true });

  const boxes = [
    k.addSolidBox(x - w/2 - 0.5, x + w/2 + 0.5, baseY, baseY + h + 3.5, z - 1.5, z + 0.5, 'neon_sign', false),
  ];
  return { object: g, boxes };
}

// Traffic Light Prop
export function prop_traffic_light(row, k) {
  const { at, ry = 0, style = 'standard', name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Traffic Light';
  k.parent.add(g);

  trafficLight(k, 0, 0, 0, 0);

  const boxes = [
    k.addSolidBox(x - 0.5, x + 0.5, baseY, baseY + 5, z - 0.5, z + 0.5, 'traffic_light', false),
  ];
  return { object: g, boxes };
}

// Street Light Prop
export function prop_street_light(row, k) {
  const { at, h = 10, ry = 0, style = 'modern', name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Street Light';
  k.parent.add(g);

  streetLight(k, 0, 0, 0, h, 0, style);

  const boxes = [
    k.addSolidBox(x - 0.3, x + 0.3, baseY, baseY + h, z - 0.3, z + 0.3, 'street_light', false),
  ];
  return { object: g, boxes };
}

// Vending Machine Row
export function vending_row(row, k) {
  const { at, count = 5, spacing = 1.2, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Vending Row';
  k.parent.add(g);

  for (let i = 0; i < count; i++) {
    const vx = (i - (count - 1) / 2) * spacing;
    vendingMachine(k, vx, 0, 0, ry);
  }

  // Canopy
  k.makeBox(g, count * spacing + 1, 0.2, 1.5, 0, 2.2, 0, k.resolveMat('steelPainted'), { cast: true });
  for (let i = 0; i < count; i++) {
    const vx = (i - (count - 1) / 2) * spacing;
    k.makeBox(g, 0.1, 2.2, 0.1, vx, 1.1, -0.75, k.resolveMat('steelBeam'), { cast: true });
  }
  // Lights under canopy
  for (let i = 0; i < count; i++) {
    const vx = (i - (count - 1) / 2) * spacing;
    k.makeBox(g, 0.3, 0.1, 0.3, vx, 2.1, 0, k.resolveMat('neonYellow'), { cast: false });
  }

  const boxes = [
    k.addSolidBox(x - count * spacing / 2 - 1, x + count * spacing / 2 + 1, baseY, baseY + 2.5, z - 1.5, z + 1.5, 'vending_row', true),
  ];
  return { object: g, boxes };
}

// Pedestrian Bridge
export function pedestrian_bridge(row, k) {
  const { at, w = 6, d = 20, h = 6, ry = 0, name, enclosed = true } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Pedestrian Bridge';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mSteel = k.resolveMat('steelBeam');
  const mTile = k.resolveMat('tileDark');

  // Supports
  for (const sz of [-1, 1]) {
    const bz = sz * d/2;
    k.makeBox(g, 1.5, h + baseY, 1.5, 0, (h + baseY)/2, bz, mConcrete, { cast: true });
    k.makeBox(g, 1.5, h + baseY, 1.5, w - 1.5, (h + baseY)/2, bz, mConcrete, { cast: true });
  }

  // Deck
  k.makeBox(g, w, 0.4, d, 0, h + 0.2, 0, mConcrete, { cast: true, recv: true });
  k.makeBox(g, w - 1, 0.1, d - 1, 0, h + 0.45, 0, mTile, { recv: true });

  // Tactile paving
  k.makeBox(g, w - 1, 0.1, 0.6, 0, h + 0.5, -d/2 + 0.3, k.resolveMat('tactilePaving'), { recv: true });
  k.makeBox(g, w - 1, 0.1, 0.6, 0, h + 0.5, d/2 - 0.3, k.resolveMat('tactilePaving'), { recv: true });

  if (enclosed) {
    // Glass walls
    k.makeBox(g, w - 1, h - 1, 0.2, 0, h/2 + 0.5, -d/2 + 0.5, mGlass, { cast: true });
    k.makeBox(g, w - 1, h - 1, 0.2, 0, h/2 + 0.5, d/2 - 0.5, mGlass, { cast: true });
    // End walls
    k.makeBox(g, 0.2, h - 1, w - 1, -d/2 + 0.5, h/2 + 0.5, 0, mGlass, { cast: true });
    k.makeBox(g, 0.2, h - 1, w - 1, d/2 - 0.5, h/2 + 0.5, 0, mGlass, { cast: true });
    // Roof
    k.makeBox(g, w, 0.3, d, 0, h + 0.15, 0, k.resolveMat('roofMetal'), { cast: true });
    // Lighting
    for (let i = 0; i < 4; i++) {
      const lz = -d/2 + (i + 0.5) * d / 4;
      k.makeBox(g, w - 2, 0.2, 0.2, 0, h + 0.3, lz, k.resolveMat('neonYellow'), { cast: false });
    }
  } else {
    // Railings
    k.makeBox(g, w - 1, 1.2, 0.1, 0, h + 0.6, -d/2 + 0.5, mSteel, { cast: true });
    k.makeBox(g, w - 1, 1.2, 0.1, 0, h + 0.6, d/2 - 0.5, mSteel, { cast: true });
    // Light posts
    for (let i = 0; i < 4; i++) {
      const lz = -d/2 + (i + 0.5) * d / 4;
      k.makeBox(g, 0.1, 3, 0.1, w/2 - 0.5, h + 1.5, lz, mSteel, { cast: true });
      k.makeBox(g, 0.4, 0.3, 0.4, w/2 - 0.5, h + 3, lz, k.resolveMat('lightHead'), { cast: false });
    }
  }

  // Stairs at ends
  for (const sz of [-1, 1]) {
    const bz = sz * d/2;
    for (let i = 0; i < Math.floor(h / 0.3); i++) {
      const sy = i * 0.3;
      k.makeBox(g, w - 1, 0.3, 1.2, 0, sy + 0.15, bz + sz * 0.6, mConcrete, { cast: true, recv: true });
    }
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY + h, baseY + h + 0.5, z - d/2, z + d/2, 'pedestrian_bridge', true),
  ];
  return { object: g, boxes };
}

// Elevated Walkway (connecting buildings)
export function elevated_walkway(row, k) {
  const { at, w = 4, d = 30, h = 10, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Elevated Walkway';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mSteel = k.resolveMat('steelBeam');
  const mTile = k.resolveMat('tileDark');

  // Support columns every 6m
  const supports = Math.ceil(d / 6);
  for (let i = 0; i <= supports; i++) {
    const sz = -d/2 + i * d / supports;
    k.makeBox(g, 0.8, h + baseY, 0.8, -w/2, (h + baseY)/2, sz, mConcrete, { cast: true });
    k.makeBox(g, 0.8, h + baseY, 0.8, w/2, (h + baseY)/2, sz, mConcrete, { cast: true });
  }

  // Walkway deck
  k.makeBox(g, w, 0.3, d, 0, h + 0.15, 0, mConcrete, { cast: true, recv: true });
  k.makeBox(g, w - 0.5, 0.1, d - 0.5, 0, h + 0.3, 0, mTile, { recv: true });

  // Glass enclosure
  k.makeBox(g, w - 0.5, 2.5, 0.2, 0, h + 1.25, -d/2, mGlass, { cast: true });
  k.makeBox(g, w - 0.5, 2.5, 0.2, 0, h + 1.25, d/2, mGlass, { cast: true });
  k.makeBox(g, 0.2, 2.5, d, -w/2, h + 1.25, 0, mGlass, { cast: true });
  k.makeBox(g, 0.2, 2.5, d, w/2, h + 1.25, 0, mGlass, { cast: true });

  // Roof
  k.makeBox(g, w + 0.5, 0.2, d + 0.5, 0, h + 2.6, 0, k.resolveMat('roofMetal'), { cast: true });

  // Lighting
  for (let i = 0; i < Math.ceil(d / 5); i++) {
    const lz = -d/2 + (i + 0.5) * d / Math.ceil(d / 5);
    k.makeBox(g, w - 1, 0.15, 0.15, 0, h + 2.5, lz, k.resolveMat('neonYellow'), { cast: false });
  }

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY + h, baseY + h + 3, z - d/2, z + d/2, 'elevated_walkway', true),
  ];
  return { object: g, boxes };
}

// Power Substation (urban infrastructure)
export function power_substation(row, k) {
  const { at, w = 20, d = 30, ry = 0, name } = row;
  const x = at[0], z = at[1];
  const baseY = terrainH(x, z);
  const g = new k.THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = ry;
  g.userData.studioName = name || 'Power Substation';
  k.parent.add(g);

  const mConcrete = k.resolveMat('concreteDark');
  const mSteel = k.resolveMat('steelBeam');
  const mPainted = k.resolveMat('steelPainted');
  const mFence = k.resolveMat('chainLink');
  const mWarning = k.resolveMat('neonYellow');
  const mDanger = k.resolveMat('neonRed');

  // Perimeter fence
  k.makeBox(g, w, 3, 0.1, 0, 1.5, -d/2, mFence, { cast: true });
  k.makeBox(g, w, 3, 0.1, 0, 1.5, d/2, mFence, { cast: true });
  k.makeBox(g, 0.1, 3, d, -w/2, 1.5, 0, mFence, { cast: true });
  k.makeBox(g, 0.1, 3, d, w/2, 1.5, 0, mFence, { cast: true });
  // Gates
  k.makeBox(g, 4, 3, 0.1, 0, 1.5, -d/2, mPainted, { cast: true });

  // Transformer units
  const txCount = 4;
  for (let i = 0; i < txCount; i++) {
    const tx = -w/2 + 3 + i * (w - 6) / (txCount - 1);
    for (let j = 0; j < 2; j++) {
      const tz = -d/2 + 4 + j * (d - 8);
      k.makeBox(g, 3, 2.5, 3, tx, 1.25, tz, mPainted, { cast: true });
      // Cooling fins
      for (let f = 0; f < 5; f++) {
        k.makeBox(g, 2.5, 0.1, 0.3, tx, 1.25 + f * 0.4, tz + 1.5, mPainted, { cast: true });
      }
      // Warning signs
      k.makeBox(g, 1, 0.5, 0.05, tx, 3.5, tz + 1.55, mDanger, { cast: false });
    }
  }

  // High voltage towers
  for (let i = 0; i < 3; i++) {
    const tx = -w/2 + 2 + i * (w - 4) / 2;
    k.makeBox(g, 0.5, 15, 0.5, tx, 7.5, -d/2 - 2, mSteel, { cast: true });
    k.makeBox(g, 0.5, 15, 0.5, tx, 7.5, d/2 + 2, mSteel, { cast: true });
    // Cross arms
    k.makeBox(g, 4, 0.3, 0.3, tx, 12, -d/2 - 2, mSteel, { cast: true });
    k.makeBox(g, 4, 0.3, 0.3, tx, 12, d/2 + 2, mSteel, { cast: true });
    k.makeBox(g, 4, 0.3, 0.3, tx, 8, -d/2 - 2, mSteel, { cast: true });
    k.makeBox(g, 4, 0.3, 0.3, tx, 8, d/2 + 2, mSteel, { cast: true });
    // Insulators
    for (let ins = 0; ins < 3; ins++) {
      const ix = tx + (ins - 1) * 1.5;
      k.makeBox(g, 0.2, 1.5, 0.2, ix, 11.25, -d/2 - 2, k.resolveMat('white'), { cast: true });
      k.makeBox(g, 0.2, 1.5, 0.2, ix, 11.25, d/2 + 2, k.resolveMat('white'), { cast: true });
    }
  }

  // Control building
  k.makeBox(g, 6, 4, 6, w/2 - 3, 2, d/2 - 3, mConcrete, { cast: true });
  buildingWindowGrid(k, g, w/2 - 3, 2, d/2 - 3 + 3, 4, 3, 0.1, 2, 1, true, Math.PI/2);

  // Gravel base
  k.makeBox(g, w - 2, 0.2, d - 2, 0, 0.1, 0, k.resolveMat('gravel'), { recv: true });

  const boxes = [
    k.addSolidBox(x - w/2, x + w/2, baseY, baseY + 15, z - d/2, z + d/2, 'power_substation', false),
  ];
  return { object: g, boxes };
}

// Export all builders
export const TOKYO_BUILDERS = {
  tokyo_tower,
  tokyo_tower_block,
  scramble_crossing,
  neon_billboard_forest,
  department_store,
  train_station,
  airstrip_terminal,
  helipad,
  hangar,
  konbini,
  prop_neon_sign,
  prop_traffic_light,
  prop_street_light,
  vending_row,
  pedestrian_bridge,
  elevated_walkway,
  power_substation,
};

export default TOKYO_BUILDERS;
