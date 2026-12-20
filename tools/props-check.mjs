import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Box3, Vector3 } from '../vendor/three.module.js';

registerHooks({resolve(id, context, next) {
  if (id === 'three' || id.startsWith('three/addons/')) {
    return {shortCircuit:true, url:new URL('../vendor/' + (id === 'three' ? 'three.module.js' : id.slice(13)), import.meta.url).href};
  }
  return next(id, context);
}});
globalThis.window = globalThis.self = globalThis;
globalThis.ProgressEvent = class {};
globalThis.fetch = async request => new Response(await readFile(new URL(request.url)));
const { propPart, propMesh } = await import('../js/propModels.js');
for (const [name, expected] of Object.entries({
  bench: [2.2, 0.97, 0.755], hydrant: [0.594, 0.85, 0.497],
  trashcan: [0.61, 0.967, 0.61], cereal: [0.345, 0.461, 0.153]
})) {
  const mesh = propMesh(name);
  assert(mesh?.material.vertexColors, name);
  const paint = mesh.geometry.attributes.color;
  assert(new Set(Array.from({length: paint.count}, (_, i) => paint.getX(i))).size >= 3);
  assert.equal(mesh.geometry, propPart(name).geometry);
  const bounds = new Box3().setFromObject(mesh);
  const size = bounds.getSize(new Vector3());
  console.log(name, size.toArray(), mesh.geometry.index.count / 3, 'triangles');
  assert(Math.abs(bounds.min.y) < 0.002);
  assert(size.distanceTo(new Vector3(...expected)) < 0.025);
}

