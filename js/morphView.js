import * as T from 'three';
import { gameState as game, player as p, inputState } from './state.js';

const views=new WeakMap();
let active, hidden=[],cycle=0;

// Extract only the distal limbs from the bind pose, retaining the model's fur and UVs.
function limb(mesh,ape,side){
  const root=new T.Group();
  mesh.traverse(part=>{
    if(!part.isSkinnedMesh)return;
    const src=part.geometry, pos=src.attributes.position;
    const indices=[],remap=new Map();
    const keep=i=>ape ? pos.getX(i)*side>.57 && pos.getY(i)<1.38 && (!part.material.name.includes("Fur") || pos.getZ(i)<.22) :
      pos.getX(i)*side>.035 && pos.getZ(i)>.55 && pos.getY(i)<.46;
    for(let i=0;i<src.index.count;i+=3){
      const a=src.index.getX(i),b=src.index.getX(i+1),c=src.index.getX(i+2);
      if(!keep(a)||!keep(b)||!keep(c))continue;
      for(const v of [a,b,c]){
        if(!remap.has(v))remap.set(v,remap.size);
        indices.push(remap.get(v));
      }
    }
    if(!indices.length)return;
    const geo=new T.BufferGeometry();
    for(const key of ['position','normal','uv','color']){
      const attr=src.attributes[key];
      if(!attr)continue;
      const array=[];
      for(const i of remap.keys())for(let j=0;j<attr.itemSize;j++)array.push(attr.getComponent(i,j));
      geo.setAttribute(key,new T.Float32BufferAttribute(array,attr.itemSize));
    }
    geo.setIndex(indices);
    if(ape){
      geo.translate(-side*.75,-1.16,-.28);
      geo.rotateY(Math.PI);
      geo.rotateX(1.58);
    }else{
      geo.translate(-side*.17,-.1,-.81);
      geo.rotateX(2.48);
    }
    if(ape && !part.material.name.includes('Fur')){
      const open=geo.attributes.position,closed=open.clone();
      // Wrap the fingers back toward the palm around the knuckles.
      for(let i=0;i<open.count;i++){
        const length=open.getY(i)-.1;
        if(length<=0)continue;
        const angle=Math.min(3.4,length*23);
        closed.setY(i,.1+Math.sin(angle)*.045);
        closed.setZ(i,open.getZ(i)-.045*(1-Math.cos(angle)));
      }
      geo.morphAttributes.position=[closed];
    }
    root.add(new T.Mesh(geo,part.material));
  });
  return root;
}

export function clearMorphView(){
  if(active)active.visible=false;
  active=null;
  for(const [obj,parent] of hidden)parent.add(obj);
  hidden=[];
}

export function morphView(mesh,root,dt,pose={}){
  if(game.thirdPerson || game.inCar || !root.parent){
    if(active)clearMorphView();
    root.visible=false;
    return;
  }
  const ape=game.gorillaForm;
  let view=views.get(mesh);
  if(!view){
    view=new T.Group();
    view.name='Morph hands';
    view.add(limb(mesh,ape,-1),limb(mesh,ape,1));
    views.set(mesh,view);
    root.add(view);
  }
  if(active!==view){
    clearMorphView();
    active=view;
    // Detach the human geometry so per-frame visibility updates cannot reveal it.
    // Keep pivots and mounts live for aiming, recoil and muzzle effects.
    for(const arm of pose.arms??[]){
      for(const obj of [...arm.pivot.children]){
        if(obj===arm.itemMount)continue;
        hidden.push([obj,arm.pivot]);
        obj.removeFromParent();
      }
    }
  }
  root.visible=true;
  const speed=Math.hypot(p.pvx,p.pvz);
  const moving=speed>.2 && (p.grounded || pose.swim);
  const rightActive=!!(p.attackTimer>0 || game.isAiming || inputState.isPrimaryFireHeld || pose.wind);
  const leftActive=p.leftUseTimer>0;
  view.visible=true;
  const running=speed>6;
  cycle+=dt*(moving?Math.min(20,speed*1.4+3):2);
  for(const [i,hand] of view.children.entries()){
    const side=i?1:-1;
    const beat=moving?Math.sin(cycle+(running?side*.36:i*Math.PI)):0;
    const wind=i?pose.wind||0:0,hit=i?pose.hit||0:0;
    const look=T.MathUtils.smoothstep(-p.pitch,.43,1.1);
    if(ape)for(const part of hand.children){
      if(part.morphTargetInfluences)part.morphTargetInfluences[0]=Math.min(1,wind+hit);
    }
    hand.scale.setScalar(ape?.57:.75);
    if(!ape){
      const arm=pose.arms?.[i];
      const using=i?rightActive:leftActive;
      if(arm){
        arm.pivot.visible=using;
        if(using && arm.itemMount.children.length){
          arm.itemMount.getWorldPosition(hand.position);
          view.worldToLocal(hand.position);
          hand.position.y-=.06;
          hand.position.z+=.065;
          hand.rotation.set(.35,.22*side,.36*side);
          continue;
        }
      }
      const reach=running?.16:.09;
      hand.position.set(side*(.205+.022*beat),-.31+.12*look+.005*Math.sin(cycle)+.055*Math.max(0,beat),
        -.56-reach*beat-(using?.18:0));
      hand.rotation.set(.1+.17*beat+.14*look,side*.09,.06*side);
      continue;
    }
    hand.position.set(side*(.245+.065*wind-.18*hit),
      -.22+.055*beat+.115*look+.12*hit+.09*(pose.air||0)-.1*(pose.land||0),
      -.55-.075*beat+.15*wind-.34*hit);
    hand.rotation.set(.08*beat+.13*look,.18*side,side*(.15+.26*wind));
  }
}

