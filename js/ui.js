import { closePawn, pawnInventoryText, savePawnState, restorePawnState } from './pawn.js';
import * as THREE from 'three';
import PLAN_FULL, { EXTENT as PLAN_EXT, LOS_AURA_DZ } from './worldPlan.js';
import { revealAllCells, restoreCulling } from './worldStream.js';
import { withoutDetailCull } from './perfCull.js';
import { AO, MAX_HOTDOG_AMMO, ahRz, aura, gameState, hooks, inputState, manholes, mapShapes, meteorDrop, npcs, player, pushFeed, roadC, sausageRefillZones, under } from './state.js';
import { applyGraphicsTier, canvas, meteorGroup, meteorReticle, renderer, scene, skyGroup } from './engine.js';
import { clampRenderDistance, withoutRenderFade } from './renderDistance.js';
import { sfx } from './audio.js';
import { weaponReadout, LEFT_ITEMS, RIGHT_WEAPONS, buildRightWeaponMesh, dropLeftSlot, useLeftHandItem } from './items.js';
import { exitCurrentCar, vehicles, saveBicycleState, restoreBicycleState } from './vehicles.js';
import { CLAN_DEFS, activeClanAlertText } from './npcs.js';
import { syncEquippedMeshes, triggerCinematicRespawn, triggerMeteorLanding, starterSpawn, startWakeup } from './player.js';

export let hudClock = 0;
const _elCache = new Map();
function getEl(id) {
  let el = _elCache.get(id);
  if (!el || !el.isConnected) {
    el = document.getElementById(id);
    if (el) _elCache.set(id, el);
  }
  return el;
}

const _txt = new WeakMap(), _html = new WeakMap(), _cls = new WeakMap(), _disp = new WeakMap(), _attr = new WeakMap();
let _hudForce = false;
function setText(el, v) { if (el && (_hudForce || _txt.get(el) !== v)) { _txt.set(el, v); el.textContent = v; } }
function setHTML(el, v) { if (el && (_hudForce || _html.get(el) !== v)) { _html.set(el, v); el.innerHTML = v; } }
function setClass(el, v) { if (el && (_hudForce || _cls.get(el) !== v)) { _cls.set(el, v); el.className = v; } }
function setDisp(el, v) { if (el && (_hudForce || _disp.get(el) !== v)) { _disp.set(el, v); el.style.display = v; } }
function setAttr(el, k, v) { if (!el) return; const m = _attr.get(el) || {}; if (_hudForce || m[k] !== v) { m[k] = v; _attr.set(el, m); el.setAttribute(k, v); } }
function setWidth(el, v) { if (el && (_hudForce || el.__w !== v)) { el.__w = v; el.style.width = v; } }

const _svgTpl = new Map();
function setSvgIcon(el, svg) {
  if (!el || (!_hudForce && el.__svg === svg)) return;
  el.__svg = svg;
  let tpl = _svgTpl.get(svg);
  if (!tpl) {
    tpl = document.createElement('template');
    tpl.innerHTML = svg;
    _svgTpl.set(svg, tpl);
  }
  el.replaceChildren(tpl.content.cloneNode(true));
}

let satelliteMapCanvas = null;
let _snapshotScheduled = false;
let _snapshotInFlight = false;
let _snapshotRetryTimer = null;
let _snapshotAttempts = 0;
let _snapshotLastAttemptAt = -Infinity;
const MAX_SNAPSHOT_ATTEMPTS = 8;
const MAP_OCEAN_COLOR = 0x0b3f66;
const MAP_OCEAN_CSS = '#0b3f66';
const _mapOceanThreeColor = new THREE.Color(MAP_OCEAN_COLOR);
const _tmpClearColor = new THREE.Color();
const _localMini = {
  canvas: null,
  ctx: null,
  target: null,
  cam: null,
  pixels: null,
  imgData: null,
  size: 256,
  cx: 0,
  cz: 0,
  half: 220,
  t: -Infinity,
  backoffUntil: 0,
  disabled: false,
  warned: false
};
const _LINEAR_TO_SRGB = (() => {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    lut[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
  }
  return lut;
})();

function flattenFogForMap(fog) {
  if (!fog) return null;
  if ('density' in fog) {
    const saved = { type: 'exp2', fog, density: fog.density };
    fog.density = 0;
    return saved;
  }
  if ('near' in fog && 'far' in fog) {
    const saved = { type: 'linear', fog, near: fog.near, far: fog.far };
    fog.near = 50000;
    fog.far = 60000;
    return saved;
  }
  return null;
}

function restoreFogForMap(saved) {
  if (!saved || !saved.fog) return;
  if (saved.type === 'exp2') {
    saved.fog.density = saved.density;
  } else if (saved.type === 'linear') {
    saved.fog.near = saved.near;
    saved.fog.far = saved.far;
  }
}

function writePixelsToCanvas(pixels, w, h, ctx, imgData, convertLinearToSrgb, skipPut = false) {
  const dst = imgData.data;
  const rowBytes = w * 4;
  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * rowBytes;
    const destRow = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      const a = pixels[srcRow + x + 3];
      if (a === 0) {
        dst[destRow + x] = 0;
        dst[destRow + x + 1] = 0;
        dst[destRow + x + 2] = 0;
        dst[destRow + x + 3] = 0;
        continue;
      }
      let r = pixels[srcRow + x];
      let g = pixels[srcRow + x + 1];
      let b = pixels[srcRow + x + 2];
      if (a < 255) {
        const invA = 255 / a;
        r = Math.min(255, Math.round(r * invA));
        g = Math.min(255, Math.round(g * invA));
        b = Math.min(255, Math.round(b * invA));
      }
      if (convertLinearToSrgb) {
        dst[destRow + x] = _LINEAR_TO_SRGB[r];
        dst[destRow + x + 1] = _LINEAR_TO_SRGB[g];
        dst[destRow + x + 2] = _LINEAR_TO_SRGB[b];
      } else {
        dst[destRow + x] = r;
        dst[destRow + x + 1] = g;
        dst[destRow + x + 2] = b;
      }
      dst[destRow + x + 3] = a;
    }
  }
  if (!skipPut) ctx.putImageData(imgData, 0, 0);
}

function clearOceanAndAddCoastline(dst, w, h) {
  const total = w * h;
  const ocean = new Uint8Array(total);

  const bins = new Map();
  let transparentBorder = 0;
  let totalBorder = 0;
  const samplePixel = (x, y) => {
    const idx = (y * w + x) * 4;
    const a = dst[idx + 3];
    totalBorder++;
    if (a < 24) { transparentBorder++; return; }
    const r = dst[idx], g = dst[idx + 1], b = dst[idx + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let entry = bins.get(key);
    if (!entry) { entry = { count: 0, r: 0, g: 0, b: 0 }; bins.set(key, entry); }
    entry.count++;
    entry.r += r;
    entry.g += g;
    entry.b += b;
  };
  for (let x = 0; x < w; x += 2) {
    samplePixel(x, 0);
    samplePixel(x, h - 1);
  }
  for (let y = 1; y < h - 1; y += 2) {
    samplePixel(0, y);
    samplePixel(w - 1, y);
  }

  const hasOpaqueOcean = transparentBorder < totalBorder * 0.85;
  let sr = 148, sg = 166, sb = 190;
  if (hasOpaqueOcean && bins.size > 0) {
    let best = null;
    for (const entry of bins.values()) {
      if (!best || entry.count > best.count) best = entry;
    }
    sr = Math.round(best.r / best.count);
    sg = Math.round(best.g / best.count);
    sb = Math.round(best.b / best.count);
    let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
    for (const entry of bins.values()) {
      const er = entry.r / entry.count, eg = entry.g / entry.count, eb = entry.b / entry.count;
      if (Math.abs(er - sr) + Math.abs(eg - sg) + Math.abs(eb - sb) <= 45) {
        sumR += entry.r; sumG += entry.g; sumB += entry.b; cnt += entry.count;
      }
    }
    if (cnt > 0) {
      sr = Math.round(sumR / cnt);
      sg = Math.round(sumG / cnt);
      sb = Math.round(sumB / cnt);
    }
  }

  const seedLum = sr + sg + sb;
  const seedCool = sb - sr;
  const minBlueLead = seedCool >= 10 ? Math.max(4, seedCool - 42) : -10;
  const minLum = Math.max(0, seedLum - 135);

  const isOceanCandidate = (p) => {
    const i = p * 4;
    if (dst[i + 3] < 24) return true;
    if (!hasOpaqueOcean) return false;
    const r = dst[i], g = dst[i + 1], b = dst[i + 2];
    if (r + g + b < minLum) return false;
    if ((b - r) < minBlueLead) return false;
    if (Math.abs(r - g) > 65) return false;
    if (Math.abs(r - sr) + Math.abs(g - sg) + Math.abs(b - sb) > 240) return false;
    return true;
  };

  const queue = new Int32Array(total);
  let qHead = 0, qTail = 0;
  const trySeed = (x, y) => {
    const p = y * w + x;
    if (ocean[p] || !isOceanCandidate(p)) return;
    ocean[p] = 1;
    queue[qTail++] = p;
  };
  for (let x = 0; x < w; x++) { trySeed(x, 0); trySeed(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { trySeed(0, y); trySeed(w - 1, y); }

  const visit = (np, cr, cg, cb, ca) => {
    if (ocean[np]) return;
    const ni = np * 4;
    if (dst[ni + 3] < 24) {
      ocean[np] = 1;
      queue[qTail++] = np;
      return;
    }
    if (!hasOpaqueOcean) return;
    const nr = dst[ni], ng = dst[ni + 1], nb = dst[ni + 2];
    if (nr + ng + nb < minLum) return;
    if ((nb - nr) < minBlueLead) return;
    if (Math.abs(nr - ng) > 65) return;
    const dSeed = Math.abs(nr - sr) + Math.abs(ng - sg) + Math.abs(nb - sb);
    if (dSeed > 240) return;
    if (ca >= 24) {
      const step = Math.abs(nr - cr) + Math.abs(ng - cg) + Math.abs(nb - cb);
      if (step > 34 && !(step <= 54 && (nb - nr) >= Math.max(8, seedCool - 28))) return;
    } else if (dSeed > 150) {
      return;
    }
    ocean[np] = 1;
    queue[qTail++] = np;
  };

  while (qHead < qTail) {
    const p = queue[qHead++];
    const x = p % w;
    const y = (p - x) / w;
    const ci = p * 4;
    const cr = dst[ci], cg = dst[ci + 1], cb = dst[ci + 2], ca = dst[ci + 3];
    if (x > 0) visit(p - 1, cr, cg, cb, ca);
    if (x + 1 < w) visit(p + 1, cr, cg, cb, ca);
    if (y > 0) visit(p - w, cr, cg, cb, ca);
    if (y + 1 < h) visit(p + w, cr, cg, cb, ca);
  }

  const maxShore = 26;
  const dist = new Uint8Array(total);
  for (let p = 0; p < total; p++) dist[p] = ocean[p] ? maxShore : 0;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      let d = dist[p];
      if (d === 0) continue;
      if (x > 0 && dist[p - 1] + 2 < d) d = dist[p - 1] + 2;
      if (y > 0) {
        if (dist[p - w] + 2 < d) d = dist[p - w] + 2;
        if (x > 0 && dist[p - w - 1] + 3 < d) d = dist[p - w - 1] + 3;
        if (x + 1 < w && dist[p - w + 1] + 3 < d) d = dist[p - w + 1] + 3;
      }
      dist[p] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const p = row + x;
      let d = dist[p];
      if (d === 0) continue;
      if (x + 1 < w && dist[p + 1] + 2 < d) d = dist[p + 1] + 2;
      if (y + 1 < h) {
        if (dist[p + w] + 2 < d) d = dist[p + w] + 2;
        if (x > 0 && dist[p + w - 1] + 3 < d) d = dist[p + w - 1] + 3;
        if (x + 1 < w && dist[p + w + 1] + 3 < d) d = dist[p + w + 1] + 3;
      }
      dist[p] = d;
    }
  }

  let landPixels = 0;
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    if (!ocean[p]) {
      if (dst[i + 3] >= 24) landPixels++;
      continue;
    }
    const d = dist[p];
    if (d >= maxShore) {
      dst[i] = 0; dst[i + 1] = 0; dst[i + 2] = 0; dst[i + 3] = 0;
    } else {
      const t = 1 - d / maxShore;
      dst[i] = 38;
      dst[i + 1] = 148;
      dst[i + 2] = 198;
      dst[i + 3] = Math.round(t * t * 175);
    }
  }

  return { oceanPct: Math.round((qTail / total) * 100), landRatio: landPixels / total };
}

function drawOceanBackdrop(ctx, W, H, originX, originZ, scale) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#082c4a');
  grad.addColorStop(0.35, '#0f4c75');
  grad.addColorStop(0.7, '#135a86');
  grad.addColorStop(1, '#092f4f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (!Number.isFinite(scale) || scale <= 0) return;
  const step = scale < 0.35 ? 360 : 120;
  const endX = originX + W / scale;
  const endZ = originZ + H / scale;
  ctx.save();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.085)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = Math.floor(originX / step) * step; x <= endX; x += step) {
    const sx = (x - originX) * scale;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, H);
  }
  for (let z = Math.floor(originZ / step) * step; z <= endZ; z += step) {
    const sy = (z - originZ) * scale;
    ctx.moveTo(0, sy);
    ctx.lineTo(W, sy);
  }
  ctx.stroke();

  const waveStep = step * 0.5;
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.06)';
  ctx.beginPath();
  for (let z = Math.floor(originZ / waveStep) * waveStep; z <= endZ; z += waveStep) {
    const sy = (z - originZ) * scale;
    ctx.moveTo(0, sy);
    ctx.lineTo(W, sy);
  }
  ctx.stroke();
  ctx.restore();
}

let _fullMapEdgeMask = null;
let _fullMapEdgeMaskW = 0;
let _fullMapEdgeMaskH = 0;
const _BAYER_4X4 = [
   0,  8,  2, 10,
  12,  4, 14,  6,
   3, 11,  1,  9,
  15,  7, 13,  5
];

function getFullMapEdgeMask(w, h) {
  if (_fullMapEdgeMask && _fullMapEdgeMaskW === w && _fullMapEdgeMaskH === h) {
    return _fullMapEdgeMask;
  }
  const mask = document.createElement('canvas');
  mask.width = w;
  mask.height = h;
  const mctx = mask.getContext('2d');
  const img = mctx.createImageData(w, h);
  const data = img.data;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const fadeStart = 0.74;
  const fadeEnd = 0.995;
  const span = fadeEnd - fadeStart;

  for (let y = 0; y < h; y++) {
    const ny = Math.abs(y + 0.5 - cy) / cy;
    const ny2 = ny * ny;
    const ny4 = ny2 * ny2;
    const rowOff = y * w * 4;
    const bRow = (y & 3) << 2;
    for (let x = 0; x < w; x++) {
      const nx = Math.abs(x + 0.5 - cx) / cx;
      const nx2 = nx * nx;
      const d = Math.pow(nx2 * nx2 + ny4, 0.25);
      let a = 255;
      if (d >= fadeEnd) {
        a = 0;
      } else if (d > fadeStart) {
        const t = 1 - (d - fadeStart) / span;
        const smooth = t * t * (3 - 2 * t);
        const thresh = (_BAYER_4X4[bRow | (x & 3)] + 0.5) / 16;
        const dither = smooth > thresh ? 1 : 0;
        const alpha = smooth * 0.62 + dither * 0.38 * smooth;
        a = Math.max(0, Math.min(255, Math.round(alpha * 255)));
      }
      data[rowOff + x * 4 + 3] = a;
    }
  }
  mctx.putImageData(img, 0, 0);
  _fullMapEdgeMask = mask;
  _fullMapEdgeMaskW = w;
  _fullMapEdgeMaskH = h;
  return mask;
}

