// ./water/spectrum.js
import * as THREE from 'three';
import { GPU } from '../gpu.js';
import { checkFboComplete, PASS_VERTEX_SHADER, shaderMaterial, WaterTarget } from './gpu.js';

// Physical dual-band spectrum constants (matched to Sierra Water pipeline)
export const BAND0_SIZE = 26.4;          // Long wind-chop domain (m)
export const BAND1_SIZE = 5.82;          // Short gravity-capillary domain (m)
export const BAND0_PEAK = 4.6;           // Peak wavelength band 0 (m)
export const BAND1_PEAK = 0.96;          // Peak wavelength band 1 (m)
export const BAND0_HEADING = 0.48;       // rad
export const BAND1_HEADING = 0.26;       // rad
export const BAND0_RMS_SLOPE = 0.081;    // Physical RMS slope band 0
export const BAND1_RMS_SLOPE = 0.051;    // Physical RMS slope band 1
export const GRAVITY = 9.81;             // m/s^2
export const SURFACE_TENSION = 0.000074; // gamma / rho (m^3/s^2)
export const SLOPE_ENCODE_SCALE = 1.0;   // Unbiased signed HalfFloat gradients
export const ORBIT_STRENGTH = 0.154;     // Orbital horizontal crest sharpening factor

const TWO_PI = Math.PI * 2;
const MAX_BUOYANCY_MODES = 896;
const MIN_UPDATE_INTERVAL = 1 / 65;      // Bound FFT work on high-refresh displays
const SHELL_BIN_WIDTH = 0.35;            // rad/m shell grouping for CPU buoyancy

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

function wrapAngle(a) {
  let r = a % TWO_PI;
  if (r > Math.PI) r -= TWO_PI;
  if (r < -Math.PI) r += TWO_PI;
  return r;
}

// Deterministic Mulberry32 PRNG for reproducible wavefields and CPU/GPU parity
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianPair(rng) {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  const mag = Math.sqrt(-2.0 * Math.log(u1));
  return [mag * Math.cos(TWO_PI * u2), mag * Math.sin(TWO_PI * u2)];
}

export function dispersionOmega(k) {
  return Math.sqrt(GRAVITY * k + SURFACE_TENSION * k * k * k);
}

// Wrapped bimodal Gaussian directional spreading (Grainger et al. 2023)
// Splits shorter modes (k/kp in [1.15, 2.75]) symmetrically up to +/-45 deg
function directionalWeight(angle, heading, kRatio) {
  const dPhi = wrapAngle(angle - heading);

  // Smooth bimodal split angle (0 below 1.15 kp, ramps to pi/4 across 1.15..2.75 kp)
  const splitRamp = smoothstep(1.15, 2.05, kRatio);
  const splitRelease = 1.0 - 0.35 * smoothstep(2.75, 4.8, kRatio);
  const delta = (Math.PI * 0.25) * splitRamp * splitRelease;

  // Slightly narrower near peak, broadening for shorter capillary tails
  const sigma = 0.44 + 0.34 * smoothstep(1.0, 3.6, kRatio);
  const inv2Sig2 = 1.0 / (2.0 * sigma * sigma);

  let lobe = 0.0;
  for (let w = -1; w <= 1; w++) {
    const d = dPhi + w * TWO_PI;
    const dm = d - delta;
    const dp = d + delta;
    lobe += Math.exp(-dm * dm * inv2Sig2) + Math.exp(-dp * dp * inv2Sig2);
  }
  lobe *= 0.5;

  // Suppress opposite-traveling wind energy while keeping oblique cross-seas
  const windward = 0.16 + 0.84 * smoothstep(-0.52, 0.48, Math.cos(dPhi));
  return lobe * windward;
}

// Finite-fetch k^-4 saturation spectrum density in 2D wavevector space
function spectrumDensity(k, kp, angle, heading) {
  if (k <= 1e-5) return 0.0;
  const kRatio = k / kp;
  const lowCut = Math.exp(-1.25 * (kp * kp) / (k * k));
  const tail = 1.0 / (k * k * k * k);
  // Subtle enhancement for short gravity-capillary ripples to preserve crispness
  const capLift = 1.0 + 0.18 * smoothstep(2.0, 6.0, kRatio);
  const dir = directionalWeight(angle, heading, kRatio);
  return tail * lowCut * capLift * dir;
}

