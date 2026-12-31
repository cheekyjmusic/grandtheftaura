import { HILLS_DX } from '../worldPlan.js';
import * as THREE from 'three';
import { worldRoot } from '../engine.js';
import { kingpinProp } from '../kingpinProps.js';
// =============================================================================
// worldSystems/estates.js — GATE, SAFES, ZONE NAMES, [F] HANDLER
//
// Installs BEFORE armory: armory chains onto whatever this leaves on aura.
// Reads handles published by worldObjects/estates.js via getPlacement().data.
// =============================================================================
import { AO, aura, crime, gameState, hooks, player, pushFeed, under } from '../state.js';
import { sfx } from '../audio.js';
import { spawnParticles, traceSolid } from '../items.js';
import { addSolidBox, allPlacements, dist2, getPlacement, removeSolidBox, registerBox } from '../worldkit.js';

let gate = null;
let houses = [];
let cameras = [];
let scanTime = 0;
let getaway=null;
const vaults=[];
function clearBanks(){
  for(const v of vaults) setLockdown(v,false);
  vaults.length=0;
}
function nearbyVault() {
  return vaults.find(v=>!v.open && Math.abs(player.y+1.1-v.y)<1.8 &&
    player.z>=v.z-.1 && dist2(player.x,player.z,v.x,v.z)<2.6**2);
}
function nearbySecurity(){
  return vaults.find(v=>!v.security.open && Math.abs(player.y+1-v.y)<1.8 &&
    dist2(player.x,player.z,v.security.x,v.security.z)<2.5**2);
}
function setLockdown(v,active){
  const l=v.lockdown;
  if(l.door.visible===active) return;
  l.door.visible=active;
  if(!active){
    removeSolidBox(l.gate);
    for(const h of l.air) h.removeFromParent();
    l.air=[];
    return;
  }
  const {x,y,z}=l;
  l.gate=addSolidBox(x-1.6,x+1.6,y,y+3.4,z+16.72,z+16.88,'bank_shutter',false);
  l.air=[];
  for(let i=0;i<2;i++){
    const heli=kingpinProp('police_heli');
    if(!heli) continue;
    l.air.push(heli);
    worldRoot.add(heli);
  }
  patrol(l);
  if(!hooks.mpIsGuest()) hooks.dispatchBankPolice?.(x,z);
}
function patrol(l){
  l.air.forEach((heli,i)=>{
    const angle=scanTime*.32+i*Math.PI;
    heli.position.set(l.x+20*Math.cos(angle),l.y+16+i*3+Math.sin(angle*5),l.z+20*Math.sin(angle));
    heli.rotation.set(-.06,-angle,.12);
    heli.getObjectByName('Rotor').rotation.y=scanTime*38;
    for(const name of ['TailBlade','TailCross']) heli.getObjectByName(name).rotation.x=scanTime*52;
  });
}
const feet=new THREE.Vector3(),head=new THREE.Vector3(),beamRay=new THREE.Ray();
const closest=new THREE.Vector3();
function touchesLaser({a,b}){
  feet.set(player.x,player.y+.25,player.z);
  head.copy(feet);
  head.y+=player.crouching?.65:1.17;
  beamRay.origin.copy(a);
  beamRay.direction.subVectors(b,a).normalize();
  const d2=beamRay.distanceSqToSegment(feet,head,closest);
  return d2<.34**2 && closest.distanceToSquared(a)<=a.distanceToSquared(b);
}
function bankAction(id,action){
  const v=vaults.find(v=>v.id===id);
  if(!v) return;
  if(action==='alarm'){
    crime(5);
    AO.spawnT=3;
    setLockdown(v,true);
    pushFeed('BANK LOCKDOWN · BREAK A LOBBY WINDOW TO ESCAPE','border-l-rose-500');
    hooks.updateHUD(true);
  }
  if(action==='enter') openVault(v.security,true);
  if(action==='blast' && v.security.open) openVault(v,true);
}
function bankBlast(p){
  for(const v of vaults){
    if(!v.security.open || v.open || Math.abs(p.x-v.x)>1.5 ||
       Math.abs(p.z-v.z)>.55 || p.y<v.gate.minY || p.y>v.gate.maxY) continue;
    bankAction(v.id,'blast');
    hooks.mpWorldEvent({t:'bank',id:v.id,action:'blast'});
    pushFeed('VAULT OPEN · TAKE THE CASH AND GOLD','border-l-amber-400');
  }
}
const rollLoot=()=>100+Math.floor(Math.random()*901);
function occupied(v){
  return [player,...hooks.mpTargets()].some(p=>Math.abs(p.x-v.security.x+10)<17.5 &&
    p.z<v.security.z+1 && p.z>v.z-9 && Math.abs(p.y-v.y)<4);
}
function bankState(){
  return vaults.map(v=>({id:v.id,entered:!!v.security.open,open:!!v.open,
    locked:v.lockdown.door.visible,reward:v.loot.reward,taken:v.loot.taken}));
}
function syncBanks(rows){
  for(const row of rows || []){
    const v=vaults.find(v=>v.id===row.id);
    if(!v) continue;
    setLockdown(v,!!row.locked);
    openVault(v.security,row.entered);
    openVault(v,row.open);
    v.loot.reward=row.reward;
    v.loot.taken=row.taken;
    v.loot.mesh.visible=!row.taken;
  }
}
function bankMidnight(){
  if(hooks.mpIsGuest()) return;
  for(const v of vaults){
    v.loot.reward=rollLoot();
    v.loot.taken=false;
    v.loot.mesh.visible=true;
    v.pendingLock=true;
  }
  hooks.mpWorldEvent({t:"bank_sync",rows:bankState()});
}
function openVault(v,open) {
  v.door.visible=!open;
  if (!!v.open===open) return;
  v.open=open;
  if(open) removeSolidBox(v.gate);
  else registerBox(v.gate);
}
function restoreHeists(save) {
  getaway=AO.estateAlarm=null;
  if(gate) {
    if(gate.open && !save?.gate) {
      gate.open=false;
      for(const box of gate.boxes) registerBox(box);
    } else applyGate(save?.gate);
  }
  const taken=new Set(Array.isArray(save?.taken)?save.taken:[]);
  for(const h of houses) {
    h.taken=taken.has(h.id);
    if(h.mesh) h.mesh.visible=!h.taken;
  }
  for(const v of vaults) {
    openVault(v,Array.isArray(save?.vaults) && save.vaults.includes(v.id));
    const saved=save?.banks?.[v.id];
    openVault(v.security,!!(saved?.entered || v.open));
    setLockdown(v,!!saved?.locked);
    v.pendingLock=!!saved?.pendingLock;
    v.loot.reward=saved?.reward ?? rollLoot();
    v.touching=false;
  }
  const h=houses.find(h=>h.taken && h.id===save?.escape);
  if(h) { getaway=h; alertSecurity(h); }
}
function saveHeists() {
  const banks=Object.fromEntries(vaults.map(v=>[v.id,{entered:!!v.security.open,
    locked:v.lockdown.door.visible,pendingLock:v.pendingLock,reward:v.loot.reward}]));
  return {banks,gate:!!gate?.open,taken:houses.filter(h=>h.taken).map(h=>h.id),
    vaults:vaults.filter(v=>v.open).map(v=>v.id),escape:getaway?.id};
}
function updateHeist(dt) {
  for(const v of vaults){
    if(v.pendingLock && !occupied(v)){
      openVault(v,false);
      openVault(v.security,false);
      v.pendingLock=false;
      hooks.mpWorldEvent({t:"bank_sync",rows:bankState()});
    }
    const l=v.lockdown;
    if(l.door.visible){
      patrol(l);
      if(!hooks.mpIsGuest() && AO.heat<=.001 &&
         ![player,...hooks.mpTargets()].some(p=>Math.abs(p.x-l.x)<17.5 && Math.abs(p.z-l.z)<17.5)){
        setLockdown(v,false);
        hooks.mpWorldEvent({t:'bank_sync',rows:bankState()});
      }
    }
    const touching=Math.abs(player.x-l.x)<8 && Math.abs(player.z-l.z+5)<4.2 &&
      v.lasers.some(touchesLaser);
    if(touching && !v.touching){
      bankAction(v.id,'alarm');
      hooks.mpWorldEvent({t:'bank',id:v.id,action:'alarm'});
    }
    v.touching=touching;
  }
  if(!getaway) return;
  if(gameState.hp<=0 || gameState.introActive) {getaway=null;return;}
  if(dist2(player.x,player.z,getaway.x,getaway.z)>85**2 && AO.heat<=.001) {
    const bonus=getaway.vault?300:200;
    gameState.cash+=bonus;
    pushFeed('HEIST COMPLETE · ESCAPE BONUS +$'+bonus,'border-l-emerald-400');
    getaway=null;
    hooks.updateHUD(true);
  }
}
function reachable(h) {
  return (!h.vault || h.vault.open) && !h.taken && Math.abs(player.y-h.y)<1.7 &&
    dist2(player.x,player.z,h.x,h.z)<cfg.safeRange**2 &&
    !traceSolid(player.x,player.y+1.2,player.z,h.x,h.y,h.z).nearestBox;
}
function alertSecurity(h, guestId=null) {
  AO.estateAlarm={x:h.x,z:h.z,lastX:h.x,lastZ:h.z,guestId};
  AO.spawnT=0;
  crime(cfg.safeCrime);
  pushFeed('ALARM · LEAVE THE AREA AND LOSE THE POLICE','border-l-rose-500');
}

