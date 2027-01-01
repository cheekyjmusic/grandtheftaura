import * as THREE from 'three';
import R from '@dimforge/rapier3d-compat';
import { terrainH } from '../state.js';
import { querySolidBoxes } from '../worldkit.js';

// A short-lived local world keeps large fragments out of traffic simulation
// and works even when the jet is beyond the streamed physics chunks.
const step=1/30;
const part=new THREE.Object3D();
const local=new THREE.Vector3(), rotation=new THREE.Quaternion();
const colors=[0x57524e,0xa59b8d,0x44494a,0xbfb5a8,0x59676e,0x909089,0x85817c,0x383c3d,0x737775];
export const piecesPerFloor=6*colors.length;

export function prepareFall(job) {
  const {x,y,z}=job.blocks.position;
  const {dx,dz,h,w,d,edge}=job;
  const world=job.world=new R.World({x:0,y:-24,z:0});
  world.timestep=step;
  const span=h+Math.max(w,d)+50;
  const cx=dx*h*.5, cz=dz*h*.5;
  const n=Math.min(48,Math.ceil(span/4)), heights=new Float32Array((n+1)**2);
  for(let i=0;i<=n;i++) for(let j=0;j<=n;j++)
    heights[i*(n+1)+j]=terrainH(x+cx+span*(i/n-.5),z+cz+span*(j/n-.5))-y;
  world.createCollider(R.ColliderDesc.heightfield(n,n,heights,{x:span,y:1,z:span},
    R.HeightFieldFlags.FIX_INTERNAL_EDGES).setTranslation(cx,0,cz));

  const reach=edge+h+12, pad=job.width+12;
  const seen=new Set();
  job.obstacles=[];
  for(const b of querySolidBoxes(x+Math.min(0,dx*reach)-pad,x+Math.max(0,dx*reach)+pad,
      z+Math.min(0,dz*reach)-pad,z+Math.max(0,dz*reach)+pad)) {
    if(b.dead || b.solid===false || b.maxY<y+.35 || b.minY>y+h+5) continue;
    const owner=b.structure;
    if(owner?.destroyed || (owner && seen.has(owner))) continue;
    const sk=owner?.data?.tower;
    let bx=(b.minX+b.maxX)/2-x,bz=(b.minZ+b.maxZ)/2-z;
    let hx=b.oriented?.hx??(b.maxX-b.minX)/2,hz=b.oriented?.hz??(b.maxZ-b.minZ)/2;
    let bottom=b.minY-y,top=b.maxY-y,yaw=Math.atan2(b.oriented?.s??0,b.oriented?.c??1);
    if(sk || (owner?.row.w && owner.row.d && owner.row.h)) {
      seen.add(owner);
      bx=owner.xf.x-x; bz=owner.xf.z-z;
      hx=(sk?.w??owner.row.w)/2; hz=(sk?.d??owner.row.d)/2;
      bottom=(sk?.baseY??owner.object?.position.y??owner.xf.y)-y;
      top=bottom+(sk?.h??owner.row.h);
      yaw=owner.row.ry||0;
    }
    if(!(hx>0 && hz>0 && top>bottom)) continue;
    const collider=world.createCollider(R.ColliderDesc.cuboid(hx,(top-bottom)/2,hz)
      .setTranslation(bx,(top+bottom)/2,bz).setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}));
    if(owner) job.obstacles.push({owner,collider});
  }
  world.step();
  job.shell=new R.Cuboid(w*.49,h*.49,d*.49);
  job.angle=0;
  job.omega=.055;
  job.clock=0;
  job.bounds=new THREE.Box3();
  job.margin=Math.hypot(w/2,h/job.rows,d/2);
  job.fragments=[];
  job.puffs=[];
}

