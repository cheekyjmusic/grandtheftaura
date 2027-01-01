// =============================================================================
// worldGen.js — composes the final world rows from
//   * the hand-authored landmark rows in worldData.js ("anchors"), and
//   * the generated terrain / sea / roads / districts / biomes in worldGen*.js
//
// worldData.js passes its legacy tables to compose() and exports the result, so the
// runtime (worldRuntime.js) keeps reading TERRAIN / WATER / ROADS / DISTRICTS /
// SCATTERS / PLACEMENTS exactly as before.
// =============================================================================
import PLAN, { EXTENT, SEA, JP_DX, JUNGLE_DX, LOS_AURA_DZ, TOWER_DEFAULT_FLOOR_H, TOWER_MIN_LOBBY_H } from './worldPlan.js';
import { genCities, sunnyvaleRoads } from './worldGenCities.js';
import { genUpper } from './worldGenUpper.js';
import { genWestHills } from './worldGenWestHills.js';
import { montStreets } from './montRoads.js';
import { montPlacements } from './montBuildings.js';
import { genBiomes } from './worldGenBiomes.js';
import { planCityStreets } from './cityStreetPlan.js';
import { nameStreets } from './streetNames.js';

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
const TILES_X = 24, TILES_Z = 23;
function terrainTiles() {
  const out = [];
  const tw = (EXTENT.maxX - EXTENT.minX) / TILES_X, td = (EXTENT.maxZ - EXTENT.minZ) / TILES_Z;
  for (let i = 0; i < TILES_X; i++) for (let j = 0; j < TILES_Z; j++) {
    const x0 = EXTENT.minX + i * tw, z0 = EXTENT.minZ + j * td;
    const cx = x0 + tw / 2, cz = z0 + td / 2;
    // is there any land in this tile (or within 15 m)?  open-sea tiles use a coarse grid
    let land = false;
    for (let a = 0; a <= 6 && !land; a++) for (let b = 0; b <= 6; b++) {
      if (PLAN.landSDF(x0 + (tw * a) / 6, z0 + (td * b) / 6) > -15) { land = true; break; }
    }
    // Nested grids keep banks resolvable without spending vertices offshore.
    const intersects = (l, r, t, b) => x0 < r && x0 + tw > l && z0 < b && z0 + td > t;
    // The creek swings west only downstream of the first bend.
    const channel = intersects(-1398,-1330,-620,-420) || intersects(-1430,-1398,-570,-480);
    const river = intersects(-30,110,-1010,-580) || intersects(860,1035,-710,300);
    const stream = intersects(235,325,140,160);
    const streets = intersects(-620,475,-550,-210) || intersects(-350,-210,450+LOS_AURA_DZ,950+LOS_AURA_DZ) || intersects(-330,435,825+LOS_AURA_DZ,950+LOS_AURA_DZ);
    const rim = intersects(1490,3760,-2110,-1810);
    const fringe = PLAN.landSDF(cx,cz)<-40 || (cz < -460 && cx > 1650 && !intersects(1490,3760,-1730,-1210));
    const flat = (cz > 1900 && cx < 1150) || (cx < -700 && cz > 1100)
      || (cz > 840 && cx < 1500) || (cz > 390 && cz < 1100 && cx < 1550)
      || (cx < -1300 && cz < 360)
      || (cx > 790 && cx < 1010 && cz > -1500 && cz < -950) // level runway
      || (cx > 1100 && cz < 950 && cz > 120 && cx < 2200) // low coastal shelf
      || (cx > 1100 && cz > -1100 && cz < -450);
    const cells = channel ? 128 : !land ? 4 : (fringe || flat) && !streets && !rim ? 32 : 64;
    // Resolve river banks across X and street grades along Z. Keep more
    // lateral samples where the grid meets the hills and the freeway.
    const streetX = cx < -500 || Math.abs(cx) < 100 ? 64 : 32;
    out.push({
      id: `gnd/w_${i}_${j}`, prefab: 'terrain_heightfield', at: [cx, 0, cz], w: tw, d: td,
      seg: [river ? 128 : streets ? streetX : cells, streets || stream ? 128 : cells], mode: 'world', roughness: 0.95,
      name: `World terrain ${i},${j}`
    });
  }
  for (let i = 0; i < out.length; i++) {
    const row = out[i];
    if (row.seg[1] < 64) continue;
    row.matchEdges = [i - TILES_Z, i + TILES_Z, i - 1, i + 1]
      .map((j,k) => {
        const axis = k < 2 ? 1 : 0;
        const neighbor=out[j]?.seg[axis];
        return neighbor >= 32 && row.seg[axis] > neighbor ? row.seg[axis]/neighbor : 0;
      });
  }
  return out;
}

