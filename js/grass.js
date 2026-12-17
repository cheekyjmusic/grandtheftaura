import * as THREE from 'three';
import { worldRoot, makeMat, camera } from './engine.js';
import { WORLD_BOUNDS, biomeAt, gameState, isInWater, player, terrainH, waterZones, worldBoxes } from './state.js';
import { surfaceAt } from './worldTerrain.js';

const CHUNK_SIZE = 40;
const TUFT_SPACING = 1.85; // RDR2_MEADOW_GRASS_V3_OPT
const MAX_INSTANCES_PER_CHUNK = 1800;
const CHUNK_CULL_DISTANCE = 75;
const CHUNK_CULL_DISTANCE_SQ = CHUNK_CULL_DISTANCE * CHUNK_CULL_DISTANCE;
const FLOWER_CULL_DISTANCE_SQ = 55 * 55;
const ASYNC_BUILD_BUDGET_MS = 12;
const REJECT_SURFACES = new Set(['sand', 'asphalt', 'concrete', 'sidewalk']);
const WATER_MARGIN = 2.5;
const WATER_SURFACE_MARGIN = 0.35;
const MAX_SLOPE = 0.55;

const grassChunks = [];
let sharedGrassMat = null;
let sharedFlowerMat = null;
let _baseFlowerGeo = null;
let boxBuckets = null;

const windUniform = { value: 0 };
const playerPosUniform = { value: new THREE.Vector3() };
const camPosUniform = { value: new THREE.Vector3() };
const densityUniform = { value: 1.0 };

const _sampleOut = { y: 0 };

function hash2D(ix, iz, salt) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 1442695041);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function bleedTransparentPixels(img, W, H, passes = 3) {
  const d = img.data;
  const total = W * H;
  let valid = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (d[i * 4 + 3] > 24) valid[i] = 1;
  }
  for (let p = 0; p < passes; p++) {
    const nextValid = new Uint8Array(valid);
    const copy = new Uint8ClampedArray(d);
    for (let y = 0; y < H; y++) {
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < H - 1 ? y + 1 : H - 1;
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        if (valid[idx]) continue;
        let sr = 0, sg = 0, sb = 0, cnt = 0;
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x < W - 1 ? x + 1 : W - 1;
        for (let ny = y0; ny <= y1; ny++) {
          const row = ny * W;
          for (let nx = x0; nx <= x1; nx++) {
            const nIdx = row + nx;
            if (valid[nIdx]) {
              const ni = nIdx * 4;
              sr += copy[ni];
              sg += copy[ni + 1];
              sb += copy[ni + 2];
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          const pi = idx * 4;
          d[pi] = Math.round(sr / cnt);
          d[pi + 1] = Math.round(sg / cnt);
          d[pi + 2] = Math.round(sb / cnt);
          nextValid[idx] = 1;
        }
      }
    }
    valid = nextValid;
  }
}

