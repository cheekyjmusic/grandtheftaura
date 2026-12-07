// =============================================================================
// worldObjects/estates.js — AURA ESTATES (GRAND MANSION & GROUNDS), HOSPITAL, WESTSIDE
//
// Builders own GEOMETRY + COLLIDERS and publish handles. Behaviour (gate
// animation, safe cracking, zone names, [F] hooks) lives in
// worldSystems/estates.js, which reads them via getPlacement(id).data.
//
// COORDINATE NOTE: `y` on estate_wall / estate_gate is the CENTRE height, not
// the base — matching the original wb() helper. Estate houses use baseY.
// =============================================================================
import * as THREE from 'three';
import { aura, enterableZones, hillsH } from '../state.js';
import { makeMat, worldRoot } from '../engine.js';
import { addSolidBox, footprintClear, makeBox, rngFor } from '../worldkit.js';
import { resolveRowXZ } from '../worldTerrain.js';
import { createWaterSurface } from '../water.js';
import { barkMaterial, foliageDarkMaterial, leafMaterial } from './foliage.js';
import { neon } from './shell.js';

// --- palette (module-owned; kit disposal skips shared materials) -------------
const matCache = new Map(), ownedMats = [];
function em(hex, roughness = 0.9, emissive = 0, metalness = 0.05) {
  const key = `${hex}|${roughness}|${emissive}|${metalness}`;
  let m = matCache.get(key);
  if (!m) {
    m = makeMat(hex, { roughness, metalness, emissive, emissiveIntensity: emissive ? 1.25 : 0 });
    m.userData.shared = true;
    matCache.set(key, m); ownedMats.push(m);
  }
  return m;
}
const K = {
  wall: em(0xf5f1e8, 0.85),
  trim: em(0xe2dacb, 0.72),
  roof: em(0x272c35, 0.78),
  terracottaRoof: em(0x8c3b2b, 0.78),
  floor: em(0xdce2e6, 0.45),
  marble: em(0xf4f2ed, 0.25, 0, 0.08),
  marbleDark: em(0x2c323b, 0.28, 0, 0.12),
  basinTile: em(0x134e63, 0.35, 0, 0.08),
  terrazzo: em(0xd5dce0, 0.4),
  glass: em(0x7aa8c7, 0.12, 0, 0.18),
  windowLit: em(0xffe8b3, 0.25, 0xffcf70, 0.1),
  mirror: em(0xcadbe6, 0.06, 0, 0.85),
  red: em(0xdc2626, 0.6),
  redGlow: em(0xef4444, 0.4, 0xdc2626),
  white: em(0xf7f8fa, 0.75),
  wood: em(0x6b4628, 0.65),
  woodDark: em(0x3e2716, 0.55),
  sofa: em(0x334155, 0.8),
  velvet: em(0x7f1d1d, 0.78),
  crimson: em(0x991b1b, 0.82),
  emerald: em(0x15803d, 0.75),
  courtGreen: em(0x266343, 0.85),
  courtBlue: em(0x275782, 0.85),
  lamp: em(0xfff7d6, 0.4, 0xfff3b0),
  cyanGlow: em(0x38bdf8, 0.35, 0x0284c7),
  greenGlow: em(0x4ade80, 0.35, 0x16a34a),
  ember: em(0xf97316, 0.4, 0xea580c),
  gold: em(0xf5c542, 0.25, 0xb8860b, 0.75),
  brass: em(0xd4af37, 0.3, 0, 0.75),
  chrome: em(0xcbd5e1, 0.22, 0, 0.85),
  stone: em(0xb8b0a2, 0.88),
  paver: em(0x6e6a63, 0.85),
  drive: em(0x363a40, 0.85),
  metal: em(0x1e232a, 0.4, 0, 0.6),
  blue: em(0x60a5fa, 0.65),
  scrubBlue: em(0x2563eb, 0.72),
  terracotta: em(0x9a5236, 0.85),
  black: em(0x111317, 0.45),
  screen: em(0x0f172a, 0.2, 0x1e3a8a)
};

// Shared primitive geometries for architectural columns, pitched roofs & trees
const geoCache = new Map();
function sharedGeo(key, factory) {
  if (!geoCache.has(key)) geoCache.set(key, factory());
  return geoCache.get(key);
}

let mansionBuilt = false;
let lastGatePos = null;

// =============================================================================
// ESTATE WALL / GATE
// =============================================================================
export function buildEstateWall(row) {
  const { x, z } = resolveRowXZ(row);
  const w = row.w ?? 96, d = row.d ?? 0.8, y = row.y ?? 39.7, h = row.h ?? 3.4;
  const m = makeBox(worldRoot, w, h, d, x, y, z, K.stone, { name: row.name || 'Estate wall', cast: false });
  const box = addSolidBox(x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - d / 2, z + d / 2, 'solid', false);
  return { object: m, boxes: [box] };
}

/**
 * Two sliding leaves + header + sign. `gate.closedZ` are LOCAL leaf offsets;
 * the system animates toward closedZ ∓ travel and removes `boxes` on force.
 */
export function buildEstateGate(row) {
  const { x, z } = resolveRowXZ(row);
  const y = row.y ?? 39.5, travel = row.travel ?? 4;
  lastGatePos = { x, z };

  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.userData.studioName = 'Aura Estates gate';
  worldRoot.add(g);

  const l1 = makeBox(g, 0.3, 3, 4, 0, 0, -2, K.metal, { cast: false });
  const l2 = makeBox(g, 0.3, 3, 4, 0, 0, 2, K.metal, { cast: false });
  const leafBox = (lz) => addSolidBox(x - 0.3, x + 0.3, y - 1.5, y + 1.5, z + lz - 2, z + lz + 2, 'solid', false);
  const b1 = leafBox(-2), b2 = leafBox(2);

  makeBox(g, 0.9, 1.4, 10, -0.6, 2.4, 0, K.stone, { cast: false });
  const sg = new THREE.Group();
  sg.position.set(0, 2.4, 0);
  sg.rotation.y = Math.PI / 2;
  g.add(sg);
  neon(sg, 'AURA ESTATES', 0, 0, 0, '#111827', '#fcd34d', 7, 1.1);

  return {
    object: g, boxes: [b1, b2],
    anchors: { approach: [x + 1, y, z] },
    gate: { open: false, boxes: [b1, b2], l1, l2, x, y, z, closedZ: [-2, 2], travel }
  };
}

