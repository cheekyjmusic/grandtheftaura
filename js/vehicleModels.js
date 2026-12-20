import * as THREE from 'three';
import { levelData } from './levelData.js';
import { makeMat } from './engine.js';

export const DEFAULT_SCALE = 1.35;
export const BUS_DEFAULT_SCALE = 1.2;
export const TRUCK_DEFAULT_SCALE = 1.2;
export const TRAILER_DEFAULT_SCALE = 1.2;
export const JETSKI_DEFAULT_SCALE = 1.25;

export const BUS_SEAT_ANCHORS = [
  [-0.62, 1.95, 3.30],
  [ 0.66, 1.95, 2.30],
  [-0.66, 1.95, 2.30],
  [ 0.66, 1.95, 1.20],
  [-0.66, 1.95, 1.20],
  [ 0.66, 1.95, 0.10],
  [-0.66, 1.95, 0.10],
  [ 0.66, 1.95, -1.00]
];

function createRemappedTexture(defaultFill) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = `rgb(${defaultFill}, ${defaultFill}, ${defaultFill})`;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return { canvas, tex };
}

const carBaseRough = createRemappedTexture(149);
const carClearcoatRough = createRemappedTexture(78);
const texLoader = new THREE.TextureLoader();
const carScratchBumpTex = texLoader.load('assets/textures/metal.png', (tex) => {
  const img = tex.image;
  if (!img || !img.width || !img.height) return;

  carBaseRough.canvas.width = img.width;
  carBaseRough.canvas.height = img.height;
  const rCtx = carBaseRough.canvas.getContext('2d');

  carClearcoatRough.canvas.width = img.width;
  carClearcoatRough.canvas.height = img.height;
  const cCtx = carClearcoatRough.canvas.getContext('2d');

  if (!rCtx || !cCtx) return;

  rCtx.drawImage(img, 0, 0);
  const rData = rCtx.getImageData(0, 0, img.width, img.height);
  const cData = cCtx.createImageData(img.width, img.height);

  const rd = rData.data;
  const cd = cData.data;
  for (let i = 0; i < rd.length; i += 4) {
    const lum = (rd[i] + rd[i + 1] + rd[i + 2]) / 3;
    const t = lum / 255;
    const baseVal = Math.round(104 + t * 90);
    rd[i] = baseVal;
    rd[i + 1] = baseVal;
    rd[i + 2] = baseVal;
    const coatVal = Math.round(56 + t * 45);
    cd[i] = coatVal;
    cd[i + 1] = coatVal;
    cd[i + 2] = coatVal;
    cd[i + 3] = 255;
  }
  rCtx.putImageData(rData, 0, 0);
  cCtx.putImageData(cData, 0, 0);
  carBaseRough.tex.needsUpdate = true;
  carClearcoatRough.tex.needsUpdate = true;
});
carScratchBumpTex.wrapS = THREE.RepeatWrapping;
carScratchBumpTex.wrapT = THREE.RepeatWrapping;

const _carUiTexCache = new Map();
function getCarUiTex(relPath, onAspect) {
  let entry = _carUiTexCache.get(relPath);
  if (!entry) {
    const e = { tex: null, aspect: null, listeners: [] };
    e.tex = texLoader.load(relPath, (loaded) => {
      const img = loaded.image;
      if (img && img.width && img.height) {
        e.aspect = img.width / img.height;
        for (const fn of e.listeners) fn(e.aspect);
        e.listeners.length = 0;
      }
      loaded.needsUpdate = true;
    });
    e.tex.wrapS = THREE.ClampToEdgeWrapping;
    e.tex.wrapT = THREE.ClampToEdgeWrapping;
    e.tex.minFilter = THREE.LinearMipmapLinearFilter;
    e.tex.magFilter = THREE.LinearFilter;
    e.tex.anisotropy = 4;
    if ('SRGBColorSpace' in THREE) e.tex.colorSpace = THREE.SRGBColorSpace;
    else if ('sRGBEncoding' in THREE) e.tex.encoding = THREE.sRGBEncoding;
    entry = e;
    _carUiTexCache.set(relPath, entry);
  }
  if (onAspect) {
    if (entry.aspect !== null) onAspect(entry.aspect);
    else entry.listeners.push(onAspect);
  }
  return entry.tex;
}

function getInteriorMats() {
  return {
    dash: sharedMat('veh_int_dash', () => makeMat(0x141923, {
      roughness: 0.78, metalness: 0.04, flatShading: false
    })),
    carpet: sharedMat('veh_int_carpet', () => makeMat(0x0b0f17, {
      roughness: 0.96, metalness: 0.02, flatShading: false
    })),
    alu: sharedMat('veh_int_alu', () => makeMat(0xcbd5e1, {
      roughness: 0.28, metalness: 0.88, envMapIntensity: 1.5, flatShading: false
    })),
    piano: sharedMat('veh_int_piano', () => makeMat(0x070a10, {
      roughness: 0.10, metalness: 0.22, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.65, flatShading: false
    })),
    ambient: sharedMat('veh_int_ambient', () => makeMat(0x38bdf8, {
      emissive: 0x0ea5e9, emissiveIntensity: 0.78, roughness: 0.20, metalness: 0.08, flatShading: false
    })),
    redBtn: sharedMat('veh_int_red_btn', () => makeMat(0xdc2626, {
      emissive: 0x991b1b, emissiveIntensity: 0.48, roughness: 0.30, metalness: 0.15, flatShading: false
    })),
    headliner: sharedMat('veh_int_headliner', () => makeMat(0x11161f, {
      roughness: 0.92, metalness: 0.02, flatShading: false
    })),
    soot: sharedMat('veh_exhaust_soot', () => makeMat(0x05070a, {
      roughness: 0.98, metalness: 0.06, side: THREE.DoubleSide, flatShading: false
    })),
    screenBack: sharedMat('veh_int_screen_back', () => makeMat(0x04060a, {
      roughness: 0.94, metalness: 0.04, flatShading: false
    }))
  };
}

function createFittedDisplay(maxW, maxH, relPath, studioName, emissiveIntensity = 0.95) {
  const intMats = getInteriorMats();
  const group = new THREE.Group();
  group.userData.studioName = studioName;

  const back = new THREE.Mesh(new THREE.PlaneGeometry(maxW + 0.004, maxH + 0.004), intMats.screenBack);
  back.position.z = -0.002;
  back.userData.noFuse = true;
  group.add(back);

  const mat = sharedMat('veh_ui_screen_' + relPath, () => new THREE.MeshStandardMaterial({
    color: 0x242830,
    map: getCarUiTex(relPath),
    emissive: 0xffffff,
    emissiveMap: getCarUiTex(relPath),
    emissiveIntensity,
    roughness: 0.14,
    metalness: 0.04,
    transparent: true,
    side: THREE.FrontSide
  }));

  const plane = new THREE.Mesh(new THREE.PlaneGeometry(maxW, maxH), mat);
  plane.userData.studioName = studioName + ' Image';
  group.add(plane);

  getCarUiTex(relPath, (aspect) => {
    const boxAspect = maxW / maxH;
    let fitW = maxW;
    let fitH = maxH;
    if (aspect > boxAspect) fitH = maxW / aspect;
    else fitW = maxH * aspect;
    plane.scale.set(fitW / maxW, fitH / maxH, 1);
  });

  return group;
}
carScratchBumpTex.repeat.set(3, 3);

const _geomCache = new Map();
function cachedGeo(key, factory) {
  let g = _geomCache.get(key);
  if (!g) {
    g = factory();
    _geomCache.set(key, g);
  }
  return g;
}

function getUnitBoxGeo() {
  return cachedGeo('unit_box_1', () => new THREE.BoxGeometry(1, 1, 1));
}

function getUnitCylGeo(radialSegments = 16) {
  return cachedGeo(`unit_cyl_${radialSegments}`, () => new THREE.CylinderGeometry(1, 1, 1, radialSegments));
}

function extrudeSideProfile(shape, width, {
  bevelEnabled = true,
  bevelThickness = 0.035,
  bevelSize = 0.03,
  bevelSegments = 3,
  curveSegments = 18
} = {}) {
  const depth = Math.max(0.02, width - (bevelEnabled ? bevelThickness * 2 : 0));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function extrudePlanform(shape, height, {
  bevelEnabled = true,
  bevelThickness = 0.03,
  bevelSize = 0.03,
  bevelSegments = 3,
  curveSegments = 16
} = {}) {
  const depth = Math.max(0.02, height - (bevelEnabled ? bevelThickness * 2 : 0));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createQuadGeo(pBL, pBR, pTR, pTL) {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array([
    pBL.x, pBL.y, pBL.z,
    pBR.x, pBR.y, pBR.z,
    pTR.x, pTR.y, pTR.z,
    pTL.x, pTL.y, pTL.z
  ]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  return geo;
}

const _upAxis = new THREE.Vector3(0, 1, 0);
const _tmpDir = new THREE.Vector3();
function orientBetween(mesh, pA, pB) {
  mesh.position.lerpVectors(pA, pB, 0.5);
  _tmpDir.subVectors(pB, pA);
  const len = _tmpDir.length();
  mesh.scale.set(1, Math.max(0.001, len), 1);
  if (len > 0.0001) {
    mesh.quaternion.setFromUnitVectors(_upAxis, _tmpDir.normalize());
  }
}


function getUnitWheelWellGeo() {
  return cachedGeo('unit_wheel_well', () => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true, 0, Math.PI);
    g.rotateZ(Math.PI / 2);
    g.rotateX(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  });
}

// ===========================================================================
// Shared geometry toolkit: curves, lofted surfaces, rounded boxes, static batching
// ===========================================================================
const _clamp01 = (t) => Math.max(0, Math.min(1, t));
const _lerp = (a, b, t) => a + (b - a) * t;
const _sstep = (a, b, t) => {
  const x = _clamp01((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};

/** Monotone cubic (PCHIP) curve through [x, y] points (x ascending). Returns f(x). */
function makeCurve(pts) {
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const h = [];
  const d = [];
  for (let i = 0; i < n - 1; i++) {
    h[i] = xs[i + 1] - xs[i];
    d[i] = (ys[i + 1] - ys[i]) / h[i];
  }
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i];
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

const _tmpV = new THREE.Vector3();
const _tmpN = new THREE.Vector3();
const _tmpNM = new THREE.Matrix3();
const _tmpObj = new THREE.Object3D();
const _identity = new THREE.Matrix4();

/** Matrix from position / euler rotation / scale. */
function xf(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _tmpObj.position.set(x, y, z);
  _tmpObj.rotation.set(rx, ry, rz);
  _tmpObj.scale.set(sx, sy, sz);
  _tmpObj.updateMatrix();
  return _tmpObj.matrix.clone();
}

/**
 * Concatenates geometries (position / normal / uv, indexed) applying a matrix to each.
 * Entries: { geo, m?: Matrix4, mat?: number }.  Geometries that carry material groups
 * keep them (re-bucketed so the result has at most one group per material index).
 */
function mergeGeos(list) {
  const prepared = list.filter((e) => e && e.geo);
  let vCount = 0;
  for (const e of prepared) {
    if (!e.geo.attributes.normal) { e.geo = e.geo.clone(); e.geo.computeVertexNormals(); }
    vCount += e.geo.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const buckets = new Map();
  let vOff = 0;
  for (const e of prepared) {
    const g = e.geo;
    const m = e.m || _identity;
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const t = g.attributes.uv;
    _tmpNM.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      _tmpV.fromBufferAttribute(p, i).applyMatrix4(m);
      const o = (vOff + i) * 3;
      pos[o] = _tmpV.x; pos[o + 1] = _tmpV.y; pos[o + 2] = _tmpV.z;
      _tmpN.fromBufferAttribute(n, i).applyMatrix3(_tmpNM).normalize();
      nor[o] = _tmpN.x; nor[o + 1] = _tmpN.y; nor[o + 2] = _tmpN.z;
      if (t) { uv[(vOff + i) * 2] = t.getX(i); uv[(vOff + i) * 2 + 1] = t.getY(i); }
    }
    const flip = m.determinant() < 0;
    const idx = g.index ? g.index.array : null;
    const total = idx ? idx.length : p.count;
    const ranges = !e.singleMaterial && g.groups && g.groups.length
      ? g.groups.map((gr) => ({ s: gr.start, c: gr.count, mat: gr.materialIndex }))
      : [{ s: 0, c: total, mat: e.mat || 0 }];
    for (const r of ranges) {
      let arr = buckets.get(r.mat);
      if (!arr) { arr = []; buckets.set(r.mat, arr); }
      for (let k = r.s; k < r.s + r.c; k += 3) {
        const a = (idx ? idx[k] : k) + vOff;
        const b = (idx ? idx[k + 1] : k + 1) + vOff;
        const c = (idx ? idx[k + 2] : k + 2) + vOff;
        if (flip) arr.push(a, c, b); else arr.push(a, b, c);
      }
    }
    vOff += p.count;
  }
  const mats = [...buckets.keys()].sort((a, b) => a - b);
  let iTotal = 0;
  for (const k of mats) iTotal += buckets.get(k).length;
  const index = vCount > 65535 ? new Uint32Array(iTotal) : new Uint16Array(iTotal);
  const out = new THREE.BufferGeometry();
  let cur = 0;
  for (const k of mats) {
    const arr = buckets.get(k);
    index.set(arr, cur);
    if (mats.length > 1) out.addGroup(cur, arr.length, k);
    cur += arr.length;
  }
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}

/**
 * Skins rings of [x,y,z] points into a surface.
 *  - quadMat(k, j) -> material index for the quad between stations k..k+1 and ring points j..j+1
 *    (return -1 to leave a hole)
 *  - capStart / capEnd: material index for flat fan caps (-1 = open)
 *  - inward: build with inward-facing normals (for liners / interiors)
 * Winding is auto-oriented so normals face away from the shape's centroid.
 */
function loftGeo(rings, { closed = true, quadMat = null, capStart = -1, capEnd = -1, inward = false } = {}) {
  const K = rings.length;
  const M = rings[0].length;
  const segs = closed ? M : M - 1;
  const pos = [];
  const uv = [];
  let cx = 0, cy = 0, cz = 0;
  for (let k = 0; k < K; k++) {
    for (let j = 0; j < M; j++) {
      const p = rings[k][j];
      pos.push(p[0], p[1], p[2]);
      uv.push(k / (K - 1), j / (M - 1));
      cx += p[0]; cy += p[1]; cz += p[2];
    }
  }
  const nV = K * M;
  cx /= nV; cy /= nV; cz /= nV;

  const buckets = new Map();
  const push = (m, a, b, c) => {
    let arr = buckets.get(m);
    if (!arr) { arr = []; buckets.set(m, arr); }
    arr.push(a, b, c);
  };
  for (let k = 0; k < K - 1; k++) {
    for (let j = 0; j < segs; j++) {
      const m = quadMat ? quadMat(k, j) : 0;
      if (m < 0) continue;
      const j2 = (j + 1) % M;
      const a = k * M + j, b = k * M + j2, c = (k + 1) * M + j2, d = (k + 1) * M + j;
      push(m, a, b, c);
      push(m, a, c, d);
    }
  }
  // decide global orientation of the skin
  let score = 0;
  const tri = (a, b, c) => {
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3] - ax, by = pos[b * 3 + 1] - ay, bz = pos[b * 3 + 2] - az;
    const ccx = pos[c * 3] - ax, ccy = pos[c * 3 + 1] - ay, ccz = pos[c * 3 + 2] - az;
    const nx = by * ccz - bz * ccy, ny = bz * ccx - bx * ccz, nz = bx * ccy - by * ccx;
    const fx = ax + (bx + ccx) / 3 - cx, fy = ay + (by + ccy) / 3 - cy, fz = az + (bz + ccz) / 3 - cz;
    return nx * fx + ny * fy + nz * fz;
  };
  for (const arr of buckets.values()) {
    for (let i = 0; i < arr.length; i += 3) score += tri(arr[i], arr[i + 1], arr[i + 2]);
  }
  const flipAll = (score < 0) !== inward;
  if (flipAll) {
    for (const arr of buckets.values()) {
      for (let i = 0; i < arr.length; i += 3) { const t = arr[i + 1]; arr[i + 1] = arr[i + 2]; arr[i + 2] = t; }
    }
  }
  // caps (own vertices -> flat shading)
  const addCap = (k, mat) => {
    if (mat < 0) return;
    let mx = 0, my = 0, mz = 0;
    for (let j = 0; j < M; j++) { mx += rings[k][j][0]; my += rings[k][j][1]; mz += rings[k][j][2]; }
    mx /= M; my /= M; mz /= M;
    const base = pos.length / 3;
    pos.push(mx, my, mz); uv.push(0.5, 0.5);
    for (let j = 0; j < M; j++) { const p = rings[k][j]; pos.push(p[0], p[1], p[2]); uv.push(0.5, j / (M - 1)); }
    const outward = (k === 0 ? -1 : 1) * Math.sign(rings[K - 1][0][2] - rings[0][0][2] || 1);
    for (let j = 0; j < M; j++) {
      const a = base, b = base + 1 + j, c = base + 1 + ((j + 1) % M);
      // orient: normal should point along 'outward' z direction relative to the loft centroid
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const ux = pos[b * 3] - ax, uy = pos[b * 3 + 1] - ay, uz = pos[b * 3 + 2] - az;
      const vx = pos[c * 3] - ax, vy = pos[c * 3 + 1] - ay, vz = pos[c * 3 + 2] - az;
      const nz = ux * vy - uy * vx;
      const wantPositive = (mz - cz) > 0;
      const good = (nz > 0) === wantPositive;
      if (good !== inward) push(mat, a, b, c); else push(mat, a, c, b);
    }
  };
  addCap(0, capStart);
  addCap(K - 1, capEnd);

  const mats = [...buckets.keys()].sort((a, b) => a - b);
  let total = 0;
  for (const m of mats) total += buckets.get(m).length;
  const vCount = pos.length / 3;
  const index = vCount > 65535 ? new Uint32Array(total) : new Uint16Array(total);
  const geo = new THREE.BufferGeometry();
  let cur = 0;
  for (const m of mats) {
    const arr = buckets.get(m);
    index.set(arr, cur);
    if (mats.length > 1) geo.addGroup(cur, arr.length, m);
    cur += arr.length;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Box with all edges rounded (exact superellipse-free: spherical corner octants). */
function roundedBoxGeo(w, h, d, r = 0.05, seg = 2, q = 2) {
  const key = `rbox_${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}_${r.toFixed(3)}_${seg}_${q}`;
  return cachedGeo(key, () => {
    const rr = Math.max(0.0005, Math.min(r, w * 0.49, h * 0.49, d * 0.49));
    const hw = w / 2, hh = h / 2, hd = d / 2;
    const stations = [];
    for (let i = 0; i <= seg; i++) {
      const phi = (Math.PI / 2) * (1 - i / seg);
      stations.push({ z: -hd + rr * (1 - Math.sin(phi)), inset: rr * (1 - Math.cos(phi)), rc: rr * Math.cos(phi) });
    }
    for (let i = seg; i >= 0; i--) {
      const phi = (Math.PI / 2) * (1 - i / seg);
      stations.push({ z: hd - rr * (1 - Math.sin(phi)), inset: rr * (1 - Math.cos(phi)), rc: rr * Math.cos(phi) });
    }
    const corners = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]];
    const rings = stations.map((s) => {
      const ring = [];
      const ax = hw - s.inset, ay = hh - s.inset;
      for (const [sx, sy, c] of corners) {
        const ccx = sx * (ax - s.rc), ccy = sy * (ay - s.rc);
        for (let i = 0; i <= q; i++) {
          const a = (c * Math.PI) / 2 + (i / q) * (Math.PI / 2);
          ring.push([ccx + s.rc * Math.cos(a), ccy + s.rc * Math.sin(a), s.z]);
        }
      }
      return ring;
    });
    return loftGeo(rings, { capStart: 0, capEnd: 0 });
  });
}

/**
 * Collects many small parts into one geometry per "slot" (material). Baked results are cached
 * by key, so every vehicle of the same type shares the same GPU buffers.
 */
class PartBatch {
  constructor() { this.slots = new Map(); }
  add(slot, geo, m) {
    let arr = this.slots.get(slot);
    if (!arr) { arr = []; this.slots.set(slot, arr); }
    arr.push({ geo, m: m || _identity });
    return this;
  }
  /** add a part and its X-mirror */
  addPair(slot, geo, m) {
    this.add(slot, geo, m);
    const mir = new THREE.Matrix4().makeScale(-1, 1, 1).multiply(m || _identity);
    return this.add(slot, geo, mir);
  }
  box(slot, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.add(slot, getUnitBoxGeo(), xf(x, y, z, rx, ry, rz, w, h, d));
  }
  boxPair(slot, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.addPair(slot, getUnitBoxGeo(), xf(x, y, z, rx, ry, rz, w, h, d));
  }
  rbox(slot, w, h, d, r, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.add(slot, roundedBoxGeo(w, h, d, r), xf(x, y, z, rx, ry, rz));
  }
  rboxPair(slot, w, h, d, r, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.addPair(slot, roundedBoxGeo(w, h, d, r), xf(x, y, z, rx, ry, rz));
  }
  /** cylinder along its local Y axis, then rotated */
  cyl(slot, rTop, rBot, h, seg, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.add(slot, new THREE.CylinderGeometry(rTop, rBot, h, seg), xf(x, y, z, rx, ry, rz));
  }
  cylPair(slot, rTop, rBot, h, seg, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.addPair(slot, new THREE.CylinderGeometry(rTop, rBot, h, seg), xf(x, y, z, rx, ry, rz));
  }
  sphere(slot, r, x, y, z, sx = 1, sy = 1, sz = 1, wSeg = 12, hSeg = 8) {
    return this.add(slot, new THREE.SphereGeometry(r, wSeg, hSeg), xf(x, y, z, 0, 0, 0, sx, sy, sz));
  }
  bake() {
    const out = {};
    for (const [slot, arr] of this.slots) out[slot] = mergeGeos(arr);
    return out;
  }
}

const _bakedCache = new Map();
function bakedParts(key, build) {
  let b = _bakedCache.get(key);
  if (!b) {
    const pb = new PartBatch();
    build(pb);
    b = pb.bake();
    _bakedCache.set(key, b);
  }
  return b;
}

/** Turns baked slot geometries into meshes under `parent`. flags: { slot: {cast, receive} } */
function attachBaked(parent, baked, mats, flags = {}) {
  const made = {};
  for (const slot of Object.keys(baked)) {
    const mat = mats[slot];
    if (!mat) continue;
    const mesh = new THREE.Mesh(baked[slot], mat);
    const f = flags[slot] || {};
    mesh.castShadow = !!f.cast;
    mesh.receiveShadow = !!f.receive;
    parent.add(mesh);
    made[slot] = mesh;
  }
  return made;
}

/**
 * Post-pass: inside every group, fuses un-named, un-referenced leaf meshes that share a material
 * (and shadow flags) into a single mesh. Names, pivots, animated parts and anything in `keep`
 * are left exactly as they were, so game code that drives them is unaffected.
 */
function collectRefs(result) {
  const refs = new Set();
  const visit = (v) => {
    if (!v) return;
    if (v.isObject3D) refs.add(v);
    else if (Array.isArray(v)) v.forEach(visit);
  };
  Object.values(result).forEach(visit);
  return refs;
}

function fuseStaticMeshes(root, keep) {
  const fuse = (group) => {
    for (const child of group.children.slice()) {
      if (!child.isMesh && child.children.length) fuse(child);
    }
    const buckets = new Map();
    for (const c of group.children) {
      if (!c.isMesh || keep.has(c) || c.userData.studioName || c.userData.noFuse) continue;
      if (!c.visible || c.children.length || Array.isArray(c.material)) continue;
      if (c.isInstancedMesh || c.isSkinnedMesh || !c.geometry.attributes.position) continue;
      const key = `${c.material.uuid}|${c.castShadow ? 1 : 0}|${c.receiveShadow ? 1 : 0}|${c.renderOrder}`;
      let b = buckets.get(key);
      if (!b) { b = []; buckets.set(key, b); }
      b.push(c);
    }
    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      const first = list[0];
      const glazing = first.material.userData.vehicleWindow;
      const geo = mergeGeos(list.map(c => {
        c.updateMatrix();
        return { geo:c.geometry, m:c.matrix, singleMaterial:glazing };
      }));
      if (glazing) {
        let start = 0;
        geo.userData.panes = list.map(({geometry}) => {
          const count = geometry.index?.count ?? geometry.attributes.position.count;
          const pane = {start,count};
          start += count;
          return pane;
        });
      }
      const mesh = new THREE.Mesh(geo, first.material);
      mesh.castShadow = first.castShadow;
      mesh.receiveShadow = first.receiveShadow;
      mesh.renderOrder = first.renderOrder;
      for (const c of list) group.remove(c);
      group.add(mesh);
    }
  };
  fuse(root);
}

/** Final pass every builder runs on its result. */
function finalizeVehicle(result) {
  const keep = collectRefs(result);
  fuseStaticMeshes(result.root, keep);
  return result;
}


// ===========================================================================
// Wheels: baked to 4-5 meshes each (tire / rim / dark / rotor [+ caliper]) and cached by size.
// Local frame: axle = X, "outward" = +X (mirrored for left-hand wheels).
// ===========================================================================
function _lathe(pts, segs) {
  const g = new THREE.LatheGeometry(pts.map(([r, a]) => new THREE.Vector2(r, a)), segs);
  g.rotateZ(-Math.PI / 2); // lathe axis Y -> +X
  return g;
}

/** Tapered bar between two points (flat-shaded, 12 tris). Used for spokes. */
function taperedBarGeo(pA, pB, w0, w1, t0, t1) {
  const d = new THREE.Vector3().subVectors(pB, pA);
  const ex = new THREE.Vector3(1, 0, 0);
  const s = new THREE.Vector3().crossVectors(d, ex).normalize();   // tangential
  const u = new THREE.Vector3().crossVectors(s, d).normalize();    // roughly axial
  const corner = (p, w, t, sx, ux) => p.clone().addScaledVector(s, sx * w * 0.5).addScaledVector(u, ux * t * 0.5);
  const A = [corner(pA, w0, t0, -1, -1), corner(pA, w0, t0, 1, -1), corner(pA, w0, t0, 1, 1), corner(pA, w0, t0, -1, 1)];
  const B = [corner(pB, w1, t1, -1, -1), corner(pB, w1, t1, 1, -1), corner(pB, w1, t1, 1, 1), corner(pB, w1, t1, -1, 1)];
  const quads = [
    [A[3], A[2], A[1], A[0]], [B[0], B[1], B[2], B[3]],
    [A[0], A[1], B[1], B[0]], [A[1], A[2], B[2], B[1]], [A[2], A[3], B[3], B[2]], [A[3], A[0], B[0], B[3]]
  ];
  const pos = [];
  for (const [a, b, c, e] of quads) pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, e.x, e.y, e.z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  // make sure faces point away from the bar's centre
  const mid = pA.clone().add(pB).multiplyScalar(0.5);
  const n = g.attributes.normal;
  const p = g.attributes.position;
  let dot = 0;
  for (let i = 0; i < p.count; i++) {
    dot += n.getX(i) * (p.getX(i) - mid.x) + n.getY(i) * (p.getY(i) - mid.y) + n.getZ(i) * (p.getZ(i) - mid.z);
  }
  if (dot < 0) {
    for (let i = 0; i < p.count; i += 3) {
      const ax = p.getX(i + 1), ay = p.getY(i + 1), az = p.getZ(i + 1);
      p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
      p.setXYZ(i + 2, ax, ay, az);
    }
    g.computeVertexNormals();
  }
  return g;
}

function _tireProfile(R, W, rimR, round) {
  const sw = R - rimR;
  const half = round
    ? [ // motorcycle: rounded crown
      [rimR * 0.97, 0.36 * W], [rimR + sw * 0.18, 0.46 * W], [rimR + sw * 0.52, 0.50 * W],
      [rimR + sw * 0.80, 0.43 * W], [R - sw * 0.07, 0.30 * W], [R, 0.14 * W]
    ]
    : [
      [rimR * 0.96, 0.40 * W], [rimR * 1.02, 0.475 * W], [rimR + sw * 0.34, 0.505 * W],
      [rimR + sw * 0.70, 0.485 * W], [R - sw * 0.07, 0.40 * W], [R * 0.9985, 0.30 * W], [R, 0.18 * W]
    ];
  const neg = half.map(([r, a]) => [r, -a]);
  const pos = half.slice().reverse().map(([r, a]) => [r, a]);
  return [...neg, ...pos];
}

function _buildWheelParts(pb, { R, W, sideSign, isFront, style, withCaliper }) {
  const B = new THREE.Matrix4().makeScale(sideSign, 1, 1);
  const add = (slot, geo, m) => pb.add(slot, geo, m ? B.clone().multiply(m) : B);
  const heavy = style === 'heavy';
  const bike = style === 'bike';
  const rimR = R * (heavy ? 0.60 : bike ? 0.72 : 0.70);
  const segT = heavy ? 20 : bike ? 22 : 26;
  const segR = heavy ? 18 : bike ? 18 : 22;

  // tire
  add('tire', _lathe(_tireProfile(R, W, rimR, bike), segT));

  // inner barrel (dark) and polished outer lip
  if (!heavy) add('dark', _lathe([
    [rimR * 0.97, -0.44 * W], [rimR * 0.90, -0.36 * W], [rimR * 0.87, -0.12 * W],
    [rimR * 0.87, 0.12 * W], [rimR * 0.91, 0.30 * W], [rimR * 0.96, 0.38 * W]
  ], segR));
  add('rim', _lathe([
    [rimR * 0.94, 0.38 * W], [rimR * 1.00, 0.42 * W], [rimR * 1.03, 0.46 * W],
    [rimR * 1.03, 0.49 * W], [rimR * 0.97, 0.505 * W]
  ], segR));

  const hubR = rimR * (heavy ? 0.30 : bike ? 0.16 : 0.24);

  if (heavy) {
    // steel disc wheel face (rim -> hub) with hand holes and a lug ring
    add('rim', _lathe([
      [rimR * 0.97, 0.45 * W], [rimR * 0.82, 0.42 * W], [rimR * 0.64, 0.40 * W],
      [rimR * 0.58, 0.33 * W], [hubR * 1.5, 0.33 * W], [hubR * 1.25, 0.40 * W], [0.001, 0.40 * W]
    ], segR));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.26;
      const rr = rimR * 0.47;
      add('dark', new THREE.CylinderGeometry(rimR * 0.085, rimR * 0.085, 0.01 * W, 6),
        xf(0.405 * W, Math.cos(a) * rr, Math.sin(a) * rr, 0, 0, -Math.PI / 2));
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const rr = hubR * 1.18;
      add('rim', new THREE.CylinderGeometry(rimR * 0.034, rimR * 0.034, 0.05 * W, 5),
        xf(0.43 * W, Math.cos(a) * rr, Math.sin(a) * rr, 0, 0, -Math.PI / 2));
    }
    add('rim', new THREE.CylinderGeometry(hubR * 0.85, hubR * 0.95, 0.10 * W, 14), xf(0.44 * W, 0, 0, 0, 0, -Math.PI / 2));
    add('dark', new THREE.CylinderGeometry(hubR * 0.40, hubR * 0.40, 0.11 * W, 10), xf(0.445 * W, 0, 0, 0, 0, -Math.PI / 2));
    // drum / rotor stand-in
    add('rotor', new THREE.CylinderGeometry(rimR * 0.62, rimR * 0.62, 0.07 * W, 18), xf(0.06 * W, 0, 0, 0, 0, -Math.PI / 2));
  } else if (bike) {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const a2 = a + 0.5 * (i % 2 ? 1 : -1);
      const pA = new THREE.Vector3(0.05 * W * (i % 2 ? 1 : -1), Math.cos(a2) * hubR, Math.sin(a2) * hubR);
      const pB = new THREE.Vector3(0, Math.cos(a) * rimR * 0.93, Math.sin(a) * rimR * 0.93);
      add('rim', taperedBarGeo(pA, pB, 0.006, 0.006, 0.006, 0.006));
    }
    add('rim', new THREE.CylinderGeometry(hubR, hubR, 0.16 * W + 0.03, 14), xf(0, 0, 0, 0, 0, -Math.PI / 2));
    add('rotor', new THREE.CylinderGeometry(rimR * 0.44, rimR * 0.44, 0.012, 22), xf(0.30 * W, 0, 0, 0, 0, -Math.PI / 2));
  } else {
    // 5 twin-spoke alloy
    const xA = 0.30 * W;
    const xB = 0.43 * W;
    for (let i = 0; i < 5; i++) {
      const base = (i / 5) * Math.PI * 2;
      for (const s of [-1, 1]) {
        const a0 = base + s * 0.17;
        const a1 = base + s * 0.30;
        const rA = hubR * 0.85;
        const rB = rimR * 0.93;
        const pA = new THREE.Vector3(xA, Math.cos(a0) * rA, Math.sin(a0) * rA);
        const pB = new THREE.Vector3(xB, Math.cos(a1) * rB, Math.sin(a1) * rB);
        add('rim', taperedBarGeo(pA, pB, R * 0.062, R * 0.092, W * 0.11, W * 0.08));
      }
    }
    add('rim', new THREE.CylinderGeometry(hubR, hubR * 1.05, 0.10 * W, 16), xf(xA + 0.01, 0, 0, 0, 0, -Math.PI / 2));
    add('dark', new THREE.CylinderGeometry(hubR * 0.52, hubR * 0.52, 0.11 * W, 12), xf(xA + 0.016, 0, 0, 0, 0, -Math.PI / 2));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
      const rr = hubR * 0.78;
      add('dark', new THREE.CylinderGeometry(R * 0.014, R * 0.014, 0.05 * W, 5),
        xf(xA + 0.05 * W + 0.018, Math.cos(a) * rr, Math.sin(a) * rr, 0, 0, -Math.PI / 2));
    }
    // ventilated rotor
    add('rotor', new THREE.CylinderGeometry(R * 0.47, R * 0.47, 0.08 * W, 20), xf(0.10 * W, 0, 0, 0, 0, -Math.PI / 2));
    add('rotor', new THREE.CylinderGeometry(R * 0.20, R * 0.20, 0.16 * W, 14), xf(0.14 * W, 0, 0, 0, 0, -Math.PI / 2));
    if (withCaliper) {
      const zSign = isFront ? -1 : 1;
      const rot = R * 0.47;
      pb.add('caliper', roundedBoxGeo(W * 0.30, R * 0.34, R * 0.22, 0.012),
        B.clone().multiply(xf(0.10 * W + W * 0.10, R * 0.14, zSign * rot * 0.78, zSign * 0.32, 0, 0)));
    }
  }
}

