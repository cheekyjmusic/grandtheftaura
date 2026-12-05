import * as THREE from 'three';
import { gameState } from './state.js';
import { applyWetnessShader } from './weather.js';
import { streamStats } from './worldStream.js';

export const PIXEL_RENDER_SCALE = 0.75;

// Dynamic resolution multiplier (1 = full). Driven by the frame-time governor in main.js.
export const renderScale = { dyn: 1 };
const TIER_MAX_DPR = { low: 1.0, medium: 1.35, high: 1.55 };
function effectivePixelRatio(tier) {
  const maxDpr = TIER_MAX_DPR[tier] ?? 1.35;
  return Math.min(window.devicePixelRatio || 1, maxDpr) * PIXEL_RENDER_SCALE * renderScale.dyn;
}
export function setDynamicResolution(f) {
  const next = Math.max(0.6, Math.min(1, f));
  if (Math.abs(next - renderScale.dyn) < 1e-3 || !renderer) return false;
  renderScale.dyn = next;
  renderer.setPixelRatio(effectivePixelRatio(gameState.settings.graphics));
  resizeRenderer();
  return true;
}

export let canvas = null;
export let renderer = null;

export const scene = new THREE.Scene();

scene.background = new THREE.Color(0xd6a374);
scene.fog = new THREE.FogExp2(0xd6a374, 0.0028);

const sunScreenPosition = new THREE.Vector3();

export const SUN_OFFSET = new THREE.Vector3(78, 130, 52);

export const sunTarget = new THREE.Object3D();
sunTarget.name = 'SunTarget';
scene.add(sunTarget);

const SHADOW_CELL = 6;
const sunAnchor = new THREE.Vector3();
let lastShadowKey = '';

export function invalidateShadows() {
  if (renderer && renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
}

export function updateSunPosition(targetPos) {
  if (targetPos) sunAnchor.set(targetPos.x || 0, targetPos.y || 0, targetPos.z || 0);
  else sunAnchor.set(0, 0, 0);

  const qx = Math.round(sunAnchor.x / SHADOW_CELL) * SHADOW_CELL;
  const qy = Math.round(sunAnchor.y / SHADOW_CELL) * SHADOW_CELL;
  const qz = Math.round(sunAnchor.z / SHADOW_CELL) * SHADOW_CELL;

  sunTarget.position.set(qx, qy, qz);
  sunLight.position.set(qx, qy, qz).add(SUN_OFFSET);

  const key = `${qx}|${qy}|${qz}|${worldRoot.children.length}`;
  if (key !== lastShadowKey) {
    lastShadowKey = key;
    invalidateShadows();
  }
}

export function buildStudioEnvMap() {
  const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map((face) => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');

    if (face === 'py') {
      const g = ctx.createRadialGradient(84, 44, 6, 64, 64, 96);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.25, '#fef08a');
      g.addColorStop(0.65, '#f97316');
      g.addColorStop(1, '#1e3a8a');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
    } else if (face === 'ny') {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = '#334155';
      for (let i = 0; i < 128; i += 16) ctx.fillRect(i, 0, 4, 128);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0.0, '#1e3a8a');
      g.addColorStop(0.42, '#ea580c');
      g.addColorStop(0.55, '#fef3c7');
      g.addColorStop(0.58, '#334155');
      g.addColorStop(1.0, '#0f172a');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);

      ctx.fillStyle = '#1e293b';
      for (let x = 0; x < 128; x += 14) {
        const bh = 10 + ((x * 19 + face.charCodeAt(0) * 7) % 22);
        ctx.fillRect(x, 70 - bh, 11, bh);
      }
    }
    return c;
  });

  const cubeTex = new THREE.CubeTexture(faces);
  cubeTex.colorSpace = THREE.SRGBColorSpace;
  cubeTex.needsUpdate = true;
  return cubeTex;
}

scene.environment = buildStudioEnvMap();

export const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.14, 520);
camera.rotation.order = 'YXZ';
scene.add(camera);

export const hemiLight = new THREE.HemisphereLight(0xffe8cc, 0x3a5a4a, 0.48);
hemiLight.position.set(0, 110, 0);
scene.add(hemiLight);

export const sunLight = new THREE.DirectionalLight(0xffdfb3, 2.2);
sunLight.position.copy(SUN_OFFSET);
sunLight.target = sunTarget;
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 1024;
sunLight.shadow.mapSize.height = 1024;
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 280;

