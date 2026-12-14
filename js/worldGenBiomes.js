// =============================================================================
// worldGenBiomes.js — desert, jungle and Japan: settlements, roads, landmarks, scatters.
//
// Every settlement sits on a terrain "pad" declared in worldPlan.js (so the ground is
// flat where buildings stand) and hangs off a road that follows the land. Placement
// logic is the same everywhere: pick the road, put the buildings on its frontage, push
// utilities behind, and leave the rest to the scatters.
// =============================================================================
import PLAN, { addZone, planHeight as H, jungleRiverX, FUJI } from './worldPlan.js';
import { Out, A, mk, hashStr, pick, r1, zonedGrid, gridRoad, SIDEWALK, LAWN, ASPHALT, CONCRETE, PAVER } from './worldGenCities.js';

const PI = Math.PI;
const snap = (a) => Math.round(a / (PI / 2)) * (PI / 2);
const ADOBE = [0xd5a874, 0xc99a66, 0xe0b98a, 0xbd8a5a, 0xdcc197];
const TILE_ROOFS = [0x3a4048, 0x2f3640, 0x4a4f57, 0x5a4a44];
const J_WALLS = [0xf1ece0, 0xe4dccb, 0xd9d2c0, 0xc9bfa8, 0xebe7df];

const ribbon = (id, pts, o = {}) => ({
  id, prefab: 'road_ribbon', at: [0, 0], pts, halfW: o.halfW ?? 5, dy: o.dy ?? 0.1, samples: o.samples ?? Math.max(24, pts.length * 14),
  uvScale: 8, color: o.color ?? 0x2f353e, center: o.center, name: o.name
});

/** Houses lined up on both sides of a straight street segment. axis: 'x' (street runs along x) or 'z'. */
function frontage(o, { x, z, axis, len, gap, off, rng, mk: make, sideSkip = 0 }) {
  const n = Math.floor(len / gap);
  for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
    if (rng() < sideSkip) continue;
    const t = (i - (n - 1) / 2) * gap + (rng() - 0.5) * 2;
    const px = axis === 'x' ? x + t : x + side * off, pz = axis === 'x' ? z + side * off : z + t;
    // front faces the street: street is at the centre line
    const ry = axis === 'x' ? (side > 0 ? PI : 0) : (side > 0 ? -PI / 2 : PI / 2);
    make(px, pz, ry, i, side);
  }
}

