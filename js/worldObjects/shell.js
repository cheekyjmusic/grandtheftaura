import { registerWalls } from '../breach.js';
// =============================================================================
// worldObjects/shell.js — SHARED BUILDING SHELL TOOLKIT
//
// Every walk-in structure in the game is the same five moves:
//   floor slab · back wall · two side walls · two front segments + door header
//   · five matching colliders.
// shell() does exactly that, once. Callers add only what makes them unique.
//
// Colliders are ALWAYS explicit and returned, never inferred from geometry.
//
// GRAPHICS OVERLAY (Part 2) — also hosts the zero/low-cost lighting helpers:
//   makeSkyEnvironment()      PMREM sky env-map (throttled refresh, never/frame)
//   applySurfacePBRDetail()   roughness noise + envMapIntensity tuning pass
//   upgradeSceneFog()         FogExp2 with legacy near/far compatibility
//   tuneBaseLighting()        ambient/hemisphere rebalance + shadow bias setup
// =============================================================================
import * as THREE from 'three';
import { GPU } from '../gpu.js';
import { effectMaterial, panoramaNodes, hdriDomeNodes } from '../gpuAtmosphere.js';
import { weatherPanoramaNodes } from '../gpuWeather.js';
import { enterableZones, gameState, mapShapes, terrainH, under } from '../state.js';
import { setBrightnessBumpEnabled, detailSurface } from '../assets.js';
import { makeMat, realWindowGlassMat, skyShaderMaterial, sunDisc, worldRoot } from '../engine.js';
import { registerDoor } from '../doors.js';
import { UNIT_BOX, flushInstances, addSolidBox, makeBox, resolveMat, signBoxMaterials } from '../worldkit.js';
import { maxTerrainOver } from '../worldTerrain.js';
import { makeSlicer } from '../yield.js';
import { airUniforms, skyRadiance } from '../renderDistance.js';

export const hexStr = (c) => '#' + new THREE.Color(c).getHexString();

/** Resolve a founding height: number | 'terrain' | 'maxTerrain+0.12' | fallback. */
export function foundY(spec, x, z, w, d, fallback = 0.18) {
  if (Number.isFinite(spec)) return spec;
  if (typeof spec === 'string') {
    const s = spec.trim();
    const m = /^maxTerrain([+-]\d+(?:\.\d+)?)?$/.exec(s);
    if (m) return maxTerrainOver(x - w / 2, x + w / 2, z - d / 2, z + d / 2) + (m[1] ? Number(m[1]) : 0);
    if (s === 'terrain') return terrainH(x, z);
  }
  return fallback;
}

// Cache identical sign face material arrays so repeated labels (ENTRANCE,
// RESTROOMS, GATE, ESCALATOR, ...) share one CanvasTexture + materials instead
// of allocating a fresh canvas / GPU texture per sign.
const neonMatCache = new Map();

/** Cached neon sign face. Kit owns the texture; disposal skips it. */
export function neon(parent, text, x, y, z, bg = '#0f172a', fg = '#f8fafc', w = 4.4, h = 1.1, o = {}) {
  const key = `${text}|${bg}|${fg}|${w}|${h}`;
  let mats = neonMatCache.get(key);
  if (!mats) {
    mats = signBoxMaterials(text, bg, fg);
    neonMatCache.set(key, mats);
  }
  return makeBox(parent, w, h, 0.22, x, y, z, mats,
    { name: `Sign: ${text}`, ...o });
}

// Window panes are the one non-unit geometry here — cache them by size.
const paneCache = new Map();
function pane(w, h) {
  const k = `${w.toFixed(3)}|${h.toFixed(3)}`;
  let g = paneCache.get(k);
  if (!g) {
    g = new THREE.PlaneGeometry(w, h);
    g.userData.shared = true;
    g.userData.paneOffset = 0.012;
    paneCache.set(k, g);
  }
  return g;
}

