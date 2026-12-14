// =============================================================================
// worldObjects/cityKit.js — cheap, batched building & prop prefabs for the
// procedural city / biome generators (worldGenCities.js, worldGenBiomes.js).
//
// Everything here is a DATA prefab (parts + solids) so worldkit batches it into
// InstancedMeshes: hundreds of buildings cost a handful of draw calls.
//
// Local frame: origin = centre of the footprint at ground level, +y up, front = +z.
// Rows rotate them with `ry` (multiples of PI/2 so collision boxes stay exact).
// =============================================================================
import * as THREE from 'three';
import { defineGeo, definePrefabs } from '../worldkit.js';
import { HOUSE_PALETTE } from './cityKitData.js';

// Triangular prism: ridge along z, apex at +y. Unit size, centred.
defineGeo('prism', () => {
  const p = [
    // -x slope
    [-0.5, -0.5, -0.5], [0, 0.5, -0.5], [0, 0.5, 0.5], [-0.5, -0.5, -0.5], [0, 0.5, 0.5], [-0.5, -0.5, 0.5],
    // +x slope
    [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [0, 0.5, 0.5], [0.5, -0.5, -0.5], [0, 0.5, 0.5], [0, 0.5, -0.5],
    // front / back gables
    [-0.5, -0.5, 0.5], [0, 0.5, 0.5], [0.5, -0.5, 0.5],
    [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0, 0.5, -0.5],
    // floor
    [-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5]
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3));
  g.computeVertexNormals();
  return g;
});
// Four-sided pyramid (hip roofs, thatch, huts)
defineGeo('pyr', () => new THREE.ConeGeometry(0.7071, 1, 4).rotateY(Math.PI / 4));

const GLASS = { hex: 0x24425e, metalness: 0.55, roughness: 0.18 };
const GLASS_LIT = { hex: 0x9ed0f0, metalness: 0.4, roughness: 0.2, emissive: 0x2b5f86, emissiveIntensity: 0.35 };
const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== undefined ? +v : d);
const box = (m, p, s, extra = {}) => ({ g: 'box', m, p, s, ...extra });

// ----------------------------------------------------------------------------- HOUSES
const HOUSE_WALLS = HOUSE_PALETTE.walls;
const HOUSE_ROOFS = HOUSE_PALETTE.roofs;

function windowsOnFace(parts, mat, face, nx, rows, w, h, y0, pitchY, pitchX, depth) {
  // face: 'f' (+z) | 'b' (-z) | 'l' (-x) | 'r' (+x)
  for (let r = 0; r < rows; r++) for (let i = 0; i < nx; i++) {
    const t = (i - (nx - 1) / 2) * pitchX, y = y0 + r * pitchY;
    if (face === 'f') parts.push(box(mat, [t, y, depth + 0.03], [w, h, 0.07]));
    else if (face === 'b') parts.push(box(mat, [t, y, -depth - 0.03], [w, h, 0.07]));
    else if (face === 'l') parts.push(box(mat, [-depth - 0.03, y, t], [0.07, h, w]));
    else parts.push(box(mat, [depth + 0.03, y, t], [0.07, h, w]));
  }
}

