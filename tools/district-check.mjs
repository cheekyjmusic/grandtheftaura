import {registerHooks} from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';

// Run the real placement, collision, loot and alarm paths without the WebGL renderer.
const items=fs.readFileSync('js/items.js','utf8');
const stubs={
  'assets.js':'import {Texture} from "three"; export const setBrightnessBumpEnabled=()=>{},detailSurface=()=>{},loadTexture=()=>new Texture(),onTextureUpgrade=()=>{},syncBrightnessBump=()=>{}',
  'levelData.js':'export const colorToHex=n=>n,terrainHeightOffset=()=>0',
  'engine.js':"import {DirectionalLight,Group,MeshStandardMaterial,PerspectiveCamera} from 'three';export const regHigh=()=>{},realWindowGlassMat=new MeshStandardMaterial(),skyShaderMaterial={},sunDisc={material:{}},sunLight=new DirectionalLight(),camera=new PerspectiveCamera(),worldRoot=new Group(),invalidateShadows=()=>{},makeMat=(color,options={})=>new MeshStandardMaterial({color,transparent:options.transparent??false,opacity:options.opacity??1})",
  'weather.js':'export const applyWetnessShader=()=>{}',
  'audio.js':'export const sfx={playAt(){},explosion(){},pickup(){},uiClick(){},smash(){}}',
  'itemModels.js':"import {Mesh,BoxGeometry} from 'three'; export const itemModel=()=>new Mesh(new BoxGeometry(.08,.23,.08))",
  'items.js':"import {sfx} from './audio.js';import {gameState,player,hooks} from './state.js';import {Group} from 'three';import {detonatePlacedProps} from './propPlacement.js';export const buildDynamiteMesh=()=>new Group();"+
    "import {blastWindows} from './glass.js';import {breachWalls} from './breach.js';const chargeEffects=()=>{},shakeGround=()=>{};"+
    items.slice(items.indexOf('function chargeBlast('),items.indexOf('let rocketSequence'))+
    items.slice(items.indexOf('export const LEFT_ITEMS'),items.indexOf('  surfboard: {'))+"};"+
    items.slice(items.indexOf('let treatment = null'),items.indexOf('export function dropLeftSlot'))+
    "import {querySolidBoxes} from './worldkit.js'; export const spawnParticles=()=>{};"+
    items.slice(items.indexOf('export function traceSolid'),items.indexOf('const glassOrigin')),
  'water.js':'export const createWaterSurface=()=>{}',
  'worldTerrain.js':'export const groundYForProp=()=>0,maxTerrainOver=()=>0,resolveRowXZ=r=>({x:r.at[0],z:r.at[1]})',
  'foliage.js':"import {MeshStandardMaterial} from 'three';export const registerFoliage=()=>{},plantSpray=()=>{},barkMaterial=()=>new MeshStandardMaterial(),leafMaterial=barkMaterial,foliageDarkMaterial=barkMaterial",

  'vehicleAssets.js':'export const buildSportsCarMesh=()=>{},buildMotorcycleMesh=()=>{}',
  'shell.js':fs.readFileSync('js/worldObjects/shell.js','utf8').replace('export function neon(parent','export function neon(){} function skipSign(parent'),
  'wallDetail.js':'export const applyWallDetail=()=>{}'
};
registerHooks({
  resolve(id,ctx,next){
    if(id==='@dimforge/rapier3d-compat') return {shortCircuit:true,url:new URL('../vendor/rapier.js',import.meta.url).href};
    if(id.startsWith('three/addons/')) return {shortCircuit:true,url:new URL('../vendor/'+id.slice(13),import.meta.url).href};
    return id==='three'?{shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href}:next(id,ctx);
  },
  load(url,ctx,next){
    const source=stubs[url.split('/').pop()];
    return source?{format:'module',shortCircuit:true,source}:next(url,ctx);
  }
});
globalThis.document={getElementById:()=>null};
// Load the same interior and police GLBs used by the browser.
globalThis.window=globalThis.self=globalThis;
globalThis.ProgressEvent=class {};
const originalFetch=globalThis.fetch;
globalThis.fetch=async request=>new Response(await fs.promises.readFile(new URL(request.url)));
await Promise.all([import('../js/interiorModels.js'),import('../js/kingpinProps.js')]);
globalThis.fetch=originalFetch;
delete globalThis.window;
const {player,gameState,aura,AO,hooks}=await import('../js/state.js');
const {allPlacements}=await import('../js/worldkit.js');
const {PLACEMENTS,SYSTEMS,ROADS,WATER}=await import('../js/worldData.js');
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
const {EXTENT}=await import('../js/worldPlan.js');
waterZones.push({...EXTENT,landAware:true});
const {reserveFootprint}=await import('../js/worldkit.js');
const city=ROADS.find(r=>r.id==='rd/sv_grid');
const span=values=>Math.max(...values)-Math.min(...values);
assert.equal(span(city.ns.at)*span(city.ew.at),3*240*624,'Sunnyvale street grid area');
for (const x of city.ns.at.slice(0,-1)) for (const z of city.ew.at.slice(1)) {
  if (x>=-120) continue;
  const nextX=city.ns.at[city.ns.at.indexOf(x)+1];
  const nextZ=city.ew.at[city.ew.at.indexOf(z)-1];
  assert(PLACEMENTS.some(r=>r.id.startsWith('sv/west/') && r.prefab==='lot' &&
    r.at[0]===(x+nextX)/2 && r.at[1]===(z+nextZ)/2),'missing west block '+[x,z]);
}
for (const r of ROADS.filter(r=>r.id.startsWith('rd/desert_') && r.prefab==='road_run')) {
  const [x,z]=r.at;
  reserveFootprint(x-r.w/2-1,x+r.w/2+1,z-r.d/2-1,z+r.d/2+1);
}
const {Group}=await import('three');
const {buildTower,makeTowerLobby,makeTowerFloor}=await import('../js/worldObjects/towers.js');
const {plankMaterial}=await import('../js/worldObjects/planks.js');
for(const {ns,ew} of ROADS.filter(r=>/^rd\/(jx|la|sv)_/.test(r.id)&&r.prefab==='road_grid')){
  if(ns) for(const x of ns.at) reserveFootprint(x-ns.w/2-1,x+ns.w/2+1,ns.c-ns.d/2-1,ns.c+ns.d/2+1);
  if(ew) for(const z of ew.at) reserveFootprint(ew.c-ew.d/2-1,ew.c+ew.d/2+1,z-ew.w/2-1,z+ew.w/2+1);
}
for(const row of PLACEMENTS.filter(r=>r.prefab==='tower'&&(r.noScale||r.id.startsWith('sv/')))){
  const tower=buildTower({...row,x:row.at[0],z:row.at[1],a:row.style,frameHex:row.frame,glassHex:row.glass});
  assert(tower,row.id);
  assert.equal(tower.floorPads.length,row.floors);
  if(row.style==='round'){
    assert(tower.boxes.some(b=>b.tag==='tower_wall'&&b.oriented),row.id+' curved walls');
    assert(tower.floorPads.at(-1).scale<tower.floorPads[1].scale,row.id+' setbacks');
  }
  if(/^(la|sv)\//.test(row.id)){
    let bays=0, lobbyPanes=0;
    tower.group.traverse(m=>{
      if(!m.isInstancedMesh||!m.material.userData.buildingWindow)return;
      if(m.material.transparent)lobbyPanes+=m.count;
      else if(m.material.depthWrite)bays+=m.count;
      assert(m.instanceMatrix.array.every(Number.isFinite),row.id+' window transforms');
    });
    assert(bays>100,row.id+' reflective breakable window bays');
    assert(lobbyPanes>=5,row.id+' transparent lobby glazing');
  }
  const lobby=new Group(), upper=new Group();
  makeTowerLobby(tower,lobby);
  makeTowerFloor(tower,2,upper);
  assert(lobby.children.length && upper.children.length,row.id+' interior');
  const wood=upper.children.find(m=>m.material===plankMaterial('walnut'));
  assert(wood?.isInstancedMesh && wood.receiveShadow,row.id+' dining floor');
  const xf=wood.instanceMatrix.array;
  assert(xf[13]+xf[5]/2>.10,row.id+' dining finish must clear the marble slab');
}
console.log('Tokyo, Westside, Sunnyvale and Los Aura tower placement, glazing, lobbies and upper floors passed');

