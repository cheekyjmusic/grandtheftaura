import { MathUtils, Quaternion, Vector3 } from 'three';
import { gameState, hooks, player } from './state.js';
import { sfx } from './audio.js';
import { placeVehicle, refitPanels, repairVehicle } from './vehicles.js';
import { withoutDetailCull } from './perfCull.js';
import { bay, buildStudio, cullMechanic, updateEntrance, updateShutterSound } from './mechanicShop.js';
import { solveLimb } from './bikeRider.js';
import { canCustomize, setupCar, customize, refreshLevels } from './mechanicParts.js';
import { preview,colorControl } from './mechanicControls.js';

import { panelRepairAnimation } from './vehicleDamage.js';

const categories = {
  paint:['Paint',-1.01],rim:['Rims',-1.62],size:['Tire size',-1.62],
  tint:['Window tint',1.24],wing:['Spoiler',2.52],exhaust:['Exhaust',2.82],nitro:['Nitro',2.82]
};
let studio, session;
const smooth=MathUtils.smoothstep;
const prices={wing:100,rim:50,nitro:100};
const driveTime=2.7, readyTime=3.5;
const cabinOffset=new Vector3(.18,.06,.42);

function partPrice(key,value) {
  return value>=(key==='wing'?2:1) ? prices[key] : 0;
}

function buyPart(key,value) {
  const {v,before,costs}=session;
  if(v.custom.values[key]===value) return;
  const cost=value===before[key]?0:partPrice(key,value);
  const difference=cost-costs[key];
  if(difference>gameState.cash) return;
  customize(v,key,value);
  gameState.cash-=difference;
  costs[key]=cost;
  hooks.updateHUD?.();
}

function editor(v,renderer) {
  const canvas=renderer.domElement;
  const ui=document.createElement('section');
  ui.id='mechanic';
  ui.innerHTML=`<div class="orbit"></div><output class="cash" aria-label="Cash"></output><aside class="glass-panel-glossy">
    <strong>Eastgate <i>Auto</i></strong><div class="custom-title">Vehicle customization <span></span></div>
    <nav></nav><div class="choices"></div>
    <footer><button data-reset>Undo all</button><button data-exit>Done</button></footer>
    </aside>`;
  document.body.append(ui);
  const choices=ui.querySelector('.choices'), nav=ui.querySelector('nav'), cash=ui.querySelector('.cash');
  const {values}=v.custom;
  const thumbnails=new Map();
  function updatePrices() {
    cash.textContent='$'+Math.floor(gameState.cash).toLocaleString();
    const key=session.category;
    if(!prices[key]) return;
    for(const item of choices.querySelectorAll('button')) {
      const value=Number(item.dataset.value);
      const cost=value===session.before[key]?0:partPrice(key,value);
      item.disabled=cost>gameState.cash+session.costs[key];
      item.setAttribute('aria-pressed',values[key]===value);
    }
  }
  function select(key) {
    session.category=key;
    ui.querySelector('.custom-title span').textContent=(Object.keys(categories).indexOf(key)+1)+' / '+Object.keys(categories).length;
    const delta=categories[key][1]+session.heading-session.angle;
    session.goal=session.angle+Math.atan2(Math.sin(delta),Math.cos(delta));
    session.elevation=key==='exhaust'?.1:key==='paint'?.15:.23;
    session.zoom=key==='exhaust'?.88:1;
    for(const b of nav.children) b.setAttribute('aria-pressed',b.dataset.key===key);
    choices.replaceChildren();
    choices.dataset.mode=key;
    const update=value=>customize(v,key,value);
    if(key==='paint'||key==='exhaust') {
      colorControl(choices,values[key],update);
    } else if(key==='size'||key==='tint') {
      const slider=document.createElement('input'), output=document.createElement('output');
      slider.type='range';
      slider.min=key==='size'?92:0;
      slider.max=key==='size'?108:100;
      slider.value=values[key];
      slider.setAttribute('aria-label',categories[key][0]);
      output.textContent=slider.value+'%';
      slider.oninput=()=>{update(+slider.value);output.textContent=slider.value+'%';};
      choices.append(output,slider);
    } else {
      const labels=key==='nitro'?['None','Install nitro']:key==='rim'?['Stock','Five spoke','Gold mesh','Split seven']:['Stock','None','GT','Circuit','Blade','Lip'];
      labels.forEach((label,i)=>{
        if(key==='wing' && i===0 && !v.custom.factory.length) return;
        const b=document.createElement('button');
        b.dataset.value=i;
        if(key==='nitro') b.title=i?'Hold Shift to boost':'Remove nitro';
        else if(key==='wing' && i===1) b.innerHTML='<em>∅</em>';
        else {
          const id=key+i;
          if(!thumbnails.has(id)) thumbnails.set(id,withoutDetailCull(()=>preview(renderer,studio.scene.environment,v.custom,key,i)));
          b.append(thumbnails.get(id));
        }
        b.append(label);
        const price=partPrice(key,i);
        if(price) {
          const tag=document.createElement('small');
          tag.textContent='$'+price;
          b.append(tag);
        }
        b.onclick=()=>{
          buyPart(key,i);
          updatePrices();
        };
        choices.append(b);
      });
      if(key==='nitro') {
        const hint=document.createElement('span');
        hint.textContent='Hold Shift to boost';
        choices.append(hint);
      }
    }
    updatePrices();
  }
  for(const [key,[label]] of Object.entries(categories)) {
    const button=document.createElement('button');
    button.textContent=label;
    button.dataset.key=key;
    button.onclick=()=>select(key);
    nav.append(button);
  }
  select('paint');
  const orbit=ui.querySelector('.orbit');
  orbit.onpointerdown=e=>orbit.setPointerCapture(e.pointerId);
  orbit.onpointermove=e=>{
    if (!orbit.hasPointerCapture(e.pointerId)) return;
    session.goal-=e.movementX*.009;
    session.elevation=MathUtils.clamp(session.elevation+e.movementY*.005,.04,.62);
  };
  orbit.onwheel=e=>{
    session.zoom=MathUtils.clamp(session.zoom+e.deltaY*.0007,.65,1.16);
  };
  ui.querySelector('[data-reset]').onclick=()=>{
    for(const [key,value] of Object.entries(session.before)) {
      if(prices[key]) buyPart(key,value);
      else customize(v,key,value);
    }
    select(session.category);
  };
  ui.querySelector('[data-exit]').onclick=()=>{
    close();
    canvas.requestPointerLock?.()?.catch?.(()=>{});
  };
  return ui;
}

