import {filmRaid,clearRaid,yard,resetYard,sealedTunnel} from './raid.js';
import { beginBlast, playBlast, clearBlast } from './blast.js';
import { cargoPrompt, useCargo, restoreCargo, updateCargo } from './cargo.js';
import { giveDetonator, talkBusiness, restoreMission, objective } from './demolition.js';
import * as THREE from 'three';
import { kingpinProp, rifleTable } from '../kingpinProps.js';
import { camera, canvas, worldRoot } from '../engine.js';
import { buildCharacterRig } from '../characterModels.js';
import { addDynamite, buildDynamiteMesh, buildLeftItemMesh, buildRightWeaponMesh, grantRightWeapon, spawnParticles, traceSolid } from '../items.js';
import { gameState, hooks, meteorDrop, player, pushFeed } from '../state.js';
import { sfx } from '../audio.js';
import { STARTER_HOME } from '../worldPlan.js';
import { kingpinFactory } from '../worldGenCities.js';

let sequence='', torch, menu, sets=1, choice=0, relock=false;
const supplies=[];
let hideout, kingpin, rig, bossPosition, stackPosition, stack, cigarette, lighter, ember, minigun, tracer;
let entranceTime = 0, entranceFinished = false, entranceShot = '', entranceShotTime = 0, cinematicVisible = false;
let shot, look, time = 0, lineIndex = 0;
let rifle;
let hostileTime = 0, shotCooldown = 0, tracerTime = 0, idleTime = 0, smokeTimer = 0, discarded, tossOrigin;
let missionOutline, outlineHouse, compassTicks;
const lines = [
  ['Dina Meto', 'Why are you here?'], ['Player', 'I need a job'],
  ['Dina Meto', 'I’ve got a job for you. Five sticks and a detonator. On the house.'],
  ['Dina Meto', 'You know that boarded-up house in Eastgate? I want it gone. Plant all five sticks and get clear before you set them off.']
];
const smooth = (t, a, b) => THREE.MathUtils.smoothstep(t, a, b);
const vec = (x,y,z) => new THREE.Vector3(x,y,z);
const atBoss = (x,y,z) => bossPosition.clone().add(vec(x,y,z));
const el = id => document.getElementById(id);