function ensureFramelessMapStyles() {
  if (document.getElementById('gta-clean-map-style')) return;
  const style = document.createElement('style');
  style.id = 'gta-clean-map-style';
  style.textContent = [
    '#map-modal {',
    '  background: rgba(3, 8, 16, 0.45) !important;',
    '  backdrop-filter: none !important;',
    '  -webkit-backdrop-filter: none !important;',
    '  padding: 0 !important;',
    '  align-items: center !important;',
    '  justify-content: center !important;',
    '  border: none !important;',
    '  box-shadow: none !important;',
    '  touch-action: none !important;',
    '  overscroll-behavior: none !important;',
    '}',
    '#fullmap-canvas {',
    '  display: block !important;',
    '  background: transparent !important;',
    '  border: none !important;',
    '  border-radius: 0 !important;',
    '  outline: none !important;',
    '  box-shadow: none !important;',
    '  max-width: 96vw !important;',
    '  max-height: 94vh !important;',
    '  margin: 0 auto !important;',
    '  touch-action: none !important;',
    '  overscroll-behavior: none !important;',
    '}'
  ].join('\n');
  document.head.appendChild(style);
}

function applyFramelessMapModal() {
  ensureFramelessMapStyles();
  const modal = getEl('map-modal');
  const cv = getEl('fullmap-canvas');
  if (!modal || !cv) return;

  let node = cv;
  while (node && node !== modal) {
    const parent = node.parentElement;
    if (!parent) break;

    if (parent !== modal) {
      parent.style.setProperty('background', 'transparent', 'important');
      parent.style.setProperty('background-color', 'transparent', 'important');
      parent.style.setProperty('border', 'none', 'important');
      parent.style.setProperty('box-shadow', 'none', 'important');
      parent.style.setProperty('backdrop-filter', 'none', 'important');
      parent.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
      parent.style.setProperty('padding', '0', 'important');
      parent.style.setProperty('margin', '0', 'important');
      parent.style.setProperty('width', 'auto', 'important');
      parent.style.setProperty('height', 'auto', 'important');
      parent.style.setProperty('max-width', 'none', 'important');
      parent.style.setProperty('max-height', 'none', 'important');
      parent.style.setProperty('min-width', '0', 'important');
      parent.style.setProperty('min-height', '0', 'important');
      parent.style.setProperty('border-radius', '0', 'important');
      parent.style.setProperty('overflow', 'visible', 'important');
      parent.style.setProperty('display', 'flex', 'important');
      parent.style.setProperty('align-items', 'center', 'important');
      parent.style.setProperty('justify-content', 'center', 'important');
      parent.style.setProperty('pointer-events', 'none', 'important');
    }

    for (const child of Array.from(parent.children)) {
      if (child !== node && child.tagName !== 'STYLE') {
        child.style.setProperty('display', 'none', 'important');
      }
    }
    for (const raw of Array.from(parent.childNodes)) {
      if (raw.nodeType === 3 && raw.nodeValue && raw.nodeValue.trim().length > 0) {
        raw.nodeValue = '';
      }
    }
    node = parent;
  }

  cv.style.setProperty('pointer-events', 'auto', 'important');

  if (!modal._cleanBackdropClose) {
    modal._cleanBackdropClose = true;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeMapModal();
      }
    });
  }
}

function sizeFullMapCanvas(cv) {
  if (!cv) return;
  const spanX = Math.max(1, MAP_WORLD.maxX - MAP_WORLD.minX);
  const spanZ = Math.max(1, MAP_WORLD.maxZ - MAP_WORLD.minZ);
  const targetAspect = spanX / spanZ;
  const maxW = Math.min(Math.round(window.innerWidth * 0.94), 1520);
  const maxH = Math.min(Math.round(window.innerHeight * 0.92), 980);
  let cw = maxW;
  let ch = Math.round(cw / targetAspect);
  if (ch > maxH) {
    ch = maxH;
    cw = Math.round(ch * targetAspect);
  }
  cw = Math.max(360, cw);
  ch = Math.max(260, ch);
  if (cv.width !== cw || cv.height !== ch) {
    cv.width = cw;
    cv.height = ch;
  }
  cv.style.setProperty('width', cw + 'px', 'important');
  cv.style.setProperty('height', ch + 'px', 'important');
}
let staticShapesCanvas = null;
function getStaticShapesCanvas() {
  if (staticShapesCanvas) return staticShapesCanvas;
  const spanX = MAP_WORLD.maxX - MAP_WORLD.minX;
  const spanZ = MAP_WORLD.maxZ - MAP_WORLD.minZ;
  const w = 768;
  const h = Math.max(256, Math.round(w * spanZ / spanX));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const sx = w / spanX, sz = h / spanZ;
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < mapShapes.length; i++) {
    const s = mapShapes[i];
    if (s.w >= spanX * 0.85 && s.d >= spanZ * 0.85) continue;
    ctx.fillStyle = s.color;
    ctx.fillRect((s.x - s.w / 2 - MAP_WORLD.minX) * sx, (s.z - s.d / 2 - MAP_WORLD.minZ) * sz, s.w * sx, s.d * sz);
  }
  staticShapesCanvas = cv;
  return cv;
}
let weaponWheelOpen = false;
let weaponWheelSelectedIndex = 0;
let weaponWheelHideTimer = null;
let weaponWheelCaptureMovement = true;
let lastWeaponCycleAt = 0;

const WHEEL_CARD_H = 64;
const WHEEL_GAP = 8;
const WHEEL_STEP = WHEEL_CARD_H + WHEEL_GAP;
const WHEEL_VIEW_H = 148;
const WHEEL_REST_Y = -30;

const MAP_WORLD = { minX: PLAN_EXT.minX, maxX: PLAN_EXT.maxX, minZ: PLAN_EXT.minZ, maxZ: PLAN_EXT.maxZ };

const FULL_MAP_EDGE_INSET = 0.85;
const FULL_MAP_MIN_ZOOM = 1;
const FULL_MAP_MAX_ZOOM = 8;
const fullMapView = { zoom: 1, panX: 0, panZ: 0 };
let _fullMapLastGestureScale = 1;
let _fullMapGestureActive = false;
let _fullMapLastTouchPinchDist = 0;
let _fullMapDrag = null;

function getBaseFullMapTransform(W, H) {
  const t = PLAN_FULL.fullMapTransform(W, H);
  return { ...t, scale: t.scale * FULL_MAP_EDGE_INSET };
}

function clampFullMapPan(W, H) {
  if (!Number.isFinite(fullMapView.zoom) || fullMapView.zoom <= FULL_MAP_MIN_ZOOM + 0.0001) {
    fullMapView.zoom = FULL_MAP_MIN_ZOOM;
    fullMapView.panX = 0;
    fullMapView.panZ = 0;
    return;
  }
  fullMapView.zoom = Math.min(FULL_MAP_MAX_ZOOM, fullMapView.zoom);
  const spanX = Math.max(0, MAP_WORLD.maxX - MAP_WORLD.minX);
  const spanZ = Math.max(0, MAP_WORLD.maxZ - MAP_WORLD.minZ);
  const panRatio = Math.min(0.5, 0.5 * (1 - 1 / fullMapView.zoom) * 1.15);
  const maxPanX = spanX * panRatio;
  const maxPanZ = spanZ * panRatio;
  fullMapView.panX = Number.isFinite(fullMapView.panX)
    ? Math.max(-maxPanX, Math.min(maxPanX, fullMapView.panX))
    : 0;
  fullMapView.panZ = Number.isFinite(fullMapView.panZ)
    ? Math.max(-maxPanZ, Math.min(maxPanZ, fullMapView.panZ))
    : 0;
}

function getFullMapTransform(W, H) {
  const base = getBaseFullMapTransform(W, H);
  clampFullMapPan(W, H);
  return {
    ...base,
    scale: base.scale * fullMapView.zoom,
    refX: base.refX + fullMapView.panX,
    refZ: base.refZ + fullMapView.panZ
  };
}

function updateFullMapCursor(cv) {
  if (!cv) return;
  if (_fullMapDrag) {
    cv.style.cursor = 'grabbing';
  } else if (fullMapView.zoom > FULL_MAP_MIN_ZOOM + 0.001) {
    cv.style.cursor = 'grab';
  } else {
    cv.style.cursor = 'zoom-in';
  }
}

function resetFullMapView() {
  fullMapView.zoom = FULL_MAP_MIN_ZOOM;
  fullMapView.panX = 0;
  fullMapView.panZ = 0;
  _fullMapDrag = null;
  _fullMapLastGestureScale = 1;
  _fullMapGestureActive = false;
  _fullMapLastTouchPinchDist = 0;
  updateFullMapCursor(getEl('fullmap-canvas'));
}

function zoomFullMapByFactor(factor, clientX, clientY) {
  if (!gameState.mapOpen || !Number.isFinite(factor) || factor <= 0 || factor === 1) return;
  const cv = getEl('fullmap-canvas');
  if (!cv || cv.width <= 0 || cv.height <= 0) return;

  const W = cv.width;
  const H = cv.height;
  const cx = W * 0.5;
  const cy = H * 0.5;
  const base = getBaseFullMapTransform(W, H);
  if (!Number.isFinite(base.scale) || base.scale <= 0) return;

  const oldZoom = fullMapView.zoom;
  const newZoom = Math.max(FULL_MAP_MIN_ZOOM, Math.min(FULL_MAP_MAX_ZOOM, oldZoom * factor));
  if (Math.abs(newZoom - oldZoom) < 1e-6) return;

  // Anchor zoom on the cursor position when inside the map canvas; otherwise zoom on center.
  let mx = cx;
  let my = cy;
  const rect = cv.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0 && Number.isFinite(clientX) && Number.isFinite(clientY)) {
    const inside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    if (inside) {
      mx = (clientX - rect.left) * (W / rect.width);
      my = (clientY - rect.top) * (H / rect.height);
    }
  }

  const oldScale = base.scale * oldZoom;
  const newScale = base.scale * newZoom;
  const worldX = (base.refX + fullMapView.panX) + (mx - cx) / oldScale;
  const worldZ = (base.refZ + fullMapView.panZ) + (my - cy) / oldScale;

  fullMapView.zoom = newZoom;
  fullMapView.panX = (worldX - (mx - cx) / newScale) - base.refX;
  fullMapView.panZ = (worldZ - (my - cy) / newScale) - base.refZ;
  clampFullMapPan(W, H);
  updateFullMapCursor(cv);
  renderMapCanvas(cv, false);
}

function normalizeMapWheelDeltaY(e) {
  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= 32;
  else if (e.deltaMode === 2) dy *= Math.max(window.innerHeight || 600, 300);
  return dy;
}

function getTouchPinchInfo(touches) {
  if (!touches || touches.length < 2) return null;
  const a = touches[0];
  const b = touches[1];
  const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
  if (!Number.isFinite(dist) || dist <= 0) return null;
  return {
    dist,
    clientX: (a.clientX + b.clientX) * 0.5,
    clientY: (a.clientY + b.clientY) * 0.5
  };
}

function bindFullMapZoomControls() {
  if (!window._fullMapZoomControlsBound) {
    window._fullMapZoomControlsBound = true;

    window.addEventListener('wheel', (e) => {
      const isZoomWheel = Boolean(e.ctrlKey || e.metaKey);

      // Always block browser webpage zoom from trackpad pinch (ctrl+wheel / meta+wheel).
      if (isZoomWheel) {
        e.preventDefault();
      }

      if (!gameState.mapOpen) return;

      e.preventDefault();
      e.stopPropagation();

      if (isZoomWheel && _fullMapGestureActive) return;

      const rawDy = normalizeMapWheelDeltaY(e);
      if (!Number.isFinite(rawDy) || rawDy === 0) return;

      // Trackpad pinch sends small continuous deltas; mouse wheel notches send larger discrete steps.
      const isDiscreteStep = Math.abs(rawDy) >= 50;
      const sens = (isZoomWheel && !isDiscreteStep) ? 0.012 : 0.0022;
      const expArg = Math.max(-0.45, Math.min(0.45, -rawDy * sens));
      zoomFullMapByFactor(Math.exp(expArg), e.clientX, e.clientY);
    }, { passive: false, capture: true });

    // Safari macOS/iPadOS trackpad pinch-to-zoom events.
    window.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      _fullMapGestureActive = true;
      _fullMapLastGestureScale = Number.isFinite(e.scale) && e.scale > 0 ? e.scale : 1;
    }, { passive: false, capture: true });

    window.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      const nextScale = Number.isFinite(e.scale) && e.scale > 0 ? e.scale : 1;
      const prevScale = _fullMapLastGestureScale > 0 ? _fullMapLastGestureScale : 1;
      _fullMapLastGestureScale = nextScale;
      if (!gameState.mapOpen) return;
      zoomFullMapByFactor(nextScale / prevScale, e.clientX, e.clientY);
    }, { passive: false, capture: true });

    window.addEventListener('gestureend', (e) => {
      e.preventDefault();
      _fullMapGestureActive = false;
      _fullMapLastGestureScale = 1;
    }, { passive: false, capture: true });

    // Multi-touch pinch fallback (touchscreens / tablets).
    window.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length >= 2) {
        e.preventDefault();
        _fullMapDrag = null;
        const info = getTouchPinchInfo(e.touches);
        _fullMapLastTouchPinchDist = info ? info.dist : 0;
      }
    }, { passive: false, capture: true });

    window.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches.length >= 2) {
        e.preventDefault();
        if (!gameState.mapOpen) return;
        const info = getTouchPinchInfo(e.touches);
        if (!info) return;
        if (_fullMapLastTouchPinchDist > 0) {
          zoomFullMapByFactor(info.dist / _fullMapLastTouchPinchDist, info.clientX, info.clientY);
        }
        _fullMapLastTouchPinchDist = info.dist;
      }
    }, { passive: false, capture: true });

    const resetTouchPinch = (e) => {
      if (!e.touches || e.touches.length < 2) {
        _fullMapLastTouchPinchDist = 0;
      }
    };
    window.addEventListener('touchend', resetTouchPinch, { capture: true });
    window.addEventListener('touchcancel', resetTouchPinch, { capture: true });
  }

  const cv = getEl('fullmap-canvas');
  if (cv && !cv._fullMapDragBound) {
    cv._fullMapDragBound = true;
    updateFullMapCursor(cv);

    cv.addEventListener('pointerdown', (e) => {
      if (!gameState.mapOpen || e.button !== 0 || fullMapView.zoom <= FULL_MAP_MIN_ZOOM + 0.001) return;
      _fullMapDrag = {
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY
      };
      if (typeof cv.setPointerCapture === 'function') {
        try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      }
      updateFullMapCursor(cv);
    });

    cv.addEventListener('pointermove', (e) => {
      if (!_fullMapDrag || e.pointerId !== _fullMapDrag.pointerId) return;
      if (!gameState.mapOpen) {
        _fullMapDrag = null;
        updateFullMapCursor(cv);
        return;
      }
      const rect = cv.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dxPx = (e.clientX - _fullMapDrag.lastX) * (cv.width / rect.width);
      const dyPx = (e.clientY - _fullMapDrag.lastY) * (cv.height / rect.height);
      _fullMapDrag.lastX = e.clientX;
      _fullMapDrag.lastY = e.clientY;

      const { scale } = getFullMapTransform(cv.width, cv.height);
      if (!Number.isFinite(scale) || scale <= 0) return;
      fullMapView.panX -= dxPx / scale;
      fullMapView.panZ -= dyPx / scale;
      clampFullMapPan(cv.width, cv.height);
      renderMapCanvas(cv, false);
    });

    const endDrag = (e) => {
      if (!_fullMapDrag || (e && e.pointerId !== undefined && e.pointerId !== _fullMapDrag.pointerId)) return;
      _fullMapDrag = null;
      updateFullMapCursor(cv);
    };
    cv.addEventListener('pointerup', endDrag);
    cv.addEventListener('pointercancel', endDrag);
    cv.addEventListener('dblclick', () => {
      if (!gameState.mapOpen) return;
      resetFullMapView();
      renderMapCanvas(cv, false);
    });
  }
}

