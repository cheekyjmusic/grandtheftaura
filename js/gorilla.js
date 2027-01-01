import { morphView } from './morphView.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AnimationMixer, LoopOnce, MathUtils, Vector3, Quaternion } from 'three';
import { player as p, keys, gameState, terrainH, collidesHorizontally, computeSupportFloor } from './state.js';
import { querySolidBoxes } from './worldkit.js';
import * as treeDamage from './worldObjects/treeDamage.js';

let rig, grip, flight, wall, cooldown=0, ready=false;
export async function loadGorilla(){
  if(rig) return rig;
  const {scene:mesh,animations}=await new GLTFLoader().loadAsync(new URL('../assets/models/gorilla.glb',import.meta.url).href);
  mesh.traverse(o=>{
    if(!o.isSkinnedMesh) return;
    o.castShadow=o.receiveShadow=true;
    o.frustumCulled=false;
  });
  const mixer=new AnimationMixer(mesh);
  const actions=Object.fromEntries(animations.map(c=>[c.name,mixer.clipAction(c)]));
  for(const key of ['Jump','Attack','Swing']){
    actions[key].setLoop(LoopOnce,1);
    actions[key].clampWhenFinished=true;
  }
  const arms=['left','right'].map(side=>{
    const bone=part=>mesh.getObjectByProperty('type','SkinnedMesh')
      .skeleton.bones.find(b=>b.name.replaceAll('_','').startsWith('arm'+side+part));
    const shoulder=bone('shoulder2');
    return {shoulder,elbow:bone('elbow'),wrist:bone('wrist'),sign:side==='left'?1:-1};
  });
  const bones=mesh.getObjectByProperty('type','SkinnedMesh').skeleton.bones;
  const joints=new Map();
  for(const bone of bones){
    if(bone.name.includes('shoulder') && !arms.some(a=>a.shoulder===bone))continue;
    const name=bone.name.replaceAll('_','').replace(/\d+$/,'');
    if(/^(spinelower|leg(left|right)(thigh|knee)|arm(left|right)(elbow|shoulder))$/.test(name))
      joints.set(name,{bone,base:bone.quaternion.clone()});
  }
  const fingers=bones.filter(b=>b.name.includes('rightfinger') && !b.name.includes('thumb'))
    .map(bone=>({bone,rest:bone.quaternion.clone()}));
  rig={mesh,mixer,actions,arms,joints,fingers};
  return rig;
}

export function releaseTree(){
  wall=grip=flight=null;
  cooldown=0;
  ready=false;
}

function nearby(x,z,r){
  const result=[];
  for(const b of querySolidBoxes(x-r,x+r,z-r,z+r)){
    if(b.dead || !/(^tree$|_tree$|_trunk$)/.test(b.tag))continue;
    // Older tree batches expose only the collision box.
    const tree=treeDamage.treeForBox?.(b);
    if(tree?.fallen)continue;
    const tx=(b.minX+b.maxX)/2,tz=(b.minZ+b.maxZ)/2;
    const radius=(b.maxX-b.minX)/2;
    const top=Math.max(b.maxY,b.minY+(tree?.h??0));
    result.push({b,x:tx,z:tz,radius,top,base:b.minY,crown:tree?.radius??radius*3});
  }
  return result;
}

function grab(){
  for(const tree of nearby(p.x,p.z,5)){
    const d=Math.hypot(p.x-tree.x,p.z-tree.z);
    const canopy=p.y+2.25>tree.base+.56*(tree.top-tree.base);
    if(p.y+.35>tree.top || p.y+2.25<tree.base || d>Math.max(tree.radius+.65,canopy?tree.crown+.32:0))continue;
    return {...tree,px:p.x,py:p.y,pz:p.z};
  }
}

