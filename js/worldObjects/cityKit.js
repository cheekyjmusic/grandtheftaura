import { storeLayout, fridgeLayout } from '../storeLayout.js';
import { interiorPart, interiorParts } from '../interiorModels.js';
import { rifleTable } from '../kingpinProps.js';
import { propPart } from '../propModels.js';
import { coverRect } from '../groundCover.js';
import * as THREE from 'three';
import { defineGeo, definePrefabs, groundMat } from '../worldkit.js';
import { HOUSE_PALETTE } from './cityKitData.js';
import { furnishHouse, furnishBlockGround, furnishStrip, furnishWarehouse, furnishAdobe, sofa, diningChair, bathSink, toilet } from './interiors.js';

defineGeo('prism', () => {
  const p = [
    [-0.5, -0.5, -0.5], [0, 0.5, -0.5], [0, 0.5, 0.5], [-0.5, -0.5, -0.5], [0, 0.5, 0.5], [-0.5, -0.5, 0.5],
    [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [0, 0.5, 0.5], [0.5, -0.5, -0.5], [0, 0.5, 0.5], [0, 0.5, -0.5],
    [-0.5, -0.5, 0.5], [0, 0.5, 0.5], [0.5, -0.5, 0.5],
    [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0, 0.5, -0.5],
    [-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5]
  ];
  // Outward facing gables, roof slopes and soffit.
  for (let i=0; i<p.length; i+=3) [p[i+1],p[i+2]] = [p[i+2],p[i+1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3));
  g.computeVertexNormals();
  return g;
});
defineGeo('pyr', () => new THREE.ConeGeometry(0.7071, 1, 4).rotateY(Math.PI / 4));

export const GLASS = { hex: 0x8fc4e8, metalness: 0.12, roughness: 0.06, transparent: true, opacity: 0.30, envMapIntensity: 1.7, depthWrite: false, glass: true };
const GLASS_LIT = { hex: 0x9fd2f0, metalness: 0.25, roughness: 0.05, transparent: true, opacity: 0.34, envMapIntensity: 2.0, depthWrite: false, glass: true };
const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== undefined ? +v : d);
const box = (m, p, s, extra = {}) => ({ g: 'box', m, p, s, ...extra });

