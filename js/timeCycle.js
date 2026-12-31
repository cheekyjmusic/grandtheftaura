// =============================================================================
// timeCycle.js — Dynamic 24-Hour Day / Night Cycle, Moon & Twinkling Stars
//
// Features:
//   • Continuous 24h solar & lunar orbital arc driving SUN_OFFSET, sunDisc,
//     skyShaderMaterial, directional shadows, and hemisphere ambient fill.
//   • 4-phase atmospheric color grading (Midnight → Dawn/Dusk → Golden Hour → Noon)
//     that composes cleanly with overcast/rain states in weather.js.
//   • Procedural twinkling starfield and glowing moon disc inside skyGroup
//     (automatically occluded by heavy cloud cover).
//   • Nighttime warm interior glow on building window glass (realWindowGlassMat).
// =============================================================================
import * as THREE from 'three';
import { starField } from './gpuAtmosphere.js';
import { airUniforms } from './renderDistance.js';
import {
  scene, skyGroup, sunDisc,
  SUN_OFFSET, sunLight, hemiLight, rimLight,
  realWindowGlassMat, invalidateShadows, AT, renderer
} from './engine.js';
import { gameState, hooks } from './state.js';
import { weatherUniforms } from './weather.js';
import { glassUniforms } from './wallDetail.js';

export const timeUniforms = {
  uTimeOfDay:   { value: 15.5 }, // 0..24 hours (starts mid-afternoon)
  uSunElev:     { value: 0.45 }, // -1..1 normalized sun height
  uDayFactor:   airUniforms.uAirDay,  // 0 = full night, 1 = full day
  uNightFactor: { value: 0.0 },  // 0 = day, 1 = full night
  uSunsetFactor:{ value: 0.0 },  // peaks near horizon crossings
  uSunLightCol: { value: new THREE.Color(0xffdfb3) },
  uSkyAmbient:  { value: new THREE.Color(0xffe8cc) }
};

// Baseline clear-sky colors computed each frame; weather.js blends overcast on top.
export const dayNightBase = {
  skyTop:     new THREE.Color(0x1a3680),
  skyHorizon: new THREE.Color(0xf57c1a),
  skyHaze:    new THREE.Color(0xfde68a),
  bgColor:    new THREE.Color(0xd6a374),
  sunVisibility: 1,
  sunIntensity:  2.2,
  hemiIntensity: 0.48,
  rimIntensity:  0.65
};

const cycle = {
  initialized: false,
  hours: 15.5,                   // Current time in 0..24 hours
  defaultTimeScale: 24 / 960,    // Base daytime pace (12h day ~8 real min)
  timeScale: 24 / 960,
  nightSpeedMultiplier: 3.5,     // Night passes ~3.5x faster (~2.4 real min vs ~8 min)
  paused: false,
  lastShadowSunDir: new THREE.Vector3(),
  starPoints: null,
  lastLampNight: -1,
  lastMinuteKey: -1,
  cachedFormatted: '15:30',
  starMat: null,
  moonDisc: null,
  moonHalo: null
};

// Atmospheric keyframes indexed by solar elevation (-1 to +1)
const SKY_KEYS = [
  {
    // Deep night keeps a cool, readable ambient fill while preserving strong contrast with daylight.
    elev: -0.35,
    top: 0x080f24, hor: 0x283550, haze: 0x394962, bg: 0x33425a,
    sunCol: 0xb1cbff, sunInt: 0.48, hemiSky: 0x7a93bd, hemiGnd: 0x403e51, hemiInt: 0.9, rim: 0.12
  },
  {
    // Blue hour. Keep the ground cooler than the narrow band of warm haze.
    elev: -0.15,
    top: 0x101e43, hor: 0x565681, haze: 0xc78688, bg: 0x625874,
    sunCol: 0xf89b69, sunInt: 0.48, hemiSky: 0x798ec1, hemiGnd: 0x503f50, hemiInt: 0.88, rim: 0.16
  },
  {
    elev: -0.06,
    top: 0x192d5d, hor: 0xaa7180, haze: 0xfba270, bg: 0xa76f7c,
    sunCol: 0xff9257, sunInt: 0.62, hemiSky: 0x8394ca, hemiGnd: 0x694950, hemiInt: 0.84, rim: 0.19
  },
  {
    elev: 0.04,
    top: 0x2e518e, hor: 0xc78b99, haze: 0xffc086, bg: 0xdda493,
    sunCol: 0xffae6d, sunInt: 1.56, hemiSky: 0x98addb, hemiGnd: 0x825748, hemiInt: 0.77, rim: 0.24
  },
  {
    elev: 0.26,
    top: 0x335fa7, hor: 0xa6b6d1, haze: 0xffd6b1, bg: 0xe6c6ac,
    sunCol: 0xffd7a2, sunInt: 2.30, hemiSky: 0xa3c9fa, hemiGnd: 0x986951, hemiInt: 0.74, rim: 0.22
  },
  {
    elev: 0.72,
    top: 0x2659ac, hor: 0x82b9ee, haze: 0xd0e9fc, bg: 0xb3d7f2,
    sunCol: 0xfff5e4, sunInt: 2.55, hemiSky: 0xb2d6ff, hemiGnd: 0x92765a, hemiInt: 0.74, rim: 0.15
  }
];

