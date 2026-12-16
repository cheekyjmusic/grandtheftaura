import './renderDistance.js'; // must evaluate before any material is created (installs the distance-dither shader hook)
import * as THREE from 'three';
import { levelData } from './levelData.js';
import {
  initEngine, scene, camera, renderer, skyGroup, applyGraphicsTier, resizeRenderer, setDynamicResolution, renderScale,
  animatedWaterTex, updateSunLensFlare, updateWorldWobble,
  sunLight, hemiLight, uLight, fxFlashLight, AT, applySmoothShading } from './engine.js';
import { preloadBoundAudio, preloadRegisteredTextures, stepProgressiveTextures } from './assets.js';
import { sfx } from './audio.js';
import { gameState, hooks, player, sewerLights, biomeAt, meteorDrop } from './state.js';
import { buildWorld, buildWorldAsync } from './world.js';
import { initGrass, initGrassAsync, updateGrass } from './grass.js';
import { buildSewerRats, prewarmWildlife } from './npcs.js';
import { syncEquippedMeshes, applyLevelParams } from './player.js';
import { initInput } from './input.js';
import { initUI, updateHUD, renderMapCanvas } from './ui.js';
import { initMultiplayer, multiplayer, sendMultiplayerState, updateRemotePlayers, updateRemoteWorld } from './multiplayer.js';
import { warmMuzzleRig } from './items.js';
import { updateFoliage } from './worldObjects/foliage.js';
import { buildGuatemalanFestival, updateGuatemalanFestival } from './guatemala.js';
import { buildCityTraffic, buildCityTrafficAsync, updateCityTraffic } from './traffic.js';
import { initAircraft, updateAircraft, isAircraftFlying } from './aircraft.js';
import { installDetailCull, updateDetailCull, sceneAddCount, setCullMaxDist } from './perfCull.js';
import { setRenderDistance, updateRenderDistanceUniform } from './renderDistance.js';
import { nextFrame, yieldToMain } from './yield.js';
import {
  makeSkyEnvironment, applySurfacePBRDetail, applySurfacePBRDetailAsync, upgradeSceneFog, tuneBaseLighting, updateHeightFog
} from './worldObjects/shell.js';
import { bio } from './worldSystems/atmosphere.js';
import { initWeather, updateWeather, setWeather } from './weather.js';
import { initTimeCycle, updateTimeCycle, setTimeOfDay, setTimePreset, setTimeScale, getTimeState } from './timeCycle.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { initPhysics, stepPhysics, resetPhysics } from './physics.js';

let lastTime = performance.now();
let minimapTimer = 0;
let minimapCanvas = null;
let windowFocused = true;

const blackDiag = {
  tick: 0,
  reported: false,
  bypassComposer: false,
  bypassShadows: false,
  bypassDynRes: false
};
window.__blackDiag = blackDiag;
window.addEventListener('keydown', (e) => {
  if (e.code === 'F6') {
    blackDiag.bypassComposer = !blackDiag.bypassComposer;
    console.warn('[BLACK-DIAG] F6 bypassComposer =', blackDiag.bypassComposer);
  } else if (e.code === 'F7') {
    blackDiag.bypassShadows = !blackDiag.bypassShadows;
    console.warn('[BLACK-DIAG] F7 bypassShadows =', blackDiag.bypassShadows);
  } else if (e.code === 'F8') {
    blackDiag.bypassDynRes = !blackDiag.bypassDynRes;
    if (blackDiag.bypassDynRes) setDynamicResolution(1);
    console.warn('[BLACK-DIAG] F8 bypassDynRes =', blackDiag.bypassDynRes);
  }
});

function sampleCenterIsBlack() {
  const gl = renderer?.getContext?.();
  if (!gl) return false;
  const w = gl.drawingBufferWidth || 0;
  const h = gl.drawingBufferHeight || 0;
  if (w < 4 || h < 4) return false;
  const px = new Uint8Array(16);
  gl.readPixels(Math.floor(w * 0.5), Math.floor(h * 0.5), 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, px);
  for (let i = 0; i < 16; i += 4) {
    if (px[i] > 3 || px[i + 1] > 3 || px[i + 2] > 3) return false;
  }
  return true;
}