export function addBuildingShell(parts, solids, o) {
  const { w, d, h } = o;
  parts.doors = parts.doors || [];
  const wall = o.wall ?? 0xd6d3d1;
  const faceWindows = o.windows || {};
  const doors = o.doors || [{ face: 'f', x: o.doorX ?? 0, w: o.doorW ?? 1.8, h: o.doorH ?? 2.4 }];
  const faceDefs = [
    ['f', w, d / 2, true], ['b', w, -d / 2, true],
    ['l', d, -w / 2, false], ['r', d, w / 2, false]
  ];
  parts.push(box(o.floor ?? 0xd6d3d1, [0, 0.035, 0], [w - 0.3, 0.07, d - 0.3], { recv: true }));
  solids.push({ b: [-w / 2 + 0.15, w / 2 - 0.15, -0.08, 0.08, -d / 2 + 0.15, d / 2 - 0.15], tag: 'building_floor', climb: true });

  for (const [face, length, edge, alongX] of faceDefs) {
    const faceDoors = doors.filter((v) => v.face === face);
    const windows = faceWindows[face] || [];
    const openings = [
      ...windows.map((v) => ({ ...v, kind: 'window' })),
      ...faceDoors.map((v) => ({ ...v, y: (v.h ?? 2.4) / 2, kind: 'door' }))
    ];
    const xs = [-length / 2, length / 2];
    const ys = [0, h];
    for (const opening of openings) {
      const halfW = opening.w / 2, halfH = opening.h / 2;
      xs.push(Math.max(-length / 2, opening.x - halfW), Math.min(length / 2, opening.x + halfW));
      ys.push(Math.max(0, opening.y - halfH), Math.min(h, opening.y + halfH));
    }
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const unique = (values) => values.filter((v, i) => i === 0 || Math.abs(v - values[i - 1]) > 0.001);
    const xCuts = unique(xs), yCuts = unique(ys);
    const z = alongX ? edge : 0, x = alongX ? 0 : edge;
    const wallDepth = 0.24;
    // Keep the original collision cells around openings. Draw contiguous
    // horizontal runs as one wall so there are no hidden internal faces.
    const runs = [];
    for (let xi = 0; xi < xCuts.length - 1; xi++) for (let yi = 0; yi < yCuts.length - 1; yi++) {
      const x0 = xCuts[xi], x1 = xCuts[xi + 1], y0 = yCuts[yi], y1 = yCuts[yi + 1];
      if (x1 - x0 < 0.01 || y1 - y0 < 0.01) continue;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const cut = openings.some((v) => Math.abs(cx - v.x) < v.w / 2 - 0.001 && Math.abs(cy - v.y) < v.h / 2 - 0.001);
      if (cut) continue;
      const center = alongX ? [cx, cy, z] : [x, cy, cx];
      const size = alongX ? [x1 - x0, y1 - y0, wallDepth] : [wallDepth, y1 - y0, x1 - x0];
      const axis = alongX ? 0 : 2;
      const run = runs[yi];
      if (run && run.end === x0) {
        run.end = x1;
        run.part.p[axis] = (run.start + x1) / 2;
        run.part.s[axis] = x1 - run.start;
      } else {
        const part = box(wall, center, size, { cast: true, recv: true });
        runs[yi] = { start:x0, end:x1, part };
        parts.push(part);
      }
      solids.push({ b: [center[0] - size[0] / 2, center[0] + size[0] / 2, y0, y1, center[2] - size[2] / 2, center[2] + size[2] / 2], tag: 'building_wall', climb: false });
    }

    for (const opening of openings) {
      const halfW = opening.w / 2, halfH = opening.h / 2;
      const depthSign = (face === 'f' || face === 'r') ? 1 : -1;
      const outer = (alongX ? z : x) + depthSign * (wallDepth / 2);          
      const mid = (alongX ? z : x);                                          
      const inner = mid - depthSign * (wallDepth / 2);                       
      const P = (along, y, across) => (alongX ? [along, y, across] : [across, y, along]);
      const S = (len, hgt, dep) => (alongX ? [len, hgt, dep] : [dep, hgt, len]);
      if (opening.kind === 'window') {
        if (o.boardedWindows) {
          const count = Math.ceil(opening.h / .22);
          const height = (opening.h + .14) / count;
          const wood = { hex: 0x73604a, texType: 'wood', roughness: .96, wallDetail: true };
          for (let i = 0; i < count; i++) {
            parts.push(box({ ...wood, hex: [0x73604a, 0x67523e, 0x8b7454][i % 3] }, P(opening.x, opening.y - halfH - .07 + (i + .5) * height, outer + depthSign * .035), S(opening.w + .22, height - .012, .07), { cast: true, recv: true }));
          }
          const pos = P(opening.x, opening.y, outer), size = S(opening.w + .22, opening.h + .14, .16);
          solids.push({ b: [pos[0]-size[0]/2,pos[0]+size[0]/2,pos[1]-size[1]/2,pos[1]+size[1]/2,pos[2]-size[2]/2,pos[2]+size[2]/2], tag: 'boarded_window', climb: false });
          continue;
        }
        const frame = o.frame ?? 0x475569;
        const gw = opening.w - 0.1, gh = opening.h - 0.1;
        const panePos = P(opening.x, opening.y, mid);
        const paneSize = S(gw, gh, 0.03);
        parts.push(box(o.glass ?? GLASS, panePos, paneSize));
        solids.push({ b: [panePos[0] - paneSize[0] / 2, panePos[0] + paneSize[0] / 2, opening.y - halfH, opening.y + halfH, panePos[2] - paneSize[2] / 2, panePos[2] + paneSize[2] / 2], tag: 'window_glass', climb: false });
        const fo = outer - depthSign * 0.03;
        for (const side of [-1, 1]) {
          parts.push(box(frame, P(opening.x + side * (halfW - 0.04), opening.y, fo), S(0.08, opening.h, 0.07)));
        }
        parts.push(box(frame, P(opening.x, opening.y - halfH + 0.04, fo), S(opening.w, 0.08, 0.07)));
        parts.push(box(frame, P(opening.x, opening.y + halfH - 0.04, fo), S(opening.w, 0.08, 0.07)));
        if (opening.w > 1.3) parts.push(box(frame, P(opening.x, opening.y, mid + depthSign * 0.02), S(0.045, gh, 0.05)));
        if (opening.h > 2.0) parts.push(box(frame, P(opening.x, opening.y + opening.h * 0.18, mid + depthSign * 0.02), S(gw, 0.045, 0.05)));
        const sillOut = outer + depthSign * 0.07;
        parts.push(box(o.sill ?? 0xcfc8ba, P(opening.x, opening.y - halfH - 0.035, sillOut), S(opening.w + 0.28, 0.07, 0.2), { cast: true }));
        if (o.lintel && opening.y < 8) parts.push(box(o.lintel, P(opening.x, opening.y + halfH + 0.07, outer + depthSign * 0.025), S(opening.w + 0.22, 0.14, 0.1)));
        const hsh = hash01(opening.x * 7.31 + opening.y * 3.17 + (alongX ? 1.7 : 5.3) + length * 0.13);
        const inZ = inner + depthSign * 0.03;
        const hiFloor = opening.y > 12;                  
        if (hsh < (hiFloor ? 0.12 : 0.38)) {
          const cc = CURTAINS[Math.floor(hash01(hsh * 91.7) * CURTAINS.length)];
          const cw = Math.max(0.22, opening.w * 0.26);
          for (const side of [-1, 1]) {
            const p = P(opening.x + side * (halfW - cw / 2 - 0.02), opening.y + 0.05, inZ - depthSign*.10);
            if (!interiorPart(parts, "curtain", p, alongX ? 0 : Math.PI/2, [cw,opening.h*.92,.6], cc)) parts.push(box(cc, p, S(cw, opening.h * 0.92, 0.05)));
          }
          parts.push(box(0x3b2f2a, P(opening.x, opening.y + halfH - 0.03, inZ - depthSign * 0.015), S(opening.w, 0.04, 0.05)));
        } else if (hsh < (hiFloor ? 0.3 : 0.7)) {
          const drop = 0.25 + hash01(hsh * 37.1) * 0.5;
          const p = P(opening.x, opening.y + halfH - (opening.h * drop) / 2 - 0.04, inZ - depthSign*.08);
          if (!interiorPart(parts, "blind", p, alongX ? 0 : Math.PI/2, [opening.w-.1,opening.h*drop,1])) parts.push(box(0xe8e3d6, p, S(opening.w - 0.1, opening.h * drop, 0.03)));
        }
      } else {
        const trim = o.frame ?? 0x475569;
        for (const side of [-1, 1]) {
          parts.push(box(trim, P(opening.x + side * (halfW + 0.06), opening.h / 2, outer + depthSign * 0.03), S(0.12, opening.h, 0.16)));
        }
        parts.push(box(trim, P(opening.x, opening.h + 0.06, outer + depthSign * 0.03), S(opening.w + 0.24, 0.12, 0.16)));
        parts.push(box(0x8a8a86, P(opening.x, 0.03, mid), S(opening.w, 0.06, wallDepth + 0.1)));       
        if (opening.openable !== false) {
          const big = opening.w > 3.4 && opening.h > 3.6;
          const kind = opening.kind2 || (big ? 'roller' : (opening.w > 2.45 ? 'double' : 'single'));
          const style = opening.style || o.doorStyle || (kind === 'roller' ? 'garage' : 'wood');
          parts.doors.push({
            p: P(opening.x, 0, mid),
            ry: face === 'f' ? 0 : face === 'b' ? Math.PI : face === 'r' ? Math.PI / 2 : -Math.PI / 2,
            w: opening.w, h: opening.h, kind, style,
            color: opening.color ?? o.doorColor ?? 0x6b4a2f,
            hinge: opening.hinge ?? 1, locked: Boolean(opening.locked)
          });
        }
      }
    }
  }
}

const HOUSE_DOORS = [0x6b4a2f, 0x2f4f6f, 0x7a2f2f, 0x3d5a3d, 0x2b2b2e, 0xb08d57, 0x8a6a4a];
const CURTAINS = [0xb45f5f, 0xd8c9a8, 0x5f7fa6, 0x7aa07a, 0xcdb4d6, 0xe2d6bd, 0x8d6f5a];
function hash01(n) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function addDesk(parts, x, y, z, width = 1.6, depth = 0.76) {
  const topY = y + 0.78;
  parts.push(box(0x5b3826, [x, topY, z], [width, 0.1, depth], { cast: true }));
  parts.push(box(0x8a5a37, [x, topY + 0.06, z], [width - 0.08, 0.025, depth - 0.08]));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    parts.push(box(0x34251e, [x + sx * (width / 2 - 0.09), y + 0.38, z + sz * (depth / 2 - 0.08)], [0.09, 0.76, 0.09]));
  }
  parts.push(box(0x70462f, [x, y + 0.53, z - depth * 0.27], [width * 0.56, 0.22, depth * 0.36]));
  parts.push(box(0x303b4a, [x, topY + 0.18, z - depth * 0.12], [0.46, 0.27, 0.08], { r: [-0.12, 0, 0] }));
  parts.push(box(0x1e293b, [x, topY + 0.04, z + depth * 0.2], [0.48, 0.025, 0.18]));
}

