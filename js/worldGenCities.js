// =============================================================================
// worldGenCities.js — procedural, ZONED city layouts for Sunnyvale and Los Aura.
//
// Nothing here is scattered at random: every block gets an archetype from a zoning
// rule (distance to the civic core, arterial frontage, proximity to water / freeway /
// airport) and each archetype lays its buildings out against the street frontage the
// way real lots work (front doors on the street, parking behind, greenbelts between).
// =============================================================================
import { addZone, cityRise, STARTER_HOME, sunnyvaleCrossings, frontageShifts, palmHeights, planHeight, LOS_AURA_DZ } from './worldPlan.js';
import { metro, centers } from './losAuraPlan.js';
import { HOUSE_PALETTE } from './worldObjects/cityKitData.js';
import { stripShopKinds } from './worldObjects/interiors.js';

function mk(seed) {
  let t = seed >>> 0;
  return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const pick = (r, a) => a[Math.floor(r() * a.length) % a.length];
const r1 = (v) => Math.round(v * 10) / 10;
const PI = Math.PI;
export let kingpinFactory = null;
export let kingpinMissionHouse = null;

const SIDEWALK = 0xb7bcc3, LAWN = 0x6a9a4a, ASPHALT = 0x3a414c, CONCRETE = 0xa8adb3, PAVER = 0xc2b59b;
const WALLS_BRICK = [0xa55a3c, 0x9a4f35, 0xb0623f, 0x8e5a44];
const WALLS_STUCCO = [0xe2d3b4, 0xd8c7a3, 0xe8dcc8, 0xcfb99a, 0xd7e0e4];
const WALLS_MOD = [0xdfe3e6, 0xcfd6dc, 0xe9e2d6, 0xb8c4cf];
const AWNINGS = [0xb91c1c, 0x1d4ed8, 0x15803d, 0xb45309, 0x7e22ce, 0x0e7490];

class Out {
  constructor(prefix) { this.prefix = prefix; this.rows = []; this.n = 0; }
  id(kind) { return `${this.prefix}/n_${kind}_${this.n++}`; }
  add(row) { this.rows.push(row); return row; }
  lot(x, z, w, d, color, top, extra = {}) {
    return this.add({ id: this.id('lot'), prefab: 'lot', at: [r1(x), r1(z)], w: r1(w), d: r1(d), color, y: Math.round(top * 100) / 100, h: 0.14, validate: false, ...extra });
  }
  bld(prefab, x, z, top, o) { return this.add({ id: this.id(prefab.replace('bld_', '')), prefab, at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, validate: false, ...o }); }
  tree(x, z, top, variant) { return this.add({ id: this.id('tree'), prefab: 'prop_tree', at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, variant, s: r1(.62 + .53 * mk(hashStr(x + ":" + z))()), validate: false }); }
  lamp(x, z, top) { return this.add({ id: this.id('lamp'), prefab: 'prop_lamppost', at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, validate: false }); }
  prop(prefab, x, z, top, ry = 0, extra = {}) {
    return this.add({ id: this.id(prefab.replace('prop_', 'p_')), prefab, at: [r1(x), r1(z)], y: Math.round(top * 100) / 100, ry, validate: false, ...extra });
  }
  bench(x, z, top, ry = 0) { return this.add({ id: this.id('bench'), prefab: 'prop_bench', at: [r1(x), r1(z)], y: Math.round((top + .44) * 100) / 100, ry, validate: false }); }
}

// ----------------------------------------------------------------------------- block archetypes
// c = { o, x, z, w, d, top (sidewalk top), rng, dens (0 = core .. 1 = outskirts) }
// North-half buildings face +z (ry 0); south-half buildings face -z (ry PI).
const A = {
  houses(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const lt = top + 0.03;
    const belt = d > 50 ? d * 0.26 : 0;
    const depth = (d - belt) / 2;
    const n = Math.max(2, Math.floor(w / 16));
    const garden = o.prefix === 'la' || (o.prefix.startsWith('sv') && z < -408);
    const district = o.prefix === 'eg' ? 'eastgate' : garden ? 'garden' : 'standard';
    const hd = Math.min(district === 'eastgate' ? 14 : 14.5, depth - (depth < 14 ? 3 : 4.6));
    for (const side of [1, -1]) {
      const cz = z + side * (belt / 2 + depth / 2);
      o.lot(x, cz, w - 1.2, depth - 1, LAWN, lt, { surface: 'grass' });
      for (let i = 0; i < n; i++) {
        const hx = x - w / 2 + (i + 0.5) * (w / n);
        const hw = Math.min(14.5, w / n - 3);
        const setback = Math.min(depth - hd - .65, (garden ? 6 : 3.6) + .65 * Math.sin(hx * .19 + cz * .37));
        o.bld('bld_house', hx, z + side * (belt / 2 + depth - setback - hd / 2), lt, {
          district, setback: r1(setback), w: r1(hw), d: r1(hd), floors: rng() < 0.35 ? 2 : 1, wall: pick(rng, HOUSE_PALETTE.walls), roof: pick(rng, HOUSE_PALETTE.roofs),
          variant: rng() < 0.12 ? 'flat' : rng() < 0.3 ? 'hip' : 'gable', garage: rng() < 0.6, ry: side > 0 ? 0 : PI
        });
        if (rng() < .55) {
          // Shade the outer edge of the yard, opposite the parking pad.
          const tx = hx + side * (hw / 2 + .35 + rng() * .4);
          const tree = o.tree(tx, z + side * (d / 2 - setback * .6), lt, pick(rng, ['oak', 'birch']));
          tree.s = Math.min(tree.s, setback < 3 ? .65 : .9);
        }
      }
    }
    if (belt) {
      o.lot(x, z, w - 1.2, belt - 1, 0x5d8f45, lt, { surface: 'grass' });
      o.lot(x, z, w - 6, 2.4, PAVER, lt + 0.02);
      for (let i = 0; i < 4; i++) o.tree(x - w / 2 + 8 + i * (w - 16) / 3, z + (i % 2 ? 3 : -3), lt, 'oak');
    }
  },
  rowhouses(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const n = Math.max(3, Math.floor(w / 8.6)), hw = w / n;
    const wall = pick(rng, [...WALLS_BRICK, ...WALLS_STUCCO]);
    const hd = Math.min(12, d / 2 - 2.5);
    for (const side of [1, -1]) {
      for (let i = 0; i < n; i++) {
        o.bld('bld_house', x - w / 2 + (i + 0.5) * hw, z + side * (d / 2 - hd / 2 - 1.2), top + 0.03, {
          w: r1(hw - 0.15), d: r1(hd), floors: 3, wall: rng() < 0.7 ? wall : pick(rng, [...WALLS_BRICK, ...WALLS_STUCCO]),
          roof: pick(rng, HOUSE_PALETTE.roofs), variant: 'flat', district: 'terrace', setback: 1.2, ry: side > 0 ? 0 : PI
        });
      }
    }
    for (let i = 0; i < 3; i++) o.tree(x - w / 2 + Math.round((i+1)*n/4)*hw, z + d / 2 + .2, top, 'birch').s = .7;
    o.lot(x, z, w - 1, 2.6, ASPHALT, top + 0.02);
  },
  midrise(c) {
    const { o, x, z, w, d, top, rng, dens } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const style = pick(rng, ['brick', 'brick', 'stucco', 'concrete']);
    const wallSet = style === 'brick' ? WALLS_BRICK : style === 'stucco' ? WALLS_STUCCO : [0xb9bcc0, 0xaeb3b9];
    const bd = Math.min(16, d / 2 - 1.5), awn = pick(rng, AWNINGS);
    for (const side of [1, -1]) {
      o.bld('bld_block', x, z + side * (d / 2 - bd / 2 - 0.8), top + 0.03, {
        w: r1(w - 2.5), d: r1(bd), floors: Math.max(3, Math.round(3 + (1 - dens) * 4 + rng() * 2)), style, wall: pick(rng, wallSet), awning: awn,
        ry: side > 0 ? 0 : PI
      });
    }
    o.lot(x, z, w - 4, 2.2, ASPHALT, top + 0.02);
  },
  apartments(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z - d / 2 + 5, w - 1, 9, CONCRETE, top + 0.03, { lines: true });
    const bd = d - 14;
    o.bld('bld_block', x, z + d / 2 - bd / 2 - 0.6, top + 0.03, {
      w: r1(w - 3), d: r1(bd), floors: Math.round(5 + rng() * 4), style: pick(rng, ['modern', 'modern', 'concrete']),
      wall: pick(rng, WALLS_MOD), ground: 'lobby', ry: 0
    });
    for (let i = 0; i < 3; i++) o.tree(x - w / 2 + 3 + i * (w - 6) / 2, z - d / 2 + 11, top + 0.03, 'oak');
  },
  strip(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const pd = d - 15;
    o.lot(x, z + d / 2 - pd / 2 - 0.5, w - 1, pd, CONCRETE, top + 0.03, { lines: true });
    o.bld('bld_strip', x, z - d / 2 + 7.5, top + 0.03, { w: r1(w - 3), d: 12, wall: pick(rng, WALLS_STUCCO), ry: 0 });
    o.tree(x - w / 2 + 2, z + d / 2 - 1.5, top + 0.03, 'oak'); o.tree(x + w / 2 - 2, z + d / 2 - 1.5, top + 0.03, 'oak');
  },
  bigbox(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    const sd = d * 0.3, pd = d - sd - 4;
    o.lot(x, z + d / 2 - pd / 2 - 0.5, w - 1, pd, CONCRETE, top + 0.03, { lines: true });
    o.bld('bld_warehouse', x, z - d / 2 + sd / 2 + 1.2, top + 0.03, { w: r1(w - 4), d: r1(sd), h: 9, wall: pick(rng, [0xcbd5e1, 0xe5e7eb, 0xc7d2dd]), doors: 2, store: true, ry: 0 });
    for (let i = 0; i < 6; i++) o.tree(x - w / 2 + 4 + i * (w - 8) / 5, z + d / 2 - 1.2, top + 0.03, 'oak');
  },
  park(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, 0x4f8f3f, top + 0.03, { surface: 'grass' });
    o.lot(x, z, 3, d - 2, PAVER, top + 0.05); o.lot(x, z, w - 2, 3, PAVER, top + 0.05);
    o.lot(x, z, 9, 9, 0x5aa0b8, top + 0.07);
    // Reserve the existing nine IDs and random draws so other blocks keep their identities.
    const grove = mk(hashStr('park:'+x+','+z)), planted = [];
    const count = Math.min(25, Math.max(9, Math.round(w*d/105)));
    for (let i=0; i<count; i++) {
      const random = i<9 ? rng : grove;
      let dx = (random()-.5)*(w-6), dz = (random()-.5)*(d-6);
      const variant = pick(random,['oak','oak','birch']);
      const id = i<9 ? o.id('tree') : o.prefix+'/park_'+x+'_'+z+'_'+i;
      const s = r1(i<6 ? .95+grove()*.45 : .55+grove()*.48);
      for (let attempt=0; attempt<48; attempt++) {
        // Leave the cross paths, fountain, benches and picnic areas open.
        const ax=Math.abs(dx), az=Math.abs(dz);
        if (ax>3 && az>3 && Math.max(ax,az)>6 && !(ax<10 && az<5 || az<10 && ax<5)
            && Math.hypot(ax-w*.27,az-d*.27)>3.6
            && Math.hypot(dx+w/2-5,dz-d/2+5)>3
            && planted.every(t=>Math.hypot(dx-t.dx,dz-t.dz)>2.6*(s+t.s))) {
          planted.push({dx,dz,s});
          o.add({id,prefab:'prop_tree',at:[r1(x+dx),r1(z+dz)],y:top+.03,s,variant,validate:false});
          break;
        }
        dx=(grove()-.5)*(w-5);
        dz=(grove()-.5)*(d-5);
      }
    }
    o.bench(x - 6, z + 3.2, top + 0.05, 0); o.bench(x + 6, z - 3.2, top + 0.05, PI);
  },
  school(c) {
    const { o, x, z, w, d, top } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    if (x===338 && z===-416) {
      o.lot(x,z-12,70,46,CONCRETE,top+.04);
    } else {
      o.lot(x, z - d * 0.22, w - 1, d * 0.5, 0x5f9a45, top + 0.03, { surface: 'grass' });
      o.lot(x, z - d * 0.22, w - 10, d * 0.38, 0xb4543a, top + 0.05);
      o.lot(x, z - d * 0.22, w - 16, d * 0.28, 0x5f9a45, top + 0.07, { surface: 'grass' });
    }
    o.lot(x, z + d * 0.3, w - 1, d * 0.38, ASPHALT, top + 0.03);
    o.bld('bld_block', x, z + d * 0.33, top + 0.1, { w: r1(w - 5), d: 13, floors: 2, style: 'brick', wall: 0xb0623f, awning: false, ground: 'lobby', ry: 0 });
  },
  civic(c) {
    const { o, x, z, w, d, top } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, LAWN, top + 0.03, { surface: 'grass' });
    o.lot(x, z + d * 0.08, 6, d * 0.7, PAVER, top + 0.05);
    o.bld('bld_block', x, z - d * 0.12, top + 0.06, { w: r1(w * 0.62), d: r1(d * 0.4), floors: 3, style: 'stucco', wall: 0xece6d8, ground: 'lobby', ry: 0 });
    for (let i = 0; i < 4; i++) o.tree(x + (i % 2 ? 1 : -1) * (w / 2 - 4), z + (i < 2 ? 1 : -1) * (d / 2 - 4), top + 0.03, 'oak');
  },
  industrial(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, 0x9aa0a6, top);
    const bd = d / 2 - (c.starterHome ? 4.8 : 2.5);
    for (const side of [1, -1]) {
      const hideout = c.starterHome && side === -1;
      const building = o.bld('bld_warehouse', x + (rng() - 0.5) * 2, z + side * (d / 2 - bd / 2 - 1.2), top + 0.03, {
        w: r1(w - 4 - rng() * 6), d: r1(bd), h: r1(7.5 + rng() * 4), wall: pick(rng, [0x9aa3ad, 0xa7b0b8, 0x8e99a4, 0xb08968]),
        doors: Math.max(2, Math.floor(w / 10)), ry: side > 0 || hideout ? 0 : PI,
        ...(hideout ? { kingpinHideout: true } : {})
      });
      if (hideout) kingpinFactory = building;
    }
    o.lot(x, z, w - 2, 3.2, ASPHALT, top + 0.02);
  },
  plaza(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, PAVER, top + 0.03);
    o.lot(x, z, 10, 10, 0x4c9fb7, top + 0.06);
    for (let i = 0; i < 6; i++) o.tree(x + (i % 3 - 1) * (w / 3), z + (i < 3 ? 1 : -1) * (d / 2 - 4), top + 0.03, 'oak');
    for (const s of [-1, 1]) o.bench(x + s * 9, z, top + 0.05, s > 0 ? -PI / 2 : PI / 2);
  },
  tower(c) {
    const { o, x, z, w, d, top, rng } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top);
    o.lot(x, z, w - 1, d - 1, PAVER, top + 0.03);
    o.bld('bld_block', x, z, top + 0.06, { w: r1(w * 0.72), d: r1(d * 0.72), floors: Math.round(10 + rng() * 9), style: pick(rng, ['glass', 'glass', 'modern']), wall: pick(rng, [0x5d7f9b, 0x4b6a85, 0x6f8aa3]), ground: 'lobby', ry: 0 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) o.tree(x + sx * (w / 2 - 2.5), z + sz * (d / 2 - 2.5), top + 0.06, 'birch');
  },
  lot(c) {
    const { o, x, z, w, d, top } = c;
    o.lot(x, z, w + 0.6, d + 0.6, SIDEWALK, top); o.lot(x, z, w - 1, d - 1, CONCRETE, top + 0.03, { lines: true });
  }
};