function poseStanding(amount) {
  const seated = gameState.kingpinRecovery > 0;
  showRecovery(seated);
  if (seated) amount=0;
  kingpin.rotation.x=0;
  kingpin.position.copy(seated ? atBoss(0,-.15,1) : atBoss(0, -.18*(1-amount), .7*amount));
  kingpin.rotation.y = Math.PI;
  rig.torso.rotation.x = -.22*Math.sin(amount*Math.PI);
  for (const side of ['L','R']) {
    rig['leg'+side].rotation.set((1-amount)*Math.PI/2 - (seated ? .105 : 0),0,0);
    rig['knee'+side].rotation.set(-rig['leg'+side].rotation.x,0,0);
    rig['arm'+side].rotation.set(.42*(1-amount),0,0);
    rig['elbow'+side].rotation.set(.68*(1-amount),0,0);
    rig['hand'+side].quaternion.identity();
  }
}
function aimBone(bone, child, target) {
  const dir = target.clone().sub(bone.getWorldPosition(vec(0,0,0))).normalize();
  dir.applyQuaternion(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
  bone.quaternion.setFromUnitVectors(child.position.clone().normalize(),dir);
  bone.updateMatrixWorld(true);
}
export function reach(actor, side, target) {
  const arm=actor['arm'+side], elbow=actor['elbow'+side], hand=actor['hand'+side];
  actor.tpRig.updateWorldMatrix(true,true);
  const shoulder=arm.getWorldPosition(vec(0,0,0));
  const a=shoulder.distanceTo(elbow.getWorldPosition(vec(0,0,0)));
  const b=elbow.getWorldPosition(vec(0,0,0)).distanceTo(hand.getWorldPosition(vec(0,0,0)));
  const direction=target.clone().sub(shoulder), distance=THREE.MathUtils.clamp(direction.length(),.08,a+b-.008);
  direction.normalize();
  const pole=vec(side==='L'?-.52:.52,-1,.18).applyQuaternion(actor.tpRig.getWorldQuaternion(new THREE.Quaternion()));
  pole.addScaledVector(direction,-pole.dot(direction)).normalize();
  const along=(a*a+distance*distance-b*b)/(2*distance);
  aimBone(arm,elbow,shoulder.clone().addScaledVector(direction,along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along))));
  aimBone(elbow,hand,shoulder.clone().addScaledVector(direction,distance));
}
function updateEntrance(dt) {
  if (!gameState.kingpinDoorOpened && !gameState.kingpinJobReceived) {
    entranceTime=0; entranceFinished=false; poseStanding(0);
    if(cigarette)cigarette.visible=false; if(lighter)lighter.visible=false; if(ember)ember.visible=false;
    return;
  }
  entranceTime=Math.min(4.1,entranceTime+dt);
  poseStanding(smooth(entranceTime,0,1.15));
  if (entranceTime>1.15) {
    // Both hands track a common face-relative pose. Solve once per arm
    // after blending targets, so stowing never overwrites a raised wrist.
    const t=entranceTime;
    const pocket=smooth(t,1.15,1.58);
    const lift=smooth(t,1.58,2.31);
    const lower=smooth(t,2.78,3.53);
    const rest=smooth(t,3.53,4.1);
    rig.head.rotation.x=.09*lift*(1-lower);
    kingpin.updateWorldMatrix(true,true);
    for (const side of ['R','L']) {
      const left=side==='L', sign=left?-1:1;
      const start=rig['hand'+side].getWorldPosition(vec(0,0,0));
      const hip=kingpin.localToWorld(vec(sign*.245,.89,-.105));
      const high=rig.head.localToWorld(vec(sign*.069,left?.025:.094,left?-.245:-.193));
      const relaxed=kingpin.localToWorld(vec(sign*.29,1.18,-.32));
      const raised=lift*(1-lower);
      const wrist=start.lerp(hip,pocket).lerp(high,raised)
        .lerp(relaxed,left?rest:lower);
      wrist.z+=.11*Math.sin(Math.PI*raised);
      reach(rig,side,wrist);
      const hand=rig['hand'+side];
      const orientation=hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert()
        .multiply(kingpin.getWorldQuaternion(new THREE.Quaternion()))
        .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-.26,0,-sign*.8)));
      hand.quaternion.slerp(orientation,raised);
    }
    if(cigarette)cigarette.visible=entranceTime>1.55;
    if(lighter)lighter.visible=entranceTime>1.55&&entranceTime<3.55;
    if(ember)ember.visible=entranceTime>=2.55;
  }
  entranceFinished=entranceTime>=4.1;
}
let wantedTexture;
function paperTexture(wanted, headline='') {
  if (wanted) {
    if (!wantedTexture) {
      wantedTexture = new THREE.TextureLoader().load('./assets/images/dinaWanted.png');
      wantedTexture.colorSpace = THREE.SRGBColorSpace;
    }
    return wantedTexture;
  }
  const canvas=document.createElement('canvas'); canvas.width=384;canvas.height=512;
  const ctx=canvas.getContext('2d');ctx.fillStyle=wanted?'#dcc8a2':'#c8c2aa';ctx.fillRect(0,0,384,512);
  ctx.fillStyle='#3c3026';ctx.textAlign='center';ctx.font='bold 36px Georgia';ctx.fillText(wanted?'WANTED':'EASTGATE TIMES',192,47);ctx.fillRect(20,64,344,3);
  if(wanted){
    ctx.fillStyle='#b9ab90';ctx.fillRect(62,82,260,272);
    ctx.fillStyle='#28252a';ctx.beginPath();ctx.ellipse(192,344,112,73,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#a97956';ctx.beginPath();ctx.ellipse(192,210,72,94,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#211a15';ctx.beginPath();ctx.ellipse(192,151,76,41,0,Math.PI,Math.PI*2);ctx.fill();
    ctx.fillRect(126,142,18,46);ctx.fillRect(241,142,17,46);ctx.fillRect(146,186,36,6);ctx.fillRect(202,186,36,6);
    ctx.fillRect(155,199,13,8);ctx.fillRect(216,199,13,8);ctx.fillRect(172,257,40,5);
    ctx.font='bold 42px Georgia';ctx.fillText('DINA METO',192,402);ctx.font='bold 23px Georgia';ctx.fillText('WANTED FOR DYNAMITE CRIMES',192,443);ctx.font='20px Georgia';ctx.fillText('EASTGATE POLICE DEPARTMENT',192,483);
  }else{
    ctx.font='bold 32px Georgia';headline.split('|').forEach((word,i)=>ctx.fillText(word,192,110+i*36));
    ctx.fillStyle='#77766e';ctx.fillRect(24,170,336,150);ctx.fillStyle='#44443e';ctx.fillRect(35,247,89,73);ctx.fillRect(134,218,105,102);ctx.fillRect(250,263,100,57);
    ctx.fillStyle='#a9a99e';for(let i=0;i<6;i++){ctx.beginPath();ctx.ellipse(183+i*14,212-i*5,46,21,-.2,0,Math.PI*2);ctx.fill();}
    ctx.fillStyle='#393731';for(let c=0;c<3;c++)for(let i=0;i<12;i++)ctx.fillRect(24+c*115,337+i*12,80+((i*7+c*5)%25),2);
  }
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;return texture;
}
function paper(wanted, headline, x,y,z,yaw=0){
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(wanted?.62:.76,wanted?.83:1.01),new THREE.MeshStandardMaterial({map:paperTexture(wanted,headline),roughness:.92,side:THREE.DoubleSide}));
  mesh.position.copy(atBoss(x,y,z));mesh.rotation.y=yaw;hideout.add(mesh);
}
function chalkMark(tallies, x, y, z, yaw) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = 'rgba(225, 218, 193, .86)';
  ctx.fillStyle = 'rgba(225, 218, 193, .86)';
  if (tallies) {
    ctx.lineWidth = 7; ctx.lineCap = 'round';
    for (let group = 0; group < 3; group++) {
      const left = 38 + group * 155;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo(left + i * 27, 57 + i * 3);
        ctx.lineTo(left + i * 27 - 5, 195 - i * 2); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(left - 10, 156);
      ctx.lineTo(left + 92, 91); ctx.stroke();
    }
  } else {
    ctx.font = 'italic bold 94px Georgia'; ctx.textAlign = 'center';
    ctx.translate(256, 143); ctx.rotate(-.06); ctx.fillText('rev3nge', 0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.35, .68),
    new THREE.MeshStandardMaterial({ map: texture, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 }));
  mesh.position.copy(atBoss(x, y, z)); mesh.rotation.y = yaw; hideout.add(mesh);
}
const explosives = [], recoveryProps = [];
function registerExplosive(mesh) {
  const bounds = new THREE.Box3().setFromObject(mesh, true).expandByScalar(.025);
  const { min, max } = bounds;
  explosives.push({ explosive:true, mesh, center:bounds.getCenter(new THREE.Vector3()),
    minX:min.x,maxX:max.x,minY:min.y,maxY:max.y,minZ:min.z,maxZ:max.z });
}
function addBarrels() {
  for (const x of [-3.02,3.02]) for (const z of [-1.75,4.78]) {
    const cluster = kingpinProp('powder-barrels');
    if (!cluster) return;
    // Keep each tap, loose stick and powder mesh with its nearest barrel.
    const barrels = [new THREE.Group(),new THREE.Group(),new THREE.Group()];
    cluster.updateMatrixWorld(true);
    const pieces = [];
    cluster.traverse(node => { if (node.isMesh) pieces.push(node); });
    for (const piece of pieces) {
      const center = new THREE.Box3().setFromObject(piece,true).getCenter(new THREE.Vector3());
      barrels[center.x > 0 ? 0 : center.z < 0 ? 1 : 2].attach(piece);
    }
    const group = new THREE.Group();
    group.add(...barrels);
    group.scale.setScalar(13);
    group.position.copy(atBoss(x,.08,z));
    group.rotation.y = x > 0 ? Math.PI : 0;
    hideout.add(group);
    group.updateWorldMatrix(true,true);
    barrels.forEach(registerExplosive);
  }
}
hooks.lairExplosives = () => hideout?.visible ? explosives : null;
hooks.explodeLairProp = prop => {
  if (!prop.mesh.visible) return;
  prop.mesh.visible = false;
  prop.spent = true;
  const { x,y,z } = prop.center;
  sfx.explosion(prop.center);
  hooks.npcBlast?.(prop.center);
  spawnParticles(x,y,z,0xf97316,36,10);
  spawnParticles(x,y,z,0xffdd55,18,7);
  spawnParticles(x,y,z,0x494343,14,3,'smallSmoke');
  function blastDamage(p) {
    const distance = Math.hypot(x-p.x,y-p.y-.9,z-p.z);
    if (distance >= 5 || traceSolid(x,y,z,p.x,p.y+.9,p.z).nearestBox) return 0;
    return Math.ceil(160*(1-distance/5));
  }
  const damage = blastDamage(kingpin.position);
  if (damage) hooks.damageKingpin(damage);
  const hit = blastDamage(player);
  if (hit) {
    hooks.blastKnockback?.(prop.center);
    hooks.applyPlayerDamage?.(hit,'EXPLOSION');
  }
};

