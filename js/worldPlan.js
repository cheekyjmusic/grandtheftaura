import { montHeight, montDistance } from './montTerrain.js';
import { upperHeight, upperInside } from './upperCity.js';
import { northRange } from './northRange.js';
import { metro, metroHeight } from './losAuraPlan.js';
export const EASTGATE_DRAINS = [[380,-350],[380,-489]];
export const LOS_AURA_DZ = 900;
export const TOWER_DEFAULT_FLOOR_H = 4.8;
export const TOWER_MIN_LOBBY_H = 6.4;
export const SEA = -0.15;                 
// Extend the original heightfield by two columns and four rows at its existing pitch.
export const EXTENT = Object.freeze({ minX: -2650 - 2*6800/22, maxX: 4150, minZ: -2750, maxZ: 3150 + 4*5900/19 });

export const REDROCK = {dx:420,dz:-1020};
// Two additional 240 m city widths west of the civic core.
export const HILLS_DX = -480;
export const FROST = {dx:-480+HILLS_DX,dz:-745};
export const AIRFIELD = Object.freeze({
  y: .02, rx0: 674, rx1: 964, rz: -1290, rh: 15, spawnX:645,
  hangerX0:622.5, hangerX1:672.5, hangerZ0:-1313, hangerZ1:-1267
});
export const JP_DX = 1100;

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

const ZS_PTS = [[-420, 345], [-176, 345], [-111, 194], [-72, 176], [-18, 169], [4, 166], [46, 165], [100, 172], [126, 179], [145, 214], [330, 222], [640, 222], [900, 300], [1100, 330], [1600, 330]];
const ZN_PTS = [[-420, 345], [-330, 346], [-250, 340], [-190, 310], [125, 310], [190, 365], [820, 382], [900, 382]];
export const zSouthShore = (x) => smoothPts(ZS_PTS, x) + (fbm(x * 0.012 + 3, 5) - 0.5) * 14 * sstep(-100, 40, x) * (1 - sstep(100, 170, x) * 0.0);
const localNorthShore = (x) => smoothPts(ZN_PTS, x) + (fbm(x * 0.011, 11) - 0.5) * 12 * sstep(-300, -120, x) * (1 - sstep(-20, 60, x) * sstep(260, 120, x));

export const zNorthShore = x => localNorthShore(x) + LOS_AURA_DZ;

const S_WEST = -1450 + HILLS_DX, S_EAST = 1620, S_SOUTH = -1780;
function sdSouth(x, z) {
  const wob = (fbm(x * 0.006, z * 0.006 + 40) - 0.5) * 70;
  const west = x - (S_WEST + wob + (fbm(z * 0.01, 7) - 0.5) * 40);
  const east = (S_EAST + (fbm(z * 0.008 + 9, 3) - 0.5) * 90) - x;
  const north = zSouthShore(x) - z;
  // A broken divide with two long promontories and a glacial inlet.
  const south = z - S_SOUTH + 180 * Math.sin(x * .0038 + 1)
    + 94 * Math.sin(x * .008 - .4) + wob;
  const cape = sdEllipse(x, z, -1180, -1090, 590, 805);
  const redrock = sdBox(x,z,2270,-1510,1740,1080,355) + wob
    - 410*(1-sstep(1850,2450,x))*sstep(-1300,-650,z);
  return Math.max(redrock, sdEllipse(x,z,1570,-641,471,545), cape, sdBox(x,z,960,-1200,640,680,240), Math.min(west, east, north, south,
    south + west - 310, south + east - 390, north + east - 145));
}
const N_WEST = -2970, N_EAST = 1030, N_NORTH = 3120;
function sdNorth(x, z) {
  const west = x - N_WEST + 64*Math.cos(z*.0035) + 25*Math.sin(z*.012)
    + (fbm(z*.007,21)-.5)*60;
  const east = N_EAST - x + 40*Math.sin(z*.004) + 23*Math.cos(z*.011)
    + (fbm(z*.009+4,5)-.5)*50;
  const south = z - localNorthShore(x) + sstep(-650,-1100,x)*(42+36*Math.cos(x*.006)+24*Math.sin(x*.013));
  const north = N_NORTH - z + 60*Math.sin(x*.005+1) + 32*Math.sin(x*.011)
    + (fbm(x*.004,31,3)-.45)*50;
  const harbor = -sdBox(x,z,990,640,190,120,35);
  return Math.min(west, east, south, north, harbor, north+west-95, north+east-95);
}
function sdJapan(x, z) {
  x -= JP_DX - 800;
  const tokyoKeep = .04 + .96 * sstep(0, 90, Math.max(Math.abs(x - 2020) - 200, Math.abs(z - 640) - 360));
  const warp = (fbm(x * 0.008 + 90, z * 0.008) - 0.5) * 80 * tokyoKeep;
  let d = sdBox(x, z, 2310, 700, 455, 520, 150) + warp;
  d = Math.max(d, sdEllipse(x, z, 2110, 1210, 300, 230) + warp);      
  d = Math.max(d, sdEllipse(x, z, 2600, 330, 300, 190) + warp);       
  d = Math.max(d, sdEllipse(x, z, 2760, 1000, 160, 260) + warp);     
  // The southern ridge narrows between the two coastal valleys.
  d = Math.max(d, sdEllipse(x,z,2350,1500,502,590) + warp,
    sdEllipse(x,z,2270,2060,417,577) + warp,
    sdEllipse(x,z,2630,2220,274,322) + warp);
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
  [2020, -380, 145, 104], [1620, 90, 120, 150], [-965 + HILLS_DX, -130, 150, 120], [-965, 650, 130, 190],
  [1000, 1000, 130, 170], [1000, 1350, 110, 120], [-320, 1770, 155, 420], [460, 1990, 125, 385], [-1530 + HILLS_DX, -710, 265, 132], [-185, -1830, 130, 475]
];
function originalLandSDF(x, z, north = false) {
  const [wx, wz] = coastWarp(x, z);
  const X = x + wx, Z = z + wz;
  if (north) {
    const warp = .18 + .82 * sstep(-620, -250, x) * sstep(430, 320, z);
    return sdNorth(x + wx * warp, z + wz * warp) + (fbm(x * .05, z * .05, 3) - .5) * 5;
  }
  let d = Math.max(sdSouth(X, Z), sdJapan(x, z), sdIslets(x, z));
  for (let i = 0; i < BAYS.length; i++) {
    const b = BAYS[i];
    d = Math.min(d, -sdEllipse(X, Z, b[0], b[1], b[2], b[3]) );
  }
  return d + (fbm(x * 0.05, z * 0.05, 3) - 0.5) * 5;
}