// ----------------------------------------------------------------------------- street life
// Props are placed with their OWN rng (c.life) so adding or tuning them never reshuffles the
// buildings/trees the main rng produces. All offsets are measured from the block edge so they
// sit on the sidewalk strip / lot, not in the road. See also npcs.js (STREET_LIFE_PREFABS):
// people are spawned relative to these props.
const LIFE = {
  houses(c) {
    const { o, x, z, w, d, top, life } = c;
    const belt = d > 50 ? d * 0.26 : 0, depth = (d - belt) / 2, lt = top + 0.03;
    const n = Math.max(2, Math.floor(w / 16));
    for (const side of [1, -1]) for (let i = 0; i < n; i++) {
      const hx = x - w / 2 + (i + 0.5) * (w / n);
      const ez = z + side * (belt / 2 + depth - 0.95);
      if (life() < 0.55) o.prop('prop_trashcan', hx + side * 5.7, ez, lt, 0);
      if (life() < 0.18) o.prop('prop_hydrant_s', hx - side * (w/n/2-.6), ez, lt, 0);
      if (life() < 0.12) o.prop('prop_bikerack', hx - side * (w/n/2-1), z + side * (d/2 - 1.65), lt, side > 0 ? 0 : PI);
    }
  },
  rowhouses(c) {
    const { o, x, z, w, d, top, life } = c;
    const hd = Math.min(12, d / 2 - 2.5), n = Math.max(3, Math.floor(w / 8.6)), hw = w / n;
    for (const side of [1, -1]) {
      const fz = z + side * (d / 2 - 0.55);
      for (let i = 0; i < n; i++) {
        const hx = x - w / 2 + (i + 0.5) * hw;
        const roll = life();
        if (roll < 0.28) o.prop('prop_trashcan', hx + hw * 0.36, fz, top, side > 0 ? 0 : PI);
        else if (roll < 0.42) o.prop('prop_planter', hx - hw * 0.34, fz, top, side > 0 ? 0 : PI);
        else if (roll < 0.52) o.prop('prop_hydrant_s', hx + hw * 0.4, fz, top, 0);
        else if (roll < 0.6) o.prop('prop_newsbox', hx + hw * 0.4, fz, top, side > 0 ? 0 : PI);
      }
    }
  },
  midrise(c) {
    const { o, x, z, w, d, top, life } = c;
    for (const side of [1, -1]) {
      const fz = z + side * (d / 2 - 0.2), ry = side > 0 ? 0 : PI;
      const slots = [-w * 0.34, -w * 0.2, w * 0.2, w * 0.34];
      const kinds = ['prop_trashcan', 'prop_newsbox', 'prop_parkmeter', 'prop_vending', 'prop_hydrant_s', 'prop_trashcan'];
      for (const sx of slots) if (life() < 0.62) o.prop(kinds[Math.floor(life() * kinds.length)], x + sx, fz, top, ry);
      if (life() < 0.5) o.bench(x + (life() < 0.5 ? -1 : 1) * w * 0.12, fz, top + 0.02, ry);
    }
  },
  apartments(c) {
    const { o, x, z, w, d, top, life } = c;
    const fz = z + d / 2 - 0.2;
    o.prop('prop_planter', x - 3.8, fz, top + 0.03, 0); o.prop('prop_planter', x + 3.8, fz, top + 0.03, 0);
    o.prop('prop_trashcan', x + w * 0.3, fz, top + 0.03, 0);
    if (life() < 0.6) o.prop('prop_newsbox', x - w * 0.3, fz, top + 0.03, 0);
    o.prop('prop_busstop', x + w * 0.3, z - d / 2 + 1.6, top + 0.03, PI, { route: 'LINE ' + (1 + Math.floor(life() * 9)) });
    o.prop('prop_bikerack', x - w * 0.28, z - d / 2 + 12.2, top + 0.03, 0);
    if (life() < 0.35) o.prop('prop_camp', x - w / 2 + 3.2, z - d / 2 + 3.4, top + 0.03, life() * PI);
    o.prop('prop_trashcan', x - w * 0.1, z - d / 2 + 1.0, top + 0.03, 0);
  },
  strip(c) {
    const { o, x, z, w, d, top, life } = c;
    const bw = r1(w - 3), n = Math.max(2, Math.floor(bw / 8)), unit = bw / n;
    const kinds = stripShopKinds(bw, 12, n);
    const frontZ = z - d / 2 + 13.5, lt = top + 0.03;
    for (let i = 0; i < n; i++) {
      const cx = x + (i - (n - 1) / 2) * unit;
      if (kinds[i] === 0) {                      // cafe: tables spill onto the walkway
        o.prop('prop_cafe_set', cx - unit * 0.18, frontZ + 1.9, lt, 0);
        if (life() < 0.7) o.prop('prop_cafe_set', cx + unit * 0.2, frontZ + 1.9, lt, 0);
      } else if (life() < 0.45) o.prop('prop_newsbox', cx + unit * 0.38, frontZ + 0.6, lt, 0);
      else if (life() < 0.4) o.prop('prop_trashcan', cx - unit * 0.4, frontZ + 0.6, lt, 0);
    }
    o.prop('prop_vending', x - w / 2 + 3, frontZ + 0.7, lt, 0);
    o.prop('prop_bikerack', x + w * 0.22, frontZ + 3.4, lt, 0);
    if (life() < 0.7) o.prop('prop_food_cart', x + w / 2 - 5, z + d / 2 - 3.4, lt, PI * 0.5 * (life() < 0.5 ? 1 : 3));
    for (const sx of [-0.3, 0.3]) o.prop('prop_trashcan', x + w * sx, z + d / 2 - 1.2, lt, 0);
    if (life() < 0.45) { o.prop('prop_camp', x - w / 2 + 4.0, z + d / 2 - 4.2, lt, life() * PI); o.prop('prop_graffiti_wall', x - w / 2 + 6.2, z + d / 2 - 0.5, lt, PI); }
  },
  bigbox(c) {
    const { o, x, z, w, d, top, life } = c;
    const sd = d * 0.3, frontZ = z - d / 2 + sd + 1.2, lt = top + 0.03;
    for (const sx of [-1, 1]) {
      o.bench(x + sx * 6, frontZ + 0.9, lt + 0.02, 0);
      o.prop('prop_trashcan', x + sx * 4.2, frontZ + 0.7, lt, 0);
      o.prop('prop_market_stall', x + sx * w * 0.3, frontZ + 3.6, lt, 0);
      o.prop('prop_vending', x + sx * 9.4, frontZ + 0.7, lt, 0);
    }
    o.prop('prop_newsbox', x + 3.8, frontZ + 0.6, lt, 0);
    o.prop('prop_food_cart', x + w * 0.42, frontZ + 2.6, lt, PI * 0.5);
    for (const sx of [-1, 1]) o.prop('prop_crate_stack', x + sx * w * 0.42, frontZ + 7.0, lt, life() * PI);
  },
  park(c) {
    const { o, x, z, w, d, top, life } = c;
    const lt = top + 0.05;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const px = x + sx * w * 0.27, pz = z + sz * d * 0.27;
      if (life() < 0.7) o.prop('prop_picnic', px, pz, lt, life() * PI);
      o.prop('prop_trashcan', px + 2.4, pz + 1.2, lt, 0);
    }
    o.prop('prop_food_cart', x + 7.2, z + 2.6, lt, PI * 1.5);
    o.prop('prop_bikerack', x - 7.2, z - 2.8, lt, PI * 0.5);
    o.bench(x - 3.2, z - 8.2, lt, 0); o.bench(x + 3.2, z + 8.2, lt, PI);
    o.bench(x + 8.2, z - 3.2, lt, -PI / 2); o.bench(x - 8.2, z + 3.2, lt, PI / 2);
    for (const px of [-1, 1]) o.prop('prop_planter', x + px * 4.4, z, lt + 0.02, PI / 2);
    if (life() < 0.5) o.prop('prop_camp', x - w / 2 + 5.0, z + d / 2 - 5.0, lt - 0.02, life() * PI);
  },
  school(c) {
    const { o, x, z, w, d, top } = c;
    const lt = top + 0.03;
    o.prop('prop_bikerack', x - w * 0.28, z + d * 0.33 - 8.2, lt, PI); o.prop('prop_bikerack', x + w * 0.28, z + d * 0.33 - 8.2, lt, PI);
    for (const sx of [-1, 1]) { o.bench(x + sx * w * 0.32, z - d * 0.46 + 1.5, lt + 0.04, 0); o.prop('prop_trashcan', x + sx * (w * 0.32 + 1.6), z - d * 0.46 + 1.5, lt + 0.04, 0); }
    o.prop('prop_vending', x + 6.5, z + d * 0.33 + 7.0, lt + 0.1, 0);
  },
  civic(c) {
    const { o, x, z, w, d, top } = c;
    const lt = top + 0.05;
    for (const sx of [-1, 1]) {
      o.bench(x + sx * 4.4, z + d * 0.25, lt, sx > 0 ? PI / 2 : -PI / 2);
      o.prop('prop_planter', x + sx * 3.8, z - d * 0.18 + 6, lt, 0);
      o.prop('prop_trashcan', x + sx * 4.4, z + d * 0.33, lt, 0);
    }
    o.prop('prop_phonebooth', x - 7.5, z + d * 0.08, top + 0.03, 0);
  },
  industrial(c) {
    const { o, x, z, w, d, top, life } = c;
    const lt = top + 0.02;
    // Keep the driveway from the street to the starter shelter wide enough for emergency vehicles.
    const campOffset = life() < 0.5 ? 0.2 : -0.2;
    const campZ = c.starterHome ? z + 8 : z + campOffset;
    const campX = c.starterHome ? x + w / 2 + 1.1 : x + w / 2 - 3.0;
    o.prop('prop_camp', campX, campZ, lt, PI / 2 + life() * 0.6);
    o.prop('prop_graffiti_wall', x - w / 2 + 3.2, z - 1.2, lt, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) if (life() < 0.7) {
      const yaw = life() * PI;
      if (c.starterHome && sx > 0) continue;
      o.prop('prop_crate_stack', x + sx * w * 0.3, z + sz * 1.9, lt, yaw);
    }
    if (!c.starterHome) o.prop('prop_barrier', x + w * 0.1, z + 0.4, lt, 0);
    o.prop('prop_trashcan', x - w * 0.12, z + 1.1, lt, 0);
  },
  plaza(c) {
    const { o, x, z, w, d, top, life } = c;
    const lt = top + 0.03;
    for (let i = 0; i < 4; i++) o.prop('prop_market_stall', x + (i - 1.5) * 7.0, z + d / 2 - 4.0, lt, PI);
    o.prop('prop_food_cart', x - w / 2 + 4.4, z - 4, lt, PI / 2); o.prop('prop_food_cart', x + w / 2 - 4.4, z + 4, lt, -PI / 2);
    for (const s of [-1, 1]) {
      o.prop('prop_cafe_set', x + s * 11.5, z - d / 2 + 4.5, lt, 0); o.prop('prop_cafe_set', x + s * 14.5, z - d / 2 + 4.5, lt, 0);
      o.prop('prop_planter', x + s * 5.5, z + 7.5, lt + 0.02, 0); o.prop('prop_planter', x + s * 5.5, z - 7.5, lt + 0.02, 0);
      o.prop('prop_trashcan', x + s * 9.0, z + 3.0, lt, 0); o.prop('prop_phonebooth', x + s * 16, z + 6, lt, s > 0 ? -PI / 2 : PI / 2);
    }
    o.prop('prop_busstop', x + 4, z - d / 2 + 1.6, lt, PI, { route: 'LINE ' + (1 + Math.floor(life() * 9)) });
  },
  tower(c) {
    const { o, x, z, w, d, top } = c;
    const lt = top + 0.06;
    for (const sx of [-1, 1]) { o.prop('prop_planter', x + sx * 7, z + d * 0.36 - 1, lt, 0); o.bench(x + sx * 11.0, z + d * 0.4, lt, 0); o.prop('prop_trashcan', x + sx * 13.5, z + d * 0.4, lt, 0); }
    o.prop('prop_cafe_set', x - w * 0.3, z - d * 0.4, lt, 0); o.prop('prop_cafe_set', x + w * 0.3, z - d * 0.4, lt, 0);
    o.prop('prop_bikerack', x, z + d / 2 - 1.0, lt, 0);
  },
  lot(c) {
    const { o, x, z, w, d, top, life } = c;
    const lt = top + 0.03;
    o.prop('prop_trashcan', x + w * 0.35, z + d * 0.35, lt, 0);
    if (life() < 0.55) { o.prop('prop_camp', x - w * 0.3, z - d * 0.32, lt, life() * PI); o.prop('prop_graffiti_wall', x - w * 0.3 + 3.0, z - d * 0.46, lt, 0); }
    if (life() < 0.35) o.prop('prop_barrier', x + w * 0.1, z - d * 0.2, lt, 0);
    if (life() < 0.5) o.prop('prop_food_cart', x + w * 0.3, z - d * 0.3, lt, PI * 0.5);
  }
};

