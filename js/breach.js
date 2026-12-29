import * as THREE from 'three';
import { UNIT_BOX, addSolidBox, removeSolidBox, querySolidBoxes } from './worldkit.js';

const owners = new WeakMap();
export function registerWalls(root, boxes, floor) {
  const meshes = new Set();
  root.traverse(m => {
    if (m.geometry === UNIT_BOX && m !== floor && !m.material.transparent) meshes.add(m);
  });
  const owner = {root, boxes, meshes};
  for (const b of boxes) if (b.tag !== 'window_glass') owners.set(b, owner);
}

// Subtract the same stepped opening from the visible blocks and collision bounds.
function subtract(box, cut) {
  const core = box.clone().intersect(cut);
  if (['x','y','z'].some(k => core.max[k]-core.min[k] < .001)) return [box];
  const parts = [], rest = box.clone();
  for (const k of ['x','y','z']) {
    if (core.min[k]-rest.min[k] > .015) {
      const part = rest.clone();
      part.max[k] = core.min[k];
      parts.push(part);
    }
    if (rest.max[k]-core.max[k] > .015) {
      const part = rest.clone();
      part.min[k] = core.max[k];
      parts.push(part);
    }
    rest.min[k] = core.min[k];
    rest.max[k] = core.max[k];
  }
  return parts;
}

function split(box, cuts) {
  let parts = [box];
  for (const cut of cuts) parts = parts.flatMap(part => subtract(part, cut));
  return parts;
}

function cutMeshes({root, meshes}, cuts) {
  root.updateWorldMatrix(true,true);
  const inverse = root.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4();
  const unit = new THREE.Box3(new THREE.Vector3(-.5,-.5,-.5),new THREE.Vector3(.5,.5,.5));
  for (const mesh of [...meshes]) {
    if (!mesh.parent) continue;
    for (let i = (mesh.isInstancedMesh ? mesh.count : 1)-1; i>=0; i--) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(i,matrix);
      else matrix.identity();
      const box = unit.clone().applyMatrix4(matrix.premultiply(mesh.matrixWorld));
      const parts = split(box,cuts);
      if (parts[0] === box) continue;
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(--mesh.count,matrix);
        mesh.setMatrixAt(i,matrix);
        mesh.instanceMatrix.needsUpdate = true;
      } else {
        mesh.removeFromParent();
        meshes.delete(mesh);
      }
      for (const part of parts) {
        const block = new THREE.Mesh(UNIT_BOX,mesh.material);
        part.applyMatrix4(inverse);
        part.getCenter(block.position);
        part.getSize(block.scale);
        block.castShadow = mesh.castShadow;
        block.receiveShadow = mesh.receiveShadow;
        root.add(block);
        meshes.add(block);
      }
    }
  }
}

export function breachWalls(p) {
  const nearby = new Set(querySolidBoxes(p.x-2,p.x+2,p.z-2,p.z+2));
  const affected = new Set();
  const cuts = [[-1.85,1.35,1.42],[1.35,1.72,1.15],[1.72,2.05,.83],[2.05,2.26,.46]]
    .map(([low,high,r]) => new THREE.Box3(
      new THREE.Vector3(p.x-r,p.y+low,p.z-r),new THREE.Vector3(p.x+r,p.y+high,p.z+r)));
  for (const b of nearby) {
    const owner = owners.get(b);
    if (!owner) continue;
    const box = new THREE.Box3(new THREE.Vector3(b.minX,b.minY,b.minZ),new THREE.Vector3(b.maxX,b.maxY,b.maxZ));
    const parts = split(box,cuts);
    if (parts[0] === box) continue;
    affected.add(owner);
    removeSolidBox(b);
    const index = owner.boxes.indexOf(b);
    if (index >= 0) owner.boxes.splice(index,1);
    for (const {min,max} of parts) {
      const piece = addSolidBox(min.x,max.x,min.y,max.y,min.z,max.z,b.tag,b.climbable);
      owners.set(piece,owner);
      owner.boxes.push(piece);
    }
  }
  for (const owner of affected) cutMeshes(owner,cuts);
}
