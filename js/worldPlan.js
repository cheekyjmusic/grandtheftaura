// =============================================================================
// worldPlan.js — Grand Theft Aura · MASTER GEOGRAPHY
//
// Pure math, NO imports. This is the single source of truth for the shape of the
// world: where the sea is, where each biome lives, how high the ground is, where
// the rivers run and which spots are levelled for landmarks.
//
//   state.js        terrainBaseH()/biomeAt()/isInWater()  ->  planHeight()/planBiome()
//   worldData.js    uses the same constants to lay out roads, districts, scatters
//   worldTerrain.js samples planHeight() for the tiled world heightfield
//
// Conventions: +x east, +z "north" (Los Aura is north of Sunnyvale), y up.
// Sea level is SEA. Every coastline is a signed distance (positive on land) so the
// shore, the beach and the seabed all fall out of ONE number.
// =============================================================================

export const SEA = -0.15;   // below every inland plain (0.0 - 0.2), so water planes never flood the land
export const EXTENT = Object.freeze({ minX: -930, maxX: 2920, minZ: -1130, maxZ: 1500 });

// Japan content is authored around x 1060..1420; the island now sits 800 m further east.
export const JP_DX = 800;

// ----------------------------------------------------------------------------- noise
const hsh = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
export function vnoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return hsh(i, j) * (1 - u) * (1 - v) + hsh(i + 1, j) * u * (1 - v)
    + hsh(i, j + 1) * (1 - u) * v + hsh(i + 1, j + 1) * u * v;
}
export function fbm(x, z, o = 5) {
  let a = 0.5, f = 1, s = 0;
  for (let k = 0; k < o; k++) { s += a * vnoise(x * f, z * f); f *= 2.03; a *= 0.5; }
  return s;
}
export function ridge(x, z, o = 4) {
  let a = 0.5, f = 1, s = 0;
  for (let k = 0; k < o; k++) { s += a * (1 - Math.abs(vnoise(x * f, z * f) * 2 - 1)); f *= 2.1; a *= 0.5; }
  return s;
}
export const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ----------------------------------------------------------------------------- SDF helpers (positive inside)
function sdBox(x, z, cx, cz, hx, hz, r = 0) {
  const qx = Math.abs(x - cx) - (hx - r), qz = Math.abs(z - cz) - (hz - r);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
  return -out;
}
function sdEllipse(x, z, cx, cz, rx, rz) {
  const nx = (x - cx) / rx, nz = (z - cz) / rz;
  return (1 - Math.hypot(nx, nz)) * Math.min(rx, rz);
}
const smoothPts = (pts, x) => {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) { const t = (x - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]); return lerp(pts[i - 1][1], pts[i][1], t * t * (3 - 2 * t)); }
  }
  return pts[pts.length - 1][1];
};

// ----------------------------------------------------------------------------- COASTLINES
// Strait / bay. South shore zS(x), north shore zN(x). Golden Gate (I-88, x = 152) is the
// narrowest point: water between z 222 and z 382. West of the bridge the bay narrows to a
// fjord that dies out at x = -340; east of the bridge it opens into the Aura Sea.
const ZS_PTS = [[-420, 345], [-60, 345], [-8, 208], [28, 208], [150, 214], [330, 222], [640, 222], [900, 300], [1100, 330], [1600, 330]];
const ZN_PTS = [[-420, 345], [-330, 346], [-190, 382], [820, 382], [900, 382]];
export const zSouthShore = (x) => smoothPts(ZS_PTS, x) + (fbm(x * 0.012 + 3, 5) - 0.5) * 14 * sstep(-100, 40, x) * (1 - sstep(100, 170, x) * 0.0);
export const zNorthShore = (x) => smoothPts(ZN_PTS, x) + (fbm(x * 0.011, 11) - 0.5) * 12 * sstep(-300, -120, x) * (1 - sstep(-20, 60, x) * sstep(260, 120, x));

