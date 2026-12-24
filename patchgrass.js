const fs = require('fs');
const path = require('path');

function resolveTarget(relCandidates) {
  for (const rel of relCandidates) {
    if (fs.existsSync(path.join(__dirname, rel))) return rel;
  }
  return relCandidates[0];
}

function patchFile(relPath, edits) {
  const fullPath = path.join(__dirname, relPath);
  if (!fs.existsSync(fullPath)) {
    console.error(`[ERR]  Missing file: ${relPath}`);
    return;
  }

  const raw = fs.readFileSync(fullPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  let text = raw.replace(/\r\n/g, '\n');

  for (const { name, find, replace } of edits) {
    if (text.includes(replace)) {
      console.log(`[SKIP] ${relPath}: ${name} (already applied)`);
    } else if (find instanceof RegExp ? find.test(text) : text.includes(find)) {
      text = find instanceof RegExp
        ? text.replace(find, replace)
        : text.split(find).join(replace);
      console.log(`[OK]   ${relPath}: ${name}`);
    } else {
      console.warn(`[WARN] ${relPath}: ${name} (target block not found)`);
    }
  }

  fs.writeFileSync(fullPath, text.replace(/\n/g, eol), 'utf8');
}

const enginePath = resolveTarget(['js/engine.js', 'engine.js']);
const grassPath = resolveTarget(['js/grass.js', 'grass.js']);

patchFile(enginePath, [
  {
    name: 'Brighten grass base texture and remove dark ctx.stroke scratches',
    find: `  } else if (type === 'grass') {
    const size = 256;
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const hash2 = (ix, iy, p) => {
      const x = ((ix % p) + p) % p;
      const y = ((iy % p) + p) % p;
      let s = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0;
      s = Math.imul(s ^ (s >>> 13), 1274126177) >>> 0;
      return ((s ^ (s >>> 16)) & 1023) / 1023;
    };
    const vnoise = (x, y, p) => {
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const a = hash2(x0, y0, p), b = hash2(x0 + 1, y0, p);
      const c = hash2(x0, y0 + 1, p), e = hash2(x0 + 1, y0 + 1, p);
      return (a + (b - a) * ux) + ((c - a) + (a - b - c + e) * ux) * uy;
    };

    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const n1 = vnoise(px / 64, py / 64, 4);
        const n2 = vnoise(px / 32, py / 32, 8);
        const n3 = vnoise(px / 16, py / 16, 16);
        const n4 = vnoise(px / 4, py / 4, 64);
        const m = n1 * 0.45 + n2 * 0.28 + n3 * 0.17 + n4 * 0.10;
        const dry = Math.max(0, Math.min(1, (n1 - 0.56) * 2.8));

        const idx = (py * size + px) << 2;
        d[idx]     = 68 + m * 38 + dry * 28;
        d[idx + 1] = 86 + m * 48 + dry * 10;
        d[idx + 2] = 46 + m * 22 - dry * 6;
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    let s = 0xc2b2ae35;
    const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    ctx.lineWidth = 1.2;
    for (let k = 0; k < 1400; k++) {
      const bx = rand() * size;
      const by = rand() * size;
      const len = 4 + rand() * 6;
      const lean = (rand() - 0.5) * 4;
      ctx.strokeStyle = k % 3 === 0 ? 'rgba(138,154,84,0.28)' : 'rgba(46,60,30,0.32)';
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + lean, by - len);
      ctx.stroke();
    }`,
    replace: `  } else if (type === 'grass') {
    const size = 256;
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const hash2 = (ix, iy, p) => {
      const x = ((ix % p) + p) % p;
      const y = ((iy % p) + p) % p;
      let s = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0;
      s = Math.imul(s ^ (s >>> 13), 1274126177) >>> 0;
      return ((s ^ (s >>> 16)) & 1023) / 1023;
    };
    const vnoise = (x, y, p) => {
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const a = hash2(x0, y0, p), b = hash2(x0 + 1, y0, p);
      const c = hash2(x0, y0 + 1, p), e = hash2(x0 + 1, y0 + 1, p);
      return (a + (b - a) * ux) + ((c - a) + (a - b - c + e) * ux) * uy;
    };

    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const n1 = vnoise(px / 64, py / 64, 4);
        const n2 = vnoise(px / 32, py / 32, 8);
        const n3 = vnoise(px / 16, py / 16, 16);
        const n4 = vnoise(px / 4, py / 4, 64);
        const m = n1 * 0.42 + n2 * 0.28 + n3 * 0.18 + n4 * 0.12;
        const dry = Math.max(0, Math.min(1, (n1 - 0.62) * 2.4));

        const idx = (py * size + px) << 2;
        d[idx]     = 76 + m * 36 + dry * 20;
        d[idx + 1] = 128 + m * 46 + dry * 6;
        d[idx + 2] = 58 + m * 24 - dry * 8;
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);`
  },
  {
    name: 'Lower grass bumpScale to avoid harsh dark shading on flat turf',
    find: `      redrock: 0.06,
      grass: 0.03,
      shingles: 0.05,
      wood: 0.04,`,
    replace: `      redrock: 0.06,
      grass: 0.015,
      shingles: 0.05,
      wood: 0.04,`
  }
]);

patchFile(grassPath, [
  {
    name: 'Restore TUFT_SPACING from 1.15 back to 1.5 to fix 5 FPS drop',
    find: /^const TUFT_SPACING = 1\.15;[ \t]*$/m,
    replace: 'const TUFT_SPACING = 1.5;'
  },
  {
    name: 'Reduce back-layer dome mounding for wider silhouette',
    find: `      const mound = 0.28 + 0.72 * Math.pow(edge, 0.65);`,
    replace: `      const mound = 0.56 + 0.44 * Math.pow(edge, 0.65);`
  },
  {
    name: 'Tone back-layer grass colors to natural mid-tone green',
    find: `      const h = (48 + rng() * 36) * mound;
      const lean = (rng() - 0.5) * 16;
      drawBlade(
        bx, w, h, lean,
        dry ? '#3d4022' : '#334220',
        dry ? '#5c5c2e' : '#4b612b',
        dry ? '#78753b' : '#637a37'
      );`,
    replace: `      const h = (38 + rng() * 30) * mound;
      const lean = (rng() - 0.5) * 16;
      drawBlade(
        bx, w, h, lean,
        dry ? '#303618' : '#243316',
        dry ? '#475223' : '#364d20',
        dry ? '#5c662c' : '#4a6429'
      );`
  },
  {
    name: 'Reduce mid-layer dome mounding',
    find: `      const mound = .42 + .58 * Math.pow(edge, .72) * (.78 + .22 * Math.sin(21 * u));`,
    replace: `      const mound = .62 + .38 * Math.pow(edge, .72) * (.84 + .16 * Math.sin(21 * u));`
  },
  {
    name: 'Tone mid-layer grass colors away from pale straw',
    find: `      const h = (66 + rng() * 44) * mound;
      const side = (u - 0.5) * 2.0;
      const lean = side * (10 + rng() * 18) + (rng() - 0.5) * 20;
      const warm = rng();
      drawBlade(
        bx, w, h, lean,
        dry ? '#464725' : '#394a22',
        dry ? (warm > 0.45 ? '#7a723c' : '#676933') : (warm > 0.45 ? '#657c34' : '#556e2d'),
        dry ? (warm > 0.5 ? '#9d914e' : '#898444') : (warm > 0.55 ? '#879a44' : '#73883a')
      );`,
    replace: `      const h = (52 + rng() * 38) * mound;
      const side = (u - 0.5) * 2.0;
      const lean = side * (10 + rng() * 18) + (rng() - 0.5) * 20;
      const warm = rng();
      drawBlade(
        bx, w, h, lean,
        dry ? '#383f1c' : '#2a3b18',
        dry ? (warm > 0.45 ? '#60622d' : '#535827') : (warm > 0.45 ? '#4a6426' : '#3f5721'),
        dry ? (warm > 0.5 ? '#7a7839' : '#696c32') : (warm > 0.55 ? '#657e32' : '#56702b')
      );`
  },
  {
    name: 'Reduce top-layer dome mounding',
    find: `      const mound = 0.35 + 0.65 * Math.pow(edge, 0.85);`,
    replace: `      const mound = 0.58 + 0.42 * Math.pow(edge, 0.85);`
  },
  {
    name: 'Tone top highlight blades to richer meadow green',
    find: `      const h = (82 + rng() * 40) * mound;
      const side = (u - 0.5) * 2.0;
      const lean = side * (14 + rng() * 22) + (rng() - 0.5) * 16;
      drawBlade(
        bx, w, h, lean,
        dry ? '#51512a' : '#425527',
        dry ? '#8c8346' : '#6d853a',
        dry ? '#b4a761' : '#96a654'
      );`,
    replace: `      const h = (68 + rng() * 34) * mound;
      const side = (u - 0.5) * 2.0;
      const lean = side * (14 + rng() * 22) + (rng() - 0.5) * 16;
      drawBlade(
        bx, w, h, lean,
        dry ? '#424720' : '#32441c',
        dry ? '#6f6f34' : '#526f2b',
        dry ? '#8f8845' : '#738d3c'
      );`
  },
  {
    name: 'Lower bleedTransparentPixels passes from 8 to 3 to stop startup hitch',
    find: `  bleedTransparentPixels(img, W, H, 8);`,
    replace: `  bleedTransparentPixels(img, W, H, 3);`
  },
  {
    name: 'Switch tufts from 3 planes to 2 crossed planes (-33% triangles/overdraw)',
    find: `  const planes = [
    { yaw: 0.0,               tilt: 0.22,  scaleW: 1.00, scaleH: 1.00 },
    { yaw: Math.PI / 3,       tilt: -0.20, scaleW: 0.94, scaleH: 0.92 },
    { yaw: (Math.PI * 2) / 3, tilt: 0.21,  scaleW: 0.98, scaleH: 0.96 }
  ];

  const halfW = 0.36;
  const fullH = 0.50;
  const rows = [
    { t: 0.0,  wf: 0.82 },
    { t: 0.52, wf: 0.98 },
    { t: 1.0,  wf: 1.08 }
  ];`,
    replace: `  const planes = [
    { yaw: 0.0,         tilt: 0.16,  scaleW: 1.00, scaleH: 1.00 },
    { yaw: Math.PI / 2, tilt: -0.15, scaleW: 0.96, scaleH: 0.94 }
  ];

  const halfW = 0.46;
  const fullH = 0.42;
  const rows = [
    { t: 0.0,  wf: 0.88 },
    { t: 0.52, wf: 0.98 },
    { t: 1.0,  wf: 1.05 }
  ];`
  },
  {
    name: 'Restore grass spawn density and moderate coverAt vigor',
    find: `  const patch = .5 + .5 * Math.sin(wx * .23 + Math.sin(wz * .19)) * Math.cos(wz * .17 + wx * .09);
  const density = Math.min(1, (out.cover - .12) * 1.75) * (.72 + .28 * patch);
  if (hash2D(gx, gz, 13) >= density) return false;
  out.vigor = (layer ? .78 : 1.02) * (.76 + .42 * patch) * (1 - .22 * out.slope);
  return !isBlockedByObstacle(wx, out.y, wz);`,
    replace: `  const patch = .5 + .5 * Math.sin(wx * .23 + Math.sin(wz * .19)) * Math.cos(wz * .17 + wx * .09);
  const density = Math.min(1, (out.cover - .14) * 1.65) * (.56 + .44 * patch);
  if (hash2D(gx, gz, 13) >= density) return false;
  out.vigor = (layer ? .62 : 1.0) * (.72 + .46 * patch) * (1 - .24 * out.slope);
  return !isBlockedByObstacle(wx, out.y, wz);`
  },
  {
    name: 'Bump grass shader cache key to force recompile',
    find: `  mat.customProgramCacheKey = () => 'rdr2_meadow_grass_v5';`,
    replace: `  mat.customProgramCacheKey = () => 'rdr2_meadow_grass_v6';`
  },
  {
    name: 'Adjust grass macro patch tint to richer green',
    find: `          vec3 baseTint = mix(vec3(0.95, 0.98, 0.84), vec3(0.84, 0.93, 0.74), lushPatch);
          vPatchTint = mix(baseTint, vec3(1.06, 0.98, 0.74), dryPatch);`,
    replace: `          vec3 baseTint = mix(vec3(0.86, 0.94, 0.76), vec3(0.76, 0.88, 0.66), lushPatch);
          vPatchTint = mix(baseTint, vec3(0.96, 0.92, 0.68), dryPatch);`
  },
  {
    name: 'Balance rootAO, tipWarm, and far meadow turf color',
    find: `      float rootAO = mix(0.66, 1.04, smoothstep(0.0, 0.72, h));
      vec3 tipWarm = mix(vec3(0.94, 0.95, 0.90), vec3(1.06, 1.02, 0.86), smoothstep(0.38, 1.0, h));
      diffuseColor.rgb *= vPatchTint * tipWarm * rootAO;
      if (vFarT > 0.01) {
        vec3 meadowTurfLinear = vec3(0.11, 0.145, 0.055);
        diffuseColor.rgb = mix(diffuseColor.rgb, meadowTurfLinear, vFarT * 0.22);`,
    replace: `      float rootAO = mix(0.55, 0.98, smoothstep(0.0, 0.75, h));
      vec3 tipWarm = mix(vec3(0.90, 0.94, 0.84), vec3(1.02, 1.00, 0.82), smoothstep(0.42, 1.0, h));
      diffuseColor.rgb *= vPatchTint * tipWarm * rootAO;
      if (vFarT > 0.01) {
        vec3 meadowTurfLinear = vec3(0.065, 0.105, 0.032);
        diffuseColor.rgb = mix(diffuseColor.rgb, meadowTurfLinear, vFarT * 0.20);`
  },
  {
    name: 'Restore balanced tuft height and width scale',
    find: `      const heightScale = (.76 + rHeight * .56) * _sampleOut.vigor, widthScale = .72 + rSize * .36, yaw = rYaw * Math.PI * 2;
      const wy = _sampleOut.y - (0.01 + _sampleOut.slope * 0.03);`,
    replace: `      const heightScale = (.66 + rHeight * .54) * _sampleOut.vigor, widthScale = .82 + rSize * .38, yaw = rYaw * Math.PI * 2;
      const wy = _sampleOut.y - (0.01 + _sampleOut.slope * 0.03);`
  },
  {
    name: 'Disable receiveShadow on grass tufts to cut GPU cost and muddy shading',
    find: `  mesh.frustumCulled = true; mesh.castShadow = false; mesh.receiveShadow = true;`,
    replace: `  mesh.frustumCulled = true; mesh.castShadow = false; mesh.receiveShadow = false;`
  }
]);

console.log('PATCH COMPLETE');