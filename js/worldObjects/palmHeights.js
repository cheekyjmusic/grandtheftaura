import * as THREE from 'three';
import { interiorPart } from '../interiorModels.js';
import {
  diningChair, bookshelf, ceilingLights, wallAlongX, wallAlongZ, bed, wardrobe, nightstand,
  bathtub, toilet, bathSink, counterRun, fridge, diningTable, rug, sofa, tvUnit, coffeeTable, plant
} from './interiors.js';
import { hedgeParts, shrubPart } from './trees.js';
import { addBuildingShell, GLASS } from './cityKit.js';
import { groundMat, defineGeo, definePrefabs, signMaterials } from '../worldkit.js';
import { coverRect } from '../groundCover.js';

const cream = 0xf6f0e3, timber = 0x815238;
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

function residentialRoof(parts, mat, width, depth, base, rise, hip) {
  const ridge = hip ? width*.49 : width;
  parts.push({g:hip?'hipRoof':'ridgeRoof', m:mat, p:[0,base,0], s:[width,rise,depth], cast:true});
  parts.push(box(mat,0,base+rise,0,ridge,.16,.26));
  for(const side of [-1,1]) parts.push(box(0x494542,0,base,side*depth/2,width,.16,.15));
}

function furnishPalmHouse(parts, solids, rng) {
  const y = .08, upstairs = 4.48;
  const plaster = { hex: 0xf0e9df, wallDetail: true, wallKind: 'plaster' };
  const wall = { h: 4.18, doorH: 2.8, color: plaster };
  wallAlongX(parts, solids, -1, -13.85, 1, [{ x: -6, w: 1.6 }, { x: -1, w: 1.75 }], wall);
  for (const x of [-4, 1]) wallAlongZ(parts, solids, x, -9.35, -1, [], wall);
  bed(parts, solids, -9, y, -7.7, 0, rng() * 10);
  wardrobe(parts, solids, -13.4, y, -4, Math.PI / 2);
  bathtub(parts, solids, -1.5, y, -8.7, 0, 2.4);
  toilet(parts, solids, -3.4, y, -6);
  bathSink(parts, solids, .5, y, -6, -Math.PI / 2);
  counterRun(parts, solids, 7.2, y, -8.9, 0, 4.8, { upper: true, sinkOffset: -.6 });
  fridge(parts, solids, 10, y, -8.8);
  diningTable(parts, solids, 5, y, -4, 0, 6);
  rug(parts, -8, y, 4, 7, 5, 0x9b6550);
  sofa(parts, solids, -6, y, 4, -Math.PI / 2, 2, 3.6);
  tvUnit(parts, solids, -13.4, y, 4, Math.PI / 2, 2.5);
  coffeeTable(parts, solids, -9, y, 4);
  plant(parts, solids, 7, y, 8, 3, 1.6);
  bookshelf(parts, solids, 6, y, 9, Math.PI, 3);

  // The two landings and side slab leave the full flight open overhead.
  const block = (m, x, top, z, w, h, d, tag = 'building_floor') => {
    parts.push(box(m, x, top - h / 2, z, w, h, d));
    solids.push({ b: [x-w/2, x+w/2, top-h, top, z-d/2, z+d/2], tag, climb: true });
  };
  block('oakFloor', -1.7, upstairs, 0, 24.3, .25, 18.7);
  for (const s of [-1, 1]) block('oakFloor', 12.15, upstairs, s*7.675, 3.4, .25, 3.35);
  for (let i = 0; i < 22; i++) {
    const rise = (i+1)*.2;
    block('oakFloor', 12.15, y+rise, -5.73+i*.546, 3.4, rise, .547, 'stairs');
    parts.push(box(timber, 10.5, y+rise+.46, -5.73+i*.546, .07, .92, .07));
  }
  parts.push({ ...box(timber, 10.5, 3.34, 0, .13, .13, 12.78), r: [-Math.atan(4.4/12),0,0] });
  block(timber, 10.5, upstairs+.96, 0, .1, .96, 12, 'rail');
  for (const x of [-6, 2]) {
    bed(parts, solids, x, upstairs, -7.65, 0, rng()*10);
    nightstand(parts, solids, x+1.4, upstairs, -8.4);
    rug(parts, x, upstairs, -4, 4, 3, 0x607887);
    bookshelf(parts, solids, x, upstairs, 8.95, Math.PI, 3);
  }
  for (const x of [-1.5, 6]) block(plaster, x, 8.8, -5.2, .16, 4.32, 8.3, 'building_wall');
  for (const [x, w] of [[-10.6,6.5],[-2.4,6.4],[4.55,4.9],[9.65,1.7]]) {
    block(plaster, x, 8.8, -1, w, 4.32, .16, 'building_wall');
  }
  bathSink(parts, solids, 7, upstairs, -8.7);
  toilet(parts, solids, 9, upstairs, -8.6);
  sofa(parts, solids, -3, upstairs, 3, 0, 3, 3.2);
  coffeeTable(parts, solids, -3, upstairs, 5);
  for (const h of [4.22, 8.77]) ceilingLights(parts, h, 22, 17, 4, 3, .75, 2, -2);
}