// Tevy wheelchair v1 LOD2, CC0 https://tevy.dev/models/wheelchair
function addRecoveryProps() {
  const chair = kingpinProp('wheelchair');
  if (chair) {
    chair.rotation.y = Math.PI;
    chair.position.set(0,.23,-.04);
    chair.scale.setScalar(1.08);
    kingpin.add(chair);
    recoveryProps.push(chair);
  }
  const wrap = new THREE.MeshStandardMaterial({color:0xe7dbc5,roughness:.92});
  for (const arm of [rig.armL,rig.armR]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(.096,.089,.104,20),wrap);
    band.position.y = -.185;
    arm.add(band);
    recoveryProps.push(band);
  }
  recoveryProps.forEach(obj => obj.visible=false);
}
function showRecovery(active) {
  for (const obj of recoveryProps) obj.visible = active;
}
function downPose() {
  showRecovery(false);
  poseStanding(1);
  kingpin.rotation.set(Math.PI/2,0,0);
  kingpin.position.copy(atBoss(0,.29,.52));
  rig.head.rotation.set(0,.35,0);
  rig.armL.rotation.z = -.55;
  rig.armR.rotation.z = .4;
  if (cigarette) cigarette.visible=false;
  if (lighter) lighter.visible=false;
}
hooks.damageKingpin = (damage, fists=false) => {
  if (!kingpin || !gameState.kingpinHP || gameState.kingpinDialogueActive || outsideLair()) return;
  const armored = hostileTime >= .55 && fists;
  gameState.kingpinHP = Math.max(0,gameState.kingpinHP - (armored ? Math.ceil(damage*.12) : damage));
  if (!gameState.kingpinHP) {
    resetHostile();
    gameState.kingpinRecovery = 0;
    downPose();
    pushFeed('DINA METO DOWN','border-l-amber-400');
  } else if (!gameState.kingpinHostile) {
    gameState.kingpinHostile=true;
    hostileTime=shotCooldown=0;
    tossOrigin=null;
    pushFeed('DINA METO IS HOSTILE','border-l-rose-500');
  }
};

