import * as THREE from 'three';
import { aura, buildingLods, hooks, player, skyscrapers } from './state.js';
import { worldRoot } from './engine.js';
import { updateLodBranch } from './perfCull.js';
import { makeSlicer } from './yield.js';
import {
  addSolidBox, compilePrefab, dist2, getStreamCells, removeSolidBoxes, rngFor
} from './worldkit.js';

const CELL = 96;                            
const buckets = new Map();                 
const cells = new Map();                   
const active = new Set();                    
const inverse = new Set();                  

let opts = {
  loadPerFrame: 3,
  unloadPerFrame: 6,
  urgentRadius: 14,
  defaultOn: 54,
  defaultOff: 66,
  parent: null
};

// Resolve the world root lazily. Reading the imported `worldRoot` binding at
// module-evaluation time triggers a circular-import ReferenceError
// (engine.js -> weather.js -> worldkit.js -> worldStream.js -> engine.js), so
// every attachment is deferred until the stream actually initializes/updates.
const parentRoot = () => opts.parent || worldRoot;
let revealAll = false;
let stats = { loads: 0, unloads: 0, compiled: 0, active: 0 };

const bucketKey = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);

function indexCell(c) {
  const reach = Math.max(c.r, c.off || 0);
  const cover = Math.max(0, Math.ceil(reach / CELL));
  const cx = Math.floor(c.x / CELL), cz = Math.floor(c.z / CELL);
  c._keys = [];
  for (let ix = cx - cover; ix <= cx + cover; ix++) {
    for (let iz = cz - cover; iz <= cz + cover; iz++) {
      const k = bucketKey(ix, iz);
      let arr = buckets.get(k);
      if (!arr) { arr = []; buckets.set(k, arr); }
      arr.push(c);
      c._keys.push(k);
    }
  }
}

function unindexCell(c) {
  for (const k of c._keys || []) {
    const arr = buckets.get(k);
    if (!arr) continue;
    const i = arr.indexOf(c);
    if (i !== -1) arr.splice(i, 1);
    if (!arr.length) buckets.delete(k);
  }
  c._keys = null;
}

let lightHolder = null;
function getLightHolder() {
  if (!lightHolder) {
    lightHolder = new THREE.Group();
    lightHolder.name = 'stream-light-holder';
    lightHolder.userData.studioSelectable = false;
    lightHolder.userData.persistentFX = true;
  }
  const parent = opts.parent || worldRoot;
  if (lightHolder.parent !== parent) parent.add(lightHolder);
  return lightHolder;
}
function cellLights(c) {
  if (!c.group) return null;
  if (!c._lights) {
    const list = [];
    c.group.traverse((o) => { if (o.isPointLight) list.push(o); });
    c._lights = list;
  }
  return c._lights;
}
function parkLights(c) {
  const list = cellLights(c);
  if (!list || !list.length) return;
  const holder = getLightHolder();
  for (const l of list) {
    if (l.parent === holder) continue;
    l.userData._parkHome = l.parent;
    l.userData._parkIntensity = l.intensity;
    l.userData._parkLocal = [l.position.x, l.position.y, l.position.z];
    holder.attach(l);
    l.intensity = 0;
    l.visible = true;
  }
}
function unparkLights(c) {
  const list = c._lights;
  if (!list || !list.length) return;
  for (const l of list) {
    const home = l.userData._parkHome;
    if (!home || l.parent === home) continue;
    home.add(l);
    const pl = l.userData._parkLocal;
    if (pl) l.position.set(pl[0], pl[1], pl[2]);
    l.intensity = l.userData._parkIntensity ?? l.intensity;
  }
}
function destroyCellLights(c) {
  if (c._lights) for (const l of c._lights) l.removeFromParent();
  c._lights = null;
}

export function initWorldStream(o = {}) {
  opts = { ...opts, ...o };
  hooks.worldStreamRegister = registerCell;
  return opts;
}

