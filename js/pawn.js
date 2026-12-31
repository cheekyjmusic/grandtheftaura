import { houseLayout } from './houseLayout.js';
import * as THREE from 'three';
import { worldRoot, canvas } from './engine.js';
import { gameState, player, hooks, npcs, pushFeed } from './state.js';
import { interiorMesh } from './interiorModels.js';
import { vehicles } from './vehicles.js';
import { traceSolid } from './items.js';
import { lairRiflePrompt, pickupLairRifle } from './worldSystems/kingpin.js';

const catalog = {
  plate: { name: 'Ceramic plate', price: 12 },
  book: { name: 'Hardcover book', price: 18 },
  television: { name: 'Television', price: 180, big: true }
};
const items = [];
const inventory = [];
const handover = new Set();
let carried = null, shop = null, panel = null;
const position = (x,y,z) => new THREE.Vector3(x,y,z);

function makeItem(type) {
  if (type === 'television') {
    const model = interiorMesh(type);
    if (model) return model;
  }
  const group = new THREE.Group();
  const mesh = (geometry, color, x=0,y=0,z=0) => {
    const part = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color}));
    part.position.set(x,y,z); group.add(part);
  };
  if (type === 'plate') {
    mesh(new THREE.CylinderGeometry(.16,.13,.025,24),0xece8db,0,.025);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(.135,.012,8,24),new THREE.MeshStandardMaterial({color:0x315a86}));
    rim.rotation.x=-Math.PI/2; rim.position.y=.04; group.add(rim);
  } else if (type === 'book') {
    mesh(new THREE.BoxGeometry(.26,.05,.19),0xe8d6a9,0,.035);
    for (const y of [.006,.063]) mesh(new THREE.BoxGeometry(.28,.012,.21),0x804946,0,y);
    mesh(new THREE.BoxGeometry(.018,.058,.21),0x804946,-.13,.035);
  } else {
    mesh(new THREE.BoxGeometry(1.15,.7,.09),0x1e252a,0,.43);
    mesh(new THREE.BoxGeometry(1.06,.62,.02),0x394c57,0,.43,.055);
    mesh(new THREE.BoxGeometry(.35,.07,.28),0x191e21,0,.035);
  }
  return group;
}

export function resetPawn() {
  for (const item of items) item.mesh?.removeFromParent();
  items.length=0; inventory.length=0; handover.clear(); carried=null; shop=null;
  closePawn();
}

export function registerPawnSources(placements) {
  resetPawn();
  for (const {id,row,xf,object} of placements) {
    if (!row || !xf) continue;
    const scale=xf.s || 1, rotation=xf.ry || 0;
    const baseY = object?.position.y ?? xf.y;
    const at=(x,y,z)=>position(xf.x+(Math.cos(rotation)*x+Math.sin(rotation)*z)*scale,baseY+y*scale,xf.z+(-Math.sin(rotation)*x+Math.cos(rotation)*z)*scale);
    if (row.prefab==='shop_pawn') { shop={center:at(-.4,.24,6.4),origin:at(0,0,0),width:3*scale,depth:1.5*scale}; continue; }
    const generated=row.prefab==='bld_house', walkin=row.prefab==='house_walkin', suburban=row.prefab==='house_suburban';
    if (!(generated||walkin||suburban)) continue;
    const w=row.w || (generated?10:walkin?15:16), d=row.d || (generated?9:walkin?12.5:13.5);
    if (generated && (w<7||d<6)) continue;
    const {loungeZ:lz,tableX,diningX,diningZ}=houseLayout(w,d);
    const sources=generated ? [['television',-w/2+.45,.63,lz,Math.PI/2],['book',tableX,.56,lz,0],['plate',diningX,.95,diningZ,0]]
      : walkin ? [['television',w/2-.9,.14,1.2,-Math.PI/2],['book',-1.5,.72,-.2,0],['plate',w/2-1.9,1.10,-d/2+1,0]]
      : [['television',0,.14,-.6,0],['book',-w*.22,.58,1.8,0],['plate',w*.28,1.10,-d*.42,0]];
    for (const [type,x,y,z,yaw] of sources) { const pos=at(x,y,z); items.push({id:`${id}/${type}`,type,pos,origin:pos.clone(),yaw:rotation+yaw,originalYaw:rotation+yaw,scale:generated&&type==='television'?scale*.88:scale,state:'world',mesh:null}); }
  }
}

