import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';

registerHooks({ resolve(id, context, next) {
  if (id === 'three') return { shortCircuit: true, url: new URL('../vendor/three.module.js', import.meta.url).href };
  return next(id, context);
}});
const { setupMirrorCamera, registerMirrorSurface, bathroomMirrorMaterial, updateBathroomMirror,
  showBathroomMirror, hideBathroomMirror, mirrorNeedsPlayerPose, resetBathroomMirrors } =
  await import('../js/bathroomMirrors.js');

const viewer = new THREE.Vector3(.3, 1.65, 1.2);
const camera = new THREE.PerspectiveCamera(72, 1.6, .14, 300);
camera.position.copy(viewer);
camera.lookAt(0, 1.45, 0);
const reflected = new THREE.PerspectiveCamera();
const mirror = {
  center: new THREE.Vector3(0, 1.45, 0), normal: new THREE.Vector3(0, 0, 1),
  right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), width: .5, height: .7
};
function near(actual, expected, eps=.0001) { assert(Math.abs(actual-expected)<eps, actual + ' != ' + expected); }
function assertProjection(plane, view) {
  assert(setupMirrorCamera(reflected, view, plane));
  for (const sx of [-1,1]) for (const sy of [-1,1]) {
    const corner = plane.center.clone().addScaledVector(plane.right, plane.width*sx/2)
      .addScaledVector(plane.up, plane.height*sy/2).project(reflected);
    near(corner.x,-sx); near(corner.y,sy);
  }
  const behind = plane.center.clone().addScaledVector(plane.normal,-.10).project(reflected);
  assert(behind.z < -1, 'Behind-mirror geometry is clipped');
  const inFront = plane.center.clone().addScaledVector(plane.normal,.1).project(reflected);
  assert(inFront.z > -1 && inFront.z < 1);
}
assertProjection(mirror,viewer);
near(reflected.position.z,-1.2);
near(reflected.position.x,.3);
const yaw = Math.PI/2;
const rot = new THREE.Matrix4().makeRotationY(yaw);
const rotated = {...mirror,center:mirror.center.clone().applyMatrix4(rot),
  normal:mirror.normal.clone().applyMatrix4(rot), right:mirror.right.clone().applyMatrix4(rot)};
assertProjection(rotated,viewer.clone().applyMatrix4(rot));

const scene = new THREE.Scene(), worldRoot = new THREE.Group(), fpRoot = new THREE.Group(), tpRig = new THREE.Group();
scene.add(worldRoot, fpRoot);
worldRoot.add(tpRig);
tpRig.visible = false;
const geometry = new THREE.BoxGeometry(.5,.7,.02);
const surface = new THREE.InstancedMesh(geometry,bathroomMirrorMaterial(),2);
surface.setMatrixAt(0,new THREE.Matrix4().makeTranslation(0,1.45,0));
surface.setMatrixAt(1,new THREE.Matrix4().makeTranslation(60,1.45,0));
surface.computeBoundingSphere();
worldRoot.add(surface);
registerMirrorSurface(surface);
scene.updateMatrixWorld(true);
let renders = 0, viewStarts = 0, viewEnds = 0;
const renderer = {
  extensions: { has:()=>false }, shadowMap:{autoUpdate:true,needsUpdate:true}, autoClear:false,
  getRenderTarget(){return null;}, setRenderTarget(){
  }, getViewport(v){return v.set(0,0,1000,600);}, getScissor(v){return v.set(0,0,1000,600);},
  getScissorTest(){return false;}, setViewport(){}, setScissor(){}, setScissorTest(){},
  render(s,c) {
    renders++;
    assert(!fpRoot.visible, 'First-person viewmodel hidden from reflection');
    assert(tpRig.visible, 'Player rig is visible in the reflection');
    assert(!renderer.shadowMap.autoUpdate && !renderer.shadowMap.needsUpdate);
    assert(c.position.z < 0);
  }
};
const opts = {
  tier:'medium',now:100,worldRoot,fpRoot,tpRig,firstPerson:true,player:{x:.3,y:0,z:1.2,yaw:0},
  trace:()=>({nearestT:Infinity}), beginWorldView(){viewStarts++;}, endWorldView(){viewEnds++;}
};
updateBathroomMirror(renderer,scene,camera,opts);
assert.equal(renders,1); assert.equal(viewStarts,1); assert.equal(viewEnds,1);
assert(fpRoot.visible && !tpRig.visible); assert(renderer.shadowMap.autoUpdate && renderer.shadowMap.needsUpdate);
assert(mirrorNeedsPlayerPose());
const display=scene.getObjectByName('Live bathroom reflection');
assert(display && !display.visible);
showBathroomMirror(); assert(display.visible);
hideBathroomMirror(); assert(!display.visible);
updateBathroomMirror(renderer,scene,camera,{...opts,now:110});
assert.equal(renders,1,'Recent view reused');
updateBathroomMirror(renderer,scene,camera,{...opts,now:200,trace:()=>({nearestT:.4})});
showBathroomMirror();
assert(!display.visible); assert(!mirrorNeedsPlayerPose()); assert.equal(renders,1,'Occluded mirror skipped');
camera.position.set(0,1.6,40); camera.lookAt(0,1.45,0);
updateBathroomMirror(renderer,scene,camera,{...opts,now:300});
assert.equal(renders,1,'Distant mirrors skipped');
camera.position.copy(viewer); camera.lookAt(0,1.45,0);
renderer.render=()=>{throw new Error('test failure');};
assert.throws(()=>updateBathroomMirror(renderer,scene,camera,{...opts,now:400}),/test failure/);
assert(fpRoot.visible && !tpRig.visible); assert(renderer.shadowMap.autoUpdate && renderer.shadowMap.needsUpdate);
assert.equal(viewStarts,viewEnds);
resetBathroomMirrors();
assert(!scene.getObjectByName('Live bathroom reflection'));
console.log('Mirror perspective, rotation, near clipping, visibility, refresh budget, character and state restoration passed.');
