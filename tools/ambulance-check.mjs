import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next){
  if(id==='three') return {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href};
  return next(id,ctx);
}});
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:1024,height:1024});
const {GLTFLoader}=await import('../vendor/loaders/GLTFLoader.js');
const {ambulanceTemplate,ambulanceParts}=await import('../js/ambulanceRig.js');
const bytes=readFileSync(new URL('../assets/models/vehicles/ambulance.glb',import.meta.url));
const {scene}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
const template=ambulanceTemplate(scene);
const a=ambulanceParts(template), b=ambulanceParts(template);
for(const node of [...a.doors,...a.wheelSpinners,a.doorLeftPivot,a.doorRightPivot]){
  const g=node.children[0].geometry;
  g.computeBoundingBox();
  assert(g.boundingBox.max.x-g.boundingBox.min.x < .8);
  assert(g.index.count>0);
}
assert(a.lod.geometries[1].index.count<12000);
assert.equal(a.wheelSpinners[0].children[0].geometry,b.wheelSpinners[0].children[0].geometry);
a.doors[0].rotation.y=1.46;
assert.equal(b.doors[0].rotation.y,0);
const T=await import('three');
a.doors[1].rotation.y=-1.46;
a.root.updateMatrixWorld(true);
b.root.updateMatrixWorld(true);
for (const x of [-.25,.25]) {
  const ray = new T.Raycaster(new T.Vector3(x,1.5,-4),new T.Vector3(0,0,1),0,2);
  assert(ray.intersectObject(b.root).length > 0);
  assert.equal(ray.intersectObject(a.root).length,0);
}
const road = new T.Raycaster(a.cameraSeat,new T.Vector3(0,0,1));
const view=road.intersectObject(a.root);
assert(view.length && view.every(hit=>hit.object.material.userData.vehicleWindow));
for (const origin of [a.cameraSeat,new T.Vector3(0,1.36,-1)]) {
  for(const xyz of [[0,1,0],[0,-1,0],[0,0,-1],[-1,0,0],[1,0,0]]) {
    const hits=new T.Raycaster(origin,new T.Vector3(...xyz)).intersectObject(b.root);
    assert(hits.length, 'Missing cabin surface '+xyz);
  }
}
console.log('Ambulance rig, rear openings, driver view and LOD passed');

// Exercise the actual respawn controller with a flat road and a stub vehicle registry.
const registry=[];
const world=new T.Group();
const fixture=globalThis.ambulanceFixture={
  world,registry,
  register(parts,x,z,yaw) {
    world.add(parts.root);
    const v={...parts,x,z,yaw,occupants:[]};
    registry.push(v);
    return v;
  }
};
const stubs={
  './vehicles.js':'export const vehicles=f.registry, registerAmbulance=f.register;',
  './engine.js':'export const worldRoot=f.world;',
  './state.js':'export const aura={hospitalAmbulance:{x:-105,z:37}}, terrainH=()=>0, computeSupportFloor=()=>0;',
  './characterModels.js':'export const buildCharacterRig=()=>({rig:f.world.clone(false)});',
  './worldPlan.js':'export const STARTER_HOME={x:338,z:-500};'
};
registerHooks({resolve(id,ctx,next){
  if (id==='three/addons/loaders/GLTFLoader.js') return {shortCircuit:true,url:new URL('../vendor/loaders/GLTFLoader.js',import.meta.url).href};
  if (ctx.parentURL?.endsWith('/ambulanceRespawn.js') && stubs[id]) {
    return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('const f=globalThis.ambulanceFixture;'+stubs[id])};
  }
  return next(id,ctx);
}});
GLTFLoader.prototype.loadAsync=function(){return this.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'')};
const controller=await import('../js/ambulanceRespawn.js');
await controller.prepareAmbulanceFleet();
assert.equal(registry.length,2);
assert(registry.every(v=>v.x===-133 && v.z>=44 && v.z<=72 && v.lod));
function dropOff(){
  const root=controller.startAmbulance();
  controller.ambulanceArrive(1);
  controller.ambulanceDoors(1);
  assert(root.getObjectByName('rear0').rotation.y>1.4);
  controller.departAmbulance();
  assert(!root.parent);
  controller.updateAmbulance(.5);
  return registry.at(-1);
}
const unit=dropOff();
assert.equal(unit.x,351.75);
unit.entryAnim={type:'enter'};
controller.updateAmbulance(.5);
assert.equal(unit.x,351.75);
unit.x=400;
unit.claimed=true;
unit.entryAnim=null;
const nextUnit=dropOff();
assert.notEqual(nextUnit,unit);
for(let i=0;i<1200;i++) controller.updateAmbulance(.1);
assert.equal(unit.x,400);
assert(Math.hypot(nextUnit.x+105,nextUnit.z-37)<.01);
assert.equal(dropOff(),nextUnit);
delete globalThis.ambulanceFixture;
console.log('Parking, dispatch, takeover, return and repeat recovery passed');

const {markVehicleHit,clearBulletMarks}=await import('../js/vehicleImpacts.js');
const direction=new T.Vector3(1,0,0);
const origin=new T.Vector3(-4,1.03,1.74);
const skin=a.doorLeftPivot.children[0];
const before=skin.geometry.attributes.position.array.slice();
for(let i=0;i<32;i++) markVehicleHit(a,origin,direction,6);
const marks=a.bulletMarks.get(skin);
assert.equal(marks.count,24);
assert.deepEqual(skin.geometry.attributes.position.array,before);
const pose=new T.Matrix4();
marks.getMatrixAt(0,pose);
const point=new T.Vector3().setFromMatrixPosition(pose);
const closed=skin.localToWorld(point.clone());
assert(Math.abs(closed.x+1)<.08);
a.doorLeftPivot.rotation.y=1;
assert(skin.localToWorld(point).distanceTo(closed)>.2);
clearBulletMarks(a);
assert(!marks.parent && a.bulletMarks.size===0);
markVehicleHit(b,b.cameraSeat,new T.Vector3(0,0,1),4);
assert(!b.bulletMarks);
console.log('Bullet marks, panel attachment, geometry, glass and cleanup passed');