const bld_house = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'floors', 'wall', 'roof', 'variant', 'ry', 'y'],
  footprint: (r) => [num(r.w, 10), num(r.d, 9)],
  build(ctx) {
    const w = num(ctx.w, 10), d = num(ctx.d, 9), fl = num(ctx.floors, 1), H = fl * 3.0;
    const wall = ctx.wall ?? HOUSE_WALLS[0], roof = ctx.roof ?? HOUSE_ROOFS[0];
    const v = ctx.variant || 'gable';
    const parts = [], solids = [];
    parts.push(box({ hex: wall, texType: 'siding', repeatX: 3, repeatY: 2, roughness: 0.9 }, [0, H / 2, 0], [w, H, d], { cast: true }));
    parts.push(box(0x8a8478, [0, 0.12, 0], [w + 0.3, 0.24, d + 0.3]));               // foundation lip
    if (v === 'flat') {
      parts.push(box(roof, [0, H + 0.18, 0], [w + 0.5, 0.36, d + 0.5], { cast: true }));
      parts.push(box(0x2a2f36, [w * 0.18, H + 0.6, -d * 0.1], [1.4, 0.5, 1.4]));
    } else if (v === 'hip') {
      parts.push({ g: 'pyr', m: roof, p: [0, H + 1.2, 0], s: [(w + 0.9) * 1.0, 2.4, (d + 0.9) * 1.0], cast: true });
    } else {
      // gable: ridge along z when the house is wider than deep, so the long slope faces the street
      parts.push({ g: 'prism', m: roof, p: [0, H + 1.25, 0], s: [w + 0.8, 2.5, d + 0.8], cast: true });
    }
    // door + porch
    parts.push(box(0x4a2f1f, [w * 0.18, 1.05, d / 2 + 0.05], [1.0, 2.1, 0.12]));
    parts.push(box(0xd8d2c4, [w * 0.18, 0.1, d / 2 + 0.9], [2.4, 0.2, 1.7]));
    if (v !== 'flat') parts.push(box(roof, [w * 0.18, 2.75, d / 2 + 0.9], [2.6, 0.18, 1.9]));
    // windows (front pair + back + sides)
    const nxF = Math.max(2, Math.round(w / 3.6));
    for (let r = 0; r < fl; r++) {
      windowsOnFace(parts, GLASS, 'f', nxF, 1, 1.1, 1.2, 1.7 + r * 3, 0, 3.0, d / 2);
      windowsOnFace(parts, GLASS, 'b', nxF, 1, 1.1, 1.2, 1.7 + r * 3, 0, 3.0, d / 2);
      windowsOnFace(parts, GLASS, 'l', 2, 1, 1.0, 1.2, 1.7 + r * 3, 0, 3.2, w / 2);
      windowsOnFace(parts, GLASS, 'r', 2, 1, 1.0, 1.2, 1.7 + r * 3, 0, 3.2, w / 2);
    }
    if (ctx.garage) parts.push(box(0xcfcac0, [-w * 0.25, 1.2, d / 2 + 0.06], [w * 0.4, 2.4, 0.1]));
    if (v === 'gable' && w > 8) parts.push(box(0x6d3b2b, [-w * 0.28, H + 2.2, 0], [0.8, 1.8, 0.8]));  // chimney
    solids.push({ b: [-w / 2, w / 2, 0, H + 1.2, -d / 2, d / 2], tag: 'house', climb: false });
    return { parts, solids };
  }
};

