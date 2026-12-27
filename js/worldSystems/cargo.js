import * as THREE from 'three';
import { gameState as g, hooks, player, pushFeed, meteorDrop } from '../state.js';
import { SEA } from '../worldPlan.js';
import { worldRoot, invalidateShadows } from '../engine.js';
import { addSolidBox, removeSolidBoxes } from '../worldkit.js';
import { kingpinProp } from '../kingpinProps.js';
import { propMesh } from '../propModels.js';
import { buildTrailerMesh } from '../vehicleAssets.js';
import { buildCharacterRig } from '../characterModels.js';
import { ski, swimState, exitSwimmingState, toggleJet } from '../water.js';
import { sfx } from '../audio.js';

const X=84, deck=SEA+4, start=310, end=510;
const loads=[
  [-4,-8,0x267692,'B12'], [4,-8,0xbc392e,'C08'],
  [-4,8,0xe7a634,'D05'], [4,8,0x326250,'A21']
];
let vessel, z=start, clock=0, side=1, secured=false;
const boxes=[], crew=[], trailers=[];
const opened=new Set();
const floorHeight=1.32, rear=1.66, steps=4, stepDepth=.34;
const active=()=>['intercept','search','delivery'].includes(g.kingpinStage);
const aboard=()=>Math.abs(player.x-X)<8.6 && Math.abs(player.z-z)<28 && player.y>deck-.5;
const ladder=()=>Math.abs(Math.abs(player.x-X)-9.5)<4 && Math.abs(player.z-z)<5;
const goal=(x,z,label)=>({row:{at:[x,z]},label,point:true});
const notice=text=>pushFeed(text,'border-l-amber-400');

function placard(id) {
  const c=document.createElement('canvas');
  c.width=256;c.height=112;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#152531';ctx.fillRect(0,0,256,112);
  ctx.strokeStyle='#ffcf63';ctx.lineWidth=7;ctx.strokeRect(4,4,248,104);
  ctx.fillStyle='#fff';ctx.font='bold 80px Arial';ctx.textAlign='center';ctx.fillText(id,128,85);
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1.8,.79),new THREE.MeshBasicMaterial({map}));
}

function buildTrailer(x,d,color,id) {
  const {root,doorLeftPivot:left,doorRightPivot:right}=buildTrailerMesh({
    scale:1,landingGearDown:true,bodyHex:color,hasReeferUnit:false
  });
  root.rotation.y=d<0 ? Math.PI : 0;
  root.position.set(x,4,d);
  root.name=id;
  // The road model has a solid cargo body. Keep its chassis, trim and hinges.
  const body=root.getObjectByName('chassis_paint');
  const paint=body.material;
  body.removeFromParent();
  root.getObjectByName('chassis_accent').removeFromParent();
  const metal=new THREE.MeshStandardMaterial({color:0x7f8991,side:THREE.DoubleSide});
  function panel(w,h,l,x,y,z,material=metal) {
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,l),material);
    mesh.position.set(x,y,z);
    root.add(mesh);
    return mesh;
  }
  for(const s of [-1,1]) panel(.08,2.62,12.6,s*1.22,2.63,0,paint);
  panel(2.4,2.62,.08,0,2.63,6.26,paint);
  panel(2.44,.08,12.6,0,3.9,0);
  panel(2.44,.08,12.6,0,floorHeight-.04,0);
  const strip=new THREE.MeshBasicMaterial({color:0xfff6df});
  panel(.18,.04,11,0,3.84,0,strip);
  const sign=placard(id);
  sign.scale.setScalar(.54);
  sign.position.set(0,3.76,-6.43);
  sign.rotation.y=Math.PI;
  root.add(sign);
  for(let i=0;i<steps;i++){
    const height=(i+1)*floorHeight/steps;
    panel(1.84,height,stepDepth,0,height/2,-6.34-(steps-i-.5)*stepDepth);
  }
  const packages=new THREE.Group();
  packages.name='Cargo '+id;
  root.add(packages);
  for(const s of [-1,1]){
    const crate=propMesh('crate_top');
    if(crate){
      crate.scale.setScalar(1.2);
      crate.position.set(s*.47+.24,floorHeight-1.32,-3.6);
      root.add(crate);
    } else {
      panel(.9,.72,.9,s*.47,floorHeight+.36,-3.6,new THREE.MeshStandardMaterial({color:0x955f34}));
    }
    if(id==='D05'){
      const pack=kingpinProp('dynamite_pack');
      if(!pack) continue;
      pack.position.set(s*.47,floorHeight+.88,-3.86);
      pack.scale.setScalar(1.6);
      packages.add(pack);
    }
  }
  trailers.push({x,d,id,left,right,packages,progress:0,doorBoxes:[]});
  vessel.add(root);
}