// South mainland. West coast pushes out into the Pacific past the Aura Hills; east coast is past the jungle.
const S_WEST = -842, S_EAST = 1535, S_SOUTH = -1118;
function sdSouth(x, z) {
  const wob = (fbm(x * 0.006, z * 0.006 + 40) - 0.5) * 70;
  const west = x - (S_WEST + wob + (fbm(z * 0.01, 7) - 0.5) * 40);
  const east = (S_EAST + (fbm(z * 0.008 + 9, 3) - 0.5) * 90) - x;
  const north = zSouthShore(x) - z;
  const south = z - S_SOUTH;
  let d = Math.min(west, east, north, south);
  // Sunset Cove: a pocket of the sea cut into the south shore (x 28..138, z >= 168)
  const cove = -sdBox(x, z, 83, 200, 55, 32, 18);
  d = Math.min(d, cove);
  return d;
}
// North mainland (Los Aura). Its east coast is x ~ 905 with the port bay carved into it.
const N_WEST = -850, N_EAST = 905, N_NORTH = 1490;
function sdNorth(x, z) {
  const west = x - (N_WEST + (fbm(z * 0.007, 21) - 0.5) * 60);
  const east = (N_EAST + (fbm(z * 0.009 + 4, 5) - 0.5) * 50) - x;
  const south = z - zNorthShore(x);
  const north = N_NORTH - z;
  let d = Math.min(west, east, south, north);
  // Rounded NE corner where the strait meets the open sea
  d = Math.min(d, sdBox(x, z, 400, 900, 520, 640, 90) + 600);
  // Marina Bay (east coast, port of Los Aura): a rectangular harbour dredged into the coast
  const port = -sdBox(x, z, 905, 640, 105, 120, 28);
  d = Math.min(d, port);
  return d;
}
// Japan: chain of overlapping lobes, anchored so the old Tokyo block (shifted by JP_DX) sits on the west shore
function sdJapan(x, z) {
  // keep the Tokyo waterfront (authored seawalls/harbour at x ~1880) on a straight coast
  const tokyoKeep = 1 - 0.96 * (1 - sstep(0, 90, Math.max(Math.abs(x - 2020) - 200, Math.abs(z - 650) - 230, 0)));
  const warp = (fbm(x * 0.008 + 90, z * 0.008) - 0.5) * 80 * tokyoKeep;
  let d = sdBox(x, z, 2310, 700, 455, 520, 150) + warp;
  d = Math.max(d, sdEllipse(x, z, 2110, 1210, 300, 230) + warp);   // SW peninsula (Kyushu-like)
  d = Math.max(d, sdEllipse(x, z, 2600, 330, 300, 190) + warp);    // NE peninsula (Hokkaido-like)
  d = Math.max(d, sdEllipse(x, z, 2760, 1000, 160, 260) + warp);   // SE cape
  return d;
}
// Outlying islands (small, for variety and boat destinations)
function sdIslets(x, z) {
  let d = -1e9;
  d = Math.max(d, sdEllipse(x, z, 1730, 1000, 55, 40));
  d = Math.max(d, sdEllipse(x, z, 1260, 640, 70, 45));
  d = Math.max(d, sdEllipse(x, z, 1500, 900, 40, 55));
  return d + (fbm(x * 0.02, z * 0.02) - 0.5) * 12;
}