await import('../js/worldObjects/index.js');
const {place}=await import('../js/worldkit.js');
const {setDoorOpenRemote}=await import('../js/doors.js');
const {collidesHorizontally,computeSupportFloor}=await import('../js/state.js');
// Test the full routes with open leaves, including a little steering tolerance.
// Sweep each axis-aligned segment against local solids before world rotation.
const { getPrefab } = await import('../js/worldkit.js');
const homes = PLACEMENTS.filter(r => r.prefab === 'bld_house');
let fenced = 0, eastgate = 0;
for (const row of homes) {
  const [x,z] = row.at;
  const {parts, solids, doors} = getPrefab(row.prefab).build({...row, xf:{x,z}});
  assert.equal(doors.length,3,row.id);
  assert(doors.every(d => d.w >= 1.6 && d.h >= 2.3),row.id);
  assert(parts.every(p => p.p.every(Number.isFinite) && p.s.every(v => v>0)),row.id);
  const entry = doors[0].p[0], partition = doors[1].p[2], aisle = partition+.72;
  const radius = player.radius+.1;
  function walk(x1,z1,x2,z2) {
    const hit = solids.find(({b}) => b[2]<player.height+.08 && b[3]>.16 &&
      Math.max(x1,x2)+radius>b[0] && Math.min(x1,x2)-radius<b[1] &&
      Math.max(z1,z2)+radius>b[4] && Math.min(z1,z2)-radius<b[5]);
    assert(!hit, row.id+' blocked by '+JSON.stringify(hit)+' on '+[x1,z1,x2,z2]);
  }
  walk(entry,row.d/2+(row.setback??1.5),entry,aisle);
  for (const destination of [doors[1].p[0],doors[2].p[0],row.w*.33]) {
    walk(entry,aisle,destination,aisle);
    walk(destination,aisle,destination,partition-.9);
  }
  if (row.id.startsWith('eg/')) {
    eastgate++;
    assert(parts.some(p=>p.g==='yardGrass'));
    if (solids.some(s=>s.tag==='yard_fence')) fenced++;
  }
}
assert(fenced>0 && fenced<eastgate);
console.log('Open door routes passed in',homes.length,'houses, including',eastgate,'Eastgate yards with',fenced,'gates');

