import * as THREE from 'three';
import { getCurrentEffectiveRD } from './renderDistance.js';
import { gameState } from './state.js';
import { applyWetnessShader } from './weather.js';
import { isBrightnessBumpEnabled, setBrightnessBumpEnabled, syncBrightnessBump, detailSurface, bumpFromBrightness, loadTexture, onTextureUpgrade } from './assets.js';
import { applyWallDetail, applyGlassDetail, setWallDetailQuality } from './wallDetail.js';

export const PIXEL_RENDER_SCALE = 1.0;

// Dynamic resolution multiplier (1 = full). Driven by the frame-time governor in main.js.
export const renderScale = { dyn: 1 };
const TIER_MAX_DPR = { low: 0.85, medium: 1.0, high: 1.0 };
function effectivePixelRatio(tier) {
  const maxDpr = TIER_MAX_DPR[tier] ?? 1.0;
  return Math.min(window.devicePixelRatio || 1, maxDpr) * PIXEL_RENDER_SCALE * renderScale.dyn;
}
export function setDynamicResolution(f) {
  const next = Math.max(0.6, Math.min(1, f));
  if (Math.abs(next - renderScale.dyn) < 1e-3 || !renderer) return false;
  renderScale.dyn = next;
  // setPixelRatio already resizes the drawing buffer at the current CSS size.
  renderer.setPixelRatio(effectivePixelRatio(gameState.settings.graphics));
  return true;
}

export let canvas = null;
export let renderer = null;

export const scene = new THREE.Scene();

scene.background = new THREE.Color(0xd6a374);
scene.fog = new THREE.FogExp2(0xd6a374, 0.00084);

const sunScreenPosition = new THREE.Vector3();

export const SUN_OFFSET = new THREE.Vector3(78, 130, 52);

export const sunTarget = new THREE.Object3D();
sunTarget.name = 'SunTarget';
scene.add(sunTarget);

const SHADOW_CELL = 6;
const sunAnchor = new THREE.Vector3();
let lastShadowTime = -Infinity;

export function invalidateShadows() {
  if (renderer && renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
}

// Both textured tiers share normal-based shading. Switching between them
// should not invalidate every building and vehicle program. Derivative
// normals remain necessary for batches with missing normal attributes.
let _smoothSeen = new WeakSet();
const _smoothUnsafe = new WeakSet();
const _smoothTracked = new Set();
export function applySmoothShading(root, tier, force = false) {
  if (!root) return;
  if (tier === 'low') {
    for (const m of _smoothTracked) { if (m.flatShading === false) { m.flatShading = true; m.needsUpdate = true; } }
    _smoothTracked.clear();
    _smoothSeen = new WeakSet();
    return;
  }
  if (force) _smoothSeen = new WeakSet();
  root.traverse((o) => {
    if (!o.isMesh || _smoothSeen.has(o)) return;
    _smoothSeen.add(o);
    const hasN = !!(o.geometry && o.geometry.attributes && o.geometry.attributes.normal);
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) {
      if (!m || !m.isMeshStandardMaterial || (m.userData && m.userData.keepFlat)) continue;
      if (!hasN) {
        _smoothUnsafe.add(m);
        if (_smoothTracked.has(m)) { m.flatShading = true; m.needsUpdate = true; _smoothTracked.delete(m); }
        continue;
      }
      if (m.flatShading && !_smoothUnsafe.has(m)) { m.flatShading = false; m.needsUpdate = true; _smoothTracked.add(m); }
    }
  });
}

const _tierListeners = [];
export function onGraphicsTier(cb) { _tierListeners.push(cb); }

const shadowRight = new THREE.Vector3(), shadowUp = new THREE.Vector3();
const shadowCenter = new THREE.Vector3();
export function updateSunPosition(targetPos) {
  sunAnchor.set(targetPos?.x || 0, Math.max(0, targetPos?.y || 0), targetPos?.z || 0);
  const now = performance.now();
  // Recenter after real displacement, not every time a player oscillates
  // across a grid boundary. Spare frame time can refresh moving casters.
  const moved = shadowCenter.distanceToSquared(sunAnchor) > SHADOW_CELL ** 2;
  // Moving casters need the current pose even when resolution scales down.
  if (gameState.screen === 'playing' || moved || now - lastShadowTime > 1200) invalidateShadows();
  if (!Number.isFinite(lastShadowTime) || renderer?.shadowMap.needsUpdate) {
    shadowCenter.copy(sunAnchor);
    // Quantize in the shadow camera's actual image plane. Snapping world
    // X/Z instead makes the sampling grid crawl at oblique sun angles.
    const texel = (2 * sb) / sunLight.shadow.mapSize.width;
    shadowRight.set(SUN_OFFSET.z, 0, -SUN_OFFSET.x).normalize();
    shadowUp.crossVectors(SUN_OFFSET, shadowRight).normalize();
    sunTarget.position.copy(shadowCenter);
    for (const axis of [shadowRight, shadowUp]) {
      const d = shadowCenter.dot(axis);
      sunTarget.position.addScaledVector(axis, Math.round(d / texel) * texel - d);
    }
    lastShadowTime = now;
  }
  sunLight.position.copy(sunTarget.position).add(SUN_OFFSET);
}

export function buildStudioEnvMap() {
  const size = 128;
  const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map((face) => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (face === 'py') {
      const g = ctx.createRadialGradient(size * 0.66, size * 0.34, 3, size * 0.5, size * 0.5, size * 0.80);
      g.addColorStop(0.0, '#fffdf4');
      g.addColorStop(0.14, '#fef08a');
      g.addColorStop(0.32, '#93c5fd');
      g.addColorStop(0.66, '#2563eb');
      g.addColorStop(1.0, '#172554');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    } else if (face === 'ny') {
      const g = ctx.createLinearGradient(0, 0, 0, size);
      g.addColorStop(0.0, '#44403c');
      g.addColorStop(0.55, '#292524');
      g.addColorStop(1.0, '#1c1917');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, size);
      g.addColorStop(0.0, '#172554');
      g.addColorStop(0.28, '#3b82f6');
      g.addColorStop(0.45, '#fdba74');
      g.addColorStop(0.50, '#fef3c7');
      g.addColorStop(0.54, '#57534e');
      g.addColorStop(1.0, '#1c1917');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    return c;
  });
  const cubeTex = new THREE.CubeTexture(faces);
  cubeTex.colorSpace = THREE.SRGBColorSpace;
  cubeTex.needsUpdate = true;
  return cubeTex;
}

let envRenderTarget = null;
scene.environment = buildStudioEnvMap();

export const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.14, 520); // ENGINE_MAX_OPT_V1
camera.rotation.order = 'YXZ';
scene.add(camera);

export const hemiLight = new THREE.HemisphereLight(0xffe8cc, 0x3a5a4a, 0.48);
hemiLight.position.set(0, 110, 0);
scene.add(hemiLight);
// Diffuse skylight preserves material detail where direct light is occluded.
scene.add(new THREE.AmbientLight(0xd6e2fa, 0.15));

export const sunLight = new THREE.DirectionalLight(0xffdfb3, 2.2);
sunLight.position.copy(SUN_OFFSET);
sunLight.target = sunTarget;
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 1024;
sunLight.shadow.mapSize.height = 1024;
sunLight.shadow.camera.near = 40;
sunLight.shadow.camera.far = 240;

// Tight, player-centred shadow box: the shadow camera is anchored to the snapped
// sun cell (which tracks the player), so a small box keeps only nearby casters in
// the shadow frustum and cuts the per-refresh caster count without disabling
// shadows. The snapped-cell trigger in updateSunPosition() is the refresh driver.
export const sb = 48;
sunLight.shadow.camera.left = -sb;
sunLight.shadow.camera.right = sb;
sunLight.shadow.camera.top = sb;
sunLight.shadow.camera.bottom = -sb;
sunLight.shadow.bias = -0.0003;
sunLight.shadow.normalBias = 0.04;
scene.add(sunLight);

export const rimLight = new THREE.DirectionalLight(0xffc896, 0);
rimLight.position.set(-72, 56, -85);
scene.add(rimLight);

export const skyGroup = new THREE.Group();
skyGroup.name = 'Sky';

export const skyCanvas = document.createElement('canvas');
skyCanvas.width = 32;
skyCanvas.height = 256;
export const sCtx = skyCanvas.getContext('2d');
export const skyGrad = sCtx.createLinearGradient(0, 0, 0, 256);
skyGrad.addColorStop(0.0, '#1a3680');
skyGrad.addColorStop(0.35, '#ea580c');
skyGrad.addColorStop(0.7, '#f59e0b');
skyGrad.addColorStop(1.0, '#fef08a');
sCtx.fillStyle = skyGrad;
sCtx.fillRect(0, 0, 32, 256);

const SUN_SKY_DIR = new THREE.Vector3(160, 225, 120);

export const skyShaderMaterial = new THREE.ShaderMaterial({
  uniforms: {
    topColor: { value: new THREE.Color(0x1a3680) },
    horizonColor: { value: new THREE.Color(0xf57c1a) },
    hazeColor: { value: new THREE.Color(0xfde68a) },
    seaHaze: { value: new THREE.Color(0xb8d9ee) },
    sunPosition: { value: SUN_SKY_DIR.clone() }
  },
  vertexShader: `
    varying vec3 vWorldPosition;
    varying vec3 vSunDir;
    uniform vec3 sunPosition;
    void main() {
      vec4 worldPosition = modelMatrix * vec4(position, 1.0);
      vWorldPosition = position.xyz;
      vSunDir = normalize(sunPosition);
      vec4 clipPos = projectionMatrix * viewMatrix * worldPosition;
      gl_Position = vec4(clipPos.xy, clipPos.w * 0.999996, clipPos.w);
    }
  `,
  fragmentShader: `
    varying vec3 vWorldPosition;
    varying vec3 vSunDir;
    uniform vec3 topColor;
    uniform vec3 horizonColor;
    uniform vec3 hazeColor;
    uniform vec3 seaHaze;
    void main() {
      vec3 dir = normalize(vWorldPosition);
      float h = max(-0.12, dir.y);

      // Rayleigh-inspired vertical sky gradient
      float skyGrad = sqrt(max(0.0, h));
      vec3 skyCol = mix(horizonColor, topColor, skyGrad);

      // Warm atmospheric horizon band + ground bounce below horizon
      float invH = 1.0 - max(0.0, h);
      float invH2 = invH * invH;
      float horizonGlow = invH2 * invH2 * invH;
      skyCol = mix(skyCol, hazeColor, horizonGlow * 0.48);
      if (dir.y < 0.0) {
        skyCol = mix(skyCol, hazeColor * 0.62, clamp(-dir.y * 4.5, 0.0, 0.75));
      }

      // Multi-lobe Mie forward-scattering solar aureole
      float sunCos = max(0.0, dot(dir, vSunDir));
      float s2 = sunCos * sunCos;
      float s6 = s2 * s2 * s2;
      float s12 = s6 * s6;
      float s48 = s12 * s12 * s12 * s12;
      float sunAbove = smoothstep(-0.15, 0.12, vSunDir.y);
      float sunHalo = (s48 * 0.75 + s12 * 0.30 + s6 * 0.14) * sunAbove;
      vec3 haloColor = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.93, 0.76), clamp(vSunDir.y * 2.2, 0.0, 1.0));
      skyCol += haloColor * sunHalo;

      // Extend the fogged ocean behind the far clip plane without drawing
      // distant terrain or pushing out the depth range of the main camera.
      if (cameraPosition.y > 0.2) {
        float ocean = 1.0 - smoothstep(-0.003, 0.0, dir.y);
        skyCol = mix(skyCol, seaHaze, ocean);
      }

      // Break up dark gradient bands before the linear RGBA8 target quantizes them.
      float noise = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.005837))));
      gl_FragColor = vec4(skyCol + (noise - 0.5) / 255.0, 1.0);
    }
  `,
  side: THREE.BackSide,
  fog: false,
  depthWrite: false,
  depthTest: true,
  depthFunc: THREE.LessEqualDepth
});

export const skyDome = new THREE.Mesh(new THREE.SphereGeometry(380, 24, 14), skyShaderMaterial);
skyDome.frustumCulled = false;
skyDome.renderOrder = 1;
skyGroup.add(skyDome);