// Coast warp: bends the straight edges into capes and bays. Dialled down around the
// Golden Gate / boardwalk where authored structures hug the shoreline.
function coastWarp(x, z) {
  const near = Math.max(Math.abs(x - 0) - 400, 0) * 0 + 0;
  const keep = 1 - 0.88 * (1 - sstep(0, 160, Math.max(Math.abs(x - 40) - 330, Math.abs(z - 296) - 190, 0)));
  const a = 120 * keep;
  return [(fbm(x * 0.0032 + 17, z * 0.0032, 4) - 0.5) * 2 * a, (fbm(x * 0.0032, z * 0.0032 + 29, 4) - 0.5) * 2 * a];
}
// Extra bays / lagoons carved into the coast
const BAYS = [
  [1535, -380, 170, 120], [1535, 90, 120, 150], [-842, -130, 150, 120], [-842, 650, 130, 190],
  [905, 1000, 130, 170], [905, 1350, 110, 120], [-300, 1490, 220, 100], [700, -1118, 200, 80], [1250, -1118, 160, 70]
];
// Land signed distance (m, positive on land; coast fixed up by a little organic noise).
export function landSDF(x, z) {
  const [wx, wz] = coastWarp(x, z);
  const X = x + wx, Z = z + wz;
  let d = Math.max(sdSouth(X, Z), sdNorth(X, Z), sdJapan(x, z), sdIslets(x, z));
  for (let i = 0; i < BAYS.length; i++) {
    const b = BAYS[i];
    d = Math.min(d, -sdEllipse(X, Z, b[0], b[1], b[2], b[3]) );
  }
  return d + (fbm(x * 0.05, z * 0.05, 3) - 0.5) * 5;
}

// ----------------------------------------------------------------------------- REGIONS
// Hard anchors that the rest of the game was built around.
export const ANCHORS = {
  sunnyvale: { x0: -470, x1: 150, z0: -580, z1: 150 },     // flat urban plate y = 0
  losAura:   { x0: -340, x1: 880, z0: 390, z1: 1000 },     // flat urban plate y = 0.18
  frost:     { x0: -700, x1: -50, z0: 108, z1: 335 },
  hills:     { x0: -600, x1: 248, z0: -502, z1: 320 },
  woods:     { x0: -92, x1: 330, z0: 108, z1: 208 }
};

export const JUNGLE_DX = 560;       // jungle set-pieces (temple, research station, river) moved east
export const JUNGLE_RIVER = { x: 946, z0: -700, z1: 306 };
// Straight (as authored) through the valley where the temple, cliff and research station sit; meanders upstream & into the sea.
export const jungleRiverX = (z) => 946
  + 70 * Math.sin(z * 0.011) * sstep(-190, -420, z)
  + 26 * Math.sin(z * 0.03 + 1) * sstep(232, 290, z);

export const DESERT = { x0: 165, x1: 930, z0: -640, z1: 330 };
export const JUNGLE = { x0: 900, x1: 1535, z0: -1118, z1: 340 };

// Landmark pads: exact flat heights so prefabs authored at fixed y still sit on the ground.
// {x,z,rx,rz,h,bl}  rx/rz half sizes, bl blend distance
export const PADS = [
  // jungle anchors (moved +560 from the old plateau)
  { n: 'temple',   x: 984, z: -70,  rx: 46, rz: 46, h: 1.5, bl: 55 },
  { n: 'research', x: 982, z: 96,   rx: 24, rz: 22, h: 1.5, bl: 40 },
  { n: 'cliffbase',x: 946, z: -122, rx: 34, rz: 14, h: 1.5, bl: 26 },
  // desert anchors
  { n: 'hideout',  x: 332, z: 130,  rx: 46, rz: 46, h: 0.02, bl: 40 },
  { n: 'outpost',  x: 254, z: 84,   rx: 22, rz: 18, h: 0.02, bl: 30 },
  { n: 'gas',      x: 228, z: 58,   rx: 22, rz: 18, h: 0.02, bl: 30 },
  // new jungle settlements
  { n: 'kapok',    x: 1100, z: 245, rx: 50, rz: 40, h: 1.5,  bl: 50 },
  { n: 'ruins',    x: 1020, z: -250, rx: 50, rz: 50, h: 30,  bl: 75 },
  { n: 'highland', x: 1180, z: -200, rx: 46, rz: 40, h: 32,  bl: 70 },
  { n: 'riverbend',x: 1060, z: 160, rx: 34, rz: 26, h: 1.5,  bl: 40 },
  // Japan
  { n: 'kyoto',    x: 2260, z: 1010, rx: 90, rz: 70, h: 12,  bl: 55 },
  { n: 'fuji5',    x: 2330, z: 700,  rx: 20, rz: 16, h: 18,  bl: 40 },
  { n: 'paddies',  x: 2160, z: 330,  rx: 120, rz: 80, h: 4,  bl: 70 },
  { n: 'fishing',  x: 2692, z: 760,  rx: 40, rz: 40, h: 1.0,  bl: 40 }
];

