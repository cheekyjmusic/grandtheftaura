import {registerHooks} from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import PLAN from '../js/worldPlan.js';

// Exercise the game meshes in Node with only the browser services stubbed.
const stubs = {
  'levelData.js': 'export const levelData={}, terrainHeightOffset=()=>0',
  'worldkit.js': 'export const UNIT_BOX=0, dist2=0, geo=0, inst=0, reserveFootprint=0, signBoxMaterials=0, querySolidBoxes=()=>[], addSolidBox=0, addRamp=0, groundMat=0, groundTexture=0, makeBox=0, registerBuilder=0, resolveMat=()=>undefined, rngFor=()=>()=>0.5',
  'engine.js': "import {Group,MeshStandardMaterial} from 'three';export const scene=new Group(), sunLight=null, camera=null, procTextures={}, worldRoot=new Group(), makeMat=()=>new MeshStandardMaterial()",
  'water.js': 'export const OCEAN_HIGHLIGHT=String(), buildOceanSeabed=0, createWaterSurface=0, getOceanBedY=0, registerFloatingProp=0, waterBodies=[]',
  'items.js': 'export const spawnParticles=0',
  'foliage.js': 'export const plantSpray=0, barkMaterial=0',
  'weather.js': 'export const weatherUniforms={}'
};
registerHooks({
  resolve(id, ctx, next) {
    return id === 'three' ? {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href} : next(id,ctx);
  },
  load(url, ctx, next) {
    if(url.endsWith('/grass.js')){
      const source=fs.readFileSync(new URL(url),'utf8')+
        '\n_baseGeo=createCrossedTuftGeometry(); sharedGrassMat=makeMat(); export {chunkGenerator};';
      return {format:'module',shortCircuit:true,source};
    }
    const source=stubs[url.split('/').pop()];
    return source ? {format:'module', shortCircuit:true, source} : next(url,ctx);
  }
});
globalThis.fetch=async url=>({ok:true,arrayBuffer:()=>Uint8Array.from(fs.readFileSync(url)).buffer});
export const state=await import('../js/state.js');
export const world=await import('../js/worldData.js');
const terrain=await import('../js/worldTerrain.js');
await terrain.terrainReady;
const start=performance.now();
let vertices=0, triangles=0;
for(const row of world.TERRAIN){
  const mesh=terrain.buildHeightfield(row);
  assert(mesh.geometry.userData.baked,row.id);
  vertices+=mesh.geometry.attributes.position.count;
  triangles+=mesh.geometry.index.count/3;
}
console.log({vertices,triangles,buildMs:Math.round(performance.now()-start)});
assert(vertices<=955843);
const sample={};
export function ground(x,z){
  assert(terrain.meadowSample(x,z,sample));
  return sample.y;
}
for(const [id,r] of Object.entries(PLAN.channels)){
  const row=world.WATER.find(r=>r.center===id);
  assert.equal(row.halfW,r.width);
  assert.deepEqual(row.z,[r.start,r.end]);
  const river=terrain.buildRiverRow(row);
  assert.equal(river.pts.at(-1).z,r.end);
  let min=Infinity,max=-Infinity,bank=-Infinity, dry=0,low=0;
  for(let z=r.start+6;z<=r.end-6;z++){
    const x=r.x(z), y=r.level(z), depth=y-ground(x,z);
    assert(Math.abs(river.surfAt(z)-y)<.02);
    assert(state.isInWater(x,z),id+' missing water at '+z);
    assert(!state.isInWater(x+river.halfWidth+1,z),id+' outside bank at '+z);
    min=Math.min(min,depth);max=Math.max(max,depth);
    if(depth<=0) dry++;
    for(const sign of [-1,1]){
      const delta=y-ground(x+sign*(r.width+2),z);
      bank=Math.max(bank,delta);
      if(delta>.05) low++;
    }
    assert(r.level(z+1)<=y);
  }
  console.log(id,{min,max,dry,bank,low});
  assert(min>.25 && low===0);
}
for(const r of world.PLACEMENTS){
  if(r.prefab.startsWith('bld_') && Number.isFinite(r.y) && r.at.every(Number.isFinite))
    assert(ground(...r.at)<=r.y+.1,r.id+' buried');
}
for(let x=245;x<=315;x++){
  assert(ground(x,150)<-.8);
}
let meadow=0;
for(let z=-1600;z<-800;z+=5)for(let x=-900;x<900;x+=5){
  if(ground(x,z)>88 && sample.slope<.85 && sample.cover>.4) meadow++;
}
console.log({meadow});
assert(meadow>100);

const {buildRoadRibbon}=await import('../js/worldRoads.js');
for(const row of world.ROADS.filter(r=>r.path==='mountain'||/^rd\/la_(west_parkway|school_link|east_parkway|dock_link)$/.test(r.id))){
  const {pts,object}=buildRoadRibbon(row);
  assert(pts.length>2 && object.children.length>0,row.id);
  for(const p of pts)assert(Math.abs(ground(p.x,p.z)-p.y)<.2,row.id+' at '+p.z);
}

const {chunkGenerator}=await import('../js/grass.js');
state.expandWorldBounds(-1800,3000,-2200,2200);
let tufts=0, high=0;
const begin=performance.now();
for(let cx=-20;cx<20;cx+=2)for(let cz=-38;cz<-22;cz+=2){
  const gen=chunkGenerator(cx,cz);
  let result;
  do {result=gen.next();} while(!result.done);
  if(!result.value)continue;
  const mesh=result.value, m=mesh.instanceMatrix.array;
  for(let k=0;k<mesh.count;k++){
    const i=k*16, y=m[i+13];
    const sink=ground(m[i+12],m[i+14])-y;
    assert(sink>=0 && sink<.06);
    if(y>88)high++;
  }
  tufts+=mesh.count;
  mesh.geometry.dispose();
  mesh.dispose();
}
assert(high>100);
console.log({tufts,high,grassMs:Math.round(performance.now()-begin)});

for(const fn of [state.terrainHRaw,state.terrainH]){
  const t=performance.now();
  let sum=0;
  for(let j=0;j<50000;j++){
    const z=-600-(j%2000)*.5;
    sum+=fn(state.roadC(z)+Math.sin(j*.017)*185,z);
  }
  assert(Number.isFinite(sum));
  console.log(fn.name,'50k samples (ms)',(performance.now()-t).toFixed(1));
}
