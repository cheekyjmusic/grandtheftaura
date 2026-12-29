// =============================================================================
// wallDetail.js — world-space wall texturing + procedural surface detail (v3)
//
// WHY: building walls are batched unit boxes that get SCALED to size, and walls are cut into
// many small boxes around windows/doors. A normal UV map therefore stretches the texture
// differently on every piece (bricks of every size, seams at every window). This hook
// replaces the UVs of a material with a projection from WORLD SPACE, in metres, so a brick or
// cladding panel is the same size on every piece and runs continuously across cut-outs.
//
// Procedural layers (zero extra textures):
//   * large + medium albedo variation + fine near-field grain
//   * vertical grime near ground + optional floor-ledge rain streaks (`floorH`)
//   * optional horizontal variation (`horizVar`) for roofs, marble lobbies & plazas
//   * opt-in architectural patterns (`pattern` 1..5):
//       1 = ceramic/stone tile grid + grout + per-tile shade
//       2 = clean metal / precast / ashlar cladding panel seams
//       3 = mechanical louver slats + bay mullions (vertical faces only)
//       4 = painted interior drywall stipple + subtle board seam
//       5 = board-formed architectural concrete + formwork bands + tie recesses
//   * NaN-safe micro bump + parallax occlusion relief + cavity AO
// =============================================================================
import * as THREE from 'three';
import { loadTexture } from './assets.js';
import { GPU, addMaterialEffect } from './gpu.js';
import { wall } from './gpuWorld/wall.js';
import { windowGlass } from './gpuWorld/glass.js';

// Metres covered by ONE repeat of the texture, per surface type.
export const WALL_TILE_METRES = {
  brick: 2.2,
  siding: 2.6,
  concrete: 3.4,
  plaster: 3.0,
  stone: 3.0,
  namako: 2.4,
  earth: 3.2,
  marble: 3.6,
  granite: 2.4,
  brushedsteel: 2.4,
  metal: 2.4,
  sidewalk: 3.8,
  wood: 2.4,
  fabric: 1.6,
  drywall: 2.8,
  tile: 1.8,
  louver: 2.4,
  default: 3.0
};

// Default relief depth per surface type.
// Existing building kinds keep pattern/panelStrength/horizVar = 0 so non-tower assets stay unchanged.
export const WALL_DEPTH_PRESETS = {
  brick:        { parallax: 0.022,  texBump: 2.8,  cavity: 0.95, brickBias: 0.75, bump: 1.15 },
  stone:        { parallax: 0.012,  texBump: 2.2,  cavity: 0.80, brickBias: 0.0,  bump: 1.10 },
  namako:       { parallax: 0.009,  texBump: 1.8,  cavity: 0.65, brickBias: 0.0,  bump: 0.95 },
  siding:       { parallax: 0.007,  texBump: 1.6,  cavity: 0.55, brickBias: 0.0,  bump: 0.90 },
  earth:        { parallax: 0.005,  texBump: 1.4,  cavity: 0.50, brickBias: 0.0,  bump: 0.95 },
  concrete:     { parallax: 0.003,  texBump: 1.1,  cavity: 0.40, brickBias: 0.0,  bump: 0.90 },
  plaster:      { parallax: 0.002,  texBump: 1.0,  cavity: 0.35, brickBias: 0.0,  bump: 0.85 },
  marble:       { parallax: 0.001,  texBump: 0.55, cavity: 0.16, brickBias: 0.0,  bump: 0.35 },
  granite:      { parallax: 0.0015, texBump: 0.70, cavity: 0.22, brickBias: 0.0,  bump: 0.60 },
  brushedsteel: { parallax: 0.0,    texBump: 0.45, cavity: 0.18, brickBias: 0.0,  bump: 0.32 },
  metal:        { parallax: 0.0,    texBump: 0.40, cavity: 0.15, brickBias: 0.0,  bump: 0.30 },
  sidewalk:     { parallax: 0.003,  texBump: 1.0,  cavity: 0.35, brickBias: 0.0,  bump: 0.85 },
  wood:         { parallax: 0.001,  texBump: 0.85, cavity: 0.25, brickBias: 0.0,  bump: 0.55 },
  fabric:       { parallax: 0.0,    texBump: 0.75, cavity: 0.20, brickBias: 0.0,  bump: 1.05 },
  drywall:      { parallax: 0.0,    texBump: 0.0,  cavity: 0.08, brickBias: 0.0,  bump: 0.55 },
  tile:         { parallax: 0.0,    texBump: 0.45, cavity: 0.28, brickBias: 0.0,  bump: 0.32 },
  louver:       { parallax: 0.0,    texBump: 0.35, cavity: 0.40, brickBias: 0.0,  bump: 0.30 },
  default:      { parallax: 0.004,  texBump: 1.2,  cavity: 0.45, brickBias: 0.0,  bump: 0.90 }
};

// Shared uniforms. uWdDetail = 0 on the LOW graphics tier (detail off, world UVs stay).
export const wallDetailUniforms = {
  uWdDetail: { value: 1 }
};