const sunDiscMat = new THREE.MeshBasicMaterial({
  color: 0xfffae6,
  fog: false,
  depthWrite: false,
  depthTest: true,
  depthFunc: THREE.LessEqualDepth
});
sunDiscMat.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <project_vertex>',
    '#include <project_vertex>\ngl_Position = vec4(gl_Position.xy, gl_Position.w * 0.999992, gl_Position.w);'
  );
};
sunDiscMat.customProgramCacheKey = () => 'sun_disc_far_opt_v1';
export const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(22, 20), sunDiscMat);
sunDisc.frustumCulled = false;
sunDisc.renderOrder = 2;
sunDisc.position.copy(SUN_SKY_DIR);
sunDisc.lookAt(0, 0, 0);
skyGroup.add(sunDisc);

export const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffedd5, transparent: true, opacity: 0.82, fog: false, depthWrite: false });

const CLOUD_COUNT = 18;
const cloudInstancedMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cloudMat, CLOUD_COUNT * 2);
{
  const dummy = new THREE.Object3D();
  const puff2Offset = new THREE.Vector3();
  for (let i = 0; i < CLOUD_COUNT; i++) {
    const ang = (i / CLOUD_COUNT) * Math.PI * 2;
    const rad = 140 + (i % 3) * 55;
    const cx = Math.cos(ang) * rad;
    const cy = 110 + (i % 4) * 11;
    const cz = Math.sin(ang) * rad;

    dummy.position.set(cx, cy, cz);
    dummy.rotation.set(0, -ang, 0);
    dummy.scale.set(24, 4.5, 13);
    dummy.updateMatrix();
    cloudInstancedMesh.setMatrixAt(i * 2, dummy.matrix);

    puff2Offset.set(4, 2.5, 1).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -ang);
    dummy.position.set(cx + puff2Offset.x, cy + puff2Offset.y, cz + puff2Offset.z);
    dummy.scale.set(15, 5.5, 9);
    dummy.updateMatrix();
    cloudInstancedMesh.setMatrixAt(i * 2 + 1, dummy.matrix);
  }
  cloudInstancedMesh.instanceMatrix.needsUpdate = true;
}
skyGroup.add(cloudInstancedMesh);
skyGroup.visible = true;
scene.add(skyGroup);

export function updateSkyAnchor() {
  skyGroup.position.copy(camera.position);
  const alt = Math.max(0, camera.position.y);
  const horizRD = Math.min(2600, getCurrentEffectiveRD());
  const desiredFar = Math.max(520, Math.max(horizRD + 160, alt * 1.3 + 500));
  const desiredNear = Math.min(0.6, 0.14 + Math.max(0, alt - 150) * 0.0008);
  let dirty = false;
  if (Math.abs(desiredFar - camera.far) > 120 || (desiredFar === 520 && camera.far !== 520)) {
    camera.far = desiredFar;
    dirty = true;
  }
  if (Math.abs(desiredNear - camera.near) > 0.04) {
    camera.near = desiredNear;
    dirty = true;
  }
  if (dirty) camera.updateProjectionMatrix();
}

const prevCamQuat = new THREE.Quaternion();
const curCamQuat = new THREE.Quaternion();
let turnSpeedSmooth = 0;
let motionBlurOverlayEl = null;
let lastBlurOpacity = '';
let cachedFlareEl = null;
let cachedFlareGhosts = null;
let cachedFlareSource = null;
let lastFlareOpacity = '';
let lastFlareKey = '';

const BASE_FOV = 72;
const GHOST_POSITIONS = [0.42, 0.78, 1.18];

export function updateSunLensFlare() {
  updateSkyAnchor();
  camera.updateMatrixWorld();

  camera.getWorldQuaternion(curCamQuat);
  const angleDiff = prevCamQuat.angleTo(curCamQuat);
  prevCamQuat.copy(curCamQuat);
  const rawTurnSpeed = Math.min(1.0, angleDiff * 16.0);
  turnSpeedSmooth += (rawTurnSpeed - turnSpeedSmooth) * 0.18;

  const targetFov = BASE_FOV + turnSpeedSmooth * 6.5;
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 0.15);
    camera.updateProjectionMatrix();
  }

  if (!motionBlurOverlayEl && typeof document !== 'undefined') {
    motionBlurOverlayEl = document.getElementById('ps3-motion-blur');
    if (!motionBlurOverlayEl) {
      motionBlurOverlayEl = document.createElement('div');
      motionBlurOverlayEl.id = 'ps3-motion-blur';
      motionBlurOverlayEl.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:1;opacity:0;will-change:opacity;' +
        'background:radial-gradient(circle, transparent 44%, rgba(10,8,6,0.48) 78%, rgba(5,4,3,0.78) 100%);';
      document.body.appendChild(motionBlurOverlayEl);
    }
  }
  if (motionBlurOverlayEl) {
    const blurOpacity = turnSpeedSmooth < 0.005 ? '0' : Math.min(0.85, turnSpeedSmooth * 1.25).toFixed(2);
    if (blurOpacity !== lastBlurOpacity) {
      motionBlurOverlayEl.style.opacity = blurOpacity;
      lastBlurOpacity = blurOpacity;
    }
  }

  if (!cachedFlareEl || !cachedFlareEl.isConnected) {
    cachedFlareEl = typeof document !== 'undefined' ? document.getElementById('sun-lens-flare') : null;
    if (cachedFlareEl) {
      cachedFlareGhosts = Array.from(cachedFlareEl.querySelectorAll('.flare-ghost'));
      cachedFlareSource = cachedFlareEl.querySelector('.flare-source');
      lastFlareOpacity = '';
      lastFlareKey = '';
    }
  }

  const flare = cachedFlareEl;
  if (!flare) return;

  if (!skyGroup.visible || !sunDisc.visible) {
    if (lastFlareOpacity !== '0') {
      flare.style.opacity = '0';
      lastFlareOpacity = '0';
    }
    return;
  }

  sunDisc.getWorldPosition(sunScreenPosition).project(camera);
  const edge = Math.max(Math.abs(sunScreenPosition.x), Math.abs(sunScreenPosition.y));
  if (sunScreenPosition.z < -1 || sunScreenPosition.z > 1 || edge > 1.18) {
    if (lastFlareOpacity !== '0') {
      flare.style.opacity = '0';
      lastFlareOpacity = '0';
    }
    return;
  }

  const sunX = (sunScreenPosition.x + 1) * 50;
  const sunY = (1 - sunScreenPosition.y) * 50;
  const edgeFade = Math.min(1, (1.18 - edge) / 0.2);
  const centerFade = 0.65 + 0.35 * (1 - Math.min(1, Math.hypot(sunScreenPosition.x, sunScreenPosition.y) / 1.5));
  const nextOpacity = (edgeFade * centerFade * 0.8).toFixed(3);
  if (nextOpacity !== lastFlareOpacity) {
    flare.style.opacity = nextOpacity;
    lastFlareOpacity = nextOpacity;
  }

  const sunXStr = `${sunX.toFixed(1)}%`;
  const sunYStr = `${sunY.toFixed(1)}%`;
  // left/top writes dirty layout; skip them all when the projected sun position hasn't moved.
  const flareKey = sunXStr + '|' + sunYStr;
  if (flareKey === lastFlareKey) return;
  lastFlareKey = flareKey;
  if (cachedFlareGhosts) {
    for (let index = 0; index < cachedFlareGhosts.length; index++) {
      const ghost = cachedFlareGhosts[index];
      const t = GHOST_POSITIONS[index] ?? 1.0;
      ghost.style.left = `${(sunX + (50 - sunX) * t).toFixed(1)}%`;
      ghost.style.top = `${(sunY + (50 - sunY) * t).toFixed(1)}%`;
    }
  }
  if (cachedFlareSource) {
    cachedFlareSource.style.left = sunXStr;
    cachedFlareSource.style.top = sunYStr;
  }
}

let wasWobbling = false;
export function updateWorldWobble(elapsed, intensity = 1.0) {
  if (intensity <= 0) {
    if (wasWobbling) {
      camera.updateProjectionMatrix();
      wasWobbling = false;
    }
    return;
  }

  wasWobbling = true;
  camera.updateProjectionMatrix();

  const amt = (gameState.isAiming ? 0.25 : 1.0) * intensity;

  const waveA = Math.sin(elapsed * 0.85);
  const waveB = Math.cos(elapsed * 0.68);
  const drift = Math.sin(elapsed * 0.43);

  const scaleX = 1.0 + waveA * 0.0065 * amt;
  const scaleY = 1.0 + waveB * 0.0065 * amt;

  const shearX = Math.sin(elapsed * 1.15 + waveB * 0.6) * 0.0045 * amt;
  const shearY = Math.cos(elapsed * 0.92 + drift * 0.6) * 0.0035 * amt;

  const e = camera.projectionMatrix.elements;
  e[0] *= scaleX;
  e[5] *= scaleY;
  e[4] += shearX;
  e[1] += shearY;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

export const meteorGroup = new THREE.Group();
meteorGroup.visible = false;

export const meteorCore = new THREE.Mesh(
  new THREE.DodecahedronGeometry(1.15, 1),
  new THREE.MeshStandardMaterial({
    color: 0x451a03,
    emissive: 0xf97316,
    emissiveIntensity: 2.8,
    roughness: 0.4
  })
);

export const meteorPlasma = new THREE.Mesh(
  new THREE.ConeGeometry(2.3, 8.5, 12, 1, true),
  new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide
  })
);
meteorPlasma.rotation.x = Math.PI / 2;
meteorPlasma.position.z = -3.8;

export const meteorInnerFlame = new THREE.Mesh(
  new THREE.SphereGeometry(1.72, 12, 10),
  new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.45
  })
);

meteorGroup.add(meteorCore, meteorPlasma, meteorInnerFlame);
scene.add(meteorGroup);

export const meteorReticle = new THREE.Group();
meteorReticle.visible = false;

export const retOuter = new THREE.Mesh(
  new THREE.RingGeometry(3.2, 3.8, 32),
  new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
);
retOuter.rotation.x = -Math.PI / 2;

export const retInner = new THREE.Mesh(
  new THREE.RingGeometry(0.9, 1.35, 24),
  new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.95 })
);
retInner.rotation.x = -Math.PI / 2;

export const retBeam = new THREE.Mesh(
  new THREE.CylinderGeometry(0.22, 0.55, 42, 12, 1, true),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.24, side: THREE.DoubleSide })
);
retBeam.position.y = 21;

meteorReticle.add(retOuter, retInner, retBeam);
scene.add(meteorReticle);

