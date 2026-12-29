import { treeTime, disposeTrees, setTreeBark, shrubPart, transmit } from './trees.js';
import { addMaterialEffect } from '../gpu.js';
import { bark, canopy, frond } from '../gpuWorld/vegetation.js';
import * as THREE from 'three';
import { loadTexture, bumpFromBrightness } from '../assets.js';
import { onGraphicsTier } from '../engine.js';
import { gameState } from '../state.js';
import { defineMaterial } from '../worldkit.js';

let barkTex = null, leafTex = null;
let barkM = null, leafM = null, birchM = null, foliageDarkM = null, pineBoughM = null, pineBoughDarkM = null, pineSnowM = null;

const windUniforms = { uTime: treeTime };

let lastElapsed = 0;

export function tick(elapsed) {
  if (!Number.isFinite(elapsed)) return;
  lastElapsed = elapsed;
  windUniforms.uTime.value = elapsed;
}

let _barkRetryT = 0;
export function updateFoliage(dt) {
  if (!Number.isFinite(dt)) return;
  _barkRetryT += dt;
  if (_barkRetryT > 2.5) { _barkRetryT = 0; refreshBarkRelief(gameState.settings?.graphics, false); }
  lastElapsed += dt;
  windUniforms.uTime.value = lastElapsed;
}

