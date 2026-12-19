/* GOTHIC-CATHEDRAL-PATCH-V2 */
import * as THREE from 'three';
import { aura } from '../state.js';
import { makeMat, worldRoot } from '../engine.js';
import {
  UNIT_BOX, addSolidBox, flushInstances, geo, makeBox, reserveFootprint,
  resolveMat, rngFor, xform
} from '../worldkit.js';
import { mapRect, zone } from './shell.js';
import { addKeepout } from './keepouts.js';
import { applyWetnessShader, weatherUniforms } from '../weather.js';

const M = (hex, opts) => makeMat(hex, opts);
const SRGB = typeof THREE.SRGBColorSpace !== 'undefined' ? THREE.SRGBColorSpace : null;

function setSRGB(tex) {
  if (!tex) return tex;
  if (SRGB) tex.colorSpace = SRGB;
  else if (typeof THREE.sRGBEncoding !== 'undefined') tex.encoding = THREE.sRGBEncoding;
  return tex;
}

function makeCanvas(w, h) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function fallbackTex(r, g, b, a = 255) {
  const data = new Uint8Array([r, g, b, a]);
  const t = new THREE.DataTexture(data, 1, 1);
  t.needsUpdate = true;
  return t;
}

function seededRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2i(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function clampByte(v) {
  const n = Math.round(v);
  return n < 0 ? 0 : (n > 255 ? 255 : n);
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// =====================================================================
// Procedural Seamless Gothic Brick, Slate, Oak, Marble & Carpet Textures
// =====================================================================

function makeGothicBrickSet(opts) {
  const size = opts.size ?? 512;
  const rows = opts.rows ?? 16;
  const cols = opts.cols ?? 8;
  const mortarPx = opts.mortarPx ?? 4.5;
  const baseRgb = opts.baseRgb ?? [50, 46, 48];
  const altRgb = opts.altRgb ?? [64, 46, 44];
  const mortarRgb = opts.mortarRgb ?? [10, 10, 12];
  const variance = opts.variance ?? 0.32;
  const seed = opts.seed ?? 1348;

  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  const cRough = makeCanvas(size, size);
  if (!cMap || !cBump || !cRough) {
    return {
      map: setSRGB(fallbackTex(baseRgb[0], baseRgb[1], baseRgb[2], 255)),
      bumpMap: fallbackTex(128, 128, 128, 255),
      roughnessMap: fallbackTex(220, 220, 220, 255)
    };
  }

  const ctxM = cMap.getContext('2d');
  const ctxB = cBump.getContext('2d');
  const ctxR = cRough.getContext('2d');
  const imM = ctxM.createImageData(size, size);
  const imB = ctxB.createImageData(size, size);
  const imR = ctxR.createImageData(size, size);
  const dM = imM.data, dB = imB.data, dR = imR.data;

  const bh = size / rows;
  const bw = size / cols;
  const rowCache = new Float32Array(rows);
  for (let r = 0; r < rows; r++) rowCache[r] = hash2i(r, 11, seed);

  for (let py = 0; py < size; py++) {
    const r = Math.floor(py / bh);
    const ry = py - r * bh;
    const isAlt = (r & 1) === 1;
    const rowShift = isAlt ? bw * 0.5 : 0;
    const rowShade = 0.88 + rowCache[r] * 0.24;

    for (let px = 0; px < size; px++) {
      const sx = (px + rowShift) % size;
      const jitterY = Math.sin((px / size) * Math.PI * 16 + r * 2.1) * 0.7;
      const jitterX = Math.sin((py / size) * Math.PI * 16 + r * 3.7) * 0.6;
      const ryJ = ry + jitterY;
      const cRaw = Math.floor((sx + jitterX + size) / bw) % cols;
      const rx = (sx + jitterX + size) % bw;

      const bHash = hash2i(cRaw, r, seed);
      const bTint = hash2i(cRaw + 37, r + 91, seed);
      const bChip = hash2i(cRaw + 17, r + 53, seed);
      const effM = mortarPx + (bChip - 0.5) * 1.1;
      const halfM = effM * 0.5;

      const dxEdge = Math.min(rx - halfM, bw - halfM - rx);
      const dyEdge = Math.min(ryJ - halfM, bh - halfM - ryJ);
      const edgeDist = Math.min(dxEdge, dyEdge);

      const n1 = Math.sin(px * 0.37 + py * 0.19 + bHash * 6.28) * 0.5 + 0.5;
      const n2 = Math.cos(px * 0.13 - py * 0.43 + bTint * 6.28) * 0.5 + 0.5;
      const fine = hash2i(px, py, seed + 7);
      const grain = (n1 * 0.45 + n2 * 0.30 + fine * 0.25) - 0.5;
      const soot = 0.86 + 0.14 * Math.sin((px / size) * Math.PI * 6 + 0.7) *
        Math.cos((py / size) * Math.PI * 2 + 1.1);

      const idx = (py * size + px) * 4;
      if (edgeDist <= 0) {
        const mVar = 0.80 + fine * 0.40;
        dM[idx]     = clampByte(mortarRgb[0] * mVar);
        dM[idx + 1] = clampByte(mortarRgb[1] * mVar);
        dM[idx + 2] = clampByte(mortarRgb[2] * mVar);
        dM[idx + 3] = 255;

        const mH = clampByte(18 + fine * 34);
        dB[idx] = dB[idx + 1] = dB[idx + 2] = mH;
        dB[idx + 3] = 255;

        const mRough = clampByte(242 + fine * 12);
        dR[idx] = dR[idx + 1] = dR[idx + 2] = mRough;
        dR[idx + 3] = 255;
      } else {
        const bevel = smoothstep(0, 4.2, edgeDist);
        const edgeDark = 0.72 + 0.28 * smoothstep(0, 7.5, edgeDist);
        const mixAlt = bTint > 0.62 ? (bTint - 0.62) / 0.38 : 0;
        const br0 = lerp(baseRgb[0], altRgb[0], mixAlt * 0.75);
        const bg0 = lerp(baseRgb[1], altRgb[1], mixAlt * 0.75);
        const bb0 = lerp(baseRgb[2], altRgb[2], mixAlt * 0.75);

        const lumVar = (1 - variance * 0.5) + bHash * variance;
        const mult = lumVar * rowShade * edgeDark * soot;
        const grit = grain * 22;

        const rCol = br0 * mult + grit;
        let gCol = bg0 * mult + grit;
        const bCol = bb0 * mult + grit;
        if (opts.moss && bTint < 0.28) gCol += 6 * (1 - bevel * 0.3);

        const topLip = ryJ < halfM + 4.5 ? 1.12 : (ryJ > bh - halfM - 4.5 ? 0.84 : 1.0);
        dM[idx]     = clampByte(rCol * topLip);
        dM[idx + 1] = clampByte(gCol * topLip);
        dM[idx + 2] = clampByte(bCol * topLip);
        dM[idx + 3] = 255;

        const bhByte = clampByte(95 + bevel * 130 + bHash * 22 + grain * 26);
        dB[idx] = dB[idx + 1] = dB[idx + 2] = bhByte;
        dB[idx + 3] = 255;

        const rByte = clampByte((opts.roughBase ?? 210) + (1 - bevel) * 26 + grain * 24 - bHash * 14);
        dR[idx] = dR[idx + 1] = dR[idx + 2] = rByte;
        dR[idx + 3] = 255;
      }
    }
  }

  ctxM.putImageData(imM, 0, 0);
  ctxB.putImageData(imB, 0, 0);
  ctxR.putImageData(imR, 0, 0);

  const prep = (canvas, isColor) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    if (isColor) setSRGB(tex);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: prep(cMap, true),
    bumpMap: prep(cBump, false),
    roughnessMap: prep(cRough, false)
  };
}

function makeSlateShingleSet(size = 512) {
  const cMap = makeCanvas(size, size);
  const cBump = makeCanvas(size, size);
  if (!cMap || !cBump) {
    return { map: setSRGB(fallbackTex(22, 26, 33, 255)), bumpMap: fallbackTex(128, 128, 128, 255) };
  }
  const ctxM = cMap.getContext('2d');
  const ctxB = cBump.getContext('2d');
  ctxM.fillStyle = '#141820';
  ctxM.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#1c1c1c';
  ctxB.fillRect(0, 0, size, size);

  const rows = 16, cols = 12;
  const rh = size / rows, cw = size / cols;
  const rng = seededRng(2026);
  for (let r = 0; r < rows; r++) {
    const off = (r & 1) ? cw * 0.5 : 0;
    for (let c = -1; c <= cols; c++) {
      const x = c * cw + off;
      const y = r * rh;
      const shade = 20 + Math.floor(rng() * 24);
      const blue = shade + 6 + Math.floor(rng() * 9);
      const g = ctxM.createLinearGradient(x, y, x, y + rh);
      g.addColorStop(0, 'rgb(' + (shade - 6) + ',' + (shade - 3) + ',' + (blue - 2) + ')');
      g.addColorStop(0.75, 'rgb(' + (shade + 5) + ',' + (shade + 7) + ',' + (blue + 9) + ')');
      g.addColorStop(1, 'rgb(10,12,16)');

      ctxM.fillStyle = g;
      ctxM.beginPath();
      ctxM.moveTo(x + 1, y);
      ctxM.lineTo(x + cw - 1, y);
      ctxM.lineTo(x + cw - 1, y + rh * 0.72);
      ctxM.quadraticCurveTo(x + cw * 0.5, y + rh * 1.15, x + 1, y + rh * 0.72);
      ctxM.closePath();
      ctxM.fill();
      ctxM.strokeStyle = 'rgba(6,8,12,0.88)';
      ctxM.lineWidth = 1.5;
      ctxM.stroke();

      const bg = ctxB.createLinearGradient(x, y, x, y + rh);
      bg.addColorStop(0, '#505050');
      bg.addColorStop(0.82, '#d8d8d8');
      bg.addColorStop(1, '#101010');
      ctxB.fillStyle = bg;
      ctxB.beginPath();
      ctxB.moveTo(x + 1, y);
      ctxB.lineTo(x + cw - 1, y);
      ctxB.lineTo(x + cw - 1, y + rh * 0.72);
      ctxB.quadraticCurveTo(x + cw * 0.5, y + rh * 1.15, x + 1, y + rh * 0.72);
      ctxB.closePath();
      ctxB.fill();
    }
  }

  const prep = (cv, isColor) => {
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (isColor) setSRGB(t);
    return t;
  };
  return { map: prep(cMap, true), bumpMap: prep(cBump, false) };
}

function makeCheckeredMarbleTex(size = 512) {
  const c = makeCanvas(size, size);
  if (!c) return setSRGB(fallbackTex(34, 33, 35, 255));
  const ctx = c.getContext('2d');
  const rng = seededRng(1504);
  const half = size / 2;
  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const dark = ((tx + ty) & 1) === 0;
      ctx.fillStyle = dark ? '#18181b' : '#4a4743';
      ctx.fillRect(tx * half, ty * half, half, half);
      ctx.save();
      ctx.beginPath();
      ctx.rect(tx * half, ty * half, half, half);
      ctx.clip();
      for (let v = 0; v < 9; v++) {
        ctx.strokeStyle = dark
          ? 'rgba(110,110,118,' + (0.08 + rng() * 0.14) + ')'
          : 'rgba(30,28,28,' + (0.10 + rng() * 0.14) + ')';
        ctx.lineWidth = 1 + rng() * 2.2;
        ctx.beginPath();
        let vx = tx * half + rng() * half;
        let vy = ty * half;
        ctx.moveTo(vx, vy);
        for (let s = 1; s <= 6; s++) {
          vx += (rng() - 0.5) * 44;
          vy = ty * half + (s / 6) * half;
          ctx.lineTo(vx, vy);
        }
        ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = '#0c0b0d';
      ctx.lineWidth = 3;
      ctx.strokeRect(tx * half + 1.5, ty * half + 1.5, half - 3, half - 3);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return setSRGB(tex);
}

function makeDarkOakTex(size = 256, tint = [38, 25, 17]) {
  const c = makeCanvas(size, size);
  if (!c) return setSRGB(fallbackTex(tint[0], tint[1], tint[2], 255));
  const ctx = c.getContext('2d');
  const im = ctx.createImageData(size, size);
  const d = im.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const plank = Math.floor(x / 64);
      const seam = (x % 64) < 2;
      const wave = Math.sin(x * 0.25 + Math.sin(y * 0.045 + plank * 1.7) * 5.2) * 0.5 + 0.5;
      const grain = Math.sin(y * 0.07 + x * 0.9 + plank * 3.1) * 0.15;
      const mul = seam ? 0.35 : (0.76 + wave * 0.36 + grain);
      const idx = (y * size + x) * 4;
      d[idx]     = clampByte(tint[0] * mul);
      d[idx + 1] = clampByte(tint[1] * mul);
      d[idx + 2] = clampByte(tint[2] * mul);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return setSRGB(tex);
}

function makeDamaskCarpetTex(size = 256) {
  const c = makeCanvas(size, size);
  if (!c) return setSRGB(fallbackTex(66, 12, 18, 255));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3b0b11';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(150, 108, 42, 0.38)';
  ctx.lineWidth = 2;
  const step = 64;
  for (let y = 0; y <= size; y += step) {
    for (let x = 0; x <= size; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, y - 22);
      ctx.lineTo(x + 22, y);
      ctx.lineTo(x, y + 22);
      ctx.lineTo(x - 22, y);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = 'rgba(168, 122, 48, 0.28)';
      ctx.fillRect(x - 2, y - 9, 4, 18);
      ctx.fillRect(x - 9, y - 2, 18, 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return setSRGB(tex);
}

function makeStationTex(romanNum, seed = 100) {
  const w = 160, h = 216;
  const c = makeCanvas(w, h);
  if (!c) return setSRGB(fallbackTex(70, 52, 34, 255));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#181412';
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#32261c');
  g.addColorStop(0.5, '#1f1814');
  g.addColorStop(1, '#14100d');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(14, h - 14);
  ctx.lineTo(14, 72);
  ctx.quadraticCurveTo(14, 24, w / 2, 12);
  ctx.quadraticCurveTo(w - 14, 24, w - 14, 72);
  ctx.lineTo(w - 14, h - 14);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#a47e3c';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(196,154,78,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w / 2, 92, 42, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#c2994c';
  const cx = w / 2, cy = 92;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(((seed % 3) - 1) * 0.06);
  ctx.fillRect(-5, -34, 10, 68);
  ctx.fillRect(-23, -16, 46, 10);
  ctx.restore();

  ctx.strokeStyle = 'rgba(194,153,76,0.28)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18);
    ctx.lineTo(cx + Math.cos(a) * 38, cy + Math.sin(a) * 38);
    ctx.stroke();
  }

  ctx.fillStyle = '#e0bd75';
  ctx.font = 'bold 28px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(romanNum, w / 2, h - 42);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return setSRGB(tex);
}

function makeLectionaryTex() {
  const c = makeCanvas(256, 160);
  if (!c) return setSRGB(fallbackTex(225, 212, 185, 255));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#dfd1b1';
  ctx.fillRect(0, 0, 256, 160);
  ctx.fillStyle = 'rgba(40,28,16,0.25)';
  ctx.fillRect(124, 0, 8, 160);
  for (const px of [16, 144]) {
    ctx.fillStyle = '#7d161b';
    ctx.fillRect(px, 18, 22, 24);
    for (let y = 20; y < 140; y += 9) {
      const startX = y < 46 ? px + 28 : px;
      ctx.fillStyle = y % 27 === 2 ? '#7d161b' : '#2a221b';
      ctx.fillRect(startX, y, px + 92 - startX, 3.5);
    }
  }
  ctx.fillStyle = '#9e1920';
  ctx.fillRect(126, 0, 4, 160);
  return setSRGB(new THREE.CanvasTexture(c));
}

function makeTabernacleDoorTex() {
  const c = makeCanvas(256, 256);
  if (!c) return setSRGB(fallbackTex(190, 145, 52, 255));
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 118, 12, 128, 128, 140);
  g.addColorStop(0, '#f3ce74');
  g.addColorStop(0.65, '#ba8b2f');
  g.addColorStop(1, '#715116');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#473009';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 236, 236);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(128, 12);
  ctx.lineTo(128, 244);
  ctx.stroke();

  ctx.strokeStyle = '#fff0b3';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const len = i % 2 === 0 ? 84 : 60;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * 28, 128 + Math.sin(a) * 28);
    ctx.lineTo(128 + Math.cos(a) * len, 128 + Math.sin(a) * len);
    ctx.stroke();
  }
  ctx.fillStyle = '#3f2606';
  ctx.beginPath();
  ctx.arc(128, 128, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f5da8c';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#f5da8c';
  ctx.font = 'bold 42px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('IHS', 128, 130);
  return setSRGB(new THREE.CanvasTexture(c));
}

// =====================================================================
// World-Space Triplanar Gothic Brick Shader (Zero Stretching on Any Mesh)
// =====================================================================

function applyWorldBrickShader(mat, opts = {}) {
  const scale = opts.scale ?? (1 / 3.1);
  const bumpStr = opts.bumpStr ?? 4.2;
  const grime = opts.grime ?? 0.90;
  const baseY = opts.baseY ?? 0.32;
  const tint = new THREE.Color(opts.tint ?? 0xffffff);

  mat.customProgramCacheKey = () => 'gta-gothic-worldbrick-v2';
  mat.onBeforeCompile = (shader) => {
    if (!shader.vertexShader.includes('#include <worldpos_vertex>')) return;
    if (!shader.fragmentShader.includes('#include <map_fragment>')) return;

    shader.uniforms.uGbScale = { value: scale };
    shader.uniforms.uGbBumpStr = { value: bumpStr };
    shader.uniforms.uGbGrime = { value: grime };
    shader.uniforms.uGbBaseY = { value: baseY };
    shader.uniforms.uGbTint = { value: tint };
    shader.uniforms.uSnowAccumulation = weatherUniforms.uSnowAccumulation;
    shader.uniforms.uIndoors = weatherUniforms.uIndoors;
    shader.uniforms.uIndoorBounds = weatherUniforms.uIndoorBounds;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vGbWorldPos;\nvarying vec3 vGbWorldNorm;'
      )
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n' +
        '{\n' +
        '  vec4 gbWp = vec4(transformed, 1.0);\n' +
        '  #ifdef USE_INSTANCING\n' +
        '    gbWp = instanceMatrix * gbWp;\n' +
        '  #endif\n' +
        '  gbWp = modelMatrix * gbWp;\n' +
        '  vGbWorldPos = gbWp.xyz;\n' +
        '  vec3 gbWn = objectNormal;\n' +
        '  #ifdef USE_INSTANCING\n' +
        '    gbWn = mat3(instanceMatrix) * gbWn;\n' +
        '  #endif\n' +
        '  vGbWorldNorm = normalize(mat3(modelMatrix) * gbWn);\n' +
        '}\n'
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\n' +
        'uniform float uGbScale;\n' +
        'uniform float uGbBumpStr;\n' +
        'uniform float uGbGrime;\n' +
        'uniform float uGbBaseY;\n' +
        'uniform vec3 uGbTint;\n' +
        'uniform float uSnowAccumulation;\n' +
        'uniform float uIndoors;\n' +
        'uniform vec4 uIndoorBounds;\n' +
        'varying vec3 vGbWorldPos;\n' +
        'varying vec3 vGbWorldNorm;\n' +
        'vec2 gbTriUv(vec3 p, vec3 n, float s) {\n' +
        '  vec3 a = abs(n);\n' +
        '  if (a.y > 0.70) return p.xz * s;\n' +
        '  if (a.x >= a.z) return p.zy * s;\n' +
        '  return p.xy * s;\n' +
        '}\n'
      )
      .replace(
        '#include <map_fragment>',
        '#ifdef USE_MAP\n' +
        '  vec3 gbNrm = normalize(vGbWorldNorm);\n' +
        '  vec2 gbUv = gbTriUv(vGbWorldPos, gbNrm, uGbScale);\n' +
        '  vec4 sampledDiffuseColor = texture2D( map, gbUv );\n' +
        '  diffuseColor *= sampledDiffuseColor;\n' +
        '#endif\n' +
        '{\n' +
        '  float gbRelY = max(vGbWorldPos.y - uGbBaseY, 0.0);\n' +
        '  float gbDamp = mix(1.0 - uGbGrime * 0.44, 1.0, smoothstep(0.0, 4.6, gbRelY));\n' +
        '  float gbWeather = 0.87 + 0.13 * sin(vGbWorldPos.x * 1.37 + vGbWorldPos.z * 1.13)\n' +
        '    * cos(vGbWorldPos.x * 0.52 - vGbWorldPos.z * 0.61 + gbRelY * 0.18);\n' +
        '  float dE1 = (gbRelY - 12.0) * 0.72;\n' +
        '  float dE2 = (gbRelY - 22.8) * 0.60;\n' +
        '  float dE3 = (gbRelY - 35.6) * 0.65;\n' +
        '  float gbEave = 1.0 - uGbGrime * 0.22 * (exp(-dE1 * dE1) + exp(-dE2 * dE2) + exp(-dE3 * dE3));\n' +
        '  diffuseColor.rgb *= uGbTint * gbDamp * gbWeather * gbEave;\n' +
        '  float gbSnowAmount = 0.0;\n' +
        '  float gbSnowRegion = step(-700.0, vGbWorldPos.x) * step(vGbWorldPos.x, -50.0) * step(108.0, vGbWorldPos.z) * step(vGbWorldPos.z, 335.0);\n' +
        '  float gbIndoorMask = uIndoors * step(uIndoorBounds.x, vGbWorldPos.x) * step(vGbWorldPos.x, uIndoorBounds.y) * step(uIndoorBounds.z, vGbWorldPos.z) * step(vGbWorldPos.z, uIndoorBounds.w);\n' +
        '  if (uSnowAccumulation > 0.001 && gbSnowRegion > 0.5 && gbIndoorMask < 0.5) {\n' +
        '    float gbSnowUp = smoothstep(0.35, 0.82, clamp(gbNrm.y, 0.0, 1.0));\n' +
        '    gbSnowAmount = uSnowAccumulation * gbSnowUp;\n' +
        '  }\n' +
        '  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.93, 0.98), gbSnowAmount);\n' +
        '}\n'
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = roughness;\n' +
        '#ifdef USE_ROUGHNESSMAP\n' +
        '  vec2 gbRuv = gbTriUv(vGbWorldPos, normalize(vGbWorldNorm), uGbScale);\n' +
        '  vec4 texelRoughness = texture2D( roughnessMap, gbRuv );\n' +
        '  roughnessFactor *= texelRoughness.g;\n' +
        '#endif\n'
      )
      .replace(
        '#include <normal_fragment_maps>',
        '#ifdef USE_BUMPMAP\n' +
        '{\n' +
        '  vec3 gbN = normalize(vGbWorldNorm);\n' +
        '  vec3 gbA = abs(gbN);\n' +
        '  vec2 gbBuv;\n' +
        '  vec3 gbT;\n' +
        '  vec3 gbB;\n' +
        '  if (gbA.y > 0.70) {\n' +
        '    gbBuv = vGbWorldPos.xz * uGbScale;\n' +
        '    gbT = vec3(1.0, 0.0, 0.0);\n' +
        '    gbB = vec3(0.0, 0.0, 1.0);\n' +
        '  } else if (gbA.x >= gbA.z) {\n' +
        '    gbBuv = vGbWorldPos.zy * uGbScale;\n' +
        '    gbT = vec3(0.0, 0.0, 1.0);\n' +
        '    gbB = vec3(0.0, 1.0, 0.0);\n' +
        '  } else {\n' +
        '    gbBuv = vGbWorldPos.xy * uGbScale;\n' +
        '    gbT = vec3(1.0, 0.0, 0.0);\n' +
        '    gbB = vec3(0.0, 1.0, 0.0);\n' +
        '  }\n' +
        '  float gbEps = 0.004;\n' +
        '  float gbHc = texture2D(bumpMap, gbBuv).r;\n' +
        '  float gbHu = texture2D(bumpMap, gbBuv + vec2(gbEps, 0.0)).r;\n' +
        '  float gbHv = texture2D(bumpMap, gbBuv + vec2(0.0, gbEps)).r;\n' +
        '  vec3 gbGrad = (gbT * (gbHu - gbHc) + gbB * (gbHv - gbHc)) * uGbBumpStr;\n' +
        '  normal = normalize(normal - (mat3(viewMatrix) * gbGrad) * faceDirection);\n' +
        '}\n' +
        '#endif\n'
      );
  };
  mat.needsUpdate = true;
  return mat;
}

