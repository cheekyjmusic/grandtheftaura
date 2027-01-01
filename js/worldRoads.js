import { resetStops } from './junctions.js';
import { addStreet, clearStreets } from './streetMap.js';
import { simplifyRoadGrid } from './terrainLod.js';
import { addMaterialEffect } from './gpu.js';
import { drains, pavement as roadSurface } from './gpuWorld/surfaces.js';
import { plankMaterial } from './worldObjects/planks.js';
import { addStopSigns, pavementWear } from './roadDetails.js';
import { buildCityStreets } from './cityStreets.js';
import { montWalks } from './montWalks.js';
import { clearWalks } from './cityStreetPlan.js';
import { coverRect, coverRoad, indexRoad, resetRoadIndex, roadAt } from './groundCover.js';
import { loadTexture, syncBrightnessBump } from './assets.js';
import { weatherUniforms, applyWetnessShader } from './weather.js';
import * as THREE from 'three';
import {
  I88, riverX, ahRy, ahRz, aviationBeacons, mapShapes, roadC, terrainH
} from './state.js';
import { makeMat, worldRoot } from './engine.js';
import {
  UNIT_BOX, addRamp, addSolidBox, dist2, geo, groundMat, inst, makeBox,
  reserveFootprint, rngFor, signBoxMaterials
} from './worldkit.js';
import { addKeepout, addKeepoutPath } from './worldObjects/keepouts.js';
import { loopNormals, ribbonGeometry, worldGround } from './worldTerrain.js';
import { FROST, frostCreekX, mountainSites, sunnyvaleCrossings } from './worldPlan.js';

const matCache = new Map();
const ownedMats = [];
function cached(key, make) {
  let m = matCache.get(key);
  if (!m) { m = make(); m.userData.shared = true; matCache.set(key, m); ownedMats.push(m); }
  return m;
}
// Project in metres so long runs, junctions and curved strips share the same grain.
function pavement(kind, hex) {
  return cached(kind + hex, () => {
    const stripe = kind === 'stripe';
    const mat = new THREE.MeshStandardMaterial({
      color: hex, roughness: stripe ? 0.62 : 0.87, metalness: 0,
      map: loadTexture('assets/textures/' + (kind === 'deck' ? 'concrete' : 'road') + '.png'),
      polygonOffset: stripe, polygonOffsetFactor: stripe ? -1 : 0,
      polygonOffsetUnits: stripe ? -1 : 0
    });
    mat.userData.authoredPBR = true;
    if (kind === 'road') mat.color.lerp(new THREE.Color(0xffffff), 0.34);
    if (mat.map) mat.map.anisotropy = Math.max(mat.map.anisotropy, 4);
    applyWetnessShader(mat, kind === 'deck' ? 'concrete' : 'asphalt');
    addMaterialEffect(mat, node => roadSurface(node, stripe, stripe ? null : pavementWear()), 'pavement:' + kind);
    const wet = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    mat.customProgramCacheKey = () => key() + '|pavement-' + kind;
    mat.onBeforeCompile = (shader, renderer) => {
      wet(shader, renderer);
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
        #ifdef USE_MAP
          vMapUv = vWetWorldPos.xz / ${stripe ? 'vec2(2.4,1.8)' : 'vec2(6.0,4.5)'};
          #ifdef USE_BUMPMAP
            vBumpMapUv = vMapUv;
          #endif
        #endif
        #include <project_vertex>`);
      if (!stripe) {
        shader.uniforms.uPavementWear = {value:pavementWear()};
        shader.fragmentShader = 'uniform sampler2D uPavementWear;\n' + shader.fragmentShader.replace('#include <map_fragment>',`
          #include <map_fragment>
          vec2 asphaltUV = mat2(.93,.37,-.37,.93) * vWetWorldPos.xz / 14.7;
          vec4 wear = texture2D(uPavementWear, asphaltUV);
          float wearFade = 1. - smoothstep(12., 58., length(vViewPosition));
          float fracture = wear.r * wearFade;
          diffuseColor.rgb *= 1. - .67 * fracture + (wear.a - .5) * .48;
        `).replace('#include <roughnessmap_fragment>', `
          #include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + .12 * fracture + .22 * (.5 - wear.a), .35, 1.);
        `).replace('#include <normal_fragment_maps>', `
          #ifdef USE_BUMPMAP
            // Recess the same cracks that darken the pavement, before puddle ripples.
            vec2 crackSlope = vec2(dFdx(fracture), dFdy(fracture));
            normal = perturbNormalArb(-vViewPosition, normal, dHdxy_fwd() - 0.85 * crackSlope, faceDirection);
          #else
            #include <normal_fragment_maps>
            #ifdef USE_NORMALMAP_TANGENTSPACE
              vec2 slope = mat2(.93,-.37,.37,.93) * (wear.gb * 2. - 1.);
              normal = normalize(normal + (tbn[0] * slope.x + tbn[1] * slope.y) * wearFade * .65);
            #endif
          #endif
        `);
      }
      if (stripe) shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #ifdef USE_MAP
          float aggregate = texture2D(map, vMapUv).g;
          if (aggregate < 0.09) discard;
          diffuseColor.rgb *= 0.48 + 0.52 * smoothstep(0.12, 0.53, aggregate);
        #endif`);
    };
    syncBrightnessBump(mat);
    return mat;
  });
}
const asphalt = (hex = 0x313946) => pavement('road', hex);
const concrete = (rx, ry, hex = 0xd1d5db) => cached(`co|${hex}|${rx}|${ry}`,
  () => makeMat(hex, { texType: 'concrete', repeatX: rx, repeatY: ry, roughness: 0.88 }));
const paint = (hex) => cached(`pt|${hex}`, () => new THREE.MeshBasicMaterial({ color: hex }));

const stripeMat = hex => pavement('stripe', hex);
const yellowLineMat = () => stripeMat(0xf1bd39);
const whiteLineMat = () => stripeMat(0xe8e6da);

const steelMat = () => cached('steel',
  () => makeMat(0xe2e8f0, { texType: 'brushedsteel', metalness: 0.92, roughness: 0.18, flatShading: false }));
const railMat = () => cached('rail',
  () => makeMat(0xcbd5e1, { texType: 'brushedsteel', metalness: 0.85, roughness: 0.3, flatShading: false }));
const woodMat = (rx = 4, ry = 2, hex = 0x78350f) => cached(`wd|${hex}|${rx}|${ry}`,
  () => makeMat(hex, { texType: 'wood', repeatX: rx, repeatY: ry }));
const stoneMat = (rx = 5, ry = 2) => cached(`st|${rx}|${ry}`,
  () => makeMat(0x9aa0a6, { texType: 'cobblestone', repeatX: rx, repeatY: ry, roughness: 0.9 }));

function surfaceMat(row, w, d) {
  const s = row.surface || 'asphalt';
  const hex = row.color;
  if (s === 'asphalt') return asphalt(hex);
  const rep = row.repeat || [Math.max(1, Math.round(w / 3)), Math.max(1, Math.round(d / 3))];
  return groundMat(s, {
    color: hex ?? 0xffffff, repeatX: rep[0], repeatY: rep[1], roughness: row.roughness ?? 0.9
  });
}

const P = (row) => row.parent || worldRoot;
const num = (v, f) => (Number.isFinite(v) ? v : f);

const heightRefs = new Map();
export function defineHeightRef(name, fn) { heightRefs.set(name, fn); }
export function clearHeightRefs() { heightRefs.clear(); }
function resolveY(spec, x, z, fallback = 0.18) {
  if (Number.isFinite(spec)) return spec;
  if (spec === 'terrain') return terrainH(x, z) + 0.1;
  const fn = heightRefs.get(spec);
  if (fn) { const v = fn(); if (Number.isFinite(v)) return v; }
  return fallback;
}

function dashLine({ axis = 'z', from, to, step = 6, y = 0.05, at = 0, color = 0xfacc15,
                    len = 2.5, wide = 0.26, thick = 0.006, skip = null, useTexture = true }) {
  const m = useTexture && color === 0xfacc15 ? yellowLineMat() : (useTexture && color === 0xf8fafc ? whiteLineMat() : stripeMat(color));
  for (let t = from; t <= to + 1e-6; t += step) {
    if (skip && t > skip[0] - 2 && t < skip[1] + 2) continue;
    if (axis === 'z') inst(UNIT_BOX, m, at, y, t, wide, thick, len);
    else inst(UNIT_BOX, m, t, y, at, len, thick, wide);
  }
}
function zebraCross(z, cx, halfW, y, color = 0xf8fafc) {
  const m = color === 0xf8fafc ? whiteLineMat() : stripeMat(color);
  for (let s = -halfW + 1; s <= halfW - 1; s += 2) inst(UNIT_BOX, m, cx + s, y, z, 1.2, 0.006, 5.0);
}
function mapRect(x, z, w, d, color = '#334155', border = '#475569') {
  mapShapes.push({ x, z, w, d, color, border, enterable: false });
}
function reserve(x, z, w, d, pad = 1) {
  reserveFootprint(x - w / 2 - pad, x + w / 2 + pad, z - d / 2 - pad, z + d / 2 + pad, 'road');
}

export function buildGantry(parent, x, z, y, halfW, text, bg = '#065f46', fg = '#f8fafc', w = 15) {
  const sm = steelMat();
  for (const s of [-1, 1]) makeBox(parent, 0.45, 7.4, 0.45, x + s * (halfW + 0.7), y + 3.7, z, sm, { cast: true });
  makeBox(parent, halfW * 2 + 2.4, 0.4, 0.4, x, y + 7.2, z, sm, { cast: true });
  return makeBox(parent, w, 1.5, 0.22, x, y + 6.4, z - 0.3,
    signBoxMaterials(text, bg, fg), { name: `Gantry: ${text}` });
}