/** Wall segment with a real rectangular cutout, glass on both faces. */
export function wallWithWindow(parent, width, height, thick, winW, winH, winY, wallMat, mullions = true) {
  const g = new THREE.Group();
  winW = Math.min(winW, width - 0.2);
  const sideW = Math.max(0.1, (width - winW) / 2);
  const botH = Math.max(0.1, winY - winH / 2);
  const topH = Math.max(0.1, height - (winY + winH / 2));
  const trim = resolveMat('white');
  makeBox(g, sideW, height, thick, -(winW / 2 + sideW / 2), height / 2, 0, wallMat, { cast: true, recv: true });
  makeBox(g, sideW, height, thick, winW / 2 + sideW / 2, height / 2, 0, wallMat, { cast: true, recv: true });
  makeBox(g, winW, botH, thick, 0, botH / 2, 0, wallMat, { cast: true, recv: true });
  makeBox(g, winW, topH, thick, 0, winY + winH / 2 + topH / 2, 0, wallMat, { cast: true });
  makeBox(g, winW + 0.16, 0.08, thick + 0.12, 0, winY - winH / 2, 0, trim);
  const pg = pane(winW, winH);
  const out = new THREE.Mesh(pg, realWindowGlassMat);
  out.position.set(0, winY, 0.012);
  const inn = new THREE.Mesh(pg, realWindowGlassMat);
  inn.position.set(0, winY, -0.012);
  inn.rotation.y = Math.PI;
  g.add(out, inn);
  if (mullions) {
    makeBox(g, winW, 0.05, 0.06, 0, winY, 0, trim);
    makeBox(g, 0.05, winH, 0.06, 0, winY, 0, trim);
  }
  parent.add(g);
  return g;
}

/** Extruded gable roof, overhanging on all four sides. */
export function gableRoof(parent, w, d, y, roofH, overhang, mat) {
  const shape = new THREE.Shape();
  shape.moveTo(-(w / 2 + overhang), 0);
  shape.lineTo(w / 2 + overhang, 0);
  shape.lineTo(0, roofH);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d + overhang * 2, bevelThickness: .018, bevelSize: .018, bevelSegments: 1
  });
  geo.translate(0, 0, -(d / 2 + overhang));
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

// Collapse the static frame pieces into building-local batches. Leave
// breakable panes and doors as individual interactive objects.
function batchShellWalls(root, floor) {
  const groups = new Map();
  root.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(root.matrixWorld).invert();
  root.traverse(mesh => {
    if (mesh === floor || mesh.geometry !== UNIT_BOX || mesh.isInstancedMesh || Array.isArray(mesh.material) || mesh.material.transparent) return;
    const key = mesh.material.id + ':' + Number(mesh.castShadow);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(mesh);
  });
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const transforms = meshes.map(mesh => new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld));
    flushInstances(root, UNIT_BOX, meshes[0].material, transforms, {
      cast: meshes[0].castShadow, recv: true
    });
    for (const mesh of meshes) mesh.removeFromParent();
  }
}

/**
 * The shared shell. Returns the group, its five wall colliders, and a `solid()`
 * helper so callers add their own colliders to the SAME returned array.
 *
 * back  'solid' | [winW, winH, winY]
 * side  null    | [winW, winH, winY]
 * front null    | [winW, winH, winY] | 'auto'   (auto = segW - 1.0)
 */
