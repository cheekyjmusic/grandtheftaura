import * as THREE from 'three';
import { addMaterialEffect } from '../gpu.js';
import { pavers } from '../gpuWorld/surfaces.js';
import { definePrefabs, defineGeo, registerBuilder, geo } from '../worldkit.js';
import { coverRect } from '../groundCover.js';
import { addBuildingShell } from './cityKit.js';
import { bed, wardrobe, sofa, coffeeTable, diningTable, counterRun, fridge, bathSink, toilet,
  bookshelf, rug, plant, tvUnit, ceilingLights, wallAlongX, partition } from './interiors.js';
import { northMeshes } from './northMeshes.js';
import { hedgeParts, shrubPart } from './trees.js';
import { registerGate } from '../worldSystems/interceptor.js';

const water = new THREE.MeshStandardMaterial({color:0xc3eaf5,roughness:.14,transparent:true,opacity:.68,side:THREE.DoubleSide});
const fanGlass = new THREE.MeshStandardMaterial({color:0x799ba3,metalness:.38,roughness:.12,transparent:true,opacity:.62,side:THREE.DoubleSide});
const stone = {hex:0xeee6d8,texType:'concrete',roughness:.73};
const iron = {hex:0x242629,texType:'metal',metalness:.65,roughness:.4};
const brass = {hex:0xc49650,texType:'brushedsteel',metalness:.84,roughness:.31};
const flooring = 'walnutFloor';
for (const [key,[points,indices]] of Object.entries(northMeshes)) {
  defineGeo(key,()=>{
    let g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
    g.setIndex(indices);
    if (key==='arch') g.rotateX(Math.PI/2);
    if (['mansard','rackTrays','ironLeaf'].includes(key)) g=g.toNonIndexed();
    g.computeVertexNormals();
    if (key==='mansard') {
      const uv=[], {position:p,normal:n}=g.attributes;
      for(let i=0;i<p.count;i++) {
        const side=Math.abs(n.getX(i))>.5;
        uv.push((side?p.getZ(i):p.getX(i))/3, (n.getY(i)>.9?p.getZ(i):p.getY(i))/2);
      }
      g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    }
    return g;
  });
}

// A running bond with beveled edges. Derive tangent normals from the same
// wrapped height field as the bump map, including the fine stone grain.
const paving = new Map();
let brickMaps;
function makeBrickMaps() {
  const N=512, color=new Uint8Array(N*N*4), relief=color.slice(), normal=color.slice();
  const clamp=x=>Math.max(0,Math.min(1,x));
  let seed=312;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const tones=Array.from({length:128},()=>noise()*32);
  for(let y=0;y<N;y++) for(let x=0;x<N;x++) {
    const row=y>>5, u=(x+32*(row%2))%512, v=y%32, i=4*(y*N+x);
    const edge=Math.min(u%64,63-u%64,v,31-v);
    const grain=noise()*16, t=tones[8*row+(u>>6)], bevel=clamp((edge+noise()-.8)/3);
    const h=35+bevel*(160+t)+grain;
    relief.set([h,h,h,255],i);
    const c=47+grain+(53+t)*bevel;
    color.set([c+10*bevel,c-6*bevel,c-9*bevel,255],i);
  }
  const H=(x,y)=>relief[4*((y&511)*N+(x&511))];
  for(let y=0;y<N;y++) for(let x=0;x<N;x++) {
    const dx=(H(x-1,y)-H(x+1,y))/125,dy=(H(x,y-1)-H(x,y+1))/125;
    const s=127/Math.hypot(dx,dy,1);
    normal.set([128+dx*s,128+dy*s,128+s,255],4*(y*N+x));
  }
  const texture=data=>{
    const t=new THREE.DataTexture(data,N,N);
    t.wrapS=t.wrapT=THREE.RepeatWrapping;
    t.generateMipmaps=true;
    t.minFilter=THREE.LinearMipmapLinearFilter;
    t.magFilter=THREE.LinearFilter;
    t.anisotropy=4;
    t.needsUpdate=true;
    return t;
  };
  const map=texture(color);
  map.colorSpace=THREE.SRGBColorSpace;
  return {map,bumpMap:texture(relief),normalMap:texture(normal)};
}
function brick(width,depth) {
  const key=width+'/'+depth;
  if(paving.has(key)) return paving.get(key);
  brickMaps ??= makeBrickMaps();
  const m=new THREE.MeshStandardMaterial({bumpScale:.08,roughness:.74});
  addMaterialEffect(m, pavers, 'pavers');
  for (const [name,source] of Object.entries(brickMaps)) {
    m[name]=source.clone();
    m[name].repeat.set(width/2.4,depth/2.4);
  }
  // Three normally selects one relief map. Layer height derivatives over the
  // tangent-space bevels while keeping its stock bump-only fallback.
  m.onBeforeCompile=shader=>{
    const chunk='#include <normal_fragment_maps>';
    shader.fragmentShader=shader.fragmentShader.replace(chunk,chunk+`
      #if defined(USE_NORMALMAP_TANGENTSPACE) && defined(USE_BUMPMAP)
        normal = perturbNormalArb(-vViewPosition, normal, dHdxy_fwd(), faceDirection);
      #endif
    `);
  };
  m.userData.authoredPBR=true;
  paving.set(key,m);
  return m;
}