// =============================================================================
// AURA ESTATES — ONE SINGLE GRAND MANSION + FULL COMPOUND GROUNDS
// =============================================================================
export function buildEstateHouse(row) {
  const { x: cx, z: cz } = resolveRowXZ(row);
  const Y = row.baseY ?? 38.18;

  // Aura Estates has ONE mansion. Any secondary estate_house entries in
  // levelData return an empty non-visual stub so system scripts keep valid
  // handles without spawning extra buildings on the lawn.
  if (mansionBuilt && !row.forceMansion) {
    const stub = new THREE.Group();
    stub.position.set(cx, Y, cz);
    stub.visible = false;
    return {
      object: stub,
      boxes: [],
      interior: stub,
      anchors: { door: [cx, Y, cz], safe: [cx, Y, cz] },
      safe: { mesh: stub, x: cx, y: Y, z: cz, taken: true }
    };
  }
  mansionBuilt = true;

  // Resolve foliage.js shared materials lazily at build time
  const barkMat = barkMaterial();
  const leafMat = leafMaterial();
  const hedgeMat = foliageDarkMaterial();

  // Determine cardinal orientation so local +Z (the front portico & motor court)
  // faces directly toward the Aura Estates entrance gate.
  let rotSteps = 0; // 0: +Z (South), 1: +X (East), 2: -Z (North), 3: -X (West)
  if (typeof row.yaw === 'number') {
    rotSteps = ((Math.round(row.yaw / (Math.PI / 2)) % 4) + 4) % 4;
  } else if (lastGatePos) {
    const dx = lastGatePos.x - cx;
    const dz = lastGatePos.z - cz;
    if (Math.abs(dx) >= Math.abs(dz)) {
      rotSteps = dx >= 0 ? 1 : 3;
    } else {
      rotSteps = dz >= 0 ? 0 : 2;
    }
  } else if (row.dir === -1) {
    rotSteps = 2;
  }

  const g = new THREE.Group();
  g.position.set(cx, Y, cz);
  g.userData.studioName = row.name || 'Aura Grand Mansion';
  worldRoot.add(g);

  const inn = new THREE.Group();
  inn.userData.studioName = 'Aura Mansion interior';
  inn.visible = false;
  g.add(inn);

  const boxes = [];

  // Cardinal-rotated transform helpers: local +Z is ALWAYS the front entrance,
  // and all world AABB colliders stay 100% exact.
  const mapXZ = (lx, lz) => {
    if (rotSteps === 1) return [lz, -lx];
    if (rotSteps === 2) return [-lx, -lz];
    if (rotSteps === 3) return [-lz, lx];
    return [lx, lz];
  };
  const mapAD = (a, d) => (rotSteps % 2 === 1 ? [d, a] : [a, d]);

  const B = (p, m, lx, ly, lz, a, b, d, cast = false) => {
    const [rx, rz] = mapXZ(lx, lz);
    const [ra, rd] = mapAD(a, d);
    return makeBox(p, ra, b, rd, rx, ly, rz, m, { cast });
  };
  const S = (lx, ly, lz, a, b, d) => {
    const [rx, rz] = mapXZ(lx, lz);
    const [ra, rd] = mapAD(a, d);
    boxes.push(addSolidBox(
      cx + rx - ra / 2, cx + rx + ra / 2,
      Y + ly - b / 2, Y + ly + b / 2,
      cz + rz - rd / 2, cz + rz + rd / 2,
      'solid', false
    ));
  };
  const BS = (p, m, lx, ly, lz, a, b, d, cast = false) => {
    B(p, m, lx, ly, lz, a, b, d, cast);
    S(lx, ly, lz, a, b, d);
  };
  // Animated water surface backed by water.js shader & swimming/wake system
  const Water = (id, lx, ly, lz, a, d, opts = {}) => {
    const [rx, rz] = mapXZ(lx, lz);
    const [ra, rd] = mapAD(a, d);
    const surfaceY = Y + ly;
    return createWaterSurface({
      id,
      minX: cx + rx - ra / 2,
      maxX: cx + rx + ra / 2,
      minZ: cz + rz - rd / 2,
      maxZ: cz + rz + rd / 2,
      surfaceY,
      bedY: surfaceY - (opts.depth ?? 0.75),
      waveScale: opts.waveScale ?? 0.1,
      shallowColor: opts.shallowColor ?? 0x38bdf8,
      deepColor: opts.deepColor ?? 0x0369a1,
      foamColor: opts.foamColor ?? 0xf0f9ff,
      segmentSize: opts.segmentSize ?? 0.4,
      registerZone: opts.registerZone ?? true
    });
  };
  const Cyl = (p, m, lx, ly, lz, rTop, rBot, h, segs = 12, rotY = 0) => {
    const [rx, rz] = mapXZ(lx, lz);
    const geo = sharedGeo(`cyl_${rTop}_${rBot}_${h}_${segs}`, () => new THREE.CylinderGeometry(rTop, rBot, h, segs));
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(rx, ly, rz);
    mesh.rotation.y = rotY + rotSteps * (Math.PI / 2);
    p.add(mesh);
    return mesh;
  };
  const CanopyBlob = (p, m, lx, ly, lz, rxScale, ryScale, rzScale) => {
    const [rx, rz] = mapXZ(lx, lz);
    const [sx, sz] = mapAD(rxScale, rzScale);
    const geo = sharedGeo('foliage_icosa_1', () => new THREE.IcosahedronGeometry(1, 1));
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(rx, ly, rz);
    mesh.scale.set(sx, ryScale, sz);
    p.add(mesh);
    return mesh;
  };
  const HipRoof = (p, m, lx, ly, lz, w, h, d) => {
    const [rx, rz] = mapXZ(lx, lz);
    const [rw, rd] = mapAD(w, d);
    const geo = sharedGeo(`hip_${rw}_${h}_${rd}`, () => {
      const cg = new THREE.ConeGeometry(1, h, 4);
      cg.rotateY(Math.PI / 4);
      cg.scale(rw * 0.7071, 1, rd * 0.7071);
      return cg;
    });
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(rx, ly + h / 2, rz);
    p.add(mesh);
    return mesh;
  };
  // Volumetric foliage trees using foliage.js barkMaterial / leafMaterial / foliageDarkMaterial
  const Tree = (p, lx, lz, scale = 1, cypress = false) => {
    if (cypress) {
      Cyl(p, barkMat, lx, 0.75 * scale, lz, 0.14 * scale, 0.22 * scale, 1.5 * scale, 7);
      Cyl(p, hedgeMat, lx, 3.4 * scale, lz, 0.14 * scale, 0.82 * scale, 4.5 * scale, 10);
      Cyl(p, leafMat, lx, 3.6 * scale, lz, 0.1 * scale, 0.68 * scale, 3.8 * scale, 10);
    } else {
      Cyl(p, barkMat, lx, 1.35 * scale, lz, 0.22 * scale, 0.36 * scale, 2.7 * scale, 8);
      CanopyBlob(p, hedgeMat, lx, 3.25 * scale, lz, 2.25 * scale, 1.35 * scale, 2.25 * scale);
      CanopyBlob(p, leafMat, lx, 4.15 * scale, lz, 1.85 * scale, 1.35 * scale, 1.85 * scale);
    }
  };

  // --- MANSION DIMENSIONS (36m wide x 24m main body + forward U-wings) -----
  const MW = 36, MD = 24, MH = 7.8, F2 = 4.0, T = 0.45;

  // Marble Plinth Foundation
  B(g, K.stone, 0, 0.12, 0, MW + 1.6, 0.24, MD + 1.6);

  // Front Facade (lz = +12) with 4.0m Grand Double Entrance
  const frontWingW = (MW - 4.0) / 2; // 16.0m each side
  for (const sd of [-1, 1]) {
    const wx = sd * (2.0 + frontWingW / 2);
    BS(g, K.wall, wx, MH / 2, MD / 2, frontWingW, MH, T, true);
    // Stone corner quoins & belt course trim
    B(g, K.trim, sd * (MW / 2 + 0.05), MH / 2, MD / 2 + 0.06, 0.7, MH, 0.35);
    B(g, K.trim, wx, F2, MD / 2 + 0.22, frontWingW, 0.26, 0.22);
    // Tall framed French windows (Ground + Upper)
    for (const winX of [sd * 6.0, sd * 10.2, sd * 14.4]) {
      for (const wy of [2.05, 5.85]) {
        B(g, K.trim, winX, wy, MD / 2 + 0.22, 2.4, 2.55, 0.12);
        B(g, K.glass, winX, wy, MD / 2 + 0.26, 2.05, 2.2, 0.06);
        B(g, K.windowLit, winX, wy, MD / 2 + 0.20, 1.9, 2.05, 0.04);
        B(g, K.trim, winX, wy - 1.25, MD / 2 + 0.3, 2.6, 0.16, 0.24);
      }
    }
  }
  // Entrance Header (y = 3.8 to 7.8) + Arched Window + Gold Architrave
  BS(g, K.wall, 0, 5.8, MD / 2, 4.0, 4.0, T, true);
  B(g, K.trim, 0, 5.85, MD / 2 + 0.22, 2.8, 2.6, 0.12);
  B(g, K.windowLit, 0, 5.85, MD / 2 + 0.26, 2.4, 2.25, 0.06);
  B(g, K.gold, 0, 3.85, MD / 2 + 0.26, 4.3, 0.2, 0.22);
  // Open Mahogany Double Entrance Doors swung inward
  B(g, K.woodDark, -1.85, 1.85, MD / 2 - 0.95, 0.14, 3.6, 1.7);
  B(g, K.woodDark, 1.85, 1.85, MD / 2 - 0.95, 0.14, 3.6, 1.7);

  // Rear Facade (lz = -12) with 3.8m Pool Terrace Doorway
  const rearWingW = (MW - 3.8) / 2;
  for (const sd of [-1, 1]) {
    const wx = sd * (1.9 + rearWingW / 2);
    BS(g, K.wall, wx, MH / 2, -MD / 2, rearWingW, MH, T, true);
    B(g, K.trim, wx, F2, -MD / 2 - 0.22, rearWingW, 0.26, 0.22);
    for (const winX of [sd * 6.5, sd * 11.5, sd * 15.2]) {
      B(g, K.windowLit, winX, 2.05, -MD / 2 - 0.24, 2.6, 2.3, 0.06);
      B(g, K.windowLit, winX, 5.85, -MD / 2 - 0.24, 2.6, 2.2, 0.06);
    }
  }
  BS(g, K.wall, 0, 5.7, -MD / 2, 3.8, 4.2, T, true);

  // Side Walls (lx = ±18)
  for (const sd of [-1, 1]) {
    BS(g, K.wall, sd * MW / 2, MH / 2, 0, T, MH, MD, true);
    B(g, K.trim, sd * (MW / 2 + 0.22), F2, 0, 0.22, 0.26, MD);
    for (const wz of [-7, -2.3, 2.3, 7]) {
      B(g, K.windowLit, sd * (MW / 2 + 0.24), 2.05, wz, 0.06, 2.2, 2.2);
      B(g, K.windowLit, sd * (MW / 2 + 0.24), 5.85, wz, 0.06, 2.1, 2.2);
    }
  }

  // Forward Projecting Side Pavilions / Portico Wings (create a grand U-court)
  for (const sd of [-1, 1]) {
    const px = sd * 14.2, pz = MD / 2 + 3.2;
    BS(g, K.wall, px, 2.2, pz, 7.6, 4.4, 6.4, true);
    B(g, K.trim, px, 4.45, pz, 8.1, 0.28, 6.9);
    HipRoof(g, K.terracottaRoof, px, 4.58, pz, 8.4, 2.1, 7.2);
    B(g, K.windowLit, px, 2.15, pz + 3.24, 3.2, 2.2, 0.06);
    B(g, K.trim, px, 2.15, pz + 3.22, 3.5, 2.5, 0.1);
  }

  // Grand Double-Height Columned Portico & Upper Balcony (center front)
  B(g, K.marble, 0, 0.16, MD / 2 + 2.5, 11.2, 0.32, 5.0);
  B(g, K.trim, 0, 4.15, MD / 2 + 2.5, 11.4, 0.36, 5.2);
  // Balcony balustrade on 2nd floor
  B(g, K.trim, 0, 4.82, MD / 2 + 4.95, 11.2, 0.95, 0.18);
  B(g, K.trim, -5.5, 4.82, MD / 2 + 2.5, 0.18, 0.95, 5.0);
  B(g, K.trim, 5.5, 4.82, MD / 2 + 2.5, 0.18, 0.95, 5.0);
  // Portico Roof Canopy & 4 Classical Fluted Columns
  B(g, K.trim, 0, 7.65, MD / 2 + 2.5, 11.6, 0.42, 5.4);
  HipRoof(g, K.terracottaRoof, 0, 7.85, MD / 2 + 2.5, 11.8, 2.0, 5.6);
  for (const colX of [-4.6, -2.1, 2.1, 4.6]) {
    Cyl(g, K.marble, colX, 3.9, MD / 2 + 4.4, 0.32, 0.38, 7.4, 14);
    B(g, K.gold, colX, 7.45, MD / 2 + 4.4, 0.85, 0.25, 0.85);
    B(g, K.marble, colX, 0.42, MD / 2 + 4.4, 0.9, 0.3, 0.9);
    S(colX, 3.9, MD / 2 + 4.4, 0.75, 7.4, 0.75);
  }
  B(g, K.lamp, 0, 3.92, MD / 2 + 2.5, 2.6, 0.1, 1.6);

  // Main Sloped Terracotta Hip Roof, Skylight Atrium & Twin Chimneys
  B(g, K.trim, 0, MH + 0.18, 0, MW + 1.4, 0.38, MD + 1.4);
  HipRoof(g, K.terracottaRoof, 0, MH + 0.36, 0, MW + 1.8, 3.4, MD + 1.8);
  // Central Glass Skylight Lantern atop roof
  B(g, K.gold, 0, MH + 2.8, 4.0, 6.4, 0.45, 5.4);
  B(g, K.glass, 0, MH + 3.06, 4.0, 6.0, 0.12, 5.0);
  // Twin Stone Chimneys on West & East Roof Ridges
  for (const chX of [-15.8, 15.8]) {
    B(g, K.stone, chX, MH + 2.4, 0, 1.5, 3.8, 1.8);
    B(g, K.trim, chX, MH + 4.35, 0, 1.8, 0.25, 2.1);
  }

  // ===========================================================================
  // ESTATE COMPOUND GROUNDS (Motor Court, Fountain, Tennis Court, Pool, Trees)
  // ===========================================================================
  // 1. Grand Circular Motor Court & Entrance Boulevard (lz = +12 to +38)
  B(g, K.paver, 0, 0.05, MD / 2 + 11.5, 20.0, 0.1, 17.0);
  B(g, K.drive, 0, 0.05, MD / 2 + 25.0, 8.0, 0.1, 16.0);

  // Centerpiece Three-Tier Marble Fountain in Motor Court (water.js shader)
  const fz = MD / 2 + 12.5;
  // Recessed basin floor + 4 perimeter marble coping walls
  B(g, K.basinTile, 0, 0.1, fz, 5.8, 0.14, 5.8);
  BS(g, K.marble, 0, 0.39, fz + 2.69, 5.8, 0.78, 0.42);
  BS(g, K.marble, 0, 0.39, fz - 2.69, 5.8, 0.78, 0.42);
  BS(g, K.marble, -2.69, 0.39, fz, 0.42, 0.78, 4.96);
  BS(g, K.marble, 2.69, 0.39, fz, 0.42, 0.78, 4.96);
  // Lower fountain basin water (renders via water.js shader with ripples & wake)
  Water('aura_fountain_lower', 0, 0.68, fz, 5.04, 5.04, {
    depth: 0.72,
    waveScale: 0.11,
    shallowColor: 0x38bdf8,
    deepColor: 0x0369a1,
    segmentSize: 0.35,
    registerZone: true
  });
  // Central pedestal + recessed upper tier basin
  Cyl(g, K.marble, 0, 1.05, fz, 0.48, 0.68, 1.75, 14);
  B(g, K.basinTile, 0, 1.76, fz, 2.7, 0.1, 2.7);
  B(g, K.marble, 0, 1.89, fz + 1.23, 2.7, 0.34, 0.24);
  B(g, K.marble, 0, 1.89, fz - 1.23, 2.7, 0.34, 0.24);
  B(g, K.marble, -1.23, 1.89, fz, 0.24, 0.34, 2.22);
  B(g, K.marble, 1.23, 1.89, fz, 0.24, 0.34, 2.22);
  // Upper fountain bowl water (renders via water.js shader)
  Water('aura_fountain_upper', 0, 1.98, fz, 2.28, 2.28, {
    depth: 0.62,
    waveScale: 0.06,
    shallowColor: 0x67e8f9,
    deepColor: 0x0284c7,
    segmentSize: 0.32,
    registerZone: false
  });
  Cyl(g, K.gold, 0, 2.45, fz, 0.18, 0.3, 0.95, 12);

  // 2. Rear Luxury Resort Pool & Sun Deck (lz = -12 to -23, water.js shader)
  const pz = -MD / 2 - 5.2;
  B(g, K.trim, 0, 0.12, pz, 32, 0.24, 10.4);
  B(g, K.basinTile, 0, 0.16, pz, 17.6, 0.12, 6.4);
  // Raised marble pool coping walls framing the 16.6m x 5.6m water basin
  B(g, K.marble, 0, 0.26, pz + 3.1, 18.0, 0.32, 0.6);
  B(g, K.marble, 0, 0.26, pz - 3.1, 18.0, 0.32, 0.6);
  B(g, K.marble, -8.65, 0.26, pz, 0.7, 0.32, 5.6);
  B(g, K.marble, 8.65, 0.26, pz, 0.7, 0.32, 5.6);
  Water('aura_mansion_pool', 0, 0.34, pz, 16.65, 5.65, {
    depth: 1.15,
    waveScale: 0.14,
    shallowColor: 0x22d3ee,
    deepColor: 0x0369a1,
    segmentSize: 0.65,
    registerZone: true
  });
  for (const lx of [-12.5, -10.5, 10.5, 12.5]) {
    B(g, K.white, lx, 0.38, -MD / 2 - 4.4, 0.9, 0.22, 2.1);
    B(g, K.white, lx, 0.62, -MD / 2 - 3.5, 0.9, 0.45, 0.55);
  }

  // 3. West Grounds: Private Championship Tennis Court (lx = -27, lz = +4)
  const tcx = -27.5, tcz = 4.0;
  B(g, K.courtGreen, tcx, 0.05, tcz, 13.0, 0.1, 24.0);
  B(g, K.courtBlue, tcx, 0.06, tcz, 10.4, 0.1, 20.6);
  // Court boundary lines & Net
  B(g, K.white, tcx, 0.115, tcz + 10.3, 10.4, 0.02, 0.12);
  B(g, K.white, tcx, 0.115, tcz - 10.3, 10.4, 0.02, 0.12);
  B(g, K.white, tcx - 5.2, 0.115, tcz, 0.12, 0.02, 20.6);
  B(g, K.white, tcx + 5.2, 0.115, tcz, 0.12, 0.02, 20.6);
  B(g, K.white, tcx, 0.115, tcz, 0.1, 0.02, 12.8);
  BS(g, K.white, tcx, 0.52, tcz, 11.2, 0.9, 0.08);
  // Hedges framing Tennis Court (rendered with foliage.js)
  BS(g, hedgeMat, tcx - 7.2, 0.65, tcz, 0.8, 1.3, 25.0);
  BS(g, hedgeMat, tcx, 0.65, tcz + 12.8, 15.2, 1.3, 0.8);
  BS(g, hedgeMat, tcx, 0.65, tcz - 12.8, 15.2, 1.3, 0.8);

  // 4. East Grounds: Sculpture Garden, Hedge Parterre & Gazebo Lounge (lx = +27.5, lz = +4)
  const egx = 27.5, egz = 4.0;
  B(g, K.paver, egx, 0.05, egz, 13.0, 0.1, 22.0);
  for (const [hxOff, hzOff] of [[-3.5, -5.5], [3.5, -5.5], [-3.5, 5.5], [3.5, 5.5]]) {
    B(g, hedgeMat, egx + hxOff, 0.45, egz + hzOff, 4.2, 0.9, 6.2);
    CanopyBlob(g, leafMat, egx + hxOff, 1.15, egz + hzOff, 0.85, 0.65, 0.85);
  }
  // Garden Pavilion Pergola
  B(g, K.marble, egx, 0.12, egz, 5.4, 0.24, 5.4);
  B(g, K.woodDark, egx, 3.2, egz, 5.8, 0.22, 5.8);
  for (const px of [-2.3, 2.3]) for (const pz of [-2.3, 2.3]) {
    Cyl(g, K.marble, egx + px, 1.65, egz + pz, 0.2, 0.24, 3.1, 10);
  }
  B(g, K.sofa, egx, 0.42, egz - 1.2, 2.8, 0.75, 0.95);
  B(g, K.gold, egx, 0.95, egz, 0.6, 1.2, 0.6);

  // 5. Avenue of Cypress & Shade Trees framing the Mansion & Driveway
  for (const tz of [18, 24, 30, 36]) {
    Tree(g, -6.2, tz, 1.15, true);
    Tree(g, 6.2, tz, 1.15, true);
  }
  for (const [tx, tz, sc] of [
    [-21, 19, 1.3], [21, 19, 1.3],
    [-22, -14, 1.35], [22, -14, 1.35],
    [-33, -12, 1.2], [33, -12, 1.2],
    [-33, 20, 1.25], [33, 20, 1.25]
  ]) {
    Tree(g, tx, tz, sc, false);
  }

  // ===========================================================================
  // INTERIOR: GROUND FLOOR (y = 0 to 4.0)
  // ===========================================================================
  B(inn, K.marble, 0, 0.03, 0, MW - 0.5, 0.06, MD - 0.5);
  B(inn, K.marbleDark, -11.8, 0.04, 0, 11.8, 0.05, MD - 0.8);
  B(inn, K.marbleDark, 11.8, 0.04, 0, 11.8, 0.05, MD - 0.8);
  B(inn, K.crimson, 0, 0.07, 8.5, 3.0, 0.03, 6.4);
  B(inn, K.gold, 0, 0.075, 8.5, 3.2, 0.02, 6.6);

  // Wing divider walls at lx = ±5.8 with wide 3.6m archways at lz = +6.7
  for (const sd of [-1, 1]) {
    BS(inn, K.wall, sd * 5.8, 2.0, 10.2, 0.35, 4.0, 3.4);
    BS(inn, K.wall, sd * 5.8, 2.0, -3.5, 0.35, 4.0, 17.0);
    B(inn, K.wall, sd * 5.8, 3.45, 6.7, 0.35, 1.1, 3.6);
    B(inn, K.gold, sd * 5.8, 2.92, 6.7, 0.42, 0.12, 3.6);
  }
  // Cross-partition walls at lz = 0 in West & East wings (3.4m doorways at x = ±11.8)
  for (const sd of [-1, 1]) {
    BS(inn, K.wall, sd * 7.95, 2.0, 0, 4.3, 4.0, 0.35);
    BS(inn, K.wall, sd * 15.65, 2.0, 0, 4.5, 4.0, 0.35);
    B(inn, K.wall, sd * 11.8, 3.45, 0, 3.4, 1.1, 0.35);
  }

  // Grand Atrium Staircase (lz = 1.8 to 6.8, rising from y=0 to y=4.0)
  const steps = 14;
  for (let i = 0; i < steps; i++) {
    const t = (i + 1) / steps;
    const sh = t * F2;
    const sz = 6.6 - i * 0.36;
    B(inn, i % 2 ? K.marble : K.trim, 0, sh / 2, sz, 3.4, sh, 0.38);
    S(0, sh / 2, sz, 3.4, sh, 0.38);
  }
  for (const sd of [-1, 1]) {
    BS(inn, K.brass, sd * 1.75, 2.5, 4.2, 0.12, 1.0, 5.2);
  }
  // Multi-Tier Crystal & Gold Chandelier
  B(inn, K.gold, 0, 6.9, 7.0, 0.18, 1.8, 0.18);
  B(inn, K.gold, 0, 6.0, 7.0, 2.6, 0.16, 2.6);
  B(inn, K.lamp, 0, 5.88, 7.0, 2.3, 0.14, 2.3);
  B(inn, K.lamp, 0, 5.42, 7.0, 1.3, 0.14, 1.3);

  // 1. WEST-FRONT WING: Formal Living Salon & Baby Grand Piano
  BS(inn, K.stone, -17.3, 1.3, 6.0, 0.8, 2.6, 2.8);
  B(inn, K.ember, -16.95, 0.65, 6.0, 0.25, 0.8, 1.4);
  B(inn, K.gold, -17.15, 3.1, 6.0, 0.12, 1.1, 1.8);
  BS(inn, K.sofa, -13.4, 0.42, 6.0, 1.1, 0.84, 4.2);
  BS(inn, K.sofa, -11.8, 0.42, 3.6, 2.4, 0.84, 1.1);
  BS(inn, K.marble, -11.4, 0.28, 6.0, 1.3, 0.56, 2.4);
  B(inn, K.gold, -11.4, 0.58, 6.0, 0.5, 0.08, 0.8);
  // Baby Grand Piano
  BS(inn, K.black, -9.0, 0.68, 9.5, 1.8, 0.34, 2.2);
  for (const [px, pz] of [[-9.7, 10.3], [-8.3, 10.3], [-9.0, 8.6]]) {
    B(inn, K.black, px, 0.34, pz, 0.14, 0.68, 0.14);
  }
  B(inn, K.white, -9.0, 0.66, 10.55, 1.4, 0.08, 0.25);
  B(inn, K.black, -9.0, 0.38, 11.1, 0.9, 0.45, 0.42);
  BS(inn, K.woodDark, -17.3, 1.5, 1.6, 0.55, 3.0, 2.0);
  BS(inn, K.woodDark, -17.3, 1.5, 10.4, 0.55, 3.0, 2.0);
  B(inn, K.lamp, -11.8, 3.88, 6.0, 2.6, 0.1, 2.6);

  // 2. WEST-REAR WING: Formal Dining Room & Gourmet Kitchen
  BS(inn, K.woodDark, -11.8, 0.42, -3.4, 4.6, 0.14, 1.5);
  for (const lx of [-13.7, -9.9]) for (const lz of [-4.0, -2.8]) {
    B(inn, K.woodDark, lx, 0.21, lz, 0.16, 0.42, 0.16);
  }
  B(inn, K.gold, -11.8, 0.56, -3.4, 1.4, 0.16, 0.35);
  for (let cxOff = -13.3; cxOff <= -10.3; cxOff += 1.0) {
    B(inn, K.velvet, cxOff, 0.35, -4.45, 0.5, 0.7, 0.5);
    B(inn, K.velvet, cxOff, 0.35, -2.35, 0.5, 0.7, 0.5);
  }
  BS(inn, K.marble, -11.8, 0.48, -7.8, 4.0, 0.96, 1.2);
  BS(inn, K.marble, -12.0, 0.48, -11.2, 10.2, 0.96, 1.0);
  BS(inn, K.chrome, -17.0, 1.25, -9.2, 1.0, 2.5, 1.8);
  B(inn, K.chrome, -12.0, 2.6, -11.2, 2.4, 0.5, 0.9);
  B(inn, K.lamp, -11.8, 3.88, -6.0, 3.0, 0.1, 3.0);

  // 3. EAST-FRONT WING: Billiards Lounge, Wet Bar & Home Cinema
  BS(inn, K.woodDark, 9.8, 0.45, 8.2, 1.7, 0.9, 3.0);
  B(inn, K.emerald, 9.8, 0.92, 8.2, 1.45, 0.06, 2.75);
  B(inn, K.lamp, 9.8, 2.7, 8.2, 0.6, 0.18, 2.2);
  BS(inn, K.woodDark, 15.4, 0.55, 9.2, 1.1, 1.1, 4.2);
  B(inn, K.marble, 15.3, 1.12, 9.2, 1.3, 0.1, 4.4);
  BS(inn, K.woodDark, 17.2, 1.4, 9.2, 0.45, 2.8, 4.2);
  for (const bz of [7.8, 9.2, 10.6]) {
    B(inn, K.velvet, 14.3, 0.42, bz, 0.48, 0.84, 0.48);
  }
  B(inn, K.screen, 11.8, 1.85, 0.35, 5.4, 2.5, 0.14);
  B(inn, K.black, 11.8, 0.52, 0.45, 5.0, 0.25, 0.35);
  BS(inn, K.sofa, 11.8, 0.45, 3.2, 4.6, 0.9, 1.1);
  BS(inn, K.sofa, 11.8, 0.55, 5.0, 4.6, 1.1, 1.1);

  // 4. EAST-REAR WING: Indoor Heated Spa & Private Gym (water.js shader)
  B(inn, K.basinTile, 13.2, 0.08, -8.2, 5.2, 0.08, 4.2);
  BS(inn, K.marble, 13.2, 0.32, -6.12, 5.6, 0.64, 0.45);
  BS(inn, K.marble, 13.2, 0.32, -10.28, 5.6, 0.64, 0.45);
  BS(inn, K.marble, 10.62, 0.32, -8.2, 0.45, 0.64, 3.7);
  BS(inn, K.marble, 15.78, 0.32, -8.2, 0.45, 0.64, 3.7);
  Water('aura_mansion_spa', 13.2, 0.56, -8.2, 4.75, 3.75, {
    depth: 0.72,
    waveScale: 0.08,
    shallowColor: 0x38bdf8,
    deepColor: 0x0284c7,
    segmentSize: 0.35,
    registerZone: true
  });
  B(inn, K.lamp, 13.2, 3.88, -8.2, 2.8, 0.1, 2.8);
  BS(inn, K.black, 8.6, 0.3, -4.5, 0.8, 0.6, 1.8);
  B(inn, K.chrome, 8.6, 0.95, -5.0, 1.8, 0.08, 0.08);
  BS(inn, K.black, 8.6, 0.45, -8.5, 1.0, 0.9, 2.1);
  B(inn, K.mirror, 6.3, 1.7, -6.5, 0.08, 2.6, 5.5);

  // Central Rear Hallway leading to Pool Terrace (foliage.js indoor planter)
  BS(inn, K.marble, -4.0, 0.45, -5.5, 0.9, 0.9, 0.9);
  B(inn, K.gold, -4.0, 1.25, -5.5, 0.45, 0.7, 0.45);
  BS(inn, K.marble, 4.0, 0.45, -5.5, 0.9, 0.9, 0.9);
  CanopyBlob(inn, leafMat, 4.0, 1.38, -5.5, 0.55, 0.55, 0.55);
  B(inn, K.lamp, 0, 3.88, -5.5, 2.4, 0.1, 4.0);

  // ===========================================================================
  // INTERIOR: SECOND FLOOR MEZZANINE, MASTER SUITE & VAULT STUDY (y = 4.0)
  // ===========================================================================
  BS(inn, K.wood, -11.9, F2 - 0.1, 0, 11.7, 0.2, MD - 0.5);
  BS(inn, K.wood, 11.9, F2 - 0.1, 0, 11.7, 0.2, MD - 0.5);
  BS(inn, K.wood, 0, F2 - 0.1, -4.75, 12.1, 0.2, 14.1);

  // Atrium Balcony Brass Railings
  BS(inn, K.brass, -3.75, F2 + 0.52, 2.35, 4.1, 1.04, 0.16);
  BS(inn, K.brass, 3.75, F2 + 0.52, 2.35, 4.1, 1.04, 0.16);
  BS(inn, K.brass, -5.7, F2 + 0.52, 7.0, 0.16, 1.04, 9.4);
  BS(inn, K.brass, 5.7, F2 + 0.52, 7.0, 0.16, 1.04, 9.4);

  // Upper Floor Partition Walls (y = 4.0 to 7.8)
  BS(inn, K.wall, -5.8, F2 + 1.9, -6.5, 0.35, 3.8, 11.0);
  BS(inn, K.wall, -7.2, F2 + 1.9, -1.0, 3.2, 3.8, 0.35);
  BS(inn, K.wall, -15.1, F2 + 1.9, -1.0, 5.6, 3.8, 0.35);
  B(inn, K.wall, -10.5, F2 + 3.25, -1.0, 3.4, 1.1, 0.35);

  BS(inn, K.wall, 5.8, F2 + 1.9, -6.5, 0.35, 3.8, 11.0);
  BS(inn, K.wall, 7.2, F2 + 1.9, -1.0, 3.2, 3.8, 0.35);
  BS(inn, K.wall, 15.1, F2 + 1.9, -1.0, 5.6, 3.8, 0.35);
  B(inn, K.wall, 10.5, F2 + 3.25, -1.0, 3.4, 1.1, 0.35);

  // Vault Alcove Divider
  BS(inn, K.metal, 13.4, F2 + 1.9, -10.6, 0.4, 3.8, 2.8);
  B(inn, K.gold, 13.4, F2 + 3.0, -8.2, 0.45, 0.25, 2.2);

  // Upper Mezzanine Gallery Lounge
  BS(inn, K.sofa, 0, F2 + 0.42, -3.5, 4.4, 0.84, 1.1);
  BS(inn, K.marble, 0, F2 + 0.28, -5.2, 2.2, 0.56, 1.1);
  B(inn, K.lamp, 0, MH - 0.15, -4.5, 2.8, 0.1, 2.8);

  // Master Bedroom Suite
  BS(inn, K.woodDark, -13.2, F2 + 0.35, -8.4, 3.2, 0.7, 3.6);
  B(inn, K.white, -13.2, F2 + 0.76, -8.4, 2.95, 0.22, 3.35);
  B(inn, K.crimson, -13.2, F2 + 0.88, -7.7, 2.98, 0.08, 1.9);
  B(inn, K.white, -14.0, F2 + 0.94, -9.7, 0.9, 0.16, 0.55);
  B(inn, K.white, -12.4, F2 + 0.94, -9.7, 0.9, 0.16, 0.55);
  for (const nx of [-15.4, -11.0]) {
    BS(inn, K.woodDark, nx, F2 + 0.35, -9.6, 0.7, 0.7, 0.7);
    B(inn, K.lamp, nx, F2 + 0.92, -9.6, 0.32, 0.42, 0.32);
  }
  // En-suite Marble Soaking Tub (water.js shader)
  B(inn, K.basinTile, -8.2, F2 + 0.06, -9.8, 2.3, 0.08, 1.2);
  BS(inn, K.marble, -8.2, F2 + 0.4, -9.12, 2.6, 0.8, 0.24);
  BS(inn, K.marble, -8.2, F2 + 0.4, -10.48, 2.6, 0.8, 0.24);
  BS(inn, K.marble, -9.38, F2 + 0.4, -9.8, 0.24, 0.8, 1.12);
  BS(inn, K.marble, -7.02, F2 + 0.4, -9.8, 0.24, 0.8, 1.12);
  Water('aura_mansion_tub', -8.2, F2 + 0.68, -9.8, 2.15, 1.15, {
    depth: 0.62,
    waveScale: 0.05,
    shallowColor: 0x67e8f9,
    deepColor: 0x0284c7,
    segmentSize: 0.3,
    registerZone: false
  });
  B(inn, K.lamp, -11.8, MH - 0.15, -6.5, 2.6, 0.1, 2.6);

  // Executive Study & Walk-In Vault
  BS(inn, K.woodDark, 9.2, F2 + 0.42, -5.2, 2.8, 0.84, 1.3);
  B(inn, K.black, 9.2, F2 + 0.55, -6.4, 0.85, 1.1, 0.85);
  B(inn, K.screen, 8.8, F2 + 1.1, -5.0, 0.9, 0.52, 0.08);
  B(inn, K.screen, 9.8, F2 + 1.1, -5.0, 0.9, 0.52, 0.08);
  BS(inn, K.woodDark, 6.4, F2 + 1.6, -6.5, 0.55, 3.2, 6.0);
  BS(inn, K.gold, 16.0, F2 + 0.35, -7.2, 1.2, 0.7, 1.6);

  const safeLx = 16.0, safeLy = F2 + 0.55, safeLz = -10.4;
  const safe = B(inn, K.gold, safeLx, safeLy, safeLz, 1.1, 1.1, 0.9);
  S(safeLx, safeLy, safeLz, 1.1, 1.1, 0.9);
  B(inn, K.redGlow, 16.0, F2 + 1.2, -10.4, 0.4, 0.12, 0.12);
  B(inn, K.lamp, 11.0, MH - 0.15, -6.5, 2.8, 0.1, 2.8);

  (aura.culls || []).push({ g: inn, x: cx, z: cz, r: row.cullR ?? 90 });

  const [zoneHalfW, zoneHalfD] = mapAD(MW / 2 - 0.6, MD / 2 - 0.6);
  enterableZones.push({
    minX: cx - zoneHalfW, maxX: cx + zoneHalfW,
    minZ: cz - zoneHalfD, maxZ: cz + zoneHalfD,
    name: 'AURA GRAND MANSION'
  });

  const [doorRx, doorRz] = mapXZ(0, MD / 2);
  const [safeRx, safeRz] = mapXZ(safeLx, safeLz);
  const sx = cx + safeRx, sz = cz + safeRz;
  return {
    object: g, boxes, interior: inn,
    anchors: { door: [cx + doorRx, Y, cz + doorRz], safe: [sx, Y + safeLy, sz] },
    safe: { mesh: safe, x: sx, y: Y + safeLy, z: sz, taken: false }
  };
}

