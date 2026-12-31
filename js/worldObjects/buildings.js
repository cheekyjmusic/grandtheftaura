import { propMesh } from '../propModels.js';
import { plankMaterial } from './planks.js';
import { loadTexture, syncBrightnessBump } from '../assets.js';
import { placeInterior, interiorParts } from '../interiorModels.js';
import * as THREE from 'three';
import { updateLodBranch } from '../perfCull.js';
import { aura, aviationBeacons, enterableZones, mapShapes, registerBuildingLod } from '../state.js';
import { makeMat, regHigh, worldRoot } from '../engine.js';
import {
  UNIT_BOX, addRamp, addSolidBox, flushInstances, makeBox, resolveMat, xform
} from '../worldkit.js';
import { buildSportsCarMesh, buildMotorcycleMesh } from '../vehicleAssets.js';
import {
  flatRoof, foundY, gableRoof, hexStr, mapRect, neon, shell, wallMat, wallWithWindow, zone
} from './shell.js';
import { hedgeMesh, shrubMesh } from './trees.js';

const matCache = new Map();
const M = (hex, opts = {}) => {
  const key = `${hex}|${JSON.stringify(opts)}`;
  let mat = matCache.get(key);
  if (!mat) {
    mat = makeMat(hex, opts);
    if (opts.side !== undefined) mat.side = opts.side;
    if (opts.depthWrite !== undefined) mat.depthWrite = opts.depthWrite;
    matCache.set(key, mat);
  }
  return mat;
};

const basicMatCache = new Map();
const basicMat = (hex, side = THREE.FrontSide) => {
  const key = `${hex}|${side}`;
  let mat = basicMatCache.get(key);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color: hex, side });
    basicMatCache.set(key, mat);
  }
  return mat;
};

const geoCache = new Map();
const sharedGeo = (key, factory) => {
  let g = geoCache.get(key);
  if (!g) {
    g = factory();
    geoCache.set(key, g);
  }
  return g;
};

const WARM_GLOW = () => M(0xfef3c7, { emissive: 0xfbbf24, emissiveIntensity: 1.7, roughness: 0.2 });