/** Fill a rectangular grid of blocks (z increases with j). */
// Keep through routes on their surveyed perimeter. Inside each district the
// parcel edges, utilities, lamp positions and asphalt share the same offsets.
function blockEdges({ x0, z0, px, pz, nx, nz, xShift = [], zShift = [] }) {
  const axis = (origin, pitch, count, shift) => Array.from({length: count + 1},
    (_, i) => r1(origin + (i - .5) * pitch + (shift[i] || 0)));
  return { ax: axis(x0, px, nx, xShift), az: axis(z0, pz, nz, zShift) };
}

function zonedGrid(o, cfg) {
  const { nx, nz, road, roadTop, zone, seed, dens0 } = cfg;
  const { ax, az } = blockEdges(cfg);
  const rng = mk(hashStr(seed));

  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const px = ax[i+1] - ax[i], pz = az[j+1] - az[j];
    const x = ax[i] + px / 2, z = az[j] + pz / 2;
    const top = roadTop + 0.1 + cityRise(x,z);
    const kind = zone(i, j);
    if (!kind || !A[kind]) continue;
    const c = { o, x, z, w: px - road, d: pz - road, top, rng, life: mk(hashStr(`${seed}:life:${i},${j}`)), dens: dens0 ? Math.min(1, Math.hypot(x - dens0.x, z - dens0.z) / dens0.r) : 0.5 };
    A[kind](c);
    LIFE[kind]?.(c);
    o.lamp(x - c.w / 2 + .85, z - c.d / 2 + .85, top); o.lamp(x + c.w / 2 - .85, z + c.d / 2 - .85, top);
  }
}
const gridRoad = (id, cfg) => {
  const { x0, z0, nx, nz, px, pz, road, roadTop } = cfg;
  const { ax, az } = blockEdges(cfg);
  return {
    id, prefab: 'road_grid', at: [0, 0], top: roadTop, thick: 0.08, solid: false, tag: 'city_road', map: ['#475569', '#64748b'],
    ns: { at: ax, w: road, d: nz * pz, c: r1(z0 - pz / 2 + (nz * pz) / 2) },
    ew: { at: az, w: road, d: nx * px, c: r1(x0 - px / 2 + (nx * px) / 2) }
  };
};

