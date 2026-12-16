// =============================================================================
// worldGenCities.js — procedural, ZONED city layouts for Sunnyvale and Los Aura.
//
// Nothing here is scattered at random: every block gets an archetype from a zoning
// rule (distance to the civic core, arterial frontage, proximity to water / freeway /
// airport) and each archetype lays its buildings out against the street frontage the
// way real lots work (front doors on the street, parking behind, greenbelts between).
// =============================================================================
import { addZone } from './worldPlan.js';
import { HOUSE_PALETTE } from './worldObjects/cityKitData.js';

function mk(seed) {
  let t = seed >>> 0;
  return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const pick = (r, a) => a[Math.floor(r() * a.length) % a.length];
const r1 = (v) => Math.round(v * 10) / 10;
const PI = Math.PI;

const SIDEWALK = 0xb7bcc3, LAWN = 0x6a9a4a, ASPHALT = 0x3a414c, CONCRETE = 0xa8adb3, PAVER = 0xc2b59b;
const WALLS_BRICK = [0xa55a3c, 0x9a4f35, 0xb0623f, 0x8e5a44];
const WALLS_STUCCO = [0xe2d3b4, 0xd8c7a3, 0xe8dcc8, 0xcfb99a, 0xd7e0e4];
const WALLS_MOD = [0xdfe3e6, 0xcfd6dc, 0xe9e2d6, 0xb8c4cf];
const AWNINGS = [0xb91c1c, 0x1d4ed8, 0x15803d, 0xb45309, 0x7e22ce, 0x0e7490];

class Out {
  constructor(prefix) { this.prefix = prefix; this.rows = []; this.n = 0; }
  id(kind) { return `${this.prefix}/n_${kind}_${this.n++}`; }
  add(row) { this.rows.push(row); return row; }
  lot(x, z, w, d, color, top, extra = {}) {
    return this.add({ id: this.id('lot'), prefab: 'lot', at: [r1(x), r1(z)], w: r1(w), d: r1(d), color, y: Math.round(top * 100) / 100, h: 0.14, validate: false, ...extra });
  }
  bld(prefab, x, z, top, o) { return this.add({ id: this.id(prefab.replace('bld_', '')), prefab, at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, validate: false, ...o }); }
  tree(x, z, top, variant) { return this.add({ id: this.id('tree'), prefab: 'prop_tree', at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, variant, s: 0.85, validate: false }); }
  lamp(x, z, top) { return this.add({ id: this.id('lamp'), prefab: 'prop_lamppost', at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, validate: false }); }
  bench(x, z, top, ry = 0) { return this.add({ id: this.id('bench'), prefab: 'prop_bench', at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, ry, validate: false }); }
}

// ----------------------------------------------------------------------------- block archetypes
// c = { o, x, z, w, d, top (sidewalk top), rng, dens (0 = core .. 1 = outskirts) }
// North-half buildings face +z (ry 0); south-half buildings face -z (ry PI).
const A = {
  houses(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const lt = top + 0.03;
    const belt = d > 50 ? d * 0.26 : 0;
    const depth = (d - belt) / 2;
    const n = Math.max(2, Math.floor(w / 12));
    for (const side of [1, -1]) {
      const cz = z + side * (belt / 2 + depth / 2);
      o.lot(x, cz, w - 1.2, depth - 1, LAWN, lt);
      const hd = Math.min(10.5, depth - 6);
      for (let i = 0; i < n; i++) {
        const hx = x - w / 2 + (i + 0.5) * (w / n);
        const hw = Math.min(10.8, w / n - 2.2);
        o.bld('bld_house', hx, z + side * (belt / 2 + depth - 3.4 - hd / 2), lt, {
          w: r1(hw), d: r1(hd), floors: rng() < 0.35 ? 2 : 1, wall: pick(rng, HOUSE_PALETTE.walls), roof: pick(rng, HOUSE_PALETTE.roofs),
          variant: rng() < 0.12 ? 'flat' : rng() < 0.3 ? 'hip' : 'gable', garage: rng() < 0.6, ry: side > 0 ? 0 : PI
        });
        if (rng() < 0.55) o.tree(hx + (rng() - 0.5) * 3, z + side * (belt / 2 + depth - 1.4), lt, pick(rng, ['oak', 'birch']));
      }
    }
    if (belt) {
      o.lot(x, z, w - 1.2, belt - 1, 0x5d8f45, lt);
      o.lot(x, z, w - 6, 2.4, PAVER, lt + 0.02);
      for (let i = 0; i < 4; i++) o.tree(x - w / 2 + 8 + i * (w - 16) / 3, z + (i % 2 ? 3 : -3), lt, 'oak');
    }
  },
  rowhouses(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const n = Math.max(3, Math.floor(w / 6.4)), hw = w / n;
    const wall = pick(rng, [...WALLS_BRICK, ...WALLS_STUCCO]);
    const hd = Math.min(12, d / 2 - 2.5);
    for (const side of [1, -1]) {
      for (let i = 0; i < n; i++) {
        o.bld('bld_house', x - w / 2 + (i + 0.5) * hw, z + side * (d / 2 - hd / 2 - 1.2), top + 0.03, {
          w: r1(hw - 0.15), d: r1(hd), floors: 3, wall: rng() < 0.7 ? wall : pick(rng, [...WALLS_BRICK, ...WALLS_STUCCO]),
          roof: pick(rng, HOUSE_PALETTE.roofs), variant: 'flat', ry: side > 0 ? 0 : PI
        });
      }
    }
    for (let i = 0; i < 3; i++) o.tree(x - w / 2 + 4 + i * (w - 8) / 2, z + d / 2 + 0.2, top, 'birch');
    o.lot(x, z, w - 1, 2.6, ASPHALT, top + 0.02);
  },
  midrise(c) {
    const { o, x, z, w, d, top, rng, dens } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const style = pick(rng, ['brick', 'brick', 'stucco', 'concrete']);
    const wallSet = style === 'brick' ? WALLS_BRICK : style === 'stucco' ? WALLS_STUCCO : [0xb9bcc0, 0xaeb3b9];
    const bd = Math.min(16, d / 2 - 1.5), awn = pick(rng, AWNINGS);
    for (const side of [1, -1]) {
      o.bld('bld_block', x, z + side * (d / 2 - bd / 2 - 0.8), top + 0.03, {
        w: r1(w - 2.5), d: r1(bd), floors: Math.max(3, Math.round(3 + (1 - dens) * 4 + rng() * 2)), style, wall: pick(rng, wallSet), awning: awn,
        ry: side > 0 ? 0 : PI
      });
    }
    o.lot(x, z, w - 4, 2.2, ASPHALT, top + 0.02);
  },
  apartments(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z - d / 2 + 5, w - 1, 9, CONCRETE, top + 0.03, { lines: true });
    const bd = d - 14;
    o.bld('bld_block', x, z + d / 2 - bd / 2 - 0.6, top + 0.03, {
      w: r1(w - 3), d: r1(bd), floors: Math.round(5 + rng() * 4), style: pick(rng, ['modern', 'modern', 'concrete']),
      wall: pick(rng, WALLS_MOD), ground: 'lobby', ry: 0
    });
    for (let i = 0; i < 3; i++) o.tree(x - w / 2 + 3 + i * (w - 6) / 2, z - d / 2 + 11, top + 0.03, 'oak');
  },
  strip(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const pd = d - 15;
    o.lot(x, z + d / 2 - pd / 2 - 0.5, w - 1, pd, CONCRETE, top + 0.03, { lines: true });
    o.bld('bld_strip', x, z - d / 2 + 7.5, top + 0.03, { w: r1(w - 3), d: 12, wall: pick(rng, WALLS_STUCCO), ry: 0 });
    o.tree(x - w / 2 + 2, z + d / 2 - 1.5, top + 0.03, 'oak'); o.tree(x + w / 2 - 2, z + d / 2 - 1.5, top + 0.03, 'oak');
  },
  bigbox(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const sd = d * 0.3, pd = d - sd - 4;
    o.lot(x, z + d / 2 - pd / 2 - 0.5, w - 1, pd, CONCRETE, top + 0.03, { lines: true });
    o.bld('bld_warehouse', x, z - d / 2 + sd / 2 + 1.2, top + 0.03, { w: r1(w - 4), d: r1(sd), h: 9, wall: pick(rng, [0xcbd5e1, 0xe5e7eb, 0xc7d2dd]), doors: 2, store: true, ry: 0 });
    for (let i = 0; i < 6; i++) o.tree(x - w / 2 + 4 + i * (w - 8) / 5, z + d / 2 - 1.2, top + 0.03, 'oak');
  },
  park(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, 0x4f8f3f, top + 0.03);
    o.lot(x, z, 3, d - 2, PAVER, top + 0.05); o.lot(x, z, w - 2, 3, PAVER, top + 0.05);
    o.lot(x, z, 9, 9, 0x5aa0b8, top + 0.07);
    for (let i = 0; i < 9; i++) o.tree(x + (rng() - 0.5) * (w - 6), z + (rng() - 0.5) * (d - 6), top + 0.03, pick(rng, ['oak', 'oak', 'birch']));
    o.bench(x - 6, z + 3.2, top + 0.05, 0); o.bench(x + 6, z - 3.2, top + 0.05, PI);
  },
  school(c) {
    const { o, x, z, w, d, top } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z - d * 0.22, w - 1, d * 0.5, 0x5f9a45, top + 0.03);
    o.lot(x, z - d * 0.22, w - 10, d * 0.38, 0xb4543a, top + 0.05);
    o.lot(x, z - d * 0.22, w - 16, d * 0.28, 0x5f9a45, top + 0.07);
    o.lot(x, z + d * 0.3, w - 1, d * 0.38, ASPHALT, top + 0.03);
    o.bld('bld_block', x, z + d * 0.33, top + 0.1, { w: r1(w - 5), d: 13, floors: 2, style: 'brick', wall: 0xb0623f, awning: false, ground: 'lobby', ry: 0 });
  },
  civic(c) {
    const { o, x, z, w, d, top } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, LAWN, top + 0.03);
    o.lot(x, z + d * 0.08, 6, d * 0.7, PAVER, top + 0.05);
    o.bld('bld_block', x, z - d * 0.12, top + 0.06, { w: r1(w * 0.62), d: r1(d * 0.4), floors: 3, style: 'stucco', wall: 0xece6d8, ground: 'lobby', ry: 0 });
    for (let i = 0; i < 4; i++) o.tree(x + (i % 2 ? 1 : -1) * (w / 2 - 4), z + (i < 2 ? 1 : -1) * (d / 2 - 4), top + 0.03, 'oak');
  },
  industrial(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, 0x9aa0a6, top);
    const bd = d / 2 - 2.5;
    for (const side of [1, -1]) {
      o.bld('bld_warehouse', x + (rng() - 0.5) * 2, z + side * (d / 2 - bd / 2 - 1.2), top + 0.03, {
        w: r1(w - 4 - rng() * 6), d: r1(bd), h: r1(7.5 + rng() * 4), wall: pick(rng, [0x9aa3ad, 0xa7b0b8, 0x8e99a4, 0xb08968]),
        doors: Math.max(2, Math.floor(w / 10)), ry: side > 0 ? 0 : PI
      });
    }
    o.lot(x, z, w - 2, 3.2, ASPHALT, top + 0.02);
  },
  plaza(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, PAVER, top + 0.03);
    o.lot(x, z, 10, 10, 0x4c9fb7, top + 0.06);
    for (let i = 0; i < 6; i++) o.tree(x + (i % 3 - 1) * (w / 3), z + (i < 3 ? 1 : -1) * (d / 2 - 4), top + 0.03, 'oak');
    for (const s of [-1, 1]) o.bench(x + s * 9, z, top + 0.05, s > 0 ? -PI / 2 : PI / 2);
  },
  tower(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, PAVER, top + 0.03);
    o.bld('bld_block', x, z, top + 0.06, { w: r1(w * 0.72), d: r1(d * 0.72), floors: Math.round(10 + rng() * 9), style: pick(rng, ['glass', 'glass', 'modern']), wall: pick(rng, [0x5d7f9b, 0x4b6a85, 0x6f8aa3]), ground: 'lobby', ry: 0 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) o.tree(x + sx * (w / 2 - 2.5), z + sz * (d / 2 - 2.5), top + 0.06, 'birch');
  },
  lot(c) {
    const { o, x, z, w, d, top } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top); o.lot(x, z, w - 1, d - 1, CONCRETE, top + 0.03, { lines: true });
  }
};

