import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

// Keep the game's geometry, collision index, support queries and flight logic.
const stubs={
  'engine.js':"import {Group} from 'three';export const scene=new Group(),skyGroup=new Group(),worldRoot=new Group(),makeMat=()=>null",
  'levelData.js':'export const colorToHex=String,terrainHeightOffset=()=>0',
  'assets.js':'export const loadTexture=()=>({repeat:{set(){}}}),onTextureUpgrade=()=>{},syncBrightnessBump=()=>{}',
  'weather.js':'export const applyWetnessShader=()=>{}',
  'doors.js':'export const registerDoors=()=>{},resetDoors=()=>{}',
  'bathroomMirrors.js':'export const registerMirrorSurface=()=>{},unregisterMirrorSurface=()=>{},resetBathroomMirrors=()=>{}',
  'treeBatches.js':'export class TreeBatches{}'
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
const ctx={fillRect(){},fillText(){},createRadialGradient(){return {addColorStop(){}};}};
globalThis.document={createElement:()=>({getContext:()=>ctx}),getElementById:()=>null};
const T=await import('three');
const moon=await import('../js/moonBase.js');
const {scene}=await import('../js/engine.js');
const {player,worldBoxes,driveableRamps,gameState,collidesHorizontally,computeSupportFloor}=await import('../js/state.js');
const {surfaceY,lunarSky}=await import('../js/lunarSurface.js');
const earth=lunarSky().getObjectByName('Earth');
const angle=2*Math.asin(earth.geometry.parameters.radius/earth.position.length());
assert.ok(Math.abs(T.MathUtils.radToDeg(angle)-1.9)<.01);

const state={type:'jet',specs:{gearHeight:1.6},pos:new T.Vector3(),q:new T.Quaternion(),cameraQ:new T.Quaternion()};
moon.registerJet({state,park(){state.flying=false;}});
gameState.screen='playing';
const camera=new T.PerspectiveCamera(60,16/9,.1,1000);
const blocked=(x,z)=>collidesHorizontally(x,z,7000,1.75,.34);
for(const fps of [30,60,97]){
  state.flying=true;
  moon.arriveAtMoon(new T.Vector3(0,9000,20000),new T.Vector3(0,0,1));
  assert.ok(moon.moonBusy());
  for(let i=0;i<=10*fps;i++){
    moon.lunarFlight(1/fps);
    moon.updateMoonBase(camera);
    assert.ok(camera.matrixWorld.elements.every(Number.isFinite));
    if(!state.flying)break;
    const {x,y,z}=camera.position;
    assert.ok(y>7000+surfaceY(x,z),'camera below terrain');
    assert.ok(state.pos.y>7000+surfaceY(state.pos.x,state.pos.z),'jet below terrain');
  }
  assert.equal(state.flying,false);
  assert.equal(state.pos.z,22);
  assert.equal(moon.useLunarSuit(),false);
  assert.ok(blocked(0,51.8) && blocked(0,-1.9) && blocked(28,24));
  assert.equal(blocked(player.x,player.z),false);
  Object.assign(player,{x:-4.6,z:44});
  assert.ok(moon.useLunarSuit());
  Object.assign(player,{x:0,z:50});
  moon.lunarFlight(1.6);
  assert.equal(blocked(0,51.8),false);
  player.z=64;
  moon.lunarFlight(1.6);
  assert.ok(moon.outsideHabitat(0,64) && blocked(0,51.8));
  assert.equal(moon.useLunarSuit(),false);
  for(let z=54;z<=220;z+=1.125){
    const h=7000+surfaceY(0,z);
    assert.equal(computeSupportFloor(0,z,h,.34),h);
  }
  player.z=230;
  moon.boundEVA();
  assert.equal(player.z,220);
  player.z=54;
  moon.lunarFlight(1.6);
  assert.equal(blocked(0,51.8),false);
  player.z=44;
  assert.ok(moon.useLunarSuit());
  assert.equal(moon.wearingSuit(),false);
  state.flying=true;
  for(let i=0;i<fps*6 && moon.onMoon();i++)moon.lunarFlight(1/fps);
  assert.equal(moon.onMoon(),false);
  assert.equal(state.pos.z,11000);
  assert.equal(worldBoxes.length+driveableRamps.length,0);
  assert.equal(scene.children.length,1);
}
moon.arriveAtMoon(new T.Vector3(),new T.Vector3(0,0,1));
moon.lunarFlight(3);
moon.resetMoonBase();
assert.equal(worldBoxes.length+driveableRamps.length,0);
assert.equal(scene.children[0].visible,false);
console.log('Moon approach, EVA, collisions, re-entry and launch passed at 30, 60 and 97 FPS');
