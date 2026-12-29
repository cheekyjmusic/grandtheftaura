// REALISTIC_HUMANS_V1
import * as THREE from 'three';
import { GPU, addMaterialEffect } from './gpu.js';
import { characterSurface } from './gpuCharacters.js';
import { applyCharacterLibrary, inkUrl } from './characterLibrary.js';
import { addPhotoDetail } from './characterFaces.js';
import { colorToHex, levelData } from './levelData.js';
import { hooks } from './state.js';
import { makeMat, makeSharedMat } from './engine.js';
import { applyModelPreset } from './assets.js';
import { buildSportsCar } from './vehicles.js';
import { buildSportsCarMesh } from './vehicleAssets.js';

const _boxGeoCache = new Map();
function sharedBoxGeo(sx, sy, sz) {
  const key = `${sx.toFixed(3)}|${sy.toFixed(3)}|${sz.toFixed(3)}`;
  let g = _boxGeoCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(sx, sy, sz);
    g.userData.shared = true;
    _boxGeoCache.set(key, g);
  }
  return g;
}

const _cylCache = new Map();
export function sharedCylGeo(rt, rb, h, seg) {
  const key = `${rt}|${rb}|${h}|${seg}`;
  let g = _cylCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(rt, rb, h, seg);
    g.userData.shared = true;
    _cylCache.set(key, g);
  }
  return g;
}

const _sphereCache = new Map();
export function sharedSphereGeo(r, ws = 8, hs = 6) {
  const key = `${r.toFixed(3)}|${ws}|${hs}`;
  let g = _sphereCache.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(r, ws, hs);
    g.userData.shared = true;
    _sphereCache.set(key, g);
  }
  return g;
}

const _stdCache = new Map();
export function cachedStd(hex, opts) {
  const key = `${hex}|${opts ? JSON.stringify(opts) : ''}`;
  let m = _stdCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial(Object.assign({ color: hex }, opts || {}));
    m.userData.shared = true;
    _stdCache.set(key, m);
  }
  return m;
}

const _basicCache = new Map();
function cachedBasic(hex, opts) {
  const key = `${hex}|${opts ? JSON.stringify(opts) : ''}`;
  let m = _basicCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial(Object.assign({ color: hex }, opts || {}));
    m.userData.shared = true;
    _basicCache.set(key, m);
  }
  return m;
}

const _makeMatCache = new Map();
function cachedMakeMat(hex, opts) {
  const key = `${hex}|${opts ? JSON.stringify(opts) : ''}`;
  let m = _makeMatCache.get(key);
  if (!m) {
    m = makeMat(hex, opts);
    m.userData.shared = true;
    _makeMatCache.set(key, m);
  }
  return m;
}

const _furTexCache = new Map();
function getCachedPeltBump(style = 'fur') {
  if (_furTexCache.has(style)) return _furTexCache.get(style);
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 64, 64);

  const strokes = style === 'fur' ? 260 : 180;
  const len = style === 'fur' ? 11 : 6;
  for (let i = 0; i < strokes; i++) {
    const x = (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) % 1 * 64;
    const y = (Math.sin(i * 78.233) * 43758.5453 % 1 + 1) % 1 * 64;
    const shade = i % 2 === 0 ? 168 : 92;
    ctx.strokeStyle = `rgb(${shade},${shade},${shade})`;
    ctx.lineWidth = style === 'fur' ? 1.4 : 1.0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (i % 3 - 1) * 1.2, y + len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.userData.shared = true;
  _furTexCache.set(style, tex);
  return tex;
}

const _peltMatCache = new Map();
function cachedPeltMat(hex, style = 'fur', roughness = 0.86, bumpScale = 0.022) {
  const key = `${hex}|${style}|${roughness}|${bumpScale}`;
  let m = _peltMatCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: hex,
      roughness,
      metalness: 0.02,
      bumpMap: getCachedPeltBump(style),
      bumpScale,
      flatShading: false
    });
    m.userData.shared = true;
    _peltMatCache.set(key, m);
  }
  return m;
}

let _clothTextures = null;
function getClothTextures() {
  if (_clothTextures) return _clothTextures;
  const size = 256;
  const weaveCanvas = document.createElement('canvas');
  weaveCanvas.width = size; weaveCanvas.height = size;
  const wCtx = weaveCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size; bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const wImg = wCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const tau = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const vy = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const vx = (x / size) * tau;
      const warp = Math.sin((x / 8) * tau);
      const weft = Math.sin((y / 8) * tau);
      const twill = Math.sin(((x + y) / 16) * tau) * 0.42;
      const cross = Math.sin(((x - y) / 16) * tau) * 0.14;
      const fold = (Math.sin(vx * 2 + Math.sin(vy * 3) * 0.6) * 0.5 + Math.sin(vy * 2 - vx) * 0.5) * 0.24;
      const hRaw = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const grain = (hRaw - Math.floor(hRaw)) - 0.5;
      const thread = (warp * 0.34 + weft * 0.34 + twill + cross) * 0.45 + grain * 0.12;

      const albedoVal = Math.max(208, Math.min(255, Math.round(238 + thread * 15 + fold * 9)));
      wImg.data[idx] = wImg.data[idx + 1] = wImg.data[idx + 2] = albedoVal;
      wImg.data[idx + 3] = 255;

      const bumpVal = Math.max(0, Math.min(255, Math.round(128 + thread * 88 + fold * 40)));
      bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bumpVal;
      bImg.data[idx + 3] = 255;
    }
  }

  wCtx.putImageData(wImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(weaveCanvas);
  map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2.5, 2.5);
  map.anisotropy = 4;
  if ('colorSpace' in map && THREE.SRGBColorSpace) map.colorSpace = THREE.SRGBColorSpace;
  map.userData = { shared: true };
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping; bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2.5, 2.5);
  bumpMap.anisotropy = 4;
  bumpMap.userData = { shared: true };
  bumpMap.needsUpdate = true;

  _clothTextures = { map, bumpMap };
  return _clothTextures;
}

export function makeClothMat(color, options = {}) {
  const tex = getClothTextures();
  const mat = makeMat(toHex(color, 0x1e293b), { characterSurface: true, flatShading: false, metalness: 0, roughness: 0.94, envMapIntensity: 0.3 });
  mat.map = tex.map;
  mat.bumpMap = tex.bumpMap;
  mat.bumpScale = options.bumpScale ?? 0.018;
  // Height is not roughness. Dark weave texels otherwise become glossy.
  mat.roughness = options.roughness ?? 0.94;
  mat.needsUpdate = true;
  return mat;
}

export function makeSkinMat(color = 0xe2a87e) {
  return makeMat(toHex(color, 0xe2a87e), { characterSurface: true, flatShading: false, metalness: 0, roughness: 0.78, envMapIntensity: 0.5 });
}

function hash01(n) {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function hashPick(arr, id, salt) {
  return arr[Math.floor(hash01(id * 7.13 + salt * 31.7) * arr.length) % arr.length];
}

function boxMesh(sx, sy, sz, mat) {
  return new THREE.Mesh(sharedBoxGeo(sx, sy, sz), mat);
}

function topPivotCylinder(radiusTop, radiusBottom, height, radialSegments = 10) {
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments);
  geo.translate(0, -height / 2, 0);
  return geo;
}

function jointSphere(radius, segments = 8) {
  return new THREE.SphereGeometry(radius, segments, segments);
}

function clothBox(w, h, d) {
  return new THREE.BoxGeometry(w, h, d);
}

export const SKINS = [0xf1c8a5, 0xe2a87e, 0xd99b72, 0xb97a57, 0x8d5a3c, 0x6b4129];
export const HAIRS = [0x1c1917, 0x3b2a1a, 0x6b3f1d, 0xb8860b, 0xc2410c, 0x0f172a];

export const SKIN_TONES = {
  porcelain: 0xf6d5c3,
  fair: 0xf0c2a6,
  light: 0xe8b492,
  warm: 0xe2a87e,
  olive: 0xd19a6e,
  tan: 0xc28558,
  brown: 0x9c623c,
  deep: 0x6b3e26
};

export const HAIR_COLORS = {
  black: 0x111827,
  darkBrown: 0x291d18,
  brown: 0x4a3222,
  chestnut: 0x6b3a24,
  auburn: 0x7c2d12,
  ginger: 0xb45309,
  blonde: 0xd9a74a,
  platinum: 0xe5e7eb,
  gray: 0x9ca3af,
  silver: 0xd1d5db,
  white: 0xf3f4f6,
  blue: 0x2563eb,
  pink: 0xdb2777,
  purple: 0x7c3aed,
  green: 0x059669
};

export const HAIRSTYLES = [
  'none', 'buzz', 'fade', 'short', 'parted', 'spiky',
  'pompadour', 'curly', 'afro', 'mohawk', 'bob', 'long', 'ponytail', 'bun'
];

const IRIS_COLORS = [0x3b2a1a, 0x1e40af, 0x166534, 0x44403c];
const PACK_COLORS = [0x16a34a, 0xf59e0b, 0x2563eb, 0xdb2777];
const TEEN_STYLES = ['cap', 'mohawk', 'long', 'short'];
const ADULT_STYLES = ['short', 'short', 'long', 'bald'];

export const OUTFIT_PRESETS = {
  casual: { topStyle: 'longsleeve', bottomStyle: 'pants', shoeStyle: 'sneakers', bodyColor: 0x1e293b, accentColor: 0x0f172a, cuffColor: 0x334155 },
  streetwear: { topStyle: 'hoodie', bottomStyle: 'cargo', shoeStyle: 'sneakers', bodyColor: 0x991b1b, accentColor: 0x1f2937, cuffColor: 0x7f1d1d },
  summer: { topStyle: 'tshirt', bottomStyle: 'shorts', shoeStyle: 'sneakers', bodyColor: 0x0284c7, accentColor: 0xd6c7a9, cuffColor: 0x0369a1 },
  beach: { topStyle: 'tank', bottomStyle: 'shorts', shoeStyle: 'sandals', bodyColor: 0xf59e0b, accentColor: 0x0ea5e9, cuffColor: 0xd97706 },
  suit: { topStyle: 'suit', bottomStyle: 'pants', shoeStyle: 'dress', bodyColor: 0x111827, accentColor: 0x111827, cuffColor: 0xf8fafc, undershirtColor: 0xf8fafc, tieColor: 0xb91c1c },
  cop: { topStyle: 'cop', bottomStyle: 'pants', shoeStyle: 'boots', bodyColor: 0x1e3a8a, accentColor: 0x172554, cuffColor: 0x1d4ed8, hat: 'police_hat' },
  doctor: { topStyle: 'labcoat', bottomStyle: 'pants', shoeStyle: 'sneakers', bodyColor: 0xf8fafc, undershirtColor: 0x0d9488, accentColor: 0x0f766e, cuffColor: 0xe2e8f0 },
  worker: { topStyle: 'tshirt', bottomStyle: 'cargo', shoeStyle: 'boots', bodyColor: 0xea580c, accentColor: 0x1e3a8a, cuffColor: 0xc2410c, hat: 'cap' },
  athlete: { topStyle: 'tank', bottomStyle: 'shorts', shoeStyle: 'sneakers', bodyColor: 0x16a34a, accentColor: 0x14532d, cuffColor: 0x15803d },
  punk: { topStyle: 'jacket', bottomStyle: 'pants', shoeStyle: 'boots', bodyColor: 0x18181b, undershirtColor: 0xdc2626, accentColor: 0x27272a, cuffColor: 0x3f3f46, hairstyle: 'mohawk', hairColor: 0xdb2777 }
};

function toHex(c, fallback) {
  if (c === undefined || c === null || c === '') return fallback;
  if (typeof c === 'number' && Number.isFinite(c)) return c;
  if (typeof c === 'string') {
    const key = c.trim();
    if (key in SKIN_TONES) return SKIN_TONES[key];
    if (key in HAIR_COLORS) return HAIR_COLORS[key];
    try {
      return new THREE.Color(key).getHex();
    } catch (_) {
      return fallback;
    }
  }
  return fallback;
}

function resolveAgeCategory(age) {
  if (typeof age === 'number' && Number.isFinite(age)) {
    if (age < 13) return 'child';
    if (age < 18) return 'teen';
    if (age >= 62) return 'senior';
    return 'adult';
  }
  const normalized = String(age || 'adult').toLowerCase();
  if (normalized === 'kid' || normalized === 'child') return 'child';
  if (normalized === 'teen' || normalized === 'youth') return 'teen';
  if (normalized === 'elder' || normalized === 'old' || normalized === 'senior') return 'senior';
  return 'adult';
}

function resolveBuildProfile(build = 'average') {
  switch (String(build).toLowerCase()) {
    case 'slim':
    case 'thin':
      return { torsoW: 0.88, torsoD: 0.88, limbW: 0.86, hipW: 0.90 };
    case 'athletic':
    case 'muscular':
      return { torsoW: 1.12, torsoD: 1.06, limbW: 1.12, hipW: 1.00 };
    case 'heavy':
    case 'stocky':
      return { torsoW: 1.24, torsoD: 1.28, limbW: 1.16, hipW: 1.20 };
    case 'average':
    default:
      return { torsoW: 1.0, torsoD: 1.0, limbW: 1.0, hipW: 1.0 };
  }
}


// ============================================================================
//  PROCEDURAL HUMANOID KIT
//  ---------------------------------------------------------------------------
//  Characters are built "console style": ONE continuous skinned body mesh bound
//  to the same pivot Groups the game already animates (hip/torso/arms/elbows/
//  legs/knees/head), clothing as thin skinned shells over that body, a painted
//  face texture (eyes/brows/lips live in the texture, not in geometry), baked
//  ambient-occlusion in vertex colours, and shared textures/geometry caches.
//  Result: ~4 draw calls and ~3-5k tris per person instead of ~56 meshes.
// ============================================================================

const clampN = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smoothN = (a, b, x) => { const t = clampN((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mixN = (a, b, t) => a + (b - a) * t;
const gaussN = (d, s) => Math.exp(-(d * d) / (2 * s * s));

// Smooth cubic-Hermite profile through rows of [key, v0, v1, ...] (keys ascending).
function makeProfile(rows) {
  const n = rows.length;
  const k = rows[0].length - 1;
  const tan = rows.map((r, i) => {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    const dk = (rows[i1][0] - rows[i0][0]) || 1;
    const o = [];
    for (let c = 1; c <= k; c++) o.push((rows[i1][c] - rows[i0][c]) / dk);
    return o;
  });
  return (y, out = []) => {
    if (y <= rows[0][0]) { for (let c = 1; c <= k; c++) out[c - 1] = rows[0][c]; return out; }
    if (y >= rows[n - 1][0]) { for (let c = 1; c <= k; c++) out[c - 1] = rows[n - 1][c]; return out; }
    let i = 0;
    while (i < n - 2 && y > rows[i + 1][0]) i++;
    const y0 = rows[i][0];
    const h = rows[i + 1][0] - y0;
    const t = (y - y0) / h;
    const t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    for (let c = 1; c <= k; c++) {
      out[c - 1] = h00 * rows[i][c] + h10 * h * tan[i][c - 1] + h01 * rows[i + 1][c] + h11 * h * tan[i + 1][c - 1];
    }
    return out;
  };
}

// Accumulates vertices/triangles for one skinned (or rigid) geometry.
class MeshAcc {
  constructor(skinned = true) {
    this.skinned = skinned;
    this.p = []; this.uv = []; this.c = []; this.si = []; this.sw = []; this.ix = []; this.seams = [];
    this.count = 0;
  }
  vert(x, y, z, u, v, r, g, b, w) {
    this.p.push(x, y, z);
    this.uv.push(u, v);
    this.c.push(r, g, b);
    if (this.skinned) {
      let a = w && w.length ? w : [[0, 1]];
      if (a.length > 4) a = a.slice().sort((q, e) => e[1] - q[1]).slice(0, 4);
      let sum = 0;
      for (const q of a) sum += q[1];
      if (!(sum > 0)) { a = [[0, 1]]; sum = 1; }
      for (let i = 0; i < 4; i++) {
        const q = a[i];
        this.si.push(q ? q[0] : 0);
        this.sw.push(q ? q[1] / sum : 0);
      }
    }
    return this.count++;
  }
  tri(a, b, c) { this.ix.push(a, b, c); }
  quad(a, b, c, d) { this.ix.push(a, b, c, b, d, c); }

  // apply fn(x,y,z,i) -> [x,y,z] to vertices in [start,end)
  mapVerts(start, end, fn) {
    for (let i = start; i < end; i++) {
      const o = fn(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2], i);
      if (o) { this.p[i * 3] = o[0]; this.p[i * 3 + 1] = o[1]; this.p[i * 3 + 2] = o[2]; }
    }
  }
  // multiply vertex colours in [start,end) by fn(x,y,z,i) -> scalar | [r,g,b]
  shade(start, end, fn) {
    for (let i = start; i < end; i++) {
      const m = fn(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2], i);
      if (typeof m === 'number') { this.c[i * 3] *= m; this.c[i * 3 + 1] *= m; this.c[i * 3 + 2] *= m; }
      else if (m) { this.c[i * 3] *= m[0]; this.c[i * 3 + 1] *= m[1]; this.c[i * 3 + 2] *= m[2]; }
    }
  }

  build() {
    const n = this.count;
    const pos = new Float32Array(this.p);
    const nor = new Float32Array(n * 3);
    const ix = this.ix;
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      nor[a] += nx; nor[a + 1] += ny; nor[a + 2] += nz;
      nor[b] += nx; nor[b + 1] += ny; nor[b + 2] += nz;
      nor[c] += nx; nor[c + 1] += ny; nor[c + 2] += nz;
    }
    for (const [a, b] of this.seams) {
      const ia = a * 3, ib = b * 3;
      const sx = nor[ia] + nor[ib], sy = nor[ia + 1] + nor[ib + 1], sz = nor[ia + 2] + nor[ib + 2];
      nor[ia] = nor[ib] = sx; nor[ia + 1] = nor[ib + 1] = sy; nor[ia + 2] = nor[ib + 2] = sz;
    }
    for (let i = 0; i < n; i++) {
      const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1;
      nor[i * 3] /= l; nor[i * 3 + 1] /= l; nor[i * 3 + 2] /= l;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    if (this.skinned) {
      g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(this.si), 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(this.sw), 4));
    }
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(ix) : new Uint16Array(ix), 1));
    if (this.ink) g.userData.ink = this.ink;
    g.computeBoundingSphere();
    return g;
  }
}

const _UV0 = [0.03, 0.03];

// General swept tube. nodes: [{p:[x,y,z], rx, rz, col?, w?, u?}] ; returns {start, end}
function tube(acc, nodes, o = {}) {
  const seg = o.seg || 10;
  const sq = o.sq || 2;
  const arc = o.arc;
  const a0 = arc ? arc[0] : 0;
  const a1 = arc ? arc[1] : Math.PI * 2;
  const ex = 2 / sq;
  const ref = o.ref || [1, 0, 0];
  const n = nodes.length;
  const cs = [], sn = [];
  for (let j = 0; j <= seg; j++) {
    const th = a0 + (a1 - a0) * (j / seg);
    const c = Math.cos(th), s = Math.sin(th);
    cs.push(Math.sign(c) * Math.pow(Math.abs(c), ex));
    sn.push(Math.sign(s) * Math.pow(Math.abs(s), ex));
  }
  const start = acc.count;
  const rowStart = [];
  let plen = 0;
  for (let i = 0; i < n; i++) {
    const nd = nodes[i];
    const pa = nodes[Math.max(0, i - 1)].p, pb = nodes[Math.min(n - 1, i + 1)].p;
    let tx = pb[0] - pa[0], ty = pb[1] - pa[1], tz = pb[2] - pa[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    if (i > 0) { const q = nodes[i - 1].p; plen += Math.hypot(nd.p[0] - q[0], nd.p[1] - q[1], nd.p[2] - q[2]); }
    let ux, uy, uz;
    if (nd.u) { [ux, uy, uz] = nd.u; }
    else {
      const rr = nd.ref || ref;
      const d = rr[0] * tx + rr[1] * ty + rr[2] * tz;
      ux = rr[0] - d * tx; uy = rr[1] - d * ty; uz = rr[2] - d * tz;
      let ul = Math.hypot(ux, uy, uz);
      if (ul < 1e-4) {
        const r2 = Math.abs(tz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        const d2 = r2[0] * tx + r2[1] * ty + r2[2] * tz;
        ux = r2[0] - d2 * tx; uy = r2[1] - d2 * ty; uz = r2[2] - d2 * tz;
        ul = Math.hypot(ux, uy, uz) || 1;
      }
      ux /= ul; uy /= ul; uz /= ul;
    }
    const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
    rowStart.push(acc.count);
    const circ = (nd.rx + nd.rz) * Math.PI;
    for (let j = 0; j <= seg; j++) {
      const lx = nd.rx * cs[j], lz = nd.rz * sn[j];
      const x = nd.p[0] + ux * lx + vx * lz;
      const y = nd.p[1] + uy * lx + vy * lz;
      const z = nd.p[2] + uz * lx + vz * lz;
      let col = nd.col || o.col || [1, 1, 1];
      let w = nd.w;
      if (!w && o.wfn) w = o.wfn(x, y, z, nd);
      let uu, vv;
      if (o.uvScale) { uu = (j / seg) * circ * o.uvScale; vv = plen * o.uvScale; }
      else if (o.uvFn) { const r = o.uvFn(x, y, z, j, i); uu = r[0]; vv = r[1]; }
      else { uu = (o.uv || _UV0)[0]; vv = (o.uv || _UV0)[1]; }
      acc.vert(x, y, z, uu, vv, col[0], col[1], col[2], w);
    }
    if (!arc) acc.seams.push([rowStart[i], rowStart[i] + seg]);
  }
  const flip = !!o.flip;
  for (let i = 0; i < n - 1; i++) {
    const r0 = rowStart[i], r1 = rowStart[i + 1];
    for (let j = 0; j < seg; j++) {
      const a = r0 + j, b = r0 + j + 1, c = r1 + j, d = r1 + j + 1;
      if (flip) { acc.tri(a, c, b); acc.tri(b, c, d); } else { acc.tri(a, b, c); acc.tri(b, d, c); }
    }
  }
  const capAt = (nd, ringStart, center, atStart) => {
    const w = nd.w || (o.wfn ? o.wfn(center[0], center[1], center[2], nd) : undefined);
    const col = nd.col || o.col || [1, 1, 1];
    const ci = acc.vert(center[0], center[1], center[2], (o.uv || _UV0)[0], (o.uv || _UV0)[1], col[0], col[1], col[2], w);
    for (let j = 0; j < seg; j++) {
      const a = ringStart + j, b = ringStart + j + 1;
      const front = atStart !== flip;
      if (front) acc.tri(ci, b, a); else acc.tri(ci, a, b);
    }
  };
  if (!arc) {
    if (o.capStart) capAt(nodes[0], rowStart[0], o.capStart === true ? nodes[0].p : o.capStart, true);
    if (o.capEnd) capAt(nodes[n - 1], rowStart[n - 1], o.capEnd === true ? nodes[n - 1].p : o.capEnd, false);
  }
  return { start, end: acc.count };
}

// Ellipsoid (optionally rotated via axis/ref). Poles are capped.
function ellipsoid(acc, c, r, o = {}) {
  const m = o.rings || 6;
  const ax = o.axis || [0, 1, 0];
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  const a = [ax[0] / al, ax[1] / al, ax[2] / al];
  const nodes = [];
  for (let i = 1; i < m; i++) {
    const ph = -Math.PI / 2 + (Math.PI * i) / m;
    const s = Math.sin(ph) * r[1], k = Math.cos(ph);
    nodes.push({ p: [c[0] + a[0] * s, c[1] + a[1] * s, c[2] + a[2] * s], rx: r[0] * k, rz: r[2] * k, col: o.col, w: o.w });
  }
  return tube(acc, nodes, {
    seg: o.seg || 8, ref: o.ref || [1, 0, 0], wfn: o.wfn, uv: o.uv, uvFn: o.uvFn, uvScale: o.uvScale, col: o.col,
    capStart: [c[0] - a[0] * r[1], c[1] - a[1] * r[1], c[2] - a[2] * r[1]],
    capEnd: [c[0] + a[0] * r[1], c[1] + a[1] * r[1], c[2] + a[2] * r[1]]
  });
}

// Flat-shaded box with optional euler rotation.
function boxGeo(acc, c, s, o = {}) {
  const hx = s[0] / 2, hy = s[1] / 2, hz = s[2] / 2;
  const rot = o.rot || [0, 0, 0];
  const e = new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ');
  const m = new THREE.Matrix4().makeRotationFromEuler(e);
  const faces = [
    [[1, 0, 0], [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, hz], [hx, hy, -hz]]],
    [[-1, 0, 0], [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, -hz], [-hx, hy, hz]]],
    [[0, 1, 0], [[-hx, hy, hz], [hx, hy, hz], [-hx, hy, -hz], [hx, hy, -hz]]],
    [[0, -1, 0], [[-hx, -hy, -hz], [hx, -hy, -hz], [-hx, -hy, hz], [hx, -hy, hz]]],
    [[0, 0, 1], [[-hx, -hy, hz], [hx, -hy, hz], [-hx, hy, hz], [hx, hy, hz]]],
    [[0, 0, -1], [[hx, -hy, -hz], [-hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz]]]
  ];
  const col = o.col || [1, 1, 1];
  const start = acc.count;
  const v = new THREE.Vector3();
  for (const f of faces) {
    const ids = [];
    for (const q of f[1]) {
      v.set(q[0], q[1], q[2]).applyMatrix4(m);
      const x = c[0] + v.x, y = c[1] + v.y, z = c[2] + v.z;
      const w = o.w || (o.wfn ? o.wfn(x, y, z) : undefined);
      ids.push(acc.vert(x, y, z, (o.uv || _UV0)[0], (o.uv || _UV0)[1], col[0], col[1], col[2], w));
    }
    acc.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  return { start, end: acc.count };
}

// Parametric patch: fn(r,c) -> [x,y,z]; rows x cols cells.
function patch(acc, rows, cols, fn, o = {}) {
  const ids = [];
  const col = o.col || [1, 1, 1];
  const start = acc.count;
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const q = fn(r / rows, c / cols);
      const w = o.w || (o.wfn ? o.wfn(q[0], q[1], q[2]) : undefined);
      const cc = o.colFn ? o.colFn(q[0], q[1], q[2], r / rows, c / cols) : col;
      ids.push(acc.vert(q[0], q[1], q[2], (o.uv || _UV0)[0], (o.uv || _UV0)[1], cc[0], cc[1], cc[2], w));
    }
  }
  const W = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = ids[r * W + c], b = ids[r * W + c + 1], d = ids[(r + 1) * W + c], e = ids[(r + 1) * W + c + 1];
      if (o.flip) { acc.tri(a, d, b); acc.tri(b, d, e); } else { acc.tri(a, b, d); acc.tri(b, e, d); }
    }
  }
  return { start, end: acc.count };
}

