import { clearMorphView, morphView } from '../morphView.js';
import { loadGorilla, releaseTree } from '../gorilla.js';
import { PLACEMENTS } from '../worldData.js';
import * as THREE from 'three';
import { camera, worldRoot } from '../engine.js';
import { gameState as game, player, hooks, terrainH } from '../state.js';
import { buildCharacterRig, setFaceMood } from '../characterModels.js';
import { equipGuard, poseSpear, prepareTiger, tigerRig, playTiger } from '../verdant.js';
import { sfx } from '../audio.js';
import { reach } from './kingpin.js';

// Local coordinates on the Sun Temple landing. The central relic occupies (0,0).
let temples, X, Y, Z;
const at=(x,y,z)=>new THREE.Vector3(X+x,Y+y,Z+z);
const ease=THREE.MathUtils.smoothstep;
const mix=THREE.MathUtils.lerp;
let gorilla, useGorilla, leader, tiger, panel, actor, gear, start, baseScale, mouth;
let phase='', time=0, loading=false;

function shot(x,y,z,target,fov=54) {
  if (camera.fov!==fov) {
    camera.fov=fov;
    camera.updateProjectionMatrix();
  }
  camera.position.copy(at(x,y,z));
  camera.lookAt(target);
}

function createLeader() {
  leader=buildCharacterRig({gender:'male',age:'adult',skinColor:0x915333,
    hairstyle:'bun',hairColor:0x241914,shirtColor:0x12675e,pantsColor:0x762e26,
    topStyle:'tank',bottomStyle:'shorts',shoeStyle:'sandals',visible:true});
  equipGuard(leader);
  const gold=new THREE.MeshStandardMaterial({color:0xffc350,metalness:.55,roughness:.35});
  for (let i=-4;i<=4;i++) {
    const plume=new THREE.Mesh(new THREE.OctahedronGeometry(1),
      i%2 ? gold : new THREE.MeshStandardMaterial({color:0x12a690}));
    const angle=i*.29;
    plume.scale.set(.034,.17-.012*Math.abs(i),.016);
    plume.position.set(.22*Math.sin(angle),.15+.21*Math.cos(angle),.025);
    plume.rotation.z=-angle;
    leader.head.add(plume);
  }
  worldRoot.add(leader.tpRig);
}

function stand(x,z,stride=0,thrust=0) {
  leader.tpRig.position.copy(at(x,0,z));
  leader.tpRig.rotation.y=Math.PI;
  leader.head.rotation.set(.18,0,0);
  poseSpear({mesh:leader.tpRig,moving:true,walkCycle:stride,hostile:phase==='spear',
    punchTimer:thrust*.5,punchDuration:1});
}

function show(line,choices=[]) {
  panel.replaceChildren();
  const title=document.createElement('div');
  title.textContent=line;
  const scroll=document.createElement('div');
  if (choices.length) {
    scroll.className='temple-scroll';
    title.className='temple-question';
  }
  scroll.append(title);
  panel.append(scroll);
  choices.forEach((label,i)=>{
    const button=document.createElement('button');
    button.textContent=(i+1)+'   '+label;
    button.type='button';
    button.onclick=()=>templeKey('Digit'+(i+1));
    scroll.append(button);
  });
}

function enter(next) {
  phase=next;
  time=0;
  if (next==='ask') show('Do you want the way?', ['Yes','No']);
  else if (next==='animal') show('Choose your form',["b'alam (tiger)","Nima' k'oy (gorilla)"]);
  else show('');
}

export function templeKey(code) {
  const first=['Digit1','Numpad1','KeyY'].includes(code);
  const second=['Digit2','Numpad2','KeyN'].includes(code);
  if (!first && !second) return;
  if (phase==='ask') enter(first?'animal':'spear');
  else if (phase==='retry') {
    if (second) enter('animal');
    else { enter('animal'); templeKey(useGorilla?'Digit2':'Digit1'); }
  } else if (phase==='animal' && !loading) {
    useGorilla=second;
    if (second?gorilla:tiger) return enter('morph');
    loading=true;
    const session=start;
    show(second?"Calling Nima' k'oy…":'Calling b’alam…');
    (second?loadGorilla():prepareTiger()).then(asset=>{
      if (phase!=='animal' || start!==session) return;
      if (!asset) throw Error('No animal model');
      if (second) gorilla=asset;
      else {
        tiger=tigerRig();
        tiger.tail=tiger.mesh.getObjectByName('Tail');
        tiger.neck=tiger.mesh.getObjectByName('Neck');
      }
      const form=second?gorilla:tiger;
      form.mesh.visible=false;
      worldRoot.add(form.mesh);
      enter('morph');
    }).catch(error=>{
      if(start!==session || phase!=='animal') return;
      console.warn(error);
      phase='retry';
      show('Model unavailable', ['Retry','Back']);
    }).finally(()=>{if(start===session)loading=false;});
  }
}