export function setWallDetailQuality(tier) {
  wallDetailUniforms.uWdDetail.value = tier === 'low' ? 0 : (tier === 'medium' ? 0.7 : 1);
}

const VERT_DECL = /* glsl */ `
varying vec3 vWdPos;
varying vec3 vWdNrm;
varying vec2 vWdUv;
uniform float uWdTile;
`;

// Runs after begin_vertex: `transformed`, `position`, `normal` all exist here.
const VERT_BODY = /* glsl */ `
{
  vec4 wdP = vec4(transformed, 1.0);
  vec3 wdN = normal;
  #ifdef USE_INSTANCING
    wdP = instanceMatrix * wdP;
    wdN = mat3(instanceMatrix) * wdN;
  #endif
  wdP = modelMatrix * wdP;
  wdN = normalize(mat3(modelMatrix) * wdN);
  vWdPos = wdP.xyz;
  vWdNrm = wdN;
  vec3 wdA = abs(wdN);
  vec2 wdUv;
  if (wdA.y > wdA.x && wdA.y > wdA.z) wdUv = wdP.xz;
  else if (wdA.x > wdA.z) wdUv = vec2(wdP.z, wdP.y);
  else wdUv = vec2(wdP.x, wdP.y);
  wdUv /= max(uWdTile, 0.001);
  vWdUv = wdUv;
  #ifdef USE_MAP
    vMapUv = wdUv;
  #endif
  #ifdef USE_BUMPMAP
    vBumpMapUv = wdUv;
  #endif
  #ifdef USE_NORMALMAP
    vNormalMapUv = wdUv;
  #endif
  #ifdef USE_ROUGHNESSMAP
    vRoughnessMapUv = wdUv;
  #endif
}
`;

