export const ATLAS_SIZE = 256;
export const SURFACE_BUBBLE_MEAN = 0.435;

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function hash2Periodic(x, y, period, seed) {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  let h =
    Math.imul(px, 374761393) +
    Math.imul(py, 668265263) +
    Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Quintic-interpolated periodic value noise (C2 continuous so finite-diff slopes stay smooth)
function valueNoisePeriodic(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const sx = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
  const sy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);

  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);

  const ab = a + (b - a) * sx;
  const cd = c + (d - c) * sx;
  return ab + (cd - ab) * sy;
}

function ridgedPeriodic(u, v, period, seed) {
  const n = valueNoisePeriodic(u, v, period, seed) * 2.0 - 1.0;
  const r = 1.0 - Math.abs(n);
  return r * r;
}

// Periodic Voronoi returning F1 (nearest center) and F2 (second nearest center) into `out`
function voronoiF1F2(u, v, cells, seed, jitter, out) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const margin = 0.5 * (1.0 - jitter);

  let d1Sq = 1e9;
  let d2Sq = 1e9;

  for (let oy = -1; oy <= 1; oy++) {
    const cy = iy + oy;
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const rx = margin + jitter * hash2Periodic(cx, cy, cells, seed);
      const ry = margin + jitter * hash2Periodic(cx, cy, cells, seed + 131);
      const dx = ox + rx - fx;
      const dy = oy + ry - fy;
      const dSq = dx * dx + dy * dy;
      if (dSq < d1Sq) {
        d2Sq = d1Sq;
        d1Sq = dSq;
      } else if (dSq < d2Sq) {
        d2Sq = dSq;
      }
    }
  }

  out.d1 = Math.sqrt(d1Sq);
  out.d2 = Math.sqrt(d2Sq);
}

// Build 256x256 RGBA surfaceAtlas:
//   RG: domain-warped periodic slope (encoded 0..1 around 0.5)
//   B:  multi-octave normalized relief (0..1)
//   A:  Voronoi bubble-cell edge distance (calibrated mean ~0.435)
function buildSurfaceAtlasData(size) {
  const count = size * size;
  const mask = size - 1;
  const relief = new Float32Array(count);
  const bubbleEdge = new Float32Array(count);
  const data = new Uint8Array(count * 4);
  const vor = { d1: 0, d2: 0 };

  let minH = 1e9;
  let maxH = -1e9;
  let edgeSum = 0;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = row + x;

      // Subtle periodic domain warp so noise octaves lose axis-aligned grid artifacts
      const wx =
        (valueNoisePeriodic(u, v, 4, 17) - 0.5) * 0.14 +
        (valueNoisePeriodic(u + 0.37, v + 0.61, 8, 29) - 0.5) * 0.065;
      const wy =
        (valueNoisePeriodic(u + 0.53, v + 0.19, 4, 41) - 0.5) * 0.14 +
        (valueNoisePeriodic(u + 0.11, v + 0.83, 8, 59) - 0.5) * 0.065;

      const wu = u + wx;
      const wv = v + wy;

      // Multi-octave warped heightfield combining smooth swell texture + crisp wavelet ridges
      const h =
        valueNoisePeriodic(wu, wv, 4, 71) * 0.34 +
        valueNoisePeriodic(wu + 0.17, wv + 0.43, 8, 83) * 0.24 +
        ridgedPeriodic(wu, wv, 16, 101) * 0.18 +
        valueNoisePeriodic(wu + 0.29, wv + 0.71, 32, 127) * 0.14 +
        valueNoisePeriodic(u, v, 64, 151) * 0.10;

      relief[idx] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;

      // Dual-scale Voronoi bubble-cell edge distance (F2 - F1 -> 0 on walls, larger inside cells)
      voronoiF1F2(u + wx * 0.35, v + wy * 0.35, 10, 211, 0.86, vor);
      const e0 = vor.d2 - vor.d1;
      voronoiF1F2(u + 0.41 + wy * 0.2, v + 0.23 - wx * 0.2, 20, 263, 0.84, vor);
      const e1 = vor.d2 - vor.d1;
      const edge = e0 * 0.72 + e1 * 0.28;
      bubbleEdge[idx] = edge;
      edgeSum += edge;
    }
  }

  // Normalize relief to [0, 1] and compute RMS gradient so RG fills dynamic range cleanly
  const invSpan = maxH - minH > 1e-6 ? 1.0 / (maxH - minH) : 1.0;
  for (let i = 0; i < count; i++) {
    relief[i] = (relief[i] - minH) * invSpan;
  }

  const rawGx = new Float32Array(count);
  const rawGz = new Float32Array(count);
  let gradSqSum = 0;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    const row = y * size;
    const rowM = ym * size;
    const rowP = yp * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;
      const idx = row + x;
      const gx = relief[row + xp] - relief[row + xm];
      const gz = relief[rowP + x] - relief[rowM + x];
      rawGx[idx] = gx;
      rawGz[idx] = gz;
      gradSqSum += gx * gx + gz * gz;
    }
  }

  const rmsGrad = Math.sqrt(gradSqSum / (2.0 * count));
  // Target ~0.26 normalized RMS so 99%+ of slopes stay inside [-1, 1] without harsh clipping
  const slopeGain = rmsGrad > 1e-6 ? 0.26 / rmsGrad : 1.0;

  // Calibrate Voronoi bubble edge mean directly to ~0.435 (two-pass accounts for [0, 1] clamp)
  const rawMean = edgeSum / count;
  let edgeScale = rawMean > 1e-6 ? SURFACE_BUBBLE_MEAN / rawMean : 1.0;
  let clampedSum = 0;
  for (let i = 0; i < count; i++) {
    clampedSum += Math.min(1.0, bubbleEdge[i] * edgeScale);
  }
  const clampedMean = clampedSum / count;
  if (clampedMean > 1e-6) {
    edgeScale *= SURFACE_BUBBLE_MEAN / clampedMean;
  }

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const sx = clamp(rawGx[i] * slopeGain, -1.0, 1.0);
    const sz = clamp(rawGz[i] * slopeGain, -1.0, 1.0);
    const bVal = clamp(relief[i], 0.0, 1.0);
    const aVal = clamp(bubbleEdge[i] * edgeScale, 0.0, 1.0);

    data[p] = clamp(Math.round((0.5 + sx * 0.5) * 255.0), 0, 255);
    data[p + 1] = clamp(Math.round((0.5 + sz * 0.5) * 255.0), 0, 255);
    data[p + 2] = clamp(Math.round(bVal * 255.0), 0, 255);
    data[p + 3] = clamp(Math.round(aVal * 255.0), 0, 255);
  }

  return data;
}