// ----------------------------------------------------------------------------- MID/HIGH-RISE BLOCKS
const STYLE = {
  brick:    { tex: { texType: 'brick', repeatX: 6, repeatY: 4, roughness: 0.9 }, wall: 0xa55a3c, trim: 0xe3d9c6 },
  stucco:   { tex: { roughness: 0.95 }, wall: 0xe2d3b4, trim: 0xf4efe4 },
  concrete: { tex: { texType: 'concrete', repeatX: 6, repeatY: 4, roughness: 0.9 }, wall: 0xb9bcc0, trim: 0x8c9096 },
  glass:    { tex: { metalness: 0.5, roughness: 0.2 }, wall: 0x5d7f9b, trim: 0x2a3b4b },
  modern:   { tex: { roughness: 0.7 }, wall: 0xdfe3e6, trim: 0x2d3640 }
};
const bld_block = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'floors', 'style', 'wall', 'awning', 'ground', 'ry', 'y', 'roofKit'],
  footprint: (r) => [num(r.w, 24), num(r.d, 24)],
  build(ctx) {
    const w = num(ctx.w, 24), d = num(ctx.d, 24), fl = Math.max(2, Math.round(num(ctx.floors, 5)));
    const st = STYLE[ctx.style] || STYLE.brick;
    const wall = ctx.wall ?? st.wall;
    const gH = ctx.ground === 'lobby' ? 4.2 : 4.4, fH = 3.3;           // ground floor + upper floor heights
    const H = gH + (fl - 1) * fH;
    const parts = [], solids = [];
    const glass = ctx.style === 'glass' ? GLASS_LIT : GLASS;
    parts.push(box({ hex: wall, ...st.tex }, [0, H / 2, 0], [w, H, d], { cast: true }));
    parts.push(box(st.trim, [0, H + 0.4, 0], [w + 0.5, 0.8, d + 0.5]));               // parapet cap
    parts.push(box(st.trim, [0, gH, 0], [w + 0.25, 0.35, d + 0.25]));                  // storefront cornice
    // upper-floor windows
    const bay = ctx.style === 'glass' ? 2.2 : 3.4;
    const nx = Math.max(2, Math.floor((w - 2) / bay)), nz = Math.max(2, Math.floor((d - 2) / bay));
    const ww = ctx.style === 'glass' ? bay - 0.3 : 1.5, wh = ctx.style === 'glass' ? 2.3 : 1.7;
    for (let r = 1; r < fl; r++) {
      const y = gH + (r - 1) * fH + fH / 2 + 0.1;
      windowsOnFace(parts, glass, 'f', nx, 1, ww, wh, y, 0, bay, d / 2);
      windowsOnFace(parts, glass, 'b', nx, 1, ww, wh, y, 0, bay, d / 2);
      windowsOnFace(parts, glass, 'l', nz, 1, ww, wh, y, 0, bay, w / 2);
      windowsOnFace(parts, glass, 'r', nz, 1, ww, wh, y, 0, bay, w / 2);
    }
    // ground floor: shopfront glass band (+ awning) on the +z face, plain doors elsewhere
    const ng = Math.max(2, Math.floor((w - 2) / 5));
    for (let i = 0; i < ng; i++) {
      const x = (i - (ng - 1) / 2) * ((w - 2) / ng);
      parts.push(box({ hex: 0x1d3a52, metalness: 0.4, roughness: 0.15 }, [x, 1.9, d / 2 + 0.04], [(w - 2) / ng - 0.8, 2.8, 0.08]));
      if (ctx.awning !== false && ctx.ground !== 'lobby') parts.push(box(ctx.awning ?? 0xb91c1c, [x, 3.5, d / 2 + 0.7], [(w - 2) / ng - 0.5, 0.18, 1.4]));
    }
    parts.push(box(0x2b2f36, [0, 1.6, -d / 2 - 0.04], [Math.min(6, w * 0.4), 3.2, 0.08]));
    // roof kit
    parts.push(box(0x6b7078, [w * 0.2, H + 1.4, d * 0.15], [2.6, 1.2, 2.2]));
    if (w * d > 500) parts.push(box(0x6b7078, [-w * 0.22, H + 1.3, -d * 0.2], [3.2, 1.0, 2.6]));
    if (fl >= 6) {
      parts.push({ g: 'cyl', m: 0x7a5a3a, p: [w * 0.3, H + 3.2, -d * 0.25], s: [2.6, 3.4, 2.6] });
      parts.push({ g: 'cone', m: 0x5e4630, p: [w * 0.3, H + 5.5, -d * 0.25], s: [2.9, 1.3, 2.9] });
    }
    solids.push({ b: [-w / 2, w / 2, 0, H + 0.8, -d / 2, d / 2], tag: 'building', climb: false });
    return { parts, solids };
  }
};