export const sb = 70;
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
    sunPosition: { value: SUN_SKY_DIR.clone() }
  },
  vertexShader: `varying vec3 vWorldPosition; varying vec3 vSunDir; uniform vec3 sunPosition; void main() { vec4 worldPosition = modelMatrix * vec4(position, 1.0); vWorldPosition = position.xyz; vSunDir = normalize(sunPosition); gl_Position = projectionMatrix * viewMatrix * worldPosition; }`,
  fragmentShader: `
    varying vec3 vWorldPosition;
    varying vec3 vSunDir;
    uniform vec3 topColor;
    uniform vec3 horizonColor;
    uniform vec3 hazeColor;
    void main() {
      vec3 dir = normalize(vWorldPosition);
      float h = max(-0.1, dir.y);

      // Horizon haze gradient
      float skyGrad = pow(max(0.0, h), 0.45);
      vec3 skyCol = mix(horizonColor, topColor, skyGrad);

      // Horizon glow transition near ground level
      float invH = 1.0 - max(0.0, h);
      float invH2 = invH * invH;
      float horizonGlow = invH2 * invH2 * invH;
      skyCol = mix(skyCol, hazeColor, horizonGlow * 0.45);

      // Sun scattering halo (Mie scattering approximation via fast squaring)
      float sunCos = max(0.0, dot(dir, vSunDir));
      float s2 = sunCos * sunCos;
      float s6 = s2 * s2 * s2;
      float s12 = s6 * s6;
      float s24 = s12 * s12;
      float sunHalo = s24 * 0.65 + s6 * 0.25;
      vec3 haloColor = vec3(1.0, 0.88, 0.62);
      skyCol += haloColor * sunHalo;

      gl_FragColor = vec4(skyCol, 1.0);
    }
  `,
  side: THREE.BackSide,
  fog: false,
  depthWrite: false
});

export const skyDome = new THREE.Mesh(new THREE.SphereGeometry(380, 24, 16), skyShaderMaterial);
skyGroup.add(skyDome);

export const sunDisc = new THREE.Mesh(
  new THREE.CircleGeometry(22, 20),
  new THREE.MeshBasicMaterial({ color: 0xfffae6, fog: false, depthWrite: false })
);
sunDisc.position.copy(SUN_SKY_DIR);
sunDisc.lookAt(0, 0, 0);
skyGroup.add(sunDisc);

export const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffedd5, transparent: true, opacity: 0.82, fog: false });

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
  if (Math.abs(camera.fov - targetFov) > 0.01) {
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
        'box-shadow:inset 0 0 95px rgba(0,0,0,0.58);' +
        'background:radial-gradient(circle, transparent 48%, rgba(15,12,10,0.34) 94%);';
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
    }
  }

  const flare = cachedFlareEl;
  if (!flare) return;

  if (!skyGroup.visible) {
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

  const sunXStr = `${sunX.toFixed(2)}%`;
  const sunYStr = `${sunY.toFixed(2)}%`;
  if (cachedFlareGhosts) {
    for (let index = 0; index < cachedFlareGhosts.length; index++) {
      const ghost = cachedFlareGhosts[index];
      const t = GHOST_POSITIONS[index] ?? 1.0;
      ghost.style.left = `${(sunX + (50 - sunX) * t).toFixed(2)}%`;
      ghost.style.top = `${(sunY + (50 - sunY) * t).toFixed(2)}%`;
    }
  }
  if (cachedFlareSource) {
    cachedFlareSource.style.left = sunXStr;
    cachedFlareSource.style.top = sunYStr;
  }
}