// =============================================================================== DESERT
function desert() {
  const o = new Out('de');
  const rng = mk(hashStr('desert'));
  const roads = [];
  const g = (x, z) => Math.max(0.02, H(x, z));

  roads.push(ribbon('rd/dz_route40', [[358, 40], [430, 42], [520, 50], [610, 58], [700, 78], [760, 90], [830, 76], [900, 50]], { halfW: 5.8, center: 0xe9c33a, name: 'Route 40' }));
  roads.push(ribbon('rd/dz_dustbowl', [[440, -96], [520, -118], [590, -170], [630, -230], [645, -290], [690, -350], [720, -430], [706, -520]], { halfW: 5.4, center: 0xe9c33a, name: 'Dustbowl Road' }));
  roads.push(ribbon('rd/dz_solar', [[470, -440], [505, -440], [545, -438], [610, -440]], { halfW: 4.2, name: 'Solar Flats Spur' }));
  roads.push(ribbon('rd/dz_oil', [[648, -246], [700, -214], [750, -180], [800, -150]], { halfW: 4.2, color: 0x4a4540, name: 'Oil Field Road' }));
  roads.push(ribbon('rd/dz_wind', [[520, 52], [540, 140], [560, 215], [640, 236], [760, 238], [880, 214]], { halfW: 4.2, color: 0x4a4540, name: 'Ridge Road' }));
  roads.push(ribbon('rd/dz_loop', [[762, 88], [750, 10], [732, -80], [700, -170], [664, -232]], { halfW: 4.8, center: 0xe9c33a, name: 'Desert Loop' }));
  // oil-field service ring
  const ring = []; for (let a = 0; a < 12; a++) { const t = (a / 12) * PI * 2; ring.push([r1(810 + Math.cos(t) * 62), r1(-150 + Math.sin(t) * 62)]); } ring.push(ring[0]);
  roads.push(ribbon('rd/dz_oilring', ring, { halfW: 3.2, color: 0x4a4540, name: 'Oil Field Ring' }));

  // ---- Redrock Junction: highway town on Route 40 -------------------------------------------
  frontage(o, { x: 424, z: 42, axis: 'x', len: 110, gap: 17, off: 15, rng, sideSkip: 0.15, mk: (px, pz, ry) => {
    o.bld('bld_adobe', px, pz, 0.02, { w: r1(8 + rng() * 3), d: r1(7 + rng() * 3), floors: rng() < 0.2 ? 2 : 1, wall: pick(rng, ADOBE), ry });
  } });
  o.bld('bld_strip', 404, 74, 0.02, { w: 30, d: 12, wall: 0xd9b88a, ry: PI });   // motel
  o.add({ id: o.id('gas'), prefab: 'gas_station', at: [466, 62], yaw: PI, name: 'ROUTE 40 FUEL', martColor: 0xf5e6cc, roofColor: 0x9a3412, canopyColor: 0xdc2626, pumps: 3, validate: false });
  o.add({ id: o.id('wt'), prefab: 'prop_water_tower', at: [396, 18], y: 0.02, validate: false });
  addZone('REDROCK JUNCTION', 372, 480, 14, 82, 3);

  // ---- Mirage Springs: an oasis town ------------------------------------------------------------
  o.lot(760, 118, 46, 34, 0x4aa3c8, g(760, 118) + 0.03, { solid: false });                         // spring-fed pond
  o.lot(760, 118, 56, 44, 0x6f9a52, g(760, 118) + 0.01);
  for (let i = 0; i < 16; i++) { const a = i / 16 * PI * 2; o.add({ id: o.id('palm'), prefab: 'prop_palm', at: [r1(760 + Math.cos(a) * 29), r1(118 + Math.sin(a) * 23)], y: g(760, 118), s: 1.1, validate: false }); }
  frontage(o, { x: 760, z: 90, axis: 'x', len: 130, gap: 17, off: 14, rng, sideSkip: 0.1, mk: (px, pz, ry, i, side) => {
    if (side > 0 && Math.abs(px - 760) < 36) return;               // keep the pond side open
    o.bld('bld_adobe', px, pz, g(px, pz), { w: r1(8 + rng() * 3), d: r1(7 + rng() * 2), floors: rng() < 0.3 ? 2 : 1, wall: pick(rng, ADOBE), ry });
  } });
  o.bld('bld_adobe', 790, 74, g(790, 74), { w: 14, d: 11, floors: 2, wall: 0xf0e4cd, ry: 0 });      // chapel
  addZone('MIRAGE SPRINGS', 700, 830, 55, 150, 3);

  // ---- Dustbowl: abandoned mining town + mine --------------------------------------------------
  frontage(o, { x: 645, z: -255, axis: 'z', len: 120, gap: 16, off: 14, rng, sideSkip: 0.25, mk: (px, pz, ry) => {
    o.bld('bld_adobe', px, pz, g(px, pz), { w: r1(8 + rng() * 3), d: r1(8 + rng() * 2), floors: 1, wall: pick(rng, [0xb08a5c, 0xa57b4f, 0x9a7048]), ry });
  } });
  o.add({ id: o.id('saloon'), prefab: 'house_walkin', at: [661, -228], w: 12, d: 9, wall: 0x8a5a3a, roof: 0x4a2f1f, name: 'DUSTBOWL SALOON', baseY: g(661, -228), validate: false });
  o.add({ id: o.id('wt'), prefab: 'prop_water_tower', at: [676, -290], y: g(676, -290), validate: false });
  o.bld('bld_warehouse', 712, -352, g(712, -352), { w: 26, d: 16, h: 9, wall: 0x7d6b55, doors: 2, ry: PI });   // mine works
  o.add({ id: o.id('silo'), prefab: 'prop_silo', at: [740, -356], y: g(740, -356), color: 0x8c7a62, validate: false });
  addZone('DUSTBOWL', 585, 720, -330, -190, 3); addZone('DUSTBOWL MINE', 680, 760, -380, -320, 3);

  // ---- Solar Flats --------------------------------------------------------------------------------
  for (let j = 0; j < 7; j++) for (let i = 0; i < 3; i++) {
    const x = 510 + i * 42, z = -394 - j * 13;
    o.add({ id: o.id('solar'), prefab: 'prop_solar_row', at: [x, z], n: 11, y: g(x, z), validate: false });
  }
  o.bld('bld_warehouse', 590, -420, g(590, -420), { w: 18, d: 12, h: 6, wall: 0xdfe3e6, doors: 1, ry: 0 });
  addZone('SOLAR FLATS', 480, 640, -500, -380, 3);

  // ---- Oil field -------------------------------------------------------------------------------------
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * PI * 2 + rng() * 0.3, r = 38 + (i % 3) * 26 + rng() * 10;
    const x = 810 + Math.cos(a) * r, z = -150 + Math.sin(a) * r;
    o.add({ id: o.id('pump'), prefab: 'prop_pumpjack', at: [r1(x), r1(z)], y: g(x, z), ry: rng() < 0.5 ? 0 : PI / 2, validate: false });
  }
  for (let i = 0; i < 4; i++) o.add({ id: o.id('tank'), prefab: 'prop_silo', at: [r1(798 + (i % 2) * 14), r1(-160 + Math.floor(i / 2) * 14)], y: g(800, -150), color: 0xcbd5e1, validate: false });
  addZone('REDROCK OIL FIELD', 715, 905, -245, -55, 3);

  // ---- Wind farm along the ridge road ------------------------------------------------------------
  for (let i = 0; i < 9; i++) { const x = 560 + i * 38, z = 255 + Math.sin(i * 1.3) * 14; o.add({ id: o.id('turb'), prefab: 'prop_wind_turbine', at: [x, r1(z)], y: g(x, z), ry: 0, validate: false }); }
  addZone('ALTAMONT RIDGE WIND FARM', 520, 900, 200, 300, 3);

  // ---- Dry lake ---------------------------------------------------------------------------------------
  o.lot(700, -540, 210, 120, 0xe9e4d4, g(700, -540) + 0.03, { solid: false });
  o.lot(700, -540, 190, 8, 0xcfc8b0, g(700, -540) + 0.05);          // land-speed strip
  addZone('MIRAGE DRY LAKE', 590, 810, -610, -470, 3);

  // ---- Scatter: cacti, boulders, desert brush ---------------------------------------------------------
  const avoid = [
    { bounds: [372, 14, 480, 82], r: 6 }, { bounds: [700, 55, 830, 150], r: 8 }, { bounds: [585, -330, 720, -190], r: 6 },
    { bounds: [480, -500, 640, -380], r: 6 }, { bounds: [715, -245, 905, -55], r: 6 }, { bounds: [590, -610, 810, -470], r: 4 },
    { bounds: [680, -380, 760, -320], r: 6 }, { bounds: [176, -580, 480, -105], r: 0 }, { bounds: [200, 36, 340, 210], r: 4 },
    { z: 40, r: 9 }, { z: -96, r: 12 }
  ];
  const scat = [
    { id: 'sc/dz_cactus', prefab: 'prop_cactus', bounds: [176, -640, 930, 300], count: 520, tries: 4000, s: [0.8, 1.5], filter: { hMin: 0.2, slopeMax: 0.4, groveMin: 0.3, groveFreq: 0.02, avoid } },
    { id: 'sc/dz_boulders', prefab: 'prop_boulder', bounds: [176, -640, 930, 300], count: 360, tries: 3000, s: [0.8, 3.4], yScale: [0.6, 0.9], filter: { hMin: 0.2, avoid } },
    { id: 'sc/dz_mesarocks', prefab: 'prop_boulder', bounds: [176, -640, 930, 300], count: 220, tries: 3000, s: [1.5, 4.5], yScale: [0.8, 1.2], filter: { hMin: 6, slopeMin: 0.25, avoid } }
  ];
  return { rows: o.rows, roads, scat };
}

