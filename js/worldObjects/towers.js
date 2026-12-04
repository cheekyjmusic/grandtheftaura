// =============================================================================
// worldObjects/towers.js — DATA-DRIVEN SKYSCRAPERS
//
//   • four exterior archetypes (glass / deco / slab / brutalist)
//   • six crown variants (helipad / block / crown / sail / pyramid / spire)
//   • three multi-room lobby interiors, streamed by worldStream via skyscrapers[]
//   • furnished upper floor layouts (office / dining / residential + restrooms)
//
// COLLIDER MODEL
//   lobby      5 walls with a door gap                      permanent
//   shaft      perimeter walls per tier, lobbyH -> h        permanent
//   lobby ceil slab at lobbyH (= floor 1's floor)           permanent
//   roof       slab at h -> h+0.55, climbable               permanent
//   floor i    slab + furniture                             streamed
// =============================================================================
import * as THREE from 'three';
import {
  aviationBeacons, enterableZones, mapShapes, registerBuildingLod, skyscrapers
} from '../state.js';
import { makeMat, worldRoot } from '../engine.js';
import {
  UNIT_BOX, addSolidBox, flushInstances, footprintClear, makeBox, xform
} from '../worldkit.js';
import { neon } from './shell.js';
import * as foliage from './foliage.js';

export const TOWER_WALL_T = 0.48;
export const TOWER_DOOR_W = 4.6;
export const TOWER_DEFAULT_FLOOR_H = 3.55;
export const TOWER_MIN_LOBBY_H = 4.6;

// -----------------------------------------------------------------------------
// METRICS — the single source of truth for height and floor elevation.
// worldObjects/index.js imports these for the adapter AND expandTowerFloors.
// -----------------------------------------------------------------------------
export function towerMetrics(row = {}) {
  const floors = Math.max(1, Math.round(row.floors || 12));
  const floorH = row.floorH || TOWER_DEFAULT_FLOOR_H;
  const lobbyH = row.lobbyH || Math.max(TOWER_MIN_LOBBY_H, floorH);
  return { floors, floorH, lobbyH, h: lobbyH + (floors - 1) * floorH };
}
export function towerFloorY(baseY, i, m) {
  return i <= 0 ? baseY : baseY + m.lobbyH + (i - 1) * m.floorH;
}

// -----------------------------------------------------------------------------
// MATERIAL / GEOMETRY CACHES  (module-owned; kit disposal skips them)
// -----------------------------------------------------------------------------
const towerGeos = [], towerMats = [];
const matCache = new Map();
const decoTierCache = new Map();
let cachedLeafMat = null;

const tGeo = (g) => { g.userData.shared = true; towerGeos.push(g); return g; };
const tMat = (m) => { m.userData.shared = true; towerMats.push(m); return m; };

/** Precomputes transforms on static meshes so Three.js skips per-frame updates. */
function freezeStaticTransforms(root) {
  root.traverse((obj) => {
    if (obj.isMesh || obj.isInstancedMesh) {
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    }
  });
}

function frameMat(hex) {
  const k = 'f' + hex;
  if (!matCache.has(k)) matCache.set(k, tMat(makeMat(hex, {
    texType: 'brushedsteel', repeatX: 4, repeatY: 12, metalness: 0.88, roughness: 0.24, flatShading: false
  })));
  return matCache.get(k);
}

function glassMat(hex) {
  const k = 'g' + hex;
  if (!matCache.has(k)) matCache.set(k, tMat(makeMat(hex, {
    metalness: 0.82,
    roughness: 0.07,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 1.0,
    ior: 1.52,
    specularIntensity: 1.0,
    specularColor: 0xe0f2fe,
    envMapIntensity: 2.45,
    emissive: hex,
    emissiveIntensity: 0.07,
    flatShading: false
  })));
  return matCache.get(k);
}

/**
 * High-performance reflective + see-through architectural glazing shader.
 * Shares ONE compiled GPU program across all window colors/tiers:
 *  - Schlick Fresnel reflection (clear when looking straight in; strong sky,
 *    horizon, city-grid & sun reflections at street/grazing angles).
 *  - Lower glare on backfaces so looking OUT from inside remains crystal clear.
 */