function diagnoseAndRecoverBlackFrame() {
  const gl = renderer.getContext();
  const glErr = gl.getError();
  const info = {
    pos: { x: +player.x.toFixed(1), y: +player.y.toFixed(1), z: +player.z.toFixed(1) },
    biome: biomeAt(player.x, player.z),
    gfx: gameState.settings?.graphics,
    dynScale: renderScale.dyn,
    camPos: camera.position.toArray().map((n) => +n.toFixed(2)),
    camFar: camera.far,
    camFov: camera.fov,
    fogDensity: scene.fog?.density,
    fogColor: scene.fog?.color?.getHexString?.(),
    bg: scene.background?.getHexString?.(),
    exposure: renderer.toneMappingExposure,
    envIntensity: scene.environmentIntensity,
    glErr
  };

  // Test 1: Isolate which specific EffectComposer pass turned the image black
  renderer.setRenderTarget(null);
  renderer.render(scene, camera);
  if (!sampleCenterIsBlack()) {
    let culpritPass = 'UnknownComposerPass';
    if (composer) {
      const rp = composer.passes[0];
      const outPass = composer.passes.find((p) => p.constructor?.name === 'OutputPass');
      let rt1Works = false;
      if (rp && outPass) {
        rp.render(renderer, composer.renderTarget2, composer.renderTarget1, 0, false);
        outPass.renderToScreen = true;
        outPass.render(renderer, composer.renderTarget2, composer.renderTarget1, 0, false);
        outPass.renderToScreen = false;
        rt1Works = !sampleCenterIsBlack();
      }
      if (!rt1Works) {
        culpritPass = 'RenderPass (HalfFloatType FBO)';
        blackDiag.bypassComposer = true;
      } else if (bloomPass && bloomPass.enabled) {
        bloomPass.enabled = false;
        composer.render();
        if (!sampleCenterIsBlack()) {
          culpritPass = 'UnrealBloomPass';
        } else {
          bloomPass.enabled = true;
        }
      }
      if (culpritPass === 'UnknownComposerPass' && fxaaPass && fxaaPass.enabled) {
        fxaaPass.enabled = false;
        composer.render();
        if (!sampleCenterIsBlack()) {
          culpritPass = 'FXAAShader';
        } else {
          fxaaPass.enabled = true;
        }
      }
      if (culpritPass === 'UnknownComposerPass' && vignettePass && vignettePass.enabled) {
        vignettePass.enabled = false;
        composer.render();
        if (!sampleCenterIsBlack()) {
          culpritPass = 'VignetteShaderPass';
        } else {
          vignettePass.enabled = true;
        }
      }
      if (culpritPass === 'UnknownComposerPass') {
        blackDiag.bypassComposer = true;
      }
    } else {
      blackDiag.bypassComposer = true;
    }
    console.error(
      '[BLACK-SCREEN-CULPRIT] Pass=' + culpritPass +
      ' | pos=(' + info.pos.x + ',' + info.pos.y + ',' + info.pos.z + ')' +
      ' | biome=' + info.biome +
      ' | gfx=' + info.gfx +
      ' | dynScale=' + info.dynScale +
      ' | glErr=' + info.glErr
    );
    return;
  }

  // Test 2: Disable ShadowMap
  const prevShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  renderer.render(scene, camera);
  if (!sampleCenterIsBlack()) {
    blackDiag.bypassShadows = true;
    console.error('[BLACK-SCREEN-CULPRIT] ShadowMap caused the black screen! Disabling shadows automatically.', info);
    return;
  }
  renderer.shadowMap.enabled = prevShadows;

  // Test 3: Scan for broken/NaN materials, lights, or geometries
  const badItems = [];
  scene.traverse((o) => {
    if (badItems.length >= 15) return;
    if (o.isLight && (!Number.isFinite(o.intensity) || o.intensity < 0)) {
      badItems.push({ type: 'Light', name: o.name, intensity: o.intensity });
    }
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      if (m.uniforms) {
        for (const [k, u] of Object.entries(m.uniforms)) {
          const v = u?.value;
          if (typeof v === 'number' && !Number.isFinite(v)) {
            badItems.push({ type: 'UniformNaN', obj: o.name, mat: m.name, uniform: k, v });
          }
        }
      }
    }
  });
  console.error('[BLACK-SCREEN-CULPRIT] Direct render is also black. Scene state:', { info, badItems });
}

