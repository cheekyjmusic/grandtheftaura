import { propPart } from '../propModels.js';
// =============================================================================
// worldObjects/streetLife.js — small street furniture that makes the city feel lived in.
//
// All DATA prefabs (parts + solids) -> batched into InstancedMeshes by worldkit, so hundreds of
// these cost a few draw calls. They are placed by worldGenCities.js (Out.prop) and are also the
// anchor points npcs.js uses to put people next to them (bus stop -> waiting passengers,
// food cart -> vendor + customers, camp -> homeless, ...). Keep the prefab ids in sync with
// STREET_LIFE_PREFABS in npcs.js.
//
// Small props use tier 'detail' so worldkit streams them in by distance only.
// =============================================================================
import { hydrantParts } from './hydrant.js';
import { plantSpray } from './foliage.js';
import { definePrefabs } from '../worldkit.js';

const b = (m, p, s, extra = {}) => ({ g: 'box', m, p, s, ...extra });
const small = (m, p, s, extra = {}) => b(m, p, s, { g:'trimBox', tier: 'detail', ...extra });
const cyl = (m, p, s, extra = {}) => ({ g: 'cyl', m, p, s, tier: 'detail', ...extra });
const GLASS = { hex: 0x9ed0f0, metalness: 0.1, roughness: 0.08, transparent: true, opacity: 0.28, depthWrite: false, glass: true, envMapIntensity: 1.5 };
const AD = { hex: 0xfefefe, emissive: 0xffe9b8, emissiveIntensity: 1.0, roughness: 0.5 };
const hash01 = (n) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const solidBox = (x0, x1, y0, y1, z0, z1, tag = 'prop', climb = true) => ({ b: [x0, x1, y0, y1, z0, z1], tag, climb });
const P = (fp, params = ['at', 'ry', 'y', 's', 'color']) => ({ kind: 'prop', validate: false, params, footprint: fp });

const prop_trashcan = {
  ...P([0.7, 0.7]),
  build(ctx) {
    const model = propPart('trashcan');
    const c = ctx.color ?? 0x3d4a3f;
    return {
      parts: model ? [{ ...model, tier: 'detail' }] : [cyl(c, [0, 0.45, 0], [0.55, 0.9, 0.55], { cast: true }), cyl(0x2b332c, [0, 0.93, 0], [0.62, 0.08, 0.62]),
        small(0x1b1b1b, [0, 0.7, 0.28], [0.3, 0.06, 0.02])],
      solids: [solidBox(-0.3, 0.3, 0, 0.95, -0.3, 0.3, 'prop', true)]
    };
  }
};

const prop_newsbox = {
  ...P([0.7, 0.6]),
  build(ctx) {
    const model = propPart('newspaper_box');
    const c = ctx.color ?? [0xb91c1c, 0x1d4ed8, 0xca8a04][Math.floor(hash01((ctx.at?.[0] || 0) * 3.1 + (ctx.at?.[1] || 0)) * 3)];
    return {
      parts: model ? [{ ...model, tier: 'detail' }] : [small(c, [0, 0.55, 0], [0.5, 1.0, 0.42], { cast: true }), small(0xe5e7eb, [0, 0.8, 0.215], [0.36, 0.3, 0.012]),
        small(0x111827, [0, 0.45, 0.215], [0.3, 0.2, 0.012]), small(0x374151, [0, 0.03, 0], [0.54, 0.06, 0.46])],
      solids: [solidBox(-0.26, 0.26, 0, 1.05, -0.22, 0.22)]
    };
  }
};