let cfg = { gateRange: 6, gateCrime: 0.35, safeRange: 2.4, safeReward: 600, safeCrime: 0.5 };

function applyGate(open) {
  if (!open || !gate || gate.open) return;
  gate.open = true;
  for (const b of gate.boxes) removeSolidBox(b);
}
function applySafe(i) {
  const h = houses[i];
  if (!h || h.taken) return;
  if(h.vault && !h.vault.open) return;
  h.taken = true;
  if (h.mesh) h.mesh.visible = false;
  spawnParticles(h.x, h.y, h.z, 0xf5c542, 14, 5);
}

function hintText(pin) {
  const security = nearbySecurity()?.security;
  if (security) pin?.at(security);
  if(security) return '[F] OPEN STEEL DOOR · AVOID LASERS';
  const vault = nearbyVault();
  if (vault) pin?.at(vault,.2);
  if(vault) return 'PLACE DYNAMITE ON VAULT · USE DETONATOR';
  if (gate && !gate.open && dist2(player.x, player.z, gate.x, gate.z) < cfg.gateRange ** 2) {
    pin?.at(gate);
    return '[F] FORCE OPEN GATE';
  }
  for (const h of houses) {
    if (reachable(h)) { pin?.at(h,.4); return '[F] '+h.label+'  $'+h.reward; }
  }
  return '';
}

