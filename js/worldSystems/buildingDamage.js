import * as THREE from 'three';
import { worldRoot, invalidateShadows } from '../engine.js';
import { hooks, skyscrapers, terrainH, player, gameState } from '../state.js';
import { UNIT_BOX, getPlacement, querySolidBoxes, removeSolidBoxes, rngFor } from '../worldkit.js';
import { retireDoors } from '../doors.js';
import { retireWindows } from '../glass.js';
import { indexSkyline } from '../towerReflections.js';
import { unregisterCell } from '../worldStream.js';
import { retireGate } from './interceptor.js';
import { retireLift } from './towerLift.js';
import { prepareFall, advanceFall, fragmentHit, piecesPerFloor } from './towerFall.js';
import { markWorldSolidsDirty } from '../physics.js';
import { sfx } from '../audio.js';

const active = [], settled = [], pending=new Map();
const zero = new THREE.Matrix4().makeScale(0,0,0);
const piece = new THREE.Object3D();
const rock = new THREE.MeshStandardMaterial({roughness:1});
const dust = new THREE.MeshBasicMaterial({color:0xb7a895,transparent:true,depthWrite:false});
const cloud = new THREE.IcosahedronGeometry(1,0);
for (const resource of [cloud,dust,rock]) resource.userData.shared=true;

function retireShell(rec) {
  rec.destroyed=true;
  retireWindows(rec);
  retireDoors(rec.id,rec.object?.userData.shellDoor);
  const gate=rec.row.gateId && getPlacement(rec.row.gateId);
  if (gate?.object) retireGate(gate.object);
  removeSolidBoxes(rec.boxes);
  for (const mesh of rec.damageMeshes) {
    const owners=mesh.structureOwners;
    for (let i=0;i<owners.length;i++) {
      if (owners[i]===rec) mesh.setMatrixAt(i,zero);
    }
    mesh.instanceMatrix.needsUpdate=true;
    // Removing boxes never makes the sorted size bounds too small.
    if (mesh._boxSizes) mesh._boxVersion=mesh.instanceMatrix.version;
  }
  rec.damageMeshes.length=0;
  const sk=rec.data?.tower;
  if (sk) {
    sk.destroyed=true;
    unregisterCell('sk:'+skyscrapers.indexOf(sk)+':lobby');
    for (const pad of sk.floorPads) if (pad.cell) unregisterCell(pad.cell);
    retireLift(sk);
    indexSkyline(skyscrapers.filter(t=>!t.destroyed));
  }
  hooks.retireEstate?.(rec);
}

function discard(mesh) {
  mesh.removeFromParent();
  mesh.dispose();
}