const prop_busstop = {
  ...P([4.0, 2.0], ['at', 'ry', 'y', 's', 'color', 'route']),
  build(ctx) {
    const c = ctx.color ?? 0x2563eb;
    return {
      parts: [
        b(0x374151, [0, 2.55, -0.2], [3.4, 0.1, 1.5], { cast: true }),                       // roof
        b(c, [0, 2.65, -0.2], [3.5, 0.06, 1.6]),
        b(0x374151, [-1.6, 1.25, -0.8], [0.08, 2.5, 0.08]), b(0x374151, [1.6, 1.25, -0.8], [0.08, 2.5, 0.08]),
        b(GLASS, [0, 1.3, -0.84], [3.1, 2.1, 0.04]),                                          // back glass
        b(GLASS, [-1.62, 1.3, -0.2], [0.04, 2.1, 1.3]),                                       // side glass
        b(AD, [1.2, 1.35, -0.8], [0.95, 1.6, 0.06]),                                          // lit advert
        b(0x1f2937, [1.2, 2.2, -0.76], [1.0, 0.1, 0.05]),
        small({hex:0x6b4a2f,texType:'wood'}, [-0.2, 0.5, -0.55], [2.2, 0.07, 0.5]),             // bench
        small(0x374151, [-1.1, 0.25, -0.55], [0.07, 0.5, 0.45]), small(0x374151, [0.7, 0.25, -0.55], [0.07, 0.5, 0.45]),
        b(0x6b7280, [1.95, 1.7, 0.7], [0.07, 3.4, 0.07]),                                     // stop pole
        b(c, [1.95, 3.2, 0.7], [0.5, 0.5, 0.05]), b(0xf8fafc, [1.95, 3.2, 0.73], [0.34, 0.34, 0.01]),
        small(0x2f3a30, [1.55, 0.45, -0.3], [0.5, 0.9, 0.5])
      ],
      solids: [solidBox(-1.7, 1.7, 0, 2.6, -0.9, -0.78, 'prop', false), solidBox(-1.3, 0.9, 0, 0.55, -0.8, -0.3, 'prop', true)]
    };
  }
};

const prop_cafe_set = {
  ...P([2.4, 2.4]),
  build(ctx) {
    const umb = ctx.color ?? [0xdc2626, 0x16a34a, 0x2563eb, 0xf59e0b][Math.floor(hash01((ctx.at?.[0] || 0) * 1.7 + (ctx.at?.[1] || 0) * 2.3) * 4)];
    const parts = [
      small(0x2f2a26, [0, 0.73, 0], [0.8, 0.05, 0.8], { cast: true }), small(0x444444, [0, 0.36, 0], [0.07, 0.72, 0.07]),
      small(0x444444, [0, 0.02, 0], [0.5, 0.04, 0.5]),
      small(0xe9e4d6, [0.1, 0.8, 0.05], [0.14, 0.12, 0.14]),
      { g: 'pyr', m: umb, p: [0, 2.55, 0], s: [2.5, 0.55, 2.5], tier: 'detail', cast: true },
      small(0xd4d4d8, [0, 1.35, 0], [0.05, 2.7, 0.05])
    ];
    for (const [cx, cz] of [[-0.75, 0], [0.75, 0], [0, -0.75], [0, 0.75]]) {
      parts.push(small(0x1f2937, [cx, 0.45, cz], [0.4, 0.05, 0.4]), small(0x1f2937, [cx * 1.12, 0.75, cz * 1.12], [cz === 0 ? 0.04 : 0.4, 0.5, cz === 0 ? 0.4 : 0.04]));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(small(0x374151, [cx + sx * 0.16, 0.22, cz + sz * 0.16], [0.03, 0.44, 0.03]));
    }
    return { parts, solids: [solidBox(-0.42, 0.42, 0, 0.78, -0.42, 0.42)] };
  }
};

const prop_market_stall = {
  ...P([3.4, 2.4]),
  build(ctx) {
    const c1 = ctx.color ?? [0xdc2626, 0x16a34a, 0x2563eb, 0xf59e0b][Math.floor(hash01((ctx.at?.[0] || 0) * 2.9 + (ctx.at?.[1] || 0) * 1.1) * 4)];
    const parts = [];
    for (const sx of [-1.5, 1.5]) { parts.push(b(0x6b4a2f, [sx, 1.2, -0.9], [0.09, 2.4, 0.09], { cast: true })); parts.push(b(0x6b4a2f, [sx, 1.0, 0.9], [0.09, 2.0, 0.09], { cast: true })); }
    for (let i = 0; i < 7; i++) parts.push(b(i % 2 ? 0xf8fafc : c1, [-1.5 + i * 0.5, 2.3 - 0.0, 0], [0.5, 0.06, 2.1], { r: [0.22, 0, 0], cast: true }));
    parts.push(b(0x8a5a37, [0, 0.8, 0.2], [3.0, 0.08, 0.9], { cast: true }), b(0x6b4a2f, [0, 0.38, 0.2], [2.8, 0.76, 0.8]));
    const fruit = [0xdc2626, 0xf59e0b, 0x84cc16, 0xea580c, 0x65a30d, 0xfacc15];
    for (let i = 0; i < 6; i++) {
      parts.push(small(0xb8935a, [-1.2 + i * 0.48, 0.9, 0.2], [0.42, 0.14, 0.7]));
      parts.push(small(fruit[(i + Math.floor(hash01((ctx.at?.[0] || 0) + i) * 6)) % 6], [-1.2 + i * 0.48, 1.0, 0.2], [0.34, 0.1, 0.6]));
    }
    parts.push(small(0xf8fafc, [0, 1.8, -0.88], [1.6, 0.35, 0.03]), small(0x111827, [0, 1.8, -0.86], [1.5, 0.28, 0.01]));
    return { parts, solids: [solidBox(-1.55, 1.55, 0, 1.05, -0.25, 0.65)] };
  }
};

