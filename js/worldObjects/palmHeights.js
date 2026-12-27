import * as THREE from 'three';
import { defineGeo, definePrefabs, signMaterials } from '../worldkit.js';
import { coverRect } from '../groundCover.js';

const cream = 0xf6f0e3, glass = 0x254459, timber = 0x815238;
const concrete = 0xbcbab1, white = 0xfaf9f4;
const box = (m, x, y, z, w, h, d) => ({ g: 'box', m, p: [x,y,z], s: [w,h,d], recv: true });

function structure() {
  const parts = [], solids = [];
  const block = (m, x, z, w, h, d, base = 0) => {
    parts.push({ ...box(m, x, base + h/2, z, w, h, d), cast: true });
    solids.push({ b: [x-w/2, x+w/2, base, base+h, z-d/2, z+d/2], tag: 'building', climb: true });
  };
  return { parts, solids, block };
}

const palm_house = {
  kind: 'building', validate: false, footprint: [32, 36],
  params: ['at', 'y', 'ry', 'style', 'wall', 'roof', 'pool'],
  build({ xf, style, wall, roof, pool }) {
    const { parts, solids, block } = structure();
    const villa = style === 'villa', modern = style === 'modern';
    const height = villa ? 6.8 : 3.5;
    const trim = modern ? white : cream;
    const facing = Math.cos(xf.ry);
    const cover = (x, z, w, d) => coverRect(xf.x + x*facing, xf.z + z*facing, w, d, xf.y+.1);
    cover(0, 0, 26, 18);
    cover(9, 14, 8, 9);
    cover(1, 13, 2.5, 11);
    const glazing = (x, y, z, w, h) => {
      parts.push(box(trim, x, y, z, w+.25, h+.25, .16), box(glass, x, y, z+.09, w, h, .06));
      parts.push(box(trim, x, y, z+.14, .09, h, .05));
    };
    const cap = (x, z, w, h, d) => {
      if (modern) {
        parts.push(box(white, x, h+.19, z, w+1.4, .38, d+1.4));
      } else {
        const rise = villa ? 2.6 : 2.1;
        parts.push({ g: villa ? 'pyr' : 'prism', m: roof, p: [x,h+rise/2,z],
          s: [w+1.6,rise,d+1.6], cast: true });
      }
    };
    block(wall, -3.5, 0, 17, height, 15);
    block(wall, 9, 3, 8, 3.4, 13);
    cap(-3.5, 0, 17, height, 15);
    cap(9, 3, 8, 3.4, 13);
    parts.push(box(concrete, 9, .03, 14, 8, .06, 9),
      box(concrete, 1, .04, 13, 2.5, .08, 11),
      box(timber, 1, 1.45, 7.57, 2, 2.9, .16),
      box(0xd6b77c, 1.7, 1.42, 7.7, .1, .26, .1),
      box(modern ? timber : 0xd0c7bb, 9, 1.43, 9.58, 6.6, 2.86, .18));
    for (let i = 1; i < 6; i++) parts.push(box(0x6c655e, 9, i*.47, 9.68, 6.6, .035, .04));
    for (const x of [-9, -4]) glazing(x, 1.78, 7.5, modern ? 4.3 : 3, modern ? 2.9 : 1.9);
    for (const x of [-9, -3, 2]) glazing(x, 1.75, -7.5, 3.4, 2.6);
    for (const side of [-1, 1]) {
      const x = side < 0 ? -12 : 13;
      for (const z of [-1, 4]) parts.push(box(glass, x+side*.06, 1.9, z, .14, 1.55, 2.4));
    }
    if (villa) {
      for (const x of [-9, -4, 1]) {
        glazing(x, 5, 7.5, 2.6, 2.3);
        glazing(x, 5, -7.5, 2.6, 2.3);
      }
      parts.push(box(cream, -4, 3.5, 8.4, 14, .35, 2.2), box(0x313635, -4, 4.55, 9.43, 14, .1, .1));
      for (let x = -11; x <= 3; x++) parts.push(box(0x313635, x, 4.1, 9.43, .08, .9, .08));
      for (const x of [-10.6, 2.6]) parts.push({ g: 'cyl', m: cream, p: [x,1.7,9], s: [.55,3.4,.55] });
    } else if (modern) {
      block(0x42484b, -5, -1, 12, 3.3, 12, height);
      cap(-5, -1, 12, 6.8, 12);
      glazing(-5, 5.2, 5, 10, 2.65);
      parts.push(box(white, -5, 3.65, 6, 12, .3, 2.8), box(glass, -5, 4.3, 7.35, 12, 1, .09));
      parts.push(box(timber, 1, 3.65, 7.65, 5, .24, 4));
    } else {
      parts.push(box(roof, -4, 3.18, 8.6, 15, .25, 2.5), box(0x93694e, -9, 4.9, -3, 1.6, 4, 1.5));
      for (const x of [-11, -4, 3]) parts.push(box(cream, x, 1.54, 9.6, .38, 3.08, .38));
    }
    // The pool is a shallow paved garden feature on the level lot.
    if (pool) {
      cover(-3, -12.5, 17, 8);
      parts.push(box(cream, -3, .05, -12.5, 17, .1, 8), box(0x32a9bd, -3, .11, -12.5, 15, .04, 6));
      for (const x of [-9, 3]) parts.push(box(0xb4e2e7, x, .14, -12.5, .1, .02, 5.8));
    }
    for (const x of [-15.7, 15.7]) block(0x315f36, x, -1, 1.2, 1.28, 31);
    for (const x of [-10, -5, 4, 14]) parts.push(box(0x427630, x, .44, 16, 3, .88, 1.35));
    return { parts, solids };
  }
};

