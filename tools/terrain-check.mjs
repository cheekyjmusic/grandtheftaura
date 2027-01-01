import {registerHooks} from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import PLAN, { canyonZ, GHOST_TOWN } from '../js/worldPlan.js';

// Exercise the game meshes in Node with only the browser services stubbed.
const stubs = {
  'assets.js': 'export const loadTexture=()=>null, syncBrightnessBump=()=>{}',
  'levelData.js': 'export const levelData={}, terrainHeightOffset=()=>0',
  'worldkit.js': 'import {BoxGeometry} from \'three\'; export const UNIT_BOX=new BoxGeometry(), dist2=0, geo=0, inst=()=>{}, reserveFootprint=()=>{}, signBoxMaterials=0, querySolidBoxes=()=>[], addSolidBox=(...args)=>args, addRamp=0, defineGeo=()=>{}, prefabs={}, definePrefabs=p=>Object.assign(prefabs,p), groundMat=kind=>kind, groundTexture=kind=>kind, makeBox=0, registerBuilder=0, resolveMat=()=>undefined, rngFor=()=>{let n=42;return ()=>(n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296}',
  'engine.js': "import {Group,MeshStandardMaterial} from 'three';export const scene=new Group(), sunLight=null, camera=null, procTextures={}, worldRoot=new Group(), makeMat=()=>new MeshStandardMaterial()",
  'water.js': 'export const OCEAN_HIGHLIGHT=String(), buildOceanSeabed=0, createWaterSurface=0, getOceanBedY=0, registerFloatingProp=0, waterBodies=[]',
  'items.js': 'export const spawnParticles=0',
  'foliage.js': 'export const plantSpray=0, barkMaterial=0',
  'weather.js': 'export const weatherUniforms={}, applyWetnessShader=()=>{}'
};
registerHooks({
  resolve(id, ctx, next) {
    return id === 'three' ? {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href} : next(id,ctx);
  },
  load(url, ctx, next) {
    if(url.endsWith('/grass.js')){
      const source=fs.readFileSync(new URL(url),'utf8')+
        '\n_baseGeo=createCrossedTuftGeometry(); sharedGrassMat=farMaterial=makeMat(); export {chunkGenerator,CHUNK_SIZE,FAR_SCALE,FAR_RANGE};';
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
const {ShaderLib}=await import('three');
const shader={...ShaderLib.standard,uniforms:{}};
terrain.makeTerrainBlendMaterial().onBeforeCompile(shader);
assert.equal(shader.uniforms.uGrass.value,'grass');
assert(shader.fragmentShader.includes('float ventDist'));
assert(shader.fragmentShader.indexOf('vec3 totalEmissiveRadiance')>=0);
assert(shader.fragmentShader.indexOf('vec3 totalEmissiveRadiance')<shader.fragmentShader.indexOf('float ventDist'));
const start=performance.now();
let vertices=0, triangles=0;
for(const row of world.TERRAIN){
  const mesh=terrain.buildHeightfield(row);
  assert(mesh.geometry.userData.baked,row.id);
  vertices+=mesh.geometry.attributes.position.count;
  triangles+=mesh.geometry.index.count/3;
}
console.log({vertices,triangles,buildMs:Math.round(performance.now()-start)});
assert(vertices<=1000000);
const {worldRoot}=await import('../js/engine.js');
let scree=0;
for(const batch of worldRoot.children.filter(m=>m.userData.terrainClutter)){
  assert(batch.isInstancedMesh && batch.count<=28*6);
  const a=batch.instanceMatrix.array;
  assert(a.every(Number.isFinite));
  for(let i=0;i<batch.count*16;i+=16){
    if(Math.hypot(a[i],a[i+1],a[i+2])<.8) scree++;
  }
}
assert(scree>100);
console.log({scree});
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

// Measure the coastline on the actual triangle mesh at 5 m spacing.
let islandArea=0;
for(let x=2000;x<3300;x+=5)for(let z=0;z<2750;z+=5){
  if(ground(x,z)>PLAN.SEA) islandArea+=25;
}
assert(Math.abs(islandArea/1168650-2)<.03);
let losAuraArea=0;
for(let x=PLAN.EXTENT.minX+5;x<1150;x+=10)for(let z=760;z<PLAN.EXTENT.maxZ;z+=10){
  if(ground(x,z)>PLAN.SEA) losAuraArea+=100;
}
assert(losAuraArea>=3*2741400,'Los Aura land area');
console.log({losAuraArea});
// Dry, playable Redrock area on the same 10 m grid as the original map.
let desertArea=0, canyonPeak=0;
for(let x=340;x<4100;x+=10)for(let z=-2700;z<-250;z+=10){
  if(PLAN.planBiome(x,z)==='desert' && ground(x,z)>PLAN.SEA) desertArea+=100;
}
assert(desertArea>=5*998700,'Redrock shrank below five times its original area');
for(let x=1610;x<3690;x+=5){
  const z=canyonZ(x);
  assert(ground(x,z)<PLAN.SEA,'Dry canyon at '+x);
  canyonPeak=Math.max(canyonPeak,ground(x,z-180));
}
assert(canyonPeak>170);
for(const dx of [-45,0,45])for(const dz of [-80,0,80]){
  assert(Math.abs(ground(GHOST_TOWN.x+dx,GHOST_TOWN.z+dz)-GHOST_TOWN.h)<.1,'Mercy foundations');
}
console.log({desertArea,canyonPeak});
const {x:vx,z:vz}=PLAN.VOLCANO;
for(let i=0;i<16;i++){
  const a=i*Math.PI/8;
  assert(ground(vx+40*Math.cos(a),vz+40*Math.sin(a))>ground(vx,vz)+35,'crater rim');
}
for(const [x,z,h] of [...PLAN.villages,...PLAN.hamlets]){
  for(const dx of [-46,0,46])for(const dz of [-20,0,20])
    assert(Math.abs(ground(x+dx,z+dz)-h)<.2,'settlement grade at '+[x,z]);
}
assert(ground(0,-384)>7.9);
assert(ground(0,-384)>ground(0,-240)+4);
const fuji=PLAN.FUJI;
for(let i=0;i<12;i++){
  const a=i*Math.PI/6;
  assert(Math.abs(ground(fuji.x+18*Math.cos(a),fuji.z+18*Math.sin(a))-ground(fuji.x,fuji.z))<6);
}
assert(ground(-260,1548)>ground(-260,1356)+4);
// A continuous 650 m band of open water separates the main islands.
for (let x=-1650;x<=1100;x+=10) for (let z=450;z<=1100;z+=10) assert(ground(x,z)<PLAN.SEA, 'strait land at '+[x,z]);
assert(state.I88.bridgeEnd-state.I88.bridgeStart>=3*(364-216));
assert(ground(2220,324)>ground(2220,444)+2);
console.log({islandArea,craterFloor:ground(vx,vz)});

const {buildRoadRibbon,buildRoadGrid}=await import('../js/worldRoads.js');
for(const row of world.ROADS.filter(r=>/^rd\/(sv_grid|eg_grid|la_west|la_nsub[12]|jx_north)$/.test(r.id))){
  const {object}=buildRoadGrid(row);
  const road=object.children[0], points=road.geometry.attributes.position;
  for(let i=0;i<points.count;i+=13){
    const y=ground(road.position.x+points.getX(i), road.position.z+points.getZ(i));
    assert(Math.abs(points.getY(i)-y-.085)<.002,row.id);
  }
}
const rangeRoads=world.ROADS.filter(r=>r.id.startsWith('rd/desert_range_'));
assert.equal(rangeRoads.length,5);
for(const row of world.ROADS.filter(r=>rangeRoads.includes(r)||['rd/jx_pass','rd/jx_paddy','rd/eg_redrock','rd/frost_access','rd/westside_row','rd/hills_villas','rd/dz_route40','rd/dz_dustbowl'].includes(r.id))){
  const {pts}=buildRoadRibbon(row);
  for(let i=1;i<pts.length;i++){
    const a=pts[i-1], b=pts[i];
    assert(Math.abs(b.y-a.y)<.20*Math.hypot(b.x-a.x,b.z-a.z),row.id+' grade');
  }
}
for(const row of world.ROADS.filter(r=>r.path==='mountain'||/^rd\/la_(west_parkway|school_link|east_parkway|dock_link)$/.test(r.id))){
  const {pts,object}=buildRoadRibbon(row);
  assert(pts.length>2 && object.children.length>0,row.id);
  for(const p of pts)assert(Math.abs(ground(p.x,p.z)-p.y)<.2,row.id+' at '+p.z);
}

const air=PLAN.AIRFIELD;
for(let x=air.hangerX0;x<=air.rx1;x+=4){
  for(let z=air.rz-air.rh;z<=air.rz+air.rh;z+=3) assert(Math.abs(ground(x,z)-air.y)<.01,'air base');
}
assert.equal(PLAN.planBiome(air.spawnX,air.rz),'desert');
assert.equal(PLAN.planBiome(-870+PLAN.HILLS_DX,-505),'alpine');
assert.notEqual(PLAN.planBiome(-390,240),'alpine');
assert.notEqual(PLAN.planBiome(250,60),'desert');
const paddies=world.PLACEMENTS.filter(r=>r.prefab==='prop_paddy');
assert.equal(paddies.length,54);
for(const r of paddies){
  const water=world.WATER.find(w=>w.id==='wat/jp_'+r.id);
  assert(water.y>r.y && water.y<r.y+.4);
  for(const x of water.bounds.slice(0,2)) for(const z of water.bounds.slice(2))
    assert(Math.abs(ground(x,z)-r.y)<.1,r.id+' field grade');
}
const highrises=world.PLACEMENTS.filter(r=>r.prefab==='tower'&&r.noScale);
assert(highrises.filter(r=>r.at[0]>2000).length>=10);
assert(highrises.filter(r=>r.id.startsWith('ws/')).length>=4);
for(const r of highrises){
  assert.equal(r.program.reduce((sum,[,n])=>sum+n,0),r.floors-1);
  assert(Math.abs(ground(...r.at)-r.baseY)<.25,r.id+' foundation');
}
const {chunkGenerator,CHUNK_SIZE,FAR_SCALE,FAR_RANGE}=await import('../js/grass.js');
state.expandWorldBounds(-1800,3000,-2200,2200);
await import('../js/worldObjects/cityKit.js');
const {prefabs}=await import('../js/worldkit.js');
const {coverAt,clearCover,coverRect,coverRoad}=await import('../js/groundCover.js');
for(const r of world.PLACEMENTS.filter(r=>r.prefab==='lot')){
  const [x,z]=r.at;
  const lot=prefabs.lot.build({...r,xf:{x,z,y:r.y}});
  if(r.surface==='grass')assert.equal(lot.parts[0].m,'grass');
}
// Cedar Heights park has two intersecting paths and a central pond.
assert(coverAt(9,-470)?.grass);
assert(!coverAt(0,-470)?.grass);
const park=chunkGenerator(0,Math.floor(-470/CHUNK_SIZE));
let result;
do {result=park.next();} while(!result.done);
const lawn=result.value;
let blades=0;
for(let k=0;k<lawn.count;k++){
  const m=lawn.instanceMatrix.array, i=k*16;
  const layer=coverAt(m[i+12],m[i+14]);
  if(!layer)continue;
  assert(layer.grass && Math.abs(layer.y-m[i+13]-.015)<.001);
  blades++;
}
assert(blades>20);
console.log({blades});
clearCover();
// Both near blades and distant cards must stay off the strand.
coverRect(0,136,260,98,1,true);
for (const [cx,cz,level] of [[-4,7,0],[4,8,0],[0,2,1]]) {
  const beach=chunkGenerator(cx,cz,level);
  do {result=beach.next();} while(!result.done);
  assert(!result.value?.count,'grass on Sunnyvale sand');
}
clearCover();
// Even an explicitly painted lawn must stop at the freeway and diagonal pavement.
coverRect(state.I88.x,8,96,48,1,true);
coverRoad([{x:168,z:0},{x:184,z:16}],2);
assert.equal(coverAt(176,8).grass,false);
assert.equal(coverAt(176,1).grass,true);
let roadside=0;
for(let cx=8;cx<=11;cx++){
  const gen=chunkGenerator(cx,0);
  do {result=gen.next();} while(!result.done);
  const mesh=result.value;
  if(!mesh)continue;
  for(let i=0;i<mesh.count*16;i+=16){
    const m=mesh.instanceMatrix.array;
    assert(!state.onFreeway(m[i+12],m[i+14],.99));
    assert(coverAt(m[i+12],m[i+14]).grass);
    roadside++;
  }
  mesh.geometry.dispose();
  mesh.dispose();
}
assert(roadside>500);
assert(FAR_RANGE>=120);
const farRoad=chunkGenerator(Math.floor(state.I88.x/(CHUNK_SIZE*FAR_SCALE)),0,1);
do {result=farRoad.next();} while(!result.done);
const verge=result.value;
assert(verge?.count>0 && verge.userData.farMeadow);
assert.equal(verge.geometry.drawRange.count,6);
for(let i=0;i<verge.count*16;i+=16){
  const m=verge.instanceMatrix.array;
  assert(!state.onFreeway(m[i+12],m[i+14],1.99));
  assert.notEqual(coverAt(m[i+12],m[i+14])?.grass,false);
}
verge.geometry.dispose();
verge.dispose();
const seeds=lawn.geometry.attributes.aSeed.array;
assert(seeds.every((v,i)=>!i || v>=seeds[i-1]));
clearCover();
let tufts=0, high=0;
const begin=performance.now();
for(let cx=-20;cx<20;cx+=2)for(let cz=-38;cz<-22;cz+=2){
  const gen=chunkGenerator(Math.floor(cx*40/CHUNK_SIZE),Math.floor(cz*40/CHUNK_SIZE));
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
