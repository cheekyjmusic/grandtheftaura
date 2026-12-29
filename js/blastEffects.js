import * as THREE from 'three';
import { worldRoot } from './engine.js';
let cloudMap;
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

export function startEffects(x,y,z,r,sandy=false,small=false){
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
  for(let i=0;i<(small?10:24);i++){
    const angle=i*2.4;
    puff('fire',angle,random(.24,.85),random(.45,1.22),random(.65,1.35),
      random(0,.23),small?random(.2,.45):random(.55,1.18),0xffe69c);
    puff('smoke',angle,random(.15,.82),random(.8,1.85),random(.85,1.55),
      random(.09,.52),random(3,4),i%2?0x302d2b:0x504c49);
    puff('dust',angle,random(1.05,1.65),random(.12,.38),random(.55,.96),
      random(.03,.22),random(1.9,3.2),sandy?0xc39767:0xa49a8b);
  }
  if(small) for(let i=0;i<12;i++){
    puff('plume',i*2.4,random(.05,.38),random(1.6,2.6),random(.75,1.4),
      .25+i*.2,4.5,i%2?0x423f3c:0x69635d);
  }
  const fragments=new THREE.InstancedMesh(new THREE.BoxGeometry(),
    new THREE.MeshBasicMaterial(),120);
  fragments.frustumCulled=false;
  group.add(fragments);
  const pieces=[];
  for(let i=0;i<fragments.count;i++){
    const spark=i>=40, angle=random(0,Math.PI*2),speed=random(.65,1.7)*(small?6:r);
    const color=spark?0xffbe4a:[0x493e35,0x776350,0x373231,0x97816a][i%4];
    fragments.setColorAt(i,new THREE.Color(color));
    pieces.push({spark,dx:Math.cos(angle)*speed,dz:Math.sin(angle)*speed,
      vy:random(.5,1.65)*r,size:r*random(.012,.052),life:random(.3,1.15)});
  }
  return {group,clouds,fragments,pieces,part:new THREE.Object3D()};

}

export function animateEffects(effects,t,r){
  const {clouds,fragments,pieces,part}=effects;
  for(const {sprite,kind,delay,life,size,lift,dx,dz,spin,rotation} of clouds){
    const age=t-delay, u=age/life;
    sprite.visible=u>=0 && u<1;
    if(!sprite.visible) continue;
    const expansion=1-Math.exp(-age*3);
    sprite.position.set(dx*expansion,lift*(.16+.65*expansion+.36*u),dz*expansion);
    if(kind==='plume') sprite.position.set(dx*expansion+age*.42,lift*u,dz*expansion);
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

export function disposeEffects(effects){
  if(effects){
    effects.group.removeFromParent();
    for(const {sprite} of effects.clouds) sprite.material.dispose();
    effects.fragments.geometry.dispose();
    effects.fragments.material.dispose();
    effects.fragments.dispose();
  }
}


const active=[];
let tremor=0;
export function shakeGround(distance){
  tremor=Math.max(tremor,Math.max(0,1-distance/38)**2);
}
export function applyGroundShake(camera,dt,time){
  if(tremor<.001) return;
  camera.position.y+=tremor*(.15*Math.sin(time*58)+.055*Math.sin(time*97));
  camera.position.x+=tremor*.065*Math.sin(time*43);
  tremor*=Math.exp(-dt*4.6);
}

export function chargeEffects(p){
  const effect=startEffects(p.x,p.y,p.z,2.5,false,true);
  effect.age=0;
  active.push(effect);
  animateEffects(effect,0,2.5);
}

export function updateCharges(dt){
  for(let i=active.length-1;i>=0;i--){
    const effect=active[i];
    effect.age+=dt;
    if(effect.age<7.1) animateEffects(effect,effect.age,2.5);
    else {
      disposeEffects(effect);
      active.splice(i,1);
    }
  }
}