/** Fill a rectangular grid of blocks (z increases with j). */
function zonedGrid(o, cfg) {
  const { x0, z0, nx, nz, px, pz, road, roadTop, zone, seed, dens0 } = cfg;
  const rng = mk(hashStr(seed));
  const top = roadTop + 0.1;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * px, z = z0 + j * pz;
    const kind = zone(i, j);
    if (!kind || !A[kind]) continue;
    const c = { o, x, z, w: px - road, d: pz - road, top, rng, dens: dens0 ? Math.min(1, Math.hypot(x - dens0.x, z - dens0.z) / dens0.r) : 0.5 };
    A[kind](c);
    o.lamp(x - c.w / 2 - 1.1, z - c.d / 2 - 1.1, top); o.lamp(x + c.w / 2 + 1.1, z + c.d / 2 + 1.1, top);
  }
}
const gridRoad = (id, cfg) => {
  const { x0, z0, nx, nz, px, pz, road, roadTop } = cfg;
  const ax = [], az = [];
  for (let i = 0; i <= nx; i++) ax.push(r1(x0 - px / 2 + i * px));
  for (let j = 0; j <= nz; j++) az.push(r1(z0 - pz / 2 + j * pz));
  return {
    id, prefab: 'road_grid', at: [0, 0], top: roadTop, thick: 0.08, solid: false, tag: 'city_road', map: ['#475569', '#64748b'],
    ns: { at: ax, w: road, d: nz * pz, c: r1(z0 - pz / 2 + (nz * pz) / 2) },
    ew: { at: az, w: road, d: nx * px, c: r1(x0 - px / 2 + (nx * px) / 2) }
  };
};