function addChair(parts, x, y, z, color = 0x2563eb) {
  parts.push(box(0x334155, [x, y + 0.52, z], [0.62, 0.12, 0.62], { cast: true }));
  parts.push(box(color, [x, y + 0.59, z], [0.56, 0.08, 0.56]));
  parts.push(box(0x334155, [x, y + 0.94, z - 0.24], [0.62, 0.72, 0.12], { cast: true }));
  parts.push(box(color, [x, y + 0.96, z - 0.17], [0.54, 0.58, 0.035]));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    parts.push(box(0x475569, [x + sx * 0.23, y + 0.26, z + sz * 0.23], [0.055, 0.52, 0.055]));
  }
}

function addCashRegister(parts, x, y, z, scale = 1) {
  parts.push(box(0x1f2937, [x, y + 0.10 * scale, z], [0.56 * scale, 0.18 * scale, 0.44 * scale], { cast: true }));
  parts.push(box(0x0f172a, [x, y + 0.24 * scale, z - 0.07 * scale], [0.42 * scale, 0.12 * scale, 0.30 * scale]));
  parts.push(box({ hex: 0x38bdf8, emissive: 0x0c4a6e, emissiveIntensity: 0.25, roughness: 0.25 }, [x, y + 0.44 * scale, z - 0.06 * scale], [0.38 * scale, 0.30 * scale, 0.07 * scale], { r: [-0.18, 0, 0] }));
  parts.push(box(0x020617, [x, y + 0.43 * scale, z + 0.17 * scale], [0.22 * scale, 0.03 * scale, 0.16 * scale]));
  parts.push(box(0x94a3b8, [x + 0.31 * scale, y + 0.20 * scale, z + 0.03 * scale], [0.13 * scale, 0.07 * scale, 0.22 * scale]));
}

function addProduceBin(parts, x, y, z, colors, count = 12) {
  parts.push(box(0x6b422d, [x, y + 0.28, z], [2.4, 0.56, 1.7], { cast: true }));
  parts.push(box(0x9a6b45, [x, y + 0.58, z], [2.35, 0.08, 1.65]));
  for (let i = 0; i < count; i++) {
    const px = x - 0.86 + (i % 6) * 0.34;
    const pz = z - 0.47 + Math.floor(i / 6) * 0.68;
    parts.push({ g: 'sphere', m: colors[i % colors.length], p: [px, y + 0.78 + (i % 3) * 0.03, pz], s: [0.20, 0.18, 0.20], cast: true });
  }
}

const HOUSE_WALLS = HOUSE_PALETTE.walls;
const HOUSE_ROOFS = HOUSE_PALETTE.roofs;

function addWindowRow(count, length, y, width = 1.25, height = 1.3, spacing = 3.2) {
  return Array.from({ length: count }, (_, i) => ({ x: (i - (count - 1) / 2) * spacing, y, w: Math.min(width, length / count - 0.25), h: height }));
}

const bld_house = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'floors', 'wall', 'roof', 'variant', 'ry', 'y', 'kingpinTarget'],
  footprint: (r) => [num(r.w, 10), num(r.d, 9)],
  build(ctx) {
    const w = num(ctx.w, 10), d = num(ctx.d, 9), fl = num(ctx.floors, 1), H = fl * 3.0;
    const wall = { hex: ctx.wall ?? HOUSE_WALLS[0], texType: 'siding', repeatX: 3, repeatY: 2, roughness: 0.9, wallDetail: true };
    const v = ctx.variant || 'gable';
    const roof = { hex: ctx.roof ?? HOUSE_ROOFS[0], texType: v === 'flat' ? 'concrete' : 'shingles', roughness: .84 };
    const parts = [], solids = [], frontCount = Math.max(2, Math.round(w / 3.6));
    const front = [], back = [], sides = [];
    for (let floor = 0; floor < fl; floor++) {
      const wy = 1.7 + floor * 3;
      front.push(...addWindowRow(frontCount, w, wy, 1.1, 1.2, 3.0).filter((v) => Math.abs(v.x - w * 0.18) > 1.15));
      back.push(...addWindowRow(frontCount, w, wy, 1.1, 1.2, 3.0));
      sides.push(...addWindowRow(2, d, wy, 1.0, 1.2, 3.2));
    }
    addBuildingShell(parts, solids, {
      w, d, h: H, wall, floor: { hex: 0xd6d3d1, texType: 'concrete', roughness: 0.85 }, frame: 0x6b7280,
      doorX: w * 0.18, doors: [{ face: 'f', x: w * 0.18, w: 1.3, h: 2.3, locked: Boolean(ctx.kingpinTarget) }],
      boardedWindows: Boolean(ctx.kingpinTarget),
      doorColor: HOUSE_DOORS[Math.floor(hash01(w * 3.1 + d * 1.7 + (ctx.wall || 0) * 0.00001) * HOUSE_DOORS.length)], doorStyle: 'wood',
      sill: 0xe4ded0, windows: { f: front, b: back, l: sides, r: sides }
    });
    parts.push(box(0x8a8478, [0, 0.12, 0], [w + 0.3, 0.24, d + 0.3]));
    if (v === 'flat') {
      parts.push(box(roof, [0, H + 0.18, 0], [w + 0.5, 0.36, d + 0.5], { cast: true }));
      parts.push(box(0x2a2f36, [w * 0.18, H + 0.6, -d * 0.1], [1.4, 0.5, 1.4]));
    } else if (v === 'hip') {
      parts.push({ g: 'pyr', m: roof, p: [0, H + 1.2, 0], s: [w + 0.9, 2.4, d + 0.9], cast: true });
    } else {
      parts.push({ g: 'prism', m: roof, p: [0, H + 1.25, 0], s: [w + 0.8, 2.5, d + 0.8], cast: true });
    }
    parts.push(box(0xd8d2c4, [w * 0.18, 0.1, d / 2 + 0.9], [2.4, 0.2, 1.7]));
    if (v !== 'flat') parts.push(box(roof, [w * 0.18, 2.75, d / 2 + 0.9], [2.6, 0.18, 1.9]));
    if (w >= 7 && d >= 6) {
      furnishHouse(parts, solids, w, d, hash01(w * 1.37 + d * 2.11 + fl), true);
    } else {
      sofa(parts, solids, -w*.14, .07, .35, 0, 0, 2.6);
      diningChair(parts, -w*.14, .04, -d*.18);
      bathSink(parts, solids, w*.31, .06, -d*.28);
      toilet(parts, solids, w*.31, .06, -d*.03);

    }
    if (ctx.garage) parts.push(box(0xcfcac0, [-w * 0.25, 1.2, d / 2 + 0.06], [w * 0.4, 2.4, 0.1]));
    if (v === 'gable' && w > 8) parts.push(box(0x6d3b2b, [-w * 0.28, H + 2.2, 0], [0.8, 1.8, 0.8]));
    return { parts, solids, doors: parts.doors };
  }
};

