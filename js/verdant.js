import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { worldRoot } from './engine.js';
import { isInWater, terrainH, player, gameState, hooks, meteorDrop, pushFeed } from './state.js';
import { jungleCover, planBiome } from './worldPlan.js';
import { querySolidBoxes } from './worldkit.js';
import { propMesh } from './propModels.js';
import { sfx } from './audio.js';

export function mayaResidents() {
  const posts = [[976,-35],[993,-35],[1011,-215],[1029,-215],[1731,-566],[1749,-566],
    [1055,151],[1067,177],[1173,-189],[1194,-212],[1090,240],[1109,254],
    [1358,-56],[1454,-46],[1611,-175],[1703,-312],[1087,-285]];
  return posts.map(([x,z],i)=>({
    x,z,y:terrainH(x,z),name:'MAYA GUARD '+(i+1),role:'maya',yaw:i%2 ? -.64 : .64,
    gender:i%3 ? 'male' : 'female', skin:[0x9a5b38,0x85492f,0xae6946][i%3],
    hair:0x211910,hairstyle:i%2 ? 'bun' : 'short',build:'average',glasses:false,
    topStyle:'tank',bottomStyle:'shorts',shoeStyle:'sandals',
    shirt:[0xf0dcb1,0x8d3226,0x195558][i%3],pants:0x493427,
    line:['Keep your weapons put away here.','Cross the Jade River and follow the trail to Canopy Court.',
      'Watch the shadows under the tallest trees. The tigers stalk quietly.'][i%3]
  }));
}

export function equipGuard(u) {
  for (const [bone,name] of [['torso','maya_sash'],['head','maya_wrap'],['handR','maya_spear']]) {
    const mesh=propMesh(name);
    if (mesh) u[bone].add(mesh);
  }
}

function passable(x,z,y,r) {
  if (!Number.isFinite(y) || y<.09 || isInWater(x,z)) return false;
  for (const b of querySolidBoxes(x-r,x+r,z-r,z+r)) {
    if (!b.dead && !b.trigger && !b.water && b.minY<y+1.42 && b.maxY>y+.29 &&
        x+r>b.minX && x-r<b.maxX && z+r>b.minZ && z-r<b.maxZ) return false;
  }
  return true;
}

function approach(a,x,z,step,r) {
  const heading=Math.atan2(x-a.x,z-a.z);
  const ground=terrainH(a.x,a.z);
  for (const offset of [0,.48,-.48,.93,-.93,1.45,-1.45]) {
    const yaw=heading+offset, dx=Math.sin(yaw), dz=Math.cos(yaw);
    const nx=a.x+dx*step, nz=a.z+dz*step;
    const h=terrainH(nx,nz);
    if (Math.abs(h-ground)>step*1.05+.08 || !passable(nx,nz,h,r)) continue;
    a.x=nx; a.z=nz; a.yaw=yaw;
    return true;
  }
  return false;
}

function sight(a,t,trace) {
  const eye=a.y+(a.kind==='tiger' ? 1.02 : 1.54), end=t.y+(t.crouching ? .81 : 1.27);
  if (trace(a.x,eye,a.z,t.x,end,t.z).nearestBox) return false;
  const samples=Math.ceil(Math.hypot(t.x-a.x,t.z-a.z)/2);
  for (let k=1;k<samples;k++) {
    const f=k/samples;
    if (terrainH(a.x+(t.x-a.x)*f,a.z+(t.z-a.z)*f)>eye+(end-eye)*f) return false;
  }
  return true;
}

export function poseSpear(n) {
  const u=n.mesh.userData;
  const sw=n.moving ? Math.sin(n.walkCycle)*(n.hostile ? .62 : .34) : 0;
  const thrust=n.punchTimer>0 ? Math.sin(Math.PI*n.punchTimer/n.punchDuration)**3 : 0;
  u.legL.rotation.x=sw; u.legR.rotation.x=-sw;
  u.kneeL.rotation.x=-Math.max(0,sw); u.kneeR.rotation.x=Math.min(0,sw);
  u.torso.rotation.set(-.19*thrust,.23*thrust,0);
  u.armL.rotation.set(.12-sw*.65,0,-.08);
  u.elbowL.rotation.set(n.hostile ? .85 : .21,0,0);
  const shoulder=.19+.96*thrust, elbow=.91-.55*thrust;
  u.armR.rotation.set(shoulder,0,.09);
  u.elbowR.rotation.set(elbow,0,0);
  u.handR.rotation.x=-shoulder-elbow-(n.hostile ? 1.03+.43*thrust : .12);
}