// colour helper: hex -> linear [r,g,b]
function rgbOf(hex) { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; }
function mulRgb(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
function mixRgb(a, b, t) { return [mixN(a[0], b[0], t), mixN(a[1], b[1], t), mixN(a[2], b[2], t)]; }


// ---------------------------------------------------------------------------
//  Skeleton layout (all in the existing rig's hip space; rest pose = zero rotation)
// ---------------------------------------------------------------------------
const BONE = { HIP: 0, TORSO: 1, HEAD: 2, ARM_L: 3, ELBOW_L: 4, HAND_L: 5, ARM_R: 6, ELBOW_R: 7, HAND_R: 8, LEG_L: 9, KNEE_L: 10, LEG_R: 11, KNEE_R: 12 };
const HIP_WORLD_Y = 0.88;   // tpHip.position.y (unchanged from the old rig)
const HEAD_Y = 0.57;        // head pivot above hip
const SHOULDER_Y = 0.44;
const UPPER_ARM = 0.28, FOREARM = 0.26;
const HIP_JOINT_Y = -0.04, THIGH = 0.38, SHIN = 0.36;
const WRIST_D = UPPER_ARM + FOREARM;

const armBones = (side) => (side < 0 ? [BONE.ARM_L, BONE.ELBOW_L, BONE.HAND_L] : [BONE.ARM_R, BONE.ELBOW_R, BONE.HAND_R]);
const legBones = (side) => (side < 0 ? [BONE.LEG_L, BONE.KNEE_L] : [BONE.LEG_R, BONE.KNEE_R]);
const armSlant = (d) => 0.02 * Math.pow(clampN(d / WRIST_D, 0, 1.2), 1.2);   // gentle carry angle

function W2(a, b, t) { return t <= 0 ? [[a, 1]] : t >= 1 ? [[b, 1]] : [[a, 1 - t], [b, t]]; }

function torsoWeights(x, y) {
  if (y < -0.005) {
    // pelvis: lower part follows the thighs a little so hip flexion doesn't crease badly
    const l = smoothN(0.0, -0.10, y) * smoothN(0.03, 0.15, Math.abs(x)) * 0.5;
    if (l > 0.01) { const lb = legBones(x < 0 ? -1 : 1)[0]; return [[BONE.HIP, 1 - l], [lb, l]]; }
    return [[BONE.HIP, 1]];
  }
  if (y < 0.26) return W2(BONE.HIP, BONE.TORSO, smoothN(0.0, 0.26, y));
  if (y < 0.52) return [[BONE.TORSO, 1]];
  return W2(BONE.TORSO, BONE.HEAD, smoothN(0.52, 0.60, y));
}
function armWeights(side, d) {
  const [A, E, H] = armBones(side);
  if (d < UPPER_ARM - 0.045) return W2(BONE.TORSO, A, smoothN(-0.05, 0.05, d));
  if (d < UPPER_ARM + 0.045) return W2(A, E, smoothN(UPPER_ARM - 0.045, UPPER_ARM + 0.045, d));
  if (d < WRIST_D - 0.035) return [[E, 1]];
  return W2(E, H, smoothN(WRIST_D - 0.035, WRIST_D + 0.02, d));
}
function legWeights(side, d) {
  const [L, K] = legBones(side);
  if (d < THIGH - 0.06) return W2(BONE.HIP, L, smoothN(-0.03, 0.10, d));
  return W2(L, K, smoothN(THIGH - 0.06, THIGH + 0.06, d));
}
function skirtWeights(x, y, follow = 0.65) {
  const l = smoothN(0.02, -0.34, y) * follow;
  const sr = smoothN(-0.06, 0.06, x);
  return [[BONE.HIP, 1 - l], [BONE.LEG_L, l * (1 - sr)], [BONE.LEG_R, l * sr]];
}

// ---------------------------------------------------------------------------
//  Body shape resolution (gender / age / build  ->  proportions)
// ---------------------------------------------------------------------------
const FEMALE_HAIR = ['bob', 'long', 'ponytail', 'bun', 'pigtails'];
function resolveGender(cfg) {
  const g = String(cfg.gender || '').toLowerCase();
  if (g === 'female' || g === 'f' || g === 'woman') return 'f';
  if (g === 'male' || g === 'm' || g === 'man') return 'm';
  const hs = String(cfg.hairstyle || '').toLowerCase();
  if (FEMALE_HAIR.includes(hs) || String(cfg.bottomStyle || '').toLowerCase() === 'skirt') return 'f';
  return 'm';
}

function resolveBodyShape(cfg, age) {
  const gender = resolveGender(cfg);
  const f = gender === 'f';
  const bs = String(cfg.build || 'average').toLowerCase();
  let chest = 1, waist = 1, hip = 1, depth = 1, limb = 1, belly = 0, muscle = 0.1, shoulder = 1;
  if (bs === 'slim' || bs === 'thin') { chest = 0.90; waist = 0.88; hip = 0.92; depth = 0.90; limb = 0.86; shoulder = 0.95; muscle = 0; }
  else if (bs === 'athletic' || bs === 'muscular') { chest = 1.10; waist = 1.0; hip = 1.0; depth = 1.05; limb = 1.10; shoulder = 1.08; muscle = 1; }
  else if (bs === 'heavy' || bs === 'stocky') { chest = 1.22; waist = 1.30; hip = 1.20; depth = 1.25; limb = 1.16; shoulder = 1.08; belly = 0.045; muscle = 0.1; }
  if (f) { chest *= 0.88; waist *= 0.88; hip *= 1.04; depth *= 0.95; limb *= 0.88; shoulder *= 0.89; muscle *= 0.4; belly *= 0.7; }
  let headScale = 1, handScale = f ? 0.92 : 1;
  if (age === 'child') { chest *= 0.92; waist *= 1.08; hip *= 0.96; limb *= 0.97; belly = Math.max(belly, 0.016); headScale = 1.2; handScale *= 0.95; muscle = 0; }
  else if (age === 'teen') { chest *= 0.96; headScale = 1.05; muscle *= 0.5; }
  else if (age === 'senior') { belly += f ? 0.012 : 0.022; shoulder *= 0.97; limb *= 0.93; muscle = 0; }
  const shape = age === 'child' ? 'c' : f ? 'f' : 'm';
  const tex = age === 'child' ? 'c' : age === 'senior' ? (f ? 'sf' : 'sm') : (f ? 'f' : 'm');
  return {
    gender, age, shape, tex, headScale, handScale, belly, muscle,
    chest, waist, hip, depth, limb,
    shoulderX: (f ? 0.168 : 0.190) * shoulder,
    hipX: 0.094 * Math.max(0.92, hip),
    neckW: f ? 0.86 : age === 'child' ? 0.82 : 1,
    pecAmp: f ? 0.028 : 0.011 * (0.5 + muscle * 0.7),
    gluteAmp: f ? 0.026 : 0.018,
    key: [gender, age, bs].join('|')
  };
}

// ---------------------------------------------------------------------------
//  Anatomical profiles
// ---------------------------------------------------------------------------
//  torso rows: [y, halfWidth, frontDepth, backDepth]
const TORSO_M = [
  [-0.112, 0.100, 0.060, 0.078], [-0.070, 0.158, 0.091, 0.104], [-0.020, 0.184, 0.104, 0.116], [0.050, 0.174, 0.102, 0.106],
  [0.120, 0.156, 0.097, 0.099], [0.200, 0.148, 0.093, 0.097], [0.280, 0.159, 0.104, 0.100], [0.360, 0.174, 0.119, 0.101],
  [0.420, 0.179, 0.115, 0.100], [0.460, 0.183, 0.099, 0.093], [0.488, 0.152, 0.080, 0.084], [0.514, 0.104, 0.066, 0.072],
  [0.538, 0.063, 0.057, 0.063], [0.578, 0.053, 0.051, 0.057], [0.640, 0.053, 0.053, 0.057]
];
const TORSO_F = [
  [-0.112, 0.100, 0.064, 0.086], [-0.070, 0.162, 0.094, 0.115], [-0.020, 0.190, 0.104, 0.124], [0.050, 0.174, 0.099, 0.113],
  [0.120, 0.144, 0.087, 0.093], [0.200, 0.129, 0.079, 0.087], [0.280, 0.140, 0.088, 0.089], [0.360, 0.151, 0.105, 0.088],
  [0.420, 0.153, 0.098, 0.089], [0.460, 0.160, 0.087, 0.084], [0.488, 0.132, 0.070, 0.074], [0.514, 0.090, 0.059, 0.064],
  [0.538, 0.053, 0.050, 0.055], [0.578, 0.045, 0.045, 0.050], [0.640, 0.045, 0.047, 0.050]
];
const ARM_ROWS = [[-0.046, 0.020], [-0.036, 0.035], [-0.022, 0.046], [-0.006, 0.051], [0.02, 0.0535], [0.06, 0.0515], [0.14, 0.049], [0.23, 0.0425], [0.28, 0.0385], [0.33, 0.0415], [0.39, 0.0385], [0.48, 0.0285], [0.54, 0.024], [0.60, 0.023]];
const LEG_ROWS = [[-0.115, 0.040], [-0.09, 0.062], [-0.05, 0.078], [-0.01, 0.085], [0.02, 0.0865], [0.12, 0.081], [0.24, 0.071], [0.34, 0.0585], [0.38, 0.051], [0.44, 0.0565], [0.52, 0.061], [0.64, 0.043], [0.72, 0.034], [0.74, 0.0325], [0.82, 0.0325]];

function makeBodyProfiles(S) {
  const rowsT = (S.gender === 'f' ? TORSO_F : TORSO_M).map(([y, rx, zf, zb]) => {
    const t1 = smoothN(0.05, 0.2, y), t2 = smoothN(0.2, 0.36, y), tn = smoothN(0.5, 0.54, y);
    let fw = mixN(S.hip, S.waist, t1); fw = mixN(fw, S.chest, t2); fw = mixN(fw, S.neckW, tn);
    let fd = mixN(mixN(S.hip, S.waist, t1) * 0.5 + S.depth * 0.5, S.depth, t2);
    fd = mixN(fd, S.neckW, tn);
    return [y, rx * fw, zf * fd, zb * fd];
  });
  const k = S.limb;
  const mus = (d, a, b, amt) => 1 + amt * S.muscle * smoothN(a - 0.05, a + 0.05, d) * (1 - smoothN(b - 0.05, b + 0.05, d));
  const rowsA = ARM_ROWS.map(([d, r]) => [d, r * k * mus(d, 0.04, 0.2, 0.14) * mus(d, 0.3, 0.42, 0.08)]);
  const lk = S.gender === 'f' ? 1.04 : 1;
  const rowsL = LEG_ROWS.map(([d, r]) => [d, r * k * lk * (d > 0.3 && d < 0.68 ? (S.gender === 'f' ? 0.96 : 1) : 1) * (1 + 0.06 * S.muscle * (d > 0.4 && d < 0.62 ? 1 : 0))]);
  return { torso: makeProfile(rowsT), arm: makeProfile(rowsA), leg: makeProfile(rowsL) };
}

// ---------------------------------------------------------------------------
//  Baked ambient occlusion (hip-space landmarks) + gentle skin tinting
// ---------------------------------------------------------------------------
const AO_SPOTS = [
  [0.158, 0.405, 0.0, 0.070, 0.50],     // armpit
  [0.0, -0.088, 0.0, 0.080, 0.50],      // crotch
  [0.115, -0.045, -0.03, 0.050, 0.22],  // groin crease
  [0.0, 0.535, -0.055, 0.050, 0.45],    // under chin
  [0.0, 0.500, -0.050, 0.035, 0.22],    // collar notch
  [0.0, 0.545, 0.060, 0.050, 0.30],     // nape
  [0.20, 0.17, -0.04, 0.040, 0.22],     // inner elbow
  [0.115, -0.425, 0.060, 0.050, 0.30],  // back of knee
  [0.0, 0.205, -0.10, 0.020, 0.25],     // navel
  [0.088, 0.470, 0.0, 0.040, 0.18]      // neck/shoulder valley
];
function bodyAO(x, y, z) {
  const ax = Math.abs(x);
  let m = 1;
  for (const s of AO_SPOTS) {
    const dx = ax - s[0], dy = y - s[1], dz = z - s[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    const r2 = s[3] * s[3];
    if (d2 < r2 * 6) m *= 1 - s[4] * Math.exp(-d2 / (2 * r2));
  }
  return m;
}

// ---------------------------------------------------------------------------
//  Head: sculpted from a lathe-style grid with analytic facial features
// ---------------------------------------------------------------------------
//  rows: [y, halfWidth, frontDepth, backDepth]  (head-local, chin at -0.02, crown at ~0.215)
const HEAD_ROWS = {
  m: [
    [-0.026, 0.020, 0.030, 0.026], [-0.018, 0.040, 0.058, 0.040], [-0.008, 0.056, 0.074, 0.056], [0.004, 0.066, 0.081, 0.074],
    [0.016, 0.073, 0.084, 0.088], [0.030, 0.077, 0.085, 0.097], [0.046, 0.079, 0.086, 0.101], [0.064, 0.0805, 0.088, 0.104],
    [0.082, 0.081, 0.090, 0.105], [0.100, 0.081, 0.091, 0.106], [0.118, 0.081, 0.093, 0.106], [0.136, 0.080, 0.092, 0.106],
    [0.154, 0.077, 0.086, 0.104], [0.172, 0.071, 0.077, 0.098], [0.190, 0.060, 0.062, 0.084], [0.204, 0.044, 0.046, 0.062],
    [0.213, 0.024, 0.026, 0.036], [0.2175, 0.004, 0.005, 0.006]
  ],
  f: [
    [-0.026, 0.018, 0.028, 0.024], [-0.018, 0.034, 0.054, 0.038], [-0.008, 0.048, 0.070, 0.052], [0.004, 0.058, 0.077, 0.070],
    [0.016, 0.066, 0.081, 0.084], [0.030, 0.072, 0.083, 0.093], [0.046, 0.075, 0.085, 0.097], [0.064, 0.0775, 0.087, 0.100],
    [0.082, 0.078, 0.089, 0.102], [0.100, 0.078, 0.090, 0.103], [0.118, 0.078, 0.092, 0.103], [0.136, 0.077, 0.091, 0.103],
    [0.154, 0.074, 0.085, 0.101], [0.172, 0.068, 0.076, 0.095], [0.190, 0.058, 0.061, 0.082], [0.204, 0.043, 0.045, 0.060],
    [0.213, 0.023, 0.025, 0.034], [0.2175, 0.004, 0.005, 0.006]
  ],
  c: [
    [-0.026, 0.018, 0.028, 0.026], [-0.018, 0.036, 0.054, 0.040], [-0.008, 0.050, 0.068, 0.056], [0.004, 0.060, 0.076, 0.074],
    [0.016, 0.068, 0.081, 0.090], [0.030, 0.074, 0.085, 0.100], [0.046, 0.078, 0.088, 0.105], [0.064, 0.081, 0.090, 0.108],
    [0.082, 0.083, 0.092, 0.110], [0.100, 0.084, 0.094, 0.111], [0.118, 0.084, 0.096, 0.111], [0.136, 0.083, 0.095, 0.110],
    [0.154, 0.080, 0.090, 0.108], [0.172, 0.073, 0.080, 0.101], [0.190, 0.061, 0.064, 0.086], [0.204, 0.045, 0.047, 0.063],
    [0.213, 0.024, 0.026, 0.036], [0.2175, 0.004, 0.005, 0.006]
  ]
};
const _headProfCache = {};
function headProfile(shape) {
  return _headProfCache[shape] || (_headProfCache[shape] = makeProfile(HEAD_ROWS[shape]));
}
// feature layout in head-local metres (shared by geometry sculpt + painted face)
const FACE = {
  m: { eyeY: 0.098, eyeX: 0.0345, eyeW: 0.0345, browY: 0.1255, noseY: 0.056, mouthY: 0.0285, mouthW: 0.026, a: { nose: 1, brow: 1, lip: 1, chin: 1, cheek: 1 } },
  f: { eyeY: 0.098, eyeX: 0.033, eyeW: 0.0350, browY: 0.1245, noseY: 0.056, mouthY: 0.0285, mouthW: 0.0235, a: { nose: 0.85, brow: 0.4, lip: 1.3, chin: 0.7, cheek: 1.15 } },
  c: { eyeY: 0.087, eyeX: 0.0355, eyeW: 0.0375, browY: 0.112, noseY: 0.047, mouthY: 0.0215, mouthW: 0.0215, a: { nose: 0.6, brow: 0.2, lip: 0.9, chin: 0.6, cheek: 0.8 } }
};
const FACE_U = 0.22, FACE_V = 0.26, FACE_YC = 0.085;

// radial displacement of the front of the face at head-local (x,y)
function faceDisp(x, y, z, shape) {
  const F = FACE[shape], A = F.a;
  const front = smoothN(0.01, -0.045, z);
  if (front <= 0) return 0;
  const ax = Math.abs(x);
  let d = 0;
  // nose: ridge, tip, alae, base
  const nY = F.noseY;
  d += A.nose * (
    0.016 * gaussN(x, .008) * gaussN(y - nY - .024, .023) +
    0.019 * gaussN(x, .009) * gaussN(y - nY - .003, .009) +
    0.010 * gaussN(ax - .015, .005) * gaussN(y - nY + .003, .006) +
    0.005 * gaussN(x, .0035) * gaussN(y - nY + .008, .005));
  // brow ridge, eye sockets, forehead, temples
  d += A.brow * 0.008 * gaussN(ax - 0.032, 0.029) * gaussN(y - (F.browY - 0.004), 0.008);
  d -= 0.007 * gaussN(ax - F.eyeX, 0.017) * gaussN(y - F.eyeY, 0.011);
  d += 0.004 * gaussN(x, 0.04) * gaussN(y - (F.browY + 0.024), 0.025);
  d -= 0.003 * gaussN(ax - 0.074, 0.015) * gaussN(y - F.browY, 0.02);
  // cheeks & philtrum
  d += A.cheek * 0.0062 * gaussN(ax - 0.048, 0.021) * gaussN(y - (F.eyeY - 0.025), 0.017);
  d -= 0.0034 * gaussN(ax - 0.046, 0.019) * gaussN(y - (F.mouthY + 0.010), 0.015) * (A.cheek > 1 ? 0.35 : 1);
  d -= 0.0022 * gaussN(x, 0.0055) * gaussN(y - (F.mouthY + 0.016), 0.007);
  // lips, mouth corners, chin & jaw plane
  const mY = F.mouthY;
  d += A.lip * 0.0080 * gaussN(x, 0.020) * gaussN(y - (mY + 0.0065), 0.0052);
  d += A.lip * 0.0102 * gaussN(x, 0.0195) * gaussN(y - (mY - 0.0068), 0.0060);
  d -= 0.0055 * gaussN(ax - F.mouthW - 0.002, 0.007) * gaussN(y - mY, 0.0068);
  d += A.chin * 0.0115 * gaussN(x, 0.020) * gaussN(y + 0.004, 0.015);
  d -= 0.0042 * gaussN(x, 0.015) * gaussN(y - (mY - 0.0175), 0.0058);
  d += 0.0046 * gaussN(ax - 0.066, 0.012) * gaussN(y - 0.013, 0.014);   // jaw angle
  return d * front;
}

function buildHead(acc, S, lod, yOffset) {
  const shape = S.shape;
  const prof = headProfile(shape);
  const rows = HEAD_ROWS[shape];
  let ys = rows.map((r) => r[0]);
  if (lod !== 'low') {
    // Concentrate loops around the mouth, nose and eyelids.
    const spacing = lod === 'high' ? .0026 : .0058;
    ys = ys.flatMap((y,i) => {
      if (!i) return [y];
      const prev = rows[i-1][0];
      const n = Math.ceil((y-prev) / (y <= .136 && y > 0 ? spacing : spacing*4));
      return Array.from({length:n}, (_,j) => mixN(prev,y,(j+1)/n));
    });
  }
  else if (lod === 'low') ys = ys.filter((_, i) => i % 2 === 0 || i === ys.length - 1);
  const N = lod === 'high' ? 76 : lod === 'low' ? 16 : 40;
  const e = 2 / 2.3;
  const hs = S.headScale;
  const sec = [];
  const rings = [];
  const start = acc.count;
  for (const y of ys) {
    const [rx, zf, zb] = prof(y, sec);
    const ring = [];
    for (let k = 0; k <= N; k++) {
      let ph = -Math.PI + (2 * Math.PI * k) / N;
      if (lod === 'low') ph -= .28 * Math.sin(ph);
      else {
        const t = Math.abs(ph)/Math.PI;
        ph = Math.sign(ph) * (t < .64 ? .92*t/.64 : .92+(Math.PI-.92)*(t-.64)/.36);
      }
      const s = Math.sin(ph), c = Math.cos(ph);
      let x = rx * Math.sign(s) * Math.pow(Math.abs(s), e);
      let z = c > 0 ? -zf * Math.pow(c, e) : zb * Math.pow(-c, e);
      // outward horizontal normal estimate for feature displacement
      const nxh = x / (rx * rx), nzh = z < 0 ? z / (zf * zf) : z / (zb * zb);
      const nl = Math.hypot(nxh, nzh) || 1;
      const dsp = faceDisp(x, y, z, shape);
      x += (nxh / nl) * dsp; z += (nzh / nl) * dsp;
      ring.push([x, y, z]);
    }
    rings.push(ring);
  }
  const ids = [];
  const W = [[BONE.HEAD, 1]];
  for (let r = 0; r < rings.length; r++) {
    const row = [];
    for (let k = 0; k <= N; k++) {
      const [x, y, z] = rings[r][k];
      let u = clampN(0.5 + x / FACE_U, 0.03, 0.97);
      const v = clampN(0.5 + (y - FACE_YC) / FACE_V, 0.03, 0.97);
      // The face is a planar (x,y) projection. Without this, the back of the skull sampled
      // the same eyes/nose/mouth as the front => a second face on the back of the head.
      // Past the head centre-line, slide u into the feature-free edge strip of the atlas.
      const back = smoothN(-0.008, 0.032, z);
      if (back > 0) u += (0.05 - u) * back;
      const wx = x * hs, wy = y * hs + HEAD_Y + (yOffset || 0), wz = z * hs;
      row.push(acc.vert(wx, wy, wz, u, v, 1, 1, 1, W));
    }
    ids.push(row);
    acc.seams.push([row[0], row[N]]);
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < N; k++) {
      const a = ids[r][k], b = ids[r][k + 1], c = ids[r + 1][k], d = ids[r + 1][k + 1];
      acc.tri(a, c, b); acc.tri(b, c, d);
    }
  }
  // caps
  const last = ids.length - 1;
  const cb = acc.vert(0, -0.034 * hs + HEAD_Y + (yOffset || 0), 0.02 * hs, 0.5, 0.05, 1, 1, 1, W);
  const ct = acc.vert(0, 0.2185 * hs + HEAD_Y + (yOffset || 0), 0.0, 0.5, 0.97, 1, 1, 1, W);
  for (let k = 0; k < N; k++) { acc.tri(cb, ids[0][k], ids[0][k + 1]); acc.tri(ct, ids[last][k + 1], ids[last][k]); }
  // vertex AO: under-chin & jaw underside darker, slight warmth toward the cheeks/nose
  acc.shade(start, acc.count, (x, yw, z) => {
    const y = (yw - HEAD_Y - (yOffset || 0)) / hs;
    let m = 1;
    if (y < 0.012) m *= 0.78 + 0.22 * smoothN(-0.03, 0.012, y);
    m *= 1 - 0.10 * gaussN(Math.abs(x / hs) - FACE[shape].eyeX, 0.02) * gaussN(y - FACE[shape].eyeY, 0.012);   // eye socket
    m *= 1 - 0.05 * gaussN(x / hs, 0.012) * gaussN(y - (FACE[shape].noseY - 0.012), 0.008) * smoothN(0.0, -0.05, z / hs);   // under nose
    return m;
  });
  // ears (tucked naturally against skull with recessed concha AO)
  const ear = prof(0.088, sec);
  for (const side of [-1, 1]) {
    const ex = side * ear[0] * hs, ey = (0.089 * hs) + HEAD_Y + (yOffset || 0), ez = 0.016 * hs;
    const e0 = acc.count;
    ellipsoid(acc, [ex, ey, ez], [0.009 * hs, 0.029 * hs, 0.0165 * hs], {
      rings: lod === 'low' ? 3 : 12, seg: lod === 'low' ? 5 : 18, axis: [side * 0.07, 1, 0.22], ref: [1, 0, 0], w: W,
      uv: [0.03, 0.03]
    });
    acc.shade(e0, acc.count, (x, yw, z) => {
      const front = smoothN(ez + 0.008 * hs, ez - 0.010 * hs, z);
      const mid = 1 - clampN(Math.abs(yw - ey) / (0.024 * hs), 0, 1);
      return clampN(0.95 - front * mid * 0.22, 0.72, 0.98);
    });
  }
  return { start, end: acc.count };
}

// ---------------------------------------------------------------------------
//  Hands: palm + relaxed curled fingers + thumb (skinned to the hand bone)
// ---------------------------------------------------------------------------
function buildHand(acc, S, side, lod, p) {
  const [, E, H] = armBones(side);
  const hs = S.handScale;
  const wx = side * (S.shoulderX + armSlant(WRIST_D));
  const wy = SHOULDER_Y - WRIST_D;
  const dx = -side;
  const start = acc.count;
  const wH = [[H, 1]];
  const palm = [
    { p: [wx, wy + 0.012, 0], rx: 0.0262 * hs, rz: 0.0222 * hs, w: [[E, 0.5], [H, 0.5]] },
    { p: [wx + dx * 0.001, wy - 0.026, 0], rx: 0.0340 * hs, rz: 0.0185 * hs, w: wH },
    { p: [wx + dx * 0.002, wy - 0.062, 0], rx: 0.0405 * hs, rz: 0.0150 * hs, w: wH },
    { p: [wx + dx * 0.004, wy - 0.092, 0], rx: 0.0385 * hs, rz: 0.0135 * hs, w: wH }
  ];
  const seg = lod === 'low' ? 6 : 8;
  tube(acc, palm, { seg, sq: 2.25, ref: [0, 0, 1], capEnd: true });
  if (lod === 'low') {
    tube(acc, [
      { p: [wx + dx * 0.004, wy - 0.090, 0.0], rx: 0.036 * hs, rz: 0.0125 * hs, w: wH },
      { p: [wx + dx * 0.016, wy - 0.140, 0.0], rx: 0.032 * hs, rz: 0.0105 * hs, w: wH },
      { p: [wx + dx * 0.026, wy - 0.168, 0.0], rx: 0.026 * hs, rz: 0.0085 * hs, w: wH }
    ], { seg: 6, sq: 2.6, ref: [0, 0, 1], capEnd: true });
  } else {
    const zs = [-0.0285, -0.0095, 0.0095, 0.0275];
    const lens = [[0.042, 0.026, 0.022], [0.047, 0.029, 0.023], [0.043, 0.027, 0.022], [0.034, 0.021, 0.019]];
    const rad = [0.0098, 0.0100, 0.0094, 0.0080];
    const curl = [[14, 30, 20], [18, 36, 24], [22, 42, 28], [26, 46, 30]];
    const fseg = lod === 'high' ? 7 : 5;
    for (let i = 0; i < 4; i++) {
      let px = wx + dx * 0.004, py = wy - 0.092, pz = zs[i] * hs, ang = 0;
      const nodes = [{ p: [px, py, pz], rx: rad[i] * hs, rz: rad[i] * 0.92 * hs, w: wH }];
      for (let k = 0; k < 3; k++) {
        ang += (curl[i][k] * Math.PI) / 180;
        px += dx * Math.sin(ang) * lens[i][k] * hs; py -= Math.cos(ang) * lens[i][k] * hs;
        nodes.push({ p: [px, py, pz], rx: rad[i] * (1 - 0.09 * (k + 1)) * hs, rz: rad[i] * 0.92 * (1 - 0.09 * (k + 1)) * hs, w: wH });
      }
      tube(acc, nodes, { seg: fseg, ref: [0, 0, 1], capEnd: true });
    }
    // thumb
    const dirs = [[dx * 0.30, -0.88, -0.30], [dx * 0.50, -0.80, -0.22], [dx * 0.60, -0.75, -0.10]];
    const tl = [0.030, 0.026, 0.022];
    let tx = wx + dx * 0.007, ty = wy - 0.034, tz = -0.030 * hs;
    const tn = [{ p: [tx, ty, tz], rx: 0.0118 * hs, rz: 0.0108 * hs, w: wH }];
    for (let k = 0; k < 3; k++) {
      const d = dirs[k], l = Math.hypot(d[0], d[1], d[2]);
      tx += (d[0] / l) * tl[k] * hs; ty += (d[1] / l) * tl[k] * hs; tz += (d[2] / l) * tl[k] * hs;
      tn.push({ p: [tx, ty, tz], rx: (0.0118 - 0.0012 * (k + 1)) * hs, rz: (0.0108 - 0.0012 * (k + 1)) * hs, w: wH });
    }
    tube(acc, tn, { seg: fseg, ref: [0, 0, 1], capEnd: true });
  }
  // AO: finger roots and the crease at the base of the palm; slightly ruddier knuckles/hand
  acc.shade(start, acc.count, (x, y) => {
    const f = 0.78 + 0.22 * smoothN(wy - 0.092, wy - 0.135, y);
    return y < wy - 0.02 ? [f, f * 0.985, f * 0.97] : f;
  });
  return { start, end: acc.count };
}


// ---------------------------------------------------------------------------
//  Body skin assembly (cached per shape / coverage / LOD)
// ---------------------------------------------------------------------------
const LOD_CFG = { high: { seg: 14, step: 0.030 }, medium: { seg: 9, step: 0.058 }, low: { seg: 5, step: 0.115 } };
function stepList(a, b, step) {
  const n = Math.max(1, Math.round((b - a) / step));
  const o = [];
  for (let i = 0; i <= n; i++) o.push(a + ((b - a) * i) / n);
  return o;
}

// ring distributions: dense on the rounded shoulder / hip caps, regular elsewhere
function armRingList(dFrom, step) {
  const cap = [-0.046, -0.041, -0.034, -0.026, -0.016, -0.007].filter((d) => d >= dFrom - 1e-6);
  return cap.concat(stepList(Math.max(dFrom, 0.0), 0.60, step));
}
function legRingList(dFrom, step) {
  const cap = [-0.115, -0.103, -0.088, -0.070, -0.050, -0.028].filter((d) => d >= dFrom - 1e-6);
  return cap.concat(stepList(Math.max(dFrom, -0.005), 0.82, step));
}

function sculptTorso(acc, start, end, S) {
  const pec = S.pecAmp, glute = S.gluteAmp, belly = S.belly;
  const mus = S.muscle || 0;
  acc.mapVerts(start, end, (x, y, z) => {
    const rad = Math.hypot(x, z) || 1;
    const front = smoothN(0.0, -0.05, z), back = smoothN(0.0, 0.05, z);
    let d = 0;
    for (const sx of [-1, 1]) {
      d += front * pec * gaussN(x - sx * 0.07, 0.045) * gaussN(y - 0.375, 0.048);
      d += front * (0.0038 + 0.002 * mus) * gaussN(x - sx * 0.082, 0.036) * gaussN(y - 0.456, 0.015); // clavicle
      d += back * glute * gaussN(x - sx * 0.075, 0.060) * gaussN(y - 0.0, 0.068);
      d += back * (0.0065 + 0.003 * mus) * gaussN(x - sx * 0.078, 0.048) * gaussN(y - 0.375, 0.058);  // scapula
    }
    d -= back * 0.0045 * gaussN(x, 0.022) * gaussN(y - 0.25, 0.16);                                   // spine groove
    d += front * belly * gaussN(x, 0.12) * gaussN(y - 0.15, 0.09);
    if (S.gender === 'f') d -= front * 0.0045 * gaussN(x, 0.04) * gaussN(y - 0.33, 0.03);
    return [x + (x / rad) * d, y, z + (z / rad) * d];
  });
}

function torsoNodes(P, y0, y1, step, wfn) {
  const nodes = [];
  const sec = [];
  for (const y of stepList(y0, y1, step)) {
    const [rx, zf, zb] = P.torso(y, sec);
    nodes.push({ p: [0, y, (zb - zf) / 2], rx, rz: (zf + zb) / 2 });
  }
  return nodes;
}

// cover = { torsoFrom, armFrom, legFrom, barefoot }
function buildBodySkin(S, P, cover, lod, sourceSkin = null) {
  const acc = new MeshAcc(true);
  const L = LOD_CFG[lod];

  // torso + neck (one continuous loft up into the head)
  {
    const nodes = torsoNodes(P, cover.torsoFrom, 0.64, L.step);
    const start = acc.count;
    tube(acc, nodes, {
      seg: L.seg + 2, sq: 2.3, capStart: cover.torsoFrom <= -0.11, capEnd: true,
      wfn: (x, y) => torsoWeights(x, y)
    });
    sculptTorso(acc, start, acc.count, S);
    acc.shade(start, acc.count, bodyAO);
  }
  // arms
  for (const side of [-1, 1]) {
    // The library supplies arms and hands. Keep a shoulder cap for sleeveless tops.
    if (sourceSkin && cover.armFrom >= 0) continue;
    const dFrom = cover.armFrom;
    const nodes = [];
    for (const d of armRingList(dFrom, L.step)) {
      if (sourceSkin && d > .09) break;
      const r = P.arm(d)[0];
      nodes.push({ p: [side * (S.shoulderX + armSlant(d)), SHOULDER_Y - d, 0], rx: r * 0.97, rz: r * 1.03, w: armWeights(side, d) });
    }
    const start = acc.count;
    tube(acc, nodes, { seg: L.seg, capStart: dFrom < -0.05, capEnd: true, capStartAt: 0 });
    acc.shade(start, acc.count, (x, y, z) => bodyAO(x, y, z) * (y < SHOULDER_Y - 0.36 ? 0.985 : 1));
    if (!sourceSkin) buildHand(acc, S, side, lod);
  }
  // legs
  for (const side of [-1, 1]) {
    const dFrom = cover.legFrom;
    const nodes = [];
    for (const d of legRingList(dFrom, L.step)) {
      const r = P.leg(d)[0];
      const calf = 0.09 * gaussN(d - 0.52, 0.09);
      nodes.push({ p: [side * S.hipX, HIP_JOINT_Y - d, calf * r * 0.5], rx: r * 0.98, rz: r * (1.0 + calf), w: legWeights(side, d) });
    }
    const start = acc.count;
    tube(acc, nodes, { seg: L.seg, capStart: dFrom < -0.05, capEnd: true });
    acc.shade(start, acc.count, bodyAO);
  }
  // head (+ ears)
  if (sourceSkin) sourceSkin(acc, cover);
  else buildHead(acc, S, lod, 0);
  return acc;
}

// ---------------------------------------------------------------------------
//  Skeleton: same pivots the game already animates, now real Bones
// ---------------------------------------------------------------------------
function createSkeletonRig(S) {
  const mk = (name) => { const b = new THREE.Bone(); b.name = name; return b; };
  const bones = [];
  const hip = mk('hip'); hip.position.set(0, HIP_WORLD_Y, 0);
  const torso = mk('torso'); hip.add(torso);
  const neck = new THREE.Object3D(); neck.name = 'neck'; neck.position.set(0, 0.53, 0); torso.add(neck);
  const head = mk('head'); head.position.set(0, HEAD_Y, 0); torso.add(head);
  bones[BONE.HIP] = hip; bones[BONE.TORSO] = torso; bones[BONE.HEAD] = head;
  const arms = {}, legs = {};
  for (const side of [-1, 1]) {
    const [A, E, H] = armBones(side);
    const arm = mk(side < 0 ? 'armL' : 'armR'); arm.position.set(side * S.shoulderX, SHOULDER_Y, 0); torso.add(arm);
    const elbow = mk(side < 0 ? 'elbowL' : 'elbowR'); elbow.position.set(side * (armSlant(UPPER_ARM) - armSlant(0)), -UPPER_ARM, 0); arm.add(elbow);
    const hand = mk(side < 0 ? 'handL' : 'handR'); hand.position.set(side * (armSlant(WRIST_D) - armSlant(UPPER_ARM)), -FOREARM, 0); elbow.add(hand);
    bones[A] = arm; bones[E] = elbow; bones[H] = hand;
    arms[side] = { arm, elbow, hand };
    const [Lg, K] = legBones(side);
    const leg = mk(side < 0 ? 'legL' : 'legR'); leg.position.set(side * S.hipX, HIP_JOINT_Y, 0); hip.add(leg);
    const knee = mk(side < 0 ? 'kneeL' : 'kneeR'); knee.position.set(0, -THIGH, 0); leg.add(knee);
    bones[Lg] = leg; bones[K] = knee;
    legs[side] = { leg, knee };
  }
  return { hip, torso, neck, head, arms, legs, bones };
}

// Bind one or more skinned geometries to a shared skeleton. root must contain bones[HIP].
function makeSkinnedMeshes(root, bones, list) {
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const out = [];
  for (const [geo, mat, name] of list) {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.name = name || 'body';
    m.position.set(0, HIP_WORLD_Y, 0);
    root.add(m);
    m.updateMatrixWorld(true);
    m.bind(skeleton, m.matrixWorld.clone());
    m.frustumCulled = true;
    const bs = new THREE.Sphere(new THREE.Vector3(0, 0.1, 0), 1.25);
    geo.boundingSphere = bs.clone();
    m.boundingSphere = bs.clone();
    out.push(m);
  }
  return { skeleton, meshes: out };
}


// ---------------------------------------------------------------------------
//  Painted face atlas.  Eyes / brows / lips / nostrils / wrinkles are painted
//  into a small shared texture (expression frames side by side).  Two layers
//  are painted and merged into RGBA:
//     rgb = multiply-layer (tinted by the skin colour: lips, shadows, brows)
//     rgb + a = absolute-layer (eyes, teeth, mouth interior: NOT skin tinted)
//  The skin shader does  mix(skin * rgb, rgb, a).
// ---------------------------------------------------------------------------
const FACE_FRAMES = ['neutral', 'blink', 'angry', 'scared', 'happy', 'yawn'];
const _faceAtlasCache = new Map();

function hexRgbBytes(hex) { const c = new THREE.Color(hex).convertLinearToSRGB(); return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)]; }
function rgbaStr(c, a) { return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }

function paintFaceFrame(M, A, ox, FS, tex, irisHex, frame) {
  const shape = tex === 'c' ? 'c' : (tex === 'f' || tex === 'sf') ? 'f' : 'm';
  const F = FACE[shape];
  const female = shape === 'f', child = shape === 'c', senior = tex === 'sm' || tex === 'sf';
  const iris = hexRgbBytes(irisHex);
  for (const ctx of [M, A]) {
    ctx.save();
    ctx.beginPath(); ctx.rect(ox, 0, FS, FS); ctx.clip();
    ctx.setTransform(FS / FACE_U, 0, 0, -FS / FACE_V, ox + FS * 0.5, FS * (0.5 + FACE_YC / FACE_V));
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  }
  const yawn = frame === 'yawn';
  const blink = frame === 'blink' || yawn, angry = frame === 'angry', scared = frame === 'scared', happy = frame === 'happy';

  // ---- mood parameters
  const open = blink ? 0 : angry ? 0.78 : scared ? 1.38 : happy ? 0.72 : 1;
  const topIn = angry ? 0.0032 : 0.0064, topOut = angry ? 0.0054 : 0.0064;
  const bot = happy ? 0.0028 : 0.0044;
  const browMood = angry ? { i: -0.0085, o: 0.0020, a: -0.0010, t: 1.25 }
    : scared ? { i: 0.0095, o: 0.0060, a: 0.0090, t: 0.95 }
    : happy ? { i: 0.0030, o: 0.0020, a: 0.0035, t: 1 }
    : blink ? { i: -0.0008, o: -0.0008, a: 0.0020, t: 1 }
    : { i: 0, o: -0.0006, a: 0.0030, t: 1 };

  // ---- subtle hairline shadow, temple/cheek contour, nose tip warmth & male jaw stubble
  {
    const hlg = M.createLinearGradient(0, F.browY + 0.078, 0, F.browY + 0.016);
    hlg.addColorStop(0, 'rgba(65,42,34,0.34)'); hlg.addColorStop(1, 'rgba(65,42,34,0)');
    M.fillStyle = hlg; M.fillRect(-0.095, F.browY + 0.012, 0.19, 0.075);
    for (const side of [-1, 1]) {
      const cg = M.createRadialGradient(side * 0.058, F.eyeY - 0.045, 0.003, side * 0.058, F.eyeY - 0.045, 0.030);
      cg.addColorStop(0, 'rgba(110,68,58,0.16)'); cg.addColorStop(1, 'rgba(110,68,58,0)');
      M.fillStyle = cg; M.fillRect(side * 0.058 - 0.032, F.eyeY - 0.077, 0.064, 0.064);
    }
    const nWarm = M.createRadialGradient(0, F.noseY + 0.002, 0.001, 0, F.noseY + 0.002, 0.016);
    nWarm.addColorStop(0, 'rgba(225,115,105,0.13)'); nWarm.addColorStop(1, 'rgba(225,115,105,0)');
    M.fillStyle = nWarm; M.fillRect(-0.018, F.noseY - 0.016, 0.036, 0.036);
    if (tex === 'm') {
      const sg = M.createRadialGradient(0, F.mouthY - 0.008, 0.006, 0, F.mouthY - 0.008, 0.046);
      sg.addColorStop(0, 'rgba(64,58,54,0.14)'); sg.addColorStop(1, 'rgba(64,58,54,0)');
      M.fillStyle = sg; M.fillRect(-0.050, F.mouthY - 0.056, 0.100, 0.074);
      M.fillStyle = 'rgba(42,36,32,0.16)';
      for (let i = 0; i < 65; i++) {
        const rx = (Math.sin(i * 19.31 + 1.2) * 0.5) * 0.064;
        const ry = F.mouthY - 0.003 - Math.abs(Math.sin(i * 37.73)) * 0.032;
        if (Math.hypot(rx, (ry - (F.mouthY - 0.010)) * 1.35) < 0.041 && Math.abs(ry - F.mouthY) > 0.007) {
          M.fillRect(rx, ry, 0.0009, 0.0009);
        }
      }
    }
  }
  // ---- eye socket shading + eyelid crease (multiply layer)
  for (const side of [-1, 1]) {
    const ex = side * F.eyeX, ey = F.eyeY;
    const g = M.createRadialGradient(ex, ey + 0.001, 0.002, ex, ey + 0.001, 0.019);
    g.addColorStop(0, rgbaStr([120, 78, 66], senior ? 0.30 : 0.22)); g.addColorStop(1, rgbaStr([120, 78, 66], 0));
    M.fillStyle = g; M.fillRect(ex - 0.022, ey - 0.02, 0.044, 0.04);
    if (!blink) {
      M.strokeStyle = rgbaStr([105, 60, 48], child ? 0.18 : 0.42); M.lineWidth = 0.0007;
      M.beginPath(); M.moveTo(ex - side * F.eyeW * 0.4, ey + 0.0066);
      M.quadraticCurveTo(ex, ey + (angry ? 0.0058 : 0.0105) * (scared ? 1.3 : 1), ex + side * F.eyeW * 0.52, ey + 0.0072);
      M.stroke();
    }
    if (senior || (!child && !female)) {   // under-eye shade
      M.strokeStyle = rgbaStr([110, 70, 60], senior ? 0.30 : 0.10); M.lineWidth = 0.0016;
      M.beginPath(); M.moveTo(ex - side * 0.012, ey - 0.0062); M.quadraticCurveTo(ex, ey - 0.0095, ex + side * 0.013, ey - 0.0058); M.stroke();
    }
  }

  // ---- eyes (absolute layer)
  for (const side of [-1, 1]) {
    const ex = side * F.eyeX, ey = F.eyeY, hw = F.eyeW / 2;
    const xi = ex - side * hw, xo = ex + side * hw;
    const yi = ey - 0.0006, yo = ey + 0.0010;
    if (blink) {
      A.strokeStyle = rgbaStr([36, 22, 18], 0.95); A.lineWidth = female ? 0.0017 : 0.0014;
      A.beginPath(); A.moveTo(xi, yi); A.quadraticCurveTo(ex, ey - 0.0034, xo, yo - 0.0004); A.stroke();
      if (female) { A.lineWidth = 0.0010; A.beginPath(); A.moveTo(xo, yo - 0.0004); A.lineTo(xo + side * 0.0030, yo + 0.0006); A.stroke(); }
      continue;
    }
    const tI = topIn * open / (blink ? 1 : 1), tO = topOut * open, bt = bot * Math.max(open, 0.6);
    const path = (ctx) => {
      ctx.beginPath(); ctx.moveTo(xi, yi);
      ctx.bezierCurveTo(xi + (xo - xi) * 0.28, ey + tI * 1.30, xi + (xo - xi) * 0.72, ey + tO * 1.12, xo, yo);
      ctx.bezierCurveTo(xi + (xo - xi) * 0.72, ey - bt * 1.15, xi + (xo - xi) * 0.30, ey - bt * 1.20, xi, yi);
      ctx.closePath();
    };
    A.save(); path(A); A.clip();
    const sc = A.createRadialGradient(ex, ey, 0.001, ex, ey, hw * 1.15);
    const sclera = senior ? [226, 218, 205] : [244, 240, 236];
    sc.addColorStop(0, rgbaStr(sclera, 1)); sc.addColorStop(0.7, rgbaStr(sclera, 1)); sc.addColorStop(1, rgbaStr([190, 170, 165], 1));
    A.fillStyle = sc; A.fillRect(xi - 0.01, ey - 0.01, 0.05, 0.02);
    const ir = (child ? 0.0074 : 0.0068) * (scared ? 0.92 : 1);
    const gx = ex - side * 0.0006, gy = ey + (scared ? 0.0 : 0.0004);
    const ig = A.createRadialGradient(gx, gy, 0.0008, gx, gy, ir);
    const light = iris.map((v) => Math.min(255, v * 1.7 + 30)), dark = iris.map((v) => v * 0.34);
    ig.addColorStop(0, rgbaStr(light, 1)); ig.addColorStop(0.42, rgbaStr(iris, 1)); ig.addColorStop(0.82, rgbaStr(dark, 1)); ig.addColorStop(1, rgbaStr([12, 9, 8], 1));
    A.fillStyle = ig; A.beginPath(); A.arc(gx, gy, ir, 0, Math.PI * 2); A.fill();
    A.save(); A.beginPath(); A.arc(gx, gy, ir * 0.94, 0, Math.PI * 2); A.clip();
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      A.strokeStyle = k % 2 === 0 ? rgbaStr(light, 0.24) : rgbaStr(dark, 0.28);
      A.lineWidth = 0.00045;
      A.beginPath(); A.moveTo(gx + Math.cos(ang) * ir * 0.35, gy + Math.sin(ang) * ir * 0.35);
      A.lineTo(gx + Math.cos(ang) * ir * 0.95, gy + Math.sin(ang) * ir * 0.95); A.stroke();
    }
    A.restore();
    A.fillStyle = 'rgba(7,5,5,1)'; A.beginPath(); A.arc(gx, gy, ir * (scared ? 0.32 : 0.40), 0, Math.PI * 2); A.fill();
    A.fillStyle = 'rgba(255,255,255,0.95)'; A.beginPath(); A.arc(gx - 0.0017, gy + 0.0020, 0.00112, 0, Math.PI * 2); A.fill();
    A.fillStyle = 'rgba(220,235,255,0.42)'; A.beginPath(); A.ellipse(gx + 0.0019, gy - 0.0016, 0.00075, 0.0005, -0.4, 0, Math.PI * 2); A.fill();
    // upper-lid shadow
    const lg = A.createLinearGradient(0, ey + 0.007, 0, ey - 0.001);
    lg.addColorStop(0, 'rgba(40,20,14,0.42)'); lg.addColorStop(1, 'rgba(40,20,14,0)');
    A.fillStyle = lg; A.fillRect(xi - 0.01, ey - 0.002, 0.05, 0.012);
    A.restore();
    // lid lines
    A.strokeStyle = rgbaStr([34, 20, 16], 0.96); A.lineWidth = female ? 0.0017 : angry ? 0.0019 : 0.0014;
    A.beginPath(); A.moveTo(xi, yi);
    A.bezierCurveTo(xi + (xo - xi) * 0.28, ey + tI * 1.30, xi + (xo - xi) * 0.72, ey + tO * 1.12, xo, yo); A.stroke();
    A.lineWidth = female ? 0.0012 : 0.0008;
    A.beginPath(); A.moveTo(xo, yo); A.lineTo(xo + side * (female ? 0.0036 : 0.0018), yo + (female ? 0.0015 : 0.0007)); A.stroke();
    for (let li = 0; li < (female ? 4 : 2); li++) {
      const tL = 0.62 + li * (female ? 0.11 : 0.18);
      const lx = xi + (xo - xi) * tL, ly = ey + tO * (0.95 - (tL - 0.62) * 0.65);
      A.beginPath(); A.moveTo(lx, ly); A.lineTo(lx + side * (female ? 0.0020 : 0.0011), ly + (female ? 0.0022 : 0.0012)); A.stroke();
    }
    A.strokeStyle = rgbaStr([60, 36, 30], 0.32); A.lineWidth = 0.0007;
    A.beginPath(); A.moveTo(xi, yi); A.bezierCurveTo(xi + (xo - xi) * 0.30, ey - bt * 1.2, xi + (xo - xi) * 0.72, ey - bt * 1.15, xo, yo); A.stroke();
    // caruncle
    A.fillStyle = 'rgba(200,120,118,0.8)'; A.beginPath(); A.arc(xi + side * 0.0007, yi, 0.0009, 0, Math.PI * 2); A.fill();
  }

  // ---- eyebrows (multiply layer)
  const bcol = senior ? [150, 142, 138] : female ? [88, 68, 60] : [66, 52, 46];
  for (const side of [-1, 1]) {
    const x0 = 0.010, x1 = female ? 0.052 : 0.054;
    const tIn = (child ? 0.0048 : female ? 0.0045 : 0.0074) * browMood.t * (senior ? 1.25 : 1);
    const tOut = (child ? 0.0028 : female ? 0.0022 : 0.0038) * browMood.t;
    const pts = [];
    const n = 9;
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const y = F.browY + browMood.i * Math.pow(1 - u, 1.5) + browMood.o * Math.pow(u, 1.5) + browMood.a * (1 - Math.pow((u - 0.55) / 0.55, 2));
      pts.push([side * (x0 + u * (x1 - x0)), y, mixN(tIn, tOut, u)]);
    }
    M.fillStyle = rgbaStr(bcol, child ? 0.62 : 0.92);
    M.beginPath();
    for (let k = 0; k <= n; k++) { const q = pts[k]; k ? M.lineTo(q[0], q[1] + q[2] / 2) : M.moveTo(q[0], q[1] + q[2] / 2); }
    for (let k = n; k >= 0; k--) { const q = pts[k]; M.lineTo(q[0], q[1] - q[2] / 2); }
    M.closePath(); M.fill();
    M.lineWidth = 0.00055;
    for (let k = 0; k < 14; k++) {
      const u0 = k / 14;
      const q = pts[Math.min(n, Math.round(u0 * n))];
      M.strokeStyle = k % 3 === 0 ? rgbaStr([255, 255, 255], 0.11) : rgbaStr(bcol, child ? 0.45 : 0.78);
      M.beginPath(); M.moveTo(q[0], q[1] - q[2] * 0.45);
      M.lineTo(q[0] + side * 0.0016, q[1] + q[2] * 0.52); M.stroke();
    }
  }

  // ---- nose
  const nY = F.noseY;
  for (const side of [-1, 1]) {
    M.fillStyle = rgbaStr([50, 20, 14], 0.46);
    M.beginPath(); M.ellipse(side * 0.0092, nY - 0.0072, 0.0043, 0.0026, side * 0.35, 0, Math.PI * 2); M.fill();
    M.strokeStyle = rgbaStr([120, 70, 56], child ? 0.18 : 0.34); M.lineWidth = 0.0010;
    M.beginPath(); M.moveTo(side * 0.0150, nY + 0.0050); M.quadraticCurveTo(side * 0.0205, nY - 0.0005, side * 0.0172, nY - 0.0060); M.stroke();
    // nasolabial fold
    M.strokeStyle = rgbaStr([110, 62, 52], senior ? 0.36 : child ? 0.0 : 0.13); M.lineWidth = senior ? 0.0017 : 0.0013;
    M.beginPath(); M.moveTo(side * 0.0185, nY - 0.0030); M.quadraticCurveTo(side * (F.mouthW + 0.006), F.mouthY + 0.014, side * (F.mouthW + 0.003), F.mouthY + 0.0035); M.stroke();
  }
  const ns = M.createRadialGradient(0, nY - 0.0125, 0.001, 0, nY - 0.0125, 0.012);
  ns.addColorStop(0, 'rgba(110,60,50,0.15)'); ns.addColorStop(1, 'rgba(110,60,50,0)');
  M.fillStyle = ns; M.fillRect(-0.014, nY - 0.022, 0.028, 0.016);
  M.strokeStyle = rgbaStr([120, 70, 56], 0.14); M.lineWidth = 0.0009;      // bridge shading
  for (const side of [-1, 1]) {
    M.beginPath(); M.moveTo(side * 0.0075, nY + 0.040); M.lineTo(side * 0.0095, nY + 0.010); M.stroke();
    M.strokeStyle = rgbaStr([118, 68, 58], 0.16); M.lineWidth = 0.0007;      // philtrum ridges
    M.beginPath(); M.moveTo(side * 0.0036, nY - 0.010); M.lineTo(side * 0.0044, F.mouthY + 0.006); M.stroke();
    M.strokeStyle = rgbaStr([120, 70, 56], 0.14); M.lineWidth = 0.0009;
  }

  // ---- cheeks
  if (female || child) {
    for (const side of [-1, 1]) {
      const g = M.createRadialGradient(side * 0.047, F.eyeY - 0.028, 0.002, side * 0.047, F.eyeY - 0.028, 0.022);
      g.addColorStop(0, `rgba(235,120,120,${happy ? 0.30 : 0.16})`); g.addColorStop(1, 'rgba(235,120,120,0)');
      M.fillStyle = g; M.fillRect(side * 0.047 - 0.024, F.eyeY - 0.052, 0.048, 0.048);
    }
  }
  // ---- wrinkles
  if (senior) {
    M.strokeStyle = 'rgba(105,62,52,0.26)'; M.lineWidth = 0.0011;
    for (let k = 0; k < 3; k++) {
      const yy = F.browY + 0.016 + k * 0.0085;
      M.beginPath(); M.moveTo(-0.034 + k * 0.004, yy); M.bezierCurveTo(-0.012, yy + 0.0022, 0.012, yy - 0.0018, 0.034 - k * 0.004, yy + 0.0006); M.stroke();
    }
    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const bx = side * (F.eyeX + F.eyeW / 2 + 0.003), by0 = F.eyeY + (k - 1) * 0.0046;
        M.beginPath(); M.moveTo(bx, by0); M.lineTo(bx + side * 0.0085, by0 + (k - 1) * 0.0036); M.stroke();
      }
      M.strokeStyle = 'rgba(105,62,52,0.22)';
      M.beginPath(); M.moveTo(side * (F.mouthW + 0.003), F.mouthY - 0.002); M.quadraticCurveTo(side * (F.mouthW + 0.0045), F.mouthY - 0.012, side * (F.mouthW - 0.002), F.mouthY - 0.021); M.stroke();
    }
  }

  // ---- mouth
  const my = F.mouthY, mw = F.mouthW * (happy ? 1.14 : angry ? 0.96 : 1);
  const hUp = (female ? 0.0050 : 0.0042) * (angry ? 0.8 : 1), hLow = (female ? 0.0082 : 0.0068) * (angry ? 0.75 : child ? 0.9 : 1);
  const cornerY = happy ? 0.0065 : angry ? -0.0028 : scared ? 0.0 : 0.0008;
  const lineY = (x) => my + (happy ? -0.0026 : angry ? 0.0012 : 0) + cornerY * Math.pow(Math.abs(x) / mw, 2);
  const lipTop = female ? [196, 96, 106] : [188, 108, 104];
  const lipLow = female ? [212, 106, 116] : [202, 120, 114];
  const open_mouth = scared || happy || angry || yawn;
  const mOpen = yawn ? 0.018 : scared ? 0.0105 : happy ? 0.0058 : angry ? 0.0028 : 0;
  if (open_mouth) {
    // mouth interior (absolute)
    A.beginPath();
    const steps = 14;
    for (let k = 0; k <= steps; k++) { const x = -mw * 0.92 + (2 * mw * 0.92 * k) / steps; const y = lineY(x) + (scared ? 0.001 : 0); k ? A.lineTo(x, y) : A.moveTo(x, y); }
    for (let k = steps; k >= 0; k--) {
      const x = -mw * 0.92 + (2 * mw * 0.92 * k) / steps;
      const t = 1 - Math.pow(x / (mw * 0.92), 2);
      A.lineTo(x, lineY(x) - mOpen * Math.pow(Math.max(t, 0), scared ? 0.55 : 0.8));
    }
    A.closePath();
    A.fillStyle = 'rgba(62,22,26,1)'; A.fill();
    A.save(); A.clip();
    A.fillStyle = 'rgba(238,234,226,1)';
    A.fillRect(-mw, lineY(0) - (scared ? 0.0034 : happy ? 0.0028 : 0.0020), 2 * mw, scared ? 0.0045 : happy ? 0.0040 : 0.0030);
    if (angry) { A.strokeStyle = 'rgba(60,30,30,0.7)'; A.lineWidth = 0.0005; A.beginPath(); A.moveTo(-mw, lineY(0) - 0.0012); A.lineTo(mw, lineY(0) - 0.0012); A.stroke(); }
    if (scared) { A.fillStyle = 'rgba(190,80,90,0.9)'; A.beginPath(); A.ellipse(0, lineY(0) - mOpen * 0.82, mw * 0.4, 0.0028, 0, 0, Math.PI * 2); A.fill(); }
    A.restore();
  }
  // lips (multiply layer)
  const upperEdge = (x) => { const t = Math.abs(x) / mw; return lineY(x) + hUp * (1 - Math.pow(t, 1.7)) * (0.82 + 0.18 * Math.cos(Math.min(1, t * 3.4) * Math.PI)); };
  const lowerEdge = (x) => { const t = Math.abs(x) / mw; return lineY(x) - mOpen * Math.pow(Math.max(1 - t * t, 0), scared ? 0.55 : 0.8) - hLow * Math.pow(Math.max(1 - t * t, 0), 0.62); };
  const steps = 18;
  M.fillStyle = rgbaStr(lipTop, 0.80);
  M.beginPath();
  for (let k = 0; k <= steps; k++) { const x = -mw + (2 * mw * k) / steps; k ? M.lineTo(x, upperEdge(x)) : M.moveTo(x, upperEdge(x)); }
  for (let k = steps; k >= 0; k--) { const x = -mw + (2 * mw * k) / steps; M.lineTo(x, lineY(x)); }
  M.closePath(); M.fill();
  M.fillStyle = rgbaStr(lipLow, 0.82);
  M.beginPath();
  for (let k = 0; k <= steps; k++) { const x = -mw + (2 * mw * k) / steps; k ? M.lineTo(x, lineY(x) - mOpen * Math.pow(Math.max(1 - Math.pow(x / mw, 2), 0), scared ? 0.55 : 0.8)) : M.moveTo(x, lineY(x) - mOpen * 0.0); }
  for (let k = steps; k >= 0; k--) { const x = -mw + (2 * mw * k) / steps; M.lineTo(x, lowerEdge(x)); }
  M.closePath(); M.fill();
  if (!open_mouth) {
    M.strokeStyle = 'rgba(70,28,28,0.88)'; M.lineWidth = 0.0013;
    M.beginPath(); for (let k = 0; k <= steps; k++) { const x = -mw + (2 * mw * k) / steps; k ? M.lineTo(x, lineY(x)) : M.moveTo(x, lineY(x)); } M.stroke();
  } else {
    M.strokeStyle = 'rgba(120,50,52,0.55)'; M.lineWidth = 0.0009;
    M.beginPath(); for (let k = 0; k <= steps; k++) { const x = -mw + (2 * mw * k) / steps; k ? M.lineTo(x, upperEdge(x)) : M.moveTo(x, upperEdge(x)); } M.stroke();
  }
  // chin crease
  M.strokeStyle = 'rgba(110,62,52,0.16)'; M.lineWidth = 0.0012;
  M.beginPath(); M.moveTo(-0.010, my - hLow - 0.0045); M.quadraticCurveTo(0, my - hLow - 0.0065, 0.010, my - hLow - 0.0045); M.stroke();
  for (const ctx of [M, A]) ctx.restore();
}