const _perfMetrics = {
  initMs: 0,
  pmremMs: 0,
  texBuildCount: 0,
  texBuildMs: 0,
  texClones: 0
};
function _getDesiredAniso() {
  const tier = gameState.settings.graphics;
  if (tier === 'low') return 1;
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
  return tier === 'high' ? Math.min(8, maxAniso) : Math.min(4, maxAniso);
}
export function buildTexture(type) {
  const _bt0 = performance.now();
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  // Scale drawing coordinate space 2x so all procedural patterns render at crisp 256x256 density
  ctx.scale(2, 2);

  if (type === 'asphalt') {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    let s = 0x13572468;
    for (let i = 0; i < d.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const r0 = s & 255;
      const r1 = (s >>> 8) & 255;
      let v = 22 + ((r0 * 32) >> 8);
      if (r1 > 246) v += 14;
      else if (r1 < 18) v -= 6;
      d[i] = v;
      d[i + 1] = v + 2;
      d[i + 2] = v + 6;
      d[i + 3] = 255;
    }
    for (let k = 0; k < 220; k++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const px = s & 255;
      const py = (s >>> 8) & 255;
      const sz = 2 + ((s >>> 16) & 3);
      const v = 38 + ((s >>> 20) & 31);
      for (let oy = 0; oy < sz; oy++) {
        const row = ((py + oy) & 255) << 10;
        for (let ox = 0; ox < sz; ox++) {
          const idx = row + (((px + ox) & 255) << 2);
          d[idx] = v; d[idx + 1] = v + 1; d[idx + 2] = v + 4;
        }
      }
    }
    ctx.putImageData(img, 0, 0);

    // Tire wear tracks
    ctx.strokeStyle = 'rgba(10,12,15,0.20)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 4; i++) {
      const y = 20 + i * 28 + Math.random() * 12;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 128; x += 8) {
        ctx.lineTo(x, y + Math.sin(x * 0.15) * 1.5 + (Math.random() - 0.5) * 1.2);
      }
      ctx.stroke();
    }

    // Crack network
    ctx.strokeStyle = 'rgba(8,10,12,0.24)';
    ctx.lineWidth = 0.6;
    for (let i = 0; i < 8; i++) {
      const startX = Math.random() * 128;
      const startY = Math.random() * 128;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      let cx = startX, cy = startY;
      const segments = 3 + Math.floor(Math.random() * 5);
      for (let s = 0; s < segments; s++) {
        const angle = (Math.random() - 0.5) * Math.PI * 1.5;
        const len = 4 + Math.random() * 12;
        cx += Math.cos(angle) * len;
        cy += Math.sin(angle) * len;
        if (cx < 0 || cx > 128 || cy < 0 || cy > 128) break;
        ctx.lineTo(cx, cy);
        if (Math.random() > 0.8 && s > 0) {
          const bx = cx, by = cy;
          const bang = angle + (Math.random() - 0.5) * Math.PI;
          const blen = 3 + Math.random() * 8;
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(bang) * blen, by + Math.sin(bang) * blen);
          ctx.moveTo(cx, cy);
        }
      }
      ctx.stroke();
    }

    // Subtle potholes
    const potholeCount = 1 + Math.floor(Math.random() * 2);
    for (let p = 0; p < potholeCount; p++) {
      const cx = 15 + Math.random() * 98;
      const cy = 15 + Math.random() * 98;
      const radius = 3 + Math.random() * 5;
      const lobes = 5 + Math.floor(Math.random() * 4);

      ctx.fillStyle = 'rgba(6,8,10,0.45)';
      ctx.beginPath();
      for (let l = 0; l <= lobes; l++) {
        const angle = (l / lobes) * Math.PI * 2;
        const r = radius * (0.6 + Math.random() * 0.4);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (l === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(35,40,50,0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let l = 0; l <= lobes; l++) {
        const angle = (l / lobes) * Math.PI * 2;
        const r = radius * (0.85 + Math.random() * 0.15);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (l === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }

    // Oil/stain patches
    for (let i = 0; i < 3; i++) {
      const cx = Math.random() * 128;
      const cy = Math.random() * 128;
      const radius = 4 + Math.random() * 8;
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      gradient.addColorStop(0, 'rgba(8,10,12,0.18)');
      gradient.addColorStop(0.5, 'rgba(8,10,12,0.08)');
      gradient.addColorStop(1, 'rgba(8,10,12,0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(cx, cy, radius, radius * (0.5 + Math.random() * 0.5), Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

  } else if (type === 'road_line_yellow') {
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#e8b400';
    ctx.fillRect(10, 10, 108, 108);

    for (let i = 0; i < 500; i++) {
      const v = 180 + Math.floor(Math.random() * 60);
      const variation = Math.random();
      ctx.fillStyle = variation > 0.95
        ? `rgba(255,255,200,${0.3 + Math.random() * 0.3})`
        : `rgb(${v},${Math.max(0, v - 40)},${Math.max(0, v - 120)})`;
      ctx.fillRect(10 + Math.random() * 108, 10 + Math.random() * 108, 0.75, 0.75);
    }

    ctx.strokeStyle = 'rgba(20,25,30,0.25)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 3; i++) {
      const y = 25 + i * 35 + Math.random() * 10;
      ctx.beginPath();
      ctx.moveTo(15, y);
      for (let x = 15; x <= 113; x += 6) {
        ctx.lineTo(x, y + Math.sin(x * 0.2) * 1.2 + (Math.random() - 0.5) * 1);
      }
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(26,31,38,0.4)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 20; i++) {
      const x = 10 + Math.random() * 108;
      const y = 10 + Math.random() * 108;
      const len = 2 + Math.random() * 5;
      const angle = Math.random() * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
      ctx.stroke();
    }

  } else if (type === 'road_line_white') {
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#e8eef4';
    ctx.fillRect(10, 10, 108, 108);

    for (let i = 0; i < 600; i++) {
      const variation = Math.random();
      ctx.fillStyle = variation > 0.93
        ? `rgba(255,255,255,${0.4 + Math.random() * 0.4})`
        : `rgba(${200 + Math.random() * 55},${200 + Math.random() * 55},${210 + Math.random() * 45},${0.3 + Math.random() * 0.4})`;
      ctx.fillRect(10 + Math.random() * 108, 10 + Math.random() * 108, 0.75, 0.75);
    }

    ctx.strokeStyle = 'rgba(20,25,30,0.2)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 3; i++) {
      const y = 25 + i * 35 + Math.random() * 10;
      ctx.beginPath();
      ctx.moveTo(15, y);
      for (let x = 15; x <= 113; x += 6) {
        ctx.lineTo(x, y + Math.sin(x * 0.2) * 1.2 + (Math.random() - 0.5) * 1);
      }
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(26,31,38,0.35)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 15; i++) {
      const x = 10 + Math.random() * 108;
      const y = 10 + Math.random() * 108;
      const len = 2 + Math.random() * 5;
      const angle = Math.random() * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
      ctx.stroke();
    }

  } else if (type === 'traffic_light') {
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(44, 4, 40, 120);

    const signals = [
      { y: 14, color: '#ef4444', glow: '#fecaca' },
      { y: 64, color: '#facc15', glow: '#fef08a' },
      { y: 114, color: '#22c55e', glow: '#bbf7d0' }
    ];

    for (const s of signals) {
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(64, s.y, 16, 0, Math.PI * 2);
      ctx.fill();

      const grad = ctx.createRadialGradient(64, s.y, 0, 64, s.y, 14);
      grad.addColorStop(0, s.glow);
      grad.addColorStop(0.5, s.color);
      grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(64, s.y, 12, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.beginPath();
      ctx.arc(58, s.y - 4, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#334155';
    for (const bx of [48, 80]) {
      for (const by of [8, 120]) {
        ctx.beginPath();
        ctx.arc(bx, by, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = '#0f172a';
    for (const s of signals) {
      ctx.fillRect(44, s.y - 18, 40, 6);
    }

  } else if (type === 'stop_sign') {
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);

    const cx = 64, cy = 64, r = 48;
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 - Math.PI / 8;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 - Math.PI / 8;
      const x = cx + Math.cos(angle) * (r - 2);
      const y = cy + Math.sin(angle) * (r - 2);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 - Math.PI / 8;
      const x = cx + Math.cos(angle) * (r - 8);
      const y = cy + Math.sin(angle) * (r - 8);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', cx, cy + 2);

  } else if (type === 'sidewalk') {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(1.25, 1.25, 61.5, 61.5);
    ctx.strokeRect(65.25, 1.25, 61.5, 61.5);
    ctx.strokeRect(1.25, 65.25, 61.5, 61.5);
    ctx.strokeRect(65.25, 65.25, 61.5, 61.5);
    for (let i = 0; i < 750; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(235,240,245,0.14)' : 'rgba(15,23,42,0.11)';
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 1, 1);
    }
  } else if (type === 'cobblestone') {
    ctx.fillStyle = '#6b6661';
    ctx.fillRect(0, 0, 128, 128);
    const tones = ['#9e9791', '#c7c4c0', '#8593a6', '#a8a298'];
    for (let row = 0; row < 8; row++) {
      const off = (row % 2) * 8;
      for (let col = -1; col < 8; col++) {
        ctx.fillStyle = tones[(row * 3 + col + 4) % tones.length];
        ctx.fillRect(col * 16 + off + 1, row * 16 + 1, 14, 14);
      }
    }
  } else if (type === 'marble') {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.moveTo(0, i * 16);
      ctx.bezierCurveTo(42, i * 16 + 12, 86, i * 16 - 10, 128, i * 16 + 6);
      ctx.stroke();
    }
  } else if (type === 'granite') {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    const sr = [248, 148, 56, 15, 30, 30, 30, 30];
    const sg = [250, 163, 189, 23, 41, 41, 41, 41];
    const sb = [252, 184, 248, 42, 59, 59, 59, 59];
    let s = 0x9e3779b9;
    for (let y = 0; y < 256; y++) {
      const row = y << 10;
      for (let x = 0; x < 256; x++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const k = (s >>> 29) & 7;
        const idx = row + (x << 2);
        d[idx] = sr[k]; d[idx + 1] = sg[k]; d[idx + 2] = sb[k]; d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else if (type === 'concrete') {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    let s = 0x24681357;
    for (let i = 0; i < d.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const v = 128 + ((s & 31) - 14);
      d[i] = v; d[i + 1] = v + 4; d[i + 2] = v + 12; d[i + 3] = 255;
    }
    for (let k = 0; k < 140; k++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const px = s & 255;
      const py = (s >>> 8) & 255;
      const sz = 2 + ((s >>> 16) & 3);
      const v = 104 + ((s >>> 20) & 31);
      for (let oy = 0; oy < sz; oy++) {
        const row = ((py + oy) & 255) << 10;
        for (let ox = 0; ox < sz; ox++) {
          const idx = row + (((px + ox) & 255) << 2);
          d[idx] = v; d[idx + 1] = v + 1; d[idx + 2] = v + 4;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.20)';
    ctx.fillRect(0, 62.5, 128, 1.5);
    ctx.fillRect(62.5, 0, 1.5, 128);
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = `rgba(${80 + Math.random() * 30},${70 + Math.random() * 25},${60 + Math.random() * 20},0.08)`;
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 8 + Math.random() * 20, 4 + Math.random() * 12);
    }
  } else if (type === 'diamondplate') {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#475569';
    for (let y = 8; y < 128; y += 16) {
      for (let x = 8; x < 128; x += 16) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(((x + y) / 16) % 2 === 0 ? Math.PI / 4 : -Math.PI / 4);
        ctx.fillRect(-4, -1.5, 8, 3);
        ctx.restore();
      }
    }
  } else if (type === 'brushedsteel') {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 1.5) {
      ctx.fillStyle = (Math.round(y * 2) % 3 === 0) ? 'rgba(255,255,255,0.45)' : 'rgba(71,85,105,0.22)';
      ctx.fillRect(0, y, 128, 0.75);
    }
  } else if (type === 'corrugated') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 8) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
      ctx.fillRect(x, 0, 3, 128);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillRect(x + 3, 0, 2, 128);
    }
  } else if (type === 'fabric') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
    for (let y = 0; y < 128; y += 4) ctx.fillRect(0, y, 128, 1);
    for (let x = 0; x < 128; x += 4) ctx.fillRect(x, 0, 1, 128);
  } else if (type === 'water') {
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.65)';
    ctx.lineWidth = 1.8;
    for (let y = 8; y < 128; y += 16) {
      ctx.beginPath();
      for (let x = 0; x <= 128; x += 16) {
        ctx.lineTo(x, y + Math.sin((x / 128) * Math.PI * 4) * 3);
      }
      ctx.stroke();
    }
  } else if (type === 'sand') {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    let s = 0x517cc1b7;
    for (let i = 0; i < d.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const n = ((s & 31) - 15);
      d[i] = 217 + n;
      d[i + 1] = 155 + (n > 0 ? n : (n >> 1));
      d[i + 2] = 82 + (n >> 1);
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(146, 64, 14, 0.18)';
    ctx.lineWidth = 1.8;
    for (let y = 12; y < 128; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(42, y + 6, 84, y - 6, 128, y + 2);
      ctx.stroke();
    }
  } else if (type === 'redrock') {
    ctx.fillStyle = '#b45309';
    ctx.fillRect(0, 0, 128, 128);
    const strata = ['#9a3412', '#c2410c', '#d97706', '#7c2d12'];
    for (let y = 0; y < 128; y += 16) {
      ctx.fillStyle = strata[(y / 16) % strata.length];
      ctx.fillRect(0, y, 128, 14);
    }
  } else if (type === 'metallicflake') {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    let s = 0x85ebca6b;
    for (let i = 0; i < d.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const k = (s >>> 28) & 15;
      const v = k === 0 ? 228 : k === 1 ? 236 : k === 2 ? 245 : 255;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  } else if (type === 'grass') {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    let s = 0xc2b2ae35;
    for (let i = 0; i < d.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const n = ((s & 31) - 16);
      d[i] = 96 + (n >> 1);
      d[i + 1] = 161 + n;
      d[i + 2] = 82 + (n >> 1);
      d[i + 3] = 255;
    }
    for (let k = 0; k < 900; k++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const px = s & 255;
      const py = (s >>> 8) & 255;
      const light = (k & 1) === 0;
      const r = light ? 113 : 83;
      const g = light ? 179 : 145;
      const b = light ? 98 : 70;
      for (let oy = 0; oy < 5; oy++) {
        const row = ((py + oy) & 255) << 10;
        const idx = row + (px << 2);
        const idx2 = row + (((px + 1) & 255) << 2);
        d[idx] = r; d[idx + 1] = g; d[idx + 2] = b;
        d[idx2] = r; d[idx2 + 1] = g; d[idx2 + 2] = b;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else if (type === 'siding') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
    for (let y = 0; y < 128; y += 16) ctx.fillRect(0, y, 128, 3);
  } else if (type === 'shingles') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(0,0,0,0.26)';
    ctx.lineWidth = 1.8;
    for (let y = 0; y < 128; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(128, y);
      ctx.stroke();
      const off = (y / 16) % 2 === 0 ? 0 : 16;
      for (let x = off; x < 128; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 16);
        ctx.stroke();
      }
    }
  } else if (type === 'brick') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    for (let y = 0; y < 128; y += 16) {
      ctx.fillRect(0, y, 128, 2);
      const off = (y / 16) % 2 === 0 ? 0 : 16;
      for (let x = off; x < 128; x += 32) ctx.fillRect(x, y, 2, 16);
    }
  } else if (type === 'wood') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(69, 26, 3, 0.22)';
    for (let y = 0; y < 128; y += 21) ctx.fillRect(0, y, 128, 2);
    ctx.strokeStyle = 'rgba(69, 26, 3, 0.35)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 122, 122);
  } else {
    buildExtraTexture(type, ctx);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = _getDesiredAniso();
  _perfMetrics.texBuildCount++;
  _perfMetrics.texBuildMs += performance.now() - _bt0;
  return tex;
}

function buildExtraTexture(type, ctx) {
  const R = Math.random;
  const fill = (col) => { ctx.fillStyle = col; ctx.fillRect(0, 0, 128, 128); };
  const speckle = (cols, n, min, max) => {
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = cols[i % cols.length];
      const s = min + R() * (max - min);
      ctx.fillRect(R() * 128, R() * 128, s, s);
    }
  };
  switch (type) {
    case 'tile': {
      fill('#f1f5f9');
      ctx.fillStyle = '#94a3b8';
      for (let i = 0; i <= 128; i += 32) { ctx.fillRect(i - 1, 0, 2, 128); ctx.fillRect(0, i - 1, 128, 2); }
      break;
    }
    case 'crosswalk': {
      fill('#cbd5e1');
      ctx.fillStyle = '#e8eef4';
      for (let x = 0; x < 128; x += 32) ctx.fillRect(x, 0, 16, 128);
      speckle(['rgba(0,0,0,0.08)'], 120, 1, 3);
      break;
    }
    case 'tactile': {
      fill('#e2e8f0');
      for (let y = 8; y < 128; y += 16) for (let x = 8; x < 128; x += 16) {
        ctx.fillStyle = '#e8eef4'; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 6.2832); ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.arc(x + 1.2, y + 1.2, 3, 0, 6.2832); ctx.fill();
      }
      break;
    }
    case 'metal': {
      fill('#cbd5e1');
      for (let y = 0; y < 128; y += 2) { ctx.fillStyle = y % 4 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.08)'; ctx.fillRect(0, y, 128, 1); }
      ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(0, 63, 128, 2); ctx.fillRect(63, 0, 2, 128);
      break;
    }
    case 'kawara': case 'roofing': {
      fill(type === 'kawara' ? '#9ca3af' : '#cbd5e1');
      if (type === 'kawara') {
        for (let row = 0; row < 8; row++) for (let col = -1; col < 9; col++) {
          const x = col * 16 + (row % 2 ? 8 : 0), y = row * 16;
          ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.beginPath(); ctx.arc(x + 8, y + 3, 9, 0, Math.PI); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.beginPath(); ctx.arc(x + 8, y, 8, 0, Math.PI); ctx.fill();
        }
      } else {
        for (let x = 0; x < 128; x += 16) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(x, 0, 2, 128); ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fillRect(x + 2, 0, 2, 128); }
      }
      break;
    }
    case 'hiwada': case 'thatch': {
      fill(type === 'hiwada' ? '#d6c7a8' : '#d9c68a');
      ctx.lineWidth = 1;
      for (let i = 0; i < (type === 'thatch' ? 420 : 220); i++) {
        ctx.strokeStyle = R() > 0.5 ? 'rgba(80,55,20,0.25)' : 'rgba(255,240,190,0.28)';
        const x = R() * 128, y = R() * 128, l = 10 + R() * 22;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (type === 'thatch' ? (R() - 0.5) * 8 : 0), y + l); ctx.stroke();
      }
      if (type === 'hiwada') { ctx.fillStyle = 'rgba(60,40,15,0.3)'; for (let y = 0; y < 128; y += 16) ctx.fillRect(0, y, 128, 2); }
      break;
    }
    case 'tatami': {
      fill('#d8d28a');
      ctx.strokeStyle = 'rgba(90,85,30,0.28)'; ctx.lineWidth = 1;
      for (let y = 0; y < 128; y += 3) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y); ctx.stroke(); }
      ctx.fillStyle = '#2f3a2a'; ctx.fillRect(0, 0, 128, 4); ctx.fillRect(0, 124, 128, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(63, 0, 2, 128);
      break;
    }
    case 'shoji': {
      fill('#fbf7ea');
      ctx.fillStyle = '#7a5a36';
      for (let i = 0; i <= 128; i += 32) { ctx.fillRect(i - 2, 0, 4, 128); ctx.fillRect(0, i - 2, 128, 4); }
      ctx.fillRect(0, 62, 128, 2); ctx.fillRect(0, 94, 128, 2);
      break;
    }
    case 'plaster': case 'earth': case 'dirt': {
      const base = { plaster: '#ece7dc', earth: '#9a7b57', dirt: '#8a6c4a' }[type];
      fill(base);
      speckle(type === 'plaster' ? ['rgba(0,0,0,0.05)', 'rgba(255,255,255,0.25)'] : ['rgba(40,25,10,0.22)', 'rgba(255,230,190,0.14)'], 700, 1, 4);
      break;
    }
    case 'namako': {
      fill('#1f2937');
      ctx.fillStyle = '#f8fafc';
      for (let i = -128; i <= 256; i += 32) {
        ctx.save(); ctx.translate(i, 0); ctx.rotate(Math.PI / 4); ctx.fillRect(-2, -128, 4, 512); ctx.restore();
        ctx.save(); ctx.translate(i, 0); ctx.rotate(-Math.PI / 4); ctx.fillRect(-2, -128, 4, 512); ctx.restore();
      }
      break;
    }
    case 'stone': {
      fill('#a8a29e');
      for (let row = 0; row < 4; row++) {
        let x = -R() * 20;
        while (x < 128) {
          const w = 24 + R() * 26, shade = 150 + Math.floor(R() * 60);
          ctx.fillStyle = `rgb(${shade},${shade - 4},${shade - 10})`; ctx.fillRect(x + 1, row * 32 + 1, w - 2, 30);
          x += w;
        }
      }
      ctx.fillStyle = 'rgba(0,0,0,0.3)'; for (let y = 0; y < 128; y += 32) ctx.fillRect(0, y, 128, 1.5);
      break;
    }
    case 'gravel': {
      fill('#9ca3af');
      speckle(['#d1d5db', '#6b7280', '#e5e7eb', '#4b5563', '#a8a29e'], 520, 2, 6);
      break;
    }
    case 'rubber': {
      fill('#3f3f46');
      speckle(['rgba(255,255,255,0.07)', 'rgba(0,0,0,0.2)'], 500, 1, 2);
      break;
    }
    case 'bamboo': {
      fill('#c9d98a');
      for (let x = 0; x < 128; x += 32) { ctx.fillStyle = 'rgba(40,70,20,0.2)'; ctx.fillRect(x, 0, 3, 128); ctx.fillStyle = 'rgba(255,255,220,0.22)'; ctx.fillRect(x + 6, 0, 4, 128); }
      ctx.fillStyle = 'rgba(50,80,20,0.45)'; for (let y = 20; y < 128; y += 42) ctx.fillRect(0, y, 128, 3);
      break;
    }
    default: fill('#cbd5e1');
  }
}