// =============================================================================
// HOSPITAL — auto-sited on the first clear lot in the scan window
// =============================================================================
export function buildHospital(row) {
  let W = row.w ?? 42, D = row.d ?? 30;
  const HH = row.h ?? 8.2, T = 0.5;
  const HY = row.baseY ?? 0.18;

  let hx = 0, hz = 0, found = false;
  if (Array.isArray(row.at)) {
    hx = row.at[0]; hz = row.at[1]; found = true;
  } else {
    const sc = row.scan || { xs: [-170, 110], zs: [-140, 160], step: 10, pad: 4 };
    const step = sc.step ?? 10, pad = sc.pad ?? 4;
    for (const [cw, cd] of [[W, D], [36, 26]]) {
      for (let x = sc.xs[0]; x <= sc.xs[1] && !found; x += step) {
        for (let z = sc.zs[0]; z <= sc.zs[1]; z += step) {
          if (footprintClear(x, z, cw, cd, pad)) {
            hx = x; hz = z; W = cw; D = cd; found = true; break;
          }
        }
      }
      if (found) break;
    }
  }
  if (!found) { console.warn('[estates] no hospital lot found'); return null; }

  const leafMat = leafMaterial();
  const sx = W / 42, sz = D / 30;
  const g = new THREE.Group();
  g.position.set(hx, HY, hz);
  g.userData.studioName = 'AURA GENERAL HOSPITAL';
  worldRoot.add(g);

  const inn = new THREE.Group();
  inn.userData.studioName = 'Hospital interior';
  inn.visible = false;
  g.add(inn);

  const boxes = [];
  const B = (p, m, lx, ly, lz, a, b, d, cast = false) =>
    makeBox(p, a, b, d, lx, ly, lz, m, { cast });
  const S = (lx, ly, lz, a, b, d) => boxes.push(addSolidBox(
    hx + lx - a / 2, hx + lx + a / 2,
    HY + ly - b / 2, HY + ly + b / 2,
    hz + lz - d / 2, hz + lz + d / 2, 'solid', false
  ));
  const BS = (p, m, lx, ly, lz, a, b, d, cast = false) => {
    B(p, m, lx, ly, lz, a, b, d, cast);
    S(lx, ly, lz, a, b, d);
  };

  // --- EXTERIOR ARCHITECTURE, AMBULANCE BAY & ROOFTOP HELIPAD --------------
  BS(g, K.white, 0, HH / 2, -D / 2, W, HH, T, true);
  for (const sd of [-1, 1]) {
    BS(g, K.white, sd * W / 2, HH / 2, 0, T, HH, D, true);
    B(g, K.glass, sd * (W / 2 + 0.24), 2.3, 0, 0.06, 1.8, D * 0.72);
    B(g, K.glass, sd * (W / 2 + 0.24), 5.8, 0, 0.06, 1.8, D * 0.72);
    for (const pz of [-D * 0.3, 0, D * 0.3]) {
      B(g, K.trim, sd * (W / 2 + 0.15), HH / 2, pz, 0.35, HH, 0.9);
    }
  }

  const doorW = 4.2;
  const sideFrontW = (W - doorW) / 2;
  for (const sd of [-1, 1]) {
    const fx = sd * (doorW / 2 + sideFrontW / 2);
    BS(g, K.white, fx, HH / 2, D / 2, sideFrontW, HH, T, true);
    B(g, K.glass, fx, 2.3, D / 2 + 0.24, sideFrontW * 0.65, 1.8, 0.06);
    B(g, K.glass, fx, 5.8, D / 2 + 0.24, sideFrontW * 0.65, 1.8, 0.06);
  }
  BS(g, K.white, 0, (HH + 3.5) / 2, D / 2, doorW, HH - 3.5, T, true);
  B(g, K.glass, 0, 4.4, D / 2 + 0.26, doorW - 0.4, 1.2, 0.06);
  B(g, K.trim, 0, 3.55, D / 2 + 0.28, doorW + 0.5, 0.2, 0.2);

  B(g, K.roof, 0, HH + 0.25, 0, W + 1.2, 0.5, D + 1.2);
  B(g, K.trim, 0, HH + 0.65, 0, W + 1.4, 0.4, D + 1.4);
  B(g, K.trim, -W * 0.28, HH + 1.4, -D * 0.25, 8 * sx, 1.8, 6 * sz);

  const heliX = W * 0.22;
  B(g, K.drive, heliX, HH + 0.54, 0, 11 * sx, 0.08, 11 * sz);
  B(g, K.gold, heliX, HH + 0.59, 0, 9.5 * sx, 0.04, 9.5 * sz);
  B(g, K.drive, heliX, HH + 0.61, 0, 8.6 * sx, 0.04, 8.6 * sz);
  B(g, K.white, heliX - 1.3 * sx, HH + 0.64, 0, 0.65 * sx, 0.04, 4.4 * sz);
  B(g, K.white, heliX + 1.3 * sx, HH + 0.64, 0, 0.65 * sx, 0.04, 4.4 * sz);
  B(g, K.white, heliX, HH + 0.64, 0, 3.2 * sx, 0.04, 0.65 * sz);

  B(g, K.white, 0, 4.9, D / 2 + 3.2, 12 * sx, 0.45, 6.4);
  B(g, K.redGlow, 0, 4.9, D / 2 + 6.42, 12 * sx, 0.22, 0.08);
  for (const px of [-5.2 * sx, 5.2 * sx]) {
    BS(g, K.trim, px, 2.45, D / 2 + 5.8, 0.65, 4.9, 0.65, true);
  }
  for (const cSignX of [-13.5 * sx, 13.5 * sx]) {
    B(g, K.redGlow, cSignX, 5.2, D / 2 + 0.3, 1.1, 4.2, 0.15);
    B(g, K.redGlow, cSignX, 5.2, D / 2 + 0.3, 4.2, 1.1, 0.15);
  }
  neon(g, 'AURA GENERAL HOSPITAL', 0, 7.1, D / 2 + 0.32, '#ffffff', '#dc2626', 14, 1.5);
  neon(g, 'EMERGENCY ENTRANCE', 0, 5.45, D / 2 + 6.45, '#dc2626', '#ffffff', 7.5, 0.75);

  // --- INTERIOR FLOOR PLAN -------------------------------------------------
  B(inn, K.terrazzo, 0, 0.03, 0, W - 0.6, 0.06, D - 0.6);
  B(inn, K.blue, -8 * sx, 0.065, 4 * sz, 0.5, 0.02, 14 * sz);
  B(inn, K.emerald, 12 * sx, 0.065, 6 * sz, 0.5, 0.02, 10 * sz);
  B(inn, K.red, 0, 0.065, -2 * sz, 22 * sx, 0.02, 0.5);

  for (let lx = -16 * sx; lx <= 16 * sx; lx += 8 * sx) {
    for (let lz = -11 * sz; lz <= 11 * sz; lz += 7.3 * sz) {
      B(inn, K.lamp, lx, HH - 0.25, lz, 2.8 * sx, 0.1, 1.1 * sz);
    }
  }

  const PH = 4.2;
  BS(inn, K.white, -18.8 * sx, PH / 2, 3.2 * sz, 5.8 * sx, PH, 0.35);
  BS(inn, K.white, 0, PH / 2, 3.2 * sz, 24.4 * sx, PH, 0.35);
  BS(inn, K.white, 18.8 * sx, PH / 2, 3.2 * sz, 5.8 * sx, PH, 0.35);

  BS(inn, K.white, 9.5 * sx, PH / 2, 11.2 * sz, 0.35, PH, 7.6 * sz);
  B(inn, K.glass, 9.5 * sx, 1.75, 11.2 * sz, 0.4, 1.3, 4.4 * sz);

  BS(inn, K.white, -6.5 * sx, PH / 2, -9.1 * sz, 0.35, PH, 11.8 * sz);
  BS(inn, K.white, 7.5 * sx, PH / 2, -9.1 * sz, 0.35, PH, 11.8 * sz);
  BS(inn, K.white, -4.2 * sx, PH / 2, -3.2 * sz, 4.6 * sx, PH, 0.35);
  BS(inn, K.white, 4.8 * sx, PH / 2, -3.2 * sz, 5.4 * sx, PH, 0.35);
  BS(inn, K.white, 10.2 * sx, PH / 2, -3.2 * sz, 5.4 * sx, PH, 0.35);
  BS(inn, K.white, 18.8 * sx, PH / 2, -3.2 * sz, 5.8 * sx, PH, 0.35);

  // 1. MAIN LOBBY & TRIAGE RECEPTION
  BS(inn, K.wood, 0, 0.55, 7.2 * sz, 8.6 * sx, 1.1, 1.3);
  B(inn, K.white, 0, 1.14, 7.2 * sz, 8.9 * sx, 0.08, 1.5);
  B(inn, K.glass, 0, 1.65, 7.75 * sz, 7.8 * sx, 0.9, 0.06);
  for (const mx of [-2.8 * sx, 0, 2.8 * sx]) {
    B(inn, K.screen, mx, 1.42, 7.15 * sz, 0.7, 0.45, 0.08);
    B(inn, K.black, mx, 0.45, 5.9 * sz, 0.55, 0.9, 0.55);
  }
  neon(inn, 'TRIAGE & CHECK-IN', 0, 3.3, 3.45 * sz, '#0f172a', '#38bdf8', 5.5, 0.65);

  for (const wz of [8.2 * sz, 11.6 * sz]) {
    for (let wx = -18.5 * sx; wx <= -11.5 * sx; wx += 1.75 * sx) {
      BS(inn, K.sofa, wx, 0.42, wz, 1.1, 0.84, 0.9);
    }
  }
  const plantGeo = sharedGeo('foliage_icosa_1', () => new THREE.IcosahedronGeometry(1, 1));
  for (const [px, pz] of [[-19.5 * sx, 5.2 * sz], [-10.2 * sx, 13.8 * sz], [8.4 * sx, 13.8 * sz]]) {
    BS(inn, K.terracotta, px, 0.32, pz, 0.75, 0.64, 0.75);
    const pm = new THREE.Mesh(plantGeo, leafMat);
    pm.position.set(px, 1.12, pz);
    pm.scale.set(0.58, 0.62, 0.58);
    inn.add(pm);
  }
  BS(inn, K.blue, -19.8 * sx, 1.1, 10.0 * sz, 1.1, 2.2, 1.4);
  BS(inn, K.red, -19.8 * sx, 1.1, 12.0 * sz, 1.1, 2.2, 1.4);
  B(inn, K.screen, -15.0 * sx, 2.6, 3.45 * sz, 3.4, 1.8, 0.12);

  // 2. PHARMACY & DISPENSARY
  BS(inn, K.white, 13.2 * sx, 0.55, 10.5 * sz, 1.1, 1.1, 5.8 * sz);
  B(inn, K.wood, 13.2 * sx, 1.13, 10.5 * sz, 1.3, 0.08, 6.0 * sz);
  BS(inn, K.white, 19.8 * sx, 1.4, 9.5 * sz, 0.7, 2.8, 8.5 * sz);
  for (let sy = 0.7; sy <= 2.3; sy += 0.55) {
    B(inn, K.cyanGlow, 19.4 * sx, sy, 8.0 * sz, 0.25, 0.25, 3.2 * sz);
    B(inn, K.greenGlow, 19.4 * sx, sy, 11.5 * sz, 0.25, 0.25, 2.8 * sz);
  }
  neon(inn, 'PHARMACY', 15.2 * sx, 3.3, 14.4 * sz, '#064e3b', '#4ade80', 4.5, 0.6);

  // 3. EMERGENCY TRAUMA & ICU WARD
  for (const bx of [-18.2 * sx, -14.2 * sx, -10.2 * sx]) {
    const bz = -11.4 * sz;
    BS(inn, K.chrome, bx, 0.38, bz, 1.25, 0.45, 2.5);
    B(inn, K.white, bx, 0.66, bz, 1.15, 0.2, 2.4);
    B(inn, K.scrubBlue, bx, 0.77, bz + 0.35, 1.17, 0.08, 1.55);
    B(inn, K.white, bx, 0.82, bz - 0.85, 0.75, 0.16, 0.48);
    B(inn, K.metal, bx + 1.05, 0.9, bz - 0.9, 0.42, 1.8, 0.42);
    B(inn, K.greenGlow, bx + 1.05, 1.55, bz - 0.68, 0.48, 0.36, 0.08);
    B(inn, K.chrome, bx - 0.95, 1.15, bz - 0.6, 0.08, 2.3, 0.08);
    B(inn, K.cyanGlow, bx - 0.95, 2.05, bz - 0.48, 0.16, 0.28, 0.12);
  }
  for (const cxDiv of [-16.2 * sx, -12.2 * sx, -8.2 * sx]) {
    B(inn, K.blue, cxDiv, 1.45, -11.2 * sz, 0.06, 2.3, 3.0);
  }
  BS(inn, K.white, -14.5 * sx, 0.55, -5.8 * sz, 5.2 * sx, 1.1, 1.2);
  B(inn, K.blue, -14.5 * sx, 1.14, -5.8 * sz, 5.4 * sx, 0.08, 1.4);
  B(inn, K.screen, -15.5 * sx, 1.42, -5.8 * sz, 0.7, 0.45, 0.08);
  B(inn, K.screen, -13.5 * sx, 1.42, -5.8 * sz, 0.7, 0.45, 0.08);
  BS(inn, K.red, -9.2 * sx, 0.55, -5.8 * sz, 1.1, 1.1, 0.8);
  neon(inn, 'TRAUMA & ICU', -14.2 * sx, 3.3, -14.4 * sz, '#7f1d1d', '#fca5a5', 5.2, 0.6);

  // 4. SURGICAL OPERATING THEATER
  BS(inn, K.chrome, -4.8 * sx, 0.52, -5.2 * sz, 0.85, 1.04, 2.4);
  B(inn, K.mirror, -5.9 * sx, 1.65, -5.2 * sz, 0.08, 1.1, 2.2);
  BS(inn, K.metal, 0.6 * sx, 0.45, -9.5 * sz, 1.1, 0.9, 2.5);
  B(inn, K.scrubBlue, 0.6 * sx, 0.94, -9.5 * sz, 1.0, 0.12, 2.4);
  B(inn, K.chrome, 0.6 * sx, 3.4, -9.5 * sz, 0.25, 1.5, 0.25);
  B(inn, K.white, -0.3 * sx, 2.65, -9.5 * sz, 1.1, 0.16, 1.1);
  B(inn, K.lamp, -0.3 * sx, 2.56, -9.5 * sz, 0.9, 0.06, 0.9);
  B(inn, K.white, 1.5 * sx, 2.75, -9.1 * sz, 0.95, 0.16, 0.95);
  B(inn, K.lamp, 1.5 * sx, 2.66, -9.1 * sz, 0.75, 0.06, 0.75);
  BS(inn, K.white, 3.2 * sx, 0.75, -10.5 * sz, 1.1, 1.5, 0.9);
  B(inn, K.cyanGlow, 3.2 * sx, 1.35, -10.0 * sz, 0.6, 0.45, 0.08);
  B(inn, K.chrome, -1.6 * sx, 0.55, -9.2 * sz, 0.8, 1.1, 0.6);
  B(inn, K.cyanGlow, 0.6 * sx, 1.85, -14.4 * sz, 3.2, 1.2, 0.1);
  neon(inn, 'OPERATING ROOM 1', 0.6 * sx, 3.3, -14.4 * sz, '#0f172a', '#38bdf8', 5.5, 0.6);

  // 5. RADIOLOGY & MRI IMAGING SUITE
  BS(inn, K.white, 15.2 * sx, 1.45, -10.8 * sz, 3.2, 2.9, 2.4);
  B(inn, K.black, 15.2 * sx, 1.35, -10.8 * sz, 1.4, 1.4, 2.46);
  B(inn, K.cyanGlow, 15.2 * sx, 1.35, -9.56 * sz, 1.65, 1.65, 0.06);
  BS(inn, K.white, 15.2 * sx, 0.55, -8.2 * sz, 0.95, 1.1, 3.2);
  BS(inn, K.white, 10.6 * sx, 0.55, -7.8 * sz, 3.8 * sx, 1.1, 1.1);
  B(inn, K.glass, 11.8 * sx, 1.8, -7.8 * sz, 0.12, 1.4, 3.2);
  B(inn, K.cyanGlow, 9.8 * sx, 1.42, -7.8 * sz, 0.85, 0.5, 0.08);
  B(inn, K.cyanGlow, 10.9 * sx, 1.42, -7.8 * sz, 0.85, 0.5, 0.08);
  neon(inn, 'MRI & RADIOLOGY', 14.5 * sx, 3.3, -14.4 * sz, '#0f172a', '#38bdf8', 5.2, 0.6);

  const spawnX = hx - 13.5 * sx;
  const spawnZ = hz - 0.4 * sz;
  aura.hospitalSpawn = { x: spawnX, z: spawnZ };
  (aura.culls || []).push({ g: inn, x: hx, z: hz, r: row.cullR ?? 90 });

  enterableZones.push({
    minX: hx - W / 2 + 0.8, maxX: hx + W / 2 - 0.8,
    minZ: hz - D / 2 + 0.8, maxZ: hz + D / 2 - 0.8,
    name: 'AURA GENERAL HOSPITAL'
  });

  return {
    object: g, boxes, interior: inn, at: [hx, hz],
    anchors: { spawn: [spawnX, HY, spawnZ] }
  };
}