let composer = null;
let bloomPass = null;
let fxaaPass = null;
let vignettePass = null;
let skyEnv = null;
let envTimer = 0;
let envReady = false;
const envLast = new THREE.Color();
let pbrTimer = 0;
let pbrLastAdds = -1;
const FAR_GROUND_MIN = 520; // sky dome radius is 380; far must stay beyond it
let _skyFlagTick = 0;
const _sizeV = new THREE.Vector2();
const _sunDir = new THREE.Vector3();

function configureRendererAndLighting() {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (sunLight) sunLight.castShadow = true;
  tuneBaseLighting(scene, sunLight, hemiLight);
  upgradeSceneFog(scene);
}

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
  if (fxFlashLight) { fxFlashLight.visible = true; fxFlashLight.intensity = 0; }
  warmMuzzleRig();
}

function initComposerLegacy() {
  try {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));

    const vignetteShader = {
      uniforms: {
        tDiffuse: { value: null },
        intensity: { value: 0.18 },
        smoothness: { value: 0.45 },
        uAltitude: { value: 0 }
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
        uniform float uAltitude;
        varying vec2 vUv;
        float sanitizeChan(float x) {
          return (x >= 0.0 && x <= 10.0) ? x : (x > 10.0 ? 10.0 : 0.22);
        }
        void main() {
          vec4 tex = texture2D(tDiffuse, vUv);
          vec3 c = vec3(sanitizeChan(tex.r), sanitizeChan(tex.g), sanitizeChan(tex.b));
          vec2 center = vUv - 0.5;
          float dist = length(center * 2.0);
          float falloff = pow(max(smoothstep(0.5, 1.0, dist), 1e-5), smoothness);
          float vignette = falloff * intensity;
          c = mix(c, c * 0.3, vignette);
          // High-altitude sky blackening: thin air scatters far less light,
          // so the sky fades toward a deep near-black blue like a jet view.
          vec3 highSky = vec3(0.015, 0.02, 0.045);
          float altMix = (uAltitude >= 0.0 && uAltitude <= 1.0) ? uAltitude : 0.0;
          c = mix(c, highSky, altMix);
          gl_FragColor = vec4(c, 1.0);
        }
      `
    };
    vignettePass = new ShaderPass(vignetteShader);
    composer.addPass(vignettePass);

    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.28, 0.5, 0.92);
    // Run the bloom mip chain at half resolution: ~4x fewer fragments for a glow that is blurry
    // by design anyway. (The composite back onto the full-res frame is unchanged.)
    const bloomSetSize = bloomPass.setSize.bind(bloomPass);
    bloomPass.setSize = (w, h) => bloomSetSize(Math.max(2, Math.round(w * 0.5)), Math.max(2, Math.round(h * 0.5)));
    composer.addPass(bloomPass);

    const postBloomSanitizePass = new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        float sanitizeChan(float x) {
          return (x >= 0.0 && x <= 10.0) ? x : (x > 10.0 ? 10.0 : 0.22);
        }
        void main() {
          vec4 tex = texture2D(tDiffuse, vUv);
          gl_FragColor = vec4(sanitizeChan(tex.r), sanitizeChan(tex.g), sanitizeChan(tex.b), 1.0);
        }
      `
    });
    composer.addPass(postBloomSanitizePass);

    composer.addPass(new OutputPass());

    // MSAA is off (render scale < 1), so edges are cleaned up with FXAA after tone-mapping/sRGB.
    // Together with the bilinear upscale this gives the soft, sub-HD console look.
    fxaaPass = new ShaderPass(FXAAShader);
    composer.addPass(fxaaPass);

    syncComposerSize();
  } catch (e) {
    console.warn('[boot] Bloom post-processing unavailable; using direct render.', e);
    composer = null;
    bloomPass = null;
    vignettePass = null;
    fxaaPass = null;
  }
}