function close() {
  const {v,parent,ui}=session;
  session.releaseDriver?.();
  for(const pane of v.custom.glass) {
    pane.material=v.windowMaterial===v.custom.tint?v.custom.tint:session.glass.get(pane);
  }
  session.previewGlass.dispose();
  for (const jet of [v.flameL,v.flameR]) if(jet) jet.visible=false;
  parent.add(v.root);
  const {x,y,z,yaw}=v.shopExit;
  v.shopExit=null;
  updateEntrance(false,0,1);
  placeVehicle(v,x,y,z,yaw);
  Object.assign(player,{x,y:y+.06,z,yaw:-Math.PI/2,pitch:0});
  ui.remove();
  document.body.classList.remove('mechanic-active');
  hooks.releaseControls?.();
  session=null;
  refreshLevels(v);
}

window.addEventListener('keydown',e=>{
  if(!session) return;
  e.stopImmediatePropagation();
  if(e.code==='Escape' && session.time>=readyTime) close();
},true);

export async function prepareMechanic(renderer,vehicles) {
  studio??=buildStudio(renderer);
  const {scene,camera}=studio;
  const models=new Set();
  const pending=[renderer.compileAsync(scene,camera)];
  const rig=hooks.getPlayerVehicleEntryRig?.();
  if(rig) pending.push(renderer.compileAsync(rig.rig,camera,scene));
  for(const car of vehicles) {
    if(!canCustomize(car) || models.has(car.model)) continue;
    models.add(car.model);
    pending.push(renderer.compileAsync(car.root,camera,scene));
  }
  await Promise.all(pending);
}

