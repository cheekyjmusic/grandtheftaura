import { propPart } from '../propModels.js';
// Local axes and metre units are identical in both placement systems.
import * as THREE from 'three';
import { geo, resolveMat } from '../worldkit.js';
const iron = {hex:0x434850, roughness:0.64, metalness:0.59};
const paint = {hex:0xad3929, roughness:0.53, metalness:0.38};
const brass = {hex:0xc99963, roughness:0.43, metalness:0.65};
export function hydrantParts() {
  const model = propPart('hydrant');
  if (model) return [{ ...model, tier:'detail', p:[0,0,0], s:[1,1,1], r:[0,0,0] }];
  const parts=[];
  function add(m,p,s,r=[0,0,0],g='cyl',cast=false) {
    parts.push({m,p,s,r,g,cast,tier:'detail'});
  }
  add(iron,[0,.045,0],[.39,.09,.39]);
  add(paint,[0,.37,0],[.294,.62,.294],undefined,'cyl',true);
  add(paint,[0,.68,0],[.34,.25,.34],undefined,'sphere',true);
  add(iron,[0,.627,0],[.356,.043,.356]);
  add(brass,[0,.814,0],[.081,.064,.081],undefined,'box');
  for(const sign of [-1,1]){
    add(paint,[sign*.168,.43,0],[.17,.142,.17],[0,0,Math.PI/2]);
    add(iron,[sign*.24,.43,0],[.194,.046,.194],[0,0,Math.PI/2]);
    add(brass,[sign*.274,.43,0],[.033,.067,.067],undefined,'box');
    add(brass,[sign*.115,.663,.115],[.028,.038,.028]);
  }
  add(iron,[0,.348,.145],[.218,.12,.218],[Math.PI/2,0,0]);
  add(paint,[0,.348,.208],[.172,.032,.172],[Math.PI/2,0,0]);
  return parts;
}
export function hydrantGroup(){
  const group=new THREE.Group();
  for(const p of hydrantParts()){
    const mesh=new THREE.Mesh(p.geometry ?? geo(p.g),resolveMat(p.m));
    mesh.position.fromArray(p.p); mesh.scale.fromArray(p.s); mesh.rotation.set(...p.r);
    mesh.castShadow=p.cast; mesh.receiveShadow=true;
    group.add(mesh);
  }
  return group;
}
