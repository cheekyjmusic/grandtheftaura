import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// The local rig owns all animation, equipment and camera state. Replace only
// its render geometry, even when the asset arrives halfway through a pose.
export function installPlayerModel(rig, scene) {
  const root = rig.tpRig;
  const skeleton = rig.body.skeleton;
  const parts = ['Skin', 'Outfit', 'Trainers', 'Hair'].map(name => {
    const part = scene.getObjectByName(name);
    if (!part?.isSkinnedMesh) throw new Error('Missing player mesh ' + name);
    const remap = part.skeleton.bones.map(b => skeleton.bones.findIndex(t => t.name === b.name));
    if (remap.length !== skeleton.bones.length || remap.includes(-1) ||
        new Set(remap).size !== remap.length) throw new Error('Incompatible player skeleton');
    // Blender orders joints by hierarchy. The game uses its own fixed order.
    const indices = part.geometry.attributes.skinIndex;
    for (let i = 0; i < indices.array.length; i++) indices.array[i] = remap[indices.array[i]];
    return part;
  });
  const [skin, outfit, shoes, hair] = parts;
  const clothes = root.getObjectByName('clothes');
  const trainers = root.getObjectByName('shoes');
  const locks = rig.tpHair.children[0];
  // Hair is weighted entirely to the head. Retain the game's rigid hair
  // attachment and strand material, moving vertices into head space once.
  hair.geometry.translate(0, -rig.tpHead.position.y, 0);
  locks.geometry = hair.geometry;
  locks.material.roughness = 0.68;
  rig.body.geometry = skin.geometry;
  rig.body.material = rig.tpHead.material = root.userData.skinMat = skin.material;
  clothes.geometry = outfit.geometry;
  trainers.geometry = shoes.geometry;
  delete root.userData.lodState;
}

export async function loadPlayerModel(rig) {
  const url = new URL('../assets/models/mateo.glb', import.meta.url);
  const { scene } = await new GLTFLoader().loadAsync(url.href);
  installPlayerModel(rig, scene);
}
