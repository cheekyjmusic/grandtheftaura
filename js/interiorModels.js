import * as THREE from 'three';
import { registerMirrorSurface } from './bathroomMirrors.js';

const models = new Map();
const variants = new Map();
const finishes = {
  Walnut: 'wood', 'Tint cabinet': 'wood', 'Dark trim': 'paint', 'Black plastic': 'paint',
  Linen: 'fabric', 'Tint fabric': 'fabric', Porcelain: 'porcelain', Terracotta: 'plaster',
  Soil: 'earth', 'Brushed metal': 'brushedsteel', Brass: 'metal'
};
const names = [
  'sofa', 'armchair', 'bed', 'nightstand', 'table_lamp', 'floor_lamp', 'wardrobe',
  'tv_stand', 'television', 'coffee_table', 'dining_table', 'chair', 'stool',
  'counter', 'upper_cabinet', 'fridge', 'stove', 'kitchen_sink', 'bath_sink',
  'toilet', 'bathtub', 'mirror', 'bookshelf', 'plant', 'rug', 'wall_art',
  'ceiling_light', 'curtain', 'blind', 'door', 'clay_pot', 'sink_counter', 'piano', 'pool_table', 'desk', 'safe', 'fireplace'
];

if (typeof window !== 'undefined') {
  const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  await Promise.all(names.map(async name => {
    try {
      const { scene } = await loader.loadAsync(new URL('../assets/models/interiors/' + name + '.glb', import.meta.url).href);
      scene.updateMatrixWorld(true);
      const buckets = new Map();
      scene.traverse(mesh => {
        if (!mesh.isMesh) return;
        const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        // Some primitives have no UVs. Project continuously in the merged
        // furniture's local frame, including across submesh boundaries.
        geometry.deleteAttribute("uv");
        const material = mesh.material;
        material.userData.localFinish = true;
        material.userData.finish = finishes[material.name] || 'paint';
        if (name === "mirror" && material.name === "Mirror surface") {
          material.userData.mirrorSurface = "front";
          material.userData.authoredPBR = true;
        }
        const key = material.name;
        if (!buckets.has(key)) buckets.set(key, { material, geometries: [] });
        buckets.get(key).geometries.push(geometry);
      });
      const parts = [];
      for (const { material, geometries } of buckets.values()) {
        const geometry = mergeGeometries(geometries);
        if (!geometry) throw new Error('Incompatible model geometry');
        geometry.userData.shared = material.userData.shared = true;
        parts.push({ geometry, material });
        for (const source of geometries) source.dispose();
      }
      if (!parts.length) throw new Error('Empty interior model');
      models.set(name, parts);
    } catch (error) {
      console.warn('Using procedural interior ' + name, error);
    }
  }));
}

export function interiorParts(name, color) {
  const parts = models.get(name);
  if (!parts || color === undefined) return parts;
  const key = name + ':' + color;
  if (!variants.has(key)) variants.set(key, parts.map(part => {
    if (!part.material.name.startsWith('Tint')) return part;
    const material = part.material.clone();
    material.color.setHex(color);
    material.userData.shared = true;
    return { geometry: part.geometry, material };
  }));
  return variants.get(key);
}

// Use the world's existing detail-tier instancing and streaming.
export function interiorPart(parts, name, p, ry = 0, s = [1, 1, 1], color) {
  const model = interiorParts(name, color);
  if (!model) return false;
  for (const { geometry, material } of model) {
    parts.push({ geometry, m: material, p, r: [0, ry, 0], s, tier: 'detail', cast: false, recv: true });
  }
  return true;
}

export function interiorMesh(name, color) {
  const model = interiorParts(name, color);
  if (!model) return null;
  const group = new THREE.Group();
  for (const { geometry, material } of model) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
    registerMirrorSurface(mesh);
  }
  return group;
}
export function placeInterior(parent, name, p, ry = 0, s = [1, 1, 1], color) {
  const group = interiorMesh(name, color);
  if (!group) return null;
  group.position.set(...p);
  group.rotation.y = ry;
  group.scale.set(...s);
  parent.add(group);
  return group;
}



