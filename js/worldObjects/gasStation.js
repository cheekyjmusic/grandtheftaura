// =============================================================================
// worldObjects/gasStation.js — Gas station prefab (mart + pump canopy)
// =============================================================================
import * as THREE from 'three';
import { coverRect } from '../groundCover.js';
import {
  makeBox, makeMat, inst, UNIT_BOX, signBoxMaterials, rngFor, addSolidBox
} from '../worldkit.js';

const ownedMats = [];
function cached(key, make) {
  let m = ownedMats.find(m => m.userData.cacheKey === key);
  if (!m) { m = make(); m.userData.cacheKey = key; m.userData.shared = true; ownedMats.push(m); }
  return m;
}

const steelMat = () => cached('gs_steel', () => makeMat(0xe2e8f0, { texType: 'brushedsteel', metalness: 0.9, roughness: 0.2 }));
const glassMat = () => cached('gs_glass', () => makeMat(0x88ccee, { transparent: true, opacity: 0.35, metalness: 0.1, roughness: 0.1 }));
const canopyMat = () => cached('gs_canopy', () => makeMat(0xdc2626, { metalness: 0.3, roughness: 0.7 }));
const poleMat = () => cached('gs_pole', () => makeMat(0x64748b, { metalness: 0.6, roughness: 0.4 }));
const concreteMat = () => cached('gs_concrete', () => makeMat(0x9ca3af, { texType: 'concrete', repeatX: 8, repeatY: 8, roughness: 0.9 }));
const asphaltMat = () => cached('gs_asphalt', () => makeMat(0x374151, { texType: 'asphalt', repeatX: 6, repeatY: 6, roughness: 0.85 }));
const whitePaint = () => cached('gs_white', () => makeMat(0xf8fafc));
const yellowPaint = () => cached('gs_yellow', () => makeMat(0xfacc15));
const redPaint = () => cached('gs_red', () => makeMat(0xef4444));
const greenPaint = () => cached('gs_green', () => makeMat(0x22c55e));

export function disposeGasStation() {
  for (const m of ownedMats) m.dispose();
  ownedMats.length = 0;
}

/**
 * Build a gas station at the given position.
 * @param {Object} opts
 *   - parent: THREE.Object3D (default worldRoot)
 *   - at: [x, z] center of station
 *   - yaw: rotation in radians (default 0, +z = forward)
 *   - name: station brand name
 *   - martColor: hex for mart walls
 *   - roofColor: hex for mart roof
 *   - canopyColor: hex for pump canopy
 *   - pumps: number of pump islands (default 2)
 *   - addColliders: boolean (default true)
 * @returns {Object} { object: THREE.Group, boxes: SolidBox[], anchors: { mart, pumps, sign } }
 */