export function shell(o) {
  const {
    parent = worldRoot, x, z, y = 0.18, w, d, h, t = 0.36,
    doorW = 2.6, doorH = 2.85, wallMat, name,
    back = 'solid', side = null, front = null, mullions = true,
    floorMat = null, floorT = 0.08, tag = 'wall',
    door = true, doorStyle = 'wood', doorColor = 0x6b4a2f
  } = o;
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.userData.studioName = name || 'Building';
  parent.add(g);
  const boxes = [];
  const minX = x - w / 2, maxX = x + w / 2, minZ = z - d / 2, maxZ = z + d / 2;
  const solid = (x0, x1, y0, y1, z0, z1, tg, climb) => {
    const b = addSolidBox(x0, x1, y0, y1, z0, z1, tg, climb);
    boxes.push(b);
    return b;
  };
  const floor = floorMat && makeBox(g, w - 0.2, floorT, d - 0.2, 0, floorT / 2, 0, floorMat, { recv: true });

  // --- back ---------------------------------------------------------------
  const bz = -d / 2 + t / 2;
  if (back === 'solid') {
    makeBox(g, w, h, t, 0, h / 2, bz, wallMat, { cast: true });
  } else {
    const bg = new THREE.Group();
    bg.position.set(0, 0, bz);
    wallWithWindow(bg, w, h, t, back[0], back[1], back[2], wallMat, mullions);
    g.add(bg);
  }
  solid(minX, maxX, y, y + h, minZ, minZ + t, tag, false);

  // Only the pane disappears on impact. Keep masonry and mullions indexed.
  function glazedWall(side, fixed, start, end, left, right, count) {
    const { showroom, height = 4.35 } = o.glazing;
    const piece=(a,b,low,high,depth,mat,kind=tag)=>{
      const mid=(a+b)/2, span=b-a;
      const cx=side?fixed:mid, cz=side?mid:fixed;
      const bw=side?depth:span, bd=side?span:depth;
      makeBox(g,bw,high-low,bd,cx,(high+low)/2,cz,mat);
      const box = solid(x+cx-bw/2,x+cx+bw/2,y+low,y+high,z+cz-bd/2,z+cz+bd/2,kind,false);
      if (showroom && kind === 'window_glass') box.showroom = true;
    };
    piece(start,left,0,h,t,wallMat);
    piece(right,end,0,h,t,wallMat);
    piece(left,right,height,h,t,wallMat);
    if (!showroom) piece(left,right,0,.1,t,wallMat);
    const step=(right-left)/count;
    for(let i=0;i<count;i++){
      const a=left+i*step;
      piece(a,a+.1,showroom ? 0 : .1,height,t,o.glazing.frame);
      piece(a+.1,a+step,showroom ? 0 : .1,height,.09,o.glazing.glass,'window_glass');
    }
  }

  // --- sides --------------------------------------------------------------
  for (const s of [-1, 1]) {
    const sx = s * (w / 2 - t / 2);
    if(o.glazing){
      if (o.glazing.showroom) glazedWall(true,sx,-d/2+t,d/2-t,-12,14,3);
      else glazedWall(true,sx,-d/2+t,d/2-t,.7,d/2-1.6,5);
      continue;
    }
    if (side) {
      const sg = new THREE.Group();
      sg.position.set(sx, 0, 0);
      sg.rotation.y = -s * Math.PI / 2;
      wallWithWindow(sg, d - t * 2, h, t, side[0], side[1], side[2], wallMat, mullions);
      g.add(sg);
    } else {
      makeBox(g, t, h, d, sx, h / 2, 0, wallMat, { cast: true });
    }
    solid(s < 0 ? minX : maxX - t, s < 0 ? minX + t : maxX, y, y + h, minZ, maxZ, tag, false);
  }

  // --- front segments + door header ---------------------------------------
  const fz = d / 2 - t / 2, segW = (w - doorW) / 2;
  const frontSpec = front === 'auto'
    ? [Math.max(0.4, segW - 1.0), h * 0.42, h * 0.45]
    : front;
  for (const s of [-1, 1]) {
    const px = s * (doorW / 2 + segW / 2);
    if(o.glazing){
      glazedWall(false,fz,px-segW/2,px+segW/2,px-segW/2+1.5,px+segW/2-1.5,o.glazing.showroom ? 3 : 4);
      continue;
    }
    if (frontSpec) {
      const fg = new THREE.Group();
      fg.position.set(px, 0, fz);
      wallWithWindow(fg, segW, h, t, frontSpec[0], frontSpec[1], frontSpec[2], wallMat, mullions);
      g.add(fg);
    } else {
      makeBox(g, segW, h, t, px, h / 2, fz, wallMat, { cast: true });
    }
    solid(s < 0 ? minX : x + doorW / 2, s < 0 ? x - doorW / 2 : maxX, y, y + h, maxZ - t, maxZ, tag, false);
  }
  const hh = h - doorH;
  if (hh > 0.01) makeBox(g, doorW, hh, t, 0, doorH + hh / 2, fz, wallMat);
  batchShellWalls(g, floor);
  registerWalls(g, boxes, floor);
  // Openable leaf (F). Very wide bays (showrooms) stay open on purpose.
  if (door && doorW <= 3.6) {
    g.userData.shellDoor = `shell:${name || 'b'}:${x.toFixed(1)},${z.toFixed(1)}`;
    registerDoor({
      id: g.userData.shellDoor,
      x, y, z: z + fz, yaw: 0, w: doorW, h: doorH,
      kind: doorW > 2.3 ? 'double' : 'single', style: doorStyle, color: doorColor
    });
  }

  return { g, boxes, solid, minX, maxX, minZ, maxZ, segW, fz, x, z, y, w, d, h, t, doorW };
}

