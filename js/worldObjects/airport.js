import * as THREE from 'three';
import { aura, enterableZones, mapShapes } from '../state.js';
import { makeMat, worldRoot } from '../engine.js';
import { UNIT_BOX, addSolidBox, flushInstances, makeBox, rngFor, xform } from '../worldkit.js';
import { neon } from './shell.js';
import { leafMaterial } from './foliage.js';

const ownedMats = [];
const own = (m) => { m.userData.shared = true; ownedMats.push(m); return m; };

function makeBoxBatcher() {
  const buckets = new Map();
  return {
    add(parent, w, h, d, x, y, z, mat, o = {}) {
      const cast = !!o.cast, recv = !!o.recv, order = o.order ?? 0;
      const key = parent.uuid + '|' + mat.uuid + '|' + (cast ? 1 : 0) + (recv ? 1 : 0) + '|' + order;
      let b = buckets.get(key);
      if (!b) {
        b = { parent, mat, cast, recv, order, name: o.name || null, t: [] };
        buckets.set(key, b);
      }
      if (!b.name && o.name) b.name = o.name;
      xform(b.t, x, y, z, w, h, d, o.rx || 0, o.ry || 0, o.rz || 0);
    },
    flush() {
      let meshes = 0, instances = 0;
      for (const b of buckets.values()) {
        const im = flushInstances(b.parent, UNIT_BOX, b.mat, b.t,
          { cast: b.cast, recv: b.recv, name: b.name });
        if (im) { im.renderOrder = b.order; meshes++; instances += b.t.length; }
      }
      buckets.clear();
      return { meshes, instances };
    }
  };
}

