import { Color } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const inkUrl = new URL('../assets/models/characters/ink.json', import.meta.url);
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
          if (node.isSkinnedMesh) {
            node.geometry.userData.joints = node.skeleton.bones.map(b => b.name);
          }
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

// Source skin has its own topology and expression UVs. The two channels of
// street garments encode independent cloth/trim colors, including baked shade.
function appearanceGeometry(base, original, name, palette, faceVariant) {
  const skin = name.startsWith('skin_') || name === 'street_body';
  if (!skin) faceVariant = 0;
  let variants = colored.get(base);
  if (!variants) colored.set(base, variants = new WeakMap());
  let byFace = variants.get(original);
  if (!byFace) variants.set(original, byFace = new Map());
  if (byFace.has(faceVariant)) return byFace.get(faceVariant);
  if (!skin && !palette && base.attributes.position.count !== original.attributes.position.count) {
    throw new Error('Character library vertex layout mismatch');
  }
  const result = base.clone();
  if (palette) {
    const [a,b] = palette.map(hex => new Color(hex));
    const c = result.attributes.color;
    for (let i=0; i<c.count; i++) {
      const u=c.getX(i), v=c.getY(i);
      c.setXYZ(i,u*a.r+v*b.r,u*a.g+v*b.g,u*a.b+v*b.b);
    }
  } else if (!skin && original.attributes.color) result.setAttribute('color', original.attributes.color);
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

// Sculpt in bind space before skinning, using the same displacement for
// overlapping garments and skin. Preserve the face, boots, UVs and weights.
const fullerShapes = new WeakMap();
function fullerShape(base) {
  if (fullerShapes.has(base)) return fullerShapes.get(base);
  const result = base.clone();
  const p = result.attributes.position;
  const bell = n => Math.exp(-n*n);
  for (let i=0; i<p.count; i++) {
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const waist = bell((y-.145)/.232);
    const chest = bell((y-.355)/.14);
    const hips = bell((y+.055)/.21);
    const thigh = bell((y+.245)/.198);
    const core = bell(x/.235);
    // Move the arms out from the rib cage without bending the forearms
    // around the waist. Blend through shoulder seams using the rig weights.
    let arm = 0;
    for (let j=0;j<4;j++) {
      const joint=base.attributes.skinIndex.getComponent(i,j);
      if (joint>=3 && joint<=8) arm+=base.attributes.skinWeight.getComponent(i,j);
    }
    const width = .38*waist + .1*chest + .09*hips + .075*thigh;
    const depth = .49*waist + .135*chest + .23*hips + .19*thigh;
    const belly = .056*waist*core*Math.max(0,Math.min(1, .48-z*5));
    const side = x<0 ? -1 : 1;
    const armX = x + side*(.062 + .016*waist) + (x-side*.225)*.16;
    const armZ = z*(1+.15*waist);
    p.setXYZ(i,x*(1+width)*(1-arm)+armX*arm,y-belly*.23*(1-arm),
      (z*(1+depth)-belly)*(1-arm)+armZ*arm);
  }
  result.computeVertexNormals();
  result.computeBoundingSphere();
  result.computeBoundingBox();
  if (base.userData.shared) fullerShapes.set(base,result);
  return result;
}

export function applyCharacterLibrary(root, type, lod, slots, faceVariant) {
  const revision = (root.userData.libraryRevision || 0) + 1;
  root.userData.libraryRevision = revision;
  const originals = slots.map(({mesh}) => mesh.geometry);
  return getLibrary(type,lod).then(parts => {
    if (root.userData.libraryRevision !== revision || root.userData.characterDisposed) return;
    const replacements = slots.map(({name,palette,mesh}, i) => {
      const base = parts.get(name);
      if (!base) throw new Error('Missing character library part: '+name);
      if (mesh.isSkinnedMesh) {
        const joints = base.userData.joints;
        const bones = mesh.skeleton.bones;
        if (joints?.length !== bones.length || bones.some((bone,j) => joints[j] !== bone.name))
          throw new Error('Incompatible character skeleton for '+name);
      }
      const geometry = appearanceGeometry(base, originals[i], name, palette, faceVariant);
      if (root.userData.meta.build !== 'heavy' || !mesh.isSkinnedMesh) return geometry;
      const shaped = fullerShape(geometry);
      if (!geometry.userData.shared) geometry.dispose();
      return shaped;
    });
    slots.forEach(({mesh}, i) => {
      mesh.geometry = replacements[i];
      if (!originals[i].userData.shared) originals[i].dispose();
    });
    root.userData.characterAsset = type + '-' + lod;
  }).catch(error => console.warn('Character GLB unavailable', type, lod, error));
}