/** Flat roof slab + its climbable collider, in one call. */
export function flatRoof(S, mat, { over = 0.6, thick = 0.36, lift = 0, tag = 'roof' } = {}) {
  const { g, w, d, h, y, minX, maxX, minZ, maxZ, solid } = S;
  makeBox(g, w + over, thick, d + over, 0, h + lift + thick / 2, 0, mat, { cast: true });
  solid(minX, maxX, y + h + lift, y + h + lift + thick, minZ, maxZ, tag, true);
}

export function zone(name, minX, maxX, minZ, maxZ, lighting) {
  enterableZones.push({ minX, maxX, minZ, maxZ, name, lighting });
}

export function mapRect(x, z, w, d, color, border, enterable = false) {
  mapShapes.push({ x, z, w, d, color, border, enterable });
}

export function wallMat(hex, repeatX = 4, repeatY = 2) {
  return makeMat(hex, { texType: 'siding', repeatX, repeatY, bumpScale: 0.015 });
}

// =============================================================================
// PART 2 — GRAPHICS & LIGHTING OVERLAY (zero / low FPS cost)
// =============================================================================

// The environment has only broad lobes. Draw the live sky once into a
// panorama, then reuse both targets on refresh. fromScene() in r170 always
// allocates a new 256px/face capture and renders six views.
export function makeSkyEnvironment(renderer, scene, canopy) {
  const baked = GPU && canopy;
  const originalSky = skyShaderMaterial.fragmentNode;
  const uniforms = baked ? canopy.material.uniforms : {};
  const width = baked ? 768 : 512;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const RenderTarget = GPU ? GPU.RenderTarget : THREE.WebGLRenderTarget;
  const panorama = new RenderTarget(width, width / 2, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false
  });
  if (baked) panorama.texture.wrapS = THREE.RepeatWrapping;
  const ground = new THREE.Color();
  const groundTint = new THREE.Color(0x776a5c);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), effectMaterial(baked ? weatherPanoramaNodes : panoramaNodes, {
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { ...uniforms, ...airUniforms, ground: { value: ground } },
    vertexShader: `
      varying vec2 coord;
      void main() {
        coord = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 coord;
      uniform vec3 ground;
      ${skyRadiance}
      void main() {
        vec2 a = (coord - 0.5) * vec2(6.2831853, 3.14159265);
        vec3 d = vec3(cos(a.x) * cos(a.y), sin(a.y), sin(a.x) * cos(a.y));
        vec3 sky = skyRadiance(d);
        // The direct light supplies the sharp highlight. Keep a wider,
        // cloud-attenuated glow in glossy surfaces without a second hard sun.
        sky += uAirGlow * (1.45 * pow(clamp(dot(d, uAirSun), 0.0, 1.0), 480.0)) * smoothstep(0.0, 0.06, d.y);
        gl_FragColor = vec4(mix(sky, ground, smoothstep(0.0, 0.42, -d.y)), 1.0);
      }
    `
  }));
  quad.frustumCulled = false;
  let rt = null, lastRefresh = -Infinity;
  const lastHorizon = new THREE.Color(), lastSun = new THREE.Vector3();
  let lastBake = -Infinity, lastFlash = 0;
  // Reuse the HDR sky between frames, including in water and mirrors.
  // Keep the costlier roughness convolution on its own slow clock.
  function updateSky(force = false) {
    if (!force && (!baked || under())) return;
    const now = performance.now();
    const flash = uniforms.uLightning?.value ?? 0;
    if (!force && now - lastBake < 250 && Math.abs(flash - lastFlash) < .12) return;
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(panorama);
      renderer.render(quad, camera);
      lastBake = now;
      lastFlash = flash;
    } finally {
      renderer.setRenderTarget(previous);
    }
  }
  function refresh() {
    if (rt && under()) return;
    const now = performance.now();
    const horizon = airUniforms.uAirColor.value, sun = airUniforms.uAirSun.value;
    const drift = Math.abs(horizon.r - lastHorizon.r) + Math.abs(horizon.g - lastHorizon.g)
                + Math.abs(horizon.b - lastHorizon.b);
    const moved = lastSun.distanceToSquared(sun);
    // Re-capture after time jumps, and follow the sun even at constant noon colour.
    if (rt && drift < 0.8 && moved < 0.5 && (now - lastRefresh < 12000 ||
        (drift < 0.10 && (airUniforms.uAirDay.value < 0.05 || moved < 0.0225)))) return;
    const daylight = THREE.MathUtils.smoothstep(horizon.r + horizon.g + horizon.b, 0.06, 0.8);
    ground.copy(groundTint).multiplyScalar(0.10 + 0.90 * daylight);
    updateSky(true);
    if (!rt && baked) {
      hdriDomeNodes(skyShaderMaterial, panorama.texture, sunDisc.material);
      canopy.userData.inPanorama = true;
      canopy.visible = false;
    }
    rt = pmrem.fromEquirectangular(panorama.texture, rt);
    scene.environment = rt.texture;
    lastRefresh = now;
    lastSun.copy(sun);
    lastHorizon.copy(horizon);
  }

  function dispose() {
    if (scene.environment === rt?.texture) scene.environment = null;
    rt?.dispose();
    pmrem.dispose();
    if (baked) {
      skyShaderMaterial.fragmentNode = originalSky;
      skyShaderMaterial.needsUpdate = true;
      sunDisc.material.opacityNode = null;
      sunDisc.material.needsUpdate = true;
      delete canopy.userData.inPanorama;
    }
    panorama.dispose();
    quad.geometry.dispose();
    quad.material.dispose();
  }
  return { refresh, updateSky, dispose };
}