function createWheelAssembly({
  radius = 0.38,
  width = 0.28,
  side = -1,
  isFront = true,
  isHeavy = false,
  style = null,
  tireMat,
  rimMat,
  rotorMat,
  caliperMat,
  darkMat,
  studioName = 'Wheel'
}) {
  const steerPivot = new THREE.Group();
  steerPivot.userData.studioName = studioName;
  const spinGroup = new THREE.Group();
  steerPivot.add(spinGroup);

  const sideSign = side < 0 ? -1 : 1;
  const wstyle = style || (isHeavy ? 'heavy' : 'car');
  const withCaliper = !isHeavy && !!caliperMat && wstyle === 'car';
  const key = `wheel_${wstyle}_${radius.toFixed(3)}_${width.toFixed(3)}_${sideSign}_${isFront ? 1 : 0}_${withCaliper ? 1 : 0}`;
  const baked = bakedParts(key, (pb) => _buildWheelParts(pb, { R: radius, W: width, sideSign, isFront, style: wstyle, withCaliper }));

  const tire = new THREE.Mesh(baked.tire, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  spinGroup.add(tire);
  if (baked.rim) spinGroup.add(new THREE.Mesh(baked.rim, rimMat));
  if (baked.dark) spinGroup.add(new THREE.Mesh(baked.dark, darkMat));
  if (baked.rotor) spinGroup.add(new THREE.Mesh(baked.rotor, rotorMat));
  if (baked.caliper && caliperMat) steerPivot.add(new THREE.Mesh(baked.caliper, caliperMat));

  return { steerPivot, spinGroup };
}


// ===========================================================================
// Shared material recipes (same makeMat options the engine already understands)
// ===========================================================================
const _sharedMatCache = new Map();
function sharedMat(key, factory) {
  let m = _sharedMatCache.get(key);
  if (!m) {
    m = factory();
    _sharedMatCache.set(key, m);
  }
  return m;
}

function makePaintMat(hex, {
  repeatX = 6, repeatY = 6, metalness = 0.62, roughness = 0.62,
  clearcoat = 0.95, clearcoatRoughness = 0.40, envMapIntensity = 1.5, bump = 0.008
} = {}) {
  const key = 'paint_' + hex + '_' + repeatX + '_' + repeatY + '_' + metalness + '_' + roughness + '_' + clearcoat + '_' + bump;
  return sharedMat(key, () => {
    const m = makeMat(hex, {
      isCarMetal: true, texType: 'metallicflake', repeatX, repeatY,
      metalness, roughness, clearcoat, clearcoatRoughness, envMapIntensity, flatShading: false
    });
    m.roughnessMap = carBaseRough.tex;
    m.clearcoatRoughnessMap = carClearcoatRough.tex;
    m.bumpMap = carScratchBumpTex;
    m.bumpScale = bump;
    m.needsUpdate = true;
    return m;
  });
}

function makeGlassMat(vehicleWindow = true) {
  const glass = makeMat(0x355663, {
    metalness: 0.30, roughness: 0.06, clearcoat: 1.0, envMapIntensity: 1.95,
    transparent: true, opacity: 0.49, depthWrite: false, side: THREE.DoubleSide, flatShading: false
  });
  glass.userData.vehicleWindow = vehicleWindow;
  glass.userData.authoredPBR = true;
  return glass;
}

function getDetailMats() {
  return {
    hlCover: sharedMat('veh_hl_cover', () => makeMat(0xdbeafe, {
      metalness: 0.14, roughness: 0.05, clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 2.25,
      transparent: true, opacity: 0.30, depthWrite: false, side: THREE.DoubleSide, flatShading: false
    })),
    tlCover: sharedMat('veh_tl_cover', () => makeMat(0x991b1b, {
      emissive: 0x7f1d1d, emissiveIntensity: 0.22,
      metalness: 0.10, roughness: 0.08, clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.95,
      transparent: true, opacity: 0.56, depthWrite: false, side: THREE.DoubleSide, flatShading: false
    })),
    reflector: sharedMat('veh_hl_reflector', () => makeMat(0xf1f5f9, {
      metalness: 0.98, roughness: 0.09, envMapIntensity: 2.2, side: THREE.DoubleSide, flatShading: false
    })),
    drl: sharedMat('veh_hl_drl_white', () => makeMat(0xffffff, {
      emissive: 0xe0f2fe, emissiveIntensity: 1.45, roughness: 0.16, metalness: 0.08, flatShading: false
    })),
    beam: sharedMat('veh_hl_beam', () => makeMat(0xfefce8, {
      emissive: 0xfef08a, emissiveIntensity: 2.15, roughness: 0.10, metalness: 0.05,
      transparent: true, opacity: 0.92, flatShading: false
    })),
    tlLed: sharedMat('veh_tl_led', () => makeMat(0xff2424, {
      emissive: 0xef4444, emissiveIntensity: 1.45, roughness: 0.18, metalness: 0.08, flatShading: false
    })),
    rev: sharedMat('veh_tl_rev', () => makeMat(0xf8fafc, {
      emissive: 0xe2e8f0, emissiveIntensity: 0.65, roughness: 0.18, metalness: 0.10, flatShading: false
    })),
    amber: sharedMat('veh_amber_led', () => makeMat(0xf59e0b, {
      emissive: 0xf59e0b, emissiveIntensity: 1.05, roughness: 0.20, metalness: 0.08, flatShading: false
    })),
    soot: sharedMat('veh_exhaust_soot', () => makeMat(0x05070a, {
      roughness: 0.98, metalness: 0.06, side: THREE.DoubleSide, flatShading: false
    })),
    steel: sharedMat('veh_exhaust_steel', () => makeMat(0xd4dce6, {
      metalness: 0.92, roughness: 0.24, envMapIntensity: 1.6, flatShading: false
    })),
    rubber: sharedMat('veh_rubber_blade', () => makeMat(0x0b0f16, {
      roughness: 0.92, metalness: 0.04, flatShading: false
    }))
  };
}


function createSeatAssembly({
  width = 0.50,
  depth = 0.52,
  backHeight = 0.48,
  bolster = 0.06,
  recline = 0.18,
  withHeadrest = true,
  pedestalHeight = 0,
  upholsteryMat,
  shellMat,
  accentMat = null,
  studioName = 'Seat'
}) {
  const intMats = getInteriorMats();
  const seat = new THREE.Group();
  seat.userData.studioName = studioName;

  if (pedestalHeight > 0) {
    const ped = new THREE.Mesh(
      roundedBoxGeo(width * 0.34, pedestalHeight, depth * 0.38, 0.02, 1, 2),
      shellMat
    );
    ped.position.set(0, pedestalHeight * 0.5, 0);
    seat.add(ped);
  } else {
    // Slide rails & adjustment bar under floor-mounted seats
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.028, depth * 0.92), intMats.alu);
      rail.position.set(side * (width * 0.34), -0.014, 0);
      seat.add(rail);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, width * 0.62, 8), intMats.alu);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 0.005, depth * 0.48);
    seat.add(bar);
  }

  const baseY = pedestalHeight;
  const panShape = new THREE.Shape();
  const halfD = depth * 0.5;
  const panH = 0.10;
  panShape.moveTo(-halfD, 0);
  panShape.lineTo(halfD - 0.04, 0.015);
  panShape.quadraticCurveTo(halfD + 0.02, panH * 0.6, halfD - 0.03, panH + 0.022);
  panShape.lineTo(-halfD + 0.04, panH - 0.01);
  panShape.quadraticCurveTo(-halfD - 0.01, panH * 0.5, -halfD, 0);

  const centerW = Math.max(0.18, width - bolster * 2);
  const centerCushion = new THREE.Mesh(
    extrudeSideProfile(panShape, centerW, { bevelThickness: 0.018, bevelSize: 0.015, bevelSegments: 2, curveSegments: 6 }),
    upholsteryMat
  );
  centerCushion.position.set(0, baseY, 0);
  seat.add(centerCushion);

  // Subtle ribbed cushion pleats + rolled front thigh pad
  for (let i = 0; i < 3; i++) {
    const pleat = new THREE.Mesh(
      roundedBoxGeo(centerW * 0.86, 0.018, depth * 0.17, 0.008, 1, 2),
      intMats.dash
    );
    pleat.position.set(0, baseY + panH + 0.002 + i * 0.004, -halfD * 0.42 + i * (depth * 0.24));
    pleat.rotation.x = -0.05;
    seat.add(pleat);
  }

  if (bolster > 0.01) {
    const sidePan = new THREE.Mesh(
      extrudeSideProfile(panShape, bolster * 1.05, { bevelThickness: 0.016, bevelSize: 0.014, bevelSegments: 2, curveSegments: 6 }),
      accentMat || upholsteryMat
    );
    sidePan.scale.set(1, 1.36, 0.96);
    for (const side of [-1, 1]) {
      const b = sidePan.clone();
      b.position.set(side * (centerW * 0.5 + bolster * 0.45), baseY + 0.008, -0.01);
      seat.add(b);
    }
    const hingeKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.022, 10), intMats.dash);
    hingeKnob.rotation.z = Math.PI / 2;
    hingeKnob.position.set(width * 0.51, baseY + 0.075, -halfD + 0.08);
    seat.add(hingeKnob);
  }

  const backPivot = new THREE.Group();
  backPivot.position.set(0, baseY + panH * 0.7, -halfD + 0.06);
  backPivot.rotation.x = -recline;
  seat.add(backPivot);

  const backCore = new THREE.Mesh(
    roundedBoxGeo(centerW * 1.02, backHeight, 0.095, 0.025, 2, 2),
    upholsteryMat
  );
  backCore.position.set(0, backHeight * 0.5, 0.01);
  backPivot.add(backCore);

  // Ribbed lumbar & torso insert panels
  for (let i = 0; i < 4; i++) {
    const panel = new THREE.Mesh(
      roundedBoxGeo(centerW * 0.80, backHeight * 0.16, 0.024, 0.009, 1, 2),
      intMats.dash
    );
    panel.position.set(0, backHeight * (0.18 + i * 0.20), 0.052);
    backPivot.add(panel);
  }

  const backShell = new THREE.Mesh(
    roundedBoxGeo(width * 0.96, backHeight * 0.98, 0.044, 0.018, 2, 2),
    shellMat
  );
  backShell.position.set(0, backHeight * 0.5, -0.042);
  backPivot.add(backShell);

  // Rear seat-back map pocket
  const pocket = new THREE.Mesh(roundedBoxGeo(width * 0.68, backHeight * 0.34, 0.018, 0.006, 1, 2), intMats.dash);
  pocket.position.set(0, backHeight * 0.32, -0.066);
  backPivot.add(pocket);

  if (bolster > 0.01) {
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(
        roundedBoxGeo(bolster * 1.15, backHeight * 0.88, 0.135, 0.025, 2, 2),
        accentMat || upholsteryMat
      );
      wing.position.set(side * (centerW * 0.5 + bolster * 0.42), backHeight * 0.48, 0.032);
      wing.rotation.y = -side * 0.24;
      backPivot.add(wing);
    }
  }

  // Sport bucket harness pass-through bezels
  if (bolster >= 0.045) {
    for (const side of [-1, 1]) {
      const port = new THREE.Mesh(roundedBoxGeo(0.072, 0.038, 0.095, 0.012, 1, 2), intMats.soot);
      port.position.set(side * (centerW * 0.24), backHeight * 0.86, 0.008);
      const rim = new THREE.Mesh(roundedBoxGeo(0.082, 0.046, 0.018, 0.012, 1, 2), intMats.alu);
      rim.position.set(side * (centerW * 0.24), backHeight * 0.86, 0.052);
      backPivot.add(port, rim);
    }
  }

  if (withHeadrest) {
    const hrH = Math.min(0.19, backHeight * 0.36);
    const hrW = Math.min(0.25, width * 0.50);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.085, 8), intMats.alu);
      post.position.set(side * (hrW * 0.28), backHeight + 0.02, 0.0);
      backPivot.add(post);
    }
    const hr = new THREE.Mesh(
      roundedBoxGeo(hrW, hrH, 0.090, 0.032, 2, 2),
      accentMat || upholsteryMat
    );
    hr.position.set(0, backHeight + hrH * 0.56, 0.020);
    hr.rotation.x = 0.12;
    backPivot.add(hr);
  }

  // Inboard seatbelt latch buckle
  if (pedestalHeight === 0 && width <= 0.52) {
    const latchSide = studioName.toLowerCase().includes('driver') ? 1 : -1;
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.11, 0.030), intMats.soot);
    stalk.position.set(latchSide * (width * 0.50), baseY + 0.11, -0.04);
    stalk.rotation.x = 0.25;
    const head = new THREE.Mesh(roundedBoxGeo(0.026, 0.048, 0.044, 0.008, 1, 2), intMats.soot);
    head.position.set(latchSide * (width * 0.50), baseY + 0.165, -0.025);
    const btn = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.016, 0.022), intMats.redBtn);
    btn.position.set(latchSide * (width * 0.50), baseY + 0.188, -0.022);
    seat.add(stalk, head, btn);
  }

  return seat;
}

function createSideMirror({
  side = -1,
  bodyMat,
  trimMat,
  mirrorGlassMat,
  isBus = false,
  isTruck = false
}) {
  const g = new THREE.Group();
  const s = side < 0 ? -1 : 1;

  if (isTruck) {
    const topArm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 8), trimMat);
    topArm.rotation.z = Math.PI / 2;
    topArm.position.set(s * 0.16, 0.24, 0);

    const botArm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 8), trimMat);
    botArm.rotation.z = Math.PI / 2;
    botArm.position.set(s * 0.16, -0.24, 0);

    const braceArm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 8), trimMat);
    braceArm.rotation.set(0.32, 0, Math.PI / 2);
    braceArm.position.set(s * 0.16, 0.18, 0.06);

    const verticalRail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 8), trimMat);
    verticalRail.position.set(s * 0.31, 0, 0);

    const mainHousing = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.44, 0.20), trimMat);
    mainHousing.position.set(s * 0.28, 0.04, 0);

    const mainGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.40), mirrorGlassMat);
    mainGlass.position.set(s * 0.28, 0.04, -0.103);
    mainGlass.rotation.y = Math.PI;

    const spotHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.04, 14), trimMat);
    spotHousing.rotation.x = Math.PI / 2;
    spotHousing.position.set(s * 0.28, -0.24, 0);

    const spotGlass = new THREE.Mesh(new THREE.CircleGeometry(0.066, 14), mirrorGlassMat);
    spotGlass.position.set(s * 0.28, -0.24, -0.022);
    spotGlass.rotation.y = Math.PI;

    g.add(topArm, botArm, braceArm, verticalRail, mainHousing, mainGlass, spotHousing, spotGlass);
  } else if (isBus) {
    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8), trimMat);
    upperArm.rotation.z = Math.PI / 2;
    upperArm.position.set(s * 0.16, 0.12, 0);

    const lowerArm = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.30, 8), trimMat);
    lowerArm.rotation.z = s * 1.15;
    lowerArm.position.set(s * 0.14, -0.04, 0);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.38, 0.17), trimMat);
    housing.position.set(s * 0.32, 0.0, 0);

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.34), mirrorGlassMat);
    glass.position.set(s * 0.32, 0.0, -0.088);
    glass.rotation.y = Math.PI;

    g.add(upperArm, lowerArm, housing, glass);
  } else {
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.03, 0.06), trimMat);
    stalk.position.set(s * 0.06, 0.01, 0);
    stalk.rotation.z = s * 0.22;

    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 7), bodyMat);
    cap.scale.set(1.25, 0.72, 1.45);
    cap.position.set(s * 0.14, 0.035, -0.01);

    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.048, 12), mirrorGlassMat);
    glass.scale.set(1.3, 0.75, 1);
    glass.position.set(s * 0.14, 0.035, -0.105);
    glass.rotation.y = Math.PI;

    g.add(stalk, cap, glass);
  }
  mirrorGlassMat.userData.vehicleMirrorGlass = true;
  g.traverse((part) => {
    if (part.isMesh && part.material === mirrorGlassMat) part.userData.vehicleMirrorGlass = true;
  });
  return g;
}

function createSteeringAssembly({
  radius = 0.24,
  rimMat,
  spokeMat,
  accentMat = null,
  studioName = 'Steering assembly'
}) {
  const intMats = getInteriorMats();
  const isSport = radius <= 0.23;
  const pivot = new THREE.Group();
  pivot.userData.studioName = studioName;

  const wheel = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.132, 12, 28), rimMat);
  wheel.userData.studioName = 'Steering wheel';
  pivot.add(wheel);

  // Sport 10-and-2 ergonomic grip swells
  for (const sx of [-1, 1]) {
    const grip = new THREE.Mesh(
      new THREE.TorusGeometry(radius, radius * 0.146, 10, 8, 0.38),
      intMats.dash
    );
    grip.rotation.z = Math.PI * 0.5 + (sx < 0 ? 0.58 : -0.96);
    pivot.add(grip);
  }

  if (accentMat) {
    const topBand = new THREE.Mesh(
      new THREE.TorusGeometry(radius, radius * 0.142, 8, 10, 0.24),
      accentMat
    );
    topBand.rotation.z = Math.PI * 0.5 - 0.12;
    pivot.add(topBand);
  }

  // Sculpted airbag center hub + metallic emblem ring
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.31, radius * 0.34, radius * 0.25, 18),
    intMats.dash
  );
  hub.rotation.x = Math.PI / 2;
  hub.position.z = 0.005;
  pivot.add(hub);

  const hubRing = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.16, radius * 0.018, 8, 18),
    spokeMat
  );
  hubRing.position.z = -radius * 0.125;
  pivot.add(hubRing);

  const badge = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.11, radius * 0.11, radius * 0.05, 14),
    accentMat || spokeMat
  );
  badge.rotation.x = Math.PI / 2;
  badge.position.z = -radius * 0.12;
  pivot.add(badge);

  // Proper 3-spoke layout: 6, 3, and 9 o'clock so upper half stays completely clear of the speedometer
  for (const angle of [0, Math.PI * 0.5, -Math.PI * 0.5]) {
    const spoke = new THREE.Mesh(
      roundedBoxGeo(radius * 0.15, radius * 0.68, radius * 0.09, radius * 0.025, 1, 2),
      spokeMat
    );
    spoke.position.set(Math.sin(angle) * radius * 0.50, -Math.cos(angle) * radius * 0.50, 0.002);
    spoke.rotation.z = angle;
    pivot.add(spoke);

    if (angle !== 0 && isSport) {
      const pad = new THREE.Mesh(roundedBoxGeo(radius * 0.22, radius * 0.17, radius * 0.05, radius * 0.02, 1, 2), intMats.piano);
      pad.position.set(Math.sin(angle) * radius * 0.52, 0.006, -radius * 0.045);
      pivot.add(pad);
      for (const bOff of [-0.045, 0.045]) {
        const dot = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.045, radius * 0.045, radius * 0.02), intMats.alu);
        dot.position.set(Math.sin(angle) * radius * 0.52 + bOff * radius, 0.006, -radius * 0.072);
        pivot.add(dot);
      }
    }
  }

  // Twin brushed-aluminum paddle shifters on sporty wheels
  if (isSport) {
    for (const sx of [-1, 1]) {
      const paddle = new THREE.Mesh(
        roundedBoxGeo(radius * 0.16, radius * 0.44, 0.012, 0.005, 1, 2),
        intMats.alu
      );
      paddle.position.set(sx * radius * 0.56, radius * 0.14, radius * 0.16);
      paddle.rotation.y = sx * 0.18;
      pivot.add(paddle);
    }
  }

  // Steering column shroud + turn-signal & wiper stalks extending forward (+Z into dash)
  const shroud = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.24, radius * 0.30, radius * 0.90, 14),
    intMats.dash
  );
  shroud.rotation.x = Math.PI / 2;
  shroud.position.set(0, -radius * 0.02, radius * 0.52);
  pivot.add(shroud);

  for (const sx of [-1, 1]) {
    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.036, radius * 0.028, radius * 0.46, 8),
      intMats.dash
    );
    stalk.rotation.z = Math.PI / 2;
    stalk.position.set(sx * radius * 0.42, radius * 0.08, radius * 0.36);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.042, radius * 0.042, radius * 0.08, 8), intMats.alu);
    tip.rotation.z = Math.PI / 2;
    tip.position.set(sx * radius * 0.64, radius * 0.08, radius * 0.36);
    pivot.add(stalk, tip);
  }

  return pivot;
}

const _exhaustFlameMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.92 });
const _exhaustFlameCoreMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 });

function _buildRolledExhaustTipGeo(radius, length, slashCut, vertical) {
  const key = 'ex_rolled_' + radius.toFixed(3) + '_' + length.toFixed(3) + '_' + (slashCut ? 1 : 0) + '_' + (vertical ? 1 : 0);
  return cachedGeo(key, () => {
    const pts = [
      new THREE.Vector2(radius * 0.97, -length * 0.5),
      new THREE.Vector2(radius * 1.00, length * 0.34),
      new THREE.Vector2(radius * 1.01, length * 0.44),
      new THREE.Vector2(radius * 0.985, length * 0.495),
      new THREE.Vector2(radius * 0.91, length * 0.50),
      new THREE.Vector2(radius * 0.855, length * 0.46),
      new THREE.Vector2(radius * 0.84, length * 0.32)
    ];
    const g = new THREE.LatheGeometry(pts, 20);
    if (slashCut) {
      const pos = g.attributes.position;
      const shear = vertical ? length * 0.28 : length * 0.22;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = Math.max(0, (y + length * 0.34) / Math.max(0.01, length * 0.84));
        const dirVal = vertical ? (-z / Math.max(0.001, radius)) : (z / Math.max(0.001, radius));
        pos.setY(i, y + dirVal * shear * t);
      }
    }
    if (!vertical) g.rotateX(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  });
}

function createExhaustAssembly({
  chromeMat,
  darkMat,
  radius = 0.072,
  length = 0.26,
  flameScale = 1.0,
  vertical = false,
  dual = false,
  slashCut = false,
  muffler = false,
  stackStyle = false,
  tipSpacing = 0.145,
  pipeLength = 0.42
}) {
  const dm = getDetailMats();
  const sootMat = dm.soot;
  const steelMat = dm.steel;
  const rKey = radius.toFixed(3) + '_' + length.toFixed(3);
  const tipGroup = new THREE.Group();

  const buildOneTip = (xOff, zOff) => {
    const sub = new THREE.Group();
    sub.position.set(xOff, 0, zOff);

    const tipMesh = new THREE.Mesh(_buildRolledExhaustTipGeo(radius, length, slashCut || stackStyle, vertical), chromeMat);
    tipMesh.castShadow = true;
    sub.add(tipMesh);

    const boreGeo = cachedGeo('ex_bore2_' + rKey + '_' + (vertical ? 1 : 0), () => {
      const g = new THREE.CylinderGeometry(radius * 0.835, radius * 0.835, length * 0.82, 16, 1, true);
      if (!vertical) g.rotateX(-Math.PI / 2);
      return g;
    });
    const bore = new THREE.Mesh(boreGeo, sootMat);
    if (vertical) bore.position.y = -length * 0.06;
    else bore.position.z = length * 0.06;
    sub.add(bore);

    const capGeo = cachedGeo('ex_cap_' + rKey + '_' + (vertical ? 1 : 0), () => {
      const g = new THREE.CircleGeometry(radius * 0.835, 16);
      if (vertical) g.rotateX(-Math.PI / 2);
      else g.rotateY(Math.PI);
      return g;
    });
    const cap = new THREE.Mesh(capGeo, sootMat);
    if (vertical) cap.position.y = -length * 0.45;
    else cap.position.z = length * 0.45;
    sub.add(cap);

    const baffleGeo = cachedGeo('ex_baf_' + rKey + '_' + (vertical ? 1 : 0), () => {
      const g = new THREE.TorusGeometry(radius * 0.66, radius * 0.045, 6, 14);
      if (vertical) g.rotateX(Math.PI / 2);
      return g;
    });
    const baffle = new THREE.Mesh(baffleGeo, darkMat);
    if (vertical) baffle.position.y = length * 0.08;
    else baffle.position.z = -length * 0.08;
    sub.add(baffle);

    const clampGeo = cachedGeo('ex_clamp_' + rKey + '_' + (vertical ? 1 : 0), () => {
      const g = new THREE.CylinderGeometry(radius * 1.07, radius * 1.07, length * 0.14, 16);
      if (!vertical) g.rotateX(-Math.PI / 2);
      return g;
    });
    const clamp = new THREE.Mesh(clampGeo, steelMat);
    if (vertical) clamp.position.y = -length * 0.36;
    else clamp.position.z = length * 0.36;
    sub.add(clamp);

    if (vertical && stackStyle) {
      const flapPivot = new THREE.Group();
      flapPivot.position.set(0, length * 0.50 + length * 0.18, -radius * 0.94);
      flapPivot.rotation.x = -0.44;
      const flapDisc = new THREE.Mesh(
        cachedGeo('ex_flap_' + radius.toFixed(3), () => new THREE.CylinderGeometry(radius * 1.04, radius * 1.04, 0.014, 16)),
        chromeMat
      );
      flapDisc.position.set(0, 0.01, radius * 0.94);
      const flapArm = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.024, radius * 0.65), steelMat);
      flapArm.position.set(0, 0.022, radius * 0.30);
      const counterWeight = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.028, 0.045), darkMat);
      counterWeight.position.set(0, 0.024, -0.025);
      flapPivot.add(flapDisc, flapArm, counterWeight);
      sub.add(flapPivot);
    }

    tipGroup.add(sub);
  };

  if (dual && !vertical) {
    buildOneTip(-tipSpacing * 0.5, 0.010);
    buildOneTip(tipSpacing * 0.5, -0.012);
    const yMerge = new THREE.Mesh(
      new THREE.BoxGeometry(tipSpacing + radius * 1.5, radius * 0.95, 0.16),
      steelMat
    );
    yMerge.position.set(0, 0, length * 0.5 + 0.06);
    tipGroup.add(yMerge);
  } else {
    buildOneTip(0, 0);
  }

  if (muffler && !vertical) {
    const canZ = length * 0.5 + pipeLength * 0.52;
    const can = new THREE.Mesh(
      roundedBoxGeo(radius * (dual ? 3.8 : 2.9), radius * 1.75, Math.max(0.24, pipeLength * 0.72), radius * 0.55, 1, 2),
      steelMat
    );
    can.position.set(0, 0.01, canZ);
    const inlet = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.68, radius * 0.68, pipeLength * 0.65, 10), steelMat);
    inlet.rotation.x = Math.PI / 2;
    inlet.position.set(0, 0.01, canZ + pipeLength * 0.50);
    const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 6), darkMat);
    hanger.position.set(0, radius * 1.1, canZ);
    tipGroup.add(can, inlet, hanger);
  }

  const fKey = radius.toFixed(3) + '_' + flameScale.toFixed(2);
  const flame = new THREE.Group();
  const makeFlamePair = (xOff, zOff) => {
    const fg = new THREE.Group();
    fg.position.set(xOff, 0, zOff);
    const fOuter = new THREE.Mesh(
      cachedGeo('ex_fouter_' + fKey, () => new THREE.ConeGeometry(radius * 1.75, 0.88 * flameScale, 10)),
      _exhaustFlameMat
    );
    const fInner = new THREE.Mesh(
      cachedGeo('ex_finner_' + fKey, () => new THREE.ConeGeometry(radius * 0.88, 0.48 * flameScale, 10)),
      _exhaustFlameCoreMat
    );
    if (vertical) {
      fOuter.position.y = 0.44 * flameScale;
      fInner.position.y = 0.25 * flameScale;
    } else {
      fOuter.rotation.x = -Math.PI / 2;
      fOuter.position.z = -0.44 * flameScale;
      fInner.rotation.x = -Math.PI / 2;
      fInner.position.z = -0.25 * flameScale;
    }
    fg.add(fOuter, fInner);
    flame.add(fg);
  };
  if (dual && !vertical) {
    makeFlamePair(-tipSpacing * 0.5, 0.010);
    makeFlamePair(tipSpacing * 0.5, -0.012);
  } else {
    makeFlamePair(0, 0);
  }
  flame.visible = false;

  return { tipGroup, flame };
}

