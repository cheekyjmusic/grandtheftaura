// Bake the stock HUD relief layer with the same terrain and road rows as gameplay.
import {deflateSync, crc32} from 'node:zlib';
import {writeFileSync} from 'node:fs';
import {state,world,ground} from './terrain-check.mjs';
import PLAN,{marsh,EXTENT as e,sstep,vnoise,GHOST_TOWN} from '../js/worldPlan.js';

const w=3072,h=Math.round(w*(e.maxZ-e.minZ)/(e.maxX-e.minX)),dx=(e.maxX-e.minX)/w,dz=(e.maxZ-e.minZ)/h;
const pixels=Buffer.alloc(w*h*4), heights=new Float32Array(w*h);
const X=i=>e.minX+(i+.5)*dx, Z=j=>e.minZ+(j+.5)*dz;
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const clamp=v=>Math.min(255,Math.max(0,Math.round(v)));
function paint(i,j,c,alpha=255){
  const k=(j*w+i)*4;
  pixels[k]=clamp(c[0]); pixels[k+1]=clamp(c[1]); pixels[k+2]=clamp(c[2]); pixels[k+3]=clamp(alpha);
}
for(let j=0;j<h;j++)for(let i=0;i<w;i++) heights[j*w+i]=ground(X(i),Z(j));
for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
  const k=j*w+i,y=heights[k],x=X(i),z=Z(j);
  if(Math.abs(x-marsh.x)<76 && Math.abs(z-marsh.z)<55 && y<marsh.y){
    paint(i,j,[57,79,61]); continue;
  }
  if(y<PLAN.SEA){
    if(y>-6.4)paint(i,j,[50,154,166],205*(1-sstep(-.2,6.4,-y)));
    continue;
  }
  const a=(heights[k+1]-heights[k-1])/(2*dx), b=(heights[k+w]-heights[k-w])/(2*dz);
  const slope=Math.hypot(a,b), R=PLAN.regionWeights(x,z,y);
  const noise=vnoise(x*.018,z*.018),grain=vnoise(i*.8,j*.8);
  let c=mix([63,98,66],[132,147,85],noise);
  c=mix(c,[42,99,67],R.jungle);
  c=mix(c,[209,168,104],R.desert);
  c=mix(c,mix([111,136,126],[220,230,222],sstep(43,53,y+noise*4)),R.alpine);
  c=mix(c,[112,105,90],Math.max(sstep(.45,1.3,slope),sstep(112,163,y)));
  c=mix(c,[178,91,55],R.desert*sstep(38,145,y));
  c=mix(c,[225,232,226],(1-R.desert)*sstep(R.jp?106:155,R.jp?148:192,y+noise*13)*(1-sstep(.7,1.6,slope)));
  c=mix(c,[222,203,153],R.shore);
  const light=.85+(.53*a+.38*b+.1)/Math.hypot(1,a,b)+(grain-.5)*.19;
  paint(i,j,c.map(v=>v*light));
}
function rect(x,z,width,depth,c){
  if(![x,z,width,depth].every(Number.isFinite))return;
  const i=Math.floor((x-e.minX)/dx),j=Math.floor((z-e.minZ)/dz);
  const a=Math.max(1,Math.round(width/dx)),b=Math.max(1,Math.round(depth/dz));
  for(let u=0;u<a;u++)for(let v=0;v<b;v++)paint(i+u-Math.floor(a/2),j+v-Math.floor(b/2),c);
}
function footprint(x,z,width,depth,yaw,color,round=false){
  const radius=Math.hypot(width,depth)/2, c=Math.cos(yaw),s=Math.sin(yaw);
  const left=Math.floor((x-radius-e.minX)/dx),right=Math.ceil((x+radius-e.minX)/dx);
  const top=Math.floor((z-radius-e.minZ)/dz),bottom=Math.ceil((z+radius-e.minZ)/dz);
  for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
    const u=X(i)-x,v=Z(j)-z;
    if(round ? Math.hypot(u,v)<Math.min(width,depth)/2 :
      Math.abs(u*c-v*s)<width/2 && Math.abs(u*s+v*c)<depth/2)paint(i,j,color);
  }
}
function line(points,c,width=6){
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1], [u,v]=points[i];
    const n=Math.ceil(Math.hypot(u-x,v-z)/dx);
    for(let j=0;j<n;j++)rect(x+(u-x)*j/n,z+(v-z)*j/n,width,width,c);
  }
}
for(const r of Object.values(PLAN.channels))
  for(let z=r.start;z<=r.end;z++)rect(r.x(z),z,r.width*1.55,5,[63,159,173]);