function begin(rig,items) {
  actor=rig;
  start={hip:rig.hip.position.y,fov:camera.fov,x:player.x-X,y:player.y-Y,z:player.z-Z};
  baseScale=rig.tpRig.scale.clone();
  gear=items.filter(Boolean).map(item=>[item,item.visible]);
  for (const [item] of gear) item.visible=false;
  game.templeActive=true;
  game.isAiming=false;
  hooks.releaseControls?.();
  player.pvx=player.pvz=player.vy=player.yaw=player.bodyYaw=player.pitch=0;
  document.body.classList.add('kingpin-cinematic-active');
  panel=document.createElement('div');
  panel.style.cssText='position:fixed;z-index:1000;inset:0;pointer-events:none;text-align:center;border-block:7vh solid black;display:flex;align-items:flex-end;justify-content:center;padding-bottom:4vh;color:white;text-shadow:0 2px 5px black;font:600 clamp(16px,2vw,26px) system-ui;box-sizing:border-box';
  document.body.append(panel);
  enter('arrival');
}

function finish() {
  game.templeActive=false;
  document.body.classList.remove('kingpin-cinematic-active');
  panel.remove();
  camera.fov=start.fov;
  camera.updateProjectionMatrix();
  for (const [item,visible] of gear) item.visible=visible;
  actor.hip.position.y=start.hip;
  actor.tpRig.scale.copy(baseScale);
  actor.tpRig.rotation.set(0,0,0);
  actor.hip.rotation.set(0,0,0);
  actor.tpRig.visible=false;
  setFaceMood(actor.face,'neutral',false);
  if (mouth) mouth.visible=false;
  phase='';
  stand(0,2);
  leader.tpRig.visible=false;
}

export function resetTemple() {
  if (phase) finish();
  loading=false;
  clearMorphView();
  game.gorillaForm=false;
  releaseTree();
  if (gorilla) gorilla.mesh.visible=false;
  game.tigerForm=false;
  if (tiger) tiger.mesh.visible=false;
}

function pose(x,y,z,fall=0) {
  const root=actor.tpRig;
  root.visible=true;
  root.position.copy(at(x,y,z));
  root.rotation.set(-Math.PI*.5*fall,0,0);
  actor.hip.position.y=.88;
  for (const joint of ['hip','torso','head','armL','armR','elbowL','elbowR','handL','handR','legL','legR','kneeL','kneeR'])
    actor[joint].rotation.set(0,0,0);
  actor.armL.rotation.z=-fall*.96;
  actor.armR.rotation.z=fall*.52;
  player.x=X+x;
  player.y=Y;
  player.z=Z+z;
}

function arrival(t) {
  const step=ease(t,0,.68), fall=ease(t,.31,1.04);
  const lift=ease(t,5.95,7.2), drag=ease(t,7,9.7);
  const approach=ease(t,1.27,3.38);
  const x=start.x*(1-step)+2.35*ease(t,8.48,9.7);
  const z=mix(start.z,6.66,step)-.7*lift-4.8*drag;
  pose(x,start.y*(1-step)+.13*fall*(1-lift),z,fall*(1-lift));
  const gap=mix(2.05,1.16,lift);
  stand(x*approach,mix(2,z-gap,approach),
    approach<1 ? approach*Math.PI*6 : -drag*Math.PI*10);
  if (t<1.3) {
    actor.kneeR.rotation.x=-Math.sin(step*Math.PI)*1.3;
    if (t>.97 && !start.hit) { start.hit=true; sfx.damage(); }
    shot(x+2.15,1.03,z+.64,at(x,.88-.63*fall,z-.73*fall),64);
  } else if (t<3.45) {
    // Keep the prone head in the foreground as the sandals approach.
    shot(1.16,.085,5.98,at(0,.085,4.02+.89*approach),21);
  } else if (t<5.95) {
    leader.head.rotation.set(.32,.12*Math.sin(t*4),-.28);
    const chin=leader.head.localToWorld(new THREE.Vector3(.025*Math.sin(12*t),-.164,-.117));
    reach(leader,'L',chin);
    shot(-.15,1.53,5.18,leader.head.localToWorld(new THREE.Vector3(0,.1,0)));
  } else {
    const grip=at(x+.16,.32+.82*lift,z-gap+.53);
    leader.torso.rotation.x=-.91*(1-lift);
    reach(leader,'L',grip);
    reach(actor,'R',grip);
    if (t<7.8) shot(1.18,1.21,z+.97,at(x,.86,z-.87));
    else shot(3.94,1.47,2.95,at(x,1,z-.55));
    if (t>=9.7) enter('seat');
  }
}

