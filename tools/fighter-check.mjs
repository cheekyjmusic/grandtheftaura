import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(id, ctx, next) {
    return id === 'three' ? { shortCircuit: true, url: new URL('../vendor/three.module.js', import.meta.url).href } : next(id, ctx);
  }
});
const THREE = await import('three');
const { GLTFLoader } = await import('../vendor/loaders/GLTFLoader.js');
const { rigFighter } = await import('../js/fighterRig.js');
globalThis.self = globalThis;
// Exercise the real GLB loader without a browser image decoder.
globalThis.createImageBitmap = async blob => ({ size: blob.size });
const bytes = await readFile(new URL('../assets/models/vehicles/fighter.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
const rig = rigFighter(scene);
const part = name => scene.getObjectByName(name);
let triangles = 0;
scene.traverse(node => {
  if (node.isMesh) triangles += node.geometry.index.count / 3;
});
assert(triangles < 35000);
for (const map of ['map', 'normalMap', 'roughnessMap']) assert(rig.hull.material[map].image.size > 0);
const nozzle = part('Nozzles');
const contraction = () => nozzle.morphTargetInfluences[nozzle.morphTargetDictionary.Contract];
rig.update(0, true, 0, false, 1);
assert.equal(contraction(), 1);
for (const name of ['GearFront', 'GearP', 'GearN']) {
  const wheel = part(name);
  wheel.updateWorldMatrix(true, false);
  assert(Math.abs(new THREE.Box3().setFromObject(wheel, true).min.y + 1.6) < 0.025);
}
for (const flap of ['Inner', 'Outer']) {
  assert(part(flap + 'P').parent.rotation.x < 0);
  assert(part(flap + 'N').parent.rotation.x > 0);
}
rig.update(0.1, false, 0.5, false, -1);
assert(contraction() > 0 && contraction() < 1);
assert(part('OuterP').parent.rotation.x > 0);
assert(part('GearFront').parent.rotation.x > 0);
for (let i = 2; i <= 12; i++) rig.update(i / 10, false, 1, true);
assert.equal(contraction(), 0);
assert(part('Doors').visible);
for (const name of ['GearFront', 'GearP', 'GearN']) assert(!part(name).parent.visible);
for (let i = 13; i <= 24; i++) rig.update(i / 10, true, 0, false);
assert(!part('Doors').visible);
assert.equal(contraction(), 1);
for (const name of ['GearFront', 'GearP', 'GearN']) assert(part(name).parent.visible);
console.log(`Fighter rig passed, ${triangles} triangles`);