for(const row of PLACEMENTS.filter(r=>r.prefab==='palm_house')){
  const rec=place(row);
  assert(rec,row.id);
  const [x,z]=row.at, facing=Math.cos(row.ry);
  const clear=(dx,dz,dy)=>!collidesHorizontally(x+dx*facing,z+dz*facing,row.y+dy,1.9,.32);
  for(let i=0;i<3;i++) setDoorOpenRemote(row.id+'#'+i,true);
  assert(clear(0,9.5,.08)&&clear(3,-9.3,.08)&&clear(0,5,4.48),row.id+' passages');
  if(row.strand!==undefined) assert(clear(-10,-9.5,4.48),row.id+' balcony');
  const steps=rec.boxes.filter(b=>b.tag==='stairs');
  assert.equal(steps.length,22);
  for(const step of steps){
    const sx=(step.minX+step.maxX)/2, sz=(step.minZ+step.maxZ)/2;
    assert(!collidesHorizontally(sx,sz,step.maxY,1.9,.32),row.id+' stair clearance');
    assert(Math.abs(computeSupportFloor(sx,sz,step.maxY,.25)-step.maxY)<.21);
  }
  if(row.pool){
    const pool=WATER.find(w=>w.id==='wat/'+row.id+'/pool');
    assert(pool?.prefab==='water_surface'&&pool.y-pool.bed>1.2);
    assert(pool.bounds[2]<z-15.5*facing&&pool.bounds[3]>z-15.5*facing);
    for(let i=0;i<8;i++) assert(clear(3,-9.9-i*.28,(i+1)*.2),row.id+' pool steps');
  }
}
console.log('Palm Heights house entrances, stairs and swimming pools passed');
const hillside=PLACEMENTS.filter(r=>r.prefab==='la_home'&&r.approach);
assert(hillside.some(r=>r.y>100));
assert(ROADS.some(r=>r.id.startsWith('rd/la_hills_')&&r.bulb));
for(const row of hillside.filter(r=>Math.abs(Math.sin(2*r.ry))>.6).slice(0,32)){
  const rec=place(row);
  assert.equal(rec.xf.ry,row.ry);
  setDoorOpenRemote(row.id+'#0',true);
  const [x,z]=row.at,c=Math.cos(row.ry),s=Math.sin(row.ry);
  assert(!collidesHorizontally(x+s*row.d/2,z+c*row.d/2,row.y+.08,1.9,.32),row.id+' entry');
  assert(collidesHorizontally(x+c*row.w/2,z-s*row.w/2,row.y+.08,1.9,.32),row.id+' wall');
}
console.log('Hillside grades, cul-de-sacs and angled house collisions passed');