// A single draw per district. Animate only the grate and the adjacent wet gutter.
function trenchDrains(group, positions) {
  if (!positions.length) return;
  const mat = cached('trench', () => {
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff });
    m.customProgramCacheKey = () => 'trench-v1';
    addMaterialEffect(m, node => drains(node, weatherUniforms), 'drain');
    m.onBeforeCompile = shader => {
      shader.uniforms.flowTime = weatherUniforms.uTime;
      shader.uniforms.rain = weatherUniforms.uRainIntensity;
      shader.vertexShader = 'varying vec2 drainUV;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\n drainUV = uv;');
      shader.fragmentShader = 'varying vec2 drainUV; uniform float flowTime, rain;\n' +
        shader.fragmentShader.replace('#include <color_fragment>', `
          vec2 p = abs(drainUV - 0.5);
          float grate = step(p.y, 0.23);
          float rim = step(0.42, p.x) + step(0.215, p.y);
          float bar = smoothstep(0.27, 0.36, abs(fract(drainUV.y * 38.0) - 0.5));
          float iron = max(bar, clamp(rim, 0.0, 1.0));
          vec3 base = mix(vec3(0.095), vec3(0.008 + 0.063 * iron), grate);
          if (rain > 0.001) {
            float phase = p.y * 64.0 + flowTime * 5.0 + sin(p.x * 37.0);
            float glint = pow(0.5 + 0.5 * sin(phase), 5.0);
            float flow = (1.0 - smoothstep(0.32, 0.5, p.x)) * (1.0 - grate * iron);
            base = mix(base, vec3(0.036,0.069,0.089) + glint * 0.17, rain * flow);
          }
          diffuseColor.rgb = base;`);
    };
    return m;
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.43, 3.8).rotateX(-Math.PI/2), mat, positions.length);
  const matrix = new THREE.Matrix4();
  positions.forEach(([x,y,z,ns],i) => mesh.setMatrixAt(i, matrix.makeRotationY(ns ? 0 : Math.PI/2).setPosition(x,y,z)));
  group.add(mesh);
}

// Crossarms and ceramic insulators share the pole batch. Span sag is baked once.
function distributionLine(group, points, ns, ground) {
  if (points.length < 2) return;
  const poles = new THREE.InstancedMesh(UNIT_BOX, cached('utility', () =>
    makeMat(0xffffff, { roughness: 0.84 })), points.length * 5);
  const matrix = new THREE.Matrix4(), color = new THREE.Color(), wire = [];
  let index = 0;
  const elevation = typeof ground === 'function' ? ground : () => ground;
  function part(x,y,z,w,h,d,tint) {
    poles.setMatrixAt(index, matrix.makeScale(w,h,d).setPosition(x,elevation(x,z)+y,z));
    poles.setColorAt(index++, color.setHex(tint));
  }
  for (let i = 0; i < points.length; i++) {
    const [x,z] = points[i];
    part(x,4.6,z,0.21,9.2,0.21,0x80624a);
    part(x,9.08,z,ns ? 2.5 : 0.15,0.16,ns ? 0.15 : 2.5,0x584337);
    for (const offset of [-1,0,1]) {
      const dx = ns ? offset : 0, dz = ns ? 0 : offset;
      part(x+dx,9.28,z+dz,0.12,0.26,0.12,0x9ea8a4);
      if (!i) continue;
      const [ax,az] = points[i-1];
      const sag = Math.hypot(x-ax,z-az) * 0.022;
      for (let j = 0; j < 8; j++) {
        for (let k = j; k <= j+1; k++) {
          const t = k / 8;
          wire.push(ax + (x-ax)*t + dx, elevation(ax,az)*(1-t) + elevation(x,z)*t + 9.41 - 4*sag*t*(1-t), az + (z-az)*t + dz);
        }
      }
    }
  }
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
  group.add(poles, new THREE.LineSegments(lines, cached('wire', () => new THREE.LineBasicMaterial({color:0x242629}))));
}

export function buildRoadGrid(row) {
  const drains = [], paintTransforms = [];
  const dashColor = row.dash?.color ?? 0xfacc15;
  const parent = P(row);
  const g = new THREE.Group();
  g.userData.studioName = row.name || row.id || 'Road grid';
  parent.add(g);

  const boxes = [];
  const top = num(row.top, 0.08), thick = num(row.thick, 0.08);
  const graded = row.graded || /^rd\/(sv_grid|eg_grid|la_west|la_nsub[12]|jx_north)$/.test(row.id);
  const height = graded ? (x,z) => worldGround(x,z) + .085 : () => top;
  const cross = row.cross;
  const solid = row.solid !== false;

  const run = (a, other, isNS) => {
    if (!a) return;
    const w = isNS ? a.w : a.d, d = isNS ? a.d : a.w;
    const mat = surfaceMat({ ...row, surface: row.surface || 'asphalt' }, w, d);
    for (const c of a.at) {
      const gaps = a.gaps?.filter(gap => gap.x === c);
      if (gaps?.length) {
        let start = a.c - a.d/2;
        const segment = end => {
          if (end > start) run({...a,at:[c],gaps:null,c:(start+end)/2,d:end-start},other,isNS);
        };
        for (const gap of gaps.sort((a,b) => a.from-b.from)) {
          segment(gap.from);
          start = gap.to;
        }
        segment(a.c + a.d/2);
        continue;
      }
      const x = isNS ? c : a.c, z = isNS ? a.c : c;
      coverRect(x,z,w,d,top);
      if (graded) {
        const plane = new THREE.PlaneGeometry(w,d,Math.ceil(w/1.2),Math.ceil(d/1.2));
        plane.rotateX(-Math.PI/2);
        const p = plane.attributes.position;
        for(let i=0;i<p.count;i++) p.setY(i,height(x+p.getX(i),z+p.getZ(i)) + (isNS ? 0 : .002));
        plane.computeVertexNormals();
        simplifyRoadGrid(plane,isNS);
        const mesh = new THREE.Mesh(plane,mat);
        // A sphere around a long street overlaps most of the city.
        plane.computeBoundingBox();
        mesh._batchBox = plane.boundingBox;
        mesh._memberRadius = Infinity;
        mesh.position.set(x,0,z);
        mesh.receiveShadow = true;
        g.add(mesh);
      } else makeBox(g, w, thick, d, x, top - thick / 2, z, mat, { recv: true });
      if (solid) boxes.push(addSolidBox(x - w / 2, x + w / 2, top - thick, top, z - d / 2, z + d / 2, row.tag || 'road_surface', true));
      reserve(x, z, w, d);
      addKeepout(x, z, Math.max(w, d) * 0.5 + 1, 'road');
      if (row.map) mapRect(x, z, w, d, row.map[0], row.map[1]);
      const utility = [];
      const verge = c + a.w / 2 + 0.72;
      for (let p = a.c - a.d / 2 + 18; p < a.c + a.d / 2 - 6; p += 24) {
        if (other?.at.some(o => Math.abs(p-o) < other.w / 2 + (row.walks ? 6.6 : 3))) continue;
        const side = drains.length % 2 ? 1 : -1;
        const edge = c + side * (a.w / 2 - 0.38);
        drains.push(isNS ? [edge,height(edge,p)+0.009,p,true] : [p,height(p,edge)+0.009,edge,false]);
        if (!row.boulevard && isNS && a.at.indexOf(c) % 2 === 0) {
          if (row.walks?.some(w => w.alongZ && w.center===c && w.side===1 && Math.abs(w.tree-p)<1.8)) continue;
          if (!roadAt(verge,p,.2)) utility.push([verge,p]);
        }
      }
      distributionLine(g, utility, true, height);
      const dash = row.dash ?? { span: a.d / 2 - 4, step: 8 };
      if (dash && !row.walks) {
        for (let t = -dash.span; t <= dash.span; t += dash.step) {
          const p = a.c + t;
          if(row.id==='rd/eg_grid' && isNS && c===380 && Math.abs(p+432)<7) continue;
          if (other && other.at.some((o) => Math.abs(p - o) < other.w / 2 + 1.5)) continue;
          for (const offset of row.boulevard && a.w >= 24 ? [-6.8, 6.8] : [0]) {
            const mx = isNS ? c + offset : p, mz = isNS ? p : c + offset;
            const dx = isNS ? 0 : 1, dz = isNS ? 1 : 0;
            const tilt = Math.atan2(height(mx-dx,mz-dz)-height(mx+dx,mz+dz),2);
            const stripe = new THREE.Matrix4().makeRotationY(isNS ? 0 : Math.PI/2);
            stripe.multiply(new THREE.Matrix4().makeRotationX(tilt));
            paintTransforms.push(stripe.setPosition(mx,height(mx,mz)+.014,mz));
          }
        }
      }
    }
  };
  run(row.ns, row.ew, true);
  run(row.ew, row.ns, false);
  if (row.id==='rd/eg_grid') {
    // Flared apron across the west shoulder, aligned to the concrete lot.
    const apron=new THREE.PlaneGeometry(1,1,3,12).rotateX(-Math.PI/2);
    const pos=apron.attributes.position;
    for(let i=0;i<pos.count;i++) {
      const t=pos.getX(i)+.5, x=373+2*t, z=-432+pos.getZ(i)*(9+5*t*t);
      pos.setXYZ(i,x,THREE.MathUtils.lerp(3.266,height(x,z)+.012,t),z);
    }
    apron.computeVertexNormals();
    const shoulder=new THREE.Mesh(apron,new THREE.MeshStandardMaterial({color:0x878787,roughness:.92}));
    shoulder.receiveShadow=true;
    g.add(shoulder);
  }
  trenchDrains(g, drains);
  if (row.walks) {
    buildCityStreets(g,row,height,{
      white:whiteLineMat(), gold:yellowLineMat(),
      concrete:cached('sidewalk-panels', () => {
        const mat = makeMat(0xffffff,{texType:'concrete', roughness:.89, repeatX:.5, repeatY:.5});
        mat.vertexColors = true;
        return mat;
      }),
      tactile:cached('curb-warnings', () => makeMat(0xffbb37,{texType:'tactile',repeatX:2,repeatY:2}))
    });
  }
  addStopSigns(g,row,height);
  if (paintTransforms.length) {
    const dashGeo = new THREE.PlaneGeometry(0.18, 2.5).rotateX(-Math.PI/2);
    const dashMat = row.boulevard ? whiteLineMat() : dashColor === 0xfacc15 ? yellowLineMat() : stripeMat(dashColor);
    const marks = new THREE.InstancedMesh(dashGeo, dashMat, paintTransforms.length);
    paintTransforms.forEach((matrix,i) => marks.setMatrixAt(i,matrix));
    marks.receiveShadow = true;
    g.add(marks);
  }

  if (cross && row.ns && row.ew) {
    const useTex = cross.useTexture !== false && (cross.color ?? 0xf1f5f9) === 0xf8fafc;
    const cm = useTex ? whiteLineMat() : stripeMat(cross.color ?? 0xf1f5f9);
    for (const ix of row.ns.at) for (const iz of row.ew.at) {
      for (let s = -4; s <= 4; s += 2) {
        inst(UNIT_BOX, cm, ix + s, top + 0.006, iz - cross.off, 0.85, 0.006, 2.1);
        inst(UNIT_BOX, cm, ix + s, top + 0.006, iz + cross.off, 0.85, 0.006, 2.1);
        inst(UNIT_BOX, cm, ix - cross.off, top + 0.006, iz + s, 2.1, 0.006, 0.85);
        inst(UNIT_BOX, cm, ix + cross.off, top + 0.006, iz + s, 2.1, 0.006, 0.85);
      }
    }
  }
  return { object: g, boxes };
}

