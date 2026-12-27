import * as THREE from 'three';
import { interiorPart } from '../interiorModels.js';
import { diningChair, bookshelf, ceilingLights } from './interiors.js';
import { addBuildingShell } from './cityKit.js';
import { groundMat, defineGeo, definePrefabs, signMaterials } from '../worldkit.js';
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

const boards = new Map();
function board(topic) {
  if (boards.has(topic)) return boards.get(topic);
  const canvas=document.createElement('canvas');
  canvas.width=1024;
  canvas.height=256;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#f7f7ef';
  ctx.fillRect(0,0,1024,256);
  ctx.fillStyle='#153750';
  ctx.font='bold 32px sans-serif';
  ctx.fillText(topic,38,55);
  ctx.fillRect(38,68,392,2);
  ctx.font='italic 33px serif';
  if(topic==='Wave motion') {
    ctx.fillText('y = A sin(kx − ωt)',42,126);
    ctx.fillText('λ = v / f',42,190);
    ctx.fillRect(480,133,500,2);
    ctx.strokeStyle='#215da4';
    ctx.lineWidth=4;
    ctx.beginPath();
    for(let i=0;i<=500;i++) ctx.lineTo(480+i,133-78*Math.sin(i*Math.PI/125));
    ctx.stroke();
  } else if(topic==='Kinematics') {
    ctx.fillText('v = v₀ + at',42,130);
    ctx.fillText('x = x₀ + v₀t + ½at²',42,193);
    ctx.fillText('v² = v₀² + 2a(x − x₀)',525,132);
  } else {
    ctx.fillText('I.  Primary sources',42,130);
    ctx.fillText('II.  Evidence and context',42,193);
    ctx.fillText('III.  Discussion',535,130);
  }
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.MeshStandardMaterial({map,roughness:.58});
  material.userData.shared=true;
  boards.set(topic,material);
  return material;
}

