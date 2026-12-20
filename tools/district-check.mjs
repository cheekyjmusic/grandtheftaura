import {registerHooks} from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';

// Run the real placement, collision, loot and alarm paths without the WebGL renderer.
const items=fs.readFileSync('js/items.js','utf8');
const stubs={
  'assets.js':'import {Texture} from "three"; export const loadTexture=()=>new Texture(),onTextureUpgrade=()=>{},syncBrightnessBump=()=>{}',
  'levelData.js':'export const colorToHex=n=>n,terrainHeightOffset=()=>0',
  'engine.js':"import {Group,MeshStandardMaterial} from 'three';export const worldRoot=new Group(),makeMat=color=>new MeshStandardMaterial({color})",
  'weather.js':'export const applyWetnessShader=()=>{}',
  'doors.js':'export const registerDoors=()=>{},resetDoors=()=>{}',
  'audio.js':'export const sfx={pickup(){}}',
  'items.js':"import {querySolidBoxes} from './worldkit.js'; export const spawnParticles=()=>{};"+
    items.slice(items.indexOf('export function traceSolid'),items.indexOf('const glassOrigin')),
  'water.js':'export const createWaterSurface=()=>{}',
  'worldTerrain.js':'export const resolveRowXZ=r=>({x:r.at[0],z:r.at[1]})',
  'foliage.js':"import {MeshStandardMaterial} from 'three';export const plantSpray=()=>{},barkMaterial=()=>new MeshStandardMaterial(),leafMaterial=barkMaterial,foliageDarkMaterial=barkMaterial",
  'shell.js':'export const neon=()=>{}',
  'wallDetail.js':'export const applyWallDetail=()=>{}'
};
registerHooks({
  resolve(id,ctx,next){
    return id==='three'?{shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href}:next(id,ctx);
  },
  load(url,ctx,next){
    const source=stubs[url.split('/').pop()];
    return source?{format:'module',shortCircuit:true,source}:next(url,ctx);
  }
});
globalThis.document={getElementById:()=>null};
const {player,gameState,aura,AO,hooks}=await import('../js/state.js');
const {allPlacements}=await import('../js/worldkit.js');
const {PLACEMENTS,SYSTEMS,ROADS}=await import('../js/worldData.js');
const {buildEstateHouse}=await import('../js/worldObjects/estates.js');
const security=await import('../js/worldSystems/estates.js');
Object.assign(hooks,{mpIsGuest:()=>false,mpWorldEvent(){},updateHUD(){}});
const villas=PLACEMENTS.filter(r=>r.prefab==='estate_house');
for(const row of villas){
  const data=buildEstateHouse(row);
  assert.equal(data.cameras.length,3);
  assert(data.interior.children.length>100);
  allPlacements().set(row.id,{data});
}
security.install({spec:SYSTEMS.estates});
assert.equal(aura.estates.houses.length,8);
for(const row of villas.filter(r=>r.forceMansion)){
  const {loot,safe,cameras}=allPlacements().get(row.id).data;
  const cash=gameState.cash;
  Object.assign(player,{x:loot.x+1,y:row.baseY+.24,z:loot.z});
  assert.match(aura.ahHint(),/SCULPTURE/);
  aura.ahF();
  assert(AO.heat>=2 && AO.estateAlarm);
  aura.ahF();
  assert.equal(gameState.cash,cash+loot.reward);
  assert(!loot.mesh.visible);
  Object.assign(player,{x:safe.x,y:row.baseY+.24,z:safe.z+1.2});
  assert.equal(aura.ahHint(),'');
  player.y=row.baseY+4;
  assert.match(aura.ahHint(),/SAFE/);
  aura.ahF();
  assert.equal(gameState.cash,cash+loot.reward+SYSTEMS.estates.safeReward);
  const camera=cameras[2];
  Object.assign(player,{x:camera.x+1,z:camera.z+3,y:row.baseY+.2});
  security.update(.1);
  assert(AO.estateAlarm.spotted);
  player.x+=60;
  security.update(.1);
  assert(!AO.estateAlarm.spotted);
}
console.log('Estate interiors, loot, alarms and cameras passed');

const {waterZones}=await import('../js/state.js');
waterZones.push({minX:-2650,maxX:4150,minZ:-2750,maxZ:3150});
const {reserveFootprint}=await import('../js/worldkit.js');
const {Group}=await import('three');
const {buildTower,makeTowerLobby,makeTowerFloor}=await import('../js/worldObjects/towers.js');
for(const {ns,ew} of ROADS.filter(r=>r.id.startsWith('rd/jx_')&&r.ns)){
  for(const x of ns.at) reserveFootprint(x-ns.w/2-1,x+ns.w/2+1,ns.c-ns.d/2-1,ns.c+ns.d/2+1);
  for(const z of ew.at) reserveFootprint(ew.c-ew.d/2-1,ew.c+ew.d/2+1,z-ew.w/2-1,z+ew.w/2+1);
}
for(const row of PLACEMENTS.filter(r=>r.prefab==='tower'&&r.noScale)){
  const tower=buildTower({...row,x:row.at[0],z:row.at[1],a:row.style,frameHex:row.frame,glassHex:row.glass});
  assert(tower,row.id);
  assert.equal(tower.floorPads.length,row.floors);
  const lobby=new Group(), upper=new Group();
  makeTowerLobby(tower,lobby);
  makeTowerFloor(tower,2,upper);
  assert(lobby.children.length && upper.children.length,row.id+' interior');
}
console.log('Tokyo and Westside tower placement, lobbies and upper floors passed');