const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _sunDir = new THREE.Vector3();
const _moonDir = new THREE.Vector3();
const moonlight = new THREE.Color(SKY_KEYS[0].sunCol);
const twilight = -.04;
// Two orthogonal axes give the sun a closed, tilted orbit. In particular
// the moon no longer jumps across the sky when the clock wraps at midnight.
const east = new THREE.Vector3(Math.cos(.36), 0, Math.sin(.36));
const noon = new THREE.Vector3(-east.z * Math.sin(.21), Math.cos(.21), east.x * Math.sin(.21));

function lerpKeyColor(out, hexA, hexB, t) {
  _cA.setHex(hexA);
  _cB.setHex(hexB);
  return out.copy(_cA).lerp(_cB, t);
}

function sampleAtmosphere(elev) {
  let i = 0;
  while (i < SKY_KEYS.length - 2 && elev > SKY_KEYS[i + 1].elev) i++;
  const k0 = SKY_KEYS[i];
  const k1 = SKY_KEYS[i + 1];
  const span = Math.max(1e-4, k1.elev - k0.elev);
  const rawT = THREE.MathUtils.clamp((elev - k0.elev) / span, 0, 1);
  const t = rawT * rawT * (3 - 2 * rawT); // smoothstep

  lerpKeyColor(dayNightBase.skyTop, k0.top, k1.top, t);
  lerpKeyColor(dayNightBase.skyHorizon, k0.hor, k1.hor, t);
  lerpKeyColor(dayNightBase.skyHaze, k0.haze, k1.haze, t);
  lerpKeyColor(dayNightBase.bgColor, k0.bg, k1.bg, t);

  lerpKeyColor(timeUniforms.uSunLightCol.value, k0.sunCol, k1.sunCol, t);
  lerpKeyColor(timeUniforms.uSkyAmbient.value, k0.hemiSky, k1.hemiSky, t);

  if (hemiLight) {
    hemiLight.color.copy(timeUniforms.uSkyAmbient.value);
    lerpKeyColor(hemiLight.groundColor, k0.hemiGnd, k1.hemiGnd, t);
  }
  // Hand the single shadow map to the moon while direct irradiance is
  // zero. Diffuse twilight carries the transition without a second pass.
  const solar = THREE.MathUtils.smoothstep(elev, twilight, .075);
  const lunar = 1 - THREE.MathUtils.smoothstep(elev, -.28, twilight);
  const day = timeUniforms.uDayFactor.value;
  const solarColor = timeUniforms.uSunLightCol.value;
  sunLight.color.copy(moonlight).lerp(solarColor, THREE.MathUtils.smoothstep(elev, -.08, 0));
  dayNightBase.sunVisibility = THREE.MathUtils.smoothstep(_sunDir.y, -.02, .025);
  sunDisc.material.color.copy(solarColor).multiplyScalar(4 + 4 * day);
  sunDisc.material.opacity = dayNightBase.sunVisibility;
  airUniforms.uAirGlow.value.copy(solarColor).multiplyScalar(day);

  // Broad sky fill comes from the side opposite the active key light.
  const counter = 100 * (1 - 2 * day);
  rimLight.position.set(counter * _sunDir.x, 58, counter * _sunDir.z);
  rimLight.color.copy(timeUniforms.uSkyAmbient.value);
  dayNightBase.sunIntensity = THREE.MathUtils.lerp(k0.sunInt, k1.sunInt, t) * solar * 1.18 + SKY_KEYS[0].sunInt * lunar;
  dayNightBase.hemiIntensity = THREE.MathUtils.lerp(k0.hemiInt, k1.hemiInt, t) * .58 + .22 * (1 - solar - lunar);
  dayNightBase.rimIntensity = THREE.MathUtils.lerp(k0.rim, k1.rim, t);
}