function poolDeck(parts, solids) {
  const tile = { hex: 0xc9e1df, texType: 'tile', roughness: .45 };
  const rim = { hex: 0xe8dfd0, texType: 'concrete', wallDetail: true };
  const block = (m, x, z, w, d, height) => {
    parts.push(box(m, x, height/2, z, w, height, d));
    solids.push({ b: [x-w/2, x+w/2, 0, height, z-d/2, z+d/2], tag: 'pool_deck', climb: true });
  };
  block(tile, 0, -15.5, 18, 7, .12);
  block(rim, 0, -19.4, 19.6, .8, 1.6);
  for (const side of [-1,1]) {
    const width = 8.3 - side*3;
    block(rim, 3+side*(1.5+width/2), -11.6, width, .8, 1.6);
    block(rim, side*9.4, -15.5, .8, 7, 1.6);
  }
  for (let i = 0; i < 8; i++) {
    block(rim, 3, -9.9-i*.28, 3, .28, (i+1)*.2);
    block(tile, 3, -14.4+i*.32, 3, .32, (i+1)*.2);
  }
}

// The street court is screened, while the ocean side opens onto a shaded deck.
function strandTerrace(parts, block, style) {
  const stone={hex:[0xd5cbb9,0xc3b29a,0xe9ded0][style],texType:'concrete',wallDetail:true};
  const oak={hex:[0x986b44,0x674632,0xb27d50][style],texType:'wood'};
  const bronze=0x342f2c, light={hex:0xffdda2,emissive:0xffbb66,emissiveIntensity:.65};
  const beam=(m,x,y,z,w,h,d)=>parts.push({...box(m,x,y,z,w,h,d),cast:true});
  const side=style===1 ? -1 : 1;
  // Matching entry piers flank the working 5.6 m manor gate.
  for(const s of [-1,1]) {
    block(stone,s*10,20.5,14,1.95,.45);
    block(stone,s*3.18,20.5,.76,3.24,.8);
    beam(bronze,s*3.18,3.3,20.5,.87,.12,.92);
    beam(light,s*3.18,2.48,20.93,.13,.86,.05);
    for(let i=0;i<5;i++) beam(oak,s*10.2,2.04+i*.16,20.5,13.35,.115,.16);
    block(stone,s*17.12,2, .36,2.35,37);
    beam(bronze,s*17.12,2.39,2,.44,.08,37);
    beam(oak,s*13.85,4.55,0,.45,9.1,19.6);
    for(const z of [-13.8,12.32]) block(bronze,s*13.55,z,.32,4.28,.32);
  }
  block(stone,0,15,5.6,.1,11);
  block(stone,7.7,13.7,9.8,.1,8.4);
  if (style===2) {
    // A timber-clad upper storey projects beyond the dark posts.
    for (const s of [-1,1]) {
      for (const z of [-9,-3,3,9]) beam(oak,s*14.34,6.62,z,.48,4.27,2.35);
      beam(oak,0,8.6,s*10,29.2,.61,.52);
      beam(bronze,0,8.26,s*10.16,29.2,.09,.23);
    }
  }
  // Offset rooftop shade structures give each silhouette a different profile.
  const px=side*6, span=[12,15,9][style];
  for(const s of [-1,1]) {
    for(const z of [-8,-1]) beam(bronze,px+s*(span/2-.2),10.46,z,.18,2.68,.18);
    beam(bronze,px,11.8,s<0?-8:-1,span,.2,.23);
  }
  if (style===1) {
    beam(stone,px,12,-4.5,span+1,.27,8.8);
    beam(oak,px,10.46,-1,span-.48,2.68,.25);
    beam(GLASS,px,10.46,-8,span-.48,2.68,.08);
  } else {
    for(let i=0;i<=18;i++) beam(oak,px+span*(i/18-.5),12,-4.5,.19,.21,8.8);
  }
  // Ocean loggia, timber privacy fins, glass railing and built-in daybeds.
  block('oakFloor',0,-14.1,31,.1,9.2);
  block(stone,0,-12,28,.29,5,4.19);
  beam(bronze,0,4.34,-14.54,28,.16,.1);
  block(GLASS,0,-14.36,27.6,1.08,.08,4.48);
  beam(bronze,0,5.6,-14.36,27.8,.08,.09);
  for(const s of [-1,1]) {
    block(GLASS,s*13.8,-12,.08,1.08,4.78,4.48);
    for(let i=0;i<10;i++) beam(oak,s*13.65,2.16,-9.8-i*.4,.36,4.12,.14);
    if (style===0 || (style===2 && s<0)) {
      for (const dx of [-2.75,2.75]) {
        block(bronze,s*11+dx,-18.24,.14,3.24,.14);
        beam(bronze,s*11+dx,3.28,-16.2,.16,.16,4.4);
      }
      for(let i=0;i<11;i++) beam(oak,s*11,3.44,-18.4+i*.4,5.84,.17,.22);
    }
    block(stone,s*11,-17.4,5,.52,1.8);
    beam(0xf5eee1,s*11,.68,-17.4,4.86,.32,1.74);
    beam(oak,s*11,.92,-16.59,5,.61,.14);
    for(const dx of [-1.4,1.4]) beam(style===1?0xb96948:0x406361,s*11+dx,1,-16.94,.78,.42,.44);
  }
  for(let i=0;i<12;i++) beam(oak,side*(-12+i*.31),6.66,9.8,.12,4.22,.38);
}

