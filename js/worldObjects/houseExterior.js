import * as THREE from 'three';
import { coverRect } from '../groundCover.js';
import { defineGeo } from '../worldkit.js';

// Unit roof with a horizontal ridge. Separate faces keep the hips sharp and
// give each slope its own shingle coordinates, running from eave to ridge.
function pitchedRoof(ridge) {
  const vertices=[], uv=[];
  const a=[-.5,0,.5], b=[.5,0,.5], c=[.5,0,-.5], d=[-.5,0,-.5];
  const l=[-ridge,1,0], r=[ridge,1,0];
  function face(i,j,k,axis) {
    for (const p of [i,j,k]) {
      vertices.push(...p);
      uv.push((p[axis]+.5)*5,p[1]*3);
    }
  }
  face(a,b,r,0); face(a,r,l,0);
  face(c,d,l,0); face(c,l,r,0);
  face(b,c,r,2); face(d,a,l,2);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.computeVertexNormals();
  return g;
}
defineGeo('hipRoof',()=>pitchedRoof(.24));
defineGeo('ridgeRoof',()=>pitchedRoof(.5));

// One instanced tuft, with blades leaning away from the crown.
defineGeo('yardGrass',()=>{
  const points=[];
  for(let i=0;i<24;i++) {
    const a=i*2.4, x=Math.cos(a), z=Math.sin(a), r=.08+.3*(i%5)/5;
    const left=[x*r-z*.05,0,z*r+x*.05], right=[x*r+z*.05,0,z*r-x*.05];
    const tip=[x*(r+.16),.5+.5*(i%7)/6,z*(r+.16)];
    points.push(...left,...right,...tip,...right,...left,...tip);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  g.computeVertexNormals();
  return g;
});

export function houseExterior(parts, solids, ctx, w, d, h, roof, variant, seed) {
  const { district, setback=1.5, xf }=ctx;
  function clearGrass(x,z,width,depth) {
    if (!Number.isFinite(xf?.y)) return;
    const yaw=xf.ry || 0, c=Math.cos(yaw), s=Math.sin(yaw);
    coverRect(xf.x+c*x+s*z,xf.z-s*x+c*z,width,depth,xf.y+.08,false,yaw);
  }
  clearGrass(0,0,w+.25,d+.25);
  const worn=district==='eastgate', terrace=district==='terrace';
  const garden=district==='garden', upscale=garden || district==='hills';
  const trim=worn ? 0x948771 : upscale ? 0xf2ead6 : 0xd9d7cf;
  const metal=worn ? 0x74422e : 0x42454a;
  const front=d/2, entry=w*.18, width=w+(terrace ? .1 : .84);
  const add=(m,x,y,z,sx,sy,sz,g='box',extra={})=>
    parts.push({g,m,p:[x,y,z],s:[sx,sy,sz],cast:true,...extra});
  const detail={tier:'detail',cast:false};
  const base=h+.18;
  add(trim,0,h+.09,0,width,.18,d+.84);
  if(variant==='flat') {
    add(roof,0,base+.08,0,width,.16,d+.8);
    for(const side of [-1,1]) {
      add(trim,0,base+.32,side*(front+.22),width,.38,.2);
      add(metal,0,base+.53,side*(front+.22),width,.07,.28);
      add(trim,side*(width/2-.1),base+.32,0,.2,.38,d+.3);
    }
    add(metal,-w*.25,base+.51,-d*.25,1.25,.72,1.1);
    add(0x81878b,-w*.25,base+.92,-d*.25,1.4,.12,1.25);
  } else {
    const hip=variant==='hip', rise=Math.min(3,d*(.17+seed*.08));
    add(roof,0,base,0,width,rise,d+.84,hip?'hipRoof':'ridgeRoof');
    add(metal,0,base+rise,0,width*(hip ? .49 : 1),.13,.2);
    for(const side of [-1,1]) add(metal,0,base,side*(front+.43),width,.12,.12);
    if(upscale || (!worn && seed>.58)) {
      // The smaller perpendicular gable dies into the main slope.
      const x=-w*.2, span=w*.39;
      add(roof,x,base+rise*.31,front*.6,span,rise*.62,front*.8+1.2,'prism');
      add(trim,x,base+rise*.29,front+1.21,span*.94,rise*.58,.05,'prism');
      for(let i=0;i<3;i++) add(metal,x,base+.22+i*.13,front+1.25,.85-i*.12,.07,.045,'box',detail);
    }
    if(!hip || seed>.5) {
      const x=w*.29, z=-d*.19;
      add({hex:worn?0x824a36:0x945c49,texType:'brick'},x,base+rise*.55,z,.78,rise*1.1,.85);
      add(metal,x,base+rise*1.1,z,.96,.15,1.03);
    }
  }

  const porch=Math.min(setback-.12,upscale?2.1:1.32);
  clearGrass(entry,front+setback/2,1.7,setback);
  clearGrass(entry,front+porch/2,upscale?3.8:2.3,porch);
  add(trim,entry,.035,front+porch/2,upscale?3.8:2.3,.07,porch);
  if(setback>porch+.16) add(worn?0x998e75:0xc3bfb6,entry,.018,front+(porch+setback)/2,1.65,.036,setback-porch);
  add(metal,entry,2.76,front+porch/2,upscale?4:2.65,.16,porch+.15);
  if(upscale) {
    for(const sign of [-1,1]) {
      const x=entry+sign*1.68, z=front+porch-.18;
      add(trim,x,1.34,z,.24,2.68,.24);
      add(0x928b7c,x,.32,z,.4,.64,.4);
      solids.push({b:[x-.2,x+.2,0,2.68,z-.2,z+.2],tag:'porch_post',climb:false});
    }
    if(variant!=='flat') add(roof,entry,3.17,front+porch/2,4.12,.68,porch+.2,'prism');
    if(h>3) add(trim,0,3.04,front+.15,w,.18,.23);
  }
  if(garden || (district==='standard' && ctx.garage)) {
    const x=-w*.26, span=Math.min(4.4,w*.4);
    clearGrass(x,front+setback/2,span+.13,setback);
    add(garden?0xbab3a4:0x878681,x,-.18,front+setback/2,span,.448,setback,'box',{recv:true,cast:false});
    for(const side of [-1,1]) add(trim,x+side*span/2,.04,front+setback/2,.13,.08,setback);
    for(let i=1;i<setback/1.5;i++) add(0x827d76,x,.046,front+i*1.5,span,.01,.03,'box',detail);
  }
  if(!worn) return;

  let state=Math.floor(seed*4294967296);
  const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<60;i++) {
    const x=(rand()-.5)*w, z=front+.26+rand()*(setback-.6);
    if(Math.abs(x-entry)<1.35) continue;
    const size=.48+rand()*.75;
    add([0x788538,0x657636,0xa29a52][i%3],x,0,z,size,.22+rand()*.49,size,'yardGrass',detail);
  }
  if(seed<.37) return;
  // Patched iron rails with the two gate leaves folded inward.
  const z=front+setback-.45;
  for(const sign of [-1,1]) {
    const start=entry+sign*1.34, end=sign*w/2, span=Math.abs(end-start);
    for(const x of [start,end]) add(metal,x,.62,z,.12,1.24,.12);
    for(const y of [.22,.97]) {
      add(metal,(start+end)/2,y,z,span,.07,.07);
      add(0x954b2a,start,y,z-.56,.07,.07,1.12);
    }
    for(let i=.29;i<span;i+=.29) add(rand()<.36?0xae5c35:0x594539,start+sign*i,.57,z,.045,1.03,.045,'box',detail);
    for(let i=1;i<=4;i++) add(metal,start,.57,z-i*.28,.055,1.13,.055,'box',detail);
    solids.push({b:[start-.04,start+.04,0,1.13,z-1.12,z],tag:'yard_fence',climb:true});
    solids.push({b:[Math.min(start,end),Math.max(start,end),0,1.13,z-.06,z+.06],tag:'yard_fence',climb:true});
  }
}