function collapse(rec,hit,weapon) {
  const sk=rec.data?.tower, tower=!!sk || rec.prefab==='westside_tower';
  const {x,z}=rec.xf, y=rec.object?.position.y ?? rec.xf.y;
  const w=sk?.w ?? rec.row.w ?? 16, d=sk?.d ?? rec.row.d ?? 14;
  const h=sk?.h ?? rec.row.h ?? 28;
  retireShell(rec);
  markWorldSolidsDirty();
  hooks.dropHouseItems?.(rec.id,y);
  if (!tower && rec.object) rec.object.visible=false;

  // One draw for the entire fracture and one for the dust.
  const rows=Math.max(4,Math.min(8,Math.ceil(h/12)));
  const count=tower?rows*piecesPerFloor:38, rng=rngFor(rec.id+'/debris');
  const blocks=new THREE.InstancedMesh(UNIT_BOX,rock,count);
  const plume=new THREE.InstancedMesh(cloud,dust.clone(),12);
  for (const mesh of [blocks,plume]) {
    mesh.position.set(x,y,z);
    mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(),Math.hypot(w,d)+12);
    worldRoot.add(mesh);
  }
  const pieces=[];
  for (let i=0;!tower && i<count;i++) {
    const beam=i%5===0;
    const a=beam?w*.29:1+rng()*w*.15, b=.14+rng()*.32, c=beam ? .32 : 1+rng()*d*.12;
    pieces.push({x:(rng()-.5)*w*.93,z:(rng()-.5)*d*.93,a,b,c,
      angle:rng()*Math.PI, lift:1+rng()*(tower?6:3)});
    blocks.setColorAt(i,new THREE.Color(beam?0x49423e:[0x94887b,0xb8afa1,0x827b71,0x695d53][i%4]));
  }
  const sign=weapon ? -1 : 1;
  const alongX=Math.abs(hit.x-x)*d>Math.abs(hit.z-z)*w;
  const dx=alongX ? Math.sign(hit.x-x)*sign : 0, dz=alongX ? 0 : (Math.sign(hit.z-z)||1)*sign;
  const edge=(alongX?w:d)/2, width=(alongX?d:w)/2;
  const duration=tower?8:0;
  const job={rec,blocks,plume,pieces,tower,dx,dz,edge,width,y,h,w,d,duration,time:0,rows,rng};
  if(tower) {
    blocks.visible=false;
    blocks.boundingSphere.radius+=h*2;
    plume.boundingSphere.radius+=h*2;
    job.breakAngle=weapon==='nuke' ? .12 : weapon==='missile' ? .28 : .68+rng()*.18;
    prepareFall(job);
    job.checkHits=()=>{
      const occupied=hooks.crushCars?.(job.touches);
      if(!job.hitPlayer && (occupied || (!gameState.inCar && job.touches(player,.32,.32,1.8)))) {
        job.hitPlayer=true;
        hooks.crushPlayer?.();
      }
    };
    job.touches=(p,rx,rz,height)=>fragmentHit(job,p,rx,rz,height);
  }
  active.push(job);
  pose(job);
  invalidateShadows();
}

// Dynamite needs a lobby hit. Aerial blasts can fracture upper floors.
export function blastStructures(p,weapon,radius=2.35) {
  const hits=new Set();
  for (const box of querySolidBoxes(p.x-radius,p.x+radius,p.z-radius,p.z+radius)) {
    const rec=box.structure;
    if (!rec || rec.destroyed || hits.has(rec)) continue;
    const sk=rec.data?.tower;
    const base=rec.object?.position.y ?? rec.xf.y;
    if (!weapon && (p.y<base-1 || ((sk || rec.prefab==='westside_tower') && p.y>base+(sk?.lobbyH??4)))) continue;
    if(weapon && (sk || rec.prefab==='westside_tower')) {
      const {x,z}=rec.xf;
      const horizontalX=Math.max(0,Math.abs(p.x-x)-(sk?.w??rec.row.w??13)/2);
      const horizontalZ=Math.max(0,Math.abs(p.z-z)-(sk?.d??rec.row.d??15)/2);
      if(Math.hypot(horizontalX,horizontalZ,Math.max(0,base-p.y,p.y-base-(sk?.h??rec.row.h??28)))<=radius) hits.add(rec);
      continue;
    }
    // The lobby floor is visual only. Its ceiling slab indexes the full
    // footprint, including hits between the perimeter walls.
    if (sk && p.x>=sk.minX && p.x<=sk.maxX && p.z>=sk.minZ && p.z<=sk.maxZ) {
      hits.add(rec);
      continue;
    }
    const {c=1,s=0,hx=(box.maxX-box.minX)/2,hz=(box.maxZ-box.minZ)/2}=box.oriented??{};
    const x=p.x-(box.maxX+box.minX)/2, z=p.z-(box.maxZ+box.minZ)/2;
    if (Math.hypot(Math.max(0,Math.abs(x*c-z*s)-hx),Math.max(0,Math.abs(x*s+z*c)-hz),
        Math.max(0,box.minY-p.y,p.y-box.maxY))<=radius) hits.add(rec);
  }
  let towers=active.filter(job=>job.tower).length;
  for (const rec of hits) {
    if (!weapon && rec.prefab==='bld_warehouse' && !rec.row.store) {
      rec.blastHits=(rec.blastHits||0)+1;
      if (rec.blastHits<3) continue;
    }
    const tower=rec.data?.tower || rec.prefab==='westside_tower';
    if(weapon==='nuke' || (tower && towers>=5)) {
      const distance=Math.hypot(rec.xf.x-p.x,rec.xf.z-p.z);
      if(!pending.has(rec)) pending.set(rec,{p:{x:p.x,y:p.y,z:p.z},weapon,delay:weapon==='nuke'?distance/145:0});
    } else {
      pending.delete(rec);
      collapse(rec,p,weapon);
      if(tower) towers++;
    }
  }
}
hooks.structureBlast=blastStructures;