// ----------------------------------------------------------------------------- SUNNYVALE (south of the civic core)
function sunnyvaleSouth() {
  const o = new Out('sv');
  const MAP = {
    '-240': ['strip', 'midrise', 'midrise', 'midrise', 'strip'],
    '-288': ['school', 'apartments', 'apartments', 'apartments', 'apartments'],
    '-336': ['rowhouses', 'rowhouses', 'park', 'rowhouses', 'rowhouses'],
    '-384': ['strip', 'midrise', 'plaza', 'midrise', 'strip'],
    '-432': ['houses', 'houses', 'houses', 'civic', 'houses'],
    '-480': ['houses', 'houses', 'park', 'houses', 'houses'],
    '-528': ['industrial', 'industrial', 'industrial', 'industrial', 'industrial']
  };
  const rng = mk(hashStr('svsouth'));
  const top = 0.18;
  for (const [zs, row] of Object.entries(MAP)) {
    const bz = Number(zs);
    row.forEach((kind, i) => {
      const bx = -96 + i * 48;
      A[kind]({ o, x: bx, z: bz, w: 36, d: 36, top, rng, dens: Math.min(1, (-bz - 192) / 340) });
      o.lamp(bx - 19.5, bz - 19.5, top); o.lamp(bx + 19.5, bz + 19.5, top);
    });
  }
  addZone('SOUTHGATE', -126, 126, -312, -216, 2); addZone('MARKET DISTRICT', -126, 126, -408, -312, 2);
  addZone('CEDAR HEIGHTS', -126, 126, -504, -408, 2); addZone('SUNNYVALE RAIL YARDS', -126, 126, -580, -504, 2);
  return o.rows;
}