export function buildRoadRun(row) {
  const parent = P(row);
  const [x, z] = row.at;
  const w = row.w, d = row.d;
  const top = num(row.top, 0.18);
  coverRect(x,z,w,d,top);
  const thick = num(row.thick, Math.min(0.12, top));
  const mat = surfaceMat(row, w, d);
  const g = new THREE.Group();
  g.userData.studioName = row.name || row.id || 'Road';
  parent.add(g);

  const boxes = [];
  const z0 = z - d / 2, z1 = z + d / 2;
  const spans = row.gap ? [[z0, row.gap[0]], [row.gap[1], z1]] : [[z0, z1]];
  for (const [a, b] of spans) {
    if (b - a < 0.5) continue;
    makeBox(g, w, thick, b - a, x, top - thick / 2, (a + b) / 2, mat, { recv: true });
    if (row.solid !== false) {
      boxes.push(addSolidBox(x - w / 2, x + w / 2, top - thick, top, a, b, row.tag || 'road_surface', true));
    }
  }
  if (row.id === 'rd/desert_hwy') {
    const poles = [];
    for (let px = I88.x + 26; px < x + w/2; px += 36) {
      if (!roadAt(px,z+d/2+1.2,.2))
        poles.push([px,z + d/2 + 1.2]);
    }
    distributionLine(g, poles, false, top);
  }
  if (row.reserve !== false) reserve(x, z, w, d);
  addKeepout(x, z, Math.max(w, d) * 0.5 + 1, 'road');
  if (row.map !== false) mapRect(x, z, w, d, row.map?.[0] || '#334155', row.map?.[1] || '#475569');

  if (row.dash) {
    dashLine({
      axis: row.dash.axis || (d >= w ? 'z' : 'x'),
      from: row.dash.from ?? (d >= w ? z0 + 6 : x - w / 2 + 6),
      to: row.dash.to ?? (d >= w ? z1 - 6 : x + w / 2 - 6),
      step: row.dash.step ?? 6, y: top + 0.005,
      at: (row.dash.axis ?? (d >= w ? 'z' : 'x')) === 'x' ? z : x,
      len: row.dash.len ?? 2.5, wide: Math.min(row.dash.wide ?? 0.18, 0.2),
      color: row.dash.color ?? 0xfacc15, skip: row.gap,
      useTexture: row.dash.useTexture !== false
    });
  }
  for (const zz of row.zebra || []) zebraCross(zz, x, w / 2, top + 0.01);
  if (row.bulb) {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(row.bulb.r, row.bulb.r, thick, 32), mat);
    cyl.position.set(x, top - thick / 2, z + d / 2 - 1.0);
    cyl.receiveShadow = true;
    g.add(cyl);
    if (row.solid !== false) boxes.push(addSolidBox(x - row.bulb.r, x + row.bulb.r, top - thick, top,
      z + d / 2 - 1.0 - row.bulb.r, z + d / 2 - 1.0 + row.bulb.r, row.tag || 'road_surface', true));
    addKeepout(x, z + d / 2 - 1.0, row.bulb.r + 1, 'culdesac');
  }
  return { object: g, boxes };
}

let lastLoop = null;
export function loopNearest(x, z) {
  if (!lastLoop) return { x, y: terrainH(x, z), z };
  let best = null, bd = Infinity;
  for (const p of lastLoop.pts) {
    const dd = dist2(p.x, p.z, x, z);
    if (dd < bd) { bd = dd; best = p; }
  }
  return best || { x, y: terrainH(x, z), z };
}
function resolvePt(spec) {
  if (Array.isArray(spec)) return new THREE.Vector3(spec[0], terrainH(spec[0], spec[1]), spec[1]);
  const m = /^loopNearest:([-\d.]+),([-\d.]+)$/.exec(String(spec || ''));
  if (m) { const p = loopNearest(Number(m[1]), Number(m[2])); return new THREE.Vector3(p.x, p.y, p.z); }
  return new THREE.Vector3(0, 0, 0);
}
function ribbonMesh(parent, pts, halfW, dy, mat, name, opts = {}) {
  const geometry = ribbonGeometry(pts,halfW,p=>p.y+dy,opts);
  if (opts.drape) {
    const p = geometry.attributes.position;
    for(let i=0;i<p.count;i++) p.setY(i,worldGround(p.getX(i),p.getZ(i))+dy);
    geometry.computeVertexNormals();
  }
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.receiveShadow = true;
  mesh.userData.studioName = name;
  parent.add(mesh);
  return mesh;
}

function ribbonPoints(row, indexing = false) {
  let pts;
  if (row.path === 'mountain') {
    pts = [];
    for (let z = row.to; z <= row.from; z += row.step) {
      const x = roadC(z);
      pts.push(new THREE.Vector3(x, terrainH(x, z), z));
    }
  } else if (row.path === 'hills') {
    pts = [];
    const from = num(row.from, -196), to = num(row.to, -470), step = num(row.step, 3);
    for (let x = from; x >= to; x -= step) pts.push(new THREE.Vector3(x, terrainH(x,ahRz(x)), ahRz(x)));
  } else {
    const raw = (row.pts || []).map(resolvePt);
    if (row.samples && raw.length === 2) {
      pts = Array.from({ length: row.samples + 1 }, (_, i) => {
        const point = raw[0].clone().lerp(raw[1], i / row.samples);
        if (!indexing) point.y = terrainH(point.x, point.z);
        return point;
      });
    } else if (row.samples && raw.length > 2) {
      const curve = new THREE.CatmullRomCurve3(raw, false, 'catmullrom', 0.5);
      pts = curve.getSpacedPoints(row.samples);
      if (!indexing) for (const p of pts) p.y = terrainH(p.x, p.z);
    } else pts = raw;
  }
  return pts;
}

function loopPoints(row) {
  const N = num(row.samples, 420);
  const curve = new THREE.CatmullRomCurve3(
    (row.pts || []).map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'catmullrom', 0.5);
  const pts = curve.getSpacedPoints(N);
  for (const p of pts) p.y = terrainH(p.x, p.z);
  return pts;
}

export function creekStation(pts) {
  let best, nearest = Infinity;
  for (const p of pts) {
    if (p.z < 270 + FROST.dz || p.z > 316 + FROST.dz) continue;
    const d = Math.abs(p.x - frostCreekX(p.z));
    if (d < nearest) { nearest = d; best = p; }
  }
  return best;
}

