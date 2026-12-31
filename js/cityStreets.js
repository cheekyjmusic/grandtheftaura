import * as THREE from 'three';
import { indexWalk } from './cityStreetPlan.js';
import { cityStopSetback } from './junctions.js';

// Keep the concrete, tactile tiles and weathered paint in spatial batches.
// Quads use independent vertices for sharp panel edges and face colors.
function surface(group, mat, name) {
  const bins = new Map(), tint = new THREE.Color();
  function quad(a,b,c,d,color=0xffffff) {
    const key = Math.floor(a[0]/160)+','+Math.floor(a[2]/160);
    let bin = bins.get(key);
    if (!bin) bins.set(key,bin={positions:[],colors:[],uv:[],indices:[]});
    const n = bin.positions.length/3;
    bin.positions.push(...a,...b,...c,...d);
    bin.indices.push(n,n+1,n+2,n,n+2,n+3);
    const u = Math.hypot(b[0]-a[0],b[2]-a[2]), v = Math.hypot(d[0]-a[0],d[2]-a[2],d[1]-a[1]);
    bin.uv.push(0,0,u,0,u,v,0,v);
    if (mat.vertexColors) {
      tint.setHex(color);
      for (let i=0;i<4;i++) bin.colors.push(tint.r,tint.g,tint.b);
    }
  }
  function finish(indexFloor) {
    for (const {positions,colors,uv,indices} of bins.values()) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
      if (colors.length) geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      if (indexFloor) indexWalk(geo);
      const mesh = new THREE.Mesh(geo,mat);
      mesh.name = name;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  return {quad,finish};
}

const depth = 2.45;
const slabs = [0xd8d3c8,0xd2cec4,0xc9c5ba,0xddd8ce,0xd6cfc2];

export function buildCityStreets(group,row,height,mats) {
  const concrete = surface(group,mats.concrete,'Sidewalk panels');
  const tactile = surface(group,mats.tactile,'Curb warnings');
  const white = surface(group,mats.white,'Crosswalks and lanes');
  const gold = surface(group,mats.gold,'Double center lines');
  const marked = new Set();

  for (const {alongZ,side,center,from,to,tree,lift,squareStart,squareEnd} of row.walks) {
    const half = (alongZ ? row.ns : row.ew).w/2;
    const edge = center+side*half;
    const point = (t,u,y) => {
      const x=alongZ ? u : t, z=alongZ ? t : u;
      return [x,height(x,z)+y,z];
    };
    // All geometry below uses distance along the road and offset into the lot.
    const walk = (t,u,y) => point(t,edge+side*u,y);
    const face = (batch,a,b,c,d,color) => {
      if (alongZ === (side===1)) batch.quad(a,b,c,d,color);
      else batch.quad(b,a,d,c,color);
    };
    function panel(a,b,u,v,ya,yb,color,innerA=ya,innerB=yb) {
      face(concrete,walk(a,u,ya),walk(b,u,yb),walk(b,v,innerB),walk(a,v,innerA),color);
    }
    const top = .16;
    const first = squareStart ? from : from+depth, last = squareEnd ? to : to-depth;
    face(concrete,walk(last,depth,-.03),walk(first,depth,-.03),
      walk(first,depth,top),walk(last,depth,top),0xa8a297);
    // Mitred corners and sloped curb cuts. The warning surface shares the
    // ramp's slope and leads directly to the crossing at the curb.
    for (const dir of [1,-1]) {
      const start = dir===1 ? from : to;
      const at = (t,u,y) => walk(start+dir*t,u,y);
      const ramp = (batch,a,b,c,d,color) => dir===1 ? face(batch,a,b,c,d,color) : face(batch,b,a,d,c,color);
      const rampTop = u => .028 + .132*u/depth;
      const square = dir===1 ? squareStart : squareEnd;
      ramp(concrete,at(0,0,top),at(1.15,0,top),at(2.7,depth,top),at(square?0:depth,depth,top),0xccc7bb);
      if (square) ramp(concrete,at(0,depth,-.03),at(0,0,-.03),at(0,0,top),at(0,depth,top),0xafa99e);
      ramp(concrete,at(1.15,0,top),at(2,0,.028),at(3,depth,top),at(2.7,depth,top),0xd3cec1);
      ramp(concrete,at(2,0,.028),at(4.1,0,.028),at(4.1,depth,top),at(3,depth,top),0xd7cfbd);
      ramp(concrete,at(4.1,0,.028),at(5,0,top),at(5,depth,top),at(4.1,depth,top),0xccc7bb);
      ramp(tactile,at(2.36,.12,rampTop(.12)+.009),at(4,.12,rampTop(.12)+.009),
        at(4,.76,rampTop(.76)+.009),at(2.36,.76,rampTop(.76)+.009));
      for (const [a,b,h,k] of [[0,1.15,top,top],[1.15,2,top,.028],[2,4.1,.028,.028],[4.1,5,.028,top]]) {
        ramp(concrete,at(a,0,-.03),at(b,0,-.03),at(b,0,k),at(a,0,h),0xafa99e);
      }
    }
    function run(a,b,heaveA=0,heaveB=0) {
      const count = Math.max(1,Math.round((b-a)/2.1));
      for (let i=0;i<count;i++) {
        const t = a+(b-a)*i/count, end = a+(b-a)*(i+1)/count;
        const h = top+(i===0 ? heaveA : 0), k = top+(i===count-1 ? heaveB : 0);
        const tint = slabs[Math.abs(Math.floor(center+t*13))%slabs.length];
        panel(t,end-.027,.19,depth,h,k,tint,top,top);
        panel(end-.027,end,.19,depth,k,k,0x676055,top,top);
        if (h>top || k>top) face(concrete,walk(t,.19,top-.02),walk(end,.19,top-.02),
          walk(end,.19,k),walk(t,.19,h),0x867768);
      }
    }
    if (tree !== undefined) {
      // Lift adjacent slabs at the tree well. A dark exposed edge shows
      // beneath the displaced concrete where roots break the joint.
      const a = tree-.68, b = tree+.68;
      run(from+5,a,0,lift);
      run(b,to-5,lift*.65,0);
      panel(a,b,.19,1.68,.131,.131,0x514333);
      panel(a,b,1.68,depth,top+lift*.5,top+lift*.32,0xbcb4a8,top,top);
      face(concrete,walk(a,1.68,.13),walk(b,1.68,.13),walk(b,1.68,top+lift*.32),
        walk(a,1.68,top+lift*.5),0x867768);
      for (const [t,h,dir] of [[a,lift,1],[b,lift*.65,-1]]) {
        const lo = dir>0 ? .19 : 1.68, hi = dir>0 ? 1.68 : .19;
        const lip = u => top+h*(depth-u)/(depth-.19);
        face(concrete,walk(t,lo,.13),walk(t,hi,.13),walk(t,hi,lip(hi)),walk(t,lo,lip(lo)),0x867768);
      }
    } else run(from+5,to-5);

    for (let t=from+5;t<to-5;t+=3) {
      const end = Math.min(t+3,to-5);
      const red = t<from+8 || end>to-8;
      const color = red ? 0xae4034 : 0xb3afa5;
      panel(t,end,0,.19,top,top,color);
      face(concrete,walk(t,0,-.03),walk(end,0,-.03),walk(end,0,top),walk(t,0,top),color);
    }
    const key = [alongZ,center,from].join('/');
    if (marked.has(key)) continue;
    marked.add(key);
    function stripe(batch,a,b,u,v) {
      const p = (t,w) => point(t,center+w,.019);
      if (alongZ) batch.quad(p(a,u),p(b,u),p(b,v),p(a,v));
      else batch.quad(p(b,u),p(a,u),p(a,v),p(b,v));
    }
    for (const dir of [1,-1]) {
      const mid = dir===1 ? from+3 : to-3;
      const n = Math.round(half*2/1.1), pitch = half*2/n;
      for (let i=0;i<n;i++) {
        const u = (i+.5)*pitch-half;
        stripe(white,mid-1.38,mid+1.38,u-.28,u+.28);
      }
      // Flat crossings need only one quad per boundary. Drape the boundary
      // over the grade where the east-west roads span hillside terraces.
      const flat = Math.abs(point(mid,center-half,0)[1]-point(mid,center+half,0)[1])<.001;
      for (const s of [-1,1]) {
        const t = mid+s*1.5;
        if (flat) stripe(white,t-.08,t+.08,-half,half);
        else for (let i=0;i<n;i++) stripe(white,t-.08,t+.08,i*pitch-half,(i+1)*pitch-half);
      }
      // Follow the hillside grade across the controlled approach lanes.
      if (!alongZ) {
        const line = dir===1 ? from+cityStopSetback : to-cityStopSetback;
        const count = flat ? 1 : Math.ceil(half);
        const start = dir===1 ? -half+.32 : .32;
        const dy = (half-.64)/count;
        for (let i=0;i<count;i++) stripe(white,line-.2,line+.2,start+i*dy,start+(i+1)*dy);
      }
      // Two through lanes in each direction.
      const step = Math.abs(point(from,center,0)[1]-point(to,center,0)[1])<.001 ? to-from : 2;
      for (let a=from+5.5;a<to-5.5;a+=step) {
        stripe(gold,a,Math.min(to-5.5,a+step),dir*.15-.065,dir*.15+.065);
      }
      for (let a=from+6;a<to-6;a+=5.8) {
        stripe(white,a,Math.min(to-5.6,a+2.45),dir*half*.5-.07,dir*half*.5+.07);
      }
    }
  }
  concrete.finish(true);
  for (const batch of [tactile,white,gold]) batch.finish();
}
