import * as THREE from 'three';
import { withoutRenderFade } from './renderDistance.js';

const state = {
  enabled: true,
  kMain: 0.0042,             
  kShadow: 0.012,               
  cx: 0, cy: 0, cz: 0,
  inShadow: false,
  maxDist: Infinity,           // objects wholly beyond this are skipped (render distance)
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

    // Measure to the bounding-sphere CENTRE, not the object origin: meshes with baked
    // world-space geometry (roads, rivers, merged props) have origins far from their
    // geometry and could be culled while the camera is right next to them.
    const c = bs.center;
    let wx, wy, wz;
    if (c.x === 0 && c.y === 0 && c.z === 0) {
      const e = object.matrixWorld.elements;
      wx = e[12]; wy = e[13]; wz = e[14];
    } else {
      _v.copy(c).applyMatrix4(object.matrixWorld);
      wx = _v.x; wy = _v.y; wz = _v.z;
    }
    const dx = wx - state.cx, dy = wy - state.cy, dz = wz - state.cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    const r = bs.radius * object.matrixWorld.getMaxScaleOnAxis();
    if (!state.inShadow && state.maxDist < 1e8) {
      const lim = state.maxDist + r;
      if (d2 > lim * lim) return false;
    }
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
export function setCullMaxDist(d) { state.maxDist = Number.isFinite(d) && d > 0 ? d : Infinity; }

export function withoutDetailCull(fn) {
  state.suspended++;
  // Map/satellite captures also need the render-distance fade off, so wrap in that too.
  try { return withoutRenderFade(fn); } finally { state.suspended--; }
}

export function sceneAddCount() { return state.adds; }

export default { installDetailCull, updateDetailCull, setDetailCullEnabled, withoutDetailCull, sceneAddCount };
