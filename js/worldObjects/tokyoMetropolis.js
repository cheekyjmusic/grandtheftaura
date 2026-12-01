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
import * as THREE from 'three';
import { terrainH } from '../state.js';
import { UNIT_BOX, flushInstances, xform } from '../worldkit.js';

// --- Procedural Japanese Sign Texture & Material Cache -----------------------

const signMatCache = new Map();

const NEON_PALETTE = {
  neonPink: '#ff2e93',
  neonBlue: '#38bdf8',
  neonRed: '#ef4444',
  neonGreen: '#22c55e',
  neonYellow: '#facc15',
  neonOrange: '#fb923c',
  neonWhite: '#f8fafc'
};

const JP_DEFAULT_SIGNS = [
  '東京タワー',
  '渋谷スクランブル',
  '百貨店',
  '東京駅',
  'カラオケ',
  'ラーメン',
  'ゲームセンター',
  '薬局'
];

const KONBINI_BRANDS = {
  '7': { label: '7-ELEVEN', color: 'neonGreen', fg: '#22c55e', stripe: '#f97316' },
  'F': { label: 'FamilyMart', color: 'neonBlue', fg: '#38bdf8', stripe: '#22c55e' },
  'L': { label: 'LAWSON', color: 'neonBlue', fg: '#60a5fa', stripe: '#f8fafc' },
  'S': { label: 'DAILY 24', color: 'neonOrange', fg: '#fb923c', stripe: '#facc15' }
};

function resolveGlowHex(color) {
  if (NEON_PALETTE[color]) return NEON_PALETTE[color];
  if (typeof color === 'number') return '#' + color.toString(16).padStart(6, '0');
  if (typeof color === 'string' && color.startsWith('#')) return color;
  return '#38bdf8';
}

function getSignMaterial(k, text, color = 'neonBlue', opts = {}) {
  const { subText = '', stripeHex = '', vertical = false } = opts;
  if (!text || typeof document === 'undefined') return k.resolveMat(color);

  const fgHex = resolveGlowHex(color);
  const key = `${text}|${fgHex}|${subText}|${stripeHex}|${vertical ? 1 : 0}`;
  if (signMatCache.has(key)) return signMatCache.get(key);

  const T = k.THREE || THREE;
  const cv = document.createElement('canvas');
  cv.width = vertical ? 128 : 256;
  cv.height = vertical ? 256 : 128;
  const ctx = cv.getContext('2d');

  // Dark sign backing
  ctx.fillStyle = '#090d14';
  ctx.fillRect(0, 0, cv.width, cv.height);

  // Outer neon border
  ctx.strokeStyle = fgHex;
  ctx.lineWidth = 6;
  ctx.shadowColor = fgHex;
  ctx.shadowBlur = 12;
  ctx.strokeRect(8, 8, cv.width - 16, cv.height - 16);

  if (stripeHex) {
    ctx.fillStyle = stripeHex;
    ctx.shadowBlur = 0;
    ctx.fillRect(12, cv.height - 46, cv.width - 24, 8);
  }

  // Primary Japanese / ASCII neon lettering
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = fgHex;
  ctx.shadowBlur = 16;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const mainCenterY = subText ? cv.height * 0.40 : cv.height * 0.52;
  const maxW = cv.width - 32;
  let fontSize = vertical ? 36 : 44;
  ctx.font = `bold ${fontSize}px "Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif`;
  while (fontSize > 16 && ctx.measureText(text).width > maxW) {
    fontSize -= 2;
    ctx.font = `bold ${fontSize}px "Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif`;
  }
  ctx.fillText(text, cv.width / 2, mainCenterY, maxW);

  // Optional bottom banner (e.g. "OPEN 24H")
  if (subText) {
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(22, cv.height - 34, cv.width - 44, 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(subText, cv.width / 2, cv.height - 24, cv.width - 52);
  }

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;

  const mat = new T.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: 0xffffff,
    emissiveIntensity: 1.35,
    roughness: 0.25,
    metalness: 0.1
  });
  signMatCache.set(key, mat);
  return mat;
}

// --- Batching & Spatial Helpers ----------------------------------------------

function createBatcher(k, mat) {
  if (k && typeof k.makeBoxBatcher === 'function') {
    const b = k.makeBoxBatcher(mat);
    return {
      add(x, y, z, w, h, d, ry = 0) { b.add(x, y, z, w, h, d, ry); },
      flush(parent, opts) { return b.flush(parent, opts); }
    };
  }
  const transforms = [];
  const T = (k && k.THREE) || THREE;
  const tmpPos = new T.Vector3();
  const tmpQuat = new T.Quaternion();
  const tmpScale = new T.Vector3();
  const yAxis = new T.Vector3(0, 1, 0);
  return {
    add(x, y, z, w, h, d, ry = 0) {
      if (ry) {
        const m = new T.Matrix4().compose(
          tmpPos.set(x, y, z),
          tmpQuat.setFromAxisAngle(yAxis, ry),
          tmpScale.set(w, h, d)
        );
        transforms.push(m);
      } else {
        xform(transforms, x, y, z, w, h, d);
      }
    },
    flush(parent, opts) {
      return transforms.length ? flushInstances(parent, UNIT_BOX, mat, transforms, opts) : null;
    }
  };
}

function createFacadeBatches(k) {
  return {
    lit: createBatcher(k, k.resolveMat('jpWindowLit')),
    unlit: createBatcher(k, k.resolveMat('jpWindowDark')),
    frame: createBatcher(k, k.resolveMat('aluminum')),
    louver: createBatcher(k, k.resolveMat('metalPanel')),
    unit: createBatcher(k, k.resolveMat('steelPainted'))
  };
}

function flushFacadeBatches(g, batches) {
  batches.lit.flush(g, { cast: false });
  batches.unlit.flush(g, { cast: false });
  batches.frame.flush(g, { cast: false });
  batches.louver.flush(g, { cast: true });
  batches.unit.flush(g, { cast: true });
}

/**
 * Adds a single batched window wall with vertical mullions & horizontal transoms.
 * `ry` is the outward normal Y rotation (0 = +Z, PI/2 = +X, PI = -Z, -PI/2 = -X).
 */
function addWindowWall(k, batches, cx, cy, cz, span, height, cols, rows, lit = true, ry = 0) {
  if (span <= 0.2 || height <= 0.2) return;
  const cCount = Math.max(1, Math.round(cols));
  const rCount = Math.max(1, Math.round(rows));
  const cw = span / cCount;
  const ch = height / rCount;
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const nOff = 0.03;
  const nx = nOff * sin;
  const nz = nOff * cos;

  for (let col = 0; col < cCount; col++) {
    const u = -span / 2 + (col + 0.5) * cw;
    const px = cx + u * cos + nx;
    const pz = cz - u * sin + nz;
    for (let row = 0; row < rCount; row++) {
      const py = cy - height / 2 + (row + 0.5) * ch;
      const isLit = lit && k.rng() > 0.3;
      (isLit ? batches.lit : batches.unlit).add(px, py, pz, cw * 0.84, ch * 0.84, 0.06, ry);
    }
  }

  for (let col = 0; col <= cCount; col++) {
    const u = -span / 2 + col * cw;
    batches.frame.add(cx + u * cos + nx, cy, cz - u * sin + nz, 0.05, height, 0.07, ry);
  }
  for (let row = 0; row <= rCount; row++) {
    const py = cy - height / 2 + row * ch;
    batches.frame.add(cx + nx, py, cz + nz, span, 0.05, 0.07, ry);
  }
}

