import { bathroomMirrorMaterial } from '../bathroomMirrors.js';
import { interiorPart, interiorParts } from '../interiorModels.js';
// =============================================================================
// worldObjects/interiors.js — furnished interiors for the data-driven city buildings.
//
// Everything is `parts` (batched, instanced boxes) + a few `solids` — same cost model as the
// rest of cityKit. Furniture is built through `furn(...)`, a tiny rotation-aware helper, so a
// sofa can face any wall. Room partitions get real doorways and openable interior doors
// (doors.js) — the leaf registers through `parts.doors` just like exterior doors.
//
// Layouts are deterministic (hash01 of the building size), never Math.random: the same
// prefab row must always compile to the same interior or collision/lights would differ
// between clients.
// =============================================================================

// tier 'detail' => batched into a per-chunk group that worldkit streams in/out by distance
// (flushWorld registers a 'lod' stream cell), so furnishings cost nothing far from the player.
// Interior pieces never cast shadows: they are enclosed by walls, so the shadow pass would only
// pay to draw them for nothing.
const box = (m, p, s, extra = {}) => ({ g: 'box', m, p, s, tier: 'detail', ...extra, cast: false });
export function hash01(n) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}
const pickH = (arr, n) => arr[Math.floor(hash01(n) * arr.length) % arr.length];

// ----------------------------------------------------------------------------- materials
const LIGHT = { hex: 0xfff3d1, emissive: 0xffe6a8, emissiveIntensity: 1.5, roughness: 0.4 };
const TV = { hex: 0x0b1220, emissive: 0x2d6cb5, emissiveIntensity: 0.9, roughness: 0.2 };
const LAMP_SHADE = { hex: 0xf6e7bf, emissive: 0xffd27a, emissiveIntensity: 0.9, roughness: 0.8 };
const COOLER_GLASS = { hex: 0x9fd8ff, emissive: 0x3f8fd0, emissiveIntensity: 0.7, roughness: 0.15, transparent: true, opacity: 0.55 };
const WOOD_FLOOR = { hex: 0xa9794a, texType: 'wood', repeatX: 3, repeatY: 3, roughness: 0.55 };
const TILE_FLOOR = { hex: 0xd6dde0, roughness: 0.35 };
const FABRICS = [0x4a6fa5, 0x9a4a4a, 0x5f8a6a, 0x8a7a5a, 0x6a5a8a, 0x3f4a56, 0xb07a4a];
const BLANKETS = [0x5a7bb0, 0xb05a5a, 0x6aa07a, 0xd4b86a, 0x8a6ab0];
const PLANT_GREEN = [0x2f7a3a, 0x3f8a46, 0x4a9a50];

// ----------------------------------------------------------------------------- helper
/**
 * furn(parts, solids, x, y, z, ry): returns a builder in a rotated local frame.
 * Local +z is the piece's FRONT. Rotation must be a multiple of PI/2 for exact colliders.
 */
export function furn(parts, solids, x, y, z, ry = 0) {
  const c = Math.cos(ry), s = Math.sin(ry);
  const api = {
    b(m, lx, ly, lz, sx, sy, sz, extra = {}) {
      parts.push(box(m, [x + lx * c + lz * s, y + ly, z - lx * s + lz * c], [sx, sy, sz], { r: [0, ry, 0], ...extra }));
      return api;
    },
    solid(lx0, lx1, ly0, ly1, lz0, lz1, tag = 'furniture', climb = true) {
      const cx = (lx0 + lx1) / 2, cz = (lz0 + lz1) / 2, hx = (lx1 - lx0) / 2, hz = (lz1 - lz0) / 2;
      const wx = x + cx * c + cz * s, wz = z - cx * s + cz * c;
      const ex = Math.abs(c) * hx + Math.abs(s) * hz, ez = Math.abs(s) * hx + Math.abs(c) * hz;
      solids.push({ b: [wx - ex, wx + ex, y + ly0, y + ly1, wz - ez, wz + ez], tag, climb });
      return api;
    }
  };
  return api;
}

// ----------------------------------------------------------------------------- furniture
export function bed(parts, solids, x, y, z, ry = 0, n = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  const blanket = pickH(BLANKETS, n + 1.3);
  if (!interiorPart(parts, "bed", [x,y,z], ry, [1,1,1], blanket)) {
    f.b(0x5a3d28, 0, 0.22, 0, 1.55, 0.3, 2.05, { cast: true });              // frame
    f.b(0xf1ece2, 0, 0.45, 0.04, 1.45, 0.2, 1.95);                           // mattress
    f.b(blanket, 0, 0.58, 0.32, 1.47, 0.08, 1.35);                           // blanket
    f.b(0xfaf7f0, -0.36, 0.6, -0.78, 0.55, 0.12, 0.34);                      // pillows
    f.b(0xfaf7f0, 0.36, 0.6, -0.78, 0.55, 0.12, 0.34);
    f.b(0x4a2f1e, 0, 0.72, -1.04, 1.62, 0.95, 0.08, { cast: true });         // headboard
  }
  f.solid(-0.8, 0.8, 0, 0.7, -1.05, 1.05, 'bed');
}
export function nightstand(parts, solids, x, y, z, ry = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!(interiorParts("table_lamp") && interiorPart(parts, "nightstand", [x,y,z], ry) && interiorPart(parts, "table_lamp", [x,y+.54,z], ry))) {
    f.b(0x6b4a2f, 0, 0.27, 0, 0.45, 0.54, 0.4, { cast: true });
    f.b(0x4a2f1e, 0, 0.3, 0.205, 0.38, 0.14, 0.01);
    f.b(0x222222, 0, 0.56, 0, 0.1, 0.04, 0.1);                                // lamp base
    f.b(LAMP_SHADE, 0, 0.7, 0, 0.26, 0.22, 0.26);
  }
  f.solid(-0.23, 0.23, 0, 0.56, -0.21, 0.21, 'furniture');
}
export function wardrobe(parts, solids, x, y, z, ry = 0, color = 0x7a5a3a) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "wardrobe", [x,y,z], ry, [1,1,1], color)) {
    f.b(color, 0, 1.05, 0, 1.3, 2.1, 0.55, { cast: true });
    f.b(0x5a4026, -0.32, 1.05, 0.285, 0.6, 1.95, 0.02);
    f.b(0x5a4026, 0.32, 1.05, 0.285, 0.6, 1.95, 0.02);
    f.b(0xcaa24a, -0.05, 1.05, 0.3, 0.03, 0.2, 0.03);
    f.b(0xcaa24a, 0.05, 1.05, 0.3, 0.03, 0.2, 0.03);
  }
  f.solid(-0.65, 0.65, 0, 2.1, -0.28, 0.28, 'furniture', false);
}
export function sofa(parts, solids, x, y, z, ry = 0, n = 0, len = 2.1) {
  const f = furn(parts, solids, x, y, z, ry);
  const col = pickH(FABRICS, n + 2.1), dark = 0x2a2a2e;
  if (!interiorPart(parts, len <= 1.1 ? "armchair" : "sofa", [x,y,z], ry, [len/(len <= 1.1 ? 1 : 2.1),1,1], col)) {
    f.b(dark, 0, 0.12, 0, len, 0.12, 0.92);
    f.b(col, 0, 0.32, 0.06, len - 0.2, 0.28, 0.78, { cast: true });          // seat
    f.b(col, 0, 0.66, -0.34, len, 0.62, 0.24, { cast: true });               // back
    for (const sx of [-1, 1]) f.b(col, sx * (len / 2 - 0.1), 0.46, 0.02, 0.2, 0.52, 0.9, { cast: true });
    const cushions = Math.max(2, Math.round(len / 0.75));
    for (let i = 0; i < cushions; i++) f.b(0x000000 + shadeHex(col, 1.12), -((cushions - 1) / 2) * 0.72 + i * 0.72, 0.5, 0.12, 0.68, 0.14, 0.6);
  }
  f.solid(-len / 2, len / 2, 0, 0.9, -0.46, 0.46, 'furniture');
}
function shadeHex(hex, k) {
  const r = Math.min(255, ((hex >> 16) & 255) * k), g = Math.min(255, ((hex >> 8) & 255) * k), b = Math.min(255, (hex & 255) * k);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}
