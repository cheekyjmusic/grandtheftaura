// =============================================================================
// worldSystems/estates.js — GATE, SAFES, ZONE NAMES, [F] HANDLER
//
// Installs BEFORE armory: armory chains onto whatever this leaves on aura.
// Reads handles published by worldObjects/estates.js via getPlacement().data.
// =============================================================================
import { AO, aura, crime, gameState, hooks, player, pushFeed, under } from '../state.js';
import { sfx } from '../audio.js';
import { spawnParticles, traceSolid } from '../items.js';
import { allPlacements, dist2, getPlacement, removeSolidBox, registerBox } from '../worldkit.js';

let gate = null;
let houses = [];
let cameras = [];
let scanTime = 0;
let opening=null, getaway=null;
const vaults=[];
function nearbyVault() {
  return vaults.find(v=>!v.open && Math.abs(player.y+1.1-v.y)<1.8 &&
    player.z>=v.z-.1 && dist2(player.x,player.z,v.x,v.z)<2.6**2);
}
function openVault(v,open) {
  if (!!v.open===open) return;
  v.open=open;
  if(open) removeSolidBox(v.gate);
  else registerBox(v.gate);
}
function restoreHeists(save) {
  opening=getaway=AO.estateAlarm=null;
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
    v.door.position.x=v.closedX+(v.open?3.3:0);
  }
  const h=houses.find(h=>h.taken && h.id===save?.escape);
  if(h) { getaway=h; alertSecurity(h); }
}
function saveHeists() {
  return {gate:!!gate?.open,taken:houses.filter(h=>h.taken).map(h=>h.id),
    vaults:vaults.filter(v=>v.open).map(v=>v.id),escape:getaway?.id};
}
function updateHeist(dt) {
  if(opening) {
    if(nearbyVault()!==opening || gameState.inCar || gameState.hp<=0) {
      opening=null;
      pushFeed('VAULT INTERRUPTED · RETURN TO THE DOOR','border-l-amber-400');
    } else if((opening.remaining-=dt)<=0) {
      openVault(opening,true);
      opening=null;
      pushFeed('VAULT OPEN · COLLECT THE BULLION INSIDE','border-l-amber-400');
    }
  }
  for(const v of vaults) {
    const x=v.closedX+(v.open?3.3:0);
    if(Math.abs(x-v.door.position.x)>.001) v.door.position.x+=(x-v.door.position.x)*Math.min(1,dt*5);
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
  if(h.vault) openVault(h.vault,true);
  h.taken = true;
  if (h.mesh) h.mesh.visible = false;
  spawnParticles(h.x, h.y, h.z, 0xf5c542, 14, 5);
}

function hintText() {
  if (nearbyVault()) return opening ? 'STAY NEAR VAULT · '+Math.ceil(opening.remaining)+'s' : '[F] START BANK HEIST';
  if (gate && !gate.open && dist2(player.x, player.z, gate.x, gate.z) < cfg.gateRange ** 2) {
    return '[F] FORCE OPEN GATE';
  }
  for (const h of houses) {
    if (reachable(h)) return '[F] '+h.label+'  $'+h.reward;
  }
  return '';
}

function onF() {
  const vault=nearbyVault();
  if(vault) {
    if(!opening) {
      opening=vault;
      opening.remaining=3;
      alertSecurity(vault);
    }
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
  vaults.length=0;
  hooks.saveHeists=saveHeists;
  hooks.restoreHeists=restoreHeists;
  opening=getaway=null;
  for (const [site,rec] of allPlacements()) {
    const vault=rec.data?.vault;
    if(vault) {
      vault.id=site;
      vault.closedX=vault.door.position.x;
      vaults.push(vault);
    }
    const s = rec.data?.safe;
    if (s && !s.taken) houses.push({...s,id:site+'/safe',site,label:'CRACK SAFE',reward:cfg.safeReward});
    if (rec.data?.loot) houses.push({...rec.data.loot,id:site+'/loot',site,vault,taken:false});
    if (rec.data?.cameras) cameras.push(...rec.data.cameras);
  }
  aura.estates = { gate, houses, applyGate, applySafe, alertSecurity };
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
  if (!under() && player.x < -196 && player.x>-610 && Math.abs(player.z)<190) {
    gameState.zoneName = player.x < -430 ? 'AURA ESTATES'
      : (player.x > -350 && player.x < -220 && Math.abs(player.z) < 105)
        ? 'WESTSIDE DISTRICT' : 'AURA HILLS';
  }
}

export function reset() { opening=getaway=null; vaults.length=0; gate = null; houses = []; cameras=[]; AO.estateAlarm=null; }
export default { install, update, reset };