function buildDualBandData(size) {
  const count = size * size;
  const fwd = new Float32Array(count * 4);
  const rev = new Float32Array(count * 4);

  const dk0 = TWO_PI / BAND0_SIZE;
  const dk1 = TWO_PI / BAND1_SIZE;
  const kp0 = TWO_PI / BAND0_PEAK;
  const kp1 = TWO_PI / BAND1_PEAK;
  const half = size * 0.5;
  const cutHi = 0.45 * size;
  const cutLo = 0.37 * size;

  const rng0 = createRng(0x51e2a001);
  const rng1 = createRng(0x51e2b002);

  // Store unnormalized amplitudes so both forward & reverse share exact random phases
  const phase0Re = new Float32Array(count);
  const phase0Im = new Float32Array(count);
  const phase1Re = new Float32Array(count);
  const phase1Im = new Float32Array(count);
  const amp0Fwd = new Float32Array(count);
  const amp0Rev = new Float32Array(count);
  const amp1Fwd = new Float32Array(count);
  const amp1Rev = new Float32Array(count);

  let sumSlope0F = 0;
  let sumSlope0R = 0;
  let sumSlope1F = 0;
  let sumSlope1R = 0;
  let cross0 = 0;
  let cross1 = 0;

  for (let iz = 0; iz < size; iz++) {
    const mz = iz <= half ? iz : iz - size;
    for (let ix = 0; ix < size; ix++) {
      const mx = ix <= half ? ix : ix - size;
      const idx = iz * size + ix;

      // Zero DC and Nyquist row/col so every active mode has a unique -k partner
      if ((mx === 0 && mz === 0) || Math.abs(mx) === half || Math.abs(mz) === half) {
        continue;
      }

      const r = Math.hypot(mx, mz);
      const circ = 1.0 - smoothstep(cutLo, cutHi, r);
      if (circ <= 1e-6) continue;

      const angle = Math.atan2(mz, mx);
      const k0 = r * dk0;
      const k1 = r * dk1;

      const [g0r, g0i] = gaussianPair(rng0);
      const [g1r, g1i] = gaussianPair(rng1);
      phase0Re[idx] = g0r;
      phase0Im[idx] = g0i;
      phase1Re[idx] = g1r;
      phase1Im[idx] = g1i;
      const g0Sq = g0r * g0r + g0i * g0i;
      const g1Sq = g1r * g1r + g1i * g1i;

      const a0f = Math.sqrt(spectrumDensity(k0, kp0, angle, BAND0_HEADING)) * circ;
      const a0r = Math.sqrt(spectrumDensity(k0, kp0, angle, BAND0_HEADING + Math.PI)) * circ;
      const a1f = Math.sqrt(spectrumDensity(k1, kp1, angle, BAND1_HEADING)) * circ;
      const a1r = Math.sqrt(spectrumDensity(k1, kp1, angle, BAND1_HEADING + Math.PI)) * circ;

      amp0Fwd[idx] = a0f;
      amp0Rev[idx] = a0r;
      amp1Fwd[idx] = a1f;
      amp1Rev[idx] = a1r;

      // Parseval factor 0.5 for real field h = Re(sum h_hat e^{ik.x})
      const k0Sq = k0 * k0 * 0.5;
      const k1Sq = k1 * k1 * 0.5;
      sumSlope0F += k0Sq * a0f * a0f * g0Sq;
      sumSlope0R += k0Sq * a0r * a0r * g0Sq;
      sumSlope1F += k1Sq * a1f * a1f * g1Sq;
      sumSlope1R += k1Sq * a1r * a1r * g1Sq;
      cross0 += k0Sq * a0f * a0r * g0Sq;
      cross1 += k1Sq * a1f * a1r * g1Sq;
    }
  }

  const s0f = sumSlope0F > 1e-12 ? BAND0_RMS_SLOPE / Math.sqrt(sumSlope0F) : 0;
  const s0r = sumSlope0R > 1e-12 ? BAND0_RMS_SLOPE / Math.sqrt(sumSlope0R) : 0;
  const s1f = sumSlope1F > 1e-12 ? BAND1_RMS_SLOPE / Math.sqrt(sumSlope1F) : 0;
  const s1r = sumSlope1R > 1e-12 ? BAND1_RMS_SLOPE / Math.sqrt(sumSlope1R) : 0;

  const rho0 = (sumSlope0F > 1e-12 && sumSlope0R > 1e-12)
    ? clamp(cross0 / Math.sqrt(sumSlope0F * sumSlope0R), 0, 1)
    : 1;
  const rho1 = (sumSlope1F > 1e-12 && sumSlope1R > 1e-12)
    ? clamp(cross1 / Math.sqrt(sumSlope1F * sumSlope1R), 0, 1)
    : 1;

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const g0r = phase0Re[i], g0i = phase0Im[i];
    const g1r = phase1Re[i], g1i = phase1Im[i];
    fwd[p] = amp0Fwd[i] * s0f * g0r;
    fwd[p + 1] = amp0Fwd[i] * s0f * g0i;
    fwd[p + 2] = amp1Fwd[i] * s1f * g1r;
    fwd[p + 3] = amp1Fwd[i] * s1f * g1i;

    rev[p] = amp0Rev[i] * s0r * g0r;
    rev[p + 1] = amp0Rev[i] * s0r * g0i;
    rev[p + 2] = amp1Rev[i] * s1r * g1r;
    rev[p + 3] = amp1Rev[i] * s1r * g1i;
  }

  // Build merged opposite-traveling Band 0 mode list for zero-readback CPU buoyancy
  const pairs = [];
  for (let iz = 0; iz < size; iz++) {
    const mz = iz <= half ? iz : iz - size;
    for (let ix = 0; ix < size; ix++) {
      const mx = ix <= half ? ix : ix - size;
      // Half-plane selection: each (k, -k) pair appears exactly once
      if (mz < 0 || (mz === 0 && mx <= 0)) continue;
      if (Math.abs(mx) === half || Math.abs(mz) === half) continue;

      const idxPos = iz * size + ix;
      const ixNeg = (size - ix) % size;
      const izNeg = (size - iz) % size;
      const idxNeg = izNeg * size + ixNeg;

      const fpR = fwd[idxPos * 4], fpI = fwd[idxPos * 4 + 1];
      const fnR = fwd[idxNeg * 4], fnI = fwd[idxNeg * 4 + 1];
      const rpR = rev[idxPos * 4], rpI = rev[idxPos * 4 + 1];
      const rnR = rev[idxNeg * 4], rnI = rev[idxNeg * 4 + 1];

      // Total elevation energy of this pair across fwd/rev
      const energy =
        (fpR * fpR + fpI * fpI) + (fnR * fnR + fnI * fnI) +
        (rpR * rpR + rpI * rpI) + (rnR * rnR + rnI * rnI);
      if (energy <= 1e-11) continue;

      const kx = mx * dk0;
      const kz = mz * dk0;
      const k = Math.hypot(kx, kz);
      pairs.push({
        kx, kz, k, mx, mz,
        omega: dispersionOmega(k),
        energy,
        fpR, fpI,
        fnR, fnI, // negated imaginary taken during rotation: conj(fn)
        rpR, rpI,
        rnR, rnI
      });
    }
  }

  pairs.sort((a, b) => b.energy - a.energy);
  const keep = Math.min(MAX_BUOYANCY_MODES, pairs.length);
  const trimmed = pairs.slice(0, keep);

  // Pack into contiguous typed arrays sorted by energy (with |k| shell metadata)
  const modeCount = trimmed.length;
  const kx = new Float32Array(modeCount);
  const kz = new Float32Array(modeCount);
  const k = new Float32Array(modeCount);
  const ix = new Uint8Array(modeCount);
  const iz = new Uint8Array(modeCount);
  let radius = 0;
  const omega = new Float32Array(modeCount);
  const fpR = new Float32Array(modeCount);
  const fpI = new Float32Array(modeCount);
  const fnR = new Float32Array(modeCount);
  const fnI = new Float32Array(modeCount);
  const rpR = new Float32Array(modeCount);
  const rpI = new Float32Array(modeCount);
  const rnR = new Float32Array(modeCount);
  const rnI = new Float32Array(modeCount);
  const cTot = new Float32Array(modeCount);
  const sTot = new Float32Array(modeCount);

  // Group indices by |k| shell so footprint filtering can evaluate whole shells cleanly
  const shellMap = new Map();
  for (let i = 0; i < modeCount; i++) {
    const m = trimmed[i];
    kx[i] = m.kx;
    kz[i] = m.kz;
    k[i] = m.k;
    ix[i] = m.mx + half;
    iz[i] = m.mz + half;
    radius = Math.max(radius, Math.abs(m.mx), m.mz);
    omega[i] = m.omega;
    fpR[i] = m.fpR;
    fpI[i] = m.fpI;
    fnR[i] = m.fnR;
    fnI[i] = m.fnI;
    rpR[i] = m.rpR;
    rpI[i] = m.rpI;
    rnR[i] = m.rnR;
    rnI[i] = m.rnI;

    const bin = Math.floor(m.k / SHELL_BIN_WIDTH);
    let sh = shellMap.get(bin);
    if (!sh) {
      sh = { kCenter: (bin + 0.5) * SHELL_BIN_WIDTH, indices: [] };
      shellMap.set(bin, sh);
    }
    sh.indices.push(i);
  }

  const shells = Array.from(shellMap.values())
    .sort((a, b) => a.kCenter - b.kCenter)
    .map((sh) => ({
      kCenter: sh.kCenter,
      indices: new Uint16Array(sh.indices)
    }));

  return {
    fwd,
    rev,
    slopeCorrelation: [rho0, rho1],
    buoy: {
      count: modeCount, ix, iz, radius,
      cosX: new Float64Array(size), sinX: new Float64Array(size),
      cosZ: new Float64Array(size), sinZ: new Float64Array(size),
      kx, kz, k, omega,
      fpR, fpI, fnR, fnI,
      rpR, rpI, rnR, rnI,
      cTot, sTot,
      shells
    }
  };
}