function target(dx,dz){
  let best,score=Infinity;
  for(const tree of nearby(p.x,p.z,15)){
    const x=tree.x-p.x,z=tree.z-p.z,d=Math.hypot(x,z);
    if(tree.b===grip.b || d<1.5 || d>15)continue;
    const alignment=(dx*x+dz*z)/d;
    const py=Math.max(tree.base+.75,Math.min(tree.top-1.7,p.y+1.8));
    const cost=d+9*(1-alignment)+Math.abs(py-p.y);
    if(alignment<.3 || Math.abs(py-p.y)>6 || cost>=score)continue;
    score=cost;
    const offset=(tree.radius+.52)/d;
    best={...tree,px:tree.x-x*offset,py,pz:tree.z-z*offset};
  }
  return best;
}

// Own translation only while attached. Free flight uses the normal movement solver.
export function swingFrame(dt){
  cooldown=Math.max(0,cooldown-dt);
  if(!keys.Space || p.grounded || gameState.inCar || wall?.b.dead || grip?.b.dead || flight?.to.b.dead){
    releaseTree();
    return false;
  }
  if(cooldown)return false;
  if(!grip && !flight && !wall){
    wall=findWall();
  }
  if(wall)return climbWall(dt);
  if(!grip && !flight){
    grip=grab();
    if(!grip)return false;
    ready=false;
    grip.delay=.22;
  }
  const f=+(!!(keys.KeyW||keys.ArrowUp))-!!(keys.KeyS||keys.ArrowDown);
  const r=+(!!(keys.KeyD||keys.ArrowRight))-!!(keys.KeyA||keys.ArrowLeft);
  const len=Math.hypot(f,r);
  if(grip && !flight){
    grip.delay-=dt;
    if(!len || grip.delay<=0)ready=true;
    if(ready && len){
      const c=Math.cos(p.yaw),s=Math.sin(p.yaw);
      const dx=(r*c-f*s)/len,dz=(-f*c-r*s)/len;
      const to=target(dx,dz);
      if(!to){
        releaseTree();
        cooldown=1.1;
        p.vy=4;p.pvx=dx*9;p.pvz=dz*9;
        return false;
      }
      flight={to,t:0,duration:.45+Math.hypot(to.px-p.x,to.pz-p.z)/22};
    }
  }
  if(flight){
    const {to,duration}=flight;
    const t=Math.min(1,flight.t+=dt/duration);
    const a=t*t*(3-2*t);
    p.x=MathUtils.lerp(grip.px,to.px,a);
    p.z=MathUtils.lerp(grip.pz,to.pz,a);
    p.y=Math.max(terrainH(p.x,p.z)+.35,MathUtils.lerp(grip.py,to.py,a)+Math.sin(Math.PI*t)*1.45);
    if(t===1){grip=to;flight=null;ready=false;grip.delay=.32;}
  }
  p.pvx=p.pvz=p.vy=p.coyote=p.jumpBuffer=0;
  p.ragdoll=false;
  p.peakAirY=p.y;
  return true;
}

