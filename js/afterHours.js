// Sunnyvale street jobs. Six small state fields per job, no timers outside the simulation.
import * as THREE from 'three';
import {player as p,gameState as g,hooks,pushFeed,meteorDrop,computeSupportFloor,climb,keys} from './state.js';
import {worldRoot,camera} from './engine.js';
import {addSolidBox,geo,resolveMat} from './worldkit.js';
import {buildRightWeaponMesh,grantRightWeapon} from './items.js';
import {buildNpcMesh} from './npcs.js';
import {getTimeState} from './timeCycle.js';
import {getWeatherState} from './weather.js';
import {sfx} from './audio.js';
const titles=['Last pickup','Power cut','Last bus'], awards=[45,60,55], limits=[42,48,38];
const locations=[[-7,8.6],[-8,-13],[-13.7,-6.3]], mint=0x69f4d2, amber=0xffba62;
const v=new THREE.Vector3();
let root,stock,parcel,stalls,runner,caseBag,worker,stands,beacons,jobs,guestJobs,shop;
const fresh=()=>({phase:0,left:0,value:0,paid:false});
const clean=rows=>titles.map((_,i)=>{
  const o=rows?.[i]||{};
  return {phase:[1,2,3,4].includes(o.phase)?o.phase:0,left:Math.max(0,Math.min(300,+o.left||0)),
    value:Math.max(0,Math.min(45,+o.value||0)),paid:!!o.paid||o.phase===3};
});
hooks.restoreJobs=rows=>{jobs=clean(rows); guestJobs=null;};
hooks.restoreJobs();
hooks.saveJobs=()=>jobs.map(j=>({...j}));
hooks.packJobs=()=>jobs.map(j=>[j.phase,Math.ceil(j.left),Math.round(j.value*10)]);
hooks.receiveJobs=rows=>{if(Array.isArray(rows))guestJobs=clean(rows.map(a=>({phase:a[0],left:a[1],value:a[2]/10})));};
const current=()=>hooks.mpIsGuest()?(guestJobs??jobs):jobs;
function block(parent,c,x,y,z,w,h,d){
  const m=new THREE.Mesh(geo('box'),typeof c==='number'?resolveMat(c):c);
  m.scale.set(w,h,d);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
}
function place(x,z){
  const group=new THREE.Group();group.position.set(x,Math.max(.2,computeSupportFloor(x,z,.3,.15)),z);
  root.add(group);return group;
}
function sign(group,label,y,w,ink='#70efd6'){
  const c=document.createElement('canvas');c.width=512;c.height=96;
  const ctx=c.getContext('2d');ctx.fillStyle='#141e27';ctx.fillRect(0,0,512,96);
  ctx.fillStyle=ink;ctx.fillRect(0,0,10,96);ctx.font='bold 56px "Chakra Petch",sans-serif';
  ctx.textAlign='center';ctx.fillText(label,260,69,472);
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  const m=new THREE.Mesh(geo('plane'),new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide}));
  m.position.set(0,y,.29);m.scale.set(w,w*96/512,1);group.add(m);
}
function packageAt(x,z){
  const group=place(x,z);
  block(group,0xb87539,0,.225,0,.64,.45,.49);
  block(group,0xffcf85,0,.226,0,.105,.466,.503);
  block(group,0xfff1da,.16,.25,.25,.17,.12,.01);
  return group;
}
function character(x,z,shirt,name){
  const f=place(x,z);
  const model=buildNpcMesh({name,role:'patrol',age:'adult',shirt,pants:0x273045});
  f.add(model);
  return f;
}
export function installStreet(){
  if(root?.parent)return;
  root=new THREE.Group();root.name='Sunnyvale • After Hours';worldRoot.add(root);
  shop=place(-13.4,15.1);
  const ink=0x253039;
  block(shop,ink,0,.43,0,2.65,.86,.58);
  block(shop,0xb07744,0,.89,0,2.8,.09,.7);
  for(const x of [-1.22,1.22])block(shop,ink,x,1.5,-.26,.06,1.44,.06);
  block(shop,0x266e6c,0,2.23,0,2.84,.09,1.1);
  sign(shop,'NIGHT SHIFT',1.99,2.66);
  addSolidBox(-14.76,-12.04,shop.position.y,shop.position.y+.95,14.77,15.43,'counter',false);
  stock=['switchback','relay'].map((id,i)=>{
    const obj=buildRightWeaponMesh(id);obj.position.set(i? .55:-.55,1.06,.05);obj.rotation.y=i?-1.57:0;
    shop.add(obj);return obj;
  });
  worker=character(-13.42,14.33,0x226b67,'Mika');
  const rail=place(-7,11.7);
  for(const x of [-1.22,1.22])block(rail,ink,x,.41,0,.115,.82,.21);
  block(rail,0xe49039,0,.76,0,2.88,.24,.16);
  for(let i=-4;i<=4;i++)block(rail,0xf9ecbd,i*.31,.76,0,.115,.245,.17).rotation.z=-.4;
  addSolidBox(-8.44,-5.56,rail.position.y,rail.position.y+.88,11.585,11.815,'rail',true);
  parcel=packageAt(...locations[0]);
  stalls=packageAt(10.25,13.45);
  stands=[place(...locations[1]),place(8,-13)];
  beacons=stands.map((s,i)=>{
    block(s,ink,0,.62,0,.59,1.24,.39);
    block(s,0x788782,0,1.265,0,.66,.06,.43);
    sign(s,'GRID  0'+(i+1),.82,.56);
    const m=block(s,new THREE.MeshBasicMaterial({color:mint}),0,1.08,.21,.45,.078,.036);
    addSolidBox(s.position.x-.31,s.position.x+.31,s.position.y,s.position.y+1.31,-13.22,-12.78,'metal',false);
    return m;
  });
  runner=character(-13.7,-6.3,0xe39a37,'Rae');
  caseBag=packageAt(-13,-6.3);caseBag.scale.setScalar(.71);
  hooks.streetUse=()=>updateStreet(0,true);
}
const distance=(x,z)=>Math.hypot(p.x-x,p.z-z);
const put=(el,txt)=>{if(el.textContent!==txt)el.textContent=txt;};
const active=j=>j.phase===1||j.phase===2;
function finish(i,win){
  const j=jobs[i];if(!active(j))return;
  j.phase=win?3:4;j.left=win?240:80;
  const pay=win&&!j.paid?awards[i]:0;
  if(pay){g.cash+=pay;j.paid=true;}
  sfx.tone(win?463:242,win?925:108,.23,'triangle',.09);
  pushFeed(titles[i].toUpperCase()+(win?(pay?'  +$'+pay:'  /  COMPLETE'):'  /  MISSED'),win?'border-l-emerald-400':'border-l-amber-400');
  hooks.updateHUD();
}
function buy(){
  const id=!g.rightWeapons.includes('switchback')?'switchback':!g.rightWeapons.includes('relay')?'relay':'pack';
  const price=id==='switchback'?35:id==='relay'?65:12;
  if(g.cash<price){pushFeed('NOT ENOUGH CASH','border-l-amber-400');return;}
  if(id==='pack'){
    const a=g.weaponAmmo?.relay;
    if(!a||a.reserve>=16){pushFeed('PACKS FULL','border-l-sky-400');return;}
    a.reserve=Math.min(16,a.reserve+4);
  }else grantRightWeapon(id,{equip:true});
  g.cash-=price;sfx.pickup();hooks.updateHUD();
}
function target(i,j){
  if(i===0)return j.phase===1?[10.25,13.45]:locations[0];
  if(i===1)return j.phase===1?[8,-13]:locations[1];
  return j.phase===1?[runner.position.x,runner.position.z]:j.phase===2?[13.4,6.6]:locations[2];
}
const intro=['Collect the missing parcel','Restart the plaza lights','Catch the commuter with the case'];
const outcomes=['Delivered · extra stock at the cart','Power restored · lights online','Made the bus · case collected'];
function advance(i,j){
  if(j.phase===0){
    j.phase=1;j.left=limits[i];j.value=0;sfx.pickup();
  }else if(i===0)finish(i,true);
  else if(i===1){
    if(j.phase===1){j.phase=2;j.value=0;sfx.uiClick();}
    else if(Math.sin(j.value*3)>.22)finish(i,true);
    else {j.left=Math.max(0,j.left-3);sfx.tone(150,70,.12,'square',.04);pushFeed('OUT OF PHASE  /  −3s','border-l-amber-400');}
  }else if(j.phase===1){j.phase=2;sfx.pickup();}
  else if(j.value>=14 && j.value<=20)finish(i,true);
  else pushFeed('WAIT FOR RAE AT THE EAST STOP','border-l-amber-400');
}
function marker(x,z,dist){
  const el=document.getElementById('job-marker');
  v.set(x,1.98,z).project(camera);
  const behind=v.z>1||v.z< -1,side=(behind?-v.x:v.x);
  const off=behind||Math.abs(v.x)>.91;
  el.hidden=false;el.style.left=(off?(side<0?7:93):50+46*v.x)+'%';
  el.style.top=(off?47:Math.min(69,Math.max(22,50-v.y*50)))+'%';
  put(el,(off?(side<0?'◀ ':'▶ '):'◆ ')+Math.ceil(dist)+' m');
}
export function updateStreet(dt,use=false){
  if(!root?.parent)installStreet();
  const hud=document.getElementById('street-card'),pin=document.getElementById('job-marker');
  const near=distance(0,0)<83 && p.y>-3 && p.y<32;
  const hidden=g.screen!=='playing'||g.mapOpen||g.weaponWheelOpen||g.inventoryOpen||g.settingsOpen||meteorDrop.active||climb.on||p.y>3||p.y<-.7;
  const rows=current(),guest=hooks.mpIsGuest();

  for(let i=0;i<3;i++){
    const j=rows[i];
    if(!j.phase)continue;
    if(guest){if(active(j))j.value+=dt;continue;}
    j.left-=dt;
    if(active(j)){
      j.value+=dt;
      if(j.left<=0 || distance(0,0)>85 || g.hp<=0 || meteorDrop.active || (i===2 && j.value>20))finish(i,false);
    }else if(j.left<=0){j.phase=0;j.value=j.left=0;}
  }
  root.visible=near;
  if(!near){hud.hidden=pin.hidden=true;return;}
  const [a,b,c]=rows, t=c.phase===3?1:Math.min(1,c.value/14);
  const day=getTimeState().hours, wet=getWeatherState().rain>.28;
  worker.visible=day>=7&&day<21&&!wet;
  worker.rotation.y=Math.atan2(p.x+13.42,p.z-14.33);
  stock[0].visible=!g.rightWeapons.includes('switchback');stock[1].visible=!g.rightWeapons.includes('relay');
  parcel.visible=a.phase===0;stalls.visible=a.phase===3;
  runner.visible=active(c)||(!c.phase && !wet);
  runner.position.x=-13.7+27.1*Math.min(1,t/.7);
  runner.position.z=t<.7?-6.3-2.3*Math.sin(t*Math.PI/.7):-6.3+(t-.7)*43;
  runner.rotation.y=t<.7?-1.56:t<1?Math.PI:-.45;
  runner.position.y=.29+.035*(active(c)&&t<1?Math.sin(c.value*15):0);
  const rig=runner.children[0].userData, stride=active(c)&&t<1?Math.sin(c.value*7.5)*.55:0;
  if(rig.legL && rig.legR){rig.legL.rotation.x=stride;rig.legR.rotation.x=-stride;}
  caseBag.visible=c.phase===0||c.phase===1||c.phase===3;
  caseBag.position.set(runner.position.x+.36,c.phase===3?.29:.67,runner.position.z);
  const sync=b.phase===2&&Math.sin(b.value*3)>.22;
  beacons[0].material.color.set(!active(b)||sync?mint:amber);
  beacons[1].material.color.set(b.phase===1?0x462524:mint);
  if(hidden){g.streetAction=null;hud.hidden=pin.hidden=true;return;}
  let title='',line='',to=null, source=null;
  const live=rows.findIndex(active), atShop=distance(-13.4,15.1)<2.95;
  if(live>=0){
    const j=rows[live];
    to=target(live,j);
    const close=distance(...to)<2.35;
    const task=live===0?'Deliver to the east cart':live===1?(j.phase===1?'Reset the east breaker':sync?'SYNC NOW':'West breaker · wait for mint'):j.phase===1?'Intercept Rae and take the case':j.value<14?'Meet Rae at the east stop':'Return the case';
    title=titles[live]+'   /   '+Math.ceil(live===2?20-j.value:j.left)+'s';
    line=(guest?'Host · ':close&&!g.inCar?'[Z]  ':'')+task;
    if(use && close&&!guest && !g.inCar && !hidden)advance(live,j);
  }else if(atShop){
    title=worker.visible?'Night Shift  /  Mika':'Night Shift  /  Self service';
    line='[Z]  '+(!g.rightWeapons.includes('switchback')?'Switchback  ·  $35':!g.rightWeapons.includes('relay')?'Relay launcher  ·  $65':'4 reserve cells  ·  $12');
    if(use)buy();
  }else{
    const i=locations.findIndex(pos=>distance(...pos)<3.4);
    if(i>=0){
      source=locations[i];
      const j=rows[i]; title=titles[i]+(j.phase||j.paid?'':'   /   $'+awards[i]);
      line=j.phase===3?outcomes[i]:j.phase===4?'Shift ended · try again soon':(guest?'Host · ':'[Z]  ')+intro[i];
      if(!j.phase&&!guest&&use)advance(i,j);
    }else if(distance(-13.4,15.1)<11&&!g.rightWeapons.includes('relay')){
      title='Night Shift  /  plaza outfitter';line='Approach the teal counter';to=[-13.4,15.1];
    }else if(distance(-7,11.7)<6 && !a.phase){
      title='Last pickup  /  parcel';line='Sprint + Space over the rail or go around';to=locations[0];
    }else if(distance(0,-10)<8&&!b.phase){title='Power cut';line='Check the west breaker';to=locations[1];}
  }
  hud.hidden=!title||g.inCar;
  g.streetAction = !hud.hidden && line.startsWith('[Z]') ? line.slice(3).trim() : null;
  if(g.streetAction){
    const [x,z]=to || source || [-13.4,15.1];
    g.streetTarget={x,z};
  }
  if(!hud.hidden){put(hud.firstElementChild,title);put(hud.lastElementChild,line);}
  if(to&&!g.inCar)marker(...to,distance(...to));else pin.hidden=true;
}
hooks.gridDown=(x,z)=>active(current()[1]) && Math.abs(x)<22 && z<0 && z>-24;