/** Adds batched window grids to all four exterior walls of a box volume. */
function addBuildingWalls(k, batches, cx, cy, cz, w, h, d, cellW = 2.2, cellH = 3.0, lit = true) {
  const spanX = Math.max(0.5, w - 1.2);
  const spanZ = Math.max(0.5, d - 1.2);
  const colsX = Math.max(1, Math.floor(spanX / cellW));
  const colsZ = Math.max(1, Math.floor(spanZ / cellW));
  const rows = Math.max(1, Math.floor(h / cellH));

  addWindowWall(k, batches, cx, cy, cz + d / 2, spanX, h, colsX, rows, lit, 0);
  addWindowWall(k, batches, cx, cy, cz - d / 2, spanX, h, colsX, rows, lit, Math.PI);
  addWindowWall(k, batches, cx + w / 2, cy, cz, spanZ, h, colsZ, rows, lit, Math.PI / 2);
  addWindowWall(k, batches, cx - w / 2, cy, cz, spanZ, h, colsZ, rows, lit, -Math.PI / 2);
}

function initPrefab(row, k, defaultName) {
  const x = row.at[0], z = row.at[1];
  const groundY = row.baseY !== undefined ? row.baseY : terrainH(x, z);
  const rotY = row.ry ?? row.yaw ?? 0;
  const noCol = row.colliders === false;
  const T = k.THREE || THREE;
  const g = new T.Group();
  g.position.set(x, groundY, z);
  g.rotation.y = rotY;
  g.userData.studioName = row.name || defaultName;
  k.parent.add(g);
  return { x, z, groundY, rotY, noCol, g, T, boxes: [] };
}

function pushLocalBoxCollider(k, ctx, lx, ly0, ly1, lz, hx, hz, tag, climbable = false) {
  if (ctx.noCol) return;
  const cosR = Math.cos(ctx.rotY), sinR = Math.sin(ctx.rotY);
  const wx = ctx.x + lx * cosR + lz * sinR;
  const wz = ctx.z - lx * sinR + lz * cosR;
  const aCos = Math.abs(cosR), aSin = Math.abs(sinR);
  const whx = hx * aCos + hz * aSin;
  const whz = hx * aSin + hz * aCos;
  ctx.boxes.push(k.addSolidBox(
    wx - whx, wx + whx,
    ctx.groundY + ly0, ctx.groundY + ly1,
    wz - whz, wz + whz,
    tag, climbable
  ));
}

// --- Shared Local-Space Prop Helpers -----------------------------------------

function neonTube(k, parent, x, y, z, w, h, color, ry = 0) {
  const g = new (k.THREE || THREE).Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);
  k.makeBox(g, w, h, 0.08, 0, 0, 0, k.resolveMat(color), { cast: false });
  k.makeBox(g, w + 0.1, h + 0.1, 0.04, 0, 0, -0.06, k.resolveMat('signBack'));
  return g;
}

function neonSignPanel(k, parent, x, y, z, w, h, color, text = '', ry = 0, opts = {}) {
  const g = new (k.THREE || THREE).Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);

  k.makeBox(g, w + 0.24, h + 0.24, 0.24, 0, 0, 0, k.resolveMat('signFrame'), { cast: true });
  k.makeBox(g, w, h, 0.16, 0, 0, -0.04, k.resolveMat('signBack'), { cast: true });

  const faceMat = text ? getSignMaterial(k, text, color, opts) : k.resolveMat(color);
  k.makeBox(g, w - 0.12, h - 0.12, 0.06, 0, 0, 0.11, faceMat, { cast: false });
  return g;
}

/** Ground-based billboard: `baseH` is clearance from y=0 to billboard bottom. */
function billboard(k, parent, x, baseH, z, w, h, color, ry = 0, text = '') {
  const g = new (k.THREE || THREE).Group();
  g.position.set(x, 0, z);
  g.rotation.y = ry;
  parent.add(g);

  const label = text || JP_DEFAULT_SIGNS[Math.floor(k.rng() * JP_DEFAULT_SIGNS.length)];
  const cy = baseH + h / 2;
  const legH = baseH + h;
  const legZ = -0.85;
  const legOffset = Math.max(0.6, w / 2 - 0.5);
  const mBeam = k.resolveMat('steelBeam');

  for (const sx of [-1, 1]) {
    k.makeBox(g, 0.36, legH, 0.36, sx * legOffset, legH / 2, legZ, mBeam, { cast: true });
    k.makeBox(g, 0.22, 0.22, Math.abs(legZ), sx * legOffset, baseH + h * 0.25, legZ / 2, mBeam, { cast: true });
    k.makeBox(g, 0.22, 0.22, Math.abs(legZ), sx * legOffset, baseH + h * 0.75, legZ / 2, mBeam, { cast: true });
  }
  neonSignPanel(k, g, 0, cy, 0, w, h, color, label, 0);
  return g;
}

/** Ground-based konbini pole sign: `signY` is sign center height above y=0. */
function konbiniSign(k, parent, x, signY, z, brand = '7', ry = 0) {
  const g = new (k.THREE || THREE).Group();
  g.position.set(x, 0, z);
  g.rotation.y = ry;
  parent.add(g);

  const cfg = KONBINI_BRANDS[brand] || KONBINI_BRANDS['7'];
  const poleH = signY + 0.75;
  k.makeBox(g, 0.28, poleH, 0.28, 0, poleH / 2, 0, k.resolveMat('steelBeam'), { cast: true });
  neonSignPanel(k, g, 0, signY, 0, 3.0, 1.5, cfg.color, cfg.label, 0, {
    subText: 'OPEN 24H',
    stripeHex: cfg.stripe
  });
  return g;
}

/** Ground-based vending machine at local y = 0 (plus optional `y` plinth). */
function vendingMachine(k, parent, x, y, z, ry = 0, accent = 'neonBlue') {
  const g = new (k.THREE || THREE).Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);

  const mBody = k.resolveMat('vendingBody');
  k.makeBox(g, 1.0, 2.0, 0.8, 0, 1.0, 0, mBody, { cast: true });
  k.makeBox(g, 0.8, 1.15, 0.06, 0, 1.28, 0.42, k.resolveMat('vendingGlass'), { cast: false });
  k.makeBox(g, 0.34, 0.36, 0.08, 0, 0.45, 0.43, k.resolveMat('steelPainted'), { cast: true });
  k.makeBox(g, 1.06, 0.14, 0.84, 0, 2.07, 0, mBody, { cast: true });
  k.makeBox(g, 0.82, 0.14, 0.05, 0, 1.94, 0.42, k.resolveMat(accent), { cast: false });
  return g;
}

/** Ground-based Japanese traffic signal at local y = 0. */
function trafficLight(k, parent, x, y, z, ry = 0) {
  const T = k.THREE || THREE;
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);

  const mPole = k.resolveMat('lightPole');
  const mBox = k.resolveMat('trafficLight');
  k.makeBox(g, 0.15, 4.8, 0.15, 0, 2.4, 0, mPole, { cast: true });
  k.makeBox(g, 0.48, 1.35, 0.22, 0, 4.75, 0.08, mBox, { cast: true });

  const lights = ['neonRed', 'neonYellow', 'neonGreen'];
  for (let i = 0; i < 3; i++) {
    k.makeMesh(g, new T.SphereGeometry(0.11, 12, 10), k.resolveMat(lights[i]),
      0, 5.1 - i * 0.35, 0.20, { cast: false });
  }

  // Pedestrian crosswalk signal + bracket arm
  k.makeBox(g, 0.45, 0.08, 0.08, 0.22, 2.5, 0, mPole, { cast: true });
  k.makeBox(g, 0.28, 0.48, 0.14, 0.42, 2.5, 0, mBox, { cast: true });
  k.makeBox(g, 0.18, 0.28, 0.04, 0.42, 2.5, 0.08, k.resolveMat('neonGreen'), { cast: false });
  return g;
}