// =============================================================================== JUNGLE
function jungle() {
  const o = new Out('jg');
  const rng = mk(hashStr('jungle'));
  const roads = [];
  const g = (x, z) => H(x, z);
  const dirt = 0x6e5b44;

  roads.push(ribbon('rd/jg_route40', [[900, 50], [946, 40], [1010, 40], [1080, 52], [1150, 70], [1230, 66], [1300, 40], [1380, 30]], { halfW: 5.4, color: 0x34383f, center: 0xe9c33a, name: 'Route 40 (Verdant Reach)' }));
  roads.push(ribbon('rd/jg_temple', [[1002, 40], [1010, -10], [1004, -60]], { halfW: 3.6, color: dirt, name: 'Temple Road' }));
  roads.push(ribbon('rd/jg_research', [[990, 40], [988, 70], [984, 92]], { halfW: 3.2, color: dirt, name: 'Research Station Track' }));
  roads.push(ribbon('rd/jg_coast', [[1080, 52], [1090, 140], [1098, 205], [1104, 262], [1108, 296]], { halfW: 4.4, color: 0x3e4249, name: 'Kapok Coast Road' }));
  roads.push(ribbon('rd/jg_high', [[1010, -10], [1030, -90], [1020, -170], [1030, -250], [1100, -230], [1180, -200]], { halfW: 3.8, color: dirt, name: 'Highland Trail' }));
  roads.push(ribbon('rd/jg_ruins', [[1030, -250], [1070, -300], [1120, -330]], { halfW: 3.2, color: dirt, name: 'Ruins Path' }));

  // river bridge (route 40) — same deck as the old plateau bridge, now over the valley river
  const bridge = { id: 'br/jg_main', prefab: 'bridge_deck', at: [946, 40], w: 14, d: 11.5, y: 1.71, rails: 0.85, tag: 'jungle_bridge' };

  // ---- Kapok Landing: stilt-hut fishing village on the north coast ---------------------------------
  const kv = [[-34, -18], [-16, -26], [6, -24], [26, -16], [38, 2], [-38, 8], [-20, 20], [2, 24], [22, 20]];
  kv.forEach(([dx, dz], i) => o.bld('bld_stilt_hut', 1100 + dx, 245 + dz, 1.5, { w: r1(5 + rng() * 2), d: r1(5 + rng() * 2), ry: snap(Math.atan2(-dx, -dz)) }));
  o.lot(1100, 245, 12, 12, 0x8a7a5a, 1.52);
  for (let i = 0; i < 3; i++) o.add({ id: o.id('boat'), prefab: 'prop_rowboat', at: [1118 + i * 6, 322 - i * 4], y: -0.1, validate: false });
  addZone('KAPOK LANDING', 1048, 1152, 205, 290, 3);

  // ---- Riverbend camp (anglers & guides) near the research station ---------------------------------
  for (let i = 0; i < 4; i++) o.bld('bld_stilt_hut', 1040 + (i % 2) * 22, 150 + Math.floor(i / 2) * 20, 1.5, { w: 5.2, d: 5.2, ry: (i % 4) * PI / 2 });
  o.add({ id: o.id('camp'), prefab: 'prop_campfire', at: [1051, 160], y: 1.5, validate: false });
  addZone('RIVERBEND CAMP', 1020, 1085, 130, 190, 3);

  // ---- Highland village on the plateau -------------------------------------------------------------
  const hv = [[-30, -10], [-14, -24], [8, -26], [28, -14], [34, 8], [-34, 12], [-10, 22], [14, 24]];
  hv.forEach(([dx, dz]) => o.bld('bld_stilt_hut', 1180 + dx, -200 + dz, 32, { w: r1(5 + rng() * 2), d: r1(5 + rng()), ry: snap(Math.atan2(-dx, -dz)) }));
  o.add({ id: o.id('totem'), prefab: 'prop_log', at: [1180, -200], y: 32, validate: false });
  addZone('HIGHLAND VILLAGE', 1130, 1230, -250, -150, 3);

  // ---- Lost City: second temple, deep in the plateau ------------------------------------------------
  o.add({ id: o.id('ruins'), prefab: 'temple', at: [1020, -250], platW: 60, platD: 60, platH: 3, baseY: 30, ramp: { run: 12, w: 12 }, validate: false });
  addZone('LOST CITY RUINS', 975, 1065, -300, -200, 3);

  // ---- Scatter -------------------------------------------------------------------------------------------
  const clear = [
    { bounds: [1048, 205, 1152, 290], r: 4 }, { bounds: [1020, 130, 1085, 190], r: 4 }, { bounds: [1130, -250, 1230, -150], r: 6 },
    { bounds: [975, -300, 1065, -200], r: 6 }, { bounds: [930, -120, 1040, -20], r: 6 }, { bounds: [950, 70, 1010, 125], r: 4 },
    { x: 946, r: 9 }, { z: 40, r: 9 }
  ];
  const scat = [
    { id: 'sc/jungle_kapok', prefab: 'prop_kapok', bounds: [905, -700, 1535, 320], count: 1700, tries: 12000, s: [0.9, 1.8], filter: { hMin: 0.4, hMax: 90, slopeMax: 0.8, groveMin: 0.3, groveFreq: 0.012, avoid: clear } },
    { id: 'sc/jungle_ferns', prefab: 'prop_fern', bounds: [905, -700, 1535, 320], count: 2400, tries: 9000, every: { 3: 'prop_bloom', 5: 'prop_boulder' }, filter: { hMin: 0.4, hMax: 80, slopeMax: 0.9, avoid: clear } },
    { id: 'sc/jungle_palms', prefab: 'prop_palm', bounds: [905, 230, 1535, 335], count: 220, tries: 2500, s: [0.9, 1.4], filter: { hMin: 0.2, hMax: 6, avoid: clear } }
  ];
  return { rows: o.rows, roads, bridge, scat };
}

