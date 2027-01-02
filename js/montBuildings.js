import { montBuildings } from './montData.js';
// Sun-faded plaster, composition shingles and red clay tile.
const HOUSE_PALETTE={
  walls:[0xefe3cb,0xe1c8a7,0xdcd2bd,0xece8dc,0xc1c9bb,0xe2baa1,0xd6c3aa,0xf1ebd7],
  roofs:[0x63564c,0x625f58,0x8c5139,0x514e4d,0xac5d3a,0x76695c]
};

// The scan uses rotated street grids. Fit in local axes so long lots don't
// expand across their neighbours, then face the entrance toward the street.
function fit(points) {
  let best;
  for (let i=0; i<points.length; i++) {
    const [x,z]=points[i], [u,v]=points[(i+1)%points.length];
    if (x===u && z===v) continue;
    const ry=Math.atan2(z-v,u-x), c=Math.cos(ry), s=Math.sin(ry);
    let l=Infinity, r=-Infinity, a=Infinity, b=-Infinity;
    for (const [px,pz] of points) {
      const X=c*px-s*pz, Z=s*px+c*pz;
      l=Math.min(l,X); r=Math.max(r,X); a=Math.min(a,Z); b=Math.max(b,Z);
    }
    const w=r-l, d=b-a;
    if (!best || w*d < best.w*best.d) {
      best={ry,w,d,at:[(c*(l+r)+s*(a+b))/2,(c*(a+b)-s*(l+r))/2]};
    }
  }
  return best;
}

function streetIndex(roads) {
  const cells=new Map(), key=(x,z)=>Math.floor(x/64)*65536+Math.floor(z/64);
  for (const {pts:samples,halfW=5,name} of roads) {
    if (!samples) continue;
    // Terrain draping adds many interpolated samples. Straight runs have
    // exactly the same plan-view clearance as their two original endpoints.
    const pts=samples.filter(([x,z],i)=>{
      if (!i || i===samples.length-1) return true;
      const [a,b]=samples[i-1],[u,v]=samples[i+1];
      return Math.abs((x-a)*(v-z)-(z-b)*(u-x))>1e-8 || (x-a)*(u-x)+(z-b)*(v-z)<0;
    });
    for (let i=1; i<pts.length; i++) {
      const [x,z]=pts[i-1], [u,v]=pts[i], dx=u-x, dz=v-z;
      const length2=dx*dx+dz*dz;
      if (!length2) continue;
      const edge={name,x,z,dx,dz,length2,halfW,at:[x+dx/2,z+dz/2],ry:Math.atan2(-dz,dx),w:Math.sqrt(length2),d:halfW*2};
      for (let a=Math.floor((Math.min(x,u)-64)/64); a<=Math.floor((Math.max(x,u)+64)/64); a++)
        for (let b=Math.floor((Math.min(z,v)-64)/64); b<=Math.floor((Math.max(z,v)+64)/64); b++) {
          const k=a*65536+b;
          if (!cells.has(k)) cells.set(k,[]);
          cells.get(k).push(edge);
        }
    }
  }
  const nearby=(x,z)=>cells.get(key(x,z)) || [];
  const nearest=(x,z,only)=>{
    let distance=Infinity, angle=0,name;
    for (const e of nearby(x,z)) {
      if(only && e.name!==only)continue;
      const t=Math.max(0,Math.min(1,((x-e.x)*e.dx+(z-e.z)*e.dz)/e.length2));
      const dx=e.x+t*e.dx-x, dz=e.z+t*e.dz-z, gap=Math.hypot(dx,dz)-e.halfW;
      if (gap<distance) { distance=gap; name=e.name; angle=Math.atan2(dx,dz); }
    }
    return {distance,angle,name};
  };
  return {nearest,nearby};
}