// --- Procedural roughness detail + envMapIntensity tuning -------------------
let pbrNoiseTex = null;
const pbrSeen = new WeakSet();

function getPBRNoiseTex() {
  if (pbrNoiseTex) return pbrNoiseTex;
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4;
      const n = Math.sin(x * 0.31) * Math.sin(y * 0.27) * 0.5
        + Math.sin((x + y) * 0.11) * 0.3
        + (Math.random() - 0.5) * 0.55;
      // Roughness maps multiply the base value. Keep dry masonry near matte.
      const v = Math.max(227, Math.min(255, Math.round(248 + n * 16)));
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 5);
  t.anisotropy = 4;
  pbrNoiseTex = t;
  return t;
}

/**
 * Scene-wide PBR pass.
 *   glass  (transparent, opacity < 0.6)  -> envMapIntensity 1.35
 *   metal  (metalness >= 0.55)           -> envMapIntensity 1.15
 *   rough  (roughness >= 0.68: roads, asphalt, concrete) -> envMapIntensity 0.5
 *          + procedural roughnessMap so sunlight grazes streets unevenly.
 *   road markings (high roughness, bright color) -> envMapIntensity 0.25 to prevent neon glow
 *
 * Both passes fill missing surface maps once. Extra roughness maps are boot-only.
 */