// Build before any district or terrain clutter, including roads drawn later.
export function indexRoadNetwork(rows, placements = []) {
  resetRoadIndex();
  clearStreets();
  const loop = rows.find(r => r.prefab === 'road_loop');
  lastLoop = loop ? { pts: loopPoints(loop) } : null;
  const extra = placements.filter(r => r.prefab === 'road_run' || r.prefab === 'runway');
  for (const row of [...rows, ...extra]) {
    const rect = (x,z,w,d,yaw) => indexRoad(x,z,w,d,yaw,row.id);
    switch (row.prefab) {
      case 'road_grid':
        for (const axis of [row.ns,row.ew]) {
          if (!axis) continue;
          for (const [i, c] of axis.at.entries()) {
            let start = axis.c-axis.d/2;
            const gaps = (axis.gaps || []).filter(g=>g.x===c).sort((a,b)=>a.from-b.from);
            for (const gap of [...gaps,{from:axis.c+axis.d/2}]) {
              const mid = (start+gap.from)/2, length = gap.from-start;
              if (length>0) {
                if (axis===row.ns) rect(c,mid,axis.w,length);
                else rect(mid,c,length,axis.w);
                const points = axis === row.ns ? [[c,start],[c,gap.from]] : [[start,c],[gap.from,c]];
                addStreet(axis.names?.[i] ?? row.name, points, axis.w, row);
              }
              start = gap.to;
            }
          }
        }
        break;
      case 'road_loop':
      case 'road_ribbon': {
        const pts = row===loop ? lastLoop.pts : ribbonPoints(row, true);
        addStreet(row.streetName ?? row.name, pts.map(p => [p.x,p.z]), 2*row.halfW, row);
        for (let i=1;i<pts.length;i++) {
          const a=pts[i-1], b=pts[i], dx=b.x-a.x, dz=b.z-a.z;
          rect((a.x+b.x)/2,(a.z+b.z)/2,2*row.halfW,Math.hypot(dx,dz)+.5,Math.atan2(dx,dz));
        }
        if (row.bulb) rect(pts.at(-1).x,pts.at(-1).z,2*row.bulb.r,2*row.bulb.r);
        break;
      }
      case 'freeway_i88':
        rect(I88.x,(I88.southEnd+I88.northEnd)/2,2*I88.halfW,I88.northEnd-I88.southEnd);
        addStreet(row.name, [[I88.x,I88.southEnd],[I88.x,I88.northEnd]], 2*I88.halfW, row);
        break;
      case 'ramp_driveable': {
        const [a,b,c,d] = row.bounds;
        rect((a+b)/2,(c+d)/2,b-a,d-c);
        addStreet(row.name, [[(a+b)/2,c],[(a+b)/2,d]], b-a, row);
        break;
      }
      case 'bridge_river': {
        const frost = row.at[1] === 'loopCross';
        const z = frost ? creekStation(lastLoop.pts).z : row.at[1];
        const x = frost ? frostCreekX(z) : riverX(z);
        const span = row.span+(row.approachRamps?6.4:0);
        rect(x,z,span,row.deckW);
        addStreet(row.name, [[x-span/2,z],[x+span/2,z]], row.deckW, row);
        break;
      }
      case 'runway':
      case 'road_run':
      case 'bridge_deck':
        rect(row.at[0],row.at[1],row.w,row.d);
        if (row.prefab !== 'runway') {
          const [x,z] = row.at;
          const points = row.d > row.w ? [[x,z-row.d/2],[x,z+row.d/2]] : [[x-row.w/2,z],[x+row.w/2,z]];
          addStreet(row.name, points, Math.min(row.w,row.d), row);
        }
        if (row.bulb) rect(row.at[0],row.at[1]+row.d/2-1,2*row.bulb.r,2*row.bulb.r);
    }
  }
}

function mountainRails(row, pts, boxes) {
  const metal = railMat(), reflector = paint(0xffba42);
  const rotation = new THREE.Euler();
  for (const side of [-1,1]) {
    let prev, postDistance = 0;
    for (let i=1; i<pts.length-1; i++) {
      const a=pts[i-1], b=pts[i+1], p=pts[i];
      const offset=side*(row.halfW+.38)/Math.hypot(b.x-a.x,b.z-a.z);
      const x=p.x+(b.z-a.z)*offset, z=p.z-(b.x-a.x)*offset;
      // Leave both ends and driveways open, even on oblique approaches.
      if (roadAt(x,z,2,row.id) || mountainSites.some(site =>
          Math.sign(site.x-roadC(site.z))===side && Math.abs(z-site.z)<(site.gas?11:5))) {
        prev=null;
        continue;
      }
      const y=worldGround(x,z)+row.dy;
      if (prev) {
        const dx=x-prev.x, dy=y-prev.y, dz=z-prev.z;
        const length=Math.hypot(dx,dy,dz);
        rotation.set(-Math.atan2(dy,Math.hypot(dx,dz)),Math.atan2(dx,dz),0,'YXZ').reorder('XYZ');
        inst(UNIT_BOX,metal,(x+prev.x)/2,(y+prev.y)/2+.73,(z+prev.z)/2,
          .15,.36,length+.05,rotation.x,rotation.y,rotation.z);
        // Short colliders follow the bend without cutting across the lane.
        const n=Math.ceil(length/1.25);
        for (let j=0;j<n;j++) {
          const t=(j+.5)/n, cx=prev.x+dx*t, cy=prev.y+dy*t, cz=prev.z+dz*t;
          const hw=.1+Math.abs(dx)/(2*n), hd=.1+Math.abs(dz)/(2*n);
          boxes.push(addSolidBox(cx-hw,cx+hw,cy-.12,cy+1,cz-hd,cz+hd,'guardrail',true));
        }
        postDistance+=length;
      }
      if (!prev || postDistance>=4) {
        inst(UNIT_BOX,metal,x,y+.39,z,.14,1.12,.14);
        inst(UNIT_BOX,reflector,x,y+.97,z,.17,.1,.17);
        postDistance=0;
      }
      prev={x,y,z};
    }
  }
}

export function buildRoadRibbon(row) {
  const parent = P(row);
  const g = new THREE.Group();
  g.userData.studioName = row.name || row.id || 'Road ribbon';
  parent.add(g);
  const boxes = [];
  const dy = num(row.dy, 0.12), halfW = num(row.halfW, 4.8);

  if (row.path === 'westside') {
    const [za, zb] = row.z || [-94, 94];
    const gap = num(row.gap, 28), off = num(row.floorOffset, 9);
    const mat = surfaceMat({ ...row, surface: row.surface || 'asphalt' }, halfW * 2, 100);
    for (const x of row.at || []) {
      const floor = ahRy(x) + off, roadZ = ahRz(x);
      for (const [a, b] of [[za, roadZ - gap], [roadZ + gap, zb]]) {
        if (b - a < 8) continue;
        makeBox(g, halfW * 2, 0.12, b - a, x, floor + 0.04, (a + b) / 2, mat, { recv: true });
        boxes.push(addSolidBox(x - halfW, x + halfW, floor - 0.02, floor + 0.1, a, b, 'westcity_road', true));
        coverRect(x, (a + b) / 2, halfW * 2, b - a, floor + .1);
        reserve(x, (a + b) / 2, halfW * 2, b - a);
        addKeepout(x, (a + b) / 2, Math.max(halfW, (b - a) / 2) + 2, 'road');
        dashLine({ axis: 'z', from: a + 3, to: b - 1, step: row.dash?.step ?? 8,
          y: floor + (row.dash?.y ?? 0.112), at: x, color: row.center ?? 0xf5c84c, len: 2.4, wide: 0.16, thick: 0.025 });
      }
    }
    return { object: g, boxes };
  }

  const pts = ribbonPoints(row);
  if (pts.length < 2) return { object: g, boxes };

  const mat = surfaceMat({ ...row, surface: row.surface || 'asphalt' }, halfW * 2, 40);
  const mountain = row.path === 'mountain' || row.highway;
  const drape = mountain || row.path === 'hills' || !row.path && Array.isArray(row.pts);
  const cols = mountain ? Array.from({length: 21}, (_, i) => i / 10 - 1)
    : drape ? [-1,-.75,-.5,-.25,0,.25,.5,.75,1] : undefined;
  ribbonMesh(g, pts, halfW, dy, mat, row.name || 'Scenic road', { uvScale: row.uvScale ?? 8, drape, cols });
  if (row.garmarCrossing) {
    const c=Math.cos(.25),s=Math.sin(.25);
    for(const side of [-1,1]) for(const across of [true,false]) {
      for(const offset of [8.9,11.35]) {
        const line=Array.from({length:13},(_,i)=>{
          const u=across ? side*offset : i*1.45-8.7;
          const v=across ? i*1.45-8.7 : side*offset;
          return new THREE.Vector3(-2837.5+c*u-s*v,0,111+s*u+c*v);
        });
        ribbonMesh(g,line,.105,dy+.015,whiteLineMat(),'Crosswalk',{drape:true});
      }
    }
  }
  if (row.walkWidth) {
    const material=cached('mont-walk',()=>{
      const m=makeMat(0xffffff,{texType:'concrete',roughness:.91});
      m.vertexColors=true;
      return m;
    });
    montWalks(g,row,pts,worldGround,material);
  }
  if (row.path === 'mountain') mountainRails(row, pts, boxes);
  if (mountain) {
    for (const side of [-1, 1]) {
      ribbonMesh(g, pts, .085, dy + .012, whiteLineMat(), 'Shoulder line', { drape, offset: side * (halfW - 1) });
      ribbonMesh(g, pts, .08, dy + .012, yellowLineMat(), 'Centre line', { drape, offset: side * .2 });
    }
  }
  if (!mountain && row.center !== undefined) {
    const centerMat = row.center === 0xfacc15 ? yellowLineMat() : (row.center === 0xf8fafc ? whiteLineMat() : stripeMat(row.center));
    ribbonMesh(g, pts, 0.12, dy + 0.009, centerMat, 'Centre line', {drape});
  }
  coverRoad(pts, halfW);
  addKeepoutPath(pts, halfW + 2.5, 'road', 2);
  if (row.bulb) {
    const {x,z} = pts.at(-1), {r} = row.bulb;
    const disk = new THREE.RingGeometry(0,r,36,5).rotateX(-Math.PI/2);
    const pos = disk.attributes.position;
    for(let i=0;i<pos.count;i++) pos.setY(i,worldGround(x+pos.getX(i),z+pos.getZ(i))+dy+.003);
    disk.computeVertexNormals();
    const court = new THREE.Mesh(disk,mat);
    court.position.set(x,0,z);
    court.receiveShadow = true;
    g.add(court);
    coverRect(x,z,2*r,2*r,Infinity);
    addKeepout(x,z,r+1,'culdesac');
    mapRect(x,z,2*r,2*r);
  }
  for (let i = 0; i < pts.length; i += 24) {
    const a = pts[i], b = pts[Math.min(pts.length - 1, i + 24)];
    mapRect((a.x + b.x) / 2, (a.z + b.z) / 2,
      Math.abs(b.x - a.x) + halfW * 2, Math.abs(b.z - a.z) + halfW * 2, '#334155', '#facc15');
  }
  return { object: g, boxes, pts };
}

