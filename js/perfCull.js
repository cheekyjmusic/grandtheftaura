// ENGINE_MAX_OPT_V1
import * as THREE from 'three';
import { withoutRenderFade } from './renderDistance.js';

const K_MAIN = 0.0042;
const K_SHADOW = 0.012;
const HORIZ_MAXDIST_MIN_R2 = 9;
const NO_DETAIL_CULL_R2 = 144;
const NEAR_LOD_SQ = 52 ** 2;

const state = {
  enabled: true,
  kMain: K_MAIN,
  kShadow: K_SHADOW,
  kMainSq: K_MAIN * K_MAIN,
  kShadowSq: K_SHADOW * K_SHADOW,
  cx: 0, cy: 0, cz: 0,
  inShadow: false,
  waterCeiling: Infinity,
  maxDist: Infinity,
  maxDistSq: Infinity,
  suspended: 0,
  adds: 0
};

let installed = false;
const _v = new THREE.Vector3();
const _sphere = new THREE.Sphere();
const identity = new THREE.Matrix4();

export function installDetailCull(renderer) {
  if (installed) return;
  installed = true;

  const origAdd = THREE.Object3D.prototype.add;
  THREE.Object3D.prototype.add = function patchedAdd() {
    state.adds++;
    if(watching && arguments.length===1){
      let p=this;
      while(p && !p.isScene && !dirty.has(p))p=p.parent;
      if(p?.isScene)dirty.add(arguments[0]);
    }
    if (arguments.length === 1) return origAdd.call(this, arguments[0]);
    return origAdd.apply(this, arguments);
  };

  const origIntersects = THREE.Frustum.prototype.intersectsObject;
  THREE.Frustum.prototype.intersectsObject = function patchedIntersectsObject(object) {
    // WebGPU renders output, bloom, FXAA and environment passes as
    // QuadMesh objects at the origin. Their vertices are in clip space.
    // World-distance culling would drop the entire frame outside the city.
    if (object.isQuadMesh) return true;
    // The native PCF shadow pass otherwise queues and sorts receivers
    // before rejecting them at draw time.
    if (state.inShadow && renderer?.isWebGPURenderer && !object.castShadow &&
        renderer.shadowMap.type !== THREE.VSMShadowMap) return false;
    if (object._batchBox && state.enabled && !state.suspended) {
      bounds.copy(object._batchBox);
      if (!object.matrixWorld.equals(identity)) bounds.applyMatrix4(object.matrixWorld);
      if (!this.intersectsBox(bounds)) return false;
      if (!state.inShadow && state.waterCeiling !== Infinity &&
          (bounds.min.y > state.waterCeiling ||
           bounds.min.x > state.cx + 110 || bounds.max.x < state.cx - 110 ||
           bounds.min.z > state.cz + 110 || bounds.max.z < state.cz - 110)) return false;
      if (!object.userData.noDetailCull) {
        const dx = Math.max(bounds.min.x - state.cx, 0, state.cx - bounds.max.x);
        const dz = Math.max(bounds.min.z - state.cz, 0, state.cz - bounds.max.z);
        const d2 = dx * dx + dz * dz;
        const dy = Math.max(bounds.min.y - state.cy, 0, state.cy - bounds.max.y);
        if (object.nearGeometry) {
          const near = object.nearGeometry;
          // Use the nearest point in 3D for mesh detail, but keep the
          // horizontal render horizon independent of flight altitude.
          object.geometry = d2 + dy * dy < NEAR_LOD_SQ ? near : near.distant;
        }
        const mat = object.material;
        if (!state.inShadow && d2 > state.maxDistSq && mat.fog && !mat.isShaderMaterial && !mat.userData?.noRenderFade) return false;
        // Apply the low-tier small-detail test only if every member fails it.
        const threshold = state.inShadow ? state.kShadowSq : state.kMainSq;
        if (object._memberRadius ** 2 * object.matrixWorld.getMaxScaleOnAxis() ** 2 < threshold * (d2 + dy*dy)) return false;
      }
      return true;
    }
    if (object._trimVersion !== undefined && state.enabled && !state.suspended &&
        !object.userData.noDetailCull && object.instanceMatrix.version === object._trimVersion) {
      bounds.copy(object.boundingBox).applyMatrix4(object.matrixWorld);
      if (!this.intersectsBox(bounds)) return false;
      const dx = Math.max(bounds.min.x-state.cx, 0, state.cx-bounds.max.x);
      const dy = Math.max(bounds.min.y-state.cy, 0, state.cy-bounds.max.y);
      const dz = Math.max(bounds.min.z-state.cz, 0, state.cz-bounds.max.z);
      const threshold = state.inShadow ? state.kShadowSq : state.kMainSq;
      if (object._trimRadiusSq * object.matrixWorld.getMaxScaleOnAxis()**2 < threshold*(dx*dx+dy*dy+dz*dz)) return false;
    }
    // Three's aggregate sphere already includes all instance translations.
    // Cull whole prop batches only when even the nearest edge is out of range.
    if (!state.inShadow && state.enabled && !state.suspended && object.isInstancedMesh &&
        object.boundingSphere && !object.userData.noDetailCull) {
      _sphere.copy(object.boundingSphere).applyMatrix4(object.matrixWorld);
      const {center, radius} = _sphere;
      const distXZ = (center.x-state.cx)**2 + (center.z-state.cz)**2;
      if (state.waterCeiling !== Infinity &&
          (center.y-radius > state.waterCeiling || distXZ > (110+radius)**2)) return false;
      if (object.material.fog && !object.material.userData?.noRenderFade &&
          distXZ > (state.maxDist+radius)**2) return false;
      return this.intersectsSphere(_sphere);
    }
    if (!state.enabled || state.suspended > 0 || object.isInstancedMesh || object.isSkinnedMesh || object.isBatchedMesh || object.isSprite) {
      return origIntersects.call(this, object);
    }
    const g = object.geometry;
    const bs = object.boundingSphere || (g && g.boundingSphere);
    if (!bs || bs.radius <= 0 || (object.userData && object.userData.noDetailCull)) {
      return origIntersects.call(this, object);
    }

    const te = object.matrixWorld.elements;
    const c = bs.center;
    let wx, wy, wz;
    if (c.x === 0 && c.y === 0 && c.z === 0) {
      wx = te[12]; wy = te[13]; wz = te[14];
    } else {
      wx = te[0] * c.x + te[4] * c.y + te[8] * c.z + te[12];
      wy = te[1] * c.x + te[5] * c.y + te[9] * c.z + te[13];
      wz = te[2] * c.x + te[6] * c.y + te[10] * c.z + te[14];
    }

    const dx = wx - state.cx;
    const dy = wy - state.cy;
    const dz = wz - state.cz;
    const d2h = dx * dx + dz * dz;
    const d2 = d2h + dy * dy;

    const s0 = te[0] * te[0] + te[1] * te[1] + te[2] * te[2];
    const s1 = te[4] * te[4] + te[5] * te[5] + te[6] * te[6];
    const s2 = te[8] * te[8] + te[9] * te[9] + te[10] * te[10];
    const maxScaleSq = s0 > s1 ? (s0 > s2 ? s0 : s2) : (s1 > s2 ? s1 : s2);
    const r2 = bs.radius * bs.radius * maxScaleSq;
    let r = -1;

    if (!state.inShadow) {
      if (state.waterCeiling !== Infinity) {
        r = Math.sqrt(r2);
        if (wy - r > state.waterCeiling || d2h > (110 + r) ** 2) return false;
      }
      if (state.maxDist < 1e8) {
        const d2Max = r2 >= HORIZ_MAXDIST_MIN_R2 ? d2h : d2;
        if (d2Max > state.maxDistSq) {
          r = Math.sqrt(r2);
          const lim = state.maxDist + r;
          if (d2Max > lim * lim) return false;
        }
      }
      if (r2 < NO_DETAIL_CULL_R2 && r2 <= state.kMainSq * d2) return false;
    } else if (r2 <= state.kShadowSq * d2) {
      return false;
    }

    // Directly test world sphere so Three.js skips redundant applyMatrix4 + 3x sqrt().
    _sphere.center.set(wx, wy, wz);
    _sphere.radius = r >= 0 ? r : Math.sqrt(r2);
    return this.intersectsSphere(_sphere);
  };

  const sm = renderer && renderer.shadowMap;
  if (renderer?.isWebGPURenderer) {
    const pipeline = renderer.drawingPipeline;
    const begin = pipeline.begin.bind(pipeline);
    pipeline.begin = (camera, context) => {
      state.inShadow = camera.isShadowCamera === true;
      begin(camera, context);
    };
    const finish = pipeline.finishRenderList.bind(pipeline);
    pipeline.finishRenderList = list => {
      state.inShadow = false;
      finish(list);
    };
  }
  if (sm && typeof sm.render === 'function') {
    const origRender = sm.render.bind(sm);
    sm.render = function patchedShadowRender(a, b, c) {
      state.inShadow = true;
      try { origRender(a, b, c); } finally { state.inShadow = false; }
    };
  }
}