export function initTimeCycle(options = {}) {
  const hasStartHour = options && Object.prototype.hasOwnProperty.call(options, 'startHour') && Number.isFinite(Number(options.startHour));
  const hasDuration = options && Object.prototype.hasOwnProperty.call(options, 'dayDurationSeconds') && Number.isFinite(Number(options.dayDurationSeconds));
  const hasNightMult = options && Object.prototype.hasOwnProperty.call(options, 'nightSpeedMultiplier') && Number.isFinite(Number(options.nightSpeedMultiplier));
  const startHour = hasStartHour ? Number(options.startHour) : 15.5;
  const dayDurationSeconds = hasDuration ? Number(options.dayDurationSeconds) : 960;
  const nightSpeedMultiplier = hasNightMult ? Math.max(0.25, Number(options.nightSpeedMultiplier)) : 3.5;

  if (cycle.initialized) {
    if (hasStartHour || options?.reset) {
      cycle.hours = ((startHour % 24) + 24) % 24;
    }
    if (hasDuration && dayDurationSeconds > 0) {
      cycle.defaultTimeScale = 24 / dayDurationSeconds;
      cycle.timeScale = cycle.defaultTimeScale;
    } else if (cycle.timeScale <= 0) {
      cycle.timeScale = cycle.defaultTimeScale;
    }
    if (hasNightMult) {
      cycle.nightSpeedMultiplier = nightSpeedMultiplier;
    }
    cycle.paused = false;
    cycle.lastShadowSunDir.set(0, 0, 0);
    cycle.lastLampNight = -1;
    if (cycle.starPoints && skyGroup && cycle.starPoints.parent !== skyGroup) skyGroup.add(cycle.starPoints);
    if (cycle.moonDisc && skyGroup && cycle.moonDisc.parent !== skyGroup) skyGroup.add(cycle.moonDisc);
    if (cycle.moonHalo && skyGroup && cycle.moonHalo.parent !== skyGroup) skyGroup.add(cycle.moonHalo);
    updateTimeCycle(0, 0);
    return;
  }

  cycle.initialized = true;
  cycle.hours = ((startHour % 24) + 24) % 24;
  cycle.defaultTimeScale = dayDurationSeconds > 0 ? (24 / dayDurationSeconds) : (24 / 960);
  cycle.timeScale = dayDurationSeconds > 0 ? cycle.defaultTimeScale : 0;
  cycle.paused = false;

  // Draw the luminous disc behind other translucent surfaces and clouds.
  sunDisc.renderOrder = -3;
  sunDisc.scale.setScalar(.32);

  // 1. Procedural twinkling starfield inside skyGroup (radius 372 < skyDome 380)
  const isLow = gameState.settings?.graphics === 'low';
  const starCount = isLow ? 450 : 1200;
  const positions = new Float32Array(starCount * 3);
  const sizes = new Float32Array(starCount);
  const phases = new Float32Array(starCount);

  for (let i = 0; i < starCount; i++) {
    // Upper hemisphere + slight margin below horizon
    const u = Math.random();
    const v = Math.random();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(1 - v * 1.08);
    const r = 372;
    positions[i * 3 + 0] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    sizes[i] = 1.1 + Math.pow(Math.random(), 2.4) * 2.4;
    phases[i] = Math.random() * Math.PI * 2;
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const starPoints = starField(starGeo, {
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uStarAlpha: { value: 0 }
    },
    vertexShader: `
      attribute float aSize;
      attribute float aPhase;
      uniform float uTime;
      uniform float uStarAlpha;
      varying float vTwinkle;
      varying float vElev;
      void main() {
        vElev = normalize(position).y;
        vTwinkle = 0.65 + 0.35 * sin(uTime * 2.4 + aPhase);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uStarAlpha;
      varying float vTwinkle;
      varying float vElev;
      void main() {
        if (uStarAlpha <= 0.005 || vElev <= 0.0) discard;
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        if (d > 0.5) discard;
        float core = smoothstep(0.5, 0.05, d);
        float horFade = smoothstep(0.0, 0.18, vElev);
        gl_FragColor = vec4(0.92, 0.96, 1.0, core * vTwinkle * horFade * uStarAlpha);
      }
    `
  });

  const starMat = starPoints.material;
  starPoints.renderOrder = -2;
  starPoints.frustumCulled = false;
  starPoints.userData.noDetailCull = true;
  skyGroup.add(starPoints);

  // 2. Soft radial moon halo + textured moon disc (assets/images/moon.png) opposite the sun
  // Halo is added before moonDisc so painter's order keeps the moon sharp on top.
  let moonHaloMat;
  if (typeof document !== 'undefined') {
    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = 128;
    haloCanvas.height = 128;
    const haloCtx = haloCanvas.getContext('2d');
    if (haloCtx) {
      const grad = haloCtx.createRadialGradient(64, 64, 18, 64, 64, 64);
      grad.addColorStop(0.0, 'rgba(180, 210, 255, 0.85)');
      grad.addColorStop(0.45, 'rgba(96, 165, 250, 0.28)');
      grad.addColorStop(1.0, 'rgba(96, 165, 250, 0.0)');
      haloCtx.fillStyle = grad;
      haloCtx.fillRect(0, 0, 128, 128);
    }
    const moonHaloTex = new THREE.CanvasTexture(haloCanvas);
    moonHaloTex.colorSpace = THREE.SRGBColorSpace;
    moonHaloMat = new THREE.MeshBasicMaterial({
      map: moonHaloTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
  } else {
    moonHaloMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false
    });
  }

  const moonHalo = new THREE.Mesh(
    new THREE.CircleGeometry(38, 32),
    moonHaloMat
  );
  moonHalo.renderOrder = -1;
  moonHalo.userData.noDetailCull = true;
  skyGroup.add(moonHalo);

  const moonTexture = new THREE.TextureLoader().load('assets/images/moon.png');
  moonTexture.colorSpace = THREE.SRGBColorSpace;
  moonTexture.wrapS = THREE.ClampToEdgeWrapping;
  moonTexture.wrapT = THREE.ClampToEdgeWrapping;
  moonTexture.anisotropy = 4;

  const moonDisc = new THREE.Mesh(
    new THREE.CircleGeometry(18, 32),
    new THREE.MeshBasicMaterial({
      map: moonTexture,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false
    })
  );
  moonDisc.renderOrder = -1;
  moonDisc.userData.noDetailCull = true;
  skyGroup.add(moonDisc);

  cycle.starPoints = starPoints;
  cycle.starMat = starMat;
  cycle.moonDisc = moonDisc;
  cycle.moonHalo = moonHalo;

  // Apply initial solar position immediately
  updateTimeCycle(0, 0);
}