const palm_house = {
  kind: 'building', validate: false, footprint: [35, 41],
  params: ['at', 'y', 'ry', 'style', 'wall', 'roof', 'pool', 'strand'],
  build({ xf, style, wall, roof, pool, rng, strand }) {
    const { parts, solids, block } = structure();
    const villa = style === 'villa', modern = style === 'modern';
    const trim = modern ? white : cream;
    const facing = Math.cos(xf.ry);
    const cover = (x, z, w, d) => coverRect(xf.x + x*facing, xf.z + z*facing, w, d, xf.y+.1);
    cover(0, 0, 29, 20);
    cover(0, 15, 3, 11);
    cover(10, 15, 7, 11);
    const windows = (xs, width) => [0, 4.4].flatMap(y =>
      xs.map(x => ({ x, y: y+2.14, w: width, h: modern ? 3.25 : 2.65 })));
    const sides = windows([-6,0,6], 2.75);
    const beach = Number.isInteger(strand);
    const back = windows([-10,-5,5,10], beach ? 4.5 : 3.1);
    addBuildingShell(parts, solids, {
      w: 28, d: 19, h: 8.8, frame: trim, sill: trim, lintel: trim,
      wall: { hex: wall, wallDetail: true, wallKind: 'plaster', roughness: .9 },
      floor: 'oakFloor', doorStyle: modern ? 'glass' : 'wood', doorColor: timber,
      doors: [{ face:'f', x:0, w:2.6, h:3.2 }, { face:'b', x:3, w:2.6, h:3, style:'glass' },
        ...(beach ? [{face:'b',x:-10,w:3.2,h:3,base:4.48,style:'glass'}] : [])],
      windows: { f: [...windows([-10,-5,5,10], 3.5), {x:0, y:6.6, w:3, h:2.8}],
        b: back.filter(v => v.y > 4 ? !beach || v.x !== -10 : v.x !== 5), l:sides, r:sides }
    });
    furnishPalmHouse(parts, solids, rng);
    block(trim, 0, 0, 29.2, .32, 20.2, 8.8);
    if (modern) {
      if (beach) strandTerrace(parts,block,strand);
      else block(0x42484b, -5, -1, 13, .65, 13, 9.12);
      parts.push(box(timber, 0, 4.4, 9.7, 28, .32, .65));
    } else {
      const rise = villa ? 3.4 : 2.7;
      const tile = {hex: roof, texType:'shingles'};
      residentialRoof(parts,tile,30,21,9.12,rise,villa);
      for(const x of [-8,8]) {
        parts.push({g:'prism',m:tile,p:[x,9.97,7],s:[6.4,1.7,7.6],cast:true});
        parts.push({g:'prism',m:trim,p:[x,9.86,10.82],s:[5.8,1.48,.08]});
        parts.push(box(timber,x,9.62,10.89,1.45,.56,.09));
      }
      if (!villa) block(0x93694e, -11, -4, 1.6, 3.7, 1.5, 9.12);
    }
    const porch = beach ? 28 : villa ? 18 : 9;
    block(trim, 0, 11, porch, .28, 3.4, 4.12);
    if (!beach) for (const x of [-porch/2+.4, porch/2-.4]) block(trim, x, 12.3, .46, 4.12, .46);
    if (villa) {
      parts.push(box(0x313635, 0, 5.45, 12.6, porch, .1, .1));
      for (let x=-8; x<=8; x++) parts.push(box(0x313635, x, 4.97, 12.6, .08, .96, .08));
      for (const x of [-8.9,8.9]) parts.push(box(0x313635, x, 4.97, 11.1, .08, .96, 3.2));
    }
    if (!beach) parts.push(box(concrete, 0, .04, 15, 3, .08, 11), box(concrete, 10, .04, 15, 7, .08, 11));
    if (pool) {
      cover(0, -15.5, 20, 9);
      poolDeck(parts, solids);
    }
    if (!beach) for (const x of [-17.4,17.4]) {
      hedgeParts(parts,x,.88,0,1.1,1.76,39);
      solids.push({ b:[x-.55,x+.55,0,1.76,-19.5,19.5], tag:'estate_hedge', climb:false });
    }
    for (const x of beach ? [-12,-6,15] : [-12,-6,4,15]) parts.push(shrubPart(x,.6,17.5,3.2,1.2,1.6));
    return { parts, solids, doors: parts.doors };
  }
};

