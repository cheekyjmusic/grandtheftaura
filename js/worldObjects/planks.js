import * as THREE from 'three';

const decks = new Map();
let source, relief;

// Generate the height field once from the same image as the colour map.
function loadPlanks() {
  relief = new THREE.CanvasTexture(document.createElement('canvas'));
  source = new THREE.TextureLoader().load(new URL('../../assets/textures/planks.png', import.meta.url).href, texture => {
    const canvas = relief.image;
    canvas.width = texture.image.width;
    canvas.height = texture.image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(texture.image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const p = pixels.data;
    for (let i = 0; i < p.length; i += 4) {
      const luma = p[i] * 0.2126 + p[i+1] * 0.7152 + p[i+2] * 0.0722;
      p[i] = p[i+1] = p[i+2] = luma;
    }
    ctx.putImageData(pixels, 0, 0);
    for (const mat of decks.values()) {
      mat.map.needsUpdate = mat.bumpMap.needsUpdate = true;
    }
  });
  source.colorSpace = THREE.SRGBColorSpace;
}

export function plankMaterial(w, d) {
  const key = w + '/' + d;
  if (decks.has(key)) return decks.get(key);
  if (!source) loadPlanks();
  const map = source.clone(), bumpMap = relief.clone();
  for (const tex of [map, bumpMap]) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(w / 3.2, d / 2.1);
    tex.anisotropy = 4;
  }
  const mat = new THREE.MeshStandardMaterial({
    map, bumpMap, bumpScale: 0.035, roughness: 0.96, metalness: 0, envMapIntensity: 0.09,
    color: 0xe5ded6
  });
  mat.userData.authoredPBR = true;
  decks.set(key, mat);
  return mat;
}