const PROC_TEXTURE_TYPES = [
  'asphalt', 'sidewalk', 'cobblestone', 'marble', 'granite', 'concrete',
  'diamondplate', 'brushedsteel', 'corrugated', 'fabric', 'water', 'sand',
  'redrock', 'metallicflake', 'grass', 'siding', 'shingles', 'brick', 'wood',
  'tile', 'crosswalk', 'tactile', 'metal', 'kawara', 'hiwada', 'thatch', 'tatami',
  'shoji', 'plaster', 'earth', 'namako', 'stone', 'gravel', 'dirt', 'rubber',
  'bamboo', 'roofing',
  'road_line_yellow', 'road_line_white',
  'traffic_light', 'stop_sign'
];
const PROC_TEXTURE_SET = new Set(PROC_TEXTURE_TYPES);

export const procTextures = {};
for (const texType of PROC_TEXTURE_TYPES) {
  let cachedTex = null;
  Object.defineProperty(procTextures, texType, {
    enumerable: true,
    configurable: true,
    get() {
      if (!cachedTex) cachedTex = buildTexture(texType);
      return cachedTex;
    }
  });
}

export const registeredMaterials = [];
export const highDetailObjects = [];
export let animatedWaterTex = null;

const HAS_WEAK_REF = typeof WeakRef === 'function';
const highDetailSeen = typeof WeakSet === 'function' ? new WeakSet() : null;

function trackMaterial(mat, opts, defaultBumpScales) {
  const entry = {
    texType: opts.texType,
    repeatX: opts.repeatX ?? 2,
    repeatY: opts.repeatY ?? 2,
    bumpScale: opts.bumpScale ?? (defaultBumpScales[opts.texType] ?? 0.02),
    keepSmooth: opts.flatShading === false
  };
  if (HAS_WEAK_REF) {
    const ref = new WeakRef(mat);
    Object.defineProperty(entry, 'mat', { enumerable: true, get: () => ref.deref() });
  } else {
    entry.mat = mat;
  }
  registeredMaterials.push(entry);
}

// Late-bound perf providers prevent circular static imports while keeping F3 stats accurate
let _streamStatsFn = null;
const _perfSources = { worldBoxes: null, npcs: null, vehicles: null };

export function registerPerfSources({ worldBoxes, npcs, vehicles, streamStats } = {}) {
  if (worldBoxes) _perfSources.worldBoxes = worldBoxes;
  if (npcs) _perfSources.npcs = npcs;
  if (vehicles) _perfSources.vehicles = vehicles;
  if (typeof streamStats === 'function') _streamStatsFn = streamStats;
}

if (typeof import.meta !== 'undefined') {
  import('./worldStream.js')
    .then((m) => { if (typeof m.streamStats === 'function') _streamStatsFn = m.streamStats; })
    .catch(() => {});
}

export function getPerfStats() {
  const r = renderer ? renderer.info.render : { calls: 0, triangles: 0 };
  const m = renderer ? renderer.info.memory : { geometries: 0, textures: 0 };
  const programs = renderer && renderer.info.programs ? renderer.info.programs.length : 0;
  const stream = typeof _streamStatsFn === 'function' ? _streamStatsFn() : null;

  const boxes = _perfSources.worldBoxes || gameState.worldBoxes || globalThis.worldBoxes;
  const npcList = _perfSources.npcs || gameState.npcs || globalThis.npcs;
  const vehList = _perfSources.vehicles || gameState.vehicles || globalThis.vehicles;

  return {
    calls: r.calls || 0,
    triangles: r.triangles || 0,
    geometries: m.geometries || 0,
    textures: m.textures || 0,
    programs,
    registeredMaterials: registeredMaterials.length,
    highDetailObjects: highDetailObjects.length,
    worldBoxes: Array.isArray(boxes) ? boxes.length : 0,
    npcs: Array.isArray(npcList) ? npcList.length : 0,
    vehicles: Array.isArray(vehList) ? vehList.length : 0,
    streamCells: stream ? (stream.active || 0) : 0
  };
}

export function pruneGraphicsRegistries() {
  for (let i = registeredMaterials.length - 1; i >= 0; i--) {
    if (!registeredMaterials[i].mat) registeredMaterials.splice(i, 1);
  }
  for (let i = highDetailObjects.length - 1; i >= 0; i--) {
    let o = highDetailObjects[i];
    let attached = false;
    while (o) {
      if (o === scene) { attached = true; break; }
      o = o.parent;
    }
    if (!attached) {
      if (highDetailSeen) highDetailSeen.delete(highDetailObjects[i]);
      highDetailObjects.splice(i, 1);
    }
  }
}