function getFaceAtlas(tex, irisHex, lod, variant = null) {
  const FS = lod === 'high' ? 256 : lod === 'low' ? 96 : 160;
  const key = tex + '|' + irisHex + '|' + FS + '|' + variant;
  let t = _faceAtlasCache.get(key);
  if (t) return t;
  const n = FACE_FRAMES.length, W = FS * n, H = FS;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const cm = mk(), ca = mk();
  const M = cm.getContext('2d', { willReadFrequently: true }), A = ca.getContext('2d', { willReadFrequently: true });
  M.fillStyle = '#ffffff'; M.fillRect(0, 0, W, H);
  for (let i = 0; i < n; i++) paintFaceFrame(M, A, i * FS, FS, tex, irisHex, FACE_FRAMES[i]);
  const dm = M.getImageData(0, 0, W, H).data, da = A.getImageData(0, 0, W, H).data;
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const sy = H - 1 - y;     // DataTexture rows run bottom -> top
    for (let x = 0; x < W; x++) {
      const si = (sy * W + x) * 4, di = (y * W + x) * 4;
      const a = da[si + 3] / 255;
      out[di] = dm[si] * (1 - a) + da[si] * a;
      out[di + 1] = dm[si + 1] * (1 - a) + da[si + 1] * a;
      out[di + 2] = dm[si + 2] * (1 - a) + da[si + 2] * a;
      out[di + 3] = da[si + 3];
    }
  }
  t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat);
  if ('colorSpace' in t && THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; else if (THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  t.userData = { shared: true, frames: n };
  if (variant !== null) {
    const shape = tex === 'c' ? 'c' : tex === 'f' || tex === 'sf' ? 'f' : 'm';
    addPhotoDetail(t, FS, FACE[shape], tex, variant);
  }
  _faceAtlasCache.set(key, t);
  return t;
}

// ---- skin material: face atlas blended in the shader so eyes/teeth ignore skin tint
const _REV = parseInt(THREE.REVISION, 10) || 160;
function chainMaterialHook(mat, tag, compileFn) {
  if (GPU) {
    addMaterialEffect(mat, (node, source) => characterSurface(node, tag, source.inkMap), tag);
    return;
  }
  const protoHook = THREE.Material.prototype.onBeforeCompile;
  const raw = Object.prototype.hasOwnProperty.call(mat, '_rdUser') ? mat._rdUser : (mat.onBeforeCompile !== protoHook ? mat.onBeforeCompile : null);
  const prevHook = (typeof raw === 'function' && raw !== protoHook && !raw[tag]) ? raw : null;
  const prevKey = prevHook ? prevHook.toString() : '';
  const hook = function (shader, renderer) {
    if (prevHook) prevHook.call(this, shader, renderer);
    compileFn(shader, renderer);
  };
  hook[tag] = true;
  mat.onBeforeCompile = hook;
  const key = tag + '|' + prevKey;
  mat.customProgramCacheKey = () => key;
}

// Ink is an optional layer in source UV space, independent of the face atlas.
// A shop can switch individual designs without rebuilding the character or rig.
let inkLibrary;
const inkLayers = new WeakMap();
export async function setCharacterTattoos(rig, designs = []) {
  const root = rig.tpRig || rig;
  const {skinMat, meta} = root.userData;
  if (!skinMat || meta.age === 'child') return;
  const revision = (root.userData.inkRevision || 0) + 1;
  root.userData.inkRevision = revision;
  let map = null;
  if (designs.length) {
    inkLibrary ||= fetch(inkUrl)
      .then(r => {
        if (!r.ok) throw new Error('Ink library unavailable');
        return r.json();
      }).catch(error => { inkLibrary = null; throw error; });
    const masks = await inkLibrary;
    if (root.userData.characterDisposed || revision !== root.userData.inkRevision) return;
    const data = new Uint8Array(256 * 256);
    for (const design of designs) {
      const pixels = masks[design];
      if (!Array.isArray(pixels)) throw new Error('Unknown tattoo '+design);
      for (let i=0; i<pixels.length; i+=3) {
        data[pixels[i]+256*pixels[i+1]] = pixels[i+2];
      }
    }
    map = new THREE.DataTexture(data,256,256,THREE.RedFormat);
    map.magFilter = map.minFilter = THREE.LinearFilter;
    map.needsUpdate = true;
  }
  // Reuse the uniform object when Three reuses a cached shader program.
  const layer = inkLayers.get(skinMat) || { value: null };
  const changed = Boolean(layer.value) !== Boolean(map);
  layer.value?.dispose();
  layer.value = map;
  inkLayers.set(skinMat,layer);
  if (GPU) skinMat.inkMap = map;
  if (changed) skinMat.needsUpdate = true;
}

function skinOnBeforeCompile(shader) {
  const sample = _REV >= 152
    ? 'texture2D( map, vMapUv )'
    : (_REV >= 151 ? 'mapTexelToLinear( texture2D( map, vMapUv ) )' : 'mapTexelToLinear( texture2D( map, vUv ) )');
  if (shader.vertexShader.includes("#include <begin_vertex>")) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSkinLocalPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinLocalPos = position;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSkinLocalPos;')
    .replace('#include <map_fragment>', [
      'float _eyeGloss = 0.0;',
      'float _wetBright = 0.0;',
      'float _lipHint = 0.0;',
      'float _svFade = 1.0 - smoothstep(2.5, 11.0, length(vViewPosition));',
      'float _skinGrain = sin(vSkinLocalPos.x * 240.0 + sin(vSkinLocalPos.y * 210.0)) * sin(vSkinLocalPos.z * 240.0 + vSkinLocalPos.y * 170.0);',
      'diffuseColor.rgb *= 1.0 + _skinGrain * 0.020 * _svFade;',
      '#ifdef USE_MAP',
      '  vec4 faceFx = ' + sample + ';',
      '  _eyeGloss = smoothstep(0.55, 0.92, faceFx.a);',
      '  _wetBright = smoothstep(0.12, 0.55, dot(faceFx.rgb, vec3(0.333)));',
      '  _lipHint = smoothstep(0.20, 0.38, faceFx.r - faceFx.g) * (1.0 - _eyeGloss);',
      '  diffuseColor.rgb = mix(diffuseColor.rgb * faceFx.rgb, faceFx.rgb, faceFx.a);',
      '#endif'
    ].join('\n'))
    .replace('#include <roughnessmap_fragment>', [
      '#include <roughnessmap_fragment>',
      'roughnessFactor = clamp(roughnessFactor + _skinGrain * 0.045 * _svFade, 0.08, 0.92);',
      'roughnessFactor = mix(roughnessFactor, 0.34, _lipHint * 0.68);',
      'roughnessFactor = mix(roughnessFactor, 0.08, _eyeGloss * 0.92);'
    ].join('\n'))
    .replace('#include <lights_fragment_end>', [
      '#include <lights_fragment_end>',
      '{',
      '  vec3 _vDir = normalize(vViewPosition);',
      '  float _ndv = clamp(dot(normal, _vDir), 0.0, 1.0);',
      '  float _dirLum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));',
      '  float _indLum = dot(reflectedLight.indirectDiffuse, vec3(0.299, 0.587, 0.114));',
      '  float _term = smoothstep(0.0, 0.16, _indLum + _dirLum) * (1.0 - smoothstep(0.16, 0.92, _dirLum));',
      '  vec3 _sssBase = mix(diffuseColor.rgb, vec3(0.88, 0.32, 0.20) * max(diffuseColor.r, 0.10), 0.45);',
      '  reflectedLight.directDiffuse += _sssBase * _term * 0.26 * (1.0 - _eyeGloss);',
      '  reflectedLight.indirectSpecular *= mix(0.45, 1.0, _eyeGloss);',
      '  if (_eyeGloss > 0.4 && _wetBright > 0.05) {',
      '    reflectedLight.directSpecular += vec3(0.22) * pow(max(_ndv, 0.0), 6.0) * _eyeGloss * _wetBright;',
      '  }',
      '}'
    ].join('\n'));
}

function clothOnBeforeCompile(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', [
    '#include <lights_fragment_end>',
    '{',
    '  reflectedLight.directSpecular *= 0.24;',
    '  reflectedLight.indirectSpecular *= 0.18;',
    '}'
  ].join('\n'));
}

function hairOnBeforeCompile(shader) {
  if (shader.vertexShader.includes("#include <begin_vertex>")) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vHairUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHairUv = uv;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vHairUv;')
    .replace('#include <lights_fragment_end>', [
      '#include <lights_fragment_end>',
      '{',
      '  vec3 _vDir = normalize(vViewPosition);',
      '  float _ndv = clamp(dot(normal, _vDir), 0.0, 1.0);',
      '  vec3 _upRef = abs(normal.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);',
      '  vec3 _tDir = normalize(_upRef - normal * dot(_upRef, normal));',
      '  float _tdv = dot(_tDir, _vDir);',
      '  float _strandVar = 0.72 + 0.28 * sin(vHairUv.x * 58.0 + sin(vHairUv.y * 12.0) * 1.4);',
      '  float _band = pow(sqrt(max(0.0, 1.0 - _tdv * _tdv)), 10.0);',
      '  float _rim = pow(1.0 - _ndv, 3.0);',
      '  float _envL = clamp(dot(reflectedLight.indirectDiffuse + reflectedLight.directDiffuse, vec3(0.333)) * 1.6, 0.0, 1.0);',
      '  reflectedLight.directSpecular *= 0.32;',
      '  reflectedLight.indirectSpecular *= 0.24;',
      '  vec3 _hairSheen = mix(diffuseColor.rgb, vec3(1.0, 0.96, 0.90), 0.14);',
      '  reflectedLight.directSpecular += _hairSheen * _band * _strandVar * 0.12 * _envL;',
      '  reflectedLight.indirectSpecular += diffuseColor.rgb * _rim * 0.09 * _envL;',
      '}'
    ].join('\n'));
}

function makeBodySkinMat(hex, atlas, base) {
  const m = base ? base.clone() : makeSkinMat(hex);
  if (!base) m.color.set(hex);
  m.flatShading = false;
  m.vertexColors = true;
  m.roughness = 0.78; m.metalness = 0;
  const map = atlas.clone();
  map.needsUpdate = false;
  m.map = map;
  chainMaterialHook(m, 'bodySkinV3', shader => {
    skinOnBeforeCompile(shader);
    const layer = inkLayers.get(m);
    if (!layer?.value) return;
    shader.uniforms.inkMap = layer;
    shader.vertexShader = 'attribute vec2 _ink; varying vec2 inkUv;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ninkUv = _ink;');
    shader.fragmentShader = 'uniform sampler2D inkMap; varying vec2 inkUv;\n' +
      shader.fragmentShader.replace('#include <roughnessmap_fragment>',
        'diffuseColor.rgb *= mix(vec3(1.), vec3(.08,.14,.18), texture2D(inkMap,inkUv).r);\n#include <roughnessmap_fragment>');
  });
  const programKey = m.customProgramCacheKey();
  m.customProgramCacheKey = () => programKey + (inkLayers.get(m)?.value ? '|ink' : '');
  map.userData = {};
  map.repeat.set(1 / FACE_FRAMES.length, 1);
  map.offset.set(0, 0);
  m.userData.faceFrame = 0;
  m.needsUpdate = true;
  return m;
}
function setSkinFrame(mat, frame) {
  const n = FACE_FRAMES.length;
  const i = Math.max(0, FACE_FRAMES.indexOf(frame));
  if (mat.userData.faceFrame === i) return;
  mat.userData.faceFrame = i;
  mat.map.repeat.set(1 / n, 1);
  mat.map.offset.set(i / n, 0);
}


// ---------------------------------------------------------------------------
//  Clothing: thin skinned shells that follow the body profiles
// ---------------------------------------------------------------------------
const TOP_OFF = { tshirt: 0.0115, tank: 0.0090, longsleeve: 0.0110, hoodie: 0.0190, jacket: 0.0170, suit: 0.0150, labcoat: 0.0170, cop: 0.0120 };
const SLEEVE_END = { tshirt: 0.150, cop: 0.170, tank: null };

function resolveCoverage(topStyle, bottomStyle, shoeStyle) {
  const fullSleeve = !(topStyle in SLEEVE_END);
  const sleeveEnd = fullSleeve ? 0.545 : SLEEVE_END[topStyle];
  const armFrom = sleeveEnd === null ? -0.064 : fullSleeve ? 0.50 : sleeveEnd - 0.035;
  const torsoFrom = topStyle === 'tank' ? 0.27 : 0.44;
  const legFrom = (bottomStyle === 'shorts') ? 0.17 : (bottomStyle === 'skirt') ? 0.10 : 0.68;
  return { sleeveEnd, armFrom, torsoFrom, legFrom, barefoot: shoeStyle === 'sandals' };
}

// per-character cloth material: weave detail from the shared textures, matte, driven by vertex colours
function makeCharClothMat() {
  const m = makeClothMat(0xffffff, { bumpScale: 0.012 });
  m.flatShading = false;
  m.vertexColors = true;
  chainMaterialHook(m, 'charClothV2', clothOnBeforeCompile);
  m.needsUpdate = true;
  return m;
}
// colour helpers for cloth: softened baked AO so dark uniforms retain contour
function clothAO(x, y, z) { return 0.66 + 0.34 * bodyAO(x, y, z); }

function buildClothing(S, P, cfg, lod) {
  const acc = new MeshAcc(true);
  const L = LOD_CFG[lod];
  const { topStyle, bottomStyle, bodyC, undershirtC, pantsC, cuffC, beltC, buckleC, tieC } = cfg;
  const cover = cfg.cover;
  const off = TOP_OFF[topStyle] ?? 0.009;
  const sec = [];
  const uvs = 3.4;
  const tuck = (topStyle === 'cop' || topStyle === 'suit' || topStyle === 'longsleeve');
  const longCoat = topStyle === 'labcoat';
  const hemY = tuck ? (topStyle === 'suit' ? -0.075 : 0.085) : topStyle === 'hoodie' ? -0.065 : topStyle === 'jacket' ? -0.055 : topStyle === 'labcoat' ? -0.04 : -0.035;
  const finalize = (start, torsoLike) => {
    if (torsoLike) sculptTorso(acc, start, acc.count, S);
    acc.shade(start, acc.count, clothAO);
  };

  // ---------------- torso shell
  {
    const start = acc.count;
    const topY = 0.548;
    const nodes = [];
    const shirt = topStyle === 'tshirt' || topStyle === 'longsleeve';
    const levels = stepList(hemY, topY, L.step);
    if (shirt && lod !== 'low') levels.splice(1,0,hemY+.003,hemY+.014,hemY+.017);
    for (const y of levels) {
      const [rx, zf, zb] = P.torso(y, sec);
      let o = off;
      if (topStyle === 'tank') o *= 0.9;
      const binding = shirt && y < hemY+.016;
      if (binding) o += .002;
      const tint = binding ? (y < hemY+.002 ? .62 : .85) : shirt && y > .431 ? .79 : 1;
      nodes.push({ p: [0, y, (zb - zf) / 2], rx: rx + o, rz: (zf + zb) / 2 + o, col: mulRgb(bodyC,tint) });
    }
    if (topStyle === 'tank') {
      // armholes: lower the shell to under the arms; straps added separately
      nodes.length = 0;
      for (const y of stepList(hemY, 0.425, L.step)) {
        const [rx, zf, zb] = P.torso(y, sec);
        nodes.push({ p: [0, y, (zb - zf) / 2], rx: rx + off, rz: (zf + zb) / 2 + off, col: bodyC });
      }
    }
    tube(acc, nodes, { seg: L.seg + 2, sq: 2.3, uvScale: uvs, wfn: (x, y) => torsoWeights(x, y), capEnd: false });
    finalize(start, true);
    // collar / neck rib
    if (topStyle !== 'tank') {
      const cs = acc.count;
      const cn = [];
      const ccol = (topStyle === 'tshirt') ? mulRgb(bodyC, 0.82) : (topStyle === 'cop' ? mulRgb(bodyC, 1.0) : topStyle === 'suit' ? undershirtC : topStyle === 'labcoat' ? bodyC : cuffC);
      for (const y of [0.530, 0.540, 0.552, 0.562]) {
        const [rx, zf, zb] = P.torso(y, sec);
        const bump = (y > 0.536 && y < 0.558) ? 0.005 : 0;
        const hood = topStyle === 'hoodie' ? 0.004 : 0;
        cn.push({ p: [0, y, (zb - zf) / 2 - 0.002], rx: rx + off + bump + hood, rz: (zf + zb) / 2 + off + bump + hood, col: ccol });
      }
      tube(acc, cn, { seg: L.seg + 2, sq: 2.1, uvScale: uvs, wfn: (x, y) => torsoWeights(x, y) });
      acc.shade(cs, acc.count, clothAO);
    }
  }
  const frontPanel = (y0, y1, hw, poff, color, o = {}) => {
    const st = acc.count;
    patch(acc, o.rows || 8, o.cols || 4, (rv, cv) => {
      const y = mixN(y0, y1, rv);
      const h = typeof hw === 'function' ? hw(y) : hw;
      const x = (cv * 2 - 1) * h + (o.cx || 0);
      const [rx, zf, zb] = P.torso(y, sec);
      const rxx = rx + poff, rzz = (zf + zb) / 2 + poff, cz = (zb - zf) / 2;
      const q = Math.pow(clampN(Math.abs(x) / rxx, 0, 0.995), 2.3);
      return [x, y, cz - rzz * Math.pow(1 - q, 1 / 2.3)];
    }, { flip: true, col: color, wfn: (x, y) => torsoWeights(x, y) });
    finalize(st, true);
  };
  const boxOn = (c, sz, color, o = {}) => { const s = acc.count; boxGeo(acc, c, sz, { col: color, w: o.w || [[BONE.TORSO, 1]], rot: o.rot }); acc.shade(s, acc.count, clothAO); };
  const frontZ = (y, poff) => { const [, zf, zb] = P.torso(y, sec); return (zb - zf) / 2 - ((zf + zb) / 2 + poff); };

  if (lod !== 'low' && (topStyle === 'tshirt' || topStyle === 'longsleeve')) {
    // Patch pocket with a turned top, pointed base and woven tab.
    const pocket = (lo, hi, lift, tint, cx = .078, width = .044) =>
      frontPanel(lo, hi, y => width * (.61 + .39*smoothN(.29,.304,y)),
        off+lift, mulRgb(bodyC,tint), {cx,rows:Math.max(2,Math.ceil((hi-lo)*95)),cols:8});
    pocket(.29,.394,.002,.85);
    pocket(.382,.395,.0035,1.16);
    pocket(.381,.384,.004,.55);
    pocket(.354,.376,.005,1.9,.12,.005);
    if (lod === 'high') {
      for (let i=0;i<12;i++) pocket(.387,.3885,.0045,2.4,.039+i*.007,.0024);
    }
  }
  // ---------------- style-specific torso details
  if (topStyle === 'suit' || topStyle === 'jacket' || topStyle === 'labcoat') {
    const vTop = 0.545, vBot = topStyle === 'jacket' ? 0.10 : topStyle === 'labcoat' ? 0.20 : 0.22;
    const hwOpen = topStyle === 'labcoat' ? 0.050 : topStyle === 'jacket' ? 0.030 : 0.036;
    frontPanel(vBot, vTop, (y) => 0.008 + hwOpen * smoothN(vBot, vTop, y) * 1.0, off + 0.0035, undershirtC, { rows: 10, cols: 4 });
    // lapels / front edges
    const lapel = mulRgb(bodyC, topStyle === 'labcoat' ? 0.96 : 1.12);
    for (const sd of [-1, 1]) {
      const st = acc.count;
      patch(acc, 9, 2, (rv, cv) => {
        const y = mixN(vBot, 0.535, rv);
        const edge = 0.008 + hwOpen * smoothN(vBot, vTop, y);
        const wd = 0.012 + 0.020 * smoothN(vBot, vTop, y);
        const x = sd * (edge + cv * wd);
        const [rx, zf, zb] = P.torso(y, sec);
        const rxx = rx + off + 0.0055, rzz = (zf + zb) / 2 + off + 0.0055, cz = (zb - zf) / 2;
        const q = Math.pow(clampN(Math.abs(x) / rxx, 0, 0.995), 2.3);
        return [x, y, cz - rzz * Math.pow(1 - q, 1 / 2.3)];
      }, { flip: sd > 0 ? true : false, col: lapel, wfn: (x, y) => torsoWeights(x, y) });
      finalize(st, true);
    }
    if (topStyle === 'suit') {
      frontPanel(0.17, 0.51, (y) => 0.0105 - 0.003 * smoothN(0.35, 0.17, y) + 0.0018 * smoothN(0.47, 0.51, y), off + 0.0062, tieC, { rows: 8, cols: 2 });
      boxOn([0, 0.505, frontZ(0.505, 0.0115)], [0.026, 0.020, 0.012], mulRgb(tieC, 0.85));
      for (let k = 0; k < 2; k++) boxOn([-0.07, 0.17 + k * 0.045, frontZ(0.2, off + 0.001) - 0.001], [0.012, 0.012, 0.006], mulRgb(bodyC, 0.5));
      // pocket flaps
      for (const sd of [-1, 1]) boxOn([sd * 0.095, 0.05, frontZ(0.05, off) + 0.002], [0.060, 0.012, 0.012], mulRgb(bodyC, 0.85), { w: [[BONE.TORSO, 0.5], [BONE.HIP, 0.5]] });
    }
    if (topStyle === 'jacket') {   // zipper + extra collar band
      frontPanel(0.10, 0.52, 0.0045, off + 0.0042, mulRgb(cuffC, 1.3), { rows: 8, cols: 1 });
    }
    if (topStyle === 'labcoat') {
      for (const sd of [-1, 1]) boxOn([sd * 0.115, 0.04, frontZ(0.04, off) + 0.002], [0.070, 0.070, 0.010], mulRgb(bodyC, 0.93), { w: [[BONE.HIP, 1]] });
      boxOn([-0.10, 0.36, frontZ(0.36, off) + 0.002], [0.040, 0.045, 0.010], mulRgb(bodyC, 0.93));
    }
  } else if (topStyle === 'cop') {
    const badgeC = rgbOf(0xfde047);
    boxOn([-0.085, 0.385, frontZ(0.385, off) + 0.003], [0.042, 0.052, 0.010], badgeC);
    for (const sd of [-1, 1]) boxOn([sd * 0.085, 0.31, frontZ(0.31, off) + 0.003], [0.056, 0.050, 0.008], mulRgb(bodyC, 0.94));
    for (const sd of [-1, 1]) boxOn([sd * 0.085, 0.335, frontZ(0.335, off) + 0.006], [0.058, 0.012, 0.008], mulRgb(bodyC, 1.25));
    for (const sd of [-1, 1]) boxOn([sd * 0.15, 0.50, 0.0], [0.07, 0.012, 0.10], mulRgb(bodyC, 0.86), { rot: [0, 0, sd * -0.26] });
    frontPanel(0.09, 0.52, 0.004, off + 0.0035, mulRgb(bodyC, 0.92), { rows: 8, cols: 1 });
  } else if (topStyle === 'hoodie') {
    // kangaroo pouch, hood bunch behind the neck, drawstrings
    frontPanel(0.045, 0.200, (y) => 0.108 - 0.012 * smoothN(0.2, 0.05, y), off + 0.004, mulRgb(bodyC, 0.9), { rows: 6, cols: 6 });
    const hs = acc.count;
    const hoodC = mulRgb(bodyC, 0.95);
    ellipsoid(acc, [0, 0.545, 0.075], [0.105, 0.058, 0.060], { rings: 5, seg: 10, col: hoodC, w: [[BONE.TORSO, 1]], uvScale: 1, axis: [0, 1, 0.15] });
    acc.shade(hs, acc.count, clothAO);
    for (const sd of [-1, 1]) {
      const ds = acc.count;
      tube(acc, [
        { p: [sd * 0.022, 0.508, frontZ(0.5, off + 0.005) - 0.002], rx: 0.0032, rz: 0.0032, col: [0.92, 0.92, 0.9], w: [[BONE.TORSO, 1]] },
        { p: [sd * 0.026, 0.43, frontZ(0.43, off + 0.007)], rx: 0.0032, rz: 0.0032, col: [0.92, 0.92, 0.9], w: [[BONE.TORSO, 1]] },
        { p: [sd * 0.028, 0.36, frontZ(0.36, off + 0.008)], rx: 0.0034, rz: 0.0034, col: [0.92, 0.92, 0.9], w: [[BONE.TORSO, 1]] }
      ], { seg: 4, ref: [1, 0, 0], capEnd: true });
    }
  } else if (topStyle === 'tank') {
    for (const sd of [-1, 1]) {
      const ss = acc.count;
      const xs = S.gender === 'f' ? 0.058 : 0.066;
      const so = off + 0.003;
      const path = [
        [xs, 0.415, torsoSurfZ(P, 0.415, xs, -1, so)],
        [xs + 0.010, 0.470, torsoSurfZ(P, 0.470, xs + 0.010, -1, so)],
        [xs + 0.022, 0.512, torsoSurfZ(P, 0.512, xs + 0.022, -1, so * 0.8) * 0.4 - 0.002],
        [xs + 0.026, 0.522, 0.0],
        [xs + 0.022, 0.512, torsoSurfZ(P, 0.512, xs + 0.022, 1, so * 0.8) * 0.4 + 0.002],
        [xs + 0.010, 0.470, torsoSurfZ(P, 0.470, xs + 0.010, 1, so)],
        [xs, 0.415, torsoSurfZ(P, 0.415, xs, 1, so)]
      ];
      tube(acc, path.map(([x, y, z]) => ({ p: [sd * x, y, z], rx: 0.0125, rz: 0.0045, col: bodyC, w: [[BONE.TORSO, 1]] })), { seg: 5, ref: [1, 0, 0], capStart: true, capEnd: true });
      acc.shade(ss, acc.count, clothAO);
    }
  }

  // ---------------- sleeves
  if (cover.sleeveEnd !== null) {
    const dEnd = cover.sleeveEnd;
    const longSleeve = dEnd > 0.4;
    for (const side of [-1, 1]) {
      const st = acc.count;
      const nodes = [];
      const ds = armRingList(-0.064, L.step).filter((d) => d <= dEnd);
      if (ds[ds.length - 1] < dEnd - 1e-4) ds.push(dEnd);
      for (const d of ds) {
        const r = P.arm(d)[0];
        const cuffT = longSleeve ? smoothN(dEnd - 0.07, dEnd - 0.012, d) : 0;
        let o = off + (longSleeve ? 0 : 0.0018 * smoothN(dEnd - 0.025, dEnd - 0.004, d));
        o = mixN(o, (topStyle === 'hoodie' || topStyle === 'jacket') ? 0.0045 : o * 0.85, cuffT);
        // sleeve gathers a little at the elbow
        const fold = longSleeve ? 0.0025 * Math.sin(d * 150) * smoothN(0.2, 0.28, d) * (1 - smoothN(0.34, 0.42, d)) : 0;
        const col = (cuffT > 0.5 && (topStyle === 'hoodie' || topStyle === 'jacket' || topStyle === 'cop' || topStyle === 'labcoat'))
          ? (topStyle === 'cop' ? bodyC : cuffC) : bodyC;
        nodes.push({ p: [side * (S.shoulderX + armSlant(d)), SHOULDER_Y - d, 0], rx: (r + o + fold) * 0.97, rz: (r + o + fold) * 1.03, col, w: armWeights(side, d) });
      }
      if (lod !== 'low') {
        const edge = nodes.pop();
        const prev = nodes.at(-1);
        // Roll the fabric back at the wrist or sleeve opening.
        const depth = Math.min(.019,(prev.p[1]-edge.p[1])*.9);
        for (const [t,r,tint] of [[1,0,1],[.9,.001,.48],[.78,.002,1.65],[.62,.002,1.65],[.52,.002,.61],[.15,.002,.71],[0,0,.62],[-.06,-.005,.47]]) {
          nodes.push({...edge,p:[edge.p[0],edge.p[1]+t*depth,0],
            rx:edge.rx+r,rz:edge.rz+r,col:mulRgb(edge.col,tint)});
        }
      }
      tube(acc, nodes, { seg: L.seg, uvScale: uvs, capStart: true });
      acc.shade(st, acc.count, clothAO);
    }
  }

  // ---------------- bottoms
  const poff = bottomStyle === 'cargo' ? 0.012 : bottomStyle === 'sweatpants' ? 0.0145 : bottomStyle === 'shorts' ? 0.0105 : 0.0075;
  if (bottomStyle === 'skirt') {
    const st = acc.count;
    const nodes = [];
    for (const y of stepList(0.115, -0.26, L.step * 1.2)) {
      const t = smoothN(0.10, -0.26, y);
      const [rx, zf, zb] = P.torso(Math.max(y, -0.07), sec);
      const flare = 0.045 * t + 0.07 * t * t;
      const w = (y > 0.0 ? 0.0 : 0.0);
      nodes.push({ p: [0, y, (zb - zf) / 2], rx: rx * 0.98 + 0.008 + flare + w, rz: (zf + zb) / 2 + 0.008 + flare * 0.85, col: pantsC });
    }
    tube(acc, nodes, { seg: L.seg + 4, sq: 2.2, uvScale: uvs, wfn: (x, y) => skirtWeights(x, y), capStart: false });
    sculptTorso(acc, st, acc.count, { ...S, belly: S.belly * 0.5, pecAmp: 0 });
    acc.shade(st, acc.count, clothAO);
    // waistband
    const wb = acc.count;
    const bn = [];
    for (const y of [0.105, 0.130]) { const [rx, zf, zb] = P.torso(y, sec); bn.push({ p: [0, y, (zb - zf) / 2], rx: rx + 0.011, rz: (zf + zb) / 2 + 0.011, col: mulRgb(pantsC, 0.8) }); }
    tube(acc, bn, { seg: L.seg + 2, sq: 2.3, uvScale: uvs, wfn: (x, y) => torsoWeights(x, y) });
    acc.shade(wb, acc.count, clothAO);
  } else {
    // pelvis section of the trousers
    const st = acc.count;
    const nodes = [];
    for (const y of stepList(-0.064, 0.105, L.step)) {
      const [rx, zf, zb] = P.torso(y, sec);
      const o = poff * 0.55;
      nodes.push({ p: [0, y, (zb - zf) / 2], rx: rx + o, rz: (zf + zb) / 2 + o, col: pantsC });
    }
    tube(acc, nodes, { seg: L.seg + 2, sq: 2.3, uvScale: uvs, wfn: (x, y) => torsoWeights(x, y), capStart: true });
    sculptTorso(acc, st, acc.count, S);
    acc.shade(st, acc.count, clothAO);
    // legs
    const dEnd = bottomStyle === 'shorts' ? 0.215 : 0.76;
    for (const side of [-1, 1]) {
      const ls = acc.count;
      const nodes2 = [];
      const ds = legRingList(-0.115, L.step).filter((d) => d <= dEnd);
      if (ds[ds.length - 1] < dEnd - 1e-4) ds.push(dEnd);
      for (const d of ds) {
        const r = P.leg(d)[0];
        const calf = 0.09 * gaussN(d - 0.52, 0.09);
        let o = poff * mixN(0.35, 1, smoothN(-0.03, 0.08, d));
        let col = pantsC;
        if (bottomStyle === 'shorts') o += 0.006 * smoothN(dEnd - 0.1, dEnd, d);
        else if (bottomStyle === 'sweatpants') {
          const cf = smoothN(dEnd - 0.085, dEnd - 0.02, d);
          o = mixN(o, 0.005, cf); if (cf > 0.6) col = cuffC;
        } else {
          o += 0.004 * smoothN(dEnd - 0.12, dEnd, d);                                // slight hem flare
          o += 0.0022 * Math.sin(d * 85) * smoothN(0.60, 0.70, d);                   // bunching above the shoe
        }
        const kneeFold = 0.0028 * Math.sin(d * 110 + 1) * gaussN(d - 0.38, 0.06) * (bottomStyle === 'shorts' ? 0 : 1);
        o += kneeFold;
        // denim wear: lighter thighs / knees
        let c = col;
        if (col === pantsC && (bottomStyle === 'pants' || bottomStyle === 'cargo')) {
          const wear = 1 + 0.10 * gaussN(d - 0.14, 0.09) + 0.08 * gaussN(d - 0.38, 0.05);
          c = mulRgb(pantsC, wear);
        }
        nodes2.push({ p: [side * S.hipX, HIP_JOINT_Y - d, calf * r * 0.5], rx: (r + o) * 0.98, rz: (r + o) * (1 + calf), col: c, w: legWeights(side, d) });
      }
      tube(acc, nodes2, { seg: L.seg, uvScale: uvs, capStart: true });
      if (lod !== 'low') {
        // Raised outer seam follows the same rings and weights as the leg.
        const angle = side > 0 ? 0 : Math.PI;
        const seam = nodes2.filter(n => n.p[1] < -.07).map(n => ({
          ...n, rx:n.rx+.0014, rz:n.rz+.0014, col:mulRgb(n.col,.66)
        }));
        if (seam.length > 1) tube(acc,seam,{seg:2,arc:[angle-.046,angle+.046],uvScale:uvs});
      }
      acc.shade(ls, acc.count, clothAO);
      if (bottomStyle === 'cargo') {
        const cs = acc.count;
        boxGeo(acc, [side * (S.hipX + 0.088 + 0.012), HIP_JOINT_Y - 0.20, 0.0], [0.030, 0.12, 0.085], { col: mulRgb(pantsC, 0.92), w: legWeights(side, 0.2) });
        boxGeo(acc, [side * (S.hipX + 0.088 + 0.0135), HIP_JOINT_Y - 0.152, 0.0], [0.032, 0.026, 0.088], { col: mulRgb(pantsC, 0.84), w: legWeights(side, 0.15) });
        acc.shade(cs, acc.count, clothAO);
      }
    }
    // back pockets
    if (bottomStyle === 'pants') {
      for (const sd of [-1, 1]) {
        const bs = acc.count;
        boxGeo(acc, [sd * 0.075, 0.02, (P.torso(0.02, sec)[2]) + poff * 0.8 + 0.0025], [0.070, 0.070, 0.004], { col: mulRgb(pantsC, 0.86), w: [[BONE.HIP, 1]] });
        acc.shade(bs, acc.count, clothAO);
      }
    }
  }
  // ---------------- belt (only for tucked tops)
  if (tuck && topStyle !== 'suit' && bottomStyle !== 'skirt' && bottomStyle !== 'sweatpants') {
    const bs = acc.count;
    const bn = [];
    for (const y of [0.044, 0.054, 0.090, 0.100]) {
      const [rx, zf, zb] = P.torso(y, sec);
      const o = (y > 0.05 && y < 0.095) ? 0.0125 : 0.0105;
      bn.push({ p: [0, y, (zb - zf) / 2], rx: rx + o, rz: (zf + zb) / 2 + o, col: beltC });
    }
    tube(acc, bn, { seg: L.seg + 2, sq: 2.3, uvScale: uvs, wfn: (x, y) => torsoWeights(x, y) });
    sculptTorso(acc, bs, acc.count, S);
    acc.shade(bs, acc.count, clothAO);
    const bz = (P.torso(0.072, sec)[1]) + 0.0125;
    boxOn([0, 0.072, -bz], topStyle === 'cop' ? [0.056, 0.050, 0.012] : [0.044, 0.040, 0.012], topStyle === 'cop' ? rgbOf(0xfacc15) : buckleC, { w: [[BONE.HIP, 0.6], [BONE.TORSO, 0.4]] });
    if (topStyle === 'cop') {   // duty belt: holster, radio, cuffs
      boxOn([0.158, 0.015, 0.01], [0.055, 0.150, 0.080], [0.06, 0.06, 0.07], { w: [[BONE.HIP, 1]] });
      boxOn([-0.158, 0.060, 0.0], [0.042, 0.075, 0.050], [0.08, 0.08, 0.09], { w: [[BONE.HIP, 1]] });
      boxOn([-0.10, 0.060, -(P.torso(0.06, sec)[1]) - 0.02], [0.060, 0.050, 0.025], [0.07, 0.07, 0.08], { w: [[BONE.HIP, 1]] });
      boxOn([0.0, 0.060, P.torso(0.06, sec)[2] + 0.02], [0.060, 0.040, 0.020], [0.5, 0.5, 0.52], { w: [[BONE.HIP, 1]] });
    }
  }
  return acc;
}