/** Ground-based street light at local y = 0. */
function streetLight(k, parent, x, y, z, h = 8, ry = 0, style = 'modern') {
  const T = k.THREE || THREE;
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);

  const mPole = k.resolveMat('lightPole');
  const mHead = k.resolveMat('lightHead');
  if (style === 'modern') {
    k.makeBox(g, 0.12, h, 0.12, 0, h / 2, 0, mPole, { cast: true });
    k.makeBox(g, 2.6, 0.10, 0.10, 1.3, h, 0, mPole, { cast: true, r: [0, 0, -0.06] });
    k.makeBox(g, 0.45, 0.18, 0.32, 2.5, h - 0.12, 0, mHead, { cast: false });
  } else {
    k.makeBox(g, 0.14, h, 0.14, 0, h / 2, 0, mPole, { cast: true });
    k.makeBox(g, 0.85, 0.10, 0.10, 0.42, h - 0.1, 0, mPole, { cast: true });
    k.makeMesh(g, new T.CylinderGeometry(0.24, 0.34, 0.45, 8), mHead, 0.82, h - 0.35, 0, { cast: false });
  }
  return g;
}

// --- Prefab Builders ---------------------------------------------------------

// 1. Tokyo Tower
export function tokyo_tower(row, k) {
  const { s = 1, name } = row;
  const ctx = initPrefab(row, k, name || 'Tokyo Tower');
  const { g, T } = ctx;

  const h = 333 * s;
  const mPaint = k.resolveMat('steelPainted');
  const mBeam = k.resolveMat('steelBeam');
  const mRed = k.resolveMat('neonRed');
  const mWhite = k.resolveMat('neonYellow');
  const mGlass = k.resolveMat('glassCurtain');

  const batches = createFacadeBatches(k);
  const legBatch = createBatcher(k, mPaint);
  const braceBatch = createBatcher(k, mBeam);
  const redBatch = createBatcher(k, mRed);
  const whiteBatch = createBatcher(k, mWhite);

  const baseSpread = 15 * s;
  const segs = 20;
  for (let seg = 0; seg < segs; seg++) {
    const t = seg / segs;
    const tNext = (seg + 1) / segs;
    const segH = h / segs;
    const segY = t * h + segH / 2;
    const taper = 1 - t * 0.72;
    const spread = baseSpread * taper;
    const legW = Math.max(0.35 * s, 1.2 * s * taper);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        legBatch.add(sx * spread, segY, sz * spread, legW, segH, legW);
      }
    }
    if (seg % 2 === 0) {
      const span = spread * 2;
      const topY = tNext * h;
      braceBatch.add(0, topY, spread, span, 0.3 * s, 0.3 * s);
      braceBatch.add(0, topY, -spread, span, 0.3 * s, 0.3 * s);
      braceBatch.add(spread, topY, 0, 0.3 * s, 0.3 * s, span);
      braceBatch.add(-spread, topY, 0, 0.3 * s, 0.3 * s, span);
    }
  }

  // Red/white aviation warning bands
  for (let band = 0; band < 11; band++) {
    const t = (band * 30) / 333;
    const by = band * 30 * s + 1.5 * s;
    const bw = baseSpread * (1 - t * 0.72) * 2.1;
    const target = band % 2 === 0 ? redBatch : whiteBatch;
    target.add(0, by, bw / 2, bw, 1.5 * s, 0.2);
    target.add(0, by, -bw / 2, bw, 1.5 * s, 0.2);
    target.add(bw / 2, by, 0, 0.2, 1.5 * s, bw);
    target.add(-bw / 2, by, 0, 0.2, 1.5 * s, bw);
  }

  // Observation decks
  const deck1Y = 150 * s;
  k.makeBox(g, 30 * s, 4 * s, 30 * s, 0, deck1Y + 2 * s, 0, mPaint, { cast: true });
  addBuildingWalls(k, batches, 0, deck1Y + 2 * s, 0, 30 * s, 2.4 * s, 30 * s, 2 * s, 2.4 * s, true);

  const deck2Y = 250 * s;
  k.makeBox(g, 20 * s, 3 * s, 20 * s, 0, deck2Y + 1.5 * s, 0, mPaint, { cast: true });
  addBuildingWalls(k, batches, 0, deck2Y + 1.5 * s, 0, 20 * s, 2.0 * s, 20 * s, 2 * s, 2.0 * s, true);

  // Top spire & aviation beacon
  const spireBase = deck2Y + 3 * s;
  const spireH = h - spireBase;
  for (let i = 0; i < 10; i++) {
    const t = i / 10;
    const sh = spireH / 10;
    const sw = 12 * s * (1 - t * 0.85);
    legBatch.add(0, spireBase + (i + 0.5) * sh, 0, sw, sh, sw);
  }
  k.makeBox(g, 0.5 * s, 10 * s, 0.5 * s, 0, h + 5 * s, 0, mBeam, { cast: true });
  k.makeMesh(g, new T.SphereGeometry(0.5 * s, 8, 6), mRed, 0, h + 10 * s, 0, { cast: false });

  // Base FootTown building
  k.makeBox(g, 40 * s, 20 * s, 40 * s, 0, 10 * s, 0, k.resolveMat('concreteLight'), { cast: true });
  addBuildingWalls(k, batches, 0, 10 * s, 0, 40 * s, 18 * s, 40 * s, 2 * s, 2.2 * s, true);
  k.makeBox(g, 12 * s, 8 * s, 4 * s, 0, 4 * s, 22 * s, mGlass, { cast: true });

  legBatch.flush(g, { cast: true });
  braceBatch.flush(g, { cast: true });
  redBatch.flush(g, { cast: false });
  whiteBatch.flush(g, { cast: false });
  flushFacadeBatches(g, batches);

  pushLocalBoxCollider(k, ctx, 0, 0, h + 10 * s, 0, 20 * s, 20 * s, 'tokyo_tower', false);
  return { object: g, boxes: ctx.boxes };
}

// 2. Tokyo Tower Block (surrounding high-rises)
export function tokyo_tower_block(row, k) {
  const { w = 40, d = 40, h = 60, name } = row;
  const ctx = initPrefab(row, k, name || 'Tokyo Tower Block');
  const { g } = ctx;

  const mConcrete = k.resolveMat('jpConcreteDark');
  const batches = createFacadeBatches(k);

  // Main tower shaft + 4-sided batched curtain wall
  k.makeBox(g, w, h, d, 0, h / 2, 0, mConcrete, { cast: true });
  addBuildingWalls(k, batches, 0, h / 2, 0, w, h - 4, d, 2.2, 3.2, true);

  // Podium + 4-sided batched windows
  k.makeBox(g, w + 10, 15, d + 10, 0, 7.5, 0, mConcrete, { cast: true });
  addBuildingWalls(k, batches, 0, 7.5, 0, w + 10, 13, d + 10, 2.2, 2.4, true);

  // Roof & batched HVAC units
  k.makeBox(g, w, 2, d, 0, h + 1, 0, k.resolveMat('roofMembrane'), { cast: true });
  for (let i = 0; i < 4; i++) {
    const sx = (i % 2 === 0 ? -1 : 1) * (w / 2 - 4);
    const sz = (i < 2 ? -1 : 1) * (d / 2 - 4);
    batches.unit.add(sx, h + 3.5, sz, 6, 3, 4);
  }

  flushFacadeBatches(g, batches);
  pushLocalBoxCollider(k, ctx, 0, 0, h + 5, 0, w / 2 + 5, d / 2 + 5, 'tokyo_tower_block', true);
  return { object: g, boxes: ctx.boxes };
}