export function registerCell(cell) {
  if (!cell || !cell.id) return null;
  if (cells.has(cell.id)) unregisterCell(cell.id);
  const c = {
    y: 0, band: 0, off: 0, active: false, cached: false,
    boxes: [], group: null, priority: 0, ...cell
  };
  // A non-finite cell position/radius makes dist2 NaN, so it never loads or
  // unloads and is re-scanned every frame (a Sunnyvale stream freeze).
  if (!Number.isFinite(c.x) || !Number.isFinite(c.z)) return null;
  if (!Number.isFinite(c.r) || c.r <= 0) c.r = opts.defaultOn;
  if (!c.mode) c.mode = (c.prefab || c.legacy) ? 'stream' : 'lod';
  if (c.tier === 'far') c.mode = 'inverse';
  if (c.mode !== 'stream' && c.group?.isGroup &&
      c.group.updateMatrixWorld === THREE.Object3D.prototype.updateMatrixWorld) {
    c.group.updateMatrixWorld = updateLodBranch;
  }
  c.r = Number.isFinite(c.r) ? c.r : opts.defaultOn;
  c.off = Number.isFinite(c.off) && c.off > c.r ? c.off : Math.max(c.r * 1.22, c.r + 12);

  if (c.mode === 'stream' && c.boxes.length) {
    c._pendingSolids = c.boxes.map((b) => ({
      b: [b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ], tag: b.tag, climb: b.climbable
    }));
    removeSolidBoxes(c.boxes);
    if (c.group) parkLights(c);
    if (c.group && c.group.parent) c.group.parent.remove(c.group);
  }

  // A cold start no longer reveals every cell just to capture the map.
  // Establish the same far state without constructing distant interiors.
  if(c.mode==='lod' && c.group && !c.active){
    if(wantsActive(c,dist2(player.x,player.z,c.x,c.z))) activate(c);
    else {
      parkLights(c);c.group.visible=false;
      if(c.proxyGroup)c.proxyGroup.visible=true;
      if(c.legacyRef)c.legacyRef.active=false;
    }
  }
  cells.set(c.id, c);
  if (c.mode === 'inverse') {
    inverse.add(c);
    c.active = true;
    if (c.group) c.group.visible = true;
  } else {
    indexCell(c);
  }
  return c;
}

export function unregisterCell(id) {
  const c = cells.get(id);
  if (!c) return;
  if (c.active) deactivate(c, true);
  if (c.proxyGroup && c.proxyGroup.parent) c.proxyGroup.parent.remove(c.proxyGroup);
  destroyCellLights(c);
  unindexCell(c);
  inverse.delete(c);
  active.delete(c);
  cells.delete(id);
}

export function adoptKitCells() {
  let n = 0;
  for (const c of getStreamCells()) if (registerCell(c)) n++;
  return n;
}

export function adoptBuildingLods() {
  let n = 0;
  for (let i = 0; i < buildingLods.length; i++) {
    const e = buildingLods[i];
    const r = Number.isFinite(e.r) ? e.r : 54;
    const off = Number.isFinite(e.off) ? e.off : Math.max(66, r * 1.22);
    if (registerCell({
      id: `lod:${i}`, x: e.x, z: e.z, group: e.group, proxyGroup: e.proxyGroup,
      mode: 'lod', r, off, legacyRef: e
    })) n++;
  }
  return n;
}

export function adoptAuraCulls() {
  let n = 0;
  const list = aura.culls || [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (registerCell({
      id: `cull:${i}`, x: c.x, z: c.z, group: c.g,
      mode: 'lod', r: c.r, off: c.r * 1.18, legacyRef: c
    })) n++;
  }
  return n;
}

export function adoptSkyscraperInteriors(makeInterior) {
  let n = 0;
  for (let i = 0; i < skyscrapers.length; i++) {
    const sk = skyscrapers[i];
    if (registerCell({
      id: `sk:${i}:lobby`, x: sk.x, z: sk.z, y: sk.baseY ?? 0.18,
      r: 56, off: 70, mode: 'stream', legacy: 'skyscraper',
      sk, makeInterior, tier: 'interior'
    })) n++;
  }
  return n;
}

