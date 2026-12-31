import * as THREE from 'three';
import { worldRoot, invalidateShadows } from '../engine.js';
import { hooks, skyscrapers } from '../state.js';
import { UNIT_BOX, getPlacement, querySolidBoxes, removeSolidBoxes, rngFor } from '../worldkit.js';
import { retireDoors } from '../doors.js';
import { retireWindows } from '../glass.js';
import { indexSkyline } from '../towerReflections.js';
import { unregisterCell } from '../worldStream.js';
import { retireGate } from './interceptor.js';
import { retireLift } from './towerLift.js';
import { sfx } from '../audio.js';

const active = [], settled = [];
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

function collapse(rec,hit) {
  const sk=rec.data?.tower, tower=!!sk || rec.prefab==='westside_tower';
  const {x,z}=rec.xf, y=rec.object?.position.y ?? rec.xf.y;
  const w=sk?.w ?? rec.row.w ?? 16, d=sk?.d ?? rec.row.d ?? 14;
  const h=sk?.h ?? rec.row.h ?? 28;
  retireShell(rec);
  hooks.dropHouseItems?.(rec.id,y);
  if (!tower && rec.object) rec.object.visible=false;

  // One block draw and one short-lived dust draw, no per-fragment physics bodies.
  const count=tower?84:38, rng=rngFor(rec.id+'/debris');
  const blocks=new THREE.InstancedMesh(UNIT_BOX,rock,count);
  const plume=new THREE.InstancedMesh(cloud,dust.clone(),12);
  for (const mesh of [blocks,plume]) {
    mesh.position.set(x,y,z);
    mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(),Math.hypot(w,d)+12);
    worldRoot.add(mesh);
  }
  const pieces=[];
  for (let i=0;i<count;i++) {
    const beam=i%5===0;
    const a=beam?w*.29:1+rng()*w*.15, b=.14+rng()*.32, c=beam ? .32 : 1+rng()*d*.12;
    pieces.push({x:(rng()-.5)*w*.93,z:(rng()-.5)*d*.93,a,b,c,
      angle:rng()*Math.PI, lift:1+rng()*(tower?6:3)});
    blocks.setColorAt(i,new THREE.Color(beam?0x49423e:[0x94887b,0xb8afa1,0x827b71,0x695d53][i%4]));
  }
  const dir=Math.atan2(hit.x-x,hit.z-z);
  const duration=tower?Math.min(4.8,1.6+Math.sqrt(h)*.19):0;
  const job={rec,blocks,plume,pieces,tower,dir,y,h,w,d,duration,time:0};
  active.push(job);
  pose(job);
  invalidateShadows();
}

// Blasts use the collision grid. A high facade hit can break glass but
// cannot start the tower sequence. Test in local space for angled houses.
export function blastStructures(p) {
  const radius=2.35, hits=new Set();
  for (const box of querySolidBoxes(p.x-radius,p.x+radius,p.z-radius,p.z+radius)) {
    const rec=box.structure;
    if (!rec || rec.destroyed || hits.has(rec)) continue;
    const sk=rec.data?.tower;
    const base=rec.object?.position.y ?? rec.xf.y;
    if (p.y<base-1 || ((sk || rec.prefab==='westside_tower') && p.y>base+(sk?.lobbyH??4))) continue;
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
  for (const rec of hits) collapse(rec,p);
}
hooks.structureBlast=blastStructures;

function pose(job) {
  const {rec,blocks,plume,pieces,tower,dir,y,h,w,d,duration,time}=job;
  const t=duration?Math.min(1,time/duration):1;
  if (tower && !job.impacted) {
    const root=rec.object, fall=t*t;
    // Move the intact facade as one rigid group. The lower floors disappear
    // below the dust line while the roof tips toward the failed side.
    const tilt=.35*fall;
    root.rotation.set(tilt*Math.cos(dir),0,-tilt*Math.sin(dir));
    root.position.y=y-(h+6)*fall;
    root.updateMatrix();
    if (t===1) {
      root.visible=false;
      job.impacted=true;
      sfx.explosion(blocks.position);
    }
  }
  const u=Math.min(1,Math.max(0,(time-duration+.28*t)/1.18));
  if (job.lastFlight!==u) for (let i=0;i<pieces.length;i++) {
    const {x,z,a,b,c,lift,angle}=pieces[i];
    const flight=4*u*(1-u), spread=.54+u*.46;
    piece.position.set(x*spread,b/2+flight*lift,z*spread);
    piece.rotation.set(flight*angle,angle+flight,flight*2);
    piece.scale.set(a,b,c);
    piece.updateMatrix();
    blocks.setMatrixAt(i,piece.matrix);
  }
  if (job.lastFlight!==u) blocks.instanceMatrix.needsUpdate=true;
  job.lastFlight=u;
  const fade=Math.max(0,(time-duration)/2);
  plume.material.opacity=.37*(1-fade);
  for(let i=0;i<plume.count;i++) {
    const a=i*Math.PI/6, r=.32+.28*fade, size=(.12+.09*t+.12*fade)*Math.min(w,d);
    piece.position.set(Math.cos(a)*r*w,size*(.35+fade),Math.sin(a)*r*d);
    piece.scale.set(size,size*(.7+.2*(i%3)),size);
    piece.updateMatrix();
    plume.setMatrixAt(i,piece.matrix);
  }
  plume.instanceMatrix.needsUpdate=true;
}

export function update(dt) {
  for(let i=active.length-1;i>=0;i--) {
    const job=active[i];
    job.time=Math.min(job.duration+2,job.time+dt);
    pose(job);
    if (job.time<job.duration+2) continue;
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
  for(const {blocks,plume} of active) {
    plume.material.dispose();
    discard(plume);
    discard(blocks);
  }
  for(const mesh of settled) discard(mesh);
  active.length=settled.length=0;
}