// ---------------------------------------------------------------------------
//  Shoes (skinned to the knee bones) + bare feet for sandals
// ---------------------------------------------------------------------------
const ANKLE_Y = HIP_JOINT_Y - (THIGH + SHIN);    // -0.78
const GROUND_Y = ANKLE_Y - 0.10;                 // -0.88

function footNodes(side, xc, rows, col, w) {
  return rows.map(([z, cy, rx, ry]) => ({ p: [xc, cy, z], rx, rz: ry, col, w }));
}

function buildShoes(S, cfg, lod) {
  const acc = new MeshAcc(true);
  const style = cfg.shoeStyle;
  const upperC = cfg.shoeC, soleC = cfg.soleC, lace = [0.9, 0.9, 0.88];
  const seg = lod === 'high' ? 9 : lod === 'low' ? 5 : 6;
  for (const side of [-1, 1]) {
    const xc = side * S.hipX;
    const W = [[legBones(side)[1], 1]];
    const g = GROUND_Y;
    const s0 = acc.count;
    if (style === 'sandals') {
      const sole = [[0.082, g + 0.006, 0.027, 0.006], [0.04, g + 0.006, 0.035, 0.006], [-0.02, g + 0.006, 0.042, 0.006], [-0.10, g + 0.006, 0.045, 0.006], [-0.17, g + 0.006, 0.042, 0.006], [-0.222, g + 0.006, 0.030, 0.006]];
      tube(acc, footNodes(side, xc, sole, soleC, W), { seg, sq: 3, ref: [1, 0, 0], capStart: true, capEnd: true, uvScale: 1 });
      for (const [z, k] of [[-0.03, 1], [-0.115, 1]]) {
        tube(acc, [
          { p: [xc - 0.044, g + 0.009, z], rx: 0.0055, rz: 0.0035, col: upperC, w: W },
          { p: [xc - 0.030, g + 0.036 - (z < -0.1 ? 0.012 : 0), z], rx: 0.0055, rz: 0.0035, col: upperC, w: W },
          { p: [xc, g + 0.045 - (z < -0.1 ? 0.012 : 0), z], rx: 0.0055, rz: 0.0035, col: upperC, w: W },
          { p: [xc + 0.030, g + 0.036 - (z < -0.1 ? 0.012 : 0), z], rx: 0.0055, rz: 0.0035, col: upperC, w: W },
          { p: [xc + 0.044, g + 0.009, z], rx: 0.0055, rz: 0.0035, col: upperC, w: W }
        ], { seg: 4, ref: [0, 0, 1] });
      }
      tube(acc, [
        { p: [xc, g + 0.012, 0.075], rx: 0.020, rz: 0.006, col: upperC, w: W },
        { p: [xc, g + 0.050, 0.060], rx: 0.026, rz: 0.006, col: upperC, w: W }
      ], { seg: 5, ref: [1, 0, 0] });
    } else {
      const dress = style === 'dress', boots = style === 'boots';
      const soleH = dress ? 0.010 : boots ? 0.020 : 0.015;
      const soleRows = [[0.082, g + soleH, 0.027, soleH], [0.050, g + soleH, 0.035, soleH], [0.0, g + soleH, 0.041, soleH], [-0.06, g + soleH, 0.045, soleH], [-0.12, g + soleH, 0.0465, soleH], [-0.17, g + soleH, 0.042, soleH], [-0.205, g + soleH, 0.031, soleH], [dress ? -0.235 : -0.218, g + soleH, 0.014, soleH * 0.8]];
      tube(acc, footNodes(side, xc, soleRows, soleC, W), { seg, sq: 3, ref: [1, 0, 0], capStart: true, capEnd: true, uvScale: 1 });
      const base = g + soleH * 2;
      const tz = dress ? -0.232 : -0.208;
      const up = [
        [0.078, base + 0.034, 0.028, 0.036], [0.045, base + 0.042, 0.036, 0.046], [0.0, base + 0.048, 0.040, 0.050],
        [-0.05, base + 0.030, 0.042, 0.034], [-0.10, base + 0.020, 0.043, 0.026], [-0.15, base + 0.014, 0.040, 0.020],
        [-0.19, base + 0.009, dress ? 0.026 : 0.032, 0.015], [tz, base + 0.005, dress ? 0.010 : 0.018, 0.009]
      ];
      if (dress) { up[3][3] = 0.030; up[4][3] = 0.022; up[5][3] = 0.017; up[6][2] = 0.027; }
      tube(acc, footNodes(side, xc, up, upperC, W), { seg, sq: 2.6, ref: [1, 0, 0], capStart: true, capEnd: true, uvScale: 1 });
      // ankle collar / shaft
      const shaftTop = boots ? ANKLE_Y + 0.17 : ANKLE_Y + 0.012;
      const shaftBot = ANKLE_Y - 0.045;
      const shaftR = boots ? 0.047 : 0.0405;
      const collar = [];
      for (const y of stepList(shaftBot, shaftTop, 0.04)) {
        const t = smoothN(shaftBot, shaftTop, y);
        collar.push({ p: [xc, y, 0.006 + (boots ? 0.002 * t : 0)], rx: shaftR + (boots ? 0.002 * t : 0) + (!boots && y > ANKLE_Y ? 0.004 : 0), rz: shaftR + 0.003, col: boots ? mulRgb(upperC, 1.0) : (dress ? upperC : mulRgb(upperC, 0.9)), w: W });
      }
      tube(acc, collar, { seg, sq: 2.2, capStart: true, uvScale: 1 });
      if (!dress && !boots && lod !== 'low') {
        // toe cap + laces + heel tab
        ellipsoid(acc, [xc, base + 0.002, -0.178], [0.034, 0.017, 0.034], { rings: 3, seg: 7, col: soleC, w: W });
        for (let k = 0; k < (lod === 'high' ? 3 : 2); k++) boxGeo(acc, [xc, base + 0.046 - k * 0.0065, -0.03 - k * 0.033], [0.046, 0.004, 0.010], { col: lace, w: W, rot: [-0.55 + k * 0.1, 0, 0] });
        boxGeo(acc, [xc, base + 0.052, 0.074], [0.026, 0.020, 0.008], { col: mulRgb(upperC, 0.7), w: W });
      } else if (boots && lod !== 'low') {
        for (let k = 0; k < 4; k++) boxGeo(acc, [xc, base + 0.066 - k * 0.0075, -0.02 - k * 0.026], [0.040, 0.004, 0.008], { col: [0.12, 0.12, 0.12], w: W, rot: [-0.55, 0, 0] });
        boxGeo(acc, [xc, g + 0.012, 0.062], [0.050, 0.022, 0.035], { col: mulRgb(soleC, 0.8), w: W });
      }
    }
    acc.shade(s0, acc.count, (x, y, z) => 0.55 + 0.45 * smoothN(g, g + 0.05, y) * (0.85 + 0.15 * smoothN(-0.2, 0.0, z)));
  }
  return acc;
}

// bare foot (skin) for sandals
function buildBareFoot(acc, S, lod) {
  for (const side of [-1, 1]) {
    const xc = side * S.hipX;
    const W = [[legBones(side)[1], 1]];
    const g = GROUND_Y + 0.012;
    const rows = [[0.070, g + 0.030, 0.027, 0.032], [0.040, g + 0.034, 0.034, 0.038], [0.0, g + 0.038, 0.037, 0.040], [-0.06, g + 0.026, 0.041, 0.027], [-0.12, g + 0.019, 0.042, 0.019], [-0.17, g + 0.015, 0.040, 0.014], [-0.208, g + 0.011, 0.030, 0.011]];
    tube(acc, rows.map(([z, cy, rx, ry]) => ({ p: [xc, cy, z], rx, rz: ry, w: W })), { seg: 8, sq: 2.4, ref: [1, 0, 0], capStart: true, capEnd: true });
    // toes
    for (let k = 0; k < 5; k++) {
      const tx = xc + side * (-0.030 + k * 0.016) * -1;
      const len = k === 0 ? 0.030 : 0.022 - k * 0.0015;
      tube(acc, [
        { p: [tx, g + 0.012, -0.200], rx: 0.0085, rz: 0.0075, w: W },
        { p: [tx, g + 0.010, -0.200 - len], rx: 0.0070, rz: 0.0060, w: W }
      ], { seg: 5, ref: [1, 0, 0], capEnd: true });
    }
  }
}