export function registerTowerFloors(rec, row, meta, expand) {
  const list = expand(rec, row, meta);
  for (const c of list) registerCell(c);
  rec.floorCells = list.map((c) => c.id);
  return list.length;
}

function buildFromPrefab(c) {
  const out = { parts: [], solids: [], anchors: {}, nested: [] };
  const xf = { x: c.x, y: c.y, z: c.z, ry: c.ry || 0, s: c.s || 1 };
  compilePrefab(c.prefab, xf, out, rngFor(c.id), 0, true,
    { w: c.w, d: c.d, ry: c.ry, s: c.s, floorH: c.floorH });
  const g = new THREE.Group();
  g.userData.studioName = `stream:${c.id}`;
  g.userData.studioSelectable = false;
  g.userData.worldBuilt = true;
  for (const p of out.parts) {
    const m = new THREE.Mesh(p.geometry, p.material);
    m.position.set(p.x, p.y, p.z);
    m.scale.set(p.sx, p.sy, p.sz);
    m.rotation.set(p.rx, p.ry, p.rz);
    m.castShadow = !!p.cast;
    m.receiveShadow = !!p.recv;
    if (p.name) m.userData.studioName = p.name;
    g.add(m);
  }
  c.group = g;
  c._pendingSolids = out.solids;
  c.anchors = out.anchors;
  stats.compiled++;
  return g;
}

function activate(c) {
  if (c.active) return;
  if (c.mode === 'lod' || c.mode === 'inverse') {
    if (c.group) { c.group.visible = true; unparkLights(c); }
    if (c.proxyGroup) c.proxyGroup.visible = false;
    if (c.legacyRef) c.legacyRef.active = true;
    c.active = true;
    active.add(c);
    stats.loads++;
    return;
  }

  if (c.legacy === 'skyscraper') {
    const sk = c.sk;
    const baseY = sk.baseY ?? 0.18;
    let ig = sk.interiorCache;
    if (!ig) {
      ig = new THREE.Group();
      ig.position.set(sk.x, baseY, sk.z);
      ig.userData.studioSelectable = false;
      sk.interiorSpecs = c.makeInterior ? c.makeInterior(sk, ig) : [];
      sk.interiorCache = ig;
    }
    parentRoot().add(ig);
    sk.interiorGroup = ig;
    sk.interiorBoxes = (sk.interiorSpecs || []).map((b) =>
      addSolidBox(b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ, b.tag, b.climbable));
    sk.interiorLoaded = true;
    c.group = ig;
    unparkLights(c);
    c.boxes = sk.interiorBoxes;
    c.cached = true;
    c.active = true;
    active.add(c);
    stats.loads++;
    return;
  }

  if (!c.group) buildFromPrefab(c);
  if (c.group && !c.group.parent) parentRoot().add(c.group);
  if (c.group) c.group.visible = true;
  unparkLights(c);
  if (c._pendingSolids) {
    c.boxes = c._pendingSolids.map((s) =>
      addSolidBox(s.b[0], s.b[1], s.b[2], s.b[3], s.b[4], s.b[5], s.tag, s.climb));
    c._pendingSolids = null;
  } else if (c.boxes.length) {
    c.boxes = c.boxes.map((b) =>
      addSolidBox(b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ, b.tag, b.climbable));
  }
  c.cached = true;
  c.active = true;
  active.add(c);
  stats.loads++;
}

