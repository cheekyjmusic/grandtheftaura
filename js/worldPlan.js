export const SEA = -0.15;                 
export const EXTENT = Object.freeze({ minX: -2650, maxX: 4150, minZ: -2750, maxZ: 3150 });

export const JP_DX = 800;

// Adjacent samples reuse the same integer noise lattice. Store doubles and
// verify both coordinates on every hit so collisions never change the noise.
const noiseX = new Float64Array(16384).fill(NaN);
const noiseZ = new Float64Array(16384);
const noiseValue = new Float64Array(16384);
function hsh(i, j) {
  const slot = (i + j * 397) & 16383;
  if (noiseX[slot] === i && noiseZ[slot] === j) return noiseValue[slot];
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  noiseX[slot] = i;
  noiseZ[slot] = j;
  return noiseValue[slot] = s - Math.floor(s);
}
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
const biomeDrift = (x, z) => (fbm(x * 0.0031 + 18, z * 0.0031 - 7, 3) - 0.5) * 170;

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

const ZS_PTS = [[-420, 345], [-60, 345], [-18, 224], [4, 151], [46, 137], [100, 145], [126, 151], [145, 214], [330, 222], [640, 222], [900, 300], [1100, 330], [1600, 330]];
const ZN_PTS = [[-420, 345], [-330, 346], [-190, 382], [820, 382], [900, 382]];
export const zSouthShore = (x) => smoothPts(ZS_PTS, x) + (fbm(x * 0.012 + 3, 5) - 0.5) * 14 * sstep(-100, 40, x) * (1 - sstep(100, 170, x) * 0.0);
export const zNorthShore = (x) => smoothPts(ZN_PTS, x) + (fbm(x * 0.011, 11) - 0.5) * 12 * sstep(-300, -120, x) * (1 - sstep(-20, 60, x) * sstep(260, 120, x));

const S_WEST = -1450, S_EAST = 1620, S_SOUTH = -1780;
function sdSouth(x, z) {
  const wob = (fbm(x * 0.006, z * 0.006 + 40) - 0.5) * 70;
  const west = x - (S_WEST + wob + (fbm(z * 0.01, 7) - 0.5) * 40);
  const east = (S_EAST + (fbm(z * 0.008 + 9, 3) - 0.5) * 90) - x;
  const north = zSouthShore(x) - z;
  // A broken divide with two long promontories and a glacial inlet.
  const south = z - S_SOUTH + 180 * Math.sin(x * .0038 + 1)
    + 94 * Math.sin(x * .008 - .4) + wob;
  const cape = sdEllipse(x, z, -1180, -1090, 590, 805);
  return Math.max(cape, Math.min(west, east, north, south,
    south + west - 310, south + east - 390, north + east - 145));
}
const N_WEST = -1450, N_EAST = 1000, N_NORTH = 1940;
function sdNorth(x, z) {
  const west = x - (N_WEST + (fbm(z * 0.007, 21) - 0.5) * 60);
  const east = (N_EAST + (fbm(z * 0.009 + 4, 5) - 0.5) * 50) - x;
  const south = z - zNorthShore(x);
  const north = N_NORTH - z + 165 * Math.sin(x * .005 + 1)
    + (fbm(x * .004, 31, 3) - .45) * 260;
  let d = Math.min(west, east, south, north);
  d = Math.min(d, sdBox(x, z, 400, 900, 520, 640, 90) + 600, north + east - 280);
  d = Math.max(d, sdEllipse(x, z, -628, 1320, 500, 625));
  const port = -sdBox(x, z, 905, 640, 105, 120, 28);
  d = Math.min(d, port);
  return d;
}
function sdJapan(x, z) {
  const tokyoKeep = .04 + .96 * sstep(0, 90, Math.max(Math.abs(x - 2020) - 200, Math.abs(z - 640) - 360));
  const warp = (fbm(x * 0.008 + 90, z * 0.008) - 0.5) * 80 * tokyoKeep;
  let d = sdBox(x, z, 2310, 700, 455, 520, 150) + warp;
  d = Math.max(d, sdEllipse(x, z, 2110, 1210, 300, 230) + warp);      
  d = Math.max(d, sdEllipse(x, z, 2600, 330, 300, 190) + warp);       
  d = Math.max(d, sdEllipse(x, z, 2760, 1000, 160, 260) + warp);     
  return Math.max(d, sdBox(x, z, 2040, 640, 216, 416, 93) + warp);
}
function sdIslets(x, z) {
  let d = -1e9;
  d = Math.max(d, sdEllipse(x, z, 1730, 1000, 55, 40));
  d = Math.max(d, sdEllipse(x, z, 1260, 640, 70, 45));
  d = Math.max(d, sdEllipse(x, z, 1500, 900, 40, 55));
  return d + (fbm(x * 0.02, z * 0.02) - 0.5) * 12;
}