function fracture(job) {
  const {world,rec,w,h,d,dx,dz,rng,blocks,omega,edge}=job;
  const root=rec.object;
  root.visible=false;
  blocks.visible=true;
  job.broken=true;
  const rows=job.rows, sx=w/(dx?2:3),sy=h/rows,sz=d/(dz?2:3);
  const across=[-2,0,2],depth=[-1,1];
  for(let i=0;i<rows;i++) for(const a of (dx?depth:across)) for(const b of (dz?depth:across)) {
    const pos=new THREE.Vector3(a*sx/2,(i+.5)*sy,b*sz/2).applyQuaternion(root.quaternion)
      .add(root.position).sub(blocks.position);
    // Preserve tangential velocity at the instant the supporting frame fails.
    const speed=Math.min(32,pos.y*omega);
    const body=world.createRigidBody(R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x,pos.y,pos.z).setRotation(root.quaternion)
      .setLinvel(dx*speed+a*rng()*3,-omega*(pos.x*dx+pos.z*dz-edge)-rng()*3,dz*speed+b*rng()*3)
      .setAngvel({x:dz*omega+rng()-.5,y:rng()-.5,z:-dx*omega+rng()-.5})
      .setAngularDamping(.55).setCcdEnabled(true));
    const collider=world.createCollider(R.ColliderDesc.cuboid(sx*.46,sy*.47,sz*.46)
      .setFriction(.8).setRestitution(.08),body);
    const index=job.fragments.length*colors.length;
    for(let k=0;k<colors.length;k++) blocks.setColorAt(index+k,new THREE.Color(colors[k]));
    job.fragments.push({body,collider,index,sx,sy,sz,pos,q:root.quaternion.clone(),broken:false});
  }
  blocks.instanceColor.needsUpdate=true;
}

function crumble(job,f) {
  const {body,collider,pos}=f;
  f.broken=true;
  f.impactTime=job.clock;
  f.originalHeight=f.sy;
  f.scatter=job.rng()*.6+.4;
  job.puffs.push({x:pos.x,y:pos.y,z:pos.z,start:job.clock});
  if(job.puffs.length>12) job.puffs.shift();
  // The frame buckles into a thin slab. Smaller pieces share its body.
  f.sy=Math.min(1.4,f.sy*.14);
  f.sx*=.78;
  f.sz*=.78;
  const v=body.linvel();
  collider.setHalfExtents({x:f.sx*.48,y:f.sy*.5,z:f.sz*.48});
  body.setLinearDamping(.42);
  body.setLinvel({x:v.x*.48,y:Math.min(0,v.y*.28),z:v.z*.48},true);
  body.setAngvel({x:job.rng()*2-1,y:job.rng()-.5,z:job.rng()*2-1},true);
}

function drawFragment(job,f) {
  const {pos,q,sx,sz,index}=f;
  const age=f.broken?job.clock-f.impactTime:0;
  const sy=f.broken?THREE.MathUtils.lerp(f.originalHeight,f.sy,Math.min(1,age*6)):f.sy;
  const flight=Math.min(1,age*1.25);
  const lift=flight*(1-flight)*f.scatter*9/sy;
  function box(k,x,y,z,w,h,d) {
    part.position.set(x*sx,y*sy,z*sz).applyQuaternion(q).add(pos);
    part.quaternion.copy(q);
    part.scale.set(w*sx,h*sy,d*sz);
    if(f.broken && k>=5) {
      part.rotateY((k-4)*flight*f.scatter);
      part.rotateX(lift*.4);
    }
    part.updateMatrix();
    job.blocks.setMatrixAt(index+k,part.matrix);
  }
  if(f.broken) {
    box(0,0,0,0,.94,.45,.94);
    box(1,-.22,.32,.2,.44,.35,.37);
    box(2,.16,.38,-.27,.62,.44,.12);
    box(3,.29,.4,.18,.23,.56,.44);
    box(4,-.32,.3,-.28,.2,.3,.28);
    const spread=.15+flight*.24;
    box(5,-spread,.5+lift,spread,.12,.26,.22);
    box(6,spread,.48+lift*.8,-spread,.22,.32,.09);
    box(7,0,.57+lift*.6,spread,.35,.22,.07);
    box(8,-spread,.6+lift*1.3,-spread,.13,.24,.11);
  } else {
    box(0,0,0,0,.87,.95,.87);
    box(1,0,.45,0,.98,.09,.98);
    box(2,0,-.46,0,.98,.08,.98);
    box(3,0,0,0,.97,.07,.97);
    box(4,0,0,0,.91,.78,.91);
    box(5,0,.23,0,.96,.025,.96);
    box(6,0,-.23,0,.96,.025,.96);
    box(7,0,0,0,.045,.9,.96);
    box(8,0,0,0,.96,.9,.045);
  }
}