export function renderGorilla(dt,human,arms,punch={},limbs,swimming=false){
  rig.mesh.visible=!gameState.inCar && !!gameState.thirdPerson;
  if(gameState.inCar){releaseTree();return;}
  human.visible=false;
  const speed=Math.hypot(p.pvx,p.pvz);
  const tree=wall??flight?.to??grip;
  const clip=wall?'Hang':flight?'Swing':grip?'Hang':p.attackTimer>0?'Attack':!p.grounded?'Jump':speed>8?'Run':speed>.2?'Walk':'Idle';
  const action=rig.actions[clip];
  if(action!==rig.action){
    rig.action?.fadeOut(.09);
    rig.action=action;
    action.reset().fadeIn(.09).play();
  }
  action.timeScale=flight?.duration ? .76/flight.duration : clip==='Attack'?.46/Math.max(.1,p.attackDuration):1;
  rig.mesh.position.set(p.x,p.y,p.z);
  rig.mesh.rotation.y=tree?Math.atan2(tree.x-p.x,tree.z-p.z):p.bodyYaw+Math.PI;
  for(const {bone,base} of rig.joints.values())bone.quaternion.copy(base);
  rig.mixer.update(dt);
  for(const {bone,base} of rig.joints.values())base.copy(bone.quaternion);
  const progress=p.attackTimer>0?1-p.attackTimer/Math.max(.01,p.attackDuration):1;
  const strike=gameState.activeRightWeapon==='fists' && !tree && !swimming;
  const wind=strike?(punch.charging?punch.windup:(punch.swingStartWindup||0)*(1-MathUtils.smoothstep(progress,0,.29))):0;
  const hit=strike?MathUtils.smoothstep(progress,.1,.34)*(1-MathUtils.smoothstep(progress,.49,.94)):0;
  if(p.grounded && rig.airborne)rig.landing=.42;
  rig.airborne=!p.grounded && !swimming;
  rig.landing=p.grounded?Math.max(0,(rig.landing||0)-dt):0;
  const land=Math.sin(Math.PI*Math.pow(1-rig.landing/.42,.5));
  const air=rig.airborne && !tree ? MathUtils.smoothstep(p.vy,-12,7) : 0;
  morphView(rig.mesh,arms,dt,{arms:limbs,wind,hit,air,land});
  rig.mesh.position.y-=land*.29;
  rig.mesh.translateZ(.31*hit-.11*wind);
  bend('spinelower',.49*land+.13*hit,-.74*wind+.32*hit);
  for(const side of ['left','right']){
    bend('leg'+side+'thigh',-.79*land-.33*air);
    bend('leg'+side+'knee',1.53*land+.56*air);
  }
  if(!tree){
    bend('armrightshoulder',1.45*wind-.32*hit-.72*air-.72*land,0,-.55*wind);
    bend('armrightelbow',-.91*wind+.15*hit);
    bend('armleftshoulder',-.73*wind+.35*hit-.65*air-.72*land,0,.35*air);
  }
  const right=rig.arms[1];
  if(hit>.001){
    // Drive both segments through the same contact point at full extension.
    const point=rig.mesh.localToWorld(goal.set(-.12,1.34,1.6));
    aimSegment(right.shoulder,right.elbow,point,hit);
    aimSegment(right.elbow,right.wrist,point,hit);
  }
  for(const {bone,rest} of rig.fingers){
    bone.quaternion.copy(rest);
    bone.rotateX(-1.14*Math.min(1,wind+hit));
  }
  if(wall || (grip && !flight)) aimHands(wall??grip);
}

// Align the animated reach with the contact surface in shoulder-parent space.
const origin=new Vector3(),direction=new Vector3(),goal=new Vector3(),rotation=new Quaternion();
function aimHands(tree){
  const distance=Math.hypot(tree.x-p.x,tree.z-p.z);
  const depth=Math.min(.56,Math.max(.28,distance-tree.radius));
  for(const {shoulder,wrist,sign} of rig.arms){
    const parent=shoulder.parent;
    origin.copy(shoulder.position);
    parent.worldToLocal(wrist.getWorldPosition(direction)).sub(origin).normalize();
    const stroke=tree===wall?sign*Math.sin(wall.phase):0;
    goal.set(sign*.23,2.14+.34*stroke,depth);
    if(tree===wall)bend(sign>0?'legleftthigh':'legrightthigh',-.4+.36*stroke);
    parent.worldToLocal(rig.mesh.localToWorld(goal)).sub(origin).normalize();
    shoulder.quaternion.premultiply(rotation.setFromUnitVectors(direction,goal));
  }
}


// Convert rig-space deltas to each joint's rolled parent axes after clip sampling.
const inv=new Quaternion(), axisX=new Vector3(1,0,0),axisY=new Vector3(0,1,0),axisZ=new Vector3(0,0,1);
function bend(name,x,y=0,z=0){
  if(Math.abs(x)+Math.abs(y)+Math.abs(z)<.0001)return;
  const {bone}=rig.joints.get(name);
  bone.parent.getWorldQuaternion(inv).invert().multiply(rig.mesh.quaternion);
  rotation.setFromAxisAngle(axisX,x);
  rotation.premultiply(turn.setFromAxisAngle(axisY,y));
  rotation.premultiply(turn.setFromAxisAngle(axisZ,z));
  bone.quaternion.premultiply(rotation.premultiply(inv).multiply(inv.invert()));
}
const turn=new Quaternion();