const STYLE = {
  brick:    { tex: { texType: 'brick', repeatX: 6, repeatY: 4, roughness: 0.9, wallDetail: true }, wall: 0xa55a3c, trim: 0xe3d9c6 },
  stucco:   { tex: { roughness: 0.95, wallDetail: true, wallKind: 'plaster' }, wall: 0xe2d3b4, trim: 0xf4efe4 },
  concrete: { tex: { texType: 'concrete', repeatX: 6, repeatY: 4, roughness: 0.9, wallDetail: true }, wall: 0xb9bcc0, trim: 0x8c9096 },
  glass:    { tex: { metalness: 0.5, roughness: 0.2 }, wall: 0x5d7f9b, trim: 0x2a3b4b },
  modern:   { tex: { roughness: 0.7 }, wall: 0xdfe3e6, trim: 0x2d3640 }
};
const bld_block = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'floors', 'style', 'wall', 'awning', 'ground', 'ry', 'y', 'roofKit'],
  footprint: (r) => [num(r.w, 24), num(r.d, 24)],
  build(ctx) {
    const w = num(ctx.w, 24), d = num(ctx.d, 24), fl = Math.max(2, Math.round(num(ctx.floors, 5)));
    const st = STYLE[ctx.style] || STYLE.brick, wall = ctx.wall ?? st.wall;
    const gH = ctx.ground === 'lobby' ? 4.2 : 4.4, fH = 3.3, H = gH + (fl - 1) * fH;
    const parts = [], solids = [], glass = ctx.style === 'glass' ? GLASS_LIT : GLASS;
    const bay = ctx.style === 'glass' ? 2.2 : 3.4;
    const nx = Math.max(2, Math.floor((w - 2) / bay)), nz = Math.max(2, Math.floor((d - 2) / bay));
    const ww = ctx.style === 'glass' ? bay - 0.3 : 1.5, wh = ctx.style === 'glass' ? 2.3 : 1.7;
    const front = [], back = [], side = [];
    for (let i = 0; i < nx; i++) {
      const x = (i - (nx - 1) / 2) * bay;
      if (Math.abs(x) > 2.2) front.push({ x, y: 1.9, w: Math.min(ww, bay - 0.25), h: 2.8 });
    }
    for (let floor = 1; floor < fl; floor++) {
      const y = gH + (floor - 1) * fH + fH / 2 + 0.1;
      front.push(...addWindowRow(nx, w, y, ww, wh, bay));
      back.push(...addWindowRow(nx, w, y, ww, wh, bay));
      side.push(...addWindowRow(nz, d, y, ww, wh, bay));
    }
    addBuildingShell(parts, solids, {
      w, d, h: H, wall: { hex: wall, ...st.tex }, floor: ctx.ground === 'lobby' ? 0xbfc4c9 : 0xcbd5e1,
      glass, frame: st.trim, doors: [{ face: 'f', x: 0, w: 2.2, h: 2.8 }], doorStyle: 'glass',
      lintel: ctx.style === 'brick' || ctx.style === 'concrete' ? st.trim : null, sill: st.trim,
      windows: { f: front, b: back, l: side, r: side }
    });
    parts.push(box(st.trim, [0, H + 0.4, 0], [w + 0.5, 0.8, d + 0.5]));
    parts.push(box(st.trim, [0, gH, 0], [w + 0.25, 0.35, d + 0.25]));
    const groundRetail = ctx.ground !== 'lobby';
    if (groundRetail) {
      const count = Math.max(2, Math.floor((w - 2) / 5));
      for (let i = 0; i < count; i++) {
        const x = (i - (count - 1) / 2) * ((w - 2) / count);
        if (ctx.awning !== false) parts.push(box(ctx.awning ?? 0xb91c1c, [x, 3.5, d / 2 + 0.7], [(w - 2) / count - 0.5, 0.18, 1.4]));
      }
      for (let i = -1; i <= 1; i++) {
        const x = i * Math.min(5, w / 5);
        parts.push(box(0x475569, [x, 0.65, -d * 0.08], [3.2, 1.3, 0.9], { cast: true }));
        parts.push(box(0x64748b, [x, 1.34, -d * 0.08], [3.35, 0.08, 1.0]));
        solids.push({ b: [x - 1.6, x + 1.6, 0, 1.35, -d * 0.08 - 0.45, -d * 0.08 + 0.45], tag: 'retail_shelf', climb: true });
      }
      parts.push(box(0x78350f, [w * 0.28, 0.55, d / 2 - 2.2], [3.5, 1.1, 0.9], { cast: true }));
    } else {
      parts.push(box(0x475569, [0, 0.62, -d * 0.12], [4.2, 1.1, 1.0], { cast: true }));
      parts.push(box(0x334155, [-w * 0.28, 0.45, d * 0.08], [2.2, 0.9, 1.0], { cast: true }));
      parts.push(box(0x334155, [w * 0.28, 0.45, d * 0.08], [2.2, 0.9, 1.0], { cast: true }));
    }
    furnishBlockGround(parts, solids, w, d, gH, !groundRetail, hash01(w * 1.9 + d * 0.7 + fl));
    parts.push(box(0x6b7078, [w * 0.2, H + 1.4, d * 0.15], [2.6, 1.2, 2.2]));
    if (w * d > 500) parts.push(box(0x6b7078, [-w * 0.22, H + 1.3, -d * 0.2], [3.2, 1.0, 2.6]));
    if (fl >= 6) {
      parts.push({ g: 'cyl', m: 0x7a5a3a, p: [w * 0.3, H + 3.2, -d * 0.25], s: [2.6, 3.4, 2.6] });
      parts.push({ g: 'cone', m: 0x5e4630, p: [w * 0.3, H + 5.5, -d * 0.25], s: [2.9, 1.3, 2.9] });
    }
    return { parts, solids, doors: parts.doors };
  }
};