const la_home = {
  kind: 'building', validate: false, oriented:true,
  build({ xf, w, d, style, wall, roof, rng, approach=10, drop=0 }) {
    const { parts, solids, block } = structure();
    const modern = style === 'modern', villa = style === 'villa', split = style === 'split';
    const h = modern ? 4.6 : style === 'bungalow' ? 3.6 : 4.1;
    const trim = modern ? 0x354349 : cream;
    const wood = { hex: roof, texType: 'shingles', roughness: .85 };
    const window = x => ({ x, y: h*.49, w: modern ? 3.8 : 2.6, h: modern ? 3.1 : 2 });
    const facade = [window(-w*.29), window(w*.29)];
    const siding = style === 'craftsman' || style === 'bungalow';
    const finish = { hex:wall, wallDetail:true, wallKind:siding?'siding':'plaster',
      texType:siding?'siding':undefined, roughness:.9 };
    addBuildingShell(parts, solids, { w, d, h, frame: trim, floor: 'oakFloor',
      wall:finish, windows: { f: facade, b: facade, l: [window(0)], r: [window(0)] },
      doors: [{ face:'f', x:0, w:1.65, h:2.8 }], doorStyle: modern ? 'glass' : 'wood'
    });
    const front = d/2;
    coverRect(xf.x,xf.z,w+1,d+1,xf.y+.1,false,xf.ry);
    const mid=front+approach/2;
    coverRect(xf.x+Math.sin(xf.ry)*mid,xf.z+Math.cos(xf.ry)*mid,2.4,approach,xf.y+.1,false,xf.ry);
    // A stepped walk follows the change in grade from the porch to the curb.
    const count=Math.max(1,Math.ceil(Math.abs(drop)/.18));
    const landing=1.25;
    block(concrete,0,front+landing/2,2.4,.24,landing,-.16);
    const tread=(approach-landing)/count;
    for (let i=0;i<count;i++) {
      const top=.08-drop*(i+.5)/count;
      block(concrete,0,front+landing+(i+.5)*tread,2.4,.24,tread,top-.24);
    }
    const foundation=Math.max(1.8,Math.abs(drop)+1);
    block({hex:0xbdb6a6,texType:'concrete',wallDetail:true},0,0,w+.15,foundation,d+.15,-foundation);
    block(trim,0,0,w+1,.25,d+1,h);
    if (modern || split) {
      const wing=split ? w*.44 : w*.55;
      const upper=split ? 3.75 : 2.5;
      const x=-(w-wing)/2;
      block(finish,x,-1,wing,upper,d*.65,h+.25);
      const face=d*.325-.92;
      for (const dx of [-.23,0,.23]) {
        parts.push(box(trim,x+wing*dx,h+.25+upper*.53,face,wing*.21,upper*.73,.18));
        parts.push(box(GLASS,x+wing*dx,h+.25+upper*.53,face+.12,wing*.19,upper*.68,.08));
      }
      block(white,x,-1,wing+.6,.28,d*.65+.6,h+.25+upper);
      if (modern) {
        parts.push(box(trim,x,h+upper+.65,-1,wing*.52,.24,3.2));
        parts.push(box(0x54717b,x,h+upper+.8,-1,wing*.48,.09,2.9));
      }
      if (split) parts.push({g:'prism',m:wood,p:[x,h+upper+1.53,-1],s:[wing+1.1,2,d*.65+1.1],cast:true});
    } else {
      const rise = villa ? 3.2 : style==='bungalow' ? 1.6 : 2.4;
      residentialRoof(parts,wood,w+1.6,d+1.6,h+.25,rise,villa);
      if (villa) parts.push({g:'prism',m:wood,p:[0,h+1.1,front-.5],s:[w*.46,1.7,7],cast:true});
      if (!villa) block(0x885b43, -w*.34, -d*.2, 1.15, 3.1, 1.2, h+.25);
      if (siding) parts.push({g:'prism',m:wood,p:[0,3.9,front+1.15],s:[w*.66,1.35,3.2],cast:true});
    }
    // On gentle grades extend the villa portico over the parking bay.
    const parking = (modern || villa || split) && Math.abs(drop)<.38;
    const porch = siding ? w*.66 : villa ? (parking ? w : w*.8) : 5.8;
    block(trim,0,front+1.25,porch,.25,2.7,3.35);
    if (villa) parts.push(box(cream,0,3.975,front+1.25,w*.46,.75,2.7));
    for (const x of [-porch/2+.26,porch/2-.26]) block(trim,x,front+2.1,.38,3.35,.38);
    if (villa) for (const x of [-2.5,2.5]) block(trim,x,front+2.1,.42,3.35,.42);
    if (parking) {
      const x=w*.32, c=Math.cos(xf.ry), s=Math.sin(xf.ry);
      coverRect(xf.x+c*x+s*mid,xf.z-s*x+c*mid,4.2,approach,xf.y+.1,false,xf.ry);
      const runs=Math.ceil(approach/2.6), length=approach/runs;
      for(let i=0;i<runs;i++) {
        const top=.04-drop*(i+.5)/runs;
        block(concrete,x,front+length*(i+.5),4.2,.45,length-.018,top-.45);
      }
    }
    for (const x of parking ? [-w*.36] : [-w*.36,w*.36]) parts.push(shrubPart(x,.6,front+3.5,3.5,1.2,1.6));
    // Screen the bedroom from the entry. A wide opening faces the central aisle.
    const divider=-d*.12, end=-w*.16;
    block(finish,(-w/2+end)/2,divider,w/2+end,h,.16);
    const returnLength=front+divider-2.4;
    block(finish,end,-front+returnLength/2,.16,h,returnLength);
    const interiorStart = parts.length;
    const y = .08;
    sofa(parts, solids, -w*.27,y,2,0,rng()*5,2.6);
    coffeeTable(parts, solids, -w*.27,y,3.5);
    bed(parts, solids, -w*.32,y,-d/2+1.8);
    nightstand(parts, solids, -w*.32-1.24,y,-d/2+.55);
    rug(parts,-w*.27,y,2.8,3.8,3.1,villa?0x92634a:0x597182);
    counterRun(parts, solids, w*.24,y,-d/2+.5,0,4);
    diningTable(parts, solids, w*.25,y,1);
    ceilingLights(parts,h-.1,w,d,2,2,.65,3);
    for (let i=interiorStart; i<parts.length; i++) parts[i].tier = 'detail';
    return { parts, solids, doors:parts.doors };
  }
};