function decorate(){
  const board=kingpinProp('kingpin_billboard');if(board){board.position.copy(atBoss(0,2.05,-2.78));hideout.add(board);}
  paper(true,'',-2.35,1.9,-2.76);paper(true,'',2.35,1.95,-2.76);
  paper(false,'DYNAMITE BLAST|ROCKS EASTGATE',-4.04,1.85,-.8,Math.PI/2);paper(false,'METO LINKED TO|FACTORY EXPLOSION',-4.04,1.74,.25,Math.PI/2);
  paper(false,'WAREHOUSE BLAST|POLICE INVESTIGATE',4.04,1.9,-.5,-Math.PI/2);paper(false,'METO WANTED|AFTER CITY BLASTS',4.04,1.78,.55,-Math.PI/2);
  chalkMark(false, -4.06, 2.65, 0, Math.PI/2);
  chalkMark(true, 4.06, 2.65, 0, -Math.PI/2);
  for(let offset=7.4;offset<kingpinFactory.d-4;offset+=3.4){
    const side=Math.round(offset/3.4)%2===0?-1:1;
    paper(true,'',side*1.71,1.7,offset,-side*Math.PI/2);
    const pack=buildDynamiteMesh();
    pack.position.copy(atBoss(-side*1.62,1.37,offset+.7));
    pack.rotation.set(0,-side*Math.PI/2,Math.PI/2);
    pack.scale.setScalar(1.6);
    hideout.add(pack);
    supplies.push(pack);
    registerExplosive(pack);
  }
}
function placeRifle(){
  rifle=buildRightWeaponMesh('ak47');
  rifle.name='Lair AK-47';
  rifle.rotation.set(0, Math.PI/2, Math.PI/2);
  const bounds=new THREE.Box3().setFromObject(rifle,true);
  const center=bounds.getCenter(new THREE.Vector3());
  rifle.position.copy(atBoss(rifleTable.x,rifleTable.top,rifleTable.z))
    .sub(vec(center.x,bounds.min.y,center.z));
  rifle.visible=!gameState.rightWeapons.includes('ak47');
  hideout.add(rifle);
}
export function lairRiflePrompt(pin){
  if(!hideout?.visible || !rifle.visible || gameState.kingpinDialogueActive ||
      gameState.rightWeapons.includes('ak47') || Math.abs(player.y-bossPosition.y)>1.6 ||
      Math.hypot(player.x-bossPosition.x-rifleTable.x,player.z-bossPosition.z-rifleTable.z)>1.6) return '';
  pin?.at(rifle.position,.25);
  return 'PICK UP AK-47';
}
export function pickupLairRifle(){
  if(!lairRiflePrompt() || !grantRightWeapon('ak47',{equip:true})) return false;
  rifle.visible=false;
  sfx.pickup(rifle.position);
  return true;
}
function buildHideout(){
  const {at,y,d}=kingpinFactory;bossPosition=vec(at[0],y,at[1]-d/2+3);stackPosition=atBoss(1.55,1.16,0);hideout=new THREE.Group();
  rig=buildCharacterRig({age:'adult',gender:'male',hairColor:0x1c1713,hairstyle:'short',shirtColor:0x26252b,pantsColor:0x18191b,skinColor:0xa97956,visible:true});kingpin=rig.tpRig;hideout.add(kingpin);poseStanding(0);
  minigun=kingpinProp('kingpin_minigun');if(minigun){minigun.visible=false;hideout.add(minigun);}
  const trail=new THREE.BufferGeometry();trail.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(6),3));tracer=new THREE.Line(trail,new THREE.LineBasicMaterial({color:0xfcd28b,transparent:true,opacity:.7}));tracer.frustumCulled=false;tracer.visible=false;hideout.add(tracer);
  cigarette=kingpinProp('cigarette');lighter=kingpinProp('lighter');
  if(cigarette){cigarette.position.set(0,-.045,-.04);cigarette.rotation.z=Math.PI/2;cigarette.visible=false;rig.handR.add(cigarette);ember=new THREE.Mesh(new THREE.SphereGeometry(.0035,8,6),new THREE.MeshStandardMaterial({color:0x592818,emissive:0xe65a14,emissiveIntensity:.55}));ember.position.y=.044;ember.visible=false;cigarette.add(ember);}
  if(lighter){lighter.position.set(0,-.04,-.025);lighter.visible=false;rig.handL.add(lighter);}
  stack=new THREE.Group();stack.position.copy(stackPosition);for(let i=0;i<5;i++){const stick=buildDynamiteMesh();stick.rotation.y=Math.PI/2;stick.scale.setScalar(.8);stick.position.set(i<3?(i-1)*.095:(i-3.5)*.095,i<3?0:.095,0);stack.add(stick);}hideout.add(stack);
  for(const [x,z,ry] of [[.29,-.23,.2],[-.26,-.23,-.12]]){const pack=kingpinProp('dynamite_pack');if(pack){pack.position.copy(stackPosition).add(vec(x,-.04,z));pack.rotation.y=ry;hideout.add(pack);supplies.push(pack);}}
  placeRifle();
  decorate();
  addBarrels();
  addRecoveryProps();
  torch=buildLeftItemMesh('flashlight');
  torch.visible=false;
  hideout.add(torch);
  // The indoor lighting pool covers the corridor without changing shader variants.
  worldRoot.add(hideout);
}
export function prepareHideout() {
  if (!kingpinFactory) return null;
  if (!hideout) {
    buildHideout();
    hideout.visible = false;
  }
  return hideout;
}
function nearby(){return gameState.kingpinHP>0&&bossPosition&&!gameState.inCar&&!meteorDrop.active&&Math.hypot(player.x-bossPosition.x,player.z-bossPosition.z)<2.65&&Math.abs(player.y-bossPosition.y)<1.6;}
function outsideLair(){const [x,z]=kingpinFactory.at;return player.z>=z+kingpinFactory.d/2||player.z<=z-kingpinFactory.d/2||Math.abs(player.x-x)>kingpinFactory.w/2;}
export function kingpinTalkPrompt(pin){
  const action=cargoPrompt(pin);
  if(action) return action;
  if(!kingpin?.visible || !nearby() || gameState.kingpinDialogueActive || gameState.kingpinHostile || !entranceFinished) return '';
  pin?.at(bossPosition,1.95);
  return 'TALK TO DINA METO';
}
hooks.restoreKingpin=save=>{
  clearBlast();
  finishSequence();
  restoreMission(save);
  resetYard();
  clearRaid();
  gameState.kingpinHP = save.kingpinHP ?? 180;
  gameState.kingpinRecovery = save.kingpinRecovery ?? 0;
  for (const prop of explosives) { prop.spent=false; prop.mesh.visible=true; }
  restoreCargo(save.cargo);
  entranceShot='';
  entranceFinished=gameState.kingpinDoorOpened;
  entranceTime=entranceFinished?4.1:0;
  if(kingpin) {
    resetHostile();
    stack.position.copy(stackPosition);
    poseStanding(entranceFinished?1:0);
  }
};
function dialogue(speaker,text){el('npc-dialogue-name').textContent=speaker;el('npc-dialogue-text').textContent=text;el('npc-dialogue').style.display=text?'block':'none';}
function cinematic(on){if(cinematicVisible===on)return;cinematicVisible=on;document.body.classList.toggle('kingpin-cinematic-active',on);el('kingpin-cinematic').style.display=on?'block':'none';}
function showLine(){const line=lines[lineIndex];el('kingpin-cinematic-speaker').textContent=line?.[0]||'';el('kingpin-cinematic-line').textContent=line?.[1]||'';el('kingpin-cinematic-next').style.visibility=line?'visible':'hidden';}
export function advanceKingpinDialogue(){if(!gameState.kingpinDialogueActive||entranceShot||lineIndex>=lines.length)return;lineIndex++;time=0;showLine();}
function roomInBag(){return gameState.leftHotbar.some(slot=>!slot||slot.id==='detonator');}
function lockControls(){gameState.kingpinDialogueActive=true;gameState.dialogueTimer=0;hooks.releaseControls?.();gameState.isAiming=false;player.pvx=player.pvz=player.vy=0;dialogue('','');cinematic(true);}
function beginConversation(){lockControls();player.x=bossPosition.x;player.z=bossPosition.z+1.75;player.y=bossPosition.y+.08;player.yaw=0;player.pitch=0;shot=atBoss(-2.1,1.55,1.45);look=atBoss(0,1.3,1.45);time=lineIndex=0;showLine();}
let raidMode='';
function startRaid(){
  raidMode='packing';
  gameState.kingpinRecovery=0;
  startSequence('raid');
}
export function tryTalkToKingpin(){
  if(useCargo()) return true;
  if(!kingpin?.visible) return false;
  if(gameState.kingpinHostile||!nearby()||gameState.inventoryOpen||gameState.mapOpen||gameState.settingsOpen)return false;
  if(gameState.kingpinStage==='delivery'){startRaid();return true;}
  if(gameState.kingpinJobReceived){
    if(!gameState.leftHotbar.some(slot=>slot?.id==='detonator')){
      if(!giveDetonator()) pushFeed('MAKE ROOM FOR THE DETONATOR','border-l-amber-400');
      else {
        hooks.syncEquippedMeshes();
        hooks.updateHUD();
        pushFeed('RECEIVED DETONATOR','border-l-amber-400');
      }
      return true;
    }
    switch(gameState.kingpinStage){
      case 'report': startSequence('message',talkBusiness()); break;
      case 'briefing': startSequence('factory'); break;
      case 'delivered': startSequence('message','We’re all stocked up. Good work.'); break;
      default: openBusiness();
    }
    return true;
  }
  if(!roomInBag()){pushFeed('MAKE ROOM IN YOUR INVENTORY TO ACCEPT THE JOB','border-l-amber-400');return true;}
  gameState.kingpinDoorOpened=true;if(entranceFinished)beginConversation();return true;
}
function posePlayer(actor){actor.tpRig.visible=true;actor.tpRig.position.set(player.x,player.y,player.z);actor.tpRig.rotation.set(0,player.yaw,0);actor.hip.position.y=.88;for(const joint of [actor.hip,actor.torso,actor.head,actor.armL,actor.armR,actor.elbowL,actor.elbowR,actor.legL,actor.legR,actor.kneeL,actor.kneeR])joint.rotation.set(0,0,0);actor.tpRig.updateMatrixWorld(true);}
function walkPose(actor,t){const stride=Math.sin(t*8.8);actor.legL.rotation.x=stride*.48;actor.legR.rotation.x=-stride*.48;actor.kneeL.rotation.x=-Math.max(0,stride)*.46;actor.kneeR.rotation.x=-Math.max(0,-stride)*.46;actor.armL.rotation.x=-stride*.36;actor.armR.rotation.x=stride*.36;actor.hip.position.y+=Math.abs(stride)*.025;}
function startEntrance(){gameState.kingpinEntrancePending=false;lockControls();entranceShot='boss';entranceShotTime=entranceTime=0;entranceFinished=false;for(const id of ['kingpin-cinematic-speaker','kingpin-cinematic-line'])el(id).textContent='';el('kingpin-cinematic-next').style.visibility='hidden';}
function updateEntranceShot(dt,actor){
  entranceShotTime+=dt;
  if(entranceShot==='boss'){updateEntrance(dt);posePlayer(actor);camera.position.copy(atBoss(-1.1,1.65,4.3).lerp(atBoss(-.82,1.48,2.55),smooth(entranceShotTime,0,2.1)));camera.lookAt(atBoss(0,1.25,.58));if(entranceShotTime>=4.35){entranceShot='walk';entranceShotTime=0;}return;}
  const crossing=Math.min(1,entranceShotTime/4.4);player.x=bossPosition.x;player.y=bossPosition.y+.08;player.z=bossPosition.z+13-7.1*crossing;player.yaw=0;player.pitch=0;posePlayer(actor);walkPose(actor,entranceShotTime);camera.position.copy(atBoss(-1.48,1.5,9.45));camera.lookAt(atBoss(.75,1.25,9.45));
  if(crossing>=1){entranceShot='';if(roomInBag())beginConversation();else{player.z=bossPosition.z+1.75;gameState.kingpinDialogueActive=false;cinematic(false);pushFeed('MAKE ROOM IN YOUR INVENTORY TO ACCEPT THE JOB','border-l-amber-400');}}
}
function handoff(actor){
  const moving=time<1.35?smooth(time,0,.65):1-smooth(time,1.35,2);kingpin.position.x=bossPosition.x+1.15*moving;kingpin.rotation.y=Math.PI+Math.PI/2*moving;
  if(time>.45&&time<=1.2)reach(rig,'L',stackPosition);
  if(time>=1.2&&time<2.85){reach(rig,'L',stackPosition.clone().lerp(atBoss(.18,1.19,1.23),smooth(time,1.2,2.15)));stack.position.copy(rig.handL.getWorldPosition(vec(0,0,0)));stack.position.y-=.03;}
  if(time>=2.1&&time<3.2){reach(actor,'R',atBoss(.18,1.19,1.23));if(time>=2.85){stack.position.copy(actor.handR.getWorldPosition(vec(0,0,0)));stack.position.y-=.04;}}
  return time>=3.2;
}
function afterConversation(dt){idleTime+=dt;kingpin.rotation.y=Math.PI*(1-smooth(idleTime,.8,2.3));const gesture=Math.sin(Math.PI*smooth(idleTime,0,.9));reach(rig,'R',vec(.26-.1*gesture,1.18+.23*gesture,-.26).applyQuaternion(kingpin.quaternion).add(kingpin.position));smokeCigarette(dt);}
function smokeCigarette(dt){if(cigarette)cigarette.visible=true;smokeTimer-=dt;if(smokeTimer<=0&&cigarette?.visible){smokeTimer=.7;const p=cigarette.getWorldPosition(vec(0,0,0));spawnParticles(p.x,p.y+.025,p.z,0x9ca3af,2,.16,'smallSmoke');}}
function resetHostile(){gameState.kingpinHostile=false;hostileTime=shotCooldown=tracerTime=idleTime=smokeTimer=0;tossOrigin=null;if(minigun)minigun.visible=false;if(tracer)tracer.visible=false;if(discarded){discarded.removeFromParent();discarded=null;}kingpin.rotation.y=Math.PI;}
function updateHostile(dt){
  hostileTime+=dt;tracerTime-=dt;tracer.visible=tracerTime>0;poseStanding(1);kingpin.rotation.y=Math.atan2(kingpin.position.x-player.x,kingpin.position.z-player.z);if(lighter)lighter.visible=false;
  if(cigarette?.visible&&!tossOrigin){tossOrigin=cigarette.getWorldPosition(vec(0,0,0));discarded=cigarette.clone(true);hideout.add(discarded);cigarette.visible=false;}
  if(discarded&&hostileTime<1.1){const t=Math.min(1,hostileTime/.65);discarded.position.copy(tossOrigin).lerp(atBoss(4.02,1,.55),t);discarded.position.y+=Math.sin(t*Math.PI)*.55-smooth(hostileTime,.65,1.1)*.9;discarded.rotation.z=t*9;}
  const draw=smooth(hostileTime,.45,1.35), grip=vec(.14,.92+.26*draw,-.15-.25*draw).applyQuaternion(kingpin.quaternion).add(kingpin.position);
  if(minigun){minigun.visible=hostileTime>.55;minigun.position.copy(grip);minigun.rotation.copy(kingpin.rotation);minigun.scale.setScalar(.25+.75*draw);}
  reach(rig,'R',grip);if(hostileTime>.65)reach(rig,'L',vec(-.12,1.13,-.43).applyQuaternion(kingpin.quaternion).add(kingpin.position));
  if(hostileTime<1.45||gameState.hp<=0||gameState.introActive||gameState.inCar)return;
  shotCooldown-=dt;if(shotCooldown>0)return;shotCooldown=.16;
  const muzzle=vec(0,0,-.57).applyQuaternion(kingpin.quaternion).add(grip),targetY=player.y+(player.crouching?.65:1.2),hit=traceSolid(muzzle.x,muzzle.y,muzzle.z,player.x,targetY,player.z),end=vec(player.x,targetY,player.z).lerp(muzzle,hit.nearestBox?1-hit.nearestT:0);
  const positions=tracer.geometry.attributes.position;positions.setXYZ(0,muzzle.x,muzzle.y,muzzle.z);positions.setXYZ(1,end.x,end.y,end.z);positions.needsUpdate=true;tracer.visible=true;tracerTime=.065;
  spawnParticles(muzzle.x,muzzle.y,muzzle.z,0xfbbf24,3,1.3);
  sfx.playAt('shot',muzzle,.67,.91+Math.random()*.06);
  if(!hit.nearestBox)hooks.applyPlayerDamage?.(12,'DINA METO');
}
hooks.kingpinTarget=()=>{if(!gameState.kingpinHP||!kingpin?.visible||!hideout.visible||gameState.kingpinDialogueActive)return null;const p=kingpin.position;return {kingpin:true,name:'Dina Meto',spawned:true,asleep:false,x:p.x,y:p.y,z:p.z};};

