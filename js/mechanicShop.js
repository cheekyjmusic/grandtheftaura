import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityRise } from './worldPlan.js';
import { addWorldBox, mapShapes } from './state.js';
import { loadTexture, syncBrightnessBump } from './assets.js';
import { sfx } from './audio.js';

export const bay = { x:344, z:-432, y:cityRise(338,-416)+.28 };
const loader = new GLTFLoader();
const names = ['workbench','rack','compressor','wing1','wing2','wing3','wing4','shutter'];
const models = Object.fromEntries(await Promise.all(names.map(async name => {
  const file = await loader.loadAsync('assets/models/mechanic/'+name+'.glb');
  file.scene.traverse(o => {
    if (o.isMesh) o.material.userData.authoredPBR = o.material.userData.shared = true;
  });
  return [name,file.scene];
})));
export const wings = names.slice(3,7).map(key=>models[key].children[0]);
const carbon=loadTexture('assets/textures/carbonfiber.png');
const weave=new T.MeshPhysicalMaterial({
  map:carbon,metalness:.28,roughness:.36,clearcoat:.85,clearcoatRoughness:.21,side:T.DoubleSide
});
weave.userData.authoredPBR=weave.userData.shared=true;
for(const wing of wings) {
  // The wing meshes have no UVs. Project each triangle onto its dominant plane.
  const geo=wing.geometry.index ? wing.geometry.toNonIndexed() : wing.geometry;
  const p=geo.attributes.position;
  const uv=new T.BufferAttribute(new Float32Array(p.count*2),2);
  const a=new T.Vector3(), b=new T.Vector3(), n=new T.Vector3();
  for(let i=0;i<p.count;i+=3) {
    a.fromBufferAttribute(p,i);
    b.fromBufferAttribute(p,i+1).sub(a);
    n.fromBufferAttribute(p,i+2).sub(a).cross(b);
    const x=Math.abs(n.x), y=Math.abs(n.y), z=Math.abs(n.z);
    for(let j=i;j<i+3;j++) {
      const u=x>Math.max(y,z)?p.getZ(j):p.getX(j);
      const v=y>Math.max(x,z)?p.getZ(j):p.getY(j);
      uv.setXY(j,u*1.75,v*1.75);
    }
  }
  geo.setAttribute('uv',uv);
  wing.geometry=geo;
  wing.material=weave;
}

function sign(parent, text, width, height, x, y, z, yaw=Math.PI) {
  const canvas = document.createElement('canvas');
  canvas.width=1024;
  canvas.height=192;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#10161c';
  ctx.fillRect(0,0,1024,192);
  ctx.fillStyle='#ff5928';
  for (let i=0;i<3;i++) {
    const u=30+i*45;
    ctx.beginPath();
    ctx.moveTo(u,154); ctx.lineTo(u+48,38); ctx.lineTo(u+81,38); ctx.lineTo(u+33,154); ctx.fill();
  }
  ctx.fillStyle='#fff8e9';
  ctx.font='italic 900 132px Arial';
  ctx.fillText(text,230,145,765);
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  const panel=new T.Mesh(new T.PlaneGeometry(width,height),new T.MeshBasicMaterial({map}));
  panel.position.set(x,y,z);
  panel.rotation.y=yaw;
  parent.add(panel);
}

const surfaces={brick:loadTexture('assets/textures/brick.png')};
for(const name of ['concrete','planks','metal']){
  const texture=new T.TextureLoader().load('assets/textures/'+name+'.png');
  if(name==='planks') texture.colorSpace=T.SRGBColorSpace;
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  texture.anisotropy=8;
  surfaces[name]=texture;
}

