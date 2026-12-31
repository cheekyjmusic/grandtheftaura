import * as T from 'three';

const {smoothstep, clamp} = T.MathUtils;
const half = 400, step = 2, count = half * 2 / step;
const heights = new Float32Array((count+1)**2);
export const EVA_RANGE = 220;
export const sun = new T.Vector3(-.8,.46,.38).normalize();

export function randomStream(seed) {
  return () => ((seed = Math.imul(seed,1664525) + 1013904223 >>> 0) / 4294967296);
}

// PlaneGeometry splits each cell along the bottom-left to top-right diagonal.
export function surfaceY(x,z) {
  const u = clamp((x+half)/step,0,count-.001), v = clamp((z+half)/step,0,count-.001);
  const a = Math.floor(u), b = Math.floor(v), i = a+b*(count+1);
  const f = u-a, g = v-b, p = heights[i+1], q = heights[i+count+1];
  return f+g <= 1 ? heights[i]*(1-f-g)+p*f+q*g : heights[i+count+2]*(f+g-1)+p*(1-g)+q*(1-f);
}

function clearance(x,z) {
  return Math.min(Math.hypot(x,z-24)-30,Math.max(Math.abs(x)-12,-z-180,z));
}

// Smooth value noise at several scales breaks up the distant crater walls.
function noise(x,z) {
  const a=Math.floor(x),b=Math.floor(z);
  const seed=(i,j)=>{
    const n=Math.sin(i*127.1+j*311.7)*43758.5453;
    return n-Math.floor(n);
  };
  const u=smoothstep(x-a,0,1),v=smoothstep(z-b,0,1);
  const row=j=>seed(a,j)*(1-u)+seed(a+1,j)*u;
  return row(b)*(1-v)+row(b+1)*v;
}

export function buildSurface(root) {
  const rand = randomStream(1729);
  const terrain = new T.PlaneGeometry(half*2,half*2,count,count).rotateX(-Math.PI/2);
  const pos = terrain.attributes.position;
  const craters = Array.from({length:115},()=>[rand()*640-320,rand()*640-320,6+rand()**2*35]);
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i), z=pos.getZ(i), d=clearance(x,z);
    const ridge = noise(x/44,z/44);
    let y = ridge*4 + noise(x/12,z/12)*1.3 - 1.5 + (rand()-.5)*.28;
    for(const [cx,cz,r] of craters){
      if(Math.abs(cx-x)>1.5*r || Math.abs(cz-z)>1.5*r) continue;
      const t=Math.hypot(x-cx,z-cz)/r;
      y += r*(.12*Math.exp(-((t-1)**2)*32) - .24*(1-smoothstep(t,.12,1)));
    }
    const relief=14+ridge*32+noise(x/16,z/16)*10+noise(x/5,z/5)*4;
    const corridor=smoothstep(Math.abs(x),34,125);
    y += smoothstep(Math.hypot(x,z),240,365)*relief*(z<0?corridor:1);
    heights[i] = -.09 + smoothstep(d,0,22)*y;
    pos.setY(i,heights[i]);
  }
  terrain.computeVertexNormals();
  const colors=[], normal=new T.Vector3();
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i);
    const shadow = smoothstep(Math.hypot(x-17,z-16),26,29);
    const light=(.1+.9*Math.max(0,normal.fromBufferAttribute(terrain.attributes.normal,i).dot(sun))*shadow)
      *(.66+.36*noise(x/9,z/9)+rand()*.15);
    colors.push(light,light*.98,light*.97+.016);
  }
  terrain.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  const grain=new Uint8Array(256*256*4);
  for(let i=0;i<grain.length;i+=4){
    grain[i]=grain[i+1]=grain[i+2]=125+rand()*125;
    grain[i+3]=255;
  }
  const map=new T.DataTexture(grain,256,256);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.repeat.set(85,85);
  map.minFilter=T.LinearMipMapLinearFilter;
  map.magFilter=T.LinearFilter;
  map.anisotropy=8;
  map.generateMipmaps=map.needsUpdate=true;
  root.add(new T.Mesh(terrain,new T.MeshBasicMaterial({map,vertexColors:true,fog:false})));

  const rock=new T.DodecahedronGeometry(1);
  const tint=[];
  for(let i=0;i<rock.attributes.normal.count;i++){
    const l=.055+.34*Math.max(0,normal.fromBufferAttribute(rock.attributes.normal,i).dot(sun));
    tint.push(l,l,l+.013);
  }
  rock.setAttribute('color',new T.Float32BufferAttribute(tint,3));
  const rubble=new T.InstancedMesh(rock,new T.MeshBasicMaterial({vertexColors:true,fog:false}),4500);
  const dummy=new T.Object3D();
  for(let i=0;i<rubble.count;){
    const x=rand()*500-250,z=rand()*500-250;
    if(clearance(x,z)<1) continue;
    const r=.06+rand()**5*.92;
    dummy.position.set(x,surfaceY(x,z)-.1*r,z);
    dummy.scale.set(r,r*(.45+rand()*.5),r*(.6+rand()));
    dummy.updateMatrix();
    rubble.setMatrixAt(i++,dummy.matrix);
  }
  root.add(rubble);
}

// Camera-centred celestial sphere. Earth's mean angular diameter is 1.90 degrees.
export function lunarSky() {
  const sky = new T.Group(), rand=randomStream(814);
  const stars=[], v=new T.Vector3();
  for(let i=0;i<6000;i++){
    v.setFromSphericalCoords(800,Math.acos(rand()),rand()*Math.PI*2);
    stars.push(...v.toArray());
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(stars,3));
  sky.add(new T.Points(geo,new T.PointsMaterial({size:1,sizeAttenuation:false,color:0x8591ad,fog:false})));
  sky.add(new T.Mesh(new T.SphereGeometry(900,32,16),new T.MeshBasicMaterial({side:T.BackSide,color:0x02040a,fog:false})));
  const distance=700, radius=distance*6371/384400;
  const earthGeo=new T.SphereGeometry(radius,96,64), colors=[];
  const earthDir=new T.Vector3(.21,.31,1).normalize();
  for(let i=0;i<earthGeo.attributes.normal.count;i++){
    const n=v.fromBufferAttribute(earthGeo.attributes.normal,i);
    const a=n.x*6+n.y*3,b=n.y*9+n.z*5;
    const land=Math.sin(a+Math.cos(b))+.55*Math.cos(b*1.6+Math.sin(a*3))+.3*Math.sin(6*a+b);
    const cloud=Math.sin(3*b+2*Math.cos(a)+Math.sin(4*a))+.5*Math.cos(7*b+a*3)+rand()*.75;
    const c=new T.Color(land>.46 ? 0x63927b : 0x146bc5);
    c.lerp(new T.Color(0xffffff),Math.max(smoothstep(cloud,.65,1.55),smoothstep(Math.abs(n.y),.8,.94)));
    c.multiplyScalar(.075+1.6*smoothstep(n.dot(sun),-.4,.64));
    c.lerp(new T.Color(0x91deff),.88*(1-Math.abs(n.dot(earthDir)))**3);
    colors.push(c.r,c.g,c.b);
  }
  earthGeo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  const earth=new T.Mesh(earthGeo,new T.MeshBasicMaterial({vertexColors:true,fog:false}));
  earth.name='Earth';
  earth.position.copy(earthDir).multiplyScalar(distance);
  const disc=new T.Mesh(new T.SphereGeometry(3.26,24,16),new T.MeshBasicMaterial({color:new T.Color(9,8,7),fog:false}));
  disc.position.copy(sun).multiplyScalar(distance);
  sky.add(earth,disc);
  return sky;
}