function archShell(halfSpan, length, baseY, rise, segX = 28, t0 = 0, t1 = 1) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= 1; j++) {
    const z = -length / 2 + j * length;
    for (let i = 0; i <= segX; i++) {
      const t = t0 + (t1 - t0) * (i / segX);
      pos.push(-halfSpan + t * 2 * halfSpan, baseY + rise * Math.sin(Math.PI * t), z);
      uv.push(t * 10, j * length / 12);
    }
  }
  for (let i = 0; i < segX; i++) {
    const a = i, b = i + 1, c = i + segX + 1, d = i + segX + 2;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function archGable(halfSpan, baseY, rise, segX = 28) {
  const pos = [], uv = [], idx = [];
  pos.push(0, baseY, 0);
  uv.push(0.5, 0);
  for (let i = 0; i <= segX; i++) {
    const t = i / segX;
    const x = -halfSpan + t * 2 * halfSpan;
    const y = baseY + rise * Math.sin(Math.PI * t);
    pos.push(x, y, 0);
    uv.push(t, Math.sin(Math.PI * t));
  }
  for (let i = 1; i <= segX; i++) {
    idx.push(0, i, i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function makeAirportTex(w, h, drawFn) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makePalmCrownGeo(fronds = 10, len = 3.2) {
  const pos = [];
  const uv = [];
  const idx = [];
  const segs = 4;
  for (let f = 0; f < fronds; f++) {
    const ang = (f / fronds) * Math.PI * 2 + (f % 2) * 0.14;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const px = -sa, pz = ca;
    const archH = f % 2 === 0 ? 1.25 : 0.85;
    const droop = f % 2 === 0 ? 1.65 : 2.15;
    const baseV = pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * len;
      const y = Math.sin(t * Math.PI * 0.78) * archH - t * t * droop + 0.15;
      const hw = Math.sin(Math.min(1, t * 1.05) * Math.PI) * 0.44 + (s === 0 ? 0.08 : 0.02);
      const cx = ca * r, cz = sa * r;
      pos.push(cx - px * hw, y - 0.10, cz - pz * hw);
      uv.push(0, t);
      pos.push(cx, y + 0.07, cz);
      uv.push(0.5, t);
      pos.push(cx + px * hw, y - 0.10, cz + pz * hw);
      uv.push(1, t);
    }
    for (let s = 0; s < segs; s++) {
      const o = baseV + s * 3;
      const n = o + 3;
      // Front and back faces so fronds read full from above and street level
      idx.push(o, n, o + 1, o + 1, n, n + 1, o + 1, n + 1, o + 2, o + 2, n + 1, n + 2);
      idx.push(o, o + 1, n, o + 1, n + 1, n, o + 1, o + 2, n + 1, o + 2, n + 2, n + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export function makeDeparturesBoard(cfg = {}, seed = 'lax/board') {
  const rng = rngFor(seed);
  const dests = cfg.dests || ['SUNNYVALE', 'AURA HILLS', 'REDROCK', 'FROSTPINE', 'PALM BAY', 'WESTPORT'];
  const statuses = cfg.statuses || ['ON TIME', 'BOARDING', 'DELAYED', 'GATE OPEN'];
  const prefixes = ['AU', 'PS', 'SW', 'AX'];
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const rows = [];
  for (let i = 0; i < (cfg.boardRows ?? 7); i++) {
    const hh = 9 + Math.floor(rng() * 12), mm = Math.floor(rng() * 6) * 10;
    const pre = prefixes[i % prefixes.length];
    rows.push({
      code: `${pre} ${100 + Math.floor(rng() * 800)}`,
      dest: dests[i % dests.length],
      gate: `G${(i % 4) + 1}`,
      time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
      status: statuses[Math.floor(rng() * statuses.length)]
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  let lastSig = '';
  const draw = (force = false) => {
    const sig = rows.map((r) => `${r.code}|${r.dest}|${r.gate || ''}|${r.time}|${r.status}`).join(';');
    if (!force && sig === lastSig) return false;
    lastSig = sig;
    const c = canvas.getContext('2d');
    c.fillStyle = '#060a14'; c.fillRect(0, 0, 1024, 512);
    // Gold header bar
    c.fillStyle = '#facc15'; c.fillRect(0, 0, 1024, 72);
    c.textAlign = 'left';
    c.fillStyle = '#090d14'; c.font = 'bold 42px Oswald, Arial, sans-serif';
    c.fillText('DEPARTURES  •  TERMINAL 1', 28, 51);
    c.textAlign = 'right';
    c.font = 'bold 30px Oswald, Arial, sans-serif';
    c.fillText('LAX  14:35', 996, 48);
    // Column headers
    c.textAlign = 'left';
    c.fillStyle = '#0e1726'; c.fillRect(0, 72, 1024, 42);
    c.fillStyle = '#38bdf8'; c.font = 'bold 21px Oswald, Arial, sans-serif';
    c.fillText('FLIGHT', 28, 101);
    c.fillText('DESTINATION', 195, 101);
    c.fillText('GATE', 575, 101);
    c.fillText('STD', 685, 101);
    c.fillText('REMARKS', 805, 101);
    // Rows
    rows.forEach((r, i) => {
      const top = 118 + i * 54;
      c.fillStyle = i % 2 === 0 ? '#0b1220' : '#0f192b';
      c.fillRect(14, top, 996, 48);
      c.fillStyle = r.code.startsWith('SW') ? '#f87171' : (r.code.startsWith('PS') ? '#38bdf8' : '#facc15');
      c.fillRect(14, top + 6, 8, 36);
      c.fillStyle = '#facc15'; c.font = 'bold 28px Oswald, Arial, sans-serif';
      c.fillText(r.code, 34, top + 34);
      c.fillStyle = '#f1f5f9'; c.font = 'bold 27px Oswald, Arial, sans-serif';
      c.fillText(r.dest, 195, top + 34);
      c.fillStyle = '#38bdf8';
      c.fillText(r.gate || `G${(i % 4) + 1}`, 575, top + 34);
      c.fillStyle = '#e2e8f0';
      c.fillText(r.time, 685, top + 34);
      const pillBg = r.status === 'DELAYED' ? '#7f1d1d'
        : (r.status === 'BOARDING' || r.status === 'FINAL CALL' ? '#14532d'
          : (r.status === 'GATE OPEN' ? '#1e3a8a' : '#422006'));
      const pillFg = r.status === 'DELAYED' ? '#fca5a5'
        : (r.status === 'BOARDING' || r.status === 'FINAL CALL' ? '#4ade80'
          : (r.status === 'GATE OPEN' ? '#93c5fd' : '#fde047'));
      c.fillStyle = pillBg;
      c.fillRect(800, top + 7, 194, 34);
      c.fillStyle = pillFg;
      c.font = 'bold 21px Oswald, Arial, sans-serif';
      c.fillText(r.status, 816, top + 32);
    });
    tex.needsUpdate = true;
    return true;
  };
  draw(true);
  return { canvas, tex, rows, draw, statuses };
}

export function buildAirportTerminal(row) {
  const TX = row.at[0], TZ = row.at[1];
  const Y = row.baseY ?? 0.30;

  const T1_W_X = 60.0;
  const T1_E_X = 120.0;
  const T1_W   = T1_E_X - T1_W_X;         
  const T1_CX  = (T1_W_X + T1_E_X) / 2;   
  const HL     = row.halfL ?? 132.0;        
  const WALL_H = row.wallH ?? 16.0;
  const RISE   = row.rise ?? 7.6;
  const MEZZ   = 6.20;                        
  const TOP    = WALL_H;
  const DECK   = 2.25;                     

  const L = (absZ) => absZ - TZ;
  const doors    = (row.doors || [TZ - 82, TZ, TZ + 82]).map(L);
  const gates    = (row.gates || [
    { z: TZ - 90, n: 1 },
    { z: TZ - 30, n: 2 },
    { z: TZ + 30, n: 3 },
    { z: TZ + 90, n: 4 }
  ]).map((gt) => ({ z: L(gt.z), n: gt.n }));
  const checkin  = (row.checkin || [TZ - 96, TZ - 64, TZ - 32, TZ + 32, TZ + 64, TZ + 96]).map(L);
  const security = (row.security || [TZ - 24, TZ - 12, TZ, TZ + 12, TZ + 24]).map(L);

  const g = new THREE.Group();
  g.position.set(TX, Y, TZ);
  g.userData.studioName = row.name || 'LAX Terminal 1 & Central Pavilion';
  worldRoot.add(g);

  const boxes = [];
  const batcher = makeBoxBatcher();
  const IB = (p, w, h, d, x, y, z, m, o = {}) =>
    Array.isArray(m) ? makeBox(p, w, h, d, x, y, z, m, o) : batcher.add(p, w, h, d, x, y, z, m, o);
  const S = (x0, x1, y0, y1, z0, z1, tag, climb) => boxes.push(addSolidBox(
    TX + x0, TX + x1, Y + y0, Y + y1, TZ + z0, TZ + z1, tag, climb));

  const shellMat    = own(makeMat(0xeef4f8, { texType: 'brushedsteel', repeatX: 12, repeatY: 36, metalness: 0.72, roughness: 0.26, flatShading: false }));
  const ribMat      = own(makeMat(0xcbd5e1, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.2, flatShading: false }));
  const mullion     = own(makeMat(0x475569, { metalness: 0.8, roughness: 0.35 }));
  const curtain     = own(makeMat(0x9fd8f5, { metalness: 0.85, roughness: 0.06, transparent: true, opacity: 0.24, emissive: 0x0ea5e9, emissiveIntensity: 0.20, flatShading: false }));
  curtain.side = THREE.DoubleSide; curtain.depthWrite = false;
  const floorMat    = own(makeMat(0xf1f5f9, { texType: 'marble', repeatX: 16, repeatY: 64, roughness: 0.16, clearcoat: 0.85, flatShading: false }));
  const darkMarble  = own(makeMat(0x1e293b, { texType: 'marble', repeatX: 12, repeatY: 48, roughness: 0.18, clearcoat: 0.85 }));
  const tileMat     = own(makeMat(0x334155, { texType: 'marble', repeatX: 8, repeatY: 8, roughness: 0.2, clearcoat: 0.9 }));
  const mirrorMat   = own(makeMat(0xe2e8f0, { metalness: 0.95, roughness: 0.05 }));
  mirrorMat.userData.mirrorSurface = "box";
  mirrorMat.userData.authoredPBR = true;
  const glassDispMat= own(makeMat(0xbfdbfe, { transparent: true, opacity: 0.45, roughness: 0.1, metalness: 0.4 }));
  const chromeMat   = own(makeMat(0xf1f5f9, { metalness: 0.95, roughness: 0.1 }));
  const white       = own(makeMat(0xf8fafc, { roughness: 0.55 }));
  const deskMat     = own(makeMat(0x1e293b, { metalness: 0.4, roughness: 0.4 }));
  const topMat      = own(makeMat(0xe2e8f0, { texType: 'brushedsteel', metalness: 0.9, roughness: 0.2, flatShading: false }));
  const seatMat     = own(makeMat(0x2563eb, { texType: 'fabric', roughness: 0.9 }));
  const beltMat     = own(makeMat(0x334155, { metalness: 0.6, roughness: 0.5 }));
  const woodMat     = own(makeMat(0x8a5a2b, { texType: 'wood', repeatX: 4, repeatY: 4, roughness: 0.55 }));
  const glowMat     = own(makeMat(0xfff7d6, { emissive: 0xfff7d6, emissiveIntensity: 1.2 }));
  const cyanGlow    = own(makeMat(0x38bdf8, { emissive: 0x0ea5e9, emissiveIntensity: 1.2, roughness: 0.2 }));
  const brandMat    = own(makeMat(0x0284c7, { emissive: 0x0369a1, emissiveIntensity: 0.45, metalness: 0.6, roughness: 0.3 }));
  const asphaltMat  = own(makeMat(0x2d3542, { texType: 'asphalt', repeatX: 4, repeatY: 32, roughness: 0.88 }));
  const apronMat    = own(makeMat(0x475569, { texType: 'concrete', repeatX: 18, repeatY: 64, roughness: 0.85 }));
  const sidewalkMat = own(makeMat(0xcbd5e1, { texType: 'sidewalk', repeatX: 8, repeatY: 40, roughness: 0.85 }));
  const rubberMat   = own(makeMat(0x111827, { roughness: 0.85 }));
  const paintYellow   = own(new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  const paintWhite    = own(new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
  const paintRed      = own(new THREE.MeshBasicMaterial({ color: 0xdc2626 }));
  const paintGreen    = own(new THREE.MeshBasicMaterial({ color: 0x16a34a }));
  const paintBlue     = own(new THREE.MeshBasicMaterial({ color: 0x0284c7 }));
  const safetyYellow  = own(makeMat(0xeab308, { roughness: 0.45, metalness: 0.15 }));
  const safetyRed     = own(makeMat(0xdc2626, { roughness: 0.42, metalness: 0.15 }));
  const safetyGreen   = own(makeMat(0x16a34a, { roughness: 0.45, metalness: 0.1 }));
  const hazardOrange  = own(makeMat(0xf97316, { roughness: 0.5 }));
  const aluDark       = own(makeMat(0x1f2937, { metalness: 0.72, roughness: 0.36 }));
  const glassDark     = own(makeMat(0x0f172a, { metalness: 0.88, roughness: 0.12 }));
  const planterStone  = own(makeMat(0x94a3b8, { texType: 'concrete', repeatX: 2, repeatY: 2, roughness: 0.82 }));
  const planterSoil   = own(makeMat(0x3f2e21, { roughness: 0.96 }));
  const beaconRed     = own(makeMat(0xef4444, { emissive: 0xef4444, emissiveIntensity: 1.9, roughness: 0.2 }));
  const beaconGreen   = own(makeMat(0x22c55e, { emissive: 0x22c55e, emissiveIntensity: 1.7, roughness: 0.2 }));
  const beaconBlue    = own(makeMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 1.9, roughness: 0.2 }));
  const beaconAmber   = own(makeMat(0xf59e0b, { emissive: 0xd97706, emissiveIntensity: 1.7, roughness: 0.2 }));
  const tensaBlue     = own(makeMat(0x1d4ed8, { texType: 'fabric', roughness: 0.88 }));
  const planeWhite    = own(makeMat(0xf1f5f9, { metalness: 0.28, roughness: 0.28, clearcoat: 0.65, flatShading: false }));
  const liveryBlue    = own(makeMat(0x1d4ed8, { metalness: 0.35, roughness: 0.30, clearcoat: 0.55, flatShading: false }));
  const liveryNavy    = own(makeMat(0x0f172a, { metalness: 0.38, roughness: 0.28, clearcoat: 0.55, flatShading: false }));
  const liveryGold    = own(makeMat(0xfacc15, { metalness: 0.45, roughness: 0.28, flatShading: false }));
  const liveryCrimson = own(makeMat(0xb91c1c, { metalness: 0.32, roughness: 0.32, clearcoat: 0.55, flatShading: false }));
  const liveryAmber   = own(makeMat(0xf59e0b, { metalness: 0.38, roughness: 0.30, flatShading: false }));
  const tyreMat       = own(makeMat(0x0f172a, { roughness: 0.92, metalness: 0.05 }));
  const busYellow     = own(makeMat(0xfacc15, { metalness: 0.25, roughness: 0.38, clearcoat: 0.4 }));
  const taxiBlack     = own(makeMat(0x111827, { metalness: 0.45, roughness: 0.35 }));
  const solarMat      = own(makeMat(0x1e3a8a, { metalness: 0.78, roughness: 0.16, clearcoat: 0.75 }));
  const signTexMat    = (tex, emissiveIntensity = 0.65) => own(new THREE.MeshStandardMaterial({
    map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity, roughness: 0.36
  }));
  const decalMat      = (tex) => own(new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  const palmCrownGeo  = makePalmCrownGeo(10, 3.2);
  const foliageMat    = leafMaterial();
  const barkMat       = own(makeMat(0x78350f, { roughness: 0.92 }));

  const roadMarkT = [], zebraT = [];

  IB(g, 16.0, 0.04, 312.0, -16.0, -0.02, 0, asphaltMat, { recv: true, name: 'LAX World Way West' });
  S(-24.0, -8.0, -0.20, 0.0, -156.0, 156.0, 'lax_loop_road', true);
  xform(roadMarkT, -16.18, 0.005, 0, 0.16, 0.01, 308.0);
  xform(roadMarkT, -15.82, 0.005, 0, 0.16, 0.01, 308.0);
  for (let z = -150; z <= 150; z += 6) {
    xform(roadMarkT, -20.0, 0.005, z, 0.18, 0.01, 2.8);
    xform(roadMarkT, -12.0, 0.005, z, 0.18, 0.01, 2.8);
  }
  for (const az of [-148.0, 0.0, 148.0]) {
    IB(g, 3.0, 0.04, 18.0, -25.5, -0.02, az, asphaltMat, { recv: true });
    S(-27.0, -24.0, -0.20, 0.0, az - 9.0, az + 9.0, 'lax_loop_road', true);
  }

  for (const lz of [-148.0, 148.0]) {
    IB(g, 84.0, 0.04, 16.0, 18.0, -0.02, lz, asphaltMat, { recv: true, name: 'LAX Horseshoe Turn' });
    S(-24.0, 60.0, -0.20, 0.0, lz - 8.0, lz + 8.0, 'lax_loop_road', true);
    xform(roadMarkT, 18.0, 0.005, lz - 0.18, 82.0, 0.01, 0.16);
    xform(roadMarkT, 18.0, 0.005, lz + 0.18, 82.0, 0.01, 0.16);
    for (let x = -20; x <= 56; x += 6) {
      xform(roadMarkT, x, 0.005, lz - 4.0, 2.8, 0.01, 0.18);
      xform(roadMarkT, x, 0.005, lz + 4.0, 2.8, 0.01, 0.18);
    }
    const outerSideZ = lz < 0 ? lz - 9.5 : lz + 9.5;
    IB(g, 88.0, 0.20, 3.0, 18.0, 0.10, outerSideZ, sidewalkMat, { recv: true });
    S(-26.0, 62.0, 0, 0.20, outerSideZ - 1.5, outerSideZ + 1.5, 'lax_sidewalk', true);
  }

  IB(g, 8.0, 0.04, 280.0, 37.0, -0.02, 0, asphaltMat, { recv: true, name: 'LAX Inner Arrivals Lane' });
  S(33.0, 41.0, -0.20, 0.0, -140.0, 140.0, 'lax_loop_road', true);
  for (let z = -136; z <= 136; z += 6) xform(roadMarkT, 37.0, 0.005, z, 0.18, 0.01, 2.8);

  IB(g, 3.0, 0.22, 272.0, 42.5, 0.11, 0, sidewalkMat, { recv: true });
  S(41.0, 44.0, 0, 0.22, -136.0, 136.0, 'lax_median', true);

  IB(g, 16.0, 0.04, 280.0, 52.0, -0.02, 0, asphaltMat, { recv: true, name: 'LAX Departures Curb' });
  S(44.0, 60.0, -0.20, 0.0, -140.0, 140.0, 'lax_loop_road', true);
  for (let z = -136; z <= 136; z += 6) {
    xform(roadMarkT, 48.0, 0.005, z, 0.18, 0.01, 2.8);
    xform(roadMarkT, 52.0, 0.005, z, 0.18, 0.01, 2.8);
  }
  xform(roadMarkT, 59.5, 0.01, 0, 0.7, 0.02, 260.0);

  IB(g, 3.0, 0.20, 280.0, -6.5, 0.10, 0, sidewalkMat, { recv: true });
  S(-8.0, -5.0, 0, 0.20, -140.0, 140.0, 'lax_sidewalk', true);
  IB(g, 4.0, 0.20, 280.0, 31.0, 0.10, 0, sidewalkMat, { recv: true });
  S(29.0, 33.0, 0, 0.20, -140.0, 140.0, 'lax_sidewalk', true);
  for (const pz of [-118.0, 118.0]) {
    IB(g, 34.0, 0.22, 44.0, 12.0, 0.11, pz, sidewalkMat, { recv: true });
    S(-5.0, 29.0, 0, 0.22, pz - 22.0, pz + 22.0, 'lax_plaza', true);
  }

  for (const cz of [-82.0, -48.0, 0.0, 48.0, 82.0]) {
    for (let x = 33.5; x <= 59.5; x += 1.4) {
      xform(zebraT, x, 0.01, cz, 0.75, 0.01, 3.2);
    }
  }
  flushInstances(g, UNIT_BOX, paintYellow, roadMarkT);
  flushInstances(g, UNIT_BOX, paintWhite, zebraT);

  // Trussed green freeway overhead gantries
  for (const [gz, line1, line2] of [
    [-148.0, 'TERMINAL 1  •  DEPARTURES  →', 'ARRIVALS  •  GATES 1–4  •  AIRLINE CHECK-IN'],
    [148.0,  '←  CENTRAL SHOPS  •  PARKING', 'CITY EXIT  •  WORLD WAY WEST  ↓']
  ]) {
    for (const sz of [-8.8, 8.8]) {
      IB(g, 0.55, 8.4, 0.55, 16.0, 4.2, gz + sz, ribMat, { cast: true });
      IB(g, 0.95, 0.85, 0.95, 16.0, 0.42, gz + sz, safetyYellow);
    }
    IB(g, 0.65, 0.35, 18.6, 16.0, 7.0, gz, ribMat, { cast: true });
    IB(g, 0.65, 0.35, 18.6, 16.0, 8.2, gz, ribMat, { cast: true });
    for (let bz = -7.2; bz <= 7.2; bz += 2.4) {
      IB(g, 0.16, 1.2, 0.16, 16.0, 7.6, gz + bz, ribMat);
    }
    const gTex = makeAirportTex(1024, 192, (c, w, h) => {
      c.fillStyle = '#065f46'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#f8fafc'; c.lineWidth = 8; c.strokeRect(10, 10, w - 20, h - 20);
      c.textAlign = 'center';
      c.fillStyle = '#facc15'; c.font = 'bold 54px Oswald, Arial, sans-serif';
      c.fillText(line1, w / 2, 86);
      c.fillStyle = '#f8fafc'; c.font = 'bold 34px Oswald, Arial, sans-serif';
      c.fillText(line2, w / 2, 146);
    });
    const gMat = signTexMat(gTex, 0.55);
    const gFaces = [gMat, gMat, aluDark, aluDark, aluDark, aluDark];
    IB(g, 0.35, 2.3, 14.4, 16.0, 7.6, gz, gFaces);
    IB(g, 0.18, 0.10, 12.6, 15.5, 6.4, gz, glowMat);
  }

  // Painted red/yellow curbside zones & white crosswalk stop bars
  const curbRedT = [], stopBarT = [];
  for (const cz of [-82.0, -48.0, 0.0, 48.0, 82.0]) {
    xform(stopBarT, 48.0, 0.014, cz - 3.0, 7.2, 0.01, 0.45);
    xform(stopBarT, 55.6, 0.014, cz + 3.0, 7.2, 0.01, 0.45);
  }
  for (const rz of [-124.0, 124.0]) xform(curbRedT, 59.65, 0.08, rz, 0.32, 0.16, 18.0);
  flushInstances(g, UNIT_BOX, paintRed, curbRedT);
  flushInstances(g, UNIT_BOX, paintWhite, stopBarT);

  // Iconic LAX kinetic glass pylons with steel plinths & collar rings
  const pylonColors = [0x38bdf8, 0xa855f7, 0xfacc15, 0x22c55e, 0xf43f5e, 0x06b6d4];
  const pylonMats = pylonColors.map((hex) => own(makeMat(hex, {
    emissive: hex, emissiveIntensity: 1.15, transparent: true, opacity: 0.84, roughness: 0.12
  })));
  let pylonIdx = 0;
  for (let z = -128; z <= 128; z += 24) {
    const pMat = pylonMats[pylonIdx++ % pylonMats.length];
    IB(g, 1.5, 0.35, 1.5, 42.5, 0.39, z, planterStone);
    IB(g, 1.15, 0.72, 1.15, 42.5, 0.90, z, ribMat);
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.56, 10.6, 14), pMat);
    pylon.position.set(42.5, 6.55, z);
    g.add(pylon);
    for (const cy of [3.2, 5.8, 8.4, 11.0]) {
      const t = (cy - 1.25) / 10.6;
      const rRing = 0.56 * (1 - t) + 0.38 * t + 0.04;
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(rRing, rRing, 0.16, 14), ribMat);
      ring.position.set(42.5, cy, z);
      g.add(ring);
    }
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.24, 14), aluDark);
    cap.position.set(42.5, 11.95, z);
    g.add(cap);
    S(41.8, 43.2, 0.22, 12.0, z - 0.7, z + 0.7, 'lax_pylon', false);
  }

  // Multi-frond California palm trees in raised stone planters
  const palmRng = rngFor('lax/palms');
  const palmTrunkT = [], palmCrownT = [], planterRingT = [], planterSoilT = [];
  for (let z = -120; z <= 120; z += 24) {
    for (const px of [-6.5, 31.0]) {
      const h = 8.4 + palmRng() * 2.2;
      const leanX = (palmRng() - 0.5) * 0.08;
      const leanZ = (palmRng() - 0.5) * 0.08;
      xform(planterRingT, px, 0.42, z, 1.5, 0.48, 1.5);
      xform(planterSoilT, px, 0.62, z, 1.28, 0.12, 1.28);
      xform(palmTrunkT, px + leanX * h * 0.5, 0.4 + h * 0.5, z + leanZ * h * 0.5, 0.42, h, 0.42, leanZ, 0, -leanX);
      xform(palmCrownT, px + leanX * h, 0.4 + h, z + leanZ * h, 1.05, 1.05, 1.05, 0, palmRng() * Math.PI * 2, 0);
    }
  }
  flushInstances(g, new THREE.CylinderGeometry(1, 1.06, 1, 10), planterStone, planterRingT, { cast: true, recv: true });
  flushInstances(g, new THREE.CylinderGeometry(1, 1, 1, 10), planterSoil, planterSoilT, { recv: true });
  flushInstances(g, new THREE.CylinderGeometry(0.28, 0.52, 1, 8), barkMat, palmTrunkT, { cast: true });
  flushInstances(g, palmCrownGeo, foliageMat, palmCrownT, { cast: true });

  // Roadway cobra-head streetlights
  for (let z = -132; z <= 132; z += 36) {
    for (const [lx, armDir] of [[-6.5, -1], [31.0, 1]]) {
      IB(g, 0.22, 9.2, 0.22, lx, 4.8, z + 12, ribMat, { cast: true });
      IB(g, 2.2, 0.14, 0.16, lx + armDir * 1.1, 9.3, z + 12, ribMat);
      IB(g, 0.68, 0.12, 0.34, lx + armDir * 2.1, 9.22, z + 12, glowMat);
    }
  }

  // Median rideshare/shuttle glass shelters & zone signage totems
  for (const [sz, title, sub] of [
    [-68.0, 'RIDESHARE PICKUP', 'UBER • LYFT • ZONES A–C'],
    [28.0,  'SHUTTLE & TRANSIT', 'RENTAL CARS • PARKING']
  ]) {
    IB(g, 2.6, 0.14, 6.8, 42.5, 2.95, sz, shellMat, { cast: true });
    IB(g, 2.2, 0.08, 6.2, 42.5, 2.86, sz, glowMat);
    IB(g, 0.10, 2.6, 6.4, 41.35, 1.52, sz, curtain, { order: 3 });
    for (const dz of [-3.1, 3.1]) IB(g, 0.16, 2.75, 0.16, 42.5, 1.58, sz + dz, ribMat);
    IB(g, 0.65, 0.44, 4.0, 42.0, 0.44, sz, woodMat);
    IB(g, 0.45, 0.82, 0.45, 42.5, 0.63, sz + 4.4, aluDark);
    const zTex = makeAirportTex(256, 512, (c, w, h) => {
      c.fillStyle = '#0f172a'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#0284c7'; c.fillRect(0, 0, w, 92);
      c.textAlign = 'center';
      c.fillStyle = '#facc15'; c.font = 'bold 28px Oswald, Arial, sans-serif';
      c.fillText('LAX CURB', w / 2, 58);
      c.fillStyle = '#f8fafc'; c.font = 'bold 24px Oswald, Arial, sans-serif';
      c.fillText(title, w / 2, 220);
      c.fillStyle = '#38bdf8'; c.font = 'bold 18px Oswald, Arial, sans-serif';
      c.fillText(sub, w / 2, 275);
    });
    const zMat = signTexMat(zTex, 0.5);
    IB(g, 0.22, 2.2, 0.9, 42.5, 1.32, sz - 4.5, [zMat, zMat, aluDark, aluDark, aluDark, aluDark]);
  }

  // Parked curbside airport taxis & express shuttle bus (leaving 11.9 m clear lanes)
  const addCurbVehicle = (vx, vz, len, wid, bodyH, bodyMat, label, isBus = false) => {
    const wheelR = isBus ? 0.52 : 0.36;
    IB(g, wid, bodyH * 0.58, len, vx, wheelR + bodyH * 0.29, vz, bodyMat, { cast: true, recv: true });
    IB(g, wid - 0.14, bodyH * 0.42, isBus ? len - 0.2 : len * 0.56, vx, wheelR + bodyH * 0.78, vz + (isBus ? 0 : 0.15), glassDark, { cast: true });
    IB(g, wid - 0.08, 0.12, isBus ? len - 0.1 : len * 0.52, vx, wheelR + bodyH + 0.04, vz + (isBus ? 0 : 0.15), bodyMat);
    for (const sx of [-wid / 2 + 0.08, wid / 2 - 0.08]) {
      for (const dz of [-len * 0.32, len * 0.32]) {
        const wMesh = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, 0.28, 12), tyreMat);
        wMesh.rotation.z = Math.PI / 2;
        wMesh.position.set(vx + sx, wheelR, vz + dz);
        g.add(wMesh);
      }
      IB(g, 0.28, 0.16, 0.10, vx + sx * 0.75, wheelR + 0.32, vz - len / 2 - 0.02, glowMat);
      IB(g, 0.28, 0.16, 0.10, vx + sx * 0.75, wheelR + 0.32, vz + len / 2 + 0.02, beaconRed);
    }
    if (!isBus) {
      IB(g, 0.7, 0.22, 0.26, vx, wheelR + bodyH + 0.20, vz, beaconAmber);
    } else {
      IB(g, wid * 0.72, 0.32, 0.10, vx, wheelR + bodyH - 0.12, vz - len / 2 - 0.02, beaconAmber);
    }
    neon(g, label, vx - wid / 2 - 0.06, wheelR + bodyH * 0.36, vz, '#0f172a', '#facc15', isBus ? 4.4 : 1.6, 0.32, { ry: -Math.PI / 2 });
    S(vx - wid / 2, vx + wid / 2, 0, wheelR + bodyH, vz - len / 2, vz + len / 2, 'curb_vehicle', false);
  };
  addCurbVehicle(57.2, -106.0, 4.6, 2.0, 1.55, busYellow, 'TAXI', false);
  addCurbVehicle(57.2,  -64.0, 4.6, 2.0, 1.55, busYellow, 'TAXI', false);
  addCurbVehicle(57.1,  106.0, 9.2, 2.55, 2.85, planeWhite, 'LAX SHUTTLE', true);

  IB(g, T1_W + 2.4, 0.30, 2 * HL + 2.4, T1_CX, -0.15, 0,
    own(makeMat(0xcbd5e1, { texType: 'concrete', repeatX: 14, repeatY: 64 })), { recv: true });
  IB(g, T1_W, 0.10, 2 * HL, T1_CX, 0.05, 0, floorMat, { recv: true, name: 'Terminal 1 floor' });
  S(T1_W_X, T1_E_X, -0.30, 0.10, -HL, HL, 'terminal_floor', true);
  for (const bx of [70, 90, 110]) IB(g, 0.55, 0.02, 2 * HL - 6, bx, 0.11, 0, brandMat);

  const halfSpan = T1_W / 2 + 1.2;   
  const shell = new THREE.Mesh(archShell(halfSpan, 2 * HL + 2.4, TOP, RISE), shellMat);
  shell.position.x = T1_CX;
  shell.castShadow = shell.receiveShadow = true;
  shell.material.side = THREE.DoubleSide;
  shell.userData.studioName = 'Terminal vault roof';
  g.add(shell);

  for (const ez of [-1, 1]) {
    const gable = new THREE.Mesh(archGable(T1_W / 2, TOP, RISE), white);
    gable.position.set(T1_CX, 0, ez * HL);
    gable.material.side = THREE.DoubleSide;
    gable.castShadow = gable.receiveShadow = true;
    g.add(gable);
    const gableGlass = new THREE.Mesh(archGable(T1_W / 2 - 2.0, TOP + 0.4, RISE - 0.6), curtain);
    gableGlass.position.set(T1_CX, 0, ez * (HL + 0.28));
    gableGlass.renderOrder = 3;
    g.add(gableGlass);
  }

  const ribPts = [];
  for (let i = 0; i <= 26; i++) {
    const t = i / 26;
    ribPts.push(new THREE.Vector3(-halfSpan + t * 2 * halfSpan, TOP + RISE * Math.sin(Math.PI * t) - 0.36, 0));
  }
  const ribGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 28, 0.32, 6, false);
  const ribT = [];
  for (let z = -HL - 1; z <= HL + 1; z += 12.0) xform(ribT, T1_CX, 0, z);
  flushInstances(g, ribGeo, ribMat, ribT, { cast: true });

  const sky = new THREE.Mesh(archShell(halfSpan, 2 * HL - 4, TOP, RISE, 12, 0.38, 0.62),
    own(makeMat(0xdff3ff, { emissive: 0xbfe6ff, emissiveIntensity: 0.55, transparent: true, opacity: 0.55, roughness: 0.1 })));
  sky.material.side = THREE.DoubleSide;
  sky.position.set(T1_CX, 0.14, 0);
  g.add(sky);

  for (const sx of [T1_W_X - 1.2, T1_E_X + 1.2]) {
    IB(g, 0.6, 0.95, 2 * HL + 2.4, sx, TOP + 0.1, 0, brandMat);
  }
  S(T1_W_X - 1.2, T1_E_X + 1.2, TOP, TOP + RISE + 0.4, -HL - 1.2, HL + 1.2, 'terminal_roof', true);

  const colT = [];
  for (let z = -HL + 8; z <= HL - 8; z += 18) {
    for (const sx of [T1_W_X + 1.4, 86.0, T1_E_X - 1.4]) {
      xform(colT, sx, WALL_H / 2, z, 0.9, WALL_H, 0.9);
    }
  }
  flushInstances(g, UNIT_BOX, ribMat, colT, { cast: true, recv: true });

  const wallRun = (lx, a, b, outward) => {
    if (b - a < 0.4) return;
    IB(g, 0.5, WALL_H, b - a, lx, WALL_H / 2, (a + b) / 2, white);
    S(lx - 0.25, lx + 0.25, 0, TOP, a, b, 'terminal_wall', false);
    IB(g, 0.16, WALL_H - 1.2, b - a - 0.6, lx + outward * 0.30, WALL_H / 2, (a + b) / 2, curtain,
      { order: 3, name: 'Curtain wall' });
    const mT = [];
    for (let z = a + 1.2; z < b - 0.6; z += 2.4) xform(mT, lx + outward * 0.36, WALL_H / 2, z, 0.16, WALL_H - 1.2, 0.16);
    for (const hy of [3.8, 7.6, 11.4]) xform(mT, lx + outward * 0.36, hy, (a + b) / 2, 0.16, 0.16, b - a - 0.6);
    flushInstances(g, UNIT_BOX, mullion, mT);
  };

  {
    const openings = [
      { z0: doors[0] - 4.5, z1: doors[0] + 4.5, type: 'door', z: doors[0] },
      { z0: -50.4,          z1: -45.6,          type: 'bridge', z: -48.0 },
      { z0: doors[1] - 4.5, z1: doors[1] + 4.5, type: 'door', z: doors[1] },
      { z0: 45.6,           z1: 50.4,           type: 'bridge', z: 48.0 },
      { z0: doors[2] - 4.5, z1: doors[2] + 4.5, type: 'door', z: doors[2] }
    ];
    let cursor = -HL;
    for (const op of openings) {
      wallRun(T1_W_X, cursor, op.z0, -1);
      if (op.type === 'door') {
        const dz = op.z;
        IB(g, 0.5, WALL_H - 4.8, 9.0, T1_W_X, 4.8 + (WALL_H - 4.8) / 2, dz, white);
        S(T1_W_X - 0.25, T1_W_X + 0.25, 4.8, WALL_H, dz - 4.5, dz + 4.5, 'terminal_wall', false);
        IB(g, 0.9, 0.36, 9.6, T1_W_X - 0.2, 4.8, dz, ribMat);
        // Glass transom & sensor bar above automatic sliding doors
        IB(g, 0.14, 1.35, 8.8, T1_W_X, 4.05, dz, curtain, { order: 3 });
        IB(g, 0.42, 0.24, 9.0, T1_W_X - 0.1, 3.30, dz, aluDark);
        IB(g, 0.10, 0.08, 0.48, T1_W_X - 0.34, 3.30, dz, beaconGreen);
        // Parted double sliding glass panels leaving wide 4.4 m clear opening
        for (const s of [-1, 1]) {
          IB(g, 0.22, 4.6, 0.32, T1_W_X - 0.2, 2.3, dz + s * 4.5, ribMat);
          IB(g, 0.12, 3.2, 2.15, T1_W_X + 0.12, 1.65, dz + s * 3.32, curtain, { order: 3 });
          IB(g, 0.18, 0.12, 2.2, T1_W_X + 0.12, 3.22, dz + s * 3.32, aluDark);
          IB(g, 0.20, 0.08, 1.4, T1_W_X - 0.02, 1.15, dz + s * 3.32, chromeMat);
          // Curbside protective stainless bollards flanking doorway
          for (const bz of [2.6, 4.4]) {
            const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.98, 10), chromeMat);
            bol.position.set(T1_W_X - 1.1, 0.49, dz + s * bz);
            g.add(bol);
            IB(g, 0.24, 0.07, 0.24, T1_W_X - 1.1, 0.84, dz + s * bz, safetyYellow);
          }
        }
        // Entrance rubber walk-off mats
        IB(g, 1.4, 0.02, 6.4, T1_W_X - 0.8, 0.015, dz, rubberMat, { recv: true });
        IB(g, 2.0, 0.02, 6.4, T1_W_X + 1.1, 0.115, dz, rubberMat, { recv: true });
        neon(g, dz === doors[1] ? 'DEPARTURES  •  TERMINAL 1' : 'ENTRANCE',
          T1_W_X - 0.62, 5.7, dz, '#090d14', dz === doors[1] ? '#facc15' : '#38bdf8',
          dz === doors[1] ? 9.6 : 4.8, 0.9);
      } else {
        const bz = op.z;
        IB(g, 0.5, MEZZ, 4.8, T1_W_X, MEZZ / 2, bz, white);
        S(T1_W_X - 0.25, T1_W_X + 0.25, 0, MEZZ, bz - 2.4, bz + 2.4, 'terminal_wall', false);
        IB(g, 0.5, WALL_H - (MEZZ + 3.6), 4.8, T1_W_X, MEZZ + 3.6 + (WALL_H - (MEZZ + 3.6)) / 2, bz, white);
        S(T1_W_X - 0.25, T1_W_X + 0.25, MEZZ + 3.6, WALL_H, bz - 2.4, bz + 2.4, 'terminal_wall', false);
      }
      cursor = op.z1;
    }
    wallRun(T1_W_X, cursor, HL, -1);
  }

  {
    let cursor = -HL;
    for (const gt of gates) {
      wallRun(T1_E_X, cursor, gt.z - 8.5, 1);
      IB(g, 0.5, WALL_H - 8.2, 17.0, T1_E_X, 8.2 + (WALL_H - 8.2) / 2, gt.z, white);
      S(T1_E_X - 0.25, T1_E_X + 0.25, 8.2, WALL_H, gt.z - 8.5, gt.z + 8.5, 'terminal_wall', false);
      cursor = gt.z + 8.5;
    }
    wallRun(T1_E_X, cursor, HL, 1);
  }

  for (const ez of [-1, 1]) {
    const wz = ez * HL;
    IB(g, T1_W, WALL_H, 0.5, T1_CX, WALL_H / 2, wz, white);
    S(T1_W_X, T1_E_X, 0, TOP, wz - 0.25, wz + 0.25, 'terminal_wall', false);
    IB(g, T1_W - 6, 6.0, 0.2, T1_CX, 8.5, wz + ez * 0.32, curtain, { order: 3 });
  }

  for (const [z0, z1] of [[-126, -51.5], [-44.5, 44.5], [51.5, 126]]) {
    const len = z1 - z0, cz = (z0 + z1) / 2;
    IB(g, 16.5, 0.52, len, T1_W_X - 8.25, 7.25, cz, shellMat, { cast: true, recv: true, name: 'Departures canopy' });
    IB(g, 16.9, 0.34, len + 0.4, T1_W_X - 8.25, 6.92, cz, brandMat);
    for (let lz = z0 + 6; lz <= z1 - 6; lz += 10) {
      IB(g, 11.5, 0.08, 0.45, T1_W_X - 8.25, 6.94, lz, glowMat);
    }
    S(T1_W_X - 16.5, T1_W_X, 6.90, 7.52, z0, z1, 'curb_canopy', true);
  }
  for (let z = -120; z <= 120; z += 24) {
    if (Math.abs(Math.abs(z) - 48) < 4) continue;
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 7.0, 10), ribMat);
    c.position.set(T1_W_X - 16.2, 3.4, z); c.castShadow = true; g.add(c);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.60, 0.55, 10), safetyYellow);
    collar.position.set(T1_W_X - 16.2, 0.45, z); g.add(collar);
    IB(g, 4.6, 0.24, 0.24, T1_W_X - 14.2, 6.1, z, ribMat, { rz: 0.46 });
    IB(g, 4.6, 0.24, 0.24, T1_W_X - 2.3, 6.1, z, ribMat, { rz: -0.46 });
    S(T1_W_X - 16.7, T1_W_X - 15.7, 0.20, 6.90, z - 0.5, z + 0.5, 'canopy_column', false);
  }
  // Terminal roof corner & gable aviation obstruction lights
  for (const bz of [-HL, HL]) {
    const peak = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), beaconRed);
    peak.position.set(T1_CX, TOP + RISE + 0.55, bz);
    g.add(peak);
    for (const bx of [T1_W_X, T1_E_X]) {
      const corner = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), beaconRed);
      corner.position.set(bx, TOP + 1.0, bz);
      g.add(corner);
    }
  }
  neon(g, 'LOS AURA INTERNATIONAL  •  LAX', T1_W_X - 16.8, 9.2, 0, '#090d14', '#facc15', 26.0, 2.2);
  neon(g, 'TERMINAL 1  •  DEPARTURES & GATES 1–4', T1_W_X - 16.8, 6.4, 0, '#0b1220', '#38bdf8', 20.0, 1.1);

  const inn = new THREE.Group();
  inn.userData.studioName = 'LAX terminal interior';
  inn.visible = false;
  g.add(inn);
  const I = (w, h, d, x, y, z, m, o) => IB(inn, w, h, d, x, y, z, m, o);

  const addRestroomComplex = (rx, ry, rz, rw, rd, rh, tagLabel) => {
    const t = 0.28;
    const frontDir = rz < 0 ? 1 : -1;
    const zBack = rz - frontDir * (rd / 2 - t / 2);
    const zFront = rz + frontDir * (rd / 2 - t / 2);
    const doorW = 2.6;
    const wingW = (rw - doorW) / 2;

    // Back wall, side walls, and split front wall with open walk-in doorway
    I(rw, rh, t, rx, ry + rh / 2, zBack, darkMarble);
    S(rx - rw / 2, rx + rw / 2, ry, ry + rh, zBack - t / 2, zBack + t / 2, 'restroom_wall', false);
    for (const sx of [-1, 1]) {
      const wx = rx + sx * (rw / 2 - t / 2);
      I(t, rh, rd, wx, ry + rh / 2, rz, darkMarble);
      S(wx - t / 2, wx + t / 2, ry, ry + rh, rz - rd / 2, rz + rd / 2, 'restroom_wall', false);
      const fx = rx + sx * (doorW / 2 + wingW / 2);
      I(wingW, rh, t, fx, ry + rh / 2, zFront, darkMarble);
      S(fx - wingW / 2, fx + wingW / 2, ry, ry + rh, zFront - t / 2, zFront + t / 2, 'restroom_wall', false);
    }
    I(doorW, rh - 2.6, t, rx, ry + 2.6 + (rh - 2.6) / 2, zFront, darkMarble);
    I(rw, 0.22, rd, rx, ry + rh + 0.11, rz, white);
    I(rw - 1.6, 0.08, 0.8, rx, ry + rh - 0.08, rz, glowMat);

    // Privacy baffle screen just inside entrance
    I(2.6, 2.3, 0.16, rx, ry + 1.15, zFront - frontDir * 1.45, tileMat);
    S(rx - 1.3, rx + 1.3, ry, ry + 2.3, zFront - frontDir * 1.53, zFront - frontDir * 1.37, 'restroom_baffle', false);

    neon(inn, tagLabel, rx, ry + rh - 0.55, zFront + frontDir * 0.22, '#0f172a', '#38bdf8', 5.8, 0.65,
      { ry: frontDir > 0 ? 0 : Math.PI });

    // Tile floor & back-wall vanity counter + backlit mirror + sinks
    I(rw - 0.6, 0.04, rd - 0.6, rx, ry + 0.02, rz, tileMat, { recv: true });
    const vanityZ = zBack + frontDir * 0.72;
    I(rw * 0.64, 0.85, 0.92, rx - rw * 0.14, ry + 0.425, vanityZ, topMat);
    I(rw * 0.62, 1.25, 0.08, rx - rw * 0.14, ry + 1.58, zBack + frontDir * 0.22, mirrorMat);
    I(rw * 0.62, 0.08, 0.12, rx - rw * 0.14, ry + 2.25, zBack + frontDir * 0.26, glowMat);
    S(rx - rw * 0.46, rx + rw * 0.18, ry, ry + 0.92, vanityZ - 0.48, vanityZ + 0.48, 'restroom_counter', true);

    const sinkCnt = Math.max(2, Math.floor((rw * 0.6) / 1.7));
    for (let s = 0; s < sinkCnt; s++) {
      const sx = (rx - rw * 0.36) + s * ((rw * 0.44) / Math.max(1, sinkCnt - 1));
      I(0.56, 0.10, 0.48, sx, ry + 0.88, vanityZ, chromeMat);
      I(0.08, 0.28, 0.20, sx, ry + 1.04, vanityZ - frontDir * 0.26, chromeMat);
    }

    // 3 individual partitioned toilet stalls along the east side wall
    const stallX = rx + rw / 2 - 1.55;
    for (let i = 0; i < 3; i++) {
      const stZ = rz - frontDir * (rd / 2 - 2.35 - i * 2.15);
      I(2.4, 2.0, 0.09, stallX + 0.1, ry + 1.32, stZ - frontDir * 1.05, tileMat);
      I(0.52, 0.46, 0.66, rx + rw / 2 - 0.72, ry + 0.23, stZ, white);
      I(0.48, 0.44, 0.24, rx + rw / 2 - 0.48, ry + 0.64, stZ, white);
      I(0.54, 0.06, 0.56, rx + rw / 2 - 0.72, ry + 0.48, stZ, deskMat);
    }

    // Wall hand dryers & waste receptacle
    I(0.32, 0.44, 0.26, rx - rw / 2 + 0.34, ry + 1.15, rz + frontDir * 0.8, chromeMat);
    I(0.42, 0.78, 0.42, rx - rw / 2 + 0.42, ry + 0.39, rz + frontDir * 1.9, aluDark);
  };

  addRestroomComplex(T1_CX + 19.5, 0.10, -112.0, 8.5, 12.0, 4.2, 'RESTROOMS  •  MEN & WOMEN');
  addRestroomComplex(T1_CX + 19.5, 0.10,  112.0, 8.5, 12.0, 4.2, 'RESTROOMS  •  MEN & WOMEN');

  const screenT = [], beltT = [], kioskBaseT = [], kioskScrT = [], scaleT = [];
  const ciPostT = [], ciBeltT = [];
  const airlines = ['AURA AIR', 'PACIFIC SKY', 'SUNWEST', 'APEX JET'];
  checkin.forEach((cz, i) => {
    I(5.0, 1.15, 16.0, 75.0, 0.575, cz, deskMat);
    I(5.3, 0.12, 16.3, 75.0, 1.21, cz, topMat);
    I(0.6, 1.9, 16.0, 77.8, 2.1, cz, deskMat);
    S(72.5, 77.5, 0, 1.27, cz - 8, cz + 8, 'checkin_counter', true);
    for (let k = -3; k <= 3; k++) {
      xform(screenT, 77.4, 2.35, cz + k * 2.2, 0.12, 0.85, 1.5);
      xform(beltT, 71.4, 0.42, cz + k * 2.2, 1.6, 0.5, 1.7);
      xform(scaleT, 71.4, 0.15, cz + k * 2.2 + 0.95, 0.95, 0.08, 0.95);
    }
    I(6.0, 0.12, 1.2, 75.0, 3.6, cz, brandMat);
    I(0.36, 0.72, 14.0, 77.6, 4.35, cz, i % 3 === 0 ? liveryBlue : (i % 3 === 1 ? liveryNavy : liveryCrimson));
    neon(inn, `${airlines[i % airlines.length]}  •  ${cz < 0 ? 'A' : 'B'}${i + 1}`, 75.0, 3.05, cz, '#0b1220', '#38bdf8', 5.4, 0.62);
    // Self-service check-in kiosks facing the lobby doors
    for (let k = -1; k <= 1; k++) {
      const kz = cz + k * 2.2;
      xform(kioskBaseT, 67.4, 0.82, kz, 0.55, 1.48, 0.62);
      xform(kioskScrT, 67.08, 1.32, kz, 0.06, 0.52, 0.44, 0, 0, 0.25);
    }
    S(67.1, 67.7, 0, 1.56, cz - 2.6, cz + 2.6, 'checkin_kiosk', true);
    // Retractable tensa-barrier queue lane ahead of check-in desks
    for (const qz of [-6.0, 6.0]) {
      xform(ciPostT, 69.5, 0.55, cz + qz, 0.08, 0.98, 0.08);
      xform(ciPostT, 71.6, 0.55, cz + qz, 0.08, 0.98, 0.08);
      xform(ciBeltT, 70.55, 0.86, cz + qz, 2.1, 0.09, 0.03);
    }
  });
  flushInstances(inn, UNIT_BOX, own(makeMat(0x22d3ee, { emissive: 0x0891b2, emissiveIntensity: 0.8 })), screenT);
  flushInstances(inn, UNIT_BOX, beltMat, beltT, { recv: true });
  flushInstances(inn, UNIT_BOX, chromeMat, scaleT, { recv: true });
  flushInstances(inn, UNIT_BOX, aluDark, kioskBaseT, { cast: true });
  flushInstances(inn, UNIT_BOX, cyanGlow, kioskScrT);
  flushInstances(inn, UNIT_BOX, ribMat, ciPostT);
  flushInstances(inn, UNIT_BOX, tensaBlue, ciBeltT);
  neon(inn, 'CHECK-IN  •  DESKS 1–42', 75.0, 5.6, 0, '#0b1220', '#38bdf8', 13.0, 1.0);

  // Terminal Directory & Wayfinding Map Totem near central entrance
  {
    const mapTex = makeAirportTex(512, 768, (c, w, h) => {
      c.fillStyle = '#0b1220'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#0284c7'; c.fillRect(0, 0, w, 92);
      c.fillStyle = '#facc15'; c.font = 'bold 34px Oswald, Arial, sans-serif';
      c.textAlign = 'center'; c.fillText('TERMINAL 1 MAP', w / 2, 60);
      c.fillStyle = '#1e293b'; c.fillRect(46, 130, 420, 470);
      c.fillStyle = '#38bdf8'; c.fillRect(72, 160, 84, 410);
      c.fillStyle = '#f8fafc'; c.font = 'bold 20px Arial, sans-serif';
      c.fillText('CHECK-IN', 114, 370);
      c.fillStyle = '#16a34a'; c.fillRect(190, 290, 74, 150);
      c.fillStyle = '#ffffff'; c.fillText('TSA', 227, 370);
      c.fillStyle = '#facc15'; c.fillRect(298, 160, 140, 410);
      c.fillStyle = '#090d14';
      c.fillText('GATE 1', 368, 210); c.fillText('GATE 2', 368, 305);
      c.fillText('GATE 3', 368, 415); c.fillText('GATE 4', 368, 520);
      c.fillStyle = '#a78bfa'; c.fillRect(72, 632, 368, 72);
      c.fillStyle = '#090d14'; c.fillText('BAGGAGE CLAIM  •  SOUTH HALL', 256, 676);
    });
    const mMat = signTexMat(mapTex, 0.52);
    I(0.45, 2.5, 1.55, 64.5, 1.45, 0.0, [mMat, mMat, aluDark, aluDark, aluDark, aluDark]);
    I(0.75, 0.20, 1.75, 64.5, 0.20, 0.0, ribMat);
    S(64.1, 64.9, 0.1, 2.7, -0.9, 0.9, 'map_totem', false);
  }

  // Luggage cart corrals inside lobby
  for (const cz of [-14.0, 98.0]) {
    I(1.8, 0.06, 4.4, 62.5, 0.13, cz, ribMat);
    for (const s of [-1, 1]) I(1.7, 0.85, 0.08, 62.5, 0.55, cz + s * 2.15, chromeMat);
    for (let k = -1; k <= 1; k++) {
      I(1.0, 0.10, 0.72, 62.5, 0.24, cz + k * 1.15, aluDark);
      I(0.08, 0.95, 0.72, 62.95, 0.68, cz + k * 1.15, chromeMat);
    }
    S(61.6, 63.4, 0.1, 1.1, cz - 2.2, cz + 2.2, 'cart_corral', true);
  }

  const board = makeDeparturesBoard(row.flights || {}, row.id);
  const boardMat = own(new THREE.MeshStandardMaterial({
    map: board.tex, emissiveMap: board.tex, emissive: 0xffffff, emissiveIntensity: 0.92, roughness: 0.28
  }));
  const faces = [boardMat, boardMat, aluDark, aluDark, aluDark, aluDark];
  I(0.5, 10.0, 16.0, 82.0, 9.8, 0, faces, { name: 'Departures board' });
  I(0.68, 0.42, 16.5, 82.0, 14.95, 0, aluDark);
  I(0.68, 0.42, 16.5, 82.0, 4.65, 0, aluDark);
  I(0.5, 7.5, 12.0, 96.0, 8.8, 0, faces);
  I(0.68, 0.36, 12.5, 96.0, 12.7, 0, aluDark);
  I(0.68, 0.36, 12.5, 96.0, 4.9, 0, aluDark);
  for (const bx of [82.0, 96.0]) {
    for (const s of [-1, 1]) I(0.16, 9.0, 0.16, bx, 18.0, s * 5.5, ribMat);
  }

  const secLo = security[0] - 6, secHi = security[security.length - 1] + 6;
  for (const [a, b] of [[-HL + 0.5, secLo], [secHi, HL - 0.5]]) {
    I(0.6, 6.2, b - a, 88.0, 3.1, (a + b) / 2, own(makeMat(0xe2e8f0, { texType: 'siding', repeatX: 2, repeatY: 24 })));
    S(87.7, 88.3, 0, 6.2, a, b, 'security_divider', false);
    I(0.2, 3.6, b - a - 1, 88.35, 4.1, (a + b) / 2, curtain, { order: 3 });
  }
  const xrayTex = makeAirportTex(256, 160, (c, w, h) => {
    c.fillStyle = '#081426'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#0284c7'; c.fillRect(28, 34, 96, 86);
    c.fillStyle = '#f97316'; c.fillRect(46, 52, 54, 42);
    c.fillStyle = '#22c55e'; c.fillRect(142, 42, 84, 72);
    c.strokeStyle = '#38bdf8'; c.lineWidth = 4; c.strokeRect(4, 4, w - 8, h - 8);
    c.fillStyle = '#f8fafc'; c.font = 'bold 14px monospace';
    c.fillText('TSA X-RAY SCAN', 14, 22);
  });
  const xrayMat = signTexMat(xrayTex, 0.78);
  const binMat = own(makeMat(0x64748b, { roughness: 0.7 }));
  const stanchT = [], secBeltT = [];
  security.forEach((lz, idx) => {
    for (const sx of [-1, 1]) {
      I(0.45, 3.0, 4.4, 88.0 + sx * 2.0, 1.5, lz, ribMat);
      S(88.0 + sx * 2.0 - 0.23, 88.0 + sx * 2.0 + 0.23, 0, 3.0, lz - 2.2, lz + 2.2, 'security_arch', false);
    }
    I(4.6, 0.35, 4.4, 88.0, 3.15, lz, ribMat);
    I(0.14, 0.14, 3.8, 86.0, 3.15, lz, idx === 0 ? beaconGreen : beaconBlue);
    // Millimeter-wave body scanner pod on alternating lanes
    if (idx === 1 || idx === 3) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 2.55, 16, 1, true, Math.PI * 0.25, Math.PI * 1.5), curtain);
      pod.position.set(88.0, 1.38, lz);
      pod.renderOrder = 3;
      inn.add(pod);
    }
    // X-ray tunnel with leaded flaps, roller exit table & dual scan monitors
    I(1.9, 0.85, 6.2, 85.0, 0.43, lz, beltMat);
    I(2.2, 1.35, 2.5, 85.0, 1.35, lz + 1.85, deskMat);
    I(1.85, 0.95, 0.14, 85.0, 1.16, lz + 0.56, rubberMat);
    I(1.85, 0.95, 0.14, 85.0, 1.16, lz + 3.14, rubberMat);
    I(0.12, 0.52, 0.82, 83.75, 1.92, lz + 1.85, [xrayMat, xrayMat, aluDark, aluDark, aluDark, aluDark]);
    I(0.12, 0.52, 0.82, 83.75, 1.92, lz + 0.85, [xrayMat, xrayMat, aluDark, aluDark, aluDark, aluDark]);
    S(84.0, 86.0, 0, 0.86, lz - 3.1, lz + 3.1, 'security_belt', true);
    const binT = [];
    for (let i = 0; i < 4; i++) xform(binT, 84.2, 0.95 + (i > 2 ? 0.24 : 0), lz - 2.3 + (i % 3) * 0.8, 1.3, 0.22, 0.6);
    flushInstances(inn, UNIT_BOX, binMat, binT);
    // Overhead lane indicator sign
    neon(inn, idx === 0 ? 'LANE 1 • TSA Pre✓' : `LANE ${idx + 1}`, 87.9, 4.15, lz,
      idx === 0 ? '#065f46' : '#0b1220', idx === 0 ? '#4ade80' : '#facc15', 3.4, 0.55);
    // Tensa-barrier queue lane stanchions connected by horizontal ribbons
    for (let qx = 79.8; qx <= 83.0; qx += 1.6) {
      xform(stanchT, qx, 0.55, lz + 5.8, 0.09, 0.98, 0.09);
    }
    xform(secBeltT, 81.4, 0.86, lz + 5.8, 3.2, 0.09, 0.03);
    // Airside re-composure bench & liquids bin
    I(0.65, 0.45, 2.8, 92.6, 0.32, lz, woodMat);
    I(0.50, 0.82, 0.50, 92.6, 0.51, lz + 2.0, aluDark);
    S(92.25, 92.95, 0.1, 0.56, lz - 1.4, lz + 1.4, 'sec_bench', true);
  });
  flushInstances(inn, UNIT_BOX, ribMat, stanchT);
  flushInstances(inn, UNIT_BOX, tensaBlue, secBeltT);
  neon(inn, 'SECURITY CHECKPOINT  →  GATES 1–4', 88.0, 5.6, secLo - 2, '#065f46', '#f8fafc', 12.0, 0.9);

  const mz = HL - 10;
  I(14.0, 0.30, mz * 2, T1_W_X + 7.25, MEZZ - 0.15, 0, floorMat, { recv: true });
  S(T1_W_X + 0.25, T1_W_X + 14.25, MEZZ - 0.30, MEZZ, -mz, mz, 'mezzanine_deck', true);

  for (const [a, b] of [[-mz, -46], [-34, 34], [46, mz]]) {
    I(0.16, 1.15, b - a, T1_W_X + 14.15, MEZZ + 0.575, (a + b) / 2, ribMat);
    I(0.10, 0.95, b - a - 0.4, T1_W_X + 14.15, MEZZ + 0.55, (a + b) / 2, curtain, { order: 3 });
    S(T1_W_X + 14.0, T1_W_X + 14.25, MEZZ, MEZZ + 1.15, a, b, 'mezz_rail', true);
  }
  const stairMat = own(makeMat(0xd8dee6, { texType: 'concrete', repeatX: 2, repeatY: 1 }));
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 16; i++) {
      const sy = 0.10 + i * 0.38125;
      const sz = dir * (45.5 - i * 0.65);
      I(4.4, 0.38125, 0.65, T1_W_X + 11.0, sy + 0.1906, sz, stairMat, { recv: true });
      S(T1_W_X + 8.8, T1_W_X + 13.2, sy, sy + 0.38125, sz - 0.325, sz + 0.325, 'mezz_stair', true);
    }
  }
  for (const tz of [-92, -72, -22, 22, 72, 92]) {
    I(1.6, 0.08, 1.6, T1_W_X + 6.5, MEZZ + 0.78, tz, woodMat);
    I(0.16, 0.74, 0.16, T1_W_X + 6.5, MEZZ + 0.37, tz, ribMat);
    for (const s of [-1, 1]) {
      I(0.9, 0.45, 0.9, T1_W_X + 6.5 + s * 1.7, MEZZ + 0.23, tz, seatMat);
      I(0.9, 0.55, 0.16, T1_W_X + 6.5 + s * 1.7, MEZZ + 0.72, tz + 0.4, seatMat);
    }
  }
  I(3.0, 1.1, 14.0, T1_W_X + 3.0, MEZZ + 0.55, 0, woodMat);
  I(3.3, 0.12, 14.3, T1_W_X + 3.0, MEZZ + 1.16, 0, topMat);
  S(T1_W_X + 1.5, T1_W_X + 4.5, MEZZ, MEZZ + 1.22, -7, 7, 'mezz_bar', true);
  neon(inn, 'SKY DECK  •  BAR & GRILL  •  SKYBRIDGES', T1_W_X + 7.5, MEZZ + 3.2, 0, '#1c1917', '#fcd34d', 12.0, 0.85);

  I(10.0, 3.4, 15.0, 99.0, 1.7, -108, own(makeMat(0x7f1d1d, { texType: 'wood', repeatX: 3, repeatY: 2 })));
  I(10.4, 0.25, 15.4, 99.0, 3.5, -108, topMat);
  S(94.0, 104.0, 0, 3.4, -115.5, -100.5, 'duty_free', false);
  neon(inn, 'DUTY FREE', 99.0, 4.4, -115.8, '#0b1220', '#facc15', 7.5, 0.85);
  for (let sz = -113; sz <= -103; sz += 3.5) {
    I(0.8, 2.2, 2.2, 95.5, 1.1, sz, glassDispMat);
    I(0.8, 2.2, 2.2, 102.5, 1.1, sz, glassDispMat);
  }
  I(3.5, 1.1, 1.2, 99.0, 0.55, -102.0, deskMat);
  I(0.6, 0.45, 0.5, 99.0, 1.325, -102.0, cyanGlow);

  I(3.6, 1.1, 3.6, 99.0, 0.55, 108, woodMat);
  I(4.0, 0.2, 4.0, 99.0, 1.2, 108, topMat);
  S(97.2, 100.8, 0, 1.3, 106.2, 109.8, 'cafe_kiosk', true);
  neon(inn, 'SKY BEANS COFFEE', 99.0, 2.7, 106.0, '#1c1917', '#fcd34d', 5.2, 0.7);
  I(1.4, 0.85, 0.8, 98.2, 1.625, 108.0, chromeMat);
  I(0.4, 1.2, 2.8, 100.6, 2.1, 108.0, deskMat);
  neon(inn, 'MENU  •  ESPRESSO  PASTRY', 100.8, 2.1, 108.0, '#1c1917', '#38bdf8', 2.6, 0.45, { ry: Math.PI / 2 });

  for (const tz of [-60, 0, 60]) {
    for (const dz of [-6, 6]) {
      I(1.5, 0.08, 1.5, 98.0, 0.76, tz + dz, woodMat);
      I(0.16, 0.72, 0.16, 98.0, 0.36, tz + dz, ribMat);
      for (const s of [-1, 1]) I(0.85, 0.45, 0.85, 98.0, 0.23, tz + dz + s * 1.6, seatMat);
    }
  }
  // Concourse moving walkways / travelators (walkable flush deck + glass rails)
  for (const [tz0, tz1] of [[-78.0, -34.0], [34.0, 78.0]]) {
    const tl = tz1 - tz0, tcz = (tz0 + tz1) / 2;
    I(2.6, 0.08, tl, 103.5, 0.14, tcz, ribMat, { recv: true });
    I(1.9, 0.04, tl - 1.6, 103.5, 0.18, tcz, aluDark, { recv: true });
    for (const tzEnd of [tz0 + 0.5, tz1 - 0.5]) I(1.95, 0.04, 0.75, 103.5, 0.19, tzEnd, safetyYellow);
    for (const sx of [-1.25, 1.25]) {
      I(0.08, 0.95, tl, 103.5 + sx, 0.62, tcz, curtain, { order: 3 });
      I(0.14, 0.09, tl, 103.5 + sx, 1.12, tcz, rubberMat);
    }
  }
  // Indoor stainless planters, hydration stations & 3-stream sorting bins
  const inPalmT = [], inTrunkT = [];
  for (const pz of [-78.0, -18.0, 18.0, 78.0]) {
    I(1.8, 0.72, 1.8, 93.8, 0.46, pz, ribMat, { recv: true });
    I(1.5, 0.12, 1.5, 93.8, 0.80, pz, planterSoil);
    xform(inTrunkT, 93.8, 2.25, pz, 0.22, 2.9, 0.22);
    xform(inPalmT, 93.8, 3.65, pz, 0.48, 0.48, 0.48, 0, pz * 0.2, 0);
    // 3-stream waste/recycle/compost station
    I(0.55, 0.92, 0.55, 94.0, 0.56, pz + 3.0, aluDark);
    I(0.55, 0.92, 0.55, 94.0, 0.56, pz + 3.6, liveryBlue);
    I(0.55, 0.92, 0.55, 94.0, 0.56, pz + 4.2, safetyGreen);
    // Water bottle refill station
    I(0.45, 1.45, 0.65, 93.2, 0.82, pz - 2.8, chromeMat);
    I(0.12, 0.22, 0.36, 93.46, 1.15, pz - 2.8, cyanGlow);
  }
  flushInstances(inn, new THREE.CylinderGeometry(0.18, 0.28, 1, 8), barkMat, inTrunkT, { cast: true });
  flushInstances(inn, palmCrownGeo, foliageMat, inPalmT, { cast: true });

  // Concourse wayfinding strip guiding passengers between gates
  for (const gz of [-90, -30, 30, 90]) {
    I(12.0, 0.02, 0.26, 113.5, 0.115, gz, paintBlue);
  }
  neon(inn, '←  GATES 1–2   •   GATES 3–4  →', 112.0, 4.9, 0, '#0b1220', '#facc15', 10.5, 0.75);

  const loungeT = [], backT = [], armT = [], legT = [];
  for (const gz of [-96, -36, 24, 84]) {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
      const sz = gz + r * 3.0 + c * 1.05;
      xform(loungeT, 109.0, 0.48, sz, 3.4, 0.16, 0.72);
      xform(backT, 109.0, 0.86, sz + 0.34, 3.4, 0.58, 0.14);
      xform(legT, 109.0, 0.26, sz, 3.1, 0.34, 0.16);
      for (const ax of [-1.62, -0.54, 0.54, 1.62]) xform(armT, 109.0 + ax, 0.66, sz, 0.08, 0.08, 0.58);
    }
    I(0.45, 0.95, 0.45, 106.7, 0.58, gz + 4.5, aluDark);
    I(0.48, 0.14, 0.48, 106.7, 0.96, gz + 4.5, cyanGlow);
    S(107.3, 110.7, 0, 0.7, gz - 0.5, gz + 10.0, 'gate_seat', true);
  }
  flushInstances(inn, UNIT_BOX, seatMat, loungeT, { recv: true });
  flushInstances(inn, UNIT_BOX, seatMat, backT);
  flushInstances(inn, UNIT_BOX, ribMat, legT);
  flushInstances(inn, UNIT_BOX, aluDark, armT);

  I(0.4, 5.2, 24.0, T1_W_X + 17.0, 2.6, 116.0, curtain, { order: 3 });
  I(16.5, 5.2, 0.4, T1_W_X + 8.75, 2.6, 104.0, curtain, { order: 3 });
  // Stationary carousel stainless apron skirt & glowing cap ring
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(4.3, 4.9, 0.48, 28), ribMat);
  skirt.position.set(T1_W_X + 8.0, 0.30, 114.0);
  inn.add(skirt);
  const cGlow = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.10, 22), cyanGlow);
  cGlow.position.set(T1_W_X + 8.0, 0.94, 114.0);
  inn.add(cGlow);

  // Rotating carousel belt + detailed hardshell luggage with telescoping handles
  const carousel = new THREE.Group();
  carousel.position.set(T1_W_X + 8.0, 0.55, 114.0);
  carousel.add(new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 0.44, 24), beltMat));
  carousel.add(new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.68, 18), ribMat));
  I(2.4, 0.65, 12.0, T1_W_X + 8.0, 0.55, 124.5, beltMat);
  I(3.2, 3.2, 0.5, T1_W_X + 8.0, 1.6, 131.6, deskMat);
  const bagCols = [0xef4444, 0x2563eb, 0x16a34a, 0xf59e0b, 0x64748b, 0x7c3aed];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const bx = Math.cos(a) * (2.65 + (i % 2) * 0.65), bz = Math.sin(a) * (2.65 + (i % 2) * 0.65);
    const bagG = new THREE.Group();
    bagG.position.set(bx, 0.48, bz);
    bagG.rotation.y = a + (i % 3) * 0.25;
    makeBox(bagG, 0.88, 0.56, 0.40, 0, 0, 0, own(makeMat(bagCols[i % bagCols.length], { roughness: 0.55, clearcoat: 0.35 })));
    makeBox(bagG, 0.90, 0.08, 0.42, 0, 0.02, 0, aluDark);
    makeBox(bagG, 0.22, 0.05, 0.14, 0, 0.30, 0, chromeMat);
    makeBox(bagG, 0.18, 0.06, 0.22, 0.46, 0.0, 0, chromeMat);
    carousel.add(bagG);
  }
  inn.add(carousel);
  S(T1_W_X + 3.8, T1_W_X + 12.2, 0, 0.8, 109.8, 118.2, 'baggage_carousel', true);
  // Overhead Arrivals display screen above Baggage Claim
  const arrTex = makeAirportTex(512, 160, (c, w, h) => {
    c.fillStyle = '#090d14'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#a78bfa'; c.fillRect(0, 0, w, 46);
    c.fillStyle = '#090d14'; c.font = 'bold 28px Oswald, Arial, sans-serif';
    c.fillText('CAROUSEL 1  •  ARRIVALS', 18, 34);
    c.fillStyle = '#f8fafc'; c.font = 'bold 22px Oswald, Arial, sans-serif';
    c.fillText('AU 412  SUNNYVALE   •   ON BELT', 18, 92);
    c.fillStyle = '#38bdf8';
    c.fillText('PS 208  PALM BAY    •   UNLOADING', 18, 134);
  });
  const arrMat = signTexMat(arrTex, 0.82);
  I(0.32, 1.5, 4.8, T1_W_X + 8.0, 3.6, 114.0, [arrMat, arrMat, aluDark, aluDark, aluDark, aluDark]);
  neon(inn, 'BAGGAGE CLAIM  •  CAROUSELS 1–2', T1_W_X + 8.0, 4.5, 104.2, '#0b1220', '#a78bfa', 8.5, 0.85);
  neon(inn, '←  TAXI / RIDESHARE / GROUND EXIT', T1_W_X + 2.5, 3.6, 104.2, '#065f46', '#facc15', 5.2, 0.52);

  const ceilT = [];
  for (let z = -HL + 10; z <= HL - 10; z += 10) {
    for (const lx of [70, 90, 110]) xform(ceilT, lx, TOP - 1.2, z, 7.5, 0.14, 0.8);
  }
  flushInstances(inn, UNIT_BOX, glowMat, ceilT);

  IB(g, 72.0, 0.04, 300.0, 156.0, -0.02, 0, apronMat, { recv: true, name: 'LAX Airfield Apron' });
  S(120.0, 192.0, -0.20, 0.0, -150.0, 150.0, 'lax_apron', true);

  for (const gt of gates) {
    const POD_X = T1_E_X + 6.0;        
    const pod = new THREE.Group();
    pod.position.set(POD_X, 0, gt.z);
    pod.userData.studioName = `Gate ${gt.n} hold-room`;
    g.add(pod);
    const P = (w, h, d, x, y, z, m, o) => IB(pod, w, h, d, x, y, z, m, o);
    const PS = (x0, x1, y0, y1, z0, z1, tag, climb) =>
      S(POD_X + x0, POD_X + x1, y0, y1, gt.z + z0, gt.z + z1, tag, climb);

    P(12.0, 0.30, 28.0, 0, -0.15, 0, floorMat, { recv: true });
    PS(-6.0, 6.0, -0.30, 0.10, -14.0, 14.0, 'gate_pod_floor', true);
    for (const s of [-1, 1]) {
      P(12.0, 8.2, 0.5, 0, 4.1, s * 14.0, white);
      PS(-6.0, 6.0, 0, 8.2, s * 14.0 - 0.25, s * 14.0 + 0.25, 'gate_pod_wall', false);
    }
    P(0.4, 8.2, 13.5, 6.0, 4.1, -7.25, curtain, { order: 3 });
    P(0.4, 8.2, 9.5,  6.0, 4.1,  9.25, curtain, { order: 3 });
    P(0.4, 3.2, 5.0,  6.0, 6.6,  2.0,  curtain, { order: 3 });
    PS(5.8, 6.2, 0, 8.2, -14.0, -0.5, 'gate_pod_glass', false);
    PS(5.8, 6.2, 0, 8.2,  4.5, 14.0, 'gate_pod_glass', false);

    P(12.8, 0.5, 29.0, 0, 8.45, 0, shellMat, { cast: true });
    P(3.0, 0.12, 22.0, 0, 8.12, 0, glowMat);
    PS(-6.4, 6.4, 8.2, 8.7, -14.5, 14.5, 'gate_pod_roof', true);

    const gateInfo = {
      1: ['AURA AIR • AU 214', 'AURA HILLS', 'BOARDING  •  14:40', '#4ade80'],
      2: ['PACIFIC SKY • PS 308', 'PALM BAY', 'FINAL CALL  •  14:35', '#facc15'],
      3: ['OPEN STAND', 'STANDBY', 'NEXT FLIGHT  •  16:10', '#38bdf8'],
      4: ['SUNWEST • SW 519', 'REDROCK', 'ON TIME  •  15:05', '#facc15']
    }[gt.n] || ['AURA AIR', 'DESTINATION', 'ON TIME', '#facc15'];
    P(2.2, 1.15, 1.2, 2.8, 0.575, -6.0, deskMat);
    P(2.4, 0.1, 1.4, 2.8, 1.2, -6.0, topMat);
    PS(1.7, 3.9, 0, 1.25, -6.6, -5.4, 'gate_desk', true);
    // Digital Gate Display Board
    const gBoardTex = makeAirportTex(512, 224, (c, w, h) => {
      c.fillStyle = '#090d14'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#0284c7'; c.fillRect(0, 0, w, 62);
      c.fillStyle = '#facc15'; c.font = 'bold 40px Oswald, Arial, sans-serif';
      c.fillText(`GATE ${gt.n}   •   ${gateInfo[0]}`, 18, 46);
      c.fillStyle = '#f8fafc'; c.font = 'bold 44px Oswald, Arial, sans-serif';
      c.fillText(gateInfo[1], 18, 130);
      c.fillStyle = gateInfo[3]; c.font = 'bold 28px Oswald, Arial, sans-serif';
      c.fillText(gateInfo[2], 18, 188);
    });
    const gBoardMat = signTexMat(gBoardTex, 0.85);
    P(3.8, 1.65, 0.22, 2.8, 3.65, -6.0, [aluDark, aluDark, aluDark, aluDark, gBoardMat, gBoardMat]);
    // Boarding-pass scanner pedestal & Group 1-5 lane stanchions
    P(0.45, 1.05, 0.45, 4.45, 0.525, -4.6, aluDark);
    P(0.32, 0.08, 0.32, 4.45, 1.09, -4.6, beaconGreen);
    P(0.08, 0.96, 0.08, 1.2, 0.48, -9.2, ribMat);
    P(0.08, 0.96, 0.08, 3.6, 0.48, -9.2, ribMat);
    P(2.4, 0.08, 0.03, 2.4, 0.84, -9.2, tensaBlue);

    const gSeatT = [], gBkT = [], gLegT = [], gArmT = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
      const sz = 2.0 + r * 3.0 + c * 1.0;
      xform(gSeatT, -2.4, 0.48, sz, 3.0, 0.16, 0.72);
      xform(gBkT, -2.4, 0.86, sz + 0.34, 3.0, 0.58, 0.14);
      xform(gLegT, -2.4, 0.26, sz, 2.8, 0.34, 0.16);
      for (const ax of [-1.42, 0, 1.42]) xform(gArmT, -2.4 + ax, 0.66, sz, 0.08, 0.08, 0.56);
    }
    flushInstances(pod, UNIT_BOX, seatMat, gSeatT, { recv: true });
    flushInstances(pod, UNIT_BOX, seatMat, gBkT);
    flushInstances(pod, UNIT_BOX, ribMat, gLegT);
    flushInstances(pod, UNIT_BOX, aluDark, gArmT);

    for (let i = 0; i < 6; i++) {
      const sy = 0.10 + i * 0.36, sz = -8.0 + i * 1.0;
      P(4.6, 0.36, 1.0, 0.8, sy + 0.18, sz, stairMat, { recv: true });
      PS(-1.5, 3.1, sy, sy + 0.36, sz - 0.5, sz + 0.5, 'bridge_stair', true);
    }
    P(9.2, 0.30, 7.0, 1.4, DECK - 0.15, 1.5, floorMat, { recv: true });
    PS(-3.2, 6.0, DECK - 0.30, DECK, -2.0, 5.0, 'bridge_landing', true);
    P(0.16, 1.1, 7.0, -3.1, DECK + 0.55, 1.5, ribMat);

    // Telescoping Passenger Boarding Bridge with structural ribs, wheel bogie & docking cab
    const rotX = POD_X + 6.0, bz = gt.z + 2.0;
    const rot = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 3.3, 16), shellMat);
    rot.position.set(rotX, DECK + 1.65, bz); rot.castShadow = true; g.add(rot);
    const BL = 10.5, bridgeMidX = rotX + BL / 2;
    IB(g, BL, 0.24, 3.6, bridgeMidX, DECK - 0.12, bz, topMat, { recv: true });
    S(rotX, rotX + BL, DECK - 0.24, DECK, bz - 1.8, bz + 1.8, 'bridge_deck', true);
    IB(g, BL + 0.4, 0.22, 4.0, bridgeMidX, DECK + 2.75, bz, shellMat, { cast: true });
    IB(g, BL, 0.22, 3.8, bridgeMidX, DECK - 0.34, bz, aluDark);
    for (const s of [-1, 1]) {
      IB(g, BL, 2.6, 0.14, bridgeMidX, DECK + 1.35, bz + s * 1.85, curtain, { order: 3 });
      for (let rx = rotX + 2.2; rx < rotX + BL; rx += 2.2) {
        IB(g, 0.14, 2.8, 0.18, rx, DECK + 1.35, bz + s * 1.90, ribMat);
      }
      S(rotX, rotX + BL, DECK, DECK + 2.6, bz + s * 1.85 - 0.09, bz + s * 1.85 + 0.09, 'bridge_glass', false);
    }
    // Dual hydraulic lift columns + steel bogie wheel truck
    const legX = rotX + BL - 2.6;
    for (const s of [-1.2, 1.2]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, DECK - 0.55, 10), ribMat);
      leg.position.set(legX, (DECK - 0.55) / 2 + 0.55, bz + s); g.add(leg);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.38, 12), tyreMat);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(legX, 0.56, bz + s);
      g.add(wheel);
    }
    IB(g, 1.0, 0.42, 3.2, legX, 0.65, bz, safetyYellow);
    // Exterior boarding cab extension & corrugated rubber bellows (docked at Gates 1, 2, 4)
    if (gt.n !== 3) {
      IB(g, 6.8, 2.85, 2.2, 145.9, DECK + 1.35, gt.z + 3.1, shellMat, { cast: true });
      IB(g, 6.8, 0.32, 2.4, 145.9, DECK + 2.86, gt.z + 3.1, brandMat);
      IB(g, 2.1, 2.45, 0.55, 148.4, DECK + 1.22, gt.z + 2.12, rubberMat);
    } else {
      IB(g, 0.6, 2.9, 3.8, rotX + BL - 0.2, DECK + 1.35, bz, deskMat);
      const parkBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), beaconAmber);
      parkBeacon.position.set(rotX + BL - 0.2, DECK + 3.05, bz);
      g.add(parkBeacon);
    }

    enterableZones.push({
      minX: TX + POD_X - 5.5, maxX: TX + POD_X + 5.5, minZ: TZ + gt.z - 13.5, maxZ: TZ + gt.z + 13.5,
      name: `LAX GATE ${gt.n} HOLD-ROOM`
    });
    mapShapes.push({ x: TX + POD_X, z: TZ + gt.z, w: 12, d: 28, color: '#e2e8f0', border: '#facc15', enterable: true });
  }

  // Apron stand markings, ERA safety boxes, gate stencils & taxiway edge double lines
  const leadT = [], eraT = [], coneT = [];
  for (const gt of gates) {
    for (let x = 144; x <= 182; x += 5) xform(leadT, x, 0.012, gt.z, 3.2, 0.02, 0.32);
    xform(leadT, 147.2, 0.015, gt.z, 0.45, 0.02, 5.2); // nose-gear stop bar
    xform(eraT, 160.5, 0.012, gt.z - 17.5, 36.0, 0.02, 0.28);
    xform(eraT, 160.5, 0.012, gt.z + 17.5, 36.0, 0.02, 0.28);
    xform(eraT, 142.6, 0.012, gt.z, 0.28, 0.02, 35.0);
    xform(eraT, 178.4, 0.012, gt.z, 0.28, 0.02, 35.0);
    // Painted apron gate number decal
    const stTex = makeAirportTex(256, 128, (c, w, h) => {
      c.fillStyle = 'rgba(0,0,0,0)'; c.clearRect(0, 0, w, h);
      c.fillStyle = '#facc15'; c.fillRect(10, 12, w - 20, h - 24);
      c.fillStyle = '#0f172a'; c.font = 'bold 58px Oswald, Arial, sans-serif';
      c.textAlign = 'center'; c.fillText(`GATE ${gt.n}`, w / 2, 86);
    });
    const stDec = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 2.8), decalMat(stTex));
    stDec.rotation.x = -Math.PI / 2;
    stDec.rotation.z = Math.PI / 2;
    stDec.position.set(182.2, 0.02, gt.z);
    g.add(stDec);
    // Wingtip & nose safety cones
    for (const [cx, cz] of [[162.5, gt.z - 15.8], [162.5, gt.z + 15.8], [144.8, gt.z - 3.2]]) {
      xform(coneT, cx, 0.34, cz, 0.42, 0.68, 0.42);
    }
  }
  xform(leadT, 187.8, 0.012, 0, 0.28, 0.02, 292.0);
  xform(leadT, 188.4, 0.012, 0, 0.28, 0.02, 292.0);
  flushInstances(g, UNIT_BOX, paintYellow, leadT);
  flushInstances(g, UNIT_BOX, paintRed, eraT);
  flushInstances(g, new THREE.ConeGeometry(0.5, 1, 8), hazardOrange, coneT);

  // Blue omnidirectional taxiway edge lights along east apron boundary
  for (let z = -140; z <= 140; z += 18) {
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.55, 6), safetyYellow);
    stalk.position.set(189.6, 0.275, z);
    g.add(stalk);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), beaconBlue);
    bulb.position.set(189.6, 0.62, z);
    g.add(bulb);
  }
  // Airfield guidance sign (yellow/black ICAO style)
  {
    const taxiTex = makeAirportTex(512, 128, (c, w, h) => {
      c.fillStyle = '#facc15'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#0f172a'; c.lineWidth = 10; c.strokeRect(5, 5, w - 10, h - 10);
      c.fillStyle = '#0f172a'; c.font = 'bold 54px Oswald, Arial, sans-serif';
      c.textAlign = 'center'; c.fillText('←  A  •  GATES 1–4  →', w / 2, 86);
    });
    const tMat = signTexMat(taxiTex, 0.58);
    IB(g, 0.36, 1.05, 4.4, 186.6, 0.68, 0.0, [tMat, tMat, aluDark, aluDark, aluDark, aluDark]);
  }

  // 3 Parked narrowbody commercial airliners (Gates 1, 2 & 4; Gate 3 kept open)
  {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.lineTo(7.6, 0);
    wingShape.lineTo(12.2, 16.5);
    wingShape.lineTo(8.8, 16.5);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.26, bevelEnabled: false });

    const wingShapeR = new THREE.Shape();
    wingShapeR.moveTo(0, 0);
    wingShapeR.lineTo(7.6, 0);
    wingShapeR.lineTo(12.2, -16.5);
    wingShapeR.lineTo(8.8, -16.5);
    wingShapeR.closePath();
    const wingGeoR = new THREE.ExtrudeGeometry(wingShapeR, { depth: 0.26, bevelEnabled: false });

    const stabShape = new THREE.Shape();
    stabShape.moveTo(0, 0);
    stabShape.lineTo(3.4, 0);
    stabShape.lineTo(5.2, 5.8);
    stabShape.lineTo(3.2, 5.8);
    stabShape.closePath();
    const stabGeo = new THREE.ExtrudeGeometry(stabShape, { depth: 0.16, bevelEnabled: false });

    const stabShapeR = new THREE.Shape();
    stabShapeR.moveTo(0, 0);
    stabShapeR.lineTo(3.4, 0);
    stabShapeR.lineTo(5.2, -5.8);
    stabShapeR.lineTo(3.2, -5.8);
    stabShapeR.closePath();
    const stabGeoR = new THREE.ExtrudeGeometry(stabShapeR, { depth: 0.16, bevelEnabled: false });

    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(5.2, 0);
    finShape.lineTo(6.8, 5.8);
    finShape.lineTo(3.8, 5.8);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.28, bevelEnabled: false });

    const buildAirliner = (az, primaryMat, accentMat) => {
      const jet = new THREE.Group();
      jet.position.set(0, 0, az);
      const fy = 3.22, fr = 1.92;
      // Cylindrical fuselage (x = 147.2 .. 171.6)
      const body = new THREE.Mesh(new THREE.CylinderGeometry(fr, fr, 24.4, 24), planeWhite);
      body.rotation.z = Math.PI / 2;
      body.position.set(159.4, fy, 0);
      body.castShadow = body.receiveShadow = true;
      jet.add(body);
      // Nose radome cone pointing -X (143.2 .. 147.2)
      const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.28, fr, 4.0, 20), planeWhite);
      nose.rotation.z = Math.PI / 2;
      nose.position.set(145.2, fy, 0);
      nose.castShadow = true;
      jet.add(nose);
      const radome = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), aluDark);
      radome.position.set(143.18, fy, 0);
      jet.add(radome);
      // Cockpit wrap-around dark glass windshield
      const cockpit = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.48, 0.85, 16, 1, false, Math.PI * 0.55, Math.PI * 0.90), glassDark);
      cockpit.rotation.z = Math.PI / 2;
      cockpit.rotation.x = Math.PI;
      cockpit.position.set(145.8, fy + 0.56, 0);
      jet.add(cockpit);
      // Tail cone tapering +X (171.6 .. 178.0)
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(fr, 0.30, 6.4, 20), primaryMat);
      tail.rotation.z = Math.PI / 2;
      tail.position.set(174.8, fy + 0.12, 0);
      tail.castShadow = true;
      jet.add(tail);
      // Cheatline livery stripe & window rows along both sides
      for (const s of [-1, 1]) {
        IB(g, 24.0, 0.34, 0.10, 159.4, fy - 0.18, az + s * (fr - 0.02), accentMat);
        for (let wx = 149.8; wx <= 169.4; wx += 1.05) {
          IB(g, 0.32, 0.42, 0.08, wx, fy + 0.38, az + s * (fr - 0.04), glassDark);
        }
      }
      // Swept main wings + winglets + navigation lights
      const wL = new THREE.Mesh(wingGeo, planeWhite);
      wL.rotation.x = Math.PI / 2;
      wL.position.set(154.2, fy - 0.55, 0);
      wL.castShadow = wL.receiveShadow = true;
      jet.add(wL);
      const wR = new THREE.Mesh(wingGeoR, planeWhite);
      wR.rotation.x = Math.PI / 2;
      wR.position.set(154.2, fy - 0.55, 0);
      wR.castShadow = wR.receiveShadow = true;
      jet.add(wR);
      for (const s of [-1, 1]) {
        IB(g, 2.2, 1.55, 0.16, 165.0, fy + 0.05, az + s * 16.5, primaryMat);
        const nav = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), s < 0 ? beaconRed : beaconGreen);
        nav.position.set(164.0, fy - 0.45, az + s * 16.55);
        jet.add(nav);
        // Pylon-mounted turbofan engine
        const ex = 156.8, ez = s * 5.2, ey = fy - 1.48;
        IB(g, 2.2, 0.72, 0.32, ex + 0.4, ey + 0.78, az + ez, ribMat);
        const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.80, 3.6, 18), primaryMat);
        cowl.rotation.z = Math.PI / 2;
        cowl.position.set(ex, ey, ez);
        cowl.castShadow = true;
        jet.add(cowl);
        const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.12, 16), aluDark);
        fan.rotation.z = Math.PI / 2;
        fan.position.set(ex - 1.78, ey, ez);
        jet.add(fan);
        const spin = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.48, 12), chromeMat);
        spin.rotation.z = Math.PI / 2;
        spin.position.set(ex - 1.92, ey, ez);
        jet.add(spin);
      }
      // Tail fin + horizontal stabilizers
      const fin = new THREE.Mesh(finGeo, primaryMat);
      fin.position.set(171.2, fy + 1.0, -0.14);
      fin.castShadow = true;
      jet.add(fin);
      IB(g, 1.1, 4.6, 0.32, 175.6, fy + 3.6, az, accentMat);
      const stL = new THREE.Mesh(stabGeo, planeWhite);
      stL.rotation.x = Math.PI / 2;
      stL.position.set(172.6, fy + 0.42, 0);
      jet.add(stL);
      const stR = new THREE.Mesh(stabGeoR, planeWhite);
      stR.rotation.x = Math.PI / 2;
      stR.position.set(172.6, fy + 0.42, 0);
      jet.add(stR);
      // Red top/belly anti-collision beacon
      const anti = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), beaconRed);
      anti.position.set(158.0, fy + fr + 0.08, 0);
      jet.add(anti);
      // Tricycle landing gear with dual rubber tires & struts
      for (const [gx, gz, wr, wOff] of [[147.2, 0, 0.38, 0.28], [160.2, -2.5, 0.52, 0.42], [160.2, 2.5, 0.52, 0.42]]) {
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, fy - 1.2 - wr, 8), ribMat);
        strut.position.set(gx, wr + (fy - 1.2 - wr) / 2, gz);
        jet.add(strut);
        for (const s of [-1, 1]) {
          const tyre = new THREE.Mesh(new THREE.CylinderGeometry(wr, wr, 0.26, 12), tyreMat);
          tyre.rotation.x = Math.PI / 2;
          tyre.position.set(gx, wr, gz + s * wOff);
          jet.add(tyre);
        }
      }
      g.add(jet);
      S(144.0, 177.0, 0.8, fy + fr, az - 1.9, az + 1.9, 'parked_airliner', false);
    };
    buildAirliner(-90.0, liveryBlue, liveryGold);
    buildAirliner(-30.0, liveryNavy, cyanGlow);
    buildAirliner( 90.0, liveryCrimson, liveryAmber);
  }

  // Ground Support Equipment (GSE): pushback tugs, baggage trains, belt loaders, fuel tanker, catering & GPU
  const addPushbackTug = (tx, tz) => {
    IB(g, 3.2, 1.05, 1.8, tx, 0.72, tz, safetyYellow, { cast: true });
    IB(g, 1.6, 0.65, 1.5, tx - 0.5, 1.48, tz, glassDark);
    IB(g, 3.0, 0.12, 0.18, tx + 2.8, 0.36, tz, ribMat); // towbar
    const bcn = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), beaconAmber);
    bcn.position.set(tx - 0.5, 1.88, tz); g.add(bcn);
    S(tx - 1.6, tx + 1.6, 0, 1.8, tz - 0.9, tz + 0.9, 'gse_tug', false);
  };
  addPushbackTug(142.8, -90.0);
  addPushbackTug(142.8, -30.0);
  addPushbackTug(152.0,  34.5); // staged on open Gate 3

  // Baggage tractor + 3 loaded luggage carts at Gates 1 & 4
  for (const [bx, bz] of [[168.0, -83.2], [168.0, 96.8]]) {
    IB(g, 2.4, 1.15, 1.35, bx, 0.75, bz, planeWhite, { cast: true });
    for (let c = 1; c <= 3; c++) {
      const cx = bx + c * 2.8;
      IB(g, 2.2, 0.25, 1.4, cx, 0.42, bz, aluDark);
      IB(g, 1.8, 0.78, 1.15, cx, 0.92, bz, c % 2 === 0 ? liveryBlue : liveryCrimson);
      IB(g, 1.2, 0.14, 0.14, cx - 1.4, 0.36, bz, ribMat);
    }
  }
  // Belt loaders angled up to aft cargo doors (Gates 1 & 4)
  for (const [lx, lz] of [[165.0, -86.4], [165.0, 93.6]]) {
    IB(g, 1.4, 0.95, 3.6, lx, 0.65, lz, safetyYellow, { cast: true });
    IB(g, 0.95, 0.22, 4.4, lx, 1.55, lz - (lz < 0 ? 0.5 : -0.5), beltMat, { rx: lz < 0 ? -0.35 : 0.35 });
  }
  // Jet-A fuel tanker truck at Gate 2
  {
    const fx = 156.5, fz = -21.0;
    IB(g, 2.3, 2.1, 2.2, fx - 3.6, 1.25, fz, planeWhite, { cast: true });
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 6.2, 16), ribMat);
    tank.rotation.z = Math.PI / 2;
    tank.position.set(fx + 0.8, 1.75, fz);
    tank.castShadow = true;
    g.add(tank);
    IB(g, 0.9, 0.55, 0.08, fx + 0.8, 1.75, fz + 1.18, safetyRed);
    IB(g, 8.2, 0.36, 2.2, fx - 0.6, 0.52, fz, aluDark);
    S(fx - 4.7, fx + 4.0, 0, 2.9, fz - 1.2, fz + 1.2, 'gse_fuel', false);
  }
  // Catering scissor-lift truck at Gate 1 starboard service door
  {
    const cx = 149.8, cz = -94.8;
    IB(g, 2.6, 1.6, 2.2, cx - 2.2, 1.0, cz, planeWhite, { cast: true });
    IB(g, 4.6, 2.2, 2.2, cx + 1.2, 2.9, cz, planeWhite, { cast: true });
    IB(g, 0.35, 2.0, 1.8, cx + 1.2, 1.1, cz, safetyYellow);
    S(cx - 3.5, cx + 3.5, 0, 4.0, cz - 1.2, cz + 1.2, 'gse_catering', false);
  }
  // Ground Power Unit (GPU) trailer at open Gate 3
  IB(g, 2.4, 1.25, 1.4, 149.0, 0.82, 24.5, safetyYellow, { cast: true });
  IB(g, 2.45, 0.14, 1.45, 149.0, 1.50, 24.5, aluDark);

  // 4 Tall Apron Floodlight High-Masts
  for (const fz of [-112.0, -52.0, 8.0, 68.0]) {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.42, 20.0, 10), ribMat);
    mast.position.set(185.0, 10.0, fz);
    mast.castShadow = true;
    g.add(mast);
    IB(g, 0.9, 0.9, 0.9, 185.0, 0.45, fz, safetyYellow);
    IB(g, 0.55, 0.45, 4.8, 184.5, 20.0, fz, aluDark);
    for (const dz of [-1.8, -0.6, 0.6, 1.8]) IB(g, 0.45, 0.35, 0.8, 184.2, 19.65, fz + dz, glowMat);
  }

  // South-East GSE Service Shed, Twin Jet-A Storage Tanks & Windsock
  IB(g, 12.0, 5.2, 8.5, 174.0, 2.6, 134.0, shellMat, { cast: true, recv: true });
  IB(g, 0.3, 3.6, 4.2, 168.0, 1.8, 134.0, ribMat);
  S(168.0, 180.0, 0, 5.2, 129.7, 138.3, 'gse_shed', false);
  IB(g, 8.6, 0.42, 10.4, 162.0, 0.21, 134.0, planterStone, { recv: true });
  for (const tx of [160.2, 163.8]) {
    const fuelT = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 8.4, 16), planeWhite);
    fuelT.rotation.x = Math.PI / 2;
    fuelT.position.set(tx, 1.88, 134.0);
    fuelT.castShadow = true;
    g.add(fuelT);
  }
  const wsPole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 6.2, 8), white);
  wsPole.position.set(184.0, 3.1, 124.0); g.add(wsPole);
  for (let i = 0; i < 4; i++) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.32 - i * 0.04, 0.28 - i * 0.04, 0.65, 10),
      i % 2 === 0 ? hazardOrange : planeWhite);
    seg.rotation.z = Math.PI / 2;
    seg.position.set(184.4 + i * 0.65, 6.0, 124.0);
    g.add(seg);
  }
  // Low concrete blast/jersey barriers along north & south apron edges
  for (const bz of [-149.2, 149.2]) {
    IB(g, 64.0, 1.1, 0.65, 156.0, 0.55, bz, planterStone);
    IB(g, 64.0, 0.16, 0.68, 156.0, 1.05, bz, safetyYellow);
    S(124.0, 188.0, 0, 1.1, bz - 0.35, bz + 0.35, 'apron_barrier', true);
  }

  // Upgraded Iconic LAX Air Traffic Control Tower (x = +168, z = -124)
  {
    const ATC_X = 168.0, ATC_Z = -124.0;
    IB(g, 15.0, 4.6, 15.0, ATC_X, 2.3, ATC_Z, planeWhite, { cast: true, recv: true });
    IB(g, 15.3, 1.2, 15.3, ATC_X, 2.8, ATC_Z, glassDark);
    IB(g, 15.6, 0.32, 15.6, ATC_X, 4.76, ATC_Z, ribMat);
    IB(g, 3.2, 1.4, 2.4, ATC_X + 3.6, 5.4, ATC_Z + 3.6, aluDark); // rooftop HVAC
    S(ATC_X - 7.5, ATC_X + 7.5, 0, 4.6, ATC_Z - 7.5, ATC_Z + 7.5, 'atc_base', false);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 4.4, 25.0, 12), ribMat);
    shaft.position.set(ATC_X, 17.2, ATC_Z);
    shaft.castShadow = true;
    g.add(shaft);
    IB(g, 1.1, 22.0, 0.25, ATC_X - 3.65, 16.5, ATC_Z, glassDark); // vertical stair core window
    S(ATC_X - 4.0, ATC_X + 4.0, 4.6, 29.7, ATC_Z - 4.0, ATC_Z + 4.0, 'atc_shaft', false);
    // 360-degree observation catwalk gallery + safety railing
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 3.8, 0.7, 12), ribMat);
    deck.position.set(ATC_X, 29.8, ATC_Z);
    g.add(deck);
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(5.25, 5.25, 1.0, 12, 1, true), aluDark);
    rail.position.set(ATC_X, 30.65, ATC_Z);
    g.add(rail);
    // Outward-canted panoramic glass cab + 12 angled mullions + dark interior console
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(6.0, 4.4, 4.4, 12), curtain);
    cab.position.set(ATC_X, 32.35, ATC_Z);
    cab.renderOrder = 3;
    g.add(cab);
    const consoleRing = new THREE.Mesh(new THREE.CylinderGeometry(3.9, 3.9, 1.0, 12), aluDark);
    consoleRing.position.set(ATC_X, 30.9, ATC_Z);
    g.add(consoleRing);
    for (let m = 0; m < 12; m++) {
      const a = (m / 12) * Math.PI * 2;
      IB(g, 0.18, 4.7, 0.22, ATC_X + Math.cos(a) * 5.2, 32.35, ATC_Z + Math.sin(a) * 5.2, aluDark, { ry: -a });
    }
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.2, 0.72, 12), shellMat);
    cap.position.set(ATC_X, 34.9, ATC_Z);
    g.add(cap);
    // Geodesic white radome, surveillance radar bar, VHF whips & red beacon
    const radar = new THREE.Mesh(new THREE.SphereGeometry(1.65, 16, 12), planeWhite);
    radar.position.set(ATC_X - 1.8, 36.8, ATC_Z - 1.4);
    g.add(radar);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 3.0, 8), ribMat);
    mast.position.set(ATC_X + 2.0, 36.7, ATC_Z + 1.5); g.add(mast);
    IB(g, 4.4, 0.52, 0.35, ATC_X + 2.0, 38.2, ATC_Z + 1.5, planeWhite, { ry: 0.6 });
    const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 4.8, 6), chromeMat);
    whip.position.set(ATC_X, 37.6, ATC_Z); g.add(whip);
    const topLight = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 8), beaconRed);
    topLight.position.set(ATC_X, 40.1, ATC_Z); g.add(topLight);
    neon(g, 'LAX ATC TOWER', ATC_X - 7.7, 3.7, ATC_Z, '#090d14', '#38bdf8', 7.5, 0.85, { ry: -Math.PI / 2 });
  }

  // =========================================================================
  // 4. 2-STORY LAX CENTRAL SHOPPING & DINING PAVILION + SKYBRIDGES
  // =========================================================================
  const PX_W  = -5.0;
  const PX_E  = 29.0;
  const PW    = PX_E - PX_W;          // 34.0 m
  const PX_CX = (PX_W + PX_E) / 2;    // +12.0 m
  const PZ_N  = -96.0;
  const PZ_S  = 96.0;
  const PL    = PZ_S - PZ_N;          // 192.0 m
  const PAV_H = 12.60;
  const FL2   = MEZZ;                 // 6.20 m

  // Ground Floor Slab
  IB(g, PW, 0.10, PL, PX_CX, 0.05, 0, floorMat, { recv: true, name: 'LAX Pavilion Floor 1' });
  S(PX_W, PX_E, 0, 0.10, PZ_N, PZ_S, 'pavilion_floor1', true);
  IB(g, 6.0, 0.02, PL - 8, PX_CX, 0.11, 0, darkMarble, { recv: true });

  // Restroom Facilities in Central Pavilion (Floor 1 North & South Ends)
  addRestroomComplex(PX_CX, 0.10, -84.0, 10.0, 10.0, 4.0, 'PUBLIC RESTROOMS');
  addRestroomComplex(PX_CX, 0.10, 84.0, 10.0, 10.0, 4.0, 'PUBLIC RESTROOMS');

  // Second Floor Slab (West & East galleries + North, Center & South crossover decks)
  IB(g, 11.5, 0.30, PL, PX_W + 5.75, FL2 - 0.15, 0, floorMat, { recv: true, cast: true });
  S(PX_W, PX_W + 11.5, FL2 - 0.30, FL2, PZ_N, PZ_S, 'pavilion_floor2', true);
  IB(g, 11.5, 0.30, PL, PX_E - 5.75, FL2 - 0.15, 0, floorMat, { recv: true, cast: true });
  S(PX_E - 11.5, PX_E, FL2 - 0.30, FL2, PZ_N, PZ_S, 'pavilion_floor2', true);

  for (const [z0, z1] of [[-96.0, -74.0], [-20.0, 20.0], [74.0, 96.0]]) {
    IB(g, 11.0, 0.30, z1 - z0, PX_CX, FL2 - 0.15, (z0 + z1) / 2, floorMat, { recv: true, cast: true });
    S(PX_W + 11.5, PX_E - 11.5, FL2 - 0.30, FL2, z0, z1, 'pavilion_floor2', true);
  }
  for (const [z0, z1] of [[-74.0, -20.0], [20.0, 74.0]]) {
    for (const rx of [PX_W + 11.55, PX_E - 11.55]) {
      IB(g, 0.12, 1.1, z1 - z0, rx, FL2 + 0.55, (z0 + z1) / 2, curtain, { order: 3 });
      IB(g, 0.16, 0.10, z1 - z0, rx, FL2 + 1.12, (z0 + z1) / 2, ribMat);
      S(rx - 0.08, rx + 0.08, FL2, FL2 + 1.15, z0, z1, 'pavilion_rail', true);
    }
  }
  for (const rz of [-74.0, -20.0, 20.0, 74.0]) {
    for (const [rx0, rx1] of [[PX_W + 11.5, PX_CX - 1.8], [PX_CX + 1.8, PX_E - 11.5]]) {
      IB(g, rx1 - rx0, 1.1, 0.12, (rx0 + rx1) / 2, FL2 + 0.55, rz, curtain, { order: 3 });
      IB(g, rx1 - rx0, 0.10, 0.16, (rx0 + rx1) / 2, FL2 + 1.12, rz, ribMat);
      S(rx0, rx1, FL2, FL2 + 1.15, rz - 0.08, rz + 0.08, 'pavilion_rail', true);
    }
  }

  // Pavilion Roof + Skylight Atrium + Solar Arrays + HVAC + Parabolic LAX Theme Arches
  IB(g, PW + 1.6, 0.45, PL + 1.6, PX_CX, PAV_H + 0.225, 0, shellMat, { cast: true, recv: true });
  S(PX_W - 0.8, PX_E + 0.8, PAV_H, PAV_H + 0.45, PZ_N - 0.8, PZ_S + 0.8, 'pavilion_roof', true);
  IB(g, 14.0, 1.4, 44.0, PX_CX, PAV_H + 0.9, 0, curtain, { order: 3 });
  IB(g, 14.4, 0.25, 44.4, PX_CX, PAV_H + 1.65, 0, shellMat, { cast: true });
  // Roof parapet trim, solar panels & HVAC chillers
  for (const sx of [PX_W - 0.6, PX_E + 0.6]) IB(g, 0.45, 0.85, PL + 1.4, sx, PAV_H + 0.8, 0, ribMat);
  for (const sz of [-76, -62, -48, -34, 34, 48, 62, 76]) {
    for (const sx of [PX_W + 7.5, PX_E - 7.5]) {
      IB(g, 8.2, 0.14, 5.2, sx, PAV_H + 0.92, sz, solarMat, { rx: 0.18 });
    }
  }
  for (const hz of [-88.0, 88.0]) IB(g, 5.8, 1.8, 3.6, PX_CX, PAV_H + 1.35, hz, aluDark);
  for (const rz of [PZ_N, PZ_S]) {
    for (const rx of [PX_W, PX_E]) {
      const rl = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), beaconRed);
      rl.position.set(rx, PAV_H + 1.4, rz);
      g.add(rl);
    }
  }

  for (const az of [-56.0, 0.0, 56.0]) {
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(PX_W - 2.0, 0, az),
      new THREE.Vector3(PX_W + 4.0, 14.5, az),
      new THREE.Vector3(PX_CX,      19.2, az),
      new THREE.Vector3(PX_E - 4.0, 14.5, az),
      new THREE.Vector3(PX_E + 2.0, 0, az)
    ]);
    const archMesh = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 36, 0.55, 10, false), white);
    archMesh.castShadow = true;
    g.add(archMesh);
    for (const px of [PX_W - 2.0, PX_E + 2.0]) {
      IB(g, 2.2, 1.4, 2.2, px, 0.7, az, planterStone, { cast: true });
      IB(g, 1.8, 0.25, 1.8, px, 1.5, az, ribMat);
    }
  }

  // Pavilion Perimeter Glass Curtain Walls
  const pavWallZ = (lx, outward) => {
    const gaps = [
      { z0: -51.5, z1: -44.5, type: 'portal', z: -48.0 },
      { z0: -4.5,  z1:  4.5,  type: 'door',   z:   0.0 },
      { z0:  44.5, z1:  51.5, type: 'portal', z:  48.0 }
    ];
    let cur = PZ_N;
    for (const gp of gaps) {
      if (gp.z0 > cur) {
        IB(g, 0.4, PAV_H, gp.z0 - cur, lx, PAV_H / 2, (cur + gp.z0) / 2, curtain, { order: 3 });
        S(lx - 0.2, lx + 0.2, 0, PAV_H, cur, gp.z0, 'pavilion_wall', false);
      }
      if (gp.type === 'door') {
        IB(g, 0.4, PAV_H - 4.4, gp.z1 - gp.z0, lx, 4.4 + (PAV_H - 4.4) / 2, gp.z, curtain, { order: 3 });
        S(lx - 0.2, lx + 0.2, 4.4, PAV_H, gp.z0, gp.z1, 'pavilion_wall', false);
        IB(g, 1.2, 0.3, gp.z1 - gp.z0 + 0.6, lx + outward * 0.4, 4.4, gp.z, ribMat);
      } else {
        IB(g, 0.4, FL2 - 4.4, gp.z1 - gp.z0, lx, 4.4 + (FL2 - 4.4) / 2, gp.z, curtain, { order: 3 });
        S(lx - 0.2, lx + 0.2, 4.4, FL2, gp.z0, gp.z1, 'pavilion_wall', false);
        if (outward < 0) {
          IB(g, 0.4, PAV_H - FL2, gp.z1 - gp.z0, lx, FL2 + (PAV_H - FL2) / 2, gp.z, curtain, { order: 3 });
          S(lx - 0.2, lx + 0.2, FL2, PAV_H, gp.z0, gp.z1, 'pavilion_wall', false);
        } else {
          IB(g, 0.4, PAV_H - (FL2 + 3.6), gp.z1 - gp.z0, lx, FL2 + 3.6 + (PAV_H - (FL2 + 3.6)) / 2, gp.z, curtain, { order: 3 });
          S(lx - 0.2, lx + 0.2, FL2 + 3.6, PAV_H, gp.z0, gp.z1, 'pavilion_wall', false);
        }
      }
      cur = gp.z1;
    }
    IB(g, 0.4, PAV_H, PZ_S - cur, lx, PAV_H / 2, (cur + PZ_S) / 2, curtain, { order: 3 });
    S(lx - 0.2, lx + 0.2, 0, PAV_H, cur, PZ_S, 'pavilion_wall', false);
  };
  pavWallZ(PX_W, -1);
  pavWallZ(PX_E, 1);
  // Exterior vertical & horizontal curtain wall mullions for crisp scale
  const pMulT = [];
  for (const [lx, out] of [[PX_W, -1], [PX_E, 1]]) {
    for (let z = PZ_N + 4; z < PZ_S; z += 4.0) xform(pMulT, lx + out * 0.24, PAV_H / 2, z, 0.14, PAV_H, 0.14);
    for (const hy of [3.4, 6.2, 9.4]) xform(pMulT, lx + out * 0.24, hy, 0, 0.14, 0.16, PL);
  }
  flushInstances(g, UNIT_BOX, mullion, pMulT);

  for (const ez of [PZ_N, PZ_S]) {
    IB(g, PW, PAV_H, 0.45, PX_CX, PAV_H / 2, ez, white);
    S(PX_W, PX_E, 0, PAV_H, ez - 0.225, ez + 0.225, 'pavilion_wall', false);
  }

  neon(g, 'LAX CENTRAL PAVILION  •  SHOPS & DINING', PX_W - 0.4, 10.6, 0, '#0f172a', '#facc15', 22.0, 1.8, { ry: -Math.PI / 2 });
  neon(g, 'LAX CENTRAL PAVILION  •  SHOPS & DINING', PX_E + 0.4, 10.6, 0, '#0f172a', '#38bdf8', 22.0, 1.8, { ry: Math.PI / 2 });

  // --- 4 Walkable Escalators (Floor 1 y=0.10 <-> Floor 2 y=6.20) ------------
  const buildEscalator = (ex, zStart, zEnd, label) => {
    const steps = 16;
    const totalRise = FL2 - 0.10;
    const stepH = totalRise / steps;
    const stepD = (zEnd - zStart) / steps;
    const absStepD = Math.abs(stepD);
    const runLen = Math.abs(zEnd - zStart);
    const midZ = (zStart + zEnd) / 2;

    for (let i = 0; i < steps; i++) {
      const sy = 0.10 + i * stepH;
      const sz = zStart + (i + 0.5) * stepD;
      IB(g, 2.2, stepH, absStepD, ex, sy + stepH / 2, sz, ribMat, { recv: true });
      IB(g, 2.1, 0.03, 0.06, ex, sy + stepH + 0.01, sz + (stepD > 0 ? -absStepD * 0.45 : absStepD * 0.45), cyanGlow);
      S(ex - 1.1, ex + 1.1, sy, sy + stepH, sz - absStepD / 2, sz + absStepD / 2, 'escalator_step', true);
    }
    const slopeAngle = Math.atan2(totalRise, runLen) * (stepD > 0 ? -1 : 1);
    const hyp = Math.hypot(runLen, totalRise);
    for (const sx of [-1.22, 1.22]) {
      IB(g, 0.18, 0.55, hyp + 0.8, ex + sx, 0.10 + totalRise / 2 - 0.2, midZ, deskMat, { rx: slopeAngle });
      IB(g, 0.08, 0.95, hyp + 0.6, ex + sx, 0.10 + totalRise / 2 + 0.55, midZ, curtain, { rx: slopeAngle, order: 3 });
      IB(g, 0.16, 0.10, hyp + 0.8, ex + sx, 0.10 + totalRise / 2 + 1.05, midZ, rubberMat, { rx: slopeAngle });
      S(ex + sx - 0.10, ex + sx + 0.10, 0.10, FL2 + 1.0, Math.min(zStart, zEnd), Math.max(zStart, zEnd), 'escalator_rail', true);
    }
    IB(g, 2.2, 0.06, 0.9, ex, 0.13, zStart, safetyYellow);
    IB(g, 2.2, 0.06, 0.9, ex, FL2 + 0.02, zEnd, safetyYellow);
    for (const sx of [-1.22, 1.22]) IB(g, 0.16, 0.16, 0.16, ex + sx, 0.95, zStart, beaconGreen);
    neon(g, label, ex, FL2 + 2.2, zEnd, '#0b1220', '#38bdf8', 2.6, 0.45);
  };

  buildEscalator(PX_CX, -30.5, -20.2, 'ESCALATOR  ↑');
  buildEscalator(PX_CX,  30.5,  20.2, 'ESCALATOR  ↑');
  buildEscalator(PX_CX, -63.5, -73.8, 'ESCALATOR  ↑');
  buildEscalator(PX_CX,  63.5,  73.8, 'ESCALATOR  ↑');

  // --- Central Atrium Multi-Tier Fountain & Corner Benches (z = 0) --------
  const ftn = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.8, 0.75, 24), darkMarble);
  ftn.position.set(PX_CX, 0.475, 0); g.add(ftn);
  const ftnWater = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 3.15, 0.14, 24), cyanGlow);
  ftnWater.position.set(PX_CX, 0.82, 0); g.add(ftnWater);
  const tier2 = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 0.85, 20), topMat);
  tier2.position.set(PX_CX, 1.25, 0); g.add(tier2);
  const tier2W = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.10, 20), cyanGlow);
  tier2W.position.set(PX_CX, 1.68, 0); g.add(tier2W);
  const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.34, 2.2, 12), curtain);
  jet.position.set(PX_CX, 2.75, 0); jet.renderOrder = 3; g.add(jet);
  for (const [bx, bz] of [[-4.8, -4.8], [4.8, -4.8], [-4.8, 4.8], [4.8, 4.8]]) {
    IB(g, 1.4, 0.45, 1.4, PX_CX + bx, 0.32, bz, woodMat);
  }
  S(PX_CX - 3.7, PX_CX + 3.7, 0.10, 0.90, -3.7, 3.7, 'atrium_fountain', true);

  // --- Shops & Restaurants on Floor 1 (y = 0.10) & Floor 2 (y = 6.20) (Rich Store Decor) ------
  const buildShop = (floorY, side, zCenter, name, accentHex, style) => {
    const isWest = side === 'W';
    const xBack = isWest ? PX_W + 0.4 : PX_E - 0.4;
    const xFront = isWest ? PX_W + 9.2 : PX_E - 9.2;
    const xMid = (xBack + xFront) / 2;
    const wShop = Math.abs(xFront - xBack);
    const dShop = 26.0;
    const hShop = 4.6;
    const dir = isWest ? 1 : -1;

    // Enclosing interior walls & headers
    IB(g, wShop, hShop, 0.35, xMid, floorY + hShop / 2, zCenter - dShop / 2, white);
    IB(g, wShop, hShop, 0.35, xMid, floorY + hShop / 2, zCenter + dShop / 2, white);
    S(Math.min(xBack, xFront), Math.max(xBack, xFront), floorY, floorY + hShop, zCenter - dShop / 2 - 0.18, zCenter - dShop / 2 + 0.18, 'shop_wall', false);
    S(Math.min(xBack, xFront), Math.max(xBack, xFront), floorY, floorY + hShop, zCenter + dShop / 2 - 0.18, zCenter + dShop / 2 + 0.18, 'shop_wall', false);

    // Front Signage Header & Glass Storefront framing
    IB(g, 0.4, 1.1, dShop, xFront, floorY + hShop - 0.55, zCenter, deskMat);
    neon(g, name, xFront + dir * 0.25, floorY + hShop - 0.55, zCenter, '#0f172a', accentHex, 14.0, 0.85, { ry: dir * Math.PI / 2 });
    IB(g, 0.2, hShop - 1.1, 0.4, xFront, floorY + (hShop - 1.1) / 2, zCenter - dShop / 2 + 0.2, deskMat);
    IB(g, 0.2, hShop - 1.1, 0.4, xFront, floorY + (hShop - 1.1) / 2, zCenter + dShop / 2 - 0.2, deskMat);

    // Interior Store Decorations by Style & Theme
    if (style === 'boutique') {
      // Luxury Fashion Boutique: Illuminated Pedestals, Mannequins & Shelves
      IB(g, 1.4, 1.1, 14.0, xBack + dir * 2.4, floorY + 0.55, zCenter, darkMarble);
      IB(g, 1.6, 0.12, 14.2, xBack + dir * 2.4, floorY + 1.15, zCenter, topMat);
      S(xBack + dir * 1.6, xBack + dir * 3.2, floorY, floorY + 1.2, zCenter - 7.0, zCenter + 7.0, 'shop_counter', true);

      for (const dz of [-8.0, 0, 8.0]) {
        IB(g, 2.0, 0.4, 2.0, xMid + dir * 0.5, floorY + 0.2, zCenter + dz, glowMat);
        IB(g, 0.8, 2.2, 0.8, xMid + dir * 0.5, floorY + 1.5, zCenter + dz, white);
        S(xMid + dir * 0.5 - 1.0, xMid + dir * 0.5 + 1.0, floorY, floorY + 2.6, zCenter + dz - 1.0, zCenter + dz + 1.0, 'shop_display', true);
      }
      // Designer Rug & Ottoman
      IB(g, 4.5, 0.04, 8.0, xMid, floorY + 0.02, zCenter, own(makeMat(0xbe185d, { roughness: 0.8 })));
      IB(g, 1.6, 0.5, 1.6, xMid, floorY + 0.25, zCenter, seatMat);

    } else if (style === 'news') {
      // News & Souvenirs: Magazine Racks, Spinner Stand Props & Checkout
      IB(g, 1.2, 1.1, 6.0, xFront - dir * 1.5, floorY + 0.55, zCenter - 8.0, woodMat);
      IB(g, 0.5, 0.4, 0.5, xFront - dir * 1.5, floorY + 1.3, zCenter - 8.0, cyanGlow); // Register

      for (const dz of [-6.0, -2.0, 2.0, 6.0]) {
        IB(g, 1.6, 2.4, 0.5, xBack + dir * 1.0, floorY + 1.2, zCenter + dz, woodMat);
        IB(g, 1.8, 0.08, 0.6, xBack + dir * 1.0, floorY + 0.8, zCenter + dz, topMat);
        IB(g, 1.8, 0.08, 0.6, xBack + dir * 1.0, floorY + 1.6, zCenter + dz, topMat);
      }
      // Spinner Merch Towers
      for (const dz of [-4.0, 4.0]) {
        IB(g, 1.0, 2.2, 1.0, xMid + dir * 0.6, floorY + 1.1, zCenter + dz, chromeMat);
      }

    } else if (style === 'tech') {
      // Audio & Tech: Glowing Phone/Tablet Tables, Headphone Wall & Sleek Pods
      for (const dz of [-7.0, 0, 7.0]) {
        IB(g, 2.4, 1.0, 4.0, xMid + dir * 0.2, floorY + 0.5, zCenter + dz, deskMat);
        IB(g, 2.6, 0.1, 4.2, xMid + dir * 0.2, floorY + 1.05, zCenter + dz, cyanGlow);
        S(xMid + dir * 0.2 - 1.3, xMid + dir * 0.2 + 1.3, floorY, floorY + 1.1, zCenter + dz - 2.1, zCenter + dz + 2.1, 'tech_table', true);
      }
      // Interactive LED Accent Wall
      IB(g, 0.1, 3.2, 20.0, xBack + dir * 0.2, floorY + 2.0, zCenter, cyanGlow);

    } else if (style === 'bakery') {
      // California Juice & Bakery: Glass Pastry Counter, Espresso Machines & Bistro Seats
      IB(g, 1.4, 1.1, 12.0, xFront - dir * 2.0, floorY + 0.55, zCenter, woodMat);
      IB(g, 1.2, 0.8, 11.6, xFront - dir * 2.0, floorY + 1.5, zCenter, glassDispMat);
      S(xFront - dir * 2.7, xFront - dir * 1.3, floorY, floorY + 1.9, zCenter - 6.0, zCenter + 6.0, 'pastry_counter', true);

      for (const dz of [-8.0, 8.0]) {
        IB(g, 1.4, 0.75, 1.4, xBack + dir * 2.0, floorY + 0.375, zCenter + dz, woodMat);
        for (const s of [-1, 1]) IB(g, 0.6, 0.45, 0.6, xBack + dir * 2.0 + s * 1.2, floorY + 0.225, zCenter + dz, seatMat);
      }

    } else if (style === 'watches') {
      // Rodeo Drive Watches: Glass Cases, Spotlights & Buyer Seating
      IB(g, 1.4, 1.1, 14.0, xBack + dir * 1.2, floorY + 0.55, zCenter, darkMarble);
      for (const dz of [-6.0, 0, 6.0]) {
        IB(g, 1.8, 1.2, 2.4, xMid + dir * 0.5, floorY + 0.6, zCenter + dz, glassDispMat);
        IB(g, 1.6, 0.1, 2.2, xMid + dir * 0.5, floorY + 0.6, zCenter + dz, glowMat);
        S(xMid + dir * 0.5 - 0.9, xMid + dir * 0.5 + 0.9, floorY, floorY + 1.2, zCenter + dz - 1.2, zCenter + dz + 1.2, 'watch_case', true);
      }

    } else if (style === 'dutyfree') {
      // Pavilion Duty Free: Cologne Podiums, Liquor Rack Display Wall
      for (const dz of [-8.0, -2.0, 4.0, 9.0]) {
        IB(g, 1.6, 2.8, 1.6, xMid + dir * 0.4, floorY + 1.4, zCenter + dz, darkMarble);
        IB(g, 1.4, 0.1, 1.4, xMid + dir * 0.4, floorY + 1.45, zCenter + dz, cyanGlow);
      }
      IB(g, 0.5, 3.2, 22.0, xBack + dir * 0.6, floorY + 1.6, zCenter, woodMat);

    } else if (style === 'sushi') {
      // Sunset Sushi & Ramen: Wooden Dining Counter, Bamboo Partitions, Tables
      IB(g, 1.6, 1.1, 16.0, xBack + dir * 2.5, floorY + 0.55, zCenter, woodMat);
      IB(g, 1.8, 0.1, 16.2, xBack + dir * 2.5, floorY + 1.15, zCenter, topMat);
      S(xBack + dir * 1.6, xBack + dir * 3.4, floorY, floorY + 1.2, zCenter - 8.0, zCenter + 8.0, 'sushi_bar', true);

      for (const sz of [-6.0, -2.0, 2.0, 6.0]) {
        IB(g, 0.6, 0.75, 0.6, xBack + dir * 4.0, floorY + 0.375, zCenter + sz, woodMat);
      }
      for (const dz of [-8.0, 8.0]) {
        IB(g, 1.8, 0.75, 1.8, xMid + dir * 1.2, floorY + 0.375, zCenter + dz, woodMat);
      }

    } else if (style === 'brewhouse') {
      // Brewhouse & Grill: Brass Tap Tower Bar, High-top Stools, Booth Seats
      IB(g, 1.8, 1.1, 18.0, xBack + dir * 2.2, floorY + 0.55, zCenter, woodMat);
      IB(g, 2.0, 0.12, 18.2, xBack + dir * 2.2, floorY + 1.16, zCenter, darkMarble);
      IB(g, 0.4, 0.8, 2.4, xBack + dir * 2.2, floorY + 1.6, zCenter, chromeMat); // Tap tower
      S(xBack + dir * 1.2, xBack + dir * 3.2, floorY, floorY + 1.2, zCenter - 9.0, zCenter + 9.0, 'brew_bar', true);

      for (const bz of [-7.0, 0, 7.0]) {
        IB(g, 0.6, 0.8, 0.6, xBack + dir * 3.8, floorY + 0.4, zCenter + bz, seatMat);
      }
    }
  };

  buildShop(0.10, 'W', -48.0, 'AURA LUXE BOUTIQUE',       '#f472b6', 'boutique');
  buildShop(0.10, 'E', -48.0, 'LAX NEWS & SOUVENIRS',     '#38bdf8', 'news');
  buildShop(0.10, 'W',  48.0, 'PACIFIC TECH & AUDIO',     '#22d3ee', 'tech');
  buildShop(0.10, 'E',  48.0, 'CALIFORNIA JUICE & BAKERY','#facc15', 'bakery');

  buildShop(FL2,  'W', -48.0, 'RODEO DRIVE WATCHES',      '#fbbf24', 'watches');
  buildShop(FL2,  'E', -48.0, 'TERMINAL DUTY-FREE',       '#a78bfa', 'dutyfree');
  buildShop(FL2,  'W',  48.0, 'SUNSET SUSHI & RAMEN',     '#fb7185', 'sushi');
  buildShop(FL2,  'E',  48.0, 'SKYLINE BREWHOUSE & GRILL','#4ade80', 'brewhouse');

  // Pavilion Interior Lighting (emissive strips — dynamic lighting handled by persistent pavLight)
  const pavGlowT = [];
  for (let z = -88; z <= 88; z += 11) {
    for (const lx of [PX_W + 6, PX_E - 6]) xform(pavGlowT, lx, PAV_H - 0.6, z, 4.5, 0.12, 0.8);
  }
  flushInstances(g, UNIT_BOX, glowMat, pavGlowT);

  // --- Two Elevated Glass Skybridges with Steel Warren Trusses & Median Piers ---
  for (const sbZ of [-48.0, 48.0]) {
    const SB_X0 = PX_E;   // +29.0
    const SB_X1 = T1_W_X; // +60.0
    const SB_W  = SB_X1 - SB_X0; // 31.0 m
    const SB_CX = (SB_X0 + SB_X1) / 2; // +44.5 m
    const SB_D  = 4.8;

    IB(g, SB_W, 0.34, SB_D, SB_CX, FL2 - 0.17, sbZ, floorMat, { recv: true, cast: true, name: 'LAX Skybridge' });
    S(SB_X0, SB_X1, FL2 - 0.34, FL2, sbZ - SB_D / 2, sbZ + SB_D / 2, 'skybridge_floor', true);
    IB(g, SB_W, 0.26, SB_D + 0.4, SB_CX, FL2 + 3.55, sbZ, shellMat, { cast: true });
    IB(g, SB_W - 1.0, 0.08, 0.6, SB_CX, FL2 + 3.38, sbZ, glowMat);
    for (const s of [-1, 1]) {
      IB(g, SB_W, 3.4, 0.14, SB_CX, FL2 + 1.7, sbZ + s * (SB_D / 2 - 0.07), curtain, { order: 3 });
      IB(g, SB_W, 0.22, 0.24, SB_CX, FL2 - 0.06, sbZ + s * (SB_D / 2 + 0.05), ribMat);
      IB(g, SB_W, 0.22, 0.24, SB_CX, FL2 + 3.46, sbZ + s * (SB_D / 2 + 0.05), ribMat);
      IB(g, SB_W - 1.2, 0.04, 0.10, SB_CX, FL2 + 0.03, sbZ + s * (SB_D / 2 - 0.35), cyanGlow);
      for (let tx = SB_X0 + 3.1, ti = 0; tx < SB_X1 - 1.0; tx += 3.1, ti++) {
        IB(g, 0.16, 3.5, 0.18, tx, FL2 + 1.7, sbZ + s * (SB_D / 2 + 0.06), ribMat);
        IB(g, 0.12, 4.4, 0.12, tx - 1.55, FL2 + 1.7, sbZ + s * (SB_D / 2 + 0.08), ribMat, { rz: ti % 2 === 0 ? 0.72 : -0.72 });
      }
      S(SB_X0, SB_X1, FL2, FL2 + 3.4, sbZ + s * (SB_D / 2 - 0.14), sbZ + s * (SB_D / 2), 'skybridge_wall', false);
    }
    // Concrete support pier seated cleanly on the existing median island (x = 42.5)
    IB(g, 1.5, FL2 - 0.34, 2.2, 42.5, (FL2 - 0.34) / 2, sbZ, planterStone, { cast: true, recv: true });
    IB(g, 1.65, 0.45, 2.35, 42.5, 0.45, sbZ, safetyYellow);
    IB(g, 1.7, 0.36, SB_D + 0.4, 42.5, FL2 - 0.52, sbZ, ribMat);
    S(41.7, 43.3, 0.22, FL2 - 0.34, sbZ - 1.15, sbZ + 1.15, 'skybridge_pier', false);
    neon(g, 'TERMINAL 1  ↔  CENTRAL SHOPS', SB_CX, FL2 + 4.1, sbZ + 2.5, '#0f172a', '#38bdf8', 11.0, 0.75);
    neon(g, 'TERMINAL 1  ↔  CENTRAL SHOPS', SB_CX, FL2 + 4.1, sbZ - 2.5, '#0f172a', '#38bdf8', 11.0, 0.75, { ry: Math.PI });
  }

  // =========================================================================
  // The shared indoor light pool handles the hall and pavilion.
  // Materialise every batched static box BEFORE registering the interior cull.
  batcher.flush();

  (aura.culls || []).push({ g: inn, x: TX + T1_CX, z: TZ, r: row.cullR ?? 185 });

  // =========================================================================
  // 5. ENTERABLE ZONES, MINIMAP SHAPES & RETURN PAYLOAD
  // =========================================================================
  const terminalLighting = { owner: inn, height: Y + 10.5, color: 0xffedd7, power: 94, range: 23 };
  enterableZones.push({ lighting: terminalLighting, minX: TX + T1_W_X + 0.6, maxX: TX + 87.4, minZ: TZ - HL + 0.6, maxZ: TZ + HL - 0.6, name: 'LAX TERMINAL 1 — DEPARTURES HALL' });
  enterableZones.push({ lighting: terminalLighting, minX: TX + 84.0, maxX: TX + 92.0, minZ: TZ + secLo, maxZ: TZ + secHi, name: 'LAX SECURITY CHECKPOINT' });
  enterableZones.push({ lighting: terminalLighting, minX: TX + 88.6, maxX: TX + T1_E_X - 0.6, minZ: TZ - HL + 0.6, maxZ: TZ + HL - 0.6, name: 'LAX AIRSIDE CONCOURSE' });
  enterableZones.push({ lighting: terminalLighting, minX: TX + PX_W + 0.6, maxX: TX + PX_E - 0.6, minZ: TZ + PZ_N + 0.6, maxZ: TZ + PZ_S - 0.6, name: 'LAX CENTRAL PAVILION — SHOPS & DINING' });

  mapShapes.push({ x: TX + T1_CX, z: TZ, w: T1_W, d: 2 * HL, color: '#f8fafc', border: '#0284c7', enterable: true });
  mapShapes.push({ x: TX + PX_CX, z: TZ, w: PW, d: PL, color: '#f1f5f9', border: '#facc15', enterable: true });
  mapShapes.push({ x: TX + 18.0, z: TZ, w: 84.0, d: 312.0, color: '#334155', border: '#38bdf8', enterable: false });
  mapShapes.push({ x: TX + 156.0, z: TZ, w: 72.0, d: 300.0, color: '#475569', border: '#94a3b8', enterable: false });

  return {
    object: g, boxes, interior: inn, board, carousel,
    anchors: {
      landside:  [TX + T1_W_X - 3, Y, TZ],
      security:  [TX + 88.0, Y, TZ],
      carousel:  [TX + T1_W_X + 8.0, Y, TZ + 114.0],
      shops:     [TX + PX_CX, Y, TZ],
      skybridge: [TX + 44.5, Y + FL2, TZ - 48.0]
    }
  };
}

export function resetAirport() {
  for (const m of ownedMats) {
    if (m.map && m.map.isCanvasTexture) m.map.dispose();
    if (m.emissiveMap && m.emissiveMap.isCanvasTexture && m.emissiveMap !== m.map) m.emissiveMap.dispose();
    m.dispose();
  }
  ownedMats.length = 0;
}

export const AIRPORT_BUILDERS = { terminal_lax: buildAirportTerminal };
export default AIRPORT_BUILDERS;
