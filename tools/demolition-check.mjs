import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import R from '../vendor/rapier.js';
import * as THREE from '../vendor/three.module.js';

await R.init();
const world=new R.World({x:0,y:-24,z:0});
world.createCollider(R.ColliderDesc.cuboid(100,.5,100).setTranslation(0,-.5,0));
const body=world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0,1,0));
world.createCollider(R.ColliderDesc.cuboid(1,1,2),body);
body.setEnabledRotations(false,true,false,true);
const v={root:new THREE.Mesh(new THREE.BoxGeometry(2,2,4)),x:0,y:0,z:0,yaw:0,
  _phys:{body,setKinematic:()=>body.setBodyType(R.RigidBodyType.Dynamic,true),
    destroy:()=>world.removeRigidBody(body)}};
const n={mesh:new THREE.Group(),spawned:true,x:2,y:0,z:0};
const ctx=vm.createContext({hooks:{},vehicles:[v],npcs:[n],gameState:{},terrainH:()=>0,
  computeVehicleHalfExtents:()=>({x:1,y:1,z:2}),quatToYaw:()=>0,
  removeRapierEntity(){},npcMoveBlocked:()=>false,snapNpcGround:()=>0});
function load(file,start,end) {
  const src=fs.readFileSync('js/'+file+'.js','utf8');
  vm.runInContext(src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start))),ctx);
}
load('vehicles','hooks.vehicleSurface=','export function registerAmbulance');
load('npcs','hooks.npcBlast=','const activeRoster =');
const hit=ctx.hooks.vehicleSurface(new THREE.Raycaster(new THREE.Vector3(-3,0,0),new THREE.Vector3(1,0,0),0,4));
assert.equal(hit.vehicle,v);
ctx.hooks.vehicleBlast(hit.hit.point,v);
ctx.hooks.npcBlast(hit.hit.point);
for(let i=0;i<150;i++){
  world.step();
  if(v.blastTime!=null) ctx.updateBlastFlight(v,1/60);
  if(n.flight) ctx.stepNpcFlight(n,0,1/60);
  if(i===18) assert(v.y>3 && n.y>1 && n.x>3);
}
assert(v.blastTime==null && v.x>10 && v.y<.05);
assert(!n.flight && n.y===0);
ctx.hooks.crushCars(()=>true);
assert(v.destroyed && !v._phys && v.root.scale.y<.2);
world.free();
console.log('Rapier launch, landing, crush and NPC flight passed');