// ----------------------------------------------------------------------------- SUNNYVALE (south of the civic core)
export const southStreet = i => -216 - 48*i + (frontageShifts.south[i] || 0);
// Wider blocks at the foothills and a denser financial spine approaching
// the original civic core. Each row shares the through streets to Eastgate.
const westAvenues = [-600, -516, -450, -390, -312, -252, -192, -120];
const westBlocks = [
  ['hospital','civic','park','apartments','midrise','strip','Civic Annex'],
  ['park','apartments','strip','midrise','plaza','apartments','Meridian Flats'],
  ['houses','midrise','apartments','Orchid','midrise','Atlantic','Westbank House'],
  ['strip','park','midrise','plaza','Crescent','Northgate Flats','Terrace Court'],
  ['apartments','civic','Wilshire','midrise','Atlas','Union','plaza'],
  ['houses','strip','apartments','Grand','park','midrise','Mariposa'],
  ['park','rowhouses','strip','midrise','apartments','civic','midrise'],
  ['houses','apartments','park','strip','midrise','apartments','strip'],
  ['rowhouses','houses','civic','park','rowhouses','houses','apartments'],
  ['strip','midrise','apartments','plaza','strip','midrise','park'],
  ['park','houses','rowhouses','houses','park','apartments','civic'],
  ['houses','rowhouses','park','strip','houses','rowhouses','strip'],
  ['industrial','industrial','strip','industrial','industrial','lot','industrial']
];
const westTowers = {
  Orchid: [19,'slab',0x607884,0xddd4c5,'block'],
  Atlantic: [24,'glass',0x3d657a,0x253642,'helipad'],
  Crescent: [32,'round',0x527c8b,0xcac9c1,'block'],
  Wilshire: [16,'ribbon',0x38505d,0xc9beb0,'block'],
  Atlas: [38,'glass',0x416d82,0x364753,'sail'],
  Union: [27,'pilaster',0x304553,0xb69882,'helipad'],
  Grand: [23,'deco',0x384d5a,0xe0ceb2,'spire'],
  Mariposa: [18,'ribbon',0x5c858e,0x9c8678,'block']
};

