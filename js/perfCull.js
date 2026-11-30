import * as THREE from 'three';

const state = {
  enabled: true,
  kMain: 0.0042,             
  kShadow: 0.012,               
  cx: 0, cy: 0, cz: 0,
  inShadow: false,
  suspended: 0,                
  adds: 0
};

let installed = false;
const _v = new THREE.Vector3();

export function installDetailCull(renderer) {
  if (installed) return;
  installed = true;

  const origAdd = THREE.Object3D.prototype.add;
  THREE.Object3D.prototype.add = function patchedAdd(...args) {
    state.adds++;
    return origAdd.apply(this, args);
  };

  const origIntersects = THREE.Frustum.prototype.intersectsObject;
  THREE.Frustum.prototype.intersectsObject = function patchedIntersectsObject(object) {
    if (!origIntersects.call(this, object)) return false;
    if (!state.enabled || state.suspended > 0) return true;
    if (object.isInstancedMesh || object.isSkinnedMesh || object.isBatchedMesh) return true;
    const g = object.geometry;
    const bs = g && g.boundingSphere;           
    if (!bs || bs.radius <= 0) return true;
    if (object.userData && object.userData.noDetailCull) return true;

    const e = object.matrixWorld.elements;
    const dx = e[12] - state.cx, dy = e[13] - state.cy, dz = e[14] - state.cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    const r = bs.radius * object.matrixWorld.getMaxScaleOnAxis();
    const k = state.inShadow ? state.kShadow : state.kMain;
    return r * r > k * k * d2;
  };

  const sm = renderer && renderer.shadowMap;
  if (sm && typeof sm.render === 'function') {
    const origRender = sm.render.bind(sm);
    sm.render = function patchedShadowRender(a, b, c) {
      state.inShadow = true;
      try { origRender(a, b, c); } finally { state.inShadow = false; }
    };
  }
}

export function updateDetailCull(camera) {
  camera.getWorldPosition(_v);
  state.cx = _v.x; state.cy = _v.y; state.cz = _v.z;
}

export function setDetailCullEnabled(on) { state.enabled = !!on; }

export function withoutDetailCull(fn) {
  state.suspended++;
  try { return fn(); } finally { state.suspended--; }
}

export function sceneAddCount() { return state.adds; }

export default { installDetailCull, updateDetailCull, setDetailCullEnabled, withoutDetailCull, sceneAddCount };