function coastWarp(x, z) {

  const keep = 1 - 0.88 * (1 - sstep(0, 160, Math.max(Math.abs(x - 40) - 330, Math.abs(z - 296) - 190, 0)));
  const a = 120 * keep;
  return [(fbm(x * 0.0032 + 17, z * 0.0032, 4) - 0.5) * 2 * a, (fbm(x * 0.0032, z * 0.0032 + 29, 4) - 0.5) * 2 * a];
}
const BAYS = [
  [1620, -380, 170, 120], [1620, 90, 120, 150], [-965, -130, 150, 120], [-965, 650, 130, 190],
  [1000, 1000, 130, 170], [1000, 1350, 110, 120], [-320, 1770, 155, 420], [460, 1990, 125, 385], [-1480, -710, 345, 148], [-185, -1830, 130, 475], [700, -1260, 200, 80], [1250, -1260, 160, 70]
];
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

export const ANCHORS = {
  sunnyvale: { x0: -470, x1: 150, z0: -580, z1: 150 },           
  losAura:   { x0: -340, x1: 880, z0: 390, z1: 1000 },           
  frost:     { x0: -700, x1: -50, z0: 108, z1: 335 },
  hills:     { x0: -600, x1: 248, z0: -502, z1: 320 },
  woods:     { x0: -92, x1: 330, z0: 108, z1: 208 }
};

export const JUNGLE_DX = 560;               
export const JUNGLE_RIVER = { x: 946, z0: -700, z1: 306 };
export const jungleRiverX = (z) => 946
  + 70 * Math.sin(z * 0.011) * sstep(-190, -420, z)
  + 26 * Math.sin(z * 0.03 + 1) * sstep(232, 290, z);

export const DESERT = { x0: 165, x1: 930, z0: -640, z1: 330 };
export const JUNGLE = { x0: 900, x1: 1535, z0: -1118, z1: 340 };

export const PADS = [
  { n: 'temple',   x: 984, z: -70,  rx: 46, rz: 46, h: 1.5, bl: 130 },
  { n: 'research', x: 982, z: 96,   rx: 24, rz: 22, h: 1.5, bl: 40 },
  { n: 'cliffbase',x: 946, z: -122, rx: 34, rz: 14, h: 1.5, bl: 26 },
  { n: 'hideout',  x: 332, z: 130,  rx: 46, rz: 46, h: 0.02, bl: 40 },
  { n: 'outpost',  x: 254, z: 84,   rx: 22, rz: 18, h: 0.02, bl: 30 },
  { n: 'gas',      x: 228, z: 58,   rx: 22, rz: 18, h: 0.02, bl: 30 },
  { n: 'kapok',    x: 1100, z: 245, rx: 50, rz: 40, h: 1.5,  bl: 50 },
  { n: 'ruins',    x: 1020, z: -250, rx: 50, rz: 50, h: 30,  bl: 75 },
  { n: 'highland', x: 1210, z: -230, rx: 90, rz: 70, h: 32,  bl: 150 },
  { n: 'riverbend',x: 1060, z: 160, rx: 34, rz: 26, h: 1.5,  bl: 40 },
  { n: 'kyoto',    x: 2260, z: 1010, rx: 90, rz: 70, h: 12,  bl: 55 },
  { n: 'fuji5',    x: 2330, z: 700,  rx: 20, rz: 16, h: 18,  bl: 40 },
  { n: 'paddies',  x: 2160, z: 330,  rx: 120, rz: 80, h: 4,  bl: 70 },
  { n: 'fishing',  x: 2692, z: 760,  rx: 40, rz: 40, h: 1.0,  bl: 40 }
];

