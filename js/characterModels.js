import * as THREE from 'three';
import { colorToHex, levelData } from './levelData.js';
import { hooks } from './state.js';
import { makeMat, makeSharedMat } from './engine.js';
import { applyModelPreset } from './assets.js';
import { freeGeo } from './items.js';
import { buildSportsCar } from './vehicles.js';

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
  const size = 128;
  const weaveCanvas = document.createElement('canvas');
  weaveCanvas.width = size; weaveCanvas.height = size;
  const wCtx = weaveCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size; bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const wImg = wCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const warp = Math.sin((x / 4) * Math.PI * 2);
      const weft = Math.sin((y / 4) * Math.PI * 2);
      const twill = Math.sin(((x + y) / 8) * Math.PI * 2) * 0.35;
      const grain = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      const thread = (warp * 0.4 + weft * 0.4 + twill) * 0.5 + (grain - 0.5) * 0.18;

      const albedoVal = Math.max(215, Math.min(255, Math.round(238 + thread * 17)));
      wImg.data[idx] = wImg.data[idx + 1] = wImg.data[idx + 2] = albedoVal;
      wImg.data[idx + 3] = 255;

      const bumpVal = Math.max(0, Math.min(255, Math.round(128 + thread * 95)));
      bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bumpVal;
      bImg.data[idx + 3] = 255;
    }
  }

  wCtx.putImageData(wImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(weaveCanvas);
  map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 3);
  if ('colorSpace' in map && THREE.SRGBColorSpace) map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping; bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 3);
  bumpMap.needsUpdate = true;

  _clothTextures = { map, bumpMap };
  return _clothTextures;
}

export function makeClothMat(color, options = {}) {
  const tex = getClothTextures();
  const mat = makeMat(toHex(color, 0x1e293b));
  mat.map = tex.map;
  mat.bumpMap = tex.bumpMap;
  mat.bumpScale = options.bumpScale ?? 0.018;
  mat.roughnessMap = tex.bumpMap;
  mat.roughness = Math.max(mat.roughness ?? 0.85, options.roughness ?? 0.88);
  mat.needsUpdate = true;
  return mat;
}

export function makeSkinMat(color = 0xe2a87e) {
  const mat = makeMat(toHex(color, 0xe2a87e));
  if ('roughness' in mat) mat.roughness = 0.72;
  return mat;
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
  const a = mood === 'angry', s = mood === 'scared';
  u.browL.rotation.z = a ? -0.42 : s ? 0.2 : 0;
  u.browR.rotation.z = a ? 0.42 : s ? -0.2 : 0;
  u.browL.position.y = u.browR.position.y = u.by + (s ? u.h * 0.05 : a ? -u.h * 0.03 : 0);
  const ey = blink ? 0.12 : (s ? 1.35 : a ? 0.8 : 1);
  u.eyeL.scale.y = u.eyeR.scale.y = ey;
  u.pupL.scale.y = u.pupR.scale.y = blink ? 0.1 : 1;
  u.mouth.scale.set(a ? 0.9 : s ? 0.5 : 1, a ? 1.8 : s ? 3.4 : 1, 1);
  u.mouth.position.y = u.my - (a ? u.h * 0.015 : 0);
  u.smileL.visible = u.smileR.visible = (mood === 'happy');
}

export function createFirstPersonArm(side, options = {}) {
  const skinMat = options.skinMat || makeSkinMat(options.skinColor ?? 0xe2a87e);
  const sleeveMat = options.sleeveMat || makeClothMat(options.sleeveColor ?? 0x1e293b);
  const shortSleeve = Boolean(options.shortSleeve);

  const pivot = new THREE.Group();
  pivot.position.set(side * 0.26, -0.24, -0.22);

  const sleeveLen = shortSleeve ? 0.16 : 0.32;
  const sleeveGeo = new THREE.CylinderGeometry(0.062, 0.052, sleeveLen, 10);
  sleeveGeo.rotateX(-Math.PI / 2);
  sleeveGeo.translate(0, 0, -sleeveLen / 2);
  const sleeve = new THREE.Mesh(sleeveGeo, sleeveMat);

  const forearmLen = shortSleeve ? 0.32 : 0.22;
  const forearmGeo = new THREE.CylinderGeometry(0.052, 0.040, forearmLen, 10);
  forearmGeo.rotateX(-Math.PI / 2);
  forearmGeo.translate(0, 0, -forearmLen / 2);
  const forearm = new THREE.Mesh(forearmGeo, skinMat);
  const forearmZ = -sleeveLen + 0.03;      
  forearm.position.set(0, 0, forearmZ);

  const fistZ = forearmZ - forearmLen + 0.02;      
  const fistGroup = new THREE.Group();
  fistGroup.position.set(0, -0.005, fistZ);

  const palmMesh = new THREE.Mesh(clothBox(0.075, 0.070, 0.085), skinMat);
  palmMesh.position.set(0, 0, -0.04);

  const thumbGeo = new THREE.CylinderGeometry(0.015, 0.011, 0.045, 6);
  thumbGeo.rotateX(-Math.PI / 2);
  const thumb = new THREE.Mesh(thumbGeo, skinMat);
  thumb.position.set(side * 0.04, 0.01, -0.02);
  thumb.rotation.y = side * 0.3;

  fistGroup.add(palmMesh, thumb);

  const itemMount = new THREE.Group();
  itemMount.position.set(0, 0.01, fistZ - 0.08);

  pivot.add(sleeve, forearm, fistGroup, itemMount);
  if (options.parent) options.parent.add(pivot);

  return { pivot, sleeve, forearm, fist: fistGroup, itemMount };
}

