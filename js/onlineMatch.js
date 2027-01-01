import * as THREE from 'three';
import { AIRFIELD, STARTER_HOME, LOS_AURA_DZ } from './worldPlan.js';
import { gameState as game, player, hooks, terrainH, computeSupportFloor, collidesHorizontally, pushFeed } from './state.js';
import { worldRoot } from './engine.js';
import { buildPlayerRigMesh, disposeCharacterRig } from './characterModels.js';

export const modes = {
  story:{name:'Story',description:'Wake up at the cardboard house and explore the city together.'},
  pvp:{name:'PvP',description:'Free-for-all. Grab supply drops and be first to score 10 eliminations.'},
  zombies:{name:'Zombie defense',description:'Protect the signal tower together through five waves.'}
};
export const districts = {
  east:{name:'Eastgate',x:380,z:-465,r:86},
  runway:{name:'Redrock runway',x:812,z:AIRFIELD.rz,r:106},
  coast:{name:'Los Aura airport',x:405,z:LOS_AURA_DZ+552,r:90}
};
export const settings = {mode:'story',area:'east',live:false};
export function configure(config) {
  if (!config || !Object.hasOwn(modes,config.mode) || !Object.hasOwn(districts,config.area)) return false;
  settings.mode=config.mode;
  settings.area=config.area;
  return true;
}
const root = new THREE.Group();
const enemies = new Map();
let district, target, beacon, drop, canopy, label, clock, next, wave, remaining, integrity, outcome, roundEnd;
let seq=0, scores={}, lastAttacker, lastHit, roster;
const arena = () => settings.live && settings.mode!=='story';
const host = () => hooks.mpIsHost();
const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const floor = (x,z) => computeSupportFloor(x,z,Math.max(0,terrainH(x,z))+.65,.34);
function clearPoint(x,z,max=14) {
  for (let i=0;i<100;i++) {
    const r=max*Math.sqrt(i/100), a=i*2.39996;
    const X=x+r*Math.cos(a), Z=z+r*Math.sin(a);
    const y=floor(X,Z);
    if (y>=0 && !collidesHorizontally(X,Z,y,1.85,.44)) return {x:X,y:y+.03,z:Z};
  }
  return {x,y:floor(x,z)+.08,z};
}
function spawn(index) {
  if (settings.mode==='story') {
    const {x,y,z}=STARTER_HOME;
    return {...clearPoint(x+3.4+Math.floor(index/4)*1.6,z+(index%4-1.5)*1.5,4),yaw:Math.PI/2,pitch:0};
  }
  const angle=index*2.39996, radius=settings.mode==='pvp'?district.r*.59:5;
  const p=clearPoint(target.x+Math.cos(angle)*radius,target.z+Math.sin(angle)*radius);
  return {...p,yaw:Math.atan2(p.x-target.x,p.z-target.z),pitch:0};
}
function loadout() {
  game.rightWeapons=['fists','bat','pistol','ak47','shotgun'];
  game.activeRightWeapon='ak47';
  game.ak47Ammo=30;
  game.ak47Reserve=180;
  game.weaponAmmo={};
  hooks.syncEquippedMeshes();
  hooks.updateHUD(true);
}
function relocate(index) {
  Object.assign(player,spawn(index),{pvx:0,pvz:0,vy:0,grounded:true,ragdoll:false});
  player.peakAirY=player.y;
  player.mantle.active=false;
  hooks.releaseControls?.();
}
function box(w,h,d,color,x,y,z,parent=root) {
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color}));
  mesh.position.set(x,y,z);
  parent.add(mesh);
  return mesh;
}
function buildArena() {
  worldRoot.add(root);
  const wall=new THREE.Mesh(new THREE.CylinderGeometry(district.r,district.r,85,96,1,true),
    new THREE.MeshBasicMaterial({color:0x57daca,side:THREE.DoubleSide,transparent:true,opacity:.105,depthWrite:false}));
  wall.position.set(district.x,target.y+22,district.z);
  root.add(wall);
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(.12,4,.12),
    new THREE.MeshBasicMaterial({color:0x62f8e1}),64);
  const matrix=new THREE.Matrix4();
  for (let i=0;i<posts.count;i++) {
    const a=i*Math.PI/32,x=district.x+district.r*Math.cos(a),z=district.z+district.r*Math.sin(a);
    posts.setMatrixAt(i,matrix.makeTranslation(x,floor(x,z)+2,z));
  }
  root.add(posts);
  if (settings.mode==='pvp') {
    drop=new THREE.Group();
    root.add(drop);
    drop.visible=false;
    box(1.6,1.15,1.25,0xe4a237,0,.6,0,drop);
    for (const x of [-.51,.51]) box(.16,1.22,1.3,0x25282e,x,.59,0,drop);
    canopy=new THREE.Group();
    drop.add(canopy);
    const chute=new THREE.Mesh(new THREE.SphereGeometry(2.55,16,8,0,Math.PI*2,0,Math.PI/2),
      new THREE.MeshStandardMaterial({color:0xff663a,side:THREE.DoubleSide}));
    chute.position.y=4.5;
    chute.scale.y=.53;
    canopy.add(chute);
    for (const sign of [-1,1]) box(.04,4.1,.04,0xf1efe4,sign*1.48,2.75,0,canopy).rotation.z=-sign*.49;
  } else {
    beacon=box(1,2,1,0x195364,target.x,target.y+1,target.z);
    box(.24,3,.24,0x9bd8de,0,1.8,0,beacon);
    box(.62,.35,.62,0x49ffe2,0,3.35,0,beacon);
  }
  label=document.createElement('div');
  label.id='arena-status';
  document.getElementById('hud').append(label);
}
function removeEnemy(id) {
  const e=enemies.get(id);
  if (!e) return;
  e.rig.tpRig.removeFromParent();
  disposeCharacterRig(e.rig);
  enemies.delete(id);
}
function enemy(id,p) {
  const rig=buildPlayerRigMesh({visible:true,lod:'low',skinColor:0x83a171,irisColor:0xdf481f,
    hairColor:0x251f1a,hairstyle:id%2?'none':'short',bodyColor:id%2?0x6b262b:0x444934,
    topStyle:'tshirt',accentColor:0x242524});
  rig.tpTorso.rotation.x=-.29;
  rig.tpArmL.rotation.x=1.24;
  rig.tpArmR.rotation.x=1.46;
  rig.tpHead.rotation.z=.22;
  root.add(rig.tpRig);
  rig.tpRig.position.set(p.x,p.y,p.z);
  const e={...p,id,rig,kind:'infected',spawned:true,hp:55+wave*8,cool:0,yaw:0,stuck:0};
  enemies.set(id,e);
  return e;
}
function damage(e,amount) {
  if (!host() || !e || outcome) return;
  e.hp-=amount;
  if (e.hp<=0) removeEnemy(e.id);
}
function walk(e,to,dt) {
  const angle=Math.atan2(to.x-e.x,to.z-e.z);
  const step=dt*(1.65+wave*.32);
  const side=e.id%2?1:-1;
  for (const offset of [0,.65,-.65,1.3,-1.3,1.8]) {
    const a=angle+side*offset;
    const x=e.x+Math.sin(a)*step,z=e.z+Math.cos(a)*step;
    const y=floor(x,z);
    if (Math.abs(y-e.y)>.55 || collidesHorizontally(x,z,y,1.74,.29)) continue;
    e.x=x;e.z=z;e.y=y;e.yaw=a;
    break;
  }
}
function defend(dt,players) {
  if (!remaining && !enemies.size && next===0) {
    if (wave>=5) return finish('SIGNAL SECURED');
    next=clock+6;
  }
  if (next && clock>=next) {
    wave++;
    remaining=4+wave*2+Math.min(5,players.length-1)*2;
    next=0;
  }
  if (remaining && enemies.size<14) {
    const a=++seq*2.39996;
    const p=clearPoint(target.x+Math.sin(a)*30,target.z+Math.cos(a)*30);
    enemy(seq,p);
    remaining--;
  }
  for (const e of enemies.values()) {
    let goal=target,range=distance(e,goal);
    for (const p of players) {
      const d=distance(e,p);
      if (d<range+2 && Math.abs(e.y-p.y)<2) {goal=p;range=d;}
    }
    if (range>1.65) {
      walk(e,goal,dt);
      e.stuck+=dt;
      if (e.stuck>35) {
        const a=e.id*2.4;
        Object.assign(e,clearPoint(target.x+Math.cos(a)*9,target.z+Math.sin(a)*9,6));
        e.stuck=0;
      }
    } else if (clock>=e.cool) {
      e.cool=clock+1.25;
      e.stuck=0;
      if (goal===target) integrity=Math.max(0,integrity-4);
      else hooks.mpHitPlayer(goal.id,14,'INFECTED');
    }
  }
  if (!integrity) finish('SIGNAL LOST');
}
function reward() {
  game.hp=game.maxHp;
  game.ak47Reserve+=120;
  if (!game.rightWeapons.includes('rpg')) game.rightWeapons.push('rpg');
  hooks.updateHUD(true);
  pushFeed('SUPPLY DROP • RPG + AMMO + HEALTH','border-l-amber-400');
}
function supplies(dt,players) {
  if (clock>=next && !drop.visible) {
    const angle=++seq*2.4;
    const p=clearPoint(target.x+Math.cos(angle)*31,target.z+Math.sin(angle)*31);
    drop.position.set(p.x,p.y+60,p.z);
    drop.visible=canopy.visible=true;
    drop.userData.ground=p.y;
  }
  if (!drop.visible) return;
  drop.position.y=Math.max(drop.userData.ground,drop.position.y-dt*6);
  canopy.visible=drop.position.y>drop.userData.ground;
  if (canopy.visible) return;
  for (const p of players) {
    if (distance(p,drop.position)>2.4 || Math.abs(p.y-drop.position.y)>2) continue;
    hooks.mpWorldEvent({t:'arena_reward',recipient:p.id});
    drop.visible=false;
    next=clock+24;
    break;
  }
}
function finish(message) {
  outcome=message;
  roundEnd=clock+8;
}
function newRound() {
  for (const id of enemies.keys()) removeEnemy(id);
  if (drop) drop.visible=false;
  wave=remaining=0;integrity=100;
  clock=0;next=5;outcome='';scores={};
  lastAttacker=null;
}
export function startMatch(mp) {
  if (settings.live) return;
  settings.live=true;
  roster=mp;
  district=districts[settings.area];
  const index=mp.playerOrder.indexOf(mp.localId);
  if (arena()) target=clearPoint(district.x,district.z);
  hooks.startOnlineGame({story:!arena() && host(),position:spawn(Math.max(0,arena()?index:index-1))});
  if (!arena()) return;
  newRound();
  buildArena();
  loadout();
}
export function endMatch() {
  if (!settings.live) return;
  settings.live=false;
  for (const id of enemies.keys()) removeEnemy(id);
  root.traverse(m=>{
    if (m.isInstancedMesh) m.dispose();
    if (m.isMesh) { m.geometry.dispose(); m.material.dispose(); }
  });
  root.clear();
  root.removeFromParent();
  label?.remove();
  label=drop=canopy=beacon=roster=null;
}