export function buildPullout(parent, p, normal, halfW, dy, name, boxes) {
  const { nx, nz, yaw } = normal;
  const dropL = p.y - terrainH(p.x + nx * 9, p.z + nz * 9);
  const dropR = p.y - terrainH(p.x - nx * 9, p.z - nz * 9);
  const side = dropL >= dropR ? 1 : -1;
  const cx = p.x + nx * side * (halfW + 3.2), cz = p.z + nz * side * (halfW + 3.2);

  makeBox(parent, 6.4, 0.12, 9, cx, p.y + dy - 0.02, cz,
    asphalt(0x3a4048), { recv: true, ry: yaw, name: `Pullout: ${name}` });
  boxes.push(addSolidBox(cx - 4.6, cx + 4.6, p.y + dy - 0.14, p.y + dy + 0.04, cz - 4.6, cz + 4.6, 'vista_pullout', true));

  const ox = p.x + nx * side * (halfW + 5.4), oz = p.z + nz * side * (halfW + 5.4);
  makeBox(parent, 2.2, 0.12, 0.7, ox, p.y + 0.62, oz, woodMat(2, 1, 0xb45309), { cast: true, ry: yaw });
  for (const s of [-1, 1]) {
    makeBox(parent, 0.12, 0.45, 0.6, ox + Math.cos(yaw) * s * 0.9, p.y + 0.38, oz - Math.sin(yaw) * s * 0.9,
      railMat(), { ry: yaw });
  }
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 1.15, 8), railMat());
  scope.position.set(ox + Math.cos(yaw) * 2.2, p.y + 0.7, oz - Math.sin(yaw) * 2.2);
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.55, 8),
    cached('scope', () => makeMat(0x1e293b, { metalness: 0.8, roughness: 0.3 })));
  head.rotation.set(Math.PI / 2 - 0.35, yaw, 0);
  head.position.set(scope.position.x, p.y + 1.35, scope.position.z);
  parent.add(scope, head);

  const sg = new THREE.Group();
  sg.position.set(p.x + nx * side * (halfW + 1.4), p.y, p.z + nz * side * (halfW + 1.4));
  sg.rotation.y = Math.atan2(-nx * side, -nz * side);
  for (const s of [-1, 1]) makeBox(sg, 0.18, 2.3, 0.18, s * 1.9, 1.15, 0, woodMat(1, 3, 0x57534e), { cast: true });
  makeBox(sg, 4.4, 0.85, 0.22, 0, 2.15, 0, signBoxMaterials(name, '#1c1917', '#fcd34d'), { name: `Sign: ${name}` });
  parent.add(sg);

  addKeepout(cx, cz, 8, 'pullout');
  mapRect(cx, cz, 8, 8, '#475569', '#fcd34d');
  return { x: cx, z: cz, side };
}

export function buildRoadLoop(row) {
  const parent = P(row);
  const g = new THREE.Group();
  g.userData.studioName = row.name || row.id || 'Loop road';
  parent.add(g);
  const boxes = [];

  const halfW = num(row.halfW, 4.5), dy = num(row.dy, 0.12);
  const pts = loopPoints(row);
  const N = pts.length - 1;
  const sm = pts.map((p, i) => {
    const a = pts[(i - 2 + pts.length) % pts.length].y, b = pts[(i - 1 + pts.length) % pts.length].y;
    const c = pts[(i + 1) % pts.length].y, d = pts[(i + 2) % pts.length].y;
    return (a + b * 2 + p.y * 4 + c * 2 + d) / 10;
  });
  pts.forEach((p, i) => { p.y = sm[i]; });
  const normalAt = loopNormals(pts);

  ribbonMesh(g, pts, halfW, dy, asphalt(0x2b3138), row.name || 'Loop carriageway', { uvScale: 9 });
  const edge = stripeMat(0xf1f5f9);
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(ribbonGeometry(pts, 0.11, (p) => p.y + dy + 0.02, { offset: s * (halfW - 0.35) }), edge);
    m.material.side = THREE.DoubleSide;
    g.add(m);
  }
  const dm = yellowLineMat();
  for (let i = 0; i < pts.length - 1; i += 2) {
    const p = pts[i], { nx, nz, yaw } = normalAt(i);
    for (const off of [-0.28, 0.28]) {
      inst(UNIT_BOX, dm, p.x + nx * off, p.y + dy + 0.009, p.z + nz * off, 0.18, 0.006, 3.4, 0, yaw, 0);
    }
  }

  if (row.rails !== false) {
    const rm = railMat();
    const postGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.95, 6);
    let beams = 0;
    for (const side of [-1, 1]) {
      let prev = null;
      for (let i = 0; i < pts.length - 1; i += 2) {
        const p = pts[i], { nx, nz } = normalAt(i);
        const ex = p.x + nx * side * (halfW + 0.35), ez = p.z + nz * side * (halfW + 0.35);
        const drop = p.y - terrainH(p.x + nx * side * (halfW + 3.2), p.z + nz * side * (halfW + 3.2));
        if (drop > 2.3 && beams < 190 && !roadAt(ex,ez,4,row.id)) {
          const post = new THREE.Mesh(postGeo, rm);
          post.position.set(ex, p.y + dy + 0.45, ez);
          post.castShadow = true;
          g.add(post);
          if (prev && i - prev.i <= 4) {
            const len = Math.hypot(ex - prev.x, ez - prev.z) + 0.3;
            makeBox(g, 0.26, 0.55, len, (ex + prev.x) / 2, (p.y + prev.y) / 2 + dy + 0.72, (ez + prev.z) / 2, rm, {
              cast: true, ry: Math.atan2(ex - prev.x, ez - prev.z),
              box: [Math.min(ex, prev.x) - 0.3, Math.max(ex, prev.x) + 0.3,
                    Math.min(p.y, prev.y) + dy + 0.1, Math.max(p.y, prev.y) + dy + 1.0,
                    Math.min(ez, prev.z) - 0.3, Math.max(ez, prev.z) + 0.3, 'guardrail', true]
            });
            beams++;
          }
          prev = { i, x: ex, z: ez, y: p.y };
        } else prev = null;
      }
    }
  }

  for (const po of row.pullouts || []) {
    const i = Math.floor(po.f * N) % pts.length;
    buildPullout(g, pts[i], normalAt(i), halfW, dy, po.name, boxes);
  }
  for (const sg of row.signs || []) {
    const i = Math.floor(sg.f * N) % pts.length;
    const p = pts[i], { nx, nz } = normalAt(i);
    const sx = p.x - nx * (halfW + 1.1), sz = p.z - nz * (halfW + 1.1);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.1, 6), railMat());
    post.position.set(sx, p.y + 1.05, sz);
    g.add(post);
    makeBox(g, 0.95, 0.95, 0.08, sx, p.y + 2.2, sz,
      cached('sign25', () => makeMat(0xfacc15, { emissive: 0xca8a04, emissiveIntensity: 0.25 })), { rz: Math.PI / 4 });
    makeBox(g, 0.62, 0.5, 0.22, sx, p.y + 2.2, sz + 0.06,
      signBoxMaterials(sg.text || '25', '#facc15', '#1c1917'), { name: `Sign: ${sg.text}` });
  }

  coverRoad(pts, halfW);
  addKeepoutPath(pts, halfW + 2.5, 'loop', 3);
  for (let i = 0; i < pts.length - 1; i += 30) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let j = i; j <= Math.min(i + 30, pts.length - 1); j++) {
      const p = pts[j];
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
    }
    mapRect((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0 + 9, z1 - z0 + 9, '#334155', '#facc15');
  }

  lastLoop = { pts, normalAt, dy, halfW, group: g };
  return { object: g, boxes, pts, normalAt, dy, halfW };
}

