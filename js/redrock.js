import * as THREE from 'three';
import { DESERT, GHOST_TOWN, basinWeight, planZone, desertRoutes } from './worldPlan.js';
import { coverAt } from './groundCover.js';
import { terrainH } from './state.js';
import { frontierModel } from './redrockModels.js';
import { mk, hashStr } from './worldGenCities.js';
import { bodyHalfWidth, bodyHalfLength } from './vehicles.js';

const CELL = 144;
const key = (i,j) => i*1024+j;
const cell = x => Math.floor(x/CELL);
const dummy = new THREE.Object3D();

// Separate the thin breakable trunks from rigid scenery. Sweep the car's
// footprint between physics ticks so a fast pass still catches the plant.
export function impactDirection(car, plant, dt) {
  const s=Math.sin(car.yaw), c=Math.cos(car.yaw);
  const vx=car.velX ?? s*car.speed, vz=car.velZ ?? c*car.speed;
  const speed=Math.hypot(vx,vz);
  if (speed<.65 || Math.abs(car.y-plant.y)>2.1) return null;
  const dx=plant.x-car.x, dz=plant.z-car.z;
  const t=THREE.MathUtils.clamp(-(dx*vx+dz*vz)/(speed*speed),0,dt);
  const x=dx+vx*t, z=dz+vz*t;
  const radius=plant.scale*.10;
  if (Math.abs(x*c-z*s)>bodyHalfWidth(car)+radius || Math.abs(x*s+z*c)>bodyHalfLength(car)+radius) return null;
  return new THREE.Vector3(vz/speed,0,-vx/speed);
}