function addWiperAssembly(addBox, addCyl, {
  pivot,
  normal,
  up,
  armLen = 0.28,
  bladeLen = 0.48,
  sweepAngle = 0.18,
  bladeAngle = 0.08,
  sweepDir = -1,
  bladeBias = 0,
  lift = 0.018,
  scale = 1.0,
  pantograph = false
}) {
  const n = new THREE.Vector3(normal[0], normal[1], normal[2]).normalize();
  const u = new THREE.Vector3(up[0], up[1], up[2]);
  u.addScaledVector(n, -u.dot(n)).normalize();
  const r = new THREE.Vector3().crossVectors(u, n).normalize();
  const p0 = new THREE.Vector3(pivot[0], pivot[1], pivot[2]);

  const toW = (rv, uv, nv) => p0.clone().addScaledVector(r, rv).addScaledVector(u, uv).addScaledVector(n, nv);

  const orientSeg = (slot, a, b, thickN, widthL) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 0.001) return;
    dir.divideScalar(len);
    const nrm = n.clone().addScaledVector(dir, -n.dot(dir)).normalize();
    const lat = new THREE.Vector3().crossVectors(dir, nrm).normalize();
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const m = new THREE.Matrix4().makeBasis(dir, nrm, lat);
    m.setPosition(mid);
    m.multiply(new THREE.Matrix4().makeScale(len, thickN, widthL));
    addBox(slot, m);
  };

  const orientCyl = (slot, center, radTop, radBot, h) => {
    const q = new THREE.Quaternion().setFromUnitVectors(_upAxis, n);
    const m = new THREE.Matrix4().compose(center, q, new THREE.Vector3(1, 1, 1));
    addCyl(slot, radTop, radBot, h, 10, m);
  };

  // Rubber cowl grommet boot and pivot nut cap
  orientCyl('rubber', toW(0, 0, lift * 0.15), 0.019 * scale, 0.026 * scale, 0.026 * scale);
  orientCyl('trim', toW(0, 0, lift * 0.90), 0.013 * scale, 0.015 * scale, 0.014 * scale);

  const ca = Math.cos(sweepAngle);
  const sa = Math.sin(sweepAngle);
  const armBase = toW(0, 0, lift * 0.85);
  const armEnd = toW(sweepDir * ca * armLen, sa * armLen, lift + 0.010 * scale);
  orientSeg('trim', armBase, armEnd, 0.009 * scale, 0.015 * scale);

  if (pantograph) {
    const rOff = 0.044 * scale;
    const secBase = toW(rOff, -0.014 * scale, lift * 0.85);
    const secEnd = toW(rOff + sweepDir * ca * armLen, sa * armLen - 0.014 * scale, lift + 0.010 * scale);
    orientCyl('rubber', toW(rOff, -0.014 * scale, lift * 0.15), 0.014 * scale, 0.019 * scale, 0.022 * scale);
    orientSeg('trim', secBase, secEnd, 0.008 * scale, 0.012 * scale);
    orientSeg('trim', armEnd, secEnd, 0.011 * scale, 0.020 * scale);
  }

  // U-hook junction clip
  const cb = Math.cos(bladeAngle);
  const sb = Math.sin(bladeAngle);
  const clipA = toW(sweepDir * ca * armLen - sweepDir * cb * 0.020 * scale, sa * armLen - sb * 0.020 * scale, lift + 0.008 * scale);
  const clipB = toW(sweepDir * ca * armLen + sweepDir * cb * 0.020 * scale, sa * armLen + sb * 0.020 * scale, lift + 0.008 * scale);
  orientSeg('trim', clipA, clipB, 0.014 * scale, 0.018 * scale);

  // 5-segment bowed aerodynamic beam blade + rubber squeegee strip touching glass
  const segs = 5;
  const cxR = sweepDir * ca * armLen + sweepDir * cb * bladeBias;
  const cxU = sa * armLen + sb * bladeBias;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs - 0.5;
    const t1 = (i + 1) / segs - 0.5;
    const tm = (t0 + t1) * 0.5;
    const arch0 = (1 - 4 * t0 * t0) * 0.009 * scale;
    const arch1 = (1 - 4 * t1 * t1) * 0.009 * scale;
    const taper = 1 - Math.abs(tm) * 0.55;

    const s0r = cxR + sweepDir * cb * (t0 * bladeLen);
    const s0u = cxU + sb * (t0 * bladeLen);
    const s1r = cxR + sweepDir * cb * (t1 * bladeLen);
    const s1u = cxU + sb * (t1 * bladeLen);

    orientSeg('trim', toW(s0r, s0u, lift + arch0), toW(s1r, s1u, lift + arch1), 0.008 * scale * taper, 0.013 * scale);
    orientSeg('rubber', toW(s0r, s0u, 0.006 * scale), toW(s1r, s1u, 0.006 * scale), 0.009 * scale, 0.005 * scale);
  }
}

function createWiperMesh(opts, trimMat, rubberMat) {
  const g = new THREE.Group();
  const unitBox = getUnitBoxGeo();
  addWiperAssembly(
    (slot, m) => {
      const mesh = new THREE.Mesh(unitBox, slot === 'rubber' ? rubberMat : trimMat);
      mesh.applyMatrix4(m);
      g.add(mesh);
    },
    (slot, rT, rB, h, seg, m) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rT, rB, h, seg), slot === 'rubber' ? rubberMat : trimMat);
      mesh.applyMatrix4(m);
      g.add(mesh);
    },
    opts
  );
  return g;
}

// ===========================================================================
// Car body: lofted shell (paint) + greenhouse (paint / glass / headliner) + door skins
// Material slots on the shell mesh: 0 paint, 1 interior, 2 glass, 3 dark trim, 4 accent stripe
// ===========================================================================
const CAR_CFG = {
  sedan: {
    noseZ: 2.34, tailZ: -2.30, Ln: 0.52, Lt: 0.46,
    belt: 0.98, roof: 1.48, sill: 0.25, ra: 0.415,
    wMid: 1.00, flareF: 0.085, flareR: 0.105, tum: 0.075, rb: 0.10, rt: 0.12,
    ytPts: [[-2.30, 0.78], [-2.18, 0.92], [-1.95, 1.00], [-1.62, 1.01], [-1.2, 0.99], [-0.5, 0.98], [0.98, 0.98], [1.18, 0.96], [1.5, 0.90], [1.85, 0.83], [2.15, 0.77], [2.34, 0.72]],
    crownPts: [[-2.30, 0.01], [-1.8, 0.025], [-1.3, 0.0], [0.9, 0.0], [1.3, 0.02], [2.34, 0.015]],
    doorFrontZ: 0.72, doorLen: 1.32, lowerY: 0.62,
    baseFrontZ: 0.98, roofFrontZ: 0.30, roofRearZ: -1.10, baseRearZ: -1.62, wRoof: 0.60,
    bPillar: true
  },
  coupe: {
    noseZ: 2.34, tailZ: -2.30, Ln: 0.50, Lt: 0.44,
    belt: 0.92, roof: 1.36, sill: 0.25, ra: 0.415,
    wMid: 1.00, flareF: 0.09, flareR: 0.11, tum: 0.075, rb: 0.10, rt: 0.12,
    ytPts: [[-2.30, 0.80], [-2.18, 0.92], [-1.95, 0.97], [-1.55, 0.96], [-1.0, 0.94], [-0.4, 0.92], [0.84, 0.92], [1.1, 0.93], [1.4, 0.91], [1.75, 0.84], [2.05, 0.76], [2.34, 0.68]],
    crownPts: [[-2.30, 0.01], [-1.8, 0.03], [-1.3, 0.0], [0.8, 0.0], [1.3, 0.025], [2.34, 0.02]],
    doorFrontZ: 0.54, doorLen: 1.44, lowerY: 0.62,
    baseFrontZ: 0.84, roofFrontZ: 0.12, roofRearZ: -0.88, baseRearZ: -1.42, wRoof: 0.62,
    bPillar: false
  },
  supercar: {
    noseZ: 2.34, tailZ: -2.30, Ln: 0.58, Lt: 0.44,
    belt: 0.85, roof: 1.21, sill: 0.24, ra: 0.415,
    wMid: 1.00, flareF: 0.09, flareR: 0.125, tum: 0.085, rb: 0.10, rt: 0.12,
    ytPts: [[-2.30, 0.76], [-2.15, 0.86], [-1.9, 0.92], [-1.5, 0.93], [-1.2, 0.90], [-0.6, 0.86], [0.9, 0.86], [1.1, 0.89], [1.4, 0.90], [1.7, 0.80], [2.0, 0.68], [2.34, 0.52]],
    crownPts: [[-2.30, 0.0], [-1.9, 0.03], [-1.3, 0.02], [0.9, 0.0], [1.2, -0.04], [1.5, -0.07], [2.0, -0.05], [2.34, -0.03]],
    doorFrontZ: 0.62, doorLen: 1.34, lowerY: 0.54,
    baseFrontZ: 1.02, roofFrontZ: 0.30, roofRearZ: -0.62, baseRearZ: -1.20, wRoof: 0.56,
    bPillar: false
  }
};

// body ring (30 points). 0 bottom centre, 1 bottom mid, 2-5 bottom arc, 6-8 wall, 9-12 shoulder arc, 13-14 top, 15 top centre
const RING_M = 30;
const RING_SIDE_BOTTOM = 6;   // last wall index kept for the rocker panel / door lower edge
const RING_SIDE_SHOULDER = 12; // end of shoulder arc
function carRing(w, yb, yt, { rb, rt, tum, crown = 0 }) {
  const h = Math.max(0.02, yt - yb);
  const rbc = Math.min(rb, h * 0.30, w * 0.45);
  const rtc = Math.min(rt, h * 0.30, w * 0.45);
  const wt = w - tum;
  const half = [];
  half.push([0, yb]);
  half.push([(w - rbc) * 0.5, yb]);
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 2 + (i / 3) * (Math.PI / 2);
    half.push([w - rbc + rbc * Math.cos(a), yb + rbc + rbc * Math.sin(a)]);
  }
  const y0 = yb + rbc;
  const y1 = yt - rtc;
  const wallT = [0.2, 0.5, 0.8];
  for (const t of wallT) {
    half.push([_lerp(w, wt, t) + 0.012 * Math.sin(Math.PI * t), _lerp(y0, y1, t)]);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 3) * (Math.PI / 2);
    half.push([wt - rtc + rtc * Math.cos(a), y1 + rtc * Math.sin(a)]);
  }
  const xTop = Math.max(0.01, wt - rtc);
  for (const f of [0.62, 0.22]) half.push([xTop * f, yt + crown * (1 - f * f)]);
  half.push([0, yt + crown]);
  const out = half.slice();
  for (let i = 14; i >= 1; i--) out.push([-half[i][0], half[i][1]]);
  return out; // length 30
}

function buildCarShell(variant) {
  const cfg = CAR_CFG[variant];
  const { belt, roof, sill, ra, tum } = cfg;
  const ytC = makeCurve(cfg.ytPts);
  const crownC = makeCurve(cfg.crownPts);
  const zW = 1.38;
  const wy = 0.38;
  const flare = (z) => cfg.flareF * Math.exp(-Math.pow((z - zW) / 0.62, 2)) + cfg.flareR * Math.exp(-Math.pow((z + zW) / 0.62, 2));
  const wAt = (z) => cfg.wMid + flare(z);
  const ybAt = (z) => {
    let y = sill;
    for (const wz of [zW, -zW]) {
      const dz = Math.abs(z - wz);
      if (dz < ra) y = Math.max(y, wy + Math.sqrt(ra * ra - dz * dz));
      else if (dz < ra + 0.08) y = Math.max(y, _lerp(wy, sill, _sstep(ra, ra + 0.08, dz)));
    }
    return y;
  };
  const superf = (u) => Math.pow(1 - Math.pow(1 - u, 2.6), 1 / 2.6);
  const ringParams = (z, nf = 1, lift = 0) => {
    const w = wAt(z) * nf;
    return { w, yb: ybAt(z) + lift, yt: ytC(z), o: { rb: cfg.rb, rt: cfg.rt, tum: tum * nf, crown: crownC(z) * nf } };
  };
  const ring3 = (z, nf = 1, lift = 0) => {
    const p = ringParams(z, nf, lift);
    return carRing(p.w, p.yb, p.yt, p.o).map(([x, y]) => [x, y, z]);
  };

  const archPts = (lo, hi) => {
    const set = [];
    for (const wz of [zW, -zW]) {
      for (let d = -90; d <= 90; d += 15) set.push(wz + ra * Math.sin((d * Math.PI) / 180));
      set.push(wz + ra + 0.05, wz - ra - 0.05);
    }
    for (let z = Math.ceil(lo * 10) / 10; z <= hi; z += 0.1) set.push(z);
    return set.filter((z) => z > lo + 0.012 && z < hi - 0.012);
  };
  const dedupe = (arr, minGap = 0.02) => {
    const s = arr.slice().sort((a, b) => b - a);
    const out = [];
    for (const z of s) if (!out.length || out[out.length - 1] - z > minGap) out.push(z);
    return out;
  };
  const noseU = [0.04, 0.10, 0.19, 0.31, 0.46, 0.63, 0.81, 1.0];

  // ---- front section: nose tip -> door front (cap = interior) -------------------------------
  const frontRings = [];
  for (const u of noseU) frontRings.push(ring3(cfg.noseZ - cfg.Ln * u, superf(u), 0.035 * (1 - u)));
  for (const z of dedupe(archPts(cfg.doorFrontZ, cfg.noseZ - cfg.Ln))) frontRings.push(ring3(z));
  frontRings.push(ring3(cfg.doorFrontZ));
  const ringDark = (k, j) => (j === 28 || j === 29 || j === 0 || j === 1 ? 3 : 0);
  const stripe = (j) => (j === 14 || j === 15) ? 4 : 0; // two centre quads on the top
  const frontGeo = loftGeo(frontRings, {
    capStart: 0, capEnd: 1,
    quadMat: (k, j) => (j === 14 || j === 15 ? 4 : ringDark(k, j))
  });

  // ---- rear section: door rear -> tail tip ----------------------------------------------------
  const rearRings = [ring3(cfg.doorFrontZ - cfg.doorLen)];
  const tailEndZ = cfg.tailZ + cfg.Lt;
  for (const z of dedupe(archPts(tailEndZ, cfg.doorFrontZ - cfg.doorLen))) rearRings.push(ring3(z));
  rearRings.push(ring3(tailEndZ));
  for (const u of noseU.slice().reverse().slice(1)) rearRings.push(ring3(cfg.tailZ + cfg.Lt * u, superf(u), 0.03 * (1 - u)));
  const rearGeo = loftGeo(rearRings, {
    capStart: 1, capEnd: 0,
    quadMat: (k, j) => (j === 14 || j === 15 ? 4 : ringDark(k, j))
  });

  // ---- rocker strip between the doors (floor edge + sill) ----------------------------------
  const doorRearZ = cfg.doorFrontZ - cfg.doorLen;
  const rockerRings = [ring3(cfg.doorFrontZ), ring3((cfg.doorFrontZ + doorRearZ) / 2), ring3(doorRearZ)];
  const rockerGeo = loftGeo(rockerRings, {
    quadMat: (k, j) => {
      const keep = (j >= 24 && j <= 29) || (j >= 0 && j <= RING_SIDE_BOTTOM - 1);
      if (!keep) return -1;
      return j === 28 || j === 29 || j === 0 || j === 1 ? 3 : 0;
    }
  });

  // ---- greenhouse ----------------------------------------------------------------------------
  const H = roof - belt;
  const roofC = makeCurve([
    [cfg.baseRearZ, belt + 0.004],
    [_lerp(cfg.baseRearZ, cfg.roofRearZ, 0.45), belt + H * 0.40],
    [_lerp(cfg.baseRearZ, cfg.roofRearZ, 0.80), belt + H * 0.80],
    [cfg.roofRearZ, roof - 0.030],
    [cfg.roofRearZ + 0.30, roof - 0.004],
    [(cfg.roofRearZ + cfg.roofFrontZ) / 2, roof + 0.004],
    [cfg.roofFrontZ - 0.20, roof - 0.004],
    [cfg.roofFrontZ, roof - 0.034],
    [_lerp(cfg.roofFrontZ, cfg.baseFrontZ, 0.30), belt + H * 0.76],
    [_lerp(cfg.roofFrontZ, cfg.baseFrontZ, 0.62), belt + H * 0.38],
    [cfg.baseFrontZ, belt + 0.004]
  ]);
  const wBeltAt = (z) => wAt(z) - tum - Math.min(cfg.rt, 0.3 * (ytC(z) - ybAt(z)));
  const gh = (z) => {
    const yRoof = roofC(z);
    const hh = yRoof - belt;
    const railH = Math.min(0.055, hh * 0.4);
    const yEdge = yRoof - railH;
    const wB = wBeltAt(z);
    const wE = _lerp(wB, cfg.wRoof, _sstep(0, 0.22, hh));
    const xG = Math.max(0.02, wE - 0.06 - 0.075);
    const right = [
      [wB, belt],
      [_lerp(wB, wE, 0.5) + 0.010, _lerp(belt, yEdge, 0.5)],
      [wE, yEdge],
      [wE - 0.018, yRoof - railH * 0.35],
      [wE - 0.060, yRoof],
      [xG, yRoof + 0.004],
      [xG * 0.45, yRoof + 0.014],
      [0, yRoof + 0.020]
    ];
    const left = right.slice(0, 7).map(([x, y]) => [-x, y]);          // g0'..g6' (belt -> up)
    const ringPts = left.concat([right[7]], right.slice(0, 7).reverse()); // ... centre ... g6..g0
    return ringPts.map(([x, y]) => [x, y, z]);
  };
  // kinds per ring segment (14 segments)
  const KINDS = ['W', 'W', 'R', 'R', 'R', 'T', 'T', 'T', 'T', 'R', 'R', 'R', 'W', 'W'];
  const ghZs = [];
  for (let z = cfg.baseFrontZ; z >= cfg.baseRearZ - 1e-6; z -= 0.06) ghZs.push(z);
  const extra = [cfg.roofFrontZ, cfg.roofRearZ, cfg.doorFrontZ, doorRearZ, cfg.doorFrontZ - 0.02, doorRearZ + 0.02,
    doorRearZ - 0.07, doorRearZ - 0.03, cfg.baseRearZ, cfg.baseFrontZ, cfg.doorFrontZ + 0.04, doorRearZ - 0.12];
  const ghStations = dedupe(ghZs.concat(extra.filter((z) => z <= cfg.baseFrontZ && z >= cfg.baseRearZ)), 0.012);
  const ghRings = ghStations.map(gh);
  const inDoor = (z) => z < cfg.doorFrontZ - 0.012 && z > doorRearZ + 0.012;
  const inBPillar = (z) => cfg.bPillar && z < doorRearZ + 0.012 && z > doorRearZ - 0.085;
  const ghMat = (k, j) => {
    const z = (ghStations[k] + ghStations[k + 1]) / 2;
    const kind = KINDS[j];
    if (kind === 'R') return 0;
    if (kind === 'W') {
      if (inDoor(z)) return -1;
      if (inBPillar(z)) return 0;
      if (z < cfg.baseRearZ + 0.07 || z > cfg.baseFrontZ - 0.03) return 0;
      return j < 2 ? 5 : 6;
    }
    // Temporary slots preserve pane index ranges through mergeGeos.
    if (z >= cfg.roofFrontZ) return 7;
    if (z <= cfg.roofRearZ) return 8;
    return (j === 6 || j === 7) ? 4 : 0;
  };
  const ghGeo = loftGeo(ghRings, { closed: false, quadMat: ghMat });

  // headliner: inward-facing, slightly shrunk copy under the painted parts of the greenhouse
  const linerRings = ghRings.map((r) => r.map(([x, y, z]) => [x * 0.93, belt + (y - belt) * 0.93 - 0.01, z]));
  const linerGeo = loftGeo(linerRings, {
    closed: false, inward: true,
    quadMat: (k, j) => {
      const m = ghMat(k, j);
      return (m === 0 || m === 4) ? 1 : -1;
    }
  });

  const shell = mergeGeos([{ geo: frontGeo }, { geo: rearGeo }, { geo: rockerGeo }, { geo: ghGeo }, { geo: linerGeo }]);

  const panes = shell.groups.filter(g => g.materialIndex >= 5);
  shell.userData.panes = panes;
  shell.groups = shell.groups.filter(g => g.materialIndex < 5);
  // Keep a single glass draw call for all four panes.
  if (panes.length) shell.addGroup(panes[0].start, panes.reduce((n, g) => n + g.count, 0), 2);

  // ---- door skin (right door in local space; left is a mirror) ------------------------------
  const pivotX = 0.96;
  const doorTop = (() => {
    const zs = [];
    const gap = 0.014;
    const z0 = cfg.doorFrontZ - gap;
    const z1 = doorRearZ + gap;
    const n = 6;
    for (let i = 0; i <= n; i++) zs.push(_lerp(z0, z1, i / n));
    return zs;
  })();
  const doorRings = doorTop.map((z) => {
    const p = ringParams(z);
    const full = carRing(p.w, p.yb, p.yt, p.o);
    const outer = [];
    for (let i = RING_SIDE_BOTTOM; i <= RING_SIDE_SHOULDER; i++) outer.push(full[i]);
    const inner = outer.slice().reverse().map(([x, y]) => [x - 0.095, y]);
    return outer.concat(inner).map(([x, y]) => [x - pivotX, y - cfg.lowerY, z - cfg.doorFrontZ]);
  });
  const doorSkin = loftGeo(doorRings, {
    capStart: 1, capEnd: 1,
    quadMat: (k, j) => (j <= 5 ? 0 : (j === 6 ? 3 : (j <= 12 ? 1 : 3)))
  });
  // door glass: belt -> window top, local space (right door)
  const glassRings = doorTop.map((z) => {
    const g = gh(z);
    return [g[14], g[13], g[12]].map(([x, y, zz]) => [x - pivotX - 0.004, y - cfg.lowerY, zz - cfg.doorFrontZ]);
  });
  const doorGlass = loftGeo(glassRings, { closed: false });
  return { cfg, shell, doorSkin, doorGlass, gh, ytC, crownC, wAt, ybAt, roofC, ringParams, doorRearZ, pivotX };
}


// ===========================================================================
// Sports car / coupe / supercar / sedan
// ===========================================================================
function _carSuperf(u) {
  const c = Math.max(0.04, Math.min(1, u));
  return Math.pow(1 - Math.pow(1 - c, 2.6), 1 / 2.6);
}

function carShellWallXAt(S, z, y, end = 'mid') {
  const cfg = S.cfg;
  let sf = 1;
  let lift = 0;
  if (end === 'front' && z > cfg.noseZ - cfg.Ln) {
    const u = _clamp01((cfg.noseZ - z) / cfg.Ln);
    sf = _carSuperf(u);
    lift = 0.035 * (1 - u);
  } else if (end === 'rear' && z < cfg.tailZ + cfg.Lt) {
    const u = _clamp01((z - cfg.tailZ) / cfg.Lt);
    sf = _carSuperf(u);
    lift = 0.03 * (1 - u);
  }
  const r = carRing(S.wAt(z) * sf, S.ybAt(z) + lift, S.ytC(z), {
    rb: cfg.rb, rt: cfg.rt, tum: cfg.tum * sf, crown: S.crownC(z) * sf
  });
  for (let i = 1; i < 13; i++) {
    const a = r[i];
    const b = r[i + 1];
    const lo = Math.min(a[1], b[1]);
    const hi = Math.max(a[1], b[1]);
    if (y >= lo && y <= hi && hi - lo > 1e-5) {
      return _lerp(a[0], b[0], (y - a[1]) / (b[1] - a[1]));
    }
  }
  return y < r[5][1] ? r[5][0] : r[12][0];
}

function carNoseZAt(S, x, y) {
  const cfg = S.cfg;
  const ax = Math.abs(x);
  let lo = cfg.noseZ - cfg.Ln;
  let hi = cfg.noseZ - cfg.Ln * 0.04;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (carShellWallXAt(S, mid, y, 'front') > ax) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

function carTailZAt(S, x, y) {
  const cfg = S.cfg;
  const ax = Math.abs(x);
  let lo = cfg.tailZ + cfg.Lt * 0.04;
  let hi = cfg.tailZ + cfg.Lt;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (carShellWallXAt(S, mid, y, 'rear') > ax) hi = mid;
    else lo = mid;
  }
  return (lo + hi) * 0.5;
}

function carSurfNormalXZ(zFn, x, y, signZ = 1) {
  const eps = 0.015;
  const zL = zFn(x - eps, y);
  const zR = zFn(x + eps, y);
  const dx = signZ * (zL - zR);
  const dz = signZ * (2 * eps);
  const inv = 1 / Math.hypot(dx, dz || 1);
  return { x: dx * inv, z: dz * inv };
}

function addCurvedContourStrip(pb, slot, zFn, xs, yFn, hFn, backOff, frontOff, signZ = 1, mirror = true) {
  const rings = [];
  for (let i = 0; i < xs.length; i++) {
    const t = xs.length > 1 ? i / (xs.length - 1) : 0;
    const x = xs[i];
    const yc = yFn(t);
    const hh = Math.max(0.002, hFn(t) * 0.5);
    const zc = zFn(x, yc);
    const n = carSurfNormalXZ(zFn, x, yc, signZ);
    const bx = x + n.x * backOff;
    const bz = zc + n.z * backOff;
    const fx = x + n.x * frontOff;
    const fz = zc + n.z * frontOff;
    const bev = Math.min(hh * 0.25, 0.006);
    rings.push([
      [bx, yc - hh, bz],
      [fx, yc - hh + bev, fz],
      [fx, yc + hh - bev, fz],
      [bx, yc + hh, bz]
    ]);
  }
  const geo = loftGeo(rings, { closed: true, capStart: 0, capEnd: 0 });
  if (mirror) pb.addPair(slot, geo);
  else pb.add(slot, geo);
}

function buildSportsCarHood(S, material) {
  const cfg = S.cfg;
  const backZ = cfg.baseFrontZ + 0.045;
  const frontZ = cfg.noseZ - cfg.Ln * 0.08;
  const rows = 14;
  const columns = 12;
  const positions = new Float32Array((rows + 1) * (columns + 1) * 3);
  const uvs = new Float32Array((rows + 1) * (columns + 1) * 2);
  const indices = [];
  let p = 0;
  let uIdx = 0;

  for (let row = 0; row <= rows; row++) {
    const v = row / rows;
    const z = backZ + (frontZ - backZ) * v;
    const uNose = z > cfg.noseZ - cfg.Ln ? _clamp01((cfg.noseZ - z) / cfg.Ln) : 1;
    const sf = uNose < 1 ? _carSuperf(uNose) : 1;
    const w = S.wAt(z) * sf;
    const yb = S.ybAt(z) + (uNose < 1 ? 0.035 * (1 - uNose) : 0);
    const yt = S.ytC(z);
    const h = Math.max(0.02, yt - yb);
    const rtc = Math.min(cfg.rt, h * 0.30, w * 0.45);
    const halfWidth = Math.max(0.08, (w - cfg.tum * sf - rtc) * 0.94);
    const crown = S.crownC(z) * sf;
    const frontTuck = v > 0.88 ? Math.pow((v - 0.88) / 0.12, 2) * 0.011 : 0;
    const rearTuck = v < 0.08 ? Math.pow((0.08 - v) / 0.08, 2) * 0.008 : 0;
    const bulgeLen = Math.sin(Math.PI * _clamp01((v - 0.05) / 0.88));

    for (let column = 0; column <= columns; column++) {
      const s = column / columns;
      const t = s * 2 - 1;
      const x = halfWidth * t;
      const edgeTuck = Math.pow(Math.abs(t), 4) * 0.012;
      const dome = 0.012 * Math.exp(-Math.pow(t / 0.42, 2)) * bulgeLen;
      positions[p++] = x;
      positions[p++] = yt + crown * (1 - t * t) + 0.005 + dome - edgeTuck - frontTuck - rearTuck;
      positions[p++] = z;
      uvs[uIdx++] = s;
      uvs[uIdx++] = v;
    }
  }

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column;
      const b = a + 1;
      const c = a + columns + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const hood = new THREE.Mesh(geometry, material);
  hood.userData.studioName = 'Engine Hood';
  hood.userData.impactBounds = { minX: -0.82, maxX: 0.82, minZ: backZ, maxZ: frontZ };
  hood.castShadow = true;
  hood.receiveShadow = true;
  return hood;
}

const _carShellCache = new Map();
function getCarShell(variant) {
  let s = _carShellCache.get(variant);
  if (!s) { s = buildCarShell(variant); _carShellCache.set(variant, s); }
  return s;
}

/** x of the body wall at (z, y) - used to mount trim flush with the lofted surface */
function carWallX(S, z, y) {
  const p = S.ringParams(z);
  const r = carRing(p.w, p.yb, p.yt, p.o);
  let best = r[RING_SIDE_BOTTOM - 1][0];
  for (let i = 5; i < 12; i++) {
    const a = r[i], b = r[i + 1];
    const lo = Math.min(a[1], b[1]), hi = Math.max(a[1], b[1]);
    if (y >= lo && y <= hi && hi - lo > 1e-5) { best = _lerp(a[0], b[0], (y - a[1]) / (b[1] - a[1])); return best; }
  }
  return y < r[5][1] ? r[5][0] : r[12][0];
}