// ---------------------------------------------------------------------------
//  Hair / hats / glasses: rigid, head-bone-local, geometry cached & shared.
//  Colours are baked into vertex colours so one material setup serves all.
// ---------------------------------------------------------------------------
let _hairTex = null;
let _hairBumpTex = null;
function _buildHairTextures() {
  if (_hairTex && _hairBumpTex) return;
  const W = 256, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const bc = document.createElement('canvas'); bc.width = W; bc.height = H;
  const ctx = c.getContext('2d');
  const bCtx = bc.getContext('2d');
  const img = ctx.createImageData(W, H);
  const bImg = bCtx.createImageData(W, H);
  const strand = [];
  const clump = [];
  for (let x = 0; x < W; x++) {
    const h1 = Math.sin(x * 12.9898) * 43758.5453;
    strand.push(0.62 + 0.38 * (h1 - Math.floor(h1)));
    const cx = Math.floor(x / 8);
    const h2 = Math.sin(cx * 91.7 + 4.3) * 43758.5453;
    clump.push(0.75 + 0.25 * (h2 - Math.floor(h2)));
  }
  const tau = Math.PI * 2;
  for (let y = 0; y < H; y++) {
    const vy = (y / H) * tau;
    const rootTip = 0.88 + 0.12 * Math.sin((y / H) * Math.PI);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const sx = (x / W) * tau;
      const wave = 0.08 * Math.sin(vy * 3 + Math.sin(sx * 6) * 1.4);
      const fine = 0.07 * Math.sin(sx * 48 + Math.sin(vy * 2) * 2.0);
      const val = (strand[x] * 0.55 + clump[x] * 0.45 + wave + fine) * rootTip;
      const v = Math.max(0, Math.min(255, Math.round(255 * (0.48 + 0.52 * val))));
      const bv = Math.max(0, Math.min(255, Math.round(128 + (val - 0.80) * 210)));
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
      bImg.data[i] = bImg.data[i + 1] = bImg.data[i + 2] = bv; bImg.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if ('colorSpace' in t && THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.userData = { shared: true };
  const bt = new THREE.CanvasTexture(bc);
  bt.wrapS = bt.wrapT = THREE.RepeatWrapping;
  bt.anisotropy = 4;
  bt.userData = { shared: true };
  _hairTex = t;
  _hairBumpTex = bt;
}
function getHairTexture() { _buildHairTextures(); return _hairTex; }
function getHairBumpTexture() { _buildHairTextures(); return _hairBumpTex; }

const HEAD_C = [0, 0.098, 0.005], HEAD_R = [0.081, 0.125, 0.100];
function headSurf(prof, phi, y, sec) {
  const e = 2 / 2.3;
  const [rx, zf, zb] = prof(y, sec);
  const s = Math.sin(phi), c = Math.cos(phi);
  return [rx * Math.sign(s) * Math.pow(Math.abs(s), e), c > 0 ? -zf * Math.pow(c, e) : zb * Math.pow(-c, e)];
}
function headNormal(x, y, z) {
  const nx = (x - HEAD_C[0]) / (HEAD_R[0] * HEAD_R[0]), ny = (y - HEAD_C[1]) / (HEAD_R[1] * HEAD_R[1]), nz = (z - HEAD_C[2]) / (HEAD_R[2] * HEAD_R[2]);
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}
const lumpN = (phi, y, f) => Math.sin(phi * f + y * 31) * Math.sin(phi * (f * 0.6) - y * 23 + 1.3);

// hairline helper: a = |phi| (0 front .. PI back)
function hairlineFn(front, temple, side, ear, back, nape) {
  const p = makeProfile([[0, front], [0.5, front - 0.002], [0.95, temple], [1.22, side], [1.48, ear], [2.0, ear - 0.006], [2.5, back], [Math.PI, nape]]);
  return (phi) => p(Math.abs(phi))[0];
}

// scalp shell: grid from the hairline (s=0) up to the crown (s=1)
function scalpShell(acc, S, o) {
  const prof = headProfile(S.shape);
  const N = o.N || 24, M = o.M || 7;
  const yCrown = 0.2175;
  const sec = [];
  const ids = [];
  const start = acc.count;
  for (let j = 0; j <= M; j++) {
    const s = j / M;
    const row = [];
    for (let k = 0; k <= N; k++) {
      const phi = -Math.PI + (2 * Math.PI * k) / N;
      const yl = o.hl(phi);
      const yt = o.top ? o.top(phi) : yCrown;
      const y = yl + (yt - yl) * s;
      const [x0, z0] = headSurf(prof, phi, Math.min(y, yCrown - 0.001), sec);
      const n = headNormal(x0, y, z0);
      let t = o.thick(phi, s, y, x0);
      if (o.lump) t += o.lump * lumpN(phi, y, o.lumpF || 9) * smoothN(0, 0.3, s);
      if (!o.top && j === M) t = 0;
      const col = o.colFn ? o.colFn(phi, s, y) : o.col;
      const sh = 0.80 + 0.20 * smoothN(0, 0.5, s);
      const crown = !o.top && j === M;
      row.push(acc.vert(crown ? 0 : x0 + n[0] * t, crown ? y + .008 : y + n[1] * t, crown ? 0 : z0 + n[2] * t, (k / N) * 2, s * 1.2, col[0] * sh, col[1] * sh, col[2] * sh));
    }
    ids.push(row);
    acc.seams.push([row[0], row[N]]);
  }
  for (let j = 0; j < M; j++) for (let k = 0; k < N; k++) {
    const a = ids[j][k], b = ids[j][k + 1], c = ids[j + 1][k], d = ids[j + 1][k + 1];
    acc.tri(a, c, b); acc.tri(b, c, d);
  }
  return { start, end: acc.count };
}

// open curtain of hair hanging from the head (bob / long)
function hairCurtain(acc, S, o) {
  const prof = headProfile(S.shape);
  const sec = [];
  const nodes = [];
  const n = o.rings || 9;
  for (let i = 0; i <= n; i++) {
    const y = mixN(o.yTop, o.yBot, i / n);
    const ye = Math.max(y, 0.075);
    const [rx, zf, zb] = prof(Math.min(ye, 0.17), sec);
    const t = smoothN(o.yTop, o.yBot, y);
    const base = o.off + (o.flare || 0) * t + (o.curl ? o.curl * Math.sin(t * Math.PI) : 0);
    const spread = (o.spread || 0) * smoothN(0.04, -0.15, y);
    const back = (o.back || 0) * smoothN(0.05, -0.12, y);
    const sway = (o.sway || 0) * Math.sin(y * 28) * t;
    const fall = o.fall ? o.fall(y) : 1;
    nodes.push({
      p: [sway, y, (zb - zf) / 2 + back],
      rx: (rx + base + spread) * fall, rz: ((zf + zb) / 2 + base) * (1 - (o.slim || 0) * t),
      col: mulRgb(o.col, 0.85 + 0.15 * (1 - t))
    });
  }
  return tube(acc, nodes, {
    seg: o.seg || 12, arc: o.arc || [-0.3, Math.PI + 0.3], ref: [1, 0, 0], flip: true,
    uvFn: (x, y, z, j) => [(j / (o.seg || 12)) * 2, (o.yTop - y) * 6]
  });
}

function hairLock(acc, pts, w0, w1, th, col, o = {}) {
  const n = pts.length;
  const nodes = pts.map((p, i) => {
    const t = i / (n - 1);
    return { p, rx: mixN(w0, w1, Math.pow(t, 0.8)), rz: mixN(th, th * 0.35, t), col: mulRgb(col, 0.9 + 0.1 * (1 - t)) };
  });
  return tube(acc, nodes, { seg: o.seg || 6, ref: o.ref || [1, 0, 0], capEnd: true, uvFn: (x, y, z, j, i) => [j / 6, i * 0.25] });
}

function buildHairAcc(style, S, hairHex, bandHex, lod) {
  const acc = new MeshAcc(false);
  const hc = rgbOf(hairHex), bc = rgbOf(bandHex);
  const f = S.shape === 'f';
  const hq = lod === 'high' ? 1.25 : lod === 'low' ? 0.7 : 1;
  const N = Math.round(26 * hq), M = Math.round(7 * hq);
  const base = { N, M, col: hc };
  const crownPt = (phi, y) => { const [x, z] = headSurf(headProfile(S.shape), phi, y, []); return [x, y, z]; };
  switch (style) {
    case 'buzz':
      scalpShell(acc, S, { ...base, col: mixRgb(hc, [0.45, 0.35, 0.3], 0.35), hl: hairlineFn(0.146, 0.130, 0.116, 0.126, 0.096, 0.085), thick: () => 0.0042 });
      break;
    case 'fade':
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.152, 0.135, 0.112, 0.126, 0.095, 0.085), thick: (phi, s, y) => mixN(0.0035, 0.016, smoothN(0.14, 0.18, y)) + 0.004 * s, lump: 0.002 });
      break;
    case 'parted':
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.150, 0.132, 0.108, 0.122, 0.088, 0.072), thick: (phi, s, y, x) => 0.012 + 0.005 * s + 0.008 * smoothN(-0.02, 0.06, x) * smoothN(0.10, 0.17, y) * smoothN(0.1, 0.0, Math.abs(phi) - 0.9), lump: 0.0025 });
      break;
    case 'pompadour':
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.150, 0.132, 0.112, 0.124, 0.090, 0.075), thick: (phi, s, y) => 0.011 + 0.006 * s + 0.020 * gaussN(Math.abs(phi), 0.55) * smoothN(0.12, 0.2, y), lump: 0.0022 });
      ellipsoid(acc, [0, 0.188, -0.040], [0.046, 0.030, 0.058], { rings: 5, seg: 10, axis: [0, 1, -0.35], col: mulRgb(hc, 1.02) });
      break;
    case 'spiky': {
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.150, 0.132, 0.110, 0.122, 0.090, 0.074), thick: (phi, s) => 0.011 + 0.004 * s });
      const sp = [[0, 0.20, -0.7], [0.5, 0.19, -0.55], [-0.5, 0.19, -0.55], [1.15, 0.17, -0.35], [-1.15, 0.17, -0.35], [0.8, 0.20, 0.5], [-0.8, 0.20, 0.5], [0, 0.205, 0.2], [2.1, 0.17, 0.3], [-2.1, 0.17, 0.3]];
      for (const [phi, y, tilt] of sp) {
        const p0 = crownPt(phi, y); const n = headNormal(p0[0], p0[1], p0[2]);
        const dir = [n[0] + Math.sin(phi) * 0.15, n[1] + 0.3, n[2] + (tilt > 0 ? 0.3 : -0.35)]; const dl = Math.hypot(...dir);
        const L = 0.062;
        const nodes = [0, 0.5, 1].map((t) => ({ p: [p0[0] + (dir[0] / dl) * L * t, p0[1] + (dir[1] / dl) * L * t, p0[2] + (dir[2] / dl) * L * t], rx: 0.0155 * (1 - t * 0.9) + 0.001, rz: 0.0145 * (1 - t * 0.9) + 0.001, col: mulRgb(hc, 0.96 + 0.1 * t) }));
        tube(acc, nodes, { seg: 6, ref: [1, 0, 0], capEnd: true, uvFn: (x, y, z, j, i) => [j / 6, i * 0.3] });
      }
      break;
    }
    case 'curly':
      scalpShell(acc, S, { ...base, N: Math.round(30 * hq), M: Math.round(9 * hq), hl: hairlineFn(0.152, 0.134, 0.118, 0.128, 0.092, 0.078), thick: (phi, s, y) => 0.020 + 0.006 * s, lump: 0.0105, lumpF: 11 });
      break;
    case 'afro':
      scalpShell(acc, S, { ...base, N: Math.round(30 * hq), M: Math.round(9 * hq), hl: hairlineFn(0.150, 0.138, 0.128, 0.134, 0.104, 0.098), thick: (phi, s, y) => 0.036 + 0.020 * smoothN(0.1, 0.9, s), lump: 0.007, lumpF: 10 });
      break;
    case 'mohawk': {
      scalpShell(acc, S, { ...base, col: mixRgb(hc, [0.18, 0.14, 0.12], 0.7), hl: hairlineFn(0.150, 0.136, 0.122, 0.128, 0.100, 0.090), thick: () => 0.0022, N: 20, M: 5 });
      const prof = headProfile(S.shape), sec = [];
      const path = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const y = t < 0.5 ? mixN(0.152, 0.2175, t / 0.5) : mixN(0.2175, 0.100, (t - 0.5) / 0.5);
        const [, zf, zb] = prof(Math.min(y, 0.2165), sec);
        const z = t < 0.5 ? -zf : zb;
        const n = headNormal(0, y, z);
        const h = 0.020 + 0.040 * Math.pow(Math.sin(Math.PI * t), 0.7);
        path.push({ p: [0, y + n[1] * (h * 0.45), z + n[2] * (h * 0.45)], rx: 0.0095, rz: h * 0.5, col: mulRgb(hc, 0.9 + 0.15 * Math.sin(Math.PI * t)), u: [1, 0, 0] });
      }
      tube(acc, path, { seg: 8, sq: 2.6, capStart: true, capEnd: true, uvFn: (x, y, z, j, i) => [j / 8, i * 0.2] });
      break;
    }
    case 'bob':
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.151, 0.134, 0.108, 0.120, 0.070, 0.050), thick: (phi, s) => 0.013 + 0.005 * s, lump: 0.0015 });
      hairCurtain(acc, S, { col: hc, yTop: 0.150, yBot: 0.008, off: 0.0125, flare: 0.012, curl: -0.006, spread: 0, slim: 0, seg: Math.round(14 * hq), arc: [-0.32, Math.PI + 0.32], rings: 8 });
      // side-swept fringe
      hairLock(acc, [[-0.040, 0.160, -0.086], [0.0, 0.163, -0.092], [0.045, 0.150, -0.088], [0.075, 0.125, -0.070]], 0.026, 0.010, 0.006, hc, { seg: 6 });
      break;
    case 'long':
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.152, 0.134, 0.108, 0.120, 0.060, 0.030), thick: (phi, s) => 0.013 + 0.005 * s, lump: 0.0015 });
      hairCurtain(acc, S, { col: hc, yTop: 0.150, yBot: -0.30, off: 0.0125, flare: 0.006, spread: 0.014, back: 0.050, slim: 0.12, sway: 0.0, seg: Math.round(16 * hq), arc: [-0.62, Math.PI + 0.62], rings: 14, fall: (y) => 1 - 0.18 * smoothN(-0.15, -0.30, y) });
      for (const sd of [-1, 1]) {
        const ln = [[sd * 0.069, 0.155, -0.024], [sd * 0.082, 0.085, -0.004], [sd * 0.094, 0.01, -0.030], [sd * 0.112, -0.07, -0.050], [sd * 0.122, -0.15, -0.066], [sd * 0.124, -0.23, -0.074]];
        const nd = ln.map((p, i) => ({ p, rx: mixN(0.021, 0.009, i / 5), rz: 0.0085, col: mulRgb(hc, 0.92 + 0.08 * (1 - i / 4)), u: [0.9, 0, sd * -0.4] }));
        tube(acc, nd, { seg: 6, sq: 2.6, ref: [1, 0, 0], capEnd: true, uvFn: (x, y, z, j, i) => [j / 6, i * 0.25] });
      }
      hairLock(acc, [[-0.030, 0.162, -0.088], [0.012, 0.166, -0.092], [0.050, 0.150, -0.086], [0.078, 0.120, -0.066]], 0.026, 0.010, 0.006, hc, { seg: 6 });
      break;
    case 'ponytail': {
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.151, 0.133, 0.110, 0.122, 0.086, 0.070), thick: (phi, s) => 0.012 + 0.004 * s });
      const pts = [[0, 0.150, 0.098], [0, 0.150, 0.130], [0, 0.130, 0.158], [0.004, 0.080, 0.170], [-0.004, 0.020, 0.162], [0, -0.030, 0.150]];
      const rs = [0.026, 0.030, 0.029, 0.025, 0.017, 0.006];
      tube(acc, pts.map((p, i) => ({ p, rx: rs[i], rz: rs[i] * 0.95, col: mulRgb(hc, 0.92 + 0.1 * (i / 5)) })), { seg: 8, ref: [1, 0, 0], capEnd: true, uvFn: (x, y, z, j, i) => [j / 8, i * 0.3] });
      tube(acc, [{ p: [0, 0.150, 0.108], rx: 0.029, rz: 0.029, col: bc }, { p: [0, 0.150, 0.124], rx: 0.0295, rz: 0.0295, col: bc }], { seg: 8, ref: [1, 0, 0], uvFn: () => [0.5, 0.5], capStart: true, capEnd: true });
      break;
    }
    case 'pigtails': {
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.150, 0.133, 0.112, 0.122, 0.090, 0.075), thick: (phi, s) => 0.012 + 0.004 * s });
      for (const sd of [-1, 1]) {
        const pts = [[sd * 0.078, 0.135, 0.030], [sd * 0.104, 0.105, 0.036], [sd * 0.116, 0.045, 0.042], [sd * 0.114, -0.020, 0.048], [sd * 0.110, -0.062, 0.050]];
        const rs = [0.020, 0.024, 0.022, 0.017, 0.006];
        tube(acc, pts.map((p, i) => ({ p, rx: rs[i], rz: rs[i], col: hc })), { seg: 7, ref: [0, 0, 1], capEnd: true, uvFn: (x, y, z, j, i) => [j / 7, i * 0.3] });
        tube(acc, [{ p: [sd * 0.088, 0.125, 0.032], rx: 0.0225, rz: 0.0225, col: bc }, { p: [sd * 0.098, 0.115, 0.034], rx: 0.0235, rz: 0.0235, col: bc }], { seg: 7, ref: [0, 0, 1], uvFn: () => [0.5, 0.5], capStart: true, capEnd: true });
      }
      break;
    }
    case 'bun':
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.151, 0.133, 0.110, 0.122, 0.088, 0.072), thick: (phi, s) => 0.012 + 0.004 * s });
      ellipsoid(acc, [0, 0.200, 0.056], [0.046, 0.042, 0.046], { rings: 6, seg: 10, axis: [0, 1, 0.3], col: hc });
      tube(acc, [{ p: [0, 0.168, 0.058], rx: 0.044, rz: 0.044, col: bc }, { p: [0, 0.178, 0.058], rx: 0.0455, rz: 0.0455, col: bc }], { seg: 10, ref: [1, 0, 0], uvFn: () => [0.5, 0.5], capStart: true, capEnd: true });
      break;
    case 'balding':
      scalpShell(acc, S, {
        ...base, M: 4, hl: hairlineFn(0.134, 0.118, 0.108, 0.120, 0.082, 0.066), top: (phi) => { const a = Math.abs(phi); return mixN(0.1345, 0.150, smoothN(0.8, 1.6, a)) - 0.0 * a + (a < 0.8 ? 0.0 : 0); },
        thick: (phi, s) => 0.007 * (Math.abs(phi) > 0.75 ? 1 : 0.2)
      });
      break;
    case 'short':
    default:
      scalpShell(acc, S, { ...base, hl: hairlineFn(0.150, 0.132, 0.108, 0.122, 0.088, 0.072), thick: (phi, s) => 0.011 + 0.005 * s, lump: 0.0025 });
      // textured fringe
      if (lod !== 'low') {
        hairLock(acc, [[-0.036, 0.175, -0.078], [0.0, 0.172, -0.090], [0.040, 0.165, -0.086]], 0.022, 0.012, 0.008, hc, { seg: 5 });
      }
      break;
  }
  return acc;
}

const _hairGeoCache = new Map();
function getHairGeo(style, S, hairHex, bandHex, lod) {
  const key = [style, S.shape, S.headScale, hairHex, bandHex, lod].join('|');
  let g = _hairGeoCache.get(key);
  if (!g) {
    const acc = buildHairAcc(style, S, hairHex, bandHex, lod);
    if (S.headScale !== 1) acc.mapVerts(0, acc.count, (x, y, z) => [x * S.headScale, y * S.headScale, z * S.headScale]);
    g = acc.build();
    g.userData.shared = true;
    _hairGeoCache.set(key, g);
  }
  return g;
}

function makeHairMat() {
  // Keep the strand bump, but exclude hair from the outdoor wet-surface shader.
  const m = makeMat(0xffffff, { characterSurface: true, flatShading: false, roughness: 0.82, metalness: 0 });
  m.vertexColors = true;
  m.side = THREE.DoubleSide;
  m.map = getHairTexture();
  m.bumpMap = getHairBumpTexture();
  m.bumpScale = 0.015;
  chainMaterialHook(m, 'charHairV3', hairOnBeforeCompile);
  m.needsUpdate = true;
  return m;
}

// ---------------------------------------------------------------------------
//  Hats (rigid)
// ---------------------------------------------------------------------------
function buildHatAcc(type, S, c, trim) {
  const acc = new MeshAcc(false);
  const prof = headProfile(S.shape), sec = [];
  const hc = rgbOf(c), tc = rgbOf(trim);
  const ringAt = (y, off, col, cz = 0, yy) => { const [rx, zf, zb] = prof(Math.min(y, 0.2), sec); return { p: [0, yy === undefined ? y : yy, (zb - zf) / 2 + cz], rx: rx + off, rz: (zf + zb) / 2 + off, col }; };
  if (type === 'cap') {
    scalpShell(acc, S, { N: 26, M: 7, col: hc, hl: hairlineFn(0.134, 0.126, 0.118, 0.118, 0.110, 0.108), thick: (phi, s) => 0.020 + 0.006 * Math.sin(Math.min(1, s * 2) * Math.PI * 0.5) });
    // visor
    for (const flip of [false, true]) {
      patch(acc, 3, 14, (rv, cv) => {
        const phi = mixN(-1.05, 1.05, cv);
        const [x, z] = headSurf(prof, phi, 0.128, sec);
        const out = 0.020 + rv * 0.085 * (1 - 0.35 * Math.pow(Math.abs(cv - 0.5) * 2, 2));
        const nx = x / (Math.hypot(x, z) || 1), nz = z / (Math.hypot(x, z) || 1);
        return [x + nx * out, 0.128 - 0.016 * rv - (flip ? 0.003 : 0), z + nz * out];
      }, { flip, col: mulRgb(hc, 0.95) });
    }
    ellipsoid(acc, [0, 0.2185, 0.0], [0.012, 0.008, 0.012], { rings: 3, seg: 6, col: tc });
  } else if (type === 'beanie') {
    scalpShell(acc, S, { N: 26, M: 7, col: hc, hl: hairlineFn(0.108, 0.108, 0.108, 0.112, 0.100, 0.100), thick: (phi, s) => 0.022 + 0.008 * s, lump: 0.0012, lumpF: 22 });
    tube(acc, [ringAt(0.104, 0.027, tc), ringAt(0.118, 0.030, tc), ringAt(0.140, 0.030, tc), ringAt(0.150, 0.0275, tc)], { seg: 26, sq: 2.3, uvFn: (x, y, z, j) => [j / 13, y * 8], capStart: true });
    ellipsoid(acc, [0, 0.228, 0.0], [0.016, 0.014, 0.016], { rings: 4, seg: 8, col: tc });
  } else if (type === 'fedora') {
    const nodes = [];
    for (const [r, y, k] of [[0.0, 0.146, 0], [0.078, 0.147, 1], [0.108, 0.150, 2], [0.132, 0.157, 3], [0.141, 0.161, 4]]) {
      const [rx, zf, zb] = prof(0.12, sec);
      nodes.push({ p: [0, y, (zb - zf) / 2], rx: rx + r, rz: (zf + zb) / 2 + r * 1.06, col: hc });
    }
    tube(acc, nodes, { seg: 28, sq: 2.1, uvFn: (x, y, z, j) => [j / 14, 0.5], capStart: [0, 0.140, 0.0] });
    for (const flip of [true]) tube(acc, nodes.slice().reverse().map((n) => ({ ...n, p: [n.p[0], n.p[1] - 0.003, n.p[2]], col: mulRgb(hc, 0.85) })), { seg: 28, sq: 2.1, flip: false, uvFn: () => [0.5, 0.5] });
    tube(acc, [ringAt(0.150, 0.0125, hc), ringAt(0.172, 0.0100, hc), ringAt(0.200, 0.0125, hc), ringAt(0.226, 0.0100, mulRgb(hc, 1.02)), ringAt(0.232, 0.0040, hc)], { seg: 26, sq: 2.1, uvFn: (x, y, z, j) => [j / 13, y * 8], capEnd: true });
    tube(acc, [ringAt(0.152, 0.0145, tc), ringAt(0.172, 0.0145, tc)], { seg: 26, sq: 2.1, uvFn: () => [0.5, 0.5] });
  } else if (type === 'police_hat') {
    const crown = [];
    for (const [y, o] of [[0.120, 0.014], [0.132, 0.019], [0.150, 0.030], [0.176, 0.040], [0.206, 0.046], [0.228, 0.050], [0.2335, 0.044], [0.2345, 0.0]]) crown.push(ringAt(Math.min(y, 0.2), o, hc, 0.002, y));
    tube(acc, crown, { seg: 28, sq: 2.2, uvFn: (x, y, z, j) => [j / 14, y * 8], capEnd: true });
    tube(acc, [ringAt(0.124, 0.0155, mulRgb(hc, 0.55)), ringAt(0.140, 0.0205, mulRgb(hc, 0.55))], { seg: 28, sq: 2.2, uvFn: () => [0.5, 0.5] });
    for (const flip of [false, true]) {
      patch(acc, 3, 12, (rv, cv) => {
        const phi = mixN(-0.95, 0.95, cv);
        const [x, z] = headSurf(prof, phi, 0.125, sec);
        const out = 0.018 + rv * 0.075 * (1 - 0.25 * Math.pow(Math.abs(cv - 0.5) * 2, 2));
        const l = Math.hypot(x, z) || 1;
        return [x + (x / l) * out, 0.128 - 0.018 * rv - (flip ? 0.003 : 0), z + (z / l) * out];
      }, { flip, col: [0.02, 0.02, 0.03] });
    }
    boxGeo(acc, [0, 0.152, -0.118], [0.030, 0.034, 0.010], { col: tc });
  }
  return acc;
}
function buildHatMeshNew(type, S, hatHex, trimHex) {
  const group = new THREE.Group();
  group.name = 'characterHat';
  if (!type || type === 'none') return group;
  const acc = buildHatAcc(type, S, hatHex, trimHex);
  if (!acc.count) return group;
  if (S.headScale !== 1) acc.mapVerts(0, acc.count, (x, y, z) => [x * S.headScale, y * S.headScale, z * S.headScale]);
  const geo = acc.build();
  const mat = makeCharClothMat();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  group.add(mesh);
  return group;
}

// ---------------------------------------------------------------------------
//  Glasses (rigid)
// ---------------------------------------------------------------------------
function buildGlassesMeshNew(type, S) {
  const t = String(type).toLowerCase();
  const sun = t === 'sunglasses' || t === 'shades';
  const group = new THREE.Group();
  group.name = 'characterGlasses';
  const F = FACE[S.shape];
  const hs = S.headScale;
  const frame = new MeshAcc(false), lens = new MeshAcc(false);
  const fc = sun ? [0.02, 0.02, 0.025] : [0.05, 0.05, 0.06];
  const zl = -0.0925;
  for (const sd of [-1, 1]) {
    const cx = sd * (F.eyeX + 0.0015), cy = F.eyeY + 0.0015;
    const rx = sun ? 0.0285 : 0.0265, ry = sun ? 0.0225 : 0.0205;
    const ring = [];
    const n = 18;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry * (Math.sin(a) < 0 ? 0.95 : 1);
      ring.push({ p: [x, y, zl + 0.0075 * (Math.abs(x) - F.eyeX) / 0.03], rx: 0.0017, rz: 0.0017, col: fc });
    }
    tube(acc2(frame), ring, { seg: 4, ref: [0, 0, 1] });
    // lens fan
    const ci = lens.vert(cx, cy, zl + 0.0005, 0.5, 0.5, 1, 1, 1);
    const ids = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; ids.push(lens.vert(cx + Math.cos(a) * (rx - 0.0008), cy + Math.sin(a) * (ry - 0.0008), zl + 0.0005, 0.5, 0.5, 1, 1, 1)); }
    for (let i = 0; i < n; i++) { const a = ids[i], b = ids[(i + 1) % n]; lens.tri(ci, b, a); lens.tri(ci, a, b); }
    // temple arm
    tube(acc2(frame), [
      { p: [sd * (F.eyeX + rx), cy + 0.004, zl + 0.004], rx: 0.0015, rz: 0.0015, col: fc },
      { p: [sd * 0.0795, cy + 0.004, zl + 0.040], rx: 0.0015, rz: 0.0015, col: fc },
      { p: [sd * 0.0835, cy + 0.003, 0.012], rx: 0.0015, rz: 0.0015, col: fc },
      { p: [sd * 0.0845, cy - 0.012, 0.020], rx: 0.0016, rz: 0.0016, col: fc }
    ], { seg: 4, ref: [0, 1, 0] });
  }
  tube(acc2(frame), [
    { p: [-F.eyeX + 0.0255, F.eyeY + 0.008, zl + 0.001], rx: 0.0016, rz: 0.0016, col: fc },
    { p: [0, F.eyeY + 0.010, zl - 0.002], rx: 0.0016, rz: 0.0016, col: fc },
    { p: [F.eyeX - 0.0255, F.eyeY + 0.008, zl + 0.001], rx: 0.0016, rz: 0.0016, col: fc }
  ], { seg: 4, ref: [0, 0, 1] });
  const scale = (a) => { if (hs !== 1) a.mapVerts(0, a.count, (x, y, z) => [x * hs, y * hs, z * hs]); return a.build(); };
  const fm = new THREE.Mesh(scale(frame), (() => { const m = makeMat(0xffffff); m.vertexColors = true; m.flatShading = false; m.roughness = 0.4; return m; })());
  const lm = new THREE.Mesh(scale(lens), sun
    ? new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.12, metalness: 0.3, transparent: true, opacity: 0.88 })
    : new THREE.MeshStandardMaterial({ color: 0xcfe8ff, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.22, depthWrite: false }));
  fm.castShadow = false; lm.castShadow = false;
  group.add(fm, lm);
  return group;
}
function acc2(a) { return a; }


// ---------------------------------------------------------------------------
//  Public builders
// ---------------------------------------------------------------------------
const _skinGeoCache = new Map();
const _clothGeoCache = new Map();
const _shoeGeoCache = new Map();
const MAX_GEO_CACHE = 200;
const _shoeSole = { sneakers: 0xf8fafc, boots: 0x1c1917, dress: 0x0c0a09, sandals: 0x57534e };

function torsoSurfZ(P, y, x, sign, off) {
  const [rx, zf, zb] = P.torso(y, []);
  const q = Math.pow(clampN(Math.abs(x) / (rx + off), 0, 0.99), 2.3);
  const rz = (zf + zb) / 2 + off, cz = (zb - zf) / 2;
  return cz + sign * rz * Math.pow(1 - q, 1 / 2.3);
}

function buildBackpackMesh(S, P, packHex, child) {
  const acc = new MeshAcc(false);
  const pc = rgbOf(packHex);
  const k = child ? 0.86 : 1;
  const zBack = torsoSurfZ(P, 0.32, 0, 1, 0.012);
  const nodes = [];
  for (const [y, s] of [[0.14, 0.85], [0.17, 1.0], [0.40, 1.0], [0.46, 0.86]]) nodes.push({ p: [0, y, zBack + 0.052 * k], rx: 0.108 * k * s, rz: 0.052 * k, col: pc });
  tube(acc, nodes, { seg: 12, sq: 4, ref: [1, 0, 0], capStart: true, capEnd: true, uvScale: 1.3 });
  tube(acc, [{ p: [0, 0.16, zBack + 0.104 * k], rx: 0.082 * k, rz: 0.020 * k, col: mulRgb(pc, 0.86) }, { p: [0, 0.32, zBack + 0.104 * k], rx: 0.082 * k, rz: 0.020 * k, col: mulRgb(pc, 0.86) }], { seg: 10, sq: 4, ref: [1, 0, 0], capStart: true, capEnd: true, uvScale: 1.3 });
  for (const sd of [-1, 1]) {
    const x = 0.082 * (S.gender === 'f' ? 0.9 : 1);
    const pts = [[0.42, 1, zBack + 0.01], [0.5, 1, null], [0.46, -1, null], [0.36, -1, null], [0.28, -1, null]];
    const path = [
      [sd * x, 0.43, torsoSurfZ(P, 0.43, x, 1, 0.014)], [sd * (x + 0.002), 0.527, 0.0],
      [sd * x, 0.47, torsoSurfZ(P, 0.47, x, -1, 0.014)], [sd * (x - 0.004), 0.36, torsoSurfZ(P, 0.36, x, -1, 0.016)], [sd * (x - 0.006), 0.27, torsoSurfZ(P, 0.27, x, -1, 0.012)]
    ];
    tube(acc, path.map((p) => ({ p, rx: 0.0185, rz: 0.0055, col: mulRgb(pc, 0.7) })), { seg: 6, ref: [1, 0, 0], capStart: true, capEnd: true, uvScale: 1.3 });
  }
  return acc;
}

export function buildHairMesh(options = {}) {
  let style = String(options.hairstyle || 'short').toLowerCase();
  const group = new THREE.Group();
  group.name = 'characterHair';
  if (style === 'none' || style === 'bald') return group;
  if (style === 'cap') style = 'short';
  const age = resolveAgeCategory(options.age);
  const S = resolveBodyShape({ gender: options.gender, hairstyle: style, build: 'average' }, age);
  const hairHex = toHex(options.hairColor, 0x0f172a);
  const bandHex = toHex(options.bandColor, 0x1f2937);
  const geo = getHairGeo(style, S, hairHex, bandHex, options.lod || 'medium');
  const mesh = new THREE.Mesh(geo, options.hairMat || makeHairMat());
  mesh.castShadow = true;
  group.add(mesh);
  return group;
}
function buildHatMesh(hatType, options = {}) {
  const S = resolveBodyShape({ gender: options.gender, build: 'average' }, resolveAgeCategory(options.age));
  return buildHatMeshNew(String(hatType || 'none').toLowerCase(), S, toHex(options.hatColor, 0x1e293b), toHex(options.hatTrimColor, 0xfacc15));
}