export function guardStep(n,targets,dt,time,trace) {
  let seen=null, range=29;
  for (const t of targets) {
    if (t.inCar || !t.weapon || t.weapon==='fists' || meteorDrop.active) continue;
    const dx=t.x-n.x,dz=t.z-n.z,d=Math.hypot(dx,dz);
    if (d>=range || Math.abs(t.y-n.y)>6 || Math.hypot(t.x-n.homeX,t.z-n.homeZ)>44) continue;
    if ((dx*Math.sin(n.yaw)+dz*Math.cos(n.yaw))<d*.27 || !sight(n,t,trace)) continue;
    seen=t; range=d;
  }
  if (seen && !n.hostile && seen.local) pushFeed('PUT YOUR WEAPON AWAY!','border-l-amber-400');
  n.hostile=!!seen;
  n.alertState=seen?'chasing':'patrol';
  n.moving=false;
  if (seen) {
    n.yaw=Math.atan2(seen.x-n.x,seen.z-n.z);
    if (range>1.84) n.moving=approach(n,seen.x,seen.z,dt*4.55,.34);
    else if (n.attackCooldown<=0) {
      n.attackCooldown=1.46;
      n.punchDuration=n.punchTimer=.68;
      n.commit={id:seen.id,yaw:n.yaw,amount:17};
      sfx.swing({x:n.x,y:n.y+1.25,z:n.z});
    }
  } else {
    n.commit=null;
    n.punchTimer=0;
    const phase=time*.23+n.id;
    const x=n.homeX+Math.sin(phase)*2.6,z=n.homeZ+Math.cos(phase)*1.9;
    if (Math.hypot(x-n.x,z-n.z)>.8) n.moving=approach(n,x,z,dt*1.22,.34);
    else n.yaw+=Math.sin(phase)*dt*.64;
  }
  if (n.moving) n.walkCycle+=dt*(seen?11:6);
  poseSpear(n);
}

// Keep just the nearby territories live. Geometry, texture and animation clips are
// shared. Each pooled cat has its own bones, mixer and playback state.
export const tigers=[];
const pool=[], recovery=new Map();
let model, loading, nextSearch=0;
export function prepareTiger() {
  return loading ??= new GLTFLoader().loadAsync(new URL('../assets/models/tiger.glb?gallop=1',import.meta.url).href)
    .then(asset=>{model=asset;return asset;})
    .catch(error=>{loading=null;console.warn('Tiger asset unavailable',error);});
}

export function tigerRig() {
  if (!model) return null;
  if (pool.length) return pool.pop();
  const mesh=model.scene.clone();
  const body=mesh.getObjectByName('Bengal');
  const source=body.skeleton;
  body.bind(new THREE.Skeleton(source.bones.map(b=>mesh.getObjectByName(b.name)),source.boneInverses),body.bindMatrix);
  body.castShadow=body.receiveShadow=true;
  body.frustumCulled=false;
  mesh.scale.setScalar(.84);
  mesh._viewRadius=3;
  const mixer=new THREE.AnimationMixer(mesh);
  const actions=Object.fromEntries(model.animations.map(clip=>[clip.name,mixer.clipAction(clip)]));
  for (const key of ['Jump','Attack']) {
    actions[key].setLoop(THREE.LoopOnce,1);
    actions[key].clampWhenFinished=true;
  }
  return {mesh,mixer,actions,body};
}

export function playTiger(a,name) {
  const action=a.actions[name];
  if (a.action===action) return;
  a.action?.fadeOut(.105);
  a.action=action;
  action.reset().fadeIn(.105).play();
}

const territories=[[0,0],[0,-1],[1,0],[0,1],[-1,0],[-1,-1],[1,1],[-1,1],[1,-1]];
function populate(time) {
  const cx=Math.round(player.x/88),cz=Math.round(player.z/88);
  // Check the player's own territory before the neighbouring ones.
  for (const [di,dj] of territories) {
    const i=cx+di,j=cz+dj;
    const key=i*100+j;
    if (tigers.length>=4 || recovery.get(key)>time || tigers.some(a=>a.key===key)) continue;
    for (let k=0;k<10;k++) {
      const angle=key*1.782+k*2.4;
      const x=i*88+Math.sin(angle)*(14+2*k),z=j*88+Math.cos(angle)*(14+2*k);
      const distance=Math.hypot(x-player.x,z-player.z);
      if (distance<20 || distance>92 || jungleCover(x,z)<.17 || planBiome(x,z)!=='jungle') continue;
      const y=terrainH(x,z);
      if (!passable(x,z,y,1) || tigers.some(a=>Math.hypot(a.x-x,a.z-z)<38)) continue;
      const rig=tigerRig();
      const a={...rig,key,kind:'tiger',name:'TIGER',spawned:true,x,y,z,homeX:x,homeZ:z,
        hp:135,yaw:angle,state:'roam',cool:0,leap:0,strike:0,stun:0,alert:0};
      worldRoot.add(a.mesh);
      tigers.push(a);
      break;
    }
  }
}

export function hurtTiger(a) {
  a.leap=a.strike=0;
  if (a.hp<=0) {
    a.state='dead';
    a.deadTimer=3;
    pushFeed('TIGER DOWN','border-l-amber-400');
  } else {
    a.alert=10;
    a.stun=.24;
  }
}