function buildCarDecor(pb, S, variant) {
  const cfg = S.cfg;
  const { belt, roof } = cfg;
  const isSuper = variant === 'supercar';
  const isCoupeV = variant === 'coupe';
  const isSedan = variant === 'sedan';
  const wallX = (z, y) => carWallX(S, z, y);
  const zNose = cfg.noseZ - cfg.Ln * 0.04;
  const zTail = cfg.tailZ + cfg.Lt * 0.04;
  const yNose = S.ytC(zNose);
  const yTail = S.ytC(zTail);
  const doorRearZ = S.doorRearZ;
  const doorCenterZ = (cfg.doorFrontZ + doorRearZ) / 2;
  const ra = cfg.ra;

  // wheel wells (dark tubs) -----------------------------------------------------------------
  for (const wz of [1.38, -1.38]) {
    for (const side of [-1, 1]) {
      pb.add('well', getUnitWheelWellGeo(), xf(side * 0.85, 0.38, wz, 0, 0, 0, 0.36, ra - 0.01, ra - 0.01));
    }
  }

  // cabin floor, carpet, firewall & pedals ----------------------------------------------------
  const dashZ = cfg.baseFrontZ - 0.34;
  const dashW = Math.min(1.62, Math.max(1.48, (wallX(dashZ, belt - 0.04) - 0.095) * 2));
  pb.box('carpet', 1.66, 0.04, cfg.doorLen + 0.56, 0, 0.295, doorCenterZ + 0.02);
  // Floor mats with subtle accent borders
  pb.rboxPair('dash', 0.48, 0.012, 0.56, 0.005, 0.38, 0.320, 0.18);
  pb.boxPair('accent', 0.48, 0.004, 0.014, 0.38, 0.327, 0.455);
  // Front firewall closing footwell cleanly ahead of pedals
  pb.box('carpet', 1.60, belt - 0.22, 0.08, 0, (belt + 0.28) * 0.5, dashZ + 0.22, 0.18);
  // Dead pedal footrest + clutch, brake & throttle aluminum pedals on angled arms
  pb.box('alu', 0.055, 0.12, 0.016, -0.60, 0.42, dashZ + 0.12, -0.45);
  for (const [px, py, pw, ph] of [[-0.47, 0.43, 0.048, 0.068], [-0.38, 0.44, 0.068, 0.062], [-0.28, 0.43, 0.044, 0.122]]) {
    pb.cyl('trim', 0.007, 0.007, 0.18, 6, px, py + 0.09, dashZ + 0.13, 0.25);
    pb.rbox('alu', pw, ph, 0.016, 0.004, px, py, dashZ + 0.08, -0.45);
    pb.box('soot', pw * 0.72, ph * 0.16, 0.018, px, py + ph * 0.16, dashZ + 0.078, -0.45);
    pb.box('soot', pw * 0.72, ph * 0.16, 0.018, px, py - ph * 0.16, dashZ + 0.078, -0.45);
  }

  // multi-layer sculpted dashboard ------------------------------------------------------------
  pb.rbox('dash', dashW, 0.11, 0.42, 0.040, 0, belt - 0.040, dashZ + 0.04);                    // upper dash pad
  pb.rbox('soot', dashW * 0.74, 0.014, 0.036, 0.005, 0, belt + 0.016, dashZ + 0.18);            // windshield defroster slot
  pb.rbox('interior', dashW * 0.98, 0.17, 0.34, 0.045, 0, belt - 0.145, dashZ + 0.03);          // lower knee bolster fascia
  pb.rbox('alu', dashW * 0.90, 0.016, 0.022, 0.005, 0, belt - 0.072, dashZ - 0.145);            // brushed trim belt bar
  pb.box('ambient', dashW * 0.32, 0.008, 0.010, 0.46, belt - 0.086, dashZ - 0.155);             // passenger ambient LED strip

  // driver gauge cluster binnacle hood (carSpeedometer.png mounts inside via buildSportsCarMesh)
  pb.rbox('dash', 0.44, 0.038, 0.19, 0.018, -0.38, belt + 0.128, dashZ - 0.115, 0.08);          // top arch hood
  pb.rbox('dash', 0.034, 0.155, 0.16, 0.012, -0.38 - 0.20, belt + 0.055, dashZ - 0.11);         // left binnacle cheek wall
  pb.rbox('dash', 0.034, 0.155, 0.16, 0.012, -0.38 + 0.20, belt + 0.055, dashZ - 0.11);         // right binnacle cheek wall
  pb.rbox('piano', 0.39, 0.152, 0.032, 0.012, -0.38, belt + 0.048, dashZ - 0.155, 0.14);        // dark gauge bezel frame
  pb.rbox('alu', 0.372, 0.008, 0.012, 0.003, -0.38, belt - 0.022, dashZ - 0.172, 0.14);         // lower gauge trim lip

  // center tablet infotainment bezel (carScreen.png mounts flush on front in buildSportsCarMesh)
  pb.rbox('piano', 0.305, 0.180, 0.024, 0.012, 0.04, belt + 0.082, dashZ - 0.120, 0.16, 0.10, 0);
  pb.rbox('alu', 0.292, 0.008, 0.016, 0.003, 0.04, belt - 0.006, dashZ - 0.128, 0.16, 0.10, 0);
  pb.cyl('dash', 0.026, 0.028, 0.06, 10, 0.04, belt + 0.008, dashZ - 0.09);                     // rear screen mount neck

  // louvered AC air vents (outer driver, dual center, outer passenger)
  for (const [vx, vy, vw] of [[-0.68, belt - 0.038, 0.12], [-0.04, belt - 0.042, 0.105], [0.12, belt - 0.042, 0.105], [0.68, belt - 0.038, 0.12]]) {
    pb.rbox('alu', vw + 0.016, 0.056, 0.026, 0.008, vx, vy, dashZ - 0.158);
    pb.box('soot', vw, 0.042, 0.024, vx, vy, dashZ - 0.162);
    for (const sy of [-0.011, 0.0, 0.011]) {
      pb.box('trim', vw * 0.94, 0.004, 0.010, vx, vy + sy, dashZ - 0.171);
    }
  }

  // glovebox recessed seam + brushed handle on passenger lower dash
  pb.box('soot', 0.44, 0.006, 0.010, 0.44, belt - 0.115, dashZ - 0.145);
  pb.rbox('alu', 0.11, 0.018, 0.020, 0.006, 0.34, belt - 0.128, dashZ - 0.150);

  // center stack climate & hazard controls
  pb.rbox('piano', 0.23, 0.10, 0.04, 0.012, 0.04, belt - 0.132, dashZ - 0.148, -0.22);
  for (const dx of [-0.068, 0.0, 0.068]) {
    pb.cyl('alu', 0.019, 0.020, 0.022, 12, 0.04 + dx, belt - 0.128, dashZ - 0.170, Math.PI / 2 - 0.22);
    pb.cyl('soot', 0.014, 0.014, 0.024, 10, 0.04 + dx, belt - 0.128, dashZ - 0.172, Math.PI / 2 - 0.22);
  }
  pb.box('redBtn', 0.028, 0.016, 0.012, 0.04, belt - 0.095, dashZ - 0.165, -0.22);              // hazard button

  // full sculpted center console / transmission tunnel -----------------------------------------
  const cTopY = isSuper ? 0.56 : 0.62;
  pb.rbox('interior', 0.24, cTopY - 0.30, 1.54, 0.042, 0, (cTopY + 0.30) * 0.5, doorCenterZ + 0.04);
  pb.rbox('piano', 0.195, 0.022, 0.88, 0.010, 0, cTopY + 0.008, 0.22);                          // glossy top deck
  pb.boxPair('alu', 0.010, 0.016, 0.90, 0.102, cTopY + 0.010, 0.22);                            // side metallic rails
  pb.boxPair('ambient', 0.006, 0.008, 0.82, 0.122, cTopY - 0.06, 0.20);                         // console side LED glow

  // start/stop engine button + drive mode dial + electronic parking brake
  pb.cyl('alu', 0.023, 0.023, 0.014, 14, -0.060, cTopY + 0.020, 0.34);
  pb.cyl('redBtn', 0.018, 0.018, 0.016, 14, -0.060, cTopY + 0.022, 0.34);
  pb.cyl('alu', 0.024, 0.026, 0.020, 14, 0.055, cTopY + 0.022, 0.12);                           // drive mode rotary
  pb.rbox('trim', 0.036, 0.014, 0.048, 0.004, -0.058, cTopY + 0.020, 0.04);                     // parking brake switch

  // pleated shifter boot + alloy/leather gear selector knob
  pb.rbox('soot', 0.105, 0.016, 0.125, 0.008, 0, cTopY + 0.020, 0.22);
  pb.cyl('dash', 0.020, 0.050, 0.095, 10, 0, cTopY + 0.068, 0.22, -0.10);
  pb.cyl('alu', 0.010, 0.012, 0.08, 8, 0, cTopY + 0.132, 0.212, -0.10);
  pb.sphere('dash', 0.029, 0, cTopY + 0.175, 0.206, 0.92, 1.15, 0.95, 12, 10);
  pb.cyl('accent', 0.019, 0.019, 0.012, 12, 0, cTopY + 0.198, 0.206);

  // twin recessed cupholders
  for (const cz of [-0.04, -0.135]) {
    pb.cyl('alu', 0.041, 0.041, 0.012, 16, 0, cTopY + 0.018, cz);
    pb.cyl('soot', 0.035, 0.035, 0.016, 14, 0, cTopY + 0.019, cz);
  }

  // padded center armrest lid + accent stitch seam (+ rear AC vents on sedan)
  pb.rbox('dash', 0.225, 0.075, 0.44, 0.028, 0, cTopY + 0.045, -0.39);
  pb.box('accent', 0.008, 0.006, 0.36, 0, cTopY + 0.083, -0.39);
  if (isSedan) {
    pb.rbox('soot', 0.14, 0.055, 0.020, 0.006, 0, cTopY - 0.04, -0.715);
    pb.box('alu', 0.148, 0.008, 0.012, 0, cTopY - 0.04, -0.725);
  }

  // interior rear-view mirror, sun visors, overhead dome light & rear parcel shelf --------------
  const rvZ = cfg.roofFrontZ + 0.06;
  const rvRoofY = S.roofC(rvZ);
  const rvY = rvRoofY - (isSuper ? 0.064 : 0.074);
  pb.cyl('trim', 0.009, 0.009, 0.075, 8, 0, rvRoofY - 0.035, rvZ, 0.20);
  pb.rbox('trim', 0.22, 0.062, 0.030, 0.012, 0, rvY, rvZ, 0.08);
  pb.add('mirror', new THREE.PlaneGeometry(0.20, 0.048), xf(0, rvY, rvZ - 0.017, 0.08, Math.PI, 0));

  // sun visors folded against upper windshield header + overhead map light console
  pb.rboxPair('headliner', 0.34, 0.018, 0.13, 0.008, 0.31, S.roofC(cfg.roofFrontZ - 0.04) - 0.026, cfg.roofFrontZ - 0.04, 0.22);
  pb.rbox('trim', 0.15, 0.022, 0.14, 0.008, 0, S.roofC(cfg.roofFrontZ - 0.05) - 0.018, cfg.roofFrontZ - 0.05);
  pb.boxPair('rev', 0.030, 0.008, 0.022, 0.036, S.roofC(cfg.roofFrontZ - 0.05) - 0.030, cfg.roofFrontZ - 0.06);

  // rear parcel shelf with twin speaker grilles + side seatbelt webbing straps
  const shelfZ = cfg.baseRearZ + 0.20;
  pb.rbox('carpet', 1.48, 0.12, 0.32, 0.035, 0, belt - 0.045, shelfZ);
  pb.cylPair('soot', 0.082, 0.082, 0.012, 16, 0.44, belt + 0.018, shelfZ);
  pb.cylPair('alu', 0.088, 0.088, 0.006, 16, 0.44, belt + 0.016, shelfZ);
  const beltZ = isSedan ? doorRearZ - 0.04 : doorRearZ + 0.04;
  pb.boxPair('trim', 0.042, 0.56, 0.010, 0.69, belt - 0.04, beltZ, 0.16, 0, 0.08);

  // front fascia ------------------------------------------------------------------------------
  const yF = (t) => _lerp(0.30, yNose - 0.03, t);
  if (isSuper) {
    pb.rbox('trim', 0.74, 0.15, 0.05, 0.03, 0, 0.36, zNose + 0.012);
    for (const dx of [-0.24, -0.08, 0.08, 0.24]) pb.box('carbon', 0.012, 0.12, 0.03, dx, 0.36, zNose + 0.04);
    pb.boxPair('trim', 0.16, 0.1, 0.06, 0.60, 0.38, zNose - 0.20, 0, 0.55, 0);
  } else if (isCoupeV) {
    pb.rbox('trim', 0.66, 0.15, 0.05, 0.03, 0, yF(0.42), zNose + 0.012);
    for (let i = -3; i <= 3; i++) pb.box('chrome', 0.012, 0.13, 0.02, i * 0.085, yF(0.42), zNose + 0.04);
    pb.rbox('trim', 0.56, 0.07, 0.05, 0.02, 0, 0.35, zNose + 0.012);
  } else {
    pb.rbox('trim', 0.64, 0.12, 0.05, 0.03, 0, yF(0.60), zNose + 0.012);
    for (let i = -3; i <= 3; i++) pb.box('chrome', 0.012, 0.10, 0.02, i * 0.085, yF(0.60), zNose + 0.04);
    pb.rbox('trim', 0.70, 0.085, 0.05, 0.02, 0, 0.35, zNose + 0.012);
    pb.boxPair('trim', 0.10, 0.08, 0.05, 0.50, 0.34, zNose - 0.02, 0, 0.35, 0);
  }
  pb.rbox('chrome', 0.07, 0.05, 0.012, 0.006, 0, yNose - 0.045, zNose + 0.03);   // badge

  // front splitter (follows the nose plan) ------------------------------------------------
  {
    const sh = new THREE.Shape();
    const pts = [];
    for (let z = cfg.noseZ + 0.03; z >= cfg.noseZ - cfg.Ln - 0.10; z -= 0.05) {
      const u = Math.min(1, Math.max(0.0, (cfg.noseZ - z) / cfg.Ln));
      const f = Math.pow(1 - Math.pow(1 - Math.max(u, 0.04), 2.6), 1 / 2.6);
      pts.push([S.wAt(z) * f + 0.035, z]);
    }
    sh.moveTo(-pts[0][0], pts[0][1]);
    for (const [x, z] of pts) sh.lineTo(x, z);
    sh.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    for (let i = pts.length - 1; i >= 0; i--) sh.lineTo(-pts[i][0], pts[i][1]);
    sh.closePath();
    pb.add('carbon', extrudePlanform(sh, 0.035, { bevelEnabled: false }), xf(0, 0.265, 0));
  }

  // hood details ------------------------------------------------------------------------------
  const hoodY = (z) => S.ytC(z) + S.crownC(z);
  if (isSuper) {
    for (const sx of [-0.36, 0.36]) pb.rbox('trim', 0.26, 0.012, 0.40, 0.005, sx, hoodY(1.62) + 0.006, 1.62, -0.28, 0, 0);
    pb.rbox('trim', 0.34, 0.012, 0.16, 0.005, 0, hoodY(1.9) + 0.006, 1.9, -0.4, 0, 0);
  } else if (isCoupeV) {
    for (const sx of [-0.30, 0.30]) {
      for (let i = 0; i < 4; i++) pb.box('trim', 0.34, 0.012, 0.028, sx, hoodY(1.42 + i * 0.07) + 0.006, 1.42 + i * 0.07, -0.18);
    }
  }
  // cowl vent tray + staggered articulated windshield wipers
  {
    const cowlZ = cfg.baseFrontZ + 0.022;
    const cowlW = Math.min(1.52, (wallX(cfg.baseFrontZ, belt) - 0.08) * 2);
    pb.rbox('trim', cowlW, 0.024, 0.075, 0.008, 0, belt + 0.004, cowlZ);
    for (let i = -5; i <= 5; i++) {
      pb.box('soot', 0.068, 0.010, 0.024, i * 0.11, belt + 0.014, cowlZ + 0.012);
    }
    const z0 = cfg.baseFrontZ - 0.02;
    const z1 = cfg.baseFrontZ - 0.22;
    const y0 = S.roofC(z0) + 0.018;
    const y1 = S.roofC(z1) + 0.018;
    const wsUp = [0, y1 - y0, z1 - z0];
    const wsNormal = [0, z0 - z1, y1 - y0];
    const addBox = (slot, m) => pb.add(slot, getUnitBoxGeo(), m);
    const addCyl = (slot, rT, rB, h, seg, m) => pb.add(slot, new THREE.CylinderGeometry(rT, rB, h, seg), m);
    addWiperAssembly(addBox, addCyl, {
      pivot: [-0.04, y0, z0], normal: wsNormal, up: wsUp,
      armLen: 0.27, bladeLen: 0.50, sweepAngle: 0.23, bladeAngle: 0.10, sweepDir: -1, bladeBias: 0.04, lift: 0.016, scale: 1.0
    });
    addWiperAssembly(addBox, addCyl, {
      pivot: [0.49, y0 - 0.004, z0], normal: wsNormal, up: wsUp,
      armLen: 0.25, bladeLen: 0.44, sweepAngle: 0.17, bladeAngle: 0.07, sweepDir: -1, bladeBias: 0.05, lift: 0.016, scale: 0.94
    });
  }

  // side trim -------------------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const sx = (z, y) => side * (wallX(z, y) + 0.004);
    // skirts
    pb.rbox('carbon', 0.07, 0.045, cfg.doorLen + 0.1, 0.015, side * (wallX(doorCenterZ, 0.30) + 0.02), 0.265, doorCenterZ);
    // fender vent
    for (let i = 0; i < 3; i++) {
      pb.box('trim', 0.012, 0.025, 0.20, sx(cfg.doorFrontZ + 0.22, 0.62 + i * 0.05), 0.60 + i * 0.05, cfg.doorFrontZ + 0.22);
    }
    if (isSuper) {
      // big rear side intake
      const zi = doorRearZ - 0.30;
      pb.box('trim', 0.03, 0.20, 0.44, sx(zi, 0.58), 0.58, zi, 0, side * 0.0, 0);
      for (let i = 0; i < 4; i++) pb.box('carbon', 0.04, 0.008, 0.40, sx(zi, 0.5 + i * 0.045), 0.5 + i * 0.045, zi);
    } else if (isCoupeV) {
      const zi = doorRearZ - 0.22;
      pb.box('trim', 0.025, 0.12, 0.30, sx(zi, 0.60), 0.60, zi);
    }
    if (isSedan) {
      // suggestion of a rear door: shut line + handle
      pb.box('trim', 0.012, 0.30, 0.012, sx(-1.02, 0.80), 0.80, -1.02);
      pb.box('chrome', 0.03, 0.035, 0.15, sx(-0.84, belt - 0.15), belt - 0.15, -0.84);
      pb.box('trim', 0.012, 0.02, 0.45, sx(-0.84, 0.64), 0.64, -0.84);
    }
    // arch lips already in shell; add small tire-side dark inner arch fill
  }

  // contoured always-visible headlights (housing, reflector, projectors, DRL, amber, clear cover)
  {
    const noseZFn = (x, y) => carNoseZAt(S, x, y);
    const hlXs = isSuper
      ? [0.40, 0.47, 0.54, 0.62, 0.70, 0.77, 0.84]
      : [0.39, 0.46, 0.54, 0.62, 0.70, 0.78, 0.85];
    const yIn = isSuper ? 0.462 : (isCoupeV ? 0.592 : 0.622);
    const yOut = isSuper ? 0.548 : (isCoupeV ? 0.640 : 0.662);
    const hIn = isSuper ? 0.084 : (isCoupeV ? 0.095 : 0.106);
    const hOut = isSuper ? 0.054 : (isCoupeV ? 0.068 : 0.080);
    const hlYAt = (t) => _lerp(yIn, yOut, Math.pow(t, 1.08));
    const hlHAt = (t) => _lerp(hIn, hOut, t);

    // dark sculpted recessed bucket + chrome reflector backing + glossy polycarbonate lens cover
    addCurvedContourStrip(pb, 'trim', noseZFn, hlXs, hlYAt, hlHAt, -0.052, 0.007, 1);
    addCurvedContourStrip(pb, 'reflector', noseZFn, hlXs.slice(0, 6), (t) => hlYAt(t * 0.84), (t) => hlHAt(t * 0.84) * 0.72, -0.014, 0.002, 1);
    addCurvedContourStrip(pb, 'hlCover', noseZFn, hlXs, hlYAt, (t) => hlHAt(t) * 0.94, 0.012, 0.020, 1);

    // signature LED DRL light-guide blade along lower/inner edge
    addCurvedContourStrip(
      pb, 'drl', noseZFn,
      hlXs.slice(0, 6),
      (t) => hlYAt(t * 0.84) - hlHAt(t * 0.84) * (isSuper ? 0.24 : 0.31),
      (t) => _lerp(0.014, 0.008, t),
      0.001, 0.010, 1
    );
    if (isCoupeV) {
      // upper sleek sweeping brow DRL accent
      addCurvedContourStrip(pb, 'drl', noseZFn, hlXs.slice(0, 5), (t) => hlYAt(t * 0.67) + hlHAt(t * 0.67) * 0.34, () => 0.009, 0.002, 0.010, 1);
    }

    // outer amber corner turn signal / side marker
    addCurvedContourStrip(
      pb, 'amber', noseZFn,
      hlXs.slice(5),
      (t) => hlYAt(0.83 + t * 0.17),
      (t) => hlHAt(0.83 + t * 0.17) * 0.62,
      -0.002, 0.010, 1
    );

    // twin (or triple on supercar) recessed projector optics with chrome shroud rings
    const projTs = isSuper ? [0.20, 0.43, 0.66] : [0.26, 0.56];
    for (const pt of projTs) {
      const px = _lerp(hlXs[0], hlXs[hlXs.length - 1], pt);
      const py = hlYAt(pt);
      const pz = noseZFn(px, py);
      const pn = carSurfNormalXZ(noseZFn, px, py, 1);
      const ry = Math.atan2(pn.x, pn.z);
      const pr = hlHAt(pt) * 0.255;

      const ringGeo = new THREE.TorusGeometry(pr * 1.18, pr * 0.16, 8, 16);
      pb.addPair('reflector', ringGeo, xf(px + pn.x * 0.005, py, pz + pn.z * 0.005, 0, ry, 0));

      const cupGeo = new THREE.CylinderGeometry(pr * 1.05, pr * 0.85, 0.018, 14);
      cupGeo.rotateX(Math.PI / 2);
      pb.addPair('trim', cupGeo, xf(px + pn.x * -0.003, py, pz + pn.z * -0.003, 0, ry, 0));

      const domeGeo = new THREE.SphereGeometry(pr * 0.86, 12, 8);
      pb.addPair('reflector', domeGeo, xf(px + pn.x * 0.005, py, pz + pn.z * 0.005, 0, ry, 0, 1, 1, 0.48));
    }
  }

  // rear contoured taillights, plate recess, reflectors, diffuser & sloped CHMSL -----------------
  {
    const tailZFn = (x, y) => carTailZAt(S, x, y);
    const tlY = Math.min(yTail - 0.09, isSuper ? 0.67 : 0.75);
    const tlXs = [0.36, 0.46, 0.56, 0.66, 0.76, 0.84];
    const tlH = isSuper ? 0.115 : (isCoupeV ? 0.102 : 0.112);

    // dark sculpted wraparound taillight housings + glossy smoked-ruby outer lenses
    addCurvedContourStrip(pb, 'trim', tailZFn, tlXs, () => tlY, (t) => _lerp(tlH, tlH * 0.78, t), -0.042, 0.006, -1);
    addCurvedContourStrip(pb, 'tlCover', tailZFn, tlXs, () => tlY, (t) => _lerp(tlH, tlH * 0.78, t) * 0.94, 0.011, 0.019, -1);

    if (isSuper) {
      // quad recessed circular afterburner LED rings + slim center LED bar
      for (const rx of [0.49, 0.68]) {
        const rz = tailZFn(rx, tlY);
        const rn = carSurfNormalXZ(tailZFn, rx, tlY, -1);
        const ry = Math.atan2(rn.x, rn.z);
        pb.addPair('tlLed', new THREE.TorusGeometry(0.040, 0.010, 8, 18), xf(rx + rn.x * 0.007, tlY, rz + rn.z * 0.007, 0, ry, 0));
        pb.addPair('soot', new THREE.CylinderGeometry(0.032, 0.032, 0.016, 14), xf(rx + rn.x * 0.002, tlY, rz + rn.z * 0.002, Math.PI / 2, ry, 0));
      }
      addCurvedContourStrip(pb, 'tlLed', tailZFn, [-0.36, -0.18, 0, 0.18, 0.36], () => tlY + 0.004, () => 0.014, 0.000, 0.010, -1, false);
    } else if (isCoupeV) {
      // sleek twin horizontal LED light blades + full-width rear bar
      addCurvedContourStrip(pb, 'tlLed', tailZFn, tlXs, () => tlY + 0.022, () => 0.016, 0.001, 0.010, -1);
      addCurvedContourStrip(pb, 'tlLed', tailZFn, tlXs.slice(0, 5), () => tlY - 0.020, () => 0.015, 0.001, 0.010, -1);
      addCurvedContourStrip(pb, 'tlLed', tailZFn, [-0.37, -0.18, 0, 0.18, 0.37], () => tlY + 0.012, () => 0.016, 0.000, 0.010, -1, false);
    } else {
      // executive split wraparound LED C-bars + subtle chrome trunk trim accent
      addCurvedContourStrip(pb, 'tlLed', tailZFn, tlXs, () => tlY + 0.026, () => 0.016, 0.001, 0.010, -1);
      addCurvedContourStrip(pb, 'tlLed', tailZFn, tlXs, () => tlY - 0.024, () => 0.014, 0.001, 0.010, -1);
      addCurvedContourStrip(pb, 'tlLed', tailZFn, [0.76, 0.84], () => tlY, () => 0.056, 0.001, 0.010, -1);
      addCurvedContourStrip(pb, 'chrome', tailZFn, [-0.36, -0.18, 0, 0.18, 0.36], () => tlY + 0.018, () => 0.016, 0.000, 0.008, -1, false);
    }

    // amber turn signal strips & crisp white LED reverse lamps
    addCurvedContourStrip(pb, 'amber', tailZFn, tlXs.slice(4), () => tlY, () => 0.016, 0.001, 0.011, -1);
    addCurvedContourStrip(pb, 'rev', tailZFn, tlXs.slice(0, 2), () => tlY - (isSuper ? 0.036 : 0.030), () => 0.016, 0.001, 0.011, -1);

    // rear license plate surround + brushed plate + twin white LED plate lights
    pb.rbox('trim', 0.46, 0.14, 0.035, 0.014, 0, 0.50, zTail - 0.010);
    pb.rbox('chrome', 0.40, 0.10, 0.018, 0.006, 0, 0.50, zTail - 0.028);
    pb.boxPair('rev', 0.042, 0.010, 0.016, 0.085, 0.562, zTail - 0.024);

    // lower bumper red reflectors
    addCurvedContourStrip(pb, 'tl', tailZFn, [0.58, 0.67, 0.75], () => 0.35, () => 0.022, -0.002, 0.009, -1);

    // contoured rear diffuser & dark exhaust cutout shrouds
    addCurvedContourStrip(pb, 'carbon', tailZFn, [-0.66, -0.50, -0.32, 0, 0.32, 0.50, 0.66], () => 0.34, () => 0.16, -0.04, 0.045, -1, false);
    if (!isSedan) {
      for (const fx of [-0.30, -0.10, 0.10, 0.30]) {
        pb.box('carbon', 0.020, 0.14, 0.18, fx, 0.32, zTail - 0.11);
      }
    }
    const exW = isSuper ? 0.28 : 0.19;
    pb.rboxPair('soot', exW, 0.115, 0.08, 0.025, 0.46, 0.34, zTail - 0.03);

    // sloped dark-housing multi-LED CHMSL third brake light matched to rear glass
    const chZ = cfg.roofRearZ - 0.26;
    const chY = S.roofC(chZ) + 0.010;
    const chSlope = Math.atan2(S.roofC(chZ + 0.08) - S.roofC(chZ - 0.08), 0.16);
    pb.rbox('trim', 0.44, 0.026, 0.042, 0.008, 0, chY, chZ, chSlope);
    for (let i = -4; i <= 4; i++) {
      pb.box('tlLed', 0.032, 0.012, 0.014, i * 0.042, chY + 0.001, chZ - 0.018, chSlope);
    }
  }

  // roof / antenna ---------------------------------------------------------------------------------
  pb.rbox('carbon', 0.032, 0.07, 0.16, 0.012, 0, roof + 0.03, cfg.roofRearZ + 0.32, -0.22);

  // spoilers ----------------------------------------------------------------------------------------
  if (isSedan) {
    pb.rbox('carbon', 1.50, 0.04, 0.13, 0.015, 0, S.ytC(-2.08) + 0.03, -2.09, 0.16);
  } else {
    const span = isSuper ? 2.02 : 1.84;
    const wingY = S.ytC(-2.06) + (isSuper ? 0.20 : 0.15);
    const prof = new THREE.Shape();
    prof.moveTo(-0.15, -0.01);
    prof.lineTo(0.12, -0.022);
    prof.quadraticCurveTo(0.175, -0.004, 0.15, 0.022);
    prof.quadraticCurveTo(0.0, 0.038, -0.165, 0.016);
    prof.lineTo(-0.17, -0.01);
    prof.closePath();
    pb.add('carbon', extrudeSideProfile(prof, span, { bevelEnabled: false, curveSegments: 6 }), xf(0, wingY, -2.06, 0.09));
    for (const side of [-1, 1]) {
      pb.rbox('carbon', 0.045, wingY - S.ytC(-1.98) - 0.02, 0.17, 0.014, side * 0.52, (wingY + S.ytC(-1.98)) / 2 + 0.005, -2.02, -0.18);
      pb.rbox('paint', 0.03, 0.20, 0.36, 0.012, side * (span * 0.5), wingY + 0.01, -2.06);
    }
  }

  // supercar engine deck -----------------------------------------------------------------------
  if (isSuper) {
    for (let i = 0; i < 5; i++) {
      const z = -1.42 - i * 0.12;
      pb.rbox('carbon', 0.82, 0.016, 0.07, 0.006, 0, S.ytC(z) + S.crownC(z) + 0.012, z, -0.1);
    }
    pb.rbox('trim', 0.86, 0.01, 0.66, 0.004, 0, S.ytC(-1.64) + S.crownC(-1.64) + 0.004, -1.64);
  }
}