// Build the real bank without canvas signs or a WebGL renderer.
const {addSolidBox,querySolidBoxes}=await import('../js/worldkit.js');
const {buildReserveBank,BUILDING_BUILDERS}=await import('../js/worldObjects/buildings.js');
const {worldRoot}=await import('../js/engine.js');
const {buildingLods}=await import('../js/state.js');
const {beginWorldView,endWorldView}=await import('../js/perfCull.js');
const {PerspectiveCamera}=await import('three');
const viewCamera=new PerspectiveCamera(65,1.6,.1,400);
const lodCount=buildingLods.length;
const condos=PLACEMENTS.filter(r=>r.prefab==='penthouse');
assert.equal(condos.length,10);
for (const row of condos) {
  const {object,boxes}=BUILDING_BUILDERS.penthouse(row);
  const [apartments,suite]=object._rooms.map(r=>r.group);
  const h=row.floors*3.6;
  const stairs=boxes.filter(b=>b.tag==='stair');
  assert.equal(stairs.length,18*row.floors);
  const treads=apartments.children.filter(m=>m.material===plankMaterial('oak'));
  assert.equal(treads.length,1,'A single plank batch covers the whole stairwell');
  assert.equal(treads[0].count,stairs.length);
  assert.equal(object.children.find(m=>m.material===plankMaterial('oak'))?.count,1+3*(row.floors-1));
  assert.equal(object.children.find(m=>m.material===plankMaterial('deck'))?.count,3);
  assert(apartments.children.some(m=>m.geometry.userData.shared && m.count===row.floors));
  function view(x,y,z,tx,ty,tz,lower,upper) {
    viewCamera.position.set(x,y,z).add(object.position);
    viewCamera.lookAt(tx+object.position.x,ty+object.position.y,tz+object.position.z);
    beginWorldView(worldRoot,viewCamera,null);
    try {
      assert(worldRoot.children.includes(object) && object.visible);
      assert.equal(apartments.visible,lower);
      assert.equal(suite.visible,upper);
      assert(querySolidBoxes(stairs[0].minX,stairs[0].maxX,stairs[0].minZ,stairs[0].maxZ).includes(stairs[0]));
    } finally { endWorldView(worldRoot); }
    assert(apartments.visible && suite.visible);
  }
  view(0,3,130,0,5,0,true,true);
  view(0,3,-130,0,5,0,false,false);
  view(0,1,0,0,1,-5,true,false);
  view(row.w, h-1.5,-2,0,h+1.5,-2,false,true);
  view(-row.w/2+1.5,h+1,0,-row.w/2+1.5,h,0,true,false);
  view(0,h+1,-2,0,h+1,-5,false,true);
}
assert.equal(buildingLods.length,lodCount);
console.log('Sunnyvale facades, windows, rooftop stairs, furniture batches and collision passed');