export function makeMat(hex, opts = {}) {
  const fin = (v, fb) => (Number.isFinite(v) ? v : fb);
  const usePhysical = opts.clearcoat !== undefined || opts.isCarMetal;
  const metalness = fin(opts.metalness, opts.isCarMetal ? 0.75 : 0.06);
  const defaultRoughness = fin(opts.roughness, opts.isCarMetal ? 0.35 : (metalness > 0.4 ? 0.45 : 0.72));
  const emissiveVal = opts.emissive ?? 0x000000;
  const defaultEmissiveIntensity = fin(opts.emissiveIntensity, emissiveVal ? 2.5 : 0);

  const params = {
    color: hex,
    flatShading: opts.flatShading ?? true,
    roughness: defaultRoughness,
    metalness,
    emissive: emissiveVal,
    emissiveIntensity: defaultEmissiveIntensity,
    transparent: opts.transparent ?? false,
    opacity: fin(opts.opacity, 1),
    envMapIntensity: fin(opts.envMapIntensity, opts.isCarMetal ? 2.0 : (metalness > 0.4 ? 1.5 : 0.85))
  };

  if (opts.side !== undefined) params.side = opts.side;
  if (opts.depthWrite !== undefined) params.depthWrite = opts.depthWrite;

  if (usePhysical) {
    params.clearcoat = opts.clearcoat ?? 0.88;
    params.clearcoatRoughness = opts.clearcoatRoughness ?? 0.06;
  }

  const mat = usePhysical
    ? new THREE.MeshPhysicalMaterial(params)
    : new THREE.MeshStandardMaterial(params);

  if (opts.texType) {
    const defaultBumpScales = {
      asphalt: 0.05,
      concrete: 0.035,
      cobblestone: 0.08,
      brick: 0.07,
      diamondplate: 0.06,
      granite: 0.03,
      sand: 0.04,
      redrock: 0.06,
      shingles: 0.05,
      wood: 0.04,
      metallicflake: 0.025,
      sidewalk: 0.03,
      crosswalk: 0.01,
      tactile: 0.02,
      tile: 0.02,
      metal: 0.015,
      kawara: 0.04,
      roofing: 0.03,
      hiwada: 0.03,
      thatch: 0.04,
      tatami: 0.01,
      shoji: 0.01,
      plaster: 0.02,
      earth: 0.03,
      dirt: 0.03,
      namako: 0.02,
      stone: 0.04,
      gravel: 0.03,
      rubber: 0.01,
      bamboo: 0.02,
      road_line_yellow: 0.02,
      road_line_white: 0.02,
      traffic_light: 0.01,
      stop_sign: 0.015
    };
    trackMaterial(mat, opts, defaultBumpScales);
  }

  // Window glass: fresnel, reflection sheen, smudges, warm night glow (shared night uniform).
  if (opts.glass) applyGlassDetail(mat);

  // World-space wall texturing + procedural grain/grime/bump (brick always; others opt in).
  if (opts.wallDetail || opts.texType === 'brick') {
    applyWallDetail(mat, {
      kind: opts.wallKind || opts.texType,
      tile: opts.wallTile, grime: opts.wallGrime, grain: opts.wallGrain, bump: opts.wallBump
    });
  }

  if (opts.isCarMetal || opts.characterSurface) mat.userData.authoredPBR = true;
  if (opts.characterSurface) mat.userData.noBump = true;
  if (!opts.characterSurface && opts.texType !== 'water') {
    const surfaceType = opts.texType
      || (opts.isCarMetal ? 'metallicflake' : (opts.transparent && (opts.opacity ?? 1) < 0.6 ? 'glass' : 'default'));
    applyWetnessShader(mat, surfaceType, { isCarMetal: opts.isCarMetal });
  }

  return mat;
}

const sharedMatCache = new Map();

export function makeSharedMat(hex, opts = {}) {
  const keys = Object.keys(opts).sort();
  let key = String(hex);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    key += '|' + k + ':' + opts[k];
  }
  let mat = sharedMatCache.get(key);
  if (!mat) {
    mat = makeMat(hex, opts);
    mat.userData.shared = true;
    sharedMatCache.set(key, mat);
  }
  return mat;
}

export const realWindowGlassMat = new THREE.MeshPhysicalMaterial({
  color: 0xbae6fd,
  roughness: 0.07,
  metalness: 0.15,
  transparent: true,
  opacity: 0.34,
  clearcoat: 1.0,
  clearcoatRoughness: 0.05,
  depthWrite: false,
  side: THREE.FrontSide
});

applyGlassDetail(realWindowGlassMat);

export function regHigh(obj) {
  obj.visible = gameState.settings.graphics === 'high';
  if (highDetailSeen) {
    if (!highDetailSeen.has(obj)) {
      highDetailSeen.add(obj);
      highDetailObjects.push(obj);
    }
  } else if (highDetailObjects.indexOf(obj) === -1) {
    highDetailObjects.push(obj);
  }
  return obj;
}

const tierTexCache = new Map();

const TIER_REPEAT_STEPS = [1, 2, 4, 8, 16, 32, 64];
function quantizeRepeat(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 1;
  for (const step of TIER_REPEAT_STEPS) if (n <= step) return step;
  return TIER_REPEAT_STEPS[TIER_REPEAT_STEPS.length - 1];
}

// Procedural texture types that are replaced by a real image from assets/textures/. These are
// mapped from WORLD SPACE (see wallDetail.js), so their repeat is irrelevant and one shared
// texture object serves every material. Brightness drives a bump map exactly like dirt.png does
// (assets.js syncBrightnessBump), so brick walls get real mortar relief in raking light.
const ASSET_TEXTURE_TYPES = {
  asphalt: { path: 'assets/textures/road.png', tint: 0.34 },
  brick: { path: 'assets/textures/brick.png', tint: 0.62 }   // tint: how far the wall colour is pulled toward white
};
export const isAssetTexType = (t) => Object.prototype.hasOwnProperty.call(ASSET_TEXTURE_TYPES, t);
const assetBaseTex = new Map();
const _WHITE = new THREE.Color(0xffffff);
function assetBase(texType) {
  let t = assetBaseTex.get(texType);
  if (!t) {
    t = loadTexture(ASSET_TEXTURE_TYPES[texType].path, { repeatX: 1, repeatY: 1 });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    assetBaseTex.set(texType, t);
  }
  return t;
}

function tierTexture(texType, repeatX, repeatY, anisotropy) {
  const isAsset = isAssetTexType(texType);
  if (isAsset && texType !== 'asphalt') { repeatX = 1; repeatY = 1; }
  else { repeatX = quantizeRepeat(repeatX); repeatY = quantizeRepeat(repeatY); }
  const key = texType + '|' + repeatX + '|' + repeatY;
  let tex = tierTexCache.get(key);
  if (!tex) {
    const baseTex = isAsset ? assetBase(texType) : procTextures[texType];
    if (!baseTex) return null;
    if (baseTex.anisotropy < anisotropy) {
      baseTex.anisotropy = anisotropy;
      baseTex.needsUpdate = true;
    }
    tex = baseTex.clone();
    if (!isAsset) tex.userData.tierSurface = true;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = anisotropy;
    tex.updateMatrix();
    if (isAsset) {
      tex.needsUpdate = true;
      // clone() shares the THREE.Source: when the real image replaces the placeholder the clone
      // must free/recreate its own GL storage too (same dance groundMat() does for ground kinds).
      const clone = tex;
      onTextureUpgrade(baseTex, (img, realloc) => {
        clone.flipY = baseTex.flipY;
        if (realloc) clone.dispose();
        clone.needsUpdate = true;
      });
    }
    // Procedural clones intentionally omit tex.needsUpdate = true (avoids bumping shared source.version & re-uploading mipmaps).
    tierTexCache.set(key, tex);
    _perfMetrics.texClones++;
    return tex;
  }
  if (tex.anisotropy !== anisotropy) {
    tex.anisotropy = anisotropy;
    if (isAsset) tex.needsUpdate = true;
  }
  return tex;
}

export function applyGraphicsTier(tier) {
  gameState.settings.graphics = tier;
  document.documentElement.dataset.gfx = tier;   // glass.css: LOW tier = no backdrop blur
  pruneGraphicsRegistries();

  const useTextures = tier === 'medium' || tier === 'high';
  const isHigh = tier === 'high';
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;
  // Anisotropic filtering costs near-zero GPU time and keeps roads/sidewalks crisp at oblique angles
  const targetAniso = isHigh ? Math.min(8, maxAniso) : (useTextures ? Math.min(4, maxAniso) : 1);

  const assetEntries = [];
  setWallDetailQuality(tier);
  for (let i = registeredMaterials.length - 1; i >= 0; i--) {
    const entry = registeredMaterials[i];
    const mat = entry.mat;
    if (!mat) { registeredMaterials.splice(i, 1); continue; }

    // World-projected concrete owns a matched albedo and tangent normal pair.
    if (mat.__concreteWall) continue;
    const wantMap = useTextures && PROC_TEXTURE_SET.has(entry.texType)
      ? tierTexture(entry.texType, entry.repeatX, entry.repeatY, targetAniso)
      : null;
    const assetBacked = isAssetTexType(entry.texType);
    // Asset-backed textures get their bump from the brightness pass below (like dirt), not from
    // the colour map itself.
    // Keep shader defines stable between textured tiers. Strength is a uniform.
    const wantBump = !assetBacked && wantMap && !mat.normalMap && !mat.userData.noBump
      && entry.bumpScale > 0 && entry.texType !== 'water'
      ? (bumpFromBrightness(wantMap) || wantMap) : null;
    const wantFlat = !entry.keepSmooth && !(useTextures && _smoothTracked.has(mat));

    let changed = false;
    if (assetBacked) {
      assetEntries.push(mat);
      // The photo already carries brick colour: pull the wall tint toward white so the two do not
      // multiply into mud. Flat (low tier) keeps the full tint. Original is remembered once.
      // (own property, not userData: userData is JSON-cloned with the material and Colors do not survive that)
      if (mat.__baseColorHex === undefined) mat.__baseColorHex = mat.color.getHex();
      const k = wantMap ? ASSET_TEXTURE_TYPES[entry.texType].tint : 0;
      mat.color.setHex(mat.__baseColorHex).lerp(_WHITE, k);
    }
    if (mat.map !== wantMap) { mat.map = wantMap; changed = true; }
    if (mat.bumpMap !== wantBump) {
      mat.bumpMap = wantBump;
      changed = true;
    }
    if (!assetBacked) mat.bumpScale = wantBump ? entry.bumpScale * (isHigh ? 1 : 0.72) : 0;
    if (mat.flatShading !== wantFlat) { mat.flatShading = wantFlat; changed = true; }
    if (wantMap && entry.texType === 'water') animatedWaterTex = wantMap;
    if (changed) mat.needsUpdate = true;
  }

  // Brightness-derived bump maps (see assets.js): on for medium/high, off for low. Only re-walk the
  // scene when the setting actually flips and the boot-time pass has already run.
  if (isBrightnessBumpEnabled() !== useTextures) {
    setBrightnessBumpEnabled(useTextures);
    if (scene.userData.bumpPassDone) {
      scene.traverse((o) => {
        const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (const m of ms) detailSurface(m);
      });
    }
  }
  // Brick (and any other asset-backed procedural type): (re)derive the brightness bump from the
  // texture that was just assigned. Cheap + idempotent; also strips it again on the low tier.
  for (let i = 0; i < assetEntries.length; i++) syncBrightnessBump(assetEntries[i]);

  const wantGlassClearcoat = isHigh ? 1.0 : (useTextures ? 0.45 : 0.0);
  if (realWindowGlassMat.clearcoat !== wantGlassClearcoat) {
    realWindowGlassMat.clearcoat = wantGlassClearcoat;
    realWindowGlassMat.needsUpdate = true;
  }

  for (let i = 0; i < highDetailObjects.length; i++) {
    highDetailObjects[i].visible = isHigh;
  }

  skyGroup.visible = true;
  rimLight.intensity = isHigh ? 0.65 : 0;
  sunLight.intensity = isHigh ? 2.4 : 2.0;
  hemiLight.intensity = isHigh ? 0.52 : 0.46;

  if (renderer) {
    if (tier === 'low') {
      renderer.shadowMap.enabled = false;
    } else {
      renderer.shadowMap.enabled = true;
      // r170 PCFSoft uses a fixed texel kernel. Widen its world-space
      // footprint while reducing the depth pixels drawn per frame.
      const targetSize = isHigh ? 1024 : 768;
      sunLight.shadow.normalBias = isHigh ? 0.042 : 0.055;
      sunLight.shadow.bias = isHigh ? -0.00024 : -0.0003;
      if (sunLight.shadow.mapSize.width !== targetSize) {
        sunLight.shadow.mapSize.width = targetSize;
        sunLight.shadow.mapSize.height = targetSize;
        if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      }
      renderer.shadowMap.needsUpdate = true;
    }
    renderScale.dyn = 1;
    renderer.setPixelRatio(effectivePixelRatio(tier));
    resizeRenderer();
  }

  applySmoothShading(scene, tier, true);
  for (const cb of _tierListeners) { try { cb(tier); } catch (_) { /* ignore */ } }
}

