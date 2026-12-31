import * as T from 'three';
import { gameState, player, pushFeed, worldBoxes, addDriveableRamp, driveableRamps } from './state.js';
import { addSolidBox, removeSolidBox } from './worldkit.js';
import { scene, skyGroup } from './engine.js';
import { buildSurface, lunarSky, surfaceY, EVA_RANGE, randomStream } from './lunarSurface.js';
import { buildHabitat } from './lunarHabitat.js';

const Y=7000, touchdown=5, stop=10;
const V=(x,y,z)=>new T.Vector3(x,y,z);
const back=V(),away=V(),smooth=T.MathUtils.smoothstep;
let jet, root, sky, bay, eva, dust, shadow, ground, phase='off', timer=0, suited=false;
let nearLocker=false, blocked=false, atLimit=false;
const solids=[];
export const registerJet=api=>{jet=api;};
export const onMoon=()=>phase!=='off';
export const moonBusy=()=>onMoon() && phase!=='base';
export const wearingSuit=()=>suited;
const go=next=>{phase=next;timer=0;};
const feed=msg=>pushFeed(msg,'border-l-sky-400');

function solid(x0,x1,y0,y1,z0,z1){
  const bounds=[x0,x1,Y+y0,Y+y1,z0,z1,'moonbase',false];
  solids.push(bounds);
  return addSolidBox(...bounds);
}

function door(d,open,dt){
  d.open=T.MathUtils.clamp(d.open+(open?dt:-dt)/1.45,0,1);
  d.group.children.forEach((leaf,i)=>{
    leaf.position.x=(i?1:-1)*d.w*(.25+.51*smooth(d.open,0,1));
  });
  if(d.open>=.98 && d.collider){
    removeSolidBox(d.collider);
    d.collider=null;
  }else if(d.open<.98 && !d.collider){
    d.collider=addSolidBox(-d.w/2,d.w/2,Y,Y+d.h,d.z-.16,d.z+.16,'moonbase',false);
  }
}

function build(){
  root=new T.Group();
  root.position.y=Y;
  buildSurface(root);
  ({bay,eva}=buildHabitat(root,solid));
  sky=lunarSky();
  root.add(sky);
  const geo=new T.BufferGeometry(),rand=randomStream(29),particles=[];
  for(let i=0;i<320;i++)particles.push((i%2?1:-1)*(1+rand()*5),rand()**2*2,rand()*14-7);
  geo.setAttribute('position',new T.Float32BufferAttribute(particles,3));
  dust=new T.Points(geo,new T.PointsMaterial({color:0xd2cec5,transparent:true,depthWrite:false,size:.19,fog:false}));
  root.add(dust);
  const c=document.createElement('canvas');
  c.width=c.height=256;
  const ctx=c.getContext('2d');
  const gradient=ctx.createRadialGradient(128,128,4,128,128,127);
  gradient.addColorStop(0,'#000');gradient.addColorStop(1,'transparent');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,256,256);
  shadow=new T.Mesh(new T.PlaneGeometry(13,19),new T.MeshBasicMaterial({
    map:new T.CanvasTexture(c),transparent:true,depthWrite:false,fog:false
  }));
  shadow.rotation.x=-Math.PI/2;
  root.add(shadow);
  root.traverse(m=>{m.userData.noDetailCull=true;});
  scene.add(root);
}

export function arriveAtMoon(center,direction){
  if(onMoon() || !jet?.state.flying || jet.state.type!=='jet')return;
  if(!root)build();
  else{
    if(!root.parent)scene.add(root);
    for(const bounds of solids)addSolidBox(...bounds);
  }
  // Share the heightfield with support, step and void checks.
  ground=addDriveableRamp({minX:-225,maxX:225,minZ:-225,maxZ:225,startY:Y,endY:Y,axis:'z'});
  ground.heightAt=lunarFloor;
  root.visible=true;
  back.copy(center).addScaledVector(direction,-9000);
  away.copy(direction).negate();
  const s=jet.state;
  Object.assign(s,{cameraMode:0,pitchRate:0,yawRate:0,rollRate:0,sx:0,sy:0,sink:0,
    sonicKick:0,afterburner:false,warning:''});
  door(bay,true,9);
  door(eva,false,9);
  go('fly');
  approach(s);
  feed('SELENE 01  /  LANDING GUIDANCE ENGAGED');
}

function approach(s){
  const t=Math.min(timer,touchdown),u=t/touchdown;
  const roll=T.MathUtils.clamp((timer-touchdown)/(stop-touchdown),0,1);
  // The flare reaches zero vertical velocity just as the wheels meet the strip.
  const altitude=34*(1-u)**2;
  const z=-78-40*(touchdown-t)+100*(2*roll-roll*roll);
  const align=1-smooth(t,0,3.7);
  const pitch=.25*(1-u)-.065*smooth(t,3.8,5)*(1-smooth(timer,5,5.65));
  const settle=.09*Math.sin(Math.PI*smooth(timer,5,5.42));
  s.pos.set(-28*align,Y+s.specs.gearHeight+altitude-settle,z);
  s.q.setFromEuler(new T.Euler(pitch,.27*Math.sin(Math.PI*Math.min(1,t/3.7)),.32*align,'YXZ'));
  s.cameraQ.copy(s.q);
  s.speed=40*(1-roll);
  s.throttle=.38*(1-roll);
  s.verticalSpeed=-13.6*(1-u);
  s.agl=altitude;
  s.ground=timer>=touchdown;
  dust.visible=timer>=5 && timer<6.9;
  dust.position.set(0,.1,-79+6*roll);
  dust.scale.set(.3+roll*4,.2+roll*3,.4+roll*5);
  dust.material.opacity=.62*(1-smooth(timer,5,6.9));
}

