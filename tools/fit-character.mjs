import fs from 'node:fs';

// Welded local-space vertices and triangle islands from the open Blender mesh.
// The source atlas bakes ink, clothing and hair together. Retain UV islands for optional decals only.
const {points, faces, armUV, torsoUV} = JSON.parse(fs.readFileSync(new URL('./character-source.json', import.meta.url)));
const members = Object.fromEntries(Object.entries(faces).map(([k,f]) => [k,new Set(f.flat())]));
const clamp = x => Math.max(0,Math.min(1,x));
const mix = (a,b,t) => a+(b-a)*clamp(t);
const bell = (x,w) => Math.exp(-((x/w)**2));

export function fitBody(api,S,lod) {
  const {MeshAcc,armWeights,armSlant,legWeights,torsoWeights,bodyAO} = api;
  const profiles=api.makeBodyProfiles(S);
  const child = S.shape==='c', woman = S.shape==='f';
  // Transform each shared vertex once, including those along garment seams.
  const vertices = points.map(([forward,lateral,h],i) => {
    const side = lateral>.011 ? -1 : 1;
    const span = Math.abs(lateral-.011);
    if (members.head.has(i)) {
      const t = h-1.606;
      // Align chin, lip line, nose, eyelids and crown with the expression atlas.
      const levels = [0,.056,.089,.122,.214];
      const target = [-.025,child ? .0215:.0285,child ? .047:.056,child ? .087:.098,.215];
      let j=0;
      while(j<3 && t>levels[j+1]) j++;
      const y=mix(target[j],target[j+1],(t-levels[j])/(levels[j+1]-levels[j]));
      const jaw=bell(y-.005,.045), cheek=bell(y-.066,.034);
      let x=(.014+.063*(forward-.04)-lateral)*1.12;
      let z=(.029-forward)*1.04;
      if(woman) {
        x*=.964-.12*jaw+.025*cheek;
        z+=.008*jaw+.006*bell(y-.123,.018)+.008*bell(x,.016)*cheek;
      } else if(child) {
        x*=1.018-.14*jaw+.055*cheek;
        z+=.012*jaw+.014*bell(x,.021)*cheek+.006*bell(y-.12,.026);
      }
      // Fit the cranium inside the modular scalp and hats.
      const [rx,front,back]=api.headProfile(S.shape)(y,[]);
      const r=Math.hypot(x/rx,z/(z<0?front:back));
      const fit=mix(1,1/Math.max(.9,r), (y-.123)/.04);
      x*=fit; z*=fit;
      return {p:[x*S.headScale,.57+y*S.headScale,z*S.headScale],w:[[2,1]],
        uv:[.5+x/.22,.5+(y-.085)/.26]};
    }
    if (members.arm.has(i) && !members.torso.has(i)) {
      // Rotate the A-pose around each shoulder and rescale to the game's wrist.
      const a=span-.187, b=1.47-h;
      const d=(.512*a+.859*b)*1.095;
      const width=(.859*a-.512*b)*S.limb;
      const center=-.016+side*.026*clamp(d/.48);
      const depth=(center-forward)*S.limb;
      const radius=Math.hypot(width,depth);
      const fit=mix(Math.min(1,profiles.arm(d)[0]/Math.max(radius,.001)),1,(d-.53)/.045);
      const spread=(woman ? .038:child ? .017:0)*clamp((d-.22)/.25);
      const x=side*(S.shoulderX+armSlant(d)+width*fit+spread);
      return {p:[x,.44-d,depth*fit],w:armWeights(side,d),d,offset:side*spread};
    }
    if (members.torso.has(i)) {
      const y=h<1.47 ? .44+(h-1.47)*1.10 : .44+(h-1.47)*.89;
      const waist=bell(y-.15,.11), chest=bell(y-.35,.1);
      const width=woman ? .87-.1*waist+.14*bell(y,.09) : child ? .93+.09*waist : 1.04;
      const x=side*span*width;
      const z=(.024-forward-.04*side*span)*S.depth -
        (woman ? .022:child ? .006:0)*chest*clamp(forward/.07);
      return {p:[x,y,z],w:torsoWeights(x,y)};
    }
    const y=h<.8 ? -.88+h*.96 : -.112+(h-.8)*.49;
    const narrow=clamp((.83-h)/.35);
    const x=side*mix(span*(woman ? .96:child ? .95:1),.103+(span-.163)*.79,narrow);
    return {p:[x,y,(.018-forward-.006*side)*.94],w:legWeights(side,-.04-y)};
  });

  const body=new MeshAcc(true), outfit=new MeshAcc(true), shoes=new MeshAcc(true);
  function emit(acc, part, filter=()=>true) {
    const indices=new Map();
    const welded=new Map();
    for(const [f,face] of faces[part].entries()) {
      const tri=face.map(i=>vertices[i]);
      if(!filter(tri,f)) continue;
      const front=part==='head' && tri.every(v=>v.p[2]<-.018);
      const island=part==='arm'?armUV[f]:null;
      const ids=face.map((i,j)=>{
        const ink=island?.[j] || [0,0];
        const key=[i,front,...ink].join(',');
        if(indices.has(key)) return indices.get(key);
        const {p,w,uv,offset}=vertices[i], [x,y,z]=p;
        const crease=part==='pants' ? .91+.09*Math.cos(51*y+11*x) : 1;
        const shade=crease*(y>.54 ? 1 : bodyAO(x,y,z));
        const color=part==='pants' ? [0,shade,0] :
          part==='shoe' ? (y<-.85?[0,1,0]:[1,0,0]) : [shade,shade,shade];
        const tex=front ? uv : [.03,.03];
        const id=acc.vert(x-(acc===body?0:offset||0),y,z,...tex,...color,w);
        if(welded.has(i)) acc.seams.push([id,welded.get(i)]);
        welded.set(i,id);
        if(island && acc!==outfit) {
          acc.ink ||= [];
          acc.ink[id]=ink;
        }
        indices.set(key,id);
        return id;
      });
      acc.tri(...ids);
    }

  }

  // The original mitts end at the UV seam. Fit articulated wrist weights
  // and the game's individual fingers there, keeping item mounts unchanged.
  function arms(acc,from) {
    emit(acc,'arm',(tri,f)=>armUV[f] && tri.some(v=>v.d>=from));
    for (const side of [-1,1]) {
      const start=acc.count;
      const offset=acc===body ? side*(woman ? .038:child ? .017:0) : 0;
      const wx=side*(S.shoulderX+armSlant(.54));
      api.tube(acc,[.475,.515,.545,.558].map(d=>({
        p:[wx,.44-d,0],rx:.026*S.handScale,rz:.024*S.handScale,w:armWeights(side,d)
      })),{seg:10,capEnd:true});
      api.buildHand(acc,S,side,lod);
      acc.mapVerts(start,acc.count,(x,y,z)=>[x+offset,y,z]);
    }
  }
  function skin(acc,cover) {
    emit(acc,'head');
    arms(acc,cover.armFrom);
  }

  // Cut a continuous neckline and armholes through the source triangles.
  // Both halves use the same interpolated positions and joint weights.
  const seams=new Map();
  function torsoVertex(acc,v) {
    const key=[acc===body,...v.p.map(x=>x.toFixed(6))].join(',');
    if(seams.has(key)) return seams.get(key);
    const [x,y,z]=v.p;
    const shade=bodyAO(x,y,z);
    const tone=acc===body ? [shade,shade,shade] : [shade*(.92+.08*Math.sin(68*y+14*x)),0,0];
    const id=acc.vert(x,y,z,.03,.03,...tone,v.w);
    seams.set(key,id);
    if(acc===body && v.ink) (acc.ink ||= [])[id]=v.ink;
    return id;
  }
  // Subdivide near the collar so the trim follows a curve even where the
  // source tank was drawn across a single large triangle.
  function interpolate(a,b,t) {
    const blend=(u,v)=>u.map((n,k)=>mix(n,v[k],t));
    const weights=new Map();
    for(const [bone,w] of a.w) weights.set(bone,w*(1-t));
    for(const [bone,w] of b.w) weights.set(bone,(weights.get(bone)||0)+w*t);
    return {p:blend(a.p,b.p),w:[...weights],ink:a.ink && blend(a.ink,b.ink)};
  }
  function tailor(tri,depth) {
    if(depth && tri.some(v=>v.p[1]>.30)) {
      const [a,b,c]=tri;
      const ab=interpolate(a,b,.5),bc=interpolate(b,c,.5),ca=interpolate(c,a,.5);
      for(const piece of [[a,ab,ca],[b,bc,ab],[c,ca,bc],[ab,bc,ca]]) tailor(piece,depth-1);
      return;
    }
    for(const v of tri) {
      const [x,y,z]=v.p;
      const width=Math.abs(x)/(woman ? .87:child ? .93:1);
      const neck=y-(z<0 ? .415:.48)-.105*(width/.079)**2;
      const side=y-.326-.11*clamp((.175-width)/.045);
      v.cut=Math.max(neck,Math.min(side,width-.136));
    }
    for (const acc of [body,outfit]) {
      const polygon=[];
      for(let j=0;j<3;j++) {
        const a=tri[j],b=tri[(j+1)%3];
        if((a.cut>=0)===(acc===body)) polygon.push(a);
        if((a.cut>=0)!==(b.cut>=0)) {
          const t=a.cut/(a.cut-b.cut);
          polygon.push(interpolate(a,b,t));
        }
      }
      const ids=polygon.map(v=>torsoVertex(acc,v));
      for(let j=2;j<ids.length;j++) acc.tri(ids[0],ids[j-1],ids[j]);
    }
  }
  for(const [f,face] of faces.torso.entries()) {
    tailor(face.map((i,j)=>({...vertices[i],ink:torsoUV[f]?.[j]})),lod==='low'?1:2);
  }
  emit(body,'head');
  arms(body,-.1);
  emit(outfit,'pants');
  emit(shoes,'shoe');
  return {skin,body:body.build(),outfit:outfit.build(),shoes:shoes.build()};
}