function desertH(x, z, calm) {
  let h = 0.02;
  const dune = ridge(x * 0.012 + 5, z * 0.012, 3);
  const swell = fbm(x * 0.0045, z * 0.0045 + 12, 4);
  h += (swell - 0.42) * 16 * (1 - calm);
  h += (dune - 0.5) * 7 * sstep(0.35, 0.7, fbm(x * 0.003 + 70, z * 0.003, 3)) * (1 - calm);
  const cell = 150, cx = Math.floor(x / cell), cz = Math.floor(z / cell);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const gx = cx + i, gz = cz + j;
    if (hsh(gx * 3.1, gz * 7.7) < 0.58) continue;
    const bx = (gx + 0.2 + hsh(gx, gz) * 0.6) * cell, bz = (gz + 0.2 + hsh(gz, gx + 5) * 0.6) * cell;
    const r = 16 + hsh(gx + 2, gz + 9) * 26, hh = 14 + hsh(gx + 4, gz + 1) * 34;
    const d = Math.hypot((x - bx) / (r * (0.8 + hsh(gz, gx + 3) * 0.5)), (z - bz) / r);
    h += hh * (1 - sstep(0.42, 1.68, d + (dune - .5) * .35)) * (1 - calm);
  }
  return Math.max(0.02, h);
}
function desertCalm(x, z) {
  let c = 0;
  c = Math.max(c, 1 - sstep(10, 38, Math.abs(z - 40)));                 
  c = Math.max(c, 1 - sstep(10, 38, Math.abs(z + 96)));               
  c = Math.max(c, 1 - sstep(10, 38, Math.abs(x - 300)) * 1);          
  for (const t of DESERT_TOWNS) c = Math.max(c, 1 - sstep(t.r * 0.8, t.r * 1.5, Math.hypot(x - t.x, z - t.z)));
  c = Math.max(c, 1 - sstep(0, 40, Math.max(172 - x, x - 480, -585 - z, z - 36, 0)));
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
  const plateau = sstep(-75, -365, z);
  const massif = Math.exp(-(((x - 1330) / 330) ** 2 + ((z + 560) / 360) ** 2)) * 78;
  const townShoulder = Math.exp(-(((x - 1310) / 500) ** 2 + ((z + 280) / 450) ** 2)) * 18 * sstep(100, -350, z);
  const hills = (fbm(x * 0.006 + 33, z * 0.006, 5) - 0.42) * 38 * sstep(0, 170, jx);
  const lowHills = (fbm(x * 0.009 + 11, z * 0.009, 4) - 0.35) * 9 * sstep(40, 200, jx);
  let h = 1.5 + Math.max(0, lowHills) * (1 - plateau) + plateau * (13.5 + Math.max(0, hills) + massif) + townShoulder + (fbm(x * 0.04, z * 0.04, 3) - 0.5) * 1.6;
  h = lerp(h, 1.5 + Math.max(0, lowHills) * 0.3, 1 - sstep(60, 190, 330 - z));
  return h;
}

function northH(x, z) {
  let h = 0.18;
  const inland = z + sstep(1018, 1250, z) * biomeDrift(z, x) * 2.3;
  const foothills = sstep(-340, -710, x) * sstep(380, 640, z);
  const heights = (ridge(x * 0.004 + 3, z * 0.004, 4) * 70 + fbm(x * 0.01, z * 0.01, 4) * 36) * Math.max(foothills, sstep(1018, 1370, inland));
  h += heights * (0.35 + 0.65 * sstep(-100, -520, x)) * 0.8;
  h += (fbm(x * 0.008 + 50, z * 0.008, 3) - 0.5) * 3 * sstep(1018, 1140, z);
  return Math.max(0.18, h);
}