function ensureLocalMinimapResources() {
  const s = _localMini.size;
  if (!_localMini.canvas) {
    const cv = document.createElement('canvas');
    cv.width = s;
    cv.height = s;
    _localMini.canvas = cv;
    _localMini.ctx = cv.getContext('2d');
    _localMini.imgData = _localMini.ctx.createImageData(s, s);
    _localMini.pixels = new Uint8Array(s * s * 4);
  }
  if (!_localMini.target) {
    _localMini.target = new THREE.WebGLRenderTarget(s, s, {
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter
    });
  }
  if (!_localMini.cam) {
    _localMini.cam = new THREE.OrthographicCamera(-220, 220, 220, -220, 1, 1600);
    _localMini.cam.up.set(0, 0, -1);      
  }
}

function captureLocalMinimap(W, H, scale) {
  if (_localMini.disabled || !renderer || !scene || gameState.screen !== 'playing' || meteorDrop.active) {
    return _localMini.canvas ? _localMini : null;
  }

  const now = performance.now();
  const half = Math.max(220, (Math.max(W, H) / scale) * 0.8);
  const dx = player.x - _localMini.cx;
  const dz = player.z - _localMini.cz;
  const movedSq = dx * dx + dz * dz;
  const elapsed = now - _localMini.t;
  const hasCache = _localMini.t > -Infinity && _localMini.canvas;
  const needMove = movedSq >= 18 * 18 && elapsed >= 260;
  const needIdle = elapsed >= 1800;

  if (now < _localMini.backoffUntil || (hasCache && !needMove && !needIdle)) {
    return hasCache ? _localMini : null;
  }

  const t0 = now;
  const oldBg = scene.background;
  const savedFog = flattenFogForMap(scene.fog);
  const hasShadowMap = Boolean(renderer.shadowMap);
  const oldShadowAuto = hasShadowMap ? renderer.shadowMap.autoUpdate : false;
  const oldShadowNeeds = hasShadowMap ? renderer.shadowMap.needsUpdate : false;
  const oldAutoClear = renderer.autoClear;
  const oldScissorTest = typeof renderer.getScissorTest === 'function' ? renderer.getScissorTest() : false;
  if (typeof renderer.getClearColor === 'function') renderer.getClearColor(_tmpClearColor);
  const oldClearAlpha = typeof renderer.getClearAlpha === 'function' ? renderer.getClearAlpha() : 1;
  const currentTarget = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  const hideList = [];

  try {
    ensureLocalMinimapResources();
    const cam = _localMini.cam;
    const camY = Math.max(550, (player.y || 0) + 400);
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = camY + 600;
    cam.position.set(player.x, camY, player.z);
    cam.lookAt(player.x, 0, player.z);
    cam.updateProjectionMatrix();

    if (hasShadowMap) {
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = false;
    }
    renderer.autoClear = true;
    if (typeof renderer.setScissorTest === 'function') renderer.setScissorTest(false);
    if (typeof renderer.setClearColor === 'function') renderer.setClearColor(0x000000, 0);
    scene.background = null;

    for (const o of [meteorGroup, meteorReticle, skyGroup]) {
      if (o) { hideList.push({ obj: o, vis: o.visible }); o.visible = false; }
    }

    renderer.setRenderTarget(_localMini.target);
    renderer.clear(true, true, true);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(_localMini.target, 0, 0, _localMini.size, _localMini.size, _localMini.pixels);
    renderer.setRenderTarget(currentTarget);

    const convertLinearToSrgb = !('outputColorSpace' in renderer) || renderer.outputColorSpace === THREE.SRGBColorSpace;
    writePixelsToCanvas(_localMini.pixels, _localMini.size, _localMini.size, _localMini.ctx, _localMini.imgData, convertLinearToSrgb);
    _localMini.cx = player.x;
    _localMini.cz = player.z;
    _localMini.half = half;
    _localMini.t = now;
  } catch (err) {
    _localMini.backoffUntil = now + 5000;
    if (!_localMini.warned) {
      _localMini.warned = true;
      console.warn('Local top-down minimap capture failed:', err);
    }
  } finally {
    try { renderer.setRenderTarget(currentTarget); } catch (_) {
      try { renderer.setRenderTarget(null); } catch (__) {}
    }
    try { if (typeof renderer.setScissorTest === 'function') renderer.setScissorTest(oldScissorTest); } catch (_) {}
    try { if (typeof renderer.setClearColor === 'function') renderer.setClearColor(_tmpClearColor, oldClearAlpha); } catch (_) {}
    renderer.autoClear = oldAutoClear;
    if (hasShadowMap) {
      renderer.shadowMap.autoUpdate = oldShadowAuto;
      renderer.shadowMap.needsUpdate = oldShadowNeeds;
    }
    restoreFogForMap(savedFog);
    scene.background = oldBg;
    for (const item of hideList) item.obj.visible = item.vis;

    const dt = performance.now() - t0;
    if (dt > 300) {
      _localMini.disabled = true;
      console.warn('[Map] Local minimap capture took ' + Math.round(dt) + 'ms; disabling live refresh to prevent stalls.');
    } else if (dt > 100) {
      _localMini.backoffUntil = now + 2500;
    }
  }

  return _localMini.t > -Infinity ? _localMini : null;
}

export function captureSatelliteSnapshot(force = false) {
  if (satelliteMapCanvas || _snapshotInFlight || !renderer || !scene) return;
  const now = performance.now();
  if (!force && (_snapshotAttempts >= MAX_SNAPSHOT_ATTEMPTS || now - _snapshotLastAttemptAt < 650)) return;
  _snapshotInFlight = true;
  _snapshotAttempts += 1;
  _snapshotLastAttemptAt = now;

  const t0 = now;
  const oldBg = scene.background;
  const savedFog = flattenFogForMap(scene.fog);
  const hasShadowMap = Boolean(renderer.shadowMap);
  const oldShadowAuto = hasShadowMap ? renderer.shadowMap.autoUpdate : false;
  const oldShadowNeeds = hasShadowMap ? renderer.shadowMap.needsUpdate : false;
  const oldAutoClear = renderer.autoClear;
  const oldScissorTest = typeof renderer.getScissorTest === 'function' ? renderer.getScissorTest() : false;
  if (typeof renderer.getClearColor === 'function') renderer.getClearColor(_tmpClearColor);
  const oldClearAlpha = typeof renderer.getClearAlpha === 'function' ? renderer.getClearAlpha() : 1;
  const currentTarget = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  const hideList = [];
  let renderTarget = null;

  try {
    const bounds = MAP_WORLD;
    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    const maxDim = Math.min(1024, (renderer.capabilities && renderer.capabilities.maxTextureSize) || 1024);
    const dimScale = maxDim / Math.max(spanX, spanZ, 1);
    const w = Math.max(256, Math.round(spanX * dimScale));
    const h = Math.max(256, Math.round(spanZ * dimScale));

    const canvasOut = document.createElement('canvas');
    canvasOut.width = w;
    canvasOut.height = h;
    const ctx = canvasOut.getContext('2d');

    if (hasShadowMap) {
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = false;
    }
    renderer.autoClear = true;
    if (typeof renderer.setScissorTest === 'function') renderer.setScissorTest(false);
    if (typeof renderer.setClearColor === 'function') renderer.setClearColor(0x000000, 0);
    scene.background = null;

    for (const o of [meteorGroup, meteorReticle, skyGroup]) {
      if (o) { hideList.push({ obj: o, vis: o.visible }); o.visible = false; }
    }

    const halfW = spanX / 2;
    const halfH = spanZ / 2;
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;

    const orthoCam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 10, 4000);
    orthoCam.position.set(centerX, 1800, centerZ);
    orthoCam.up.set(0, 0, -1);           
    orthoCam.lookAt(centerX, 0, centerZ);
    orthoCam.updateProjectionMatrix();

    renderTarget = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter
    });

    const pixels = new Uint8Array(w * h * 4);
    revealAllCells();
    if (typeof scene.updateMatrixWorld === 'function') scene.updateMatrixWorld();
    const doRender = () => {
      renderer.setRenderTarget(renderTarget);
      renderer.clear(true, true, true);
      renderer.render(scene, orthoCam);
      renderer.readRenderTargetPixels(renderTarget, 0, 0, w, h, pixels);
      renderer.setRenderTarget(currentTarget);
    };
    const doNoFade = () => {
      if (typeof withoutRenderFade === 'function') {
        withoutRenderFade(doRender);
      } else {
        doRender();
      }
    };
    if (typeof withoutDetailCull === 'function') {
      withoutDetailCull(doNoFade);
    } else {
      doNoFade();
    }

    const sampleStep = Math.max(4, Math.floor((w * h) / 1600) * 4);
    const r0 = pixels[0], g0 = pixels[1], b0 = pixels[2], a0 = pixels[3];
    let varied = 0;
    for (let i = 0; i < pixels.length; i += sampleStep) {
      if (
        Math.abs(pixels[i] - r0) > 6 ||
        Math.abs(pixels[i + 1] - g0) > 6 ||
        Math.abs(pixels[i + 2] - b0) > 6 ||
        Math.abs(pixels[i + 3] - a0) > 6
      ) {
        varied++;
        if (varied >= 6) break;
      }
    }
    if (varied < 6) {
      console.warn('Satellite snapshot rendered flat/blank; keeping ocean fallback.');
      return;
    }

    const convertLinearToSrgb = !('outputColorSpace' in renderer) || renderer.outputColorSpace === THREE.SRGBColorSpace;
    const imgData = ctx.createImageData(w, h);
    writePixelsToCanvas(pixels, w, h, ctx, imgData, convertLinearToSrgb, true);
    const oceanStats = clearOceanAndAddCoastline(imgData.data, w, h);
    if (oceanStats.landRatio < 0.05 && _snapshotAttempts < MAX_SNAPSHOT_ATTEMPTS) {
      console.warn('[Map] World terrain not fully loaded yet (land ' + Math.round(oceanStats.landRatio * 100) + '%); retrying...');
      return;
    }
    ctx.putImageData(imgData, 0, 0);
    satelliteMapCanvas = canvasOut;
    _miniLastT = 0;
    const miniCv = getEl('minimap-canvas');
    if (miniCv) miniCv.__miniReady = false;
    console.info('[Map] Ready in ' + Math.round(performance.now() - t0) + 'ms (' + w + 'x' + h + ', ocean cleared: ' + oceanStats.oceanPct + '%, land: ' + Math.round(oceanStats.landRatio * 100) + '%).');
  } catch (err) {
    console.warn('Satellite snapshot capture failed (using ocean fallback):', err);
  } finally {
    _snapshotInFlight = false;
    try { restoreCulling(); } catch (_) {}
    try { if (renderTarget) renderTarget.dispose(); } catch (_) {}
    try { renderer.setRenderTarget(currentTarget); } catch (_) {
      try { renderer.setRenderTarget(null); } catch (__) {}
    }
    try { if (typeof renderer.setScissorTest === 'function') renderer.setScissorTest(oldScissorTest); } catch (_) {}
    try { if (typeof renderer.setClearColor === 'function') renderer.setClearColor(_tmpClearColor, oldClearAlpha); } catch (_) {}
    renderer.autoClear = oldAutoClear;
    if (hasShadowMap) {
      renderer.shadowMap.autoUpdate = oldShadowAuto;
      renderer.shadowMap.needsUpdate = oldShadowNeeds;
    }
    restoreFogForMap(savedFog);
    scene.background = oldBg;
    for (const item of hideList) item.obj.visible = item.vis;
  }
}

// Reuse the shipped orthographic capture. Edited worlds keep the live path.
let triedSnapshot=false, useShapeMap=false;
export function scheduleSatelliteSnapshot(force = false, delayMs = 60) {
  if (useShapeMap) return;
  if(!triedSnapshot && !satelliteMapCanvas){
    triedSnapshot=true;
    let stock=false;
    try{stock=!localStorage.getItem('gta_aura_studio_level')&&!localStorage.getItem('gta_aura_studio_assets');}catch{}
    if(stock && !new URLSearchParams(location.search).has('liveMap')){
      _snapshotScheduled=true;
      const image=new Image();
      image.onload=()=>{
        _snapshotScheduled=false;
        if(image.naturalWidth!==1024 || image.naturalHeight!==888){useShapeMap=true;return;}
        satelliteMapCanvas=image;
        _miniLastT=0;
        if(gameState.mapOpen)renderMapCanvas(getEl('fullmap-canvas'),false);
      };
      // Avoid a synchronous full-world render/readback when the stock
      // capture is missing. The existing vector map remains interactive.
      image.onerror=()=>{_snapshotScheduled=false;useShapeMap=true;};
      image.src=new URL('../assets/relief.png?v=mountain-pass',import.meta.url).href;
      return;
    }
  }
  if (satelliteMapCanvas || _snapshotScheduled || _snapshotInFlight) return;
  if (!force && _snapshotAttempts >= MAX_SNAPSHOT_ATTEMPTS) return;
  _snapshotScheduled = true;
  if (_snapshotRetryTimer) clearTimeout(_snapshotRetryTimer);
  _snapshotRetryTimer = setTimeout(() => {
    _snapshotRetryTimer = null;
    _snapshotScheduled = false;
    captureSatelliteSnapshot(force);
    if (satelliteMapCanvas) {
      if (gameState.mapOpen) renderMapCanvas(getEl('fullmap-canvas'), false);
      const miniCv = getEl('minimap-canvas');
      if (miniCv && gameState.screen === 'playing') renderMapCanvas(miniCv, true);
    } else if (_snapshotAttempts < MAX_SNAPSHOT_ATTEMPTS) {
      scheduleSatelliteSnapshot(false, 750);
    }
  }, delayMs);
}

export function triggerHitmarker(isKill = false) {
  let hm = getEl('crosshair-hitmarker');
  if (!hm) {
    const ch = getEl('crosshair');
    if (ch) {
      hm = document.createElement('div');
      hm.id = 'crosshair-hitmarker';
      hm.style.cssText = 'position:absolute;inset:-10px;pointer-events:none;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity 0.04s ease-out, transform 0.04s ease-out;';
      hm.innerHTML = `
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" style="filter: drop-shadow(0 0 4px rgba(0,0,0,0.8));">
          <line x1="5" y1="5" x2="10" y2="10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
          <line x1="23" y1="5" x2="18" y2="10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
          <line x1="5" y1="23" x2="10" y2="18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
          <line x1="23" y1="23" x2="18" y2="18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
        </svg>
      `;
      ch.appendChild(hm);
      _elCache.set('crosshair-hitmarker', hm);
    }
  }
  if (hm) {
    hm.style.color = isKill ? '#ef4444' : '#ffffff';
    hm.style.opacity = '1';
    hm.style.transform = 'scale(1.25)';
    clearTimeout(hm._t);
    hm._t = setTimeout(() => {
      hm.style.opacity = '0';
      hm.style.transform = 'scale(1.0)';
    }, 140);
  }
}
hooks.triggerHitmarker = triggerHitmarker;

let lastCashVal = null;
function checkCashDelta() {
  const currentCash = Math.floor(gameState.cash);
  if (lastCashVal !== null && currentCash !== lastCashVal) {
    spawnCashPopup(currentCash - lastCashVal);
  }
  lastCashVal = currentCash;
}