export function armchair(parts, solids, x, y, z, ry = 0, n = 0) { sofa(parts, solids, x, y, z, ry, n, 1.0); }
export function tvUnit(parts, solids, x, y, z, ry = 0, wide = 1.7, removable = false) {
  const f = furn(parts, solids, x, y, z, ry);
  if (removable) {
    if (!interiorPart(parts, 'tv_stand', [x,y,z], ry, [wide/1.7,1,1])) f.b(0x3a2a20, 0,.26,0,wide,.52,.45);
  } else if (!(interiorParts("television") && interiorPart(parts, "tv_stand", [x,y,z], ry, [wide/1.7,1,1]) && interiorPart(parts, "television", [x,y+.56,z], ry, [wide/1.7,1,1]))) {
    f.b(0x3a2a20, 0, 0.26, 0, wide, 0.52, 0.45, { cast: true });
    f.b(0x15171c, 0, 0.98, -0.02, wide * 0.72, 0.84, 0.06, { cast: true });  // TV frame
    f.b(TV, 0, 0.98, 0.015, wide * 0.68, 0.78, 0.02);                          // screen
    f.b(0x15171c, 0, 0.58, -0.02, 0.4, 0.06, 0.22);                            // stand
  }
  f.solid(-wide / 2, wide / 2, 0, 0.55, -0.23, 0.23, 'furniture');
}
export function coffeeTable(parts, solids, x, y, z, ry = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "coffee_table", [x,y,z], ry)) {
    f.b(0x5b3a26, 0, 0.4, 0, 1.0, 0.05, 0.55, { cast: true });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) f.b(0x2f2118, sx * 0.44, 0.19, sz * 0.22, 0.05, 0.38, 0.05);
    f.b(0xd8d2c4, 0.1, 0.45, 0.02, 0.3, 0.04, 0.22);                           // magazines
  }
  f.solid(-0.5, 0.5, 0, 0.42, -0.28, 0.28, 'furniture');
}
export function rug(parts, x, y, z, w, d, color, trim = 0xe8dcc0, ry = 0) {
  if (!interiorPart(parts, "rug", [x,y,z], ry, [w,1,d], color)) {
    parts.push(box(trim, [x, y + 0.012, z], [w + 0.12, 0.012, d + 0.12], { r: [0, ry, 0], recv: true }));
    parts.push(box(color, [x, y + 0.019, z], [w, 0.012, d], { r: [0, ry, 0], recv: true }));
  }
}
export function diningTable(parts, solids, x, y, z, ry = 0, seats = 4) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "dining_table", [x,y,z], ry)) {
    f.b(0x7b5230, 0, 0.74, 0, 1.3, 0.07, 0.85, { cast: true });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) f.b(0x4a2f1e, sx * 0.58, 0.36, sz * 0.36, 0.07, 0.72, 0.07);
    f.b(0xe9e4d6, 0, 0.785, 0, 0.5, 0.012, 0.5);                               // runner
    f.b(0xcc4a3a, 0.1, 0.84, 0.05, 0.16, 0.1, 0.16);                           // bowl
  }
  f.solid(-0.65, 0.65, 0, 0.78, -0.43, 0.43, 'furniture');
  const spots = [[-0.4, 0.66, Math.PI], [0.4, 0.66, Math.PI], [-0.4, -0.66, 0], [0.4, -0.66, 0]].slice(0, seats);
  for (const [lx, lz, r] of spots) {
    const c = Math.cos(ry), s = Math.sin(ry);
    diningChair(parts, x + lx * c + lz * s, y, z - lx * s + lz * c, ry + r);
  }
}
export function diningChair(parts, x, y, z, ry = 0) {
  const f = furn(parts, [], x, y, z, ry);
  if (!interiorPart(parts, "chair", [x,y,z], ry)) {
    f.b(0x8a5a37, 0, 0.45, 0, 0.42, 0.05, 0.42);
    f.b(0x8a5a37, 0, 0.75, -0.2, 0.42, 0.55, 0.04);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) f.b(0x4a2f1e, sx * 0.18, 0.22, sz * 0.18, 0.04, 0.44, 0.04);
  }
}
export function counterRun(parts, solids, x, y, z, ry, len, opts = {}) {
  // base cabinets + worktop (+ optional upper cabinets). Local +z faces the room.
  const f = furn(parts, solids, x, y, z, ry);
  const loaded = interiorParts("counter") && (!opts.upper || interiorParts("upper_cabinet")) &&
    (opts.sinkOffset === undefined || interiorParts("sink_counter"));
  if (loaded) {
    const c = Math.cos(ry), sn = Math.sin(ry);
    const runs = opts.sinkOffset === undefined
      ? [[-len/2,len/2,"counter"]]
      : [[-len/2,opts.sinkOffset-.3,"counter"],
         [opts.sinkOffset-.3,opts.sinkOffset+.3,"sink_counter"],
         [opts.sinkOffset+.3,len/2,"counter"]];
    for (const [start,end,name] of runs) {
      if (end <= start) continue;
      const modules = Math.max(1, Math.round((end-start)/.6));
      const width = (end-start)/modules;
      for (let i=0; i<modules; i++) {
        const offset = start + width*(i+.5);
        interiorPart(parts, name, [x+offset*c,y,z-offset*sn], ry, [width/.6,1,1], opts.cab);
        if (opts.upper) interiorPart(parts, "upper_cabinet", [x+offset*c-.12*sn,y+1.5,z-offset*sn-.12*c], ry, [width/.6,1,1], opts.cab);
      }
    }
  }
  if (!loaded) {
    f.b(opts.cab ?? 0xe8e2d4, 0, 0.45, 0, len, 0.9, 0.62, { cast: true });
    f.b(opts.top ?? 0x3b3f46, 0, 0.92, 0.02, len + 0.04, 0.05, 0.68);
    for (let i = 0; i < Math.max(1, Math.floor(len / 0.6)); i++) {
      const cx = -len / 2 + 0.3 + i * 0.6;
      if (cx > len / 2) break;
      f.b(0xc9c1ae, cx, 0.46, 0.315, 0.54, 0.78, 0.015);
      f.b(0x777777, cx + 0.2, 0.7, 0.33, 0.05, 0.02, 0.02);
    }
    if (opts.upper) {
      f.b(opts.cab ?? 0xe8e2d4, 0, 1.85, -0.12, len, 0.7, 0.34, { cast: true });
      for (let i = 0; i < Math.max(1, Math.floor(len / 0.6)); i++) {
        const cx = -len / 2 + 0.3 + i * 0.6;
        if (cx > len / 2) break;
        f.b(0xc9c1ae, cx, 1.85, 0.055, 0.54, 0.62, 0.015);
      }
    }
  }
  f.solid(-len / 2, len / 2, 0, 0.95, -0.31, 0.31, 'kitchen_counter');
}
export function fridge(parts, solids, x, y, z, ry = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "fridge", [x,y,z], ry, [1,1,1])) {
    f.b(0xdadde0, 0, 0.92, 0, 0.78, 1.84, 0.72, { cast: true });
    f.b(0xb7bcc2, 0, 1.25, 0.365, 0.76, 0.015, 0.01);
    f.b(0x8a8f96, -0.3, 1.4, 0.38, 0.03, 0.4, 0.03);
    f.b(0x8a8f96, -0.3, 0.8, 0.38, 0.03, 0.55, 0.03);
  }
  f.solid(-0.39, 0.39, 0, 1.85, -0.36, 0.36, 'furniture', false);
}
export function stove(parts, solids, x, y, z, ry = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "stove", [x,y,z], ry, [1,1,1])) {
    f.b(0xc8ccd2, 0, 0.45, 0, 0.62, 0.9, 0.62, { cast: true });
    f.b(0x15171c, 0, 0.925, 0, 0.6, 0.02, 0.6);
    for (const [bx_, bz_] of [[-0.15, -0.15], [0.15, -0.15], [-0.15, 0.15], [0.15, 0.15]]) f.b(0x333333, bx_, 0.94, bz_, 0.18, 0.012, 0.18);
    f.b(0x15171c, 0, 0.5, 0.315, 0.5, 0.35, 0.012);                            // oven window
  }
  f.solid(-0.31, 0.31, 0, 0.95, -0.31, 0.31, 'kitchen_counter');
}
export function sinkBasin(parts, x, y, z, ry = 0) {
  const f = furn(parts, [], x, y, z, ry);
  if (!interiorPart(parts, "kitchen_sink", [x,y,z], ry)) {
    f.b(0x9aa3ab, 0, 0.935, 0.02, 0.5, 0.02, 0.38);
    f.b(0xc0c7cd, 0, 1.08, -0.2, 0.05, 0.28, 0.05);                            // tap
    f.b(0xc0c7cd, 0, 1.22, -0.12, 0.05, 0.04, 0.2);
  }
}
export function toilet(parts, solids, x, y, z, ry = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "toilet", [x,y,z], ry, [1,1,1])) {
    f.b(0xf4f4f2, 0, 0.2, 0.08, 0.38, 0.4, 0.5, { cast: true });
    f.b(0xfbfbfa, 0, 0.42, 0.1, 0.4, 0.05, 0.46);
    f.b(0xf4f4f2, 0, 0.65, -0.2, 0.4, 0.4, 0.18);
  }
  f.solid(-0.2, 0.2, 0, 0.7, -0.3, 0.33, 'furniture');
}
export function bathSink(parts, solids, x, y, z, ry = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "bath_sink", [x,y,z], ry)) {
    f.b(0xf0f0ee, 0, 0.8, 0, 0.55, 0.12, 0.42, { cast: true });
    f.b(0xdcdcd8, 0, 0.4, -0.08, 0.14, 0.78, 0.14);
    f.b(0xc0c7cd, 0, 0.94, -0.14, 0.04, 0.12, 0.04);
  }
  if (!interiorPart(parts, "mirror", [x-.19*Math.sin(ry),y+1.45,z-.19*Math.cos(ry)], ry)) f.b(bathroomMirrorMaterial(), 0, 1.45, -0.19, 0.5, 0.7, 0.02, { cast: false });           // mirror
  f.solid(-0.28, 0.28, 0, 0.9, -0.22, 0.22, 'furniture');
}
export function bathtub(parts, solids, x, y, z, ry = 0, len = 1.6) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "bathtub", [x,y,z], ry, [len/1.6,1,1])) {
    f.b(0xf2f2f0, 0, 0.3, 0, len, 0.6, 0.78, { cast: true });
    f.b(0xcfe6f2, 0, 0.58, 0, len - 0.14, 0.02, 0.64);
    f.b(0xc0c7cd, -len / 2 + 0.1, 0.8, -0.3, 0.04, 0.22, 0.04);
  }
  f.solid(-len / 2, len / 2, 0, 0.62, -0.39, 0.39, 'furniture');
}
export function bookshelf(parts, solids, x, y, z, ry = 0, w = 1.2, h = 2.0, n = 0) {
  const f = furn(parts, solids, x, y, z, ry);
  if (!interiorPart(parts, "bookshelf", [x,y,z], ry, [w/1.2,h/2,1])) {
    f.b(0x5b3a26, 0, h / 2, 0, w, h, 0.32, { cast: true });
    const shelves = Math.floor(h / 0.38);
    for (let i = 0; i < shelves; i++) {
      const sy = 0.2 + i * 0.37;
      f.b(0x3a2418, 0, sy - 0.02, 0.01, w - 0.06, 0.03, 0.3);
      for (let k = 0; k < 5; k++) {
        const hh = 0.16 + hash01(n + i * 7 + k) * 0.12;
        f.b(pickH(FABRICS, n + i * 3 + k), -w / 2 + 0.14 + k * (w - 0.28) / 5, sy + hh / 2, 0.05, (w - 0.3) / 6, hh, 0.2);
      }
    }
  }
  f.solid(-w / 2, w / 2, 0, h, -0.16, 0.16, 'furniture', false);
}
import { plantSpray } from './foliage.js';
export function plant(parts, solids, x, y, z, n = 0, tall = 1.0) {
  if (!interiorPart(parts, "plant", [x,y,z], 0, [1,tall,1])) {
    parts.push(box(0x8a5a3a, [x, y + 0.2, z], [0.4, 0.4, 0.4], { cast: true }));
    parts.push(box(0x3a2a1c, [x, y + 0.41, z], [0.34, 0.03, 0.34]));
    plantSpray(parts,x,y+.42,z,tall,n);
  }
  if (solids) solids.push({ b: [x - 0.22, x + 0.22, y, y + 0.45, z - 0.22, z + 0.22], tag: 'furniture', climb: true });
}
export function floorLamp(parts, x, y, z) {
  if (!interiorPart(parts, "floor_lamp", [x,y,z])) {
    parts.push(box(0x222222, [x, y + 0.02, z], [0.28, 0.04, 0.28]));
    parts.push(box(0x333333, [x, y + 0.8, z], [0.04, 1.56, 0.04]));
    parts.push(box(LAMP_SHADE, [x, y + 1.62, z], [0.36, 0.3, 0.36]));
  }
}
export function wallArt(parts, x, y, z, ry, w = 0.8, h = 0.6, n = 0) {
  const f = furn(parts, [], x, y, z, ry);
  if (!interiorPart(parts, "wall_art", [x,y,z], ry, [w,h,1], pickH(FABRICS,n))) {
    f.b(0x2a1f18, 0, 0, 0, w + 0.08, h + 0.08, 0.04);
    f.b(pickH([0x6a8fb0, 0xb08a6a, 0x7aa07a, 0xc9b27a, 0x9a7ab0], n), 0, 0, 0.02, w, h, 0.012);
    f.b(pickH([0xe8d8b0, 0x3a4a5a, 0xd06a4a], n + 3), 0.1, -0.05, 0.028, w * 0.5, h * 0.4, 0.006);
  }
}
export function ceilingLights(parts, y, w, d, nx, nz, size = 0.8, inset = 0.9, ox = 0) {
  // flush emissive panels: the rooms read as lit without spending real lights
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const x = ox + (nx === 1 ? 0 : -((w - inset * 2) / 2) + (i * (w - inset * 2)) / (nx - 1));
    const z = nz === 1 ? 0 : -((d - inset * 2) / 2) + (k * (d - inset * 2)) / (nz - 1);
    if (!interiorPart(parts, "ceiling_light", [x,y-.045,z], 0, [size,1,size])) parts.push(box(LIGHT, [x, y - 0.045, z], [size, 0.04, size * 0.7]));
  }
}
export function ceilingSlab(parts, y, w, d, color = 0xeeeae0) {
  parts.push(box(color, [0, y, 0], [w - 0.26, 0.08, d - 0.26], { recv: true }));
}

