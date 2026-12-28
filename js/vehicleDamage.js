import * as THREE from 'three';

const rest = new WeakMap();
const toBody = new THREE.Matrix4(), toMesh = new THREE.Matrix4();
const point = new THREE.Vector3(), current = new THREE.Vector3();
const bounds = new THREE.Box3();

// Keep the signed area of thin faces positive. Project corrections along
// the crash axis so they cannot bend a panel sideways.
const push = new THREE.Vector3(), gradient = new THREE.Vector3();
let moved = new Uint8Array(0);
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
const ab = new THREE.Vector3(), ac = new THREE.Vector3();
const normal = new THREE.Vector3(), deformed = new THREE.Vector3();
function protectFaces(geometry, source) {
  const pos = geometry.attributes.position;
  const indices = geometry.index?.array;
  const count = indices?.length ?? pos.count;
  for (let pass = 0; pass < 8; pass++) {
    let corrected = false;
    for (let i = 0; i < count; i += 3) {
      let u = indices ? indices[i] : i;
      let v = indices ? indices[i+1] : i+1;
      let w = indices ? indices[i+2] : i+2;
      if (!(moved[u] | moved[v] | moved[w])) continue;
      a.fromBufferAttribute(source,u);
      b.fromBufferAttribute(source,v);
      c.fromBufferAttribute(source,w);
      normal.crossVectors(ab.subVectors(b,a), ac.subVectors(c,a));
      const areaSq = normal.lengthSq();
      if (areaSq < 1e-18) continue;
      a.fromBufferAttribute(pos,u);
      b.fromBufferAttribute(pos,v);
      c.fromBufferAttribute(pos,w);
      deformed.crossVectors(ab.subVectors(b,a), ac.subVectors(c,a));
      const area = normal.dot(deformed);
      if (area >= .08 * areaSq) continue;
      gradient.crossVectors(normal,push);
      const gv = gradient.dot(ac), gw = -gradient.dot(ab), gu = -gv-gw;
      const denom = gu*gu + gv*gv + gw*gw;
      if (denom < 1e-24) continue;
      const step = (.24 * areaSq - area) / denom;
      a.addScaledVector(push,gu*step);
      b.addScaledVector(push,gv*step);
      c.addScaledVector(push,gw*step);
      pos.setXYZ(u,a.x,a.y,a.z);
      pos.setXYZ(v,b.x,b.y,b.z);
      pos.setXYZ(w,c.x,c.y,c.z);
      geometry.boundingBox.expandByPoint(a).expandByPoint(b).expandByPoint(c);
      moved[u] = moved[v] = moved[w] = 1;
      corrected = true;
    }
    if (!corrected) break;
  }
}