// 3. Scramble Crossing (Shibuya-style)
export function scramble_crossing(row, k) {
  const { w = 30, d = 30, name } = row;
  const ctx = initPrefab(row, k, name || 'Scramble Crossing');
  const { g, T } = ctx;

  const mAsphalt = k.resolveMat('jpAsphalt');
  const mCrosswalk = k.resolveMat('crosswalk');
  const mTactile = k.resolveMat('tactilePaving');
  const mSidewalk = k.resolveMat('jpSidewalk');
  const mConcrete = k.resolveMat('concreteLight');

  k.makeBox(g, w, 0.1, d, 0, 0.05, 0, mAsphalt, { recv: true });

  // Crosswalks (N-S, E-W, and diagonals)
  const cw = 4;
  k.makeBox(g, w, 0.06, cw, 0, 0.08, 0, mCrosswalk, { recv: true });
  k.makeBox(g, cw, 0.06, d, 0, 0.08, 0, mCrosswalk, { recv: true });
  const diagLen = Math.hypot(w, d) * 0.5;
  for (let i = 0; i < 4; i++) {
    k.makeBox(g, diagLen, 0.06, cw, 0, 0.08, 0, mCrosswalk, { recv: true, r: [0, i * Math.PI / 2 + Math.PI / 4, 0] });
  }

  // Tactile paving & sidewalks
  const sw = 6;
  const cornerOffset = w / 2 - 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.makeBox(g, 4, 0.06, 2, sx * cornerOffset, 0.08, sz * cornerOffset, mTactile, { recv: true });
      k.makeBox(g, 2, 0.06, 4, sx * cornerOffset, 0.08, sz * cornerOffset, mTactile, { recv: true });
    }
  }
  k.makeBox(g, w + sw * 2, 0.15, sw, 0, 0.075, d / 2 + sw / 2, mSidewalk, { recv: true, cast: true });
  k.makeBox(g, w + sw * 2, 0.15, sw, 0, 0.075, -d / 2 - sw / 2, mSidewalk, { recv: true, cast: true });
  k.makeBox(g, sw, 0.15, d + sw * 2, w / 2 + sw / 2, 0.075, 0, mSidewalk, { recv: true, cast: true });
  k.makeBox(g, sw, 0.15, d + sw * 2, -w / 2 - sw / 2, 0.075, 0, mSidewalk, { recv: true, cast: true });

  // Corner buildings + batched windows + local traffic/street lights
  const batches = createFacadeBatches(k);
  const bh = 40, bw = 20;
  let signIdx = 0;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bx = sx * (w / 2 + sw + bw / 2);
      const bz = sz * (d / 2 + sw + bw / 2);
      k.makeBox(g, bw, bh, bw, bx, bh / 2, bz, mConcrete, { cast: true });
      addBuildingWalls(k, batches, bx, bh / 2, bz, bw, bh - 4, bw, 2.2, 3.2, true);

      neonSignPanel(k, g, bx, bh + 2.2, bz - sz * (bw / 2 + 0.15), 8, 3.2,
        signIdx % 2 === 0 ? 'neonPink' : 'neonBlue',
        JP_DEFAULT_SIGNS[signIdx % JP_DEFAULT_SIGNS.length],
        sz > 0 ? Math.PI : 0);
      signIdx++;

      trafficLight(k, g, sx * (w / 2 + 1.5), 0, sz * (d / 2 + 1.5), sx > 0 ? -Math.PI / 2 : Math.PI / 2);
      streetLight(k, g, sx * (w / 2 + sw - 1), 0, sz * (d / 2 + sw - 1), 10, sx > 0 ? Math.PI : 0, 'modern');
    }
  }
  flushFacadeBatches(g, batches);

  // Center Hachiko-style monument
  k.makeBox(g, 2, 3, 2, 0, 1.5, 0, k.resolveMat('granite'), { cast: true });
  k.makeMesh(g, new T.BoxGeometry(1.5, 2, 1), k.resolveMat('bronze'), 0, 4, 0, { cast: true });

  pushLocalBoxCollider(k, ctx, 0, 0, 0.5, 0, w / 2 + sw, d / 2 + sw, 'scramble_crossing', true);
  return { object: g, boxes: ctx.boxes };
}

// 4. Department Store (multi-floor Japanese retail complex)
export function department_store(row, k) {
  const { w = 40, d = 60, h = 80, floors = 10, name, text, color = 'neonRed' } = row;
  const ctx = initPrefab(row, k, name || 'Department Store');
  const { g } = ctx;

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mStone = k.resolveMat('granite');
  const batches = createFacadeBatches(k);

  const floorH = h / floors;
  const podiumFloors = Math.min(3, floors);
  const podiumH = podiumFloors * floorH;

  // Base podium
  k.makeBox(g, w + 4, podiumH, d + 4, 0, podiumH / 2, 0, mStone, { cast: true });
  addBuildingWalls(k, batches, 0, podiumH / 2, 0, w + 4, podiumH - 2, d + 4, 2.2, floorH, true);

  // Grand glass entrance
  k.makeBox(g, 12, podiumH - 2, 0.2, 0, podiumH / 2, (d + 4) / 2 + 0.1, mGlass, { cast: true });
  k.makeBox(g, 0.2, podiumH - 2, 8, -6, podiumH / 2, (d + 4) / 2 - 3, mFrame, { cast: true });
  k.makeBox(g, 0.2, podiumH - 2, 8, 6, podiumH / 2, (d + 4) / 2 - 3, mFrame, { cast: true });

  // Upper stepped floors
  for (let f = podiumFloors; f < floors; f++) {
    const fy = podiumH + (f - podiumFloors + 0.5) * floorH;
    const taper = 1 - (f - podiumFloors) * 0.01;
    const fw = w * taper;
    const fd = d * taper;
    k.makeBox(g, fw, floorH, fd, 0, fy, 0, mConcrete, { cast: true });
    addBuildingWalls(k, batches, 0, fy, 0, fw, floorH - 0.8, fd, 2.2, floorH, true);
  }
  flushFacadeBatches(g, batches);

  // Roof penthouse & cached Japanese signs
  k.makeBox(g, w * 0.7, 3, d * 0.7, 0, h + 1.5, 0, k.resolveMat('roofMembrane'), { cast: true });
  neonSignPanel(k, g, 0, h + 4.8, d * 0.35 + 0.15, 10, 3.2, color, text || '百貨店', 0);
  neonSignPanel(k, g, 0, h + 4.8, -d * 0.35 - 0.15, 10, 3.2, 'neonBlue', text || '百貨店', Math.PI);

  // Corner neon accent tubes (local coordinates)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      neonTube(k, g, sx * (w / 2 + 2.05), podiumH / 2, sz * (d / 2 + 2.05), 0.4, podiumH - 2, 'neonPink',
        sx > 0 ? Math.PI / 4 : -Math.PI / 4);
    }
  }

  // Front taxi stand & street lights
  k.makeBox(g, 15, 0.1, 4, 0, 0.05, d / 2 + 6, k.resolveMat('jpAsphalt'), { recv: true });
  for (let i = 0; i < 3; i++) {
    streetLight(k, g, -6 + i * 6, 0, d / 2 + 8, 6, 0, 'modern');
  }

  pushLocalBoxCollider(k, ctx, 0, 0, h + 5, 0, w / 2 + 2, d / 2 + 2, 'department_store', true);
  return { object: g, boxes: ctx.boxes };
}