export function buildSportsCarMesh({
  name = 'SPORTS CAR',
  bodyHex = 0xdc2626,
  accentHex = 0xf8fafc,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = DEFAULT_SCALE,
  isCoupe = true,
  isSupercar = false,
  isPolice = false
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const variant = isSupercar ? 'supercar' : (isCoupe ? 'coupe' : 'sedan');
  const S = getCarShell(variant);
  const cfg = S.cfg;
  const { belt, roof } = cfg;

  // materials ----------------------------------------------------------------------------------
  const bodyMat = makePaintMat(bodyHex, { metalness: isSupercar ? 0.70 : 0.62, clearcoat: isSupercar ? 1.0 : 0.95 });
  const accentMat = makePaintMat(accentHex, { metalness: 0.55, bump: 0.006 });
  const chromeMat = sharedMat('veh_chrome_car', () => {
    const m = makeMat(0xf8fafc, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.34, envMapIntensity: 1.7, flatShading: false });
    m.roughnessMap = carBaseRough.tex;
    m.bumpMap = carScratchBumpTex;
    m.bumpScale = 0.006;
    m.needsUpdate = true;
    return m;
  });
  const carbonMat = sharedMat('veh_carbon', () => makeMat(0x0b1220, { roughness: 0.38, metalness: 0.38, clearcoat: 0.5, flatShading: false }));
  const darkTrimMat = sharedMat('veh_dark_trim', () => makeMat(0x0f1520, { roughness: 0.72, metalness: 0.2, flatShading: false }));
  const wheelWellMat = sharedMat('veh_wheel_well', () => makeMat(0x06090f, { roughness: 0.95, metalness: 0.05, side: THREE.DoubleSide, flatShading: false }));
  const leatherMat = sharedMat('veh_leather', () => makeMat(0x1e293b, { roughness: 0.68, metalness: 0.08, flatShading: false }));
  const rotorMat = sharedMat('veh_rotor', () => makeMat(0x94a3b8, { metalness: 0.88, roughness: 0.35, flatShading: false }));
  const tireMat = sharedMat('veh_tire', () => makeMat(0x0f141c, { roughness: 0.88, flatShading: false }));
  const calHex = isSupercar ? 0xef4444 : accentHex;
  const caliperMat = sharedMat('veh_caliper_' + calHex, () => makeMat(calHex, { metalness: 0.55, roughness: 0.32 }));
  const glassMat = makeGlassMat();
  const mirrorGlassMat = sharedMat('veh_mirror_glass', () => makeMat(0xe2e8f0, { metalness: 0.96, roughness: 0.08, envMapIntensity: 1.8, flatShading: false }));
  const detailMats = getDetailMats();
  const tlMat = sharedMat('veh_tl', () => makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.95 }));
  const glowMat = sharedMat('veh_glow', () => makeMat(0x38bdf8, { emissive: 0x0ea5e9, emissiveIntensity: 0.85 }));
  const hlLensMat = detailMats.beam;

  // shell ------------------------------------------------------------------------------------------
  const shell = new THREE.Mesh(S.shell, [bodyMat, leatherMat, glassMat, darkTrimMat, accentMat]);
  shell.userData.studioName = 'Body';
  shell.castShadow = true;
  shell.receiveShadow = true;
  chassis.add(shell);
  const hoodPart = buildSportsCarHood(S, bodyMat);
  chassis.add(hoodPart);

  // decor (baked once per variant) ---------------------------------------------------------------
  const intMats = getInteriorMats();
  const hasDetail = typeof getDetailMats === 'function';
  const dmObj = hasDetail ? getDetailMats() : {};
  const decor = bakedParts(`car_decor_${variant}`, (pb) => buildCarDecor(pb, S, variant));
  const decorMeshes = attachBaked(chassis, decor, {
    paint: bodyMat, carbon: carbonMat, trim: darkTrimMat, chrome: chromeMat, tl: tlMat,
    well: wheelWellMat, interior: leatherMat, glow: glowMat,
    accent: accentMat, dash: intMats.dash, carpet: intMats.carpet, alu: intMats.alu,
    piano: intMats.piano, ambient: intMats.ambient, redBtn: intMats.redBtn,
    headliner: intMats.headliner, mirror: mirrorGlassMat, soot: dmObj.soot || intMats.soot,
    rev: dmObj.rev || sharedMat('veh_int_rev', () => makeMat(0xe2e8f0, { emissive: 0xcbd5e1, emissiveIntensity: 0.55 })),
    reflector: dmObj.reflector, drl: dmObj.drl, amber: dmObj.amber,
    steel: dmObj.steel, rubber: dmObj.rubber, hlCover: dmObj.hlCover, tlCover: dmObj.tlCover,
    tlLed: dmObj.tlLed
  }, { carbon: { cast: false }, hlCover: { cast: false }, tlCover: { cast: false } });
  if (decorMeshes.hlCover) decorMeshes.hlCover.renderOrder = 2;
  if (decorMeshes.tlCover) decorMeshes.tlCover.renderOrder = 2;

  // headlights (switchable night beam cores mounted inside always-visible sculpted housings) ----
  let headlightL, headlightR;
  {
    const noseZFn = (x, y) => carNoseZAt(S, x, y);
    const isSuperV = variant === 'supercar';
    const isCoupeVar = variant === 'coupe';
    const xStart = isSuperV ? 0.40 : 0.39;
    const xEnd = isSuperV ? 0.84 : 0.85;
    const yIn = isSuperV ? 0.462 : (isCoupeVar ? 0.592 : 0.622);
    const yOut = isSuperV ? 0.548 : (isCoupeVar ? 0.640 : 0.662);
    const hIn = isSuperV ? 0.084 : (isCoupeVar ? 0.095 : 0.106);
    const hOut = isSuperV ? 0.054 : (isCoupeVar ? 0.068 : 0.080);
    const hlYAt = (t) => _lerp(yIn, yOut, Math.pow(t, 1.08));
    const hlHAt = (t) => _lerp(hIn, hOut, t);
    const projTs = isSuperV ? [0.20, 0.43, 0.66] : [0.26, 0.56];

    for (const side of [-1, 1]) {
      const hl = new THREE.Group();
      hl.userData.studioName = side < 0 ? 'Left Headlight' : 'Right Headlight';
      const cx = side * _lerp(xStart, xEnd, 0.42);
      const cy = hlYAt(0.42);
      const cz = noseZFn(cx, cy);
      hl.position.set(cx, cy, cz);

      for (const pt of projTs) {
        const px = side * _lerp(xStart, xEnd, pt);
        const py = hlYAt(pt);
        const pz = noseZFn(px, py);
        const pn = carSurfNormalXZ(noseZFn, px, py, 1);
        const ry = Math.atan2(pn.x, pn.z);
        const pr = hlHAt(pt) * 0.21;
        const beamCore = new THREE.Mesh(getUnitCylGeo(12), hlLensMat);
        beamCore.scale.set(pr, 0.010, pr);
        beamCore.rotation.set(Math.PI / 2, ry, 0);
        beamCore.position.set(px + pn.x * 0.010 - cx, py - cy, pz + pn.z * 0.010 - cz);
        hl.add(beamCore);
      }
      chassis.add(hl);
      if (side === -1) headlightL = hl; else headlightR = hl;
    }
  }

  let lr = null, lb = null;
  if (isPolice) {
    const lightbar = new THREE.Group();
    lightbar.userData.studioName = 'Police lightbar';
    lightbar.position.set(0, roof + 0.045, -0.12);
    const barBase = new THREE.Mesh(roundedBoxGeo(0.58, 0.055, 0.16, 0.025), carbonMat);
    lightbar.add(barBase);
    const redMat = sharedMat('police_light_red', () => makeMat(0xff1f2f, { emissive: 0xff1025, emissiveIntensity: 1.8, roughness: 0.25 }));
    const blueMat = sharedMat('police_light_blue', () => makeMat(0x2f6bff, { emissive: 0x1d4ed8, emissiveIntensity: 1.8, roughness: 0.25 }));
    lr = new THREE.Mesh(roundedBoxGeo(0.22, 0.095, 0.12, 0.025), redMat);
    lb = new THREE.Mesh(roundedBoxGeo(0.22, 0.095, 0.12, 0.025), blueMat);
    lr.position.x = 0.16;
    lb.position.x = -0.16;
    lightbar.add(lr, lb);
    chassis.add(lightbar);
  }

  // exhaust --------------------------------------------------------------------------------------------
  const exOpts = {
    chromeMat,
    darkMat: darkTrimMat,
    radius: isSupercar ? 0.056 : 0.068,
    length: 0.28,
    flameScale: isSupercar ? 1.15 : 0.95,
    dual: isSupercar,
    slashCut: true,
    muffler: true,
    tipSpacing: 0.132,
    pipeLength: 0.44
  };
  const exL = createExhaustAssembly(exOpts);
  exL.tipGroup.position.set(-0.46, 0.34, -2.34);
  exL.flame.position.set(-0.46, 0.34, -2.48);
  const exR = createExhaustAssembly(exOpts);
  exR.tipGroup.position.set(0.46, 0.34, -2.34);
  exR.flame.position.set(0.46, 0.34, -2.48);
  chassis.add(exL.tipGroup, exR.tipGroup, exL.flame, exR.flame);

  // doors (upgraded inner door cards: stitch insert, ambient strip, armrest switches, speaker, latch)
  const doorMats = [bodyMat, leatherMat, glassMat, darkTrimMat, accentMat];
  const doorBake = bakedParts(`car_door_${variant}`, (pb) => {
    const zh = S.doorRearZ + 0.30;
    const yh = belt - 0.14;
    const innerX = carWallX(S, (cfg.doorFrontZ + S.doorRearZ) * 0.5, belt - 0.15) - 0.095 - 0.96;
    // Exterior door handle + keyhole
    pb.rbox('chrome', 0.030, 0.035, 0.17, 0.01, carWallX(S, zh, yh) - 0.96 + 0.008, yh - cfg.lowerY, zh - cfg.doorFrontZ);
    pb.box('trim', 0.012, 0.03, 0.05, carWallX(S, zh, yh) - 0.96 + 0.001, yh - cfg.lowerY, zh - cfg.doorFrontZ + 0.12);
    // Upper soft-touch door bolster + brushed strip + ambient LED line
    pb.rbox('dash', 0.032, 0.09, cfg.doorLen - 0.14, 0.012, innerX - 0.012, belt - 0.05 - cfg.lowerY, -cfg.doorLen * 0.5);
    pb.box('alu', 0.014, 0.014, cfg.doorLen - 0.20, innerX - 0.028, belt - 0.095 - cfg.lowerY, -cfg.doorLen * 0.5);
    pb.box('ambient', 0.008, 0.008, cfg.doorLen - 0.26, innerX - 0.030, belt - 0.110 - cfg.lowerY, -cfg.doorLen * 0.5);
    // Recessed leather door insert with accent piping
    pb.rbox('interior', 0.020, 0.16, cfg.doorLen - 0.24, 0.008, innerX - 0.010, belt - 0.20 - cfg.lowerY, -cfg.doorLen * 0.5);
    pb.box('accent', 0.008, 0.008, cfg.doorLen - 0.30, innerX - 0.022, belt - 0.20 - cfg.lowerY, -cfg.doorLen * 0.5);
    // Interior chrome door latch handle inside dark bezel
    pb.rbox('soot', 0.018, 0.055, 0.12, 0.006, innerX - 0.022, belt - 0.16 - cfg.lowerY, -0.32);
    pb.rbox('alu', 0.016, 0.020, 0.085, 0.005, innerX - 0.032, belt - 0.16 - cfg.lowerY, -0.32);
    // Padded armrest + grab pull + window switch pod
    pb.rbox('dash', 0.075, 0.048, cfg.doorLen * 0.56, 0.020, innerX - 0.052, belt - 0.23 - cfg.lowerY, -cfg.doorLen * 0.50);
    pb.rbox('piano', 0.046, 0.016, 0.16, 0.005, innerX - 0.054, belt - 0.204 - cfg.lowerY, -0.34);
    pb.box('alu', 0.016, 0.010, 0.024, innerX - 0.054, belt - 0.196 - cfg.lowerY, -0.30);
    pb.box('alu', 0.016, 0.010, 0.024, innerX - 0.054, belt - 0.196 - cfg.lowerY, -0.36);
    // Lower map pocket + round metallic speaker grille
    pb.rbox('soot', 0.026, 0.10, 0.42, 0.008, innerX - 0.016, belt - 0.39 - cfg.lowerY, -cfg.doorLen * 0.58);
    pb.cyl('soot', 0.080, 0.080, 0.018, 16, innerX - 0.014, belt - 0.38 - cfg.lowerY, -0.26, 0, 0, Math.PI / 2);
    pb.add('alu', new THREE.TorusGeometry(0.082, 0.007, 8, 18), xf(innerX - 0.022, belt - 0.38 - cfg.lowerY, -0.26, 0, Math.PI / 2, 0));
  });
  const doorMatMap = {
    chrome: chromeMat, trim: darkTrimMat, interior: leatherMat, accent: accentMat,
    dash: intMats.dash, alu: intMats.alu, piano: intMats.piano, ambient: intMats.ambient, soot: dmObj.soot || intMats.soot
  };
  const buildDoor = (side) => {
    const mir = new THREE.Matrix4().makeScale(side, 1, 1);
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Left Door' : 'Right Door';
    pivot.userData.damageHalfLength = cfg.doorLen * 0.5;
    pivot.position.set(side * 0.96, cfg.lowerY, cfg.doorFrontZ);
    const skin = new THREE.Mesh(cachedGeo(`car_door_skin_${variant}_${side}`, () => mergeGeos([{ geo: S.doorSkin, m: mir }])), doorMats);
    skin.castShadow = true;
    skin.receiveShadow = true;
    const glass = new THREE.Mesh(cachedGeo(`car_door_glass_${variant}_${side}`, () => mergeGeos([{ geo: S.doorGlass, m: mir }])), glassMat);
    pivot.add(skin, glass);
    const mirroredDoor = {};
    for (const slot of Object.keys(doorBake)) {
      mirroredDoor[slot] = cachedGeo(`car_door_${slot}_${variant}_${side}`, () => mergeGeos([{ geo: doorBake[slot], m: mir }]));
    }
    attachBaked(pivot, mirroredDoor, doorMatMap);
    const mirror = createSideMirror({ side, bodyMat, trimMat: carbonMat, mirrorGlassMat, isBus: false });
    mirror.position.set(-side * 0.06, belt + 0.012 - cfg.lowerY, -0.22);
    pivot.add(mirror);
    return pivot;
  };
  const doorLeftPivot = buildDoor(-1);
  const doorRightPivot = buildDoor(1);
  chassis.add(doorLeftPivot, doorRightPivot);

  // steering + cockpit screens (carSpeedometer.png & carScreen.png) ------------------------------------
  const dashZ = cfg.baseFrontZ - 0.34;
  const speedoDisplay = createFittedDisplay(0.36, 0.132, 'assets/images/carSpeedometer.png', 'Speedometer Display', 0.98);
  speedoDisplay.position.set(-0.38, belt + 0.048, dashZ - 0.175);
  speedoDisplay.rotation.set(0.14, Math.PI, 0);
  chassis.add(speedoDisplay);

  const scrEuler = new THREE.Euler(0.16, 0.10, 0, 'XYZ');
  const scrN = new THREE.Vector3(0, 0, -1).applyEuler(scrEuler);
  const centerScreen = createFittedDisplay(0.276, 0.156, 'assets/images/carScreen.png', 'Center Screen', 0.92);
  centerScreen.position.set(0.04 + scrN.x * 0.0155, belt + 0.082 + scrN.y * 0.0155, dashZ - 0.120 + scrN.z * 0.0155);
  centerScreen.rotation.set(0.16, Math.PI + 0.10, 0);
  chassis.add(centerScreen);

  const steeringPivot = createSteeringAssembly({ radius: 0.19, rimMat: carbonMat, spokeMat: intMats.alu, accentMat });
  steeringPivot.position.set(-0.38, belt + 0.005, dashZ - 0.23);
  steeringPivot.rotation.x = -0.34;
  chassis.add(steeringPivot);

  const seatBackH = isSupercar ? 0.40 : 0.50;
  const seatSpecs = [];
  for (const side of [-1, 1]) {
    seatSpecs.push({
      pos: [side * 0.38, 0.34, -0.18],
      opts: { width: 0.48, depth: 0.50, backHeight: seatBackH, bolster: isSupercar ? 0.065 : 0.05, recline: isSupercar ? 0.28 : 0.18, withHeadrest: true, studioName: side < 0 ? 'Driver Seat' : 'Passenger Seat' }
    });
  }
  if (variant === 'sedan') {
    for (const side of [-1, 1]) {
      seatSpecs.push({
        pos: [side * 0.38, 0.34, -0.96],
        opts: { width: 0.56, depth: 0.46, backHeight: 0.44, bolster: 0.03, recline: 0.16, withHeadrest: true, studioName: side < 0 ? 'Rear Left Seat' : 'Rear Right Seat' }
      });
    }
  }
  for (const sp of seatSpecs) {
    const seat = createSeatAssembly({ ...sp.opts, upholsteryMat: leatherMat, shellMat: carbonMat, accentMat });
    seat.position.set(...sp.pos);
    chassis.add(seat);
  }

  // wheels -------------------------------------------------------------------------------------------------
  const wheelPivots = [];
  const wheelSpinners = [];
  [
    [-0.98, 0.38, 1.38],
    [0.98, 0.38, 1.38],
    [-0.98, 0.38, -1.38],
    [0.98, 0.38, -1.38]
  ].forEach(([wx, wy, wz], idx) => {
    const isFront = idx < 2;
    const side = idx % 2 === 0 ? -1 : 1;
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: 0.38,
      width: isFront ? 0.25 : 0.29,
      side,
      isFront,
      isHeavy: false,
      tireMat,
      rimMat: chromeMat,
      rotorMat,
      caliperMat,
      darkMat: darkTrimMat,
      studioName: `${isFront ? 'Front' : 'Rear'} ${side < 0 ? 'left' : 'right'} wheel`
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  });

  return finalizeVehicle({
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    hoodPart,
    wheelPivots,
    wheelSpinners,
    flameL: exL.flame,
    flameR: exR.flame,
    windowMaterial: glassMat,
    steeringPivot,
    name,
    isSupercar,
    isCoupe,
    isBus: false,
    isPolice,
    lr,
    lb,
    headlightL,
    headlightR,
    carScale,
    wheelRadius: 0.38,
    cameraSeat: new THREE.Vector3(-0.38, isSupercar ? 1.06 : (isCoupe ? 1.19 : 1.26), isCoupe ? -0.24 : -0.22),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.25,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  });
}


export function buildBusMesh({
  name = 'CITY BUS',
  bodyHex = 0xf59e0b,
  accentHex = 0x0f172a,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = BUS_DEFAULT_SCALE
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : BUS_DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 8,
    repeatY: 4,
    metalness: 0.58,
    roughness: 0.62,
    clearcoat: 0.65,
    clearcoatRoughness: 0.40,
    envMapIntensity: 1.3,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.012;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.6,
    roughness: 0.62,
    clearcoat: 0.55,
    clearcoatRoughness: 0.40,
    envMapIntensity: 1.25,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.01;
  accentMat.needsUpdate = true;

  const chromeMat = makeMat(0xf8fafc, {
    texType: 'brushedsteel',
    metalness: 0.92,
    roughness: 0.45,
    envMapIntensity: 1.65,
    flatShading: false
  });
  const darkMat = makeMat(0x1f2937, { roughness: 0.72, metalness: 0.25, flatShading: false });
  const wheelWellMat = makeMat(0x090d16, { roughness: 0.92, metalness: 0.05, side: THREE.DoubleSide, flatShading: false });
  const floorMat = makeMat(0x334155, { roughness: 0.92, flatShading: false });
  const seatFabricMat = makeMat(0x1e3a8a, { roughness: 0.78, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.88, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.85, roughness: 0.40, flatShading: false });

  const glassMat = makeGlassMat();

  const mirrorGlassMat = makeMat(0xe2e8f0, {
    metalness: 0.96,
    roughness: 0.08,
    envMapIntensity: 1.8,
    flatShading: false
  });

  const halfLen = 4.35;
  const bodyLen = halfLen * 2;
  const R = 0.52;
  const archR = 0.61;

  const busSkirtShape = new THREE.Shape();
  busSkirtShape.moveTo(-halfLen + 0.16, 0.56);
  busSkirtShape.lineTo(-2.55 - archR, 0.52);
  busSkirtShape.absarc(-2.55, R, archR, Math.PI, 0, true);
  busSkirtShape.lineTo(3.05 - archR, 0.52);
  busSkirtShape.absarc(3.05, R, archR, Math.PI, 0, true);
  busSkirtShape.lineTo(halfLen - 0.16, 0.56);
  busSkirtShape.quadraticCurveTo(halfLen + 0.04, 0.95, halfLen - 0.04, 1.62);
  busSkirtShape.lineTo(-halfLen + 0.04, 1.62);
  busSkirtShape.quadraticCurveTo(-halfLen - 0.04, 0.95, -halfLen + 0.16, 0.56);

  const busSkirtGeo = extrudeSideProfile(busSkirtShape, 0.20, {
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 3
  });
  for (const side of [-1, 1]) {
    const skirtSide = new THREE.Mesh(busSkirtGeo, bodyMat);
    skirtSide.userData.studioName = side < 0 ? 'Left Lower Body' : 'Right Lower Body';
    skirtSide.position.set(side * 1.09, 0, 0);
    skirtSide.castShadow = true;
    skirtSide.receiveShadow = true;
    chassis.add(skirtSide);
  }

  const busArchLipGeo = cachedGeo('bus_arch_lip', () => {
    const g = new THREE.TorusGeometry(archR + 0.01, 0.032, 8, 22, Math.PI);
    g.rotateY(Math.PI / 2);
    return g;
  });
  const wheelWellGeo = getUnitWheelWellGeo();

  for (const side of [-1, 1]) {
    for (const [wz, tubW] of [[3.05, 0.44], [-2.55, 0.72]]) {
      const lip = new THREE.Mesh(busArchLipGeo, darkMat);
      lip.position.set(side * 1.19, R, wz);
      chassis.add(lip);

      const tub = new THREE.Mesh(wheelWellGeo, wheelWellMat);
      tub.scale.set(tubW, archR - 0.01, archR - 0.01);
      tub.position.set(side * (wz > 0 ? 1.00 : 1.02), R, wz);
      chassis.add(tub);
    }
  }

  const underbody = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.72, bodyLen - 0.40), darkMat);
  underbody.position.set(0, 0.88, 0);

  const floorPan = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.12, bodyLen - 0.36), floorMat);
  floorPan.position.set(0, 1.14, 0);
  floorPan.receiveShadow = true;

  const frontNosePanel = new THREE.Mesh(roundedBoxGeo(2.26, 0.92, 0.22, 0.1, 1, 2), bodyMat);
  frontNosePanel.position.set(0, 1.16, halfLen - 0.06);
  frontNosePanel.castShadow = true;

  const rearEngineDoor = new THREE.Mesh(roundedBoxGeo(2.26, 0.92, 0.22, 0.1, 1, 2), bodyMat);
  rearEngineDoor.position.set(0, 1.16, -halfLen + 0.06);
  rearEngineDoor.castShadow = true;

  const belt = new THREE.Mesh(roundedBoxGeo(2.38, 0.12, bodyLen - 0.06, 0.05, 1, 2), accentMat);
  belt.userData.studioName = 'Belt rail';
  belt.position.set(0, 1.62, 0);

  chassis.add(underbody, floorPan, frontNosePanel, rearEngineDoor, belt);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(-1.12, -halfLen + 0.18);
  roofShape.lineTo(1.12, -halfLen + 0.18);
  roofShape.quadraticCurveTo(1.14, halfLen - 0.32, 0.96, halfLen - 0.08);
  roofShape.quadraticCurveTo(0, halfLen + 0.04, -0.96, halfLen - 0.08);
  roofShape.quadraticCurveTo(-1.14, halfLen - 0.32, -1.12, -halfLen + 0.18);

  const roofPanel = new THREE.Mesh(
    extrudePlanform(roofShape, 0.16, { bevelThickness: 0.045, bevelSize: 0.045, bevelSegments: 4 }),
    bodyMat
  );
  roofPanel.userData.studioName = 'Roof';
  roofPanel.position.set(0, 2.90, 0);
  roofPanel.castShadow = true;

  const acShape = new THREE.Shape();
  acShape.moveTo(-0.56, -1.05);
  acShape.lineTo(0.56, -1.05);
  acShape.lineTo(0.48, 0.95);
  acShape.quadraticCurveTo(0, 1.15, -0.48, 0.95);
  acShape.closePath();

  const acUnit = new THREE.Mesh(
    extrudePlanform(acShape, 0.20, { bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 3 }),
    darkMat
  );
  acUnit.userData.studioName = 'Roof AC unit';
  acUnit.position.set(0, 3.04, -1.10);

  chassis.add(roofPanel, acUnit);

  const frontCornerGeo = cachedGeo('bus_corner_pillar', () => new THREE.CylinderGeometry(0.11, 0.13, 1.24, 12));
  for (const side of [-1, 1]) {
    const fPillar = new THREE.Mesh(frontCornerGeo, bodyMat);
    fPillar.position.set(side * 1.06, 2.24, halfLen - 0.12);
    fPillar.rotation.x = -0.08;
    fPillar.castShadow = true;

    const rPillar = new THREE.Mesh(frontCornerGeo, bodyMat);
    rPillar.position.set(side * 1.06, 2.24, -halfLen + 0.12);
    rPillar.castShadow = true;

    chassis.add(fPillar, rPillar);
  }

  const frontHeader = new THREE.Mesh(roundedBoxGeo(2.18, 0.34, 0.22, 0.1, 1, 2), bodyMat);
  frontHeader.position.set(0, 2.74, halfLen - 0.08);
  frontHeader.rotation.x = -0.10;

  const rearCap = new THREE.Mesh(roundedBoxGeo(2.18, 1.22, 0.18, 0.08, 1, 2), bodyMat);
  rearCap.position.set(0, 2.24, -halfLen + 0.08);

  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(2.04, 0.98), glassMat);
  windshield.position.set(0, 2.16, halfLen + 0.02);
  windshield.rotation.x = -0.08;

  {
    const busDm = getDetailMats();
    const busNormal = [0, Math.sin(0.08), Math.cos(0.08)];
    const busUp = [0, Math.cos(0.08), -Math.sin(0.08)];
    chassis.add(
      createWiperMesh({
        pivot: [-0.08, 1.66, halfLen + 0.062], normal: busNormal, up: busUp,
        armLen: 0.44, bladeLen: 0.72, sweepAngle: 0.34, bladeAngle: 0.08, sweepDir: -1, lift: 0.022, scale: 1.25, pantograph: true
      }, darkMat, busDm.rubber),
      createWiperMesh({
        pivot: [0.84, 1.66, halfLen + 0.062], normal: busNormal, up: busUp,
        armLen: 0.44, bladeLen: 0.72, sweepAngle: 0.34, bladeAngle: 0.08, sweepDir: -1, lift: 0.022, scale: 1.25, pantograph: true
      }, darkMat, busDm.rubber)
    );
  }

  const rearWindow = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 0.88), glassMat);
  rearWindow.position.set(0, 2.26, -halfLen - 0.02);
  rearWindow.rotation.y = Math.PI;

  const signBezel = new THREE.Mesh(roundedBoxGeo(1.68, 0.30, 0.08, 0.04, 1, 2), darkMat);
  signBezel.position.set(0, 2.75, halfLen + 0.03);
  const signMat = makeMat(0xfef3c7, { emissive: 0xfbbf24, emissiveIntensity: 0.9 });
  const destSign = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.22, 0.09), signMat);
  destSign.userData.studioName = 'Destination sign';
  destSign.position.set(0, 2.75, halfLen + 0.035);

  chassis.add(frontHeader, rearCap, windshield, rearWindow, signBezel, destSign);

  for (const side of [-1, 1]) {
    // The final batching pass fuses the bays but retains their pane ranges.
    let edge = -.45 + (bodyLen - 1.35) / 2;
    const end = -.45 - (bodyLen - 1.35) / 2;
    for (let pz = 2.70; ; pz -= 1.32) {
      const next = pz >= -3.95 ? pz : end;
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(edge-next, 1.06), glassMat);
      pane.position.set(side * 1.19, 2.24, (edge+next)/2);
      pane.rotation.y = side * Math.PI / 2;
      chassis.add(pane);
      if (next === end) break;
      edge = next;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.18, 0.09), darkMat);
      pillar.position.set(side * 1.16, 2.24, pz);
      chassis.add(pillar);
    }
    const upperRail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, bodyLen - 0.24), accentMat);
    upperRail.position.set(side * 1.18, 2.80, 0);
    chassis.add(upperRail);
  }

  function buildBusDoor(side, leafCount) {
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Driver Door' : 'Passenger Door';
    pivot.position.set(side * 1.19, 1.55, 3.95);
    const leafLen = leafCount === 2 ? 0.56 : 0.95;
    pivot.userData.damageHalfLength = leafLen * leafCount * 0.5;
    for (let i = 0; i < leafCount; i++) {
      const zOff = -0.30 - i * (leafLen + 0.04);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.085, 1.84, leafLen), bodyMat);
      panel.position.set(0, 0.35, zOff);
      panel.castShadow = true;

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.05, leafLen), darkMat);
      trim.position.set(0, 0.10, zOff);

      const glass = new THREE.Mesh(new THREE.PlaneGeometry(leafLen - 0.12, 1.06), glassMat);
      glass.position.set(side * 0.02, 0.62, zOff);
      glass.rotation.y = side * (Math.PI / 2);
      pivot.add(panel, trim, glass);
    }
    return pivot;
  }
  const doorLeftPivot = buildBusDoor(-1, 1);
  const doorRightPivot = buildBusDoor(1, 2);
  chassis.add(doorLeftPivot, doorRightPivot);

  BUS_SEAT_ANCHORS.forEach((a, i) => {
    const isDriver = i === 0;
    const seat = createSeatAssembly({
      width: isDriver ? 0.54 : 0.48,
      depth: 0.48,
      backHeight: 0.50,
      bolster: isDriver ? 0.045 : 0.025,
      recline: 0.14,
      withHeadrest: true,
      pedestalHeight: 0.42,
      upholsteryMat: seatFabricMat,
      shellMat: darkMat,
      accentMat: isDriver ? accentMat : null,
      studioName: isDriver ? 'Driver seat' : `Passenger seat ${i}`
    });
    seat.position.set(a[0], 0.76, a[2]);
    chassis.add(seat);
  });

  for (const bx of [-0.75, -0.25, 0.25, 0.75]) {
    const rearSeat = createSeatAssembly({
      width: 0.48,
      depth: 0.48,
      backHeight: 0.48,
      bolster: 0.015,
      recline: 0.12,
      withHeadrest: false,
      pedestalHeight: 0.42,
      upholsteryMat: seatFabricMat,
      shellMat: darkMat
    });
    rearSeat.position.set(bx, 0.76, -3.65);
    chassis.add(rearSeat);
  }

  for (const pz of [2.85, 1.75, 0.65, -0.45]) {
    for (const px of [-0.34, 0.34]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.75, 8), chromeMat);
      pole.position.set(px, 2.00, pz);
      chassis.add(pole);
    }
  }
  const grabRail = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 6.4, 8), chromeMat);
  grabRail.rotation.x = Math.PI / 2;
  grabRail.position.set(0, 2.74, -0.4);

  const farebox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.68, 0.26), darkMat);
  farebox.position.set(0.18, 1.54, 3.68);
  const driverGuard = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.85, 0.56), glassMat);
  driverGuard.position.set(-0.28, 1.88, 3.12);
  chassis.add(grabRail, farebox, driverGuard);

  const busInt = getInteriorMats();
  const dashboard = new THREE.Mesh(roundedBoxGeo(1.96, 0.26, 0.52, 0.04, 1, 2), busInt.dash);
  dashboard.userData.studioName = 'Dashboard';
  dashboard.position.set(0, 1.62, 4.00);

  const busGaugeHood = new THREE.Mesh(roundedBoxGeo(0.46, 0.17, 0.16, 0.025, 1, 2), darkMat);
  busGaugeHood.position.set(-0.62, 1.79, 3.86);
  const busSpeedo = createFittedDisplay(0.38, 0.135, 'assets/images/carSpeedometer.png', 'Bus Speedometer', 0.95);
  busSpeedo.position.set(-0.62, 1.79, 3.775);
  busSpeedo.rotation.set(0.22, Math.PI, 0);

  const busScreenBezel = new THREE.Mesh(roundedBoxGeo(0.31, 0.185, 0.03, 0.012, 1, 2), busInt.piano);
  busScreenBezel.position.set(-0.14, 1.80, 3.80);
  busScreenBezel.rotation.set(0.18, 0.14, 0);
  const busScrN = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(0.18, 0.14, 0, 'XYZ'));
  const busScreen = createFittedDisplay(0.28, 0.16, 'assets/images/carScreen.png', 'Bus Center Screen', 0.90);
  busScreen.position.set(-0.14 + busScrN.x * 0.019, 1.80 + busScrN.y * 0.019, 3.80 + busScrN.z * 0.019);
  busScreen.rotation.set(0.18, Math.PI + 0.14, 0);

  for (const vx of [-0.90, 0.20, 0.65]) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.03), busInt.soot);
    vent.position.set(vx, 1.66, 3.738);
    chassis.add(vent);
  }

  const steeringPivot = createSteeringAssembly({
    radius: 0.28,
    rimMat: darkMat,
    spokeMat: chromeMat
  });
  steeringPivot.position.set(-0.62, 1.74, 3.82);
  steeringPivot.rotation.x = -0.85;
  chassis.add(dashboard, busGaugeHood, busSpeedo, busScreenBezel, busScreen, steeringPivot);

  const busDm = getDetailMats();
  const hlMat = makeMat(0xfef9c3, { emissive: 0xfef08a, emissiveIntensity: 1.05 });
  const tlMat = busDm.tlLed;
  const amberMat = busDm.amber;

  let headlightL, headlightR;
  for (const side of [-1, 1]) {
    // recessed multi-element bus headlight housing + projectors + DRL + amber corner + clear lens
    const hlHousing = new THREE.Mesh(roundedBoxGeo(0.56, 0.23, 0.11, 0.045, 1, 2), darkMat);
    hlHousing.position.set(side * 0.75, 0.96, halfLen + 0.018);
    const hlReflect = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.03), busDm.reflector);
    hlReflect.position.set(side * 0.75, 0.96, halfLen + 0.056);
    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.025, 14), hlMat);
    hl.rotation.x = Math.PI / 2;
    hl.position.set(side * 0.65, 0.96, halfLen + 0.070);
    const hlHigh = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.022, 14), busDm.reflector);
    hlHigh.rotation.x = Math.PI / 2;
    hlHigh.position.set(side * 0.85, 0.96, halfLen + 0.068);
    for (const [rx, rad] of [[0.65, 0.056], [0.85, 0.046]]) {
      const sh = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.008, 6, 14), chromeMat);
      sh.position.set(side * rx, 0.96, halfLen + 0.072);
      chassis.add(sh);
    }
    const busDrl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.018, 0.018), busDm.drl);
    busDrl.position.set(side * 0.75, 0.885, halfLen + 0.072);
    const hlCover = new THREE.Mesh(roundedBoxGeo(0.50, 0.18, 0.02, 0.025, 1, 2), busDm.hlCover);
    hlCover.position.set(side * 0.75, 0.96, halfLen + 0.082);
    hlCover.renderOrder = 2;

    const indBezel = new THREE.Mesh(roundedBoxGeo(0.19, 0.14, 0.10, 0.025, 1, 2), darkMat);
    indBezel.position.set(side * 1.07, 0.96, halfLen + 0.02);
    const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.10, 0.03), amberMat);
    indicator.position.set(side * 1.07, 0.96, halfLen + 0.068);

    // vertical multi-chamber DOT taillight stack
    const tlBezel = new THREE.Mesh(roundedBoxGeo(0.28, 0.48, 0.09, 0.035, 1, 2), darkMat);
    tlBezel.position.set(side * 0.94, 1.18, -halfLen - 0.012);
    const tlTopAmb = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.024, 14), amberMat);
    tlTopAmb.rotation.x = Math.PI / 2;
    tlTopAmb.position.set(side * 0.94, 1.33, -halfLen - 0.056);
    const tlMidRed = new THREE.Mesh(new THREE.TorusGeometry(0.060, 0.016, 8, 16), tlMat);
    tlMidRed.position.set(side * 0.94, 1.18, -halfLen - 0.056);
    const tlLowRev = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.022, 14), busDm.rev);
    tlLowRev.rotation.x = Math.PI / 2;
    tlLowRev.position.set(side * 0.94, 1.03, -halfLen - 0.056);
    const tl = new THREE.Mesh(roundedBoxGeo(0.24, 0.44, 0.018, 0.025, 1, 2), busDm.tlCover);
    tl.position.set(side * 0.94, 1.18, -halfLen - 0.066);
    tl.renderOrder = 2;

    // upper roof red marker light
    const roofMark = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 0.03), tlMat);
    roofMark.position.set(side * 0.92, 2.86, -halfLen - 0.015);

    const mirror = createSideMirror({ side, bodyMat, trimMat: darkMat, mirrorGlassMat, isBus: true });
    mirror.position.set(side * 1.16, 2.44, halfLen - 0.16);

    chassis.add(hlHousing, hlReflect, hl, hlHigh, busDrl, hlCover, indBezel, indicator, tlBezel, tlTopAmb, tlMidRed, tlLowRev, tl, roofMark, mirror);

    if (side === -1) { headlightL = hl; }
    if (side === 1) { headlightR = hl; }
  }

  // rear center high-mount LED brake bar
  const busChmslBg = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.05, 0.035), darkMat);
  busChmslBg.position.set(0, 2.86, -halfLen - 0.015);
  const busChmsl = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.024, 0.016), tlMat);
  busChmsl.position.set(0, 2.86, -halfLen - 0.032);
  chassis.add(busChmslBg, busChmsl);

  const bumperF = new THREE.Mesh(roundedBoxGeo(2.38, 0.28, 0.24, 0.1, 1, 2), darkMat);
  bumperF.position.set(0, 0.64, halfLen + 0.06);
  for (const side of [-1, 1]) {
    const fogRim = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.009, 6, 12), chromeMat);
    fogRim.position.set(side * 0.84, 0.64, halfLen + 0.182);
    const fogCore = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.02, 12), busDm.drl);
    fogCore.rotation.x = Math.PI / 2;
    fogCore.position.set(side * 0.84, 0.64, halfLen + 0.176);
    chassis.add(fogRim, fogCore);
  }
  const bumperR = new THREE.Mesh(roundedBoxGeo(2.38, 0.28, 0.24, 0.1, 1, 2), darkMat);
  bumperR.position.set(0, 0.64, -halfLen - 0.06);

  const busExL = createExhaustAssembly({ chromeMat, darkMat, radius: 0.075, length: 0.28, flameScale: 0.72, slashCut: true, muffler: true, pipeLength: 0.50 });
  busExL.tipGroup.position.set(-0.70, 0.46, -halfLen - 0.16);
  busExL.flame.position.set(-0.70, 0.46, -halfLen - 0.30);

  const busExR = createExhaustAssembly({ chromeMat, darkMat, radius: 0.075, length: 0.28, flameScale: 0.72, slashCut: true, muffler: true, pipeLength: 0.50 });
  busExR.tipGroup.position.set(0.70, 0.46, -halfLen - 0.16);
  busExR.flame.position.set(0.70, 0.46, -halfLen - 0.30);

  chassis.add(bumperF, bumperR, busExL.tipGroup, busExR.tipGroup, busExL.flame, busExR.flame);

  const wheelPivots = [];
  const wheelSpinners = [];
  [
    [-1.02, R,  3.05, 0.34],
    [ 1.02, R,  3.05, 0.34],
    [-1.22, R, -2.55, 0.30],
    [ 1.22, R, -2.55, 0.30],
    [-0.88, R, -2.55, 0.30],
    [ 0.88, R, -2.55, 0.30]
  ].forEach(([wx, wy, wz, width], idx) => {
    const isFront = idx < 2;
    const side = idx % 2 === 0 ? -1 : 1;
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: R,
      width,
      side,
      isFront,
      isHeavy: true,
      tireMat,
      rimMat: chromeMat,
      rotorMat,
      caliperMat: null,
      darkMat,
      studioName: `${isFront ? 'Front' : 'Rear'} wheel ${idx}`
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  });

  return finalizeVehicle({
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    wheelPivots,
    wheelSpinners,
    flameL: busExL.flame,
    flameR: busExR.flame,
    windowMaterial: glassMat,
    steeringPivot,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: true,
    headlightL,
    headlightR,
    carScale,
    wheelRadius: R,
    cameraSeat: new THREE.Vector3(BUS_SEAT_ANCHORS[0][0], BUS_SEAT_ANCHORS[0][1], BUS_SEAT_ANCHORS[0][2] - 0.14),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.25,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  });
}