// ----------------------------------------------------------------------------- partitions
/** Thin interior wall box with collider. Axis-aligned, no windows. */
export function partition(parts, solids, x0, x1, z0, z1, h = 2.75, color = 0xe9e4d8, y = 0.07) {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, sx = Math.abs(x1 - x0), sz = Math.abs(z1 - z0);
  parts.push(box(color, [cx, y + h / 2, cz], [sx, h, sz], { cast: true, recv: true }));
  parts.push(box(0xcfc7b4, [cx, y + 0.06, cz], [sx + (sx > sz ? 0 : 0.03), 0.12, sz + (sz > sx ? 0 : 0.03)]));   // skirting
  solids.push({ b: [Math.min(x0, x1), Math.max(x0, x1), y, y + h, Math.min(z0, z1), Math.max(z0, z1)], tag: 'building_wall', climb: false });
}
/**
 * Wall along X (at z) from xa to xb with doorways [{x, w}] left open; header above each gap.
 * Optionally registers an interior door leaf in each gap (`doorKind` = 'single').
 */
export function wallAlongX(parts, solids, z, xa, xb, gaps = [], opts = {}) {
  const h = opts.h ?? 2.75, th = opts.th ?? 0.12, dh = opts.doorH ?? 2.1;
  const cuts = [...gaps].sort((a, b) => a.x - b.x);
  let cur = xa;
  for (const g of cuts) {
    if (g.x - g.w / 2 > cur + 0.02) partition(parts, solids, cur, g.x - g.w / 2, z - th / 2, z + th / 2, h, opts.color);
    parts.push(box(opts.color ?? 0xe9e4d8, [g.x, 0.07 + dh + (h - dh) / 2, z], [g.w, h - dh, th]));
    parts.push(box(0x7d6a52, [g.x - g.w / 2 - 0.03, 0.07 + dh / 2, z], [0.06, dh, th + 0.04]));
    parts.push(box(0x7d6a52, [g.x + g.w / 2 + 0.03, 0.07 + dh / 2, z], [0.06, dh, th + 0.04]));
    parts.push(box(0x7d6a52, [g.x, 0.07 + dh + 0.03, z], [g.w + 0.12, 0.06, th + 0.04]));
    if (g.door !== false && parts.doors) {
      parts.doors.push({ p: [g.x, 0.07, z], ry: g.ry ?? 0, w: g.w, h: dh, kind: 'single', style: 'wood', color: g.color ?? 0xe6dfd0, hinge: g.hinge ?? 1 });
    }
    cur = g.x + g.w / 2;
  }
  if (xb > cur + 0.02) partition(parts, solids, cur, xb, z - th / 2, z + th / 2, h, opts.color);
}
export function wallAlongZ(parts, solids, x, za, zb, gaps = [], opts = {}) {
  const h = opts.h ?? 2.75, th = opts.th ?? 0.12, dh = opts.doorH ?? 2.1;
  const cuts = [...gaps].sort((a, b) => a.z - b.z);
  let cur = za;
  for (const g of cuts) {
    if (g.z - g.w / 2 > cur + 0.02) partition(parts, solids, x - th / 2, x + th / 2, cur, g.z - g.w / 2, h, opts.color);
    parts.push(box(opts.color ?? 0xe9e4d8, [x, 0.07 + dh + (h - dh) / 2, g.z], [th, h - dh, g.w]));
    parts.push(box(0x7d6a52, [x, 0.07 + dh / 2, g.z - g.w / 2 - 0.03], [th + 0.04, dh, 0.06]));
    parts.push(box(0x7d6a52, [x, 0.07 + dh / 2, g.z + g.w / 2 + 0.03], [th + 0.04, dh, 0.06]));
    parts.push(box(0x7d6a52, [x, 0.07 + dh + 0.03, g.z], [th + 0.04, 0.06, g.w + 0.12]));
    if (g.door !== false && parts.doors) {
      parts.doors.push({ p: [x, 0.07, g.z], ry: g.ry ?? Math.PI / 2, w: g.w, h: dh, kind: 'single', style: 'wood', color: g.color ?? 0xe6dfd0, hinge: g.hinge ?? 1 });
    }
    cur = g.z + g.w / 2;
  }
  if (zb > cur + 0.02) partition(parts, solids, x - th / 2, x + th / 2, cur, zb, h, opts.color);
}