// Height of the open desert (dunes, mesas and wadis). Flat enough near roads/towns.
function desertH(x, z, calm) {
  let h = 0.02;
  const dune = ridge(x * 0.012 + 5, z * 0.012, 3);
  const swell = fbm(x * 0.0045, z * 0.0045 + 12, 4);
  h += (swell - 0.42) * 16 * (1 - calm);
  h += (dune - 0.5) * 7 * sstep(0.35, 0.7, fbm(x * 0.003 + 70, z * 0.003, 3)) * (1 - calm);
  // buttes: steep-sided mesas on a coarse noise lattice
  const cell = 150, cx = Math.floor(x / cell), cz = Math.floor(z / cell);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const gx = cx + i, gz = cz + j;
    if (hsh(gx * 3.1, gz * 7.7) < 0.58) continue;
    const bx = (gx + 0.2 + hsh(gx, gz) * 0.6) * cell, bz = (gz + 0.2 + hsh(gz, gx + 5) * 0.6) * cell;
    const r = 16 + hsh(gx + 2, gz + 9) * 26, hh = 14 + hsh(gx + 4, gz + 1) * 34;
    const d = Math.hypot((x - bx) / (r * (0.8 + hsh(gz, gx + 3) * 0.5)), (z - bz) / r);
    h += hh * (1 - sstep(0.92, 1.35, d)) * (1 - calm);
  }
  return Math.max(0.02, h);
}
// "calm" = how much to flatten for towns / roads in the desert
function desertCalm(x, z) {
  let c = 0;
  // highway corridors
  c = Math.max(c, 1 - sstep(10, 38, Math.abs(z - 40)));             // main desert highway z=40
  c = Math.max(c, 1 - sstep(10, 38, Math.abs(z + 96)));             // freeway z=-96
  c = Math.max(c, 1 - sstep(10, 38, Math.abs(x - 300)) * 1);       // spur x=300 (-100..60)
  // towns
  for (const t of DESERT_TOWNS) c = Math.max(c, 1 - sstep(t.r * 0.8, t.r * 1.5, Math.hypot(x - t.x, z - t.z)));
  // Eastgate suburb plate east of the freeway (flat, buildable)
  c = Math.max(c, 1 - sstep(0, 40, Math.max(172 - x, x - 480, -585 - z, z - 36, 0)));
  // approach to Sunnyvale
  c = Math.max(c, 1 - sstep(165, 175, x));
  return clamp(c, 0, 1);
}
export const DESERT_TOWNS = [
  { n: 'Redrock Junction', x: 420, z: 40,   r: 70 },
  { n: 'Dustbowl',         x: 640, z: -250, r: 60 },
  { n: 'Mirage Springs',   x: 760, z: 90,   r: 55 },
  { n: 'Solar Flats',      x: 540, z: -440, r: 85 },
  { n: 'Oil Field',        x: 810, z: -150, r: 95 },
  { n: 'Dry Lake',         x: 700, z: -540, r: 130 },
  { n: 'Quarry Road',      x: 700, z: -350, r: 45 }
];

