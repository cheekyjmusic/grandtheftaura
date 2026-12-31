import * as THREE from 'three';

// A small, static acceleration grid for reflections, independent of the
// camera frustum and streamed interiors. One RGBA texel per nearby tower.
export const GRID = 128, CELL = 96, NEIGHBORS = 8;
const width = GRID * NEIGHBORS;
const data = new Float32Array(width * GRID * 4);
export const skyline = new THREE.DataTexture(data, width, GRID, THREE.RGBAFormat, THREE.FloatType);
skyline.userData.shared = true;
skyline.needsUpdate = true;

export function indexSkyline(towers) {
  data.fill(0);
  const cells = new Set();
  const cell = n => Math.floor(n / CELL) + GRID / 2;
  for (const t of towers) {
    for (let z = cell(t.minZ - 2); z <= cell(t.maxZ + 2); z++) {
      for (let x = cell(t.minX - 2); x <= cell(t.maxX + 2); x++) {
        if (x >= 0 && x < GRID && z >= 0 && z < GRID) cells.add(z * GRID + x);
      }
    }
  }
  for (const id of cells) {
    const x = (id % GRID + .5 - GRID / 2) * CELL;
    const z = (Math.floor(id / GRID) + .5 - GRID / 2) * CELL;
    const dist = t => (t.x - x) ** 2 + (t.z - z) ** 2;
    const nearby = towers.filter(t => dist(t) < 400 ** 2).sort((a,b) => dist(a) - dist(b));
    for (let i = 0; i < Math.min(nearby.length, NEIGHBORS); i++) {
      const t = nearby[i];
      // Pack two 12-bit dimensions in eighths of a metre into a float.
      const size = Math.round(t.w * 8) * 4096 + Math.round(t.d * 8);
      data.set([t.x, t.z, t.roofY, size], (id * NEIGHBORS + i) * 4);
    }
  }
  skyline.needsUpdate = true;
}