export function addHair(head, w, h, d, dir = -1, style = 'short', hex = 0x1c1917) {
  const m = makeSharedMat(hex);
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

export function buildHairMesh(options = {}) {
  const style = String(options.hairstyle || 'short').toLowerCase();
  const group = new THREE.Group();
  group.name = 'characterHair';
  if (style === 'none' || style === 'bald') return group;

  const hairMat = options.hairMat || makeMat(toHex(options.hairColor, 0x0f172a));
  const bandMat = options.bandMat || makeMat(0x1f2937);

  const addPart = (geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, mat = hairMat) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    group.add(m);
    return m;
  };

  const createScalpCap = (hFactor = 0.52) => {
    const geo = new THREE.SphereGeometry(0.124, 14, 10, 0, Math.PI * 2, 0, Math.PI * hFactor);
    geo.scale(0.93, 1.11, 0.97);
    return geo;
  };

  switch (style) {
    case 'buzz': {
      addPart(createScalpCap(0.50), 0, 0.12, 0);
      break;
    }
    case 'fade': {
      addPart(createScalpCap(0.48), 0, 0.12, 0);
      addPart(clothBox(0.17, 0.045, 0.18), 0, 0.20, -0.01);
      break;
    }
    case 'parted': {
      addPart(createScalpCap(0.52), 0, 0.12, 0);
      addPart(clothBox(0.18, 0.04, 0.19), 0.01, 0.205, -0.01, 0.06, 0, -0.12);
      break;
    }
    case 'spiky': {
      addPart(createScalpCap(0.50), 0, 0.12, 0);
      const spikeGeo = new THREE.ConeGeometry(0.032, 0.08, 6);
      const spikes = [
        [0, 0.23, -0.03, -0.32, 0, 0],
        [-0.05, 0.225, -0.02, -0.28, 0, 0.26],
        [0.05, 0.225, -0.02, -0.28, 0, -0.26],
        [0, 0.235, 0.01, 0.1, 0, 0],
        [-0.055, 0.22, 0.03, 0.15, 0, 0.32],
        [0.055, 0.22, 0.03, 0.15, 0, -0.32]
      ];
      for (const [sx, sy, sz, rx, ry, rz] of spikes) {
        addPart(spikeGeo, sx, sy, sz, rx, ry, rz);
      }
      break;
    }
    case 'pompadour': {
      addPart(createScalpCap(0.52), 0, 0.12, 0);
      addPart(clothBox(0.15, 0.07, 0.18), 0, 0.21, -0.025, 0.20, 0, 0);
      break;
    }
    case 'curly': {
      addPart(createScalpCap(0.52), 0, 0.12, 0);
      const curlGeo = new THREE.SphereGeometry(0.042, 7, 7);
      const offsets = [
        [0, 0.205, -0.05], [-0.06, 0.20, -0.04], [0.06, 0.20, -0.04],
        [-0.09, 0.175, -0.01], [0.09, 0.175, -0.01],
        [0, 0.215, 0], [-0.055, 0.21, 0.04], [0.055, 0.21, 0.04]
      ];
      for (const [cx, cy, cz] of offsets) {
        addPart(curlGeo, cx, cy, cz);
      }
      break;
    }
    case 'afro': {
      const geo = new THREE.SphereGeometry(0.155, 12, 10);
      geo.scale(0.95, 1.08, 0.98);
      addPart(geo, 0, 0.14, 0);
      break;
    }
    case 'mohawk': {
      addPart(createScalpCap(0.46), 0, 0.12, 0);
      addPart(clothBox(0.038, 0.10, 0.21), 0, 0.21, -0.005, -0.06, 0, 0);
      break;
    }
    case 'bob': {
      addPart(createScalpCap(0.55), 0, 0.12, 0.005);
      addPart(clothBox(0.24, 0.16, 0.06), 0, 0.08, 0.08);
      addPart(clothBox(0.04, 0.16, 0.08), -0.11, 0.08, -0.01);
      addPart(clothBox(0.04, 0.16, 0.08), 0.11, 0.08, -0.01);
      break;
    }
    case 'long': {
      addPart(createScalpCap(0.55), 0, 0.12, 0.005);
      addPart(clothBox(0.22, 0.24, 0.06), 0, 0.04, 0.085, 0.06, 0, 0);
      addPart(clothBox(0.04, 0.22, 0.07), -0.11, 0.05, -0.01);
      addPart(clothBox(0.04, 0.22, 0.07), 0.11, 0.05, -0.01);
      break;
    }
    case 'ponytail': {
      addPart(createScalpCap(0.52), 0, 0.12, 0);
      addPart(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 8), 0, 0.14, 0.11, Math.PI / 2, 0, 0, bandMat);
      addPart(topPivotCylinder(0.028, 0.04, 0.18, 8), 0, 0.13, 0.12, 0.20, 0, 0);
      break;
    }
    case 'bun': {
      addPart(createScalpCap(0.52), 0, 0.12, 0);
      addPart(new THREE.CylinderGeometry(0.04, 0.04, 0.02, 8), 0, 0.20, 0.03, -0.25, 0, 0, bandMat);
      addPart(new THREE.SphereGeometry(0.055, 10, 8), 0, 0.22, 0.04);
      break;
    }
    case 'short':
    default: {
      addPart(createScalpCap(0.52), 0, 0.12, 0);
      addPart(clothBox(0.18, 0.045, 0.04), 0, 0.14, 0.085);
      break;
    }
  }

  return group;
}

function buildHatMesh(hatType, options = {}) {
  const type = String(hatType || 'none').toLowerCase();
  const group = new THREE.Group();
  group.name = 'characterHat';
  if (type === 'none') return group;

  const mainMat = makeClothMat(options.hatColor ?? 0x1e293b);
  const trimMat = makeMat(options.hatTrimColor ?? 0xfacc15);

  if (type === 'cap') {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.128, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
      mainMat
    );
    dome.position.set(0, 0.12, 0);
    dome.castShadow = true;
    const brim = new THREE.Mesh(clothBox(0.16, 0.014, 0.10), mainMat);
    brim.position.set(0, 0.13, -0.125);
    brim.rotation.x = -0.12;
    group.add(dome, brim);
  } else if (type === 'beanie') {
    const knit = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
      mainMat
    );
    knit.position.set(0, 0.11, 0);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.124, 0.04, 12), trimMat);
    cuff.position.set(0, 0.11, 0);
    group.add(knit, cuff);
  } else if (type === 'fedora') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.012, 14), mainMat);
    brim.position.set(0, 0.14, 0);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.12, 0.08, 12), mainMat);
    crown.position.set(0, 0.18, 0);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.122, 0.122, 0.018, 12), trimMat);
    band.position.set(0, 0.155, 0);
    group.add(brim, crown, band);
  } else if (type === 'police_hat') {
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.122, 0.065, 12), mainMat);
    crown.position.set(0, 0.16, 0.005);
    const visor = new THREE.Mesh(clothBox(0.155, 0.014, 0.09), makeMat(0x090d16));
    visor.position.set(0, 0.13, -0.115);
    visor.rotation.x = -0.22;
    const badge = new THREE.Mesh(clothBox(0.028, 0.032, 0.015), trimMat);
    badge.position.set(0, 0.155, -0.118);
    group.add(crown, visor, badge);
  }

  return group;
}