function jungleH(x, z) {
  const jx = x - JUNGLE.x0;
  // Verdant Highlands: a raised plateau south of the waterfall scarp (z < -138). The valley to the north stays low.
  const plateau = sstep(-138, -156, z);
  const massif = Math.exp(-(((x - 1330) / 330) ** 2 + ((z + 560) / 360) ** 2)) * 78;
  const hills = (fbm(x * 0.006 + 33, z * 0.006, 5) - 0.42) * 38 * sstep(0, 170, jx);
  const lowHills = (fbm(x * 0.009 + 11, z * 0.009, 4) - 0.35) * 9 * sstep(40, 200, jx);
  let h = 1.5 + Math.max(0, lowHills) * (1 - plateau) + plateau * (13.5 + Math.max(0, hills) + massif) + (fbm(x * 0.04, z * 0.04, 3) - 0.5) * 1.6;
  // coastal lowland along the north shore
  h = lerp(h, 1.5 + Math.max(0, lowHills) * 0.3, 1 - sstep(60, 190, 330 - z));
  return h;
}

// North mainland. Los Aura sits on a flat plain; the Aura Heights ridge (with the sign) rises in the north-west.
function northH(x, z) {
  let h = 0.18;
  const ridgeW = sstep(930, 1100, z) * (1 - sstep(260, 120, x)) ;
  const heights = (ridge(x * 0.004 + 3, z * 0.004, 4) * 70 + fbm(x * 0.01, z * 0.01, 4) * 36) * sstep(930, 1200, z);
  h += heights * (0.35 + 0.65 * sstep(-100, -520, x)) * 0.8;
  h += (fbm(x * 0.008 + 50, z * 0.008, 3) - 0.5) * 3 * sstep(870, 950, z);
  return Math.max(0.18, h);
}

// Japan interior: coastal plain, central mountain spine, Mt. Aurafuji
export const FUJI = { x: 2470, z: 640, r: 210, h: 128 };
function japanH(x, z) {
  let h = 0.2;
  const spine = Math.exp(-(((x - 2440) / 210) ** 2)) * (0.45 + 0.55 * sstep(300, 560, z)) * 40;
  const rolling = (fbm(x * 0.006 + 7, z * 0.006, 5) - 0.4) * 34 * sstep(2060, 2320, x);
  h += Math.max(0, rolling) + spine * (0.6 + 0.4 * fbm(x * 0.01, z * 0.01, 3));
  const dF = Math.hypot(x - FUJI.x, z - FUJI.z);
  h += FUJI.h * Math.pow(1 - sstep(0, FUJI.r, dF), 1.6) * (1 - 0.18 * ridge(x * 0.03, z * 0.03, 2));
  // the Tokyo plain stays flat
  const tokyo = 1 - sstep(0, 150, Math.hypot(Math.max(Math.abs(x - 2040) - 190, 0), Math.max(Math.abs(z - 650) - 210, 0)));
  return lerp(h, 0.2, tokyo);
}

// ----------------------------------------------------------------------------- LEGACY BLEND
// state.js injects the hand-authored regions (hills, alpine, southern mountains).
let LEG = { hills: null, alpine: null, mountains: null };
export function setLegacy(l) { LEG = { ...LEG, ...l }; }

// Rivers carved into the terrain (z-parametrised, like the engine's river_system)
export function jungleCarve(x, z) {
  const rx = jungleRiverX(z);
  const d = Math.abs(x - rx);
  return 1 - sstep(4, 26, d);
}

/**
 * The one terrain function. Returns metres above y = 0. Sea level is SEA.
 */