export function updateDetailCull(camera, scale = 1) {
  // Keep the projected cutoff stable in framebuffer pixels as resolution changes.
  const pixelScale = Math.max(0.55, scale);
  state.kMainSq = (K_MAIN / pixelScale) ** 2;
  state.kShadowSq = (K_SHADOW / pixelScale) ** 2;
  camera.getWorldPosition(_v);
  state.cx = _v.x; state.cy = _v.y; state.cz = _v.z;
}

export function setDetailCullEnabled(on) { state.enabled = !!on; }
export function setCullMaxDist(d) {
  const valid = Number.isFinite(d) && d > 0;
  state.maxDist = valid ? d : Infinity;
  state.maxDistSq = valid ? d * d : Infinity;
}

// Only submerged geometry contributes to short-range refraction. Keep
// shadow casters in the sun pass and leave unbounded meshes alone.
export function withRefractionCull(surfaceY, draw) {
  const previous = state.waterCeiling;
  state.waterCeiling = surfaceY + 1;
  try { return draw(); } finally { state.waterCeiling = previous; }
}

export function withoutDetailCull(fn) {
  state.suspended++;
  try { return withoutRenderFade(fn); } finally { state.suspended--; }
}

export function sceneAddCount() { return state.adds; }

export default { installDetailCull, updateDetailCull, setDetailCullEnabled, withoutDetailCull, sceneAddCount };