function buildGlassesMesh(glassesType) {
  const type = String(glassesType).toLowerCase();
  const group = new THREE.Group();
  group.name = 'characterGlasses';

  const frameMat = makeMat(0x111827);
  const isSunglasses = type === 'sunglasses' || type === 'shades';
  const lensMat = isSunglasses
    ? makeMat(0x090d16)
    : new THREE.MeshStandardMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.38, roughness: 0.15 });

  const lensGeo = clothBox(0.058, 0.034, 0.01);
  const rimGeo = clothBox(0.066, 0.04, 0.008);

  for (const side of [-1, 1]) {
    const rim = new THREE.Mesh(rimGeo, frameMat);
    rim.position.set(side * 0.048, 0.11, -0.105);
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.set(side * 0.048, 0.11, -0.108);
    const temple = new THREE.Mesh(clothBox(0.006, 0.008, 0.11), frameMat);
    temple.position.set(side * 0.082, 0.112, -0.05);
    group.add(rim, lens, temple);
  }

  const bridge = new THREE.Mesh(clothBox(0.03, 0.008, 0.008), frameMat);
  bridge.position.set(0, 0.112, -0.106);
  group.add(bridge);

  return group;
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

  const build = resolveBuildProfile(cfg.build);

  const skinColor = toHex(cfg.skinColor ?? cfg.skin, 0xe2a87e);
  const defaultHairHex = age === 'senior' ? 0xd1d5db : toHex(cfg.accentColor, 0x0f172a);
  const hairColor = toHex(cfg.hairColor, defaultHairHex);
  const browColor = toHex(cfg.browColor, age === 'senior' ? 0x9ca3af : hairColor);
  const irisColor = toHex(cfg.irisColor, 0x1e40af);

  const bodyColor = toHex(cfg.bodyColor ?? cfg.shirtColor, 0x1e293b);
  const undershirtColor = toHex(cfg.undershirtColor, 0xf8fafc);
  const accentColor = toHex(cfg.accentColor ?? cfg.pantsColor, 0x0f172a);
  const cuffColor = toHex(cfg.cuffColor, 0x334155);
  const shoeColor = toHex(cfg.shoeColor, 0x0f172a);
  const soleColor = toHex(cfg.soleColor, 0xf8fafc);
  const tieColor = toHex(cfg.tieColor, 0xb91c1c);

  const topStyle = String(cfg.topStyle || 'longsleeve').toLowerCase();
  const bottomStyle = String(cfg.bottomStyle || 'pants').toLowerCase();
  const shoeStyle = String(cfg.shoeStyle || 'sneakers').toLowerCase();
  const hairstyle = String(cfg.hairstyle || 'short').toLowerCase();
  const hat = String(cfg.hat || 'none').toLowerCase();
  const glasses = cfg.glasses || false;

  const shirtClothMat = makeClothMat(bodyColor);
  const undershirtMat = makeClothMat(undershirtColor);
  const pantsClothMat = makeClothMat(accentColor);
  const cuffMat = makeClothMat(cuffColor);
  const beltMat = makeMat(toHex(cfg.beltColor, 0x18181b));
  const buckleMat = makeMat(toHex(cfg.buckleColor, 0xcbd5e1));
  const shoeSoleMat = makeMat(soleColor);
  const shoeUpperMat = makeClothMat(shoeColor);
  const shoeLaceMat = makeMat(0xe2e8f0);
  const skinMatLocal = cfg.skinMat || makeSkinMat(skinColor);
  const hairMat = makeMat(hairColor);

  const tpRig = new THREE.Group();
  const tpHip = new THREE.Group();
  tpHip.position.y = 0.88;
  tpRig.add(tpHip);

  const hasFullPants = ['pants', 'cargo', 'sweatpants'].includes(bottomStyle);
  const hasShorts = bottomStyle === 'shorts';
  const hipMat = (hasFullPants || hasShorts) ? pantsClothMat : skinMatLocal;

  const pelvisGeo = topPivotCylinder(0.175 * build.hipW, 0.155 * build.hipW, 0.18, 10);
  const pelvisMesh = new THREE.Mesh(pelvisGeo, hipMat);
  pelvisMesh.position.y = 0.04;
  pelvisMesh.castShadow = true;
  tpHip.add(pelvisMesh);

  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.0;
  if (age === 'senior') {
    torsoGroup.rotation.x = -0.08;
  }

  const lowerTorso = new THREE.Mesh(
    topPivotCylinder(0.19 * build.torsoW, 0.17 * build.hipW, 0.20, 10),
    shirtClothMat
  );
  lowerTorso.position.y = 0.24;
  lowerTorso.castShadow = true;

  const upperTorso = new THREE.Mesh(
    topPivotCylinder(0.22 * build.torsoW, 0.19 * build.torsoW, 0.26, 10),
    shirtClothMat
  );
  upperTorso.position.y = 0.50;
  upperTorso.castShadow = true;

  for (const side of [-1, 1]) {
    const shoulderCap = new THREE.Mesh(jointSphere(0.068 * build.limbW, 8), shirtClothMat);
    shoulderCap.position.set(side * 0.20 * build.torsoW, 0.44, 0);
    shoulderCap.scale.set(1.1, 0.9, 1.0);
    torsoGroup.add(shoulderCap);
  }

  torsoGroup.add(lowerTorso, upperTorso);

  if (topStyle !== 'tank') {
    const collar = new THREE.Mesh(
      topPivotCylinder(0.14 * build.torsoW, 0.12 * build.torsoW, 0.06, 10),
      topStyle === 'suit' ? undershirtMat : shirtClothMat
    );
    collar.position.y = 0.54;
    collar.castShadow = true;
    torsoGroup.add(collar);
  }

  if (topStyle === 'hoodie') {
    const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.12, 10), shirtClothMat);
    hood.position.set(0, 0.44, 0.07 * build.torsoD);
    hood.rotation.x = 0.35;
    torsoGroup.add(hood);

    const pouch = new THREE.Mesh(clothBox(0.25 * build.torsoW, 0.12, 0.04), cuffMat);
    pouch.position.set(0, 0.12, -0.145 * build.torsoD);
    torsoGroup.add(pouch);

    for (const side of [-1, 1]) {
      const string = new THREE.Mesh(clothBox(0.012, 0.12, 0.012), shoeLaceMat);
      string.position.set(side * 0.045, 0.36, -0.15 * build.torsoD);
      torsoGroup.add(string);
    }
  } else if (topStyle === 'jacket' || topStyle === 'labcoat' || topStyle === 'suit') {
    const innerShirt = new THREE.Mesh(clothBox(0.13 * build.torsoW, 0.38, 0.03), undershirtMat);
    innerShirt.position.set(0, 0.29, -0.145 * build.torsoD);
    torsoGroup.add(innerShirt);

    for (const side of [-1, 1]) {
      const lapel = new THREE.Mesh(clothBox(0.055 * build.torsoW, 0.25, 0.035), shirtClothMat);
      lapel.position.set(side * 0.075 * build.torsoW, 0.35, -0.15 * build.torsoD);
      lapel.rotation.z = side * -0.14;
      torsoGroup.add(lapel);
    }

    if (topStyle === 'suit') {
      const tieMat = makeMat(tieColor);
      const tieKnot = new THREE.Mesh(clothBox(0.034, 0.034, 0.025), tieMat);
      tieKnot.position.set(0, 0.44, -0.16 * build.torsoD);
      const tieBlade = new THREE.Mesh(clothBox(0.042, 0.21, 0.018), tieMat);
      tieBlade.position.set(0, 0.32, -0.16 * build.torsoD);
      torsoGroup.add(tieKnot, tieBlade);
    }

    if (topStyle === 'labcoat') {
      const coatHem = new THREE.Mesh(
        topPivotCylinder(0.22 * build.torsoW, 0.21 * build.hipW, 0.24, 10),
        shirtClothMat
      );
      coatHem.position.y = 0.04;
      coatHem.castShadow = true;
      torsoGroup.add(coatHem);
    }
  } else if (topStyle === 'cop') {
    const badge = new THREE.Mesh(clothBox(0.042, 0.052, 0.02), makeMat(0xfacc15));
    badge.position.set(-0.085 * build.torsoW, 0.39, -0.155 * build.torsoD);
    torsoGroup.add(badge);

    for (const side of [-1, 1]) {
      const epaulet = new THREE.Mesh(clothBox(0.085, 0.02, 0.06), cuffMat);
      epaulet.position.set(side * 0.155 * build.torsoW, 0.48, 0);
      torsoGroup.add(epaulet);
    }
  }

  const showBelt = topStyle !== 'hoodie' && topStyle !== 'labcoat' && bottomStyle !== 'sweatpants';
  if (showBelt) {
    const beltStrap = new THREE.Mesh(clothBox(0.42 * build.hipW, 0.048, 0.24 * build.torsoD), beltMat);
    beltStrap.position.set(0, 0.05, 0);
    beltStrap.castShadow = true;
    torsoGroup.add(beltStrap);

    const beltBuckle = new THREE.Mesh(
      clothBox(topStyle === 'cop' ? 0.11 : 0.085, 0.055, 0.03),
      topStyle === 'cop' ? makeMat(0xfacc15) : buckleMat
    );
    beltBuckle.position.set(0, 0.05, -0.13 * build.torsoD);
    torsoGroup.add(beltBuckle);

    if (topStyle === 'cop') {
      for (const side of [-1, 1]) {
        const utilityPouch = new THREE.Mesh(clothBox(0.07, 0.085, 0.06), beltMat);
        utilityPouch.position.set(side * 0.19 * build.hipW, 0.05, -0.06 * build.torsoD);
        torsoGroup.add(utilityPouch);
      }
    }
  }

  if (bottomStyle === 'pants' || bottomStyle === 'cargo') {
    const pocketGeo = clothBox(0.105 * build.hipW, 0.085, 0.02);
    const leftPocket = new THREE.Mesh(pocketGeo, pantsClothMat);
    leftPocket.position.set(-0.15 * build.hipW, 0.03, 0.115 * build.torsoD);
    const rightPocket = new THREE.Mesh(pocketGeo, pantsClothMat);
    rightPocket.position.set(0.15 * build.hipW, 0.03, 0.115 * build.torsoD);
    torsoGroup.add(leftPocket, rightPocket);
  }

  if (bottomStyle === 'skirt') {
    const skirtGeo = topPivotCylinder(0.20 * build.hipW, 0.26 * build.hipW, 0.27, 12);
    const skirt = new THREE.Mesh(skirtGeo, pantsClothMat);
    skirt.position.y = 0.04;
    skirt.castShadow = true;
    tpHip.add(skirt);
  }

  if (age === 'child' || age === 'teen' || cfg.backpack) {
    const packColor = cfg.packColor ? toHex(cfg.packColor, 0x16a34a) : hashPick(PACK_COLORS, cfg.id || 1, 4);
    const pack = boxMesh(0.28, 0.32, 0.12, makeSharedMat(packColor));
    pack.position.set(0, 0.30, 0.15);
    torsoGroup.add(pack);
  }

  const tpTorso = torsoGroup;

  const tpNeck = new THREE.Mesh(topPivotCylinder(0.075, 0.085, 0.13, 10), skinMatLocal);
  tpNeck.position.y = 0.56;
  tpNeck.castShadow = true;
  torsoGroup.add(tpNeck);

  const headGroup = new THREE.Group();
  headGroup.position.y = 0.55;
  if (age === 'child') {
    headGroup.scale.setScalar(1.15);
  }

  const headGeo = new THREE.SphereGeometry(0.12, 14, 12);
  headGeo.scale(0.92, 1.10, 0.96);
  headGeo.translate(0, 0.12, 0);

  const tpHead = new THREE.Mesh(headGeo, skinMatLocal);
  tpHead.castShadow = true;
  headGroup.add(tpHead);

  let tpFace = null;
  if (typeof makeFace === 'function') {
    tpFace = makeFace(0.22, 0.22, 0.22, -1, {
      age,
      skin: skinColor,
      brow: browColor,
      iris: irisColor
    });
    if (tpFace) tpHead.add(tpFace);
  }

  const effectiveHairstyle = (hat !== 'none' && (hairstyle === 'afro' || hairstyle === 'mohawk' || hairstyle === 'spiky' || hairstyle === 'pompadour'))
    ? 'short'
    : hairstyle;
  const tpHair = buildHairMesh({
    hairstyle: effectiveHairstyle,
    hairMat,
    bandMat: cuffMat,
    age
  });
  headGroup.add(tpHair);

  if (cfg.bandanaColor || cfg.bandColor) {
    const bandHex = toHex(cfg.bandanaColor ?? cfg.bandColor, 0xdc2626);
    const band = clothBox(0.25, 0.05, 0.25);
    const bandMesh = new THREE.Mesh(band, makeSharedMat(bandHex));
    bandMesh.position.y = 0.14;
    headGroup.add(bandMesh);
  }

  if (hat !== 'none') {
    const hatMesh = buildHatMesh(hat, {
      hatColor: cfg.hatColor ?? bodyColor,
      hatTrimColor: cfg.hatTrimColor ?? 0xfacc15
    });
    headGroup.add(hatMesh);
  }

  if (glasses) {
    headGroup.add(buildGlassesMesh(glasses === true ? 'reading' : glasses));
  }

  const earGeo = clothBox(0.022, 0.044, 0.03);
  const leftEar = new THREE.Mesh(earGeo, skinMatLocal);
  leftEar.position.set(-0.115, 0.10, 0);
  const rightEar = new THREE.Mesh(earGeo, skinMatLocal);
  rightEar.position.set(0.115, 0.10, 0);
  headGroup.add(leftEar, rightEar);

  torsoGroup.add(headGroup);

  const isLongSleeve = ['longsleeve', 'hoodie', 'jacket', 'suit', 'labcoat'].includes(topStyle);
  const isShortSleeve = ['tshirt', 'cop'].includes(topStyle);

  function createTpArticulatedArm(side) {
    const shoulderOffsetX = side * 0.21 * build.torsoW;
    const shoulderPivot = new THREE.Group();
    shoulderPivot.position.set(shoulderOffsetX, 0.44, 0);

    let upperArm;
    const upperArmLen = 0.28;
    if (isLongSleeve) {
      const upperArmGeo = topPivotCylinder(0.056 * build.limbW, 0.045 * build.limbW, upperArmLen, 10);
      upperArm = new THREE.Mesh(upperArmGeo, shirtClothMat);
      upperArm.castShadow = true;

      const sleeveCuff = new THREE.Mesh(
        topPivotCylinder(0.047 * build.limbW, 0.044 * build.limbW, 0.04, 10),
        cuffMat
      );
      sleeveCuff.position.y = -upperArmLen + 0.02;
      upperArm.add(sleeveCuff);
    } else if (isShortSleeve) {
      upperArm = new THREE.Group();
      const skinUpperGeo = topPivotCylinder(0.054 * build.limbW, 0.043 * build.limbW, upperArmLen, 10);
      const skinUpper = new THREE.Mesh(skinUpperGeo, skinMatLocal);
      skinUpper.castShadow = true;

      const shortSleeveGeo = topPivotCylinder(0.060 * build.limbW, 0.053 * build.limbW, 0.14, 10);
      const shortSleeve = new THREE.Mesh(shortSleeveGeo, shirtClothMat);
      shortSleeve.castShadow = true;

      upperArm.add(skinUpper, shortSleeve);
    } else {
      const upperArmGeo = topPivotCylinder(0.054 * build.limbW, 0.043 * build.limbW, upperArmLen, 10);
      upperArm = new THREE.Mesh(upperArmGeo, skinMatLocal);
      upperArm.castShadow = true;
    }

    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(0, -upperArmLen, 0);

    const forearmLen = 0.26;
    const forearmGeo = topPivotCylinder(0.045 * build.limbW, 0.036 * build.limbW, forearmLen, 10);
    const forearm = new THREE.Mesh(forearmGeo, skinMatLocal);
    forearm.castShadow = true;

    const handGroup = new THREE.Group();
    handGroup.position.set(0, -forearmLen, 0);

    const handPalm = new THREE.Mesh(clothBox(0.062, 0.060, 0.032), skinMatLocal);
    handPalm.position.set(0, -0.030, -0.005);
    handGroup.add(handPalm);

    const thumbGeo = topPivotCylinder(0.014, 0.010, 0.040, 6);
    const thumb = new THREE.Mesh(thumbGeo, skinMatLocal);
    thumb.position.set(side * 0.032, -0.015, -0.008);
    thumb.rotation.z = side * -0.45;
    handGroup.add(thumb);

    const fingersGeo = topPivotCylinder(0.030, 0.020, 0.055, 6);
    const fingers = new THREE.Mesh(fingersGeo, skinMatLocal);
    fingers.position.set(0, -0.055, -0.008);
    fingers.rotation.x = 0.18;
    handGroup.add(fingers);

    elbowPivot.add(forearm, handGroup);
    shoulderPivot.add(upperArm, elbowPivot);
    return { shoulderPivot, elbowPivot };
  }

  const tpArmLeftRig = createTpArticulatedArm(-1);
  const tpArmRightRig = createTpArticulatedArm(1);
  const tpArmL = tpArmLeftRig.shoulderPivot;
  const tpArmR = tpArmRightRig.shoulderPivot;
  const tpElbowL = tpArmLeftRig.elbowPivot;
  const tpElbowR = tpArmRightRig.elbowPivot;

  function createTpArticulatedLeg(side) {
    const hipJoint = new THREE.Group();
    hipJoint.position.set(side * 0.10 * build.hipW, -0.04, 0);

    let thigh;
    const thighLen = 0.38;
    if (hasFullPants) {
      const thighGeo = topPivotCylinder(0.082 * build.limbW, 0.062 * build.limbW, thighLen, 10);
      thigh = new THREE.Mesh(thighGeo, pantsClothMat);
      thigh.castShadow = true;

      if (bottomStyle === 'cargo') {
        const cargoPocket = new THREE.Mesh(clothBox(0.034, 0.11, 0.095), pantsClothMat);
        cargoPocket.position.set(side * 0.074 * build.limbW, -0.19, 0);
        thigh.add(cargoPocket);
      }
    } else if (hasShorts) {
      thigh = new THREE.Group();
      const skinThighGeo = topPivotCylinder(0.078 * build.limbW, 0.058 * build.limbW, thighLen, 10);
      const skinThigh = new THREE.Mesh(skinThighGeo, skinMatLocal);
      skinThigh.castShadow = true;

      const shortsLegGeo = topPivotCylinder(0.086 * build.limbW, 0.072 * build.limbW, 0.22, 10);
      const shortsLeg = new THREE.Mesh(shortsLegGeo, pantsClothMat);
      shortsLeg.castShadow = true;

      thigh.add(skinThigh, shortsLeg);
    } else {
      const thighGeo = topPivotCylinder(0.078 * build.limbW, 0.058 * build.limbW, thighLen, 10);
      thigh = new THREE.Mesh(thighGeo, skinMatLocal);
      thigh.castShadow = true;
    }

    const kneeJoint = new THREE.Group();
    kneeJoint.position.set(0, -thighLen, 0);

    const shinLen = 0.36;
    const shinMat = hasFullPants ? pantsClothMat : skinMatLocal;
    const shinGeo = topPivotCylinder(0.062 * build.limbW, 0.046 * build.limbW, shinLen, 10);
    const shin = new THREE.Mesh(shinGeo, shinMat);
    shin.castShadow = true;

    if (bottomStyle === 'sweatpants') {
      const joggerCuff = new THREE.Mesh(
        topPivotCylinder(0.050 * build.limbW, 0.044 * build.limbW, 0.04, 10),
        cuffMat
      );
      joggerCuff.position.y = -shinLen + 0.02;
      shin.add(joggerCuff);
    }

    const shoeGroup = new THREE.Group();
    shoeGroup.position.set(0, -shinLen, 0);

    const ankleCollar = new THREE.Mesh(topPivotCylinder(0.050, 0.044, 0.04, 10), skinMatLocal);
    shoeGroup.add(ankleCollar);

    if (shoeStyle === 'boots') {
      const soleGeo = clothBox(0.135, 0.045, 0.25);
      const sole = new THREE.Mesh(soleGeo, beltMat);
      sole.position.set(0, -0.042, -0.02);
      sole.castShadow = true;

      const shaftGeo = clothBox(0.125, 0.11, 0.20);
      const shaft = new THREE.Mesh(shaftGeo, shoeUpperMat);
      shaft.position.set(0, -0.01, -0.01);
      shaft.castShadow = true;

      shoeGroup.add(sole, shaft);
    } else if (shoeStyle === 'dress') {
      const soleGeo = clothBox(0.125, 0.034, 0.245);
      const sole = new THREE.Mesh(soleGeo, beltMat);
      sole.position.set(0, -0.042, -0.015);
      sole.castShadow = true;

      const upperGeo = clothBox(0.118, 0.06, 0.21);
      const upper = new THREE.Mesh(upperGeo, shoeUpperMat);
      upper.position.set(0, -0.015, -0.01);
      upper.castShadow = true;

      shoeGroup.add(sole, upper);
    } else if (shoeStyle === 'sandals') {
      const soleGeo = clothBox(0.13, 0.028, 0.235);
      const sole = new THREE.Mesh(soleGeo, shoeSoleMat);
      sole.position.set(0, -0.042, -0.02);
      sole.castShadow = true;

      const strap = new THREE.Mesh(clothBox(0.135, 0.02, 0.058), shoeUpperMat);
      strap.position.set(0, -0.02, -0.03);
      shoeGroup.add(sole, strap);
    } else {
      const soleGeo = clothBox(0.13, 0.036, 0.24);
      const sole = new THREE.Mesh(soleGeo, shoeSoleMat);
      sole.position.set(0, -0.042, -0.02);
      sole.castShadow = true;
      shoeGroup.add(sole);

      const upperGeo = clothBox(0.12, 0.065, 0.17);
      const upper = new THREE.Mesh(upperGeo, shoeUpperMat);
      upper.position.set(0, -0.01, 0.005);
      upper.castShadow = true;
      shoeGroup.add(upper);

      const toeGeo = clothBox(0.11, 0.04, 0.07);
      const toe = new THREE.Mesh(toeGeo, shoeUpperMat);
      toe.position.set(0, -0.02, -0.09);
      shoeGroup.add(toe);

      const lacesGeo = clothBox(0.08, 0.012, 0.055);
      const laces = new THREE.Mesh(lacesGeo, shoeLaceMat);
      laces.position.set(0, 0.018, -0.01);
      shoeGroup.add(laces);
    }

    kneeJoint.add(shin, shoeGroup);
    hipJoint.add(thigh, kneeJoint);
    return { hipJoint, kneeJoint };
  }

  const tpLegLeftRig = createTpArticulatedLeg(-1);
  const tpLegRightRig = createTpArticulatedLeg(1);
  const tpLegL = tpLegLeftRig.hipJoint;
  const tpLegR = tpLegRightRig.hipJoint;
  const tpKneeL = tpLegLeftRig.kneeJoint;
  const tpKneeR = tpLegRightRig.kneeJoint;

  tpHip.add(tpTorso, tpArmL, tpArmR, tpLegL, tpLegR);

  tpRig.scale.setScalar(heightScale);
  tpRig.visible = Boolean(cfg.visible);

  const meta = {
    age, height, heightScale,
    build: cfg.build || 'average',
    hairstyle: effectiveHairstyle,
    topStyle, bottomStyle, shoeStyle, hat,
    glasses: Boolean(glasses),
    skinColor, hairColor, bodyColor, accentColor
  };

  Object.assign(tpRig.userData, {
    face: tpFace, head: tpHead, hair: tpHair, torso: tpTorso, hip: tpHip,
    armL: tpArmL, armR: tpArmR, elbowL: tpElbowL, elbowR: tpElbowR,
    legL: tpLegL, legR: tpLegR, kneeL: tpKneeL, kneeR: tpKneeR, meta
  });

  if (cfg.gtFestival) hooks.decorateNpc(tpRig, cfg);

  return {
    tpRig, tpHip, tpTorso, tpNeck, tpHead, tpHair, tpFace,
    tpArmL, tpArmR, tpElbowL, tpElbowR, tpLegL, tpLegR, tpKneeL, tpKneeR,
    rig: tpRig, hip: tpHip, torso: tpTorso, neck: tpNeck, head: tpHead,
    hair: tpHair, face: tpFace, armL: tpArmL, armR: tpArmR, elbowL: tpElbowL,
    elbowR: tpElbowR, legL: tpLegL, legR: tpLegR, kneeL: tpKneeL, kneeR: tpKneeR, meta
  };
}

