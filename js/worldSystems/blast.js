import * as THREE from 'three';
import { EASTGATE_DRAINS } from '../worldPlan.js';
import { camera,worldRoot,fxFlashLight } from '../engine.js';
import { player,manholeCovers,manholeOpen,manholeHoles,manholes,SFY,terrainH,hooks } from '../state.js';
import { buildCopCarMesh,buildCopMesh } from '../characterModels.js';
import { kingpinProp } from '../kingpinProps.js';
import { sfx } from '../audio.js';

let police,cop,units,blast,elapsed,coverIndex,coverY,pending;
import { startEffects, animateEffects, disposeEffects } from '../blastEffects.js';
import { blastWindows } from '../glass.js';
let effects;
const smooth=THREE.MathUtils.smoothstep;
function clearEffects(){
  disposeEffects(effects);
  effects=null;
}

export function beginBlast(row,detonate){
  elapsed=-.55;
  pending=detonate;
  blast=row;
  if(row.half) return;
  coverIndex=manholes.indexOf(EASTGATE_DRAINS[0]);
  const cover=manholeCovers[coverIndex];
  coverY=cover.position.y;
  manholeOpen[coverIndex]=false;
  cover.userData.spinning=true;
  cover.visible=true;
  if(!police){
    police=new THREE.Group();
    cop=buildCopMesh(6);
    police.add(cop);
    units=[-1,1].map((side,i)=>{
      const car=buildCopCarMesh(i), heli=kingpinProp('police_heli');
      const driver=car.group.children.find(child=>child.userData.hip);
      if(driver) driver.position.y=.03;
      police.add(car.group);
      if(heli) police.add(heli);
      return {side,car,heli};
    });
  }
  worldRoot.add(police);
}

export function clearBlast(){
  clearEffects();
  if(blast && !blast.half){
    const cover=manholeCovers[coverIndex];
    cover.position.set(manholes[coverIndex][0],coverY,manholes[coverIndex][1]);
    cover.rotation.set(0,0,0);
    cover.userData.spinning=false;
    manholeHoles[coverIndex].visible=false;
    police.removeFromParent();
  }
  if(blast) fxFlashLight.intensity=0;
  pending=blast=null;
}

export function playBlast(dt,actor,posePlayer,walkPose){
  elapsed+=dt;
  const t=elapsed,[x,z]=blast.at,y=blast.y??blast.baseY,r=blast.half||Math.max(blast.w,blast.d)/2;
  posePlayer(actor);
  if(t>=0 && pending){
    effects=startEffects(x,y,z,r,blast.half);
    sfx.explosion(effects.group.position);
    hooks.npcBlast?.(effects.group.position,r+8);
    blastWindows(effects.group.position,r+8);
    pending();
    pending=null;
  }
  fxFlashLight.position.set(x,y+r*.46,z);
  fxFlashLight.intensity=t<0?0:110*r*r*Math.exp(-t*6);
  if(t>=3.4) clearEffects();
  else if(effects) animateEffects(effects,t,r);
  if(blast.half || t<1.55){
    const shake=t<0?0:.28*Math.exp(-t*2)*Math.sin(t*53);
    camera.position.set(x+r*(.85-t*.32),y+r*(1.42-.15*t)+shake,z+r*1.75);
    camera.lookAt(x,y+r*.22,z);
    if(t>3.4){clearBlast();return false;}
    return true;
  }
  const [cx,cz]=manholes[coverIndex];
  const road=d=>terrainH(cx,cz+d)+.11;
  const h=road(0);
  for(const {side:s,car,heli} of units){
    const d=s*(7+32*(1-smooth(t,1.5,4.2)));
    car.group.position.set(cx+2.4*s,road(d),cz+d);
    car.group.rotation.y=s>0?Math.PI:0;
    car.lr.visible=Math.sin(18*t)*s>0;
    car.lb.visible=!car.lr.visible;
    if(heli){
      const approach=1-smooth(t,1.5,4.6);
      heli.position.set(cx-10+4*s,h+11+2*s+.4*Math.sin(t*3)+7*approach,cz+s*(9+32*approach));
      heli.rotation.set(-.12*approach,s>0?Math.PI+.55:-.55,.1*s);
      heli.getObjectByName('Rotor').rotation.y=t*38;
      for(const name of ['TailBlade','TailCross']) heli.getObjectByName(name).rotation.x=t*52;
    }
  }
  cop.visible=t>=4.85;
  if(t<3.72){
    // Alternate cars on the scene clock so skipping the shot cancels the remaining sirens.
    for(const beat of [1.6,2.45,3.3]){
      if(t-dt<beat && t>=beat) sfx.playAt('alarm',units[0].car.group.position,.78,1.05);
      if(t-dt<beat+.4 && t>=beat+.4) sfx.playAt('alarm',units[1].car.group.position,.78,.86);
    }
    camera.position.set(cx+27-t*2,h+18,cz+4);
    camera.lookAt(cx-6,h+5,cz);
  } else if(t<4.85){
    const d=-7+6*(t-3.72);
    actor.tpRig.position.set(cx,road(d),cz+d);
    actor.tpRig.rotation.y=Math.PI;
    walkPose(actor,t*1.7);
    actor.torso.rotation.x=-.28;
    actor.elbowL.rotation.x=actor.elbowR.rotation.x=1;
    camera.position.set(cx+3,h+1.1,cz+d+2);
    camera.lookAt(cx,h+1,cz+d);
  } else if(t<6.95){
    const turn=Math.sin((t-5.3)*3.5);
    cop.position.set(cx-.4,road(-4),cz-4);
    cop.rotation.y=Math.PI+turn*.56;
    if(cop.userData.head) cop.userData.head.rotation.y=turn*.57;
    camera.position.set(cx+.32,h+1.48,cz-2.4);
    camera.lookAt(cx-.4,h+1.35,cz-4);
  } else {
    const u=smooth(t,6.95,8.75),w=1-u,cover=manholeCovers[coverIndex];
    cover.position.x=cx+w*.47;
    cover.position.y=coverY+w*(.65+.13*Math.abs(Math.sin(t*17)));
    cover.rotation.set(w*.55*Math.cos(t*17),u*14,w*.52*Math.sin(t*17),'YXZ');
    manholeHoles[coverIndex].visible=w>.05;
    camera.position.set(cx+1.28,coverY+1.45,cz+1.75-.4*u);
    camera.lookAt(cx,coverY+.23,cz);
    for(const beat of [7.32,7.76,8.12,8.38,8.55]){
      if(t-dt<beat && t>=beat) sfx.playAt('metal',cover.position,.36*w+.2,1.18+.22*u);
    }
    if(t-dt<8.7 && t>=8.7) sfx.smash(cover.position);
    if(t>9.15){
      Object.assign(player,{x:cx,z:cz,y:SFY+.02,peakAirY:SFY+.02,grounded:true,yaw:0,pitch:0});
      hooks.setSewerDeepVisible?.(true);
      clearBlast();
      return false;
    }
  }
  return true;
}
