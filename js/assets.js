import * as THREE from 'three';
import { levelData, colorToHex } from './levelData.js';
import { syncSurface } from './surfaceDetail.js';

export const ASSET_OVERRIDES_KEY = 'gta_aura_studio_assets';
const assetOverrides = new Map();

try {
  const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ASSET_OVERRIDES_KEY) : null;
  if (raw) {
    Object.entries(JSON.parse(raw)).forEach(([k, v]) => {
      if (typeof v === 'string') assetOverrides.set(k, v);
    });
  }
} catch (_) {}

const CACHE_VERSION = 'night-shift-1';
const CACHE_NAME = `gta-aura-assets-${CACHE_VERSION}`;
const CACHE_PREFIX = 'gta-aura-assets-';

async function ensureCache() {
  if (typeof caches === 'undefined' || !caches.open) return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch (_) {
    return null;
  }
}

async function purgeOldCaches() {
  if (typeof caches === 'undefined' || !caches.keys) return;
  try {
    const keys = await caches.keys();
    for (const key of keys) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) {
        await caches.delete(key);
      }
    }
  } catch (_) {}
}

purgeOldCaches().catch(() => {});

function assetKey(pathOrDataUrl) {
  return pathOrDataUrl.length > 256
    ? pathOrDataUrl.slice(0, 64) + pathOrDataUrl.length
    : pathOrDataUrl;
}

function persistOverrides() {
  try {
    localStorage.setItem(ASSET_OVERRIDES_KEY, JSON.stringify(Object.fromEntries(assetOverrides)));
    return true;
  } catch (err) {
    console.warn('[assets] could not persist imported assets (storage full?)', err);
    return false;
  }
}

export function registerAssetOverride(path, dataUrl) {
  assetOverrides.set(path, dataUrl);
  invalidateTexture(path);
  audioCache.delete(assetKey(path));
  return persistOverrides();
}

export function removeAssetOverride(path) {
  assetOverrides.delete(path);
  invalidateTexture(path);
  audioCache.delete(assetKey(path));
  return persistOverrides();
}

export function getAssetSource(path) {
  return assetOverrides.get(path) || path;
}

export function hasAssetOverride(path) {
  return assetOverrides.has(path);
}

const textureLoader = new THREE.TextureLoader();
const localFiles=new Map();
const textureCache = new Map();

// Decode cache: source URL -> { bitmap: ImageBitmap|null, textures: Set<Texture> }
// Ensures multiple texture variants sharing a source URL decode the blob only once.
const decodeCache = new Map();

const upgradeQueue = [];       
let inFlightDecodes = 0;

const TYPE_TINT = {
  grass: 0x2d6a2d,
  foliage: 0x2d6a2d,
  sand: 0xd4b88a,
  dirt: 0x8b6b47,
  bark: 0x8b6b47,
  rock: 0x7a7a7a,
  brick: 0x9c5a46,
  concrete: 0x9a9a9a,
  asphalt: 0x4a4a4a,
  metal: 0xaaaaaa,
  steel: 0xaaaaaa,
  chrome: 0xcccccc,
  default: 0x888888
};

function tintForPath(path) {
  if (!path || path.startsWith('data:')) return TYPE_TINT.default;
  const p = path.toLowerCase();
  for (const [k, v] of Object.entries(TYPE_TINT)) {
    if (k !== 'default' && p.includes(k)) return v;
  }
  return TYPE_TINT.default;
}

function makePlaceholderTint(hex, alpha = 255) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 4;
  const ctx = c.getContext('2d');
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  const img = ctx.createImageData(4, 4);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = alpha;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function onTextureUpgrade(tex, fn) {
  if (!tex) return;
  if (!tex.userData.onImageUpdate) tex.userData.onImageUpdate = [];
  tex.userData.onImageUpdate.push(fn);
}

function notifyUpgrade(tex, image, realloc) {
  const arr = tex.userData?.onImageUpdate;
  if (arr) {
    for (const fn of arr) {
      if (typeof fn === 'function') fn(image, realloc);
    }
  }
}

