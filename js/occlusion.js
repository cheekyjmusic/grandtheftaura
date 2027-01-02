import * as THREE from 'three';

// Each blocker is an inset rectangle inside a solid box. Keep only the
// largest apparent areas so work per draw stays bounded in dense districts.
const eye = new THREE.Vector3(), forward = new THREE.Vector3();
const center = new THREE.Vector3(), delta = new THREE.Vector3();
const axes = Array.from({length:3}, () => new THREE.Vector3());
const normal = new THREE.Vector3(), sphere = new THREE.Sphere();
const matrix = new THREE.Matrix4(), local = new THREE.Matrix4();
const boxBounds = new THREE.Box3(), support = new THREE.Vector3();
const identity = new THREE.Matrix4();
const cache = new WeakMap();
const blockers = Array.from({length:8}, () => ({
  score:0, corners:Array.from({length:4}, () => new THREE.Vector3()),
  planes:Array.from({length:5}, () => new THREE.Plane())
}));
let count = 0;

function consider(transform, near) {
  center.setFromMatrixPosition(transform);
  delta.subVectors(center, eye);
  const distanceSq = delta.lengthSq();
  if (distanceSq > 120 ** 2 || delta.dot(forward) <= near) return;
  let thin = 0;
  for (let i=0; i<3; i++) {
    axes[i].setFromMatrixColumn(transform,i);
    if (axes[i].lengthSq() < axes[thin].lengthSq()) thin = i;
  }
  const u = axes[(thin+1)%3], v = axes[(thin+2)%3];
  normal.crossVectors(u,v);
  const facing = Math.abs(normal.dot(delta));
  const score = facing / (distanceSq * Math.sqrt(distanceSq));
  if (!(score > .012) || (count === blockers.length && score <= blockers[count-1].score)) return;
  // Never use geometry cut by the camera near plane.
  if (delta.dot(forward) - .5 * (Math.abs(u.dot(forward)) + Math.abs(v.dot(forward)) +
      Math.abs(axes[thin].dot(forward))) <= near + .02 || transform.determinant() <= 0) return;
  const slot = Math.min(count, blockers.length-1);
  const b = blockers[slot];
  let index = slot;
  while (index && blockers[index-1].score < score) {
    blockers[index] = blockers[index-1];
    index--;
  }
  blockers[index] = b;
  count = Math.min(count+1, blockers.length);
  b.score = score;
  const corners = b.corners;
  for (let i=0; i<4; i++) {
    corners[i].copy(center).addScaledVector(u, i===0 || i===3 ? -.495 : .495)
      .addScaledVector(v, i<2 ? -.495 : .495);
  }
  for (let i=0; i<4; i++) {
    const p = b.planes[i].setFromCoplanarPoints(eye,corners[i],corners[(i+1)%4]);
    if (p.distanceToPoint(center)<0) p.negate();
  }
  const back = b.planes[4].setFromNormalAndCoplanarPoint(normal.normalize(),center);
  if (back.distanceToPoint(eye)>0) back.negate();
}

// Upper bound for a box's score is faceArea / distance^2, so most boxes can be
// rejected before consider() does its vector work. Selection is unchanged.
const MIN_SCORE = .012, MARGIN = 1.000001;
const edgeA = new THREE.Vector3(), edgeB = new THREE.Vector3(), edgeC = new THREE.Vector3();
function faceArea(box) {
  box.extractBasis(edgeA, edgeB, edgeC);
  const a = edgeA.lengthSq(), b = edgeB.lengthSq(), c = edgeC.lengthSq();
  // The two longest edges, matching the face consider() uses.
  if (a <= b && a <= c) return edgeA.crossVectors(edgeB, edgeC).length();
  if (b <= c) return edgeB.crossVectors(edgeC, edgeA).length();
  return edgeC.crossVectors(edgeA, edgeB).length();
}

function collect({object:o,geometry:g,material:m,group}, near) {
  if (!g.userData.solidUnitBox || group || g.drawRange.start || g.drawRange.count < 36 ||
      !m.depthWrite || !m.colorWrite || m.transparent || m.opacity < 1 || m.alphaTest ||
      m.alphaMap || m.alphaHash || m.wireframe || m.side === THREE.BackSide ||
      m.clippingPlanes || m.displacementMap || m.stencilWrite || m.isShaderMaterial ||
      m.transmission || m.userData.noOcclusion || o.isSkinnedMesh) return;
  if (!o.isInstancedMesh) return consider(o.matrixWorld,near);
  // Reject distant world chunks before building or scanning their box lists.
  const worldSpace = o.matrixWorld.equals(identity);
  if (worldSpace && o._batchBox && o._batchBox.distanceToPoint(eye) > 120) return;
  const attr = o.instanceMatrix;
  let entry = cache.get(o);
  if (!entry || entry.version !== attr.version || entry.attr !== attr || entry.size !== o.count) {
    entry = {attr,version:attr.version,size:o.count,boxes:[]};
    for (let i=0; i<o.count; i++) {
      o.getMatrixAt(i,local);
      let wide = 0;
      for (let j=0; j<3; j++) if (delta.setFromMatrixColumn(local,j).lengthSq() >= 1) wide++;
      if (wide >= 2 && local.determinant()>0) entry.boxes.push(local.clone());
    }
    // Largest first, so a distant chunk can stop at the first hopeless box.
    entry.boxes.sort((a,b) => faceArea(b) - faceArea(a));
    entry.areas = Float64Array.from(entry.boxes, box => faceArea(box) * MARGIN);
    cache.set(o,entry);
  }
  const {boxes, areas} = entry;
  if (!worldSpace) {
    for (const box of boxes) consider(matrix.multiplyMatrices(o.matrixWorld,box),near);
    return;
  }
  const reach = o._batchBox ? o._batchBox.distanceToPoint(eye) : 0;
  for (let i=0; i<boxes.length; i++) {
    const floor = count === blockers.length ? blockers[count-1].score : MIN_SCORE;
    if (areas[i] <= floor * reach * reach) break;
    const e = boxes[i].elements;
    const x = e[12]-eye.x, y = e[13]-eye.y, z = e[14]-eye.z;
    const d2 = x*x + y*y + z*z;
    if (d2 <= 120 ** 2 && areas[i] > floor * d2) consider(boxes[i],near);
  }
}

