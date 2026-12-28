import * as THREE from 'three';
import { loadTexture } from './assets.js';

// Prefabs compile synchronously. Resolve shared Blender meshes before registration.
// Headless world tools and failed downloads retain the procedural fallbacks.
const models = new Map();
const tentVariants = new Map();
const finishes = {
  bench: 'wood', crate_stack: 'wood', crate_top: 'wood', cereal: 'paint',
  hydrant: 'paint', trashcan: 'metal', newspaper_box: 'paint', fire_barrel: 'metal',
  shopping_cart: 'brushedsteel', homeless_tent: 'fabric', sleeping_bag: 'fabric',
  maya_wrap: 'fabric', maya_sash: 'fabric', graffiti_wall: 'concrete',
  road_barrier: 'concrete', traffic_cone: 'paint'
};
if (typeof window !== 'undefined') {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const names = ['bench', 'hydrant', 'trashcan', 'cereal', 'cardboard_house', 'cardboard_bed',
    'newspaper_fire', 'homeless_tent', 'sleeping_bag', 'shopping_cart', 'fire_barrel',
    'traffic_cone', 'road_barrier', 'crate_stack', 'crate_top', 'newspaper_box', 'graffiti_wall',
    'discarded_cardboard', 'camp_supplies', 'lianas', 'maya_stela', 'heliconia', 'maya_temple', 'maya_wrap', 'maya_sash', 'maya_spear'];
  await Promise.all(names.map(async name => {
    try {
      const url = new URL('../assets/models/props/' + name + '.glb', import.meta.url);
      const { scene } = await loader.loadAsync(url.href);
      const mesh = scene.getObjectByName(name);
      if (!mesh?.geometry?.attributes.color) throw new Error('Missing painted mesh');
      mesh.geometry.userData.shared = mesh.material.userData.shared = true;
      mesh.material.userData.localFinish = true;
      mesh.material.userData.finish = finishes[name];
      mesh.material.metalness = { hydrant: 0.32, trashcan: 0.25, shopping_cart: .81, fire_barrel: .52 }[name] ?? 0;
      mesh.material.roughness = ['bench', 'hydrant', 'trashcan', 'cereal'].includes(name) ? 0.64 : 0.82;
      if (typeof document !== 'undefined' && ['cardboard_house', 'cardboard_bed', 'discarded_cardboard'].includes(name)) {
        mesh.material.map = loadTexture('assets/textures/cardboard.png');
        mesh.material.bumpMap = loadTexture('assets/textures/cardboard_bump.png', { colorSpace: THREE.NoColorSpace });
        mesh.material.map.flipY = mesh.material.bumpMap.flipY = false;
        mesh.material.bumpScale = 0.045;
        mesh.material.roughness = 0.96;
      }
      if (typeof document !== 'undefined' && (name === 'maya_temple' || name === 'maya_stela')) {
        const stone=loadTexture('assets/textures/rock.png',{colorSpace:THREE.NoColorSpace});
        mesh.material.map=mesh.material.bumpMap=stone;
        mesh.material.bumpScale=.065;
        mesh.material.color.setRGB(1.85,1.82,1.73);
      }
      if (name === 'lianas' || name === 'heliconia' || name === 'newspaper_fire' || name === 'homeless_tent' || name === 'road_barrier' || name === 'graffiti_wall') {
        mesh.material.side = THREE.DoubleSide;
      }
      mesh.material.needsUpdate = true;
      models.set(name, mesh);
    } catch (error) {
      console.warn('Using procedural ' + name, error);
    }
  }));
}

export function propPart(name, tentColor) {
  const mesh = models.get(name);
  if (!mesh) return null;
  let geometry = mesh.geometry;
  if (name === 'homeless_tent' && tentColor !== undefined) {
    const tint = new THREE.Color(tentColor);
    const key = tint.getHex();
    if (!tentVariants.has(key)) {
      const variant = geometry.clone();
      const colors = variant.attributes.color;
      const baseGreen = new THREE.Color(0x53634d).g;
      // The cloth is painted green in the Blender source. Recolor just those
      // shaded vertices so the original tent palette still varies by campsite.
      for (let i = 0; i < colors.count; i++) {
        const r = colors.getX(i), g = colors.getY(i), b = colors.getZ(i);
        if (g <= r * 1.13 || g <= b * 1.13) continue;
        const shade = g / baseGreen;
        colors.setXYZ(i, Math.min(1, tint.r * shade), Math.min(1, tint.g * shade), Math.min(1, tint.b * shade));
      }
      colors.needsUpdate = true;
      variant.userData.shared = true;
      tentVariants.set(key, variant);
    }
    geometry = tentVariants.get(key);
  }
  return { geometry, m: mesh.material, cast: true, recv: true };
}

export function propMesh(name) {
  const part = propPart(name);
  if (!part) return null;
  const mesh = new THREE.Mesh(part.geometry, part.m);
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