function deactivate(c, destroy = false) {
  if (!c.active && !destroy) return;
  // Streaming unloads always pass destroy=false (visibility-only cull): geometry
  // stays resident. Only teardown paths (unregister/reset) pass destroy=true and
  // truly dispose, so normal back-and-forth streaming never re-uploads buffers.
  if (c.mode === 'lod' || c.mode === 'inverse') {
    if (c.group) { parkLights(c); c.group.visible = false; }
    if (c.proxyGroup) c.proxyGroup.visible = true;
    if (c.legacyRef) c.legacyRef.active = false;
    c.active = false;
    active.delete(c);
    stats.unloads++;
    return;
  }
  if (c.legacy === 'skyscraper') {
    const sk = c.sk;
    parkLights(c);
    if (sk.interiorGroup) { parentRoot().remove(sk.interiorGroup); sk.interiorGroup = null; }
    removeSolidBoxes(sk.interiorBoxes);
    sk.interiorBoxes = [];
    sk.interiorLoaded = false;
    c.boxes = [];
    if (destroy) { destroyCellLights(c); sk.interiorCache = null; sk.interiorSpecs = null; c.group = null; c.cached = false; }
  } else {
    parkLights(c);
    if (c.group && c.group.parent) c.group.parent.remove(c.group);
    removeSolidBoxes(c.boxes);
    if (destroy && c.group) { destroyCellLights(c); c.group = null; c.cached = false; c._pendingSolids = null; }
  }
  c.active = false;
  active.delete(c);
  stats.unloads++;
}

function wantsActive(c, d2, focus = player) {
  if (!Number.isFinite(d2)) return false;
  if (revealAll) return true;
  let inRange = c.active ? d2 < c.off * c.off : d2 < c.r * c.r;
  if (c.mode === 'inverse') inRange = !inRange;
  if (!inRange) return false;
  if (c.band > 0) {
    const dy = Math.abs((focus.y || 0) - c.y);
    return dy <= (c.active ? c.band * 1.4 : c.band);
  }
  return true;
}

// Prime just the intro block without unloading the menu camera's district.
export async function prepareIntroCells(focus, slice) {
  for (const cell of nearbyCells(focus)) {
    activate(cell);
    await slice();
  }
}

function nearbyCells(focus) {
  const nearby = buckets.get(bucketKey(Math.floor(focus.x / CELL), Math.floor(focus.z / CELL)));
  return (nearby || []).filter(c => {
    const d2 = dist2(focus.x, focus.z, c.x, c.z);
    return !c.active && c.mode !== 'inverse' && d2 <= 65 ** 2 && wantsActive(c, d2, focus);
  });
}

// Load collision geometry before testing arrival points. Preview callers can
// release just the cells they activated, leaving the opening view intact.
export function primeArrivalCells(focus) {
  const loaded = nearbyCells(focus);
  const release = () => {
    for (const cell of loaded) deactivate(cell);
  };
  try {
    for (const cell of loaded) activate(cell);
  } catch (error) {
    release();
    throw error;
  }
  return release;
}

let streamFocus = null;
export function setStreamFocus(focus) { streamFocus = focus; }

export function updateWorldStream() {
  const focus = streamFocus || player;
  const px = focus.x, pz = focus.z;

  let unloaded = 0;
  const unloadLimit = Math.max(0, Math.floor(opts.unloadPerFrame));
  for (const c of active) {
    const d2 = dist2(px, pz, c.x, c.z);
    if (streamFocus || wantsActive(c, d2) || unloaded >= unloadLimit) continue;
    // Keep teardown bounded too: removing many distant cells at once can hitch
    // after a teleport or other large player-position change.
    // destroy=false keeps c.group (and its compiled geometry) cached, so crossing
    // the boundary back re-activates instantly with NO GPU buffer re-upload.
    deactivate(c);
    unloaded++;
  }

  for (const c of inverse) {
    const want = revealAll || dist2(px, pz, c.x, c.z) >= c.r * c.r;
    if (want === c.active) continue;
    c.active = want;
    if (c.group) {
      if (want) unparkLights(c); else parkLights(c);
      c.group.visible = want;
    }
    if (c.legacyRef) c.legacyRef.active = want;
  }

  const arr = buckets.get(bucketKey(Math.floor(px / CELL), Math.floor(pz / CELL)));
  if (arr && arr.length) {
    const candidates = [];
    const loadLimit = Math.max(0, Math.floor(opts.loadPerFrame));
    const urgent2 = opts.urgentRadius * opts.urgentRadius;
    const compare = (a, b) => (Number(b._urgent) - Number(a._urgent))
      || (b.priority - a.priority) || (a._d2 - b._d2);
    for (let i = 0; i < arr.length; i++) {
      const c = arr[i];
      if (c.active) continue;
      const d2 = dist2(px, pz, c.x, c.z);
      if (!wantsActive(c, d2, focus)) continue;
      c._d2 = d2;
      c._urgent = d2 < urgent2
        && (c.band === 0 || Math.abs((focus.y || 0) - c.y) <= c.band);
      if (loadLimit === 0) continue;
      let at = 0;
      while (at < candidates.length && compare(candidates[at], c) <= 0) at++;
      if (at < loadLimit) {
        candidates.splice(at, 0, c);
        if (candidates.length > loadLimit) candidates.pop();
      }
    }
    for (const c of candidates) activate(c);
  }

  stats.active = active.size;
  return stats;
}