function prepare({object:o,geometry:g,material:m}) {
  if (!o.isMesh || !o.frustumCulled || o.isSkinnedMesh || o.isBatchedMesh ||
      o.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      o.onAfterRender !== THREE.Object3D.prototype.onAfterRender ||
      !m.depthTest || m.depthFunc !== THREE.LessEqualDepth || m.isShaderMaterial ||
      m.displacementMap || m.stencilWrite || m.userData.noOcclusion) return false;
  const bounds = o.boundingSphere ?? (o.isInstancedMesh ? null : g.boundingSphere);
  if (!bounds) return false;
  const box = o._batchBox || (g.userData.solidUnitBox && !o.isInstancedMesh && g.boundingBox);
  if (box) {
    boxBounds.copy(box);
    if (!o.matrixWorld.equals(identity)) boxBounds.applyMatrix4(o.matrixWorld);
    return boxBounds;
  }
  return sphere.copy(bounds).applyMatrix4(o.matrixWorld);
}

function hidden(item) {
  const shape = prepare(item);
  if (!shape) return false;
  const box = shape === boxBounds;
  outer: for (let i=0; i<count; i++) {
    const planes = blockers[i].planes;
    for (let j=4; j>=0; j--) {
      const plane = planes[j];
      if (box) {
        const {min,max} = boxBounds, n = plane.normal;
        support.set(n.x >= 0 ? min.x : max.x, n.y >= 0 ? min.y : max.y, n.z >= 0 ? min.z : max.z);
        if (!(plane.distanceToPoint(support) > .05)) continue outer;
      } else if (!(plane.distanceToPoint(sphere.center) > sphere.radius + .05)) continue outer;
    }
    return true;
  }
  return false;
}

// Batch the plane tests across the Wasm boundary. Small lists and hosts
// without Wasm use the same conservative test directly in JS.
let kernel, input, flags;
const capacity = 4096;
export async function initOcclusion(bytes) {
  try {
    const binary = bytes ?? await (await fetch(new URL('./occlusion.wasm', import.meta.url))).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(binary);
    const api = instance.exports;
    input = new Float64Array(api.memory.buffer, api.INPUT.value, 160 + capacity * 7);
    flags = new Uint8Array(api.memory.buffer, api.HIDDEN.value, capacity);
    kernel = api.test;
    return true;
  } catch {
    return false;
  }
}

function compactBatch(items) {
  let offset = 0;
  for (let i=0; i<count; i++) {
    for (const p of blockers[i].planes) {
      p.normal.toArray(input, offset);
      input[offset+3] = p.constant;
      offset += 4;
    }
  }
  let kept = 0;
  for (let start=0; start<items.length; start+=capacity) {
    const size = Math.min(capacity, items.length-start);
    offset = 160;
    for (let i=0; i<size; i++, offset+=7) {
      const shape = prepare(items[start+i]);
      if (shape === boxBounds) {
        shape.min.toArray(input, offset);
        shape.max.toArray(input, offset+3);
        input[offset+6] = -1;
      } else if (shape) {
        shape.center.toArray(input, offset);
        input[offset+6] = shape.radius;
      } else {
        input[offset+6] = Infinity; // always keep excluded objects
      }
    }
    kernel(size, count);
    for (let i=0; i<size; i++) {
      if (!flags[i]) items[kept++] = items[start+i];
    }
  }
  items.length = kept;
}

function compact(items) {
  if (kernel && count >= 3 && items.length >= 256) return compactBatch(items);
  let kept = 0;
  for (let i=0; i<items.length; i++) {
    if (!hidden(items[i])) items[kept++] = items[i];
  }
  items.length = kept;
}

export function filterViewDraws(camera, draws) {
  if (!camera.isPerspectiveCamera) return;
  count = 0;
  eye.setFromMatrixPosition(camera.matrixWorld);
  forward.setFromMatrixColumn(camera.matrixWorld,2).negate().normalize();
  for (const item of draws.opaque) collect(item,camera.near);
  if (!count) return;
  compact(draws.opaque);
  compact(draws.transparent);
  compact(draws.transmissive ?? draws.transparentDoublePass);
}