function spawnCashPopup(diff) {
  const cashEl = getEl('hud-cash');
  if (!cashEl) return;
  const parent = cashEl.parentElement;
  if (parent) {
    if (!parent._relPositioned) {
      if (getComputedStyle(parent).position === 'static') {
        parent.style.position = 'relative';
      }
      parent._relPositioned = true;
    }
    const pop = document.createElement('div');
    const isPos = diff > 0;
    pop.className = `cash-popup-item ${isPos ? 'text-emerald-400' : 'text-rose-400'}`;
    pop.textContent = `${isPos ? '+' : '-'}$${Math.abs(diff).toLocaleString()}`;
    parent.appendChild(pop);
    setTimeout(() => pop.remove(), 1100);
  }
}

let lastZoneName = null;
function checkZoneChange() {
  const currentZone = gameState.zoneName;
  if (currentZone && currentZone !== lastZoneName) {
    if (lastZoneName !== null) {
      showDistrictBanner(currentZone);
    }
    lastZoneName = currentZone;
  }
}

function showDistrictBanner(zoneName) {
  let banner = getEl('district-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'district-banner';
    banner.style.cssText = `
      position: fixed;
      right: 28px;
      bottom: 42px;
      z-index: 24;
      pointer-events: none;
      opacity: 0;
      transform: translateX(20px);
      transition: opacity 0.4s ease, transform 0.4s ease;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
    `;
    banner.innerHTML = `
      <div style="font-size:10px; font-family:'Chakra Petch',sans-serif; font-weight:700; letter-spacing:0.25em; color:#f59e0b; text-transform:uppercase;">DISTRICT DISCOVERED</div>
      <div id="district-banner-name" style="font-size:26px; font-family:'Archivo Narrow',sans-serif; font-weight:700; letter-spacing:0.08em; color:#f8fafc; text-transform:uppercase; text-shadow:0 3px 12px rgba(0,0,0,0.9); line-height:1.1;"></div>
      <div style="width:100%; height:2px; background:linear-gradient(90deg, transparent, #f59e0b); margin-top:4px;"></div>
    `;
    document.body.appendChild(banner);
    _elCache.set('district-banner', banner);
  }
  const nameEl = getEl('district-banner-name');
  if (nameEl) nameEl.textContent = zoneName;

  banner.style.opacity = '1';
  banner.style.transform = 'translateX(0)';

  clearTimeout(banner._t);
  banner._t = setTimeout(() => {
    banner.style.opacity = '0';
    banner.style.transform = 'translateX(20px)';
  }, 2500);
}

let hotbarEls = null;
function buildHotbar() {
  const hb = getEl('hotbar-container');
  if (!hb) return;
  hb.innerHTML = '';
  hotbarEls = [];
  for (let i = 0; i < 5; i++) {
    const div = document.createElement('div');
    div.className = 'hotbar-slot w-14 h-14 p-1.5 flex flex-col justify-between cursor-pointer';
    div.innerHTML = `
      <div class="flex justify-between items-center text-[9px] font-tactical font-bold leading-none">
        <span data-num class="text-slate-400">${i + 1}</span>
        <span data-count class="text-slate-300"></span>
      </div>
      <div data-icon class="flex items-center justify-center my-auto"></div>
      <div data-name class="text-[8px] font-tactical uppercase text-center truncate text-slate-200 leading-none"></div>
    `;
    div.onclick = () => { gameState.activeLeftSlot = i; syncEquippedMeshes(); updateHUD(true); };
    div.oncontextmenu = event => {
      event.preventDefault();
      if (gameState.screen !== 'playing' || gameState.inCar || meteorDrop.active || !gameState.leftHotbar[i]) return;
      gameState.activeLeftSlot = i;
      useLeftHandItem(i);
    };
    hb.appendChild(div);
    hotbarEls.push({
      root: div,
      num: div.querySelector('[data-num]'),
      count: div.querySelector('[data-count]'),
      icon: div.querySelector('[data-icon]'),
      name: div.querySelector('[data-name]'),
      active: null
    });
  }
}

function updateHotbar() {
  if (!hotbarEls) buildHotbar();
  if (!hotbarEls) return;
  for (let i = 0; i < 5; i++) {
    const slot = gameState.leftHotbar[i];
    const item = slot ? LEFT_ITEMS[slot.id] : null;
    const active = i === gameState.activeLeftSlot;
    const el = hotbarEls[i];
    if (el.active !== active) {
      el.active = active;
      el.root.classList.toggle('active', active);
    }
    setClass(el.num, active ? 'text-sky-300' : 'text-slate-400');
    setText(el.count, slot && slot.count > 1 ? 'x' + slot.count : '');
    setSvgIcon(el.icon, item ? item.svg : '<span class="text-[10px]">-</span>');
    const color = item ? item.color : '#475569';
    if (el.icon.__c !== color) { el.icon.__c = color; el.icon.style.color = color; }
    setText(el.name, item ? item.name.split(' ')[0] : 'EMPTY');
  }
}

export function updateHUD(force) {
  const hn = performance.now();
  if (!force && hn - hudClock < 50) return;
  hudClock = hn;
  _hudForce = Boolean(force);

  if (weaponWheelOpen && gameState.wheelTimer <= 0) {
    hideWeaponWheel();
  }

  checkCashDelta();
  checkZoneChange();

  setText(getEl('hud-cash'), Math.floor(gameState.cash).toLocaleString());
  setText(getEl('hud-zone'), gameState.zoneName);
  setText(getEl('hud-pov'), gameState.inCar
    ? (gameState.thirdPerson ? 'AERIAL 3RD' : 'DRIVER CAB')
    : (gameState.thirdPerson ? '3RD PERSON' : '1ST PERSON'));

  const clanBadge = getEl('clan-alert-badge');
  if (activeClanAlertText && !meteorDrop.active) {
    setText(clanBadge, activeClanAlertText);
    setClass(clanBadge, activeClanAlertText.startsWith('⚠')
      ? 'glass-panel px-3 py-1.5 text-[11px] font-tactical font-bold uppercase border-l-2 border-l-rose-500 text-rose-300 animate-pulse'
      : 'glass-panel px-3 py-1.5 text-[11px] font-tactical font-bold uppercase border-l-2 border-l-amber-400 text-amber-300');
  } else {
    setClass(clanBadge, 'hidden');
  }

  const hpPct = Math.max(0, Math.min(100, (gameState.hp / gameState.maxHp) * 100));
  const stPct = Math.max(0, Math.min(100, gameState.stamina));
  const hpBar = getEl('hud-hp-bar');
  const stamBar = getEl('hud-stam-bar');
  if (hpBar) {
    setWidth(hpBar, `${hpPct.toFixed(1)}%`);
  }
  if (stamBar) {
    setWidth(stamBar, `${stPct.toFixed(1)}%`);
  }
  setText(getEl('hud-hp-val'), String(Math.ceil(gameState.hp)));
  setText(getEl('hud-stam-val'), `${Math.round(stPct)}%`);

  const ammoCard = getEl('ammo-hud-card');
  if (gameState.activeRightWeapon === 'hotdog_shooter' && !gameState.inCar) {
    setDisp(ammoCard, 'flex');
    const countEl = getEl('hud-ammo-count');
    const hintEl = getEl('hud-ammo-hint');
    const barEl = getEl('hud-sausage-bar');
    setText(countEl, `${gameState.hotdogAmmo} / ${MAX_HOTDOG_AMMO}`);
    setClass(countEl, gameState.hotdogAmmo === 0
      ? 'font-display text-sm text-rose-400 animate-pulse'
      : gameState.hotdogAmmo <= 12 ? 'font-display text-sm text-amber-400' : 'font-display text-sm text-white');
    setWidth(barEl, `${Math.round((gameState.hotdogAmmo / MAX_HOTDOG_AMMO) * 100)}%`);
    setHTML(hintEl, gameState.hotdogAmmo === 0
      ? '<span class="text-rose-400 font-bold">EMPTY! REFILL AT HOTDOG CART/STORE</span>'
      : '<span>[T] AIM</span><span class="text-amber-400">[LMB] FIRE</span>');
  } else {
    setDisp(ammoCard, 'none');
  }

  setDisp(getEl('onfoot-hotbar'), gameState.inCar ? 'none' : 'block');
  const isScoped = gameState.isAiming && gameState.activeRightWeapon === 'hotdog_shooter' && !gameState.inCar;
  setDisp(getEl('sniper-scope'), isScoped ? 'flex' : 'none');
  setDisp(getEl('crosshair'), isScoped ? 'none' : 'flex');

  if (!gameState.inCar) updateHotbar();
  _hudForce = false;
}

function getOwnedWeaponsList() {
  const owned = Array.isArray(gameState.rightWeapons)
    ? gameState.rightWeapons.map((id) => RIGHT_WEAPONS[id]).filter(Boolean)
    : [];
  if (owned.length > 0) return owned;
  return RIGHT_WEAPONS.fists ? [RIGHT_WEAPONS.fists] : Object.values(RIGHT_WEAPONS).slice(0, 1);
}

let weaponPreviewRenderer = null;
let weaponPreviewScene = null;
let weaponPreviewCamera = null;
let weaponPreviewCanvas = null;
let weaponPreviewMesh = null;
let weaponPreviewId = null;
function ensureWeaponPreview() {
  if (weaponPreviewRenderer) return;
  weaponPreviewCanvas = document.createElement('canvas');
  weaponPreviewCanvas.className = 'weapon-3d-preview';
  weaponPreviewCanvas.width = 480;
  weaponPreviewCanvas.height = 160;
  weaponPreviewCanvas.style.cssText = 'display:block;width:100%;height:100%;min-height:110px;pointer-events:none';
  weaponPreviewRenderer = new THREE.WebGLRenderer({ canvas: weaponPreviewCanvas, alpha: true, antialias: true });
  weaponPreviewRenderer.setPixelRatio(1);
  weaponPreviewRenderer.setSize(480, 160, false);
  weaponPreviewRenderer.setClearColor(0x000000, 0);
  weaponPreviewRenderer.outputColorSpace = THREE.SRGBColorSpace;
  weaponPreviewScene = new THREE.Scene();
  weaponPreviewScene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 2.1));
  const key = new THREE.DirectionalLight(0xffffff, 3.2);
  key.position.set(2.5, 3.5, 4);
  weaponPreviewScene.add(key);
  const rim = new THREE.DirectionalLight(0xfbbf24, 1.8);
  rim.position.set(-3, 1, -2);
  weaponPreviewScene.add(rim);
  weaponPreviewCamera = new THREE.PerspectiveCamera(28, 3, 0.1, 30);
  weaponPreviewCamera.position.set(0.1, 0.12, 4.4);
  weaponPreviewCamera.lookAt(0, 0, 0);
}

function renderWeaponPreview(weapon, container, nameElement = null) {
  if (!container) return;
  ensureWeaponPreview();
  if (weaponPreviewCanvas.parentElement !== container) container.appendChild(weaponPreviewCanvas);
  if (nameElement) nameElement.textContent = weapon?.name || '';
  const id = weapon?.id || '';
  if (id !== weaponPreviewId) {
    if (weaponPreviewMesh) weaponPreviewScene.remove(weaponPreviewMesh);
    weaponPreviewMesh = weapon ? buildRightWeaponMesh(id) : null;
    weaponPreviewId = id;
    if (weaponPreviewMesh) {
      const bounds = new THREE.Box3().setFromObject(weaponPreviewMesh);
      if (!bounds.isEmpty()) {
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        weaponPreviewMesh.position.sub(center);
        weaponPreviewMesh.scale.multiplyScalar(2.2 / Math.max(size.x, size.y, size.z, 0.1));
      }
      weaponPreviewMesh.rotation.y += 0.62;
      weaponPreviewMesh.rotation.x += 0.12;
      weaponPreviewScene.add(weaponPreviewMesh);
    }
  }
  weaponPreviewRenderer.render(weaponPreviewScene, weaponPreviewCamera);
}

function updateWeaponWheelPreview(w) {
  const statsEl = getEl('weapon-wheel-stats');
  if (!statsEl || !w) return;
  statsEl.style.cssText = 'margin-top:10px;width:100%;height:150px;box-sizing:border-box;overflow:hidden;padding:5px 14px;background:rgba(15,23,42,.30);backdrop-filter:blur(14px) saturate(140%);-webkit-backdrop-filter:blur(14px) saturate(140%);border:1px solid rgba(255,255,255,.16);box-shadow:0 10px 28px rgba(0,0,0,.38),inset 0 1px 0 rgba(255,255,255,.12);display:flex;align-items:center;justify-content:center;';
  renderWeaponPreview(w, statsEl);
}

function getSlotVisualStyles(position) {
  const isMiddle = position === 'middle';
  const isTop = position === 'top';
  const isBottom = position === 'bottom';

  const mask = isTop
    ? 'linear-gradient(to bottom, transparent 28%, rgba(0,0,0,0.45) 62%, #000 100%)'
    : isBottom
      ? 'linear-gradient(to top, transparent 28%, rgba(0,0,0,0.45) 62%, #000 100%)'
      : 'none';

  return {
    background: isMiddle ? 'rgba(15, 23, 42, 0.44)' : 'rgba(15, 23, 42, 0.26)',
    backdropFilter: isMiddle ? 'blur(14px) saturate(140%)' : 'blur(10px) saturate(140%)',
    border: isMiddle ? '1px solid rgba(251, 191, 36, 0.55)' : '1px solid rgba(255, 255, 255, 0.14)',
    borderLeft: isMiddle ? '3px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.14)',
    boxShadow: isMiddle
      ? '0 10px 28px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
      : 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    opacity: isMiddle ? '1' : '0.82',
    transform: isMiddle ? 'scale(1)' : 'scale(0.97)',
    mask
  };
}

function applySlotVisualStyles(el, position) {
  const s = getSlotVisualStyles(position);
  el.style.background = s.background;
  el.style.backdropFilter = s.backdropFilter;
  el.style.webkitBackdropFilter = s.backdropFilter;
  el.style.border = s.border;
  el.style.borderLeft = s.borderLeft;
  el.style.boxShadow = s.boxShadow;
  el.style.opacity = s.opacity;
  el.style.transform = s.transform;
  el.style.webkitMaskImage = s.mask;
  el.style.maskImage = s.mask;
}

function createWeaponSlotCard(w, position, targetIndex) {
  if (!w) {
    const spacer = document.createElement('div');
    spacer.style.cssText = `height:${WHEEL_CARD_H}px;width:100%;flex-shrink:0;visibility:hidden;pointer-events:none;box-sizing:border-box;`;
    return spacer;
  }

  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'weapon-wheel-item flex items-center gap-3.5 px-3.5 text-left cursor-pointer';
  card.style.cssText = `
    width: 100%;
    height: ${WHEEL_CARD_H}px;
    box-sizing: border-box;
    flex-shrink: 0;
    border-radius: 0;
    transition: transform 0.19s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.19s ease, background-color 0.19s ease, border-color 0.19s ease, box-shadow 0.19s ease;
  `;
  applySlotVisualStyles(card, position);

  card.innerHTML = `
    <div style="flex:1;min-width:0;overflow:hidden;display:flex;align-items:center;">
      <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="font-display text-base uppercase text-white tracking-wide">${w.name}</div>
    </div>
  `;

  card.onclick = () => {
    const ownedWeapons = getOwnedWeaponsList();
    const count = ownedWeapons.length;
    let clickDir = 0;
    if (count === 2) {
      clickDir = targetIndex > weaponWheelSelectedIndex ? 1 : targetIndex < weaponWheelSelectedIndex ? -1 : 0;
    } else if (count >= 3 && targetIndex !== weaponWheelSelectedIndex) {
      clickDir = targetIndex === (weaponWheelSelectedIndex + 1) % count ? 1 : -1;
    }
    selectAndEquipWheelIndex(targetIndex, clickDir);
  };

  return card;
}