const FRAG_DECL = /* glsl */ `
varying vec3 vWdPos;
varying vec3 vWdNrm;
varying vec2 vWdUv;
uniform float uWdDetail;
uniform float uWdGrime;
uniform float uWdGrain;
uniform float uWdTile;
uniform float uWdParallax;
uniform float uWdTexBump;
uniform float uWdCavity;
uniform float uWdBrickBias;
uniform float uWdHorizVar;
uniform float uWdFloorH;
uniform float uWdPattern;
uniform float uWdPanelX;
uniform float uWdPanelY;
uniform float uWdPanelStr;

float wdHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float wdNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = wdHash(i), b = wdHash(i + vec2(1.0, 0.0));
  float c = wdHash(i + vec2(0.0, 1.0)), d = wdHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// Projected 2D coordinate used by every procedural layer (same axis rule as the vertex stage).
vec2 wdPlane() {
  vec3 a = abs(vWdNrm);
  if (a.y > a.x && a.y > a.z) return vWdPos.xz;
  if (a.x > a.z) return vec2(vWdPos.z, vWdPos.y);
  return vec2(vWdPos.x, vWdPos.y);
}
// Analytical world-space tangent/bitangent aligned with +u and +v of vWdUv (works on rotated walls too).
void wdBasis(out vec3 wdN, out vec3 wdTu, out vec3 wdBu) {
  wdN = normalize(vWdNrm);
  vec3 wdA = abs(wdN);
  vec3 rawT;
  vec3 rawB;
  if (wdA.y > wdA.x && wdA.y > wdA.z) {
    rawT = vec3(1.0, 0.0, 0.0);
    rawB = vec3(0.0, 0.0, 1.0);
  } else if (wdA.x > wdA.z) {
    rawT = vec3(0.0, 0.0, 1.0);
    rawB = vec3(0.0, 1.0, 0.0);
  } else {
    rawT = vec3(1.0, 0.0, 0.0);
    rawB = vec3(0.0, 1.0, 0.0);
  }
  vec3 tProj = rawT - wdN * dot(rawT, wdN);
  vec3 bProj = rawB - wdN * dot(rawB, wdN);
  float tLen = length(tProj);
  float bLen = length(bProj);
  wdTu = tLen > 1e-4 ? tProj / tLen : rawT;
  wdBu = bLen > 1e-4 ? bProj / bLen : rawB;
}
float wdHeight(vec2 q) {
  return wdNoise(q * 22.0) * 0.55 + wdNoise(q * 7.0) * 0.45;
}
// Returns vec3(height 0..1, seamMask 0..1, cellTone -0.5..0.5)
vec3 wdPatternEval(vec2 q, float pat, float px, float py, float camDist) {
  if (pat < 0.5) return vec3(0.5, 0.0, 0.0);
  vec2 sz = vec2(max(px, 0.08), max(py, 0.08));
  vec2 gUv = q / sz;
  float aa = clamp(camDist * 0.0020, 0.004, 0.045);

  if (pat < 1.5) {
    // Pattern 1: Ceramic / stone tile grid (running-bond stagger on vertical walls)
    float rowIdx = floor(gUv.y);
    float isWall = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));
    vec2 tUv = vec2(gUv.x + mod(rowIdx, 2.0) * 0.5 * isWall, gUv.y);
    vec2 tId = floor(tUv);
    vec2 tf = fract(tUv);
    float eX = min(tf.x, 1.0 - tf.x) * sz.x;
    float eY = min(tf.y, 1.0 - tf.y) * sz.y;
    float gW = max(0.008, aa * 0.25);
    float seam = max(
      1.0 - smoothstep(gW * 0.45, gW * 1.35, eX),
      1.0 - smoothstep(gW * 0.45, gW * 1.35, eY)
    );
    float tone = wdHash(tId + vec2(3.7, 9.1)) - 0.5;
    return vec3(1.0 - seam, seam, tone);
  }
  if (pat < 2.5) {
    // Pattern 2: Clean metal / precast / ashlar cladding panel seams
    vec2 pId = floor(gUv);
    vec2 pf = fract(gUv);
    float eX = min(pf.x, 1.0 - pf.x) * sz.x;
    float eY = min(pf.y, 1.0 - pf.y) * sz.y;
    float gW = max(0.018, aa * 0.85);
    float seam = max(
      1.0 - smoothstep(gW * 0.35, gW * 1.45, eX),
      1.0 - smoothstep(gW * 0.35, gW * 1.45, eY)
    );
    float tone = wdHash(pId + vec2(17.3, 5.9)) - 0.5;
    return vec3(clamp(1.0 - seam * 0.90, 0.0, 1.0), seam, tone);
  }
  if (pat < 3.5) {
    // Pattern 3: Mechanical ventilation louver slats with vertical bay mullions
    float slats = fract(q.y / 0.22);
    float slatFade = 1.0 - smoothstep(45.0, 140.0, camDist);
    float louver = mix(0.5, smoothstep(0.08, 0.36, slats) * (1.0 - smoothstep(0.76, 0.98, slats)), slatFade);
    float vMull = 1.0 - smoothstep(0.035, 0.085, min(fract(gUv.x), 1.0 - fract(gUv.x)) * sz.x);
    float seam = max((1.0 - louver) * 0.85 * slatFade, vMull);
    return vec3(clamp(louver * (1.0 - vMull * 0.4), 0.0, 1.0), seam, 0.0);
  }
  if (pat < 4.5) {
    // Pattern 4: Painted interior drywall (subtle board joint + soft roller stipple)
    float boardW = max(px, 1.2);
    float eBoard = min(fract(q.x / boardW), 1.0 - fract(q.x / boardW)) * boardW;
    float joint = (1.0 - smoothstep(0.0, 0.025, eBoard)) * 0.20;
    float stipple = wdNoise(q * 48.0) * 0.5 + wdNoise(q * 110.0) * 0.5;
    return vec3(mix(0.5, stipple, 0.45) - joint * 0.2, joint, 0.0);
  }
  // Pattern 5: Board-formed architectural concrete (seams + tie-rod holes + formwork bands)
  vec2 cId = floor(gUv);
  vec2 cf = fract(gUv);
  float ceX = min(cf.x, 1.0 - cf.x) * sz.x;
  float ceY = min(cf.y, 1.0 - cf.y) * sz.y;
  float cgW = max(0.018, aa * 0.85);
  float cSeam = max(
    1.0 - smoothstep(cgW * 0.35, cgW * 1.45, ceX),
    1.0 - smoothstep(cgW * 0.35, cgW * 1.45, ceY)
  );
  float isWallC = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));
  float tieFade = (1.0 - smoothstep(14.0, 44.0, camDist)) * isWallC;
  float bigPanel = step(1.2, sz.x) * step(1.2, sz.y);
  vec2 hD = (abs(cf - vec2(0.5)) - vec2(0.28, 0.25)) * sz;
  float tieDot = (1.0 - smoothstep(0.018, 0.044, length(hD))) * tieFade * bigPanel * 0.58;
  float boards = (wdNoise(vec2(q.x * 0.6, floor(q.y / 0.28) * 1.7)) - 0.5) * 0.14 * isWallC * tieFade;
  float cH = clamp(1.0 - max(cSeam * 0.88, tieDot) + boards, 0.0, 1.0);
  float cTone = (wdHash(cId + vec2(17.3, 5.9)) - 0.5) + boards * 0.7;
  return vec3(cH, max(cSeam, tieDot * 0.72), cTone);
}
// NaN-safe "perturb normal from a height gradient" (same maths as three's bumpmap chunk).
vec3 wdPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection) {
  vec3 sx = dFdx(surf_pos.xyz);
  vec3 sy = dFdy(surf_pos.xyz);
  if (dot(sx, sx) < 1e-12 || dot(sy, sy) < 1e-12) return surf_norm;
  vec3 vSigmaX = normalize(sx);
  vec3 vSigmaY = normalize(sy);
  vec3 vN = surf_norm;
  vec3 R1 = cross(vSigmaY, vN);
  vec3 R2 = cross(vN, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDirection;
  if (abs(fDet) < 1e-6) return surf_norm;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  vec3 res = abs(fDet) * surf_norm - vGrad;
  return dot(res, res) > 1e-10 ? normalize(res) : surf_norm;
}
`;

