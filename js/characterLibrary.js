import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const libraries = new Map();
const colored = new WeakMap();
const loader = new GLTFLoader();

function getLibrary(type, lod) {
  const key = type + '-' + lod;
  if (!libraries.has(key)) {
    const url = new URL('../assets/models/characters/' + key + '.glb', import.meta.url);
    const task = loader.loadAsync(url.href).then(({scene}) => {
      const parts = new Map();
      scene.traverse(node => {
        if (node.isMesh) {
          node.geometry.userData.shared = true;
          parts.set(node.userData.name || node.name, node.geometry);
        }
      });
      return parts;
    }).catch(error => {
      libraries.delete(key);
      throw error;
    });
    libraries.set(key, task);
  }
  return libraries.get(key);
}

// Keep garment colors and atlas UVs from the appearance configuration. The
// library uses identical vertex/joint ordering, so no animation retargeting is needed.
function appearanceGeometry(base, original, faceVariant = 0) {
  let variants = colored.get(base);
  if (!variants) colored.set(base, variants = new WeakMap());
  let byFace = variants.get(original);
  if (!byFace) variants.set(original, byFace = new Map());
  if (byFace.has(faceVariant)) return byFace.get(faceVariant);
  if (base.attributes.position.count !== original.attributes.position.count) {
    throw new Error('Character library vertex layout mismatch');
  }
  const result = base.clone();
  if (original.attributes.color) result.setAttribute('color', original.attributes.color);
  if (faceVariant) {
    const position = result.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      if (y < .55 || z > .015) continue;
      const jaw = Math.exp(-Math.pow((y-.59)/.039,2));
      const cheek = Math.exp(-Math.pow((y-.64)/.028,2));
      const nose = Math.exp(-Math.pow(x/.024,2)-Math.pow((y-.625)/.027,2));
      position.setXYZ(i, x*(1+faceVariant*.025*(jaw-cheek)), y, z-faceVariant*.0016*nose);
    }
  }
  result.userData.shared = Boolean(original.userData.shared);
  result.computeBoundingSphere();
  byFace.set(faceVariant,result);
  return result;
}

export function applyCharacterLibrary(root, type, lod, slots, faceVariant) {
  const revision = (root.userData.libraryRevision || 0) + 1;
  root.userData.libraryRevision = revision;
  const originals = slots.map(({mesh}) => mesh.geometry);
  getLibrary(type,lod).then(parts => {
    if (root.userData.libraryRevision !== revision || root.userData.characterDisposed) return;
    const replacements = slots.map(({name}, i) => {
      const base = parts.get(name);
      if (!base) throw new Error('Missing character library part: '+name);
      return appearanceGeometry(base, originals[i], name.startsWith('skin_') ? faceVariant : 0);
    });
    slots.forEach(({mesh}, i) => {
      mesh.geometry = replacements[i];
      if (!originals[i].userData.shared) originals[i].dispose();
    });
    root.userData.characterAsset = type + '-' + lod;
  }).catch(error => console.warn('Character GLB unavailable', type, lod, error));
}
