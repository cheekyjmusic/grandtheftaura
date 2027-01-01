import * as THREE from 'three';
import { createPlume } from '../particles.js';

const trees=new Map(), active=new Set(), cells=new Map();
const cell=x=>Math.floor(x/64);
const cellKey=(x,z)=>x*65536+z;
let margin=0;

// Only inspect stands crossed by this frame's projectile segment.
function* alongRay(origin,dir,length){
  const x1=origin.x+dir.x*length,z1=origin.z+dir.z*length;
  const left=cell(Math.min(origin.x,x1)-margin), right=cell(Math.max(origin.x,x1)+margin);
  const near=cell(Math.min(origin.z,z1)-margin), far=cell(Math.max(origin.z,z1)+margin);
  for(let x=left;x<=right;x++) for(let z=near;z<=far;z++){
    const stand=cells.get(cellKey(x,z));
    if(stand) yield* stand;
  }
}
const matrix=new THREE.Matrix4(), rotation=new THREE.Matrix4();
const fallSphere=new THREE.Sphere(), fallBounds=new THREE.Box3();
const key=(x,z)=>Math.fround(x)+','+Math.fround(z);

// Wood and foliage are batched independently, with identical root transforms.
export function trackTrees(mesh,id,wood,slot=wood?'wood':'leaves'){
  for(let i=0;i<mesh.count;i++){
    mesh.getMatrixAt(i,matrix);
    const e=matrix.elements, x=e[12], y=e[13], z=e[14];
    const k=key(x,z);
    let t=trees.get(k);
    if(!t){
      const scale=Math.hypot(e[0],e[2]);
      t={x,y,z,h:e[5]*(id>=4?11:id>=2?5.65:4.25),
        radius:scale*(id>=4?1.9:id>=2?1.16:1.65),palm:id>=4};
      trees.set(k,t);
      const bucket=cellKey(cell(x),cell(z));
      if(!cells.has(bucket)) cells.set(bucket,[]);
      cells.get(bucket).push(t);
      margin=Math.max(margin,t.radius);
    }
    t[slot]={mesh,i};
  }
}

function extinguish(t){
  for(const plume of t.fire || []){
    plume.removeFromParent();
    plume.geometry.dispose();
    plume.material.dispose();
  }
  t.fire=null;
}

function char(t){
  const {mesh,i}=t.wood;
  // The third packed root channel is nonnegative. Preserve its magnitude.
  mesh.instanceColor.setZ(i,-1-mesh.instanceColor.getZ(i));
  mesh.instanceColor.needsUpdate=true;
  if(t.leaves){
    const leaf=t.leaves;
    leaf.mesh.setColorAt(leaf.i,new THREE.Color(.055,.032,.023));
    leaf.mesh.instanceColor.needsUpdate=true;
  }
  t.charred=true;
}

const tags=new Set(['tree','pine_tree','jungle_tree','cherry_trunk','maple_trunk','gingko_trunk','zelkova_trunk']);
export function treeForBox(b){
  if(tags.has(b.tag)) return trees.get(key((b.minX+b.maxX)/2,(b.minZ+b.maxZ)/2));
}

let boundCount=-1;
const ray=new THREE.Ray(), sphere=new THREE.Sphere(), point=new THREE.Vector3();
const box=new THREE.Box3();
export function hitTree(origin,dir,limit,scene,boxes=[],windowHit=()=>Infinity){
  if(boundCount!==trees.size){
    for(const b of boxes){
      const t=treeForBox(b);
      if(t) t.box=b;
    }
    boundCount=trees.size;
  }
  ray.set(origin,dir);
  let target, best=limit+.001;
  for(const t of alongRay(origin,dir,limit)){
    if(t.fallen || !t.wood) continue;
    const {x,y,z,h,radius:r}=t;
    if(Math.abs(x-origin.x)>best+r || Math.abs(z-origin.z)>best+r) continue;
    sphere.center.set(x,y+h*(t.palm?1:.84),z);
    sphere.radius=r;
    const w=t.palm?r*.19:r*.24;
    box.min.set(x-w,y,z-w);
    box.max.set(x+w,y+h,z+w);
    if(t.box){
      box.min.set(t.box.minX,y,t.box.minZ);
      box.max.set(t.box.maxX,y+h,t.box.maxZ);
    }
    let distance=ray.intersectBox(box,point)?point.distanceTo(origin):Infinity;
    if(ray.intersectSphere(sphere,point)) distance=Math.min(distance,point.distanceTo(origin));
    if(distance<best){ target=t; best=distance; }
  }
  const glass=windowHit(target?best:Infinity);
  if(!target || glass<best) return Math.min(limit,glass);
  if(!target.charred && !target.fire){
    target.age=0;
    target.fire=[.22,.56,.88].map(f=>{
      const plume=createPlume(false);
      plume.position.set(target.x,target.y+target.h*f,target.z);
      plume.scale.setScalar(Math.min(3,1+target.h*.19));
      scene.add(plume);
      return plume;
    });
    active.add(target);
  }
  return Math.min(best,limit);
}

export function blastTrees(center,radius,boxes,removeBox){
  for(const t of trees.values()){
    const dx=t.x-center.x,dz=t.z-center.z;
    const distance=Math.hypot(dx,t.y-center.y,dz);
    if(!t.wood || t.fallen || distance>radius) continue;
    extinguish(t);
    if(!t.charred) char(t);
    t.fallen=true;
    t.axis=new THREE.Vector3(dz,0,-dx).normalize();
    if(!t.axis.lengthSq()) t.axis.set(1,0,0);
    t.age=-distance/240;
    t.base=new THREE.Matrix4();
    t.wood.mesh.getMatrixAt(t.wood.i,t.base);
    active.add(t);
  }
  for(let i=boxes.length-1;i>=0;i--){
    const b=boxes[i];
    if(treeForBox(b)?.fallen){
      b.solid=false;
      removeBox(b);
    }
  }
}

export function updateTreeDamage(dt){
  let moved=false;
  for(const t of active){
    t.age+=dt;
    if(t.fire){
      for(const plume of t.fire) plume.material.uniforms.clockTime.value=t.age;
      if(t.age>=9){ extinguish(t); char(t); active.delete(t); }
    }else if(t.age>=0){
      moved=true;
      const f=Math.min(1,t.age/(.8+.045*t.h));
      rotation.makeRotationAxis(t.axis,1.49*f*f);
      matrix.multiplyMatrices(rotation,t.base).setPosition(t.x,t.y,t.z);
      for(const part of [t.wood,t.leaves,t.vines]){
        if(!part) continue;
        const mesh=part.mesh;
        mesh.setMatrixAt(part.i,matrix);
        mesh.instanceMatrix.needsUpdate=true;
        // A falling crown can cross the original stand boundary. Expand
        // both culling levels without recomputing the other instances.
        if(mesh._batchBox){
          fallSphere.copy((mesh.nearGeometry || mesh.geometry).boundingSphere).applyMatrix4(matrix);
          mesh._batchBox.union(fallSphere.getBoundingBox(fallBounds));
          mesh.parent?._batchCache?.bounds.union(fallBounds);
          mesh._batchBox.getBoundingSphere(mesh.boundingSphere);
        }else if(f===1) mesh.boundingSphere=null;
      }
      if(f===1){ active.delete(t); t.base=t.axis=null; }
    }
  }
  return moved;
}

export function clearTreeDamage(){
  for(const t of active) extinguish(t);
  active.clear();
  boundCount=-1;
  margin=0;
  cells.clear();
  trees.clear();
}