// ============================================================================= HOUSE
/**
 * Three rooms along the back (bedroom | bathroom | kitchen), open living/dining room in front.
 * (w*0.28, d*0.28) — where the resident NPC stands — is deliberately left clear.
 */
export function furnishHouse(parts, solids, w, d, seed = 0, removableTV = false) {
  const hw = w / 2 - 0.13, hd = d / 2 - 0.13;
  const pz = -d * 0.08;                         // wall between back rooms and the living room
  const xv1 = -w * 0.10, xv2 = w * 0.20;        // bedroom | bath | kitchen
  const n = Math.floor(seed * 100);

  // floors
  parts.push(box(WOOD_FLOOR, [(-hw + xv1) / 2, 0.078, (-hd + pz) / 2], [xv1 + hw, 0.012, pz + hd], { recv: true }));
  parts.push(box(WOOD_FLOOR, [0, 0.078, (pz + hd) / 2], [hw * 2, 0.012, hd - pz], { recv: true }));
  parts.push(box(TILE_FLOOR, [(xv1 + xv2) / 2, 0.078, (-hd + pz) / 2], [xv2 - xv1, 0.012, pz + hd], { recv: true }));
  parts.push(box({ hex: 0xcdbf9f, roughness: 0.4 }, [(xv2 + hw) / 2, 0.078, (-hd + pz) / 2], [hw - xv2, 0.012, pz + hd], { recv: true }));

  // partitions — bedroom + bathroom doorways carry real openable doors
  wallAlongX(parts, solids, pz, -hw, xv2, [
    { x: xv1 - 0.75, w: 0.9, hinge: 1 },
    { x: (xv1 + xv2) / 2, w: 0.85, hinge: -1 }
  ]);
  wallAlongZ(parts, solids, xv1, -hd, pz);
  wallAlongZ(parts, solids, xv2, -hd, pz);

  // ceiling + light panels
  ceilingSlab(parts, 2.88, w, d);
  ceilingLights(parts, 2.88, w, d, 2, 2, 0.7, w * 0.25);

  // bedroom
  const bx = (-hw + xv1) / 2;
  bed(parts, solids, bx + 0.15, 0.07, -hd + 1.1, 0, n);
  nightstand(parts, solids, bx + 1.2, 0.07, -hd + 0.28, 0);
  nightstand(parts, solids, bx - 0.95, 0.07, -hd + 0.28, 0);
  wardrobe(parts, solids, -hw + 0.3, 0.07, pz - 1.25, Math.PI / 2, pickH([0x7a5a3a, 0x9a8a72, 0x4a4038], n));
  rug(parts, bx + 0.1, 0.07, pz - 1.2, 1.5, 1.0, pickH(FABRICS, n + 5));
  wallArt(parts, bx + 0.1, 1.75, -hd + 0.03, 0, 0.9, 0.55, n);

  // bathroom
  const mx = (xv1 + xv2) / 2;
  bathtub(parts, solids, mx, 0.07, -hd + 0.43, 0, Math.min(1.6, xv2 - xv1 - 0.2));
  toilet(parts, solids, xv1 + 0.32, 0.07, -hd + 1.15, Math.PI / 2);
  bathSink(parts, solids, xv2 - 0.32, 0.07, -hd + 1.25, -Math.PI / 2);

  // kitchen
  const kx = (xv2 + hw) / 2;
  counterRun(parts, solids, kx, 0.07, -hd + 0.34, 0, hw - xv2 - 0.85, { upper: true, sinkOffset: -.2 });
  sinkBasin(parts, kx - 0.2, 0.07, -hd + 0.34, 0);
  stove(parts, solids, hw - 0.35, 0.07, -hd + 0.34, 0);
  fridge(parts, solids, xv2 + 0.5, 0.07, -hd + 0.45, 0);
  // peninsula with two stools separates kitchen from living room
  counterRun(parts, solids, kx + 0.1, 0.07, pz + 0.42, Math.PI, hw - xv2 - 0.9, { cab: 0xcfc6b2, top: 0x6b4a2f });
  for (const sx of [-0.55, 0.55]) {
    if (interiorPart(parts, "stool", [kx+sx,.07,pz+.95])) continue;
    parts.push(box(0x2f343b, [kx + sx, 0.07 + 0.34, pz + 0.95], [0.34, 0.06, 0.34]));
    parts.push(box(0x444a52, [kx + sx, 0.07 + 0.17, pz + 0.95], [0.06, 0.34, 0.06]));
  }

  // living room
  const lz = (pz + hd) / 2 + 0.35;
  tvUnit(parts, solids, -hw + 0.32, 0.07, lz, Math.PI / 2, 1.5, removableTV);
  sofa(parts, solids, -w * 0.06, 0.07, lz, -Math.PI / 2, n, Math.min(2.2, d * 0.28));
  coffeeTable(parts, solids, -w * 0.22, 0.07, lz, Math.PI / 2);
  rug(parts, -w * 0.2, 0.07, lz, 2.0, Math.min(2.6, d * 0.34), pickH(FABRICS, n + 11), 0xe0d3b4, Math.PI / 2);
  armchair(parts, solids, -w * 0.2, 0.07, pz + 1.1, Math.PI, n + 4);
  floorLamp(parts, -w * 0.06, 0.07, lz + Math.min(1.5, d * 0.17));
  wallArt(parts, -hw + 0.03, 1.8, lz, Math.PI / 2, 1.1, 0.7, n + 2);
  diningTable(parts, solids, w * 0.33, 0.07, d * 0.02 + 0.2, 0, 4);
  plant(parts, solids, hw - 0.4, 0.07, hd - 0.45, n, 1.1);
  plant(parts, solids, -hw + 0.4, 0.07, hd - 0.45, n + 2, 0.8);
  bookshelf(parts, solids, -hw + 0.2, 0.07, hd - 1.5, Math.PI / 2, 1.2, 1.9, n);
}