function sunnyvaleWest() {
  const o = new Out('sv/west');
  for (const [j,row] of westBlocks.entries()) {
    const north = j < 6 ? 72 - j*48 : southStreet(j-6);
    const south = j < 6 ? north-48 : southStreet(j-5);
    const z = (north+south)/2, d = north-south-20;
    for (const [i,kind] of row.entries()) {
      const left = westAvenues[i], right = westAvenues[i+1];
      const x = (left+right)/2, w = right-left-20;
      const top = .18 + cityRise(x,z);
      const rng = mk(hashStr('west:'+i+','+j));
      // Continuous concrete apron, with a three metre walk outside each parcel.
      o.lot(x,z,w+3,d+3,SIDEWALK,top-.015);
      const c = {o,x,z,w,d,top,rng,dens:i/7,life:mk(hashStr('west:life:'+i+','+j))};
      if (A[kind]) {
        A[kind](c);
        LIFE[kind]?.(c);
      } else if (kind !== 'hospital') {
        // Five existing landmark towers keep their persistent placement IDs.
        const tower = westTowers[kind];
        if (tower) {
          const [floors,style,glass,frame,crown] = tower;
          o.add({id:'sv/tw_'+kind.toLowerCase(), prefab:'tower', name:kind.toUpperCase()+' TOWER',
            at:[x,z], w:Math.min(34,w-8), d:26, baseY:top+.04, noScale:true,
            floors,style,glass,frame,crown,program:[[style==='slab'?'residential':'office',floors-2],['penthouse',1]]});
        }
        o.lot(x,z,w,d,PAVER,top);
        for (const side of [-1,1]) {
          o.prop('prop_palm',x+side*(w/2-2),z-9,top);
          o.bench(x+side*(w/2-2),z+5,top,side*PI/2);
        }
      }
      o.lamp(left+9,north-8,top);
      o.lamp(right-9,south+8,top);
    }
  }
  addZone('SUNNYVALE MEDICAL DISTRICT',-608,-390,-72,84,3);
  addZone('GRAND AVENUE',-390,-120,-216,84,3);
  addZone('LAUREL PARK',-608,-390,-216,-72,3);
  addZone('WEST MARKET',-608,-120,-408,-216,3);
  addZone('CEDAR HEIGHTS',-608,-120,-504,-408,3);
  addZone('SUNNYVALE RAIL YARDS',-608,-120,-565,-504,3);
  return o.rows;
}

export function sunnyvaleRoads(road) {
  const gaps = [
    // The dealership spans two parcels. Keep both driveways off the through road.
    {x:24, from:-72, to:-24},
    {x:-24, from:-360, to:-312},
    {x:24, from:-504, to:-456}
  ];
  const at = road.ew.at.map(z => z > -216 ? z : southStreet((-216-z)/48));
  const xs = [...westAvenues.slice(0,-1), ...road.ns.at];
  return {...road, ns:{...road.ns,at:xs,gaps}, ew:{...road.ew,at,c:-240,d:744}};
}

function sunnyvaleSouth() {
  const o = new Out('sv');
  const MAP = {
    '-240': ['strip', 'midrise', 'midrise', 'midrise', 'strip'],
    '-288': ['school', 'apartments', 'apartments', 'apartments', 'apartments'],
    '-336': ['rowhouses', 'rowhouses', 'park', 'rowhouses', 'rowhouses'],
    '-384': ['strip', 'midrise', 'plaza', 'midrise', 'strip'],
    '-432': ['houses', 'houses', 'houses', 'civic', 'houses'],
    '-480': ['houses', 'houses', 'park', 'houses', 'houses'],
    '-528': ['industrial', 'industrial', 'industrial', 'industrial', 'industrial']
  };
  const rng = mk(hashStr('svsouth'));

  for (const [zs, row] of Object.entries(MAP)) {
    const j = (-240-Number(zs))/48;
    const bz = (southStreet(j)+southStreet(j+1))/2;
    const d = southStreet(j)-southStreet(j+1)-14;
    row.forEach((kind, i) => {
      const bx = -96 + i * 48, top = 0.18 + cityRise(bx,bz);
      const cc = { o, x: bx, z: bz, w: 34, d, top, rng, life: mk(hashStr(`svsouth:life:${i},${bz}`)), dens: Math.min(1, (-bz - 192) / 340) };
      A[kind](cc);
      LIFE[kind]?.(cc);
      o.lamp(bx - 16, bz - d/2 + 1, top); o.lamp(bx + 16, bz + d/2 - 1, top);
    });
  }
  // Join the park with its neighboring residential block. Where the
  // through street ends, leave a path between the two planted verges.
  for (const [x,z] of [[-24,-336],[24,-480]]) {
    const top = .2 + cityRise(x,z);
    o.lot(x,z,14,34,SIDEWALK,top);
    for (const side of [-1,1]) {
      o.lot(x+side*4.8,z,3.4,29,LAWN,top+.025,{surface:'grass'});
      for (const dz of [-10,0,10]) o.tree(x+side*4.8,z+dz,top+.03,'oak');
      o.bench(x+side*2.3,z-side*5,top,side*Math.PI/2);
    }
  }
  addZone('SOUTHGATE', -126, 126, -312, -216, 2); addZone('MARKET DISTRICT', -126, 126, -408, -312, 2);
  addZone('CEDAR HEIGHTS', -126, 126, -504, -408, 2); addZone('SUNNYVALE RAIL YARDS', -126, 126, -580, -504, 2);
  return o.rows;
}

