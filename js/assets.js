// WEATHER_ASSETS_OPT_V2
import * as THREE from 'three';
import { levelData, colorToHex } from './levelData.js';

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

const CACHE_VERSION = 'v1';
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
const textureCache = new Map();
const sourceTexCache = new Map();
const clonesByOwner = new WeakMap();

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

function makePlaceholderTint(hex) {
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
    img.data[i + 3] = 255;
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
    const cachedEntry = tex.userData?.src ? decodeCache.get(tex.userData.src) : null;
    if (!cachedEntry || cachedEntry.bitmap !== prev) prev.close();
  }
  const _clones = clonesByOwner.get(tex);
  if (_clones) {
    for (const c of _clones) {
      if (c.userData?.disposed) continue;
      c.flipY = tex.flipY;
      if (realloc) c.dispose();
    }
  }
  notifyUpgrade(tex, image, realloc);
}

function enqueueUpgrade(tex, blob) {
  if (!blob || !tex || tex.userData?.disposed) return;
  upgradeQueue.push({ tex, blob, stage: 1 });
}

async function fetchBlob(url) {
  if (!url || url.startsWith('data:')) return null;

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
const BUMP_MAX_SIZE = 512;
// Global strength multiplier for every brightness-derived bump. Calibrated visually: x1 (the
// project's usual 0.03-0.08 values) is barely perceptible on photographic textures, x3 gives clear
// relief in raking light without looking embossed, x6 starts to look over-cooked. Tune here.
const BUMP_STRENGTH = 3;
let brightnessBumpEnabled = true;

const BUMP_SCALE_BY_NAME = [
  [/rock|stone|cliff|gravel/i, 0.090], [/bark|wood|plank/i, 0.070], [/dirt|soil|mud/i, 0.050],
  [/concrete|asphalt|brick|plaster|tile/i, 0.045], [/sand/i, 0.040], [/grass|lush|leaf|foliage/i, 0.035],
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

let _flatLumaCanvas = null;
function getFlatLumaCanvas() {
  if (_flatLumaCanvas) return _flatLumaCanvas;
  const c = Object.assign(document.createElement('canvas'), { width: 4, height: 4 });
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 4, 4);
  _flatLumaCanvas = c;
  return c;
}

function buildLumaCanvas(image, existing) {
  const [w0, h0] = imageSize(image);
  if (!w0 || !h0) return existing || null;
  if (w0 <= 8 && h0 <= 8) return getFlatLumaCanvas();
  const k = Math.min(1, BUMP_MAX_SIZE / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const c = existing && existing !== _flatLumaCanvas && existing.width === w && existing.height === h
    ? existing : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(image, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data, n = w * h;
  const lum = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const l = (54 * px[o] + 183 * px[o + 1] + 19 * px[o + 2]) >> 8;
    lum[i] = l;
    hist[l]++;
  }
  const loTarget = n * 0.02, hiTarget = n * 0.98;
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= loTarget) { lo = v; break; } }
  acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= hiTarget) { hi = v; break; } }
  if (hi - lo < 4) return getFlatLumaCanvas();
  const inv9 = 255 / (9 * (hi - lo));
  const nineLo = 9 * lo;
  for (let y = 0; y < h; y++) {
    const ym = (y === 0 ? h - 1 : y - 1) * w;
    const y0 = y * w;
    const yp = (y === h - 1 ? 0 : y + 1) * w;
    let o = y0 * 4;
    {
      const xm = w - 1;
      const xp = w > 1 ? 1 : 0;
      const s = lum[ym + xm] + lum[ym] + lum[ym + xp]
              + lum[y0 + xm] + lum[y0] + lum[y0 + xp]
              + lum[yp + xm] + lum[yp] + lum[yp + xp];
      let v = (s - nineLo) * inv9;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      px[o] = px[o + 1] = px[o + 2] = v; px[o + 3] = 255;
      o += 4;
    }
    for (let x = 1; x < w - 1; x++) {
      const xm = x - 1;
      const xp = x + 1;
      const s = lum[ym + xm] + lum[ym + x] + lum[ym + xp]
              + lum[y0 + xm] + lum[y0 + x] + lum[y0 + xp]
              + lum[yp + xm] + lum[yp + x] + lum[yp + xp];
      let v = (s - nineLo) * inv9;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      px[o] = px[o + 1] = px[o + 2] = v; px[o + 3] = 255;
      o += 4;
    }
    if (w > 1) {
      const xm = w - 2;
      const x = w - 1;
      const s = lum[ym + xm] + lum[ym + x] + lum[ym]
              + lum[y0 + xm] + lum[y0 + x] + lum[y0]
              + lum[yp + xm] + lum[yp + x] + lum[yp];
      let v = (s - nineLo) * inv9;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      px[o] = px[o + 1] = px[o + 2] = v; px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function refreshLuma(entry, image) {
  const prev = entry.canvas;
  entry.canvas = buildLumaCanvas(image, prev) || prev;
  const resized = entry.canvas !== prev;
  if (entry.baseTex) {
    entry.baseTex.image = entry.canvas;
    entry.baseTex.flipY = entry.owner.flipY;
    if (resized) {
      entry.baseTex.dispose();
      for (const b of entry.byKey.values()) {
        if (b !== entry.baseTex) {
          b.flipY = entry.owner.flipY;
          b.dispose();
        }
      }
    } else {
      for (const b of entry.byKey.values()) {
        b.flipY = entry.owner.flipY;
      }
    }
    entry.baseTex.needsUpdate = true;
  }
}

/** Height texture derived from `map`'s brightness. Cached per source image + UV transform. */
export function bumpFromBrightness(map) {
  if (!map || !map.isTexture || !map.image) return null;
  const source = map.source;
  let entry = lumaBySource.get(source);
  if (!entry) {
    const owner = ownerBySource.get(source) || map;
    entry = { canvas: buildLumaCanvas(map.image, null), baseTex: null, byKey: new Map(), owner };
    lumaBySource.set(source, entry);
    onTextureUpgrade(owner, (img) => refreshLuma(entry, img));
  }
  if (!entry.canvas) return null;
  const key = `${map.wrapS}|${map.wrapT}|${map.repeat.x}|${map.repeat.y}|${map.offset.x}|${map.offset.y}|${map.rotation}`;
  let b = entry.byKey.get(key);
  if (!b) {
    if (!entry.baseTex) {
      b = new THREE.Texture(entry.canvas);
      b.colorSpace = THREE.NoColorSpace;
      b.userData.lumaBump = true;
      entry.baseTex = b;
      b.needsUpdate = true;
    } else {
      b = entry.baseTex.clone();
      b.userData.lumaBump = true;
    }
    b.wrapS = map.wrapS; b.wrapT = map.wrapT;
    b.repeat.copy(map.repeat); b.offset.copy(map.offset);
    b.rotation = map.rotation; b.center.copy(map.center);
    b.flipY = entry.owner.flipY;
    b.anisotropy = Math.min(4, map.anisotropy || 1);
    entry.byKey.set(key, b);
  }
  return b;
}

/**
 * Give a material a brightness-derived bump if (and only if) it uses a file texture.
 * Idempotent; also REMOVES the bump it added if the map was since swapped for a non-file texture.
 * Never overrides an author-supplied bump, a normal map, alpha-cutout cards, or materials that
 * already carry their own relief shader (flagged userData.noBump).
 */
export function syncBrightnessBump(mat) {
  if (!mat || !mat.isMeshStandardMaterial) return false;
  // Our bump textures are recognised by a flag on the TEXTURE (never stored in material.userData:
  // materials get JSON-cloned, which would try to serialise a texture).
  const ours = mat.bumpMap && mat.bumpMap.userData && mat.bumpMap.userData.lumaBump ? mat.bumpMap : null;
  const eligible = brightnessBumpEnabled && !mat.userData.noBump && !mat.normalMap
    && !(mat.alphaTest > 0) && isAssetTexture(mat.map) && mat.map.image;
  if (!eligible) {
    if (ours) { mat.bumpMap = null; mat.needsUpdate = true; }
    return false;
  }
  if (mat.bumpMap && mat.bumpMap !== ours) return false;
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
  const ak = assetKey(pathOrDataUrl);
  const key = `${ak}|${repeatX}|${repeatY}|${colorSpace}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const srcKey = `${ak}|${colorSpace}`;
  const existingOwner = sourceTexCache.get(srcKey);
  if (existingOwner && !existingOwner.userData.disposed) {
    const clone = existingOwner.clone();
    clone.repeat.set(repeatX, repeatY);
    clone.flipY = existingOwner.flipY;
    clone.userData = { src: existingOwner.userData.src, isClone: true };
    let clones = clonesByOwner.get(existingOwner);
    if (!clones) { clones = new Set(); clonesByOwner.set(existingOwner, clones); }
    clones.add(clone);
    textureCache.set(key, clone);
    return clone;
  }

  const src = getAssetSource(pathOrDataUrl);
  const tint = tintForPath(pathOrDataUrl);
  const placeholder = makePlaceholderTint(tint);

  const tex = new THREE.Texture(placeholder);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.userData.src = src;
  tex.needsUpdate = true;
  ownerBySource.set(tex.source, tex);
  sourceTexCache.set(srcKey, tex);
  textureCache.set(key, tex);

  fetchBlob(src).then((blob) => {
    if (tex.userData.disposed) return;
    if (blob) {
      enqueueUpgrade(tex, blob);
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

export async function stepProgressiveTextures(maxPerFrame = 1) {
  let started = 0;
  const tasks = [];

  while (upgradeQueue.length && started < maxPerFrame && inFlightDecodes < maxPerFrame) {
    const item = upgradeQueue.shift();
    const { tex, blob } = item;
    if (!tex || tex.userData.failed || tex.userData.disposed) continue;

    const src = tex.userData?.src;
    let entry = null;

    if (src) {
      entry = decodeCache.get(src);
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

    started++;
    inFlightDecodes++;

    const commitBitmap = (bitmap) => {
      if (entry) {
        entry.bitmap = bitmap;
        let applied = 0;
        for (const t of entry.textures) {
          if (!t.userData.disposed) {
            applyTextureImage(t, bitmap);
            applied++;
          }
        }
        if (applied === 0) {
          bitmap.close();
          if (src && decodeCache.get(src) === entry) decodeCache.delete(src);
        }
        return;
      }
      if (tex.userData.disposed) {
        bitmap.close();
        return;
      }
      applyTextureImage(tex, bitmap);
    };

    const fallbackTextureLoader = () => {
      if (src && decodeCache.get(src) === entry) decodeCache.delete(src);
      const targets = entry ? [...entry.textures].filter((t) => !t.userData.disposed) : (tex.userData.disposed ? [] : [tex]);
      if (targets.length === 0) return;
      for (const t of targets) t.userData.failed = true;
      console.warn('[assets] progressive decode failed, falling back to TextureLoader');
      const fallbackSrc = tex.userData?.src;
      if (!fallbackSrc) return;
      return new Promise((resolve) => {
        textureLoader.load(
          fallbackSrc,
          (loadedTex) => {
            if (loadedTex?.image) {
              for (const t of targets) {
                if (!t.userData.disposed) applyTextureImage(t, loadedTex.image);
              }
            }
            resolve();
          },
          undefined,
          (err) => {
            console.error('[assets] TextureLoader failed:', err);
            resolve();
          }
        );
      });
    };

    const task = createImageBitmap(blob, opts)
      .then(commitBitmap)
      .catch(() => {
        if (entry && [...entry.textures].every((t) => t.userData.disposed)) {
          if (src && decodeCache.get(src) === entry) decodeCache.delete(src);
          return;
        }
        return createImageBitmap(blob)
          .then(commitBitmap)
          .catch(fallbackTextureLoader);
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
  if (!pathOrDataUrl) return;
  const prefix = `${assetKey(pathOrDataUrl)}|`;
  const closed = new Set();
  const staleSrcs = new Set();
  for (const [key, tex] of textureCache) {
    if (key.startsWith(prefix)) {
      tex.userData.disposed = true;
      if (tex.userData.src) staleSrcs.add(tex.userData.src);
      if (!tex.userData.isClone) {
        const luma = lumaBySource.get(tex.source);
        if (luma) {
          for (const b of luma.byKey.values()) b.dispose();
          luma.byKey.clear();
          luma.baseTex = null;
          lumaBySource.delete(tex.source);
        }
      }
      if (typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap && !closed.has(tex.image)) {
        closed.add(tex.image);
        tex.image.close();
      }
      tex.dispose();
      textureCache.delete(key);
    }
  }
  for (const key of sourceTexCache.keys()) {
    if (key.startsWith(prefix)) sourceTexCache.delete(key);
  }
  for (const s of staleSrcs) decodeCache.delete(s);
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