function makeBoxBatcher() {
  const buckets = new Map();
  return {
    add(parent, w, h, d, x, y, z, mat, o = {}) {
      const cast = !!o.cast, recv = !!o.recv, order = o.order ?? 0;
      const key = `${parent.uuid}|${mat.uuid}|${cast ? 1 : 0}|${recv ? 1 : 0}|${order}`;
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

export function buildWalkInHouse(o) {
  const w = o.w ?? 15.0, d = o.d ?? 12.5, h = o.h ?? 5.6;
  const { x, z } = o;
  const y = foundY(o.baseY, x, z, w, d, 0.18);
  const wm = o.cabin
    ? M(o.wallColor, { texType: 'wood', repeatX: 3, repeatY: 2, roughness: .85 })
    : wallMat(o.wallColor ?? 0xe2e8f0);
  const rm = M(o.roofColor ?? 0xb91c1c, { texType: 'shingles', repeatX: 4, repeatY: 4, bumpScale: 0.02 });

  const S = shell({
    x, z, y, w, d, h, t: 0.36, doorW: 2.6, doorH: 2.85, wallMat: wm,
    name: o.label || 'Walk-in house',
    back: [2.2, 1.35, 2.0], side: [1.8, 1.35, 2.0], front: [1.45, 1.3, 2.0],
    floorMat: plankMaterial(o.cabin ? 'walnut' : 'oak')
  });
  const { g, solid, minX, maxX, minZ, maxZ } = S;

  const batcher = makeBoxBatcher();
  const B = (p, bw, bh, bd, lx, ly, lz, m, opt = {}) =>
    Array.isArray(m) ? makeBox(p, bw, bh, bd, lx, ly, lz, m, opt) : batcher.add(p, bw, bh, bd, lx, ly, lz, m, opt);

  if (o.foundation) {
    const f = o.foundation, fw = f.w ?? w + 1.6, fd = f.d ?? d + 1.6, fh = f.h ?? 2.4;
    B(worldRoot, fw, fh, fd, x, y - fh / 2, z,
      M(0x57534e, { texType: 'redrock', repeatX: 3, repeatY: 1 }),
      { cast: true, recv: true, name: `${o.label || 'House'} foundation` });
    solid(x - fw / 2, x + fw / 2, y - fh, y, z - fd / 2, z + fd / 2, 'lodge_foundation', true);
  }

  const inn = new THREE.Group();
  inn.userData.studioName = `${o.label || 'Walk-in house'} interior`;
  inn.visible = false;
  g.add(inn);

  const trim = M(0x78350f, { texType: 'wood' });
  for (const s of [-1, 1]) B(g, 0.14, 2.85, 0.44, s * 1.3, 1.425, d / 2 - 0.18, trim);

  const sofa = M(0x334155, { texType: 'fabric', repeatX: 2, repeatY: 4, roughness: 0.95 });
  if (!placeInterior(inn, "sofa", [-w/2+1,.07,-.2], Math.PI/2, [2.5/2.1,.8,1.1/.92], 0x334155)) {
    B(inn, 1.1, 0.72, 2.5, -w / 2 + 1.0, 0.42, -0.2, sofa);
  }

  solid(x - w / 2 + 0.45, x - w / 2 + 1.55, y, y + 0.72, z - 1.45, z + 1.05, 'sofa', true);
  if (!placeInterior(inn, "coffee_table", [-1.5,.07,-.2], Math.PI/2, [1.6,.62/.42,2])) {
    B(inn, 1.1, 0.62, 1.6, -1.5, 0.38, -0.2, trim);
  }

  solid(x - 2.05, x - 0.95, y, y + 0.62, z - 1.0, z + 0.6, 'table', true);

  if (!placeInterior(inn, "counter", [w/2-1.9,.07,-d/2+1], 0, [2.8/.6,1,1.1/.62], 0xe2e8f0)) {
    B(inn, 2.8, 0.94, 1.1, w / 2 - 1.9, 0.54, -d / 2 + 1.0, M(0xe2e8f0, { texType: 'siding' }));
    B(inn, 2.9, 0.09, 1.18, w / 2 - 1.9, 1.05, -d / 2 + 1.0,
      M(0x334155, { texType: 'granite', repeatX: 3, repeatY: 1, roughness: 0.16, clearcoat: 0.9, flatShading: false }));
  }
  solid(x + w / 2 - 3.3, x + w / 2 - 0.5, y, y + 1.02, z - d / 2 + 0.45, z - d / 2 + 1.55, 'counter', true);
  if (!placeInterior(inn, "fridge", [w/2-.9,.07,-d/2+2.3], 0, [.95/.78,2.05/1.85,.95/.72])) {
    B(inn, 0.95, 2.05, 0.95, w / 2 - 0.9, 1.1, -d / 2 + 2.3,
      M(0xdbeafe, { texType: 'brushedsteel', repeatX: 1, repeatY: 2, metalness: 0.9, roughness: 0.22, flatShading: false }));
  }
  solid(x + w / 2 - 1.4, x + w / 2 - 0.4, y, y + 2.07, z - d / 2 + 1.8, z - d / 2 + 2.8, 'fridge', true);

  if (!placeInterior(inn, "bed", [-w/2+1.45,.07,-d/2+1.15], Math.PI/2, [1.4/1.62,.77/.95,2/2.12], 0xb45309)) {
    B(inn, 2.0, 0.55, 1.4, -w / 2 + 1.45, 0.35, -d / 2 + 1.15, M(0x92400e, { texType: 'wood' }));
    B(inn, 1.88, 0.22, 1.28, -w / 2 + 1.45, 0.68, -d / 2 + 1.15,
      M(0xf8fafc, { texType: 'fabric', repeatX: 2, repeatY: 2, roughness: 0.95 }));
  }
  solid(x - w / 2 + 0.45, x - w / 2 + 2.45, y, y + 0.77, z - d / 2 + 0.45, z - d / 2 + 1.85, 'bed', true);
  if (!placeInterior(inn, "rug", [-1.5,.07,-.2], 0, [3.4,1,2.5], 0x0284c7)) {
    B(inn, 3.4, 0.03, 2.5, -1.5, 0.09, -0.2,
      M(0x0284c7, { texType: 'fabric', repeatX: 4, repeatY: 3, roughness: 0.96 }), { recv: true });
  }


  if (o.cabin) {
    const timber = M(0x553321, { texType: 'wood' });
    for (const side of [-1, 1]) {
      B(g, .24, h, .24, side * (w/2-.1), h/2, d/2, timber);
      B(g, .24, 2.8, .24, side * 2.3, 1.4, d/2 + 1.6, timber);
    }
    B(g, 5.3, .18, 2.1, 0, 2.8, d/2 + .85, timber);
    B(g, 5.1, .16, 1.8, 0, 0, d/2 + .9, plankMaterial('aged'), { recv: true });
    solid(x-2.55, x+2.55, y-.08, y+.08, maxZ, maxZ+1.8, 'cabin_porch', true);
    B(g, 1.1, 3, .8, 0, h + 1.1, -d/2+.5, M(0x91482c, {texType: 'brick'}));
    if (!placeInterior(inn, 'fireplace', [0,.08,-d/2+.65])) {
      B(inn, 1.4, 1.3, .9, 0, .73, -d/2+.65, M(0x91482c, {texType: 'brick'}));
    }
    solid(x-.8, x+.8, y, y+1.5, minZ+.2, minZ+1.2, 'fireplace', true);
  }
  gableRoof(g, w, d, h, 2.3, 0.55, rm);
  solid(minX, maxX, y + h - 0.2, y + h, minZ, maxZ, 'roof', true);

  const lod = new THREE.Group();
  const stand = new THREE.Mesh(
    sharedGeo('house_lamp_stand', () => new THREE.CylinderGeometry(0.05, 0.14, 1.5, 8)),
    M(0xfbbf24, { metalness: 0.85 })
  );
  stand.position.set(-w / 2 + 0.9, 0.85, d / 2 - 1.2);
  const shade = new THREE.Mesh(
    sharedGeo('house_lamp_shade', () => new THREE.ConeGeometry(0.28, 0.32, 10)),
    M(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 0.6 })
  );
  shade.position.set(-w / 2 + 0.9, 1.65, d / 2 - 1.2);
  if (!placeInterior(lod, "floor_lamp", [-w/2+.9,.07,d/2-1.2])) lod.add(stand, shade);
  g.add(lod);

  batcher.flush();
  (aura.culls || (aura.culls = [])).push({ g: inn, x, z, r: 65 });
  registerBuildingLod(x, z, lod);

  zone(o.label, minX + 0.3, maxX - 0.3, minZ + 0.3, maxZ - 0.2);
  mapRect(x, z, w, d, hexStr(o.wallColor ?? 0xe2e8f0), '#f59e0b', true);
  return { object: g, boxes: S.boxes, anchors: { door: [x, y, z + d / 2], floor: [x, y, z] } };
}

export function buildSuburbanHouseBase(o) {
  const w = o.w ?? 16.0, d = o.d ?? 13.5, h = o.h ?? 7.4;
  const { x, z } = o, rotY = o.rotY || 0, y = 0.18, t = 0.3;
  const wm = wallMat(o.wallColor ?? 0xf5f5f4, 3, 2);
  const roofHex = o.roofColor ?? 0x6b7280;
  const rm = M(roofHex, { texType: 'shingles', repeatX: 6, repeatY: 6, bumpScale: 0.015 });
  const trim = M(0xfafaf9, { roughness: 0.6 });
  const glass = M(0x93c5fd, { metalness: 0.9, roughness: 0.06, opacity: 0.3, transparent: true });
  const wood = M(0x57534e, { texType: 'wood', repeatX: 2, repeatY: 1, roughness: 0.5 });

  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  g.userData.studioName = 'Hillside residence';
  worldRoot.add(g);

  const batcher = makeBoxBatcher();
  const B = (p, bw, bh, bd, lx, ly, lz, m, opt = {}) =>
    Array.isArray(m) ? makeBox(p, bw, bh, bd, lx, ly, lz, m, opt) : batcher.add(p, bw, bh, bd, lx, ly, lz, m, opt);
  const boxes = [];
  const solidWall = (lx, ly, lz, bw, bh, bd, tag) => {
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const wx = x + c * lx + s * lz, wz = z - s * lx + c * lz;
    const hx = Math.abs(c) * bw / 2 + Math.abs(s) * bd / 2;
    const hz = Math.abs(s) * bw / 2 + Math.abs(c) * bd / 2;
    boxes.push(addSolidBox(wx - hx, wx + hx, y + ly - bh / 2, y + ly + bh / 2, wz - hz, wz + hz, tag, false));
  };

  B(g, w - 0.2, 0.14, d - 0.2, 0, 0.07, 0, M(0xd6d3d1, { texType: 'concrete', repeatX: 6, repeatY: 6 }));
  B(g, w, h, t, 0, h / 2, -d / 2 + t / 2, wm, { cast: true, recv: true });

  B(g, w + 0.1, 0.22, d + 0.1, 0, h * 0.52, 0, trim, { cast: false });

  const front = new THREE.Group();
  front.position.set(0, 0, d / 2 - t / 2);
  for (const s of [-1, 1]) {
    const fw = new THREE.Group();
    fw.position.x = s * w * 0.3;
    wallWithWindow(fw, w * 0.34, h, t, 1.6, 1.35, h * 0.55, wm);
    B(fw, w * 0.32, 1.35, 0.08, 0, h * 0.72, t / 2 + 0.02, glass);
    B(fw, w * 0.34, 0.1, 0.16, 0, h * 0.72 + 0.72, t / 2 + 0.02, trim);
    front.add(fw);
  }
  const doorW = 1.3, doorH = 2.4, sideW = (w * 0.2 - doorW) / 2;
  B(front, sideW, h, t, -(doorW / 2 + sideW / 2), h / 2, 0, wm);
  B(front, sideW, h, t, doorW / 2 + sideW / 2, h / 2, 0, wm);
  B(front, doorW, h - doorH, t, 0, doorH + (h - doorH) / 2, 0, wm);
  B(front, 0.08, doorH, 0.12, doorW / 2 + 0.04, doorH / 2, 0.1, wood);
  B(front, 1.4, 0.08, 0.5, 0, 0, 0, trim);
  g.add(front);

  for (const s of [-1, 1]) {
    const sw = new THREE.Group();
    sw.position.set(s * (w / 2 - t / 2), 0, 0);
    sw.rotation.y = -s * Math.PI / 2;
    wallWithWindow(sw, d - t * 2, h, t, 1.7, 1.35, h * 0.55, wm);
    g.add(sw);
  }

  const roofH = 1.5;
  B(g, w + 1.4, 0.3, d + 1.4, 0, h + 0.15, 0, rm, { cast: true });
  const hip = new THREE.Mesh(
    sharedGeo(`sub_hip_${w}_${d}_${roofH}`, () => new THREE.CylinderGeometry(0.2, Math.max(w, d) * 0.72, roofH, 4)),
    rm
  );
  hip.rotation.y = Math.PI / 4;
  hip.scale.set(1, 1, d / w);
  hip.position.set(0, h + 0.3 + roofH / 2, 0);
  hip.castShadow = true;
  g.add(hip);

  const gw = w * 0.5, gd = d * 0.55, gh = h * 0.5;
  const gx = -w * 0.5 - gw * 0.42, gz = d * 0.18;
  B(g, gw, gh, gd, gx, gh / 2, gz, wm, { cast: true, recv: true });
  B(g, gw + 0.3, 0.3, gd + 0.3, gx, gh + 0.15, gz, trim, { cast: false });
  B(g, gw * 0.8, gh * 0.78, 0.12, gx, gh * 0.39, gz + gd / 2 - 0.06,
    M(0xe7e5e4, { texType: 'siding', repeatX: 3, repeatY: 1 }));

  if (!placeInterior(g, "sofa", [-w*.22,.07,.2], 0, [3.2/2.1,.8,1.0/.92], 0x475569)) {
    B(g, 3.2, 0.72, 1.0, -w * 0.22, 0.42, 0.2, M(0x475569, { texType: 'fabric', roughness: 0.95 }));
  }

  if (!placeInterior(g, "coffee_table", [-w*.22,.07,1.8], 0, [1.6,.48/.42,1/.55])) {
    B(g, 1.6, 0.48, 1.0, -w * 0.22, 0.28, 1.8, wood);
  }

  if (!placeInterior(g, "bed", [w*.25,.07,-d*.22], Math.PI/2, [1.3/1.62,.82/.95,2/2.12])) {
    B(g, 2.0, 0.82, 1.3, w * 0.25, 0.45, -d * 0.22, M(0xf8fafc, { texType: 'fabric', roughness: 0.95 }));
  }

  if (!placeInterior(g, "counter", [w*.28,0,-d*.42], 0, [2.4/.6,1.1,.85/.62])) {
    B(g, 2.4, 1.0, 0.85, w * 0.28, 0.5, -d * 0.42, M(0xe2e8f0, { texType: 'siding' }));
    B(g, 2.5, 0.1, 0.9, w * 0.28, 1.02, -d * 0.42, M(0x334155, { texType: 'granite' }));
  }

  B(g, w * 0.42, 0.18, 1.8, w * 0.16, h * 0.52 + 0.2, d / 2 + 0.7, trim, { cast: true });
  B(g, w * 0.42, 0.9, 0.06, w * 0.16, h * 0.52 + 0.75, d / 2 + 1.55, glass);

  B(g, w * 0.5, 0.5, 0.8, w * 0.12, 0.25, d / 2 + 1.0, M(0xa8a29e, { texType: 'concrete' }));
  g.add(shrubMesh(w*.3,.75,d/2+1,1.2,1.2,1.2));

  const lod = new THREE.Group();
  B(lod, 0.9, 2.4, 0.9, w * 0.28, h + 1.5, -d * 0.15,
    M(0xd6d3d1, { texType: 'concrete', repeatX: 1, repeatY: 2 }), { cast: true });
  g.add(lod);

  const proxy = new THREE.Group();
  proxy.userData.studioName = 'Hillside residence proxy';
  proxy.userData.studioSelectable = false;
  proxy.position.set(x, y, z);
  proxy.rotation.y = rotY;
  worldRoot.add(proxy);
  B(proxy, w, h, d, 0, h / 2, 0, wm, { cast: false, recv: true });
  B(proxy, w + 1.4, 0.3, d + 1.4, 0, h + 0.15, 0, rm, { cast: false, recv: true });

  batcher.flush();
  registerBuildingLod(x, z, g, 32, 44, proxy);

  solidWall(0, h / 2, -d / 2 + t / 2, w, h, t, 'house_back_wall');
  solidWall(-(w + doorW) / 4, h / 2, d / 2 - t / 2, (w - doorW) / 2, h, t, 'house_front_wall');
  solidWall((w + doorW) / 4, h / 2, d / 2 - t / 2, (w - doorW) / 2, h, t, 'house_front_wall');
  solidWall(0, doorH + (h - doorH) / 2, d / 2 - t / 2, doorW, h - doorH, t, 'house_door_header');
  for (const side of [-1, 1]) solidWall(side * (w / 2 - t / 2), h / 2, 0, t, h, d, 'house_side_wall');
  const c = Math.abs(Math.cos(rotY)), s = Math.abs(Math.sin(rotY));
  const ww = w * c + d * s, wd = w * s + d * c;
  const ax = x + Math.sin(rotY) * (d / 2 + 0.9), az = z + Math.cos(rotY) * (d / 2 + 0.9);
  const aw = (w * 0.42) * c + 1.8 * s, ad = (w * 0.42) * s + 1.8 * c;
  boxes.push(addSolidBox(ax - aw / 2, ax + aw / 2, y + h * 0.52, y + h * 0.52 + 0.2, az - ad / 2, az + ad / 2, 'balcony', true));
  mapRect(x, z, ww, wd, hexStr(o.wallColor ?? 0xf5f5f4), '#57534e', false);
  return { object: g, boxes };
}

export function embellishHouse(o) {
  const w = o.w ?? 16.0, d = o.d ?? 13.5;
  const g = new THREE.Group();
  g.position.set(o.x, 0.18, o.z);
  g.rotation.y = o.rotY || 0;
  worldRoot.add(g);

  const batcher = makeBoxBatcher();
  const concrete = M(0xd6d3d1, { texType: 'concrete', repeatX: 4, repeatY: 4 });
  const metal = M(0x44403c, { metalness: 0.7, roughness: 0.35 });
  const add = (sx, sy, sz, m, px, py, pz, cast = false) => batcher.add(g, sx, sy, sz, px, py, pz, m, { cast });

  add(w * 0.5, 0.1, d * 0.6, concrete, -w * 0.5 - w * 0.2, 0.05, d * 0.2, false);
  add(w + 1.2, 0.5, 0.4, concrete, 0, 0.25, d / 2 + 3.6, true);
  g.add(hedgeMesh(0,.55,d/2+3.6,w+.6,.6,.5));
  add(0.1, 1.1, 0.1, metal, w * 0.55, 0.55, d / 2 + 2.6, false);
  add(0.45, 0.3, 0.3, metal, w * 0.55, 1.2, d / 2 + 2.6, false);

  const shrub = shrubMesh(-w*.42,1.2,d/2+1.4,1.4,2.4,1.4);
  shrub.castShadow = true;
  g.add(shrub);

  batcher.flush();
  return g;
}

export function buildSuburbanHouse(o) {
  const rec = buildSuburbanHouseBase(o);
  embellishHouse(o);
  return rec;
}

export function buildPawnShop(x, z) {
  const w = 22, d = 18, y = 0.18;
  const S = shell({ x, z, y, w, d, h: 4.7, t: 0.36, doorW: 2.8, doorH: 2.9,
    wallMat: M(0x9d5948, { texType: 'brick', wallDetail: true, roughness: .9 }), name: 'LOS AURA PAWN', doorStyle: 'glass',
    side: [2.2, 1.4, 2.0], front: 'auto', floorMat: M(0xd6d3d1, { texType: 'concrete' }) });
  const { g, solid } = S;
  const wood = M(0x643921, { texType: 'wood', roughness: .45 });
  const trim = M(0x382419, { texType: 'wood', roughness: .35 });
  const metal = M(0x312c28, { metalness: .65 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xbce5e9, transparent: true, opacity: .18, roughness: .08, depthWrite: false });
  const cream = M(0xe2d6c2, { roughness: .78 });
  const warm = M(0xffe2a9, { emissive: 0xffc675, emissiveIntensity: 1.8 });
  flatRoof(S, metal, { over: .6, thick: .36 });
  const inn = new THREE.Group();
  inn.userData.studioName = 'Pawn shop showroom';
  g.add(inn);
  const box = (w, h, d, px, py, pz, m) => makeBox(inn, w, h, d, px, py, pz, m);
  const goods = ['table_lamp', 'clay_pot', 'safe', 'wall_art', 'clay_pot', 'table_lamp'];
  const jewelry = [0xd4af37, 0xb5bac1, 0xc98744];
  function displayCase(px, pz, length, rotation) {
    const display = new THREE.Group();
    display.position.set(px, .09, pz);
    display.rotation.y = rotation;
    inn.add(display);
    const B = (w,h,d,x,y,z,m) => makeBox(display,w,h,d,x,y,z,m);
    B(length,.53,1.12,0,.265,0,wood);
    B(length+.06,.06,1.18,0,.56,0,trim);
    B(length,.035,1.12,0,.92,0,glass);
    for (const edge of [-.56,.56]) {
      B(length,.34,.025,0,.74,edge,glass);
      B(length,.04,.045,0,.92,edge,metal);
    }
    for (const end of [-length/2,length/2]) B(.025,.34,1.12,end,.74,0,glass);
    for (let i=0;i<Math.floor(length/1.05);i++) {
      const sx=-length/2+.54+i*1.05;
      B(.94,.035,.85,sx,.61,0,M(i%2?0x202c33:0x493332));
      placeInterior(display,goods[i%goods.length],[sx,.64,-.19],0,[.30,.30,.30]);
      for (let j=0;j<3;j++) {
        const ring=new THREE.Mesh(sharedGeo('pawn_jewelry_ring',()=>new THREE.TorusGeometry(.065,.013,6,12)),M(jewelry[j],{metalness:.8,roughness:.2}));
        ring.rotation.x=-Math.PI/2;
        ring.position.set(sx-.24+j*.23,.66,.22);
        display.add(ring);
      }
      if(i>0) B(.035,.34,1.12,sx-.52,.74,0,metal);
    }
    const halfX=rotation? .58:length/2, halfZ=rotation?length/2:.58;
    solid(x+px-halfX,x+px+halfX,y,y+1.04,z+pz-halfZ,z+pz+halfZ,'pawn_case',true);
  }
  // Two side counters frame a wide aisle; the rear counter is the checkout.
  displayCase(-5.4,-.9,9.8,Math.PI/2);
  displayCase(5.4,-.9,9.8,Math.PI/2);
  displayCase(0,-5.9,8.2,0);
  // Built-in display cabinetry follows both side walls behind the counters.
  for (const side of [-1,1]) {
    const cabinetX=side*9.95, face=-side*Math.PI/2;
    for (const bayZ of [-6,-2.8,.4,3.6,6.8]) {
      const cabinet=new THREE.Group(); cabinet.position.set(cabinetX,.12,bayZ); cabinet.rotation.y=face; inn.add(cabinet);
      const B=(w,h,d,x,y,z,m)=>makeBox(cabinet,w,h,d,x,y,z,m);
      B(2.9,3.15,.12,0,1.58,-.32,wood);
      B(2.9,.56,.77,0,.28,0,trim);
      for(const px of [-1.44,1.44]) B(.12,3.15,.77,px,1.58,0,wood);
      for(const shelfY of [.61,1.35,2.09,2.83]) {
        B(2.86,.09,.73,0,shelfY,0,wood);
        B(2.73,.035,.035,0,shelfY+.055,.35,warm);
        for(let slot=0;slot<3;slot++) {
          const type=goods[(slot+Math.round(shelfY*3)+Math.round(bayZ+8))%goods.length];
          placeInterior(cabinet,type,[-.87+slot*.87,shelfY+.07,0],0,[.78,.78,.78]);
        }
      }
      solid(x+cabinetX-.42,x+cabinetX+.42,y,y+3.28,z+bayZ-1.5,z+bayZ+1.5,'pawn_display',false);
    }
  }
  for(const px of [-8,-5.5,5.5,8]) placeInterior(inn,'wall_art',[px,2.5,-8.65],0,[1.2,1.2,1.2]);
  placeInterior(inn,'safe',[-7,.1,-7.55],0,[1,1,1]);
  placeInterior(inn,'desk',[3,.1,-7.55],0,[1,1,1]);
  placeInterior(inn,'television',[7,1.05,-8.2],0,[1,1,1]);
  placeInterior(inn,'tv_stand',[7,.1,-8.2],0,[1.4,1.8,1]);
  // Recessed ceiling and continuous coves light the brick and glass displays.
  box(w-.75,.13,d-.75,0,4.35,0,cream);
  for(const px of [-8,8]) {
    box(3.7,.24,d-.8,px,4.04,0,cream);
    box(.12,.045,d-.8,px*.78,3.9,0,warm);
    for(const pz of [-6,-3,0,3,6]) {
      const lamp=new THREE.Mesh(sharedGeo('pawn_downlight',()=>new THREE.CylinderGeometry(.13,.13,.035,16)),warm);
      lamp.position.set(px,3.9,pz); inn.add(lamp);
    }
  }
  for(const pz of [-5,0,5]) {
    placeInterior(inn,'ceiling_light',[0,4.13,pz]);
    const light=new THREE.PointLight(0xffdfae,24,14,2);
    light.position.set(0,3.9,pz);inn.add(light);
  }
  // Queue posts keep the checkout aisle readable while leaving room for bulky goods.
  for(const pz of [-3,-1,1]) {
    const base=new THREE.Mesh(sharedGeo('pawn_post_base',()=>new THREE.CylinderGeometry(.20,.24,.055,16)),metal);
    base.position.set(-1.8,.13,pz);inn.add(base);
    box(.065,.94,.065,-1.8,.61,pz,metal);
  }
  for(const pz of [-2,0]) box(.045,.08,1.95,-1.8,1.02,pz,trim);
  const paint = M(0xb91c1c);
  for (const px of [-3.4,2.6]) box(.16,.04,3,px,.24,6.4,paint);
  for (const pz of [4.9,7.9]) box(6,.04,.16,-.4,.24,pz,paint);
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas'); canvas.width=512; canvas.height=128;
    const ctx = canvas.getContext('2d'); ctx.fillStyle='#b91c1c'; ctx.font='bold 62px sans-serif'; ctx.textAlign='center'; ctx.fillText('Big items here',256,88);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace=THREE.SRGBColorSpace;
    const marker = new THREE.Mesh(new THREE.PlaneGeometry(5,1.25),new THREE.MeshBasicMaterial({ map:texture, transparent:true, depthWrite:false }));
    marker.rotation.x=-Math.PI/2; marker.position.set(-.4,.27,6.4); inn.add(marker);
  }
  (aura.culls || (aura.culls = [])).push({ g: inn, x, z, r: 90 });
  // Asphalt forecourt, six marked parking bays and a clear entrance walkway.
  const asphalt=M(0x34373a,{texType:'road',roughness:.95});
  const stripe=M(0xe5e1d7,{roughness:.9});
  makeBox(g,24,.12,14,0,.10,16,asphalt,{recv:true});
  for(const side of [-1,1]) {
    for(const offset of [3.1,6.0,8.9,11.8]) makeBox(g,.09,.018,5.7,side*offset,.17,13.3,stripe);
    makeBox(g,8.7,.018,.09,side*7.45,.17,10.45,stripe);
  }
  makeBox(g,2.4,.05,3.2,0,.16,10.55,cream,{recv:true});
  zone('LOS AURA PAWN SHOP', S.minX+.3,S.maxX-.3,S.minZ+.3,S.maxZ-.2);
  mapRect(x,z,w,d,'#647461','#d5b272',true);
  return { object:g, boxes:S.boxes, interior:inn };
}

export function buildHotdogStore(x, z) {
  const w = 11.4, d = 9.6, h = 4.2, y = 0.18;
  const S = shell({
    x, z, y, w, d, h, t: 0.36, doorW: 2.8, doorH: 2.9,
    wallMat: wallMat(0xfef08a), name: 'AURA HOTDOGS', doorStyle: 'glass',
    side: [2.2, 1.4, 2.0], front: 'auto',
    floorMat: M(0xf8fafc, { texType: 'cobblestone', repeatX: 6, repeatY: 6, roughness: 0.5 })
  });
  const { g, solid, minX, maxX, minZ, maxZ } = S;
  const red = M(0xdc2626, { roughness: 0.45 });
  flatRoof(S, red, { over: 0.6, thick: 0.36 });

  const batcher = makeBoxBatcher();
  const B = (p, bw, bh, bd, lx, ly, lz, m, opt = {}) =>
    Array.isArray(m) ? makeBox(p, bw, bh, bd, lx, ly, lz, m, opt) : batcher.add(p, bw, bh, bd, lx, ly, lz, m, opt);

  const mascot = new THREE.Group();
  mascot.position.set(0, h + 1.15, 0.5);
  const bunGeo = sharedGeo('hd_bun', () => new THREE.CapsuleGeometry(0.45, 2.6, 6, 10));
  const bunMat = M(0xd97706, { roughness: 0.6 });
  const bun = new THREE.Mesh(bunGeo, bunMat);
  bun.rotation.z = Math.PI / 2;
  bun.position.set(0, 0, 0.24);
  const bun2 = new THREE.Mesh(bunGeo, bunMat);
  bun2.rotation.z = Math.PI / 2;
  bun2.position.set(0, 0, -0.24);
  const wiener = new THREE.Mesh(
    sharedGeo('hd_wiener', () => new THREE.CapsuleGeometry(0.36, 3.1, 6, 10)),
    M(0xb91c1c, { roughness: 0.35 })
  );
  wiener.rotation.z = Math.PI / 2;
  wiener.position.y = 0.12;
  B(mascot, 2.9, 0.08, 0.12, 0, 0.48, 0, M(0xfacc15));
  mascot.add(bun, bun2, wiener);
  g.add(mascot);
  neon(g, 'AURA HOTDOGS', 0, 3.55, d / 2 + 0.08, '#991b1b', '#fef08a', 5.2, 1.05);

  const inn = new THREE.Group();
  inn.userData.studioName = 'Hotdog store interior';
  inn.visible = false;
  g.add(inn);

  B(inn, 4.4, 1.0, 1.0, -2.4, 0.55, -0.5, red);
  B(inn, 4.5, 0.1, 1.1, -2.4, 1.08, -0.5, M(0xf8fafc, { metalness: 0.7 }));
  solid(x - 4.6, x - 0.2, y, 1.25, z - 1.05, z + 0.05, 'hd_counter', true);
  B(inn, 6.8, 0.96, 1.1, 0, 0.54, -d / 2 + 1.15,
    M(0x334155, { texType: 'brushedsteel', metalness: 0.85 }));
  solid(x - 3.4, x + 3.4, y, 1.25, minZ + 0.6, minZ + 1.75, 'hd_back_counter', true);

  const vat = new THREE.Mesh(
    sharedGeo('hd_vat', () => new THREE.CylinderGeometry(0.48, 0.44, 0.65, 14)),
    M(0xe2e8f0, { metalness: 0.92, roughness: 0.18 })
  );
  vat.position.set(2.4, 1.32, -d / 2 + 1.15);
  const liquid = new THREE.Mesh(
    sharedGeo('hd_liquid', () => new THREE.CylinderGeometry(0.42, 0.42, 0.06, 14)),
    M(0xf97316, { emissive: 0xea580c, emissiveIntensity: 0.55 })
  );
  liquid.position.set(2.4, 1.63, -d / 2 + 1.15);
  neon(inn, 'SAUSAGE REFILL VAT  [E]', 2.4, 2.35, -d / 2 + 0.45, '#7f1d1d', '#fef08a', 3.4, 0.62);
  const ring = new THREE.Mesh(
    sharedGeo('hd_ring', () => new THREE.RingGeometry(0.85, 1.15, 22)),
    basicMat(0xfacc15, THREE.DoubleSide)
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(2.4, 0.10, -2.2);
  inn.add(vat, liquid, ring);

  batcher.flush();
  (aura.culls || (aura.culls = [])).push({ g: inn, x, z, r: 65 });

  zone('AURA HOTDOGS STORE', minX + 0.3, maxX - 0.3, minZ + 0.3, maxZ - 0.2);
  mapRect(x, z, w, d, '#ef4444', '#facc15', true);
  return {
    object: g,
    boxes: S.boxes,
    interior: inn,
    anchors: { refill: [x + 2.4, y, z - 2.2] },
    refill: { x: x + 2.4, y, z: z - 2.2, label: 'AURA HOTDOGS SAUSAGE VAT' }
  };
}

function buildSunnyvaleGallery(x, z) {
  const w = 64, d = 32, h = 12, y = .18;
  const name = 'AURA EXOTIC MOTORS';
  const stone = M(0x202329, { texType: 'granite', roughness: .32 });
  const gold = M(0xe4b66f, { metalness: .76, roughness: .23 });
  const walnut = M(0x633521, { texType: 'wood', roughness: .44 });
  const marble = M(0xfff3de, { texType: 'marble', repeatX: 10, repeatY: 5, roughness: .19, clearcoat: .8 });
  const carpet = M(0xa40c23, { texType: 'cloth', roughness: .94 });
  const light = WARM_GLOW();
  const glass = M(0xb9e2ed, { glass: true, transparent: true, opacity: .17, roughness: .07, depthWrite: false });
  glass.userData.buildingWindow = true;
  const S = shell({
    x, z, w, d, h, y, name, t: .45, doorW: 10, doorH: 7, door: false,
    wallMat: stone, floorMat: marble, floorT: .1,
    glazing: { showroom: true, height: 9.5, frame: gold, glass }
  });
  const { g, solid, minX, maxX, minZ, maxZ } = S;
  flatRoof(S, stone, { over: 2.4, thick: .5 });
  solid(minX, maxX, y, y + .1, minZ, maxZ, 'dealer_floor', true);
  const batch = makeBoxBatcher();
  const box = (mat, width, height, depth, cx, cy, cz) =>
    batch.add(g, width, height, depth, cx, cy, cz, mat, { recv: true });

  // Stepped cornice and a deep, illuminated porte-cochère.
  for (const level of [9.55, 11.85, 12.48]) {
    box(gold, 66.6, .12, .24, 0, level, 17.15);
    for (const side of [-1, 1]) box(gold, .24, .12, 34.4, side * 33.15, level, 0);
  }
  box(stone, 66.2, 2.3, 34.2, 0, 10.7, 0);
  box(light, 65.6, .07, .12, 0, 9.49, 17);
  box(stone, 14, .55, 6, 0, 7.15, 18);
  box(gold, 14.1, .1, 6.1, 0, 7.4, 18);
  for (let i = -13; i <= 13; i++) {
    box(i % 4 === 0 ? light : walnut, .32, .09, 5, i * .49, 6.84, 18.45);
  }
  neon(g, name, 0, 10.72, 17.26, '#17191e', '#ffe0a2', 17, 1.65);
  for (const side of [-1, 1]) {
    for (const cx of [5.75, 31.25]) {
      box(marble, 1.45, 9.5, .7, side * cx, 4.75, 16.2);
      for (const offset of [-.52, -.26, 0, .26, .52]) {
        box(gold, .075, 9.5, .13, side * cx + offset, 4.75, 16.59);
      }
    }
    for (let i = 0; i < 23; i++) {
      box(gold, .09, 1.7, .18, side * (10 + i), 10.7, 17.16);
    }
  }

  // Gold-edged velvet runners, flush display discs and suspended halo lights.
  function runner(cx, cz, width, depth) {
    box(carpet, width, .026, depth, cx, .114, cz);
    for (const side of [-1, 1]) {
      for (const inset of [.09, .2]) box(gold, .034, .009, depth, cx + side * (width / 2 - inset), .131, cz);
    }
  }
  runner(0, 3.5, 5.6, 25);
  // Velvet ropes follow the pedestrian entrance, clear of the display lanes.
  const posts = [], caps = [];
  const cord = sharedGeo('gallery_cord', () => new THREE.TubeGeometry(
    new THREE.QuadraticBezierCurve3(new THREE.Vector3(), new THREE.Vector3(0, -.7, 1.5), new THREE.Vector3(0, 0, 3)),
    12, .047, 6, false
  ));
  const ropes = [];
  for (const side of [-1, 1]) {
    const px = side * 3.25;
    for (let pz = 3; pz <= 15; pz += 3) {
      box(stone, .46, .09, .46, px, .145, pz);
      xform(posts, px, .68, pz);
      xform(caps, px, 1.21, pz);
      if (pz < 15) xform(ropes, px, 1.12, pz);
    }
    const labelX = side * 12.25;
    box(stone, 3.2, 1.28, .62, labelX, .74, 3);
    box(gold, 3.25, .06, .68, labelX, 1.4, 3);
    neon(g, side < 0 ? 'APEX GT' : 'MIDNIGHT', labelX, .86, 3.43, '#181920', '#ffdf96', 3, .66);
    solid(x + labelX - 1.6, x + labelX + 1.6, y, y + 1.43, z + 2.69, z + 3.31, 'dealer_plinth', true);
    for (const px of [5.72, 30.9]) placeInterior(g, 'plant', [side * px, .1, 14], 0, [2, 2, 2]);
  }
  flushInstances(g, sharedGeo('gallery_post', () => new THREE.CylinderGeometry(.04, .065, 1, 12)), gold, posts);
  flushInstances(g, sharedGeo('gallery_cap', () => new THREE.SphereGeometry(.1, 12, 8)), gold, caps);
  flushInstances(g, cord, carpet, ropes);
  const halos = [];
  const discs = [];
  for (const cx of [-18.5, 18.5]) {
    runner(cx, 6.5, 4.6, 19);
    xform(discs, cx, .145, -3, 5, .09, 5);
    xform(halos, cx, .194, -3, 4.86, 4.86, 4.86, Math.PI / 2);
    for (const radius of [3.2, 4.4, 5.6]) {
      const level = 5.6 + radius * .55;
      xform(halos, cx, level, -3, radius, radius, radius, Math.PI / 2);
      for (const side of [-1, 1]) box(gold, .04, h - level, .04, cx + side * radius, (h + level) / 2, -3);
    }
    for (const side of [-1, 1]) {
      box(walnut, .4, .38, 30, cx + side * 6, 9.34, 0);
      box(light, .08, .04, 29, cx + side * 6, 9.13, 0);
    }
  }
  flushInstances(g, sharedGeo('gallery_disc', () => new THREE.CylinderGeometry(1, 1, 1, 64)), stone, discs);
  flushInstances(g, sharedGeo('gallery_halo', () => new THREE.TorusGeometry(1, .012, 8, 64)), light, halos);

  // Ribbed walnut backdrop, reception and two furnished consultation salons.
  for (let i = -61; i <= 61; i++) box(walnut, .27, 9.5, .32, i * .5, 4.75, -15.35);
  neon(g, 'A U R A', 0, 5.8, -15, '#221814', '#ffe5ae', 10, 2.7);
  box(marble, 9, 1.12, 1.65, 0, .66, -9.8);
  box(gold, 9.1, .09, 1.75, 0, 1.23, -9.8);
  box(light, 8.8, .06, .08, 0, .25, -8.96);
  solid(x - 4.5, x + 4.5, y, y + 1.28, z - 10.63, z - 8.97, 'reception', true);
  for (const side of [-1, 1]) {
    const cx = side * 26;
    placeInterior(g, 'chair', [side * 2, .1, -11.5]);
    placeInterior(g, 'sofa', [cx, .1, -12.7], 0, [1.55, 1, 1], 0x732034);
    placeInterior(g, 'coffee_table', [cx, .1, -10.9], 0, [1.6, 1, 1.3]);
    placeInterior(g, 'floor_lamp', [cx + side * 2.3, .1, -12.7]);
    for (const px of [6, 30]) placeInterior(g, 'plant', [side * px, .1, -13], 0, [2, 2, 2]);
    solid(x + cx - 1.6, x + cx + 1.6, y, y + .95, z - 13.16, z - 12.24, 'sofa', true);
    solid(x + cx - .8, x + cx + .8, y, y + .52, z - 11.26, z - 10.54, 'coffee_table', true);
  }
  batch.flush();
  zone(name, minX + .5, maxX - .5, minZ + .5, maxZ - .3);
  mapRect(x, z, w, d, '#202329', '#e4b66f', true);
  return { object: g, boxes: S.boxes, anchors: {
    turntable: [x - 18.5, y + .19, z - 3], turntable2: [x + 18.5, y + .19, z - 3],
    office: [x, y, z - 11.5], lounge: [x - 26, y, z - 11], driveExit: [x, y, maxZ + 3]
  } };
}

export function buildCarDealership(x, z, sunnyvale = false) {
  if (sunnyvale) return buildSunnyvaleGallery(x, z);
  const w = 64, d = 32, h = 7.0, y = 0.18;
  const dark = M(0x1e293b, { texType: 'concrete', repeatX: 5, repeatY: 2, roughness: 0.45 });
  const wallMatOffice = M(0x0f172a, { texType: 'concrete', wallDetail: true, roughness: 0.5 });
  const trim = M(0xf59e0b, { metalness: 0.85, roughness: 0.2 });
  const glass = M(0x88ccff, { texType: 'glass', metalness: 0.95, roughness: 0.05, opacity: 0.22, transparent: true });
  const marbleFloor = M(0xf8fafc, { texType: 'marble', repeatX: 12, repeatY: 8, roughness: 0.12, clearcoat: 0.95, flatShading: false });
  const woodTrim = M(0x451a03, { texType: 'wood', roughness: 0.4 });
  const warmGlow = WARM_GLOW();

  const S = shell({
    x, z, y, w, d, h, t: 0.45, doorW: 10.0, doorH: 4.8, wallMat: dark,
    name: 'AURA EXOTIC MOTORS', mullions: false,
    side: [d - 4, 3.2, 2.4], front: 'auto',
    floorMat: marbleFloor
  });
  const { g, solid, minX, maxX, minZ, maxZ } = S;
  flatRoof(S, dark, { over: 1.0, thick: 0.45 });

  const batcher = makeBoxBatcher();
  const B = (p, bw, bh, bd, lx, ly, lz, m, opt = {}) =>
    Array.isArray(m) ? makeBox(p, bw, bh, bd, lx, ly, lz, m, opt) : batcher.add(p, bw, bh, bd, lx, ly, lz, m, opt);

  B(g, w + 1.2, 0.35, d + 1.2, 0, h + 0.05, 0, trim, { cast: false });

  const inn = new THREE.Group();
  inn.userData.studioName = 'Dealership showroom interior';
  inn.visible = false;
  g.add(inn);

  for (const cx of [-22, -8, 8, 22]) {
    for (const cz of [-d / 2 + 2, d / 2 - 2]) {
      B(inn, 0.6, h, 0.6, cx, h / 2, cz, trim, { cast: false });
    }
  }

  const driveLaneMat = M(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.4 });
  B(inn, 0.15, 0.02, d - 4, -4.8, 0.02, 0, driveLaneMat);
  B(inn, 0.15, 0.02, d - 4, 4.8, 0.02, 0, driveLaneMat);

  const ttBaseGeo = sharedGeo('dealer_tt_base', () => new THREE.CylinderGeometry(4.8, 4.8, 0.25, 32));
  const ttBaseMat = M(0x0f172a, { metalness: 0.85, roughness: 0.2 });
  const ttRingGeo = sharedGeo('dealer_tt_ring', () => new THREE.RingGeometry(4.8, 5.1, 32));
  const ttRingMat = basicMat(0xf59e0b, THREE.DoubleSide);

  for (const tx of [-18, 18]) {
    const tt = new THREE.Group();
    tt.position.set(tx, 0.2, -3);
    const ttBase = new THREE.Mesh(ttBaseGeo, ttBaseMat);
    ttBase.position.y = 0.125;
    const ttRing = new THREE.Mesh(ttRingGeo, ttRingMat);
    ttRing.rotation.x = -Math.PI / 2;
    ttRing.position.y = 0.26;
    tt.add(ttBase, ttRing);
    inn.add(tt);
  }

  const apexCar = buildSportsCarMesh({
    name: 'AURA APEX GT SUPERCAR',
    bodyHex: 0xf97316,
    accentHex: 0x0f172a,
    x: -18, y: 0.2, z: -3,
    yaw: 0,
    scale: 1.35,
    isSupercar: true,
    isCoupe: true
  });
  apexCar.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  inn.add(apexCar.root);

  const crimsonCar = buildSportsCarMesh({
    name: 'CRIMSON SPORTS COUPE',
    bodyHex: 0xdc2626,
    accentHex: 0xf8fafc,
    x: 18, y: 0.2, z: -3,
    yaw: 0,
    scale: 1.35,
    isSupercar: false,
    isCoupe: true
  });
  crimsonCar.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  inn.add(crimsonCar.root);

  const bike = buildMotorcycleMesh({
    name: 'AURA STREET BIKE',
    bodyHex: 0x1e293b,
    accentHex: 0xfbbf24,
    x: 0, y: 0.2, z: 6,
    yaw: Math.PI,
    scale: 1.35
  });
  bike.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  inn.add(bike.root);

  const bikeStand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 0.12, 24),
    M(0x334155, { metalness: 0.8, roughness: 0.2 })
  );
  bikeStand.position.set(0, 0.06, 6);
  bikeStand.castShadow = true;
  inn.add(bikeStand);

  solid(x - 22.8, x - 13.2, y, y + 0.5, z - 7.8, z + 1.8, 'turntable_1', true);
  solid(x + 13.2, x + 22.8, y, y + 0.5, z - 7.8, z + 1.8, 'turntable_2', true);

  const chandelier = new THREE.Group();
  chandelier.position.set(0, h - 0.6, -2);
  const goldMat = M(0xf59e0b, { metalness: 0.95, roughness: 0.1, clearcoat: 0.9 });

  const ringOuter = new THREE.Mesh(
    sharedGeo('dealer_ch_outer', () => new THREE.TorusGeometry(2.6, 0.05, 12, 36)),
    goldMat
  );
  ringOuter.rotation.x = Math.PI / 2;
  ringOuter.position.y = -0.5;
  const ringInner = new THREE.Mesh(
    sharedGeo('dealer_ch_inner', () => new THREE.TorusGeometry(1.4, 0.04, 12, 28)),
    goldMat
  );
  ringInner.rotation.x = Math.PI / 2;
  ringInner.position.y = -1.1;
  chandelier.add(ringOuter, ringInner);

  const crystalMat = M(0xfffbeb, { emissive: 0xfef08a, emissiveIntensity: 1.5, opacity: 0.9, transparent: true });
  const orbT = [];
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    xform(orbT, Math.cos(angle) * 2.6, h - 1.25, -2 + Math.sin(angle) * 2.6, 0.24, 0.24, 0.24);
  }
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    xform(orbT, Math.cos(angle) * 1.4, h - 1.82, -2 + Math.sin(angle) * 1.4, 0.20, 0.20, 0.20);
  }
  flushInstances(inn, sharedGeo('dealer_orb', () => new THREE.SphereGeometry(0.5, 10, 10)),
    crystalMat, orbT, { name: 'Dealership chandelier crystals', cast: false });
  inn.add(chandelier);

  for (const lx of [-18, 0, 18]) {
    B(inn, 0.45, 0.08, 18, lx, h - 0.32, 0, warmGlow, { cast: false });
  }

  const offW = 10, offD = 10;
  const officeX = w / 2 - offW / 2 - 1;
  const officeZ = -d / 2 + offD / 2 + 1;
  const offH = h - 0.2;
  const wallThick = 0.28;

  B(inn, wallThick, offH, offD, officeX - offW / 2, y + offH / 2, officeZ, wallMatOffice);
  solid(x + officeX - offW / 2 - wallThick / 2, x + officeX - offW / 2 + wallThick / 2, y, y + offH, z + officeZ - offD / 2, z + officeZ + offD / 2, 'office_wall_left', true);

  const doorW = 2.2, doorH = 3.2;
  const frontZ = officeZ + offD / 2;
  const leftSegW = (offW - doorW) / 2;
  const leftSegX = officeX - offW / 2 + leftSegW / 2;
  B(inn, leftSegW, offH, wallThick, leftSegX, y + offH / 2, frontZ, wallMatOffice);
  solid(x + leftSegX - leftSegW / 2, x + leftSegX + leftSegW / 2, y, y + offH, z + frontZ - wallThick / 2, z + frontZ + wallThick / 2, 'office_wall_front_l', true);

  const rightSegX = officeX + offW / 2 - leftSegW / 2;
  B(inn, leftSegW, offH, wallThick, rightSegX, y + offH / 2, frontZ, wallMatOffice);
  solid(x + rightSegX - leftSegW / 2, x + rightSegX + leftSegW / 2, y, y + offH, z + frontZ - wallThick / 2, z + frontZ + wallThick / 2, 'office_wall_front_r', true);

  const doorCenterX = officeX;
  B(inn, doorW + 0.2, offH - doorH, wallThick, doorCenterX, y + doorH + (offH - doorH) / 2, frontZ, wallMatOffice);
  solid(x + doorCenterX - doorW / 2, x + doorCenterX + doorW / 2, y + doorH, y + offH, z + frontZ - wallThick / 2, z + frontZ + wallThick / 2, 'office_door_header', true);

  B(inn, 0.12, doorH, wallThick + 0.08, doorCenterX - doorW / 2, y + doorH / 2, frontZ, woodTrim);
  B(inn, 0.12, doorH, wallThick + 0.08, doorCenterX + doorW / 2, y + doorH / 2, frontZ, woodTrim);
  B(inn, doorW + 0.24, 0.14, wallThick + 0.08, doorCenterX, y + doorH, frontZ, woodTrim);
  B(inn, offW, 0.2, offD, officeX, y + offH, officeZ, dark);

  B(inn, 3.2, 0.78, 1.4, officeX, y + 0.39, officeZ - 1.5, woodTrim);
  B(inn, 3.3, 0.08, 1.5, officeX, y + 0.82, officeZ - 1.5, M(0x0f172a, { roughness: 0.2 }));
  B(inn, 0.9, 0.52, 0.08, officeX, y + 1.12, officeZ - 1.4, resolveMat('screen'));
  B(inn, 0.8, 1.15, 0.8, officeX, y + 0.58, officeZ - 2.8, M(0x1e293b, { texType: 'leather', roughness: 0.4 }));

  for (const cs of [-1.1, 1.1]) {
    B(inn, 0.7, 0.85, 0.7, officeX + cs, y + 0.42, officeZ - 0.2, M(0x334155, { texType: 'leather', roughness: 0.5 }));
  }
  B(inn, 2.8, 2.4, 0.6, officeX - offW / 2 + 1.8, y + 1.2, officeZ - offD / 2 + 0.4, woodTrim);
  neon(inn, 'EXECUTIVE SUITE', doorCenterX, y + doorH + 0.4, frontZ + 0.16, '#0f172a', '#f59e0b', 3.8, 0.45);

  const loungeX = -w / 2 + 7;
  const loungeZ = -d / 2 + 7;
  const leather = M(0x0f172a, { texType: 'leather', repeatX: 3, repeatY: 2, roughness: 0.3 });
  const fabric = M(0x334155, { texType: 'fabric', repeatX: 4, repeatY: 3, roughness: 0.9 });
  const rugMat = M(0x1e1b4b, { texType: 'fabric', repeatX: 6, repeatY: 6, roughness: 0.96 });
  const velvetMat = M(0x991b1b, { texType: 'fabric', roughness: 0.85 });
  const pillowGold = M(0xd97706, { texType: 'fabric', roughness: 0.75 });
  const pillowSlate = M(0x1e293b, { texType: 'leather', roughness: 0.35 });
  const vipGlowMat = M(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 1.35 });

  B(inn, 7.6, 0.03, 7.4, loungeX - 1.2, 0.02, loungeZ - 0.8, rugMat, { recv: true });
  B(inn, 7.8, 0.025, 0.12, loungeX - 1.2, 0.02, loungeZ - 4.5, trim);
  B(inn, 7.8, 0.025, 0.12, loungeX - 1.2, 0.02, loungeZ + 2.9, trim);
  B(inn, 0.12, 0.025, 7.4, loungeX - 5.05, 0.02, loungeZ - 0.8, trim);
  B(inn, 0.12, 0.025, 7.4, loungeX + 2.65, 0.02, loungeZ - 0.8, trim);

  B(inn, 7.5, 0.45, 2.2, loungeX - 1.0, 0.23, loungeZ - 3.2, fabric);
  B(inn, 2.2, 0.45, 5.0, loungeX - 3.65, 0.23, loungeZ + 0.4, fabric);
  B(inn, 7.5, 0.65, 0.4, loungeX - 1.0, 0.78, loungeZ - 4.1, leather);
  B(inn, 0.4, 0.65, 5.0, loungeX - 4.55, 0.78, loungeZ + 0.4, leather);
  B(inn, 0.35, 0.56, 2.2, loungeX + 2.85, 0.32, loungeZ - 3.2, leather);
  B(inn, 2.2, 0.56, 0.35, loungeX - 3.65, 0.32, loungeZ + 3.0, leather);

  const pillows = [
    [loungeX - 4.0, loungeZ - 3.55, pillowGold, 0.35],
    [loungeX - 3.3, loungeZ - 3.65, pillowSlate, -0.25],
    [loungeX + 1.8, loungeZ - 3.65, pillowGold, -0.3],
    [loungeX - 4.05, loungeZ + 2.1, pillowGold, 0.28]
  ];
  for (const [px, pz, pMat, rotY] of pillows) {
    B(inn, 0.52, 0.42, 0.18, px, 0.62, pz, pMat, { rx: -0.22, ry: rotY });
  }

  B(inn, 3.2, 0.38, 1.8, loungeX + 0.5, 0.19, loungeZ - 0.5, M(0x020617, { metalness: 0.9, roughness: 0.1 }));
  B(inn, 3.3, 0.05, 1.9, loungeX + 0.5, 0.41, loungeZ - 0.5, glass);
  B(inn, 0.95, 0.03, 0.65, loungeX + 0.1, 0.45, loungeZ - 0.5, goldMat);

  const decanter = new THREE.Mesh(
    sharedGeo('dealer_decanter', () => new THREE.CylinderGeometry(0.11, 0.14, 0.32, 12)),
    M(0xd97706, { roughness: 0.15, opacity: 0.85, transparent: true })
  );
  decanter.position.set(loungeX - 0.1, 0.62, loungeZ - 0.55);
  const stopper = new THREE.Mesh(
    sharedGeo('dealer_stopper', () => new THREE.SphereGeometry(0.06, 10, 10)),
    goldMat
  );
  stopper.position.set(loungeX - 0.1, 0.81, loungeZ - 0.55);
  inn.add(decanter, stopper);

  const cupGeo = sharedGeo('dealer_cup', () => new THREE.CylinderGeometry(0.055, 0.045, 0.13, 10));
  for (const [gx, gz] of [[loungeX + 0.25, loungeZ - 0.38], [loungeX + 0.32, loungeZ - 0.66]]) {
    const cup = new THREE.Mesh(cupGeo, glass);
    cup.position.set(gx, 0.53, gz);
    inn.add(cup);
  }
  B(inn, 0.55, 0.03, 0.42, loungeX + 1.25, 0.45, loungeZ - 0.42, M(0xf8fafc, { roughness: 0.3 }));
  B(inn, 0.5, 0.03, 0.38, loungeX + 1.28, 0.48, loungeZ - 0.45, velvetMat, { ry: 0.25 });

  const barX = loungeX + 3.9, barZ = loungeZ - 3.4;
  B(inn, 1.2, 1.02, 3.2, barX, 0.51, barZ, M(0x0f172a, { texType: 'granite', roughness: 0.2 }));
  B(inn, 1.32, 0.08, 3.32, barX, 1.06, barZ, goldMat);
  B(inn, 0.06, 0.06, 3.0, barX - 0.62, 0.92, barZ, vipGlowMat);

  B(inn, 0.58, 0.52, 0.68, barX, 1.36, barZ - 0.85,
    M(0xe2e8f0, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.18 }));
  B(inn, 0.46, 0.24, 0.56, barX - 0.05, 1.32, barZ - 0.85, M(0x020617, { roughness: 0.3 }));
  const iceBucket = new THREE.Mesh(
    sharedGeo('dealer_ice', () => new THREE.CylinderGeometry(0.18, 0.14, 0.28, 14)),
    goldMat
  );
  iceBucket.position.set(barX, 1.24, barZ + 0.65);
  const bottle = new THREE.Mesh(
    sharedGeo('dealer_bottle', () => new THREE.CylinderGeometry(0.05, 0.07, 0.38, 10)),
    M(0x14532d, { roughness: 0.2, metalness: 0.3 })
  );
  bottle.rotation.z = 0.32;
  bottle.position.set(barX - 0.04, 1.38, barZ + 0.65);
  inn.add(iceBucket, bottle);

  const stoolBaseGeo = sharedGeo('dealer_stool_base', () => new THREE.CylinderGeometry(0.24, 0.28, 0.05, 14));
  const stoolStemGeo = sharedGeo('dealer_stool_stem', () => new THREE.CylinderGeometry(0.04, 0.04, 0.72, 10));
  const stoolRingGeo = sharedGeo('dealer_stool_ring', () => new THREE.TorusGeometry(0.18, 0.02, 8, 18));
  const stoolSeatGeo = sharedGeo('dealer_stool_seat', () => new THREE.CylinderGeometry(0.26, 0.24, 0.1, 16));
  for (const sz of [barZ - 0.75, barZ + 0.75]) {
    const sx = barX - 1.1;
    const base = new THREE.Mesh(stoolBaseGeo, goldMat);
    base.position.set(sx, 0.025, sz);
    const stem = new THREE.Mesh(stoolStemGeo, goldMat);
    stem.position.set(sx, 0.38, sz);
    const footRing = new THREE.Mesh(stoolRingGeo, goldMat);
    footRing.rotation.x = Math.PI / 2;
    footRing.position.set(sx, 0.26, sz);
    const seat = new THREE.Mesh(stoolSeatGeo, leather);
    seat.position.set(sx, 0.77, sz);
    inn.add(base, stem, footRing, seat);
  }

  B(inn, 5.4, 3.1, 0.16, loungeX, 3.2, loungeZ - 5.52, woodTrim);
  B(inn, 5.5, 0.08, 0.2, loungeX, 4.78, loungeZ - 5.52, goldMat);
  B(inn, 5.5, 0.08, 0.2, loungeX, 1.64, loungeZ - 5.52, goldMat);
  B(inn, 4.2, 2.2, 0.1, loungeX, 3.2, loungeZ - 5.4, resolveMat('screen'));
  B(inn, 3.6, 0.12, 0.42, loungeX, 1.72, loungeZ - 5.25, M(0x0f172a, { roughness: 0.25 }));
  B(inn, 1.8, 0.1, 0.12, loungeX, 1.83, loungeZ - 5.18, M(0x1e293b, { metalness: 0.8 }));
  B(inn, 5.2, 0.06, 0.14, loungeX, 4.92, loungeZ - 5.45, vipGlowMat);

  for (const [tx, tColor] of [[loungeX - 1.35, 0xf59e0b], [loungeX + 1.35, 0x38bdf8]]) {
    B(inn, 0.38, 0.06, 0.24, tx, 1.81, loungeZ - 5.22, goldMat);
    B(inn, 0.3, 0.09, 0.15, tx, 1.89, loungeZ - 5.22, M(tColor, { metalness: 0.9, roughness: 0.15 }));
  }

  const planterPot = new THREE.Mesh(
    sharedGeo('dealer_vip_pot', () => new THREE.CylinderGeometry(0.42, 0.32, 0.85, 14)),
    M(0x0f172a, { metalness: 0.85 })
  );
  planterPot.position.set(loungeX - 5.0, 0.43, loungeZ - 4.9);
  const planterBand = new THREE.Mesh(
    sharedGeo('dealer_vip_band', () => new THREE.CylinderGeometry(0.43, 0.43, 0.08, 14)),
    goldMat
  );
  planterBand.position.set(loungeX - 5.0, 0.78, loungeZ - 4.9);
  inn.add(planterPot, planterBand, shrubMesh(loungeX-5,1.43,loungeZ-4.9,1.24,1.3,1.24));

  const lampX = loungeX - 5.05, lampZ = loungeZ - 3.6;
  const lampBase = new THREE.Mesh(
    sharedGeo('dealer_lamp_base', () => new THREE.CylinderGeometry(0.28, 0.32, 0.06, 14)),
    goldMat
  );
  lampBase.position.set(lampX, 0.03, lampZ);
  const lampStem = new THREE.Mesh(
    sharedGeo('dealer_lamp_stem', () => new THREE.CylinderGeometry(0.03, 0.035, 2.35, 10)),
    goldMat
  );
  lampStem.position.set(lampX, 1.2, lampZ);
  const lampArm = new THREE.Mesh(
    sharedGeo('dealer_lamp_arm', () => new THREE.CylinderGeometry(0.025, 0.025, 1.2, 8)),
    goldMat
  );
  lampArm.rotation.z = -Math.PI / 3;
  lampArm.position.set(lampX + 0.5, 2.55, lampZ + 0.25);
  lampArm.rotation.y = -0.45;
  const lampShade = new THREE.Mesh(
    sharedGeo('dealer_lamp_shade', () => new THREE.ConeGeometry(0.28, 0.24, 14)),
    M(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 0.75 })
  );
  lampShade.position.set(lampX + 0.95, 2.72, lampZ + 0.48);
  inn.add(lampBase, lampStem, lampArm, lampShade);

  const stBaseGeo = sharedGeo('dealer_st_base', () => new THREE.CylinderGeometry(0.18, 0.22, 0.05, 12));
  const stPoleGeo = sharedGeo('dealer_st_pole', () => new THREE.CylinderGeometry(0.035, 0.035, 0.92, 10));
  const stTopGeo = sharedGeo('dealer_st_top', () => new THREE.SphereGeometry(0.065, 10, 10));
  const stanchionPairs = [
    [[loungeX - 5.05, loungeZ + 4.25], [loungeX - 1.55, loungeZ + 4.25]],
    [[loungeX + 5.05, loungeZ - 5.05], [loungeX + 5.05, loungeZ - 1.25]]
  ];
  for (const [[ax, az], [bx, bz]] of stanchionPairs) {
    for (const [px, pz] of [[ax, az], [bx, bz]]) {
      const sBase = new THREE.Mesh(stBaseGeo, goldMat);
      sBase.position.set(px, 0.025, pz);
      const sPole = new THREE.Mesh(stPoleGeo, goldMat);
      sPole.position.set(px, 0.48, pz);
      const sTop = new THREE.Mesh(stTopGeo, goldMat);
      sTop.position.set(px, 0.97, pz);
      inn.add(sBase, sPole, sTop);
    }
    const rLen = Math.hypot(bx - ax, bz - az);
    const rope = new THREE.Mesh(
      sharedGeo(`dealer_rope_${rLen.toFixed(2)}`, () => new THREE.CylinderGeometry(0.03, 0.03, rLen, 8)),
      velvetMat
    );
    rope.position.set((ax + bx) / 2, 0.84, (az + bz) / 2);
    rope.rotation.z = Math.PI / 2;
    rope.rotation.y = -Math.atan2(bz - az, bx - ax);
    inn.add(rope);
  }

  neon(inn, 'AURA VIP LOUNGE', loungeX, 4.5, loungeZ - 5.3, '#0b0f19', '#38bdf8', 4.5, 0.5);
  solid(x + loungeX - 5.5, x + loungeX + 5.5, y, y + 1.5, z + loungeZ - 5.5, z + loungeZ + 5.5, 'vip_lounge', true);

  const entryPotGeo = sharedGeo('dealer_entry_pot', () => new THREE.CylinderGeometry(0.4, 0.3, 0.8, 12));
  const entryPotMat = M(0x0f172a, { metalness: 0.8 });
  for (const [px, pz] of [[-12, d / 2 - 3], [12, d / 2 - 3]]) {
    const pot = new THREE.Mesh(entryPotGeo, entryPotMat);
    pot.position.set(px, 0.4, pz);
    inn.add(pot, shrubMesh(px,1.2,pz,1.3,1.1,1.3));
  }

  batcher.flush();
  (aura.culls || (aura.culls = [])).push({ g: inn, x, z, r: 54 });

  solid(minX + 0.5, maxX - 0.5, y, 0.3, minZ + 0.5, maxZ - 0.5, 'dealer_floor', true);
  neon(g, 'AURA EXOTIC MOTORS', 0, 5.8, d / 2 + 0.15, '#090d14', '#f59e0b', 11, 1.5);

  zone('AURA EXOTIC MOTORS', minX + 0.5, maxX - 0.5, minZ + 0.5, maxZ - 0.3);
  mapRect(x, z, w, d, '#1e293b', '#f59e0b', true);

  return {
    object: g,
    boxes: S.boxes,
    interior: inn,
    anchors: {
      turntable: [x - 18, y + 0.25, z - 3],
      turntable2: [x + 18, y + 0.25, z - 3],
      office: [officeX, y, officeZ],
      lounge: [loungeX, y, loungeZ],
      driveExit: [x, y, z + d / 2 + 3]
    }
  };
}