// Queue only attached subtrees after the initial material pass.
let watching=false;
const dirty=new Set();
export function watchMaterials(){ watching=true; }
export function flushMaterials(scene,visit){
  if(!dirty.size) return;
  const deadline=performance.now()+1.2;
  for(const root of dirty){
    dirty.delete(root);
    let p=root.parent;
    while(p && p!==scene && !dirty.has(p)) p=p.parent;
    if(p===scene) visit(root);
    if(performance.now()>deadline)break;
  }
}

// Limit traversal to the current view. Only use during synchronous draw calls.
// Keep simulation, raycasts, map capture and streaming on the full hierarchy.
const view = new THREE.Frustum(), projection = new THREE.Matrix4();
const bounds = new THREE.Box3(), vehicle = new THREE.Sphere();
const drawRoots = [];
let allRoots = null;

// Test openings in building space, separately for each camera (including
// mirrors). Keep this independent of world streaming and collision.
const localView = new THREE.Frustum(), localEye = new THREE.Vector3();
const roomMatrix = new THREE.Matrix4(), hiddenRooms = [];
function cullInteriors(building, camera, shadow) {
  roomMatrix.copy(building.matrixWorld).invert();
  localEye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(roomMatrix);
  localView.setFromProjectionMatrix(roomMatrix.multiplyMatrices(projection, building.matrixWorld), camera.coordinateSystem);
  for (const room of building._rooms) {
    if (!room.group.visible || room.bounds.containsPoint(localEye)) continue;
    if (room.casts && shadow && shadow.intersectsBox(bounds.copy(room.bounds).applyMatrix4(building.matrixWorld))) continue;
    let visible = false;
    for (const {axis, sign, bounds: portal} of room.openings) {
      const edge = sign > 0 ? portal.min[axis] : portal.max[axis];
      if ((localEye[axis] - edge) * sign >= 0 && localView.intersectsBox(portal)) {
        visible = true;
        break;
      }
    }
    if (!visible) {
      room.group.visible = false;
      hiddenRooms.push(room.group);
    }
  }
}

// World batches already store world-space bounds. The common path needs
// neither a matrix compose nor a box copy. Keep moved editor chunks live.
function atOrigin(o) {
  const p = o.position, q = o.quaternion, s = o.scale;
  return p.x === 0 && p.y === 0 && p.z === 0 &&
    q.x === 0 && q.y === 0 && q.z === 0 && q.w === 1 &&
    s.x === 1 && s.y === 1 && s.z === 1;
}