export function matchFrame(dt) {
  if (!arena() || !label) return;
  const edge=district.r-distance(player,district);
  if (edge<0 || player.y>target.y+75 || player.y < target.y-18) {
    relocate(roster.playerOrder.indexOf(roster.localId));
    pushFeed('RETURNED TO COMBAT DISTRICT','border-l-amber-400');
  }
  if (host()) {
    clock+=dt;
    if (outcome) {
      if (clock>=roundEnd) {
        newRound();
        hooks.mpWorldEvent({t:'arena_restart'});
      }
    } else {
      const players=[{id:roster.localId,x:player.x,y:player.y,z:player.z},...hooks.mpTargets()];
      if (drop) supplies(dt,players);
      else defend(dt,players);
    }
  }
  for (const e of enemies.values()) {
    const r=e.rig,phase=clock*7+e.id;
    r.tpRig.position.lerp(e,host()?1:1-Math.exp(-24*dt));
    r.tpRig.rotation.y=e.yaw+Math.PI;
    r.tpLegL.rotation.x=Math.sin(phase)*.44;
    r.tpLegR.rotation.x=-r.tpLegL.rotation.x;
    r.tpTorso.rotation.z=.09*Math.cos(phase*.5);
  }
  let line;
  if (outcome) line=outcome+'  /  NEW ROUND IN '+Math.ceil(roundEnd-clock);
  else if (drop) {
    const p=drop.position;
    const bearing=Math.atan2(p.x-player.x,player.z-p.z)+player.yaw;
    const arrow=['↑','↗','→','↘','↓','↙','←','↖'][(Math.round(bearing*4/Math.PI)+8)&7];
    const supply=drop.visible?'DROP '+arrow+' '+Math.round(distance(p,player))+' m '+(canopy.visible?' • DESCENDING':' • COLLECT'):'DROP IN '+Math.ceil(next-clock)+'s';
    line='PVP   /   '+(scores[roster.localId]||0)+' OF 10   /   '+supply;
  } else {
    const status=next?'NEXT WAVE IN '+Math.ceil(next-clock)+'s':(enemies.size+remaining)+' INFECTED';
    line='WAVE '+wave+'/5   /   SIGNAL '+integrity+'%   /   '+status;
  }
  if (edge<12) line='BOUNDARY  •  '+Math.max(0,Math.floor(edge))+' m   /   '+line;
  if (label.textContent!==line) label.textContent=line;
}

