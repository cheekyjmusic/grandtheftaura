import * as THREE from 'three';
import { indexWalk } from './cityStreetPlan.js';
import { roadAt, coverRect } from './groundCover.js';

// Keep each sidewalk in its road's stream group. Index the same upward-facing
// triangles for walking, with dropped ends across driveway and street mouths.
export function montWalks(parent,row,pts,H,material) {
  const pos=[],uv=[],colors=[],indices=[];
  const width=row.walkWidth, edge=row.halfW;
  const tone=new THREE.Color();
  function quad(a,b,c,d,color) {
    const i=pos.length/3;
    pos.push(...a,...b,...c,...d);
    tone.setHex(color);
    for(let j=0;j<4;j++) colors.push(tone.r,tone.g,tone.b);
    uv.push(0,0,1,0,1,1,0,1);
    indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  for(const side of [-1,1]) {
    const offsets=pts.map(({x,z},i)=>{
      const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)];
      const k=side/(Math.hypot(b.x-a.x,b.z-a.z)||1);
      return {x,z,nx:(b.z-a.z)*k,nz:(a.x-b.x)*k};
    });
    const open=offsets.slice(1).map((b,i)=>{
      const a=offsets[i],r=edge+width*.5;
      const x=(a.x+b.x+(a.nx+b.nx)*r)/2,z=(a.z+b.z+(a.nz+b.nz)*r)/2;
      if(roadAt(x,z,.34,row.id))return false;
      coverRect(x,z,width+.2,Math.hypot(b.x-a.x,b.z-a.z)+.1,H(x,z)+.26,false,Math.atan2(b.x-a.x,b.z-a.z));
      return true;
    });
    for(let i=0;i<open.length;i++) {
      if(!open[i])continue;
      const point=(j,r,dy=0)=>{
        const {x,z,nx,nz}=offsets[j],u=x+nx*(edge+r),v=z+nz*(edge+r);
        const ramp=open[j-1]===false || open[j]===false;
        return [u,H(u,v)+(ramp ? row.dy+.014 : row.dy+.132)+dy,v];
      };
      const a=side===1?i:i+1,b=side===1?i+1:i;
      const red=Math.hypot(pts[i].x+2837.5,pts[i].z-111)<38;
      const curb=red?0xae4234:0xb5ad9b;
      const paving=i%2?0xd9cdb6:0xd4c9b4;
      const [mx,,mz]=point(i,.85),[nx,,nz]=point(i+1,.85);
      const apron=row.entrances?.some(([x,z])=>Math.hypot(x-(mx+nx)/2,z-(mz+nz)/2)<1.45);
      const bands=row.name==='West Repetto Avenue'
        ? [[-.04,.15,curb],[.15,1.62,(apron || open[i-1]===false || open[i+1]===false)?paving:0x969254],[1.62,width,paving]]
        : [[-.04,.15,curb],[.15,width,paving]];
      for(const [r,t,col] of bands)
        quad(point(a,r),point(b,r),point(b,t),point(a,t),col);
      quad(point(a,-.04,-.3),point(b,-.04,-.3),point(b,-.04),point(a,-.04),curb);
      quad(point(a,width),point(b,width),point(b,width,-.35),point(a,width,-.35),0xa19a89);
    }
  }
  if(!indices.length)return;
  const geo=new THREE.BufferGeometry();
  for(const [key,data,size] of [['position',pos,3],['uv',uv,2],['color',colors,3]])
    geo.setAttribute(key,new THREE.Float32BufferAttribute(data,size));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  indexWalk(geo);
  const mesh=new THREE.Mesh(geo,material);
  mesh.receiveShadow=true;
  parent.add(mesh);
}