export function buildCharacterRig(params = {}) {
  const presetKey = params.outfit ? String(params.outfit).toLowerCase() : null;
  const preset = (presetKey && OUTFIT_PRESETS[presetKey]) ? OUTFIT_PRESETS[presetKey] : {};
  const cfg = { ...preset, ...params };

  const age = resolveAgeCategory(cfg.age);
  const defaultHeightByAge = { child: 1.24, teen: 1.62, adult: 1.75, senior: 1.67 };
  const height = (typeof cfg.height === 'number' && Number.isFinite(cfg.height))
    ? THREE.MathUtils.clamp(cfg.height, 0.95, 2.25)
    : defaultHeightByAge[age];
  const heightScale = (typeof cfg.heightScale === 'number' && Number.isFinite(cfg.heightScale))
    ? cfg.heightScale
    : height / 1.75;

  const skinColor = toHex(cfg.skinColor ?? cfg.skin, 0xe2a87e);
  const defaultHairHex = age === 'senior' ? 0xd1d5db : toHex(cfg.accentColor, 0x0f172a);
  const hairColor = toHex(cfg.hairColor, defaultHairHex);
  const irisColor = toHex(cfg.irisColor, 0x1e40af);
  const bodyColor = toHex(cfg.bodyColor ?? cfg.shirtColor, 0x1e293b);
  const undershirtColor = toHex(cfg.undershirtColor, 0xf8fafc);
  const accentColor = toHex(cfg.accentColor ?? cfg.pantsColor, 0x0f172a);
  const cuffColor = toHex(cfg.cuffColor, 0x334155);
  const shoeStyle = String(cfg.shoeStyle || 'sneakers').toLowerCase();
  const shoeColor = toHex(cfg.shoeColor, 0x0f172a);
  const soleColor = toHex(cfg.soleColor, _shoeSole[shoeStyle] ?? 0xf8fafc);
  const tieColor = toHex(cfg.tieColor, 0xb91c1c);
  const topStyle = String(cfg.topStyle || 'longsleeve').toLowerCase();
  const bottomStyle = String(cfg.bottomStyle || 'pants').toLowerCase();
  let hairstyle = String(cfg.hairstyle || 'short').toLowerCase();
  const hat = String(cfg.hat || 'none').toLowerCase();
  const glasses = cfg.glasses || false;
  const lod = ['high', 'medium', 'low'].includes(cfg.lod) ? cfg.lod : 'medium';

  // The exported library has three bodies. Age still controls scale and face
  // atlas, while clothes, hair, accessories and colors remain independent.
  const gender = resolveGender(cfg);
  const bodyType = age === 'child' ? 'kid' : gender === 'f' ? 'woman' : 'man';
  const originalShape = resolveBodyShape(cfg, age);
  const S = resolveBodyShape({
    gender: bodyType === 'woman' ? 'female' : 'male',
    build: bodyType === 'man' ? 'athletic' : 'average'
  }, bodyType === 'kid' ? 'child' : 'adult');
  S.tex = originalShape.tex;
  const P = makeBodyProfiles(S);
  const cover = resolveCoverage(topStyle, bottomStyle, shoeStyle);

  // ---- geometry (skin & hair are cached/shared; clothes + shoes are built per character)
  const buildGeos = (lv) => {
    const skinKey = [S.key, S.headScale, S.shoulderX.toFixed(3), lv, cover.armFrom, cover.torsoFrom, cover.legFrom, cover.barefoot].join('|');
    let skinG = _skinGeoCache.get(skinKey);
    if (!skinG) {
      const acc = buildBodySkin(S, P, cover, lv);
      if (cover.barefoot) buildBareFoot(acc, S, lv);
      skinG = acc.build();
      skinG.userData.shared = true;
      _skinGeoCache.set(skinKey, skinG);
    }
    const beltHex = toHex(cfg.beltColor, 0x18181b);
    const buckleHex = toHex(cfg.buckleColor, 0xcbd5e1);
    const clothKey = [S.key, topStyle, bottomStyle, bodyColor, undershirtColor, accentColor, cuffColor, beltHex, buckleHex, tieColor, lv].join('|');
    let clothG = _clothGeoCache.get(clothKey);
    if (!clothG) {
      clothG = buildClothing(S, P, {
        topStyle, bottomStyle, cover,
        bodyC: rgbOf(bodyColor), undershirtC: rgbOf(undershirtColor), pantsC: rgbOf(accentColor), cuffC: rgbOf(cuffColor),
        beltC: rgbOf(beltHex), buckleC: rgbOf(buckleHex), tieC: rgbOf(tieColor)
      }, lv).build();
      if (_clothGeoCache.size < MAX_GEO_CACHE) {
        clothG.userData.shared = true;
        _clothGeoCache.set(clothKey, clothG);
      }
    }
    const shoeKey = [S.key, shoeStyle, shoeColor, soleColor, lv].join('|');
    let shoeG = _shoeGeoCache.get(shoeKey);
    if (!shoeG) {
      shoeG = buildShoes(S, { shoeStyle, shoeC: rgbOf(shoeColor), soleC: rgbOf(soleColor) }, lv).build();
      if (_shoeGeoCache.size < MAX_GEO_CACHE) {
        shoeG.userData.shared = true;
        _shoeGeoCache.set(shoeKey, shoeG);
      }
    }
    return { skinG, clothG, shoeG };
  };
  const { skinG: skinGeo, clothG: clothGeo, shoeG: shoeGeo } = buildGeos(lod);

  const faceSeed = String(cfg.id ?? cfg.name ?? [skinColor, hairColor, irisColor].join('-'));
  let faceHash = 0;
  for (const c of faceSeed) faceHash = (faceHash * 31 + c.charCodeAt(0)) | 0;
  const faceVariant = (Math.abs(faceHash) % 5) - 2;
  // ---- materials (per character, so game code can tint/flash one person safely)
  const skinMat = makeBodySkinMat(skinColor, getFaceAtlas(S.tex, irisColor, lod, faceVariant), cfg.skinMat);
  const clothMat = makeCharClothMat();
  const shoeMat = makeMat(0xffffff);
  shoeMat.vertexColors = true; shoeMat.flatShading = false;
  shoeMat.roughness = shoeStyle === 'dress' ? 0.32 : shoeStyle === 'boots' ? 0.55 : 0.7;

  // ---- skeleton + skinned meshes
  const sk = createSkeletonRig(S);
  const tpRig = new THREE.Group();
  tpRig.add(sk.hip);
  const { skeleton, meshes } = makeSkinnedMeshes(tpRig, sk.bones, [[skinGeo, skinMat, 'body'], [clothGeo, clothMat, 'clothes'], [shoeGeo, shoeMat, 'shoes']]);
  meshes.forEach((m) => { m.castShadow = true; });
  if (lod === 'low') meshes[2].castShadow = false;

  const tpHip = sk.hip, tpTorso = sk.torso, tpNeck = sk.neck, tpHead = sk.head;
  tpHead.material = skinMat;       // legacy: code that tints `head.material` still reaches the skin

  if (age === 'senior') { tpTorso.rotation.x = -0.08; }

  // ---- head attachments
  const effectiveHairstyle = (hat !== 'none' && (hairstyle === 'afro' || hairstyle === 'mohawk' || hairstyle === 'spiky' || hairstyle === 'pompadour'))
    ? 'short' : hairstyle;
  let hs = effectiveHairstyle === 'cap' ? 'short' : effectiveHairstyle;
  if (hs === 'bald' && age === 'senior') hs = 'balding';
  const tpHair = new THREE.Group();
  tpHair.name = 'characterHair';
  tpHead.add(tpHair);
  let hairMesh = null;
  if (hs !== 'none' && hs !== 'bald') {
    hairMesh = new THREE.Mesh(getHairGeo(hs, S, hairColor, cuffColor, lod), makeHairMat());
    hairMesh.castShadow = true;
    tpHair.add(hairMesh);
  }
  if (cfg.bandanaColor || cfg.bandColor) {
    const bandHex = toHex(cfg.bandanaColor ?? cfg.bandColor, 0xdc2626);
    const ba = new MeshAcc(false);
    const bc = rgbOf(bandHex);
    const prof = headProfile(S.shape), sec = [];
    const ring = (y, o) => { const [rx, zf, zb] = prof(y, sec); return { p: [0, y, (zb - zf) / 2], rx: rx + o, rz: (zf + zb) / 2 + o, col: bc }; };
    tube(ba, [ring(0.128, 0.006), ring(0.136, 0.0125), ring(0.158, 0.0125), ring(0.166, 0.006)], { seg: 24, sq: 2.3, uvScale: 1.3 });
    boxGeo(ba, [0.0, 0.148, 0.108], [0.028, 0.03, 0.012], { col: mulRgb(bc, 0.85) });
    boxGeo(ba, [0.014, 0.125, 0.112], [0.012, 0.05, 0.006], { col: bc, rot: [0, 0, 0.2] });
    if (S.headScale !== 1) ba.mapVerts(0, ba.count, (x, y, z) => [x * S.headScale, y * S.headScale, z * S.headScale]);
    const bm = makeCharClothMat();
    const bandMesh = new THREE.Mesh(ba.build(), bm);
    bandMesh.castShadow = true;
    tpHead.add(bandMesh);
  }
  const accessorySlots = [];
  if (hat !== 'none') {
    const hatGroup = buildHatMeshNew(hat, S, toHex(cfg.hatColor ?? bodyColor, 0x1e293b), toHex(cfg.hatTrimColor, 0xfacc15));
    tpHead.add(hatGroup);
    if (hatGroup.children[0]) accessorySlots.push({mesh:hatGroup.children[0], name:'hat_'+hat});
  }
  if (glasses) {
    const style = ['sunglasses','shades'].includes(glasses) ? 'sunglasses' : 'glasses';
    const group = buildGlassesMeshNew(style,S);
    tpHead.add(group);
    group.children.forEach((mesh,i)=>accessorySlots.push({mesh,name:'glasses_'+style+'_'+i}));
  }

  // ---- face (painted): setFaceMood() swaps the atlas frame
  const tpFace = new THREE.Group();
  tpFace.name = 'characterFace';
  tpFace.userData = { paintedFace: true, skinMat, mood: '', blink: null, setFrame: (f) => setSkinFrame(skinMat, f) };
  tpHead.add(tpFace);

  // ---- backpack
  if (age === 'child' || age === 'teen' || cfg.backpack) {
    const packColor = cfg.packColor ? toHex(cfg.packColor, 0x16a34a) : hashPick(PACK_COLORS, cfg.id || 1, 4);
    const pm = makeCharClothMat();
    const pack = new THREE.Mesh(buildBackpackMesh(S, P, packColor, age === 'child').build(), pm);
    pack.castShadow = true;
    tpTorso.add(pack);
    accessorySlots.push({mesh:pack,name:'backpack'});
  }

  const { arms, legs } = sk;
  const tpArmL = arms[-1].arm, tpArmR = arms[1].arm, tpElbowL = arms[-1].elbow, tpElbowR = arms[1].elbow;
  const tpHandL = arms[-1].hand, tpHandR = arms[1].hand;
  const tpLegL = legs[-1].leg, tpLegR = legs[1].leg, tpKneeL = legs[-1].knee, tpKneeR = legs[1].knee;

  tpRig.scale.setScalar(heightScale);
  tpRig.visible = Boolean(cfg.visible);

  const meta = {
    age, height, heightScale,
    gender: S.gender,
    build: cfg.build || 'average',
    hairstyle: effectiveHairstyle,
    topStyle, bottomStyle, shoeStyle, hat,
    glasses: Boolean(glasses),
    skinColor, hairColor, bodyColor, accentColor, lod
  };

  Object.assign(tpRig.userData, {
    face: tpFace, head: tpHead, hair: tpHair, torso: tpTorso, hip: tpHip,
    armL: tpArmL, armR: tpArmR, elbowL: tpElbowL, elbowR: tpElbowR,
    legL: tpLegL, legR: tpLegR, kneeL: tpKneeL, kneeR: tpKneeR,
    handL: tpHandL, handR: tpHandR, neck: tpNeck,
    body: meshes[0], skeleton, skinMat, clothMat, meta
  });

  const replaceWithGLB = (lv) => {
    const street = topStyle === 'tank' && bottomStyle === 'pants' && shoeStyle === 'sneakers';
    const slots = street ? [
      {mesh: meshes[0], name: 'street_body'},
      {mesh: meshes[1], name: 'street_outfit', palette: [bodyColor, accentColor]},
      {mesh: meshes[2], name: 'street_shoes', palette: [shoeColor, soleColor]}
    ] : [
      {mesh: meshes[0], name: ['skin',cover.armFrom,cover.legFrom,cover.barefoot].join('_')},
      {mesh: meshes[1], name: ['clothes',topStyle,bottomStyle].join('_')},
      {mesh: meshes[2], name: 'shoe_'+shoeStyle}
    ];
    if (hairMesh) slots.push({mesh:hairMesh,name:'hair_'+hs});
    slots.push(...accessorySlots);
    tpRig.userData.characterReady = applyCharacterLibrary(tpRig,bodyType,lv,slots,faceVariant);
  };
  replaceWithGLB(lod);
  if (cfg.tattoos?.length) setCharacterTattoos(tpRig,cfg.tattoos).catch(console.warn);

  // runtime LOD switch (see setCharacterLOD): rebuilds only what differs between tiers
  tpRig.userData.lodState = {
    current: lod,
    apply: (lv) => {
      const g = buildGeos(lv);
      const old = [meshes[1].geometry, meshes[2].geometry];
      meshes[0].geometry = g.skinG; meshes[1].geometry = g.clothG; meshes[2].geometry = g.shoeG;
      old.forEach((o) => { if (o && !o.userData?.shared) o.dispose(); });
      meshes[2].castShadow = lv !== 'low';
      for (const m of meshes) { const bs = new THREE.Sphere(new THREE.Vector3(0, 0.1, 0), 1.25); m.geometry.boundingSphere = bs.clone(); m.boundingSphere = bs.clone(); }
      if (hairMesh) hairMesh.geometry = getHairGeo(hs, S, hairColor, cuffColor, lv);
      meta.lod = lv;
      replaceWithGLB(lv);
    }
  };

  if (cfg.gtFestival) hooks.decorateNpc(tpRig, cfg);

  return {
    tpRig, tpHip, tpTorso, tpNeck, tpHead, tpHair, tpFace,
    tpArmL, tpArmR, tpElbowL, tpElbowR, tpLegL, tpLegR, tpKneeL, tpKneeR, tpHandL, tpHandR,
    rig: tpRig, hip: tpHip, torso: tpTorso, neck: tpNeck, head: tpHead,
    hair: tpHair, face: tpFace, armL: tpArmL, armR: tpArmR, elbowL: tpElbowL,
    elbowR: tpElbowR, legL: tpLegL, legR: tpLegR, kneeL: tpKneeL, kneeR: tpKneeR,
    handL: tpHandL, handR: tpHandR, body: meshes[0], meta
  };
}

// Swap a character between detail tiers at runtime ('high' | 'medium' | 'low'), e.g. by camera distance.
// Cheap: skin/hair geometry is cached and shared, only clothes/shoes are rebuilt (~1-2 ms).
export function setCharacterLOD(rigOrGroup, lod) {
  const root = rigOrGroup?.tpRig || rigOrGroup;
  const st = root?.userData?.lodState;
  if (!st || !['high', 'medium', 'low'].includes(lod) || st.current === lod) return false;
  st.apply(lod);
  st.current = lod;
  return true;
}

export function buildPlayerRigMesh(params = {}) {
  return buildCharacterRig({
    age: 'adult', height: 1.75, hairstyle: 'buzz',
    topStyle: 'tank', bottomStyle: 'pants', shoeStyle: 'sneakers',
    visible: false, lod: 'high', ...params
  });
}

const MALE_STYLES = ['short', 'short', 'fade', 'parted', 'buzz', 'curly', 'bald'];
const FEMALE_STYLES = ['long', 'long', 'bob', 'ponytail', 'bun', 'curly'];

export function buildNpcMeshRaw(shirtC, pantsC, bandC, o = {}) {
  const age = o.age || 'adult';
  const S = { child: 0.62, teen: 0.88, adult: 1, elder: 0.95 }[age] || 1;
  const id = o.id || 0;
  const skin = o.skin || SKINS[id % SKINS.length];
  const hairHex = age === 'elder' ? 0xd1d5db : (o.hair || HAIRS[(id * 3 + 1) % HAIRS.length]);

  // roughly half the population is female; hairstyle follows gender
  const female = hash01(id * 3.7 + 5.1) < 0.5;
  const gender = o.gender || (female ? 'female' : 'male');
  const isF = String(gender).startsWith('f');
  const style = age === 'child' ? (isF || id % 2 ? 'pigtails' : 'short')
    : age === 'elder' ? (isF ? 'bun' : (id % 3 === 0 ? 'bald' : 'short'))
    : age === 'teen' ? hashPick(isF ? ['ponytail', 'long', 'bob', 'short'] : ['cap', 'mohawk', 'short', 'spiky'], id, 1)
    : hashPick(isF ? FEMALE_STYLES : MALE_STYLES, id, 2);

  const rig = buildCharacterRig({
    age,
    gender,
    skinColor: skin,
    hairColor: hairHex,
    hairstyle: style,
    shirtColor: shirtC,
    pantsColor: pantsC,
    bandColor: bandC,
    glasses: age === 'elder' && id % 2 === 0,
    visible: true,
    gtFestival: Boolean(o.gtFestival),
    ...(isF && !o.bottomStyle && !o.outfit && age !== 'child' && hash01(id * 1.9 + 2.2) < 0.3 ? { bottomStyle: 'skirt', shoeStyle: 'dress' } : {}),
    ...o
  });

  const root = rig.tpRig;

  if (o.crackhead) {
    const bag = boxMesh(0.18, 0.24, 0.14, makeSharedMat(0xa8813f));
    bag.position.set(0, -0.36, -0.05);
    rig.armL.add(bag);
    const pipe = boxMesh(0.03, 0.03, 0.20, makeSharedMat(0xcbd5e1));
    pipe.position.set(0, -0.32, -0.10);
    pipe.rotation.x = -0.5;
    rig.armR.add(pipe);
    const bowl = boxMesh(0.06, 0.06, 0.06, makeSharedMat(0x1c1917));
    bowl.position.set(0, -0.30, -0.19);
    rig.armR.add(bowl);
  }

  if (age === 'elder') {
    // stoop from the waist (legs stay planted) and walk with a cane
    rig.torso.rotation.x = -0.20;
    rig.head.rotation.x = 0.10;
    const cane = new THREE.Group();
    const shaft = new THREE.Mesh(sharedCylGeo(0.017, 0.015, 0.84, 8), makeSharedMat(0x78350f));
    shaft.position.set(0, -0.42, 0);
    const handle = new THREE.Mesh(sharedCylGeo(0.019, 0.019, 0.07, 8), makeSharedMat(0x78350f));
    handle.rotation.z = Math.PI / 2; handle.position.set(0, 0.0, 0);
    const tip = new THREE.Mesh(sharedCylGeo(0.017, 0.017, 0.03, 8), makeSharedMat(0x1c1917));
    tip.position.set(0, -0.835, 0);
    cane.add(shaft, handle, tip);
    cane.position.set(0, -0.05, -0.12);
    rig.armR.add(cane);
  }

  root.scale.setScalar(S * (o.scale || 1));
  return root;
}

export function buildNpcMesh(config = {}) {
  const toHexVal = (c, d) => (c === undefined || c === null || c === '') ? d : (typeof c === 'number' ? c : new THREE.Color(c).getHex());
  const band = config.bandColor ? toHexVal(config.bandColor, null) : null;
  return buildNpcMeshRaw(toHexVal(config.shirtColor, 0x1d4ed8), toHexVal(config.pantsColor, 0x0b1220), band, {
    age: config.age || 'adult',
    id: config.id === undefined ? 1 : config.id,
    skin: config.skin === undefined ? undefined : toHexVal(config.skin, undefined),
    hair: config.hair === undefined ? undefined : toHexVal(config.hair, undefined),
    gtFestival: Boolean(config.gtFestival)
  });
}

export function buildNpcMeshLegacy(shirtColor, pantsColor, bandanaColor = null) {
  return buildNpcMeshRaw(shirtColor, pantsColor, bandanaColor, { age: 'adult' });
}

// Legacy box-face for custom heads (kept so external callers keep working).
const faceBasicCache = new Map();
function faceBasic(hex, transparent = false, opacity = 1) {
  const key = hex + '|' + transparent + '|' + opacity;
  let m = faceBasicCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: hex, transparent, opacity });
    m.userData.shared = true;
    faceBasicCache.set(key, m);
  }
  return m;
}

export function makeFace(w, h, d, dir = -1, o = {}) {
  const C = makeFace.c || (makeFace.c = (() => {
    const cache = {
      white: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      mouth: new THREE.MeshBasicMaterial({ color: 0x7f1d1d }),
      lens: new THREE.MeshBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.45 }),
      rim: new THREE.MeshBasicMaterial({ color: 0x111827 })
    };
    Object.values(cache).forEach((m) => { m.userData.shared = true; });
    return cache;
  })());
  const g = new THREE.Group();
  g.position.z = dir * (d / 2 + 0.004);
  const B = (sx, sy, sz, m, x, y, z = 0) => {
    const b = boxMesh(sx, sy, sz, m);
    b.position.set(x, y, z * dir);
    g.add(b);
    return b;
  };
  const ex = w * 0.22, ey = h * 0.06, es = w * 0.2, by = ey + h * 0.17, my = -h * 0.27;
  const irisM = faceBasic(o.iris || 0x3b2a1a);
  const browM = faceBasic(o.brow || 0x1c1917);
  const eyeL = B(es, es * 0.8, 0.008, C.white, -ex, ey);
  const eyeR = B(es, es * 0.8, 0.008, C.white, ex, ey);
  const pupL = B(es * 0.5, es * 0.62, 0.01, irisM, -ex, ey, 0.004);
  const pupR = B(es * 0.5, es * 0.62, 0.01, irisM, ex, ey, 0.004);
  const browL = B(w * 0.27, h * 0.055, 0.01, browM, -ex, by);
  const browR = B(w * 0.27, h * 0.055, 0.01, browM, ex, by);
  const skinHex = new THREE.Color(o.skin || 0xd99b72).multiplyScalar(0.82).getHex();
  B(w * 0.1, h * 0.17, 0.035, makeSharedMat(skinHex), 0, -h * 0.05, 0.012);
  const mouth = B(w * 0.3, h * 0.055, 0.01, C.mouth, 0, my);
  const smileL = B(w * 0.06, h * 0.05, 0.01, C.mouth, -w * 0.17, my + h * 0.04);
  const smileR = B(w * 0.06, h * 0.05, 0.01, C.mouth, w * 0.17, my + h * 0.04);
  smileL.visible = smileR.visible = false;
  if (o.age === 'elder') {
    B(w * 0.5, h * 0.025, 0.006, faceBasic(skinHex), 0, h * 0.34, 0);
    B(w * 0.4, h * 0.025, 0.006, faceBasic(skinHex), 0, h * 0.30, 0);
  }
  if (o.glasses) {
    B(es * 1.5, es * 1.25, 0.006, C.lens, -ex, ey, 0.008);
    B(es * 1.5, es * 1.25, 0.006, C.lens, ex, ey, 0.008);
    B(w * 0.1, h * 0.03, 0.006, C.rim, 0, ey + 0.004, 0.008);
  }
  g.userData = { eyeL, eyeR, pupL, pupR, browL, browR, mouth, smileL, smileR, by, my, h, mood: '', blink: null };
  return g;
}

export function setFaceMood(f, mood, blink) {
  const u = f.userData;
  if (u.mood === mood && u.blink === blink) return;
  u.mood = mood; u.blink = blink;
  if (u.paintedFace) {           // painted face atlas (new character rig): swap the expression frame
    const m = String(mood || '').toLowerCase();
    const frame = m === 'yawn' ? 'yawn' : blink ? 'blink'
      : (m === 'angry' || m === 'scared' || m === 'happy') ? m
      : (m === 'sleep' || m === 'sleeping' || m === 'asleep' || m === 'dead') ? 'blink'
      : 'neutral';
    u.setFrame(frame);
    return;
  }
  const a = mood === 'angry', s = mood === 'scared';
  u.browL.rotation.z = a ? -0.42 : s ? 0.2 : 0;
  u.browR.rotation.z = a ? 0.42 : s ? -0.2 : 0;
  u.browL.position.y = u.browR.position.y = u.by + (s ? u.h * 0.05 : a ? -u.h * 0.03 : 0);
  const ey = blink ? 0.12 : (s ? 1.35 : a ? 0.8 : 1);
  u.eyeL.scale.y = u.eyeR.scale.y = ey;
  u.pupL.scale.y = u.pupR.scale.y = blink ? 0.1 : 1;
  u.mouth.scale.set(mood === 'yawn' ? 0.65 : a ? 0.9 : s ? 0.5 : 1, mood === 'yawn' ? 4.5 : a ? 1.8 : s ? 3.4 : 1, 1);
  u.mouth.position.y = u.my - (a ? u.h * 0.015 : 0);
  u.smileL.visible = u.smileR.visible = (mood === 'happy');
}


// ---------------------------------------------------------------------------
//  First-person arm: sculpted sleeve, forearm and a proper fist with fingers
// ---------------------------------------------------------------------------
export function createFirstPersonArm(side, options = {}) {
  const skinMat = options.skinMat || (() => { const m = makeSkinMat(options.skinColor ?? 0xe2a87e); m.flatShading = false; m.vertexColors = true; chainMaterialHook(m, 'bodySkinV2', skinOnBeforeCompile); return m; })();
  const sleeveMat = options.sleeveMat || (() => { const m = makeClothMat(options.sleeveColor ?? 0x1e293b); m.flatShading = false; m.vertexColors = true; m.roughnessMap = null; m.bumpScale = 0.013; chainMaterialHook(m, 'charClothV2', clothOnBeforeCompile); return m; })();
  const shortSleeve = Boolean(options.shortSleeve);
  const inner = -side;                                   // toward the body centre-line

  const pivot = new THREE.Group();
  pivot.position.set(side * 0.26, -0.24, -0.22);

  // sleeve ---------------------------------------------------------------
  const sleeveLen = shortSleeve ? 0.11 : 0.20;
  const sa = new MeshAcc(false);
  {
    const nodes = [];
    const n = Math.max(6, Math.round(sleeveLen / 0.025));
    for (let i = 0; i <= n; i++) {
      const t = i / n, z = -sleeveLen * t;
      const r = mixN(0.062, 0.050, t) * (shortSleeve ? 1.03 : 1);
      const fold = shortSleeve ? 0 : 0.0022 * Math.sin(t * 26) * smoothN(0.35, 0.8, t);
      const cuffLip = shortSleeve ? 0.0018 * smoothN(0.86, 0.98, t) : (0.0026 * smoothN(0.88, 0.95, t) - 0.0032 * smoothN(0.95, 1.0, t));
      const ao = 0.85 + 0.15 * smoothN(0, 0.22, t) - 0.07 * Math.max(0, Math.sin(t * 26)) * smoothN(0.35, 0.8, t);
      nodes.push({ p: [0, 0, z], rx: r + fold + cuffLip, rz: (r + fold + cuffLip) * 0.96, col: [ao, ao, ao] });
    }
    // Round the elbow where the shoulder and forearm meet.
    nodes.unshift(
      { ...nodes[0], p: [0, 0, .055], rx: .024, rz: .024 },
      { ...nodes[0], p: [0, 0, .035], rx: .052, rz: .052 }
    );
    tube(sa, nodes, { seg: 18, ref: [1, 0, 0], uvScale: 3, capStart: true, capEnd: true });
  }
  // Use the baked shading in the arm geometry even with player-supplied materials.
  skinMat.vertexColors = sleeveMat.vertexColors = true;
  const sleeve = new THREE.Mesh(sa.build(), sleeveMat);
  sleeve.castShadow = true;

  // forearm ---------------------------------------------------------------
  const forearmLen = 0.38 - sleeveLen;
  const fa = new MeshAcc(false);
  {
    const nodes = [];
    const n = Math.max(8, Math.round(forearmLen / 0.024));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const swell = 0.0055 * Math.sin(Math.min(1, t * 1.55) * Math.PI) * (1 - t * 0.85);
      const wristBone = 0.0018 * Math.exp(-Math.pow((t - 0.92) / 0.055, 2));
      const r = mixN(0.049, 0.032, Math.pow(t, 0.82)) + swell + wristBone;
      const ao = 0.84 + 0.16 * smoothN(0, 0.18, t);
      nodes.push({ p: [0, 0, -forearmLen * t], rx: r * mixN(1.04, 1.12, t), rz: r * mixN(0.95, 0.84, t), col: [ao, ao * 0.985, ao * 0.97] });
    }
    tube(fa, nodes, { seg: 16, ref: [1, 0, 0], capStart: true, capEnd: true });
  }
  const forearm = new THREE.Mesh(fa.build(), skinMat);
  forearm.castShadow = true;
  const forearmZ = -sleeveLen + 0.03;
  forearm.position.set(0, 0, forearmZ);

  // fist -------------------------------------------------------------------
  const fistZ = forearmZ - forearmLen + 0.02;
  const fistGroup = new THREE.Group();
  fistGroup.position.set(0, -0.005, fistZ);
  const ha = new MeshAcc(false);
  {
    const back = [[0.02, 0.031, 0.024], [-0.012, 0.037, 0.023], [-0.042, 0.041, 0.021], [-0.075, 0.043, 0.020], [-0.094, 0.040, 0.019]];
    tube(ha, back.map(([z, rx, rz]) => ({ p: [0, 0.002, z], rx, rz, col: [1, 0.985, 0.97] })), { seg: 14, sq: 2.5, ref: [1, 0, 0], capEnd: true });
    const xs = [inner * 0.0295, inner * 0.0098, -inner * 0.0098, -inner * 0.0295];
    const rr = [0.0098, 0.0101, 0.0095, 0.0084];
    const sc = [1, 1.04, 1, 0.86];
    xs.forEach((x, i) => {
      const k = sc[i];
      const pts = [[0.004, -0.088], [0.0035, -0.114], [-0.010, -0.131], [-0.031, -0.125], [-0.042, -0.106]]
        .map(([y, z]) => [x, y * k, -0.088 + (z + 0.088) * k]);
      const ao = [1, 0.96, 0.88, 0.80, 0.74];
      tube(ha, pts.map((p, j) => ({ p, rx: rr[i] * (1 - j * 0.04), rz: rr[i] * 0.94 * (1 - j * 0.04), col: [ao[j], ao[j] * 0.95, ao[j] * 0.92] })), { seg: 9, ref: [1, 0, 0], capEnd: true });
      ellipsoid(ha, [x, 0.0145, -0.090], [0.0106, 0.0078, 0.0098], { rings: 4, seg: 8, col: [1, 0.92, 0.90] });
      // subtle fingernail plate on curled distal segment
      ellipsoid(ha, [x, -0.020 * k, -0.088 + (-0.131 + 0.088) * k], [0.0062 * k, 0.0068 * k, 0.0020 * k], { rings: 2, seg: 6, col: [1.0, 0.95, 0.93] });
    });
    const tp = [[inner * 0.035, 0.000, -0.020, 0.0135], [inner * 0.039, 0.004, -0.048, 0.0125], [inner * 0.033, 0.0055, -0.078, 0.0114], [inner * 0.025, 0.0005, -0.104, 0.0098], [inner * 0.019, -0.0045, -0.115, 0.0084]];
    tube(ha, tp.map(([x, y, z, r]) => ({ p: [x, y, z], rx: r, rz: r * 0.92, col: [1, 0.96, 0.94] })), { seg: 9, ref: [0, 1, 0], capEnd: true, capStart: true });
    ellipsoid(ha, [inner * 0.023, -0.001, -0.117], [0.0062, 0.0022, 0.0072], { rings: 2, seg: 6, col: [1.0, 0.95, 0.93] });
  }
  const hand = new THREE.Mesh(ha.build(), skinMat);
  hand.castShadow = true;
  fistGroup.add(hand);

  const itemMount = new THREE.Group();
  itemMount.position.set(0, 0.01, fistZ - 0.08);

  // Keep the upper sleeve anchored behind the camera's near plane, even
  // when a punch rotates the elbow across the body or hits a wall.
  const upper = new MeshAcc(false);
  tube(upper, [
    { p: [0, 0, 0], rx: .058, rz: .058, col: [.85, .85, .85] },
    { p: [0, 0, 1], rx: .082, rz: .082 }
  ], { seg: 18, ref: [1, 0, 0], uvScale: 3, capStart: true, capEnd: true });
  const upperArm = new THREE.Mesh(upper.build(), sleeveMat);
  upperArm.castShadow = true;
  const shoulder = new THREE.Vector3(side * .235, -.29, .045);
  const direction = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 0, 1);
  function updateShoulder() {
    direction.subVectors(shoulder, pivot.position)
      .applyQuaternion(inverse.copy(pivot.quaternion).invert()).divide(pivot.scale);
    upperArm.scale.z = direction.length();
    upperArm.quaternion.setFromUnitVectors(axis, direction.normalize());
  }

  pivot.add(upperArm, sleeve, forearm, fistGroup, itemMount);
  if (options.parent) options.parent.add(pivot);
  updateShoulder();
  return { pivot, sleeve, forearm, fist: fistGroup, itemMount, updateShoulder };
}