const TIME_PRESETS = {
  dawn: 5.8,
  morning: 8.5,
  noon: 12.0,
  afternoon: 15.5,
  sunset: 18.2,
  dusk: 19.1,
  night: 22.5,
  midnight: 0.0
};

export function setTimeOfDay(hours) {
  cycle.hours = ((Number(hours) || 0) % 24 + 24) % 24;
  cycle.lastShadowSunDir.set(0, 0, 0); // Force immediate shadow update
  cycle.lastLampNight = -1;
  updateTimeCycle(0, 0);
}

export function setTimePreset(preset) {
  const key = String(preset || '').trim().toLowerCase();
  if (key in TIME_PRESETS) setTimeOfDay(TIME_PRESETS[key]);
}

export function setTimeScale(hoursPerSecond, options = {}) {
  const hasPaused = options && Object.prototype.hasOwnProperty.call(options, 'paused');
  const hasNightMult = options && Object.prototype.hasOwnProperty.call(options, 'nightSpeedMultiplier') && Number.isFinite(Number(options.nightSpeedMultiplier));
  const nextPaused = hasPaused ? Boolean(options.paused) : cycle.paused;
  if (hasNightMult) {
    cycle.nightSpeedMultiplier = Math.max(0.25, Number(options.nightSpeedMultiplier));
  }

  if (hoursPerSecond === undefined || hoursPerSecond === null) {
    if (!nextPaused && cycle.timeScale <= 0) {
      cycle.timeScale = cycle.defaultTimeScale;
    }
  } else {
    const parsed = Number(hoursPerSecond);
    if (Number.isFinite(parsed)) {
      cycle.timeScale = Math.max(0, parsed);
    }
  }

  cycle.paused = hasPaused ? nextPaused : (cycle.timeScale <= 0);
}

