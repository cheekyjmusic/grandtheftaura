import * as THREE from 'three';
import { roadStops } from './junctions.js';

let face, wear;
// Tileable fracture mask, signed slopes and patch wear in a single lookup.
// Walk short overlapping segments and their forks
// once at load, keeping the pavement shader to one mip-filtered lookup.
export function pavementWear() {
  if (wear) return wear;
  const n=512, data=new Uint8Array(n*n);
  let seed=4712;
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  function crack(x,z,heading,steps,radius) {
    for (let i=0;i<steps;i++) {
      const width=radius*(1-.78*i/steps);
      heading += (random()-.5)*.75;
      const dx=Math.sin(heading), dz=Math.cos(heading);
      for(let j=0;j<5;j++) {
        x+=dx; z+=dz;
        for(let u=Math.floor(x)-2;u<=x+2;u++) for(let v=Math.floor(z)-2;v<=z+2;v++) {
          const k=(u & 511) + (v & 511)*n;
          const alpha=Math.min(1,width+.52-Math.hypot(u-x,v-z));
          data[k]=Math.max(data[k],Math.round(alpha*255));
        }
      }
      if(radius>1 && random()<.11) crack(x,z,heading+(random()<.5?-1:1),6+random()*16,.83);
    }
  }
  for(let i=0;i<12;i++) crack(n*random(),n*random(),random()*Math.PI*2,16+random()*52,1.23);
  const packed = new Uint8ClampedArray(n*n*4);
  const field = Float32Array.from({length:32*32},random);
  const height = (x,y) => data[(x&511) + (y&511)*n];
  function mottling(x,y,f) {
    const ix=x>>f, iy=y>>f, tx=(x/(1<<f))-ix, ty=(y/(1<<f))-iy;
    const mask=(n>>f)-1;
    const value=(u,v)=>field[(v&mask)*32+(u&mask)];
    const row=v=>value(ix,v)*(1-tx)+value(ix+1,v)*tx;
    return row(iy)*(1-ty)+row(iy+1)*ty;
  }
  for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
    const i=(y*n+x)*4;
    packed[i]=height(x,y);
    packed[i+1]=128+.49*(height(x+1,y)-height(x-1,y));
    packed[i+2]=128+.49*(height(x,y+1)-height(x,y-1));
    packed[i+3]=150*mottling(x,y,7)+75*mottling(x,y,5)+30*mottling(x,y,4);
  }
  wear=new THREE.DataTexture(new Uint8Array(packed.buffer),n,n);
  wear.wrapS=wear.wrapT=THREE.RepeatWrapping;
  wear.magFilter=THREE.LinearFilter;
  wear.minFilter=THREE.LinearMipmapLinearFilter;
  wear.generateMipmaps=wear.needsUpdate=true;
  return wear;
}

function signFace() {
  if (face) return face;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=128;
  const ctx=canvas.getContext('2d');
  for(const [r,color] of [[68,'#edf1ec'],[64,'#bf211a']]) {
    ctx.beginPath();
    for(let i=0;i<8;i++) {
      const a=(i+.5)*Math.PI/4;
      ctx.lineTo(64+r*Math.cos(a),64+r*Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle=color;
    ctx.fill();
  }
  ctx.fillStyle='white';
  ctx.font='bold 41px Arial';
  ctx.textAlign='center';
  ctx.fillText('STOP',64,79,108);
  face=new THREE.CanvasTexture(canvas);
  face.colorSpace=THREE.SRGBColorSpace;
  return face;
}

export function addStopSigns(group,row,height) {
  if (!row.id?.startsWith('rd/') || typeof document === 'undefined') return;
  const stops=roadStops(row);
  if (!stops.length) return;
  const steel = new THREE.MeshStandardMaterial({color:0xb5bdc2,roughness:.36,metalness:.82});
  // Enamel keeps the lettering legible outside the highlight.
  const enamel = new THREE.MeshStandardMaterial({map:signFace(),alphaTest:.45,roughness:.27,metalness:.32});
  enamel.userData.noBump = enamel.userData.authoredPBR = true;
  const posts=new THREE.InstancedMesh(new THREE.CylinderGeometry(.038,.055,2.38,6),steel,stops.length);
  const panels=new THREE.InstancedMesh(new THREE.CircleGeometry(.56,8,Math.PI/8),steel,stops.length);
  const fronts=new THREE.InstancedMesh(new THREE.PlaneGeometry(1.04,1.04),
    enamel,stops.length);
  const bars=row.walks ? null : new THREE.InstancedMesh(new THREE.PlaneGeometry(.4,1).rotateX(-Math.PI/2),
    new THREE.MeshStandardMaterial({color:0xe5e1cd,polygonOffset:true,polygonOffsetFactor:-2}),stops.length);
  const m=new THREE.Matrix4();
  stops.forEach(({line:x,z,dir,width},i)=>{
    const verge=z+dir*(width+.63), y=height(x,verge);
    posts.setMatrixAt(i,m.makeTranslation(x,y+1.19,verge));
    panels.setMatrixAt(i,m.makeRotationY(dir*Math.PI/2).setPosition(x,y+2.32,verge));
    fronts.setMatrixAt(i,m.makeRotationY(-dir*Math.PI/2).setPosition(x-dir*.065,y+2.32,verge));
    if (!bars) return;
    const lane=z+dir*width/2;
    const slope=(height(x,lane+width/2)-height(x,lane-width/2))/width;
    m.makeRotationX(-Math.atan(slope)).scale(new THREE.Vector3(1,1,width-.64));
    bars.setMatrixAt(i,m.setPosition(x,height(x,lane)+.018,lane));
  });
  group.add(posts,panels,fronts);
  if (bars) group.add(bars);
}