export function buildFreeway(row) {
  const F = I88;
  const X = F.x, HW = F.halfW, W = HW * 2, RAIL_X = HW - 0.35;
  const parent = P(row);
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'I-88 Interstate';
  parent.add(g);

  const fwy = pavement('road', 0x30343a);
  const deck = pavement('deck', 0xa5a6a3);
  const barrier = cached('i88barrier', () => makeMat(0xc9c7c1, { texType: 'concrete', wallDetail: true, roughness: 0.91 }));
  const tower = cached('i88tower', () => makeMat(0xdc2626, { metalness: 0.65, roughness: 0.32 }));
  const boxes = [];
  const box = (w, h, d, m, x, y, z, cast = false) => makeBox(g, w, h, d, x, y, z, m, { cast, recv: true });
  const S = (x0, x1, y0, y1, z0, z1, tag, climb) => boxes.push(addSolidBox(x0, x1, y0, y1, z0, z1, tag, climb));

  const yellow = yellowLineMat(), white = whiteLineMat(), stud = paint(0xffb020);
  // Ease the first and last fifth of each grade into a constant-slope centre.
  const grade = (t) => {
    const u = Math.min(t, 1 - t);
    const h = u < 0.2 ? u * u / 0.32 : (u - 0.1) / 0.8;
    return t < 0.5 ? h : 1 - h;
  };
  const markings = (z0, z1, yAt, curved = false) => {
    const strip = (mat, off, a, b) => {
      const ya = yAt(a), yb = yAt(b);
      inst(UNIT_BOX, mat, X + off, (ya + yb) / 2 + 0.007, (a + b) / 2,
        0.17, 0.006, Math.hypot(b - a, yb - ya), -Math.atan2(yb - ya, b - a));
    };
    // The middle 60% is straight, so each continuous line needs only one box there.
    const count = curved ? 40 : 1;
    for (let i = 0; i < count;) {
      const next = curved && i === 8 ? 32 : i + 1;
      const a = z0 + (z1 - z0) * i / count, b = z0 + (z1 - z0) * next / count;
      i = next;
      for (const s of [-1, 1]) {
        strip(yellow, s * 0.22, a, b);
        strip(white, s * (HW - 1.1), a, b);
        for (let z = Math.floor((a - 1.7) / 8) * 8; z < b + 1.7; z += 8) {
          const lo = Math.max(a, z - 1.7), hi = Math.min(b, z + 1.7);
          if (hi > lo) strip(white, s * 5.5, lo, hi);
        }
      }
    }
    for (let z = Math.ceil(z0 / 8) * 8; z < z1; z += 8)
      inst(UNIT_BOX, stud, X, yAt(z) + 0.025, z, 0.13, 0.045, 0.12);
  };
  // One continuous driving surface. Keep the individual support boxes and
  // ramps for foot traffic, ray queries and the spatial streaming index.
  const vertices = [], indices = [];
  const surface = { minX: X-HW, maxX: X+HW, minZ: F.southEnd, maxZ: F.northEnd,
    minY: F.northY, maxY: F.bridgeY, vertices, indices };
  function section(z0, z1, yAt, count) {
    for (let i = vertices.length ? 1 : 0; i <= count; i++) {
      const z = z0 + (z1-z0)*i/count, y = yAt(z), k = vertices.length/3;
      vertices.push(X-HW,y,z, X+HW,y,z);
      if (k) indices.push(k-2,k,k-1, k-1,k,k+1);
    }
  }
  const flat = (z0, z1, y, thick = 0.14, m = fwy) => {
    box(W, thick, z1 - z0, m, X, y - thick / 2, (z0 + z1) / 2);
    S(X - HW, X + HW, y - thick, y, z0, z1, 'i88_surface', true);
    boxes.at(-1).physicsSurface = surface;
    section(z0, z1, () => y, Math.ceil((z1-z0)/64));
    markings(z0, z1, () => y, 0);
  };
  const pierGeo = new THREE.CylinderGeometry(0.8, 0.95, 1, 10);
  const pierTransforms = [];
  const crossings = [-552, -504, -96, -24, 40, 72, ...sunnyvaleCrossings.map(([a,b]) => (a+b)/2)];
  const support = (z, height) => {
    // Keep the entire carriageway clear beneath each crossing.
    if (z < F.deckEnd && crossings.some(crossing => Math.abs(z - crossing) < 11)) return;
    if ([-8.4,8.4].some(dx => roadAt(X+dx,z,1.2,row.id))) return;
    for (const s of [-1, 1]) {
      const px = X + s * 8.4;
      const foot = Math.min(0, terrainH(px, z) - .3);
      pierTransforms.push(new THREE.Matrix4().makeScale(1, height - foot, 1).setPosition(px, (height + foot) / 2, z));
      S(px - 0.95, px + 0.95, foot, height, z - 0.95, z + 0.95, 'i88_pillar', false);
    }
    inst(UNIT_BOX, barrier, X, height - 0.22, z, W - 1.4, 0.55, 1.6, 0, 0, 0, {cast:true,recv:true});
  };
  const ramp = (z0, z1, y0, y1) => {
    const run = z1 - z0;
    const yAt = z => y0 + (y1 - y0) * grade(Math.max(0, Math.min(1, (z - z0) / run)));
    // Match the eased slab with short physics wedges at both ends.
    const slab = (x, width, height, lift, material) => {
      const geo = new THREE.BoxGeometry(width, height, run, 1, 1, 40);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        pos.setY(i, pos.getY(i) + yAt((z0 + z1) / 2 + pos.getZ(i)) - y0);
      }
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(x, y0 + lift, (z0 + z1) / 2);
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
    };
    slab(X, W, 0.5, -0.25, deck);
    section(z0, z1, yAt, 40);
    for (let i = 0; i < 40;) {
      const next = i === 8 ? 32 : i + 1;
      const a = z0 + run * i / 40, b = z0 + run * next / 40;
      addRamp({ minX: X - HW, maxX: X + HW, minZ: a, maxZ: b,
        startY: yAt(a), endY: yAt(b), axis: 'z', dir: 1 }).physicsSurface = surface;
      i = next;
    }
    markings(z0, z1, yAt, true);
    for (let z = z0 + 9; z < z1 - 3; z += 18) {
      if (yAt(z) > 3) support(z, yAt(z) - 0.5);
    }
    for (const s of [-1, 1]) {
      const x = X + s * RAIL_X;
      slab(x, 0.7, 1.05, 0.52, barrier);
      for (let i = 0; i < 10; i++) {
        const a = z0 + run * i / 10, b = z0 + run * (i + 1) / 10;
        S(x - 0.35, x + 0.35, Math.min(yAt(a), yAt(b)), Math.max(yAt(a), yAt(b)) + 1.05, a, b, 'i88_rail', true);
      }
    }
  };
  const flatRail = (z0, z1, y) => {
    for (const s of [-1, 1]) {
      box(0.7, 1.05, z1 - z0, barrier, X + s * RAIL_X, y + 0.52, (z0 + z1) / 2, true);
      S(X + s * RAIL_X - 0.35, X + s * RAIL_X + 0.35, y, y + 1.05, z0, z1, 'i88_rail', true);
    }
  };
  const barrierRun = (z0, z1, y, openings) => {
    const cuts = openings.map((c) => [c - F.openingHalf, c + F.openingHalf])
      .filter(([a, b]) => a > z0 && b < z1).sort((p, q) => p[0] - q[0]);
    const seg = (a, b) => {
      if (b - a < 0.5) return;
      for (const s of [-1, 1]) {
        box(0.6, 1.05, b - a, barrier, X + s * RAIL_X, y + 0.52, (a + b) / 2, true);
        S(X + s * RAIL_X - 0.32, X + s * RAIL_X + 0.32, y - 0.05, y + 1.05, a, b, 'i88_barrier', true);
      }
    };
    let cursor = z0;
    for (const [a, b] of cuts) { seg(cursor, a); cursor = b; }
    seg(cursor, z1);
  };

  const openings = F.westOpenings.concat(F.eastOpenings);
  flat(F.southEnd, F.rampUpStart, F.groundY);
  barrierRun(F.southEnd, F.rampUpStart, F.groundY, openings);
  ramp(F.rampUpStart, F.rampUpEnd, F.groundY, F.deckY);
  flat(F.deckStart, F.deckEnd, F.deckY, 0.5, deck);
  flatRail(F.deckStart, F.deckEnd, F.deckY);

  for (let z = F.deckStart + 10; z <= F.deckEnd - 4; z += 20) support(z, F.deckY - 0.5);

  ramp(F.bridgeRampStart, F.bridgeRampEnd, F.deckY, F.bridgeY);
  flat(F.bridgeStart, F.bridgeEnd, F.bridgeY, 0.65, deck);
  flatRail(F.bridgeStart, F.bridgeEnd, F.bridgeY);

  const towerTop = num(row.towerTop, 48.0);
  const towerZs = row.towerZ || [248, 332];
  for (const tz of towerZs) {
    for (const s of [-1, 1]) {
      const tx = X + s * 11.6;
      box(3.4, F.bridgeY + 8.0, 4.4, barrier, tx, (F.bridgeY - 6.0) / 2, tz, true);
      const p0 = s < 0 ? tx - 1.7 : Math.max(tx - 1.7, X + HW);
      const p1 = s < 0 ? Math.min(tx + 1.7, X - HW) : tx + 1.7;
      S(p0, p1, -7, F.bridgeY + 1.0, tz - 2.2, tz + 2.2, 'bridge_pier', false);
      box(1.6, towerTop, 2.0, tower, tx, towerTop / 2, tz, true);
      S(p0, p1, F.bridgeY, towerTop, tz - 1.05, tz + 1.05, 'bridge_tower', false);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), paint(0xef4444));
      beacon.position.set(tx, towerTop + 0.4, tz);
      aviationBeacons.push(beacon);
      g.add(beacon);
    }
    box(24.8, 1.8, 1.6, tower, X, 26.0, tz, true);
    box(24.8, 2.2, 1.8, tower, X, 44.5, tz, true);
  }

  const cableY = (z) => {
    if (z <= towerZs[0]) {
      const t = Math.max(0, (z - F.bridgeStart) / (towerZs[0] - F.bridgeStart));
      return F.bridgeY + 1.2 + (towerTop - F.bridgeY - 2.0) * t * t;
    }
    if (z >= towerZs[1]) {
      const u = Math.max(0, (F.bridgeEnd - z) / (F.bridgeEnd - towerZs[1]));
      return F.bridgeY + 1.2 + (towerTop - F.bridgeY - 2.0) * u * u;
    }
    const mid = (towerZs[0] + towerZs[1]) / 2;
    const u = (z - mid) / ((towerZs[1] - towerZs[0]) / 2);
    return F.bridgeY + 4.5 + (towerTop - F.bridgeY - 5.3) * u * u;
  };
  for (const s of [-1, 1]) {
    const cx = X + s * 11.6, cp = [];
    for (let z = F.bridgeStart; z <= F.bridgeEnd; z += 4) cp.push(new THREE.Vector3(cx, cableY(z), z));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cp), 44, 0.24, 8, false), tower));
    for (let z = F.bridgeStart + 6; z <= F.bridgeEnd - 6; z += 6) {
      const h = cableY(z) - F.bridgeY;
      if (h > 0.6) inst(UNIT_BOX, steelMat(), cx, F.bridgeY + h / 2, z, 0.08, h, 0.08);
    }
  }

  ramp(F.rampDownStart, F.rampDownEnd, F.bridgeY, F.northY);
  flat(F.rampDownEnd, F.northEnd, F.northY);
  barrierRun(F.rampDownEnd, F.northEnd, F.northY, openings);

  const poleGeo = new THREE.CylinderGeometry(0.12, 0.16, 9, 8);
  const headGeo = new THREE.SphereGeometry(1, 10, 5);
  const poleT = [], headT = [], housingT = [];
  const lampAt = (x, y, z, s) => {
    const dm = new THREE.Object3D();
    const part = (list, dx, dy, w, h, d, angle = 0) => {
      dm.position.set(x - s * dx, y + dy, z);
      dm.rotation.z = -s * angle;
      dm.scale.set(w,h,d);
      dm.updateMatrix();
      list.push(dm.matrix.clone());
    };
    part(poleT, 0, 4.5, 1, 1, 1);
    part(housingT, 1.03, 9.12, 2.14, 0.11, 0.11, 0.21);
    part(housingT, 2.15, 9.31, 1.08, 0.16, 0.5);
    part(headT, 2.15, 9.23, 0.49, 0.08, 0.22);
  };
  for (let z = F.southEnd + 10; z < F.rampUpStart - 4; z += 27) for (const s of [-1, 1]) lampAt(X + s * (HW + 1.6), F.groundY, z, s);
  for (let z = F.rampDownEnd + 12; z < F.northEnd - 6; z += 27) for (const s of [-1, 1]) lampAt(X + s * (HW + 1.6), F.northY, z, s);
  for (let z = F.deckStart + 10; z < F.deckEnd; z += 24) for (const s of [-1, 1]) lampAt(X + s * (HW - 0.1), F.deckY, z, s);
  for (let z = F.bridgeStart + 12; z < F.bridgeEnd; z += 24) for (const s of [-1, 1]) lampAt(X + s * (HW - 0.1), F.bridgeY, z, s);
  const flush = (geometry, material, list, cast = false) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geometry, material, list.length);
    im.castShadow = cast;
    im.receiveShadow = true;
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  };
  const fixture = cached('i88pole', () => makeMat(0x87909a, { metalness: 0.6, roughness: 0.44 }));
  flush(pierGeo, barrier, pierTransforms, true);
  flush(poleGeo, fixture, poleT);
  flush(UNIT_BOX, fixture, housingT);
  flush(headGeo, paint(0xfff7d6), headT);

  const gantryY = (spec, z) => {
    if (Number.isFinite(spec)) return spec;
    if (spec === 'deck') return F.deckY;
    if (spec === 'ground') return F.groundY;
    if (spec === 'descent') {
      const t = (z - F.rampDownStart) / (F.rampDownEnd - F.rampDownStart);
      return F.bridgeY + (F.northY - F.bridgeY) * grade(t);
    }
    if (spec === 'bridge') return F.bridgeY;
    if (spec === 'north') return F.northY;
    if (spec === 'deck+') {
      const t = (z - F.bridgeRampStart) / (F.bridgeRampEnd - F.bridgeRampStart);
      return F.deckY + (F.bridgeY - F.deckY) * grade(Math.max(0, Math.min(1, t)));
    }
    return F.groundY;
  };
  for (const gt of row.gantries || []) {
    buildGantry(g, X, gt.z, gantryY(gt.y, gt.z), HW, gt.text, gt.bg, gt.fg, gt.w ?? 15);
  }

  for (let z = F.southEnd; z <= F.northEnd; z += 12) addKeepout(X, z, HW + 4, 'i88');
  mapRect(X, (F.southEnd + F.northEnd) / 2, W, F.northEnd - F.southEnd, '#334155', '#f59e0b');
  mapRect(X, 290, W, 208, '#dc2626', '#facc15');
  return { object: g, boxes };
}