export function getTimeState() {
  const safeHours = Number.isFinite(cycle.hours) ? (((cycle.hours % 24) + 24) % 24) : 15.5;
  const h = Math.floor(safeHours);
  const m = Math.floor((safeHours - h) * 60);
  const minuteKey = h * 60 + m;
  if (minuteKey !== cycle.lastMinuteKey) {
    cycle.lastMinuteKey = minuteKey;
    cycle.cachedFormatted = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  return {
    hours: safeHours,
    formatted: cycle.cachedFormatted,
    isNight: timeUniforms.uNightFactor.value > 0.5,
    dayFactor: timeUniforms.uDayFactor.value,
    sunElevation: timeUniforms.uSunElev.value,
    paused: cycle.paused
  };
}

export function updateTimeCycle(dt, elapsed = 0) {
  if (!cycle.initialized) initTimeCycle();

  if (!Number.isFinite(cycle.hours)) cycle.hours = 15.5;
  if (!cycle.paused && Number.isFinite(dt) && dt > 0 && Number.isFinite(cycle.timeScale) && cycle.timeScale > 0) {
    // Ramp smoothly from 1x daytime pace to nightSpeedMultiplier below the horizon.
    const preSolarAngle = ((cycle.hours - 6.0) / 24.0) * Math.PI * 2.0;
    const preSunElev = Math.sin(preSolarAngle);
    const nightRamp = 1.0 - THREE.MathUtils.smoothstep(preSunElev, -0.12, 0.04);
    const speedMult = THREE.MathUtils.lerp(1.0, cycle.nightSpeedMultiplier || 1.0, nightRamp);
    const nextHours = cycle.hours + dt * cycle.timeScale * speedMult;
    if (gameState.kingpinRecovery > 0) {
      gameState.kingpinRecovery = Math.max(0, gameState.kingpinRecovery - (nextHours - cycle.hours));
    }
    cycle.hours = nextHours % 24;
    if (nextHours >= 24) hooks.bankMidnight?.();
  }

  timeUniforms.uTimeOfDay.value = cycle.hours;

  // Solar angle: 06:00 = sunrise (0 rad), 12:00 = zenith (PI/2), 18:00 = sunset (PI)
  const solarAngle = ((cycle.hours - 6.0) / 24.0) * Math.PI * 2.0;
  const sunElev = Math.sin(solarAngle);
  const horiz = Math.cos(solarAngle);

  _sunDir.copy(east).multiplyScalar(horiz).addScaledVector(noon, sunElev);

  _moonDir.copy(_sunDir).negate();

  timeUniforms.uSunElev.value = sunElev;
  const dayFactor = THREE.MathUtils.smoothstep(sunElev, -0.10, 0.14);
  const nightFactor = 1.0 - dayFactor;
  const sunsetFactor = Math.exp(-Math.pow((sunElev - 0.01) / 0.11, 2.0));

  timeUniforms.uDayFactor.value = dayFactor;
  timeUniforms.uNightFactor.value = nightFactor;
  timeUniforms.uSunsetFactor.value = sunsetFactor;

  // Drive directional shadow light: follows the sun by day, transitions smoothly to moon at night
  const activeLightDir = sunElev >= twilight ? _sunDir : _moonDir;
  // Clamp minimum light elevation so shadows never stretch infinitely across the map
  const clampedY = Math.max(0.24, activeLightDir.y);
  const hLen = Math.hypot(activeLightDir.x, activeLightDir.z) || 1;
  const hScale = Math.sqrt(Math.max(0.01, 1 - clampedY * clampedY)) / hLen;

  SUN_OFFSET.set(
    activeLightDir.x * hScale * 165,
    clampedY * 165,
    activeLightDir.z * hScale * 165
  );

  // Refresh directional shadow map only when sun/moon angle shifts noticeably
  if (cycle.lastShadowSunDir.distanceToSquared(SUN_OFFSET) > 18.0) {
    cycle.lastShadowSunDir.copy(SUN_OFFSET);
    invalidateShadows();
  }

  // Update sky dome sun scattering vector & visible sun/moon discs
  airUniforms.uAirSun.value.copy(_sunDir);

  if (sunDisc) {
    const sunVisible = _sunDir.y > -.02;
    sunDisc.visible = sunVisible;
    if (sunVisible) {
      sunDisc.position.copy(_sunDir).multiplyScalar(355);
      sunDisc.lookAt(skyGroup.position);
    }
  }

  if (cycle.moonDisc && cycle.moonHalo) {
    if (skyGroup && cycle.moonDisc.parent !== skyGroup) skyGroup.add(cycle.moonDisc);
    if (skyGroup && cycle.moonHalo.parent !== skyGroup) skyGroup.add(cycle.moonHalo);
    const rainInt = weatherUniforms?.uRainIntensity?.value ?? 0;
    const moonVis = THREE.MathUtils.smoothstep(_moonDir.y, -0.05, 0.16) * (1.0 - rainInt * 0.85);
    const moonVisible = moonVis > 0.01;
    cycle.moonDisc.visible = moonVisible;
    cycle.moonHalo.visible = moonVisible;
    if (moonVisible) {
      cycle.moonDisc.position.copy(_moonDir).multiplyScalar(352);
      cycle.moonDisc.lookAt(skyGroup.position);
      cycle.moonDisc.material.opacity = moonVis * 0.96;

      cycle.moonHalo.position.copy(_moonDir).multiplyScalar(354);
      cycle.moonHalo.quaternion.copy(cycle.moonDisc.quaternion);
      cycle.moonHalo.material.opacity = moonVis * 0.24;
    }
  }

  // Twinkling stars (dimmed during dusk/dawn and occluded by clouds)
  if (cycle.starMat && cycle.starPoints) {
    if (skyGroup && cycle.starPoints.parent !== skyGroup) skyGroup.add(cycle.starPoints);
    const cloudCover = weatherUniforms?.uCloudCover?.value ?? 0;
    const cloudBlock = 1.0 - THREE.MathUtils.smoothstep(cloudCover, 0.45, 0.88);
    const starAlpha = (1.0 - THREE.MathUtils.smoothstep(sunElev, -0.16, 0.04)) * cloudBlock;
    const starVisible = starAlpha > 0.01;
    cycle.starPoints.visible = starVisible;
    cycle.starMat.uniforms.uStarAlpha.value = starAlpha;
    if (starVisible) {
      const safeElapsed = Number.isFinite(elapsed) ? elapsed : 0;
      cycle.starMat.uniforms.uTime.value = safeElapsed % 628.3185307179586;
    }
  }

  // Sample clear-sky atmospheric baseline colors & intensities
  sampleAtmosphere(sunElev);

  // Night visibility extras (all free: no new lights, no extra passes).
  //  - exposure eases up so ACES doesn't crush the (now brighter) night ambient
  //  - a little more image-based ambient from the sky environment
  //  - street lamps ramp up and lay down their ground light pools
  if (renderer) renderer.toneMappingExposure = 1.06 + 0.36 * nightFactor + 0.075 * sunsetFactor;
  scene.environmentIntensity = 0.34 + 0.11 * nightFactor;
  const nightQ = Math.round(nightFactor * 20) / 20;
  if (nightQ !== cycle.lastLampNight) {
    cycle.lastLampNight = nightQ;
    // Late-bound through shared hooks (street.js registers it) to avoid an import cycle.
    hooks.setLampNightGlow?.(nightQ);
  }

  // Subtle warm interior window glow on skyscrapers at night
  {
    // Drives the per-window "lit room" glow in the shared glass shader (wallDetail.js).
    glassUniforms.uWdNight.value = THREE.MathUtils.smoothstep(nightFactor, 0.2, 0.8);
  }
  // (uniform emissive removed: the glass shader lights a random ~half of the panes instead)
  if (realWindowGlassMat && realWindowGlassMat.emissiveIntensity !== 0) realWindowGlassMat.emissiveIntensity = 0;

  // Weather modulates this clear-sky baseline after the clock advances.
  if (!AT.on) {
    airUniforms.uAirTop.value.copy(dayNightBase.skyTop);
    airUniforms.uAirHorizon.value.copy(dayNightBase.skyHorizon);
    airUniforms.uAirHaze.value.copy(dayNightBase.skyHaze);
    if (scene.background?.isColor) {
      scene.background.copy(dayNightBase.bgColor);
    }
    if (scene.fog) scene.fog.color.copy(dayNightBase.bgColor);
    airUniforms.uAirColor.value.copy(dayNightBase.bgColor);
    const isHigh = gameState.settings?.graphics === 'high';
    if (sunLight) sunLight.intensity = dayNightBase.sunIntensity * (isHigh ? 1.08 : 0.95);
    if (hemiLight) hemiLight.intensity = dayNightBase.hemiIntensity;
    if (rimLight) rimLight.intensity = isHigh ? dayNightBase.rimIntensity : 0;
  }
}