const college_hall = {
  kind:'building', validate:false, footprint:[76,42], params:['at','y','ry','floors','name'],
  build({ floors, name, xf, w, d }) {
    const { parts, solids, block }=structure(), h=floors*4;
    coverRect(xf.x,xf.z,w,d,xf.y+.1);
    const tile={hex:0xd1cfbf,texType:'tile',repeatX:15,repeatY:18,roughness:.48};
    const windows=(count)=>Array.from({length:floors},(_,f)=>
      Array.from({length:count},(_,i)=>({x:(i-(count-1)/2)*4,y:2.1+4*f,w:2.9,h:2.55}))).flat();
    const front=windows(18),side=windows(10);
    addBuildingShell(parts,solids,{w,d,h,floor:tile,wall:{hex:0xb96649,texType:'brick',wallDetail:true},
      windows:{f:front.filter(v=>v.y>4||Math.abs(v.x)>4),b:front,l:side,r:side},
      frame:cream,doorStyle:'glass',doors:[{face:'f',x:0,w:3.2,h:3}]});
    block(cream,0,0,w+1,.45,d+1,h);
    block(cream,0,23,16,.44,4.8,3.45);
    for(const x of [-7,-3.8,3.8,7]) block(cream,x,24.8,.56,3.45,.56);
    const sign=signMaterials(name,'#142d4a','#ffe5ac');
    parts.push({g:'plane',m:sign.faceMat,p:[0,4.4,25.41],s:[10,1.5,1]});
    for(let f=0;f<floors;f++) {
      const y=f*4+.08;
      for(const s of [-1,1]) parts.push(box(cream,0,y+.15,s*21.1,76.4,.34,.4));
      // An open central stairwell with landings at both ends of each flight.
      if(f) {
        for(const s of [-1,1]) block(tile,s*19.8,0,36.2,.22,41.8,y-.22);
        block(cream,0,8.45,3.4,.22,24.9,y-.22);
        block(cream,0,-18.45,3.4,.22,4.9,y-.22);
        for(const s of [-1,1]) block(0x354963,s*1.7,-10,.09,1,12,y);
      }
      if(f+1<floors) for(let i=0;i<20;i++) {
        block(concrete,0,-4.3-i*.6,3.4,.2,.6,y+i*.2);
        parts.push(box(0xe1b156,0,y+i*.2+.203,-4.05-i*.6,3.4,.012,.08));
      }
      ceilingLights(parts,y+3.63,74,40,9,5,.96,4);
      for(const s of [-1,1]) for(const end of [-1,1]) {
        for(const dx of [5,21.5]) block(cream,s*dx,end*12,.2,3.79,17.8,y);
        for(const cx of [13.25,29.75]) {
          const x=s*cx, room=name==='College Library' && cx>20;
          // Aisles lead through a two metre opening beside each teaching wall.
          block(cream,x+s*1.6,end*3,13.3,3.79,.2,y);
          block(cream,x-s*7.65,end*3,1.2,3.79,.2,y);
          block(cream,x-s*6.05,end*3,2,1.17,.2,y+2.62);
          parts.push(box(0x142d4a,x,y+1.99,end*3.14,7,2,.1),
            box(white,x,y+2,end*3.21,6.72,1.78,.06),
            box(timber,x,y+1,end*3.32,7,.08,.26));
          const topic=name==='College Library'?'Research seminar':
            (f+(end>0)+(s>0)+(cx>20))%2?'Kinematics':'Wave motion';
          parts.push({g:'plane',m:board(topic),p:[x,y+2,end*3.248],r:[0,end<0?Math.PI:0,0],s:[6.7,1.76,1]});
          for(const offset of [-8.12,8.12]) parts.push(box(0x364555,x+offset,y+.1,end*12,.08,.2,17.7));
          parts.push(box(0x364555,x+s*1.6,y+.1,end*3.13,13.3,.2,.06));
          const label=signMaterials((room?'READING ':'ROOM ')+(100*(f+1)+(s>0?4:0)+(end>0?2:0)+(cx>20?2:1)),'#142d4a','#ffe5ac');
          parts.push({g:'plane',m:label.faceMat,p:[x-s*6.05,y+3.1,end*2.86],r:[0,end>0?Math.PI:0,0],s:[2.1,.55,1]});
          if(room) for(const n of [-1,1]) for(let i=0;i<4;i++)
            bookshelf(parts,solids,x+n*7.65,y,end*(6+i*3.7),-n*Math.PI/2,2.8,2.3,i);
          const desk=(px,z,dir)=>{
            if(!interiorPart(parts,'desk',[px,y,z],dir)) parts.push(box(timber,px,y+.38,z,1.4,.76,.7));
            solids.push({b:[px-.7,px+.7,y,y+.76,z-.35,z+.35],tag:'desk',climb:true});
          };
          desk(x,end*5.4,end<0?Math.PI:0);
          for(const dx of [-4.8,-2,2,4.8]) for(const dz of [8,11,14,17]) {
            desk(x+dx,end*dz,end>0?0:Math.PI);
            diningChair(parts,x+dx,y,end*(dz+.85),end>0?Math.PI:0);
          }
        }
      }
    }
    return { parts, solids, doors:parts.doors };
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
    coverRect(xf.x,xf.z,68,105,xf.y+.05,true);
    solids.push({b:[-61,61,-.16,0,-89,89],tag:'athletics_ground',climb:true});
    solids.push({b:[-34,34,-.06,.05,-52.5,52.5],tag:'grass',climb:true});
    const turf=[0xc2d69f,0xe2edba].map(color=>groundMat('grass',{color,repeatX:22,repeatY:3.5}));
    parts.push({ g: 'collegeOval', m: 0xb44532, p: [0,.04,0], recv: true },
      { g: 'collegeLanes', m: white, p: [0,.055,0] },
      { g: 'collegeCircle', m: white, p: [0,.06,0] },
      box(white, 41.4, .055, -34, 9.8, .02, .11));
    for (let i = 0; i < 10; i++) {
      parts.push(box(turf[i%2], 0, .025, (i-4.5)*10.5, 68, .05, 10.5));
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
        const y=.3+i*.48;
        block(concrete,x,0,1.2,y,64);
        for(const z of [-30,0,30]) {
          block(concrete,x+side*.3,z,.6,y+.24,2);
          parts.push(box(white,x-side*.31,y+.008,z,.055,.016,2));
        }
        for(const z of [-15,15]) {
          const seat=i%3===2?0xe6b850:0x26486a;
          for(let j=-9;j<=9;j++)
            parts.push(box(0x455666,x+side*.25,y+.19,z+j*1.46,.12,.38,.14));
          block(seat,x+side*.25,z,.5,.1,27.8,y+.36);
          parts.push(box(seat,x+side*.5,y+.68,z,.09,.38,27.8));
        }
      }
      coverRect(xf.x+side*54,xf.z,11,64,xf.y+.1);
      block(0x344a5e,side*59,0,.1,1.15,64,3.66);
      for(const z of [-31,0,31]) {
        for(let i=0;i<8;i++) parts.push(box(0x506579,side*(50+i*1.2),.79+i*.48,z,.075,1,.075));
        parts.push({...box(0x506579,side*54.2,2.97,z,9.9,.08,.08),r:[0,0,side*Math.atan(.4)]});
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
