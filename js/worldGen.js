// =============================================================================
// worldGen.js — composes the final world rows from
//   * the hand-authored landmark rows in worldData.js ("anchors"), and
//   * the generated terrain / sea / roads / districts / biomes in worldGen*.js
//
// worldData.js passes its legacy tables to compose() and exports the result, so the
// runtime (worldRuntime.js) keeps reading TERRAIN / WATER / ROADS / DISTRICTS /
// SCATTERS / PLACEMENTS exactly as before.
// =============================================================================
import PLAN, { EXTENT, SEA, JP_DX, JUNGLE_DX } from './worldPlan.js';
import { genCities } from './worldGenCities.js';
import { genBiomes } from './worldGenBiomes.js';

const r1 = (v) => Math.round(v * 10) / 10;

// ----------------------------------------------------------------------------- shifting anchors
const shiftAt = (row, dx, dz = 0) => {
  const o = { ...row };
  if (Array.isArray(o.at)) o.at = o.at.length === 3 ? [r1(o.at[0] + dx), o.at[1], r1(o.at[2] + dz)] : [r1(o.at[0] + dx), r1(o.at[1] + dz)];
  if (Array.isArray(o.bounds) && o.bounds.length === 4) o.bounds = [o.bounds[0] + dx, o.bounds[1] + dx, o.bounds[2] + dz, o.bounds[3] + dz];
  return o;
};

const groundJg = (r) => ((r.prefab === 'prop_log' || r.prefab === 'prop_boulder') ? { ...r, y: Math.round(PLAN.planHeight(r.at[0], r.at[1]) * 100) / 100 } : r);

// ----------------------------------------------------------------------------- terrain tiles
const TILES_X = 22, TILES_Z = 19;
function terrainTiles() {
  const out = [];
  const tw = (EXTENT.maxX - EXTENT.minX) / TILES_X, td = (EXTENT.maxZ - EXTENT.minZ) / TILES_Z;
  for (let i = 0; i < TILES_X; i++) for (let j = 0; j < TILES_Z; j++) {
    const x0 = EXTENT.minX + i * tw, z0 = EXTENT.minZ + j * td;
    const cx = x0 + tw / 2, cz = z0 + td / 2;
    // is there any land in this tile (or within 60 m)?  open-sea tiles use a coarse grid
    let land = false;
    for (let a = 0; a <= 6 && !land; a++) for (let b = 0; b <= 6; b++) {
      if (PLAN.landSDF(x0 + (tw * a) / 6, z0 + (td * b) / 6) > -60) { land = true; break; }
    }
    // Nested grids keep banks resolvable without spending vertices offshore.
    const intersects = (l, r, t, b) => x0 < r && x0 + tw > l && z0 < b && z0 + td > t;
    const channel = intersects(-30, 110, -1010, -580) || intersects(-480, -360, 125, 325)
      || intersects(860, 1035, -710, 300) || intersects(235, 325, 140, 160);
    const cells = channel ? 128 : land ? 64 : 8;
    out.push({
      id: `gnd/w_${i}_${j}`, prefab: 'terrain_heightfield', at: [cx, 0, cz], w: tw, d: td,
      seg: [cells, cells], mode: 'world', roughness: 0.95,
      name: `World terrain ${i},${j}`
    });
  }
  for (let i = 0; i < out.length; i++) {
    const row = out[i];
    if (row.seg[0] !== 128) continue;
    row.matchEdges = [i - TILES_Z, i + TILES_Z, i - 1, i + 1]
      .map(j => out[j]?.seg[0] === 64);
  }
  return out;
}

// ----------------------------------------------------------------------------- sea
function seaRows() {
  const rows = [];
  const SEA_TILES_X = 12, SEA_TILES_Z = 10;
  const tw = (EXTENT.maxX - EXTENT.minX) / SEA_TILES_X, td = (EXTENT.maxZ - EXTENT.minZ) / SEA_TILES_Z;
  for (let i = 0; i < SEA_TILES_X; i++) for (let j = 0; j < SEA_TILES_Z; j++) {
    const x0 = EXTENT.minX + i * tw, x1 = x0 + tw, z0 = EXTENT.minZ + j * td, z1 = z0 + td;
    let sea = false;
    for (let a = 0; a <= 8 && !sea; a++) for (let b = 0; b <= 8; b++) {
      if (PLAN.landSDF(x0 + (tw * a) / 8, z0 + (td * b) / 8) < 12) { sea = true; break; }
    }
    if (!sea) continue;
    const nearStrait = x1 > -300 && x0 < 900 && z1 > 100 && z0 < 500;
    rows.push({
      id: `wat/sea_${i}_${j}`, prefab: 'water_surface', bounds: [r1(x0), r1(x1), r1(z0), r1(z1)],
      y: SEA, bed: 'ocean', wave: 0.5, current: [0.3, 0.15], ocean: true, landAware: true,
      seg: nearStrait ? 4 : 16,
      shallow: 0x22d3ee, deep: 0x04436b, foam: 0xf0f9ff
    });
  }
  return rows;
}