const bank=buildReserveBank(0,-96);
const {vault,loot}=bank;
const {gate}=vault;
const indexed=b=>querySolidBoxes(b.minX,b.maxX,b.minZ,b.maxZ).includes(b);
allPlacements().set('sv/bank',{data:bank});
security.install({spec:SYSTEMS.estates});
Object.assign(player,{x:vault.security.x,y:.2,z:vault.security.z+1});
Object.assign(gameState,{hp:100,inCar:false,cash:0,introActive:false});
assert.match(aura.ahHint(),/STEEL DOOR/);
aura.ahF();
assert(vault.security.open && !indexed(vault.security.gate));
AO.heat=0;
let dispatches=0;
hooks.dispatchBankPolice=()=>dispatches++;
// Walk between crossed pairs, changing lanes halfway between emitters.
const route=[[10,-2],[10,-7.6],[4,-7.6],[4,-2.4],[0,-2.4],
  [0,-7.6],[-4,-7.6],[-4,-2.4],[-10,-2.4],[-10,-7.5]];
for(let i=1;i<route.length;i++){
  const [x,z]=route[i-1], [tx,tz]=route[i];
  for(let step=0;step<=60;step++){
    player.x=x+(tx-x)*step/60;
    player.z=-96+z+(tz-z)*step/60;
    security.update(.016);
    assert.equal(AO.heat,0);
  }
}
assert.equal(dispatches,0);
assert.equal(vault.lasers.length,8);
const laser=vault.lasers[0];
const mid=laser.a.clone().lerp(laser.b,.5);
Object.assign(player,{x:mid.x,z:mid.z});

security.update(.016);
assert.equal(AO.heat,5);
security.update(.016);
assert.equal(dispatches,1);
assert.equal(vault.lockdown.air.length,2);
for(const heli of vault.lockdown.air) assert(heli.parent && heli.getObjectByName('Rotor').rotation.y!==0);
assert(indexed(vault.lockdown.gate) && vault.lockdown.door.visible);
const {indexWindows,hitWindow}=await import('../js/glass.js');
const {Vector3}=await import('three');
indexWindows(bank.object,[]);
const panes=bank.boxes.filter(b=>b.tag==='window_glass');
assert.equal(panes.length,18);
for(const pane of [panes[0],panes[6],panes[11],panes[16]]){
  const center=new Vector3((pane.minX+pane.maxX)/2,1.6,(pane.minZ+pane.maxZ)/2);
  const dir=pane.maxX-pane.minX<.2 ? new Vector3(Math.sign(center.x),0,0) : new Vector3(0,0,1);
  assert(indexed(pane));
  assert(Number.isFinite(hitWindow(center.clone().addScaledVector(dir,-2),dir,3)));
  assert(!indexed(pane));
  const obstacles=querySolidBoxes(center.x-.35,center.x+.35,center.z-.35,center.z+.35);
  assert(!obstacles.some(b=>b.maxY>.4 && b.minY<2 &&
    b.minX<center.x+.35 && b.maxX>center.x-.35 && b.minZ<center.z+.35 && b.maxZ>center.z-.35));
}
assert.equal(panes.filter(indexed).length,14);
Object.assign(player,{x:vault.x,z:vault.z+1});
aura.ahF();
security.update(4);
hooks.bankBlast({x:vault.x+3,y:1,z:vault.z});
assert(!vault.open);
const {placeProp}=await import('../js/propPlacement.js');
const {addDynamite,useLeftHandItem}=await import('../js/items.js');
const {camera}=await import('../js/engine.js');
Object.assign(gameState,{screen:'playing',activeRightWeapon:'dynamite',thirdPerson:0,
  leftHotbar:[{id:'detonator'}],activeLeftSlot:0,inventoryOpen:false});
addDynamite(1);
camera.position.set(player.x,1.45,player.z);
camera.lookAt(player.x,1.45,gate.maxZ);
assert(placeProp());
assert.equal(gameState.dynamiteCount,0);
assert(!vault.open);
useLeftHandItem();
assert(vault.open && !indexed(gate));
player.z=loot.z+1.5;
aura.ahF();
const reward=vault.loot.reward;
assert(reward>=100 && reward<=1000);
assert.equal(gameState.cash,reward);
const save=hooks.saveHeists();
hooks.restoreHeists({});
assert(!vault.open && loot.mesh.visible && indexed(gate));
hooks.restoreHeists(save);
aura.ahF();
assert(vault.open && !loot.mesh.visible);
assert.equal(gameState.cash,reward);
hooks.bankMidnight();
security.update(.1);
assert(vault.open && loot.mesh.visible);
player.x+=95;
AO.heat=0;
security.update(.1);
security.update(.1);
assert(!vault.open && !vault.security.open);
assert(!indexed(vault.lockdown.gate) && !vault.lockdown.door.visible);
assert.equal(gameState.cash,reward+300);
console.log('Bank laser route, lockdown, glass escape, blast, refill, escape bonus and restoration passed');

