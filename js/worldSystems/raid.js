import * as T from 'three';
import {worldRoot,camera} from '../engine.js';
import {buildCharacterRig} from '../characterModels.js';
import {gameState as g,player,hooks,terrainH,SFY,pushFeed} from '../state.js';
import {addSolidBox,removeSolidBoxes} from '../worldkit.js';
import {EASTGATE_DRAINS} from '../worldPlan.js';
import {spawnParticles} from '../items.js';
import {sfx} from '../audio.js';

const X=2300,Z=-1200;
const step=T.MathUtils.smoothstep;
const cube=new T.BoxGeometry();
function box(parent,color,x,y,z,w,h,d){
  const mesh=new T.Mesh(cube,new T.MeshStandardMaterial({color}));
  mesh.scale.set(w,h,d);
  mesh.position.set(x,y,z);
  mesh.castShadow=mesh.receiveShadow=true;
  parent.add(mesh);
  return mesh;
}
function move(x,y,z){
  Object.assign(player,{x,y,z,peakAirY:y,grounded:true,pvx:0,pvz:0,vy:0,yaw:0,pitch:0});
}

let prison,gate,inmate,beacon;
const walls=[],doors=[];
function buildPrison(){
  prison=new T.Group();
  prison.position.set(X,35,Z);
  const concrete=0xb39b80,steel=0x374049;
  function block(x,z,w,d,h,base=0,color=concrete){
    box(prison,color,x,base+h/2,z,w,h,d);
    walls.push([X+x-w/2,X+x+w/2,35+base,35+base+h,Z+z-d/2,Z+z+d/2]);
  }
  block(0,0,164,134,16,-16,0xc19e73);
  block(0,-65,164,3,11);
  for(const side of [-1,1]){
    block(side*80,0,3,130,11);
    block(side*43,65,78,3,11);
    for(const z of [-60,60]){
      const x=side*75;
      block(x,z,7,7,16);
      box(prison,steel,x,17,z,11,3,11);
      box(prison,concrete,x,19,z,12,1,12);
      box(prison,0xe4bd69,x,17,z,11.1,1,11.1);
    }
    for(const z of [-33,27]){
      const x=side*52;
      block(x,z,32,44,12);
      box(prison,steel,x,12,z,33,.6,45);
      for(let i=-18;i<=18;i+=4) for(const y of [3,7,10])
        box(prison,steel,side*35.95,y,z+i,.2,1.45,2);
      box(prison,steel,side*35.9,2,z,.3,4,3);
    }
    for(let i=-60;i<=60;i+=6) box(prison,steel,80*side,12,i,.16,2,.16);
    for(const y of [11.6,12.6]) box(prison,steel,80*side,y,0,.08,.08,129);
  }
  block(0,-52,40,17,7);
  for(let i=-16;i<=16;i+=4) box(prison,steel,i,3,-43.4,2,3,.3);
  gate=new T.Group();prison.add(gate);
  for(let i=-4;i<=4;i+=.4) box(gate,steel,i,5,65,.16,10,.3);
  for(const y of [1,5,9]) box(gate,steel,0,y,65,8,.24,.4);
  box(prison,steel,0,10,65,10,2,3);
  box(prison,0xff981a,34,1.25,-33,1,1.5,.85);
  inmate=buildCharacterRig({age:'adult',gender:'male',hairColor:0x1c1713,hairstyle:'short',shirtColor:0xed6724,pantsColor:0xed6724,skinColor:0xa97956,visible:true}).tpRig;
  inmate.position.set(-25,0,-20);
  inmate.rotation.y=Math.PI;
  prison.add(inmate);
  beacon=new T.Mesh(new T.OctahedronGeometry(.68),new T.MeshBasicMaterial({color:0xffc040}));
  prison.add(beacon);
}
const tasks={
  prison:[-25,-20,'Find Dina in the yard'],
  laundry:[33,-33,'Laundry gate switch'],
  breakout:[0,68,'Leave through the south gate']
};
export function inPrisonMission(){
  return Object.hasOwn(tasks,g.kingpinStage);
}
hooks.raidObjective=()=>{
  const task=tasks[g.kingpinStage];
  if(task) return {point:true,row:{at:[X+task[0],Z+task[1]]},label:task[2]};
  if(g.kingpinStage==='escaped' && player.y<-4) return {point:true,row:{at:EASTGATE_DRAINS[1]},label:'Tunnel exit'};
};
let solids=[];
export function resetYard(){
  removeSolidBoxes([...solids,...doors]);
  solids=[];doors.length=0;
  prison?.removeFromParent();
}
export function yard(dt){
  if(g.kingpinStage==='escaped' && player.y>=-1) g.kingpinStage='surfaced';
  const task=tasks[g.kingpinStage];
  if(!task && Math.hypot(player.x-X,player.z-Z)>400){
    if(solids.length) resetYard();
    return;
  }
  if(!prison) buildPrison();
  if(!prison.parent) worldRoot.add(prison);
  if(!solids.length) solids=walls.map(bounds=>addSolidBox(...bounds,'prison',false));
  const locked=task && g.kingpinStage!=='breakout';
  if(locked && !doors.length) doors.push(addSolidBox(X-4,X+4,35,45,Z+64,Z+66,'prison',false));
  if(!locked && doors.length) removeSolidBoxes(doors.splice(0));
  gate.position.y=locked?0:Math.min(9,gate.position.y+dt*6);
  inmate.visible=beacon.visible=!!task;
  if(!task) return;
  const [x,z]=task;
  beacon.rotation.y+=dt*2;
  beacon.position.set(x,3+.3*Math.sin(beacon.rotation.y),z);
  if(g.kingpinDialogueActive || Math.abs(player.y-35)>3 || Math.hypot(player.x-X-x,player.z-Z-z)>3) return;
  if(g.kingpinStage==='prison'){
    g.kingpinStage='laundry';
    pushFeed('DINA · I’ll distract the guards. Hit the orange switch by the laundry!','border-l-amber-400');
  }else if(g.kingpinStage==='laundry'){
    g.kingpinStage='breakout';
    sfx.smash(beacon.getWorldPosition(new T.Vector3()));
    pushFeed('SOUTH GATE OPEN · RUN!','border-l-amber-400');
  }else{
    g.kingpinStage='free';
    move(X,terrainH(X,Z+80)+.2,Z+80);
    player.yaw=Math.PI;
    pushFeed('PRISON BREAK · You and Dina made it out.','border-l-amber-400');
  }
}