// ----------------------------------------------------------------------------- sea
function seaRows() {
  const {minX,maxX,minZ,maxZ} = EXTENT;
  return [{
    id: 'wat/sea_world', prefab: 'water_surface', bounds: [minX,maxX,minZ,maxZ],
    y: SEA, bed: 'ocean', wave: 0.5, current: [0.3,0.15], ocean: true, landAware: true,
    shallow: 0x22d3ee, deep: 0x04436b, foam: 0xf0f9ff
  }];
}

// Placement coordinates, road points and scatter rectangles use different layouts.
function moveDistrict(data, {dx,dz}) {
  const point = ([x,z]) => [r1(x+dx),r1(z+dz)];
  const bounds = ([a,b,c,d]) => [a+dx,b+dz,c+dx,d+dz];
  const exclusion = a => a.bounds ? {...a,bounds:bounds(a.bounds)}
    : a.z !== undefined ? {...a,z:a.z+dz} : a;
  if (data.filter) return {...data,bounds:bounds(data.bounds),filter:{...data.filter,
    avoid:Array.isArray(data.filter.avoid)?data.filter.avoid.map(exclusion):data.filter.avoid}};
  if (data.grid) return {...data,grid:{...data.grid,xs:data.grid.xs.map(x=>x+dx),zs:data.grid.zs.map(z=>z+dz)}};
  if (data.pts) return {...data,pts:data.pts.map(p=>typeof p==='string'?
    'loopNearest:'+point(p.split(':')[1].split(',').map(Number)).join(','):point(p))};
  if (typeof data.at?.[0]==='string') return {...data,at:[data.at[0],data.at[1]+dz],
    ...(data.foamY!==undefined?{foamY:data.foamY+40}:{})};
  return shiftAt(data,dx,dz);
}

function relocate(row) {
  const dx = PLAN.HILLS_DX;
  if (row.id === 'rd/hills') return {...row, from:row.from+dx, to:row.to+dx};
  if (/^ah\/(?!hospital)|^ws\/|^sc\/hills_|^rd\/(hills_villas|westside_row|frost_access)$/.test(row.id))
    return moveDistrict(row,{dx,dz:0});
  if (row.id.startsWith('rr/cactus') || row.id.startsWith('rr/boulder')) {
    const plant=moveDistrict(row,PLAN.REDROCK);
    plant.y+=PLAN.planHeight(...plant.at)-.02;
    return plant;
  }
  if (/^(rr|de)\/|^(rd|sc)\/dz_/.test(row.id)) return moveDistrict(row,PLAN.REDROCK);
  if (/^fp\/|^(rd|sc)\/(frost_|lodge_)/.test(row.id)) return moveDistrict(row,PLAN.FROST);
  if (row.center==='frostCreekX') return {...row,z:row.z.map(z=>z+PLAN.FROST.dz)};
  return row;
}

