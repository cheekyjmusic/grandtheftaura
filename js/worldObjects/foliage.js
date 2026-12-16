// =============================================================================
// worldObjects/foliage.js — VOLUMETRIC FOLIAGE MATERIALS WITH PER-MESH VARIATION & WIND
//
// bark.png + lushfoliage.png, extended via onBeforeCompile so the shared 'leaf',
// 'foliage', and 'foliageDark' materials vary UV rotation/scale/offset and
// subtle color tint per mesh, render parallax-offset interior leaf layers +
// core self-occlusion so crowns and bushes look dense and volumetric instead of
// hollow, and add gentle breeze motion without extra draw calls.
//
// Registered as NAMED kit materials so data prefabs resolve them by name:
//   'bark'        trunk material          (prop_tree/pine/palm/kapok, logs)
//   'barkBirch'   white-tinted bark       (birch trunks)
//   'leaf'        lush foliage canopy     (all tree crowns, pine layers, fronds)
//   'foliage'     lush bush/shrub foliage (bushes, hedges, ferns, vines)
//   'foliageDark' shaded underbrush       (dark shrubs, deep forest undergrowth)
//
// Lifecycle: created once, marked shared (disposeTree skips them on rebuild),
// released only by disposeFoliage() on full teardown. registerFoliage() is
// idempotent and re-runs from registerEverything() after disposeWorld().
// =============================================================================
import * as THREE from 'three';
import { loadTexture, bumpFromBrightness, syncBrightnessBump } from '../assets.js';
import { onGraphicsTier } from '../engine.js';
import { gameState } from '../state.js';
import { defineMaterial } from '../worldkit.js';

let barkTex = null, leafTex = null;
let barkM = null, leafM = null, birchM = null, foliageDarkM = null;

const windUniforms = {
  uTime: { value: 0 }
};

// Wind is advanced by the game's SINGLE main requestAnimationFrame loop via
// tick(elapsed) below. There is no secondary RAF loop here anymore. The uniform
// object identity is preserved so the onBeforeCompile shaders (and the unchanged
// customProgramCacheKey) keep working. No per-frame allocation.
let lastElapsed = 0;

/**
 * Advance the wind clock from the main frame loop.
 * `elapsed` is the main loop's absolute elapsed time in seconds.
 */
export function tick(elapsed) {
  if (!Number.isFinite(elapsed)) return;
  lastElapsed = elapsed;
  windUniforms.uTime.value = elapsed;
}

/** Optional hook if you want to advance wind using your main game loop's dt. */
let _barkRetryT = 0;
export function updateFoliage(dt) {
  if (!Number.isFinite(dt)) return;
  _barkRetryT += dt;
  if (_barkRetryT > 2.5) { _barkRetryT = 0; refreshBarkRelief(gameState.settings?.graphics, false); }
  lastElapsed += dt;
  windUniforms.uTime.value = lastElapsed;
}