function imageSize(img) {
  if (!img) return [0, 0];
  return [img.naturalWidth || img.videoWidth || img.width || 0,
          img.naturalHeight || img.videoHeight || img.height || 0];
}

function applyTextureImage(tex, image) {
  if (!tex || tex.userData?.disposed) {
    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
      image.close();
    }
    return;
  }
  const prev = tex.image;

  // Measure BEFORE swapping/closing: a closed ImageBitmap reports 0x0.
  const [pw, ph] = imageSize(prev);
  const [nw, nh] = imageSize(image);
  // WebGL2 textures are allocated once with immutable storage (texStorage2D) at the size of
  // the first image uploaded (the 4x4 placeholder). Three only reallocates when the GL texture
  // is recreated, which happens after dispose(). Without it, a bigger image is silently
  // rejected by texSubImage2D and the placeholder stays on screen forever.
  const realloc = pw !== nw || ph !== nh;

  tex.image = image;
  // Set flipY based on image type: HTMLImageElement needs flipY=true, ImageBitmap (with flipY decode) needs flipY=false
  if (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) {
    tex.flipY = true;
  } else if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
    tex.flipY = false;
  }
  if (realloc) tex.dispose(); // must happen before the next render; releases the old GL storage
  tex.needsUpdate = true;
  if (typeof ImageBitmap !== 'undefined' && prev instanceof ImageBitmap && prev !== image) {
    prev.close();
  }
  notifyUpgrade(tex, image, realloc);
}

function enqueueUpgrade(tex, blob) {
  if (!blob || !tex || tex.userData?.disposed) return;
  upgradeQueue.push({ tex, blob, stage: 1 });
}

async function fetchBlob(url) {
  if (!url || url.startsWith('data:')) return null;

  // Local replacements and drop-in originals use HTTP validation. Share each
  // request across UV variants even on a cold profile.
  if(url.startsWith('assets/')){
    let pending=localFiles.get(url);
    if(!pending){
      pending=fetch(url,{credentials:'same-origin'}).then(response=>{
        if(!response.ok || /text\/html/.test(response.headers.get('content-type')||''))return null;
        return response.blob();
      }).catch(()=>null);
      localFiles.set(url,pending);
    }
    return pending;
  }
  // Persistent Cache API: try a cached response first
  const cache = await ensureCache();
  if (cache) {
    try {
      const cached = await cache.match(url);
      if (cached) {
        return await cached.blob();
      }
    } catch (_) {}
  }

  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return null;

    // Store a clone for the next visit
    const c = await ensureCache();
    if (c) {
      try {
        await c.put(url, res.clone());
      } catch (_) {}
    }

    return await res.blob();
  } catch (_) {
    return null;
  }
}

// =============================================================================
// BRIGHTNESS -> BUMP
// Every texture loaded from assets/textures/ can drive a bump (height) map derived from its own
// brightness: dark pixels read as recesses, light pixels as raised relief, so flat colour maps pick
// up real surface relief under the scene lighting (visible in grazing sun / moonlight and lamps).
//
//  * The height image is built once per SOURCE image (clones, repeats and materials share it),
//    capped at 512 px: percentile contrast-stretched (so low-contrast textures still read) and
//    lightly box-blurred with wrap-around (removes pixel noise, keeps the tile seamless).
//  * It follows progressive loading: a flat placeholder first, then rebuilt when the real image arrives.
//  * Rendering cost is three's built-in bumpMap path only (no extra passes, no per-frame JS).
// =============================================================================
const ownerBySource = new WeakMap();   // Source -> the texture loadTexture() created (gets upgrade events)
const lumaBySource = new WeakMap();    // Source -> { canvas, byKey: Map<string, Texture>, owner }
const BUMP_MAX_SIZE = THREE.WebGPURenderer ? 256 : 512;
// Global strength multiplier for every brightness-derived bump. Calibrated visually: x1 (the
// project's usual 0.03-0.08 values) is barely perceptible on photographic textures, x3 gives clear
// relief in raking light without looking embossed, x6 starts to look over-cooked. Tune here.
const BUMP_STRENGTH = 3;
let brightnessBumpEnabled = true;