let props,bag,parcel,hole,light,stones,cops,rubble;
function buildRubble(origin){
  rubble=new T.Group();
  rubble.position.copy(origin);
  stones=Array.from({length:45},(_,i)=>{
    const rock=box(rubble,i%2?0x706860:0x524b44,0,0,0,.56,.39,.58);
    rock.rotation.set(i,i*3,i*.6);
    return rock;
  });
}
function animateRubble(t){
  stones.forEach((rock,i)=>{
    const seal=step(t,4.1+i*.009,4.8+i*.009);
    const radius=1.15-seal*(1.15-Math.sqrt(i/45));
    const lift=Math.max(0,Math.sin(Math.min(Math.PI,(t-1.2)*3)))*(i%6)*.35;
    rock.position.set(radius*Math.sin(i*2.4),.18+lift+seal*(1-radius)*.6,2.6+radius*Math.cos(i*2.4));
  });
}
export function sealedTunnel(parent,origin){
  if(!rubble) buildRubble(origin);
  if(rubble.parent===parent) return;
  parent.add(rubble);
  rubble.visible=true;
  animateRubble(6);
}
function prepare(origin){
  props=new T.Group();
  props.position.copy(origin);
  bag=new T.Group();props.add(bag);
  box(bag,0x34271f,0,.19,1.3,.94,.26,.5);
  box(bag,0x543824,0,.48,1.06,.94,.42,.06);
  for(const x of [-.34,.34]) box(bag,0xbc934d,x,.25,1.3,.06,.24,.51);
  parcel=box(props,0xca8e48,0,0,0,.44,.25,.27);
  box(parcel,0x852e23,0,0,0,.2,1.04,1.04);
  hole=new T.Mesh(new T.CircleGeometry(1.14,13),new T.MeshBasicMaterial({color:0x090706}));
  hole.rotation.x=-Math.PI/2;hole.position.set(0,.1,2.6);props.add(hole);
  if(!rubble) buildRubble(origin);
  light=new T.PointLight(0xff4422,0,12);props.add(light);
  cops=[-1,1,0].map(()=>{
    const cop=buildCharacterRig({outfit:'cop',age:'adult',visible:true});
    props.add(cop.tpRig);
    return cop;
  });
}
export function clearRaid(){
  props?.removeFromParent();
  rubble?.removeFromParent();
}
export function filmRaid(mode,t,dt,actor,dina,origin,walk,reach,caption){
  if(!props) prepare(origin);
  if(!props.parent) worldRoot.add(props);
  if(!rubble.parent) worldRoot.add(rubble);
  const at=(x,y,z)=>origin.clone().add(new T.Vector3(x,y,z));
  const packing=mode==='packing', escape=mode==='escape';
  const blast=escape && t>=1.2;
  const rush=escape?3.5:0;
  const arrest=!packing && !escape;
  const boss=dina.tpRig;
  actor.tpRig.position.copy(at(-.85,.08,2.4));
  actor.tpRig.rotation.y=-.55;
  boss.position.copy(at(0,.08,.65));
  bag.visible=packing;
  parcel.visible=packing || (escape && !blast);
  light.position.set(0,1,blast?2.6:5);
  light.color.set(blast && t<1.6?0xffaa44:Math.sin(t*14)>0?0xff1820:0x225aff);
  light.intensity=blast && t<1.6?65:14;
  hole.visible=blast;
  rubble.visible=blast;
  if(blast) animateRubble(t);
  cops.forEach((cop,i)=>{
    cop.tpRig.visible=!packing && t>=rush;
    const u=step(t,rush,rush+1.9);
    cop.tpRig.position.set((i-1)*.82,.08,10-6*u+i*.65);
    if(u<1) walk(cop,t*1.7);
    cop.hip.position.y=.88;
  });
  camera.position.copy(at(2.5,1.72,3.1));
  camera.lookAt(at(0,1,.98));
  if(packing){
    const u=(t*1.65)%1;
    dina.torso.rotation.x=-.55-.55*u;
    parcel.position.set(.72*(1-u),1.04-.66*u,1.27);
    reach(dina,'R',parcel.getWorldPosition(new T.Vector3()));
    reach(dina,'L',at(-.26,.42,1.24));
    caption(t<2?'Forget the shipment! They followed you.':t<3.5?'Grab the case. We’re going down.':
      '[1] Escape with Dina     •     [2] Surrender     •     '+Math.ceil(11.5-t)+'s');
    return;
  }
  if(arrest){
    for(const person of [actor,dina]) for(const side of ['L','R']) person['arm'+side].rotation.x=2.85*step(t,0,.8);
    actor.tpRig.rotation.y=Math.PI;
    camera.position.copy(at(-2.5,1.7,.1));camera.lookAt(at(0,1.25,3.6));
    caption(mode==='timeout'?'Too late. They’ve got us both.':'All right. Hands up. Both of us.');
    if(t>=3){
      g.kingpinStage='prison';
      move(X,35.08,Z+43);
      yard(dt);
      boss.visible=false;
      actor.tpRig.position.set(X,35.08,Z+43);
      camera.position.set(X+42,93-(t-3)*10,Z+83);
      camera.lookAt(X,36,Z);
      caption('Find me in the yard. I’ve got an idea.');
      document.getElementById('kingpin-cinematic-speaker').textContent='Redrock Penitentiary · Dina Meto';
      if(t>=6.4) return true;
    }
    return;
  }
  const toss=step(t,0,.85);
  parcel.position.set(.3*(1-toss),1.2-toss+.6*Math.sin(toss*Math.PI),1+toss*1.6);
  reach(dina,'R',at(.28,1.1,1.25));
  if(blast && t-dt<1.2){
    sfx.explosion(at(0,.1,2.6));
    spawnParticles(origin.x,origin.y+.2,origin.z+2.6,0x98877a,35,2,'smallSmoke');
  }
  caption(t<1.2?'Stand back!':t<3.5?'Maintenance tunnel! Jump!':'');
  camera.position.copy(at(2.8,2.8,1));
  camera.lookAt(at(0,.55,2.6));
  for(const [person,start,x,z] of [[dina,1.6,0,.65],[actor,2.37,-.85,2.4]]){
    const u=step(t,start,start+.94);
    person.tpRig.position.copy(at(x*(1-u),.08+.46*Math.sin(u*Math.PI)-2.4*u*u,z+(2.6-z)*u));
    person.tpRig.rotation.y=Math.PI;
    if(u>0 && u<1) walk(person,t*1.5);
  }
  if(t>=rush){
    camera.position.copy(at(1.7,1.42,.45));camera.lookAt(at(0,.8,3.55));
    if(t>=4.65 && t-dt<4.65) sfx.smash(at(0,0,2.6));
  }
  if(t>=6.1){
    const [x,z]=EASTGATE_DRAINS[0];
    move(x,SFY+.02,z-5);
    hooks.setSewerDeepVisible?.(true);
    g.kingpinStage='escaped';
    actor.tpRig.position.set(x,SFY,z-5);
    boss.position.set(x,SFY,z-8-(t-6.1)*3);
    boss.rotation.y=0;
    walk(dina,t*1.6);
    camera.position.set(x+.65,SFY+1.6,z-3.5);
    camera.lookAt(boss.position.clone().add(new T.Vector3(0,1,0)));
    caption('That’ll hold them. Follow the tunnel to the north exit!');
    if(t>=8.5) return true;
  }
}