function createArchitecturalGlassMat(cacheKey, {
  tintHex = 0x0ea5e9,
  baseAlpha = 0.22,
  reflectStrength = 0.94,
  paneShimmer = 1.0
} = {}) {
  if (matCache.has(cacheKey)) return matCache.get(cacheKey);

  const deepTint = new THREE.Color(tintHex || 0x0ea5e9).lerp(new THREE.Color(0x0b192c), 0.34);
  const mat = new THREE.MeshStandardMaterial({
    color: deepTint,
    roughness: 0.08,
    metalness: 0.15,
    transparent: true,
    opacity: baseAlpha,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  mat.customProgramCacheKey = () => 'aura-arch-glass-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBaseAlpha = { value: baseAlpha };
    shader.uniforms.uReflectStrength = { value: reflectStrength };
    shader.uniforms.uPaneShimmer = { value: paneShimmer };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGlassPosW;
        varying vec3 vGlassNormW;
        varying vec3 vGlassToCam;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 gw4 = modelMatrix * vec4(transformed, 1.0);
        vGlassPosW = gw4.xyz;
        vGlassNormW = normalize(mat3(modelMatrix) * objectNormal);
        vGlassToCam = cameraPosition - gw4.xyz;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uBaseAlpha;
        uniform float uReflectStrength;
        uniform float uPaneShimmer;
        varying vec3 vGlassPosW;
        varying vec3 vGlassNormW;
        varying vec3 vGlassToCam;`)
      .replace('#include <opaque_fragment>', `
        vec3 N_g = normalize(vGlassNormW) * (gl_FrontFacing ? 1.0 : -1.0);

        // Subtle per-pane curtain-wall normal wave so adjacent windows catch sky differently
        if (uPaneShimmer > 0.01) {
          vec2 paneId = floor(vec2(vGlassPosW.x + vGlassPosW.z, vGlassPosW.y * 0.72) * 0.48);
          vec2 paneJitter = (fract(sin(paneId * vec2(127.1, 311.7)) * 43758.5453) - 0.5) * (0.036 * uPaneShimmer);
          N_g = normalize(N_g + vec3(paneJitter.x, paneJitter.y * 0.55, paneJitter.y));
        }

        vec3 V_g = normalize(vGlassToCam);
        float ndotv = clamp(abs(dot(N_g, V_g)), 0.0, 1.0);
        float fresnel = 0.10 + 0.90 * pow(1.0 - ndotv, 3.1);

        vec3 R_g = reflect(-V_g, N_g);
        float upMask = smoothstep(-0.03, 0.03, R_g.y);

        // Sky dome + soft cloud reflection above horizon
        vec3 skyZenith = vec3(0.18, 0.48, 0.86);
        vec3 skyHorizon = vec3(0.76, 0.89, 0.99);
        float cloud = smoothstep(0.18, 0.86, sin(R_g.x * 4.5 + R_g.z * 3.2) * cos(R_g.z * 5.1 - R_g.x * 2.4) * 0.5 + 0.5);
        vec3 upperRefl = mix(skyHorizon, skyZenith, pow(clamp(R_g.y, 0.0, 1.0), 0.52));
        upperRefl = mix(upperRefl, vec3(0.96, 0.99, 1.0), cloud * 0.24 * (1.0 - clamp(R_g.y, 0.0, 1.0)));

        // Grounded urban skyline reflection below horizon line
        float cityGrid = step(0.64, fract(sin(dot(floor(R_g.xz * 18.0), vec2(12.9898, 78.233))) * 43758.5453));
        vec3 lowerRefl = mix(vec3(0.06, 0.12, 0.20), vec3(0.17, 0.27, 0.38), smoothstep(-0.48, 0.0, R_g.y));
        lowerRefl += vec3(0.55, 0.48, 0.32) * cityGrid * 0.16 * smoothstep(-0.45, -0.02, R_g.y);

        vec3 envRefl = mix(lowerRefl, upperRefl, upMask);

        // Crisp solar specular highlight + atmospheric sun bloom
        vec3 sunDir = normalize(vec3(0.44, 0.66, -0.61));
        float sunAlign = max(dot(R_g, sunDir), 0.0);
        float sunSpec = pow(sunAlign, 210.0) * 1.95 + pow(sunAlign, 20.0) * 0.26;

        float sideScale = gl_FrontFacing ? 1.0 : 0.22;
        float reflWeight = clamp(fresnel * uReflectStrength * sideScale, 0.05, 0.94);

        vec3 glassBody = outgoingLight * (gl_FrontFacing ? 0.68 : 0.42);
        vec3 finalGlass = mix(glassBody, envRefl, reflWeight) + vec3(1.0, 0.97, 0.90) * (sunSpec * sideScale);

        float baseA = gl_FrontFacing ? uBaseAlpha : (uBaseAlpha * 0.60);
        float finalAlpha = clamp(baseA + reflWeight * 0.68 + sunSpec * 0.55 * sideScale, 0.13, 0.94);
        gl_FragColor = vec4(finalGlass, finalAlpha);`);
  };

  matCache.set(cacheKey, tMat(mat));
  return mat;
}

const upperGlassMat = (hex) => createArchitecturalGlassMat('ug_' + hex, {
  tintHex: hex || 0x0ea5e9,
  baseAlpha: 0.22,
  reflectStrength: 0.95,
  paneShimmer: 1.0
});

const lobbyGlassMat = (hex) => createArchitecturalGlassMat('lg_' + hex, {
  tintHex: hex || 0x38bdf8,
  baseAlpha: 0.18,
  reflectStrength: 0.88,
  paneShimmer: 0.45
});

const interiorGlassMat = () => createArchitecturalGlassMat('ig_clear', {
  tintHex: 0xbae6fd,
  baseAlpha: 0.18,
  reflectStrength: 0.45,
  paneShimmer: 0.0
});

function plainMat(hex, opts) {
  let k = 'p' + hex;
  if (opts) {
    if (opts.texType) k += '|t:' + opts.texType;
    if (opts.repeatX) k += '|rx:' + opts.repeatX;
    if (opts.repeatY) k += '|ry:' + opts.repeatY;
    if (opts.roughness !== undefined) k += '|r:' + opts.roughness;
    if (opts.metalness !== undefined) k += '|m:' + opts.metalness;
    if (opts.emissive !== undefined) k += '|e:' + opts.emissive;
    if (opts.emissiveIntensity !== undefined) k += '|ei:' + opts.emissiveIntensity;
    if (opts.clearcoat !== undefined) k += '|cc:' + opts.clearcoat;
    if (opts.flatShading !== undefined) k += '|fs:' + opts.flatShading;
  }
  if (!matCache.has(k)) matCache.set(k, tMat(makeMat(hex, opts || {})));
  return matCache.get(k);
}

const marbleMat = () => plainMat(0xf8fafc, {
  texType: 'marble', repeatX: 6, repeatY: 6, roughness: 0.18, clearcoat: 0.85, flatShading: false
});

/** Resolves leaf material / leaf texture from worldObjects/foliage.js. */
function getFoliageLeafMaterial() {
  if (cachedLeafMat) return cachedLeafMat;
  const mod = foliage?.default && typeof foliage.default === 'object'
    ? { ...foliage.default, ...foliage }
    : foliage;

  const matKeys = [
    'leafMaterial', 'leavesMaterial', 'foliageMaterial', 'bushMaterial',
    'shrubMaterial', 'canopyMaterial', 'plantMaterial',
    'getLeafMaterial', 'getLeavesMaterial', 'makeLeafMaterial', 'makeLeavesMaterial'
  ];
  for (const key of matKeys) {
    const entry = mod?.[key];
    if (!entry) continue;
    const mat = typeof entry === 'function' ? entry() : entry;
    if (mat && mat.isMaterial) {
      cachedLeafMat = mat;
      return cachedLeafMat;
    }
  }

  const texKeys = [
    'leafTexture', 'leavesTexture', 'foliageTexture', 'leafTex', 'leavesTex',
    'getLeafTexture', 'getLeavesTexture', 'loadLeafTexture'
  ];
  for (const key of texKeys) {
    const entry = mod?.[key];
    if (!entry) continue;
    const tex = typeof entry === 'function' ? entry() : entry;
    if (tex && tex.isTexture) {
      cachedLeafMat = tMat(new THREE.MeshStandardMaterial({
        map: tex,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.78,
        metalness: 0.02
      }));
      return cachedLeafMat;
    }
  }

  cachedLeafMat = tMat(makeMat(0x2d6a4f, {
    texType: 'leaves',
    repeatX: 2,
    repeatY: 2,
    roughness: 0.78,
    side: THREE.DoubleSide
  }));
  return cachedLeafMat;
}

const tbx = (p, m, x, y, z, sx, sy, sz, cast = true) =>
  makeBox(p, sx, sy, sz, x, y, z, m, { cast, recv: true });

/** Repeated horizontal bands as ONE instanced draw call. */
function towerBands(parent, m, w, d, y0, y1, step, thick = 0.26, grow = 0.16) {
  const n = Math.max(0, Math.floor((y1 - y0) / step));
  if (!n) return null;
  const t = [];
  for (let i = 0; i < n; i++) xform(t, 0, y0 + i * step, 0, w + grow, thick, d + grow);
  return flushInstances(parent, UNIT_BOX, m, t, { cast: false });
}

/** Cached Art Deco tier boundaries snapped to floorH so setbacks match floor slabs. */
function getDecoTiers(p) {
  const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
  const key = `${p.lobbyH}:${p.h}:${floorH}`;
  if (decoTierCache.has(key)) return decoTierCache.get(key);

  const upper = Math.max(floorH, p.h - p.lobbyH);
  const specs = [[1.00, 0.52], [0.84, 0.30], [0.68, 0.18]];
  const tiers = [];
  let y = p.lobbyH;

  for (let i = 0; i < specs.length; i++) {
    const [scale, frac] = specs[i];
    const isLast = i === specs.length - 1;
    let th = isLast
      ? (p.h - y)
      : Math.max(floorH, Math.round((upper * frac) / floorH) * floorH);
    if (y + th > p.h - floorH * 0.5 && !isLast) th = p.h - y;
    if (th <= 0.1) break;
    tiers.push({ y0: y, y1: y + th, th, scale });
    y += th;
    if (y >= p.h - 0.05) break;
  }
  decoTierCache.set(key, tiers);
  return tiers;
}

function decoTierScaleAtY(offsetY, lobbyH, h, floorH) {
  if (offsetY < lobbyH - 0.05) return 1.0;
  const tiers = getDecoTiers({ lobbyH, h, floorH });
  for (const t of tiers) {
    if (offsetY < t.y1 - 0.05) return t.scale;
  }
  return tiers.length ? tiers[tiers.length - 1].scale : 1.0;
}

// -----------------------------------------------------------------------------
// EXTERIOR ARCHETYPES — shaft only. p.lobbyH is the ground storey height.
// Primary walls, spandrels, corner pilasters, and structural frames are added
// to `g` (permanent) so they NEVER disappear when `lod` unloads at distance.
// Only fine mullions and thin surface trims go into `lod`.
// -----------------------------------------------------------------------------
const ARCHETYPES = {
  glass: {
    lobby: 'corporate',
    shaft(g, p, fm, gm, lod) {
      const upper = p.h - p.lobbyH;
      const midY = p.lobbyH + upper / 2;
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const ugm = upperGlassMat(p.glassHex);

      // Reflective + see-through curtain-wall glazing across all upper storeys
      const glassMesh = tbx(g, ugm, 0, midY, 0, p.w - 0.04, upper, p.d - 0.04, false);
      glassMesh.renderOrder = 2;

      // Solid opaque floor-line spandrel bands & corner pilasters (permanent on `g`)
      tbx(g, fm, 0, p.lobbyH, 0, p.w + 0.18, 0.36, p.d + 0.18, false);
      towerBands(g, fm, p.w, p.d, p.lobbyH + floorH, p.h - 0.15, floorH, 0.34, 0.14);

      const corners = [];
      for (const cx of [-p.w / 2, p.w / 2]) for (const cz of [-p.d / 2, p.d / 2]) {
        xform(corners, cx, midY, cz, 0.36, upper, 0.36);
      }
      flushInstances(g, UNIT_BOX, fm, corners, { cast: false });

      // Fine intermediate vertical aluminum mullions (distance-culled in `lod`)
      const mullions = [];
      const colsX = Math.max(2, Math.round(p.w / 2.2));
      const stepX = p.w / colsX;
      for (let i = 1; i < colsX; i++) {
        const mx = -p.w / 2 + i * stepX;
        for (const s of [-1, 1]) {
          xform(mullions, mx, midY, s * (p.d / 2 + 0.01), 0.08, upper, 0.10);
        }
      }
      const colsZ = Math.max(2, Math.round(p.d / 2.2));
      const stepZ = p.d / colsZ;
      for (let i = 1; i < colsZ; i++) {
        const mz = -p.d / 2 + i * stepZ;
        for (const s of [-1, 1]) {
          xform(mullions, s * (p.w / 2 + 0.01), midY, mz, 0.10, upper, 0.08);
        }
      }
      flushInstances(lod, UNIT_BOX, fm, mullions, { cast: false });
    }
  },
  deco: {
    lobby: 'finance',
    shaft(g, p, fm, gm, lod) {
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const ugm = upperGlassMat(p.glassHex);
      const bronzeMat = plainMat(0x27272a, {
        texType: 'brushedsteel', metalness: 0.88, roughness: 0.26, flatShading: false
      });
      const frameT = [];
      const mullionT = [];

      const tiers = getDecoTiers(p);
      for (const tier of tiers) {
        const { y0: y, th, scale } = tier;
        const tw = p.w * scale;
        const td = p.d * scale;
        const tierMidY = y + th / 2;

        // Reflective + see-through recessed glass core
        const tierGlass = tbx(g, ugm, 0, tierMidY, 0, Math.max(1.0, tw - 0.20), th, Math.max(1.0, td - 0.20), false);
        tierGlass.renderOrder = 2;

        // Tier setback cornice cap
        xform(frameT, 0, y + th, 0, tw + 0.65, 0.38, td + 0.65);

        // Floor-line stone/metal spandrels proud of recessed glass
        const bandCount = Math.max(1, Math.round(th / floorH));
        for (let b = 0; b < bandCount; b++) {
          xform(frameT, 0, y + b * floorH, 0, tw + 0.04, 0.34, td + 0.04);
        }

        // Corner pilasters on all 4 corners of each setback tier
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          xform(frameT, sx * (tw / 2 - 0.16), tierMidY, sz * (td / 2 - 0.16), 0.38, th, 0.38);
        }

        // Intermediate vertical pilasters + dark bronze/steel bay mullions on all 4 sides
        const baysX = Math.max(2, Math.round(tw / 3.4));
        const bayStepX = tw / baysX;
        for (let i = 1; i < baysX; i++) {
          const px = -tw / 2 + i * bayStepX;
          for (const s of [-1, 1]) {
            xform(frameT, px, tierMidY, s * (td / 2 - 0.02), 0.30, th, 0.24);
          }
        }
        for (let i = 0; i < baysX; i++) {
          const bayStartX = -tw / 2 + i * bayStepX;
          for (const sub of [0.34, 0.66]) {
            const mx = bayStartX + sub * bayStepX;
            for (const s of [-1, 1]) {
              xform(mullionT, mx, tierMidY, s * (td / 2 - 0.08), 0.06, th, 0.08);
            }
          }
        }

        const baysZ = Math.max(2, Math.round(td / 3.4));
        const bayStepZ = td / baysZ;
        for (let i = 1; i < baysZ; i++) {
          const pz = -td / 2 + i * bayStepZ;
          for (const s of [-1, 1]) {
            xform(frameT, s * (tw / 2 - 0.02), tierMidY, pz, 0.24, th, 0.30);
          }
        }
        for (let i = 0; i < baysZ; i++) {
          const bayStartZ = -td / 2 + i * bayStepZ;
          for (const sub of [0.34, 0.66]) {
            const mz = bayStartZ + sub * bayStepZ;
            for (const s of [-1, 1]) {
              xform(mullionT, s * (tw / 2 - 0.08), tierMidY, mz, 0.08, th, 0.06);
            }
          }
        }
      }

      // Structural frame walls stay permanent on `g`; fine mullions unload in `lod`
      flushInstances(g, UNIT_BOX, fm, frameT, { cast: false });
      flushInstances(lod, UNIT_BOX, bronzeMat, mullionT, { cast: false });

      tbx(g, plainMat(0xfacc15, { emissive: 0xca8a04, emissiveIntensity: 0.5 }),
        0, p.h + 1.6, 0, 0.5, 3.2, 0.5, false);
    }
  },
  slab: {
    lobby: 'residential',
    shaft(g, p, fm, gm, lod) {
      const upper = p.h - p.lobbyH;
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const wallMat = plainMat(p.frameHex, {
        texType: 'siding', repeatX: 4, repeatY: 12, roughness: 0.55, metalness: 0.15
      });
      const ugm = upperGlassMat(p.glassHex);

      const rows = Math.max(2, Math.round(upper / floorH));
      const rowPitch = upper / rows;
      const sillH = Math.min(0.82, rowPitch * 0.24);
      const headH = Math.min(0.55, rowPitch * 0.16);
      const winH = Math.max(1.0, rowPitch - sillH - headH);
      const wallThick = 0.26;
      const pierW = 0.72;

      const wallT = [];
      const glassT = [];
      const ribT = [];
      const trimT = [];

      const baysX = Math.max(3, Math.round(p.w / 2.4));
      const bayPitchX = p.w / baysX;
      const winW_X = Math.max(0.6, bayPitchX - pierW);

      const baysZ = Math.max(3, Math.round(p.d / 2.4));
      const bayPitchZ = p.d / baysZ;
      const winW_Z = Math.max(0.6, bayPitchZ - pierW);

      for (let r = 0; r < rows; r++) {
        const y0 = p.lobbyH + r * rowPitch;
        const winY = y0 + sillH + winH * 0.5;

        for (const s of [-1, 1]) {
          const zFace = s * (p.d / 2 - wallThick / 2);
          xform(wallT, 0, y0 + sillH * 0.5, zFace, p.w, sillH, wallThick);
          xform(wallT, 0, y0 + sillH + winH + headH * 0.5, zFace, p.w, headH, wallThick);
          xform(trimT, 0, y0 + sillH + 0.04, s * (p.d / 2 + 0.03), p.w + 0.12, 0.08, 0.12);

          for (let b = 0; b <= baysX; b++) {
            const px = -p.w / 2 + b * bayPitchX;
            const pw = (b === 0 || b === baysX) ? pierW * 0.75 : pierW;
            const pShift = b === 0 ? pw * 0.5 : (b === baysX ? -pw * 0.5 : 0);
            xform(wallT, px + pShift, winY, zFace, pw, winH, wallThick);
          }
          for (let b = 0; b < baysX; b++) {
            const wx = -p.w / 2 + (b + 0.5) * bayPitchX;
            xform(glassT, wx, winY, zFace, winW_X, winH, 0.05);
          }

          const xFace = s * (p.w / 2 - wallThick / 2);
          xform(wallT, xFace, y0 + sillH * 0.5, 0, wallThick, sillH, p.d - wallThick * 2);
          xform(wallT, xFace, y0 + sillH + winH + headH * 0.5, 0, wallThick, headH, p.d - wallThick * 2);
          xform(trimT, s * (p.w / 2 + 0.03), y0 + sillH + 0.04, 0, 0.12, 0.08, p.d + 0.12);

          for (let b = 0; b <= baysZ; b++) {
            const pz = -p.d / 2 + b * bayPitchZ;
            const pw = (b === 0 || b === baysZ) ? pierW * 0.75 : pierW;
            const pShift = b === 0 ? pw * 0.5 : (b === baysZ ? -pw * 0.5 : 0);
            xform(wallT, xFace, winY, pz + pShift, wallThick, winH, pw);
          }
          for (let b = 0; b < baysZ; b++) {
            const wz = -p.d / 2 + (b + 0.5) * bayPitchZ;
            xform(glassT, xFace, winY, wz, 0.05, winH, winW_Z);
          }
        }
      }

      // Vertical ribs & penthouse parapet stay permanent on `g`; thin sill trims unload in `lod`
      xform(ribT, 0, p.lobbyH + upper / 2, p.d / 2 + 0.06, 0.42, upper, 0.16);
      xform(ribT, 0, p.lobbyH + upper / 2, -p.d / 2 - 0.06, 0.42, upper, 0.16);
      xform(ribT, 0, p.h + 0.9, 0, p.w * 0.9, 1.8, p.d * 0.9);

      flushInstances(g, UNIT_BOX, wallMat, wallT, { cast: false });
      const glassInst = flushInstances(g, UNIT_BOX, ugm, glassT, { cast: false });
      if (glassInst) glassInst.renderOrder = 2;
      flushInstances(g, UNIT_BOX, fm, ribT, { cast: false });
      flushInstances(lod, UNIT_BOX, fm, trimT, { cast: false });
    }
  },
  brutalist: {
    lobby: 'corporate',
    shaft(g, p, fm, gm, lod) {
      const upper = p.h - p.lobbyH;
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const concrete = plainMat(p.frameHex, { texType: 'concrete', repeatX: 4, repeatY: 10, roughness: 0.9 });
      const darkFrame = plainMat(0x1e293b, { metalness: 0.78, roughness: 0.30, flatShading: false });
      const ugm = upperGlassMat(p.glassHex);

      const rows = Math.max(2, Math.floor(upper / floorH));
      const rowPitch = upper / rows;
      const winH = Math.min(1.75, rowPitch * 0.48);
      const spandrelH = rowPitch - winH;
      const spandrelThick = 0.32;

      const concreteT = [];
      const glassT = [];
      const mullionT = [];

      const colsX = Math.max(2, Math.round((p.w - 1.2) / 1.9));
      const colsZ = Math.max(2, Math.round((p.d - 1.2) / 1.9));

      for (let r = 0; r < rows; r++) {
        const bandBaseY = p.lobbyH + r * rowPitch;
        const rowY = bandBaseY + spandrelH * 0.5 + winH * 0.5;
        const lowerBandH = spandrelH * 0.5;
        const upperBandH = spandrelH * 0.5;
        const lowerBandY = bandBaseY + lowerBandH * 0.5;
        const upperBandY = bandBaseY + lowerBandH + winH + upperBandH * 0.5;

        for (const s of [-1, 1]) {
          const zWall = s * (p.d / 2 - spandrelThick / 2);
          xform(concreteT, 0, lowerBandY, zWall, p.w + 0.04, lowerBandH, spandrelThick);
          xform(concreteT, 0, upperBandY, zWall, p.w + 0.04, upperBandH, spandrelThick);

          const xWall = s * (p.w / 2 - spandrelThick / 2);
          xform(concreteT, xWall, lowerBandY, 0, spandrelThick, lowerBandH, p.d - spandrelThick * 2);
          xform(concreteT, xWall, upperBandY, 0, spandrelThick, upperBandH, p.d - spandrelThick * 2);
        }

        xform(concreteT, 0, rowY - winH * 0.5 - 0.06, 0, p.w + 0.24, 0.12, p.d + 0.24);

        for (const s of [-1, 1]) {
          xform(glassT, 0, rowY, s * (p.d / 2 - 0.12), p.w - 1.1, winH, 0.05);
          xform(mullionT, 0, rowY + winH * 0.5 - 0.03, s * (p.d / 2 - 0.08), p.w - 1.1, 0.06, 0.08);
          for (let i = 1; i < colsX; i++) {
            const mx = -(p.w - 1.1) / 2 + i * ((p.w - 1.1) / colsX);
            xform(mullionT, mx, rowY, s * (p.d / 2 - 0.08), 0.07, winH, 0.08);
          }
        }

        for (const s of [-1, 1]) {
          xform(glassT, s * (p.w / 2 - 0.12), rowY, 0, 0.05, winH, p.d - 1.1);
          xform(mullionT, s * (p.w / 2 - 0.08), rowY + winH * 0.5 - 0.03, 0, 0.08, 0.06, p.d - 1.1);
          for (let i = 1; i < colsZ; i++) {
            const mz = -(p.d - 1.1) / 2 + i * ((p.d - 1.1) / colsZ);
            xform(mullionT, s * (p.w / 2 - 0.08), rowY, mz, 0.08, winH, 0.07);
          }
        }
      }

      for (const cx of [-p.w / 2, p.w / 2]) for (const cz of [-p.d / 2, p.d / 2]) {
        xform(concreteT, cx, p.lobbyH + upper / 2, cz, 0.72, upper, 0.72);
      }
      xform(concreteT, 0, p.h + 1.1, 0, p.w + 0.8, 2.2, p.d + 0.8);

      // Concrete walls & columns stay permanent on `g`; fine window mullions unload in `lod`
      flushInstances(g, UNIT_BOX, concrete, concreteT, { cast: false });
      const glassInst = flushInstances(g, UNIT_BOX, ugm, glassT, { cast: false });
      if (glassInst) glassInst.renderOrder = 2;
      flushInstances(lod, UNIT_BOX, darkFrame, mullionT, { cast: false });
    }
  }
};

// -----------------------------------------------------------------------------
// CROWNS — lifted out of buildLosAuraNorthExpansion, parameterised by w/d/h.
// Primary crown structures stay on `g`; fine markings/glow accents go in `lod`.
// -----------------------------------------------------------------------------
const CROWNS = {
  helipad(g, p, lod, fm) {
    const rad = Math.min(6.8, Math.max(4.6, Math.min(p.w, p.d) * 0.25));
    const pad = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(rad, rad, 0.12, 24)), plainMat(0x334155));
    pad.position.y = p.h + 0.60;
    g.add(pad);
    const ring = new THREE.Mesh(tGeo(new THREE.RingGeometry(rad * 0.83, rad * 0.94, 28)),
      tMat(new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = p.h + 0.67;
    lod.add(ring);
    const white = plainMat(0xf8fafc);
    const hScale = rad / 4.2;
    const hBars = [];
    xform(hBars, -0.9 * hScale, p.h + 0.68, 0, 0.45 * hScale, 0.08, 2.6 * hScale);
    xform(hBars, 0.9 * hScale, p.h + 0.68, 0, 0.45 * hScale, 0.08, 2.6 * hScale);
    xform(hBars, 0, p.h + 0.68, 0, 1.8 * hScale, 0.08, 0.45 * hScale);
    flushInstances(lod, UNIT_BOX, white, hBars, { cast: false });
  },
  block(g, p, lod, fm) {
    const dark = plainMat(0x0f172a, { metalness: 0.8, roughness: 0.3 });
    tbx(g, dark, 0, p.h + 1.2, 0, p.w * 0.7, 2.2, p.d * 0.7, false);
    tbx(g, tMat(new THREE.MeshBasicMaterial({ color: p.glassHex })),
      0, p.h + 3.4, 0, p.w * 0.4, 2.2, p.d * 0.4, false);
  },
  crown(g, p, lod, fm) {
    const minSpan = Math.min(p.w, p.d);
    const steel = plainMat(0xe2e8f0, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.18, flatShading: false });
    const r1 = new THREE.Mesh(tGeo(new THREE.TorusGeometry(minSpan * 0.43, 1.1, 10, 24)),
      plainMat(0xbae6fd, { metalness: 0.9, roughness: 0.12, emissive: 0x0284c7, emissiveIntensity: 0.25 }));
    r1.rotation.x = Math.PI / 2; r1.position.y = p.h + 2.3;
    const r2 = new THREE.Mesh(tGeo(new THREE.TorusGeometry(minSpan * 0.317, 0.9, 10, 24)),
      plainMat(0xf8fafc, { metalness: 0.85, roughness: 0.2 }));
    r2.rotation.x = Math.PI / 2; r2.position.y = p.h + 6.1;
    const glow = new THREE.Mesh(tGeo(new THREE.TorusGeometry(minSpan * 0.35, 0.25, 8, 24)),
      tMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 })));
    glow.rotation.x = Math.PI / 2; glow.position.y = p.h + 4.2;
    g.add(r1, r2);
    lod.add(glow);
    const posts = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      xform(posts, sx * p.w * 0.41, p.h + 1.9, sz * p.d * 0.41, 0.6, 3.4, 0.6);
    }
    flushInstances(g, UNIT_BOX, steel, posts, { cast: false });
  },
  sail(g, p, lod, fm) {
    tbx(g, plainMat(0x7dd3fc, { metalness: 0.95, roughness: 0.08, emissive: 0x38bdf8, emissiveIntensity: 0.35 }),
      0, p.h + 7.7, 0, p.w * 0.94, 11.0, 1.4, false);
    const fin = g.children[g.children.length - 1];
    if (fin) fin.rotation.z = 0.24;
    const spire = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.10, 0.42, 18.0, 8)),
      plainMat(0xe2e8f0, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.18, flatShading: false }));
    spire.position.set(p.w / 3, p.h + 12.7, 0);
    g.add(spire);
  },
  pyramid(g, p, lod, fm) {
    const minSpan = Math.min(p.w, p.d);
    const white = plainMat(0xf8fafc, { roughness: 0.55 });
    tbx(g, white, 0, p.h + 3.9, 0, p.w * 0.69, 8.0, p.d * 0.69, false);
    tbx(g, white, 0, p.h + 10.9, 0, p.w * 0.44, 6.0, p.d * 0.44, false);
    const cap = new THREE.Mesh(tGeo(new THREE.ConeGeometry(minSpan * 0.32, 5.5, 4)),
      plainMat(0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 0.35 }));
    cap.rotation.y = Math.PI / 4;
    cap.position.y = p.h + 16.6;
    g.add(cap);
  },
  spire(g, p, lod, fm) {
    const dark = plainMat(0x0f172a, { metalness: 0.8, roughness: 0.3 });
    tbx(g, dark, 0, p.h + 1.0, 0, p.w * 0.5, 2.0, p.d * 0.5, false);
    const mast = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.12, 0.55, 22.0, 8)),
      plainMat(0xe2e8f0, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.18, flatShading: false }));
    mast.position.y = p.h + 13.0;
    g.add(mast);
  }
};

// -----------------------------------------------------------------------------
// INTERIOR ARCHITECTURAL BUILDER & ROOM MODULES
// Generates visual geometry + exact matching world-space AABB colliders,
// and batches non-solid props into InstancedMeshes for minimal draw calls.
// -----------------------------------------------------------------------------
function createInteriorBuilder(sk, g, baseOffsetY = 0, footprintScale = 1.0) {
  const specs = [];
  const decorBatches = new Map();
  const T = TOWER_WALL_T;
  const effW = sk.w * footprintScale;
  const effD = sk.d * footprintScale;
  const xMin = -effW / 2 + T;
  const xMax = effW / 2 - T;
  const zMin = -effD / 2 + T;
  const zMax = effD / 2 - T;
  const inW = xMax - xMin;
  const inD = zMax - zMin;
  const floorWorldY = (Number.isFinite(sk.baseY) ? sk.baseY : 0.18) + baseOffsetY;

  /** Place a box in local floor space; batches non-solid axis-aligned props. */
  function box(lx, ly, lz, sx, sy, sz, mat, opts = {}) {
    const {
      solid = true,
      tag = 'interior_prop',
      climbable = false,
      cast = false,
      rotY = 0
    } = opts;

    if (!solid && rotY === 0) {
      let arr = decorBatches.get(mat);
      if (!arr) {
        arr = [];
        decorBatches.set(mat, arr);
      }
      xform(arr, lx, baseOffsetY + ly, lz, sx, sy, sz);
      return null;
    }

    const mesh = tbx(g, mat, lx, baseOffsetY + ly, lz, sx, sy, sz, cast);
    if (rotY !== 0) mesh.rotation.y = rotY;
    if (solid) {
      specs.push({
        minX: sk.x + lx - sx / 2,
        maxX: sk.x + lx + sx / 2,
        minY: floorWorldY + ly - sy / 2,
        maxY: floorWorldY + ly + sy / 2,
        minZ: sk.z + lz - sz / 2,
        maxZ: sk.z + lz + sz / 2,
        tag,
        climbable
      });
    }
    return mesh;
  }

  /** Flushes all batched decorative interior boxes into 1 InstancedMesh per material. */
  function flush() {
    for (const [mat, transforms] of decorBatches.entries()) {
      flushInstances(g, UNIT_BOX, mat, transforms, { cast: false });
    }
    decorBatches.clear();
  }

  /** East-West partition wall along X at fixed Z, with generous doorway openings. */
  function wallX(x0, x1, zPos, wallH, thick, mat, doors = [], doorH = 2.75, tag = 'interior_wall') {
    const sorted = [...doors].sort((a, b) => a.at - b.at);
    let cursor = x0;
    for (const d of sorted) {
      const d0 = Math.max(x0, d.at - d.w / 2);
      const d1 = Math.min(x1, d.at + d.w / 2);
      if (d0 - cursor > 0.12) {
        box((cursor + d0) / 2, wallH / 2, zPos, d0 - cursor, wallH, thick, mat, { tag });
      }
      const headH = wallH - doorH;
      if (headH > 0.12 && d1 - d0 > 0.12) {
        box((d0 + d1) / 2, doorH + headH / 2, zPos, d1 - d0, headH, thick, mat, { tag });
      }
      cursor = d1;
    }
    if (x1 - cursor > 0.12) {
      box((cursor + x1) / 2, wallH / 2, zPos, x1 - cursor, wallH, thick, mat, { tag });
    }
  }

  /** North-South partition wall along Z at fixed X, with generous doorway openings. */
  function wallZ(z0, z1, xPos, wallH, thick, mat, doors = [], doorH = 2.75, tag = 'interior_wall') {
    const sorted = [...doors].sort((a, b) => a.at - b.at);
    let cursor = z0;
    for (const d of sorted) {
      const d0 = Math.max(z0, d.at - d.w / 2);
      const d1 = Math.min(z1, d.at + d.w / 2);
      if (d0 - cursor > 0.12) {
        box(xPos, wallH / 2, (cursor + d0) / 2, thick, wallH, d0 - cursor, mat, { tag });
      }
      const headH = wallH - doorH;
      if (headH > 0.12 && d1 - d0 > 0.12) {
        box(xPos, doorH + headH / 2, (d0 + d1) / 2, thick, headH, d1 - d0, mat, { tag });
      }
      cursor = d1;
    }
    if (z1 - cursor > 0.12) {
      box(xPos, wallH / 2, (cursor + z1) / 2, thick, wallH, z1 - cursor, mat, { tag });
    }
  }

  /** Multi-bay brushed-steel elevator core + floor lift pad ring. */
  function addElevatorBank(ceilingH, includeLiftRing = true) {
    const steel = plainMat(0xdbeafe, { texType: 'brushedsteel', metalness: 0.9, roughness: 0.2, flatShading: false });
    const darkDoor = plainMat(0x1e293b, { metalness: 0.85, roughness: 0.28, flatShading: false });
    const trim = plainMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.65 });
    const bankW = Math.min(5.6, Math.max(3.4, inW * 0.24));
    const bankH = Math.min(3.4, ceilingH - 0.15);
    const bankD = 1.45;
    const bankZ = zMin + bankD / 2 + 0.05;

    box(0, bankH / 2, bankZ, bankW, bankH, bankD, steel, { tag: 'elev_shaft' });

    const bays = bankW >= 4.4 ? [-bankW * 0.24, bankW * 0.24] : [0];
    for (const bx of bays) {
      box(bx, 1.18, bankZ + bankD / 2 + 0.02, 1.35, 2.28, 0.05, darkDoor, { solid: false });
      box(bx, 1.18, bankZ + bankD / 2 + 0.04, 0.04, 2.24, 0.04, steel, { solid: false });
      box(bx, 2.48, bankZ + bankD / 2 + 0.03, 0.42, 0.12, 0.04, trim, { solid: false });
    }

    if (includeLiftRing) {
      const ring = new THREE.Mesh(tGeo(new THREE.RingGeometry(0.85, 1.15, 20)),
        tMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0, baseOffsetY + 0.09, zMin + 2.55);
      g.add(ring);
    }
  }

  /** Lush indoor potted bush/plant using leaf textures loaded from foliage.js. */
  function addPottedPlant(px, pz, scale = 1.0) {
    const potMat = plainMat(0x78350f, { texType: 'wood', roughness: 0.55 });
    const leafMat = getFoliageLeafMaterial();

    const potH = 0.62 * scale;
    const potRTop = 0.46 * scale;
    const potRBot = 0.36 * scale;

    const pot = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(potRTop, potRBot, potH, 10)), potMat);
    pot.position.set(px, baseOffsetY + potH * 0.5 + 0.04, pz);
    pot.receiveShadow = true;

    const bushGroup = new THREE.Group();
    bushGroup.position.set(px, baseOffsetY + potH + 0.26 * scale, pz);

    const lobes = [
      [0, 0.18, 0, 0.52],
      [-0.24, 0.04, 0.18, 0.38],
      [0.24, 0.06, -0.16, 0.36],
      [0.14, 0.02, 0.24, 0.34]
    ];
    for (const [lx, ly, lz, lr] of lobes) {
      const lobe = new THREE.Mesh(tGeo(new THREE.IcosahedronGeometry(lr * scale, 0)), leafMat);
      lobe.position.set(lx * scale, ly * scale, lz * scale);
      lobe.rotation.set(lx * 2.1, lz * 3.4, ly * 1.7);
      bushGroup.add(lobe);
    }

    g.add(pot, bushGroup);
  }

  /** Fully furnished public restroom with generous doorways and snag-free stalls. */
  function addRestroom({ rx0, rx1, rz0, rz1, wallH, doorSide = 'east', doorZ, buildSouthWall = true }) {
    const wall = plainMat(0xe2e8f0, { roughness: 0.55 });
    const tileFloor = plainMat(0x94a3b8, { texType: 'granite', repeatX: 4, repeatY: 6, roughness: 0.35 });
    const stallMat = plainMat(0x334155, { metalness: 0.45, roughness: 0.4 });
    const porcelain = plainMat(0xffffff, { roughness: 0.14, clearcoat: 0.9, flatShading: false });
    const counter = plainMat(0x0f172a, { texType: 'granite', repeatX: 3, repeatY: 1, roughness: 0.2 });
    const chrome = plainMat(0xe2e8f0, { metalness: 0.95, roughness: 0.12, flatShading: false });
    const mirror = plainMat(0xbae6fd, { metalness: 0.96, roughness: 0.05, clearcoat: 1.0, flatShading: false });
    const signGlow = plainMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.7 });

    const rw = rx1 - rx0;
    const rd = rz1 - rz0;
    if (rw < 2.2 || rd < 3.0) return;

    const rcx = (rx0 + rx1) / 2;
    const rcz = (rz0 + rz1) / 2;
    const doorH = Math.min(2.75, wallH - 0.22);

    box(rcx, 0.05, rcz, rw - 0.1, 0.04, rd - 0.1, tileFloor, { solid: false });

    const doorPos = doorZ ?? (rz0 + Math.min(2.3, rd * 0.28));
    if (doorSide === 'east') {
      wallZ(rz0, rz1, rx1, wallH, 0.22, wall, [{ at: doorPos, w: 2.2 }], doorH);
      box(rx1 + 0.14, Math.min(2.85, wallH - 0.15), doorPos, 0.08, 0.26, 1.15, signGlow, { solid: false });
    } else {
      wallZ(rz0, rz1, rx0, wallH, 0.22, wall, [{ at: doorPos, w: 2.2 }], doorH);
      box(rx0 - 0.14, Math.min(2.85, wallH - 0.15), doorPos, 0.08, 0.26, 1.15, signGlow, { solid: false });
    }
    if (rz0 > zMin + 0.3) wallX(rx0, rx1, rz0, wallH, 0.22, wall);
    if (buildSouthWall && rz1 < zMax - 0.3) wallX(rx0, rx1, rz1, wallH, 0.22, wall);

    const outerIsWest = doorSide === 'east';
    const stallDepth = Math.min(1.55, rw * 0.32);
    const stallFrontX = outerIsWest ? rx0 + stallDepth : rx1 - stallDepth;
    const toiletX = outerIsWest ? rx0 + 0.42 : rx1 - 0.42;
    const stallStartZ = rz0 + (doorPos - rz0 < 3.2 ? 3.4 : 0.45);
    const availStallSpan = Math.max(1.6, rz1 - 0.35 - stallStartZ);
    const stallCount = Math.max(2, Math.min(3, Math.floor(availStallSpan / 1.55)));
    const stallPitch = availStallSpan / stallCount;

    for (let i = 0; i <= stallCount; i++) {
      const divZ = stallStartZ + i * stallPitch;
      box(outerIsWest ? rx0 + stallDepth / 2 : rx1 - stallDepth / 2, 1.05, divZ,
        stallDepth, 1.85, 0.07, stallMat, { solid: false });
    }

    for (let i = 0; i < stallCount; i++) {
      const sz = stallStartZ + (i + 0.5) * stallPitch;
      box(stallFrontX, 1.05, sz - stallPitch * 0.38, 0.07, 1.85, stallPitch * 0.22, stallMat, { solid: false });
      box(stallFrontX, 1.05, sz + stallPitch * 0.38, 0.07, 1.85, stallPitch * 0.22, stallMat, { solid: false });
      box(
        stallFrontX + (outerIsWest ? -0.22 : 0.22), 1.05, sz - stallPitch * 0.12,
        0.05, 1.78, stallPitch * 0.52, stallMat,
        { solid: false, rotY: outerIsWest ? 0.55 : -0.55 }
      );

      box(toiletX + (outerIsWest ? 0.08 : -0.08), 0.21, sz, 0.36, 0.38, 0.32, porcelain, { solid: false });
      box(toiletX + (outerIsWest ? 0.14 : -0.14), 0.42, sz, 0.48, 0.10, 0.40, porcelain, { solid: false });
      box(toiletX - (outerIsWest ? 0.14 : -0.14), 0.66, sz, 0.20, 0.42, 0.44, porcelain, { solid: false });
    }

    const vanityX = outerIsWest ? rx1 - 0.48 : rx0 + 0.48;
    const vanityZ0 = stallStartZ;
    const vanityZ1 = Math.min(rz1 - 0.5, vanityZ0 + Math.max(2.6, availStallSpan * 0.85));
    const vanityLen = vanityZ1 - vanityZ0;
    const vanityMidZ = (vanityZ0 + vanityZ1) / 2;

    if (vanityLen > 1.4 && rw >= 4.1) {
      box(vanityX, 0.43, vanityMidZ, 0.62, 0.82, vanityLen, counter, { tag: 'vanity_counter', climbable: true });
      const mirrorX = outerIsWest ? rx1 - 0.14 : rx0 + 0.14;
      box(mirrorX, 1.58, vanityMidZ, 0.04, 1.05, vanityLen - 0.2, mirror, { solid: false });

      const sinkCount = Math.max(2, Math.min(3, Math.floor(vanityLen / 1.2)));
      for (let s = 0; s < sinkCount; s++) {
        const syZ = vanityZ0 + ((s + 0.5) / sinkCount) * vanityLen;
        box(vanityX, 0.86, syZ, 0.42, 0.06, 0.50, porcelain, { solid: false });
        box(vanityX + (outerIsWest ? 0.22 : -0.22), 0.96, syZ, 0.12, 0.18, 0.06, chrome, { solid: false });
      }
      box(mirrorX, 1.25, vanityZ1 + 0.35, 0.18, 0.28, 0.24, chrome, { solid: false });
      box(vanityX, 0.28, vanityZ0 - 0.35, 0.36, 0.52, 0.36, stallMat, { solid: false });
    }
  }

  /** Furnished Dining Room / Café & Breakroom with clear doorway aisles. */
  function addDiningRoom({ dx0, dx1, dz0, dz1, wallH, doorSide = 'west', doorPositions = [] }) {
    const wall = plainMat(0xf1f5f9, { roughness: 0.6 });
    const woodFloor = plainMat(0x92400e, { texType: 'wood', repeatX: 4, repeatY: 8, roughness: 0.42 });
    const tableTop = plainMat(0x78350f, { texType: 'wood', repeatX: 2, repeatY: 2, roughness: 0.3 });
    const tableBase = plainMat(0x1e293b, { metalness: 0.82, roughness: 0.28 });
    const chairFabric = plainMat(0x0f766e, { texType: 'fabric', roughness: 0.85 });
    const counterBase = plainMat(0x1e293b, { roughness: 0.5 });
    const counterTop = plainMat(0xf8fafc, { texType: 'marble', repeatX: 3, repeatY: 1, roughness: 0.2 });
    const steel = plainMat(0xcbd5e1, { texType: 'brushedsteel', metalness: 0.9, roughness: 0.2, flatShading: false });
    const plateMat = plainMat(0xffffff, { roughness: 0.2 });
    const glassCase = plainMat(0xbae6fd, { emissive: 0x38bdf8, emissiveIntensity: 0.22, roughness: 0.1 });

    const dw = dx1 - dx0;
    const dd = dz1 - dz0;
    if (dw < 2.2 || dd < 4.0) return;

    const dcx = (dx0 + dx1) / 2;
    const dcz = (dz0 + dz1) / 2;
    const doorH = Math.min(2.85, wallH - 0.22);

    box(dcx, 0.05, dcz, dw - 0.1, 0.04, dd - 0.1, woodFloor, { solid: false });

    const doors = doorPositions.length
      ? doorPositions.map((z) => ({ at: z, w: 2.8 }))
      : [{ at: dz0 + dd * 0.25, w: 2.8 }, { at: dz0 + dd * 0.75, w: 2.8 }];
    if (doorSide === 'west') {
      wallZ(dz0, dz1, dx0, wallH, 0.22, wall, doors, doorH);
    } else {
      wallZ(dz0, dz1, dx1, wallH, 0.22, wall, doors, doorH);
    }
    if (dz0 > zMin + 0.3) wallX(dx0, dx1, dz0, wallH, 0.22, wall);
    if (dz1 < zMax - 0.3) wallX(dx0, dx1, dz1, wallH, 0.22, wall);

    const barW = Math.min(4.2, dw - 1.2);
    const barZ = dz0 + 0.65;
    box(dcx, 0.46, barZ, barW, 0.88, 0.82, counterBase, { tag: 'dining_counter', climbable: true });
    box(dcx, 0.93, barZ, barW + 0.12, 0.08, 0.92, counterTop, { tag: 'dining_counter', climbable: true });
    box(dcx - barW * 0.26, 1.18, barZ, 0.72, 0.44, 0.48, steel, { solid: false });
    box(dcx + barW * 0.22, 1.22, barZ, 1.15, 0.52, 0.56, glassCase, { solid: false });
    box(dcx, Math.min(2.55, wallH - 0.6), dz0 + 0.35, barW, 0.65, 0.42, tableTop, { solid: false });

    const tableZoneStartZ = dz0 + 3.2;
    const tableZoneEndZ = dz1 - 1.6;
    const tableSpanZ = Math.max(2.0, tableZoneEndZ - tableZoneStartZ);
    const candidateCount = Math.max(1, Math.min(3, Math.floor(tableSpanZ / 4.2)));
    const tableW = Math.min(2.0, Math.max(1.4, dw * 0.34));
    const tableD = 1.0;

    for (let t = 0; t < candidateCount; t++) {
      let tz = tableZoneStartZ + ((t + 0.5) / candidateCount) * tableSpanZ;
      for (const d of doors) {
        if (Math.abs(tz - d.at) < 1.65) {
          tz = tz >= d.at ? d.at + 1.75 : d.at - 1.75;
        }
      }
      if (tz < tableZoneStartZ || tz > tableZoneEndZ) continue;

      box(dcx, 0.05, tz, 0.72, 0.05, 0.62, tableBase, { solid: false });
      box(dcx, 0.40, tz, 0.22, 0.68, 0.22, tableBase, { solid: false });
      box(dcx, 0.77, tz, tableW, 0.08, tableD, tableTop, { tag: 'dining_table', climbable: true });

      for (const px of [-tableW * 0.28, tableW * 0.28]) {
        for (const pz of [-0.28, 0.28]) {
          box(dcx + px, 0.825, tz + pz, 0.26, 0.025, 0.26, plateMat, { solid: false });
        }
      }
      box(dcx, 0.86, tz, 0.16, 0.12, 0.16, glassCase, { solid: false });

      for (const cxOff of [-tableW * 0.27, tableW * 0.27]) {
        for (const czDir of [-1, 1]) {
          const chairZ = tz + czDir * (tableD / 2 + 0.30);
          box(dcx + cxOff, 0.24, chairZ, 0.46, 0.44, 0.46, chairFabric, { solid: false });
          box(dcx + cxOff, 0.67, chairZ + czDir * 0.20, 0.46, 0.44, 0.08, chairFabric, { solid: false });
        }
      }
    }
  }

  /** Cozy furnished lounge / waiting room with couches, coffee table, bookshelves & plant. */
  function addLounge({ lx0, lx1, lz0, lz1, wallH, doorSide = 'east', doorZ, accentHex = 0x334155, buildNorthWall = true }) {
    const wall = plainMat(0xf1f5f9, { roughness: 0.6 });
    const rug = plainMat(0x1e293b, { texType: 'fabric', roughness: 0.95 });
    const couch = plainMat(accentHex, { texType: 'fabric', roughness: 0.88 });
    const wood = plainMat(0x78350f, { texType: 'wood', roughness: 0.35 });
    const glass = interiorGlassMat();
    const bookColors = [
      plainMat(0xdc2626, { roughness: 0.7 }),
      plainMat(0x2563eb, { roughness: 0.7 }),
      plainMat(0xd97706, { roughness: 0.7 }),
      plainMat(0x16a34a, { roughness: 0.7 })
    ];

    const lw = lx1 - lx0;
    const ld = lz1 - lz0;
    if (lw < 2.2 || ld < 3.5) return;

    const lcx = (lx0 + lx1) / 2;
    const lcz = (lz0 + lz1) / 2;
    const doorPos = doorZ ?? lcz;
    const doorH = Math.min(2.75, wallH - 0.22);

    if (doorSide === 'east') {
      wallZ(lz0, lz1, lx1, wallH, 0.22, wall, [{ at: doorPos, w: 2.6 }], doorH);
    } else {
      wallZ(lz0, lz1, lx0, wallH, 0.22, wall, [{ at: doorPos, w: 2.6 }], doorH);
    }
    if (buildNorthWall && lz0 > zMin + 0.3) wallX(lx0, lx1, lz0, wallH, 0.22, wall);
    if (lz1 < zMax - 0.3) wallX(lx0, lx1, lz1, wallH, 0.22, wall);

    box(lcx, 0.05, lcz, Math.min(4.2, lw - 1.4), 0.03, Math.min(4.6, ld - 1.6), rug, { solid: false });

    const sofaSpan = Math.min(2.5, lw - 2.2);
    if (sofaSpan > 1.1) {
      box(lcx, 0.38, lcz - 1.45, sofaSpan, 0.68, 0.90, couch, { tag: 'lounge_couch', climbable: true });
      box(lcx, 0.38, lcz + 1.45, sofaSpan, 0.68, 0.90, couch, { tag: 'lounge_couch', climbable: true });
      box(lcx, 0.26, lcz, Math.min(1.7, sofaSpan * 0.72), 0.44, 0.80, wood, { tag: 'coffee_table', climbable: true });
      box(lcx, 0.50, lcz, Math.min(1.6, sofaSpan * 0.68), 0.04, 0.74, glass, { solid: false });
    }

    const shelfW = Math.min(2.6, lw - 1.6);
    if (shelfW > 1.0) {
      box(lcx, 1.05, lz0 + 0.36, shelfW, 2.0, 0.40, wood, { tag: 'bookshelf' });
      for (let row = 0; row < 3; row++) {
        const by = 0.55 + row * 0.55;
        for (let b = 0; b < 4; b++) {
          const bx = lcx - shelfW * 0.34 + b * (shelfW * 0.22);
          box(bx, by, lz0 + 0.40, shelfW * 0.16, 0.34, 0.26, bookColors[(row + b) % bookColors.length], { solid: false });
        }
      }
    }

    const plantX = doorSide === 'east' ? lx0 + 0.72 : lx1 - 0.72;
    addPottedPlant(plantX, lz1 - 0.75, 0.85);
  }

  /** Structural wall-aligned pilasters + glowing recessed ceiling light strips. */
  function addCeilingAndColumns(ceilingH, corridorHalfW) {
    const colMat = plainMat(0xe2e8f0, { texType: 'marble', repeatX: 2, repeatY: 4, roughness: 0.22, flatShading: false });
    const lightMat = plainMat(0xfef9c3, { emissive: 0xfef08a, emissiveIntensity: 0.85 });

    for (const sx of [-1, 1]) {
      for (const cz of [zMin + 4.4, 0, zMax - 3.6]) {
        box(sx * corridorHalfW, ceilingH / 2, cz, 0.36, ceilingH, 0.36, colMat, { tag: 'interior_column' });
      }
    }

    const lightY = ceilingH - 0.14;
    for (const lx of [-corridorHalfW - 2.6, 0, corridorHalfW + 2.6]) {
      if (Math.abs(lx) < xMax - 1.2) {
        for (const lz of [zMin + inD * 0.28, zMin + inD * 0.72]) {
          box(lx, lightY, lz, 0.65, 0.06, Math.min(4.8, inD * 0.28), lightMat, { solid: false });
        }
      }
    }
  }

  return {
    specs, xMin, xMax, zMin, zMax, inW, inD,
    box, flush, wallX, wallZ, addPottedPlant,
    addElevatorBank, addRestroom, addDiningRoom, addLounge, addCeilingAndColumns
  };
}

// -----------------------------------------------------------------------------
// LOBBY INTERIORS — returned specs are absolute-world colliders.
// -----------------------------------------------------------------------------
const INTERIORS = {
  corporate(sk, g) {
    const b = createInteriorBuilder(sk, g, 0);
    const wallH = Math.min(sk.lobbyH - 0.16, 3.85);
    const corridorHalfW = Math.max(3.8, Math.min(5.8, b.inW * 0.24));

    b.addCeilingAndColumns(sk.lobbyH, corridorHalfW);
    b.addElevatorBank(sk.lobbyH, true);

    b.addRestroom({
      rx0: b.xMin, rx1: -corridorHalfW,
      rz0: b.zMin, rz1: 0,
      wallH, doorSide: 'east', doorZ: b.zMin + 2.3, buildSouthWall: true
    });

    b.addLounge({
      lx0: b.xMin, lx1: -corridorHalfW,
      lz0: 0, lz1: b.zMax,
      wallH, doorSide: 'east', doorZ: b.zMax * 0.45, accentHex: 0x334155, buildNorthWall: false
    });

    b.addDiningRoom({
      dx0: corridorHalfW, dx1: b.xMax,
      dz0: b.zMin, dz1: b.zMax,
      wallH, doorSide: 'west',
      doorPositions: [b.zMin + b.inD * 0.25, b.zMin + b.inD * 0.75]
    });

    const dark = plainMat(0x0f172a);
    const gold = plainMat(0xf59e0b, { metalness: 0.85, roughness: 0.2 });
    const steel = plainMat(0xdbeafe, { texType: 'brushedsteel', metalness: 0.9, roughness: 0.2, flatShading: false });
    const screen = plainMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.55 });
    const deskW = Math.min(4.2, corridorHalfW * 0.95);
    const deskZ = 1.6;

    b.box(0, 0.55, deskZ, deskW, 1.05, 1.15, dark, { tag: 'lobby_desk', climbable: true });
    b.box(0, 1.11, deskZ, deskW + 0.16, 0.08, 1.28, gold, { tag: 'lobby_desk', climbable: true });
    for (const mx of [-deskW * 0.24, deskW * 0.24]) {
      b.box(mx, 1.38, deskZ - 0.15, 0.65, 0.42, 0.06, screen, { solid: false });
    }

    for (const tx of [-2.4, 2.4]) {
      b.box(tx, 0.52, -2.4, 0.24, 0.98, 1.25, steel, { solid: false });
    }

    for (const px of [-corridorHalfW + 0.85, corridorHalfW - 0.85]) {
      b.addPottedPlant(px, b.zMax - 1.1, 1.05);
    }

    b.flush();
    freezeStaticTransforms(g);
    return b.specs;
  },

  finance(sk, g) {
    const b = createInteriorBuilder(sk, g, 0);
    const wallH = Math.min(sk.lobbyH - 0.16, 3.85);
    const corridorHalfW = Math.max(3.8, Math.min(5.8, b.inW * 0.24));

    b.addCeilingAndColumns(sk.lobbyH, corridorHalfW);
    b.addElevatorBank(sk.lobbyH, true);

    b.addRestroom({
      rx0: b.xMin, rx1: -corridorHalfW,
      rz0: b.zMin, rz1: 0,
      wallH, doorSide: 'east', doorZ: b.zMin + 2.3, buildSouthWall: true
    });

    b.addLounge({
      lx0: b.xMin, lx1: -corridorHalfW,
      lz0: 0, lz1: b.zMax,
      wallH, doorSide: 'east', doorZ: b.zMax * 0.45, accentHex: 0x7f1d1d, buildNorthWall: false
    });

    b.addDiningRoom({
      dx0: corridorHalfW, dx1: b.xMax,
      dz0: b.zMin, dz1: b.zMax,
      wallH, doorSide: 'west',
      doorPositions: [b.zMin + b.inD * 0.25, b.zMin + b.inD * 0.75]
    });

    const marble = marbleMat();
    const granite = plainMat(0x1e293b, { texType: 'granite', repeatX: 3, repeatY: 1, roughness: 0.25, flatShading: false });
    const gold = plainMat(0xfbbf24, { metalness: 0.94, roughness: 0.15, flatShading: false });
    const steel = plainMat(0x94a3b8, { texType: 'brushedsteel', metalness: 0.94, roughness: 0.18, flatShading: false });
    const rope = plainMat(0x7f1d1d, { roughness: 0.8 });
    const tellerW = Math.min(4.4, corridorHalfW * 1.0);
    const tellerZ = 0.6;

    b.box(0, 0.56, tellerZ, tellerW, 1.05, 1.10, marble, { tag: 'lobby_teller', climbable: true });
    b.box(0, 1.14, tellerZ, tellerW + 0.18, 0.12, 1.24, granite, { tag: 'lobby_teller', climbable: true });
    b.box(0, 1.74, tellerZ, tellerW - 0.3, 1.08, 0.08, interiorGlassMat(), { solid: false });

    const vaultX = corridorHalfW - 1.15;
    const vaultZ = b.zMin + 2.2;
    b.box(vaultX, 0.45, vaultZ, 1.4, 0.85, 1.0, granite, { tag: 'vault_plinth', climbable: true });
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      b.box(vaultX - 0.42 + c * 0.42, 0.96 + r * 0.17, vaultZ, 0.36, 0.15, 0.20, gold, { solid: false });
    }

    for (const px of [-2.2, 0, 2.2]) {
      b.box(px, 0.50, tellerZ + 2.1, 0.10, 1.0, 0.10, steel, { solid: false });
    }
    b.box(-1.1, 0.84, tellerZ + 2.1, 2.2, 0.06, 0.06, rope, { solid: false });
    b.box(1.1, 0.84, tellerZ + 2.1, 2.2, 0.06, 0.06, rope, { solid: false });

    for (const px of [-corridorHalfW + 0.85, corridorHalfW - 0.85]) {
      b.addPottedPlant(px, b.zMax - 1.1, 1.0);
    }

    b.flush();
    freezeStaticTransforms(g);
    return b.specs;
  },

  residential(sk, g) {
    const b = createInteriorBuilder(sk, g, 0);
    const wallH = Math.min(sk.lobbyH - 0.16, 3.85);
    const corridorHalfW = Math.max(3.8, Math.min(5.8, b.inW * 0.24));

    b.addCeilingAndColumns(sk.lobbyH, corridorHalfW);
    b.addElevatorBank(sk.lobbyH, true);

    b.addRestroom({
      rx0: b.xMin, rx1: -corridorHalfW,
      rz0: b.zMin, rz1: 0,
      wallH, doorSide: 'east', doorZ: b.zMin + 2.3, buildSouthWall: true
    });

    b.addLounge({
      lx0: b.xMin, lx1: -corridorHalfW,
      lz0: 0, lz1: b.zMax,
      wallH, doorSide: 'east', doorZ: b.zMax * 0.45, accentHex: 0x475569, buildNorthWall: false
    });

    b.addDiningRoom({
      dx0: corridorHalfW, dx1: b.xMax,
      dz0: b.zMin, dz1: b.zMax,
      wallH, doorSide: 'west',
      doorPositions: [b.zMin + b.inD * 0.25, b.zMin + b.inD * 0.75]
    });

    const wall = plainMat(0xe2e8f0, { texType: 'siding', repeatX: 3, repeatY: 2 });
    const brass = plainMat(0xd97706, { metalness: 0.85, roughness: 0.3 });
    const wood = plainMat(0x78350f, { texType: 'wood', roughness: 0.35 });
    const granite = plainMat(0x1e293b, { roughness: 0.25 });

    const mailZ = 2.4;
    b.box(-corridorHalfW + 0.34, 1.25, mailZ, 0.44, 2.2, 3.6, wall, { tag: 'lobby_mail' });
    for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
      b.box(-corridorHalfW + 0.58, 0.55 + r * 0.46, mailZ - 1.38 + c * 0.55, 0.06, 0.36, 0.46, brass, { solid: false });
    }

    b.box(0.5, 0.52, 0.8, 3.3, 1.0, 1.0, wood, { tag: 'lobby_desk', climbable: true });
    b.box(0.5, 1.06, 0.8, 3.45, 0.08, 1.12, granite, { tag: 'lobby_desk', climbable: true });

    for (const px of [-corridorHalfW + 0.85, corridorHalfW - 0.85]) {
      b.addPottedPlant(px, b.zMax - 1.1, 1.0);
    }

    b.flush();
    freezeStaticTransforms(g);
    return b.specs;
  }
};

/**
 * Furnished upper-floor interior builder (for streamed upper storeys i >= 1).
 * `baseOffsetY` is relative to `sk.baseY` (0 if `group` is already at floor Y,
 * or `towerFloorY(sk.baseY, floorIndex, sk.metrics) - sk.baseY` if rooted at baseY).
 */
export function makeTowerFloor(sk, floorIndex, group, { baseOffsetY = 0 } = {}) {
  const floorH = (sk.metrics && sk.metrics.floorH) || TOWER_DEFAULT_FLOOR_H;
  const lobbyH = (sk.metrics && sk.metrics.lobbyH) || TOWER_MIN_LOBBY_H;
  const totalH = (sk.metrics && sk.metrics.h) || sk.h || (lobbyH + 11 * floorH);
  const actualOffsetY = baseOffsetY > 0
    ? baseOffsetY
    : (towerFloorY(sk.baseY, floorIndex, { floorH, lobbyH }) - sk.baseY);

  const tierScale = sk.archetype === 'deco'
    ? decoTierScaleAtY(actualOffsetY, lobbyH, totalH, floorH)
    : 1.0;

  const b = createInteriorBuilder(sk, group, baseOffsetY, tierScale);
  const wallH = Math.max(2.7, floorH - 0.16);
  const corridorHalfW = Math.max(3.4, Math.min(5.4, b.inW * 0.24));
  const variant = Math.abs(floorIndex) % 3;

  // Floor 1's slab is already permanent in buildTower; floors >= 2 need a slab + collider
  if (floorIndex >= 2) {
    const tierW = sk.w * tierScale;
    const tierD = sk.d * tierScale;
    b.box(0, 0.0, 0, tierW - 0.32, 0.20, tierD - 0.32, marbleMat(), { tag: 'floor_slab', climbable: true });
  }

  b.addCeilingAndColumns(floorH, corridorHalfW);
  b.addElevatorBank(floorH, true);

  b.addRestroom({
    rx0: b.xMin, rx1: -corridorHalfW,
    rz0: b.zMin, rz1: 0,
    wallH, doorSide: 'east', doorZ: b.zMin + 2.2, buildSouthWall: true
  });

  b.addDiningRoom({
    dx0: corridorHalfW, dx1: b.xMax,
    dz0: b.zMin, dz1: b.zMax,
    wallH, doorSide: 'west',
    doorPositions: [b.zMin + b.inD * 0.25, b.zMin + b.inD * 0.75]
  });

  if (variant === 0) {
    b.addLounge({
      lx0: b.xMin, lx1: -corridorHalfW,
      lz0: 0, lz1: b.zMax,
      wallH, doorSide: 'east', doorZ: b.zMax * 0.45, accentHex: 0x1e3a8a, buildNorthWall: false
    });
    const deskMat = plainMat(0xf8fafc, { roughness: 0.35 });
    const legMat = plainMat(0x1e293b, { metalness: 0.8, roughness: 0.3 });
    const chairMat = plainMat(0x334155, { roughness: 0.8 });
    const screenMat = plainMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.5 });
    const deskW = Math.min(3.2, corridorHalfW * 0.85);
    const startZ = Math.max(-0.6, b.zMin + 4.6);
    for (let i = 0; i < 3; i++) {
      const wz = startZ + i * 3.6;
      if (wz < b.zMax - 1.5) {
        b.box(0, 0.74, wz, deskW, 0.07, 1.2, deskMat, { tag: 'office_desk', climbable: true });
        b.box(0, 0.36, wz, 0.24, 0.70, 1.0, legMat, { solid: false });
        for (const mx of [-deskW * 0.26, deskW * 0.26]) {
          b.box(mx, 0.98, wz, 0.52, 0.36, 0.05, screenMat, { solid: false });
          b.box(mx, 0.25, wz + 0.85, 0.44, 0.44, 0.44, chairMat, { solid: false });
        }
      }
    }
  } else if (variant === 1) {
    b.addLounge({
      lx0: b.xMin, lx1: -corridorHalfW,
      lz0: 0, lz1: b.zMax,
      wallH, doorSide: 'east', doorZ: b.zMax * 0.45, accentHex: 0x0f766e, buildNorthWall: false
    });
    const boardMat = plainMat(0x451a03, { texType: 'wood', roughness: 0.25 });
    const chairMat = plainMat(0x1e293b, { texType: 'fabric', roughness: 0.85 });
    const boardLen = Math.min(5.2, b.inD * 0.32);
    const tableZ = Math.max(1.4, b.zMin + 4.5 + boardLen * 0.5);
    b.box(0, 0.76, tableZ, 1.45, 0.09, boardLen, boardMat, { tag: 'board_table', climbable: true });
    b.box(0, 0.37, tableZ, 0.42, 0.70, boardLen * 0.7, chairMat, { solid: false });
    for (let i = 0; i < 3; i++) {
      const cz = tableZ - boardLen * 0.32 + i * (boardLen * 0.32);
      for (const sx of [-1.0, 1.0]) {
        b.box(sx, 0.25, cz, 0.44, 0.44, 0.44, chairMat, { solid: false });
      }
    }
  } else {
    b.addLounge({
      lx0: b.xMin, lx1: -corridorHalfW,
      lz0: 0, lz1: b.zMax,
      wallH, doorSide: 'east', doorZ: b.zMax * 0.45, accentHex: 0x7c2d12, buildNorthWall: false
    });
    const bedFrame = plainMat(0x451a03, { texType: 'wood', roughness: 0.35 });
    const mattress = plainMat(0xf8fafc, { texType: 'fabric', roughness: 0.9 });
    const blanket = plainMat(0x1d4ed8, { texType: 'fabric', roughness: 0.85 });
    const bedZ = Math.max(2.4, b.zMin + 5.6);
    b.box(0, 0.24, bedZ, 2.2, 0.42, 2.5, bedFrame, { tag: 'suite_bed', climbable: true });
    b.box(0, 0.52, bedZ, 2.06, 0.22, 2.35, mattress, { tag: 'suite_bed', climbable: true });
    b.box(0, 0.64, bedZ + 0.35, 2.1, 0.05, 1.55, blanket, { solid: false });
  }

  b.flush();
  freezeStaticTransforms(group);
  return b.specs;
}

// -----------------------------------------------------------------------------
// buildTower
// -----------------------------------------------------------------------------
export function buildTower(p) {
  const A = ARCHETYPES[p.a] || ARCHETYPES.glass;
  const { x, z } = p;
  const m = towerMetrics(p);
  const lobbyH = p.lobbyH || m.lobbyH;
  const h = Number.isFinite(p.h) ? p.h : m.h;
  const baseY = Number.isFinite(p.baseY) ? p.baseY : 0.18;
  const T = TOWER_WALL_T, DW = TOWER_DOOR_W;

  // Wider footprints so skyscraper lobbies and upper floors feel spacious
  const baseW = p.w || 18.0;
  const baseD = p.d || 18.0;
  const targetW = p.noScale ? baseW : Math.max(26.0, baseW * 1.85);
  const targetD = p.noScale ? baseD : Math.max(26.0, baseD * 1.85);

  let w = null, d = null;
  for (const frac of [1.0, 0.94, 0.88, 0.82, 0.76, 0.70, 0.64, 0.58]) {
    const cw = Math.max(baseW, Math.round(targetW * frac * 10) / 10);
    const cd = Math.max(baseD, Math.round(targetD * frac * 10) / 10);
    if (footprintClear(x, z, cw, cd)) {
      w = cw; d = cd;
      break;
    }
  }
  if (w === null && footprintClear(x, z, baseW, baseD)) {
    w = baseW; d = baseD;
  }
  if (w === null) {
    console.warn('[towers] lot rejected (blocked):', p.name, x, z);
    return null;
  }

  const fm = frameMat(p.frameHex), gm = glassMat(p.glassHex);
  const g = new THREE.Group();
  g.position.set(x, baseY, z);
  g.userData.studioName = p.name;
  worldRoot.add(g);

  const minX = x - w / 2, maxX = x + w / 2, minZ = z - d / 2, maxZ = z + d / 2;
  const boxes = [];
  const S = (x0, x1, y0, y1, z0, z1, tag, climb) => {
    const b = addSolidBox(x0, x1, y0, y1, z0, z1, tag, climb);
    boxes.push(b);
    return b;
  };

  if (p.pad) {
    const padMesh = tbx(worldRoot, plainMat(0xcbd5e1, { texType: 'sidewalk', repeatX: 10, repeatY: 10, roughness: 0.85 }),
      x, baseY + 0.03, z, w + 9, 0.12, d + 9, false);
    padMesh.updateMatrix();
    padMesh.matrixAutoUpdate = false;
  }

  // ---- lobby shell with realistic reflective + see-through windows --------
  tbx(g, marbleMat(), 0, 0.04, 0, w - 0.2, 0.08, d - 0.2, false);

  const sillH = 0.85;
  const headH = 0.90;
  const winH = Math.max(1.2, lobbyH - sillH - headH);
  const winCenterY = sillH + winH / 2;
  const pierW = 0.95;
  const jambW = 0.65;
  const segW = (w - DW) / 2;
  const lobbyMullions = [];
  const lobbyGlassT = [];
  const lGlass = lobbyGlassMat(p.glassHex);

  const addLobbyWindow = (cx, cz, spanX, spanZ) => {
    const isAlongX = spanX >= spanZ;
    const span = isAlongX ? spanX : spanZ;
    if (span <= 0.35) return;

    xform(lobbyGlassT, cx, winCenterY, cz,
      isAlongX ? spanX : 0.06, winH, isAlongX ? 0.06 : spanZ);

    const transomY = sillH + winH * 0.72;
    if (isAlongX) {
      xform(lobbyMullions, cx, sillH + 0.035, cz, spanX, 0.07, T * 0.62);
      xform(lobbyMullions, cx, sillH + winH - 0.035, cz, spanX, 0.07, T * 0.62);
      xform(lobbyMullions, cx, transomY, cz, spanX, 0.055, 0.14);
      const bays = Math.max(2, Math.round(span / 1.8));
      for (let i = 1; i < bays; i++) {
        const mx = cx - spanX / 2 + i * (spanX / bays);
        xform(lobbyMullions, mx, winCenterY, cz, 0.065, winH, 0.16);
      }
    } else {
      xform(lobbyMullions, cx, sillH + 0.035, cz, T * 0.62, 0.07, spanZ);
      xform(lobbyMullions, cx, sillH + winH - 0.035, cz, T * 0.62, 0.07, spanZ);
      xform(lobbyMullions, cx, transomY, cz, 0.14, 0.055, spanZ);
      const bays = Math.max(2, Math.round(span / 1.8));
      for (let i = 1; i < bays; i++) {
        const mz = cz - spanZ / 2 + i * (spanZ / bays);
        xform(lobbyMullions, cx, winCenterY, mz, 0.16, winH, 0.065);
      }
    }
  };

  const sideWinSpan = d - 2 * pierW;
  for (const s of [-1, 1]) {
    const wx = s * (w / 2 - T / 2);
    tbx(g, fm, wx, sillH / 2, 0, T, sillH, d);
    tbx(g, fm, wx, lobbyH - headH / 2, 0, T, headH, d);
    for (const sz of [-1, 1]) {
      tbx(g, fm, wx, winCenterY, sz * (d / 2 - pierW / 2), T, winH, pierW);
    }
    addLobbyWindow(wx, 0, 0, sideWinSpan);
  }

  const backInnerW = w - 2 * T;
  const backWinSpan = w - 2 * pierW;
  const backZ = -d / 2 + T / 2;
  tbx(g, fm, 0, sillH / 2, backZ, backInnerW, sillH, T);
  tbx(g, fm, 0, lobbyH - headH / 2, backZ, backInnerW, headH, T);
  for (const sx of [-1, 1]) {
    const cornerExt = Math.max(0.05, pierW - T);
    tbx(g, fm, sx * (w / 2 - T - cornerExt / 2), winCenterY, backZ, cornerExt, winH, T);
  }
  addLobbyWindow(0, backZ, backWinSpan, 0);

  const frontZ = d / 2 - T / 2;
  const frontSegSpan = segW - T;
  const frontWinSpan = Math.max(0, segW - pierW - jambW);
  for (const s of [-1, 1]) {
    const segCenterX = s * (DW / 2 + frontSegSpan / 2);
    tbx(g, fm, segCenterX, sillH / 2, frontZ, frontSegSpan, sillH, T);
    tbx(g, fm, segCenterX, lobbyH - headH / 2, frontZ, frontSegSpan, headH, T);

    const cornerExt = Math.max(0.05, pierW - T);
    tbx(g, fm, s * (w / 2 - T - cornerExt / 2), winCenterY, frontZ, cornerExt, winH, T);
    tbx(g, fm, s * (DW / 2 + jambW / 2), winCenterY, frontZ, jambW, winH, T);

    if (frontWinSpan > 0.35) {
      const winCenterX = s * (DW / 2 + jambW + frontWinSpan / 2);
      addLobbyWindow(winCenterX, frontZ, frontWinSpan, 0);
    }
  }
  tbx(g, fm, 0, lobbyH - headH / 2, frontZ, DW, headH, T);

  const lobbyGlassInst = flushInstances(g, UNIT_BOX, lGlass, lobbyGlassT, { cast: false });
  if (lobbyGlassInst) lobbyGlassInst.renderOrder = 2;
  flushInstances(g, UNIT_BOX, fm, lobbyMullions, { cast: false });

  // Physical lobby perimeter colliders
  S(minX, maxX, baseY, baseY + lobbyH, minZ, minZ + T, 'wall', false);
  S(minX, minX + T, baseY, baseY + lobbyH, minZ, maxZ, 'wall', false);
  S(maxX - T, maxX, baseY, baseY + lobbyH, minZ, maxZ, 'wall', false);
  S(minX, x - DW / 2, baseY, baseY + lobbyH, maxZ - T, maxZ, 'wall', false);
  S(x + DW / 2, maxX, baseY, baseY + lobbyH, maxZ - T, maxZ, 'wall', false);

  // ---- shaft perimeter colliders (tiered for Art Deco setbacks) -----------
  const addShaftPerimeterColliders = (sx0, sx1, sy0, sy1, sz0, sz1) => {
    S(sx0, sx1, sy0, sy1, sz0, sz0 + T, 'tower_wall', false);
    S(sx0, sx0 + T, sy0, sy1, sz0, sz1, 'tower_wall', false);
    S(sx1 - T, sx1, sy0, sy1, sz0, sz1, 'tower_wall', false);
    S(sx0, sx1, sy0, sy1, sz1 - T, sz1, 'tower_wall', false);
  };

  let topScale = 1.0;
  if (p.a === 'deco') {
    const tiers = getDecoTiers({ lobbyH, h, floorH: m.floorH });
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];
      const tw = w * tier.scale;
      const td = d * tier.scale;
      const tx0 = x - tw / 2, tx1 = x + tw / 2;
      const tz0 = z - td / 2, tz1 = z + td / 2;
      addShaftPerimeterColliders(tx0, tx1, baseY + tier.y0, baseY + tier.y1, tz0, tz1);

      // Walkable setback terrace slab where a tier steps inward
      if (i > 0) {
        const prev = tiers[i - 1];
        const ptw = w * prev.scale;
        const ptd = d * prev.scale;
        S(x - ptw / 2, x + ptw / 2, baseY + tier.y0 - 0.12, baseY + tier.y0 + 0.12,
          z - ptd / 2, z + ptd / 2, 'floor_slab', true);
      }
    }
    if (tiers.length) topScale = tiers[tiers.length - 1].scale;
  } else {
    addShaftPerimeterColliders(minX, maxX, baseY + lobbyH, baseY + h, minZ, maxZ);
  }

  // Lobby ceiling == floor 1's slab (visual + permanent collider).
  tbx(g, marbleMat(), 0, lobbyH, 0, w - 0.32, 0.20, d - 0.32, false);
  S(minX + 0.3, maxX - 0.3, baseY + lobbyH - 0.10, baseY + lobbyH + 0.10,
    minZ + 0.3, maxZ - 0.3, 'floor_slab', true);

  // ---- exterior shaft + roof --------------------------------------------
  const lod = new THREE.Group();
  A.shaft(g, { ...p, w, d, h, lobbyH, floorH: m.floorH }, fm, gm, lod);

  const topW = w * topScale;
  const topD = d * topScale;
  const topMinX = x - topW / 2, topMaxX = x + topW / 2;
  const topMinZ = z - topD / 2, topMaxZ = z + topD / 2;

  tbx(g, fm, 0, h + 0.275, 0, topW + 0.5, 0.55, topD + 0.5);
  S(topMinX, topMaxX, baseY + h, baseY + h + 0.55, topMinZ, topMaxZ, 'skyscraper_roof', true);

  // ---- lobby entrance signage (LOD) -------------------------------------
  neon(lod, p.name, 0, lobbyH - headH * 0.5, d / 2 + 0.08, '#090d14', '#38bdf8', Math.min(w - 2, 9.6), 0.82);

  // ---- roof dressing + crown + mast -------------------------------------
  const dark = plainMat(0x0f172a, { metalness: 0.8, roughness: 0.3 });
  const parapetT = [];
  xform(parapetT, 0, h + 0.5, topD / 2 - 0.15, topW, 1.0, 0.3);
  xform(parapetT, 0, h + 0.5, -topD / 2 + 0.15, topW, 1.0, 0.3);
  xform(parapetT, topW / 2 - 0.15, h + 0.5, 0, 0.3, 1.0, topD);
  xform(parapetT, -topW / 2 + 0.15, h + 0.5, 0, 0.3, 1.0, topD);
  // Roof parapet stays permanent on `g` so rooftop walls never disappear at distance
  flushInstances(g, UNIT_BOX, dark, parapetT, { cast: false });
  tbx(lod, plainMat(0x64748b), -topW / 2 + 2.2, h + 0.7, -topD / 2 + 2.0, 2.2, 1.3, 1.6, false);

  const crownKey = p.crown || (p.heli ? 'helipad' : 'block');
  (CROWNS[crownKey] || CROWNS.block)(g, { ...p, w: topW, d: topD, h, lobbyH }, lod, fm);

  const mast = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.08, 0.12, 10, 6)), dark);
  mast.position.set(topW / 2 - 1.2, h + 5, -topD / 2 + 1.2);
  lod.add(mast);
  const beacon = new THREE.Mesh(tGeo(new THREE.SphereGeometry(0.28, 8, 8)),
    tMat(new THREE.MeshBasicMaterial({ color: 0xef4444 })));
  beacon.position.set(topW / 2 - 1.2, h + 10.2, -topD / 2 + 1.2);
  aviationBeacons.push(beacon);
  lod.add(beacon);

  const liftRing = new THREE.Mesh(tGeo(new THREE.RingGeometry(0.85, 1.15, 20)),
    tMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })));
  liftRing.rotation.x = -Math.PI / 2;
  liftRing.position.set(0, h + 0.58, topD / 2 - 1.8);
  lod.add(liftRing);

  g.add(lod);
  freezeStaticTransforms(g);

  const lodR = 85 + h * 2.0;
  registerBuildingLod(x, z, lod, lodR, lodR * 1.25);

  const roofY = baseY + h + 0.55;
  const rec = {
    group: g, boxes,
    x, z, w, d, h, baseY, roofY, name: p.name, minX, maxX, minZ, maxZ,
    lobbyH, floorH: m.floorH,
    archetype: p.a, interiorKind: A.lobby, crown: crownKey,
    metrics: { ...m, h, lobbyH },
    lobbyPad: { x, y: baseY, z: z - d / 2 + 2.55 },
    roofPad: { x, y: roofY, z: z + topD / 2 - 1.8 },
    floorPads: Array.from({ length: m.floors }, (_, i) => {
      const fy = towerFloorY(baseY, i, { ...m, lobbyH });
      const fScale = p.a === 'deco' ? decoTierScaleAtY(fy - baseY, lobbyH, h, m.floorH) : 1.0;
      return {
        i, y: fy,
        x, z: z - (d * fScale) / 2 + 3.8, cell: i === 0 ? null : `${p.id || p.name}/f${String(i).padStart(2, '0')}`
      };
    }),
    interiorLoaded: false, interiorGroup: null, interiorBoxes: [],
    interiorCache: null, interiorSpecs: null
  };
  skyscrapers.push(rec);
  enterableZones.push({
    minX: minX + 0.3, maxX: maxX - 0.3, minZ: minZ + 0.3, maxZ: maxZ - 0.2,
    name: `${p.name} LOBBY`
  });
  mapShapes.push({ x, z, w, d, color: '#0284c7', border: '#38bdf8', enterable: true });
  return rec;
}

/** Lobby interior maker — worldStream calls this through adoptSkyscraperInteriors. */
export function makeTowerLobby(sk, group) {
  // Guard: interior math reads sk.lobbyH directly; never let it be undefined (NaN colliders = invisible walls).
  if (!Number.isFinite(sk.lobbyH)) sk.lobbyH = (sk.metrics && sk.metrics.lobbyH) || TOWER_MIN_LOBBY_H;
  if (!Number.isFinite(sk.floorH)) sk.floorH = (sk.metrics && sk.metrics.floorH) || TOWER_DEFAULT_FLOOR_H;
  const maker = INTERIORS[sk.interiorKind] || INTERIORS.corporate;
  return maker(sk, group);
}

// -----------------------------------------------------------------------------
// BACK-COMPAT ENTRY POINTS (Studio and any external caller)
// -----------------------------------------------------------------------------
export function buildSkyscraperBase(o) {
  const heli = o.hasHelipad !== undefined ? o.hasHelipad : (o.heli !== undefined ? o.heli : true);
  return buildTower({
    a: 'glass', w: 28.0, d: 28.0, floors: 12, glassHex: 0x0ea5e9, frameHex: 0x1e293b,
    name: 'AURA TOWER', ...o, heli, crown: o.crown || (heli ? 'helipad' : 'block')
  });
}
export function buildSkyscraper(o) { return buildSkyscraperBase(o); }

/** Roof kit only. Every archetype builds its own; kept for external calls. */
export function embellishTower({ x, z, w = 28.0, d = 28.0, h = 44, glassHex = 0x0ea5e9, hasHelipad = true }) {
  const g = new THREE.Group();
  g.position.set(x, 0.18, z);
  g.userData.studioName = 'Tower roof kit';
  worldRoot.add(g);
  const lod = new THREE.Group();
  g.add(lod);
  const dark = plainMat(0x0f172a, { metalness: 0.8, roughness: 0.3 });
  const parapetT = [];
  xform(parapetT, 0, h + 0.5, d / 2 - 0.15, w, 1.0, 0.3);
  xform(parapetT, 0, h + 0.5, -d / 2 + 0.15, w, 1.0, 0.3);
  xform(parapetT, w / 2 - 0.15, h + 0.5, 0, 0.3, 1.0, d);
  xform(parapetT, -w / 2 + 0.15, h + 0.5, 0, 0.3, 1.0, d);
  flushInstances(g, UNIT_BOX, dark, parapetT, { cast: false });
  (hasHelipad ? CROWNS.helipad : CROWNS.block)(g, { w, d, h, glassHex }, lod, frameMat(0x1e293b));
  freezeStaticTransforms(g);
  return g;
}

// -----------------------------------------------------------------------------
// TEARDOWN
// -----------------------------------------------------------------------------
export function disposeTowerInteriors() {
  for (const sk of skyscrapers) {
    if (sk.interiorCache && sk.interiorCache.parent) sk.interiorCache.parent.remove(sk.interiorCache);
    if (sk.interiorGroup && sk.interiorGroup.parent) sk.interiorGroup.parent.remove(sk.interiorGroup);
    sk.interiorCache = null; sk.interiorGroup = null;
    sk.interiorBoxes = []; sk.interiorSpecs = null; sk.interiorLoaded = false;
  }
}
/** Per-rebuild. UNIT_BOX belongs to the kit — never disposed here. */
export function resetTowerSystem() {
  matCache.clear();
  decoTierCache.clear();
  cachedLeafMat = null;
  for (const g of towerGeos) g.dispose();
  for (const m of towerMats) {
    if (m.map && m.map.isCanvasTexture) m.map.dispose();
    m.dispose();
  }
  towerGeos.length = 0; towerMats.length = 0;
}

export const TOWER_BUILDERS = { tower: buildTower };
export default TOWER_BUILDERS;