export function buildReserveBank(x, z) {
  const w = 35, d = 35, h = 3 * 25 * 21 * 7.2 / (w*d), y = z > 0 ? .28 : .18;
  const name = z > 0 ? 'LOS AURA RESERVE BANK' : 'SUNNYVALE RESERVE BANK';
  const marble = M(0xf8fafc, { texType: 'marble', repeatX: 5, repeatY: 3, roughness: 0.22, clearcoat: 0.85, flatShading: false });
  const granite = M(0x1e293b, { texType: 'granite', repeatX: 4, repeatY: 2, roughness: 0.25, flatShading: false });
  const gold = M(0xfbbf24, { metalness: 0.94, roughness: 0.15, clearcoat: 0.9, flatShading: false });
  const steel = M(0x94a3b8, { texType: 'brushedsteel', metalness: 0.94, roughness: 0.18, flatShading: false });
  const brick=M(0xffefe0,{texType:'brick',wallDetail:true,roughness:.82});
  const floor=M(0xffffff,{roughness:.21,clearcoat:.86,flatShading:false});
  floor.map=loadTexture('assets/textures/marble.png',{repeatX:9,repeatY:9});
  syncBrightnessBump(floor);
  const glass=M(0x9edcf6,{glass:true,transparent:true,opacity:.26,roughness:.09,depthWrite:false});
  glass.userData.buildingWindow=true;
  const S = shell({
    x, z, y, w, d, h, t: 0.45, doorW: 3.2, doorH: 3.4, wallMat: brick,
    name, doorStyle: 'glass',
    glazing:{glass,frame:granite}, floorMat: floor, floorT: 0.10
  });
  const { g, solid, minX, maxX, minZ, maxZ } = S;
  flatRoof(S, marble, { over: 1.2, thick: 0.48 });

  const batcher = makeBoxBatcher();
  const B = (p, bw, bh, bd, lx, ly, lz, m, opt = {}) =>
    Array.isArray(m) ? makeBox(p, bw, bh, bd, lx, ly, lz, m, opt) : batcher.add(p, bw, bh, bd, lx, ly, lz, m, opt);

  B(g, w + 1.5, 0.35, d + 1.9, 0, h + 0.62, 0, gold, { cast: false });
  const colGeo = sharedGeo('bank_col', () => new THREE.CylinderGeometry(0.42, 0.48, h, 14));
  for (const cx of [-10.6, -6.6, -2.6, 2.6, 6.6, 10.6]) {
    const col = new THREE.Mesh(colGeo, marble);
    col.position.set(cx, h / 2, d / 2 + 0.65);
    col.castShadow = true;
    g.add(col);
  }
  neon(g, name, 0, 5.5, d / 2 + 0.92, '#0f172a', '#fbbf24', 8.4, 1.15);

  const inn = new THREE.Group();
  inn.userData.studioName = 'Reserve Bank interior';
  inn.visible = false;
  g.add(inn);

  const teal=M(0x22617b), light=M(0xf6fbff,{emissive:0xe1f4ff,emissiveIntensity:1.6});
  const block=(cx,cz,bw,bd,height,mat,tag='bank_fixture')=>{
    B(inn,bw,height,bd,cx,.1+height/2,cz,mat);
    solid(x+cx-bw/2,x+cx+bw/2,y,y+.1+height,z+cz-bd/2,z+cz+bd/2,tag,false);
  };
  for(const cx of [-14,14]) for(const cz of [1,15])
    placeInterior(inn,'plant',[cx,.11,cz],0,[1.3,1.3,1.3]);
  for(const cz of [4,9,14]){
    placeInterior(inn,'desk',[-11,.11,cz],Math.PI/2);
    placeInterior(inn,'chair',[-12.3,.11,cz],Math.PI/2);
  }
  for(const cx of [-3,1]){
    placeInterior(inn,'sofa',[cx,.11,.55],0,[1.2,1,1],0x20536a);
    placeInterior(inn,'coffee_table',[cx,.11,2.1]);
  }
  // Stone tiles, recessed ceiling bays and downlights.
  B(inn,34.2,.2,34.2,0,5,0,M(0x929da6));
  solid(minX,maxX,y+4.9,y+5.1,minZ,maxZ,'bank_ceiling',false);
  for(let i=-16;i<=16;i+=2) {
    B(inn,.018,.005,34,i,.102,0,steel);
    B(inn,34,.005,.018,0,.102,i,steel);
    B(inn,34,.18,.22,0,4.8,i,marble);
    B(inn,28,.04,.07,0,4.74,i+.12,light);
    for(let j=-15;j<=15;j+=3) B(inn,.23,.04,.23,j,4.88,i+1,light);
  }
  for(const cx of [-5,5]) for(const cz of [4,12]) {
    block(cx,cz,1.2,1.2,4.8,marble);
    B(inn,1.27,.18,1.27,cx,.2,cz,granite);
  }
  block(-8,8,.95,15,1,marble);
  B(inn,1.26,.1,15,-8,1.14,8,granite);
  B(inn,.06,3.4,15,-8,3.17,8,M(0x8db5cf,{transparent:true,opacity:.35,depthWrite:false}));
  for(let i=0;i<6;i++){
    const cz=1.75+i*2.5;
    B(inn,.14,3.7,.09,-8,3,cz-1.25,granite);
    B(inn,.15,.47,.72,-8.38,1.47,cz,granite);
    B(inn,.78,.08,1.4,-7.6,1.23,cz,steel);
    for(const [cx,dir,mat] of [[-6.7,1,granite],[11,1,teal],[12,-1,teal]]){
      for(const dz of (cx<0?[0]:[-.49,.49])){
        B(inn,.84,.15,.88,cx,.58,cz+dz,mat);
        B(inn,.14,.84,.88,cx+dir*.36,1,cz+dz,mat);
        for(const k of [-1,1]) B(inn,.64,.44,.06,cx,.32,cz+dz+k*.33,steel);
      }
      solid(x+cx-.42,x+cx+.42,y,y+1.44,z+cz-.94,z+cz+.94,'lobby_seat',true);
    }
  }
  block(5,1,4,1.2,1,M(0x774632));
  B(inn,4.2,.09,1.4,5,1.14,1,granite);
  neon(inn,'RESERVE BANK',-3,2.9,-.77,'#172737','#f4da91',8,1.2);
  // Cross corridor with two staggered openings.
  const vx=-10,vz=-9;
  for(const [cx,cz,width] of [[10,-1,3], [vx,vz,2.8]]){
    const left=cx-width/2,right=cx+width/2;
    block((left-17.1)/2,cz,left+17.1,.4,4.8,brick,'vault_wall');
    block((right+17.1)/2,cz,17.1-right,.4,4.8,brick,'vault_wall');
    B(inn,width,1.5,.4,cx,4.15,cz,steel);
    solid(x+left,x+right,y+3.4,y+4.9,z+cz-.2,z+cz+.2,'vault_header',false);
  }
  for(const cx of [8.25,11.75]) block(cx,.8,.32,3.6,4.8,brick,'security_wall');
  const panel=new THREE.Group();
  inn.add(panel);
  panel.position.set(10,0,-1);
  B(panel,3,3.3,.34,0,1.75,0,steel);
  B(panel,.12,.66,.15,-1,1.5,.23,granite);
  neon(inn,'SECURITY',10,3.98,-.77,'#182634','#ffffff',3,.66);
  const security={door:panel,gate:solid(x+8.5,x+11.5,y,y+3.4,z-1.2,z-.8,'security_door',false),
    x:x+10,y:y+1.4,z:z-1};
  const lasers=[],red=M(0xff1834,{emissive:0xff0011,emissiveIntensity:3});
  // Crossed pairs alternate which wall has a clear walking lane.
  for(const [cx,side] of [[6,1],[2,-1],[-2,1],[-6,-1]]){
    for(const sign of [-1,1]){
      const start=new THREE.Vector3(cx-sign*.84,sign>0?.32:2.25,-5+side*3.75);
      const end=new THREE.Vector3(cx+sign*.61,sign>0?1.95:.35,-5-side*1.42);
      const beam=makeBox(inn,.052,.052,start.distanceTo(end),0,0,0,red);
      beam.position.lerpVectors(start,end,.5);
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),end.clone().sub(start).normalize());
      for(const p of [start,end]) B(inn,.15,.15,.15,p.x,p.y,p.z,steel);
      B(inn,.08, end.y-.1,.08,end.x,(end.y+.1)/2,end.z,granite);
      const offset=new THREE.Vector3(x,y,z);
      lasers.push({a:start.add(offset),b:end.add(offset)});
    }
  }
  const shutter=new THREE.Group();
  g.add(shutter);
  shutter.visible=false;
  for(let i=0;i<17;i++) B(shutter,3.2,.198,.16,0,.1+i*.2,d/2-.7,steel);
  const lockdown={door:shutter,x,z,y};
  const gate=solid(x+vx-1.4,x+vx+1.4,y,y+3.4,z+vz-.18,z+vz+.18,'vault_door',false);
  const door=new THREE.Group();
  door.position.set(vx,1.71,vz);
  inn.add(door);
  B(door,2.8,3.3,.3,0,0,0,granite);
  const plate=new THREE.Mesh(sharedGeo('bank_vault_door',()=>new THREE.CylinderGeometry(1.58,1.58,.38,32)),steel);
  plate.rotation.x=Math.PI/2;
  const wheel=new THREE.Mesh(sharedGeo('bank_vault_wheel',()=>new THREE.TorusGeometry(.48,.055,8,24)),gold);
  wheel.position.z=.31;
  door.add(plate,wheel);
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4;
    B(door,.12,.12,.09,Math.sin(a)*1.28,Math.cos(a)*1.28,.2,granite);
  }
  B(door,.95,.08,.11,0,0,.28,gold);
  B(door,.08,.95,.11,0,0,.28,gold);
  const loot=new THREE.Group();
  loot.position.set(vx,1.01,vz-3.6);
  inn.add(loot);
  B(inn,2.8,.85,1.2,vx,.53,vz-3.6,granite);
  solid(x+vx-1.4,x+vx+1.4,y,y+1,z+vz-4.2,z+vz-3,'bank_table',true);
  for(let r=0;r<3;r++) for(let c=0;c<4-r;c++) {
    B(loot,.52,.19,.66,(c-1.5+r*.5)*.57,.1+r*.2,0,gold);
  }
  for(let i=0;i<6;i++) for(let j=0;j<4;j++) {
    B(inn,1.4,.62,.25,-15+i*1.47,.55+j*.69,-d/2+.65,steel);
    B(inn,.22,.055,.08,-15+i*1.47,.55+j*.69,-d/2+.81,gold);
  }
  batcher.flush();
  (aura.culls || (aura.culls = [])).push({ g: inn, x, z, r: 70 });
  zone(name, minX+.3,maxX-.3,minZ+.3,maxZ-.2);
  mapRect(x,z,w,d,'#f8fafc','#f59e0b',true);
  return {object:g,boxes:S.boxes,interior:inn,
    vault:{door,gate,security,lockdown,lasers,x:x+vx,y:y+1.4,z:z+vz+.42},
    loot:{mesh:loot,x:x+vx,y:y+1.42,z:z+vz-3.6,label:'TAKE CASH + GOLD'}};
}

