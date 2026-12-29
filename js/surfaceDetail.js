import * as THREE from 'three';
import { addMaterialEffect, GPU } from './gpu.js';
import { finish } from './gpuWorld/surfaces.js';

// [baked tile, metres per repeat, albedo variation, roughness variation,
// normal strength]. A zero period follows the object's existing colour UVs.
// Pigmented finishes retain the artist's base colour, including vertex tint.
const profiles = {
  road:        ['road', 0, .12, .40, 1],
  brick:       ['brick', 0, .18, .26, 1],
  planks:      ['planks', 0, .10, .46, 1],
  marble:      ['marble', 3.6, .22, .29, .62],
  fabric:      ['cloth', .78, .55, .22, .82],
  leather:     ['plaster', .34, .32, .34, .64],
  wood:        ['wood', 1.35, 1.12, .36, 1],
  brushedsteel:['metal', .92, .40, .54, .78],
  metal:       ['metal', 1.2, .55, .46, 1],
  paint:       ['paint', .46, .38, .26, .74],
  porcelain:   ['paint', .62, .14, .14, .34],
  plaster:     ['plaster', 1.62, .59, .29, .87],
  drywall:     ['plaster', 1.12, .37, .20, .52],
  earth:       ['concrete', 1.8, .87, .28, 1.24],
  concrete:    ['concrete', 3.3, .80, .36, 1],
  granite:     ['concrete', 1.46, 1.28, .31, .28],
  siding:      ['siding', 1.84, .86, .38, .89],
  shingles:    ['shingles', 2.48, 1.16, .39, 1.21],
  tile:        ['tile', 2.32, 1.04, .73, .90],
  stone:       ['stone', 3.36, .98, .36, 1],
  cobblestone: ['cobblestone', 2.72, 1.17, .44, 1],
  sidewalk:    ['sidewalk', 4.2, 1.06, .43, 1],
  asphalt:     ['road', 5.2, 1.02, .36, 1]
};

const bySource = {
  'assets/textures/planks.png': 'planks',
  'assets/textures/road.png': 'road',
  'assets/textures/brick.png': 'brick',
  'assets/textures/marble.png': 'marble',
  'assets/textures/concrete.png': 'concrete',
  'assets/textures/cloth.png': 'fabric'
};

export function hasSurface(kind) {
  return Object.hasOwn(profiles, kind);
}

// Map the dominant face in metres. This also covers merged, UV-less props.
// Furniture uses model coordinates so the grain follows a moving door.
const projection = /* glsl */ `
  #ifdef USE_NORMALMAP
    #ifdef AURA_LOCAL_FINISH
      vec3 surfacePoint = position;
      vec3 surfaceFace = abs(normal);
    #elif defined(AURA_WEATHER_FINISH)
      // Weather already computed the world point and inverse-transpose
      // normal, including nonuniform scale on sloped roof instances.
      vec3 surfacePoint = vWetWorldPos;
      vec3 surfaceFace = abs(vWetWorldNorm);
    #else
      mat4 surfaceFrame = modelMatrix;
      #ifdef USE_INSTANCING
        surfaceFrame *= instanceMatrix;
      #endif
      vec3 surfacePoint = (surfaceFrame * vec4(position,1.)).xyz;
      vec3 surfaceFace = abs(mat3(surfaceFrame) * normal);
    #endif
    vec2 faceUV = surfaceFace.y > max(surfaceFace.x,surfaceFace.z)
      ? surfacePoint.xz : vec2(surfaceFace.x > surfaceFace.z ? surfacePoint.z : surfacePoint.x, surfacePoint.y);
    vNormalMapUv = faceUV * uFinish.x;
    #ifdef USE_MAP
      vMapUv = vNormalMapUv;
    #endif
  #endif
  #include <project_vertex>
`;

function install(mat, scale) {
  const before = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  const settings = mat.__finish = new THREE.Vector4();
  if (GPU) {
    mat.userData.gpuFinish = settings;
    addMaterialEffect(mat, finish, !scale ? 'finish:uv' : mat.userData.localFinish ? 'finish:local' : 'finish:world');
  }
  mat.customProgramCacheKey = () => key + (mat.normalMap?.userData.surfaceNormal
    ? '|finish:' + (mat.__wallDetail ? 'wall' : !settings.x ? 'uv' : mat.userData.localFinish ? 'local' : 'world')
    : '');
  mat.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    if (!mat.normalMap?.userData.surfaceNormal) return;
    shader.uniforms.uFinish = { value: settings };
    if (!mat.__wallDetail && settings.x) {
      const frame = mat.userData.localFinish ? '#define AURA_LOCAL_FINISH\n'
        : shader.uniforms.uWetness ? '#define AURA_WEATHER_FINISH\n' : '';
      shader.vertexShader = frame + 'uniform vec4 uFinish;\n'
        + shader.vertexShader.replace('#include <project_vertex>', projection);
    } else if (!mat.__wallDetail && mat.map) {
      // Read the final UV after any non-uniform repeats (terrain patches)
      // and builder-specific projections (stripes, decking and treads).
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
        'vNormalMapUv = vMapUv;\n#include <project_vertex>');
    }
    // Reuse the same filtered tap for normal, height, colour and gloss.
    // Shade before weather so standing water can still override the dry gloss.
    const uv = mat.__wallDetail ? 'wdUvP' : 'vNormalMapUv';
    shader.fragmentShader = '#define AURA_RELIEF\nuniform vec4 uFinish;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        vec4 finishSample = texture2D(normalMap, ${uv});
        float finishHeight = finishSample.a - uFinish.w;
        diffuseColor.rgb *= max(.25, 1. + finishHeight * uFinish.y);
        roughnessFactor = clamp(roughnessFactor - finishHeight * uFinish.z, .07, 1.);
      `)
      .replace('#include <normal_fragment_maps>', `
        vec3 finishNormal = finishSample.xyz * 2. - 1.;
        finishNormal.xy *= normalScale;
        normal = normalize(tbn * finishNormal);
      `);
  };
}

// Only manage our own normal slot. Studio overrides, imported maps, cutouts
// and custom bump shaders retain their original texture and shader paths.
export function syncSurface(mat, enabled, loadTexture) {
  if (!mat.isMeshStandardMaterial) return false;
  const owned = mat.normalMap?.userData.surfaceNormal;
  if ((mat.normalMap && !owned) || (mat.bumpMap && !mat.bumpMap.userData.lumaBump)) return false;
  const source = mat.map && bySource[mat.map.userData.src];
  const kind = mat.map ? (source === 'road' && mat.userData.finish === 'asphalt' ? 'asphalt' : source) : mat.userData.finish;
  if (!enabled || !hasSurface(kind) || mat.userData.noBump) {
    if (owned) { mat.normalMap = null; mat.needsUpdate = true; }
    return false;
  }
  const [tile, metres, contrast, spread, strength] = profiles[kind];
  const normal = loadTexture('assets/textures/surfaces/' + tile + '.png', {colorSpace:THREE.NoColorSpace});
  normal.userData.surfaceNormal = true;
  normal.anisotropy = 2;
  const projected = !mat.map || mat.userData.finish === kind;
  const scale = projected && metres ? 1 / metres : 0;
  if (!mat.__finish) install(mat, scale);
  if (mat.normalMap !== normal || mat.__finish.x !== scale || mat.bumpMap) mat.needsUpdate = true;
  mat.normalMap = normal;
  mat.normalScale.setScalar(strength * (mat.userData.reliefStrength ?? 1));
  mat.bumpMap = null;
  mat.__finish.set(scale, mat.map ? Math.min(.15, contrast) : contrast, spread, .55);
  return true;
}