const street=[72,75,73],road=[192,180,146];
for(const r of world.ROADS){
  if(r.ns)for(const x of r.ns.at){
    let start=r.ns.c-r.ns.d/2;
    const end=r.ns.c+r.ns.d/2;
    for(const gap of r.ns.gaps?.filter(g=>g.x===x) || []){
      if(gap.from>start)rect(x,(start+gap.from)/2,r.ns.w,gap.from-start,street);
      start=gap.to;
    }
    if(end>start)rect(x,(start+end)/2,r.ns.w,end-start,street);
  }
  if(r.ew)for(const z of r.ew.at)rect(r.ew.c,z,r.ew.d,r.ew.w,street);
  if(r.pts)line(r.pts,r.id.startsWith('rd/la_hills_') ? (r.center?road:street) : road,2*r.halfW);
  if(r.pts && r.bulb)footprint(...r.pts.at(-1),2*r.bulb.r,2*r.bulb.r,0,street,true);
  if(r.at)rect(...r.at,r.w,r.d,street);
}
for(const r of world.PLACEMENTS){
  if(!r.at)continue;
  if(r.prefab==='prop_paddy'){
    rect(...r.at,r.w-2,r.d-2,[100,160,119]);
    continue;
  }
  const [x,z]=r.at;
  if(r.prefab==='college_track'){
    for(let dz=-88;dz<=88;dz+=3){
      const arc=Math.max(0,Math.abs(dz)-42.195);
      rect(x,z+dz,2*Math.sqrt(46.26**2-arc**2),4,[181,74,46]);
      if(arc<36.5)rect(x,z+dz,2*Math.sqrt(36.5**2-arc**2),4,[89,140,64]);
    }
    continue;
  }
  if(!r.prefab.startsWith('bld_') && !['mont_house','mont_shell','cathedral','la_home','la_apartments','palm_house','college_hall','tower','estate_house','kominka','machiya','house_walkin','runway','tokyo_hangar','train_station','airstrip_terminal'].includes(r.prefab))continue;
  if(r.prefab==='estate_house'){
    rect(x,z,36,24,[185,129,101]);
    rect(x,z-17,16,6,[69,177,189]);
    continue;
  }
  const c=125+vnoise(x,z)*75;
  const round=r.style==='round';
  footprint(x+4,z+5,r.w||10,r.d||10,r.ry||0,[56,62,58],round);
  footprint(x,z,r.w||10,r.d||10,r.ry||0,[c,c*.96,c*.87],round);
}
for(const r of world.WATER.filter(t=>t.id.endsWith('/pool'))){
  const [x0,x1,z0,z1]=r.bounds;
  rect((x0+x1)/2,(z0+z1)/2,x1-x0,z1-z0,[69,177,189]);
}
const base=PLAN.AIRFIELD;
rect((base.rx0+base.rx1)/2,base.rz,base.rx1-base.rx0,2*base.rh,street);
rect(base.spawnX,base.rz,48,45,[132,138,140]);
for(const [x,z] of [[650,-1233],[919,-1347]])rect(x,z,50,44,[132,138,140]);
for(const x of [721,763,805])rect(x,-1348,33,16,[109,112,104]);
for(let j=-2;j<=2;j++)for(const s of [-1,1])
  rect(GHOST_TOWN.x+s*22,GHOST_TOWN.z+j*27,16,16,[103,62,34]);
rect(PLAN.VOLCANO.x,PLAN.VOLCANO.z,38,32,[222,91,31]);
for(let z=PLAN.mountainRoad.to;z<=PLAN.mountainRoad.from;z++)rect(state.roadC(z),z,2*PLAN.mountainRoad.halfW,6,road);
for(let x=-470;x<=-196;x++)rect(x,state.ahRz(x),6,6,road);
const {x,southEnd,northEnd}=state.I88;
rect(x,(southEnd+northEnd)/2,18,northEnd-southEnd,street);
rect(x,(southEnd+northEnd)/2,2*state.I88.halfW,northEnd-southEnd,road);

// PNG Sub filter keeps the larger relief compact by storing the difference
// from the previous pixel in each channel.
const uint=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
function chunk(tag,data){
  const body=Buffer.concat([Buffer.from(tag),data]);
  return Buffer.concat([uint(data.length),body,uint(crc32(body))]);
}
const rows=Buffer.alloc(h*(4*w+1));
for(let j=0;j<h;j++){
  const start=j*4*w, out=start+j;
  rows[out]=1;
  for(let i=0;i<4*w;i++)rows[out+1+i]=pixels[start+i]-(i<4?0:pixels[start+i-4]);
}
writeFileSync('assets/relief.png',Buffer.concat([
  Buffer.from('89504e470d0a1a0a','hex'),
  chunk('IHDR',Buffer.concat([uint(w),uint(h),Buffer.from([8,6,0,0,0])])),
  chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))
]));