const mission=await import('../js/worldSystems/demolition.js');
const {kingpinMissionHouse:house}=await import('../js/worldGenCities.js');
const pyramid=PLACEMENTS.find(r=>r.id==='rr/hideout');
assert(house?.kingpinTarget && house.selectable && pyramid?.half);
for (const row of [house,pyramid]) {
  const [x,z]=row.at;
  const wall=x-(row.half||row.w/2);
  const y=row.y??row.baseY;
  const box=addSolidBox(wall,wall+1,y,y+3,z-1,z+1,'test_wall',false);
  allPlacements().set(row.id,{row,object:new Group(),boxes:[box]});
}
Object.assign(gameState,{screen:'playing',cash:0,kingpinJobReceived:true,leftHotbar:[null,null],thirdPerson:0});
assert(mission.giveDetonator());
addDynamite(5);
mission.restoreMission({});
assert.equal(gameState.kingpinStage,'house');
function finishSite(row) {
  const [x,z]=row.at;
  Object.assign(player,{x:x-(row.half||row.w/2)-1,z,y:row.y??row.baseY});
  gameState.activeRightWeapon='fists';
  assert(!placeProp());
  gameState.activeRightWeapon='dynamite';
  assert.equal(hooks.missionPrompt().key,'LMB');
  useLeftHandItem();
  assert.equal(gameState.dynamiteCount,5);
  camera.rotation.y=-Math.PI/2;
  for (let i=0;i<5;i++) {
    camera.position.set(player.x,player.y+1,z+i*.2);
    assert(placeProp());
    assert(!placeProp());
    if (i===2) mission.restoreMission({...gameState});
  }
  assert.equal(gameState.dynamiteCount,0);
  assert(!gameState.rightWeapons.includes('dynamite'));
  assert(!hooks.detonateMission());
  player.x-=12;
  gameState.activeLeftSlot=1;
  useLeftHandItem();
  assert.equal(gameState.kingpinPlanted,5);
  gameState.activeLeftSlot=0;
  assert.equal(hooks.missionPrompt().key,'U');
  useLeftHandItem();
  assert.equal(gameState.leftHotbar[0].id,'detonator');
  const rec=allPlacements().get(row.id);
  assert(!rec.object.visible && rec.rubble.visible);
  assert(!querySolidBoxes(rec.boxes[0].minX,rec.boxes[0].maxX,z-1,z+1).includes(rec.boxes[0]));
  assert(!hooks.detonateMission());
}
finishSite(house);
assert.equal(gameState.kingpinStage,'report');
mission.talkBusiness();
assert.equal(gameState.kingpinStage,'pyramid');
gameState.cash=9;
mission.talkBusiness();
assert.equal(gameState.dynamiteCount,0);
gameState.cash=10;
mission.talkBusiness();
assert.equal(gameState.cash,0);
assert.equal(gameState.dynamiteCount,5);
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
assert.equal(gameState.dynamiteCount,15);
mission.restoreMission({kingpinStage:'house'});
assert(allPlacements().get(pyramid.id).object.visible && allPlacements().get(house.id).object.visible);
console.log('Dina objectives, supplies, charge counts and restoration passed');

