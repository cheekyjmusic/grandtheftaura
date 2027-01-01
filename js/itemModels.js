import * as THREE from 'three';

const models = new Map();
if (typeof window !== 'undefined') {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const ids = 'rpg bat crowbar pipe machete ak47 switchback relay pistol smg shotgun hotdog_shooter surfboard detonator medkit soda burger apple cereal flashlight gas_can cash bear_meat bear_hide deer_meat deer_hide dynamite'.split(' ');
  await Promise.all(ids.map(async id => {
    try {
      // Pixor dynamite (CC0) https://pixor.art/library/weapons/dynamite/
      const asset = id === 'dynamite' ? 'props/dynamite-stick' :
        id === 'detonator' ? 'props/detonator' : 'items/' + id;
      const url = new URL('../assets/models/' + asset + '.glb', import.meta.url);
      const { scene } = await loader.loadAsync(url.href);
      scene.traverse(mesh => {
        if (!mesh.isMesh) return;
        mesh.geometry.userData.shared = true;
        for (const material of [].concat(mesh.material)) material.userData.shared = true;
        mesh.castShadow = mesh.receiveShadow = true;
      });
      if (id === 'medkit') {
        // The syringe rests inside the closed pouch until use.
        const syringe = scene.getObjectByName('Syringe');
        if (syringe) syringe.visible = false;
      }
      if (id === 'dynamite' || id === 'detonator') {
        const holder = new THREE.Group();
        if (id === 'dynamite') {
          scene.getObjectByName('Dynamite_spark')?.removeFromParent();
          scene.scale.setScalar(.57);
          scene.rotation.z = -Math.PI/2;
        } else {
          scene.rotation.x = Math.PI/2;
          scene.scale.setScalar(1.25);
        }
        scene.position.sub(new THREE.Box3().setFromObject(scene,true).getCenter(new THREE.Vector3()));
        holder.add(scene);
        models.set(id,holder);
      } else models.set(id, scene);
    } catch (error) {
      console.warn('Unable to load item model ' + id, error);
    }
  }));
}

export function itemModel(id) {
  return models.get(id)?.clone(true) ?? null;
}

export function displayItemModel(id, size) {
  const model = itemModel(id);
  if (!model) return null;
  const bounds = new THREE.Box3().setFromObject(model);
  const dimensions = bounds.getSize(new THREE.Vector3());
  const holder = new THREE.Group();
  model.position.sub(bounds.getCenter(new THREE.Vector3()));
  holder.add(model);
  holder.scale.setScalar(size / Math.max(dimensions.x, dimensions.y, dimensions.z));
  return holder;
}