// 5. Train Station (Major urban rail hub)
export function train_station(row, k) {
  const { w = 80, d = 120, h = 25, platforms = 8, name, text } = row;
  const ctx = initPrefab(row, k, name || 'Train Station');
  const { g, T } = ctx;

  const mConcreteLight = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mTile = k.resolveMat('tileDark');
  const mSteel = k.resolveMat('steelBeam');
  const mYellow = k.resolveMat('neonYellow');
  const mBlue = k.resolveMat('neonBlue');

  const batches = createFacadeBatches(k);
  const colBatch = createBatcher(k, mSteel);
  const gateBatch = createBatcher(k, k.resolveMat('steelPainted'));
  const gateLedBatch = createBatcher(k, mBlue);

  // Track platforms & canopies
  const platformW = w / platforms;
  for (let p = 0; p < platforms; p++) {
    const px = -w / 2 + (p + 0.5) * platformW;
    k.makeBox(g, platformW * 0.9, 0.3, d, px, 0.15, 0, mTile, { recv: true, cast: true });
    k.makeBox(g, platformW * 0.9, 0.1, 0.6, px, 0.3, d / 2 - 0.3, mYellow, { recv: true });
    k.makeBox(g, platformW * 0.9, 0.1, 0.6, px, 0.3, -d / 2 + 0.3, mYellow, { recv: true });
    k.makeBox(g, platformW * 0.9, 0.2, d * 0.8, px, 4, 0, mSteel, { cast: true });
    for (let i = 0; i < 5; i++) {
      const pz = -d * 0.4 + (i + 0.5) * (d * 0.8 / 5);
      colBatch.add(px - platformW * 0.4, 2, pz, 0.5, 4, 0.5);
      colBatch.add(px + platformW * 0.4, 2, pz, 0.5, 4, 0.5);
    }
  }

  // Concourse & ticket gates
  k.makeBox(g, w, 3, d, 0, 1.5, 0, mConcreteLight, { cast: true, recv: true });
  for (let i = 0; i < 6; i++) {
    const gx = -w / 2 + 5 + i * (w - 10) / 5;
    gateBatch.add(gx, 2.6, -d / 2 + 3, 1.5, 2.2, 0.3);
    gateLedBatch.add(gx - 0.7, 2.4, -d / 2 + 3, 0.1, 1.8, 0.1);
    gateLedBatch.add(gx + 0.7, 2.4, -d / 2 + 3, 0.1, 1.8, 0.1);
  }

  // Station building above concourse
  const buildingFloors = 5;
  const buildingH = buildingFloors * 4;
  for (let f = 0; f < buildingFloors; f++) {
    const fy = 3 + f * 4 + 2;
    k.makeBox(g, w - 4, 4, d - 4, 0, fy, 0, mConcreteLight, { cast: true });
    addBuildingWalls(k, batches, 0, fy, 0, w - 4, 3.0, d - 4, 3.0, 3.0, true);
  }

  // Skybridge connection
  k.makeBox(g, 10, 4, 15, w / 2 + 5, 5, -d / 4, mGlass, { cast: true });
  addWindowWall(k, batches, w / 2 + 5, 5, -d / 4 + 7.5, 8, 3, 4, 1, true, 0);
  addWindowWall(k, batches, w / 2 + 5, 5, -d / 4 - 7.5, 8, 3, 4, 1, true, Math.PI);

  colBatch.flush(g, { cast: true });
  gateBatch.flush(g, { cast: true });
  gateLedBatch.flush(g, { cast: false });
  flushFacadeBatches(g, batches);

  // Roof & cached Japanese station signage
  k.makeBox(g, w, 2, d, 0, 3 + buildingH + 1, 0, k.resolveMat('roofMembrane'), { cast: true });
  neonSignPanel(k, g, 0, 3 + buildingH + 4.5, -d / 2 - 0.2, 14, 3.4, 'neonBlue', text || '東京駅', Math.PI);
  neonSignPanel(k, g, 0, 3 + buildingH + 4.5, d / 2 + 0.2, 14, 3.4, 'neonBlue', text || '東京駅', 0);

  // Forecourt plaza, fountain & street lights
  k.makeBox(g, w + 20, 0.15, 30, 0, 0.075, -d / 2 - 15, mTile, { recv: true });
  k.makeMesh(g, new T.CylinderGeometry(4, 4, 0.5, 16), k.resolveMat('waterClear'), 0, 0.25, -d / 2 - 15, { recv: true });
  k.makeMesh(g, new T.CylinderGeometry(3, 2, 2, 16), k.resolveMat('waterfall'), 0, 1.5, -d / 2 - 15, { cast: false });
  for (let i = 0; i < 8; i++) {
    streetLight(k, g, -w / 2 - 5 + i * (w + 10) / 7, 0, -d / 2 - 30, 12, 0, 'modern');
  }

  pushLocalBoxCollider(k, ctx, 0, 0, h + 5, 0, w / 2, d / 2, 'train_station', true);
  return { object: g, boxes: ctx.boxes };
}

// 6. Airstrip Terminal
export function airstrip_terminal(row, k) {
  const { w = 60, d = 40, h = 12, name } = row;
  const ctx = initPrefab(row, k, name || 'Airstrip Terminal');
  const { g, T } = ctx;

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const mMetal = k.resolveMat('metalPanel');
  const mRoof = k.resolveMat('roofMetal');
  const mYellow = k.resolveMat('neonYellow');
  const mBlue = k.resolveMat('neonBlue');

  const batches = createFacadeBatches(k);

  // Main terminal building
  k.makeBox(g, w, h, d, 0, h / 2, 0, mConcrete, { cast: true });
  addBuildingWalls(k, batches, 0, h / 2, 0, w, h - 2, d, 3.0, 2.5, true);

  // Entrance canopy
  k.makeBox(g, 20, 0.5, 15, 0, h + 0.25, -d / 2 - 7.5, mMetal, { cast: true });
  for (let i = 0; i < 4; i++) {
    k.makeBox(g, 0.3, h + 2, 0.3, -9 + i * 6, (h + 2) / 2, -d / 2 - 7.5, mFrame, { cast: true });
  }
  for (let i = 0; i < 5; i++) {
    k.makeBox(g, 0.5, 0.3, 0.5, -9 + i * 4.5, h + 0.5, -d / 2 - 7.5, mYellow, { cast: false });
  }

  // Control tower + cab
  const towerH = 25;
  k.makeBox(g, 6, towerH, 6, w / 2 + 10, towerH / 2, 0, mConcrete, { cast: true });
  addBuildingWalls(k, batches, w / 2 + 10, towerH / 2, 0, 6, towerH - 2, 6, 2.0, 3.0, true);
  k.makeBox(g, 8, 3, 8, w / 2 + 10, towerH + 1.5, 0, mGlass, { cast: true });
  k.makeBox(g, 8, 0.5, 8, w / 2 + 10, towerH + 3.25, 0, mRoof, { cast: true });
  k.makeBox(g, 0.2, 8, 0.2, w / 2 + 10, towerH + 7, 0, k.resolveMat('steelBeam'), { cast: true });
  k.makeMesh(g, new T.SphereGeometry(0.3, 8, 6), mBlue, w / 2 + 10, towerH + 11, 0, { cast: false });

  // Baggage handling wing + roller doors
  k.makeBox(g, 30, 8, 20, -w / 2 - 15, 4, d / 2 + 10, mMetal, { cast: true });
  for (let i = 0; i < 4; i++) {
    batches.frame.add(-w / 2 - 25 + i * 6, 2.5, d / 2 + 20.05, 4, 5, 0.2);
  }
  flushFacadeBatches(g, batches);

  // Parking lot & batched parking lines
  k.makeBox(g, 80, 0.1, 50, 0, 0.05, -d / 2 - 40, k.resolveMat('jpAsphalt'), { recv: true });
  const lineBatch = createBatcher(k, mYellow);
  for (let i = 0; i < 20; i++) {
    lineBatch.add(-38 + i * 4, 0.08, -d / 2 - 40, 0.15, 0.04, 46);
  }
  lineBatch.flush(g, { cast: false });

  // Windsock
  k.makeBox(g, 0.15, 6, 0.15, w / 2 + 20, 3, d / 2 + 15, k.resolveMat('steelBeam'), { cast: true });
  k.makeMesh(g, new T.ConeGeometry(0.8, 3, 8), mYellow, w / 2 + 20, 6, d / 2 + 15, { cast: true, r: [-Math.PI / 2, 0, 0] });

  pushLocalBoxCollider(k, ctx, 10, 0, h + 5, 10, w / 2 + 10, d / 2 + 10, 'airstrip_terminal', true);
  return { object: g, boxes: ctx.boxes };
}

