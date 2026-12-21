import * as THREE from 'three';
import { querySolidBoxes } from './worldkit.js';
import { terrainH, under } from './state.js';

// Sweep the radius around each sample, rather than just the centre of the fist
// or tip of the weapon. The entry fraction is common to static and moving targets.
export function sweptBoxFraction(from, to, box, radius) {
  let enter = 0, exit = 1;
  for (const [axis, min, max] of [
    ['x', box.minX, box.maxX], ['y', box.minY, box.maxY], ['z', box.minZ, box.maxZ]
  ]) {
    const start = from[axis], delta = to[axis] - start;
    if (Math.abs(delta) < 1e-8) {
      if (start < min - radius || start > max + radius) return Infinity;
      continue;
    }
    let a = (min - radius - start) / delta, b = (max + radius - start) / delta;
    if (a > b) [a, b] = [b, a];
    enter = Math.max(enter, a);
    exit = Math.min(exit, b);
    if (enter > exit) return Infinity;
  }
  return enter;
}

// Permit a hand that starts in a collider to withdraw through its nearest
// surface. Crossing toward the far side still registers as a blocked sweep.
function movingOutOfBox(from, to, box, radius) {
  let nearest = Infinity, escaping = false;
  for (const [axis,min,max] of [['x',box.minX,box.maxX],['y',box.minY,box.maxY],['z',box.minZ,box.maxZ]]) {
    const low = from[axis] - min + radius, high = max + radius - from[axis];
    if (low < 0 || high < 0) return false;
    if (low < nearest) { nearest = low; escaping = to[axis] < from[axis]; }
    if (high < nearest) { nearest = high; escaping = to[axis] > from[axis]; }
  }
  return escaping;
}

export function traceMelee(from, to, radius, targets, allowWithdrawal = false) {
  let hit = null, fraction = Infinity;
  const solids = querySolidBoxes(
    Math.min(from.x, to.x) - radius, Math.max(from.x, to.x) + radius,
    Math.min(from.z, to.z) - radius, Math.max(from.z, to.z) + radius
  );
  for (const box of [...solids, ...targets]) {
    if (box.dead || box.trigger || box.water) continue;
    let start = from, end = to;
    if (box.vehicle || box.frame) {
      const v = box.vehicle || box.frame, cos = Math.cos(v.yaw), sin = Math.sin(v.yaw);
      const local = p => new THREE.Vector3((p.x-v.x)*cos-(p.z-v.z)*sin, p.y, (p.x-v.x)*sin+(p.z-v.z)*cos);
      start = local(from); end = local(to);
    }
    const t = sweptBoxFraction(start, end, box, radius);
    if (t === 0 && allowWithdrawal && movingOutOfBox(start, end, box, radius)) continue;
    if (t < fraction) { fraction = t; hit = box; }
  }
  if (!under()) {
    const steps = Math.max(1, Math.ceil(from.distanceTo(to) / .06));
    const delta = to.clone().sub(from);
    let last = 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (t >= fraction) break;
      const point = from.clone().addScaledVector(delta, t);
      if (point.y - radius <= terrainH(point.x, point.z)) {
        let lo = last, hi = t;
        for (let j = 0; j < 5; j++) {
          const m = (lo+hi)/2;
          const p = from.clone().addScaledVector(delta, m);
          if (p.y-radius <= terrainH(p.x,p.z)) hi = m;
          else lo = m;
        }
        fraction = hi;
        hit = { tag: 'terrain' };
        break;
      }
      last = t;
    }
  }
  return hit ? { box: hit, fraction, point: from.clone().lerp(to, fraction), from: from.clone(), radius } : null;
}

// Sample a long weapon from hilt to tip with overlapping spheres. Include
// its cross-section so the blade edge and the hook can both hit a surface.
export function meleeSamples(object, fist = false) {
  if (fist) return [
    { point: new THREE.Vector3(0, 0, -.035), radius: .057 },
    { point: new THREE.Vector3(0, -.01, -.096), radius: .061 }
  ];
  const samples = [];
  object.updateWorldMatrix(true, true);
  const inverse = object.matrixWorld.clone().invert();
  object.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox.clone().applyMatrix4(inverse.clone().multiply(mesh.matrixWorld));
    if (bounds.isEmpty()) return;
    const point = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const axis = size.y >= size.x && size.y >= size.z ? 'y' : size.x >= size.z ? 'x' : 'z';
    const cross = ['x','y','z'].filter(a => a !== axis);
    const radius = Math.max(.012, Math.hypot(size[cross[0]], size[cross[1]]) / 2);
    const start = Math.min(point[axis], bounds.min[axis]+radius*.5);
    const end = Math.max(point[axis], bounds.max[axis]-radius*.5);
    const steps = Math.max(1, Math.ceil((end-start)/radius));
    for (let i = 0; i <= steps; i++) {
      const center = point.clone();
      center[axis] = THREE.MathUtils.lerp(start, end, i/steps);
      samples.push({ point: center, radius });
    }
  });
  return samples.length ? samples : [{ point: new THREE.Vector3(0,-.045,0), radius: .075 }];
}
