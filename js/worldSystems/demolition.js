import * as THREE from 'three';
import { gameState as g, player, hooks, pushFeed, meteorDrop } from '../state.js';
import { worldRoot, invalidateShadows } from '../engine.js';
import { getPlacement, registerBox, removeSolidBox } from '../worldkit.js';
import { setMissionDoorPresent } from '../doors.js';
import { addDynamite, addLeftItemToBag, buildDynamiteMesh } from '../items.js';
import { kingpinMissionHouse, kingpinFactory } from '../worldGenCities.js';
import { EASTGATE_DRAINS } from '../worldPlan.js';
import { sfx } from '../audio.js';
import { clearPlacedProps, createPlacedStick } from '../propPlacement.js';

const stages = ['intro','house','report','pyramid','briefing','intercept','search','delivery','delivered','prison','laundry','breakout','escaped','surfaced','free'];
const packSize = 5;
const pyramid = () => getPlacement('rr/hideout')?.row;
const stageTarget = () => g.kingpinStage==='house' ? kingpinMissionHouse :
  g.kingpinStage==='pyramid' ? pyramid() : null;
const hasDetonator = () => g.leftHotbar.some(slot=>slot?.id==='detonator');
const equippedDetonator = () => g.leftHotbar[g.activeLeftSlot]?.id==='detonator';
const siteDistance = row => Math.hypot(
  Math.max(0, Math.abs(player.x-row.at[0])-(row.half ?? row.w/2)),
  Math.max(0, Math.abs(player.z-row.at[1])-(row.half ?? row.d/2)));
const available = () => !g.inCar && !meteorDrop.active && !g.inventoryOpen &&
  !g.kingpinDialogueActive && !g.mapOpen && !g.settingsOpen;
const feed = text => pushFeed(text,'border-l-amber-400');
function sync() {
  hooks.syncEquippedMeshes();
  hooks.updateHUD(true);
}

function missionAction() {
  const row = stageTarget();
  if (!row || !available() || !equippedDetonator()) return '';
  const d = siteDistance(row);
  return g.kingpinPlanted===packSize && d>=8 && d<110 ? 'DETONATE' : '';
}

const charges=[];
function clearCharges(){
  for(const mesh of charges) mesh.removeFromParent();
  charges.length=0;
  g.kingpinCharges=[];
}

hooks.missionPlacement=()=>{
  if(g.kingpinStage!=='house' && g.kingpinStage!=='pyramid') return null;
  const row=stageTarget();
  if (!row || siteDistance(row)>4) return null;
  return {
    object:row && getPlacement(row.id)?.object,
    contains(point){
      const height=point.y-(row.y ?? row.baseY);
      return height>=-.3 && height<=3.5 &&
        Math.abs(point.x-row.at[0])<=(row.half ?? row.w/2)+.35 &&
        Math.abs(point.z-row.at[1])<=(row.half ?? row.d/2)+.35;
    },
    accepts(point){
      return available() && g.kingpinPlanted<packSize &&
        charges.every(mesh=>mesh.position.distanceTo(point)>.09);
    }
  };
};

hooks.missionPrompt=()=>{
  if (missionAction()) return {key:'U',text:'DETONATE'};
  const row=stageTarget();
  if(!row || !available() || siteDistance(row)>4 || g.kingpinPlanted>=packSize ||
      g.activeRightWeapon!=='dynamite') return null;
  return {key:'LMB',target:{x:row.at[0],z:row.at[1]},text:'PLANT DYNAMITE · '+g.kingpinPlanted+'/5'};
};

export function objective() {
  const raid=hooks.raidObjective?.();
  if(raid) return raid;
  if(g.kingpinStage==='report' && player.y<-4 && Math.abs(player.x-EASTGATE_DRAINS[0][0])<3){
    return {point:true,row:{at:EASTGATE_DRAINS[1]},label:'Sewer exit'};
  }
  const cargo = hooks.cargoObjective?.();
  if (cargo) return cargo;
  const row=stageTarget();
  if (row && hasDetonator() && (g.dynamiteCount || g.kingpinPlanted===packSize)) {
    return {row,label:row.half ? 'Redrock pyramid' : 'Eastgate house'};
  }
  if (row || ['report','briefing','delivery'].includes(g.kingpinStage)) {
    return {row:kingpinFactory,label:'Dina’s factory'};
  }
  return null;
}

export function giveDetonator() {
  if (!hasDetonator() && !addLeftItemToBag('detonator')) return false;
  g.activeLeftSlot=g.leftHotbar.findIndex(slot=>slot?.id==='detonator');
  return true;
}

export function talkBusiness(sets=1) {
  if (g.kingpinStage==='report') {
    g.kingpinStage='pyramid';
    return 'The house is gone. Next up, the Scorpion pyramid in Redrock. Five sticks will cost you $10.';
  }
  if (!['house','pyramid','intercept','search'].includes(g.kingpinStage)) return '';
  if (!Number.isSafeInteger(sets) || sets<1 || sets>Math.floor(g.cash/10)) return 'Five sticks cost $10. Come back when you have it.';
  addDynamite(packSize*sets);
  g.cash-=10*sets;
  sfx.pickup();
  sync();
  return 'Purchased '+(sets*5)+' sticks for $'+(10*sets)+'.';
}