function manor({xf,wall,roof,drive,span,rear,rng}) {
  const parts=[],solids=[],w=19,d=15;
  const add=(m,x,y,z,a,b,c,g='box')=>parts.push({g,m,p:[x,y,z],s:[a,b,c],cast:true,recv:true});
  const solid=(x,y,z,a,b,c,tag='building',climb=true)=>
    solids.push({b:[x-a/2,x+a/2,y,y+b,z-c/2,z+c/2],tag,climb});
  const block=(m,x,y,z,a,b,c,tag,climb)=>{
    add(m,x,y+b/2,z,a,b,c);
    solid(x,y,z,a,b,c,tag,climb);
  };
  const windows=(xs,width)=>[0,3.6].flatMap(base=>xs.map(x=>({x,y:base+1.77,w:width,h:2.72})));
  const sides=windows([-5,0,5],2.15);
  addBuildingShell(parts,solids,{w,d,h:7.2,wall:{hex:wall,wallDetail:true,wallKind:'plaster'},
    floor:flooring,frame:stone,doorStyle:'glass',doorColor:0x553520,
    doors:[{face:'f',x:0,w:2.65,h:3}],windows:{
      f:[...windows([-6.2,6.2],3.1), ...[-1.92,1.92].map(x=>({x,y:1.55,w:.72,h:2.9})),{x:0,y:5.42,w:2.7,h:2.6}],
      b:windows([-6.5,-2,2,6.5],2.5),l:sides,r:sides}});
  // Ground floor suites and an open salon facing the portico.
  wallAlongX(parts,solids,-1,-9.4,3,[{x:-3.8,w:1.85},{x:1,w:1.8}],{h:3.36,doorH:2.55});
  for(const x of [-1,3]) partition(parts,solids,x-.08,x+.08,-7.4,-1,3.5);
  bed(parts,solids,-5,.08,-6,0,3);
  wardrobe(parts,solids,-8.9,.08,-3,Math.PI/2);
  toilet(parts,solids,0,.08,-6.7);
  bathSink(parts,solids,2,.08,-6.9);
  counterRun(parts,solids,5.7,.08,-6.9,0,4.4,{upper:true});
  fridge(parts,solids,8.6,.08,-6.8);
  diningTable(parts,solids,5.6,.08,-3,0,6);
  sofa(parts,solids,-3,.08,3,-Math.PI/2,2,3);
  tvUnit(parts,solids,-9,.08,3,Math.PI/2,2,true);
  coffeeTable(parts,solids,-5.6,.08,3);
  rug(parts,-5.5,.08,3,5,4,0x774342);
  plant(parts,solids,3,.08,6,3,1.6);
  // Flight rises toward the street. Leave a walk-around landing at both ends.
  block(flooring,-1.8,3.43,0,15.4,.24,14.8);
  for(const z of [-6.35,6.35]) block(flooring,7.65,3.43,z,3.5,.24,2.1);
  for(let i=0;i<20;i++) block(flooring,7.65,.08,-5.035+i*.53,3.48,(i+1)*.1795,.53,'stairs');
  block(iron,5.92,3.67,0,.08,.94,10.6,'rail',false);
  for(const x of [-5.4,1.9]) {
    bed(parts,solids,x,3.67,-5.9,0,Math.floor(rng()*12));
    rug(parts,x,3.67,-3.4,3.5,2,0x567179);
    bookshelf(parts,solids,x,3.67,7,Math.PI,2);
  }
  block(stone,-1.8,3.67,-4,.16,3.53,6.8);
  for(const x of [-8,-2,4.4]) block(stone,x,3.67,-.6,x===-2?5:2.8,3.53,.17);
  sofa(parts,solids,-2,3.67,3,0,2,3);
  coffeeTable(parts,solids,-2,3.67,4.6);
  for(const y of [3.42,7.08]) ceilingLights(parts,y,13,13,3,3,.7,1,-1.5);
  block(stone,0,7.2,0,19.8,.25,15.8);
  add({hex:roof,texType:'shingles'},0,7.45,0,1,1,1,'mansard');
  for(const x of [-6.2,6.2]) {
    add({hex:roof,texType:'shingles'},x,7.03,8.12,1,1,1,'dormerHood');
    add(stone,x,7.03,8.15,1,1,1,'arch');
    add(stone,x,7.035,8.15,3.21,.09,.26);
    add(fanGlass,x,7.03,8.07,1,1,1,'fanPane');
    add(iron,x,7.03,8.14,2.89,.07,.06);
    add(stone,x,7.03,8.14,.44,.44,.36,'arch');
    for(let j=-2;j<=2;j++) {
      const a=j*Math.PI/6;
      parts.push({g:'box',m:stone,p:[x-1.065*Math.sin(a),7.03+1.065*Math.cos(a),8.14],
        s:[.047,.75,.065],r:[0,0,a]});
    }
    add(stone,x,6.91,7.91,3.32,.21,.74);
    for(const s of [-1,1]) add(stone,x+s*1.53,3.5,7.74,.2,7,.36);
    for(const y of [1.77,5.37]) {
      for(const dx of [-.5,.5]) add(stone,x+dx,y,7.61,.052,2.72,.07);
      add(stone,x,y+.45,7.61,3.1,.055,.07);
      for(let i=-7;i<=7;i++) add(iron,x+i*.2,y-.79,7.98,.032,.9,.04);
      for(const h of [-1.24,-.34]) add(iron,x,y+h,7.98,3.05,.06,.08);
    }
    const s=Math.sign(x);
    for(const [cx,h] of [[4.36,8.8],[8.55,7.9]]) {
      for(let j=0;j<6;j++) {
        const size=1.45-j*.145;
        parts.push({...shrubPart(s*cx,h*(j+1)/7,8.41,size,h*.36,size,j*2.4),cast:true});
      }
      parts.push({...shrubPart(s*cx,h*.93,8.41,.79,h*.27,.82),cast:true});
    }
    for(let j=0;j<8;j++) {
      parts.push({...shrubPart(s*(1.98+rng()*1.74),4.21+j*.4,7.69,1.36,1.36,.54),cast:true});
      parts.push({...shrubPart(s*(2.84+rng()*.66),4.21+j*.4,7.67,1.24,1.51,.57,Math.PI),cast:true});
    }
    add(stone,s*3.05,.43,8.24,.74,.74,.74,'cyl');
    add(stone,s*3.05,.81,8.24,.96,.16,.96,'cyl');
    parts.push({...shrubPart(s*3.05,1.23,8.24,1.12,1.08,1.12),cast:true});
    add(iron,s*2.7,2.27,7.84,.34,.64,.29);
    add({hex:0xffedba,emissive:0xf4b952,emissiveIntensity:.6},s*2.7,2.27,8,.24,.47,.07);
    add(brass,s*2.7,2.64,7.85,.44,.15,.44,'cone');
  }
  for(const s of [-1,1]) {
    add(stone,s*2.93,7.12,7.69,2.9,.22,.47);
    add(iron,s*1.25,3.41,9.12,.35,.14,.35,'cyl');
    add({hex:0xffdeb0,emissive:0xf9c973,emissiveIntensity:.5},s*1.25,3.31,9.12,.27,.16,.27,'sphere');
  }
  for(const x of [-3.48,-2.35,2.35,3.48]) {
    add(stone,x,0,10.25,.7,.14,.7);
    add(stone,x,.07,10.25,.89,1,.89,'limestoneColumn');
    add(stone,x,3.43,10.25,.71,.17,.71);
    solid(x,0,10.25,.58,3.55,.58);
  }
  block(stone,0,3.5,9.18,8.1,.24,3.65);
  for(let i=-14;i<=14;i++) add(stone,i*.27,3.74,10.83,1,1,1,'baluster');
  add(stone,0,4.47,10.83,8,.13,.27);
  for(const x of [-3.86,3.86]) {
    for(let i=0;i<12;i++) add(stone,x,3.74,7.64+i*.27,1,1,1,'baluster');
    add(stone,x,4.47,9.18,.27,.13,3.55);
  }
  // Raise the entire house and all its working doors above the courtyard.
  for(const p of parts) p.p=[p.p[0],p.p[1]+.42,p.p[2]];
  for(const {b} of solids) { b[2]+=.42; b[3]+=.42; }
  for(const door of parts.doors) door.p[1]+=.42;
  block(stone,0,0,0,19.3,.42,15.3);
  for(let i=0;i<3;i++) block(stone,0,0,9.55-i*.22,8.9-i*.4,.17*(i+1),4.1-i*.44);
  const len=drive-7.5;
  block(brick(20,len),0,0,7.5+len/2,20,.06,len);
  block(brick(5.6,2.1),0,0,drive+1.05,5.6,.06,2.1);
  const dir=Math.cos(xf.ry);
  coverRect(xf.x,xf.z+dir*(drive-7.5)/2,20,drive+7.5,xf.y+.08);
  coverRect(xf.x,xf.z+dir*(drive+1.05),5.6,2.1,xf.y+.08);
  add(stone,-6,.06,11.2,1,1,1,'basin');
  add(0x5392a3,-6,.59,11.2,2.53,.08,2.53,'cyl');
  solid(-6,0,11.2,2.9,.7,2.9);
  add(water,-6,.62,11.2,1,1,1,'fountainJets');
  add(stone,-6,.66,11.2,.23,.23,.23,'sphere');
  const hedge=(x,z,a,c)=>{
    solid(x,0,z,a,3.65,c,'estate_hedge',false);
    hedgeParts(parts,x,1.825,z,a,3.65,c);
  };
  hedge(0,-rear,span,1.25);
  for(const s of [-1,1]) {
    hedge(s*(span/2-.63),(drive-rear)/2,1.25,drive+rear);
    const a=span/2-3.35;
    hedge(s*(3.35+a/2),drive,a,1.25);
    block(stone,s*3.17,0,drive,.74,3.4,.86);
    add(stone,s*3.17,3.45,drive,.93,.16,1);
    add(brass,s*3.17,3.8,drive,.43,.52,.43,'sphere');
  }
  return {parts,solids,doors:parts.doors};
}
definePrefabs({bld_manor:{kind:'building',validate:false,footprint:[19,15],build:manor}});

registerBuilder('manor_gate',(row,k)=>{
  const [x,z]=row.at, y=row.y;
  const group=new THREE.Group();
  group.position.set(x,y,z);
  k.parent.add(group);
  for(const s of [-1,1]) {
    const leaf=new THREE.Mesh(geo('ironLeaf'),k.resolveMat(iron));
    leaf.position.x=-s*2.8;
    leaf.scale.x=s;
    leaf.castShadow=true;
    group.add(leaf);
  }
  const box=k.addSolidBox(x-2.8,x+2.8,y,y+3.1,z-.14,z+.14,'manor_gate',false);
  registerGate({x,y,z,group,box});
  return {object:group,boxes:[box]};
},{params:['at','ry','y']});