// ============================================================================= BLOCK / RETAIL / LOBBY
export function furnishBlockGround(parts, solids, w, d, gH, lobby, seed = 0) {
  const hw = w / 2 - 0.13, hd = d / 2 - 0.13;
  const n = Math.floor(seed * 100);
  ceilingSlab(parts, gH - 0.2, w, d, 0xdedbd2);
  const nx = Math.max(2, Math.floor(w / 5)), nz = Math.max(2, Math.floor(d / 5));
  ceilingLights(parts, gH - 0.2, w, d, nx, nz, 1.2, 1.6);
  // structural columns
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cx = sx * (w / 2 - 2.0), cz = sz * (d / 2 - 2.2);
    parts.push(box(0xcfcac0, [cx, gH / 2, cz], [0.5, gH - 0.2, 0.5], { cast: true }));
    solids.push({ b: [cx - 0.25, cx + 0.25, 0, gH, cz - 0.25, cz + 0.25], tag: 'building_wall', climb: false });
  }
  if (lobby) {
    parts.push(box({ hex: 0xb9b4a6, roughness: 0.25 }, [0, 0.078, 0], [w - 0.4, 0.012, d - 0.4], { recv: true }));
    rug(parts, 0, 0.07, d * 0.12, w * 0.45, d * 0.22, 0x8a3a3a, 0xd6c8a0);
    // elevator bank on the back wall
    for (const ex of [-1.2, 1.2]) {
      parts.push(box(0x9aa3ad, [ex, 1.35, -hd + 0.06], [1.8, 2.7, 0.06], { cast: false }));
      parts.push(box(0x6f7882, [ex, 1.35, -hd + 0.1], [0.04, 2.7, 0.02]));
    }
    parts.push(box(0x20262d, [0, 2.9, -hd + 0.06], [5.2, 0.3, 0.08]));
    parts.push(box({ hex: 0xfdba74, emissive: 0xfb923c, emissiveIntensity: 1.2 }, [0, 2.9, -hd + 0.11], [3.6, 0.1, 0.02]));
    for (const sx of [-1, 1]) {
      sofa(parts, solids, sx * w * 0.3, 0.07, d * 0.18, sx > 0 ? -Math.PI / 2 : Math.PI / 2, n + sx, 2.2);
      coffeeTable(parts, solids, sx * w * 0.2, 0.07, d * 0.18, Math.PI / 2);
      plant(parts, solids, sx * (w / 2 - 0.7), 0.07, hd - 0.7, n + sx, 1.4);
      plant(parts, solids, sx * (w / 2 - 0.7), 0.07, -hd + 0.9, n + sx + 3, 1.2);
    }
    // reception desk dressing (the desk itself exists in the prefab)
    wallArt(parts, -w * 0.3, 2.2, -hd + 0.03, 0, 1.6, 0.9, n);
    wallArt(parts, w * 0.3, 2.2, -hd + 0.03, 0, 1.6, 0.9, n + 4);
  } else {
    parts.push(box({ hex: 0xd9d4c6, roughness: 0.35 }, [0, 0.078, 0], [w - 0.4, 0.012, d - 0.4], { recv: true }));
    // drink coolers down the left wall
    const cn = Math.max(2, Math.floor((d - 5) / 1.5));
    for (let i = 0; i < cn; i++) {
      const cz = -d / 2 + 2.4 + i * 1.45;
      const f = furn(parts, solids, -hw + 0.4, 0.07, cz, Math.PI / 2);
      f.b(0xe5e7eb, 0, 1.05, 0, 1.3, 2.1, 0.75, { cast: true });
      f.b(COOLER_GLASS, 0, 1.0, 0.39, 1.15, 1.7, 0.02);
      for (let sh = 0; sh < 4; sh++) f.b(pickH([0xdc2626, 0x2563eb, 0x16a34a, 0xf59e0b], n + i + sh), 0, 0.35 + sh * 0.42, 0.34, 1.0, 0.2, 0.04);
      f.solid(-0.65, 0.65, 0, 2.1, -0.38, 0.38, 'retail_shelf', false);
    }
    // back-wall shelving
    for (let i = -2; i <= 2; i++) {
      const sx = i * 2.2;
      if (Math.abs(sx) > w / 2 - 2) continue;
      bookshelfRetail(parts, solids, sx, 0.07, -hd + 0.25, 0, 2.0, 2.2, n + i);
    }
    // checkout: counter + belt next to the till
    const f2 = furn(parts, solids, w * 0.28, 0.07, d * 0.1, 0);
    f2.b(0x3f4a57, 0, 0.5, 0, 2.6, 1.0, 0.7, { cast: true });
    f2.b(0x15171c, -0.3, 1.02, 0, 1.4, 0.04, 0.5);
    f2.b(0xf5f5f4, 0.8, 1.04, 0, 0.5, 0.06, 0.5);
    f2.solid(-1.3, 1.3, 0, 1.05, -0.35, 0.35, 'shop_counter');
    // produce / display tables
    for (const sx of [-1, 1]) {
      const f3 = furn(parts, solids, sx * w * 0.22, 0.07, d * 0.3, 0);
      f3.b(0x8a5a37, 0, 0.4, 0, 2.0, 0.8, 1.1, { cast: true });
      for (let k = 0; k < 5; k++) f3.b(pickH([0xdc2626, 0xf59e0b, 0x65a30d, 0xea580c, 0x84cc16], n + sx * 5 + k), -0.75 + k * 0.38, 0.85, 0, 0.28, 0.14, 0.9);
      f3.solid(-1, 1, 0, 0.82, -0.55, 0.55, 'retail_shelf');
    }
    // hanging sale banner
    parts.push(box(0xdc2626, [0, gH - 0.7, d * 0.06], [4.0, 0.5, 0.04]));
    parts.push(box(0xfef3c7, [0, gH - 0.7, d * 0.06 + 0.03], [3.6, 0.2, 0.01]));
    // basket stack by the door
    for (let k = 0; k < 4; k++) parts.push(box(0xdc2626, [w * 0.18, 0.07 + 0.12 + k * 0.1, hd - 0.5], [0.45, 0.18, 0.32]));
  }
}
function bookshelfRetail(parts, solids, x, y, z, ry, w, h, n) {
  const f = furn(parts, solids, x, y, z, ry);
  f.b(0x6b7280, 0, h / 2, 0, w, h, 0.4, { cast: true });
  const levels = Math.floor(h / 0.45);
  for (let i = 0; i < levels; i++) {
    const sy = 0.25 + i * 0.44;
    f.b(0x9ca3af, 0, sy, 0.1, w - 0.06, 0.03, 0.3);
    for (let k = 0; k < 6; k++) f.b(pickH([0xdc2626, 0x2563eb, 0x16a34a, 0xf59e0b, 0xa855f7, 0xf8fafc], n + i * 5 + k), -w / 2 + 0.2 + k * (w - 0.4) / 5, sy + 0.14, 0.1, 0.22, 0.25, 0.22);
  }
  f.solid(-w / 2, w / 2, 0, h, -0.2, 0.2, 'retail_shelf', false);
}

