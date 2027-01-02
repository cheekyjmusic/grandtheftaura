import { coverAt, lawnCeiling } from './groundCover.js';
import { addMaterialEffect } from './gpu.js';
import { meadow as meadowNodes, horizonTufts } from './gpuWorld/vegetation.js';
import { allKeepouts } from './worldObjects/keepouts.js';
import { yieldToMain } from './yield.js';
import * as THREE from 'three';
import { worldRoot, makeMat, camera } from './engine.js';
import { WORLD_BOUNDS, onFreeway, gameState, player, waterZones, worldBoxes } from './state.js';
import { surfaceAt, meadowSample, groundCeiling } from './worldTerrain.js';

const CHUNK_SIZE = 16;
const TUFT_SPACING = 0.64;
const FAR_SCALE = 3;
const FAR_RANGE = 144;
// Three layers: blades, clumps, and solid tufts out to the hills.
const TIER_SCALE = [1, FAR_SCALE, 6];
const TIER_RADIUS = [4, 4, 6];
const TIER_WIDTH = [1, 2.36, 1];
const TIER_HEIGHT = [1, 1.07, 1];
const HORIZON_RANGE = 580;
let horizonMaterial, _horizonGeo;
let farMaterial;


const CHUNK_CULL_DISTANCE = 78;
const CHUNK_CULL_DISTANCE_SQ = CHUNK_CULL_DISTANCE * CHUNK_CULL_DISTANCE;
const FLOWER_CULL_DISTANCE_SQ = 34 * 34;
const ASYNC_BUILD_BUDGET_MS = 12;
const GRASS_EDGE_MARGIN = 0.76;
const edgeOffsets = [[1,0],[-1,0],[0,1],[0,-1]].map(pair => pair.map(n => n * GRASS_EDGE_MARGIN));
const WATER_MARGIN = 2.5;
const grassChunks = [];
let sharedGrassMat = null;
let sharedFlowerMat = null;
let _baseFlowerGeo = null;
let boxBuckets = null;

const windUniform = { value: 0 };
const playerPosUniform = { value: new THREE.Vector3() };
const camPosUniform = { value: new THREE.Vector3() };
const densityUniform = { value: 1.0 };

const _sampleOut = { y: 0, slope: 0, nx: 0, ny: 1, nz: 0 };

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
    const tipY = Math.max(6, H - height);
    const midX = baseX + lean * 0.34;
    const midY = H - height * 0.54;
    const hw = width * 0.5;
    const grad = ctx.createLinearGradient(0, H, 0, tipY);
    grad.addColorStop(0.0, cBot);
    grad.addColorStop(0.50, cMid);
    grad.addColorStop(1.0, cTop);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(baseX - hw, H + 2);
    ctx.quadraticCurveTo(midX - hw * 0.52, midY, tipX, tipY);
    ctx.quadraticCurveTo(midX + hw * 0.52, midY, baseX + hw, H + 2);
    ctx.closePath();
    ctx.fill();
  };

  const paintGrassLayer = (ox, dry) => {
    const rng = makeRng(dry ? 41983 : 73129);

    for (let i = 0; i < 68; i++) {
      const u = 0.06 + ((i + rng() * 0.75) / 69) * 0.88;
      const bx = ox + u * TILE;
      const edge = 1.0 - Math.min(1.0, Math.abs(u - 0.5) / 0.48);
      const mound = 0.56 + 0.44 * Math.pow(edge, 0.65);
      const w = 3.2 + rng() * 3.4;
      const h = (38 + rng() * 30) * mound;
      const lean = (rng() - 0.5) * 16;
      drawBlade(
        bx, w, h, lean,
        dry ? '#303618' : '#243316',
        dry ? '#475223' : '#364d20',
        dry ? '#5c662c' : '#4a6429'
      );
    }

    for (let i = 0; i < 88; i++) {
      const u = 0.07 + rng() * 0.86;
      const bx = ox + u * TILE;
      const edge = 1.0 - Math.min(1.0, Math.abs(u - 0.5) / 0.46);
      const mound = .62 + .38 * Math.pow(edge, .72) * (.84 + .16 * Math.sin(21 * u));
      const w = 1.7 + rng() * 2.2;
      const h = (52 + rng() * 38) * mound;
      const side = (u - 0.5) * 2.0;
      const lean = side * (10 + rng() * 18) + (rng() - 0.5) * 20;
      const warm = rng();
      drawBlade(
        bx, w, h, lean,
        dry ? '#383f1c' : '#2a3b18',
        dry ? (warm > 0.45 ? '#60622d' : '#535827') : (warm > 0.45 ? '#4a6426' : '#3f5721'),
        dry ? (warm > 0.5 ? '#7a7839' : '#696c32') : (warm > 0.55 ? '#657e32' : '#56702b')
      );
    }

    for (let i = 0; i < 44; i++) {
      const u = 0.14 + rng() * 0.72;
      const bx = ox + u * TILE;
      const edge = 1.0 - Math.min(1.0, Math.abs(u - 0.5) / 0.42);
      const mound = 0.58 + 0.42 * Math.pow(edge, 0.85);
      const w = 1.2 + rng() * 1.5;
      const h = (68 + rng() * 34) * mound;
      const side = (u - 0.5) * 2.0;
      const lean = side * (14 + rng() * 22) + (rng() - 0.5) * 16;
      drawBlade(
        bx, w, h, lean,
        dry ? '#424720' : '#32441c',
        dry ? '#6f6f34' : '#526f2b',
        dry ? '#8f8845' : '#738d3c'
      );
    }
  };

  paintGrassLayer(0, false);
  paintGrassLayer(TILE, true);

  const img = ctx.getImageData(0, 0, W, H);
  bleedTransparentPixels(img, W, H, 8);
  const tex = new THREE.DataTexture(new Uint8Array(img.data.buffer), W, H);
  tex.flipY = tex.generateMipmaps = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 2;
  tex.needsUpdate = true;
  return tex;
}

