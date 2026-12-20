import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';

registerHooks({resolve(id,context,next) {
  if (id === 'three' || id.startsWith('three/addons/')) {
    return {shortCircuit:true,url:new URL('../vendor/'+(id==='three'?'three.module.js':id.slice(13)),import.meta.url).href};
  }
  return next(id,context);
}});
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({width:768,height:768});
const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
const {installPlayerModel} = await import('../js/localPlayerModel.js');
const src = readFileSync('js/characterModels.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const {resolveBodyShape,createSkeletonRig,makeSkinnedMeshes} = new Function('THREE',src +
  '\nreturn {resolveBodyShape,createSkeletonRig,makeSkinnedMeshes};')(THREE);
const sk = createSkeletonRig(resolveBodyShape({gender:'male',build:'athletic'},'adult'));
const root = new THREE.Group();
root.add(sk.hip);
const {meshes,skeleton} = makeSkinnedMeshes(root,sk.bones,['body','clothes','shoes'].map(n=>[new THREE.BufferGeometry(),new THREE.MeshStandardMaterial(),n]));
const hair = new THREE.Group();
hair.add(new THREE.Mesh());
sk.head.add(hair);
const bytes = readFileSync('assets/models/mateo.glb');
const {scene} = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
assert(scene.getObjectByName('Skin').material.map);
scene.updateMatrixWorld(true);
for(const bone of scene.getObjectByName('Skin').skeleton.bones){
  const original = skeleton.getBoneByName(bone.name);
  assert(bone.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0,.88,0)).distanceTo(original.getWorldPosition(new THREE.Vector3()))<1e-5,bone.name);
}
installPlayerModel({tpRig:root,tpHead:sk.head,tpHair:hair,body:meshes[0]},scene);
const v = new THREE.Vector3();
for(const angle of [0,.8,1.55,2.25]){
  sk.arms[1].arm.rotation.x=angle;
  sk.arms[-1].elbow.rotation.x=angle*.7;
  sk.legs[1].leg.rotation.x=angle*.65;
  sk.legs[1].knee.rotation.x=-angle*.7;
  sk.head.rotation.y=angle*.3;
  root.updateMatrixWorld(true);
  skeleton.update();
  for(const m of meshes){
    const pos=m.geometry.attributes.position;
    let moved=0;
    for(let i=0;i<pos.count;i++){
      m.getVertexPosition(i,v);
      assert(v.length()<1.6);
      if(v.distanceTo(new THREE.Vector3().fromBufferAttribute(pos,i))>1e-4) moved++;
    }
    assert(angle?moved>20:moved===0,m.name+' '+moved);
  }
}
console.log('Player GLB rest pose, joints and deformation passed');
