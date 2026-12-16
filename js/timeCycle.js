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
import {
  scene, skyGroup, skyShaderMaterial, sunDisc,
  SUN_OFFSET, sunLight, hemiLight, rimLight,
  realWindowGlassMat, invalidateShadows, AT, renderer
} from './engine.js';
import { gameState, hooks } from './state.js';
import { weatherUniforms } from './weather.js';

export const timeUniforms = {
  uTimeOfDay:   { value: 15.5 }, // 0..24 hours (starts mid-afternoon)
  uSunElev:     { value: 0.45 }, // -1..1 normalized sun height
  uDayFactor:   { value: 1.0 },  // 0 = full night, 1 = full day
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
  sunIntensity:  2.2,
  hemiIntensity: 0.48,
  rimIntensity:  0.65
};

const cycle = {
  initialized: false,
  hours: 15.5,                   // Current time in 0..24 hours
  defaultTimeScale: 24 / 960,    // 1 full 24h cycle = 16 real minutes (960s)
  timeScale: 24 / 960,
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
    // Deep night. Previously hemiSky 0x1e293b @0.30 (~0.005 linear) and a 0.34 moon: effectively black.
    // Now a readable, cool moonlit baseline: ambient fill + a clear moon key, still clearly "night".
    elev: -0.35,
    top: 0x0a1330, hor: 0x1a2a4d, haze: 0x25365a, bg: 0x16233f,
    sunCol: 0x9db6ff, sunInt: 1.05, hemiSky: 0x4a5f92, hemiGnd: 0x1a2234, hemiInt: 1.00, rim: 0.40
  },
  {
    elev: -0.06,
    top: 0x1a2750, hor: 0x9a3412, haze: 0xd97706, bg: 0x5a2f35,
    sunCol: 0xfb923c, sunInt: 0.90, hemiSky: 0x6577a0, hemiGnd: 0x262a40, hemiInt: 0.66, rim: 0.32
  },
  {
    elev: 0.04,
    top: 0x172b63, hor: 0xea580c, haze: 0xfbbf24, bg: 0xb86b43,
    sunCol: 0xfdba74, sunInt: 1.45, hemiSky: 0xfed7aa, hemiGnd: 0x2d3a3a, hemiInt: 0.42, rim: 0.55
  },
  {
    elev: 0.26,
    top: 0x1a3680, hor: 0xf57c1a, haze: 0xfde68a, bg: 0xd6a374,
    sunCol: 0xffdfb3, sunInt: 2.20, hemiSky: 0xffe8cc, hemiGnd: 0x3a5a4a, hemiInt: 0.48, rim: 0.65
  },
  {
    elev: 0.72,
    top: 0x1d4ed8, hor: 0x60a5fa, haze: 0xdbeafe, bg: 0x93c5fd,
    sunCol: 0xfff8eb, sunInt: 2.55, hemiSky: 0xe0f2fe, hemiGnd: 0x476b56, hemiInt: 0.56, rim: 0.45
  }
];

const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _sunDir = new THREE.Vector3();
const _moonDir = new THREE.Vector3();
const _sunsetDiscCol = new THREE.Color(0xf97316); // hoisted: was allocated every frame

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
  if (sunLight) {
    sunLight.color.copy(timeUniforms.uSunLightCol.value);
  }

  dayNightBase.sunIntensity = THREE.MathUtils.lerp(k0.sunInt, k1.sunInt, t);
  dayNightBase.hemiIntensity = THREE.MathUtils.lerp(k0.hemiInt, k1.hemiInt, t);
  dayNightBase.rimIntensity = THREE.MathUtils.lerp(k0.rim, k1.rim, t);
}