function createCrossedTuftGeometry() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  // Stagger four short rows across the footprint. Each leans into the
  // adjacent row, leaving no star-shaped intersection at the center.
  for (let row=0; row<4; row++) {
    const a = row * Math.PI/2 + .17;
    const c = Math.cos(a), s = Math.sin(a);
    for (const t of [0,1]) {
      const depth = .24 - .52*t;
      for (const u of [0,1]) {
        const x = (u-.5)*(.86+.12*t);
        positions.push(x*c+depth*s, t*(.43+.04*(row%2)), -x*s+depth*c);
        normals.push(0,1,0);
        uvs.push(u,t);
      }
    }
    const k = row*4;
    indices.push(k,k+1,k+2,k+2,k+1,k+3);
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
    if (b.tag === 'ground_patch' || b.tag === 'terrain_plane') continue;
    // Linear map features have their own pavement and water masks.
    if ((b.maxX - b.minX) > 160 || (b.maxZ - b.minZ) > 160) continue;
    const x0 = Math.floor((b.minX - .55) / bucketSize);
    const x1 = Math.floor((b.maxX + .55) / bucketSize);
    const z0 = Math.floor((b.minZ - .55) / bucketSize);
    const z1 = Math.floor((b.maxZ + .55) / bucketSize);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = cx*65536 + cz;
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
  const key = Math.floor(x / 16)*65536 + Math.floor(z / 16);
  const list = boxBuckets.get(key);
  if (!list) return false;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (
      x >= b.minX - .55 && x <= b.maxX + .55 &&
      z >= b.minZ - .55 && z <= b.maxZ + .55 &&
      y >= b.minY - 0.30 && y <= b.maxY + 0.30
    ) {
      return true;
    }
  }
  return false;
}

function sampleForestGrassPoint(wx, wz, out, water, roads, pad=1) {
  if (wx <= WORLD_BOUNDS.minX + 1.5 || wx >= WORLD_BOUNDS.maxX - 1.5) return false;
  if (wz <= WORLD_BOUNDS.minZ + 1.5 || wz >= WORLD_BOUNDS.maxZ - 1.5) return false;
  // Include the full width of distant grass cards at the edge of the sand.
  if (wx > -117-pad && wx < 160+pad && wz > 82-pad && wz < 255) return false;
  if (onFreeway(wx, wz, pad)) return false;
  const layer = coverAt(wx, wz);
  if (layer && !layer.grass) return false;
  if (!layer) {
    const surface = surfaceAt(wx, wz);
    if (surface && surface !== 'grass') return false;
  }
  for (const [dx, dz] of edgeOffsets) {
    const neighbor = coverAt(wx + dx*pad, wz + dz*pad);
    if (neighbor ? !neighbor.grass : layer) return false;
  }
  if (layer) {
    out.y = layer.y;
    out.nx = out.nz = out.slope = 0;
    out.ny = out.cover = 1;
  } else if (!meadowSample(wx, wz, out) || out.y <= -.08 || out.slope > .92) return false;
  for (const road of roads) {
    if ((wx - road.x) ** 2 + (wz - road.z) ** 2 <= (road.r+pad-1) ** 2) return false;
  }
  for (const zone of water) {
    if (zone.landAware && zone.surfaceY < out.y) continue;
    if (wx >= zone.minX - WATER_MARGIN && wx <= zone.maxX + WATER_MARGIN
      && wz >= zone.minZ - WATER_MARGIN && wz <= zone.maxZ + WATER_MARGIN) return false;
  }

  // Use the same interpolated grass weight that drives the ground shader.
  if (out.cover < .07) return false;
  // Thin the meadow at its margins rather than exposing a hard cut line.
  const density = THREE.MathUtils.smoothstep(out.cover, .07, .63);
  if (density < 1 && hash2D(Math.floor(wx*7), Math.floor(wz*7), 83) > density) return false;
  const patch = .5 + .5 * Math.sin(wx * .23 + Math.sin(wz * .19)) * Math.cos(wz * .17 + wx * .09);
  out.vigor = (layer ? .88 : 1.0) * (.68 + .57 * patch) * (.68 + .32 * density) * (1 - .24 * out.slope);
  return !isBlockedByObstacle(wx, out.y, wz);
}