export const AT = { sun: sunLight.intensity, hemi: hemiLight.intensity, bg: new THREE.Color(0x1a3680), on: false };

export const uLight = new THREE.PointLight(0xffe2b0, 22, 18, 2);
uLight.visible = false;
scene.add(uLight);

export const fxFlashLight = new THREE.PointLight(0xff7b1c, 0, 140, 2);
fxFlashLight.userData.baseIntensity = 950;
scene.add(fxFlashLight);

export const worldRoot = new THREE.Group();
worldRoot.name = 'WorldRoot';
scene.add(worldRoot);

const viewport = { container: null, observer: null, callbacks: [] };

export function getViewportSize() {
  if (viewport.container) {
    return {
      width: Math.max(1, viewport.container.clientWidth || 1),
      height: Math.max(1, viewport.container.clientHeight || 1)
    };
  }
  return { width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) };
}

export function resizeRenderer() {
  if (!renderer) return;
  const { width, height } = getViewportSize();
  renderer.setSize(width, height, !viewport.container);
  const aspect = width / height;
  if (Math.abs(camera.aspect - aspect) > 1e-4) {
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }
}

export function onViewportResize(cb) {
  viewport.callbacks.push(cb);
  return () => {
    const i = viewport.callbacks.indexOf(cb);
    if (i !== -1) viewport.callbacks.splice(i, 1);
  };
}

let contextHandlersBound = false;

// r170 replaces material.envMapIntensity with the scene value for implicit
// environment maps. Scale just the reflected radiance, leaving sky fill intact.
function tuneEnvironmentReflections() {
  const chunk = THREE.ShaderChunk.lights_fragment_maps;
  if (chunk.includes('surfaceReflection')) return;
  THREE.ShaderChunk.lights_fragment_maps = chunk + `
    #if defined(STANDARD) && defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
      float surfaceReflection = mix(1.45, 0.22, smoothstep(0.24, 0.89, material.roughness));
      radiance *= mix(surfaceReflection, 1.4, metalnessFactor);
      #ifdef USE_CLEARCOAT
        clearcoatRadiance *= 1.35;
      #endif
    #endif
  `;
}

// Three expands the full PBR lighting function once per point light. Our
// fixed light pools are mostly idle or out of range. Keep a compact loop
// for unshadowed points, retaining Three's sampler-indexed shadow path.
function optimizePointLighting() {
  const source = THREE.ShaderChunk.lights_fragment_begin;
  const loop = source.indexOf('for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ )');
  const start = source.lastIndexOf('#pragma unroll_loop_start', loop);
  const end = source.indexOf('#pragma unroll_loop_end', loop);
  if (loop < 0 || start < 0 || end < 0 || source.includes('localDelta')) return;
  const original = source.slice(start, end + '#pragma unroll_loop_end'.length);
  THREE.ShaderChunk.lights_fragment_begin = source.replace(original, `
    #if NUM_POINT_LIGHT_SHADOWS > 0
      ${original}
    #else
      for (int i = 0; i < NUM_POINT_LIGHTS; ++i) {
        pointLight = pointLights[i];
        if (all(equal(pointLight.color, vec3(0.0)))) continue;
        vec3 localDelta = pointLight.position - geometryPosition;
        if (pointLight.distance > 0.0 && dot(localDelta, localDelta) >= pointLight.distance * pointLight.distance) continue;
        getPointLightInfo(pointLight, geometryPosition, directLight);
        RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      }
    #endif
  `);
}

export async function initEngine({ canvas: providedCanvas } = {}) {
  const _init0 = performance.now();
  let el = providedCanvas || null;
  if (!el) {
    el = document.getElementById('game-canvas');
    if (!el) {
      el = document.createElement('canvas');
      el.id = 'game-canvas';
      el.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block;z-index:0';
      document.body.appendChild(el);
    }
  }

  if (renderer && canvas === el) {
    resizeRenderer();
    return { scene, camera, renderer, worldRoot };
  }

  canvas = el;
  optimizePointLighting();
  tuneEnvironmentReflections();
  renderer = new THREE.WebGLRenderer({
    canvas: el,
    // EffectComposer post-processing renders to offscreen targets, so default framebuffer MSAA is unused overhead
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false
  });
  renderer.setPixelRatio(effectivePixelRatio(gameState.settings.graphics));
  // Skip the synchronous per-program link-status query: lets the driver compile newly-seen shader
  // programs in parallel instead of stalling the main thread on each one. Add ?debug to the URL
  // to turn the checks back on when diagnosing a shader error.
  renderer.debug.checkShaderErrors = /[?&]debug\b/.test(location.search);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = gameState.settings.graphics !== 'low';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  // Pre-filter studio cubemap via PMREM so wet asphalt, puddles, glass, and car paint get smooth roughness mip reflections
  if (!envRenderTarget && providedCanvas) {
    const _pm0 = performance.now();
    const rawEnv = scene.environment && scene.environment.isCubeTexture ? scene.environment : buildStudioEnvMap();
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileCubemapShader();
    envRenderTarget = pmrem.fromCubemap(rawEnv);
    scene.environment = envRenderTarget.texture;
    pmrem.dispose();
    if (rawEnv && typeof rawEnv.dispose === 'function') rawEnv.dispose();
    _perfMetrics.pmremMs = performance.now() - _pm0;
  }

  if (!contextHandlersBound) {
    contextHandlersBound = true;
    el.addEventListener('webglcontextlost', (ev) => {
      console.warn('[engine] WebGL context lost', ev);
      ev.preventDefault();
    }, false);
    el.addEventListener('webglcontextrestored', () => {
      lastShadowTime = -Infinity;
      invalidateShadows();
      applyGraphicsTier(gameState.settings.graphics);
    }, false);
  }

  viewport.container = providedCanvas ? (providedCanvas.parentElement || null) : null;
  resizeRenderer();

  if (viewport.observer) { viewport.observer.disconnect(); viewport.observer = null; }
  if (viewport.container && typeof ResizeObserver !== 'undefined') {
    viewport.observer = new ResizeObserver(() => {
      resizeRenderer();
      const { width, height } = getViewportSize();
      viewport.callbacks.forEach((cb) => cb(width, height));
    });
    viewport.observer.observe(viewport.container);
  }

  lastShadowTime = -Infinity;
  updateSunPosition(null);

  _perfMetrics.initMs = performance.now() - _init0;
  console.log(`[perf] initEngine: ${Math.round(_perfMetrics.initMs)}ms (PMREM: ${Math.round(_perfMetrics.pmremMs)}ms)`);
  return { scene, camera, renderer, worldRoot };
}

if (typeof window !== 'undefined') {
  window.__perfReport = function __perfReport() {
    const stats = getPerfStats();
    const report = {
      ...stats,
      tier: gameState.settings.graphics,
      pixelRatio: renderer ? Number(renderer.getPixelRatio().toFixed(2)) : 0,
      camFar: Math.round(camera.far),
      initMs: Math.round(_perfMetrics.initMs),
      pmremMs: Math.round(_perfMetrics.pmremMs),
      texBuildCount: _perfMetrics.texBuildCount,
      texBuildMs: Math.round(_perfMetrics.texBuildMs),
      texClones: _perfMetrics.texClones
    };
    console.table(report);
    return report;
  };
  window.__sampleFps = function __sampleFps(seconds = 3) {
    return new Promise((resolve) => {
      const times = [];
      const endAt = performance.now() + Math.max(0.5, seconds) * 1000;
      let last = performance.now();
      function step(now) {
        const dt = now - last;
        last = now;
        if (dt > 0 && dt < 1000) times.push(dt);
        if (now < endAt) { requestAnimationFrame(step); return; }
        times.sort((a, b) => a - b);
        const n = times.length || 1;
        const avg = times.reduce((a, b) => a + b, 0) / n;
        const p95 = times[Math.min(n - 1, Math.floor(n * 0.95))] || 0;
        const worst = times[n - 1] || 0;
        const base = window.__perfReport();
        const hint = base.calls > 350 ? "Likely CPU/draw-call bound (paste worldStream.js / city / grass.js)" : base.triangles > 600000 ? "Likely GPU vertex/overdraw bound (paste grass.js / main.js)" : base.programs > 25 ? "High shader program count (paste weather.js / assets.js)" : "Check EffectComposer / post-processing (paste main.js)";
        const out = { avgFps: Number((1000 / Math.max(avg, 0.01)).toFixed(1)), avgFrameMs: Number(avg.toFixed(2)), p95FrameMs: Number(p95.toFixed(2)), worstFrameMs: Number(worst.toFixed(2)), boundHint: hint, ...base };
        console.table(out);
        resolve(out);
      }
      requestAnimationFrame(step);
    });
  };
}

if (typeof window !== 'undefined' && !window.__deepDiag) {
  window.__deepDiag = function __deepDiag() {
    if (!renderer) { console.warn('[deepDiag] renderer not ready'); return Promise.resolve(null); }
    const progs = renderer.info.programs || [];
    const byKey = new Map();
    for (let i = 0; i < progs.length; i++) {
      const p = progs[i];
      const raw = String(p.cacheKey || p.name || 'unknown');
      const short = raw.length > 96 ? raw.slice(0, 96) + '...' : raw;
      const entry = byKey.get(short) || { name: p.name || '', variants: 0, usedTimes: 0 };
      entry.variants++;
      entry.usedTimes += p.usedTimes || 0;
      byKey.set(short, entry);
    }
    const topProgs = Array.from(byKey.entries())
      .sort((a, b) => b[1].variants - a[1].variants)
      .slice(0, 15)
      .map(([key, v]) => ({ name: v.name, variants: v.variants, usedTimes: v.usedTimes, key }));

    let meshes = 0, instanced = 0, skinned = 0, lights = 0;
    const geos = new Set();
    const mats = new Set();
    const texs = new Set();
    const byGeoType = new Map();
    const byMatType = new Map();
    const texSlots = ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap'];
    scene.traverse((o) => {
      if (o.isLight) lights++;
      if (o.isInstancedMesh) instanced++;
      if (o.isSkinnedMesh) skinned++;
      if (o.isMesh || o.isInstancedMesh) {
        meshes++;
        if (o.geometry && !geos.has(o.geometry)) {
          geos.add(o.geometry);
          const gt = o.geometry.type || 'Unknown';
          byGeoType.set(gt, (byGeoType.get(gt) || 0) + 1);
        }
        const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (let j = 0; j < ms.length; j++) {
          const m = ms[j];
          if (!m || mats.has(m)) continue;
          mats.add(m);
          const mt = m.type || 'Unknown';
          byMatType.set(mt, (byMatType.get(mt) || 0) + 1);
          for (let k = 0; k < texSlots.length; k++) {
            const t = m[texSlots[k]];
            if (t && t.isTexture) texs.add(t);
          }
        }
      }
    });

    const origRender = renderer.render;
    const passes = [];
    let totalCalls = 0;
    let totalTris = 0;
    let done = false;
    renderer.render = function patchedOnce(sc, cam) {
      try {
        return origRender.call(this, sc, cam);
      } finally {
        if (!done) {
          const rt = renderer.getRenderTarget();
          const c = renderer.info.render.calls || 0;
          const tr = renderer.info.render.triangles || 0;
          passes.push({
            target: rt ? (rt.width + 'x' + rt.height) : 'screen',
            scene: sc && sc.name ? sc.name : ('objs:' + (sc && sc.children ? sc.children.length : 0)),
            calls: c,
            triangles: tr
          });
          totalCalls += c;
          totalTris += tr;
        }
      }
    };

    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          done = true;
          renderer.render = origRender;
          const summary = {
            totalPassCount: passes.length,
            sumPassCalls: totalCalls,
            sumPassTriangles: totalTris,
            liveInfoGeos: renderer.info.memory.geometries,
            sceneUniqueGeos: geos.size,
            notOnSceneGeos: renderer.info.memory.geometries - geos.size,
            liveInfoTexs: renderer.info.memory.textures,
            sceneUniqueTexs: texs.size,
            notOnSceneTexs: renderer.info.memory.textures - texs.size,
            sceneMeshes: meshes,
            sceneInstancedMeshes: instanced,
            sceneSkinnedMeshes: skinned,
            sceneLights: lights,
            sceneUniqueMats: mats.size,
            totalPrograms: progs.length
          };
          console.log('=== DEEP DIAG: SUMMARY ===');
          console.table(summary);
          console.log('=== DEEP DIAG: RENDER PASSES ===');
          console.table(passes);
          console.log('=== DEEP DIAG: TOP SHADER PROGRAMS ===');
          console.table(topProgs);
          console.log('=== DEEP DIAG: GEO TYPES ===');
          console.table(Object.fromEntries(Array.from(byGeoType.entries()).sort((a, b) => b[1] - a[1])));
          console.log('=== DEEP DIAG: MAT TYPES ===');
          console.table(Object.fromEntries(Array.from(byMatType.entries()).sort((a, b) => b[1] - a[1])));
          resolve({ summary, passes, topProgs });
        }, 0);
      });
    });
  };
}