const la_apartments = {
  kind: 'building', validate: false, oriented:true,
  build({ xf, w, d, floors, style, wall }) {
    const { parts, solids, block } = structure();
    const h = floors * 4.2;
    const ribbon = style === 'glass';
    const frame = ribbon ? 0x364a57 : 0xe8e2d5;
    const material = { hex: wall, wallDetail: true, wallKind: style === 'stucco' ? 'plaster' : style,
      texType: style === 'brick' ? 'brick' : 'concrete', repeatX: 8, repeatY: floors };
    const pane = { ...GLASS, opacity:.48, hex:ribbon ? 0x98c4d7 : 0xbad4de };
    coverRect(xf.x,xf.z,w+1,d+1,xf.y+.1,false,xf.ry);
    block(material,0,0,w,h+6,d,-6);
    block(frame,0,0,w+.6,.45,d+.6,h);
    block(frame,0,0,w*.35,1.7,d*.42,h+.45);
    const bays = Math.floor(w/4.6), sides = Math.floor(d/4.6);
    for(let f=0; f<floors; f++) {
      const y = f*4.2+2.2;
      for (const s of [-1,1]) {
        for (let i=0;i<bays;i++) {
          const x = (i-(bays-1)/2)*w/bays;
          const width=w/bays-.65;
          parts.push(box(0x525963,x,y,s*(d/2+.02),width,2.75,.05),
            box(pane,x,y,s*(d/2+.08),width,2.75,.06),
            box(frame,x,y,s*(d/2+.13),.09,2.75,.13),
            box(frame,x,y-1.4,s*(d/2+.13),width+.12,.12,.3));
          if (!ribbon && f>0 && i%3===1) {
            parts.push(box(frame,x,y-1.4,s*(d/2+.7),4,.2,1.6),
              box(0x53626b,x,y-.84,s*(d/2+1.46),4,.94,.08));
          }
        }
        for (let i=0;i<sides;i++) {
          const z = (i-(sides-1)/2)*d/sides;
          parts.push(box(0x525963,s*(w/2+.02),y,z,.05,2.75,d/sides-.65),
            box(pane,s*(w/2+.08),y,z,.06,2.75,d/sides-.65),
            box(frame,s*(w/2+.13),y,z,.13,2.75,.09));
        }
      }
      parts.push(box(frame,0,y+1.83,0,w+.38,.32,d+.38));
    }
    parts.push(box(pane,0,1.7,d/2+.2,4,3.4,.24),box(frame,0,3.55,d/2+1,7,.25,2));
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

definePrefabs({ palm_house, la_home, la_apartments, college_hall, college_sign, college_track });