const residential=new Set(['house','residential','detached','semidetached_house','terrace','bungalow','apartments']);
// A rectangular prefab can fill the notch in an L-shaped footprint. Find the
// shallowest separating axis and trim only the facing edges of those homes.
function separateHomes(homes,nearby,shells) {
  const sorted=homes.slice().sort((a,b)=>a.at[0]-b.at[0]);
  const radius=Math.max(...homes.map(r=>Math.hypot(r.w,r.d)/2));
  for (let i=0;i<sorted.length;i++) {
    const a=sorted[i];
    for (let j=i+1;j<sorted.length;j++) {
      const b=sorted[j];
      if (b.at[0]-a.at[0]>radius*2+1) break;
      separate(a,b,false);
    }
    for (const road of nearby(...a.at)) separate(a,road,true);
    for (const b of shells) {
      if (Math.max(Math.abs(a.at[0]-b.at[0]),Math.abs(a.at[1]-b.at[1]))>(a.w+a.d+b.w+b.d)/2+1) continue;
      // Keep courtyard space usable by testing the traced walls individually.
      for (const [k,[x,z]] of b.points.entries()) {
        const [u,v]=b.points[(k+1)%b.points.length];
        separate(a,{at:[(x+u)/2,(z+v)/2],w:Math.hypot(u-x,v-z),d:.01,ry:Math.atan2(z-v,u-x)},true);
      }
    }
  }
}

function separate(a,b,fixed) {
  const x=b.at[0]-a.at[0],z=b.at[1]-a.at[1];
  if (Math.max(Math.abs(x),Math.abs(z))>(a.w+a.d+b.w+b.d)/2+1) return;
  const f=Math.abs(Math.cos(a.ry-b.ry)),g=Math.abs(Math.sin(a.ry-b.ry));
  let depth=Infinity,nx,nz;
  for (const [r,t] of [[a,b],[b,a]]) {
    const c=Math.cos(r.ry),s=Math.sin(r.ry);
    for(const [u,v,span] of [[c,-s,r.w+t.w*f+t.d*g],[s,c,r.d+t.d*f+t.w*g]]) {
      const dot=x*u+z*v, overlap=span/2-Math.abs(dot)+.32;
      if (overlap<depth) {
        depth=overlap; nx=dot<0?-u:u; nz=dot<0?-v:v;
      }
    }
  }
  if (depth<=0) return;
  function trim(r,sign,amount) {
    const c=Math.cos(r.ry),s=Math.sin(r.ry);
    const wide=Math.abs(nx*c-nz*s)>Math.abs(nx*s+nz*c);
    const axis=wide?'w':'d',u=wide?c:s,v=wide?-s:c;
    const dot=sign*(nx*u+nz*v);
    const cut=Math.min(Math.max(0,r[axis]-4),amount/Math.abs(dot));
    r[axis]-=cut;
    r.at[0]-=Math.sign(dot)*u*cut/2;
    r.at[1]-=Math.sign(dot)*v*cut/2;
    return amount-cut*Math.abs(dot);
  }
  if (fixed) return trim(a,1,depth);
  const left=trim(a,1,depth/2);
  trim(a,1,trim(b,-1,depth/2+left));
}

