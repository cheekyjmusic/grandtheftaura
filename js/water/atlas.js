// ./water/atlas.js
import * as THREE from 'three';

import { ATLAS_SIZE, buildAtlasPixels } from './atlasPixels.js';
export { ATLAS_SIZE, SURFACE_BUBBLE_MEAN } from './atlasPixels.js';

function configureLinearAtlasTex(data, size, anisotropy) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createWaterAtlases(renderer, { size = ATLAS_SIZE } = {}) {
  const maxAniso = renderer?.getMaxAnisotropy?.() ?? renderer?.capabilities?.getMaxAnisotropy?.() ?? 1;
  const anisotropy = Math.min(4, Math.max(1, maxAniso));

  // Keep texture references stable while a worker paints the two RGBA maps.
  const surfaceAtlas = configureLinearAtlasTex(null, size, anisotropy);
  const frothMap = configureLinearAtlasTex(null, size, anisotropy);
  let worker, finish;
  const ready = new Promise(resolve => {
    const timer = setTimeout(() => finish(), 10000);
    finish = (pixels, cancelled = false) => {
      if (!finish) return;
      finish = null;
      clearTimeout(timer);
      worker?.terminate();
      if (!cancelled) {
        const { surface, froth } = pixels || buildAtlasPixels(size);
        surfaceAtlas.image.data = surface;
        frothMap.image.data = froth;
        surfaceAtlas.needsUpdate = frothMap.needsUpdate = true;
      }
      resolve();
    };
    try {
      worker = new Worker(new URL('./atlasWorker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => finish?.(data);
      worker.onerror = () => finish?.();
      worker.postMessage(size);
    } catch {
      finish();
    }
  });

  return {
    size, ready, surfaceAtlas, frothMap,
    dispose() {
      finish?.(null, true);
      surfaceAtlas.dispose();
      frothMap.dispose();
    }
  };
}