export function buildPlayerRigMesh(params = {}) {
  return buildCharacterRig({
    age: 'adult', height: 1.75, hairstyle: 'short',
    topStyle: 'longsleeve', bottomStyle: 'pants', shoeStyle: 'sneakers',
    visible: false, ...params
  });
}

export function buildNpcMeshRaw(shirtC, pantsC, bandC, o = {}) {
  const age = o.age || 'adult';
  const S = { child: 0.62, teen: 0.88, adult: 1, elder: 0.95 }[age] || 1;
  const id = o.id || 0;
  const skin = o.skin || SKINS[id % SKINS.length];
  const hairHex = age === 'elder' ? 0xd1d5db : (o.hair || HAIRS[(id * 3 + 1) % HAIRS.length]);

  const style = age === 'child' ? (id % 2 ? 'pigtails' : 'short')
    : age === 'elder' ? (id % 3 === 0 ? 'bald' : 'short')
    : age === 'teen' ? hashPick(TEEN_STYLES, id, 1)
    : hashPick(ADULT_STYLES, id, 2);

  const rig = buildCharacterRig({
    age,
    skinColor: skin,
    hairColor: hairHex,
    hairstyle: style,
    shirtColor: shirtC,
    pantsColor: pantsC,
    bandColor: bandC,
    glasses: age === 'elder' && id % 2 === 0,
    visible: true,
    gtFestival: Boolean(o.gtFestival),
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
    rig.hip.rotation.x = -0.16;
    const cane = boxMesh(0.035, 0.85, 0.035, makeSharedMat(0x78350f));
    cane.position.set(0, -0.42, -0.12);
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
    u.legL.rotation.x = -Math.PI / 2.2;
    u.legR.rotation.x = -Math.PI / 2.2;
    u.armL.rotation.x = -Math.PI / 3;
    u.armR.rotation.x = -Math.PI / 3;
  }
  carGroup.add(driver);
  return driver;
}

export function buildCopMesh(seq = 0) {
  const gp_ = levelData.params.models.npc_guard;
  const m = buildNpcMeshRaw(colorToHex(gp_.shirtColor, 0x1d4ed8), colorToHex(gp_.pantsColor, 0x0b1220), null, { id: 900 + (seq % 50) });
  applyModelPreset('npc_guard', m);
  const cap = boxMesh(0.34, 0.1, 0.4, cachedStd(0x0b1220));
  cap.position.set(0, 1.78, 0.04);
  m.add(cap);
  const bd = boxMesh(0.08, 0.1, 0.02, cachedBasic(0xfacc15));
  bd.position.set(0.12, 1.3, -0.2);
  m.add(bd);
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
  const g = new THREE.Group();
  const dark = cachedStd(0x0b1220, { metalness: 0.7, roughness: 0.3 });
  const wh = cachedStd(0xf1f5f9, { roughness: 0.4 });
  const cabM = cachedStd(0x111827, { metalness: 0.9, roughness: 0.1 });
  const tireM = cachedStd(0x111111);
  const b = boxMesh(2, 0.75, 4.5, dark); b.position.y = 0.65; g.add(b);
  const d = boxMesh(2.04, 0.4, 2.2, wh); d.position.set(0, 0.6, 0); g.add(d);
  const cab = boxMesh(1.7, 0.6, 2.1, cabM); cab.position.set(0, 1.2, -0.2); g.add(cab);
  const lr = boxMesh(0.8, 0.18, 0.35, cachedBasic(0xff1f2f));
  const lb = boxMesh(0.8, 0.18, 0.35, cachedBasic(0x2f6bff));
  lr.position.set(0.45, 1.58, -0.2);
  lb.position.set(-0.45, 1.58, -0.2);
  g.add(lr, lb);
  const wheelGeo = sharedCylGeo(0.38, 0.38, 0.28, 14);
  for (const sx of [-1, 1]) for (const sz of [-1.4, 1.4]) {
    const w = new THREE.Mesh(wheelGeo, tireM);
    w.rotation.z = Math.PI / 2;
    w.position.set(sx * 1.02, 0.38, sz);
    g.add(w);
  }
  const driver = buildCopMesh(seq);
  driver.scale.setScalar(0.72);
  driver.position.set(-0.4, 0.42, -0.15);
  if (driver.userData) {
    driver.userData.legL.rotation.x = -Math.PI / 2.2;
    driver.userData.legR.rotation.x = -Math.PI / 2.2;
    driver.userData.armL.rotation.x = -Math.PI / 3;
    driver.userData.armR.rotation.x = -Math.PI / 3;
  }
  g.add(driver);
  g.rotation.order = 'YXZ';
  return { group: g, lr, lb };
}

export function buildDrivableCruiser(x, z, yaw, y) {
  const v = buildSportsCar({
    name: 'POLICE CRUISER', bodyHex: 0x0b1220, accentHex: 0xf1f5f9,
    x, y, z, yaw, isCoupe: false, isSupercar: false
  });
  if (v.chassis) { v.root.remove(v.chassis); freeGeo(v.chassis); }
  for (const wp of v.wheelPivots) { v.root.remove(wp); freeGeo(wp); }
  v.wheelPivots.length = 0;
  v.wheelSpinners.length = 0;

  const bodyM = cachedMakeMat(0x0b1220, { isCarMetal: true, metalness: 0.66, roughness: 0.34, clearcoat: 0.7, flatShading: false });
  const panelM = cachedMakeMat(0xf1f5f9, { isCarMetal: true, metalness: 0.55, roughness: 0.36, clearcoat: 0.6, flatShading: false });
  const carbonM = cachedMakeMat(0x0f172a, { roughness: 0.5, metalness: 0.3 });
  const chromeM = cachedMakeMat(0xf8fafc, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.3, flatShading: false });
  const glassM = cachedMakeMat(0x38bdf8, {
    metalness: 0.25, roughness: 0.16, transparent: true, opacity: 0.24,
    depthWrite: false, side: THREE.DoubleSide, flatShading: false
  });
  const tireM = cachedMakeMat(0x111827, { roughness: 0.85, flatShading: false });
  const lampM = cachedMakeMat(0xfef9c3, { emissive: 0xfef08a, emissiveIntensity: 0.9 });
  const tailM = cachedMakeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.65 });

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Cruiser chassis';
  v.root.add(chassis);
  const add = (sx, sy, sz, m, px, py, pz, cast = true) => {
    const b = boxMesh(sx, sy, sz, m);
    b.position.set(px, py, pz);
    b.castShadow = cast;
    b.receiveShadow = true;
    chassis.add(b);
    return b;
  };

  const lowerY = 0.62, lowerH = 0.54;
  const doorFrontZ = 0.72, doorLen = 1.32;
  add(2.04, lowerH, 1.51, bodyM, 0, lowerY, 1.475);
  add(2.04, lowerH, 1.63, bodyM, 0, lowerY, -1.415);
  add(1.86, 0.14, 1.32, carbonM, 0, 0.42, 0.06, false);
  add(0.28, 0.42, 1.32, carbonM, 0, 0.56, 0.06, false);
  add(0.12, 0.14, 2.7, carbonM, -1.04, 0.34, 0, false);
  add(0.12, 0.14, 2.7, carbonM, 1.04, 0.34, 0, false);
  add(0.03, 0.20, 2.9, panelM, -1.03, 0.60, -0.1, false);
  add(0.03, 0.20, 2.9, panelM, 1.03, 0.60, -0.1, false);

  const cabinH = 0.86, cabinLen = 2.5, cabinZ = -0.05;
  const cabin = new THREE.Group();
  cabin.userData.studioName = 'Cruiser cabin';
  cabin.position.set(0, lowerY + lowerH / 2 + cabinH / 2 - 0.02, cabinZ);
  const roof = boxMesh(1.74, 0.09, cabinLen, bodyM);
  roof.position.y = cabinH / 2 - 0.045;
  roof.castShadow = true;
  cabin.add(roof);
  const pillarGeo = sharedBoxGeo(0.11, cabinH - 0.08, 0.11);
  for (const side of [-1, 1]) for (const end of [-1, 1]) {
    const p = new THREE.Mesh(pillarGeo, bodyM);
    p.position.set(side * 0.82, -0.02, end * (cabinLen / 2 - 0.06));
    p.castShadow = true;
    cabin.add(p);
  }
  const glassFront = new THREE.Mesh(new THREE.PlaneGeometry(1.48, cabinH * 0.74), glassM);
  glassFront.position.set(0, -0.015, cabinLen / 2 - 0.035);
  glassFront.rotation.x = -0.16;
  const glassRear = new THREE.Mesh(new THREE.PlaneGeometry(1.48, cabinH * 0.68), glassM);
  glassRear.position.set(0, -0.015, -cabinLen / 2 + 0.035);
  glassRear.rotation.y = Math.PI;
  cabin.add(glassFront, glassRear);
  chassis.add(cabin);

  function buildDoor(side) {
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Left Door' : 'Right Door';
    pivot.position.set(side * 0.96, lowerY, doorFrontZ);
    const panel = boxMesh(0.12, lowerH, doorLen, panelM);
    panel.position.set(0, 0, -doorLen * 0.5);
    panel.castShadow = true;
    const trim = boxMesh(0.125, 0.045, doorLen, carbonM);
    trim.position.set(0, lowerH * 0.5 - 0.01, -doorLen * 0.5);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(doorLen - 0.12, cabinH * 0.62), glassM);
    glass.position.set(side * 0.01, lowerH * 0.5 + cabinH * 0.31, -doorLen * 0.5);
    glass.rotation.y = side * (Math.PI / 2);
    const handle = boxMesh(0.04, 0.045, 0.18, chromeM);
    handle.position.set(side * 0.065, lowerH * 0.5 - 0.09, -doorLen + 0.24);
    const badge = boxMesh(0.02, 0.16, 0.16, cachedMakeMat(0xfacc15, { metalness: 0.9, roughness: 0.25 }));
    badge.position.set(side * 0.07, 0.02, -doorLen * 0.5);
    const mirror = boxMesh(0.11, 0.075, 0.09, bodyM);
    mirror.position.set(side * 0.15, lowerH * 0.5 + 0.07, -0.14);
    pivot.add(panel, trim, glass, handle, badge, mirror);
    chassis.add(pivot);
    return pivot;
  }
  const doorL = buildDoor(-1), doorR = buildDoor(1);
  for (const side of [-1, 1]) {
    add(0.12, lowerH, 1.30, panelM, side * 0.96, lowerY, -1.25);
    const rg = new THREE.Mesh(new THREE.PlaneGeometry(1.18, cabinH * 0.6), glassM);
    rg.position.set(side * 0.97, lowerY + lowerH * 0.5 + cabinH * 0.31, -1.25);
    rg.rotation.y = side * (Math.PI / 2);
    chassis.add(rg);
  }

  add(1.34, 0.10, 0.36, carbonM, 0, 1.76, -0.2, false);
  const lr = boxMesh(0.58, 0.17, 0.32, cachedBasic(0xff1f2f));
  lr.position.set(0.33, 1.87, -0.2);
  const lb = boxMesh(0.58, 0.17, 0.32, cachedBasic(0x2f6bff));
  lb.position.set(-0.33, 1.87, -0.2);
  chassis.add(lr, lb);
  add(1.9, 0.12, 0.10, chromeM, 0, 0.58, 2.30);
  add(0.10, 0.50, 0.10, chromeM, -0.6, 0.48, 2.30);
  add(0.10, 0.50, 0.10, chromeM, 0.6, 0.48, 2.30);
  add(1.42, 0.24, 0.08, carbonM, 0, 0.52, 2.24, false);
  add(0.44, 0.14, 0.08, lampM, -0.68, 0.66, 2.24, false);
  add(0.44, 0.14, 0.08, lampM, 0.68, 0.66, 2.24, false);
  add(0.56, 0.14, 0.08, tailM, -0.64, 0.68, -2.24, false);
  add(0.56, 0.14, 0.08, tailM, 0.64, 0.68, -2.24, false);
  add(1.88, 0.22, 0.14, carbonM, 0, 0.36, -2.23, false);
  const spot = new THREE.Mesh(sharedCylGeo(0.07, 0.09, 0.12, 10), chromeM);
  spot.rotation.z = Math.PI / 2;
  spot.position.set(-0.92, 1.32, 0.86);
  chassis.add(spot);

  add(1.62, 0.15, 0.42, carbonM, 0, 0.97, 0.76, false);
  const laptop = boxMesh(0.30, 0.20, 0.04, cachedMakeMat(0x22d3ee, { emissive: 0x0891b2, emissiveIntensity: 0.8 }));
  laptop.position.set(0.24, 1.10, 0.62);
  laptop.rotation.x = -0.35;
  chassis.add(laptop);
  for (const side of [-1, 1]) {
    const cushion = boxMesh(0.48, 0.12, 0.52, carbonM);
    cushion.position.set(side * 0.4, 0.83, -0.26);
    const back = boxMesh(0.48, 0.38, 0.12, carbonM);
    back.position.set(side * 0.4, 1.07, -0.50);
    chassis.add(cushion, back);
  }
  const benchC = boxMesh(1.32, 0.12, 0.5, carbonM);
  benchC.position.set(0, 0.83, -0.86);
  const benchB = boxMesh(1.32, 0.38, 0.12, carbonM);
  benchB.position.set(0, 1.07, -1.08);
  chassis.add(benchC, benchB);

  const steer = new THREE.Group();
  steer.userData.studioName = 'Steering assembly';
  steer.position.set(-0.42, 1.14, 0.54);
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.035, 8, 20), carbonM);
  steer.add(wheelRim);
  const hub = new THREE.Mesh(sharedCylGeo(0.055, 0.055, 0.09, 8), chromeM);
  hub.rotation.x = Math.PI / 2;
  steer.add(hub);
  for (let s = 0; s < 3; s++) {
    const bar = boxMesh(0.035, 0.22, 0.035, chromeM);
    bar.rotation.z = s * Math.PI * 2 / 3;
    steer.add(bar);
  }
  chassis.add(steer);

  const tireGeo = sharedCylGeo(0.38, 0.38, 0.28, 18);
  const rimGeo = sharedCylGeo(0.24, 0.24, 0.295, 14);
  [[-0.98, 0.38, 1.38], [0.98, 0.38, 1.38], [-0.98, 0.38, -1.38], [0.98, 0.38, -1.38]]
    .forEach(([wx, wy, wz], idx) => {
      const steerPivot = new THREE.Group();
      steerPivot.userData.studioName = `${idx < 2 ? 'Front' : 'Rear'} ${idx % 2 === 0 ? 'left' : 'right'} wheel`;
      steerPivot.position.set(wx, wy, wz);
      const spin = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireM);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, chromeM);
      rim.rotation.z = Math.PI / 2;
      spin.add(tire, rim);
      steerPivot.add(spin);
      v.root.add(steerPivot);
      v.wheelPivots.push(steerPivot);
      v.wheelSpinners.push(spin);
    });

  const flameL = new THREE.Group(); flameL.visible = false; flameL.position.set(-0.52, 0.34, -2.35);
  const flameR = new THREE.Group(); flameR.visible = false; flameR.position.set(0.52, 0.34, -2.35);
  chassis.add(flameL, flameR);

  v.chassis = chassis;
  v.doorLeftPivot = doorL;
  v.doorRightPivot = doorR;
  v.steeringPivot = steer;
  v.flameL = flameL;
  v.flameR = flameR;
  v.windowMaterial = glassM;
  v.lr = lr;
  v.lb = lb;
  v.isPolice = true;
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

  const validHairstyles = age === 'child'
    ? ['short', 'parted', 'curly', 'afro', 'bob', 'ponytail', 'spiky']
    : HAIRSTYLES;

  const heightJitter = (rng() - 0.5) * 0.14;
  const baseHeight = { child: 1.24, teen: 1.62, adult: 1.75, senior: 1.67 }[age];

  return {
    age,
    height: Number((baseHeight + heightJitter).toFixed(2)),
    build: pick(['slim', 'average', 'average', 'athletic', 'heavy']),
    skinColor: SKIN_TONES[pick(skinKeys)],
    hairColor: HAIR_COLORS[pick(hairKeys)],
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

  const geometries = new Set();
  const materials = new Set();

  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => materials.add(m));
      } else {
        materials.add(obj.material);
      }
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
}