export function planHeight(x, z) {
  const d = landSDF(x, z);
  // ---- seabed -----------------------------------------------------------
  if (d <= 0) {
    const t = sstep(0, 48, -d);
    const undulate = (Math.sin(x * 0.08) * Math.cos(z * 0.08) * 0.18 + Math.sin(x * 0.19 + z * 0.15) * 0.05) * t;
    return lerp(SEA - 0.02, -6.8, t) + undulate;
  }

  let h = 0.02;
  // ---- region composition ------------------------------------------------
  const wJungle = sstep(JUNGLE.x0 - 50, JUNGLE.x0 + 70, x) * (x < 1700 && z < 345 ? 1 : 0);
  const wJapan = sstep(1700, 1760, x);
  const wNorth = sstep(380, 400, z) * (1 - wJapan);

  if (wJapan > 0.5) {
    h = japanH(x, z);
  } else if (wNorth > 0.5) {
    h = northH(x, z);
    // wrap legacy hill taper along the west coast: nothing, plain falls to the sea
  } else {
    // ---- south mainland --------------------------------------------------
    // 1) Sunnyvale plain (0.0), woods/cove shelf (0.17), desert, jungle
    let base;
    const urb = 1 - sstep(0, 60, Math.max(ANCHORS.sunnyvale.x0 - x, x - ANCHORS.sunnyvale.x1, ANCHORS.sunnyvale.z0 - z, z - ANCHORS.sunnyvale.z1));
    const calm = desertCalm(x, z);
    const dH = desertH(x, z, calm);
    const jH = jungleH(x, z);
    base = lerp(dH, jH, wJungle);
    // Sunnyvale's plain
    base = lerp(base, 0.0, urb);
    // woods / cove shelf is a gently raised 0.17 terrace between the city and the strait
    const shelf = 1 - sstep(0, 40, Math.max(ANCHORS.woods.x0 - x, x - ANCHORS.woods.x1, ANCHORS.woods.z0 - z, z - ANCHORS.woods.z1));
    base = lerp(base, 0.17, shelf);
    h = base;

    // 2) legacy hills (west), alpine (Frostpine) and southern mountains
    if (LEG.hills) {
      const hw = sstep(-170, -215, x) * (1 - sstep(-440, -520, z) * 0) * sstep(-560, -470, z) ;
      if (hw > 0) {
        const wx = clamp(x, -598, -196);
        const hv = LEG.hills(wx, clamp(z, -500, 318));
        const taper = 1 - sstep(-600, -800, x);
        h = lerp(h, hv * taper + 0.02, hw);
      }
    }
    if (LEG.alpine) {
      const a = ANCHORS.frost;
      const out = Math.max(a.x0 - x, x - a.x1, a.z0 - z, z - a.z1, 0);
      const aw = 1 - sstep(0, 36, out);
      if (aw > 0) {
        const ax = clamp(x, a.x0, a.x1), az = clamp(z, a.z0, a.z1);
        const av = LEG.alpine(ax, az) * (1 - sstep(-650, -820, x));
        h = lerp(h, av, aw);
      }
    }
    if (LEG.mountains) {
      const mw = sstep(-505, -590, z);
      if (mw > 0) h = lerp(h, LEG.mountains(x, z), mw);
    }
    // jungle rivers cut valleys
    if (wJungle > 0 && z > JUNGLE_RIVER.z0 && z < JUNGLE_RIVER.z1) {
      const c = jungleCarve(x, z);
      if (c > 0) h = lerp(h, Math.min(h, riverBedY(z) - 0.2 + (1 - c) * 6), c * wJungle);
    }
  }

  // ---- pads ---------------------------------------------------------------
  for (let i = 0; i < PADS.length; i++) {
    const p = PADS[i];
    const o = Math.hypot(Math.max(Math.abs(x - p.x) - p.rx, 0), Math.max(Math.abs(z - p.z) - p.rz, 0));
    if (o < p.bl) h = lerp(p.h, h, sstep(0, p.bl, o));
  }

  // ---- coast: beach profile then blend into the interior ------------------
  const beach = lerp(SEA + 0.02, 0.2, sstep(0, 10, d));
  const interior = sstep(8, 52, d);
  let out = lerp(beach, h, interior);
  // Emerald stream: shallow trench across the woods (matches the 'woods' water bed preset)
  if (x > 236 && x < 324 && z > 140 && z < 160) {
    const e = sstep(236, 244, x) * sstep(324, 316, x);
    out -= 0.58 * Math.max(0, 1 - ((z - 150) / 3.1) ** 2) * e;
  }
  return out;
}