export function seedDesert(parent) {
  const rng=mk(hashStr('copper narrows'));
  const cells=new Map(), falling=new Set();
  const thorn=frontierModel('Thorn'), stone=frontierModel('Scree');
  function scatter(x,z,scale,rock=false) {
    const i=cell(x),j=cell(z),id=key(i,j);
    if (coverAt(x,z) || (x>595 && x<990 && z>-1395 && z<-1185)) return;
    if (Math.abs(x-2752)<12 && Math.abs(z+1840)<34) return;
    const y=terrainH(x,z);
    if(y<-.04 || Math.abs(terrainH(x+1,z)-y)+Math.abs(terrainH(x,z+1)-y)>(rock?1:.46)) return;
    if(!cells.has(id))cells.set(id,{x:(i+.5)*CELL,z:(j+.5)*CELL,plants:[],rocks:[]});
    const chunk=cells.get(id);
    (rock?chunk.rocks:chunk.plants).push({x,y,z,scale,yaw:rng()*Math.PI*2});
  }
  for(let i=0;i<13100;i++) {
    const x=DESERT.x0+rng()*(DESERT.x1-DESERT.x0), z=DESERT.z0+rng()*(DESERT.z1-DESERT.z0);
    if (basinWeight(x,z)<.52+rng()*.47 || planZone(x,z) && z>-1700) continue;
    if(x<1350 && z>-1660 && x>595 && z<-715 && inSettlement(x,z))continue;
    const rock=rng()<.32;
    scatter(x,z,rock?1.1+rng()*6:1.45+rng()*2.9,rock);
  }
  for(const [x,z] of [[604,-1038],[616,-1002],[630,-958],[658,-1004],[688,-1048],
    [702,-956],[728,-1008],[752,-952],[612,-928],[675,-872]]) scatter(x,z,3.3);
  // Roadside clusters and occasional strays just beyond the shoulder.
  for (const {pts,width} of desertRoutes) for(let i=1;i<pts.length;i++) {
    const [x,z]=pts[i-1], dx=pts[i][0]-x, dz=pts[i][1]-z, len=Math.hypot(dx,dz);
    for(let d=6;d<len;d+=7+rng()*16) {
      const offset=(width+2+rng()*9)*(rng()<.5?1:-1);
      const px=x+(d*dx-offset*dz)/len,pz=z+(d*dz+offset*dx)/len;
      if(Math.abs(px-GHOST_TOWN.x)>65 || Math.abs(pz-GHOST_TOWN.z)>95)scatter(px,pz,2+rng()*2);
    }
  }
  function batch(template,items) {
    if(!items.length)return null;
    const mesh=new THREE.InstancedMesh(template.geometry,template.material,items.length);
    mesh.name=template.name;
    items.forEach((p,i)=>{
      dummy.position.set(p.x,p.y-.07,p.z);
      dummy.rotation.set(0,p.yaw,0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i,dummy.matrix);
      mesh.setColorAt(i,new THREE.Color().setScalar(.71+rng()*.56));
    });
    mesh.receiveShadow=true;
    mesh.visible=false;
    parent.add(mesh);
    return mesh;
  }
  for(const chunk of cells.values()) {
    chunk.thorns=batch(thorn,chunk.plants);
    chunk.stones=batch(stone,chunk.rocks);
  }

  const briar=frontierModel('Briar');
  const weeds=Array.from({length:13},()=>{
    const obj=briar.clone();
    parent.add(obj);
    obj.visible=false;
    obj.scale.setScalar(.46+rng()*.65);
    return {obj,speed:1.4+rng()*3,phase:rng()*8};
  });

  function update(dt,time,eye,cars) {
    for(const chunk of cells.values()) {
      const d2=(eye.x-chunk.x)**2+(eye.z-chunk.z)**2;
      if(chunk.thorns) {
        chunk.thorns.visible=d2<430**2;
        chunk.thorns.castShadow=d2<160**2;
      }
      if(chunk.stones)chunk.stones.visible=d2<480**2;
    }
    for(const car of cars) {
      if (!car || car.z>-300 || car.x<400 || Math.abs(car.speed)<.5)continue;
      const pad=bodyHalfLength(car)+2+Math.abs(car.speed)*dt;
      for(let i=cell(car.x-pad);i<=cell(car.x+pad);i++) for(let j=cell(car.z-pad);j<=cell(car.z+pad);j++) {
        const chunk=cells.get(key(i,j));
        if(!chunk)continue;
        chunk.plants.forEach((p,index)=>{
          if(p.fallen)return;
          const axis=impactDirection(car,p,dt);
          if(!axis)return;
          p.fallen=true;
          const endY=terrainH(p.x-axis.z*p.scale,p.z+axis.x*p.scale);
          falling.add({p,mesh:chunk.thorns,index,axis,t:0,angle:Math.atan2(p.scale,endY-p.y)});
        });
      }
    }
    for(const f of falling) {
      f.t=Math.min(1,f.t+dt*2.1);
      const {p,mesh,index,axis,t}=f;
      dummy.position.set(p.x,p.y-.07+.24*t*p.scale*.5,p.z);
      dummy.rotation.set(0,p.yaw,0);
      dummy.rotateOnWorldAxis(axis,f.angle*t*(2-t)+Math.sin(t*9)*.11*(1-t));
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index,dummy.matrix);
      mesh.instanceMatrix.needsUpdate=true;
      if(t===1)falling.delete(f);
    }
    const dry=eye.y>-.2 && basinWeight(eye.x,eye.z)>.5 && eye.y-terrainH(eye.x,eye.z)<35;
    for(const {obj,speed,phase} of weeds) {
      if(!dry) {obj.visible=false;continue;}
      const p=obj.position;
      if(Math.abs(p.x-eye.x)>60 || Math.abs(p.z-eye.z)>55) {
        p.x=eye.x+(obj.visible?-59:rng()*110-55);
        p.z=eye.z+rng()*108-54;
      }
      const advance=speed*dt;
      p.x+=advance;
      p.z+=advance*.33*Math.sin(phase+time*.46);
      const ground=terrainH(p.x,p.z),radius=obj.scale.x*.45;
      p.y=ground+radius*(1+.29*Math.abs(Math.sin(phase+time*speed*1.7)));
      obj.rotation.z-=advance/radius;
      obj.visible=ground>-.1 && !(p.x>605 && p.x<978 && p.z>-1385 && p.z<-1195)
        && !(Math.abs(p.z-GHOST_TOWN.z)<90 && Math.abs(p.x-GHOST_TOWN.x)>9 && Math.abs(p.x-GHOST_TOWN.x)<47);
    }
  }
  return {cells,update};
}

function inSettlement(x,z) {
  return (x<830 && z>-1170) || (x<1240 && z<-1400);
}