const BUMP_SCALE_BY_NAME = [
  [/rock|stone|cliff|gravel/i, 0.090], [/bark|wood|plank/i, 0.070], [/dirt|soil|mud/i, 0.050],
  [/road|asphalt/i, 0.12], [/concrete/i, 0.14],
  [/brick|plaster|tile/i, 0.045], [/sand/i, 0.040], [/grass|lush|leaf|foliage/i, 0.035],
  [/cloth|fabric|carpet|flag/i, 0.020], [/metal|steel|scratch|iron/i, 0.012]
];

export function setBrightnessBumpEnabled(on) { brightnessBumpEnabled = !!on; }
export function isBrightnessBumpEnabled() { return brightnessBumpEnabled; }

export function isAssetTexture(tex) { return !!(tex && tex.isTexture && tex.userData && tex.userData.src); }

export function bumpScaleForTexture(tex) {
  const src = String(tex?.userData?.src || '');
  for (const [re, s] of BUMP_SCALE_BY_NAME) if (re.test(src)) return s * BUMP_STRENGTH;
  return 0.04 * BUMP_STRENGTH;
}

function buildLumaCanvas(image, existing, pavement) {
  const [w0, h0] = imageSize(image);
  if (!w0 || !h0) return existing || null;
  const k = Math.min(1, BUMP_MAX_SIZE / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const c = existing && existing.width === w && existing.height === h
    ? existing : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#808080';              // transparent texels read as neutral height, not as deep pits
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(image, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data, n = w * h;
  const lum = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const l = 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
    lum[i] = l; hist[Math.min(255, l | 0)]++;
  }
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.98) { hi = v; break; } }
  const flat = hi - lo < 4;               // placeholders / solid colours: no relief
  const inv = flat ? 0 : 255 / (hi - lo);
  for (let y = 0; y < h; y++) {
    const ym = ((y + h - 1) % h) * w, y0 = y * w, yp = ((y + 1) % h) * w;
    for (let x = 0; x < w; x++) {
      const xm = (x + w - 1) % w, xp = (x + 1) % w;
      let v = 128;
      if (!flat) {
        const s = lum[ym + xm] + lum[ym + x] + lum[ym + xp] + lum[y0 + xm] + lum[y0 + x] + lum[y0 + xp]
                + lum[yp + xm] + lum[yp + x] + lum[yp + xp];
        // Keep sharp aggregate and pits alongside the smoother surface relief.
        const height = pavement ? 0.65 * lum[y0 + x] + 0.35 * s / 9 : s / 9;
        v = (height - lo) * inv;
        v = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      const o = (y0 + x) * 4;
      px[o] = px[o + 1] = px[o + 2] = v; px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function refreshLuma(entry, image) {
  const prev = entry.canvas;
  entry.canvas = buildLumaCanvas(image, prev, entry.pavement) || prev;
  const resized = entry.canvas !== prev;
  for (const b of entry.byKey.values()) {
    b.image = entry.canvas;
    b.flipY = entry.owner.flipY;
    if (resized) b.dispose();            // new storage size: free old GL texture before next render
    b.needsUpdate = true;
  }
}

/** Height texture derived from `map`'s brightness. Cached per source image + UV transform. */
export function bumpFromBrightness(map) {
  if (!map || !map.isTexture || !map.image) return null;
  const source = map.source;
  let entry = lumaBySource.get(source);
  if (!entry) {
    const owner = ownerBySource.get(source) || map;
    const pavement = /(?:road|concrete)\.png$/i.test(owner.userData.src);
    entry = { canvas: buildLumaCanvas(map.image, null, pavement), byKey: new Map(), owner, pavement };
    lumaBySource.set(source, entry);
    onTextureUpgrade(owner, (img) => refreshLuma(entry, img));
  }
  if (!entry.canvas) return null;
  const key = `${map.wrapS}|${map.wrapT}|${map.repeat.x}|${map.repeat.y}|${map.offset.x}|${map.offset.y}|${map.rotation}`;
  let b = entry.byKey.get(key);
  if (!b) {
    // UV variants share the underlying GPU allocation and mip chain.
    b = entry.base ? entry.base.clone() : (entry.base = new THREE.Texture(entry.canvas));
    b.colorSpace = THREE.NoColorSpace;
    b.wrapS = map.wrapS; b.wrapT = map.wrapT;
    b.repeat.copy(map.repeat); b.offset.copy(map.offset);
    b.rotation = map.rotation; b.center.copy(map.center);
    b.flipY = entry.owner.flipY;
    b.anisotropy = Math.min(4, map.anisotropy || 1);
    b.userData.lumaBump = true;
    b.needsUpdate = true;
    entry.byKey.set(key, b);
  }
  return b;
}

export function detailSurface(mat) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhongMaterial || mat.isMeshLambertMaterial)) return;
  if (mat.userData.noBump || mat.map?.userData.tierSurface) return;
  if (!mat.map && !mat.transparent && !mat.alphaMap && !mat.emissiveMap && !mat.normalMap &&
      !mat.bumpMap && !mat.userData.authoredPBR && !mat.userData.finish && mat.isMeshStandardMaterial) {
    mat.userData.finish = mat.metalness >= 0.5 ? 'metal' : mat.roughness >= 0.68 ? 'plaster' : 'paint';
  }
  syncBrightnessBump(mat);
}