// Inject after the map, bump and tangent normal sampler declarations.
const FRAG_HEIGHT_FN = /* glsl */ `
float wdTexHeight(vec2 uv) {
  #ifdef AURA_RELIEF
    return texture2D(normalMap, uv).a;
  #else
  float h = 0.5;
  #ifdef USE_BUMPMAP
    h = texture2D(bumpMap, uv).r;
  #elif defined(USE_MAP)
    vec3 mc0 = texture2D(map, uv).rgb;
    h = dot(mc0, vec3(0.299, 0.587, 0.114));
  #endif
  #ifdef USE_MAP
    if (uWdBrickBias > 0.001) {
      vec3 mc = texture2D(map, uv).rgb;
      vec3 mp = sqrt(max(mc, vec3(0.0)));
      float mx = max(mp.r, max(mp.g, mp.b));
      float mn = min(mp.r, min(mp.g, mp.b));
      float chroma = mx - mn;
      float luma = dot(mp, vec3(0.299, 0.587, 0.114));
      float brickLike = smoothstep(0.05, 0.14, chroma);
      float brickH = clamp(brickLike * 0.68 + smoothstep(0.02, 0.55, luma) * 0.32, 0.0, 1.0);
      h = mix(h, max(h * 0.45, brickH), uWdBrickBias);
    }
  #endif
  return smoothstep(0.04, 0.92, clamp(h, 0.0, 1.0));
  #endif
}
`;

// Before map_fragment: 8-layer steep parallax occlusion mapping + mortar overhang shadow.
const FRAG_MAP_PRE = /* glsl */ `
vec2 wdUvP = vWdUv;
float wdPomH = 0.5;
float wdPomFade = 0.0;
float wdPomActive = 0.0;
float wdPomShadow = 1.0;
vec4 wdPreMapDiff = diffuseColor;
vec3 wdBaseMapSample = vec3(1.0);
#if defined(USE_MAP) || defined(USE_BUMPMAP)
if (uWdDetail > 0.001) {
  float wdCamDist = length(cameraPosition - vWdPos);
  wdPomFade = 1.0 - smoothstep(5.0, 26.0, wdCamDist);
  if (uWdParallax > 0.0001 && wdPomFade > 0.005) {
    #ifdef USE_MAP
      wdBaseMapSample = texture2D(map, vMapUv).rgb;
    #endif
    wdPomActive = 1.0;
    vec3 wdN0, wdTu0, wdBu0;
    wdBasis(wdN0, wdTu0, wdBu0);
    vec3 wdToCam = cameraPosition - vWdPos;
    float wdVLen = max(length(wdToCam), 1e-4);
    vec3 wdV = wdToCam / wdVLen;
    float wdVN = dot(wdV, wdN0);
    if (wdVN < 0.0) { wdN0 = -wdN0; wdVN = -wdVN; }
    vec3 wdVtan = wdV - wdN0 * wdVN;
    vec2 wdSlope = vec2(dot(wdVtan, wdTu0), dot(wdVtan, wdBu0)) / (wdVN + 0.42);
    float wdMaxShift = uWdParallax * 2.1;
    vec2 wdFullShift = wdSlope * (uWdParallax * wdPomFade * uWdDetail);
    float wdShiftLen = length(wdFullShift);
    if (wdShiftLen > wdMaxShift) wdFullShift *= wdMaxShift / wdShiftLen;

    const float wdLayers = 8.0;
    float wdLayerDepth = 1.0 / wdLayers;
    vec2 wdDeltaUv = wdFullShift / wdLayers;
    vec2 wdCurUv = vWdUv;
    float wdCurLayer = 0.0;
    float wdCurDepth = 1.0 - wdTexHeight(wdCurUv);
    float wdPrevDepth = wdCurDepth;
    vec2 wdPrevUv = wdCurUv;
    for (int i = 0; i < 8; i++) {
      if (wdCurLayer >= wdCurDepth) break;
      wdPrevUv = wdCurUv;
      wdPrevDepth = wdCurDepth;
      wdCurUv -= wdDeltaUv;
      wdCurLayer += wdLayerDepth;
      wdCurDepth = 1.0 - wdTexHeight(wdCurUv);
    }
    float wdBefore = wdPrevDepth - (wdCurLayer - wdLayerDepth);
    float wdAfter = wdCurLayer - wdCurDepth;
    float wdW = clamp(wdAfter / max(wdBefore + wdAfter, 1e-4), 0.0, 1.0);
    wdUvP = mix(wdCurUv, wdPrevUv, wdW);
    wdPomH = wdTexHeight(wdUvP);

    vec2 wdSunStep = vec2(0.0, 0.0085) * (uWdParallax / 0.020);
    float wdHUp1 = wdTexHeight(wdUvP + wdSunStep);
    float wdHUp2 = wdTexHeight(wdUvP + wdSunStep * 2.2);
    float wdOcc = max(0.0, max(wdHUp1 - wdPomH - 0.06, (wdHUp2 - wdPomH - 0.14) * 0.7));
    wdPomShadow = clamp(1.0 - wdOcc * 1.45 * wdPomFade * uWdDetail * uWdCavity, 0.35, 1.0);
  } else if (wdPomFade > 0.005) {
    wdPomH = wdTexHeight(vWdUv);
  }
}
#endif
`;