export function applySurfacePBRDetail(root, { allowMaps = false } = {}) {
  if (!root) return 0;
  setBrightnessBumpEnabled(gameState.settings?.graphics !== 'low');
  root.userData.bumpPassDone = true;
  let n = 0;
  // Allocation-free: the old version built a throwaway [o.material] array for every node of the
  // scene on every pass (tens of thousands of arrays -> GC churn each time it re-scanned).
  const handle = (m) => {
    if (!m || pbrSeen.has(m) || !(m.isMeshStandardMaterial || m.isMeshPhongMaterial || m.isMeshLambertMaterial)) return;
    pbrSeen.add(m);
    detailSurface(m);
    if (!m.isMeshStandardMaterial || m.userData.authoredPBR) return;
    n++;
    const roughness = m.roughness ?? 1;
    const metalness = m.metalness ?? 0;
    const isBright = m.color && (m.color.r > 0.85 && m.color.g > 0.85 && m.color.b > 0.85);
    
    if (m.transparent && m.opacity < 0.6) {
      m.envMapIntensity = 1.35;
    } else if (metalness >= 0.55) {
      m.envMapIntensity = 1.15;
    } else if (roughness >= 0.68) {
      // Road markings (bright white/yellow lines) get very low envMapIntensity
      // to prevent the "neon glow" effect while keeping roads properly lit
      m.envMapIntensity = isBright ? 0.25 : 0.5;
      if (allowMaps && !m.roughnessMap && m.map && !m.normalMap?.userData.surfaceNormal) {
        m.roughnessMap = getPBRNoiseTex();
        m.needsUpdate = true;
      }
    } else {
      m.envMapIntensity = 0.85;
    }
  };
  root.traverse((o) => {
    const mt = o.material;
    if (!mt) return;
    if (Array.isArray(mt)) { for (let i = 0; i < mt.length; i++) handle(mt[i]); } else handle(mt);
  });
  return n;
}

/**
 * Async variant of applySurfacePBRDetail: identical material logic, but yields
 * across animation frames in batches of 80 so the boot-time material pass no
 * longer stalls the loading screen. Materials are collected first (marking them
 * in pbrSeen) so a mid-pass interruption can never double-process a material.
 */
export async function applySurfacePBRDetailAsync(root, { allowMaps = false, onProgress = null } = {}) {
  if (!root) return 0;
  // Brightness-derived bump maps are a medium/high feature (low tier keeps the cheapest shaders).
  setBrightnessBumpEnabled(gameState.settings?.graphics !== 'low');
  root.userData.bumpPassDone = true;
  const pending = [];
  root.traverse((o) => {
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      if (!m || pbrSeen.has(m) || !(m.isMeshStandardMaterial || m.isMeshPhongMaterial || m.isMeshLambertMaterial)) continue;
      pbrSeen.add(m);
      pending.push(m);
    }
  });
  // Time-sliced (was: 80 materials per animation frame, i.e. one ~16-33 ms wait per 80 cheap
  // property writes). Progress is reported at most every ~60 ms.
  const slice = makeSlicer(10);
  let lastReport = performance.now();
  for (let i = 0; i < pending.length; i += 80) {
    const end = Math.min(i + 80, pending.length);
    for (let j = i; j < end; j++) {
      const m = pending[j];
      detailSurface(m);
      if (!m.isMeshStandardMaterial || m.userData.authoredPBR) continue;
      const roughness = m.roughness ?? 1;
      const metalness = m.metalness ?? 0;
      const isBright = m.color && (m.color.r > 0.85 && m.color.g > 0.85 && m.color.b > 0.85);
      if (m.transparent && m.opacity < 0.6) {
        m.envMapIntensity = 1.35;
      } else if (metalness >= 0.55) {
        m.envMapIntensity = 1.15;
      } else if (roughness >= 0.68) {
        m.envMapIntensity = isBright ? 0.25 : 0.5;
        if (allowMaps && !m.roughnessMap && m.map && !m.normalMap?.userData.surfaceNormal) {
          m.roughnessMap = getPBRNoiseTex();
          m.needsUpdate = true;
        }
      } else {
        m.envMapIntensity = 0.85;
      }
    }
    if (await slice() && onProgress && performance.now() - lastReport > 60) {
      lastReport = performance.now();
      await onProgress(end, pending.length);
    }
  }
  if (onProgress) await onProgress(pending.length, pending.length);
  return pending.length;
}