function makeBrickMaterial(texSet, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: texSet.map,
    bumpMap: texSet.bumpMap,
    bumpScale: opts.bumpScale ?? 0.14,
    roughnessMap: texSet.roughnessMap || null,
    roughness: opts.roughness ?? 0.88,
    metalness: opts.metalness ?? 0.04,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide
  });
  return applyWorldBrickShader(mat, opts);
}

// =====================================================================
// Mathematical Procedural Stained Glass (Transparent Glass + Opaque Lead)
// =====================================================================

const GLASS_PALETTES = {
  west: [
    [22, 68, 168],
    [156, 22, 34],
    [212, 146, 32],
    [94, 34, 142],
    [20, 118, 86],
    [192, 206, 226]
  ],
  north: [
    [18, 56, 158],
    [42, 108, 198],
    [188, 204, 228],
    [82, 34, 134],
    [22, 122, 96],
    [198, 150, 48]
  ],
  south: [
    [158, 20, 28],
    [214, 138, 24],
    [118, 18, 42],
    [26, 68, 156],
    [186, 86, 24],
    [228, 192, 122]
  ],
  apse: [
    [226, 166, 36],
    [164, 22, 32],
    [22, 64, 164],
    [232, 204, 144],
    [102, 36, 144],
    [22, 116, 78]
  ]
};

function makeMathRoseGlassMat(scheme = 'west', size = 512, emissiveInt = 0.56) {
  const pal = GLASS_PALETTES[scheme] || GLASS_PALETTES.west;
  const cDiff = makeCanvas(size, size);
  const cEmis = makeCanvas(size, size);
  if (!cDiff || !cEmis) {
    return new THREE.MeshStandardMaterial({
      color: 0x2a4f9e, transparent: true, opacity: 0.48,
      depthWrite: false, side: THREE.DoubleSide
    });
  }
  const ctxD = cDiff.getContext('2d');
  const ctxE = cEmis.getContext('2d');
  const imD = ctxD.createImageData(size, size);
  const imE = ctxE.createImageData(size, size);
  const dD = imD.data, dE = imE.data;
  const half = size / 2;

  for (let py = 0; py < size; py++) {
    const ny = (half - py) / half;
    for (let px = 0; px < size; px++) {
      const nx = (px - half) / half;
      const r = Math.hypot(nx, ny);
      const idx = (py * size + px) * 4;

      if (r > 0.995) {
        dD[idx + 3] = 0;
        dE[idx + 3] = 255;
        continue;
      }

      const th = Math.atan2(ny, nx);
      const sector12 = Math.cos(12 * th);
      const sin6 = Math.abs(Math.sin(6 * th));
      const sin12 = Math.abs(Math.sin(12 * th));
      const rose12 = 0.62 + 0.14 * sector12;
      const roseInner = 0.34 + 0.08 * Math.cos(6 * th);
      const starCore = 0.16 + 0.04 * Math.cos(4 * th + Math.PI * 0.25);

      const hypo = Math.abs(Math.sin(12 * (th + 1.8 * r)) * Math.sin(12 * (th - 1.8 * r)));
      const petalArc = Math.abs(r - (0.72 + 0.11 * Math.cos(12 * th)));
      const oculusAngle = ((th % (Math.PI / 6)) + Math.PI / 6) % (Math.PI / 6) - Math.PI / 12;
      const ocX = Math.cos(oculusAngle) * r - 0.84;
      const ocY = Math.sin(oculusAngle) * r;
      const ocDist = Math.hypot(ocX, ocY);
      const midX = Math.cos(oculusAngle) * r - 0.50;
      const midY = Math.sin(oculusAngle) * r;
      const midDist = Math.hypot(midX, midY);

      let leadD = 1.0;
      const ringDist = Math.min(
        Math.abs(r - 0.96),
        Math.abs(r - 0.72),
        Math.abs(r - 0.40),
        Math.abs(r - 0.22),
        Math.abs(r - rose12),
        Math.abs(r - roseInner),
        Math.abs(r - starCore)
      );
      if (ringDist < 0.016) leadD = Math.min(leadD, ringDist / 0.016);
      if (petalArc < 0.014 && r > 0.56 && r < 0.88) leadD = Math.min(leadD, petalArc / 0.014);

      const ocR = 0.095 + 0.012 * Math.cos(4 * Math.atan2(ocY, ocX));
      if (Math.abs(ocDist - ocR) < 0.013) leadD = Math.min(leadD, Math.abs(ocDist - ocR) / 0.013);
      const midR = 0.078 + 0.010 * Math.cos(3 * Math.atan2(midY, midX));
      if (Math.abs(midDist - midR) < 0.012) leadD = Math.min(leadD, Math.abs(midDist - midR) / 0.012);

      const spoke = Math.min(sin6 * r, sin12 * r * (r > 0.4 ? 1.0 : 2.5));
      if (spoke < 0.014 && r > 0.14) leadD = Math.min(leadD, spoke / 0.014);
      if (r > 0.22 && r < 0.72 && hypo < 0.11) leadD = Math.min(leadD, hypo / 0.11);
      if (r < 0.19 && (Math.abs(nx) < 0.012 || Math.abs(ny) < 0.012)) {
        leadD = Math.min(leadD, Math.min(Math.abs(nx), Math.abs(ny)) / 0.012);
      }

      if (leadD < 0.88) {
        dD[idx] = 10; dD[idx + 1] = 11; dD[idx + 2] = 14; dD[idx + 3] = 255;
        dE[idx] = 0;  dE[idx + 1] = 0;  dE[idx + 2] = 0;  dE[idx + 3] = 255;
        continue;
      }

      const secIdx = Math.floor(((th + Math.PI) / (Math.PI * 2)) * 12) % 12;
      const subIdx = Math.floor(((th + Math.PI) / (Math.PI * 2)) * 24) % 24;
      let col, baseAlpha;
      if (r < starCore) {
        const isCross = Math.abs(nx) < 0.045 || Math.abs(ny) < 0.045;
        col = isCross ? pal[2] : pal[1];
        baseAlpha = isCross ? 0.46 : 0.56;
      } else if (ocDist < ocR) {
        col = pal[(secIdx % 3 === 0) ? 2 : (secIdx % 2 === 0 ? 1 : 0)];
        baseAlpha = 0.44;
      } else if (midDist < midR) {
        col = pal[(secIdx % 2 === 0) ? 2 : 3];
        baseAlpha = 0.46;
      } else if (r > 0.72) {
        col = (subIdx % 4 === 0) ? pal[5] : pal[subIdx % 4 === 2 ? 4 : (secIdx & 1)];
        baseAlpha = (subIdx % 4 === 0) ? 0.34 : 0.56;
      } else if (r > 0.40) {
        const ringBand = Math.floor((r - 0.40) * 10);
        const hVal = (secIdx + ringBand * 2 + (hypo > 0.45 ? 1 : 0)) % pal.length;
        col = pal[hVal];
        baseAlpha = hVal === 5 ? 0.35 : 0.52;
      } else {
        col = (subIdx & 1) ? pal[0] : pal[2];
        baseAlpha = (subIdx & 1) ? 0.54 : 0.43;
      }

      const ripple = 0.80 + 0.24 * Math.sin(nx * 24 + Math.cos(ny * 21) * 2.1)
        * Math.cos(ny * 19 - Math.sin(nx * 17) * 1.8);
      const edgeShade = 0.72 + 0.28 * smoothstep(0.88, 1.0, leadD);
      const rimAO = 1.0 - 0.24 * smoothstep(0.88, 0.995, r);
      const shade = ripple * edgeShade * rimAO;

      const rr = clampByte(col[0] * shade);
      const gg = clampByte(col[1] * shade);
      const bb = clampByte(col[2] * shade);

      dD[idx] = rr; dD[idx + 1] = gg; dD[idx + 2] = bb;
      dD[idx + 3] = clampByte(baseAlpha * 255);
      dE[idx] = clampByte(rr * 0.95);
      dE[idx + 1] = clampByte(gg * 0.95);
      dE[idx + 2] = clampByte(bb * 0.95);
      dE[idx + 3] = 255;
    }
  }

  ctxD.putImageData(imD, 0, 0);
  ctxE.putImageData(imE, 0, 0);

  const tD = setSRGB(new THREE.CanvasTexture(cDiff));
  const tE = setSRGB(new THREE.CanvasTexture(cEmis));
  tD.anisotropy = tE.anisotropy = 8;

  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tD,
    emissive: 0xffffff,
    emissiveMap: tE,
    emissiveIntensity: emissiveInt,
    transparent: true,
    opacity: 1.0,
    roughness: 0.16,
    metalness: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

function lancetHalfWidth(v, springFrac) {
  if (v <= springFrac) return 1.0;
  const s = springFrac;
  const c = 0.88;
  const a = s - 2 * c + 1;
  const b = 2 * (c - s);
  const k = s - v;
  let t;
  if (Math.abs(a) < 1e-5) {
    t = clamp(-k / b, 0, 1);
  } else {
    const disc = Math.max(0, b * b - 4 * a * k);
    const t1 = (-b + Math.sqrt(disc)) / (2 * a);
    const t2 = (-b - Math.sqrt(disc)) / (2 * a);
    t = (t1 >= -0.01 && t1 <= 1.01) ? clamp(t1, 0, 1) : clamp(t2, 0, 1);
  }
  return Math.max(0, 1 - t * t);
}

function makeMathLancetGlassMat(scheme = 'west', aspect = 3.0, springFrac = 0.72, seed = 1, emissiveInt = 0.54) {
  const pal = GLASS_PALETTES[scheme] || GLASS_PALETTES.west;
  const w = 256;
  const h = Math.max(384, Math.min(640, Math.round(w * aspect * 0.75)));
  const cDiff = makeCanvas(w, h);
  const cEmis = makeCanvas(w, h);
  if (!cDiff || !cEmis) {
    return new THREE.MeshStandardMaterial({
      color: 0x3b68c0, transparent: true, opacity: 0.48,
      depthWrite: false, side: THREE.DoubleSide
    });
  }
  const ctxD = cDiff.getContext('2d');
  const ctxE = cEmis.getContext('2d');
  const imD = ctxD.createImageData(w, h);
  const imE = ctxE.createImageData(w, h);
  const dD = imD.data, dE = imE.data;

  const numMed = aspect > 3.8 ? 5 : (aspect > 2.6 ? 4 : 3);
  const medTop = springFrac - 0.04;
  const medBot = 0.09;
  const medStep = (medTop - medBot) / numMed;

  for (let py = 0; py < h; py++) {
    const v = 1.0 - py / (h - 1);
    const hw = lancetHalfWidth(v, springFrac);
    for (let px = 0; px < w; px++) {
      const u = (px / (w - 1)) * 2.0 - 1.0;
      const au = Math.abs(u);
      const idx = (py * w + px) * 4;

      if (au > hw + 0.008) {
        dD[idx + 3] = 0;
        dE[idx + 3] = 255;
        continue;
      }

      const edgeDist = hw - au;
      const borderW = 0.14;
      const isLeadOuter = edgeDist < 0.032 || v < 0.015;

      const qx = 5.0;
      const qy = 5.0 * aspect * 0.58;
      const d1 = Math.abs(Math.sin(Math.PI * (u * qx + v * qy)));
      const d2 = Math.abs(Math.sin(Math.PI * (u * qx - v * qy)));
      const quarryLead = Math.min(d1, d2) < 0.085;

      let saddle = false;
      for (let m = 0; m <= numMed; m++) {
        if (Math.abs(v - (medBot + m * medStep)) < 0.009) saddle = true;
      }

      let inMed = false, onMedLead = false, medIdx = -1, medRDist = 99;
      for (let m = 0; m < numMed; m++) {
        const vc = medBot + (m + 0.5) * medStep;
        const vy = (v - vc) * aspect * 0.85;
        const rad = 0.72, sep = 0.34;
        const vDist = Math.max(Math.hypot(u + sep, vy), Math.hypot(u - sep, vy));
        if (vDist < rad) { inMed = true; medIdx = m; medRDist = vDist / rad; }
        if (Math.abs(vDist - rad) < 0.048 || Math.abs(vDist - rad * 0.72) < 0.035) onMedLead = true;
        const rInner = Math.hypot(u, vy);
        const foil = 0.24 + 0.055 * Math.cos(4 * Math.atan2(vy, u));
        if (Math.abs(rInner - foil) < 0.034) onMedLead = true;
      }

      const archCenterV = springFrac + (1 - springFrac) * 0.40;
      const archDy = (v - archCenterV) * aspect * 0.90;
      const archR = Math.hypot(u, archDy);
      const archTh = Math.atan2(archDy, u);
      const quat = 0.46 + 0.14 * Math.abs(Math.cos(2 * archTh));
      const inApexRose = v > springFrac - 0.02 && archR < quat;
      const onApexLead = v > springFrac - 0.02 && (
        Math.abs(archR - quat) < 0.046 ||
        Math.abs(archR - 0.20) < 0.034 ||
        (archR < quat && Math.abs(Math.sin(4 * archTh)) * archR < 0.028)
      );

      const inBorder = edgeDist < borderW && v < springFrac;
      const beadPhase = Math.sin(v * Math.PI * (numMed * 8));
      const borderLead = inBorder && (Math.abs(edgeDist - borderW) < 0.022 || Math.abs(beadPhase) < 0.16);

      if (isLeadOuter || saddle || onMedLead || onApexLead || borderLead || (!inMed && !inApexRose && !inBorder && quarryLead)) {
        dD[idx] = 10; dD[idx + 1] = 11; dD[idx + 2] = 14; dD[idx + 3] = 255;
        dE[idx] = 0;  dE[idx + 1] = 0;  dE[idx + 2] = 0;  dE[idx + 3] = 255;
        continue;
      }

      let col, alpha;
      if (inApexRose) {
        const sIdx = Math.floor(((archTh + Math.PI) / (Math.PI * 2)) * 8);
        col = archR < 0.20 ? pal[2] : pal[(sIdx % 2 === 0) ? 1 : 0];
        alpha = archR < 0.20 ? 0.42 : 0.54;
      } else if (inMed) {
        if (medRDist < 0.34) { col = pal[2]; alpha = 0.44; }
        else if (medRDist < 0.72) { col = pal[(medIdx + seed) % 2 === 0 ? 1 : 0]; alpha = 0.54; }
        else { col = pal[(medIdx + 2 + seed) % 4]; alpha = 0.50; }
      } else if (inBorder) {
        col = beadPhase > 0 ? pal[(seed + 1) % 3] : pal[2];
        alpha = 0.56;
      } else {
        const ch = hash2i(Math.floor(u * qx + v * qy + 20), Math.floor(u * qx - v * qy + 20), seed + 17);
        if (ch > 0.80) { col = pal[0]; alpha = 0.46; }
        else if (ch > 0.64) { col = pal[3]; alpha = 0.42; }
        else { col = pal[5]; alpha = 0.31; }
      }

      const ripple = 0.82 + 0.22 * Math.sin(u * 14 + Math.cos(v * 28) * 1.9 + seed) * Math.cos(v * 22 - u * 9);
      const rr = clampByte(col[0] * ripple);
      const gg = clampByte(col[1] * ripple);
      const bb = clampByte(col[2] * ripple);

      dD[idx] = rr; dD[idx + 1] = gg; dD[idx + 2] = bb;
      dD[idx + 3] = clampByte(alpha * 255);
      dE[idx] = clampByte(rr * 0.90);
      dE[idx + 1] = clampByte(gg * 0.90);
      dE[idx + 2] = clampByte(bb * 0.90);
      dE[idx + 3] = 255;
    }
  }

  ctxD.putImageData(imD, 0, 0);
  ctxE.putImageData(imE, 0, 0);

  const tD = setSRGB(new THREE.CanvasTexture(cDiff));
  const tE = setSRGB(new THREE.CanvasTexture(cEmis));
  tD.anisotropy = tE.anisotropy = 8;

  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tD,
    emissive: 0xffffff,
    emissiveMap: tE,
    emissiveIntensity: emissiveInt,
    transparent: true,
    opacity: 1.0,
    roughness: 0.16,
    metalness: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

// =====================================================================
// Batcher & Relics (Preserving Game API)
// =====================================================================

function makeBoxBatcher() {
  const buckets = new Map();
  return {
    add(parent, w, h, d, x, y, z, mat, o = {}) {
      const cast = !!o.cast, recv = !!o.recv, order = o.order ?? 0;
      const key = parent.uuid + '|' + mat.uuid + '|' + (cast ? 1 : 0) + (recv ? 1 : 0) + '|' + order;
      let b = buckets.get(key);
      if (!b) {
        b = { parent, mat, cast, recv, order, name: o.name || null, t: [] };
        buckets.set(key, b);
      }
      if (!b.name && o.name) b.name = o.name;
      xform(b.t, x, y, z, w, h, d, o.rx || 0, o.ry || 0, o.rz || 0);
    },
    flush() {
      let meshes = 0, instances = 0;
      for (const b of buckets.values()) {
        const im = flushInstances(b.parent, UNIT_BOX, b.mat, b.t,
          { cast: b.cast, recv: b.recv, name: b.name });
        if (im) { im.renderOrder = b.order; meshes++; instances += b.t.length; }
      }
      buckets.clear();
      return { meshes, instances };
    }
  };
}

const RELICS = [
  {
    id: 'chalice', label: 'AURA CHALICE', year: '1348',
    detail: 'GILDED SANCTUARY VESSEL — RECOVERED FROM THE OLD CRYPT VAULT'
  },
  {
    id: 'codex', label: 'ILLUMINATED CODEX', year: '1412',
    detail: 'AMBER-LEAF CHOIR ANTIPHONARY — HAND-BOUND IN DARK OAK'
  },
  {
    id: 'crown', label: 'CATHEDRAL CROWN', year: '1504',
    detail: 'CEREMONIAL RELIQUARY DIADEM — WORN ON FOUNDER’S VIGIL'
  }
];

// =====================================================================
// Architectural Geometry Helpers (Pierced Walls, Vaults, Tracery)
// =====================================================================

function addLancetHole(shape, cx, y0, width, totalH, springH) {
  const hw = width / 2;
  const hole = new THREE.Path();
  hole.moveTo(cx - hw, y0);
  hole.lineTo(cx - hw, y0 + springH);
  hole.quadraticCurveTo(cx - hw, y0 + totalH * 0.88, cx, y0 + totalH);
  hole.quadraticCurveTo(cx + hw, y0 + totalH * 0.88, cx + hw, y0 + springH);
  hole.lineTo(cx + hw, y0);
  hole.closePath();
  shape.holes.push(hole);
}

function createPiercedWallGeo(width, height, depth, holes = []) {
  const hw = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, height);
  shape.lineTo(-hw, height);
  shape.closePath();

  for (const h of holes) {
    if (h.type === 'circle') {
      const hole = new THREE.Path();
      hole.absarc(h.cx, h.cy, h.r, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    } else if (h.type === 'lancet') {
      addLancetHole(shape, h.cx, h.y0, h.w, h.totalH, h.springH);
    }
  }

  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 16 });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}

