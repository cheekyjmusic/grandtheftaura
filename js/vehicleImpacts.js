import * as THREE from 'three';

const ray = new THREE.Raycaster();
const material = new THREE.MeshBasicMaterial({
  vertexColors:true, polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-2
});
const capacity = 24;

// A ragged bare-metal lip around a dark puncture. Shared by every panel.
function puncture() {
  const positions=[], colors=[];
  const points = Array.from({length:14},(_,i)=>{
    const angle = i*Math.PI/7;
    const radius = .031 + .006*Math.sin(i*17);
    return [radius*Math.cos(angle),radius*Math.sin(angle),0];
  });
  for (let i=0;i<points.length;i++) {
    const a=points[i], b=points[(i+1)%points.length];
    const c=a.map(n=>n*.67), d=b.map(n=>n*.67);
    positions.push(0,0,0,...c,...d,...a,...b,...c,...c,...b,...d);
    const edge = i%3===0 ? .47 : .16;
    for(let j=0;j<9;j++) colors.push(j<3 ? .003 : edge,j<3 ? .003 : edge,j<3 ? .004 : edge);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return g;
}
const geometry=puncture();

export function markVehicleHit(v,origin,direction,limit) {
  if (!v.chassis) return;
  // The simplified distance mesh is never the attachment point.
  v.chassis.updateWorldMatrix(true,true);
  ray.set(origin,direction);
  ray.far=limit;
  const hit=ray.intersectObject(v.chassis).find(({object:m})=>
    m.isMesh && m.visible && !m.userData.interior && !m.userData._isDentPatch &&
    m!==v.flameL && m!==v.flameR && m.parent!==v.fireGroup && m!==v.fireGroup);
  if (!hit) return;
  const panel=hit.object;
  if (panel.material.userData?.vehicleWindow || panel.geometry.userData.panes ||
      panel.userData.slot==='glass') return hit.distance;
  const batches=v.bulletMarks ??= new Map();
  let marks=batches.get(panel);
  if (!marks) {
    marks=new THREE.InstancedMesh(geometry,material,capacity);
    marks.count=0;
    marks.userData._isDentPatch=true;
    marks.raycast=()=>{};
    panel.add(marks);
    batches.set(panel,marks);
  }
  const normal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(panel.matrixWorld));
  if (normal.dot(direction)>0) normal.negate();
  const pose=new THREE.Matrix4().makeRotationFromQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal));
  pose.setPosition(hit.point.addScaledVector(normal,.002));
  pose.premultiply(panel.matrixWorld.clone().invert());
  const index=marks.userData.next ?? 0;
  marks.setMatrixAt(index,pose);
  marks.userData.next=(index+1)%capacity;
  marks.count=Math.min(capacity,marks.count+1);
  marks.instanceMatrix.needsUpdate=true;
  marks.boundingSphere=null;
  return hit.distance;
}

export function clearBulletMarks(v) {
  if (!v.bulletMarks) return;
  for(const marks of v.bulletMarks.values()){
    marks.removeFromParent();
    marks.dispose();
  }
  v.bulletMarks.clear();
}