// ----------------------------------------------------------------------------- EASTGATE (east of I-88)
function eastgate() {
  const o = new Out('eg');
  const MAP = [
    ['bigbox', 'strip', 'strip'], ['apartments', 'apartments', 'midrise'], ['houses', 'houses', 'park'],
    ['houses', 'school', 'houses'], ['industrial', 'industrial', 'industrial']
  ];
  const rng = mk(hashStr('eastgate'));
  for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) {
    const x = 254 + i * 84, z = -164 - j * 84;
    const top = 0.2 + cityRise(x,z);
    const cc = { o, x, z, w: 70, d: 70, top, rng, life: mk(hashStr(`eastgate:life:${i},${j}`)), dens: j / 4, starterHome: j === 4 && i === 1 };
    A[MAP[j][i]](cc);
    LIFE[MAP[j][i]]?.(cc);
    o.lamp(x - 34, z - 34, top); o.lamp(x + 34, z + 34, top);
  }
  kingpinMissionHouse = o.rows.find(row => row.prefab === 'bld_house' && Math.abs(row.at[0] - 364) <= row.w / 2 && Math.abs(row.at[1] + 359) <= row.d / 2) || null;
  // Keep this one shell independent of the district instance batches.
  if (kingpinMissionHouse) Object.assign(kingpinMissionHouse,{kingpinTarget:true,selectable:true});
  for(const [i,color] of [[0,0x3a536b],[2,0xd7dce2],[3,0xb73424],[5,0x232326]]) {
    o.add({id:'eg/auto_park_'+i,prefab:'vehicle',model:'traffic',name:'TOYOTA CAMRY',at:[326+6*i,-410],y:cityRise(338,-416)+.29,
      ry:i%2?0:PI,body:color,coupe:false,validate:false});
  }
  o.add({ id: 'eg/starter_home', prefab: 'bld_cardboard_home', at: [STARTER_HOME.x, STARTER_HOME.z], y: STARTER_HOME.y, validate: false });
  o.add({ id: 'eg/factory_mustang', prefab: 'vehicle', model: 'mustang', name: '2023 FORD MUSTANG',
    at: [STARTER_HOME.x + 16, STARTER_HOME.z - 1.7], y: STARTER_HOME.y,
    ry: PI / 2, body: 0x1858b8, coupe: true, validate: false });
  o.add({ id: 'eg/starter_fire', prefab: 'prop_newspaper_fire', at: [STARTER_HOME.x + 4.1, STARTER_HOME.z + 2.1], y: STARTER_HOME.y, validate: false });
  o.add({ id: o.id('wt'), prefab: 'prop_water_tower', at: [196, -424], y: 0.02 + cityRise(196,-424), validate: false });
  o.add({ id: o.id('silo'), prefab: 'prop_silo', at: [206, -500], y: 0.02 + cityRise(206,-500), validate: false });
  o.add({ id: o.id('silo'), prefab: 'prop_silo', at: [206, -510], y: 0.02 + cityRise(206,-510), validate: false });
  addZone('EASTGATE', 176, 480, -580, -105, 2);
  const roads = [
    { id: 'rd/eg_grid', prefab: 'road_grid', at: [0, 0], top: 0.1, thick: 0.08, solid: false, tag: 'city_road', map: ['#475569', '#64748b'],
      ns: { at: [212, 296, 380, 464], w: 14, d: 420, c: -332 }, ew: { at: [-122, -206, -290, -374, -458, -542], w: 14, d: 252, c: 338 } },
    { id: 'rd/eg_link', prefab: 'road_ribbon', at: [0,0], pts: [[212,-122], [212,84]],
      halfW: 7, samples: 104, dy: .09, center: 0xfacc15 },
    ...[[-24,-24], [72,72], ...sunnyvaleCrossings].map(([west, east]) => ({
      id: 'rd/eg_cross_' + west, prefab: 'road_ribbon', at: [0,0],
      pts: [[120,west], [212,east]], halfW: 7, samples: 48, dy: .09, center: 0xfacc15
    }))
  ];
  return { rows: o.rows, roads };
}

// ----------------------------------------------------------------------------- LOS AURA
function buildPalmHeights(o, roads) {
  const { xs, zs, width } = palmHeights;
  const [west, , , east] = xs;
  const [south, , , campus, north, ridge] = zs;
  const surface = (x, z) => planHeight(x, z + LOS_AURA_DZ) + .085;
  const street = (id, ns, ew) => roads.push({
    id: 'rd/la_' + id, prefab: 'road_grid', top: .24, solid: false,
    graded: true, boulevard: true, tag: 'city_road', map: ['#475569', '#64748b'], ns, ew
  });
  const run = (at, start, end) => ({ at, w: width, c: (start + end) / 2, d: end - start });
  street('palm_heights', {
    ...run(xs, south, ridge),
    gaps: [
      { x: east, from: south, to: campus },
      ...xs.slice(1, -1).map(x => ({ x, from: campus, to: north }))
    ]
  }, run(zs, west, east));
  street('college_links', null, { ...run([838, north], east, -312), w: 15 });

  const rng = mk(hashStr('palm-heights'));
  const median = (a, b, fixed, ns) => {
    const length = b - a - width - 10;
    const mid = (a + b) / 2;
    const x = ns ? fixed : mid, z = ns ? mid : fixed;
    const y = surface(x, z);
    o.lot(x, z, ns ? 3.6 : length, ns ? length : 3.6, CONCRETE, y + .18, { h: .2 });
    o.lot(x, z, ns ? 3 : length - .6, ns ? length - .6 : 3, LAWN, y + .21, { surface: 'grass' });
    const count = Math.floor(length / 23);
    for (let i = 0; i < count; i++) {
      const p = mid + (i - (count - 1) / 2) * 23;
      o.prop('prop_palm', ns ? x : p, ns ? p : z, y + .21, rng() * 2 * PI);
    }
  };
  for (let j = 0; j < zs.length - 1; j++) {
    for (const x of xs) {
      if (x === east && zs[j] < campus) continue;
      if (zs[j] === campus && x !== west && x !== east) continue;
      if (zs[j] === campus && x === east) {
        median(campus, 838, x, true);
        median(838, north, x, true);
      } else median(zs[j], zs[j + 1], x, true);
    }
  }
  for (const z of zs) {
    for (let i = 1; i < xs.length; i++) median(xs[i - 1], xs[i], z, false);
  }

  for (let j = 0; j < zs.length - 1; j++) {
    if (zs[j] === campus) continue;
    for (let i = 1; i < xs.length; i++) {
      const x = (xs[i - 1] + xs[i]) / 2, z = (zs[j] + zs[j + 1]) / 2;
      const w = xs[i] - xs[i - 1] - width, d = zs[j + 1] - zs[j] - width;
      const top = surface(x, z) + .06;
      o.lot(x, z, w, d, SIDEWALK, top);
      o.lot(x, z, w - 5, d - 5, LAWN, top + .03, { surface: 'grass' });
      for (const side of [-1, 1]) {
        for (const offset of [-1, 1]) {
          const hx = x + offset * w / 4;
          const hz = z + side * (d / 2 - 21.5);
          const style = ['villa', 'modern', 'ranch'][(i + j + (side > 0) + (offset > 0)) % 3];
          o.bld('palm_house', hx, hz, top + .03, {
            style, w: 28, d: 19, ry: side > 0 ? 0 : PI, pool: rng() < .5,
            wall: pick(rng, [0xfff1dc, 0xd5c3aa, 0xf5f2ea, 0xd7dedb]),
            roof: pick(rng, style === 'villa' ? [0xb35432, 0x953c27] : [0x504b47, 0x36414d])
          });
          o.tree(hx - side * 13, hz + side * 15.5, top + .03, 'oak');
        }
        o.lamp(x - side * (w / 2 - 1.3), z + side * (d / 2 - 1.3), top);
      }
    }
  }

  const top = surface(-482, 875) + .06;
  o.lot(-482, 875, 264, 238, SIDEWALK, top);
  o.lot(-482, 875, 259, 233, LAWN, top + .03, { surface: 'grass' });
  o.bld('college_track', -548, 875, top + .03, { name: 'Los Aura College Athletics' });
  o.lot(-454, 875, 8, 232, PAVER, top + .05);
  o.lot(-402, 875, 96, 43, PAVER, top + .05);
  for (const side of [-1, 1]) {
    o.bld('college_hall', -407, 875 + side * 42, top + .05, {
      name: side > 0 ? 'Science Hall' : 'College Library', w: 76, d: 42, ry: side > 0 ? PI : 0, floors: side > 0 ? 3 : 2
    });
    o.lot(-407, 875 + side * 88, 82, 30, ASPHALT, top + .05, { lines: true });
    for (const x of [-481, -442, -372]) {
      for (const dz of [15, 68, 107]) o.tree(x, 875 + side * dz, top + .03, 'oak');
    }
  }
  o.bld('college_sign', -360, 889, top + .05, { ry: PI / 2 });
  addZone('PALM HEIGHTS', west, east, south, ridge, 2);
  addZone('LOS AURA COLLEGE', west, east, campus, north, 3);
}

