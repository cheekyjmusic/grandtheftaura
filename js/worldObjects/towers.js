// =============================================================================
// worldObjects/towers.js — DATA-DRIVEN SKYSCRAPERS
//
//   • glass, ribbon, pilaster, deco, slab and brutalist facades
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
import { TOWER_DEFAULT_FLOOR_H, TOWER_MIN_LOBBY_H } from '../worldPlan.js';
import {
  aviationBeacons, enterableZones, mapShapes, registerBuildingLod, skyscrapers
} from '../state.js';
import { makeMat, sunLight, worldRoot } from '../engine.js';
import { airUniforms } from '../renderDistance.js';
import { addMaterialEffect } from '../gpu.js';
import { architecturalGlass } from '../gpuWorld/glass.js';
import { skyline, GRID, CELL, NEIGHBORS } from '../towerReflections.js';
import {
  UNIT_BOX, addSolidBox, batchStaticGroup, flushInstances, footprintClear, geo, makeBox, xform
} from '../worldkit.js';
import { neon } from './shell.js';
import { plankMaterial } from './planks.js';
import { registerSeller } from '../worldSystems/interceptor.js';
import { shrubMesh } from './trees.js';
import { applyWallDetail } from '../wallDetail.js';

export const TOWER_WALL_T = 0.48;
export const TOWER_DOOR_W = 4.6;
export { TOWER_DEFAULT_FLOOR_H, TOWER_MIN_LOBBY_H };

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

// [PATCHED: tower-realism-v2-materials]
let glassUvTex = null;
let unitPlaneGeo = null;

function getGlassUvTex() {
  if (!glassUvTex) {
    const data = new Uint8Array([255, 255, 255, 255]);
    glassUvTex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    glassUvTex.needsUpdate = true;
    glassUvTex.userData.shared = true;
  }
  return glassUvTex;
}

function getUnitPlane() {
  if (!unitPlaneGeo) {
    unitPlaneGeo = tGeo(new THREE.PlaneGeometry(1, 1));
  }
  return unitPlaneGeo;
}

/**
 * 4-sided outward-facing curtain-wall tube (16 verts, 8 tris, zero top/bottom cap waste).
 * UVs are encoded in exact (bayIndex, floorIndex) coordinates matching mullions & towerBands.
 */
function createCurtainWallTubeGeo(w, h, d, floorH, baysX, baysZ) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const floors = Math.max(0.5, h / Math.max(0.5, floorH));

  const positions = [
    // +Z (South / Front)
    -hw, -hh,  hd,   hw, -hh,  hd,   hw,  hh,  hd,  -hw,  hh,  hd,
    // -Z (North / Back)
     hw, -hh, -hd,  -hw, -hh, -hd,  -hw,  hh, -hd,   hw,  hh, -hd,
    // +X (East / Right)
     hw, -hh,  hd,   hw, -hh, -hd,   hw,  hh, -hd,   hw,  hh,  hd,
    // -X (West / Left)
    -hw, -hh, -hd,  -hw, -hh,  hd,  -hw,  hh,  hd,  -hw,  hh, -hd
  ];
  const normals = [
     0, 0,  1,   0, 0,  1,   0, 0,  1,   0, 0,  1,
     0, 0, -1,   0, 0, -1,   0, 0, -1,   0, 0, -1,
     1, 0,  0,   1, 0,  0,   1, 0,  0,   1, 0,  0,
    -1, 0,  0,  -1, 0,  0,  -1, 0,  0,  -1, 0,  0
  ];
  const uvs = [
    0, 0,  baysX, 0,  baysX, floors,  0, floors,
    0, 0,  baysX, 0,  baysX, floors,  0, floors,
    0, 0,  baysZ, 0,  baysZ, floors,  0, floors,
    0, 0,  baysZ, 0,  baysZ, floors,  0, floors
  ];
  const indices = [
     0,  1,  2,   0,  2,  3,
     4,  5,  6,   4,  6,  7,
     8,  9, 10,   8, 10, 11,
    12, 13, 14,  12, 14, 15
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.userData.curtain = { baysX, baysZ, floors };
  geo.computeBoundingSphere();
  return tGeo(geo);
}

/** Instanced outward-facing single-plane window panes (6x fewer tris than UNIT_BOX). */
function addPlaneInstances(parent, mat, list) {
  if (!list || !list.length) return null;
  const inst = new THREE.InstancedMesh(getUnitPlane(), mat, list.length);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const mat4 = new THREE.Matrix4();
  const yAxis = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    pos.set(it.x, it.y, it.z);
    quat.setFromAxisAngle(yAxis, it.rotY || 0);
    scl.set(it.w, it.h, 1);
    mat4.compose(pos, quat, scl);
    inst.setMatrixAt(i, mat4);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.computeBoundingSphere();
  parent.add(inst);
  return inst;
}

// [PATCHED: tower-walldetail-v1-frame]
function frameMat(hex) {
  const k = 'f' + hex;
  if (!matCache.has(k)) {
    const m = makeMat(hex, {
      texType: 'brushedsteel', repeatX: 4, repeatY: 12, metalness: 0.72, roughness: 0.36, flatShading: false
    });
    applyWallDetail(m, {
      kind: 'brushedsteel', grime: 0.24, bump: 0.38,
      pattern: 2, panelX: 2.0, panelY: 1.775, panelStrength: 0.34
    });
    matCache.set(k, tMat(m));
  }
  return matCache.get(k);
}

function glassMat(hex) {
  const k = 'g' + hex;
  if (!matCache.has(k)) matCache.set(k, tMat(makeMat(hex, {
    metalness: 0.78,
    roughness: 0.12,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.8,
    flatShading: false
  })));
  return matCache.get(k);
}

/**
 * Architectural glazing shader (2 shared compiled programs across the entire city):
 *  - mode 0 (curtainWall): opaque FrontSide, 3D parallax interior offices + blinds + spandrels + mullions.
 *  - mode 1 (pane):        opaque FrontSide, 3D parallax interior offices per individual window pane.
 *  - mode 2 (lobby):       transparent DoubleSide, genuinely see-through ground-floor glazing.
 *  - mode 3 (fin):         opaque FrontSide, sleek sky-reflective structural glass (for roof fins/sails).
 * Reflections use the shared sky radiance (day / sunset / night) and directionalLights[0].
 */