// ----------------------------------------------------------------------------- WAREHOUSE / INDUSTRIAL
const bld_warehouse = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'h', 'wall', 'doors', 'ry', 'y'],
  footprint: (r) => [num(r.w, 36), num(r.d, 24)],
  build(ctx) {
    const w = num(ctx.w, 36), d = num(ctx.d, 24), h = num(ctx.h, 8.5);
    const wall = ctx.wall ?? 0x9aa3ad;
    const parts = [], solids = [];
    parts.push(box({ hex: wall, texType: 'concrete', repeatX: 8, repeatY: 2, roughness: 0.9 }, [0, h / 2, 0], [w, h, d], { cast: true }));
    parts.push({ g: 'prism', m: 0x6c7580, p: [0, h + 0.9, 0], s: [d + 0.6, 1.8, w + 0.6], ry: Math.PI / 2, cast: true });
    const n = Math.max(1, Math.floor(num(ctx.doors, Math.floor(w / 9))));
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (w / n);
      parts.push(box(0xd9a21b, [x, 2.2, d / 2 + 0.05], [4.2, 4.4, 0.12]));
      parts.push(box(0x3a3f47, [x, 4.7, d / 2 + 0.07], [4.6, 0.4, 0.14]));
    }
    for (let i = 0; i < Math.floor(w / 6); i++) parts.push(box(0x2f3944, [(i - (Math.floor(w / 6) - 1) / 2) * 6, h - 1.6, -d / 2 - 0.05], [2.2, 0.9, 0.08]));
    solids.push({ b: [-w / 2, w / 2, 0, h + 1.8, -d / 2, d / 2], tag: 'building', climb: false });
    return { parts, solids };
  }
};

// ----------------------------------------------------------------------------- STRIP MALL / SMALL RETAIL
const bld_strip = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'wall', 'awning', 'ry', 'y', 'sign'],
  footprint: (r) => [num(r.w, 40), num(r.d, 14)],
  build(ctx) {
    const w = num(ctx.w, 40), d = num(ctx.d, 14), h = 5.2;
    const parts = [], solids = [];
    parts.push(box({ hex: ctx.wall ?? 0xd8cdb8, roughness: 0.9 }, [0, h / 2, 0], [w, h, d], { cast: true }));
    parts.push(box(0x4b5563, [0, h + 0.25, 0], [w + 0.4, 0.5, d + 0.4]));
    const n = Math.max(2, Math.floor(w / 8));
    const cols = [0xb91c1c, 0x1d4ed8, 0x15803d, 0xb45309, 0x7e22ce, 0x0e7490];
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (w / n);
      parts.push(box({ hex: 0x1d3a52, metalness: 0.4, roughness: 0.15 }, [x, 1.8, d / 2 + 0.04], [w / n - 1.6, 2.7, 0.08]));
      parts.push(box(ctx.awning ?? cols[i % cols.length], [x, 3.55, d / 2 + 0.9], [w / n - 0.8, 0.18, 1.8]));
      parts.push(box(0xf1f5f9, [x, 4.5, d / 2 + 0.06], [w / n - 2.2, 0.8, 0.1]));
    }
    solids.push({ b: [-w / 2, w / 2, 0, h + 0.5, -d / 2, d / 2], tag: 'building', climb: false });
    return { parts, solids };
  }
};

// ----------------------------------------------------------------------------- GROUND "LOT" (lawn, parking, sidewalk, field)
// A flat coloured slab. Instanced, no texture dependency. y = top surface.
const lot = {
  kind: 'surface', validate: false, params: ['at', 'w', 'd', 'color', 'h', 'y', 'lines', 'solid'],
  footprint: (r) => [num(r.w, 10), num(r.d, 10)],
  build(ctx) {
    const w = num(ctx.w, 10), d = num(ctx.d, 10), h = num(ctx.h, 0.1);
    const parts = [box({ hex: ctx.color ?? 0x6b7280, roughness: 0.95 }, [0, -h / 2, 0], [w, h, d], { recv: true })];
    if (ctx.lines) {       // parking stalls: white lines every 2.8 m along x
      const n = Math.floor(w / 2.8);
      for (let i = 0; i <= n; i++) parts.push(box(0xe5e7eb, [(i - n / 2) * 2.8, 0.01, 0], [0.12, 0.02, d - 1.2]));
    }
    return { parts, solids: [] };
  }
};