export function buildFirearmsArmory(row) {
  const x = row.at[0], z = row.at[1];
  const w = row.w ?? 20, d = row.d ?? 22, h = row.h ?? 5.2;
  const y = foundY(row.baseY, x, z, w, d, 0.24);
  const dark = M(0x27272a, { texType: 'concrete', repeatX: 5, repeatY: 2, roughness: 0.72 });
  const trim = M(0xdc2626, { metalness: 0.55, roughness: 0.35 });
  const S = shell({
    x, z, y, w, d, h, t: 0.4, doorW: 3.2, doorH: 3.0, wallMat: dark,
    name: 'AURA ARMORY', mullions: false, doorStyle: 'metal', doorColor: 0x4a525a,
    side: [3.0, 1.6, 2.6], front: 'auto',
    floorMat: M(0x3f3f46, { texType: 'concrete', repeatX: 6, repeatY: 6, roughness: 0.55 }), floorT: 0.10
  });
  const { g, solid, minX, maxX, minZ, maxZ } = S;
  flatRoof(S, dark, { over: 0.8, thick: 0.4 });

  const batcher = makeBoxBatcher();
  const B = (p, bw, bh, bd, lx, ly, lz, m, opt = {}) =>
    Array.isArray(m) ? makeBox(p, bw, bh, bd, lx, ly, lz, m, opt) : batcher.add(p, bw, bh, bd, lx, ly, lz, m, opt);

  B(g, w + 1.0, 0.34, d + 1.0, 0, h + 0.02, 0, trim, { cast: false });
  neon(g, 'AURA ARMORY', 0, 4.35, d / 2 + 0.16, '#0b0b0f', '#ef4444', 9.0, 1.25);
  neon(g, 'FIREARMS  •  AMMO  •  MELEE', 0, 3.35, d / 2 + 0.16, '#0b0b0f', '#facc15', 8.0, 0.6);

  const inn = new THREE.Group();
  inn.userData.studioName = 'Armory interior';
  inn.visible = false;
  g.add(inn);
  const slat = M(0x52525b, { texType: 'corrugated', repeatX: 8, repeatY: 2, metalness: 0.5, roughness: 0.6 });
  const steel = resolveMat('steel');
  B(inn, w - 1.2, 3.0, 0.14, 0, 2.0, -d / 2 + 0.55, slat);
  B(inn, 1.5, 1.05, 6.0, w / 2 - 1.5, 0.55, 0.5, M(0x1c1917, { texType: 'wood', repeatX: 3, repeatY: 1 }));
  B(inn, 1.7, 0.1, 6.2, w / 2 - 1.5, 1.12, 0.5, steel);
  B(inn, 0.7, 0.45, 0.55, w / 2 - 1.5, 1.4, 2.0, M(0x0f172a, { metalness: 0.6 }));
  B(inn, 0.5, 0.3, 0.05, w / 2 - 1.5, 1.5, 2.3, resolveMat('screen'));
  solid(x + w / 2 - 2.35, x + w / 2 - 0.65, y, y + 1.17, z - 2.5, z + 3.5, 'armory_counter', true);

  B(inn, 3.0, 2.2, 0.6, -w / 2 + 2.0, 1.1, -d / 2 + 1.0, slat);
  const crateAmber = M(0xd97706, { roughness: 0.6 });
  const crateRed = M(0xb91c1c, { roughness: 0.6 });
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
    B(inn, 0.42, 0.3, 0.34, -w / 2 + 0.9 + c * 0.52, 0.55 + r * 0.62, -d / 2 + 1.35,
      r % 2 ? crateAmber : crateRed);
  }
  const ax = row.ammo?.at?.[0] ?? x - 6.8, az = row.ammo?.at?.[1] ?? z - 8.4;
  const ammoBox = makeBox(inn, 1.1, 0.8, 0.9, ax - x, 0.4, az - z, M(0xd97706, { texType: 'wood' }), { cast: false });
  solid(ax - 0.55, ax + 0.55, y, y + 0.8, az - 0.45, az + 0.45, 'armory_ammo', true);
  neon(inn, `SAUSAGE AMMO  [E] $${row.ammo?.price ?? 60}`, ax - x, 1.5, az - z + 0.6, '#7f1d1d', '#fef08a', 2.8, 0.45);

  // Emissive ceiling strips (replace shopLight PointLight)
  for (const lx of [-5.5, 0, 5.5]) {
    B(inn, 3.4, 0.1, 0.5, lx, h - 0.35, 0, resolveMat('stripLight'));
  }
  neon(inn, 'LICENSED DEALER  •  NO REFUNDS', 0, 3.9, -d / 2 + 0.7, '#0b0b0f', '#a1a1aa', 7.0, 0.5);

  // Materialise batched boxes BEFORE registering the interior cull
  batcher.flush();
  (aura.culls || (aura.culls = [])).push({ g: inn, x, z, r: row.cullR ?? 80 });

  solid(minX + 0.4, maxX - 0.4, y, y + 0.10, minZ + 0.4, maxZ - 0.4, 'armory_floor', true);
  zone('AURA ARMORY', minX + 0.4, maxX - 0.4, minZ + 0.4, maxZ - 0.3);
  mapRect(x, z, w, d, '#dc2626', '#facc15', true);
  return {
    object: g, boxes: S.boxes, interior: inn, ammoBox,
    anchors: { door: [x, y, z + d / 2], ammo: [ax, y, az], counter: [x + w / 2 - 1.5, y, z + 0.5] },
    armory: { x, z, w, d, h, baseY: y }
  };
}