function moveLosAura(row) {
  const dz = LOS_AURA_DZ;
  if (row.id === 'rd/i88') return {...row, towerZ: row.towerZ.map((z,i)=>z+dz*(i+1)/3), gantries: row.gantries.map(g=>({...g,z:g.z+(g.z>=300?dz:0)}))};
  const isNorth = /^(la|lax|wb|bw|nf)\/|^rd\/(la_|wb_|lax_|nuclear_|boardwalk|i88_exit)|^sc\/lx_/.test(row.id);
  if (!isNorth) return row;
  const moved = moveDistrict(row,{dx:0,dz});
  if (row.prefab === 'road_grid') {
    if (row.ns) moved.ns = {...row.ns,c:row.ns.c+dz,
      gaps:row.ns.gaps?.map(g=>({...g,from:g.from+dz,to:g.to+dz}))};
    if (row.ew) moved.ew = {...row.ew,at:row.ew.at.map(z=>z+dz)};
  }
  if (row.dash && row.dash.axis !== 'x' && row.id !== 'rd/nuclear_access') moved.dash={...row.dash,from:row.dash.from+dz,to:row.dash.to+dz};
  if (row.zebra) moved.zebra=row.zebra.map(z=>z+dz);
  if (row.id === 'lax/terminal') {
    for (const key of ['doors','checkin','security']) moved[key]=row[key].map(z=>z+dz);
    moved.gates=row.gates.map(g=>({...g,z:g.z+dz}));
  }
  if (row.id === 'bw/pier') { moved.piles={...row.piles,from:row.piles.from+dz,to:row.piles.to+dz}; moved.sign={...row.sign,z:row.sign.z+dz}; }
  return moved;
}