function getWindowSlotsForIndex(ownedWeapons, idx) {
  const count = ownedWeapons.length;
  if (count === 1) {
    return [
      { weapon: null, index: 0 },
      { weapon: ownedWeapons[0], index: 0 },
      { weapon: null, index: 0 }
    ];
  }
  if (count === 2) {
    if (idx === 0) {
      return [
        { weapon: null, index: 0 },
        { weapon: ownedWeapons[0], index: 0 },
        { weapon: ownedWeapons[1], index: 1 }
      ];
    }
    return [
      { weapon: ownedWeapons[0], index: 0 },
      { weapon: ownedWeapons[1], index: 1 },
      { weapon: null, index: 1 }
    ];
  }
  const prevIdx = (idx - 1 + count) % count;
  const nextIdx = (idx + 1) % count;
  return [
    { weapon: ownedWeapons[prevIdx], index: prevIdx },
    { weapon: ownedWeapons[idx], index: idx },
    { weapon: ownedWeapons[nextIdx], index: nextIdx }
  ];
}

function renderWeaponWheelSlots(dir = 0, prevIndex = null) {
  const list = getEl('weapon-wheel-list');
  if (!list) return;

  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  weaponWheelSelectedIndex = Math.max(0, Math.min(count - 1, weaponWheelSelectedIndex));

  const newSlots = getWindowSlotsForIndex(ownedWeapons, weaponWheelSelectedIndex);

  list.style.cssText = `
    display: block;
    width: 100%;
    height: ${WHEEL_VIEW_H}px;
    box-sizing: border-box;
    overflow: hidden;
    background: transparent;
    border: none;
    box-shadow: none;
    padding: 0;
    margin: 0;
  `;

  list.innerHTML = '';
  const track = document.createElement('div');
  track.style.cssText = `
    display: flex;
    flex-direction: column;
    gap: ${WHEEL_GAP}px;
    width: 100%;
    will-change: transform;
  `;

  const canAnimate = dir !== 0 && count > 1 && prevIndex !== null && prevIndex !== weaponWheelSelectedIndex;

  if (canAnimate && dir > 0) {
    const oldSlots = getWindowSlotsForIndex(ownedWeapons, prevIndex);
    const outgoingTop = createWeaponSlotCard(oldSlots[0].weapon, 'top', oldSlots[0].index);
    const newTopCard = createWeaponSlotCard(newSlots[0].weapon, 'middle', newSlots[0].index);
    const newMidCard = createWeaponSlotCard(newSlots[1].weapon, 'bottom', newSlots[1].index);
    const newBotCard = createWeaponSlotCard(newSlots[2].weapon, 'bottom', newSlots[2].index);

    track.style.transform = `translateY(${WHEEL_REST_Y}px)`;
    track.appendChild(outgoingTop);
    track.appendChild(newTopCard);
    track.appendChild(newMidCard);
    track.appendChild(newBotCard);
    list.appendChild(track);

    void track.offsetHeight;
    requestAnimationFrame(() => {
      track.style.transition = 'transform 0.19s cubic-bezier(0.22, 1, 0.36, 1)';
      track.style.transform = `translateY(${WHEEL_REST_Y - WHEEL_STEP}px)`;
      if (newSlots[0].weapon) applySlotVisualStyles(newTopCard, 'top');
      if (newSlots[1].weapon) applySlotVisualStyles(newMidCard, 'middle');
    });
  } else if (canAnimate && dir < 0) {
    const oldSlots = getWindowSlotsForIndex(ownedWeapons, prevIndex);
    const newTopCard = createWeaponSlotCard(newSlots[0].weapon, 'top', newSlots[0].index);
    const newMidCard = createWeaponSlotCard(newSlots[1].weapon, 'top', newSlots[1].index);
    const newBotCard = createWeaponSlotCard(newSlots[2].weapon, 'middle', newSlots[2].index);
    const outgoingBot = createWeaponSlotCard(oldSlots[2].weapon, 'bottom', oldSlots[2].index);

    track.style.transform = `translateY(${WHEEL_REST_Y - WHEEL_STEP}px)`;
    track.appendChild(newTopCard);
    track.appendChild(newMidCard);
    track.appendChild(newBotCard);
    track.appendChild(outgoingBot);
    list.appendChild(track);

    void track.offsetHeight;
    requestAnimationFrame(() => {
      track.style.transition = 'transform 0.19s cubic-bezier(0.22, 1, 0.36, 1)';
      track.style.transform = `translateY(${WHEEL_REST_Y}px)`;
      if (newSlots[1].weapon) applySlotVisualStyles(newMidCard, 'middle');
      if (newSlots[2].weapon) applySlotVisualStyles(newBotCard, 'bottom');
    });
  } else {
    track.style.transform = `translateY(${WHEEL_REST_Y}px)`;
    track.appendChild(createWeaponSlotCard(newSlots[0].weapon, 'top', newSlots[0].index));
    track.appendChild(createWeaponSlotCard(newSlots[1].weapon, 'middle', newSlots[1].index));
    track.appendChild(createWeaponSlotCard(newSlots[2].weapon, 'bottom', newSlots[2].index));
    list.appendChild(track);
  }

  const selectedWeapon = ownedWeapons[weaponWheelSelectedIndex];
  updateWeaponWheelCenter(selectedWeapon);
  updateWeaponWheelPreview(selectedWeapon);
}

function selectAndEquipWheelIndex(nextIndex, dir = 0) {
  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  if (count === 0) return;

  const prevIndex = weaponWheelSelectedIndex;
  weaponWheelSelectedIndex = Math.max(0, Math.min(count - 1, nextIndex));
  const w = ownedWeapons[weaponWheelSelectedIndex];
  if (w) {
    gameState.activeRightWeapon = w.id;
    if (!w.isRanged) gameState.isAiming = false;
    syncEquippedMeshes();
    updateHUD(true);
  }
  sfx.uiClick();
  gameState.wheelTimer = 1.65;
  renderWeaponWheelSlots(dir, prevIndex);
}

function stepWeaponWheel(dir = 1, { isQPress = false } = {}) {
  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  if (count <= 1) {
    gameState.wheelTimer = 1.65;
    renderWeaponWheelSlots(0, null);
    return;
  }

  let nextIdx;
  let actualDir = dir > 0 ? 1 : -1;
  if (count === 2) {
    if (isQPress) {
      nextIdx = weaponWheelSelectedIndex === 0 ? 1 : 0;
      actualDir = nextIdx > weaponWheelSelectedIndex ? 1 : -1;
    } else {
      nextIdx = Math.max(0, Math.min(1, weaponWheelSelectedIndex + actualDir));
      if (nextIdx === weaponWheelSelectedIndex) {
        gameState.wheelTimer = 1.65;
        return;
      }
    }
  } else {
    nextIdx = (weaponWheelSelectedIndex + actualDir + count) % count;
  }

  selectAndEquipWheelIndex(nextIdx, actualDir);
}

function onWeaponWheelScroll(e) {
  if (!weaponWheelOpen) return;
  const wheel = getEl('radial-menu');
  if (!wheel || wheel.style.display === 'none') {
    hideWeaponWheel();
    return;
  }
  e.preventDefault();
  if (Math.abs(e.deltaY) < 2) return;
  stepWeaponWheel(e.deltaY > 0 ? 1 : -1, { isQPress: false });
}

export function showWeaponWheel({ captureMovementKeys = true, dir = 0, prevIndex = null } = {}) {
  const wheel = getEl('radial-menu');
  const list = getEl('weapon-wheel-list');
  const panel = getEl('weapon-wheel-panel');
  const backdrop = getEl('weapon-wheel-backdrop');
  const closeBtn = getEl('weapon-wheel-close');
  const centerName = getEl('wheel-center-name');
  if (!wheel || !list || !panel) return;

  if (weaponWheelHideTimer) {
    clearTimeout(weaponWheelHideTimer);
    weaponWheelHideTimer = null;
  }

  const wasAlreadyOpen = weaponWheelOpen;
  weaponWheelOpen = true;
  weaponWheelCaptureMovement = captureMovementKeys;

  const ownedWeapons = getOwnedWeaponsList();
  const activeIndex = ownedWeapons.findIndex((w) => w.id === gameState.activeRightWeapon);
  weaponWheelSelectedIndex = activeIndex >= 0 ? activeIndex : 0;

  if (backdrop) {
    backdrop.style.display = 'none';
    backdrop.style.opacity = '0';
  }
  if (closeBtn) closeBtn.style.display = 'none';
  if (centerName) centerName.style.display = 'none';

  panel.style.cssText = `
    display: flex;
    flex-direction: column;
    align-items: stretch;
    width: 356px;
    max-width: 92vw;
    box-sizing: border-box;
    background: transparent;
    border: none;
    box-shadow: none;
    padding: 0;
    opacity: ${wasAlreadyOpen ? '1' : '0'};
    transform: scale(${wasAlreadyOpen ? '1' : '0.96'});
    transition: opacity 0.16s ease-out, transform 0.16s ease-out;
  `;

  wheel.style.display = 'flex';
  wheel.style.flexDirection = 'column';
  wheel.style.alignItems = 'center';
  wheel.style.justifyContent = 'flex-start';
  wheel.style.background = 'transparent';
  wheel.style.border = 'none';
  wheel.style.boxShadow = 'none';
  wheel.style.pointerEvents = 'auto';

  renderWeaponWheelSlots(dir, prevIndex);

  if (!wasAlreadyOpen) {
    requestAnimationFrame(() => {
      panel.style.opacity = '1';
      panel.style.transform = 'scale(1)';
    });
  }

  wheel.removeEventListener('wheel', onWeaponWheelScroll);
  wheel.addEventListener('wheel', onWeaponWheelScroll, { passive: false });

  document.removeEventListener('keydown', onWeaponWheelKeydown);
  document.addEventListener('keydown', onWeaponWheelKeydown);
  gameState.wheelTimer = 1.65;
}

function updateWeaponWheelCenter(w) {
  const nameEl = getEl('wheel-center-name');
  if (nameEl && w) nameEl.textContent = w.name;
}

function onWeaponWheelKeydown(e) {
  if (!weaponWheelOpen) return;
  const wheel = getEl('radial-menu');
  if (!wheel || wheel.style.display === 'none') {
    hideWeaponWheel();
    return;
  }

  if (e.key === 'q' || e.key === 'Q') {
    e.preventDefault();
    const now = performance.now();
    if (now - lastWeaponCycleAt < 40) return;
    lastWeaponCycleAt = now;
    stepWeaponWheel(1, { isQPress: true });
    return;
  }

  const isMoveNext = e.key === 'ArrowDown' || (weaponWheelCaptureMovement && (e.key === 's' || e.key === 'S'));
  const isMovePrev = e.key === 'ArrowUp' || (weaponWheelCaptureMovement && (e.key === 'w' || e.key === 'W'));
  const isConfirm = e.key === 'Enter' || (weaponWheelCaptureMovement && e.key === ' ');

  if (isMoveNext) {
    e.preventDefault();
    stepWeaponWheel(1, { isQPress: false });
  } else if (isMovePrev) {
    e.preventDefault();
    stepWeaponWheel(-1, { isQPress: false });
  } else if (isConfirm) {
    e.preventDefault();
    selectAndEquipWheelIndex(weaponWheelSelectedIndex, 0);
    hideWeaponWheel();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    hideWeaponWheel();
  }
}

export function hideWeaponWheel() {
  const wheel = getEl('radial-menu');
  const panel = getEl('weapon-wheel-panel');
  const backdrop = getEl('weapon-wheel-backdrop');

  if (wheel) wheel.removeEventListener('wheel', onWeaponWheelScroll);
  document.removeEventListener('keydown', onWeaponWheelKeydown);

  if (!weaponWheelOpen) {
    if (wheel && wheel.style.display !== 'none') {
      wheel.style.display = 'none';
      wheel.style.pointerEvents = 'none';
    }
    return;
  }
  weaponWheelOpen = false;

  if (panel) {
    panel.style.opacity = '0';
    panel.style.transform = 'scale(0.95)';
  }
  if (backdrop) {
    backdrop.style.opacity = '0';
  }

  if (weaponWheelHideTimer) clearTimeout(weaponWheelHideTimer);
  weaponWheelHideTimer = setTimeout(() => {
    weaponWheelHideTimer = null;
    if (wheel) {
      wheel.style.display = 'none';
      wheel.style.pointerEvents = 'none';
    }
  }, 180);
}

export function cycleRightWeapon(dir = 1) {
  if (gameState.inCar || meteorDrop.active) return;
  lastWeaponCycleAt = performance.now();

  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  const idx = ownedWeapons.findIndex((w) => w.id === gameState.activeRightWeapon);
  const currentIdx = idx >= 0 ? idx : 0;

  let nextIdx;
  let actualDir = dir > 0 ? 1 : -1;
  if (count <= 1) {
    nextIdx = 0;
    actualDir = 0;
  } else if (count === 2) {
    nextIdx = currentIdx === 0 ? 1 : 0;
    actualDir = nextIdx > currentIdx ? 1 : -1;
  } else {
    nextIdx = (currentIdx + actualDir + count) % count;
  }

  const nextWeapon = ownedWeapons[nextIdx];
  if (nextWeapon) {
    gameState.activeRightWeapon = nextWeapon.id;
    if (gameState.activeRightWeapon !== 'hotdog_shooter') {
      gameState.isAiming = false;
    }
  }
  sfx.uiClick();
  syncEquippedMeshes();
  updateHUD(true);
  showWeaponWheel({
    captureMovementKeys: false,
    dir: actualDir,
    prevIndex: currentIdx
  });
}

export function renderMapCanvasBase(canvasEl, centerOnPlayer) {
  if (!canvasEl) return;

  const ctx = canvasEl.getContext('2d');
  const W = canvasEl.width;
  const H = canvasEl.height;
  const TWO_PI = Math.PI * 2;
  ctx.clearRect(0, 0, W, H);

  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';

  if (centerOnPlayer) {
    const scale = 0.65;
    const cx = W / 2;
    const cy = H / 2;
    const cullRadius = (Math.hypot(cx, cy) / scale) + 20;
    const cullRadiusSq = cullRadius * cullRadius;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    drawOceanBackdrop(ctx, W, H, player.x - cx / scale, player.z - cy / scale, scale);

    ctx.save();
    ctx.translate(cx - player.x * scale, cy - player.z * scale);

    if (satelliteMapCanvas) {
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(satelliteMapCanvas, MAP_WORLD.minX * scale, MAP_WORLD.minZ * scale, mapW, mapH);
    } else {
      const shapes = getStaticShapesCanvas();
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(shapes, MAP_WORLD.minX * scale, MAP_WORLD.minZ * scale, mapW, mapH);
    }

    ctx.restore();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(player.yaw);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 24, -Math.PI / 2 - 0.42, -Math.PI / 2 + 0.42);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -8.5);
    ctx.lineTo(5.5, 5.5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5.5, 5.5);
    ctx.closePath();
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);

    ctx.restore();

    const nx = cx;
    const ny = 12;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.5;
    ctx.fillRect(nx - 8, ny - 8, 16, 16);
    ctx.strokeRect(nx - 8, ny - 8, 16, 16);

    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 10px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    ctx.restore();

    const northEl = getEl('minimap-north');
    if (northEl) setDisp(northEl, 'none');
  } else {
    const cx = W / 2;
    const cy = H / 2;
    const { scale, refX, refZ } = getFullMapTransform(W, H);
    const toCanvasX = (wx) => cx + (wx - refX) * scale;
    const toCanvasY = (wz) => cy + (wz - refZ) * scale;

    drawOceanBackdrop(ctx, W, H, refX - cx / scale, refZ - cy / scale, scale);

    if (satelliteMapCanvas) {
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(satelliteMapCanvas, toCanvasX(MAP_WORLD.minX), toCanvasY(MAP_WORLD.minZ), mapW, mapH);
    } else {
      const shapes = getStaticShapesCanvas();
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(shapes, toCanvasX(MAP_WORLD.minX), toCanvasY(MAP_WORLD.minZ), mapW, mapH);
    }

    const px = toCanvasX(player.x);
    const py = toCanvasY(player.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(player.yaw);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 18, -Math.PI / 2 - 0.42, -Math.PI / 2 + 0.42);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(4.5, 4.5);
    ctx.lineTo(0, 2);
    ctx.lineTo(-4.5, 4.5);
    ctx.closePath();
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }
}