// Every spatial mode lies on an integer frequency lattice. Build each axis
// by complex multiplication, then combine the x/z phases by angle addition.
// Four transcendental calls per position instead of two per retained mode.
function axisPhases(position, radius, cosines, sines) {
  const phase = (TWO_PI / BAND0_SIZE) * position;
  const c = Math.cos(phase), s = Math.sin(phase);
  const centre = cosines.length >> 1;
  let real = 1, imag = 0;
  cosines[centre] = 1;
  for (let i = 1; i <= radius; i++) {
    const next = c * real - s * imag;
    imag = s * real + c * imag;
    real = next;
    cosines[centre+i] = cosines[centre-i] = real;
    sines[centre+i] = imag;
    sines[centre-i] = -imag;
  }
}

// Compute Stockham radix-2/4 stage schedule for N = 64 or 128
function buildFftStages(n) {
  const stages = [];
  let p = 1;
  if (n === 128) {
    stages.push({ radix: 2, p: 1, m: 64 });
    p = 2;
  }
  while (p < n) {
    const radix = (n / p) % 4 === 0 ? 4 : 2;
    stages.push({ radix, p, m: n / (p * radix) });
    p *= radix;
  }
  return stages;
}

function varianceGain(b, rho) {
  const d = 1.0 - 2.0 * b * (1.0 - b) * (1.0 - rho);
  return 1.0 / Math.sqrt(Math.max(1e-4, d));
}