function widen(row) {
  if (row.id.startsWith('rd/la_hills_')) return row;
  if(row.prefab==='road_grid'){
    if(row.id==='rd/sv_grid') row=sunnyvaleRoads(row);
    const lane=a=>a && {...a,w:Math.max(14,a.w)};
    return {...row,ns:lane(row.ns),ew:lane(row.ew)};
  }
  if(row.halfW && row.halfW>=3.6 && row.halfW<7 && !row.surface && !row.path)
    return {...row,halfW:Math.min(7,row.halfW*1.24)};
  if(row.prefab==='road_run' && Math.min(row.w,row.d)>=10)
    return {...row,w:Math.max(14,row.w),d:Math.max(14,row.d)};
  return row;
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
  const WATER = [...seaRows(), ...L.WATER.filter(r => keepWater.has(r.id) || r.id.startsWith('wat/sv_pool_')),
    ...gen.biomes.WATER].map(relocate);

  // -- roads: drop the plate-era jungle ramp/bridge; keep the rest
  const dropRoad = new Set(['rd/jungle_ramp', 'br/jungle','rd/westside']);
  // Cove Boulevard used to run out over the cove; the cove is open water now, so it ends at the beach.
  const trimRoad = (r) => (r.id === 'rd/cove' ? { ...r, at: [72, 93], d: 38, dash: { ...r.dash, from: 80, to: 108 } } : r);
  const ROADS = [...L.ROADS.filter((r) => !dropRoad.has(r.id)).map(trimRoad), ...gen.cities.ROADS, ...gen.biomes.ROADS].map(relocate).map(moveLosAura).map(widen);

  // -- placements: translate jungle & Japan anchors to their new homes
  const drop = gen.cities.dropIf || (() => false);
  const PLACEMENTS = [
    ...L.PLACEMENTS.filter((r) => !drop(r)).map((r) => (isJp(r.id) ? shiftAt(r, JP_DX) : isJg(r.id) ? groundJg(shiftAt(r, JUNGLE_DX)) : r)),
    ...gen.cities.PLACEMENTS, ...gen.biomes.PLACEMENTS
  ].map(relocate).map(moveLosAura).map(row => row.prefab === 'tower'
    ? { floorH: TOWER_DEFAULT_FLOOR_H, lobbyH: TOWER_MIN_LOBBY_H, ...row }
    : row);
  for (const house of PLACEMENTS) {
    if (house.prefab !== 'palm_house' || !house.pool) continue;
    const x = house.at[0], z = house.at[1] - 15.5 * Math.cos(house.ry);
    WATER.push({
      id: 'wat/' + house.id + '/pool', prefab: 'water_surface',
      bounds: [x-9, x+9, z-3.5, z+3.5], y: house.y + 1.48, bed: house.y + .12,
      wave: .12, seg: .6, shallow: 0x22d3ee, deep: 0x0369a1, foam: 0xf0f9ff
    });
  }

  // -- districts: Tokyo block moves with its island
  const DISTRICTS = L.DISTRICTS.map((d) => {
    if (d.id === 'sunnyvale') {
      const dd = JSON.parse(JSON.stringify(d));
      dd.blocks.zs = dd.blocks.zs.filter(gen.cities.districtZs.sunnyvale);
      return dd;
    }
    if (d.id === 'losaura_downtown') return {...d,blocks:{...d.blocks,zs:d.blocks.zs.map(z=>z+LOS_AURA_DZ)}};
    if (d.id === 'boardwalk') return {...d,detail:{...d.detail,trees:{...d.detail.trees,z:d.detail.trees.z+LOS_AURA_DZ}}};
    if (d.id !== 'tokyo_metro') return d;
    const dd = JSON.parse(JSON.stringify(d));
    dd.blocks.xs = dd.blocks.xs.map((x) => x + JP_DX);
    if (dd.detail?.trees) { dd.detail.trees.from += JP_DX; dd.detail.trees.to += JP_DX; }
    return dd;
  }).concat(gen.cities.DISTRICTS);

  const SCATTERS = [...L.SCATTERS.filter((s) => !s.id.startsWith('sc/jungle_')), ...gen.biomes.SCATTERS].map(relocate).map(moveLosAura);

  const clearSites = PLAN.mountainSites.map(({x,z,rx,rz}) => ({bounds:[x-rx,z-rz,x+rx,z+rz],r:4}));
  for (const row of SCATTERS) {
    if (row.id.startsWith('sc/mtn_') || row.id.startsWith('sc/mt2_')) {
      row.filter = { ...row.filter, avoid: [...row.filter.avoid, ...clearSites] };
    }
  }

  const SYSTEMS = { ...L.SYSTEMS };
  const [gx,gz] = SYSTEMS.estates.gateApproach;
  SYSTEMS.estates = {...SYSTEMS.estates,gateApproach:[gx+PLAN.HILLS_DX,gz]};
  const arm = L.SYSTEMS.armory;
  const shift = r=>shiftAt(r,0,LOS_AURA_DZ);
  SYSTEMS.armory={...shift(arm),dumpster:shift(arm.dumpster),ammo:shift(arm.ammo),stock:arm.stock.map(shift)};
  SYSTEMS.groundIntegrity = { panels: [], patches: [], lips: [], backstops: [] };
  SYSTEMS.atmosphere = {
    ...L.SYSTEMS.atmosphere,
    fog: { ...L.SYSTEMS.atmosphere.fog, desert: [0xf0d9a8, 0.00108], japan: [0xcfe3ee, 0.00102], mountains: [0xc9d8e4, 0.0015], highland: [0xd9d2b8, 0.00102] },
    feeds: {
      ...L.SYSTEMS.atmosphere.feeds,
      desert: 'REDROCK DESERT — HEAT, DUNES & DUST',
      japan: 'JAPAN — WELCOME TO THE ISLAND OF AURAFUJI'
    }
  };
  WATER.push({ id: 'wat/great_lake', prefab: 'water_surface', bounds: [-750, 90, -1700, -1200], y: .14,
    wave: .16, current: [.4, .2], seg: 12, shallow: 6809849, deep: 805486, foam: 14742270 });
  const upper = genUpper();
  ROADS.push(...upper.ROADS);
  PLACEMENTS.push(...upper.PLACEMENTS);
  const hills = genWestHills(PLACEMENTS, ROADS);
  ROADS.push(...hills.ROADS);
  PLACEMENTS.push(...hills.PLACEMENTS);
  planCityStreets(ROADS, PLACEMENTS, PLAN.planHeight);
  const streets = montStreets(hills.ROADS);
  ROADS.push(...streets);
  nameStreets(ROADS, PLACEMENTS);
  PLACEMENTS.push(...montPlacements(streets, PLAN.planHeight));
  return { TERRAIN, WATER, ROADS, DISTRICTS, SCATTERS, PLACEMENTS, SYSTEMS, GEN: gen };
}

export default { compose };