function buildFlowerAtlasTexture() {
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
    ctx.fillStyle = '#45691d';
    ctx.beginPath();
    const side = fx >= bx ? 1 : -1;
    ctx.ellipse(mx + side * 5, my + 8, 9, 3.2, side * 0.55, 0, Math.PI * 2);
    ctx.fill();
  };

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
        ctx.fillStyle = p % 2 === 0 ? '#e5c738' : '#d1ac1d';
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
        ctx.fillStyle = p % 2 === 0 ? '#ebe7db' : '#d8d4c5';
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

  {
    const ox = TILE * 2;
    const rng = makeRng(55667);
    const cols = ['#7f72cf', '#6a5bc0', '#6884cf', '#a197db'];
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
        ctx.fillStyle = p % 2 === 0 ? '#cc4c2f' : '#b53724';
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
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const halfW = 0.22;
  const fullH = 0.38;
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
    roughness: 1.0,
    metalness: 0.0,
    flatShading: false
  });
  mat.map = flwTex;
  mat.alphaTest = 0.38;
  mat.roughness = 1.0;
  mat.metalness = 0.0;
  mat.envMap = null;
  mat.envMapIntensity = 0.0;
  if ('roughnessMap' in mat) mat.roughnessMap = null;
  if ('metalnessMap' in mat) mat.metalnessMap = null;
  if ('specularIntensity' in mat) mat.specularIntensity = 0.0;
  if ('reflectivity' in mat) mat.reflectivity = 0.0;
  if ('clearcoat' in mat) mat.clearcoat = 0.0;
  if ('sheen' in mat) mat.sheen = 0.0;
  if (mat.emissive) mat.emissive.setHex(0x000000);
  mat.side = THREE.DoubleSide;
  mat.customProgramCacheKey = () => 'rdr2_meadow_flowers_v5';
  addMaterialEffect(mat, node => meadowNodes(node, 'flower', windUniform, playerPosUniform, camPosUniform, densityUniform), 'meadow:flower');

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.uniforms.uPlayerPos = playerPosUniform;
    shader.uniforms.uCamPos = camPosUniform;
    shader.uniforms.uDensity = densityUniform;

    shader.vertexShader =
      `attribute float aSeed;
      attribute float aFlowerType;
      attribute vec3 aGroundNorm;
      uniform float uWindTime;
      uniform vec3 uPlayerPos;
      uniform vec3 uCamPos;
      uniform float uDensity;
      varying vec2 vFlwUv;
      varying float vCulled;
      varying float vFlwH;
      varying vec3 vFlwNormalView;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vCulled = 0.0;
      vFlwH = uv.y;
      vFlwUv = vec2(uv.x * 0.23 + 0.01, uv.y);
      vFlwNormalView = normalize(transformedNormal);
      #ifdef USE_INSTANCING
        vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float distToCam = length(instPos - uCamPos);
        float farT = smoothstep(18.0, 42.0, distToCam);
        float edgeFade = 1.0 - smoothstep(28.0, 44.0, distToCam);
        float keepProb = uDensity * mix(1.0, 0.55, farT);
        if (aSeed > keepProb || edgeFade <= 0.01) {
          vCulled = 1.0;
          transformed = vec3(0.0);
        } else {
          vec3 flwNormW = normalize(mix(aGroundNorm, vec3(0.0, 1.0, 0.0), 0.14 + uv.y * 0.18));
          vFlwNormalView = normalize((viewMatrix * vec4(flwNormW, 0.0)).xyz);
          float tileIdx = clamp(floor(aFlowerType + 0.5), 0.0, 3.0);
          vFlwUv = vec2(uv.x * 0.23 + tileIdx * 0.25 + 0.01, uv.y);
          transformed.y *= edgeFade;
          float bend = uv.y * uv.y;
          float wavePhase = instPos.x * 0.14 + instPos.z * 0.11 - uWindTime * 1.35;
          float gust = sin(wavePhase) * 0.65 + sin(wavePhase * 0.43 + instPos.z * 0.09) * 0.35;
          float flutter = sin(instPos.x * 0.8 + uWindTime * 3.1 + aSeed * 6.28318) * 0.22;
          float windAmt = (gust + flutter) * 0.10 * bend * (1.0 - farT * 0.5);
          transformed.x += windAmt;
          transformed.z += windAmt * 0.72;
          vec2 toFlw = instPos.xz - uPlayerPos.xz;
          float dSq = dot(toFlw, toFlw);
          if (dSq < 3.24 && abs(instPos.y - uPlayerPos.y) < 2.2) {
            float d = max(0.28, sqrt(dSq));
            float push = (1.0 - d / 1.8) * 0.34 * bend;
            transformed.xz += (toFlw / d) * push;
            transformed.y -= push * 0.20;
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
      varying vec3 vFlwNormalView;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      `#include <normal_fragment_begin>
      normal = normalize(vFlwNormalView);`
    );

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
      float fLift = mix(0.62, 1.0, smoothstep(0.0, 0.68, clamp(vFlwH, 0.0, 1.0)));
      diffuseColor.rgb *= fLift;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      reflectedLight.directSpecular = vec3(0.0);
      reflectedLight.indirectSpecular = vec3(0.0);`
    );
  };

  return mat;
}

// The distant meadow uses a broken silhouette and skips interaction, gusts,
// flower batches and fine rows. Its world lattice never follows the camera.
function createFarMaterial(source) {
  // Pack three irregular clumps into one strip, with lighter roots so the
  // distant mip levels merge into turf instead of drawing dark lines.
  const {width,height,data}=source.image;
  const pixels=new Uint8Array(data.length);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const tile=x>>8, local=x%256;
    const u=(local*3)%256, k=4*(y*width+x);
    const src=4*(y*width+tile*256+u);
    const weight=.35+.65*Math.sin(Math.PI*u/256);
    for(let c=0;c<3;c++) pixels[k+c]=Math.min(255,data[src+c]*1.16+12);
    pixels[k+3]=data[src+3]*weight;
  }
  const map=new THREE.DataTexture(pixels,width,height);
  map.colorSpace=THREE.SRGBColorSpace;
  map.generateMipmaps=map.flipY=map.needsUpdate=true;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.magFilter=THREE.LinearFilter;
  const mat = new THREE.MeshLambertMaterial({map, alphaTest:.27, side:THREE.DoubleSide});
  mat.customProgramCacheKey = () => 'distant_meadow_v2';
  addMaterialEffect(mat, node => meadowNodes(node, 'far'), 'meadow:far');
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float aSeed; attribute vec2 aMeadow; varying float vMeadowFade;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float d = distance(instanceMatrix[3].xyz, cameraPosition);
        float fade = smoothstep(12.+aSeed*7.,32.,d)
          * (1.-smoothstep(76.+aSeed*22.,144.,d));
        vMeadowFade = smoothstep(38., 132., d);
        transformed.y *= fade;
        // A fixed random azimuth and lean break up horizon-parallel lines.
        transformed.xz = vec2(uv.x-.5,(uv.y-.35)*(.22+aSeed*.29))*min(1.,fade*3.);
        vMapUv.x = uv.x*.48 + .01 + .5*aMeadow.y;`);
    shader.fragmentShader = 'varying float vMeadowFade;\n' + shader.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);')
      .replace('#include <alphatest_fragment>', `
        diffuseColor.a *= 1.0 - 0.72 * vMeadowFade;
        #include <alphatest_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb * vec3(.98, 1.04, .89),
          vec3(.065, .105, .032), 0.78 * vMeadowFade);`);
  };
  return mat;
}

// Nine pointed blades spread over one distant grid cell.
function createHorizonGeometry() {
  const positions = [], normals = [];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, r = .25 + .19 * i;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const wx = Math.cos(a * 1.7) * .32, wz = Math.sin(a * 1.7) * .32;
    positions.push(x-wx, 0, z-wz, x+wx, 0, z+wz, x+wz*.5, .55 + .4 * ((i * 5) % 9) / 9, z-wx*.5);
    normals.push(0,1,0, 0,1,0, 0,1,0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

function createHorizonMaterial() {
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.color.setRGB(.11, .18, .045);
  mat.customProgramCacheKey = () => 'horizon_tufts';
  addMaterialEffect(mat, node => horizonTufts(node), 'meadow:horizon');
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float aSeed;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float d = distance(instanceMatrix[3].xyz, cameraPosition);
      transformed *= smoothstep(75.+aSeed*40., 125.+aSeed*40., d) * (1.-smoothstep(480.+aSeed*60., 580., d));`);
    // Light both sides like the ground beneath.
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal = normalize(vNormal);');
  };
  return mat;
}