// ---- REALISM UPDATE post chain ------------------------------------------------------------
// Render (optionally 4x MSAA on HIGH) -> half-res bloom -> ONE patched output pass that does
// sanitise + vignette + altitude fade + tone-map + colour grade + sRGB + dither -> (FXAA on MEDIUM).
// This replaces the old 6-pass chain (render, vignette, bloom, sanitise, output, FXAA): two fewer
// full-screen passes on MEDIUM and three fewer on HIGH, which is where the frame-time headroom for
// the richer HIGH visuals comes from.
function buildGradedOutputPass() {
  const pass = new OutputPass();
  const m = pass.material;
  let fs = m.fragmentShader;
  const a = 'gl_FragColor = texture2D( tDiffuse, vUv );';
  const b = '#ifdef SRGB_TRANSFER';
  if (!fs.includes(a) || !fs.includes(b) || !fs.includes('uniform sampler2D tDiffuse;')) return null;
  fs = fs.replace('uniform sampler2D tDiffuse;', `uniform sampler2D tDiffuse;
    uniform float uAltitude;
    uniform float uVigInt;
    uniform float uVigSm;
    uniform float uSat;
    uniform float uContrast;
    uniform float uGrain;
    float sanChan(float x) { return (x >= 0.0 && x <= 10.0) ? x : (x > 10.0 ? 10.0 : 0.22); }
    float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }`);
  fs = fs.replace(a, `vec4 src = texture2D( tDiffuse, vUv );
      vec3 hdr = vec3(sanChan(src.r), sanChan(src.g), sanChan(src.b));
      {
        vec2 cc = vUv - 0.5;
        float dd = length(cc * 2.0);
        float fall = pow(max(smoothstep(0.5, 1.0, dd), 1e-5), uVigSm);
        hdr = mix(hdr, hdr * 0.3, fall * uVigInt);
        float altMix = (uAltitude >= 0.0 && uAltitude <= 1.0) ? uAltitude : 0.0;
        hdr = mix(hdr, vec3(0.015, 0.02, 0.045), altMix);
      }
      gl_FragColor = vec4(hdr, 1.0);`);
  fs = fs.replace(b, `{
        vec3 c = max(gl_FragColor.rgb, 0.0);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, uSat);                                  // saturation
        c = max((c - 0.18) * uContrast + 0.18, 0.0);                // contrast around mid-grey
        c += vec3(-0.0035, 0.0005, 0.0060) * (1.0 - smoothstep(0.0, 0.5, l));   // cool shadows
        c += vec3(0.0050, 0.0020, -0.0030) * smoothstep(0.35, 1.0, l);         // warm highlights
        gl_FragColor.rgb = c;
      }
      ${b}`);
  // dither after the sRGB transfer to kill banding in the sky gradient
  fs = fs.replace(/(\t*)\}\`?\s*$/, '$1}');
  const endIdx = fs.lastIndexOf('}');
  fs = fs.slice(0, endIdx) + '  gl_FragColor.rgb += (hash12(gl_FragCoord.xy) - 0.5) * (uGrain / 255.0);\n  }' + fs.slice(endIdx + 1);
  m.fragmentShader = fs;
  Object.assign(pass.uniforms, {
    uAltitude: { value: 0 }, uVigInt: { value: 0.18 }, uVigSm: { value: 0.45 },
    uSat: { value: 1.0 }, uContrast: { value: 1.0 }, uGrain: { value: 1.2 }
  });
  m.needsUpdate = true;
  return pass;
}

function applyComposerTier(tier) {
  if (!composer || !outputPassRef) return;
  const high = tier === 'high';
  const u = outputPassRef.uniforms;
  u.uSat.value = high ? 1.13 : 1.05;
  u.uContrast.value = high ? 1.07 : 1.0;
  u.uVigInt.value = high ? 0.22 : 0.18;
  if (bloomPass) {
    bloomPass.strength = high ? 0.34 : 0.28;
    bloomPass.radius = high ? 0.62 : 0.5;
    bloomPass.threshold = high ? 0.88 : 0.92;
  }
  const wantMsaa = high && composer._msaaOk !== false ? 4 : 0;
  if (composer.renderTarget2.samples !== wantMsaa) {
    composer.renderTarget2.samples = wantMsaa;
    composer.renderTarget2.dispose();
    composer._w = -1;                       // force syncComposerSize() to re-validate the FBO
  }
  // MSAA already cleans geometry edges; FXAA stays for MEDIUM (and as the HIGH fallback if MSAA is unavailable).
  if (fxaaPass) fxaaPass.enabled = !(high && wantMsaa > 0);
  composer._tier = tier;
}

let outputPassRef = null;
function initComposer() {
  try {
    const probe = buildGradedOutputPass();
    if (!probe) { console.warn('[boot] OutputPass layout changed; using legacy post chain.'); initComposerLegacy(); return; }
    composer = new EffectComposer(renderer);
    composer.renderTarget1.samples = 0;
    composer.addPass(new RenderPass(scene, camera));
    // NaN/Inf guard BEFORE bloom: one bad HDR pixel would otherwise be blurred across the whole frame.
    composer.addPass(new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
        float sc(float x) { return (x >= 0.0 && x <= 10.0) ? x : (x > 10.0 ? 10.0 : 0.22); }
        void main() { vec4 t = texture2D(tDiffuse, vUv); gl_FragColor = vec4(sc(t.r), sc(t.g), sc(t.b), 1.0); }`
    }));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.28, 0.5, 0.92);
    const bloomSetSize = bloomPass.setSize.bind(bloomPass);
    bloomPass.setSize = (w, h) => bloomSetSize(Math.max(2, Math.round(w * 0.5)), Math.max(2, Math.round(h * 0.5)));
    composer.addPass(bloomPass);
    outputPassRef = probe;
    composer.addPass(outputPassRef);
    fxaaPass = new ShaderPass(FXAAShader);
    composer.addPass(fxaaPass);
    // The diagnostics/updaters address the "vignette" by name; it now lives in the output pass.
    vignettePass = { uniforms: outputPassRef.uniforms, get enabled() { return false; }, set enabled(_v) {} };
    applyComposerTier(gameState.settings?.graphics || 'medium');
    syncComposerSize();
  } catch (e) {
    console.warn('[boot] Post-processing unavailable; using direct render.', e);
    composer = null; bloomPass = null; vignettePass = null; fxaaPass = null; outputPassRef = null;
  }
}

