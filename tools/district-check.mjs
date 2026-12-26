import {registerHooks} from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';

// Run the real placement, collision, loot and alarm paths without the WebGL renderer.
const items=fs.readFileSync('js/items.js','utf8');
const stubs={
  'assets.js':'import {Texture} from "three"; export const loadTexture=()=>new Texture(),onTextureUpgrade=()=>{},syncBrightnessBump=()=>{}',
  'levelData.js':'export const colorToHex=n=>n,terrainHeightOffset=()=>0',
  'engine.js':"import {Group,MeshStandardMaterial} from 'three';export const worldRoot=new Group(),invalidateShadows=()=>{},makeMat=color=>new MeshStandardMaterial({color})",
  'weather.js':'export const applyWetnessShader=()=>{}',
  'doors.js':'export const registerDoors=()=>{},resetDoors=()=>{},setMissionDoorPresent=()=>{}',
  'audio.js':'export const sfx={pickup(){},uiClick(){},smash(){}}',
  'propPlacement.js':'export const clearPlacedProps=()=>{}',
  'items.js':"import {gameState} from './state.js';import {Group} from 'three';export const buildLeftItemMesh=()=>new Group();"+
    items.slice(items.indexOf('export function addLeftItemToBag'),items.indexOf('export function dropLeftSlot'))+
    "import {querySolidBoxes} from './worldkit.js'; export const spawnParticles=()=>{};"+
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
Object.assign(hooks,{mpIsGuest:()=>false,mpWorldEvent(){},updateHUD(){},syncEquippedMeshes(){}});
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


// Use a minimal shell to exercise the same vault and collision state as a
// rendered bank. The browser checks use the full Sunnyvale placement.
const {addSolidBox,querySolidBoxes}=await import('../js/worldkit.js');
const gate=addSolidBox(5,7,0,3,-5,-4,'vault_door',false);
const vault={x:6,y:1.4,z:-4,gate,door:new Group()};
const loot={x:6,y:1.42,z:-8,label:'TAKE BULLION',mesh:new Group(),reward:1200};
allPlacements().set('sv/bank',{data:{vault,loot}});
security.install({spec:SYSTEMS.estates});
Object.assign(player,{x:6,y:.2,z:-3});
Object.assign(gameState,{hp:100,inCar:false,cash:0,introActive:false});
assert.match(aura.ahHint(),/BANK HEIST/);
aura.ahF();
security.update(2);
player.x=14;
security.update(2);
assert(!vault.open);
player.x=6;
aura.ahF();
security.update(3.1);
assert(vault.open && !querySolidBoxes(5,7,-5,-4).includes(gate));
player.z=-6.5;
aura.ahF();
assert.equal(gameState.cash,1200);
const save=hooks.saveHeists();
hooks.restoreHeists({});
assert(!vault.open && loot.mesh.visible && querySolidBoxes(5,7,-5,-4).includes(gate));
hooks.restoreHeists(save);
aura.ahF();
assert(vault.open && !loot.mesh.visible);
assert.equal(gameState.cash,1200);
player.x+=95;
AO.heat=0;
security.update(.1);
security.update(.1);
assert.equal(gameState.cash,1500);
console.log('Bank interruption, escape bonus and restoration passed');

const mission=await import('../js/worldSystems/demolition.js');
const {kingpinMissionHouse:house}=await import('../js/worldGenCities.js');
const pyramid=PLACEMENTS.find(r=>r.id==='rr/hideout');
assert(house?.kingpinTarget && house.selectable && pyramid?.half);
for (const row of [house,pyramid]) {
  const [x,z]=row.at;
  const box=addSolidBox(x-1,x+1,0,2,z-1,z+1,'test_wall',false);
  allPlacements().set(row.id,{row,object:new Group(),boxes:[box]});
}
Object.assign(gameState,{cash:0,kingpinJobReceived:true,leftHotbar:[{id:'dynamite',count:5},null,null,null,null]});
mission.restoreMission({});
assert.equal(gameState.kingpinStage,'house');
function finishSite(row) {
  const [x,z]=row.at;
  Object.assign(player,{x:x-(row.half||row.w/2)-1,z,y:row.y??row.baseY});
  for (let i=0;i<5;i++) {
    assert(mission.useMissionAction());
    if (i===2) mission.restoreMission({kingpinStage:gameState.kingpinStage,kingpinPlanted:3});
  }
  assert.equal(gameState.leftHotbar[0],null);
  assert(!mission.useMissionAction());
  player.x-=12;
  assert(mission.useMissionAction());
  const rec=allPlacements().get(row.id);
  assert(!rec.object.visible && rec.rubble.visible);
  assert(!querySolidBoxes(x-1,x+1,z-1,z+1).includes(rec.boxes[0]));
  assert(!mission.useMissionAction());
}
finishSite(house);
assert.equal(gameState.kingpinStage,'report');
mission.talkBusiness();
assert.equal(gameState.kingpinStage,'pyramid');
gameState.cash=9;
mission.talkBusiness();
assert.equal(gameState.leftHotbar[0],null);
gameState.cash=10;
mission.talkBusiness();
assert.equal(gameState.cash,0);
assert.equal(gameState.leftHotbar[0].count,5);
finishSite(pyramid);
assert.equal(gameState.kingpinStage,'briefing');
mission.restoreMission({kingpinStage:'complete'});
assert.equal(gameState.kingpinStage,'briefing');
assert(allPlacements().get(pyramid.id).rubble.visible);
gameState.cash=40;
gameState.kingpinStage='house';
for(const count of [-2, 0, .5, 5]) mission.talkBusiness(count);
assert.equal(gameState.cash,40);
mission.talkBusiness(3);
assert.equal(gameState.cash,10);
assert.equal(gameState.leftHotbar[0].count,15);
mission.restoreMission({kingpinStage:'house'});
assert(allPlacements().get(pyramid.id).object.visible && allPlacements().get(house.id).object.visible);
console.log('Dina objectives, supplies, charge counts and restoration passed');