export function buildDriveableRamp(row) {
  const [x0, x1, z0, z1] = row.bounds;
  const axis = row.axis || 'z', dir = row.dir ?? 1;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const hi = axis === 'z' ? (dir > 0 ? z0 : z1) : (dir > 0 ? x0 : x1);
  const lo = axis === 'z' ? (dir > 0 ? z1 : z0) : (dir > 0 ? x1 : x0);
  const startY = resolveY(row.startY, axis === 'z' ? cx : hi, axis === 'z' ? hi : cz, terrainH(cx, cz) + 0.12);
  const endY = resolveY(row.endY, axis === 'z' ? cx : lo, axis === 'z' ? lo : cz, terrainH(cx, cz) + 0.1);
  const ref = addRamp({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, startY, endY, axis, dir });

  let object = null;
  if (row.visual !== false) {
    const v = row.visual || {};
    const w = v.w ?? (x1 - x0), d = v.d ?? (z1 - z0);
    const vx = v.at ? v.at[0] : cx, vz = v.at ? v.at[1] : cz;
    coverRect(vx, vz, w, d, Math.max(startY, endY));
    const run = axis === 'z' ? d : w, rise = endY - startY;
    const ang = Math.atan2(Math.abs(rise), run) * Math.sign(rise) * (axis === 'z' ? -dir : dir);
    const mat = row.mat === 'stone' ? stoneMat(1, 2)
      : cached('ramp', () => makeMat(0x57534e, { texType: 'redrock', repeatX: 1, repeatY: 2 }));
    object = makeBox(P(row), w, 0.3, Math.hypot(run, rise), vx, (startY + endY) / 2 - 0.15, vz, mat,
      axis === 'z' ? { recv: true, rx: ang } : { recv: true, rz: ang, ry: Math.PI / 2 });
    if (axis === 'x') {
      object.scale.set(Math.hypot(run, rise), 0.3, d);
      object.rotation.set(0, 0, Math.atan2(rise, run) * dir);
    }
  }
  addKeepout(cx, cz, Math.max(x1 - x0, z1 - z0) / 2 + 1.5, 'ramp');
  return { object, ramp: ref, anchors: { top: [cx, Math.max(startY, endY), cz] } };
}

// Bridge deck collider with ramp metadata for sloped bridge sections
export function buildBridgeDeck(row) {
  const [x, z] = row.at;
  const w = row.w, d = row.d, y = num(row.y, 0.29);
  coverRect(x, z, w, d, y);
  const mat = row.mat === 'stone' ? stoneMat(4, 2) : plankMaterial('aged', row.color);
  const parent = P(row);
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Bridge deck';
  parent.add(g);
  makeBox(g, w, 0.22, d, x, y - 0.11, z, mat, { cast: true, recv: true });
  
  // Determine if this bridge deck is sloped (has startY/endY different from y)
  const isSloped = row.startY !== undefined && row.endY !== undefined && Math.abs(row.endY - row.startY) > 0.01;
  const axis = row.axis || 'z';
  const dir = row.dir ?? 1;
  
  let boxes;
  if (isSloped) {
    // Sloped bridge deck - use ramp metadata for precise collision
    const startY = resolveY(row.startY, x, z, y);
    const endY = resolveY(row.endY, x, z, y);
    const rampMeta = {
      x0: x - w / 2, x1: x + w / 2,
      z0: z - d / 2, z1: z + d / 2,
      y0: startY, y1: endY,
      axis: axis
    };
    boxes = [addSolidBoxWithRamp(x - w / 2, x + w / 2, startY - 0.22, startY, z - d / 2, z + d / 2, row.tag || 'footbridge', true, rampMeta)];
  } else {
    // Flat bridge deck - regular AABB collider
    boxes = [addSolidBox(x - w / 2, x + w / 2, y - 0.22, y, z - d / 2, z + d / 2, row.tag || 'footbridge', true)];
  }
  
  const rail = num(row.rails, 0);
  if (rail > 0) {
    for (const s of [-1, 1]) {
      const alongZ = row.axis === 'z';
      const rw = alongZ ? .24 : w, rd = alongZ ? d : .24;
      const rx = x + s*(w-rw)/2, rz = z + s*(d-rd)/2;
      makeBox(g, rw, rail, rd, rx, y + rail/2, rz, mat, { cast: true, recv: true });
      boxes.push(addSolidBox(rx-rw/2, rx+rw/2, y, y+rail, rz-rd/2, rz+rd/2, 'bridge_rail', true));
    }
  }
  addKeepout(x, z, Math.max(w, d) / 2 + 2, 'bridge');
  mapRect(x, z, w, d, row.mat === 'stone' ? '#9aa0a6' : '#78350f', '#fcd34d');
  return { object: g, boxes };
}

export function buildPulloutRow(row) {
  const [x, z] = row.at;
  const y = num(row.y, terrainH(x, z) + 0.12);
  const yaw = num(row.yaw, 0);
  const boxes = [];
  const m = makeBox(P(row), row.w ?? 6.4, 0.12, row.d ?? 9, x, y - 0.02, z,
    asphalt(0x3a4048), { recv: true, ry: yaw, name: `Pullout: ${row.name || ''}` });
  const hw = (row.w ?? 6.4) / 2 + 1.4, hd = (row.d ?? 9) / 2 + 0.2;
  boxes.push(addSolidBox(x - hw, x + hw, y - 0.14, y + 0.04, z - hd, z + hd, 'vista_pullout', true));
  addKeepout(x, z, Math.max(hw, hd) + 2, 'pullout');
  mapRect(x, z, 8, 8, '#475569', '#fcd34d');
  return { object: m, boxes };
}