// ---- Adaptive resolution ---------------------------------------------------------------
// Steps the internal render resolution down when the frame rate sags and cautiously back up
// when there is headroom. Discrete steps + long cooldowns avoid thrashing render targets.
const DYN_STEPS = [1, 0.88, 0.77, 0.67, 0.6];
let dynLevel = 0;
let dynEma = 16.7;
let dynLastNow = 0;
let dynNoDropUntil = 0;
let dynNoRaiseUntil = 0;
let dynUpWait = 8000;
let dynLastUp = -1e9;
let dynSlowFrames = 0;
function adaptResolution(now) {
  if (gameState.settings?.graphics === 'low' || blackDiag.bypassDynRes) { dynLastNow = now; return; }
  // applyGraphicsTier() resets renderScale.dyn to 1 behind our back; resync the level from the
  // real scale so a stale dynLevel can never "raise" quality by actually lowering it.
  if (Math.abs(renderScale.dyn - DYN_STEPS[dynLevel]) > 1e-3) {
    let best = 0;
    for (let i = 1; i < DYN_STEPS.length; i++) {
      if (Math.abs(DYN_STEPS[i] - renderScale.dyn) < Math.abs(DYN_STEPS[best] - renderScale.dyn)) best = i;
    }
    dynLevel = best; dynEma = 16.7; dynNoDropUntil = now + 3000;
  }
  let raw = now - dynLastNow;
  dynLastNow = now;
  if (raw <= 0) return;
  if (raw > 250) {
    dynSlowFrames = (dynSlowFrames || 0) + 1;
    if (dynSlowFrames < 3) return;                 // ignore isolated tab-switch spikes
    raw = 250;                                     // sustained hitch: clamp and step down
  } else {
    dynSlowFrames = 0;
  }
  dynEma += (raw - dynEma) * 0.05;
  // 20.5ms (was 24ms): on a 60Hz display a 24ms average means ~half the frames are already
  // missed vsync. Reacting at ~20ms catches the 'mostly fine but stuttery' band (45-55fps).
  if (dynEma > 20.5 && dynLevel < DYN_STEPS.length - 1 && now >= dynNoDropUntil) {
    if (now - dynLastUp < 12000) dynUpWait = Math.min(60000, dynUpWait * 2);   // raised too eagerly
    dynLevel++;
    setDynamicResolution(DYN_STEPS[dynLevel]);
    dynNoDropUntil = now + 3000; dynNoRaiseUntil = now + dynUpWait; dynEma = 16.7;
  } else if (dynEma < 17.8 && dynLevel > 0 && now >= dynNoRaiseUntil) {
    dynLevel--;
    dynLastUp = now;
    setDynamicResolution(DYN_STEPS[dynLevel]);
    dynNoDropUntil = now + 3000; dynNoRaiseUntil = now + dynUpWait; dynEma = 16.7;
  }
}