function ensureMesh(item) {
  if (!item.mesh) { item.mesh=makeItem(item.type); item.mesh.scale.setScalar(item.scale); }
  if (!item.mesh.parent) worldRoot.add(item.mesh);
  return item.mesh;
}
function setItem(item,state) { item.state=state; if (item.mesh) item.mesh.visible=state==='world'||state==='carried'; }
function distance(p) { return Math.hypot(player.x-p.x,player.z-p.z); }
function nearItem() {
  let best=null, range=1.9;
  for (const item of items) {
    if (item.state!=='world' || Math.abs(player.y-item.pos.y)>1.6) continue;
    const d=distance(item.pos);
    if (d>=range) continue;
    const hit=traceSolid(player.x,player.y+1.15,player.z,item.pos.x,item.pos.y+(catalog[item.type].big ? .4 : .08),item.pos.z);
    if (hit.nearestT<.88) continue;
    best=item; range=d;
  }
  return best;
}
function nearTrunk() {
  let best=null, range=1.65;
  for (const v of vehicles) {
    if (v.destroyed||v.isMotorcycle||v.isBicycle||v.isBus||v.isTank||v.isSemiTruck||v.isTrailer||Math.abs(v.speed)>1.5||Math.abs(v.y-player.y)>1.5) continue;
    const length=2.12*(v.carScale||1.35);
    const p=position(v.x-Math.sin(v.yaw)*length,v.y,v.z-Math.cos(v.yaw)*length);
    const d=distance(p);
    if (d<range) { best=v; range=d; }
  }
  return best;
}
function notify(message) { pushFeed(message,'border-l-amber-400'); }
function hold(item) { carried=item; setItem(item,'carried'); }
function floorDrop() {
  const item=carried; carried=null;
  const x=player.x-Math.sin(player.yaw)*.85,z=player.z-Math.cos(player.yaw)*.85;
  const hit=traceSolid(player.x,player.y+.45,player.z,x,player.y+.45,z);
  item.pos.set(hit.nearestBox?player.x:x,player.y+.04,hit.nearestBox?player.z:z);
  item.yaw=player.yaw; setItem(item,'world');
  notify(catalog[item.type].name.toUpperCase()+' SET DOWN');
}
export function pawnPickupPrompt(pin) {
  if (gameState.inCar || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return '';
  const trunk=nearTrunk();
  if (trunk && (carried || trunk.pawnCargo)) {
    const length=2.12*(trunk.carScale||1.35);
    pin?.at(position(trunk.x-Math.sin(trunk.yaw)*length,trunk.y,trunk.z-Math.cos(trunk.yaw)*length),1);
  } else if (carried) pin?.at(carried.mesh?.position || carried.pos, .3);
  if (carried) { const name=catalog[carried.type].name.toUpperCase(); return trunk&&!trunk.pawnCargo ? `PUT ${name} IN TRUNK` : `SET DOWN ${name}`; }
  if (trunk?.pawnCargo) return 'TAKE '+catalog[trunk.pawnCargo.type].name.toUpperCase()+' FROM TRUNK';
  const riflePrompt=lairRiflePrompt(pin);
  if (riflePrompt) return riflePrompt;
  const item=nearItem(); if(item) pin?.at(item.pos,.6); return item?'PICK UP '+catalog[item.type].name.toUpperCase():'';
}
export function pawnPickup() {
  if (gameState.inCar || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen || player.ragdoll) return;
  const trunk=nearTrunk();
  if (trunk?.trunkPivot && (carried ? !trunk.pawnCargo : trunk.pawnCargo)) trunk.trunkTimer=1.25;
  if (carried) {
    if (trunk&&!trunk.pawnCargo) { trunk.pawnCargo=carried; setItem(carried,'trunk'); carried=null; notify(catalog[trunk.pawnCargo.type].name.toUpperCase()+' STORED IN TRUNK'); }
    else floorDrop();
    return;
  }
  if (trunk?.pawnCargo) { hold(trunk.pawnCargo); trunk.pawnCargo=null; notify(catalog[carried.type].name.toUpperCase()+' REMOVED FROM TRUNK'); return; }
  if (pickupLairRifle()) return;
  const item=nearItem(); if (!item) return;
  if (catalog[item.type].big) { hooks.releaseControls?.(); gameState.isAiming=false; hold(item); }
  else { inventory.push(item); setItem(item,'inventory'); }
  notify('PICKED UP '+catalog[item.type].name.toUpperCase());
}
export function isCarryingPawnItem() { return !!carried; }
export function installPawnHooks() {
  hooks.isCarryingPawnItem=isCarryingPawnItem;
  hooks.dropHouseItems=(id,y)=>{
    for (const item of items) {
      if (item.state==='world' && item.id.startsWith(id+'/') && item.pos.equals(item.origin)) item.pos.y=y+.16;
    }
  };
}
export function updatePawn() {
  for (const item of items) {
    if (item.state!=='world') continue;
    if (distance(item.pos)>45) { if (item.mesh) item.mesh.visible=false; continue; }
    const mesh=ensureMesh(item); mesh.visible=true; mesh.position.copy(item.pos); mesh.rotation.y=item.yaw;
  }
  if (carried) {
    if (gameState.inCar || player.ragdoll || gameState.hp<=0) { floorDrop(); return; }
    const mesh=ensureMesh(carried); mesh.visible=true;
    mesh.position.set(player.x-Math.sin(player.yaw)*.78,player.y+.68,player.z-Math.cos(player.yaw)*.78);
    mesh.rotation.y=player.yaw;
  }
  for (const v of vehicles) if (v.destroyed && v.pawnCargo) {
    const item=v.pawnCargo; v.pawnCargo=null; item.pos.set(v.x,v.y+.1,v.z); setItem(item,'world');
  }
}
export function pawnTalkPrompt(pin) {
  const owner=npcs.find(n=>n.pawnOwner&&n.spawned&&!n.asleep&&Math.hypot(player.x-n.x,player.z-n.z)<4.2&&Math.abs(player.y-(n.y ?? .18))<2);
  if(owner) pin?.at(owner,1.95);
  return owner?'TALK TO VIC THE PAWNBROKER':'';
}
function bigItems() {
  if (!shop) return [];
  return items.filter(i=>i.state==='world'&&catalog[i.type].big&&Math.abs(i.pos.x-shop.center.x)<shop.width&&Math.abs(i.pos.z-shop.center.z)<shop.depth&&Math.abs(i.pos.y-shop.center.y)<.65);
}
export function closePawn() {
  if (!panel) return false;
  panel.remove(); panel=null; handover.clear(); gameState.inventoryOpen=false; hooks.focusGame?.(); return true;
}
export function pawnIsOpen() { return !!panel; }
export function tryTalkPawn(owner = null) {
  if (!(owner?.pawnOwner || pawnTalkPrompt())||gameState.inCar||gameState.inventoryOpen||gameState.mapOpen||gameState.settingsOpen) return false;
  hooks.releaseControls?.(); gameState.inventoryOpen=true;
  if(document.pointerLockElement===canvas) document.exitPointerLock();
  panel=document.createElement('div'); panel.id='pawn-menu';
  panel.style.cssText='position:fixed;inset:0;z-index:1000;background:#080a0cdd;display:grid;place-items:center;color:#ede6d5;font:500 16px system-ui';
  panel.innerHTML=`
    <div style="width:min(920px,94vw);max-height:90vh;overflow:auto;background:#202524;border:1px solid #8c9479;padding:28px;box-shadow:0 18px 80px #0008"><div style="display:flex;justify-content:space-between;align-items:center"><h1 style="font-size:28px;letter-spacing:.06em;color:#e3cd91">LOS AURA PAWN</h1><button data-close>Leave [ESC]</button></div>
      <h2 style="margin:14px 0;color:#ddd">Vic the Pawnbroker</h2><p data-dialogue>Welcome. What have you got for me?</p>
      <div style="display:flex;gap:8px;margin:16px 0;flex-wrap:wrap"><button data-line="Drag your plates and books across to my side. I'll pay the listed price.">What do you buy?</button><button data-line="Set your TV inside the red floor marking. I'll inspect it here.">How do I sell a big item?</button><button data-line="Prices are right on the tags. Select your goods and let's do business.">Let's make a deal</button></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px"><section><h3>Your inventory</h3><div data-inventory></div></section><section><h3>Pawnshop inventory / offer</h3><div data-offer></div></section></div>
      <h3 style="margin-top:18px">Big item</h3><div data-big></div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:20px"><strong data-total></strong><button data-sell>SELL ITEMS</button></div>
    </div>`;
  document.body.append(panel);
  const style=document.createElement('style'); style.textContent='#pawn-menu button{background:#3b4840;border:1px solid #85927b;padding:9px 15px;color:#f5ebce;cursor:pointer}#pawn-menu button:hover{background:#52634e}#pawn-menu button:disabled{opacity:.4;cursor:default}#pawn-menu [data-inventory],#pawn-menu [data-offer],#pawn-menu [data-big]{min-height:80px;padding:10px;border:1px dashed #848c7f;background:#151b19;margin-top:8px;display:flex;flex-wrap:wrap;gap:8px;align-content:flex-start}'; panel.append(style);
  panel.querySelector('[data-close]').onclick=closePawn;
  panel.querySelectorAll('[data-line]').forEach(b=>b.onclick=()=>panel.querySelector('[data-dialogue]').textContent=b.dataset.line);
  for (const [selector,offer] of [['[data-inventory]',false],['[data-offer]',true]]) {
    const target=panel.querySelector(selector); target.ondragover=e=>e.preventDefault();
    target.ondrop=e=>{ e.preventDefault(); const index=e.dataTransfer.getData('text/plain'); if(!/^\d+$/.test(index))return; const item=inventory[Number(index)]; if (!item) return; if(offer) handover.add(item); else handover.delete(item); renderPawn(); };
  }
  panel.querySelector('[data-sell]').onclick=()=>{
    const sold=[...handover,...bigItems()]; if(!sold.length)return;
    const total=sold.reduce((sum,i)=>sum+catalog[i.type].price,0);
    for(const item of sold) { setItem(item,'sold'); item.mesh?.removeFromParent(); const index=inventory.indexOf(item); if(index>=0)inventory.splice(index,1); }
    handover.clear(); gameState.cash+=total; hooks.updateHUD?.();
    panel.querySelector('[data-dialogue]').textContent=`Deal. Here's $${total}. Come back anytime.`; renderPawn();
  };
  renderPawn(); return true;
}
function renderPawn() {
  const bag=panel.querySelector('[data-inventory]'),offer=panel.querySelector('[data-offer]'),big=panel.querySelector('[data-big]');
  bag.replaceChildren(); offer.replaceChildren(); big.replaceChildren();
  for (const [index,item] of inventory.entries()) {
    const button=document.createElement('button'); button.textContent=`${catalog[item.type].name}  $${catalog[item.type].price}`; button.draggable=true;
    button.ondragstart=e=>e.dataTransfer.setData('text/plain',String(index));
    button.onclick=()=>{ if(handover.has(item))handover.delete(item);else handover.add(item);renderPawn(); };
    (handover.has(item)?offer:bag).append(button);
  }
  const bigs=bigItems(); for(const item of bigs) { const tag=document.createElement('span'); tag.textContent=`${catalog[item.type].name}  $${catalog[item.type].price}`; big.append(tag); }
  if(!bag.children.length)bag.textContent='No small items'; if(!offer.children.length)offer.textContent='Drop items here'; if(!big.children.length)big.textContent='Place large items inside the red floor marking.';
  const total=[...handover,...bigs].reduce((sum,i)=>sum+catalog[i.type].price,0);
  panel.querySelector('[data-total]').textContent=`Offer total $${total}`; panel.querySelector('[data-sell]').disabled=!total;
}
export function savePawnState() {
  const cargo = new Map(vehicles.filter(v=>v.pawnCargo).map(v=>[v.pawnCargo,v]));
  return items.filter(i=>i.state!=='world'||!i.pos.equals(i.origin)).map(item=>{
    const v=cargo.get(item);
    // Cars are regenerated when loading a save. Keep any cargo at its last location.
    const pos=v ? position(v.x,v.y+.1,v.z) : item.pos;
    return {id:item.id,state:item.state==='trunk'?'world':item.state,pos:pos.toArray(),yaw:item.yaw};
  });
}
export function restorePawnState(saved) {
  closePawn(); inventory.length=0; carried=null;
  for (const v of vehicles) v.pawnCargo=null;
  const records=new Map(Array.isArray(saved)?saved.filter(r=>r&&typeof r.id==='string').map(r=>[r.id,r]):[]);
  for (const item of items) {
    item.pos.copy(item.origin); item.yaw=item.originalYaw; setItem(item,'world');
    const rec=records.get(item.id); if(!rec)continue;
    if(Array.isArray(rec.pos)&&rec.pos.length===3&&rec.pos.every(Number.isFinite))item.pos.fromArray(rec.pos);
    if(Number.isFinite(rec.yaw))item.yaw=rec.yaw;
    if(rec.state==='sold')setItem(item,'sold');
    else if(rec.state==='inventory'&&!catalog[item.type].big){inventory.push(item);setItem(item,'inventory');}
    else if(rec.state==='carried'&&catalog[item.type].big&&!carried)hold(item);
  }
}
export function pawnInventory() {
  const goods = new Map();
  for (const item of inventory) {
    const entry = goods.get(item.type) ?? { id: item.type, count: 0, mesh: item.mesh ?? makeItem(item.type) };
    entry.count++;
    goods.set(item.type, entry);
  }
  return goods.values();
}
