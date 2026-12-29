import * as THREE from 'three';
import { addMaterialEffect } from './gpu.js';
import { stone } from './gpuWorld/surfaces.js';
import { loadTexture } from './assets.js';
import { applyWetnessShader } from './weather.js';

export function fractureTexture() {
  return loadTexture('assets/textures/fracture_slopes.png', { colorSpace: THREE.NoColorSpace });
}

// PolyhedronGeometry is triangle soup. Join normals across shallow breaks,
// preserving the hard planes of the stone and the original UV seam.
export function finishRockGeometry(geo) {
  geo.computeVertexNormals();
  const { position, normal } = geo.attributes;
  const corners = new Map();
  for (let i = 0; i < position.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(position, i);
    const key = p.multiplyScalar(1e5).round().toArray().join(',');
    if (!corners.has(key)) corners.set(key, []);
    corners.get(key).push({ i, n: new THREE.Vector3().fromBufferAttribute(normal, i) });
  }
  const smooth = new THREE.Vector3();
  for (const group of corners.values()) for (const { i, n } of group) {
    smooth.set(0, 0, 0);
    for (const neighbor of group) {
      // Blend coplanar triangles. Keep progressively less of the adjacent
      // face as the dihedral opens, until a fracture becomes a crisp ledge.
      const blend = THREE.MathUtils.smoothstep(n.dot(neighbor.n), .22, .86);
      smooth.addScaledVector(neighbor.n, blend);
    }
    smooth.normalize();
    normal.setXYZ(i, smooth.x, smooth.y, smooth.z);
  }
  return geo;
}

// The distant mesh and close-up silhouette share the same large planes.
export function outcropGeometry(distant = false) {
  const g = new THREE.DodecahedronGeometry(.5, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const split = x + .27 * z > .05 ? 1 : 0;
    const ledge = .43 + .18 * z - .11 * split;
    const scale = 1.09 + .09 * Math.sin(12 * x + 8 * z) - .11 * y;
    pos.setXYZ(i, x * scale + y * .14, Math.min(y * 1.17, ledge), z * scale - .05 * split);
  }
  if (distant) return finishRockGeometry(g);
  // Subdivide within each face without projecting back onto a sphere.
  // Matching midpoints get the same chip on both sides of a seam.
  const vertices = [];
  function split(a,b) {
    const p = a.clone().add(b).multiplyScalar(.5);
    const cut = Math.sin(23*p.x + 31*p.z + 16*p.y);
    p.multiplyScalar(1 + .071*cut);
    p.y += .013*Math.sin(41*p.z - 28*p.x);
    return p;
  }
  const point = i => new THREE.Vector3().fromBufferAttribute(pos,i);
  for(let i=0;i<pos.count;i+=3) {
    const a=point(i), b=point(i+1), c=point(i+2);
    const ab=split(a,b), bc=split(b,c), ca=split(c,a);
    vertices.push(a,ab,ca, ab,b,bc, ca,bc,c, ab,bc,ca);
  }
  g.dispose();
  return finishRockGeometry(new THREE.BufferGeometry().setFromPoints(vertices));
}

export function cliffGeometry(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d, 22, 13, 7).toNonIndexed();
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ridge = Math.sin(x * 1.3 + y * .18) * Math.cos(z * .75 + y * .3);
    const bed = Math.sin(y * 2 + .28 * x - .18 * z);
    const edge = Math.max(0, Math.abs(x) + Math.abs(z) - (w + d) * .5 + 1.45);
    const cap = Math.max(0, y - h * .5 + 1.3);
    const inset = edge * .43 + cap * .39 + .19 * (1 - ridge) + .12 * (1 - bed);
    pos.setXYZ(i, x * (1 - inset / w), y + .23 * ridge - edge * .21, z * (1 - inset * 2 / d));
  }
  return finishRockGeometry(g);
}

// Same world-space fracture field for terrain, boulders and the waterfall
// face. Project the signed slopes before combining them so opposing axes
// don't flip the illumination. Ignore negligible projections continuously.
export const stoneReliefGLSL = `
  uniform sampler2D uFracture;
  vec3 stoneWeights(vec3 n) {
    vec3 w = n*n;
    w = max(w*w - .022, vec3(0.));
    return w / (w.x + w.y + w.z);
  }
  vec4 stoneRelief(vec3 p, vec3 dx, vec3 dy, vec3 w) {
    vec4 r = vec4(0.);
    vec3 t;
    if (w.x > 0.) {
      t = textureGrad(uFracture, p.zy, dx.zy, dy.zy).rgb;
      r += vec4(0., t.g * 2. - 1., t.r * 2. - 1., t.b) * w.x;
    }
    if (w.y > 0.) {
      t = textureGrad(uFracture, p.xz, dx.xz, dy.xz).rgb;
      r += vec4(t.r * 2. - 1., 0., t.g * 2. - 1., t.b) * w.y;
    }
    if (w.z > 0.) {
      t = textureGrad(uFracture, p.xy, dx.xy, dy.xy).rgb;
      r += vec4(t.rg * 2. - 1., 0., t.b) * w.z;
    }
    return r;
  }`;

export function stoneMaterial(color, map) {
  const mat = new THREE.MeshStandardMaterial({ color, map, roughness: .84, envMapIntensity: .34 });
  mat.userData.shared = mat.userData.noBump = mat.userData.authoredPBR = true;
  mat.customProgramCacheKey = () => 'aura-stone-v1';
  addMaterialEffect(mat, node => stone(node, fractureTexture()), 'stone');
  // Reuse the weather shader's inverse-transpose normals and world positions
  // for non-uniformly scaled instances and keep its rain and snow response.
  applyWetnessShader(mat, 'rock');
  const wet = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    wet(shader, renderer);
    shader.uniforms.uFracture = { value: fractureTexture() };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${stoneReliefGLSL}`)
      .replace('#include <map_fragment>', `
        vec3 stoneN = normalize(vWetWorldNorm);
        vec3 stoneW = stoneWeights(stoneN);
        vec3 stoneP = vWetWorldPos * .235;
        vec3 stoneDx = dFdx(stoneP), stoneDy = dFdy(stoneP);
        vec4 fracture = stoneRelief(stoneP, stoneDx, stoneDy, stoneW);
        float relief = clamp(fracture.a, 0., 1.);
        vec3 grain = vec3(0.);
        #ifdef USE_MAP
          if (stoneW.x > 0.) grain += textureGrad(map, stoneP.zy, stoneDx.zy, stoneDy.zy).rgb * stoneW.x;
          if (stoneW.y > 0.) grain += textureGrad(map, stoneP.xz, stoneDx.xz, stoneDy.xz).rgb * stoneW.y;
          if (stoneW.z > 0.) grain += textureGrad(map, stoneP.xy, stoneDx.xy, stoneDy.xy).rgb * stoneW.z;
        #endif
        float cavity = mix(.21, 1., smoothstep(.055, .49, relief));
        diffuseColor.rgb *= (.63 + 3.1 * grain) * (.61 + .76 * relief) * cavity;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (.47 - relief) * .56, .57, .98);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 slope = fracture.xyz - stoneN * dot(fracture.xyz, stoneN);
        normal = normalize(normal - mat3(viewMatrix) * slope * .87);`);
  };
  return mat;
}