function tick(job) {
  const {world,rec,h,dx,dz,edge,blocks}=job;
  job.clock+=step;
  for(const obstacle of job.obstacles) if(obstacle.collider && obstacle.owner?.destroyed) {
    world.removeCollider(obstacle.collider,false);
    obstacle.collider=null;
  }
  if(!job.broken) {
    const root=rec.object;
    job.omega+=step*(.12+36/h*Math.sin(job.angle));
    job.angle+=step*job.omega;
    const angle=job.angle;
    root.rotation.set(angle*dz,0,-angle*dx);
    root.position.copy(blocks.position).addScaledVector(local.set(dx,0,dz),edge*(1-Math.cos(angle)));
    root.position.y+=edge*Math.sin(angle);
    root.updateMatrix();
    local.set(0,h/2,0).applyQuaternion(root.quaternion).add(root.position).sub(blocks.position);
    if(angle<job.breakAngle && !world.intersectionWithShape(local,root.quaternion,job.shell)) return;
    fracture(job);
  }
  world.step();
  job.bounds.makeEmpty();
  for(const f of job.fragments) {
    f.pos.copy(f.body.translation());
    f.q.copy(f.body.rotation());
    job.bounds.expandByPoint(f.pos);
    if(f.broken) {
      const v=f.body.linvel();
      f.resting=job.clock-f.impactTime>.4 && v.x*v.x+v.y*v.y+v.z*v.z<1;
      if(v.y>4) f.body.setLinvel({x:v.x,y:4,z:v.z},true);
      continue;
    }
    let impact=false;
    world.contactPairsWith(f.collider,other=>{
      if(!other.parent() || other.parent().isSleeping()) impact=true;
    });
    if(impact || job.clock>7) crumble(job,f);
  }
}

// Query the actual sections, including those deflected sideways by a roof.
export function fragmentHit(job,p,rx,rz,height) {
  local.set(p.x,p.y,p.z).sub(job.blocks.position);
  if(job.bounds.distanceToPoint(local)>job.margin+rx+rz+height) return false;
  for(const f of job.fragments) {
    if(f.resting) continue;
    local.set(p.x,p.y+height/2,p.z).sub(job.blocks.position).sub(f.pos);
    if(local.lengthSq()>(Math.max(f.sx,f.sy,f.sz)+rx+rz+height)**2) continue;
    local.applyQuaternion(rotation.copy(f.q).invert());
    const r=Math.max(rx,rz,height/2);
    const sy=f.impactTime===job.clock?f.originalHeight:f.sy;
    if(Math.abs(local.x)<=f.sx*.48+r && Math.abs(local.y)<=sy*.5+r &&
       Math.abs(local.z)<=f.sz*.48+r) return true;
  }
  return false;
}

export function advanceFall(job,checkHits) {
  const previous=job.clock;
  while(job.clock+step<=job.time+1e-6) {
    tick(job);
    if(job.broken && job.fragments.some(f=>!f.resting)) checkHits();
  }
  if(!job.broken || job.clock===previous) return;
  for(const f of job.fragments) drawFragment(job,f);
  job.blocks.instanceMatrix.needsUpdate=true;
}