function createGrassMaterial() {
  const tuftTex = buildPs3GrassCardTexture();
  const mat = new THREE.MeshLambertMaterial({ map: tuftTex, alphaTest: .36, side: THREE.DoubleSide });
  mat.customProgramCacheKey = () => 'meadow_rows_v1';
  addMaterialEffect(mat, node => meadowNodes(node, 'near', windUniform, playerPosUniform, camPosUniform, densityUniform), 'meadow:near');

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.uniforms.uPlayerPos = playerPosUniform;
    shader.uniforms.uCamPos = camPosUniform;
    shader.uniforms.uDensity = densityUniform;

    shader.vertexShader =
      `attribute float aSeed;
      attribute vec3 aGroundNorm;
      attribute vec2 aMeadow;
      uniform float uWindTime;
      uniform vec3 uPlayerPos;
      uniform vec3 uCamPos;
      uniform float uDensity;
      varying vec2 vGrassUv;
      varying float vFarT;
      varying float vCulled;
      varying float vBladeH;
      varying vec3 vGrassNormalView;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vFarT = 0.0;
      vCulled = 0.0;
      vBladeH = uv.y;
      vGrassUv = vec2(uv.x * 0.48 + 0.01, uv.y);
      vGrassNormalView = normalize(transformedNormal);
      #ifdef USE_INSTANCING
        vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float distToCam = length(instPos - uCamPos);
        float farT = smoothstep(8.0, 37.0, distToCam);
        float edgeFade = 1.0 - smoothstep(34.0 + aSeed*40.0, 52.0 + aSeed*40.0, distToCam);
        vFarT = farT;
        float keepProb = mix(1.0, 0.32 * uDensity, farT);
        float grow = clamp((keepProb - aSeed) / 0.08 + 0.15, 0.0, 1.0);
        if (gl_VertexID >= 8) grow *= 1.0 - smoothstep(8.0 + aSeed*3.0, 12.0 + aSeed*4.0, distToCam);
        if (aSeed > keepProb || edgeFade <= 0.01) {
          vCulled = 1.0;
          transformed = vec3(0.0);
        } else {
          vec3 tuftNormW = normalize(mix(aGroundNorm, vec3(0.0, 1.0, 0.0), 0.16 + uv.y * 0.22));
          vGrassNormalView = normalize((viewMatrix * vec4(tuftNormW, 0.0)).xyz);
          float tileSel = aMeadow.y;
          vGrassUv = vec2(uv.x * 0.48 + (tileSel > 0.5 ? 0.51 : 0.01), uv.y);
          float clumpWidth = 1.0 + farT * 0.12;
          float heightVar = aMeadow.x * edgeFade * grow;
          transformed.xz *= clumpWidth;
          transformed.y *= heightVar;
          float bend = uv.y * uv.y;
          float wavePhase = instPos.x * 0.14 + instPos.z * 0.11 - uWindTime * 1.35;
          float gust = sin(wavePhase) * 0.65 + sin(wavePhase * 0.43 + instPos.z * 0.09) * 0.35;
          float flutter = sin(instPos.x * 0.72 - instPos.z * 0.58 + uWindTime * 2.85 + aSeed * 6.28318) * 0.20;
          float windAmt = (gust + flutter) * 0.11 * bend * (1.0 - farT * 0.55);
          transformed.x += windAmt;
          transformed.z += windAmt * 0.72;
          vec2 toTuft = instPos.xz - uPlayerPos.xz;
          float dSq = dot(toTuft, toTuft);
          if (dSq < 3.24 && abs(instPos.y - uPlayerPos.y) < 2.2) {
            float d = max(0.28, sqrt(dSq));
            float push = (1.0 - d / 1.8) * 0.38 * bend;
            transformed.xz += (toTuft / d) * push;
            transformed.y -= push * 0.18;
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
      varying float vBladeH;
      varying vec3 vGrassNormalView;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      `#include <normal_fragment_begin>
      normal = normalize(vGrassNormalView);`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vGrassUv );
        diffuseColor *= sampledDiffuseColor;
      #endif`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `diffuseColor.a *= (1.0 + vFarT * 0.08);
      #include <alphatest_fragment>
      float h = clamp(vBladeH, 0.0, 1.0);
      float rootAO = mix(0.84, 1.12, smoothstep(0.0, 0.75, h));
      vec3 tipWarm = mix(vec3(0.90, 0.94, 0.84), vec3(1.02, 1.00, 0.82), smoothstep(0.42, 1.0, h));
      diffuseColor.rgb *= tipWarm * rootAO * 1.35;
      if (vFarT > 0.01) {
        vec3 meadowTurfLinear = vec3(0.065, 0.105, 0.032);
        diffuseColor.rgb = mix(diffuseColor.rgb, meadowTurfLinear, vFarT * 0.20);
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

const BUILD_RADIUS_CHUNKS = 4;           
const EVICT_RADIUS_CHUNKS = 6;
const chunkMap = new Map();                
let _baseGeo = null;
let _pending = null;                     
let streamedCell = null;

// Only one generator is pending at a time. Published meshes copy their
// occupied ranges, so subsequent chunks can reuse the staging arrays.
const cellsPerSide = Math.round(CHUNK_SIZE/TUFT_SPACING);
const maxCells = cellsPerSide ** 2;
// Stable shuffled order lets a draw use only a prefix of its instances.
// The seed is monotone even when roads remove some cells from that prefix.
const order = Array.from({length:maxCells},(_,i)=>i)
  .sort((a,b)=>hash2D(a,0,19)-hash2D(b,0,19));
const matrices = new Float32Array(maxCells * 16);
const colors = new Float32Array(maxCells * 3);
const seeds = new Float32Array(maxCells);
const meadow = new Float32Array(maxCells*2);
const groundNorms = new Float32Array(maxCells * 3);
const fMatrices = new Float32Array(maxCells * 16);
const fColors = new Float32Array(maxCells * 3);
const fSeeds = new Float32Array(maxCells);
const fTypes = new Float32Array(maxCells);
const fGroundNorms = new Float32Array(maxCells * 3);

function* chunkGenerator(cx, cz, far=0) {
  const scale = TIER_SCALE[far];
  const size = CHUNK_SIZE*scale, spacing = TUFT_SPACING*scale;
  const cMinX = cx * size, cMaxX = cMinX + size;
  const cMinZ = cz * size, cMaxZ = cMinZ + size;
  const overlaps = (x0, x1, z0, z1) =>
    x1 >= cMinX && x0 < cMaxX && z1 >= cMinZ && z0 < cMaxZ;
  const roads = [];
  for(let i=0;i<scale;i++) for(let j=0;j<scale;j++){
    const list=roadBuckets.get((cx*scale+i)*65536+cz*scale+j);
    if(list) roads.push(...list);
  }
  const water = waterZones.filter(w => overlaps(w.minX - WATER_MARGIN, w.maxX + WATER_MARGIN,
    w.minZ - WATER_MARGIN, w.maxZ + WATER_MARGIN));
  const jitter = far ? .93 : .44;
  const offset = Math.floor(hash2D(cx,cz,24)*maxCells);
  let count = 0;
  let fCount = 0;
  let bMinX = Infinity, bMinY = Infinity, bMinZ = Infinity, bMaxX = -Infinity, bMaxY = -Infinity, bMaxZ = -Infinity;
  let work = 0;
  for (let row=0;row<cellsPerSide;row++) {
    for (let col=0;col<cellsPerSide;col++) {
      const rank=row*cellsPerSide+col;
      const cell=(order[rank]+offset)%maxCells;
      const gx=cx*cellsPerSide+cell%cellsPerSide;
      const gz=cz*cellsPerSide+Math.floor(cell/cellsPerSide);
      if ((++work & 15) === 0) yield;
      const wx = (gx + .5 + (hash2D(gx, gz, 1)-.5)*jitter) * spacing;
      const wz = (gz + .5 + (hash2D(gx, gz, 2)-.5)*jitter) * spacing;
      if (wx < cMinX || wx >= cMaxX || wz < cMinZ || wz >= cMaxZ) continue;

      if (!sampleForestGrassPoint(wx, wz, _sampleOut, water, roads, [1,2,4][far])) continue;
      const rSize = hash2D(gx, gz, 3), seed = (rank+hash2D(gx,gz,4))/maxCells;
      const rHeight = hash2D(gx, gz, 5), rYaw = hash2D(gx, gz, 6);
      const heightScale = (.83 + rHeight * .36) * _sampleOut.vigor * TIER_HEIGHT[far], widthScale = (.99 + rSize * .16)*TIER_WIDTH[far], yaw = rYaw * Math.PI * 2;
      const wy = _sampleOut.y - (0.015 + _sampleOut.slope * 0.03);

      let ux = _sampleOut.nx * 0.85;
      let uy = _sampleOut.ny * 0.85 + 0.15;
      let uz = _sampleOut.nz * 0.85;
      const uLen = Math.hypot(ux, uy, uz) || 1;
      ux /= uLen; uy /= uLen; uz /= uLen;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      let fx = sy, fy = 0, fz = cy;
      const fDotU = fx * ux + fy * uy + fz * uz;
      fx -= fDotU * ux; fy -= fDotU * uy; fz -= fDotU * uz;
      const fLen = Math.hypot(fx, fy, fz) || 1;
      fx /= fLen; fy /= fLen; fz /= fLen;
      const rx = uy * fz - uz * fy;
      const ry = uz * fx - ux * fz;
      const rz = ux * fy - uy * fx;

      const off = count * 16;
      matrices[off] = rx * widthScale; matrices[off + 1] = ry * widthScale; matrices[off + 2] = rz * widthScale; matrices[off + 3] = 0;
      matrices[off + 4] = ux * heightScale; matrices[off + 5] = uy * heightScale; matrices[off + 6] = uz * heightScale; matrices[off + 7] = 0;
      matrices[off + 8] = fx * widthScale; matrices[off + 9] = fy * widthScale; matrices[off + 10] = fz * widthScale; matrices[off + 11] = 0;
      matrices[off + 12] = wx; matrices[off + 13] = wy; matrices[off + 14] = wz; matrices[off + 15] = 1;
      const cOff = count * 3;
      const shade = .87 + .18 * rSize + .12 * _sampleOut.vigor;
      // Bake world-space tint and blade selection once per tuft instead of
      // running eight trigonometric samples per vertex every frame.
      const patch=.5+.5*Math.sin(wx*.055+Math.sin(wz*.042)*1.9)*Math.cos(wz*.048-Math.sin(wx*.037)*1.5);
      const dry=THREE.MathUtils.smoothstep(patch + (1-_sampleOut.cover)*.54,.58,.92);
      const lush=1-THREE.MathUtils.smoothstep(patch,.14,.46);
      colors[cOff] = shade*(.86-.10*lush+.27*dry);
      colors[cOff+1] = shade*(.94-.06*lush-.08*dry);
      colors[cOff+2] = shade*(.76-.10*lush-.08*dry);
      meadow[count*2]=.86+.28*patch;
      meadow[count*2+1]=patch+seed*.19>.75 ? 1 : 0;
      groundNorms[cOff] = _sampleOut.nx;
      groundNorms[cOff + 1] = _sampleOut.ny;
      groundNorms[cOff + 2] = _sampleOut.nz;
      seeds[count] = seed;
      count++;

      const patchA = far ? 0 : Math.sin(wx * 0.085 + Math.cos(wz * 0.07) * 1.8) * Math.cos(wz * 0.075 - Math.sin(wx * 0.065) * 1.4);
      const rFlw = hash2D(gx, gz, 7);
      const inDrift = patchA > 0.26;
      if (!far && ((inDrift && rFlw < 0.025) || (!inDrift && rFlw > 0.998))) {
        const flwX = wx + (hash2D(gx, gz, 11) - 0.5) * 0.45;
        const flwZ = wz + (hash2D(gx, gz, 12) - 0.5) * 0.45;
        if (!onFreeway(flwX, flwZ, 1) && (coverAt(flwX, flwZ)?.grass ?? true)) {
          const rSpecies = hash2D(gx, gz, 8);
          const rPatch = Math.sin(wx * 0.11 - 1.9 + wz * 0.085);
          let sp = 0;
          if (rPatch > 0.35 && rSpecies < 0.60) sp = 1;         
          else if (rPatch < -0.45 && rSpecies < 0.56) sp = 2;   
          else if (rSpecies > 0.92) sp = 3;                      
          else if (rSpecies > 0.72) sp = 1;
          else if (rSpecies > 0.58) sp = 2;
          else sp = 0;                                          

          const fYaw = hash2D(gx, gz, 9) * Math.PI * 2;
          const fScaleW = 0.80 + rFlw * 0.35;
          const fScaleH = 0.78 + hash2D(gx, gz, 10) * 0.36;
          const fCos = Math.cos(fYaw) * fScaleW, fSin = Math.sin(fYaw) * fScaleW;
          const fOff = fCount * 16;
          fMatrices[fOff] = fCos; fMatrices[fOff + 1] = 0; fMatrices[fOff + 2] = -fSin; fMatrices[fOff + 3] = 0;
          fMatrices[fOff + 4] = 0; fMatrices[fOff + 5] = fScaleH; fMatrices[fOff + 6] = 0; fMatrices[fOff + 7] = 0;
          fMatrices[fOff + 8] = fSin; fMatrices[fOff + 9] = 0; fMatrices[fOff + 10] = fCos; fMatrices[fOff + 11] = 0;
          fMatrices[fOff + 12] = flwX; fMatrices[fOff + 13] = wy + 0.03; fMatrices[fOff + 14] = flwZ; fMatrices[fOff + 15] = 1;
          const fcOff = fCount * 3;
          const fShade = 0.86 + rSpecies * 0.14;
          fColors[fcOff] = fShade; fColors[fcOff + 1] = fShade; fColors[fcOff + 2] = fShade;
          fGroundNorms[fcOff] = _sampleOut.nx;
          fGroundNorms[fcOff + 1] = _sampleOut.ny;
          fGroundNorms[fcOff + 2] = _sampleOut.nz;
          fSeeds[fCount] = seed;
          fTypes[fCount] = sp;
          fCount++;
        }
      }

      if (wx < bMinX) bMinX = wx; if (wx > bMaxX) bMaxX = wx;
      if (wy < bMinY) bMinY = wy; if (wy + heightScale > bMaxY) bMaxY = wy + heightScale;
      if (wz < bMinZ) bMinZ = wz; if (wz > bMaxZ) bMaxZ = wz;
    }
  }
  if (count === 0) return null;
  const chunkGeo = (far === 2 ? _horizonGeo : _baseGeo).clone();
  chunkGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds.slice(0, count), 1));
  chunkGeo.setAttribute('aMeadow',new THREE.InstancedBufferAttribute(meadow.slice(0,count*2),2));
  if (!far) chunkGeo.setAttribute('aGroundNorm', new THREE.InstancedBufferAttribute(groundNorms.slice(0, count * 3), 3));
  const pad = 2.0, maxGrassHeight = 1.2;
  chunkGeo.boundingBox = new THREE.Box3(new THREE.Vector3(bMinX - pad, bMinY - 0.3, bMinZ - pad), new THREE.Vector3(bMaxX + pad, bMaxY + maxGrassHeight, bMaxZ + pad));
  chunkGeo.boundingSphere = new THREE.Sphere();
  chunkGeo.boundingBox.getBoundingSphere(chunkGeo.boundingSphere);
  const mesh = new THREE.InstancedMesh(chunkGeo, [sharedGrassMat, farMaterial, horizonMaterial][far], count);
  if (far === 2) mesh.userData.noDetailCull = true;
  mesh.userData.farMeadow = far;
  if (far === 1) chunkGeo.setDrawRange(0,6);
  mesh.instanceMatrix.array.set(matrices.subarray(0, count * 16));
  mesh.instanceColor = new THREE.InstancedBufferAttribute(colors.slice(0, count * 3), 3);
  // Instance translations are already included in the chunk bounds.
  // Computing a second transformed union would apply them twice.
  mesh.boundingSphere = chunkGeo.boundingSphere.clone();
  mesh.boundingBox = chunkGeo.boundingBox.clone();
  mesh.count = count;
  mesh.frustumCulled = true; mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.userData.centerX = chunkGeo.boundingSphere.center.x;
  mesh.userData.centerZ = chunkGeo.boundingSphere.center.z;

  if (fCount > 0 && _baseFlowerGeo && sharedFlowerMat) {
    const fGeo = _baseFlowerGeo.clone();
    fGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fSeeds.slice(0, fCount), 1));
    fGeo.setAttribute('aFlowerType', new THREE.InstancedBufferAttribute(fTypes.slice(0, fCount), 1));
    fGeo.setAttribute('aGroundNorm', new THREE.InstancedBufferAttribute(fGroundNorms.slice(0, fCount * 3), 3));
    fGeo.boundingBox = chunkGeo.boundingBox.clone();
    fGeo.boundingSphere = chunkGeo.boundingSphere.clone();
    const flowerMesh = new THREE.InstancedMesh(fGeo, sharedFlowerMat, fCount);
    flowerMesh.instanceMatrix.array.set(fMatrices.subarray(0, fCount * 16));
    flowerMesh.instanceColor = new THREE.InstancedBufferAttribute(fColors.slice(0, fCount * 3), 3);
    flowerMesh.boundingSphere = fGeo.boundingSphere.clone();
    flowerMesh.boundingBox = fGeo.boundingBox.clone();
    flowerMesh.count = fCount;
    flowerMesh.frustumCulled = true; flowerMesh.castShadow = false; flowerMesh.receiveShadow = true;
    mesh.userData.flowerMesh = flowerMesh;
  }
  return mesh;
}

function adoptChunk(chunk, mesh) {
  const { key, cx, cz, far } = chunk;
  chunkMap.set(key, { cx, cz, far, mesh });
  if (mesh) {
    worldRoot.add(mesh);
    if (mesh.userData.flowerMesh) worldRoot.add(mesh.userData.flowerMesh);
    grassChunks.push(mesh);
  }
}

// Process a bounded slice of the cache per frame. A flight or teleport
// can leave hundreds of GPU buffers outside the retention radius at once.
let eviction = null;
function evictFarChunks(ccx, ccz) {
  let released = 0;
  for (let scanned = 0; scanned < 32 && released < 4; scanned++) {
    const next = eviction.next();
    if (next.done) { eviction = null; break; }
    const { value: [key, {cx, cz, far, mesh}] } = next;
    const scale = TIER_SCALE[far];
    const dx = cx-Math.floor(ccx/scale), dz = cz-Math.floor(ccz/scale);
    if (Math.abs(dx) <= TIER_RADIUS[far] + 2 && Math.abs(dz) <= TIER_RADIUS[far] + 2) continue;
    chunkMap.delete(key);
    if (!mesh) continue;
    released++;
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

// Prepare a prioritized queue once per cell crossing. Avoid rescanning the
// entire neighborhood after every completed or empty chunk.
let queue = [], queueCell = null;
// Crossing an altitude band rechecks deferred cells even in a vertical
// descent. Reserve two bands of lead time to build before they are visible.
function streamKey(cx, cz, band) {
  return (cx*65536 + cz)*65536 + band;
}
function streamGrass(budgetMs) {
  const viewX = camera ? camera.position.x : player.x, viewZ = camera ? camera.position.z : player.z;
  const ccx = Math.floor(viewX / CHUNK_SIZE), ccz = Math.floor(viewZ / CHUNK_SIZE);
  const t0 = performance.now();
  const band = Math.floor((camera?.position.y ?? player.y) / CHUNK_SIZE);
  const cell = streamKey(ccx, ccz, band);
  if (queueCell !== cell) {
    queueCell = cell;
    queue = [];
    for (let far = 0; far < TIER_SCALE.length; far++) {
      const scale = TIER_SCALE[far];
      const size = CHUNK_SIZE * scale;
      const bottom = (band-2)*CHUNK_SIZE - [CHUNK_CULL_DISTANCE, FAR_RANGE, HORIZON_RANGE][far];
      const radius = TIER_RADIUS[far];
      for(let dz=-radius;dz<=radius;dz++) for(let dx=-radius;dx<=radius;dx++) {
        const cx=Math.floor(ccx/scale)+dx, cz=Math.floor(ccz/scale)+dz;
        const key = (cx * 65536 + cz) * 4 + far;
        if(chunkMap.has(key) || key===_pending?.key) continue;
        if (bottom > 0 && bottom > lawnCeiling() && bottom > groundCeiling(cx*size, cz*size, size)) continue;
        const priority = (dx*dx+dz*dz)*scale*scale + far * 3;
        queue.push({cx,cz,far,key,priority});
      }
    }
    queue.sort((a,b)=>b.priority-a.priority);
  }
  for (;;) {
    if (!_pending) {
      if (!queue.length) return true;
      const {cx,cz,far,key} = queue.pop();
      _pending = {key,cx,cz,far,gen:chunkGenerator(cx,cz,far)};
    }
    let r;
    do {
      r = _pending.gen.next();
      if (r.done) break;
    } while (performance.now() - t0 < budgetMs);
    if (r.done) { adoptChunk(_pending, r.value); _pending = null; }
    if (performance.now() - t0 >= budgetMs) return false;
  }
}

const roadBuckets = new Map();
function indexRoads() {
  roadBuckets.clear();
  for (const {x,z,r,tag} of allKeepouts()) {
    // Long rectangular roads have exact coverRect footprints.
    if (tag !== 'pullout' && tag !== 'culdesac') continue;
    const radius = r + GRASS_EDGE_MARGIN + 1;
    const road = {x,z,r:radius-1};
    for (let i=Math.floor((x-radius)/CHUNK_SIZE); i<=Math.floor((x+radius)/CHUNK_SIZE); i++)
      for (let j=Math.floor((z-radius)/CHUNK_SIZE); j<=Math.floor((z+radius)/CHUNK_SIZE); j++) {
        const key = i * 65536 + j;
        if (!roadBuckets.has(key)) roadBuckets.set(key, []);
        roadBuckets.get(key).push(road);
      }
  }
}

function prepareGrass() {
  indexRoads();
  disposeGrassChunks();
  chunkMap.clear();
  eviction = null;
  queueCell = streamedCell = null;
  _pending = null;
  buildObstacleBuckets();
  if (_baseGeo) _baseGeo.dispose();
  _baseGeo = createCrossedTuftGeometry();
  if (_baseFlowerGeo) _baseFlowerGeo.dispose();
  _baseFlowerGeo = createFlowerClusterGeometry();
  if (!sharedGrassMat) sharedGrassMat = createGrassMaterial();
  farMaterial ??= createFarMaterial(sharedGrassMat.map);
  horizonMaterial ??= createHorizonMaterial();
  _horizonGeo ??= createHorizonGeometry();
  if (!sharedFlowerMat) sharedFlowerMat = createFlowerMaterial();
}

// The opening block can be entirely paved. Compile the same instancing
// and vertex-color variants used by streamed meadows even in that case.
export function collectGrassPrograms(visit) {
  for (const [geometry, material] of [[_baseGeo,sharedGrassMat],
    [_baseGeo,farMaterial], [_horizonGeo,horizonMaterial], [_baseFlowerGeo,sharedFlowerMat]]) {
    if (!geometry || !material) continue;
    // Match chunkGenerator's attribute layout. WebGPU otherwise compiles
    // a different pipeline when the first actual meadow enters the view.
    const layout = geometry.clone();
    const attribute = (key, size) => layout.setAttribute(key,
      new THREE.InstancedBufferAttribute(new Float32Array(size), size));
    attribute('aSeed', 1);
    if (material === sharedFlowerMat) attribute('aFlowerType', 1);
    else attribute('aMeadow', 2);
    if (material !== farMaterial && material !== horizonMaterial) attribute('aGroundNorm', 3);
    const sample = new THREE.InstancedMesh(layout, material, 1);
    sample.setColorAt(0, new THREE.Color(0xffffff));
    sample.receiveShadow = material === sharedFlowerMat;
    visit(sample);
  }
}

export function initGrass() {
  prepareGrass();
  while (!streamGrass(1e6)) {        }
  updateGrass(0);
  return grassChunks;
}

export async function initGrassAsync({ onProgress = null } = {}) {
  prepareGrass();
  const total = TIER_RADIUS.reduce((sum, r) => sum + (r*2+1)**2, 0);
  for (let i = 0; ; i++) {
    const done = streamGrass(ASYNC_BUILD_BUDGET_MS);
    if (onProgress) await onProgress(Math.min(chunkMap.size, total), total);
    if (done) break;
    await yieldToMain();
  }
  updateGrass(0);
  return grassChunks;
}

export function updateGrass(elapsed) {
  if (!_baseGeo) return;
  const now = performance.now();

  const viewX0 = camera ? camera.position.x : player.x, viewZ0 = camera ? camera.position.z : player.z;
  const viewY = camera?.position.y ?? player.y;
  const cell = streamKey(Math.floor(viewX0/CHUNK_SIZE), Math.floor(viewZ0/CHUNK_SIZE), Math.floor(viewY/CHUNK_SIZE));
  if (_pending || cell !== streamedCell) streamedCell = streamGrass(viewY > 100 ? .7 : 2) ? cell : null;
  if (!eviction && now - (updateGrass._evictAt || 0) > 2000) {
    updateGrass._evictAt = now;
    eviction = chunkMap.entries();
  }
  if (eviction) evictFarChunks(Math.floor(viewX0 / CHUNK_SIZE), Math.floor(viewZ0 / CHUNK_SIZE));
  if (grassChunks.length === 0) return;

  let visibleCount = 0;
  for (let i = 0; i < grassChunks.length; i++) {
    const mesh = grassChunks[i];
    const dx = mesh.userData.centerX - viewX0;
    const dz = mesh.userData.centerZ - viewZ0;
    const bounds = mesh.boundingBox;
    const dy = Math.max(0, bounds.min.y-viewY, viewY-bounds.max.y);
    const d2 = dx * dx + dy * dy + dz * dz;
    if (mesh.userData.farMeadow) {
      const radius = mesh.boundingSphere.radius;
      mesh.visible = d2 <= ((mesh.userData.farMeadow === 2 ? HORIZON_RANGE : FAR_RANGE)+radius)**2;
      if (mesh.visible) visibleCount++;
      continue;
    }
    const vis = d2 <= CHUNK_CULL_DISTANCE_SQ;
    mesh.visible = vis;
    if (mesh.userData.flowerMesh) mesh.userData.flowerMesh.visible = d2 <= FLOWER_CULL_DISTANCE_SQ;
    if (vis) {
      // Beyond 16 m the shader uses only the first two rows. Skip
      // the extra vertex invocations for entire distant chunks.
      const x = Math.max(0, bounds.min.x-viewX0, viewX0-bounds.max.x);
      const z = Math.max(0, bounds.min.z-viewZ0, viewZ0-bounds.max.z);
      const closest=Math.sqrt(x*x + dy*dy + z*z);
      mesh.geometry.setDrawRange(0,closest>16 ? 12 : 24);
      const limit=1-.68*THREE.MathUtils.smoothstep(closest,8,37);
      const values=mesh.geometry.attributes.aSeed.array;
      let lo=0,hi=values.length;
      while(lo<hi) {
        const mid=(lo+hi)>>1;
        if(values[mid]<=limit) lo=mid+1;
        else hi=mid;
      }
      mesh.count=lo;
      visibleCount++;
    }
  }
  if (visibleCount === 0) return;

  windUniform.value = elapsed;
  playerPosUniform.value.set(player.x, player.y, player.z);
  if (camera) camPosUniform.value.copy(camera.position);
  else camPosUniform.value.set(player.x, player.y, player.z);

  const tier = gameState.settings.graphics || 'medium';
  const targetDensity = tier === 'low' ? 0.58 : tier === 'high' ? 1.0 : 0.82;
  if (densityUniform.value !== targetDensity) densityUniform.value = targetDensity;
}