export function buildGasStation(opts = {}) {
  const {
    parent,
    at = [0, 0],
    baseY = 0,
    yaw = 0,
    name = 'AURA FUEL',
    martColor = 0xf5f0e1,
    roofColor = 0x9a3412,
    canopyColor = 0xdc2626,
    pumps = 2,
    addColliders = true
  } = opts;

  const [cx, cz] = at;
  const g = new THREE.Group();
  g.position.y = baseY;
  g.userData.studioName = `Gas Station: ${name}`;
  if (parent) parent.add(g);

  const boxes = [];
  const S = (x0, x1, y0, y1, z0, z1, tag, climb) => {
    // Register with the world's collision index (previously these were plain objects that nothing
    // ever registered, so the station had no collision at all).
    if (addColliders) boxes.push(addSolidBox(x0, x1, baseY + y0, baseY + y1, z0, z1, tag, climb));
  };

  // Dimensions
  const martW = 14, martD = 10, martH = 4.8;
  const canopyW = 6, canopyD = 22, canopyH = 5.2, canopyClear = 4.2;
  const islandW = 2.8, islandD = 6.5;
  const padW = baseY ? 40 : 24, padD = Math.max(martD, canopyD) + 6;
  const padY = 0.12;

  // Rotate helper
  const rot = (x, z) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return [cx + c * x - s * z, cz + s * x + c * z];
  };
  const rotVec = (v) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return new THREE.Vector3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
  };

  // --- Base pad (asphalt) ---
  const padGeo = new THREE.BoxGeometry(padW, 0.24, padD);
  const padMesh = new THREE.Mesh(padGeo, asphaltMat());
  padMesh.position.set(cx, padY - 0.12, cz);
  padMesh.rotation.y = yaw;
  padMesh.receiveShadow = true;
  g.add(padMesh);
  coverRect(cx, cz, padW, padD, baseY + padY);
  S(cx - padW/2, cx + padW/2, padY - 0.24, padY, cz - padD/2, cz + padD/2, 'gas_pad', true);

  // --- Mart building ---
  const martX = - (canopyW/2 + 2 + martW/2);
  const martZ = 0;
  const [mx, mz] = rot(martX, martZ);

  // Foundation slab
  makeBox(g, martW, 0.3, martD, mx, 0.15, mz, concreteMat(), { recv: true, ry: yaw });
  S(mx - martW/2, mx + martW/2, 0, 0.3, mz - martD/2, mz + martD/2, 'mart_foundation', true);

  const wallMat = makeMat(martColor, { texType: 'stucco', repeatX: 4, repeatY: 2, roughness: 0.95 });
  const winMat = glassMat();
  const doorW = 2.0, doorH = 2.4;
  const addMartFacade = (face, openings = []) => {
    const alongX = face === 'front' || face === 'back';
    const length = alongX ? martW : martD;
    const edge = face === 'front' ? martD / 2 : face === 'back' ? -martD / 2 : face === 'right' ? martW / 2 : -martW / 2;
    const wallDepth = 0.28;
    const cuts = openings.map((v) => ({ ...v, kind: v.kind || 'window' }));
    const xs = [-length / 2, length / 2], ys = [0, martH];
    for (const o of cuts) {
      xs.push(Math.max(-length / 2, o.x - o.w / 2), Math.min(length / 2, o.x + o.w / 2));
      ys.push(Math.max(0, o.y - o.h / 2), Math.min(martH, o.y + o.h / 2));
    }
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const unique = (values) => values.filter((v, i) => i === 0 || Math.abs(v - values[i - 1]) > 0.001);
    const xCuts = unique(xs), yCuts = unique(ys), depthSign = face === 'front' || face === 'right' ? 1 : -1;
    for (let xi = 0; xi < xCuts.length - 1; xi++) for (let yi = 0; yi < yCuts.length - 1; yi++) {
      const x0 = xCuts[xi], x1 = xCuts[xi + 1], y0 = yCuts[yi], y1 = yCuts[yi + 1];
      const lx = (x0 + x1) / 2, ly = (y0 + y1) / 2;
      if (cuts.some((o) => Math.abs(lx - o.x) < o.w / 2 - 0.001 && Math.abs(ly - o.y) < o.h / 2 - 0.001)) continue;
      const lz = alongX ? edge : lx, localX = alongX ? lx : edge;
      const [wx, wz] = rot(martX + localX, martZ + lz);
      const bw = alongX ? x1 - x0 : wallDepth, bd = alongX ? wallDepth : x1 - x0;
      makeBox(g, bw, y1 - y0, bd, wx, ly, wz, wallMat, { cast: true, recv: true, ry: yaw });
      const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
      const hx = c * bw / 2 + s * bd / 2, hz = s * bw / 2 + c * bd / 2;
      S(wx - hx, wx + hx, y0, y1, wz - hz, wz + hz, 'mart_wall', false);
    }
    for (const opening of cuts) {
      const faceOffset = edge + depthSign * (wallDepth / 2 + 0.04);
      const localX = alongX ? opening.x : faceOffset, localZ = alongX ? faceOffset : opening.x;
      const [wx, wz] = rot(martX + localX, martZ + localZ);
      if (opening.kind === 'window') {
        makeBox(g, alongX ? opening.w - 0.08 : 0.05, opening.h - 0.08, alongX ? 0.05 : opening.w - 0.08,
          wx, opening.y, wz, winMat, { cast: false, recv: false, ry: yaw });
        const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
        const bw = alongX ? opening.w : 0.05, bd = alongX ? 0.05 : opening.w;
        const hx = c * bw / 2 + s * bd / 2, hz = s * bw / 2 + c * bd / 2;
        S(wx - hx, wx + hx, opening.y - opening.h / 2, opening.y + opening.h / 2, wz - hz, wz + hz, 'mart_window', false);
      } else {
        const trimMat = steelMat();
        for (const side of [-1, 1]) {
          const ox = alongX ? opening.x + side * (opening.w / 2 + 0.07) : faceOffset;
          const oz = alongX ? faceOffset : opening.x + side * (opening.w / 2 + 0.07);
          const [fx, fz] = rot(martX + ox, martZ + oz);
          makeBox(g, alongX ? 0.14 : 0.16, opening.h, alongX ? 0.16 : 0.14, fx, opening.h / 2, fz, trimMat, { ry: yaw });
        }
      }
    }
  };
  addMartFacade('front', [
    { kind: 'window', x: -martW / 2 + 1.5, y: 2.6, w: 2.2, h: 1.6 },
    { kind: 'window', x: martW / 2 - 3.7, y: 2.6, w: 2.2, h: 1.6 },
    { kind: 'door', x: 0, y: doorH / 2, w: doorW, h: doorH }
  ]);
  addMartFacade('back', [{ kind: 'window', x: 0, y: 2.6, w: 3.2, h: 1.4 }]);
  addMartFacade('left', [{ kind: 'window', x: -1.5, y: 1.9, w: 2.0, h: 1.4 }]);
  addMartFacade('right', [{ kind: 'window', x: -1.5, y: 1.9, w: 2.0, h: 1.4 }]);

  // Roof
  const roofMat = makeMat(roofColor, { texType: 'metalroof', repeatX: 6, repeatY: 3, roughness: 0.7 });
  makeBox(g, martW + 0.6, 0.25, martD + 0.6, mx, martH + 0.125, mz, roofMat, { cast: true, recv: true, ry: yaw, name: 'Mart roof' });
  S(mx - martW/2 - 0.3, mx + martW/2 + 0.3, martH, martH + 0.25, mz - martD/2 - 0.3, mz + martD/2 + 0.3, 'mart_roof', false);

  // Parapet
  makeBox(g, martW + 0.6, 0.6, 0.25, mx, martH + 0.55, mz + martD/2 + 0.425, roofMat, { cast: true, ry: yaw });
  makeBox(g, martW + 0.6, 0.6, 0.25, mx, martH + 0.55, mz - martD/2 - 0.425, roofMat, { cast: true, ry: yaw });
  makeBox(g, 0.25, 0.6, martD + 0.1, mx + martW/2 + 0.425, martH + 0.55, mz, roofMat, { cast: true, ry: yaw });
  makeBox(g, 0.25, 0.6, martD + 0.1, mx - martW/2 - 0.425, martH + 0.55, mz, roofMat, { cast: true, ry: yaw });

  // Shop fittings, chilled drinks, groceries, and a staffed checkout.
  const shelfMat = makeMat(0x64748b, { metalness: 0.4, roughness: 0.6 });
  const shelfGoods = [0xef4444, 0xfacc15, 0x22c55e, 0x3b82f6];
  makeBox(g, martW - 0.8, 0.08, martD - 0.8, mx, 0.34, mz, concreteMat(), { recv: true, ry: yaw });
  for (let i = 0; i < 3; i++) {
    const lx = -3 + i * 3;
    const [sx, sz] = rot(martX + lx, martZ - 0.25);
    makeBox(g, 0.9, 1.55, 5.2, sx, 1.12, sz, shelfMat, { cast: true, ry: yaw });
    for (let level = 0; level < 3; level++) {
      const [gx, gz] = rot(martX + lx, martZ - 2.0 + level * 1.65);
      makeBox(g, 0.72, 0.22, 0.72, gx, 0.68 + level * 0.38, gz, makeMat(shelfGoods[(i + level) % shelfGoods.length]), { ry: yaw });
    }
    S(sx - 0.45, sx + 0.45, 0.3, 1.95, sz - 2.6, sz + 2.6, 'mart_shelf', true);
  }
  const [fridgeX, fridgeZ] = rot(martX, martZ - martD / 2 + 0.85);
  makeBox(g, 7.2, 2.4, 1.2, fridgeX, 1.55, fridgeZ, steelMat(), { cast: true, ry: yaw });
  for (let i = 0; i < 4; i++) {
    const [gx, gz] = rot(martX - 2.7 + i * 1.8, martZ - martD / 2 + 0.21);
    makeBox(g, 1.65, 1.8, 0.05, gx, 1.55, gz, winMat, { ry: yaw });
  }
  const [checkoutX, checkoutZ] = rot(martX + 4.25, martZ + 0.5);
  makeBox(g, 2.5, 1.05, 0.9, checkoutX, 0.85, checkoutZ, makeMat(0x78350f, { texType: 'wood' }), { cast: true, ry: yaw, name: 'Mart checkout counter' });
  makeBox(g, 0.45, 0.14, 0.32, checkoutX, 1.45, checkoutZ, makeMat(0x0f172a, { emissive: 0x22d3ee, emissiveIntensity: 0.5 }), { ry: yaw, name: 'Cash register' });
  S(checkoutX - 1.25, checkoutX + 1.25, 0.3, 1.4, checkoutZ - 0.45, checkoutZ + 0.45, 'mart_checkout', true);
  for (let i = 0; i < 4; i++) {
    const [fx, fz] = rot(martX - 5 + i * 0.7, martZ + 2.6);
    makeBox(g, 0.55, 0.62, 0.55, fx, 0.75, fz, makeMat(shelfGoods[i]), { ry: yaw });
  }

  // --- Pump Canopy ---
  const canopyX = martW/2 + 2 + canopyW/2;
  const canopyZ = 0;
  const [canopyCx, canopyCz] = rot(canopyX, canopyZ);

  // Columns (4 corners)
  const colR = 0.35, colH = canopyClear;
  const colOffsets = [
    [-canopyW/2 + 0.6, -canopyD/2 + 1.2],
    [canopyW/2 - 0.6, -canopyD/2 + 1.2],
    [-canopyW/2 + 0.6, canopyD/2 - 1.2],
    [canopyW/2 - 0.6, canopyD/2 - 1.2],
  ];
  for (const [ox, oz] of colOffsets) {
    const [px, pz] = rot(canopyX + ox, canopyZ + oz);
    makeBox(g, colR*2, colH, colR*2, px, colH/2, pz, poleMat(), { cast: true, recv: true, name: 'Canopy column' });
    S(px - colR, px + colR, 0, colH, pz - colR, pz + colR, 'canopy_column', false);
  }

  // Canopy roof
  const canopyRoofMat = makeMat(canopyColor, { texType: 'metalroof', repeatX: 4, repeatY: 8, roughness: 0.6 });
  makeBox(g, canopyW, 0.35, canopyD, canopyCx, canopyClear + 0.175, canopyCz, canopyRoofMat, { cast: true, recv: true, ry: yaw, name: 'Canopy roof' });
  S(canopyCx - canopyW/2, canopyCx + canopyW/2, canopyClear, canopyClear + 0.35, canopyCz - canopyD/2, canopyCz + canopyD/2, 'canopy_roof', false);

  // Canopy fascia
  const fasciaMat = makeMat(0xffffff, { roughness: 0.3 });
  makeBox(g, canopyW + 0.4, 0.45, 0.2, canopyCx, canopyClear + 0.175, canopyCz + canopyD/2 + 0.1, fasciaMat, { ry: yaw });
  makeBox(g, canopyW + 0.4, 0.45, 0.2, canopyCx, canopyClear + 0.175, canopyCz - canopyD/2 - 0.1, fasciaMat, { ry: yaw });
  makeBox(g, 0.2, 0.45, canopyD, canopyCx + canopyW/2 + 0.1, canopyClear + 0.175, canopyCz, fasciaMat, { ry: yaw });
  makeBox(g, 0.2, 0.45, canopyD, canopyCx - canopyW/2 - 0.1, canopyClear + 0.175, canopyCz, fasciaMat, { ry: yaw });

  // --- Pump Islands ---
  const pumpMat = makeMat(0xf8fafc, { texType: 'plastic', metalness: 0.1, roughness: 0.3 });
  const pumpBodyH = 1.6, pumpBodyW = 0.7, pumpBodyD = 0.5;
  const hoseMat = makeMat(0x1e293b, { roughness: 0.9 });
  const screenMat = makeMat(0x0f172a, { emissive: 0x22c55e, emissiveIntensity: 0.8 });

  const islandCount = Math.max(1, Math.min(4, pumps));
  const islandSpacing = canopyD / (islandCount + 1);
  const pumpPoints = [];

  for (let i = 0; i < islandCount; i++) {
    const iz = -canopyD/2 + (i + 1) * islandSpacing;
    const [ix, izRot] = rot(canopyX, canopyZ + iz);
    pumpPoints.push({ x: ix, y: baseY + padY + 0.18, z: izRot });

    // Island base
    makeBox(g, islandW + 0.4, 0.18, islandD + 0.4, ix, padY + 0.09, izRot, concreteMat(), { recv: true, ry: yaw });
    S(ix - islandW/2 - 0.2, ix + islandW/2 + 0.2, padY, padY + 0.18, izRot - islandD/2 - 0.2, izRot + islandD/2 + 0.2, 'pump_island', true);

    // Two pumps per island (both sides)
    for (const side of [-1, 1]) {
      const px = ix + side * (islandW/2 - 0.6);
      const pz = izRot;

      // Pump body
      makeBox(g, pumpBodyW, pumpBodyH, pumpBodyD, px, pumpBodyH/2 + padY + 0.18, pz, pumpMat, { cast: true, ry: yaw });
      S(px - pumpBodyW/2, px + pumpBodyW/2, padY + 0.18, padY + 0.18 + pumpBodyH, pz - pumpBodyD/2, pz + pumpBodyD/2, 'pump', false);

      // Display screen
      makeBox(g, 0.55, 0.35, 0.06, px, padY + 0.18 + 1.1, pz + side * (pumpBodyD/2 + 0.03), screenMat, { ry: yaw });

      // Hose reel
      makeBox(g, 0.25, 0.25, 0.4, px + side * 0.1, padY + 0.18 + 0.5, pz + side * (pumpBodyD/2 + 0.2), hoseMat, { ry: yaw });

      // Nozzle boot
      makeBox(g, 0.18, 0.22, 0.18, px + side * 0.35, padY + 0.18 + 0.35, pz + side * (pumpBodyD/2 + 0.05), redPaint(), { ry: yaw });
    }

    // Island lighting (under canopy)
    const lightGeo = new THREE.SphereGeometry(0.15, 8, 8);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff8e7 });
    const light = new THREE.Mesh(lightGeo, lightMat);
    light.position.set(ix, canopyClear - 0.3, izRot);
    g.add(light);
  }

  // --- Price Sign (tall pole) ---
  const signH = 10, signW = 4.5, signHt = 3.2;
  const signX = canopyX + canopyW/2 + 3;
  const signZ = -canopyD/2 - 2;
  const [signCx, signCz] = rot(signX, signZ);

  // Pole
  makeBox(g, 0.4, signH, 0.4, signCx, signH/2, signCz, poleMat(), { cast: true, name: 'Price sign pole' });
  S(signCx - 0.2, signCx + 0.2, 0, signH, signCz - 0.2, signCz + 0.2, 'sign_pole', false);

  // Sign box
  const signBg = makeMat(0x0f172a);
  makeBox(g, signW, signHt, 0.25, signCx, signH - signHt/2, signCz, signBg, { cast: true, ry: yaw, name: 'Price sign box' });

  // Price numbers (placeholder)
  const priceMat = makeMat(0x22c55e, { emissive: 0x22c55e, emissiveIntensity: 1.2 });
  for (let row = 0; row < 3; row++) {
    makeBox(g, 1.2, 0.55, 0.15, signCx - 0.8, signH - 0.6 - row * 0.85, signCz + 0.2, priceMat, { ry: yaw });
    makeBox(g, 1.2, 0.55, 0.15, signCx + 0.8, signH - 0.6 - row * 0.85, signCz + 0.2, priceMat, { ry: yaw });
  }

  // --- Brand Sign on Mart Roof ---
  const brandSign = signBoxMaterials(name, '#dc2626', '#fef3c7');
  makeBox(g, 8, 1.2, 0.2, mx, martH + 0.9, mz + martD/2 + 0.3, brandSign, { cast: true, ry: yaw, name: 'Brand sign' });

  // --- Props: Air pump, trash can, propane cage ---
  const rng = rngFor('gas_station_' + name);

  // Air pump
  const [ax, az] = rot(martX - martW/2 - 2.5, martZ + martD/2 + 2);
  makeBox(g, 0.8, 1.8, 0.6, ax, 1.1, az, makeMat(0xef4444, { metalness: 0.3 }), { cast: true, ry: yaw, name: 'Air pump' });
  makeBox(g, 0.12, 2.5, 0.12, ax + 0.4, 1.5, az, poleMat(), { ry: yaw });

  // Trash can
  const [tx, tz] = rot(martX + martW/2 + 2, martZ + martD/2 + 1.5);
  const trash = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.4, 1.1, 8), makeMat(0x374151));
  trash.position.set(tx, 0.55, tz);
  trash.rotation.y = yaw;
  trash.castShadow = true;
  g.add(trash);

  // Propane cage
  const [px, pz] = rot(canopyX + canopyW/2 + 2.5, canopyZ - canopyD/2 - 2);
  const cageMat = makeMat(0x9ca3af, { metalness: 0.5, roughness: 0.5 });
  const cageGeo = new THREE.BoxGeometry(2.2, 1.8, 1.2);
  const cageEdges = new THREE.EdgesGeometry(cageGeo);
  const cageLine = new THREE.LineSegments(cageEdges, new THREE.LineBasicMaterial({ color: 0x6b7280 }));
  cageLine.position.set(px, 0.9, pz);
  cageLine.rotation.y = yaw;
  g.add(cageLine);
  // Tank silhouettes inside
  for (let i = 0; i < 4; i++) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.9, 8), makeMat(0xffffff, { roughness: 0.3 }));
    tank.position.set(px - 0.7 + i * 0.45, 0.9, pz);
    tank.rotation.y = yaw;
    tank.castShadow = true;
    g.add(tank);
  }
  S(px - 1.1, px + 1.1, 0, 1.8, pz - 0.6, pz + 0.6, 'propane_cage', false);

  // --- Ground markings (pump island lines, arrows) ---
  const markY = baseY + padY + 0.015;
  const markMat = whitePaint();
  for (let i = 0; i < islandCount; i++) {
    const iz = -canopyD/2 + (i + 1) * islandSpacing;
    const [ix, izRot] = rot(canopyX, canopyZ + iz);
    // Side lines
    inst(UNIT_BOX, markMat, ix - islandW/2 - 0.1, markY, izRot, 0.12, 0.03, islandD + 0.4, 0, yaw, 0);
    inst(UNIT_BOX, markMat, ix + islandW/2 + 0.1, markY, izRot, 0.12, 0.03, islandD + 0.4, 0, yaw, 0);
    // Crosswalk stripes at ends
    for (const end of [-1, 1]) {
      const ez = izRot + end * (islandD/2 + 0.2);
      for (let s = -1; s <= 1; s += 2) {
        inst(UNIT_BOX, markMat, ix + s * 0.8, markY, ez, 0.6, 0.03, 0.6, 0, yaw, 0);
      }
    }
  }

  // Entry/exit arrows
  const arrowMat = yellowPaint();
  for (const [ax, az, ayaw] of [
    [cx - padW/2 + 3, cz, yaw + Math.PI/2],
    [cx + padW/2 - 3, cz, yaw - Math.PI/2],
  ]) {
    inst(UNIT_BOX, arrowMat, ax, markY, az, 0.3, 0.03, 2.5, 0, ayaw, 0);
    inst(UNIT_BOX, arrowMat, ax, markY, az + 0.5, 0.3, 0.03, 1.5, 0, ayaw + Math.PI/4, 0);
    inst(UNIT_BOX, arrowMat, ax, markY, az - 0.5, 0.3, 0.03, 1.5, 0, ayaw - Math.PI/4, 0);
  }

  // --- Anchors for external reference ---
  const anchors = {
    mart: [mx, baseY + martH/2, mz],
    pumps: [canopyCx, baseY + canopyClear, canopyCz],
    pumpPoints,
    sign: [signCx, baseY + signH - signHt/2, signCz],
    pad: [cx, baseY + padY, cz]
  };

  return { object: g, boxes, anchors };
}

// Prefab registration helper (called by worldRuntime)
export function registerGasStationPrefab(registerBuilder) {
  registerBuilder('gas_station', (row, ctx) => {
    const [x, z] = row.at || [0, 0];
    return buildGasStation({
      parent: ctx?.parent ?? row.parent,
      at: [x, z],
      baseY: row.baseY,
      yaw: row.yaw || 0,
      name: row.name || 'AURA FUEL',
      martColor: row.martColor || 0xf5f0e1,
      roofColor: row.roofColor || 0x9a3412,
      canopyColor: row.canopyColor || 0xdc2626,
      pumps: row.pumps || 2,
      addColliders: row.colliders !== false
    });
  }, {
    params: ['at', 'baseY', 'yaw', 'name', 'martColor', 'roofColor', 'canopyColor', 'pumps', 'colliders'],
    doc: 'Gas station with mart, pump canopy, price sign, and props.'
  });
}

export default { buildGasStation, registerGasStationPrefab, disposeGasStation };