function northEstates(o, roads, cfg, zone) {
  const { ax, az } = blockEdges(cfg);
  const grid = gridRoad('rd/la_' + cfg.seed, cfg);
  grid.ns.at = [ax[0], ax[3]];
  roads.push(grid);
  // Keep cross streets on the terrain's terraces. Wind between the lots.
  const bend = cfg.seed === 'nsub1' ? 1 : -1;
  for (const i of [1,2]) {
    const x = ax[i], mid = az[1], end = az[2] - 26;
    const pts = [[x,az[0]], [x+5*bend,az[0]+30], [x,mid],
      [x-5*bend,mid+22], [x,i===1 ? end : az[2]]];
    roads.push({ id: 'rd/la_'+cfg.seed+'_lane'+i, prefab:'road_ribbon', pts,
      samples:84, halfW:5, dy:.09, center:0xf8fafc });
    if (i===1) roads.push({ id:'rd/la_'+cfg.seed+'_court', prefab:'road_run',
      at:[x,end], w:10, d:2, top:.24+cityRise(x,end), thick:.08, solid:false, bulb:{r:10} });
  }
  zonedGrid(o, { ...cfg, road:24, zone:(i,j)=>zone(i,j)==='houses'?null:zone(i,j) });
  const rng = mk(hashStr(cfg.seed));
  for (let i=0;i<3;i++) for (let j=0;j<2;j++) {
    if (zone(i,j)!=='houses') continue;
    const left=ax[i]+(i===0?8:12), right=ax[i+1]-(i===2?8:12);
    const z=(az[j]+az[j+1])/2, d=az[j+1]-az[j]-16, side=j?1:-1;
    const y=.34+cityRise((left+right)/2,z), width=(right-left)/2;
    o.lot((left+right)/2,z,right-left,d,SIDEWALK,y);
    for (const s of [-1,1]) {
      const x=(left+right)/2+s*width/2, front=z+side*(d/2-1.6);
      const drive=15+Math.floor(rng()*5);
      o.lot(x,z,width-.5,d-1.5,LAWN,y+.03,{surface:'grass'});
      const manor=o.bld('bld_manor',x,front-side*drive,y+.03,{w:19,d:15,drive,
        rear:d-3.2-drive, span:width-.8, ry:side>0?0:PI,
        wall:pick(rng,[0xf1e4ca,0xe2d7c4,0xeceae1]), roof:pick(rng,[0x45454a,0x3c4956,0x584c47])});
      manor.gateId=o.bld('manor_gate',x,front,y+.03,{ry:side>0?0:PI}).id;
      for (const dx of [-1,1]) o.tree(x+dx*width*.28,front-side*(d-9),y+.03,'oak');
      o.lamp(x+width*.35,front+side,y);
    }
  }
}