// =============================================================================== JAPAN
function japan() {
  const o = new Out('jx');
  const rng = mk(hashStr('japan'));
  const roads = [];
  const g = (x, z) => H(x, z);

  // --- archetypes (Japanese street frontage: narrow lots, tile roofs, tight lanes)
  A.jhouses = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    const n = Math.max(3, Math.floor(w / 6.2)), hw = w / n, hd = Math.min(10.5, d / 2 - 2);
    for (const side of [1, -1]) for (let i = 0; i < n; i++) {
      oo.bld('bld_house', x - w / 2 + (i + 0.5) * hw, z + side * (d / 2 - hd / 2 - 1), top + 0.03, {
        w: r1(hw - 0.5), d: r1(hd), floors: r() < 0.5 ? 2 : 1, wall: pick(r, J_WALLS), roof: pick(r, TILE_ROOFS), variant: 'hip', ry: side > 0 ? 0 : PI
      });
    }
    oo.lot(x, z, w - 1, 2.2, 0x8f8f8f, top + 0.02);
    oo.tree(x + w / 2 - 2, z + 0.5, top, 'birch');
  };
  A.japartments = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    oo.bld('bld_block', x, z, top + 0.03, { w: r1(w - 8), d: r1(d - 8), floors: Math.round(6 + r() * 7), style: pick(r, ['modern', 'concrete']), wall: pick(r, [0xeeeeea, 0xd6d9dc, 0xc9ced3, 0xe9e1d3]), awning: false, ground: 'lobby', ry: 0 });
    oo.lot(x, z - d / 2 + 2.6, w - 3, 3.4, 0x9ca3af, top + 0.03, { lines: true });
  };
  A.jshops = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    for (const side of [1, -1]) oo.bld('bld_block', x, z + side * (d / 2 - 7.5), top + 0.03, { w: r1(w - 3), d: 13, floors: Math.round(3 + r() * 3), style: 'modern', wall: pick(r, [0xf0ebe0, 0xdfe5ea, 0xe8dcc8]), awning: pick(r, [0xdc2626, 0x2563eb, 0xf59e0b, 0x16a34a]), ry: side > 0 ? 0 : PI });
  };
  A.jgarden = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    oo.lot(x, z, w - 1, d - 1, 0x5f9a45, top + 0.03);
    oo.lot(x, z, 10, 8, 0x4c9fb7, top + 0.06);
    oo.lot(x, z + d / 4, w - 4, 2.2, 0xcfc7b4, top + 0.05);
    for (let i = 0; i < 6; i++) oo.add({ id: oo.id('cherry'), prefab: 'prop_cherry', at: [r1(x + (r() - 0.5) * (w - 6)), r1(z + (r() - 0.5) * (d - 6))], baseY: top + 0.03, validate: false });
  };
  A.jfactory = (c) => A.industrial(c);

  // Greater Tokyo: rings north and south of the authored metropolis block (x 1890..2190, z 490..790)
  const zoneN = [['jshops', 'japartments', 'jhouses', 'jhouses', 'jgarden'], ['jhouses', 'jhouses', 'japartments', 'jshops', 'jhouses'], ['jhouses', 'jgarden', 'jhouses', 'jhouses', 'jfactory']];
  const N = { x0: 1920, z0: 836, nx: 5, nz: 3, px: 60, pz: 60, road: 10, roadTop: 0.3, seed: 'tokyoN' };
  zonedGrid(o, { ...N, zone: (i, j) => zoneN[j][i] });
  roads.push(gridRoad('rd/jx_north', N));
  const zoneS = [['jfactory', 'jhouses', 'jhouses', 'jgarden', 'jhouses'], ['jhouses', 'jshops', 'japartments', 'jhouses', 'jhouses'], ['jshops', 'japartments', 'jshops', 'japartments', 'jgarden']];
  const S = { x0: 1920, z0: 444, nx: 5, nz: 3, px: 60, pz: 60, road: 10, roadTop: 0.3, seed: 'tokyoS' };
  // grid runs southward (z decreasing) - mirror the rows
  zonedGrid(o, { ...S, z0: 444 - 120, zone: (i, j) => zoneS[2 - j][i] });
  roads.push(gridRoad('rd/jx_south', { ...S, z0: 444 - 120 }));
  addZone('GREATER TOKYO NORTH', 1880, 2220, 800, 1000, 2); addZone('GREATER TOKYO SOUTH', 1880, 2220, 270, 480, 2);

  // Expressways: Tokyo ring + island highway (all follow the land)
  roads.push(ribbon('rd/jx_ring', [[1862, 840], [1862, 1000], [1980, 1060], [2160, 1060], [2290, 1010], [2300, 880], [2252, 790], [2252, 500], [2290, 380], [2200, 250], [2000, 230], [1900, 300], [1862, 440]], { halfW: 6.5, color: 0x2e3238, center: 0xf5f5f5, name: 'Shuto Expressway' }));
  roads.push(ribbon('rd/jx_island', [[2252, 640], [2330, 690], [2420, 800], [2540, 880], [2640, 860], [2700, 790], [2692, 760]], { halfW: 5.2, color: 0x34383f, center: 0xe9c33a, name: 'Aurafuji Skyline Road' }));
  roads.push(ribbon('rd/jx_kyoto', [[2252, 880], [2262, 940], [2262, 1010], [2300, 1090]], { halfW: 4.4, color: 0x3a3e44, name: 'Kyoto Highway' }));
  roads.push(ribbon('rd/jx_fuji', [[2330, 700], [2366, 760], [2420, 770], [2470, 740], [2500, 700], [2490, 660], [2460, 630], [2430, 640]], { halfW: 3.4, color: 0x6e6659, name: 'Mt. Aurafuji Trail' }));
  roads.push(ribbon('rd/jx_paddy', [[2252, 500], [2230, 420], [2170, 380], [2160, 340], [2120, 300]], { halfW: 3.6, color: 0x4b4f55, name: 'Paddy Road' }));

  // --- Kyoto highlands: temples, machiya lanes, onsen, bamboo, waterfall -------------------------------
  const kx = 2260, kz = 1010, ky = 12;
  roads.push(ribbon('rd/jx_machiya', [[2200, 1010], [2230, 1010], [2260, 1010], [2290, 1010], [2320, 1010]], { halfW: 3.2, color: 0x8b8578, dy: 0.1, name: 'Gion Lane' }));
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) {
    const x = 2212 + i * 22 + (rng() - 0.5) * 2, z = kz + s * 10;
    o.add({ id: o.id('machiya'), prefab: i % 3 === 2 ? 'kominka' : 'machiya', at: [r1(x), r1(z)], w: 7 + (i % 2), d: 10, h: 6.5, ry: s > 0 ? PI : 0, validate: false });
  }
  o.add({ id: o.id('cafe'), prefab: 'shop_cafe', at: [2200, 1024], ry: PI, validate: false });
  o.add({ id: o.id('izakaya'), prefab: 'shop_izakaya', at: [2318, 996], ry: 0, validate: false });
  o.add({ id: o.id('kimono'), prefab: 'shop_kimono', at: [2290, 1024], ry: PI, validate: false });
  o.add({ id: o.id('pottery'), prefab: 'shop_pottery', at: [2246, 996], ry: 0, validate: false });
  o.add({ id: o.id('onsen'), prefab: 'onsen', at: [2300, 1050], w: 14, d: 14, ry: PI, validate: false });
  o.add({ id: o.id('garden'), prefab: 'japanese_garden', at: [2210, 1050], w: 18, d: 18, validate: false });
  o.add({ id: o.id('shrine'), prefab: 'shrine', at: [2262, 1056], w: 12, d: 14, ry: PI, validate: false });
  o.add({ id: o.id('torii'), prefab: 'prop_torii', at: [2262, 1030], ry: 0, s: 1.4, validate: false });
  o.add({ id: o.id('tea'), prefab: 'tea_house', at: [2236, 1062], ry: PI, validate: false });
  o.add({ id: o.id('bamboo'), prefab: 'bamboo_forest', at: [2330, 1090], w: 50, d: 40, validate: false });
  o.add({ id: o.id('bamboo'), prefab: 'bamboo_forest', at: [2170, 1100], w: 40, d: 50, validate: false });
  for (let i = 0; i < 8; i++) o.add({ id: o.id('lantern'), prefab: 'prop_stone_lantern', at: [2262 + (i % 2 ? 4 : -4), 1020 + i * 4.6], y: ky, ry: 0, validate: false });
  for (let i = 0; i < 14; i++) o.add({ id: o.id('maple'), prefab: i % 2 ? 'prop_cherry' : 'prop_maple', at: [r1(2170 + rng() * 190), r1(960 + rng() * 120)], validate: false });
  addZone('KYOTO HIGHLANDS', 2160, 2360, 950, 1110, 3);

  // --- Mt. Aurafuji 5th station + summit shrine ------------------------------------------------------------
  o.add({ id: o.id('lodge'), prefab: 'house_walkin', at: [2330, 700], w: 11, d: 9, wall: 0xdad2c0, roof: 0x7c2d12, name: 'FUJI 5TH STATION', baseY: 18.0, validate: false });
  o.add({ id: o.id('torii'), prefab: 'prop_torii', at: [2318, 712], y: 18, ry: PI / 2, s: 1.2, validate: false });
  addZone('MT. AURAFUJI', 2260, 2680, 430, 850, 3);

  // --- Rice terraces ---------------------------------------------------------------------------------------------
  for (let j = 0; j < 6; j++) for (let i = 0; i < 9; i++) {
    const x = 2060 + i * 24 + (j % 2) * 4, z = 292 + j * 22;
    o.add({ id: o.id('paddy'), prefab: 'prop_paddy', at: [x, z], w: 21, d: 19, y: 4, crop: (i + j) % 3 === 0 ? 'flooded' : (i + j) % 3 === 1 ? 0x6faa44 : 0x8bbd4e, validate: false });
  }
  for (let i = 0; i < 4; i++) o.add({ id: o.id('farm'), prefab: 'kominka', at: [2050 + i * 34, 440], w: 9, d: 11, ry: 0, validate: false });
  addZone('AURAFUJI RICE TERRACES', 2040, 2290, 270, 430, 3);

  // --- East-coast fishing village -------------------------------------------------------------------------------
  for (let i = 0; i < 7; i++) {
    const t = (i / 6 - 0.5) * 70;
    o.add({ id: o.id('kominka'), prefab: 'kominka', at: [r1(2692 + (i % 2 ? 14 : -14)), r1(760 + t)], w: 8, d: 10, ry: i % 2 ? -PI / 2 : PI / 2, validate: false });
  }
  o.add({ id: o.id('fish'), prefab: 'prop_fish_market', at: [2676, 810], w: 18, d: 22, ry: PI / 2, validate: false });
  for (let i = 0; i < 3; i++) o.add({ id: o.id('boat'), prefab: 'prop_rowboat', at: [2784 + i * 4, 740 + i * 22], y: -0.1, validate: false });
  addZone('AURAFUJI FISHING VILLAGE', 2640, 2760, 700, 840, 3);

  // --- Scatter ----------------------------------------------------------------------------------------------------------
  const clear = [
    { bounds: [1860, 270, 2260, 1000], r: 6 }, { bounds: [2160, 950, 2360, 1110], r: 6 }, { bounds: [2040, 270, 2290, 460], r: 6 },
    { bounds: [2640, 700, 2760, 840], r: 6 }, { bounds: [2310, 690, 2350, 720], r: 4 }
  ];
  const scat = [
    { id: 'sc/jx_cedar', prefab: 'prop_pine', bounds: [1960, 180, 2900, 1320], count: 4200, tries: 22000, s: [0.9, 1.7], yScale: [0.9, 1.4], snow: false, filter: { hMin: 1, hMax: 95, slopeMax: 0.9, groveMin: 0.34, groveFreq: 0.012, avoid: clear } },
    { id: 'sc/jx_snow', prefab: 'prop_pine', bounds: [2300, 480, 2640, 800], count: 500, tries: 6000, s: [0.7, 1.2], snow: true, filter: { hMin: 80, hMax: 135, slopeMax: 1.0, avoid: clear } },
    { id: 'sc/jx_broadleaf', prefab: 'prop_tree', bounds: [1960, 180, 2900, 1320], count: 900, tries: 8000, s: [0.9, 1.5], variant: ['oak', 'birch'], filter: { hMin: 0.8, hMax: 60, slopeMax: 0.5, groveMin: 0.4, groveFreq: 0.02, avoid: clear } },
    { id: 'sc/jx_rocks', prefab: 'prop_boulder', bounds: [1960, 180, 2900, 1320], count: 260, tries: 3000, s: [0.8, 3], filter: { hMin: 0.8, slopeMin: 0.3, avoid: clear } }
  ];
  return { rows: o.rows, roads, scat };
}