export function buildRunway(row) {
  const [x, z] = row.at;
  const w = row.w ?? 22, d = row.d ?? 240, y = num(row.y, 0.29);
  coverRect(x,z,w,d,y);
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Runway';
  P(row).add(g);
  makeBox(g, w, 0.08, d, x, y - 0.04, z, asphalt(0x1e293b), { recv: true });
  const box = addSolidBox(x - w / 2, x + w / 2, y - 0.08, y, z - d / 2, z + d / 2, 'runway', true);
  reserve(x, z, w, d);
  addKeepout(x, z, d / 2 + 2, 'runway');

  const wm = whiteLineMat(), em = paint(0x38bdf8);
  for (const tz of [z - d / 2 + 13, z + d / 2 - 13]) {
    for (let s = -8; s <= 8; s += 3.2) inst(UNIT_BOX, wm, x + s, y + 0.005, tz, 1.4, 0.006, 7.5);
  }
  for (let t = z - d / 2 + 27; t <= z + d / 2 - 27; t += 12) {
    inst(UNIT_BOX, wm, x, y + 0.005, t, 0.45, 0.006, 5.5);
    inst(UNIT_BOX, em, x - (w / 2 - 0.4), y + 0.17, t, 0.35, 0.35, 0.35);
    inst(UNIT_BOX, em, x + (w / 2 - 0.4), y + 0.17, t, 0.35, 0.35, 0.35);
  }
  mapRect(x, z, w, d, '#0f172a', '#f8fafc');
  return { object: g, boxes: [box] };
}

export function buildSpeedwayTrack(row) {
  const parent = P(row);
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Los Aura Motor Speedway';
  parent.add(g);
  const boxes = [];

  const CZ = num(row.centerZ, 807), R = num(row.radius, 69), TW = num(row.trackW, 18);
  const SL = num(row.straightLen, 180), MX = num(row.straightMidX, -50);
  const zS = CZ - R, zN = CZ + R;
  const track = asphalt(0x1e293b);
  const kerb = concrete(18, 2, 0xd1d5db);
  const red = cached('spRed', () => makeMat(0xef4444, { roughness: 0.6 }));
  const white = whiteLineMat();

  const paved = (w, d, x, z, tag) => {
    coverRect(x,z,w,d,.27);
    makeBox(g, w, 0.08, d, x, 0.23, z, track, { recv: true });
    boxes.push(addSolidBox(x - w / 2, x + w / 2, 0.19, 0.27, z - d / 2, z + d / 2, tag, true));
    reserve(x, z, w, d);
    mapRect(x, z, w, d, '#1e293b', '#ef4444');
  };
  paved(SL, TW, MX, zS, 'track_surface');
  paved(SL, TW, MX, zN, 'track_surface');

  for (const [wz, tag] of [[zS - TW / 2 - 0.4, 'track_wall_s'], [zN + TW / 2 + 0.4, 'track_wall_n']]) {
    makeBox(g, SL, 1.1, 0.7, MX, 0.82, wz, kerb);
    boxes.push(addSolidBox(MX - SL / 2, MX + SL / 2, 0.26, 1.39, wz - 0.4, wz + 0.4, tag, true));
  }

  const steps = num(row.turnSteps, 32);
  for (const t of row.turns || []) {
    const a0 = t.start, a1 = t.end;
    for (let i = 0; i < steps; i++) {
      const s0 = a0 + (i / steps) * (a1 - a0), s1 = a0 + ((i + 1) / steps) * (a1 - a0);
      const am = (s0 + s1) / 2;
      const segLen = Math.abs(s1 - s0) * (R + TW / 2) + 1.2;
      const tx = t.cx + Math.cos(am) * R, tz = CZ + Math.sin(am) * R;
      coverRect(tx,tz,TW,segLen,.27,false,-am);
      inst(UNIT_BOX, track, tx, 0.23, tz, TW, 0.08, segLen, 0, -am, 0, { recv: true });
      const ir = R - TW / 2 + 0.6;
      inst(UNIT_BOX, i % 2 ? white : red, t.cx + Math.cos(am) * ir, 0.28, CZ + Math.sin(am) * ir,
        1.1, 0.11, segLen * 0.95, 0, -am, 0);
      const or = R + TW / 2 + 0.4;
      const wx = t.cx + Math.cos(am) * or, wz = CZ + Math.sin(am) * or;
      inst(UNIT_BOX, i % 2 ? white : red, wx, 0.82, wz, 0.7, 1.1, segLen, 0, -am, 0);
      boxes.push(addSolidBox(wx - 1.2, wx + 1.2, 0.26, 1.39, wz - 1.2, wz + 1.2, 'track_turn_wall', true));
      addKeepout(wx, wz, 3, 'track');
    }
    mapRect(t.cx, CZ, 78, 156, '#1e293b', '#ef4444');
  }

  const sl = row.startLine;
  if (sl) {
    const [sx, sz] = sl.at;
    const black = paint(0x090d14);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 8; c++) {
      inst(UNIT_BOX, (r + c) % 2 ? black : white, sx - 1.1 + r * 1.1, 0.28, sz - 7.8 + c * 2.2, 1.1, 0.10, 2.2);
    }
    if (sl.gantry) buildGantry(g, sx, sz, 0.26, 10.5, 'LOS AURA MOTOR SPEEDWAY', '#090d14', '#ef4444', 14.5);
  }
  addKeepoutPath([{ x: MX, z: zS }, { x: MX, z: zN }], SL / 2, 'track', 1);
  return { object: g, boxes };
}

export function buildSpeedwayPit(row) {
  const parent = P(row);
  const [x, z] = row.at;
  const w = row.w ?? 120, d = row.d ?? 8;
  const g = new THREE.Group();
  g.userData.studioName = row.name || 'Pit lane & garages';
  parent.add(g);
  const boxes = [];
  const kerb = concrete(18, 2, 0xd1d5db);
  const garage = cached('garage', () => makeMat(0x334155, { texType: 'corrugated', metalness: 0.7 }));
  const pitWhite = whiteLineMat();

  makeBox(g, w, 0.08, d, x, 0.22, z, asphalt(), { recv: true });
  boxes.push(addSolidBox(x - w / 2, x + w / 2, 0.18, 0.26, z - d / 2, z + d / 2, 'pit_lane', true));
  reserve(x, z, w, d);
  makeBox(g, w, 0.75, 0.5, x, 0.64, z - d / 2 - 0.4, kerb);
  boxes.push(addSolidBox(x - w / 2, x + w / 2, 0.26, 1.02, z - d / 2 - 0.7, z - d / 2 - 0.1, 'pit_wall', true));

  const G = row.garages;
  if (G) {
    const [gx, gz] = G.at, gw = G.w ?? 96, gd = G.d ?? 10;
    makeBox(g, gw, 0.5, gd, gx, 5.0, gz, garage);
    boxes.push(addSolidBox(gx - gw / 2, gx + gw / 2, 4.75, 5.25, gz - gd / 2, gz + gd / 2, 'pit_garage_roof', true));
    makeBox(g, gw, 4.8, 0.5, gx, 2.68, gz + gd / 2 - 0.25, garage);
    boxes.push(addSolidBox(gx - gw / 2, gx + gw / 2, 0.26, 5.06, gz + gd / 2 - 0.5, gz + gd / 2, 'pit_garage_back', false));
    const bays = G.bays ?? 7, stepX = gw / (bays - 1);
    for (let i = 0; i < bays; i++) {
      const px = gx - gw / 2 + i * stepX;
      makeBox(g, 0.5, 4.8, gd, px, 2.68, gz, garage);
      boxes.push(addSolidBox(px - 0.25, px + 0.25, 0.26, 5.06, gz - gd / 2, gz + gd / 2, 'pit_garage_wall', false));
    }
    makeBox(g, 14.0, 1.1, 0.22, gx, 4.4, gz - gd / 2 - 0.2,
      signBoxMaterials('PIT LANE & TEAM GARAGES', '#1e293b', '#facc15'), { name: 'Sign: Pit lane' });
    addKeepout(gx, gz, gw / 2 + 2, 'garages');
  }

  const S = row.grandstand;
  if (S) {
    const [sx, sz] = S.at, sw = S.w ?? 130, tiers = S.tiers ?? 5;
    for (let t = 0; t < tiers; t++) {
      const ty = 0.6 + t * 1.1, tz = sz + 4 - t * 1.8;
      makeBox(g, sw, 1.0, 1.8, sx, ty, tz, t % 2 ? cached('spSeat', () => makeMat(0x2563eb)) : steelMat());
      boxes.push(addSolidBox(sx - sw / 2 + 15, sx + sw / 2 - 15, 0.26, ty + 0.5, tz - 0.9, tz + 0.9, 'grandstand_tier', true));
    }
    makeBox(g, sw + 2, 0.4, 11, sx, 7.6, sz, cached('spRoof', () => makeMat(0x0f172a)));
    mapRect(sx, sz, sw + 2, 11, '#2563eb', '#f8fafc');
    addKeepout(sx, sz, sw / 2, 'grandstand');
  }
  return { object: g, boxes };
}

export const ROAD_BUILDERS = {
  road_grid: buildRoadGrid,
  road_run: buildRoadRun,
  road_ribbon: buildRoadRibbon,
  road_loop: buildRoadLoop,
  freeway_i88: buildFreeway,
  bridge_deck: buildBridgeDeck,
  ramp_driveable: buildDriveableRamp,
  pullout: buildPulloutRow,
  runway: buildRunway,
  speedway_track: buildSpeedwayTrack,
  speedway_pit: buildSpeedwayPit
};

export function resetRoads() {
  resetRoadIndex();
  clearStreets();
  resetStops();
  clearWalks();
  lastLoop = null;
  heightRefs.clear();
}
export function disposeRoads() {
  resetRoads();
  for (const m of ownedMats) m.dispose();
  ownedMats.length = 0;
  matCache.clear();
}

export default ROAD_BUILDERS;