const prop_food_cart = {
  ...P([2.8, 2.4]),
  build(ctx) {
    const c = ctx.color ?? [0xdc2626, 0xf59e0b, 0x0ea5e9, 0x16a34a][Math.floor(hash01((ctx.at?.[0] || 0) * 0.7 + (ctx.at?.[1] || 0) * 1.9) * 4)];
    return {
      parts: [
        b(0xd1d5db, [0, 0.75, 0], [1.9, 0.95, 0.95], { cast: true }),
        b(c, [0, 1.12, 0.49], [1.9, 0.2, 0.04]),
        b(0x9ca3af, [0, 1.26, 0], [1.96, 0.05, 1.0]),
        b(0x111827, [-0.5, 1.32, 0.05], [0.5, 0.1, 0.4]),                                   // grill
        b(0x6b7280, [0.55, 1.4, -0.1], [0.3, 0.3, 0.3]),
        b(AD, [0, 0.95, 0.51], [1.2, 0.3, 0.02]),                                           // lit menu
        { g: 'cyl', m: 0x111827, p: [-0.75, 0.28, 0.5], s: [0.55, 0.12, 0.55], r: [0, 0, Math.PI / 2], tier: 'detail' },
        { g: 'cyl', m: 0x111827, p: [0.75, 0.28, 0.5], s: [0.55, 0.12, 0.55], r: [0, 0, Math.PI / 2], tier: 'detail' },
        b(0xd4d4d8, [0.7, 1.35, -0.3], [0.04, 1.3, 0.04]),
        { g: 'pyr', m: c, p: [0.7, 2.3, -0.3], s: [2.4, 0.5, 2.4], cast: true },
        small(0x6b4a2f, [-1.35, 0.3, 0.2], [0.5, 0.6, 0.5]),
        small(0xe5e7eb, [1.2, 0.35, 0.65], [0.4, 0.7, 0.4])
      ],
      solids: [solidBox(-1.0, 1.0, 0, 1.3, -0.5, 0.5, 'prop', true)]
    };
  }
};