export function beginWorldView(root, camera, shadowLight) {
  camera.updateWorldMatrix(true, false);
  view.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
  root.updateWorldMatrix(true, false);
  let shadow = null;
  if (shadowLight) {
    shadowLight.updateWorldMatrix(true, false);
    shadowLight.target.updateWorldMatrix(true, false);
    shadowLight.shadow.updateMatrices(shadowLight);
    shadow = shadowLight.shadow.getFrustum();
  }
  drawRoots.length = 0;
  const rootIdentity = root.matrixWorld.equals(identity);
  const trees = state.enabled && !state.suspended && rootIdentity && root._treeBatches;
  if (trees) trees.begin();
  for (const child of root.children) {
    if (!child.visible) continue;
    const batch = child._batchCache;
    if (batch && !batch.uncullable) {
      const original = rootIdentity && (child.matrixAutoUpdate ? atOrigin(child) : child.matrix.equals(identity));
      let box = batch.bounds;
      if (!original) {
        if (child.matrixAutoUpdate) child.updateMatrix();
        box = bounds.copy(box).applyMatrix4(child.matrix);
        if (!rootIdentity) box.applyMatrix4(root.matrixWorld);
      }
      if (trees && batch.treeRangeSq && original) {
        const dx = Math.max(box.min.x - state.cx, 0, state.cx - box.max.x);
        const dz = Math.max(box.min.z - state.cz, 0, state.cz - box.max.z);
        const d2 = dx*dx + dz*dz;
        if (!shadow?.intersectsBox(box)) {
          if (d2 > state.maxDistSq || !view.intersectsBox(box)) continue;
          const dy = Math.max(box.min.y - state.cy, 0, state.cy - box.max.y);
          const distanceSq = d2 + dy*dy;
          if (distanceSq >= NEAR_LOD_SQ) {
            trees.append(child, view, distanceSq > batch.treeRangeSq);
            continue;
          }
        }
      } else if (!view.intersectsBox(box) && !shadow?.intersectsBox(box)) continue;
    } else if (child._viewBounds) {
      // Most builder roots are stationary. Reuse the boot bounds for
      // identity transforms and defer their matrix update to visible draws.
      const fixed = rootIdentity && child.matrixAutoUpdate && atOrigin(child) && child._viewMatrix.equals(identity);
      if (!fixed) child.updateWorldMatrix(false, false);
      // If Studio moved the object, let Three handle it normally.
      if (fixed || child.matrixWorld.equals(child._viewMatrix)) {
        const box = child._viewBounds;
        const dx = Math.max(box.min.x - state.cx, 0, state.cx - box.max.x);
        const dz = Math.max(box.min.z - state.cz, 0, state.cz - box.max.z);
        if ((dx*dx + dz*dz > state.maxDistSq || !view.intersectsBox(box)) &&
            !shadow?.intersectsBox(box)) continue;
      }
    } else if (child._viewRadius || (child.userData.vehicleUid && !child._hasViewLight)) {
      // Leave room for trailers, doors, suspension and oversized models.
      vehicle.center.copy(child.position);
      vehicle.radius = (child._viewRadius || 40) * Math.max(1, Math.abs(child.scale.x), Math.abs(child.scale.y), Math.abs(child.scale.z));
      vehicle.applyMatrix4(root.matrixWorld);
      if (!view.intersectsSphere(vehicle) && !shadow?.intersectsSphere(vehicle)) continue;
    }
    if (child._rooms && camera.isPerspectiveCamera) {
      child.updateWorldMatrix(false, false);
      cullInteriors(child, camera, shadow);
    }
    drawRoots.push(child);
  }
  if (trees) trees.finish(drawRoots);
  allRoots = root.children;
  root.children = drawRoots;
}

const trimmed = [];
// Main color pass only. The occlusion pass has already selected blockers
// within 120 m, so retain those chunks in full. Edited batches opt out.
export function trimBoxDraws(opaque) {
  if (!state.enabled || state.suspended) return;
  for (const {object:o} of opaque) {
    const sizes = o._boxSizes;
    if (!sizes || o.count !== sizes.length || o.userData.noDetailCull ||
        o.instanceMatrix.version !== o._boxVersion || !o.matrixWorld.equals(identity)) continue;
    const distance = o._batchBox.distanceToPoint(_v);
    if (distance <= 120) continue;
    const cutoff = state.kMainSq * distance * distance * .36;
    if (sizes[sizes.length-1] >= cutoff) continue;
    let low = 0, high = sizes.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sizes[mid] >= cutoff) low = mid + 1;
      else high = mid;
    }
    o.count = low;
    trimmed.push(o);
  }
}

export function endWorldView(root) {
  for (const o of trimmed) o.count = o._boxSizes.length;
  trimmed.length = 0;
  if (root._treeBatches) root._treeBatches.group.visible = false;
  for (const group of hiddenRooms) group.visible = true;
  hiddenRooms.length = 0;
  if (allRoots) root.children = allRoots;
  allRoots = null;
  drawRoots.length = 0;
}

// Three normally updates hidden descendants too. Skip hidden room and vehicle LOD
// branches only during rendering, retaining ordinary explicit matrix updates.
export function updateLodBranch(force) {
  if (allRoots && !this.visible) return;
  THREE.Object3D.prototype.updateMatrixWorld.call(this, force);
}