// =============================================================================
// WESTSIDE DISTRICT — lit-facade towers + plain low blocks on the hill shelf
// =============================================================================
const rr = (n) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
const facadeCache = new Map();
const TINTS = [0x9ab5c5, 0xb7c4cc, 0x829eaf];
const LOWS = [0x5b6670, 0x8c8172, 0x65746f];
let westRoof = null;

function facadeMat(tint) {
  if (facadeCache.has(tint)) return facadeCache.get(tint);
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = '#182a3a'; c.fillRect(0, 0, 64, 128);
  for (let r = 0; r < 16; r++) for (let col = 0; col < 8; col++) {
    c.fillStyle = rr(r * 13 + col * 7) < 0.38 ? '#ffe9a8' : '#36566e';
    c.fillRect(col * 8 + 1, r * 8 + 1, 6, 6);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 7);
  const m = makeMat(TINTS[tint % 3], { roughness: 0.3, metalness: 0.35, flatShading: false });
  m.map = tex; m.emissiveMap = tex;
  m.emissive = new THREE.Color(0xffffff); m.emissiveIntensity = 0.18;
  m.userData.shared = true;
  facadeCache.set(tint, m); ownedMats.push(m);
  return m;
}
const lowMat = (tint) => em(LOWS[tint % 3], 0.85);
const roofMat = () => (westRoof || (westRoof = em(0x29323a, 0.85)));

