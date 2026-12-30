// Paints the planet the fighter jet sees from orbit, using the game's own
// terrain plan, roads, buildings and street lamps. Work is sliced across
// frames so building it never stalls the flight.
import * as THREE from 'three';
import PLAN, { landSDF, planBiome, I88 } from './worldPlan.js';
import { ROADS, PLACEMENTS } from './worldData.js';
import { terrainH } from './state.js';

export const EXTENT = PLAN.EXTENT;
const spanX = EXTENT.maxX - EXTENT.minX, spanZ = EXTENT.maxZ - EXTENT.minZ;

const BIOMES = {
  sea: [12, 38, 66], city: [92, 98, 82], desert: [164, 122, 78], alpine: [196, 204, 212],
  jungle: [34, 76, 40], mountains: [96, 94, 78], hills: [96, 112, 62], woods: [46, 84, 44],
  cove: [150, 138, 100], highland: [80, 100, 62], japan: [82, 108, 70]
};
const NOT_LIT = /tree|palm|boulder|kapok|heliconia|stela|cherry|maple|lil|paddy|bamboo|crate|trash|hydrant|bench|mesa|cliff|log|umbrella|rowboat|sailboat|solar|vehicle|camp|tent|planter|barrier|parkmeter|newsbox|bikerack|picnic|phonebooth|slab|^lot$|ice_zones|wall|gate|graffiti|dumpster|pallet|silo|pumpjack/;
const NOT_BUILT = /^prop_|tree|garden|forest|runway|road|vehicle|zones/;

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}
function canvasTexture(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;                 // row 0 is EXTENT.minZ
  t.anisotropy = 4;
  return t;
}

export function createOrbitalMap(lowTier) {
  const groundCanvas = canvas(lowTier ? 512 : 1024);
  const lightCanvas = canvas(lowTier ? 1024 : 2048);
  const moonCanvas = canvas(256);
  const g = groundCanvas.getContext('2d'), l = lightCanvas.getContext('2d');
  g.fillStyle = 'rgb(12,38,66)';
  g.fillRect(0, 0, groundCanvas.width, groundCanvas.height);
  l.fillStyle = '#000';
  l.fillRect(0, 0, lightCanvas.width, lightCanvas.height);
  paintMoon(moonCanvas);

  const ground = canvasTexture(groundCanvas), lights = canvasTexture(lightCanvas), moon = canvasTexture(moonCanvas);
  moon.flipY = true;

  // The shipped moon art replaces the painted one when it is available.
  const moonImage = new Image();
  moonImage.onload = () => {
    const m = moonCanvas.getContext('2d');
    m.clearRect(0, 0, 256, 256);
    m.drawImage(moonImage, 0, 0, 256, 256);
    moon.needsUpdate = true;
  };
  moonImage.src = 'assets/images/moon.png';

  return { ground, lights, moon, job: paint(groundCanvas, lightCanvas, ground, lights), done: false };
}

/** Spend at most `budget` milliseconds on the planet textures. */
export function stepOrbitalMap(map, budget = 2.5) {
  if (map.done) return true;
  const end = performance.now() + budget;
  do {
    if (map.job.next().done) { map.done = true; break; }
  } while (performance.now() < end);
  return map.done;
}