// After map_fragment: resample map at parallax-hit UV while preserving multiplicative hooks (e.g. weather.js wetness).
const FRAG_MAP_POST = /* glsl */ `
#ifdef USE_MAP
if (wdPomActive > 0.5) {
  vec3 wdRefRgb = wdPreMapDiff.rgb * wdBaseMapSample;
  vec3 wdGain = mix(
    vec3(1.0),
    clamp(diffuseColor.rgb / max(wdRefRgb, vec3(0.002)), vec3(0.15), vec3(2.5)),
    smoothstep(vec3(0.0005), vec3(0.006), wdRefRgb)
  );
  vec4 wdPomSample = texture2D(map, wdUvP);
  diffuseColor.rgb = wdPreMapDiff.rgb * wdPomSample.rgb * wdGain;
  diffuseColor.a = wdPreMapDiff.a * wdPomSample.a;
}
#endif
`;

// After color_fragment: diffuseColor is final albedo * vertex colour.
const FRAG_ALBEDO = /* glsl */ `
vec3 wdPat = vec3(0.5, 0.0, 0.0);
float wdPatMask = 0.0;
if (uWdDetail > 0.001) {
  vec2 wdQ = wdPlane();
  float wdSide = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));      // vertical faces only
  float wdHorizAmt = mix(uWdHorizVar, 1.0, wdSide);
  float wdBig = wdNoise(wdQ * 0.45 + 3.1);
  float wdMid = wdNoise(wdQ * 1.9 + 11.7);
  float wdVar = (wdBig - 0.5) * 0.20 + (wdMid - 0.5) * 0.12;
  float wdViewDist = length(vViewPosition);
  float wdNear = 1.0 - smoothstep(18.0, 50.0, wdViewDist);         // fine detail fades with distance (no shimmer)
  float wdFine = (wdNoise(wdQ * 38.0) - 0.5) * 0.10 * uWdGrain * wdNear;
  // dirt gathers near the ground and streaks down from top edges / floor ledges
  float wdRel = vWdPos.y - uWdBaseY;
  float wdGround = (1.0 - smoothstep(0.0, 2.2, wdRel)) * step(-0.5, wdRel) * wdSide;
  float wdStreak = wdNoise(vec2(wdQ.x * 5.5, wdQ.y * 0.35 + 2.0));
  wdStreak = smoothstep(0.55, 0.95, wdStreak) * 0.5 * wdSide;
  float wdDirt = clamp(wdGround * 0.55 + wdStreak * 0.7, 0.0, 0.85) * uWdGrime;
  if (uWdFloorH > 0.5) {
    float wdFy = fract(max(wdRel, 0.0) / uWdFloorH);
    float wdLedge = smoothstep(0.76, 1.0, wdFy) * wdSide;
    float wdDrip = wdNoise(vec2(wdQ.x * 3.8, floor(max(wdRel, 0.0) / uWdFloorH) * 7.3 + wdQ.y * 0.22));
    wdDirt = clamp(wdDirt + wdLedge * (0.16 + 0.32 * smoothstep(0.4, 0.9, wdDrip)) * uWdGrime, 0.0, 0.85);
  }
  float wdAO = 1.0 + (wdVar + wdFine) * uWdDetail * wdHorizAmt;
  diffuseColor.rgb *= wdAO;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.38, 0.34), wdDirt * uWdDetail);
  // Optional architectural pattern (tile grout, cladding seams, louvers, drywall, board-formed concrete)
  if (uWdPattern > 0.5 && uWdPanelStr > 0.001) {
    wdPat = wdPatternEval(wdQ, uWdPattern, uWdPanelX, uWdPanelY, wdViewDist);
    float wdPatGate = (uWdPattern > 2.5 && uWdPattern < 3.5) ? wdSide : 1.0;
    wdPatMask = wdPat.y * uWdPanelStr * uWdDetail * wdPatGate;
    float wdSeamShade = (uWdPattern > 2.5 && uWdPattern < 3.5)
      ? 0.28
      : ((uWdPattern > 3.5 && uWdPattern < 4.5) ? 0.86 : 0.52);
    diffuseColor.rgb *= mix(1.0, wdSeamShade, wdPatMask);
    diffuseColor.rgb *= 1.0 + wdPat.z * 0.14 * uWdPanelStr * uWdDetail * wdPatGate;
  }
  // Deep mortar cavity AO + overhang contact shadow makes bricks pop even in indirect light
  if (wdPomFade > 0.005) {
    float wdCavityAO = mix(1.0, mix(0.46, 1.12, smoothstep(0.04, 0.86, wdPomH)), wdPomFade * uWdDetail * uWdCavity * wdSide);
    float wdOverhang = mix(1.0, wdPomShadow, wdSide);
    diffuseColor.rgb *= wdCavityAO * wdOverhang;
  }
}
`;

