// ./water/wakeSim.js
import * as THREE from 'three';
import { canUseHalfFloatRT, checkFboComplete, PASS_VERTEX_SHADER, shaderMaterial, WaterTarget } from './gpu.js';

export const WAKE_WORLD_SIZE = 80.0;        // World-space square coverage (m)
export const WAKE_MAX_IMPULSES = 8;         // Max simultaneous emitters per step
const FIXED_DT = 1.0 / 60.0;                // Fixed 60 Hz simulation step
const MAX_SUBSTEPS = 4;                     // Spiral-of-death guard
const WAKE_LIFETIME = 28;                   // Seconds for thick foam to fall below the visibility threshold
const WAVE_SPEED = 4.6;                     // Physical ripple celerity (m/s)
const FILM_RESTORE = 0.44;                  // Anti-diffusion gain for advected film
const AIR_RESTORE = 0.53 * FILM_RESTORE;    // Anti-diffusion gain for entrained air
const AIR_MIXING_DEPTH = 0.18;              // Effective bubble column depth (m)
const AIR_TO_FILM_RATIO = 0.45;             // Escaping subsurface air -> surface film

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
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

function makeWakeRT(size) {
  return new WaterTarget(size, size, {
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false
  });
}

const WAKE_STEP_FRAGMENT_SHADER = `
precision highp float;

#define MAX_IMPULSES ${WAKE_MAX_IMPULSES}

uniform sampler2D uPrev;
uniform float uTexel;
uniform float uWorldSize;
uniform float uDt;
uniform float uTime;
uniform float uWaveC2;
uniform vec2 uOrigin;
uniform vec2 uShiftUv;
uniform vec2 uFlowVel;
uniform vec4 uImpPosR[MAX_IMPULSES];   // xy = worldXZ, z = radius, w = kind (0 collar, 1 hull, 2 jet, 3 burst)
uniform vec4 uImpVelP[MAX_IMPULSES];   // xy = velXZ, z = foamPower, w = waveKick

varying vec2 vUv;

float sanitize(float v, float lo, float hi) {
  return (v == v && abs(v) < 100.0) ? clamp(v, lo, hi) : 0.0;
}

vec4 fetchSafe(vec2 uv) {
  float inside =
    step(0.0, uv.x) * step(uv.x, 1.0) *
    step(0.0, uv.y) * step(uv.y, 1.0);
  if (inside < 0.5) return vec4(0.0);
  vec4 s = texture2D(uPrev, clamp(uv, vec2(uTexel * 0.5), vec2(1.0 - uTexel * 0.5)));
  return vec4(
    sanitize(s.r, 0.0, 1.0),
    sanitize(s.g, 0.0, 1.0),
    sanitize(s.b, -0.85, 0.85),
    sanitize(s.a, -0.45, 0.45)
  );
}

// Lightweight hash for breaking up injected wake streaks
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 flowStepUv = (uFlowVel * uDt) / uWorldSize;
  vec2 prevUv = vUv + uShiftUv - flowStepUv;

  vec4 c = fetchSafe(prevUv);
  float film = c.r;
  float air = c.g;
  float hC = c.b;
  float vel = c.a;

  // 5-tap neighbor fetch for wave equation + mild variance restoration
  vec4 nL = fetchSafe(prevUv + vec2(-uTexel, 0.0));
  vec4 nR = fetchSafe(prevUv + vec2(uTexel, 0.0));
  vec4 nD = fetchSafe(prevUv + vec2(0.0, -uTexel));
  vec4 nU = fetchSafe(prevUv + vec2(0.0, uTexel));

  // Gate anti-diffusion by actual flow travel so stationary foam decays cleanly
  float flowTravel = clamp(length(flowStepUv / uTexel) * 2.5, 0.0, 1.0);
  if (flowTravel > 0.01) {
    float filmAvg = 0.25 * (nL.r + nR.r + nD.r + nU.r);
    float airAvg = 0.25 * (nL.g + nR.g + nD.g + nU.g);
    film += (film - filmAvg) * (${FILM_RESTORE.toFixed(3)} * flowTravel) * film * (1.0 - film);
    air += (air - airAvg) * (${AIR_RESTORE.toFixed(3)} * flowTravel) * air * (1.0 - air);
    film = clamp(film, 0.0, 1.0);
    air = clamp(air, 0.0, 1.0);
  } else {
    // Very slight diffusion keeps wake lace cohesive on calm water
    float filmAvg = 0.25 * (nL.r + nR.r + nD.r + nU.r);
    film = mix(film, filmAvg, 0.018);
  }

  // Massless splash wavelet solver (2D damped wave equation + mild DC centering)
  float lap = (nL.b + nR.b + nD.b + nU.b - 4.0 * hC);
  vel = (vel + uWaveC2 * lap - 0.004 * hC) * 0.976;
  float hNext = clamp(hC + vel, -0.85, 0.85);

  // Two-population aeration lifecycle: rising subsurface air replenishes surface film
  float airBefore = air;
  float slipSpeed = mix(0.058, 0.23, smoothstep(0.15, 0.75, air));
  float airLoss = air * (slipSpeed / ${AIR_MIXING_DEPTH.toFixed(2)}) * uDt;
  air = max(0.0, air - airLoss - air * 0.06 * uDt);
  film += ${AIR_TO_FILM_RATIO.toFixed(2)} * max(0.0, airBefore - air);

  // Surface film decay (~10 s half-life on thick ribbons, quicker on wispy edges)
  float filmDecay = mix(0.32, 0.14, smoothstep(0.15, 0.80, film));
  film = max(0.0, film * exp(-filmDecay * uDt) - 0.0025 * uDt);

  // Inject player, surfboard, jet ski, floating prop, and splash impulses
  vec2 worldXZ = uOrigin + vUv * uWorldSize;
  float texelNoise = hash12(floor(worldXZ * 2.4) + fract(uTime * 11.7) * 53.1);

  float addFilm = 0.0;
  float addAir = 0.0;
  float addWave = 0.0;

  for (int i = 0; i < MAX_IMPULSES; i++) {
    vec4 pr = uImpPosR[i];
    vec4 vp = uImpVelP[i];
    float foamP = vp.z;
    float waveK = vp.w;
    if (foamP <= 0.001 && abs(waveK) <= 0.001) continue;

    vec2 rel = worldXZ - pr.xy;
    float r = max(0.35, pr.z);
    float maxRange = r * 4.8 + 2.5;
    if (dot(rel, rel) > maxRange * maxRange) continue;

    float kind = pr.w;
    float dist = length(rel);
    float spd = length(vp.xy);

    if (kind < 0.5) {
      // Kind 0: Swimmer / wading / buoy collar (isotropic ring + gentle churn)
      float collar = exp(-pow((dist - r * 0.72) / max(0.38, r * 0.42), 2.0));
      float core = exp(-dot(rel, rel) / max(0.25, r * r * 0.75));
      float ripple = sin(dist * 3.8 - uTime * 9.0);
      addFilm = max(addFilm, (collar * 0.55 + core * 0.35) * foamP * (0.72 + 0.56 * texelNoise));
      addAir = max(addAir, core * foamP * 0.42);
      addWave += (collar * 0.65 - core * 0.45) * waveK * (0.65 + 0.35 * ripple);
    } else if (kind < 2.5) {
      // Kind 1: Surfboard / moving hull; Kind 2: Jet ski motorized prop wash
      bool isJet = kind >= 1.5;
      vec2 fwd = spd > 0.2 ? (vp.xy / spd) : vec2(0.0, 1.0);
      vec2 right = vec2(-fwd.y, fwd.x);
      float along = dot(rel, fwd);
      float across = dot(rel, right);
      float absAcross = abs(across);

      float speedScale = clamp(spd / (isJet ? 9.0 : 6.0), 0.12, 1.4);

      // Bow displacement ridge ahead of waterline contact
      float bowDist = length(vec2((along - r * 0.85) * 1.15, across));
      float bow = exp(-bowDist * bowDist / max(0.22, r * r * 0.42));

      // Diverging V-wake shoulders behind the bow
      float wakeBack = max(0.0, r * 0.6 - along);
      float vHalfWidth = r * 0.45 + wakeBack * (isJet ? 0.44 : 0.38);
      float vWindow = smoothstep(-r * 0.1, r * 0.6, r * 0.6 - along) * exp(-wakeBack / (r * (isJet ? 3.8 : 2.6) + 1.2));
      float arm = exp(-pow((absAcross - vHalfWidth) / max(0.32, r * 0.36), 2.0)) * vWindow;

      // Stern turbulent jet wash & entrained bubble plume
      float jetLen = isJet ? (r * 3.4 + 2.4 * speedScale) : (r * 1.8 + 0.9 * speedScale);
      float sternAlong = -along - r * 0.25;
      float sternMask = smoothstep(-0.35, 0.28, sternAlong) * exp(-max(0.0, sternAlong) / max(0.6, jetLen));
      float jetSpread = max(0.32, r * (isJet ? 0.34 : 0.42) + max(0.0, sternAlong) * (isJet ? 0.18 : 0.12));
      float stern = sternMask * exp(-(across * across) / (jetSpread * jetSpread));

      // Hull trough depression slightly inside the bow
      float hullCore = exp(-((along * along) / max(0.35, r * r * 1.35) + (across * across) / max(0.18, r * r * 0.35)));

      float laceVar = 0.68 + 0.64 * texelNoise;
      addFilm = max(addFilm, (bow * 0.48 + arm * (isJet ? 0.72 : 0.48) + stern * (isJet ? 0.95 : 0.56)) * foamP * laceVar);
      addAir = max(addAir, (stern * (isJet ? 0.88 : 0.38) + arm * 0.25) * foamP * (0.75 + 0.5 * texelNoise));
      addWave += (bow * 0.78 + arm * 0.58 - hullCore * 0.55 - stern * (isJet ? 0.32 : 0.12)) * waveK * speedScale;
    } else {
      // Kind 3: One-shot splash burst (water entry / vehicle impact)
      float core = exp(-dot(rel, rel) / max(0.28, r * r * 0.65));
      float ring = exp(-pow((dist - r * 0.92) / max(0.32, r * 0.34), 2.0));
      addFilm = max(addFilm, (core * 0.95 + ring * 0.75) * foamP * (0.72 + 0.56 * texelNoise));
      addAir = max(addAir, core * foamP * 0.95);
      addWave += (ring * 0.95 - core * 1.0) * waveK;
    }
  }

  film = clamp(film + addFilm * (1.0 - film * 0.55) * clamp(uDt * 18.0, 0.25, 1.0), 0.0, 1.0);
  air = clamp(air + addAir * (1.0 - air * 0.45) * clamp(uDt * 22.0, 0.25, 1.0), 0.0, 1.0);
  hNext = clamp(hNext + addWave * 0.045, -0.85, 0.85);
  vel = clamp(vel + addWave * 0.022, -0.45, 0.45);

  // Soft edge fade over the outer 6% of the sliding domain prevents boundary creases
  vec2 edgeD = min(vUv, 1.0 - vUv);
  float edgeMask = smoothstep(0.0, 0.06, min(edgeD.x, edgeD.y));
  film *= edgeMask;
  air *= edgeMask;
  hNext *= edgeMask;
  vel *= edgeMask;

  gl_FragColor = vec4(film, air, hNext, vel);
}
`;