function seatDriver(v) {
  const rig=hooks.getPlayerVehicleEntryRig?.();
  if(!rig) return;
  const {tpRig:root,tpHip:hip,tpTorso:torso,tpHead:head}=rig;
  const parent=root.parent, scale=root.scale.x;
  const bones=rig.body.skeleton.bones;
  const pose=bones.map(b=>b.quaternion.clone());
  const hipPosition=hip.position.clone();
  const equipment=[];
  for(const elbow of [rig.tpElbowL,rig.tpElbowR]) {
    for(const child of elbow.children) {
      if(!child.isBone && child.visible) {
        equipment.push(child);
        child.visible=false;
      }
    }
  }
  v.chassis.add(root);
  root.visible=true;
  root.rotation.set(0,Math.PI,0);
  root.scale.setScalar(scale/v.carScale);
  for(const b of bones) b.quaternion.identity();
  hip.position.set(0,.88,0);
  torso.rotation.x=.12;
  head.rotation.x=-.12;
  root.position.copy(v.cameraSeat);
  root.position.y-=(hip.position.y+head.position.y+.1)*root.scale.y;
  root.position.z-=.04;
  const grip=new Vector3(), bend=new Vector3(), down=new Vector3(0,-1,0);
  for(const side of [-1,1]) {
    const left=side<0;
    const radius=v.model==='mustang'?.205:.171;
    v.steeringPivot.localToWorld(grip.set(-side*radius,.065,0));
    bend.set(-side,-.8,-.3).transformDirection(v.root.matrixWorld);
    solveLimb(left?rig.tpArmL:rig.tpArmR,left?rig.tpElbowL:rig.tpElbowR,down,.31,grip,bend);
    const leg=left?rig.tpLegL:rig.tpLegR, knee=left?rig.tpKneeL:rig.tpKneeR;
    leg.rotation.x=1.37;
    knee.rotation.x=-1.3;
  }
  return ()=>{
    parent.add(root);
    root.visible=false;
    root.scale.setScalar(scale);
    root.position.set(player.x,player.y,player.z);
    root.rotation.set(0,player.yaw,0);
    hip.position.copy(hipPosition);
    bones.forEach((b,i)=>b.quaternion.copy(pose[i]));
    for(const child of equipment) child.visible=true;
  };
}

function enter(renderer,v,eye,opening) {
  studio??=buildStudio(renderer);
  hooks.releaseControls?.();
  document.exitPointerLock?.();
  document.body.classList.add('mechanic-active');
  sfx.updateEngine(false,0,false);
  refitPanels(v);
  if(v.fireGroup) v.fireGroup.visible=false;
  const {values}=setupCar(v);
  v.serviced=true;
  // Saves made in the separate studio scene resume at the street exit.
  v.shopExit={x:bay.x+16,y:bay.y+.02,z:bay.z,yaw:Math.PI/2};
  // Keep the live camera and car in the same frame of reference as the bay.
  const turn=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI/2);
  const start=new Vector3(v.z-bay.z,v.y-bay.y,bay.x-v.x);
  const heading=Math.sin(v.yaw)>0?Math.PI:0;
  session={v,parent:v.root.parent,time:0,before:{...values},costs:{wing:0,rim:0,nitro:0},angle:Math.PI,heading,
    start,velocity:Math.min(2.8,v.velX*driveTime/start.z),
    rotation:turn.clone().multiply(v.root.quaternion),
    endRotation:new Quaternion().setFromAxisAngle(new Vector3(0,1,0),heading),
    cameraOffset:eye.position.clone().sub(v.root.position).applyQuaternion(turn),
    cameraRotation:turn.multiply(eye.quaternion),fov:eye.fov,
    firstPerson:!gameState.thirdPerson,opening};
  studio.scene.add(v.root);
  v.root.visible=true;
  v.root.position.copy(start);
  v.root.quaternion.copy(session.rotation);
  v.chassis.rotation.set(0,0,0);
  v.chassis.position.y=0;
  for(const w of v.wheelPivots) w.rotation.y=0;
  for(const flame of [v.flameL,v.flameR]) if(flame) flame.visible=false;
  session.hp=v.hp;
  session.repair=panelRepairAnimation(v.chassis);
  session.releaseDriver=seatDriver(v);
  // Keep the driver's face readable even through dark tint in the studio.
  session.glass=new Map(v.custom.glass.map(pane=>[pane,pane.material]));
  session.previewGlass=v.custom.tint.clone();
  session.previewGlass.envMapIntensity=.3;
  session.previewGlass.clearcoat=.2;
  session.ui=editor(v,renderer);
}