export function addHair(head, w, h, d, dir = -1, style = 'short', hex = 0x1c1917) {
  const m = makeSharedMat(hex, { characterSurface: true, roughness: 0.9, metalness: 0 });
  const put = (sx, sy, sz, x, y, z) => {
    const b = boxMesh(sx, sy, sz, m);
    b.position.set(x, y, z);
    head.add(b);
  };
  if (style === 'bald') {
    put(w * 1.04, h * 0.12, d * 0.3, 0, h * 0.18, dir * d * 0.42);
    return;
  }
  put(w * 1.08, h * 0.3, d * 1.08, 0, h * 0.42, 0);
  if (style === 'long' || style === 'pigtails') {
    put(w * 1.08, h * 0.95, d * 0.28, 0, -h * 0.02, -dir * d * 0.46);
    put(w * 0.14, h * 0.8, d * 0.9, -w * 0.52, 0, 0);
    put(w * 0.14, h * 0.8, d * 0.9, w * 0.52, 0, 0);
  }
  if (style === 'pigtails') {
    put(w * 0.2, h * 0.5, w * 0.2, -w * 0.62, -h * 0.3, 0);
    put(w * 0.2, h * 0.5, w * 0.2, w * 0.62, -h * 0.3, 0);
  }
  if (style === 'mohawk') put(w * 0.18, h * 0.3, d * 1.1, 0, h * 0.68, 0);
  if (style === 'cap') {
    const cap = boxMesh(w * 1.12, h * 0.22, d * 1.12, makeSharedMat(0xdc2626));
    cap.position.y = h * 0.5;
    head.add(cap);
    const brim = boxMesh(w * 1.0, h * 0.06, d * 0.5, makeSharedMat(0xb91c1c));
    brim.position.set(0, h * 0.42, dir * d * 0.62);
    head.add(brim);
  }
}

export function buildSleepZzzGroup() {
  const g = new THREE.Group();
  const zMat = cachedBasic(0x38bdf8);
  const z1 = boxMesh(0.18, 0.05, 0.05, zMat); z1.position.set(-0.14, 0, 0);
  const z2 = boxMesh(0.24, 0.06, 0.05, zMat); z2.position.set(0.02, 0.22, 0);
  const z3 = boxMesh(0.30, 0.07, 0.05, zMat); z3.position.set(0.18, 0.48, 0);
  g.add(z1, z2, z3);
  return g;
}

export function attachDriverToVehicle(carGroup, shirtColor = 0x2563eb, pantsColor = 0x0f172a) {
  const driver = buildNpcMeshRaw(shirtColor, pantsColor, null, { age: 'adult' });
  driver.scale.setScalar(0.72);
  driver.position.set(-0.4, 0.42, -0.15);
  if (driver.userData) {
    const u = driver.userData;
    u.legL.rotation.x = Math.PI / 2.2;
    u.legR.rotation.x = Math.PI / 2.2;
    u.armL.rotation.x = Math.PI / 3;
    u.armR.rotation.x = Math.PI / 3;
  }
  carGroup.add(driver);
  return driver;
}

export function buildCopMesh(seq = 0) {
  const gp_ = levelData.params.models.npc_guard;
  const shirtHex = colorToHex(gp_.shirtColor, 0x1d4ed8), pantsHex = colorToHex(gp_.pantsColor, 0x0b1220);
  // proper uniform: police hat (with badge), duty belt, shirt badge, boots
  const m = buildNpcMeshRaw(shirtHex, pantsHex, null, {
    id: 900 + (seq % 50), outfit: 'cop', bodyColor: shirtHex, accentColor: pantsHex, hatColor: 0x0b1220, lod: 'medium'
  });
  applyModelPreset('npc_guard', m);
  if (m.userData && m.userData.armR) {
    const gunGroup = new THREE.Group();
    gunGroup.name = 'copPistol';
    const barrel = boxMesh(0.06, 0.08, 0.24, makeSharedMat(0x1e293b));
    barrel.position.set(0, -0.26, -0.10);
    const grip = boxMesh(0.05, 0.12, 0.06, makeSharedMat(0x0f172a));
    grip.position.set(0, -0.30, -0.03);
    gunGroup.add(barrel, grip);
    m.userData.armR.add(gunGroup);
  }
  return m;
}

export function buildCopCarMesh(seq = 0) {
  const { root, lr, lb } = buildSportsCarMesh({
    name: 'POLICE CRUISER', bodyHex: 0x123b72, accentHex: 0x0b1d3a,
    isCoupe: true, isSupercar: true, isPolice: true
  });
  const driver = buildCopMesh(seq);
  driver.scale.setScalar(0.72);
  driver.position.set(-0.4, 0.42, -0.15);
  if (driver.userData) {
    driver.userData.legL.rotation.x = Math.PI / 2.2;
    driver.userData.legR.rotation.x = Math.PI / 2.2;
    driver.userData.armL.rotation.x = Math.PI / 3;
    driver.userData.armR.rotation.x = Math.PI / 3;
  }
  root.add(driver);
  return { group: root, lr, lb, driver };
}

export function buildDrivableCruiser(x, z, yaw, y) {
  const v = buildSportsCar({
    name: 'POLICE CRUISER', bodyHex: 0x123b72, accentHex: 0x0b1d3a,
    x, y, z, yaw, isCoupe: true, isSupercar: true, isPolice: true
  });
  v.name = 'POLICE CRUISER';
  v.root.userData.studioName = 'POLICE CRUISER';
  return v;
}

export const ratG = sharedBoxGeo(0.22, 0.16, 0.5);
export const ratTG = sharedBoxGeo(0.03, 0.03, 0.35);
export const ratM = cachedStd(0x3b332c, { roughness: 1 });

export function buildRatMesh() {
  const m = new THREE.Mesh(ratG, ratM);
  const tl = new THREE.Mesh(ratTG, ratM);
  tl.position.z = -0.38;
  m.add(tl);
  return m;
}

const BEAR_PALETTES = {
  grizzly: { coat: 0x4b3321, dark: 0x2a1c12, muzzle: 0x9c7654, claw: 0xd6cfc2 },
  black:   { coat: 0x1e1d20, dark: 0x101012, muzzle: 0x7c624c, claw: 0xcbd5e1 },
  polar:   { coat: 0xe6e8ec, dark: 0xc2c8d1, muzzle: 0xd4d8df, claw: 0x1e293b },
  kermode: { coat: 0xd6cab6, dark: 0xb0a18a, muzzle: 0xe7dfd1, claw: 0x3f3f46 }
};

export function buildBearMesh(o = {}) {
  const variant = o.variant || 'grizzly';
  const pal = BEAR_PALETTES[variant] || BEAR_PALETTES.grizzly;
  const coatHex = o.coatColor ?? pal.coat;

  const furM = cachedPeltMat(coatHex, 'fur', 0.88, 0.026);
  const aoFurM = cachedPeltMat(pal.dark, 'fur', 0.94, 0.020);
  const muzzleM = cachedPeltMat(pal.muzzle, 'hide', 0.78, 0.010);
  const noseM = cachedStd(0x111827, { roughness: 0.22, metalness: 0.15, flatShading: false });
  const eyeM = cachedStd(0x090d16, { roughness: 0.12, metalness: 0.25, flatShading: false });
  const clawM = cachedStd(pal.claw, { roughness: 0.45, flatShading: false });

  const root = new THREE.Group();
  root.userData.studioName = `Bear (${variant})`;

  const body = new THREE.Group();
  body.position.y = 0.84;
  root.add(body);

  const ribcage = new THREE.Mesh(sharedCylGeo(0.41, 0.47, 0.92, 8), furM);
  ribcage.rotation.x = Math.PI / 2;
  ribcage.scale.set(1.02, 1.0, 0.95);
  ribcage.position.set(0, 0.06, 0.14);
  ribcage.castShadow = true;
  ribcage.receiveShadow = true;
  body.add(ribcage);

  const pelvis = new THREE.Mesh(sharedSphereGeo(0.45, 9, 7), furM);
  pelvis.scale.set(0.96, 0.92, 1.16);
  pelvis.position.set(0, 0.04, -0.44);
  pelvis.castShadow = true;
  pelvis.receiveShadow = true;
  body.add(pelvis);

  const hump = new THREE.Mesh(sharedSphereGeo(0.34, 8, 6), furM);
  hump.scale.set(0.90, 0.74, 1.12);
  hump.position.set(0, 0.34, 0.38);
  hump.castShadow = true;
  body.add(hump);

  const belly = new THREE.Mesh(sharedCylGeo(0.30, 0.34, 0.88, 7), aoFurM);
  belly.rotation.x = Math.PI / 2;
  belly.position.set(0, -0.24, 0.04);
  body.add(belly);

  const tail = new THREE.Mesh(sharedSphereGeo(0.10, 6, 5), furM);
  tail.position.set(0, 0.16, -0.94);
  body.add(tail);

  const neck = new THREE.Group();
  neck.position.set(0, 0.14, 0.56);
  body.add(neck);

  const neckMass = new THREE.Mesh(sharedCylGeo(0.28, 0.36, 0.36, 8), furM);
  neckMass.rotation.x = Math.PI / 2 - 0.18;
  neckMass.position.set(0, 0.03, 0.12);
  neckMass.castShadow = true;
  neck.add(neckMass);

  const head = new THREE.Group();
  head.position.set(0, 0.06, 0.26);
  neck.add(head);

  const cranium = new THREE.Mesh(sharedSphereGeo(0.27, 9, 7), furM);
  cranium.scale.set(1.06, 0.94, 1.04);
  cranium.castShadow = true;
  head.add(cranium);

  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(sharedSphereGeo(0.15, 6, 5), furM);
    cheek.scale.set(0.85, 0.85, 1.1);
    cheek.position.set(side * 0.20, -0.06, 0.06);
    head.add(cheek);

    const earOuter = new THREE.Mesh(sharedCylGeo(0.072, 0.064, 0.045, 7), furM);
    earOuter.rotation.x = Math.PI / 2;
    earOuter.position.set(side * 0.20, 0.21, -0.02);
    const earInner = new THREE.Mesh(sharedCylGeo(0.044, 0.040, 0.05, 6), aoFurM);
    earInner.rotation.x = Math.PI / 2;
    earInner.position.set(side * 0.20, 0.21, -0.012);
    head.add(earOuter, earInner);

    const eye = new THREE.Mesh(sharedSphereGeo(0.025, 6, 5), eyeM);
    eye.position.set(side * 0.115, 0.055, 0.225);
    head.add(eye);
  }

  const snout = new THREE.Mesh(sharedCylGeo(0.095, 0.155, 0.26, 7), muzzleM);
  snout.rotation.x = Math.PI / 2;
  snout.position.set(0, -0.02, 0.29);
  snout.castShadow = true;
  head.add(snout);

  const jaw = new THREE.Mesh(sharedCylGeo(0.07, 0.11, 0.22, 6), aoFurM);
  jaw.rotation.x = Math.PI / 2;
  jaw.position.set(0, -0.095, 0.26);
  head.add(jaw);

  const nose = new THREE.Mesh(sharedSphereGeo(0.052, 6, 5), noseM);
  nose.scale.set(1.15, 0.85, 0.9);
  nose.position.set(0, 0.015, 0.42);
  head.add(nose);

  function buildBearLeg(side, isFront) {
    const pivot = new THREE.Group();
    pivot.position.set(side * (isFront ? 0.30 : 0.29), 0.02, isFront ? 0.38 : -0.46);

    const upper = new THREE.Mesh(sharedCylGeo(0.135, 0.185, 0.44, 7), furM);
    upper.position.set(0, -0.20, 0);
    upper.castShadow = true;
    pivot.add(upper);

    const lower = new THREE.Mesh(sharedCylGeo(0.105, 0.135, 0.42, 7), aoFurM);
    lower.position.set(0, -0.58, 0.02);
    lower.castShadow = true;
    pivot.add(lower);

    const paw = new THREE.Mesh(sharedSphereGeo(0.13, 7, 5), aoFurM);
    paw.scale.set(1.05, 0.55, 1.38);
    paw.position.set(0, -0.79, 0.07);
    paw.castShadow = true;
    pivot.add(paw);

    for (let c = -1.5; c <= 1.5; c += 1) {
      const claw = new THREE.Mesh(sharedCylGeo(0.005, 0.015, 0.055, 5), clawM);
      claw.rotation.x = Math.PI / 2 + 0.25;
      claw.position.set(c * 0.032, -0.82, 0.23);
      pivot.add(claw);
    }

    body.add(pivot);
    return pivot;
  }

  const legFL = buildBearLeg(1, true);
  const legFR = buildBearLeg(-1, true);
  const legBL = buildBearLeg(1, false);
  const legBR = buildBearLeg(-1, false);

  root.scale.setScalar(o.scale || 1);
  root.userData = {
    hip: body, torso: body, neck, head, tail,
    legFL, legFR, legBL, legBR, legL: legFL, legR: legFR, armL: legFL, armR: legFR
  };
  return root;
}

const DEER_PALETTES = {
  whitetail: { coat: 0x9c663b, dark: 0x6b4223, belly: 0xf3efe6, hoof: 0x1c1917, antler: 0xe7dec8 },
  mule:      { coat: 0x8a6d53, dark: 0x5c4634, belly: 0xeae5da, hoof: 0x18181b, antler: 0xdfd5be },
  red:       { coat: 0x8f4526, dark: 0x5c2914, belly: 0xe8dcc8, hoof: 0x1c1917, antler: 0xe5dac1 }
};

export function buildDeerMesh(o = {}) {
  const id = o.id || 0;
  const variant = o.variant || (id % 3 === 0 ? 'doe' : 'buck');
  const species = o.species || 'whitetail';
  const pal = DEER_PALETTES[species] || DEER_PALETTES.whitetail;
  const coatHex = o.coatColor ?? pal.coat;

  const hideM = cachedPeltMat(coatHex, 'hide', 0.82, 0.014);
  const aoHideM = cachedPeltMat(pal.dark, 'hide', 0.88, 0.012);
  const bellyM = cachedPeltMat(pal.belly, 'hide', 0.84, 0.010);
  const noseM = cachedStd(0x111827, { roughness: 0.2, metalness: 0.15, flatShading: false });
  const eyeM = cachedStd(0x090d16, { roughness: 0.1, metalness: 0.3, flatShading: false });
  const hoofM = cachedStd(pal.hoof, { roughness: 0.5, flatShading: false });
  const antlerM = cachedStd(pal.antler, { roughness: 0.65, flatShading: false });

  const root = new THREE.Group();
  root.userData.studioName = `Deer (${variant})`;

  const body = new THREE.Group();
  body.position.y = 0.96;
  root.add(body);

  const barrel = new THREE.Mesh(sharedCylGeo(0.22, 0.25, 0.84, 8), hideM);
  barrel.rotation.x = Math.PI / 2;
  barrel.scale.set(0.92, 1.0, 1.04);
  barrel.position.set(0, 0.02, 0.02);
  barrel.castShadow = true;
  barrel.receiveShadow = true;
  body.add(barrel);

  const chest = new THREE.Mesh(sharedSphereGeo(0.24, 8, 6), hideM);
  chest.scale.set(0.90, 1.06, 1.08);
  chest.position.set(0, 0.01, 0.40);
  chest.castShadow = true;
  body.add(chest);

  const rump = new THREE.Mesh(sharedSphereGeo(0.24, 8, 6), hideM);
  rump.scale.set(0.92, 1.04, 1.12);
  rump.position.set(0, 0.04, -0.38);
  rump.castShadow = true;
  body.add(rump);

  const belly = new THREE.Mesh(sharedCylGeo(0.17, 0.19, 0.78, 7), bellyM);
  belly.rotation.x = Math.PI / 2;
  belly.position.set(0, -0.14, 0.02);
  body.add(belly);

  const rumpPatch = new THREE.Mesh(sharedSphereGeo(0.16, 6, 5), bellyM);
  rumpPatch.scale.set(0.95, 1.15, 0.7);
  rumpPatch.position.set(0, 0.02, -0.54);
  body.add(rumpPatch);

  if (variant === 'fawn') {
    const spotGeo = sharedSphereGeo(0.024, 5, 4);
    for (let s = 0; s < 10; s++) {
      const side = s % 2 === 0 ? 1 : -1;
      const zOff = -0.28 + Math.floor(s / 2) * 0.14;
      const spot = new THREE.Mesh(spotGeo, bellyM);
      spot.position.set(side * 0.19, 0.14 + (s % 3) * 0.03, zOff);
      body.add(spot);
    }
  }

  const tail = new THREE.Group();
  tail.position.set(0, 0.14, -0.56);
  const tailTop = new THREE.Mesh(sharedCylGeo(0.02, 0.06, 0.22, 6), hideM);
  tailTop.rotation.x = -0.45;
  tailTop.position.set(0, -0.07, -0.05);
  const tailUnder = new THREE.Mesh(sharedCylGeo(0.018, 0.055, 0.20, 6), bellyM);
  tailUnder.rotation.x = -0.45;
  tailUnder.position.set(0, -0.08, -0.042);
  tail.add(tailTop, tailUnder);
  body.add(tail);

  const neck = new THREE.Group();
  neck.position.set(0, 0.12, 0.42);
  body.add(neck);

  const neckCyl = new THREE.Mesh(sharedCylGeo(0.095, 0.16, 0.50, 7), hideM);
  neckCyl.rotation.x = 0.46;
  neckCyl.position.set(0, 0.21, 0.10);
  neckCyl.castShadow = true;
  neck.add(neckCyl);

  const throatPatch = new THREE.Mesh(sharedCylGeo(0.06, 0.10, 0.42, 6), bellyM);
  throatPatch.rotation.x = 0.46;
  throatPatch.position.set(0, 0.19, 0.145);
  neck.add(throatPatch);

  const head = new THREE.Group();
  head.position.set(0, 0.42, 0.20);
  neck.add(head);

  const cranium = new THREE.Mesh(sharedSphereGeo(0.135, 8, 6), hideM);
  cranium.scale.set(0.90, 0.94, 1.14);
  cranium.castShadow = true;
  head.add(cranium);

  const muzzle = new THREE.Mesh(sharedCylGeo(0.052, 0.098, 0.24, 7), hideM);
  muzzle.rotation.x = Math.PI / 2 + 0.08;
  muzzle.position.set(0, -0.035, 0.20);
  muzzle.castShadow = true;
  head.add(muzzle);

  const chin = new THREE.Mesh(sharedCylGeo(0.046, 0.065, 0.10, 6), bellyM);
  chin.rotation.x = Math.PI / 2 + 0.08;
  chin.position.set(0, -0.045, 0.27);
  head.add(chin);

  const nose = new THREE.Mesh(sharedSphereGeo(0.034, 6, 5), noseM);
  nose.scale.set(1.1, 0.85, 0.9);
  nose.position.set(0, -0.035, 0.325);
  head.add(nose);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(sharedSphereGeo(0.025, 6, 5), eyeM);
    eye.position.set(side * 0.105, 0.025, 0.08);
    head.add(eye);

    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.10, 0.10, -0.04);
    earPivot.rotation.set(-0.25, side * 0.35, -side * 0.68);
    const earOuter = new THREE.Mesh(sharedSphereGeo(0.085, 6, 5), hideM);
    earOuter.scale.set(0.32, 1.32, 0.72);
    earOuter.position.y = 0.08;
    const earInner = new THREE.Mesh(sharedSphereGeo(0.065, 6, 5), bellyM);
    earInner.scale.set(0.28, 1.15, 0.58);
    earInner.position.set(0, 0.08, 0.012);
    earPivot.add(earOuter, earInner);
    head.add(earPivot);
  }

  if (variant === 'buck') {
    const antlerGroup = new THREE.Group();
    antlerGroup.position.set(0, 0.11, -0.01);
    for (const side of [-1, 1]) {
      const sideRack = new THREE.Group();
      sideRack.position.x = side * 0.055;
      sideRack.rotation.z = -side * 0.32;

      const beam1 = new THREE.Mesh(sharedCylGeo(0.016, 0.022, 0.18, 5), antlerM);
      beam1.position.set(0, 0.08, -0.01);
      beam1.rotation.x = -0.15;
      sideRack.add(beam1);

      const browTine = new THREE.Mesh(sharedCylGeo(0.006, 0.013, 0.10, 5), antlerM);
      browTine.position.set(-side * 0.01, 0.12, 0.04);
      browTine.rotation.x = 0.78;
      sideRack.add(browTine);

      const beam2 = new THREE.Mesh(sharedCylGeo(0.011, 0.016, 0.24, 5), antlerM);
      beam2.position.set(-side * 0.03, 0.22, 0.06);
      beam2.rotation.set(0.68, 0, side * 0.22);
      sideRack.add(beam2);

      const tineG2 = new THREE.Mesh(sharedCylGeo(0.005, 0.012, 0.15, 5), antlerM);
      tineG2.position.set(-side * 0.025, 0.26, 0.03);
      tineG2.rotation.x = -0.08;
      sideRack.add(tineG2);

      const tineG3 = new THREE.Mesh(sharedCylGeo(0.004, 0.010, 0.12, 5), antlerM);
      tineG3.position.set(-side * 0.045, 0.31, 0.11);
      tineG3.rotation.x = 0.05;
      sideRack.add(tineG3);

      antlerGroup.add(sideRack);
    }
    head.add(antlerGroup);
  }

  function buildDeerLeg(side, isFront) {
    const pivot = new THREE.Group();
    pivot.position.set(side * (isFront ? 0.155 : 0.165), -0.02, isFront ? 0.36 : -0.38);

    const upper = new THREE.Mesh(sharedCylGeo(0.058, 0.098, 0.46, 6), isFront ? hideM : aoHideM);
    upper.position.set(0, -0.22, 0);
    upper.castShadow = true;
    pivot.add(upper);

    const joint = new THREE.Mesh(sharedSphereGeo(0.052, 6, 5), aoHideM);
    joint.position.set(0, -0.44, isFront ? 0.01 : -0.02);
    pivot.add(joint);

    const cannon = new THREE.Mesh(sharedCylGeo(0.034, 0.048, 0.46, 6), aoHideM);
    cannon.position.set(0, -0.66, isFront ? 0.01 : -0.01);
    cannon.castShadow = true;
    pivot.add(cannon);

    const hoof = new THREE.Mesh(sharedCylGeo(0.036, 0.046, 0.07, 6), hoofM);
    hoof.position.set(0, -0.905, isFront ? 0.018 : 0.0);
    hoof.castShadow = true;
    pivot.add(hoof);

    body.add(pivot);
    return pivot;
  }

  const legFL = buildDeerLeg(1, true);
  const legFR = buildDeerLeg(-1, true);
  const legBL = buildDeerLeg(1, false);
  const legBR = buildDeerLeg(-1, false);

  const defaultScale = variant === 'fawn' ? 0.68 : 1.0;
  root.scale.setScalar((o.scale || 1) * defaultScale);
  root.userData = {
    hip: body, torso: body, neck, head, tail,
    legFL, legFR, legBL, legBR, legL: legFL, legR: legFR, armL: legFL, armR: legFR
  };
  return root;
}


export function createRandomCharacterParams(options = {}) {
  const rng = typeof options.rng === 'function' ? options.rng : Math.random;
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  const ages = options.ages || ['child', 'teen', 'adult', 'adult', 'adult', 'senior'];
  const age = options.age ? resolveAgeCategory(options.age) : pick(ages);
  const gender = options.gender ? (String(options.gender).startsWith('f') ? 'female' : 'male') : (rng() < 0.5 ? 'female' : 'male');
  const female = gender === 'female';

  const skinKeys = Object.keys(SKIN_TONES);
  const hairKeys = age === 'senior'
    ? ['gray', 'silver', 'white']
    : ['black', 'darkBrown', 'brown', 'chestnut', 'auburn', 'ginger', 'blonde', 'platinum'];

  const outfits = options.outfits || (
    age === 'child'
      ? ['casual', 'summer', 'athlete']
      : ['casual', 'streetwear', 'summer', 'beach', 'suit', 'worker', 'athlete']
  );
  const outfit = options.outfit || pick(outfits);

  const maleStyles = ['short', 'buzz', 'fade', 'parted', 'spiky', 'pompadour', 'curly', 'afro', 'mohawk', 'none'];
  const femaleStyles = ['bob', 'long', 'long', 'ponytail', 'bun', 'curly', 'afro', 'short'];
  const validHairstyles = age === 'child'
    ? (female ? ['bob', 'ponytail', 'pigtails', 'curly', 'short'] : ['short', 'parted', 'curly', 'afro', 'spiky'])
    : (female ? femaleStyles : maleStyles);

  const heightJitter = (rng() - 0.5) * 0.14 - (female && age !== 'child' ? 0.07 : 0);
  const baseHeight = { child: 1.24, teen: 1.62, adult: 1.75, senior: 1.67 }[age];

  return {
    age,
    gender,
    height: Number((baseHeight + heightJitter).toFixed(2)),
    build: pick(['slim', 'average', 'average', 'athletic', 'heavy']),
    skinColor: SKIN_TONES[pick(skinKeys)],
    hairColor: HAIR_COLORS[pick(hairKeys)],
    irisColor: pick(IRIS_COLORS),
    hairstyle: pick(validHairstyles),
    outfit,
    glasses: age === 'senior' ? rng() < 0.45 : rng() < 0.14,
    visible: true,
    ...options.overrides
  };
}

export function disposeCharacterRig(rigOrGroup) {
  const root = rigOrGroup?.tpRig || rigOrGroup;
  if (!root || typeof root.traverse !== 'function') return;
  root.userData.characterDisposed = true;

  const geometries = new Set();
  const materials = new Set();
  const skeletons = new Set();

  root.traverse((obj) => {
    if (obj.geometry && !obj.geometry.userData?.shared) geometries.add(obj.geometry);
    if (obj.skeleton) skeletons.add(obj.skeleton);
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => { if (!m.userData?.shared) materials.add(m); });
      } else if (!obj.material.userData?.shared) {
        materials.add(obj.material);
      }
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => {
    inkLayers.get(m)?.value?.dispose();
    // per-character face-atlas clones share their GPU image with the cached atlas; only the clone is released
    if (m.map && m.map.userData && m.map.userData.shared) { /* shared texture: keep */ } else if (m.map && m.userData && m.userData.faceFrame !== undefined) m.map.dispose();
    m.dispose();
  });
  skeletons.forEach((s) => s.dispose && s.dispose());
}