const bld_warehouse = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'h', 'wall', 'doors', 'ry', 'y', 'store', 'kingpinHideout'],
  footprint: (r) => [num(r.w, 36), num(r.d, 24)],
  build(ctx) {
    const w = num(ctx.w, 36), d = num(ctx.d, 24), h = num(ctx.h, 8.5), store = !!ctx.store;
    const parts = [], solids = [], wall = { hex: ctx.wall ?? 0x9aa3ad, texType: 'concrete', repeatX: 8, repeatY: 2, roughness: 0.9, wallDetail: true };
    if (ctx.kingpinHideout) {
      const darkBrick = { hex: 0x403332, texType: 'brick', roughness: 0.94, wallDetail: true };
      addBuildingShell(parts, solids, { w, d, h, wall: darkBrick, floor: { hex: 0x656665, texType: 'concrete' },
        doors: [{ face: 'f', x: 0, w: 1.5, h: 2.5, style: 'rustySteel', color: 0x655d53 }], frame: 0x433d36 });
      parts.push({ g: 'prism', m: 0x6c7580, p: [0, h + 0.9, 0], s: [d + 0.6, 1.8, w + 0.6], r: [0, Math.PI / 2, 0], cast: true });
      const officeStart = -d / 2 + 9;
      const panel = (x, y, z, sx, sy, sz, color) => {
        parts.push(box(color, [x, y, z], [sx, sy, sz], { cast: true, recv: true }));
        solids.push({ b: [x-sx/2,x+sx/2,y-sy/2,y+sy/2,z-sz/2,z+sz/2], tag: 'building_wall', climb: false });
      };
      for (const side of [-1, 1]) {
        const length = d / 2 - officeStart;
        panel(side * 1.85, h / 2, officeStart + length / 2, .24, h, length, darkBrick);
        panel(side * 4.2, h / 2, -d / 2 + 4.5, .24, h, 9, darkBrick);
        panel(side * 3.025, h / 2, officeStart, 2.6, h, .24, darkBrick);
      }
      panel(0, 3.3, 0, 8.4, .18, d - .24, 0x434542);
      for (let z = d / 2 - 2; z > officeStart; z -= 4) {
        parts.push(box({ hex: 0xffe6bb, emissive: 0xffd18b, emissiveIntensity: .8 }, [0, 3.17, z], [1.2, .08, .25]));
      }
      const bossZ = -d / 2 + 3;
      addChair(parts, 0, .08, bossZ, 0x292725);
      const { x, z, top, width, depth } = rifleTable;
      const tableZ = bossZ + z;
      const table = interiorParts('coffee_table');
      if (table) {
        for (const { geometry, material } of table) {
          // Leave the coffee table's books off the rifle display.
          if (material.name !== 'Dark trim' && material.name !== 'Walnut') continue;
          parts.push({ geometry, m: 'steel', p: [x, .07, tableZ],
            s: [width, (top - .07) / .4205, depth / .55], tier: 'detail', recv: true });
        }
        solids.push({ b: [x-width/2, x+width/2, .07, top, tableZ-depth/2, tableZ+depth/2],
          tag: 'building_wall', climb: false });
      } else {
        panel(x, (.07+top)/2, tableZ, width, top-.07, depth, 'steel');
      }
      if (!interiorPart(parts, 'dining_table', [1.55, .005, bossZ], 0, [1.05 / 1.3, 1.05 / .78, .85 / .85])) {
        panel(1.55, .53, bossZ, 1.05, 1.05, .85, 0x57483b);
      }
      parts.push(box({ hex: 0xffd9af, emissive: 0xffa958, emissiveIntensity: .8 }, [0, 3.17, bossZ + 1], [2.0, .08, .35]));
      return { parts, solids, doors: parts.doors };
    }
    const loadingCount = store ? 1 : Math.max(1, Math.floor(num(ctx.doors, Math.floor(w / 9))));
    const doors = store
      ? [{ face: 'f', x: 0, w: 2.8, h: 2.8 }]
      : Array.from({ length: loadingCount }, (_, i) => ({ face: 'f', x: (i - (loadingCount - 1) / 2) * (w / loadingCount), w: Math.min(4.2, w / loadingCount - 0.5), h: 4.4 }));
    const windows = store
      ? { f: [{ x: -w * 0.35, y: 2.1, w: 5.6, h: 2.8 }, { x: w * 0.35, y: 2.1, w: 5.6, h: 2.8 }], l: [{ x: 0, y: 2.1, w: 3.4, h: 2.6 }], r: [{ x: 0, y: 2.1, w: 3.4, h: 2.6 }] }
      : { b: addWindowRow(Math.max(2, Math.floor(w / 8)), w, h - 1.4, 2.2, 0.9, 6) };
    const floor = store ? { hex: 0xd6d3d1, texType: 'tile', roughness: 0.42 }
      : { hex: 0x9ca3af, texType: 'concrete', roughness: 0.74 };
    addBuildingShell(parts, solids, { w, d, h, wall, floor, doors, windows, frame: store ? 0x475569 : 0x334155, doorStyle: store ? 'glass' : 'garage', doorColor: 0xc9ced4 });
    parts.push({ g: 'prism', m: 0x6c7580, p: [0, h + 0.9, 0], s: [d + 0.6, 1.8, w + 0.6], r: [0, Math.PI / 2, 0], cast: true });
    // Continuous ceiling, with exposed purlins on the factory floor.
    const ceiling = store ? Math.min(h-.3, 5.1) : h-.2;
    parts.push(box(store ? 0xe5e7e5 : 0x758394, [0,ceiling,0], [w,.2,d], {recv:true}));
    const diffuser = { hex: 0xf8fafc, emissive: store ? 0xfff9ea : 0xedf6ff, emissiveIntensity: 1.4 };
    const bays = Math.max(2, Math.round(w / 7));
    for (let z=-d/2+1.6; z<d/2-.35; z+=store ? 3.2 : 5.4) {
      parts.push(box(store?0xbec8c9:0x364859,[0,ceiling-.2,z],[w-.25,store ? .12 : .34,.19],{tier:'detail'}));
      if (!store) parts.push(box(0x48586d,[0,ceiling-.39,z],[w-.25,.075,.44],{tier:'detail'}));
      for (let n = 0; n < bays; n++) {
        const x = w * ((n + .5) / bays - .5), y = ceiling - (store ? .3 : .47);
        parts.push(box(0x8e9ca4,[x,y,z],[3.15,.1,.42],{tier:'detail'}));
        parts.push(box(diffuser,[x,y-.064,z],[3,.04,.31],{tier:'detail'}));
      }
    }
    if (store) {
      const { aisles, center, halfRun, checkout, tillZ, productZ } = storeLayout(w, d);
      const fixtures = parts.length;
      const colors = [0x22c55e, 0xf97316, 0xef4444, 0xfacc15, 0xa3e635];
      // The first four aisles own the pickup slots. Wider stores also have
      // lower gondolas, leaving the central sightline and cross aisles open.
      if (w > 46) for (const offset of [-.43,-.27,-.19,-.048,.048,.19,.27,.43]) {
        const x = w * offset, span = halfRun * 1.74;
        parts.push(box(0x334155,[x,.65,center],[1.24,1.3,span]));
        for (let shelf=0;shelf<3;shelf++) {
          const y=.33+shelf*.42;
          parts.push(box(0xe2e8f0,[x,y,center],[1.57,.06,span]));
          for(let k=0;k<8;k++) {
            const z=center+((k+.5)/8-.5)*span;
            const tone = [0xab624d,0xd0a65b,0x649379,0x547c94,0xa05838][(shelf*3+k)%5];
            for (const side of [-1,1]) {
              const sx = x + side*.69;
              for (const dz of [-.25,.25]) {
                const pz=z+dz*span/8;
                parts.push(box(tone,[sx,y+.19,pz],[.21,.31,span/16-.035]));
                parts.push(box(0xeee1c4,[sx+side*.11,y+.21,pz],[.018,.13,span/20]));
              }
            }
          }
        }
        solids.push({b:[x-.78,x+.78,0,1.52,center-span/2,center+span/2],tag:'gondola',climb:true});
      }
      for (let i = 0; i < 4; i++) {
        const x = aisles[i];
        parts.push(box(0x334155, [x, 1.05, center], [1.35, 2.1, halfRun * 2], { cast: true }));
        for (const side of [-1, 1]) {
          const sx = x + side * 0.73;
          for (let level = 0; level < 4; level++) {
            const y = 0.48 + level * 0.43;
            parts.push(box(0x9ca3af, [sx, y, center], [0.12, 0.045, halfRun * 2 - .2]));
            parts.push(box(0x64748b, [sx, y + 0.025, center], [0.08, 0.08, halfRun * 2 - .25]));
            for (let item = 0; item < 6; item++) {
              // Reserve the exact slots filled by interactive stock.
              if (level < 3 && item === level * 2 && side === (level % 2 ? 1 : -1)) continue;
              const iz = productZ(item);
              const color = colors[(i * 3 + level + item) % colors.length];
              const cereal = (i + level + item) % 2 === 0;
              const carton = cereal && propPart('cereal');
              if (carton) {
                parts.push({ ...carton, p: [sx, y + 0.03, iz], r: [0, side * Math.PI / 2, 0],
                  s: [0.18 / 0.34, 0.34 / 0.46, 0.27 / 0.14] });
                continue;
              }
              parts.push(box(color, [sx, y + 0.20, iz], cereal ? [0.27, 0.34, 0.18] : [0.21, 0.27, 0.21], { cast: true }));
              if (cereal) parts.push(box(0xf8fafc, [sx + side * 0.139, y + 0.20, iz], [0.018, 0.08, 0.12]));
            }
          }
        }
        for (const end of [-1, 1]) for (const side of [-1, 1]) {
          parts.push(box(0x64748b, [x + side * 0.62, 1.08, center + end * halfRun], [0.07, 2.12, 0.08]));
        }
        parts.push(box(0xf8fafc, [x, 2.16, center], [1.54, .13, halfRun*2]));
        for (const end of [-1,1]) {
          const z = center + end * halfRun;
          parts.push(box(colors[i],[x,1.92,z+end*.04],[1.22,.28,.09]));
          for (let k=0;k<3;k++) {
            parts.push(box(0x9ca3af,[x,.36+k*.48,z+end*.18],[1.28,.06,.36]));
            for(let j=-1;j<=1;j++) parts.push(box(colors[(i+k)%5],[x+j*.36,.56+k*.48,z+end*.18],[.33,.33,.26]));
          }
        }
        solids.push({ b: [x - .82, x + .82, 0, 2.2, center - halfRun - .36, center + halfRun + .36], tag: 'supermarket_aisle', climb: true });
      }
      for (const x of checkout) {
        const z = tillZ;
        parts.push(box(0x225955, [x, .52, z], [1.08, 1.04, 3.1]));
        parts.push(box(0xb8bfc4, [x, 1.05, z], [1.16, .09, 3.2]));
        parts.push(box(0x20272c, [x, 1.11, z - .64], [.91, .04, 1.74]));
        parts.push(box(0x455766, [x, 1.12, z + .49], [.48, .07, .36]));
        addCashRegister(parts, x + .12, 1.1, z + 1.06, .92);
        parts.push(box(0x44505c, [x - .48, 1.91, z + 1.3], [.05, 1.65, .05]));
        parts.push(box(0x38b98d, [x - .48, 2.73, z + 1.3], [.54, .35, .21]));
        solids.push({ b: [x - .58, x + .58, 0, 1.12, z - 1.6, z + 1.6], tag: 'checkout_counter', climb: true });
      }
      for (const [offset, color] of [[.36, 0xd34b28], [.18, 0x89a83a]]) {
        const x = -w * offset;
        addProduceBin(parts, x, .06, tillZ, [color, color, 0xe7b644], 12);
        solids.push({ b:[x-1.2,x+1.2,0,.9,tillZ-.85,tillZ+.85], tag:'produce_bin', climb:true });
      }
      const { width: fridgeW, z: fridgeZ, front: fridgeFront } = fridgeLayout(w, d);
      parts.push(box(0x0f172a, [0, 1.3, fridgeZ - 0.50], [fridgeW - 0.35, 2.5, 0.08]));
      parts.push(box(0x94a3b8, [-fridgeW / 2, 1.3, fridgeZ], [0.18, 2.6, 1.2]));
      parts.push(box(0x94a3b8, [fridgeW / 2, 1.3, fridgeZ], [0.18, 2.6, 1.2]));
      parts.push(box(0xe2e8f0, [0, 2.54, fridgeZ], [fridgeW, 0.12, 1.2]));
      parts.push(box(0xe2e8f0, [0, 0.06, fridgeZ], [fridgeW, 0.12, 1.2]));
      for (let shelf = 0; shelf < 3; shelf++) {
        const sy = 0.55 + shelf * 0.72;
        parts.push(box(0x94a3b8, [0, sy, fridgeZ + 0.18], [fridgeW - 0.35, 0.06, 0.68]));
      }
      for (let i = 0; i < 5; i++) {
        const x = -fridgeW / 2 + (i + 0.5) * (fridgeW / 5);
        parts.push(box({ hex: 0xe2e8f0, emissive: 0xc4eeff, emissiveIntensity: 1 }, [x, 2.37, fridgeFront + .08], [fridgeW / 5 - 0.15, 0.08, 0.12]));
        parts.push(box(0x38bdf8, [x, 2.58, fridgeFront + .08], [fridgeW / 5 - 0.05, 0.30, 0.12]));
      }
      solids.push({ b:[-fridgeW/2,fridgeW/2,0,2.6,fridgeZ-.6,fridgeZ+.6], tag:'store_fridge', climb:false });
      for (let i = fixtures; i < parts.length; i++) {
        parts[i].tier = 'detail';
        parts[i].cast = false;
      }
    }
    if (!store) furnishWarehouse(parts, solids, w, d, h, hash01(w * 0.9 + d * 1.7 + h));
    return { parts, solids, doors: parts.doors };
  }
};

