import * as THREE from 'three';
import { addMaterialEffect } from '../gpu.js';
import { plank } from '../gpuWorld/surfaces.js';
import { loadTexture, syncBrightnessBump } from '../assets.js';
import { applyWetnessShader } from '../weather.js';

const finishes = {
  oak:     { color: 0xe7e4e8, roughness: 0.50 },
  walnut:  { color: 0xd6c1b9, roughness: 0.46 },
  deck:    { color: 0xe5ded6, roughness: 0.82, exposed: true },
  aged:    { color: 0xb1b7c7, roughness: 0.89, exposed: true },
  wet:     { color: 0x9396a0, roughness: 0.37, exposed: true }
};
const materials = new Map();

// The photo has ten horizontal boards. Project in metres in each building's
// frame so landings line up and narrow treads sample just a few boards.
// This also works after static merging, without cloning textures per slab.
function projectPlanks(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
    #include <uv_vertex>
    mat4 plankFrame = modelMatrix;
    #ifdef USE_INSTANCING
      plankFrame = plankFrame * instanceMatrix;
    #endif
    vec3 wp = (plankFrame * vec4(position, 1.0)).xyz;
    vec3 pBoard = vec3(dot(wp, normalize(plankFrame[0].xyz)),
                       dot(wp, normalize(plankFrame[1].xyz)),
                       dot(wp, normalize(plankFrame[2].xyz)));
    vec3 face = abs(normal);
    vec2 boardUv = face.y > max(face.x, face.z)
      ? vec2(pBoard.x + pBoard.y * 0.71, -pBoard.z)
      : vec2(face.x > face.z ? pBoard.z : pBoard.x, pBoard.y);
    boardUv /= vec2(3.2, 2.1);
    #ifdef USE_MAP
      vMapUv = boardUv;
    #endif
    #ifdef USE_NORMALMAP
      vNormalMapUv = boardUv;
    #endif
    #ifdef USE_BUMPMAP
      vBumpMapUv = boardUv;
    #endif
    #ifdef USE_ROUGHNESSMAP
      vRoughnessMapUv = boardUv;
    #endif
  `);
}

export function plankMaterial(finish = 'deck', color = finishes[finish].color) {
  const key = finish + '/' + color;
  if (materials.has(key)) return materials.get(key);
  const { roughness, exposed } = finishes[finish];
  const map = loadTexture('assets/textures/planks.png');
  map.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ color, map, roughness });
  mat.userData.shared = mat.userData.authoredPBR = true;
  mat.onBeforeCompile = projectPlanks;
  addMaterialEffect(mat, plank, 'planks');
  mat.customProgramCacheKey = () => 'plank-projection-v1';
  if (exposed) applyWetnessShader(mat, 'wood');
  syncBrightnessBump(mat);
  materials.set(key, mat);
  return mat;
}