const prop_camp = {
  ...P([4.5, 4.0], ['at', 'ry', 'y', 's', 'color', 'tentColor']),
  build(ctx) {
    const tc = ctx.tentColor ?? [0x2f4f6f, 0x6b5b2f, 0x3f5f3f, 0x7a3a2a][Math.floor(hash01((ctx.at?.[0] || 0) * 1.3 + (ctx.at?.[1] || 0) * 2.1) * 4)];
    const models = [propPart('homeless_tent', tc), ...['sleeping_bag', 'shopping_cart', 'fire_barrel', 'discarded_cardboard', 'camp_supplies'].map(name => propPart(name))];
    const props = [
        { g: 'prism', m: tc, p: [-0.7, 0.7, -0.5], s: [2.1, 1.4, 2.4], cast: true },
        b(0x1f2937, [-0.7, 0.35, 0.72], [0.9, 0.7, 0.04]),                                  // door flap shadow
        small(0x4b5563, [-2.0, 0.04, -0.4], [0.9, 0.08, 1.7]),                              // tarp
        small(0xa16207, [-2.1, 0.12, -0.3], [0.7, 0.1, 1.5]),                               // sleeping bag
        small(0xb89b72, [0.9, 0.03, 0.6], [1.4, 0.05, 1.0]), small(0xa88a62, [1.1, 0.07, 0.4], [1.2, 0.04, 0.9]),   // cardboard
        // shopping cart
        small(0x9ca3af, [1.2, 0.55, -1.1], [0.55, 0.05, 0.9]), small(0x9ca3af, [1.2, 0.95, -1.1], [0.55, 0.04, 0.9]),
        small(0x9ca3af, [0.94, 0.75, -1.1], [0.03, 0.8, 0.9]), small(0x9ca3af, [1.46, 0.75, -1.1], [0.03, 0.8, 0.9]),
        small(0x9ca3af, [1.2, 0.75, -0.66], [0.55, 0.8, 0.03]), small(0x9ca3af, [1.2, 0.75, -1.54], [0.55, 0.8, 0.03]),
        small(0x2f3a4f, [1.2, 0.75, -1.1], [0.45, 0.3, 0.7]),                               // bagged belongings
        small(0x111827, [1.2, 0.12, -0.7], [0.5, 0.08, 0.08]),
        // fire barrel (embers glow)
        { g: 'cyl', m: 0x6b3a22, p: [1.6, 0.45, 1.2], s: [0.6, 0.9, 0.6], cast: true, tier: 'detail' },
        { g: 'cyl', m: { hex: 0xff7a1a, emissive: 0xff5a00, emissiveIntensity: 2.2, roughness: 0.8 }, p: [1.6, 0.9, 1.2], s: [0.5, 0.05, 0.5], tier: 'detail' },
        small(0x4a2f1e, [-0.2, 0.2, 1.1], [0.4, 0.4, 0.4]),                                 // crate seat
        small(0x15803d, [0.4, 0.12, 1.4], [0.1, 0.24, 0.1]), small(0x92400e, [0.55, 0.12, 1.5], [0.1, 0.24, 0.1])  // bottles
      ];
    return {
      parts: models.every(Boolean) ? models.map(model => ({ ...model, tier: 'detail' })) : props,
      solids: [solidBox(-1.7, 0.3, 0, 1.3, -1.7, 0.7, 'prop', true), solidBox(1.3, 1.9, 0, 0.95, 0.9, 1.5, 'prop', true), solidBox(0.9, 1.5, 0, 1.0, -1.45, -0.75, 'prop', true)]
    };
  }
};

const prop_hydrant_s = {
  ...P([0.6, 0.6]),
  build() {
    return { parts: hydrantParts(), solids: [solidBox(-0.22, 0.22, 0, 0.85, -0.22, 0.22)] };
  }
};

const prop_planter = {
  ...P([2.0, 0.9]),
  build(ctx) {

    const parts = [small(0x9ca3af, [0, 0.3, 0], [1.6, 0.6, 0.6], { cast: true }), small(0x3a2a1c, [0, 0.61, 0], [1.5, 0.04, 0.5])];
    for (let i=0;i<3;i++) plantSpray(parts,(i-1)*.5,.625,0,.64+(i%2)*.2,i,'detail');
    return { parts, solids: [solidBox(-0.8, 0.8, 0, 0.62, -0.3, 0.3)] };
  }
};

const prop_bikerack = {
  ...P([2.4, 1.2]),
  build(ctx) {
    const parts = [], cols = [0xdc2626, 0x2563eb, 0x16a34a, 0x111827];
    for (let i = 0; i < 4; i++) {
      const x = -0.9 + i * 0.6;
      parts.push(small(0x6b7280, [x, 0.4, 0], [0.04, 0.8, 0.04]), small(0x6b7280, [x, 0.8, 0], [0.04, 0.04, 0.5]));
      if (hash01((ctx.at?.[0] || 0) * 1.1 + i) > 0.45) {   // a parked bike
        const c = cols[Math.floor(hash01((ctx.at?.[1] || 0) + i * 3.3) * 4)];
        parts.push(small(c, [x + 0.15, 0.62, 0], [0.04, 0.04, 0.9], { r: [0, 0, 0.0] }), small(0x111827, [x + 0.15, 0.33, 0.4], [0.05, 0.66, 0.05]),
          small(0x111827, [x + 0.15, 0.33, -0.4], [0.05, 0.66, 0.05]), small(0x111827, [x + 0.15, 0.92, -0.38], [0.4, 0.04, 0.04]));
      }
    }
    parts.push(small(0x6b7280, [0, 0.03, 0], [2.4, 0.06, 0.1]));
    return { parts, solids: [] };
  }
};