// =============================================================================
// CIVIC BLOCKS
// =============================================================================
export function buildDiner(row) {
  const [x, z] = row.at, w = row.w ?? 9.6, d = row.d ?? 9.2, h = row.h ?? 4.4, y = 0.18;
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Diner';
  worldRoot.add(g);
  const batcher = makeBoxBatcher();
  batcher.add(g, w, h, d, x, y + h / 2, z,
    M(row.wall ?? 0xfde68a, { texType: 'brick', repeatX: 4, repeatY: 2, bumpScale: 0.02 }), { cast: true });
  batcher.add(g, w * 0.73, 1.8, 0.08, x, 1.5, z + d / 2 + 0.02, resolveMat('glassWarm'));
  batcher.flush();
  neon(g, row.name || 'DINER', x, 3.65, z + d / 2 + 0.08,
    row.sign?.bg || '#7f1d1d', row.sign?.fg || '#fef08a');
  const box = addSolidBox(x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2, 'diner_roof', true);
  mapRect(x, z, w, d, hexStr(row.wall ?? 0xfde68a), '#b45309', false);
  return { object: g, boxes: [box] };
}

export function buildApartmentBlock(row) {
  const [x, z] = row.at, w = row.w ?? 11, d = row.d ?? 16, h = row.h ?? 8.4, y = 0.18;
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Apartment block';
  worldRoot.add(g);
  const batcher = makeBoxBatcher();
  batcher.add(g, w, h, d, x, y + h / 2, z,
    M(row.wall ?? 0xb45309, { texType: 'brick', repeatX: 5, repeatY: 4, bumpScale: 0.025 }),
    { cast: true, recv: true });
  const boxes = [addSolidBox(x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2, 'apartment_roof', true)];
  mapRect(x, z, w, d, hexStr(row.wall ?? 0xb45309), '#78350f', false);

  const fe = row.fireEscape;
  if (fe) {
    const steel = M(0x94a3b8, { texType: 'diamondplate', repeatX: 2, repeatY: 3, metalness: 0.88, roughness: 0.28, bumpScale: 0.02 });
    for (const st of fe.steps || []) {
      batcher.add(g, 2.2, 0.25, 3.4, fe.x, st.y, st.z, steel, { cast: true });
      boxes.push(addSolidBox(fe.x - 1.1, fe.x + 1.1, st.y - 0.15, st.y + 0.13, st.z - 1.7, st.z + 1.7, 'fire_escape', true));
    }
  }
  batcher.flush();
  return { object: g, boxes };
}