function createPointedArchGeo(outerW, outerH, archW, archH, springY, depth) {
  const hw = outerW / 2, ahw = archW / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0); shape.lineTo(hw, 0); shape.lineTo(hw, outerH); shape.lineTo(-hw, outerH); shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-ahw, 0); hole.lineTo(ahw, 0); hole.lineTo(ahw, springY);
  hole.quadraticCurveTo(ahw, archH * 0.88, 0, archH);
  hole.quadraticCurveTo(-ahw, archH * 0.88, -ahw, springY);
  hole.closePath();
  shape.holes.push(hole);

  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}

function createLancetPlaneGeo(width, totalH, springH) {
  const hw = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0); shape.lineTo(hw, 0); shape.lineTo(hw, springH);
  shape.quadraticCurveTo(hw, totalH * 0.88, 0, totalH);
  shape.quadraticCurveTo(-hw, totalH * 0.88, -hw, springH);
  shape.closePath();

  const g = new THREE.ShapeGeometry(shape, 14);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) + hw) / width, uv.getY(i) / totalH);
  }
  uv.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

function createLancetFrameGeo(width, totalH, springH, barW = 0.24, depth = 0.28) {
  const hw = width / 2 + barW, ihw = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -barW * 0.5); shape.lineTo(hw, -barW * 0.5); shape.lineTo(hw, springH);
  shape.quadraticCurveTo(hw, (totalH + barW) * 0.88, 0, totalH + barW * 1.15);
  shape.quadraticCurveTo(-hw, (totalH + barW) * 0.88, -hw, springH);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-ihw, 0); hole.lineTo(-ihw, springH);
  hole.quadraticCurveTo(-ihw, totalH * 0.88, 0, totalH);
  hole.quadraticCurveTo(ihw, totalH * 0.88, ihw, springH);
  hole.lineTo(ihw, 0);
  hole.closePath();
  shape.holes.push(hole);

  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}

function createGableRoofGeo(spanX, riseY, lengthZ) {
  const hw = spanX / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0); shape.lineTo(hw, 0); shape.lineTo(0, riseY); shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: lengthZ, bevelEnabled: false });
  g.translate(0, 0, -lengthZ / 2);
  g.computeVertexNormals();
  return g;
}

function createApseRoofGeo(vertsXZ, eaveY, apexX, apexY, apexZ) {
  const positions = [];
  for (let i = 0; i < vertsXZ.length - 1; i++) {
    const [x0, z0] = vertsXZ[i];
    const [x1, z1] = vertsXZ[i + 1];
    positions.push(x0, eaveY, z0, x1, eaveY, z1, apexX, apexY, apexZ);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

function createPointedVaultWebGeo(spanX, springY, apexY, lengthZ, segs = 10) {
  const hw = spanX / 2;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    pts.push([-hw + t * hw, lerp(springY, apexY, 1 - Math.pow(1 - t, 1.55))]);
  }
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    pts.push([t * hw, lerp(apexY, springY, Math.pow(t, 1.55))]);
  }
  const hz = lengthZ / 2;
  const pos = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    pos.push(x0, y0, -hz, x1, y1, -hz, x1, y1, hz, x0, y0, -hz, x1, y1, hz, x0, y0, hz);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function makePiercedRoseWindow(parent, radius, stoneMat, darkMat, glassMat, order = 3) {
  const grp = new THREE.Group();
  grp.add(
    new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.095, 10, 40), stoneMat),
    new THREE.Mesh(new THREE.TorusGeometry(radius * 0.90, radius * 0.036, 8, 36), darkMat),
    new THREE.Mesh(new THREE.TorusGeometry(radius * 0.50, radius * 0.032, 8, 28), stoneMat),
    new THREE.Mesh(new THREE.TorusGeometry(radius * 0.22, radius * 0.028, 8, 24), stoneMat)
  );
  const glassPane = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.92, 48), glassMat);
  glassPane.renderOrder = order;
  grp.add(glassPane);

  const spokeGeo = new THREE.BoxGeometry(radius * 0.038, radius * 1.80, radius * 0.16);
  for (let i = 0; i < 6; i++) {
    const spoke = new THREE.Mesh(spokeGeo, stoneMat);
    spoke.rotation.z = (i / 6) * Math.PI;
    grp.add(spoke);
  }
  const oculusGeo = new THREE.TorusGeometry(radius * 0.105, radius * 0.018, 6, 16);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const ocu = new THREE.Mesh(oculusGeo, darkMat);
    ocu.position.set(Math.cos(a) * radius * 0.78, Math.sin(a) * radius * 0.78, 0);
    grp.add(ocu);
  }
  parent.add(grp);
  return grp;
}

function addLancetWindowAssembly(parent, x, y, z, ry, width, totalH, springH,
  glassMat, trimMat, darkMat, ironMat, order = 3) {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  grp.rotation.y = ry;

  const pane = new THREE.Mesh(createLancetPlaneGeo(width, totalH, springH), glassMat);
  pane.renderOrder = order;
  grp.add(pane);

  grp.add(new THREE.Mesh(createLancetFrameGeo(width, totalH, springH, 0.22, 0.80), trimMat));

  const sill = new THREE.Mesh(new THREE.BoxGeometry(width + 0.56, 0.24, 1.05), darkMat);
  sill.position.set(0, -0.10, 0);
  grp.add(sill);

  const mulH = Math.max(1.0, springH * 0.94);
  const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.11, mulH, 0.24), trimMat);
  mullion.position.set(0, mulH / 2, 0);
  grp.add(mullion);

  const ocuR = Math.min(width * 0.24, (totalH - springH) * 0.30);
  if (ocuR > 0.16) {
    const ocu = new THREE.Mesh(new THREE.TorusGeometry(ocuR, 0.055, 6, 16), trimMat);
    ocu.position.set(0, springH + (totalH - springH) * 0.42, 0);
    grp.add(ocu);
  }
  for (let ty = 1.4; ty < springH; ty += 1.65) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.98, 0.06, 0.10), ironMat);
    bar.position.set(0, ty, 0);
    grp.add(bar);
  }
  parent.add(grp);
  return grp;
}

// =====================================================================
// Main Cathedral Builder
// =====================================================================

