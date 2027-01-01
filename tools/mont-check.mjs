import assert from 'node:assert/strict';
import {world,ground} from './terrain-check.mjs';
import PLAN from '../js/worldPlan.js';
import {montBuildings,montRoads} from '../js/montData.js';
import {CATHEDRAL} from '../js/upperCity.js';

const buildings = world.PLACEMENTS.filter(r=>r.prefab==='mont_house'||r.prefab==='mont_shell');
const yards = world.PLACEMENTS.filter(r=>r.id.startsWith('mont/') && r.id.endsWith('/yard'));
assert.equal(buildings.length,montBuildings.length);
assert.equal(buildings.filter(r=>r.prefab==='mont_house').length,2581);
assert(yards.length>0);
assert.equal(PLAN.planZone(-2475,-775),"MONT' AURA");
for(const [name,id] of [['Harding Avenue','rd/wh_2'],['Madison Avenue','rd/wh_5']]) {
  const end=world.ROADS.find(r=>r.id===id).pts.at(-1);
  const road=world.ROADS.find(r=>r.name===name && r.pts.at(-1)[0]===end[0]);
  assert.deepEqual(road.pts.at(-1),end);
  assert(montRoads.some(r=>r[1]===name && r[3].some(([x,z])=>x===road.pts[0][0] && z===road.pts[0][1])));
  assert(road.pts.every(([x,z])=>ground(x,z)>0));
}
for(const row of buildings) {
  const [x,z]=row.at;
  assert([x,z,row.y,row.w,row.d,row.h,row.ry].every(Number.isFinite),row.id);
  assert(ground(x,z)>0 && ground(x,z)<=row.y+.25,row.id);
  assert.equal(PLAN.planBiome(x,z),'city');
}
for(const [,, ,points] of montRoads) {
  for(const [x,z] of points) assert(ground(x,z)>0 && PLAN.landSDF(x,z)>=0);
}
assert.deepEqual(world.PLACEMENTS.filter(r=>r.prefab==='cathedral').map(r=>r.at),[[CATHEDRAL.x,CATHEDRAL.z]]);
assert(world.ROADS.some(r=>r.name==='Cathedral Approach'));
assert(!world.SCATTERS.some(r=>r.prefab==='prop_ice_lake'));
assert(Math.abs(ground(CATHEDRAL.x,CATHEDRAL.z)-CATHEDRAL.y)<.1);
console.log({buildings:buildings.length,yards:yards.length,sourceRoads:montRoads.length});