export function initTimeCycle(options = {}) {
  const hasStartHour = options && Object.prototype.hasOwnProperty.call(options, 'startHour') && Number.isFinite(Number(options.startHour));
  const hasDuration = options && Object.prototype.hasOwnProperty.call(options, 'dayDurationSeconds') && Number.isFinite(Number(options.dayDurationSeconds));
  const startHour = hasStartHour ? Number(options.startHour) : 15.5;
  const dayDurationSeconds = hasDuration ? Number(options.dayDurationSeconds) : 960;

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

  const starMat = new THREE.ShaderMaterial({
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

  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.renderOrder = -2;
  starPoints.frustumCulled = false;
  starPoints.userData.noDetailCull = true;
  skyGroup.add(starPoints);

  // 2. Moon disc + soft atmospheric halo opposite the sun
  const moonDisc = new THREE.Mesh(
    new THREE.CircleGeometry(14, 24),
    new THREE.MeshBasicMaterial({
      color: 0xe2ecff,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false
    })
  );
  moonDisc.renderOrder = -1;
  moonDisc.userData.noDetailCull = true;
  skyGroup.add(moonDisc);

  const moonHalo = new THREE.Mesh(
    new THREE.CircleGeometry(34, 24),
    new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false
    })
  );
  moonHalo.renderOrder = -1;
  moonHalo.userData.noDetailCull = true;
  skyGroup.add(moonHalo);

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
  const nextPaused = hasPaused ? Boolean(options.paused) : cycle.paused;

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
    cycle.hours = (((cycle.hours + dt * cycle.timeScale) % 24) + 24) % 24;
  }

  timeUniforms.uTimeOfDay.value = cycle.hours;

  // Solar angle: 06:00 = sunrise (0 rad), 12:00 = zenith (PI/2), 18:00 = sunset (PI)
  const solarAngle = ((cycle.hours - 6.0) / 24.0) * Math.PI * 2.0;
  const sunElev = Math.sin(solarAngle);
  const horiz = Math.cos(solarAngle);

  // Slight seasonal tilt on Z so shadows sweep diagonally across streets
  const azimTilt = 0.36;
  _sunDir.set(
    horiz * Math.cos(azimTilt),
    sunElev,
    horiz * Math.sin(azimTilt) + 0.24 * Math.cos(solarAngle * 0.5)
  ).normalize();

  _moonDir.copy(_sunDir).negate();

  timeUniforms.uSunElev.value = sunElev;
  const dayFactor = THREE.MathUtils.smoothstep(sunElev, -0.10, 0.14);
  const nightFactor = 1.0 - dayFactor;
  const sunsetFactor = Math.exp(-Math.pow((sunElev - 0.01) / 0.11, 2.0));

  timeUniforms.uDayFactor.value = dayFactor;
  timeUniforms.uNightFactor.value = nightFactor;
  timeUniforms.uSunsetFactor.value = sunsetFactor;

  // Drive directional shadow light: follows the sun by day, transitions smoothly to moon at night
  const activeLightDir = sunElev >= -0.04 ? _sunDir : _moonDir;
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
  if (skyShaderMaterial?.uniforms?.sunPosition) {
    skyShaderMaterial.uniforms.sunPosition.value.copy(_sunDir).multiplyScalar(320);
  }

  if (sunDisc) {
    const sunVisible = sunElev > -0.12;
    sunDisc.visible = sunVisible;
    if (sunVisible) {
      sunDisc.position.copy(_sunDir).multiplyScalar(355);
      sunDisc.lookAt(0, 0, 0);
      if (sunDisc.material?.color) {
        sunDisc.material.color.setHex(0xfffae6).lerp(_sunsetDiscCol, sunsetFactor * 0.75);
      }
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
      cycle.moonDisc.lookAt(0, 0, 0);
      cycle.moonDisc.material.opacity = moonVis * 0.92;

      cycle.moonHalo.position.copy(_moonDir).multiplyScalar(354);
      cycle.moonHalo.lookAt(0, 0, 0);
      cycle.moonHalo.material.opacity = moonVis * 0.24;
    }
  }

  // Twinkling stars (dimmed during dusk/dawn and occluded by clouds)
  if (cycle.starMat && cycle.starPoints) {
    if (skyGroup && cycle.starPoints.parent !== skyGroup) skyGroup.add(cycle.starPoints);
    const cloudCover = weatherUniforms?.uCloudCover?.value ?? 0;
    const cloudBlock = 1.0 - THREE.MathUtils.smoothstep(cloudCover, 0.45, 0.88);
    const starAlpha = THREE.MathUtils.smoothstep(sunElev, 0.04, -0.16) * cloudBlock;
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
  if (renderer) renderer.toneMappingExposure = 1.15 + 0.24 * nightFactor;
  scene.environmentIntensity = 0.45 + 0.28 * nightFactor;
  const nightQ = Math.round(nightFactor * 20) / 20;
  if (nightQ !== cycle.lastLampNight) {
    cycle.lastLampNight = nightQ;
    // Late-bound through shared hooks (street.js registers it) to avoid an import cycle.
    hooks.setLampNightGlow?.(nightQ);
  }

  // Subtle warm interior window glow on skyscrapers at night
  if (realWindowGlassMat) {
    const winGlow = THREE.MathUtils.smoothstep(nightFactor, 0.25, 0.85);
    if (winGlow > 0.01) {
      realWindowGlassMat.emissive.setHex(0xfbbf24);
      realWindowGlassMat.emissiveIntensity = winGlow * 0.85;
    } else if (realWindowGlassMat.emissiveIntensity !== 0) {
      realWindowGlassMat.emissiveIntensity = 0;
    }
  }

  // If weather.js isn't running or AT.on is false, apply baseline directly
  if (!AT.on) {
    if (skyShaderMaterial?.uniforms) {
      skyShaderMaterial.uniforms.topColor.value.copy(dayNightBase.skyTop);
      skyShaderMaterial.uniforms.horizonColor.value.copy(dayNightBase.skyHorizon);
      skyShaderMaterial.uniforms.hazeColor.value.copy(dayNightBase.skyHaze);
    }
    if (scene.background?.isColor) {
      scene.background.copy(dayNightBase.bgColor);
    }
    if (scene.fog) {
      scene.fog.color.copy(dayNightBase.bgColor);
    }
    const isHigh = gameState.settings?.graphics === 'high';
    if (sunLight) sunLight.intensity = dayNightBase.sunIntensity * (isHigh ? 1.08 : 0.95);
    if (hemiLight) hemiLight.intensity = dayNightBase.hemiIntensity;
    if (rimLight) rimLight.intensity = isHigh ? dayNightBase.rimIntensity : 0;
  }
}