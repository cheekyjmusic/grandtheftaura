import * as THREE from 'three';
import { levelData } from './levelData.js';
import {
  initEngine, scene, camera, renderer, skyGroup, applyGraphicsTier, resizeRenderer,
  animatedWaterTex, updateSunLensFlare, updateWorldWobble,
  sunLight, hemiLight, uLight, fxFlashLight, AT
} from './engine.js';
import { preloadBoundAudio, preloadRegisteredTextures } from './assets.js';
import { sfx } from './audio.js';
import { gameState, hooks, player, sewerLights, biomeAt } from './state.js';
import { buildWorld } from './world.js';
import { initGrass, updateGrass } from './grass.js';
import { buildSewerRats, prewarmWildlife } from './npcs.js';
import { syncEquippedMeshes, applyLevelParams } from './player.js';
import { initInput } from './input.js';
import { initUI, updateHUD, renderMapCanvas, captureSatelliteSnapshot } from './ui.js';
import { initMultiplayer, multiplayer, sendMultiplayerState, updateRemotePlayers, updateRemoteWorld } from './multiplayer.js';
import { warmMuzzleRig } from './items.js';
import { updateFoliage } from './worldObjects/foliage.js';
import { initMobileControls } from './mobile.js';
import { buildGuatemalanFestival, updateGuatemalanFestival } from './guatemala.js';
import { buildCityTraffic, updateCityTraffic } from './traffic.js';
import { initAircraft, updateAircraft, isAircraftFlying } from './aircraft.js';
import { installDetailCull, updateDetailCull, sceneAddCount } from './perfCull.js';
import { prewarmLods } from './worldStream.js';
import {
  makeSkyEnvironment, applySurfacePBRDetail, upgradeSceneFog, tuneBaseLighting, updateHeightFog
} from './worldObjects/shell.js';
// Version-matched addons via the import map pinned to three@0.170.0 in index.html.
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

let lastTime = performance.now();
let minimapTimer = 0;
let minimapCanvas = null;
let windowFocused = true;

// --- Graphics overlay state --------------------------------------------------
let composer = null;
let bloomPass = null;
let skyEnv = null;
let envTimer = 0;
let envReady = false;
const envLast = new THREE.Color();
let pbrTimer = 0;
let pbrLastAdds = -1;
// On foot / in a car nothing past ~fog-out distance is visible; the engine default of 1150 only
// matters from the air. Cutting the far plane drops hundreds of draw calls in the big city views.
const FAR_GROUND = 760;
const _sizeV = new THREE.Vector2();
const _sunDir = new THREE.Vector3();

function configureRendererAndLighting() {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (sunLight) sunLight.castShadow = true;
  // Ambient ~0.12, cool-sky / warm-bounce hemisphere, shadow acne bias fix,
  // FogExp2 (idempotent — keeps the engine's existing FogExp2 if present).
  tuneBaseLighting(scene, sunLight, hemiLight);
  upgradeSceneFog(scene);
}

/** Keep sewer + utility lights permanently visible at intensity 0 above ground
 *  so the light count never changes (no shader recompiles on sewer entry). */
function stabilizeUtilityLights() {
  for (const l of sewerLights) {
    if (l.userData.baseIntensity === undefined) l.userData.baseIntensity = l.intensity;
    l.visible = true;
    l.intensity = 0;
  }
  if (uLight) {
    if (uLight.userData.baseIntensity === undefined) uLight.userData.baseIntensity = uLight.intensity;
    uLight.visible = true;
    uLight.intensity = 0;
  }
  // Explosion flash + muzzle flash lights are resident too (created now, BEFORE the
  // shader pre-warm) so the first crash / first shot never changes the light count.
  if (fxFlashLight) { fxFlashLight.visible = true; fxFlashLight.intensity = 0; }
  warmMuzzleRig();
}