// Build 256x256 RGBA frothMap (procedural replacement for froth.webp):
//   R: lacy foam webbing (connected organic filaments + soft voids)
//   G: fine micro-bubble grains (high-frequency stippled bubbles + pinholes)
//   B: foam mat thickness / dome height (for close-range parallax foam slab)
//   A: crisp tear/gap-carving mask (controls where thin foam breaks into strands)
function buildFrothMapData(size) {
  const count = size * size;
  const data = new Uint8Array(count * 4);
  const vor = { d1: 0, d2: 0 };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const p = (row + x) * 4;

      // Gentle warp so cellular foam webs curve naturally
      const wx =
        (valueNoisePeriodic(u, v, 4, 307) - 0.5) * 0.09 +
        (valueNoisePeriodic(u + 0.61, v + 0.17, 8, 331) - 0.5) * 0.04;
      const wy =
        (valueNoisePeriodic(u + 0.23, v + 0.79, 4, 353) - 0.5) * 0.09 +
        (valueNoisePeriodic(u + 0.43, v + 0.31, 8, 379) - 0.5) * 0.04;

      const wu = u + wx;
      const wv = v + wy;

      // Broad + medium cellular foam membranes (F2 - F1 near 0 forms crisp lace threads)
      voronoiF1F2(wu, wv, 6, 401, 0.88, vor);
      const webWide = 1.0 - smoothstep(0.015, 0.24, vor.d2 - vor.d1);
      const domeWide = 1.0 - clamp(vor.d1 * 1.45, 0.0, 1.0);

      voronoiF1F2(wu + 0.31, wv + 0.57, 14, 439, 0.86, vor);
      const webMid = 1.0 - smoothstep(0.01, 0.26, vor.d2 - vor.d1);
      const holeMid = smoothstep(0.08, 0.44, vor.d2 - vor.d1);
      const domeMid = 1.0 - clamp(vor.d1 * 1.55, 0.0, 1.0);

      // Fine high-frequency bubbles for close-up inspection
      voronoiF1F2(u + wx * 0.4, v + wy * 0.4, 28, 467, 0.84, vor);
      const bubbleRimFine = 1.0 - smoothstep(0.0, 0.28, vor.d2 - vor.d1);
      const bubbleCoreFine = 1.0 - clamp(vor.d1 * 1.65, 0.0, 1.0);

      voronoiF1F2(u + 0.19, v + 0.73, 48, 509, 0.82, vor);
      const bubbleMicro = 1.0 - smoothstep(0.0, 0.30, vor.d2 - vor.d1);

      // Organic cloud density modulation so foam gathers in natural patches
      const fbm =
        valueNoisePeriodic(wu, wv, 4, 541) * 0.40 +
        valueNoisePeriodic(wu + 0.13, wv + 0.41, 8, 577) * 0.28 +
        valueNoisePeriodic(u, v, 16, 613) * 0.18 +
        valueNoisePeriodic(u + 0.37, v + 0.29, 32, 643) * 0.14;

      const microGrain = valueNoisePeriodic(u, v, 64, 677) * 0.55 + valueNoisePeriodic(u + 0.21, v + 0.59, 128, 709) * 0.45;

      // R: lacy ribbon web
      const lace = clamp(
        (webWide * 0.56 + webMid * 0.50) * (0.48 + 0.68 * fbm) + ridgedPeriodic(wu, wv, 16, 733) * 0.18,
        0.0,
        1.0
      );

      // G: dense fine bubble grains (bright walls + crisp pinholes)
      const grains = clamp(
        bubbleRimFine * 0.44 + bubbleMicro * 0.34 + microGrain * 0.30 + bubbleCoreFine * 0.14 - (1.0 - fbm) * 0.18,
        0.0,
        1.0
      );

      // B: mat thickness/relief height (smooth rounded caps over webbed support)
      const height = clamp(
        lace * 0.42 + domeWide * 0.22 + domeMid * 0.20 + grains * 0.22,
        0.0,
        1.0
      );

      // A: tear/hole mask (1 along strands & dense patches, 0 inside open cell holes)
      const carve = clamp(
        Math.max(webWide * 0.92, webMid * 0.78) * (0.55 + 0.55 * fbm) + (1.0 - holeMid) * 0.22 * fbm,
        0.0,
        1.0
      );

      data[p] = clamp(Math.round(lace * 255.0), 0, 255);
      data[p + 1] = clamp(Math.round(grains * 255.0), 0, 255);
      data[p + 2] = clamp(Math.round(height * 255.0), 0, 255);
      data[p + 3] = clamp(Math.round(carve * 255.0), 0, 255);
    }
  }

  return data;
}

export function buildAtlasPixels(size) {
  return { surface: buildSurfaceAtlasData(size), froth: buildFrothMapData(size) };
}
