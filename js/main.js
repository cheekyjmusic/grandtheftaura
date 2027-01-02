import { updatePawn } from './pawn.js';
import { mechanicFrame, prepareMechanic } from './mechanic.js';
import { prepareAmbulanceFleet, prewarmAmbulance, updateAmbulance } from './ambulanceRespawn.js';
import { STARTER_HOME, planHeight, basinWeight } from './worldPlan.js';
import { CATHEDRAL } from './upperCity.js';
import { loadRedrockModels } from './redrockModels.js';
import { seedDesert } from './redrock.js';
import { prepareHideout } from './worldSystems/kingpin.js';
import './renderDistance.js';
import { terrainReady } from './worldTerrain.js';
import { getStreamCells, allPlacements } from './worldkit.js';
import { timing, sample, skipFrame } from './sessionStats.js';
import { worldBoxes, npcs } from './state.js';
import { vehicles, prepareVehicleEffects, updateMenuVehicles, spawnStarterBicycle, registerGasPumps } from './vehicles.js';
import { updateWorldStream, setStreamFocus, prepareIntroCells, streamStats, cullRooms, restoreRooms } from './worldStream.js';
import { registerPerfSources } from './engine.js';             
import * as THREE from 'three';
import { GPU, recoverRenderer } from './gpu.js';
const { createGPUComposer, EffectComposer, RenderPass, UnrealBloomPass, OutputPass, ShaderPass, FXAAShader } =
  await (GPU ? import('./gpuPost.js') : import('./glPost.js'));
import { levelData } from './levelData.js';
import {
  initEngine, scene, camera, renderer, worldRoot, skyGroup, applyGraphicsTier, onGraphicsTier, resizeRenderer, setDynamicResolution, renderScale,
  animatedWaterTex, updateSunPosition, updateSunLensFlare, updateWorldWobble,
  sunLight, hemiLight, uLight, fxFlashLight, AT, applySmoothShading } from './engine.js';
import { preloadBoundAudio, preloadRegisteredTextures, prepareLocalTextures, stepProgressiveTextures, hasTextureUpgrades } from './assets.js';
import { updateDoors } from './doors.js';
import { sfx } from './audio.js';
import { gameState, player, sewerLights, biomeAt, meteorDrop } from './state.js';
import { buildWorldAsync } from './world.js';
import { initGrassAsync, updateGrass, collectGrassPrograms } from './grass.js';
import { buildSewerRats, prewarmWildlife, prepareNearbyRigs } from './npcs.js';
import { projectActionPrompts, syncEquippedMeshes, applyLevelParams, starterSpawn, tpRig, fpRoot } from './player.js';
import { updateMissionNavigation } from './worldSystems/kingpin.js';
import { installStreet, updateStreet } from './afterHours.js';
import { initQuickTransport, renderQuickTransportPreviews } from './quickTransport.js';
import { initInput } from './input.js';
import { initUI, updateHUD, renderMapCanvas } from './ui.js';
import { matchFrame } from './onlineMatch.js';
import { initMultiplayer, multiplayer, sendMultiplayerState, updateRemotePlayers, updateRemoteWorld } from './multiplayer.js';
import { warmMuzzleRig, traceSolid } from './items.js';
import { updatePropPlacement } from './propPlacement.js';
import { updateBathroomMirror, showBathroomMirror, hideBathroomMirror } from './bathroomMirrors.js';
import { updateFoliage } from './worldObjects/foliage.js';
import { buildCityTrafficAsync, updateCityTraffic } from './traffic.js';
import { getJetState, initAircraft, updateAircraft, isAircraftFlying, supersonicBlend } from './aircraft.js';
import { updateOrbitalView } from './orbitalView.js';
import { updateMoonBase } from './moonBase.js';
import { beginWorldView, endWorldView, installDetailCull, updateDetailCull, watchMaterials, flushMaterials, setCullMaxDist, trimBoxDraws } from './perfCull.js';
import { batchVisibleInstances } from './visibleInstances.js';
import { filterViewDraws, initOcclusion } from './occlusion.js';
import { airUniforms, filmicGrade, rainMist, getRenderDistance, setRenderDistance, updateRenderDistanceUniform } from './renderDistance.js';
import { nextFrame, yieldToMain, makeSlicer } from './yield.js';
import {
  makeSkyEnvironment, applySurfacePBRDetail, applySurfacePBRDetailAsync, upgradeSceneFog, tuneBaseLighting, updateHeightFog
} from './worldObjects/shell.js';
import { bio, updateIndoorLights } from './worldSystems/atmosphere.js';
import { skyCanopy, initWeather, updateWeather, setWeather } from './weather.js';
import { timeUniforms, initTimeCycle, updateTimeCycle, setTimeOfDay, setTimePreset, setTimeScale, getTimeState } from './timeCycle.js';
import { prepareCarPaint, captureCarPaint } from './carPaint.js';
import { initPhysics, stepPhysics, prepareSpawnPhysics } from './physics.js';
import {
  renderWaterPrePasses,
  primeWaterView,
  syncWaterAtmosphere,
  warmupWater,
  disposeWaterSystem
} from './water.js';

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
    if (renderer?.shadowMap) {
      renderer.shadowMap.enabled = !blackDiag.bypassShadows;
      if (!blackDiag.bypassShadows) renderer.shadowMap.needsUpdate = true;
    }
    console.warn('[BLACK-DIAG] F7 bypassShadows =', blackDiag.bypassShadows);
  } else if (e.code === 'F8') {
    blackDiag.bypassDynRes = !blackDiag.bypassDynRes;
    if (blackDiag.bypassDynRes) setDynamicResolution(1);
    console.warn('[BLACK-DIAG] F8 bypassDynRes =', blackDiag.bypassDynRes);
  }
});

const _diagPx = new Uint8Array(16);
const _diagPt = new Uint8Array(4);