// After roughnessmap_fragment: matte recessed mortar & grout seams vs livelier tile/metal/brick faces.
const FRAG_ROUGH = /* glsl */ `
#if defined(USE_MAP) || defined(USE_BUMPMAP)
if (uWdDetail > 0.001 && wdPomFade > 0.005 && uWdBrickBias > 0.001 && roughnessFactor > 0.55) {
  float wdSideR = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));
  float wdBrickTop = smoothstep(0.25, 0.78, wdPomH);
  float wdTargetRough = mix(max(roughnessFactor, 0.94), min(roughnessFactor, 0.78), wdBrickTop);
  roughnessFactor = clamp(mix(roughnessFactor, wdTargetRough, wdPomFade * uWdDetail * wdSideR), 0.05, 1.0);
}
#endif
if (uWdDetail > 0.001 && wdPatMask > 0.01) {
  float wdSeamRough = uWdPattern < 2.5 ? 0.90 : 0.84;
  roughnessFactor = clamp(mix(roughnessFactor, max(roughnessFactor, wdSeamRough), wdPatMask), 0.05, 1.0);
}
`;

// After normal_fragment_maps: texture edge bevels + architectural pattern bevels + procedural micro relief.
const FRAG_NORMAL = /* glsl */ `
if (uWdDetail > 0.001) {
  #if (defined(USE_MAP) || defined(USE_BUMPMAP)) && !defined(AURA_RELIEF)
  float wdTexFade = 1.0 - smoothstep(8.0, 32.0, length(vViewPosition));
  if (uWdTexBump > 0.001 && wdTexFade > 0.005) {
    vec3 wdNw, wdTu, wdBu;
    wdBasis(wdNw, wdTu, wdBu);
    vec3 wdToCamN = cameraPosition - vWdPos;
    if (dot(wdToCamN, wdNw) < 0.0) wdNw = -wdNw;
    float wdEps = clamp(0.008 / max(uWdTile, 0.1), 0.0012, 0.006);
    float wdHL = wdTexHeight(wdUvP - vec2(wdEps, 0.0));
    float wdHR = wdTexHeight(wdUvP + vec2(wdEps, 0.0));
    float wdHD = wdTexHeight(wdUvP - vec2(0.0, wdEps));
    float wdHU = wdTexHeight(wdUvP + vec2(0.0, wdEps));
    float wdGainN = uWdTexBump * uWdDetail * wdTexFade;
    vec3 wdDeltaW = -((wdHR - wdHL) * wdTu + (wdHU - wdHD) * wdBu) * wdGainN;
    vec3 wdDeltaV = (viewMatrix * vec4(wdDeltaW, 0.0)).xyz;
    float wdDL = length(wdDeltaV);
    if (wdDL > 2.2) wdDeltaV *= 2.2 / wdDL;
    vec3 wdNOut = normal + wdDeltaV;
    if (dot(wdNOut, wdNOut) > 1e-6) normal = normalize(wdNOut);
  }
  #endif
  if (uWdPattern > 0.5 && uWdPanelStr > 0.001) {
    float wdPD = length(vViewPosition);
    float wdPFade = 1.0 - smoothstep(10.0, 58.0, wdPD);
    float wdSidePN = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));
    float wdPGate = (uWdPattern > 2.5 && uWdPattern < 3.5) ? wdSidePN : 1.0;
    if (wdPFade * wdPGate > 0.005) {
      vec3 wdPNw, wdPTu, wdPBu;
      wdBasis(wdPNw, wdPTu, wdPBu);
      if (dot(cameraPosition - vWdPos, wdPNw) < 0.0) wdPNw = -wdPNw;
      float wdPE = uWdPattern < 1.5 ? 0.006 : ((uWdPattern > 2.5 && uWdPattern < 3.5) ? 0.025 : 0.014);
      vec2 wdPQ = wdPlane();
      float wdPHL = wdPatternEval(wdPQ - vec2(wdPE, 0.0), uWdPattern, uWdPanelX, uWdPanelY, wdPD).x;
      float wdPHR = wdPatternEval(wdPQ + vec2(wdPE, 0.0), uWdPattern, uWdPanelX, uWdPanelY, wdPD).x;
      float wdPHD = wdPatternEval(wdPQ - vec2(0.0, wdPE), uWdPattern, uWdPanelX, uWdPanelY, wdPD).x;
      float wdPHU = wdPatternEval(wdPQ + vec2(0.0, wdPE), uWdPattern, uWdPanelX, uWdPanelY, wdPD).x;
      float wdPStr = ((uWdPattern > 3.5 && uWdPattern < 4.5) ? 0.35 : 1.15) * uWdPanelStr * uWdDetail * wdPFade * wdPGate;
      vec3 wdPDW = -((wdPHR - wdPHL) * wdPTu + (wdPHU - wdPHD) * wdPBu) * wdPStr;
      vec3 wdPDV = (viewMatrix * vec4(wdPDW, 0.0)).xyz;
      float wdPDL = length(wdPDV);
      if (wdPDL > 1.8) wdPDV *= 1.8 / wdPDL;
      vec3 wdPNOut = normal + wdPDV;
      if (dot(wdPNOut, wdPNOut) > 1e-6) normal = normalize(wdPNOut);
    }
  }
  #ifndef AURA_RELIEF
  vec2 wdQ2 = wdPlane();
  float wdH = wdHeight(wdQ2);
  float wdNear2 = 1.0 - smoothstep(14.0, 40.0, length(vViewPosition));
  vec2 wdG = vec2(dFdx(wdH), dFdy(wdH)) * uWdBump * uWdDetail * wdNear2 * 0.45;
  if (dot(wdG, wdG) > 1e-10) normal = wdPerturb(-vViewPosition, normal, wdG, faceDirection);
  #endif
}
`;