function setFocusedPauseBtn(target) {
  const menu = getEl('pause-menu');
  if (!menu) return;
  menu.querySelectorAll('.menu-panel > button.menu-line').forEach((btn) => {
    btn.classList.toggle('is-focused', btn === target && !btn.disabled);
  });
}

export function setScreen(nextScreen) {
  hooks.releaseControls?.();
  if (nextScreen !== 'playing') persistWorld();
  if (nextScreen === 'start') { activeWorld = null; showStartPanel(null); }
  gameState.screen = nextScreen;
  document.body.classList.toggle('menu-active', nextScreen === 'start');
  hooks.syncFpVisibility?.(nextScreen);
  document.body.classList.toggle('pause-active', nextScreen === 'paused');
  closeSubModals();
  hooks.setAircraftScreen(nextScreen);
  setDisp(getEl('start-menu'), nextScreen === 'start' ? 'flex' : 'none');
  setDisp(getEl('hud'), nextScreen === 'playing' ? 'block' : 'none');
  setDisp(getEl('pause-menu'), nextScreen === 'paused' ? 'flex' : 'none');
  if (nextScreen === 'paused') {
    setPauseSettingsOpen(false);
    const pauseMenu = getEl('pause-menu');
    if (pauseMenu && document.activeElement && pauseMenu.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    setFocusedPauseBtn(getEl('btn-pause-resume'));
  }

  if (nextScreen !== 'playing') {
    inputState.isPrimaryFireHeld = false;
    gameState.isAiming = false;
    hideWeaponWheel();
    sfx.updateEngine(false, 0, false);
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
  } else {
    if (!satelliteMapCanvas) scheduleSatelliteSnapshot(false, 120);
    updateHUD(true);
  }
}

export function closeSubModals() {
  closePawn();
  gameState.inventoryOpen = false;
  gameState.mapOpen = false;
  gameState.settingsOpen = false;
  setStartSettingsOpen(false);
  setPauseSettingsOpen(false);
  setDisp(getEl('inventory-menu'), 'none');
  setDisp(getEl('map-modal'), 'none');
  setDisp(getEl('settings-menu'), 'none');
}

export function openInventoryModal() {
  if (gameState.screen !== 'playing' || gameState.inCar || meteorDrop.active) return;
  closeSubModals();
  hideWeaponWheel();
  hooks.releaseControls?.();
  gameState.inventoryOpen = true;
  gameState.inspectedLeftSlot = gameState.activeLeftSlot;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  renderInventoryModal();
  setDisp(getEl('inventory-menu'), 'flex');
}

export function closeInventoryModal() {
  closePawn();
  gameState.inventoryOpen = false;
  setDisp(getEl('inventory-menu'), 'none');
}

export function renderInventoryModal() {
  const grid = getEl('inv-left-grid');
  if (!grid) return;
  let goods = document.getElementById('pawn-inventory-goods');
  if (!goods) { goods=document.createElement('p'); goods.id='pawn-inventory-goods'; goods.style.cssText='margin:8px 0;color:#e6c686;font-size:13px'; grid.after(goods); }
  goods.textContent = pawnInventoryText() ? 'Pawnable goods - '+pawnInventoryText() : '';
  grid.innerHTML = '';
  for (let i = 0; i < 5; i++) {
    const slot = gameState.leftHotbar[i];
    const item = slot ? LEFT_ITEMS[slot.id] : null;
    const equipped = i === gameState.activeLeftSlot;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inv-glass-slot text-center flex flex-col items-center justify-between cursor-pointer';
    btn.style.cssText = `
      height: 88px;
      padding: 8px 6px;
      box-sizing: border-box;
      border-radius: 0;
      background: ${equipped ? 'rgba(15, 23, 42, 0.48)' : 'rgba(15, 23, 42, 0.28)'};
      backdrop-filter: blur(${equipped ? 14 : 10}px) saturate(140%);
      -webkit-backdrop-filter: blur(${equipped ? 14 : 10}px) saturate(140%);
      border: 1px solid ${equipped ? 'rgba(251, 191, 36, 0.55)' : 'rgba(255, 255, 255, 0.14)'};
      border-left: ${equipped ? '3px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.14)'};
      box-shadow: ${equipped
        ? '0 8px 22px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
        : 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'};
      transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    `;
    btn.innerHTML = `
      <div class="w-full flex justify-between items-center text-[9px] font-tactical leading-none">
        <span class="${equipped ? 'text-amber-300 font-bold' : 'text-slate-400'}">${i + 1}</span>
        <span class="text-emerald-400 font-bold">${equipped ? 'ACTIVE' : '&nbsp;'}</span>
      </div>
      <div style="height:32px;display:flex;align-items:center;justify-content:center;color:${item ? item.color : '#64748b'}">${item ? item.svg : '<span class="text-slate-500 text-lg">&mdash;</span>'}</div>
      <div class="w-full flex items-center justify-between text-[9px] font-tactical uppercase leading-none">
        <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="text-slate-200 pr-1">${item ? item.name : 'EMPTY'}</span>
        <span class="text-amber-300 font-display flex-shrink-0">${slot && slot.count > 1 ? `x${slot.count}` : '&nbsp;'}</span>
      </div>
    `;
    btn.onclick = () => {
      gameState.inspectedLeftSlot = i;
      gameState.activeLeftSlot = i;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD(true);
      renderInventoryModal();
    };
    btn.oncontextmenu = event => {
      event.preventDefault();
      if (!gameState.inCar && !meteorDrop.active && slot) useLeftHandItem(i);
    };
    grid.appendChild(btn);
  }

  const rawInsp = Number.isInteger(gameState.inspectedLeftSlot) ? gameState.inspectedLeftSlot : gameState.activeLeftSlot;
  const inspIndex = Math.max(0, Math.min(4, Number.isInteger(rawInsp) ? rawInsp : 0));
  const inspSlot = gameState.leftHotbar[inspIndex];
  const inspItem = inspSlot ? LEFT_ITEMS[inspSlot.id] : null;
  const inspBox = getEl('inv-left-inspector');

  if (inspBox) {
    inspBox.style.cssText = `
      height: 112px;
      box-sizing: border-box;
      overflow: hidden;
      padding: 14px 16px;
      border-radius: 0;
      background: rgba(15, 23, 42, 0.36);
      backdrop-filter: blur(14px) saturate(140%);
      -webkit-backdrop-filter: blur(14px) saturate(140%);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.12);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    `;
  }

  const useBtn = getEl('btn-inv-use');
  const dropBtn = getEl('btn-inv-drop');
  if (useBtn) {
    useBtn.disabled = !inspItem;
    useBtn.style.opacity = inspItem ? '1' : '0.35';
    useBtn.style.pointerEvents = inspItem ? 'auto' : 'none';
  }
  if (dropBtn) {
    dropBtn.disabled = !inspItem;
    dropBtn.style.opacity = inspItem ? '1' : '0.35';
    dropBtn.style.pointerEvents = inspItem ? 'auto' : 'none';
  }

  if (inspBox) {
    if (inspItem) {
      const effectColor = inspItem.id === 'medkit' ? 'text-emerald-400' :
                          inspItem.id === 'energy_drink' ? 'text-sky-400' :
                          inspItem.id === 'burger' ? 'text-amber-400' : 'text-rose-400';
      inspBox.innerHTML = `
        <div class="flex items-center justify-between gap-4">
          <div class="flex-1 min-w-0">
            <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="font-display text-base uppercase text-white flex items-center gap-2">
              <span>${inspItem.name}</span>
              <span class="text-xs text-amber-300 font-tactical">(x${inspSlot.count})</span>
            </div>
            <div class="text-xs font-tactical font-bold ${effectColor} mt-0.5">${inspItem.stat}</div>
          </div>
          <div style="width:40px;height:40px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:${inspItem.color}">${inspItem.svg}</div>
        </div>
        <div class="pt-2 border-t border-white/12 flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-[9px] font-tactical uppercase tracking-wider text-amber-400 flex-shrink-0">EFFECT</span>
            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="text-white">${getItemEffectText(inspItem)}</span>
          </div>
          <span class="text-[9px] font-tactical uppercase text-slate-400 flex-shrink-0">SLOT ${inspIndex + 1}</span>
        </div>
      `;
    } else {
      inspBox.innerHTML = `
        <div class="flex items-center justify-center h-full text-center">
          <div class="font-display text-sm uppercase tracking-wider text-slate-400">EMPTY SLOT ${inspIndex + 1}</div>
        </div>
      `;
    }
  }

  const rList = getEl('inv-right-list');
  if (!rList) return;
  rList.style.cssText = `
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: transparent;
    border: none;
    box-shadow: none;
  `;
  rList.innerHTML = '';

  const ownedIds = Array.isArray(gameState.rightWeapons) ? gameState.rightWeapons : [];
  for (let i = 0; i < ownedIds.length; i++) {
    const wId = ownedIds[i];
    const w = RIGHT_WEAPONS[wId];
    if (!w) continue;
    const isEq = wId === gameState.activeRightWeapon;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'inv-glass-weapon flex items-center gap-3.5 px-3.5 cursor-pointer w-full text-left';
    row.style.cssText = `
      width: 100%;
      height: 60px;
      box-sizing: border-box;
      flex-shrink: 0;
      border-radius: 0;
      background: ${isEq ? 'rgba(15, 23, 42, 0.46)' : 'rgba(15, 23, 42, 0.28)'};
      backdrop-filter: blur(${isEq ? 14 : 10}px) saturate(140%);
      -webkit-backdrop-filter: blur(${isEq ? 14 : 10}px) saturate(140%);
      border: 1px solid ${isEq ? 'rgba(251, 191, 36, 0.55)' : 'rgba(255, 255, 255, 0.14)'};
      border-left: ${isEq ? '3px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.14)'};
      box-shadow: ${isEq
        ? '0 10px 26px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
        : 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'};
      transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    `;

    row.innerHTML = `<span class="font-display text-base uppercase text-white leading-tight">${w.name}</span>`;
    row.onclick = () => {
      gameState.activeRightWeapon = wId;
      if (!w.isRanged) gameState.isAiming = false;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD(true);
      renderInventoryModal();
    };
    rList.appendChild(row);
  }
  const activeWeapon = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  renderWeaponPreview(activeWeapon, getEl('inv-right-preview'), getEl('inv-right-preview-name'));
}

function getItemEffectText(item) {
  switch (item.id) {
    case 'medkit': return 'Restores 50 HP instantly';
    case 'energy_drink': return 'Restores 60 Stamina instantly';
    case 'burger': return 'Restores 35 HP over 5 seconds';
    case 'cash_bundle': return `Grants $${item.value || 500} cash`;
    default: return 'Unknown effect';
  }
}

function syncRenderDistanceControls() {
  const v = clampRenderDistance(gameState.settings.renderDistance);
  gameState.settings.renderDistance = v;
  for (const [inp, lab] of [['setting-rd', 'setting-rd-val'], ['start-setting-rd', 'start-setting-rd-val'], ['pause-setting-rd', 'pause-setting-rd-val']]) {
    const el = getEl(inp);
    if (el) el.value = v;
    setText(getEl(lab), `${v} m`);
  }
}

function syncSensitivityControls() {
  const raw = Number(gameState.settings.sensitivity);
  const v = Number.isFinite(raw) ? raw : 1.0;
  gameState.settings.sensitivity = v;
  for (const [inp, lab] of [['setting-sens', 'setting-sens-val'], ['start-setting-sens', 'start-setting-sens-val'], ['pause-setting-sens', 'pause-setting-sens-val']]) {
    const el = getEl(inp);
    if (el) el.value = v;
    setText(getEl(lab), `${v.toFixed(2)}x`);
  }
}

function showStartPanel(id) {
  getEl('start-menu').classList.toggle('is-settings-open', Boolean(id));
  for (const panelId of ['start-settings-panel', 'start-worlds-panel', 'start-mp-panel', 'start-new-panel']) {
    const panel = getEl(panelId);
    panel.style.display = panelId === id ? 'flex' : 'none';
    if (panelId === id) panel.classList.remove('hidden');
    else if (panel.contains(document.activeElement)) document.activeElement.blur();
  }
}
function setStartSettingsOpen(open) {
  if (!open && getEl('start-settings-panel').style.display !== 'flex') return;
  showStartPanel(open ? 'start-settings-panel' : null);
  if (open) {
    syncSensitivityControls();
    syncRenderDistanceControls();
    syncSettingsButtons();
  }
}

function setPauseSettingsOpen(open) {
  const pauseMenu = getEl('pause-menu');
  const panel = getEl('pause-settings-panel');
  if (pauseMenu) pauseMenu.classList.toggle('is-settings-open', open);
  if (panel) {
    panel.style.display = open ? 'flex' : 'none';
    if (!open && document.activeElement && panel.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }
  if (open) {
    if (pauseMenu && document.activeElement && pauseMenu.contains(document.activeElement) && !(panel && panel.contains(document.activeElement))) {
      document.activeElement.blur();
    }
    syncSensitivityControls();
    syncRenderDistanceControls();
    syncSettingsButtons();
  }
}

export function openSettingsModal() {
  closeSubModals();
  hooks.releaseControls?.();
  gameState.settingsOpen = true;
  const sensSlider = getEl('setting-sens');
  if (sensSlider) sensSlider.value = gameState.settings.sensitivity;
  setText(getEl('setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
  syncRenderDistanceControls();
  syncSettingsButtons();
  setDisp(getEl('settings-menu'), 'flex');
}

export function closeSettingsModal() {
  gameState.settingsOpen = false;
  setDisp(getEl('settings-menu'), 'none');
}

const GFX_DESC_MAP = {
  low: ['LOW • HIGH FPS', 'Flat low-poly shading without procedural textures or dynamic shadows for maximum frame rate.'],
  medium: ['MEDIUM • PBR TEXTURES', 'Procedural PBR textures with metallic clearcoat vehicles, real glass windows, proximity LODs, and 1024x1024 shadows.'],
  high: ['HIGH • ULTRA PBR & SKY', 'Full procedural bump maps, 2048x2048 soft shadows, architectural trim, and atmospheric sky dome.']
};

export function syncSettingsButtons() {
  const tier = gameState.settings.graphics;
  document.querySelectorAll('.gfx-choice').forEach((btn) => {
    const isMatch = btn.dataset.gfx === tier;
    btn.className = isMatch
      ? 'gfx-choice menu-btn-primary py-2.5 px-3 text-center font-display text-sm uppercase cursor-pointer'
      : 'gfx-choice menu-btn py-2.5 px-3 text-center font-display text-sm uppercase text-slate-200 cursor-pointer';
  });
  const desc = GFX_DESC_MAP[tier] || GFX_DESC_MAP.medium;
  setText(getEl('setting-gfx-desc'), desc[0]);
  setText(getEl('setting-gfx-detail'), desc[1]);

  const sfxBtn = getEl('btn-setting-sfx');
  if (sfxBtn) {
    setText(sfxBtn, gameState.settings.sfx ? 'ENABLED' : 'MUTED');
    setClass(sfxBtn, gameState.settings.sfx
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer');
  }

  const startSfxBtn = getEl('btn-start-setting-sfx');
  if (startSfxBtn) {
    setText(startSfxBtn, gameState.settings.sfx ? 'ENABLED' : 'MUTED');
    setClass(startSfxBtn, gameState.settings.sfx
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer');
  }

  const pauseSfxBtn = getEl('btn-pause-setting-sfx');
  if (pauseSfxBtn) {
    setText(pauseSfxBtn, gameState.settings.sfx ? 'ENABLED' : 'MUTED');
    setClass(pauseSfxBtn, gameState.settings.sfx
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer');
  }

  const startGfxDesc = getEl('start-setting-gfx-desc');
  if (startGfxDesc) setText(startGfxDesc, (GFX_DESC_MAP[tier] || GFX_DESC_MAP.medium)[0]);

  const pauseGfxDesc = getEl('pause-setting-gfx-desc');
  if (pauseGfxDesc) setText(pauseGfxDesc, (GFX_DESC_MAP[tier] || GFX_DESC_MAP.medium)[0]);

}

export function openMapModal() {
  if (gameState.screen !== 'playing' || meteorDrop.active) return;
  closeSubModals();
  hideWeaponWheel();
  hooks.releaseControls?.();
  gameState.mapOpen = true;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  applyFramelessMapModal();
  resetFullMapView();
  bindFullMapZoomControls();
  const mapCv = getEl('fullmap-canvas');
  sizeFullMapCanvas(mapCv);
  renderMapCanvas(mapCv, false);
  setDisp(getEl('map-modal'), 'flex');
  if (!satelliteMapCanvas) {
    scheduleSatelliteSnapshot(true);
  }
}

export function closeMapModal() {
  gameState.mapOpen = false;
  _fullMapDrag = null;
  _fullMapLastGestureScale = 1;
  _fullMapGestureActive = false;
  _fullMapLastTouchPinchDist = 0;
  setDisp(getEl('map-modal'), 'none');
}

function captureSave() {
  return {
    title: 'Grand Theft Aura',
    version: 9,
    timestamp: new Date().toISOString(),
    player: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch },
    bicycle: saveBicycleState(),
    state: {
      hp: gameState.hp,
      stamina: gameState.stamina,
      cash: gameState.cash,
      pawn: savePawnState(),
      hotdogAmmo: gameState.hotdogAmmo,
      ak47Ammo: Number.isFinite(gameState.ak47Ammo) ? gameState.ak47Ammo : 30,
      ak47Reserve: Number.isFinite(gameState.ak47Reserve) ? gameState.ak47Reserve : 270,
      jobs: hooks.saveJobs?.(),
      kingpinJobReceived: gameState.kingpinJobReceived,
      kingpinDoorOpened: gameState.kingpinDoorOpened,
      weaponAmmo: gameState.weaponAmmo,
      rightWeapons: gameState.rightWeapons,
      activeRightWeapon: gameState.activeRightWeapon,
      leftHotbar: gameState.leftHotbar,
      activeLeftSlot: gameState.activeLeftSlot,
      thirdPerson: gameState.thirdPerson,
      settings: gameState.settings
    }
  };
}

function downloadWorld(world) {
  const payload = { ...world.data, name: world.name };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${world.name}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  sfx.pickup();

}

const WORLD_KEY = 'grand-theft-aura-worlds';
let activeWorld = null;
let initialSave;
function readWorlds() {
  return JSON.parse(localStorage.getItem(WORLD_KEY) || '[]');
}
function writeWorlds(worlds) {
  localStorage.setItem(WORLD_KEY, JSON.stringify(worlds));
}
function addWorld(name, data) {
  const world = { id: `${Date.now()}-${Math.random()}`, name, data };
  writeWorlds([...readWorlds(), world]);
  return world;
}
function nextWorldName() {
  const names = new Set(readWorlds().map(world => String(world.name).toLowerCase()));
  let number = 1;
  while (names.has(`world${number}`)) number++;
  return `world${number}`;
}
function persistWorld() {
  if (!activeWorld || hooks.mpActive() || gameState.introActive || gameState.kingpinDialogueActive || meteorDrop.active || gameState.screen === 'start') return;
  try {
    const worlds = readWorlds();
    const world = worlds.find(entry => entry.id === activeWorld.id);
    if (!world) return;
    world.data = captureSave();
    writeWorlds(worlds);
  } catch (err) { console.error('Unable to save world', err); }
}
function renderWorlds() {
  const list = getEl('world-list');
  list.replaceChildren();
  const worlds = readWorlds();
  if (!worlds.length) {
    const empty = document.createElement('div');
    empty.className = 'menu-setting-row text-center text-slate-300';
    empty.textContent = 'Empty';
    list.append(empty);
  }
  for (const world of worlds) {
    const row = document.createElement('div');
    row.className = 'menu-setting-row menu-setting-row-inline';
    const open = document.createElement('button');
    open.className = 'menu-btn flex-1 text-left px-3 py-2 font-display';
    open.style.overflowWrap = 'anywhere';
    open.style.minWidth = '0';
    open.textContent = world.name;
    open.onclick = () => {
      hooks.mpShutdown();
      activeWorld = world;
      showStartPanel(null);
      loadWorld(world.data);
    };
    const download = document.createElement('button');
    download.className = 'menu-btn px-3 py-2';
    download.title = download.ariaLabel = 'Download save';
    download.innerHTML = '&#8681;';
    download.onclick = () => downloadWorld(world);
    const remove = document.createElement('button');
    remove.className = 'menu-btn px-3 py-2';
    remove.title = remove.ariaLabel = 'Delete save';
    remove.innerHTML = '&#128465;';
    remove.onclick = () => {
      const prompt = document.createElement('span');
      prompt.className = 'flex-1 font-display text-white';
      prompt.style.overflowWrap = 'anywhere';
      prompt.textContent = `Delete ${world.name}?`;
      const cancel = document.createElement('button');
      cancel.className = 'menu-btn px-3 py-2 font-display';
      cancel.textContent = 'CANCEL';
      cancel.onclick = () => { row.replaceChildren(open, download, remove); remove.focus(); };
      const confirmDelete = document.createElement('button');
      confirmDelete.className = 'menu-btn px-3 py-2 font-display text-rose-400';
      confirmDelete.textContent = 'CONFIRM';
      confirmDelete.onclick = () => {
        writeWorlds(readWorlds().filter(entry => entry.id !== world.id));
        renderWorlds();
      };
      row.replaceChildren(prompt, cancel, confirmDelete);
      cancel.focus();
    };
    row.append(open, download, remove);
    list.append(row);
  }
}
async function importSaveFromFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data?.player || !data?.state || typeof data.player !== 'object' || typeof data.state !== 'object') throw new Error('Invalid Grand Theft Aura save file.');
    addWorld(typeof data.name === 'string' && data.name.trim() ? data.name : file.name.replace(/\.json$/i, ''), data);
    renderWorlds();
  } catch (err) { alert(`Save Import Error: ${err.message}`); }
}
function loadWorld(data) {
  if (gameState.inCar) exitCurrentCar(true);
  restoreBicycleState(data.bicycle);
  meteorDrop.active = false;
  meteorGroup.visible = false;
  meteorReticle.visible = false;
  setDisp(getEl('meteor-aim-banner'), 'none');

  const px = Number(data.player.x);
  const py = Number(data.player.y);
  const pz = Number(data.player.z);
  const pyaw = Number(data.player.yaw);
  const ppitch = Number(data.player.pitch);

  player.x = Number.isFinite(px) ? px : -11.5;
  player.y = Number.isFinite(py) ? Math.max(-50, Math.min(1000, py)) : 0.18;
  player.z = Number.isFinite(pz) ? pz : 18.5;
  player.yaw = Number.isFinite(pyaw) ? pyaw : 0;
  player.pitch = Number.isFinite(ppitch) ? Math.min(1.42,Math.max(-1.42,ppitch)) : 0;
  player.vy = 0;
  player.pvx = 0;
  player.pvz = 0;
  player.grounded = true;
  player.peakAirY = player.y;

  const st = data.state;
  restorePawnState(st.pawn);
  gameState.kingpinJobReceived = Boolean(st.kingpinJobReceived);
  gameState.kingpinDialogueActive = false;
  gameState.kingpinDoorOpened = Boolean(st.kingpinDoorOpened || st.kingpinJobReceived);
  gameState.kingpinEntrancePending = false;
  gameState.kingpinHostile = false;
  player.mantle.active=false;
  player.attackTimer=player.slideTimer=player.stepCD=player.combo=player.pulseCharge=0;
  hooks.resetWeapons?.();hooks.releaseControls?.();hooks.restoreJobs?.(st.jobs);
  gameState.hp = Math.min(gameState.maxHp, Math.max(10, Number(st.hp) || gameState.maxHp));
  gameState.stamina = Math.min(100, Math.max(0, Number.isFinite(Number(st.stamina)) ? Number(st.stamina) : 100));
  gameState.cash = Math.min(1e9,Math.max(0,Number.isFinite(+st.cash)?+st.cash:0));
  gameState.hotdogAmmo = st.hotdogAmmo !== undefined && Number.isFinite(Number(st.hotdogAmmo))
    ? Math.max(0, Math.min(MAX_HOTDOG_AMMO, Number(st.hotdogAmmo)))
    : MAX_HOTDOG_AMMO;
  if (Number.isFinite(Number(st.ak47Ammo))) {
    gameState.ak47Ammo = Math.max(0, Math.min(30, Math.floor(Number(st.ak47Ammo))));
  }
  if (Number.isFinite(Number(st.ak47Reserve))) {
    gameState.ak47Reserve = Math.min(99999,Math.max(0,Math.floor(Number(st.ak47Reserve))));
  }
  gameState.weaponAmmo = {};
  for (const [id, weapon] of Object.entries(RIGHT_WEAPONS)) {
    if (!weapon.magazineSize || !weapon.reserveSize) continue;
    const savedAmmo = st.weaponAmmo?.[id];
    if (!savedAmmo || typeof savedAmmo !== 'object') continue;
    gameState.weaponAmmo[id] = {
      magazine: Math.max(0, Math.min(weapon.magazineSize, Math.floor(Number(savedAmmo.magazine) || 0))),
      reserve: Math.min(id==="relay"?16:99999,Math.max(0, Math.floor(Number(savedAmmo.reserve) || 0)))
    };
  }
  const validRightWeapons = Array.isArray(st.rightWeapons)
    ? [...new Set(st.rightWeapons.filter(id=>typeof id==='string' && Object.hasOwn(RIGHT_WEAPONS,id)))]
    : [];
  gameState.rightWeapons = validRightWeapons.length ? validRightWeapons : ['fists', 'bat'];
  gameState.activeRightWeapon=gameState.rightWeapons.includes(st.activeRightWeapon)?st.activeRightWeapon:gameState.rightWeapons[0];
  if (Array.isArray(st.leftHotbar) && st.leftHotbar.length === 5) {
    gameState.leftHotbar = st.leftHotbar.map((slot) => {
      if (!slot || typeof slot !== 'object' || !Object.hasOwn(LEFT_ITEMS,slot.id)) return null;
      return {
        id: slot.id,
        count: Math.min(9999,Math.max(1, Math.floor(Number(slot.count) || 1)))
      };
    });
  }
  gameState.activeLeftSlot = Math.min(4, Math.max(0, Number.isFinite(Number(st.activeLeftSlot)) ? Math.floor(Number(st.activeLeftSlot)) : 0));
  gameState.thirdPerson = typeof st.thirdPerson === 'number'
    ? Math.max(0, Math.min(2, Math.floor(st.thirdPerson)))
    : (st.thirdPerson ? 1 : 0);

  if (st.settings) {
    gameState.settings.sensitivity = Number(st.settings.sensitivity) || 1.0;
    gameState.settings.graphics = ['low', 'medium', 'high'].includes(st.settings.graphics) ? st.settings.graphics : 'medium';
    gameState.settings.sfx = st.settings.sfx !== false;
    gameState.settings.renderDistance = clampRenderDistance(st.settings.renderDistance);
    syncSensitivityControls();
    syncRenderDistanceControls();
    sfx.enabled = gameState.settings.sfx;
    applyGraphicsTier(gameState.settings.graphics);
  }

  syncEquippedMeshes();
  setScreen('playing');
}

export function buildAuraUI() {
  if (getEl('ao-stars')) return;
  const st = document.createElement('style');
  st.textContent = `
    /* .glass-panel / HUD chips are styled by styles/glass.css (frosted glass); the opaque override that used to live here is gone. */
    #minimap-box,#minimap-box canvas{border-radius:0!important}
    #minimap-box{border:0!important;box-shadow:none!important;overflow:hidden!important}
    #radial-menu {
      position: fixed !important;
      top: 50% !important;
      left: 50% !important;
      right: auto !important;
      bottom: auto !important;
      margin: 0 !important;
      margin-top: -138px !important;
      transform: translateX(-50%) !important;
      width: 356px !important;
      max-width: 92vw !important;
      background: transparent !important;
      border: none !important;
      box-shadow: none !important;
      z-index: 40 !important;
      pointer-events: auto !important;
    }
    #weapon-wheel-backdrop,
    #weapon-wheel-close,
    #wheel-center-name {
      display: none !important;
    }
    #weapon-wheel-panel {
      width: 356px !important;
      max-width: 92vw !important;
      background: transparent !important;
      border: none !important;
      box-shadow: none !important;
      padding: 0 !important;
    }
    /* E Inventory: matching translucent frosted-glass design language */
    #inventory-menu {
      background: rgba(6, 10, 18, 0.38) !important;
      backdrop-filter: blur(6px) !important;
      -webkit-backdrop-filter: blur(6px) !important;
    }
    #inventory-menu > div,
    #inventory-menu .glass-panel {
      background: rgba(15, 23, 42, 0.30) !important;
      backdrop-filter: blur(16px) saturate(140%) !important;
      -webkit-backdrop-filter: blur(16px) saturate(140%) !important;
      border: 1px solid rgba(255, 255, 255, 0.16) !important;
      border-top: 2px solid rgba(245, 158, 11, 0.72) !important;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.14) !important;
      border-radius: 0 !important;
    }
    #inventory-menu .inv-glass-slot:hover,
    #inventory-menu .inv-glass-weapon:hover {
      background: rgba(15, 23, 42, 0.44) !important;
      border-color: rgba(255, 255, 255, 0.28) !important;
    }
    #btn-inv-use,
    #btn-inv-drop,
    #btn-inv-close {
      border-radius: 0 !important;
      backdrop-filter: blur(10px) saturate(140%) !important;
      -webkit-backdrop-filter: blur(10px) saturate(140%) !important;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12) !important;
      transition: background-color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease !important;
    }
    #btn-inv-use {
      background: rgba(16, 185, 129, 0.22) !important;
      border: 1px solid rgba(52, 211, 153, 0.5) !important;
      color: #6ee7b7 !important;
    }
    #btn-inv-use:hover {
      background: rgba(16, 185, 129, 0.34) !important;
      border-color: rgba(52, 211, 153, 0.75) !important;
    }
    #btn-inv-drop {
      background: rgba(244, 63, 94, 0.18) !important;
      border: 1px solid rgba(251, 113, 133, 0.45) !important;
      color: #fda4af !important;
    }
    #btn-inv-drop:hover {
      background: rgba(244, 63, 94, 0.30) !important;
      border-color: rgba(251, 113, 133, 0.7) !important;
    }
    #btn-inv-close {
      background: rgba(15, 23, 42, 0.36) !important;
      border: 1px solid rgba(255, 255, 255, 0.18) !important;
      color: #e2e8f0 !important;
    }
    #btn-inv-close:hover {
      background: rgba(245, 158, 11, 0.22) !important;
      border-color: rgba(251, 191, 36, 0.55) !important;
      color: #fde68a !important;
    }
    #ao-stars{display:none;align-self:flex-end;gap:4px;font-size:24px;padding:2px 8px;border-radius:0;text-shadow:0 0 12px currentColor;z-index:25}
    #ao-compass{padding:6px 14px;font:700 12px 'Chakra Petch',sans-serif;letter-spacing:.15em;color:#e2e8f0;border-radius:0}
    #ao-vig{position:fixed;inset:0;pointer-events:none;z-index:5;background:radial-gradient(ellipse at center,transparent 58%,rgba(0,0,0,.42) 100%)}
    @keyframes cashFloat {
      0% { opacity: 1; transform: translateY(0) scale(1); }
      100% { opacity: 0; transform: translateY(-34px) scale(1.12); }
    }
    .cash-popup-item {
      position: absolute;
      right: 0;
      top: -6px;
      pointer-events: none;
      font-family: 'Archivo Narrow', sans-serif;
      font-size: 18px;
      font-weight: 700;
      text-shadow: 0 2px 8px rgba(0,0,0,0.9);
      animation: cashFloat 1.1s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      z-index: 30;
    }
  `;
  document.head.appendChild(st);

  const hud = getEl('hud');
  if (!hud) return;
  const s = document.createElement('div'); s.id = 'ao-stars'; s.className = 'glass-panel-glossy'; document.getElementById('hud-stam-card').insertAdjacentElement('afterend', s);
  const v = document.createElement('div'); v.id = 'ao-vig'; document.body.appendChild(v);
  const tip = document.createElement('div');
  tip.id = 'ao-tip';
  tip.className = 'glass-panel-glossy-amber';
  tip.style.cssText = 'position:fixed;bottom:150px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:0;color:#f8fafc;font:700 13px "Chakra Petch",sans-serif;letter-spacing:.1em;display:none;z-index:25';
  hud.appendChild(tip);
}

const MAP_REGION_LABELS = [
  ['AURA HILLS', -470, -250], ['SOUTHERN RANGE', 205, -1100], ['SOUTHERN RANGE', -420, -850], ['VERDANT RANGE', 1390, -540],
  ['SUNNYVALE', -30, -300], ['EASTGATE', 340, -340], ['REDROCK DESERT', 1100, -1100], ['REDROCK AIR BASE', 796, -1290], ['VERDANT JUNGLE', 1220, -40],
  ['FROSTPINE', -860, -530], ['GOLDEN GATE', 152, 300 + LOS_AURA_DZ / 2], ['LOS AURA', 20, 640 + LOS_AURA_DZ], ['PORT', 640, 650 + LOS_AURA_DZ], ['AURA HEIGHTS', -250, 1180 + LOS_AURA_DZ],
  ['AURA BAY', 1400, 520], ['TOKYO', 2340, 640], ['MT. AURAFUJI', 2770, 640], ['KYOTO', 2562, 1000], ['JAPAN', 2670, 1560], ['MT. AKARI', 2690, 1940]
];
let _miniLastT = 0;
export function renderMapCanvas(cv, center) {
  if (!cv) return;
  if (center) {
    if (gameState.screen !== 'playing' || gameState.inventoryOpen
      || gameState.mapOpen || gameState.settingsOpen) return;
    const now = performance.now();
    if (cv.__miniReady && now - _miniLastT < 83) return;
    _miniLastT = now;
    cv.__miniReady = true;
  }
  renderMapCanvasBase(cv, center);
  const ctx = cv.getContext('2d');
  const full = center ? null : getFullMapTransform(cv.width, cv.height);
  const sc = center ? 0.65 : full.scale;
  const rx = center ? player.x : full.refX;
  const rz = center ? player.z : full.refZ;
  const X = (w) => cv.width / 2 + (w - rx) * sc;
  const Y = (w) => cv.height / 2 + (w - rz) * sc;
  const TWO_PI = Math.PI * 2;
  const sirenCol = Math.sin(performance.now() / 120) > 0 ? '#ef4444' : '#3b82f6';

  if (!center) {
    if (!satelliteMapCanvas) {
      ctx.strokeStyle = '#e9c33a'; ctx.lineWidth = 2; ctx.beginPath(); for (let q = 0; q <= 274; q += 6) { const x = -196 - q; q ? ctx.lineTo(X(x), Y(ahRz(x))) : ctx.moveTo(X(x), Y(ahRz(x))); } ctx.stroke();
      for (const r of Object.values(PLAN_FULL.channels)) {
        ctx.strokeStyle = '#38bdf8';
        ctx.beginPath();
        ctx.moveTo(X(r.x(r.start)), Y(r.start));
        for (let z = r.start + 4; z <= r.end; z += 4) ctx.lineTo(X(r.x(z)), Y(z));
        ctx.stroke();
      }
      ctx.strokeStyle = '#e9c33a';
      ctx.beginPath();
      const { from, to } = PLAN_FULL.mountainRoad;
      ctx.moveTo(X(roadC(from)), Y(from));
      for (let z = from - 2; z >= to; z -= 2) ctx.lineTo(X(roadC(z)), Y(z));
      ctx.stroke();
    }
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(getFullMapEdgeMask(cv.width, cv.height), 0, 0);
    ctx.restore();
    const coordinates = `X ${Math.round(player.x)}  Y ${Math.round(player.y)}  Z ${Math.round(player.z)}`;
    ctx.save();
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    const labelWidth = ctx.measureText(coordinates).width + 20;
    ctx.fillStyle = 'rgba(3, 8, 16, 0.85)';
    ctx.fillRect(cv.width - labelWidth - 12, 12, labelWidth, 30);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(coordinates, cv.width - 22, 20);
    ctx.restore();
  }

}

export function initUI() {
  buildAuraUI();
  initialSave = JSON.parse(JSON.stringify(captureSave()));
  setInterval(persistWorld, 5000);
  window.addEventListener('pagehide', persistWorld);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persistWorld(); });

  function lockGamePointer() {
    if (canvas.requestPointerLock) {
      try { canvas.requestPointerLock()?.catch?.(() => {}); } catch (_) {}
    }
  }
  getEl('btn-start-play').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    showStartPanel('start-new-panel');
    getEl('world-name').value = '';
    getEl('new-world-error').textContent = '';
    getEl('world-name').focus();
  };
  hooks.startOnlineGame = () => {
    activeWorld = null;
    showStartPanel(null);
    setScreen('playing');
    triggerMeteorLanding();
    lockGamePointer();
  };
  getEl('btn-new-back').onclick = () => showStartPanel(null);
  getEl('new-world-form').onsubmit = event => {
    event.preventDefault();
    const name = getEl('world-name').value.trim() || nextWorldName();
    const data = JSON.parse(JSON.stringify(initialSave));
    data.player = starterSpawn();
    data.state.settings = { ...gameState.settings };
    try { activeWorld = addWorld(name, data); }
    catch (err) { getEl('new-world-error').textContent = `Unable to create world: ${err.message}`; return; }
    hooks.mpShutdown();
    showStartPanel(null);
    loadWorld(data);
    startWakeup();
    lockGamePointer();
  };

  getEl('btn-start-settings').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    setStartSettingsOpen(true);
  };

  getEl('btn-start-settings-back').onclick = () => {
    sfx.uiClick();
    setStartSettingsOpen(false);
    const startBtnWrap = getEl('start-menu-buttons');
    if (startBtnWrap) {
      startBtnWrap.querySelectorAll('button.menu-line').forEach((b) => {
        b.classList.toggle('is-focused', b.id === 'btn-start-settings');
      });
    }
  };

  getEl('btn-open-mp-panel').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    showStartPanel('start-mp-panel');
  };

  getEl('btn-start-mp-close').onclick = () => {
    sfx.uiClick();
    showStartPanel(null);
  };

  const startSens = getEl('start-setting-sens');
  if (startSens) {
    startSens.value = gameState.settings.sensitivity;
    setText(getEl('start-setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
    startSens.oninput = (e) => {
      gameState.settings.sensitivity = parseFloat(e.target.value);
      syncSensitivityControls();
    };
  }

  const pauseSens = getEl('pause-setting-sens');
  if (pauseSens) {
    pauseSens.value = gameState.settings.sensitivity;
    setText(getEl('pause-setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
    pauseSens.oninput = (e) => {
      gameState.settings.sensitivity = parseFloat(e.target.value);
      syncSensitivityControls();
    };
  }

  const startSfxBtn = getEl('btn-start-setting-sfx');
  if (startSfxBtn) {
    startSfxBtn.onclick = () => {
      gameState.settings.sfx = !gameState.settings.sfx;
      sfx.enabled = gameState.settings.sfx;
      sfx.uiClick();
      syncSettingsButtons();
    };
  }

  const pauseSfxBtn = getEl('btn-pause-setting-sfx');
  if (pauseSfxBtn) {
    pauseSfxBtn.onclick = () => {
      gameState.settings.sfx = !gameState.settings.sfx;
      sfx.enabled = gameState.settings.sfx;
      sfx.uiClick();
      syncSettingsButtons();
    };
  }

  getEl('btn-start-import').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    renderWorlds();
    showStartPanel('start-worlds-panel');
  };
  getEl('btn-worlds-back').onclick = () => showStartPanel(null);
  getEl('btn-world-import').onclick = () => getEl('save-file-input').click();

  getEl('btn-pause-resume').onclick = () => {
    sfx.uiClick();
    setPauseSettingsOpen(false);
    setScreen('playing');
  };

  getEl('btn-pause-settings').onclick = () => {
    sfx.uiClick();
    setPauseSettingsOpen(true);
  };

  getEl('btn-pause-settings-back').onclick = () => {
    sfx.uiClick();
    setPauseSettingsOpen(false);
    setFocusedPauseBtn(getEl('btn-pause-settings'));
  };

  getEl('btn-pause-respawn').onclick = () => {
    sfx.uiClick();
    setScreen('playing');
    triggerCinematicRespawn(true);
  };

  getEl('btn-pause-exit').onclick = () => {
    sfx.uiClick();
    if (gameState.inCar) exitCurrentCar(true);
    hooks.mpShutdown();
    meteorDrop.active = false;
    meteorGroup.visible = false;
    meteorReticle.visible = false;
    setDisp(getEl('meteor-aim-banner'), 'none');
    setScreen('start');
  };

  const pauseMenuEl = getEl('pause-menu');
  if (pauseMenuEl) {
    const pauseButtons = Array.from(pauseMenuEl.querySelectorAll('.menu-panel > button.menu-line'));
    pauseButtons.forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        if (!btn.disabled) {
          setFocusedPauseBtn(btn);
          if (document.activeElement && document.activeElement !== btn && pauseMenuEl.contains(document.activeElement)) {
            document.activeElement.blur();
          }
        }
      });
      btn.addEventListener('focus', () => {
        if (!btn.disabled) setFocusedPauseBtn(btn);
      });
    });

    if (!window._pauseMenuKeyBound) {
      window._pauseMenuKeyBound = true;
      window.addEventListener('keydown', (e) => {
        if (gameState.screen !== 'paused') return;
        const settingsPanel = getEl('pause-settings-panel');
        if (pauseMenuEl.classList.contains('is-settings-open') || (settingsPanel && settingsPanel.style.display === 'flex')) return;
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

        const buttons = Array.from(pauseMenuEl.querySelectorAll('.menu-panel > button.menu-line:not(:disabled)'));
        if (!buttons.length) return;

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const current = buttons.findIndex((b) => b.classList.contains('is-focused'));
          const step = e.key === 'ArrowDown' ? 1 : -1;
          const nextIdx = current < 0 ? 0 : (current + step + buttons.length) % buttons.length;
          setFocusedPauseBtn(buttons[nextIdx]);
          buttons[nextIdx].focus({ preventScroll: true });
        } else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          const focused = buttons.find((b) => b.classList.contains('is-focused'));
          if (focused && document.activeElement !== focused) {
            e.preventDefault();
            focused.click();
          }
        }
      });
    }

    if (!pauseMenuEl._settingsResetObserver && typeof MutationObserver !== 'undefined') {
      let wasVisible = pauseMenuEl.style.display !== 'none' && getComputedStyle(pauseMenuEl).display !== 'none';
      const observer = new MutationObserver(() => {
        const isVisible = pauseMenuEl.style.display !== 'none' && getComputedStyle(pauseMenuEl).display !== 'none';
        if (isVisible !== wasVisible) {
          wasVisible = isVisible;
          setPauseSettingsOpen(false);
          if (isVisible) {
            if (document.activeElement && pauseMenuEl.contains(document.activeElement)) {
              document.activeElement.blur();
            }
            setFocusedPauseBtn(getEl('btn-pause-resume'));
          }
        }
      });
      observer.observe(pauseMenuEl, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
      pauseMenuEl._settingsResetObserver = observer;
    }
  }

  getEl('btn-settings-close').onclick = () => { sfx.uiClick(); closeSettingsModal(); };

  getEl('setting-sens').oninput = (e) => {
    gameState.settings.sensitivity = parseFloat(e.target.value);
    syncSensitivityControls();
  };

  for (const id of ['setting-rd', 'start-setting-rd', 'pause-setting-rd']) {
    const el = getEl(id);
    if (!el) continue;
    el.oninput = (e) => {
      gameState.settings.renderDistance = clampRenderDistance(e.target.value);
      syncRenderDistanceControls();
    };
  }
  syncRenderDistanceControls();

  document.querySelectorAll('.gfx-choice').forEach((btn) => {
    btn.onclick = () => {
      sfx.uiClick();
      applyGraphicsTier(btn.dataset.gfx);
      syncSettingsButtons();
    };
  });

  getEl('btn-setting-sfx').onclick = () => {
    gameState.settings.sfx = !gameState.settings.sfx;
    sfx.enabled = gameState.settings.sfx;
    sfx.uiClick();
    syncSettingsButtons();
  };


  getEl('btn-inv-close').onclick = () => { sfx.uiClick(); closeInventoryModal(); };

  getEl('btn-inv-use').onclick = () => {
    const slotIdx = Number.isInteger(gameState.inspectedLeftSlot) ? gameState.inspectedLeftSlot : gameState.activeLeftSlot;
    useLeftHandItem(slotIdx);
  };

  getEl('btn-inv-drop').onclick = () => {
    const slotIdx = Number.isInteger(gameState.inspectedLeftSlot) ? gameState.inspectedLeftSlot : gameState.activeLeftSlot;
    dropLeftSlot(slotIdx);
  };

  getEl('btn-map-close').onclick = () => { sfx.uiClick(); closeMapModal(); };

  getEl('minimap-box').onclick = () => openMapModal();

  getEl('save-file-input').onchange = (e) => {
    if (e.target.files && e.target.files[0]) {
      importSaveFromFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  applyFramelessMapModal();
  bindFullMapZoomControls();
  if (!window._fullMapResizeBound) {
    window._fullMapResizeBound = true;
    window.addEventListener('resize', () => {
      if (gameState.mapOpen) {
        const mapCv = getEl('fullmap-canvas');
        sizeFullMapCanvas(mapCv);
        renderMapCanvas(mapCv, false);
      }
    });
  }

  scheduleSatelliteSnapshot(false, 350);
}

Object.assign(hooks, { updateHUD, cycleRightWeapon, setScreen, openInventoryModal, closeInventoryModal, renderInventoryModal, closeSettingsModal, openMapModal, closeMapModal, triggerHitmarker, showWeaponWheel, hideWeaponWheel, triggerCinematicRespawn });
