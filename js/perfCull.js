// ENGINE_MAX_OPT_V1
import * as THREE from 'three';
import { withoutRenderFade } from './renderDistance.js';

const K_MAIN = 0.0042;
const K_SHADOW = 0.012;
const HORIZ_MAXDIST_MIN_R2 = 9;
const NO_DETAIL_CULL_R2 = 144;

const state = {
  enabled: true,
  kMain: K_MAIN,
  kShadow: K_SHADOW,
  kMainSq: K_MAIN * K_MAIN,
  kShadowSq: K_SHADOW * K_SHADOW,
  cx: 0, cy: 0, cz: 0,
  inShadow: false,
  maxDist: Infinity,
  maxDistSq: Infinity,
  suspended: 0,
  adds: 0
};

let installed = false;
const _v = new THREE.Vector3();
const _sphere = new THREE.Sphere();

export function installDetailCull(renderer) {
  if (installed) return;
  installed = true;

  const origAdd = THREE.Object3D.prototype.add;
  THREE.Object3D.prototype.add = function patchedAdd() {
    state.adds++;
    if (arguments.length === 1) return origAdd.call(this, arguments[0]);
    return origAdd.apply(this, arguments);
  };

  const origIntersects = THREE.Frustum.prototype.intersectsObject;
  THREE.Frustum.prototype.intersectsObject = function patchedIntersectsObject(object) {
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
export function setCullMaxDist(d) {
  const valid = Number.isFinite(d) && d > 0;
  state.maxDist = valid ? d : Infinity;
  state.maxDistSq = valid ? d * d : Infinity;
}

export function withoutDetailCull(fn) {
  state.suspended++;
  try { return withoutRenderFade(fn); } finally { state.suspended--; }
}

export function sceneAddCount() { return state.adds; }

export default { installDetailCull, updateDetailCull, setDetailCullEnabled, withoutDetailCull, sceneAddCount };