function createFullscreenTriangleGeo() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
  );
  geo.setAttribute(
    'uv',
    new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2)
  );
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 4);
  return geo;
}

// Time-evolution shader packing Band 0 (real) and Band 1 (imag) into complex RG
const TIME_EVO_FRAGMENT_SHADER = `
precision highp float;

uniform sampler2D uSpecFwd;
uniform sampler2D uSpecRev;
uniform float uN;
uniform float uDk0;
uniform float uDk1;
uniform float uTime;
uniform float uWindBlend;
uniform float uGain0;
uniform float uGain1;

float omegaDisp(float k) {
  return sqrt(${GRAVITY.toFixed(2)} * k + ${SURFACE_TENSION.toFixed(6)} * k * k * k);
}

void main() {
  float ix = floor(gl_FragCoord.x);
  float iz = floor(gl_FragCoord.y);

  vec2 uvPos = (vec2(ix, iz) + 0.5) / uN;
  float nix = floor(mod(uN - ix + 0.5, uN));
  float niz = floor(mod(uN - iz + 0.5, uN));
  vec2 uvNeg = (vec2(nix, niz) + 0.5) / uN;

  float halfN = uN * 0.5 + 0.5;
  float mx = ix < halfN ? ix : ix - uN;
  float mz = iz < halfN ? iz : iz - uN;
  float r = length(vec2(mx, mz));

  float w0 = omegaDisp(r * uDk0);
  float w1 = omegaDisp(r * uDk1);

  vec4 sPos = mix(texture2D(uSpecFwd, uvPos), texture2D(uSpecRev, uvPos), uWindBlend);
  vec4 sNeg = mix(texture2D(uSpecFwd, uvNeg), texture2D(uSpecRev, uvNeg), uWindBlend);

  vec2 h0p = sPos.rg * uGain0;
  vec2 h0n = vec2(sNeg.r, -sNeg.g) * uGain0;
  vec2 h1p = sPos.ba * uGain1;
  vec2 h1n = vec2(sNeg.b, -sNeg.a) * uGain1;

  float a0 = w0 * uTime;
  float c0 = cos(a0);
  float sn0 = sin(a0);
  vec2 h0 = 0.5 * vec2(
    (h0p.x * c0 + h0p.y * sn0) + (h0n.x * c0 - h0n.y * sn0),
    (h0p.y * c0 - h0p.x * sn0) + (h0n.y * c0 + h0n.x * sn0)
  );

  float a1 = w1 * uTime;
  float c1 = cos(a1);
  float sn1 = sin(a1);
  vec2 h1 = 0.5 * vec2(
    (h1p.x * c1 + h1p.y * sn1) + (h1n.x * c1 - h1n.y * sn1),
    (h1p.y * c1 - h1p.x * sn1) + (h1n.y * c1 + h1n.x * sn1)
  );

  // Pack z = h0 + i * h1
  gl_FragColor = vec4(h0.x - h1.y, h0.y + h1.x, 0.0, 1.0);
}
`;

// Fused Stockham DIT inverse FFT butterfly (radix-2 and radix-4, horizontal or vertical)
const FFT_STAGE_FRAGMENT_SHADER = `
precision highp float;

uniform sampler2D uInput;
uniform float uN;
uniform float uP;
uniform float uM;
uniform float uRadix;
uniform float uVertical;

const float TWO_PI = 6.283185307179586;

vec2 cmul(vec2 a, vec2 b) {
  return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

vec2 fetch1D(float idx, float orthoCoord) {
  float p = (idx + 0.5) / uN;
  vec2 uv = uVertical > 0.5 ? vec2(orthoCoord, p) : vec2(p, orthoCoord);
  return texture2D(uInput, uv).rg;
}

void main() {
  float n = uVertical > 0.5 ? floor(gl_FragCoord.y) : floor(gl_FragCoord.x);
  float ortho = (uVertical > 0.5 ? floor(gl_FragCoord.x) : floor(gl_FragCoord.y)) + 0.5;
  ortho /= uN;

  float subSize = uP * uRadix;
  float blk = floor((n + 0.5) / subSize);
  float loc = n - blk * subSize;
  float kSub = floor((loc + 0.5) / uP);
  float j = loc - kSub * uP;

  float base = blk * uP + j;
  float stride = uM * uP;
  float angleBase = (TWO_PI / subSize) * j;

  vec2 res;
  if (uRadix < 2.5) {
    vec2 v0 = fetch1D(base, ortho);
    vec2 v1 = fetch1D(base + stride, ortho);
    vec2 w1 = vec2(cos(angleBase), sin(angleBase));
    vec2 t1 = cmul(v1, w1);
    res = kSub < 0.5 ? (v0 + t1) : (v0 - t1);
  } else {
    vec2 v0 = fetch1D(base, ortho);
    vec2 v1 = fetch1D(base + stride, ortho);
    vec2 v2 = fetch1D(base + stride * 2.0, ortho);
    vec2 v3 = fetch1D(base + stride * 3.0, ortho);

    vec2 w1 = vec2(cos(angleBase), sin(angleBase));
    vec2 w2 = cmul(w1, w1);
    vec2 w3 = cmul(w2, w1);

    v1 = cmul(v1, w1);
    v2 = cmul(v2, w2);
    v3 = cmul(v3, w3);

    vec2 t0 = v0 + v2;
    vec2 t1 = v0 - v2;
    vec2 t2 = v1 + v3;
    vec2 t3 = v1 - v3;

    if (kSub < 0.5) {
      res = t0 + t2;
    } else if (kSub < 1.5) {
      res = t1 + vec2(-t3.y, t3.x);
    } else if (kSub < 2.5) {
      res = t0 - t2;
    } else {
      res = t1 + vec2(t3.y, -t3.x);
    }
  }

  gl_FragColor = vec4(res, 0.0, 1.0);
}
`;