const bld_strip = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'wall', 'awning', 'ry', 'y', 'sign'],
  footprint: (r) => [num(r.w, 40), num(r.d, 14)],
  build(ctx) {
    const w = num(ctx.w, 40), d = num(ctx.d, 14), h = 5.2;
    const parts = [], solids = [], n = Math.max(2, Math.floor(w / 8));
    const cols = [0xb91c1c, 0x1d4ed8, 0x15803d, 0xb45309, 0x7e22ce, 0x0e7490];
    const doors = [], windows = { f: [] };
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (w / n), offset = (i % 2 ? -1 : 1) * (w / n) * 0.25;
      doors.push({ face: 'f', x: x + offset, w: 1.4, h: 2.35 });
      windows.f.push({ x: x - offset, y: 1.75, w: Math.min(3.2, (w / n) * 0.42), h: 2.5 });
    }
    addBuildingShell(parts, solids, { w, d, h, wall: { hex: ctx.wall ?? 0xd8cdb8, roughness: 0.9, wallDetail: true, wallKind: 'plaster' }, floor: 0xd6d3d1, doors, windows, frame: 0x475569, doorStyle: 'glass' });
    parts.push(box(0x4b5563, [0, h + 0.25, 0], [w + 0.4, 0.5, d + 0.4]));
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (w / n);
      parts.push(box(ctx.awning ?? cols[i % cols.length], [x, 3.55, d / 2 + 0.9], [w / n - 0.8, 0.18, 1.8]));
      parts.push(box(0xf1f5f9, [x, 4.5, d / 2 + 0.06], [w / n - 2.2, 0.8, 0.1]));
      parts.push(box(0x78350f, [x, 0.58, -d * 0.05], [2.4, 1.16, 0.9], { cast: true }));
      parts.push(box(0x9a6b45, [x, 1.2, -d * 0.05], [2.5, 0.08, 1.0]));
      addCashRegister(parts, x - 0.4, 1.25, -d * 0.05, 0.72);
      solids.push({ b: [x - 1.2, x + 1.2, 0, 1.2, -d * 0.05 - 0.45, -d * 0.05 + 0.45], tag: 'shop_counter', climb: true });
      parts.push(box(cols[i % cols.length], [x - 1.2, 1.0, -d / 2 + 1.3], [1.1, 1.8, 0.6], { cast: true }));
    }
    furnishStrip(parts, solids, w, d, n, h, hash01(w * 0.77 + d * 1.3));
    return { parts, solids, doors: parts.doors };
  }
};