export function primeCell(id) {
  const c = cells.get(id);
  if (c && !c.active) activate(c);
  return c || null;
}

export function prewarmLods(renderer, scene, camera) {
  if (!renderer || !scene || !camera) return { groups: 0, textures: 0 };
  const touched = [];
  const parent = opts.parent || worldRoot;

  for (const c of cells.values()) {
    const g = c.group;
    if (!g) continue;
    touched.push({ g, parent: g.parent, visible: g.visible });
    if (!g.parent) parent.add(g);
    if (!g.visible) g.visible = true;
  }

  let textures = 0;
  try {
    renderer.compile(scene, camera);
    const seen = new Set();
    const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
      'emissiveMap', 'bumpMap', 'alphaMap', 'lightMap', 'specularMap'];
    scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        if (!m) continue;
        for (const s of slots) {
          const t = m[s];
          if (t && t.isTexture && !t.isRenderTargetTexture && !seen.has(t) && t.image) {
            seen.add(t);
            try { renderer.initTexture(t); textures++; } catch (e) {     }
          }
        }
      }
    });
  } finally {
    for (const r of touched) {
      if (!r.parent && r.g.parent) r.g.parent.remove(r.g);
      r.g.visible = r.visible;
    }
  }
  return { groups: touched.length, textures };
}

/**
 * Async variant of prewarmLods. Prewarms the currently active cells around the spawn; distant
 * cached cells compile lazily when streaming activates them during play.
 *
 *  - Avoids attaching every cached world cell during boot, which can multiply the initial
 *    scene's shader and texture workload by hundreds of distant groups.
 *  - Uses renderer.compileAsync(): programs are submitted together and the driver compiles them
 *    in parallel (KHR_parallel_shader_compile) while the main thread stays responsive.
 *  - Texture uploads are time-sliced rather than "12 per animation frame".
 *  - BUG FIXED: progress used to be reported as two independent done/total passes that both
 *    mapped onto the same slice of the loading bar, so the bar jumped backwards (98% -> 95%).
 *    A single monotonic (done, total) scale is reported now.
 */
export async function prewarmLodsAsync(renderer, scene, camera, { onProgress = null } = {}) {
  if (!renderer || !scene || !camera) return { groups: 0, textures: 0 };
  const allCells = [];
  for (const c of active) if (c.group) allCells.push(c);
  const parent = opts.parent || worldRoot;
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
    'emissiveMap', 'bumpMap', 'alphaMap', 'lightMap', 'specularMap'];
  const TOTAL = 100, COMPILE_WEIGHT = 30;
  const report = async (done) => { if (onProgress) await onProgress(Math.min(TOTAL, done), TOTAL); };

  const touched = [];
  for (const c of allCells) {
    const g = c.group;
    touched.push({ g, parent: g.parent, visible: g.visible });
    if (!g.parent) parent.add(g);
    if (!g.visible) g.visible = true;
  }

  const seenTextures = new Set();
  const texturesToInit = [];
  try {
    await report(0);
    if (typeof renderer.compileAsync === 'function') {
      await renderer.compileAsync(scene, camera);
    }
    await report(COMPILE_WEIGHT);

    scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        if (!m) continue;
        for (const s of slots) {
          const t = m[s];
          if (t && t.isTexture && !t.isRenderTargetTexture && !seenTextures.has(t) && t.image) {
            seenTextures.add(t);
            texturesToInit.push(t);
          }
        }
      }
    });
  } finally {
    for (const r of touched) {
      if (!r.parent && r.g.parent) r.g.parent.remove(r.g);
      r.g.visible = r.visible;
    }
  }

  const totalTex = texturesToInit.length;
  const slice = makeSlicer(8);
  let initializedCount = 0, lastReport = performance.now();
  for (let i = 0; i < totalTex; i++) {
    try { renderer.initTexture(texturesToInit[i]); } catch (e) {     }
    initializedCount++;
    if (await slice() && performance.now() - lastReport > 60) {
      lastReport = performance.now();
      await report(COMPILE_WEIGHT + ((TOTAL - COMPILE_WEIGHT) * (i + 1)) / Math.max(totalTex, 1));
    }
  }
  await report(TOTAL);
  return { groups: allCells.length, textures: initializedCount };
}