// [PATCHED: leaf-spruce-skirt-v8]
function applyFoliageShader(material, isPineBough = false, isSnow = false) {
  addMaterialEffect(material, (node, source, sun) => canopy(node, isPineBough, isSnow, treeTime, sun),
    'canopy:' + [isPineBough,isSnow]);
  material.customProgramCacheKey = () => (
    isSnow ? 'gta-pine-snow-v8' : (isPineBough ? 'gta-pine-skirt-v8' : 'gta-leaf-cutout-v8')
  );

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec2 vLeafUv;
        varying vec2 vRawUv;
        varying vec3 vLeafTint;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;

        float leafHash13(vec3 p3) {
          p3 = fract(p3 * 0.1031);
          p3 += dot(p3, p3.zyx + 31.32);
          return fract((p3.x + p3.y) * p3.z);
        }

        vec2 leafHash23(vec3 p3) {
          p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yxz + 33.33);
          return fract((p3.xx + p3.yz) * p3.zy);
        }`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vRawUv = uv;
        float nFlutterPhase = dot(position, vec3(4.3, 5.1, 3.9)) + (uv.x + uv.y) * 6.0;
        float nFlutterA = sin(uTime * 1.8 + nFlutterPhase);
        objectNormal = normalize(objectNormal + vec3(nFlutterA * 0.018, 0.0, -nFlutterA * 0.018));`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>

        vec4 treeOrigin4 = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          treeOrigin4 = instanceMatrix * treeOrigin4;
        #endif
        treeOrigin4 = modelMatrix * treeOrigin4;

        vec4 leafWorld4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          leafWorld4 = instanceMatrix * leafWorld4;
        #endif
        leafWorld4 = modelMatrix * leafWorld4;
        vec3 leafWorldPos = leafWorld4.xyz;

        vec3 treeSeed = treeOrigin4.xyz;
        if (length(treeSeed) < 0.001) {
          treeSeed = floor(leafWorldPos * 0.15) * 6.66;
        }

        float randAngle = leafHash13(treeSeed) * 6.2831853;
        vec2 randOffset = leafHash23(treeSeed + 17.3) * 4.0;
        float randScale = mix(0.80, 1.30, leafHash13(treeSeed + 41.7));

        ${isPineBough ? `
        // Exact integer X repeat wraps seamlessly around cone circumference
        vLeafUv = vec2(uv.x * 5.0, uv.y * 2.0) + randOffset;

        // Gentle seamless radial bough flare & droop along cone rim (exact integer harmonics)
        float coneTheta = uv.x * 6.2831853;
        float lobeV = (sin(coneTheta * 5.0 + 0.4) * 0.5 + 0.5) * 0.62
                    + (sin(coneTheta * 8.0 + 2.1) * 0.5 + 0.5) * 0.38;
        float rimW = 1.0 - smoothstep(0.0, 0.68, uv.y);
        vec2 horizN = vec2(objectNormal.x, objectNormal.z);
        float hLen = length(horizN);
        if (objectNormal.y > -0.45 && hLen > 0.14) {
          transformed.xz += (horizN / hLen) * (lobeV * 0.12 - 0.03) * rimW;
          transformed.y -= lobeV * 0.10 * rimW;
        }
        ` : `
        vec2 centeredUv = uv - 0.5;
        float s = sin(randAngle);
        float c = cos(randAngle);
        vec2 rotatedUv = vec2(
          centeredUv.x * c - centeredUv.y * s,
          centeredUv.x * s + centeredUv.y * c
        ) + 0.5;
        vLeafUv = rotatedUv * (2.0 * randScale) + randOffset;
        `}

        float tintRand = leafHash13(treeSeed + 73.1);
        float shadeRand = leafHash13(treeSeed + 19.8);
        vec3 warmTint = vec3(1.06, 1.02, 0.86);
        vec3 coolTint = vec3(0.84, 0.99, 0.94);
        float canopyVar = sin(leafWorldPos.x * 1.4 + leafWorldPos.y * 1.9 + leafWorldPos.z * 1.2) * 0.05;
        vLeafTint = mix(coolTint, warmTint, tintRand) * mix(0.86, 1.08, shadeRand) + canopyVar;

        float windGust = sin(uTime * 0.65 + leafWorldPos.x * 0.08 + leafWorldPos.z * 0.07) * 0.5 + 0.5;
        float gustStrength = 0.35 + 0.65 * windGust;
        float windWeight = ${isPineBough ? 'mix(1.0, 0.25, uv.y)' : '1.0'};

        float swayX = sin(uTime * 1.05 + leafWorldPos.x * 0.22 + randAngle) * 0.014 * gustStrength * windWeight;
        float swayZ = cos(uTime * 0.90 + leafWorldPos.z * 0.22 + randAngle * 1.3) * 0.012 * gustStrength * windWeight;

        float flutterPhase = dot(position, vec3(5.1, 6.3, 4.7)) + (uv.x + uv.y) * 8.0;
        float flutterX = sin(uTime * 3.1 + flutterPhase) * 0.004 * gustStrength * windWeight;
        float flutterY = sin(uTime * 3.6 + flutterPhase * 1.19) * 0.003 * gustStrength * windWeight;
        float flutterZ = cos(uTime * 3.4 + flutterPhase * 0.87) * 0.004 * gustStrength * windWeight;

        vec3 windOffset = vec3(swayX + flutterX, flutterY, swayZ + flutterZ);
        transformed += windOffset;
        vLeafWorldPos = leafWorldPos + windOffset;

        vec3 worldNorm = objectNormal;
        #ifdef USE_INSTANCING
          worldNorm = mat3(instanceMatrix) * worldNorm;
        #endif
        vLeafWorldNormal = normalize(mat3(modelMatrix) * worldNorm);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vLeafUv;
        varying vec2 vRawUv;
        varying vec3 vLeafTint;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `float leafDarkTrans = 0.0;
        #ifdef USE_MAP
          float camDist = length(cameraPosition - vLeafWorldPos);
          float nearDetail = 1.0 - smoothstep(24.0, 80.0, camDist);

          float aCut = 0.36;
          #ifdef USE_ALPHATEST
            aCut = alphaTest;
          #endif

          ${isPineBough ? (isSnow ? `
          if (vLeafWorldNormal.y < -0.45) discard;
          float theta = vRawUv.x * 6.2831853;
          float w1 = sin(theta * 5.0 + 0.4) * 0.5 + 0.5;
          float w2 = sin(theta * 8.0 + 2.1) * 0.5 + 0.5;
          float w3 = sin(theta * 13.0 - 1.3) * 0.5 + 0.5;
          float primary = pow(max(mix(w1, w2, 0.42), 0.0001), 0.72);
          float cutY = (1.0 - primary) * 0.38 + (1.0 - w3) * 0.14;
          if (vRawUv.y < cutY + 0.24) discard;
          vec3 N = normalize(vLeafWorldNormal);
          float snowVar = 0.90 + 0.10 * sin(vLeafWorldPos.x * 3.1 + vLeafWorldPos.z * 2.7);
          float crownLight = mix(0.76, 1.06, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
          diffuseColor.rgb *= vec3(0.92, 0.95, 0.99) * snowVar * crownLight;
          ` : `
          // Discard flat bottom cone cap cleanly so trunk & woody limbs show underneath
          if (vLeafWorldNormal.y < -0.45) discard;

          vec4 tex0 = texture2D(map, vLeafUv);
          float texLum = dot(tex0.rgb, vec3(0.2126, 0.7152, 0.0722));
          float pLum = sqrt(max(texLum, 0.0));

          // Seamless integer-harmonic radiating boughs + sub-shoots + needle fringe
          float theta = vRawUv.x * 6.2831853;
          float w1 = sin(theta * 5.0 + 0.4) * 0.5 + 0.5;
          float w2 = sin(theta * 8.0 + 2.1) * 0.5 + 0.5;
          float w3 = sin(theta * 13.0 - 1.3) * 0.5 + 0.5;
          float w4 = cos(theta * 23.0 + 0.8) * 0.5 + 0.5;
          float w5 = sin(theta * 37.0 - 2.4) * 0.5 + 0.5;

          float primary = pow(max(mix(w1, w2, 0.42), 0.0001), 0.72);
          float subBranch = w3 * 0.65 + w4 * 0.35;
          float fringe = w4 * 0.55 + w5 * 0.45;

          float cutY = (1.0 - primary) * 0.38
                     + (1.0 - subBranch) * 0.16
                     + (1.0 - fringe) * 0.08 * nearDetail;
          float edgeZone = 1.0 - smoothstep(0.0, 0.62, vRawUv.y);
          float texBreak = (1.0 - smoothstep(0.10, 0.55, pLum)) * 0.14 * edgeZone;
          if (vRawUv.y < cutY + texBreak) discard;

          // Subtle see-through pinholes strictly in darkest texture gaps (fades cleanly at distance)
          float innerGapZone = smoothstep(0.10, 0.52, 1.0 - vRawUv.y);
          float darkMask = 1.0 - smoothstep(0.05, 0.25, pLum);
          float pinholeAmt = darkMask * nearDetail * mix(0.22, 0.58, innerGapZone);
          if (pinholeAmt > 0.08) {
            vec4 texHole = texture2D(map, vLeafUv * 2.1 + vec2(0.37, 0.59));
            float holeLum = sqrt(max(dot(texHole.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0));
            if (tex0.a * (1.0 - pinholeAmt * (1.0 - smoothstep(0.05, 0.28, holeLum))) < aCut) discard;
          } else if (tex0.a < aCut * mix(0.55, 0.95, nearDetail)) {
            discard;
          }

          // Sculptural bough-ridge shading + tier-to-tier ambient occlusion
          float ridgeLight = mix(0.68, 1.14, smoothstep(0.15, 0.90, primary * 0.72 + subBranch * 0.28));
          float tipLight = mix(1.08, 0.62, smoothstep(0.12, 0.85, vRawUv.y));
          float notchAO = smoothstep(cutY, cutY + 0.14, vRawUv.y);
          vec3 N = normalize(vLeafWorldNormal);
          float crownLight = mix(0.76, 1.08, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
          float sideShade = gl_FrontFacing ? 1.0 : 0.62;
          float totalShade = ridgeLight * tipLight * mix(0.84, 1.0, notchAO) * crownLight * sideShade;
          vec3 shadeHue = mix(vec3(0.82, 0.96, 1.02), vec3(1.04, 1.03, 0.90), primary);

          leafDarkTrans = darkMask * (gl_FrontFacing ? 1.0 : 0.45);
          diffuseColor.rgb *= tex0.rgb * vLeafTint * shadeHue * totalShade;
          `) : `
          vec4 tex0 = texture2D(map, vLeafUv);
          float texLum = dot(tex0.rgb, vec3(0.2126, 0.7152, 0.0722));
          float pLum = sqrt(max(texLum, 0.0));

          float darkMask = 1.0 - smoothstep(0.06, 0.24, pLum);
          if (darkMask * nearDetail > 0.08) {
            vec4 texHole = texture2D(map, vLeafUv * 1.85 + vec2(0.37, 0.59));
            float holeLum = sqrt(max(dot(texHole.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0));
            float pinHole = darkMask * nearDetail * (1.0 - smoothstep(0.06, 0.24, holeLum)) * 0.54;
            if (tex0.a * (1.0 - pinHole) < aCut) discard;
          } else if (tex0.a < aCut * mix(0.70, 1.0, nearDetail)) {
            discard;
          }

          vec3 N = normalize(vLeafWorldNormal);
          float crownLight = mix(0.78, 1.08, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
          float depthShade = gl_FrontFacing ? crownLight : 0.70 * crownLight;

          leafDarkTrans = darkMask;
          diffuseColor.rgb *= tex0.rgb * vLeafTint * depthShade;
          `}
        #else
          diffuseColor.rgb *= vLeafTint;
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec3 leafUpV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        vec3 leafOutV = normalize((viewMatrix * vec4(normalize(vLeafWorldNormal), 0.0)).xyz);
        normal = normalize(mix(leafOutV, leafUpV, gl_FrontFacing ? 0.20 : 0.40));`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        ${isSnow ? '' : 'totalEmissiveRadiance += diffuseColor.rgb * vec3(0.68, 0.94, 0.48) * (0.02 + 0.06 * leafDarkTrans);'}`
      );
  };
}

const barkDepthU = { value: 0 };
let barkTierHooked = false;
function applyBarkRelief(material) {
  addMaterialEffect(material, node => bark(node, barkDepthU), 'bark');
  material.customProgramCacheKey = () => 'gta-bark-relief-v1';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBarkDepth = barkDepthU;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uBarkDepth;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float bkL = 0.45;
        #ifdef USE_MAP
          bkL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb *= mix(1.0, mix(0.55, 1.16, smoothstep(0.04, 0.55, bkL)), uBarkDepth);
        #endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (0.45 - bkL) * 0.32 * uBarkDepth, 0.35, 1.0);`);
  };
}
let _barkImgA = null, _barkImgB = null;
function refreshBarkRelief(tier, force) {
  if (!barkM) return;
  const high = tier === 'high';
  barkDepthU.value = high ? 1 : 0;
  for (const m of [barkM, birchM]) {
    if (!m || !m.map) continue;

    const img = m.map.image;
    const stamp = m === barkM ? _barkImgA : _barkImgB;
    if (!img || (!force && stamp === img && m.bumpMap)) continue;
    const b = bumpFromBrightness(m.map);
    if (!b) continue;
    m.bumpMap = b;
    setTreeBark(m.map,b);
    m.bumpScale = 0.16;
    m.roughness = 0.95;
    m.needsUpdate = true;
    if (m === barkM) _barkImgA = img; else _barkImgB = img;
  }
}

let frondM = null;
export function plantSpray(parts,x,y,z,h=1,seed=0,tier) {
  parts.push({...shrubPart(x,y+.48*h,z,.84,h,.84,seed*.9),tier});
}
export function registerFoliage() {
  if (!barkM) {
    barkTex = loadTexture('assets/textures/bark.png', { repeatX: 1, repeatY: 4 });
    leafTex = loadTexture('assets/textures/lushfoliage.png', { repeatX: 2, repeatY: 2 });

    // [PATCHED: leaf-materials-v8]
    barkM = new THREE.MeshStandardMaterial({
      color: 0xffffff, map: barkTex, roughness: 0.92, flatShading: false
    });
    leafM = new THREE.MeshStandardMaterial({
      color: 0xd4e2ce, map: leafTex, roughness: 0.94, metalness: 0.0, flatShading: false,
      side: THREE.DoubleSide, shadowSide: THREE.FrontSide, transparent: false, depthWrite: true, alphaTest: 0.40
    });
    foliageDarkM = new THREE.MeshStandardMaterial({
      color: 0x86a692, map: leafTex, roughness: 0.95, metalness: 0.0, flatShading: false,
      side: THREE.DoubleSide, shadowSide: THREE.FrontSide, transparent: false, depthWrite: true, alphaTest: 0.40
    });
    pineBoughM = new THREE.MeshStandardMaterial({
      color: 0xbdd1b6, map: leafTex, roughness: 0.94, metalness: 0.0, flatShading: false,
      side: THREE.DoubleSide, shadowSide: THREE.FrontSide, transparent: false, depthWrite: true, alphaTest: 0.36
    });
    pineBoughDarkM = new THREE.MeshStandardMaterial({
      color: 0x7d9e89, map: leafTex, roughness: 0.95, metalness: 0.0, flatShading: false,
      side: THREE.DoubleSide, shadowSide: THREE.FrontSide, transparent: false, depthWrite: true, alphaTest: 0.36
    });
    pineSnowM = new THREE.MeshStandardMaterial({
      color: 0xe8eff5, map: leafTex, roughness: 0.88, metalness: 0.0, flatShading: false,
      side: THREE.DoubleSide, shadowSide: THREE.FrontSide, transparent: false, depthWrite: true, alphaTest: 0.42
    });
    birchM = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9, map: barkTex, roughness: 0.92, flatShading: false
    });
    for (const m of [barkM, birchM, leafM, foliageDarkM, pineBoughM, pineBoughDarkM, pineSnowM]) {
      m.userData.keepFlat = false;
    }

    applyFoliageShader(leafM, false, false);
    applyFoliageShader(foliageDarkM, false, false);
    applyFoliageShader(pineBoughM, true, false);
    applyFoliageShader(pineBoughDarkM, true, false);
    applyFoliageShader(pineSnowM, true, true);
    setTreeBark(barkTex,null);
    for(const m of [leafM,foliageDarkM,pineBoughM,pineBoughDarkM,pineSnowM]){
      const compile=m.onBeforeCompile;
      m.onBeforeCompile=shader=>{ compile.call(m,shader); transmit(shader); };
    }
    applyBarkRelief(barkM);
    applyBarkRelief(birchM);
    if (!barkTierHooked) {
      barkTierHooked = true;
      onGraphicsTier((t) => refreshBarkRelief(t, true));
      refreshBarkRelief(gameState.settings?.graphics, true);
    }
  }

  defineMaterial('bark', barkM);
  defineMaterial('barkBirch', birchM);
  defineMaterial('leaf', leafM);
  defineMaterial('foliage', leafM);
  defineMaterial('foliageDark', foliageDarkM);
  defineMaterial('pineBough', pineBoughM);
  defineMaterial('pineBoughDark', pineBoughDarkM);
  defineMaterial('pineLeaf', pineBoughM);
  defineMaterial('pineLeafDark', pineBoughDarkM);
  defineMaterial('pineSnow', pineSnowM);
  if (frondM) { defineMaterial('palmFrond',frondM); return; }
  frondM = new THREE.MeshStandardMaterial({
    color: 0x627f3e, roughness: 0.68, metalness: 0, side: THREE.DoubleSide, flatShading: false
  });
  frondM.userData.keepFlat = false;
  frondM.customProgramCacheKey = () => 'gta-frond-noflip-v1';
  addMaterialEffect(frondM, frond, 'frond');
  frondM.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;',
      'float faceDirection = 1.0;'
    ).replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      // foliage lighting: lean every leaflet's normal toward world-up so fronds read lit from any angle
      normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.72));`
    );
  };
  defineMaterial('palmFrond', frondM);
}

export function barkMaterial() { registerFoliage(); return barkM; }
export function leafMaterial() { registerFoliage(); return leafM; }
export function foliageDarkMaterial() { registerFoliage(); return foliageDarkM; }

export function disposeFoliage() {
  disposeTrees();
  for (const m of [barkM, leafM, birchM, foliageDarkM, pineBoughM, pineBoughDarkM, pineSnowM, frondM]) if (m) m.dispose();
  if (barkTex) barkTex.dispose();
  if (leafTex) leafTex.dispose();
  barkM = leafM = birchM = foliageDarkM = pineBoughM = pineBoughDarkM = pineSnowM = frondM = null;
  barkTex = leafTex = null;
}

export default {
  registerFoliage,
  barkMaterial,
  leafMaterial,
  foliageDarkMaterial,
  updateFoliage,
  tick,
  disposeFoliage
};
