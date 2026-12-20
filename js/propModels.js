import * as THREE from 'three';

// Prefabs compile synchronously. Resolve the four shared meshes before registration.
// Headless world tools and failed downloads retain the procedural fallbacks.
const models = new Map();
if (typeof window !== 'undefined') {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  await Promise.all(['bench', 'hydrant', 'trashcan', 'cereal'].map(async name => {
    try {
      const url = new URL('../assets/models/props/' + name + '.glb', import.meta.url);
      const { scene } = await loader.loadAsync(url.href);
      const mesh = scene.getObjectByName(name);
      if (!mesh?.geometry?.attributes.color) throw new Error('Missing painted mesh');
      mesh.geometry.userData.shared = mesh.material.userData.shared = true;
      mesh.material.metalness = { hydrant: 0.32, trashcan: 0.25 }[name] ?? 0;
      mesh.material.roughness = 0.64;
      models.set(name, mesh);
    } catch (error) {
      console.warn('Using procedural ' + name, error);
    }
  }));
}

export function propPart(name) {
  const mesh = models.get(name);
  return mesh && { geometry: mesh.geometry, m: mesh.material, cast: true, recv: true };
}

export function propMesh(name) {
  const part = propPart(name);
  if (!part) return null;
  const mesh = new THREE.Mesh(part.geometry, part.m);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