// =============================================================================== extra mountain forest (the southern range now spans the whole south coast)
function range() {
  const avoid = [{ path: 'roadC', r: 12 }, { path: 'riverX', r: 8 }];
  return [
    { id: 'sc/mt2_pines_w', prefab: 'prop_pine', tall: true, bounds: [-830, -1100, -190, -590], count: 3200, tries: 16000, s: [0.8, 2.1], yScale: [0.9, 1.5], filter: { hMin: 2.5, hMax: 118, slopeMax: 1.05, groveMin: 0.26, avoid } },
    { id: 'sc/mt2_pines_e', prefab: 'prop_pine', tall: true, bounds: [416, -1100, 1530, -590], count: 5200, tries: 24000, s: [0.8, 2.1], yScale: [0.9, 1.5], filter: { hMin: 2.5, hMax: 118, slopeMax: 1.05, groveMin: 0.26, avoid } },
    { id: 'sc/mt2_snow', prefab: 'prop_pine', tall: true, snow: true, bounds: [-830, -1100, 1530, -590], count: 1500, tries: 20000, s: [0.7, 1.6], yScale: [0.9, 1.3], filter: { hMin: 104, hMax: 195, slopeMax: 1.15, groveMin: 0.24, avoid } },
    { id: 'sc/mt2_rocks', prefab: 'prop_boulder', bounds: [-830, -1100, 1530, -590], count: 500, tries: 9000, s: [0.6, 2.8], yScale: [0.7, 0.7], filter: { slopeMin: 0.28, avoid } },
    // Los Aura Heights (north range) and the west coast hills
    { id: 'sc/lx_heights', prefab: 'prop_pine', tall: true, bounds: [-850, 930, 905, 1490], count: 1400, tries: 9000, s: [0.7, 1.6], filter: { hMin: 6, hMax: 150, slopeMax: 1.0, groveMin: 0.3, avoid: [{ bounds: [-340, 930, 880, 1010], r: 0 }] } }
  ];
}

export function genBiomes() {
  const d = desert(), j = jungle(), t = japan();
  const ROADS = [...d.roads, ...j.roads, j.bridge, ...t.roads];
  const WATER = [{
    id: 'wat/verdant_river', prefab: 'river_system', center: 'jungleRiverX', z: [-700, 300], halfW: 6, lift: 0.3, wave: 0.2,
    current: [0, 1.1], flow: 0.7, step: 3, shallow: 0x2dd4bf, deep: 0x0f766e, foam: 0xccfbf1, keepoutStep: 12
  }];
  return { ROADS, PLACEMENTS: [...d.rows, ...j.rows, ...t.rows], SCATTERS: [...d.scat, ...j.scat, ...t.scat, ...range()], WATER };
}