function baseLandSDF(x, z) {
  return Math.max(originalLandSDF(x,z), originalLandSDF(x,z-LOS_AURA_DZ,true));
}

export const ANCHORS = {
  sunnyvale: { x0: -620, x1: 150, z0: -580, z1: 150 },
  losAura:   { x0: -340, x1: 880, z0: 390 + LOS_AURA_DZ, z1: 1000 + LOS_AURA_DZ },
  frost:     { x0: -1180 + HILLS_DX, x1: -530 + HILLS_DX, z0: -637, z1: -410 },
  hills:     { x0: -600 + HILLS_DX, x1: -600, z0: -502, z1: 320 },
  woods:     { x0: -92, x1: 330, z0: 108, z1: 208 }
};

export const JUNGLE_DX = 560;               
export const JUNGLE_RIVER = { x: 946, z0: -700, z1: 306 };
export const jungleRiverX = (z) => 946
  + 70 * Math.sin(z * 0.011) * sstep(-190, -420, z)
  + 26 * Math.sin(z * 0.03 + 1) * sstep(232, 290, z);

export const DESERT = { x0: 420, x1: 4100, z0: -2680, z1: -340 };
export const GHOST_TOWN = {x:3650, z:-850, h:32};
export const canyonZ = x => -1960 + 92*Math.sin(x*.008) + 37*Math.cos(x*.023) + 11*Math.sin(x*.057);

// Centreline control points include the finished grade. World generation uses
// the same paths for the pavement, map and vegetation clearances.
export const desertRoutes = [
  {name:'Redrock Highway 40', width:8, pts:[
    [1320,-970,.02],[1430,-993,5],[1560,-1100,16],[1690,-1325,40],
    [1880,-1440,58],[2120,-1500,76],[2310,-1440,82],[2510,-1360,69],
    [2730,-1370,55],[2950,-1500,62],[3160,-1520,78],[3330,-1440,65],
    [3490,-1270,48],[3650,-1220,35],[3820,-1350,30],[3830,-1590,42]]},
  {name:'Narrows Trail', width:3.5, pts:[
    [1880,-1440,58],[1820,-1570,67],[1670,-1680,54],[1500,-1710,39],
    [1390,-1810,23],[1430,-1930,9],[1520,-1980,3]]},
  {name:'Eagle Rim', width:4, pts:[
    [2310,-1440,82],[2420,-1540,97],[2580,-1590,114],[2680,-1670,127],
    [2790,-1760,136],[2760,-1815,142]]},
  {name:'Salt Wash', width:3.5, pts:[
    [2510,-1360,69],[2550,-1130,44],[2670,-920,21],[2860,-860,11],
    [3070,-980,28],[3110,-1260,52],[3160,-1520,78]]},
  {name:'Mercy Road', width:4.6, pts:[
    [3650,-1220,35],[3570,-1060,38],[3650,-940,32],[3650,-850,32],[3650,-747,32]]}
];

const grades = desertRoutes.flatMap(({pts,width}) => pts.slice(1).map(([x,z,y],i)=>{
  const [a,b,h]=pts[i], dx=x-a, dz=z-b;
  return {a,b,h,dx,dz,dy:y-h,inv:1/(dx*dx+dz*dz),width,
    minX:Math.min(a,x)-105,maxX:Math.max(a,x)+105,minZ:Math.min(b,z)-105,maxZ:Math.max(b,z)+105};
}));
function routeGrade(x,z,h) {
  let closest=Infinity, y=h, width=0;
  for (const s of grades) {
    if(x<s.minX || x>s.maxX || z<s.minZ || z>s.maxZ) continue;
    const u=x-s.a,v=z-s.b,t=clamp((u*s.dx+v*s.dz)*s.inv,0,1);
    const d=(u-t*s.dx)**2+(v-t*s.dz)**2;
    if(d>=closest)continue;
    closest=d;
    width=s.width;
    y=s.h+t*s.dy;
  }
  return lerp(y,h,sstep(width+27,98,Math.sqrt(closest)));
}

function redrockHeight(x,z,old) {
  const mix=sstep(1310,1590,x)+sstep(-1660,-1910,z);
  if(mix<=0) return old;
  const broad=fbm(x*.0033,z*.0033,4), fine=ridge(x*.016,z*.016,3);
  const shelves=sstep(.42,.51,broad)*31+sstep(.55,.59,broad)*47+sstep(.62,.66,broad)*32;
  let h=12+39*broad+10*fine+shelves+old*.68;
  // A narrow flooded slot opening into successive talus slopes and cliffs.
  const r=Math.hypot(z-canyonZ(x),Math.max(1580-x,x-3710,0));
  if(r<540) {
    const ledge=r+(fine-.52)*45+(broad-.45)*90;
    const wall=4 + sstep(24,42,ledge)*44 + sstep(60,81,ledge)*54
      + sstep(105,129,ledge)*51 + sstep(155,171,ledge)*31
      + Math.min(1,r/80)*(fine*18+50*(broad-.4));
    const bed=lerp(-4.5,2.5,sstep(8,25,r+5*(fine-.5)));
    h=lerp(lerp(bed,wall,sstep(23,40,r)),h,sstep(190,515,r));
  }
  return lerp(old,h,Math.min(1,mix));
}
export const JUNGLE = { x0: 555, x1: 2110, z0: -1240, z1: 340 };

// Share the same light gaps and irregular forest margin across scatter, terrain and fog.
export const marsh = {x:1800,z:-890,y:18,rx:64,rz:46};
export function marshRadius(x,z) {
  const u=x-marsh.x, v=z-marsh.z;
  return Math.hypot(u/marsh.rx,v/marsh.rz)
    + .09*Math.sin(u*.13+v*.07) + .065*Math.cos(v*.2-u*.05);
}

