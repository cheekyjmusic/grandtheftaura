import { BufferAttribute, MathUtils } from 'three';
import { marsh } from '../worldPlan.js';

let animal, body, pending;

// The Blender export faces +Z. Bake a pair of phase-offset shapes once.
// Their weighted sum sends a continuous wave down the spine, keeping the skull rigid.
function prepare(mesh) {
  const geo=mesh.geometry;
  geo.translate(mesh.position.x,mesh.position.y,mesh.position.z);
  mesh.position.set(0,0,0);
  const p=geo.attributes.position;
  const sine=new Float32Array(p.count*3), cosine=new Float32Array(p.count*3);
  for(let i=0;i<p.count;i++) {
    const z=p.getZ(i), tail=MathUtils.smoothstep(-z,-.95,2.2);
    const phase=2.35*z, amplitude=.48*tail*tail+.045*tail;
    p.setY(i,p.getY(i)+.36*MathUtils.smoothstep(-z,.12,2));
    sine[i*3]=amplitude*Math.cos(phase);
    cosine[i*3]=amplitude*Math.sin(phase);
  }
  geo.morphTargetsRelative=true;
  geo.morphAttributes.position=[new BufferAttribute(sine,3),new BufferAttribute(cosine,3)];
  mesh.updateMorphTargets();
  geo.computeBoundingSphere();
}

function dispose(root) {
  root.removeFromParent();
  root.traverse(o=>{
    if (!o.isMesh) return;
    o.geometry.dispose();
    o.material.map?.dispose();
    o.material.dispose();
  });
}

async function load(parent) {
  const token=pending={};
  try {
    const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
    const url=new URL('../../assets/models/alligator.glb',import.meta.url);
    const {scene}=await new GLTFLoader().loadAsync(url.href);
    if (token!==pending) return dispose(scene);
    body=scene.children.find(o=>o.name.startsWith('Object_194'));
    prepare(body);
    scene.visible=false;
    parent.add(scene);
    animal=scene;
  } catch(error) {
    console.warn('Marsh alligator could not load',error);
  }
}

export function resetAlligator() {
  if (animal) dispose(animal);
  animal=body=pending=null;
}

export function updateAlligator(t,eye,parent,wake,collars) {
  const dx=eye.x-marsh.x,dz=eye.z-marsh.z;
  if (dx*dx+dz*dz>180*180) {
    if (animal) animal.visible=false;
    return;
  }
  if (!animal) {
    if (!pending) load(parent);
    return;
  }
  // Alternate propulsion and gliding. Differentiate the orbit for heading and wake.
  const cycle=t*.38, beat=.5+.5*Math.cos(cycle);
  const angle=.055*t+.105*Math.sin(cycle), rate=.055+.0399*Math.cos(cycle);
  const x=marsh.x+29*Math.cos(angle), z=marsh.z+19*Math.sin(angle);
  const vx=-29*Math.sin(angle)*rate, vz=19*Math.cos(angle)*rate;
  const distance=(eye.x-x)**2+(eye.z-z)**2+(eye.y-marsh.y)**2;
  animal.visible=distance<10000;
  if (!animal.visible) return;
  const phase=t*4.1+2*Math.sin(cycle), power=.16+.84*beat;
  animal.position.set(x,marsh.y-.025+.018*Math.sin(t*1.7),z);
  const yaw=Math.atan2(vx,vz)+.032*power*Math.sin(phase);
  animal.rotation.set(.012*Math.sin(t*1.7),yaw,0,'YXZ');
  body.morphTargetInfluences[0]=power*Math.sin(phase);
  body.morphTargetInfluences[1]=power*Math.cos(phase);
  wake(x,z,vx,vz,.68,.13*power,.21*power,1);
  const tx=x-1.42*Math.sin(animal.rotation.y),tz=z-1.42*Math.cos(animal.rotation.y);
  wake(tx,tz,0,0,.48,.08*power,.22*power,0);
  // Lower tiers use the existing analytic ripple collars instead of simulation.
  collars[2].set(x,z,.62,.36*power);
  collars[3].set(tx,tz,.46,.29*power);
}