let callIn=0;
function forestSounds(dt) {
  callIn-=dt;
  if (callIn>0 || !sfx.enabled || !sfx.ctx) return;
  callIn=2.5+Math.random()*4;
  const volume=jungleCover(player.x,player.z);
  if (volume>.1 && player.y-terrainH(player.x,player.z)<24) sfx.forestCall(volume);
}

export function updateTigers(dt,time,trace) {
  const inside=player.x>690 && player.x<2130 && player.z<350 && player.z>-1250 &&
    planBiome(player.x,player.z)==='jungle';
  if (inside) forestSounds(dt);
  if (inside && time>=nextSearch) {
    nextSearch=time+(model?.scene ? .65 : 2);
    if (model) populate(time);
    else prepareTiger();
  }
  for (let i=tigers.length-1;i>=0;i--) {
    const a=tigers[i],dx=player.x-a.x,dz=player.z-a.z,d=Math.hypot(dx,dz);
    const dead=a.state==='dead';
    if (d>122 || (dead && (a.deadTimer-=dt)<=0)) {
      if (dead) recovery.set(a.key,time+105);
      a.mesh.removeFromParent();
      a.mixer.stopAllAction();
      pool.push({mesh:a.mesh,mixer:a.mixer,actions:a.actions,body:a.body});
      tigers.splice(i,1);
      continue;
    }
    const y=terrainH(a.x,a.z);
    if (dead) {
      a.mesh.rotation.z=Math.min(1.51,(3-a.deadTimer)*4);
      a.mesh.position.y=y+.32*Math.sin(a.mesh.rotation.z);
      continue;
    }
    a.stun-=dt; a.cool-=dt; a.alert-=dt;
    const canHunt=inside && !gameState.tigerForm && !gameState.inCar && !meteorDrop.active && gameState.hp>0 &&
      Math.hypot(player.x-a.homeX,player.z-a.homeZ)<109 && Math.abs(player.y-y)<13;
    if (canHunt && d<(player.crouching ? 31 : 61)) a.alert=6;
    const hunting=canHunt && a.alert>0;
    let clip='Idle', lift=0;
    if (a.stun>0) {
      a.state='stunned';
    } else if (a.leap>0) {
      a.leap=Math.max(0,a.leap-dt);
      lift=4*.94*a.leap*(.667-a.leap)/(.667*.667);
      const left=Math.hypot(a.x-a.landX,a.z-a.landZ);
      if (left>.01) approach(a,a.landX,a.landZ,Math.min(dt*8,left),.5);
      clip='Jump';
    } else if (a.strike>0) {
      a.strike-=dt;
      clip='Attack';
      if (a.strike<=.375 && !a.hit) {
        a.hit=true;
        if (hunting && d<2.36 && Math.abs(player.y-y)<1.6 &&
            dx*Math.sin(a.yaw)+dz*Math.cos(a.yaw)>d*.3 && sight(a,player,trace)) {
          hooks.applyPlayerDamage(22,'TIGER');
        }
      }
    } else if (hunting) {
      a.yaw=Math.atan2(dx,dz);
      if (d<1.85) {
        if (a.cool<=0 && sight(a,player,trace)) {
          a.state='attack'; a.hit=false; a.strike=.75; a.cool=1.58;
          clip='Attack'; sfx.swing({x:a.x,y:y+.9,z:a.z});
        }
      } else if (d>4.6 && d<6.5 && a.cool<=0 && Math.abs(y-player.y)<1.75 && sight(a,player,trace)) {
        a.state='pounce'; a.leap=.667;
        a.landX=player.x-1.3*dx/d; a.landZ=player.z-1.3*dz/d;
        clip='Jump';
      } else {
        const run=d<36 || a.hp<135;
        if (run && !a.warned) {
          a.warned=true;
          sfx.growl({x:a.x,y:y+.9,z:a.z});
        }
        a.state=run?'chase':'stalk';
        if (approach(a,player.x,player.z,(run?8.8:2.55)*dt,.5)) clip=run?'Run':'Walk';
      }
    } else {
      a.state='roam';
      const angle=.16*time+a.key;
      const x=a.homeX+12*Math.sin(angle),z=a.homeZ+12*Math.cos(angle);
      if (Math.hypot(x-a.x,z-a.z)>1 && approach(a,x,z,dt*1.84,.5)) clip='Walk';
    }
    a.y=terrainH(a.x,a.z)+lift;
    a.mesh.position.set(a.x,a.y,a.z);
    const slope=terrainH(a.x+.6*Math.sin(a.yaw),a.z+.6*Math.cos(a.yaw))-a.y+lift;
    a.mesh.rotation.set(-Math.atan(slope/.6)*.72,a.yaw,0,'YXZ');
    a.body.castShadow=d<32;
    playTiger(a,clip);
    a.mixer.update(dt);
  }
}