/**
 * 18-Wheeler Semi-Truck Tractor (10 heavy wheels: 2 front steer + 8 tandem rear duals)
 * Designed to pair directly with `buildTrailerMesh` via `fifthWheelAnchor`.
 */
export function buildSemiTruckMesh({
  name = '18-WHEELER TRACTOR',
  bodyHex = 0xb91c1c,
  accentHex = 0xf8fafc,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = TRUCK_DEFAULT_SCALE,
  hasSleeper = true
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : TRUCK_DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 7,
    repeatY: 5,
    metalness: 0.72,
    roughness: 0.62,
    clearcoat: 0.85,
    clearcoatRoughness: 0.40,
    envMapIntensity: 1.45,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.011;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.70,
    roughness: 0.62,
    clearcoat: 0.80,
    clearcoatRoughness: 0.40,
    envMapIntensity: 1.4,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.009;
  accentMat.needsUpdate = true;

  const chromeMat = makeMat(0xf8fafc, {
    texType: 'brushedsteel',
    metalness: 0.94,
    roughness: 0.36,
    envMapIntensity: 1.75,
    flatShading: false
  });
  chromeMat.roughnessMap = carBaseRough.tex;
  chromeMat.bumpMap = carScratchBumpTex;
  chromeMat.bumpScale = 0.006;
  chromeMat.needsUpdate = true;

  const frameMat = makeMat(0x111827, { roughness: 0.65, metalness: 0.45, flatShading: false });
  const darkTrimMat = makeMat(0x1e293b, { roughness: 0.78, metalness: 0.22, flatShading: false });
  const wheelWellMat = makeMat(0x090d16, { roughness: 0.92, metalness: 0.05, side: THREE.DoubleSide, flatShading: false });
  const leatherMat = makeMat(0x1f2937, { roughness: 0.68, metalness: 0.10, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.88, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.85, roughness: 0.40, flatShading: false });

  const glassMat = makeGlassMat();

  const mirrorGlassMat = makeMat(0xe2e8f0, {
    metalness: 0.96,
    roughness: 0.08,
    envMapIntensity: 1.8,
    flatShading: false
  });

  const R = 0.54;
  const frontZ = 3.10;
  const tandemZ1 = -2.05;
  const tandemZ2 = -3.35;
  const cabFrontZ = 1.48;
  const cabRearZ = hasSleeper ? -1.18 : 0.05;
  const cabLen = cabFrontZ - cabRearZ;
  const cabCenterZ = (cabFrontZ + cabRearZ) * 0.5;
  const doorFrontZ = cabFrontZ - 0.08;
  const doorLen = 1.06;
  const doorRearZ = doorFrontZ - doorLen;

  // --- Steel Ladder Frame Rails & Rear Tandem Suspension ---
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.26, 8.20), frameMat);
    rail.userData.studioName = side < 0 ? 'Left Frame Rail' : 'Right Frame Rail';
    rail.position.set(side * 0.46, 0.88, -0.05);
    rail.castShadow = true;
    chassis.add(rail);

    const quarterFender = new THREE.Mesh(
      new THREE.CylinderGeometry(0.64, 0.64, 0.66, 16, 1, true, 0, Math.PI * 0.58),
      chromeMat
    );
    quarterFender.rotation.set(0, Math.PI / 2, Math.PI / 2);
    quarterFender.rotation.x = 0.22;
    quarterFender.position.set(side * 1.04, R, tandemZ1 + 0.12);
    chassis.add(quarterFender);

    // Rear mudflaps behind tandem drive axle
    const flapBracket = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.05, 0.05), chromeMat);
    flapBracket.position.set(side * 1.04, 0.82, -3.98);
    const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.68, 0.025), frameMat);
    mudflap.position.set(side * 1.04, 0.46, -4.00);
    const flapWeight = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.09, 0.032), chromeMat);
    flapWeight.position.set(side * 1.04, 0.18, -4.00);
    chassis.add(flapBracket, mudflap, flapWeight);

    // Tandem air-ride suspension beams
    for (const tz of [tandemZ1, tandemZ2]) {
      const axleHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.90, 12), frameMat);
      axleHousing.rotation.z = Math.PI / 2;
      axleHousing.position.set(0, R, tz);
      const airBag = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.22, 12), darkTrimMat);
      airBag.position.set(side * 0.46, 0.68, tz - 0.24);
      chassis.add(axleHousing, airBag);
    }
  }

  for (let cz = -3.80; cz <= 3.60; cz += 1.05) {
    const crossMember = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.18, 0.12), frameMat);
    crossMember.position.set(0, 0.88, cz);
    chassis.add(crossMember);
  }

  // Catwalk deck plate behind cab
  const catwalk = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.04, 0.62), chromeMat);
  catwalk.position.set(0, 1.03, cabRearZ - 0.34);
  chassis.add(catwalk);

  // --- Fifth-Wheel Hitch Plate (Coupling Point for Trailer) ---
  const fifthWheelZ = -2.68;
  const fifthWheelY = 1.24;
  const fifthWheelGroup = new THREE.Group();
  fifthWheelGroup.userData.studioName = 'Fifth Wheel Hitch';
  fifthWheelGroup.position.set(0, fifthWheelY, fifthWheelZ);

  const fwBase = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.18, 0.88), frameMat);
  fwBase.position.y = -0.11;
  const fwPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.06, 20), darkTrimMat);
  fwPlate.scale.set(1.02, 1, 1.15);
  const fwNotch = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.46), frameMat);
  fwNotch.position.set(0, 0.005, -0.32);
  const fwHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.36, 8), chromeMat);
  fwHandle.rotation.z = Math.PI / 2;
  fwHandle.position.set(0.56, -0.04, 0.06);
  fifthWheelGroup.add(fwBase, fwPlate, fwNotch, fwHandle);
  chassis.add(fifthWheelGroup);

  // Gladhand air & electrical lines pogo stick
  const pogoStick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 1.38, 10), chromeMat);
  pogoStick.position.set(0, 1.72, cabRearZ - 0.14);
  pogoStick.rotation.x = -0.12;
  const redAirline = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 8, 18, Math.PI * 1.4), makeMat(0xdc2626));
  redAirline.position.set(-0.08, 2.15, cabRearZ - 0.28);
  const blueAirline = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 8, 18, Math.PI * 1.4), makeMat(0x2563eb));
  blueAirline.position.set(0.08, 2.15, cabRearZ - 0.28);
  chassis.add(pogoStick, redAirline, blueAirline);

  // --- Long-Nose Hood, Sculpted Fenders & Chrome Grille ---
  const hoodLen = 2.48;
  const hoodRearZ = cabFrontZ + 0.02;
  const hoodFrontZ = hoodRearZ + hoodLen;
  const hoodCenterZ = (hoodRearZ + hoodFrontZ) * 0.5;

  const hoodShape = new THREE.Shape();
  hoodShape.moveTo(-0.74, -hoodLen * 0.5);
  hoodShape.lineTo(0.74, -hoodLen * 0.5);
  hoodShape.lineTo(0.58, hoodLen * 0.5);
  hoodShape.quadraticCurveTo(0, hoodLen * 0.5 + 0.08, -0.58, hoodLen * 0.5);
  hoodShape.closePath();

  const hoodTop = new THREE.Mesh(
    extrudePlanform(hoodShape, 0.72, { bevelThickness: 0.07, bevelSize: 0.06, bevelSegments: 4 }),
    bodyMat
  );
  hoodTop.userData.studioName = 'Engine Hood';
  hoodTop.position.set(0, 1.62, hoodCenterZ);
  hoodTop.rotation.x = 0.035;
  hoodTop.castShadow = true;
  hoodTop.receiveShadow = true;

  const hoodCenterTrim = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, hoodLen - 0.06), chromeMat);
  hoodCenterTrim.position.set(0, 1.985, hoodCenterZ);
  hoodCenterTrim.rotation.x = 0.035;

  const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.016, hoodLen - 0.14), accentMat);
  hoodStripe.position.set(0, 1.978, hoodCenterZ);
  hoodStripe.rotation.x = 0.035;

  const hoodOrnament = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.16, 10), chromeMat);
  hoodOrnament.rotation.x = Math.PI / 2;
  hoodOrnament.position.set(0, 1.95, hoodFrontZ + 0.02);

  const hoodPart = new THREE.Group();
  hoodPart.userData.studioName = 'Engine Hood Assembly';
  hoodPart.userData.impactBounds = { minX: -0.82, maxX: 0.82, minZ: hoodRearZ, maxZ: hoodFrontZ };
  hoodPart.add(hoodTop, hoodCenterTrim, hoodStripe, hoodOrnament);
  chassis.add(hoodPart);

  // Swept Front Fenders & Wheel Wells
  const archR = 0.64;
  const fenderShape = new THREE.Shape();
  fenderShape.moveTo(cabFrontZ - 0.08, 0.62);
  fenderShape.lineTo(frontZ - archR, 0.62);
  fenderShape.absarc(frontZ, R, archR, Math.PI, 0, true);
  fenderShape.lineTo(hoodFrontZ - 0.04, 0.62);
  fenderShape.lineTo(hoodFrontZ - 0.06, 1.18);
  fenderShape.quadraticCurveTo(frontZ, 1.38, cabFrontZ - 0.08, 1.24);
  fenderShape.closePath();

  const truckFenderGeo = extrudeSideProfile(fenderShape, 0.44, {
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelSegments: 3
  });
  const wheelWellGeo = getUnitWheelWellGeo();

  const amberMat = makeMat(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.95 });
  const hlLensMat = makeMat(0xe0f2fe, { emissive: 0xbae6fd, emissiveIntensity: 1.45 });
  const hlDrlMat = makeMat(0xfef9c3, { emissive: 0xfef08a, emissiveIntensity: 1.15 });
  let headlightL, headlightR;

  for (const side of [-1, 1]) {
    const fender = new THREE.Mesh(truckFenderGeo, bodyMat);
    fender.userData.studioName = side < 0 ? 'Front Left Fender' : 'Front Right Fender';
    fender.position.set(side * 0.96, 0, 0);
    fender.castShadow = true;
    fender.receiveShadow = true;
    chassis.add(fender);

    const tub = new THREE.Mesh(wheelWellGeo, wheelWellMat);
    tub.scale.set(0.46, archR - 0.01, archR - 0.01);
    tub.position.set(side * 0.94, R, frontZ);
    chassis.add(tub);

    // Dual Rectangular Chrome Headlight Pods with reflectors, divider bar, DRL brow & clear lenses
    const trDm = getDetailMats();
    const hlHousing = new THREE.Mesh(roundedBoxGeo(0.44, 0.21, 0.22, 0.055, 1, 2), chromeMat);
    hlHousing.position.set(side * 0.96, 0.96, hoodFrontZ - 0.02);
    const hlBezel = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.15, 0.23), darkTrimMat);
    hlBezel.position.set(side * 0.96, 0.96, hoodFrontZ - 0.015);
    const hlDivider = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.15, 0.248), chromeMat);
    hlDivider.position.set(side * 0.96, 0.96, hoodFrontZ - 0.008);
    const hlReflect1 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.115, 0.02), trDm.reflector);
    hlReflect1.position.set(side * 0.87, 0.96, hoodFrontZ + 0.098);
    const hlReflect2 = hlReflect1.clone();
    hlReflect2.position.x = side * 1.05;
    const hlLamp1 = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.022, 12), hlLensMat);
    hlLamp1.rotation.x = Math.PI / 2;
    hlLamp1.position.set(side * 0.87, 0.96, hoodFrontZ + 0.106);
    const hlLamp2 = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.022, 12), trDm.reflector);
    hlLamp2.rotation.x = Math.PI / 2;
    hlLamp2.position.set(side * 1.05, 0.96, hoodFrontZ + 0.106);
    const hlBrow = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.014, 0.018), trDm.drl);
    hlBrow.position.set(side * 0.96, 1.032, hoodFrontZ + 0.102);
    const hlLensCover = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.15, 0.016), trDm.hlCover);
    hlLensCover.position.set(side * 0.96, 0.96, hoodFrontZ + 0.118);
    hlLensCover.renderOrder = 2;
    const fenderTurnBezel = new THREE.Mesh(roundedBoxGeo(0.095, 0.075, 0.20, 0.015, 1, 2), darkTrimMat);
    fenderTurnBezel.position.set(side * 1.155, 1.12, frontZ + 0.34);
    const fenderTurn = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.052, 0.175), amberMat);
    fenderTurn.position.set(side * 1.168, 1.12, frontZ + 0.34);
    chassis.add(hlHousing, hlBezel, hlDivider, hlReflect1, hlReflect2, hlLamp1, hlLamp2, hlBrow, hlLensCover, fenderTurnBezel, fenderTurn);

    if (side === -1) { headlightL = hlLamp1; }
    if (side === 1) { headlightR = hlLamp1; }

    // Side Cowl Chrome Air Cleaner Canisters
    const airCan = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.72, 16), chromeMat);
    airCan.position.set(side * 1.04, 1.62, cabFrontZ + 0.18);
    airCan.castShadow = true;
    const airCap = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.19, 0.09, 16), darkTrimMat);
    airCap.position.set(side * 1.04, 2.00, cabFrontZ + 0.18);
    const airStrap1 = new THREE.Mesh(new THREE.CylinderGeometry(0.186, 0.186, 0.035, 16), frameMat);
    airStrap1.position.set(side * 1.04, 1.82, cabFrontZ + 0.18);
    const airStrap2 = airStrap1.clone();
    airStrap2.position.y = 1.42;
    chassis.add(airCan, airCap, airStrap1, airStrap2);
  }

  // Tall Chrome Radiator Grille & Heavy Front Bumper
  const grilleShell = new THREE.Mesh(roundedBoxGeo(1.22, 1.14, 0.18, 0.07, 1, 2), chromeMat);
  grilleShell.userData.studioName = 'Radiator Grille';
  grilleShell.position.set(0, 1.38, hoodFrontZ + 0.04);
  grilleShell.castShadow = true;

  const grilleCore = new THREE.Mesh(roundedBoxGeo(1.06, 0.98, 0.19, 0.04, 1, 2), darkTrimMat);
  grilleCore.position.set(0, 1.38, hoodFrontZ + 0.045);
  chassis.add(grilleShell, grilleCore);

  for (let gx = -0.44; gx <= 0.44; gx += 0.11) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.96, 0.20), chromeMat);
    bar.position.set(gx, 1.38, hoodFrontZ + 0.05);
    chassis.add(bar);
  }

  const frontBumper = new THREE.Mesh(roundedBoxGeo(2.46, 0.36, 0.24, 0.09, 1, 2), chromeMat);
  frontBumper.userData.studioName = 'Chrome Front Bumper';
  frontBumper.position.set(0, 0.62, hoodFrontZ + 0.16);
  frontBumper.castShadow = true;
  chassis.add(frontBumper);

  for (const side of [-1, 1]) {
    const fogLight = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.25), hlDrlMat);
    fogLight.position.set(side * 0.88, 0.62, hoodFrontZ + 0.165);
    const towPin = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.12, 8), frameMat);
    towPin.rotation.x = Math.PI / 2;
    towPin.position.set(side * 0.46, 0.62, hoodFrontZ + 0.28);
    chassis.add(fogLight, towPin);
  }

  // --- Cylindrical Aluminum Fuel Tanks & Diamond-Plate Side Steps ---
  for (const side of [-1, 1]) {
    const tankLen = 1.68;
    const tankZ = 0.02;
    const tankY = 0.72;
    const tankX = side * 1.02;

    const tankBody = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, tankLen, 20), chromeMat);
    tankBody.rotation.x = Math.PI / 2;
    tankBody.position.set(tankX, tankY, tankZ);
    tankBody.castShadow = true;
    chassis.add(tankBody);

    for (const endZ of [-tankLen * 0.5, tankLen * 0.5]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 12), chromeMat);
      cap.scale.set(1, 1, 0.35);
      cap.position.set(tankX, tankY, tankZ + endZ);
      chassis.add(cap);
    }
    for (const sz of [-0.55, 0, 0.55]) {
      const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.328, 0.328, 0.04, 20), frameMat);
      strap.rotation.x = Math.PI / 2;
      strap.position.set(tankX, tankY, tankZ + sz);
      chassis.add(strap);
    }

    // Two-tier entry steps mounted over fuel tank
    const lowerStep = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.86), chromeMat);
    lowerStep.position.set(side * 1.24, 0.54, 0.72);
    const upperStep = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.86), chromeMat);
    upperStep.position.set(side * 1.18, 0.88, 0.72);
    chassis.add(lowerStep, upperStep);
  }

  // --- Cab & High-Roof Sleeper Compartment (Hollow Doorway Bay) ---
  const cabGroup = new THREE.Group();
  cabGroup.userData.studioName = 'Cab & Sleeper';
  chassis.add(cabGroup);

  const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.14, cabLen), frameMat);
  cabFloor.position.set(0, 1.12, cabCenterZ);
  cabFloor.receiveShadow = true;

  // Forward firewall / cowl bulkhead so doorway opening is unobstructed
  const firewall = new THREE.Mesh(new THREE.BoxGeometry(2.30, 0.82, 0.16), bodyMat);
  firewall.position.set(0, 1.56, cabFrontZ - 0.04);
  firewall.castShadow = true;

  // Rear cab / sleeper lower wall behind the door opening
  const rearCabLen = Math.max(0.24, doorRearZ - cabRearZ);
  const rearCabCenterZ = cabRearZ + rearCabLen * 0.5;
  const rearLowerBody = new THREE.Mesh(roundedBoxGeo(2.32, 0.82, rearCabLen, 0.08, 1, 2), bodyMat);
  rearLowerBody.position.set(0, 1.56, rearCabCenterZ);
  rearLowerBody.castShadow = true;
  rearLowerBody.receiveShadow = true;

  const rearBeltStripe = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.14, rearCabLen + 0.02), accentMat);
  rearBeltStripe.position.set(0, 1.76, rearCabCenterZ);

  cabGroup.add(cabFloor, firewall, rearLowerBody, rearBeltStripe);

  if (hasSleeper) {
    const sleeperLen = 1.42;
    const sleeperCenterZ = cabRearZ + sleeperLen * 0.5;
    const sleeperUpper = new THREE.Mesh(roundedBoxGeo(2.32, 1.48, sleeperLen, 0.16, 2, 3), bodyMat);
    sleeperUpper.userData.studioName = 'Sleeper Box';
    sleeperUpper.position.set(0, 2.70, sleeperCenterZ);
    sleeperUpper.castShadow = true;

    const sleeperRoofCap = new THREE.Mesh(roundedBoxGeo(2.36, 0.14, sleeperLen + 0.06, 0.06, 1, 2), bodyMat);
    sleeperRoofCap.position.set(0, 3.46, sleeperCenterZ);
    sleeperRoofCap.castShadow = true;

    // Aerodynamic roof fairing sloping forward to cab roof
    const fairingShape = new THREE.Shape();
    fairingShape.moveTo(-0.45, 0);
    fairingShape.lineTo(0.45, 0);
    fairingShape.quadraticCurveTo(0.10, 0.42, -0.45, 0.56);
    fairingShape.closePath();

    const roofFairing = new THREE.Mesh(
      extrudeSideProfile(fairingShape, 2.24, { bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 3 }),
      bodyMat
    );
    roofFairing.userData.studioName = 'Aero Roof Fairing';
    roofFairing.position.set(0, 2.94, sleeperCenterZ + sleeperLen * 0.5 + 0.42);
    roofFairing.castShadow = true;

    cabGroup.add(sleeperUpper, sleeperRoofCap, roofFairing);

    for (const side of [-1, 1]) {
      const sleeperWinFrame = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.34), darkTrimMat);
      sleeperWinFrame.position.set(side * 1.165, 2.66, sleeperCenterZ - 0.12);
      const sleeperWinGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.36), glassMat);
      sleeperWinGlass.position.set(side * 1.188, 2.66, sleeperCenterZ - 0.12);
      sleeperWinGlass.rotation.y = side * (Math.PI / 2);

      const luggageDoor = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.52, 0.64), darkTrimMat);
      luggageDoor.position.set(side * 1.165, 1.44, sleeperCenterZ);
      cabGroup.add(sleeperWinFrame, sleeperWinGlass, luggageDoor);
    }
  } else {
    const dayCabBackWall = new THREE.Mesh(roundedBoxGeo(2.30, 1.00, 0.14, 0.06, 1, 2), bodyMat);
    dayCabBackWall.position.set(0, 2.42, cabRearZ + 0.07);
    dayCabBackWall.castShadow = true;
    const dayCabRearWindow = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 0.54), glassMat);
    dayCabRearWindow.position.set(0, 2.48, cabRearZ - 0.005);
    dayCabRearWindow.rotation.y = Math.PI;
    cabGroup.add(dayCabBackWall, dayCabRearWindow);
  }

  // Forward Day-Cab Roof, Split Windshield, Sun Visor & Air Horns
  const dayCabRoof = new THREE.Mesh(roundedBoxGeo(2.30, 0.12, 1.32, 0.055, 1, 2), bodyMat);
  dayCabRoof.userData.studioName = 'Cab Roof';
  dayCabRoof.position.set(0, 2.92, 0.86);
  dayCabRoof.castShadow = true;

  const windshieldCenterPost = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.96, 0.09), bodyMat);
  windshieldCenterPost.position.set(0, 2.42, cabFrontZ - 0.03);
  windshieldCenterPost.rotation.x = -0.14;

  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(2.12, 0.92), glassMat);
  windshield.position.set(0, 2.42, cabFrontZ - 0.03);
  windshield.rotation.x = -0.14;

  // Exterior Chrome Sun Visor + 5 Amber Marker Lights
  const sunVisor = new THREE.Mesh(roundedBoxGeo(2.36, 0.18, 0.24, 0.07, 1, 2), chromeMat);
  sunVisor.userData.studioName = 'Chrome Sun Visor';
  sunVisor.position.set(0, 2.86, cabFrontZ + 0.06);
  sunVisor.rotation.x = 0.24;
  cabGroup.add(dayCabRoof, windshieldCenterPost, windshield, sunVisor);

  for (const mx of [-0.90, -0.45, 0, 0.45, 0.90]) {
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.06), amberMat);
    marker.position.set(mx, 2.96, cabFrontZ + 0.05);
    cabGroup.add(marker);
  }

  for (const side of [-1, 1]) {
    const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.98, 0.12), bodyMat);
    aPillar.position.set(side * 1.10, 2.42, cabFrontZ - 0.04);
    aPillar.rotation.x = -0.14;

    const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.98, 0.16), bodyMat);
    bPillar.position.set(side * 1.10, 2.42, 0.24);

    // Dual Chrome Roof Air Horns
    const hornTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.055, 0.56, 12), chromeMat);
    hornTube.rotation.x = Math.PI / 2;
    hornTube.position.set(side * 0.68, 3.04, 1.16);
    const hornBase = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.14), chromeMat);
    hornBase.position.set(side * 0.68, 2.98, 1.02);

    // Articulated heavy commercial wiper per split-windshield pane
    const trNormal = [0, Math.sin(0.14), Math.cos(0.14)];
    const trUp = [0, Math.cos(0.14), -Math.sin(0.14)];
    const wiper = createWiperMesh({
      pivot: [side < 0 ? -0.14 : 0.86, 1.97, cabFrontZ + 0.044],
      normal: trNormal, up: trUp,
      armLen: 0.34, bladeLen: 0.56, sweepAngle: 0.28, bladeAngle: 0.08, sweepDir: -1, lift: 0.020, scale: 1.15
    }, darkTrimMat, getDetailMats().rubber);

    cabGroup.add(aPillar, bPillar, hornTube, hornBase, wiper);
  }

  // --- Opening Left & Right Cab Doors ---
  function buildTruckDoor(side) {
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Left Cab Door' : 'Right Cab Door';
    pivot.position.set(side * 1.16, 1.56, doorFrontZ);

    const doorPanel = new THREE.Mesh(roundedBoxGeo(0.10, 0.82, doorLen, 0.04, 1, 2), bodyMat);
    doorPanel.position.set(0, 0, -doorLen * 0.5);
    doorPanel.castShadow = true;

    const trDoorInt = getInteriorMats();
    const innerCard = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.72, doorLen - 0.08), leatherMat);
    innerCard.position.set(-side * 0.045, 0, -doorLen * 0.5);
    const doorTrim = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.025, doorLen - 0.16), trDoorInt.alu);
    doorTrim.position.set(-side * 0.068, 0.22, -doorLen * 0.5);
    const armrest = new THREE.Mesh(roundedBoxGeo(0.075, 0.055, doorLen * 0.54, 0.016, 1, 2), trDoorInt.dash);
    armrest.position.set(-side * 0.088, 0.05, -doorLen * 0.52);
    const switchPod = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.018, 0.14), trDoorInt.piano);
    switchPod.position.set(-side * 0.088, 0.082, -0.32);
    const speaker = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.018, 14), trDoorInt.soot);
    speaker.rotation.z = Math.PI / 2;
    speaker.position.set(-side * 0.068, -0.18, -0.26);
    pivot.add(doorTrim, armrest, switchPod, speaker);

    const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, doorLen), accentMat);
    doorStripe.position.set(0, 0.20, -doorLen * 0.5);

    const doorGlass = new THREE.Mesh(new THREE.PlaneGeometry(doorLen - 0.14, 0.84), glassMat);
    doorGlass.position.set(side * 0.01, 0.84, -doorLen * 0.5);
    doorGlass.rotation.y = side * (Math.PI / 2);

    const windowFrameTop = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, doorLen), bodyMat);
    windowFrameTop.position.set(0, 1.28, -doorLen * 0.5);
    const windowFrameRear = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.90, 0.08), bodyMat);
    windowFrameRear.position.set(0, 0.84, -doorLen + 0.04);

    const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.045), chromeMat);
    doorHandle.position.set(side * 0.065, 0.16, -doorLen + 0.16);

    const grabBar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.72, 8), chromeMat);
    grabBar.position.set(side * 0.08, 0.34, -doorLen + 0.04);

    const mirror = createSideMirror({
      side,
      bodyMat,
      trimMat: chromeMat,
      mirrorGlassMat,
      isTruck: true
    });
    mirror.position.set(side * 0.04, 0.78, -0.14);

    pivot.add(doorPanel, innerCard, doorStripe, doorGlass, windowFrameTop, windowFrameRear, doorHandle, grabBar, mirror);
    pivot.userData.damageHalfLength = doorLen * 0.5;
    return pivot;
  }

  const doorLeftPivot = buildTruckDoor(-1);
  const doorRightPivot = buildTruckDoor(1);
  cabGroup.add(doorLeftPivot, doorRightPivot);

  // --- Truck Interior (Dashboard, carSpeedometer.png, carScreen.png, Console, Booted Shifter) ---
  const trInt = getInteriorMats();
  const dashboard = new THREE.Mesh(roundedBoxGeo(2.10, 0.30, 0.48, 0.04, 1, 2), trInt.dash);
  dashboard.userData.studioName = 'Dashboard';
  dashboard.position.set(0, 1.92, cabFrontZ - 0.26);

  const dashRail = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.022, 0.025), trInt.alu);
  dashRail.position.set(0, 1.88, cabFrontZ - 0.502);

  const gaugeHood = new THREE.Mesh(roundedBoxGeo(0.56, 0.19, 0.14, 0.025, 1, 2), darkTrimMat);
  gaugeHood.position.set(-0.58, 2.00, cabFrontZ - 0.48);
  const gaugePanel = createFittedDisplay(0.46, 0.16, 'assets/images/carSpeedometer.png', 'Truck Speedometer', 0.96);
  gaugePanel.position.set(-0.58, 2.00, cabFrontZ - 0.556);
  gaugePanel.rotation.set(0.10, Math.PI, 0);

  const trScrBezel = new THREE.Mesh(roundedBoxGeo(0.32, 0.19, 0.028, 0.012, 1, 2), trInt.piano);
  trScrBezel.position.set(-0.04, 1.97, cabFrontZ - 0.52);
  trScrBezel.rotation.set(0.12, 0.14, 0);
  const trScrN = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(0.12, 0.14, 0, 'XYZ'));
  const trCenterScreen = createFittedDisplay(0.29, 0.165, 'assets/images/carScreen.png', 'Truck Center Screen', 0.90);
  trCenterScreen.position.set(-0.04 + trScrN.x * 0.018, 1.97 + trScrN.y * 0.018, cabFrontZ - 0.52 + trScrN.z * 0.018);
  trCenterScreen.rotation.set(0.12, Math.PI + 0.14, 0);

  const cbRadio = new THREE.Mesh(roundedBoxGeo(0.26, 0.09, 0.22, 0.015, 1, 2), darkTrimMat);
  cbRadio.position.set(0, 2.82, cabFrontZ - 0.26);

  const doghouse = new THREE.Mesh(roundedBoxGeo(0.34, 0.22, 0.72, 0.03, 1, 2), trInt.dash);
  doghouse.position.set(0, 1.26, 0.72);
  for (const cz of [0.58, 0.46]) {
    const cupRim = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.014, 14), trInt.alu);
    cupRim.position.set(0.08, 1.375, cz);
    const cupWell = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.016, 12), trInt.soot);
    cupWell.position.set(0.08, 1.376, cz);
    cabGroup.add(cupRim, cupWell);
  }

  const steeringPivot = createSteeringAssembly({
    radius: 0.29,
    rimMat: leatherMat,
    spokeMat: chromeMat,
    accentMat
  });
  steeringPivot.position.set(-0.58, 2.04, cabFrontZ - 0.56);
  steeringPivot.rotation.x = -0.78;

  const shiftBoot = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.068, 0.14, 10), trInt.soot);
  shiftBoot.position.set(-0.14, 1.28, 0.86);
  const shifterStick = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, 0.74, 8), chromeMat);
  shifterStick.position.set(-0.14, 1.54, 0.82);
  shifterStick.rotation.x = -0.18;
  const shifterKnob = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), darkTrimMat);
  shifterKnob.position.set(-0.14, 1.90, 0.75);

  cabGroup.add(dashboard, dashRail, gaugeHood, gaugePanel, trScrBezel, trCenterScreen, cbRadio, doghouse, steeringPivot, shiftBoot, shifterStick, shifterKnob);

  for (const side of [-1, 1]) {
    const seat = createSeatAssembly({
      width: 0.54,
      depth: 0.52,
      backHeight: 0.62,
      bolster: 0.05,
      recline: 0.14,
      withHeadrest: true,
      pedestalHeight: 0.38,
      upholsteryMat: leatherMat,
      shellMat: darkTrimMat,
      accentMat: side < 0 ? accentMat : null,
      studioName: side < 0 ? 'Driver Air-Ride Seat' : 'Passenger Air-Ride Seat'
    });
    seat.position.set(side * 0.58, 1.18, 0.58);
    cabGroup.add(seat);
  }

  // --- Twin Vertical Chrome Exhaust Smokestacks ---
  const stackBaseZ = cabRearZ - 0.04;
  const truckExL = createExhaustAssembly({
    chromeMat,
    darkMat: frameMat,
    radius: 0.085,
    length: 0.36,
    flameScale: 1.25,
    vertical: true,
    stackStyle: true
  });
  const truckExR = createExhaustAssembly({
    chromeMat,
    darkMat: frameMat,
    radius: 0.085,
    length: 0.36,
    flameScale: 1.25,
    vertical: true,
    stackStyle: true
  });

  for (const [side, ex] of [[-1, truckExL], [1, truckExR]]) {
    const sx = side * 1.24;
    const lowerElbow = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.62, 12), chromeMat);
    lowerElbow.rotation.z = Math.PI / 2;
    lowerElbow.position.set(side * 0.94, 0.92, stackBaseZ);

    const stackPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 2.52, 14), chromeMat);
    stackPipe.position.set(sx, 2.18, stackBaseZ);
    stackPipe.castShadow = true;

    const heatShield = new THREE.Mesh(
      new THREE.CylinderGeometry(0.105, 0.105, 1.48, 14, 1, true),
      chromeMat
    );
    heatShield.position.set(sx, 1.88, stackBaseZ);

    ex.tipGroup.position.set(sx, 3.58, stackBaseZ);
    ex.flame.position.set(sx, 3.74, stackBaseZ);

    chassis.add(lowerElbow, stackPipe, heatShield, ex.tipGroup, ex.flame);
  }

  // --- Rear DOT Taillight Bar (grommets, LED brake rings, amber turn, reverse & 3-lamp ID cluster) ---
  const trDmRear = getDetailMats();
  const tlMat = trDmRear.tlLed;
  const rearLightBar = new THREE.Mesh(roundedBoxGeo(2.18, 0.18, 0.08, 0.04, 1, 2), chromeMat);
  rearLightBar.position.set(0, 0.86, -4.14);
  chassis.add(rearLightBar);

  for (const side of [-1, 1]) {
    for (const [offX, mat, isRing] of [[0.92, tlMat, true], [0.74, amberMat, false], [0.56, trDmRear.rev, false]]) {
      const grommet = new THREE.Mesh(new THREE.TorusGeometry(0.056, 0.011, 6, 14), trDmRear.rubber);
      grommet.position.set(side * offX, 0.86, -4.184);
      chassis.add(grommet);
      if (isRing) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.012, 8, 14), mat);
        ring.position.set(side * offX, 0.86, -4.186);
        const backing = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.02, 12), trDmRear.tlCover);
        backing.rotation.x = Math.PI / 2;
        backing.position.set(side * offX, 0.86, -4.182);
        chassis.add(ring, backing);
      } else {
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.024, 12), mat);
        lamp.rotation.x = Math.PI / 2;
        lamp.position.set(side * offX, 0.86, -4.182);
        chassis.add(lamp);
      }
    }
  }
  for (const idX of [-0.14, 0, 0.14]) {
    const idLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 10), tlMat);
    idLamp.rotation.x = Math.PI / 2;
    idLamp.position.set(idX, 0.86, -4.182);
    chassis.add(idLamp);
  }

  // --- 10 Heavy Wheels (2 Front Steer + 8 Tandem Rear Duals) ---
  const wheelPivots = [];
  const wheelSpinners = [];
  const wheelConfigs = [
    [-1.06, R, frontZ,   0.34, -1, true,  'Front Left Steer Wheel'],
    [ 1.06, R, frontZ,   0.34,  1, true,  'Front Right Steer Wheel'],
    [-1.22, R, tandemZ1, 0.30, -1, false, 'Mid-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ1, 0.30,  1, false, 'Mid-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ1, 0.30,  1, false, 'Mid-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ1, 0.30, -1, false, 'Mid-Right Inner Dual Wheel'],
    [-1.22, R, tandemZ2, 0.30, -1, false, 'Rear-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ2, 0.30,  1, false, 'Rear-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ2, 0.30,  1, false, 'Rear-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ2, 0.30, -1, false, 'Rear-Right Inner Dual Wheel']
  ];

  for (const [wx, wy, wz, width, dishSide, isFront, studioName] of wheelConfigs) {
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: R,
      width,
      side: dishSide,
      isFront,
      isHeavy: true,
      tireMat,
      rimMat: chromeMat,
      rotorMat,
      caliperMat: null,
      darkMat: frameMat,
      studioName
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  }

  return finalizeVehicle({
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    hoodPart,
    wheelPivots,
    wheelSpinners,
    flameL: truckExL.flame,
    flameR: truckExR.flame,
    windowMaterial: glassMat,
    steeringPivot,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: false,
    isSemiTruck: true,
    headlightL,
    headlightR,
    carScale,
    wheelRadius: R,
    fifthWheelAnchor: new THREE.Vector3(0, fifthWheelY, fifthWheelZ),
    cameraSeat: new THREE.Vector3(-0.58, 2.26, 0.44),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.22,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  });
}

export const build18WheelerMesh = buildSemiTruckMesh;

/**
 * 53-Foot Semi-Trailer (8 tandem dual wheels)
 * Aligns with `buildSemiTruckMesh().fifthWheelAnchor` via `kingpinAnchor`.
 */
export function buildTrailerMesh({
  name = 'SEMI TRAILER',
  bodyHex = 0xf8fafc,
  accentHex = 0xb91c1c,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = TRAILER_DEFAULT_SCALE,
  hasReeferUnit = true,
  hasAeroSkirts = true,
  landingGearDown = false
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : TRAILER_DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Trailer Body & Frame';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 10,
    repeatY: 4,
    metalness: 0.48,
    roughness: 0.62,
    clearcoat: 0.55,
    clearcoatRoughness: 0.40,
    envMapIntensity: 1.25,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.01;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.65,
    roughness: 0.62,
    clearcoat: 0.72,
    clearcoatRoughness: 0.40,
    envMapIntensity: 1.35,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.009;
  accentMat.needsUpdate = true;

  const aluminumMat = makeMat(0xe2e8f0, {
    texType: 'brushedsteel',
    metalness: 0.88,
    roughness: 0.38,
    envMapIntensity: 1.6,
    flatShading: false
  });

  const interiorWallMat = makeMat(0xcbd5e1, { roughness: 0.86, metalness: 0.12, flatShading: false });
  const woodFloorMat = makeMat(0x78350f, { roughness: 0.90, metalness: 0.05, flatShading: false });
  const frameMat = makeMat(0x111827, { roughness: 0.72, metalness: 0.38, flatShading: false });
  const darkTrimMat = makeMat(0x1e293b, { roughness: 0.82, metalness: 0.20, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.88, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.85, roughness: 0.40, flatShading: false });
  const amberMat = makeMat(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.95 });
  const tlMat = makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.95 });

  const R = 0.54;
  const halfLen = 6.30;
  const trailerLen = halfLen * 2;
  const halfW = 1.26;
  const wallThick = 0.08;
  const boxBottomY = 1.32;
  const boxHeight = 2.62;
  const boxTopY = boxBottomY + boxHeight;
  const boxCenterY = boxBottomY + boxHeight * 0.5;
  const kingpinZ = 5.15;
  const kingpinY = 1.24;
  const tandemZ1 = -4.25;
  const tandemZ2 = -5.55;

  // --- Hollow Dry-Van Box Shell (Visible Interior When Swing Doors Open) ---
  const cargoShell = new THREE.Group();
  cargoShell.userData.studioName = 'Cargo Box';

  const boxFloor = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, 0.12, trailerLen), woodFloorMat);
  boxFloor.position.set(0, boxBottomY + 0.06, 0);
  boxFloor.receiveShadow = true;

  const boxRoof = new THREE.Mesh(roundedBoxGeo(halfW * 2, 0.10, trailerLen, 0.04, 1, 2), aluminumMat);
  boxRoof.position.set(0, boxTopY - 0.05, 0);
  boxRoof.castShadow = true;

  const frontNoseWall = new THREE.Mesh(roundedBoxGeo(halfW * 2, boxHeight, 0.12, 0.05, 1, 2), bodyMat);
  frontNoseWall.position.set(0, boxCenterY, halfLen - 0.06);
  frontNoseWall.castShadow = true;

  cargoShell.add(boxFloor, boxRoof, frontNoseWall);

  for (const side of [-1, 1]) {
    const outerWall = new THREE.Mesh(new THREE.BoxGeometry(wallThick * 0.5, boxHeight, trailerLen), bodyMat);
    outerWall.position.set(side * (halfW - wallThick * 0.25), boxCenterY, 0);
    outerWall.castShadow = true;
    outerWall.receiveShadow = true;

    const innerWall = new THREE.Mesh(new THREE.BoxGeometry(wallThick * 0.5, boxHeight - 0.20, trailerLen - 0.16), interiorWallMat);
    innerWall.position.set(side * (halfW - wallThick * 0.75), boxCenterY, 0.02);
    innerWall.receiveShadow = true;

    cargoShell.add(outerWall, innerWall);
  }
  chassis.add(cargoShell);

  // Extruded Aluminum Top & Bottom Perimeter Rails + Corrugated Ribs
  for (const side of [-1, 1]) {
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, trailerLen + 0.04), aluminumMat);
    topRail.position.set(side * halfW, boxTopY - 0.05, 0);

    const botRail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.18, trailerLen + 0.04), aluminumMat);
    botRail.position.set(side * halfW, boxBottomY + 0.06, 0);

    const liveryStripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.34, trailerLen - 0.06), accentMat);
    liveryStripe.position.set(side * (halfW + 0.008), boxBottomY + 1.16, 0);

    const upperAccent = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.10, trailerLen - 0.06), accentMat);
    upperAccent.position.set(side * (halfW + 0.008), boxBottomY + 1.44, 0);

    chassis.add(topRail, botRail, liveryStripe, upperAccent);

    // Vertical corrugated side ribs + amber/red DOT conspicuity markers
    for (let rz = -halfLen + 0.35; rz <= halfLen - 0.35; rz += 0.62) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.022, boxHeight - 0.30, 0.06), bodyMat);
      rib.position.set(side * (halfW + 0.005), boxCenterY, rz);
      chassis.add(rib);
    }

    for (const [mz, mat] of [[halfLen - 0.18, amberMat], [0, amberMat], [-halfLen + 0.18, tlMat]]) {
      const topMarker = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 0.12), mat);
      topMarker.position.set(side * (halfW + 0.02), boxTopY - 0.06, mz);
      const botMarker = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 0.12), mat);
      botMarker.position.set(side * (halfW + 0.02), boxBottomY + 0.06, mz);
      chassis.add(topMarker, botMarker);
    }
  }

  // Front Nose Corner Posts, Gladhand Receptacle & Optional Reefer Unit
  for (const side of [-1, 1]) {
    const frontPost = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, boxHeight, 12), aluminumMat);
    frontPost.position.set(side * (halfW - 0.04), boxCenterY, halfLen - 0.04);
    chassis.add(frontPost);
  }

  const gladhandBox = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.12), aluminumMat);
  gladhandBox.position.set(0, boxBottomY + 0.42, halfLen + 0.05);
  const redPort = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.08, 10), makeMat(0xdc2626));
  redPort.rotation.x = Math.PI / 2;
  redPort.position.set(-0.12, boxBottomY + 0.42, halfLen + 0.11);
  const bluePort = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.08, 10), makeMat(0x2563eb));
  bluePort.rotation.x = Math.PI / 2;
  bluePort.position.set(0.12, boxBottomY + 0.42, halfLen + 0.11);
  chassis.add(gladhandBox, redPort, bluePort);

  if (hasReeferUnit) {
    const reeferGroup = new THREE.Group();
    reeferGroup.userData.studioName = 'Refrigeration Unit';
    reeferGroup.position.set(0, boxTopY - 0.72, halfLen + 0.22);

    const reeferHousing = new THREE.Mesh(roundedBoxGeo(1.48, 1.18, 0.44, 0.1, 1, 2), aluminumMat);
    reeferHousing.castShadow = true;
    const reeferGrille = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.72, 0.46), darkTrimMat);
    reeferGrille.position.y = 0.08;
    const reeferBadge = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.12, 0.47), accentMat);
    reeferBadge.position.y = -0.40;
    reeferGroup.add(reeferHousing, reeferGrille, reeferBadge);
    chassis.add(reeferGroup);
  }

  // --- Undercarriage, Kingpin Plate, Landing Gear & Side Aero Skirts ---
  const upperCouplerPlate = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.08, 2.10), frameMat);
  upperCouplerPlate.position.set(0, boxBottomY - 0.04, kingpinZ - 0.15);
  const kingpin = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.14, 12), aluminumMat);
  kingpin.userData.studioName = 'Kingpin';
  kingpin.position.set(0, kingpinY - 0.05, kingpinZ);
  chassis.add(upperCouplerPlate, kingpin);

  // Longitudinal I-Beam Frame Rails & Crossmembers
  for (const side of [-1, 1]) {
    const subRail = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.22, trailerLen - 0.60), frameMat);
    subRail.position.set(side * 0.54, boxBottomY - 0.14, -0.10);
    chassis.add(subRail);
  }
  for (let bz = -halfLen + 0.50; bz <= halfLen - 0.50; bz += 0.90) {
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.12, 0.08), frameMat);
    crossBeam.position.set(0, boxBottomY - 0.08, bz);
    chassis.add(crossBeam);
  }

  // Crank-Down Landing Gear Legs & Sand Shoes
  const landingGearGroup = new THREE.Group();
  landingGearGroup.userData.studioName = 'Landing Gear';
  const lgBottomY = landingGearDown ? 0.04 : 0.66;
  const lgTopY = boxBottomY - 0.10;
  const lgHeight = lgTopY - lgBottomY;
  const lgZ = 2.85;

  for (const side of [-1, 1]) {
    const legOuter = new THREE.Mesh(new THREE.BoxGeometry(0.14, lgHeight * 0.62, 0.14), frameMat);
    legOuter.position.set(side * 0.72, lgTopY - lgHeight * 0.31, lgZ);
    const legInner = new THREE.Mesh(new THREE.BoxGeometry(0.10, lgHeight * 0.55, 0.10), aluminumMat);
    legInner.position.set(side * 0.72, lgBottomY + lgHeight * 0.275, lgZ);
    const sandShoe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.32), frameMat);
    sandShoe.position.set(side * 0.72, lgBottomY, lgZ);
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.92, 8), frameMat);
    strut.rotation.x = 0.72;
    strut.position.set(side * 0.72, lgTopY - 0.28, lgZ + 0.34);
    landingGearGroup.add(legOuter, legInner, sandShoe, strut);
  }
  const crankShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.66, 8), aluminumMat);
  crankShaft.rotation.z = Math.PI / 2;
  crankShaft.position.set(0.06, lgTopY - 0.26, lgZ);
  const crankHandle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.04), aluminumMat);
  crankHandle.position.set(0.90, lgTopY - 0.36, lgZ);
  landingGearGroup.add(crankShaft, crankHandle);
  chassis.add(landingGearGroup);

  // Side Aerodynamic Trailer Skirts
  if (hasAeroSkirts) {
    const skirtLen = 5.40;
    const skirtZ = -0.35;
    for (const side of [-1, 1]) {
      const skirtPanel = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.62, skirtLen), bodyMat);
      skirtPanel.userData.studioName = side < 0 ? 'Left Aero Skirt' : 'Right Aero Skirt';
      skirtPanel.position.set(side * (halfW - 0.04), boxBottomY - 0.38, skirtZ);
      skirtPanel.rotation.z = -side * 0.08;
      skirtPanel.castShadow = true;

      const skirtBottomEdge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, skirtLen), darkTrimMat);
      skirtBottomEdge.position.set(side * (halfW - 0.06), boxBottomY - 0.68, skirtZ);
      chassis.add(skirtPanel, skirtBottomEdge);
    }
  }

  // Tandem Axle Housings & Mudflaps
  for (const tz of [tandemZ1, tandemZ2]) {
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.92, 12), frameMat);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, R, tz);
    chassis.add(axle);
  }

  for (const side of [-1, 1]) {
    const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.66, 0.025), frameMat);
    mudflap.position.set(side * 1.04, 0.48, -6.18);
    const flapReflector = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.05, 0.032), tlMat);
    flapReflector.position.set(side * 1.04, 0.78, -6.18);
    chassis.add(mudflap, flapReflector);
  }

  // --- Rear Door Surround Frame & Swing Barn Doors ---
  const rearHeader = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.04, 0.14, 0.14), aluminumMat);
  rearHeader.position.set(0, boxTopY - 0.05, -halfLen + 0.02);
  const rearSill = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.04, 0.16, 0.14), aluminumMat);
  rearSill.position.set(0, boxBottomY + 0.06, -halfLen + 0.02);
  chassis.add(rearHeader, rearSill);

  for (const side of [-1, 1]) {
    const rearPost = new THREE.Mesh(new THREE.BoxGeometry(0.12, boxHeight + 0.04, 0.14), aluminumMat);
    rearPost.position.set(side * (halfW - 0.04), boxCenterY, -halfLen + 0.02);
    chassis.add(rearPost);
  }

  function buildTrailerDoor(side) {
    const doorW = halfW - 0.10;
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Rear Left Swing Door' : 'Rear Right Swing Door';
    pivot.position.set(side * (halfW - 0.08), boxCenterY, -halfLen - 0.04);

    const doorPanel = new THREE.Mesh(roundedBoxGeo(doorW, boxHeight - 0.24, 0.06, 0.02, 1, 2), bodyMat);
    doorPanel.position.set(-side * (doorW * 0.5), 0, 0);
    doorPanel.castShadow = true;

    const lockRod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, boxHeight - 0.18, 10), aluminumMat);
    lockRod.position.set(-side * (doorW - 0.22), 0, -0.045);

    const latchHandle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.04), aluminumMat);
    latchHandle.position.set(-side * (doorW - 0.32), -0.34, -0.055);

    for (const hy of [-0.95, -0.32, 0.32, 0.95]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.04), aluminumMat);
      hinge.position.set(-side * 0.06, hy, -0.04);
      pivot.add(hinge);
    }

    pivot.add(doorPanel, lockRod, latchHandle);
    return pivot;
  }

  const doorLeftPivot = buildTrailerDoor(-1);
  const doorRightPivot = buildTrailerDoor(1);
  chassis.add(doorLeftPivot, doorRightPivot);

  // Rear Bumper, DOT Underride Guard & Taillights
  const rearBumper = new THREE.Mesh(roundedBoxGeo(halfW * 2 + 0.06, 0.24, 0.18, 0.06, 1, 2), aluminumMat);
  rearBumper.position.set(0, boxBottomY - 0.10, -halfLen - 0.04);

  const underrideBar = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.12, 0.10), frameMat);
  underrideBar.userData.studioName = 'DOT Underride Guard';
  underrideBar.position.set(0, 0.54, -halfLen - 0.04);
  chassis.add(rearBumper, underrideBar);

  const tlDm = getDetailMats();
  for (const side of [-1, 1]) {
    const verticalStrut = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.68, 0.10), frameMat);
    verticalStrut.position.set(side * 0.86, 0.86, -halfLen - 0.04);
    chassis.add(verticalStrut);

    for (const [offX, mat, isRing] of [[1.02, tlDm.tlLed, true], [0.82, amberMat, false], [0.62, tlDm.rev, false]]) {
      const grommet = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.012, 6, 14), tlDm.rubber);
      grommet.position.set(side * offX, boxBottomY - 0.10, -halfLen - 0.132);
      chassis.add(grommet);
      if (isRing) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.040, 0.012, 8, 14), mat);
        ring.position.set(side * offX, boxBottomY - 0.10, -halfLen - 0.136);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.050, 0.02, 12), tlDm.tlCover);
        cap.rotation.x = Math.PI / 2;
        cap.position.set(side * offX, boxBottomY - 0.10, -halfLen - 0.130);
        chassis.add(ring, cap);
      } else {
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.024, 12), mat);
        lamp.rotation.x = Math.PI / 2;
        lamp.position.set(side * offX, boxBottomY - 0.10, -halfLen - 0.130);
        chassis.add(lamp);
      }
    }
  }
  // Upper rear header 3-red DOT ID cluster + reflective red/white underride conspicuity tape
  for (const idX of [-0.16, 0, 0.16]) {
    const idLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.024, 10), tlDm.tlLed);
    idLamp.rotation.x = Math.PI / 2;
    idLamp.position.set(idX, boxTopY - 0.05, -halfLen - 0.056);
    chassis.add(idLamp);
  }
  for (let i = -5; i <= 5; i++) {
    const tape = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.012), i % 2 === 0 ? tlMat : tlDm.rev);
    tape.position.set(i * 0.195, 0.54, -halfLen - 0.095);
    chassis.add(tape);
  }

  // --- 8 Heavy Wheels (2 Tandem Dual Axles) ---
  const wheelPivots = [];
  const wheelSpinners = [];
  const trailerWheelConfigs = [
    [-1.22, R, tandemZ1, 0.30, -1, 'Trailer Mid-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ1, 0.30,  1, 'Trailer Mid-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ1, 0.30,  1, 'Trailer Mid-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ1, 0.30, -1, 'Trailer Mid-Right Inner Dual Wheel'],
    [-1.22, R, tandemZ2, 0.30, -1, 'Trailer Rear-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ2, 0.30,  1, 'Trailer Rear-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ2, 0.30,  1, 'Trailer Rear-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ2, 0.30, -1, 'Trailer Rear-Right Inner Dual Wheel']
  ];

  for (const [wx, wy, wz, width, dishSide, studioName] of trailerWheelConfigs) {
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: R,
      width,
      side: dishSide,
      isFront: false,
      isHeavy: true,
      tireMat,
      rimMat: aluminumMat,
      rotorMat,
      caliperMat: null,
      darkMat: frameMat,
      studioName
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  }

  return finalizeVehicle({
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    landingGearGroup,
    wheelPivots,
    wheelSpinners,
    flameL: null,
    flameR: null,
    windowMaterial: null,
    steeringPivot: null,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: false,
    isSemiTruck: false,
    isTrailer: true,
    carScale,
    wheelRadius: R,
    kingpinAnchor: new THREE.Vector3(0, kingpinY, kingpinZ)
  });
}

// ===========================================================================
// Motorcycle
// ===========================================================================
function _superRing(cy, hw, hh, z, n = 16, p = 2.4) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pts.push([hw * Math.sign(c) * Math.pow(Math.abs(c), 2 / p), cy + hh * Math.sign(s) * Math.pow(Math.abs(s), 2 / p), z]);
  }
  return pts;
}
const _stationLoft = (list, p = 2.4) => loftGeo(list.map(([z, cy, hw, hh]) => _superRing(cy, hw, hh, z, 16, p)), { capStart: 0, capEnd: 0 });