export function updateWorldWobble(elapsed, intensity = 1.0) {
  camera.updateProjectionMatrix();
  if (intensity <= 0) return;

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

export function buildTexture(type) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');

  if (type === 'asphalt') {
    // Base asphalt color - slightly warmer dark gray
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);

    // Aggregate noise - fine mineral texture
    for (let i = 0; i < 2000; i++) {
      const v = 22 + Math.floor(Math.random() * 35);
      const variation = Math.random();
      ctx.fillStyle = variation > 0.98
        ? `rgba(${180 + Math.random() * 40},${180 + Math.random() * 40},${200 + Math.random() * 30},${0.15 + Math.random() * 0.1})` // occasional bright aggregate
        : `rgb(${v},${v + 2},${v + 6})`;
      const size = variation > 0.95 ? 2 : 1;
      ctx.fillRect(Math.random() * 128, Math.random() * 128, size, size);
    }

    // Medium aggregate clusters
    for (let i = 0; i < 120; i++) {
      const v = 35 + Math.floor(Math.random() * 30);
      const size = 2 + Math.floor(Math.random() * 3);
      ctx.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
      const x = Math.random() * 128;
      const y = Math.random() * 128;
      ctx.fillRect(x, y, size, size);
      // Cluster a few nearby
      if (Math.random() > 0.7) {
        ctx.fillRect(x + (Math.random() - 0.5) * 4, y + (Math.random() - 0.5) * 4, 1, 1);
      }
    }

    // Subtle tire wear marks - long dark streaks
    ctx.strokeStyle = 'rgba(10,12,15,0.18)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) {
      const y = 20 + i * 28 + Math.random() * 12;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 128; x += 8) {
        ctx.lineTo(x, y + Math.sin(x * 0.15) * 1.5 + (Math.random() - 0.5) * 1.2);
      }
      ctx.stroke();
    }

    // Crack network - subtle branching cracks
    ctx.strokeStyle = 'rgba(8,10,12,0.22)';
    ctx.lineWidth = 0.7;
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
        // Branch occasionally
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

    // Potholes - irregular dark patches with rough edges (subtle, 1-2 per texture)
    const potholeCount = 1 + Math.floor(Math.random() * 2);
    for (let p = 0; p < potholeCount; p++) {
      const cx = 15 + Math.random() * 98;
      const cy = 15 + Math.random() * 98;
      const radius = 3 + Math.random() * 5;
      const lobes = 5 + Math.floor(Math.random() * 4);

      // Pothole interior - darker, desaturated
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

      // Pothole rim - slightly lighter edge (aggregate exposure)
      ctx.strokeStyle = 'rgba(35,40,50,0.35)';
      ctx.lineWidth = 1;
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

      // Inner shadow/depth suggestion
      ctx.fillStyle = 'rgba(4,5,6,0.25)';
      ctx.beginPath();
      for (let l = 0; l <= lobes; l++) {
        const angle = (l / lobes) * Math.PI * 2;
        const r = radius * (0.35 + Math.random() * 0.2);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (l === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Oil/stain patches - very subtle dark irregular spots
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

    // Repair patches - rectangular lighter/darker areas
    if (Math.random() > 0.7) {
      const patchCount = 1 + Math.floor(Math.random() * 2);
      for (let p = 0; p < patchCount; p++) {
        const px = 10 + Math.random() * 108;
        const py = 10 + Math.random() * 108;
        const pw = 8 + Math.random() * 20;
        const ph = 6 + Math.random() * 15;
        const isLighter = Math.random() > 0.5;
        ctx.fillStyle = isLighter ? 'rgba(45,50,60,0.25)' : 'rgba(12,15,18,0.3)';
        ctx.fillRect(px, py, pw, ph);
        // Patch border
        ctx.strokeStyle = isLighter ? 'rgba(55,60,70,0.2)' : 'rgba(20,25,30,0.2)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px, py, pw, ph);
      }
    }

    // Subtle surface height variation suggestion (for normal map baking)
    // Darker areas = lower, lighter = higher
    for (let i = 0; i < 50; i++) {
      const cx = Math.random() * 128;
      const cy = Math.random() * 128;
      const radius = 8 + Math.random() * 16;
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      const isBump = Math.random() > 0.5;
      gradient.addColorStop(0, isBump ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }

  } else if (type === 'road_line_yellow') {
    // Yellow road line with paint texture - worn, slightly rough edges
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);

    // Base yellow paint
    const yellowBase = '#e8b400';
    ctx.fillStyle = yellowBase;
    ctx.fillRect(10, 10, 108, 108);

    // Paint texture - aggregate in paint
    for (let i = 0; i < 300; i++) {
      const v = 180 + Math.floor(Math.random() * 60);
      const variation = Math.random();
      ctx.fillStyle = variation > 0.95
        ? `rgba(255,255,200,${0.3 + Math.random() * 0.3})` // reflective glass beads
        : `rgb(${v},${Math.max(0, v - 40)},${Math.max(0, v - 120)})`;
      ctx.fillRect(10 + Math.random() * 108, 10 + Math.random() * 108, 1, 1);
    }

    // Wear marks - tire erosion
    ctx.strokeStyle = 'rgba(20,25,30,0.25)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const y = 25 + i * 35 + Math.random() * 10;
      ctx.beginPath();
      ctx.moveTo(15, y);
      for (let x = 15; x <= 113; x += 6) {
        ctx.lineTo(x, y + Math.sin(x * 0.2) * 1.2 + (Math.random() - 0.5) * 1);
      }
      ctx.stroke();
    }

    // Edge wear - paint chipping at edges
    ctx.strokeStyle = 'rgba(26,31,38,0.4)';
    ctx.lineWidth = 1;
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

    // Fading - subtle vertical gradient
    const fadeGrad = ctx.createLinearGradient(0, 10, 0, 118);
    fadeGrad.addColorStop(0, 'rgba(255,255,255,0)');
    fadeGrad.addColorStop(0.5, 'rgba(255,255,255,0.02)');
    fadeGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = fadeGrad;
    ctx.fillRect(10, 10, 108, 108);

  } else if (type === 'road_line_white') {
    // White road line with paint texture
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);

    // Base white paint
    ctx.fillStyle = '#e8eef4';
    ctx.fillRect(10, 10, 108, 108);

    // Paint texture - aggregate and glass beads
    for (let i = 0; i < 400; i++) {
      const variation = Math.random();
      ctx.fillStyle = variation > 0.93
        ? `rgba(255,255,255,${0.4 + Math.random() * 0.4})` // bright glass beads
        : `rgba(${200 + Math.random() * 55},${200 + Math.random() * 55},${210 + Math.random() * 45},${0.3 + Math.random() * 0.4})`;
      ctx.fillRect(10 + Math.random() * 108, 10 + Math.random() * 108, 1, 1);
    }

    // Wear marks
    ctx.strokeStyle = 'rgba(20,25,30,0.2)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const y = 25 + i * 35 + Math.random() * 10;
      ctx.beginPath();
      ctx.moveTo(15, y);
      for (let x = 15; x <= 113; x += 6) {
        ctx.lineTo(x, y + Math.sin(x * 0.2) * 1.2 + (Math.random() - 0.5) * 1);
      }
      ctx.stroke();
    }

    // Edge wear
    ctx.strokeStyle = 'rgba(26,31,38,0.35)';
    ctx.lineWidth = 1;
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

    // Tire rubber deposits - dark streaks
    ctx.strokeStyle = 'rgba(10,12,15,0.15)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 2; i++) {
      const y = 30 + i * 45 + Math.random() * 15;
      ctx.beginPath();
      ctx.moveTo(20, y);
      for (let x = 20; x <= 108; x += 10) {
        ctx.lineTo(x, y + (Math.random() - 0.5) * 2);
      }
      ctx.stroke();
    }

    // Fading
    const fadeGrad = ctx.createLinearGradient(0, 10, 0, 118);
    fadeGrad.addColorStop(0, 'rgba(0,0,0,0)');
    fadeGrad.addColorStop(0.5, 'rgba(0,0,0,0.03)');
    fadeGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fadeGrad;
    ctx.fillRect(10, 10, 108, 108);

    // Subtle height variation for normal map
    for (let i = 0; i < 20; i++) {
      const cx = 10 + Math.random() * 108;
      const cy = 10 + Math.random() * 108;
      const radius = 4 + Math.random() * 8;
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      gradient.addColorStop(0, 'rgba(255,255,255,0.02)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }

  } else if (type === 'traffic_light') {
    // Traffic light texture - vertical signal housing
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);

    // Housing background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(44, 4, 40, 120);

    // Three signal lenses
    const signals = [
      { y: 14, color: '#ef4444', glow: '#fecaca' },   // Red
      { y: 64, color: '#facc15', glow: '#fef08a' },   // Yellow
      { y: 114, color: '#22c55e', glow: '#bbf7d0' }   // Green
    ];

    for (const s of signals) {
      // Lens housing
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(64, s.y, 16, 0, Math.PI * 2);
      ctx.fill();

      // Lens glass
      const grad = ctx.createRadialGradient(64, s.y, 0, 64, s.y, 14);
      grad.addColorStop(0, s.glow);
      grad.addColorStop(0.5, s.color);
      grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(64, s.y, 12, 0, Math.PI * 2);
      ctx.fill();

      // Lens reflection
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.beginPath();
      ctx.arc(58, s.y - 4, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Housing bolts
    ctx.fillStyle = '#334155';
    for (const bx of [48, 80]) {
      for (const by of [8, 120]) {
        ctx.beginPath();
        ctx.arc(bx, by, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Visor hoods
    ctx.fillStyle = '#0f172a';
    for (const s of signals) {
      ctx.fillRect(44, s.y - 18, 40, 6);
    }

  } else if (type === 'stop_sign') {
    // Stop sign texture - octagonal red sign with white text
    ctx.fillStyle = '#1a1f26';
    ctx.fillRect(0, 0, 128, 128);

    // Octagon shape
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

    // White border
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

    // Inner white border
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

    // "STOP" text
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', cx, cy + 2);

    // Text stroke for readability
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    ctx.strokeText('STOP', cx, cy + 2);

    // Mounting bolt holes
    ctx.fillStyle = '#1e293b';
    for (const bx of [30, 98]) {
      for (const by of [30, 98]) {
        ctx.beginPath();
        ctx.arc(bx, by, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Reflective strips on edges
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 - Math.PI / 8;
      const x1 = cx + Math.cos(angle) * (r - 4);
      const y1 = cy + Math.sin(angle) * (r - 4);
      const x2 = cx + Math.cos(angle) * (r - 10);
      const y2 = cy + Math.sin(angle) * (r - 10);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x1, y2);
      ctx.closePath();
      ctx.fill();
    }

  } else if (type === 'sidewalk') {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, 61, 61);
    ctx.strokeRect(65.5, 1.5, 61, 61);
    ctx.strokeRect(1.5, 65.5, 61, 61);
    ctx.strokeRect(65.5, 65.5, 61, 61);
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(230,235,240,0.12)' : 'rgba(15,23,42,0.1)';
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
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
    ctx.lineWidth = 2;
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.moveTo(0, i * 16);
      ctx.bezierCurveTo(42, i * 16 + 12, 86, i * 16 - 10, 128, i * 16 + 6);
      ctx.stroke();
    }
  } else if (type === 'granite') {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 128, 128);
    const specks = ['#f8fafc', '#94a3b8', '#38bdf8', '#0f172a'];
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = specks[i % specks.length];
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
  } else if (type === 'concrete') {
    ctx.fillStyle = '#8a9ab0';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 800; i++) {
      const v = 120 + Math.floor(Math.random() * 40);
      ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 1, 1);
    }
    for (let i = 0; i < 60; i++) {
      const v = 100 + Math.floor(Math.random() * 30);
      const size = 2 + Math.floor(Math.random() * 2);
      ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
      ctx.fillRect(Math.random() * 128, Math.random() * 128, size, size);
    }
    ctx.fillStyle = 'rgba(15, 23, 42, 0.18)';
    ctx.fillRect(0, 62, 128, 2);
    ctx.fillRect(62, 0, 2, 128);
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = `rgba(${80 + Math.random() * 30},${70 + Math.random() * 25},${60 + Math.random() * 20},0.08)`;
      const x = Math.random() * 128;
      const y = Math.random() * 128;
      const w = 8 + Math.random() * 20;
      const h = 4 + Math.random() * 12;
      ctx.fillRect(x, y, w, h);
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
    for (let y = 0; y < 128; y += 2) {
      ctx.fillStyle = y % 4 === 0 ? 'rgba(255,255,255,0.45)' : 'rgba(71,85,105,0.25)';
      ctx.fillRect(0, y, 128, 1);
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
    ctx.lineWidth = 2;
    for (let y = 8; y < 128; y += 16) {
      ctx.beginPath();
      for (let x = 0; x <= 128; x += 16) {
        ctx.lineTo(x, y + Math.sin((x / 128) * Math.PI * 4) * 3);
      }
      ctx.stroke();
    }
  } else if (type === 'sand') {
    ctx.fillStyle = '#d99b52';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 950; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(180, 105, 42, 0.25)' : 'rgba(253, 230, 138, 0.22)';
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 3, 2);
    }
    ctx.strokeStyle = 'rgba(146, 64, 14, 0.18)';
    ctx.lineWidth = 2;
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
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 1100; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.12)';
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
    }
  } else if (type === 'grass') {
    ctx.fillStyle = '#60a152';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 650; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#539146' : '#71b362';
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 4);
    }
  } else if (type === 'siding') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
    for (let y = 0; y < 128; y += 16) ctx.fillRect(0, y, 128, 3);
  } else if (type === 'shingles') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(0,0,0,0.26)';
    ctx.lineWidth = 2;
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
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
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
    bumpScale: opts.bumpScale ?? (defaultBumpScales[opts.texType] || 0),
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