// Exercise the same batched homes, gates and tower adapter as the live world.
await (await import('@dimforge/rapier3d-compat')).default.init();
const damage=await import('../js/worldSystems/buildingDamage.js');
const {flushWorld}=await import('../js/worldkit.js');
const {registerLegacyBuilders}=await import('../js/worldObjects/index.js');
const {planHeight,SEA,regionWeights}=await import('../js/worldPlan.js');
for(const x of [-90,-50,-15,10,45,75,100,120]) {
  assert(planHeight(x,155)>SEA,'dry beach at '+x);
  assert(regionWeights(x,145,planHeight(x,145)).shore>.95,'sand at '+x);
}
for(const r of PLACEMENTS.filter(r=>/^sc\/(sailboat|buoy|rowboat)/.test(r.id))) {
  assert(planHeight(...r.at)<SEA,r.id+' afloat');
}
const strand=PLACEMENTS.filter(r=>r.strand!==undefined);
assert.equal(strand.length,3);
for(const gate of PLACEMENTS.filter(r=>r.id.startsWith('sv/strand_gate_'))) {
  assert.equal(place(gate).boxes[0].tag,'manor_gate');
}
registerLegacyBuilders({tower:buildTower});
const testTower=place({...PLACEMENTS.find(r=>r.id==='sv/tw_06'),id:'test/tower',at:[-1800,200],baseY:.2});
assert(testTower?.data?.tower);
const [home,neighbor]=strand.map(r=>allPlacements().get(r.id));
const missileTower=place({...testTower.row,id:'test/missile',at:[-2150,200]});
const bombFactory=place({id:'test/nuke',prefab:'bld_warehouse',at:[-2300,200],y:.2,w:30,d:20,h:9});
const factory=place({id:'test/factory',prefab:'bld_warehouse',at:[-1600,200],y:.2,w:30,d:20,h:9});
flushWorld(worldRoot);
const wall=factory.boxes[0];
const charge={x:(wall.minX+wall.maxX)/2,y:wall.minY+.1,z:(wall.minZ+wall.maxZ)/2};
for(let i=1;i<=3;i++){
  hooks.structureBlast(charge);
  assert.equal(!!factory.destroyed,i===3);
}
const shared=home.damageMeshes.find(m=>m.structureOwners.includes(neighbor));
assert(shared,'test must exercise shared housing batches');
const houseBoxes=[...home.boxes];
const target=home.row.at;
const strandGate=allPlacements().get(home.row.gateId);
const gateBox=strandGate.boxes[0];
assert(indexed(gateBox));
function playBlast(x,y,z) {
  Object.assign(player,{x,y,z});
  gameState.activeRightWeapon='dynamite';
  camera.position.set(x,y+1,z);
  camera.lookAt(x+1,y+1,z);
  assert(placeProp(),'game placement');
  useLeftHandItem();
}
playBlast(target[0]-15.5,home.row.y,target[1]);
assert(!strandGate.object.visible && !indexed(gateBox));
assert(home.destroyed && !neighbor.destroyed && !home.boxes.length);
assert(!houseBoxes.some(indexed) && neighbor.boxes.every(indexed));
for(let i=0;i<shared.structureOwners.length;i++){
  const owner=shared.structureOwners[i];
  if(owner!==home && owner!==neighbor) continue;
  assert.equal(shared.instanceMatrix.array[i*16+13]===0,owner===home);
}
const sk=testTower.data.tower;
const impact={x:sk.minX,y:sk.baseY+10,z:sk.z};
hooks.structureBlast(impact);
assert(!testTower.destroyed,'upper facade cannot trigger collapse');
hooks.sampleTerrainCached=()=>sk.baseY;
playBlast(sk.minX-1.5,sk.baseY,sk.z);
assert(sk.destroyed && !sk.boxes.length && sk.group.visible);
let crushed=false, fatal=0;
hooks.crushCars=touches=>{
  assert(!touches({x:sk.maxX+8,y:sk.baseY,z:sk.z},1,2,2));
  crushed ||= touches({x:sk.minX-10,y:sk.baseY,z:sk.z},1,2,2);
};
hooks.crushPlayer=()=>fatal++;
Object.assign(player,{x:sk.minX-10,y:sk.baseY,z:sk.z});
damage.update(.85);
assert(!crushed && !fatal);
assert(sk.group.position.y>sk.baseY && sk.group.scale.y===1 && Math.abs(sk.group.rotation.z)>.001);
assert(Math.abs(sk.group.position.y-sk.w/2*Math.sin(sk.group.rotation.z)-sk.baseY)<.001);
damage.update(10);
assert(crushed && fatal===1);
assert(!sk.group.visible);
damage.reset();
delete hooks.crushCars;
const mt=missileTower.data.tower;
const barrierX=mt.maxX+10;
addSolidBox(barrierX,barrierX+4,0,mt.h+100,mt.z-200,mt.z+200,'test_wall',false);
hooks.structureBlast({x:mt.minX,y:mt.baseY+mt.h*.7,z:mt.z},'missile',22);
assert(missileTower.destroyed && !bombFactory.destroyed);
const sections=worldRoot.children.find(m=>m.isInstancedMesh && m.position.x===mt.x && m.count>12 && !m.visible);
assert(sections);
damage.update(1.4);
assert(sections.visible && !mt.group.visible,'wall causes early fracture');
const {Mesh,BoxGeometry,Matrix4}=await import('three');
const transform=new Matrix4();
for(let frame=0;frame<90;frame++){
  damage.update(.1);
  for(let k=0;k<sections.count;k++) {
    sections.getMatrixAt(k,transform);
    assert(transform.elements[12]+mt.x<barrierX+4,'fragment crossed solid wall');
  }
}
hooks.structureBlast({x:-2200,y:1,z:200},'nuke',280);
damage.update(.1);
assert(!bombFactory.destroyed,'shockwave travels outward');
damage.update(.7);
assert(bombFactory.destroyed,'nuclear shock bypasses factory resistance');
damage.reset();
console.log('Aerial strike, obstacle deflection and nuclear shockwave passed');
const car={root:new Mesh(new BoxGeometry(2,2,4))};
car.root.position.set(-1700,1.2,200);
worldRoot.add(car.root);
hooks.vehicleSurface=ray=>{
  car.root.updateMatrixWorld();
  return {vehicle:car,hit:ray.intersectObject(car.root)[0]};
};
let launched=false;
hooks.vehicleBlast=(p,target)=>{
  assert.equal(target,car);
  assert(Math.abs(p.z-210)<.01);
  launched=true;
};
addDynamite(1);
Object.assign(player,{x:-1703,y:.2,z:200});
gameState.activeRightWeapon='dynamite';
camera.position.set(player.x,1.2,200);
camera.lookAt(car.root.position);
assert(placeProp());
assert.equal(car.root.children.length,1);
car.root.position.z+=10;
useLeftHandItem();
assert(launched && !car.root.children.length);
console.log('Factory resistance and moving car charges passed');
console.log('Sunnyvale shoreline, strand gates, isolated batch damage and tower collapse passed');