function initComposer() {
  try {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    // UnrealBloomPass(resolution, strength, radius, threshold)
    // Higher threshold (0.92) prevents road lines & mid-bright surfaces from blooming
    // Slightly lower strength for more natural PS3-era glow
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.28, 0.5, 0.92);
    composer.addPass(bloomPass);

    // Subtle vignette in linear space before OutputPass tone mapping / sRGB conversion
    // Also sanitizes NaN/Inf and clamps extreme HDR radiance so UnrealBloomPass never
    // downsamples corrupted pixels across the screen.
    const vignetteShader = {
      uniforms: {
        tDiffuse: { value: null },
        intensity: { value: 0.18 },
        smoothness: { value: 0.45 }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float intensity;
        uniform float smoothness;
        varying vec2 vUv;
        void main() {
          vec4 tex = texture2D(tDiffuse, vUv);
          vec3 c = tex.rgb;
          if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
          c = clamp(c, vec3(0.0), vec3(10.0));
          vec2 center = vUv - 0.5;
          float dist = length(center * 2.0);
          float falloff = pow(max(smoothstep(0.5, 1.0, dist), 1e-5), smoothness);
          float vignette = falloff * intensity;
          c = mix(c, c * 0.3, vignette);
          gl_FragColor = vec4(c, tex.a);
        }
      `
    };
    const vignettePass = new ShaderPass(vignetteShader);
    composer.addPass(vignettePass);

    // UnrealBloomPass(resolution, strength, radius, threshold)
    // Higher threshold (0.92) prevents road lines & mid-bright surfaces from blooming
    // Slightly lower strength for more natural PS3-era glow
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.28, 0.5, 0.92);
    composer.addPass(bloomPass);

    // OutputPass applies the renderer's tone mapping + sRGB conversion as the final pass,
    // so the composer path and the direct-render fallback look identical.
    composer.addPass(new OutputPass());

    syncComposerSize();
  } catch (e) {
    console.warn('[boot] Bloom post-processing unavailable; using direct render.', e);
    composer = null;
    bloomPass = null;
  }
}

/** Cheap per-frame guard: keeps the composer in sync with renderer size / pixel
 *  ratio even when graphics tiers change it outside the window resize event. */
function syncComposerSize() {
  if (!composer) return;
  renderer.getSize(_sizeV);
  const pr = renderer.getPixelRatio();
  if (composer._w !== _sizeV.x || composer._h !== _sizeV.y || composer._pr !== pr) {
    composer._w = _sizeV.x;
    composer._h = _sizeV.y;
    composer._pr = pr;
    composer.setPixelRatio(pr);
    composer.setSize(_sizeV.x, _sizeV.y);
  }
}

function updateSunDirection() {
  if (sunLight && sunLight.target) {
    _sunDir.subVectors(sunLight.position, sunLight.target.position);
  } else {
    _sunDir.set(0, 0, 0);
  }
  if (_sunDir.lengthSq() < 1e-6) _sunDir.set(78, 130, 52);
  _sunDir.normalize();
}

/** Throttled (2.5s) environment + fog maintenance. NEVER per-frame PMREM work.
 *  Regenerates the sky env-map only when the horizon colour shifts materially;
 *  gently matches city fog to the sky horizon (biome/sewer fog left untouched). */
function updateEnvironment(dt) {
  envTimer += dt;
  if (envTimer < 2.5) return;
  envTimer = 0;
  if (AT.on) return; // underground: sewer atmosphere owns fog & lighting
  const bg = (scene.background && scene.background.isColor) ? scene.background : AT.bg;
  if (!bg || !bg.isColor) return;
  if (skyEnv) {
    const drift = Math.abs(bg.r - envLast.r) + Math.abs(bg.g - envLast.g) + Math.abs(bg.b - envLast.b);
    if (!envReady || drift > 0.05) {
      envLast.copy(bg);
      envReady = true;
      updateSunDirection();
      skyEnv.refresh({
        horizon: bg,
        sunDir: _sunDir,
        sunTint: sunLight ? sunLight.color : undefined,
        sunStrength: sunLight?.intensity || 1.45
      });
    }
  }
  if (scene.fog && biomeAt(player.x, player.z) === 'city') {
    scene.fog.color.lerp(bg, 0.25);
  }
}

function animate(now) {
  requestAnimationFrame(animate);
  if (document.hidden) {
    lastTime = now;
    return;
  }
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const elapsed = now * 0.001;
  hooks.syncMobileControls?.();
  updateFoliage(dt);   // single wind clock (also stops foliage.js's private rAF loop)
  if (animatedWaterTex) {
    animatedWaterTex.offset.x = (elapsed * 0.08) % 1;
    animatedWaterTex.offset.y = (elapsed * 0.05) % 1;
  }
  if (gameState.screen === 'start') {
    const ang = elapsed * 0.16;
    camera.position.set(Math.cos(ang) * 76, 36 + Math.sin(elapsed * 0.4) * 3, Math.sin(ang) * 76 - 24);
    camera.lookAt(0, 6, -32);
    updateEnvironment(dt);
  } else if (gameState.screen === 'playing' && (windowFocused || multiplayer.mode !== 'single')) {
    updateAircraft(dt, elapsed);
    updateCityTraffic(dt);
    updateGuatemalanFestival(dt, elapsed);
    updateRemoteWorld(dt, elapsed);
    minimapTimer += dt;
    if (minimapTimer >= 0.05) {
      minimapTimer = 0;
      if (!minimapCanvas || !minimapCanvas.isConnected) {
        minimapCanvas = document.getElementById('minimap-canvas');
      }
      if (minimapCanvas) {
        renderMapCanvas(minimapCanvas, true);
      }
    }
    updateRemotePlayers(dt);
    sendMultiplayerState(performance.now());
    updateEnvironment(dt);
    // Uniform-only PBR pass for materials created by lazy streaming. No map
    // attachment here (allowMaps=false), so it can never recompile a shader.
    // The pass walks every object in the scene (tens of ms on a big map), so it only runs when
    // something was actually added since the last pass.
    pbrTimer += dt;
    if (pbrTimer >= 4.0) {
      pbrTimer = 0;
      const adds = sceneAddCount();
      if (adds !== pbrLastAdds) {
        pbrLastAdds = adds;
        applySurfacePBRDetail(scene, { allowMaps: false });
      }
    }
  }
  sfx.updateMusic();
  skyGroup.position.copy(camera.position);
  if (skyGroup.children[2]?.isInstancedMesh) {
    skyGroup.children[2].rotation.y += dt * 0.0025;
  } else {
    for (let i = 2; i < skyGroup.children.length; i++) {
      const cloud = skyGroup.children[i];
      cloud.position.x += dt * 0.3;
      if (cloud.position.x > 260) cloud.position.x = -260;
    }
  }
  updateGrass(elapsed);
  updateSunLensFlare();
  if (!isAircraftFlying() && camera.far > FAR_GROUND) {
    camera.far = FAR_GROUND;
    camera.updateProjectionMatrix();
  }
  updateWorldWobble(elapsed, 1.0);
  updateDetailCull(camera);

  // Height-based fog for atmospheric depth (negligible cost)
  if (scene.fog && scene.fog.isFogExp2) {
    updateHeightFog(camera, scene.fog, { baseDensity: 0.0042 });
  }

  const useComposer = Boolean(composer) && gameState.settings?.graphics !== 'low';
  if (useComposer) {
    syncComposerSize();
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

async function updateLoadingProgress(percent, status) {
  const progress = document.getElementById('loading-progress');
  const percentLabel = document.getElementById('loading-percent');
  const statusLabel = document.getElementById('loading-status');
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  if (progress) progress.style.width = `${value}%`;
  if (percentLabel) percentLabel.textContent = `${value}%`;
  if (statusLabel) statusLabel.textContent = status;
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

async function boot() {
  const loadingStarted = performance.now();
  const loadingScreen = document.getElementById('loading-screen');
  await updateLoadingProgress(5, 'Initializing graphics');
  // Canvas signs/textures are baked once at build time. Wait (bounded) for the web fonts WITH the
  // accented/symbol glyphs the signs use, otherwise fallback glyphs get baked in permanently.
  try {
    if (document.fonts && typeof document.fonts.load === 'function') {
      const sample = 'ÁÉÍÓÚÑ¡¿•–—°·';
      const loads = ['700 16px "Chakra Petch"', '600 16px "Chakra Petch"', '700 16px "Archivo Narrow"']
        .map((f) => document.fonts.load(f, sample));
      let timeoutId;
      await Promise.race([
        Promise.all(loads).then(() => document.fonts.ready),
        new Promise((r) => { timeoutId = setTimeout(r, 2500); })
      ]).finally(() => clearTimeout(timeoutId));
    }
  } catch (e) { /* offline / blocked fonts: proceed with fallbacks */ }
  await initEngine();
  installDetailCull(renderer);
  configureRendererAndLighting();
  await updateLoadingProgress(18, 'Loading game data');
  applyLevelParams(levelData);
  preloadRegisteredTextures(levelData);
  preloadBoundAudio(levelData);
  await updateLoadingProgress(30, 'Building Sunnyvale');
  buildWorld(levelData, {
    register: true,
    afterStatic: () => applyGraphicsTier(gameState.settings?.graphics || 'medium')
  });
  initGrass();
  await updateLoadingProgress(72, 'Sunnyvale built');
  buildGuatemalanFestival();
  buildCityTraffic();
  initAircraft();
  buildSewerRats();
  prewarmWildlife();
  await updateLoadingProgress(84, 'Preparing game systems');
  syncEquippedMeshes();
  initUI();
  initMultiplayer();
  initMobileControls();
  initInput();
  updateHUD();

  // --- Graphics & lighting overlay (Part 2) --------------------------------
  // Re-assert after buildWorld's applyGraphicsTier so shadow type,
  // bias and light balance survive any tier-driven renderer reconfiguration.
  configureRendererAndLighting();
  stabilizeUtilityLights();
  await updateLoadingProgress(90, 'Baking sky reflections');
  skyEnv = makeSkyEnvironment(renderer, scene);
  scene.environmentIntensity = 0.45;
  {
    const bg0 = (AT && AT.bg && AT.bg.isColor) ? AT.bg : new THREE.Color(0x1a3680);
    updateSunDirection();
    skyEnv.refresh({
      horizon: bg0,
      sunDir: _sunDir,
      sunTint: sunLight ? sunLight.color : undefined,
      sunStrength: sunLight?.intensity || 1.45
    });
    envLast.copy(bg0);
    envReady = true;
    if (scene.fog) scene.fog.color.lerp(bg0, 0.5);
  }
  // Boot-only PBR pass: roughness noise maps attach here, BEFORE prewarm, so
  // every resulting shader permutation is compiled under the loading screen.
  applySurfacePBRDetail(scene, { allowMaps: true });
  initComposer();

  // --- Boot pre-warm (Part 1): compile every shader + upload every texture
  // while the loading screen is still up. Visibility is restored exactly.
  await updateLoadingProgress(96, 'Pre-warming shaders');
  try {
    prewarmLods(renderer, scene, camera);
  } catch (e) {
    console.warn('[boot] Shader pre-warm skipped:', e);
  }
  // Bake the satellite map now, under the loading screen. It used to run on the first minimap
  // frame of gameplay: a full-scene render at 2048² plus a synchronous 16 MB GPU read-back.
  await updateLoadingProgress(98, 'Surveying the map');
  try { captureSatelliteSnapshot(); } catch (e) { console.warn('[boot] Map snapshot skipped:', e); }

  window.addEventListener('blur', () => {
    windowFocused = false;
  });
  window.addEventListener('focus', () => {
    windowFocused = true;
    lastTime = performance.now();
  });
  document.addEventListener('visibilitychange', () => {
    lastTime = performance.now();
    if (document.hidden && sfx.ctx && sfx.ctx.state === 'running') sfx.ctx.suspend().catch(() => {});
    else if (!document.hidden && sfx.ctx && gameState.screen === 'playing') sfx.ctx.resume().catch(() => {});
  });
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    resizeRenderer();
    if (gameState.settings?.graphics !== 'low') syncComposerSize();
  });
  window.addEventListener('pagehide', () => {
    composer?.dispose?.();
    skyEnv?.dispose?.();
  });
  requestAnimationFrame(animate);
  const minimumLoadingTime = 500;
  const remainingLoadingTime = minimumLoadingTime - (performance.now() - loadingStarted);
  if (remainingLoadingTime > 0) {
    await new Promise((resolve) => setTimeout(resolve, remainingLoadingTime));
  }
  await updateLoadingProgress(100, 'Ready');
  if (loadingScreen) loadingScreen.classList.add('is-hidden');
}

boot().catch((err) => {
  console.error(err);
  const loadingScreen = document.getElementById('loading-screen');
  if (loadingScreen) loadingScreen.classList.add('is-hidden');
  const banner = document.getElementById('error-banner');
  if (banner) {
    banner.textContent = `Initialization error: ${err.message}. Please refresh to retry.`;
    banner.style.display = 'block';
  }
});