function refresh(geometry) {
  geometry.attributes.position.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

export function panelRepairAnimation(chassis) {
  const panels=[];
  chassis.traverse(mesh=>{
    const original=rest.get(mesh);
    if (!original) return;
    const position=mesh.geometry.attributes.position;
    const start=position.array.slice();
    panels.push(t=>{
      for(let i=0;i<start.length;i++) position.array[i]=start[i]+(original.position.array[i]-start[i])*t;
      position.needsUpdate=true;
      mesh.geometry.computeVertexNormals();
    });
  });
  return t=>panels.forEach(update=>update(t));
}

export function restorePanel(mesh) {
  const original = rest.get(mesh);
  if (!original) return;
  const geometry = mesh.geometry;
  geometry.attributes.position.copyArray(original.position.array);
  if (original.normal) {
    geometry.attributes.normal.copyArray(original.normal.array);
    geometry.attributes.normal.needsUpdate = true;
  } else geometry.computeVertexNormals();
  refresh(geometry);
  rest.delete(mesh);
}

// Compress layers together in chassis coordinates. Depth increases towards
// the skin, leaving a rigid core and clearance around the rolling tires.
export function crushBody(v, inverse, hit, direction, severity, hw, hl, ht) {
  const roof = Math.abs(direction.y) > .65 && hit.y > ht * .6;
  const side = !roof && Math.abs(direction.x) > Math.abs(direction.z);
  const axis = roof ? 'y' : side ? 'x' : 'z';
  const across = side ? 'z' : 'x';
  const sign = roof ? 1 : Math.sign(hit[axis] || -direction[axis]);
  const extent = roof ? ht : side ? hw : hl;
  const radius = side ? 1.85 : Infinity;
  const bias = roof || side ? 0 : .22 * hit.x / hw;
  const wheels = [];
  const clearance = (v.wheelRadius || .38) + .09;
  let core = extent * (roof ? .64 : side ? .53 : .63);
  for (const pivot of v.wheelPivots || []) {
    if (!pivot) continue;
    point.setFromMatrixPosition(pivot.matrixWorld).applyMatrix4(inverse);
    if (side) wheels.push(point.z);
    else if (!roof && sign * point.z < extent) {
      core = Math.max(core, sign * point.z + clearance);
    }
  }
  const strain = (roof ? .19 : side ? .22 : .48) * Math.min(1, severity);
  const limit = roof ? .105 : side ? .075 : .26;

  const slope = Math.min(strain, limit / Math.max(.01, extent + .28 - core));
  const contact = hit[across];
  v.chassis.traverse(mesh => {
    if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh ||
        mesh.userData._isDentPatch || mesh.userData.interior || !mesh.geometry?.attributes.position) return;
    for (let p = mesh; p && p !== v.chassis; p = p.parent) {
      if (p === v.flameL || p === v.flameR || p === v.fireGroup ||
          v.wheelSpinners?.includes(p) || v.wheelPivots?.includes(p)) return;
    }
    toBody.multiplyMatrices(inverse, mesh.matrixWorld);
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    bounds.copy(geometry.boundingBox).applyMatrix4(toBody);
    if ((sign > 0 ? bounds.max[axis] : -bounds.min[axis]) <= core ||
        bounds.min[across] >= hit[across] + radius || bounds.max[across] <= hit[across] - radius) return;
    if (!toBody.determinant()) return;
    toMesh.copy(toBody).invert();
    let pos = geometry.attributes.position;
    const original = rest.get(mesh);
    // Avoid reapplying a contact to vertices adjusted by the face guard.
    const last = original?.last;
    if (last && last.axis === axis && last.sign === sign && last.contact === contact &&
        last.slope >= slope && last.core === core) return;
    const source = original?.position || pos;
    if (pos.count > moved.length) moved = new Uint8Array(pos.count);
    else moved.fill(0,0,pos.count);
    let changed = false;
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(source, i).applyMatrix4(toBody);
      const layer = sign * point[axis] - core - Math.abs(bias) * hw + bias * point.x;
      if (layer <= 0) continue;
      const offset = (point[across] - hit[across]) / radius;
      let weight = side ? 1 - offset * offset : 1;
      if (weight <= 0) continue;
      if (side && point.y < clearance * 2 + .55) {
        let gap = Infinity;
        for (const z of wheels) gap = Math.min(gap, Math.abs(point.z - z) - clearance);
        weight *= Math.min(1, Math.max(0, gap, point.y - clearance * 2) / .55);
      }
      // Take the deepest permanent set per axis. Repeated scrapes cannot
      // ratchet the surface through the structure or undo earlier impacts.
      const depth = Math.min(limit, layer * slope) * weight * weight;
      if (depth <= 0) continue;
      current.fromBufferAttribute(pos, i).applyMatrix4(toBody);
      const target = point[axis] - sign * depth;
      if (sign * (current[axis] - target) <= 1e-6) continue;
      if (!changed) {
        if (!mesh.userData._deformCloned) {
          mesh.geometry = geometry.clone();
          mesh.userData._deformCloned = true;
          pos = mesh.geometry.attributes.position;
        }
        if (!original) {
          const attrs = geometry.attributes;
          rest.set(mesh, geometry === mesh.geometry
            ? {position: attrs.position.clone(), normal: attrs.normal?.clone()} : {position: attrs.position, normal: attrs.normal});
        }
        changed = true;
      }
      current[axis] = target;
      current.applyMatrix4(toMesh);
      mesh.geometry.boundingBox.expandByPoint(current);
      moved[i] = 1;
      pos.setXYZ(i, current.x, current.y, current.z);
    }
    if (changed) {
      rest.get(mesh).last = { axis, sign, contact, slope, core };
      push.set(0,0,0);
      push[axis] = 1;
      push.transformDirection(toMesh);
      protectFaces(mesh.geometry, rest.get(mesh).position);
      mesh.geometry.computeVertexNormals();
      // Grow the original bounds only where vertices moved. A conservative
      // sphere avoids two more full vertex passes during a collision.
      const damaged = mesh.geometry;
      pos.needsUpdate = true;
      damaged.boundingSphere ??= new THREE.Sphere();
      damaged.boundingBox.getBoundingSphere(damaged.boundingSphere);
    }
  });
}