// Central-difference gradient pass reading rounded HalfFloat height texture
const GRAD_FRAGMENT_SHADER = `
precision highp float;

uniform sampler2D uHeightTex;
uniform float uN;
uniform float uScale0;
uniform float uScale1;
varying vec2 vUv;

void main() {
  vec2 tx = vec2(1.0 / uN, 0.0);
  vec2 ty = vec2(0.0, 1.0 / uN);

  vec2 hxp = texture2D(uHeightTex, vUv + tx).rg;
  vec2 hxm = texture2D(uHeightTex, vUv - tx).rg;
  vec2 hyp = texture2D(uHeightTex, vUv + ty).rg;
  vec2 hym = texture2D(uHeightTex, vUv - ty).rg;

  vec2 g0 = vec2(hxp.r - hxm.r, hyp.r - hym.r) * uScale0;
  vec2 g1 = vec2(hxp.g - hxm.g, hyp.g - hym.g) * uScale1;
  gl_FragColor = vec4(g0, g1);
}
`;

function canUseFloatFFT(renderer, requestedSize) {
  if (!renderer || requestedSize <= 0) return false;
  if (GPU) return true;
  if (!renderer.capabilities?.isWebGL2) return false;
  if (!renderer.extensions?.has('EXT_color_buffer_float')) return false;
  // Detect software WebGL on Low/small targets so headless/SwiftShader stays responsive
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const rName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      if (requestedSize <= 64 && /swiftshader|llvmpipe|software/i.test(rName)) return false;
    }
  } catch {
    // Ignore extension query failures
  }
  return true;
}

function makeDataTex(data, size) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  tex.flipY = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function makeScratchRT(size, format) {
  return new WaterTarget(size, size, {
    format,
    type: THREE.FloatType,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    magFilter: THREE.NearestFilter,
    minFilter: THREE.NearestFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false
  });
}

function makeOutputRT(size, withMipmaps, anisotropy) {
  return new WaterTarget(size, size, {
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    magFilter: THREE.LinearFilter,
    minFilter: withMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: withMipmaps,
    anisotropy: withMipmaps ? anisotropy : 1
  });
}

// Analytical portable fallback (mirrors createPortableSpectrum when float FBOs are absent)
const FALLBACK_MODES = [
  { dx: 0.8384, dz: 0.5450, k: 0.26, amp: 0.085, spd: 1.45 },
  { dx: -0.4226, dz: 0.9063, k: 0.39, amp: 0.062, spd: 1.78 },
  { dx: 0.6820, dz: -0.7314, k: 0.66, amp: 0.041, spd: 2.28 },
  { dx: -0.8829, dz: -0.4695, k: 1.12, amp: 0.024, spd: 2.92 },
  { dx: 0.2756, dz: -0.9613, k: 1.70, amp: 0.013, spd: 3.55 }
];

export function createPortableSpectrum() {
  const outFallback = { height: 0, gx: 0, gz: 0 };
  let windBlend = 0;

  return {
    isFFT: false,
    size: 0,
    heightTex: null,
    gradTex: null,
    band0Size: BAND0_SIZE,
    band1Size: BAND1_SIZE,
    band0Heading: BAND0_HEADING,
    band1Heading: BAND1_HEADING,
    slopeCorrelation: [1, 1],
    setWindBlend(b) { windBlend = clamp(b, 0, 1); },
    getWindBlend() { return windBlend; },
    setSize() { return false; },
    syncBuoyancyTime() {},
    update() { return false; },
    warmup() {},
    sampleBuoyancy(x, z, time, out = null) {
      const target = out || outFallback;
      const dirSign = windBlend > 0.5 ? -1 : 1;
      let h = 0, gx = 0, gz = 0;
      for (let i = 0; i < FALLBACK_MODES.length; i++) {
        const w = FALLBACK_MODES[i];
        const phase = (x * w.dx * dirSign + z * w.dz * dirSign) * w.k - time * w.spd;
        h += Math.sin(phase) * w.amp;
        const c = Math.cos(phase) * w.amp * w.k * dirSign;
        gx += w.dx * c;
        gz += w.dz * c;
      }
      target.height = h;
      target.gx = gx;
      target.gz = gz;
      return target;
    },
    dispose() {}
  };
}