let probe=null;
// Fence a tiny pixel-pack buffer. Synchronous confirmation only follows a dark result.
function pollBlackFrame(gl,start){
  if(!gl.fenceSync)return start && sampleCenterIsBlack();
  if(probe){
    const {sync,buffer}=probe;
    if(!gl.isSync(sync)){probe=null;return false;}
    const state=gl.clientWaitSync(sync,0,0);
    if(state===gl.TIMEOUT_EXPIRED)return false;
    probe=null;
    gl.deleteSync(sync);
    const prev=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    try {
      if(state===gl.WAIT_FAILED)return false;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,_diagPx);
    } finally {gl.bindBuffer(gl.PIXEL_PACK_BUFFER,prev);gl.deleteBuffer(buffer);}
    for(let i=0;i<16;i++)if(i%4!==3 && _diagPx[i]>3)return false;
    return sampleCenterIsBlack();
  }
  if(!start || gl.drawingBufferWidth<4 || gl.drawingBufferHeight<4)return false;
  const buffer=gl.createBuffer(), prev=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
  if(!buffer)return sampleCenterIsBlack();
  try{
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER,16,gl.STREAM_READ);
    gl.readPixels(gl.drawingBufferWidth>>1,gl.drawingBufferHeight>>1,2,2,gl.RGBA,gl.UNSIGNED_BYTE,0);
    const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    if(sync)probe={sync,buffer};else gl.deleteBuffer(buffer);
  } finally {gl.bindBuffer(gl.PIXEL_PACK_BUFFER,prev);}
  return false;
}
function sampleCenterIsBlack() {
  const gl = renderer?.getContext?.();
  if (!gl || gl.isContextLost?.()) return false;
  const w = gl.drawingBufferWidth || 0;
  const h = gl.drawingBufferHeight || 0;
  if (w < 4 || h < 4) return false;
  gl.readPixels(Math.floor(w * 0.5), Math.floor(h * 0.5), 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, _diagPx);
  for (let i = 0; i < 16; i += 4) {
    if (_diagPx[i] > 3 || _diagPx[i + 1] > 3 || _diagPx[i + 2] > 3) return false;
  }
  // Only probe extra points when center is black to avoid false positives in dark interiors.
  const qx1 = Math.floor(w * 0.25);
  const qx2 = Math.floor(w * 0.75);
  const qy1 = Math.floor(h * 0.25);
  const qy2 = Math.floor(h * 0.75);
  const coords = [[qx1, qy1], [qx2, qy1], [qx1, qy2], [qx2, qy2]];
  for (let i = 0; i < coords.length; i++) {
    gl.readPixels(coords[i][0], coords[i][1], 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, _diagPt);
    if (_diagPt[0] > 3 || _diagPt[1] > 3 || _diagPt[2] > 3) return false;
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

  renderer.setRenderTarget(null);
  renderer.render(scene, camera);
  if (!sampleCenterIsBlack()) {
    let culpritPass = 'UnknownComposerPass';
    if (composer) {
      const rp = composer.passes[0];
      const outPass = outputPassRef || composer.passes.find((p) => p.isOutputPass || p.constructor?.name === 'OutputPass');
      let baseOutputWorks = false;
      if (rp && outPass) {
        alignSceneTarget();
        const writeBuf = composer.writeBuffer || composer.renderTarget1;
        const readBuf = composer.readBuffer || composer.renderTarget2;
        rp.render(renderer, writeBuf, readBuf, 0, false);
        const wasScreen = outPass.renderToScreen;
        outPass.renderToScreen = true;
        try {
          outPass.render(renderer, writeBuf, readBuf, 0, false);
        } finally {
          outPass.renderToScreen = wasScreen;
        }
        baseOutputWorks = !sampleCenterIsBlack();
      }
      if (!baseOutputWorks) {
        culpritPass = 'RenderPass -> OutputPass (intermediate passes skipped)';
        blackDiag.bypassComposer = true;
      } else if (bloomPass && bloomPass.enabled) {
        bloomPass.enabled = false;
        renderComposerAligned();
        if (!sampleCenterIsBlack()) {
          culpritPass = 'UnrealBloomPass';
        } else {
          bloomPass.enabled = true;
        }
      }
      if (culpritPass === 'UnknownComposerPass' && fxaaPass && fxaaPass.enabled) {
        fxaaPass.enabled = false;
        renderComposerAligned();
        if (!sampleCenterIsBlack()) {
          culpritPass = 'FXAAShader';
        } else {
          fxaaPass.enabled = true;
        }
      }
      if (culpritPass === 'UnknownComposerPass' && vignettePass && vignettePass.enabled) {
        vignettePass.enabled = false;
        renderComposerAligned();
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
    // The last failed probe overwrote the successful direct render.
    if (blackDiag.bypassComposer && composer) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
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

  const prevShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  renderer.render(scene, camera);
  if (!sampleCenterIsBlack()) {
    blackDiag.bypassShadows = true;
    console.error('[BLACK-SCREEN-CULPRIT] ShadowMap caused the black screen! Disabling shadows automatically.', info);
    return;
  }
  renderer.shadowMap.enabled = prevShadows;

  const badItems = [];
  scene.traverse((o) => {
    if (badItems.length >= 15) return;
    if (o.isLight && (!Number.isFinite(o.intensity) || o.intensity < 0)) {
      badItems.push({ type: 'Light', name: o.name, intensity: o.intensity });
    }
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      if (m && m.uniforms) {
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
let desert;
const FAR_GROUND_MIN = 520;           
let _skyFlagTick = 0;
const _sizeV = new THREE.Vector2();

function configureRendererAndLighting() {
  if (sunLight) sunLight.castShadow = true;
  tuneBaseLighting(scene, sunLight, hemiLight);
  upgradeSceneFog(scene);
}

function createComposerRenderTarget() {
  return new THREE.WebGLRenderTarget(1, 1, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false
  });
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
    composer = new EffectComposer(renderer, createComposerRenderTarget());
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
      new THREE.Vector2(Math.max(2, Math.round((window.innerWidth || 2) * 0.5)), Math.max(2, Math.round((window.innerHeight || 2) * 0.5))),
      0.28, 0.5, 0.92);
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

    fxaaPass = new ShaderPass(FXAAShader);
    composer.addPass(fxaaPass);

    syncComposerSize();
  } catch (e) {
    console.warn('[boot] Bloom post-processing unavailable; using direct render.', e);
    try { composer?.dispose?.(); } catch (_) {}
    composer = null;
    bloomPass = null;
    vignettePass = null;
    fxaaPass = null;
  }
}

function buildGradedOutputPass() {
  const pass = new OutputPass();
  const m = pass.material;
  let fs = m.fragmentShader;
  const a = 'gl_FragColor = texture2D( tDiffuse, vUv );';
  const b = '#ifdef SRGB_TRANSFER';
  if (!fs.includes(a) || !fs.includes(b) || !fs.includes('uniform sampler2D tDiffuse;')) return null;
  fs = fs.replace('uniform sampler2D tDiffuse;', `uniform sampler2D tDiffuse;
    uniform highp sampler2D uSceneDepth;
    uniform vec4 uDepthParams;
    uniform vec2 uPixel, uFocal;
    uniform vec2 uHeat;
    uniform vec3 uTurn, uTravel;
    uniform vec4 uMotion; // peripheral gain, pixel limit, distant parallax floor, streak extension
    uniform bool uMoving;
    uniform vec2 uWind;
    // Divide the screen perimeter into rays without trigonometry or texture reads.
    float windStreaks(vec2 offset) {
      vec2 p = offset * 2.0;
      float edge = max(abs(p.x), abs(p.y));
      if (edge < 0.48) return 0.0;
      bool horizontal = abs(p.x) > abs(p.y);
      float side = horizontal ? (p.x > 0.0 ? 0.0 : 2.0) : (p.y > 0.0 ? 1.0 : 3.0);
      float ray = (horizontal ? p.y : p.x) / edge;
      float lane = (side * 2.0 + ray + 1.0) * 44.0;
      float seed = fract(floor(lane) * 0.618034);
      float width = 1.0 - smoothstep(0.025, 0.14, abs(fract(lane) - 0.5));
      float phase = fract(edge * 1.6 - uWind.y * (0.8 + seed * 0.45) + seed * 13.7);
      float streak = smoothstep(0.0, 0.18, phase) * (1.0 - smoothstep(0.18, 0.26, phase));
      return width * streak * smoothstep(0.48, 0.9, edge) * seed;
    }
    // Opposite horizon samples cancel the slope of a flat surface. Limit
    // occlusion to nearby geometry so silhouettes don't darken distant sky.
    float viewDepth(vec2 uv) {
      float z = texture2D(uSceneDepth, uv).x;
      return uDepthParams.x / (1.0 - z * uDepthParams.y);
    }
    // Reject samples across silhouettes, including near hands and cockpit trim.
    vec4 motionTap(vec2 uv, float depthScale, float weight) {
      // Compare reciprocal depths without linearizing each tap.
      float d = texture2D(uSceneDepth, uv).x;
      float ratio = (1.0 - d * uDepthParams.y) * depthScale;
      weight *= 1.0 - smoothstep(0.08, 0.24, abs(ratio - 1.0));
      return vec4(texture2D(tDiffuse, uv).rgb, 1.0) * weight;
    }
    float horizon(float dz, float width) {
      return dz * inversesqrt(width * width + dz * dz) *
        (1.0 - smoothstep(0.35, 1.1, abs(dz)));
    }
    float pairAO(vec2 uv, vec2 offset, float z, float width) {
      float a = z - viewDepth(uv + offset);
      float b = z - viewDepth(uv - offset);
      return max(0.0, horizon(a, width) + horizon(b, width) - 0.09);
    }
    float contactAO(vec2 uv, float z) {
      if (z > 42.0) return 1.0;
      float metres = z * uDepthParams.z;
      float r = clamp(0.18 / metres, 1.5, 9.0);
      vec2 stepUV = r * uPixel;
      float w = r * metres;
      float occ = pairAO(uv, vec2(stepUV.x,0.0), z, w)
                + pairAO(uv, vec2(0.0,stepUV.y), z, w);
      if (uDepthParams.w > 0.5) {
        occ += pairAO(uv, stepUV * 0.42, z, w * 0.594)
             + pairAO(uv, stepUV * vec2(-0.42,0.42), z, w * 0.594);
        occ *= 0.5;
      }
      return 1.0 - min(0.3, occ * 0.17) * (1.0 - smoothstep(20.0,42.0,z));
    }
    uniform float uAltitude;
    uniform float uVigInt;
    uniform float uVigSm;
    ${filmicGrade}
    uniform float uGrain;
    float sanChan(float x) { return (x >= 0.0 && x <= 10.0) ? x : (x > 10.0 ? 10.0 : 0.22); }
    // Interleaved gradient noise distributes shutter samples across neighbors.
    float hash12(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`);
  fs = fs.replace(a, `float rawDepth = texture2D(uSceneDepth, vUv).x;
      float sceneZ = uDepthParams.x / (1.0 - rawDepth * uDepthParams.y);
      vec2 sampleUV = vUv;
      if (uHeat.x > .001) {
        float shimmer = uHeat.x * smoothstep(22.,115.,sceneZ) * (1.-smoothstep(.07,.34,abs(vUv.y-.44)));
        float drift = 31.*vUv.x - uHeat.y*1.4;
        float ripple = sin(183.*vUv.y+sin(drift)*2.+3.*uHeat.y)
                     + .55*sin(355.*vUv.y+drift*2.-uHeat.y*4.);
        sampleUV += shimmer * vec2(.00055*cos(drift+ripple), .00185*ripple);
      }
      vec4 src = texture2D( tDiffuse, sampleUV );
      vec3 hdr = vec3(sanChan(src.r), sanChan(src.g), sanChan(src.b));
      float noiseValue = hash12(gl_FragCoord.xy) - 0.5;
      if (uMoving) {
        // Project camera velocity onto the image plane, protecting the subject.
        vec2 offset = vUv - 0.5;
        vec2 ray = offset / uFocal;
        float side = smoothstep(0.14, 0.50, abs(offset.x));
        // Sky at infinity responds to rotation only.
        float parallax = rawDepth < 1.0 ? max(1.0 / sceneZ, uMotion.z) : 0.0;
        vec3 delta = cross(uTurn, vec3(ray, -1.0)) + uTravel * parallax;
        vec2 streak = (delta.xy + ray * delta.z) * uFocal;
        streak *= smoothstep(0.85, 2.8, sceneZ) * smoothstep(0.09, 0.42, length(offset))
                * (1.0 + side * uMotion.x);
        float pixels = length(streak / uPixel);
        if (pixels > 1.0) {
          // Spread long exposures over adjoining pixels without more taps.
          float jitter = smoothstep(6.0, 16.0, pixels);
          vec2 stepUV = streak * (0.25 * min(uMotion.w, uMotion.y / pixels));
          float depthScale = sceneZ / uDepthParams.x;
          float spread = smoothstep(5.0, 8.0, pixels);
          vec2 inner = stepUV * (1.35 - 0.35 * spread + noiseValue * jitter);
          vec4 taps = vec4(hdr, 1.0);
          taps += motionTap(sampleUV + inner, depthScale, 0.85) + motionTap(sampleUV - inner, depthScale, 0.85);
          if (pixels > 5.0) {
            float w = 0.66 * spread;
            vec2 outer = stepUV * (2.0 + (fract(noiseValue) - 0.5) * jitter);
            taps += motionTap(sampleUV + outer, depthScale, w) + motionTap(sampleUV - outer, depthScale, w);
          }
          vec3 filtered = taps.rgb / taps.a;
          hdr = mix(hdr, vec3(sanChan(filtered.r),sanChan(filtered.g),sanChan(filtered.b)), smoothstep(1.0, 3.0, pixels));
        }
      }
      hdr *= mix(contactAO(vUv, sceneZ), 1.0, smoothstep(0.9, 2.0, max(hdr.r, max(hdr.g, hdr.b))));
      {
        vec2 cc = vUv - 0.5;
        float dd = length(cc * 2.0);
        float fall = pow(max(smoothstep(0.5, 1.0, dd), 1e-5), uVigSm);
        hdr = mix(hdr, hdr * 0.3, fall * uVigInt);
        float altMix = (uAltitude >= 0.0 && uAltitude <= 1.0) ? uAltitude : 0.0;
        hdr = mix(hdr, vec3(0.015, 0.02, 0.045), altMix);
      }
      if (uWind.x > 0.0) {
        vec2 radial = vUv - 0.5;
        float radius = length(radial);
        float rim = smoothstep(0.23, 0.62, radius) * uWind.x;
        float phase = radius * 36.0 - uWind.y * 5.0;
        float ripple = sin(phase + 2.0 * sin(radial.y * 17.0 + uWind.y))
                     * cos(radial.x * 26.0 - uWind.y);
        vec2 bend = radial * rim * (0.047 + 0.026 * ripple);
        vec3 air = texture2D(tDiffuse, vUv - bend).rgb;
        air += texture2D(tDiffuse, vUv - bend * 0.45).rgb;
        hdr = mix(hdr, clamp(air * 0.5, 0.0, 4.0), rim * 0.78);
        float vapor = smoothstep(0.1, 1.0, ripple);
        hdr += vec3(0.48, 0.79, 1.0) * (rim * vapor * 0.24
             + 0.27 * uWind.x * windStreaks(radial));
      }
      gl_FragColor = vec4(hdr, 1.0);`);
  fs = fs.replace(b, `gl_FragColor.rgb = gradeFilmic(gl_FragColor.rgb);
      ${b}`);
  fs = fs.replace(/(\t*)\}\`?\s*$/, '$1}');
  const endIdx = fs.lastIndexOf('}');
  if (endIdx < 0) return null;
  fs = fs.slice(0, endIdx) + '  gl_FragColor.rgb += noiseValue * (uGrain / 255.0);\n  }' + fs.slice(endIdx + 1);
  m.fragmentShader = fs;
  Object.assign(pass.uniforms, {
    uSceneDepth: { value: null }, uDepthParams: { value: new THREE.Vector4() },
    uPixel: { value: new THREE.Vector2() },
    uTurn: { value: new THREE.Vector3() }, uTravel: { value: new THREE.Vector3() },
    uMotion: { value: new THREE.Vector4() },
    uWind: { value: new THREE.Vector2() },
    uHeat: airUniforms.uMirage,
    uFocal: { value: new THREE.Vector2() }, uMoving: { value: false },
    uAltitude: { value: 0 }, uVigInt: { value: 0.18 }, uVigSm: { value: 0.45 },
    uGrain: { value: 0.85 }
  });
  m.needsUpdate = true;
  return pass;
}

function applyComposerTier(tier) {
  if (!composer) return;
  if (!outputPassRef) { composer._tier = tier; return; }
  const high = tier === 'high';
  const u = outputPassRef.uniforms;
  if (GPU) composer.setTier(high);
  u.uVigInt.value = high ? 0.16 : 0.14;
  if (bloomPass) {
    const hdr = composer.renderTarget2.texture.type === THREE.HalfFloatType;
    bloomPass.strength = hdr ? (high ? .14 : .11) : .17;
    bloomPass.radius = high ? 0.62 : 0.5;
    bloomPass.threshold = hdr ? 1.24 : 0.89;
  }
  if (fxaaPass) fxaaPass.enabled = true;
  composer._tier = tier;
}

function alignSceneTarget() {
  // Render scene + bloom in linear HDR, then grade into the smaller RGBA8
  // target for FXAA. Keep the targets aligned even if a pass is disabled.
  if (!GPU && composer && composer.readBuffer !== composer.renderTarget2) composer.swapBuffers();
}

const lastRotation = new THREE.Quaternion();
const localRotation = new THREE.Quaternion();
const lastPosition = new THREE.Vector3();
let motionView = null;
let lastThirdPerson;

function updateMotion(dt, flying) {
  const u = outputPassRef?.uniforms;
  if (!u?.uTurn) return;
  const jet = flying && getJetState();
  const car = gameState.inCar && vehicles[gameState.activeCarIndex];
  const view = jet ? (jet.cameraMode ? 'cockpit' : 'flight') : car || 'foot';
  const turn = u.uTurn.value, travel = u.uTravel.value;
  const projection = camera.projectionMatrix.elements;
  u.uFocal.value.set(projection[0] * 0.5, projection[5] * 0.5);
  localRotation.copy(camera.quaternion).invert();
  travel.subVectors(camera.position, lastPosition).applyQuaternion(localRotation);
  localRotation.multiply(lastRotation);
  const active = gameState.screen === 'playing' && gameState.settings.graphics !== 'low';
  const wind = u.uWind.value;
  wind.x = 0;
  if (active && motionView === view && lastThirdPerson === gameState.thirdPerson && dt > 0 && dt < 0.12 &&
      Math.abs(localRotation.w) > 0.96 && travel.length() < 2 + dt * 430) {
    // Fixed shutter duration keeps blur independent of display refresh.
    turn.set(localRotation.x, localRotation.y, localRotation.z)
      .multiplyScalar(-Math.sign(localRotation.w) * 0.014 / dt).clampLength(0, 0.028);
    const speed = Math.abs(jet ? jet.speed : car ? car.speed : 0);
    const fast = jet ? THREE.MathUtils.smoothstep(speed, 65, 235) : THREE.MathUtils.smoothstep(speed, 8, 70);
    const sonic = jet ? supersonicBlend(jet) : 0;
    const boost = car?.nitroActive && !gameState.isPassenger ? 1 : 0;
    // Extend the sample spacing while keeping the original tap thresholds.
    const shutter = 0.002 + (jet ? 0.008 : 0.013) * fast + 0.007 * sonic;
    const limit = THREE.MathUtils.clamp(composer.renderTarget2.height * 0.034, 16, 38);
    u.uMotion.value.set(0.25 + fast * 0.65 + sonic * 0.4,
      limit * (1 + fast * 0.8 + sonic + boost * 0.4), sonic / 420,
      1.5 + fast * 0.45 + sonic * 0.2 + boost * 0.55);
    const airflow = jet?.type === 'jet' || car ? fast : 0;
    wind.x = airflow * (0.32 + 0.12 * boost + 0.16 * sonic);
    wind.y += dt * (0.8 + 1.7 * airflow + sonic);
    travel.multiplyScalar(shutter / dt).clampLength(0, (speed + 9) * shutter);
  } else {
    turn.setScalar(0);
    travel.setScalar(0);
  }
  u.uMoving.value = turn.lengthSq() > 1e-8 || travel.lengthSq() > 1e-6;
  lastThirdPerson = gameState.thirdPerson;
  motionView = active ? view : null;
  lastPosition.copy(camera.position);
  lastRotation.copy(camera.quaternion);
}

function renderComposerAligned() {
  alignSceneTarget();
  if (outputPassRef) {
    const target = composer.renderTarget2;
    const u = outputPassRef.uniforms;
    if (!GPU) u.uSceneDepth.value = target.depthTexture;
    u.uPixel.value.set(1 / target.width, 1 / target.height);
    u.uDepthParams.value.set(camera.near, 1 - camera.near / camera.far,
      2 / (target.height * camera.projectionMatrix.elements[5]), composer._tier === 'high' ? 1 : 0);
  }
  composer.render();
  if (outputPassRef) captureCarPaint(renderer, camera, composer.renderTarget2);
}

let outputPassRef = null;
function initComposer() {
  if (GPU) {
    composer = createGPUComposer(renderer, scene, camera, airUniforms.uMirage);
    outputPassRef = vignettePass = composer.output;
    applyComposerTier(gameState.settings.graphics);
    syncComposerSize();
    return;
  }
  try {
    const probe = buildGradedOutputPass();
    if (!probe) { console.warn('[boot] OutputPass layout changed; using legacy post chain.'); initComposerLegacy(); return; }
    composer = new EffectComposer(renderer, createComposerRenderTarget());
    if (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')) {
      composer.renderTarget2.texture.type = THREE.HalfFloatType;
    }
    composer.renderTarget1.depthBuffer = false;
    composer.renderTarget2.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(2, Math.round((window.innerWidth || 2) * 0.5)), Math.max(2, Math.round((window.innerHeight || 2) * 0.5))),
      0.28, 0.5, 0.92);
    const bloomSetSize = bloomPass.setSize.bind(bloomPass);
    bloomPass.setSize = (w, h) => bloomSetSize(Math.max(2, Math.round(w * 0.5)), Math.max(2, Math.round(h * 0.5)));
    // Limit hot pixels before the blur, at bloom resolution. The output
    // shader already sanitizes the full-resolution scene before tone mapping.
    const filter = bloomPass.materialHighPassFilter;
    filter.fragmentShader = filter.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );',
      `vec4 texel = texture2D( tDiffuse, vUv );
       texel.rgb = mix(vec3(0.0), min(texel.rgb, vec3(6.0)), greaterThanEqual(texel.rgb, vec3(0.0)));`);
    bloomPass.highPassUniforms.smoothWidth.value = 0.28;
    composer.addPass(bloomPass);
    outputPassRef = probe;
    composer.addPass(outputPassRef);
    fxaaPass = new ShaderPass(FXAAShader);
    composer.addPass(fxaaPass);
    vignettePass = { uniforms: outputPassRef.uniforms, get enabled() { return false; }, set enabled(_v) {} };
    applyComposerTier(gameState.settings?.graphics || 'medium');
    syncComposerSize();
  } catch (e) {
    console.warn('[boot] Post-processing unavailable; using direct render.', e);
    try { composer?.dispose?.(); } catch (_) {}
    composer = null; bloomPass = null; vignettePass = null; fxaaPass = null; outputPassRef = null;
  }
}

const DYN_STEPS = [1, 0.88, 0.77, 0.67, 0.6];
let dynLevel = DYN_STEPS.indexOf(renderScale.dyn);
let dynEma = 16.7;
let dynLastNow = 0;
let dynNoDropUntil = 0;
let dynNoRaiseUntil = 0;
let dynUpWait = 8000;
let dynLastUp = -1e9;
let dynSlowFrames = 0;
// Sample sparsely. Drain the timestamp queries asynchronously through
// Three's frame loop, without waiting for the queue on the render thread.
let gpuTimer, timingPending = false, nextTiming = 0;
let gpuMs = 0, gpuSamples = 0, sampledScale = 0;
function beginGpuSample(now) {
  if (!GPU || timingPending || now < nextTiming || !renderer.backend.hasTimestamp) return false;
  nextTiming = now + 133;
  gpuTimer ??= new GPU.GPUTimer(renderer);
  gpuTimer.begin();
  return true;
}
function endGpuSample() {
  const scale = renderScale.dyn;
  timingPending = true;
  gpuTimer.end().then(result => {
    if (!result || !(result.delta > 0) || scale !== renderScale.dyn) return;
    if (sampledScale !== scale) { sampledScale = scale; gpuSamples = 0; }
    const ms = Math.min(result.delta, 40);
    gpuMs = gpuSamples ? gpuMs + (ms - gpuMs) * .25 : ms;
    gpuSamples++;
    renderScale.gpuMs = result.delta;
  }).catch(() => { nextTiming = Infinity; }).finally(() => { timingPending = false; });
}
function updateViewRange() {
  setRenderDistance(gameState.settings.renderDistance);
  return updateRenderDistanceUniform({menu: GPU && gameState.screen === 'start'});
}
function adaptResolution(now) {
  if (
    blackDiag.bypassDynRes ||
    (gameState.screen !== 'playing' && gameState.screen !== 'start') ||
    (!windowFocused && multiplayer.mode === 'single')
  ) {
    dynLastNow = now;
    dynSlowFrames = 0;
    return;
  }
  if (dynLastNow === 0) {
    dynLastNow = now;
    return;
  }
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
  // A single streaming hitch must not trigger another hitch resizing every
  // post target. Count sustained slow frames, but bound their EMA contribution.
  if (raw > 40) {
    if (++dynSlowFrames < 3) return;
    raw = 40;
  } else {
    dynSlowFrames = 0;
  }
  dynEma += (raw - dynEma) * 0.05;
  const timed = sampledScale === renderScale.dyn && gpuSamples >= 4;
  // Include margin for presentation. At vsync 16.67 ms alone gives no
  // indication of whether there is headroom for the next pixel count.
  const nextScale = DYN_STEPS[Math.max(0, dynLevel - 1)];
  const headroom = !timed || gpuMs * (nextScale / renderScale.dyn) ** 2 < 14;
  // Fewer pixels cannot fix CPU-bound frames; resizing would only hitch and blur.
  if (((dynEma > 18.2 && (!timed || gpuMs > 11)) || (timed && gpuMs > 16.1)) && dynLevel < DYN_STEPS.length - 1 && now >= dynNoDropUntil) {
    if (now - dynLastUp < 12000) dynUpWait = Math.min(60000, dynUpWait * 2);
    // Skip an intermediate allocation under sustained severe overload.
    dynLevel = Math.min(DYN_STEPS.length - 1, dynLevel + (GPU && dynSlowFrames >= 5 ? 2 : 1));
    setDynamicResolution(DYN_STEPS[dynLevel]);
    dynNoDropUntil = now + 900; dynNoRaiseUntil = now + dynUpWait; dynEma = 16.7;
  } else if (headroom && dynEma < 16.95 && dynLevel > 0 && now >= dynNoRaiseUntil) {
    if (now - dynLastUp > 24000) dynUpWait = Math.max(8000, Math.round(dynUpWait * 0.5));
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
    // EffectComposer.setPixelRatio already resizes every post pass.
    // Depth and color attachments must use identical integer pixel sizes.
    renderer.getDrawingBufferSize(_sizeV);
    if (GPU) { composer.setSize(_sizeV.x, _sizeV.y); return; }
    if (composer._pixelRatio !== 1) composer.setPixelRatio(1);
    composer.setSize(_sizeV.x, _sizeV.y);
    if (fxaaPass) fxaaPass.material.uniforms['resolution'].value.set(1 / _sizeV.x, 1 / _sizeV.y);
    const gl = renderer.getContext();
    renderer.setRenderTarget(composer.renderTarget1);
    const ok1 = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(composer.renderTarget2);
    const ok2 = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    composer._fboOk = ok1 && ok2;
    if (!composer._fboOk && composer.renderTarget2.texture.type === THREE.HalfFloatType) {
      composer.renderTarget2.dispose();
      composer.renderTarget2.texture.type = THREE.UnsignedByteType;
      composer._w = -1;
      applyComposerTier(composer._tier || 'high');
      syncComposerSize();
    }
  }
}

function refreshMaterials(root){
  applySurfacePBRDetail(root,{allowMaps:false});
  if (gameState.settings.graphics !== 'low') applySmoothShading(root, gameState.settings.graphics);
}
let orbitStart = 0;
// Start-menu tour: [x, z, look height, orbit radius, camera height].
// The first stop (null) is the original home-district view.
const MENU_SHOTS = [null,
  [CATHEDRAL.x, CATHEDRAL.z, 16, 105, 48],   // St. Aura Cathedral
  [2340, 640, 18, 120, 58],   // Tokyo Tower
  [248, 1465, 10, 135, 62],   // Los Aura Airport
  [984, -70, 8, 100, 46],     // Jungle temple
  [50, 1680, 24, 145, 70]     // Nuclear facility
];
const SHOT_SECONDS = 12, SHOT_FADE = .9;
function menuShotPose(shot, t) {
  const [x, z, look, radius, height] = shot;
  const ground = planHeight(x, z), ang = .8 + t * .025;
  const cx = x + Math.cos(ang) * radius, cz = z + Math.sin(ang) * radius;
  camera.position.set(cx, Math.max(ground + height, planHeight(cx, cz) + 25), cz);
  camera.lookAt(x, ground + look, z);
}
function positionMenuCamera(elapsed) {
  const index = Math.floor(elapsed / SHOT_SECONDS) % MENU_SHOTS.length;
  const t = elapsed % SHOT_SECONDS, shot = MENU_SHOTS[index];
  if (shot) menuShotPose(shot, t);
  else {
    const ang = GPU ? .12 * Math.sin(elapsed * .18) : elapsed * .16;
    camera.position.set(Math.cos(ang) * 76, 36 + Math.sin(elapsed * 0.4) * 3, Math.sin(ang) * 76 - 24);
    camera.lookAt(0, 6, -32);
  }
  // Dip to black around each cut. The very first view has no fade-in.
  const edge = elapsed < SHOT_FADE ? SHOT_FADE : Math.min(t, SHOT_SECONDS - t);
  const fade = document.getElementById('menu-fade');
  if (fade) fade.style.opacity = Math.max(0, 1 - edge / SHOT_FADE).toFixed(3);
  setStreamFocus(shot ? { x: shot[0], y: planHeight(shot[0], shot[1]), z: shot[1] } : null);
  updateMenuVehicles();
}

const openingViews = [[-1.15, .62, -.79, -1.13, 2.2, -.66],
    [38, 1.3, -.74, 38.04, 2.4, -.74],
    [2, 1.8, 1.4, -1, 1, 0], [7, 2, -3, 11, 1, 0],
    [9, 2, -3, 8, 1.15, 0], [4, 2, -3, 6, 1, 0],
    [-1.49, 1.73, 1.4, .25, 1, 0], [6.15, 1.65, -2.45, 2.7, 1.24, 0],
    [4.35, 1.6, .04, 16, 1.6, .04]];

async function prepareOpeningShots(samples) {
  const { x, y, z } = STARTER_HOME;
  const target = renderer.getRenderTarget();
  const savedPosition = tpRig.position.clone(), savedVisible = tpRig.visible;
  const savedFP = fpRoot.visible;
  const savedCamera = camera.clone(false);
  const savedSky = skyGroup.position.clone();
  // Reuse the live camera's render objects and bind groups. A cloned
  // camera only primes pipelines and leaves the first actual draw cold.
  try {
    camera.far = Math.min(camera.far, 180);
    camera.fov = 90;
    camera.updateProjectionMatrix();
    updateSunPosition(STARTER_HOME);
    // Jungle and eastern skyline use separate canopy, stone and building
    // pipelines. Compile them before a fast aircraft crosses a district.
    const aerial = [
      [790,155,-270, 1210,32,-230],  // Highland ruins and kapok groves
      [1490,180,-190, 2130,30,-90]   // Eastern city and coastal forest
    ];
    for (const shot of MENU_SHOTS) {
      if (!shot) continue;
      menuShotPose(shot, 0);
      aerial.push([...camera.position.toArray(), shot[0], planHeight(shot[0], shot[1]) + shot[2], shot[1]]);
    }
    const views = [...openingViews, ...aerial];
    for (const [index, view] of views.entries()) {
      const flight = index >= openingViews.length;
      await updateLoadingProgress(97, flight ? 'Preparing flight shaders' :
        'Preparing opening view ' + (index + 1) + ' / ' + openingViews.length);
      const [cx, cy, cz, tx, ty, tz] = view;
      if (flight) {
        camera.position.set(cx,cy,cz);
        camera.lookAt(tx,ty,tz);
      } else {
        camera.position.set(x + cx, y + cy, z + cz);
        camera.lookAt(x + tx, y + ty, z + tz);
      }
      if (index === openingViews.length - 1) {
        camera.far = Math.max(FAR_GROUND_MIN, Math.ceil(getRenderDistance() * 1.06));
        camera.updateProjectionMatrix();
      }
      // The menu normally parks the starter bicycle and nearby vehicles.
      // Select the same geometry the cut will actually draw.
      updateMenuVehicles();
      desert.update(0, 0, camera.position, []);
      updateGrass(0);
      skyGroup.position.copy(camera.position);
      tpRig.position.set(x - .3, y + .08, z);
      tpRig.visible = index === 2 || index === openingViews.length - 3;
      fpRoot.visible = index === openingViews.length - 1;
      updateDetailCull(camera, renderScale.dyn);
      beginWorldView(worldRoot, camera, index === 0 ? sunLight : null);
      try {
        renderer.setRenderTarget(composer?.renderTarget2 ?? null);
        if (index === 2) await renderer.compileAsync(samples, camera, scene);
        await renderer.compileAsync(scene, camera);
        // Driver specialization, texture uploads and the sun depth pass
        // occur on submission. Exercise each cut while the loader is up.
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(target);
        endWorldView(worldRoot);
      }
      await yieldToMain();
    }
  } finally {
    tpRig.position.copy(savedPosition);
    tpRig.visible = savedVisible;
    fpRoot.visible = savedFP;
    tpRig.updateMatrixWorld(true);
    camera.position.copy(savedCamera.position);
    camera.quaternion.copy(savedCamera.quaternion);
    camera.fov = savedCamera.fov;
    camera.far = savedCamera.far;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    updateMenuVehicles();
    desert.update(0, 0, camera.position, []);
    updateGrass(0);
    skyGroup.position.copy(savedSky);
    updateSunPosition(null);
    updateDetailCull(camera, renderScale.dyn);
  }
}

async function prepareNativeView() {
  const slice = makeSlicer(6);
  refreshMaterials(prewarmAmbulance());
  prepareVehicleEffects(() => {});
  const spawn = starterSpawn();
  await prepareIntroCells(spawn, slice);
  flushMaterials(scene, refreshMaterials);
  const samples = new THREE.Group();
  samples.position.set(spawn.x, spawn.y, spawn.z);
  const grass = [];
  collectGrassPrograms(mesh => {
    mesh.frustumCulled = false;
    samples.add(mesh);
    grass.push(mesh);
  });
  await prepareNearbyRigs(object => {
    if (!object.parent) {
      refreshMaterials(object);
      samples.add(object);
    }
  }, slice, spawn);
  await prepareLocalTextures();

  // Project once. Native compileAsync queues the visible geometry and
  // schedules creation of GPU pipelines; the hierarchy can be restored
  // immediately while nearby colliders are created in parallel.
  let compiling;
  beginWorldView(worldRoot, camera, sunLight);
  try {
    if (composer) renderer.setRenderTarget(composer.renderTarget2);
    let lastPercent = -1;
    compiling = renderer.compileAsync(scene, camera, null, ({loaded, total}) => {
      const percent = Math.floor(100 * loaded / total);
      if (percent <= lastPercent) return;
      lastPercent = percent;
      window.dispatchEvent(new CustomEvent('loading-progress', {
        detail: {percent: 96, status: 'Preparing city shaders (' + percent + '%)'}
      }));
    });
  } finally {
    renderer.setRenderTarget(null);
    endWorldView(worldRoot);
  }
  await Promise.all([compiling, prepareSpawnPhysics(slice, spawn)]);
  await updateLoadingProgress(97, 'Preparing opening views');
  setCullMaxDist(updateRenderDistanceUniform() * 1.03);
  try { await prepareOpeningShots(samples); }
  finally {
    samples.clear();
    for (const mesh of grass) {
      mesh.dispose();
      mesh.geometry.dispose();
    }
    setCullMaxDist(updateViewRange() * 1.03);
  }
  await updateLoadingProgress(98, 'Preparing reflections');
  await warmupWater(renderer, camera, scene);
  if (composer) {
    composer.warmup();
    captureCarPaint(renderer, camera, composer.renderTarget2, true);
    primeCoast();
    preparedCoast.add(gameState.settings.graphics);
  }
  // Restore the menu's shadow and post-processing attachments before reveal.
  updateDetailCull(camera, renderScale.dyn);
  beginWorldView(worldRoot, camera, sunLight);
  try {
    if (composer) renderComposerAligned();
    else renderer.render(scene, camera);
  } finally {
    renderer.setRenderTarget(null);
    endWorldView(worldRoot);
  }
}

async function prepareFirstView() {
  positionMenuCamera(0);
  updateTimeCycle(0, 0);
  skyGroup.position.copy(camera.position);
  setCullMaxDist(updateViewRange() * 1.03);
  updateDetailCull(camera, renderScale.dyn);
  if (GPU) {
    await prepareNativeView();
    return;
  }
  const frustum = new THREE.Frustum();
  const materials = new Map(), textures = new Set(), objects = [];
  function collect(o) {
    if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite)) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    let fresh = false;
    for (const m of list) {
      if (!m?.visible) continue;
      const variant = o.isInstancedMesh ? (o.instanceColor ? 4 : 2) : o.isSkinnedMesh ? 8 : 1;
      const seen = materials.get(m) || 0;
      if (seen & variant) continue;
      materials.set(m, seen | variant);
      fresh = true;
      for (const key of ['map', 'normalMap', 'bumpMap', 'roughnessMap', 'alphaMap', 'emissiveMap']) {
        const tex = m[key];
        if (tex?.image?.width && !tex.isRenderTargetTexture && !tex.isVideoTexture) textures.add(tex);
      }
    }
    if (fresh) objects.push(o);
  }
  // Snapshot only the opening view. Never keep the world hierarchy culled
  // across a yield or compile hidden districts and vehicle interiors.
  beginWorldView(worldRoot, camera, null);
  try {
    scene.updateMatrixWorld();
    frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    scene.traverseVisible(o => {
      if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite)) return;
      if (o.frustumCulled && !(o.isSprite ? frustum.intersectsSprite(o) : frustum.intersectsObject(o))) return;
      collect(o);
    });
  } finally { endWorldView(worldRoot); }

  // Both cinematics cut to the house outside the opening camera's frustum.
  // Gather one representative per material/mesh variant across those shots.
  const shot = camera.clone(false);
  const { x, y, z } = STARTER_HOME;
  shot.fov = 90;
  shot.far = Math.max(FAR_GROUND_MIN, Math.ceil(updateRenderDistanceUniform() * 1.06));
  shot.updateProjectionMatrix();
  for (const [cx, cy, cz, tx, ty, tz] of openingViews) {
    shot.position.set(x + cx, y + cy, z + cz);
    shot.lookAt(x + tx, y + ty, z + tz);
    updateDetailCull(shot);
    beginWorldView(worldRoot, shot, null);
    try {
      worldRoot.updateMatrixWorld();
      frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(shot.projectionMatrix, shot.matrixWorldInverse), shot.coordinateSystem);
      worldRoot.traverseVisible(o => {
        if (o.isMesh && (!o.frustumCulled || frustum.intersectsObject(o))) collect(o);
      });
    } finally {
      endWorldView(worldRoot);
      updateDetailCull(camera, renderScale.dyn);
    }
    await yieldToMain();
  }

  // compileAsync starts linking immediately. Match RenderPass's output
  // color space and light set so opening the menu reuses the programs.
  const pending = [];
  const slice = makeSlicer(6);
  // Both player cameras start hidden on the menu.
  tpRig.traverse(collect);
  fpRoot.traverse(collect);
  const ambulance = prewarmAmbulance();
  refreshMaterials(ambulance);
  ambulance.traverse(collect);
  prepareHideout()?.traverse(collect);
  // These are hidden on the menu, but can enter the view in a single frame.
  for (const cell of getStreamCells()) {
    if (cell.group && cell.mode === 'lod' &&
        (cell.x - x) ** 2 + (cell.z - z) ** 2 < (cell.r + 45) ** 2) {
      cell.group.traverse(collect);
      await slice();
    }
  }
  // Warm material variants from one of each nearby fleet model. A proxy
  // can be visible during loading even though its full chassis is hidden.
  const fleet = new Set();
  for (const v of vehicles) {
    const shape = v.lod?.geometries[0]?.attributes.position;
    if (shape && !fleet.has(shape)) {
      fleet.add(shape);
      v.root.traverse(collect);
    } else if (v.isBicycle) v.root.traverse(collect);
  }
  worldRoot.getObjectByName('LampPools')?.traverse(collect);
  worldRoot.getObjectByName('Streetlamp halos')?.traverse(collect);
  // The canopy material first appears as the introductory camera turns.
  // Warm it even if the station was outside the sampled frusta.
  for (const rec of allPlacements().values()) {
    if (rec.prefab === 'gas_station') rec.object?.traverse(collect);
  }
  for (const child of worldRoot.children) if (child.userData.persistentFX) collect(child);
  prepareVehicleEffects(collect);
  collectGrassPrograms(collect);
  await prepareNearbyRigs(collect, slice, starterSpawn());
  for (const tex of textures) {
    renderer.initTexture(tex);
    await slice();
  }
  if (renderer.compileAsync) {
    for (let i = 0; i < objects.length; i += 12) {
      const batch = objects.slice(i, i + 12);
      const selection = {
        traverseVisible() {}, // target scene already supplies all lights
        traverse(visit) { batch.forEach(visit); }
      };
      try {
        if (composer?._fboOk) renderer.setRenderTarget(composer.renderTarget2);
        pending.push(renderer.compileAsync(selection, camera, scene).catch(err => console.warn('[shader]', err)));
      } finally { renderer.setRenderTarget(null); }
      // Keep driver compilation bounded. Enqueuing the whole city at
      // once can saturate the GPU process and stall unrelated tabs.
      if (pending.length >= 3) {
        await Promise.all(pending);
        pending.length = 0;
        const percent = Math.round(100 * Math.min(1, (i + 12) / objects.length));
        await updateLoadingProgress(95 + percent * 0.03, `Preparing shaders and textures (${percent}%)`);
      }
      await slice();
    }
  }
  await updateLoadingProgress(98, 'Preparing nearby physics');
  // Populate spawn colliders while the GPU links programs. No simulation
  // time elapses during loading.
  await prepareSpawnPhysics(slice, starterSpawn());
  await Promise.all(pending);
  // Compile the post chain separately from the first scene submission.
  // It reads a cleared target and never draws over the loading screen.
  if (composer?._fboOk) {
    const renderPass = composer.passes[0];
    const wasScreen = composer.renderToScreen;
    try {
      renderer.setRenderTarget(composer.renderTarget2);
      renderer.clear();
      renderer.setRenderTarget(null);
      renderPass.enabled = false;
      composer.renderToScreen = false;
      renderComposerAligned();
      // FXAA has a separate sRGB program for the default framebuffer.
      if (fxaaPass && renderer.compileAsync) {
        renderer.setRenderTarget(null);
        const screen = new THREE.Scene();
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2), fxaaPass.material);
        screen.add(quad);
        try { await renderer.compileAsync(screen,camera); }
        finally { quad.geometry.dispose(); }
      }
    } finally {
      renderPass.enabled = true;
      composer.renderToScreen = wasScreen;
      renderer.setRenderTarget(null);
    }
  }
  // Driver specialization and vertex uploads still occur on the first
  // actual draw. Exercise the spawn views offscreen before handing over.
  const target = new THREE.WebGLRenderTarget(128,72, {
    type: composer?.renderTarget2?.texture.type ?? THREE.UnsignedByteType
  });
  const previous = renderer.getRenderTarget();
  // Draw one actual fleet proxy in the sun pass. compileAsync only
  // prepares color materials and the menu may have no nearby traffic.
  const proxy = renderer.shadowMap.enabled && vehicles.find(v => v._lodProxy)?._lodProxy;
  const caster = proxy && new THREE.Mesh(proxy.geometry, proxy.material);
  try {
    if (caster) {
      caster.castShadow = true;
      caster.frustumCulled = false;
      caster.position.copy(sunLight.target.position);
      scene.add(caster);
      renderer.shadowMap.needsUpdate = true;
    }
    for (const [cx,cy,cz,tx,ty,tz] of [...views, [5,1.7,0,30,1.7,0]]) {
      shot.position.set(x+cx,y+cy,z+cz);
      shot.lookAt(x+tx,y+ty,z+tz);
      updateDetailCull(shot);
      beginWorldView(worldRoot, shot, null);
      try {
        renderer.setRenderTarget(target);
        renderer.render(scene,shot);
      } finally {
        endWorldView(worldRoot);
        renderer.setRenderTarget(previous);
        caster?.removeFromParent();
      }
      await nextFrame();
    }
  } finally {
    caster?.removeFromParent();
    renderer.setRenderTarget(previous);
    target.dispose();
    updateDetailCull(camera, renderScale.dyn);
    if (renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
  }
  await warmupWater(renderer, camera, scene);
  if (gameState.settings.graphics !== 'low') {
    await updateLoadingProgress(98.5, 'Preparing the coast');
    primeCoast();
    preparedCoast.add(gameState.settings.graphics);
  }
}

// An upgrade in Settings must prepare the same reflection and refraction
// passes as a cold start on High. Do this once per quality level.
const preparedCoast = new Set();
async function prepareCoastTier(tier) {
  if (tier === 'low' || preparedCoast.has(tier)) return;
  preparedCoast.add(tier);
  try {
    await warmupWater(renderer, camera, scene);
    if (tier === gameState.settings.graphics) primeCoast();
    else preparedCoast.delete(tier);
  } catch (err) {
    preparedCoast.delete(tier);
    console.warn('[water] Tier warmup failed', err);
  }
}

// compileAsync does not exercise driver specialization for the oblique
// reflection camera or first use of a depth texture. Submit the two real
// capture passes and a small offscreen sea view while the loader is up.
function primeCoast() {
  const position = camera.position.clone(), orientation = camera.quaternion.clone();
  const previous = renderer.getRenderTarget(), sky = skyGroup.position.clone();
  const target = new (GPU ? GPU.RenderTarget : THREE.WebGLRenderTarget)(128,72, {
    type: composer?.renderTarget2?.texture.type ?? THREE.UnsignedByteType
  });
  try {
    const views = GPU ? [[64,161]] : [[0,64],[64,161]];
    for (const [x,z] of views) {
      camera.position.set(x,2.25,z);
      camera.lookAt(x,.25,z+24);
      skyGroup.position.copy(camera.position);
      updateDetailCull(camera, renderScale.dyn);
      syncWaterAtmosphere();
      renderer.setRenderTarget(target);
      if (GPU) {
        primeWaterView(renderer, scene, camera, beginWorldView, endWorldView);
        continue;
      }
      beginWorldView(worldRoot, camera, null);
      try {
        renderWaterPrePasses(renderer, scene, camera, {beginWorldView, endWorldView});
        renderer.render(scene,camera);
      } finally {
        endWorldView(worldRoot);
      }
    }
  } finally {
    renderer.setRenderTarget(previous);
    target.dispose();
    skyGroup.position.copy(sky);
    camera.position.copy(position);
    camera.quaternion.copy(orientation);
    camera.updateMatrixWorld();
    updateDetailCull(camera, renderScale.dyn);
    syncWaterAtmosphere();
    if (renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
  }
}

function animate(now) {
  requestAnimationFrame(animate);
  if (document.hidden) {
    skipFrame();
    lastTime = now;
    dynLastNow = now;
    dynSlowFrames = 0;
    return;
  }
  const measure=timing() && gameState.screen==='playing' && (windowFocused || multiplayer.mode!=='single');
  if(!measure)skipFrame();
  const simStart=measure?performance.now():0;
  const rawDt = (now - lastTime) / 1000;
  const dt = rawDt > 0 ? Math.min(0.05, rawDt) : 0;
  lastTime = now;
  if (mechanicFrame(renderer,camera,vehicles[gameState.activeCarIndex],dt)) {
    skipFrame();
    return;
  }
  adaptResolution(now);
  const elapsed = now * 0.001;
  updateFoliage(dt);            
  if (animatedWaterTex) {
    animatedWaterTex.offset.x = (elapsed * 0.08) % 1;
    animatedWaterTex.offset.y = (elapsed * 0.05) % 1;
  }
  if (gameState.screen === 'start') {
    if (!orbitStart) orbitStart = elapsed;
    positionMenuCamera(elapsed - orbitStart);
    updateWorldStream();
  } else {
    setStreamFocus(null);
    const fade = document.getElementById('menu-fade');
    if (fade && fade.style.opacity !== '0') fade.style.opacity = '0';
  }
  if (gameState.screen === 'playing' && (windowFocused || multiplayer.mode !== 'single')) {
    stepPhysics(dt);
    updateAircraft(dt, elapsed);
    desert.update(dt,elapsed,camera.position,vehicles);
    updateMissionNavigation();
    updateStreet(dt);
    updateCityTraffic(dt);
    updatePawn();
    updateAmbulance(dt);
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
    matchFrame(dt);
    sendMultiplayerState(performance.now());
    flushMaterials(scene,refreshMaterials);
  }
  sfx.updateMusic();
  sfx.updateScene(camera, vehicles, dt, false, windowFocused || multiplayer.mode !== 'single');
  skyGroup.position.copy(camera.position);
  updateTimeCycle(dt, elapsed);
  if (!AT.on) updateSunPosition(gameState.screen === 'start' ? null : player);
  updateDoors(dt);
  updateWeather(dt, elapsed, { bio });
  if (!meteorDrop.active) updateGrass(elapsed);
  const flyingNow = isAircraftFlying();
  const rdEff = updateViewRange();
  updateSunLensFlare();
  updateMotion(rawDt, flyingNow);
  setCullMaxDist(rdEff * 1.03);
  if (!flyingNow) {
    const farGround = Math.max(FAR_GROUND_MIN, Math.ceil(rdEff * 1.06));
    if (camera.far !== farGround) {
      camera.far = farGround;
      camera.updateProjectionMatrix();
    }
  }
  if (skyGroup && (_skyFlagTick = (_skyFlagTick + 1) % 90) === 1) {
    skyGroup.traverse((o) => { if (!o.userData.noDetailCull) o.userData.noDetailCull = true; });
  }
  updateWorldWobble(elapsed, 0);
  updateDetailCull(camera, renderScale.dyn);
  updatePropPlacement();
  updateMoonBase(camera);
  const space = updateOrbitalView(renderer, camera, {
    active: gameState.screen === 'playing' && !AT.on,
    flying: flyingNow,
    target: composer?.renderTarget2 ?? null
  });

  if (!AT.on && scene.fog?.isFogExp2) {
    const safeBaseDensity = Number.isFinite(bio?.groundDensity) ? bio.groundDensity : 0.00084;
    updateHeightFog(camera, scene.fog, { baseDensity: safeBaseDensity });
    if (!Number.isFinite(scene.fog.density) || scene.fog.density < 0) {
      scene.fog.density = 0.00084;
    }
    if (!Number.isFinite(scene.fog.color.r) || !Number.isFinite(scene.fog.color.g) || !Number.isFinite(scene.fog.color.b)) {
      scene.fog.color.copy(airUniforms.uAirHorizon.value);
    }
  }
  if (!AT.on) skyEnv?.updateSky();
  envTimer += dt;
  if (envTimer >= 2.5 && !AT.on) {
    envTimer = 0;
    skyEnv?.refresh();
  }
  syncWaterAtmosphere(elapsed);
  if (gameState.screen === 'playing') projectActionPrompts(flyingNow);
  airUniforms.uAirOutdoor.value = skyGroup.visible && !AT.on ? 1 : 0;
  const eye=camera.position;
  const heat=eye.y<0 ? 0 : basinWeight(eye.x,eye.z)*airUniforms.uAirDay.value
    * (1-THREE.MathUtils.smoothstep(eye.y,210,380))*(1-THREE.MathUtils.clamp(rainMist.value,0,1));
  airUniforms.uMirage.value.set(heat,elapsed);
  if (scene.fog) airUniforms.uAirColor.value.copy(scene.fog.color);
  if (vignettePass) {
    // The orbital view darkens the sky itself; dimming the whole frame would
    // also dim the sun, moon and city lights.
    vignettePass.uniforms.uAltitude.value = 0;
    if (vignettePass.uniforms.uSpace) vignettePass.uniforms.uSpace.value = space;
  }

  if (hasTextureUpgrades()) stepProgressiveTextures(1);

  if (!Number.isFinite(renderer.toneMappingExposure) || renderer.toneMappingExposure <= 0) {
    renderer.toneMappingExposure = 1.15;
  }
  if (!Number.isFinite(scene.environmentIntensity)) {
    scene.environmentIntensity = 0.45;
  }

  if (blackDiag.bypassShadows && renderer.shadowMap.enabled) {
    renderer.shadowMap.enabled = false;
  }
  const glCtx = GPU ? null : renderer?.getContext?.();
  if (glCtx?.isContextLost?.()) return;

  renderer.info.autoReset=false;
  renderer.info.reset();
  const shadows = renderer.shadowMap.enabled && (renderer.shadowMap.needsUpdate || renderer.shadowMap.autoUpdate);
  const submitStart=measure?performance.now():0;
  updateIndoorLights(timeUniforms.uNightFactor.value);
  let mirrorReady = false;
  if (gameState.screen === 'playing') {
    try {
      updateBathroomMirror(renderer, scene, camera, {
        tier: gameState.settings.graphics, now, trace: traceSolid, worldRoot,
        beginWorldView, endWorldView, cullRooms, restoreRooms, fpRoot, tpRig, player,
        firstPerson: fpRoot.visible && !gameState.thirdPerson
      });
      mirrorReady = true;
    } catch (error) {
      if (!animate._mirrorErrLogged) {
        animate._mirrorErrLogged = true;
        console.warn('[mirror] Reflection render failed:', error);
      }
    }
  }
  const sunlight=sunLight.intensity, skylight=hemiLight.intensity;
  sunLight.intensity *= 1-.81*bio.canopy;
  hemiLight.intensity *= 1-.57*bio.canopy;
  if(gameState.factoryBlackout){sunLight.intensity=0;hemiLight.intensity=.035;}
  // Applied only during this render. The finally block restores the weather lighting.
  if(gameState.tigerForm) hemiLight.intensity+=2.8*timeUniforms.uNightFactor.value;
  const timedFrame = beginGpuSample(now);
  try {
  beginWorldView(worldRoot, camera, shadows ? sunLight : null);
  cullRooms(camera, shadows ? sunLight.shadow.getFrustum() : null);
  try {
    renderWaterPrePasses(renderer, scene, camera, {
      waterLayerOnly: false,
      allowReflection: !blackDiag.bypassComposer,
      beginWorldView,
      endWorldView,
      shadowLight: shadows ? sunLight : null
    });
  } catch (waterErr) {
    if (!animate._waterErrLogged) {
      animate._waterErrLogged = true;
      console.error('[water] Pre-pass failed; continuing without water pre-pass:', waterErr);
    }
  }
  if (mirrorReady) showBathroomMirror();
  renderer.filterViewDraws = filterMainView;
  if (!composer && !animate._postTried && gameState.settings.graphics !== 'low') {
    animate._postTried = true;
    initComposer();
  }
  const useComposer = Boolean(composer) && gameState.settings?.graphics !== 'low' && !blackDiag.bypassComposer;
  prepareCarPaint(camera, useComposer && !!outputPassRef && composer._fboOk !== false);
  if (useComposer) {
    try {
      const tierNow = gameState.settings?.graphics;
      if (composer._tier !== tierNow) applyComposerTier(tierNow);
      syncComposerSize();
      if (composer._fboOk === false) {
        renderer.render(scene, camera);
      } else {
        renderComposerAligned();
      }
    } catch (err) {
      if (!animate._composerErrLogged) {
        animate._composerErrLogged = true;
        console.error('[render] EffectComposer aborted mid-frame; falling back to direct render:', err);
      }
      blackDiag.bypassComposer = true;
      renderer.setRenderTarget(null);
      try {
        renderer.render(scene, camera);
      } catch (shadowErr) {
        blackDiag.bypassShadows = true;
        renderer.shadowMap.enabled = false;
        renderer.render(scene, camera);
      }
    }
  } else {
    renderer.render(scene, camera);
  }

  // Compare the same visible objects on diagnostic retries.
  if (gameState.screen === 'playing' && gameState.settings?.graphics !== 'low') {
    blackDiag.tick = (blackDiag.tick + 1) % 180;
    if (!GPU && !blackDiag.reported && pollBlackFrame(glCtx,blackDiag.tick===0)) {
      blackDiag.reported = true;
      diagnoseAndRecoverBlackFrame();
    }
  }
  } finally {
    if (timedFrame) endGpuSample();
    sunLight.intensity=sunlight;hemiLight.intensity=skylight;
    renderer.filterViewDraws = null;
    hideBathroomMirror();
    endWorldView(worldRoot);
    restoreRooms();
  }
  if(measure)sample(now,submitStart-simStart,performance.now()-submitStart);
}

function filterMainView(target, view, draws) {
  if (target === scene && view === camera && gameState.screen === 'playing') {
    filterViewDraws(view, draws);
    trimBoxDraws(draws.opaque);
    batchVisibleInstances(draws.opaque, view);
  }
}

let _progressMax = 0;
let _lastPaintWait = 0;
async function updateLoadingProgress(percent, status) {
  const safePercent = Number.isFinite(percent) ? percent : _progressMax;
  const value = Math.max(_progressMax, Math.max(0, Math.min(100, Math.round(safePercent))));
  _progressMax = value;
  window.dispatchEvent(new CustomEvent('loading-progress', { detail: { percent: value, status } }));
  const now = performance.now();
  if (now - _lastPaintWait > 100) {
    await nextFrame();
    _lastPaintWait = performance.now();
  } else {
    await yieldToMain();
  }
}

// Image decoding runs off the main thread, so use more of the cores there are.
const DECODES = Math.max(3, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));

async function boot() {
  void initOcclusion();

  await updateLoadingProgress(5, 'Initializing graphics');
  try {
    if (document.fonts && typeof document.fonts.load === 'function') {
      const sample = 'ÁÉÍÓÚÑ¡¿•–—°·';
      const loads = ['700 16px "Chakra Petch"', '600 16px "Chakra Petch"', '700 16px "Archivo Narrow"']
        .map((f) => document.fonts.load(f, sample));
      // Fetch fonts alongside world construction. The menu uses font-display:swap.
      Promise.allSettled(loads);
    }
  } catch (e) {          }
  await initEngine();
  installDetailCull(renderer);
  configureRendererAndLighting();
  await updateLoadingProgress(18, 'Loading game data');
  applyLevelParams(levelData);
  preloadRegisteredTextures(levelData);
  preloadBoundAudio(levelData);
  await updateLoadingProgress(22, 'Starting physics engine');
  const physicsStartedAt = performance.now();
  let physicsInitFailed = false;
  let physicsInitError;
  let physicsTimeoutId;
  const physicsTimeout = new Promise((resolve, reject) => {
    physicsTimeoutId = setTimeout(() => reject(new Error('Physics WebAssembly did not initialize within 45 seconds. Check network and WebAssembly support, then reload.')), 45000);
  });
  const physicsReady = Promise.race([initPhysics(), physicsTimeout])
    .catch((error) => {
      physicsInitFailed = true;
      physicsInitError = error;
    })
    .finally(() => clearTimeout(physicsTimeoutId));
  await updateLoadingProgress(30, 'Building Sunnyvale');
  await Promise.all([terrainReady,loadRedrockModels()]);
  await buildWorldAsync(levelData, {
    register: true,
    afterStatic: () => applyGraphicsTier(gameState.settings?.graphics || 'medium'),
    onProgress: (done, total, step, frac) => updateLoadingProgress(30 + Math.round((frac ?? (done / Math.max(total, 1))) * 32), `Building world (${step})`)
  });
  await updateLoadingProgress(62, 'Finalizing physics');
  const texturesReady = stepProgressiveTextures(DECODES);
  await physicsReady;
  if (physicsInitFailed) {
    const reason = physicsInitError?.message || String(physicsInitError);
    throw new Error(`Physics initialization failed: ${reason}`);
  }
  console.info(`[boot] Physics initialized in ${Math.round(performance.now() - physicsStartedAt)} ms`);
  await initGrassAsync({ onProgress: (done, total) => updateLoadingProgress(62 + Math.round((done / Math.max(total, 1)) * 10), 'Planting foliage') });
  await updateLoadingProgress(74, 'Sunnyvale Beach built');
  registerGasPumps(Array.from(allPlacements().values()).flatMap(rec => rec.anchors.pumpPoints ?? []));
  await buildCityTrafficAsync({ onProgress: (done, total) => updateLoadingProgress(74 + Math.round((done / Math.max(total, 1)) * 7), 'Spawning city traffic') });
  await spawnStarterBicycle();
  desert=seedDesert(scene);
  initAircraft();
  await updateLoadingProgress(82, 'Preparing aircraft');
  buildSewerRats();
  prewarmWildlife();
  await prepareAmbulanceFleet();
  prepareHideout();
  await updateLoadingProgress(83, 'Warming up game systems');
  await updateLoadingProgress(84, 'Preparing game systems');
  await texturesReady;
  const moreTextures = stepProgressiveTextures(DECODES);
  syncEquippedMeshes();
  installStreet();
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
  await moreTextures;
  const lastTextures = stepProgressiveTextures(DECODES);
  await updateLoadingProgress(90, 'Baking sky reflections');
  updateTimeCycle(0, 0);
  updateSunPosition(null);
  skyEnv = makeSkyEnvironment(renderer, scene, skyCanopy());
  skyEnv.refresh();
  await yieldToMain();
  await lastTextures;
  // Finish queued image decodes and CPU bump-map generation before gameplay.
  // Yield between batches so the loader can still paint.
  while (hasTextureUpgrades()) {
    await stepProgressiveTextures(DECODES);
    await yieldToMain();
  }
  await applySurfacePBRDetailAsync(scene, { allowMaps: true, onProgress: (done, total) => updateLoadingProgress(91 + Math.round((done / Math.max(total, 1)) * 4), 'Tuning surface materials') });
  if (gameState.settings?.graphics !== 'low') applySmoothShading(scene, gameState.settings.graphics);
  registerPerfSources({worldBoxes,npcs,vehicles,streamStats});
  watchMaterials();
  if (gameState.settings.graphics !== 'low') { animate._postTried = true; initComposer(); }

  await updateLoadingProgress(95, 'Preparing shaders and textures');
  // The workshop has a separate scene and PMREM. The native renderer
  // initializes it when a vehicle approaches the bay.
  if (!GPU) await prepareMechanic(renderer,vehicles);
  try { await prepareFirstView(); }
  catch (err) { console.warn('[boot] Falling back to on-demand preparation', err); }
  initQuickTransport();
  // Do not hand a backlog of loading work to the first interactive frame.
  if (GPU) await renderer.backend.device.queue.onSubmittedWorkDone();
  onGraphicsTier(prepareCoastTier);
  await updateLoadingProgress(99, 'Finishing setup');

  window.addEventListener('blur', () => {
    windowFocused = false;
  });
  window.addEventListener('focus', () => {
    windowFocused = true;
    lastTime = performance.now();
    dynLastNow = lastTime;
    dynSlowFrames = 0;
  });
  document.addEventListener('visibilitychange', () => {
    lastTime = performance.now();
    dynLastNow = lastTime;
    dynSlowFrames = 0;
    if (document.hidden && sfx.ctx && sfx.ctx.state === 'running') sfx.ctx.suspend().catch(() => {});
    else if (!document.hidden && sfx.ctx && sfx.ctx.state === 'suspended' && gameState.screen === 'playing') sfx.ctx.resume().catch(() => {});
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth <= 0 || window.innerHeight <= 0) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    resizeRenderer();
    if (gameState.settings?.graphics !== 'low') syncComposerSize();
  });
  window.addEventListener('pagehide', (e) => {
    if (e.persisted) return;
    composer?.dispose?.();
    skyEnv?.dispose?.();
    disposeWaterSystem();
    composer = null;
    bloomPass = null;
    fxaaPass = null;
    vignettePass = null;
    outputPassRef = null;
    skyEnv = null;
  });
  await updateLoadingProgress(100, 'Ready');
  window.dispatchEvent(new Event('game-ready'));
  requestAnimationFrame(animate);
  void renderQuickTransportPreviews();
}

boot().catch((err) => {
  if (recoverRenderer(err)) return;
  console.error(err);
  const loadingScreen = document.getElementById('loading-screen');
  if (loadingScreen) loadingScreen.classList.add('is-hidden');
  const banner = document.getElementById('error-banner');
  if (banner) {
    banner.textContent = `Initialization error: ${err?.message || String(err)}. Please refresh to retry.`;
    banner.style.display = 'block';
  }
});
