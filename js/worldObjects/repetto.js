import * as THREE from 'three';
import { positions,indices } from './repettoArch.js';
import { addBuildingShell } from './cityKit.js';
import { signBoxMaterials } from '../worldkit.js';
import { coverRect } from '../groundCover.js';
import { montHeight } from '../montTerrain.js';

export function courtyard({xf,h,foundation}) {
  const parts=[],solids=[],doors=[];
  const c=Math.cos(xf.ry),s=Math.sin(xf.ry);
  const world=(x,z)=>[xf.x+c*x+s*z,xf.z-s*x+c*z];
  const box=(m,x,y,z,w,t,d)=>parts.push({m,p:[x,y,z],s:[w,t,d],g:'box',cast:true,recv:true});
  function block(m,x,y,z,w,t,d,floor=false) {
    box(m,x,y,z,w,t,d);
    solids.push({b:[x-w/2,x+w/2,y-t/2,y+t/2,z-d/2,z+d/2],
      tag:floor?'building_floor':'building',climb:floor});
  }
  const plaster={hex:0xffefcc,roughness:.94},trim=0xfff9e8,iron=0x383432;
  function wing(x,z,w,d,main) {
    const mesh=[],hulls=[],windows={f:[],b:[],l:[],r:[]};
    const pane=(face,u,y)=>windows[face].push({x:u,y,w:1.08,h:1.52});
    for(const y of [2.18,5.68]) {
      if(main) {
        for(const u of [-1.85,2.05])pane('f',u,y);
        pane('l',2.75,y);
        for(const u of [-5,0,5])pane('r',u,y);
      } else if(y>3) pane('f',.45,y);
      for(const u of [-w/4,w/4])pane('b',u,y);
    }
    const entries=main?[0,3.45].map(base=>({face:'l',x:-2.35-z,w:1.14,h:2.31,base})):
      [-1.15,1.12].map(u=>({face:'f',x:u,w:1.09,h:2.3}));
    addBuildingShell(mesh,hulls,{w,d,h:h-.19,wall:plaster,windows,frame:trim,
      doors:entries,doorColor:0x353234});
    for(const p of [...mesh,...mesh.doors]) {p.p[0]+=x;p.p[2]+=z;}
    for(const {b} of hulls) {b[0]+=x;b[1]+=x;b[4]+=z;b[5]+=z;}
    parts.push(...mesh);
    doors.push(...mesh.doors);
    solids.push(...hulls);
    block(0xaa9984,x,-foundation/2,z,w,foundation,d,true);
    block(trim,x,h-.095,z,w+.34,.19,d+.34,true);
    block(0xdbceb6,x,3.37,z,w,.16,d,true);
    coverRect(...world(x,z),w,d,xf.y+.08,false,xf.ry);
    for(const {x:u,y} of windows.f) {
      const front=z+d/2+.14;
      for(const dx of [-.23,0,.23])box(trim,x+u+dx,y,front,.027,1.43,.025);
      for(const dy of [-.35,0,.35])box(trim,x+u,y+dy,front,.99,.026,.025);
    }
    if(main)for(const {x:u,y} of windows.l) {
      for(const dz of [-.67,.67])box(iron,x-w/2-.14,y,z+u+dz,.05,1.52,.25);
      for(const dz of [-.24,0,.24])box(trim,x-w/2-.14,y,z+u+dz,.03,1.45,.03);
      for(const dy of [-.35,0,.35])box(trim,x-w/2-.14,y+dy,z+u,.03,.03,1);
    }
  }
  // The street elevation is a single broad wall. The return sits behind the stair.
  wing(4.6,-2.15,7.8,15.3,true);
  wing(-1.88,-7.1,4.62,5.4,false);
  for(const x of [1.55,4.7,7.65])box(iron,x,.46,5.64,.72,.14,.05);
  for(const [x,y,w] of [[1.1,2.04,.26],[1.55,1.9,.43],[2,1.98,.27]]) {
    box(iron,x,y,5.71,w,.43,.19);
    box(0xb6ae98,x,y+.1,5.815,w*.7,.034,.02);
  }
  box(0x554f43,1.09,3.48,5.65,.62,1.03,.06);
  if(typeof signBoxMaterials==='function') {
    for(const [i,label] of ['2421','2421½','2423','2423½'].entries())
      box(signBoxMaterials(label,'#554f43','#fff3cf')[4],1.09,3.84-i*.24,5.69,.57,.21,.015);
  }

  // Terracotta treads climb across the courtyard to a sheltered landing.
  block(0xbcb2a2,-1.77,-.47,-2.42,4.89,1.04,3.98,true);
  const tile=0x99513f;
  for(let i=0;i<19;i++) {
    const x=-4.12+(i+.5)*.193,y=.05+(i+1)*3.4/19;
    block(tile,x,y-.09,-2.35,.194,.18,1.38,true);
  }
  block(tile,.06,3.36,-2.35,1.2,.18,1.38,true);
  const rail=new THREE.Shape();
  rail.moveTo(-4.12,0);
  rail.lineTo(-4.12,1.06);
  rail.lineTo(-.45,4.43);
  rail.lineTo(.56,4.43);
  rail.lineTo(.56,3.16);
  rail.bezierCurveTo(-1.1,3.14,-2.15,1.6,-2.55,0);
  rail.closePath();
  for(const z of [-3.16,-1.66]) {
    parts.push({geometry:new THREE.ExtrudeGeometry(rail,{depth:.14,bevelEnabled:false}),
      m:plaster,p:[0,0,z],cast:true,recv:true});
    parts.push({g:'box',m:tile,p:[-2.285,2.755,z+.07],s:[5,.065,.18],
      r:[0,0,Math.atan2(3.37,3.67)],cast:true});
    box(tile,.055,4.46,z+.07,1.02,.065,.18);
  }

  // Keep the open gate on the pin. The brick arches flank the concrete walk.
  const end=11.5,gate=10.5;
  const drop=xf.y-montHeight(...world(0,end))-.23;
  const grade=z=>.05-drop*Math.max(0,z-5)/(end-5);
  for(let i=0;i<24;i++) {
    const z=-.5+(i+.5)*.5,top=grade(z);
    const x=-.72*Math.min(1,Math.max(0,(9-z)/4));
    block(0xc9c2af,x,top-.65,z,1.6,1.3,.5,true);
    coverRect(...world(x,z),1.62,.51,xf.y+top,false,xf.ry);
  }
  const base=grade(gate);
  for(const [x,width] of [[-3,2.35],[4.77,7.4]]) {
    parts.push({g:'box',m:0x789441,p:[x,(grade(5.7)+base)/2-.117,8.1],
      s:[width,.16,4.8],r:[Math.atan(drop/(end-5)),0,0],recv:true});
    coverRect(...world(x,8.1),width,4.8,xf.y+.05,false,xf.ry);
  }
  const arch=new THREE.BufferGeometry();
  arch.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  arch.setIndex(indices);
  const bricks=arch.toNonIndexed();
  bricks.computeVertexNormals();
  for(const center of [-2.94,5.05]) {
    parts.push({geometry:bricks,m:0xad6149,p:[center,base,gate],cast:true,recv:true});
    // Mortar on both faces follows the 23 radial brick courses.
    for(let j=0;j<=23;j++) {
      const a=j*Math.PI/23;
      parts.push({g:'box',m:0xc5a793,p:[center+1.005*Math.cos(a),base+1.93+1.005*Math.sin(a),gate],
        s:[.288,.014,.363],r:[0,0,a],recv:true});
    }
    solids.push({b:[center-1.15,center+1.15,base+2.55,base+3.08,gate-.18,gate+.18],tag:'building',climb:false});
    for(const side of [-1,1]) {
      const x=center+side*1.015;
      block(0xc7a28b,x,base+.82,gate,.29,2.22,.32);
      for(let j=-3;j<20;j++)
        box([0x9a5040,0xb46c52,0xa55b44][(j+3)%3],x,base+(j+.5)*.0965,gate,.31,.088,.36);
    }
  }
  // Pair of bowed rails and pickets per panel, leaving both arches unobstructed.
  for(const [a,b] of [[-1.79,-.85],[.85,2.37],[2.37,3.9],[6.2,8.55]]) {
    const n=Math.ceil((b-a)/.145),step=(b-a)/n;
    const bow=t=>1.34+.21*Math.sin(Math.PI*t);
    for(let i=0;i<=n;i++) {
      const u=a+i*step,height=bow(i/n),w=(i===0||i===n) ? .065 : .026;
      box(iron,u,base+height/2,gate,w,height+.27,w);
      if(i===n)continue;
      const dy=bow((i+1)/n)-height;
      for(const offset of [0,-.23])
        parts.push({g:'box',m:iron,p:[u+step/2,base+height+dy/2+offset,gate],
          s:[Math.hypot(step,dy)+.008,.042,.045],r:[0,0,Math.atan2(dy,step)]});
    }
    box(iron,(a+b)/2,base+.06,gate,b-a,.047,.048);
    solids.push({b:[a,b,base-.4,base+1.6,gate-.05,gate+.05],tag:'fence',climb:false});
  }
  return {parts,solids,doors};
}
