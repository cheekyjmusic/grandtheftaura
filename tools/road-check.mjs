import {registerHooks} from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';

// Exercise the game meshes in Node with only the browser services stubbed.
const stubs = {
  'assets.js': 'import {Texture} from "three"; export const loadTexture=()=>new Texture(), syncBrightnessBump=()=>{}',
  'levelData.js': 'export const levelData={}, terrainHeightOffset=()=>0',
  'worldkit.js': `
    import {BoxGeometry} from 'three';
    export {addWorldBox as addSolidBox, addDriveableRamp as addRamp, worldBoxes} from './state.js';
    import {worldBoxes} from './state.js';
    export const UNIT_BOX=new BoxGeometry(), dist2=(a,b,c,d)=>(a-c)**2+(b-d)**2,
      geo=0, inst=()=>{}, reserveFootprint=()=>{}, signBoxMaterials=()=>[], querySolidBoxes=()=>[],
      CELL_SIZE=32, colliderCell=(x,z)=>worldBoxes.filter(b=>b.minX<(x+1)*32 && b.maxX>x*32 &&
        b.minZ<(z+1)*32 && b.maxZ>z*32),
      defineGeo=()=>{}, definePrefabs=()=>{}, groundMat=kind=>kind, groundTexture=kind=>kind,
      makeBox=()=>{}, registerBuilder=0, resolveMat=()=>undefined, rngFor=()=>()=>.5;
  `,
  'engine.js': "import {Group,MeshStandardMaterial} from 'three';export const scene=new Group(), sunLight=null, camera=null, procTextures={}, worldRoot=new Group(), makeMat=()=>new MeshStandardMaterial()",
  'water.js': 'export const OCEAN_HIGHLIGHT=String(), buildOceanSeabed=0, createWaterSurface=0, getOceanBedY=0, registerFloatingProp=0, waterBodies=[]',
  'items.js': 'export const spawnParticles=0',
  'foliage.js': 'export const plantSpray=0, barkMaterial=0',
  'weather.js': 'export const weatherUniforms={}, applyWetnessShader=()=>{}'
};
registerHooks({
  resolve(id, ctx, next) {
    if(id.startsWith("@dimforge"))return {shortCircuit:true,url:new URL("../vendor/rapier.js",import.meta.url).href};
    return id === 'three' ? {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href} : next(id,ctx);
  },
  load(url, ctx, next) {
    const source=stubs[url.split('/').pop()];
    return source ? {format:'module', shortCircuit:true, source} : next(url,ctx);
  }
});
globalThis.fetch=async url=>({ok:true,arrayBuffer:()=>Uint8Array.from(fs.readFileSync(url)).buffer});
const state=await import('../js/state.js');
const world=await import('../js/worldData.js');
const terrain=await import('../js/worldTerrain.js');
await terrain.terrainReady;
const roads=await import('../js/worldRoads.js');
const {roadAt,blocksRoad}=await import('../js/groundCover.js');
roads.indexRoadNetwork(world.ROADS, world.PLACEMENTS);
const mont=world.ROADS.filter(r=>r.id.startsWith('rd/mont_'));
const {walkFloor}=await import('../js/cityStreetPlan.js');
let testedWalks=0;
assert(mont.length>470);
for (const row of mont) {
  const {object,pts}=roads.buildRoadRibbon(row);
  assert(pts.length>=2 && object.children.length,row.id);
  for(const mesh of object.children)
    assert(mesh.geometry.attributes.position.array.every(Number.isFinite),row.id);
  for(const p of pts) assert(roadAt(p.x,p.z),row.id);
  if(row.garmarCrossing) assert.equal(object.children.length,9);
  const walk=object.children.find(m=>m.geometry.attributes.color);
  if(walk) {
    const p=walk.geometry.attributes.position;
    const x=(p.getX(0)+p.getX(1)+p.getX(2))/3;
    const z=(p.getZ(0)+p.getZ(1)+p.getZ(2))/3;
    assert(Number.isFinite(walkFloor(x,z)),row.id);
    testedWalks++;
  }
}
assert(testedWalks>150);
for(const row of world.ROADS) {
  if(row.prefab!=='road_ribbon' || !Array.isArray(row.pts?.[0])) continue;
  assert(blocksRoad({prefab:'prop_tree',at:row.pts[0]}), row.id);
}
const crossings=new Set(['fp/arch','ah/gate','lax/gateway_sign','tk/scramble','tk/ped_bridge']);
for (const r of world.PLACEMENTS) {
  if (!r.at || blocksRoad(r) || crossings.has(r.id) || ['lot','slab','runway','road_run'].includes(r.prefab)) continue;
  assert(!roadAt(r.at[0],r.at[1]),r.id);
}
const mountain=world.ROADS.find(r=>r.path==='mountain');
const {boxes:rails,pts}=roads.buildRoadRibbon(mountain);
assert(rails.length>1000);
let minClearance=Infinity;
for (const b of rails) {
  assert.equal(b.tag,'guardrail');
  for (const p of pts) {
    if (p.z<b.minZ-12 || p.z>b.maxZ+12) continue;
    const dx=Math.max(0,b.minX-p.x,p.x-b.maxX), dz=Math.max(0,b.minZ-p.z,p.z-b.maxZ);
    minClearance=Math.min(minClearance,Math.hypot(dx,dz));
  }
  assert(!roadAt((b.minX+b.maxX)/2,(b.minZ+b.maxZ)/2,.5,mountain.id));
}
console.log({roads:world.ROADS.length,rails:rails.length,minClearance});
assert(minClearance>mountain.halfW-1);
for(const row of world.ROADS.filter(r=>r.prefab==='bridge_deck')) {
  const [x,z]=row.at;
  const {boxes}=roads.buildBridgeDeck(row);
  const barriers=boxes.filter(b=>b.tag==='bridge_rail');
  assert.equal(barriers.length,2);
  for (const b of barriers) assert(row.id==='br/woods' ?
    b.maxX<x-6 || b.minX>x+6 : b.maxZ<z-2 || b.minZ>z+2);
}

// Drive a Rapier car through streaming cells at top speed and above it.
// Reapply forward speed after each step, measuring impulses before correction.
const physics=await import('../js/physics.js');
state.expandWorldBounds(-2500,2500,-2500,2500);
roads.buildFreeway(world.ROADS.find(r=>r.prefab==='freeway_i88'));
const {world:sim}=await physics.initPhysics();
for(const [v,x] of [[81,155],[81,160],[-81,149],[-81,144],[105,157],[-105,147]]){
  const start=v>0?-596:1350;
  const car=physics.createVehicleBody({x,z:start,y:(v>0?3.45:.26)+.55});
  let frames=0,max=0, finished=false;
  for(let i=0;i<2400;i++){
    const b=car.body;
    if(i%12===0) physics.forceChunkUpdateAt(x,b.translation().z,60);
    b.setLinvel({x:0,y:b.linvel().y,z:v},true);
    sim.step(); frames++;
    max=Math.max(max,Math.abs(b.linvel().z-v));
    if(v>0?b.translation().z>1350:b.translation().z< -595){finished=true;break;}
  }
  console.log({x,speed:v,maxLoss:max,frames});
  assert(finished && max<3.2);
  assert(Math.abs(car.body.translation().y-(v>0 ? .81 : 4))<.2);
  car.destroy();
}