export function matchSnapshot() {
  if (!arena()) return;
  return {clock,next,wave,remaining,integrity,outcome,roundEnd,scores,
    drop:drop?.visible?[...drop.position.toArray(),canopy.visible]:null,
    enemies:[...enemies.values()].map(e=>[e.id,e.x,e.y,e.z,e.yaw])};
}
export function receiveSnapshot(s) {
  if (!arena() || !s || host()) return;
  ({clock,next,wave,remaining,integrity,outcome,roundEnd,scores}=s);
  if (drop) {
    drop.visible=!!s.drop;
    if (s.drop) {
      drop.position.fromArray(s.drop);
      canopy.visible=s.drop[3];
    }
  }
  const seen=new Set();
  for (const [id,x,y,z,yaw] of s.enemies) {
    seen.add(id);
    const e=enemies.get(id)||enemy(id,{x,y,z});
    Object.assign(e,{x,y,z,yaw});
  }
  for (const id of enemies.keys()) if (!seen.has(id)) removeEnemy(id);
}

export function matchEvent(ev) {
  if (!arena()) return;
  if (ev.t==='arena_reward' && ev.recipient===roster.localId) reward();
  if (ev.t==='arena_restart') {
    lastAttacker=null;
    relocate(roster.playerOrder.indexOf(roster.localId));
    game.hp=game.maxHp;
    loadout();
  }
  if (!host() || outcome) return;
  if (ev.t==='arena_melee') {
    const e=enemies.get(ev.enemy);
    const p=ev.by===roster.localId?player:roster.remotePlayers.get(ev.by);
    if (e && p && distance(e,p)<5) damage(e,Math.min(80,Math.max(0,Number(ev.amount)||0)));
  }
  if (ev.t==='arena_death' && drop && ev.killer!==ev.by && roster.playerOrder.includes(ev.killer)) {
    const id=ev.killer;
    scores[id]=(scores[id]||0)+1;
    if (scores[id]>=10) finish((id===roster.localId?roster.username:roster.remotePlayers.get(id)?.name || id)+' WINS');
  }
}
hooks.inArena=arena;
hooks.arenaTargets=()=>arena() && !drop && !outcome ? [...enemies.values()] : [];
hooks.hitInfected=damage;
hooks.arenaBlast=(p,shooter)=>{
  if (!arena() || !host() || outcome) return;
  if (drop && shooter) {
    const players=hooks.mpTargets();
    players.push({x:player.x,y:player.y,z:player.z,id:roster.localId});
    for (const victim of players) {
      const d=Math.hypot(victim.x-p.x,victim.y+.8-p.y,victim.z-p.z);
      if (d<8) hooks.mpHitPlayer(victim.id,Math.ceil(145*(1-d/8)),'RPG',shooter);
    }
  }
  for (const e of enemies.values()) if (distance(e,p)<9 && Math.abs(e.y-p.y)<6) damage(e,140);
};
hooks.arenaAttacker=id=>{
  if (!arena()) return;
  lastAttacker=id;
  lastHit=clock;
};
hooks.arenaRespawn=()=>{
  if (!arena()) return false;
  if (lastAttacker && lastAttacker!==roster.localId && clock-lastHit<6) hooks.mpWorldEvent({t:'arena_death',killer:lastAttacker});
  lastAttacker=null;
  game.hp=game.maxHp;
  hooks.resetArenaMotion?.();
  game.damageCooldown=2;
  relocate(roster.playerOrder.indexOf(roster.localId)+Math.floor(clock));
  loadout();
  return true;
};