// Verify each imported footprint actually compiles through the game's prefab
// registry. Include the yard props so missing tree assets/colliders fail too.
{
  const {montBuildings}=await import('../js/montData.js');
  const rows=PLACEMENTS.filter(r=>r.id.startsWith('mont/'));
  const homes=rows.filter(r=>r.prefab==='mont_house');
  const shells=rows.filter(r=>r.prefab==='mont_shell');
  const site=rows.find(r=>r.prefab==='garmar_plaza');
  assert(site && shells.some(r=>r.plaza));
  const signage=getPrefab(site.prefab).build({...site,xf:{y:site.y}}).parts.filter(p=>p.geometry);
  assert(new Set(signage.map(p=>p.geometry)).size===5);
  for(const p of signage) assert(p.geometry.attributes.position.array.every(Number.isFinite));
  assert.equal(new Set(homes.map(r=>r.variant)).size,5);
  assert.equal(homes.length+shells.length,montBuildings.length);
  assert.equal(homes.length,montBuildings.filter(([t])=>['house','residential','apartments'].includes(t)).length);
  assert(rows.some(r=>r.prefab==='prop_tree'));
  assert(rows.some(r=>r.prefab==='prop_palm'));
  for (const row of rows) {
    const rec=place(row);
    assert(rec?.instances && rec.boxes.length,row.id);
    assert.equal(rec.xf.ry,row.ry??0,row.id);
    if (row.prefab==='mont_house') assert(rec.boxes.some(b=>b.tag==='building_floor'),row.id);
  }
  console.log("Mont' Aura placement and collisions passed for",homes.length,"homes and",shells.length,"shells");
}