const prop_barrier = {
  ...P([3.2, 1.0]),
  build() {
    const barrier = propPart('road_barrier'), cone = propPart('traffic_cone');
    if (barrier && cone) return { parts: [{ ...barrier, tier: 'detail' }, ...[-2.2, 2.2].map(x => ({ ...cone, p: [x, 0, 0.3], tier: 'detail' }))], solids: [solidBox(-1.5, 1.5, 0, 0.95, -0.2, 0.2, 'prop', false)] };
    const parts = [];
    for (let i = 0; i < 6; i++) parts.push(small(i % 2 ? 0xf8fafc : 0xea580c, [-1.25 + i * 0.5, 0.8, 0], [0.5, 0.24, 0.06]));
    for (const sx of [-1.4, 1.4]) parts.push(small(0x374151, [sx, 0.45, 0], [0.07, 0.9, 0.5]));
    parts.push(small({ hex: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.8 }, [-1.4, 1.0, 0], [0.18, 0.14, 0.18]));
    for (const cx of [-2.2, 2.2]) parts.push({ g: 'cone', m: 0xf97316, p: [cx, 0.35, 0.3], s: [0.4, 0.7, 0.4], tier: 'detail' }, small(0xf8fafc, [cx, 0.38, 0.3], [0.3, 0.1, 0.3]));
    return { parts, solids: [solidBox(-1.5, 1.5, 0, 0.95, -0.2, 0.2, 'prop', false)] };
  }
};

const prop_vending = {
  ...P([1.0, 0.9]),
  build(ctx) {
    const c = ctx.color ?? [0xdc2626, 0x2563eb, 0x16a34a][Math.floor(hash01((ctx.at?.[0] || 0) * 2.3 + (ctx.at?.[1] || 0)) * 3)];
    return {
      parts: [small(c, [0, 0.95, 0], [0.9, 1.9, 0.78], { cast: true }),
        small(AD, [-0.08, 1.15, 0.4], [0.62, 1.1, 0.02]), small(0x111827, [0.32, 1.2, 0.4], [0.16, 0.5, 0.03]),
        small(0x111827, [0, 0.3, 0.4], [0.5, 0.18, 0.03])],
      solids: [solidBox(-0.46, 0.46, 0, 1.92, -0.4, 0.4, 'prop', false)]
    };
  }
};

const prop_phonebooth = {
  ...P([1.2, 1.2]),
  build() {
    const parts = [];
    for (const sx of [-0.45, 0.45]) for (const sz of [-0.45, 0.45]) parts.push(b(0xb91c1c, [sx, 1.1, sz], [0.07, 2.2, 0.07], { cast: true }));
    parts.push(b(0xb91c1c, [0, 2.25, 0], [1.06, 0.12, 1.06], { cast: true }), b(0xb91c1c, [0, 0.05, 0], [1.06, 0.1, 1.06]));
    for (const [px, pz, sx, sz] of [[0, -0.47, 0.9, 0.03], [-0.47, 0, 0.03, 0.9], [0.47, 0, 0.03, 0.9]]) parts.push(b(GLASS, [px, 1.15, pz], [sx, 2.0, sz]));
    parts.push(small(0x15171c, [0, 1.35, -0.4], [0.3, 0.4, 0.12]), small(AD, [0, 2.25, 0.54], [0.8, 0.14, 0.02]));
    return { parts, solids: [solidBox(-0.55, 0.55, 0, 2.3, -0.55, -0.4, 'prop', false), solidBox(-0.55, -0.4, 0, 2.3, -0.55, 0.55, 'prop', false), solidBox(0.4, 0.55, 0, 2.3, -0.55, 0.55, 'prop', false)] };
  }
};

const prop_picnic = {
  ...P([2.4, 2.0]),
  build() {
    const parts = [small(0x8a5a37, [0, 0.76, 0], [1.9, 0.07, 0.8], { cast: true })];
    for (const sz of [-1, 1]) parts.push(small(0x8a5a37, [0, 0.45, sz * 0.7], [1.9, 0.06, 0.28]));
    for (const sx of [-0.7, 0.7]) parts.push(small(0x4a2f1e, [sx, 0.38, 0], [0.07, 0.76, 1.5], { r: [0, 0, 0] }));
    return { parts, solids: [solidBox(-0.95, 0.95, 0, 0.8, -0.4, 0.4)] };
  }
};