function onF() {
  const v=nearbySecurity();
  if(v){
    bankAction(v.id,'enter');
    hooks.mpWorldEvent({t:'bank',id:v.id,action:'enter'});
    return;
  }
  if (gate && !gate.open && dist2(player.x, player.z, gate.x, gate.z) < cfg.gateRange ** 2) {
    applyGate(true);
    sfx.mantle();
    if (!hooks.mpIsGuest()) crime(cfg.gateCrime);
    pushFeed('GATE FORCED OPEN — SECURITY ALERTED', 'border-l-rose-500');
    hooks.mpWorldEvent({ t: 'gate' });
    return;
  }
  for (let i = 0; i < houses.length; i++) {
    const h = houses[i];
    if (!reachable(h)) continue;
    if (hooks.mpIsGuest()) { hooks.mpWorldEvent({ t: 'safe_req', i }); return; }
    applySafe(i);
    gameState.cash += h.reward;
    getaway=h;
    sfx.pickup();
    alertSecurity(h);
    const more=houses.some(other=>other.site===h.site && !other.taken);
    pushFeed('LOOT +$'+h.reward+(more?' · FIND THE SECOND PRIZE OR ESCAPE':' · ESCAPE FOR A BONUS'), 'border-l-amber-400');
    hooks.updateHUD(true);
    hooks.mpWorldEvent({ t: 'safe', i });
    return;
  }
}