export function byLocker(){
  return phase==='base' && Math.abs(player.x)<9 && player.z>42 && player.z<eva.z-1;
}

export function useLunarSuit(){
  if(!byLocker())return false;
  suited=!suited;
  feed(suited?'EVA SUIT SEALED  /  EXIT THROUGH AIRLOCK 02':'SUIT STOWED  /  [F] AT THE JET TO LAUNCH');
  return true;
}

export function outsideHabitat(x,z){
  return suited && (z>eva.z || Math.hypot(x,z-24)>28);
}

export function lunarFloor(x,z){
  if(Math.hypot(x,z-24)<=28 || (Math.abs(x)<10.5 && z>=-180 && z<=-2))return Y;
  return Y+surfaceY(x,z);
}

export function boundEVA(){
  const d=Math.hypot(player.x,player.z);
  if(d>=EVA_RANGE){
    player.x*=EVA_RANGE/d;
    player.z*=EVA_RANGE/d;
    if(!atLimit)feed('EVA RANGE LIMIT  /  RETURN TO SELENE');
  }
  atLimit=d>EVA_RANGE-3;
}

export function lunarFlight(dt){
  if(!onMoon())return false;
  const s=jet.state;
  timer+=dt;
  if(phase==='fly'){
    approach(s);
    door(bay,timer<8.45,dt);
    if(timer>=stop){
      jet.park();
      Object.assign(player,{x:-6,y:Y,z:26,peakAirY:Y,grounded:true,pvx:0,pvz:0,vy:0,
        yaw:Math.PI,bodyYaw:Math.PI,pitch:0,jumpBuffer:0,slideTimer:0,stepTime:0});
      go('base');
      feed('SELENE 01  /  [F] AT EVA LOCKERS TO SUIT UP  •  [F] AT JET TO LEAVE');
    }
  }else if(phase==='base'){
    if(s.flying){
      suited=false;
      go('launch');
    }else{
      const near=byLocker(),atDoor=Math.abs(player.x)<3 && Math.abs(player.z-eva.z)<5;
      if(near && !nearLocker)feed(suited?'[F] STOW SUIT  /  WALK THROUGH 02 FOR EVA':'[F] EQUIP EVA SUIT');
      if(!suited && atDoor && !blocked)feed('SUIT REQUIRED  /  [F] AT ORANGE LOCKERS');
      nearLocker=near;
      blocked=atDoor;
      door(eva,suited && atDoor,dt);
    }
  }
  if(phase==='launch'){
    door(eva,false,dt);
    door(bay,eva.open===0,dt);
    const run=Math.max(0,timer-3.2);
    const lift=Math.max(0,run-1.25);
    s.q.setFromEuler(new T.Euler(-.38*smooth(lift,0,.8),Math.PI*smooth(timer,0,3),0,'YXZ'));
    s.cameraQ.copy(s.q);
    s.agl=38*lift*lift;
    s.ground=lift===0;
    s.pos.set(0,Y+s.specs.gearHeight+s.agl,22-58*run*run);
    s.speed=116*run;
    s.throttle=.25+.75*smooth(timer,2,3.2);
    s.afterburner=run>0;
    if(s.pos.z < -280){
      s.pos.copy(back);
      s.q.setFromUnitVectors(V(0,0,1),away);
      s.cameraQ.copy(s.q);
      s.ground=false;
      s.agl=s.pos.y-s.specs.gearHeight;
      s.sonicKick=1;
      resetMoonBase();
    }
  }
  return true;
}

export function resetMoonBase(){
  if(!onMoon())return;
  const index=driveableRamps.indexOf(ground);
  if(index>=0)driveableRamps.splice(index,1);
  for(const b of worldBoxes.slice())if(b.tag==='moonbase')removeSolidBox(b);
  bay.collider=eva.collider=null;
  root.visible=false;
  skyGroup.visible=true;
  suited=nearLocker=blocked=atLimit=false;
  go('off');
}

export function updateMoonBase(camera){
  if(!onMoon() || gameState.screen!=='playing')return;
  if(moonBusy()){
    const p=jet.state.pos;
    camera.up.set(0,1,0);
    const target=p.clone();
    if(phase==='launch'){
      const yaw=Math.PI*smooth(timer,0,3);
      camera.position.copy(p).add(V(-8,5,-14).applyAxisAngle(V(0,1,0),yaw));
    }else if(timer<3.6){
      // Wide pursuit shot, then a low runway tracking shot and an interior reverse.
      camera.position.copy(p).add(V(-14+timer*2,7,-25));
      target.z+=12;
    }else if(timer<7.2){
      camera.position.set(12+2*smooth(timer,3.6,6),Y+1.1+smooth(timer,5,7),p.z+12-8*(timer-3.6));
      target.y+=.5;
    }else{
      camera.position.set(12-3*smooth(timer,7.2,10),Y+4.5,34+timer-7.2);
      target.y+=.6;
    }
    camera.lookAt(target);
    camera.fov=phase==='fly' && timer<3.6?51:59;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  const s=jet.state;
  shadow.visible=s.agl<12 && s.pos.z>-171;
  shadow.position.set(s.pos.x,.045,s.pos.z);
  shadow.rotation.z=s.q.y ? 2*Math.atan2(s.q.y,s.q.w) : 0;
  shadow.material.opacity=.85*(1-smooth(s.agl,0,12));
  sky.position.copy(camera.position).sub(root.position);
}