export const FUJI = { x: 2470, z: 640, r: 210, h: 128 };
function japanH(x, z) {
  let h = 0.2;
  const spine = Math.exp(-(((x - 2440) / 210) ** 2)) * (0.45 + 0.55 * sstep(300, 560, z)) * 40;
  const rolling = (fbm(x * 0.006 + 7, z * 0.006, 5) - 0.4) * 34 * sstep(2060, 2320, x);
  h += Math.max(0, rolling) + spine * (0.6 + 0.4 * fbm(x * 0.01, z * 0.01, 3));
  const dF = Math.hypot(x - FUJI.x, z - FUJI.z);
  h += FUJI.h * Math.pow(1 - sstep(0, FUJI.r, dF), 1.6) * (1 - 0.18 * ridge(x * 0.03, z * 0.03, 2));
  const tokyo = 1 - sstep(0, 150, Math.hypot(Math.max(Math.abs(x - 2040) - 190, 0), Math.max(Math.abs(z - 650) - 210, 0)));
  return lerp(h, 0.2, tokyo);
}

let LEG = { hills: null, alpine: null, mountains: null };
export function setLegacy(l) { LEG = { ...LEG, ...l }; }

// A broad, irregular foothill belt wraps around the dry basin and the
// eastern plateau. Keep the road pass on its surveyed grade.
function mountainWeight(x, z, drift) {
  const west = sstep(-180, -900, x);
  const east = sstep(240, 1090, x);
  const front = -535 + west * 205 - east * 305 + drift * 1.45;
  return sstep(front + 85, front - 255, z);
}

export const frostCreekX = z => -420 + Math.sin(z * .05) * 30 + Math.sin(z * .017 + 1.3) * 18;
export const auraRiverX = z => 34 + 40 * Math.sin((-585 - z) * .019)
  + 11 * Math.sin(z * .034 + .6);

// Widths are measured along X, like the water mesh. The ribbon extends
// partway into the bank so the terrain defines the visible shoreline.
export const channels = {
  riverX: { x: auraRiverX, start: -999, end: -591, width: 7, depth: 2.8,
    level: z => .08 + .137 * (-591 - z) },
  frostCreekX: { x: frostCreekX, start: 136, end: 312, width: 5, depth: 1.65,
    level: z => 7.4 - .019 * (z - 136) - 2.7 * sstep(260, 312, z) },
  jungleRiverX: { x: jungleRiverX, start: -700, end: 300, width: 8, depth: 3.25,
    level: z => lerp(riverBedY(Math.min(z, 240)) - .34, SEA, sstep(215, 295, z)) }
};
function localChannel(x, z) {
  if (z >= -1055 && z <= -535 && x > -80 && x < 150) return channels.riverX;
  if (z >= 80 && z <= 368 && x > -530 && x < -310) return channels.frostCreekX;
  if (z >= -760 && z <= 360 && x > 810 && x < 1080) return channels.jungleRiverX;
  return null;
}

function channelHeight(h, x, z, river) {
  const dx = Math.abs(x - river.x(z));
  const reach = river === channels.riverX ? Math.min(56, (LEG.roadC?.(z) ?? 160) - river.x(z) - 10) : river.width + 49;
  if (dx >= reach) return h;
  const end = Math.max(river.start - z, z - river.end);
  const level = river.level(clamp(z, river.start, river.end));
  const radius = Math.hypot(dx, Math.max(0, end + river.width));
  const width = river.width * (.89 + .075 * Math.sin(z * .073));
  const bed = level - river.depth * (.91 + .09 * Math.sin(z * .12));
  const bank = level + .30 + .66 * sstep(8, 23, radius);
  const profile = lerp(bed, bank, sstep(width * .29, width, radius));
  return lerp(profile, h, sstep(river.width + 1, reach, radius));
}