export function updateKingpin(dt,actor){
  yard(dt);
  updateCargo(dt);
  if(sequence==='blast'){
    if(playBlast(dt,actor,posePlayer,walkPose)) return true;
    finishSequence();
    return false;
  }
  if(!kingpinFactory)return false;const [x,z]=kingpinFactory.at,close=Math.hypot(player.x-x,player.z-z)<65;
  if(!hideout&&close)buildHideout();if(!hideout)return false;if(!hideout.parent)worldRoot.add(hideout);hideout.visible=close;stack.visible=!gameState.kingpinJobReceived;
  if(!sequence && ['prison','laundry','breakout','escaped','surfaced','free'].includes(gameState.kingpinStage)){
    if(close && ['escaped','surfaced'].includes(gameState.kingpinStage)) sealedTunnel(hideout,bossPosition);
    kingpin.visible=false;
    stack.visible=false;
    for(const prop of supplies) prop.visible=false;
    return false;
  }
  if(!sequence && gameState.kingpinStage==='delivery' && !gameState.kingpinHostile && gameState.kingpinHP &&
     !gameState.inCar && !meteorDrop.active && !outsideLair() && Math.abs(player.y-bossPosition.y)<1.6 &&
     Math.abs(player.x-bossPosition.x)<1.75 && player.z<bossPosition.z+6) startRaid();
  rifle.visible=!gameState.rightWeapons.includes('ak47');
  for(const prop of supplies) prop.visible=!['briefing','intercept','search','delivery'].includes(gameState.kingpinStage);
  for (const prop of explosives) if (prop.spent) prop.mesh.visible=false;
  if (!gameState.kingpinHP) {
    if (!outsideLair()) { downPose(); return false; }
    gameState.kingpinHP=180;
    gameState.kingpinRecovery=-1; // Start the full day on the next visit.
    rig.head.rotation.set(0,0,0);
  }
  if (gameState.kingpinRecovery === -1) {
    kingpin.visible = !outsideLair();
    if (!kingpin.visible) return false;
    gameState.kingpinRecovery=24;
  }
  kingpin.visible=true;
  if(sequence){
    time+=dt;
    posePlayer(actor);
    poseStanding(1);
    if(cigarette) cigarette.visible=false;
    if(ember) ember.visible=false;
    if(sequence==='raid'){
      hideout.visible=true;
      if(raidMode==='packing' && time>=11.5){raidMode='timeout';time=0;}
      if(filmRaid(raidMode,time,dt,actor,rig,bossPosition,walkPose,reach,caption)){
        kingpin.visible=false;
        finishSequence();
      }
      return true;
    }
    if(sequence==='rifle'){
      const pan=smooth(time,0,1.35);
      camera.position.copy(shot).lerp(atBoss(rifleTable.x,1.58,rifleTable.z+1.05),pan);
      camera.lookAt(look.clone().lerp(atBoss(rifleTable.x,rifleTable.top+.04,rifleTable.z),pan));
    }
    else if(sequence==='factory') filmFactory(actor);
    else {
      camera.position.copy(atBoss(-1.45,1.64,2.25));
      camera.lookAt(atBoss(.2,1.35,.7));
    }
    return true;
  }
  if(gameState.kingpinEntrancePending&&close&&!gameState.kingpinDialogueActive)startEntrance();if(entranceShot&&gameState.kingpinDialogueActive){updateEntranceShot(dt,actor);return gameState.kingpinDialogueActive;}
  if(!gameState.kingpinDialogueActive){
    entranceShot='';cinematic(false);
    if (gameState.kingpinRecovery>0 && !gameState.kingpinHostile) {
      poseStanding(0);
      entranceFinished=true;
      entranceTime=4.1;
      if (lighter) lighter.visible=false;
      if (ember) ember.visible=true;
      if (!close) return false;
      kingpin.rotation.y=Math.PI;
      kingpin.updateWorldMatrix(true,true);
      reach(rig,'R',rig.head.localToWorld(vec(.07,-.105,-.22)));
      smokeCigarette(dt);
      return false;
    }
    if(gameState.kingpinHostile&&outsideLair())resetHostile();if(close){if(gameState.kingpinHostile)updateHostile(dt);else{if(hostileTime>0)resetHostile();updateEntrance(dt);if(gameState.kingpinJobReceived&&entranceFinished)afterConversation(dt);}}return false;}
  time+=dt;poseStanding(1);posePlayer(actor);if(cigarette)cigarette.visible=lineIndex<lines.length;if(lighter)lighter.visible=false;
  if(lineIndex<lines.length)reach(rig,'R',atBoss(-.29,1.18,1.02));
  const face=atBoss(0,1.52,.7),view=atBoss(-1.55,1.6,2.02);
  if(lineIndex===1){face.set(player.x,player.y+1.52,player.z);view.copy(atBoss(-1.3,1.58,.4));actor.armR.rotation.x=.14+.12*Math.sin(time*3);}
  else if(lineIndex===2){rig.armR.rotation.x=.18+.14*Math.sin(time*3);rig.elbowR.rotation.x=.35;}
  else if(lineIndex===3){const blend=smooth(time,0,1.15);face.lerp(stackPosition,blend);view.lerp(stackPosition.clone().add(vec(-.7,.65,1.2)),blend);}
  else if(lineIndex===lines.length){
    view.copy(atBoss(-2.1,1.65,1.65));
    face.copy(atBoss(.35,1.25,1.35));
    if(handoff(actor)){
      if(giveDetonator()){
        addDynamite(5);
        gameState.activeRightWeapon='dynamite';
        gameState.kingpinJobReceived=true;
        gameState.kingpinStage='house';
        gameState.kingpinPlanted=0;
        idleTime=smokeTimer=0;
        stack.visible=false;
        sfx.pickup(stack.position);
        pushFeed('RECEIVED 5 STICKS OF DYNAMITE AND A DETONATOR','border-l-amber-400');
        hooks.syncEquippedMeshes();
        hooks.updateHUD();
      }
      stack.position.copy(stackPosition);
      poseStanding(1);
      if(gameState.kingpinJobReceived && rifle.visible){
        startSequence('rifle',"You'll be needing this.");
        return true;
      }
      cinematic(false);
      gameState.kingpinDialogueActive=false;
      return false;
    }
  }
  shot.lerp(view,1-Math.exp(-dt*4));look.lerp(face,1-Math.exp(-dt*5));camera.position.copy(shot);camera.lookAt(look);return true;
}