export function montPlacements(roads,H) {
  const {nearest,nearby}=streetIndex(roads), rows=[];
  const boxes=montBuildings.map(([, , ,points])=>fit(points));
  const homes=[],shells=[];
  for (const [i,box] of boxes.entries()) {
    if (!box) continue;
    if (residential.has(montBuildings[i][0])) homes.push(box);
    else shells.push({...box,points:montBuildings[i][3]});
  }
  separateHomes(homes,nearby,shells);
  for (const [i,[type,name,height,points]] of montBuildings.entries()) {
    const box=boxes[i];
    if (!box || Math.min(box.w,box.d)<.05) continue;
    const [x,z]=box.at;
    let street=nearest(x,z);
    // Several deep lots have centroids nearer the rear lane than the front curb.
    if(residential.has(type) && x>-3020 && x<-2700 && Math.abs(z-51-(x+2700)*.255)<30) {
      const front=nearest(x,z,'West Repetto Avenue');
      const depth=Math.abs(Math.cos(front.angle-box.ry))>.707?box.d:box.w;
      if(depth>18 && front.distance-depth/2<12)street=front;
    }
    const turn=Math.round((street.angle-box.ry)/(Math.PI/2));
    box.ry+=turn*Math.PI/2;
    if (turn%2) [box.w,box.d]=[box.d,box.w];
    const {w,d,ry}=box, c=Math.cos(ry), s=Math.sin(ry);
    const ground=residential.has(type)?[]:points.map(([u,v])=>H(u,v));
    for (const u of [-w/2,0,w/2]) for (const v of [-d/2,0,d/2]) ground.push(H(x+c*u+s*v,z-s*u+c*v));
    const y=Math.max(...ground,H(x,z))+.04;
    const row={id:'mont/b'+i,...box,name,type,y,foundation:y-Math.min(...ground)+.2,validate:false};
    const doorX=x+c*w*.2+s*d/2, doorZ=z-s*w*.2+c*d/2;
    if (residential.has(type)) {
      const seed=(i*2654435761>>>0);
      const setback=Math.max(.4,Math.min(6,nearest(doorX,doorZ).distance-.8));
      Object.assign(row,{prefab:'mont_house',wall:HOUSE_PALETTE.walls[seed%HOUSE_PALETTE.walls.length],
        roof:HOUSE_PALETTE.roofs[(seed>>>8)%HOUSE_PALETTE.roofs.length],
        h:Math.max(3.4,height),floors:Math.max(1,Math.floor((height-.55)/2.95)),
        setback,drop:y-H(doorX+s*setback,doorZ+c*setback),
        variant:type==='apartments' || w>25 || d>25 ? 'flat' :
          (seed>>>12)%5===0 ? 'mission' : w>12 ? 'hip' : (seed>>>15)%2 ? 'cottage' : 'gable'});
    } else {
      Object.assign(row,{prefab:'mont_shell',h:height,plaza:i===82,
        outline:points.map(([u,v])=>[c*(u-x)-s*(v-z),s*(u-x)+c*(v-z)])});
    }
    if(row.prefab==='mont_house' && street.name==='West Repetto Avenue' && street.distance-d/2<16) {
      row.repetto=true;
      row.setback=Math.max(.5,Math.min(13,nearest(doorX,doorZ,street.name).distance-3));
      row.drop=y-H(doorX+s*row.setback,doorZ+c*row.setback)-.23;
      if(height>=7) Object.assign(row,{variant:'flat',floors:2});
    }
    // Anchor the pedestrian arch, not the building centre, to the street pin.
    if(i===1706) {
      const ry=Math.PI-Math.atan2(53.64,209.93);
      const at=[-2899-10.5*Math.sin(ry),9-10.5*Math.cos(ry)];
      Object.assign(row,{at,ry,repetto:true,variant:'courtyard',name:'2423 W Repetto Ave',
        w:17.6,d:22,h:7.15,floors:2});
    }
    rows.push(row);
  }

  // Blender has no tree points. Try front and back yards, rejecting any
  // candidate whose crown reaches another structure, roadway or tree.
  const buildings=rows.map(({at:[x,z],w,d,ry})=>({x,z,w,d,c:Math.cos(ry),s:Math.sin(ry)}));
  const trees=[];
  for (const row of rows) {
    if (row.prefab!=='mont_house' || row.variant==='courtyard') continue;
    const [x,z]=row.at, c=Math.cos(row.ry), s=Math.sin(row.ry);
    for (const side of [1,-1]) {
      const u=-row.w*.32, v=side*(row.d/2+3.8);
      const tx=x+u*c+v*s, tz=z-u*s+v*c;
      if (nearest(tx,tz).distance<2.4 || trees.some(({at})=>(at[0]-tx)**2+(at[1]-tz)**2<36)) continue;
      if (buildings.some(b=>Math.abs((tx-b.x)*b.c-(tz-b.z)*b.s)<b.w/2+2.7 &&
          Math.abs((tx-b.x)*b.s+(tz-b.z)*b.c)<b.d/2+2.7)) continue;
      trees.push({id:row.id+'/yard',prefab:trees.length%5?'prop_tree':'prop_palm',
        at:[tx,tz],y:H(tx,tz),s:.8+.15*Math.sin(x),variant:'oak',validate:false});
      break;
    }
  }
  const court=rows.find(r=>r.variant==='courtyard');
  // Fixed landmarks on the near verge, independent of the street sampling phase.
  for(const [id,u] of [['shade',7.2],['pole',-2.3]]) {
    const c=Math.cos(court.ry),s=Math.sin(court.ry);
    const at=[court.at[0]+u*c+13.55*s,court.at[1]-u*s+13.55*c];
    trees.push({id:court.id+'/'+id,at,y:H(...at)+.23,validate:false,
      ...(id==='shade'?{prefab:'prop_tree',variant:'oak',s:2.05}:{prefab:'prop_lamppost'})});
  }
  const entrances=rows.filter(r=>r.repetto).map(r=>{
    const courtEntry=r.variant==='courtyard',u=courtEntry?0:r.w*.2,v=courtEntry?13.6:r.d/2+r.setback+2.2;
    return [r.at[0]+u*Math.cos(r.ry)+v*Math.sin(r.ry),r.at[1]-u*Math.sin(r.ry)+v*Math.cos(r.ry)];
  });
  // Sample the grass verge by distance, keeping cross streets and corners clear.
  for(const road of roads.filter(r=>r.name==='West Repetto Avenue')) {
    road.entrances=entrances;
    for(const side of [-1,1]) {
      let next=side===1?12:18,run=0,n=0;
      for(let i=1;i<road.pts.length;i++) {
        const [x,z]=road.pts[i-1],[u,v]=road.pts[i],dx=u-x,dz=v-z,len=Math.hypot(dx,dz);
        if(run+len>=next && len) {
          const t=(next-run)/len,r=side*(road.halfW+.85)/len;
          const at=[x+t*dx-r*dz,z+t*dz+r*dx];
          const lamp=n++%4===1;
          next+=11;
          const along=(at[0]-court.at[0])*Math.cos(court.ry)-(at[1]-court.at[1])*Math.sin(court.ry);
          if(along>-7 && along<12 && Math.hypot(at[0]-court.at[0],at[1]-court.at[1])<19)continue;
          if(entrances.some(([a,b])=>Math.hypot(a-at[0],b-at[1])<1.65)) {
            at[0]+=2.8*dx/len;
            at[1]+=2.8*dz/len;
          }
          if(nearest(...at).distance<.7 || nearby(...at).some(e=>{
            if(e.name===road.name)return false;
            const a=at[0]-e.x,b=at[1]-e.z,k=Math.max(0,Math.min(1,(a*e.dx+b*e.dz)/e.length2));
            return Math.hypot(a-k*e.dx,b-k*e.dz)<e.halfW+2;
          }))continue;
          trees.push({id:'mont/'+road.id+'/'+side+'/'+n,at,y:H(...at)+.23,validate:false,
            ...(lamp?{prefab:'prop_lamppost'}:{prefab:'prop_tree',variant:'oak',s:1.08+.12*Math.sin(u)})});
        }
        run+=len;
      }
    }
  }
  // Pylon pivot in the Whittier/Concourse street grid.
  const c=Math.cos(.25),s=Math.sin(.25),at=[-2837.5+c*16-s*17,111+s*16+c*17];
  rows.push({id:'mont/garmar',prefab:'garmar_plaza',at,y:H(...at),ry:-.25,
    name:'GARMAR PLAZA',validate:false,cullR:170});
  return rows.concat(trees);
}