function applyFoliageShader(material) {
  material.customProgramCacheKey = () => 'gta-leaf-volumetric-wind-v3';

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec2 vLeafUv;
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
        // Gentle normal shimmer as sunlight moves across swaying leaf clusters
        float nFlutterPhase = dot(position, vec3(5.1, 6.3, 4.7)) + (uv.x + uv.y) * 8.0;
        float nFlutterA = sin(uTime * 2.2 + nFlutterPhase);
        float nFlutterB = cos(uTime * 3.1 + nFlutterPhase * 1.29);
        objectNormal = normalize(objectNormal + vec3(nFlutterA * 0.025, nFlutterB * 0.015, -nFlutterA * 0.025));`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>

        // Resolve world-space origin of this tree or bush (supports Mesh, InstancedMesh, or merged chunks)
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

        // 1. Per-mesh UV rotation, tiling scale, and offset
        float randAngle = leafHash13(treeSeed) * 6.2831853;
        vec2 randOffset = leafHash23(treeSeed + 17.3) * 4.0;
        float randScale = mix(0.78, 1.32, leafHash13(treeSeed + 41.7));

        vec2 centeredUv = uv - 0.5;
        float s = sin(randAngle);
        float c = cos(randAngle);
        vec2 rotatedUv = vec2(
          centeredUv.x * c - centeredUv.y * s,
          centeredUv.x * s + centeredUv.y * c
        ) + 0.5;
        vLeafUv = rotatedUv * (2.0 * randScale) + randOffset;

        // 2. Subtle per-mesh hue/brightness shift + intra-canopy depth variation
        float tintRand = leafHash13(treeSeed + 73.1);
        float shadeRand = leafHash13(treeSeed + 19.8);
        vec3 warmTint = vec3(1.06, 1.03, 0.88);
        vec3 coolTint = vec3(0.88, 1.02, 0.96);
        float canopyVar = sin(leafWorldPos.x * 1.6 + leafWorldPos.y * 2.1 + leafWorldPos.z * 1.4) * 0.045;
        vLeafTint = mix(coolTint, warmTint, tintRand) * mix(0.88, 1.10, shadeRand) + canopyVar;

        // 3. Tamed two-layer breeze: slow branch sway + soft leaf-cluster rustle
        float windGust = sin(uTime * 0.65 + leafWorldPos.x * 0.08 + leafWorldPos.z * 0.07) * 0.5 + 0.5;
        float gustStrength = 0.35 + 0.65 * windGust;

        float swayX = sin(uTime * 1.05 + leafWorldPos.x * 0.22 + randAngle) * 0.015 * gustStrength;
        float swayZ = cos(uTime * 0.90 + leafWorldPos.z * 0.22 + randAngle * 1.3) * 0.013 * gustStrength;

        float flutterPhase = dot(position, vec3(5.1, 6.3, 4.7)) + (uv.x + uv.y) * 8.0;
        float flutterX = sin(uTime * 3.2 + flutterPhase) * 0.0045 * gustStrength;
        float flutterY = sin(uTime * 3.8 + flutterPhase * 1.19) * 0.0030 * gustStrength;
        float flutterZ = cos(uTime * 3.5 + flutterPhase * 0.87) * 0.0045 * gustStrength;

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
        varying vec3 vLeafTint;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          // Sample base outer-shell foliage first and discard transparent pixels early
          vec4 tex0 = texture2D(map, vLeafUv);
          #ifdef USE_ALPHATEST
            if (diffuseColor.a * tex0.a < alphaTest) discard;
          #endif

          vec3 N = normalize(vLeafWorldNormal);

          // Subtle hemisphere canopy occlusion (brighter crown top, shaded underside)
          float crownLight = mix(0.78, 1.06, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
          vec3 deepCoreTint = vec3(0.76, 0.94, 0.82);

          vec4 finalLeafSample;
          float layerDepthShade = 1.0;

          if (gl_FrontFacing) {
            // Layer 0: outer sunlit foliage shell
            if (tex0.a >= 0.36) {
              finalLeafSample = tex0;
              layerDepthShade = crownLight;
            } else {
              // Build tangent frame on the canopy shell for 3D interior leaf parallax
              vec3 V = normalize(vLeafWorldPos - cameraPosition);
              vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
              vec3 T = normalize(cross(upRef, N));
              vec3 B = cross(N, T);
              float NdotV = max(abs(dot(N, -V)), 0.38);
              vec2 parallaxDir = vec2(dot(V, T), dot(V, B)) / NdotV;

              // Layer 1: mid-canopy interior leaves seen through outer gaps
              vec2 uvInner1 = vLeafUv * 1.12 + parallaxDir * 0.14 + vec2(0.37, 0.61);
              vec4 tex1 = texture2D(map, uvInner1);
              if (tex1.a >= 0.38) {
                finalLeafSample = vec4(tex1.rgb * deepCoreTint, tex1.a);
                layerDepthShade = 0.62 * crownLight;
              } else {
                // Layer 2: deep interior foliage core (keeps outer silhouette leafy while filling interior voids)
                vec2 uvInner2 = vLeafUv * 1.24 + parallaxDir * 0.28 + vec2(0.73, 0.19);
                vec4 tex2 = texture2D(map, uvInner2);
                finalLeafSample = vec4(tex2.rgb * deepCoreTint * 0.9, tex2.a * 0.85);
                layerDepthShade = 0.42 * crownLight;
              }
            }
          } else {
            // Back faces (far interior wall of the canopy): dense, shaded inner leaf core
            vec4 back0 = texture2D(map, vLeafUv * 1.15 + vec2(0.23, 0.47));
            vec4 back1 = texture2D(map, vLeafUv * 1.28 + vec2(0.64, 0.82));
            vec4 mergedBack = back0.a >= back1.a ? back0 : back1;
            float combinedAlpha = max(back0.a, back1.a) * 1.35;
            finalLeafSample = vec4(mergedBack.rgb * deepCoreTint * 0.85, combinedAlpha);
            layerDepthShade = 0.38;
          }

          diffuseColor *= finalLeafSample;
          diffuseColor.rgb *= vLeafTint * layerDepthShade;
        #else
          diffuseColor.rgb *= vLeafTint;
        #endif`
      );
  };
}