const lot = {
  kind: 'surface', validate: false, params: ['at', 'w', 'd', 'color', 'surface', 'h', 'y', 'lines', 'solid'],
  footprint: (r) => [num(r.w, 10), num(r.d, 10)],
  build(ctx) {
    const w = num(ctx.w, 10), d = num(ctx.d, 10), h = num(ctx.h, 0.1);
    const grass = ctx.surface === 'grass';
    coverRect(ctx.xf.x,ctx.xf.z,w,d,ctx.xf.y,grass);
    const material = grass
      ? groundMat('grass', {repeatX:w/3, repeatY:d/3})
      : { hex: ctx.color ?? 0x6b7280, roughness: 0.95 };
    const parts = [box(material, [0, -h / 2, 0], [w, h, d], { recv: true })];
    if (ctx.lines) {                
      const n = Math.floor(w / 2.8);
      for (let i = 0; i <= n; i++) parts.push(box(0xe5e7eb, [(i - n / 2) * 2.8, 0.01, 0], [0.12, 0.02, d - 1.2]));
    }
    return { parts, solids: [] };
  }
};

const bld_adobe = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'floors', 'wall', 'ry', 'y'],
  footprint: (r) => [num(r.w, 9), num(r.d, 8)],
  build(ctx) {
    const w = num(ctx.w, 9), d = num(ctx.d, 8), H = 3.4 * num(ctx.floors, 1);
    const wall = ctx.wall ?? 0xd5a874, parts = [], solids = [];
    addBuildingShell(parts, solids, {
      w, d, h: H, wall: { hex: wall, roughness: 1, wallDetail: true, wallKind: 'earth' }, floor: { hex: 0xc8a578, texType: 'earth', roughness: 0.92 }, frame: 0x5b3b24,
      doors: [{ face: 'f', x: w * 0.2, w: 1.0, h: 2.2 }],
      windows: { f: [{ x: -w * 0.25, y: 1.7, w: 1.3, h: 1.2 }], b: [{ x: 0, y: 1.7, w: 1.4, h: 1.2 }] }
    });
    parts.push(box(wall, [0, H + 0.35, 0], [w + 0.4, 0.7, d + 0.4]));
    if (w >= 6 && d >= 6) {
      furnishAdobe(parts, solids, w, d, hash01(w * 2.3 + d * 0.9));
    } else {
      parts.push(box(0x5b3b24, [0, 0.48, 0], [2.0, 0.9, 0.8], { cast: true }));
      addDesk(parts, -w * 0.28, 0.04, -d * 0.20, 1.45, 0.72);
      addChair(parts, -w * 0.28, 0.04, -d * 0.20 + 0.88, 0x7c5a3a);
    }
    for (let i = 0; i < 4; i++) parts.push({ g: 'cyl', m: 0x5b3b24, p: [-w / 2 - 0.4, H - 0.4, (i - 1.5) * (d / 4)], s: [0.28, 0.9, 0.28], r: [0, 0, Math.PI / 2] });
    return { parts, solids, doors: parts.doors };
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
    return { parts, solids, doors: parts.doors };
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

const bld_stilt_hut = {
  kind: 'building', validate: false, params: ['at', 'w', 'd', 'ry', 'y', 'thatch'],
  footprint: (r) => [num(r.w, 6), num(r.d, 6)],
  build(ctx) {
    const w = num(ctx.w, 6), d = num(ctx.d, 6), lift = 1.8, H = 2.5;
    const parts = [], solids = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push({ g: 'cyl', m: 0x5b3b24, p: [sx * (w / 2 - 0.3), lift / 2, sz * (d / 2 - 0.3)], s: [0.38, lift, 0.38] });
    parts.push(box('deckWood', [0, lift + 0.08, 0], [w + 0.6, 0.16, d + 0.6], { recv: true }));
    addBuildingShell(parts, solids, {
      w, d, h: H, wall: { hex: 0xa07848, texType: 'wood', repeatX: 2, repeatY: 1 }, floor: 'oakFloor', frame: 0x5b3b24,
      doors: [{ face: 'f', x: 0, w: 1.0, h: 2.0 }],
      windows: { f: [{ x: -1.5, y: 1.55, w: 1.0, h: 1.0 }, { x: 1.5, y: 1.55, w: 1.0, h: 1.0 }], l: [{ x: 0, y: 1.55, w: 1.4, h: 1.0 }], r: [{ x: 0, y: 1.55, w: 1.4, h: 1.0 }] }
    });
    parts.push({ g: 'pyr', m: ctx.thatch ?? 0xb08d4f, p: [0, H + 1.2, 0], s: [w * 1.5, 2.4, d * 1.5], cast: true });
    parts.push(box('deckWood', [0, 0.9, d / 2 + 1.1], [1.2, 0.12, 2.2], { r: [-0.45, 0, 0], recv: true }));
    return { parts, solids, doors: parts.doors };
  }
};
// A single shared mesh per field, with tapered leaves in planted rows.
defineGeo('riceRows',()=>{
  const p=[],uv=[];
  for(let i=0;i<19;i++) for(let j=0;j<17;j++){
    const x=i-9, z=j-8, phase=hash01(i*17+j)*6.28;
    for(let k=0;k<6;k++){
      const a=phase+k*2.399, dx=Math.cos(a), dz=Math.sin(a);
      const h=.62+.45*hash01(i+37*j+91*k), reach=.15+.055*k;
      const x0=x+dx*.06, z0=z+dz*.06;
      p.push(x0-dz*.055,0,z0+dx*.055, x0+dz*.055,0,z0-dx*.055, x+dx*reach,h,z+dz*reach);
      uv.push(0,0,1,0,.5,1);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.computeVertexNormals();
  return g;
});

const prop_paddy = {
  kind: 'surface', validate: false, params: ['at', 'w', 'd', 'y', 'ry', 'crop'],
  footprint: (r) => [num(r.w, 20), num(r.d, 20)],
  build(ctx) {
    const w = num(ctx.w, 20), d = num(ctx.d, 20), parts = [];
    coverRect(ctx.xf.x,ctx.xf.z,w,d,ctx.xf.y+.33);
    parts.push(box(0x594533,[0,.04,0],[w,.08,d]));
    for(const side of [-1,1]){
      parts.push(box(0x857244,[0,.18,side*(d-.6)/2],[w,.36,.6]));
      parts.push(box(0x857244,[side*(w-.6)/2,.18,0],[.6,.36,d-1.2]));
    }
    parts.push({g:'riceRows',p:[0,.075,0],s:[(w-2)/19,1,(d-2)/17],
      m:{hex:ctx.crop,side:THREE.DoubleSide,roughness:.78},recv:true});
    return { parts, solids: [] };
  }
};

const bld_cardboard_home = {
  kind: 'building', validate: false, params: ['at', 'y'], footprint: () => [4.6, 3.6],
  build() {
    const parts = [], solids = [];
    const cardboard = { hex: 0xb58b55, roughness: 1 };
    const darker = { hex: 0x90673c, roughness: 1 };
    const tape = { hex: 0xc8a16b, roughness: 0.9 };
    function panel(x, y, z, w, h, d, material = cardboard, solid = true) {
      parts.push(box(material, [x, y, z], [w, h, d], { cast: true, recv: true }));
      if (solid) solids.push({ b: [x-w/2,x+w/2,y-h/2,y+h/2,z-d/2,z+d/2], tag: 'cardboard', climb: false });
    }
    panel(0, 0.04, 0, 4.6, 0.08, 3.6, darker);
    // Square cut-outs in the two long walls, with no glass or frames.
    for (const z of [-1.8, 1.8]) {
      panel(0, 0.42, z, 4.6, 0.84, 0.055);
      panel(0, 1.89, z, 4.6, 0.62, 0.055);
      for (const x of [-1.8, 0, 1.8]) panel(x, 1.21, z, x === 0 ? 1.1 : 1, 0.74, 0.055);
      panel(0, 0.8, z + Math.sign(z)*0.03, 4.55, 0.045, 0.008, tape, false);
    }
    panel(-2.3, 1.1, 0, 0.055, 2.2, 3.6);
    // Doorway at the east end of the shelter.
    for (const z of [-1.25, 1.25]) panel(2.3, 1.1, z, 0.055, 2.2, 1.1);
    panel(2.3, 2.08, 0, 0.055, 0.24, 1.4);
    panel(0, 2.23, 0, 4.7, 0.06, 3.7);
    panel(0, 2.27, 0, 0.12, 0.012, 3.7, tape, false);
    // Flattened shipping box mattress and folded cardboard pillow.
    panel(-1.15, 0.21, 0, 1.0, 0.26, 2.12, darker);
    panel(-1.15, 0.355, 0, 1.06, 0.035, 2.18, cardboard);
    panel(-1.15, 0.43, -0.79, 0.78, 0.12, 0.45, tape, false);
    const houseModel = propPart('cardboard_house');
    const bedModel = propPart('cardboard_bed');
    return { parts: houseModel && bedModel ? [houseModel, bedModel] : parts, solids };
  }
};

definePrefabs({
  bld_cardboard_home, bld_house, bld_block, bld_warehouse, bld_strip, lot, bld_adobe,
  prop_pumpjack, prop_solar_row, prop_water_tower, prop_wind_turbine, prop_silo,
  bld_stilt_hut, prop_paddy
});