function syncComposerSize() {
  if (!composer) return;
  renderer.getSize(_sizeV);
  const pr = renderer.getPixelRatio();
  if (!Number.isFinite(_sizeV.x) || !Number.isFinite(_sizeV.y) || !Number.isFinite(pr)) return;
  if (_sizeV.x < 2 || _sizeV.y < 2 || pr <= 0) return;
  if (composer._w !== _sizeV.x || composer._h !== _sizeV.y || composer._pr !== pr) {
    composer._w = _sizeV.x;
    composer._h = _sizeV.y;
    composer._pr = pr;
    composer.setPixelRatio(pr);
    composer.setSize(_sizeV.x, _sizeV.y);
    if (fxaaPass) fxaaPass.material.uniforms['resolution'].value.set(1 / (_sizeV.x * pr), 1 / (_sizeV.y * pr));
    const gl = renderer.getContext();
    renderer.setRenderTarget(composer.renderTarget1);
    const ok1 = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(composer.renderTarget2);
    const ok2 = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    composer._fboOk = ok1 && ok2;
    if (!composer._fboOk && composer.renderTarget2.samples > 0) {
      // This GPU/driver cannot make a multisampled half-float target: drop MSAA, keep the post chain.
      composer._msaaOk = false;
      applyComposerTier(composer._tier || 'high');
    }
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

function updateEnvironment(dt) {
  envTimer += dt;
  if (envTimer < 2.5) return;
  envTimer = 0;
  if (AT.on) return;        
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
  adaptResolution(now);
  const elapsed = now * 0.001;
  updateFoliage(dt);            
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
    stepPhysics(dt);
    updateAircraft(dt, elapsed);
    updateCityTraffic(dt);
    updateGuatemalanFestival(dt, elapsed);
    updateRemoteWorld(dt, elapsed);
    minimapTimer += dt;
    if (minimapTimer >= 0.05 && !meteorDrop.active) {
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
    pbrTimer += dt;
    if (pbrTimer >= 4.0) {
      pbrTimer = 0;
      const adds = sceneAddCount();
      if (adds !== pbrLastAdds) {
        pbrLastAdds = adds;
        applySurfacePBRDetail(scene, { allowMaps: false });
        if (gameState.settings?.graphics === 'high') applySmoothShading(scene, 'high');
      }
    }
  }
  sfx.updateMusic();
  skyGroup.position.copy(camera.position);
  updateTimeCycle(dt, elapsed);
  updateWeather(dt, elapsed, { bio });
  if (!meteorDrop.active) updateGrass(elapsed);
  updateSunLensFlare();
  // Render distance (settings slider): drives the dither-fade shader zone, the camera far plane
  // on foot (never below what the sky dome needs), and whole-object distance culling.
  const flyingNow = isAircraftFlying();
  setRenderDistance(gameState.settings.renderDistance);
  const rdEff = updateRenderDistanceUniform(flyingNow);
  setCullMaxDist(rdEff * 1.03);
  if (!flyingNow) {
    const farGround = Math.max(FAR_GROUND_MIN, Math.ceil(rdEff * 1.06));
    if (camera.far !== farGround) {
      camera.far = farGround;
      camera.updateProjectionMatrix();
    }
  }
  // Keep every sky object exempt from distance culling (they ride on the camera).
  if ((_skyFlagTick = (_skyFlagTick + 1) % 90) === 1) {
    skyGroup.traverse((o) => { o.userData.noDetailCull = true; });
  }
  updateWorldWobble(elapsed, 1.0);
  updateDetailCull(camera);

  if (scene.fog && scene.fog.isFogExp2) {
    // Scale the biome-set ground density by altitude so biome fog stays visible.
    const safeBaseDensity = Number.isFinite(bio?.groundDensity) ? bio.groundDensity : 0.0028;
    updateHeightFog(camera, scene.fog, { baseDensity: safeBaseDensity });
    if (!Number.isFinite(scene.fog.density) || scene.fog.density < 0) {
      scene.fog.density = 0.0028;
    }
    if (!Number.isFinite(scene.fog.color.r) || !Number.isFinite(scene.fog.color.g) || !Number.isFinite(scene.fog.color.b)) {
      scene.fog.color.setHex(0xd6a374);
    }
  }
  if (vignettePass) {
    // Fade the sky toward black at very high altitude (thin-air effect).
    const camY = Number.isFinite(camera.position.y) ? camera.position.y : 0;
    vignettePass.uniforms.uAltitude.value =
      THREE.MathUtils.clamp((camY - 350) / 900, 0, 1) * 0.85;
  }

  stepProgressiveTextures(1);

  if (!Number.isFinite(renderer.toneMappingExposure) || renderer.toneMappingExposure <= 0) {
    renderer.toneMappingExposure = 1.15;
  }
  if (!Number.isFinite(scene.environmentIntensity)) {
    scene.environmentIntensity = 0.45;
  }

  if (blackDiag.bypassShadows && renderer.shadowMap.enabled) {
    renderer.shadowMap.enabled = false;
  }
  const useComposer = Boolean(composer) && gameState.settings?.graphics !== 'low' && !blackDiag.bypassComposer;
  if (useComposer) {
    try {
      const tierNow = gameState.settings?.graphics;
      if (composer._tier !== tierNow) applyComposerTier(tierNow);
      syncComposerSize();
      if (composer._fboOk === false) {
        renderer.render(scene, camera);
      } else {
        composer.render();
      }
    } catch (err) {
      if (!animate._composerErrLogged) {
        animate._composerErrLogged = true;
        console.error('[render] EffectComposer aborted mid-frame; falling back to direct render:', err);
      }
      renderer.setRenderTarget(null);
      try {
        renderer.render(scene, camera);
      } catch (shadowErr) {
        renderer.shadowMap.enabled = false;
        renderer.render(scene, camera);
      }
    }
  } else {
    renderer.render(scene, camera);
  }

  if (gameState.screen === 'playing' && gameState.settings?.graphics !== 'low') {
    blackDiag.tick = (blackDiag.tick + 1) % 90;
    if (blackDiag.tick === 0 && !blackDiag.reported && sampleCenterIsBlack()) {
      blackDiag.reported = true;
      diagnoseAndRecoverBlackFrame();
    }
  }
}

let _progressMax = 0;
let _lastPaintWait = 0;
async function updateLoadingProgress(percent, status) {
  // Monotonic: the bar never moves backwards, whichever sub-stage reports last.
  const value = Math.max(_progressMax, Math.max(0, Math.min(100, Math.round(percent))));
  _progressMax = value;
  // Dispatch event for loading screen controller (cheap DOM writes)
  window.dispatchEvent(new CustomEvent('loading-progress', { detail: { percent: value, status } }));
  // Only wait for an actual paint at most ~10x/second. Awaiting a full animation frame on every
  // one of the ~60 progress calls (and from inside tight loops) cost whole seconds of idle time.
  const now = performance.now();
  if (now - _lastPaintWait > 100) {
    await nextFrame();
    _lastPaintWait = performance.now();
  } else {
    await yieldToMain();
  }
}

async function boot() {
  const loadingStarted = performance.now();
  const loadingScreen = document.getElementById('loading-screen');
  await updateLoadingProgress(5, 'Initializing graphics');
  try {
    if (document.fonts && typeof document.fonts.load === 'function') {
      const sample = 'ÁÉÍÓÚÑ¡¿•–—°·';
      const loads = ['700 16px "Chakra Petch"', '600 16px "Chakra Petch"', '700 16px "Archivo Narrow"']
        .map((f) => document.fonts.load(f, sample));
      let timeoutId;
      // Fonts are cosmetic (system fallbacks exist and the stylesheet uses display=swap), so never
      // hold the whole boot hostage to a slow/blocked CDN: wait briefly, then carry on.
      await Promise.race([
        Promise.all(loads).then(() => document.fonts.ready),
        new Promise((r) => { timeoutId = setTimeout(r, 350); })
      ]).finally(() => clearTimeout(timeoutId));
    }
  } catch (e) {          }
  await initEngine();
  installDetailCull(renderer);
  configureRendererAndLighting();
  await updateLoadingProgress(18, 'Loading game data');
  applyLevelParams(levelData);
  preloadRegisteredTextures(levelData);
  preloadBoundAudio(levelData);
  await updateLoadingProgress(22, 'Initializing physics');
  await initPhysics();
  await updateLoadingProgress(30, 'Building Sunnyvale');
  await buildWorldAsync(levelData, {
    register: true,
    afterStatic: () => applyGraphicsTier(gameState.settings?.graphics || 'medium'),
    onProgress: (done, total, step, frac) => updateLoadingProgress(30 + Math.round((frac ?? done / total) * 32), `Building world (${step})`)
  });
  await initGrassAsync({ onProgress: (done, total) => updateLoadingProgress(62 + Math.round((done / total) * 10), 'Planting foliage') });
  await updateLoadingProgress(72, 'Sunnyvale built');
  await updateLoadingProgress(73, 'Building festival');
  buildGuatemalanFestival();
  await updateLoadingProgress(74, 'Setting up festival');
  await buildCityTrafficAsync({ onProgress: (done, total) => updateLoadingProgress(74 + Math.round((done / total) * 7), 'Spawning city traffic') });
  initAircraft();
  await updateLoadingProgress(82, 'Preparing aircraft');
  buildSewerRats();
  prewarmWildlife();
  await updateLoadingProgress(83, 'Warming up game systems');
  await updateLoadingProgress(84, 'Preparing game systems');
  syncEquippedMeshes();
  initUI();
  initMultiplayer();
  initInput();
  updateHUD();

  stabilizeUtilityLights();
  initTimeCycle({ startHour: 15.5, dayDurationSeconds: 960 });
  window.setTimeOfDay = setTimeOfDay;
  window.setTimePreset = setTimePreset;
  window.setTimeScale = setTimeScale;
  window.getTimeState = getTimeState;
  initWeather();
  window.setWeather = setWeather;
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
  await yieldToMain();
  await applySurfacePBRDetailAsync(scene, { allowMaps: true, onProgress: (done, total) => updateLoadingProgress(91 + Math.round((done / Math.max(total, 1)) * 4), 'Tuning surface materials') });
  initComposer();

  await updateLoadingProgress(98, 'Finishing setup');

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
  const minimumLoadingTime = 500;
  const remainingLoadingTime = minimumLoadingTime - (performance.now() - loadingStarted);
  if (remainingLoadingTime > 0) {
    await new Promise((resolve) => setTimeout(resolve, remainingLoadingTime));
  }
  await updateLoadingProgress(100, 'Ready');
  window.dispatchEvent(new Event('game-ready'));
  requestAnimationFrame(animate);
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