export function planHeight(x, z) {
  // Beyond these conservative island bounds even maximum shoreline warp
  // leaves more than 48 m of open sea. The depth blend is saturated there.
  const offshore = x < -1970 || x > 3100 || z < -2270 || z > 2440
    || (x > 1850 && (z < -60 || z > 1600));
  const d = offshore ? -48 : landSDF(x, z);
  if (d <= 0) {
    const t = sstep(0, 48, -d);
    const undulate = (Math.sin(x * 0.08) * Math.cos(z * 0.08) * 0.18 + Math.sin(x * 0.19 + z * 0.15) * 0.05) * t;
    return lerp(SEA - 0.02, -6.8, t) + undulate;
  }

  let h = 0.02;
  const climateX = x + biomeDrift(x, z);
  const wJungle = sstep(705, 1100, climateX);
  const wJapan = sstep(1700, 1760, x);
  const wNorth = sstep(380, 400, z) * (1 - wJapan);

  if (wJapan > 0.5) {
    h = japanH(x, z);
  } else if (wNorth > 0.5) {
    h = northH(x, z);
  } else {
    let base;
    const urb = 1 - sstep(0, 60, Math.max(ANCHORS.sunnyvale.x0 - x, x - ANCHORS.sunnyvale.x1, ANCHORS.sunnyvale.z0 - z, z - ANCHORS.sunnyvale.z1));
    const dH = wJungle === 1 ? 0 : desertH(x, z, desertCalm(x, z));
    const jH = wJungle === 0 ? 0 : jungleH(x, z);
    base = lerp(dH, jH, wJungle);
    base = lerp(base, 0.0, urb);
    const shelf = 1 - sstep(0, 40, Math.max(ANCHORS.woods.x0 - x, x - ANCHORS.woods.x1, ANCHORS.woods.z0 - z, z - ANCHORS.woods.z1));
    base = lerp(base, 0.17, shelf);
    h = base;

    if (LEG.hills) {
      const hw = sstep(-170, -215, x) * sstep(-810, -400, z + (climateX - x))
        * (1 - sstep(-1510, -1760, x)) * sstep(0, 320, d);
      if (hw > 0) {
        const hv = LEG.hills(x, z);
        h = lerp(h, hv, hw);
      }
    }
    if (LEG.alpine) {
      const a = ANCHORS.frost;
      const out = Math.max(a.x0 - x, x - a.x1, a.z0 - z, z - a.z1, 0);
      const aw = (1 - sstep(0, 102, out)) * sstep(80, 108, z) * sstep(-14, -50, x);
      if (aw > 0) {
        const av = LEG.alpine(x, z) * (1 - sstep(-650, -820, x));
        h = lerp(h, av, aw);
      }
    }
    if (LEG.mountains) {
      const mw = mountainWeight(x, z, climateX - x);
      if (mw > 0) {
        const pass = 1 - sstep(14, 125, Math.abs(x - LEG.roadC(z)));
        const blocks = Math.max(-150 - x, x - 478, -568 - z, 0);
        const weight = lerp(mw * sstep(0, 116, blocks), sstep(-573, -585, z), pass);
        h = lerp(h, LEG.mountains(x, z), weight);
      }
    }
  }

  for (let i = 0; i < PADS.length; i++) {
    const p = PADS[i];
    const dx = Math.abs(x - p.x) - p.rx;
    if (dx >= p.bl) continue;
    const dz = Math.abs(z - p.z) - p.rz;
    if (dz >= p.bl) continue;
    const o = Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
    if (o < p.bl) h = lerp(p.h, h, sstep(0, p.bl, o));
  }

  // The Tokyo grids sit below the paddies and Kyoto. Grade their outskirts
  // after landmark pads, which otherwise spill into houses and streets.
  if (x > 1800 && x < 2270) {
    const edge = Math.max(1880 - x, x - 2200, 284 - z, z - 994);
    h = lerp(.2, h, sstep(0, 52, edge));
  }

  const beach = lerp(SEA + 0.02, 0.2, sstep(0, 10, d));
  const interior = sstep(6, 40 + Math.min(162, h * 1.6), d);
  let out = lerp(beach, h, interior);
  const river = localChannel(x, z);
  if (river) out = channelHeight(out, x, z, river);
  if (x > 230 && x < 330 && z > 138 && z < 162) {
    const r = Math.hypot(Math.max(244 - x, x - 316, 0), z - 150);
    out = lerp(lerp(-1.18, .17, sstep(.9, 3.1, r)), out, sstep(4, 10, r));
  }
  return out;
}