export function mechanicFrame(renderer,eye,car,dt) {
  if(!session) {
    cullMechanic(eye.position);
    const distance=car?.x-bay.x;
    const approaching=gameState.screen==='playing' && gameState.inCar && !gameState.isPassenger &&
       !gameState.quickTransportOpen && !gameState.inventoryOpen && !gameState.mapOpen && !gameState.settingsOpen && !gameState.kingpinDialogueActive &&
       !gameState.introActive && !gameState.weaponWheelOpen && car && !car.entryAnim && !car.destroyed && canCustomize(car) &&
       Math.abs(car.z-bay.z)<=3.25 && Math.abs(car.y-bay.y)<=1.1 && Math.abs(car.roll)<=.55 &&
       distance>=10 && distance<=32 && Math.abs(Math.sin(car.yaw))>=.45 && car.velX<0;
    if (!studio && renderer.isWebGPURenderer && car && gameState.inCar &&
        Math.abs(distance)<85 && Math.abs(car.z-bay.z)<55) {
      prepareMechanic(renderer,[car]).catch(error=>console.warn('[mechanic] Warmup failed',error));
    }
    const opening=updateEntrance(approaching,distance,dt);
    if(!approaching || distance>16) {
      updateShutterSound(opening,dt);
      return false;
    }
    withoutDetailCull(()=>enter(renderer,car,eye,opening));
  }
  const s=session, {v}=s, {scene,door,camera,shadow,cabin}=studio;
  const t=s.time+=dt;
  if(s.repair) {
    const progress=smooth(t,.18,2.32);
    v.hp=MathUtils.lerp(s.hp,v.maxHp,progress);
    s.repair(progress);
    if(progress===1) {
      repairVehicle(v);
      s.repair=null;
    }
  }
  // Cubic Hermite travel starts at the incoming speed and ends at rest.
  const u=Math.min(1,t/driveTime);
  const progress=u*u*(3-2*u)+s.velocity*u*(1-u)*(1-u);
  const z=s.start.z*(1-progress);
  const distance=z-v.root.position.z;
  for(const w of v.wheelSpinners) w.rotation.x+=Math.cos(s.heading)*distance/(v.carScale*v.wheelRadius);
  const align=smooth(t,0,1.2);
  v.root.position.set(s.start.x*(1-align),MathUtils.lerp(s.start.y,.02,align),z);
  v.root.quaternion.slerpQuaternions(s.rotation,s.endRotation,align);
  cabin.position.copy(v.cameraSeat).add(cabinOffset);
  v.chassis.localToWorld(cabin.position);
  s.previewGlass.color.copy(v.custom.tint.color);
  s.previewGlass.opacity=v.custom.values.tint*.005;
  for(const pane of v.custom.glass) pane.material=s.previewGlass;
  shadow.position.set(v.root.position.x,.025,z);
  door.setOpen(MathUtils.lerp(s.opening,1,smooth(t,0,.24))*(1-smooth(z,-5,-.5)));
  if(t>=readyTime) s.ui.classList.add('ready');
  if(s.category==='exhaust' && v.custom.values.exhaust && v.flameL?.material?.uniforms?.power) {
    for(const plume of [v.flameL,v.flameR]) {
      plume.visible=true;
      plume.material.uniforms.clockTime.value=t;
      plume.material.uniforms.power.value=.54+.16*Math.sin(t*8);
    }
  } else if(v.flameL && v.flameR) v.flameL.visible=v.flameR.visible=false;
  camera.aspect=renderer.domElement.clientWidth/renderer.domElement.clientHeight;
  const offset=s.ui.querySelector("aside").offsetWidth*.55*smooth(t,driveTime,readyTime);
  const transition=smooth(t,0,1.15);
  const fov=Math.max(46,2*Math.atan(.54/(camera.aspect*(1-2*offset/renderer.domElement.clientWidth)))*180/Math.PI);
  camera.fov=MathUtils.lerp(s.fov,fov,transition);

  camera.setViewOffset(renderer.domElement.clientWidth,renderer.domElement.clientHeight,-offset,0,renderer.domElement.clientWidth,renderer.domElement.clientHeight);
  if(t<=readyTime) {
    s.angle=MathUtils.lerp(Math.PI,s.goal,smooth(t,1.65,readyTime));
  } else {
    s.angle+=(s.goal-s.angle)*(1-Math.exp(-dt*5));
  }
  const radius=Math.min(8.65,7.75*v.carScale/1.35*s.zoom);
  const y=1.1+radius*Math.sin(s.elevation);
  const r=radius*Math.cos(s.elevation);
  camera.position.set(Math.sin(s.angle)*r,Math.min(5.88,y),z+Math.cos(s.angle)*r);
  if(transition<1) {
    camera.position.sub(v.root.position).lerp(s.cameraOffset,1-transition).add(v.root.position);
  }
  camera.lookAt(v.root.position.x,.72,z);
  camera.quaternion.slerp(s.cameraRotation,1-transition);
  sfx.updateScene(camera,[],dt,true);
  updateShutterSound(door.userData.open,dt,door);
  if(s.firstPerson && s.releaseDriver) hooks.getPlayerVehicleEntryRig().rig.visible=transition>.55;
  withoutDetailCull(()=>renderer.render(scene,camera));
  return true;
}