// ----------------------------------------------------------------------------- EASTGATE (east of I-88)
function eastgate() {
  const o = new Out('eg');
  const MAP = [
    ['bigbox', 'strip', 'strip'], ['apartments', 'apartments', 'midrise'], ['houses', 'houses', 'park'],
    ['houses', 'school', 'houses'], ['industrial', 'industrial', 'industrial']
  ];
  const rng = mk(hashStr('eastgate'));
  for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) {
    const x = 254 + i * 84, z = -164 - j * 84;
    A[MAP[j][i]]({ o, x, z, w: 70, d: 70, top: 0.2, rng, dens: j / 4 });
    o.lamp(x - 37, z - 37, 0.2); o.lamp(x + 37, z + 37, 0.2);
  }
  o.add({ id: o.id('wt'), prefab: 'prop_water_tower', at: [196, -424], y: 0.02, validate: false });
  o.add({ id: o.id('silo'), prefab: 'prop_silo', at: [206, -500], y: 0.02, validate: false });
  o.add({ id: o.id('silo'), prefab: 'prop_silo', at: [206, -510], y: 0.02, validate: false });
  addZone('EASTGATE', 176, 480, -580, -105, 2);
  const roads = [
    { id: 'rd/eg_grid', prefab: 'road_grid', at: [0, 0], top: 0.1, thick: 0.08, solid: false, tag: 'city_road', map: ['#475569', '#64748b'],
      ns: { at: [212, 296, 380, 464], w: 14, d: 420, c: -332 }, ew: { at: [-122, -206, -290, -374, -458, -542], w: 14, d: 252, c: 338 } },
    { id: 'rd/eg_link', prefab: 'road_run', at: [212, -109], w: 14, d: 26, top: 0.1, thick: 0.08, solid: false }
  ];
  return { rows: o.rows, roads };
}