export function riverBedY(z) {
  if (z < -150) return lerp(26, 1.5, sstep(-520, -160, z));                
  if (z < 240) return 1.5 - 0.3 * sstep(-150, 240, z);
  return lerp(1.2, SEA + 0.1, sstep(240, 312, z));
}

export function fullMapTransform(W, H) {
  const spanX = EXTENT.maxX - EXTENT.minX, spanZ = EXTENT.maxZ - EXTENT.minZ;
  return { scale: Math.min((W - 24) / spanX, (H - 24) / spanZ), refX: (EXTENT.minX + EXTENT.maxX) / 2, refZ: (EXTENT.minZ + EXTENT.maxZ) / 2 };
}

export function regionWeights(x, z, h = Infinity) {
  const climateX = x + biomeDrift(x, z);
  const jp = sstep(1640, 1810, x);
  const north = (1 - jp) * sstep(350, 450, z);
  const south = 1 - jp - north;
  const mountains = south * mountainWeight(x, z, climateX - x);
  const jungle = south * sstep(705, 1100, climateX) * (1 - mountains);
  const hills = south * sstep(-170, -260, x) * (1 - mountains);
  const desert = south * (1 - jungle) * sstep(95, 405, climateX) * (1 - mountains) * (1 - sstep(210, 390, z));
  const alpine = south * Math.max(0, 1 - sstep(-24, 105, Math.max(ANCHORS.frost.x0 - x, x - ANCHORS.frost.x1, ANCHORS.frost.z0 - z, z - ANCHORS.frost.z1, 0)));
  const river = localChannel(x, z);
  let bank = 0;
  if (river && z >= river.start && z <= river.end) {
    const width = river.width;
    bank = (1 - sstep(width * .7, width + 5, Math.abs(x - river.x(z))))
      * (1 - sstep(.28, .92, h - river.level(z)));
  }
  let shore = h < -.15 ? 1 : h >= 1.6 ? 0
    : (1 - sstep(.18, 1.6, h)) * (1 - sstep(8, 37, landSDF(x, z)));
  // A broad dry berm below the last city street, feathered into the dunes.
  if (x > -20 && x < 150 && z > 76 && z < 200) {
    const edge = 80 + 4 * Math.sin(x * 0.085) + 2 * Math.sin(x * 0.24);
    const beach = sstep(-20, 8, x) * (1 - sstep(126, 150, x))
      * sstep(edge, edge + 17, z) * (1 - sstep(180, 200, z));
    shore = Math.max(shore, beach);
  }
  return { jp, north, south, jungle, mountains, hills, desert, alpine, shore, bank, drift: climateX - x };
}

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

export function planBiome(x, z) {
  if (x >= 1700) {
    if (landSDF(x, z) <= 0) return 'sea';
    const dF = Math.hypot(x - FUJI.x, z - FUJI.z);
    return dF < FUJI.r * 0.5 ? 'alpine' : 'japan';
  }
  if (z >= 380) {
    if (z > 1000 || x < -350) return 'highland';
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

export default { channels, frostCreekX, auraRiverX, fullMapTransform, regionWeights, addZone, planZone, ZONES, SEA, EXTENT, planHeight, landSDF, planBiome, setLegacy, PADS, DESERT, JUNGLE, DESERT_TOWNS, FUJI, JP_DX, JUNGLE_DX, jungleRiverX, riverBedY };