export function buildContainerStack(row) {
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Container stack';
  worldRoot.add(g);
  const batcher = makeBoxBatcher();
  const boxes = [];
  const mat = (hex) => M(hex, { texType: 'corrugated', repeatX: 3, repeatY: 2, metalness: 0.82, roughness: 0.34, bumpScale: 0.03 });
  let cx = 0, cz = 0, n = 0;
  for (const [w, h, d, x, y, z, hex] of row.rows || []) {
    batcher.add(g, w, h, d, x, y, z, mat(hex), { cast: true });
    boxes.push(addSolidBox(x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - d / 2, z + d / 2, 'container', true));
    cx += x; cz += z; n++;
  }
  const cw = row.catwalk;
  if (cw) {
    batcher.add(g, cw.w, 0.22, cw.d, cw.at[0], cw.y, cw.at[1],
      M(0x94a3b8, { texType: 'diamondplate', repeatX: 2, repeatY: 3, metalness: 0.88, roughness: 0.28 }), { cast: true });
    boxes.push(addSolidBox(cw.at[0] - cw.w / 2, cw.at[0] + cw.w / 2, cw.y - 0.12, cw.y + 0.11,
      cw.at[1] - cw.d / 2, cw.at[1] + cw.d / 2, 'gantry_catwalk', true));
  }
  batcher.flush();
  if (n) mapRect(cx / n, cz / n, 7, 8, '#dc2626', '#991b1b', false);
  return { object: g, boxes };
}

// =============================================================================
// LANDMARKS
// =============================================================================
export function buildMesa(row) {
  const [x, z] = row.at, w = row.w, d = row.d, h = row.h;
  const g = new THREE.Group();
  g.userData.studioName = `Mesa ${row.id}`;
  worldRoot.add(g);
  const batcher = makeBoxBatcher();
  const body = M(0xb45309, { texType: 'redrock', repeatX: 6, repeatY: 3, roughness: 0.9, bumpScale: 0.03 });
  const cap = M(0xd97706, { texType: 'sand', repeatX: 4, repeatY: 4, roughness: 0.92 });
  batcher.add(g, w, h, d, x, h / 2, z, body, { cast: true, recv: true });
  batcher.add(g, w * 0.72, h * 0.55, d * 0.72, x, h + (h * 0.55) / 2, z, cap, { cast: true });
  batcher.flush();
  const boxes = [
    addSolidBox(x - w / 2, x + w / 2, 0.02, h, z - d / 2, z + d / 2, 'mesa_low', true),
    addSolidBox(x - w * 0.36, x + w * 0.36, h, h * 1.55, z - d * 0.36, z + d * 0.36, 'mesa_top', true)
  ];
  mapRect(x, z, w, d, '#9a3412', '#7c2d12', false);
  return { object: g, boxes };
}

