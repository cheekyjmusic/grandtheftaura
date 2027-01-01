// ./water/shaders.js
import { waterAir } from '../renderDistance.js';
import { gerstnerBands, swellBands } from './swell.js';
import { gridBreaks } from './oceanGrid.js';
import {
  BAND0_SIZE,
  BAND1_SIZE,
  BAND0_HEADING,
  BAND1_HEADING,
  ORBIT_STRENGTH
} from './spectrum.js';

export { swellBands };

export const OCEAN_HIGHLIGHT = `
float oceanHighlight(vec3 normalDir, vec3 viewDir, vec3 activeLightDir, float NdotV, float distanceToEye) {
  // Variance-broadened dielectric GGX highlight (kept derivative-free for external callers)
  vec3 H_w = normalize(activeLightDir + viewDir);
  float nh = clamp(dot(normalDir, H_w), 0.0, 1.0);
  float nl = max(dot(normalDir, activeLightDir), 0.0);
  float alpha = mix(0.036, 0.115, smoothstep(24.0, 260.0, distanceToEye));
  float a2 = alpha * alpha;
  float denom = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * max(denom * denom, 1e-6));
  float k = (alpha + 1.0);
  k = (k * k) * 0.125;
  float gv = NdotV / max(NdotV * (1.0 - k) + k, 1e-4);
  float gl = nl / max(nl * (1.0 - k) + k, 1e-4);
  float vh = clamp(1.0 - dot(viewDir, H_w), 0.0, 1.0);
  float F = 0.0204 + 0.9796 * vh * vh * vh * vh * vh;
  return min(4.2, D * gv * gl * F * 0.25 / max(NdotV * nl + 0.08, 0.08) * nl);
}
`;

// Shared swell multiplier (exported so CPU sampleOceanWave in water.js matches 1:1)
export const OCEAN_SWELL_GAIN = 0.58;
export function oceanSwellFactor(depth) {
  const t = Math.max(0.0, Math.min(1.0, (depth - 1.6) / (6.4 - 1.6)));
  return 1.0 + OCEAN_SWELL_GAIN * (t * t * (3.0 - 2.0 * t));
}

export const WATER_VERTEX_SHADER = `
uniform float uTime;
uniform float uWaveScale;
uniform float uQuality;
uniform float uUseFFT;
uniform float uHalfTexel;
uniform sampler2D uHeightTex;
uniform sampler2D uGradTex;
uniform vec2 uWindDir;
uniform sampler2D uWakeTex;
uniform vec4 uWakeBounds;     // xy = originXZ, z = worldSize, w = active
uniform float uUseShadowMap;
uniform mat4 uShadowMatrix;

#ifdef OCEAN_GRID
const bool WORLD_SEA = true;
#else
const bool WORLD_SEA = false;
#endif
uniform sampler2D uOceanDepth;
uniform vec4 uDepthTransform;
attribute float aDepth;

uniform vec4 uJetTrench;
uniform float uJetPower;
varying float vDepth;
varying float vWaveDisp;
varying float vCrestPinch;
varying vec2 vBaseXZ;
varying vec3 vWorldPosW;
varying vec3 vWorldMacroNormal;
varying vec4 vClipPos;
varying vec4 vShadowCoord;

const float INV_BAND0 = ${(1.0 / BAND0_SIZE).toFixed(7)};
const float INV_BAND1 = ${(1.0 / BAND1_SIZE).toFixed(7)};
const float ORBIT_K = ${ORBIT_STRENGTH.toFixed(4)};

void addGerstnerWave(
  vec2 p,
  float t,
  vec2 dir,
  float k,
  float amp,
  float q,
  float spd,
  float weight,
  inout vec3 disp,
  inout vec3 dPdx,
  inout vec3 dPdz
) {
  if (weight <= 0.0001) return;
  float a = amp * weight;
  float qw = q * min(1.15, weight);
  float hAmp = qw / k;
  float phase = dot(p, dir) * k - t * spd;
  float s = sin(phase);
  float c = cos(phase);

  disp.x += dir.x * (hAmp * c);
  disp.y += a * s;
  disp.z += dir.y * (hAmp * c);

  float ka = k * a;
  dPdx += vec3(-qw * dir.x * dir.x * s, ka * dir.x * c, -qw * dir.x * dir.y * s);
  dPdz += vec3(-qw * dir.x * dir.y * s, ka * dir.y * c, -qw * dir.y * dir.y * s);
}

void main() {
  vec4 baseWorld = modelMatrix * vec4(position, 1.0);
  if (WORLD_SEA) {
    // Align the outer rows to their own world lattice as the centre snaps.
    // Without this, coarse vertices slide through the travelling crests.
    vec2 r = abs(position.xz);
    vec2 cell = vec2(1.5) + 1.5 * step(vec2(${gridBreaks[1]}.1), r)
                          + 3.0 * step(vec2(${gridBreaks[2]}.1), r);
    vec2 origin = modelMatrix[3].xz;
    baseWorld.xz += floor(origin / cell + 0.5) * cell - origin;
  }
  vec2 baseXZ = baseWorld.xz;
  float eyeDistance = length(baseWorld.xyz - cameraPosition);
  float meshWeight = 1.0 - smoothstep(65.0, 92.0, eyeDistance);
  // Skip wave evaluation outside the view. Allow for adjacent triangles,
  // orbital displacement and vertices moving into the frustum.
  bool swellVisible = WORLD_SEA && eyeDistance < 180.0;
  if (swellVisible) {
    vec3 eye = (viewMatrix * baseWorld).xyz;
    vec2 projectionScale = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
    if (any(greaterThan((abs(eye.xy) - 14.0) * projectionScale, vec2(14.0 - eye.z)))) {
      meshWeight = 0.0;
      swellVisible = false;
    }
  }
  float depth = aDepth;
  if (swellVisible) {
    vec2 uv = (baseXZ-uDepthTransform.xy)*uDepthTransform.zw;
    depth = texture2D(uOceanDepth,uv).r * (255.0/16.0) - 2.0;
  }
  float shoreAtten = smoothstep(0.0, 1.4, max(depth, 0.0));
  float s = clamp(uWaveScale, 0.0, 1.6) * shoreAtten;
  float swell = 1.0 + ${OCEAN_SWELL_GAIN.toFixed(2)} * smoothstep(1.6, 6.4, depth);

  // Fade finest chop smoothly before the 100 m near-mesh seam
  float camDistXZ = length(baseXZ - cameraPosition.xz);
  if (meshWeight <= 0.0) s = 0.0;
  float fineFade = 1.0 - smoothstep(55.0, 88.0, camDistXZ);

  vec3 disp = vec3(0.0);
  vec3 macroN = vec3(0.0, 1.0, 0.0);
  float pinch = 0.0;
  float wakeH = 0.0;

  if (uUseFFT > 0.5 && s > 0.001) {
    // FFT sample zero is at texel centre, not the wrap seam.
    vec2 uv0 = baseXZ * INV_BAND0 + uHalfTexel;
    vec2 uv1 = baseXZ * INV_BAND1 + uHalfTexel;

    vec2 hPair = texture2D(uHeightTex, uv0).rg;
    vec2 hShort = fineFade > 0.0 ? texture2D(uHeightTex, uv1).rg : vec2(0.0);
    vec4 gPair = texture2D(uGradTex, uv0);
    vec4 gShort = fineFade > 0.0 ? texture2D(uGradTex, uv1) : vec4(0.0);

    float w0 = s * swell;
    float w1 = s * fineFade;

    // Orbital horizontal crest sharpening (matches CPU invertOrbit in spectrum.js)
    vec2 orbitDisp = gPair.rg * (ORBIT_K * s);
    float orbitLen = length(orbitDisp);
    if (orbitLen > 0.35) orbitDisp *= 0.35 / orbitLen;

    disp.x = orbitDisp.x;
    disp.z = orbitDisp.y;
    disp.y = hPair.r * w0 + hShort.g * w1;

    // Macro normal from combined spectral slopes
    vec2 gTot = gPair.rg * w0 + gShort.ba * w1;
    macroN = normalize(vec3(-gTot.x, 1.0, -gTot.y));

    // Spectral Jacobian crest pinching via forward-difference divergence of Band 0 slope
    float eps = 0.03125; // ~0.82 m spacing on 26.4 m domain
    float gxNext = texture2D(uGradTex, uv0 + vec2(eps, 0.0)).r;
    float gzNext = texture2D(uGradTex, uv0 + vec2(0.0, eps)).g;
    float divG = ((gxNext - gPair.r) + (gzNext - gPair.g)) / (eps * ${BAND0_SIZE.toFixed(1)});
    float jac = 1.0 + divG * (ORBIT_K * s * 2.2);
    pinch = clamp((0.96 - jac) * 2.1, 0.0, 1.0) * smoothstep(-0.04, 0.14, hPair.r * w0);
  } else if (s > 0.001) {
    vec3 dPdx = vec3(1.0, 0.0, 0.0);
    vec3 dPdz = vec3(0.0, 0.0, 1.0);
    float ws = s * swell;
    ${gerstnerBands.map(({dx,dz,k,amp,q,spd},i) =>
      `addGerstnerWave(baseXZ, uTime, vec2(${dx}, ${dz}), ${k}, ${amp}, ${q}, ${spd}, ${i < 2 ? 'ws' : i === 2 ? 's' : 's * fineFade'}, disp, dPdx, dPdz);`).join('\n    ')}

    macroN = normalize(cross(dPdz, dPdx));
    float jacobian = dPdx.x * dPdz.z - dPdx.z * dPdz.x;
    pinch = clamp((0.72 - jacobian) * 1.25, 0.0, 1.0) * smoothstep(0.05, 0.48 * max(swell, 1.0), disp.y);
  }

  // Preserve long waves beyond the footprint of short chop and wakes.
  disp *= meshWeight;
  macroN = mix(vec3(0., 1., 0.), macroN, meshWeight);
  pinch *= meshWeight;
  if (swellVisible) {
    vec2 waveXZ = baseXZ + disp.xz;
    // Depth increases offshore. Incoming fronts slow and turn along the
    // contours, then meet a weaker outgoing reflection in the shallows.
    if (depth > -0.55 && depth < 1.6) {
      float envelope = smoothstep(-0.55, -0.12, depth) * (1.0 - smoothstep(0.35, 1.6, depth));
      float phase = dot(waveXZ, vec2(${swellBands[0].kx}, ${swellBands[0].kz})) - ${swellBands[0].omega.toFixed(7)} * uTime;
      float incoming = sin(phase - 2.8 * depth);
      float returning = sin(phase + 2.8 * depth - 0.65);
      float crossing = sin(dot(waveXZ, vec2(-0.35, 0.24)) - 3.9 * depth - ${swellBands[3].omega.toFixed(7)} * uTime);
      float runup = 0.24 * incoming + 0.09 * returning + 0.12 * crossing;
      disp.y += envelope * uWaveScale * runup * meshWeight;
      pinch = max(pinch, meshWeight * envelope * smoothstep(0.12, 0.38, runup));
    }
    if (depth > 0.35) {
      float shoal = 1.0 - smoothstep(2.0, 5.8, depth);
      float strength = uWaveScale * smoothstep(0.35, 2.8, depth) * (1.0 + 0.18 * shoal);
      float compression = 0.0;
      vec2 slope = vec2(0.0);
      ${swellBands.map(({kx,kz,k,amplitude,omega,harmonic,near,far,deep}) => `
      {
        vec2 k = vec2(${kx}, ${kz});
        float phase = dot(waveXZ, k) - ${omega.toFixed(7)} * uTime;
        float a = ${amplitude} * strength * ${deep ? 'smoothstep(3.0, 12.0, depth)' : '1.0'} * (1.0 - smoothstep(${near}.0, ${far}.0, eyeDistance));
        float shape = min(0.36, a * ${harmonic.toFixed(7)} * (1.0 + shoal));
        float crest = sin(phase);
        disp.y += a * (crest + shape * (crest * crest - 0.5));
        slope += k * a * cos(phase) * (1.0 + 2.0 * shape * crest);
        compression += a * ${k.toFixed(7)} * crest;
      }`).join('')}
      // Break when several crest fronts coincide, sooner over the shelf.
      pinch = max(pinch, smoothstep(0.072, 0.185, compression * (1.0 + 0.45 * shoal)));
      macroN.xz -= macroN.y * slope;
      macroN = normalize(macroN);
    }
  } else if (!WORLD_SEA && depth > 4.0 && meshWeight > 0.0) {
    vec2 k = vec2(0.47, -0.31);
    float phase = dot(baseXZ, k) - 2.35 * uTime;
    float amp = 0.22 * smoothstep(4.0, 12.0, depth) * s * meshWeight;
    disp.y += amp * sin(phase);
    macroN.xz -= macroN.y * k * amp * cos(phase);
    macroN = normalize(macroN);
  }

  // Persistent wake simulation wavelet vertex displacement (jet ski / surfboard / splashes)
  if (meshWeight > 0.0 && uWakeBounds.w > 0.5 && uQuality > 0.5) {
    vec2 wUv = (baseXZ - uWakeBounds.xy) / uWakeBounds.z;
    if (wUv.x > 0.0 && wUv.x < 1.0 && wUv.y > 0.0 && wUv.y < 1.0) {
      vec2 edgeD = min(wUv, 1.0 - wUv);
      float wFade = smoothstep(0.0, 0.08, min(edgeD.x, edgeD.y));
      wakeH = texture2D(uWakeTex, wUv).b * wFade;
      disp.y += wakeH * 0.22 * shoreAtten * meshWeight;
    }
  }

  // Low-flying jet parts the sea: a furrow with two spreading ridges.
  if (WORLD_SEA && uJetPower > 0.02 && eyeDistance < 180.0) {
    vec2 rel = baseXZ - uJetTrench.xy;
    float behind = -dot(rel, uJetTrench.zw);
    float lat = dot(rel, vec2(uJetTrench.w, -uJetTrench.z));
    float wakeScale = 1.0 + uJetPower * 0.72;
    float along = smoothstep(-8.0, 0.0, behind / wakeScale) * (1.0 - smoothstep(25.0, 50.0, behind / wakeScale));
    float wide = 2.5 * wakeScale + max(behind, 0.0) * 0.16;
    float furrow = exp(-(lat * lat) / (wide * wide));
    float ridge = exp(-(abs(lat) - wide * 1.7) * (abs(lat) - wide * 1.7) / (3.2 * wakeScale * wakeScale));
    disp.y += (ridge * (2.5 + uJetPower) - furrow * 2.1) * along * uJetPower * smoothstep(0.5, 3.0, depth);
  }
  vec3 worldPos = baseWorld.xyz + disp;
  vec4 clipPos = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);

  vDepth = depth;
  vWaveDisp = disp.y;
  vCrestPinch = pinch;
  vBaseXZ = baseXZ;
  vWorldPosW = worldPos;
  vWorldMacroNormal = macroN;
  vClipPos = clipPos;
  vShadowCoord = uUseShadowMap > 0.5 ? (uShadowMatrix * vec4(worldPos, 1.0)) : vec4(0.0);

  gl_Position = clipPos;
}
`;