/**
 * Derive relief for loaded and canvas textures.
 * Never overrides an author-supplied bump, a normal map, or materials that
 * already carry their own relief shader (flagged userData.noBump).
 */
export function syncBrightnessBump(mat) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhongMaterial || mat.isMeshLambertMaterial)) return false;
  if (syncSurface(mat, brightnessBumpEnabled, loadTexture)) return true;
  // Our bump textures are recognised by a flag on the TEXTURE (never stored in material.userData:
  // materials get JSON-cloned, which would try to serialise a texture).
  const ours = mat.bumpMap && mat.bumpMap.userData && mat.bumpMap.userData.lumaBump ? mat.bumpMap : null;
  const eligible = brightnessBumpEnabled && !mat.userData.noBump && !mat.normalMap
    // Painted signs and generated labels are flat. Reading each canvas
    // back into a second height canvas stalls the GPU during world setup.
    && (isAssetTexture(mat.map) || (!THREE.WebGPURenderer && mat.map?.isCanvasTexture)) && mat.map.image;
  if (!eligible) {
    if (ours) { mat.bumpMap = null; mat.needsUpdate = true; }
    return false;
  }
  if (mat.bumpMap && mat.bumpMap !== ours) return false;
  // The engine manages the scale of procedural textures itself.
  if (mat.map.userData.tierSurface) return false;
  const b = bumpFromBrightness(mat.map);
  if (!b) return false;
  if (mat.bumpMap !== b) {
    mat.bumpMap = b;
    mat.bumpScale = bumpScaleForTexture(mat.map);
    mat.needsUpdate = true;
  }
  return true;
}

