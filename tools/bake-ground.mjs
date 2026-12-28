// Run with node tools/bake-ground.mjs when a terrain source changes.
// RG encode signed surface slopes, B is height. All maps sample as linear data.
import { readPNG, writePNG } from './png.mjs';

const path = name => new URL('../assets/textures/' + name + '.png', import.meta.url);
const clamp = x => Math.min(1, Math.max(0, x));
const wrap = (x, size) => (x % size + size) % size;
function smooth(t) {
  t = clamp(t);
  return t * t * (3 - 2 * t);
}

// Average the source footprint, then normalise the contrast independently of
// albedo. White sand shouldn't read as a ridge at every transition into dirt.
function relief(name, size) {
  const { width, height, data } = readPNG(path(name));
  const values = new Float32Array(size * size);
  let sum = 0, sumSq = 0;
  for (let y = 0; y < size; ++y) for (let x = 0; x < size; ++x) {
    let lum = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const u = Math.floor((x + (i + .5) / 3) * width / size);
      const v = Math.floor((y + (j + .5) / 3) * height / size);
      const k = (u + v * width) * 4;
      lum += data[k] * .25 + data[k + 1] * .63 + data[k + 2] * .12;
    }
    sum += lum;
    sumSq += lum * lum;
    values[y * size + x] = lum;
  }
  const mean = sum / values.length, sigma = Math.sqrt(sumSq / values.length - mean * mean) || 1;
  return values.map(v => Math.tanh((v - mean) * .76 / sigma));
}

function hash(x, y, seed) {
  let h = Math.imul(x + seed * 91, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(u, v, period, seed) {
  const x = u * period, y = v * period;
  const i = Math.floor(x), j = Math.floor(y);
  const sx = smooth(x - i), sy = smooth(y - j);
  const h = (a, b) => hash(wrap(a, period), wrap(b, period), seed) - .5;
  return (1 - sy) * ((1 - sx) * h(i, j) + sx * h(i + 1, j)) +
    sy * ((1 - sx) * h(i, j + 1) + sx * h(i + 1, j + 1));
}

// Different joint sets cut the bedding at different angles. Vary the amount
// of spalling per edge and interrupt fine joints so they don't form paving.
function joint(u, v, w, h, seed) {
  const x = u * w, y = v * h;
  let first = Infinity, second = Infinity, a = 0, b = 0;
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const p = wrap(i, w), q = wrap(j, h);
      const dx = i + .1 + .8 * hash(p, q, seed) - x;
      const dy = j + .1 + .8 * hash(p, q, seed + 1) - y;
      const d = dx * dx + dy * dy;
      if (d < first) {
        second = first; b = a;
        first = d; a = hash(p, q, seed + 2);
      } else if (d < second) {
        second = d; b = hash(p, q, seed + 2);
      }
    }
  }
  const depth = .28 + .72 * smooth(Math.abs(a - b) * 2.4);
  const gap = (Math.sqrt(second) - Math.sqrt(first)) / (.55 + depth);
  return a * .13 - depth * (.45 * Math.exp(-gap * 64) + .18 * Math.exp(-gap * 10));
}

function bedrock(u, v, grain) {
  const weathering = noise(u, v, 8, 27);
  const dx = .044 * noise(u, v, 6, 11) + .014 * noise(u, v, 27, 12) + .007 * noise(u, v, 102, 13);
  const dy = .035 * noise(u, v, 7, 15) + .012 * noise(u, v, 38, 16) + .006 * noise(u, v, 95, 17);
  const a = u + dx, b = v + dy;
  const bedding = Math.sin(Math.PI * 2 * (a + 7 * b + .22 * weathering));
  return .49 + grain * .07 + weathering * .16 + .035 * bedding + .07 * noise(u, v, 37, 18)
    + joint(a, b, 3, 5, 42) + joint(a + b, b, 6, 10, 53) * (.1 + .6 * smooth(.44 + weathering));
}

function bake(name, strength, pad = 0) {
  const size = 512 - pad * 2;
  const src = relief(name, size);
  const heights = src.map((v, i) => name === 'rock'
    ? clamp(bedrock(i % size / size, Math.floor(i / size) / size, v))
    : .5 + .24 * v);
  const h = (x, y) => heights[wrap(y, size) * size + wrap(x, size)];
  const bytes = Buffer.alloc(512 * 512 * 3);
  const slope = gradient => Math.round(128 + 127 * Math.tanh(gradient * strength));
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const k = (y * 512 + x) * 3;
    const u = x - pad, v = y - pad;
    const a = h(u - 1, v - 1), b = h(u + 1, v - 1), c = h(u - 1, v + 1), d = h(u + 1, v + 1);
    bytes[k] = slope((b + d - a - c + 2 * (h(u + 1, v) - h(u - 1, v))) / 4);
    // Texture decoding flips the image vertically.
    bytes[k + 1] = slope((a + b - c - d + 2 * (h(u, v - 1) - h(u, v + 1))) / 4);
    bytes[k + 2] = Math.round(255 * h(u, v));
  }
  return bytes;
}

// 16 texels of wrapped padding on all sides keep the filtered mip tails separate.
const atlas = Buffer.alloc(1024 * 1024 * 3);
for (const [name, strength, col, row] of [
  ['grass', 1.55, 0, 1], ['dirt', 1.85, 1, 1], ['sand', .82, 0, 0], ['concrete', .94, 1, 0]
]) {
  const tile = bake(name, strength, 16);
  for (let j = 0; j < 512; j++) {
    atlas.set(tile.subarray(j * 1536, (j + 1) * 1536), ((j + 512 * row) * 1024 + col * 512) * 3);
  }
}
writePNG(path('ground_slopes'), 1024, 1024, atlas);
writePNG(path('fracture_slopes'), 512, 512, bake('rock', 4.2));
