// Exercise the match simulation on flat ground without a network or renderer.
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
const three=new URL('../vendor/three.module.js',import.meta.url).href;
const mocks={
  'state.js':`export const gameState={maxHp:100}, player={mantle:{}}, hooks={}, terrainH=()=>.1,
    computeSupportFloor=()=>.1,collidesHorizontally=()=>false,pushFeed=()=>{};`,
  'engine.js':"import {Group} from 'three';export const worldRoot=new Group();",
  'characterModels.js':`import {Group} from 'three';
    export const disposeCharacterRig=()=>{};
    export function buildPlayerRigMesh(){
      return Object.fromEntries(['tpRig','tpHead','tpArmL','tpArmR','tpTorso','tpLegL','tpLegR'].map(k=>[k,new Group()]));
    }`
};
registerHooks({
  resolve(id,ctx,next) {return id==='three'?{url:three,shortCircuit:true}:next(id,ctx);},
  load(url,ctx,next) {
    const source=mocks[url.split('/').at(-1)];
    return source?{format:'module',source,shortCircuit:true}:next(url,ctx);
  }
});
globalThis.document={createElement:()=>({remove(){}}),getElementById:()=>({append(){}})};
const {hooks,player,gameState}=await import('../js/state.js');
const {worldRoot}=await import('../js/engine.js');
const match=await import('../js/onlineMatch.js');
const {styleCode,outfit}=await import('../js/onlineStyle.js');
const mp={localId:'1',username:'Tester',playerOrder:['1','2'],remotePlayers:new Map()};
let host=true,cutscene;
Object.assign(hooks,{
  mpTargets:()=>[],mpIsHost:()=>host,mpHitPlayer(){},releaseControls(){},
  mpWorldEvent:ev=>match.matchEvent({...ev,by:mp.localId}),
  startOnlineGame({story,position}){cutscene=story;Object.assign(player,position);},
  syncEquippedMeshes(){},updateHUD(){}
});
function start(mode,area='runway') {
  assert(match.configure({mode,area}));
  match.startMatch(mp);
}
function advance(seconds) {for(let i=0;i<seconds*30;i++) match.matchFrame(1/30);}
assert.equal(outfit(styleCode('3a124')).hairstyle,'bun');
assert.equal(outfit('3a124').build,'heavy');
assert(!match.configure({mode:'other',area:'east'}));
start('story');
assert(cutscene);
match.endMatch();
host=false;mp.localId='2';
start('story');
assert(!cutscene);
assert(Math.hypot(player.x-338,player.z+500)<9);
match.endMatch();
host=true;mp.localId='1';
for (const [area,d] of Object.entries(match.districts)) {
  start('pvp',area);
  assert.equal(gameState.activeRightWeapon,'ak47');
  player.x+=500;
  advance(1);
  assert(Math.hypot(player.x-d.x,player.z-d.z)<d.r);
  advance(6);
  const [x,y,z,falling]=match.matchSnapshot().drop;
  assert(falling && y>10);
  Object.assign(player,{x,y:.1,z});
  advance(10);
  assert(gameState.rightWeapons.includes('rpg'));
  assert.equal(match.matchSnapshot().drop,null);
  for(let i=0;i<10;i++) match.matchEvent({t:'arena_death',killer:'1',by:'2'});
  assert.equal(match.matchSnapshot().outcome,'Tester WINS');
  advance(9);
  assert.equal(match.matchSnapshot().outcome,'');
  match.endMatch();
}
start('zombies');
for(let wave=1;wave<=5;wave++){
  advance(7);
  const state=match.matchSnapshot();
  assert.equal(state.wave,wave);
  assert(state.enemies.length);
  for(const e of hooks.arenaTargets()) hooks.hitInfected(e,1000);
  advance(1);
}
assert.equal(match.matchSnapshot().outcome,'SIGNAL SECURED');
match.endMatch();
start('zombies');
advance(33);
assert(match.matchSnapshot().integrity<100);
match.endMatch();
assert.equal(worldRoot.children.length,0);
console.log('Story, wardrobe, district limits, airdrops, scoring and zombie waves passed');
