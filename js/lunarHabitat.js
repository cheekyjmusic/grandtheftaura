import * as T from 'three';
import { randomStream, sun } from './lunarSurface.js';

const V=(x,y,z)=>new T.Vector3(x,y,z);
const steel=0x394755, dark=0x17212c, shell=0xe1e4df, gold=0xff9425, ice=0x87efff;
const angle=Math.PI/24;
const ring=(i,r,y)=>V(r*Math.sin(i*angle),y,24+r*Math.cos(i*angle));
const material=options=>new T.MeshBasicMaterial({fog:false,side:T.DoubleSide,...options});

// A static environment probe avoids six extra scene renders per frame.
function probe(){
  const faces=Array.from({length:6},(_,face)=>{
    const c=document.createElement('canvas');
    c.width=c.height=128;
    const g=c.getContext('2d');
    g.fillStyle=face===3?'#858790':'#061025';
    g.fillRect(0,0,128,128);
    if(face!==2 && face!==3){
      for(let x=0;x<128;x++){
        g.fillStyle='#afb4c1';
        g.fillRect(x,63-8*Math.abs(Math.sin(x*.055)*Math.cos(x*.16)),1,75);
      }
      g.fillStyle='#ddfbff';
      for(let x=5;x<128;x+=32)g.fillRect(x,36,24,3);
      g.fillStyle='#364756';
      g.fillRect(0,85,128,4);
    }
    return c;
  });
  const cube=new T.CubeTexture(faces);
  cube.colorSpace=T.SRGBColorSpace;
  cube.needsUpdate=true;
  return cube;
}

function deck(){
  const c=document.createElement('canvas');
  c.width=c.height=2048;
  const g=c.getContext('2d'),rand=randomStream(48);
  g.fillStyle='#151c27';g.fillRect(0,0,2048,2048);
  for(let j=0;j<32;j++)for(let i=0;i<32;i++){
    const x=i*64,y=j*64,l=42+Math.floor(rand()*7);
    g.fillStyle='rgb('+l+','+(l+9)+','+(l+20)+')';
    g.fillRect(x+1,y+1,63,63);
    g.fillStyle='#636c77';g.fillRect(x+1,y+1,63,1);
    g.fillStyle='#161e28';
    for(const dx of [5,59])for(const dy of [5,59])g.fillRect(x+dx,y+dy,2,2);
  }
  function pool(x,z,r,color){
    const u=1024+x*2048/56,v=1024+(z-24)*2048/56;
    const light=g.createRadialGradient(u,v,0,u,v,r*2048/56);
    light.addColorStop(0,color);light.addColorStop(1,'transparent');
    g.fillStyle=light;g.fillRect(0,0,2048,2048);
  }
  pool(0,24,19,'rgba(171,217,255,.32)');
  for(let i=0;i<16;i++)pool(23*Math.cos(i*Math.PI/8),24+23*Math.sin(i*Math.PI/8),8,'rgba(103,194,255,.28)');
  for(const s of [-1,1]){
    for(let j=0;j<4;j++)pool(s*(4.6+j*.94),46,2.2,'rgba(0,0,0,.66)');
    for(let j=0;j<3;j++)pool(s*(9+j*2.4),41,2.6,'rgba(0,0,0,.75)');
    pool(s*19,18,5,'rgba(0,0,0,.8)');
  }
  const map=new T.CanvasTexture(c);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=8;
  const mesh=new T.Mesh(new T.CircleGeometry(28,48),material({map}));
  mesh.rotation.x=-Math.PI/2;
  mesh.position.z=24;
  return mesh;
}