// ============================================================================= STRIP SHOPS
/** Dividing walls between the shops + a different fit-out per unit. */
export function furnishStrip(parts, solids, w, d, n, h, seed = 0) {
  const hd = d / 2 - 0.13;
  const unit = w / n;
  ceilingSlab(parts, h - 0.15, w, d, 0xe2dfd6);
  for (let i = 0; i < n; i++) {
    const cx = (i - (n - 1) / 2) * unit;
    const kind = stripShopKinds(w, d, n)[i];                          // 0 cafe, 1 clothing, 2 general
    // floor tint per unit
    parts.push(box(kind === 0 ? { hex: 0xb89a74, texType: 'wood', repeatX: 3, repeatY: 3, roughness: 0.6 } : { hex: kind === 1 ? 0xcfc9bb : 0xbfc4c8, roughness: 0.4 },
      [cx, 0.078, 0], [unit - 0.4, 0.012, d - 0.4], { recv: true }));
    ceilingLights(parts, h - 0.15, unit, d, 1, 2, 1.0, 1.6, cx);
    if (i < n - 1) {
      const wx = cx + unit / 2;
      parts.push(box(0xe0dccf, [wx, h / 2, 0], [0.16, h, d - 0.26], { cast: true, recv: true }));
      solids.push({ b: [wx - 0.08, wx + 0.08, 0, h, -d / 2 + 0.13, d / 2 - 0.13], tag: 'building_wall', climb: false });
    }
    if (kind === 0) {                       // cafe
      for (let t = 0; t < 2; t++) {
        const tx = cx - unit * 0.2 + t * unit * 0.34, tz = d * 0.22;
        const f = furn(parts, solids, tx, 0.07, tz, 0);
        f.b(0x2f2a26, 0, 0.72, 0, 0.8, 0.05, 0.8, { cast: true });
        f.b(0x444444, 0, 0.36, 0, 0.08, 0.72, 0.08);
        f.b(0x444444, 0, 0.02, 0, 0.5, 0.04, 0.5);
        f.solid(-0.4, 0.4, 0, 0.75, -0.4, 0.4, 'furniture');
        for (const sx of [-1, 1]) diningChair(parts, tx + sx * 0.62, 0.07, tz, sx > 0 ? -Math.PI / 2 : Math.PI / 2);
      }
      parts.push(box(0x1f2937, [cx + unit * 0.22, 1.22, -d * 0.05 - 0.2], [0.5, 0.4, 0.4]));     // espresso machine
      parts.push(box(0xdc2626, [cx + unit * 0.22, 1.5, -d * 0.05 - 0.2], [0.3, 0.1, 0.3]));
      parts.push(box(0xf1f5f9, [cx - unit * 0.1, 1.28, -d / 2 + 0.55], [unit * 0.5, 0.5, 0.05]));  // menu board
      parts.push(box(0x1f2937, [cx - unit * 0.1, 1.28, -d / 2 + 0.52], [unit * 0.52, 0.55, 0.03]));
    } else if (kind === 1) {                // clothing
      for (let r = 0; r < 2; r++) {
        const rx = cx - unit * 0.18 + r * unit * 0.34, rz = d * 0.2;
        parts.push(box(0x9ca3af, [rx, 0.07 + 1.45, rz], [1.2, 0.04, 0.04]));
        for (const sx of [-0.55, 0.55]) parts.push(box(0x6b7280, [rx + sx, 0.07 + 0.72, rz], [0.04, 1.44, 0.04]));
        for (let g = 0; g < 7; g++) parts.push(box(pickH([0xdc2626, 0x2563eb, 0x111827, 0xf8fafc, 0x16a34a, 0xf59e0b, 0x9333ea], seed * 10 + r * 7 + g + i), [rx - 0.5 + g * 0.17, 0.07 + 1.05, rz], [0.1, 0.8, 0.5]));
        solids.push({ b: [rx - 0.6, rx + 0.6, 0.07, 1.5, rz - 0.3, rz + 0.3], tag: 'retail_shelf', climb: true });
      }
      parts.push(box(bathroomMirrorMaterial(), [cx + unit * 0.3, 0.07 + 1.0, -d / 2 + 0.3], [0.9, 2.0, 0.04]));     // mirror
    } else {                                // general store
      for (let s = 0; s < 2; s++) {
        const sx = cx - unit * 0.18 + s * unit * 0.34;
        bookshelfRetail(parts, solids, sx, 0.07, d * 0.18, 0, Math.min(2.0, unit * 0.3), 1.6, seed * 20 + s + i);
      }
    }
  }
}

