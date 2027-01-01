import {registerHooks} from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';

// Exercise the game meshes in Node with only the browser services stubbed.
const stubs = {
  'assets.js': 'import {Texture} from "three"; export const loadTexture=()=>new Texture(), syncBrightnessBump=()=>{}',
  'levelData.js': 'export const levelData={}, terrainHeightOffset=()=>0',
  'worldkit.js': `
    import {BoxGeometry,Mesh} from 'three';
    export {addWorldBox as addSolidBox, addDriveableRamp as addRamp, worldBoxes} from './state.js';
    import {worldBoxes} from './state.js';
    export const UNIT_BOX=new BoxGeometry(), dist2=(a,b,c,d)=>(a-c)**2+(b-d)**2,
      flushInstances=()=>{}, xform=()=>{}, geo=0, inst=()=>{}, reserveFootprint=()=>{}, signBoxMaterials=()=>[], querySolidBoxes=()=>[],
      CELL_SIZE=32, colliderCell=(x,z)=>worldBoxes.filter(b=>b.minX<(x+1)*32 && b.maxX>x*32 &&
        b.minZ<(z+1)*32 && b.maxZ>z*32),
      defineGeo=()=>{}, definePrefabs=()=>{}, groundMat=kind=>kind, groundTexture=kind=>kind,
      makeBox=(parent,w,h,d,x,y,z,m)=>{const b=new Mesh(UNIT_BOX,m);b.position.set(x,y,z);b.scale.set(w,h,d);parent.add(b);return b}, registerBuilder=0, resolveMat=()=>undefined, rngFor=()=>()=>.5;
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

stubs['shell.js']='export const neon=()=>{}';
stubs['trees.js']='export const plantTree=()=>{}';
globalThis.document={createElement:()=>({getContext:()=>new Proxy({}, {get:()=>()=>{}})})};
const world=await import('../js/worldData.js');
const row=world.PLACEMENTS.find(r=>r.id==='lax/terminal');
const {buildAirportTerminal}=await import('../js/worldObjects/airport.js');
const terminal=buildAirportTerminal(row);

const {fly,passengerPool}=await import('../js/worldSystems/airportFlights.js');
const {Group}=await import('three');
const group=new Group(), pool=passengerPool(group);
assert.equal(terminal.fleet.length,4);
assert.equal(terminal.board.rows.length,4);
const runway=world.ROADS.find(r=>r.id==='lax/rwy_2');
const previous=terminal.fleet.map(()=>null);
let min=Infinity;
for(let frame=0;frame<=160*30;frame++){
  for(const [i,{plane,z}] of terminal.fleet.entries()){
    const t=(frame/30+172-i*40)%160;
    const status=fly(plane,z,t);
    const pos=plane.position;
    assert(plane.isMesh && plane.geometry.attributes.color);
    if(previous[i])assert(previous[i].distanceTo(pos)<2.1);
    previous[i]=pos.clone();
    if(t>=52&&t<=116&&pos.y===0){
      assert.equal(row.at[0]+pos.x,runway.at[0]);
      assert(Math.abs(pos.z)<runway.d/2);
    }
    if(t===84)assert(pos.y>200);
    if(t<38){
      assert(['BOARDING','FINAL CALL'].includes(status));
      assert.equal(pos.x,159.4);
      pool.board(z,t,i);
    }
    for(let j=0;j<i;j++)min=Math.min(min,pos.distanceTo(previous[j]));
  }
  pool.flush();
  assert(group.children[0].count<=108);
}
assert(min>34,String(min));
pool.board(-90,20,0);
pool.flush();
assert.equal(group.children[0].count,108);
pool.board(-90,38,0);
pool.flush();
assert.equal(group.children[0].count,0);
pool.dispose();
console.log('Airport cycle passed, minimum separation',min);