export function buildTemple(row) {
  const [x, z] = row.at;
  const pw = row.platW ?? 60, pd = row.platD ?? 60, ph = row.platH ?? 3;
  const y = row.baseY ?? 1.5;
  const g = new THREE.Group();
  g.userData.studioName = 'Temple of the Sun';
  const temple = propMesh('maya_temple');
  if (temple) {
    // Blender export is one painted mesh. Keep the portal open and the steps walkable.
    g.position.set(x,y,z);
    g.add(temple);
    worldRoot.add(g);
    const boxes = [];
    const solid = (left,right,bottom,top,back,front,tag) => boxes.push(
      addSolidBox(x+left,x+right,y+bottom,y+top,z+back,z+front,tag,true));
    for (let i=0;i<9;i++) {
      const r=24-2*i-(i>=7 ? 1 : 0);
      solid(-r,r,i*2,i*2+2,-r,r,'temple_tier');
    }
    addRamp({minX:x-4.7,maxX:x+4.7,minZ:z+7,maxZ:z+31,startY:y+18,endY:y,axis:'z',dir:1});
    solid(-5.5,5.5,18,22.1,-5,-4.3,'temple_wall');
    solid(-6,6,22,23.9,-5.25,4.55,'temple_roof');
    for (const s of [-1,1]) {
      const pillar = (cx,r,b,t,z0,z1) => solid(cx-r,cx+r,b,t,z0,z1,'temple_pillar');
      pillar(5*s,.5,18,22,-4.65,4);
      pillar(4.5*s,.52,18,22,3.1,4.26);
      pillar(1.94*s,.52,18,22,3.1,4.26);
      pillar(4.36*s,.75,0,1.56,30,33.1);
    }
    if (row.relic) {
      const relic = new THREE.Mesh(sharedGeo('temple_relic', () => new THREE.OctahedronGeometry(1.2, 0)),
        M(0xfacc15, { metalness:.72, roughness:.25, emissive:0x643400 }));
      relic.position.set(0,19.6,0);
      g.add(relic);
    }
    mapRect(x,z,48,48,'#958866','#e5bf70',false);
    return {object:g,boxes,anchors:{summit:[x,y+18,z]}};
  }
  worldRoot.add(g);
  const batcher = makeBoxBatcher();
  const stone = M(0x57534e, { texType: 'cobblestone', repeatX: 8, repeatY: 8, roughness: 0.92 });
  const moss = M(0x3f6212, { texType: 'cobblestone', repeatX: 6, repeatY: 6, roughness: 0.95 });
  const boxes = [];
  batcher.add(g, pw, ph, pd, x, y + ph / 2, z, stone, { cast: true, recv: true, name: 'Sun Temple platform' });
  boxes.push(addSolidBox(x - pw / 2, x + pw / 2, y, y + ph, z - pd / 2, z + pd / 2, 'temple_platform', true));

  const run = row.ramp?.run ?? 12, rw = row.ramp?.w ?? 12;
  batcher.add(g, rw, 0.3, Math.hypot(run, ph), x, y + ph / 2 - 0.1, z + pd / 2 + run / 2,
    M(0x57534e, { texType: 'cobblestone', repeatX: 2, repeatY: 3 }), { recv: true, rx: Math.atan2(ph, run) });
  addRamp({ minX: x - rw / 2, maxX: x + rw / 2, minZ: z + pd / 2, maxZ: z + pd / 2 + run, startY: y + ph, endY: y, axis: 'z', dir: 1 });

  let ty = y + ph;
  (row.tiers || [[40, 40], [32, 32], [24, 24], [16, 16], [8, 8]]).forEach(([w, d], i) => {
    const th = 1.2;
    batcher.add(g, w, th, d, x, ty + th / 2, z, i % 2 === 0 ? stone : moss, { cast: true, recv: true });
    boxes.push(addSolidBox(x - w / 2, x + w / 2, ty, ty + th, z - d / 2, z + d / 2, 'temple_tier', true));
    ty += th;
  });
  batcher.add(g, 3, 1.6, 3, x, ty + 0.8, z, stone, { cast: true });
  boxes.push(addSolidBox(x - 1.5, x + 1.5, ty, ty + 1.6, z - 1.5, z + 1.5, 'temple_summit', true));
  batcher.flush();

  if (row.relic) {
    const relic = new THREE.Mesh(
      sharedGeo('temple_relic', () => new THREE.OctahedronGeometry(1.2, 0)),
      M(0xfacc15, { metalness: 0.9, roughness: 0.2 })
    );
    relic.position.set(x, ty + 2.8, z);
    relic.castShadow = true;
    g.add(relic);
  }
  neon(g, 'ANCIENT SUN TEMPLE', x, ty + 4.4, z + 4, '#14532d', '#fde047', 6.5, 1.0);
  mapRect(x, z, pw, pd, '#65a30d', '#facc15', false);
  return { object: g, boxes, anchors: { summit: [x, ty + 1.6, z] } };
}

export function buildHideout(row) {
  const [cx, cz] = row.at;
  const half = row.half ?? 30, peak = row.peak ?? 32, baseY = row.baseY ?? 0.02;
  const g = new THREE.Group();
  g.userData.studioName = 'REDROCK SCORPION HIDEOUT';
  worldRoot.add(g);

  const shellMat = M(0xc28b47, { roughness: 0.96, flatShading: true, side: THREE.DoubleSide });
  const chamber = M(0x34383b, { roughness: 0.92 });
  const trim = M(0x9a6a32, { roughness: 0.85 });
  const lightMat = WARM_GLOW();

  // Merge all 6 pyramidal rock shell faces into a single BufferGeometry (1 draw call)
  const xw = cx - half, xe = cx + half, zn = cz - half, zs = cz + half, apex = [cx, peak, cz];
  const tris = [
    [[xw, baseY, zn], [xw, baseY, cz - 11], apex],
    [[xw, baseY, cz + 11], [xw, baseY, zs], apex],
    [[xw, 8.5, cz - 11], [xw, 8.5, cz + 11], apex],
    [[xe, baseY, zn], [xe, baseY, zs], apex],
    [[xw, baseY, zn], [xe, baseY, zn], apex],
    [[xe, baseY, zs], [xw, baseY, zs], apex]
  ];
  const positions = new Float32Array(tris.length * 9);
  let ptr = 0;
  for (const [a, b, c] of tris) {
    positions[ptr++] = a[0]; positions[ptr++] = a[1]; positions[ptr++] = a[2];
    positions[ptr++] = b[0]; positions[ptr++] = b[1]; positions[ptr++] = b[2];
    positions[ptr++] = c[0]; positions[ptr++] = c[1]; positions[ptr++] = c[2];
  }
  const rockGeo = new THREE.BufferGeometry();
  rockGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  rockGeo.computeVertexNormals();
  const rockMesh = new THREE.Mesh(rockGeo, shellMat);
  rockMesh.name = 'Hideout shell';
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  g.add(rockMesh);

  const batcher = makeBoxBatcher();
  const boxes = [];
  const box = (x, y, z, w, h, d, mat, solid = false, cast = true) => {
    batcher.add(g, w, h, d, x, y, z, mat, { cast, recv: true });
    if (solid) boxes.push(addSolidBox(x - w / 2, x + w / 2, baseY, baseY + h, z - d / 2, z + d / 2, 'solid', false));
  };
  box(cx, baseY + 0.06, cz, 54, 0.12, 54, chamber, false, false);
  box(cx, 8.1, cz, 50, 0.4, 50, chamber, false, true);
  box(cx, 4, cz - 25, 50, 8, 2, chamber, true);
  box(cx, 4, cz + 25, 50, 8, 2, chamber, true);
  box(cx + 25, 4, cz, 2, 8, 50, chamber, true);
  box(cx - 25, 4, cz - 20, 2, 8, 10, chamber, true);
  box(cx - 25, 4, cz + 20, 2, 8, 10, chamber, true);
  box(cx - 25, 7.8, cz, 2, 0.3, 30, chamber);
  box(cx - 42, baseY + 0.04, cz, 34, 0.08, 24, trim, false, false);
  // Emissive chamber light strips (replaces beacon PointLight)
  box(cx - 24, 4, cz, 0.3, 0.3, 20, lightMat, false, false);
  box(cx, 4, cz - 24, 0.3, 0.3, 16, lightMat, false, false);
  box(cx, 7.85, cz, 18, 0.12, 0.45, lightMat, false, false);

  const bunkerMat = M(0x252a2e, { roughness: 0.9, metalness: 0.18 });
  const bunkerTrim = M(0x475569, { roughness: 0.58, metalness: 0.62 });
  const bunkerGlow = M(0xfbbf24, { emissive: 0xf59e0b, emissiveIntensity: 1.4, roughness: 0.3 });
  const bunkerX = cx + 14, bunkerZ = cz, bunkerW = 18, bunkerD = 22;
  const bunkerBox = (x, y, z, w, h, d, mat, solid = false) => {
    batcher.add(g, w, h, d, x, y, z, mat, { cast: true, recv: true });
    if (solid) boxes.push(addSolidBox(x - w / 2, x + w / 2, y - h / 2, y + h / 2,
      z - d / 2, z + d / 2, 'bunker_wall', false));
  };
  bunkerBox(bunkerX, baseY + 0.12, bunkerZ, bunkerW, 0.24, bunkerD, bunkerMat, true);
  bunkerBox(bunkerX + bunkerW / 2 - 0.35, baseY + 1.75, bunkerZ, 0.7, 3.5, bunkerD, bunkerMat, true);
  bunkerBox(bunkerX, baseY + 1.75, bunkerZ - bunkerD / 2 + 0.35, bunkerW, 3.5, 0.7, bunkerMat, true);
  bunkerBox(bunkerX, baseY + 1.75, bunkerZ + bunkerD / 2 - 0.35, bunkerW, 3.5, 0.7, bunkerMat, true);
  bunkerBox(bunkerX - bunkerW / 2 + 0.35, baseY + 2.8, bunkerZ - 6.65, 0.7, 1.4, 8.7, bunkerMat, true);
  bunkerBox(bunkerX - bunkerW / 2 + 0.35, baseY + 2.8, bunkerZ + 6.65, 0.7, 1.4, 8.7, bunkerMat, true);
  bunkerBox(bunkerX, baseY + 3.55, bunkerZ, bunkerW, 0.5, bunkerD, bunkerMat, true);
  bunkerBox(bunkerX - 1.4, baseY + 0.72, bunkerZ - 7.4, 2.3, 0.9, 0.9, bunkerTrim);
  bunkerBox(bunkerX - 1.4, baseY + 1.7, bunkerZ - 7.4, 2.3, 0.08, 1.0, bunkerTrim);
  bunkerBox(bunkerX + 2.1, baseY + 0.72, bunkerZ + 7.4, 2.3, 0.9, 0.9, bunkerTrim);
  bunkerBox(bunkerX + 2.1, baseY + 1.7, bunkerZ + 7.4, 2.3, 0.08, 1.0, bunkerTrim);
  bunkerBox(bunkerX - 2.8, baseY + 2.85, bunkerZ - 10.1, 0.16, 0.16, 12, bunkerGlow);
  bunkerBox(bunkerX + 2.8, baseY + 2.85, bunkerZ - 10.1, 0.16, 0.16, 12, bunkerGlow);
  neon(g, 'SCORPION SUBLEVEL BUNKER', bunkerX, baseY + 2.45, bunkerZ - bunkerD / 2 + 0.72,
    '#111827', '#fbbf24', 6.4, 0.55);
  batcher.flush();

  const sg = new THREE.Group();
  sg.position.set(xw - 0.25, 7.5, cz);
  sg.rotation.y = -Math.PI / 2;
  neon(sg, 'REDROCK SCORPION HIDEOUT', 0, 0, 0, '#1c1917', '#fbbf24', 13, 1.25);
  g.add(sg);

  zone('REDROCK SCORPION HIDEOUT', cx - 24, cx + 24, cz - 24, cz + 24);
  mapRect(cx, cz, 60, 60, '#b77935', '#78350f', true);
  return { object: g, boxes, anchors: { pad: [cx + 1, 0.14, cz] } };
}

export function buildArena(row) {
  const [x, z] = row.at, r = row.r ?? 14.5, h = row.h ?? 14.0, y = row.baseY ?? 0.30;
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.userData.studioName = row.sign || 'Arena';
  worldRoot.add(g);
  const bowl = new THREE.Mesh(
    sharedGeo(`arena_bowl_${r}_${h}`, () => new THREE.CylinderGeometry(r, r * 0.9, h, 24)),
    M(0x1e293b, { metalness: 0.75, roughness: 0.25 })
  );
  bowl.position.y = h / 2; bowl.castShadow = true;
  const roof = new THREE.Mesh(
    sharedGeo(`arena_roof_${r}`, () => new THREE.CylinderGeometry(r * 0.79, r * 1.02, 3.2, 24)),
    M(0x38bdf8, { metalness: 0.85, roughness: 0.18, emissive: 0x0284c7, emissiveIntensity: 0.22 })
  );
  roof.position.y = h + 1.6;
  const led = new THREE.Mesh(
    sharedGeo(`arena_led_${r}`, () => new THREE.CylinderGeometry(r + 0.15, r + 0.15, 1.8, 24, 1, true)),
    basicMat(row.led ?? 0xa855f7, THREE.DoubleSide)
  );
  led.position.y = h * 0.75;
  g.add(bowl, roof, led);
  neon(g, row.sign || 'ARENA', 0, 4.5, r + 0.3, '#1e1b4b', '#facc15', 13.5, 1.35);
  const box = addSolidBox(x - r, x + r, y, y + h + 3.2, z - r, z + r, 'aura_arena', false);
  mapRect(x, z, r * 2, r * 2, '#4f46e5', '#facc15', false);
  return { object: g, boxes: [box] };
}

export function buildHangar(row) {
  const [x, z] = row.at, w = row.w ?? 26, d = row.d ?? 28, h = row.h ?? 11, y = row.baseY ?? 0.29;
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Hangar';
  worldRoot.add(g);
  const batcher = makeBoxBatcher();
  const steel = resolveMat('steel');
  batcher.add(g, w, h, 0.6, x, y + h / 2, z - d / 2, steel, { cast: true });
  batcher.add(g, w, h, 0.6, x, y + h / 2, z + d / 2, steel, { cast: true });
  batcher.add(g, 0.6, h, d, x + w / 2, y + h / 2, z, steel, { cast: true });
  batcher.add(g, w + 0.8, 0.6, d + 0.8, x, y + h + 0.3, z, M(0x334155), { cast: true });
  batcher.flush();
  const boxes = [
    addSolidBox(x - w / 2, x + w / 2, y, y + h, z - d / 2, z - d / 2 + 0.6, 'hangar_wall', false),
    addSolidBox(x - w / 2, x + w / 2, y, y + h, z + d / 2 - 0.6, z + d / 2, 'hangar_wall', false),
    addSolidBox(x + w / 2 - 0.6, x + w / 2, y, y + h, z - d / 2, z + d / 2, 'hangar_wall', false),
    addSolidBox(x - w / 2, x + w / 2, y + h, y + h + 0.6, z - d / 2, z + d / 2, 'hangar_roof', true)
  ];
  neon(g, row.name || 'HANGAR', x, y + h - 1.6, z - d / 2 - 0.4, '#0f172a', '#facc15', 12.0, 1.1);
  zone('AIRCRAFT HANGAR', x - w / 2 + 1, x + w / 2 - 1, z - d / 2 + 1, z + d / 2 - 1);
  mapRect(x, z, w, d, '#94a3b8', '#1e293b', true);
  return { object: g, boxes };
}