function createMissionOutline(row){
  const w=(row.half ?? row.w/2)+.17,d=(row.half ?? row.d/2)+.17,h=row.peak ?? row.floors*3,points=[];const edge=(a,b)=>points.push(...a,...b),corners=[[-w,-d],[w,-d],[w,d],[-w,d]];
  if(row.half) {
    for(let i=0;i<4;i++) {
      const [x,z]=corners[i], [bx,bz]=corners[(i+1)%4];
      edge([x,.1,z],[bx,.1,bz]);
      edge([x,.1,z],[0,h+.2,0]);
    }
  } else {
  for(let i=0;i<4;i++){const [ax,az]=corners[i],[bx,bz]=corners[(i+1)%4];edge([ax,.15,az],[bx,.15,bz]);edge([ax,h,az],[bx,h,bz]);edge([ax,.15,az],[ax,h,az]);}
  if(row.variant==='hip'){for(const [x,z] of corners)edge([x,h,z],[0,h+2.4,0]);}
  else if(row.variant==='flat'){for(let i=0;i<4;i++){const [ax,az]=corners[i],[bx,bz]=corners[(i+1)%4];edge([ax,h+.4,az],[bx,h+.4,bz]);}}
  else{for(const z of [-d,d]){edge([-w,h,z],[0,h+2.5,z]);edge([w,h,z],[0,h+2.5,z]);}edge([0,h+2.5,-d],[0,h+2.5,d]);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  const outline=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:0xffcc77,transparent:true,opacity:.65,depthWrite:false}));outline.position.set(row.at[0],row.y ?? row.baseY,row.at[1]);outline.rotation.y=row.ry||0;outline.renderOrder=4;worldRoot.add(outline);return outline;
}
const compassDirection = new THREE.Vector3();
const directions = ['N','NE','E','SE','S','SW','W','NW'];
const wrap = angle => ((angle % 360) + 360) % 360;
function labelText(element,text) {
  if (element.textContent !== text) element.textContent = text;
}
export function updateMissionNavigation(){
  const headingEl=el('mission-compass-heading'),tape=el('mission-compass-tape'),marker=el('mission-compass-marker');if(!headingEl||!tape||!marker)return;
  if(!compassTicks || !compassTicks[0].isConnected){tape.replaceChildren();compassTicks=null;}
  if(!compassTicks)compassTicks=Array.from({length:13},()=>{const tick=document.createElement('span');tick.style.cssText='position:absolute;top:0;transform:translateX(-50%);font-size:10px;color:#ddd;white-space:nowrap';tape.appendChild(tick);return tick;});
  camera.getWorldDirection(compassDirection);
  const heading = wrap(Math.atan2(compassDirection.x,-compassDirection.z)*180/Math.PI);
  labelText(headingEl,directions[Math.round(heading/45)%8]+' '+Math.round(heading)%360+'°');
  const center=Math.round(heading/15)*15;
  compassTicks.forEach((tick,i)=>{
    const bearing=center+(i-6)*15, angle=wrap(bearing);
    tick.style.left=(50+(bearing-heading)/1.8)+'%';
    labelText(tick,angle%45===0?directions[angle/45]:'|');
  });
  const home=el('home-compass-marker');
  if(home){
    const dx=STARTER_HOME.x-player.x,dz=STARTER_HOME.z-player.z;
    const bearing=wrap(Math.atan2(dx,-dz)*180/Math.PI),delta=((bearing-heading+540)%360)-180;
    home.style.left=`${THREE.MathUtils.clamp(50+delta/1.8,5,95)}%`;
    home.firstElementChild.textContent=delta< -90?'\u25C0':'';
    home.lastElementChild.textContent=delta>90?'\u25B6':'';
    home.title=`Cardboard house - ${Math.round(Math.hypot(dx,dz))} m`;
  }
  const goal=objective();
  marker.hidden=!goal;
  if(missionOutline) missionOutline.visible=false;
  if(!goal) return;
  const {row,label}=goal;
  const dx=row.at[0]-player.x,dz=row.at[1]-player.z;
  const bearing=wrap(Math.atan2(dx,-dz)*180/Math.PI),delta=((bearing-heading+540)%360)-180;
  marker.style.left=THREE.MathUtils.clamp(50+delta/1.8,10,90)+'%';
  labelText(marker,label+' · '+Math.round(Math.hypot(dx,dz))+' m');
  if(row===kingpinFactory || goal.point) return;
  if(outlineHouse!==row) {
    if(missionOutline) {
      missionOutline.removeFromParent();
      missionOutline.geometry.dispose();
      missionOutline.material.dispose();
    }
    outlineHouse=row;
    missionOutline=createMissionOutline(row);
  }
  if(!missionOutline.parent) worldRoot.add(missionOutline);
  missionOutline.visible=true;
}