/** Which fit-out each strip-mall unit gets (0 cafe, 1 clothing, 2 general). Shared with worldGenCities. */
export function stripShopKinds(w, d, n) {
  const seed = hash01(w * 0.77 + d * 1.3);
  return Array.from({ length: n }, (_, i) => Math.floor(hash01(seed * 31 + i * 3.7) * 3));
}

// ============================================================================= WAREHOUSE (non-store)
export function furnishWarehouse(parts, solids, w, d, h, seed = 0) {
  const n = Math.floor(seed * 100);
  parts.push(box({ hex: 0xe8c547 }, [0, 0.074, d / 2 - 3.2], [w - 1, 0.008, 0.18]));                         // safety line
  // pallet racks along the back wall
  const bays = Math.max(2, Math.floor((w - 6) / 3.4));
  for (let i = 0; i < bays; i++) {
    const rx = (i - (bays - 1) / 2) * 3.4, rz = -d / 2 + 1.1;
    for (const sx of [-1.6, 1.6]) parts.push(box(0x1d4ed8, [rx + sx, 2.1, rz], [0.12, 4.2, 0.12], { cast: true }));
    for (let lv = 0; lv < 3; lv++) {
      const ly = 0.45 + lv * 1.35;
      parts.push(box(0xea580c, [rx, ly, rz], [3.3, 0.1, 1.0]));
      parts.push(box(0x8a6a44, [rx, ly - 0.08, rz], [3.1, 0.06, 0.9]));
      for (let k = 0; k < 3; k++) if (hash01(n + i * 9 + lv * 3 + k) > 0.2) {
        parts.push(box(pickH([0xb8935a, 0xa5814a, 0xc9a56a, 0x7aa0c4], n + i + lv + k), [rx - 1.0 + k * 1.0, ly + 0.45, rz], [0.85, 0.8, 0.8], { cast: true }));
      }
    }
    solids.push({ b: [rx - 1.7, rx + 1.7, 0, 4.2, rz - 0.55, rz + 0.55], tag: 'pallet_rack', climb: false });
  }
  // Packing line, floor markings and staging along the left wall. Keep
  // a straight path between the loading doors and rear storage.
  const beltX = -w * .23, run = Math.max(3, d - 9), beltZ = -.4;
  parts.push(box(0x465560, [beltX,.85,beltZ], [1.45,.31,run]));
  for (const side of [-1,1]) {
    parts.push(box(0xe8c547, [beltX + side * 1.12,.078,beltZ], [.095,.01,run+.6]));
    parts.push(box(0xf59e0b, [beltX + side * .72,1.05,beltZ], [.07,.16,run]));
    for(let z = .4; z < run; z += 2)
      parts.push(box(0x303b45,[beltX + side*.58,.4,beltZ - run/2 + z],[.12,.76,.12]));
  }
  for(let z = .12; z < run; z += .24)
    parts.push(box(0x9da9ad,[beltX,1.01,beltZ - run/2 + z],[1.32,.06,.17]));
  solids.push({ b:[beltX-.76,beltX+.76,0,1.12,beltZ-run/2,beltZ+run/2], tag:'packing_line', climb:true });
  const stages = Math.max(1, Math.floor(run/3));
  for(let i=0;i<stages;i++) {
    const z = beltZ - run/2 + (i+.5)*run/stages;
    parts.push(box(0xc59a66,[beltX,1.34,z],[.72,.6,.9]));
    parts.push(box(0xe7c696,[beltX,1.645,z],[.09,.015,.91]));
    const x = -w/2 + 1.25;
    parts.push(box(0x8a6a44,[x,.14,z],[1.38,.16,1.36]));
    parts.push(box(0xa77846,[x,.67,z],[1.21,.9,1.16]));
    solids.push({ b:[x-.69,x+.69,0,1.12,z-.68,z+.68], tag:'crate', climb:true });
  }
  // Paired machine stations, overhead services and a clear loading apron.
  if (w >= 38 && d >= 18) {
    const x = w*.122;
    for (const dx of [-.85,.85]) {
      parts.push(box(0xe29c2c,[x+dx,h-1.35,0],[.19,.32,d-.5]));
      parts.push(box(0x7d898f,[x+dx,h-1.56,0],[.44,.12,d-.5]));
    }
    for(let z=-d/2+7;z<d/2-5;z+=6) {
      parts.push(box(0x394b52,[x,.54,z],[3.3,.94,3.2]));
      parts.push(box(0x748981,[x-1.16,1.95,z],[.91,2.0,3.14]));
      parts.push(box(0x748981,[x+1.16,1.95,z],[.91,2.0,3.14]));
      for (const side of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          parts.push(box(0x384a4c,[x+side*1.62,1.32+.1*i,z],[.026,.05,1.52]));
        }
        parts.push(box(0xe7b443,[x+side*1.62,2.51,z],[.026,.11,3.12]));
      }
      parts.push(box(0x49625e,[x,3,z],[3.32,.48,3.2]));
      parts.push(box(0x2d3941,[x,2.52,z],[.64,.54,.72]));
      parts.push(box(0xebb13c,[x,2.22,z],[1.25,.15,1.2]));
      parts.push(box(0x1f2937,[x+1.13,1.92,z+1.61],[.77,.91,.2]));
      parts.push(box(TV,[x+1.13,2.08,z+1.73],[.57,.42,.04]));
      for (const dx of [-.15,.15]) parts.push(box(dx>0?0xde4332:0x54bf8c,[x+1.13+dx,1.68,z+1.73],[.15,.12,.06]));
      for (const dx of [-1.92,1.92]) parts.push(box(0xe8c547,[x+dx,.079,z],[.12,.012,4]));
      solids.push({b:[x-1.66,x+1.66,0,3.24,z-1.6,z+1.77],tag:'machine',climb:false});
    }
    for (const side of [-1,1]) parts.push(box(0xe8c547,[side*2.35,.079,0],[.11,.012,d-6.4]));
  }
  // forklift
  const fx = w * 0.28, fz = Math.max(.85, d * .05);
  const f = furn(parts, solids, fx, 0.07, fz, 0.6);
  f.b(0xf59e0b, 0, 0.55, 0, 1.1, 0.7, 2.0, { cast: true });
  f.b(0x1f2937, 0, 1.45, -0.3, 1.0, 0.05, 1.0);
  for (const sx of [-1, 1]) f.b(0x1f2937, sx * 0.48, 1.0, -0.3, 0.05, 0.9, 0.05);
  f.b(0x1f2937, 0, 1.0, 1.15, 0.1, 2.0, 0.1);
  for (const sx of [-0.3, 0.3]) f.b(0x6b7280, sx, 0.12, 1.7, 0.1, 0.06, 1.1);
  f.solid(-0.6, 0.6, 0, 1.2, -1.0, 1.0, 'vehicle_prop');
  // glassed site office in the back corner
  const ox = w / 2 - 4.2, oz = -d / 2 + 3.6;
  parts.push(box(0xcfd6dd, [ox + .8, .6, oz + 1.6], [4.4, 1.2, .12]));
  parts.push(box(0x354652, [ox, 2.64, oz + 1.6], [6, .32, .12]));
  for(const dx of [-1.4,.8,3]) parts.push(box(0x354652,[ox+dx,1.85,oz+1.6],[.08,1.3,.12]));
  parts.push(box({hex:0x88b6ce, transparent:true, opacity:.32}, [ox+.8,1.85,oz+1.6], [4.4,1.3,.05]));
  parts.push(box(0x303945,[ox+.5,1.15,oz-.8],[.72,.5,.09]));
  parts.push(box(0x445563,[ox+.5,.88,oz-.8],[.1,.25,.08]));
  parts.push(box(0x303945,[ox+.5,.84,oz-.43],[.6,.04,.19]));
  parts.push(box(0xcfd6dd, [ox - 3, 1.4, oz - 0.2], [0.12, 2.8, 3.6], { cast: true }));
  solids.push({ b: [ox - 1.4, ox + 3, 0, 2.8, oz + 1.54, oz + 1.66], tag: 'building_wall', climb: false });
  solids.push({ b: [ox - 3.06, ox - 2.94, 0, 2.8, oz - 2.0, oz + 1.6], tag: 'building_wall', climb: false });
  parts.push(box(0x6b4a2f, [ox + 0.5, 0.78, oz - 0.6], [1.8, 0.07, 0.85]));
  solids.push({ b: [ox - 0.4, ox + 1.4, 0, 0.82, oz - 1.0, oz - 0.2], tag: 'furniture', climb: true });
  diningChair(parts, ox + 0.5, 0.07, oz + 0.2, Math.PI);
}