function westsideBlock(row, tower) {
  const { x, z } = resolveRowXZ(row);
  const w = row.w ?? 13, d = row.d ?? 15, h = row.h ?? 28;
  const ground = hillsH(x, z);
  const tint = row.tint ?? Math.floor(rngFor(row.id)() * 3);
  const g = new THREE.Group();
  g.position.set(x, ground, z);
  g.userData.studioName = row.name || (tower ? 'Westside tower' : 'Westside block');
  worldRoot.add(g);
  makeBox(g, w, h, d, 0, h / 2, 0, tower ? facadeMat(tint) : lowMat(tint), { cast: false, recv: true });
  makeBox(g, w + 0.5, 0.48, d + 0.5, 0, h + 0.24, 0, roofMat(), { cast: false });
  const box = addSolidBox(x - w / 2, x + w / 2, ground, ground + h, z - d / 2, z + d / 2, 'westcity_building', false);
  return { object: g, boxes: [box], anchors: { roof: [x, ground + h + 0.48, z] } };
}
export const buildWestsideTower = (row) => westsideBlock(row, true);
export const buildWestsideLow = (row) => westsideBlock(row, false);

export function resetEstates() {
  mansionBuilt = false;
  lastGatePos = null;
  matCache.clear(); facadeCache.clear(); westRoof = null;
  for (const geo of geoCache.values()) geo.dispose();
  geoCache.clear();
  for (const m of ownedMats) { if (m.map && m.map.isCanvasTexture) m.map.dispose(); m.dispose(); }
  ownedMats.length = 0;
}

export const ESTATE_BUILDERS = {
  estate_wall: buildEstateWall, estate_gate: buildEstateGate, estate_house: buildEstateHouse,
  hospital: buildHospital, westside_tower: buildWestsideTower, westside_low: buildWestsideLow
};
export default ESTATE_BUILDERS;