// ----------------------------------------------------------------------------- DESERT
const bld_adobe = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'floors', 'wall', 'ry', 'y'],
  footprint: (r) => [num(r.w, 9), num(r.d, 8)],
  build(ctx) {
    const w = num(ctx.w, 9), d = num(ctx.d, 8), H = 3.4 * num(ctx.floors, 1);
    const wall = ctx.wall ?? 0xd5a874;
    const parts = [
      box({ hex: wall, roughness: 1 }, [0, H / 2, 0], [w, H, d], { cast: true }),
      box(wall, [0, H + 0.35, 0], [w + 0.4, 0.7, d + 0.4]),
      box(0x5b3b24, [w * 0.2, 1.1, d / 2 + 0.05], [1.0, 2.2, 0.12]),
      box(0x2f6f73, [-w * 0.25, 1.7, d / 2 + 0.05], [1.3, 1.2, 0.1])
    ];
    for (let i = 0; i < 4; i++) parts.push({ g: 'cyl', m: 0x5b3b24, p: [-w / 2 - 0.4, H - 0.4, (i - 1.5) * (d / 4)], s: [0.28, 0.9, 0.28], r: [0, 0, Math.PI / 2] });
    return { parts, solids: [{ b: [-w / 2, w / 2, 0, H + 0.7, -d / 2, d / 2], tag: 'building', climb: false }] };
  }
};
const prop_pumpjack = {
  kind: 'prop', validate: false, params: ['at', 'ry', 'y', 's'], footprint: [9, 3],
  build() {
    const parts = [
      box(0x44403c, [0, 0.3, 0], [7, 0.6, 2.2]),
      box(0x2d2926, [-0.5, 2.4, 0], [0.6, 4.4, 1.4], { r: [0, 0, 0.18] }),
      box(0xdc2626, [0, 4.6, 0], [7.4, 0.5, 0.6], { r: [0, 0, 0.1] }),
      { g: 'sphere', m: 0xdc2626, p: [3.4, 4.2, 0], s: [1.2, 1.2, 1.2] },
      box(0x2d2926, [3.2, 2.0, 0], [0.4, 3.6, 0.4], { r: [0, 0, -0.06] }),
      box(0x57534e, [-3.3, 1.5, 0], [0.2, 3.0, 0.2])
    ];
    return { parts, solids: [{ b: [-3.5, 3.5, 0, 5, -1.2, 1.2], tag: 'prop', climb: false }] };
  }
};
const prop_solar_row = {
  kind: 'prop', validate: false, params: ['at', 'n', 'ry', 'y'], footprint: (r) => [num(r.n, 8) * 3.4, 4],
  build(ctx) {
    const n = Math.max(1, num(ctx.n, 8)), parts = [], solids = [];
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * 3.4;
      parts.push(box({ hex: 0x1e3a8a, metalness: 0.6, roughness: 0.25 }, [x, 1.5, 0], [3.2, 0.1, 2.4], { r: [-0.5, 0, 0], cast: true }));
      parts.push(box(0x9ca3af, [x, 0.7, -0.5], [0.12, 1.4, 0.12]));
    }
    solids.push({ b: [-n * 1.7, n * 1.7, 0, 2.2, -1.3, 1.3], tag: 'prop', climb: false });
    return { parts, solids };
  }
};
const prop_water_tower = {
  kind: 'prop', validate: false, params: ['at', 'ry', 'y', 's'], footprint: [6, 6],
  build() {
    const parts = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(box(0x57534e, [sx * 2, 5, sz * 2], [0.35, 10, 0.35]));
    parts.push({ g: 'cyl', m: 0x9a8f7a, p: [0, 11.6, 0], s: [5.2, 4.2, 5.2], cast: true });
    parts.push({ g: 'cone', m: 0x6b5f4d, p: [0, 14.3, 0], s: [5.6, 1.6, 5.6] });
    return { parts, solids: [{ b: [-2.4, 2.4, 0, 14, -2.4, 2.4], tag: 'prop', climb: false }] };
  }
};
const prop_wind_turbine = {
  kind: 'prop', validate: false, params: ['at', 'ry', 'y', 's'], footprint: [4, 4],
  build() {
    const parts = [
      { g: 'cone', m: 0xf3f4f6, p: [0, 17, 0], s: [3.2, 34, 3.2], cast: true },
      box(0xe5e7eb, [0, 35, 0.6], [2.2, 2.2, 5]),
      box(0xf9fafb, [0, 41, 2.4], [0.5, 12, 0.3]),
      box(0xf9fafb, [-5.2, 32.6, 2.4], [0.5, 12, 0.3], { r: [0, 0, 1.05] }),
      box(0xf9fafb, [5.2, 32.6, 2.4], [0.5, 12, 0.3], { r: [0, 0, -1.05] })
    ];
    return { parts, solids: [{ b: [-1.6, 1.6, 0, 34, -1.6, 1.6], tag: 'prop', climb: false }] };
  }
};
const prop_silo = {
  kind: 'prop', validate: false, params: ['at', 'ry', 'y', 's', 'color'], footprint: [7, 7],
  build(ctx) {
    const c = ctx.color ?? 0xd1d5db;
    const parts = [{ g: 'cyl', m: c, p: [0, 7, 0], s: [6, 14, 6], cast: true }, { g: 'cone', m: 0x9ca3af, p: [0, 15, 0], s: [6.2, 2.2, 6.2] }];
    return { parts, solids: [{ b: [-3, 3, 0, 15, -3, 3], tag: 'prop', climb: false }] };
  }
};