// ============================================================================= ADOBE / HUT
export function furnishAdobe(parts, solids, w, d, seed = 0) {
  const n = Math.floor(seed * 100);
  const hw = w / 2 - 0.2, hd = d / 2 - 0.2;
  rug(parts, 0, 0.07, 0, Math.min(2.6, w * 0.4), Math.min(2.0, d * 0.3), 0xb5532f, 0xe8d9b0);
  bed(parts, solids, -hw + 1.0, 0.07, -hd + 1.15, 0, n);
  const t = furn(parts, solids, hw - 0.9, 0.07, hd - 1.2, 0);
  if (!interiorPart(parts, "dining_table", [hw-.9,.07,hd-1.2], 0, [1/1.3,.74/.78,.8/.85])) {
  t.b(0x7a5a3a, 0, 0.7, 0, 1.0, 0.07, 0.8, { cast: true });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) t.b(0x4a2f1e, sx * 0.44, 0.35, sz * 0.34, 0.07, 0.7, 0.07);
  }
  t.solid(-0.5, 0.5, 0, 0.74, -0.4, 0.4, 'furniture');
  for (let k = 0; k < 3; k++) {                       // clay pots
    const px = hw - 0.5 - k * 0.5, pz = -hd + 0.4;
    if (interiorPart(parts, "clay_pot", [px,.07,pz])) continue;
    parts.push(box(0xb5532f, [px, 0.07 + 0.25, pz], [0.4, 0.5, 0.4], { cast: true }));
    parts.push(box(0x8a3f22, [px, 0.07 + 0.52, pz], [0.28, 0.06, 0.28]));
  }
  solids.push({ b: [hw - 1.8, hw - 0.3, 0, 0.55, -hd + 0.2, -hd + 0.6], tag: 'furniture', climb: true });
  for (const bx_ of [-1, 0, 1]) parts.push(box(0x5a3b22, [bx_ * w * 0.3, 2.35, 0], [0.22, 0.2, d - 0.5]));    // ceiling beams
}