const prop_graffiti_wall = {
  ...P([5.0, 0.6], ['at', 'ry', 'y', 's', 'color', 'seed']),
  build(ctx) {
    const model = propPart('graffiti_wall');
    if (model) return { parts: [{ ...model, tier: 'detail' }], solids: [solidBox(-2.5, 2.5, 0, 2.6, -0.15, 0.15, 'prop', false)] };
    const sd = ctx.seed ?? hash01((ctx.at?.[0] || 0) * 0.9 + (ctx.at?.[1] || 0) * 1.4) * 50;
    const parts = [b({ hex: 0x8a8f96, texType: 'concrete', repeatX: 2, repeatY: 1, roughness: 0.95, wallDetail: true }, [0, 1.3, 0], [5.0, 2.6, 0.3], { cast: true })];
    const pal = [0xef4444, 0xfacc15, 0x22d3ee, 0xa855f7, 0x22c55e, 0xf97316, 0xf472b6, 0x111827];
    for (let i = 0; i < 9; i++) {
      const w = 0.4 + hash01(sd + i * 1.3) * 1.2, h = 0.3 + hash01(sd + i * 2.7) * 0.9;
      const x = -2.2 + hash01(sd + i * 4.1) * 4.4, y = 0.4 + hash01(sd + i * 5.9) * 1.8;
      parts.push(small(pal[Math.floor(hash01(sd + i * 7.7) * pal.length)], [x, y, 0.158], [w, h, 0.012]));
    }
    parts.push(small(0xf8fafc, [0, 1.9, 0.165], [2.2, 0.3, 0.008]));
    return { parts, solids: [solidBox(-2.5, 2.5, 0, 2.6, -0.15, 0.15, 'prop', false)] };
  }
};

const prop_parkmeter = {
  ...P([0.5, 0.5]),
  build() {
    return { parts: [small(0x4b5563, [0, 0.6, 0], [0.07, 1.2, 0.07]), small(0x1f2937, [0, 1.3, 0], [0.22, 0.3, 0.12]), small(0x7dd3fc, [0, 1.35, 0.065], [0.14, 0.1, 0.01])], solids: [solidBox(-0.1, 0.1, 0, 1.45, -0.1, 0.1, 'prop', false)] };
  }
};

const prop_crate_stack = {
  ...P([2.0, 1.6]),
  build(ctx) {
    const n = hash01((ctx.at?.[0] || 0) * 1.9 + (ctx.at?.[1] || 0));
    const stack = propPart('crate_stack'), top = propPart('crate_top');
    if (stack && top) return { parts: [ { ...stack, tier: 'detail' }, ...(n > 0.4 ? [{ ...top, tier: 'detail' }] : []) ], solids: [solidBox(-0.8, 0.9, 0, 1.1 + (n > 0.4 ? 0.6 : 0), -0.6, 0.6)] };
    const parts = [small(0x8a6a44, [0, 0.1, 0], [1.4, 0.12, 1.2])];
    parts.push(small(0xb8935a, [-0.35, 0.65, 0], [0.8, 0.9, 0.9], { cast: true }), small(0xa5814a, [0.5, 0.45, 0.1], [0.7, 0.7, 0.7], { cast: true }));
    if (n > 0.4) parts.push(small(0x9a7a44, [-0.2, 1.4, 0], [0.7, 0.6, 0.7], { cast: true }));
    return { parts, solids: [solidBox(-0.8, 0.9, 0, 1.0 + (n > 0.4 ? 0.7 : 0), -0.6, 0.6)] };
  }
};

definePrefabs({
  prop_trashcan, prop_hydrant_s, prop_newsbox, prop_busstop, prop_cafe_set, prop_market_stall, prop_food_cart, prop_camp,
  prop_planter, prop_bikerack, prop_barrier, prop_vending, prop_phonebooth, prop_picnic,
  prop_graffiti_wall, prop_parkmeter, prop_crate_stack
});
