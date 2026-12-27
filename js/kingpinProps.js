import * as THREE from 'three';
const models = new Map();
// Local to Dina's chair, with height measured from the warehouse base.
export const rifleTable = { x: -1.65, z: .3, top: .9, width: 1.4, depth: .76 };
if (typeof window !== 'undefined') {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  await Promise.all(['wheelchair', 'powder-barrels', 'rusty_keep_out_door', 'dynamite_pack', 'kingpin_billboard', 'cigarette', 'lighter', 'kingpin_minigun', 'freighter', 'police_heli', 'manhole'].map(async name => {
    try {
      const { scene } = await loader.loadAsync(new URL(`../assets/models/props/${name}.glb`, import.meta.url).href);
      scene.traverse(mesh => { if (mesh.isMesh) { mesh.castShadow = mesh.receiveShadow = true; mesh.geometry.userData.shared = true; for (const mat of [].concat(mesh.material)) mat.userData.shared = true; } });
      models.set(name, scene);
    } catch (error) { console.warn(`Unable to load ${name}`, error); }
  }));
}
export function kingpinProp(name) { return models.get(name)?.clone(true) ?? null; }