function aimSegment(joint,child,target,weight){
  direction.copy(child.position).normalize().applyQuaternion(joint.quaternion);
  joint.parent.worldToLocal(origin.copy(target)).sub(joint.position).normalize();
  rotation.setFromUnitVectors(direction,origin).multiply(joint.quaternion);
  joint.quaternion.slerp(rotation,weight);
}

// Outward normals in clockwise order. Each face has its own horizontal tangent.
function faces(b){
  const {c=1,s=0,hx=(b.maxX-b.minX)/2,hz=(b.maxZ-b.minZ)/2}=b.oriented??{};
  const cx=(b.minX+b.maxX)/2,cz=(b.minZ+b.maxZ)/2;
  return [[s,c,hz,hx],[c,-s,hx,hz],[-s,-c,hz,hx],[-c,s,hx,hz]].map(([nx,nz,d,w])=>
    ({nx,nz,w,x:cx+d*nx,z:cz+d*nz}));
}

function findWall(){
  let best,score=Infinity;
  for(const b of querySolidBoxes(p.x-1,p.x+1,p.z-1,p.z+1)){
    if(b.dead || b.trigger || b.ramp || b.water || b.maxY-b.minY<2.1 ||
       b.maxY<p.y+.25 || b.minY>p.y+1.8 || /tree|trunk|pole|rock|boulder|sign|lamp/.test(b.tag))continue;
    const sides=faces(b);
    for(const [i,f] of sides.entries()){
      const dx=p.x-f.x,dz=p.z-f.z;
      const dist=dx*f.nx+dz*f.nz,offset=dx*f.nz-dz*f.nx;
      const facing=Math.sin(p.yaw)*f.nx+Math.cos(p.yaw)*f.nz;
      if(f.w<.72 || dist<0 || dist>.78 || Math.abs(offset)>f.w+.1 || facing<.15)continue;
      if(dist-facing*.25>=score)continue;
      score=dist-facing*.25;
      best={b,sides,i,offset,phase:0,radius:0};
    }
  }
  return best;
}

function climbWall(dt){
  const up=Number(!!(keys.KeyW||keys.ArrowUp))-Number(!!(keys.KeyS||keys.ArrowDown));
  const across=Number(!!(keys.KeyD||keys.ArrowRight))-Number(!!(keys.KeyA||keys.ArrowLeft));
  const step=dt/Math.max(1,Math.hypot(up,across));
  let i=wall.i,f=wall.sides[i],offset=wall.offset+across*step*4.8;
  if(Math.abs(offset)>f.w && across){
    i=(i+across+4)%4;
    f=wall.sides[i];
    offset=-across*(f.w-.04);
  }
  const gap=Math.max(.56,p.radius+.08);
  const x=f.x+offset*f.nz,z=f.z-offset*f.nx;
  const nx=x+gap*f.nx,nz=z+gap*f.nz;
  const y=p.y+up*step*6;
  p.vy=p.pvx=p.pvz=p.jumpBuffer=p.coyote=0;
  p.ragdoll=false;
  if(up>0 && y>=wall.b.maxY){
    const top=wall.b.maxY,tx=x-gap*f.nx,tz=z-gap*f.nz;
    const roof=computeSupportFloor(tx,tz,top,p.radius);
    if(roof>=top-.1 && !collidesHorizontally(tx,tz,roof,p.height,p.radius)){
      Object.assign(p,{x:tx,z:tz,y:roof,peakAirY:roof,grounded:true});
      releaseTree();
      return true;
    }
    const next=findWall();
    if(next && next.b!==wall.b && next.b.maxY>top)wall=next;
    return true;
  }
  const floor=computeSupportFloor(nx,nz,p.y,p.radius);
  if(up<0 && y<=floor){
    p.y=p.peakAirY=floor;p.grounded=true;
    releaseTree();
    return true;
  }
  if(y+1.7<wall.b.minY){releaseTree();return false;}
  if(!collidesHorizontally(nx,nz,y,p.height,p.radius)){
    Object.assign(p,{x:nx,y,z:nz,peakAirY:y});
    Object.assign(wall,{x,z,i,offset});
    wall.phase+=Math.hypot(across,up)*step*10;
  }else if(wall.x===undefined){releaseTree();return false;}
  return true;
}