/**
 * Patch a Standard/Physical material so it projects its textures from world space and gains
 * deep parallax occlusion relief + procedural wall detail. Idempotent. `opts`:
 *   tile          metres per texture repeat (default by `kind`)
 *   kind          key of WALL_TILE_METRES / WALL_DEPTH_PRESETS
 *   grime         0..1 dirt strength (default 0.8)
 *   grain         0..1 fine speckle (default 1)
 *   bump          micro bump strength (default by `kind`)
 *   parallax      max UV parallax depth (default by `kind`)
 *   texBump       beveled texture edge normal strength (default by `kind`)
 *   cavity        0..1 mortar cavity AO + overhang shadow (default by `kind`)
 *   brickBias     0..1 chroma bias keeping bricks proud of grey mortar (default by `kind`)
 *   baseY         world Y that counts as "ground" for the dirt gradient (default 0)
 *   horizVar      0..1 subtle albedo variation on horizontal faces (default 0)
 *   floorH        >0.5 enables repeating rain-drip darkening every floorH metres (default 0)
 *   pattern       0=none, 1=tile, 2=panel cladding, 3=louver, 4=drywall, 5=board-formed concrete
 *   panelX        panel/tile width in metres (default 2.0)
 *   panelY        panel/tile height in metres (default 2.0)
 *   panelStrength 0..1 intensity of pattern seams, bevels & tile variation (default 0)
 */
export function applyWallDetail(mat, opts = {}) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  if (mat.__wallDetail) return mat;      // own property: Material.clone() must not inherit "already patched"
  mat.__wallDetail = true;
  mat.userData.finish ??= opts.kind;
  if (opts.kind === 'concrete') {
    mat.__concreteWall = true;
    mat.map = loadTexture('assets/textures/concreteWall.png');
    mat.normalMap = loadTexture('assets/textures/concreteWall_nor_gl.png', {
      colorSpace: THREE.NoColorSpace
    });
    mat.bumpMap = null;
  }

  const tile = opts.tile ?? WALL_TILE_METRES[opts.kind] ?? WALL_TILE_METRES.default;
  const preset = WALL_DEPTH_PRESETS[opts.kind]
    ?? (Math.abs(tile - WALL_TILE_METRES.brick) < 0.05 ? WALL_DEPTH_PRESETS.brick : WALL_DEPTH_PRESETS.default);
  const grime = opts.grime ?? 0.8;
  const grain = opts.grain ?? 1;
  const bump = opts.bump ?? preset.bump;
  const parallax = opts.parallax ?? (mat.__concreteWall ? 0 : preset.parallax);
  const texBump = opts.texBump ?? (mat.__concreteWall ? 0 : preset.texBump);
  const cavity = opts.cavity ?? preset.cavity;
  const brickBias = opts.brickBias ?? preset.brickBias;
  const baseY = opts.baseY ?? 0;
  const horizVar = opts.horizVar ?? 0;
  const floorH = opts.floorH ?? 0;
  const pattern = opts.pattern ?? 0;
  const panelX = opts.panelX ?? 2.0;
  const panelY = opts.panelY ?? 2.0;
  const panelStrength = opts.panelStrength ?? 0;
  if (GPU) {
    mat.userData.gpuWall = { tile, grime, grain, bump, parallax, texBump, cavity, brickBias, baseY,
      horizVar, floorH, pattern, panelX, panelY, panelStrength };
    addMaterialEffect(mat, node => wall(node, wallDetailUniforms.uWdDetail), 'wall');
  }
  const prevCompile = mat.onBeforeCompile;
  const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;

  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|walldetail-v3';

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uWdTile = { value: tile };
    shader.uniforms.uWdDetail = wallDetailUniforms.uWdDetail;
    shader.uniforms.uWdGrime = { value: grime };
    shader.uniforms.uWdGrain = { value: grain };
    shader.uniforms.uWdBump = { value: bump };
    shader.uniforms.uWdParallax = { value: parallax };
    shader.uniforms.uWdTexBump = { value: texBump };
    shader.uniforms.uWdCavity = { value: cavity };
    shader.uniforms.uWdBrickBias = { value: brickBias };
    shader.uniforms.uWdBaseY = { value: baseY };
    shader.uniforms.uWdHorizVar = { value: horizVar };
    shader.uniforms.uWdFloorH = { value: floorH };
    shader.uniforms.uWdPattern = { value: pattern };
    shader.uniforms.uWdPanelX = { value: panelX };
    shader.uniforms.uWdPanelY = { value: panelY };
    shader.uniforms.uWdPanelStr = { value: panelStrength };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_DECL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_DECL + '\nuniform float uWdBump;\nuniform float uWdBaseY;')
      .replace('#include <normalmap_pars_fragment>', '#include <normalmap_pars_fragment>\n' + FRAG_HEIGHT_FN)
      .replace('#include <map_fragment>', FRAG_MAP_PRE + '\n#include <map_fragment>\n' + FRAG_MAP_POST)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_ALBEDO)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL);
  };
  mat.needsUpdate = true;
  return mat;
}