export function getPerfStats() {
  const r = renderer ? renderer.info.render : { calls: 0, triangles: 0 };
  const m = renderer ? renderer.info.memory : { geometries: 0, textures: 0 };
  const programs = renderer && renderer.info.programs ? renderer.info.programs.length : 0;
  const stream = typeof streamStats === 'function' ? streamStats() : null;
  return {
    calls: r.calls || 0,
    triangles: r.triangles || 0,
    geometries: m.geometries || 0,
    textures: m.textures || 0,
    programs,
    registeredMaterials: registeredMaterials.length,
    highDetailObjects: highDetailObjects.length,
    worldBoxes: worldBoxes.length,
    npcs: npcs.length,
    vehicles: vehicles.length,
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
  const usePhysical = opts.clearcoat !== undefined || opts.isCarMetal;
  const defaultRoughness = opts.roughness ?? (opts.isCarMetal ? 0.35 : (opts.metalness > 0.4 ? 0.45 : 0.72));
  const emissiveVal = opts.emissive ?? 0x000000;
  const defaultEmissiveIntensity = opts.emissiveIntensity ?? (emissiveVal ? 2.5 : 0);

  const params = {
    color: hex,
    flatShading: opts.flatShading ?? true,
    roughness: defaultRoughness,
    metalness: opts.metalness ?? (opts.isCarMetal ? 0.75 : 0.06),
    emissive: emissiveVal,
    emissiveIntensity: defaultEmissiveIntensity,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    envMapIntensity: opts.envMapIntensity ?? (opts.isCarMetal ? 2.0 : (opts.metalness > 0.4 ? 1.5 : 0.85))
  };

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

  if (opts.texType !== 'water') {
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

function tierTexture(texType, repeatX, repeatY, anisotropy) {
  repeatX = quantizeRepeat(repeatX);
  repeatY = quantizeRepeat(repeatY);
  const key = texType + '|' + repeatX + '|' + repeatY;
  let tex = tierTexCache.get(key);
  if (!tex) {
    const baseTex = procTextures[texType];
    if (!baseTex) return null;
    tex = baseTex.clone();
    tex.needsUpdate = true;
    tex.repeat.set(repeatX, repeatY);
    tierTexCache.set(key, tex);
  }
  if (tex.anisotropy !== anisotropy) {
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
  }
  return tex;
}

export function applyGraphicsTier(tier) {
  gameState.settings.graphics = tier;
  pruneGraphicsRegistries();

  const useTextures = tier === 'medium' || tier === 'high';
  const isHigh = tier === 'high';
  const maxAniso = renderer ? Math.min(4, renderer.capabilities.getMaxAnisotropy()) : 1;
  const targetAniso = isHigh ? maxAniso : 1;

  for (let i = registeredMaterials.length - 1; i >= 0; i--) {
    const entry = registeredMaterials[i];
    const mat = entry.mat;
    if (!mat) { registeredMaterials.splice(i, 1); continue; }

    const wantMap = useTextures && PROC_TEXTURE_TYPES.includes(entry.texType)
      ? tierTexture(entry.texType, entry.repeatX, entry.repeatY, targetAniso)
      : null;
    const wantBump = isHigh && entry.bumpScale > 0 ? wantMap : null;
    const wantFlat = entry.keepSmooth ? false : true;

    let changed = false;
    if (mat.map !== wantMap) { mat.map = wantMap; changed = true; }
    if (mat.bumpMap !== wantBump) {
      mat.bumpMap = wantBump;
      mat.bumpScale = wantBump ? entry.bumpScale : 0;
      changed = true;
    }
    if (mat.flatShading !== wantFlat) { mat.flatShading = wantFlat; changed = true; }
    if (wantMap && entry.texType === 'water') animatedWaterTex = wantMap;
    if (changed) mat.needsUpdate = true;
  }

  const wantGlassClearcoat = isHigh ? 1.0 : 0.0;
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
      const targetSize = isHigh ? 2048 : 1024;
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

export async function initEngine({ canvas: providedCanvas } = {}) {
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
  renderer = new THREE.WebGLRenderer({
    canvas: el,
    antialias: PIXEL_RENDER_SCALE >= 1.0,
    powerPreference: 'high-performance',
    stencil: false
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35) * PIXEL_RENDER_SCALE);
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

  if (!contextHandlersBound) {
    contextHandlersBound = true;
    el.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); }, false);
    el.addEventListener('webglcontextrestored', () => {
      lastShadowKey = '';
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

  lastShadowKey = '';
  updateSunPosition(null);

  return { scene, camera, renderer, worldRoot };
}
