import * as THREE from 'three';
import { definePrefabs } from '../worldkit.js';
import { coverRect } from '../groundCover.js';
import { montHeight } from '../montTerrain.js';
import { treeParts } from './trees.js';
import { GLASS } from './cityKit.js';
import lettering from '../garmarSigns.js';

// Metres along Whittier (east) and Concourse (south), relative to the
// intersection. The placement pivot is the orange pylon, off the carriageway.
const c=Math.cos(.25),s=Math.sin(.25);
const world=(u,v)=>[-2837.5+c*u-s*v,111+s*u+c*v];
const letters={};
function signGeometry(key) {
  if (!letters[key]) {
    const [vertices,indices]=lettering[key], geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    letters[key]=geo;
  }
  return letters[key];
}

definePrefabs({garmar_plaza:{kind:'building',oriented:true,validate:false,
  params:['at','y','ry'], build({xf}) {
    const parts=[],solids=[];
    const ground=(u,v)=>montHeight(...world(u,v))-xf.y;
    const charcoal=0x343638, cream=0xead9bd, glass=GLASS, white=0xf6f1e4;
    const part=(m,x,y,z,w,h,d,g='box',r=[0,0,0])=>
      parts.push({m,p:[x-16,y,z-17],s:[w,h,d],g,r,cast:h>.2,recv:true});
    function solid(x,z,w,d,b,t,tag='building') {
      solids.push({b:[x-16-w/2,x-16+w/2,b,t,z-17-d/2,z-17+d/2],tag,climb:tag==='sidewalk'});
    }
    function sign(key,x,y,z,m,yaw=Math.PI,k=1) {
      for(const [depth,color] of [[-.055,0x222325],[0,m]]) {
        parts.push({geometry:signGeometry(key),m:color,r:[0,yaw,0],s:[k,k,k],
          p:[x-16+Math.sin(yaw)*depth,y+(depth?-.035:0),z-17+Math.cos(yaw)*depth],cast:true});
      }
    }
    function paving(x,z,w,d,m,dy=.064) {
      coverRect(...world(x,z),w,d,xf.y+1,false,-.25);
      const nx=Math.ceil(w/5),nz=Math.ceil(d/5);
      for(let i=0;i<nx;i++) for(let j=0;j<nz;j++) {
        const u=x-w/2+(i+.5)*w/nx,v=z-d/2+(j+.5)*d/nz;
        const y=ground(u,v)+dy;
        part(m,u,y-.12,v,w/nx,.24,d/nz);
        if(dy>.15) solid(u,v,w/nx,d/nz,y-.25,y,'sidewalk');
      }
    }
    paving(78,35.2,128,46,0x555556);
    paving(-36,43,48,60,0x505253);
    paving(88,56,102,4,0xc7bca7,.21);
    paving(25,49.25,18,1.55,0xc7bca7,.2);
    for(const [lo,hi,v] of [[31,78,20],[31,78,31],[31,78,41],[86,136,22],[86,136,39],[-45,-17,57]]) {
      for(let u=lo;u<hi;u+=2.75) {
        part(white,u,ground(u,v)+.095,v,.105,.024,5);
        part(0xb5ad9f,u+1.35,ground(u,v-2)+.145,v-2,1.6,.16,.19);
      }
    }
    // The surveyed retail shell has projecting bays with alternating setbacks.
    for(const [a,b,v,count] of [[15.8,33.4,50.06,2],[37.4,55.6,58.3,3],[55.7,70.65,59.84,2],
      [70.7,92.2,58.19,3],[92.25,107.2,59.93,2],[107.25,128.7,58.37,2],[128.8,139.4,60,1]]) {
      const width=b-a, mid=(a+b)/2, y=.16;
      part(cream,mid,y+4.6,v-.09,width,1.86,.24);
      part(0xd39442,mid,y+3.55,v-.52,width,.52,1.1);
      part(0xad5933,mid,y+4.15,v-.67,width,.14,1.55,'box',[-.48,0,0]);
      for(let u=a+.13;u<b;u+=.28)
        part(0xbf7046,u,y+4.18,v-.67,.16,1.55,.16,'cyl',[1.09,0,0]);
      for(let n=0;n<count;n++) {
        const w=width/count,x=a+(n+.5)*w;
        part(glass,x,y+1.71,v-.13,w-.18,3.29,.19);
        part(0x78909a,x,y+2.93,v-.25,w-.25,.62,.06);
        for(let i=0;i<=5;i++) part(charcoal,x+(i/5-.5)*w,y+1.67,v-.3,.093,3.32,.1);
        for(const h of [.18,2.55,3.3]) part(charcoal,x,y+h,v-.3,w,.105,.11);
        part(white,x+.25,y+1.22,v-.4,.055,.64,.08);
        part(0xb9ad99,x-w/2,y+1.69,v-.46,.46,3.55,.83);
        if(a>34 || n===0) part([0xc14932,0x186974,0x274a73][n%3],x,y+3.7,v-1.12,w*.72,.39,.085);
      }
    }
    sign('pizza',28.7,4.08,48.57,0xff6713);
    // Wingstop is absent from the source layer. The drive aisles bound its pad.
    const tan=0xbf9b75;
    // Recess the shop interior behind the front and return glazing.
    part(tan,-30,4.98,32,30,3,24);
    part(tan,-30,.08,32,30,.58,24);
    part(tan,-33,1.93,35,24,3.1,18);
    part(tan,-44.92,1.93,32,.16,3.1,24);
    part(tan,-30,1.93,43.92,30,3.1,.16);
    part(tan,-15.08,1.93,42.3,.16,3.1,3.4);
    solid(-30,32,30,24,-.2,6.48);
    part(cream,-30,6.48,32,30.4,.21,24.4);
    part(0xc3a37d,-20,5.78,23.7,10.4,4.59,9.6);
    part(tan,-20,1.93,24.2,10.4,3.1,8.5);
    solid(-20,23.7,10.4,9.6,-.2,8.08);
    part(cream,-20,8.08,23.7,10.7,.22,9.9);
    for(let i=0;i<7;i++) {
      part(glass,-43.4+i*2.7,1.93,19.91,2.58,3.1,.12);
      part(charcoal,-43.4+i*2.7,2.88,19.8,2.72,.095,.16);
    }
    part(0x67574b,-35,3.64,19.42,19.7,.28,1.5);
    part(0x254237,-20,4.2,18.8,7.25,1.15,.18);
    sign('wings',-20,4.2,18.58,white);
    sign('wings',-14.62,4.35,23.8,white,Math.PI/2);
    for(let i=0;i<5;i++) {
      part(glass,-14.91,1.95,30+i*2.85,.18,3.12,2.72);
      part(charcoal,-14.78,2.91,30+i*2.85,.1,.1,2.89);
    }
    part(0x67574b,-14.49,3.64,36.2,1.45,.28,15.5);
    part(0x4b662f,-13.85,.62,35.5,1.25,1.15,14.5);
    solid(-13.85,35.5,1.25,14.5,0,1.2);
    for(const side of [-1,1]) for(let i=0;i<3;i++)
      part(0x244b70,-20+side*.38,6.88-i*.24,18.79,.98,.14,.14,'box',[0,0,-side*.48]);
    // Directory, hedge bed and clipped ficus along the restaurant frontage.
    part(0xcb6635,16,1.21,17,1.28,2.52,5.6);
    part(charcoal,16,6.4,17,.92,8.16,5.42);
    solid(16,17,1.28,5.6,-.1,10.5);
    for(const side of [-1,1]) {
      sign('plaza',16+side*.58,9.8,17,white,side*Math.PI/2);
      for(let i=0;i<5;i++) part([0xf0e4cf,0xc9874b,0x466d85,0xe9d9ba,0xb34234][i],16+side*.51,8.63-i*1.28,17,.12,1.16,4.96);
      sign('pizza',16+side*.68,8.63,17,0xf2631c,side*Math.PI/2,.59);
    }
    for(const [u,v,w] of [[18,15,9],[-30,17,27],[45,15,27],[106,15,32]]) {
      part(0x45612d,u,.51,v,w,.96,1.54);
      solid(u,v,w,1.54,-.1,.99);
      for(let i=0;i<w;i+=1.3)part(0x567631,u-w/2+i+.6,.93,v,1.77,.65,1.64,'sphere');
    }
    for(const [x,z] of [[-30,17],[-42,17],[-13.85,34],[39,15],[54,15],[99,15],[118,15]]) {
      for(const p of treeParts(Number(x>0),1.16,1.15,null)) parts.push({...p,p:[x-16,ground(x,z),z-17]});
      solid(x,z,.5,.5,-.22,4.5);

    }
    for(const side of [-1,1]) {
      const x=side*12.35,z=side*13.18,base=ground(x,z);
      part(0x686963,x,base+3.7,z,.24,7.5,.24,'cyl');
      solid(x,z,.24,.24,base,base+7.5);
      part(0x757878,x/2,base+6.95,z,12.5,.17,.17);
      for(const u of [side*2,side*8]) {
        part(charcoal,u,base+6.24,z,.54,1.55,.45);
        for(let i=0;i<3;i++) part([0xe0412d,0x70532a,0x204638][i],u,base+6.71-i*.47,z+side*.24,.34,.34,.14,'sphere');
      }
      part(0x205890,side*5,base+6.44,z,3.12,.55,.12);
      sign('street',side*5,base+6.44,z+side*.14,white,side===1?0:Math.PI);
      sign('street',side*5,base+6.44,z-side*.14,white,side===1?Math.PI:0);
      part(0x205890,x,base+5.45,z-side*1.55,.12,.52,3.1);
      sign('whittier',x+side*.15,base+5.45,z-side*1.55,white,side*Math.PI/2);
    }
    return {parts,solids};
  }
}});