/**
 * Ensure scene.fog is FogExp2. Idempotent: if the engine already created a
 * FogExp2 (player.js drives .density in the sewers), it is kept untouched.
 * If a legacy linear Fog exists, it is converted with a near/far compatibility
 * shim so any system still writing fog.far keeps working (mapped to density).
 * Enhanced with height-based fog for more atmospheric depth.
 */
export function upgradeSceneFog(scene, { density = 0.00096 } = {}) {
  const old = scene.fog;
  if (old && old.isFogExp2) return old;
  const color = old && old.color ? old.color.clone() : new THREE.Color(0xb8d4ea);
  let d = density;
  if (old && Number.isFinite(old.far) && old.far > 0) {
    d = THREE.MathUtils.clamp(2.0 / old.far, 0.0008, 0.02);
  }
  const fog = new THREE.FogExp2(0xffffff, d);
  fog.color.copy(color);
  let far = old && Number.isFinite(old.far) ? old.far : 2.0 / d;
  Object.defineProperty(fog, 'far', {
    configurable: true,
    get: () => far,
    set: (v) => {
      far = v;
      if (Number.isFinite(v) && v > 0) fog.density = THREE.MathUtils.clamp(2.0 / v, 0.0004, 0.05);
    }
  });
  Object.defineProperty(fog, 'near', { configurable: true, get: () => 0, set: () => {} });
  scene.fog = fog;
  return fog;
}

/**
 * Height-based fog modifier - call each frame for atmospheric depth.
 * Creates the illusion of volumetric fog without the performance cost.
 */
export function updateHeightFog(camera, fog, { baseDensity = 0.00096, heightFalloff = 0.003, minFactor = 0.18 } = {}) {
  if (!fog || !fog.isFogExp2) return 1;
  // Guard against a NaN/negative camera height (bad transform / spawn glitch):
  // treat it as ground level so the multiplier can never blow up or go negative.
  let camY = Number(camera.position.y);
  if (!Number.isFinite(camY) || camY < 0) camY = 0;
  const camHeight = camY;
  // Never fully clear the air: keep a floor factor so biome haze and
  // atmosphere stay readable even from high altitude. `baseDensity` is the
  // biome ground density, so this scales it rather than overwriting it.
  let factor = camHeight <= 20
    ? 1
    : minFactor + (1 - minFactor) * Math.exp(-(camHeight - 20) * heightFalloff);
  if (!Number.isFinite(factor)) factor = 1;
  factor = THREE.MathUtils.clamp(factor, minFactor, 1);
  // A NaN/negative base density would poison the fog; fall back to the default.
  let base = Number(baseDensity);
  if (!Number.isFinite(base) || base < 0) base = 0.00096;
  let density = base * factor;
  if (!Number.isFinite(density) || density < 0) density = base;
  // Hard cap so extreme values can never wash the frame into flat black.
  fog.density = Math.min(0.02, density);
  return factor;
}

/**
 * Base lighting rebalance: low ambient (~0.12) for richer contrast on shaded
 * faces, hemisphere with cool sky tint + warm ground bounce. Shadow acne fix
 * (bias / normalBias) is applied here too so it survives graphics-tier changes.
 * Also adds a subtle fill light for better depth perception.
 */
export function tuneBaseLighting(scene, sunLight, hemiLight) {
  scene.traverse((o) => { if (o.isAmbientLight) o.intensity = 0.055; });
  if (hemiLight) {
    hemiLight.color.set(0xbfd9ff);
    hemiLight.groundColor.set(0x9a7a55);
    hemiLight.intensity = 0.55;
  }
  if (sunLight && sunLight.shadow) {
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.03;
    // Slightly tighter shadow bounds for crisper shadows
    sunLight.shadow.camera.near = 8;
    sunLight.shadow.camera.far = 260;
    sunLight.shadow.camera.updateProjectionMatrix();
  }
  
  // The time cycle already drives sky bounce and rim lighting.
}
