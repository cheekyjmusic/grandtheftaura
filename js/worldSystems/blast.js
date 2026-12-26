import * as THREE from 'three';
import { EASTGATE_DRAINS } from '../worldPlan.js';
import { camera,worldRoot,fxFlashLight } from '../engine.js';
import { player,manholeCovers,manholeOpen,manholeHoles,manholes,SFY,terrainH,hooks } from '../state.js';
import { buildCopCarMesh,buildCopMesh } from '../characterModels.js';
import { kingpinProp } from '../kingpinProps.js';
import { sfx } from '../audio.js';

let police,cop,units,blast,elapsed,coverIndex,coverY,pending;
let cloudMap, effects;
const smooth=THREE.MathUtils.smoothstep;
const random=THREE.MathUtils.randFloat;

// Layer progressively finer noise under a soft edge for rolling smoke and flame.
function cloudTexture(){
  if(cloudMap) return cloudMap;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=128;
  const ctx=canvas.getContext('2d');
  const noise=document.createElement('canvas');
  const source=noise.getContext('2d');
  for(const size of [5,10,20,40,80]){
    noise.width=noise.height=size;
    const pixels=source.createImageData(size,size);
    for(let i=0;i<pixels.data.length;i+=4){
      const value=random(0,255);
      pixels.data.set([value,value,value,255],i);
    }
    source.putImageData(pixels,0,0);
    ctx.globalAlpha=size===5?1:12/(size+12);
    ctx.drawImage(noise,0,0,128,128);
  }
  const image=ctx.getImageData(0,0,128,128);
  for(let i=0;i<image.data.length;i+=4){
    const radius=Math.hypot(i/4%128-64,Math.floor(i/512)-64)/64;
    const density=image.data[i]/255;
    image.data.set([255,255,255,255*(1-smooth(radius,.28,1))*smooth(density,.18,.72)],i);
  }
  ctx.putImageData(image,0,0);
  cloudMap=new THREE.CanvasTexture(canvas);
  return cloudMap;
}

function startEffects(x,y,z,r){
  const group=new THREE.Group();
  group.name='Demolition blast';
  group.position.set(x,y,z);
  worldRoot.add(group);
  const clouds=[];
  function puff(kind,angle,spread,lift,size,delay,life,color){
    const fire=kind==='fire';
    const sprite=new THREE.Sprite(new THREE.SpriteMaterial({
      map:cloudTexture(),color,depthWrite:false,transparent:true,
      blending:fire?THREE.AdditiveBlending:THREE.NormalBlending
    }));
    sprite.visible=false;
    const rotation=random(0,Math.PI*2);
    sprite.renderOrder=fire?3:kind==='dust'?2:1;
    group.add(sprite);
    clouds.push({sprite,kind,delay,life,rotation,size:r*size,lift:r*lift,
      dx:r*spread*Math.cos(angle),dz:r*spread*Math.sin(angle),spin:random(-1,1)});
  }
  puff('fire',0,0,.52,2.2,0,.34,0xfffbe2);
  for(let i=0;i<24;i++){
    const angle=i*2.4;
    puff('fire',angle,random(.24,.85),random(.45,1.22),random(.65,1.35),
      random(0,.23),random(.55,1.18),0xffe69c);
    puff('smoke',angle,random(.15,.82),random(.8,1.85),random(.85,1.55),
      random(.09,.52),random(3,4),i%2?0x302d2b:0x504c49);
    puff('dust',angle,random(1.05,1.65),random(.12,.38),random(.55,.96),
      random(.03,.22),random(1.9,3.2),blast.half?0xc39767:0xa49a8b);
  }
  const fragments=new THREE.InstancedMesh(new THREE.BoxGeometry(),
    new THREE.MeshBasicMaterial(),120);
  fragments.frustumCulled=false;
  group.add(fragments);
  const pieces=[];
  for(let i=0;i<fragments.count;i++){
    const spark=i>=40, angle=random(0,Math.PI*2),speed=random(.65,1.7)*r;
    const color=spark?0xffbe4a:[0x493e35,0x776350,0x373231,0x97816a][i%4];
    fragments.setColorAt(i,new THREE.Color(color));
    pieces.push({spark,dx:Math.cos(angle)*speed,dz:Math.sin(angle)*speed,
      vy:random(.5,1.65)*r,size:r*random(.012,.052),life:random(.3,1.15)});
  }
  effects={group,clouds,fragments,pieces,part:new THREE.Object3D()};
  sfx.explosion();
}

function animateEffects(t,r){
  const {clouds,fragments,pieces,part}=effects;
  for(const {sprite,kind,delay,life,size,lift,dx,dz,spin,rotation} of clouds){
    const age=t-delay, u=age/life;
    sprite.visible=u>=0 && u<1;
    if(!sprite.visible) continue;
    const expansion=1-Math.exp(-age*3);
    sprite.position.set(dx*expansion,lift*(.16+.65*expansion+.36*u),dz*expansion);
    sprite.scale.setScalar(size*(.15+.85*expansion+.32*u));
    sprite.material.rotation=rotation+spin*age;
    if(kind==='fire'){
      sprite.material.color.setRGB(1,Math.max(.04,1-u*1.45),Math.max(.01,.75-u*2.8));
      sprite.material.opacity=1-smooth(u,.28,1);
    }else{
      sprite.material.opacity=(kind==='dust' ? .66 : .92)*smooth(u,0,.12)*(1-smooth(u,.45,1));
    }
  }
  for(let i=0;i<pieces.length;i++){
    const {spark,dx,dz,vy,size,life}=pieces[i];
    const height=r*.24+vy*t-9.8*t*t;
    const visible=height>0 && t<(spark?life:2.6);
    part.position.set(dx*t,height,dz*t);
    if(spark){
      part.lookAt(dx*(t+1),height+vy-19.6*t,dz*(t+1));
      part.scale.set(.018,.018,.12+size);
    }else{
      part.rotation.set(t*8+i,t*5,t*3);
      part.scale.set(size,size*.6,size*1.3);
    }
    if(!visible) part.scale.setScalar(0);
    part.updateMatrix();
    fragments.setMatrixAt(i,part.matrix);
  }
  fragments.instanceMatrix.needsUpdate=true;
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

function clearEffects(){
  if(effects){
    effects.group.removeFromParent();
    for(const {sprite} of effects.clouds) sprite.material.dispose();
    effects.fragments.geometry.dispose();
    effects.fragments.material.dispose();
    effects.fragments.dispose();
    effects=null;
  }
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
    startEffects(x,y,z,r);
    pending();
    pending=null;
  }
  fxFlashLight.position.set(x,y+r*.46,z);
  fxFlashLight.intensity=t<0?0:110*r*r*Math.exp(-t*6);
  if(t>=3.4) clearEffects();
  else if(effects) animateEffects(t,r);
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
    for(const beat of [1.6,2.45,3.3]){
      if(t-dt<beat && t>=beat){
        sfx.tone(510,980,.4,'sine',.065);
        setTimeout(()=>sfx.tone(980,510,.4,'sine',.065),400);
      }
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
      if(t-dt<beat && t>=beat) sfx.tone(420,96,.085,'triangle',.14*w+.04);
    }
    if(t-dt<8.7 && t>=8.7) sfx.smash();
    if(t>9.15){
      Object.assign(player,{x:cx,z:cz,y:SFY+.02,peakAirY:SFY+.02,grounded:true,yaw:0,pitch:0});
      hooks.setSewerDeepVisible?.(true);
      clearBlast();
      return false;
    }
  }
  return true;
}