function caption(text,advance=false){
  el('kingpin-cinematic-speaker').textContent=text?'Dina Meto':'';
  el('kingpin-cinematic-line').textContent=text;
  el('kingpin-cinematic-next').style.visibility=advance?'visible':'hidden';
}
function startSequence(name,text=''){
  lockControls();
  time=0;
  sequence=name;
  caption(text,name==='message' || name==='rifle');
}
function finishSequence(){
  if(!sequence) return;
  if(sequence==='raid') clearRaid();
  sequence='';
  gameState.kingpinDialogueActive=false;
  if(gameState.factoryBlackout){
    gameState.factoryBlackout=false;
    hooks.factoryFlashlight?.();
  }
  if(torch) torch.visible=false;
  if(menu) menu.hidden=true;
  if(relock) canvas.requestPointerLock?.()?.catch?.(()=>{});
  relock=false;
  cinematic(false);
}
hooks.beginDemolition=(row,detonate)=>{
  startSequence('blast');
  beginBlast(row,detonate);
};

function openBusiness(){
  startSequence('shop');
  sets=1;choice=0;
  if(!menu){
    menu=document.createElement('section');
    menu.id='dina-business';
    menu.innerHTML=`
      <header>DINA METO <strong></strong></header>
      <h2>Factory supplies</h2>
      <p>5 sticks of dynamite per set · $10</p>
      <div><button data-key="ArrowLeft" aria-label="Fewer sets">−</button>
        <output></output><button data-key="ArrowRight" aria-label="More sets">+</button></div>
      <button data-option="0"></button>
      <button data-option="1">Talk to Dina</button>
      <p role="status"></p>
      <button data-key="Escape">Leave · Esc</button>`;
    menu.onclick=e=>{
      const {option,key}=e.target.dataset;
      if(option!=null){choice=Number(option);kingpinKey('Enter');}
      else if(key) kingpinKey(key);
    };
    document.body.append(menu);
  }
  relock=!!canvas && document.pointerLockElement===canvas;
  if(relock) document.exitPointerLock();
  menu.hidden=false;
  refreshBusiness();
}
function refreshBusiness(message=''){
  const cost=sets*10;
  menu.querySelector('strong').textContent='$'+gameState.cash;
  menu.querySelector('output').textContent=sets+(sets===1?' set':' sets')+' · '+sets*5+' sticks';
  menu.querySelector('[data-option="0"]').textContent='Buy for $'+cost;
  menu.querySelectorAll('[data-option]').forEach((b,i)=>b.classList.toggle('selected',choice===i));
  menu.querySelector('[role="status"]').textContent=message || '← → Sets   ·   ↑ ↓ Choose   ·   Enter Select';
}
export function kingpinKey(code){
  if(sequence==='raid'){
    if(raidMode==='packing' && time>=3.5 && /^(Digit|Numpad)[12]$/.test(code)){
      raidMode=code.endsWith('1')?'escape':'surrender';
      time=0;
    }
    return;
  }
  if(!sequence){if(code==='Space') advanceKingpinDialogue();return;}
  if(sequence==='shop'){
    if(['Escape','KeyE','Tab'].includes(code)){finishSequence();return;}
    let message='';
    if(code==='ArrowLeft') sets=Math.max(1,sets-1);
    if(code==='ArrowRight') sets=Math.min(Math.max(1,Math.floor(gameState.cash/10)),sets+1);
    if(code==='ArrowUp'||code==='ArrowDown') choice=1-choice;
    if(code==='Enter'||code==='Space'){
      message=choice?'Dina Meto · Finish the mission.':talkBusiness(sets);
      sets=Math.min(sets,Math.max(1,Math.floor(gameState.cash/10)));
    }
    refreshBusiness(message);
  } else if(code==='Space' || code==='Enter'){
    if(sequence==='message' || (sequence==='rifle' && time>=1.35)) finishSequence();
    else if(sequence==='factory' && time>=7){
      gameState.kingpinStage='intercept';
      restoreCargo();
      finishSequence();
    }
  }
}