// 7. Helipad
export function helipad(row, k) {
  const { s = 1, name, lit = true } = row;
  const ctx = initPrefab(row, k, name || 'Helipad');
  const { g } = ctx;

  const size = 12 * s;
  const mSurface = k.resolveMat('helipadSurface');
  const mMark = k.resolveMat('helipadMark');
  const mGreen = k.resolveMat('neonGreen');

  k.makeBox(g, size, 0.2, size, 0, 0.1, 0, mSurface, { recv: true, cast: true });
  k.makeBox(g, size * 0.7, 0.15, size * 0.1, 0, 0.18, 0, mMark, { cast: false });
  k.makeBox(g, size * 0.1, 0.15, size * 0.5, -size * 0.3, 0.18, 0, mMark, { cast: false });
  k.makeBox(g, size * 0.1, 0.15, size * 0.5, size * 0.3, 0.18, 0, mMark, { cast: false });

  const greenBatch = createBatcher(k, mGreen);
  const blueBatch = createBatcher(k, k.resolveMat('neonBlue'));
  const whiteBatch = createBatcher(k, k.resolveMat('neonWhite'));

  if (lit) {
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const lx = Math.cos(angle) * (size / 2 + 0.5);
      const lz = Math.sin(angle) * (size / 2 + 0.5);
      const target = i % 4 === 0 ? blueBatch : (i % 2 === 0 ? greenBatch : whiteBatch);
      target.add(lx, 0.2, lz, 0.4, 0.4, 0.4);
    }
  }
  for (let i = 0; i < 5; i++) {
    const dz = -(size / 2 + 2 + i * 4);
    greenBatch.add(0, 0.15, dz, 3, 0.3, 0.3);
    greenBatch.add(0, 0.15, -dz, 3, 0.3, 0.3);
  }
  greenBatch.flush(g, { cast: false });
  blueBatch.flush(g, { cast: false });
  whiteBatch.flush(g, { cast: false });

  // Fire-fighting equipment box
  k.makeBox(g, 3, 2, 2, size / 2 + 3, 1, size / 2 + 3, k.resolveMat('steelPainted'), { cast: true });
  k.makeBox(g, 0.5, 1.5, 0.5, size / 2 + 4, 1.75, size / 2 + 3.5, mMark, { cast: true });

  pushLocalBoxCollider(k, ctx, 0, 0, 1, 0, size / 2 + 2, size / 2 + 2, 'helipad', true);
  return { object: g, boxes: ctx.boxes };
}

// 8. Hangar
export function tokyo_hangar(row, k) {
  const { w = 40, d = 50, h = 15, name, doors = 2 } = row;
  const ctx = initPrefab(row, k, name || 'Hangar');
  const { g } = ctx;

  const mConcrete = k.resolveMat('jpConcreteDark');
  const mMetal = k.resolveMat('hangarDoor');
  const mFrame = k.resolveMat('steelBeam');
  const mRoof = k.resolveMat('roofMetal');
  const mYellow = k.resolveMat('neonYellow');

  const frameBatch = createBatcher(k, mFrame);
  const batches = createFacadeBatches(k);

  k.makeBox(g, w, 0.5, d, 0, 0.25, 0, mConcrete, { recv: true, cast: true });

  // Steel frame bays
  const bayW = w / 4;
  for (let i = 0; i <= 4; i++) {
    const fx = -w / 2 + i * bayW;
    frameBatch.add(fx, h / 2, -d / 2, 0.6, h, 0.6);
    frameBatch.add(fx, h / 2, d / 2, 0.6, h, 0.6);
    if (i < 4) {
      frameBatch.add(fx + bayW / 2, h, -d / 2, bayW, 0.6, 0.6);
      frameBatch.add(fx + bayW / 2, h, d / 2, bayW, 0.6, 0.6);
      frameBatch.add(fx + bayW / 2, h / 2, 0, bayW * 1.35, 0.3, 0.3, 0);
    }
  }
  frameBatch.add(0, h, -d / 2, w, 0.6, 0.6);
  frameBatch.add(0, h, d / 2, w, 0.6, 0.6);
  frameBatch.add(0, h - 0.5, d / 2, w, 1, 0.3);

  // Roof & exterior corrugated walls
  k.makeBox(g, w + 2, 0.4, d + 2, 0, h + 0.2, 0, mRoof, { cast: true });
  k.makeBox(g, w, h, 0.3, 0, h / 2, -d / 2, mMetal, { cast: true });
  k.makeBox(g, 0.3, h, d, -w / 2, h / 2, 0, mMetal, { cast: true });
  k.makeBox(g, 0.3, h, d, w / 2, h / 2, 0, mMetal, { cast: true });

  // Sliding hangar doors & apron markings
  const doorW = (w - 4) / doors;
  k.makeBox(g, w + 10, 0.05, 20, 0, 0.275, d / 2 + 10, mYellow, { recv: true });
  for (let i = 0; i < doors; i++) {
    const dx = -w / 2 + 2 + i * doorW + doorW / 2;
    k.makeBox(g, doorW - 0.3, h - 1, 0.3, dx, (h - 1) / 2 + 0.5, d / 2, mMetal, { cast: true });
    frameBatch.add(dx, h + 0.25, d / 2, doorW, 0.5, 0.5);
    k.makeBox(g, doorW * 0.85, 0.1, 10, dx, 0.3, d / 2 + 5, mYellow, { recv: true });
  }
  frameBatch.flush(g, { cast: true });

  // Side office annex + 4-sided batched windows
  k.makeBox(g, 12, 8, 10, -w / 2 - 6, 4, -d / 2 + 5, mConcrete, { cast: true });
  addBuildingWalls(k, batches, -w / 2 - 6, 4, -d / 2 + 5, 12, 6, 10, 2.0, 2.0, true);
  flushFacadeBatches(g, batches);

  for (let i = 0; i < 4; i++) {
    k.makeBox(g, 0.5, 0.5, 0.5, -w / 2 + (i + 0.5) * bayW, h + 0.5, -d / 2 - 1, k.resolveMat('lightHead'), { cast: false });
  }

  pushLocalBoxCollider(k, ctx, 0, 0, h + 1, 5, w / 2, d / 2 + 5, 'hangar', true);
  return { object: g, boxes: ctx.boxes };
}

// 9. Konbini (Japanese Convenience Store)
export function konbini(row, k) {
  const { w = 12, d = 18, h = 6, name, brand = '7' } = row;
  const ctx = initPrefab(row, k, name || 'Konbini');
  const { g } = ctx;

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mFrame = k.resolveMat('aluminum');
  const batches = createFacadeBatches(k);

  // Store shell + batched front/side windows
  k.makeBox(g, w, h, d, 0, h / 2, 0, mConcrete, { cast: true });
  addWindowWall(k, batches, 0, h / 2, d / 2, w - 1, h - 1, Math.floor(w / 1.5), Math.floor(h / 1.5), true, 0);
  addWindowWall(k, batches, w / 2, h / 2, 0, d - 2, h - 1, Math.floor(d / 1.8), Math.floor(h / 1.5), true, Math.PI / 2);
  addWindowWall(k, batches, -w / 2, h / 2, 0, d - 2, h - 1, Math.floor(d / 1.8), Math.floor(h / 1.5), true, -Math.PI / 2);

  // Roof & batched AC units
  k.makeBox(g, w + 1, 0.3, d + 1, 0, h + 0.15, 0, k.resolveMat('roofMembrane'), { cast: true });
  for (const sx of [-1, 1]) {
    batches.unit.add(sx * (w / 2 - 1.5), h + 0.8, 0, 2, 1, 3);
  }
  flushFacadeBatches(g, batches);

  // Grounded pole sign attached to konbini group (local y = 0)
  konbiniSign(k, g, 0, h + 3.2, d / 2 + 2, brand, 0);

  // Entrance vestibule & sliding doors
  k.makeBox(g, 4, 3, 2, 0, 1.5, d / 2 + 1, mGlass, { cast: true });
  k.makeBox(g, 2.5, 2.2, 0.1, 0, 1.1, d / 2 + 2, mFrame, { cast: true });

  // Parking bay & lines
  k.makeBox(g, w + 4, 0.1, 8, 0, 0.05, d / 2 + 5, k.resolveMat('jpAsphalt'), { recv: true });
  const lineBatch = createBatcher(k, k.resolveMat('neonYellow'));
  for (let i = 0; i < 3; i++) {
    lineBatch.add(-w / 2 - 1 + (i + 0.5) * (w + 2) / 3, 0.08, d / 2 + 5, 0.1, 0.04, 5);
  }
  lineBatch.flush(g, { cast: false });

  // Grounded vending machines, recycling bin & ATM corner
  vendingMachine(k, g, w / 2 + 1.2, 0, d / 2 + 1, -Math.PI / 2, 'neonBlue');
  vendingMachine(k, g, w / 2 + 1.2, 0, d / 2 + 2.4, -Math.PI / 2, 'neonRed');
  k.makeBox(g, 3, 1.5, 2, -w / 2 - 2, 0.75, -d / 2 - 1, k.resolveMat('steelPainted'), { cast: true });
  k.makeBox(g, 1.5, 2, 1, w / 2 - 0.75, 1, d / 2 - 1, k.resolveMat('steelPainted'), { cast: true });
  k.makeBox(g, 1, 1.2, 0.1, w / 2 - 0.75, 1.6, d / 2 - 1.05, k.resolveMat('neonBlue'), { cast: false });

  pushLocalBoxCollider(k, ctx, 0, 0, h + 1, 3, w / 2, d / 2 + 3, 'konbini', true);
  return { object: g, boxes: ctx.boxes };
}