export function loadTexture(pathOrDataUrl, { repeatX = 1, repeatY = 1, colorSpace = THREE.SRGBColorSpace } = {}) {
  if (!pathOrDataUrl) return null;
  const key = `${assetKey(pathOrDataUrl)}|${repeatX}|${repeatY}|${colorSpace}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const src = getAssetSource(pathOrDataUrl);
  const tint = tintForPath(pathOrDataUrl);
  const packed = pathOrDataUrl.startsWith('assets/textures/surfaces/');
  const placeholder = makePlaceholderTint(packed || /_nor_gl[.]png$/i.test(pathOrDataUrl) ? 0x8080ff : tint, packed ? 140 : 255);

  const tex = new THREE.Texture(placeholder);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.userData.src = src;
  tex.needsUpdate = true;
  ownerBySource.set(tex.source, tex);
  textureCache.set(key, tex);

  fetchBlob(src).then((blob) => {
    if (tex.userData.disposed) return;
    if (blob) {
      enqueueUpgrade(tex, blob);
    } else if(src.startsWith('assets/')){
      tex.userData.failed=true;
      console.warn('[assets] unavailable',src);
    } else {
      textureLoader.load(
        src,
        (loadedTex) => { if (loadedTex?.image) applyTextureImage(tex, loadedTex.image); },
        undefined,
        (err) => { console.error('[assets] TextureLoader failed for', src, err); }
      );
    }
  });

  return tex;
}

// Materials created during world construction and the final PBR pass can
// enqueue more maps. Finish local placeholders before compiling native bind
// groups. Remote overrides retain their progressive, nonblocking behavior.
export async function prepareLocalTextures() {
  await Promise.all(localFiles.values());
  while (upgradeQueue.length) {
    await stepProgressiveTextures(6);
    if (upgradeQueue.length) await new Promise(resolve => setTimeout(resolve, 0));
  }
}

export function hasTextureUpgrades() { return upgradeQueue.length > 0; }

async function decodeSurface(blob, src, opts) {
  // A UV clone can have separate WebGPU storage. Bound the shared
  // decoded source before the variants start uploading their mip chains.
  if (THREE.WebGPURenderer && src?.startsWith('assets/textures/') && blob.type === 'image/png') {
    const header = new DataView(await blob.slice(0, 24).arrayBuffer());
    if (header.byteLength === 24 && header.getUint32(0) === 0x89504e47) {
      const w = header.getUint32(16), h = header.getUint32(20);
      const scale = 512 / Math.max(w, h);
      if (scale < 1) {
        opts.resizeWidth = Math.max(1, Math.round(w * scale));
        opts.resizeHeight = Math.max(1, Math.round(h * scale));
        opts.resizeQuality = 'high';
      }
    }
  }
  return createImageBitmap(blob, opts);
}

export async function stepProgressiveTextures(maxPerFrame = 1) {
  let started = 0;
  const tasks = [];

  while (upgradeQueue.length && started < maxPerFrame && inFlightDecodes < maxPerFrame) {
    const item = upgradeQueue.shift();
    const { tex, blob, stage } = item;
    if (!tex || tex.userData.failed || tex.userData.disposed) continue;

    const src = tex.userData?.src;

    // Share an in-flight or completed decode for this source URL
    if (src) {
      let entry = decodeCache.get(src);
      if (entry) {
        entry.textures.add(tex);
        if (entry.bitmap) {
          applyTextureImage(tex, entry.bitmap);
        }
        continue;
      }
      entry = { bitmap: null, textures: new Set([tex]) };
      decodeCache.set(src, entry);
    }

    const opts = { imageOrientation: 'flipY' };
    if (tex.colorSpace === THREE.NoColorSpace) {
      opts.premultiplyAlpha = 'none';
      opts.colorSpaceConversion = 'none';
    }

    started++;
    inFlightDecodes++;

    const task = decodeSurface(blob, src, opts)
      .then((bitmap) => {
        if (src) {
          const entry = decodeCache.get(src);
          if (entry) {
            entry.bitmap = bitmap;
            for (const t of entry.textures) {
              if (!t.userData.disposed) applyTextureImage(t, bitmap);
            }
          }
        }
        if (!src && !tex.userData.disposed) applyTextureImage(tex,bitmap);
      })
      .catch(() => {
        // Preserve the waiting UV variants for the fallback decode.
        return createImageBitmap(blob)
          .then((bitmap) => {
            if (src) {
              const entry = decodeCache.get(src);
              if (entry) {
                entry.bitmap = bitmap;
                for (const t of entry.textures) {
                  if (!t.userData.disposed) applyTextureImage(t, bitmap);
                }
              }
            }
            if(!src && !tex.userData.disposed)applyTextureImage(tex,bitmap);
          })
          .catch(() => {
            if (src) decodeCache.delete(src);
            if (tex.userData.disposed) return;
            tex.userData.failed = true;
            console.warn('[assets] progressive decode failed, falling back to TextureLoader');
            const fallbackSrc = tex.userData?.src;
            if (fallbackSrc) {
              return new Promise((resolve) => {
                textureLoader.load(
                  fallbackSrc,
                  (loadedTex) => {
                    if (loadedTex?.image) applyTextureImage(tex, loadedTex.image);
                    resolve();
                  },
                  undefined,
                  (err) => {
                    console.error('[assets] TextureLoader failed:', err);
                    resolve();
                  }
                );
              });
            }
          });
      })
      .finally(() => {
        inFlightDecodes--;
      });

    tasks.push(task);
  }

  if (tasks.length) {
    await Promise.all(tasks);
  }
}

export function invalidateTexture(pathOrDataUrl) {
  localFiles.delete(pathOrDataUrl);
  if (!pathOrDataUrl) return;
  const prefix = `${assetKey(pathOrDataUrl)}|`;
  for (const [key, tex] of textureCache) {
    if (key.startsWith(prefix)) {
      tex.userData.disposed = true;
      if (typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap) {
        tex.image.close();
      }
      tex.dispose();
      textureCache.delete(key);
    }
  }
  // Evict from persistent cache so the next fetch gets the updated asset
  (async () => {
    const cache = await ensureCache();
    if (cache) {
      try {
        await cache.delete(getAssetSource(pathOrDataUrl));
      } catch (_) {}
    }
  })();
}

function isPaintable(mat) {
  return mat && (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) && !mat.transparent;
}

function eachMesh(object3D, fn) {
  object3D.traverse((child) => {
    if (child.isMesh && child.material) fn(child);
  });
}

function ensurePrivateMaterials(object3D) {
  const cloneCache = new Map();
  eachMesh(object3D, (mesh) => {
    if (mesh.userData._origMaterial) return;
    mesh.userData._origMaterial = mesh.material;
    const swap = (m) => {
      if (!isPaintable(m)) return m;
      if (!cloneCache.has(m)) {
        const c = m.clone();
        c.userData = { ...m.userData, _privateClone: true };
        cloneCache.set(m, c);
      }
      return cloneCache.get(m);
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
  });
}

function restoreMaterials(object3D) {
  const disposed = new Set();
  eachMesh(object3D, (mesh) => {
    if (!mesh.userData._origMaterial) return;
    const currentMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mesh.material = mesh.userData._origMaterial;
    delete mesh.userData._origMaterial;
    currentMats.forEach((m) => {
      if (m?.userData?._privateClone && !disposed.has(m)) {
        disposed.add(m);
        m.dispose();
      }
    });
  });
}

export function applyEntityTexture(object3D, texturePath, repeatX = 1, repeatY = 1) {
  if (!object3D) return;
  if (!texturePath) {
    let tinted = false;
    eachMesh(object3D, (mesh) => {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (m?.userData?._privateClone && m.userData._texApplied) {
          m.map = m.userData._origMap ?? null;
          delete m.userData._origMap;
          m.userData._texApplied = false;
          syncBrightnessBump(m);
          m.needsUpdate = true;
        }
        if (m?.userData?._tinted) tinted = true;
      });
    });
    if (!tinted) restoreMaterials(object3D);
    return;
  }

  ensurePrivateMaterials(object3D);
  const tex = loadTexture(texturePath, {
    repeatX: Number(repeatX) || 1,
    repeatY: Number(repeatY) || 1
  });

  eachMesh(object3D, (mesh) => {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((m) => {
      if (!isPaintable(m) || !m.userData._privateClone) return;
      if (!m.userData._texApplied) m.userData._origMap = m.map;
      m.map = tex;
      m.userData._texApplied = true;
      syncBrightnessBump(m);
      m.needsUpdate = true;
    });
  });
}

export function applyEntityColor(object3D, color) {
  if (!object3D) return;
  if (!color) {
    let textured = false;
    eachMesh(object3D, (mesh) => {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (m?.userData?._tinted) {
          m.color.copy(m.userData._origColor);
          delete m.userData._origColor;
          m.userData._tinted = false;
          m.needsUpdate = true;
        }
        if (m?.userData?._texApplied) textured = true;
      });
    });
    if (!textured) restoreMaterials(object3D);
    return;
  }

  ensurePrivateMaterials(object3D);
  const hex = colorToHex(color, 0xffffff);
  eachMesh(object3D, (mesh) => {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((m) => {
      if (!isPaintable(m) || !m.userData._privateClone) return;
      if (!m.userData._tinted) m.userData._origColor = m.color.clone();
      m.color.setHex(hex);
      m.userData._tinted = true;
      m.needsUpdate = true;
    });
  });
}

export function applyModelPreset(modelId, object3D) {
  const p = levelData?.params?.models?.[modelId];
  if (!p || !object3D) return object3D;
  if (p.color) applyEntityColor(object3D, p.color);
  if (p.texture) {
    const [rx = 1, ry = 1] = p.texRepeat || [];
    applyEntityTexture(object3D, p.texture, rx, ry);
  }
  return object3D;
}

const audioCache = new Map();

export function loadCustomAudio(pathOrDataUrl) {
  if (!pathOrDataUrl) return Promise.resolve(false);
  const key = assetKey(pathOrDataUrl);
  const hit = audioCache.get(key);
  if (hit) return hit.promise;

  const entry = { status: 'loading', el: null, src: pathOrDataUrl, promise: null, objectUrl: null };

  entry.promise = new Promise(async (resolve) => {
    const done = (ok) => {
      if (entry.status !== 'loading') return;
      entry.status = ok ? 'ready' : 'failed';
      if (!ok) console.warn('[assets] audio failed to load:', pathOrDataUrl.slice(0, 80));
      if (!ok && entry.objectUrl) {
        URL.revokeObjectURL(entry.objectUrl);
        entry.objectUrl = null;
      }
      resolve(ok);
    };

    try {
      // Persistent Cache API: try cached blob first
      let blob = null;
      const cache = await ensureCache();
      if (cache && !pathOrDataUrl.startsWith('data:')) {
        try {
          const cached = await cache.match(pathOrDataUrl);
          if (cached) {
            blob = await cached.blob();
          }
        } catch (_) {}
      }

      if (!blob) {
        const res = await fetch(pathOrDataUrl, { credentials: 'same-origin' });
        if (!res.ok) { done(false); return; }
        const c = await ensureCache();
        if (c) {
          try { await c.put(pathOrDataUrl, res.clone()); } catch (_) {}
        }
        blob = await res.blob();
      }

      const el = new Audio();
      el.preload = 'auto';
      entry.el = el;
      entry.objectUrl = URL.createObjectURL(blob);
      el.src = entry.objectUrl;

      el.addEventListener('canplaythrough', () => done(true), { once: true });
      el.addEventListener('error', () => done(false), { once: true });
      setTimeout(() => done(el.readyState >= 2), 4000);
    } catch (_) {
      done(false);
    }
  });

  audioCache.set(key, entry);
  return entry.promise;
}

export function playCustomAudio(pathOrDataUrl, volume = 1.0, { loop = false } = {}) {
  if (!pathOrDataUrl) return null;
  const key = assetKey(pathOrDataUrl);
  const entry = audioCache.get(key);
  if (!entry) {
    loadCustomAudio(pathOrDataUrl);
    return null;
  }
  if (entry.status !== 'ready') return null;

  const node = entry.el.cloneNode(true);
  node.volume = Math.max(0, Math.min(1, volume));
  node.loop = loop;
  const p = node.play();
  if (p && p.catch) p.catch(() => {});
  return node;
}

export function stopCustomAudio(node) {
  if (!node) return;
  try {
    node.pause();
    node.currentTime = 0;
  } catch (_) {}
}

export function preloadBoundAudio(data = levelData) {
  if (!data) return Promise.resolve([]);
  const paths = new Set(Object.values(data.audioBindings || {}).filter(Boolean));
  (data.assets?.audio || []).forEach((p) => {
    if (p) paths.add(p);
  });
  return Promise.all([...paths].map((p) => loadCustomAudio(p)));
}

export function preloadRegisteredTextures(data = levelData) {
  if (!data) return;
  (data.assets?.textures || []).forEach((p) => {
    if (p) loadTexture(p);
  });
}