export function revealAllCells() {
  revealAll = true;
  for (const c of cells.values()) if (!c.active) activate(c);
}

export function restoreCulling() {
  revealAll = false;
  for (const c of cells.values()) {
    if (c.mode === 'inverse') continue;
    if (!wantsActive(c, dist2(player.x, player.z, c.x, c.z))) deactivate(c);
  }
}

export function streamStats() {
  return {
    ...stats,
    cells: cells.size,
    buckets: buckets.size,
    inverse: inverse.size,
    revealAll
  };
}

export function getCell(id) { return cells.get(id) || null; }
export function activeCells() { return [...active]; }

export function resetWorldStream() {
  for (const c of cells.values()) {
    if (c.active) deactivate(c, true);
    if (c.group && c.group.parent) c.group.parent.remove(c.group);
    if (c.proxyGroup && c.proxyGroup.parent) c.proxyGroup.parent.remove(c.proxyGroup);
  }
  cells.clear();
  buckets.clear();
  active.clear();
  inverse.clear();
  stats = { loads: 0, unloads: 0, compiled: 0, active: 0 };
  revealAll = false;
  if (lightHolder) { lightHolder.removeFromParent(); lightHolder = null; }
}

export function updateBuildingLods() {      }
export function updateSkyscraperInteriors() {      }
export function updateAuraCulls() {      }

export default {
  initWorldStream, registerCell, unregisterCell, updateWorldStream, primeCell,
  adoptKitCells, adoptBuildingLods, adoptAuraCulls, adoptSkyscraperInteriors,
  registerTowerFloors, revealAllCells, restoreCulling, resetWorldStream,
  streamStats, getCell, activeCells, prewarmLods
};

// Only suppress submissions for the main view. Nothing here changes simulation,
// streaming membership, colliders, door state or the light/shadow configuration.
const viewPlanes = new THREE.Frustum(), vp = new THREE.Matrix4();
const skippedRooms = [];
export function cullRooms(camera, shadowFrustum) {
  if (revealAll) return;
  camera.updateMatrixWorld();
  viewPlanes.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse), camera.coordinateSystem);
  let tested=0;
  for(const c of active) {
    const g=c.group;
    if(!g?.visible || c.tier!=='interior' || c.mode!=='stream') continue;
    if(c._root!==g || c._children!==g.children.length) {
      c._root=g; c._children=g.children.length;
      c._casts=false; c._lit=false;
      g.updateWorldMatrix(true,true);
      g.traverse(o=>{ if(o.isLight)c._lit=true; if(o.castShadow)c._casts=true; });
      // Include both sides of swinging doors and animated trim.
      c._bounds=new THREE.Box3().setFromObject(g).expandByScalar(3);
    }
    if(c._lit || c._bounds.isEmpty()) continue;
    if(c._casts && shadowFrustum && shadowFrustum.intersectsBox(c._bounds)) continue;
    tested++;
    if(viewPlanes.intersectsBox(c._bounds)) continue;
    g.visible=false;
    skippedRooms.push(g);
  }
  stats.testedRooms=tested;
  stats.hiddenRooms=skippedRooms.length;
}
export function restoreRooms(){
  for(const g of skippedRooms) g.visible=true;
  skippedRooms.length=0;
}