function _tube(pb, slot, a, b, r0, r1 = r0, seg = 8) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const dir = new THREE.Vector3().subVectors(B, A);
  const len = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(_upAxis, dir.normalize());
  const m = new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  pb.add(slot, new THREE.CylinderGeometry(r1, r0, len, seg), m);
}

const MOTO_R = 0.52;
const MOTO_FZ = 1.06;
const MOTO_RZ = -0.82;

function buildMotoParts(pb) {
  const R = MOTO_R;
  const forkTop = [0.66, 1.36];          // z, y
  // --- frame (dark steel trellis) ------------------------------------------------------------
  _tube(pb, 'frame', [0, 1.14, 0.72], [0, 1.13, -0.50], 0.030);                       // spine
  _tube(pb, 'frame', [0, 1.08, 0.72], [0, 0.56, 0.40], 0.028);                        // down tube
  _tube(pb, 'frame', [0, 0.56, 0.40], [0, 0.50, -0.26], 0.026);                       // cradle
  _tube(pb, 'frame', [0, 0.50, -0.26], [0, 0.70, -0.40], 0.026);
  for (const sx of [-1, 1]) {
    _tube(pb, 'frame', [sx * 0.06, 1.10, -0.10], [sx * 0.09, 0.66, -0.34], 0.022);   // seat stays / rear frame
    _tube(pb, 'frame', [sx * 0.09, 1.12, -0.50], [sx * 0.07, 1.30, -1.00], 0.020);   // subframe
    _tube(pb, 'frame', [sx * 0.10, 0.62, -0.32], [sx * 0.11, 0.52, MOTO_RZ], 0.026); // swingarm
    _tube(pb, 'frame', [sx * 0.06, 1.12, 0.30], [sx * 0.09, 0.62, -0.34], 0.020);    // main side tube
  }
  pb.rbox('frame', 0.16, 0.12, 0.14, 0.03, 0, 1.15, 0.74);                            // headstock
  // --- engine ----------------------------------------------------------------------------------
  pb.rbox('engine', 0.30, 0.34, 0.50, 0.05, 0, 0.72, 0.04);                           // crankcase
  pb.cyl('engine', 0.085, 0.09, 0.30, 12, 0, 0.99, 0.24, 0.55);                       // front cylinder
  pb.cyl('engine', 0.085, 0.09, 0.30, 12, 0, 0.99, -0.16, -0.55);                     // rear cylinder
  for (let i = 0; i < 3; i++) {
    pb.cyl('engine', 0.10, 0.10, 0.012, 10, 0, 0.92 + i * 0.06, 0.20 - i * 0.02, 0.55);
    pb.cyl('engine', 0.10, 0.10, 0.012, 10, 0, 0.92 + i * 0.06, -0.12 + i * 0.02, -0.55);
  }
  for (const sx of [-1, 1]) {
    pb.cyl('chrome', 0.10, 0.10, 0.03, 16, sx * 0.17, 0.70, 0.04, 0, 0, Math.PI / 2);   // engine covers
    pb.cyl('trim', 0.06, 0.06, 0.035, 12, sx * 0.175, 0.70, 0.04, 0, 0, Math.PI / 2);
    pb.cyl('chrome', 0.017, 0.017, 0.10, 8, sx * 0.20, 0.60, -0.26, 0, 0, Math.PI / 2); // foot pegs
  }
  // --- exhaust (right side: flanged headers, collector, heat shield, riveted muffler & rolled bore)
  pb.cyl('chrome', 0.042, 0.042, 0.018, 12, 0.05, 1.04, 0.34, 0.55);
  pb.cyl('chrome', 0.042, 0.042, 0.018, 12, 0.05, 1.04, -0.30, -0.55);
  _tube(pb, 'chrome', [0.05, 1.04, 0.34], [0.145, 0.56, 0.32], 0.026);
  _tube(pb, 'chrome', [0.145, 0.56, 0.32], [0.165, 0.46, 0.05], 0.028);
  _tube(pb, 'chrome', [0.05, 1.04, -0.30], [0.155, 0.52, -0.04], 0.026);
  _tube(pb, 'chrome', [0.165, 0.46, 0.05], [0.175, 0.46, -0.14], 0.034);
  pb.rbox('trim', 0.018, 0.055, 0.32, 0.008, 0.215, 0.48, -0.02, -0.08);                // heat shield
  _tube(pb, 'chrome', [0.175, 0.46, -0.14], [0.195, 0.565, -0.80], 0.064, 0.072, 16);   // muffler canister
  _tube(pb, 'trim', [0.185, 0.515, -0.47], [0.190, 0.54, -0.54], 0.075, 0.075, 16);      // mounting strap
  _tube(pb, 'trim', [0.185, 0.565, -0.51], [0.16, 0.80, -0.62], 0.010);                 // hanger bracket
  pb.add('chrome', new THREE.TorusGeometry(0.062, 0.010, 8, 16), xf(0.196, 0.568, -0.815, -0.14, 0, 0));
  pb.cyl('soot', 0.052, 0.052, 0.05, 14, 0.196, 0.568, -0.805, Math.PI / 2 - 0.14);
  // --- drive chain & sprockets -----------------------------------------------------------------
  pb.cyl('trim', 0.13, 0.13, 0.025, 20, 0.115, 0.52, MOTO_RZ, 0, 0, Math.PI / 2);
  pb.cyl('trim', 0.05, 0.05, 0.025, 12, 0.115, 0.62, -0.24, 0, 0, Math.PI / 2);
  _tube(pb, 'trim', [0.115, 0.67, -0.24], [0.115, 0.645, MOTO_RZ], 0.008);
  _tube(pb, 'trim', [0.115, 0.57, -0.24], [0.115, 0.395, MOTO_RZ], 0.008);
  // --- rear suspension ---------------------------------------------------------------------------
  _tube(pb, 'accent', [0, 0.98, -0.52], [0, 0.64, -0.36], 0.035, 0.035, 10);
  _tube(pb, 'chrome', [0, 0.98, -0.52], [0, 0.80, -0.44], 0.016);
  // --- front fork (rake) ----------------------------------------------------------------------------
  const axleY = R;
  for (const sx of [-1, 1]) {
    const top = [sx * 0.095, forkTop[1], forkTop[0]];
    const mid = [sx * 0.095, _lerp(axleY, forkTop[1], 0.52), _lerp(MOTO_FZ, forkTop[0], 0.52)];
    const bot = [sx * 0.095, axleY, MOTO_FZ];
    _tube(pb, 'chrome', mid, top, 0.024);                  // stanchion
    _tube(pb, 'frame', bot, mid, 0.032, 0.028);            // lower leg
    pb.cyl('chrome', 0.03, 0.03, 0.04, 10, sx * 0.095, axleY, MOTO_FZ, 0, 0, Math.PI / 2);   // axle end
    // bars + grips + levers
    pb.cyl('leather', 0.023, 0.023, 0.13, 10, sx * 0.29, 1.43, 0.60, 0, 0, Math.PI / 2);
    _tube(pb, 'chrome', [sx * 0.34, 1.42, 0.55], [sx * 0.22, 1.40, 0.45], 0.007);
    // mirrors
    _tube(pb, 'chrome', [sx * 0.25, 1.44, 0.62], [sx * 0.31, 1.64, 0.56], 0.007);
    pb.sphere('trim', 0.05, sx * 0.31, 1.66, 0.55, 1.0, 0.7, 0.35, 12, 8);
    pb.add('mirror', new THREE.CircleGeometry(0.042, 12), xf(sx * 0.31, 1.66, 0.532, 0, Math.PI, 0, 0.9, 0.62, 1));
  }
  _tube(pb, 'chrome', [-0.30, 1.43, 0.60], [0.30, 1.43, 0.60], 0.014);          // handlebar
  pb.rbox('frame', 0.24, 0.05, 0.10, 0.02, 0, 1.31, 0.67);                     // top triple clamp
  pb.rbox('frame', 0.22, 0.04, 0.09, 0.015, 0, 1.12, 0.77);                    // lower clamp
  // instrument pod + dash
  pb.rbox('trim', 0.16, 0.07, 0.10, 0.03, 0, 1.46, 0.70);
  pb.add('glow', new THREE.PlaneGeometry(0.11, 0.045), xf(0, 1.47, 0.648, -0.15, Math.PI, 0));
  // --- headlight nacelle (chrome ring, parabolic reflector, DRL halo, projector & clear cover) ---
  pb.sphere('paint', 0.5, 0, 1.27, 0.86, 0.36, 0.30, 0.30, 16, 10);
  pb.add('chrome', new THREE.TorusGeometry(0.115, 0.015, 10, 22), xf(0, 1.265, 0.992, 0, 0, 0, 1.12, 0.94, 1));
  pb.sphere('reflector', 0.105, 0, 1.265, 0.962, 1.10, 0.92, 0.38, 16, 10);
  pb.add('drl', new THREE.TorusGeometry(0.092, 0.008, 8, 22), xf(0, 1.265, 0.995, 0, 0, 0, 1.10, 0.92, 1));
  pb.sphere('trim', 0.032, 0, 1.265, 0.996, 1, 1, 0.6, 12, 8);
  pb.add('lens', new THREE.SphereGeometry(0.112, 16, 10), xf(0, 1.265, 1.004, 0, 0, 0, 1.08, 0.90, 0.30));
  for (const sx of [-1, 1]) {
    _tube(pb, 'trim', [sx * 0.11, 1.26, 0.80], [sx * 0.175, 1.22, 0.84], 0.009);
    pb.rbox('trim', 0.044, 0.032, 0.042, 0.012, sx * 0.19, 1.22, 0.845);
    pb.sphere('amber', 0.022, sx * 0.19, 1.22, 0.862, 1.05, 0.72, 0.65, 10, 8);
  }
  // --- tank / seat / tail ----------------------------------------------------------------------------
  pb.add('paint', _stationLoft([
    [0.64, 1.25, 0.06, 0.07], [0.54, 1.29, 0.13, 0.11], [0.36, 1.33, 0.19, 0.15],
    [0.10, 1.34, 0.20, 0.16], [-0.10, 1.31, 0.16, 0.13], [-0.20, 1.27, 0.09, 0.08]
  ]));
  pb.add('accent', _stationLoft([
    [0.50, 1.405, 0.016, 0.012], [0.30, 1.485, 0.020, 0.012], [0.05, 1.495, 0.020, 0.012], [-0.10, 1.445, 0.016, 0.01]
  ], 2.0));
  pb.add('leather', _stationLoft([
    [-0.04, 1.22, 0.09, 0.045], [-0.18, 1.255, 0.145, 0.06], [-0.55, 1.255, 0.145, 0.06],
    [-0.80, 1.285, 0.115, 0.05], [-0.95, 1.325, 0.08, 0.04]
  ], 2.6));
  pb.add('paint', _stationLoft([
    [-0.60, 1.20, 0.12, 0.07], [-0.88, 1.255, 0.14, 0.095], [-1.08, 1.34, 0.11, 0.08],
    [-1.20, 1.40, 0.075, 0.05], [-1.26, 1.425, 0.04, 0.03]
  ], 2.6));
  pb.rbox('trim', 0.19, 0.052, 0.040, 0.014, 0, 1.43, -1.278);
  pb.rbox('tl', 0.155, 0.024, 0.018, 0.008, 0, 1.43, -1.298);
  pb.rbox('tlCover', 0.178, 0.042, 0.014, 0.010, 0, 1.43, -1.306);
  pb.box('drl', 0.038, 0.010, 0.012, 0, 1.385, -1.278);
  pb.rbox('chrome', 0.15, 0.10, 0.012, 0.005, 0, 1.30, -1.255, -0.45);          // plate
  for (const sx of [-1, 1]) {
    _tube(pb, 'trim', [sx * 0.09, 1.36, -1.19], [sx * 0.15, 1.36, -1.21], 0.008);
    pb.rbox('trim', 0.040, 0.028, 0.038, 0.010, sx * 0.165, 1.36, -1.21);
    pb.sphere('amber', 0.021, sx * 0.165, 1.36, -1.226, 1.05, 0.72, 0.65, 10, 8);
  }
  // --- fenders (shells over each wheel) ------------------------------------------------------------------
  const fend = (z, rad, wid, a0, aLen) => {
    const g = new THREE.CylinderGeometry(rad, rad, wid, 18, 1, true, a0, aLen);
    g.rotateZ(Math.PI / 2);
    pb.add('paint', g, xf(0, R, z));
  };
  fend(MOTO_FZ, R + 0.045, 0.15, 0.30, 2.25);
  fend(MOTO_RZ, R + 0.05, 0.17, 2.75, 0.55);
}

