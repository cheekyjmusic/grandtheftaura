import { TSL } from '../gpu.js';

export function live(source) {
  return TSL.uniform(source.value).onRenderUpdate(() => source.value);
}

// A node graph can be reused for different material instances. Resolve the
// texture on every draw, just like materialReference does for colour and gloss.
export function sample(m, slot, coords) {
  return TSL.texture(m[slot], coords).onObjectUpdate(({material}) => material[slot]);
}

export function inView(v) {
  return TSL.cameraViewMatrix.mul(TSL.vec4(v, 0)).xyz;
}

// Three transforms positionLocal before calling the custom positionNode.
// These effects need the original, per-instance frame for bending and UVs.
export function instanceFrame() {
  return TSL.Fn(builder => builder.object.isInstancedMesh
    ? TSL.referenceAttribute('instanceMatrix', 'mat4') : TSL.mat4())();
}

export function faceCoordinates(p, n) {
  const a = n.abs();
  return a.y.greaterThan(a.x.max(a.z)).select(p.xz, a.x.greaterThan(a.z).select(p.zy, p.xy));
}
