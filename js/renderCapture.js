import * as THREE from 'three';
import { GPU } from './gpu.js';

// Draw into a small multisampled target on the game's device. Restore the
// active view before yielding so the readback cannot redirect a game frame.
export async function renderThumbnail(renderer, scene, camera, canvas) {
  const { width, height } = canvas;
  const Target = GPU ? GPU.RenderTarget : THREE.WebGLRenderTarget;
  const target = new Target(width, height, { samples: 4 });
  const previous = renderer.getRenderTarget();
  const color = renderer.getClearColor(new THREE.Color());
  const alpha = renderer.getClearAlpha();
  const autoClear = renderer.autoClear;
  try {
    let read;
    try {
      renderer.autoClear = true;
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      if (GPU) {
        read = renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
      } else {
        const buffer = new Uint8Array(width * height * 4);
        read = renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, buffer);
      }
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(color, alpha);
      renderer.autoClear = autoClear;
    }
    const pixels = await read;
    const ctx = canvas.getContext('2d');
    writePixelsToCanvas(pixels, width, height, ctx, ctx.createImageData(width, height), true);
    return canvas;
  } finally {
    target.dispose();
  }
}

const _LINEAR_TO_SRGB = (() => {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    lut[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
  }
  return lut;
})();

export function writePixelsToCanvas(pixels, w, h, ctx, imgData, convertLinearToSrgb, skipPut = false) {
  const dst = imgData.data;
  const rowBytes = w * 4;
  for (let y = 0; y < h; y++) {
    const srcRow = (GPU ? y : h - 1 - y) * rowBytes;
    const destRow = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      const a = pixels[srcRow + x + 3];
      if (a === 0) {
        dst[destRow + x] = 0;
        dst[destRow + x + 1] = 0;
        dst[destRow + x + 2] = 0;
        dst[destRow + x + 3] = 0;
        continue;
      }
      let r = pixels[srcRow + x];
      let g = pixels[srcRow + x + 1];
      let b = pixels[srcRow + x + 2];
      if (a < 255) {
        const invA = 255 / a;
        r = Math.min(255, Math.round(r * invA));
        g = Math.min(255, Math.round(g * invA));
        b = Math.min(255, Math.round(b * invA));
      }
      if (convertLinearToSrgb) {
        dst[destRow + x] = _LINEAR_TO_SRGB[r];
        dst[destRow + x + 1] = _LINEAR_TO_SRGB[g];
        dst[destRow + x + 2] = _LINEAR_TO_SRGB[b];
      } else {
        dst[destRow + x] = r;
        dst[destRow + x + 1] = g;
        dst[destRow + x + 2] = b;
      }
      dst[destRow + x + 3] = a;
    }
  }
  if (!skipPut) ctx.putImageData(imgData, 0, 0);
}