export function buildThemeBuilding(row) {
  const [x, z] = row.at, y = row.baseY ?? 0.24;
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.userData.studioName = 'LAX Theme Building';
  worldRoot.add(g);
  const white = resolveMat('white');
  const core = new THREE.Mesh(
    sharedGeo('lax_theme_core', () => new THREE.CylinderGeometry(2.6, 3.4, 15.0, 14)),
    white
  );
  core.position.y = 7.5;
  const saucer = new THREE.Mesh(
    sharedGeo('lax_theme_saucer', () => new THREE.CylinderGeometry(8.5, 6.8, 2.6, 20)),
    M(0x38bdf8, { metalness: 0.85, roughness: 0.15, emissive: 0x0284c7, emissiveIntensity: 0.3 })
  );
  saucer.position.y = 10.2;
  const cap = new THREE.Mesh(
    sharedGeo('lax_theme_cap', () => new THREE.ConeGeometry(8.8, 2.2, 20)),
    white
  );
  cap.position.y = 12.6;
  g.add(core, saucer, cap);

  const archGeo = sharedGeo('lax_theme_arch', () => {
    const pts = [];
    for (let t = -1; t <= 1.001; t += 0.1) pts.push(new THREE.Vector3(t * 16.5, (1 - t * t) * 18.5, 0));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.55, 8, false);
  });
  for (const ry of [0, Math.PI / 2]) {
    const arch = new THREE.Mesh(archGeo, white);
    arch.rotation.y = ry;
    arch.castShadow = true;
    g.add(arch);
  }
  const box = addSolidBox(x - 3.5, x + 3.5, y, y + 15.0, z - 3.5, z + 3.5, 'lax_theme_bldg', false);
  mapRect(x, z, 34, 34, '#f8fafc', '#38bdf8', false);
  return { object: g, boxes: [box] };
}

export function buildATCTower(row) {
  const [x, z] = row.at, h = row.h ?? 34.0, y = row.baseY ?? 0.24;
  const g = new THREE.Group();
  g.userData.studioName = 'Control tower';
  worldRoot.add(g);
  const batcher = makeBoxBatcher();
  const white = resolveMat('white');
  batcher.add(g, 5.2, h, 5.2, x, y + h / 2, z, white, { cast: true });
  batcher.flush();

  const cab = new THREE.Mesh(
    sharedGeo('atc_cab', () => new THREE.CylinderGeometry(5.4, 3.8, 4.6, 12)),
    M(0x10b981, { metalness: 0.85, roughness: 0.15, emissive: 0x059669, emissiveIntensity: 0.28 })
  );
  cab.position.set(x, y + h + 2.0, z);
  const roof = new THREE.Mesh(
    sharedGeo('atc_roof', () => new THREE.CylinderGeometry(5.8, 5.8, 0.7, 12)),
    white
  );
  roof.position.set(x, y + h + 4.6, z);
  const beacon = new THREE.Mesh(
    sharedGeo('atc_beacon', () => new THREE.SphereGeometry(0.35, 8, 8)),
    basicMat(0xef4444)
  );
  beacon.position.set(x, y + h + 7.0, z);
  aviationBeacons.push(beacon);
  g.add(cab, roof, beacon);
  neon(g, 'CONTROL TOWER', x, y + h - 4.0, z - 2.8, '#052e2b', '#6ee7b7', 5.0, 0.7);
  const box = addSolidBox(x - 2.6, x + 2.6, y, y + h + 5.0, z - 2.6, z + 2.6, 'atc_tower', false);
  mapRect(x, z, 11, 11, '#10b981', '#6ee7b7', false);
  return { object: g, boxes: [box] };
}

// =============================================================================
// REGISTRY — worldRuntime spreads this into registerLegacyBuilders({...}).
// =============================================================================
// Recessed rooftop suites leave a walkable terrace facing the water.
function buildPenthouse({ at: [x, z], w, d, floors, name, accent }) {
  const y = 0.2, h = floors * 3.6;
  const stone = M(0xfff4df, { texType: 'concrete', wallDetail: true, wallGrime: 0.22, wallBump: 0.32 });
  const trim = M(accent), wood = M(0xa96339, { texType: 'wood', roughness: 0.86 });
  const glass = M(0x86c9d4, { transparent: true, opacity: 0.3, depthWrite: false, roughness: 0.27 });
  const suite = shell({ x, z: z - 2, y: y + h, w: w - 7, d: 9, h: 3.6,
    name: name + ' PENTHOUSE', wallMat: stone, front: 'auto', side: [4, 2, 0.8],
    door: false, floorMat: plankMaterial('walnut') });
  flatRoof(suite, stone, { over: 2 });
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.userData.studioName = name;
  worldRoot.add(g);
  const boxes = suite.boxes;
  const batch = makeBoxBatcher();
  // Static apartment furniture repeats on every floor. Share geometry and
  // draw all repetitions of each material in a single building-local batch.
  const apartments = new THREE.Group(), rooftop = new THREE.Group();
  g.add(apartments, rooftop);
  const furniture = new Map();
  function furnish(kind, p, ry, scale, color) {
    const parts = interiorParts(kind, color);
    if (!parts) return false;
    for (const part of parts) {
      if (!furniture.has(part)) furniture.set(part, []);
      xform(furniture.get(part), ...p, ...scale, 0, ry, 0);
    }
    return true;
  }
  let section = g;
  const box = (...args) => batch.add(section, ...args);
  const solid = (bw, bh, bd, cx, cy, cz, mat, tag = 'wall', model = null) => {
    if (!model) box(bw, bh, bd, cx, cy, cz, mat, { cast: mat === stone, recv: true });
    boxes.push(addSolidBox(x+cx-bw/2, x+cx+bw/2, y+cy-bh/2, y+cy+bh/2,
      z+cz-bd/2, z+cz+bd/2, tag, tag !== 'wall'));
  };
  const half = w / 2, stairX = -half + 1.75;
  const upholstery = M(0xe7d5ba), floorMat = plankMaterial('oak');
  const light = WARM_GLOW();
  solid(w, 0.12, d, 0, -0.06, 0, floorMat, 'floor');
  solid(0.3, h, d, -half+0.15, h/2, 0, stone);
  solid(0.3, h, d, half-0.15, h/2, 0, stone);
  solid(w, h, 0.3, 0, h/2, -8.85, stone);
  for (let floor = 0; floor < floors; floor++) {
    const base = floor * 3.6, top = base + 3.6;
    // Leave the same opening in every slab, including the roof. The outer
    // strip lands beside the suite, clear of its walls and front entrance.
    const landing = floor === floors - 1 ? plankMaterial() : floorMat;
    solid(w-3.2, 0.24, d, 1.6, top-0.12, 0, landing, 'floor');
    for (const side of [-1, 1]) {
      solid(3.2, 0.24, 4.5, -half+1.6, top-0.12, side*6.75, landing, 'floor');
      const gap = floor === 0 ? 1.65 : 0;
      const span = half-gap, cx = side*(gap+span/2);
      solid(span, 0.62, 0.28, cx, base+0.31, 8.86, stone);
      solid(span, 2.74, 0.12, cx, base+1.99, 8.86, glass);
      for (let u = gap; u < half; u += 2.6)
        box(0.13, 2.78, 0.28, side*u, base+1.99, 8.86, trim);
      box(0.32, 0.26, d, side*half, top-0.13, 0, stone);
    }
    box(w+0.6, 0.26, 0.9, 0, top-0.13, 9.18, stone);
    // Keep the partition in the masonry batch so it casts shadows even
    // when the furnishings are hidden from this camera.
    solid(0.18, 3.36, 5.6, 2, base+1.68, -6, stone);
    section = apartments;
    // Thin treads allow headroom below the flight. Each 20 cm rise is
    // below the character controller's step limit in both directions.
    for (let i = 0; i < 18; i++) {
      const rise = base + (i+1)*0.2, run = 4.25-i*0.5;
      solid(2.9, 0.2, 0.5, stairX, rise-0.1, run, floorMat, 'stair');
      if (i % 3 === 0) box(0.07, 0.9, 0.07, -half+3.12, rise+0.45, run, trim);
    }
    box(0.11, 0.1, Math.hypot(9,3.6), -half+3.12, base+2.8, 0, trim, { rx: Math.atan(0.4) });
    // Lounge, kitchen, sleeping alcove and recessed lighting.
    const modelCounter = furnish("counter", [-2,base,-8.1], 0, [5/.6,1,.9/.62], accent);
    solid(5, 0.9, 0.9, -2, base+0.45, -8.1, trim, 'counter', modelCounter);
    if (!modelCounter) box(5.1, 0.1, 1, -2, base+0.95, -8.1, stone);
    const modelBed = furnish("bed", [5.5,base,-6], -Math.PI/2, [2.6/1.62,.8,3.6/2.1], 0xe7d5ba);
    solid(3.6, 0.52, 2.6, 5.5, base+0.26, -6, upholstery, 'bed', modelBed);
    if (!modelBed) box(1, 0.2, 2.4, 6.7, base+0.61, -6, stone);
    const modelSofa = furnish("sofa", [3,base,1], 0, [4/2.1,1.1,1.3/.92], 0xe7d5ba);
    solid(4, 0.5, 1.3, 3, base+0.25, 1, upholstery, 'sofa', modelSofa);
    if (!modelSofa) box(4, 0.55, 0.32, 3, base+0.76, 0.5, trim);
    solid(2.4, 0.4, 1.1, 3, base+0.2, 3, wood, 'table', furnish('coffee_table', [3,base,3], 0, [2.4,.4/.42,2]));
    if (!furnish('rug', [3,base,2.5], 0, [5.6,1,4.8], accent)) box(5.6, 0.04, 4.8, 3, base+0.02, 2.5, trim);
    box(4, 0.06, 0.22, 0, top-0.28, 3, light);
    box(3, 0.06, 0.22, -3, top-0.28, -4, light);
    section = g;
  }
  // Furnish the setback suite as well as the lower apartments.
  for (const [part, transforms] of furniture) {
    flushInstances(apartments, part.geometry, part.material, transforms, { recv: true });
  }
  section = rooftop;
  const suiteBed = placeInterior(rooftop, 'bed', [3.8,h,-3.6], 0, [3.6/1.62,.8,2.6/2.1], accent);
  solid(3.6, 0.5, 2.6, 3.8, h+0.25, -3.6, upholstery, 'bed', suiteBed);
  if (!suiteBed) box(3.6, 0.12, 1.2, 3.8, h+0.56, -3, trim);
  solid(2.8, 0.75, 0.9, -4, h+0.375, -4.9, wood, 'desk', placeInterior(rooftop, 'desk', [-4,h,-4.9], 0, [2,1,.9/.7]));
  box(3, 0.08, 0.2, 0, h+3.52, -2, light);
  section = g;
  for (const side of [-1, 1]) {
    box(0.5, h, 5, side*w/2, h/2, -3, trim);
    for (let j = 0; j < 5; j++)
      box(0.24, h, 0.65, side*(w/2-1-j*0.55), h/2, d/2, wood);
    box(2.5, 0.5, 1, side*4, h+0.25, 6, stone);
    box(2.4, 0.18, 0.95, side*4, h+0.58, 6, trim);
  }
  box(8, 0.24, 3, 0, 3.15, d/2+1, trim);
  for (const side of [-1, 1]) box(0.18, 3, 0.42, side*1.65, 1.5, 9, wood);
  neon(g, name, 0, 3.5, d/2+2.53, '#124451', '#fff3cf', 7, 0.8);
  batch.flush();
  zone(name + ' RESIDENCES', x-half, x+half, z-9, z+9);
  mapRect(x, z, w, d, '#70bbbf', '#fef3d6', true);
  g.attach(suite.g);
  // The facade, transparent windows, slabs, terrace and suite shell stay
  // attached at every distance. Only openings in opaque walls admit a view.
  const room = (group, min, max, openings) => {
    group.updateMatrixWorld = updateLodBranch;
    const bounds = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
    return { group, bounds, openings, casts: group.children.some(child => child.castShadow) };
  };
  const opening = (axis, sign, min, max) => ({
    axis, sign, bounds: new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max))
  });
  const sw = suite.w / 2;
  g._rooms = [
    room(apartments, [-half, 0, -9], [half, h, 9], [
      opening('z', 1, [-half, 0, 8.7], [half, h, 9]),
      opening('y', 1, [-half, h-0.25, -4.5], [-half+3.2, h, 4.5])
    ]),
    room(rooftop, [-sw, h, -6.5], [sw, h+3.6, 2.5], [
      opening('z', 1, [-sw, h, 2.1], [sw, h+3.6, 2.5]),
      opening('x', -1, [-sw, h+0.75, -4], [-sw+0.4, h+2.85, 0]),
      opening('x', 1, [sw-0.4, h+0.75, -4], [sw, h+2.85, 0])
    ])
  ];
  return { object: g, boxes };
}

function buildSurfShop({ at: [x, z], w, d }) {
  const name = 'HIGH TIDE SURF SHOP', y = 0.2;
  const timber = M(0xb97442), aqua = M(0x007e83, { texType: 'wood', wallDetail: true, wallGrime: 0.24, wallBump: 0.42 });
  const S = shell({ x, z, y, w, d, h: 4.4, name, wallMat: aqua, front: 'auto',
    side: [5, 2, 0.8], door: false, doorW: 3, floorMat: plankMaterial('oak') });
  const { g, boxes, solid } = S;
  flatRoof(S, M(0xfff2ce), { over: 1.6 });
  for (let i = -7; i <= 7; i++)
    makeBox(g, 1, 0.18, 2, i, 3.2, 5.85, M(i % 2 ? 0xff7053 : 0xfff3d2), { rx: 0.15 });
  neon(g, name, 0, 3.99, 5.1, '#073d48', '#ffe396', 11, 1);
  makeBox(g, 6, 1.05, 1.1, 0, 0.55, -2.4, timber);
  solid(x-3, x+3, y, y+1.1, z-2.95, z-1.85, 'counter', true);
  neon(g, 'BOARDS   /   REPAIRS   /   LESSONS', 0, 2.8, -4.55, '#fff3cf', '#045363', 7, 0.75);
  const board = sharedGeo('surfboard', () => new THREE.SphereGeometry(1, 16, 12));
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(board, M([0xff7455, 0xffcd52, 0x68d8d4][i % 3]));
      mesh.scale.set(0.39, 1.37, 0.11);
      mesh.rotation.z = side * 0.16;
      mesh.position.set(side * (i < 3 ? 4.6 : 2.9) + side * (i % 3), 1.47, i < 3 ? 5.4 : -4.35);
      g.add(mesh);
    }
  }
  const proxy = new THREE.Group();
  proxy.position.copy(g.position);
  worldRoot.add(proxy);
  makeBox(proxy, w, 4.4, d, 0, 2.2, 0, M(0x007e83));
  makeBox(proxy, w+1.6, 0.36, d+1.6, 0, 4.58, 0, M(0xfff2ce));
  registerBuildingLod(x, z, g, 47, 58, proxy);
  zone(name, S.minX, S.maxX, S.minZ, S.maxZ);
  mapRect(x, z, w, d, '#ff8661', '#075665', true);
  return { object: g, boxes };
}

export const BUILDING_BUILDERS = {
  penthouse: buildPenthouse,
  surf_shop: buildSurfShop,
  house_walkin: buildWalkInHouse,
  house_suburban: buildSuburbanHouse,
  shop_hotdog: buildHotdogStore,
  shop_pawn: buildPawnShop,
  shop_bank: buildReserveBank,
  shop_dealer: buildCarDealership,
  shop_armory: buildFirearmsArmory,
  shop_diner: buildDiner,
  apartment_block: buildApartmentBlock,
  container_stack: buildContainerStack,
  mesa: buildMesa,
  temple: buildTemple,
  hideout: buildHideout,
  arena: buildArena,
  hangar: buildHangar,
  theme_building: buildThemeBuilding,
  atc_tower: buildATCTower
};

export default BUILDING_BUILDERS;