// 10. Neon Sign Prop
export function prop_neon_sign(row, k) {
  const { w = 4, h = 2, color = 'neonPink', text = '', name, y = 3 } = row;
  const ctx = initPrefab(row, k, name || 'Neon Sign');
  const { g } = ctx;

  const baseH = Math.max(0, y);
  const signCenterY = baseH + h / 2;
  const topY = baseH + h;
  const mFrame = k.resolveMat('signFrame');

  // Local-coordinate support post & brackets grounded at y = 0
  const postH = Math.max(topY * 0.9, baseH + h * 0.8);
  k.makeBox(g, 0.28, postH, 0.28, 0, postH / 2, -0.55, mFrame, { cast: true });
  k.makeBox(g, 0.24, 0.24, 0.55, 0, baseH + h * 0.25, -0.28, mFrame, { cast: true });
  k.makeBox(g, 0.24, 0.24, 0.55, 0, baseH + h * 0.75, -0.28, mFrame, { cast: true });

  // Cached Japanese canvas / emissive neon sign face attached to g
  const label = text || JP_DEFAULT_SIGNS[Math.floor(k.rng() * JP_DEFAULT_SIGNS.length)];
  neonSignPanel(k, g, 0, signCenterY, 0, w, h, color, label, 0);

  pushLocalBoxCollider(k, ctx, 0, 0, postH, -0.55, 0.2, 0.2, 'neon_sign_post', false);
  pushLocalBoxCollider(k, ctx, 0, baseH, topY, 0, w / 2 + 0.15, 0.2, 'neon_sign', false);
  return { object: g, boxes: ctx.boxes };
}

// 11. Traffic Light Prop
export function prop_traffic_light(row, k) {
  const ctx = initPrefab(row, k, row.name || 'Traffic Light');
  trafficLight(k, ctx.g, 0, 0, 0, 0);
  pushLocalBoxCollider(k, ctx, 0, 0, 5.4, 0, 0.4, 0.4, 'traffic_light', false);
  return { object: ctx.g, boxes: ctx.boxes };
}

// 12. Street Light Prop
export function prop_street_light(row, k) {
  const { h = 10, style = 'modern', name } = row;
  const ctx = initPrefab(row, k, name || 'Street Light');
  streetLight(k, ctx.g, 0, 0, 0, h, 0, style);
  pushLocalBoxCollider(k, ctx, 0, 0, h, 0, 0.3, 0.3, 'street_light', false);
  return { object: ctx.g, boxes: ctx.boxes };
}

// 13. Vending Machine Row
export function vending_row(row, k) {
  const { count = 5, spacing = 1.2, name } = row;
  const ctx = initPrefab(row, k, name || 'Vending Row');
  const { g } = ctx;

  const accents = ['neonBlue', 'neonRed', 'neonGreen', 'neonYellow'];
  const postBatch = createBatcher(k, k.resolveMat('steelBeam'));
  const lampBatch = createBatcher(k, k.resolveMat('neonYellow'));

  for (let i = 0; i < count; i++) {
    const vx = (i - (count - 1) / 2) * spacing;
    vendingMachine(k, g, vx, 0, 0, 0, accents[i % accents.length]);
    postBatch.add(vx, 1.15, -0.55, 0.1, 2.3, 0.1);
    lampBatch.add(vx, 2.22, 0.1, 0.32, 0.08, 0.22);
  }
  k.makeBox(g, count * spacing + 0.8, 0.16, 1.4, 0, 2.34, 0, k.resolveMat('steelPainted'), { cast: true });
  postBatch.flush(g, { cast: true });
  lampBatch.flush(g, { cast: false });

  pushLocalBoxCollider(k, ctx, 0, 0, 2.45, 0, count * spacing / 2 + 0.5, 0.8, 'vending_row', true);
  return { object: g, boxes: ctx.boxes };
}

// 14. Pedestrian Bridge
export function pedestrian_bridge(row, k) {
  const { w = 6, d = 20, h = 6, name, enclosed = true } = row;
  const ctx = initPrefab(row, k, name || 'Pedestrian Bridge');
  const { g } = ctx;

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const mSteel = k.resolveMat('steelBeam');
  const mTile = k.resolveMat('tileDark');

  // Support piers grounded at local y = 0 up to deck height h
  const pierX = Math.max(0.5, w / 2 - 0.75);
  for (const sz of [-1, 1]) {
    const bz = sz * (d / 2 - 0.75);
    k.makeBox(g, 1.2, h, 1.2, -pierX, h / 2, bz, mConcrete, { cast: true });
    k.makeBox(g, 1.2, h, 1.2, pierX, h / 2, bz, mConcrete, { cast: true });
  }

  // Deck & tactile approach strips
  k.makeBox(g, w, 0.4, d, 0, h + 0.2, 0, mConcrete, { cast: true, recv: true });
  k.makeBox(g, w - 0.6, 0.08, d - 0.4, 0, h + 0.44, 0, mTile, { recv: true });
  k.makeBox(g, w - 0.6, 0.08, 0.6, 0, h + 0.48, -d / 2 + 0.3, k.resolveMat('tactilePaving'), { recv: true });
  k.makeBox(g, w - 0.6, 0.08, 0.6, 0, h + 0.48, d / 2 - 0.3, k.resolveMat('tactilePaving'), { recv: true });

  if (enclosed) {
    const wallH = 2.6;
    const wallY = h + 0.4 + wallH / 2;
    k.makeBox(g, 0.16, wallH, d, -w / 2 + 0.2, wallY, 0, mGlass, { cast: true });
    k.makeBox(g, 0.16, wallH, d, w / 2 - 0.2, wallY, 0, mGlass, { cast: true });
    k.makeBox(g, w, 0.28, d, 0, h + 0.4 + wallH + 0.14, 0, k.resolveMat('roofMetal'), { cast: true });
    for (let i = 0; i < 4; i++) {
      const lz = -d / 2 + (i + 0.5) * (d / 4);
      k.makeBox(g, w - 1.4, 0.14, 0.18, 0, h + 0.4 + wallH - 0.08, lz, k.resolveMat('neonYellow'), { cast: false });
    }
  } else {
    k.makeBox(g, 0.12, 1.2, d, -w / 2 + 0.2, h + 1.0, 0, mSteel, { cast: true });
    k.makeBox(g, 0.12, 1.2, d, w / 2 - 0.2, h + 1.0, 0, mSteel, { cast: true });
    for (let i = 0; i < 4; i++) {
      const lz = -d / 2 + (i + 0.5) * (d / 4);
      k.makeBox(g, 0.12, 2.8, 0.12, w / 2 - 0.2, h + 1.8, lz, mSteel, { cast: true });
      k.makeBox(g, 0.36, 0.24, 0.36, w / 2 - 0.2, h + 3.2, lz, k.resolveMat('lightHead'), { cast: false });
    }
  }

  // Batched staircases ascending from ground (y = 0) to deck (y = h) at both ends
  const stepRise = 0.3;
  const stepRun = 0.45;
  const steps = Math.max(1, Math.floor(h / stepRise));
  const stairBatch = createBatcher(k, mConcrete);
  for (const sz of [-1, 1]) {
    for (let i = 0; i < steps; i++) {
      const sy = (i + 0.5) * stepRise;
      const distFromEnd = (steps - i - 0.5) * stepRun;
      stairBatch.add(0, sy, sz * (d / 2 + distFromEnd), w - 0.8, stepRise, stepRun + 0.05);
    }
  }
  stairBatch.flush(g, { cast: true, recv: true });

  pushLocalBoxCollider(k, ctx, 0, h, h + 0.45, 0, w / 2, d / 2, 'pedestrian_bridge', true);
  return { object: g, boxes: ctx.boxes };
}