// Sit with the back against the east wall (local x=4.5).
function seated(amount=1) {
  pose(2.35+1.95*amount,0,1.16);
  actor.tpRig.rotation.y=Math.PI*.5*amount;
  actor.hip.position.y=.88-.73*amount;
  actor.torso.rotation.x=.1*amount;
  actor.head.rotation.x=.26*amount;
  actor.legL.rotation.set(1.87*amount,0,-.17*amount);
  actor.legR.rotation.set(1.56*amount,0,.18*amount);
  actor.kneeL.rotation.x=-.86*amount;
  actor.kneeR.rotation.x=-.37*amount;
  actor.armL.rotation.x=actor.armR.rotation.x=.62*amount;
  actor.elbowL.rotation.x=actor.elbowR.rotation.x=.39*amount;
}

function wallScene(amount=1,stab=0) {
  seated(amount);
  stand(2.35+.31*amount,-.02+1.18*amount-.2*stab,-amount*Math.PI*3,stab);
  leader.tpRig.rotation.y=Math.PI+.5*Math.PI*amount;
  leader.head.rotation.x=.52*amount;
  leader.handR.rotation.x-=.55*stab;
  shot(2.68,1.06,3.47,at(3.46,.83,1.16),60);
}

function transform(t,dt) {
  if (t<1.1) { wallScene(1-ease(t,0,1.1)); return; }
  t-=1.1;
  const retreat=ease(t,0,1.55);
  stand(2.35+1.52*retreat,-.02-1.84*retreat,-retreat*Math.PI*5);
  leader.tpRig.rotation.y=Math.PI-.55*retreat;
  const crouch=ease(t,.8,3.25), change=ease(t,1.9,5.5);
  pose(2.35,0,1.16);
  actor.hip.position.y=.88-.39*crouch;
  actor.torso.rotation.x=-1.38*crouch;
  actor.head.rotation.x=.38+crouch*.87+.055*Math.sin(t*25);
  actor.armL.rotation.set(1.35*crouch,0,-.68*(1-crouch));
  actor.armR.rotation.set(1.35*crouch,0,.68*(1-crouch));
  actor.legL.rotation.x=actor.legR.rotation.x=.95*crouch;
  actor.kneeL.rotation.x=actor.kneeR.rotation.x=-1.67*crouch;
  if (!mouth) {
    // Mateo's imported skin has a fixed mouth texture.
    mouth=new THREE.Mesh(new THREE.SphereGeometry(1,16,12),new THREE.MeshBasicMaterial({color:0x310c11}));
    mouth.position.set(0,.021,-.092);
    actor.head.add(mouth);
  }
  mouth.visible=true;
  mouth.scale.set(.026,.027*ease(t,0,.55)+.002*Math.sin(23*t),.009);
  setFaceMood(actor.face,'scared',false);
  if (t>.32 && !start.scream) { start.scream=true; show('AAAAAH!'); sfx.damage(); }
  if (t>2.35 && !start.roar) { start.roar=true; show(''); sfx.growl(); }
  // Fold the human limbs inside the growing rib cage before the tail unfurls.
  const fold=ease(t,2.1,3.58);
  actor.tpRig.scale.copy(baseScale).multiplyScalar(1-fold);
  actor.tpRig.position.y+=fold*.61;
  actor.tpRig.visible=fold<.99;
  if (useGorilla) {
    gorilla.mesh.visible=change>0;
    gorilla.mesh.position.copy(at(2.35,.48*(1-change),1.16));
    gorilla.mesh.rotation.y=Math.PI;
    gorilla.mesh.scale.setScalar(Math.sqrt(change));
    playTiger(gorilla,'Idle');
    gorilla.mixer.update(dt);
  } else {
    tiger.mesh.visible=change>0;
    tiger.mesh.rotation.set(0,Math.PI,0);
    const grow=Math.sqrt(change);
    tiger.mesh.position.copy(at(2.35,.59*(1-grow),1.16));
    tiger.mesh.scale.set(.84*grow,.84*grow,.84*grow);
    playTiger(tiger,'Idle');
    tiger.mixer.update(dt);
    tiger.tail.scale.setScalar(ease(t,3.2,5.65));
    tiger.neck.scale.setScalar(1+.23*Math.sin(Math.PI*grow));
  }
  const wide=ease(t,1.05,4.9);
  shot(2.48+1.56*wide,1.68-.63*wide,.65-1.82*wide,
    actor.head.localToWorld(new THREE.Vector3(0,.075,0)).lerp(at(2.35,useGorilla?1.12:.68,1.16),wide));
  if (t>=6) {
    finish();
    game.tigerForm=!useGorilla;
    game.gorillaForm=useGorilla;
    if(useGorilla){game.activeRightWeapon='fists';hooks.syncEquippedMeshes?.();}
    game.thirdPerson=true;
    game.thirdPersonFront=false;
    player.yaw=player.bodyYaw=Math.PI;
    (useGorilla?gorilla:tiger).mesh.rotation.y=0;
    player.pitch=-.16;
  }
}