function buildPs3GrassCardTexture() {
  // 512x128 dual-tile velvet meadow atlas: tile 0 = thick olive/emerald grass, tile 1 = grass + yellow buttercups
  const W = 512;
  const H = 128;
  const TILE = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  const makeRng = (seed) => {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  };

  const drawBlade = (baseX, width, height, lean, cBot, cMid, cTop) => {
    const tipX = baseX + lean;
    const tipY = Math.max(3, H - height);
    const midX = baseX + lean * 0.36;
    const midY = H - height * 0.56;
    const hw = width * 0.5;
    const grad = ctx.createLinearGradient(0, H, 0, tipY);
    grad.addColorStop(0.0, cBot);
    grad.addColorStop(0.48, cMid);
    grad.addColorStop(1.0, cTop);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(baseX - hw, H);
    ctx.quadraticCurveTo(midX - hw * 0.58, midY, tipX, tipY);
    ctx.quadraticCurveTo(midX + hw * 0.58, midY, baseX + hw, H);
    ctx.closePath();
    ctx.fill();
  };

  const drawSeedHead = (x, y, leanDir, rng) => {
    ctx.fillStyle = 'rgba(212, 198, 78, 0.96)';
    for (let k = 0; k < 4; k++) {
      const sx = x + leanDir * (k * 1.4) + (rng() - 0.5) * 2.0;
      const sy = y + k * 2.6;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 1.5, 2.5, leanDir * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const paintGrassLayer = (ox, withFlowers) => {
    const rng = makeRng(73129);

    // Layer 0: Dense rounded velvet under-canopy filling the lower half cleanly
    for (let i = 0; i < 95; i++) {
      const u = (i + rng() * 0.8) / 96;
      const bx = ox + 6 + u * (TILE - 12);
      const edge = 1.0 - Math.min(1.0, Math.abs(u - 0.5) / 0.5);
      const mound = 0.45 + 0.55 * Math.pow(edge, 0.55);
      const w = 6.5 + rng() * 5.2;
      const h = (38 + rng() * 34) * mound;
      const lean = (rng() - 0.5) * 18;
      drawBlade(bx, w, h, lean, '#1d2e0b', '#334d14', '#4f6f1f');
    }

    // Layer 1: Lush criss-crossing meadow blades
    for (let i = 0; i < 115; i++) {
      const u = rng();
      const bx = ox + 8 + u * (TILE - 16);
      const edge = 1.0 - Math.min(1.0, Math.abs(u - 0.5) / 0.5);
      const mound = 0.42 + 0.58 * Math.pow(edge, 0.48);
      const w = 3.0 + rng() * 2.8;
      const h = (52 + rng() * 50) * mound;
      const lean = (rng() - 0.5) * 40;
      const warm = rng();
      drawBlade(
        bx, w, h, lean,
        warm > 0.45 ? '#273d10' : '#21350e',
        warm > 0.45 ? '#51721e' : '#42641a',
        warm > 0.60 ? '#8ca432' : '#708f2a'
      );
    }

    // Layer 2: Wispy sunlit arching tips & golden seed panicles
    for (let i = 0; i < 65; i++) {
      const u = 0.05 + rng() * 0.90;
      const bx = ox + u * TILE;
      const edge = 1.0 - Math.min(1.0, Math.abs(u - 0.5) / 0.5);
      const w = 1.4 + rng() * 1.5;
      const h = (76 + rng() * 44) * (0.58 + 0.42 * edge);
      const lean = (rng() - 0.5) * 52;
      const cTop = rng() > 0.4 ? '#b2b63f' : '#8da630';
      drawBlade(bx, w, h, lean, '#344c15', '#668425', cTop);
      if (i % 4 === 0 && h > 84) {
        drawSeedHead(bx + lean, Math.max(7, H - h), lean >= 0 ? 1 : -1, rng);
      }
    }

    // Tile 1: abundant understory buttercups peeking through the meadow turf
    if (withFlowers) {
      const fRng = makeRng(91247);
      for (let f = 0; f < 16; f++) {
        const fx = ox + 18 + fRng() * (TILE - 36);
        const fy = 22 + fRng() * 52;
        const rad = 3.2 + fRng() * 2.2;
        const baseAng = fRng() * Math.PI * 2;
        ctx.strokeStyle = '#3e5a19';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(fx - (fRng() - 0.5) * 14, H);
        ctx.lineTo(fx, fy);
        ctx.stroke();
        for (let p = 0; p < 5; p++) {
          const a = baseAng + (p / 5) * Math.PI * 2;
          ctx.fillStyle = p % 2 === 0 ? '#f8dc36' : '#e8be1e';
          ctx.beginPath();
          ctx.ellipse(fx + Math.cos(a) * rad * 0.72, fy + Math.sin(a) * rad * 0.58, rad * 0.62, rad * 0.48, a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#b56e0a';
        ctx.beginPath();
        ctx.arc(fx, fy, rad * 0.34, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  paintGrassLayer(0, false);
  paintGrassLayer(TILE, true);

  const img = ctx.getImageData(0, 0, W, H);
  bleedTransparentPixels(img, W, H, 3);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createCrossedTuftGeometry() {
  // 3 tightly-crossed single-quad planes (6 tris total; half the triangles and ~3.7x less overdraw than V2)
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const planes = [
    { yaw: 0.0,               tilt: 0.14, scaleW: 1.02, scaleH: 1.00 },
    { yaw: Math.PI / 3,       tilt: -0.11, scaleW: 0.98, scaleH: 0.94 },
    { yaw: (Math.PI * 2) / 3, tilt: 0.15, scaleW: 1.00, scaleH: 0.97 }
  ];

  const halfW = 0.74;
  const fullH = 0.68;

  for (let p = 0; p < planes.length; p++) {
    const { yaw, tilt, scaleW, scaleH } = planes[p];
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const w = halfW * scaleW;
    const h = fullH * scaleH;
    const leanTop = tilt * h * 0.65;

    const localPts = [
      [-w * 0.94, 0.0, 0.0,     0, 0],
      [ w * 0.94, 0.0, 0.0,     1, 0],
      [-w * 1.05, h,   leanTop, 0, 1],
      [ w * 1.05, h,   leanTop, 1, 1]
    ];

    const baseVert = p * 4;
    for (let v = 0; v < 4; v++) {
      const [lx, ly, lz, u, uvY] = localPts[v];
      positions.push(lx * cosY + lz * sinY, ly, -lx * sinY + lz * cosY);
      normals.push(sinY * 0.12, 0.99, cosY * 0.12);
      uvs.push(u, uvY);
    }

    indices.push(
      baseVert, baseVert + 1, baseVert + 2,
      baseVert + 2, baseVert + 1, baseVert + 3
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildObstacleBuckets() {
  boxBuckets = new Map();
  const bucketSize = 16;
  for (let i = 0; i < worldBoxes.length; i++) {
    const b = worldBoxes[i];
    if ((b.maxX - b.minX) > 45 || (b.maxZ - b.minZ) > 45) continue;
    const x0 = Math.floor(b.minX / bucketSize);
    const x1 = Math.floor(b.maxX / bucketSize);
    const z0 = Math.floor(b.minZ / bucketSize);
    const z1 = Math.floor(b.maxZ / bucketSize);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = `${cx},${cz}`;
        let list = boxBuckets.get(key);
        if (!list) {
          list = [];
          boxBuckets.set(key, list);
        }
        list.push(b);
      }
    }
  }
}

function isBlockedByObstacle(x, y, z) {
  if (!boxBuckets) return false;
  const key = `${Math.floor(x / 16)},${Math.floor(z / 16)}`;
  const list = boxBuckets.get(key);
  if (!list) return false;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (
      x >= b.minX - 0.18 && x <= b.maxX + 0.18 &&
      z >= b.minZ - 0.18 && z <= b.maxZ + 0.18 &&
      y >= b.minY - 0.30 && y <= b.maxY + 0.30
    ) {
      return true;
    }
  }
  return false;
}

const GRASS_BIOMES = new Set(['woods', 'hills', 'mountains', 'north', 'plain', 'jungle', 'alpine', 'range', 'japan', 'highland']);

function sampleForestGrassPoint(wx, wz, out) {
  if (wx <= WORLD_BOUNDS.minX + 1.5 || wx >= WORLD_BOUNDS.maxX - 1.5) return false;
  if (wz <= WORLD_BOUNDS.minZ + 1.5 || wz >= WORLD_BOUNDS.maxZ - 1.5) return false;
  if (!GRASS_BIOMES.has(biomeAt(wx, wz))) return false;
  if (REJECT_SURFACES.has(surfaceAt(wx, wz))) return false;
  if (isInWater(wx, wz)) return false;
  for (const zone of waterZones) {
    if (zone.landAware) continue;       // sea rectangles overlap the land; isInWater() + the height test cover them
    if (wx >= zone.minX - WATER_MARGIN && wx <= zone.maxX + WATER_MARGIN
      && wz >= zone.minZ - WATER_MARGIN && wz <= zone.maxZ + WATER_MARGIN) return false;
  }

  const y = terrainH(wx, wz);
  if (y <= WATER_SURFACE_MARGIN) return false;

  const slopeX = Math.abs(terrainH(wx + 0.75, wz) - terrainH(wx - 0.75, wz));
  const slopeZ = Math.abs(terrainH(wx, wz + 0.75) - terrainH(wx, wz - 0.75));
  if (slopeX > MAX_SLOPE || slopeZ > MAX_SLOPE) return false;

  if (isBlockedByObstacle(wx, y, wz)) return false;

  out.y = y;
  return true;
}

function buildFlowerAtlasTexture() {
  // 512x128 4-species wildflower atlas: 0=Buttercups, 1=White Daisies, 2=Lavender/Bluebells, 3=Coral Poppies
  const W = 512, H = 128, TILE = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  const makeRng = (seed) => {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  };

  const drawStem = (bx, fx, fy, lw) => {
    const mx = (bx + fx) * 0.5 + (bx - fx) * 0.25;
    const my = (H + fy) * 0.55;
    ctx.strokeStyle = '#345116';
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(bx, H);
    ctx.quadraticCurveTo(mx, my, fx, fy);
    ctx.stroke();
    // Small lanceolate green leaf off mid-stem
    ctx.fillStyle = '#45691d';
    ctx.beginPath();
    const side = fx >= bx ? 1 : -1;
    ctx.ellipse(mx + side * 5, my + 8, 9, 3.2, side * 0.55, 0, Math.PI * 2);
    ctx.fill();
  };

  // Tile 0: Golden buttercups (dominant RDR2 meadow flower)
  {
    const rng = makeRng(11223);
    for (let i = 0; i < 11; i++) {
      const fx = 18 + rng() * (TILE - 36);
      const fy = 18 + rng() * 56;
      const bx = 42 + rng() * 44;
      drawStem(bx, fx, fy, 2.2);
      const r = 6.5 + rng() * 4.0;
      const baseAng = rng() * Math.PI * 2;
      for (let p = 0; p < 5; p++) {
        const a = baseAng + (p / 5) * Math.PI * 2;
        ctx.fillStyle = p % 2 === 0 ? '#fae042' : '#eac018';
        ctx.beginPath();
        ctx.ellipse(fx + Math.cos(a) * r * 0.62, fy + Math.sin(a) * r * 0.56, r * 0.62, r * 0.52, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#9e5408';
      ctx.beginPath();
      ctx.arc(fx, fy, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffea75';
      ctx.beginPath();
      ctx.arc(fx - 1, fy - 1, r * 0.14, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Tile 1: White meadow daisies with sunny golden centers
  {
    const ox = TILE;
    const rng = makeRng(33445);
    for (let i = 0; i < 9; i++) {
      const fx = ox + 18 + rng() * (TILE - 36);
      const fy = 18 + rng() * 54;
      const bx = ox + 42 + rng() * 44;
      drawStem(bx, fx, fy, 2.2);
      const r = 7.5 + rng() * 4.5;
      const baseAng = rng() * Math.PI * 2;
      for (let p = 0; p < 10; p++) {
        const a = baseAng + (p / 10) * Math.PI * 2;
        ctx.fillStyle = p % 2 === 0 ? '#ffffff' : '#eceae0';
        ctx.beginPath();
        ctx.ellipse(fx + Math.cos(a) * r * 0.72, fy + Math.sin(a) * r * 0.66, r * 0.52, r * 0.24, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#f5be1c';
      ctx.beginPath();
      ctx.arc(fx, fy, r * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c9820a';
      ctx.beginPath();
      ctx.arc(fx, fy + 1, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Tile 2: Lavender & periwinkle blue wildflower spikes
  {
    const ox = TILE * 2;
    const rng = makeRng(55667);
    const cols = ['#8f7df6', '#725ee2', '#6e9df7', '#bfaef9'];
    for (let i = 0; i < 8; i++) {
      const fx = ox + 18 + rng() * (TILE - 36);
      const topY = 12 + rng() * 30;
      const bx = ox + 40 + rng() * 48;
      drawStem(bx, fx, topY + 26, 2.0);
      for (let b = 0; b < 7; b++) {
        const t = b / 6;
        const by = topY + t * 44;
        const spread = (1.0 - t * 0.35) * 9.0;
        const rx = fx + (rng() - 0.5) * spread;
        const sz = (3.4 + rng() * 2.8) * (0.72 + t * 0.45);
        ctx.fillStyle = cols[(i + b) % cols.length];
        ctx.beginPath();
        ctx.ellipse(rx, by, sz, sz * 0.85, rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Tile 3: Warm coral-red wild poppies
  {
    const ox = TILE * 3;
    const rng = makeRng(77889);
    for (let i = 0; i < 7; i++) {
      const fx = ox + 20 + rng() * (TILE - 40);
      const fy = 18 + rng() * 52;
      const bx = ox + 42 + rng() * 44;
      drawStem(bx, fx, fy, 2.2);
      const r = 8.5 + rng() * 4.5;
      const baseAng = rng() * Math.PI * 2;
      for (let p = 0; p < 4; p++) {
        const a = baseAng + (p / 4) * Math.PI * 2;
        ctx.fillStyle = p % 2 === 0 ? '#f05a36' : '#d83a24';
        ctx.beginPath();
        ctx.ellipse(fx + Math.cos(a) * r * 0.54, fy + Math.sin(a) * r * 0.50, r * 0.72, r * 0.62, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#1d1a26';
      ctx.beginPath();
      ctx.arc(fx, fy, r * 0.30, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5cf42';
      ctx.beginPath();
      ctx.arc(fx, fy, r * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const img = ctx.getImageData(0, 0, W, H);
  bleedTransparentPixels(img, W, H, 3);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createFlowerClusterGeometry() {
  // Lightweight 2-plane crossed quad (only 4 triangles per blooming clump!)
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const halfW = 0.44;
  const fullH = 0.74;
  const yaws = [0.0, Math.PI * 0.5];
  for (let p = 0; p < 2; p++) {
    const c = Math.cos(yaws[p]);
    const s = Math.sin(yaws[p]);
    const lean = p === 0 ? 0.05 : -0.05;
    const pts = [
      [-halfW, 0.0,   0.0,  0, 0],
      [ halfW, 0.0,   0.0,  1, 0],
      [-halfW, fullH, lean, 0, 1],
      [ halfW, fullH, lean, 1, 1]
    ];
    const base = p * 4;
    for (let v = 0; v < 4; v++) {
      const [lx, ly, lz, u, uvY] = pts[v];
      positions.push(lx * c + lz * s, ly, -lx * s + lz * c);
      normals.push(0.0, 1.0, 0.0);
      uvs.push(u, uvY);
    }
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function createFlowerMaterial() {
  const flwTex = buildFlowerAtlasTexture();
  const mat = makeMat(0xffffff, {
    roughness: 0.88,
    metalness: 0.0,
    flatShading: false
  });
  mat.map = flwTex;
  mat.alphaTest = 0.28;
  mat.side = THREE.DoubleSide;
  mat.customProgramCacheKey = () => 'rdr2_meadow_flowers_v2';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.uniforms.uPlayerPos = playerPosUniform;
    shader.uniforms.uCamPos = camPosUniform;
    shader.uniforms.uDensity = densityUniform;

    shader.vertexShader =
      `attribute float aSeed;
      attribute float aFlowerType;
      uniform float uWindTime;
      uniform vec3 uPlayerPos;
      uniform vec3 uCamPos;
      uniform float uDensity;
      varying vec2 vFlwUv;
      varying float vCulled;
      varying float vFlwH;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vCulled = 0.0;
      vFlwH = uv.y;
      vFlwUv = vec2(uv.x * 0.23 + 0.01, uv.y);
      #ifdef USE_INSTANCING
        vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float distToCam = length(instPos.xz - uCamPos.xz);
        float farT = smoothstep(22.0, 52.0, distToCam);
        float edgeFade = 1.0 - smoothstep(38.0, 54.0, distToCam);
        float keepProb = uDensity * mix(1.0, 0.55, farT);
        if (aSeed > keepProb || edgeFade <= 0.01) {
          vCulled = 1.0;
          transformed = vec3(0.0);
        } else {
          float tileIdx = clamp(floor(aFlowerType + 0.5), 0.0, 3.0);
          vFlwUv = vec2(uv.x * 0.23 + tileIdx * 0.25 + 0.01, uv.y);
          transformed.y *= edgeFade;
          transformed.xz *= (1.0 + farT * 0.25);
          float bend = uv.y * uv.y;
          float wavePhase = instPos.x * 0.14 + instPos.z * 0.11 - uWindTime * 1.35;
          float gust = sin(wavePhase) * 0.65 + sin(wavePhase * 0.43 + instPos.z * 0.09) * 0.35;
          float flutter = sin(instPos.x * 0.8 + uWindTime * 3.1 + aSeed * 6.28318) * 0.25;
          float windAmt = (gust + flutter) * 0.17 * bend * (1.0 - farT * 0.5);
          transformed.x += windAmt;
          transformed.z += windAmt * 0.72;
          vec2 toFlw = instPos.xz - uPlayerPos.xz;
          float dSq = dot(toFlw, toFlw);
          if (dSq < 3.24 && abs(instPos.y - uPlayerPos.y) < 2.2) {
            float d = max(0.28, sqrt(dSq));
            float push = (1.0 - d / 1.8) * 0.45 * bend;
            transformed.xz += (toFlw / d) * push;
            transformed.y -= push * 0.24;
          }
        }
      #endif`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      if (vCulled > 0.5) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`
    );

    shader.fragmentShader =
      `varying vec2 vFlwUv;
      varying float vFlwH;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vFlwUv );
        diffuseColor *= sampledDiffuseColor;
      #endif`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `#include <alphatest_fragment>
      float fLift = mix(0.62, 1.12, smoothstep(0.0, 0.70, clamp(vFlwH, 0.0, 1.0)));
      diffuseColor.rgb *= fLift;
      diffuseColor.rgb += diffuseColor.rgb * 0.08 * smoothstep(0.35, 1.0, vFlwH);`
    );
  };

  return mat;
}

function createGrassMaterial() {
  const tuftTex = buildPs3GrassCardTexture();
  const mat = makeMat(0xffffff, {
    roughness: 0.96,
    metalness: 0.0,
    flatShading: false
  });
  mat.map = tuftTex;
  mat.alphaTest = 0.28;
  mat.side = THREE.DoubleSide;
  mat.customProgramCacheKey = () => 'rdr2_meadow_grass_v2';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.uniforms.uPlayerPos = playerPosUniform;
    shader.uniforms.uCamPos = camPosUniform;
    shader.uniforms.uDensity = densityUniform;

    shader.vertexShader =
      `attribute float aSeed;
      uniform float uWindTime;
      uniform vec3 uPlayerPos;
      uniform vec3 uCamPos;
      uniform float uDensity;
      varying vec2 vGrassUv;
      varying float vFarT;
      varying float vCulled;
      varying vec3 vPatchTint;
      varying float vBladeH;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vFarT = 0.0;
      vCulled = 0.0;
      vPatchTint = vec3(1.0);
      vBladeH = uv.y;
      vGrassUv = vec2(uv.x * 0.48 + 0.01, uv.y);
      #ifdef USE_INSTANCING
        vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float distToCam = length(instPos.xz - uCamPos.xz);
        float farT = smoothstep(20.0, 62.0, distToCam);
        float edgeFade = 1.0 - smoothstep(66.0, 96.0, distToCam);
        vFarT = farT;
        float keepProb = uDensity * mix(1.0, 0.50, farT);
        if (aSeed > keepProb || edgeFade <= 0.01) {
          vCulled = 1.0;
          transformed = vec3(0.0);
        } else {
          float macroN = 0.5 + 0.5 * sin(instPos.x * 0.055 + sin(instPos.z * 0.042) * 1.9) * cos(instPos.z * 0.048 - sin(instPos.x * 0.037) * 1.5);
          float dryPatch = smoothstep(0.58, 0.92, macroN);
          float lushPatch = smoothstep(0.46, 0.14, macroN);
          vec3 baseTint = mix(vec3(0.95, 1.04, 0.88), vec3(0.76, 0.96, 0.68), lushPatch);
          vPatchTint = mix(baseTint, vec3(1.16, 1.06, 0.72), dryPatch);
          float flwN = sin(instPos.x * 0.10 + 1.3 + cos(instPos.z * 0.085) * 1.6) * cos(instPos.z * 0.095 - 0.7 + sin(instPos.x * 0.075) * 1.3);
          float tileSel = step(0.18, flwN);
          vGrassUv = vec2(uv.x * 0.48 + (tileSel > 0.5 ? 0.51 : 0.01), uv.y);
          float densityBoost = mix(1.0, 1.42, clamp(1.0 - uDensity, 0.0, 1.0));
          float clumpWidth = (1.0 + farT * 0.48) * densityBoost;
          float heightVar = mix(0.86, 1.18, macroN) * edgeFade;
          transformed.xz *= clumpWidth;
          transformed.y *= heightVar;
          float bend = uv.y * uv.y;
          float wavePhase = instPos.x * 0.14 + instPos.z * 0.11 - uWindTime * 1.35;
          float gust = sin(wavePhase) * 0.65 + sin(wavePhase * 0.43 + instPos.z * 0.09) * 0.35;
          float flutter = sin(instPos.x * 0.72 - instPos.z * 0.58 + uWindTime * 2.85 + aSeed * 6.28318) * 0.22;
          float windAmt = (gust + flutter) * 0.15 * bend * (1.0 - farT * 0.55);
          transformed.x += windAmt;
          transformed.z += windAmt * 0.72;
          vec2 toTuft = instPos.xz - uPlayerPos.xz;
          float dSq = dot(toTuft, toTuft);
          if (dSq < 3.24 && abs(instPos.y - uPlayerPos.y) < 2.2) {
            float d = max(0.28, sqrt(dSq));
            float push = (1.0 - d / 1.8) * 0.44 * bend;
            transformed.xz += (toTuft / d) * push;
            transformed.y -= push * 0.22;
          }
        }
      #endif`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      if (vCulled > 0.5) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`
    );

    shader.fragmentShader =
      `varying vec2 vGrassUv;
      varying float vFarT;
      varying vec3 vPatchTint;
      varying float vBladeH;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `vec3 rawGrassSample = vec3(0.0);
      #ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vGrassUv );
        rawGrassSample = sampledDiffuseColor.rgb;
        diffuseColor *= sampledDiffuseColor;
      #endif`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `diffuseColor.a *= (1.0 + vFarT * 0.65);
      #include <alphatest_fragment>
      float h = clamp(vBladeH, 0.0, 1.0);
      float isYellowFlower = smoothstep(0.06, 0.18, rawGrassSample.r - rawGrassSample.g) * smoothstep(0.32, 0.62, rawGrassSample.r);
      float rootAO = mix(0.45, 1.06, smoothstep(0.0, 0.72, h));
      vec3 tipWarm = mix(vec3(0.92, 0.98, 0.84), vec3(1.10, 1.08, 0.74), smoothstep(0.40, 1.0, h));
      vec3 grassTint = mix(vPatchTint * tipWarm, vec3(1.12, 1.06, 0.86), isYellowFlower);
      diffuseColor.rgb *= grassTint * mix(rootAO, 1.04, isYellowFlower);
      // Subtle warm sky-bounce keeps shadowed meadow turf lush green instead of black
      diffuseColor.rgb += vec3(0.025, 0.042, 0.008) * (0.45 + 0.55 * h);
      if (vFarT > 0.01) {
        vec3 meadowTurfLinear = vec3(0.095, 0.155, 0.024);
        diffuseColor.rgb = mix(diffuseColor.rgb, meadowTurfLinear, vFarT * 0.28);
      }`
    );
  };

  return mat;
}

function disposeGrassChunks() {
  for (let i = 0; i < grassChunks.length; i++) {
    const mesh = grassChunks[i];
    const fm = mesh.userData.flowerMesh;
    if (fm) {
      worldRoot.remove(fm);
      fm.geometry.dispose();
      if (typeof fm.dispose === 'function') fm.dispose();
      mesh.userData.flowerMesh = null;
    }
    worldRoot.remove(mesh);
    mesh.geometry.dispose();
    if (typeof mesh.dispose === 'function') mesh.dispose();
  }
  grassChunks.length = 0;
}

// ---------------------------------------------------------------------------------------------
// Streaming grass: the world is ~10 km² now, so chunks are planted lazily around the camera
// (time-sliced, ~3 ms per frame) and evicted behind it, instead of scanning the whole map at boot.
// ---------------------------------------------------------------------------------------------
const BUILD_RADIUS_CHUNKS = 3;      // 120 m: comfortably beyond CHUNK_CULL_DISTANCE
const EVICT_RADIUS_CHUNKS = 6;
const chunkMap = new Map();          // "cx,cz" -> mesh | null (empty)
let _baseGeo = null;
let _pending = null;                 // { key, gen }
let _lastScan = 0;

function* chunkGenerator(cx, cz) {
  const cMinX = cx * CHUNK_SIZE, cMaxX = cMinX + CHUNK_SIZE;
  const cMinZ = cz * CHUNK_SIZE, cMaxZ = cMinZ + CHUNK_SIZE;
  let any = false;
  for (let i = 0; i < 3 && !any; i++) for (let j = 0; j < 3; j++) {
    if (GRASS_BIOMES.has(biomeAt(cMinX + (i + 0.5) * CHUNK_SIZE / 3, cMinZ + (j + 0.5) * CHUNK_SIZE / 3))) { any = true; break; }
  }
  if (!any) return null;

  const xStart = Math.floor(cMinX / TUFT_SPACING), xEnd = Math.floor(cMaxX / TUFT_SPACING);
  const zStart = Math.floor(cMinZ / TUFT_SPACING), zEnd = Math.floor(cMaxZ / TUFT_SPACING);
  const maxCells = Math.max(1, (xEnd - xStart + 1) * (zEnd - zStart + 1));
  const matrices = new Float32Array(maxCells * 16);
  const colors = new Float32Array(maxCells * 3);
  const seeds = new Float32Array(maxCells);
  const fMatrices = new Float32Array(maxCells * 16);
  const fColors = new Float32Array(maxCells * 3);
  const fSeeds = new Float32Array(maxCells);
  const fTypes = new Float32Array(maxCells);
  let count = 0;
  let fCount = 0;
  let bMinX = Infinity, bMinY = Infinity, bMinZ = Infinity, bMaxX = -Infinity, bMaxY = -Infinity, bMaxZ = -Infinity;
  let work = 0;
  for (let gz = zStart; gz < zEnd; gz++) {
    for (let gx = xStart; gx < xEnd; gx++) {
      if ((++work & 127) === 0) yield;
      const wx = (gx + 0.08 + hash2D(gx, gz, 1) * 0.84) * TUFT_SPACING;
      const wz = (gz + 0.08 + hash2D(gx, gz, 2) * 0.84) * TUFT_SPACING;
      if (wx < cMinX || wx >= cMaxX || wz < cMinZ || wz >= cMaxZ) continue;
      if (count >= MAX_INSTANCES_PER_CHUNK) break;
      if (!sampleForestGrassPoint(wx, wz, _sampleOut)) continue;
      const rSize = hash2D(gx, gz, 3), seed = hash2D(gx, gz, 4);
      const rHeight = hash2D(gx, gz, 5), rYaw = hash2D(gx, gz, 6);
      const heightScale = 0.74 + rHeight * 0.46, widthScale = 1.05 + rSize * 0.36, yaw = rYaw * Math.PI * 2;
      const wy = _sampleOut.y - 0.10;
      const cos = Math.cos(yaw) * widthScale, sin = Math.sin(yaw) * widthScale;
      const off = count * 16;
      matrices[off] = cos; matrices[off + 1] = 0; matrices[off + 2] = -sin; matrices[off + 3] = 0;
      matrices[off + 4] = 0; matrices[off + 5] = heightScale; matrices[off + 6] = 0; matrices[off + 7] = 0;
      matrices[off + 8] = sin; matrices[off + 9] = 0; matrices[off + 10] = cos; matrices[off + 11] = 0;
      matrices[off + 12] = wx; matrices[off + 13] = wy; matrices[off + 14] = wz; matrices[off + 15] = 1;
      const cOff = count * 3;
      const shade = 0.88 + rSize * 0.24;
      colors[cOff] = shade; colors[cOff + 1] = shade * (0.99 + (rHeight - 0.5) * 0.06); colors[cOff + 2] = shade * 0.94;
      seeds[count] = seed;
      count++;

      // Natural clustered drifts of 3D wildflowers peeking above the meadow carpet
      const patchA = Math.sin(wx * 0.085 + Math.cos(wz * 0.07) * 1.8) * Math.cos(wz * 0.075 - Math.sin(wx * 0.065) * 1.4);
      const rFlw = hash2D(gx, gz, 7);
      const inDrift = patchA > 0.14;
      if ((inDrift && rFlw < 0.45) || (!inDrift && rFlw > 0.95)) {
        const rSpecies = hash2D(gx, gz, 8);
        const rPatch = Math.sin(wx * 0.11 - 1.9 + wz * 0.085);
        let sp = 0;
        if (rPatch > 0.35 && rSpecies < 0.62) sp = 1;       // white daisy drifts
        else if (rPatch < -0.45 && rSpecies < 0.58) sp = 2; // lavender/blue drifts
        else if (rSpecies > 0.90) sp = 3;                   // coral poppy pops
        else if (rSpecies > 0.72) sp = 1;
        else if (rSpecies > 0.58) sp = 2;
        else sp = 0;                                        // golden buttercups

        const fYaw = hash2D(gx, gz, 9) * Math.PI * 2;
        const fScaleW = 0.85 + rFlw * 0.55;
        const fScaleH = 0.82 + hash2D(gx, gz, 10) * 0.48;
        const fx = wx + (hash2D(gx, gz, 11) - 0.5) * 0.65;
        const fz = wz + (hash2D(gx, gz, 12) - 0.5) * 0.65;
        const fCos = Math.cos(fYaw) * fScaleW, fSin = Math.sin(fYaw) * fScaleW;
        const fOff = fCount * 16;
        fMatrices[fOff] = fCos; fMatrices[fOff + 1] = 0; fMatrices[fOff + 2] = -fSin; fMatrices[fOff + 3] = 0;
        fMatrices[fOff + 4] = 0; fMatrices[fOff + 5] = fScaleH; fMatrices[fOff + 6] = 0; fMatrices[fOff + 7] = 0;
        fMatrices[fOff + 8] = fSin; fMatrices[fOff + 9] = 0; fMatrices[fOff + 10] = fCos; fMatrices[fOff + 11] = 0;
        fMatrices[fOff + 12] = fx; fMatrices[fOff + 13] = wy + 0.04; fMatrices[fOff + 14] = fz; fMatrices[fOff + 15] = 1;
        const fcOff = fCount * 3;
        const fShade = 0.94 + rSpecies * 0.14;
        fColors[fcOff] = fShade; fColors[fcOff + 1] = fShade; fColors[fcOff + 2] = fShade;
        fSeeds[fCount] = seed;
        fTypes[fCount] = sp;
        fCount++;
      }

      if (wx < bMinX) bMinX = wx; if (wx > bMaxX) bMaxX = wx;
      if (wy < bMinY) bMinY = wy; if (wy + heightScale > bMaxY) bMaxY = wy + heightScale;
      if (wz < bMinZ) bMinZ = wz; if (wz > bMaxZ) bMaxZ = wz;
    }
  }
  if (count === 0) return null;
  const chunkGeo = _baseGeo.clone();
  chunkGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds.slice(0, count), 1));
  const pad = 2.8, maxGrassHeight = 1.7;
  chunkGeo.boundingBox = new THREE.Box3(new THREE.Vector3(bMinX - pad, bMinY - 0.2, bMinZ - pad), new THREE.Vector3(bMaxX + pad, bMaxY + maxGrassHeight, bMaxZ + pad));
  chunkGeo.boundingSphere = new THREE.Sphere();
  chunkGeo.boundingBox.getBoundingSphere(chunkGeo.boundingSphere);
  const mesh = new THREE.InstancedMesh(chunkGeo, sharedGrassMat, count);
  mesh.instanceMatrix = new THREE.InstancedBufferAttribute(matrices.slice(0, count * 16), 16);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(colors.slice(0, count * 3), 3);
  mesh.count = count;
  mesh.frustumCulled = true; mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.userData.centerX = chunkGeo.boundingSphere.center.x;
  mesh.userData.centerZ = chunkGeo.boundingSphere.center.z;

  if (fCount > 0 && _baseFlowerGeo && sharedFlowerMat) {
    const fGeo = _baseFlowerGeo.clone();
    fGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fSeeds.slice(0, fCount), 1));
    fGeo.setAttribute('aFlowerType', new THREE.InstancedBufferAttribute(fTypes.slice(0, fCount), 1));
    fGeo.boundingBox = chunkGeo.boundingBox.clone();
    fGeo.boundingSphere = chunkGeo.boundingSphere.clone();
    const flowerMesh = new THREE.InstancedMesh(fGeo, sharedFlowerMat, fCount);
    flowerMesh.instanceMatrix = new THREE.InstancedBufferAttribute(fMatrices.slice(0, fCount * 16), 16);
    flowerMesh.instanceColor = new THREE.InstancedBufferAttribute(fColors.slice(0, fCount * 3), 3);
    flowerMesh.count = fCount;
    flowerMesh.frustumCulled = true; flowerMesh.castShadow = false; flowerMesh.receiveShadow = false;
    mesh.userData.flowerMesh = flowerMesh;
  }
  return mesh;
}

function adoptChunk(key, mesh) {
  chunkMap.set(key, mesh);
  if (mesh) {
    worldRoot.add(mesh);
    if (mesh.userData.flowerMesh) worldRoot.add(mesh.userData.flowerMesh);
    grassChunks.push(mesh);
  }
}

function evictFarChunks(ccx, ccz) {
  for (const [key, mesh] of chunkMap) {
    const [cx, cz] = key.split(',').map(Number);
    if (Math.abs(cx - ccx) <= EVICT_RADIUS_CHUNKS && Math.abs(cz - ccz) <= EVICT_RADIUS_CHUNKS) continue;
    chunkMap.delete(key);
    if (!mesh) continue;
    const i = grassChunks.indexOf(mesh);
    if (i >= 0) grassChunks.splice(i, 1);
    const fm = mesh.userData.flowerMesh;
    if (fm) {
      worldRoot.remove(fm);
      fm.geometry.dispose();
      if (typeof fm.dispose === 'function') fm.dispose();
      mesh.userData.flowerMesh = null;
    }
    worldRoot.remove(mesh);
    mesh.geometry.dispose(); if (typeof mesh.dispose === 'function') mesh.dispose();
  }
}

/** Advance chunk planting for up to `budgetMs`. Returns true when nothing is left to plant near the camera. */
function streamGrass(budgetMs) {
  const viewX = camera ? camera.position.x : player.x, viewZ = camera ? camera.position.z : player.z;
  const ccx = Math.floor(viewX / CHUNK_SIZE), ccz = Math.floor(viewZ / CHUNK_SIZE);
  const t0 = performance.now();
  for (;;) {
    if (!_pending) {
      // nearest missing chunk first
      let best = null, bd = Infinity;
      for (let dz = -BUILD_RADIUS_CHUNKS; dz <= BUILD_RADIUS_CHUNKS; dz++) for (let dx = -BUILD_RADIUS_CHUNKS; dx <= BUILD_RADIUS_CHUNKS; dx++) {
        const key = `${ccx + dx},${ccz + dz}`;
        if (chunkMap.has(key)) continue;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = { key, cx: ccx + dx, cz: ccz + dz }; }
      }
      if (!best) return true;
      _pending = { key: best.key, gen: chunkGenerator(best.cx, best.cz) };
    }
    let r;
    do {
      r = _pending.gen.next();
      if (r.done) break;
    } while (performance.now() - t0 < budgetMs);
    if (r.done) { adoptChunk(_pending.key, r.value); _pending = null; }
    if (performance.now() - t0 >= budgetMs) return false;
  }
}

function prepareGrass() {
  disposeGrassChunks();
  chunkMap.clear();
  _pending = null;
  buildObstacleBuckets();
  if (_baseGeo) _baseGeo.dispose();
  _baseGeo = createCrossedTuftGeometry();
  if (_baseFlowerGeo) _baseFlowerGeo.dispose();
  _baseFlowerGeo = createFlowerClusterGeometry();
  if (!sharedGrassMat) sharedGrassMat = createGrassMaterial();
  if (!sharedFlowerMat) sharedFlowerMat = createFlowerMaterial();
}

export function initGrass() {
  prepareGrass();
  while (!streamGrass(1e6)) { /* plant everything in range synchronously */ }
  updateGrass(0);
  return grassChunks;
}

export async function initGrassAsync({ onProgress = null } = {}) {
  prepareGrass();
  const total = (BUILD_RADIUS_CHUNKS * 2 + 1) ** 2;
  for (let i = 0; ; i++) {
    const done = streamGrass(14);
    if (onProgress) await onProgress(Math.min(chunkMap.size, total), total);
    if (done) break;
    await new Promise((r) => requestAnimationFrame(r));
  }
  updateGrass(0);
  return grassChunks;
}

export function updateGrass(elapsed) {
  if (!_baseGeo) return;
  const now = performance.now();
  if (_pending || now - _lastScan > 450) { _lastScan = now; streamGrass(2); }
  const viewX0 = camera ? camera.position.x : player.x, viewZ0 = camera ? camera.position.z : player.z;
  if (now - (updateGrass._evictAt || 0) > 2000) {
    updateGrass._evictAt = now;
    evictFarChunks(Math.floor(viewX0 / CHUNK_SIZE), Math.floor(viewZ0 / CHUNK_SIZE));
  }
  if (grassChunks.length === 0) return;

  let visibleCount = 0;
  for (let i = 0; i < grassChunks.length; i++) {
    const mesh = grassChunks[i];
    const dx = mesh.userData.centerX - viewX0;
    const dz = mesh.userData.centerZ - viewZ0;
    const d2 = dx * dx + dz * dz;
    const vis = d2 <= CHUNK_CULL_DISTANCE_SQ;
    mesh.visible = vis;
    if (mesh.userData.flowerMesh) mesh.userData.flowerMesh.visible = d2 <= FLOWER_CULL_DISTANCE_SQ;
    if (vis) visibleCount++;
  }
  if (visibleCount === 0) return;

  windUniform.value = elapsed;
  playerPosUniform.value.set(player.x, player.y, player.z);
  if (camera) camPosUniform.value.copy(camera.position);
  else camPosUniform.value.set(player.x, player.y, player.z);

  const tier = gameState.settings.graphics || 'medium';
  const targetDensity = tier === 'low' ? 0.52 : tier === 'high' ? 0.95 : 0.78;
  if (densityUniform.value !== targetDensity) densityUniform.value = targetDensity;
}