export const WATER_FRAGMENT_SHADER = `
#ifdef OCEAN_GRID
const bool WORLD_SEA = true;
#else
const bool WORLD_SEA = false;
#endif
uniform sampler2D uOceanDepth;
uniform vec4 uDepthTransform;
uniform float uTime;
uniform float uWaveScale;
uniform float uQuality;
uniform float uUseFFT;
uniform float uHalfTexel;
uniform float uWindBlend;
uniform vec2 uWindDir;
uniform float uPolarizer;

uniform sampler2D uHeightTex;
uniform sampler2D uGradTex;
uniform sampler2D uSurfaceAtlas;
uniform sampler2D uFrothMap;
uniform sampler2D uWakeTex;
uniform vec4 uWakeBounds;
uniform float uWakeTexel;

uniform sampler2D uRefractionTex;
uniform sampler2D uRefractionDepth;
uniform float uPlanarWeight;
uniform float uUseRefraction;
uniform sampler2D uReflectionTex;
uniform sampler2D uReflectionDepth;
uniform float uUseReflection;
uniform float uUseReflDepth;
uniform mat4 uReflVP;
uniform mat4 uReflInvVP;
uniform float uReflPlaneY;

uniform vec2 uResolution;
uniform float uCameraNear;
uniform float uCameraFar;
uniform mat4 uInvProj;
uniform mat4 uInvView;

uniform float uUseShadowMap;
uniform sampler2D uShadowMap;
uniform float uShadowTexel;

uniform vec3 uShallowColor;
uniform vec3 uDeepColor;
uniform vec3 uFoamColor;
${waterAir}
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec4 uPlayerWake;
uniform vec4 uPropWakes[4];
uniform float uSea;
#ifdef OCEAN_GRID
const float uMarsh = 0.0;
const vec4 uFlow = vec4(0.0);
#else
uniform float uMarsh;
uniform vec4 uFlow;
#endif
uniform vec4 uBodyBounds;
uniform vec4 uNearHole;
uniform float uUseNearHole;
uniform float uClipBody;


varying float vDepth;
varying float vWaveDisp;
varying float vCrestPinch;
varying vec2 vBaseXZ;
varying vec3 vWorldPosW;
varying vec3 vWorldMacroNormal;
varying vec4 vClipPos;
varying vec4 vShadowCoord;

const float PI = 3.14159265;
const float INV_BAND0 = ${(1.0 / BAND0_SIZE).toFixed(7)};
const float INV_BAND1 = ${(1.0 / BAND1_SIZE).toFixed(7)};
const float HEAD0_COS = ${Math.cos(BAND0_HEADING).toFixed(5)};
const float HEAD0_SIN = ${Math.sin(BAND0_HEADING).toFixed(5)};
const float HEAD1_COS = ${Math.cos(BAND1_HEADING).toFixed(5)};
const float HEAD1_SIN = ${Math.sin(BAND1_HEADING).toFixed(5)};
const float IOR_WATER = 1.333;
const float ETA_AIR_WATER = 0.7501875;     // 1.0 / 1.333
const float EMERGE_FACTOR = 0.56278;       // (1.0 / 1.333)^2
const float SKY_TRANSMIT = 0.93359;        // Mean diffuse sky transmittance into water
const float MEAN_SKY_PATH = 1.193;         // Mean cosine-weighted downward ray path factor
const float MAX_HDR_OUT = 5.2;             // Below bloom high-pass cap (6.0) & sanChan (10.0)

${OCEAN_HIGHLIGHT}

float sanitizeChan(float x) {
  return (x >= 0.0 && x <= MAX_HDR_OUT) ? x : (x > MAX_HDR_OUT ? MAX_HDR_OUT : 0.0);
}

vec3 sanitizeHDR(vec3 c) {
  return vec3(sanitizeChan(c.r), sanitizeChan(c.g), sanitizeChan(c.b));
}

float linearizeDepth(float depth01) {
  float zNdc = depth01 * 2.0 - 1.0;
  return (2.0 * uCameraNear * uCameraFar) /
    max(1e-4, uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear));
}

float clipDepth(float depth01) {
#ifdef WEBGPU
  return depth01;
#else
  return depth01 * 2.0 - 1.0;
#endif
}

vec3 reconstructWorld(vec2 uv, float depth01, mat4 invVP) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, clipDepth(depth01), 1.0);
  vec4 wp = invVP * ndc;
  float invW = 1.0 / max(abs(wp.w), 1e-5);
  if (wp.w < 0.0) invW = -invW;
  return wp.xyz * invW;
}

vec3 reconstructViewWorld(vec2 uv, float depth01) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, clipDepth(depth01), 1.0);
  vec4 vp = uInvProj * ndc;
  float invW = 1.0 / max(abs(vp.w), 1e-5);
  if (vp.w < 0.0) invW = -invW;
  return (uInvView * vec4(vp.xyz * invW, 1.0)).xyz;
}

// Variance preservation for dual-phase resetting flow crossfades
float flowGain(float k, float amount) {
  return inversesqrt(max(0.28, 1.0 - 2.0 * k * (1.0 - k) * amount));
}

// Dual-phase flow advection (adapted from Sierra shadeRiver) for flowing bodies
vec4 sampleFlowAtlas(vec2 posXZ, vec2 flowDir, float flowSpd, float scale, float phaseOffset) {
  float rate = 1.65;
  float cycle = max(0.35, flowSpd) * rate * 0.14;
  vec2 drift = flowDir * cycle;
  // Spatial phase offset prevents visible periodic reset pulses across the surface
  float cellJitter = fract(sin(dot(floor(posXZ * 0.09), vec2(12.9898, 78.233))) * 43758.5453) * 0.18;
  float tA = fract(uTime * 0.28 + phaseOffset + cellJitter);
  float tB = fract(tA + 0.5);
  float tri = abs(2.0 * tA - 1.0);
  float gain = flowGain(tri, 0.58);

  vec2 bgDrift = vec2(0.186, 1.786) * (0.015 * uTime);
  vec2 uvA = (posXZ - drift * (tA - 0.5)) * scale - bgDrift;
  vec2 uvB = (posXZ - drift * (tB - 0.5)) * scale + vec2(0.37, 0.61) - bgDrift;

  vec4 sA = texture2D(uSurfaceAtlas, uvA);
  vec4 sB = texture2D(uSurfaceAtlas, uvB);
  vec4 blended = mix(sA, sB, tri);
  // Restore slope contrast around 0.5 during mid-crossfade
  blended.rg = clamp(0.5 + (blended.rg - 0.5) * gain, 0.0, 1.0);
  return blended;
}

// Exact unpolarized dielectric Fresnel (n = 1.333), with optional vertical polarizer
vec2 dielectricFresnelSP(float cosI) {
  float c = clamp(cosI, 0.0, 1.0);
  float sinT2 = ETA_AIR_WATER * ETA_AIR_WATER * max(0.0, 1.0 - c * c);
  if (sinT2 >= 1.0) return vec2(1.0);
  float cosT = sqrt(1.0 - sinT2);
  float rs = (c - IOR_WATER * cosT) / max(c + IOR_WATER * cosT, 1e-5);
  float rp = (IOR_WATER * c - cosT) / max(IOR_WATER * c + cosT, 1e-5);
  return vec2(rs * rs, rp * rp);
}

float filmFresnel(vec3 N, vec3 V, float depthPos, out float polGlintMul) {
  float cosI = clamp(dot(N, V), 0.0, 1.0);
  vec2 rsp = dielectricFresnelSP(cosI);
  float unpol = 0.5 * (rsp.x + rsp.y);
  polGlintMul = 1.0;

  if (uPolarizer > 0.5) {
    vec3 sAxis = cross(V, N);
    float sLen = length(sAxis);
    float sWeight = 0.5;
    if (sLen > 1e-4) {
      sAxis /= sLen;
      vec3 pAxis = normalize(cross(V, sAxis));
      vec3 upPol = vec3(0.0, 1.0, 0.0);
      float ps = dot(upPol, sAxis);
      float pp = dot(upPol, pAxis);
      float norm = max(ps * ps + pp * pp, 1e-4);
      // Vertical analyzer favors vertical p-component (keeps 6% unfiltered residual)
      sWeight = mix(0.5, (ps * ps) / norm, 0.94);
    }
    float polVal = rsp.x * sWeight + rsp.y * (1.0 - sWeight);
    polGlintMul = clamp(polVal / max(unpol, 0.02), 0.06, 1.65);
    unpol = polVal;
  }

  // Soften Fresnel in razor-thin shoreline film so wet sand reads clearly
  return unpol * smoothstep(0.01, 0.24, depthPos);
}

// PCF shadow sampling guarded against shadow box borders & disabled shadow maps
float getWaterShadow() {
  if (uUseShadowMap < 0.5) return 1.0;
  vec3 sc = vShadowCoord.xyz / max(vShadowCoord.w, 1e-5);
  if (sc.x <= 0.01 || sc.x >= 0.99 || sc.y <= 0.01 || sc.y >= 0.99 || sc.z <= 0.0 || sc.z >= 1.0) {
    return 1.0;
  }
  vec2 edge = min(sc.xy, 1.0 - sc.xy);
  float fade = smoothstep(0.01, 0.09, min(edge.x, edge.y));
  float bias = 0.0016;
  float cmpZ = sc.z - bias;
  float texel = max(uShadowTexel, 1.0 / 2048.0);

  float occ = 0.0;
  if (uQuality > 1.5) {
    occ += step(cmpZ, texture2D(uShadowMap, sc.xy + vec2(-0.75, -0.75) * texel).r);
    occ += step(cmpZ, texture2D(uShadowMap, sc.xy + vec2(0.75, -0.75) * texel).r);
    occ += step(cmpZ, texture2D(uShadowMap, sc.xy + vec2(-0.75, 0.75) * texel).r);
    occ += step(cmpZ, texture2D(uShadowMap, sc.xy + vec2(0.75, 0.75) * texel).r);
    occ *= 0.25;
  } else {
    occ += step(cmpZ, texture2D(uShadowMap, sc.xy + vec2(-0.5, -0.5) * texel).r);
    occ += step(cmpZ, texture2D(uShadowMap, sc.xy + vec2(0.5, 0.5) * texel).r);
    occ *= 0.5;
  }
  return mix(1.0, occ, fade);
}

// Multi-scale surface normal synthesis (returns full slope in .xy, long-band slope in .zw)
vec4 surfaceWind(vec2 baseXZ, vec2 worldXZ, float viewDist, float bedDepth, float swell, float waveScale, out vec2 headBias) {
  float shoreAtten = smoothstep(0.0, 1.4, bedDepth);
  float ripScale = mix(0.45, 1.0, clamp(waveScale, 0.0, 1.25)) * (0.42 + 0.58 * shoreAtten);
  float fadeMid = 1.0 - smoothstep(18.0, 260.0, viewDist);
  float fadeFine = 1.0 - smoothstep(6.0, 130.0, viewDist);
  float fadeCap = 1.0 - smoothstep(3.0, 65.0, viewDist);

  vec2 longSlope = vec2(0.0);
  vec2 fullSlope = vec2(0.0);
  headBias = vec2(0.0);

  if (uFlow.w > 0.01) {
    // Flowing stream / river: dual-phase resetting advection (quarter-phase offset on fine layer)
    vec2 fDir = uFlow.xy;
    float fSpd = max(0.35, uFlow.z);
    vec4 sBroad = sampleFlowAtlas(worldXZ, fDir, fSpd, 0.085, 0.0);
    vec4 sFine = sampleFlowAtlas(worldXZ, fDir, fSpd * 1.25, 0.215, 0.25);
    vec2 gB = (sBroad.rg * 2.0 - 1.0) * (0.42 * fadeMid);
    vec2 gF = (sFine.rg * 2.0 - 1.0) * (0.30 * fadeFine);
    longSlope = gB * ripScale;
    fullSlope = (gB + gF) * ripScale;
    if (uUseFFT > 0.5 && uQuality > 0.5) {
      vec2 gFFT = texture2D(uGradTex, baseXZ * INV_BAND1 + fDir * (-uTime * 0.08)).ba;
      fullSlope += gFFT * 0.35 * fadeFine * ripScale;
    }
    return vec4(fullSlope, longSlope);
  }

  if (uUseFFT > 0.5) {
    // Keep phase locked to the displacement field. Depth scales amplitude only.
    vec2 uvLong = baseXZ * INV_BAND0 + uHalfTexel;
    float longLodBias = smoothstep(90.0, 280.0, viewDist) * 1.8;
    vec4 g01 = texture2D(uGradTex, uvLong, longLodBias);
    vec2 gLong = g01.rg * (0.92 * swell);
    if (viewDist >= 260.0) {
      // At altitude all finer bands have zero weight.
      return vec4(gLong, gLong) * ripScale;
    }

    // The spectrum already evolves in time. Adding a second drift here
    // separates capillary reflections from the actual moving surface.
    vec2 uvShort = baseXZ * INV_BAND1 + uHalfTexel;
    vec2 gShort = texture2D(uGradTex, uvShort).ba * (0.85 * fadeMid);

    // 3. Rotated fine capillary band (~2.35 m repeat) to kill period grid lines
    vec2 rotUv = vec2(
      baseXZ.x * 0.7547 - baseXZ.y * 0.6561,
      baseXZ.x * 0.6561 + baseXZ.y * 0.7547
    );
    vec2 gCap = vec2(0.0);
    if (uQuality > 0.5 && fadeFine > 0.0) {
      vec2 uvCap = rotUv * 0.425 - uWindDir * (uTime * 0.055);
      vec2 cRaw = texture2D(uGradTex, uvCap).ba;
      // Rotate gradient back to world XZ
      gCap = vec2(
        cRaw.x * 0.7547 + cRaw.y * 0.6561,
        -cRaw.x * 0.6561 + cRaw.y * 0.7547
      ) * (0.52 * fadeFine);
    }

    // 4. Oblique crossing ripples with smooth integrated depth ramp (no phase jumps)
    vec2 oblUv = vec2(
      worldXZ.x * 0.8829 + worldXZ.y * 0.4695,
      -worldXZ.x * 0.4695 + worldXZ.y * 0.8829
    ) * 0.19 + vec2(-uTime * 0.024, uTime * 0.031);
    float ramp = 1.0 + 0.18 * smoothstep(0.4, 4.0, bedDepth);
    vec2 aSlope = vec2(0.0);
    if (fadeCap > 0.0) {
      aSlope = (texture2D(uSurfaceAtlas, oblUv * 0.65 + vec2(0.0, ramp * 0.04)).rg * 2.0 - 1.0) * (0.14 * fadeCap);
    }
    // Subtle wind-gust streak modulation along wind direction
    vec2 gustUv = vec2(dot(worldXZ, uWindDir) * 0.018 - uTime * 0.016, dot(worldXZ, vec2(-uWindDir.y, uWindDir.x)) * 0.052);
    float gust = 0.76 + 0.48 * texture2D(uSurfaceAtlas, gustUv).b;

    // Windward-shoulder capillary enhancement (stronger micro-ripples on advancing wave faces)
    float windward = clamp(dot(gLong, uWindDir) * 3.5, -1.0, 1.0);
    float capBoost = (1.0 + 0.35 * max(0.0, windward)) * gust;
    headBias = gLong * 0.5 + gShort * 0.5;

    // Cross-sea ridge crispness (High tier)
    vec2 micro = vec2(0.0);
    if (uQuality > 1.5 && fadeCap > 0.0) {
      vec2 mp = worldXZ;
      micro += vec2(3.4, 1.9) * cos(dot(mp, vec2(3.4, 1.9)) + uTime * 2.2) * 0.010;
      micro += vec2(-2.6, 4.1) * cos(dot(mp, vec2(-2.6, 4.1)) - uTime * 2.7 + 1.3) * 0.008;
      micro *= fadeCap * gust;
    }

    longSlope = gLong * ripScale;
    fullSlope = (gLong + (gShort + gCap + aSlope) * capBoost + micro) * ripScale;
    return vec4(fullSlope, longSlope);
  }

  // Tier 0 / portable fallback: multi-scale periodic surfaceAtlas slopes
  vec2 uv1 = worldXZ * 0.072 + vec2(uTime * 0.026, uTime * 0.017);
  vec2 uv2 = vec2(
    worldXZ.x * 0.132 - worldXZ.y * 0.099,
    worldXZ.x * 0.099 + worldXZ.y * 0.132
  ) + vec2(-uTime * 0.031, uTime * 0.041);
  vec2 n1 = (texture2D(uSurfaceAtlas, uv1).rg * 2.0 - 1.0) * (0.40 * fadeMid);
  vec2 n2r = (texture2D(uSurfaceAtlas, uv2).rg * 2.0 - 1.0) * (0.32 * fadeFine);
  vec2 n2 = vec2(n2r.x * 0.80 + n2r.y * 0.60, -n2r.x * 0.60 + n2r.y * 0.80);
  longSlope = n1 * ripScale;
  fullSlope = (n1 + n2) * ripScale;
  return vec4(fullSlope, longSlope);
}

// Receiver-space analytical Jacobian caustics (Sierra bedFocus)
float bedFocus(vec3 bedPos, vec3 lightDir, float bedDepth, float shadowVal) {
  if (shadowVal <= 0.01 || bedDepth <= 0.05 || bedDepth > 9.5) return 0.0;
  float cosSun = max(0.24, lightDir.y);
  vec2 rayStep = (lightDir.xz / cosSun) * bedDepth * ETA_AIR_WATER;

  // Two-step fixed-point lookup tracing bed point back to refracted sun entry
  vec2 entry = bedPos.xz + rayStep;
  vec2 g0 = texture2D(uGradTex, entry * INV_BAND0 + uHalfTexel).rg;
  entry = bedPos.xz + rayStep - g0 * (bedDepth * 0.42);
  vec2 g1 = texture2D(uGradTex, entry * INV_BAND1 + uHalfTexel).ba;
  entry -= g1 * (bedDepth * 0.14);

  // Regularize against steep submerged faces so vertical walls don't streak
  vec2 bedFoot = abs(dFdx(bedPos.xz)) + abs(dFdy(bedPos.xz));
  float bedPixel = max(0.06, length(bedFoot));
  float h = clamp(max(0.10, bedPixel * 0.65), 0.08, 0.42);

  vec2 uvE = entry * INV_BAND1 + uHalfTexel;
  float dUv = h * INV_BAND1;
  vec2 gxP = texture2D(uGradTex, uvE + vec2(dUv, 0.0)).ba;
  vec2 gxM = texture2D(uGradTex, uvE - vec2(dUv, 0.0)).ba;
  vec2 gzP = texture2D(uGradTex, uvE + vec2(0.0, dUv)).ba;
  vec2 gzM = texture2D(uGradTex, uvE - vec2(0.0, dUv)).ba;

  float kScale = (bedDepth * 0.56) / max(2.0 * h, 0.05);
  float a00 = 1.0 - (gxP.x - gxM.x) * kScale;
  float a01 = -(gzP.x - gzM.x) * kScale;
  float a10 = -(gxP.y - gxM.y) * kScale;
  float a11 = 1.0 - (gzP.y - gzM.y) * kScale;

  // Regularized determinant of (A^T A + sigma^2 I) suppresses singular spikes cleanly
  float sigma2 = 0.085 + 0.045 * clamp(bedPixel, 0.0, 2.0);
  float m00 = a00 * a00 + a10 * a10 + sigma2;
  float m11 = a01 * a01 + a11 * a11 + sigma2;
  float m01 = a00 * a01 + a10 * a11;
  float det = max(0.025, m00 * m11 - m01 * m01);
  float rawFocus = clamp(inversesqrt(det) - 0.85, 0.0, 3.2);

  float depthFade = smoothstep(0.08, 0.42, bedDepth) * (1.0 - smoothstep(2.8, 9.2, bedDepth));
  return rawFocus * depthFade * shadowVal;
}

// Multi-population sun highlights (Sierra directSun)
vec3 directSun(
  vec3 N,
  vec3 longN,
  vec3 V,
  vec3 L,
  vec3 sunCol,
  float NdotV,
  float viewDist,
  float polMul,
  vec2 headBias
) {
  vec3 H = normalize(L + V);
  float nh = max(dot(N, H), 0.0);
  float nl = max(dot(N, L), 0.0);
  if (nl <= 0.001) return vec3(0.0);

  // Screen-space normal variance anti-aliasing (keeps highlights stable over distant chop)
  vec3 dndx = dFdx(N);
  vec3 dndy = dFdy(N);
  float nVar = min(0.22, dot(dndx, dndx) + dot(dndy, dndy));

  // 1. Anisotropic wind-aligned GGX solar disk
  float sSun = 0.00465; // physical solar angular radius (rad)
  float baseAlpha = sSun * 3.8 + mix(0.018, 0.055, smoothstep(18.0, 240.0, viewDist));
  float alphaX = sqrt(baseAlpha * baseAlpha * 1.45 + nVar * 0.48);
  float alphaZ = sqrt(baseAlpha * baseAlpha * 0.72 + nVar * 0.48);

  vec3 tangentX = normalize(vec3(uWindDir.x, 0.0, uWindDir.y) - N * dot(N, vec3(uWindDir.x, 0.0, uWindDir.y)));
  vec3 tangentZ = cross(N, tangentX);
  float hx = dot(H, tangentX) / max(alphaX, 0.004);
  float hz = dot(H, tangentZ) / max(alphaZ, 0.004);
  float hy = nh;
  float denomA = hx * hx + hz * hz + hy * hy;
  float D = 1.0 / (PI * max(alphaX * alphaZ, 1e-5) * max(denomA * denomA, 1e-6));
  float vh = clamp(1.0 - dot(V, H), 0.0, 1.0);
  float F = 0.0204 + 0.9796 * vh * vh * vh * vh * vh;
  float gVis = nl / max(0.08, 2.0 * (NdotV + nl));
  float ggxCore = min(4.2, D * gVis * F * 1.35);

  // 2. Low-sun sky arc (4-lobe exponential fit sharing one log2, redirected by longSlope)
  float arcDot = max(0.0001, dot(reflect(-V, longN), L));
  float lg = log2(arcDot);
  float lowSunWeight = 1.0 - smoothstep(0.08, 0.58, L.y);
  float skyArc = (
    exp2(lg * 18.0) * 0.22 +
    exp2(lg * 48.0) * 0.30 +
    exp2(lg * 130.0) * 0.32 +
    exp2(lg * 340.0) * 0.20
  ) * lowSunWeight * mix(0.35, 1.0, F);

  // 3. Isolated windward-biased glitter flashes (High & Medium FFT only)
  float glitter = 0.0;
  if (uUseFFT > 0.5 && uQuality > 0.5 && viewDist < 220.0) {
    float gBias = clamp(log2(max(1.0, viewDist * 0.045)), 0.0, 3.0);
    vec2 gUv = vBaseXZ * INV_BAND1 * 1.9 + uWindDir * (uTime * 0.048);
    vec2 gFine = texture2D(uGradTex, gUv, gBias).ba;
    vec3 gN = normalize(vec3(-(longN.x * -0.5 + gFine.x * 1.15), 1.0, -(longN.z * -0.5 + gFine.y * 1.15)));
    float gDot = max(dot(gN, H), 0.0);
    float headSea = 0.55 + 0.45 * smoothstep(-0.08, 0.14, dot(headBias, uWindDir));
    float energyKeep = 1.0 / (1.0 + gBias * 0.65);
    float gRough = mix(0.015, 0.068, smoothstep(10.0, 170.0, viewDist));
    float gD = exp(-(1.0 - gDot) / max(gRough * gRough * 0.65, 1e-4));
    glitter = min(3.8, gD * headSea * energyKeep * F * 4.6) * (1.0 - smoothstep(12.0, 220.0, viewDist));
  }

  return sunCol * (ggxCore + skyArc * 0.55 + glitter * 0.65) * polMul;
}

// Procedural sky + wispy cloud reflection (fallback & off-plane borders)
vec3 sampleProceduralSky(vec3 R) {
  float reflUp = clamp(R.y, 0.0, 1.0);
  vec3 skyCol = skyRadiance(R);
  vec2 cloudUV = (R.xz / (reflUp + 1.0)) * 0.48 + vec2(uTime * 0.0025, -uTime * 0.0018);
  float cloudMask = smoothstep(0.50, 0.84, texture2D(uSurfaceAtlas, cloudUV).b) * smoothstep(0.03, 0.28, reflUp);
  vec3 cloudCol = uAirHaze * 0.65 + uAirGlow * 0.28;
  return mix(skyCol, cloudCol, cloudMask * 0.45);
}

// Parallax-corrected planar reflection (Sierra riverMirror)
vec3 riverMirror(vec3 V, vec3 wNorm, vec3 procSky, float waveRough) {
  if (uUseReflection < 0.5 || abs(vWorldPosW.y - uReflPlaneY - vWaveDisp) > 0.45) {
    return procSky;
  }

  vec3 R = reflect(-V, wNorm);
  // Clamp downward-pointing reflection rays over troughs toward horizon to prevent mirroring water underneath
  float troughOcc = smoothstep(-0.18, 0.04, R.y);
  R.y = max(R.y, 0.015);
  R = normalize(R);

  vec4 flatClip = uReflVP * vec4(vWorldPosW.x, uReflPlaneY, vWorldPosW.z, 1.0);
  if (flatClip.w <= 1e-4) return procSky;
  vec2 baseUv = (flatClip.xy / flatClip.w) * 0.5 + 0.5;
  if (baseUv.x <= 0.002 || baseUv.x >= 0.998 || baseUv.y <= 0.002 || baseUv.y >= 0.998) {
    return procSky;
  }

  vec2 reflUv = baseUv;
  float edgeFade = 1.0;

  if (uUseReflDepth > 0.5) {
    float dSample = texture2D(uReflectionDepth, baseUv).r;
    float hitDist = 260.0;
    if (dSample < 0.9992) {
      vec3 hitWorld = reconstructWorld(baseUv, dSample, uReflInvVP);
      float rawDist = length(hitWorld - vWorldPosW);
      if (hitWorld.y > uReflPlaneY - 0.5 && rawDist > 0.6) {
        hitDist = min(rawDist, 260.0);
      }
    }
    vec3 targetWorld = vWorldPosW + R * hitDist;
    vec4 pertClip = uReflVP * vec4(targetWorld, 1.0);
    if (pertClip.w > 1e-4) {
      vec2 pertUv = (pertClip.xy / pertClip.w) * 0.5 + 0.5;
      // Blend gracefully back to flat UV if parallax perturbation drifts off target
      vec2 ed = min(pertUv, 1.0 - pertUv);
      float valid = smoothstep(0.0, 0.06, min(ed.x, ed.y));
      reflUv = mix(baseUv, clamp(pertUv, vec2(0.002), vec2(0.998)), valid * 0.92);
      edgeFade *= smoothstep(0.0, 0.05, min(min(baseUv.x, 1.0 - baseUv.x), min(baseUv.y, 1.0 - baseUv.y)));
    }
  } else {
    // Medium tier: clean normal-offset planar mirror
    vec2 distOff = wNorm.xz * mix(0.055, 0.018, waveRough);
    reflUv = clamp(baseUv + vec2(distOff.x, distOff.y * 0.65), vec2(0.002), vec2(0.998));
    edgeFade = smoothstep(0.0, 0.06, min(min(baseUv.x, 1.0 - baseUv.x), min(baseUv.y, 1.0 - baseUv.y)));
  }

  vec3 mirrorCol = sanitizeHDR(texture2D(uReflectionTex, reflUv).rgb);
  // Subtle darkening in occluded rapid troughs
  vec3 outCol = mix(procSky, mirrorCol, edgeFade*uPlanarWeight*(1.0-smoothstep(60.0,130.0,length(cameraPosition - vWorldPosW))));
  return outCol * mix(0.76, 1.0, troughOcc);
}

void main() {
  // Seamless clip between base ocean mesh and high-density camera-following near patch
  if (uClipBody > 0.5) {
    if (
      vBaseXZ.x < uBodyBounds.x || vBaseXZ.x > uBodyBounds.z ||
      vBaseXZ.y < uBodyBounds.y || vBaseXZ.y > uBodyBounds.w
    ) discard;
  }
  if (uUseNearHole > 0.5) {
    if (
      vBaseXZ.x > uNearHole.x && vBaseXZ.x < uNearHole.z &&
      vBaseXZ.y > uNearHole.y && vBaseXZ.y < uNearHole.w
    ) discard;
  }

  vec3 vToCam = cameraPosition - vWorldPosW;
  float viewDistW = length(vToCam);
  vec3 V_w = vToCam / max(viewDistW, 1e-4);
  // Sample the fixed coastline per pixel, independent of camera grid snapping.
  float bedDepth = vDepth;
  if (WORLD_SEA) {
    vec2 bedUv = (vWorldPosW.xz - uDepthTransform.xy) * uDepthTransform.zw;
    bedDepth = texture2D(uOceanDepth, bedUv).r * (255.0 / 16.0) - 2.0;
  }
  // Use the moving surface for contact, including run-up onto dry sand.
  float contactDepth = bedDepth + (WORLD_SEA ? vWaveDisp : 0.0);
  if (WORLD_SEA && contactDepth < -0.08 && gl_FrontFacing) discard;
  float vDepthPos = max(contactDepth, 0.0);
  float swell = 1.0 + ${OCEAN_SWELL_GAIN.toFixed(2)} * smoothstep(1.6, 6.4, bedDepth);
  vec2 screenUv = (vClipPos.xy / max(vClipPos.w, 1e-4)) * 0.5 + 0.5;
  float waterLinearZ = linearizeDepth(gl_FragCoord.z);

  float dayAmt = uAirDay;
  vec3 activeLightDir = normalize(uSunDir);
  vec3 activeLightCol = uSunColor;

  float shadowVal = getWaterShadow();

  // Multi-scale wind waves (full slope .xy, long slope .zw)
  vec2 headBias = vec2(0.0);
  vec4 windSlopes = surfaceWind(vBaseXZ, vWorldPosW.xz, viewDistW, vDepthPos, swell, uWaveScale, headBias);
  vec2 capGrad = windSlopes.xy;
  vec2 longGrad = windSlopes.zw;
  // Shading-only rollers keep the open sea from going flat when seen from the air.
  float rollerH = 0.0;
  float rollerW = WORLD_SEA ? smoothstep(3.0, 12.0, bedDepth) * smoothstep(50.0, 170.0, viewDistW)
    * (1.0 - smoothstep(1400.0, 3200.0, viewDistW)) : 0.0;
  if (rollerW > 0.001) {
    vec2 q = vWorldPosW.xz;
    float warp = sin(dot(q, vec2(0.013, -0.019))) * 2.6 + sin(dot(q, vec2(0.027, 0.011))) * 1.7;
    float a = dot(q, vec2(0.052, 0.031)) - 0.73 * uTime + warp;
    float b = dot(q, vec2(-0.021, 0.083)) - 0.86 * uTime - warp * 0.7;
    float c = dot(q, vec2(0.11, -0.067)) - 1.12 * uTime + warp * 1.4;
    vec2 slope = (vec2(0.052, 0.031) * 1.8 * cos(a) + vec2(-0.021, 0.083) * 0.9 * cos(b)
      + vec2(0.11, -0.067) * 0.5 * cos(c)) * rollerW;
    longGrad += slope;
    capGrad += slope;
    rollerH = (sin(a) * 0.55 + sin(b) * 0.3 + sin(c) * 0.15) * rollerW;
  }

  // Persistent wake simulation readout (sliding 80 m world-space ping-pong solver)
  float simFilm = 0.0;
  float simAir = 0.0;
  float wakeEdgeMask = 0.0;
  if (uWakeBounds.w > 0.5 && uQuality > 0.5) {
    vec2 wUv = (vWorldPosW.xz - uWakeBounds.xy) / uWakeBounds.z;
    if (wUv.x > 0.0 && wUv.x < 1.0 && wUv.y > 0.0 && wUv.y < 1.0) {
      vec2 ed = min(wUv, 1.0 - wUv);
      wakeEdgeMask = smoothstep(0.0, 0.08, min(ed.x, ed.y));
      vec4 wCenter = texture2D(uWakeTex, wUv);
      simFilm = clamp(wCenter.r, 0.0, 1.0) * wakeEdgeMask;
      simAir = clamp(wCenter.g, 0.0, 1.0) * wakeEdgeMask;

      float wL = texture2D(uWakeTex, wUv + vec2(-uWakeTexel, 0.0)).b;
      float wR = texture2D(uWakeTex, wUv + vec2(uWakeTexel, 0.0)).b;
      float wD = texture2D(uWakeTex, wUv + vec2(0.0, -uWakeTexel)).b;
      float wU = texture2D(uWakeTex, wUv + vec2(0.0, uWakeTexel)).b;
      float invSpan = uWakeBounds.z * 2.0 * uWakeTexel;
      vec2 wakeSlope = vec2(wR - wL, wU - wD) / max(invSpan, 0.08);
      capGrad += wakeSlope * 0.55 * wakeEdgeMask;
    }
  }

  // Fallback radial wake rings (Tier 0 Low or actors outside sliding wake window)
  float wakeFoam = simFilm;
  if (wakeEdgeMask < 0.5 && uPlayerWake.z > 0.01) {
    vec2 toP = vWorldPosW.xz - uPlayerWake.xy;
    float pDist = length(toP);
    if (pDist < 7.5) {
      float env = exp(-pDist * 0.52) * smoothstep(0.08, 0.42, pDist);
      float rings = sin(pDist * 7.2 - uTime * 7.8) * 0.5 + 0.5;
      float collar = exp(-(pDist - 0.55) * (pDist - 0.55) * 3.8);
      float detailMod = texture2D(uFrothMap, vWorldPosW.xz * 0.25).r;
      wakeFoam = max(
        wakeFoam,
        clamp((env * pow(max(rings, 1e-5), 1.8) * 0.78 + collar * 0.72) * uPlayerWake.z * (0.55 + 0.45 * detailMod), 0.0, 1.0)
      );
      if (pDist > 0.06) {
        capGrad += (toP / pDist) * (cos(pDist * 7.2 - uTime * 7.8) * env * uPlayerWake.z * 0.24);
      }
    }
  }

  float propFoam = 0.0;
  if (wakeEdgeMask < 0.5 && max(max(uPropWakes[0].w, uPropWakes[1].w),
                                max(uPropWakes[2].w, uPropWakes[3].w)) > 0.01) {
    float detProp = texture2D(uFrothMap, vWorldPosW.xz * 0.22).r;
    for (int i = 0; i < 4; i++) {
      vec4 pw = uPropWakes[i];
      if (pw.w > 0.01) {
        vec2 d = vWorldPosW.xz - pw.xy;
        float distSq = dot(d, d);
        float maxR = pw.z + 3.4;
        if (distSq < maxR * maxR) {
          float dist = sqrt(distSq);
          float collar = exp(-pow(abs(dist - pw.z * 0.85), 2.0) * 1.65);
          float trail = exp(-max(dist - pw.z, 0.0) * 0.85) * smoothstep(pw.z * 0.35, pw.z, dist);
          float ripple = sin(dist * 5.8 - uTime * 3.6 + float(i) * 1.7) * 0.5 + 0.5;
          capGrad += d * ((ripple - .5) * trail * pw.w * .48 / max(.12, dist)) * uMarsh;
          propFoam = max(propFoam, (collar * 0.82 + trail * ripple * 0.36) * pw.w * (0.52 + 0.58 * detProp));
        }
      }
    }
  }

  // Normalized height & froth foam synthesis (early-out friendly clearLake check)
  float effScale = max(uWaveScale, 0.22) * max(swell, 1.0);
  float waveNormRange = uUseFFT > 0.5 ? 0.24 : 0.48;
  float waveHNorm = smoothstep(-waveNormRange, waveNormRange, vWaveDisp / effScale);
  float swash = WORLD_SEA ? 0.0 : (
    sin(uTime * 1.75 + vWorldPosW.x * 0.08 + vWorldPosW.z * 0.04) * 0.055 +
    cos(uTime * 1.15 - vWorldPosW.z * 0.07 + vWorldPosW.x * 0.05) * 0.032
  ) * (1.0 - uFlow.w * 0.72);
  float effDepth = max(0.0, contactDepth + swash);

  float foamPotential = (1.0 - smoothstep(0.0, 2.2, effDepth) + vCrestPinch) * (1.0-uMarsh)
    + wakeFoam + propFoam + simAir;
  float totalFoam = 0.0;
  float foamRough = 0.0;
  float frothLace = 0.0;
  float frothGrain = 0.0;

  if (foamPotential > 0.025) {
    vec2 fShift = uFlow.w > 0.01 ? uFlow.xy * (-uTime * max(0.25, uFlow.z) * 0.14) : vec2(uTime * 0.014, -uTime * 0.009);
    vec4 frothA = texture2D(uFrothMap, vWorldPosW.xz * 0.19 + fShift);
    vec4 frothB = texture2D(uFrothMap, vWorldPosW.xz * 0.54 - fShift * 0.65 + vec2(0.41, 0.27));
    frothLace = frothA.r * 0.62 + frothB.r * 0.38;
    frothGrain = frothA.g * 0.45 + frothB.g * 0.55;
    float holeMask = frothA.a * 0.65 + frothB.a * 0.35;

    float shoreFoam = 0.0;
    if (uFlow.w > 0.01) {
      float bankZone = 1.0 - smoothstep(0.04, 0.90, effDepth);
      float streak = smoothstep(0.40, 0.84, frothLace + bankZone * 0.25);
      float bankEdge = (1.0 - smoothstep(0.0, 0.24, effDepth)) * smoothstep(0.25, 0.76, frothLace);
      shoreFoam = clamp(bankZone * streak * 0.72 + bankEdge * 0.56, 0.0, 1.0);
    } else {
      float warpedDepth = effDepth + (frothLace - 0.48) * 0.48;
      float surfMask = 1.0 - smoothstep(0.02, 1.65, effDepth);
      float lapA = sin(warpedDepth * 10.5 + (WORLD_SEA ? 2.35 : -2.35) * uTime + frothA.r * 2.8) * 0.5 + 0.5;
      float lapB = cos(warpedDepth * 6.5 - uTime * 1.55 - frothB.r * 3.2) * 0.5 + 0.5;
      float surfWeb = smoothstep(0.50, 0.86, lapA * 0.46 + lapB * 0.26 + frothLace * 0.58);
      float contactEdge = (1.0 - smoothstep(0.0, 0.24, effDepth)) * smoothstep(0.22, 0.74, frothLace * 0.7 + frothGrain * 0.45);
      shoreFoam = clamp((surfMask * surfWeb * 0.80 + contactEdge * 0.68) * clamp(0.48 + uWaveScale * 0.52, 0.48, 1.0), 0.0, 1.0);
    }

    if (WORLD_SEA) {
      // Break up the leading edge and let foam thin as the sheet drains.
      float fringe = (frothLace - 0.5) * 0.1 + (frothGrain - 0.5) * 0.045;
      effDepth = max(0.0, contactDepth + fringe * (1.0 - smoothstep(0.0, 0.35, effDepth)));
      shoreFoam *= smoothstep(0.0, 0.14, effDepth) * mix(0.54, 1.0, waveHNorm);
    }
    shoreFoam *= 1.0-uMarsh;
    float crestMask = smoothstep(0.28, 0.78, vCrestPinch + waveHNorm * 0.16)
      * smoothstep(0.42, 2.0, vDepthPos)
      * clamp(uWaveScale, 0.0, 1.0)
      * (1.0 - uFlow.w);
    float crestFoam = crestMask * smoothstep(0.48, 0.84, frothLace * 0.78 + frothGrain * 0.36) * 0.82;

    float rawWake = (wakeFoam + propFoam) * smoothstep(0.12, 0.66, holeMask * 0.75 + frothGrain * 0.48 + wakeFoam * 0.35);

    // Close-range dual-layer parallax foam slab (< 12 m on High tier)
    if (uQuality > 1.5 && viewDistW < 12.0 && (shoreFoam + crestFoam + rawWake) > 0.14) {
      float closeBlend = 1.0 - smoothstep(6.0, 12.0, viewDistW);
      float pile = 0.054 * clamp(shoreFoam + crestFoam + rawWake, 0.0, 1.0);
      vec2 pOff = (V_w.xz / max(0.32, abs(V_w.y))) * pile * 1.45;
      float capThick = texture2D(uFrothMap, vWorldPosW.xz * 0.54 - fShift * 0.65 + vec2(0.41, 0.27) + pOff).b;
      float support = frothA.b * 0.72;
      float tauTop = capThick * 3.8;
      float tauBot = support * 2.4;
      float layerFoam = clamp((1.0 - 1.0 / (1.0 + tauTop)) * 0.88 + (1.0 - 1.0 / (1.0 + tauBot)) * 0.30, 0.0, 1.0);
      rawWake = mix(rawWake, max(rawWake, rawWake * layerFoam * 1.18), closeBlend);
      shoreFoam = mix(shoreFoam, shoreFoam * (0.72 + 0.52 * layerFoam), closeBlend);
    }

    totalFoam = clamp(shoreFoam * 0.92 + crestFoam + rawWake, 0.0, 1.0);
    foamRough = totalFoam;
  }

  // Perturbed normals (separate longN for sky-arc reflection, full wNorm for Fresnel/GGX)
  float faceSign = gl_FrontFacing ? 1.0 : -1.0;
  vec3 macroN = normalize(vWorldMacroNormal) * faceSign;
  vec2 dampedCap = capGrad * (1.0 - totalFoam * 0.58);
  vec3 wNorm = normalize(vec3(
    macroN.x - dampedCap.x * 0.90 * faceSign,
    macroN.y,
    macroN.z - dampedCap.y * 0.90 * faceSign
  ));
  vec3 longN = normalize(vec3(
    macroN.x - longGrad.x * 0.65 * faceSign,
    macroN.y,
    macroN.z - longGrad.y * 0.65 * faceSign
  ));

  // The ocean heightfield bottoms out around 6.6 metres.
  float clearCrest = 1.0 - uMarsh;
  vec3 wetSand = mix(vec3(0.16, 0.16, 0.11), uShallowColor, 0.48);
  vec3 shallowRich = mix(vec3(0.012, 0.295, 0.305), uShallowColor, 0.58);
  vec3 deepRich = mix(vec3(0.004, 0.029, 0.062), uDeepColor, 0.62);
  if (uSea > 0.5) {
    float tropics = smoothstep(-420.0, 520.0, vBaseXZ.x + 0.42 * vBaseXZ.y);
    float offshore = smoothstep(2.5, 6.2, vDepthPos);
    float desert = smoothstep(280.0, 600.0, vBaseXZ.x) * smoothstep(580.0, 1040.0, -vBaseXZ.y);
    vec3 coast = mix(vec3(0.015, 0.29, 0.52), vec3(0.025, 0.72, 0.80), tropics);
    coast = mix(coast, vec3(.138,.175,.145), desert);
    clearCrest = 1.0 - .72 * max(desert,offshore);
    vec3 abyss = vec3(.005,.026,.052);
    shallowRich = mix(coast, abyss, offshore);
    deepRich = mix(coast * 0.53, abyss, offshore);
  }
  vec3 sigmaExt = mix(vec3(0.22, 0.075, 0.045), vec3(0.39, 0.22, 0.29), uFlow.w);

  if (uMarsh > .5) {
    shallowRich = uShallowColor;
    deepRich = uDeepColor;
    sigmaExt = vec3(1.3,1.1,1.9);
  }
  vec3 waterCol = vec3(0.0);
  float alpha = 1.0;

  if (gl_FrontFacing) {
    float refrPath = vDepthPos;
    float bedDepth = vDepthPos;
    vec3 refractedScene = vec3(0.0);
    bool didRefract = false;

    // Single-pass screen-space bed refraction (Sierra bedRay + bedCorrection)
    if (uUseRefraction > 0.5 && uQuality > 0.5 && viewDistW < 95.0) {
      vec3 rayT = refract(-V_w, wNorm, ETA_AIR_WATER);
      float rawCenterD = texture2D(uRefractionDepth, clamp(screenUv, vec2(0.001), vec2(0.999))).r;
      float centerLinZ = linearizeDepth(rawCenterD);
      float approxThickness = rawCenterD >= 0.999999 ? 24.0 : max(0.0, centerLinZ - waterLinearZ);

      // Project refraction offset scaled smoothly by edge compression (monotonic, zero UV inversion)
      float refractReach = min(0.055, min(approxThickness, vDepthPos) / max(20.0, waterLinearZ))
                         * smoothstep(0.0, 0.65, vDepthPos);
      vec2 rawOff = (mat3(viewMatrix) * (rayT + V_w)).xy * refractReach * (1.0 - totalFoam * 0.7);
      // Slight aspect correction
      rawOff.x *= uResolution.y / max(uResolution.x, 1.0);
      vec2 monoOff = rawOff * inversesqrt(1.0 + dot(rawOff, rawOff) * 320.0);
      vec2 refrUv = clamp(screenUv + monoOff, vec2(0.002), vec2(0.998));

      float refrRawD = texture2D(uRefractionDepth, refrUv).r;
      float refrLinZ = linearizeDepth(refrRawD);

      // Reject foreground geometry sitting closer than the water plane
      if (refrLinZ < waterLinearZ - 0.02) {
        refrUv = clamp(screenUv, vec2(0.002), vec2(0.998));
        refrRawD = rawCenterD;
        refrLinZ = centerLinZ;
      } else if (uQuality > 1.5 && abs(refrLinZ - centerLinZ) > 0.85) {
        // High tier single-step ledge refinement (bedCorrection)
        vec2 midUv = mix(screenUv, refrUv, 0.5);
        float midRawD = texture2D(uRefractionDepth, midUv).r;
        float midLinZ = linearizeDepth(midRawD);
        if (midLinZ > waterLinearZ + 0.01) {
          refrUv = midUv;
          refrRawD = midRawD;
          refrLinZ = midLinZ;
        }
      }

      if (refrRawD < 0.999999 && refrLinZ >= waterLinearZ) {
        vec3 bedWorld = reconstructViewWorld(refrUv, refrRawD);
        refrPath = length(bedWorld - vWorldPosW);
        bedDepth = max(0.02, vWorldPosW.y - bedWorld.y);

        // Receiver-space analytical caustics projected onto the real submerged bed
        float caust = 0.0;
        if (uMarsh < .5 && uUseFFT > 0.5) {
          caust = bedFocus(bedWorld, activeLightDir, bedDepth, shadowVal);
        } else if (uMarsh < .5) {
          float cFade = smoothstep(0.08, 0.40, bedDepth) * (1.0 - smoothstep(1.4, 4.5, bedDepth));
          float vCell = texture2D(uSurfaceAtlas, bedWorld.xz * 0.24 + vec2(uTime * 0.04, uTime * 0.03)).a;
          caust = pow(max(1.0 - vCell * 1.45, 0.0), 2.6) * cFade * shadowVal;
        }

        refractedScene = sanitizeHDR(texture2D(uRefractionTex, refrUv).rgb);
        refractedScene += activeLightCol * vec3(0.085, 0.13, 0.12) * min(caust, 1.4) * (1.0 - smoothstep(9.0, 32.0, viewDistW)) * (0.25 + 0.75 * dayAmt);
        // Scale emerging radiance by (n_air / n_water)^2 and Beer-Lambert transmission
        vec3 T_view = exp(-sigmaExt * refrPath);
        vec3 skyWaterReturn = shallowRich * SKY_TRANSMIT * (0.35 + 0.65 * dayAmt) * (1.0 - T_view * 0.82);
        float T_down = exp(-dot(sigmaExt, vec3(0.25, 0.45, 0.30)) * (bedDepth * MEAN_SKY_PATH) * 0.45);
        vec3 bedLight = refractedScene * T_view * mix(0.65, 1.0, T_down) * EMERGE_FACTOR * 1.65;
        vec3 deepScatter = mix(deepRich, skyWaterReturn, smoothstep(0.0, 4.0, refrPath) * 0.48 + 0.15) * (1.0 - T_view);
        waterCol = bedLight + deepScatter;
        didRefract = true;
      } else if (refrLinZ >= waterLinearZ) {
        // Deep open water (sky-background behind bed depth far plane)
        refrPath = 22.0;
        bedDepth = max(vDepthPos, 8.0);
        waterCol = deepRich * (0.35 + 0.65 * dayAmt);
        didRefract = true;
      }
    }

    float localBed = didRefract ? uPlanarWeight*(1.0-smoothstep(52.0,95.0,viewDistW)) : 0.0;
    if (localBed < 1.0) {
      vec3 captured = waterCol;
      float shoreBlend = smoothstep(0.02, 0.62, vDepthPos);
      float dAbs = max(vDepthPos - 0.12, 0.0);
      vec3 transmittance = exp(-sigmaExt * dAbs);
      waterCol = mix(deepRich, mix(wetSand, shallowRich, shoreBlend), clamp(transmittance, vec3(0.0), vec3(1.0)));

      float caustFade = smoothstep(0.08, 0.40, vDepthPos) * (1.0 - smoothstep(1.25, 3.8, vDepthPos));
      float caustDist = 1.0 - smoothstep(12.0, 140.0, viewDistW);
      if (uMarsh < .5 && caustFade * caustDist > 0.0) {
        float v1 = 1.0 - texture2D(uSurfaceAtlas, vWorldPosW.xz * 0.16 + vec2(uTime * 0.04, uTime * 0.025)).a * 1.5;
        float v2 = 1.0 - texture2D(uSurfaceAtlas, vWorldPosW.xz * 0.27 - vec2(uTime * 0.03, -uTime * 0.035)).a * 1.5;
        float caustNet = pow(max(v1, 0.0) * max(v2, 0.0) * 2.2, 1.4);
        waterCol += vec3(0.055, 0.125, 0.125) * caustNet * caustFade * caustDist * (0.28 + 0.72 * dayAmt) * shadowVal;
      }
      waterCol = mix(waterCol, captured, localBed);
    }

    // Trough darkening vs crest brightening & cast shadows
    float ndl = max(dot(wNorm, activeLightDir), 0.0);
    float lightShade = mix(0.68, 1.06, waveHNorm) * (0.76 + 0.36 * ndl) * mix(0.32, 1.0, dayAmt) * mix(0.58, 1.0, shadowVal);
    waterCol *= mix(lightShade, mix(0.84, 1.05, lightShade), localBed);

    // Backlit emerald-aqua subsurface scattering inside thin wave crests (crestLightThrough)
    float crestThin = smoothstep(0.30, 0.96, waveHNorm) * (0.28 + 0.72 * vCrestPinch);
    float backDot = clamp(dot(V_w, normalize(-activeLightDir + wNorm * 0.58)), 0.0, 1.0);
    float backScatter = pow(max(backDot, 1e-5), 3.0);
    float ambientCrest = (0.30 + 0.70 * (dot(wNorm, activeLightDir) * 0.5 + 0.5)) * crestThin;
    float depthMaskSSS = smoothstep(0.22, 1.8, vDepthPos);
    vec3 sssTint = mix(vec3(0.010, 0.14, 0.15), vec3(0.032, 0.30, 0.28), crestThin);
    vec3 sssCol = sssTint * (ambientCrest * 0.26 + backScatter * crestThin * 0.68)
      * mix(vec3(0.35, 0.52, 0.68), activeLightCol, 0.78) * depthMaskSSS * (0.25 + 0.85 * dayAmt) * mix(0.42, 1.0, shadowVal);
    waterCol += sssCol * clearCrest * (1.0 - totalFoam * 0.78);

    // Subsurface entrained bubble cloud (aerated scattering from wake solver)
    if (simAir > 0.01) {
      float tauAir = 48.0 * simAir * simAir * min(0.22, max(0.06, bedDepth * 0.3));
      float airFrac = 1.0 - exp(-tauAir);
      vec3 airCol = mix(vec3(0.08, 0.42, 0.48), vec3(0.66, 0.85, 0.90), 0.45 + 0.45 * ndl) * mix(0.35, 1.0, dayAmt) * mix(0.55, 1.0, shadowVal);
      waterCol = mix(waterCol, airCol, airFrac * 0.72);
    }

    // Matte foam lit by sun + sky ambient
    vec3 foamLit = uFoamColor * mix(vec3(0.28, 0.36, 0.48), vec3(0.95, 0.97, 1.0), 0.25 + 0.75 * max(ndl, 0.22))
      * mix(0.36, 1.0, dayAmt) * mix(0.58, 1.0, shadowVal);
    foamLit = mix(mix(shallowRich * 1.35, foamLit, 0.65), foamLit, smoothstep(0.26, 0.82, totalFoam));
    waterCol = mix(waterCol, foamLit, totalFoam);

    // Fresnel + parallax-corrected planar reflection (with procedural sky fallback)
    waterCol *= 1.0 + rollerH * 0.55;
    waterCol = mix(waterCol, foamLit, smoothstep(0.55, 0.86, rollerH) * 0.4);
    float NdotV = max(dot(wNorm, V_w), 0.0);
    float polGlintMul = 1.0;
    float fresnel = filmFresnel(wNorm, V_w, vDepthPos, polGlintMul);
    float reflStrength = clamp(mix(0.03, 0.92, fresnel), 0.02, 0.88) * (1.0 - totalFoam * 0.86);

    vec3 R_w = reflect(-V_w, wNorm);
    vec3 procSky = sampleProceduralSky(R_w);
    vec3 reflCol = procSky;
    if (viewDistW < 130.0) reflCol = riverMirror(V_w, wNorm, procSky, foamRough);

    vec3 finalCol = mix(waterCol, reflCol, reflStrength);

    // Multi-population sun highlights (anisotropic GGX + low-sun arc + glitter flashes)
    vec3 sunGlint = uQuality > 0.5
      ? directSun(wNorm, longN, V_w, activeLightDir, activeLightCol, NdotV, viewDistW, polGlintMul, headBias)
      : activeLightCol * oceanHighlight(wNorm, V_w, activeLightDir, NdotV, viewDistW) * polGlintMul;
    finalCol += sunGlint * (1.0 - totalFoam * 0.92) * smoothstep(0.05, 0.25, vDepthPos) * shadowVal;

    float edgeAlpha = smoothstep(0.004, 0.18, effDepth);
    if (WORLD_SEA) {
      // The captured bed can be closer than the depth atlas on steep banks.
      float film = mix(effDepth, min(effDepth, refrPath), localBed);
      edgeAlpha = smoothstep(0.0, 0.21, film);
    }
    float pathLength = effDepth / max(abs(V_w.y), 0.18);
    float depthAlpha = mix(0.15, 0.98, 1.0 - exp(-pathLength * (mix(0.105, 0.28, uFlow.w) + uMarsh * .95)));
    alpha = mix(max(mix(depthAlpha, 0.96, fresnel * 0.72), totalFoam * 0.95) * edgeAlpha,
                WORLD_SEA ? edgeAlpha : max(edgeAlpha, totalFoam * 0.95), localBed);

    // Apply scene fog manually
    finalCol = waterAtmosphere(finalCol, -vToCam);
    finalCol = sanitizeHDR(finalCol);
    gl_FragColor = vec4(finalCol, alpha);
  } else {
    // Underwater Snell's window (critical angle cos(theta_c) = 0.6612 for n = 1.333)
    float NdotV = max(dot(wNorm, V_w), 0.0);
    float sinT2 = (IOR_WATER * IOR_WATER) * max(0.0, 1.0 - NdotV * NdotV);
    float snellOpen = 1.0 - smoothstep(0.86, 1.03, sinT2);

    vec3 outDir = vec3(-V_w.x * IOR_WATER, sqrt(max(0.04, 1.0 - min(sinT2, 0.99))), -V_w.z * IOR_WATER);
    vec3 snellSky = sampleProceduralSky(normalize(outDir));
    float sunDisc = pow(max(dot(normalize(outDir), activeLightDir), 0.0), 42.0) * dayAmt;
    snellSky += activeLightCol * sunDisc * 1.4;

    // Horizon rim fallback inspired by snell.js along critical boundary ring
    float rimBand = smoothstep(0.68, 0.94, sinT2) * (1.0 - smoothstep(0.94, 1.06, sinT2));
    vec3 rimCol = mix(vec3(0.02, 0.16, 0.24), shallowRich * 0.55, dayAmt);

    // Total internal reflection outside Snell's window
    vec3 internalCol = mix(vec3(0.012, 0.10, 0.18), shallowRich * 0.28, smoothstep(0.0, 0.65, NdotV) * dayAmt);
    internalCol *= exp(-0.028 * min(viewDistW, 38.0));

    vec3 finalCol = mix(internalCol, snellSky, snellOpen * 0.88);
    finalCol = mix(finalCol, rimCol, rimBand * 0.35);

    finalCol = waterAtmosphere(finalCol, -vToCam);
    finalCol = sanitizeHDR(finalCol);
    gl_FragColor = vec4(finalCol, 0.97);
  }

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