export function createWaterSpectrum(renderer, { size = 128, windBlend: initialBlend = 0 } = {}) {
  const requested = size >= 96 ? 128 : (size > 0 ? 64 : 0);
  let windBlend = clamp(initialBlend, 0, 1);

  // Reusable fullscreen pass scene (kept across size changes)
  const passGeo = createFullscreenTriangleGeo();
  const passScene = new THREE.Scene();
  const passCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const passMesh = new THREE.Mesh(passGeo, null);
  passMesh.frustumCulled = false;
  passScene.add(passMesh);

  const timeEvoMat = shaderMaterial({
    uniforms: {
      uSpecFwd: { value: null },
      uSpecRev: { value: null },
      uN: { value: 128 },
      uDk0: { value: TWO_PI / BAND0_SIZE },
      uDk1: { value: TWO_PI / BAND1_SIZE },
      uTime: { value: 0 },
      uWindBlend: { value: windBlend },
      uGain0: { value: 1 },
      uGain1: { value: 1 }
    },
    vertexShader: PASS_VERTEX_SHADER,
    fragmentShader: TIME_EVO_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const fftStageMat = shaderMaterial({
    uniforms: {
      uInput: { value: null },
      uN: { value: 128 },
      uP: { value: 1 },
      uM: { value: 64 },
      uRadix: { value: 4 },
      uVertical: { value: 0 }
    },
    vertexShader: PASS_VERTEX_SHADER,
    fragmentShader: FFT_STAGE_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const gradMat = shaderMaterial({
    uniforms: {
      uHeightTex: { value: null },
      uN: { value: 128 },
      uScale0: { value: 1 },
      uScale1: { value: 1 }
    },
    vertexShader: PASS_VERTEX_SHADER,
    fragmentShader: GRAD_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  let activeSize = 0;
  let isFFT = false;
  let specFwdTex = null;
  let specRevTex = null;
  let scratchA = null;
  let scratchB = null;
  let heightRT = null;
  let gradRT = null;
  let stages = [];
  let buoyData = null;
  let slopeCorrelation = [1, 1];
  let lastUpdateTime = -Infinity;
  let lastUpdateBlend = -1;
  let lastBuoyTime = NaN;
  let lastBuoyBlend = NaN;
  const _sampleOut = { height: 0, gx: 0, gz: 0 };

  function releaseGpu() {
    specFwdTex?.dispose();
    specRevTex?.dispose();
    scratchA?.dispose();
    scratchB?.dispose();
    heightRT?.dispose();
    gradRT?.dispose();
    specFwdTex = null;
    specRevTex = null;
    scratchA = null;
    scratchB = null;
    heightRT = null;
    gradRT = null;
    stages = [];
  }

  function allocate(targetRenderer, targetSize) {
    releaseGpu();
    activeSize = 0;
    isFFT = false;
    lastUpdateTime = -Infinity;
    lastBuoyTime = NaN;

    const cleanSize = targetSize >= 96 ? 128 : (targetSize > 0 ? 64 : 0);
    // Always generate spectrum CPU data for buoyancy parity even if FFT falls back
    const cpuSize = cleanSize > 0 ? cleanSize : 64;
    const built = buildDualBandData(cpuSize);
    buoyData = built.buoy;
    slopeCorrelation = built.slopeCorrelation;

    if (!canUseFloatFFT(targetRenderer, cleanSize)) {
      return false;
    }

    let sFormat = THREE.RGFormat;
    let tA = makeScratchRT(cleanSize, sFormat);
    let tB = makeScratchRT(cleanSize, sFormat);
    if (!checkFboComplete(targetRenderer, tA) || !checkFboComplete(targetRenderer, tB)) {
      tA.dispose();
      tB.dispose();
      sFormat = THREE.RGBAFormat;
      tA = makeScratchRT(cleanSize, sFormat);
      tB = makeScratchRT(cleanSize, sFormat);
      if (!checkFboComplete(targetRenderer, tA) || !checkFboComplete(targetRenderer, tB)) {
        tA.dispose();
        tB.dispose();
        return false;
      }
    }

    const maxAniso = targetRenderer.getMaxAnisotropy?.() ?? targetRenderer.capabilities?.getMaxAnisotropy?.() ?? 1;
    const hRT = makeOutputRT(cleanSize, false, 1);
    const gRT = makeOutputRT(cleanSize, true, Math.min(4, maxAniso));
    if (!checkFboComplete(targetRenderer, hRT) || !checkFboComplete(targetRenderer, gRT)) {
      tA.dispose();
      tB.dispose();
      hRT.dispose();
      gRT.dispose();
      return false;
    }

    specFwdTex = makeDataTex(built.fwd, cleanSize);
    specRevTex = makeDataTex(built.rev, cleanSize);
    scratchA = tA;
    scratchB = tB;
    heightRT = hRT;
    gradRT = gRT;
    stages = buildFftStages(cleanSize);
    activeSize = cleanSize;
    isFFT = true;

    timeEvoMat.uniforms.uSpecFwd.value = specFwdTex;
    timeEvoMat.uniforms.uSpecRev.value = specRevTex;
    timeEvoMat.uniforms.uN.value = cleanSize;
    fftStageMat.uniforms.uN.value = cleanSize;
    gradMat.uniforms.uHeightTex.value = heightRT.texture;
    gradMat.uniforms.uN.value = cleanSize;
    // Central difference 1 / (2 * dx) = N / (2 * L)
    gradMat.uniforms.uScale0.value = (cleanSize / (2.0 * BAND0_SIZE)) * SLOPE_ENCODE_SCALE;
    gradMat.uniforms.uScale1.value = (cleanSize / (2.0 * BAND1_SIZE)) * SLOPE_ENCODE_SCALE;
    return true;
  }

  allocate(renderer, requested);

  function syncBuoyancyTime(time, blend = windBlend) {
    if (!buoyData || buoyData.count === 0) return;
    const b = clamp(blend, 0, 1);
    if (time === lastBuoyTime && b === lastBuoyBlend) return;
    lastBuoyTime = time;
    lastBuoyBlend = b;

    const g0 = varianceGain(b, slopeCorrelation[0]);
    const invB = 1.0 - b;
    const {
      count, omega,
      fpR, fpI, fnR, fnI,
      rpR, rpI, rnR, rnI,
      cTot, sTot
    } = buoyData;

    for (let i = 0; i < count; i++) {
      const h0pR = (fpR[i] * invB + rpR[i] * b) * g0;
      const h0pI = (fpI[i] * invB + rpI[i] * b) * g0;
      const h0nR = (fnR[i] * invB + rnR[i] * b) * g0;
      const h0nI = -(fnI[i] * invB + rnI[i] * b) * g0; // conjugate(-k)

      const a = omega[i] * time;
      const cs = Math.cos(a);
      const sn = Math.sin(a);

      // Exact match to TIME_EVO_FRAGMENT_SHADER (sum of +k and -k modes cancels 0.5 factor)
      cTot[i] = (h0pR * cs + h0pI * sn) + (h0nR * cs - h0nI * sn);
      sTot[i] = (h0pI * cs - h0pR * sn) + (h0nI * cs + h0nR * sn);
    }
  }

  function evalModesAt(x, z, footprint, maxModes, out) {
    const { count, kx, kz, cTot, sTot, shells, radius, ix, iz, cosX, sinX, cosZ, sinZ } = buoyData;
    axisPhases(x, radius, cosX, sinX);
    axisPhases(z, radius, cosZ, sinZ);
    let h = 0.0, gx = 0.0, gz = 0.0;

    if (footprint > 1e-4) {
      const halfFoot = footprint * 0.5;
      const limit = maxModes > 0 ? maxModes : count;
      let evaluated = 0;
      for (let s = 0; s < shells.length; s++) {
        const sh = shells[s];
        const u = sh.kCenter * halfFoot;
        // sinc^2 mesh-tent attenuation skips sub-hull ripple shells cheaply
        const sinc = u < 1e-4 ? 1.0 : Math.sin(u) / u;
        const w = sinc * sinc;
        if (w < 0.015) continue;
        const idxArr = sh.indices;
        for (let j = 0; j < idxArr.length; j++) {
          const i = idxArr[j];
          if (i >= limit) continue;
          const u = ix[i], v = iz[i];
          const cp = cosX[u] * cosZ[v] - sinX[u] * sinZ[v];
          const sp = cosX[u] * sinZ[v] + sinX[u] * cosZ[v];
          const ct = cTot[i] * w;
          const st = sTot[i] * w;
          h += ct * cp - st * sp;
          const d = ct * sp + st * cp;
          gx -= kx[i] * d;
          gz -= kz[i] * d;
          evaluated++;
        }
        if (evaluated >= limit) break;
      }
    } else {
      const limit = maxModes > 0 ? Math.min(maxModes, count) : count;
      for (let i = 0; i < limit; i++) {
        const u = ix[i], v = iz[i];
        const cp = cosX[u] * cosZ[v] - sinX[u] * sinZ[v];
        const sp = cosX[u] * sinZ[v] + sinX[u] * cosZ[v];
        const ct = cTot[i];
        const st = sTot[i];
        h += ct * cp - st * sp;
        const d = ct * sp + st * cp;
        gx -= kx[i] * d;
        gz -= kz[i] * d;
      }
    }

    out.height = h;
    out.gx = gx;
    out.gz = gz;
  }

  function sampleBuoyancy(x, z, time, out = null, opts = null) {
    const target = out || _sampleOut;
    if (!buoyData || buoyData.count === 0) {
      target.height = 0;
      target.gx = 0;
      target.gz = 0;
      return target;
    }

    const b = opts?.windBlend !== undefined ? opts.windBlend : windBlend;
    syncBuoyancyTime(time, b);

    const footprint = opts?.footprint ?? 0;
    const maxModes = opts?.maxModes ?? 0;
    const invertOrbit = opts?.invertOrbit !== false;

    evalModesAt(x, z, footprint, maxModes, target);
    if (invertOrbit && ORBIT_STRENGTH > 0) {
      const orbit = ORBIT_STRENGTH * (opts?.orbitScale ?? 1);
      const ox = target.gx * orbit;
      const oz = target.gz * orbit;
      evalModesAt(x - ox, z - oz, footprint, maxModes, target);
    }
    return target;
  }

  function runFft(targetRenderer, time, blend) {
    const prevRT = targetRenderer.getRenderTarget();
    const prevAutoClear = targetRenderer.autoClear;
    const prevScissorTest = targetRenderer.getScissorTest();

    try {
      targetRenderer.autoClear = false;
      targetRenderer.setScissorTest(false);

      // 1. Time evolution into scratchA
      const tu = timeEvoMat.uniforms;
      tu.uTime.value = time;
      tu.uWindBlend.value = blend;
      tu.uGain0.value = varianceGain(blend, slopeCorrelation[0]);
      tu.uGain1.value = varianceGain(blend, slopeCorrelation[1]);
      passMesh.material = timeEvoMat;
      targetRenderer.setRenderTarget(scratchA);
      targetRenderer.render(passScene, passCam);

      // 2. Horizontal Stockham butterflies
      let src = scratchA;
      let dst = scratchB;
      const fu = fftStageMat.uniforms;
      fu.uVertical.value = 0.0;
      passMesh.material = fftStageMat;

      for (let i = 0; i < stages.length; i++) {
        const st = stages[i];
        fu.uInput.value = src.texture;
        fu.uP.value = st.p;
        fu.uM.value = st.m;
        fu.uRadix.value = st.radix;
        targetRenderer.setRenderTarget(dst);
        targetRenderer.render(passScene, passCam);
        const tmp = src;
        src = dst;
        dst = tmp;
      }

      // 3. Vertical Stockham butterflies (final pass rounds Float32 -> HalfFloat heightRT once)
      fu.uVertical.value = 1.0;
      for (let i = 0; i < stages.length; i++) {
        const st = stages[i];
        const isLast = i === stages.length - 1;
        fu.uInput.value = src.texture;
        fu.uP.value = st.p;
        fu.uM.value = st.m;
        fu.uRadix.value = st.radix;
        targetRenderer.setRenderTarget(isLast ? heightRT : dst);
        targetRenderer.render(passScene, passCam);
        if (!isLast) {
          const tmp = src;
          src = dst;
          dst = tmp;
        }
      }

      // 4. Central-difference gradient pass (auto-generates mipmaps on HalfFloat gradRT)
      passMesh.material = gradMat;
      targetRenderer.setRenderTarget(gradRT);
      targetRenderer.render(passScene, passCam);
    } finally {
      targetRenderer.setScissorTest(prevScissorTest);
      targetRenderer.autoClear = prevAutoClear;
      targetRenderer.setRenderTarget(prevRT);
    }
  }

  return {
    get isFFT() { return isFFT; },
    get size() { return activeSize; },
    get heightTex() { return heightRT ? heightRT.texture : null; },
    get gradTex() { return gradRT ? gradRT.texture : null; },
    band0Size: BAND0_SIZE,
    band1Size: BAND1_SIZE,
    band0Heading: BAND0_HEADING,
    band1Heading: BAND1_HEADING,
    get slopeCorrelation() { return slopeCorrelation; },

    setWindBlend(b) {
      windBlend = clamp(b, 0, 1);
    },
    getWindBlend() {
      return windBlend;
    },

    setSize(targetRenderer, nextSize) {
      const clean = nextSize >= 96 ? 128 : (nextSize > 0 ? 64 : 0);
      if (clean === activeSize && (clean === 0 || isFFT)) return isFFT;
      return allocate(targetRenderer, clean);
    },

    syncBuoyancyTime,
    sampleBuoyancy,

    update(targetRenderer, time, { windBlend: overrideBlend, force = false, distant = false } = {}) {
      if (!isFFT || !targetRenderer) return false;
      const b = overrideBlend !== undefined ? clamp(overrideBlend, 0, 1) : windBlend;
      if (
        !force &&
        Math.abs(time - lastUpdateTime) < MIN_UPDATE_INTERVAL * (distant ? 2 : 1) &&
        Math.abs(b - lastUpdateBlend) < 1e-4
      ) {
        return false;
      }
      lastUpdateTime = time;
      lastUpdateBlend = b;
      runFft(targetRenderer, time, b);
      return true;
    },

    warmup(targetRenderer) {
      if (!isFFT || !targetRenderer) return;
      // The coast preview can reuse this transform until simulation time advances.
      this.update(targetRenderer, 0);
    },

    dispose() {
      releaseGpu();
      passGeo.dispose();
      timeEvoMat.dispose();
      fftStageMat.dispose();
      gradMat.dispose();
      buoyData = null;
      isFFT = false;
      activeSize = 0;
    }
  };
}
