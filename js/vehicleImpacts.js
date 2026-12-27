import * as THREE from 'three';

const ray = new THREE.Raycaster();
const material = new THREE.MeshBasicMaterial({
  vertexColors:true, polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-2
});
material.userData.shared = true;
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
  g.userData.shared = true;
  return g;
}
const geometry=puncture();

function puncturePose(point, normal) {
  const pose = new THREE.Matrix4().makeRotationFromQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal));
  pose.setPosition(point.clone().addScaledVector(normal, .002));
  return pose;
}

// Static surfaces share one draw call. Retire the oldest puncture when full.
const worldCapacity = 256;
let worldMarks;
const surfaces = [];

export function markWorldHit(root, point, normal, box) {
  if (!worldMarks) {
    worldMarks = new THREE.InstancedMesh(geometry, material, worldCapacity);
    worldMarks.name = 'Bullet holes';
    worldMarks.userData.persistentFX = true;
    worldMarks.userData.studioSelectable = false;
    worldMarks.raycast = () => {};
    worldMarks.count = 0;
    root.add(worldMarks);
  }
  const index = worldMarks.userData.next ?? 0;
  surfaces[index] = box;
  worldMarks.setMatrixAt(index, puncturePose(point, normal));
  worldMarks.userData.next = (index + 1) % worldCapacity;
  worldMarks.count = Math.min(worldCapacity, worldMarks.count + 1);
  worldMarks.instanceMatrix.needsUpdate = true;
  worldMarks.boundingSphere = null;
}

export function pruneWorldMarks(isIndexed) {
  if (!worldMarks) return;
  for (let i = 0; i < surfaces.length; i++) {
    const box = surfaces[i];
    if (!box || isIndexed(box)) continue;
    surfaces[i] = null;
    worldMarks.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    worldMarks.instanceMatrix.needsUpdate = true;
  }
}

export function clearWorldMarks() {
  if (!worldMarks) return;
  worldMarks.removeFromParent();
  worldMarks.dispose();
  worldMarks = null;
  surfaces.length = 0;
}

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
  markPanel(v, hit, direction);
  return hit.distance;
}

export function markPropHit(prop, mesh, origin, direction, limit) {
  mesh.updateWorldMatrix(true, true);
  ray.set(origin, direction);
  ray.far = limit;
  const hit = ray.intersectObject(mesh).find(({object}) => object.visible && object.isMesh);
  if (hit) markPanel(prop, hit, direction);
}

function markPanel(v, hit, direction) {
  const panel = hit.object;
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
  const normal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(panel.matrixWorld));
  if (normal.dot(direction) > 0) normal.negate();
  const pose = puncturePose(hit.point, normal);
  pose.premultiply(panel.matrixWorld.clone().invert());
  const index=marks.userData.next ?? 0;
  marks.setMatrixAt(index,pose);
  marks.userData.next=(index+1)%capacity;
  marks.count=Math.min(capacity,marks.count+1);
  marks.instanceMatrix.needsUpdate=true;
  marks.boundingSphere=null;
}

export function clearBulletMarks(v) {
  if (!v.bulletMarks) return;
  for(const marks of v.bulletMarks.values()){
    marks.removeFromParent();
    marks.dispose();
  }
  v.bulletMarks.clear();
}