function build() {
  vessel=kingpinProp('freighter');
  if(!vessel) return;
  for(const load of loads) buildTrailer(...load);
  for(let i=0;i<4;i++){
    const worker=buildCharacterRig({visible:true,age:'adult',lod:'medium',gender:i===2?'female':'male',
      shirtColor:i%2?0xffad24:0xf36424,pantsColor:0x23364b,skinColor:[0x9b6747,0xdba978,0x754934,0xbd895d][i]});
    if(i<2){
      const crate=propMesh('crate_top');
      if(crate){
        const bounds=new THREE.Box3().setFromObject(crate);
        crate.scale.setScalar(.62);
        crate.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-.62);
        crate.position.add(new THREE.Vector3(0,1.05,-.43));
        worker.tpRig.add(crate);
      }
    }
    crew.push(worker);
    vessel.add(worker.tpRig);
  }
}

function positionDoors(trailer,progress) {
  trailer.progress=progress;
  trailer.left.rotation.y=progress*Math.PI/2;
  trailer.right.rotation.y=-trailer.left.rotation.y;
  trailer.packages.visible=g.kingpinStage!=='delivery';
}

function clearDeck(){
  removeSolidBoxes(boxes);
  for(const trailer of trailers) removeSolidBoxes(trailer.doorBoxes);
  secured=false;
}

function secureDeck() {
  if(!vessel) build();
  secured=true;
  const solid=(x,d,w,l,h,base=deck)=>boxes.push(addSolidBox(X+x-w/2,X+x+w/2,base,base+h,z+d-l/2,z+d+l/2,'freighter',false));
  solid(0,-2,16,46,6,deck-6);
  solid(0,-21,11,8,8);
  solid(0,19,9,6,5.2);
  for(const trailer of trailers){
    const {x,d,id,doorBoxes}=trailer;
    const s=Math.sign(d);
    const open=opened.has(id);
    positionDoors(trailer,open?1:0);
    for(const edge of [-1,1]) solid(x+edge*1.25,d,.2,12.7,4);
    solid(x,d+s*6.25,2.5,.2,4);
    solid(x,d,2.5,12.7,floorHeight);
    solid(x,d,2.5,12.7,.12,deck+3.84);
    solid(x,d-s*3.6,1.9,.9,.72,deck+floorHeight);
    if(!open) doorBoxes.push(addSolidBox(X+x-1.25,X+x+1.25,deck,deck+4,
      z+s*rear-.1,z+s*rear+.1,'freighter',false));
    for(let i=0;i<steps;i++){
      solid(x,s*(rear-(steps-i-.5)*stepDepth),1.84,stepDepth,(i+1)*floorHeight/steps);
    }
  }
  for(const s of [-1,1]){
    solid(7.9*s,-14,.18,22,1);
    solid(7.9*s,12,.18,18,1);
  }
  invalidateShadows();
}

hooks.saveCargo=()=>active()?{z,side,secured,opened:[...opened],skiX:ski.x,skiZ:ski.z,yaw:ski.yaw}:null;
export function restoreCargo(save) {
  vessel?.removeFromParent();
  clearDeck();
  opened.clear();
  if(Array.isArray(save?.opened)){
    for(const load of loads) if(save.opened.includes(load[3])) opened.add(load[3]);
  }
  z=Number.isFinite(save?.z)?THREE.MathUtils.clamp(save.z,start,end):start;
  side=save?.side===-1?-1:1;
  if(!active()) return;
  if(save && [save.skiX,save.skiZ,save.yaw].every(Number.isFinite))
    Object.assign(ski,{x:save.skiX,z:save.skiZ,yaw:save.yaw,speed:0,steer:0});
  if(save?.secured || g.kingpinStage!=='intercept') secureDeck();
}

hooks.cargoObjective=()=>{
  if(!active()) return null;
  if(aboard()){
    if(g.kingpinStage==='delivery') return goal(X+side*7,z,'[E] Return to jet ski');
    return goal(X,z,opened.has('D05')?'Collect dynamite in D05':'[F] Open trailer D05');
  }
  if(g.kingpinStage==='delivery') return null;
  if(!swimState.jet) return goal(ski.x,ski.z,'[F] Ride jet ski');
  return goal(X+(player.x<X?-10:10),z,ladder()?'[E] Board freighter':'Intercept · side ladder');
};
hooks.blocksSki=(x,d)=>active() && Math.abs(x-X)<8 && d>z-28 && d<z+29;

function nearbyTrailer(){
  if(g.kingpinStage!=='search' || !aboard() || swimState.jet || g.inCar || meteorDrop.active ||
    g.kingpinDialogueActive || g.mapOpen || g.settingsOpen || g.inventoryOpen) return null;
  return trailers.find(({x,d})=>Math.abs(player.x-X-x)<1.5 &&
    Math.sign(d)*(player.z-z)>.25 && Math.sign(d)*(player.z-z)<5.5);
}