// =============================================================================
// WINDOW GLASS
// One shared transparent material draws every window, so the "realism" has to come from the
// shader rather than from extra geometry:
//   * fresnel: glass is clear head-on and mirror-like at grazing angles (alpha + sky tint)
//   * a soft diagonal sheen band that slides across neighbouring panes (reads as reflection)
//   * faint smudges / dirt so panes are not perfect
//   * at night ~half of all windows glow warm, picked per pane from its position
//     (a pane = one instance, so the id is the instance centre -> no extra geometry/lights)
// =============================================================================
export const glassUniforms = {
  uWdNight: { value: 0 }
};

const GLASS_VERT_DECL = /* glsl */ `
varying float vGlassId;
varying vec3 vGlassW;
`;
const GLASS_VERT_BODY = /* glsl */ `
{
  vec4 gp = vec4(transformed, 1.0);
  vec3 gc = vec3(0.0);
  #ifdef USE_INSTANCING
    gp = instanceMatrix * gp;
    gc = instanceMatrix[3].xyz;
  #endif
  vGlassW = (modelMatrix * gp).xyz;
  vec3 gcw = (modelMatrix * vec4(gc, 1.0)).xyz;
  vGlassId = fract(sin(dot(floor(gcw * 1.7), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}
`;
const GLASS_FRAG_DECL = /* glsl */ `
varying float vGlassId;
varying vec3 vGlassW;
uniform float uWdNight;
float gdHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float gdNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gdHash(i), gdHash(i + vec2(1.0, 0.0)), f.x), mix(gdHash(i + vec2(0.0, 1.0)), gdHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;
// before lighting: warm interior glow for "lit" rooms
const GLASS_EMISSIVE = /* glsl */ `
{
  float gLit = step(0.5, vGlassId);
  float gWarm = 0.55 + 0.45 * fract(vGlassId * 9.17);
  vec3 gCol = mix(vec3(1.0, 0.74, 0.38), vec3(0.72, 0.86, 1.0), step(0.86, fract(vGlassId * 3.7)));   // a few TV-blue rooms
  totalEmissiveRadiance += gCol * uWdNight * gLit * gWarm * 1.25;
  diffuseColor.a = min(0.88, diffuseColor.a + uWdNight * gLit * 0.42);
}
`;
const GLASS_SURFACE = /* glsl */ `
{
  float gF = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 3.0);
  float gs = fract(dot(vGlassW, normalize(vec3(1.0, 0.55, 0.8))) * 0.17 + vGlassId * 0.3);
  float gBand = smoothstep(0.30, 0.42, gs) - smoothstep(0.50, 0.66, gs);
  float gSm = gdNoise(vGlassW.xy * 2.3 + vGlassW.zy * 2.3) * 0.6 + gdNoise(vGlassW.xz * 7.0 + vGlassW.y * 5.0) * 0.4;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.90, 1.0), clamp(gF * 0.55 + gBand * 0.22, 0.0, 0.8));
  diffuseColor.a = clamp(diffuseColor.a + gF * 0.45 + gBand * 0.10 + (gSm - 0.5) * 0.07, 0.0, 0.92);
  roughnessFactor = clamp(roughnessFactor + (gSm - 0.4) * 0.10, 0.02, 0.5);
}
`;

export function applyGlassDetail(mat) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  if (mat.__glassDetail) return mat;
  mat.__glassDetail = true;
  addMaterialEffect(mat, node => windowGlass(node, glassUniforms.uWdNight), 'glass');
  const prevCompile = mat.onBeforeCompile;
  const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|glassdetail';
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uWdNight = glassUniforms.uWdNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + GLASS_VERT_DECL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + GLASS_VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLASS_FRAG_DECL)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + GLASS_EMISSIVE)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + GLASS_SURFACE);
  };
  mat.needsUpdate = true;
  return mat;
}