export function install({ spec = {} } = {}) {
  cfg = { ...cfg, ...spec };
  gate = getPlacement('ah/gate')?.data?.gate || null;
  houses = [];
  cameras = [];
  AO.estateAlarm=null;
  clearBanks();
  hooks.saveHeists=saveHeists;
  hooks.restoreHeists=restoreHeists;
  getaway=null;
  for (const [site,rec] of allPlacements()) {
    const vault=rec.data?.vault;
    if(vault) {
      vault.id=site;
      vault.loot={...rec.data.loot,id:site+'/loot',site,vault,taken:false,reward:rollLoot()};
      vaults.push(vault);
    }
    const s = rec.data?.safe;
    if (s && !s.taken) houses.push({...s,id:site+'/safe',site,label:'CRACK SAFE',reward:cfg.safeReward});
    if(vault) houses.push(vault.loot);
    else if(rec.data?.loot) houses.push({...rec.data.loot,id:site+'/loot',site,taken:false});
    if (rec.data?.cameras) cameras.push(...rec.data.cameras);
  }
  hooks.retireEstate=rec=>{
    if (rec.prefab!=='estate_house') return;
    for(const h of houses) if(h.site===rec.id) h.taken=true;
    cameras=cameras.filter(c=>!rec.data?.cameras?.includes(c));
  };
  hooks.bankBlast=bankBlast;
  hooks.bankMidnight=bankMidnight;
  aura.estates = { bankAction, bankState, syncBanks, gate, houses, applyGate, applySafe, alertSecurity };
  // Assign (not chain) — this is the base of the [F] handler chain each build.
  aura.ahHint = hintText;
  aura.ahF = onF;
}

export function update(dt) {
  updateHeist(dt);
  if (gate) {
    const go = gate.open ? (gate.travel ?? 4) : 0;
    const k = Math.min(1, dt * 3);
    const [c1, c2] = gate.closedZ || [-2, 2];
    gate.l1.position.z += ((c1 - go) - gate.l1.position.z) * k;
    gate.l2.position.z += ((c2 + go) - gate.l2.position.z) * k;
  }
  scanTime+=dt;
  let spotted=false;
  const guestId=AO.estateAlarm?.guestId;
  const subject=guestId ? Array.from(hooks.mpTargets()).find(t=>t.id===guestId) || player : player;
  for (const c of cameras) {
    const dx=subject.x-c.x,dz=subject.z-c.z;
    if(dx*dx+dz*dz>42*42)continue;
    const yaw=c.angle+.58*Math.sin(scanTime*1.1+c.x);
    c.head.rotation.y=yaw;
    if (!AO.estateAlarm || hooks.mpIsGuest() || Math.abs(c.y-subject.y-2.5)>1.7) continue;
    const distance=Math.hypot(dx,dz);
    if(distance<18 && dx*Math.sin(yaw)+dz*Math.cos(yaw)>.71*distance &&
        !traceSolid(c.x,c.y,c.z,subject.x,subject.y+1,subject.z).nearestBox) spotted=true;
  }
  if (AO.estateAlarm && !hooks.mpIsGuest()) {
    const alarm=AO.estateAlarm;
    if (spotted && !alarm.spotted) pushFeed('CAMERA SPOTTED YOU - POLICE UPDATED','border-l-rose-500');
    alarm.spotted=spotted;
    if (spotted) { AO.calm=0; AO.spawnT=Math.min(AO.spawnT,.5); }
    if(AO.heat<=.001) AO.estateAlarm=null;
  }
  const hillX = player.x - HILLS_DX;
  if (!under() && hillX < -196 && hillX>-610 && Math.abs(player.z)<190) {
    gameState.zoneName = hillX < -430 ? 'AURA ESTATES'
      : (hillX > -350 && hillX < -220 && Math.abs(player.z) < 105)
        ? 'WESTSIDE DISTRICT' : 'AURA HILLS';
  }
}

export function reset() { getaway=null; clearBanks(); gate = null; houses = []; cameras=[]; AO.estateAlarm=null; }
export default { install, update, reset };