function filmFactory(actor){
  gameState.factoryBlackout=true;
  torch.visible=true;
  const walk=smooth(time,1.2,5.9);
  kingpin.position.z+=5.4*walk;
  if(time>1.2 && time<5.9) walkPose(rig,time);
  rig.hip.position.y=.88+.03*Math.abs(Math.sin(time*8.8));
  const sweep=Math.sin(time*2);
  rig.head.rotation.y=sweep*.52;
  const target=time<2?stackPosition:atBoss(1.64*sweep,1.22+.48*Math.sin(time*3),10+walk*4);
  const hand=kingpin.position.clone().add(vec(-.29,1.31,.47));
  reach(rig,'R',hand);
  torch.position.copy(rig.handR.getWorldPosition(vec(0,0,0)));
  torch.lookAt(target);
  torch.rotateY(Math.PI);
  actor.tpRig.position.copy(atBoss(0,.08,16));
  if(time<2){
    caption('Last crate’s empty.');
    camera.position.copy(atBoss(2.75,1.86,1.9));
    camera.lookAt(atBoss(.92,1.2,.36));
  } else if(time<7){
    caption('Nothing left. We’re out of dynamite.');
    camera.position.copy(atBoss(.91,1.68,-.6+5.4*walk));
    camera.lookAt(atBoss(.3*sweep,1.27,6+5.4*walk));
  } else {
    caption('Take the jet ski to the freighter. Board at the yellow ladder. The dynamite’s in trailer D05.',true);
    camera.position.copy(atBoss(-.84,1.62,8.1));
    camera.lookAt(atBoss(0,1.38,6.1));
  }
  hooks.factoryFlashlight?.(torch.position,target);
}