export function buildCathedral(row = {}) {
  const X = row.at ? row.at[0] : 0;
  const Z = row.at ? row.at[1] : 0;
  const W = row.w ?? 36;
  const D = row.d ?? 48;
  const HW = W / 2, HD = D / 2;
  const Y = row.baseY ?? 0.32;
  const INCLUDE_SPIRES = row.spires !== false;
  const T = 0.72;
  const rng = rngFor(row.id || 'la/cathedral');

  const NAVE_X = 6.0, AISLE_X = 12.0, AISLE_IN_X = AISLE_X - T / 2;
  const TRANS_X = 17.65, TRANS_IN_X = TRANS_X - T / 2;
  const TRANS_Z0 = -10.0, TRANS_Z1 = -1.0, TRANS_CZ = (TRANS_Z0 + TRANS_Z1) / 2;
  const FRONT_Z = 23.65, FRONT_IN_Z = FRONT_Z - T / 2;
  const TOWER_BACK_Z = 16.0, APSE_START_Z = -17.5;

  const FLOOR_TOP = 0.12, AISLE_H = 12.0, NAVE_EAVE_H = 22.8, RIDGE_H = 29.8;
  const TOWER_H = 36.0, LOFT_Y = 7.40, CHANCEL_Y = 0.90;

  const g = new THREE.Group();
  g.position.set(X, Y, Z);
  g.userData.studioName = row.name || 'GOTHIC CATHEDRAL';
  worldRoot.add(g);

  const inn = new THREE.Group();
  inn.userData.studioName = 'Cathedral interior';
  inn.visible = false;
  g.add(inn);

  const boxes = [];
  const batcher = makeBoxBatcher();
  const B = (p, w, h, d, lx, ly, lz, m, o = {}) =>
    Array.isArray(m) ? makeBox(p, w, h, d, lx, ly, lz, m, o) : batcher.add(p, w, h, d, lx, ly, lz, m, o);
  const S = (x0, x1, y0, y1, z0, z1, tag, climb = false) => boxes.push(addSolidBox(
    X + x0, X + x1, Y + y0, Y + y1, Z + z0, Z + z1, tag, climb));

  // ---- Dark Gothic Brick Procedural Textures & Materials ----
  const brickDarkSet = makeGothicBrickSet({
    rows: 16, cols: 8, mortarPx: 4.5,
    baseRgb: [30, 29, 34], altRgb: [42, 30, 30], mortarRgb: [8, 8, 10],
    variance: 0.34, roughBase: 224, seed: 1348
  });
  const brickMainSet = makeGothicBrickSet({
    rows: 16, cols: 8, mortarPx: 4.5,
    baseRgb: [50, 46, 49], altRgb: [68, 46, 44], mortarRgb: [11, 10, 12],
    variance: 0.34, roughBase: 212, seed: 1412
  });
  const brickWarmSet = makeGothicBrickSet({
    rows: 12, cols: 6, mortarPx: 4.0,
    baseRgb: [66, 61, 60], altRgb: [78, 66, 60], mortarRgb: [16, 15, 17],
    variance: 0.26, roughBase: 198, seed: 1504
  });
  const brickTrimSet = makeGothicBrickSet({
    rows: 8, cols: 4, mortarPx: 3.5,
    baseRgb: [94, 88, 84], altRgb: [108, 98, 90], mortarRgb: [28, 26, 26],
    variance: 0.22, roughBase: 184, seed: 1620
  });
  const brickPlinthSet = makeGothicBrickSet({
    rows: 12, cols: 6, mortarPx: 5.0,
    baseRgb: [28, 30, 29], altRgb: [36, 40, 34], mortarRgb: [8, 9, 8],
    variance: 0.30, roughBase: 234, moss: true, seed: 1210
  });

  const darkStone   = makeBrickMaterial(brickDarkSet,   { scale: 1 / 3.0, grime: 0.96, bumpStr: 4.8, roughness: 0.92, baseY: Y, doubleSide: true });
  const ashlarStone = makeBrickMaterial(brickMainSet,   { scale: 1 / 3.2, grime: 0.90, bumpStr: 4.6, roughness: 0.88, baseY: Y, doubleSide: true });
  const warmStone   = makeBrickMaterial(brickWarmSet,   { scale: 1 / 3.0, grime: 0.78, bumpStr: 4.0, roughness: 0.82, baseY: Y, doubleSide: true });
  const trimStone   = makeBrickMaterial(brickTrimSet,   { scale: 1 / 2.8, grime: 0.56, bumpStr: 3.4, roughness: 0.76, baseY: Y, doubleSide: true });
  const mossPlinth  = makeBrickMaterial(brickPlinthSet, { scale: 1 / 2.8, grime: 1.00, bumpStr: 5.0, roughness: 0.95, baseY: Y });
  const vaultWeb    = makeBrickMaterial(brickWarmSet,   { scale: 1 / 3.6, grime: 0.85, bumpStr: 3.0, roughness: 0.90, tint: 0x6b635e, baseY: Y, doubleSide: true });

  const slateSet = makeSlateShingleSet(512);
  slateSet.map.repeat.set(8, 5);
  slateSet.bumpMap.repeat.set(8, 5);
  const slateRoof = new THREE.MeshStandardMaterial({
    color: 0xffffff, map: slateSet.map, bumpMap: slateSet.bumpMap, bumpScale: 0.14,
    roughness: 0.58, metalness: 0.24, side: THREE.DoubleSide
  });
  applyWetnessShader(slateRoof, 'roofing');

  const copperRoof = M(0x284038, { texType: 'brushedsteel', repeatX: 4, repeatY: 6, roughness: 0.45, metalness: 0.62 });
  const darkOak = new THREE.MeshStandardMaterial({ map: makeDarkOakTex(256, [40, 26, 17]), roughness: 0.74, metalness: 0.04 });
  const warmOak = new THREE.MeshStandardMaterial({ map: makeDarkOakTex(256, [66, 42, 26]), roughness: 0.64, metalness: 0.04 });

  const floorTex = makeCheckeredMarbleTex(512);
  floorTex.repeat.set(6, 10);
  const floorStone = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.28, metalness: 0.12 });
  const chancelMarble = M(0x6e6456, { texType: 'marble', repeatX: 6, repeatY: 6, roughness: 0.22, clearcoat: 0.52 });
  const altarMarble   = M(0x201d1c, { texType: 'marble', repeatX: 4, repeatY: 4, roughness: 0.18, clearcoat: 0.78 });
  const linenCloth    = new THREE.MeshStandardMaterial({ color: 0xeee9df, roughness: 0.90, metalness: 0.0 });
  const velvetCrimson = new THREE.MeshStandardMaterial({ color: 0x4b0d14, roughness: 0.88, metalness: 0.02 });
  const velvetBlue    = new THREE.MeshStandardMaterial({ color: 0x162d5c, roughness: 0.86, metalness: 0.05 });
  const statueStone   = new THREE.MeshStandardMaterial({ color: 0xc8c0b4, roughness: 0.65, metalness: 0.02 });

  const iron       = M(0x14161a, { metalness: 0.85, roughness: 0.40 });
  const bellBronze = M(0x4b3b24, { metalness: 0.82, roughness: 0.36 });
  const organPipe  = M(0xd2c4a8, { texType: 'brushedsteel', metalness: 0.90, roughness: 0.24, flatShading: false });
  const gold       = resolveMat('gold');
  const brass      = resolveMat('brass');

  const carpetTex = makeDamaskCarpetTex(256);
  const altarCarpetTex = carpetTex.clone();
  altarCarpetTex.needsUpdate = true;
  carpetTex.repeat.set(1.5, 16);
  altarCarpetTex.repeat.set(3, 3);
  const runnerMat   = new THREE.MeshStandardMaterial({ map: carpetTex, roughness: 0.92, metalness: 0.02 });
  const altarCarpet = new THREE.MeshStandardMaterial({ map: altarCarpetTex, roughness: 0.92, metalness: 0.02 });

  const candleGlow    = M(0xffe7b8, { emissive: 0xffa733, emissiveIntensity: 2.0, roughness: 0.2 });
  const warmGlow      = M(0xffdfb0, { emissive: 0xe6952e, emissiveIntensity: 1.35, roughness: 0.28 });
  const sanctuaryRed  = M(0xe01b24, { emissive: 0xd81018, emissiveIntensity: 2.3, transparent: true, opacity: 0.88, roughness: 0.14 });
  const waterMat      = M(0x3a6f9c, { transparent: true, opacity: 0.46, roughness: 0.06, metalness: 0.18, depthWrite: false });
  const relicGlass    = M(0xcfdce8, { transparent: true, opacity: 0.20, roughness: 0.05, metalness: 0.12, side: THREE.DoubleSide, depthWrite: false });
  const plaqueDark    = new THREE.MeshStandardMaterial({ color: 0x201a14, roughness: 0.45, metalness: 0.72 });
  const tabDoorMat    = new THREE.MeshStandardMaterial({ map: makeTabernacleDoorTex(), roughness: 0.26, metalness: 0.84 });
  const lectionaryMat = new THREE.MeshStandardMaterial({ map: makeLectionaryTex(), roughness: 0.85, metalness: 0.0 });
  const glassBottle   = M(0xdae6ef, { transparent: true, opacity: 0.45, roughness: 0.08, metalness: 0.1 });

  // ---- Mathematical Transparent Stained Glass Materials ----
  const roseWestMat   = makeMathRoseGlassMat('west',  512, 0.56);
  const roseNorthMat  = makeMathRoseGlassMat('north', 512, 0.54);
  const roseSouthMat  = makeMathRoseGlassMat('south', 512, 0.54);

  const glassTowerL   = makeMathLancetGlassMat('west',  3.90, 0.71, 3, 0.56);
  const glassTowerR   = makeMathLancetGlassMat('west',  3.90, 0.71, 7, 0.56);
  const glassAisleA   = makeMathLancetGlassMat('west',  2.98, 0.69, 1, 0.50);
  const glassAisleB   = makeMathLancetGlassMat('north', 2.98, 0.69, 4, 0.50);
  const glassClerA    = makeMathLancetGlassMat('south', 2.55, 0.70, 2, 0.54);
  const glassClerB    = makeMathLancetGlassMat('west',  2.55, 0.70, 5, 0.54);
  const glassTransN   = makeMathLancetGlassMat('north', 4.60, 0.72, 6, 0.54);
  const glassTransS   = makeMathLancetGlassMat('south', 4.60, 0.72, 8, 0.54);
  const glassChoir    = makeMathLancetGlassMat('apse',  5.38, 0.75, 9, 0.56);
  const glassApseMain = makeMathLancetGlassMat('apse',  7.80, 0.76, 11, 0.64);
  const glassApseSide = makeMathLancetGlassMat('west',  5.80, 0.75, 13, 0.56);

  const wallX = (z, x0, x1, y0, y1, mat = ashlarStone, cast = true) => {
    B(g, x1 - x0, y1 - y0, T, (x0 + x1) / 2, (y0 + y1) / 2, z, mat, { cast, recv: true });
    S(x0, x1, y0, y1, z - T / 2, z + T / 2, 'wall', false);
  };
  const wallZ = (x, z0, z1, y0, y1, mat = ashlarStone, cast = true) => {
    B(g, T, y1 - y0, z1 - z0, x, (y0 + y1) / 2, (z0 + z1) / 2, mat, { cast, recv: true });
    S(x - T / 2, x + T / 2, y0, y1, z0, z1, 'wall', false);
  };
  const addPinnacle = (parent, px, pyBase, pz, baseR = 0.48, h = 4.2, finial = true) => {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(baseR * 0.80, baseR, h * 0.34, 4), darkStone);
    shaft.position.set(px, pyBase + h * 0.17, pz);
    shaft.rotation.y = Math.PI / 4;
    const spire = new THREE.Mesh(new THREE.ConeGeometry(baseR * 0.84, h * 0.66, 4), trimStone);
    spire.position.set(px, pyBase + h * 0.67, pz);
    spire.rotation.y = Math.PI / 4;
    parent.add(shaft, spire);
    for (let k = 1; k <= 3; k++) {
      const f = k / 4;
      const rr = baseR * 0.84 * (1 - f);
      const cy = pyBase + h * (0.34 + 0.66 * f);
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        B(parent, baseR * 0.20, baseR * 0.20, baseR * 0.20, px + ox * rr, cy, pz + oz * rr, warmStone, { cast: false });
      }
    }
    if (finial) {
      const tip = new THREE.Mesh(new THREE.OctahedronGeometry(baseR * 0.22, 0), brass);
      tip.position.set(px, pyBase + h + baseR * 0.18, pz);
      parent.add(tip);
    }
  };
  const addGothicCross = (parent, px, pyBase, pz, h = 2.4, mat = iron, tipMat = gold) => {
    const stemW = Math.max(0.11, h * 0.055);
    const armY = pyBase + h * 0.70;
    const armSpan = h * 0.56;
    B(parent, stemW, h, stemW, px, pyBase + h / 2, pz, mat, { cast: false });
    B(parent, armSpan, stemW, stemW, px, armY, pz, mat, { cast: false });
    const cap = stemW * 1.65;
    B(parent, cap, cap, cap, px, pyBase + h, pz, tipMat, { cast: false });
    B(parent, cap, cap, cap, px - armSpan / 2, armY, pz, tipMat, { cast: false });
    B(parent, cap, cap, cap, px + armSpan / 2, armY, pz, tipMat, { cast: false });
  };
  const addCrucifix = (parent, px, pyBase, pz, h = 2.0, ry = 0) => {
    const grp = new THREE.Group();
    grp.position.set(px, pyBase, pz);
    grp.rotation.y = ry;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.24, 0.22, 8), brass);
    foot.position.y = 0.11;
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.08, h, 0.08), darkOak);
    stem.position.y = h / 2 + 0.12;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(h * 0.54, 0.08, 0.08), darkOak);
    bar.position.y = h * 0.74 + 0.12;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.04, h * 0.22, 8), gold);
    torso.position.set(0, h * 0.64 + 0.12, 0.05);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), gold);
    head.position.set(0, h * 0.79 + 0.12, 0.06);
    const arms = new THREE.Mesh(new THREE.BoxGeometry(h * 0.38, 0.04, 0.04), gold);
    arms.position.set(0, h * 0.73 + 0.12, 0.05);
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.025, h * 0.22, 6), gold);
    legs.position.set(0, h * 0.45 + 0.12, 0.05);
    const inri = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.02), brass);
    inri.position.set(0, h * 0.89 + 0.12, 0.05);
    grp.add(foot, stem, bar, torso, head, arms, legs, inri);
    parent.add(grp);
  };
  const addWimperg = (parent, x, yBase, z, span, rise, depth, mat = trimStone) => {
    const hw = span / 2;
    const slopeLen = Math.hypot(hw, rise);
    const ang = Math.atan2(rise, hw);
    B(parent, slopeLen + 0.2, 0.34, depth, x - hw / 2, yBase + rise / 2, z, mat, { rz: ang, cast: false });
    B(parent, slopeLen + 0.2, 0.34, depth, x + hw / 2, yBase + rise / 2, z, mat, { rz: -ang, cast: false });
    for (let k = 1; k <= 3; k++) {
      const f = k / 4;
      B(parent, 0.24, 0.34, 0.24, x - hw * (1 - f), yBase + rise * f + 0.22, z, warmStone, { rz: 0.3, cast: false });
      B(parent, 0.24, 0.34, 0.24, x + hw * (1 - f), yBase + rise * f + 0.22, z, warmStone, { rz: -0.3, cast: false });
    }
    addGothicCross(parent, x, yBase + rise, z, 1.35, iron, gold);
  };

  const portalArchGeo = createPointedArchGeo(7.6, 8.2, 5.6, 7.2, 4.4, 1.45);
  const sideArchGeo   = createPointedArchGeo(3.8, 6.0, 2.4, 5.1, 3.2, 1.25);
  const belfryArchGeo = createPointedArchGeo(4.8, 9.6, 3.1, 8.6, 6.0, 0.90);
  const naveArchGeo   = createPointedArchGeo(4.25, 3.4, 3.3, 2.85, 0.25, 0.78);

  // ---- Solid Grounded Foundation Skirt ----
  const SKIRT_Y0 = -2.2, SKIRT_H = FLOOR_TOP - SKIRT_Y0, SKIRT_CY = SKIRT_Y0 + SKIRT_H / 2;
  B(g, 24.8, SKIRT_H, 41.8, 0, SKIRT_CY, 3.1, mossPlinth, { recv: true });
  B(g, 36.2, SKIRT_H, 9.8, 0, SKIRT_CY, TRANS_CZ, mossPlinth, { recv: true });
  B(g, 23.6, SKIRT_H, 3.0, 0, SKIRT_CY, -18.75, mossPlinth, { recv: true });
  B(g, 17.2, SKIRT_H, 2.6, 0, SKIRT_CY, -21.1, mossPlinth, { recv: true });
  B(g, 11.2, SKIRT_H, 1.8, 0, SKIRT_CY, -22.8, mossPlinth, { recv: true });

  // ---- Checkered Marble Cathedral Floor ----
  B(g, 24.0, FLOOR_TOP, 41.15, 0, FLOOR_TOP / 2, 3.075, floorStone, { recv: true, name: 'Cathedral floor' });
  S(-AISLE_IN_X, AISLE_IN_X, 0, FLOOR_TOP, APSE_START_Z, FRONT_IN_Z, 'cathedral_floor', true);
  for (const s of [-1, 1]) {
    B(g, 5.65, FLOOR_TOP, 9.0, s * 14.825, FLOOR_TOP / 2, TRANS_CZ, floorStone, { recv: true });
    S(s < 0 ? -TRANS_IN_X : AISLE_IN_X, s < 0 ? -AISLE_IN_X : TRANS_IN_X,
      0, FLOOR_TOP, TRANS_Z0 + T / 2, TRANS_Z1 - T / 2, 'cathedral_floor', true);
  }
  B(g, 23.3, FLOOR_TOP, 2.5, 0, FLOOR_TOP / 2, -18.75, floorStone, { recv: true });
  S(-11.4, 11.4, 0, FLOOR_TOP, -20.0, APSE_START_Z, 'cathedral_floor', true);
  B(g, 16.8, FLOOR_TOP, 2.2, 0, FLOOR_TOP / 2, -21.1, floorStone, { recv: true });
  S(-8.2, 8.2, 0, FLOOR_TOP, -22.2, -20.0, 'cathedral_floor', true);
  B(g, 10.6, FLOOR_TOP, 1.4, 0, FLOOR_TOP / 2, -22.8, floorStone, { recv: true });
  S(-5.2, 5.2, 0, FLOOR_TOP, -23.4, -22.2, 'cathedral_floor', true);

  // Grounded stone parvis entrance steps & Gothic lanterns
  B(g, 27.6, 2.24, 3.6, 0, -1.08, HD + 1.8, mossPlinth, { recv: true });
  B(g, 26.2, 0.16, 2.2, 0, 0.04, HD + 1.1, darkStone, { recv: true });
  B(g, 25.0, 0.10, 1.1, 0, 0.10, HD + 0.55, warmStone, { recv: true });
  S(-13.8, 13.8, -0.40, 0.04, HD, HD + 3.6, 'parvis_step', true);
  S(-13.1, 13.1, 0.0, 0.12, HD, HD + 2.2, 'parvis_step', true);

  for (const s of [-1, 1]) {
    const lx = s * 5.8, lz = HD + 2.9;
    B(g, 0.42, 0.45, 0.42, lx, 0.22, lz, darkStone, { cast: false });
    B(g, 0.12, 3.1, 0.12, lx, 1.9, lz, iron, { cast: false });
    B(g, 0.52, 0.08, 0.52, lx, 3.45, lz, iron, { cast: false });
    B(g, 0.36, 0.52, 0.36, lx, 3.74, lz, warmGlow, { cast: false });
    for (const [cx, cz] of [[-0.20, -0.20], [0.20, -0.20], [-0.20, 0.20], [0.20, 0.20]]) {
      B(g, 0.05, 0.56, 0.05, lx + cx, 3.74, lz + cz, iron, { cast: false });
    }
    const lCap = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.42, 4), iron);
    lCap.position.set(lx, 4.21, lz);
    lCap.rotation.y = Math.PI / 4;
    g.add(lCap);
    B(g, 0.06, 0.26, 0.06, lx, 4.50, lz, brass, { cast: false });
  }

  // ---- Local Helpers Added for Belfry Bells, Plaques & Stations ----
  const belfryGlow = M(0xe8a448, { emissive: 0x995814, emissiveIntensity: 0.72, roughness: 0.45 });
  const ROMAN_STATIONS = [
    'I', 'II', 'III', 'IV', 'V', 'VI', 'VII',
    'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV'
  ];

  function makeBrassPlaqueTex(title, subtitle = '', w = 512, h = 112) {
    const c = makeCanvas(w, h);
    if (!c) return setSRGB(fallbackTex(44, 34, 22, 255));
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#2a2117');
    grad.addColorStop(0.5, '#19140e');
    grad.addColorStop(1, '#261e15');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#c49a4c';
    ctx.lineWidth = 5;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.strokeStyle = 'rgba(218,178,98,0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 14, w - 28, h - 28);

    for (const [rx, ry] of [[24, 24], [w - 24, 24], [24, h - 24], [w - 24, h - 24]]) {
      ctx.fillStyle = '#d1a858';
      ctx.beginPath();
      ctx.arc(rx, ry, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#edd089';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (subtitle) {
      ctx.font = 'bold 30px Georgia, serif';
      ctx.fillText(title, w / 2, h * 0.40);
      ctx.fillStyle = '#b99b62';
      ctx.font = '18px Georgia, serif';
      ctx.fillText(subtitle, w / 2, h * 0.72);
    } else {
      ctx.font = 'bold 36px Georgia, serif';
      ctx.fillText(title, w / 2, h / 2 + 1);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return setSRGB(tex);
  }

  function addBellAssembly(parent, bx, by, bz, bronzeMat, oakMat, ironMat, scale = 1.0) {
    const grp = new THREE.Group();
    grp.position.set(bx, by, bz);

    const yoke = new THREE.Mesh(new THREE.BoxGeometry(2.1 * scale, 0.34 * scale, 0.38 * scale), oakMat);
    yoke.position.y = 0.72 * scale;
    const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.12 * scale, 0.48 * scale, 0.44 * scale), ironMat);
    strapL.position.set(-0.42 * scale, 0.62 * scale, 0);
    const strapR = strapL.clone();
    strapR.position.x = 0.42 * scale;

    const pts = [
      new THREE.Vector2(0.12 * scale, 0.56 * scale),
      new THREE.Vector2(0.38 * scale, 0.52 * scale),
      new THREE.Vector2(0.46 * scale, 0.26 * scale),
      new THREE.Vector2(0.56 * scale, -0.18 * scale),
      new THREE.Vector2(0.82 * scale, -0.78 * scale),
      new THREE.Vector2(0.92 * scale, -0.92 * scale),
      new THREE.Vector2(0.84 * scale, -0.96 * scale),
      new THREE.Vector2(0.68 * scale, -0.76 * scale),
      new THREE.Vector2(0.40 * scale, 0.04 * scale),
      new THREE.Vector2(0.10 * scale, 0.42 * scale)
    ];
    const bellMesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 18), bronzeMat);

    const clapperStem = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * scale, 0.03 * scale, 0.96 * scale, 6), ironMat);
    clapperStem.position.y = -0.35 * scale;
    const clapperBall = new THREE.Mesh(new THREE.SphereGeometry(0.12 * scale, 8, 8), ironMat);
    clapperBall.position.y = -0.84 * scale;

    grp.add(yoke, strapL, strapR, bellMesh, clapperStem, clapperBall);
    parent.add(grp);
    return grp;
  }

  // =====================================================================
  // West Facade (NO Signage — Wimperg, Gallery of Kings, Pierced Rose)
  // =====================================================================
  wallX(FRONT_Z, -5.2, -2.8, 0, 7.2, ashlarStone);
  wallX(FRONT_Z, 2.8, 5.2, 0, 7.2, ashlarStone);
  wallX(FRONT_Z, -2.8, 2.8, 5.8, 7.2, darkStone);

  const westUpperH = NAVE_EAVE_H - 7.2;
  const westUpperWall = new THREE.Mesh(
    createPiercedWallGeo(10.4, westUpperH, T, [{ type: 'circle', cx: 0, cy: 17.5 - 7.2, r: 3.22 }]),
    ashlarStone
  );
  westUpperWall.position.set(0, 7.2, FRONT_Z);
  westUpperWall.castShadow = true;
  westUpperWall.receiveShadow = true;
  g.add(westUpperWall);
  S(-5.2, 5.2, 7.2, NAVE_EAVE_H, FRONT_Z - T / 2, FRONT_Z + T / 2, 'wall', false);

  const frontGable = new THREE.Mesh(createGableRoofGeo(11.6, RIDGE_H - NAVE_EAVE_H, T + 0.25), ashlarStone);
  frontGable.position.set(0, NAVE_EAVE_H, FRONT_Z);
  frontGable.castShadow = true;
  frontGable.receiveShadow = true;
  g.add(frontGable);
  const gSlope = Math.hypot(5.8, RIDGE_H - NAVE_EAVE_H);
  const gAng = Math.atan2(RIDGE_H - NAVE_EAVE_H, 5.8);
  B(g, gSlope + 0.3, 0.38, T + 0.52, -2.9, NAVE_EAVE_H + (RIDGE_H - NAVE_EAVE_H) / 2, FRONT_Z + 0.08, trimStone, { rz: gAng, cast: false });
  B(g, gSlope + 0.3, 0.38, T + 0.52,  2.9, NAVE_EAVE_H + (RIDGE_H - NAVE_EAVE_H) / 2, FRONT_Z + 0.08, trimStone, { rz: -gAng, cast: false });
  const gableOcu = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.16, 8, 20), trimStone);
  gableOcu.position.set(0, NAVE_EAVE_H + 2.4, FRONT_Z + 0.42);
  const gableOcuBack = new THREE.Mesh(new THREE.CircleGeometry(0.84, 18), darkStone);
  gableOcuBack.position.set(0, NAVE_EAVE_H + 2.4, FRONT_Z + 0.38);
  g.add(gableOcu, gableOcuBack);
  addPinnacle(g, 0, RIDGE_H, FRONT_Z, 0.52, 3.6, false);
  addGothicCross(g, 0, RIDGE_H + 3.2, FRONT_Z, 2.8, iron, gold);

  // Triple-stepped pointed main portal & Wimperg gable (NO sign)
  const mainArch = new THREE.Mesh(portalArchGeo, warmStone);
  mainArch.position.set(0, 0, FRONT_Z + 0.56);
  g.add(mainArch);
  for (let r = 0; r < 4; r++) {
    const stepA = new THREE.Mesh(
      createPointedArchGeo(7.3 - r * 0.42, 7.9 - r * 0.32, 5.4 - r * 0.42, 6.95 - r * 0.25, 4.3, 0.24),
      r % 2 === 0 ? trimStone : darkStone
    );
    stepA.position.set(0, 0, FRONT_Z + 1.24 - r * 0.28);
    g.add(stepA);
  }
  addWimperg(g, 0, 7.15, FRONT_Z + 0.92, 6.6, 3.35, 0.48, trimStone);

  // Clustered jamb colonnettes & studded oak double doors swung open inward
  for (const s of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const colX = s * (2.92 + j * 0.34);
      const colZ = FRONT_Z + 0.52 + j * 0.28;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 4.35, 8), j === 1 ? trimStone : darkStone);
      shaft.position.set(colX, 2.18, colZ);
      g.add(shaft);
      B(g, 0.30, 0.24, 0.30, colX, 4.40, colZ, warmStone, { cast: false });
      B(g, 0.32, 0.32, 0.32, colX, 0.16, colZ, mossPlinth, { cast: false });
    }
    B(g, 0.18, 4.45, 2.45, s * 2.66, 2.24, FRONT_Z - 1.48, darkOak, { cast: false });
    for (const hy of [0.95, 2.25, 3.55]) {
      B(g, 0.24, 0.12, 1.95, s * 2.64, hy, FRONT_Z - 1.48, iron, { cast: false });
    }
    B(g, 0.28, 0.22, 0.22, s * 2.60, 1.58, FRONT_Z - 2.38, brass, { cast: false });
  }

  // Facade stringcourses & Gallery of Kings
  B(g, 10.6, 0.42, 0.86, 0, 8.75, FRONT_Z + 0.38, trimStone, { cast: false });
  B(g, 10.6, 0.44, 0.88, 0, 12.68, FRONT_Z + 0.38, trimStone, { cast: false });
  B(g, 10.8, 0.44, 0.86, 0, NAVE_EAVE_H, FRONT_Z + 0.38, trimStone, { cast: false });
  for (let i = 0; i < 9; i++) {
    const nx = -4.2 + i * 1.05;
    B(g, 0.18, 3.6, 0.46, nx - 0.50, 10.72, FRONT_Z + 0.42, warmStone, { cast: false });
    B(g, 0.78, 2.8, 0.22, nx, 10.50, FRONT_Z + 0.28, darkStone, { cast: false });
    B(g, 0.52, 0.14, 0.36, nx - 0.18, 12.02, FRONT_Z + 0.46, trimStone, { rz: 0.65, cast: false });
    B(g, 0.52, 0.14, 0.36, nx + 0.18, 12.02, FRONT_Z + 0.46, trimStone, { rz: -0.65, cast: false });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.32), trimStone);
    plinth.position.set(nx, 9.18, FRONT_Z + 0.44);
    const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.20, 1.48, 8), statueStone);
    robe.position.set(nx, 10.06, FRONT_Z + 0.46);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 8, 8), statueStone);
    head.position.set(nx, 10.94, FRONT_Z + 0.46);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 6, 12), brass);
    halo.position.set(nx, 10.96, FRONT_Z + 0.38);
    g.add(plinth, robe, head, halo);
  }
  B(g, 0.18, 3.6, 0.46, 4.70, 10.72, FRONT_Z + 0.42, warmStone, { cast: false });

  // Pierced Great West Rose Window with mathematical transparent stained glass
  const frontRose = makePiercedRoseWindow(g, 3.4, trimStone, darkStone, roseWestMat, 3);
  frontRose.position.set(0, 17.5, FRONT_Z);
  const roseMouldOut = new THREE.Mesh(new THREE.TorusGeometry(3.64, 0.16, 8, 40), darkStone);
  roseMouldOut.position.set(0, 17.5, FRONT_Z + 0.36);
  const roseMouldIn = roseMouldOut.clone();
  roseMouldIn.position.z = FRONT_Z - 0.36;
  g.add(roseMouldOut, roseMouldIn);

  // =====================================================================
  // Twin West Gothic Towers, Open Belfries, Bronze Bells & Spires
  // =====================================================================
  for (const s of [-1, 1]) {
    const tcx = s * 8.675, tcz = 20.0;
    const tInnerX = s * 5.35, tOuterX = s * 12.0;

    for (const [px, pz] of [[s * 11.75, 16.45], [s * 5.55, 16.45], [s * 11.75, 23.55], [s * 5.55, 23.55]]) {
      B(g, 1.25, LOFT_Y, 1.25, px, LOFT_Y / 2, pz, darkStone, { cast: true, recv: true });
      S(px - 0.625, px + 0.625, 0, LOFT_Y, pz - 0.625, pz + 0.625, 'tower_pier', false);
    }

    wallX(FRONT_Z, Math.min(s * 12.35, s * 9.8), Math.max(s * 12.35, s * 9.8), 0, LOFT_Y, ashlarStone);
    wallX(FRONT_Z, Math.min(s * 7.4, s * 5.0), Math.max(s * 7.4, s * 5.0), 0, LOFT_Y, ashlarStone);
    wallX(FRONT_Z, Math.min(s * 9.8, s * 7.4), Math.max(s * 9.8, s * 7.4), 4.2, LOFT_Y, ashlarStone);

    const sidePortal = new THREE.Mesh(sideArchGeo, warmStone);
    sidePortal.position.set(s * 8.6, 0, FRONT_Z + 0.50);
    g.add(sidePortal);
    addWimperg(g, s * 8.6, 5.15, FRONT_Z + 0.85, 3.6, 1.95, 0.38, trimStone);
    for (const ds of [-1, 1]) {
      B(g, 0.14, 3.6, 1.15, s * 8.6 + ds * 1.12, 1.82, FRONT_Z - 0.90, darkOak, { cast: false });
      B(g, 0.18, 0.10, 0.92, s * 8.6 + ds * 1.10, 1.0, FRONT_Z - 0.90, iron, { cast: false });
      B(g, 0.18, 0.10, 0.92, s * 8.6 + ds * 1.10, 2.7, FRONT_Z - 0.90, iron, { cast: false });
    }
    wallZ(tOuterX, TOWER_BACK_Z, FRONT_Z, 0, LOFT_Y, ashlarStone);

    // Pierced front tower lancet wall
    const tMidH = 23.8 - 7.08;
    const tFrontWall = new THREE.Mesh(
      createPiercedWallGeo(6.65, tMidH, T, [{ type: 'lancet', cx: 0, y0: 12.6 - 7.08, w: 1.90, totalH: 7.4, springH: 5.4 }]),
      ashlarStone
    );
    tFrontWall.position.set(tcx, 7.08, FRONT_Z);
    tFrontWall.castShadow = true;
    tFrontWall.receiveShadow = true;
    g.add(tFrontWall);
    S(Math.min(s * 12.0, s * 5.35), Math.max(s * 12.0, s * 5.35), 7.08, 23.8, FRONT_Z - T / 2, FRONT_Z + T / 2, 'wall', false);
    addLancetWindowAssembly(g, tcx, 12.6, FRONT_Z, 0, 1.90, 7.4, 5.4,
      s < 0 ? glassTowerL : glassTowerR, trimStone, darkStone, iron, 3);

    wallX(TOWER_BACK_Z, Math.min(s * 12.35, s * 5.0), Math.max(s * 12.35, s * 5.0), 7.08, 23.8, ashlarStone);
    wallZ(tInnerX, TOWER_BACK_Z, FRONT_Z, 7.08, 23.8, ashlarStone);

    // Pierced outer side tower lancet wall
    const tSideWall = new THREE.Mesh(
      createPiercedWallGeo(FRONT_Z - TOWER_BACK_Z, tMidH, T, [{ type: 'lancet', cx: 0, y0: 12.6 - 7.08, w: 1.85, totalH: 7.4, springH: 5.4 }]),
      ashlarStone
    );
    tSideWall.position.set(tOuterX, 7.08, (FRONT_Z + TOWER_BACK_Z) / 2);
    tSideWall.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    tSideWall.castShadow = true;
    tSideWall.receiveShadow = true;
    g.add(tSideWall);
    S(tOuterX - T / 2, tOuterX + T / 2, 7.08, 23.8, TOWER_BACK_Z, FRONT_Z, 'wall', false);
    addLancetWindowAssembly(g, tOuterX, 12.6, (FRONT_Z + TOWER_BACK_Z) / 2, s > 0 ? Math.PI / 2 : -Math.PI / 2,
      1.85, 7.4, 5.4, s < 0 ? glassTowerR : glassTowerL, trimStone, darkStone, iron, 3);

    // Stepped corner buttresses & stringcourses (cleanly framing lancets without cutting glass)
    for (const bz of [TOWER_BACK_Z + 0.25, FRONT_Z + 0.30]) {
      for (const bx of [s * 12.15, s * 5.18]) {
        B(g, 1.38, 12.0, 1.38, bx, 6.0, bz, mossPlinth, { cast: false, recv: true });
        B(g, 1.15, 13.0, 1.15, bx, 18.0, bz, darkStone, { cast: false, recv: true });
        B(g, 0.92, TOWER_H - 24.0, 0.92, bx, 24.0 + (TOWER_H - 24.0) / 2, bz, darkStone, { cast: false, recv: true });
        for (const dy of [12.05, 24.45]) {
          B(g, 1.48, 0.28, 1.48, bx, dy, bz, trimStone, { cast: false });
        }
      }
    }
    for (const sy of [8.2, 11.75, 21.6, 23.8, 34.4]) {
      B(g, 8.15, 0.42, 8.55, tcx, sy, tcz, trimStone, { cast: false });
    }

    // Open belfry stage with bronze bells & iron louvers
    const belfryH = TOWER_H - 23.8;
    const belfryCY = 23.8 + belfryH / 2;
    for (const [cx, cz] of [[s * 11.4, FRONT_Z - 0.3], [s * 5.9, FRONT_Z - 0.3],
      [s * 11.4, TOWER_BACK_Z + 0.3], [s * 5.9, TOWER_BACK_Z + 0.3]]) {
      B(g, 1.5, belfryH, 1.5, cx, belfryCY, cz, ashlarStone, { cast: false });
    }
    addBellAssembly(g, tcx, 29.0, tcz, bellBronze, darkOak, iron, 1.45);
    B(g, 0.28, 0.28, 6.2, tcx, 30.05, tcz, darkOak, { cast: false });
    B(g, 1.1, 1.8, 1.1, tcx, 26.8, tcz, belfryGlow, { cast: false });

    const bFaces = [
      { x: tcx, z: FRONT_Z + 0.1, ry: 0 },
      { x: tcx, z: TOWER_BACK_Z - 0.1, ry: Math.PI },
      { x: tOuterX + s * 0.1, z: tcz, ry: s > 0 ? Math.PI / 2 : -Math.PI / 2 },
      { x: tInnerX - s * 0.1, z: tcz, ry: s > 0 ? -Math.PI / 2 : Math.PI / 2 }
    ];
    for (const f of bFaces) {
      const bf = new THREE.Mesh(belfryArchGeo, warmStone);
      bf.position.set(f.x, 24.4, f.z);
      bf.rotation.y = f.ry;
      g.add(bf);
      for (let ly = 25.2; ly < 31.8; ly += 0.92) {
        B(g, 2.8, 0.14, 0.42,
          f.x - Math.sin(f.ry) * 0.24, ly, f.z - Math.cos(f.ry) * 0.24,
          iron, { ry: f.ry, rx: 0.46, cast: false });
      }
    }

    // Tower deck, pierced parapet & pinnacles
    B(g, 7.8, 0.7, 8.2, tcx, TOWER_H - 0.35, tcz, darkStone, { cast: false, recv: true });
    S(Math.min(s * 12.35, s * 5.0), Math.max(s * 12.35, s * 5.0), TOWER_H - 0.7, TOWER_H,
      TOWER_BACK_Z, FRONT_Z + 0.35, 'tower_roof', true);

    for (const pz of [TOWER_BACK_Z, FRONT_Z]) {
      B(g, 7.9, 0.42, 0.44, tcx, TOWER_H + 0.21, pz, darkStone, { cast: false });
      B(g, 7.9, 0.24, 0.48, tcx, TOWER_H + 1.56, pz, trimStone, { cast: false });
      for (let px = -3.2; px <= 3.21; px += 0.80) {
        B(g, 0.20, 1.15, 0.34, tcx + px, TOWER_H + 0.92, pz, trimStone, { cast: false });
      }
    }
    for (const px of [tOuterX, tInnerX]) {
      B(g, 0.44, 0.42, 8.0, px, TOWER_H + 0.21, tcz, darkStone, { cast: false });
      B(g, 0.48, 0.24, 8.0, px, TOWER_H + 1.56, tcz, trimStone, { cast: false });
      for (let pz = -3.2; pz <= 3.21; pz += 0.80) {
        B(g, 0.34, 1.15, 0.20, px, TOWER_H + 0.92, tcz + pz, trimStone, { cast: false });
      }
    }
    for (const [cx, cz] of [[s * 12.0, FRONT_Z], [s * 5.35, FRONT_Z],
      [s * 12.0, TOWER_BACK_Z], [s * 5.35, TOWER_BACK_Z]]) {
      addPinnacle(g, cx, TOWER_H, cz, 0.62, 6.8, true);
    }

    if (INCLUDE_SPIRES) {
      const spireH = 19.5;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(3.22, spireH, 8), darkStone);
      spire.position.set(tcx, TOWER_H + spireH / 2, tcz);
      spire.receiveShadow = true;
      g.add(spire);
      for (let d = 0; d < 4; d++) {
        const a = (d / 4) * Math.PI * 2;
        const dx = Math.sin(a) * 2.55, dz = Math.cos(a) * 2.55;
        B(g, 1.05, 3.2, 1.05, tcx + dx, TOWER_H + 2.2, tcz + dz, warmStone, { ry: a, cast: false });
        const dSpire = new THREE.Mesh(new THREE.ConeGeometry(0.75, 2.2, 4), trimStone);
        dSpire.position.set(tcx + dx, TOWER_H + 4.9, tcz + dz);
        dSpire.rotation.y = a + Math.PI / 4;
        g.add(dSpire);
      }
      for (const frac of [0.22, 0.44, 0.66, 0.84]) {
        const rr = 3.22 * (1 - frac) + 0.14;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.15, 6, 8), trimStone);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(tcx, TOWER_H + spireH * frac, tcz);
        g.add(ring);
        for (let k = 0; k < 8; k++) {
          const ka = (k / 8) * Math.PI * 2;
          B(g, 0.22, 0.34, 0.22, tcx + Math.cos(ka) * (rr + 0.08),
            TOWER_H + spireH * frac + 0.12, tcz + Math.sin(ka) * (rr + 0.08), warmStone, { cast: false });
        }
      }
      addGothicCross(g, tcx, TOWER_H + spireH - 0.15, tcz, 2.8, iron, gold);
    }
  }

  // =====================================================================
  // Nave Aisles, Clerestory, Compound Piers & Double Flying Buttresses
  // =====================================================================
  const PIER_ZS = [16.0, 11.75, 7.50, 3.25, -1.0];
  const BAY_ZS  = [13.875, 9.625, 5.375, 1.125];

  for (const s of [-1, 1]) {
    const wallRy = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    const aisleHoles = BAY_ZS.map((bz) => ({
      type: 'lancet', cx: wallRy > 0 ? -(bz - 7.5) : (bz - 7.5),
      y0: 3.55, w: 2.08, totalH: 6.2, springH: 4.3
    }));
    const aisleWall = new THREE.Mesh(createPiercedWallGeo(17.0, AISLE_H, T, aisleHoles), ashlarStone);
    aisleWall.position.set(s * AISLE_X, 0, 7.5);
    aisleWall.rotation.y = wallRy;
    aisleWall.castShadow = true;
    aisleWall.receiveShadow = true;
    g.add(aisleWall);
    S(s * AISLE_X - T / 2, s * AISLE_X + T / 2, 0, AISLE_H, TRANS_Z1, TOWER_BACK_Z, 'wall', false);
    B(g, 0.96, 1.35, 17.0, s * AISLE_X, 0.675, 7.5, mossPlinth, { cast: false, recv: true });

    const clerHoles = BAY_ZS.map((bz) => ({
      type: 'lancet', cx: wallRy > 0 ? -(bz - 7.5) : (bz - 7.5),
      y0: 16.5 - 13.6, w: 2.00, totalH: 5.1, springH: 3.55
    }));
    const clerWall = new THREE.Mesh(createPiercedWallGeo(17.0, NAVE_EAVE_H - 13.6, T, clerHoles), ashlarStone);
    clerWall.position.set(s * NAVE_X, 13.6, 7.5);
    clerWall.rotation.y = wallRy;
    clerWall.castShadow = true;
    clerWall.receiveShadow = true;
    g.add(clerWall);
    S(s * NAVE_X - T / 2, s * NAVE_X + T / 2, 13.6, NAVE_EAVE_H, TRANS_Z1, TOWER_BACK_Z, 'wall', false);

    const slopeAngle = Math.atan2(1.8, 6.2);
    B(g, Math.hypot(6.2, 1.8) + 0.35, 0.38, 17.2,
      s * 9.1, 12.7, 7.5, slateRoof, { rz: -s * slopeAngle, cast: false, recv: true });
    B(g, 0.48, 0.40, 17.4, s * (AISLE_X + 0.38), AISLE_H, 7.5, trimStone, { cast: false });

    for (let i = 0; i < BAY_ZS.length; i++) {
      const bz = BAY_ZS[i];
      addLancetWindowAssembly(g, s * AISLE_X, 3.55, bz, wallRy, 2.08, 6.2, 4.3,
        i % 2 === 0 ? glassAisleA : glassAisleB, trimStone, darkStone, iron, 3);
      addLancetWindowAssembly(g, s * NAVE_X, 16.5, bz, wallRy, 2.00, 5.1, 3.55,
        i % 2 === 0 ? glassClerA : glassClerB, trimStone, darkStone, iron, 3);
    }

    for (let i = 0; i < PIER_ZS.length; i++) {
      const pz = PIER_ZS[i];
      const isCrossing = pz === TRANS_Z1;
      const pw = isCrossing ? 1.32 : 0.96;
      const ph = isCrossing ? NAVE_EAVE_H : 10.6;
      B(g, pw, ph, pw, s * NAVE_X, ph / 2, pz, warmStone, { cast: true, recv: true });
      B(g, pw + 0.34, 0.56, pw + 0.34, s * NAVE_X, 0.38, pz, darkStone, { cast: false });
      B(g, pw + 0.40, 0.48, pw + 0.40, s * NAVE_X, 10.45, pz, trimStone, { cast: false });
      S(s * NAVE_X - pw / 2, s * NAVE_X + pw / 2, 0, ph, pz - pw / 2, pz + pw / 2, 'pillar', false);

      B(g, 0.28, 12.0, 0.28, s * (NAVE_X - 0.48), 16.3, pz, trimStone, { cast: false });
      B(g, 0.40, 0.30, 0.40, s * (NAVE_X - 0.48), 21.8, pz, warmStone, { cast: false });

      if (i < PIER_ZS.length - 1) {
        const az = (pz + PIER_ZS[i + 1]) / 2;
        const arch = new THREE.Mesh(naveArchGeo, trimStone);
        arch.position.set(s * NAVE_X, 10.6, az);
        arch.rotation.y = Math.PI / 2;
        g.add(arch);
        B(g, 0.24, 2.25, 4.18, s * (NAVE_X - 0.42), 14.88, az, darkStone, { cast: false });
        for (let off = -1.5; off <= 1.51; off += 0.75) {
          B(g, 0.14, 1.95, 0.14, s * (NAVE_X - 0.56), 14.78, az + off, trimStone, { cast: false });
        }
        B(g, 0.30, 0.26, 4.26, s * (NAVE_X - 0.44), 15.92, az, warmStone, { cast: false });
      }
    }

    for (const bz of [11.75, 7.50, 3.25]) {
      const buttX = s * 15.5;
      B(g, 1.45, 9.5, 1.45, buttX, 4.75, bz, mossPlinth, { cast: false, recv: true });
      B(g, 1.25, 9.6, 1.32, buttX, 14.2, bz, darkStone, { cast: false, recv: true });
      S(buttX - 0.625, buttX + 0.625, 0, 18.8, bz - 0.66, bz + 0.66, 'buttress', false);
      addPinnacle(g, buttX, 18.8, bz, 0.58, 4.8, true);
      B(g, 1.22, 13.8, 0.90, s * (AISLE_X + 0.55), 6.9, bz, ashlarStone, { cast: false });
      B(g, 0.95, 0.22, 0.24, buttX + s * 0.90, 12.2, bz, darkStone, { cast: false });

      for (const [yOuter, yInner] of [[13.8, 18.0], [16.8, 21.2]]) {
        const dx = 9.0, dy = yInner - yOuter;
        const fLen = Math.hypot(dx, dy);
        const fAng = Math.atan2(dy, dx);
        B(g, fLen, 0.56, 0.68, s * 10.7, (yOuter + yInner) / 2, bz, trimStone,
          { rz: s > 0 ? -fAng : fAng, cast: false });
        B(g, 0.34, 2.2, 0.48, s * AISLE_X, 12.9, bz, darkStone, { cast: false });
      }
    }
  }

  // =====================================================================
  // North & South Transepts (Pierced Rose Windows + Lancet Triplets)
  // =====================================================================
  for (const s of [-1, 1]) {
    const tRy = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    B(g, 1.32, NAVE_EAVE_H, 1.32, s * NAVE_X, NAVE_EAVE_H / 2, TRANS_Z0, warmStone, { cast: true, recv: true });
    S(s * NAVE_X - 0.66, s * NAVE_X + 0.66, 0, NAVE_EAVE_H, TRANS_Z0 - 0.66, TRANS_Z0 + 0.66, 'pillar', false);

    wallX(TRANS_Z1, Math.min(s * 11.65, s * TRANS_X), Math.max(s * 11.65, s * TRANS_X), 0, NAVE_EAVE_H, ashlarStone);
    wallX(TRANS_Z0, Math.min(s * 11.65, s * TRANS_X), Math.max(s * 11.65, s * TRANS_X), 0, NAVE_EAVE_H, ashlarStone);
    wallX(TRANS_Z1, Math.min(s * 6.0, s * 12.0), Math.max(s * 6.0, s * 12.0), 12.0, NAVE_EAVE_H, ashlarStone);
    wallX(TRANS_Z0, Math.min(s * 6.0, s * 12.0), Math.max(s * 6.0, s * 12.0), 12.0, NAVE_EAVE_H, ashlarStone);

    const tHoles = [
      { type: 'circle', cx: 0, cy: 16.4, r: 3.10 },
      { type: 'lancet', cx: -2.3, y0: 3.6, w: 1.65, totalH: 7.6, springH: 5.45 },
      { type: 'lancet', cx:  0.0, y0: 3.6, w: 1.65, totalH: 7.6, springH: 5.45 },
      { type: 'lancet', cx:  2.3, y0: 3.6, w: 1.65, totalH: 7.6, springH: 5.45 }
    ];
    const tEndWall = new THREE.Mesh(createPiercedWallGeo(9.0, NAVE_EAVE_H, T, tHoles), ashlarStone);
    tEndWall.position.set(s * TRANS_X, 0, TRANS_CZ);
    tEndWall.rotation.y = tRy;
    tEndWall.castShadow = true;
    tEndWall.receiveShadow = true;
    g.add(tEndWall);
    S(s * TRANS_X - T / 2, s * TRANS_X + T / 2, 0, NAVE_EAVE_H, TRANS_Z0, TRANS_Z1, 'wall', false);
    B(g, 0.96, 1.35, 9.2, s * TRANS_X, 0.675, TRANS_CZ, mossPlinth, { cast: false, recv: true });

    for (const tz of [TRANS_Z0, TRANS_Z1]) {
      B(g, 1.18, NAVE_EAVE_H + 1.8, 1.18, s * (TRANS_X + 0.2), (NAVE_EAVE_H + 1.8) / 2, tz, darkStone, { cast: false });
      addPinnacle(g, s * (TRANS_X + 0.2), NAVE_EAVE_H + 1.8, tz, 0.56, 4.8, true);
    }
    const tGable = new THREE.Mesh(createGableRoofGeo(9.6, RIDGE_H - NAVE_EAVE_H, T + 0.2), ashlarStone);
    tGable.position.set(s * TRANS_X, NAVE_EAVE_H, TRANS_CZ);
    tGable.rotation.y = Math.PI / 2;
    g.add(tGable);
    addGothicCross(g, s * TRANS_X, RIDGE_H, TRANS_CZ, 2.1, iron, gold);

    const tRose = makePiercedRoseWindow(g, 3.25, trimStone, darkStone, s < 0 ? roseNorthMat : roseSouthMat, 3);
    tRose.position.set(s * TRANS_X, 16.4, TRANS_CZ);
    tRose.rotation.y = tRy;

    for (const cx of [-2.3, 0.0, 2.3]) {
      addLancetWindowAssembly(g, s * TRANS_X, 3.6, TRANS_CZ + cx, tRy, 1.65, 7.6, 5.45,
        s < 0 ? glassTransN : glassTransS, trimStone, darkStone, iron, 3);
    }
  }

  // ---- Scalloped Dark Slate Roofs & Crossing Fleche ----
  const naveRoof = new THREE.Mesh(createGableRoofGeo(13.2, RIDGE_H - NAVE_EAVE_H, 40.8), slateRoof);
  naveRoof.position.set(0, NAVE_EAVE_H, 2.9);
  naveRoof.receiveShadow = true;
  g.add(naveRoof);
  B(g, 0.16, 0.58, 40.6, 0, RIDGE_H + 0.28, 2.9, brass, { cast: false });
  S(-NAVE_X, NAVE_X, NAVE_EAVE_H, NAVE_EAVE_H + 0.5, APSE_START_Z, FRONT_Z, 'cathedral_roof', true);

  const transRoof = new THREE.Mesh(createGableRoofGeo(10.0, RIDGE_H - NAVE_EAVE_H, 36.0), slateRoof);
  transRoof.position.set(0, NAVE_EAVE_H, TRANS_CZ);
  transRoof.rotation.y = Math.PI / 2;
  g.add(transRoof);

  const flecheBase = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.85, 5.2, 8), copperRoof);
  flecheBase.position.set(0, RIDGE_H + 1.8, TRANS_CZ);
  const flecheNeedle = new THREE.Mesh(new THREE.ConeGeometry(1.25, 19.0, 8), copperRoof);
  flecheNeedle.position.set(0, RIDGE_H + 4.4 + 9.5, TRANS_CZ);
  const flecheOrb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 10), gold);
  flecheOrb.position.set(0, RIDGE_H + 23.4, TRANS_CZ);
  g.add(flecheBase, flecheNeedle, flecheOrb);
  addGothicCross(g, 0, RIDGE_H + 23.6, TRANS_CZ, 2.5, iron, gold);

  // =====================================================================
  // Choir & Pierced Polygonal Chevet / Apse
  // =====================================================================
  for (const s of [-1, 1]) {
    const cRy = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    const choirWall = new THREE.Mesh(
      createPiercedWallGeo(7.5, NAVE_EAVE_H, T, [{ type: 'lancet', cx: 0, y0: 4.0, w: 2.4, totalH: 13.0, springH: 9.8 }]),
      ashlarStone
    );
    choirWall.position.set(s * AISLE_X, 0, -13.75);
    choirWall.rotation.y = cRy;
    choirWall.castShadow = true;
    choirWall.receiveShadow = true;
    g.add(choirWall);
    S(s * AISLE_X - T / 2, s * AISLE_X + T / 2, 0, NAVE_EAVE_H, APSE_START_Z, TRANS_Z0, 'wall', false);
    B(g, 0.96, 1.35, 7.6, s * AISLE_X, 0.675, -13.75, mossPlinth, { cast: false, recv: true });

    addLancetWindowAssembly(g, s * AISLE_X, 4.0, -13.75, cRy, 2.4, 13.0, 9.8,
      glassChoir, trimStone, darkStone, iron, 3);

    B(g, 0.96, 10.6, 0.96, s * NAVE_X, 5.3, -14.2, warmStone, { cast: true, recv: true });
    S(s * NAVE_X - 0.48, s * NAVE_X + 0.48, 0, 10.6, -14.68, -13.72, 'pillar', false);
  }

  const APSE_VERTS = [
    [-12.0, -17.5],
    [-8.4, -21.3],
    [-4.5, -23.5],
    [4.5, -23.5],
    [8.4, -21.3],
    [12.0, -17.5]
  ];
  for (let i = 0; i < APSE_VERTS.length - 1; i++) {
    const [x0, z0] = APSE_VERTS[i];
    const [x1, z1] = APSE_VERTS[i + 1];
    const dx = x1 - x0, dz = z1 - z0;
    const segLen = Math.hypot(dx, dz);
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const ry = Math.atan2(-dz, dx);

    const apseHoles = (i === 2)
      ? [
          { type: 'lancet', cx: -2.4, y0: 3.6, w: 1.75, totalH: 13.6, springH: 10.6 },
          { type: 'lancet', cx:  0.0, y0: 3.6, w: 1.75, totalH: 13.6, springH: 10.6 },
          { type: 'lancet', cx:  2.4, y0: 3.6, w: 1.75, totalH: 13.6, springH: 10.6 }
        ]
      : [{ type: 'lancet', cx: 0, y0: 3.6, w: 2.30, totalH: 13.3, springH: 10.0 }];

    const segWall = new THREE.Mesh(createPiercedWallGeo(segLen + 0.45, NAVE_EAVE_H, T, apseHoles), ashlarStone);
    segWall.position.set(mx, 0, mz);
    segWall.rotation.y = ry;
    segWall.castShadow = true;
    segWall.receiveShadow = true;
    g.add(segWall);
    B(g, segLen + 0.5, 1.35, T + 0.24, mx, 0.675, mz, mossPlinth, { ry, cast: false });

    const cSteps = Math.max(3, Math.ceil(segLen / 1.4));
    for (let k = 0; k < cSteps; k++) {
      const t = (k + 0.5) / cSteps;
      const cx = x0 + dx * t, cz = z0 + dz * t;
      S(cx - 0.55, cx + 0.55, 0, NAVE_EAVE_H, cz - 0.55, cz + 0.55, 'wall', false);
    }

    for (const h of apseHoles) {
      const wx = mx + Math.cos(ry) * h.cx;
      const wz = mz - Math.sin(ry) * h.cx;
      addLancetWindowAssembly(g, wx, h.y0, wz, ry, h.w, h.totalH, h.springH,
        i === 2 ? glassApseMain : glassApseSide, trimStone, darkStone, iron, 3);
    }

    if (i > 0) {
      B(g, 1.05, NAVE_EAVE_H + 1.0, 1.05, x0, (NAVE_EAVE_H + 1.0) / 2, z0, darkStone, { cast: false });
      addPinnacle(g, x0, NAVE_EAVE_H + 1.0, z0, 0.50, 4.4, true);
    }
  }
  const apseRoof = new THREE.Mesh(
    createApseRoofGeo(
      APSE_VERTS.map(([x, z]) => [x * 1.03, z < -17.5 ? z - 0.3 : z]),
      NAVE_EAVE_H, 0, RIDGE_H, APSE_START_Z
    ),
    slateRoof
  );
  g.add(apseRoof);

  // =====================================================================
  // Structural Pointed Stone Groin Vaults & Ribs (Always Visible Inside)
  // =====================================================================
  const naveVaultWeb = new THREE.Mesh(createPointedVaultWebGeo(12.2, 21.8, 25.4, 34.0, 10), vaultWeb);
  naveVaultWeb.position.set(0, 0, -0.75);
  g.add(naveVaultWeb);

  const transVaultWeb = new THREE.Mesh(createPointedVaultWebGeo(9.2, 21.8, 24.8, 35.2, 8), vaultWeb);
  transVaultWeb.position.set(0, 0, TRANS_CZ);
  transVaultWeb.rotation.y = Math.PI / 2;
  g.add(transVaultWeb);

  const slopeAisle = Math.atan2(1.8, 6.2);
  for (const s of [-1, 1]) {
    B(g, Math.hypot(6.2, 1.8), 0.24, 17.0, s * 9.0, 12.28, 7.5, vaultWeb, { rz: -s * slopeAisle, cast: false });
  }
  const apseVault = new THREE.Mesh(createApseRoofGeo(APSE_VERTS, 21.8, 0, 24.8, APSE_START_Z), vaultWeb);
  g.add(apseVault);
  for (const [ax, az] of APSE_VERTS) {
    const rLen = Math.hypot(-ax, APSE_START_Z - az, 3.0);
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.30, rLen), trimStone);
    rib.position.set(ax / 2, 23.3, (az + APSE_START_Z) / 2);
    rib.lookAt(0, 24.8, APSE_START_Z);
    g.add(rib);
  }
  B(g, 0.85, 0.34, 0.85, 0, 24.65, APSE_START_Z, gold, { cast: false });

  const ribZStations = [16.0, 11.75, 7.50, 3.25, -1.0, -10.0, -14.2, -17.5];
  for (let i = 0; i < ribZStations.length; i++) {
    const rz = ribZStations[i];
    if (i < ribZStations.length - 1) {
      const zNext = ribZStations[i + 1];
      const zMid = (rz + zNext) / 2;
      const bayLen = Math.abs(rz - zNext);
      const diagLen = Math.hypot(11.6, bayLen);
      const diagAng = Math.atan2(bayLen, 11.6);
      for (const sign of [-1, 1]) {
        B(g, diagLen, 0.34, 0.34, 0, 22.8, zMid, trimStone, { ry: sign * diagAng, cast: false });
      }
      B(g, 0.78, 0.30, 0.78, 0, 22.75, zMid, gold, { cast: false });
      if (rz > -1.0) {
        for (const s of [-1, 1]) {
          B(g, 5.4, 0.28, 0.28, s * 9.0, 11.55, rz, trimStone, { cast: false });
        }
      }
    }
    B(g, 11.9, 0.44, 0.42, 0, 22.45, rz, warmStone, { cast: false });
  }
  B(g, 0.36, 0.36, 33.8, 0, 24.95, -0.8, trimStone, { cast: false });

  // =====================================================================
  // CANON-LAW ACCURATE ROMAN CATHOLIC INTERIOR (inn)
  // (1983 Code of Canon Law: cc. 858, 938, 940, 964, 1188, 1235-1239; GIRM)
  // =====================================================================
  const RUN_Z0 = -10.2, RUN_Z1 = FRONT_IN_Z, RUN_D = RUN_Z1 - RUN_Z0, RUN_CZ = (RUN_Z0 + RUN_Z1) / 2;
  B(inn, 2.9, 0.025, RUN_D, 0, FLOOR_TOP + 0.012, RUN_CZ, runnerMat, { recv: true, name: 'Nave red runner' });
  B(inn, 0.10, 0.03, RUN_D, -1.50, FLOOR_TOP + 0.015, RUN_CZ, brass, { cast: false });
  B(inn, 0.10, 0.03, RUN_D,  1.50, FLOOR_TOP + 0.015, RUN_CZ, brass, { cast: false });

  // Holy Water Fonts / Stoops flanking main & side entrances
  for (const sx of [-3.6, 3.6, -10.5, 10.5]) {
    const sz = FRONT_IN_Z - 1.5;
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.86, 8), darkStone);
    ped.position.set(sx, FLOOR_TOP + 0.43, sz);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.20, 0.24, 8), trimStone);
    bowl.position.set(sx, FLOOR_TOP + 0.94, sz);
    const hWater = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.04, 10), waterMat);
    hWater.position.set(sx, FLOOR_TOP + 1.04, sz);
    inn.add(ped, bowl, hWater);
    S(sx - 0.38, sx + 0.38, FLOOR_TOP, FLOOR_TOP + 1.08, sz - 0.38, sz + 0.38, 'holy_water_font', false);
  }

  // Nave Pews with hymnal ledges & crimson velvet kneelers (GIRM 311)
  const pewT = [], pewBackT = [], pewEndT = [], kneelerT = [];
  for (let i = 0; i < 8; i++) {
    const pz = 0.8 + i * 1.82;
    for (const s of [-1, 1]) {
      const xMin = s < 0 ? -5.0 : 1.6;
      const xMax = s < 0 ? -1.6 : 5.0;
      const cx = (xMin + xMax) / 2;
      xform(pewT, cx, FLOOR_TOP + 0.44, pz, 3.4, 0.10, 0.56);
      xform(pewBackT, cx, FLOOR_TOP + 0.82, pz + 0.24, 3.4, 0.72, 0.10);
      xform(pewBackT, cx, FLOOR_TOP + 0.96, pz + 0.30, 3.2, 0.08, 0.14);
      xform(pewEndT, xMin, FLOOR_TOP + 0.54, pz, 0.12, 1.02, 0.68);
      xform(pewEndT, xMax, FLOOR_TOP + 0.54, pz, 0.12, 1.02, 0.68);
      xform(kneelerT, cx, FLOOR_TOP + 0.16, pz + 0.44, 3.16, 0.10, 0.18);
      S(xMin, xMax, FLOOR_TOP, FLOOR_TOP + 1.02, pz - 0.36, pz + 0.36, 'pew', true);
    }
  }
  flushInstances(inn, UNIT_BOX, warmOak, pewT, { recv: true, name: 'Nave pew seats' });
  flushInstances(inn, UNIT_BOX, darkOak, pewBackT, { name: 'Nave pew backs' });
  flushInstances(inn, UNIT_BOX, darkOak, pewEndT, { name: 'Nave pew ends' });
  flushInstances(inn, UNIT_BOX, velvetCrimson, kneelerT, { name: 'Pew velvet kneelers' });

  // 14 Stations of the Cross (7 North, 7 South + wooden crosslets)
  const stationZs = [15.4, 13.0, 10.6, 8.2, 5.8, 3.4, 1.0];
  for (let i = 0; i < 7; i++) {
    for (let side = 0; side < 2; side++) {
      const s = side === 0 ? -1 : 1;
      const stIdx = side === 0 ? i : (7 + i);
      const sz = stationZs[i];
      const sx = s * (AISLE_IN_X - 0.08);
      const sy = FLOOR_TOP + 2.85;
      const sMat = new THREE.MeshStandardMaterial({
        map: makeStationTex(ROMAN_STATIONS[stIdx], stIdx + 1), roughness: 0.72, metalness: 0.08
      });
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.24, 0.94), darkOak);
      frame.position.set(sx, sy, sz);
      const img = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 1.04), sMat);
      img.position.set(sx - s * 0.056, sy, sz);
      img.rotation.y = s < 0 ? Math.PI / 2 : -Math.PI / 2;
      inn.add(frame, img);
      B(inn, 0.08, 0.44, 0.08, sx - s * 0.04, sy + 0.88, sz, darkOak, { cast: false });
      B(inn, 0.08, 0.08, 0.30, sx - s * 0.04, sy + 0.96, sz, darkOak, { cast: false });
    }
  }

  // 12 Consecration Crosses with brass dedication candle sconces
  const sconceGlowT = [];
  for (const cz of [16.0, 11.75, 7.50, 3.25, -1.0, -10.0]) {
    for (const s of [-1, 1]) {
      const cx = s * (NAVE_X - 0.56);
      const med = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.05, 16), trimStone);
      med.rotation.z = Math.PI / 2;
      med.position.set(cx, 3.9, cz);
      inn.add(med);
      B(inn, 0.06, 0.36, 0.08, cx - s * 0.03, 3.9, cz, gold, { cast: false });
      B(inn, 0.06, 0.08, 0.36, cx - s * 0.03, 3.9, cz, gold, { cast: false });
      B(inn, 0.28, 0.12, 0.18, cx - s * 0.08, 3.15, cz, iron, { cast: false });
      B(inn, 0.10, 0.38, 0.10, cx - s * 0.18, 3.36, cz, brass, { cast: false });
      xform(sconceGlowT, cx - s * 0.18, 3.64, cz, 0.11, 0.22, 0.11);
    }
  }

  // 2 Carved Oak Confessionals with privacy grilles (CIC can. 964)
  for (const s of [-1, 1]) {
    const cx = s * (AISLE_IN_X - 0.72), cz = 5.375;
    B(inn, 1.32, 2.75, 3.15, cx, FLOOR_TOP + 1.375, cz, darkOak, { cast: false, recv: true });
    B(inn, 1.44, 0.22, 3.32, cx, FLOOR_TOP + 2.86, cz, warmOak, { cast: false });
    addGothicCross(inn, cx - s * 0.32, FLOOR_TOP + 2.97, cz, 0.72, brass, gold);
    B(inn, 0.08, 2.15, 0.92, cx - s * 0.68, FLOOR_TOP + 1.15, cz, warmOak, { cast: false });
    for (const ds of [-1, 1]) {
      B(inn, 0.08, 2.05, 0.84, cx - s * 0.68, FLOOR_TOP + 1.10, cz + ds * 1.02, velvetCrimson, { cast: false });
      B(inn, 0.06, 0.65, 0.08, cx - s * 0.69, FLOOR_TOP + 1.55, cz + ds * 0.56, brass, { cast: false });
    }
    B(inn, 0.16, 0.16, 0.16, cx - s * 0.72, FLOOR_TOP + 2.48, cz, warmGlow, { cast: false });
    S(cx - 0.70, cx + 0.70, FLOOR_TOP, FLOOR_TOP + 2.95, cz - 1.62, cz + 1.62, 'confessional', false);
  }

  // 4 Suspended Wrought-Iron Corona Wheel Chandeliers
  for (const cz of [11.75, 7.50, 3.25, -5.5]) {
    const chY = cz === -5.5 ? 12.6 : 11.2;
    const chR = cz === -5.5 ? 2.6 : 2.1;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(chR, 0.08, 8, 28), iron);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, chY, cz);
    const goldBand = new THREE.Mesh(new THREE.TorusGeometry(chR + 0.03, 0.035, 6, 28), brass);
    goldBand.rotation.x = Math.PI / 2;
    goldBand.position.set(0, chY + 0.06, cz);
    inn.add(ring, goldBand);
    const chainH = 24.4 - chY;
    B(inn, 0.07, chainH, 0.07, 0, chY + chainH / 2, cz, iron, { cast: false });
    const count = cz === -5.5 ? 16 : 12;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const lx = Math.cos(a) * chR, lz = cz + Math.sin(a) * chR;
      B(inn, 0.10, 0.26, 0.10, lx, chY + 0.20, lz, linenCloth, { cast: false });
      xform(sconceGlowT, lx, chY + 0.42, lz, 0.11, 0.22, 0.11);
      if (i % 4 === 0) {
        B(inn, 0.04, 1.4, 0.04, lx * 0.5, chY + 0.72, cz + Math.sin(a) * chR * 0.5, iron, { cast: false });
      }
    }
  }
  flushInstances(inn, geo('cyl'), candleGlow, sconceGlowT, { name: 'Candle & sconce flames', cast: false });

  // Organ Loft & Great West Pipe Organ (flanking West Rose Window at x = ±5.0)
  const STAIR_X0 = -AISLE_IN_X, STAIR_X1 = -9.25;
  const STAIR_W = STAIR_X1 - STAIR_X0, STAIR_CX = (STAIR_X0 + STAIR_X1) / 2;
  const STEP_N = 24, STEP_D = 0.56, STEP_H = (LOFT_Y - FLOOR_TOP) / STEP_N;
  const STAIR_Z0 = TOWER_BACK_Z + 0.5 - STEP_N * STEP_D;

  for (let i = 0; i < STEP_N; i++) {
    const syTop = FLOOR_TOP + (i + 1) * STEP_H;
    const sz0 = STAIR_Z0 + i * STEP_D, sz1 = sz0 + STEP_D;
    B(inn, STAIR_W, syTop - FLOOR_TOP, STEP_D, STAIR_CX, FLOOR_TOP + (syTop - FLOOR_TOP) / 2, (sz0 + sz1) / 2,
      darkStone, { recv: true });
    B(inn, STAIR_W - 0.12, 0.04, 0.06, STAIR_CX, syTop + 0.02, sz0 + 0.04, brass, { cast: false });
    S(STAIR_X0, STAIR_X1, FLOOR_TOP, syTop, sz0, sz1, 'loft_stair', true);
  }
  const railLen = STEP_N * STEP_D, railAng = Math.atan2(LOFT_Y - FLOOR_TOP, railLen);
  B(inn, 0.12, 0.12, Math.hypot(railLen, LOFT_Y - FLOOR_TOP), STAIR_X1,
    FLOOR_TOP + (LOFT_Y - FLOOR_TOP) / 2 + 0.95, STAIR_Z0 + railLen / 2, iron, { rx: -railAng, cast: false });
  S(STAIR_X1 - 0.08, STAIR_X1 + 0.08, FLOOR_TOP, LOFT_Y + 0.9, STAIR_Z0, 16.50, 'stair_rail', false);

  const LOFT_Z0 = 16.50, LOFT_Z1 = FRONT_IN_Z, LOFT_D = LOFT_Z1 - LOFT_Z0, LOFT_CZ = (LOFT_Z0 + LOFT_Z1) / 2;
  B(inn, AISLE_IN_X * 2, 0.32, LOFT_D, 0, LOFT_Y - 0.16, LOFT_CZ, darkOak, { recv: true, name: 'Organ loft deck' });
  B(inn, AISLE_IN_X * 2, 0.025, LOFT_D - 0.2, 0, LOFT_Y + 0.012, LOFT_CZ, altarCarpet, { recv: true });
  S(-AISLE_IN_X, AISLE_IN_X, LOFT_Y - 0.32, LOFT_Y, LOFT_Z0, LOFT_Z1, 'balcony_deck', true);

  const RAIL_X0 = -9.25, RAIL_X1 = AISLE_IN_X;
  B(inn, RAIL_X1 - RAIL_X0, 1.08, 0.18, (RAIL_X0 + RAIL_X1) / 2, LOFT_Y + 0.54, LOFT_Z0 + 0.10, darkOak, { cast: false });
  B(inn, RAIL_X1 - RAIL_X0, 0.12, 0.24, (RAIL_X0 + RAIL_X1) / 2, LOFT_Y + 1.12, LOFT_Z0 + 0.10, trimStone, { cast: false });
  S(RAIL_X0, RAIL_X1, LOFT_Y, LOFT_Y + 1.18, LOFT_Z0, LOFT_Z0 + 0.24, 'balcony_rail', true);

  const loftPipeT = [];
  for (const s of [-1, 1]) {
    const ox = s * 5.0;
    B(inn, 2.0, 2.2, 1.25, ox, LOFT_Y + 1.1, FRONT_IN_Z - 0.72, darkOak, { cast: false });
    B(inn, 2.2, 0.22, 1.4, ox, LOFT_Y + 2.28, FRONT_IN_Z - 0.72, brass, { cast: false });
    S(ox - 1.0, ox + 1.0, LOFT_Y, LOFT_Y + 7.2, FRONT_IN_Z - 1.35, FRONT_IN_Z, 'organ_case', false);
    for (let p = 0; p < 7; p++) {
      const dist = Math.abs(p - 3);
      const ph = 5.4 - dist * 0.62;
      const rad = p === 3 ? 0.18 : 0.12;
      xform(loftPipeT, ox - 0.78 + p * 0.26, LOFT_Y + 2.38 + ph / 2, FRONT_IN_Z - 0.72, rad * 2, ph, rad * 2);
    }
  }
  flushInstances(inn, geo('cyl'), organPipe, loftPipeT, { name: 'Cathedral organ pipes', cast: false });
  B(inn, 1.85, 1.18, 0.95, 0, LOFT_Y + 0.59, LOFT_Z0 + 2.2, darkOak, { cast: false });
  B(inn, 1.50, 0.12, 0.55, 0, LOFT_Y + 0.96, LOFT_Z0 + 2.65, linenCloth, { cast: false });
  B(inn, 1.45, 0.58, 0.42, 0, LOFT_Y + 0.29, LOFT_Z0 + 3.2, warmOak, { cast: false });

  // =====================================================================
  // Sanctuary / Chancel (3 Steps, Communion Rail, Freestanding High Altar)
  // =====================================================================
  for (let i = 0; i < 3; i++) {
    const syTop = FLOOR_TOP + (i + 1) * 0.26;
    const sz1 = -10.2 - i * 0.54, sz0 = sz1 - 0.54;
    B(inn, 10.8, syTop - FLOOR_TOP, 0.54, 0, FLOOR_TOP + (syTop - FLOOR_TOP) / 2, (sz0 + sz1) / 2,
      chancelMarble, { recv: true });
    B(inn, 10.8, 0.03, 0.06, 0, syTop + 0.015, sz1 - 0.03, brass, { cast: false });
    S(-5.4, 5.4, FLOOR_TOP, syTop, sz0, sz1, 'chancel_stair', true);
  }
  B(inn, 10.8, CHANCEL_Y - FLOOR_TOP, 8.2, 0, FLOOR_TOP + (CHANCEL_Y - FLOOR_TOP) / 2, -15.92,
    chancelMarble, { recv: true, name: 'Sanctuary platform' });
  B(inn, 6.2, 0.025, 7.6, 0, CHANCEL_Y + 0.012, -15.8, altarCarpet, { recv: true });
  S(-5.4, 5.4, FLOOR_TOP, CHANCEL_Y, -20.0, -11.82, 'chancel_deck', true);

  for (const s of [-1, 1]) {
    const rx0 = s < 0 ? -5.35 : 1.60;
    const rx1 = s < 0 ? -1.60 : 5.35;
    const rw = rx1 - rx0, rcx = (rx0 + rx1) / 2, rz = -11.98;
    B(inn, rw, 0.16, 0.28, rcx, CHANCEL_Y + 0.08, rz, darkStone, { cast: false });
    B(inn, rw, 0.10, 0.34, rcx, CHANCEL_Y + 0.80, rz, trimStone, { cast: false });
    B(inn, rw - 0.1, 0.06, 0.30, rcx, CHANCEL_Y + 0.86, rz, linenCloth, { cast: false });
    for (let bx = rx0 + 0.22; bx <= rx1 - 0.20; bx += 0.44) {
      B(inn, 0.11, 0.62, 0.11, bx, CHANCEL_Y + 0.46, rz, brass, { cast: false });
    }
    B(inn, rw, 0.12, 0.26, rcx, FLOOR_TOP + 0.06, rz + 1.90, velvetCrimson, { cast: false });
    S(rx0, rx1, CHANCEL_Y, CHANCEL_Y + 0.90, rz - 0.20, rz + 0.20, 'communion_rail', false);
  }

  // Freestanding fixed stone High Altar (CIC cc. 1235-1239; GIRM 299, 304, 308)
  const ALTAR_Z = -15.6;
  B(inn, 3.6, 1.04, 1.32, 0, CHANCEL_Y + 0.52, ALTAR_Z, altarMarble, { cast: true, recv: true });
  B(inn, 3.3, 0.68, 0.08, 0, CHANCEL_Y + 0.50, ALTAR_Z + 0.67, gold, { cast: false });
  B(inn, 3.96, 0.14, 1.56, 0, CHANCEL_Y + 1.11, ALTAR_Z, trimStone, { cast: false });
  B(inn, 4.02, 0.04, 1.60, 0, CHANCEL_Y + 1.19, ALTAR_Z, linenCloth, { cast: false });
  for (const s of [-1, 1]) {
    B(inn, 0.05, 0.68, 1.58, s * 2.01, CHANCEL_Y + 0.86, ALTAR_Z, linenCloth, { cast: false });
  }
  S(-2.05, 2.05, CHANCEL_Y, CHANCEL_Y + 1.22, ALTAR_Z - 0.82, ALTAR_Z + 0.82, 'altar', true);

  const altarCandleT = [];
  for (const cx of [-1.72, -1.32, -0.92, 0.92, 1.32, 1.72]) {
    B(inn, 0.10, 0.62, 0.10, cx, CHANCEL_Y + 1.52, ALTAR_Z - 0.42, brass, { cast: false });
    B(inn, 0.22, 0.06, 0.22, cx, CHANCEL_Y + 1.22, ALTAR_Z - 0.42, brass, { cast: false });
    B(inn, 0.07, 0.34, 0.07, cx, CHANCEL_Y + 1.98, ALTAR_Z - 0.42, linenCloth, { cast: false });
    xform(altarCandleT, cx, CHANCEL_Y + 2.24, ALTAR_Z - 0.42, 0.09, 0.20, 0.09);
  }
  flushInstances(inn, geo('cyl'), candleGlow, altarCandleT, { name: 'Altar candle flames', cast: false });

  addCrucifix(inn, 0, CHANCEL_Y + 1.20, ALTAR_Z - 0.48, 1.95, 0);
  const missal = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.34), velvetCrimson);
  missal.position.set(-0.52, CHANCEL_Y + 1.29, ALTAR_Z + 0.24);
  missal.rotation.x = 0.28;
  inn.add(missal);

  // Carved Gothic Reredos, Fixed Tabernacle & Perpetual Sanctuary Lamp (CIC cc. 938, 940)
  const RER_Z = -19.2;
  B(inn, 5.8, 6.2, 0.58, 0, CHANCEL_Y + 3.1, RER_Z, warmStone, { cast: true, recv: true });
  S(-2.9, 2.9, CHANCEL_Y, CHANCEL_Y + 6.2, RER_Z - 0.32, RER_Z + 0.32, 'reredos', false);
  for (let rx = -2.4; rx <= 2.41; rx += 1.2) {
    addPinnacle(inn, rx, CHANCEL_Y + 6.2, RER_Z, 0.26, 2.3, true);
  }
  B(inn, 1.24, 1.48, 0.96, 0, CHANCEL_Y + 0.74, RER_Z + 0.76, altarMarble, { cast: true, recv: true });
  B(inn, 1.34, 0.14, 1.06, 0, CHANCEL_Y + 1.54, RER_Z + 0.76, trimStone, { cast: false });
  B(inn, 0.96, 1.02, 0.78, 0, CHANCEL_Y + 2.12, RER_Z + 0.76, gold, { cast: false });
  const tabDoor = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.80), tabDoorMat);
  tabDoor.position.set(0, CHANCEL_Y + 2.10, RER_Z + 1.16);
  inn.add(tabDoor);
  B(inn, 0.12, 0.92, 0.82, -0.50, CHANCEL_Y + 2.12, RER_Z + 0.76, velvetCrimson, { cast: false });
  B(inn, 0.12, 0.92, 0.82,  0.50, CHANCEL_Y + 2.12, RER_Z + 0.76, velvetCrimson, { cast: false });
  const tabCanopy = new THREE.Mesh(new THREE.ConeGeometry(0.78, 1.55, 6), gold);
  tabCanopy.position.set(0, CHANCEL_Y + 3.42, RER_Z + 0.76);
  inn.add(tabCanopy);
  addGothicCross(inn, 0, CHANCEL_Y + 4.16, RER_Z + 0.76, 0.65, gold, gold);
  S(-0.70, 0.70, CHANCEL_Y, CHANCEL_Y + 3.4, RER_Z + 0.25, RER_Z + 1.30, 'tabernacle', false);

  const lampX = 1.65, lampZ = RER_Z + 1.15;
  B(inn, 0.04, 15.0, 0.04, lampX, CHANCEL_Y + 11.4, lampZ, brass, { cast: false });
  const lampBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.12, 0.34, 12), brass);
  lampBowl.position.set(lampX, CHANCEL_Y + 3.78, lampZ);
  const lampGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.10, 0.42, 12), sanctuaryRed);
  lampGlass.position.set(lampX, CHANCEL_Y + 4.02, lampZ);
  inn.add(lampBowl, lampGlass);

  // Bishop's Cathedra (GIRM 310 — defines a Cathedral)
  const CAT_X = -3.85, CAT_Z = -16.0;
  B(inn, 1.65, 0.34, 1.65, CAT_X, CHANCEL_Y + 0.17, CAT_Z, darkOak, { recv: true });
  B(inn, 0.92, 0.56, 0.76, CAT_X, CHANCEL_Y + 0.62, CAT_Z, darkOak, { cast: false });
  B(inn, 0.76, 0.10, 0.62, CAT_X, CHANCEL_Y + 0.92, CAT_Z, velvetCrimson, { cast: false });
  B(inn, 0.92, 2.25, 0.18, CAT_X - 0.38, CHANCEL_Y + 1.72, CAT_Z, darkOak, { cast: false });
  B(inn, 0.78, 1.48, 0.08, CAT_X - 0.28, CHANCEL_Y + 1.68, CAT_Z, velvetCrimson, { cast: false });
  B(inn, 1.25, 0.18, 1.18, CAT_X + 0.08, CHANCEL_Y + 3.10, CAT_Z, darkOak, { cast: false });
  const catSpire = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.55, 4), warmOak);
  catSpire.position.set(CAT_X + 0.08, CHANCEL_Y + 3.96, CAT_Z);
  catSpire.rotation.y = Math.PI / 4;
  inn.add(catSpire);
  addGothicCross(inn, CAT_X + 0.08, CHANCEL_Y + 4.70, CAT_Z, 0.55, gold, gold);
  S(CAT_X - 0.85, CAT_X + 0.85, CHANCEL_Y, CHANCEL_Y + 2.8, CAT_Z - 0.85, CAT_Z + 0.85, 'cathedra', true);

  // Fixed Stone Ambo & Open Lectionary (GIRM 309) + Paschal Candle (GIRM 99, 307)
  const AMBO_X = -3.20, AMBO_Z = -12.85;
  const amboPed = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.62, 1.25, 8), warmStone);
  amboPed.position.set(AMBO_X, CHANCEL_Y + 0.625, AMBO_Z);
  const amboRail = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.58, 0.42, 8), trimStone);
  amboRail.position.set(AMBO_X, CHANCEL_Y + 1.38, AMBO_Z);
  const lecStand = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.07, 0.52), brass);
  lecStand.position.set(AMBO_X, CHANCEL_Y + 1.66, AMBO_Z + 0.16);
  lecStand.rotation.x = 0.45;
  const lecBook = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.42), lectionaryMat);
  lecBook.position.set(AMBO_X, CHANCEL_Y + 1.71, AMBO_Z + 0.18);
  lecBook.rotation.x = -Math.PI / 2 + 0.45;
  inn.add(amboPed, amboRail, lecStand, lecBook);
  S(AMBO_X - 0.68, AMBO_X + 0.68, CHANCEL_Y, CHANCEL_Y + 1.65, AMBO_Z - 0.68, AMBO_Z + 0.68, 'ambo', true);

  const pcX = -2.18, pcZ = -13.10;
  const pcBase = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.30, 0.22, 8), brass);
  pcBase.position.set(pcX, CHANCEL_Y + 0.11, pcZ);
  const pcStem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 1.38, 10), brass);
  pcStem.position.set(pcX, CHANCEL_Y + 0.88, pcZ);
  const pcWax = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.92, 10), linenCloth);
  pcWax.position.set(pcX, CHANCEL_Y + 2.02, pcZ);
  const pcBand = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.16, 10), gold);
  pcBand.position.set(pcX, CHANCEL_Y + 2.08, pcZ);
  const pcFlame = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.20, 8), candleGlow);
  pcFlame.position.set(pcX, CHANCEL_Y + 2.58, pcZ);
  inn.add(pcBase, pcStem, pcWax, pcBand, pcFlame);

  // Credence Table (GIRM 118, 306), Choir Stalls, Sacristy Door & Processional Cross
  const crX = 4.05, crZ = -14.8;
  B(inn, 0.82, 0.88, 1.45, crX, CHANCEL_Y + 0.44, crZ, darkOak, { cast: false });
  B(inn, 0.88, 0.05, 1.52, crX, CHANCEL_Y + 0.90, crZ, linenCloth, { cast: false });
  const cChalice = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.05, 0.24, 12), gold);
  cChalice.position.set(crX, CHANCEL_Y + 1.04, crZ - 0.30);
  const cruetW = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 0.20, 10), glassBottle);
  cruetW.position.set(crX + 0.08, CHANCEL_Y + 1.02, crZ + 0.22);
  const cruetV = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 0.20, 10), velvetCrimson);
  cruetV.position.set(crX - 0.08, CHANCEL_Y + 1.02, crZ + 0.38);
  inn.add(cChalice, cruetW, cruetV);
  S(crX - 0.45, crX + 0.45, CHANCEL_Y, CHANCEL_Y + 0.95, crZ - 0.75, crZ + 0.75, 'credence_table', false);

  for (const s of [-1, 1]) {
    B(inn, 0.95, 1.05, 3.4, s * 4.65, CHANCEL_Y + 0.525, -13.9, darkOak, { cast: false, recv: true });
    B(inn, 0.18, 2.55, 3.4, s * 5.05, CHANCEL_Y + 1.28, -13.9, warmOak, { cast: false });
    B(inn, 0.55, 0.16, 3.2, s * 4.65, CHANCEL_Y + 0.58, -13.9, velvetCrimson, { cast: false });
    S(s * 4.65 - 0.5, s * 4.65 + 0.5, CHANCEL_Y, CHANCEL_Y + 2.5, -15.6, -12.2, 'choir_stall', true);
  }
  B(inn, 0.14, 2.75, 1.45, AISLE_IN_X - 0.08, FLOOR_TOP + 1.38, -13.75, darkOak, { cast: false });
  B(inn, 0.18, 0.12, 1.25, AISLE_IN_X - 0.10, FLOOR_TOP + 0.85, -13.75, iron, { cast: false });
  B(inn, 0.18, 0.12, 1.25, AISLE_IN_X - 0.10, FLOOR_TOP + 2.10, -13.75, iron, { cast: false });
  addCrucifix(inn, 3.15, CHANCEL_Y, -17.6, 2.15, -0.35);

  // =====================================================================
  // North Transept: Baptistery (CIC can. 858) & Lady Chapel Marian Shrine
  // =====================================================================
  const fontPed = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 0.85, 8), warmStone);
  fontPed.position.set(-14.6, FLOOR_TOP + 0.425, TRANS_CZ);
  const fontBasin = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.62, 0.55, 8), trimStone);
  fontBasin.position.set(-14.6, FLOOR_TOP + 1.08, TRANS_CZ);
  const fontWater = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.08, 12), waterMat);
  fontWater.position.set(-14.6, FLOOR_TOP + 1.34, TRANS_CZ);
  const fontLid = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.65, 8), brass);
  fontLid.position.set(-14.6, FLOOR_TOP + 1.35, TRANS_CZ - 1.55);
  inn.add(fontPed, fontBasin, fontWater, fontLid);
  S(-15.75, -13.45, FLOOR_TOP, FLOOR_TOP + 1.38, TRANS_CZ - 1.15, TRANS_CZ + 1.15, 'baptismal_font', true);

  B(inn, 0.65, 0.95, 0.34, -14.6, FLOOR_TOP + 1.65, TRANS_Z0 + 0.55, darkOak, { cast: false });
  B(inn, 0.46, 0.72, 0.06, -14.6, FLOOR_TOP + 1.65, TRANS_Z0 + 0.74, gold, { cast: false });

  B(inn, 2.2, 1.08, 1.05, -14.6, FLOOR_TOP + 0.54, TRANS_Z1 - 0.92, altarMarble, { cast: false });
  B(inn, 2.28, 0.68, 1.10, -14.6, FLOOR_TOP + 0.76, TRANS_Z1 - 0.92, velvetBlue, { cast: false });
  const mPed = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.95, 8), trimStone);
  mPed.position.set(-14.6, FLOOR_TOP + 1.56, TRANS_Z1 - 0.92);
  const mRobe = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.30, 1.48, 12), statueStone);
  mRobe.position.set(-14.6, FLOOR_TOP + 2.75, TRANS_Z1 - 0.92);
  const mCloak = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.33, 1.30, 12, 1, false, 0, Math.PI * 1.4), velvetBlue);
  mCloak.position.set(-14.6, FLOOR_TOP + 2.68, TRANS_Z1 - 0.92);
  const mHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), statueStone);
  mHead.position.set(-14.6, FLOOR_TOP + 3.66, TRANS_Z1 - 0.92);
  const mHalo = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.028, 6, 16), gold);
  mHalo.position.set(-14.6, FLOOR_TOP + 3.68, TRANS_Z1 - 1.04);
  inn.add(mPed, mRobe, mCloak, mHead, mHalo);

  const votiveT = [];
  for (const [vx, vz] of [[-14.6, -8.3], [-14.6, -2.7], [14.6, -2.5]]) {
    B(inn, 2.4, 0.92, 0.72, vx, FLOOR_TOP + 0.46, vz, iron, { cast: false });
    S(vx - 1.25, vx + 1.25, FLOOR_TOP, FLOOR_TOP + 1.0, vz - 0.38, vz + 0.38, 'candle_stand', true);
    for (let cx = vx - 1.0; cx <= vx + 1.01; cx += 0.34) {
      xform(votiveT, cx, FLOOR_TOP + 1.06, vz, 0.08, 0.16, 0.08);
      xform(votiveT, cx + 0.09, FLOOR_TOP + 1.14, vz - 0.14, 0.08, 0.22, 0.08);
    }
  }
  flushInstances(inn, geo('cyl'), candleGlow, votiveT, { name: 'Votive candles', cast: false });

  // =====================================================================
  // South Transept: Reliquary Chapel (Engraved Bronze Plaques, NO Neon)
  // =====================================================================
  B(inn, 3.2, 0.025, 7.6, TRANS_IN_X - 1.6, FLOOR_TOP + 0.012, TRANS_CZ, altarCarpet, { recv: true, cast: false });
  const relics = [];
  const CASE_X = TRANS_IN_X - 0.46;
  RELICS.forEach((r, i) => {
    const zc = TRANS_CZ - 2.4 + i * 2.4;
    B(inn, 0.88, 0.92, 1.95, CASE_X, FLOOR_TOP + 0.46, zc, altarMarble, { recv: true, cast: false });
    B(inn, 0.94, 0.06, 2.05, CASE_X, FLOOR_TOP + 0.95, zc, brass, { cast: false });
    B(inn, 0.80, 1.50, 1.85, CASE_X, FLOOR_TOP + 1.72, zc, relicGlass, { order: 3, cast: false });
    B(inn, 0.88, 0.08, 2.0, CASE_X, FLOOR_TOP + 2.50, zc, altarMarble, { cast: false });
    B(inn, 0.42, 0.04, 1.45, CASE_X, FLOOR_TOP + 2.44, zc, warmGlow, { cast: false });
    S(TRANS_IN_X - 0.90, TRANS_IN_X, FLOOR_TOP, FLOOR_TOP + 2.54, zc - 0.98, zc + 0.98, 'reliquary_case', true);

    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.14, 12), brass);
    stand.position.set(CASE_X, FLOOR_TOP + 1.05, zc);
    inn.add(stand);

    const piece = new THREE.Group();
    if (r.id === 'chalice') {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.08, 16), gold);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.34, 10), gold);
      stem.position.y = 0.20;
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.09, 0.28, 16), gold);
      cup.position.y = 0.46;
      piece.add(foot, stem, cup);
    } else if (r.id === 'codex') {
      const cover = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 0.12), darkOak);
      cover.position.y = 0.34;
      cover.rotation.x = -0.25;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.40, 0.13), gold);
      trim.position.y = 0.34;
      trim.rotation.x = -0.25;
      piece.add(cover, trim);
    } else {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.045, 8, 20), gold);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.24;
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.18, 6), gold);
        tip.position.set(Math.cos(a) * 0.24, 0.35, Math.sin(a) * 0.24);
        piece.add(tip);
      }
      piece.add(band);
    }
    piece.position.set(CASE_X, FLOOR_TOP + 1.12, zc);
    piece.rotation.y = -Math.PI / 2;
    piece.userData.studioName = 'Relic: ' + r.label;
    inn.add(piece);

    const pBack = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.30, 1.48), plaqueDark);
    pBack.position.set(TRANS_IN_X - 0.91, 0.62, zc);
    const pFace = new THREE.Mesh(
      new THREE.PlaneGeometry(1.42, 0.26),
      new THREE.MeshStandardMaterial({
        map: makeBrassPlaqueTex(r.label, 'AD ' + r.year, 420, 84),
        roughness: 0.38, metalness: 0.65
      })
    );
    pFace.position.set(TRANS_IN_X - 0.935, 0.62, zc);
    pFace.rotation.y = -Math.PI / 2;
    inn.add(pBack, pFace);
    relics.push({ ...r, mesh: piece, x: X + CASE_X, y: Y + 1.4, z: Z + zc, spin: rng() * 6.28 });
  });

  const chapBack = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.56, 3.80), plaqueDark);
  chapBack.position.set(TRANS_IN_X - 0.88, 3.12, TRANS_CZ);
  const chapFace = new THREE.Mesh(
    new THREE.PlaneGeometry(3.68, 0.48),
    new THREE.MeshStandardMaterial({
      map: makeBrassPlaqueTex('CAPELLA RELIQUIARUM', '', 560, 88),
      roughness: 0.35, metalness: 0.68
    })
  );
  chapFace.position.set(TRANS_IN_X - 0.915, 3.12, TRANS_CZ);
  chapFace.rotation.y = -Math.PI / 2;
  inn.add(chapBack, chapFace);

  batcher.flush();

  (aura.culls || (aura.culls = [])).push({ g: inn, x: X, z: Z, r: row.cullR ?? 130 });
  const candleLighting = { owner: inn, height: Y + 5, color: 0xffc783, power: 34, range: 16 };
  zone('CATHEDRAL — NAVE', X - AISLE_IN_X, X + AISLE_IN_X, Z + TRANS_Z1, Z + FRONT_IN_Z, candleLighting);
  zone('CATHEDRAL — TRANSEPTS', X - TRANS_IN_X, X + TRANS_IN_X, Z + TRANS_Z0, Z + TRANS_Z1, candleLighting);
  zone('CATHEDRAL — HIGH ALTAR', X - AISLE_IN_X, X + AISLE_IN_X, Z - 23.4, Z + TRANS_Z0, candleLighting);
  zone('CATHEDRAL — ORGAN LOFT', X - AISLE_IN_X, X + AISLE_IN_X, Z + LOFT_Z0, Z + LOFT_Z1, candleLighting);
  mapRect(X, Z, W, D, '#2e2a2c', '#9c7c3e', true);
  reserveFootprint(X - HW - 2, X + HW + 2, Z - HD - 2, Z + HD + 3, 'landmark');
  addKeepout(X, Z, Math.max(HW, HD) + 24, 'cathedral');

  return {
    object: g,
    boxes,
    interior: inn,
    relics,
    anchors: {
      door: [X, Y, Z + HD + 1.0],
      naveCenter: [X, Y + FLOOR_TOP, Z + 7.5],
      altar: [X, Y + CHANCEL_Y, Z - 15.6],
      baptismalFont: [X - 13.0, Y + FLOOR_TOP, Z + TRANS_CZ],
      reliquary: [X + 14.8, Y + FLOOR_TOP, Z + TRANS_CZ],
      organLoft: [X - 7.5, Y + LOFT_Y, Z + 19.0]
    }
  };
}

export const CATHEDRAL_BUILDERS = {
  cathedral: buildCathedral,
  gothic_cathedral: buildCathedral
};
export default CATHEDRAL_BUILDERS;
