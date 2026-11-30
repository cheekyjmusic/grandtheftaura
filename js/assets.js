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
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return null;
    return await res.blob();
  } catch (_) {
    return null;
  }
}

export function loadTexture(pathOrDataUrl, { repeatX = 1, repeatY = 1 } = {}) {
  if (!pathOrDataUrl) return null;
  const key = `${assetKey(pathOrDataUrl)}|${repeatX}|${repeatY}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const src = getAssetSource(pathOrDataUrl);
  const tint = tintForPath(pathOrDataUrl);
  const placeholder = makePlaceholderTint(tint);

  const tex = new THREE.Texture(placeholder);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.userData.src = src;
  tex.needsUpdate = true;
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
    const { tex, blob, stage } = item;
    if (!tex || tex.userData.failed || tex.userData.disposed) continue;

    const opts = { imageOrientation: 'flipY' };

    started++;
    inFlightDecodes++;

    const task = createImageBitmap(blob, opts)
      .then((bitmap) => {
        if (tex.userData.disposed) {
          bitmap.close();
          return;
        }
        applyTextureImage(tex, bitmap);
        if (stage < 3 && !tex.userData.disposed) {
          upgradeQueue.push({ tex, blob, stage: stage + 1 });
        }
      })
      .catch(() => {
        if (tex.userData.disposed) return;
        // Try createImageBitmap without imageOrientation as fallback
        return createImageBitmap(blob)
          .then((bitmap) => {
            if (tex.userData.disposed) {
              bitmap.close();
              return;
            }
            applyTextureImage(tex, bitmap);
            if (stage < 3 && !tex.userData.disposed) {
              upgradeQueue.push({ tex, blob, stage: stage + 1 });
            }
          })
          .catch(() => {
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

  const el = new Audio();
  el.preload = 'auto';
  const entry = { status: 'loading', el, src: pathOrDataUrl, promise: null };

  entry.promise = new Promise((resolve) => {
    const done = (ok) => {
      if (entry.status !== 'loading') return;
      entry.status = ok ? 'ready' : 'failed';
      if (!ok) console.warn('[assets] audio failed to load:', pathOrDataUrl.slice(0, 80));
      resolve(ok);
    };
    el.addEventListener('canplaythrough', () => done(true), { once: true });
    el.addEventListener('error', () => done(false), { once: true });
    setTimeout(() => done(el.readyState >= 2), 4000);
  });

  audioCache.set(key, entry);
  el.src = getAssetSource(pathOrDataUrl);
  el.load();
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