export function templeFrame(dt,rig,...items) {
  if (!phase) {
    if (leader) leader.tpRig.visible=false;
    if (game.gorillaForm || game.tigerForm || game.inCar) return false;
    temples ??= PLACEMENTS.filter(row=>row.prefab==='temple');
    const site=temples.find(({at})=>Math.abs(player.x-at[0])<65 && Math.abs(player.z-at[1])<65);
    if (!site) return false;
    [X,Z]=site.at;
    Y=(site.baseY ?? 1.5)+18;
    if (!leader) { createLeader(); prepareTiger(); }
    leader.tpRig.visible=true;
    stand(0,2);
    const z=player.z-Z;
    // Sprinting can skip the final tread or leave grounded false over the lip.
    if (Math.abs(player.x-X)>4.8 || z<4.5 || z>7.95 || player.y<Y-1.2 || player.y>Y+2 ||
        player.ragdoll || game.kingpinDialogueActive || game.inventoryOpen || game.mapOpen ||
        game.quickTransportOpen || game.settingsOpen || game.weaponWheelOpen) return false;
    begin(rig,items);
  }
  time+=dt;
  if (phase==='arrival') arrival(time);
  else if (phase==='seat') {
    wallScene(ease(time,0,1.45));
    if (time>=1.45) enter('ask');
  }
  else if (phase==='morph') transform(time,dt);
  else {
    const strike=phase==='spear';
    const stab=strike ? ease(time,.43,.65) : 0;
    wallScene(1,stab);
    if (strike) {
      if (time>.42 && !start.swing) { start.swing=true; sfx.swing(); }
      actor.torso.rotation.x=-.52*stab;

      if (time>1.25) {
        finish();
        game.damageCooldown=0;
        hooks.applyPlayerDamage(game.hp,'TEMPLE SPEAR');
      }
    } else {
      leader.head.rotation.x+=.045*Math.sin(time*4);
    }
  }
  return true;
}

export function renderTiger(dt,human,arms,swim,limbs,wind) {
  tiger.mesh.visible=!game.inCar && !!game.thirdPerson;
  if (game.inCar) return;
  human.visible=false;
  morphView(tiger.mesh,arms,dt,{arms:limbs,wind,swim:swim?.active});
  tiger.mesh.position.set(player.x,player.y,player.z);
  const swimming=swim?.active && !swim.jet && !swim.surfing;
  const yaw=(swimming?swim.yaw:player.bodyYaw)+Math.PI;
  let pitch=0,roll=0;
  if(player.grounded && !swimming && Math.abs(player.y-terrainH(player.x,player.z))<.35){
    const sin=Math.sin(yaw),cos=Math.cos(yaw);
    const height=(along,across)=>terrainH(player.x+along*sin+across*cos,player.z+along*cos-across*sin);
    const front=height(.68,0),rear=height(-.4,0);
    pitch=Math.atan(THREE.MathUtils.clamp((rear-front)/1.08,-1.5,1.5));
    roll=Math.atan(THREE.MathUtils.clamp((height(0,.28)-height(0,-.28))/.56,-1,1));
    const base=(front*.4+rear*.68)/1.08;
    tiger.mesh.position.y+=THREE.MathUtils.clamp(base-player.y,-.24,.24);
  }
  tiger.mesh.rotation.set(pitch,yaw,roll,'YXZ');
  const speed=Math.hypot(player.pvx,player.pvz);
  playTiger(tiger,swimming?(speed>.15?'Walk':'Idle'):!player.grounded?'Jump':player.attackTimer>0?'Attack':speed>6?'Run':speed>.15?'Walk':'Idle');
  tiger.mixer.update(dt*(swimming?1.65:THREE.MathUtils.clamp(speed/20,.92,1.65)));
}