// ---- REALISM UPDATE: bark relief ------------------------------------------------------------------
// HIGH tier: a height map derived from the bark texture's BRIGHTNESS drives (1) a strong bump so ridges
// catch the light, (2) crevice darkening (dark bark pixels = deep grooves) and (3) rougher grooves.
// Applied to every tree trunk (oak, birch, conifer, pine, palm, kapok) through the shared bark materials.
const barkDepthU = { value: 0 };
let barkTierHooked = false;
function applyBarkRelief(material) {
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
    if (!high) { syncBrightnessBump(m); continue; }       // MEDIUM/LOW: the generic (gentler) behaviour
    const img = m.map.image;
    const stamp = m === barkM ? _barkImgA : _barkImgB;
    if (!img || (!force && stamp === img && m.bumpMap)) continue;
    const b = bumpFromBrightness(m.map);
    if (!b) continue;
    m.bumpMap = b;
    m.bumpScale = 0.62;                                   // deep, readable relief on trunks
    m.roughness = 0.95;
    m.needsUpdate = true;
    if (m === barkM) _barkImgA = img; else _barkImgB = img;
  }
}

export function registerFoliage() {
  if (!barkM) {
    barkTex = loadTexture('assets/textures/bark.png', { repeatX: 1, repeatY: 4 });
    leafTex = loadTexture('assets/textures/lushfoliage.png', { repeatX: 2, repeatY: 2 });

    barkM = new THREE.MeshStandardMaterial({
      color: 0xffffff, map: barkTex, roughness: 0.92, flatShading: true
    });
    leafM = new THREE.MeshStandardMaterial({
      color: 0xffffff, map: leafTex, roughness: 0.88, flatShading: true,
      side: THREE.DoubleSide, alphaTest: 0.35
    });
    foliageDarkM = new THREE.MeshStandardMaterial({
      color: 0x9ec0ae, map: leafTex, roughness: 0.90, flatShading: true,
      side: THREE.DoubleSide, alphaTest: 0.35
    });
    birchM = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9, map: barkTex, roughness: 0.92, flatShading: true
    });

    applyFoliageShader(leafM);
    applyFoliageShader(foliageDarkM);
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
  // Palm fronds are thin double-sided cards: the canopy shader (which darkens back faces to read as the
  // inside of a leaf mass) would turn their undersides black, so they get a plain lit material.
  const frondM = new THREE.MeshStandardMaterial({
    color: 0x3f8f3a, roughness: 0.68, metalness: 0, side: THREE.DoubleSide, flatShading: false
  });
  frondM.userData.keepFlat = false;
  frondM.customProgramCacheKey = () => 'gta-frond-noflip-v1';
  frondM.onBeforeCompile = (shader) => {
    // Light both faces of a leaflet as if facing its stored (upward) normal: no black undersides.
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

/** Direct getters for the legacy mesh builders (street trees, bushes, river logs). */
export function barkMaterial() { registerFoliage(); return barkM; }
export function leafMaterial() { registerFoliage(); return leafM; }
export function foliageDarkMaterial() { registerFoliage(); return foliageDarkM; }

/** Full teardown only. Lazy getters re-create everything on the next build. */
export function disposeFoliage() {
  for (const m of [barkM, leafM, birchM, foliageDarkM]) if (m) m.dispose();
  if (barkTex) barkTex.dispose();
  if (leafTex) leafTex.dispose();
  barkM = leafM = birchM = foliageDarkM = null;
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