// ----------------------------------------------------------------------------- LOS AURA
function losAura() {
  const o = new Out('la');
  const roads = [];
  const W = { x0: -312, z0: 456, nx: 2, nz: 5, px: 52, pz: 64, road: 12, roadTop: 0.24, seed: 'wla' };
  const wz = [['houses', 'rowhouses'], ['rowhouses', 'midrise'], ['park', 'midrise'], ['houses', 'apartments'], ['houses', 'school']];
  zonedGrid(o, { ...W, zone: (i, j) => wz[j][i] });
  roads.push(gridRoad('rd/la_west', W));
  addZone('WEST LOS AURA', -345, -228, 420, 790, 2);

  const N = { x0: -84, z0: 708, nx: 5, nz: 1, px: 48, pz: 48, road: 12, roadTop: 0.24, seed: 'dtn' };
  zonedGrid(o, { ...N, zone: (i) => ['midrise', 'tower', 'plaza', 'tower', 'midrise'][i] });
  addZone('DOWNTOWN LOS AURA', -112, 130, 444, 740, 3);

  const S1 = { x0: -270, z0: 880, nx: 3, nz: 2, px: 84, pz: 84, road: 14, roadTop: 0.24, seed: 'nsub1' };
  zonedGrid(o, { ...S1, zone: (i, j) => (j === 0 && i === 1 ? 'park' : j === 1 && i === 2 ? 'school' : 'houses') });
  roads.push(gridRoad('rd/la_nsub1', S1));
  const S2 = { x0: 230, z0: 880, nx: 3, nz: 2, px: 84, pz: 84, road: 14, roadTop: 0.24, seed: 'nsub2' };
  zonedGrid(o, { ...S2, zone: (i, j) => (j === 1 && i === 1 ? 'park' : 'houses') });
  roads.push(gridRoad('rd/la_nsub2', S2));
  addZone('NORTH LOS AURA', -330, -10, 810, 1010, 2); addZone('NORTH LOS AURA', 180, 490, 810, 1010, 2);

  const E = { x0: 548, z0: 480, nx: 3, nz: 5, px: 84, pz: 84, road: 14, roadTop: 0.24, seed: 'port' };
  const ez = [['industrial', 'industrial', 'industrial'], ['industrial', 'bigbox', 'industrial'],
    ['industrial', 'industrial', 'lot'], ['strip', 'industrial', 'industrial'], ['apartments', 'apartments', 'bigbox']];
  zonedGrid(o, { ...E, zone: (i, j) => ez[j][i] });
  roads.push(gridRoad('rd/la_port', E));
  addZone('PORT OF LOS AURA', 500, 780, 430, 880, 2);
  return { rows: o.rows, roads };
}

export function genCities() {
  const sv = sunnyvaleSouth();
  const eg = eastgate();
  const la = losAura();
  return {
    ROADS: [...eg.roads, ...la.roads],
    PLACEMENTS: [...sv, ...eg.rows, ...la.rows],
    DISTRICTS: [],
    // legacy filler removed: identical one-per-block houses and trees south of the civic core
    dropIf: (r) => (r.prefab === 'house_suburban' && r.id.startsWith('sv/')) || (r.id.startsWith('sv/') && r.prefab === 'prop_tree' && r.at && r.at[1] < -216),
    districtZs: { sunnyvale: (z) => z >= -192 }
  };
}

export { Out, A, mk, hashStr, pick, r1, zonedGrid, gridRoad, SIDEWALK, LAWN, ASPHALT, CONCRETE, PAVER };