// Longitudinal profile for the jungle river: falls from the highlands to the sea.
export function riverBedY(z) {
  if (z < -150) return lerp(26, 1.5, sstep(-520, -160, z));        // gorge, falling to the waterfall at the cliff
  if (z < 240) return 1.5 - 0.3 * sstep(-150, 240, z);
  return lerp(1.2, SEA + 0.1, sstep(240, 312, z));
}

// Full-screen map transform shared by every map overlay (ui, aircraft, festival): the whole plan fits the canvas.
export function fullMapTransform(W, H) {
  const spanX = EXTENT.maxX - EXTENT.minX, spanZ = EXTENT.maxZ - EXTENT.minZ;
  return { scale: Math.min((W - 24) / spanX, (H - 24) / spanZ), refX: (EXTENT.minX + EXTENT.maxX) / 2, refZ: (EXTENT.minZ + EXTENT.maxZ) / 2 };
}

// ----------------------------------------------------------------------------- REGION WEIGHTS
// Smooth 0..1 weights used by the terrain colouring/splat. They mirror the partition planHeight uses.
export function regionWeights(x, z) {
  const jp = sstep(1700, 1760, x);
  const north = (1 - jp) * sstep(380, 400, z);
  const south = (1 - jp) * (1 - north);
  const jungle = south * sstep(JUNGLE.x0 - 50, JUNGLE.x0 + 70, x);
  const mountains = south * sstep(-505, -590, z);
  const hills = south * sstep(-170, -215, x) * sstep(-560, -470, z) * (1 - mountains);
  const desert = south * (1 - jungle) * sstep(150, 200, x) * (1 - mountains);
  const alpine = south * Math.max(0, 1 - sstep(0, 36, Math.max(ANCHORS.frost.x0 - x, x - ANCHORS.frost.x1, ANCHORS.frost.z0 - z, z - ANCHORS.frost.z1, 0)));
  return { jp, north, south, jungle, mountains, hills, desert, alpine };
}

// Named zones (district labels) registered by the city/biome planners; highest priority wins.
export const ZONES = [];
export function addZone(name, x0, x1, z0, z1, pri = 1) { ZONES.push({ name, x0, x1, z0, z1, pri }); }
export function planZone(x, z) {
  let best = null;
  for (let i = 0; i < ZONES.length; i++) {
    const q = ZONES[i];
    if (x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1 && (!best || q.pri >= best.pri)) best = q;
  }
  return best ? best.name : null;
}

// ----------------------------------------------------------------------------- BIOMES
// id strings are the ones the atmosphere/audio/footstep code already knows
export function planBiome(x, z) {
  if (x >= 1700) {
    if (landSDF(x, z) <= 0) return 'sea';
    const dF = Math.hypot(x - FUJI.x, z - FUJI.z);
    return dF < FUJI.r * 0.5 ? 'alpine' : 'japan';
  }
  if (z >= 380) {
    if (z > 1000 && x < 200 && landSDF(x, z) > 0) return 'highland';
    return 'city';
  }
  if (z <= -590) return 'mountains';
  if (x >= JUNGLE.x0 + 10 && z < 345) return 'jungle';
  if (x >= DESERT.x0 && z < 330) return 'desert';
  if (x >= -700 && x <= -50 && z >= 108 && z <= 335) return 'alpine';
  if (z >= 108 && z <= 208) {
    if (x >= -52 && x < 28) return 'woods';
    if (x >= 28 && x <= 138) return 'cove';
  }
  if (x < -200 && z > -502 && z < 320) return 'hills';
  return 'city';
}

export default { fullMapTransform, regionWeights, addZone, planZone, ZONES, SEA, EXTENT, planHeight, landSDF, planBiome, setLegacy, PADS, DESERT, JUNGLE, DESERT_TOWNS, FUJI, JP_DX, JUNGLE_DX, jungleRiverX, riverBedY };
