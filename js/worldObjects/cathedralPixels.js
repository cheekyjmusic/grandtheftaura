function hash2i(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

export function clampByte(v) {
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

function brick(opts) {
  const size = opts.size ?? 512;
  const rows = opts.rows ?? 16;
  const cols = opts.cols ?? 8;
  const mortarPx = opts.mortarPx ?? 4.5;
  const baseRgb = opts.baseRgb ?? [50, 46, 48];
  const altRgb = opts.altRgb ?? [64, 46, 44];
  const mortarRgb = opts.mortarRgb ?? [10, 10, 12];
  const variance = opts.variance ?? 0.32;
  const seed = opts.seed ?? 1348;

  const imM = new ImageData(size, size);
  const imB = new ImageData(size, size);
  const imR = new ImageData(size, size);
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

  return [imM, imB, imR];
}

function rose(scheme = 'west', size = 512, emissiveInt = 0.56) {
  const pal = GLASS_PALETTES[scheme] || GLASS_PALETTES.west;
  const imD = new ImageData(size, size);
  const imE = new ImageData(size, size);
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

  return [imD, imE];
}

function lancet(scheme = 'west', aspect = 3.0, springFrac = 0.72, seed = 1, emissiveInt = 0.54) {
  const pal = GLASS_PALETTES[scheme] || GLASS_PALETTES.west;
  const w = 256;
  const h = Math.max(384, Math.min(640, Math.round(w * aspect * 0.75)));
  const imD = new ImageData(w, h);
  const imE = new ImageData(w, h);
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

  return [imD, imE];
}

export const patterns = {
  brickDarkSet: [brick, {
    rows: 16, cols: 8, mortarPx: 4.5,
    baseRgb: [30, 29, 34], altRgb: [42, 30, 30], mortarRgb: [8, 8, 10],
    variance: 0.34, roughBase: 224, seed: 1348
  }],
  brickMainSet: [brick, {
    rows: 16, cols: 8, mortarPx: 4.5,
    baseRgb: [50, 46, 49], altRgb: [68, 46, 44], mortarRgb: [11, 10, 12],
    variance: 0.34, roughBase: 212, seed: 1412
  }],
  brickWarmSet: [brick, {
    rows: 12, cols: 6, mortarPx: 4.0,
    baseRgb: [66, 61, 60], altRgb: [78, 66, 60], mortarRgb: [16, 15, 17],
    variance: 0.26, roughBase: 198, seed: 1504
  }],
  brickTrimSet: [brick, {
    rows: 8, cols: 4, mortarPx: 3.5,
    baseRgb: [94, 88, 84], altRgb: [108, 98, 90], mortarRgb: [28, 26, 26],
    variance: 0.22, roughBase: 184, seed: 1620
  }],
  brickPlinthSet: [brick, {
    rows: 12, cols: 6, mortarPx: 5.0,
    baseRgb: [28, 30, 29], altRgb: [36, 40, 34], mortarRgb: [8, 9, 8],
    variance: 0.30, roughBase: 234, moss: true, seed: 1210
  }],
  roseWestMat: [rose, 'west',  512, 0.56],
  roseNorthMat: [rose, 'north', 512, 0.54],
  roseSouthMat: [rose, 'south', 512, 0.54],
  glassTowerL: [lancet, 'west',  3.90, 0.71, 3, 0.56],
  glassTowerR: [lancet, 'west',  3.90, 0.71, 7, 0.56],
  glassAisleA: [lancet, 'west',  2.98, 0.69, 1, 0.50],
  glassAisleB: [lancet, 'north', 2.98, 0.69, 4, 0.50],
  glassClerA: [lancet, 'south', 2.55, 0.70, 2, 0.54],
  glassClerB: [lancet, 'west',  2.55, 0.70, 5, 0.54],
  glassTransN: [lancet, 'north', 4.60, 0.72, 6, 0.54],
  glassTransS: [lancet, 'south', 4.60, 0.72, 8, 0.54],
  glassChoir: [lancet, 'apse',  5.38, 0.75, 9, 0.56],
  glassApseMain: [lancet, 'apse',  7.80, 0.76, 11, 0.64],
  glassApseSide: [lancet, 'west',  5.80, 0.75, 13, 0.56],
};

export function generatePixels(key) {
  const [paint, ...args] = patterns[key];
  return paint(...args);
}