export function buildMotorcycleMesh({
  name = 'MOTORBIKE',
  bodyHex = 0xdc2626,
  accentHex = 0xf8fafc,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = DEFAULT_SCALE
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const bodyMat = makePaintMat(bodyHex, { repeatX: 4, repeatY: 4, metalness: 0.66, bump: 0.008 });
  const accentMat = makePaintMat(accentHex, { repeatX: 4, repeatY: 4, metalness: 0.55, bump: 0.006 });
  const chromeMat = makeMat(0xf8fafc, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.32, envMapIntensity: 1.7, flatShading: false });
  chromeMat.roughnessMap = carBaseRough.tex;
  chromeMat.bumpMap = carScratchBumpTex;
  chromeMat.bumpScale = 0.006;
  chromeMat.needsUpdate = true;
  const frameMat = makeMat(0x1a2230, { roughness: 0.55, metalness: 0.55, flatShading: false });
  const engineMat = makeMat(0x2b3442, { roughness: 0.5, metalness: 0.7, flatShading: false });
  const darkTrimMat = makeMat(0x0f1520, { roughness: 0.72, metalness: 0.2, flatShading: false });
  const tireMat = makeMat(0x0f141c, { roughness: 0.88, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.88, roughness: 0.35, flatShading: false });
  const leatherMat = makeMat(0x1e293b, { roughness: 0.68, metalness: 0.08, flatShading: false });
  const mirrorGlassMat = makeMat(0xe2e8f0, { metalness: 0.96, roughness: 0.08, envMapIntensity: 1.8, flatShading: false });
  mirrorGlassMat.userData.vehicleMirrorGlass = true;
  const tlMat = makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.9 });
  const amberMat = makeMat(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.7 });
  const glowMat = makeMat(0x38bdf8, { emissive: 0x0ea5e9, emissiveIntensity: 0.85 });
  const glassMat = makeGlassMat(false);
  const headlightMat = makeMat(0xe0f2fe, { emissive: 0xbae6fd, emissiveIntensity: 1.4 });

  const motoDm = getDetailMats();
  const parts = bakedParts('moto_parts', buildMotoParts);
  const motoMeshes = attachBaked(chassis, parts, {
    paint: bodyMat, accent: accentMat, chrome: chromeMat, frame: frameMat, engine: engineMat, trim: darkTrimMat,
    leather: leatherMat, tl: motoDm.tlLed, amber: motoDm.amber, glow: glowMat, lens: motoDm.hlCover, mirror: mirrorGlassMat,
    reflector: motoDm.reflector, drl: motoDm.drl, soot: motoDm.soot, tlCover: motoDm.tlCover
  }, { paint: { cast: true }, lens: { cast: false }, tlCover: { cast: false } });
  if (motoMeshes.lens) motoMeshes.lens.renderOrder = 2;
  if (motoMeshes.tlCover) motoMeshes.tlCover.renderOrder = 2;

  // wheels (spin groups are returned exactly like the old tire meshes were)
  const wheelSpinners = [];
  [[MOTO_FZ, 0.16, true], [MOTO_RZ, 0.20, false]].forEach(([wz, width, isFront]) => {
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: MOTO_R, width, side: 1, isFront, isHeavy: false, style: 'bike',
      tireMat, rimMat: chromeMat, rotorMat, caliperMat: null, darkMat: darkTrimMat,
      studioName: isFront ? 'Front wheel' : 'Rear wheel'
    });
    steerPivot.position.set(0, MOTO_R, wz);
    chassis.add(steerPivot);
    wheelSpinners.push(spinGroup);
  });

  // switchable headlight beam (hidden until the game turns it on, as before)
  const headlight = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.1, 12), headlightMat);
  headlight.rotation.x = Math.PI / 2;
  headlight.position.set(0, 1.265, 1.03);
  headlight.visible = false;
  chassis.add(headlight);

  return finalizeVehicle({
    root,
    chassis,
    doorLeftPivot: null,
    doorRightPivot: null,
    wheelPivots: [],
    wheelSpinners,
    flameL: null,
    flameR: null,
    windowMaterial: glassMat,
    steeringPivot: null,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: false,
    isSemiTruck: false,
    isTrailer: false,
    isMotorcycle: true,
    headlightL: headlight,
    headlightR: null,
    carScale,
    wheelRadius: 0.52,
    cameraSeat: new THREE.Vector3(0, 1.18, -0.05),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.15,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  });
}

/* ------------------------------------------------------------------ *
 *  JETSKI / PERSONAL WATERCRAFT                                       *
 * ------------------------------------------------------------------ */
const _jClamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const _jLerp = (a, b, t) => a + (b - a) * t;
const _jSmooth = (a, b, t) => {
  const x = _jClamp01((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};

function _jCurve(pts) {
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const h = [];
  const d = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1] - xs[i]);
    d.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] > 0) {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i];
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h[i] * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h[i] * m[i + 1]
    );
  };
}

const _JETSKI_HW = _jCurve([
  [-1.52, 0.56], [-1.10, 0.60], [-0.40, 0.62], [0.25, 0.61],
  [0.75, 0.55], [1.18, 0.40], [1.50, 0.20], [1.66, 0.06], [1.70, 0.015]
]);
const _JETSKI_KEEL = _jCurve([
  [-1.52, 0.02], [-0.90, 0.00], [0.10, 0.00], [0.65, 0.04],
  [1.10, 0.14], [1.46, 0.30], [1.66, 0.44], [1.70, 0.48]
]);
const _JETSKI_CHINE = _jCurve([
  [-1.52, 0.14], [-0.90, 0.15], [0.10, 0.17], [0.65, 0.23],
  [1.10, 0.33], [1.46, 0.43], [1.66, 0.50], [1.70, 0.51]
]);
const _JETSKI_RAIL = _jCurve([
  [-1.52, 0.33], [-0.90, 0.35], [0.10, 0.38], [0.65, 0.42],
  [1.10, 0.46], [1.46, 0.51], [1.66, 0.54], [1.70, 0.545]
]);
const _JETSKI_DECK_TOP = _jCurve([
  [0.24, 0.68], [0.34, 0.80], [0.46, 0.87], [0.60, 0.86],
  [0.78, 0.81], [1.04, 0.76], [1.32, 0.70], [1.54, 0.63], [1.68, 0.575]
]);

function _jetskiSuperRing(cy, hw, hh, z, n = 14, p = 2.6) {
  const ring = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    ring.push([
      Math.sign(ca) * Math.pow(Math.abs(ca), 2 / p) * hw,
      cy + Math.sign(sa) * Math.pow(Math.abs(sa), 2 / p) * hh,
      z
    ]);
  }
  return ring;
}

function _buildJetskiShellGeo() {
  // Material slots: 0 = hull fiberglass, 1 = dark trim/rub rail, 2 = paint, 3 = accent
  const hullZs = [-1.52, -1.30, -1.05, -0.75, -0.40, 0.00, 0.35, 0.68, 0.96, 1.20, 1.40, 1.56, 1.66, 1.70];
  const hullRings = hullZs.map((z) => {
    const hw = _JETSKI_HW(z);
    const yk = _JETSKI_KEEL(z);
    const yc = _JETSKI_CHINE(z);
    const yr = _JETSKI_RAIL(z);
    const lip = Math.min(0.036, Math.max(0.012, hw * 0.07));
    const strake = 0.012 * _jClamp01((hw - 0.12) / 0.25);
    const half = [
      [0, yk],
      [hw * 0.30, _jLerp(yk, yc, 0.32)],
      [hw * 0.56, _jLerp(yk, yc, 0.62) - strake],
      [hw * 0.80, _jLerp(yk, yc, 0.86)],
      [hw * 0.95, yc],
      [hw * 0.99, _jLerp(yc, yr, 0.55)],
      [hw, yr - 0.024],
      [hw + lip, yr],
      [hw, yr + 0.026],
      [hw * 0.82, yr + 0.038]
    ];
    const top = [0, yr + 0.042];
    const left = half.slice(1).reverse().map((pt) => [-pt[0], pt[1]]);
    return [...half, top, ...left].map((pt) => [pt[0], pt[1], z]);
  });
  const hullGeo = loftGeo(hullRings, {
    closed: true,
    capStart: 0,
    capEnd: 1,
    quadMat: (_k, j) => {
      if (j === 6 || j === 7 || j === 12 || j === 13) return 1;
      if (j >= 8 && j <= 11) return 2;
      return 0;
    }
  });

  const deckZs = [0.24, 0.34, 0.46, 0.60, 0.78, 0.98, 1.20, 1.40, 1.56, 1.68];
  const deckRings = deckZs.map((z) => {
    const hw = _JETSKI_HW(z) * 0.96;
    const yb = _JETSKI_RAIL(z) + 0.020;
    const yt = _JETSKI_DECK_TOP(z);
    const h = Math.max(0.018, yt - yb);
    const half = [
      [0, yb],
      [hw * 0.96, yb],
      [hw * 0.98, yb + h * 0.34],
      [hw * 0.84, yb + h * 0.70],
      [hw * 0.56, yb + h * 0.90],
      [hw * 0.22, yb + h * 0.985]
    ];
    const top = [0, yt];
    const left = half.slice(1).reverse().map((pt) => [-pt[0], pt[1]]);
    return [...half, top, ...left].map((pt) => [pt[0], pt[1], z]);
  });
  const deckGeo = loftGeo(deckRings, {
    closed: true,
    capStart: 1,
    capEnd: 2,
    quadMat: (k, j) => (deckZs[k] >= 0.58 && (j === 5 || j === 6) ? 3 : 2)
  });

  const tunZs = [-1.06, -0.82, -0.45, -0.05, 0.20, 0.36];
  const tunRings = tunZs.map((z) => {
    const t = _jClamp01((z + 1.06) / 1.42);
    const hw = _jLerp(0.24, 0.29, _jSmooth(0, 0.85, t));
    const yb = _JETSKI_RAIL(z) + 0.022;
    const yt = _jLerp(0.56, 0.66, t);
    const half = [
      [0, yb],
      [hw, yb],
      [hw * 0.94, _jLerp(yb, yt, 0.55)],
      [hw * 0.78, yt - 0.02]
    ];
    const top = [0, yt];
    const left = half.slice(1).reverse().map((pt) => [-pt[0], pt[1]]);
    return [...half, top, ...left].map((pt) => [pt[0], pt[1], z]);
  });
  const tunGeo = loftGeo(tunRings, {
    closed: true,
    capStart: 2,
    capEnd: 2,
    quadMat: (_k, j) => (j === 1 || j === 6 ? 3 : 2)
  });

  const coamZs = [-1.24, -1.02, -0.70, -0.35, 0.00, 0.28, 0.44];
  const buildCoaming = (side) => loftGeo(
    coamZs.map((z) => {
      const t = _jClamp01((z + 1.24) / 1.68);
      const outerX = _JETSKI_HW(z) * 0.98;
      const thick = _jLerp(0.075, 0.105, _jSmooth(0, 1, t));
      const innerX = outerX - thick;
      const yb = _JETSKI_RAIL(z) + 0.018;
      const yt = yb + _jLerp(0.035, 0.25, Math.pow(t, 1.15));
      let pts = [
        [outerX, yb],
        [outerX - 0.012, yt - 0.02],
        [_jLerp(innerX, outerX, 0.5), yt],
        [innerX + 0.012, yt - 0.02],
        [innerX, yb]
      ];
      if (side < 0) pts = pts.reverse().map((pt) => [-pt[0], pt[1]]);
      return pts.map((pt) => [pt[0], pt[1], z]);
    }),
    { closed: true, capStart: 2, capEnd: 2, quadMat: () => 2 }
  );

  return mergeGeos([
    { geo: hullGeo },
    { geo: deckGeo },
    { geo: tunGeo },
    { geo: buildCoaming(1) },
    { geo: buildCoaming(-1) }
  ]);
}

function _buildJetskiParts(pb) {
  // Sculpted straddle seat tucked down into the engine tunnel
  const seatGeo = loftGeo([
    _jetskiSuperRing(0.66, 0.14, 0.070, 0.28),
    _jetskiSuperRing(0.66, 0.18, 0.076, 0.06),
    _jetskiSuperRing(0.65, 0.20, 0.075, -0.18),
    _jetskiSuperRing(0.67, 0.20, 0.082, -0.45),
    _jetskiSuperRing(0.69, 0.20, 0.090, -0.64),
    _jetskiSuperRing(0.72, 0.18, 0.095, -0.84),
    _jetskiSuperRing(0.66, 0.13, 0.060, -1.04)
  ], { closed: true, capStart: 0, capEnd: 0 });
  pb.add('leather', seatGeo);
  pb.rbox('accent', 0.39, 0.032, 0.065, 0.012, 0, 0.725, -0.46);
  pb.rboxPair('accent', 0.025, 0.045, 0.88, 0.010, 0.188, 0.655, -0.34);

  // Rear passenger grab handle
  _tube(pb, 'trim', [-0.15, 0.60, -1.00], [-0.16, 0.66, -1.14], 0.017, 0.017, 8);
  _tube(pb, 'trim', [0.15, 0.60, -1.00], [0.16, 0.66, -1.14], 0.017, 0.017, 8);
  _tube(pb, 'trim', [-0.16, 0.66, -1.14], [0.16, 0.66, -1.14], 0.018, 0.018, 8);

  // Hydro-turf non-slip traction mats (swim platform + footwells)
  pb.rbox('trim', 0.90, 0.018, 0.42, 0.006, 0, 0.382, -1.30, -0.032);
  pb.rboxPair('trim', 0.21, 0.018, 1.24, 0.006, 0.39, 0.410, -0.36, -0.026);

  // Rear boarding re-entry step bar (raised to clear top of jet nozzle)
  _tube(pb, 'trim', [-0.22, 0.34, -1.50], [-0.22, 0.28, -1.62], 0.014, 0.014, 8);
  _tube(pb, 'trim', [0.22, 0.34, -1.50], [0.22, 0.28, -1.62], 0.014, 0.014, 8);
  _tube(pb, 'trim', [-0.22, 0.28, -1.62], [0.22, 0.28, -1.62], 0.014, 0.014, 8);

  // Dual stern stabilizing sponsons
  pb.rboxPair('trim', 0.045, 0.11, 0.72, 0.018, 0.602, 0.23, -1.00);
  pb.rboxPair('accent', 0.022, 0.04, 0.54, 0.008, 0.628, 0.20, -1.02);

  // Under-hull ride plate & intake grate
  pb.box('trim', 0.28, 0.022, 0.56, 0, 0.018, -1.24);
  pb.box('trim', 0.20, 0.020, 0.50, 0, 0.012, -0.58);
  pb.boxPair('chrome', 0.014, 0.018, 0.46, 0.05, 0.007, -0.58);
  pb.box('chrome', 0.014, 0.018, 0.46, 0, 0.007, -0.58);

  // Bow tow eye, storage hatch latch & side cooling intake vents
  pb.add('chrome', new THREE.TorusGeometry(0.032, 0.009, 8, 14), xf(0, 0.515, 1.66, 0.4, 0, 0));
  pb.rbox('trim', 0.18, 0.024, 0.06, 0.008, 0, 0.76, 1.08, -0.22);
  pb.rboxPair('trim', 0.030, 0.075, 0.34, 0.010, 0.425, 0.65, 0.86, 0.06, 0.28);

  // Instrument shroud, tinted deflector visor, LCD gauge & mirrored side mirrors
  pb.rbox('trim', 0.38, 0.09, 0.26, 0.03, 0, 0.86, 0.56, -0.18);
  pb.rbox('lens', 0.36, 0.018, 0.24, 0.008, 0, 0.915, 0.61, 0.68);
  pb.add('glow', new THREE.PlaneGeometry(0.18, 0.075), xf(0, 0.80, 0.222, -0.35, Math.PI, 0));
  pb.rboxPair('trim', 0.14, 0.075, 0.10, 0.025, 0.34, 0.81, 0.57, 0, -0.18);
  pb.addPair('mirror', new THREE.PlaneGeometry(0.105, 0.052), xf(0.34, 0.81, 0.518, 0, Math.PI - 0.18, 0));

  // Stern jet-pump housing, flanged cooling exhaust tips & recessed LED marker lights
  pb.cyl('trim', 0.098, 0.108, 0.14, 16, 0, 0.16, -1.46, Math.PI / 2);
  for (const sx of [-0.34, 0.34]) {
    pb.cyl('chrome', 0.036, 0.038, 0.024, 14, sx, 0.24, -1.495, Math.PI / 2);
    pb.add('chrome', new THREE.TorusGeometry(0.026, 0.005, 8, 14), xf(sx, 0.24, -1.552, 0, 0, 0));
    pb.cyl('soot', 0.021, 0.021, 0.06, 12, sx, 0.24, -1.528, Math.PI / 2);
  }
  pb.rboxPair('trim', 0.18, 0.048, 0.034, 0.012, 0.40, 0.35, -1.518);
  pb.rboxPair('tl', 0.145, 0.022, 0.018, 0.006, 0.40, 0.35, -1.534);
  pb.rboxPair('tlCover', 0.165, 0.036, 0.012, 0.008, 0.40, 0.35, -1.542);
  pb.rboxPair('trim', 0.028, 0.042, 0.135, 0.008, 0.568, 0.40, -1.04);
  pb.rboxPair('amber', 0.020, 0.024, 0.108, 0.006, 0.576, 0.40, -1.04);
}

export function buildJetskiMesh({
  name = 'JETSKI',
  bodyHex = 0x0ea5e9,
  accentHex = 0xfacc15,
  hullHex = 0xf1f5f9,
  x = 0,
  y = 0,
  z = 0,
  yaw = 0,
  scale = JETSKI_DEFAULT_SCALE
} = {}) {
  const root = new THREE.Group();
  root.name = name;
  root.position.set(x, y, z);
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  const carScale = Number.isFinite(scale) ? scale : JETSKI_DEFAULT_SCALE;
  chassis.scale.setScalar(carScale);
  root.add(chassis);

  const bodyMat = makePaintMat(bodyHex);
  const accentMat = makePaintMat(accentHex);
  const hullMat = new THREE.MeshPhysicalMaterial({
    color: hullHex,
    roughness: 0.24,
    metalness: 0.08,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14
  });
  const darkTrimMat = sharedMat('jetski_dark_trim', () => {
    const m = makeMat(0x1e293b, {
      roughness: 0.72,
      metalness: 0.12,
      flatShading: false
    });
    m.bumpMap = carScratchBumpTex;
    m.bumpScale = 0.004;
    m.needsUpdate = true;
    return m;
  });
  const chromeMat = sharedMat('jetski_chrome', () => makeMat(0xe5e7eb, {
    roughness: 0.16,
    metalness: 0.94,
    envMapIntensity: 1.5
  }));
  const leatherMat = sharedMat('jetski_seat_vinyl', () => makeMat(0x1b1f26, {
    roughness: 0.62,
    metalness: 0.04
  }));
  const glassMat = makeGlassMat(false);
  const mirrorGlassMat = sharedMat('jetski_mirror_glass', () => {
    const m = makeMat(0xe2e8f0, { metalness: 0.96, roughness: 0.08, envMapIntensity: 1.8, flatShading: false });
    m.userData.vehicleMirrorGlass = true;
    return m;
  });
  const gaugeMat = sharedMat('jetski_gauge_lcd', () => makeMat(0x0f172a, {
    emissive: 0x38bdf8,
    emissiveIntensity: 0.85,
    roughness: 0.2,
    metalness: 0.1
  }));
  const tlMat = sharedMat('jetski_taillight', () => makeMat(0x991b1b, {
    emissive: 0xef4444,
    emissiveIntensity: 0.75,
    roughness: 0.2,
    metalness: 0.1
  }));
  const amberMat = sharedMat('jetski_amber_marker', () => makeMat(0x92400e, {
    emissive: 0xf59e0b,
    emissiveIntensity: 0.6,
    roughness: 0.25,
    metalness: 0.1
  }));

  const shell = new THREE.Mesh(
    cachedGeo('jetski_shell', _buildJetskiShellGeo),
    [hullMat, darkTrimMat, bodyMat, accentMat]
  );
  shell.castShadow = true;
  shell.receiveShadow = true;
  shell.userData.studioName = 'Hull';
  chassis.add(shell);

  const jDm = getDetailMats();
  const made = attachBaked(
    chassis,
    bakedParts('jetski_parts', _buildJetskiParts),
    {
      trim: darkTrimMat,
      accent: accentMat,
      chrome: chromeMat,
      leather: leatherMat,
      lens: glassMat,
      mirror: mirrorGlassMat,
      glow: gaugeMat,
      tl: jDm.tlLed,
      amber: jDm.amber,
      soot: jDm.soot,
      tlCover: jDm.tlCover
    },
    {
      trim: { cast: true, receive: true },
      accent: { cast: true, receive: true },
      chrome: { cast: true, receive: true },
      leather: { cast: true, receive: true },
      tlCover: { cast: false, receive: false }
    }
  );
  if (made.mirror) made.mirror.userData.vehicleMirrorGlass = true;
  if (made.tlCover) made.tlCover.renderOrder = 2;

  // Permanent bow headlight bezels & clear covers; headlightL/R hold switchable LED glow strips
  const hlMat = jDm.drl;
  let headlightL, headlightR;
  for (const side of [-1, 1]) {
    const bezel = new THREE.Mesh(roundedBoxGeo(0.16, 0.048, 0.095, 0.014, 1, 2), darkTrimMat);
    bezel.position.set(side * 0.24, 0.65, 1.24);
    bezel.rotation.set(0.24, side * 0.42, 0);
    const cover = new THREE.Mesh(roundedBoxGeo(0.145, 0.036, 0.016, 0.010, 1, 2), jDm.hlCover);
    cover.position.set(side * 0.24 + side * 0.018, 0.65 - 0.010, 1.280);
    cover.rotation.set(0.24, side * 0.42, 0);
    cover.renderOrder = 2;
    chassis.add(bezel, cover);

    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.016, 0.022), hlMat);
    hl.position.set(side * 0.24 + side * 0.014, 0.65 - 0.006, 1.268);
    hl.rotation.set(0.24, side * 0.42, 0);
    hl.userData.studioName = side < 0 ? 'Left Headlight' : 'Right Headlight';
    chassis.add(hl);
    if (side < 0) headlightL = hl;
    else headlightR = hl;
  }

  // Upright steeringPivot so steeringPivot.rotation.y turns handlebars cleanly
  const steeringPivot = new THREE.Group();
  steeringPivot.name = 'Jetski Handlebars';
  steeringPivot.position.set(0, 0.87, 0.44);
  chassis.add(steeringPivot);

  const barTilt = new THREE.Group();
  barTilt.rotation.x = -0.22;
  steeringPivot.add(barTilt);

  const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.046, 0.14, 12), darkTrimMat);
  riser.position.set(0, 0.04, 0);
  barTilt.add(riser);

  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.075), darkTrimMat);
  pad.position.set(0, 0.125, -0.01);
  barTilt.add(pad);

  const padCap = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.018, 0.055), accentMat);
  padCap.position.set(0, 0.158, -0.01);
  barTilt.add(padCap);

  for (const sx of [-1, 1]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.30, 10), chromeMat);
    bar.position.set(sx * 0.18, 0.12, -0.065);
    bar.rotation.set(0, sx * -0.34, Math.PI / 2 - sx * 0.08);
    barTilt.add(bar);

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.125, 10), leatherMat);
    grip.position.set(sx * 0.31, 0.11, -0.115);
    grip.rotation.set(0, sx * -0.34, Math.PI / 2 - sx * 0.08);
    barTilt.add(grip);

    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.014, 0.018), chromeMat);
    lever.position.set(sx * 0.25, 0.11, -0.055);
    lever.rotation.y = sx * -0.38;
    barTilt.add(lever);
  }
  const killBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.022, 10), tlMat);
  killBtn.position.set(-0.21, 0.15, -0.085);
  barTilt.add(killBtn);

  // Steerable rear jet-pump nozzle (rotate jetNozzlePivot.rotation.y with steering)
  const jetNozzlePivot = new THREE.Group();
  jetNozzlePivot.name = 'Jet Pump Nozzle';
  jetNozzlePivot.position.set(0, 0.16, -1.50);
  chassis.add(jetNozzlePivot);

  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.082, 0.20, 14), darkTrimMat);
  nozzle.rotation.x = -Math.PI / 2;
  nozzle.position.z = -0.10;
  jetNozzlePivot.add(nozzle);

  const nozzleCollar = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.011, 8, 16), chromeMat);
  nozzleCollar.position.z = -0.02;
  jetNozzlePivot.add(nozzleCollar);

  const nozzleBore = new THREE.Mesh(
    new THREE.CircleGeometry(0.052, 14),
    sharedMat('jetski_nozzle_bore', () => makeMat(0x090b0f, { roughness: 0.95, metalness: 0.05 }))
  );
  nozzleBore.rotation.y = Math.PI;
  nozzleBore.position.z = -0.202;
  jetNozzlePivot.add(nozzleBore);

  for (const sx of [-1, 1]) {
    const vane = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.075, 0.11), darkTrimMat);
    vane.position.set(sx * 0.076, 0, -0.11);
    jetNozzlePivot.add(vane);
  }

  return finalizeVehicle({
    root,
    chassis,
    doorLeftPivot: null,
    doorRightPivot: null,
    wheelPivots: [],
    wheelSpinners: [],
    flameL: null,
    flameR: null,
    windowMaterial: glassMat,
    steeringPivot,
    jetNozzlePivot,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: false,
    isSemiTruck: false,
    isTrailer: false,
    isMotorcycle: false,
    isJetski: true,
    headlightL,
    headlightR,
    carScale,
    wheelRadius: 0,
    waterlineOffset: 0.18,
    cameraSeat: new THREE.Vector3(0, 1.12, -0.28),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.14,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  });
}


/**
 * Aligns a trailer's `kingpinAnchor` directly onto a semi-truck's `fifthWheelAnchor`.
 */
export function coupleTrailerToTruck(truck, trailer, articulationYaw = 0) {
  if (!truck?.root || !trailer?.root || !truck.fifthWheelAnchor || !trailer.kingpinAnchor) return;
  truck.root.updateMatrixWorld(true);
  const worldHitch = truck.fifthWheelAnchor.clone().applyMatrix4(truck.root.matrixWorld);
  const trailerYaw = truck.root.rotation.y + articulationYaw;
  trailer.root.rotation.y = trailerYaw;

  const kpOffset = trailer.kingpinAnchor.clone()
    .multiplyScalar(trailer.carScale || 1)
    .applyAxisAngle(_upAxis, trailerYaw);

  trailer.root.position.subVectors(worldHitch, kpOffset);
  trailer.root.updateMatrixWorld(true);
}

/**
 * Cheap silhouette used as a distance LOD stand-in for a full vehicle.
 * A couple of boxes read as the correct shape through fog at range, for a
 * fraction of the draw cost of the detailed mesh.
 */
export function buildVehicleLodProxy({
  bodyHex = 0xdc2626,
  accentHex = 0x0f172a,
  isBus = false,
  isSemiTruck = false,
  isTrailer = false,
  isSupercar = false,
  isMotorcycle = false,
  carScale = DEFAULT_SCALE
} = {}) {
  const g = new THREE.Group();
  g.userData.studioName = 'Vehicle LOD proxy';

  const bodyMat = sharedMat('lod_body_' + bodyHex, () => makeMat(bodyHex, { roughness: 0.72, metalness: 0.2, flatShading: true }));
  const cabMat = sharedMat('lod_cab_' + accentHex, () => makeMat(accentHex, { roughness: 0.5, metalness: 0.3, flatShading: true }));

  let bodyW, bodyH, bodyL, bodyY, cabW, cabH, cabL, cabY, cabZ;
  if (isBus) {
    bodyW = 2.4; bodyH = 2.5; bodyL = 8.6; bodyY = 1.5;
    cabW = 2.2; cabH = 0.35; cabL = 8.2; cabY = 2.85; cabZ = 0;
  } else if (isTrailer) {
    bodyW = 2.5; bodyH = 2.8; bodyL = 12.4; bodyY = 2.0;
    cabW = 2.4; cabH = 0.4; cabL = 12.0; cabY = 3.5; cabZ = 0;
  } else if (isSemiTruck) {
    bodyW = 2.4; bodyH = 2.6; bodyL = 7.6; bodyY = 1.6;
    cabW = 2.2; cabH = 1.2; cabL = 2.4; cabY = 2.4; cabZ = 1.4;
  } else if (isSupercar) {
    bodyW = 2.1; bodyH = 0.62; bodyL = 4.5; bodyY = 0.57;
    cabW = 1.3; cabH = 0.34; cabL = 1.9; cabY = 1.04; cabZ = -0.2;
  } else if (isMotorcycle) {
    bodyW = 0.5; bodyH = 0.95; bodyL = 2.6; bodyY = 0.6;
    cabW = 0.4; cabH = 0.32; cabL = 1.3; cabY = 1.3; cabZ = -0.1;
  } else {
    bodyW = 2.1; bodyH = 0.68; bodyL = 4.6; bodyY = 0.61;
    cabW = 1.4; cabH = 0.5; cabL = 2.3; cabY = 1.19; cabZ = -0.2;
  }

  const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyL), bodyMat);
  body.position.set(0, bodyY, 0);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(cabW, cabH, cabL), cabMat);
  cab.position.set(0, cabY, cabZ);
  g.add(body, cab);

  g.scale.setScalar(carScale);
  return g;
}