if (typeof window !== 'undefined' && !window.__diagWho) {
  window.__diagWho = function __diagWho() {
    if (typeof renderer === 'undefined' || !renderer || typeof scene === 'undefined' || !scene) {
      console.warn('[diagWho] renderer or scene not ready');
      return null;
    }
    function geoTris(g) {
      if (!g) return 0;
      if (g.index) return Math.round(g.index.count / 3);
      var pos = g.attributes && g.attributes.position;
      return pos ? Math.round(pos.count / 3) : 0;
    }
    var groups = [];
    var allMats = new Set();
    var untexStd = 0;
    var matSigs = new Set();
    var visMeshesTotal = 0;
    var totalMeshes = 0;
    var totalTrisRaw = 0;
    var totalTrisVis = 0;
    function walk(o, parentVis, bucket) {
      var vis = parentVis && o.visible !== false;
      if (o.isMesh || o.isInstancedMesh) {
        bucket.meshes++;
        totalMeshes++;
        if (o.isInstancedMesh) bucket.instanced++;
        if (vis) { bucket.visMeshes++; visMeshesTotal++; }
        var g = o.geometry;
        if (g) {
          var t = geoTris(g);
          var mul = o.isInstancedMesh ? (o.count || 0) : 1;
          bucket.tris += t * mul;
          totalTrisRaw += t * mul;
          if (vis) { bucket.visTris += t * mul; totalTrisVis += t * mul; }
          if (!bucket.geos.has(g)) {
            bucket.geos.add(g);
            var gt = g.type || 'Unknown';
            bucket.geoTypes[gt] = (bucket.geoTypes[gt] || 0) + 1;
          }
        }
        var ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (var j = 0; j < ms.length; j++) {
          var m = ms[j];
          if (!m) continue;
          bucket.mats.add(m);
          if (!allMats.has(m)) {
            allMats.add(m);
            var hasTex = !!(m.map || m.normalMap || m.bumpMap || m.roughnessMap || m.metalnessMap || m.emissiveMap || m.alphaMap || m.aoMap);
            if (m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && !hasTex) untexStd++;
            var col = m.color ? m.color.getHexString() : 'none';
            var em = m.emissive ? m.emissive.getHexString() : 'none';
            var sig = [m.type, col, em, hasTex ? (m.map && m.map.uuid || 't') : '0', m.roughness, m.metalness, m.transparent ? 1 : 0, m.opacity, m.side, m.vertexColors ? 1 : 0].join('|');
            matSigs.add(sig);
          }
        }
      }
      var ch = o.children;
      if (ch) {
        for (var k = 0; k < ch.length; k++) walk(ch[k], vis, bucket);
      }
    }
    for (var i = 0; i < scene.children.length; i++) {
      var root = scene.children[i];
      var b = {
        idx: i, label: root.name || (root.userData && root.userData.id) || root.type || 'Node',
        type: root.type, visible: root.visible !== false,
        meshes: 0, visMeshes: 0, instanced: 0, tris: 0, visTris: 0,
        geos: new Set(), mats: new Set(), geoTypes: {}
      };
      walk(root, true, b);
      if (b.meshes > 0 || b.geos.size > 0) {
        groups.push({
          idx: b.idx, label: b.label, vis: b.visible,
          meshes: b.meshes, visMeshes: b.visMeshes, inst: b.instanced,
          geos: b.geos.size, mats: b.mats.size,
          tris: b.tris, visTris: b.visTris,
          topGeo: Object.entries(b.geoTypes).sort(function (a, c) { return c[1] - a[1]; }).slice(0, 3).map(function (e) { return e[0] + ':' + e[1]; }).join(', ')
        });
      }
    }
    groups.sort(function (a, c) { return (c.geos + c.mats) - (a.geos + a.mats); });

    var progs = renderer.info.programs || [];
    var buckets = new Map();
    for (var pIdx = 0; pIdx < progs.length; pIdx++) {
      var p = progs[pIdx];
      var ck = String(p.cacheKey || '');
      var parts = ck.split(',');
      var bKey = (p.name || '') + '|' + parts.slice(0, 3).join(',');
      if (!buckets.has(bKey)) buckets.set(bKey, []);
      buckets.get(bKey).push({ name: p.name || '', used: p.usedTimes || 0, key: ck, parts: parts });
    }
    var progDiffs = [];
    Array.from(buckets.entries()).sort(function (a, c) { return c[1].length - a[1].length; }).slice(0, 6).forEach(function (entry) {
      var bName = entry[0];
      var list = entry[1];
      var maxParts = 0;
      for (var li = 0; li < list.length; li++) {
        if (list[li].parts.length > maxParts) maxParts = list[li].parts.length;
      }
      if (maxParts > 140) maxParts = 140;
      var diffFields = [];
      for (var ti = 0; ti < maxParts; ti++) {
        var vals = new Set();
        for (var lj = 0; lj < list.length; lj++) {
          var v = ti < list[lj].parts.length ? list[lj].parts[ti] : '<END>';
          if (v.length > 48) v = v.slice(0, 48) + '...';
          vals.add(v);
        }
        if (vals.size > 1) {
          diffFields.push('[' + ti + ']: ' + Array.from(vals).slice(0, 6).join(' | ') + (vals.size > 6 ? (' (+' + (vals.size - 6) + ' more)') : ''));
        }
      }
      var sampleTails = Array.from(new Set(list.map(function (x) { return x.key.slice(-110); }))).slice(0, 4);
      progDiffs.push({ bucket: bName, variants: list.length, diffFields: diffFields.slice(0, 12), sampleTails: sampleTails });
    });

    var stats = {
      programs: progs.length,
      memGeos: renderer.info.memory.geometries,
      memTexs: renderer.info.memory.textures,
      totalMeshes: totalMeshes,
      visMeshes: visMeshesTotal,
      totalTrisRaw: totalTrisRaw,
      totalTrisVis: totalTrisVis,
      uniqueMats: allMats.size,
      untexturedStdMats: untexStd,
      uniqueMatSigsApprox: matSigs.size
    };
    console.log('=== DIAG WHO: STATS ===', JSON.stringify(stats, null, 2));
    console.log('=== DIAG WHO: TOP SCENE CHILDREN ===');
    console.table(groups.slice(0, 20));
    console.log('=== DIAG WHO: SHADER VARIANT DIFFS ===', JSON.stringify(progDiffs, null, 2));
    return { stats: stats, groups: groups.slice(0, 20), progDiffs: progDiffs };
  };
}

if (typeof window !== 'undefined' && !window.__diagWorldRoot) {
  window.__diagWorldRoot = async function __diagWorldRoot(sampleFrames = 20) {
    if (typeof renderer === 'undefined' || !renderer || typeof scene === 'undefined' || !scene) {
      console.warn('[diagWorldRoot] renderer or scene not ready');
      return null;
    }
    function lbl(o) {
      if (!o) return "null";
      var ud = o.userData || {};
      return o.name || ud.studioName || ud.id || ud.prefab || o.type || "Node";
    }
    function geoTris(g) {
      if (!g) return 0;
      if (g.index) return Math.round(g.index.count / 3);
      var p = g.attributes && g.attributes.position;
      return p ? Math.round(p.count / 3) : 0;
    }
    var worldRootObj = null;
    var bestMeshes = -1;
    for (var si = 0; si < scene.children.length; si++) {
      var sc = scene.children[si];
      if (sc.name === "WorldRoot") { worldRootObj = sc; break; }
      var mc = 0;
      sc.traverse(function (o) { if (o.isMesh || o.isInstancedMesh) mc++; });
      if (mc > bestMeshes) { bestMeshes = mc; worldRootObj = sc; }
    }

    var wrChildren = [];
    if (worldRootObj && worldRootObj.children) {
      for (var ci = 0; ci < worldRootObj.children.length; ci++) {
        var root = worldRootObj.children[ci];
        var geos = new Set(), mats = new Set();
        var meshes = 0, visMeshes = 0, inst = 0, skinned = 0, tris = 0, visTris = 0;
        (function walk(o, pv) {
          var vis = pv && o.visible !== false;
          if (o.isMesh || o.isInstancedMesh) {
            meshes++;
            if (vis) visMeshes++;
            if (o.isInstancedMesh) inst++;
            if (o.isSkinnedMesh) skinned++;
            var g = o.geometry;
            if (g) {
              geos.add(g);
              var t = geoTris(g) * (o.isInstancedMesh ? (o.count || 0) : 1);
              tris += t;
              if (vis) visTris += t;
            }
            var ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
            for (var mi = 0; mi < ms.length; mi++) if (ms[mi]) mats.add(ms[mi]);
          }
          var ch = o.children;
          if (ch) for (var k = 0; k < ch.length; k++) walk(ch[k], vis);
        })(root, worldRootObj.visible !== false);
        if (meshes > 0) {
          wrChildren.push({
            idx: ci, label: lbl(root), vis: root.visible !== false,
            meshes: meshes, visMeshes: visMeshes, inst: inst, skinned: skinned,
            geos: geos.size, mats: mats.size, tris: tris, visTris: visTris
          });
        }
      }
      wrChildren.sort(function (a, b) {
        return (b.inst * 3 + b.meshes + b.geos + b.mats) - (a.inst * 3 + a.meshes + a.geos + a.mats);
      });
    }

    var instStats = { total: 0, c0: 0, c1: 0, c2to4: 0, c5to16: 0, c17to64: 0, cOver64: 0, noCull: 0, castShadow: 0, totalInstances: 0 };
    var instOwners = new Map();
    var skinnedOwners = new Map();
    var lights = [];
    var boxParams = new Map();
    var boxTotal = 0;
    var seenGeos = new Set();
    var stdSigs = new Map();
    var seenMats = new Set();
    var totalBones = 0;
    var visSkinned = 0;

    (function scan(o, pv) {
      var vis = pv && o.visible !== false;
      if (o.isLight) {
        lights.push({
          type: o.type, name: lbl(o), parent: lbl(o.parent), vis: vis,
          intensity: Number((o.intensity || 0).toFixed(3)),
          castShadow: !!o.castShadow,
          distance: o.distance || 0,
          shadowMap: (o.shadow && o.shadow.mapSize) ? (o.shadow.mapSize.x + "x" + o.shadow.mapSize.y) : null
        });
      }
      if (o.isInstancedMesh) {
        var cnt = o.count || 0;
        instStats.total++;
        instStats.totalInstances += cnt;
        if (cnt === 0) instStats.c0++;
        else if (cnt === 1) instStats.c1++;
        else if (cnt <= 4) instStats.c2to4++;
        else if (cnt <= 16) instStats.c5to16++;
        else if (cnt <= 64) instStats.c17to64++;
        else instStats.cOver64++;
        if (o.frustumCulled === false) instStats.noCull++;
        if (o.castShadow) instStats.castShadow++;
        var ok = lbl(o.parent) + " > " + lbl(o);
        instOwners.set(ok, (instOwners.get(ok) || 0) + 1);
      }
      if (o.isSkinnedMesh) {
        if (vis) visSkinned++;
        if (o.skeleton && o.skeleton.bones) totalBones += o.skeleton.bones.length;
        var skKey = lbl(o.parent && o.parent.parent) + " > " + lbl(o.parent);
        skinnedOwners.set(skKey, (skinnedOwners.get(skKey) || 0) + 1);
      }
      if (o.geometry && !seenGeos.has(o.geometry)) {
        seenGeos.add(o.geometry);
        if (o.geometry.type === "BoxGeometry" && o.geometry.parameters) {
          boxTotal++;
          var bp = o.geometry.parameters;
          var bk = [bp.width, bp.height, bp.depth, bp.widthSegments || 1, bp.heightSegments || 1, bp.depthSegments || 1].map(function (v) { return Number(v).toFixed(2); }).join("x");
          boxParams.set(bk, (boxParams.get(bk) || 0) + 1);
        }
      }
      if (o.isMesh || o.isInstancedMesh) {
        var ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (var j = 0; j < ms.length; j++) {
          var m = ms[j];
          if (!m || seenMats.has(m)) continue;
          seenMats.add(m);
          var hasTex = !!(m.map || m.normalMap || m.bumpMap || m.roughnessMap || m.metalnessMap || m.emissiveMap || m.alphaMap || m.aoMap);
          if (m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && !hasTex) {
            var msig = [m.color ? m.color.getHexString() : "?", m.emissive ? m.emissive.getHexString() : "0", Number(m.roughness).toFixed(2), Number(m.metalness).toFixed(2), m.side, m.transparent ? 1 : 0, Number(m.opacity).toFixed(2), m.vertexColors ? 1 : 0, m.userData && m.userData._wetnessHooked ? "w" : ""].join("|");
            stdSigs.set(msig, (stdSigs.get(msig) || 0) + 1);
          }
        }
      }
      var ch = o.children;
      if (ch) for (var k = 0; k < ch.length; k++) scan(ch[k], vis);
    })(scene, true);

    var tM0 = performance.now();
    scene.updateMatrixWorld(false);
    var oneShotMatrixMs = Number((performance.now() - tM0).toFixed(2));

    var origRender = renderer.render;
    var frames = [];
    var curPass0Ms = 0, curPostMs = 0, curRenderCalls = 0;
    var lastRaf = performance.now();
    var done = false;
    renderer.render = function timedRender(sc, cam) {
      var t0 = performance.now();
      try {
        return origRender.call(this, sc, cam);
      } finally {
        if (!done) {
          var dt = performance.now() - t0;
          curRenderCalls++;
          if (sc === scene) curPass0Ms += dt;
          else curPostMs += dt;
        }
      }
    };

    await new Promise(function (resolve) {
      var timer = setTimeout(resolve, 8000);
      function step() {
        var now = performance.now();
        var frameDt = now - lastRaf;
        lastRaf = now;
        if (curRenderCalls > 0) {
          frames.push({
            total: frameDt,
            pass0: curPass0Ms,
            post: curPostMs,
            outside: Math.max(0, frameDt - curPass0Ms - curPostMs)
          });
        }
        curPass0Ms = 0; curPostMs = 0; curRenderCalls = 0;
        if (frames.length >= sampleFrames) {
          clearTimeout(timer);
          resolve();
        } else {
          requestAnimationFrame(step);
        }
      }
      requestAnimationFrame(step);
    });
    done = true;
    renderer.render = origRender;

    function avg(key) {
      if (!frames.length) return 0;
      var s = 0; for (var i = 0; i < frames.length; i++) s += frames[i][key];
      return Number((s / frames.length).toFixed(2));
    }
    var sortedTot = frames.map(function (f) { return f.total; }).sort(function (a, b) { return a - b; });
    var timing = {
      samples: frames.length,
      avgFrameMs: avg("total"),
      p95FrameMs: sortedTot.length ? Number(sortedTot[Math.floor(sortedTot.length * 0.95)].toFixed(2)) : 0,
      avgPass0CpuMs: avg("pass0"),
      avgPostCpuMs: avg("post"),
      avgOutsideRenderMs: avg("outside"),
      oneShotMatrixCheckMs: oneShotMatrixMs,
      shadowAutoUpdate: renderer.shadowMap.autoUpdate,
      shadowEnabled: renderer.shadowMap.enabled,
      shadowType: renderer.shadowMap.type
    };

    var out = {
      timing: timing,
      worldRootLabel: lbl(worldRootObj),
      worldRootTop25: wrChildren.slice(0, 25),
      instStats: instStats,
      topInstOwners: Array.from(instOwners.entries()).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 15),
      skinned: { visSkinned: visSkinned, totalBones: totalBones, topOwners: Array.from(skinnedOwners.entries()).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 10) },
      lights: lights,
      boxDedup: { totalBoxes: boxTotal, uniqueBoxParams: boxParams.size, topDupes: Array.from(boxParams.entries()).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 10) },
      topUntexStdDupes: Array.from(stdSigs.entries()).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 15)
    };
    console.log("=== DIAG WORLD ROOT ===", JSON.stringify(out, null, 2));
    return out;
  };
}