// 15. Elevated Walkway (building-to-building skybridge)
export function elevated_walkway(row, k) {
  const { w = 4, d = 30, h = 10, name } = row;
  const ctx = initPrefab(row, k, name || 'Elevated Walkway');
  const { g } = ctx;

  const mConcrete = k.resolveMat('concreteLight');
  const mGlass = k.resolveMat('glassCurtain');
  const colBatch = createBatcher(k, mConcrete);

  const supports = Math.max(1, Math.ceil(d / 6));
  for (let i = 0; i <= supports; i++) {
    const sz = -d / 2 + (i * d) / supports;
    colBatch.add(-w / 2 + 0.4, h / 2, sz, 0.7, h, 0.7);
    colBatch.add(w / 2 - 0.4, h / 2, sz, 0.7, h, 0.7);
  }
  colBatch.flush(g, { cast: true });

  // Deck, glass side enclosure, roof & interior lights
  k.makeBox(g, w, 0.3, d, 0, h + 0.15, 0, mConcrete, { cast: true, recv: true });
  k.makeBox(g, w - 0.4, 0.08, d - 0.2, 0, h + 0.34, 0, k.resolveMat('tileDark'), { recv: true });
  k.makeBox(g, 0.16, 2.5, d, -w / 2 + 0.15, h + 1.55, 0, mGlass, { cast: true });
  k.makeBox(g, 0.16, 2.5, d, w / 2 - 0.15, h + 1.55, 0, mGlass, { cast: true });
  k.makeBox(g, w + 0.4, 0.22, d + 0.4, 0, h + 2.91, 0, k.resolveMat('roofMetal'), { cast: true });

  const lightCount = Math.max(1, Math.ceil(d / 5));
  for (let i = 0; i < lightCount; i++) {
    const lz = -d / 2 + (i + 0.5) * (d / lightCount);
    k.makeBox(g, w - 1, 0.14, 0.16, 0, h + 2.74, lz, k.resolveMat('neonYellow'), { cast: false });
  }

  pushLocalBoxCollider(k, ctx, 0, h, h + 3.0, 0, w / 2, d / 2, 'elevated_walkway', true);
  return { object: g, boxes: ctx.boxes };
}

// 16. Power Substation
export function power_substation(row, k) {
  const { w = 20, d = 30, name } = row;
  const ctx = initPrefab(row, k, name || 'Power Substation');
  const { g } = ctx;

  const mConcrete = k.resolveMat('jpConcreteDark');
  const mSteel = k.resolveMat('steelBeam');
  const mPainted = k.resolveMat('steelPainted');
  const mFence = k.resolveMat('chainLink');

  const txBatch = createBatcher(k, mPainted);
  const dangerBatch = createBatcher(k, k.resolveMat('neonRed'));
  const towerBatch = createBatcher(k, mSteel);
  const insBatch = createBatcher(k, k.resolveMat('white'));
  const batches = createFacadeBatches(k);

  // Gravel pad & perimeter fence
  k.makeBox(g, w - 0.4, 0.2, d - 0.4, 0, 0.1, 0, k.resolveMat('gravel'), { recv: true });
  k.makeBox(g, w, 3, 0.1, 0, 1.5, -d / 2, mFence, { cast: true });
  k.makeBox(g, w, 3, 0.1, 0, 1.5, d / 2, mFence, { cast: true });
  k.makeBox(g, 0.1, 3, d, -w / 2, 1.5, 0, mFence, { cast: true });
  k.makeBox(g, 0.1, 3, d, w / 2, 1.5, 0, mFence, { cast: true });
  k.makeBox(g, 4, 3, 0.14, 0, 1.5, -d / 2 - 0.02, mPainted, { cast: true });

  // Batched transformer units, cooling fins & warning plates
  const txCount = 4;
  for (let i = 0; i < txCount; i++) {
    const tx = -w / 2 + 3 + (i * (w - 6)) / Math.max(1, txCount - 1);
    for (let j = 0; j < 2; j++) {
      const tz = -d / 2 + 5 + j * (d - 12);
      txBatch.add(tx, 1.35, tz, 2.8, 2.5, 2.8);
      for (let f = 0; f < 5; f++) {
        txBatch.add(tx, 0.6 + f * 0.4, tz + 1.5, 2.4, 0.1, 0.28);
      }
      dangerBatch.add(tx, 2.1, tz + 1.66, 0.9, 0.45, 0.05);
    }
  }

  // High-voltage gantry towers & ceramic insulators
  for (let i = 0; i < 3; i++) {
    const tx = -w / 2 + 2.5 + (i * (w - 5)) / 2;
    for (const sz of [-1, 1]) {
      const tz = sz * (d / 2 - 1.5);
      towerBatch.add(tx, 7.5, tz, 0.5, 15, 0.5);
      towerBatch.add(tx, 12, tz, 4, 0.3, 0.3);
      towerBatch.add(tx, 8, tz, 4, 0.3, 0.3);
      for (let ins = 0; ins < 3; ins++) {
        insBatch.add(tx + (ins - 1) * 1.5, 11.2, tz, 0.22, 1.4, 0.22);
      }
    }
  }

  // Control building
  k.makeBox(g, 6, 4, 6, w / 2 - 3.5, 2, d / 2 - 3.5, mConcrete, { cast: true });
  addBuildingWalls(k, batches, w / 2 - 3.5, 2, d / 2 - 3.5, 6, 2.6, 6, 2.0, 2.6, true);

  txBatch.flush(g, { cast: true });
  dangerBatch.flush(g, { cast: false });
  towerBatch.flush(g, { cast: true });
  insBatch.flush(g, { cast: true });
  flushFacadeBatches(g, batches);

  pushLocalBoxCollider(k, ctx, 0, 0, 15, 0, w / 2, d / 2, 'power_substation', false);
  return { object: g, boxes: ctx.boxes };
}

// Export all builders
export const TOKYO_BUILDERS = {
  tokyo_tower,
  tokyo_tower_block,
  scramble_crossing,
  department_store,
  train_station,
  airstrip_terminal,
  helipad,
  tokyo_hangar,
  konbini,
  prop_neon_sign,
  prop_traffic_light,
  prop_street_light,
  vending_row,
  pedestrian_bridge,
  elevated_walkway,
  power_substation
};

export default TOKYO_BUILDERS;