export function trailerPrompt(pin){
  const trailer=nearbyTrailer();
  if(trailer && !opened.has(trailer.id)) pin?.at({x:X+trailer.x,y:deck,z:z+Math.sign(trailer.d)*2});
  return trailer && !opened.has(trailer.id) ? 'OPEN '+trailer.id : '';
}

export function openTrailer(){
  const trailer=nearbyTrailer();
  if(!trailer || opened.has(trailer.id)) return false;
  opened.add(trailer.id);
  return true;
}

export function cargoPrompt(pin){
  if(!active() || g.inCar || meteorDrop.active || g.kingpinDialogueActive || g.mapOpen || g.settingsOpen || g.inventoryOpen) return '';
  if(swimState.jet && ladder()) { pin?.at({x:X+(player.x<X?-9:9),y:SEA,z}); return 'BOARD FREIGHTER'; }
  if(!aboard()) return '';
  if(Math.abs(player.x-X-side*7)<2 && Math.abs(player.z-z)<2.4) { pin?.at({x:X+side*8,y:deck,z}); return 'RETURN TO JET SKI'; }
  const trailer=nearbyTrailer();
  if(trailer) pin?.at({x:X+trailer.x,y:deck,z:z+trailer.d});
  if(trailer?.progress===1 && Math.abs(player.z-z)>2.4)
    return trailer.id==='D05'?'TAKE DYNAMITE':'INSPECT '+trailer.id;
  return '';
}

export function useCargo(){
  const action=cargoPrompt();
  if(!action) return false;
  if(swimState.jet){
    side=player.x<X?-1:1;
    if(!secured) secureDeck();
    swimState.jet=false;
    exitSwimmingState();
    Object.assign(ski,{x:X+side*10,z,speed:0,steer:0,yaw:Math.PI});
    Object.assign(player,{x:X+side*7,z,y:deck+.03,peakAirY:deck+.03,yaw:side*Math.PI/2,pitch:0,vy:0,pvx:0,pvz:0,grounded:true});
    if(g.kingpinStage==='intercept') g.kingpinStage='search';
    notice('ABOARD · '+(g.kingpinStage==='search'?'CHECK THE TRAILER NUMBERS':'CARGO SECURED'));
  } else if(action==='RETURN TO JET SKI'){
    Object.assign(player,{x:ski.x,z:ski.z,y:SEA});
    toggleJet();
  } else if(action==='TAKE DYNAMITE'){
    g.kingpinStage='delivery';
    trailers.find(t=>t.id==='D05').packages.visible=false;
    sfx.pickup();
    notice('DYNAMITE SECURED · RETURN TO DINA');
  } else notice('WRONG TRAILER · LOOK FOR D05');
  return true;
}

export function updateCargo(dt){
  if(!active()){
    if(vessel?.parent) vessel.removeFromParent();
    if(secured) clearDeck();
    return;
  }
  const distance=Math.hypot(player.x-X,player.z-z);
  if(!secured && swimState.jet && distance>35) z=Math.min(end,z+dt*4);
  if(distance>390){if(vessel) vessel.visible=false;return;}
  if(!vessel) build();
  if(!vessel) return;
  if(!vessel.parent) worldRoot.add(vessel);
  vessel.visible=true;
  vessel.position.set(X,SEA,z);
  for(const trailer of trailers){
    if(!opened.has(trailer.id) || trailer.progress===1) continue;
    positionDoors(trailer,Math.min(1,trailer.progress+dt*1.6));
    if(trailer.progress===1) removeSolidBoxes(trailer.doorBoxes);
    invalidateShadows();
  }
  clock+=dt;
  for(const worker of crew) worker.tpRig.visible=distance<=105;
  if(distance>105) return;
  crew.forEach((w,i)=>{
    const t=clock+i*2, patrol=i<2, s=i%2?1:-1;
    const phase=t*.31;
    w.tpRig.position.set(s*(patrol?6.66:3.6),4.02,patrol?Math.sin(phase)*13:15.39);
    w.tpRig.rotation.y=patrol?Math.atan2(.08, -Math.cos(phase)):0;
    const gait=patrol?Math.sin(t*8)*Math.min(1,Math.abs(Math.cos(phase))*3):0;
    w.legL.rotation.x=.53*gait;w.legR.rotation.x=-.53*gait;
    w.armR.rotation.x=patrol?.43:1.22+.34*Math.sin(t*4);
    w.armL.rotation.x=patrol?.43:1.1;
    w.elbowL.rotation.x=w.elbowR.rotation.x=patrol?1.05:.23;
    w.torso.rotation.x=patrol?0:-.17-.15*Math.cos(t*2);
  });
}