function buildMetro(o, roads) {
  const rng = mk(hashStr('Los Aura streets'));
  const ground = (x,z) => planHeight(x,z+LOS_AURA_DZ);
  for (const [i,route] of metro.roads.entries()) {
    roads.push({
      id:'rd/la_hills_'+i, prefab:'road_ribbon', pts:route.pts, halfW:route.halfW,
      dy:.085, center:route.major ? 0xfacc15 : undefined, bulb:route.bulb ? {r:12} : undefined,
      name:route.major ? 'Los Aura Boulevard' : 'Residential street'
    });
    for(let j=9;j<route.pts.length-4;j+=17+Math.floor(rng()*10)) {
      const [x,z]=route.pts[j], a=route.pts[j-1], b=route.pts[j+1];
      const angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
      const offset=(route.halfW+1.2)*(rng()>.5 ? 1 : -1);
      const px=x+Math.sin(angle)*offset, pz=z-Math.cos(angle)*offset;
      o.lamp(px,pz,ground(px,pz)+.08);
    }
  }
  for(const site of metro.sites) {
    const {x,z,ry,w,d,kind}=site;
    const y=ground(x,z)+.18;
    if(kind==='tower') {
      const center=centers.find(c=>Math.hypot(c[0]-x,c[1]-z)<220);
      const floors=12+Math.floor(rng()*22);
      const style=pick(rng,['glass','ribbon','slab','pilaster','deco','brutalist','round']);
      const name=center[2]+' '+pick(rng,['PLAZA','CENTRE','TOWER','SQUARE','PARK'])+' '+Math.floor(x+3000);
      o.add({
        id:'la/tw_'+o.n++, prefab:'tower', at:[r1(x),r1(z)], baseY:y, noScale:true, validate:false, hillside:true,
        w:r1(w),d:r1(d),name,floors,style,
        frame:pick(rng,[0xe1dbcc,0x747b7c,0x343a42,0xb9a784]),
        glass:pick(rng,[0x416679,0x517890,0x316673,0x638493]),
        crown:pick(rng,['helipad','block','block','spire']),
        program:[[style==='slab'?'residential':'office',floors-2],['penthouse',1]]
      });
      continue;
    }
    if(kind==='apartments') {
      const style=pick(rng,['brick','stucco','concrete','glass']);
      o.bld('la_apartments',x,z,y,{
        w:r1(w),d:r1(d),ry,style,floors:3+Math.floor(rng()*7),hillside:true,
        wall:pick(rng,style==='brick'?WALLS_BRICK:WALLS_STUCCO)
      });
      continue;
    }
    const style=pick(rng,['villa','modern','ranch','craftsman','bungalow','split']);
    const roadY=ground(x+Math.sin(ry)*(d/2+site.setback),z+Math.cos(ry)*(d/2+site.setback));
    o.bld('la_home',x,z,y,{
      w:r1(w),d:r1(d),style,ry,approach:site.setback,drop:y-roadY,
      wall:pick(rng,HOUSE_PALETTE.walls),roof:pick(rng,style==='villa'?[0xb35432,0x953c27]:HOUSE_PALETTE.roofs)
    });
    const side=rng()<.5 ? 1 : -1;
    const tx=x+Math.cos(ry)*side*(w/2+2.7)+Math.sin(ry)*d*.3;
    const tz=z-Math.sin(ry)*side*(w/2+2.7)+Math.cos(ry)*d*.3;
    if (rng()<.46) o.prop('prop_palm',tx,tz,ground(tx,tz),rng()*PI);
    else o.tree(tx,tz,ground(tx,tz),'oak');
  }

  const grid = (name,xs,zs,skipWest=false,skipSouth=false) => {
    const run = (at,edges) => ({
      at, w:16, c:(edges[0]+edges.at(-1))/2, d:edges.at(-1)-edges[0]
    });
    roads.push({
      id:'rd/la_'+name, prefab:'road_grid', graded:true, top:.26, solid:false,
      tag:'city_road', map:['#475569','#64748b'],
      ns:run(skipWest?xs.slice(1):xs,zs), ew:run(skipSouth?zs.slice(1):zs,xs)
    });
    for (let i=1;i<xs.length;i++) for (let j=1;j<zs.length;j++) {
      const x=(xs[i-1]+xs[i])/2,z=(zs[j-1]+zs[j])/2;
      const w=xs[i]-xs[i-1]-16,d=zs[j]-zs[j-1]-16;
      const y=ground(x,z)+.18;
      o.lot(x,z,w,d,SIDEWALK,y-.03);
      o.lot(x,z,w-5,d-5,LAWN,y,{surface:'grass'});
      const count=Math.max(1,Math.floor(w/35));
      for(let n=0;n<count;n++) {
        const hx=x+(n+.5-count/2)*w/count;
        const side=rng()<.5?1:-1;
        o.bld('la_home',hx,z+side*(d/2-19),y,{
          w:Math.min(w/count-6,18+rng()*6),d:Math.min(d-10,13+rng()*4),ry:side>0?0:PI,
          style:pick(rng,['villa','modern','ranch','craftsman']),wall:pick(rng,HOUSE_PALETTE.walls),
          roof:pick(rng,HOUSE_PALETTE.roofs)
        });
      }
    }
  };
  grid('foothills',[-338,-242,-146,-50,64,178,268,358,450,542,634,726,814,910],[1006,1116],true,true);
  roads.push({id:'rd/la_college_avenue',prefab:'road_grid',graded:true,top:.26,solid:false,
    tag:'city_road', map:['#475569','#64748b'],ew:{at:[1116],c:286,d:1248,w:16}});
  grid('harbor', [814,910], [860,1006]);
  grid('east_port',[814,910],[424,494]);
  grid('airport_north',[450,506,610,700,814],[858,1006],true,true);
  grid('civic',[-60,64,132],[966,1006],true,true);
  grid('airport_west',[218,268,358,450,506],[752,838]);
  grid('port_edge',[758,796],[438,532,604,679,778,858],true);
  for (const [x,z,name] of centers) addZone(name, x-250,x+250,z-250,z+250,2);
  addZone('GREATER LOS AURA', -2930,1010,380,3080,1);
}

function losAura() {
  const o = new Out('la');
  const roads = [];
  const W = { x0: -312, z0: 456, nx: 2, nz: 5, px: 52, pz: 64, road: 15, xShift: [0, 6], zShift: frontageShifts.west, roadTop: 0.24, seed: 'wla' };
  const wz = [['houses', 'rowhouses'], ['rowhouses', 'midrise'], ['park', 'midrise'], ['houses', 'apartments'], ['houses', 'school']];
  zonedGrid(o, { ...W, zone: (i, j) => wz[j][i] });
  roads.push(gridRoad('rd/la_west', W));
  addZone('WEST LOS AURA', -345, -228, 420, 790, 2);

  const N = { x0: -84, z0: 708, nx: 5, nz: 1, px: 48, pz: 48, road: 14, roadTop: 0.24, seed: 'dtn' };
  zonedGrid(o, { ...N, zone: (i) => ['midrise', 'tower', 'plaza', 'tower', 'midrise'][i] });
  addZone('DOWNTOWN LOS AURA', -112, 130, 444, 740, 3);

  const S1 = { x0: -270, z0: 880, nx: 3, nz: 2, px: 84, pz: 84, road: 15, xShift: [0,0,12], zShift: frontageShifts.northWest, roadTop: 0.24, seed: 'nsub1' };
  northEstates(o, roads, S1, (i, j) => (j === 0 && i === 1 ? 'park' : j === 1 && i === 2 ? 'school' : 'houses'));
  const S2 = { x0: 230, z0: 880, nx: 3, nz: 2, px: 84, pz: 84, road: 15, xShift: [0,11,-4], zShift: frontageShifts.northEast, roadTop: 0.24, seed: 'nsub2' };
  northEstates(o, roads, S2, (i, j) => (j === 1 && i === 1 ? 'park' : 'houses'));
  addZone('NORTH LOS AURA', -330, -10, 810, 1010, 2); addZone('NORTH LOS AURA', 180, 490, 810, 1010, 2);

  const E = { x0: 548, z0: 480, nx: 3, nz: 5, px: 84, pz: 84, road: 17, xShift: [0,-8,7], zShift: [0,10,-2,-11,4], roadTop: 0.24, seed: 'port' };
  const ez = [['industrial', 'industrial', 'industrial'], ['industrial', 'bigbox', 'industrial'],
    ['industrial', 'industrial', 'lot'], ['strip', 'industrial', 'industrial'], ['apartments', 'apartments', 'bigbox']];
  zonedGrid(o, { ...E, zone: (i, j) => ez[j][i] });
  roads.push(gridRoad('rd/la_port', E));
  addZone('PORT OF LOS AURA', 500, 780, 430, 880, 2);
  buildPalmHeights(o, roads);
  buildMetro(o, roads);
  return { rows: o.rows, roads };
}

export function genCities() {
  addZone('SUNNYVALE BEACH', -126, 150, -72, 217, 3);
  addZone('SUNSET STRAND', 0, 132, 85, 155, 3);
  const sv = sunnyvaleSouth();
  const eg = eastgate();
  const la = losAura();
  return {
    ROADS: [...eg.roads, ...la.roads],
    PLACEMENTS: [...sv, ...sunnyvaleWest(), ...eg.rows, ...la.rows],
    DISTRICTS: [],
    // legacy filler removed: identical one-per-block houses and trees south of the civic core
    dropIf: (r) => (r.prefab === 'house_suburban' && r.id.startsWith('sv/')) || (r.id.startsWith('sv/') && r.prefab === 'prop_tree' && r.at && r.at[1] < -216),
    districtZs: { sunnyvale: (z) => z >= -192 }
  };
}

export { Out, A, mk, hashStr, pick, r1, zonedGrid, gridRoad, SIDEWALK, LAWN, ASPHALT, CONCRETE, PAVER };
