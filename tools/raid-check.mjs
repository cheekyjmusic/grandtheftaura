import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import {planHeight,planBiome} from '../js/worldPlan.js';

const stubs={
  'state.js':`export const player={},gameState={rightWeapons:[],kingpinJobReceived:true},hooks={},meteorDrop={},SFY=-9,
    pushFeed=()=>{},terrainH=()=>30;`,
  'engine.js':"import * as T from 'three';export const camera=new T.PerspectiveCamera(),worldRoot=new T.Group(),canvas={}",
  'worldGenCities.js':'export const kingpinFactory={at:[0,0],y:0,d:24,w:24}',
  'worldkit.js':'export const boxes=new Set(),addSolidBox=(...b)=>{boxes.add(b);return b},removeSolidBoxes=list=>list.forEach(b=>boxes.delete(b))',
  'characterModels.js':`import {Group} from 'three';
    export function buildCharacterRig(){
      const tpRig=new Group(),rig={tpRig};
      for(const k of 'hip head torso legL legR kneeL kneeR armL armR elbowL elbowR handL handR'.split(' ')){
        rig[k]=new Group();tpRig.add(rig[k]);
      }
      return rig;
    }`,
  'audio.js':'export const sfx={explosion(){},smash(){}}',
  'items.js':'export let addDynamite,buildDynamiteMesh,buildLeftItemMesh,buildRightWeaponMesh,grantRightWeapon,traceSolid;export function spawnParticles(){}',
  'kingpinProps.js':'export let kingpinProp,rifleTable',
  'blast.js':'export let beginBlast,playBlast;export function clearBlast(){}',
  'cargo.js':'export let cargoPrompt,useCargo;export function restoreCargo(){} export function updateCargo(){}',
  'demolition.js':"import {gameState} from '../state.js';export let giveDetonator,talkBusiness,objective;export function restoreMission(s){Object.assign(gameState,s)}"
};
registerHooks({
  resolve(id,c,next){return id==='three'?{url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}:next(id,c)},
  load(url,c,next){
    const source=stubs[url.split('/').pop()];
    if(source)return {format:'module',source,shortCircuit:true};
    const result=next(url,c);
    if(url.endsWith('/kingpin.js'))return {...result,format:'module',source:result.source+`
      stackPosition=vec(0,0,0);bossPosition=vec(0,0,-9);hideout=new THREE.Group();rig=buildCharacterRig();
      kingpin=rig.tpRig;hideout.add(kingpin);stack=new THREE.Group();rifle=new THREE.Group();`};
    return result;
  }
});
const elements={};
globalThis.document={body:{classList:{toggle(){}}},getElementById:id=>elements[id]??={style:{}}};
const {updateKingpin,kingpinKey}=await import('../js/worldSystems/kingpin.js');
const {player,gameState:g,hooks}=await import('../js/state.js');
const {boxes}=await import('../js/worldkit.js');
const actor=(await import('../js/characterModels.js')).buildCharacterRig();
function run(seconds){
  for(let i=0;i<seconds*30;i++)updateKingpin(1/30,actor);
}
assert.equal(planBiome(2300,-1200),'desert');
for(let x=2218;x<=2382;x+=2)for(let z=-1267;z<=-1133;z+=2)assert(planHeight(x,z)<35);
for(const choice of ['Digit1','Digit2',null]){
  hooks.restoreKingpin({kingpinStage:'delivery'});
  Object.assign(player,{x:0,y:0,z:-4});
  run(4);
  assert.match(elements['kingpin-cinematic-line'].textContent,/Escape.*Surrender.*8s/);
  kingpinKey('Space');
  if(choice) kingpinKey(choice);
  else run(8);
  run(9);
  assert.equal(g.kingpinDialogueActive,false);
  if(choice==='Digit1'){
    assert.equal(g.kingpinStage,'escaped');
    assert.equal(player.y,-8.98);
    assert.equal(hooks.raidObjective().label,'Tunnel exit');
    Object.assign(player,{x:0,y:0,z:-4});
    run(.1);
    assert.equal(g.kingpinStage,'surfaced');
    assert.equal(hooks.raidObjective(),undefined);
    continue;
  }
  assert.equal(g.kingpinStage,'prison');
  assert.equal(player.y,35.08);
  assert(boxes.size>15);
  for(const stage of ['laundry','breakout','free']){
    [player.x,player.z]=hooks.raidObjective().row.at;
    run(.1);
    assert.equal(g.kingpinStage,stage);
    if(stage==='breakout')run(2);
  }
}
console.log('Escape, surrender, timeout, desert elevation and prison objectives passed');