export function buildHabitat(root,solid){
  root.add(deck());
  const rand=randomStream(37);
  // Bake the static kit into one opaque batch and one glass batch.
  const hull=[],colors=[],glass=[];
  function tri(a,b,c,col,light=1){
    const array=col===null?glass:hull;
    array.push(a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z);
    if(col===null)return;
    const color=new T.Color(col).multiplyScalar(light);
    for(let i=0;i<3;i++)colors.push(color.r,color.g,color.b);
  }
  function batch(points,mat,shading){
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
    if(shading)geo.setAttribute('color',new T.Float32BufferAttribute(shading,3));
    geo.computeVertexNormals();
    root.add(new T.Mesh(geo,mat));
  }
  const unit=new T.BoxGeometry().toNonIndexed().attributes.position;
  function box(x,y,z,w,h,d,col,yaw=0){
    const corners=[];
    for(let i=0;i<unit.count;i++){
      const u=unit.getX(i)*w,v=unit.getZ(i)*d;
      corners.push(V(x+u*Math.cos(yaw)+v*Math.sin(yaw),y+unit.getY(i)*h,z+v*Math.cos(yaw)-u*Math.sin(yaw)));
    }
    for(let i=0;i<36;i+=3)tri(corners[i],corners[i+1],corners[i+2],col,
      col===ice?2.2:[.62,.8,1,.4,.84,.74][Math.floor(i/6)]);
  }
  function beam(a,b,r,col){
    const axis=b.clone().sub(a).normalize();
    const u=V(0,1,0).cross(axis).normalize().multiplyScalar(r);
    const v=axis.clone().cross(u);
    const offsets=[u,v,u.clone().negate(),v.clone().negate()];
    for(let i=0;i<4;i++){
      const s=offsets[i],t=offsets[(i+1)%4];
      const p=a.clone().add(s),q=a.clone().add(t),j=b.clone().add(t),k=b.clone().add(s);
      tri(p,q,j,col,.6);tri(p,j,k,col,.8);
    }
  }
  function sign(text,x,y,z,w,yaw=0){
    const c=document.createElement('canvas');
    c.width=1024;c.height=128;
    const g=c.getContext('2d');
    g.fillStyle='#101d2c';g.fillRect(0,0,1024,128);
    g.fillStyle='#ffab35';g.fillRect(0,0,22,128);
    g.fillStyle='#ebfbff';g.font='bold 84px sans-serif';g.textAlign='center';
    g.fillText(text,520,93,945);
    const map=new T.CanvasTexture(c);
    map.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Mesh(new T.PlaneGeometry(w,w/8),material({map}));
    mesh.position.set(x,y,z);mesh.rotation.y=yaw;
    root.add(mesh);
  }

  // Inset armoured panels and alternating transparent observation facets.
  function panel(a,b,c,window){
    const normal=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const l=.46+.45*Math.abs(normal.dot(sun))+.08*rand();
    tri(a,b,c,window?null:shell,l);
    beam(a,b,.095,steel);beam(b,c,.095,steel);beam(c,a,.095,steel);
  }
  for(let i=0;i<48;i++){
    const yaw=(i+.5)*angle;
    const p=ring(i,28,0),q=ring(i+1,28,0),m=p.clone().lerp(q,.5);
    const radial=(r,y,w,h,d,col)=>{
      const at=ring(i+.5,r,y);
      box(at.x,y,at.z,w,h,d,col,yaw);
    };
    if(i%2===0){
      radial(11.6,.02,.16,.02,.52,shell);
      radial(21.5,.02,.22,.02,.83,gold);
    }
    for(const r of [12,12.3,21,26])radial(r,.013,2*r*Math.tan(angle/2),.018,r===12?.14:.055,r===12?gold:0x849197);
    if(i!==0 && i!==47 && (i<21 || i>=27)){
      box(m.x,1.85,m.z,3.68,3.7,.22,null,yaw);
      radial(27.94,.48,3.68,1,.45,shell);
      radial(27.94,5.86,3.68,4.36,.45,steel);
      radial(27.94,5.17,3.56,2.05,.53,0x99a7b2);
      radial(27.94,7.35,3.56,1.1,.53,0xcbd5df);
      for(let k=0;k<4;k++)radial(27.94,4.65+.17*k,1.58,.074,.56,dark);
      radial(27.94,3.84,3.7,.32,.6,dark);
      radial(27.94,6.45,3.7,.6,.55,steel);
      radial(27.61,6.45,3.1,.08,.14,ice);
      radial(27.94,.85,3.7,.12,.55,gold);
      box(p.x,4,p.z,.34,8,.58,steel,i*angle);
      for(let j=0;j<4;j++){
        const a=p.clone().lerp(q,j/4),b=p.clone().lerp(q,(j+1)/4);
        solid(Math.min(a.x,b.x)-.19,Math.max(a.x,b.x)+.19,0,8,Math.min(a.z,b.z)-.19,Math.max(a.z,b.z)+.19);
      }
    }
    for(let row=0;row<6;row++){
      const point=(j,k)=>ring(j+(k%2)*.5,28*Math.cos(k*Math.PI/12),8+11*Math.sin(k*Math.PI/12));
      const a=point(i,row),b=point(i+1,row),c=point(i+row%2,row+1);
      panel(a,b,c,row===1 || (row===3 && i%4===1));
      if(row<5)panel(a,c,point(i+row%2-1,row+1),row===1 || row===4);
    }
    if(i%3===0){
      const a=ring(i,27.3,7.6),b=ring(i,6,18.1);
      beam(a,b,.19,dark);
      beam(ring(i,26,7.98),ring(i,17,12.4),.085,ice);
    }
  }
  for(const r of [5,5.4,10])for(let i=0;i<48;i++){
    const y=r>6?13:15;
    beam(ring(i,r,y),ring(i+1,r,y),.14,r===5.4?gold:ice);
    if(i%6===0)box(ring(i,r,y).x,y+1.6,ring(i,r,y).z,.06,3.2,.06,steel);
  }

  // The two portals replace chords in the circular pressure wall.
  const bayZ=24-28*Math.cos(3*angle),evaZ=24+28*Math.cos(angle);
  function gate(z,w,h,label){
    box(0,(8+h)/2,z,w,8-h,.85,steel);
    box(0,h,z,w,.13,1,ice);
    for(const side of [-1,1]){
      box(side*w/2,h/2,z,.52,h,1,dark);
      box(side*(w/2-.24),h/2,z,.09,h,1.05,ice);
      sign(label,0,(8+h)/2,z+side*.45,Math.min(w*.86,9),side===1?0:Math.PI);
    }
    solid(-w/2,w/2,h,8,z-.4,z+.4);
    const group=new T.Group();
    group.position.z=z;
    for(const side of [-1,1]){
      const leaf=new T.Group();
      const part=(x,y,width,height,d,color)=>{
        const mesh=new T.Mesh(new T.BoxGeometry(width,height,d),material({color}));
        mesh.position.set(x,y,0);leaf.add(mesh);
      };
      part(0,h/2,w/2,h,.22,0x647285);
      for(let i=1;i<6;i++)part(0,h*i/6,w/2,.045,.26,dark);
      part(-side*(w/4-.16),h/2,.28,h,.28,gold);
      part(0,h*.55,w*.32,.11,.28,ice);
      group.add(leaf);
    }
    root.add(group);
    return {group,z,w,h,open:0};
  }
  const bay=gate(bayZ,21.5,6.6,'SELENE   /   01');
  const eva=gate(evaZ,3.6,3.3,'EVA   /   02');
  for(const s of [-1,1]){
    box(s*2.76,4,evaZ,1.95,8,.88,shell);
    solid(s*1.8,s*3.75,0,8,evaZ-.44,evaZ+.44);
    box(s*1.38,.028,41,.09,.024,21,gold);
    for(let z=33;z<51;z+=2)box(s*1.19,.03,z,.15,.02,.65,ice);
    // Equipment banks, navigation displays, and sample containers.
    for(let j=0;j<3;j++){
      const x=s*(9+j*2.4),z=41;
      box(x,.55,z,2.3,1.1,1.25,steel);
      box(x,1.14,z,2.35,.13,1.35,shell);
      box(x,1.68,z,2.2,1.02,.18,dark);
      for(let k=0;k<17;k++){
        const h=.12+rand()*.56;
        box(x-.91+k*.11,1.3+h/2,z-.1,.066,h,.04,k%5?ice:gold);
      }
      solid(x-1.16,x+1.16,0,2.18,z-.68,z+.68);
    }
    for(let j=0;j<6;j++){
      const x=s*(18+(j%2)*1.65),z=17+Math.floor(j/2)*1.65,h=j%3?1.3:2.6;
      box(x,h/2,z,1.54,h,1.54,j%2?steel:0xb56528);
      for(const a of [-.51,.51])box(x+a,h/2,z,.12,h+.06,1.6,dark);
      box(x,h*.76,z,.72,.09,1.56,shell);
      solid(x-.8,x+.8,0,h,z-.8,z+.8);
    }
    for(let j=0;j<4;j++){
      const x=s*(4.6+j*.94);
      box(x,1.35,46,.91,2.7,1.1,steel);
      box(x,1.33,45.42,.8,2.45,.12,j?0x97a6ad:gold);
      box(x,2.2,45.34,.57,.13,.06,ice);
      for(let k=0;k<4;k++)box(x,.4+.08*k,45.34,.59,.035,.06,dark);
    }
    solid(s*4.1,s*7.9,0,2.7,45.3,46.6);
    sign('[ F ]   EVA SUIT',s*6,2.97,45.4,4.2,Math.PI);
    // Solar farm and approach beacons.
    for(let j=0;j<5;j++){
      const z=-16-j*8,x=s*39;
      box(x,2,z,.36,8,.36,steel);
      box(x,6,z,11,.24,5.8,0x192951);
      for(let k=-5;k<=5;k++)box(x+k,6.15,z,.05,.06,5.8,0x94bade);
      for(let k=-2;k<=2;k++)box(x,6.15,z+k,11,.06,.04,0x94bade);
    }
    box(s*9.8,.016,-91,.16,.03,176,shell);
    for(let z=-177;z<0;z+=6){
      box(s*10.65,.16,z,.4,.46,.65,steel);
      box(s*10.65,.43,z,.33,.1,.58,z>-35?gold:ice);
      box(s*7,.018,z,.7,.024,2,shell);
    }
  }
  box(0,-.069,-91,21,.13,178,dark);
  for(let z=-177;z<-5;z+=4)box(0,.006,z,20.9,.009,.05,0x536576);
  for(let i=-4;i<=4;i++)box(i*1.68,.02,-164,.84,.023,7,shell);
  for(let z=-176;z<-4;z+=9)box(0,.018,z,.29,.026,4,shell);
  batch(hull,material({vertexColors:true}),colors);
  batch(glass,material({color:0x487b99,transparent:true,opacity:.42,depthWrite:false,
    envMap:probe(),combine:T.MixOperation,reflectivity:.68}));
  return {bay,eva};
}