export function createWakeSim(renderer, { size = 256, worldSize = WAKE_WORLD_SIZE } = {}) {
  const passGeo = createFullscreenTriangleGeo();
  const passScene = new THREE.Scene();
  const passCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const impPosR = Array.from({ length: WAKE_MAX_IMPULSES }, () => new THREE.Vector4(0, 0, 1, 0));
  const impVelP = Array.from({ length: WAKE_MAX_IMPULSES }, () => new THREE.Vector4(0, 0, 0, 0));

  const stepMat = shaderMaterial({
    uniforms: {
      uPrev: { value: null },
      uTexel: { value: 1.0 / 256 },
      uWorldSize: { value: worldSize },
      uDt: { value: FIXED_DT },
      uTime: { value: 0 },
      uWaveC2: { value: 0.08 },
      uOrigin: { value: new THREE.Vector2(0, 0) },
      uShiftUv: { value: new THREE.Vector2(0, 0) },
      uFlowVel: { value: new THREE.Vector2(0, 0) },
      uImpPosR: { value: impPosR },
      uImpVelP: { value: impVelP }
    },
    vertexShader: PASS_VERTEX_SHADER,
    fragmentShader: WAKE_STEP_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const passMesh = new THREE.Mesh(passGeo, stepMat);
  passMesh.frustumCulled = false;
  passScene.add(passMesh);

  let activeSize = 0;
  let isActive = false;
  let rtA = null;
  let rtB = null;
  let readRT = null;
  let writeRT = null;
  let accumulator = 0;
  let initializedOrigin = false;
  let originX = 0;
  let originZ = 0;
  let prevOriginX = 0;
  let prevOriginZ = 0;
  let simTime = 0;
  let remaining = 0;

  const boundsVec = new THREE.Vector4(0, 0, worldSize, 0);
  const queuedBursts = [];
  const _clearColor = new THREE.Color(0x000000);
  const _savedClearColor = new THREE.Color();

  function releaseGpu() {
    rtA?.dispose();
    rtB?.dispose();
    rtA = null;
    rtB = null;
    readRT = null;
    writeRT = null;
    isActive = false;
    activeSize = 0;
    boundsVec.w = 0;
  }

  function clearBuffers(targetRenderer) {
    if (!targetRenderer || !rtA || !rtB) return;
    const prevRT = targetRenderer.getRenderTarget();
    const prevAutoClear = targetRenderer.autoClear;
    const prevAlpha = targetRenderer.getClearAlpha();
    targetRenderer.getClearColor(_savedClearColor);

    try {
      targetRenderer.autoClear = false;
      targetRenderer.setClearColor(_clearColor, 0.0);
      targetRenderer.setRenderTarget(rtA);
      targetRenderer.clear(true, false, false);
      targetRenderer.setRenderTarget(rtB);
      targetRenderer.clear(true, false, false);
    } finally {
      targetRenderer.setClearColor(_savedClearColor, prevAlpha);
      targetRenderer.autoClear = prevAutoClear;
      targetRenderer.setRenderTarget(prevRT);
    }
    accumulator = 0;
  }

  function allocate(targetRenderer, targetSize) {
    releaseGpu();
    const clean = targetSize >= 192 ? 256 : (targetSize >= 64 ? 128 : 0);
    if (clean === 0 || !canUseHalfFloatRT(targetRenderer)) {
      return false;
    }

    const a = makeWakeRT(clean);
    const b = makeWakeRT(clean);
    if (!checkFboComplete(targetRenderer, a) || !checkFboComplete(targetRenderer, b)) {
      a.dispose();
      b.dispose();
      return false;
    }

    rtA = a;
    rtB = b;
    readRT = rtA;
    writeRT = rtB;
    activeSize = clean;
    isActive = true;
    initializedOrigin = false;
    remaining = 0;
    boundsVec.set(0, 0, worldSize, 0);

    const texelM = worldSize / clean;
    const cNorm = Math.min(0.54, (WAVE_SPEED * FIXED_DT) / texelM);
    stepMat.uniforms.uTexel.value = 1.0 / clean;
    stepMat.uniforms.uWorldSize.value = worldSize;
    stepMat.uniforms.uWaveC2.value = cNorm * cNorm;

    clearBuffers(targetRenderer);
    return true;
  }

  allocate(renderer, size);

  function addBurst(x, z, radius = 1.6, foamPower = 0.9, waveKick = 1.4) {
    if (!isActive || queuedBursts.length >= WAKE_MAX_IMPULSES) return;
    queuedBursts.push({ x, z, radius, vx: 0, vz: 0, foamPower, waveKick, kind: 3 });
  }

  function resetImpulses() {
    for (let i = 0; i < WAKE_MAX_IMPULSES; i++) {
      impPosR[i].set(0, 0, 1, 0);
      impVelP[i].set(0, 0, 0, 0);
    }
  }

  function packImpulses(actors, actorCount) {
    resetImpulses();
    let idx = 0;

    // Prioritize one-shot splash bursts first so impacts are never starved
    while (idx < WAKE_MAX_IMPULSES && queuedBursts.length > 0) {
      const b = queuedBursts.shift();
      impPosR[idx].set(b.x, b.z, b.radius, b.kind);
      impVelP[idx].set(b.vx, b.vz, b.foamPower, b.waveKick);
      idx++;
    }

    if (Array.isArray(actors)) {
      for (let i = 0; i < actorCount && idx < WAKE_MAX_IMPULSES; i++) {
        const a = actors[i];
        if (!a) continue;
        if ((a.foamPower || 0) <= 0.001 && Math.abs(a.waveKick || 0) <= 0.001) continue;
        impPosR[idx].set(a.x, a.z, a.radius ?? 1.0, a.kind ?? 0);
        impVelP[idx].set(a.vx ?? 0, a.vz ?? 0, a.foamPower ?? 0, a.waveKick ?? 0);
        idx++;
      }
    }
  }

  function update(targetRenderer, dt, focusX, focusZ, {
    actors = null, actorCount = actors?.length ?? 0, flowX = 0, flowZ = 0
  } = {}) {
    if (!isActive || !targetRenderer) return false;

    const texelM = worldSize / activeSize;
    const halfWorld = worldSize * 0.5;
    const snappedX = Math.floor((focusX - halfWorld) / texelM) * texelM;
    const snappedZ = Math.floor((focusZ - halfWorld) / texelM) * texelM;
    const safeDt = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));

    // A jet flyover or distant horizon often sees the ocean with no wakes.
    // Keep the tail alive after a rider leaves, but never step an empty grid.
    if (initializedOrigin && Math.hypot(snappedX - prevOriginX, snappedZ - prevOriginZ) > worldSize * .85) {
      initializedOrigin = false;
      boundsVec.w = 0;
      remaining = 0;
    }
    let emitting = queuedBursts.length > 0;
    for (let i = 0; i < actorCount && !emitting; i++) {
      const a = actors[i];
      if (!a || ((a.foamPower || 0) <= .001 && Math.abs(a.waveKick || 0) <= .001)) continue;
      const limit = halfWorld + Math.max(.35, a.radius ?? 1) * 4.8 + 2.5;
      emitting = Math.abs(a.x - snappedX - halfWorld) <= limit &&
                 Math.abs(a.z - snappedZ - halfWorld) <= limit;
    }
    remaining = emitting ? WAKE_LIFETIME : Math.max(0, remaining - safeDt);
    if (remaining === 0) {
      boundsVec.w = 0;
      initializedOrigin = false;
      return false;
    }

    if (!initializedOrigin) {
      originX = prevOriginX = snappedX;
      originZ = prevOriginZ = snappedZ;
      initializedOrigin = true;
      clearBuffers(targetRenderer);
    } else {
      originX = snappedX;
      originZ = snappedZ;
    }

    accumulator += safeDt;

    let steps = 0;
    while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === MAX_SUBSTEPS && accumulator > FIXED_DT) {
      accumulator = 0;
    }
    if (steps === 0) return false;
    boundsVec.set(originX, originZ, worldSize, 1.0);

    const prevRT = targetRenderer.getRenderTarget();
    const prevAutoClear = targetRenderer.autoClear;
    const prevScissorTest = targetRenderer.getScissorTest();
    const u = stepMat.uniforms;

    // Cap advection flow velocity so ripples never tear on fast river zones
    u.uFlowVel.value.set(clamp(flowX, -3.5, 3.5), clamp(flowZ, -3.5, 3.5));
    u.uOrigin.value.set(originX, originZ);

    try {
      targetRenderer.autoClear = false;
      targetRenderer.setScissorTest(false);

      const hadBursts = queuedBursts.length > 0;
      for (let s = 0; s < steps; s++) {
        simTime += FIXED_DT;
        // Drop the one-shot entries from the uniform arrays on the next tick.
        if (s === 0 || (s === 1 && hadBursts)) packImpulses(actors, actorCount);
        const shiftX = s === 0 ? (originX - prevOriginX) / worldSize : 0;
        const shiftZ = s === 0 ? (originZ - prevOriginZ) / worldSize : 0;
        u.uPrev.value = readRT.texture;
        u.uShiftUv.value.set(shiftX, shiftZ);
        u.uTime.value = simTime;

        targetRenderer.setRenderTarget(writeRT);
        targetRenderer.render(passScene, passCam);

        const tmp = readRT;
        readRT = writeRT;
        writeRT = tmp;
      }
    } finally {
      targetRenderer.setScissorTest(prevScissorTest);
      targetRenderer.autoClear = prevAutoClear;
      targetRenderer.setRenderTarget(prevRT);
    }

    prevOriginX = originX;
    prevOriginZ = originZ;
    return true;
  }

  return {
    get isActive() { return isActive; },
    get size() { return activeSize; },
    get worldSize() { return worldSize; },
    get texture() { return readRT ? readRT.texture : null; },
    get bounds() { return boundsVec; },
    get texelSize() { return activeSize > 0 ? 1.0 / activeSize : 0; },

    setSize(targetRenderer, nextSize) {
      const clean = nextSize >= 192 ? 256 : (nextSize >= 64 ? 128 : 0);
      if (clean === activeSize && (clean === 0 || isActive)) return isActive;
      return allocate(targetRenderer, clean);
    },

    addBurst,
    update,

    clear(targetRenderer) {
      queuedBursts.length = 0;
      remaining = 0;
      boundsVec.w = 0;
      initializedOrigin = false;
      if (isActive && targetRenderer) {
        clearBuffers(targetRenderer);
      }
    },

    warmup(targetRenderer) {
      if (!isActive || !targetRenderer) return;
      resetImpulses();
      stepMat.uniforms.uPrev.value = readRT.texture;
      stepMat.uniforms.uShiftUv.value.set(0, 0);
      const prevRT = targetRenderer.getRenderTarget();
      const prevAutoClear = targetRenderer.autoClear;
      try {
        targetRenderer.autoClear = false;
        targetRenderer.setRenderTarget(writeRT);
        targetRenderer.render(passScene, passCam);
      } finally {
        targetRenderer.autoClear = prevAutoClear;
        targetRenderer.setRenderTarget(prevRT);
      }
      clearBuffers(targetRenderer);
    },

    dispose() {
      releaseGpu();
      queuedBursts.length = 0;
      passGeo.dispose();
      stepMat.dispose();
    }
  };
}