// ----------------------------------------------------------------------------- compose
export function compose(L) {
  const isJp = (id) => /^(tk|jp|jh|jb)\//.test(id);
  const isJg = (id) => id.startsWith('jg/');

  // -- terrain: everything is one continuous heightfield now
  const TERRAIN = terrainTiles();

  // -- water: keep the creeks / rivers; the sea is generated
  const keepWater = new Set(['wat/frostpine_creek', 'wat/emerald_w', 'wat/emerald_e', 'wat/aura_river']);
  const gen = { cities: genCities(), biomes: genBiomes() };
  const WATER = [...seaRows(), ...L.WATER.filter((r) => keepWater.has(r.id)), ...gen.biomes.WATER];

  // -- roads: drop the plate-era jungle ramp/bridge; keep the rest
  const dropRoad = new Set(['rd/jungle_ramp', 'br/jungle']);
  // Cove Boulevard used to run out over the cove; the cove is open water now, so it ends at the beach.
  const trimRoad = (r) => (r.id === 'rd/cove' ? { ...r, at: [72, 120], d: 92, dash: { ...r.dash, from: 80, to: 164 } } : r);
  const ROADS = [...L.ROADS.filter((r) => !dropRoad.has(r.id)).map(trimRoad), ...gen.cities.ROADS, ...gen.biomes.ROADS];

  // -- placements: translate jungle & Japan anchors to their new homes
  const drop = gen.cities.dropIf || (() => false);
  const PLACEMENTS = [
    ...L.PLACEMENTS.filter((r) => !drop(r)).map((r) => (isJp(r.id) ? shiftAt(r, JP_DX) : isJg(r.id) ? groundJg(shiftAt(r, JUNGLE_DX)) : r)),
    ...gen.cities.PLACEMENTS, ...gen.biomes.PLACEMENTS
  ];

  // -- districts: Tokyo block moves with its island
  const DISTRICTS = L.DISTRICTS.map((d) => {
    if (d.id === 'sunnyvale') {
      const dd = JSON.parse(JSON.stringify(d));
      dd.blocks.zs = dd.blocks.zs.filter(gen.cities.districtZs.sunnyvale);
      return dd;
    }
    if (d.id !== 'tokyo_metro') return d;
    const dd = JSON.parse(JSON.stringify(d));
    dd.blocks.xs = dd.blocks.xs.map((x) => x + JP_DX);
    if (dd.detail?.trees) { dd.detail.trees.from += JP_DX; dd.detail.trees.to += JP_DX; }
    return dd;
  }).concat(gen.cities.DISTRICTS);

  const SCATTERS = [...L.SCATTERS.filter((s) => !s.id.startsWith('sc/jungle_')), ...gen.biomes.SCATTERS];

  const SYSTEMS = { ...L.SYSTEMS };
  SYSTEMS.groundIntegrity = { panels: [], patches: [], lips: [], backstops: [] };
  SYSTEMS.atmosphere = {
    ...L.SYSTEMS.atmosphere,
    fog: { ...L.SYSTEMS.atmosphere.fog, desert: [0xf0d9a8, 0.0036], japan: [0xcfe3ee, 0.0034], mountains: [0xc9d8e4, 0.0050], highland: [0xd9d2b8, 0.0034] },
    feeds: {
      ...L.SYSTEMS.atmosphere.feeds,
      desert: 'REDROCK DESERT — HEAT, DUNES & DUST',
      japan: 'JAPAN — WELCOME TO THE ISLAND OF AURAFUJI'
    }
  };
  return { TERRAIN, WATER, ROADS, DISTRICTS, SCATTERS, PLACEMENTS, SYSTEMS, GEN: gen };
}

export default { compose };