// ----------------------------------------------------------------------------- JUNGLE / ISLAND
const bld_stilt_hut = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'ry', 'y', 'thatch'],
  footprint: (r) => [num(r.w, 6), num(r.d, 6)],
  build(ctx) {
    const w = num(ctx.w, 6), d = num(ctx.d, 6), lift = 1.8, H = 2.5;
    const parts = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push({ g: 'cyl', m: 0x5b3b24, p: [sx * (w / 2 - 0.3), lift / 2, sz * (d / 2 - 0.3)], s: [0.38, lift, 0.38] });
    parts.push(box(0x7c5a3a, [0, lift + 0.08, 0], [w + 0.6, 0.16, d + 0.6]));
    parts.push(box({ hex: 0xa07848, texType: 'wood', repeatX: 2, repeatY: 1 }, [0, lift + H / 2, 0], [w, H, d], { cast: true }));
    parts.push({ g: 'pyr', m: ctx.thatch ?? 0xb08d4f, p: [0, lift + H + 1.2, 0], s: [w * 1.5, 2.4, d * 1.5], cast: true });
    parts.push(box(0x3a2a1a, [0, lift + 1.1, d / 2 + 0.05], [1.0, 2.0, 0.1]));
    parts.push(box(0x7c5a3a, [0, 0.9, d / 2 + 1.1], [1.2, 0.12, 2.2], { r: [-0.45, 0, 0] }));
    return { parts, solids: [{ b: [-w / 2 - 0.3, w / 2 + 0.3, 0, lift + H + 2, -d / 2 - 0.3, d / 2 + 0.3], tag: 'building', climb: false }] };
  }
};
// Terraced rice paddy: shallow water tile with raised dikes (Japan)
const prop_paddy = {
  kind: 'surface', validate: false, params: ['at', 'w', 'd', 'y', 'ry', 'crop'],
  footprint: (r) => [num(r.w, 20), num(r.d, 20)],
  build(ctx) {
    const w = num(ctx.w, 20), d = num(ctx.d, 20), parts = [];
    const dike = 0x7a6a4a, water = { hex: 0x6f9fa8, metalness: 0.2, roughness: 0.2 }, crop = ctx.crop ?? 0x5f9a3e;
    parts.push(box(dike, [0, 0.14, 0], [w, 0.28, d]));
    parts.push(box(ctx.crop === 'flooded' ? water : { hex: crop, roughness: 0.95 }, [0, 0.3, 0], [w - 1.2, 0.06, d - 1.2]));
    return { parts, solids: [] };
  }
};

definePrefabs({
  bld_house, bld_block, bld_warehouse, bld_strip, lot, bld_adobe,
  prop_pumpjack, prop_solar_row, prop_water_tower, prop_wind_turbine, prop_silo,
  bld_stilt_hut, prop_paddy
});

