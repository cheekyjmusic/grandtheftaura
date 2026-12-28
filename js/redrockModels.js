import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const parts = new Map();

export async function loadRedrockModels() {
  const url = new URL('../assets/models/redrock/frontier.glb', import.meta.url);
  const {scene} = await new GLTFLoader().loadAsync(url.href);
  for (const mesh of scene.children) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.material.roughness = .79;
    mesh.material.userData.shared = true;
    mesh.geometry.userData.shared = true;
    parts.set(mesh.name, mesh);
  }
}

export function frontierModel(name) {
  const mesh = parts.get(name);
  if (!mesh) throw new Error('Missing Redrock model '+name);
  return mesh.clone();
}