function createArchitecturalGlassMat(cacheKey, {
  tintHex = 0x0ea5e9,
  baseAlpha = 0.22,
  reflectStrength = 0.90,
  paneShimmer = 1.0,
  mode = 0,
  transparent = false
} = {}) {
  if (matCache.has(cacheKey)) return matCache.get(cacheKey);

  const deepTint = new THREE.Color(tintHex || 0x0ea5e9).lerp(new THREE.Color(0x0b1626), transparent ? 0.32 : 0.56);
  const mat = new THREE.MeshStandardMaterial({
    color: deepTint,
    map: getGlassUvTex(),
    roughness: 0.10,
    metalness: 0.10,
    transparent,
    opacity: transparent ? baseAlpha : 1.0,
    depthWrite: !transparent,
    side: transparent ? THREE.DoubleSide : THREE.FrontSide
  });

  mat.userData.buildingWindow = mode !== 3;
  addMaterialEffect(mat, node => architecturalGlass(node, mode, baseAlpha, reflectStrength,
    paneShimmer, airUniforms, sunLight), 'tower:' + [mode,baseAlpha,reflectStrength,paneShimmer]);
  mat.customProgramCacheKey = () => (transparent ? 'aura-arch-glass-v2-lobby' : 'aura-arch-glass-v2-opaque');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTowers = { value: skyline };
    shader.uniforms.uMode = { value: mode };
    shader.uniforms.uBaseAlpha = { value: baseAlpha };
    shader.uniforms.uReflectStrength = { value: reflectStrength };
    shader.uniforms.uPaneShimmer = { value: paneShimmer };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGlassPosW;
        varying vec3 vGlassNormW;
        varying vec3 vGlassToCam;
        varying vec2 vGlassUv;
        varying float vTowerSeed;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 gw4 = vec4(transformed, 1.0);
        vec3 gn3 = objectNormal;
        #ifdef USE_INSTANCING
          gw4 = instanceMatrix * gw4;
          gn3 = mat3(instanceMatrix) * gn3;
        #endif
        gw4 = modelMatrix * gw4;
        vGlassPosW = gw4.xyz;
        vGlassNormW = normalize(mat3(modelMatrix) * gn3);
        vGlassToCam = cameraPosition - gw4.xyz;
        vGlassUv = uv;
        vec3 tOrg = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vTowerSeed = fract(sin(dot(floor(tOrg.xz * 0.09), vec2(12.9898, 78.233))) * 43758.5453);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uMode;
        uniform highp sampler2D uTowers;
        uniform float uBaseAlpha;
        uniform float uReflectStrength;
        uniform float uPaneShimmer;
        varying vec3 vGlassPosW;
        varying vec3 vGlassNormW;
        varying vec3 vGlassToCam;
        varying vec2 vGlassUv;
        varying float vTowerSeed;`)
      .replace('#include <opaque_fragment>', `
        vec3 N_f = normalize(vGlassNormW) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 B_ref = abs(N_f.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
        vec3 T_f = normalize(cross(B_ref, N_f));
        vec3 B_f = normalize(cross(N_f, T_f));

        vec3 V_g = normalize(vGlassToCam);
        float camDist = length(vGlassToCam);
        float nearAa = clamp(camDist * 0.0022, 0.006, 0.055);
        float detailFade = 1.0 - smoothstep(140.0, 360.0, camDist);

        // Tangent-aligned per-pane reflection warp (subtle oil-canning of real glass panels)
        vec3 N_pane = N_f;
        if (uPaneShimmer > 0.01) {
          vec2 pId = uMode < 0.5
            ? floor(vGlassUv)
            : floor(vec2((vGlassPosW.x + vGlassPosW.z) * 0.34, vGlassPosW.y * 0.28));
          vec2 j = (fract(sin(pId * vec2(127.1, 311.7) + vTowerSeed * 17.3) * 43758.5453) - 0.5)
                 * (0.012 * uPaneShimmer);
          N_pane = normalize(N_f + T_f * j.x + B_f * (j.y * 0.62));
        }

        float ndotv = clamp(abs(dot(N_pane, V_g)), 0.0, 1.0);
        float coating = uMode < 1.5 ? 0.52 : 0.19;
        float fresnel = coating + (1.0 - coating) * pow(1.0 - ndotv, 4.0);

        vec3 R_g = reflect(-V_g, N_pane);
        float upMask = smoothstep(-0.04, 0.04, R_g.y);

        vec3 fogC = uAirColor;
        float warmth = clamp((fogC.r - fogC.b) * 2.4, 0.0, 1.0);
        float nightFactor = 1.0 - uAirDay;
        vec3 upperRefl = skyRadiance(R_g);
        float cloud = smoothstep(0.22, 0.86, sin(R_g.x * 4.2 + R_g.z * 3.1) * cos(R_g.z * 4.9 - R_g.x * 2.3) * 0.5 + 0.5);
        vec3 cloudCol = uAirHaze * 0.65 + uAirGlow * 0.28;
        upperRefl = mix(upperRefl, cloudCol, cloud * 0.20 * smoothstep(0.02, 0.35, R_g.y));

        vec3 ground = mix(vec3(0.022, 0.028, 0.044), fogC * 0.34, smoothstep(-0.38, 0.0, R_g.y));
        vec3 envRefl = mix(ground, upperRefl, upMask);

        // Same local reflection grid as the WebGPU path in gpuWorld/glass.js.
        ivec2 cell = ivec2(floor(vGlassPosW.xz / ${CELL}.0)) + ivec2(${GRID/2});
        vec3 inv = 1.0 / mix(R_g, vec3(.00001), lessThan(abs(R_g), vec3(.00001)));
        float nearest = 320.0;
        vec3 face = vec3(0.);
        for (int i = 0; i < ${NEIGHBORS}; i++) {
          vec4 box = texelFetch(uTowers, ivec2(cell.x * ${NEIGHBORS} + i, cell.y), 0);
          if (box.w == 0.) break;
          vec2 size = vec2(floor(box.w / 4096.), mod(box.w,4096.)) / 16.;
          vec3 a = (vec3(box.x - size.x, 0., box.y - size.y) - vGlassPosW) * inv;
          vec3 b = (vec3(box.x + size.x, box.z, box.y + size.y) - vGlassPosW) * inv;
          vec3 lo = min(a,b), hi = max(a,b);
          float d = max(max(lo.x,lo.z),lo.y);
          if (d > 1. && d < nearest && d < min(min(hi.x,hi.z),hi.y)) {
            nearest = d;
            face = step(vec3(d),lo);
          }
        }
        float cover = 1. - smoothstep(200.,320.,nearest);
        if (cover > 0.) {
          vec3 hit = vGlassPosW + R_g * nearest;
          vec2 bay = vec2(hit.x + hit.z, hit.y) / vec2(2.7,4.8);
          float paneMask = step(.12,fract(bay.x)) * step(.27,fract(bay.y)) * (1. - face.y);
          float lit = step(.72,fract(dot(floor(bay),vec2(.618,.373))));
          float shade = dot(face,vec3(.16,.36,.27)) * (1. - .43 * paneMask);
          vec3 facade = fogC * shade + vec3(.46,.32,.17) * (paneMask * lit * nightFactor);
          envRefl = mix(envRefl,facade,cover);
        }
        envRefl *= clamp(vec3(.48) + sqrt(diffuseColor.rgb) * 1.35, vec3(.48), vec3(1.));

        // Real-sun specular highlight evaluated in view space
        vec3 R_v = normalize((viewMatrix * vec4(R_g, 0.0)).xyz);
        vec3 sunCol = vec3(1.0, 0.90, 0.74);
        vec3 sunDirV = normalize((viewMatrix * vec4(0.44, 0.66, -0.61, 0.0)).xyz);
        #if NUM_DIR_LIGHTS > 0
          sunDirV = normalize(directionalLights[0].direction);
          sunCol = clamp(directionalLights[0].color, vec3(0.0), vec3(2.2));
        #endif
        float sunAlign = max(dot(R_v, sunDirV), 0.0) * (1. - cover);
        float sunSpec = pow(max(sunAlign, 0.0001), 180.0) * 1.15 + pow(max(sunAlign, 0.0001), 22.0) * 0.16;

        if (uMode > 1.5 && uMode < 2.5) {
          // Mode 2: See-through lobby glazing (transparent DoubleSide)
          float sideScale = gl_FrontFacing ? 1.0 : 0.20;
          float reflWeight = clamp(fresnel * uReflectStrength * sideScale, 0.04, 0.88);
          vec3 glassBody = diffuseColor.rgb * (gl_FrontFacing ? 0.55 : 0.30);
          vec3 finalLobby = mix(glassBody, envRefl, reflWeight) + sunCol * (sunSpec * 0.75 * sideScale);
          float baseA = gl_FrontFacing ? uBaseAlpha : (uBaseAlpha * 0.52);
          float finalAlpha = clamp(baseA + reflWeight * 0.58 + sunSpec * 0.42 * sideScale, 0.11, 0.90);
          gl_FragColor = vec4(finalLobby, finalAlpha);
        } else if (uMode >= 2.5) {
          // Mode 3: Opaque reflective structural glass fin (no interior rooms)
          float reflWeight = clamp(fresnel * 0.85 + 0.16, 0.18, 0.92);
          vec3 finCol = mix(diffuseColor.rgb * 0.52, envRefl, reflWeight) + sunCol * (sunSpec * 0.90);
          gl_FragColor = vec4(finCol, 1.0);
        } else {
          // Modes 0 (curtainWall) & 1 (pane): Opaque 3D parallax interior-mapped offices
          bool isCurtain = uMode < 0.5;
          float fuvX = isCurtain ? fract(vGlassUv.x) : clamp(vGlassUv.x, 0.0, 1.0);
          float fuvY = isCurtain ? fract(vGlassUv.y) : clamp(vGlassUv.y, 0.0, 1.0);

          vec2 roomCell = isCurtain
            ? vec2(floor(vGlassUv.x * 0.5), floor(vGlassUv.y))
            : floor(vec2((vGlassPosW.x + vGlassPosW.z) * 0.34, vGlassPosW.y * 0.28));

          float p_x = isCurtain ? fract(vGlassUv.x * 0.5) : fuvX;
          float p_y = isCurtain ? clamp((fuvY - 0.24) / 0.67, 0.0, 1.0) : fuvY;
          float roomDepth = isCurtain ? 1.05 : 0.85;

          vec3 rayIn = vec3(dot(-V_g, T_f), dot(-V_g, B_f), dot(-V_g, N_f));
          float rz = max(-rayIn.z, 0.001);
          float tx = rayIn.x > 0.0005 ? (1.0 - p_x) / rayIn.x : (rayIn.x < -0.0005 ? -p_x / rayIn.x : 1e5);
          float ty = rayIn.y > 0.0005 ? (1.0 - p_y) / rayIn.y : (rayIn.y < -0.0005 ? -p_y / rayIn.y : 1e5);
          float tz = roomDepth / rz;
          float tMin = min(tz, min(tx, ty));
          vec2 hitXY = vec2(p_x, p_y) + rayIn.xy * tMin;
          float hitZ = clamp((rz * tMin) / roomDepth, 0.0, 1.0);

          // Per-room + per-floor occupancy & lighting palette
          float r1 = fract(sin(dot(roomCell + vTowerSeed * 19.3, vec2(127.1, 311.7))) * 43758.5453);
          float r2 = fract(sin(dot(roomCell + vTowerSeed * 7.7 + 4.2, vec2(269.5, 183.3))) * 43758.5453);
          float rFloor = fract(sin(dot(vec2(roomCell.y, vTowerSeed * 13.1), vec2(41.7, 93.1))) * 43758.5453);

          float litProb = mix(0.28, 0.56, max(nightFactor, warmth * 0.55));
          float floorBias = rFloor > 0.62 ? 0.24 : (rFloor < 0.22 ? -0.18 : 0.0);
          float thr = clamp(1.0 - (litProb + floorBias), 0.08, 0.92);
          float isLit = smoothstep(thr - 0.05, thr + 0.05, r1);
          float lightLevel = mix(0.06, mix(0.45, 1.0, r2), isLit);

          vec3 warmLight = vec3(1.00, 0.72, 0.38);
          vec3 coolLight = vec3(0.76, 0.88, 1.00);
          vec3 lightColor = mix(warmLight, coolLight, smoothstep(0.35, 0.78, fract(r2 * 3.7)));

          vec3 roomCol = vec3(0.025, 0.032, 0.044);
          if (ty <= tz && ty <= tx) {
            if (rayIn.y > 0.0) {
              float fixture = (1.0 - smoothstep(0.20, 0.24, abs(hitXY.x - 0.5)))
                            * (1.0 - smoothstep(0.14, 0.19, abs(hitZ - 0.48)));
              roomCol = vec3(0.11, 0.12, 0.14) * lightLevel + lightColor * fixture * isLit * 0.92;
            } else {
              vec3 floorBase = mix(vec3(0.04, 0.035, 0.032), vec3(0.03, 0.04, 0.055), step(0.5, r2));
              roomCol = floorBase * mix(0.95, 0.45, hitZ) * (0.40 + lightLevel * 1.10);
            }
          } else if (tx <= tz) {
            roomCol = vec3(0.10, 0.098, 0.095) * mix(0.85, 0.42, hitZ) * (0.32 + lightLevel * 0.85);
          } else {
            float furniture = step(hitXY.y, 0.26 + 0.10 * fract(r1 * 5.3))
                            * step(0.12, hitXY.x) * step(hitXY.x, 0.88);
            vec3 wallBase = mix(vec3(0.09, 0.095, 0.105), vec3(0.11, 0.10, 0.088), fract(r2 * 2.3));
            roomCol = mix(wallBase, wallBase * 0.36, furniture * 0.72);
            float wash = 0.55 + 0.45 * smoothstep(0.15, 0.95, hitXY.y);
            roomCol *= wash * (0.28 + lightLevel * 1.05);
          }

          roomCol *= mix(vec3(0.76, 0.83, 0.92), lightColor, 0.65 * isLit);
          float intVis = mix(0.56, 1.24, max(nightFactor, warmth * 0.68));
          roomCol *= intVis;

          // Randomized interior roller shades / Venetian blinds
          float blindDrop = r2 > 0.32 ? mix(0.16, 0.74, fract(r1 * 7.13)) : 0.0;
          float inBlind = smoothstep(1.0 - blindDrop - 0.015, 1.0 - blindDrop + 0.015, p_y);
          float slats = 0.84 + 0.16 * sin(p_y * 120.0) * detailFade;
          vec3 blindCol = mix(vec3(0.09, 0.10, 0.12), vec3(0.30, 0.26, 0.22) * (0.35 + lightLevel * 0.75), isLit * 0.65 + 0.22);
          roomCol = mix(roomCol, blindCol * slats, inBlind * 0.80);

          // Architectural glass tint filter over interior room
          vec3 tintFilter = clamp(diffuseColor.rgb * 1.95 + vec3(0.24), vec3(0.32), vec3(1.0));
          roomCol *= tintFilter;

          float reflWeight = clamp(fresnel * uReflectStrength, 0.12, 0.88);
          reflWeight *= mix(1.0, 0.54, isLit * max(nightFactor, warmth * 0.45));
          vec3 finalGlass = mix(roomCol, envRefl, reflWeight) + sunCol * (sunSpec * 0.82);

          if (isCurtain) {
            // Solid dark shadow-box spandrel glass hiding slab edges
            float loSp = 1.0 - smoothstep(0.22 - nearAa * 0.5, 0.24 + nearAa * 0.5, fuvY);
            float hiSp = smoothstep(0.90 - nearAa * 0.5, 0.92 + nearAa * 0.5, fuvY);
            float spandrelMask = clamp(loSp + hiSp, 0.0, 1.0);
            vec3 spandrelCol = diffuseColor.rgb * 0.22 + vec3(0.014, 0.018, 0.028);
            float spRefl = clamp(fresnel * 0.92 + 0.18, 0.20, 0.90);
            vec3 spandrelFinal = mix(spandrelCol, envRefl * 0.78, spRefl * 0.72) + sunCol * (sunSpec * 0.62);
            finalGlass = mix(finalGlass, spandrelFinal, spandrelMask);

            // Distance-smoothed vertical mullions & horizontal transom bars
            float mW = max(0.030, nearAa * 0.65);
            float vertMul = 1.0 - smoothstep(mW * 0.7, mW * 1.3, min(fuvX, 1.0 - fuvX));
            float hTrans = 1.0 - smoothstep(mW * 0.45, mW * 1.05, min(abs(fuvY - 0.235), abs(fuvY - 0.91)));
            float mulMask = clamp(max(vertMul, hTrans), 0.0, 1.0) * (1.0 - smoothstep(220.0, 480.0, camDist) * 0.5);
            vec3 mulCol = mix(vec3(0.06, 0.075, 0.095), envRefl * 0.48, 0.35);
            finalGlass = mix(finalGlass, mulCol, mulMask);
          } else {
            // Subtle recessed reveal shadow around individual slab/brutalist window panes
            float frameDist = min(min(p_x, 1.0 - p_x), min(p_y, 1.0 - p_y));
            float edgeAO = mix(0.56, 1.0, smoothstep(0.0, 0.09, frameDist));
            finalGlass *= edgeAO;
          }
          gl_FragColor = vec4(finalGlass, 1.0);
        }`);
  };

  matCache.set(cacheKey, tMat(mat));
  return mat;
}

const upperGlassMat = (hex, variant = 'curtain') => createArchitecturalGlassMat(
  'ug2_' + variant + '_' + hex,
  {
    tintHex: hex || 0x0ea5e9,
    baseAlpha: 1.0,
    reflectStrength: variant === 'curtain' ? 0.90 : 0.84,
    paneShimmer: variant === 'curtain' ? 1.0 : 0.75,
    mode: variant === 'curtain' ? 0 : 1,
    transparent: false
  }
);

const finGlassMat = (hex) => createArchitecturalGlassMat('fg2_' + hex, {
  tintHex: hex || 0x38bdf8,
  baseAlpha: 1.0,
  reflectStrength: 0.92,
  paneShimmer: 0.35,
  mode: 3,
  transparent: false
});

const lobbyGlassMat = (hex) => createArchitecturalGlassMat('lg2_' + hex, {
  tintHex: hex || 0x38bdf8,
  baseAlpha: 0.18,
  reflectStrength: 0.86,
  paneShimmer: 0.40,
  mode: 2,
  transparent: true
});

const interiorGlassMat = () => createArchitecturalGlassMat('ig2_clear', {
  tintHex: 0xbae6fd,
  baseAlpha: 0.18,
  reflectStrength: 0.45,
  paneShimmer: 0.0,
  mode: 2,
  transparent: true
});

// [PATCHED: tower-walldetail-v1-plain]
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
    if (opts.wd) k += '|wd:' + JSON.stringify(opts.wd);
  }
  if (!matCache.has(k)) {
    const cleanOpts = opts && opts.wd ? { ...opts } : (opts || {});
    if (cleanOpts.wd) delete cleanOpts.wd;
    const mat = makeMat(hex, cleanOpts);
    if (opts && opts.wd) applyWallDetail(mat, opts.wd);
    matCache.set(k, tMat(mat));
  }
  return matCache.get(k);
}

const marbleMat = () => plainMat(0xf8fafc, {
  texType: 'marble', repeatX: 6, repeatY: 6, roughness: 0.18, clearcoat: 0.85, flatShading: false,
  wd: { kind: 'marble', grime: 0.04, horizVar: 0.36, pattern: 1, panelX: 1.8, panelY: 1.8, panelStrength: 0.22 }
});

const tbx = (p, m, x, y, z, sx, sy, sz, cast = true) =>
  makeBox(p, sx, sy, sz, x, y, z, m, { cast, recv: true });

/** Repeated horizontal bands as ONE instanced draw call. */
function towerBands(parent, m, w, d, y0, y1, step, thick = 0.26, grow = 0.16) {
  const n = Math.max(0, Math.floor((y1 - y0) / step) + 1);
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
// [PATCHED: tower-realism-v2-arch]
// [PATCHED: tower-walldetail-v1-ext]
const darkTrimMat = () => plainMat(0x1f2937, {
  texType: 'brushedsteel', repeatX: 3, repeatY: 6, metalness: 0.58, roughness: 0.44, flatShading: false,
  wd: { kind: 'metal', grime: 0.22, bump: 0.32 }
});
const roofDeckMat = () => plainMat(0x475569, {
  texType: 'concrete', repeatX: 8, repeatY: 8, roughness: 0.92, metalness: 0.05,
  wd: { kind: 'concrete', grime: 0.34, horizVar: 0.52, pattern: 2, panelX: 3.0, panelY: 3.0, panelStrength: 0.42 }
});
const louverMat = () => plainMat(0x283241, {
  texType: 'siding', repeatX: 8, repeatY: 3, metalness: 0.54, roughness: 0.50,
  wd: { kind: 'louver', grime: 0.30, pattern: 3, panelX: 2.2, panelY: 1.0, panelStrength: 0.72, bump: 0.30 }
});
const warmLightStripMat = () => plainMat(0xfef3c7, {
  emissive: 0xfbbf24, emissiveIntensity: 0.72
});

function mutedAccentMat(hex) {
  const c = new THREE.Color(hex || 0x38bdf8).lerp(new THREE.Color(0xbae6fd), 0.30);
  return plainMat(c.getHex(), {
    emissive: c.getHex(), emissiveIntensity: 0.55, roughness: 0.35
  });
}

/** Ground-level cantilevered entrance canopy + base podium cornice. */
function addGroundPodium(g, lod, p, w, d, lobbyH, headH, fm) {
  const dark = darkTrimMat();
  const steel = plainMat(0xcbd5e1, { texType: 'brushedsteel', metalness: 0.78, roughness: 0.28, flatShading: false });
  const canopyW = Math.min(w - 2.4, TOWER_DOOR_W + 3.2);
  const canopyD = 2.5;
  const canopyY = Math.min(4.35, lobbyH - headH - 0.14);
  const canopyZ = d / 2 + canopyD * 0.5;

  // Heavy podium cornice collar separating lobby base from upper tower shaft
  tbx(g, fm, 0, lobbyH + 0.06, 0, w + 0.44, 0.44, d + 0.44, false);
  tbx(g, dark, 0, lobbyH - 0.18, 0, w + 0.24, 0.10, d + 0.24, false);

  // Cantilevered steel entrance canopy + recessed warm under-glow
  tbx(g, dark, 0, canopyY, canopyZ, canopyW, 0.22, canopyD, true);
  tbx(lod, steel, 0, canopyY + 0.12, canopyZ, canopyW + 0.10, 0.05, canopyD + 0.08, false);
  tbx(lod, warmLightStripMat(), 0, canopyY - 0.12, canopyZ - 0.15, canopyW - 0.8, 0.04, canopyD * 0.55, false);

  // Slender steel canopy tie-rods anchoring back into the facade lintel
  const rodGeo = tGeo(new THREE.CylinderGeometry(0.035, 0.035, 2.55, 6));
  for (const sx of [-1, 1]) {
    const rod = new THREE.Mesh(rodGeo, steel);
    rod.position.set(sx * (canopyW * 0.42), canopyY + 0.46, d / 2 + canopyD * 0.44);
    rod.rotation.x = 1.18;
    lod.add(rod);
  }
}

/** Tapered communication mast with cross-arm collars and blinking beacon. */
function addMastAssembly(parent, lod, xPos, yBase, zPos, height, steel) {
  const mast = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.06, 0.18, height, 8)), steel);
  mast.position.set(xPos, yBase + height * 0.5, zPos);
  parent.add(mast);

  const armT = [];
  for (const frac of [0.42, 0.72]) {
    const ay = yBase + height * frac;
    const armLen = 1.6 - frac * 0.7;
    xform(armT, xPos, ay, zPos, armLen, 0.08, 0.08);
    xform(armT, xPos, ay, zPos, 0.08, 0.08, armLen);
  }
  flushInstances(lod, UNIT_BOX, steel, armT, { cast: false });

  const beacon = new THREE.Mesh(tGeo(new THREE.SphereGeometry(0.28, 8, 8)),
    tMat(new THREE.MeshBasicMaterial({ color: 0xef4444 })));
  beacon.position.set(xPos, yBase + height + 0.22, zPos);
  aviationBeacons.push(beacon);
  lod.add(beacon);
}

/** Rooftop membrane, metal parapet coping, stairwell bulkhead, and instanced HVAC units. */
function addRooftopEquipment(g, lod, topW, topD, h, fm, avoidCenterRad = 0, round = false) {
  const dark = darkTrimMat();
  const deck = roofDeckMat();
  const hvacMat = plainMat(0x94a3b8, {
    texType: 'brushedsteel', repeatX: 2, repeatY: 2, metalness: 0.48, roughness: 0.52,
    wd: { kind: 'metal', grime: 0.26, pattern: 2, panelX: 1.2, panelY: 1.0, panelStrength: 0.30 }
  });
  const ventMat = plainMat(0x334155, {
    metalness: 0.65, roughness: 0.42,
    wd: { kind: 'louver', grime: 0.20, pattern: 3, panelX: 1.0, panelY: 1.0, panelStrength: 0.55 }
  });

  // Keep the cylindrical silhouette all the way to the parapet. A rectangular
  // deck, corner chillers and a corner stair bulkhead would hang in midair.
  if (round) {
    const radius = Math.min(topW, topD) / 2;
    const drum = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(radius, radius, .64, 48, 1, true)), dark);
    drum.position.y = h + .84;
    const coping = new THREE.Mesh(tGeo(new THREE.TorusGeometry(radius, .14, 6, 48)), fm);
    coping.rotation.x = Math.PI / 2;
    coping.position.y = h + 1.16;
    g.add(drum, coping);
    return;
  }

  // Gravel/membrane roof surface slightly proud of roof slab to avoid z-fighting
  tbx(g, deck, 0, h + 0.565, 0, Math.max(1.0, topW - 0.65), 0.03, Math.max(1.0, topD - 0.65), false);

  // Parapet walls + brushed metal coping cap (permanent on g for skyline silhouettes)
  const parapetT = [];
  const copingT = [];
  xform(parapetT, 0, h + 0.54,  topD / 2 - 0.16, topW, 1.08, 0.32);
  xform(parapetT, 0, h + 0.54, -topD / 2 + 0.16, topW, 1.08, 0.32);
  xform(parapetT,  topW / 2 - 0.16, h + 0.54, 0, 0.32, 1.08, topD);
  xform(parapetT, -topW / 2 + 0.16, h + 0.54, 0, 0.32, 1.08, topD);

  xform(copingT, 0, h + 1.12,  topD / 2 - 0.16, topW + 0.16, 0.12, 0.46);
  xform(copingT, 0, h + 1.12, -topD / 2 + 0.16, topW + 0.16, 0.12, 0.46);
  xform(copingT,  topW / 2 - 0.16, h + 1.12, 0, 0.46, 0.12, topD + 0.16);
  xform(copingT, -topW / 2 + 0.16, h + 1.12, 0, 0.46, 0.12, topD + 0.16);

  flushInstances(g, UNIT_BOX, dark, parapetT, { cast: false });
  flushInstances(g, UNIT_BOX, fm, copingT, { cast: false });

  // Stairwell bulkhead + roof access door (tucked in back-left corner)
  const bhX = -topW / 2 + 2.5;
  const bhZ = -topD / 2 + 2.3;
  if (Math.hypot(bhX, bhZ) > avoidCenterRad + 1.6 && topW > 10 && topD > 10) {
    tbx(g, deck, bhX, h + 1.75, bhZ, 2.8, 2.4, 2.6, false);
    tbx(lod, dark, bhX, h + 2.98, bhZ, 3.0, 0.14, 2.8, false);
    tbx(lod, ventMat, bhX + 1.42, h + 1.55, bhZ, 0.08, 2.0, 0.95, false);
  }

  // Instanced HVAC chiller units along rear/side perimeter clear of center crown & lift pad
  const hvacT = [];
  const capT = [];
  const slots = [
    [ topW / 2 - 2.6, -topD / 2 + 2.4, 2.6, 1.25, 1.8],
    [ topW / 2 - 5.9, -topD / 2 + 2.4, 2.2, 1.05, 1.6],
    [-topW / 2 + 2.4,  topD / 2 - 3.6, 2.0, 1.10, 2.4],
    [ topW / 2 - 2.4,  topD / 2 - 4.0, 1.9, 1.05, 2.2]
  ];
  for (const [sx, sz, bw, bh, bd] of slots) {
    if (Math.hypot(sx, sz) > avoidCenterRad + Math.max(bw, bd) * 0.65 && topW > 11 && topD > 11) {
      xform(hvacT, sx, h + 0.58 + bh * 0.5, sz, bw, bh, bd);
      xform(capT, sx - bw * 0.22, h + 0.58 + bh + 0.06, sz, bw * 0.36, 0.10, bd * 0.72);
      xform(capT, sx + bw * 0.22, h + 0.58 + bh + 0.06, sz, bw * 0.36, 0.10, bd * 0.72);
    }
  }
  flushInstances(lod, UNIT_BOX, hvacMat, hvacT, { cast: false });
  flushInstances(lod, UNIT_BOX, ventMat, capT, { cast: false });
}

// Above the rectangular lobby the circular floors step back at the same
// elevations as the terraces. Each bay has a sill, glazing and a stone pier.
function roundShaft(g, p, fm, gm, lod) {
  const tiers=getDecoTiers(p);
  const panels=[], piers=[], trims=[], spandrels=[];
  const glass=upperGlassMat(p.glassHex,'pane');
  const steel=frameMat(0x9ea9ac);
  const stone=plainMat(p.frameHex,{
    texType:'concrete',roughness:.72,
    wd:{kind:'stone',grime:.22,pattern:2,panelX:1.8,panelY:2.4,panelStrength:.46}
  });
  for (const tier of tiers) {
    const r=Math.min(p.w,p.d)*tier.scale/2;
    const bays=Math.max(24,Math.round(r*Math.PI/4)*4);
    const pitch=2*Math.PI/bays, span=2*r*Math.tan(pitch/2);
    const count=Math.round(tier.th/p.floorH);
    for(let i=0;i<bays;i++) {
      const angle=i*pitch, s=Math.sin(angle), c=Math.cos(angle);
      const corner=i%4===0;
      const offset=corner ? .65 : .18;
      xform(piers,r*s,tier.y0+tier.th/2,r*c,offset,tier.th,.52,0,angle,0);
      const rotY=angle+pitch/2, x=r*Math.sin(rotY), z=r*Math.cos(rotY);
      for(let f=0;f<count;f++) {
        const y=tier.y0+f*p.floorH;
        xform(spandrels,x,y+.42,z,span+.04,.84,.36,0,rotY,0);
        xform(trims,x,y+.88,z,span+.06,.12,.52,0,rotY,0);
        panels.push({x,y:y+p.floorH/2+.39,z,w:span,h:p.floorH-.78,rotY});
      }
    }
    const cap=new THREE.Mesh(tGeo(new THREE.CylinderGeometry(r+.34,r+.34,.4,bays)),stone);
    cap.position.y=tier.y1;
    g.add(cap);
  }
  addPlaneInstances(g,glass,panels);
  flushInstances(g,UNIT_BOX,stone,piers,{cast:false});
  flushInstances(g,UNIT_BOX,stone,spandrels,{cast:false});
  flushInstances(lod,UNIT_BOX,steel,trims,{cast:false});
}

const isDowntown = p => p.id?.startsWith('la/') || p.id?.startsWith('sv/');

function windowRows(g,p,base,height,w,d,colsX,colsZ,frame) {
  const panes=[], sills=[];
  const rows=Math.round(height/p.floorH);
  const sill=p.a==='ribbon' ? 1.2 : p.a==='glass' ? .24 : .68;
  for (let i=0;i<rows;i++) {
    const y=base+i*p.floorH;
    const winH=p.floorH-sill-.24;
    const wy=y+sill+winH/2;
    for (const side of [-1,1]) {
      for (let j=0;j<colsX;j++) {
        const x=(j+.5-colsX/2)*w/colsX;
        panes.push({x,y:wy,z:side*(d/2-.1),w:w/colsX,h:winH,rotY:side>0?0:Math.PI});
      }
      for (let j=0;j<colsZ;j++) {
        const z=(j+.5-colsZ/2)*d/colsZ;
        panes.push({x:side*(w/2-.1),y:wy,z,w:d/colsZ,h:winH,rotY:side*Math.PI/2});
      }
      for (const [level,thickness] of [[y+sill/2,sill],[y+p.floorH-.12,.24]]) {
        xform(sills,0,level,side*d/2,w+.2,thickness,.34);
        xform(sills,side*w/2,level,0,.34,thickness,d+.2);
      }
    }
  }
  // The architectural shader draws both the room and reflection. One
  // instance per bay also leaves a clean opening when a pane breaks.
  addPlaneInstances(g,upperGlassMat(p.glassHex,'pane'),panes);
  flushInstances(g,UNIT_BOX,p.a==='pilaster' ? darkTrimMat() : frame,sills,{cast:false});
}

// Lay out a facade in its own horizontal coordinate system, then rotate the
// details around the building. Nothing crosses an occupied floor or lift pad.
function downtownDetails(g, lod, p, fm, colsX, colsZ) {
  const stone = [], metal = [], reveals = [];
  const upper = p.h - p.lobbyH, mid = p.lobbyH + upper / 2;
  const rows = Math.round(upper / p.floorH);
  for (let face = 0; face < 4; face++) {
    const yaw = face * Math.PI / 2, c = Math.cos(yaw), s = Math.sin(yaw);
    const span = face % 2 ? p.d : p.w;
    const depth = (face % 2 ? p.w : p.d) / 2;
    const cols = face % 2 ? colsZ : colsX;
    const pitch = span / cols;
    function detail(batch, u, y, out, w, h, d, turn = 0) {
      xform(batch, c*u+s*(depth+out), y, c*(depth+out)-s*u, w,h,d, 0,yaw+turn,0);
    }
    if (p.a === 'pilaster') {
      // Bundled limestone piers and grooved capitals above dark spandrels.
      for (let i = 1; i < cols; i += 2) {
        const u = i * pitch - span / 2;
        const rise = i === 1 || i === cols - 1 ? 3.1 : 1.6;
        detail(stone,u,mid+rise/2,.19,.86,upper+rise,.56);
        for (const off of [-.32,.32]) detail(stone,u+off,mid+rise/2,.52,.19,upper+rise,.26);
        detail(metal,u,p.h+rise,.27,1.04,.21,.88);
        detail(reveals,u,mid,.48,.11,upper,.06);
      }
    } else if (p.a === 'ribbon') {
      // Projecting sunshades and shadow gaps wrap the corners continuously.
      for (let i = 0; i < rows; i++) {
        const y = p.lobbyH + i * p.floorH;
        detail(stone,0,y+1.08,.36,span+1.48,.23,.76);
        detail(reveals,0,y+.88,.18,span+.58,.14,.22);
        if (i % 5 === 4) detail(metal,0,y+.46,.25,span+.84,.36,.34);
      }
    } else {
      // Pairs of angled silver fins pick up opposing highlights. On the
      // spired tower the fins ascend toward the high end of the roof sail.
      for (let i = 1; i < cols; i += 2) {
        const t = i / cols, u = span * (t - .5);
        const rise = p.crown === 'sail' && !(face % 2)
          ? 1 + 6 * (face === 0 ? t : 1-t) ** 2 : 1.2;
        for (const sign of [-1,1])
          detail(metal,u+sign*.12,mid+rise/2,.17,.085,upper+rise,.49,sign*.38);
      }
      detail(metal,0,p.h+.25,.24,span+.78,.38,.3);
    }
    // Recessed ventilation strips at service levels, mounted outside the
    // facade so the full width of the floor remains usable.
    for (let i = 10; i < rows - 2; i += 11) {
      const y = p.lobbyH + i*p.floorH;
      detail(reveals,0,y,.23,span-.55,1.42,.16);
      for (let j = -2; j <= 2; j++) detail(metal,0,y+j*.29,.32,span-.56,.07,.18);
    }
  }
  flushInstances(g,UNIT_BOX,fm,stone,{cast:false});
  flushInstances(g,UNIT_BOX,frameMat(0xaab6bd),metal,{cast:false});
  flushInstances(lod,UNIT_BOX,darkTrimMat(),reveals,{cast:false});
}

const ARCHETYPES = {
  round: { lobby:'finance', shaft:roundShaft },
  glass: {
    lobby: 'corporate',
    shaft(g, p, fm, gm, lod) {
      const upper = p.h - p.lobbyH;
      const midY = p.lobbyH + upper / 2;
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const ugm = upperGlassMat(p.glassHex, 'curtain');
      const colsX = Math.max(2, Math.round(p.w / 2.2));
      const colsZ = Math.max(2, Math.round(p.d / 2.2));
      const stepX = p.w / colsX;
      const stepZ = p.d / colsZ;

      if (isDowntown(p)) {
        windowRows(g,p,p.lobbyH,upper,p.w,p.d,colsX,colsZ,fm);
        downtownDetails(g,lod,p,fm,colsX,colsZ);
      } else {
        const cwGeo = createCurtainWallTubeGeo(p.w - 0.04, upper, p.d - 0.04, floorH, colsX, colsZ);
        const glassMesh = new THREE.Mesh(cwGeo, ugm);
        glassMesh.position.set(0, midY, 0);
        g.add(glassMesh);
      }

      // Floor-line ledges and mechanical louvers
      const ribbon = p.a === 'ribbon';
      if (!isDowntown(p)) towerBands(g, fm, p.w, p.d, p.lobbyH + floorH, p.h - 0.15, floorH,
        ribbon ? 1.15 : 0.32, ribbon ? .58 : .24);

      const floorCount = Math.round(upper / floorH);
      if (!isDowntown(p) && floorCount >= 10) {
        const mechIdx = Math.floor(floorCount * 0.5);
        const mechY = p.lobbyH + mechIdx * floorH + floorH * 0.5;
        tbx(g, louverMat(), 0, mechY, 0, p.w + 0.08, floorH - 0.18, p.d + 0.08, false);
        tbx(g, fm, 0, mechY - floorH * 0.48, 0, p.w + 0.26, 0.22, p.d + 0.26, false);
        tbx(g, fm, 0, mechY + floorH * 0.48, 0, p.w + 0.26, 0.22, p.d + 0.26, false);
      }

      // Corner structural pilasters (permanent) + chamfered edge reveal ribs (LOD)
      const corners = [];
      for (const cx of [-p.w / 2, p.w / 2]) for (const cz of [-p.d / 2, p.d / 2]) {
        const width = p.a === 'pilaster' ? 1.7 : .54;
        xform(corners, cx, midY, cz, width, upper, width);
      }
      flushInstances(g, UNIT_BOX, fm, corners, { cast: false });

      // Proud vertical aluminum curtain-wall mullions catching sunset/sky rim light (LOD)
      const mullions = [];
      if (!isDowntown(p) && p.a === 'pilaster') {
        const piers = [];
        for (const s of [-1, 1]) {
          for (let i = 2; i < colsX - 1; i += 3)
            xform(piers, -p.w / 2 + i * stepX, midY, s * p.d / 2, .64, upper, .72);
          for (let i = 2; i < colsZ - 1; i += 3)
            xform(piers, s * p.w / 2, midY, -p.d / 2 + i * stepZ, .72, upper, .64);
        }
        flushInstances(g, UNIT_BOX, fm, piers, { cast: false });
      }
      for (let i = 1; i < colsX; i++) {
        const mx = -p.w / 2 + i * stepX;
        for (const s of [-1, 1]) {
          xform(mullions, mx, midY, s * (p.d / 2 + 0.02), 0.10, upper, 0.12);
        }
      }
      for (let i = 1; i < colsZ; i++) {
        const mz = -p.d / 2 + i * stepZ;
        for (const s of [-1, 1]) {
          xform(mullions, s * (p.w / 2 + 0.02), midY, mz, 0.12, upper, 0.10);
        }
      }
      flushInstances(lod, UNIT_BOX, fm, mullions, { cast: false });
    }
  },
  deco: {
    lobby: 'finance',
    shaft(g, p, fm, gm, lod) {
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const ugm = upperGlassMat(p.glassHex, 'curtain');
      const bronzeMat = plainMat(0x2c2723, {
        texType: 'brushedsteel', metalness: 0.78, roughness: 0.32, flatShading: false,
        wd: { kind: 'metal', grime: 0.16, bump: 0.32 }
      });
      const goldTrim = plainMat(0xd4a24c, {
        texType: 'brushedsteel', metalness: 0.85, roughness: 0.24, emissive: 0x784c12, emissiveIntensity: 0.18, flatShading: false,
        wd: { kind: 'metal', grime: 0.10, bump: 0.24 }
      });
      const frameT = [];
      const mullionT = [];
      const finTipT = [];

      const tiers = getDecoTiers(p);
      for (const [ti, tier] of tiers.entries()) {
        const { y0: y, th, scale } = tier;
        const tw = p.w * scale;
        const td = p.d * scale;
        const tierMidY = y + th / 2;
        const baysX = Math.max(2, Math.round(tw / 3.4));
        const baysZ = Math.max(2, Math.round(td / 3.4));
        const bayStepX = tw / baysX;
        const bayStepZ = td / baysZ;

        if (isDowntown(p)) {
          windowRows(g,p,y,th,tw-.16,td-.16,baysX*3,baysZ*3,fm);
        } else {
          const cwGeo = createCurtainWallTubeGeo(tw-.24,th,td-.24,floorH,baysX*3,baysZ*3);
          const tierGlass = new THREE.Mesh(cwGeo, ugm);
          tierGlass.position.set(0, tierMidY, 0);
          g.add(tierGlass);
        }

        // Stepped Art Deco cornice ledge + thinner shadow reveal underneath
        xform(frameT, 0, y + th, 0, tw + 0.72, 0.36, td + 0.72);
        xform(frameT, 0, y + th - 0.28, 0, tw + 0.42, 0.22, td + 0.42);

        // Floor-line stone/metal spandrels proud of recessed glass
        const bandCount = Math.max(1, Math.round(th / floorH));
        for (let b = 0; b < bandCount; b++) {
          xform(frameT, 0, y + b * floorH, 0, tw + 0.08, 0.28, td + 0.08);
        }

        // Corner pilasters + raised Art Deco parapet fin crenellations
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          xform(frameT, sx * (tw / 2 - 0.16), tierMidY + 0.30, sz * (td / 2 - 0.16), 0.46, th + 0.60, 0.46);
          xform(finTipT, sx * (tw / 2 - 0.16), y + th + 0.68, sz * (td / 2 - 0.16), 0.34, 0.24, 0.34);
        }

        // Intermediate vertical limestone/bronze pilasters rising above each setback cornice
        for (let i = 1; i < baysX; i++) {
          const px = -tw / 2 + i * bayStepX;
          for (const s of [-1, 1]) {
            xform(frameT, px, tierMidY + 0.28, s * (td / 2 - 0.02), 0.34, th + 0.56, 0.28);
            if (ti > 0) xform(finTipT, px, y + th + 0.62, s * (td / 2 - 0.02), 0.22, 0.18, 0.18);
          }
        }
        for (let i = 0; i < baysX; i++) {
          const bayStartX = -tw / 2 + i * bayStepX;
          for (const sub of [1 / 3, 2 / 3]) {
            const mx = bayStartX + sub * bayStepX;
            for (const s of [-1, 1]) {
              xform(mullionT, mx, tierMidY, s * (td / 2 - 0.08), 0.07, th, 0.10);
            }
          }
        }

        for (let i = 1; i < baysZ; i++) {
          const pz = -td / 2 + i * bayStepZ;
          for (const s of [-1, 1]) {
            xform(frameT, s * (tw / 2 - 0.02), tierMidY + 0.28, pz, 0.28, th + 0.56, 0.34);
            if (ti > 0) xform(finTipT, s * (tw / 2 - 0.02), y + th + 0.62, pz, 0.18, 0.18, 0.22);
          }
        }
        for (let i = 0; i < baysZ; i++) {
          const bayStartZ = -td / 2 + i * bayStepZ;
          for (const sub of [1 / 3, 2 / 3]) {
            const mz = bayStartZ + sub * bayStepZ;
            for (const s of [-1, 1]) {
              xform(mullionT, s * (tw / 2 - 0.08), tierMidY, mz, 0.10, th, 0.07);
            }
          }
        }
      }

      flushInstances(g, UNIT_BOX, fm, frameT, { cast: false });
      flushInstances(g, UNIT_BOX, goldTrim, finTipT, { cast: false });
      flushInstances(lod, UNIT_BOX, bronzeMat, mullionT, { cast: false });

      // A helipad or a sculpted civic crown needs the entire center of the roof.
      if (isDowntown(p) && p.crown && p.crown !== 'block') return;
      // Art Deco stepped lantern cap + tapered finial needle (replaces plain yellow block)
      const topTier = tiers[tiers.length - 1];
      const topW = p.w * (topTier ? topTier.scale : 0.68);
      const topD = p.d * (topTier ? topTier.scale : 0.68);
      const steel = plainMat(0xdbeafe, { texType: 'brushedsteel', metalness: 0.85, roughness: 0.22, flatShading: false });
      tbx(g, fm, 0, p.h + 1.0, 0, topW * 0.42, 1.4, topD * 0.42, false);
      tbx(g, goldTrim, 0, p.h + 1.85, 0, topW * 0.30, 0.38, topD * 0.30, false);
      const finial = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.06, 0.34, 9.5, 8)), steel);
      finial.position.y = p.h + 6.7;
      g.add(finial);
    }
  },
  slab: {
    lobby: 'residential',
    shaft(g, p, fm, gm, lod) {
      const upper = p.h - p.lobbyH;
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const rows = Math.max(2, Math.round(upper / floorH));
      const rowPitch = upper / rows;
      const bY = Math.round((Number.isFinite(p.baseY) ? p.baseY : 0.18) * 10) / 10;
      const pitchR = Math.round(rowPitch * 100) / 100;
      const wallMat = plainMat(p.frameHex, {
        texType: 'siding', repeatX: 4, repeatY: 12, roughness: 0.62, metalness: 0.10,
        wd: { kind: 'siding', grime: 0.50, floorH: pitchR, baseY: Math.round((bY + p.lobbyH) * 10) / 10, pattern: 2, panelX: 2.4, panelY: pitchR, panelStrength: 0.46 }
      });
      const ugm = upperGlassMat(p.glassHex, 'pane');
      const sillH = Math.min(0.82, rowPitch * 0.24);
      const headH = Math.min(0.55, rowPitch * 0.16);
      const winH = Math.max(1.0, rowPitch - sillH - headH);
      const wallThick = 0.26;
      const pierW = 0.72;

      const wallT = [];
      const glassPlanes = [];
      const ribT = [];
      const trimT = [];

      const baysX = Math.max(3, Math.round(p.w / 2.4));
      const bayPitchX = p.w / baysX;
      const winW_X = Math.max(0.6, bayPitchX - pierW);

      const baysZ = Math.max(3, Math.round(p.d / 2.4));
      const bayPitchZ = p.d / baysZ;
      const winW_Z = Math.max(0.6, bayPitchZ - pierW);

      const recess = wallThick * 0.42;
      for (let r = 0; r < rows; r++) {
        const y0 = p.lobbyH + r * rowPitch;
        const winY = y0 + sillH + winH * 0.5;

        for (const s of [-1, 1]) {
          const zFace = s * (p.d / 2 - wallThick / 2);
          xform(wallT, 0, y0 + sillH * 0.5, zFace, p.w, sillH, wallThick);
          xform(wallT, 0, y0 + sillH + winH + headH * 0.5, zFace, p.w, headH, wallThick);
          xform(trimT, 0, y0 + sillH + 0.04, s * (p.d / 2 + 0.04), p.w + 0.14, 0.09, 0.14);

          for (let b = 0; b <= baysX; b++) {
            const px = -p.w / 2 + b * bayPitchX;
            const pw = (b === 0 || b === baysX) ? pierW * 0.75 : pierW;
            const pShift = b === 0 ? pw * 0.5 : (b === baysX ? -pw * 0.5 : 0);
            xform(wallT, px + pShift, winY, zFace, pw, winH, wallThick);
          }
          for (let b = 0; b < baysX; b++) {
            const wx = -p.w / 2 + (b + 0.5) * bayPitchX;
            glassPlanes.push({
              x: wx, y: winY, z: s * (p.d / 2 - recess),
              w: winW_X, h: winH, rotY: s > 0 ? 0 : Math.PI
            });
          }

          const xFace = s * (p.w / 2 - wallThick / 2);
          xform(wallT, xFace, y0 + sillH * 0.5, 0, wallThick, sillH, p.d - wallThick * 2);
          xform(wallT, xFace, y0 + sillH + winH + headH * 0.5, 0, wallThick, headH, p.d - wallThick * 2);
          xform(trimT, s * (p.w / 2 + 0.04), y0 + sillH + 0.04, 0, 0.14, 0.09, p.d + 0.14);

          for (let b = 0; b <= baysZ; b++) {
            const pz = -p.d / 2 + b * bayPitchZ;
            const pw = (b === 0 || b === baysZ) ? pierW * 0.75 : pierW;
            const pShift = b === 0 ? pw * 0.5 : (b === baysZ ? -pw * 0.5 : 0);
            xform(wallT, xFace, winY, pz + pShift, wallThick, winH, pw);
          }
          for (let b = 0; b < baysZ; b++) {
            const wz = -p.d / 2 + (b + 0.5) * bayPitchZ;
            glassPlanes.push({
              x: s * (p.w / 2 - recess), y: winY, z: wz,
              w: winW_Z, h: winH, rotY: s > 0 ? Math.PI * 0.5 : -Math.PI * 0.5
            });
          }
        }
      }

      // Vertical architectural ribs + top parapet cornice
      xform(ribT, 0, p.lobbyH + upper / 2,  p.d / 2 + 0.07, 0.44, upper, 0.18);
      xform(ribT, 0, p.lobbyH + upper / 2, -p.d / 2 - 0.07, 0.44, upper, 0.18);
      xform(ribT,  p.w / 2 + 0.07, p.lobbyH + upper / 2, 0, 0.18, upper, 0.44);
      xform(ribT, -p.w / 2 - 0.07, p.lobbyH + upper / 2, 0, 0.18, upper, 0.44);
      if (isDowntown(p)) {
        // Projecting paired bay surrounds on the residential elevations.
        // Keep the roof deck clear for the lift and helipad.
        for (const side of [-1,1]) {
          const z = side*(p.d/2+.32);
          for (let i=1; i+2<baysX; i+=4) {
            const cx = (i+1)*bayPitchX-p.w/2;
            for (const edge of [-1,1])
              xform(ribT,cx+edge*bayPitchX,p.lobbyH+upper/2,z,.36,upper,.7);
            for (let j=0; j<=rows; j+=2)
              xform(ribT,cx,p.lobbyH+j*rowPitch,z,2*bayPitchX+.44,.34,.9);
          }
        }
      } else xform(ribT, 0, p.h + 0.9, 0, p.w * 0.88, 1.8, p.d * 0.88);

      flushInstances(g, UNIT_BOX, wallMat, wallT, { cast: false });
      addPlaneInstances(g,ugm,glassPlanes);
      flushInstances(g, UNIT_BOX, fm, ribT, { cast: false });
      flushInstances(lod, UNIT_BOX, fm, trimT, { cast: false });
    }
  },
  brutalist: {
    lobby: 'corporate',
    shaft(g, p, fm, gm, lod) {
      const upper = p.h - p.lobbyH;
      const floorH = p.floorH || TOWER_DEFAULT_FLOOR_H;
      const rows = Math.max(2, Math.floor(upper / floorH));
      const rowPitch = upper / rows;
      const bY = Math.round((Number.isFinite(p.baseY) ? p.baseY : 0.18) * 10) / 10;
      const pitchR = Math.round(rowPitch * 100) / 100;
      const concrete = plainMat(p.frameHex, {
        texType: 'concrete', repeatX: 4, repeatY: 10, roughness: 0.90,
        wd: { kind: 'concrete', grime: 0.68, floorH: pitchR, baseY: Math.round((bY + p.lobbyH) * 10) / 10, pattern: 5, panelX: 2.2, panelY: Math.round(pitchR * 50) / 100, panelStrength: 0.58 }
      });
      const darkFrame = darkTrimMat();
      const ugm = upperGlassMat(p.glassHex, 'pane');
      const winH = Math.min(1.75, rowPitch * 0.48);
      const spandrelH = rowPitch - winH;
      const spandrelThick = 0.34;

      const concreteT = [];
      const glassPlanes = [];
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

        // Wrap only the perimeter so the sill never cuts through an occupied floor.
        const sillY = rowY - winH * .5 - .07;
        for (const s of [-1,1]) {
          xform(concreteT, 0, sillY, s*(p.d/2-.09), p.w+.32, .14, .5);
          xform(concreteT, s*(p.w/2-.09), sillY, 0, .5, .14, p.d-.68);
        }

        const spanX = p.w - 1.1;
        const stepX = spanX / colsX;
        const spanZ = p.d - 1.1;
        const stepZ = spanZ / colsZ;

        for (const s of [-1, 1]) {
          xform(mullionT, 0, rowY + winH * 0.5 - 0.03, s * (p.d / 2 - 0.08), spanX, 0.06, 0.10);
          for (let i = 0; i < colsX; i++) {
            const wx = -spanX / 2 + (i + 0.5) * stepX;
            glassPlanes.push({
              x: wx, y: rowY, z: s * (p.d / 2 - 0.14),
              w: stepX - 0.04, h: winH, rotY: s > 0 ? 0 : Math.PI
            });
            if (i > 0) {
              const mx = -spanX / 2 + i * stepX;
              xform(mullionT, mx, rowY, s * (p.d / 2 - 0.08), 0.08, winH, 0.12);
              // Concrete vertical sun-breaker fin every other bay
              if (i % 2 === 0) xform(concreteT, mx, rowY, s * (p.d / 2 + 0.02), 0.22, winH + 0.08, 0.26);
            }
          }

          xform(mullionT, s * (p.w / 2 - 0.08), rowY + winH * 0.5 - 0.03, 0, 0.10, 0.06, spanZ);
          for (let i = 0; i < colsZ; i++) {
            const wz = -spanZ / 2 + (i + 0.5) * stepZ;
            glassPlanes.push({
              x: s * (p.w / 2 - 0.14), y: rowY, z: wz,
              w: stepZ - 0.04, h: winH, rotY: s > 0 ? Math.PI * 0.5 : -Math.PI * 0.5
            });
            if (i > 0) {
              const mz = -spanZ / 2 + i * stepZ;
              xform(mullionT, s * (p.w / 2 - 0.08), rowY, mz, 0.12, winH, 0.08);
              if (i % 2 === 0) xform(concreteT, s * (p.w / 2 + 0.02), rowY, mz, 0.26, winH + 0.08, 0.22);
            }
          }
        }
      }

      for (const cx of [-p.w / 2, p.w / 2]) for (const cz of [-p.d / 2, p.d / 2]) {
        xform(concreteT, cx, p.lobbyH + upper / 2, cz, 0.78, upper, 0.78);
      }
      if (isDowntown(p)) {
        for (const side of [-1,1]) {
          // Heavy hollow perimeter beams cast a deep shadow line under the coping.
          for (const [y,reach] of [[p.h-.84,.46],[p.h+.22,.84]]) {
            xform(concreteT,0,y,side*(p.d/2+reach/2),p.w+reach*2,.58,reach);
            xform(concreteT,side*(p.w/2+reach/2),y,0,reach,.58,p.d);
          }
        }
      } else xform(concreteT, 0, p.h + 1.1, 0, p.w + 0.85, 2.2, p.d + 0.85);

      flushInstances(g, UNIT_BOX, concrete, concreteT, { cast: false });
      addPlaneInstances(g,ugm,glassPlanes);
      flushInstances(lod, UNIT_BOX, darkFrame, mullionT, { cast: false });
    }
  }
};

// -----------------------------------------------------------------------------
// CROWNS — architectural mechanical penthouses, helipads, spires & steel crowns
// -----------------------------------------------------------------------------
const CROWNS = {
  helipad(g, p, lod, fm) {
    const rad = Math.min(6.8, Math.max(4.6, Math.min(p.w, p.d) * 0.25));
    const pedestal = new THREE.Mesh(
      tGeo(new THREE.CylinderGeometry(rad * 1.05, rad * 1.09, 0.34, 24)),
      plainMat(0x334155, {
        texType: 'concrete', repeatX: 4, repeatY: 2, roughness: 0.88,
        wd: { kind: 'concrete', grime: 0.30, horizVar: 0.38 }
      })
    );
    pedestal.position.y = p.h + 0.70;
    const surface = new THREE.Mesh(
      tGeo(new THREE.CylinderGeometry(rad * 0.96, rad * 0.96, 0.06, 24)),
      plainMat(0x1f2937, { roughness: 0.92 })
    );
    surface.position.y = p.h + 0.88;
    g.add(pedestal, surface);

    const ring = new THREE.Mesh(tGeo(new THREE.RingGeometry(rad * 0.79, rad * 0.90, 28)),
      tMat(new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = p.h + 0.92;
    lod.add(ring);

    const white = plainMat(0xe2e8f0, { roughness: 0.75 });
    const hScale = rad / 4.2;
    const hBars = [];
    xform(hBars, -0.9 * hScale, p.h + 0.925, 0, 0.45 * hScale, 0.04, 2.6 * hScale);
    xform(hBars,  0.9 * hScale, p.h + 0.925, 0, 0.45 * hScale, 0.04, 2.6 * hScale);
    xform(hBars, 0, p.h + 0.925, 0, 1.8 * hScale, 0.04, 0.45 * hScale);
    flushInstances(lod, UNIT_BOX, white, hBars, { cast: false });

    // Subtle perimeter helipad safety edge lights
    const padLightT = [];
    const lightMat = tMat(new THREE.MeshBasicMaterial({ color: 0xfbbf24 }));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      xform(padLightT, Math.cos(a) * rad * 1.01, p.h + 0.92, Math.sin(a) * rad * 1.01, 0.16, 0.12, 0.16);
    }
    flushInstances(lod, UNIT_BOX, lightMat, padLightT, { cast: false });
  },
  block(g, p, lod, fm) {
    // Two-tier louvered mechanical penthouse + rooftop chillers + subtle crown accent band
    const louvers = louverMat();
    const dark = darkTrimMat();
    const accent = mutedAccentMat(p.glassHex);
    const steel = plainMat(0x94a3b8, { texType: 'brushedsteel', metalness: 0.65, roughness: 0.40, flatShading: false });

    const lw = p.w * 0.68, ld = p.d * 0.68;
    const uw = p.w * 0.42, ud = p.d * 0.42;

    tbx(g, louvers, 0, p.h + 1.45, 0, lw, 2.5, ld, false);
    tbx(g, dark, 0, p.h + 2.78, 0, lw + 0.36, 0.24, ld + 0.36, false);

    // Subtle slim recessed crown perimeter glow (replaces giant unlit neon box)
    const accentT = [];
    xform(accentT, 0, p.h + 2.54,  ld / 2 + 0.04, lw * 0.92, 0.16, 0.08);
    xform(accentT, 0, p.h + 2.54, -ld / 2 - 0.04, lw * 0.92, 0.16, 0.08);
    xform(accentT,  lw / 2 + 0.04, p.h + 2.54, 0, 0.08, 0.16, ld * 0.92);
    xform(accentT, -lw / 2 - 0.04, p.h + 2.54, 0, 0.08, 0.16, ld * 0.92);
    flushInstances(lod, UNIT_BOX, accent, accentT, { cast: false });

    // Upper elevator machine room + steel cap + twin cooling units on lower terrace
    tbx(g, dark, 0, p.h + 3.82, 0, uw, 1.9, ud, false);
    tbx(g, fm, 0, p.h + 4.82, 0, uw + 0.26, 0.18, ud + 0.26, false);
    const chillers = [];
    if (lw - uw > 3.2) {
      xform(chillers, -(uw * 0.5 + 1.05), p.h + 3.30, 0, 1.35, 0.85, Math.min(2.6, ud * 0.8));
      xform(chillers,  (uw * 0.5 + 1.05), p.h + 3.30, 0, 1.35, 0.85, Math.min(2.6, ud * 0.8));
    }
    flushInstances(lod, UNIT_BOX, steel, chillers, { cast: false });
  },
  crown(g, p, lod, fm) {
    const span = Math.min(p.w, p.d);
    const stone = plainMat(0xe1d9c9, {
      texType: 'concrete', roughness: .7,
      wd: { kind: 'stone', grime: .21, pattern: 2, panelX: 1.6, panelY: 2.2, panelStrength: .42 }
    });
    const glass = upperGlassMat(p.glassHex, 'curtain');
    const ribs = [], lights = [];
    for (let tier=0; tier<2; tier++) {
      const radius = span * (tier ? .31 : .44);
      const base = p.h + .55 + tier*5.2;
      const drum = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(radius, radius, 5.2, 32)), glass);
      drum.position.y = base+2.6;
      g.add(drum);
      for (let i=0; i<24; i++) {
        const angle = i * Math.PI / 12;
        const x = Math.cos(angle)*radius, z = Math.sin(angle)*radius;
        xform(ribs,x,base+2.8,z,.52,5.6,.52);
        xform(lights,x,base+5.4,z,.18,.14,.18);
      }
      const band = new THREE.Mesh(tGeo(new THREE.TorusGeometry(radius, .38, 8, 32)), stone);
      band.rotation.x = Math.PI/2;
      band.position.y = base+5.2;
      g.add(band);
    }
    flushInstances(g, UNIT_BOX, stone, ribs, { cast: false });
    flushInstances(lod, UNIT_BOX, warmLightStripMat(), lights, { cast: false });
  },
  sail(g, p, lod, fm) {
    const steel = plainMat(0xdbeafe, {
      texType: 'brushedsteel', metalness: .82, roughness: .22,
      wd: { kind: 'brushedsteel', grime: .12, pattern: 2, panelX: 1.8, panelY: 2.4, panelStrength: .3 }
    });
    const glass = finGlassMat(p.glassHex);
    // Two bowed glass skins share a continuous rising top rail. Using actual
    // surface normals makes the reflected skyline sweep across each curve.
    const vertices = [], uv = [], indices = [], ribs = [], rail = [];
    const width = p.w*.92;
    const base = p.h+.55;
    for (let i=0; i<=36; i++) {
      const t = i/36, x = (t-.5)*width;
      const z = p.d*.24*Math.sin(Math.PI*t);
      const h = 3+14*t*t;
      const n = vertices.length/3;
      vertices.push(x,base,z+.18, x,base+h,z+.18, x,base,z-.18, x,base+h,z-.18);
      uv.push(t,0,t,h/17,t,0,t,h/17);
      if (i<36) indices.push(n,n+4,n+1, n+1,n+4,n+5, n+2,n+3,n+6, n+3,n+7,n+6);
      rail.push(new THREE.Vector3(x,base+h,z));
      if (i%2===0) xform(ribs,x,base+h/2,z,.13,h+.1,.54);
    }
    const sail = new THREE.BufferGeometry();
    sail.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
    sail.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
    sail.setIndex(indices);
    sail.computeVertexNormals();
    const railGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail),36,.24,8);
    g.add(new THREE.Mesh(tGeo(sail),glass), new THREE.Mesh(tGeo(railGeo),steel));
    flushInstances(lod, UNIT_BOX, steel, ribs, {cast:false});
    const spire = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(.09, .65, 37, 12)), steel);
    spire.position.set(width*.5, p.h+19, 0);
    g.add(spire);
  },
  pyramid(g, p, lod, fm) {
    const minSpan = Math.min(p.w, p.d);
    const stone = plainMat(0xe2e8f0, {
      texType: 'concrete', repeatX: 4, repeatY: 4, roughness: 0.65,
      wd: { kind: 'stone', grime: 0.28, pattern: 2, panelX: 2.0, panelY: 1.4, panelStrength: 0.40 }
    });
    const gold = plainMat(0xd4a24c, { texType: 'brushedsteel', metalness: 0.85, roughness: 0.22, flatShading: false });
    tbx(g, stone, 0, p.h + 3.9, 0, p.w * 0.69, 7.6, p.d * 0.69, false);
    tbx(g, fm, 0, p.h + 7.8, 0, p.w * 0.72, 0.26, p.d * 0.72, false);
    tbx(g, stone, 0, p.h + 10.6, 0, p.w * 0.44, 5.4, p.d * 0.44, false);
    tbx(g, fm, 0, p.h + 13.4, 0, p.w * 0.47, 0.24, p.d * 0.47, false);
    const cap = new THREE.Mesh(tGeo(new THREE.ConeGeometry(minSpan * 0.30, 6.2, 4)), gold);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = p.h + 16.6;
    g.add(cap);
  },
  spire(g, p, lod, fm) {
    const louvers = louverMat();
    const steel = plainMat(0xdbeafe, { texType: 'brushedsteel', metalness: 0.84, roughness: 0.22, flatShading: false });
    tbx(g, louvers, 0, p.h + 1.4, 0, p.w * 0.52, 2.4, p.d * 0.52, false);
    tbx(g, steel, 0, p.h + 2.75, 0, p.w * 0.34, 0.55, p.d * 0.34, false);
    const mast = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(0.10, 0.52, 21.0, 8)), steel);
    mast.position.y = p.h + 13.2;
    g.add(mast);
    for (const cy of [8.5, 13.5, 18.0]) {
      const collar = new THREE.Mesh(tGeo(new THREE.TorusGeometry(0.45 - (cy - 8.5) * 0.015, 0.08, 6, 12)), steel);
      collar.rotation.x = Math.PI / 2;
      collar.position.y = p.h + cy;
      lod.add(collar);
    }
  }
};

// -----------------------------------------------------------------------------
// INTERIOR ARCHITECTURAL BUILDER & ROOM MODULES
// Generates visual geometry + exact matching world-space AABB colliders,
// and batches non-solid props into InstancedMeshes for minimal draw calls.
// -----------------------------------------------------------------------------
function createInteriorBuilder(sk, g, baseOffsetY = 0, footprintScale = 1.0, slabTop = 0.09) {
  const specs = [];
  const decorBatches = new Map();
  const floorMaterials = new Set();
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

  // Lobby paving reaches 9 cm and upper slabs reach 10 cm. Expose a thin
  // finish above the slab without adding a second walking surface.
  function floorFinish(x, z, w, d, mat) {
    floorMaterials.add(mat);
    box(x, slabTop - 0.01, z, w, 0.04, d, mat, { solid: false });
  }

  /** Flushes all batched decorative interior boxes into 1 InstancedMesh per material. */
  function flush() {
    for (const [mat, transforms] of decorBatches.entries()) {
      flushInstances(g, UNIT_BOX, mat, transforms, { cast: false, recv: floorMaterials.has(mat) });
    }
    decorBatches.clear();
  }

  // [PATCHED: tower-walldetail-v1-trim]
  const baseTrimM = plainMat(0x1e293b, {
    roughness: 0.55, metalness: 0.18,
    wd: { kind: 'metal', grime: 0.04, bump: 0.22 }
  });
  const crownTrimM = plainMat(0xcbd5e1, {
    roughness: 0.68,
    wd: { kind: 'drywall', grime: 0.02, bump: 0.25 }
  });

  /** East-West partition wall along X at fixed Z, with doorway openings, baseboards & crown trim. */
  function wallX(x0, x1, zPos, wallH, thick, mat, doors = [], doorH = 2.75, tag = 'interior_wall') {
    const sorted = [...doors].sort((a, b) => a.at - b.at);
    let cursor = x0;
    const trimT = thick + 0.05;
    for (const d of sorted) {
      const d0 = Math.max(x0, d.at - d.w / 2);
      const d1 = Math.min(x1, d.at + d.w / 2);
      if (d0 - cursor > 0.12) {
        const len = d0 - cursor;
        const cx = (cursor + d0) / 2;
        box(cx, wallH / 2, zPos, len, wallH, thick, mat, { tag });
        box(cx, 0.15, zPos, len + 0.01, 0.16, trimT, baseTrimM, { solid: false });
        box(cx, wallH - 0.06, zPos, len + 0.01, 0.12, trimT, crownTrimM, { solid: false });
      }
      const headH = wallH - doorH;
      if (headH > 0.12 && d1 - d0 > 0.12) {
        const span = d1 - d0;
        const dcx = (d0 + d1) / 2;
        box(dcx, doorH + headH / 2, zPos, span, headH, thick, mat, { tag });
        box(dcx, wallH - 0.06, zPos, span + 0.01, 0.12, trimT, crownTrimM, { solid: false });
        box(dcx, doorH - 0.03, zPos, span, 0.07, trimT + 0.01, baseTrimM, { solid: false });
        box(d0 + 0.03, doorH / 2, zPos, 0.06, doorH, trimT + 0.01, baseTrimM, { solid: false });
        box(d1 - 0.03, doorH / 2, zPos, 0.06, doorH, trimT + 0.01, baseTrimM, { solid: false });
      }
      cursor = d1;
    }
    if (x1 - cursor > 0.12) {
      const len = x1 - cursor;
      const cx = (cursor + x1) / 2;
      box(cx, wallH / 2, zPos, len, wallH, thick, mat, { tag });
      box(cx, 0.15, zPos, len + 0.01, 0.16, trimT, baseTrimM, { solid: false });
      box(cx, wallH - 0.06, zPos, len + 0.01, 0.12, trimT, crownTrimM, { solid: false });
    }
  }

  /** North-South partition wall along Z at fixed X, with doorway openings, baseboards & crown trim. */
  function wallZ(z0, z1, xPos, wallH, thick, mat, doors = [], doorH = 2.75, tag = 'interior_wall') {
    const sorted = [...doors].sort((a, b) => a.at - b.at);
    let cursor = z0;
    const trimT = thick + 0.05;
    for (const d of sorted) {
      const d0 = Math.max(z0, d.at - d.w / 2);
      const d1 = Math.min(z1, d.at + d.w / 2);
      if (d0 - cursor > 0.12) {
        const len = d0 - cursor;
        const cz = (cursor + d0) / 2;
        box(xPos, wallH / 2, cz, thick, wallH, len, mat, { tag });
        box(xPos, 0.15, cz, trimT, 0.16, len + 0.01, baseTrimM, { solid: false });
        box(xPos, wallH - 0.06, cz, trimT, 0.12, len + 0.01, crownTrimM, { solid: false });
      }
      const headH = wallH - doorH;
      if (headH > 0.12 && d1 - d0 > 0.12) {
        const span = d1 - d0;
        const dcz = (d0 + d1) / 2;
        box(xPos, doorH + headH / 2, dcz, thick, headH, span, mat, { tag });
        box(xPos, wallH - 0.06, dcz, trimT, 0.12, span + 0.01, crownTrimM, { solid: false });
        box(xPos, doorH - 0.03, dcz, trimT + 0.01, 0.07, span, baseTrimM, { solid: false });
        box(xPos, doorH / 2, d0 + 0.03, trimT + 0.01, doorH, 0.06, baseTrimM, { solid: false });
        box(xPos, doorH / 2, d1 - 0.03, trimT + 0.01, doorH, 0.06, baseTrimM, { solid: false });
      }
      cursor = d1;
    }
    if (z1 - cursor > 0.12) {
      const len = z1 - cursor;
      const cz = (cursor + z1) / 2;
      box(xPos, wallH / 2, cz, thick, wallH, len, mat, { tag });
      box(xPos, 0.15, cz, trimT, 0.16, len + 0.01, baseTrimM, { solid: false });
      box(xPos, wallH - 0.06, cz, trimT, 0.12, len + 0.01, crownTrimM, { solid: false });
    }
  }

  /** Multi-bay brushed-steel elevator core + floor lift pad ring. */
  function addElevatorBank(ceilingH, includeLiftRing = true) {
    const steel = plainMat(0xdbeafe, {
      texType: 'brushedsteel', metalness: 0.9, roughness: 0.2, flatShading: false,
      wd: { kind: 'brushedsteel', grime: 0.04, bump: 0.30, pattern: 2, panelX: 1.2, panelY: 1.4, panelStrength: 0.24 }
    });
    const darkDoor = plainMat(0x1e293b, {
      metalness: 0.85, roughness: 0.28, flatShading: false,
      wd: { kind: 'metal', grime: 0.02, bump: 0.26 }
    });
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

  function addPottedPlant(px, pz, scale = 1.0) {
    const potMat = plainMat(0x78350f, { texType: 'wood', roughness: 0.55 });

    const potH = 0.62 * scale;
    const potRTop = 0.46 * scale;
    const potRBot = 0.36 * scale;

    const pot = new THREE.Mesh(tGeo(new THREE.CylinderGeometry(potRTop, potRBot, potH, 10)), potMat);
    pot.position.set(px, baseOffsetY + potH * 0.5 + 0.04, pz);
    pot.receiveShadow = true;

    g.add(pot, shrubMesh(px,baseOffsetY+potH+.44*scale,pz,1.18*scale,scale,1.18*scale));
  }

  /** Fully furnished public restroom with generous doorways and snag-free stalls. */
  function addRestroom({ rx0, rx1, rz0, rz1, wallH, doorSide = 'east', doorZ, buildSouthWall = true }) {
    const wall = plainMat(0xe2e8f0, {
      roughness: 0.40,
      wd: { kind: 'tile', grime: 0.06, grain: 0.40, pattern: 1, panelX: 0.60, panelY: 0.30, panelStrength: 0.65 }
    });
    const tileFloor = plainMat(0x94a3b8, {
      texType: 'granite', repeatX: 4, repeatY: 6, roughness: 0.34,
      wd: { kind: 'granite', grime: 0.05, horizVar: 0.28, pattern: 1, panelX: 0.60, panelY: 0.60, panelStrength: 0.56 }
    });
    const stallMat = plainMat(0x334155, {
      metalness: 0.45, roughness: 0.4,
      wd: { kind: 'metal', grime: 0.04, bump: 0.30 }
    });
    const porcelain = plainMat(0xffffff, { roughness: 0.14, clearcoat: 0.9, flatShading: false });
    const counter = plainMat(0x0f172a, {
      texType: 'granite', repeatX: 3, repeatY: 1, roughness: 0.2,
      wd: { kind: 'granite', grime: 0.02, horizVar: 0.25 }
    });
    const chrome = plainMat(0xe2e8f0, { metalness: 0.95, roughness: 0.12, flatShading: false });
    const mirror = plainMat(0xbae6fd, { metalness: 0.96, roughness: 0.05, clearcoat: 1.0, flatShading: false });
    mirror.userData.mirrorSurface = "box";
    mirror.userData.authoredPBR = true;
    const signGlow = plainMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.7 });

    const rw = rx1 - rx0;
    const rd = rz1 - rz0;
    if (rw < 2.2 || rd < 3.0) return;

    const rcx = (rx0 + rx1) / 2;
    const rcz = (rz0 + rz1) / 2;
    const doorH = Math.min(2.75, wallH - 0.22);

    floorFinish(rcx, rcz, rw - 0.1, rd - 0.1, tileFloor);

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
    const wall = plainMat(0xf1f5f9, {
      roughness: 0.72,
      wd: { kind: 'drywall', grime: 0.08, grain: 0.65, pattern: 4, panelX: 1.2, panelY: 2.8, panelStrength: 0.55 }
    });
    const woodFloor = plankMaterial('walnut');
    const tableTop = plainMat(0x78350f, {
      texType: 'wood', repeatX: 2, repeatY: 2, roughness: 0.3,
      wd: { kind: 'wood', grime: 0.0, bump: 0.42 }
    });
    const tableBase = plainMat(0x1e293b, { metalness: 0.82, roughness: 0.28 });
    const chairFabric = plainMat(0x0f766e, {
      texType: 'fabric', roughness: 0.85,
      wd: { kind: 'fabric', grime: 0.0 }
    });
    const counterBase = plainMat(0x1e293b, {
      roughness: 0.52,
      wd: { kind: 'drywall', grime: 0.04, pattern: 2, panelX: 0.9, panelY: 0.9, panelStrength: 0.26 }
    });
    const counterTop = plainMat(0xf8fafc, {
      texType: 'marble', repeatX: 3, repeatY: 1, roughness: 0.2,
      wd: { kind: 'marble', grime: 0.0, horizVar: 0.22 }
    });
    const steel = plainMat(0xcbd5e1, {
      texType: 'brushedsteel', metalness: 0.9, roughness: 0.2, flatShading: false,
      wd: { kind: 'brushedsteel', grime: 0.02, bump: 0.28 }
    });
    const plateMat = plainMat(0xffffff, { roughness: 0.2 });
    const glassCase = plainMat(0xbae6fd, { emissive: 0x38bdf8, emissiveIntensity: 0.22, roughness: 0.1 });

    const dw = dx1 - dx0;
    const dd = dz1 - dz0;
    if (dw < 2.2 || dd < 4.0) return;

    const dcx = (dx0 + dx1) / 2;
    const dcz = (dz0 + dz1) / 2;
    const doorH = Math.min(2.85, wallH - 0.22);

    floorFinish(dcx, dcz, dw - 0.1, dd - 0.1, woodFloor);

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
    const wall = plainMat(0xf1f5f9, {
      roughness: 0.72,
      wd: { kind: 'drywall', grime: 0.08, grain: 0.65, pattern: 4, panelX: 1.2, panelY: 2.8, panelStrength: 0.55 }
    });
    const rug = plainMat(0x1e293b, {
      texType: 'fabric', roughness: 0.95,
      wd: { kind: 'fabric', grime: 0.0, horizVar: 0.22 }
    });
    const couch = plainMat(accentHex, {
      texType: 'fabric', roughness: 0.88,
      wd: { kind: 'fabric', grime: 0.0 }
    });
    const wood = plainMat(0x78350f, {
      texType: 'wood', roughness: 0.35,
      wd: { kind: 'wood', grime: 0.02, bump: 0.42 }
    });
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

    floorFinish(lcx, lcz, Math.min(4.2, lw - 1.4), Math.min(4.6, ld - 1.6), rug);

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
    const colMat = plainMat(0xe2e8f0, {
      texType: 'marble', repeatX: 2, repeatY: 4, roughness: 0.22, flatShading: false,
      wd: { kind: 'marble', grime: 0.06, pattern: 2, panelX: 1.0, panelY: 1.2, panelStrength: 0.26 }
    });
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

    const dark = plainMat(0x0f172a, {
      wd: { kind: 'metal', grime: 0.02, bump: 0.28 }
    });
    const gold = plainMat(0xf59e0b, { metalness: 0.85, roughness: 0.2 });
    const steel = plainMat(0xdbeafe, {
      texType: 'brushedsteel', metalness: 0.9, roughness: 0.2, flatShading: false,
      wd: { kind: 'brushedsteel', grime: 0.03, bump: 0.28 }
    });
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
    const granite = plainMat(0x1e293b, {
      texType: 'granite', repeatX: 3, repeatY: 1, roughness: 0.25, flatShading: false,
      wd: { kind: 'granite', grime: 0.04, horizVar: 0.25 }
    });
    const gold = plainMat(0xfbbf24, { metalness: 0.94, roughness: 0.15, flatShading: false });
    const steel = plainMat(0x94a3b8, {
      texType: 'brushedsteel', metalness: 0.94, roughness: 0.18, flatShading: false,
      wd: { kind: 'brushedsteel', grime: 0.03, bump: 0.28 }
    });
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

    const wall = plainMat(0xe2e8f0, {
      texType: 'siding', repeatX: 3, repeatY: 2,
      wd: { kind: 'siding', grime: 0.06, pattern: 2, panelX: 1.2, panelY: 1.4, panelStrength: 0.30, bump: 0.45 }
    });
    const brass = plainMat(0xd97706, { metalness: 0.85, roughness: 0.3 });
    const wood = plainMat(0x78350f, {
      texType: 'wood', roughness: 0.35,
      wd: { kind: 'wood', grime: 0.02, bump: 0.42 }
    });
    const granite = plainMat(0x1e293b, {
      roughness: 0.25,
      wd: { kind: 'granite', grime: 0.02, horizVar: 0.22 }
    });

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

  const tierScale = sk.floorPads?.[floorIndex]?.scale ?? (sk.archetype === 'deco'
    ? decoTierScaleAtY(actualOffsetY, lobbyH, totalH, floorH)
    : 1.0);

  const b = createInteriorBuilder(sk, group, baseOffsetY, tierScale, 0.10);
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
    const deskMat = plainMat(0xf8fafc, {
      roughness: 0.35,
      wd: { kind: 'drywall', grime: 0.0, bump: 0.25 }
    });
    const legMat = plainMat(0x1e293b, { metalness: 0.8, roughness: 0.3 });
    const chairMat = plainMat(0x334155, {
      roughness: 0.8,
      wd: { kind: 'fabric', grime: 0.0 }
    });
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
    const boardMat = plainMat(0x451a03, {
      texType: 'wood', roughness: 0.25,
      wd: { kind: 'wood', grime: 0.0, bump: 0.42 }
    });
    const chairMat = plainMat(0x1e293b, {
      texType: 'fabric', roughness: 0.85,
      wd: { kind: 'fabric', grime: 0.0 }
    });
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
    const bedFrame = plainMat(0x451a03, {
      texType: 'wood', roughness: 0.35,
      wd: { kind: 'wood', grime: 0.0, bump: 0.42 }
    });
    const mattress = plainMat(0xf8fafc, {
      texType: 'fabric', roughness: 0.9,
      wd: { kind: 'fabric', grime: 0.0 }
    });
    const blanket = plainMat(0x1d4ed8, {
      texType: 'fabric', roughness: 0.85,
      wd: { kind: 'fabric', grime: 0.0 }
    });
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
  // Surveyed parcels already include the road builder's one metre verge.
  const clearance = p.noScale ? 0 : 2.5;
  // A surveyed parcel can still have a tree or utility pole at its edge.
  const minW = p.noScale && isDowntown(p) ? Math.min(baseW,26) : baseW;
  const minD = p.noScale && isDowntown(p) ? Math.min(baseD,26) : baseD;

  let w = null, d = null;
  for (const frac of [1.0, 0.94, 0.88, 0.82, 0.76, 0.70, 0.64, 0.58]) {
    const cw = Math.max(minW, Math.round(targetW * frac * 10) / 10);
    const cd = Math.max(minD, Math.round(targetD * frac * 10) / 10);
    if (footprintClear(x, z, cw, cd, clearance)) {
      w = cw; d = cd;
      break;
    }
  }
  if (w === null && footprintClear(x, z, baseW, baseD, clearance)) {
    w = baseW; d = baseD;
  }
  if (w === null) {
    console.warn('[towers] lot rejected (blocked):', p.name, x, z);
    return null;
  }

  const fm = p.a === 'round' || p.a === 'pilaster' || p.a === 'ribbon' || (p.a === 'deco' && isDowntown(p))
    ? plainMat(p.frameHex, {
        texType:'concrete', roughness:.7,
        wd:{kind:'stone', grime:.28, floorH:m.floorH, baseY:baseY+lobbyH,
          pattern:2, panelX:2.1, panelY:m.floorH/2, panelStrength:.44}
      })
    : frameMat(p.frameHex);
  const gm = glassMat(p.glassHex);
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
    const padMesh = tbx(worldRoot, plainMat(0xcbd5e1, {
      texType: 'sidewalk', repeatX: 10, repeatY: 10, roughness: 0.85,
      wd: { kind: 'sidewalk', grime: 0.18, horizVar: 0.42, pattern: 2, panelX: 2.0, panelY: 2.0, panelStrength: 0.34 }
    }),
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

  const lobbyFrame = [];
  const sideWinSpan = d - 2 * pierW;
  for (const s of [-1, 1]) {
    const wx = s * (w / 2 - T / 2);
    xform(lobbyFrame, wx, sillH / 2, 0, T, sillH, d);
    xform(lobbyFrame, wx, lobbyH - headH / 2, 0, T, headH, d);
    for (const sz of [-1, 1]) {
      xform(lobbyFrame, wx, winCenterY, sz * (d / 2 - pierW / 2), T, winH, pierW);
    }
    addLobbyWindow(wx, 0, 0, sideWinSpan);
  }

  const backInnerW = w - 2 * T;
  const backWinSpan = w - 2 * pierW;
  const backZ = -d / 2 + T / 2;
  xform(lobbyFrame, 0, sillH / 2, backZ, backInnerW, sillH, T);
  xform(lobbyFrame, 0, lobbyH - headH / 2, backZ, backInnerW, headH, T);
  for (const sx of [-1, 1]) {
    const cornerExt = Math.max(0.05, pierW - T);
    xform(lobbyFrame, sx * (w / 2 - T - cornerExt / 2), winCenterY, backZ, cornerExt, winH, T);
  }
  addLobbyWindow(0, backZ, backWinSpan, 0);

  const frontZ = d / 2 - T / 2;
  const frontSegSpan = segW - T;
  const frontWinSpan = Math.max(0, segW - pierW - jambW);
  for (const s of [-1, 1]) {
    const segCenterX = s * (DW / 2 + frontSegSpan / 2);
    xform(lobbyFrame, segCenterX, sillH / 2, frontZ, frontSegSpan, sillH, T);
    xform(lobbyFrame, segCenterX, lobbyH - headH / 2, frontZ, frontSegSpan, headH, T);

    const cornerExt = Math.max(0.05, pierW - T);
    xform(lobbyFrame, s * (w / 2 - T - cornerExt / 2), winCenterY, frontZ, cornerExt, winH, T);
    xform(lobbyFrame, s * (DW / 2 + jambW / 2), winCenterY, frontZ, jambW, winH, T);

    if (frontWinSpan > 0.35) {
      const winCenterX = s * (DW / 2 + jambW + frontWinSpan / 2);
      addLobbyWindow(winCenterX, frontZ, frontWinSpan, 0);
    }
  }
  xform(lobbyFrame, 0, lobbyH - headH / 2, frontZ, DW, headH, T);

  flushInstances(g, UNIT_BOX, fm, lobbyFrame, { cast: true, recv: true });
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
  if (p.a === 'deco' || p.a === 'round') {
    const tiers = getDecoTiers({ lobbyH, h, floorH: m.floorH });
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];
      const tw = w * tier.scale;
      const td = d * tier.scale;
      const tx0 = x - tw / 2, tx1 = x + tw / 2;
      const tz0 = z - td / 2, tz1 = z + td / 2;
      if (p.a === 'round') {
        const r=Math.min(tw,td)/2;
        for(let j=0;j<32;j++) {
          const a=j*Math.PI/16, c=Math.cos(a), s=Math.sin(a);
          const hx=r*Math.tan(Math.PI/32)+.06, hz=T/2;
          const ex=Math.abs(c)*hx+Math.abs(s)*hz, ez=Math.abs(s)*hx+Math.abs(c)*hz;
          const cx=x+s*r, cz=z+c*r;
          const wall=S(cx-ex,cx+ex,baseY+tier.y0,baseY+tier.y1,cz-ez,cz+ez,'tower_wall',false);
          wall.oriented={c,s,hx,hz};
        }
      } else addShaftPerimeterColliders(tx0, tx1, baseY + tier.y0, baseY + tier.y1, tz0, tz1);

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

  // ---- exterior shaft + podium + roof -----------------------------------
  const lod = new THREE.Group();
  A.shaft(g, { ...p, w, d, h, lobbyH, floorH: m.floorH }, fm, gm, lod);
  addGroundPodium(g, lod, p, w, d, lobbyH, headH, fm);

  const topW = (p.a === 'round' ? Math.min(w,d) : w) * topScale;
  const topD = (p.a === 'round' ? Math.min(w,d) : d) * topScale;
  const topMinX = x - topW / 2, topMaxX = x + topW / 2;
  const topMinZ = z - topD / 2, topMaxZ = z + topD / 2;

  if (p.a==='round') {
    const radius=Math.min(topW,topD)/2+.28;
    const roof=new THREE.Mesh(tGeo(new THREE.CylinderGeometry(radius,radius,.55,48)),fm);
    roof.position.y=h+.275;
    g.add(roof);
  } else tbx(g, fm, 0, h + 0.275, 0, topW + 0.56, 0.55, topD + 0.56);
  S(topMinX, topMaxX, baseY + h, baseY + h + 0.55, topMinZ, topMaxZ, 'skyscraper_roof', true);

  // ---- lobby entrance signage (LOD) -------------------------------------
  neon(lod, p.name, 0, lobbyH - headH * 0.5, d / 2 + 0.08, '#090d14', '#38bdf8', Math.min(w - 2, 9.6), 0.82);

  // ---- roof dressing + crown + tapered mast -----------------------------
  const crownKey = p.crown || (p.heli ? 'helipad' : 'block');
  const radEst = Math.min(6.8, Math.max(4.6, Math.min(topW, topD) * 0.25));
  const avoidRad = crownKey === 'helipad' ? radEst + 1.2 : Math.max(topW, topD) * 0.36;
  addRooftopEquipment(g, lod, topW, topD, h, fm, avoidRad, p.a === 'round');

  (CROWNS[crownKey] || CROWNS.block)(g, { ...p, w: topW, d: topD, h, lobbyH }, lod, fm);

  const mastSteel = plainMat(0xcbd5e1, { texType: 'brushedsteel', metalness: 0.80, roughness: 0.26, flatShading: false });
  if (crownKey !== 'sail' && crownKey !== 'crown' && crownKey !== 'pyramid') {
    const inset = p.a === 'round' ? Math.SQRT1_2 : 1;
    addMastAssembly(g, lod, (topW / 2 - 1.35)*inset, h + 0.55, (-topD / 2 + 1.35)*inset, 11.5, mastSteel);
  }

  const liftRing = new THREE.Mesh(tGeo(new THREE.RingGeometry(0.85, 1.15, 20)),
    tMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })));
  liftRing.rotation.x = -Math.PI / 2;
  liftRing.position.set(0, h + 0.60, topD / 2 - 1.8);
  lod.add(liftRing);

  // Keep the independently streamed trim, beacons and lift separate.
  batchStaticGroup(g);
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
      const setback = p.a === 'deco' || p.a === 'round' ? decoTierScaleAtY(fy - baseY, lobbyH, h, m.floorH) : 1;
      // Fit the streamed furniture and lift inside the round shell.
      const fScale = p.a === 'round' && i>0 ? setback*Math.min(w,d)/Math.hypot(w,d) : setback;
      return {
        i, y: fy, scale: fScale,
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
  if (sk.hardwareSeller) {
    const b=createInteriorBuilder(sk,group);
    b.addElevatorBank(sk.lobbyH,true);
    b.addCeilingAndColumns(sk.lobbyH,3.4);
    neon(group,'HARBOR COMPUTER HARDWARE',0,3.66,sk.d/2+.26,'#09263b','#78faff',10,.92);
    neon(group,'CHIP SALES • FLOOR 2',0,3.78,b.zMin+1.7,'#09263b','#78faff',5.4,.68);
    for (const side of [-1,1]) {
      for (const z of [-2,2]) {
        const x=side*(sk.w/2-1.9);
        b.box(x,1.2,z,.78,2.24,.91,plainMat(0x182330),{tag:'server_rack'});
        const trays=new THREE.Mesh(geo('rackTrays'),plainMat(0x485665));
        trays.position.set(x,.08,z);
        group.add(trays);
        b.box(x+.34,1.2,z+.54,.03,1.88,.02,plainMat(0x38bdf8),{solid:false});
      }
      const x=side*3.4;
      b.box(x,.55,3,2.6,.95,1,plainMat(0x253849));
      b.box(x,1.07,3,2.7,.09,1.1,plainMat(0xdbeafe));
      for(const offset of [-.65,.65]) {
        b.box(x+offset,1.24,3,.1,.25,.12,plainMat(0x142230),{solid:false});
        b.box(x+offset,1.62,3,1,.62,.09,plainMat(0x142230),{solid:false});
        b.box(x+offset,1.62,3.05,.94,.56,.02,plainMat(0x0891b2),{solid:false});
      }
    }
    const seller=sk.hardwareSeller(), pad=sk.floorPads[2];
    seller.position.set(0,pad.y-sk.baseY+.1,3.4);
    seller.name='Harbor Hardware clerk';
    group.add(seller);
    registerSeller(pad,sk.z);
    b.flush();
    return b.specs;
  }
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
  if (glassUvTex) { glassUvTex.dispose(); glassUvTex = null; }
  unitPlaneGeo = null;
  for (const g of towerGeos) g.dispose();
  for (const m of towerMats) {
    if (m.map && m.map.isCanvasTexture) m.map.dispose();
    m.dispose();
  }
  towerGeos.length = 0; towerMats.length = 0;
}

export const TOWER_BUILDERS = { tower: buildTower };
export default TOWER_BUILDERS;