function pose(job) {
  const {blocks,plume,pieces,tower,w,d,duration,time}=job;
  const t=duration?Math.min(1,time/duration):1;
  if(tower) {
    advanceFall(job,job.checkHits);
    if(job.puffs.length && !job.impacted) {
      job.impacted=true;
      sfx.explosion(blocks.position);
      invalidateShadows();
    }
  }
  const u=Math.min(1,Math.max(0,(time-duration+.28*t)/1.18));
  if (!tower && job.lastFlight!==u) for (let i=0;i<pieces.length;i++) {
    const {x,z,a,b,c,lift,angle}=pieces[i];
    const flight=4*u*(1-u), spread=.54+u*.46;
    piece.position.set(x*spread,b/2+flight*lift,z*spread);
    piece.rotation.set(flight*angle,angle+flight,flight*2);
    piece.scale.set(a,b,c);
    piece.updateMatrix();
    blocks.setMatrixAt(i,piece.matrix);
  }
  if (!tower && job.lastFlight!==u) blocks.instanceMatrix.needsUpdate=true;
  job.lastFlight=u;
  const fade=Math.max(0,(time-duration)/2);
  plume.material.opacity=.37*(1-fade);
  for(let i=0;i<plume.count;i++) {
    const a=i*Math.PI/6, r=.32+.28*fade, size=(.12+.09*t+.12*fade)*Math.min(w,d);
    piece.position.set(Math.cos(a)*r*w,size*(.35+fade),Math.sin(a)*r*d);
    const puff=job.puffs?.[i];
    if(puff) {
      const age=job.clock-puff.start;
      const radius=size*(.7+age*.6)*Math.max(0,1-age/3);
      piece.position.set(puff.x,puff.y+age*2,puff.z);
      piece.scale.setScalar(radius);
    } else piece.scale.setScalar(size*(tower?Math.max(0,1-time/4):1));
    piece.updateMatrix();
    plume.setMatrixAt(i,piece.matrix);
  }
  plume.instanceMatrix.needsUpdate=true;
}

export function update(dt) {
  // Spread city-wide shockwaves over frames and bound concurrent solvers.
  let budget=4, towers=0;
  if(pending.size) for(const job of active) if(job.tower) towers++;
  for(const [rec,event] of pending) {
    event.delay-=dt;
    const tower=rec.data?.tower || rec.prefab==='westside_tower';
    if(event.delay>0 || !budget || (tower && towers>=5)) continue;
    pending.delete(rec);
    if(rec.destroyed) continue;
    collapse(rec,event.p,event.weapon);
    budget--;
    if(tower) towers++;
  }
  for(let i=active.length-1;i>=0;i--) {
    const job=active[i];
    job.time=Math.min(job.duration+2,job.time+dt);
    pose(job);
    if (job.time<job.duration+2) continue;
    job.world?.free();
    job.plume.material.dispose();
    discard(job.plume);
    job.blocks.computeBoundingSphere();

    settled.push(job.blocks);
    if (settled.length>32) discard(settled.shift());
    active.splice(i,1);
    invalidateShadows();
  }
}

export function reset() {
  pending.clear();
  for(const {blocks,plume,world} of active) {
    world?.free();
    plume.material.dispose();
    discard(plume);
    discard(blocks);
  }
  for(const mesh of settled) discard(mesh);
  active.length=settled.length=0;
}