// Older saves only recorded a count and used a fixed stack.
let pack;
function showPack() {
  const row=stageTarget();
  const count=g.kingpinPlanted-charges.length;
  if (!row || !count) {
    if (pack) pack.visible=false;
    return;
  }
  if (!pack) {
    pack=new THREE.Group();
    for(let i=0;i<packSize;i++) {
      const stick=buildDynamiteMesh();
      stick.position.y=i*.1;
      pack.add(stick);
    }
  }
  if(!pack.parent) worldRoot.add(pack);
  pack.visible=true;
  pack.children.forEach((m,i)=>m.visible=i<count);
  pack.position.set(row.at[0],(row.y ?? row.baseY)+.9,row.at[1]);
  pack.rotation.y=row.half ? -Math.PI/2 : row.ry || 0;
  pack.translateZ(row.half ? row.half+.1 : row.d/2+.18);
  if(row.half) pack.position.z+=13;
}

function setRuined(row,ruined) {
  const rec=row && getPlacement(row.id);
  if(!rec?.object || !!rec.ruined===ruined) return;
  rec.ruined=ruined;
  rec.object.visible=!ruined;
  for (const box of rec.boxes) {
    if(ruined) removeSolidBox(box);
    else if(!box.dead) registerBox(box);
  }
  if (row.kingpinTarget) setMissionDoorPresent(row.id,!ruined);
  if (!rec.rubble) {
    const count=row.half ? 150 : 60;
    const debris=rec.rubble=new THREE.InstancedMesh(new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({roughness:1}),count);
    const part=new THREE.Object3D(), color=new THREE.Color();
    const radius=row.half ?? row.d/2;
    debris.position.set(row.at[0],row.y ?? row.baseY,row.at[1]);
    for(let i=0;i<count;i++) {
      const angle=i*2.39996, r=radius*Math.sqrt(i/count);
      part.position.set(Math.cos(angle)*r,.05,Math.sin(angle)*r);
      part.rotation.set(Math.sin(i)*.22,angle,.16*Math.cos(i));
      part.scale.set(.6+radius*.07,.15+.18*(1-r/radius),.7+Math.sin(i)*.35);
      part.updateMatrix();
      debris.setMatrixAt(i,part.matrix);
      debris.setColorAt(i,color.setHex([0x312c29,0x71645a,0x564741,0x8a7360][i%4]));
    }
    debris.receiveShadow=true;
    worldRoot.add(debris);
  }
  rec.rubble.visible=ruined;
  invalidateShadows();
}

export function restoreMission(save) {
  const stage=save.kingpinStage==='complete' ? 'briefing' : save.kingpinStage;
  g.kingpinStage=g.kingpinJobReceived ? stages.includes(stage) && stage!=='intro' ? stage : 'house' : 'intro';
  g.kingpinPlanted=stageTarget() ? THREE.MathUtils.clamp(save.kingpinPlanted|0,0,packSize) : 0;
  setRuined(kingpinMissionHouse,stages.indexOf(g.kingpinStage)>=2);
  setRuined(pyramid(),stages.indexOf(g.kingpinStage)>=4);
  clearPlacedProps();
  clearCharges();
  if(Array.isArray(save.kingpinCharges)){
    for(const pose of save.kingpinCharges.slice(0,g.kingpinPlanted)){
      if(!Array.isArray(pose) || pose.length!==7 || !pose.every(Number.isFinite)) continue;
      const mesh=createPlacedStick(new THREE.Vector3().fromArray(pose),new THREE.Quaternion().fromArray(pose,3));
      if(mesh){
        charges.push(mesh);
        g.kingpinCharges.push(pose);
      }
    }
  }
  showPack();
}

hooks.plantMissionItem=mesh=>{
  if(!stageTarget()) return false;
  charges.push(mesh);
  g.kingpinCharges.push([...mesh.position.toArray(),...mesh.quaternion.toArray()]);
  g.kingpinPlanted++;
  if(g.kingpinPlanted===packSize) feed('MOVE CLEAR OF THE SITE · [U] DETONATE');
  return true;
};

hooks.detonateMission=explode=>{
  // Short sets explode normally. Only five charges complete demolition.
  if (explode && available() && equippedDetonator() && charges.length && !missionAction()) {
    for (const charge of charges) explode(charge.position);
    if (g.kingpinPlanted === packSize) return detonate(stageTarget());
    clearCharges();
    g.kingpinPlanted=0;
    showPack();
    sync();
    return true;
  }
  if(!missionAction()) return false;
  const row=stageTarget();
  if(hooks.beginDemolition) hooks.beginDemolition(row,()=>detonate(row));
  else detonate(row);
  return true;
};

function detonate(row){
  const finale=g.kingpinStage==='pyramid';
  setRuined(row,true);
  g.kingpinStage=finale?'briefing':'report';
  g.kingpinPlanted=0;
  clearCharges();
  showPack();
  g.cash+=finale?500:100;
  feed(finale?'REDROCK · +$500 · RETURN TO DINA':'EASTGATE · +$100 · RETURN TO DINA');
  sync();
  return true;
}