function* paint(groundCanvas, lightCanvas, ground, lights) {
  // 1. Coastlines, biomes and hill shading.
  const N = 320;
  const base = canvas(N), b = base.getContext('2d');
  const image = b.createImageData(N, N);
  for (let j = 0; j < N; j++) {
    const z = EXTENT.minZ + (j + .5) / N * spanZ;
    for (let i = 0; i < N; i++) {
      const x = EXTENT.minX + (i + .5) / N * spanX;
      const height = terrainH(x, z);
      let biome = planBiome(x, z);
      if (height < PLAN.SEA || (x < 1150 && z > 300 && landSDF(x, z) <= 0)) biome = 'sea';
      const c = BIOMES[biome] || BIOMES.city;
      const slope = biome === 'sea' ? 0 : height - terrainH(x - 18, z - 18);
      const shade = Math.max(.6, Math.min(1.4, 1 + slope * .025));
      image.data.set([c[0] * shade, c[1] * shade, c[2] * shade, 255], (j * N + i) * 4);
      if ((i & 15) === 15) yield;
    }
  }
  b.putImageData(image, 0, 0);
  const g = groundCanvas.getContext('2d');
  g.drawImage(base, 0, 0, groundCanvas.width, groundCanvas.height);

  // 2. The shipped satellite capture, if present, adds real detail.
  let relief = null;
  const satellite = new Image();
  satellite.onload = () => { relief = satellite; };
  satellite.src = 'assets/relief.png?v=los-aura-hills';

  // 3. Streets and buildings, drawn in world metres.
  const toWorld = c => {
    const ctx = c.getContext('2d');
    ctx.setTransform(c.width / spanX, 0, 0, c.height / spanZ,
      -EXTENT.minX * c.width / spanX, -EXTENT.minZ * c.height / spanZ);
    return ctx;
  };
  const G = toWorld(groundCanvas), L = toWorld(lightCanvas);
  L.globalCompositeOperation = 'lighter';
  const texel = spanX / lightCanvas.width;
  const dot = (x, z, color, size = 1.6) => {
    L.fillStyle = color;
    const s = size * texel;
    L.fillRect(x - s / 2, z - s / 2, s, s);
  };
  const street = (points, width = 12, color = '#ff9a3c') => {
    G.strokeStyle = 'rgba(58,60,66,.9)';
    G.lineWidth = width;
    G.beginPath();
    points.forEach(([x, z], i) => i ? G.lineTo(x, z) : G.moveTo(x, z));
    G.stroke();
    for (let i = 1; i < points.length; i++) {
      const [ax, az] = points[i - 1], [bx, bz] = points[i];
      const count = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 13));
      for (let k = 0; k < count; k++) dot(ax + (bx - ax) * k / count, az + (bz - az) * k / count, color);
    }
  };

  for (const row of ROADS) {
    if (row.prefab === 'road_grid') {
      for (const x of row.ns?.at ?? []) street([[x, row.ns.c - row.ns.d / 2], [x, row.ns.c + row.ns.d / 2]], row.ns.w);
      for (const z of row.ew?.at ?? []) street([[row.ew.c - row.ew.d / 2, z], [row.ew.c + row.ew.d / 2, z]], row.ew.w);
    } else if (row.prefab === 'road_run') {
      const [x, z] = row.at;
      street(row.d > row.w ? [[x, z - row.d / 2], [x, z + row.d / 2]] : [[x - row.w / 2, z], [x + row.w / 2, z]],
        Math.min(row.w, row.d));
    } else if (row.prefab === 'runway') {
      const [x, z] = row.at;
      for (const side of [-1, 1]) for (let o = -row.d / 2; o <= row.d / 2; o += 11) dot(x + side * row.w / 2, z + o, '#8fc4ff', 2);
    } else if (row.pts?.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
      // Country roads are dimmer than city streets.
      street(row.prefab === 'road_loop' ? [...row.pts, row.pts[0]] : row.pts, (row.halfW ?? 5) * 2, '#80501f');
    }
    yield;
  }
  street([[I88.x, I88.southEnd], [I88.x, I88.northEnd]], I88.halfW * 2, '#ffd28a');

  let n = 0;
  for (const p of PLACEMENTS) {
    if (++n % 250 === 0) yield;
    const x = p.at?.[0], z = p.at?.[1];
    if (!Number.isFinite(x) || !Number.isFinite(z) || NOT_LIT.test(p.prefab)) continue;
    const seed = (n * .618034) % 1;
    const tokyo = x > 2100 && x < 2660 && z > 250 && z < 1100;
    const neon = seed < .5 ? '#ff4fb0' : '#4fdcff';
    if (p.prefab === 'prop_lamppost' || p.prefab === 'prop_street_light') { dot(x, z, '#ffb45e', 2); continue; }
    if (NOT_BUILT.test(p.prefab)) { dot(x, z, tokyo ? neon : '#ffc27a'); continue; }
    const w = p.w ?? 10, d = p.d ?? 10;
    G.fillStyle = seed < .5 ? 'rgb(124,124,128)' : 'rgb(148,140,130)';
    G.fillRect(x - w / 2, z - d / 2, w, d);
    const tall = p.prefab === 'tower' || (p.floors ?? 0) >= 6;
    const windows = tall ? 14 : p.prefab === 'la_home' ? 1 : 4;
    for (let k = 0; k < windows; k++) {
      const u = ((n + k) * .7548777) % 1 - .5, v = ((n + k) * .5698403) % 1 - .5;
      dot(x + u * w, z + v * d, tokyo && k % 2 ? neon : tall ? '#dce9ff' : seed < .8 ? '#ffd08a' : '#fff1d6', tall ? 2 : 1.5);
    }
  }
  yield;

  // Lay the satellite capture over the plan, keeping its transparent ocean.
  if (relief) {
    g.globalAlpha = .7;
    g.drawImage(relief, 0, 0, groundCanvas.width, groundCanvas.height);
    g.globalAlpha = 1;
  }
  ground.needsUpdate = true;
  yield;
  lights.needsUpdate = true;
}

function paintMoon(c) {
  const m = c.getContext('2d');
  m.fillStyle = '#c9ccd2';
  m.beginPath();
  m.arc(128, 128, 126, 0, Math.PI * 2);
  m.fill();
  for (let i = 0; i < 46; i++) {
    const a = i * 2.39996, r = Math.sqrt(i / 46) * 108;
    m.fillStyle = `rgba(92,98,112,${.18 + (i % 4) * .08})`;
    m.beginPath();
    m.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 4 + (i * 7) % 17, 0, Math.PI * 2);
    m.fill();
  }
}