// Match the staggered joints in the 4 by 14 brick tile. The wall behind
// the bevels forms the recessed mortar, including at the cut ends.
function brickFace(width,height) {
  const tile=3.6, course=tile/14, length=tile/4;
  const positions=[], uvs=[], indices=[];
  for(let row=0;row*course<height;row++) {
    const bottom=row*course+.012, top=Math.min(height,(row+1)*course-.012);
    for(let x=-(row%2)*length/2;x<width;x+=length) {
      const left=Math.max(0,x+.027), right=Math.min(width,x+length-.027);
      if(right-left<.02 || top-bottom<.02) continue;
      const start=positions.length/3;
      const depth=.034+.005*Math.sin(row*9+x*13);
      for(const v of [bottom,bottom+.009,top-.009,top]) {
        for(const u of [left,left+.009,right-.009,right]) {
          const edge=u===left || u===right || v===bottom || v===top;
          positions.push(u-width/2,v,edge?0:depth);
          uvs.push(u/tile+.078,v/tile);
        }
      }
      for(let j=0;j<3;j++) for(let i=0;i<3;i++) {
        const a=start+j*4+i;
        indices.push(a,a+1,a+4,a+1,a+5,a+4);
      }
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const brickFaces=new Map();
function shell(isStudio) {
  const room=new T.Group(), batches=new Map();
  const ink=0x19212b, wall=0x99a4aa, orange=0xff5324, steel=0x424e59, light=0xe1fbff;
  function box(color,x,y,z,w,h,d,solid=false,angle=0) {
    const g=new T.BoxGeometry(w,h,d).rotateY(angle).translate(x,y,z);
    const {position,normal,uv}=g.attributes;
    for(let i=0;i<uv.count;i++){
      const u=Math.abs(normal.getX(i))>.5?position.getZ(i):position.getX(i);
      const v=Math.abs(normal.getY(i))>.5?position.getZ(i):position.getY(i);
      if(color===wall) {
        const width=Math.max(w,d);
        const direction=w>d?normal.getZ(i):-normal.getX(i);
        uv.setXY(i,(u*direction+width/2)/3.6+.078,(v-y+h/2)/3.6);
      } else uv.setXY(i,u/3.6,v/3.6);
    }
    if (!batches.has(color)) batches.set(color,[]);
    batches.get(color).push(g);
    if(color===wall) {
      const width=Math.max(w,d), key=width+'/'+h;
      if(!brickFaces.has(key)) brickFaces.set(key,brickFace(width,h));
      const face=brickFaces.get(key);
      for(const side of [-1,1]) {
        const mesh=new T.Mesh(face);
        mesh.rotation.y=w>d ? (side===1?0:Math.PI) : side*Math.PI/2;
        mesh.position.set(x+(w<d?side*w/2:0),y-h/2,z+(w>d?side*d/2:0));
        mesh.userData.brickFace=true;
        room.add(mesh);
      }
    }
    if (!isStudio && solid) addWorldBox(bay.x-z-d/2,bay.x-z+d/2,bay.y+y-h/2,bay.y+y+h/2,bay.z+x-w/2,bay.z+x+w/2);
  }
  box(0x555f68,0,-.08,0,20,.16,20,true);
  if(isStudio) box(0x555f68,0,-.10,-21,42,.16,22);
  box(0x454a50,0,-.115,-14.35,20,.22,8.7,true);
  for (const s of [-1,1]) {
    box(orange,s*2.15,.004,-13.2,.09,.01,8);
    for (let i=0;i<3;i++) box(0xebecdf,s*.52,.004,-12.4-1.6*i,1.26,.01,.2,false,s*.48);
  }
  box(ink,0,7,0,20.6,.38,20.6,true);
  box(wall,0,3.45,9.85,20,6.9,.3,true);
  box(wall,0,5.93,-9.85,20,2.14,.3,true);
  for (const s of [-1,1]) {
    box(wall,s*9.85,3.45,0,.3,6.9,19.4,true);
    box(ink,s*7,2.43,-9.85,6,4.86,.3,true);
    box(orange,s*4.13,2.43,-10.04,.25,4.86,.15);
    box(light,s*4.14,2.5,-10.13,.07,4.1,.04);
    box(ink,s*9.68,1.28,0,.1,2.56,19.6);
    box(orange,s*9.66,2.59,0,.1,.21,19.6);
    box(orange,s*2.15,.01,-4,.09,.014,17);
    box(light,s*3.4,6.39,0,.23,.09,16);
    for (let i=-8;i<=8;i+=4) {
      box(steel,s*9.5,3.4,i,.33,6.8,.32);
      if(s>0) box(steel,0,6.67,i,19.2,.26,.18);
      box(light,s*9.28,4.4,i,.09,2,.13);
      box(ink,s*7,2.3+i*.25,-10.03,4,.16,.09);
    }
    for (let i=0;i<14;i++) box(orange,s*2.5,.014,-4+i*.64,.44,.014,.22,false,-s*.65);
    if (!isStudio) {
      box(steel,s*7,2.45,-10.09,3.35,1.91,.09);
      for(let j=-2;j<=2;j++) box(0x254457,s*7+j*.63,2.45,-10.15,.56,1.72,.04);
      for(let j=0;j<5;j++){
        const board=new T.Mesh(new T.BoxGeometry(3.65,.335,.08),new T.MeshStandardMaterial({
          map:surfaces.planks,bumpMap:surfaces.planks,bumpScale:.025,color:0xd2ad84}));
        board.position.set(s*7,1.7+j*.385,-10.25);
        board.rotation.z=.042*Math.sin(j*4+s);
        room.add(board);
      }
      box(orange,s*3.8,.53,-10.65,.22,1.06,.22,true);
      for(const k of [-1,1]) {
        box(ink,s*3.8,.72+k*.16,-10.65,.23,.14,.23);
      }
    }
  }
  box(ink,0,1.28,9.66,19.5,2.56,.12);
  box(orange,0,2.59,9.64,19.5,.21,.12);
  box(orange,0,4.9,-10.04,20,.12,.13);
  box(light,0,4.78,-9.87,8,.08,.22);
  sign(room,'EASTGATE AUTO',10,1.65,0,5.98,-10.05);
  sign(room,'EASTGATE AUTO',9,1.55,0,4.5,9.61);
  if (isStudio) {
    for(let j=-9;j<=9;j+=2) {
      box(steel,j,.002,0,.016,.003,19.5);
      box(steel,0,.002,j,19.5,.003,.016);
    }
    for(const s of [-1,1]){
      sign(room,s===1?'PERFORMANCE':'BODY WORK',6,1.15,s*9.23,4.35,0,-s*Math.PI/2);
    }
    for(let j=-8;j<=8;j+=.42) box(steel,j,4.8,9.68,.035,4,.08);
    for(let j=-7;j<=7;j+=3.5) box(light,0,6.42,j,6.8,.08,.14);
  }
  for(const [color,geos] of batches){
    const material=color===light ? new T.MeshBasicMaterial({color}) :
      new T.MeshStandardMaterial({color,metalness:color===steel?.54:.14,roughness:.54});
    if(color===wall || color===ink) {
      material.map=surfaces.brick;
      material.userData.reliefStrength=2.7;
      syncBrightnessBump(material);
      if(color===wall) for(const mesh of room.children) {
        if(mesh.userData.brickFace) mesh.material=material;
      }
      material.color.set(color===wall?0xffe1c9:0x766375);
    } else if(color===0x555f68 || color===0x454a50 || color===steel) {
      material.map=material.bumpMap=color===steel?surfaces.metal:surfaces.concrete;
      material.bumpScale=.048;
      material.roughnessMap=material.map;
      material.roughness=.92;
    }
    room.add(new T.Mesh(mergeGeometries(geos),material));
  }
  function prop(id,x,z,yaw=0) {
    const o=models[id].clone();
    o.position.set(x,.01,z);
    o.rotation.y=yaw;
    room.add(o);
  }
  prop('workbench',0,8.86,Math.PI);
  if(!isStudio) addWorldBox(bay.x-9.3,bay.x-8.37,bay.y,bay.y+2.67,bay.z-2.25,bay.z+2.25);
  if (isStudio) {
    for(const s of [-1,1]) {
      prop('rack',s*5.72,8.82,Math.PI);
      prop('workbench',s*8.86,-3.9,-s*Math.PI/2);
      prop('compressor',s*7.8,1,-s*Math.PI/2);
      prop('rack',s*8.8,4.6,-s*Math.PI/2);
      prop('compressor',s*5.8,-8.38);
    }
  }
  return room;
}

function shutter() {
  const group=new T.Group();
  group.name='Bay shutter';
  group.position.z=-9.83;
  const panel=models.shutter.getObjectByName('steel');
  const pitch=.228, count=22;
  const curtain=new T.InstancedMesh(panel.geometry,panel.material,count);
  curtain.frustumCulled=false;
  const transform=new T.Matrix4();
  group.setOpen=fraction=>{
    if(group.userData.open===fraction) return;
    group.userData.open=fraction;
    // Wind each interlocking section around the drum above the opening.
    for(let i=0;i<count;i++) {
      const h=(i+fraction*count)*pitch;
      const angle=Math.max(0,h-4.83)/.24;
      transform.makeRotationX(angle);
      transform.setPosition(0,Math.min(h,4.83)+.24*Math.sin(angle),.24*(1-Math.cos(angle)));
      curtain.setMatrixAt(i,transform);
    }
    curtain.instanceMatrix.needsUpdate=true;
  };
  group.add(curtain,models.shutter.getObjectByName('carbon').clone());
  const drum=models.shutter.getObjectByName('black').clone();
  drum.position.y=.51;
  group.add(drum);
  group.setOpen(0);
  return group;
}

function forecourt(room) {
  // Local -Z points east, +X runs south along the parking aisle.
  const pave=new T.MeshStandardMaterial({map:surfaces.concrete,bumpMap:surfaces.concrete,bumpScale:.035,color:0xb0b2b3});
  const lot=new T.PlaneGeometry(70,46).rotateX(-Math.PI/2);
  const uv=lot.attributes.uv;
  for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)*16,uv.getY(i)*11);
  const slab=new T.Mesh(lot,pave);
  slab.position.set(4,-.014,6);
  slab.rotation.y=Math.PI/2;
  slab.receiveShadow=true;
  room.add(slab);
  addWorldBox(303,373,bay.y-.15,bay.y-.015,-451,-405);
  addWorldBox(353.6,354,bay.y,bay.y+4.9,-436,-428);
  const lines=[];
  for(let i=0;i<=6;i++) lines.push(new T.BoxGeometry(8,.014,.11).translate(22,0,21-6*i));
  lines.push(new T.BoxGeometry(.11,.014,36).translate(26,0,3));
  for(const side of [-1,1]) {
    lines.push(new T.BoxGeometry(.13,.014,11).translate(side*4.3,0,-23.5));
  }
  room.add(new T.Mesh(mergeGeometries(lines),new T.MeshStandardMaterial({color:0xe9e6cf})));
  const tires=[];
  for(const [x,z,n] of [[12,7,3],[13,5.7,1],[24,-18,2],[17,25,2],[11,-8,1],[-12,4,3],[-13,2.7,1]]) {
    for(let j=0;j<n;j++){
      for(const dy of [-.045,.045]) tires.push(new T.TorusGeometry(.39,.126,10,36).rotateX(Math.PI/2)
        .translate(x+.075*Math.sin(j*7),.17+j*.34+dy,z));
    }
  }
  room.add(new T.Mesh(mergeGeometries(tires),new T.MeshStandardMaterial({color:0x21232a,roughness:.84})));
}

let exterior, entrance;
// The exterior and the drive-in studio animate two copies of one shutter.
// Keep a single motor voice and follow the bottom slat in the active scene.
let lastOpening = 0, rolling = false;
const shutterSource = new T.Vector3();
export function updateShutterSound(fraction, dt, door = entrance) {
  const delta = fraction - lastOpening;
  lastOpening = fraction;
  if (!door || (!delta && !rolling)) return;
  door.localToWorld(shutterSource.set(0, 0.12 + fraction * 4.71, 0));
  const speed = Math.min(1, Math.abs(delta) / Math.max(0.001, dt));
  rolling = !!delta && fraction > 0 && fraction < 1;
  sfx.loopAt('eastgate', 'doorRoll', shutterSource, rolling ? 0.32 + speed * 0.3 : 0,
    (delta > 0 ? 0.9 : 0.78) + speed * 0.27);
  if (delta && !rolling) {
    sfx.playAt('doorStop', shutterSource, fraction ? 0.72 : 0.95, fraction ? 1.06 : 0.87);
  }
}

export function installMechanic(world) {
  exterior=shell(false);
  exterior.rotation.y=-Math.PI/2;
  entrance=shutter();
  exterior.add(entrance);
  forecourt(exterior);
  exterior.name='Eastgate Auto';
  exterior.position.set(bay.x,bay.y,bay.z);
  world.add(exterior);
  mapShapes.push({x:bay.x,z:bay.z,w:20,d:20,color:'#364452',border:'#ff5928',enterable:true});
}
export function cullMechanic(eye) {
  if (exterior) exterior.visible=Math.abs(eye.x-bay.x)<360 && Math.abs(eye.z-bay.z)<360;
}

export function updateEntrance(approaching, distance, dt) {
  if(!entrance) return 0;
  const open=entrance.userData.open;
  const target=approaching ? 1-T.MathUtils.smoothstep(distance,16,32) : 0;
  const fraction=Math.max(target,open-dt);
  entrance.setOpen(fraction);
  return fraction;
}

export function buildStudio(renderer) {
  const scene=new T.Scene();
  scene.background=new T.Color(0x171e25);
  scene.add(shell(true),new T.HemisphereLight(0xe7f6ff,0xffded1,1.18));
  const door=shutter();
  scene.add(door);
  for (const s of [-1,1]) {
    const lamp=new T.PointLight(s===1?0xd8efff:0xffeee1,85,16);
    lamp.position.set(3.45*s,4.8,2.8*s);
    scene.add(lamp);
  }
  // Bake the closed workshop once for metallic paint and glass reflections.
  const pmrem=new T.PMREMGenerator(renderer);
  scene.environment=pmrem.fromScene(scene,.025,.1,50).texture;
  pmrem.dispose();
  const cabin=new T.PointLight(0xfff4de,3.2,2.2);
  scene.add(cabin);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=128;
  const ctx=canvas.getContext('2d'), fade=ctx.createRadialGradient(64,64,12,64,64,64);
  fade.addColorStop(0,'#000e'); fade.addColorStop(.65,'#0009'); fade.addColorStop(1,'#0000');
  ctx.fillStyle=fade; ctx.fillRect(0,0,128,128);
  const shadow=new T.Mesh(new T.PlaneGeometry(5.7,10.5),new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas),transparent:true,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;
  scene.add(shadow);
  const contact=(x,z,w,d)=>{
    const patch=shadow.clone();
    patch.position.set(x,.019,z);
    patch.scale.set(w/5.7,d/10.5,1);
    scene.add(patch);
  };
  contact(0,8.95,7.6,2.5);
  for(const s of [-1,1]){
    contact(s*5.72,8.82,6,2.4);
    contact(s*8.86,-3.9,2.6,7.6);
    contact(s*7.8,1,3,2);
    contact(s*8.8,4.6,2.4,6);
    contact(s*5.8,-8.38,3,2);
  }
  return {scene,door,shadow,cabin,camera:new T.PerspectiveCamera(42,1,.05,60)};
}