if (typeof window !== 'undefined' && !window.__benchFixes) {
  window.__benchFixes = async function __benchFixes(framesPerTest = 15) {
    if (typeof renderer === 'undefined' || !renderer || typeof scene === 'undefined' || !scene || typeof camera === 'undefined' || !camera) {
      console.warn('[benchFixes] renderer/scene/camera not ready');
      return null;
    }
    function lbl(o) {
      if (!o) return "null";
      var ud = o.userData || {};
      return String(o.name || ud.studioName || ud.id || ud.prefab || o.type || "Node");
    }
    var wr = null;
    for (var si = 0; si < scene.children.length; si++) {
      if (scene.children[si].name === "WorldRoot") { wr = scene.children[si]; break; }
    }
    if (!wr) {
      var best = -1;
      for (var si2 = 0; si2 < scene.children.length; si2++) {
        var mc = 0;
        scene.children[si2].traverse(function (o) { if (o.isMesh || o.isInstancedMesh) mc++; });
        if (mc > best) { best = mc; wr = scene.children[si2]; }
      }
    }
    if (!wr) { console.warn("[benchFixes] WorldRoot not found"); return null; }

    scene.updateMatrixWorld(false);
    camera.updateMatrixWorld(false);
    var ce = camera.matrixWorld.elements;
    var camX = ce[12], camY = ce[13], camZ = ce[14];

    function worldSphereEdgeDist(m) {
      if (!m.boundingSphere && typeof m.computeBoundingSphere === "function") {
        try { m.computeBoundingSphere(); } catch (_) {}
      }
      var bs = m.boundingSphere;
      if (!bs || !bs.center) return NaN;
      var e = m.matrixWorld && m.matrixWorld.elements;
      if (!e) return NaN;
      var cx = bs.center.x, cy = bs.center.y, cz = bs.center.z;
      var wx = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
      var wy = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
      var wz = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
      var sx = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
      var sy = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
      var sz = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
      var maxScale = Math.sqrt(Math.max(sx, sy, sz));
      var rad = (bs.radius || 0) * (Number.isFinite(maxScale) ? maxScale : 1);
      var dx = wx - camX, dy = wy - camY, dz = wz - camZ;
      return Math.sqrt(dx * dx + dy * dy + dz * dz) - rad;
    }

    var chunks = [];
    var chunkStaticObjs = [];
    var exoticMotors = [];
    var chunkInstCount = 0;
    var farChunks240 = 0;
    var farInst240 = 0;
    var minChunkDist = Infinity, maxChunkDist = -Infinity;

    for (var ci = 0; ci < wr.children.length; ci++) {
      var child = wr.children[ci];
      var label = lbl(child);
      if (label === "AURA EXOTIC MOTORS") {
        exoticMotors.push({
          idx: ci,
          pos: [Number(child.position.x.toFixed(1)), Number(child.position.y.toFixed(1)), Number(child.position.z.toFixed(1))],
          vis: child.visible !== false
        });
      }
      if (label.indexOf("chunk ") === 0) {
        var instInChunk = 0;
        var minEdge = Infinity;
        child.traverse(function (o) {
          if (o.isMesh || o.isInstancedMesh) {
            chunkStaticObjs.push({ o: o, auto: o.matrixAutoUpdate });
          }
          if (o.isInstancedMesh) {
            instInChunk++;
            var d = worldSphereEdgeDist(o);
            if (Number.isFinite(d) && d < minEdge) minEdge = d;
          }
        });
        chunkInstCount += instInChunk;
        if (Number.isFinite(minEdge)) {
          if (minEdge < minChunkDist) minChunkDist = minEdge;
          if (minEdge > maxChunkDist) maxChunkDist = minEdge;
        }
        var isFar = Number.isFinite(minEdge) && minEdge > 240;
        if (isFar) { farChunks240++; farInst240 += instInChunk; }
        chunks.push({ obj: child, vis: child.visible, inst: instInChunk, edgeDist: minEdge, isFar: isFar });
      }
    }

    var fefOwners = new Map();
    scene.traverse(function (o) {
      if (!(o.isMesh || o.isInstancedMesh)) return;
      var ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        if (m && m.color && m.emissive && m.color.getHexString() === "fef08a" && m.emissive.getHexString() === "facc15") {
          var key = lbl(o.parent) + " -> " + lbl(o);
          fefOwners.set(key, (fefOwners.get(key) || 0) + 1);
        }
      }
    });

    async function measure(count) {
      var pass0Times = [], frameTimes = [], shadowTimes = [];
      var shadowCalls = 0, curPass0 = 0, curShadow = 0, curHadRender = false;
      var last = performance.now();
      var origR = renderer.render;
      var hasSR = renderer.shadowMap && typeof renderer.shadowMap.render === "function";
      var origSR = hasSR ? renderer.shadowMap.render : null;
      var active = true;
      renderer.render = function (sc, cam) {
        var t0 = performance.now();
        try { return origR.call(this, sc, cam); }
        finally {
          if (active && sc === scene) { curPass0 += performance.now() - t0; curHadRender = true; }
        }
      };
      if (hasSR) {
        renderer.shadowMap.render = function () {
          var t0 = performance.now();
          try { return origSR.apply(this, arguments); }
          finally { if (active) { curShadow += performance.now() - t0; shadowCalls++; } }
        };
      }
      try {
        await new Promise(function (resolve) {
          var guard = setTimeout(resolve, 10000);
          function tick() {
            var now = performance.now();
            var dt = now - last; last = now;
            if (curHadRender) { frameTimes.push(dt); pass0Times.push(curPass0); shadowTimes.push(curShadow); }
            curPass0 = 0; curShadow = 0; curHadRender = false;
            if (frameTimes.length >= count) { clearTimeout(guard); resolve(); }
            else requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
      } finally {
        active = false;
        renderer.render = origR;
        if (hasSR) renderer.shadowMap.render = origSR;
      }
      function avg(a) {
        if (!a.length) return 0;
        var s = 0; for (var i = 0; i < a.length; i++) s += a[i];
        return Number((s / a.length).toFixed(2));
      }
      return { frames: frameTimes.length, avgFrameMs: avg(frameTimes), avgPass0Ms: avg(pass0Times), avgShadowMs: avg(shadowTimes), shadowCalls: shadowCalls };
    }

    var result = {};
    try {
      var t0 = performance.now();
      scene.updateMatrixWorld(false);
      result.matrixCheckBaselineMs = Number((performance.now() - t0).toFixed(2));
      result.baseline = await measure(framesPerTest);

      for (var fi = 0; fi < chunkStaticObjs.length; fi++) chunkStaticObjs[fi].o.matrixAutoUpdate = false;
      var t1 = performance.now();
      scene.updateMatrixWorld(false);
      result.matrixCheckFrozenMs = Number((performance.now() - t1).toFixed(2));
      result.frozenChunkMatrices = await measure(framesPerTest);

      for (var hi = 0; hi < chunks.length; hi++) if (chunks[hi].isFar) chunks[hi].obj.visible = false;
      result.cullChunksOver240 = await measure(framesPerTest);

      for (var ai = 0; ai < chunks.length; ai++) chunks[ai].obj.visible = false;
      result.hideAllChunks = await measure(framesPerTest);
    } finally {
      for (var r1 = 0; r1 < chunks.length; r1++) chunks[r1].obj.visible = chunks[r1].vis;
      for (var r2 = 0; r2 < chunkStaticObjs.length; r2++) chunkStaticObjs[r2].o.matrixAutoUpdate = chunkStaticObjs[r2].auto;
    }

    result.chunkSummary = {
      totalChunks: chunks.length,
      chunkInstancedMeshes: chunkInstCount,
      farChunks240: farChunks240,
      farInst240: farInst240,
      minEdgeDist: Number.isFinite(minChunkDist) ? Number(minChunkDist.toFixed(1)) : null,
      maxEdgeDist: Number.isFinite(maxChunkDist) ? Number(maxChunkDist.toFixed(1)) : null
    };
    result.exoticMotors = exoticMotors;
    result.topFef08aOwners = Array.from(fefOwners.entries()).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 10);
    console.log("=== BENCH FIXES ===", JSON.stringify(result, null, 2));
    return result;
  };
}