export function jungleCover(x,z) {
  if (x<JUNGLE.x0 || x>JUNGLE.x1 || z<JUNGLE.z0 || z>JUNGLE.z1) return 0;
  if (x>=1700 && z>=0) return 0;
  const edge = sstep(555,955,x+biomeDrift(x,z)) * (1-basinWeight(x,z))
    * sstep(-735-520*sstep(1330,1630,x),-530-510*sstep(1330,1630,x),z) * sstep(338,245,z);
  if (Math.abs(x-marsh.x)<85 && Math.abs(z-marsh.z)<64 && marshRadius(x,z)<1.04) return 0;
  const grove = .23 + .77*sstep(.22,.66,fbm(x*.012,z*.012,3));
  let cover=edge*grove;
  // Keep sunlit plazas and the gaps between trees in the settlements.
  for (const site of clearings) {
    const dx=Math.abs(x-site.x)-site.rx, dz=Math.abs(z-site.z)-site.rz;
    cover*=sstep(-6,20,Math.max(dx,dz));
  }
  return cover;
}

export const PADS = [
  { n:'Mercy', ...GHOST_TOWN, rx:72, rz:95, bl:85 },
  { n:'canopy court', x:1740,z:-602,rx:45,rz:46,h:42,bl:84 },
  { n:'base', x:794, z:-1290, rx:201, rz:101, h:.02, bl:55 },
  { n:'mesa', x:687, z:-977, rx:128, rz:185, h:.02, bl:50 },
  { n:'ridge villas',x:-314+HILLS_DX,z:-131,rx:112,rz:47,h:29,bl:46 },
  { n:'westside',x:-303+HILLS_DX,z:-40,rx:98,rz:37,h:29,bl:23 },
  { n:'hilltop',x:-480+HILLS_DX,z:-45,rx:53,rz:44,h:38,bl:25 },
  { n:'airstrip',x:3046,z:1020,rx:105,rz:135,h:.2,bl:66 },
  { n: 'temple',   x: 984, z: -70,  rx: 46, rz: 46, h: 1.5, bl: 130 },
  { n: 'research', x: 982, z: 96,   rx: 24, rz: 22, h: 1.5, bl: 40 },
  { n: 'cliffbase',x: 946, z: -122, rx: 34, rz: 14, h: 1.5, bl: 26 },
  { n: 'hideout',  x: 752, z: -890,  rx: 46, rz: 46, h: 0.02, bl: 40 },
  { n: 'outpost',  x: 674, z: -936,   rx: 22, rz: 18, h: 0.02, bl: 30 },
  { n: 'gas',      x: 648, z: -962,   rx: 22, rz: 18, h: 0.02, bl: 30 },
  { n: 'kapok',    x: 1100, z: 245, rx: 50, rz: 40, h: 1.5,  bl: 50 },
  { n: 'ruins',    x: 1020, z: -250, rx: 50, rz: 50, h: 30,  bl: 75 },
  { n: 'highland', x: 1210, z: -230, rx: 90, rz: 70, h: 32,  bl: 150 },
  { n: 'riverbend',x: 1060, z: 160, rx: 34, rz: 26, h: 1.5,  bl: 40 },
  { n: 'kyoto',    x: 2560, z: 1010, rx: 90, rz: 70, h: 12,  bl: 55 },
  { n: 'fuji5',    x: 2630, z: 700,  rx: 20, rz: 16, h: 18,  bl: 40 },
  { n: 'paddies',  x: 2800, z: 1280,  rx: 124, rz: 88, h: 27, bl: 110 },
  { n: 'fishing',  x: 2992, z: 760,  rx: 40, rz: 40, h: 1.0,  bl: 40 }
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
  let c = 1 - sstep(56, 130, Math.abs(z - 40));
  // Keep the road shoulders clear of the taller buttes.
  const dustbowl = z < -350 ? 715 : 645 - .34*(z+290);
  const loop = 700+.31*(z+170);
  c = Math.max(c,1-sstep(39,90,Math.abs(x-dustbowl)),
    1-sstep(28,82,Math.abs(x-loop)),1-sstep(30,82,Math.abs(z-230)),
    1-sstep(26,75,Math.abs(x-520-(z-50)*.24)));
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

const clearings=PADS.filter(p=>['temple','research','kapok','ruins','highland','riverbend','canopy court'].includes(p.n));

function jungleH(x, z) {
  const jx = x - 900;
  const plateau = sstep(-75, -365, z);
  const massif = Math.exp(-(((x - 1330) / 330) ** 2 + ((z + 560) / 360) ** 2)) * 78;
  const townShoulder = Math.exp(-(((x - 1310) / 500) ** 2 + ((z + 280) / 450) ** 2)) * 18 * sstep(100, -350, z);
  const hills = (fbm(x * 0.006 + 33, z * 0.006, 5) - 0.42) * 38 * sstep(0, 170, jx);
  const lowHills = (fbm(x * 0.009 + 11, z * 0.009, 4) - 0.35) * 9 * sstep(40, 200, jx);
  let h = 1.5 + Math.max(0, lowHills) * (1 - plateau) + plateau * (13.5 + Math.max(0, hills) + massif) + townShoulder + (fbm(x * 0.04, z * 0.04, 3) - 0.5) * 1.6;
  h = lerp(h, 1.5 + Math.max(0, lowHills) * 0.3, 1 - sstep(60, 190, 330 - z));
  return h;
}

// Blend the foothills into the existing port and college approaches.
function northH(x, z) {
  const valley = 10 * sstep(-43, -57, x) + 7 * sstep(171, 185, x) * sstep(457, 443, x);
  const ridge = 10 * sstep(-331, -345, x);
  const base = Math.max(valley, ridge) * sstep(999,1013,z);
  const distance = Math.max(-626-x,z-1116);
  const weight = sstep(0,160,distance);
  const college = 4 + 3*sstep(524,544,z) + 3*sstep(634,654,z);
  const west = lerp(college,8,sstep(734,754,z));
  const edge = lerp(west,12,sstep(996,1016,z));
  const approach = lerp(base,edge,sstep(-550,-626,x));
  return .18 + lerp(approach,metroHeight(x,z)+base,weight);
}
metro.gradeRoads(northH);

export const FUJI = { x: 2770, z: 640, r: 210, h: 128 };
export const VOLCANO = { x: 2690, z: 1940 };
export const villages = [[2450,1410,28], [2380,1710,48], [2410,2060,61], [2540,2340,32]];
for (const [x,z,h] of villages) PADS.push({x,z,h,rx:68,rz:45,bl:105});

// Surveyed benches on both sides of the mainland pass.
export const I88 = Object.freeze({
  x: 152,
  halfW: 11,
  deckHalfW: 10,
  groundY: 3.45,
  deckY: 11.5,
  bridgeY: 14.0,
  northY: 0.26,
  southEnd: -605,
  rampUpStart: -585,
  rampUpEnd: -490,
  deckStart: -490,
  deckEnd: 164,
  bridgeRampStart: 164,
  bridgeRampEnd: 216,
  bridgeStart: 216,
  bridgeEnd: 216 + LOS_AURA_DZ,
  rampDownStart: 216 + LOS_AURA_DZ,
  rampDownEnd: 416 + LOS_AURA_DZ,
  northEnd: 910 + LOS_AURA_DZ,
  westOpenings: [-596, ...[428, 448, 468, 738].map(z => z + LOS_AURA_DZ)],
  eastOpenings: [534 + LOS_AURA_DZ, 640 + LOS_AURA_DZ],
  openingHalf: 8
});

export const mountainRoad = { from: I88.southEnd, to: -1333, halfW: 10.4, dy: .085 };
const climbStart = -1030;
const summitX = 192, summitH = 246;
const entryGrade = .18;

function lowerRoadC(z) {
  const t = -585 - z;
  const bend = 116 + 64 * Math.sin(t * .019) + 24 * Math.sin(t * .052 + 1);
  return lerp(I88.x, bend, sstep(-615, -650, z));
}

const switchbacks = [
  [climbStart, lowerRoadC(climbStart)], [-1125, 35], [-1245, 255], [mountainRoad.to, summitX]
];

export function roadC(z) {
  if (z >= climbStart) return lowerRoadC(z);
  for (let i = 1; i < switchbacks.length; i++) {
    const [endZ, endX] = switchbacks[i];
    if (z < endZ) continue;
    const [startZ, startX] = switchbacks[i - 1];
    const t = (z - startZ) / (endZ - startZ);
    return lerp(startX, endX, .5 - .5 * Math.cos(Math.PI * t));
  }
  return summitX;
}

export function roadH(z) {
  if (z < climbStart) {
    const i = Math.min(climbStart - z, climbHeights.length - 1);
    const j = Math.floor(i);
    return lerp(climbHeights[j], climbHeights[Math.ceil(i)], i - j);
  }
  // Ease into a level forecourt at the pass, then resume the climb.
  const start = I88.groundY - mountainRoad.dy;
  if (z >= -642) return start + 5 * sstep(-605, -642, z);
  if (z >= -678) return start + 5;
  const climb = -678 - z;
  return start + 5 + entryGrade * (climb < 20 ? climb * climb / 40 : climb - 10);
}

// Grade the switchbacks by distance along the road, easing onto the summit.
const climbHeights = [];
const climbCenters = [];
{
  const start = roadH(climbStart);
  let distance = 0;
  for (let z = climbStart; z >= mountainRoad.to; z--) {
    const x = roadC(z);
    if (climbCenters.length) distance += Math.hypot(1, x - climbCenters.at(-1));
    climbCenters.push(x);
    climbHeights.push(distance);
  }
  const ease = 50;
  const grade = (summitH - start - entryGrade * ease / 2) / (distance - ease);
  for (let i = 0; i < climbHeights.length; i++) {
    const d = climbHeights[i];
    const entry = Math.min(d, ease);
    const exit = Math.max(0, d - (distance - ease));
    const entryRise = (entryGrade - grade) * entry * (1 - entry / (2 * ease));
    const exitRise = grade * exit * exit / (2 * ease);
    climbHeights[i] = start + grade * d + entryRise - exitRise;
  }
}

// Use the closest cross-section so the pavement stays level across each bend.
function gradeClimb(h, x, z) {
  const run = climbStart - z;
  let nearest = 0, distance = Infinity;
  for (let i = Math.max(0, Math.ceil(run - 36)); i <= Math.min(climbCenters.length - 1, run + 36); i++) {
    const d = (x - climbCenters[i]) ** 2 + (run - i) ** 2;
    if (d < distance) {
      distance = d;
      nearest = i;
    }
  }
  const blend = 1 - sstep(17, 36, Math.sqrt(distance));
  const next = Math.min(nearest + 1, climbCenters.length - 1);
  const prev = Math.max(nearest - 1, 0);
  const slope = (climbCenters[next] - climbCenters[prev]) / (next - prev);
  const along = (run - nearest + (x - climbCenters[nearest]) * slope) / (1 + slope * slope);
  return lerp(h, roadH(climbStart - nearest - along), blend);
}
export const mountainSites = [
  { x: 121, z: -659, gas: true, rx: 21, rz: 18 },
  ...[-704, -790, -840, -879, -968].map(z => ({ x: Math.round(roadC(z)) + 28, z, rx: 8, rz: 7 }))
].map(site => ({ ...site, h: roadH(site.z) }));
export const sunnyvaleCrossings = [[-120,-122],[-216,-206],[-312,-290],[-360,-374],[-456,-458]];

export const hamlets = [[-460,-1250,42], [389,-900,52], [-1100,-1510,96], [370,-1580,61]];
for (const [x,z,h] of hamlets) PADS.push({x,z,h,rx:54,rz:29,bl:65});

// Level frontages with the change in grade centered on cross streets.
export const frontageShifts = {
  south: [0,-6,0,0,6],
  west: [0,-7,5,1,9],
  northWest: [0,13],
  northEast: [0,-12]
};
// Local Los Aura coordinates. The western terraces rise across the streets
// so the driveways and the college grounds sit on level terrain.
export const palmHeights = {
  xs: [-626, -530, -434, -338],
  zs: [424, 534, 644, 744, 1006, 1116],
  width: 24
};

function palmHeightsGrade(x, z, ground) {
  const { xs, zs } = palmHeights;
  const edge = Math.max(xs[0] - x, zs[0] - z, z - zs[5]);
  if (edge > 124 || x > -320) return ground;
  const rise = (value, street) => sstep(street - 10, street + 10, value);
  const west = 2 * (1 - rise(x, xs[1])) + 2 * (1 - rise(x, xs[2]));
  const south = west + 3 * rise(z, zs[1]) + 3 * rise(z, zs[2]);
  const campus = lerp(south, 8, rise(z, zs[3]));
  const grade = lerp(campus, 10 + west * .5, rise(z, zs[4]));
  const eastEdge = lerp(-338, -320, sstep(744, 794, z));
  const blend = (1 - sstep(14, 124, edge)) * (1 - sstep(eastEdge - 14, eastEdge, x));
  return lerp(ground, .18 + grade, blend);
}
const districts = [
  [-608,128,-240,-48,[2,4,6,8,7,5,3],frontageShifts.south],
  [204,472,-164,-84,[1,3,5,3,0]],
  [-346,-226,456,64,[0,2,4,6,8,8],frontageShifts.west],
  [-322,-50,880,84,[8,10],frontageShifts.northWest],
  [178,450,880,84,[5,7],frontageShifts.northEast],
  [2180,2500,324,60,[5,3,1]]
];
export function cityRise(x,z) {
  let height = 0;
  for (const [left,right,start,pitch,levels,shifts] of districts) {
    if (x < left-22 || x > right+22) continue;
    const t = (z-start)/pitch;
    if (t < -1.15 || t > levels.length+.15) continue;
    const i = clamp(Math.floor(t),0,levels.length-2);
    const grade = (t-i-.5)*Math.abs(pitch) - Math.sign(pitch)*(shifts?.[i+1] || 0);
    const rise = lerp(levels[i],levels[i+1],sstep(-6,6,grade));
    // Keep both frontages level. The climb starts under the first cross street.
    if (shifts === frontageShifts.south && t < 0) {
      height = Math.max(height, rise * sstep(-22,0,Math.min(x-left,right-x)) * sstep(-210,-222,z));
      continue;
    }
    height = Math.max(height, rise * sstep(-22,0,Math.min(x-left,right-x))
      * sstep(-1.15,-.6,Math.min(t,levels.length-1-t)));
  }
  return height;
}

// Starter shelter in the central Eastgate industrial yard.
export const STARTER_HOME = { x: 338, z: -500, y: 0.24 + cityRise(338, -500) };

// Keep the valley road on a steady incline between settlement terraces.
export const pass = [[2600,1090,12],[2520,1210,20],...villages];
// A short spur leads out of Kyoto to the terraced fields.
const farmRoad = [[2600,1090,12],[2650,1170,27],[2670,1270,27],[2670,1360,27]];
function gradePass(h,x,z,route) {

  for(let i=1;i<route.length;i++) {
    const [ax,az,ay]=route[i-1], [bx,bz,by]=route[i];
    if(z>bz && i<route.length-1) continue;
    const t=clamp((z-az)/(bz-az),0,1);
    const margin = route === farmRoad ? 0 : Math.min(46,(bz-az)*.16);
    const y=lerp(ay,by,clamp((z-az-margin)/(bz-az-2*margin),0,1));
    const distance=Math.hypot(x-lerp(ax,bx,t),z-lerp(az,bz,t));
    return lerp(y,h,sstep(24,76,distance));
  }
  return h;
}

function japanH(x, z) {
  if (z > 1110) {
    const spineX = 2660 + 100 * Math.sin(z * .008);
    const ridges = ridge(x*.004,z*.004,4);
    const relief = 12 + 62*ridges + 95*Math.exp(-(((x-spineX)/180)**2)) * (.4+.6*ridges);
    const r = Math.hypot(x-VOLCANO.x,z-VOLCANO.z);
    const cone = 263 - .71 * Math.max(0,r-38) + (ridges-.55)*Math.min(35,r*.23);
    const summit = lerp(210,cone,sstep(17,38,r));
    const south = Math.max(relief,summit);
    if (z >= 1350) return south;
    return lerp(japanBase(x,z),south,sstep(1110,1350,z));
  }
  return japanBase(x,z);
}
function japanBase(x,z) {
  let h = 0.2;
  const spine = Math.exp(-(((x - 2740) / 210) ** 2)) * (0.45 + 0.55 * sstep(300, 560, z)) * 40;
  const rolling = (fbm(x * 0.006 + 7, z * 0.006, 5) - 0.4) * 34 * sstep(2360, 2620, x);
  h += Math.max(0, rolling) + spine * (0.6 + 0.4 * fbm(x * 0.01, z * 0.01, 3));
  const dF = Math.hypot(x - FUJI.x, z - FUJI.z);
  h += FUJI.h * Math.pow(1 - sstep(24, FUJI.r, dF), 1.6) * (1 - 0.18 * sstep(24,75,dF) * ridge(x * 0.03, z * 0.03, 2));
  const tokyo = 1 - sstep(0, 150, Math.hypot(Math.max(Math.abs(x - 2340) - 190, 0), Math.max(Math.abs(z - 650) - 210, 0)));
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
  return sstep(front + 85, front - 255, z) * (1-sstep(1280,1570,x));
}

export const frostCreekX = z => -900 + HILLS_DX + Math.sin((z-FROST.dz)*.05)*30 + Math.sin((z-FROST.dz)*.017+1.3)*18;
export const auraRiverX = z => 34 + 40 * Math.sin((-585 - z) * .019)
  + 11 * Math.sin(z * .034 + .6);

// Widths are measured along X, like the water mesh. The ribbon extends
// partway into the bank so the terrain defines the visible shoreline.
export const channels = {
  riverX: { x: auraRiverX, start: -999, end: -591, width: 7, depth: 2.8,
    level: z => .08 + .137 * (-591 - z) },
  frostCreekX: { x: frostCreekX, start: -609, end: -433, width: 5, depth: 1.65,
    level: z => 47.4 - .019 * (z + 609) - 2.7 * sstep(-485, -433, z) },
  jadeRiverX: { x: z => 1440 + 37*Math.sin(z*.013) + 9*Math.sin(z*.038), start:-665, end:300,
    width:14, depth:3.8, level:z => 1.04 + 60*sstep(-60,-590,z) + 7*sstep(-410,-665,z) - 1.19*sstep(195,297,z) },
  jungleRiverX: { x: jungleRiverX, start: -700, end: 300, width: 8, depth: 3.25,
    level: z => lerp(riverBedY(Math.min(z, 240)) - .34, SEA, sstep(215, 295, z)) }
};
function localChannel(x, z) {
  if (z >= -1055 && z <= -535 && x > -80 && x < 150) return channels.riverX;
  if (z >= -665 && z <= -377 && x > -1010 + HILLS_DX && x < -790 + HILLS_DX) return channels.frostCreekX;
  if (z >= -760 && z <= 360 && x > 810 && x < 1080) return channels.jungleRiverX;
  if (z>=-732 && z<=365 && x>1325 && x<1555) return channels.jadeRiverX;
  return null;
}

function channelHeight(h, x, z, river) {
  const dx = Math.abs(x - river.x(z));
  const reach = river === channels.riverX ? Math.min(56, roadC(z) - river.x(z) - 17) : river.width + 49;
  if (dx >= reach) return h;
  const end = Math.max(river.start - z, z - river.end);
  const level = river.level(clamp(z, river.start, river.end));
  const radius = Math.hypot(dx, Math.max(0, end + river.width));
  const width = river.width * (.89 + .075 * Math.sin(z * .073));
  const bed = level - river.depth * (.91 + .09 * Math.sin(z * .12));
  const bank = level + (river===channels.frostCreekX ? .49 : .30) + .66 * sstep(8, 23, radius);
  const profile = lerp(bed, bank, sstep(width * .29, width, radius));
  return lerp(profile, h, sstep(river.width + 1, reach, radius));
}

export function planHeight(x, z) {
  if (x < -1060 && x > -3262 && z > -2012 && z < 462) return montHeight(x,z,originalHeight);
  return originalHeight(x,z);
}
function originalHeight(x,z) {
  return upperHeight(x, z, northRange(x, z, basePlanHeight(x, z), fbm, baseLandSDF));
}
function basePlanHeight(x, z) {
  const north = x < 1150 && z > 750;
  return localPlanHeight(x, north ? z - LOS_AURA_DZ : z, north);
}
function localPlanHeight(x, z, north) {
  // Beyond these conservative island bounds even maximum shoreline warp
  // leaves more than 48 m of open sea. The depth blend is saturated there.
  const offshore = x < (north ? -3100 : -1970 + HILLS_DX) || x > 4140 || z < -2730 || z > (north ? 3300 : 2800)
    || (x > 3400 && z > -200);
  const d = offshore ? -48 : originalLandSDF(x, z, north);
  if (d <= 0) {
    const t = sstep(0, 48, -d);
    const undulate = (Math.sin(x * 0.08) * Math.cos(z * 0.08) * 0.18 + Math.sin(x * 0.19 + z * 0.15) * 0.05) * t;
    return lerp(SEA - 0.02, -6.8, t) + undulate;
  }

  let h = 0.02;
  const climateX = x + biomeDrift(x, z);
  const wJungle = sstep(555, 1040, climateX);
  const wJapan = z < 0 ? 0 : sstep(1700, 1760, x);
  const wNorth = (north ? 1 : 0) * (1 - wJapan);

  if (wJapan > 0.5) {
    h = japanH(x,z);
  } else if (wNorth > 0.5) {
    h = northH(x, z);
    if (x < -626 || z > 1116) h = metro.grade(x,z,h);
  } else {
    let base;
    const urb = 1 - sstep(0, 60, Math.max(ANCHORS.sunnyvale.x0 - x, x - ANCHORS.sunnyvale.x1, ANCHORS.sunnyvale.z0 - z, z - ANCHORS.sunnyvale.z1));
    const dH = .02 + sstep(470,720,x) * (12 + 24*fbm(x*.006,z*.006,3)) * sstep(36,130,Math.abs(z-40));
    const jH = wJungle === 0 ? 0 : jungleH(x, z);
    base = lerp(dH, jH, wJungle);
    base = lerp(base, 0.0, urb);
    const shelf = 1 - sstep(0, 40, Math.max(ANCHORS.woods.x0 - x, x - ANCHORS.woods.x1, ANCHORS.woods.z0 - z, z - ANCHORS.woods.z1));
    base = lerp(base, 0.17, shelf);
    h = base;

    if (LEG.hills) {
      const hw = sstep(-170, -215, x-HILLS_DX) * sstep(-810, -400, z + (climateX - x))
        * (1 - sstep(-1510, -1760, x-HILLS_DX)) * sstep(0, 320, d);
      if (hw > 0) {
        const hv = LEG.hills(x, z);
        h = lerp(h, hv, hw);
      }
    }
    if (LEG.mountains) {
      const mw = mountainWeight(x, z, climateX - x);
      if (mw > 0) {
        const pass = 1 - sstep(14, 125, Math.abs(x - LEG.roadC(z)));
        const blocks = Math.max(-630 - x, x - 478, -568 - z, 0);
        const weight = lerp(mw * sstep(0, 116, blocks), sstep(-573, -585, z), pass);
        h = lerp(h, LEG.mountains(x, z), weight);
      }
    }
  }

  const dry = basinWeight(x,z);
  if (dry>0) {
    const u=x-REDROCK.dx, v=z-REDROCK.dz;
    h=lerp(h,redrockHeight(x,z,desertH(u,v,desertCalm(u,v))),dry);
    if(x>1210) h=routeGrade(x,z,h);
  }
  // The road crosses the foothills through a low saddle east of Eastgate.
  if (x>400 && x<700 && z<-540 && z>-980) {
    const t=clamp((-z-542)/394,0,1);
    const center=464+126*(1-(1-t)**2);
    const grade=6*Math.sin(Math.PI*t)**2;
    const separation=Math.abs(x-center);
    h=lerp(grade+.02,h,sstep(32,106,separation));
  }
  const snow = frostWeight(x,z);
  if (snow>0) h=lerp(h,40+(LEG.alpine?.(x-FROST.dx,z-FROST.dz) ?? 8),snow);

  for (let i = 0; i < PADS.length; i++) {
    const p = PADS[i];
    const dx = Math.abs(x - p.x) - p.rx;
    if (dx >= p.bl) continue;
    const dz = Math.abs(z - p.z) - p.rz;
    if (dz >= p.bl) continue;
    const o = Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
    if (o < p.bl) h = lerp(p.h, h, sstep(0, p.bl, o));
  }

  // Keep the switchback clear of the retaining slopes below Westside.
  const hx = x - HILLS_DX;
  if (hx < -180 && hx > -435 && z > -85 && z < 80) {
    const u = -196-hx, roadZ=45*Math.sin(Math.min(u,236)*.02);
    const grade = Math.min(29,38*sstep(0,230,u))+9*sstep(180,230,u);
    h=lerp(grade,h,sstep(9,Math.max(16,Math.min(42,roadZ+5)),Math.abs(z-roadZ)));
  }
  if (hx < -340 && hx > -590 && z < -85 && z > -560) {
    const t=clamp((-z-105)/350,0,1);
    const offset=Math.abs(hx+415+90*(1-(1-t)**3));
    const weight=(1-sstep(26,68,offset))*sstep(85,97,-z)*sstep(386,402,-hx)*sstep(560,420,-z);
    h=lerp(h,29+18*t,weight);
  }

  if (x>2280 && x<2770 && z>=1014 && z<2440) {
    h = gradePass(h,x,z,pass);
    if (z<1440) h = gradePass(h,x,z,farmRoad);
  }

  // The Tokyo grids sit below Kyoto. Grade their outskirts
  // after landmark pads, which otherwise spill into houses and streets.
  if (x > 2100 && x < 2570) {
    const edge = Math.max(2180 - x, x - 2500, 284 - z, z - 994);
    h = lerp(.2, h, sstep(0, 52, edge));
  }

  if ((x > -650 && x < 500 && z > -610 && z < 1070) || (x>2150 && x<2530 && z>250 && z<520)) {
    const rise = cityRise(x,z);
    if (north && z > 750) {
      const estate = Math.max(sstep(-53,-67,x), sstep(181,195,x)*sstep(447,433,x));
      h += rise * estate * sstep(831,845,z) * sstep(1013,999,z);
    } else h += rise;
  }
  const beach = lerp(SEA + 0.02, 0.2, sstep(0, 10, d));
  const interior = sstep(6, north ? 44 : 40 + Math.min(162, h * 1.6), d);
  let out = lerp(beach, h, interior);
  const river = localChannel(x, z);
  if (river) out = channelHeight(out, x, z, river);
  if (Math.abs(x-marsh.x)<135 && Math.abs(z-marsh.z)<100) {
    const r=marshRadius(x,z);
    const mud=marsh.y-2.1+.24*Math.sin(x*.19)*Math.cos(z*.17);
    const bank=lerp(mud,marsh.y+.85,sstep(.6,1.12,r));
    const edge=Math.max(Math.abs(x-marsh.x)/76,Math.abs(z-marsh.z)/55);
    out=lerp(bank,out,sstep(1.04,1.62,edge));
  }
  if (x > 230 && x < 330 && z > 138 && z < 162) {
    const r = Math.hypot(Math.max(244 - x, x - 316, 0), z - 150);
    out = lerp(lerp(-1.18, .17, sstep(.9, 3.1, r)), out, sstep(4, 10, r));
  }
  // Grade the cross streets through the gap between the two city grids.
  if (x >= 120 && x <= 212 && z >= -475 && z <= -100) {
    for (const [west, east] of sunnyvaleCrossings) {
      const t = (x - 120) / 92;
      const offset = Math.abs(z - lerp(west, east, t));
      if (offset > 18) continue;
      const grade = lerp(cityRise(120, west), cityRise(212, east), t);
      const weight = sstep(0, 12, Math.min(x - 120, 212 - x)) * (1 - sstep(8, 18, offset));
      out = lerp(out, grade, weight);
    }
  }
  if (x > 0 && x < 270 && z < -555 && z > climbStart - 30) {
    const center = roadC(z);
    const bankX = auraRiverX(z);
    const distance = Math.abs(x - center);
    // The winding road needs a wider horizontal cut on its diagonal sections.
    const width = x < center ? Math.min(52, center - bankX - 15) : 54;
    const pass = sstep(-570, -585, z) * (1 - sstep(width, width + 30, distance))
      * sstep(climbStart - 30, climbStart, z);
    const bank = sstep(14, 21, x - bankX);
    out = lerp(out, roadH(z), pass * bank);
    // Keep the west entrance level with the last Sunnyvale block and the on-ramp.
    if (z > -610 && x < I88.x) {
      const accessX = lerp(120, 141, sstep(-570, -596, z));
      const accessY = lerp(3, roadH(I88.southEnd), sstep(-560, -596, z));
      const access = (1 - sstep(8, 18, Math.abs(x - accessX))) * sstep(-555, -565, z) * sstep(-610, -601, z);
      out = lerp(out, accessY, access);
    }
    for (const site of mountainSites) {
      const edge = Math.max(Math.abs(x - site.x) - site.rx, Math.abs(z - site.z) - site.rz);
      const blend = site.gas ? bank * (1 - sstep(5, 14, edge))
        : (1 - sstep(4, 14, edge)) * sstep(13, 18, x - center);
      if (blend > 0) out = lerp(out, site.h, blend);
    }
  }
  if (z < climbStart && z > mountainRoad.to - 36 && x > 0 && x < 290) {
    out = gradeClimb(out, x, z);
  }
  if (!north) return out;
  if (z > 999 && x >= -338) return out;
  const palm = palmHeightsGrade(x, z, out);
  const edge = Math.max(-626 - x, z - 1116);
  return lerp(palm, out, sstep(-9, 9, edge));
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

export function basinWeight(x,z) {
  if(x<340 || x>4200 || z<-2850 || z>-160) return 0;
  const coast=sdBox(x,z,2270,-1510,1730,1070,360)
    - 740*(1-sstep(1800,2440,x))*sstep(-1580,-840,z);
  // Overlapping basins follow the ridge, oil fields and southern wind farm.
  const edge=Math.min(
    48-coast,
    Math.hypot(x-964,(z+1180)*.86)-412,
    Math.hypot(x-1110,(z+1480)*.90)-212,
    Math.hypot(x-743,(z+986)*.86)-217,
    Math.hypot((x-1152)*.63,z+871)-173);
  return 1-sstep(-12,145,edge+biomeDrift(x,z)*.8);
}
function frostWeight(x,z) {
  const a=ANCHORS.frost;
  const dx=Math.max(0,a.x0-x,x-a.x1), dz=Math.max(0,a.z0-z,z-a.z1);
  if(dx>184 || dz>184)return 0;
  return 1-sstep(0,146,Math.hypot(dx,dz)*(1+biomeDrift(x,z)*.003));

}

export function regionWeights(x, z, h = Infinity) {
  const worldZ = z;
  if (x < 1150 && z > 750) z -= LOS_AURA_DZ;
  const climateX = x + biomeDrift(x, z);
  const jp = z < 0 ? 0 : sstep(1640, 1810, x);
  const north = (worldZ > 750 && x < 1150 ? 1 : 0) * (1 - jp);
  const south = 1 - jp - north;
  const desert = basinWeight(x,z), alpine = frostWeight(x,z);
  const mountains = (1-sstep(-90,0,montDistance(x,worldZ)))*(1-desert)*(1-alpine)*south * mountainWeight(x, z, climateX - x);
  const jungle = (1-desert)*south * sstep(555, 1040, climateX) * (1 - mountains);
  const hills = south * sstep(-170, -260, x-HILLS_DX) * (1 - mountains);
  const river = localChannel(x, z);
  let bank = Math.abs(x-marsh.x)<85 && Math.abs(z-marsh.z)<64
    ? 1-sstep(.94,1.2,marshRadius(x,z)) : 0;
  if (river && z >= river.start && z <= river.end) {
    const width = river.width;
    bank = (1 - sstep(width * .7, width + 5, Math.abs(x - river.x(z))))
      * (1 - sstep(.28, .92, h - river.level(z)));
  }
  let shore = h < -.15 ? 1 : h >= 1.6 ? 0
    : (1 - sstep(.18, 1.6, h)) * (1 - sstep(8, 37, landSDF(x, worldZ)));
  // A broad dry berm below the last city street, feathered into the dunes.
  if (worldZ > 75 && worldZ < 270 && x > -144 && x < 187) {
    const edge = 77 + 2*Math.sin(x*.085);
    const beach = sstep(-144,-110,x)*(1-sstep(151,187,x))
      * sstep(edge,edge+10,worldZ)*(1-sstep(246,270,worldZ));
    shore = Math.max(shore, beach);
  }
  if (worldZ > 750 && x > -250 && x < 150) {
    const sand = sstep(-250,-200,x)*(1-sstep(110,150,x))*(1-sstep(390,425,z));
    shore = Math.max(shore,sand);
  }
  return { jp, north, south, jungle, mountains, hills, desert, alpine, shore, bank, drift: climateX - x };
}

export const ZONES = [];
export function addZone(name, x0, x1, z0, z1, pri = 1) { ZONES.push({ name, x0, x1, z0: z0 + (x1 < 1650 && z0 >= 380 ? LOS_AURA_DZ : 0), z1: z1 + (x1 < 1650 && z0 >= 380 ? LOS_AURA_DZ : 0), pri }); }
export function planZone(x, z) {
  let best = null;
  for (let i = 0; i < ZONES.length; i++) {
    const q = ZONES[i];
    if (x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1 && (!best || q.pri >= best.pri)) best = q;
  }
  return best ? best.name : null;
}

export function planBiome(x, z) {
  if (montDistance(x,z) >= 0) return 'city';
  if (x < 1150 && z > 350 && landSDF(x,z) <= 0) return 'sea';
  if (x >= 1700 && z >= 0) {
    if (landSDF(x, z) <= 0) return 'sea';
    const dF = Math.hypot(x - FUJI.x, z - FUJI.z);
    return dF < FUJI.r * 0.5 ? 'alpine' : 'japan';
  }
  if (x < 1150 && z > 750) z -= LOS_AURA_DZ;
  if (z >= 380) {
    if (z > 1000 || x < -350) return 'highland';
    return 'city';
  }
  if (basinWeight(x,z)>.5) return 'desert';
  if (frostWeight(x,z)>.5) return 'alpine';
  if (x>=740 && z<345 && z>-650-590*sstep(1330,1620,x)) return landSDF(x,z)>0 ? 'jungle' : 'sea';
  if (z <= -590) return 'mountains';
  if (z >= 108 && z <= 208) {
    if (x >= -52 && x < 28) return 'woods';
    if (x >= 28 && x <= 138) return 'cove';
  }
  if (x < -200 + HILLS_DX && z > -590 && z < 320) return 'hills';
  return 'city';
}

export default { HILLS_DX, jungleCover, I88, roadC, roadH, mountainRoad, mountainSites, sunnyvaleCrossings, AIRFIELD, REDROCK, FROST, VOLCANO, villages, hamlets, pass, farmRoad, channels, frostCreekX, auraRiverX, fullMapTransform, regionWeights, addZone, planZone, ZONES, SEA, EXTENT, planHeight, landSDF, planBiome, setLegacy, PADS, DESERT, JUNGLE, DESERT_TOWNS, FUJI, JP_DX, JUNGLE_DX, jungleRiverX, riverBedY };

export function landSDF(x, z) {
  return Math.max(baseLandSDF(x, z), upperInside(x, z), montDistance(x,z)+65);
}