const college_hall = {
  kind: 'building', validate: false, footprint: [62, 34], params: ['at','y','ry','floors','name'],
  build({ floors, name, xf }) {
    const { parts, solids, block } = structure();
    const h = floors * 4;
    coverRect(xf.x, xf.z, 62, 34, xf.y+.1);
    block(0xa75238, 0, 0, 62, h, 34);
    parts.push(box(cream, 0, h+.4, 0, 63, .8, 35));
    for (let f = 0; f < floors; f++) {
      for (const z of [-17, 17]) {
        parts.push(box(cream, 0, f*4+.25, z, 62.4, .5, .45));
        for (let x = -28; x <= 28; x += 4) {
          if (z > 0 && Math.abs(x) <= 4) continue;
          parts.push(box(glass, x, f*4+2.1, z, 3.2, 2.65, .18));
        }
      }
      for (const x of [-31, 31]) parts.push(box(glass, x, f*4+2.1, 0, .18, 2.6, 26));
    }
    parts.push(box(glass, 0, h/2, 17.2, 13, h, .45), box(cream, 0, h, 19, 16, .75, 5));
    for (const x of [-7, -3.6, 3.6, 7]) parts.push(box(cream, x, h/2, 20.7, .65, h, .65));
    parts.push(box(cream, 0, 3.8, 19, 14, .5, 4.7));
    const sign = signMaterials(name, '#142d4a', '#ffe5ac');
    parts.push({ g: 'plane', m: sign.faceMat, p: [0,4.6,21.4], s: [10,1.5,1] });
    return { parts, solids };
  }
};

const college_sign = {
  kind: 'prop', validate: false, params: ['at','y','ry'],
  build() {
    const { parts, solids, block } = structure();
    block(0xa75238, 0, 0, 10, 2.6, 1);
    parts.push(box(cream, 0, 2.7, 0, 10.4, .2, 1.4));
    const sign = signMaterials('LOS AURA COLLEGE', '#142d4a', '#ffe5ac');
    parts.push({ g: 'plane', m: sign.faceMat, p: [0,1.45,.52], s: [9,2,1] });
    return { parts, solids };
  }
};

// A 400 m lap measured 30 cm from the inside curb. All lane markings share
// a single mesh, including the two straights and both semicircular turns.
const halfStraight = 42.195;
function ovalBand(radii, width) {
  const vertices = [], indices = [];
  for (const radius of radii) {
    const start = vertices.length / 3;
    for (const side of [1, -1]) {
      for (let i = 0; i <= 64; i++) {
        const a = i * Math.PI / 64;
        for (const r of [radius, radius + width]) {
          vertices.push(side * r * Math.cos(a), 0, side * (halfStraight + r * Math.sin(a)));
        }
      }
    }
    for (let i = 0; i < 130; i++) {
      const a = start + i*2, b = start + (i+1)%130*2;
      indices.push(a,b,a+1, b,b+1,a+1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
defineGeo('collegeOval', () => ovalBand([36.5], 9.76));
defineGeo('collegeLanes', () => ovalBand(Array.from({ length: 9 }, (_, i) => 36.5 + i*1.22), .055));
defineGeo('collegeCircle', () => new THREE.RingGeometry(9.1, 9.2, 64).rotateX(-Math.PI/2));

const college_track = {
  kind: 'surface', validate: false, footprint: [126, 182], params: ['at','y'],
  build({ xf }) {
    const { parts, solids, block } = structure();
    coverRect(xf.x, xf.z, 94, 178, xf.y+.04);
    parts.push({ g: 'collegeOval', m: 0xb44532, p: [0,.04,0], recv: true },
      { g: 'collegeLanes', m: white, p: [0,.055,0] },
      { g: 'collegeCircle', m: white, p: [0,.06,0] },
      box(white, 41.4, .055, -34, 9.8, .02, .11));
    for (let i = 0; i < 10; i++) {
      parts.push(box(i%2 ? 0x52843a : 0x629845, 0, .025, (i-4.5)*10.5, 68, .05, 10.5));
    }
    for (const side of [-1, 1]) {
      parts.push(box(white, side*34, .055, 0, .12, .02, 105),
        box(white, 0, .055, side*52.5, 68, .02, .12),
        box(white, 0, .055, side*36, 40.3, .02, .12),
        box(white, 0, 2.44, side*52.5, 7.4, .12, .12));
      for (const x of [-1, 1]) {
        parts.push(box(white, x*20.15, .055, side*44.25, .12, .02, 16.5));
        block(white, x*3.66, side*52.5, .12, 2.44, .12);
      }
      for (let i = 0; i < 8; i++) {
        const x = side * (50 + i*1.2);
        block(concrete, x, 0, 1.2, .5 + i*.48, 64);
        parts.push(box(0x26486a, x, .57 + i*.48, 0, .63, .14, 64));
      }
      for (const z of [-49, 49]) {
        block(0x78858d, side*55, z, .45, 16, .45);
        parts.push(box(0x465462, side*55, 16, z, .65, 2.5, 5),
          box(white, side*54.65, 16, z, .08, 2.22, 4.72));
      }
    }
    parts.push(box(white, 0, .055, 0, 68, .02, .12));
    return { parts, solids };
  }
};

definePrefabs({ palm_house, college_hall, college_sign, college_track });
